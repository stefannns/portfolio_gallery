/**
 * @file sfx.js
 * @description H5 Playable 静态音效控制运行时（全局 window.SFX）。
 *
 * 职责（前置静态化，免除业务代码手写 Web Audio 样板）：
 * 1. 全局首次手势自动解锁 AudioContext（capture 阶段监听 pointerdown / touchstart / keydown）；
 * 2. 注册期静默预拉取字节 + 利用 suspended AudioContext 提前预解码缓存 AudioBuffer（首次点击零延迟发声）；
 * 3. 解码期自动计算活跃采样 RMS 与 Peak，静态归一每条音效增益（拉齐不同素材音量并防削波）；
 * 4. 同 Key 重触发 15ms 快速淡出防叠音（Monophonic Retrigger）、高频触发节流（默认 90ms）、
 *    结果音单次锁（playOnce / { once: true } + reset）、切后台自动停播；
 * 5. 素材缺失 / 解码失败 / 显式 'buzzer' 时，自动回退内置 Web Audio OscillatorNode 蜂鸣器
 *    （按成功/失败/不同材质 key 哈希分流音高，保证听感统一且不重样）。
 */
(function (global) {
  'use strict';

  if (global.SFX && global.SFX.__isStaticSfxRuntime) {
    return;
  }

  var TARGET_RMS_ACTION = 0.14;
  var TARGET_RMS_RESULT = 0.17;
  var GAIN_MIN = 0.25;
  var GAIN_MAX = 2.8;
  var PEAK_LIMIT = 0.90;
  var DEFAULT_MIN_GAP_MS = 90;
  var RETRIGGER_FADE_S = 0.015;
  var VOICE_GAIN_SCALE = 1.0;

  var POSITIVE_RE = /(?:^|[^a-z])(win|won|victory|success|succeed|clear|cleared|pass|passed|correct|right|goal|complete|completed|reward|levelup|level_up|cheer|confirm|bingo)(?:$|[^a-z])/i;
  var NEGATIVE_RE = /(?:^|[^a-z])(fail|failed|failure|lose|lost|gameover|game_over|over|wrong|error|err|miss|missed|bad|dead|crash|penalty|timeout|alarm)(?:$|[^a-z])/i;
  var PENTATONIC_HZ = [293.66, 329.63, 392.00, 440.00, 493.88, 523.25];

  function isResultKey(key, url) {
    var text = String(key || '') + ' ' + String(url || '');
    return POSITIVE_RE.test(text) || NEGATIVE_RE.test(text);
  }

  function hashKey(str) {
    var s = String(str || 'tap');
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul ? Math.imul(h, 16777619) : (h * 16777619) | 0;
    }
    return Math.abs(h);
  }

  function computeNormGain(audioBuffer, isResult) {
    try {
      if (!audioBuffer || typeof audioBuffer.getChannelData !== 'function') {
        return 1.0;
      }
      var ch = audioBuffer.getChannelData(0);
      var len = ch ? ch.length : 0;
      if (!len) return 1.0;
      var sumSq = 0;
      var active = 0;
      var peak = 0;
      var step = len > 48000 ? Math.max(1, Math.floor(len / 24000)) : 1;
      for (var i = 0; i < len; i += step) {
        var v = Math.abs(ch[i]);
        if (v > peak) peak = v;
        if (v > 0.005) {
          sumSq += v * v;
          active++;
        }
      }
      if (peak < 0.001 || active === 0) return 1.0;
      var rms = Math.sqrt(sumSq / active);
      var sr = (typeof audioBuffer.sampleRate === 'number' && audioBuffer.sampleRate > 0)
        ? audioBuffer.sampleRate
        : 24000;
      var activeDur = (active * step) / sr;
      var target = isResult ? TARGET_RMS_RESULT : TARGET_RMS_ACTION;
      if (!isResult && activeDur > 0 && activeDur < 0.25) {
        var boost = Math.min(1.6, Math.sqrt(0.25 / Math.max(0.06, activeDur)));
        target = target * boost;
      }
      var gain = target / rms;
      var minGain = (!isResult && activeDur > 0 && activeDur < 0.25) ? 0.58 : GAIN_MIN;
      if (gain < minGain) gain = minGain;
      if (gain > GAIN_MAX) gain = GAIN_MAX;
      if (gain * peak > PEAK_LIMIT) {
        gain = PEAK_LIMIT / peak;
      }
      return gain;
    } catch (e) {
      return 1.0;
    }
  }

  var activeSources = [];
  var activeByKey = {};

  function fadeOutVoice(ctx, voice) {
    if (!voice || !voice.src) return;
    try {
      if (voice.gainNode && voice.gainNode.gain && ctx && typeof ctx.currentTime === 'number') {
        var t = ctx.currentTime;
        var g = voice.gainNode.gain;
        if (typeof g.cancelScheduledValues === 'function') {
          g.cancelScheduledValues(t);
        }
        if (typeof g.setValueAtTime === 'function') {
          g.setValueAtTime(Math.max(0.0001, g.value || 0.1), t);
        }
        if (typeof g.linearRampToValueAtTime === 'function') {
          g.linearRampToValueAtTime(0.0001, t + RETRIGGER_FADE_S);
        }
        try {
          voice.src.stop(t + RETRIGGER_FADE_S + 0.002);
          return;
        } catch (e2) {}
      }
      voice.src.stop();
    } catch (e) {}
  }

  function trackSource(key, src, gainNode) {
    var voice = { key: key || '', src: src, gainNode: gainNode || null };
    activeSources.push(src);
    if (key) {
      activeByKey[key] = voice;
    }
    src.onended = function () {
      var idx = activeSources.indexOf(src);
      if (idx !== -1) activeSources.splice(idx, 1);
      if (key && activeByKey[key] === voice) {
        delete activeByKey[key];
      }
    };
  }

  var SFX = {
    __isStaticSfxRuntime: true,
    ready: false,
    muted: false,
    ctx: null,
    urls: {},
    buffers: {},
    gains: {},
    configGains: {},
    rawBytes: {},
    fallbackKeys: {},
    lastPlay: {},
    playedOnce: {},
    nonGestureCount: {},
    activeByKey: activeByKey,

    _ensureCtx: function () {
      if (this.ctx) return this.ctx;
      try {
        var AudioCtx = global.AudioContext || global.webkitAudioContext;
        if (AudioCtx) {
          this.ctx = new AudioCtx();
        }
      } catch (e) {}
      return this.ctx;
    },

    register: function (map) {
      if (!map) return this;
      var self = this;
      if (Array.isArray(map)) {
        for (var i = 0; i < map.length; i++) {
          var item = map[i];
          if (item && item.id && (item.path || item.url)) {
            var k = String(item.id);
            self.urls[k] = String(item.path || item.url);
            if (typeof item.gain === 'number' && isFinite(item.gain)) {
              self.configGains[k] = Math.max(0.1, Math.min(3.0, item.gain));
            }
          }
        }
      } else if (typeof map === 'object') {
        var keys = Object.keys(map);
        for (var j = 0; j < keys.length; j++) {
          var key = keys[j];
          var val = map[key];
          // Older generated code sometimes copied a schema placeholder
          // literally as ``SFX.register({ key: './assets/sfx_x.mp3' })``.
          // Register the path as its own playable key so the clip still gets
          // prefetched; callers in those artifacts play the same path directly.
          // New code must use a semantic property such as ``{ click: path }``.
          if (key === 'key' && typeof val === 'string' && val) {
            self.urls[val] = val;
            continue;
          }
          if (typeof val === 'string' && val) {
            self.urls[key] = val;
          } else if (val && typeof val === 'object' && (val.path || val.url)) {
            self.urls[key] = String(val.path || val.url);
            if (typeof val.gain === 'number' && isFinite(val.gain)) {
              self.configGains[key] = Math.max(0.1, Math.min(3.0, val.gain));
            }
          }
        }
      }
      this._ensureCtx();
      var allKeys = Object.keys(self.urls);
      for (var m = 0; m < allKeys.length; m++) {
        var regKey = allKeys[m];
        self._prefetch(regKey);
        if (self.ctx) {
          self.load(regKey);
        }
      }
      return this;
    },

    init: function (map) {
      if (map) this.register(map);
      return this.unlock();
    },

    fromConfig: function (rawConfig) {
      if (rawConfig && rawConfig.sounds) {
        this.register(rawConfig.sounds);
      }
      return this;
    },

    _prefetch: function (key) {
      var url = this.urls[key];
      if (!url || this.rawBytes[key] || this.buffers[key] || this.fallbackKeys[key]) {
        return;
      }
      if (url === 'buzzer' || url.indexOf('buzzer:') === 0) {
        this.fallbackKeys[key] = true;
        return;
      }
      if (typeof fetch !== 'function') return;
      var self = this;
      try {
        this.rawBytes[key] = fetch(url)
          .then(function (res) {
            if (!res || !res.ok) {
              self.fallbackKeys[key] = true;
              return null;
            }
            return res.arrayBuffer();
          })
          .catch(function () {
            self.fallbackKeys[key] = true;
            return null;
          });
      } catch (e) {
        this.fallbackKeys[key] = true;
      }
    },

    unlock: function () {
      var self = this;
      try {
        var ctx = this._ensureCtx();
        if (!ctx) return Promise.resolve(false);
        var p = (ctx.state === 'suspended' && typeof ctx.resume === 'function')
          ? ctx.resume()
          : Promise.resolve();
        this.ready = true;
        var keys = Object.keys(this.urls);
        for (var i = 0; i < keys.length; i++) {
          this.load(keys[i]);
        }
        return Promise.resolve(p).then(function () {
          self.ready = true;
          return true;
        }).catch(function () {
          return false;
        });
      } catch (e) {
        this.ready = false;
        return Promise.resolve(false);
      }
    },

    ensure: function () {
      return this.unlock();
    },

    load: function (key) {
      var self = this;
      var ctx = this._ensureCtx();
      if (!ctx || this.buffers[key] || this.fallbackKeys[key]) {
        return Promise.resolve();
      }
      var url = this.urls[key];
      if (!url) return Promise.resolve();
      if (url === 'buzzer' || url.indexOf('buzzer:') === 0) {
        this.fallbackKeys[key] = true;
        return Promise.resolve();
      }
      this._prefetch(key);
      var bytePromise = this.rawBytes[key];
      if (!bytePromise) {
        this.fallbackKeys[key] = true;
        return Promise.resolve();
      }
      return bytePromise.then(function (ab) {
        var decodeCtx = self.ctx || self._ensureCtx();
        if (!ab || !decodeCtx) {
          self.fallbackKeys[key] = true;
          return;
        }
        if (self.buffers[key]) return;
        var copy = ab.slice ? ab.slice(0) : ab;
        return decodeCtx.decodeAudioData(copy).then(function (buf) {
          self.buffers[key] = buf;
          var norm = computeNormGain(buf, isResultKey(key, url));
          var cfgGain = self.configGains[key] || 1.0;
          self.gains[key] = norm * cfgGain;
        }).catch(function () {
          self.fallbackKeys[key] = true;
        });
      }).catch(function () {
        self.fallbackKeys[key] = true;
      });
    },

    play: function (keyOrUrl, opts) {
      if (this.muted) return;
      var key = String(keyOrUrl || '');
      if (!key) return;
      var options = opts || {};

      if (!this.urls[key] && (key.indexOf('./assets/') === 0 || key.indexOf('assets/') === 0)) {
        var map = {};
        map[key] = key.indexOf('./') === 0 ? key : './' + key;
        this.register(map);
      }

      var isGenericBuzzer = (key === 'buzzer');
      if (options.once && !isGenericBuzzer && this.playedOnce[key]) {
        return;
      }

      var burstCount = (this.nonGestureCount[key] || 0) + 1;
      if (burstCount > 6) {
        return;
      }

      var minGapMs = typeof options.minGapMs === 'number'
        ? options.minGapMs
        : (isGenericBuzzer ? 45 : (burstCount >= 2 ? 220 : DEFAULT_MIN_GAP_MS));
      var now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      var last = this.lastPlay[key];
      if (typeof last === 'number' && now - last < minGapMs) {
        return;
      }
      this.lastPlay[key] = now;
      this.nonGestureCount[key] = burstCount;
      if (options.once && !isGenericBuzzer) {
        this.playedOnce[key] = true;
      }

      if (!this.ready || !this.ctx) {
        this.unlock();
      }
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
        this.ctx.resume().catch(function () {});
      }

      var buf = this.buffers[key];
      if (buf) {
        this._playBuffer(key, buf, options);
        return;
      }

      if (this.fallbackKeys[key] || key === 'buzzer' || !this.urls[key]) {
        this.playBuzzer(key, options);
        return;
      }

      var self = this;
      this.load(key).then(function () {
        if (self.muted) return;
        if (self.buffers[key]) {
          self._playBuffer(key, self.buffers[key], options);
        } else if (self.fallbackKeys[key]) {
          self.playBuzzer(key, options);
        }
      });
    },

    playOnce: function (key, opts) {
      var merged = {};
      if (opts && typeof opts === 'object') {
        var ks = Object.keys(opts);
        for (var i = 0; i < ks.length; i++) merged[ks[i]] = opts[ks[i]];
      }
      merged.once = true;
      this.play(key, merged);
    },

    _playBuffer: function (key, buf, options) {
      try {
        if (!options || options.overlap !== true) {
          var prevVoice = activeByKey[key];
          if (prevVoice) {
            delete activeByKey[key];
            fadeOutVoice(this.ctx, prevVoice);
          }
        }
        var src = this.ctx.createBufferSource();
        var gainNode = this.ctx.createGain();
        var baseGain = (typeof this.gains[key] === 'number' ? this.gains[key] : 1.0) * VOICE_GAIN_SCALE;
        if ((this.nonGestureCount[key] || 0) >= 4) {
          baseGain *= 0.65;
        }
        var rate = typeof options.rate === 'number' && isFinite(options.rate)
          ? Math.max(0.5, Math.min(2.0, options.rate))
          : 1.0;
        src.playbackRate.value = rate;
        gainNode.gain.value = Math.max(0.04, Math.min(2.2, baseGain));
        src.buffer = buf;
        src.connect(gainNode);
        gainNode.connect(this.ctx.destination);
        trackSource(key, src, gainNode);
        src.start(0);
      } catch (e) {}
    },

    playBuzzer: function (key, opts) {
      if (this.muted) return;
      if (!this.ctx) this.unlock();
      if (!this.ctx) return;
      try {
        var ctx = this.ctx;
        var t0 = ctx.currentTime;
        var text = String(key || '') + ' ' + String(this.urls[key] || '');
        var trackKey = (key === 'buzzer') ? '' : key;
        var scale = VOICE_GAIN_SCALE;
        if (NEGATIVE_RE.test(text)) {
          this._synthNote(trackKey, 246.94, t0, 0.13, 'triangle', 0.18 * scale);
          this._synthNote('', 185.00, t0 + 0.12, 0.20, 'triangle', 0.18 * scale);
        } else if (POSITIVE_RE.test(text)) {
          this._synthNote(trackKey, 523.25, t0, 0.11, 'triangle', 0.18 * scale);
          this._synthNote('', 659.25, t0 + 0.10, 0.20, 'triangle', 0.18 * scale);
        } else {
          var freq = (opts && typeof opts.freq === 'number')
            ? opts.freq
            : PENTATONIC_HZ[hashKey(key) % PENTATONIC_HZ.length];
          this._synthNote(trackKey, freq, t0, 0.12, 'triangle', 0.16 * scale);
        }
      } catch (e) {}
    },

    _synthNote: function (key, freq, startTime, duration, type, peakGain) {
      try {
        var ctx = this.ctx;
        if (key && activeByKey[key]) {
          var prev = activeByKey[key];
          delete activeByKey[key];
          fadeOutVoice(ctx, prev);
        }
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        var dur = Math.max(0.06, duration || 0.12);
        var pk = peakGain || 0.16;
        osc.type = type || 'triangle';
        osc.frequency.setValueAtTime(freq, startTime);
        gain.gain.setValueAtTime(0.0001, startTime);
        gain.gain.linearRampToValueAtTime(pk, startTime + 0.008);
        gain.gain.setValueAtTime(pk * 0.82, startTime + Math.min(0.045, dur * 0.4));
        gain.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        trackSource(key, osc, gain);
        osc.start(startTime);
        osc.stop(startTime + dur + 0.01);
      } catch (e) {}
    },

    reset: function () {
      this.playedOnce = {};
      this.lastPlay = {};
      this.nonGestureCount = {};
    },

    stopAll: function () {
      var copy = activeSources.slice();
      activeSources.length = 0;
      var keys = Object.keys(activeByKey);
      for (var k = 0; k < keys.length; k++) {
        delete activeByKey[keys[k]];
      }
      for (var i = 0; i < copy.length; i++) {
        try { copy[i].stop(); } catch (e) {}
      }
    },

    setMuted: function (muted) {
      this.muted = !!muted;
      if (this.muted) this.stopAll();
    }
  };

  function bindGlobalUnlock() {
    if (typeof window === 'undefined') return;
    try {
      if (global.navigator && global.navigator.mediaDevices && typeof global.navigator.mediaDevices.getUserMedia === 'function') {
        var origGetUserMedia = global.navigator.mediaDevices.getUserMedia.bind(global.navigator.mediaDevices);
        global.navigator.mediaDevices.getUserMedia = function (constraints) {
          if (constraints && constraints.audio) {
            VOICE_GAIN_SCALE = 0.52;
          }
          return origGetUserMedia(constraints);
        };
      }
    } catch (e) {}
    if (!window.addEventListener) return;
    var events = ['pointerdown', 'touchstart', 'mousedown', 'keydown'];
    function onFirstGesture() {
      SFX.unlock();
      for (var i = 0; i < events.length; i++) {
        window.removeEventListener(events[i], onFirstGesture, true);
      }
    }
    for (var i = 0; i < events.length; i++) {
      window.addEventListener(events[i], onFirstGesture, true);
    }
    var gestureResetEvents = ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'keydown', 'click'];
    function onUserGesture() {
      SFX.nonGestureCount = {};
    }
    for (var j = 0; j < gestureResetEvents.length; j++) {
      window.addEventListener(gestureResetEvents[j], onUserGesture, true);
    }
    var lastDragResetAt = 0;
    function onActiveDrag(ev) {
      if (ev && ev.type === 'pointermove' && !ev.buttons && ev.pointerType !== 'touch') {
        return;
      }
      var now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      if (now - lastDragResetAt < 1200) return;
      lastDragResetAt = now;
      var keys = Object.keys(SFX.nonGestureCount);
      for (var k = 0; k < keys.length; k++) {
        if (SFX.nonGestureCount[keys[k]] > 1) {
          SFX.nonGestureCount[keys[k]] = 1;
        }
      }
    }
    window.addEventListener('pointermove', onActiveDrag, true);
    window.addEventListener('touchmove', onActiveDrag, true);
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) {
          SFX.stopAll();
          if (SFX.ctx && SFX.ctx.state === 'running' && typeof SFX.ctx.suspend === 'function') {
            SFX.ctx.suspend().catch(function () {});
          }
        } else if (SFX.ready && SFX.ctx && SFX.ctx.state === 'suspended' && typeof SFX.ctx.resume === 'function') {
          SFX.ctx.resume().catch(function () {});
        }
      });
    }
  }

  bindGlobalUnlock();
  try {
    Object.defineProperty(global, 'SFX', {
      value: SFX,
      writable: false,
      configurable: false,
      enumerable: true
    });
  } catch (e) {
    global.SFX = SFX;
  }
})(typeof window !== 'undefined' ? window : globalThis);

(()=>{function Ge(l,y){if(!l)throw new Error("Game mount target is missing");let u=String(y??""),J=X=>X.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(g,C)=>{if(C[0]==="#"){let N=C[1].toLowerCase()==="x",B=parseInt(C.slice(N?2:1),N?16:10);return B>0&&B<=1114111?String.fromCodePoint(B):"\uFFFD"}return{amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0"}[C.toLowerCase()]||g});for(;l.firstChild;)l.removeChild(l.firstChild);let Y=[{element:l,tag:"",svg:l.namespaceURI==="http://www.w3.org/2000/svg"}],S=/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i,I=0;for(;I<u.length;){if(u.startsWith("<!--",I)){let m=u.indexOf("-->",I+4);I=m<0?u.length:m+3;continue}if(u[I]!=="<"){let m=u.indexOf("<",I),U=m<0?u.length:m;Y[Y.length-1].element.appendChild(document.createTextNode(J(u.slice(I,U)))),I=U;continue}let X=I+1,g="";for(;X<u.length;X++){let m=u[X];if(g)m===g&&(g="");else if(m==='"'||m==="'")g=m;else if(m===">")break}if(X>=u.length)throw new Error("Incomplete game markup");let C=u.slice(I+1,X);if(I=X+1,/^\s*!/.test(C))continue;let N=/^\s*\/\s*([\w:-]+)/.exec(C);if(N){for(let m=Y.length-1;m>0;m--)if(Y[m].tag.toLowerCase()===N[1].toLowerCase()){Y.length=m;break}continue}let B=/^\s*([\w:-]+)/.exec(C);if(!B)throw new Error("Invalid game markup");let _=B[1],Q=Y[Y.length-1],Z=_.toLowerCase()==="svg"||Q.svg&&Q.tag.toLowerCase()!=="foreignobject",L=Z?document.createElementNS("http://www.w3.org/2000/svg",_):document.createElement(_),he=C.slice(B[0].length).replace(/\/\s*$/,""),D=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,w;for(;w=D.exec(he);){let m=w[1],U=J(w[2]??w[3]??w[4]??"");L.setAttribute(m,U)}Q.element.appendChild(L),!S.test(_)&&!/\/\s*$/.test(C)&&Y.push({element:L,tag:_,svg:Z})}return u}document.documentElement.lang="en";(()=>{"use strict";let l=document.getElementById("root"),y=(e,o,f)=>Math.max(o,Math.min(f,e)),u=!0,J=!1,Y=[];function S(e,o,f,t){e.addEventListener(o,f,t),Y.push(()=>e.removeEventListener(o,f,t))}function I(e){let o=document.createElement("style");o.textContent="*{box-sizing:border-box}html,body,#root{margin:0;width:100%;height:100%;overflow:hidden;-webkit-tap-highlight-color:transparent}body{font-family:Arial,sans-serif}button{font:inherit;cursor:pointer;touch-action:manipulation}button:focus-visible{outline:3px solid #8ec5ff;outline-offset:4px}.guide{position:absolute;z-index:8;left:25px;right:25px;top:33%;text-align:center;font-size:18px;font-weight:700;line-height:1.35;pointer-events:none;animation:guide-breathe 2s ease-in-out infinite;transition:opacity .25s}.guide.gone{opacity:0;visibility:hidden}@keyframes guide-breathe{50%{opacity:.65;transform:scale(.975)}}.sensor{position:absolute;z-index:10;bottom:25px;left:50%;transform:translateX(-50%);border:1px solid currentColor;border-radius:24px;background:#ffffff10;color:inherit;padding:10px 19px;font-size:13px;white-space:nowrap;min-height:40px}.sensor[hidden]{display:none}@media(prefers-reduced-motion:reduce){.guide{animation:none!important}}"+e,document.head.append(o)}function X(){var e;(e=l.querySelector(".guide"))==null||e.classList.add("gone")}let g;function C(){try{g||(g=new(window.AudioContext||window.webkitAudioContext)),g.state==="suspended"&&g.resume().catch(()=>{})}catch{}}function N(e=400,o=.1,f=.15,t="sine",n=0){if(!(!g||!u))try{let s=g.currentTime,r=g.createOscillator(),d=g.createGain();r.type=t,r.frequency.setValueAtTime(e,s),n&&r.frequency.exponentialRampToValueAtTime(Math.max(20,n),s+o),d.gain.setValueAtTime(1e-4,s),d.gain.exponentialRampToValueAtTime(f,s+.008),d.gain.exponentialRampToValueAtTime(1e-4,s+o),r.connect(d),d.connect(g.destination),r.start(s),r.stop(s+o+.02),r.onended=()=>{r.disconnect(),d.disconnect()}}catch{}}function B({gyro:e=!1,shake:o=!1,onTilt:f=()=>{},onShake:t=()=>{}}={}){let n=window.tt,s=!1,r=!1,d=!1,x=null,v=null,T=0,E=0,q=-2e3,G=-2e3,b={x:0,y:0,yaw:0,pitch:0,roll:0,received:!1},R=(p,h)=>Math.atan2(Math.sin(p-h),Math.cos(p-h));function O(p){if(!u||!p||p.result===-1)return;let h=Number(p.pitch??p.x)||0,M=Number(p.yaw??p.y)||0,c=Number(p.roll??p.z)||0;x||(x={pitch:h,yaw:M,roll:c}),b.pitch=h,b.yaw=M,b.roll=c,b.x=y(R(c,x.roll)/.42,-1,1),b.y=y(R(h,x.pitch)/.42,-1,1),Math.abs(b.x)<.025&&(b.x=0),Math.abs(b.y)<.025&&(b.y=0),b.received=!0,f(b)}function W(p){if(!u||!p)return;let h={x:Number(p.x)||0,y:Number(p.y)||0,z:Number(p.z)||0};v||(v={...h});let M=Math.max(.1,Math.hypot(v.x,v.y,v.z)),c=Math.hypot(h.x-v.x,h.y-v.y,h.z-v.z)/M;for(let P of["x","y","z"])v[P]=v[P]*.82+h[P]*.18;if(T++<5)return;let k=performance.now();k-G<1300||(k-q>1400&&(E=0),c>.55&&k-q>200&&(q=k,E++,E>=2&&(E=0,G=k,t())))}function H(p,h=!1){let M=l.querySelector(".sensor");M&&(M.textContent=p,M.hidden=h)}function le(){if(!(s||!u)){if(s=!0,x=null,v=null,T=0,e&&(n!=null&&n.startGyroscope)&&(n!=null&&n.onGyroscopeChange)&&(r=!0,n.onGyroscopeChange(O),n.startGyroscope({interval:50,fail:()=>{r=!1,s=!1,H("Enable tilt")}})),o&&(n!=null&&n.startAccelerometer)&&(n!=null&&n.onAccelerometerChange)&&n.startAccelerometer({success:()=>{d=!0,n.onAccelerometerChange(W)},fail:()=>{s=!1,H("Enable motion")}}),e&&!r||!e&&o&&!(n!=null&&n.startAccelerometer)){s=!1,H("Motion unavailable");return}H("Motion on",!0)}}function V(){var p,h,M,c;s=!1,r&&((p=n==null?void 0:n.offGyroscopeChange)==null||p.call(n,O),(h=n==null?void 0:n.stopGyroscope)==null||h.call(n,{}),r=!1),d&&((M=n==null?void 0:n.offAccelerometerChange)==null||M.call(n,W),(c=n==null?void 0:n.stopAccelerometer)==null||c.call(n),d=!1),b.x=0,b.y=0,x=null,v=null}let ce=l.querySelector(".sensor");return ce&&S(ce,"click",p=>{p.stopPropagation(),C(),le()}),S(window,"pagehide",V),S(document,"visibilitychange",()=>{document.hidden&&V()}),S(window,"message",p=>{var h;p.source!==parent||((h=p.data)==null?void 0:h.type)!=="playable-active"||(u=p.data.active===!0,u||(V(),g==null||g.suspend().catch(()=>{})))}),{state:b,start:le,stop:V,recenter(){x=null}}}function _(e){let o=390,f=598,t=e.getContext("2d");function n(){let s=e.getBoundingClientRect();o=Math.max(1,s.width),f=Math.max(1,s.height);let r=Math.min(2,window.devicePixelRatio||1);e.width=Math.round(o*r),e.height=Math.round(f*r),t.setTransform(r,0,0,r,0,0)}return n(),S(window,"resize",n),{ctx:t,get W(){return o},get H(){return f}}}function Q(e){let o=0;function f(t){if(J)return;let n=Math.min(.034,(t-(o||t))/1e3);o=t,document.hidden||e(u?n:0,t/1e3),requestAnimationFrame(f)}requestAnimationFrame(f)}S(window,"pagehide",()=>{J=!0,Y.splice(0).forEach(e=>e()),g==null||g.close().catch(()=>{})});let Z={};function L(e,o){return Z[e]??o}async function he(e=()=>{}){let o,f=new AbortController;try{o=setTimeout(()=>f.abort(),1800);let t=await fetch("./game.config.json",{signal:f.signal});if(!t.ok)throw new Error("Config unavailable");let n=await t.json();for(let s of["texts","tweaks","images"])for(let r of Array.isArray(n[s])?n[s]:[])r&&typeof r.id=="string"&&(Z[r.id]=s==="images"?r.path:r.value);e(),l.dataset.config="loaded"}catch{l.dataset.config="defaults"}finally{clearTimeout(o)}}I(`
body{background:#170b08;color:#efddac;font-family:Georgia,serif}
.fortune{height:100%;width:100%;position:relative;overflow:hidden;touch-action:none;background:linear-gradient(#16070520,#13060245),url('./assets/shrine.webp') center/cover}
.object{position:absolute;left:50%;top:49%;height:47.6%;width:15.967vh;max-width:35.7%;transform:translate(-50%,-50%);transform-origin:50% 95%;filter:drop-shadow(6px 11px 9px #0009);touch-action:none}
.tube{position:absolute;inset:0;width:100%;height:100%;object-fit:fill;z-index:1;pointer-events:none;user-select:none;-webkit-user-drag:none}
.tube-front{z-index:4;clip-path:polygon(0 4.8%,7% 4.8%,15% 7%,30% 9%,50% 9.6%,70% 9%,85% 7%,94% 4.8%,100% 4.8%,100% 100%,0 100%)}
.sticks{position:absolute;inset:0;z-index:2;pointer-events:none}
.stick{position:absolute;display:block;max-width:none;transform-origin:50% 100%;pointer-events:none;user-select:none;-webkit-user-drag:none;will-change:transform}
.stick.chosen{z-index:6;transform-origin:50% 50%}
.fortune .guide{top:78%;color:#eed9ac;text-shadow:0 2px 4px #000;font-weight:400;font-family:Georgia,serif;font-size:18px}
.fortune .sensor{bottom:50px;background:#2e140ebb;border-color:#947345;color:#ebd9b0}
.result{position:absolute;inset:0;z-index:20;display:grid;place-items:center;background:#0c06045e}.result[hidden]{display:none}
.paper{position:relative;width:calc(100% - 60px);max-width:330px;min-height:280px;border:2px solid #d5b76d;outline:1px solid #594620;outline-offset:-10px;padding:38px 25px 28px;text-align:center;color:#553917;background:radial-gradient(ellipse at 50% 25%,#faedbd,#d5b66e);box-shadow:0 15px 40px #0008}
.seal{position:absolute;top:-18px;left:calc(50% - 17px);width:34px;height:34px;border-radius:50%;background:#791b24;border:2px solid #b99a5e;color:#f1d291;display:grid;place-items:center;font-size:18px}
.eyebrow{font:12px UIBody,Arial,sans-serif;letter-spacing:2px}.paper h1{font:24px Georgia,serif;margin:25px 0 12px}.paper p{font:16px/1.6 Georgia,serif;margin:0 0 24px}
.paper button{background:#7a1822;color:#f1deb2;border:1px solid #b58b52;padding:11px 22px;box-shadow:0 3px 6px #523a2140;font:16px Georgia,serif;min-height:44px}
.meter{position:absolute;left:calc(50% - 42px);bottom:100px;width:84px;height:2px;background:#dfbd6333;overflow:hidden}.meter i{display:block;height:100%;width:0;background:#d8b66f}
`),Ge(l,`<div class="fortune">
 <div class="object" role="img" aria-label="Shake the cylinder of individual bamboo fortune sticks">
  <img class="tube" src="./assets/physical-v2/cylinder.webp" alt="">
  <div class="sticks"></div>
  <img class="tube tube-front" src="./assets/physical-v2/cylinder.webp" alt="" aria-hidden="true">
 </div>
 <div class="guide">Shake to reveal your fortune</div><div class="meter"><i></i></div><button class="sensor">Enable motion</button>
 <div class="result" hidden><div class="paper"><span class="seal">\u2726</span><div class="eyebrow">YOUR DRAW</div><h1></h1><p></p><button>Draw again</button></div></div>
</div>`);let D=[["Steady Fortune","Keep your pace. What you build now will last."],["A New Beginning","A small step today opens a door tomorrow."],["Good Company","A kindred spirit is closer than you think."],["Quiet Luck","The answer arrives when you give it room."],["Bright Prospects","Your patience is about to bear fruit."],["A Happy Surprise","Leave a little space for the unexpected."],["Trust Your Path","You have more courage than you know."],["The Right Moment","When the opportunity comes, take the first step."]],w=l.querySelector(".object"),m=l.querySelector(".sticks"),U=l.querySelector(".result"),ke=l.querySelector(".meter i"),Me=[1,2,3].map(e=>"./assets/physical-v2/stick"+e+".webp"),ie=[32/850,35/850,42/850],j=[],i={angle:0,av:0,x:0,vx:0,targetX:0,frameX:0,frameY:0,thrustY:0,zoom:1},$=0,z="ready",A=0,de=!1,ee=null,ue=0,Se=0,Ce=0,ze=-1,ae=1,a=null,ge=0,me=-1/0,F=0,re=0,xe=0,se=0,be=0,Xe=2.8,Te=-.28,te=e=>(e=y(e,0,1),e*e*(3-2*e));for(let e=0;e<3;e++)for(let o=0;o<7;o++){let f=e*7+o,t=(o+e)%3,n=document.createElement("img");n.className="stick",n.src=Me[t],n.alt="",n.setAttribute("aria-hidden","true"),n.draggable=!1,n.style.zIndex=String(e+1),n.style.filter="brightness("+(.87+e*.065)+")";let s=.3+o*.066+(Math.random()-.5)*.012,r=.74+e*.018,d=.21+o*.095+(Math.random()-.5)*.012,x=Math.atan((d-s)*(369/1100)/(r-.065)),v={el:n,variant:t,row:e,col:o,rootX:s,rootY:r,length:.95+Math.random()*.11,rest:x,angle:x,av:0,bob:0,bv:0,lift:0};j.push(v),m.append(n),n.onload=()=>{n.naturalHeight&&(ie[t]=n.naturalWidth/n.naturalHeight)}}l.dataset.stickCount=String(j.length);let Ae=B({shake:!0,onShake:()=>{ae*=-1,ye(.48,ae)}});function ye(e,o=1){if(!u||z!=="ready")return;if(!a){let s=j.filter(r=>r.col===6);a=s[Math.floor(Math.random()*s.length)],a.el.dataset.emerging="true"}let f=y(Number(L("SHAKE_EFFORT",2.45)),1,6);C(),X(),$=y($+e/f,0,1);let t=Math.min(1,e*5);i.av=y(i.av+o*(20+t*80),-180,180);for(let s of j)s.av-=o*t*(.9+Math.random()*1.2),s.bv-=t*(.06+Math.random()*.12);let n=performance.now();me=n,n-Ce>140&&(N(460+Math.random()*250,.05,.08,"triangle",210),Ce=n)}S(w,"pointerdown",e=>{!u||z!=="ready"||ee!==null||e.isPrimary===!1||(C(),Ae.start(),w.setPointerCapture(e.pointerId),ee=e.pointerId,de=!0,Se=ue=e.clientX)}),S(w,"pointermove",e=>{if(!de||e.pointerId!==ee||z!=="ready")return;let o=e.clientX-ue;ue=e.clientX,i.targetX=y((e.clientX-Se)*.3,-22,22),Math.abs(o)>1&&ye(Math.abs(o)/180,Math.sign(o))});function ne(){let e=ee;de=!1,ee=null,i.targetX=0,e!==null&&w.hasPointerCapture(e)&&w.releasePointerCapture(e)}for(let e of["pointerup","pointercancel","lostpointercapture"])S(w,e,ne);S(window,"keydown",e=>{e.code==="Space"&&!e.repeat&&(e.preventDefault(),Ae.start(),ae*=-1,ye(.37,ae))}),S(document,"visibilitychange",()=>{document.hidden&&ne()}),S(window,"message",e=>{var o;e.source===parent&&((o=e.data)==null?void 0:o.type)==="playable-active"&&!e.data.active&&ne()});function Ie(){ne(),a!=null&&a.outside&&m.append(a.el),z="ready",$=0,A=0,a=null,ge=0,me=-1/0,F=0,re=0,xe=0,se=0,be=0,U.hidden=!0,ke.style.width="0%",Object.assign(i,{angle:0,av:0,x:0,vx:0,targetX:0,frameX:0,frameY:0,thrustY:0,zoom:1});for(let e of j)e.angle=e.rest,e.av=0,e.bob=0,e.bv=0,e.lift=0,e.outside=!1,e.freePose=null,e.outsideStart=null,e.outsideProgress=0,e.el.style.visibility="visible",e.el.style.zIndex=String(e.row+1),delete e.el.dataset.emerging;Ye(0,w.clientWidth,w.clientHeight),Ee(w.clientWidth,w.clientHeight),l.dataset.phase=z}S(l.querySelector(".paper button"),"click",Ie);function qe(){let e=Math.floor(Math.random()*D.length);e===ze&&(e=(e+1)%D.length),ze=e,l.querySelector(".paper h1").textContent=D[e][0],l.querySelector(".paper p").textContent=D[e][1],U.hidden=!1,z="revealed",l.dataset.phase=z,N(660,.5,.07,"sine",880)}function Pe(e,o){e.pose=o,e.el.style.left=o.x-o.width/2+"px",e.el.style.top=o.y-o.length+"px",e.el.style.width=o.width+"px",e.el.style.height=o.length+"px",e.el.style.transform="rotate("+o.angle*180/Math.PI+"deg)"}function Ye(e,o,f){for(let t of j){if(t===a&&t.freePose){let G=t.length*f,b=y(G*ie[t.variant],7,16);t.angle=t.freePose.angle,Pe(t,{x:t.freePose.x*o,y:t.freePose.y*f,length:G,width:b,angle:t.angle});continue}let n=t===a,s=Math.max(.01,t.rootY-.03),r=n?y(t.lift/s,0,1):0,d=n?t.rest*(1-r)+Te*r:t.rest,x=n?58:38+t.row*5+t.col%3*3;t.av+=(-(t.angle-d)*x-t.av*(n?10:6.5)-i.av*Math.PI/180*.11)*e,t.angle+=t.av*e,t.bv+=(-t.bob*86-t.bv*8)*e,t.bob=y(t.bob+t.bv*e,-.065,.012);let v=(t.rootY+t.bob-t.lift)*f,T=t.rootX*o;if(v>f*.065){let G=Math.max(2,v-f*.065),b=y(t.length*f*ie[t.variant],7,16)/2,R=Math.atan((o*.13+b-T)/G),O=Math.atan((o*.87-b-T)/G);t.angle<R&&(t.angle=R,t.av=n?Math.max(0,t.av):Math.abs(t.av)*.3,n||(t.bv-=.01)),t.angle>O&&(t.angle=O,t.av=n?Math.min(0,t.av):-Math.abs(t.av)*.3,n||(t.bv-=.01))}let E=t.length*f,q=y(E*ie[t.variant],7,16);Pe(t,{x:T,y:v,length:E,width:q,angle:t.angle})}}function Ee(e,o,f=0){if(i.frameX=0,i.frameY=0,i.zoom=1,a){let t=i.angle*Math.PI/180,n=Math.cos(t),s=Math.sin(t),r=e*.5,d=o*.95,x=l.clientWidth*.5-e*.5+i.x,v=l.clientHeight*.49-o*.5+i.thrustY,T=(c,k,P=i.zoom)=>({x:x+r+P*((c-r)*n-(k-d)*s),y:v+d+P*((c-r)*s+(k-d)*n)}),E=[{x:0,y:0},{x:e,y:0},{x:e,y:o},{x:0,y:o}];for(let c of j){let k=c.pose;if(!k)continue;let P=Math.cos(k.angle),fe=Math.sin(k.angle),pe=k.width/2;for(let K of[0,k.length])for(let oe of[-1,1])E.push({x:k.x+fe*K+oe*P*pe,y:k.y-P*K+oe*fe*pe})}let q=E.map(c=>T(c.x,c.y,1)),G=Math.max(...q.map(c=>c.x))-Math.min(...q.map(c=>c.x)),b=Math.max(...q.map(c=>c.y))-Math.min(...q.map(c=>c.y)),R=a.outside?1-a.outsideProgress:y((a.lift-.1)/(a.rootY+.045-.1),0,1),O=1-.18*te(R);i.zoom=Math.min(O,Math.max(1,l.clientWidth-60)/Math.max(1,G),Math.max(1,l.clientHeight-150)/Math.max(1,b));let W=E.map(c=>T(c.x,c.y)),H=Math.min(...W.map(c=>c.x)),le=Math.max(...W.map(c=>c.x)),V=Math.min(...W.map(c=>c.y)),ce=Math.max(...W.map(c=>c.y)),p=(c,k,P,fe=30,pe=30)=>{let K=fe-c,oe=P-pe-k;if(K<=oe+.01)return y(0,K,Math.max(K,oe));let we=8-c,ve=P-8-k;return we<=ve?y(0,we,ve):(we+ve)/2};i.frameX=p(H,le,l.clientWidth),i.frameY=p(V,ce,l.clientHeight,30,120);let h=a.pose,M=T(h.x+Math.sin(h.angle)*h.length/2,h.y-Math.cos(h.angle)*h.length/2);M.x+=i.frameX,M.y+=i.frameY,a.worldCenter&&f>0&&(a.velocity={x:(M.x-a.worldCenter.x)/f,y:(M.y-a.worldCenter.y)/f}),a.worldCenter=M}w.style.transform=`translate(-50%,-50%) translate(${i.x+i.frameX}px,${i.frameY+i.thrustY}px) rotate(${i.angle}deg) scale(${i.zoom})`}Q(e=>{let o=w.clientHeight,f=w.clientWidth;if(i.av+=(-i.angle*70-i.av*10)*e,i.angle=y(i.angle+i.av*e,-11,11),i.vx+=((i.targetX-i.x)*80-i.vx*10)*e,i.x+=i.vx*e,z==="ready"&&($=Math.max(0,$-e*.025),a)){performance.now()-me<650&&(ge+=e),F=Math.min($,y(ge/Xe,0,1));let t=(a.rootY-.03)*.18*F;a.lift+=(t-a.lift)*Math.min(1,e*3.5),F>=.999&&(z="picking",A=0,re=a.lift,xe=i.angle,se=i.angle,be=i.thrustY,ne(),l.dataset.phase=z)}if(z==="picking"){A+=e;let t=y(A/.4,0,1),n=1-te(t),s=Math.sin(t*Math.PI*4)*Math.sin(t*Math.PI)*(1-.3*t);i.angle=xe*n+6*s,i.thrustY=be*n+3*s,e>0&&(i.av=(i.angle-se)/e),se=i.angle;let r=a.rootY+.045;if(A<1.35)a.lift=re+(r-re)*te((A-.25)/1.1);else if(A<1.85)a.lift=r+.008*Math.sin((A-1.35)/.5*Math.PI);else if(!a.outsideStart)a.lift=r;else if(A<2.45){let d=te((A-1.85)/.6),x=a.outsideStart;a.freePose={x:x.x+(-.8-x.x)*d,y:x.y+(-.055-x.y)*d,angle:x.angle+(.08-x.angle)*d}}else{let d=te((A-2.45)/1);a.freePose={x:-.8,y:-.055+.995*d,angle:.08},a.outsideProgress=d}}if(Ye(e,f,o),Ee(f,o,e),ke.style.width=F*100+"%",l.dataset.shakeProgress=F.toFixed(3),z==="picking"&&A>=1.35&&!a.outside){let t=a.pose;t.y+Math.abs(Math.sin(t.angle))*t.width/2<=o*.035&&(w.append(a.el),a.el.style.zIndex="6",a.outside=!0,a.outsideProgress=0)}if(z==="picking"&&A>=1.85&&a.outside&&!a.outsideStart){let t=a.pose;a.outsideStart={x:t.x/f,y:t.y/o,angle:t.angle}}z==="picking"&&A>=3.55&&(i.thrustY=0,i.angle=0,qe())}),Ie(),he(()=>{l.querySelector(".guide").textContent=String(L("GUIDE","Shake to reveal your fortune")),l.querySelector(".fortune").style.backgroundImage="linear-gradient(#16070520,#13060245),url("+JSON.stringify(String(L("BACKGROUND","./assets/shrine.webp")))+")",l.querySelectorAll(".tube").forEach(e=>{e.src=String(L("TUBE","./assets/physical-v2/cylinder.webp"))});for(let e of j)e.el.src=String(L("STICK_"+(e.variant+1),Me[e.variant]))})})();(()=>{let l=document.createElement("style");l.dataset.batch3Ui="20261116",l.textContent=`
@font-face{font-family:UIBody;src:url('./assets/ui/Poppins-Regular.woff2') format('woff2');font-weight:400;font-style:normal;font-display:swap}
@font-face{font-family:UIBody;src:url('./assets/ui/Poppins-Bold.woff2') format('woff2');font-weight:600 900;font-style:normal;font-display:swap}
html,body,#root{font-family:UIBody,system-ui,sans-serif;-webkit-text-size-adjust:100%}
button{font-family:UIBody,system-ui,sans-serif;font-size:16px;font-weight:700;line-height:1.3;min-height:44px}
button:focus-visible{outline:3px solid currentColor;outline-offset:4px}
button:disabled{opacity:.55}
[hidden]{display:none!important}
.guide{font-size:18px;line-height:1.4;text-wrap:balance}
.hud{top:30px;left:30px;right:30px;font-size:28px;line-height:1.2;font-variant-numeric:tabular-nums}
.hud.center{justify-content:center}
.bottom{bottom:50px;left:30px;right:30px;gap:10px}
.bottom .capability{min-height:44px;padding:10px 14px;font-size:14px;line-height:1.25;white-space:normal}
.status{font-size:13px;line-height:1.4;bottom:108px;text-wrap:balance}
.pill{font-size:16px;line-height:1.3;min-height:44px;padding:11px 22px}
.modal{padding:30px 30px 50px}
.result{max-height:100%;overflow-y:auto;padding:28px 22px}
.result h2{font-family:Playful,UIBody,sans-serif;font-size:24px;line-height:1.25;text-wrap:balance;overflow-wrap:anywhere}
.result p{font-size:15px;line-height:1.6;overflow-wrap:anywhere}
.result .value{line-height:1.2;overflow-wrap:anywhere}
.smallcaps{font-size:12px;letter-spacing:1.4px;line-height:1.4}

.fortune .guide{font:400 18px/1.4 Georgia,serif;top:78%;left:30px;right:30px}
.fortune .sensor{bottom:50px;min-height:44px;font:700 14px/1.3 UIBody,system-ui,sans-serif}
.fortune .result{padding:30px 30px 50px;overflow:auto;display:grid}
.paper{width:100%;max-width:330px;padding:36px 25px 28px}
.paper h1{font-size:24px;line-height:1.3}.paper p{font-size:16px;line-height:1.6}
.paper button{font-size:16px;min-height:44px}.eyebrow{font:400 12px/1.4 UIBody,system-ui,sans-serif;letter-spacing:2px}
.fortune .meter{bottom:100px}
`,document.head.append(l)})();})();
