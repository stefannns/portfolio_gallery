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

(()=>{function ve(r,oe){if(!r)throw new Error("Game mount target is missing");let m=String(oe??""),D=v=>v.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(C,y)=>{if(y[0]==="#"){let d=y[1].toLowerCase()==="x",p=parseInt(y.slice(d?2:1),d?16:10);return p>0&&p<=1114111?String.fromCodePoint(p):"\uFFFD"}return{amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0"}[y.toLowerCase()]||C});for(;r.firstChild;)r.removeChild(r.firstChild);let x=[{element:r,tag:"",svg:r.namespaceURI==="http://www.w3.org/2000/svg"}],H=/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i,b=0;for(;b<m.length;){if(m.startsWith("<!--",b)){let h=m.indexOf("-->",b+4);b=h<0?m.length:h+3;continue}if(m[b]!=="<"){let h=m.indexOf("<",b),L=h<0?m.length:h;x[x.length-1].element.appendChild(document.createTextNode(D(m.slice(b,L)))),b=L;continue}let v=b+1,C="";for(;v<m.length;v++){let h=m[v];if(C)h===C&&(C="");else if(h==='"'||h==="'")C=h;else if(h===">")break}if(v>=m.length)throw new Error("Incomplete game markup");let y=m.slice(b+1,v);if(b=v+1,/^\s*!/.test(y))continue;let d=/^\s*\/\s*([\w:-]+)/.exec(y);if(d){for(let h=x.length-1;h>0;h--)if(x[h].tag.toLowerCase()===d[1].toLowerCase()){x.length=h;break}continue}let p=/^\s*([\w:-]+)/.exec(y);if(!p)throw new Error("Invalid game markup");let P=p[1],g=x[x.length-1],W=P.toLowerCase()==="svg"||g.svg&&g.tag.toLowerCase()!=="foreignobject",z=W?document.createElementNS("http://www.w3.org/2000/svg",P):document.createElement(P),$=y.slice(p[0].length).replace(/\/\s*$/,""),J=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,k;for(;k=J.exec($);){let h=k[1],L=D(k[2]??k[3]??k[4]??"");z.setAttribute(h,L)}g.element.appendChild(z),!H.test(P)&&!/\/\s*$/.test(y)&&x.push({element:z,tag:P,svg:W})}return m}document.documentElement.lang="en";(()=>{"use strict";let r=document.getElementById("root"),oe=(e,t,n)=>Math.max(t,Math.min(n,e)),m=(e,t)=>e+Math.random()*(t-e),D=e=>e[Math.floor(Math.random()*e.length)],x=e=>e[e.length-1],H=e=>{for(let t=e.length-1;t>0;t--){let n=Math.floor(Math.random()*(t+1));[e[t],e[n]]=[e[n],e[t]]}return e},b=[],v=[],C=!0,y=!1,d;function p(e,t,n,s){e.addEventListener(t,n,s),b.push(()=>e.removeEventListener(t,n,s))}function P(e,t,n="#faf8f1"){let s=document.createElement("style");s.textContent="@font-face{font-family:Playful;src:url('./assets/playful.woff2')}*{box-sizing:border-box}html,body,#root{width:100%;height:100%;margin:0;overflow:hidden}body{font-family:Arial,sans-serif;color:#24252a;-webkit-tap-highlight-color:transparent}button{font:inherit;border:0;cursor:pointer;touch-action:manipulation;min-height:42px;color:inherit}button:disabled{opacity:.4;cursor:default}button:focus-visible{outline:3px solid #5ca1d5;outline-offset:4px}.fit{position:absolute;width:390px;height:598px;transform-origin:0 0;overflow:hidden}canvas.stage{display:block;width:390px;height:598px;touch-action:none}.hud{position:absolute;left:30px;right:30px;top:28px;display:flex;justify-content:space-between;align-items:center;z-index:6;font-size:28px;font-weight:700;pointer-events:none}.hud.center{justify-content:center}.guide{position:absolute;z-index:9;top:185px;left:30px;right:30px;text-align:center;font-size:18px;font-weight:700;line-height:1.4;pointer-events:none;animation:breathe 2.2s ease-in-out infinite;transition:opacity .22s}.guide.gone{opacity:0;visibility:hidden}.pill{padding:11px 22px;background:#26262a;color:#fff;border-radius:26px;font-size:15px;font-weight:700}.quiet{background:transparent;color:inherit;border:1px solid #24252a40}.bottom{position:absolute;left:30px;right:30px;bottom:32px;display:flex;gap:10px;justify-content:center;align-items:center;z-index:8}.capability{font-size:13px;padding:9px 17px;border:1px solid #25252a25;border-radius:24px;background:#ffffffcf;min-height:40px}.status{position:absolute;left:30px;right:30px;bottom:82px;z-index:8;text-align:center;font-size:12px;color:#777;pointer-events:none}.modal{position:absolute;inset:0;z-index:30;background:#22242c33;display:grid;place-items:center;padding:30px}.modal[hidden]{display:none}.result{width:100%;max-width:320px;border-radius:22px;padding:32px 22px;background:#fffcf3;text-align:center;box-shadow:0 12px 50px #0002}.result h2{font-size:24px;line-height:1.2;margin:0 0 13px}.result .value{font-size:48px;font-weight:800;margin:12px 0}.result p{font-size:15px;line-height:1.5}.result button{margin-top:14px}.smallcaps{font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase}.flash{position:absolute;inset:0;z-index:25;background:white;pointer-events:none;opacity:0}.flash.fire{animation:flash .35s ease-out}@keyframes flash{from{opacity:.95}to{opacity:0}}@keyframes breathe{50%{opacity:.66;transform:scale(.975)}}@media(prefers-reduced-motion:reduce){.guide{animation:none}}"+e,document.head.append(s),r.style.background=n,ve(r,'<div class="fit">'+t+"</div>");let i=r.querySelector(".fit");function o(){let a=r.getBoundingClientRect(),c=Math.min(a.width/390,a.height/598);i.style.transform=`translate(${(a.width-390*c)/2}px,${(a.height-598*c)/2}px) scale(${c})`,r.dataset.layout=`${Math.round(a.width)}x${Math.round(a.height)}`}o(),p(window,"resize",o)}function g(e){return r.querySelector(e)}function W(){var e;(e=g(".guide"))==null||e.classList.add("gone")}function z(e){r.dataset.phase=e}function $(){J(),W()}function J(){try{d||(d=new(window.AudioContext||window.webkitAudioContext)),d.state==="suspended"&&d.resume().catch(()=>{})}catch{}}function k(e=450,t=.08,n=.18,s="sine",i=0){if(!(!d||!C))try{let o=d.createOscillator(),a=d.createGain(),c=d.currentTime;o.type=s,o.frequency.setValueAtTime(e,c),i&&o.frequency.exponentialRampToValueAtTime(Math.max(30,i),c+t),a.gain.setValueAtTime(.001,c),a.gain.exponentialRampToValueAtTime(n,c+.006),a.gain.exponentialRampToValueAtTime(.001,c+t),o.connect(a),a.connect(d.destination),o.start(c),o.stop(c+t+.02),o.onended=()=>{o.disconnect(),a.disconnect()}}catch{}}function h(){k(523,.12,.18),setTimeout(()=>k(784,.17,.16),100)}function L(){k(180,.22,.18,"triangle",65)}function de(e){let t=0;function n(s){if(y)return;let i=Math.min(.035,(s-(t||s))/1e3);t=s,document.hidden||e(C?i:0,s/1e3),requestAnimationFrame(n)}requestAnimationFrame(n)}function pe(){let e=g("canvas.stage"),t=e.getContext("2d"),n=Math.min(2,window.devicePixelRatio||1);return e.width=390*n,e.height=598*n,t.scale(n,n),{canvas:e,ctx:t}}function _(e,t=g("canvas.stage")){let n=t.getBoundingClientRect();return{x:(e.clientX-n.left)*390/n.width,y:(e.clientY-n.top)*598/n.height}}function ie(e,t,n,s,i,o){o=Math.min(Math.abs(s)/2,Math.abs(i)/2,o),e.moveTo(t+o,n),e.lineTo(t+s-o,n),e.quadraticCurveTo(t+s,n,t+s,n+o),e.lineTo(t+s,n+i-o),e.quadraticCurveTo(t+s,n+i,t+s-o,n+i),e.lineTo(t+o,n+i),e.quadraticCurveTo(t,n+i,t,n+i-o),e.lineTo(t,n+o),e.quadraticCurveTo(t,n,t+o,n),e.closePath()}function O(e,t,n,s,i,o,a,c){e.beginPath(),ie(e,t,n,s,i,o),a&&(e.fillStyle=a,e.fill()),c&&(e.strokeStyle=c,e.stroke())}function ke(e,t,n,s,i,o){e.beginPath(),e.arc(t,n,Math.max(.01,s),0,Math.PI*2),i&&(e.fillStyle=i,e.fill()),o&&(e.strokeStyle=o,e.stroke())}function Ce(e,t,n,s,i,o,a=2){e.beginPath(),e.moveTo(t,n),e.lineTo(s,i),e.strokeStyle=o,e.lineWidth=a,e.stroke()}function j(e,t,n,s,i=18,o="#25252a",a="UIBody",c="center"){e.font=`700 ${i}px ${a}`,e.fillStyle=o,e.textAlign=c,e.textBaseline="middle",e.fillText(t,n,s)}let se=[];function K(e){let t=e.split("/").pop().replace(/\.[^.]+$/,"").replace(/[^a-zA-Z0-9]/g,"_").toUpperCase();return String(X(t,e))}function Q(e){let t=new Image;return t.onerror=()=>{r.dataset.assetIssue="image"},t.src=K(e),se.push({im:t,path:e}),t}function ae(e,t,n,s,i,o){if(!t||!t.width)return;let a=t.videoWidth||t.width,c=t.videoHeight||t.height;if(!a||!c)return;let M=Math.max(i/a,o/c);e.save(),e.beginPath(),e.rect(n,s,i,o),e.clip(),e.drawImage(t,n+(i-a*M)/2,s+(o-c*M)/2,a*M,c*M),e.restore()}function ze(e,t,n,s,i){e.save(),e.beginPath(),e.arc(n,s,i,0,Math.PI*2),e.clip(),ae(e,t,n-i,s-i,i*2,i*2),e.restore()}function he(e,t,n,s){let i=g(".modal");if(!i)return;i.hidden=!1,i.querySelector("h2").textContent=e,i.querySelector(".value").textContent=t,i.querySelector("p").textContent=n;let o=i.querySelector("button");o.onclick=()=>{i.hidden=!0,$(),s()},z("result")}function ge(e="Play again"){return`<div class="modal" hidden><section class="result"><h2></h2><div class="value"></div><p></p><button class="pill">${e}</button></section></div>`}function Ie(){let e=g(".flash");e&&(e.classList.remove("fire"),e.offsetWidth,e.classList.add("fire"))}let me=[];function re(e){C=e,e||d==null||d.suspend().catch(()=>{});for(let t of me)t(e)}p(window,"message",e=>{var t;e.source===parent&&((t=e.data)==null?void 0:t.type)==="playable-active"&&re(e.data.active===!0)}),p(document,"visibilitychange",()=>{re(!document.hidden)}),p(window,"pagehide",()=>{y=!0,b.splice(0).forEach(e=>e()),v.splice(0).forEach(e=>e()),d==null||d.close().catch(()=>{})});let le={};function X(e,t){return le[e]??t}async function be(e=()=>{}){let t=new AbortController,n=setTimeout(()=>t.abort(),1600);try{let s=await fetch("./game.config.json",{signal:t.signal});if(!s.ok)throw Error("Config unavailable");let i=await s.json();for(let o of["texts","tweaks","images"])for(let a of i[o]||[])le[a.id]=o==="images"?a.path:a.value;for(let o of se){let a=K(o.path);o.im.getAttribute("src")!==a&&(o.im.src=a)}for(let o of r.querySelectorAll('img[src^="./assets/"]'))o.src=K(o.getAttribute("src"));e(),r.dataset.config="loaded"}catch{r.dataset.config="defaults"}finally{clearTimeout(n)}}P(".fit{background:#205143;color:#ece9d7}.hud{font:16px Georgia,serif;color:#e8e2c4}.guide{top:162px;color:#d4e1d1;font-size:13px;font-weight:500}.tools{position:absolute;bottom:28px;left:30px;right:30px;display:flex;justify-content:center;gap:18px}.tools button{background:transparent;border:1px solid #b4cdb059;color:#e8e5cd;border-radius:20px;font-size:13px;padding:8px 18px}.result{background:#f6efd9;color:#2b493d}.pill{background:#2e6754}",`<canvas class="stage" aria-label="Klondike solitaire"></canvas><div class="hud"><span class="moves">0 moves</span><span class="foundation-count">0 / 52</span></div><div class="guide">Alternate colors \xB7 aces go home</div><div class="tools"><button class="undo">Undo</button><button class="new-game">New deal</button></div>${ge("Deal again")}`,"#205143");function xe(e){let t=g(".fit"),n=g(".modal");n&&(n.classList.add("host-modal"),r.append(n));let s=document.createElement("style");s.textContent="#root{position:relative;isolation:isolate}#root>.fit{z-index:1;background:transparent}#root>.host-modal{position:absolute;inset:0;z-index:30;display:block;padding:0;background:#22242c33}#root>.host-modal>.result{position:absolute;left:50%;top:calc(50% - var(--modal-shift,10px));width:320px;max-width:none;max-height:518px;overflow-y:auto;transform:translate(-50%,-50%) scale(var(--game-fit-scale,1));transform-origin:center}",document.head.append(s);function i(){let o=r.getBoundingClientRect(),a=Math.min(o.width/390,o.height/598),c=(o.width-390*a)/2,M=(o.height-598*a)/2;t.style.transform=`translate(${c}px,${M}px) scale(${a})`,r.style.setProperty("--game-fit-scale",String(a)),r.style.setProperty("--modal-shift",`${10*a}px`),e==="felt"?(r.style.backgroundImage=`radial-gradient(circle ${380*a}px at ${c+195*a}px ${M+280*a}px, #36674f88 ${50*a}px, #102e2244 ${380*a}px)`,r.style.backgroundRepeat="no-repeat",r.style.backgroundSize="auto",r.style.backgroundPosition="0 0"):(r.style.backgroundImage=`url("${String(X("PAPER_BACKDROP","./assets/paper-print-v1.svg"))}")`,r.style.backgroundRepeat="repeat",r.style.backgroundSize=`${256*a}px ${256*a}px`,r.style.backgroundPosition=`${c}px ${M}px`)}if(i(),p(window,"resize",i),typeof ResizeObserver=="function"){let o=new ResizeObserver(i);o.observe(r),v.push(()=>o.disconnect())}return i}let Se=xe("felt"),{canvas:U,ctx:l}=pe(),ye=[Q("./assets/meme-1.webp"),Q("./assets/meme-2.webp"),Q("./assets/meme-3.webp")],Z=["\u2660","\u2665","\u2663","\u2666"],I=[],w=[],S=[],A=[],f=null,u=null,T=0,B=[],q=43,E=62;function G(e){return e.s===1||e.s===3}function ee(){let e=H(Array.from({length:52},(t,n)=>({r:n%13+1,s:Math.floor(n/13),up:!1})));S=Array.from({length:7},()=>[]);for(let t=0;t<7;t++)for(let n=0;n<=t;n++){let s=e.pop();s.up=n===t,S[t].push(s)}I=e,w=[],A=[[],[],[],[]],f=null,u=null,T=0,B=[],N(),z("ready")}function ce(){B.push(JSON.stringify({stock:I,waste:w,tableau:S,foundations:A,moves:T})),B.length>80&&B.shift()}function N(){let e=A.reduce((t,n)=>t+n.length,0);g(".moves").textContent=T+" moves",g(".foundation-count").textContent=e+" / 52",g(".undo").disabled=!B.length,r.dataset.moves=T,r.dataset.cards=e,e===52&&(h(),he("A very satisfying ending","52 / 52","You brought every card home.",ee))}function F(e){return e.kind==="waste"?w:e.kind==="foundation"?A[e.col]:S[e.col]}function R(e){return F(e).slice(e.index)}function fe(e){let t=S[e],n=t.filter(a=>!a.up).length,s=t.length-n,i=Math.min(23,Math.max(9,(330-n*12-E)/Math.max(1,s-1))),o=204;return t.map(a=>{let c=o;return o+=a.up?i:12,c})}function te(e){if(e.y>=96&&e.y<=158){if(e.x>=28&&e.x<=71)return{kind:"stock"};if(e.x>=77&&e.x<=120&&w.length)return{kind:"waste",col:0,index:w.length-1};for(let t=0;t<4;t++)if(e.x>=172+t*47&&e.x<=215+t*47)return{kind:"foundation",col:t,index:Math.max(0,A[t].length-1)}}for(let t=0;t<7;t++){let n=28+t*48;if(e.x<n||e.x>n+q)continue;let s=fe(t);for(let i=s.length-1;i>=0;i--)if(e.y>=s[i]&&e.y<=s[i]+E)return{kind:"tableau",col:t,index:i};if(!s.length&&e.y>=204&&e.y<=266)return{kind:"tableau",col:t,index:0}}return null}function Y(e){return e.length&&e.every((t,n)=>t.up&&(n===0||e[n-1].r===t.r+1&&G(e[n-1])!==G(t)))}function ne(e,t){if(!e||!t||t.kind==="stock"||t.kind==="waste"||e.kind===t.kind&&e.col===t.col)return!1;let n=R(e);if(!Y(n))return!1;let s=F(t),i=s[s.length-1],o=n[0];if(t.kind==="foundation"){if(n.length!==1||o.s!==t.col||o.r!==(i?i.r+1:1))return!1}else if(i?!i.up||i.r!==o.r+1||G(i)===G(o):o.r!==13)return!1;ce(),F(e).splice(e.index,n.length),s.push(...n);let a=x(F(e));return a&&!a.up&&(a.up=!0),f=null,T++,$(),k(430,.05,.1),N(),z("playing"),!0}function ue(e){if(!e||e.kind==="stock")return!1;let t=R(e);return t.length===1&&ne(e,{kind:"foundation",col:t[0].s,index:0})}function we(){if(ce(),I.length){let e=I.pop();e.up=!0,w.push(e)}else w.length&&(I=w.reverse().map(e=>({...e,up:!1})),w=[]);T++,f=null,$(),k(360,.05,.09),N(),z("playing")}p(U,"pointerdown",e=>{let t=_(e),n=te(t);if(n){if(n.kind==="stock"){we();return}u={ref:n,start:t,last:t,moved:!1},U.setPointerCapture(e.pointerId)}}),p(U,"pointermove",e=>{u&&(u.last=_(e),Math.hypot(u.last.x-u.start.x,u.last.y-u.start.y)>7&&(u.moved=!0))}),p(U,"pointerup",e=>{if(!u)return;let t=u;u=null;let n=te(_(e));t.moved?(n&&ne(t.ref,n),f=null):f?ne(f,n)||(f.kind===t.ref.kind&&f.col===t.ref.col&&f.index===t.ref.index&&ue(t.ref),f=Y(R(t.ref))?t.ref:null):Y(R(t.ref))&&(f=t.ref)}),p(U,"pointercancel",()=>u=null),p(U,"dblclick",e=>ue(te(_(e)))),p(g(".undo"),"click",()=>{if(!B.length)return;({stock:I,waste:w,tableau:S,foundations:A,moves:T}=JSON.parse(B.pop())),f=null,u=null,$(),N()}),p(g(".new-game"),"click",()=>{$(),ee()}),ee();function V(e,t,n,s=!1){if(l.save(),l.shadowColor="#071b143b",l.shadowBlur=2,l.shadowOffsetY=2,O(l,t,n,q,E,4,e.up?"#f5f0dd":"#d2c3ab","#123e31"),l.shadowBlur=0,l.shadowOffsetY=0,e.up){let i=G(e)?"#b04b3e":"#25352d",o={1:"A",11:"J",12:"Q",13:"K"}[e.r]||e.r;j(l,o,t+7,n+10,11,i,"Georgia","left"),j(l,Z[e.s],t+11,n+24,10,i,"UIBody"),j(l,Z[e.s],t+25,n+40,22,i,"UIBody")}else l.save(),l.beginPath(),ie(l,t+2,n+2,q-4,E-4,3),l.clip(),ae(l,ye[(e.r+e.s)%3],t+2,n+2,q-4,E-4),l.restore();s&&(l.lineWidth=2,O(l,t-1,n-1,q+2,E+2,4,null,"#f1cd74")),l.restore()}de(()=>{l.clearRect(0,0,390,598),O(l,28,96,43,62,4,"#164433","#72957866"),j(l,"\u21BB",49,127,24,"#92ad91","UIBody"),I.length&&V(x(I),28,96),w.length&&V(x(w),77,96,(f==null?void 0:f.kind)==="waste");for(let e=0;e<4;e++)O(l,172+e*47,96,43,62,4,"#174735","#72957855"),j(l,Z[e],193+e*47,128,20,"#6a9078","UIBody"),A[e].length&&V(x(A[e]),172+e*47,96,(f==null?void 0:f.kind)==="foundation"&&f.col===e);for(let e=0;e<7;e++){let t=fe(e);S[e].length||O(l,28+e*48,204,43,62,4,"#194836","#72957844"),S[e].forEach((n,s)=>V(n,28+e*48,t[s],(f==null?void 0:f.kind)==="tableau"&&f.col===e&&s>=f.index))}if(u!=null&&u.moved&&Y(R(u.ref))){let e=R(u.ref);l.globalAlpha=.85,e.forEach((t,n)=>V(t,u.last.x-q/2,u.last.y-15+n*17)),l.globalAlpha=1}}),be(()=>{g(".guide")&&(g(".guide").textContent=String(X("GUIDE","Alternate colors \xB7 aces go home")))})})();(()=>{let r=document.createElement("style");r.dataset.batch3Ui="20261116",r.textContent=`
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

.hud{font:700 28px/1.2 Georgia,serif;color:#f2ead1}
.guide{top:164px;font:400 18px/1.4 UIBody,system-ui,sans-serif;color:#e7efdf}
.tools{bottom:50px;gap:14px}.tools button{font:700 16px/1.3 UIBody,system-ui,sans-serif;min-height:44px;padding:10px 20px;border-color:#b4cdb099}
.result h2{font-family:Georgia,serif}
`,document.head.append(r)})();})();
