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

(()=>{function qe(s,ne){if(!s)throw new Error("Game mount target is missing");let v=String(ne??""),X=b=>b.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(M,y)=>{if(y[0]==="#"){let d=y[1].toLowerCase()==="x",x=parseInt(y.slice(d?2:1),d?16:10);return x>0&&x<=1114111?String.fromCodePoint(x):"\uFFFD"}return{amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0"}[y.toLowerCase()]||M});for(;s.firstChild;)s.removeChild(s.firstChild);let I=[{element:s,tag:"",svg:s.namespaceURI==="http://www.w3.org/2000/svg"}],ie=/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i,w=0;for(;w<v.length;){if(v.startsWith("<!--",w)){let f=v.indexOf("-->",w+4);w=f<0?v.length:f+3;continue}if(v[w]!=="<"){let f=v.indexOf("<",w),F=f<0?v.length:f;I[I.length-1].element.appendChild(document.createTextNode(X(v.slice(w,F)))),w=F;continue}let b=w+1,M="";for(;b<v.length;b++){let f=v[b];if(M)f===M&&(M="");else if(f==='"'||f==="'")M=f;else if(f===">")break}if(b>=v.length)throw new Error("Incomplete game markup");let y=v.slice(w+1,b);if(w=b+1,/^\s*!/.test(y))continue;let d=/^\s*\/\s*([\w:-]+)/.exec(y);if(d){for(let f=I.length-1;f>0;f--)if(I[f].tag.toLowerCase()===d[1].toLowerCase()){I.length=f;break}continue}let x=/^\s*([\w:-]+)/.exec(y);if(!x)throw new Error("Invalid game markup");let S=x[1],l=I[I.length-1],Y=S.toLowerCase()==="svg"||l.svg&&l.tag.toLowerCase()!=="foreignobject",z=Y?document.createElementNS("http://www.w3.org/2000/svg",S):document.createElement(S),$=y.slice(x[0].length).replace(/\/\s*$/,""),D=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,C;for(;C=D.exec($);){let f=C[1],F=X(C[2]??C[3]??C[4]??"");z.setAttribute(f,F)}l.element.appendChild(z),!ie.test(S)&&!/\/\s*$/.test(y)&&I.push({element:z,tag:S,svg:Y})}return v}(()=>{"use strict";let s=document.getElementById("root"),ne=(e,t,o)=>Math.max(t,Math.min(o,e)),v=(e,t)=>e+Math.random()*(t-e),X=e=>e[Math.floor(Math.random()*e.length)],I=e=>e[e.length-1],ie=e=>{for(let t=e.length-1;t>0;t--){let o=Math.floor(Math.random()*(t+1));[e[t],e[o]]=[e[o],e[t]]}return e},w=[],b=[],M=!0,y=!1,d;function x(e,t,o,a){e.addEventListener(t,o,a),w.push(()=>e.removeEventListener(t,o,a))}function S(e,t,o="#faf8f1"){let a=document.createElement("style");a.textContent="@font-face{font-family:Playful;src:url('./assets/playful.woff2')}*{box-sizing:border-box}html,body,#root{width:100%;height:100%;margin:0;overflow:hidden}body{font-family:Arial,sans-serif;color:#24252a;-webkit-tap-highlight-color:transparent}button{font:inherit;border:0;cursor:pointer;touch-action:manipulation;min-height:42px;color:inherit}button:disabled{opacity:.4;cursor:default}button:focus-visible{outline:3px solid #5ca1d5;outline-offset:4px}.fit{position:absolute;width:390px;height:598px;transform-origin:0 0;overflow:hidden}canvas.stage{display:block;width:390px;height:598px;touch-action:none}.hud{position:absolute;left:30px;right:30px;top:28px;display:flex;justify-content:space-between;align-items:center;z-index:6;font-size:28px;font-weight:700;pointer-events:none}.hud.center{justify-content:center}.guide{position:absolute;z-index:9;top:185px;left:30px;right:30px;text-align:center;font-size:18px;font-weight:700;line-height:1.4;pointer-events:none;animation:breathe 2.2s ease-in-out infinite;transition:opacity .22s}.guide.gone{opacity:0;visibility:hidden}.pill{padding:11px 22px;background:#26262a;color:#fff;border-radius:26px;font-size:15px;font-weight:700}.quiet{background:transparent;color:inherit;border:1px solid #24252a40}.bottom{position:absolute;left:30px;right:30px;bottom:32px;display:flex;gap:10px;justify-content:center;align-items:center;z-index:8}.capability{font-size:13px;padding:9px 17px;border:1px solid #25252a25;border-radius:24px;background:#ffffffcf;min-height:40px}.status{position:absolute;left:30px;right:30px;bottom:82px;z-index:8;text-align:center;font-size:12px;color:#777;pointer-events:none}.modal{position:absolute;inset:0;z-index:30;background:#22242c33;display:grid;place-items:center;padding:30px}.modal[hidden]{display:none}.result{width:100%;max-width:320px;border-radius:22px;padding:32px 22px;background:#fffcf3;text-align:center;box-shadow:0 12px 50px #0002}.result h2{font-size:24px;line-height:1.2;margin:0 0 13px}.result .value{font-size:48px;font-weight:800;margin:12px 0}.result p{font-size:15px;line-height:1.5}.result button{margin-top:14px}.smallcaps{font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase}.flash{position:absolute;inset:0;z-index:25;background:white;pointer-events:none;opacity:0}.flash.fire{animation:flash .35s ease-out}@keyframes flash{from{opacity:.95}to{opacity:0}}@keyframes breathe{50%{opacity:.66;transform:scale(.975)}}@media(prefers-reduced-motion:reduce){.guide{animation:none}}"+e,document.head.append(a),s.style.background=o,qe(s,'<div class="fit">'+t+"</div>");let n=s.querySelector(".fit");function i(){let r=s.getBoundingClientRect(),c=Math.min(r.width/390,r.height/598);n.style.transform=`translate(${(r.width-390*c)/2}px,${(r.height-598*c)/2}px) scale(${c})`,s.dataset.layout=`${Math.round(r.width)}x${Math.round(r.height)}`}i(),x(window,"resize",i)}function l(e){return s.querySelector(e)}function Y(){var e;(e=l(".guide"))==null||e.classList.add("gone")}function z(e){s.dataset.phase=e}function $(){D(),Y()}function D(){try{d||(d=new(window.AudioContext||window.webkitAudioContext)),d.state==="suspended"&&d.resume().catch(()=>{})}catch{}}function C(e=450,t=.08,o=.18,a="sine",n=0){if(!(!d||!M))try{let i=d.createOscillator(),r=d.createGain(),c=d.currentTime;i.type=a,i.frequency.setValueAtTime(e,c),n&&i.frequency.exponentialRampToValueAtTime(Math.max(30,n),c+t),r.gain.setValueAtTime(.001,c),r.gain.exponentialRampToValueAtTime(o,c+.006),r.gain.exponentialRampToValueAtTime(.001,c+t),i.connect(r),r.connect(d.destination),i.start(c),i.stop(c+t+.02),i.onended=()=>{i.disconnect(),r.disconnect()}}catch{}}function f(){C(523,.12,.18),setTimeout(()=>C(784,.17,.16),100)}function F(){C(180,.22,.18,"triangle",65)}function ge(e){let t=0;function o(a){if(y)return;let n=Math.min(.035,(a-(t||a))/1e3);t=a,document.hidden||e(M?n:0,a/1e3),requestAnimationFrame(o)}requestAnimationFrame(o)}function Be(){let e=l("canvas.stage"),t=e.getContext("2d"),o=Math.min(2,window.devicePixelRatio||1);return e.width=390*o,e.height=598*o,t.scale(o,o),{canvas:e,ctx:t}}function je(e,t=l("canvas.stage")){let o=t.getBoundingClientRect();return{x:(e.clientX-o.left)*390/o.width,y:(e.clientY-o.top)*598/o.height}}function re(e,t,o,a,n,i){i=Math.min(Math.abs(a)/2,Math.abs(n)/2,i),e.moveTo(t+i,o),e.lineTo(t+a-i,o),e.quadraticCurveTo(t+a,o,t+a,o+i),e.lineTo(t+a,o+n-i),e.quadraticCurveTo(t+a,o+n,t+a-i,o+n),e.lineTo(t+i,o+n),e.quadraticCurveTo(t,o+n,t,o+n-i),e.lineTo(t,o+i),e.quadraticCurveTo(t,o,t+i,o),e.closePath()}function Ue(e,t,o,a,n,i,r,c){e.beginPath(),re(e,t,o,a,n,i),r&&(e.fillStyle=r,e.fill()),c&&(e.strokeStyle=c,e.stroke())}function Re(e,t,o,a,n,i){e.beginPath(),e.arc(t,o,Math.max(.01,a),0,Math.PI*2),n&&(e.fillStyle=n,e.fill()),i&&(e.strokeStyle=i,e.stroke())}function Le(e,t,o,a,n,i,r=2){e.beginPath(),e.moveTo(t,o),e.lineTo(a,n),e.strokeStyle=i,e.lineWidth=r,e.stroke()}function $e(e,t,o,a,n=18,i="#25252a",r="UIBody",c="center"){e.font=`700 ${n}px ${r}`,e.fillStyle=i,e.textAlign=c,e.textBaseline="middle",e.fillText(t,o,a)}let se=[];function Q(e){let t=e.split("/").pop().replace(/\.[^.]+$/,"").replace(/[^a-zA-Z0-9]/g,"_").toUpperCase();return String(ee(t,e))}function xe(e){let t=new Image;return t.onerror=()=>{s.dataset.assetIssue="image"},t.src=Q(e),se.push({im:t,path:e}),t}function H(e,t,o,a,n,i){if(!t)return!1;let r=t.videoWidth||t.naturalWidth||t.width,c=t.videoHeight||t.naturalHeight||t.height;if(!r||!c)return!1;let g=Math.max(n/r,i/c);return e.save(),e.beginPath(),e.rect(o,a,n,i),e.clip(),e.drawImage(t,o+(n-r*g)/2,a+(i-c*g)/2,r*g,c*g),e.restore(),!0}function Fe(e,t,o,a,n){e.save(),e.beginPath(),e.arc(o,a,n,0,Math.PI*2),e.clip(),H(e,t,o-n,a-n,n*2,n*2),e.restore()}function Oe(e,t,o,a){let n=l(".modal");if(!n)return;n.hidden=!1,n.querySelector("h2").textContent=e,n.querySelector(".value").textContent=t,n.querySelector("p").textContent=o;let i=n.querySelector("button");i.onclick=()=>{n.hidden=!0,$(),a()},z("result")}function Ne(e="Play again"){return`<div class="modal" hidden><section class="result"><h2></h2><div class="value"></div><p></p><button class="pill">${e}</button></section></div>`}function be(){let e=l(".flash");e&&(e.classList.remove("fire"),e.offsetWidth,e.classList.add("fire"))}let le=[];function ce(e){M=e,e||d==null||d.suspend().catch(()=>{});for(let t of le)t(e)}x(window,"message",e=>{var t;e.source===parent&&((t=e.data)==null?void 0:t.type)==="playable-active"&&ce(e.data.active===!0)}),x(document,"visibilitychange",()=>{ce(!document.hidden)}),x(window,"pagehide",()=>{y=!0,w.splice(0).forEach(e=>e()),b.splice(0).forEach(e=>e()),d==null||d.close().catch(()=>{})});let pe={};function ee(e,t){return pe[e]??t}async function ye(e=()=>{}){let t=new AbortController,o=setTimeout(()=>t.abort(),1600);try{let a=await fetch("./game.config.json",{signal:t.signal});if(!a.ok)throw Error("Config unavailable");let n=await a.json();for(let i of["texts","tweaks","images"])for(let r of n[i]||[])pe[r.id]=i==="images"?r.path:r.value;for(let i of se){let r=Q(i.path);i.im.getAttribute("src")!==r&&(i.im.src=r)}for(let i of s.querySelectorAll('img[src^="./assets/"]'))i.src=Q(i.getAttribute("src"));e(),s.dataset.config="loaded"}catch{s.dataset.config="defaults"}finally{clearTimeout(o)}}let T=null,O="user",A=!1,N=0,te=!1,ve=new URLSearchParams(location.search).get("lang")==="it"||document.documentElement.lang==="it",h=(e,t)=>ve?t:e;function U(){let e=l("video.preview");return te&&(T!=null&&T.getVideoTracks().some(t=>t.readyState==="live"&&t.enabled))&&(e==null?void 0:e.readyState)>=2&&e.videoWidth>0&&e.videoHeight>0?e:null}function R(e,t){s.dataset.camera=e;let o=l(".cam-status"),a=l(".cam-enable");o&&(o.textContent=t),a&&(a.disabled=!1,a.setAttribute("aria-pressed",String(e==="enabled")),a.textContent=A?h("Connecting\u2026 \xB7 Cancel","Connessione\u2026 \xB7 Annulla"):e==="enabled"?h("Camera on \xB7 Stop","Fotocamera attiva \xB7 Stop"):h("Enable camera","Attiva fotocamera"));for(let n of s.querySelectorAll(".shutter,.cam-capture"))n.disabled=!U();G()}function P(){N++,te=!1,A=!1;let e=T;T=null,e==null||e.getTracks().forEach(o=>o.stop());let t=l("video.preview");t&&(t.pause(),t.srcObject=null),R("idle",h("Enable your camera to take a photo","Attiva la fotocamera per scattare una foto"))}async function de(){var o;if(A)return;P();let e=++N;A=!0,R("requesting",h("Waiting for your camera\u2026","In attesa della fotocamera\u2026"));let t;try{if(!((o=navigator.mediaDevices)!=null&&o.getUserMedia))throw Error("Camera API unavailable");if(t=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:O}},audio:!1}),y||!M||e!==N){t.getTracks().forEach(i=>i.stop());return}T=t;let a=l("video.preview");a.muted=!0,a.playsInline=!0,a.srcObject=t;let n;try{await Promise.race([a.play(),new Promise((i,r)=>{n=setTimeout(()=>r(Error("Camera playback did not start")),7e3)})])}finally{clearTimeout(n)}if(await new Promise((i,r)=>{let c,g=()=>{clearTimeout(c),a.removeEventListener("loadeddata",m),a.removeEventListener("canplay",m)},m=()=>{a.readyState>=2&&a.videoWidth>0&&a.videoHeight>0&&(g(),i())};a.addEventListener("loadeddata",m),a.addEventListener("canplay",m),c=setTimeout(()=>{g(),r(Error("No camera frame received"))},7e3),m()}),y||!M||e!==N){t.getTracks().forEach(i=>i.stop());return}te=!0,A=!1;for(let i of t.getVideoTracks())x(i,"ended",()=>{T===t&&(P(),R("unavailable",h("Camera disconnected \xB7 try again","Fotocamera scollegata \xB7 riprova")))});R("enabled",h("Camera ready \xB7 take a photo","Fotocamera pronta \xB7 scatta una foto"))}catch(a){if(t==null||t.getTracks().forEach(i=>i.stop()),e!==N)return;P();let n=(a==null?void 0:a.name)==="NotAllowedError"||(a==null?void 0:a.name)==="SecurityError";R("unavailable",n?h("Camera access is blocked \xB7 allow it and retry","Accesso alla fotocamera bloccato \xB7 consenti e riprova"):h("No camera image received \xB7 try again","Nessuna immagine dalla fotocamera \xB7 riprova"))}}function we(e=600,t=800,o=!0){let a=U();if(!a)return null;let n=document.createElement("canvas");n.width=e,n.height=t;let i=n.getContext("2d");return o&&O==="user"&&(i.translate(e,0),i.scale(-1,1)),H(i,a,0,0,e,t)?n:null}function ke(e,t="#f0ede5"){let o=e.getContext("2d"),a=e.width,n=e.height;o.fillStyle=t,o.fillRect(0,0,a,n);let i=U();if(i){o.save(),O==="user"&&(o.translate(a,0),o.scale(-1,1)),H(o,i,0,0,a,n),o.restore();return}o.save(),o.translate(a/2,n/2-8);let r=Math.min(a,n)/160;o.scale(r,r),o.strokeStyle="#767268",o.lineWidth=3,o.lineJoin="round",o.beginPath(),re(o,-29,-19,58,38,6),o.stroke(),o.beginPath(),o.arc(0,0,10,0,Math.PI*2),o.stroke(),o.beginPath(),o.moveTo(-17,-19),o.lineTo(-12,-27),o.lineTo(12,-27),o.lineTo(17,-19),o.stroke(),o.restore(),o.fillStyle="#68645b",o.font=`500 ${Math.max(15,a/23)}px UIBody,Arial`,o.textAlign="center",o.textBaseline="middle",o.fillText(A?h("Connecting\u2026","Connessione\u2026"):h("Your camera image","La tua fotocamera"),a/2,n/2+Math.min(a,n)*.25)}function Me(){var t;(t=l("video.preview"))==null||t.setAttribute("aria-hidden","true");let e=document.createElement("style");e.textContent='.preview{display:block!important;position:absolute!important;width:1px!important;height:1px!important;left:0;bottom:0;opacity:.001;pointer-events:none}.cam-enable[aria-pressed="true"]{border-color:#47754b;background:#edf5e9;color:#315b35}',document.head.append(e),x(l(".cam-enable"),"click",()=>{D(),T||A?P():de()}),l(".cam-flip")&&x(l(".cam-flip"),"click",()=>{O=O==="user"?"environment":"user",P(),de()}),le.push(o=>{o||P()}),b.push(P),R("idle",h("Enable your camera to take a photo","Attiva la fotocamera per scattare una foto"))}function me(){let e=String(ee("PAPER_BACKDROP","./assets/paper-print-v1.svg"));s.style.backgroundColor="#e9e0c7",s.style.backgroundImage="url("+JSON.stringify(e)+")",s.style.backgroundSize="256px 256px",s.style.backgroundRepeat="repeat"}function Ce(){me();let e=document.createElement("style");e.textContent=`#root{position:relative;isolation:isolate;color:#282723}
 #root .fit{background:transparent!important}
 #root .paper-overlay{position:absolute;inset:0;z-index:40;background:#28272338;pointer-events:auto;isolation:isolate}
 #root .paper-overlay[hidden]{display:none!important}
 #root .paper-result-fit{position:absolute;width:390px;height:598px;transform-origin:0 0;font-family:UIBody,system-ui,sans-serif;pointer-events:auto}
 #root .paper-result-fit .modal{background:transparent}
 #root .result,#root .comparison,#root .strip-view{background:#fbf7e9;color:#282723;border:2px solid #282723;border-radius:12px;box-shadow:4px 5px 0 #28272322}
 #root .pill{background:#282723;color:#fff9e9;border:2px solid #282723;box-shadow:0 3px 0 #28272325}
 #root .capability,#root .stop-sugar{color:#282723;background:#fbf7e9;border:2px solid #282723;box-shadow:0 2px 0 #2827231c}
 #root .capability:disabled,#root .pill:disabled{box-shadow:none}
 #root .shutter{border-color:#282723;background:#fbf7e9}
 #root .eyebrow,#root .booth-label,#root .guide{color:#282723}
 #root .cam-status,#root .mic-status,#root .target-label{color:#625c4b}
 #root .pose-pair .meme-reference,#root .pose-pair .live{border:2px solid #282723;border-radius:7px;box-shadow:3px 4px 0 #2827231e}#root .shutter{box-shadow:inset 0 0 0 5px #e9e0c7}#root .pair canvas,#root .pair img{border:1px solid #28272340;border-radius:3px}`,document.head.append(e);let t=s.querySelector(".fit"),o=t.querySelector(".comparison,.strip-view,.modal");if(!o)return;let a=document.createElement("div"),n=document.createElement("div");a.className="paper-overlay",n.className="paper-result-fit",a.hidden=o.hidden,n.append(o),a.append(n),s.append(a),o.setAttribute("role","dialog"),o.setAttribute("aria-modal","true");function i(){a.hidden=o.hidden,t.inert=!o.hidden}let r=new MutationObserver(i);r.observe(o,{attributes:!0,attributeFilter:["hidden"]});function c(){let m=s.getBoundingClientRect(),u=Math.min(m.width/390,m.height/598),Z=`translate(${(m.width-390*u)/2}px,${(m.height-598*u)/2}px) scale(${u})`;n.style.transform=Z,t.style.transform=Z}i(),c(),x(window,"resize",c);let g=typeof ResizeObserver=="function"?new ResizeObserver(c):null;g==null||g.observe(s),b.push(()=>{r.disconnect(),g==null||g.disconnect()})}S("body{color:#292922}.fit{background:#e6e4dc}.eyebrow{position:absolute;top:58px;width:100%;text-align:center;letter-spacing:2.5px;font-size:10px}.meme-reference{position:absolute;left:78px;top:95px;width:234px;height:165px;object-fit:cover;border:8px solid #faf9f1;box-shadow:0 2px 7px #4442;transform:rotate(-3deg)}.live{position:absolute;left:78px;top:294px;width:234px;height:160px;border:8px solid #faf9f1;box-shadow:0 2px 7px #4442;transform:rotate(2deg);background:#d2cfc4;overflow:hidden}.live canvas{width:100%;height:100%;object-fit:cover}.preview{display:none}.guide{top:272px;font-size:16px}.shutter{position:absolute;left:168px;top:480px;border:3px solid #292922;background:#fff;width:54px;height:54px;border-radius:50%;box-shadow:inset 0 0 0 5px #e6e4dc}.cam-status{bottom:122px;font-size:11px}.bottom{bottom:18px}.comparison{position:absolute;inset:80px 30px 105px;z-index:15;background:#f9f7ef;padding:22px 14px;box-shadow:0 4px 20px #0002;text-align:center}.comparison[hidden]{display:none}.comparison h2{font-size:24px;margin:12px}.pair{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:24px 0}.pair canvas,.pair img{width:100%;height:205px;object-fit:cover}.pair small{display:block;text-transform:uppercase;letter-spacing:2px;font-size:9px;margin:8px}.countdown{position:absolute;top:350px;width:100%;text-align:center;z-index:12;font-size:60px;font-weight:800;color:white;text-shadow:0 2px 5px #0008}",'<div class="guide">Match the face</div><div class="pose-pair"><div class="meme-photo-frame meme-reference-frame" data-focal="wet-kitty"><img class="meme-reference" alt="Expression to imitate" src="./assets/meme-4.png"></div><div class="live"><canvas class="selfie" width="400" height="400"></canvas><div class="countdown"></div></div></div><video class="preview" playsinline autoplay muted></video><div class="status cam-status" role="status" aria-live="polite" hidden></div><div class="bottom"><button class="capability cam-enable">Enable camera</button><button class="shutter" aria-label="Take photo" hidden disabled><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7h4l2-3h6l2 3h4v13H3Z"/><circle cx="12" cy="13" r="4"/></svg><span class="shutter-label">Take photo</span></button></div><section class="comparison" hidden aria-label="Meme comparison result" aria-describedby="meme-result-description"><div class="match-summary"><div class="match-value" data-ready="false" aria-live="polite" aria-atomic="true"><strong class="match-number">\u2014</strong><span class="match-percent-sign">%</span></div><p class="match-label" id="meme-result-description">Your version of the meme.</p></div><div class="pair"><div><div class="meme-photo-frame meme-result-frame" data-focal="wet-kitty"><img alt="Original expression"></div></div><div><canvas width="320" height="320" aria-label="Your captured photo"></canvas></div></div><button class="pill next">Next</button></section><div class="flash"></div>',"#e6e4dc"),Ce();function ze(e,t=32,o=32){let a=t*o,n=new Float64Array(a),i=new Float64Array(12),r=new Float64Array(64),c=new Uint16Array(64),g=new Float64Array(64),m=0,u=0;for(let p=0;p<a;p++){let B=e[p*4],j=e[p*4+1],V=e[p*4+2],E=.2126*B+.7152*j+.0722*V;n[p]=E,m+=E,u+=E*E,i[Math.min(3,B>>6)]+=1/a,i[4+Math.min(3,j>>6)]+=1/a,i[8+Math.min(3,V>>6)]+=1/a;let oe=p%t,ae=Math.floor(p/t),K=Math.floor(ae*8/o)*8+Math.floor(oe*8/t);r[K]+=E,c[K]++}m/=a;let Z=Math.sqrt(Math.max(0,u/a-m*m)),he=0;for(let p=0;p<64;p++)r[p]/=Math.max(1,c[p]),he+=(r[p]-m)**2;let Ae=Math.max(6,Math.sqrt(he/64));for(let p=0;p<64;p++)r[p]=Math.max(-2.5,Math.min(2.5,(r[p]-m)/Ae));for(let p=1;p<o-1;p++)for(let B=1;B<t-1;B++){let j=p*t+B,V=n[j+1]-n[j-1],E=n[j+t]-n[j-t],oe=Math.hypot(V,E),ae=(Math.atan2(E,V)+Math.PI)%Math.PI,K=Math.min(3,Math.floor(ae/Math.PI*4)),Pe=Math.floor(p*4/o)*4+Math.floor(B*4/t);g[Pe*4+K]+=oe}return{mean:m,deviation:Z,blocks:r,edges:g,colors:i}}function Ie(e,t){let o=Math.max(0,1-Math.abs(e.mean-t.mean)/255),a=0;for(let u=0;u<12;u++)a+=Math.min(e.colors[u],t.colors[u]);if(a/=3,e.deviation<4&&t.deviation<4)return Math.round(100*(.6*o+.4*a));if(e.deviation<4||t.deviation<4)return Math.round(100*(.25*o+.15*a));let n=0,i=0,r=0,c=0;for(let u=0;u<64;u++)n+=Math.abs(e.blocks[u]-t.blocks[u]),i+=e.edges[u]*t.edges[u],r+=e.edges[u]**2,c+=t.edges[u]**2;let g=Math.max(0,1-n/128),m=r&&c?Math.min(1,i/Math.sqrt(r*c)):0;return Math.round(100*Math.max(0,Math.min(1,(.65*g+.25*m+.1*a)*(.75+.25*o))))}function ue(e){var a;let t=document.createElement("canvas");t.width=t.height=32;let o=t.getContext("2d",{willReadFrequently:!0});if(((a=e.dataset)==null?void 0:a.memeFocal)==="wet-kitty"){let n=e.naturalWidth||e.width,i=e.naturalHeight||e.height;if(!n||!i)throw Error("Image not ready");o.drawImage(e,0,i*25/640,n*360/594,i*360/640,0,0,32,32)}else if(!H(o,e,0,0,32,32))throw Error("Image not ready");return ze(o.getImageData(0,0,32,32).data)}let _=0;async function Te(e,t){let o=++_,a=l(".match-value"),n=l(".match-number"),i=l(".match-label");a.dataset.ready="false",n.textContent="\u2014",i.textContent=h("Your version of the meme.","La tua versione del meme."),delete s.dataset.matchScore;try{if(!t.complete||!t.naturalWidth)if(typeof t.decode=="function")await t.decode();else throw Error("Reference is still loading");let r=Ie(ue(e),ue(t));if(o!==_||!W)return;n.textContent=String(r),a.dataset.ready="true",s.dataset.matchScore=String(r)}catch{o===_&&(i.textContent=h("Try another photo to compare.","Riprova il confronto con un\u2019altra foto."))}}function Ee(){let e=document.createElement("style");e.textContent=`#root .comparison{left:30px;right:30px;top:50%;bottom:auto;transform:translateY(-50%);width:auto;max-height:calc(100% - 80px);padding:22px 18px;display:flex;flex-direction:column;align-items:stretch;gap:16px;overflow-y:auto;text-align:center}
 #root .comparison[hidden]{display:none!important}
 #root .comparison .match-summary{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px}
 #root .comparison .match-value{white-space:nowrap;font:700 52px/1 UIBody,system-ui,sans-serif;letter-spacing:-2px;font-variant-numeric:tabular-nums}
 #root .comparison .match-percent-sign{font-size:26px;letter-spacing:0;margin-left:1px}
 #root .comparison .match-value[data-ready="false"] .match-percent-sign{visibility:hidden}
 #root .comparison .match-label{max-width:100%;margin:0;text-align:center;font:400 16px/1.4 UIBody,system-ui,sans-serif;text-wrap:balance;overflow-wrap:anywhere}
 #root .comparison .pair{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px;margin:0}
 #root .comparison .pair>div{min-width:0}
 #root .comparison .pair img,#root .comparison .pair canvas{display:block;width:100%;height:auto;aspect-ratio:1;object-fit:cover}
 #root .comparison .next{align-self:center;min-width:180px;max-width:100%;min-height:44px;margin:0;padding:10px 20px;white-space:normal}`,document.head.append(e),b.push(()=>e.remove()),l(".match-label").textContent=h("Your version of the meme.","La tua versione del meme."),l(".comparison .next").textContent=h("Next","Avanti")}function Se(){let e=l(".fit"),t=l(".cam-status"),o=document.createElement("style");o.textContent=`#root .fit>.guide{position:absolute;top:30px;left:30px;right:30px;width:auto;margin:0;text-align:center;font:600 18px/1.4 Playful,UIBody,sans-serif}
 #root .pose-pair{grid-template-rows:repeat(2,minmax(0,1fr))}
 #root .cam-status{top:62px;bottom:auto;left:30px;right:30px;margin:0;font:400 12px/1.3 UIBody,system-ui,sans-serif}
 #root .cam-status[hidden]{display:none!important}#root .fit.camera-copy-error .pose-pair{top:110px}`,document.head.append(o),b.push(()=>o.remove()),l(".guide").textContent=h("Match the face","Imita l\u2019espressione");function a(){let i=s.dataset.camera==="unavailable";t.hidden=!i,i||(t.textContent=""),e.classList.toggle("camera-copy-error",i)}let n=new MutationObserver(a);n.observe(s,{attributes:!0,attributeFilter:["data-camera"]}),b.push(()=>n.disconnect()),a()}Se(),Ee();let q=0,k=-1,W=!1;function G(){let e=!!U(),t=l(".cam-enable"),o=l(".shutter");if(!t||!o)return;t.hidden=e,o.hidden=!e,o.disabled=!e||k>=0||W;let a=h("Take photo","Scatta foto"),n=l(".shutter-label");n&&n.textContent!==a&&(n.textContent=a),o.getAttribute("aria-label")!==a&&o.setAttribute("aria-label",a)}let fe=["./assets/meme-4.png","./assets/meme-1.webp","./assets/meme-2.webp","./assets/meme-3.webp"],L=fe.map(e=>xe(e));L[0].dataset.memeFocal="wet-kitty";function J(){let e=q===0?"wet-kitty":"none",t=l(".meme-reference"),o=l(".pair img");t.src=L[q].src,o.src=L[q].src;for(let a of s.querySelectorAll(".meme-photo-frame"))a.dataset.focal=e;s.dataset.expression=fe[q],s.dataset.expressionCount=String(L.length)}J(),Me(),x(l(".shutter"),"click",()=>{W||k>=0||!U()||($(),k=3,G(),z("countdown"),C(550,.06,.12))}),x(l(".next"),"click",()=>{$(),_++,q=(q+1)%L.length,W=!1,l(".comparison").hidden=!0,J(),G(),z("ready")}),ge(e=>{if(G(),ke(l(".selfie"),"#f0ede5"),k>=0){if(!U()){k=-1,l(".countdown").textContent="",z("ready");return}let t=Math.ceil(k);if(k-=e,l(".countdown").textContent=k>0?Math.ceil(k):"",Math.ceil(k)<t&&k>0&&C(550,.05,.1),k<=0){k=-1;let o=we(320,320);if(!o)return;W=!0,be(),C(120,.08,.18,"triangle",70),l(".pair canvas").getContext("2d").drawImage(o,0,0),J(),l(".comparison").hidden=!1,Te(o,L[q]),l(".next").focus({preventScroll:!0}),z("comparison")}}}),z("ready"),ye(()=>{if(me(),J(),l(".guide")){let e=String(ee("GUIDE","Match the face"));l(".guide").textContent=["Match the face","Match the expression \xB7 take a selfie","Match the face \xB7 take a selfie"].includes(e)?h("Match the face","Imita l\u2019espressione"):e}})})();(()=>{let s=document.createElement("style");s.dataset.batch3Ui="20261116",s.textContent=`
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

.fit{font-family:UIBody,system-ui,sans-serif}
.guide{font-family:Playful,UIBody,sans-serif;font-weight:600}
.capability,.pill{font-family:UIBody,system-ui,sans-serif}

.eyebrow{top:30px;font-size:12px;line-height:1.4;letter-spacing:2px}
.meme-reference{top:90px;height:150px}
.guide{top:249px;font-size:18px;line-height:1.4}
.live{top:283px;height:153px}
.shutter{top:450px;width:50px;height:50px;left:170px}
.cam-status{top:62px;bottom:auto;font-size:12px;color:#655f54;line-height:1.4}
.comparison{inset:30px 30px 50px;padding:26px 18px;overflow:auto;border-radius:16px}
.comparison h2{font:600 24px/1.3 Playful,UIBody,sans-serif;margin:10px 0 16px}
.pair{gap:12px;margin:18px 0 24px}.pair canvas,.pair img{height:220px}
.pair small{font-size:12px;letter-spacing:1px;margin:8px 0}
`,document.head.append(s)})();(()=>{let s=document.createElement("style");s.textContent=".pose-pair{position:absolute;left:30px;right:30px;top:88px;bottom:128px;display:grid;grid-template-rows:minmax(0,1fr) auto minmax(0,1fr);justify-items:center;gap:10px}.pose-pair .meme-reference,.pose-pair .live{position:relative;inset:auto;display:block;width:auto;height:100%;max-width:100%;aspect-ratio:1;border:0;border-radius:8px;object-fit:cover;transform:none;box-shadow:0 2px 7px #4442}.pose-pair .live canvas{width:100%;height:100%;object-fit:cover}.pose-pair .guide{position:static;inset:auto;width:100%;margin:0;font-size:17px;line-height:1.35}.live .countdown{position:absolute;inset:0;display:grid;place-items:center;font-size:54px;pointer-events:none}.bottom{bottom:50px;gap:0;min-height:48px;justify-content:center}#root .bottom .shutter,#root .bottom .cam-enable{position:static;inset:auto;flex:0 1 230px;width:230px;max-width:100%;height:auto;min-height:48px;margin:0;padding:10px 18px;font-size:16px;line-height:1.3}#root .bottom .shutter{display:flex;align-items:center;justify-content:center;gap:10px;border:2px solid #282723;border-radius:24px;box-shadow:0 2px 0 #2827231c;background:#fbf7e9;color:#282723}#root .bottom .shutter svg{width:22px;height:22px;flex:none}#root .bottom [hidden]{display:none!important}.cam-status{top:54px;font-size:12px;line-height:1.3}.pair canvas,.pair img{height:auto;aspect-ratio:1;object-fit:cover}",document.head.append(s)})();(()=>{let s=document.createElement("style");s.textContent=`
 #root .pose-pair{grid-template-rows:repeat(2,minmax(0,1fr))}
 #root .meme-photo-frame{position:relative;overflow:hidden;isolation:isolate;background:#e9e0c7}
 #root .pose-pair>.meme-reference-frame{display:block;position:relative;inset:auto;width:auto;height:100%;max-width:100%;aspect-ratio:1;border:2px solid #282723;border-radius:7px;box-shadow:3px 4px 0 #2827231e;transform:none}
 #root .comparison .meme-result-frame{display:block;width:100%;height:auto;aspect-ratio:1;border:1px solid #28272340;border-radius:3px}
 #root .meme-photo-frame>img{position:absolute!important;inset:0!important;display:block!important;width:100%!important;height:100%!important;max-width:none!important;aspect-ratio:auto!important;border:0!important;border-radius:0!important;box-shadow:none!important;transform:none!important;object-fit:cover!important}
 #root .meme-photo-frame[data-focal="wet-kitty"]>img{inset:auto!important;left:0!important;top:-6.9444444444%!important;width:165%!important;height:177.7777777778%!important;object-fit:fill!important}
 `,document.head.append(s)})();})();
