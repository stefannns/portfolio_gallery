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

(()=>{var Ef=Object.create;var yu=Object.defineProperty;var Cf=Object.getOwnPropertyDescriptor;var Mf=Object.getOwnPropertyNames;var _f=Object.getPrototypeOf,bf=Object.prototype.hasOwnProperty;var wt=(e,t)=>()=>(t||e((t={exports:{}}).exports,t),t.exports);var zf=(e,t,n,r)=>{if(t&&typeof t=="object"||typeof t=="function")for(let o of Mf(t))!bf.call(e,o)&&o!==n&&yu(e,o,{get:()=>t[o],enumerable:!(r=Cf(t,o))||r.enumerable});return e};var ko=(e,t,n)=>(n=e!=null?Ef(_f(e)):{},zf(t||!e||!e.__esModule?yu(n,"default",{value:e,enumerable:!0}):n,e));var Pu=wt(V=>{"use strict";var xr=Symbol.for("react.element"),Pf=Symbol.for("react.portal"),Nf=Symbol.for("react.fragment"),Tf=Symbol.for("react.strict_mode"),Rf=Symbol.for("react.profiler"),If=Symbol.for("react.provider"),Of=Symbol.for("react.context"),Df=Symbol.for("react.forward_ref"),Qf=Symbol.for("react.suspense"),jf=Symbol.for("react.memo"),Af=Symbol.for("react.lazy"),xu=Symbol.iterator;function Ff(e){return e===null||typeof e!="object"?null:(e=xu&&e[xu]||e["@@iterator"],typeof e=="function"?e:null)}var Lu={isMounted:function(){return!1},enqueueForceUpdate:function(){},enqueueReplaceState:function(){},enqueueSetState:function(){}},Su=Object.assign,Eu={};function Nn(e,t,n){this.props=e,this.context=t,this.refs=Eu,this.updater=n||Lu}Nn.prototype.isReactComponent={};Nn.prototype.setState=function(e,t){if(typeof e!="object"&&typeof e!="function"&&e!=null)throw Error("setState(...): takes an object of state variables to update or a function which returns an object of state variables.");this.updater.enqueueSetState(this,e,t,"setState")};Nn.prototype.forceUpdate=function(e){this.updater.enqueueForceUpdate(this,e,"forceUpdate")};function Cu(){}Cu.prototype=Nn.prototype;function xl(e,t,n){this.props=e,this.context=t,this.refs=Eu,this.updater=n||Lu}var wl=xl.prototype=new Cu;wl.constructor=xl;Su(wl,Nn.prototype);wl.isPureReactComponent=!0;var wu=Array.isArray,Mu=Object.prototype.hasOwnProperty,kl={current:null},_u={key:!0,ref:!0,__self:!0,__source:!0};function bu(e,t,n){var r,o={},i=null,l=null;if(t!=null)for(r in t.ref!==void 0&&(l=t.ref),t.key!==void 0&&(i=""+t.key),t)Mu.call(t,r)&&!_u.hasOwnProperty(r)&&(o[r]=t[r]);var a=arguments.length-2;if(a===1)o.children=n;else if(1<a){for(var u=Array(a),p=0;p<a;p++)u[p]=arguments[p+2];o.children=u}if(e&&e.defaultProps)for(r in a=e.defaultProps,a)o[r]===void 0&&(o[r]=a[r]);return{$$typeof:xr,type:e,key:i,ref:l,props:o,_owner:kl.current}}function Uf(e,t){return{$$typeof:xr,type:e.type,key:t,ref:e.ref,props:e.props,_owner:e._owner}}function Ll(e){return typeof e=="object"&&e!==null&&e.$$typeof===xr}function Bf(e){var t={"=":"=0",":":"=2"};return"$"+e.replace(/[=:]/g,function(n){return t[n]})}var ku=/\/+/g;function yl(e,t){return typeof e=="object"&&e!==null&&e.key!=null?Bf(""+e.key):t.toString(36)}function So(e,t,n,r,o){var i=typeof e;(i==="undefined"||i==="boolean")&&(e=null);var l=!1;if(e===null)l=!0;else switch(i){case"string":case"number":l=!0;break;case"object":switch(e.$$typeof){case xr:case Pf:l=!0}}if(l)return l=e,o=o(l),e=r===""?"."+yl(l,0):r,wu(o)?(n="",e!=null&&(n=e.replace(ku,"$&/")+"/"),So(o,t,n,"",function(p){return p})):o!=null&&(Ll(o)&&(o=Uf(o,n+(!o.key||l&&l.key===o.key?"":(""+o.key).replace(ku,"$&/")+"/")+e)),t.push(o)),1;if(l=0,r=r===""?".":r+":",wu(e))for(var a=0;a<e.length;a++){i=e[a];var u=r+yl(i,a);l+=So(i,t,n,u,o)}else if(u=Ff(e),typeof u=="function")for(e=u.call(e),a=0;!(i=e.next()).done;)i=i.value,u=r+yl(i,a++),l+=So(i,t,n,u,o);else if(i==="object")throw t=String(e),Error("Objects are not valid as a React child (found: "+(t==="[object Object]"?"object with keys {"+Object.keys(e).join(", ")+"}":t)+"). If you meant to render a collection of children, use an array instead.");return l}function Lo(e,t,n){if(e==null)return e;var r=[],o=0;return So(e,r,"","",function(i){return t.call(n,i,o++)}),r}function Vf(e){if(e._status===-1){var t=e._result;t=t(),t.then(function(n){(e._status===0||e._status===-1)&&(e._status=1,e._result=n)},function(n){(e._status===0||e._status===-1)&&(e._status=2,e._result=n)}),e._status===-1&&(e._status=0,e._result=t)}if(e._status===1)return e._result.default;throw e._result}var ze={current:null},Eo={transition:null},Hf={ReactCurrentDispatcher:ze,ReactCurrentBatchConfig:Eo,ReactCurrentOwner:kl};function zu(){throw Error("act(...) is not supported in production builds of React.")}V.Children={map:Lo,forEach:function(e,t,n){Lo(e,function(){t.apply(this,arguments)},n)},count:function(e){var t=0;return Lo(e,function(){t++}),t},toArray:function(e){return Lo(e,function(t){return t})||[]},only:function(e){if(!Ll(e))throw Error("React.Children.only expected to receive a single React element child.");return e}};V.Component=Nn;V.Fragment=Nf;V.Profiler=Rf;V.PureComponent=xl;V.StrictMode=Tf;V.Suspense=Qf;V.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=Hf;V.act=zu;V.cloneElement=function(e,t,n){if(e==null)throw Error("React.cloneElement(...): The argument must be a React element, but you passed "+e+".");var r=Su({},e.props),o=e.key,i=e.ref,l=e._owner;if(t!=null){if(t.ref!==void 0&&(i=t.ref,l=kl.current),t.key!==void 0&&(o=""+t.key),e.type&&e.type.defaultProps)var a=e.type.defaultProps;for(u in t)Mu.call(t,u)&&!_u.hasOwnProperty(u)&&(r[u]=t[u]===void 0&&a!==void 0?a[u]:t[u])}var u=arguments.length-2;if(u===1)r.children=n;else if(1<u){a=Array(u);for(var p=0;p<u;p++)a[p]=arguments[p+2];r.children=a}return{$$typeof:xr,type:e.type,key:o,ref:i,props:r,_owner:l}};V.createContext=function(e){return e={$$typeof:Of,_currentValue:e,_currentValue2:e,_threadCount:0,Provider:null,Consumer:null,_defaultValue:null,_globalName:null},e.Provider={$$typeof:If,_context:e},e.Consumer=e};V.createElement=bu;V.createFactory=function(e){var t=bu.bind(null,e);return t.type=e,t};V.createRef=function(){return{current:null}};V.forwardRef=function(e){return{$$typeof:Df,render:e}};V.isValidElement=Ll;V.lazy=function(e){return{$$typeof:Af,_payload:{_status:-1,_result:e},_init:Vf}};V.memo=function(e,t){return{$$typeof:jf,type:e,compare:t===void 0?null:t}};V.startTransition=function(e){var t=Eo.transition;Eo.transition={};try{e()}finally{Eo.transition=t}};V.unstable_act=zu;V.useCallback=function(e,t){return ze.current.useCallback(e,t)};V.useContext=function(e){return ze.current.useContext(e)};V.useDebugValue=function(){};V.useDeferredValue=function(e){return ze.current.useDeferredValue(e)};V.useEffect=function(e,t){return ze.current.useEffect(e,t)};V.useId=function(){return ze.current.useId()};V.useImperativeHandle=function(e,t,n){return ze.current.useImperativeHandle(e,t,n)};V.useInsertionEffect=function(e,t){return ze.current.useInsertionEffect(e,t)};V.useLayoutEffect=function(e,t){return ze.current.useLayoutEffect(e,t)};V.useMemo=function(e,t){return ze.current.useMemo(e,t)};V.useReducer=function(e,t,n){return ze.current.useReducer(e,t,n)};V.useRef=function(e){return ze.current.useRef(e)};V.useState=function(e){return ze.current.useState(e)};V.useSyncExternalStore=function(e,t,n){return ze.current.useSyncExternalStore(e,t,n)};V.useTransition=function(){return ze.current.useTransition()};V.version="18.3.1"});var Co=wt((a1,Nu)=>{"use strict";Nu.exports=Pu()});var Uu=wt(Y=>{"use strict";function Ml(e,t){var n=e.length;e.push(t);e:for(;0<n;){var r=n-1>>>1,o=e[r];if(0<Mo(o,t))e[r]=t,e[n]=o,n=r;else break e}}function nt(e){return e.length===0?null:e[0]}function bo(e){if(e.length===0)return null;var t=e[0],n=e.pop();if(n!==t){e[0]=n;e:for(var r=0,o=e.length,i=o>>>1;r<i;){var l=2*(r+1)-1,a=e[l],u=l+1,p=e[u];if(0>Mo(a,n))u<o&&0>Mo(p,a)?(e[r]=p,e[u]=n,r=u):(e[r]=a,e[l]=n,r=l);else if(u<o&&0>Mo(p,n))e[r]=p,e[u]=n,r=u;else break e}}return t}function Mo(e,t){var n=e.sortIndex-t.sortIndex;return n!==0?n:e.id-t.id}typeof performance=="object"&&typeof performance.now=="function"?(Tu=performance,Y.unstable_now=function(){return Tu.now()}):(Sl=Date,Ru=Sl.now(),Y.unstable_now=function(){return Sl.now()-Ru});var Tu,Sl,Ru,ct=[],jt=[],Zf=1,Ye=null,ke=3,zo=!1,sn=!1,kr=!1,Du=typeof setTimeout=="function"?setTimeout:null,Qu=typeof clearTimeout=="function"?clearTimeout:null,Iu=typeof setImmediate<"u"?setImmediate:null;typeof navigator<"u"&&navigator.scheduling!==void 0&&navigator.scheduling.isInputPending!==void 0&&navigator.scheduling.isInputPending.bind(navigator.scheduling);function _l(e){for(var t=nt(jt);t!==null;){if(t.callback===null)bo(jt);else if(t.startTime<=e)bo(jt),t.sortIndex=t.expirationTime,Ml(ct,t);else break;t=nt(jt)}}function bl(e){if(kr=!1,_l(e),!sn)if(nt(ct)!==null)sn=!0,Pl(zl);else{var t=nt(jt);t!==null&&Nl(bl,t.startTime-e)}}function zl(e,t){sn=!1,kr&&(kr=!1,Qu(Lr),Lr=-1),zo=!0;var n=ke;try{for(_l(t),Ye=nt(ct);Ye!==null&&(!(Ye.expirationTime>t)||e&&!Fu());){var r=Ye.callback;if(typeof r=="function"){Ye.callback=null,ke=Ye.priorityLevel;var o=r(Ye.expirationTime<=t);t=Y.unstable_now(),typeof o=="function"?Ye.callback=o:Ye===nt(ct)&&bo(ct),_l(t)}else bo(ct);Ye=nt(ct)}if(Ye!==null)var i=!0;else{var l=nt(jt);l!==null&&Nl(bl,l.startTime-t),i=!1}return i}finally{Ye=null,ke=n,zo=!1}}var Po=!1,_o=null,Lr=-1,ju=5,Au=-1;function Fu(){return!(Y.unstable_now()-Au<ju)}function El(){if(_o!==null){var e=Y.unstable_now();Au=e;var t=!0;try{t=_o(!0,e)}finally{t?wr():(Po=!1,_o=null)}}else Po=!1}var wr;typeof Iu=="function"?wr=function(){Iu(El)}:typeof MessageChannel<"u"?(Cl=new MessageChannel,Ou=Cl.port2,Cl.port1.onmessage=El,wr=function(){Ou.postMessage(null)}):wr=function(){Du(El,0)};var Cl,Ou;function Pl(e){_o=e,Po||(Po=!0,wr())}function Nl(e,t){Lr=Du(function(){e(Y.unstable_now())},t)}Y.unstable_IdlePriority=5;Y.unstable_ImmediatePriority=1;Y.unstable_LowPriority=4;Y.unstable_NormalPriority=3;Y.unstable_Profiling=null;Y.unstable_UserBlockingPriority=2;Y.unstable_cancelCallback=function(e){e.callback=null};Y.unstable_continueExecution=function(){sn||zo||(sn=!0,Pl(zl))};Y.unstable_forceFrameRate=function(e){0>e||125<e?console.error("forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported"):ju=0<e?Math.floor(1e3/e):5};Y.unstable_getCurrentPriorityLevel=function(){return ke};Y.unstable_getFirstCallbackNode=function(){return nt(ct)};Y.unstable_next=function(e){switch(ke){case 1:case 2:case 3:var t=3;break;default:t=ke}var n=ke;ke=t;try{return e()}finally{ke=n}};Y.unstable_pauseExecution=function(){};Y.unstable_requestPaint=function(){};Y.unstable_runWithPriority=function(e,t){switch(e){case 1:case 2:case 3:case 4:case 5:break;default:e=3}var n=ke;ke=e;try{return t()}finally{ke=n}};Y.unstable_scheduleCallback=function(e,t,n){var r=Y.unstable_now();switch(typeof n=="object"&&n!==null?(n=n.delay,n=typeof n=="number"&&0<n?r+n:r):n=r,e){case 1:var o=-1;break;case 2:o=250;break;case 5:o=1073741823;break;case 4:o=1e4;break;default:o=5e3}return o=n+o,e={id:Zf++,callback:t,priorityLevel:e,startTime:n,expirationTime:o,sortIndex:-1},n>r?(e.sortIndex=n,Ml(jt,e),nt(ct)===null&&e===nt(jt)&&(kr?(Qu(Lr),Lr=-1):kr=!0,Nl(bl,n-r))):(e.sortIndex=o,Ml(ct,e),sn||zo||(sn=!0,Pl(zl))),e};Y.unstable_shouldYield=Fu;Y.unstable_wrapCallback=function(e){var t=ke;return function(){var n=ke;ke=t;try{return e.apply(this,arguments)}finally{ke=n}}}});var Vu=wt((u1,Bu)=>{"use strict";Bu.exports=Uu()});var Wp=wt(Ze=>{"use strict";var $f=Co(),Ve=Vu();function k(e){for(var t="https://reactjs.org/docs/error-decoder.html?invariant="+e,n=1;n<arguments.length;n++)t+="&args[]="+encodeURIComponent(arguments[n]);return"Minified React error #"+e+"; visit "+t+" for the full message or use the non-minified dev environment for full errors and additional helpful warnings."}var Gc=new Set,Hr={};function kn(e,t){qn(e,t),qn(e+"Capture",t)}function qn(e,t){for(Hr[e]=t,e=0;e<t.length;e++)Gc.add(t[e])}var Mt=!(typeof window>"u"||typeof window.document>"u"||typeof window.document.createElement>"u"),ea=Object.prototype.hasOwnProperty,Wf=/^[:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD][:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\-.0-9\u00B7\u0300-\u036F\u203F-\u2040]*$/,Hu={},Zu={};function Kf(e){return ea.call(Zu,e)?!0:ea.call(Hu,e)?!1:Wf.test(e)?Zu[e]=!0:(Hu[e]=!0,!1)}function Yf(e,t,n,r){if(n!==null&&n.type===0)return!1;switch(typeof t){case"function":case"symbol":return!0;case"boolean":return r?!1:n!==null?!n.acceptsBooleans:(e=e.toLowerCase().slice(0,5),e!=="data-"&&e!=="aria-");default:return!1}}function Gf(e,t,n,r){if(t===null||typeof t>"u"||Yf(e,t,n,r))return!0;if(r)return!1;if(n!==null)switch(n.type){case 3:return!t;case 4:return t===!1;case 5:return isNaN(t);case 6:return isNaN(t)||1>t}return!1}function Te(e,t,n,r,o,i,l){this.acceptsBooleans=t===2||t===3||t===4,this.attributeName=r,this.attributeNamespace=o,this.mustUseProperty=n,this.propertyName=e,this.type=t,this.sanitizeURL=i,this.removeEmptyString=l}var xe={};"children dangerouslySetInnerHTML defaultValue defaultChecked innerHTML suppressContentEditableWarning suppressHydrationWarning style".split(" ").forEach(function(e){xe[e]=new Te(e,0,!1,e,null,!1,!1)});[["acceptCharset","accept-charset"],["className","class"],["htmlFor","for"],["httpEquiv","http-equiv"]].forEach(function(e){var t=e[0];xe[t]=new Te(t,1,!1,e[1],null,!1,!1)});["contentEditable","draggable","spellCheck","value"].forEach(function(e){xe[e]=new Te(e,2,!1,e.toLowerCase(),null,!1,!1)});["autoReverse","externalResourcesRequired","focusable","preserveAlpha"].forEach(function(e){xe[e]=new Te(e,2,!1,e,null,!1,!1)});"allowFullScreen async autoFocus autoPlay controls default defer disabled disablePictureInPicture disableRemotePlayback formNoValidate hidden loop noModule noValidate open playsInline readOnly required reversed scoped seamless itemScope".split(" ").forEach(function(e){xe[e]=new Te(e,3,!1,e.toLowerCase(),null,!1,!1)});["checked","multiple","muted","selected"].forEach(function(e){xe[e]=new Te(e,3,!0,e,null,!1,!1)});["capture","download"].forEach(function(e){xe[e]=new Te(e,4,!1,e,null,!1,!1)});["cols","rows","size","span"].forEach(function(e){xe[e]=new Te(e,6,!1,e,null,!1,!1)});["rowSpan","start"].forEach(function(e){xe[e]=new Te(e,5,!1,e.toLowerCase(),null,!1,!1)});var $a=/[\-:]([a-z])/g;function Wa(e){return e[1].toUpperCase()}"accent-height alignment-baseline arabic-form baseline-shift cap-height clip-path clip-rule color-interpolation color-interpolation-filters color-profile color-rendering dominant-baseline enable-background fill-opacity fill-rule flood-color flood-opacity font-family font-size font-size-adjust font-stretch font-style font-variant font-weight glyph-name glyph-orientation-horizontal glyph-orientation-vertical horiz-adv-x horiz-origin-x image-rendering letter-spacing lighting-color marker-end marker-mid marker-start overline-position overline-thickness paint-order panose-1 pointer-events rendering-intent shape-rendering stop-color stop-opacity strikethrough-position strikethrough-thickness stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width text-anchor text-decoration text-rendering underline-position underline-thickness unicode-bidi unicode-range units-per-em v-alphabetic v-hanging v-ideographic v-mathematical vector-effect vert-adv-y vert-origin-x vert-origin-y word-spacing writing-mode xmlns:xlink x-height".split(" ").forEach(function(e){var t=e.replace($a,Wa);xe[t]=new Te(t,1,!1,e,null,!1,!1)});"xlink:actuate xlink:arcrole xlink:role xlink:show xlink:title xlink:type".split(" ").forEach(function(e){var t=e.replace($a,Wa);xe[t]=new Te(t,1,!1,e,"http://www.w3.org/1999/xlink",!1,!1)});["xml:base","xml:lang","xml:space"].forEach(function(e){var t=e.replace($a,Wa);xe[t]=new Te(t,1,!1,e,"http://www.w3.org/XML/1998/namespace",!1,!1)});["tabIndex","crossOrigin"].forEach(function(e){xe[e]=new Te(e,1,!1,e.toLowerCase(),null,!1,!1)});xe.xlinkHref=new Te("xlinkHref",1,!1,"xlink:href","http://www.w3.org/1999/xlink",!0,!1);["src","href","action","formAction"].forEach(function(e){xe[e]=new Te(e,1,!1,e.toLowerCase(),null,!0,!0)});function Ka(e,t,n,r){var o=xe.hasOwnProperty(t)?xe[t]:null;(o!==null?o.type!==0:r||!(2<t.length)||t[0]!=="o"&&t[0]!=="O"||t[1]!=="n"&&t[1]!=="N")&&(Gf(t,n,o,r)&&(n=null),r||o===null?Kf(t)&&(n===null?e.removeAttribute(t):e.setAttribute(t,""+n)):o.mustUseProperty?e[o.propertyName]=n===null?o.type===3?!1:"":n:(t=o.attributeName,r=o.attributeNamespace,n===null?e.removeAttribute(t):(o=o.type,n=o===3||o===4&&n===!0?"":""+n,r?e.setAttributeNS(r,t,n):e.setAttribute(t,n))))}var Pt=$f.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED,No=Symbol.for("react.element"),In=Symbol.for("react.portal"),On=Symbol.for("react.fragment"),Ya=Symbol.for("react.strict_mode"),ta=Symbol.for("react.profiler"),Xc=Symbol.for("react.provider"),qc=Symbol.for("react.context"),Ga=Symbol.for("react.forward_ref"),na=Symbol.for("react.suspense"),ra=Symbol.for("react.suspense_list"),Xa=Symbol.for("react.memo"),Ft=Symbol.for("react.lazy");Symbol.for("react.scope");Symbol.for("react.debug_trace_mode");var Jc=Symbol.for("react.offscreen");Symbol.for("react.legacy_hidden");Symbol.for("react.cache");Symbol.for("react.tracing_marker");var $u=Symbol.iterator;function Sr(e){return e===null||typeof e!="object"?null:(e=$u&&e[$u]||e["@@iterator"],typeof e=="function"?e:null)}var re=Object.assign,Tl;function Nr(e){if(Tl===void 0)try{throw Error()}catch(n){var t=n.stack.trim().match(/\n( *(at )?)/);Tl=t&&t[1]||""}return`
`+Tl+e}var Rl=!1;function Il(e,t){if(!e||Rl)return"";Rl=!0;var n=Error.prepareStackTrace;Error.prepareStackTrace=void 0;try{if(t)if(t=function(){throw Error()},Object.defineProperty(t.prototype,"props",{set:function(){throw Error()}}),typeof Reflect=="object"&&Reflect.construct){try{Reflect.construct(t,[])}catch(p){var r=p}Reflect.construct(e,[],t)}else{try{t.call()}catch(p){r=p}e.call(t.prototype)}else{try{throw Error()}catch(p){r=p}e()}}catch(p){if(p&&r&&typeof p.stack=="string"){for(var o=p.stack.split(`
`),i=r.stack.split(`
`),l=o.length-1,a=i.length-1;1<=l&&0<=a&&o[l]!==i[a];)a--;for(;1<=l&&0<=a;l--,a--)if(o[l]!==i[a]){if(l!==1||a!==1)do if(l--,a--,0>a||o[l]!==i[a]){var u=`
`+o[l].replace(" at new "," at ");return e.displayName&&u.includes("<anonymous>")&&(u=u.replace("<anonymous>",e.displayName)),u}while(1<=l&&0<=a);break}}}finally{Rl=!1,Error.prepareStackTrace=n}return(e=e?e.displayName||e.name:"")?Nr(e):""}function Xf(e){switch(e.tag){case 5:return Nr(e.type);case 16:return Nr("Lazy");case 13:return Nr("Suspense");case 19:return Nr("SuspenseList");case 0:case 2:case 15:return e=Il(e.type,!1),e;case 11:return e=Il(e.type.render,!1),e;case 1:return e=Il(e.type,!0),e;default:return""}}function oa(e){if(e==null)return null;if(typeof e=="function")return e.displayName||e.name||null;if(typeof e=="string")return e;switch(e){case On:return"Fragment";case In:return"Portal";case ta:return"Profiler";case Ya:return"StrictMode";case na:return"Suspense";case ra:return"SuspenseList"}if(typeof e=="object")switch(e.$$typeof){case qc:return(e.displayName||"Context")+".Consumer";case Xc:return(e._context.displayName||"Context")+".Provider";case Ga:var t=e.render;return e=e.displayName,e||(e=t.displayName||t.name||"",e=e!==""?"ForwardRef("+e+")":"ForwardRef"),e;case Xa:return t=e.displayName||null,t!==null?t:oa(e.type)||"Memo";case Ft:t=e._payload,e=e._init;try{return oa(e(t))}catch{}}return null}function qf(e){var t=e.type;switch(e.tag){case 24:return"Cache";case 9:return(t.displayName||"Context")+".Consumer";case 10:return(t._context.displayName||"Context")+".Provider";case 18:return"DehydratedFragment";case 11:return e=t.render,e=e.displayName||e.name||"",t.displayName||(e!==""?"ForwardRef("+e+")":"ForwardRef");case 7:return"Fragment";case 5:return t;case 4:return"Portal";case 3:return"Root";case 6:return"Text";case 16:return oa(t);case 8:return t===Ya?"StrictMode":"Mode";case 22:return"Offscreen";case 12:return"Profiler";case 21:return"Scope";case 13:return"Suspense";case 19:return"SuspenseList";case 25:return"TracingMarker";case 1:case 0:case 17:case 2:case 14:case 15:if(typeof t=="function")return t.displayName||t.name||null;if(typeof t=="string")return t}return null}function en(e){switch(typeof e){case"boolean":case"number":case"string":case"undefined":return e;case"object":return e;default:return""}}function ed(e){var t=e.type;return(e=e.nodeName)&&e.toLowerCase()==="input"&&(t==="checkbox"||t==="radio")}function Jf(e){var t=ed(e)?"checked":"value",n=Object.getOwnPropertyDescriptor(e.constructor.prototype,t),r=""+e[t];if(!e.hasOwnProperty(t)&&typeof n<"u"&&typeof n.get=="function"&&typeof n.set=="function"){var o=n.get,i=n.set;return Object.defineProperty(e,t,{configurable:!0,get:function(){return o.call(this)},set:function(l){r=""+l,i.call(this,l)}}),Object.defineProperty(e,t,{enumerable:n.enumerable}),{getValue:function(){return r},setValue:function(l){r=""+l},stopTracking:function(){e._valueTracker=null,delete e[t]}}}}function To(e){e._valueTracker||(e._valueTracker=Jf(e))}function td(e){if(!e)return!1;var t=e._valueTracker;if(!t)return!0;var n=t.getValue(),r="";return e&&(r=ed(e)?e.checked?"true":"false":e.value),e=r,e!==n?(t.setValue(e),!0):!1}function li(e){if(e=e||(typeof document<"u"?document:void 0),typeof e>"u")return null;try{return e.activeElement||e.body}catch{return e.body}}function ia(e,t){var n=t.checked;return re({},t,{defaultChecked:void 0,defaultValue:void 0,value:void 0,checked:n??e._wrapperState.initialChecked})}function Wu(e,t){var n=t.defaultValue==null?"":t.defaultValue,r=t.checked!=null?t.checked:t.defaultChecked;n=en(t.value!=null?t.value:n),e._wrapperState={initialChecked:r,initialValue:n,controlled:t.type==="checkbox"||t.type==="radio"?t.checked!=null:t.value!=null}}function nd(e,t){t=t.checked,t!=null&&Ka(e,"checked",t,!1)}function la(e,t){nd(e,t);var n=en(t.value),r=t.type;if(n!=null)r==="number"?(n===0&&e.value===""||e.value!=n)&&(e.value=""+n):e.value!==""+n&&(e.value=""+n);else if(r==="submit"||r==="reset"){e.removeAttribute("value");return}t.hasOwnProperty("value")?aa(e,t.type,n):t.hasOwnProperty("defaultValue")&&aa(e,t.type,en(t.defaultValue)),t.checked==null&&t.defaultChecked!=null&&(e.defaultChecked=!!t.defaultChecked)}function Ku(e,t,n){if(t.hasOwnProperty("value")||t.hasOwnProperty("defaultValue")){var r=t.type;if(!(r!=="submit"&&r!=="reset"||t.value!==void 0&&t.value!==null))return;t=""+e._wrapperState.initialValue,n||t===e.value||(e.value=t),e.defaultValue=t}n=e.name,n!==""&&(e.name=""),e.defaultChecked=!!e._wrapperState.initialChecked,n!==""&&(e.name=n)}function aa(e,t,n){(t!=="number"||li(e.ownerDocument)!==e)&&(n==null?e.defaultValue=""+e._wrapperState.initialValue:e.defaultValue!==""+n&&(e.defaultValue=""+n))}var Tr=Array.isArray;function $n(e,t,n,r){if(e=e.options,t){t={};for(var o=0;o<n.length;o++)t["$"+n[o]]=!0;for(n=0;n<e.length;n++)o=t.hasOwnProperty("$"+e[n].value),e[n].selected!==o&&(e[n].selected=o),o&&r&&(e[n].defaultSelected=!0)}else{for(n=""+en(n),t=null,o=0;o<e.length;o++){if(e[o].value===n){e[o].selected=!0,r&&(e[o].defaultSelected=!0);return}t!==null||e[o].disabled||(t=e[o])}t!==null&&(t.selected=!0)}}function sa(e,t){if(t.dangerouslySetInnerHTML!=null)throw Error(k(91));return re({},t,{value:void 0,defaultValue:void 0,children:""+e._wrapperState.initialValue})}function Yu(e,t){var n=t.value;if(n==null){if(n=t.children,t=t.defaultValue,n!=null){if(t!=null)throw Error(k(92));if(Tr(n)){if(1<n.length)throw Error(k(93));n=n[0]}t=n}t==null&&(t=""),n=t}e._wrapperState={initialValue:en(n)}}function rd(e,t){var n=en(t.value),r=en(t.defaultValue);n!=null&&(n=""+n,n!==e.value&&(e.value=n),t.defaultValue==null&&e.defaultValue!==n&&(e.defaultValue=n)),r!=null&&(e.defaultValue=""+r)}function Gu(e){var t=e.textContent;t===e._wrapperState.initialValue&&t!==""&&t!==null&&(e.value=t)}function od(e){switch(e){case"svg":return"http://www.w3.org/2000/svg";case"math":return"http://www.w3.org/1998/Math/MathML";default:return"http://www.w3.org/1999/xhtml"}}function ua(e,t){return e==null||e==="http://www.w3.org/1999/xhtml"?od(t):e==="http://www.w3.org/2000/svg"&&t==="foreignObject"?"http://www.w3.org/1999/xhtml":e}var Ro,id=function(e){return typeof MSApp<"u"&&MSApp.execUnsafeLocalFunction?function(t,n,r,o){MSApp.execUnsafeLocalFunction(function(){return e(t,n,r,o)})}:e}(function(e,t){if(e.namespaceURI!=="http://www.w3.org/2000/svg"||"innerHTML"in e)e.innerHTML=t;else{for(Ro=Ro||document.createElement("div"),Ro.innerHTML="<svg>"+t.valueOf().toString()+"</svg>",t=Ro.firstChild;e.firstChild;)e.removeChild(e.firstChild);for(;t.firstChild;)e.appendChild(t.firstChild)}});function Zr(e,t){if(t){var n=e.firstChild;if(n&&n===e.lastChild&&n.nodeType===3){n.nodeValue=t;return}}e.textContent=t}var Or={animationIterationCount:!0,aspectRatio:!0,borderImageOutset:!0,borderImageSlice:!0,borderImageWidth:!0,boxFlex:!0,boxFlexGroup:!0,boxOrdinalGroup:!0,columnCount:!0,columns:!0,flex:!0,flexGrow:!0,flexPositive:!0,flexShrink:!0,flexNegative:!0,flexOrder:!0,gridArea:!0,gridRow:!0,gridRowEnd:!0,gridRowSpan:!0,gridRowStart:!0,gridColumn:!0,gridColumnEnd:!0,gridColumnSpan:!0,gridColumnStart:!0,fontWeight:!0,lineClamp:!0,lineHeight:!0,opacity:!0,order:!0,orphans:!0,tabSize:!0,widows:!0,zIndex:!0,zoom:!0,fillOpacity:!0,floodOpacity:!0,stopOpacity:!0,strokeDasharray:!0,strokeDashoffset:!0,strokeMiterlimit:!0,strokeOpacity:!0,strokeWidth:!0},eh=["Webkit","ms","Moz","O"];Object.keys(Or).forEach(function(e){eh.forEach(function(t){t=t+e.charAt(0).toUpperCase()+e.substring(1),Or[t]=Or[e]})});function ld(e,t,n){return t==null||typeof t=="boolean"||t===""?"":n||typeof t!="number"||t===0||Or.hasOwnProperty(e)&&Or[e]?(""+t).trim():t+"px"}function ad(e,t){e=e.style;for(var n in t)if(t.hasOwnProperty(n)){var r=n.indexOf("--")===0,o=ld(n,t[n],r);n==="float"&&(n="cssFloat"),r?e.setProperty(n,o):e[n]=o}}var th=re({menuitem:!0},{area:!0,base:!0,br:!0,col:!0,embed:!0,hr:!0,img:!0,input:!0,keygen:!0,link:!0,meta:!0,param:!0,source:!0,track:!0,wbr:!0});function ca(e,t){if(t){if(th[e]&&(t.children!=null||t.dangerouslySetInnerHTML!=null))throw Error(k(137,e));if(t.dangerouslySetInnerHTML!=null){if(t.children!=null)throw Error(k(60));if(typeof t.dangerouslySetInnerHTML!="object"||!("__html"in t.dangerouslySetInnerHTML))throw Error(k(61))}if(t.style!=null&&typeof t.style!="object")throw Error(k(62))}}function da(e,t){if(e.indexOf("-")===-1)return typeof t.is=="string";switch(e){case"annotation-xml":case"color-profile":case"font-face":case"font-face-src":case"font-face-uri":case"font-face-format":case"font-face-name":case"missing-glyph":return!1;default:return!0}}var pa=null;function qa(e){return e=e.target||e.srcElement||window,e.correspondingUseElement&&(e=e.correspondingUseElement),e.nodeType===3?e.parentNode:e}var fa=null,Wn=null,Kn=null;function Xu(e){if(e=uo(e)){if(typeof fa!="function")throw Error(k(280));var t=e.stateNode;t&&(t=Ii(t),fa(e.stateNode,e.type,t))}}function sd(e){Wn?Kn?Kn.push(e):Kn=[e]:Wn=e}function ud(){if(Wn){var e=Wn,t=Kn;if(Kn=Wn=null,Xu(e),t)for(e=0;e<t.length;e++)Xu(t[e])}}function cd(e,t){return e(t)}function dd(){}var Ol=!1;function pd(e,t,n){if(Ol)return e(t,n);Ol=!0;try{return cd(e,t,n)}finally{Ol=!1,(Wn!==null||Kn!==null)&&(dd(),ud())}}function $r(e,t){var n=e.stateNode;if(n===null)return null;var r=Ii(n);if(r===null)return null;n=r[t];e:switch(t){case"onClick":case"onClickCapture":case"onDoubleClick":case"onDoubleClickCapture":case"onMouseDown":case"onMouseDownCapture":case"onMouseMove":case"onMouseMoveCapture":case"onMouseUp":case"onMouseUpCapture":case"onMouseEnter":(r=!r.disabled)||(e=e.type,r=!(e==="button"||e==="input"||e==="select"||e==="textarea")),e=!r;break e;default:e=!1}if(e)return null;if(n&&typeof n!="function")throw Error(k(231,t,typeof n));return n}var ha=!1;if(Mt)try{Tn={},Object.defineProperty(Tn,"passive",{get:function(){ha=!0}}),window.addEventListener("test",Tn,Tn),window.removeEventListener("test",Tn,Tn)}catch{ha=!1}var Tn;function nh(e,t,n,r,o,i,l,a,u){var p=Array.prototype.slice.call(arguments,3);try{t.apply(n,p)}catch(v){this.onError(v)}}var Dr=!1,ai=null,si=!1,ma=null,rh={onError:function(e){Dr=!0,ai=e}};function oh(e,t,n,r,o,i,l,a,u){Dr=!1,ai=null,nh.apply(rh,arguments)}function ih(e,t,n,r,o,i,l,a,u){if(oh.apply(this,arguments),Dr){if(Dr){var p=ai;Dr=!1,ai=null}else throw Error(k(198));si||(si=!0,ma=p)}}function Ln(e){var t=e,n=e;if(e.alternate)for(;t.return;)t=t.return;else{e=t;do t=e,t.flags&4098&&(n=t.return),e=t.return;while(e)}return t.tag===3?n:null}function fd(e){if(e.tag===13){var t=e.memoizedState;if(t===null&&(e=e.alternate,e!==null&&(t=e.memoizedState)),t!==null)return t.dehydrated}return null}function qu(e){if(Ln(e)!==e)throw Error(k(188))}function lh(e){var t=e.alternate;if(!t){if(t=Ln(e),t===null)throw Error(k(188));return t!==e?null:e}for(var n=e,r=t;;){var o=n.return;if(o===null)break;var i=o.alternate;if(i===null){if(r=o.return,r!==null){n=r;continue}break}if(o.child===i.child){for(i=o.child;i;){if(i===n)return qu(o),e;if(i===r)return qu(o),t;i=i.sibling}throw Error(k(188))}if(n.return!==r.return)n=o,r=i;else{for(var l=!1,a=o.child;a;){if(a===n){l=!0,n=o,r=i;break}if(a===r){l=!0,r=o,n=i;break}a=a.sibling}if(!l){for(a=i.child;a;){if(a===n){l=!0,n=i,r=o;break}if(a===r){l=!0,r=i,n=o;break}a=a.sibling}if(!l)throw Error(k(189))}}if(n.alternate!==r)throw Error(k(190))}if(n.tag!==3)throw Error(k(188));return n.stateNode.current===n?e:t}function hd(e){return e=lh(e),e!==null?md(e):null}function md(e){if(e.tag===5||e.tag===6)return e;for(e=e.child;e!==null;){var t=md(e);if(t!==null)return t;e=e.sibling}return null}var gd=Ve.unstable_scheduleCallback,Ju=Ve.unstable_cancelCallback,ah=Ve.unstable_shouldYield,sh=Ve.unstable_requestPaint,le=Ve.unstable_now,uh=Ve.unstable_getCurrentPriorityLevel,Ja=Ve.unstable_ImmediatePriority,vd=Ve.unstable_UserBlockingPriority,ui=Ve.unstable_NormalPriority,ch=Ve.unstable_LowPriority,yd=Ve.unstable_IdlePriority,Pi=null,ht=null;function dh(e){if(ht&&typeof ht.onCommitFiberRoot=="function")try{ht.onCommitFiberRoot(Pi,e,void 0,(e.current.flags&128)===128)}catch{}}var at=Math.clz32?Math.clz32:hh,ph=Math.log,fh=Math.LN2;function hh(e){return e>>>=0,e===0?32:31-(ph(e)/fh|0)|0}var Io=64,Oo=4194304;function Rr(e){switch(e&-e){case 1:return 1;case 2:return 2;case 4:return 4;case 8:return 8;case 16:return 16;case 32:return 32;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return e&4194240;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return e&130023424;case 134217728:return 134217728;case 268435456:return 268435456;case 536870912:return 536870912;case 1073741824:return 1073741824;default:return e}}function ci(e,t){var n=e.pendingLanes;if(n===0)return 0;var r=0,o=e.suspendedLanes,i=e.pingedLanes,l=n&268435455;if(l!==0){var a=l&~o;a!==0?r=Rr(a):(i&=l,i!==0&&(r=Rr(i)))}else l=n&~o,l!==0?r=Rr(l):i!==0&&(r=Rr(i));if(r===0)return 0;if(t!==0&&t!==r&&!(t&o)&&(o=r&-r,i=t&-t,o>=i||o===16&&(i&4194240)!==0))return t;if(r&4&&(r|=n&16),t=e.entangledLanes,t!==0)for(e=e.entanglements,t&=r;0<t;)n=31-at(t),o=1<<n,r|=e[n],t&=~o;return r}function mh(e,t){switch(e){case 1:case 2:case 4:return t+250;case 8:case 16:case 32:case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return t+5e3;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return-1;case 134217728:case 268435456:case 536870912:case 1073741824:return-1;default:return-1}}function gh(e,t){for(var n=e.suspendedLanes,r=e.pingedLanes,o=e.expirationTimes,i=e.pendingLanes;0<i;){var l=31-at(i),a=1<<l,u=o[l];u===-1?(!(a&n)||a&r)&&(o[l]=mh(a,t)):u<=t&&(e.expiredLanes|=a),i&=~a}}function ga(e){return e=e.pendingLanes&-1073741825,e!==0?e:e&1073741824?1073741824:0}function xd(){var e=Io;return Io<<=1,!(Io&4194240)&&(Io=64),e}function Dl(e){for(var t=[],n=0;31>n;n++)t.push(e);return t}function ao(e,t,n){e.pendingLanes|=t,t!==536870912&&(e.suspendedLanes=0,e.pingedLanes=0),e=e.eventTimes,t=31-at(t),e[t]=n}function vh(e,t){var n=e.pendingLanes&~t;e.pendingLanes=t,e.suspendedLanes=0,e.pingedLanes=0,e.expiredLanes&=t,e.mutableReadLanes&=t,e.entangledLanes&=t,t=e.entanglements;var r=e.eventTimes;for(e=e.expirationTimes;0<n;){var o=31-at(n),i=1<<o;t[o]=0,r[o]=-1,e[o]=-1,n&=~i}}function es(e,t){var n=e.entangledLanes|=t;for(e=e.entanglements;n;){var r=31-at(n),o=1<<r;o&t|e[r]&t&&(e[r]|=t),n&=~o}}var $=0;function wd(e){return e&=-e,1<e?4<e?e&268435455?16:536870912:4:1}var kd,ts,Ld,Sd,Ed,va=!1,Do=[],$t=null,Wt=null,Kt=null,Wr=new Map,Kr=new Map,Bt=[],yh="mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset submit".split(" ");function ec(e,t){switch(e){case"focusin":case"focusout":$t=null;break;case"dragenter":case"dragleave":Wt=null;break;case"mouseover":case"mouseout":Kt=null;break;case"pointerover":case"pointerout":Wr.delete(t.pointerId);break;case"gotpointercapture":case"lostpointercapture":Kr.delete(t.pointerId)}}function Er(e,t,n,r,o,i){return e===null||e.nativeEvent!==i?(e={blockedOn:t,domEventName:n,eventSystemFlags:r,nativeEvent:i,targetContainers:[o]},t!==null&&(t=uo(t),t!==null&&ts(t)),e):(e.eventSystemFlags|=r,t=e.targetContainers,o!==null&&t.indexOf(o)===-1&&t.push(o),e)}function xh(e,t,n,r,o){switch(t){case"focusin":return $t=Er($t,e,t,n,r,o),!0;case"dragenter":return Wt=Er(Wt,e,t,n,r,o),!0;case"mouseover":return Kt=Er(Kt,e,t,n,r,o),!0;case"pointerover":var i=o.pointerId;return Wr.set(i,Er(Wr.get(i)||null,e,t,n,r,o)),!0;case"gotpointercapture":return i=o.pointerId,Kr.set(i,Er(Kr.get(i)||null,e,t,n,r,o)),!0}return!1}function Cd(e){var t=dn(e.target);if(t!==null){var n=Ln(t);if(n!==null){if(t=n.tag,t===13){if(t=fd(n),t!==null){e.blockedOn=t,Ed(e.priority,function(){Ld(n)});return}}else if(t===3&&n.stateNode.current.memoizedState.isDehydrated){e.blockedOn=n.tag===3?n.stateNode.containerInfo:null;return}}}e.blockedOn=null}function Go(e){if(e.blockedOn!==null)return!1;for(var t=e.targetContainers;0<t.length;){var n=ya(e.domEventName,e.eventSystemFlags,t[0],e.nativeEvent);if(n===null){n=e.nativeEvent;var r=new n.constructor(n.type,n);pa=r,n.target.dispatchEvent(r),pa=null}else return t=uo(n),t!==null&&ts(t),e.blockedOn=n,!1;t.shift()}return!0}function tc(e,t,n){Go(e)&&n.delete(t)}function wh(){va=!1,$t!==null&&Go($t)&&($t=null),Wt!==null&&Go(Wt)&&(Wt=null),Kt!==null&&Go(Kt)&&(Kt=null),Wr.forEach(tc),Kr.forEach(tc)}function Cr(e,t){e.blockedOn===t&&(e.blockedOn=null,va||(va=!0,Ve.unstable_scheduleCallback(Ve.unstable_NormalPriority,wh)))}function Yr(e){function t(o){return Cr(o,e)}if(0<Do.length){Cr(Do[0],e);for(var n=1;n<Do.length;n++){var r=Do[n];r.blockedOn===e&&(r.blockedOn=null)}}for($t!==null&&Cr($t,e),Wt!==null&&Cr(Wt,e),Kt!==null&&Cr(Kt,e),Wr.forEach(t),Kr.forEach(t),n=0;n<Bt.length;n++)r=Bt[n],r.blockedOn===e&&(r.blockedOn=null);for(;0<Bt.length&&(n=Bt[0],n.blockedOn===null);)Cd(n),n.blockedOn===null&&Bt.shift()}var Yn=Pt.ReactCurrentBatchConfig,di=!0;function kh(e,t,n,r){var o=$,i=Yn.transition;Yn.transition=null;try{$=1,ns(e,t,n,r)}finally{$=o,Yn.transition=i}}function Lh(e,t,n,r){var o=$,i=Yn.transition;Yn.transition=null;try{$=4,ns(e,t,n,r)}finally{$=o,Yn.transition=i}}function ns(e,t,n,r){if(di){var o=ya(e,t,n,r);if(o===null)Vl(e,t,r,pi,n),ec(e,r);else if(xh(o,e,t,n,r))r.stopPropagation();else if(ec(e,r),t&4&&-1<yh.indexOf(e)){for(;o!==null;){var i=uo(o);if(i!==null&&kd(i),i=ya(e,t,n,r),i===null&&Vl(e,t,r,pi,n),i===o)break;o=i}o!==null&&r.stopPropagation()}else Vl(e,t,r,null,n)}}var pi=null;function ya(e,t,n,r){if(pi=null,e=qa(r),e=dn(e),e!==null)if(t=Ln(e),t===null)e=null;else if(n=t.tag,n===13){if(e=fd(t),e!==null)return e;e=null}else if(n===3){if(t.stateNode.current.memoizedState.isDehydrated)return t.tag===3?t.stateNode.containerInfo:null;e=null}else t!==e&&(e=null);return pi=e,null}function Md(e){switch(e){case"cancel":case"click":case"close":case"contextmenu":case"copy":case"cut":case"auxclick":case"dblclick":case"dragend":case"dragstart":case"drop":case"focusin":case"focusout":case"input":case"invalid":case"keydown":case"keypress":case"keyup":case"mousedown":case"mouseup":case"paste":case"pause":case"play":case"pointercancel":case"pointerdown":case"pointerup":case"ratechange":case"reset":case"resize":case"seeked":case"submit":case"touchcancel":case"touchend":case"touchstart":case"volumechange":case"change":case"selectionchange":case"textInput":case"compositionstart":case"compositionend":case"compositionupdate":case"beforeblur":case"afterblur":case"beforeinput":case"blur":case"fullscreenchange":case"focus":case"hashchange":case"popstate":case"select":case"selectstart":return 1;case"drag":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"mousemove":case"mouseout":case"mouseover":case"pointermove":case"pointerout":case"pointerover":case"scroll":case"toggle":case"touchmove":case"wheel":case"mouseenter":case"mouseleave":case"pointerenter":case"pointerleave":return 4;case"message":switch(uh()){case Ja:return 1;case vd:return 4;case ui:case ch:return 16;case yd:return 536870912;default:return 16}default:return 16}}var Ht=null,rs=null,Xo=null;function _d(){if(Xo)return Xo;var e,t=rs,n=t.length,r,o="value"in Ht?Ht.value:Ht.textContent,i=o.length;for(e=0;e<n&&t[e]===o[e];e++);var l=n-e;for(r=1;r<=l&&t[n-r]===o[i-r];r++);return Xo=o.slice(e,1<r?1-r:void 0)}function qo(e){var t=e.keyCode;return"charCode"in e?(e=e.charCode,e===0&&t===13&&(e=13)):e=t,e===10&&(e=13),32<=e||e===13?e:0}function Qo(){return!0}function nc(){return!1}function He(e){function t(n,r,o,i,l){this._reactName=n,this._targetInst=o,this.type=r,this.nativeEvent=i,this.target=l,this.currentTarget=null;for(var a in e)e.hasOwnProperty(a)&&(n=e[a],this[a]=n?n(i):i[a]);return this.isDefaultPrevented=(i.defaultPrevented!=null?i.defaultPrevented:i.returnValue===!1)?Qo:nc,this.isPropagationStopped=nc,this}return re(t.prototype,{preventDefault:function(){this.defaultPrevented=!0;var n=this.nativeEvent;n&&(n.preventDefault?n.preventDefault():typeof n.returnValue!="unknown"&&(n.returnValue=!1),this.isDefaultPrevented=Qo)},stopPropagation:function(){var n=this.nativeEvent;n&&(n.stopPropagation?n.stopPropagation():typeof n.cancelBubble!="unknown"&&(n.cancelBubble=!0),this.isPropagationStopped=Qo)},persist:function(){},isPersistent:Qo}),t}var ir={eventPhase:0,bubbles:0,cancelable:0,timeStamp:function(e){return e.timeStamp||Date.now()},defaultPrevented:0,isTrusted:0},os=He(ir),so=re({},ir,{view:0,detail:0}),Sh=He(so),Ql,jl,Mr,Ni=re({},so,{screenX:0,screenY:0,clientX:0,clientY:0,pageX:0,pageY:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,getModifierState:is,button:0,buttons:0,relatedTarget:function(e){return e.relatedTarget===void 0?e.fromElement===e.srcElement?e.toElement:e.fromElement:e.relatedTarget},movementX:function(e){return"movementX"in e?e.movementX:(e!==Mr&&(Mr&&e.type==="mousemove"?(Ql=e.screenX-Mr.screenX,jl=e.screenY-Mr.screenY):jl=Ql=0,Mr=e),Ql)},movementY:function(e){return"movementY"in e?e.movementY:jl}}),rc=He(Ni),Eh=re({},Ni,{dataTransfer:0}),Ch=He(Eh),Mh=re({},so,{relatedTarget:0}),Al=He(Mh),_h=re({},ir,{animationName:0,elapsedTime:0,pseudoElement:0}),bh=He(_h),zh=re({},ir,{clipboardData:function(e){return"clipboardData"in e?e.clipboardData:window.clipboardData}}),Ph=He(zh),Nh=re({},ir,{data:0}),oc=He(Nh),Th={Esc:"Escape",Spacebar:" ",Left:"ArrowLeft",Up:"ArrowUp",Right:"ArrowRight",Down:"ArrowDown",Del:"Delete",Win:"OS",Menu:"ContextMenu",Apps:"ContextMenu",Scroll:"ScrollLock",MozPrintableKey:"Unidentified"},Rh={8:"Backspace",9:"Tab",12:"Clear",13:"Enter",16:"Shift",17:"Control",18:"Alt",19:"Pause",20:"CapsLock",27:"Escape",32:" ",33:"PageUp",34:"PageDown",35:"End",36:"Home",37:"ArrowLeft",38:"ArrowUp",39:"ArrowRight",40:"ArrowDown",45:"Insert",46:"Delete",112:"F1",113:"F2",114:"F3",115:"F4",116:"F5",117:"F6",118:"F7",119:"F8",120:"F9",121:"F10",122:"F11",123:"F12",144:"NumLock",145:"ScrollLock",224:"Meta"},Ih={Alt:"altKey",Control:"ctrlKey",Meta:"metaKey",Shift:"shiftKey"};function Oh(e){var t=this.nativeEvent;return t.getModifierState?t.getModifierState(e):(e=Ih[e])?!!t[e]:!1}function is(){return Oh}var Dh=re({},so,{key:function(e){if(e.key){var t=Th[e.key]||e.key;if(t!=="Unidentified")return t}return e.type==="keypress"?(e=qo(e),e===13?"Enter":String.fromCharCode(e)):e.type==="keydown"||e.type==="keyup"?Rh[e.keyCode]||"Unidentified":""},code:0,location:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,repeat:0,locale:0,getModifierState:is,charCode:function(e){return e.type==="keypress"?qo(e):0},keyCode:function(e){return e.type==="keydown"||e.type==="keyup"?e.keyCode:0},which:function(e){return e.type==="keypress"?qo(e):e.type==="keydown"||e.type==="keyup"?e.keyCode:0}}),Qh=He(Dh),jh=re({},Ni,{pointerId:0,width:0,height:0,pressure:0,tangentialPressure:0,tiltX:0,tiltY:0,twist:0,pointerType:0,isPrimary:0}),ic=He(jh),Ah=re({},so,{touches:0,targetTouches:0,changedTouches:0,altKey:0,metaKey:0,ctrlKey:0,shiftKey:0,getModifierState:is}),Fh=He(Ah),Uh=re({},ir,{propertyName:0,elapsedTime:0,pseudoElement:0}),Bh=He(Uh),Vh=re({},Ni,{deltaX:function(e){return"deltaX"in e?e.deltaX:"wheelDeltaX"in e?-e.wheelDeltaX:0},deltaY:function(e){return"deltaY"in e?e.deltaY:"wheelDeltaY"in e?-e.wheelDeltaY:"wheelDelta"in e?-e.wheelDelta:0},deltaZ:0,deltaMode:0}),Hh=He(Vh),Zh=[9,13,27,32],ls=Mt&&"CompositionEvent"in window,Qr=null;Mt&&"documentMode"in document&&(Qr=document.documentMode);var $h=Mt&&"TextEvent"in window&&!Qr,bd=Mt&&(!ls||Qr&&8<Qr&&11>=Qr),lc=" ",ac=!1;function zd(e,t){switch(e){case"keyup":return Zh.indexOf(t.keyCode)!==-1;case"keydown":return t.keyCode!==229;case"keypress":case"mousedown":case"focusout":return!0;default:return!1}}function Pd(e){return e=e.detail,typeof e=="object"&&"data"in e?e.data:null}var Dn=!1;function Wh(e,t){switch(e){case"compositionend":return Pd(t);case"keypress":return t.which!==32?null:(ac=!0,lc);case"textInput":return e=t.data,e===lc&&ac?null:e;default:return null}}function Kh(e,t){if(Dn)return e==="compositionend"||!ls&&zd(e,t)?(e=_d(),Xo=rs=Ht=null,Dn=!1,e):null;switch(e){case"paste":return null;case"keypress":if(!(t.ctrlKey||t.altKey||t.metaKey)||t.ctrlKey&&t.altKey){if(t.char&&1<t.char.length)return t.char;if(t.which)return String.fromCharCode(t.which)}return null;case"compositionend":return bd&&t.locale!=="ko"?null:t.data;default:return null}}var Yh={color:!0,date:!0,datetime:!0,"datetime-local":!0,email:!0,month:!0,number:!0,password:!0,range:!0,search:!0,tel:!0,text:!0,time:!0,url:!0,week:!0};function sc(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t==="input"?!!Yh[e.type]:t==="textarea"}function Nd(e,t,n,r){sd(r),t=fi(t,"onChange"),0<t.length&&(n=new os("onChange","change",null,n,r),e.push({event:n,listeners:t}))}var jr=null,Gr=null;function Gh(e){Bd(e,0)}function Ti(e){var t=An(e);if(td(t))return e}function Xh(e,t){if(e==="change")return t}var Td=!1;Mt&&(Mt?(Ao="oninput"in document,Ao||(Fl=document.createElement("div"),Fl.setAttribute("oninput","return;"),Ao=typeof Fl.oninput=="function"),jo=Ao):jo=!1,Td=jo&&(!document.documentMode||9<document.documentMode));var jo,Ao,Fl;function uc(){jr&&(jr.detachEvent("onpropertychange",Rd),Gr=jr=null)}function Rd(e){if(e.propertyName==="value"&&Ti(Gr)){var t=[];Nd(t,Gr,e,qa(e)),pd(Gh,t)}}function qh(e,t,n){e==="focusin"?(uc(),jr=t,Gr=n,jr.attachEvent("onpropertychange",Rd)):e==="focusout"&&uc()}function Jh(e){if(e==="selectionchange"||e==="keyup"||e==="keydown")return Ti(Gr)}function e0(e,t){if(e==="click")return Ti(t)}function t0(e,t){if(e==="input"||e==="change")return Ti(t)}function n0(e,t){return e===t&&(e!==0||1/e===1/t)||e!==e&&t!==t}var ut=typeof Object.is=="function"?Object.is:n0;function Xr(e,t){if(ut(e,t))return!0;if(typeof e!="object"||e===null||typeof t!="object"||t===null)return!1;var n=Object.keys(e),r=Object.keys(t);if(n.length!==r.length)return!1;for(r=0;r<n.length;r++){var o=n[r];if(!ea.call(t,o)||!ut(e[o],t[o]))return!1}return!0}function cc(e){for(;e&&e.firstChild;)e=e.firstChild;return e}function dc(e,t){var n=cc(e);e=0;for(var r;n;){if(n.nodeType===3){if(r=e+n.textContent.length,e<=t&&r>=t)return{node:n,offset:t-e};e=r}e:{for(;n;){if(n.nextSibling){n=n.nextSibling;break e}n=n.parentNode}n=void 0}n=cc(n)}}function Id(e,t){return e&&t?e===t?!0:e&&e.nodeType===3?!1:t&&t.nodeType===3?Id(e,t.parentNode):"contains"in e?e.contains(t):e.compareDocumentPosition?!!(e.compareDocumentPosition(t)&16):!1:!1}function Od(){for(var e=window,t=li();t instanceof e.HTMLIFrameElement;){try{var n=typeof t.contentWindow.location.href=="string"}catch{n=!1}if(n)e=t.contentWindow;else break;t=li(e.document)}return t}function as(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t&&(t==="input"&&(e.type==="text"||e.type==="search"||e.type==="tel"||e.type==="url"||e.type==="password")||t==="textarea"||e.contentEditable==="true")}function r0(e){var t=Od(),n=e.focusedElem,r=e.selectionRange;if(t!==n&&n&&n.ownerDocument&&Id(n.ownerDocument.documentElement,n)){if(r!==null&&as(n)){if(t=r.start,e=r.end,e===void 0&&(e=t),"selectionStart"in n)n.selectionStart=t,n.selectionEnd=Math.min(e,n.value.length);else if(e=(t=n.ownerDocument||document)&&t.defaultView||window,e.getSelection){e=e.getSelection();var o=n.textContent.length,i=Math.min(r.start,o);r=r.end===void 0?i:Math.min(r.end,o),!e.extend&&i>r&&(o=r,r=i,i=o),o=dc(n,i);var l=dc(n,r);o&&l&&(e.rangeCount!==1||e.anchorNode!==o.node||e.anchorOffset!==o.offset||e.focusNode!==l.node||e.focusOffset!==l.offset)&&(t=t.createRange(),t.setStart(o.node,o.offset),e.removeAllRanges(),i>r?(e.addRange(t),e.extend(l.node,l.offset)):(t.setEnd(l.node,l.offset),e.addRange(t)))}}for(t=[],e=n;e=e.parentNode;)e.nodeType===1&&t.push({element:e,left:e.scrollLeft,top:e.scrollTop});for(typeof n.focus=="function"&&n.focus(),n=0;n<t.length;n++)e=t[n],e.element.scrollLeft=e.left,e.element.scrollTop=e.top}}var o0=Mt&&"documentMode"in document&&11>=document.documentMode,Qn=null,xa=null,Ar=null,wa=!1;function pc(e,t,n){var r=n.window===n?n.document:n.nodeType===9?n:n.ownerDocument;wa||Qn==null||Qn!==li(r)||(r=Qn,"selectionStart"in r&&as(r)?r={start:r.selectionStart,end:r.selectionEnd}:(r=(r.ownerDocument&&r.ownerDocument.defaultView||window).getSelection(),r={anchorNode:r.anchorNode,anchorOffset:r.anchorOffset,focusNode:r.focusNode,focusOffset:r.focusOffset}),Ar&&Xr(Ar,r)||(Ar=r,r=fi(xa,"onSelect"),0<r.length&&(t=new os("onSelect","select",null,t,n),e.push({event:t,listeners:r}),t.target=Qn)))}function Fo(e,t){var n={};return n[e.toLowerCase()]=t.toLowerCase(),n["Webkit"+e]="webkit"+t,n["Moz"+e]="moz"+t,n}var jn={animationend:Fo("Animation","AnimationEnd"),animationiteration:Fo("Animation","AnimationIteration"),animationstart:Fo("Animation","AnimationStart"),transitionend:Fo("Transition","TransitionEnd")},Ul={},Dd={};Mt&&(Dd=document.createElement("div").style,"AnimationEvent"in window||(delete jn.animationend.animation,delete jn.animationiteration.animation,delete jn.animationstart.animation),"TransitionEvent"in window||delete jn.transitionend.transition);function Ri(e){if(Ul[e])return Ul[e];if(!jn[e])return e;var t=jn[e],n;for(n in t)if(t.hasOwnProperty(n)&&n in Dd)return Ul[e]=t[n];return e}var Qd=Ri("animationend"),jd=Ri("animationiteration"),Ad=Ri("animationstart"),Fd=Ri("transitionend"),Ud=new Map,fc="abort auxClick cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll toggle touchMove waiting wheel".split(" ");function nn(e,t){Ud.set(e,t),kn(t,[e])}for(Uo=0;Uo<fc.length;Uo++)Bo=fc[Uo],hc=Bo.toLowerCase(),mc=Bo[0].toUpperCase()+Bo.slice(1),nn(hc,"on"+mc);var Bo,hc,mc,Uo;nn(Qd,"onAnimationEnd");nn(jd,"onAnimationIteration");nn(Ad,"onAnimationStart");nn("dblclick","onDoubleClick");nn("focusin","onFocus");nn("focusout","onBlur");nn(Fd,"onTransitionEnd");qn("onMouseEnter",["mouseout","mouseover"]);qn("onMouseLeave",["mouseout","mouseover"]);qn("onPointerEnter",["pointerout","pointerover"]);qn("onPointerLeave",["pointerout","pointerover"]);kn("onChange","change click focusin focusout input keydown keyup selectionchange".split(" "));kn("onSelect","focusout contextmenu dragend focusin keydown keyup mousedown mouseup selectionchange".split(" "));kn("onBeforeInput",["compositionend","keypress","textInput","paste"]);kn("onCompositionEnd","compositionend focusout keydown keypress keyup mousedown".split(" "));kn("onCompositionStart","compositionstart focusout keydown keypress keyup mousedown".split(" "));kn("onCompositionUpdate","compositionupdate focusout keydown keypress keyup mousedown".split(" "));var Ir="abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting".split(" "),i0=new Set("cancel close invalid load scroll toggle".split(" ").concat(Ir));function gc(e,t,n){var r=e.type||"unknown-event";e.currentTarget=n,ih(r,t,void 0,e),e.currentTarget=null}function Bd(e,t){t=(t&4)!==0;for(var n=0;n<e.length;n++){var r=e[n],o=r.event;r=r.listeners;e:{var i=void 0;if(t)for(var l=r.length-1;0<=l;l--){var a=r[l],u=a.instance,p=a.currentTarget;if(a=a.listener,u!==i&&o.isPropagationStopped())break e;gc(o,a,p),i=u}else for(l=0;l<r.length;l++){if(a=r[l],u=a.instance,p=a.currentTarget,a=a.listener,u!==i&&o.isPropagationStopped())break e;gc(o,a,p),i=u}}}if(si)throw e=ma,si=!1,ma=null,e}function q(e,t){var n=t[Ca];n===void 0&&(n=t[Ca]=new Set);var r=e+"__bubble";n.has(r)||(Vd(t,e,2,!1),n.add(r))}function Bl(e,t,n){var r=0;t&&(r|=4),Vd(n,e,r,t)}var Vo="_reactListening"+Math.random().toString(36).slice(2);function qr(e){if(!e[Vo]){e[Vo]=!0,Gc.forEach(function(n){n!=="selectionchange"&&(i0.has(n)||Bl(n,!1,e),Bl(n,!0,e))});var t=e.nodeType===9?e:e.ownerDocument;t===null||t[Vo]||(t[Vo]=!0,Bl("selectionchange",!1,t))}}function Vd(e,t,n,r){switch(Md(t)){case 1:var o=kh;break;case 4:o=Lh;break;default:o=ns}n=o.bind(null,t,n,e),o=void 0,!ha||t!=="touchstart"&&t!=="touchmove"&&t!=="wheel"||(o=!0),r?o!==void 0?e.addEventListener(t,n,{capture:!0,passive:o}):e.addEventListener(t,n,!0):o!==void 0?e.addEventListener(t,n,{passive:o}):e.addEventListener(t,n,!1)}function Vl(e,t,n,r,o){var i=r;if(!(t&1)&&!(t&2)&&r!==null)e:for(;;){if(r===null)return;var l=r.tag;if(l===3||l===4){var a=r.stateNode.containerInfo;if(a===o||a.nodeType===8&&a.parentNode===o)break;if(l===4)for(l=r.return;l!==null;){var u=l.tag;if((u===3||u===4)&&(u=l.stateNode.containerInfo,u===o||u.nodeType===8&&u.parentNode===o))return;l=l.return}for(;a!==null;){if(l=dn(a),l===null)return;if(u=l.tag,u===5||u===6){r=i=l;continue e}a=a.parentNode}}r=r.return}pd(function(){var p=i,v=qa(n),g=[];e:{var m=Ud.get(e);if(m!==void 0){var C=os,M=e;switch(e){case"keypress":if(qo(n)===0)break e;case"keydown":case"keyup":C=Qh;break;case"focusin":M="focus",C=Al;break;case"focusout":M="blur",C=Al;break;case"beforeblur":case"afterblur":C=Al;break;case"click":if(n.button===2)break e;case"auxclick":case"dblclick":case"mousedown":case"mousemove":case"mouseup":case"mouseout":case"mouseover":case"contextmenu":C=rc;break;case"drag":case"dragend":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"dragstart":case"drop":C=Ch;break;case"touchcancel":case"touchend":case"touchmove":case"touchstart":C=Fh;break;case Qd:case jd:case Ad:C=bh;break;case Fd:C=Bh;break;case"scroll":C=Sh;break;case"wheel":C=Hh;break;case"copy":case"cut":case"paste":C=Ph;break;case"gotpointercapture":case"lostpointercapture":case"pointercancel":case"pointerdown":case"pointermove":case"pointerout":case"pointerover":case"pointerup":C=ic}var z=(t&4)!==0,Z=!z&&e==="scroll",f=z?m!==null?m+"Capture":null:m;z=[];for(var c=p,h;c!==null;){h=c;var x=h.stateNode;if(h.tag===5&&x!==null&&(h=x,f!==null&&(x=$r(c,f),x!=null&&z.push(Jr(c,x,h)))),Z)break;c=c.return}0<z.length&&(m=new C(m,M,null,n,v),g.push({event:m,listeners:z}))}}if(!(t&7)){e:{if(m=e==="mouseover"||e==="pointerover",C=e==="mouseout"||e==="pointerout",m&&n!==pa&&(M=n.relatedTarget||n.fromElement)&&(dn(M)||M[_t]))break e;if((C||m)&&(m=v.window===v?v:(m=v.ownerDocument)?m.defaultView||m.parentWindow:window,C?(M=n.relatedTarget||n.toElement,C=p,M=M?dn(M):null,M!==null&&(Z=Ln(M),M!==Z||M.tag!==5&&M.tag!==6)&&(M=null)):(C=null,M=p),C!==M)){if(z=rc,x="onMouseLeave",f="onMouseEnter",c="mouse",(e==="pointerout"||e==="pointerover")&&(z=ic,x="onPointerLeave",f="onPointerEnter",c="pointer"),Z=C==null?m:An(C),h=M==null?m:An(M),m=new z(x,c+"leave",C,n,v),m.target=Z,m.relatedTarget=h,x=null,dn(v)===p&&(z=new z(f,c+"enter",M,n,v),z.target=h,z.relatedTarget=Z,x=z),Z=x,C&&M)t:{for(z=C,f=M,c=0,h=z;h;h=Rn(h))c++;for(h=0,x=f;x;x=Rn(x))h++;for(;0<c-h;)z=Rn(z),c--;for(;0<h-c;)f=Rn(f),h--;for(;c--;){if(z===f||f!==null&&z===f.alternate)break t;z=Rn(z),f=Rn(f)}z=null}else z=null;C!==null&&vc(g,m,C,z,!1),M!==null&&Z!==null&&vc(g,Z,M,z,!0)}}e:{if(m=p?An(p):window,C=m.nodeName&&m.nodeName.toLowerCase(),C==="select"||C==="input"&&m.type==="file")var b=Xh;else if(sc(m))if(Td)b=t0;else{b=Jh;var I=qh}else(C=m.nodeName)&&C.toLowerCase()==="input"&&(m.type==="checkbox"||m.type==="radio")&&(b=e0);if(b&&(b=b(e,p))){Nd(g,b,n,v);break e}I&&I(e,m,p),e==="focusout"&&(I=m._wrapperState)&&I.controlled&&m.type==="number"&&aa(m,"number",m.value)}switch(I=p?An(p):window,e){case"focusin":(sc(I)||I.contentEditable==="true")&&(Qn=I,xa=p,Ar=null);break;case"focusout":Ar=xa=Qn=null;break;case"mousedown":wa=!0;break;case"contextmenu":case"mouseup":case"dragend":wa=!1,pc(g,n,v);break;case"selectionchange":if(o0)break;case"keydown":case"keyup":pc(g,n,v)}var O;if(ls)e:{switch(e){case"compositionstart":var D="onCompositionStart";break e;case"compositionend":D="onCompositionEnd";break e;case"compositionupdate":D="onCompositionUpdate";break e}D=void 0}else Dn?zd(e,n)&&(D="onCompositionEnd"):e==="keydown"&&n.keyCode===229&&(D="onCompositionStart");D&&(bd&&n.locale!=="ko"&&(Dn||D!=="onCompositionStart"?D==="onCompositionEnd"&&Dn&&(O=_d()):(Ht=v,rs="value"in Ht?Ht.value:Ht.textContent,Dn=!0)),I=fi(p,D),0<I.length&&(D=new oc(D,e,null,n,v),g.push({event:D,listeners:I}),O?D.data=O:(O=Pd(n),O!==null&&(D.data=O)))),(O=$h?Wh(e,n):Kh(e,n))&&(p=fi(p,"onBeforeInput"),0<p.length&&(v=new oc("onBeforeInput","beforeinput",null,n,v),g.push({event:v,listeners:p}),v.data=O))}Bd(g,t)})}function Jr(e,t,n){return{instance:e,listener:t,currentTarget:n}}function fi(e,t){for(var n=t+"Capture",r=[];e!==null;){var o=e,i=o.stateNode;o.tag===5&&i!==null&&(o=i,i=$r(e,n),i!=null&&r.unshift(Jr(e,i,o)),i=$r(e,t),i!=null&&r.push(Jr(e,i,o))),e=e.return}return r}function Rn(e){if(e===null)return null;do e=e.return;while(e&&e.tag!==5);return e||null}function vc(e,t,n,r,o){for(var i=t._reactName,l=[];n!==null&&n!==r;){var a=n,u=a.alternate,p=a.stateNode;if(u!==null&&u===r)break;a.tag===5&&p!==null&&(a=p,o?(u=$r(n,i),u!=null&&l.unshift(Jr(n,u,a))):o||(u=$r(n,i),u!=null&&l.push(Jr(n,u,a)))),n=n.return}l.length!==0&&e.push({event:t,listeners:l})}var l0=/\r\n?/g,a0=/\u0000|\uFFFD/g;function yc(e){return(typeof e=="string"?e:""+e).replace(l0,`
`).replace(a0,"")}function Ho(e,t,n){if(t=yc(t),yc(e)!==t&&n)throw Error(k(425))}function hi(){}var ka=null,La=null;function Sa(e,t){return e==="textarea"||e==="noscript"||typeof t.children=="string"||typeof t.children=="number"||typeof t.dangerouslySetInnerHTML=="object"&&t.dangerouslySetInnerHTML!==null&&t.dangerouslySetInnerHTML.__html!=null}var Ea=typeof setTimeout=="function"?setTimeout:void 0,s0=typeof clearTimeout=="function"?clearTimeout:void 0,xc=typeof Promise=="function"?Promise:void 0,u0=typeof queueMicrotask=="function"?queueMicrotask:typeof xc<"u"?function(e){return xc.resolve(null).then(e).catch(c0)}:Ea;function c0(e){setTimeout(function(){throw e})}function Hl(e,t){var n=t,r=0;do{var o=n.nextSibling;if(e.removeChild(n),o&&o.nodeType===8)if(n=o.data,n==="/$"){if(r===0){e.removeChild(o),Yr(t);return}r--}else n!=="$"&&n!=="$?"&&n!=="$!"||r++;n=o}while(n);Yr(t)}function Yt(e){for(;e!=null;e=e.nextSibling){var t=e.nodeType;if(t===1||t===3)break;if(t===8){if(t=e.data,t==="$"||t==="$!"||t==="$?")break;if(t==="/$")return null}}return e}function wc(e){e=e.previousSibling;for(var t=0;e;){if(e.nodeType===8){var n=e.data;if(n==="$"||n==="$!"||n==="$?"){if(t===0)return e;t--}else n==="/$"&&t++}e=e.previousSibling}return null}var lr=Math.random().toString(36).slice(2),ft="__reactFiber$"+lr,eo="__reactProps$"+lr,_t="__reactContainer$"+lr,Ca="__reactEvents$"+lr,d0="__reactListeners$"+lr,p0="__reactHandles$"+lr;function dn(e){var t=e[ft];if(t)return t;for(var n=e.parentNode;n;){if(t=n[_t]||n[ft]){if(n=t.alternate,t.child!==null||n!==null&&n.child!==null)for(e=wc(e);e!==null;){if(n=e[ft])return n;e=wc(e)}return t}e=n,n=e.parentNode}return null}function uo(e){return e=e[ft]||e[_t],!e||e.tag!==5&&e.tag!==6&&e.tag!==13&&e.tag!==3?null:e}function An(e){if(e.tag===5||e.tag===6)return e.stateNode;throw Error(k(33))}function Ii(e){return e[eo]||null}var Ma=[],Fn=-1;function rn(e){return{current:e}}function J(e){0>Fn||(e.current=Ma[Fn],Ma[Fn]=null,Fn--)}function G(e,t){Fn++,Ma[Fn]=e.current,e.current=t}var tn={},Ce=rn(tn),De=rn(!1),gn=tn;function Jn(e,t){var n=e.type.contextTypes;if(!n)return tn;var r=e.stateNode;if(r&&r.__reactInternalMemoizedUnmaskedChildContext===t)return r.__reactInternalMemoizedMaskedChildContext;var o={},i;for(i in n)o[i]=t[i];return r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=t,e.__reactInternalMemoizedMaskedChildContext=o),o}function Qe(e){return e=e.childContextTypes,e!=null}function mi(){J(De),J(Ce)}function kc(e,t,n){if(Ce.current!==tn)throw Error(k(168));G(Ce,t),G(De,n)}function Hd(e,t,n){var r=e.stateNode;if(t=t.childContextTypes,typeof r.getChildContext!="function")return n;r=r.getChildContext();for(var o in r)if(!(o in t))throw Error(k(108,qf(e)||"Unknown",o));return re({},n,r)}function gi(e){return e=(e=e.stateNode)&&e.__reactInternalMemoizedMergedChildContext||tn,gn=Ce.current,G(Ce,e),G(De,De.current),!0}function Lc(e,t,n){var r=e.stateNode;if(!r)throw Error(k(169));n?(e=Hd(e,t,gn),r.__reactInternalMemoizedMergedChildContext=e,J(De),J(Ce),G(Ce,e)):J(De),G(De,n)}var Lt=null,Oi=!1,Zl=!1;function Zd(e){Lt===null?Lt=[e]:Lt.push(e)}function f0(e){Oi=!0,Zd(e)}function on(){if(!Zl&&Lt!==null){Zl=!0;var e=0,t=$;try{var n=Lt;for($=1;e<n.length;e++){var r=n[e];do r=r(!0);while(r!==null)}Lt=null,Oi=!1}catch(o){throw Lt!==null&&(Lt=Lt.slice(e+1)),gd(Ja,on),o}finally{$=t,Zl=!1}}return null}var Un=[],Bn=0,vi=null,yi=0,Ge=[],Xe=0,vn=null,St=1,Et="";function un(e,t){Un[Bn++]=yi,Un[Bn++]=vi,vi=e,yi=t}function $d(e,t,n){Ge[Xe++]=St,Ge[Xe++]=Et,Ge[Xe++]=vn,vn=e;var r=St;e=Et;var o=32-at(r)-1;r&=~(1<<o),n+=1;var i=32-at(t)+o;if(30<i){var l=o-o%5;i=(r&(1<<l)-1).toString(32),r>>=l,o-=l,St=1<<32-at(t)+o|n<<o|r,Et=i+e}else St=1<<i|n<<o|r,Et=e}function ss(e){e.return!==null&&(un(e,1),$d(e,1,0))}function us(e){for(;e===vi;)vi=Un[--Bn],Un[Bn]=null,yi=Un[--Bn],Un[Bn]=null;for(;e===vn;)vn=Ge[--Xe],Ge[Xe]=null,Et=Ge[--Xe],Ge[Xe]=null,St=Ge[--Xe],Ge[Xe]=null}var Be=null,Ue=null,ee=!1,lt=null;function Wd(e,t){var n=qe(5,null,null,0);n.elementType="DELETED",n.stateNode=t,n.return=e,t=e.deletions,t===null?(e.deletions=[n],e.flags|=16):t.push(n)}function Sc(e,t){switch(e.tag){case 5:var n=e.type;return t=t.nodeType!==1||n.toLowerCase()!==t.nodeName.toLowerCase()?null:t,t!==null?(e.stateNode=t,Be=e,Ue=Yt(t.firstChild),!0):!1;case 6:return t=e.pendingProps===""||t.nodeType!==3?null:t,t!==null?(e.stateNode=t,Be=e,Ue=null,!0):!1;case 13:return t=t.nodeType!==8?null:t,t!==null?(n=vn!==null?{id:St,overflow:Et}:null,e.memoizedState={dehydrated:t,treeContext:n,retryLane:1073741824},n=qe(18,null,null,0),n.stateNode=t,n.return=e,e.child=n,Be=e,Ue=null,!0):!1;default:return!1}}function _a(e){return(e.mode&1)!==0&&(e.flags&128)===0}function ba(e){if(ee){var t=Ue;if(t){var n=t;if(!Sc(e,t)){if(_a(e))throw Error(k(418));t=Yt(n.nextSibling);var r=Be;t&&Sc(e,t)?Wd(r,n):(e.flags=e.flags&-4097|2,ee=!1,Be=e)}}else{if(_a(e))throw Error(k(418));e.flags=e.flags&-4097|2,ee=!1,Be=e}}}function Ec(e){for(e=e.return;e!==null&&e.tag!==5&&e.tag!==3&&e.tag!==13;)e=e.return;Be=e}function Zo(e){if(e!==Be)return!1;if(!ee)return Ec(e),ee=!0,!1;var t;if((t=e.tag!==3)&&!(t=e.tag!==5)&&(t=e.type,t=t!=="head"&&t!=="body"&&!Sa(e.type,e.memoizedProps)),t&&(t=Ue)){if(_a(e))throw Kd(),Error(k(418));for(;t;)Wd(e,t),t=Yt(t.nextSibling)}if(Ec(e),e.tag===13){if(e=e.memoizedState,e=e!==null?e.dehydrated:null,!e)throw Error(k(317));e:{for(e=e.nextSibling,t=0;e;){if(e.nodeType===8){var n=e.data;if(n==="/$"){if(t===0){Ue=Yt(e.nextSibling);break e}t--}else n!=="$"&&n!=="$!"&&n!=="$?"||t++}e=e.nextSibling}Ue=null}}else Ue=Be?Yt(e.stateNode.nextSibling):null;return!0}function Kd(){for(var e=Ue;e;)e=Yt(e.nextSibling)}function er(){Ue=Be=null,ee=!1}function cs(e){lt===null?lt=[e]:lt.push(e)}var h0=Pt.ReactCurrentBatchConfig;function _r(e,t,n){if(e=n.ref,e!==null&&typeof e!="function"&&typeof e!="object"){if(n._owner){if(n=n._owner,n){if(n.tag!==1)throw Error(k(309));var r=n.stateNode}if(!r)throw Error(k(147,e));var o=r,i=""+e;return t!==null&&t.ref!==null&&typeof t.ref=="function"&&t.ref._stringRef===i?t.ref:(t=function(l){var a=o.refs;l===null?delete a[i]:a[i]=l},t._stringRef=i,t)}if(typeof e!="string")throw Error(k(284));if(!n._owner)throw Error(k(290,e))}return e}function $o(e,t){throw e=Object.prototype.toString.call(t),Error(k(31,e==="[object Object]"?"object with keys {"+Object.keys(t).join(", ")+"}":e))}function Cc(e){var t=e._init;return t(e._payload)}function Yd(e){function t(f,c){if(e){var h=f.deletions;h===null?(f.deletions=[c],f.flags|=16):h.push(c)}}function n(f,c){if(!e)return null;for(;c!==null;)t(f,c),c=c.sibling;return null}function r(f,c){for(f=new Map;c!==null;)c.key!==null?f.set(c.key,c):f.set(c.index,c),c=c.sibling;return f}function o(f,c){return f=Jt(f,c),f.index=0,f.sibling=null,f}function i(f,c,h){return f.index=h,e?(h=f.alternate,h!==null?(h=h.index,h<c?(f.flags|=2,c):h):(f.flags|=2,c)):(f.flags|=1048576,c)}function l(f){return e&&f.alternate===null&&(f.flags|=2),f}function a(f,c,h,x){return c===null||c.tag!==6?(c=ql(h,f.mode,x),c.return=f,c):(c=o(c,h),c.return=f,c)}function u(f,c,h,x){var b=h.type;return b===On?v(f,c,h.props.children,x,h.key):c!==null&&(c.elementType===b||typeof b=="object"&&b!==null&&b.$$typeof===Ft&&Cc(b)===c.type)?(x=o(c,h.props),x.ref=_r(f,c,h),x.return=f,x):(x=ii(h.type,h.key,h.props,null,f.mode,x),x.ref=_r(f,c,h),x.return=f,x)}function p(f,c,h,x){return c===null||c.tag!==4||c.stateNode.containerInfo!==h.containerInfo||c.stateNode.implementation!==h.implementation?(c=Jl(h,f.mode,x),c.return=f,c):(c=o(c,h.children||[]),c.return=f,c)}function v(f,c,h,x,b){return c===null||c.tag!==7?(c=mn(h,f.mode,x,b),c.return=f,c):(c=o(c,h),c.return=f,c)}function g(f,c,h){if(typeof c=="string"&&c!==""||typeof c=="number")return c=ql(""+c,f.mode,h),c.return=f,c;if(typeof c=="object"&&c!==null){switch(c.$$typeof){case No:return h=ii(c.type,c.key,c.props,null,f.mode,h),h.ref=_r(f,null,c),h.return=f,h;case In:return c=Jl(c,f.mode,h),c.return=f,c;case Ft:var x=c._init;return g(f,x(c._payload),h)}if(Tr(c)||Sr(c))return c=mn(c,f.mode,h,null),c.return=f,c;$o(f,c)}return null}function m(f,c,h,x){var b=c!==null?c.key:null;if(typeof h=="string"&&h!==""||typeof h=="number")return b!==null?null:a(f,c,""+h,x);if(typeof h=="object"&&h!==null){switch(h.$$typeof){case No:return h.key===b?u(f,c,h,x):null;case In:return h.key===b?p(f,c,h,x):null;case Ft:return b=h._init,m(f,c,b(h._payload),x)}if(Tr(h)||Sr(h))return b!==null?null:v(f,c,h,x,null);$o(f,h)}return null}function C(f,c,h,x,b){if(typeof x=="string"&&x!==""||typeof x=="number")return f=f.get(h)||null,a(c,f,""+x,b);if(typeof x=="object"&&x!==null){switch(x.$$typeof){case No:return f=f.get(x.key===null?h:x.key)||null,u(c,f,x,b);case In:return f=f.get(x.key===null?h:x.key)||null,p(c,f,x,b);case Ft:var I=x._init;return C(f,c,h,I(x._payload),b)}if(Tr(x)||Sr(x))return f=f.get(h)||null,v(c,f,x,b,null);$o(c,x)}return null}function M(f,c,h,x){for(var b=null,I=null,O=c,D=c=0,B=null;O!==null&&D<h.length;D++){O.index>D?(B=O,O=null):B=O.sibling;var Q=m(f,O,h[D],x);if(Q===null){O===null&&(O=B);break}e&&O&&Q.alternate===null&&t(f,O),c=i(Q,c,D),I===null?b=Q:I.sibling=Q,I=Q,O=B}if(D===h.length)return n(f,O),ee&&un(f,D),b;if(O===null){for(;D<h.length;D++)O=g(f,h[D],x),O!==null&&(c=i(O,c,D),I===null?b=O:I.sibling=O,I=O);return ee&&un(f,D),b}for(O=r(f,O);D<h.length;D++)B=C(O,f,D,h[D],x),B!==null&&(e&&B.alternate!==null&&O.delete(B.key===null?D:B.key),c=i(B,c,D),I===null?b=B:I.sibling=B,I=B);return e&&O.forEach(function($e){return t(f,$e)}),ee&&un(f,D),b}function z(f,c,h,x){var b=Sr(h);if(typeof b!="function")throw Error(k(150));if(h=b.call(h),h==null)throw Error(k(151));for(var I=b=null,O=c,D=c=0,B=null,Q=h.next();O!==null&&!Q.done;D++,Q=h.next()){O.index>D?(B=O,O=null):B=O.sibling;var $e=m(f,O,Q.value,x);if($e===null){O===null&&(O=B);break}e&&O&&$e.alternate===null&&t(f,O),c=i($e,c,D),I===null?b=$e:I.sibling=$e,I=$e,O=B}if(Q.done)return n(f,O),ee&&un(f,D),b;if(O===null){for(;!Q.done;D++,Q=h.next())Q=g(f,Q.value,x),Q!==null&&(c=i(Q,c,D),I===null?b=Q:I.sibling=Q,I=Q);return ee&&un(f,D),b}for(O=r(f,O);!Q.done;D++,Q=h.next())Q=C(O,f,D,Q.value,x),Q!==null&&(e&&Q.alternate!==null&&O.delete(Q.key===null?D:Q.key),c=i(Q,c,D),I===null?b=Q:I.sibling=Q,I=Q);return e&&O.forEach(function(Wi){return t(f,Wi)}),ee&&un(f,D),b}function Z(f,c,h,x){if(typeof h=="object"&&h!==null&&h.type===On&&h.key===null&&(h=h.props.children),typeof h=="object"&&h!==null){switch(h.$$typeof){case No:e:{for(var b=h.key,I=c;I!==null;){if(I.key===b){if(b=h.type,b===On){if(I.tag===7){n(f,I.sibling),c=o(I,h.props.children),c.return=f,f=c;break e}}else if(I.elementType===b||typeof b=="object"&&b!==null&&b.$$typeof===Ft&&Cc(b)===I.type){n(f,I.sibling),c=o(I,h.props),c.ref=_r(f,I,h),c.return=f,f=c;break e}n(f,I);break}else t(f,I);I=I.sibling}h.type===On?(c=mn(h.props.children,f.mode,x,h.key),c.return=f,f=c):(x=ii(h.type,h.key,h.props,null,f.mode,x),x.ref=_r(f,c,h),x.return=f,f=x)}return l(f);case In:e:{for(I=h.key;c!==null;){if(c.key===I)if(c.tag===4&&c.stateNode.containerInfo===h.containerInfo&&c.stateNode.implementation===h.implementation){n(f,c.sibling),c=o(c,h.children||[]),c.return=f,f=c;break e}else{n(f,c);break}else t(f,c);c=c.sibling}c=Jl(h,f.mode,x),c.return=f,f=c}return l(f);case Ft:return I=h._init,Z(f,c,I(h._payload),x)}if(Tr(h))return M(f,c,h,x);if(Sr(h))return z(f,c,h,x);$o(f,h)}return typeof h=="string"&&h!==""||typeof h=="number"?(h=""+h,c!==null&&c.tag===6?(n(f,c.sibling),c=o(c,h),c.return=f,f=c):(n(f,c),c=ql(h,f.mode,x),c.return=f,f=c),l(f)):n(f,c)}return Z}var tr=Yd(!0),Gd=Yd(!1),xi=rn(null),wi=null,Vn=null,ds=null;function ps(){ds=Vn=wi=null}function fs(e){var t=xi.current;J(xi),e._currentValue=t}function za(e,t,n){for(;e!==null;){var r=e.alternate;if((e.childLanes&t)!==t?(e.childLanes|=t,r!==null&&(r.childLanes|=t)):r!==null&&(r.childLanes&t)!==t&&(r.childLanes|=t),e===n)break;e=e.return}}function Gn(e,t){wi=e,ds=Vn=null,e=e.dependencies,e!==null&&e.firstContext!==null&&(e.lanes&t&&(Oe=!0),e.firstContext=null)}function et(e){var t=e._currentValue;if(ds!==e)if(e={context:e,memoizedValue:t,next:null},Vn===null){if(wi===null)throw Error(k(308));Vn=e,wi.dependencies={lanes:0,firstContext:e}}else Vn=Vn.next=e;return t}var pn=null;function hs(e){pn===null?pn=[e]:pn.push(e)}function Xd(e,t,n,r){var o=t.interleaved;return o===null?(n.next=n,hs(t)):(n.next=o.next,o.next=n),t.interleaved=n,bt(e,r)}function bt(e,t){e.lanes|=t;var n=e.alternate;for(n!==null&&(n.lanes|=t),n=e,e=e.return;e!==null;)e.childLanes|=t,n=e.alternate,n!==null&&(n.childLanes|=t),n=e,e=e.return;return n.tag===3?n.stateNode:null}var Ut=!1;function ms(e){e.updateQueue={baseState:e.memoizedState,firstBaseUpdate:null,lastBaseUpdate:null,shared:{pending:null,interleaved:null,lanes:0},effects:null}}function qd(e,t){e=e.updateQueue,t.updateQueue===e&&(t.updateQueue={baseState:e.baseState,firstBaseUpdate:e.firstBaseUpdate,lastBaseUpdate:e.lastBaseUpdate,shared:e.shared,effects:e.effects})}function Ct(e,t){return{eventTime:e,lane:t,tag:0,payload:null,callback:null,next:null}}function Gt(e,t,n){var r=e.updateQueue;if(r===null)return null;if(r=r.shared,H&2){var o=r.pending;return o===null?t.next=t:(t.next=o.next,o.next=t),r.pending=t,bt(e,n)}return o=r.interleaved,o===null?(t.next=t,hs(r)):(t.next=o.next,o.next=t),r.interleaved=t,bt(e,n)}function Jo(e,t,n){if(t=t.updateQueue,t!==null&&(t=t.shared,(n&4194240)!==0)){var r=t.lanes;r&=e.pendingLanes,n|=r,t.lanes=n,es(e,n)}}function Mc(e,t){var n=e.updateQueue,r=e.alternate;if(r!==null&&(r=r.updateQueue,n===r)){var o=null,i=null;if(n=n.firstBaseUpdate,n!==null){do{var l={eventTime:n.eventTime,lane:n.lane,tag:n.tag,payload:n.payload,callback:n.callback,next:null};i===null?o=i=l:i=i.next=l,n=n.next}while(n!==null);i===null?o=i=t:i=i.next=t}else o=i=t;n={baseState:r.baseState,firstBaseUpdate:o,lastBaseUpdate:i,shared:r.shared,effects:r.effects},e.updateQueue=n;return}e=n.lastBaseUpdate,e===null?n.firstBaseUpdate=t:e.next=t,n.lastBaseUpdate=t}function ki(e,t,n,r){var o=e.updateQueue;Ut=!1;var i=o.firstBaseUpdate,l=o.lastBaseUpdate,a=o.shared.pending;if(a!==null){o.shared.pending=null;var u=a,p=u.next;u.next=null,l===null?i=p:l.next=p,l=u;var v=e.alternate;v!==null&&(v=v.updateQueue,a=v.lastBaseUpdate,a!==l&&(a===null?v.firstBaseUpdate=p:a.next=p,v.lastBaseUpdate=u))}if(i!==null){var g=o.baseState;l=0,v=p=u=null,a=i;do{var m=a.lane,C=a.eventTime;if((r&m)===m){v!==null&&(v=v.next={eventTime:C,lane:0,tag:a.tag,payload:a.payload,callback:a.callback,next:null});e:{var M=e,z=a;switch(m=t,C=n,z.tag){case 1:if(M=z.payload,typeof M=="function"){g=M.call(C,g,m);break e}g=M;break e;case 3:M.flags=M.flags&-65537|128;case 0:if(M=z.payload,m=typeof M=="function"?M.call(C,g,m):M,m==null)break e;g=re({},g,m);break e;case 2:Ut=!0}}a.callback!==null&&a.lane!==0&&(e.flags|=64,m=o.effects,m===null?o.effects=[a]:m.push(a))}else C={eventTime:C,lane:m,tag:a.tag,payload:a.payload,callback:a.callback,next:null},v===null?(p=v=C,u=g):v=v.next=C,l|=m;if(a=a.next,a===null){if(a=o.shared.pending,a===null)break;m=a,a=m.next,m.next=null,o.lastBaseUpdate=m,o.shared.pending=null}}while(!0);if(v===null&&(u=g),o.baseState=u,o.firstBaseUpdate=p,o.lastBaseUpdate=v,t=o.shared.interleaved,t!==null){o=t;do l|=o.lane,o=o.next;while(o!==t)}else i===null&&(o.shared.lanes=0);xn|=l,e.lanes=l,e.memoizedState=g}}function _c(e,t,n){if(e=t.effects,t.effects=null,e!==null)for(t=0;t<e.length;t++){var r=e[t],o=r.callback;if(o!==null){if(r.callback=null,r=n,typeof o!="function")throw Error(k(191,o));o.call(r)}}}var co={},mt=rn(co),to=rn(co),no=rn(co);function fn(e){if(e===co)throw Error(k(174));return e}function gs(e,t){switch(G(no,t),G(to,e),G(mt,co),e=t.nodeType,e){case 9:case 11:t=(t=t.documentElement)?t.namespaceURI:ua(null,"");break;default:e=e===8?t.parentNode:t,t=e.namespaceURI||null,e=e.tagName,t=ua(t,e)}J(mt),G(mt,t)}function nr(){J(mt),J(to),J(no)}function Jd(e){fn(no.current);var t=fn(mt.current),n=ua(t,e.type);t!==n&&(G(to,e),G(mt,n))}function vs(e){to.current===e&&(J(mt),J(to))}var te=rn(0);function Li(e){for(var t=e;t!==null;){if(t.tag===13){var n=t.memoizedState;if(n!==null&&(n=n.dehydrated,n===null||n.data==="$?"||n.data==="$!"))return t}else if(t.tag===19&&t.memoizedProps.revealOrder!==void 0){if(t.flags&128)return t}else if(t.child!==null){t.child.return=t,t=t.child;continue}if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return null;t=t.return}t.sibling.return=t.return,t=t.sibling}return null}var $l=[];function ys(){for(var e=0;e<$l.length;e++)$l[e]._workInProgressVersionPrimary=null;$l.length=0}var ei=Pt.ReactCurrentDispatcher,Wl=Pt.ReactCurrentBatchConfig,yn=0,ne=null,ue=null,fe=null,Si=!1,Fr=!1,ro=0,m0=0;function Le(){throw Error(k(321))}function xs(e,t){if(t===null)return!1;for(var n=0;n<t.length&&n<e.length;n++)if(!ut(e[n],t[n]))return!1;return!0}function ws(e,t,n,r,o,i){if(yn=i,ne=t,t.memoizedState=null,t.updateQueue=null,t.lanes=0,ei.current=e===null||e.memoizedState===null?x0:w0,e=n(r,o),Fr){i=0;do{if(Fr=!1,ro=0,25<=i)throw Error(k(301));i+=1,fe=ue=null,t.updateQueue=null,ei.current=k0,e=n(r,o)}while(Fr)}if(ei.current=Ei,t=ue!==null&&ue.next!==null,yn=0,fe=ue=ne=null,Si=!1,t)throw Error(k(300));return e}function ks(){var e=ro!==0;return ro=0,e}function pt(){var e={memoizedState:null,baseState:null,baseQueue:null,queue:null,next:null};return fe===null?ne.memoizedState=fe=e:fe=fe.next=e,fe}function tt(){if(ue===null){var e=ne.alternate;e=e!==null?e.memoizedState:null}else e=ue.next;var t=fe===null?ne.memoizedState:fe.next;if(t!==null)fe=t,ue=e;else{if(e===null)throw Error(k(310));ue=e,e={memoizedState:ue.memoizedState,baseState:ue.baseState,baseQueue:ue.baseQueue,queue:ue.queue,next:null},fe===null?ne.memoizedState=fe=e:fe=fe.next=e}return fe}function oo(e,t){return typeof t=="function"?t(e):t}function Kl(e){var t=tt(),n=t.queue;if(n===null)throw Error(k(311));n.lastRenderedReducer=e;var r=ue,o=r.baseQueue,i=n.pending;if(i!==null){if(o!==null){var l=o.next;o.next=i.next,i.next=l}r.baseQueue=o=i,n.pending=null}if(o!==null){i=o.next,r=r.baseState;var a=l=null,u=null,p=i;do{var v=p.lane;if((yn&v)===v)u!==null&&(u=u.next={lane:0,action:p.action,hasEagerState:p.hasEagerState,eagerState:p.eagerState,next:null}),r=p.hasEagerState?p.eagerState:e(r,p.action);else{var g={lane:v,action:p.action,hasEagerState:p.hasEagerState,eagerState:p.eagerState,next:null};u===null?(a=u=g,l=r):u=u.next=g,ne.lanes|=v,xn|=v}p=p.next}while(p!==null&&p!==i);u===null?l=r:u.next=a,ut(r,t.memoizedState)||(Oe=!0),t.memoizedState=r,t.baseState=l,t.baseQueue=u,n.lastRenderedState=r}if(e=n.interleaved,e!==null){o=e;do i=o.lane,ne.lanes|=i,xn|=i,o=o.next;while(o!==e)}else o===null&&(n.lanes=0);return[t.memoizedState,n.dispatch]}function Yl(e){var t=tt(),n=t.queue;if(n===null)throw Error(k(311));n.lastRenderedReducer=e;var r=n.dispatch,o=n.pending,i=t.memoizedState;if(o!==null){n.pending=null;var l=o=o.next;do i=e(i,l.action),l=l.next;while(l!==o);ut(i,t.memoizedState)||(Oe=!0),t.memoizedState=i,t.baseQueue===null&&(t.baseState=i),n.lastRenderedState=i}return[i,r]}function ep(){}function tp(e,t){var n=ne,r=tt(),o=t(),i=!ut(r.memoizedState,o);if(i&&(r.memoizedState=o,Oe=!0),r=r.queue,Ls(op.bind(null,n,r,e),[e]),r.getSnapshot!==t||i||fe!==null&&fe.memoizedState.tag&1){if(n.flags|=2048,io(9,rp.bind(null,n,r,o,t),void 0,null),he===null)throw Error(k(349));yn&30||np(n,t,o)}return o}function np(e,t,n){e.flags|=16384,e={getSnapshot:t,value:n},t=ne.updateQueue,t===null?(t={lastEffect:null,stores:null},ne.updateQueue=t,t.stores=[e]):(n=t.stores,n===null?t.stores=[e]:n.push(e))}function rp(e,t,n,r){t.value=n,t.getSnapshot=r,ip(t)&&lp(e)}function op(e,t,n){return n(function(){ip(t)&&lp(e)})}function ip(e){var t=e.getSnapshot;e=e.value;try{var n=t();return!ut(e,n)}catch{return!0}}function lp(e){var t=bt(e,1);t!==null&&st(t,e,1,-1)}function bc(e){var t=pt();return typeof e=="function"&&(e=e()),t.memoizedState=t.baseState=e,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:oo,lastRenderedState:e},t.queue=e,e=e.dispatch=y0.bind(null,ne,e),[t.memoizedState,e]}function io(e,t,n,r){return e={tag:e,create:t,destroy:n,deps:r,next:null},t=ne.updateQueue,t===null?(t={lastEffect:null,stores:null},ne.updateQueue=t,t.lastEffect=e.next=e):(n=t.lastEffect,n===null?t.lastEffect=e.next=e:(r=n.next,n.next=e,e.next=r,t.lastEffect=e)),e}function ap(){return tt().memoizedState}function ti(e,t,n,r){var o=pt();ne.flags|=e,o.memoizedState=io(1|t,n,void 0,r===void 0?null:r)}function Di(e,t,n,r){var o=tt();r=r===void 0?null:r;var i=void 0;if(ue!==null){var l=ue.memoizedState;if(i=l.destroy,r!==null&&xs(r,l.deps)){o.memoizedState=io(t,n,i,r);return}}ne.flags|=e,o.memoizedState=io(1|t,n,i,r)}function zc(e,t){return ti(8390656,8,e,t)}function Ls(e,t){return Di(2048,8,e,t)}function sp(e,t){return Di(4,2,e,t)}function up(e,t){return Di(4,4,e,t)}function cp(e,t){if(typeof t=="function")return e=e(),t(e),function(){t(null)};if(t!=null)return e=e(),t.current=e,function(){t.current=null}}function dp(e,t,n){return n=n!=null?n.concat([e]):null,Di(4,4,cp.bind(null,t,e),n)}function Ss(){}function pp(e,t){var n=tt();t=t===void 0?null:t;var r=n.memoizedState;return r!==null&&t!==null&&xs(t,r[1])?r[0]:(n.memoizedState=[e,t],e)}function fp(e,t){var n=tt();t=t===void 0?null:t;var r=n.memoizedState;return r!==null&&t!==null&&xs(t,r[1])?r[0]:(e=e(),n.memoizedState=[e,t],e)}function hp(e,t,n){return yn&21?(ut(n,t)||(n=xd(),ne.lanes|=n,xn|=n,e.baseState=!0),t):(e.baseState&&(e.baseState=!1,Oe=!0),e.memoizedState=n)}function g0(e,t){var n=$;$=n!==0&&4>n?n:4,e(!0);var r=Wl.transition;Wl.transition={};try{e(!1),t()}finally{$=n,Wl.transition=r}}function mp(){return tt().memoizedState}function v0(e,t,n){var r=qt(e);if(n={lane:r,action:n,hasEagerState:!1,eagerState:null,next:null},gp(e))vp(t,n);else if(n=Xd(e,t,n,r),n!==null){var o=Ne();st(n,e,r,o),yp(n,t,r)}}function y0(e,t,n){var r=qt(e),o={lane:r,action:n,hasEagerState:!1,eagerState:null,next:null};if(gp(e))vp(t,o);else{var i=e.alternate;if(e.lanes===0&&(i===null||i.lanes===0)&&(i=t.lastRenderedReducer,i!==null))try{var l=t.lastRenderedState,a=i(l,n);if(o.hasEagerState=!0,o.eagerState=a,ut(a,l)){var u=t.interleaved;u===null?(o.next=o,hs(t)):(o.next=u.next,u.next=o),t.interleaved=o;return}}catch{}finally{}n=Xd(e,t,o,r),n!==null&&(o=Ne(),st(n,e,r,o),yp(n,t,r))}}function gp(e){var t=e.alternate;return e===ne||t!==null&&t===ne}function vp(e,t){Fr=Si=!0;var n=e.pending;n===null?t.next=t:(t.next=n.next,n.next=t),e.pending=t}function yp(e,t,n){if(n&4194240){var r=t.lanes;r&=e.pendingLanes,n|=r,t.lanes=n,es(e,n)}}var Ei={readContext:et,useCallback:Le,useContext:Le,useEffect:Le,useImperativeHandle:Le,useInsertionEffect:Le,useLayoutEffect:Le,useMemo:Le,useReducer:Le,useRef:Le,useState:Le,useDebugValue:Le,useDeferredValue:Le,useTransition:Le,useMutableSource:Le,useSyncExternalStore:Le,useId:Le,unstable_isNewReconciler:!1},x0={readContext:et,useCallback:function(e,t){return pt().memoizedState=[e,t===void 0?null:t],e},useContext:et,useEffect:zc,useImperativeHandle:function(e,t,n){return n=n!=null?n.concat([e]):null,ti(4194308,4,cp.bind(null,t,e),n)},useLayoutEffect:function(e,t){return ti(4194308,4,e,t)},useInsertionEffect:function(e,t){return ti(4,2,e,t)},useMemo:function(e,t){var n=pt();return t=t===void 0?null:t,e=e(),n.memoizedState=[e,t],e},useReducer:function(e,t,n){var r=pt();return t=n!==void 0?n(t):t,r.memoizedState=r.baseState=t,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:e,lastRenderedState:t},r.queue=e,e=e.dispatch=v0.bind(null,ne,e),[r.memoizedState,e]},useRef:function(e){var t=pt();return e={current:e},t.memoizedState=e},useState:bc,useDebugValue:Ss,useDeferredValue:function(e){return pt().memoizedState=e},useTransition:function(){var e=bc(!1),t=e[0];return e=g0.bind(null,e[1]),pt().memoizedState=e,[t,e]},useMutableSource:function(){},useSyncExternalStore:function(e,t,n){var r=ne,o=pt();if(ee){if(n===void 0)throw Error(k(407));n=n()}else{if(n=t(),he===null)throw Error(k(349));yn&30||np(r,t,n)}o.memoizedState=n;var i={value:n,getSnapshot:t};return o.queue=i,zc(op.bind(null,r,i,e),[e]),r.flags|=2048,io(9,rp.bind(null,r,i,n,t),void 0,null),n},useId:function(){var e=pt(),t=he.identifierPrefix;if(ee){var n=Et,r=St;n=(r&~(1<<32-at(r)-1)).toString(32)+n,t=":"+t+"R"+n,n=ro++,0<n&&(t+="H"+n.toString(32)),t+=":"}else n=m0++,t=":"+t+"r"+n.toString(32)+":";return e.memoizedState=t},unstable_isNewReconciler:!1},w0={readContext:et,useCallback:pp,useContext:et,useEffect:Ls,useImperativeHandle:dp,useInsertionEffect:sp,useLayoutEffect:up,useMemo:fp,useReducer:Kl,useRef:ap,useState:function(){return Kl(oo)},useDebugValue:Ss,useDeferredValue:function(e){var t=tt();return hp(t,ue.memoizedState,e)},useTransition:function(){var e=Kl(oo)[0],t=tt().memoizedState;return[e,t]},useMutableSource:ep,useSyncExternalStore:tp,useId:mp,unstable_isNewReconciler:!1},k0={readContext:et,useCallback:pp,useContext:et,useEffect:Ls,useImperativeHandle:dp,useInsertionEffect:sp,useLayoutEffect:up,useMemo:fp,useReducer:Yl,useRef:ap,useState:function(){return Yl(oo)},useDebugValue:Ss,useDeferredValue:function(e){var t=tt();return ue===null?t.memoizedState=e:hp(t,ue.memoizedState,e)},useTransition:function(){var e=Yl(oo)[0],t=tt().memoizedState;return[e,t]},useMutableSource:ep,useSyncExternalStore:tp,useId:mp,unstable_isNewReconciler:!1};function ot(e,t){if(e&&e.defaultProps){t=re({},t),e=e.defaultProps;for(var n in e)t[n]===void 0&&(t[n]=e[n]);return t}return t}function Pa(e,t,n,r){t=e.memoizedState,n=n(r,t),n=n==null?t:re({},t,n),e.memoizedState=n,e.lanes===0&&(e.updateQueue.baseState=n)}var Qi={isMounted:function(e){return(e=e._reactInternals)?Ln(e)===e:!1},enqueueSetState:function(e,t,n){e=e._reactInternals;var r=Ne(),o=qt(e),i=Ct(r,o);i.payload=t,n!=null&&(i.callback=n),t=Gt(e,i,o),t!==null&&(st(t,e,o,r),Jo(t,e,o))},enqueueReplaceState:function(e,t,n){e=e._reactInternals;var r=Ne(),o=qt(e),i=Ct(r,o);i.tag=1,i.payload=t,n!=null&&(i.callback=n),t=Gt(e,i,o),t!==null&&(st(t,e,o,r),Jo(t,e,o))},enqueueForceUpdate:function(e,t){e=e._reactInternals;var n=Ne(),r=qt(e),o=Ct(n,r);o.tag=2,t!=null&&(o.callback=t),t=Gt(e,o,r),t!==null&&(st(t,e,r,n),Jo(t,e,r))}};function Pc(e,t,n,r,o,i,l){return e=e.stateNode,typeof e.shouldComponentUpdate=="function"?e.shouldComponentUpdate(r,i,l):t.prototype&&t.prototype.isPureReactComponent?!Xr(n,r)||!Xr(o,i):!0}function xp(e,t,n){var r=!1,o=tn,i=t.contextType;return typeof i=="object"&&i!==null?i=et(i):(o=Qe(t)?gn:Ce.current,r=t.contextTypes,i=(r=r!=null)?Jn(e,o):tn),t=new t(n,i),e.memoizedState=t.state!==null&&t.state!==void 0?t.state:null,t.updater=Qi,e.stateNode=t,t._reactInternals=e,r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=o,e.__reactInternalMemoizedMaskedChildContext=i),t}function Nc(e,t,n,r){e=t.state,typeof t.componentWillReceiveProps=="function"&&t.componentWillReceiveProps(n,r),typeof t.UNSAFE_componentWillReceiveProps=="function"&&t.UNSAFE_componentWillReceiveProps(n,r),t.state!==e&&Qi.enqueueReplaceState(t,t.state,null)}function Na(e,t,n,r){var o=e.stateNode;o.props=n,o.state=e.memoizedState,o.refs={},ms(e);var i=t.contextType;typeof i=="object"&&i!==null?o.context=et(i):(i=Qe(t)?gn:Ce.current,o.context=Jn(e,i)),o.state=e.memoizedState,i=t.getDerivedStateFromProps,typeof i=="function"&&(Pa(e,t,i,n),o.state=e.memoizedState),typeof t.getDerivedStateFromProps=="function"||typeof o.getSnapshotBeforeUpdate=="function"||typeof o.UNSAFE_componentWillMount!="function"&&typeof o.componentWillMount!="function"||(t=o.state,typeof o.componentWillMount=="function"&&o.componentWillMount(),typeof o.UNSAFE_componentWillMount=="function"&&o.UNSAFE_componentWillMount(),t!==o.state&&Qi.enqueueReplaceState(o,o.state,null),ki(e,n,o,r),o.state=e.memoizedState),typeof o.componentDidMount=="function"&&(e.flags|=4194308)}function rr(e,t){try{var n="",r=t;do n+=Xf(r),r=r.return;while(r);var o=n}catch(i){o=`
Error generating stack: `+i.message+`
`+i.stack}return{value:e,source:t,stack:o,digest:null}}function Gl(e,t,n){return{value:e,source:null,stack:n??null,digest:t??null}}function Ta(e,t){try{console.error(t.value)}catch(n){setTimeout(function(){throw n})}}var L0=typeof WeakMap=="function"?WeakMap:Map;function wp(e,t,n){n=Ct(-1,n),n.tag=3,n.payload={element:null};var r=t.value;return n.callback=function(){Mi||(Mi=!0,Ba=r),Ta(e,t)},n}function kp(e,t,n){n=Ct(-1,n),n.tag=3;var r=e.type.getDerivedStateFromError;if(typeof r=="function"){var o=t.value;n.payload=function(){return r(o)},n.callback=function(){Ta(e,t)}}var i=e.stateNode;return i!==null&&typeof i.componentDidCatch=="function"&&(n.callback=function(){Ta(e,t),typeof r!="function"&&(Xt===null?Xt=new Set([this]):Xt.add(this));var l=t.stack;this.componentDidCatch(t.value,{componentStack:l!==null?l:""})}),n}function Tc(e,t,n){var r=e.pingCache;if(r===null){r=e.pingCache=new L0;var o=new Set;r.set(t,o)}else o=r.get(t),o===void 0&&(o=new Set,r.set(t,o));o.has(n)||(o.add(n),e=D0.bind(null,e,t,n),t.then(e,e))}function Rc(e){do{var t;if((t=e.tag===13)&&(t=e.memoizedState,t=t!==null?t.dehydrated!==null:!0),t)return e;e=e.return}while(e!==null);return null}function Ic(e,t,n,r,o){return e.mode&1?(e.flags|=65536,e.lanes=o,e):(e===t?e.flags|=65536:(e.flags|=128,n.flags|=131072,n.flags&=-52805,n.tag===1&&(n.alternate===null?n.tag=17:(t=Ct(-1,1),t.tag=2,Gt(n,t,1))),n.lanes|=1),e)}var S0=Pt.ReactCurrentOwner,Oe=!1;function Pe(e,t,n,r){t.child=e===null?Gd(t,null,n,r):tr(t,e.child,n,r)}function Oc(e,t,n,r,o){n=n.render;var i=t.ref;return Gn(t,o),r=ws(e,t,n,r,i,o),n=ks(),e!==null&&!Oe?(t.updateQueue=e.updateQueue,t.flags&=-2053,e.lanes&=~o,zt(e,t,o)):(ee&&n&&ss(t),t.flags|=1,Pe(e,t,r,o),t.child)}function Dc(e,t,n,r,o){if(e===null){var i=n.type;return typeof i=="function"&&!Ns(i)&&i.defaultProps===void 0&&n.compare===null&&n.defaultProps===void 0?(t.tag=15,t.type=i,Lp(e,t,i,r,o)):(e=ii(n.type,null,r,t,t.mode,o),e.ref=t.ref,e.return=t,t.child=e)}if(i=e.child,!(e.lanes&o)){var l=i.memoizedProps;if(n=n.compare,n=n!==null?n:Xr,n(l,r)&&e.ref===t.ref)return zt(e,t,o)}return t.flags|=1,e=Jt(i,r),e.ref=t.ref,e.return=t,t.child=e}function Lp(e,t,n,r,o){if(e!==null){var i=e.memoizedProps;if(Xr(i,r)&&e.ref===t.ref)if(Oe=!1,t.pendingProps=r=i,(e.lanes&o)!==0)e.flags&131072&&(Oe=!0);else return t.lanes=e.lanes,zt(e,t,o)}return Ra(e,t,n,r,o)}function Sp(e,t,n){var r=t.pendingProps,o=r.children,i=e!==null?e.memoizedState:null;if(r.mode==="hidden")if(!(t.mode&1))t.memoizedState={baseLanes:0,cachePool:null,transitions:null},G(Zn,Fe),Fe|=n;else{if(!(n&1073741824))return e=i!==null?i.baseLanes|n:n,t.lanes=t.childLanes=1073741824,t.memoizedState={baseLanes:e,cachePool:null,transitions:null},t.updateQueue=null,G(Zn,Fe),Fe|=e,null;t.memoizedState={baseLanes:0,cachePool:null,transitions:null},r=i!==null?i.baseLanes:n,G(Zn,Fe),Fe|=r}else i!==null?(r=i.baseLanes|n,t.memoizedState=null):r=n,G(Zn,Fe),Fe|=r;return Pe(e,t,o,n),t.child}function Ep(e,t){var n=t.ref;(e===null&&n!==null||e!==null&&e.ref!==n)&&(t.flags|=512,t.flags|=2097152)}function Ra(e,t,n,r,o){var i=Qe(n)?gn:Ce.current;return i=Jn(t,i),Gn(t,o),n=ws(e,t,n,r,i,o),r=ks(),e!==null&&!Oe?(t.updateQueue=e.updateQueue,t.flags&=-2053,e.lanes&=~o,zt(e,t,o)):(ee&&r&&ss(t),t.flags|=1,Pe(e,t,n,o),t.child)}function Qc(e,t,n,r,o){if(Qe(n)){var i=!0;gi(t)}else i=!1;if(Gn(t,o),t.stateNode===null)ni(e,t),xp(t,n,r),Na(t,n,r,o),r=!0;else if(e===null){var l=t.stateNode,a=t.memoizedProps;l.props=a;var u=l.context,p=n.contextType;typeof p=="object"&&p!==null?p=et(p):(p=Qe(n)?gn:Ce.current,p=Jn(t,p));var v=n.getDerivedStateFromProps,g=typeof v=="function"||typeof l.getSnapshotBeforeUpdate=="function";g||typeof l.UNSAFE_componentWillReceiveProps!="function"&&typeof l.componentWillReceiveProps!="function"||(a!==r||u!==p)&&Nc(t,l,r,p),Ut=!1;var m=t.memoizedState;l.state=m,ki(t,r,l,o),u=t.memoizedState,a!==r||m!==u||De.current||Ut?(typeof v=="function"&&(Pa(t,n,v,r),u=t.memoizedState),(a=Ut||Pc(t,n,a,r,m,u,p))?(g||typeof l.UNSAFE_componentWillMount!="function"&&typeof l.componentWillMount!="function"||(typeof l.componentWillMount=="function"&&l.componentWillMount(),typeof l.UNSAFE_componentWillMount=="function"&&l.UNSAFE_componentWillMount()),typeof l.componentDidMount=="function"&&(t.flags|=4194308)):(typeof l.componentDidMount=="function"&&(t.flags|=4194308),t.memoizedProps=r,t.memoizedState=u),l.props=r,l.state=u,l.context=p,r=a):(typeof l.componentDidMount=="function"&&(t.flags|=4194308),r=!1)}else{l=t.stateNode,qd(e,t),a=t.memoizedProps,p=t.type===t.elementType?a:ot(t.type,a),l.props=p,g=t.pendingProps,m=l.context,u=n.contextType,typeof u=="object"&&u!==null?u=et(u):(u=Qe(n)?gn:Ce.current,u=Jn(t,u));var C=n.getDerivedStateFromProps;(v=typeof C=="function"||typeof l.getSnapshotBeforeUpdate=="function")||typeof l.UNSAFE_componentWillReceiveProps!="function"&&typeof l.componentWillReceiveProps!="function"||(a!==g||m!==u)&&Nc(t,l,r,u),Ut=!1,m=t.memoizedState,l.state=m,ki(t,r,l,o);var M=t.memoizedState;a!==g||m!==M||De.current||Ut?(typeof C=="function"&&(Pa(t,n,C,r),M=t.memoizedState),(p=Ut||Pc(t,n,p,r,m,M,u)||!1)?(v||typeof l.UNSAFE_componentWillUpdate!="function"&&typeof l.componentWillUpdate!="function"||(typeof l.componentWillUpdate=="function"&&l.componentWillUpdate(r,M,u),typeof l.UNSAFE_componentWillUpdate=="function"&&l.UNSAFE_componentWillUpdate(r,M,u)),typeof l.componentDidUpdate=="function"&&(t.flags|=4),typeof l.getSnapshotBeforeUpdate=="function"&&(t.flags|=1024)):(typeof l.componentDidUpdate!="function"||a===e.memoizedProps&&m===e.memoizedState||(t.flags|=4),typeof l.getSnapshotBeforeUpdate!="function"||a===e.memoizedProps&&m===e.memoizedState||(t.flags|=1024),t.memoizedProps=r,t.memoizedState=M),l.props=r,l.state=M,l.context=u,r=p):(typeof l.componentDidUpdate!="function"||a===e.memoizedProps&&m===e.memoizedState||(t.flags|=4),typeof l.getSnapshotBeforeUpdate!="function"||a===e.memoizedProps&&m===e.memoizedState||(t.flags|=1024),r=!1)}return Ia(e,t,n,r,i,o)}function Ia(e,t,n,r,o,i){Ep(e,t);var l=(t.flags&128)!==0;if(!r&&!l)return o&&Lc(t,n,!1),zt(e,t,i);r=t.stateNode,S0.current=t;var a=l&&typeof n.getDerivedStateFromError!="function"?null:r.render();return t.flags|=1,e!==null&&l?(t.child=tr(t,e.child,null,i),t.child=tr(t,null,a,i)):Pe(e,t,a,i),t.memoizedState=r.state,o&&Lc(t,n,!0),t.child}function Cp(e){var t=e.stateNode;t.pendingContext?kc(e,t.pendingContext,t.pendingContext!==t.context):t.context&&kc(e,t.context,!1),gs(e,t.containerInfo)}function jc(e,t,n,r,o){return er(),cs(o),t.flags|=256,Pe(e,t,n,r),t.child}var Oa={dehydrated:null,treeContext:null,retryLane:0};function Da(e){return{baseLanes:e,cachePool:null,transitions:null}}function Mp(e,t,n){var r=t.pendingProps,o=te.current,i=!1,l=(t.flags&128)!==0,a;if((a=l)||(a=e!==null&&e.memoizedState===null?!1:(o&2)!==0),a?(i=!0,t.flags&=-129):(e===null||e.memoizedState!==null)&&(o|=1),G(te,o&1),e===null)return ba(t),e=t.memoizedState,e!==null&&(e=e.dehydrated,e!==null)?(t.mode&1?e.data==="$!"?t.lanes=8:t.lanes=1073741824:t.lanes=1,null):(l=r.children,e=r.fallback,i?(r=t.mode,i=t.child,l={mode:"hidden",children:l},!(r&1)&&i!==null?(i.childLanes=0,i.pendingProps=l):i=Fi(l,r,0,null),e=mn(e,r,n,null),i.return=t,e.return=t,i.sibling=e,t.child=i,t.child.memoizedState=Da(n),t.memoizedState=Oa,e):Es(t,l));if(o=e.memoizedState,o!==null&&(a=o.dehydrated,a!==null))return E0(e,t,l,r,a,o,n);if(i){i=r.fallback,l=t.mode,o=e.child,a=o.sibling;var u={mode:"hidden",children:r.children};return!(l&1)&&t.child!==o?(r=t.child,r.childLanes=0,r.pendingProps=u,t.deletions=null):(r=Jt(o,u),r.subtreeFlags=o.subtreeFlags&14680064),a!==null?i=Jt(a,i):(i=mn(i,l,n,null),i.flags|=2),i.return=t,r.return=t,r.sibling=i,t.child=r,r=i,i=t.child,l=e.child.memoizedState,l=l===null?Da(n):{baseLanes:l.baseLanes|n,cachePool:null,transitions:l.transitions},i.memoizedState=l,i.childLanes=e.childLanes&~n,t.memoizedState=Oa,r}return i=e.child,e=i.sibling,r=Jt(i,{mode:"visible",children:r.children}),!(t.mode&1)&&(r.lanes=n),r.return=t,r.sibling=null,e!==null&&(n=t.deletions,n===null?(t.deletions=[e],t.flags|=16):n.push(e)),t.child=r,t.memoizedState=null,r}function Es(e,t){return t=Fi({mode:"visible",children:t},e.mode,0,null),t.return=e,e.child=t}function Wo(e,t,n,r){return r!==null&&cs(r),tr(t,e.child,null,n),e=Es(t,t.pendingProps.children),e.flags|=2,t.memoizedState=null,e}function E0(e,t,n,r,o,i,l){if(n)return t.flags&256?(t.flags&=-257,r=Gl(Error(k(422))),Wo(e,t,l,r)):t.memoizedState!==null?(t.child=e.child,t.flags|=128,null):(i=r.fallback,o=t.mode,r=Fi({mode:"visible",children:r.children},o,0,null),i=mn(i,o,l,null),i.flags|=2,r.return=t,i.return=t,r.sibling=i,t.child=r,t.mode&1&&tr(t,e.child,null,l),t.child.memoizedState=Da(l),t.memoizedState=Oa,i);if(!(t.mode&1))return Wo(e,t,l,null);if(o.data==="$!"){if(r=o.nextSibling&&o.nextSibling.dataset,r)var a=r.dgst;return r=a,i=Error(k(419)),r=Gl(i,r,void 0),Wo(e,t,l,r)}if(a=(l&e.childLanes)!==0,Oe||a){if(r=he,r!==null){switch(l&-l){case 4:o=2;break;case 16:o=8;break;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:o=32;break;case 536870912:o=268435456;break;default:o=0}o=o&(r.suspendedLanes|l)?0:o,o!==0&&o!==i.retryLane&&(i.retryLane=o,bt(e,o),st(r,e,o,-1))}return Ps(),r=Gl(Error(k(421))),Wo(e,t,l,r)}return o.data==="$?"?(t.flags|=128,t.child=e.child,t=Q0.bind(null,e),o._reactRetry=t,null):(e=i.treeContext,Ue=Yt(o.nextSibling),Be=t,ee=!0,lt=null,e!==null&&(Ge[Xe++]=St,Ge[Xe++]=Et,Ge[Xe++]=vn,St=e.id,Et=e.overflow,vn=t),t=Es(t,r.children),t.flags|=4096,t)}function Ac(e,t,n){e.lanes|=t;var r=e.alternate;r!==null&&(r.lanes|=t),za(e.return,t,n)}function Xl(e,t,n,r,o){var i=e.memoizedState;i===null?e.memoizedState={isBackwards:t,rendering:null,renderingStartTime:0,last:r,tail:n,tailMode:o}:(i.isBackwards=t,i.rendering=null,i.renderingStartTime=0,i.last=r,i.tail=n,i.tailMode=o)}function _p(e,t,n){var r=t.pendingProps,o=r.revealOrder,i=r.tail;if(Pe(e,t,r.children,n),r=te.current,r&2)r=r&1|2,t.flags|=128;else{if(e!==null&&e.flags&128)e:for(e=t.child;e!==null;){if(e.tag===13)e.memoizedState!==null&&Ac(e,n,t);else if(e.tag===19)Ac(e,n,t);else if(e.child!==null){e.child.return=e,e=e.child;continue}if(e===t)break e;for(;e.sibling===null;){if(e.return===null||e.return===t)break e;e=e.return}e.sibling.return=e.return,e=e.sibling}r&=1}if(G(te,r),!(t.mode&1))t.memoizedState=null;else switch(o){case"forwards":for(n=t.child,o=null;n!==null;)e=n.alternate,e!==null&&Li(e)===null&&(o=n),n=n.sibling;n=o,n===null?(o=t.child,t.child=null):(o=n.sibling,n.sibling=null),Xl(t,!1,o,n,i);break;case"backwards":for(n=null,o=t.child,t.child=null;o!==null;){if(e=o.alternate,e!==null&&Li(e)===null){t.child=o;break}e=o.sibling,o.sibling=n,n=o,o=e}Xl(t,!0,n,null,i);break;case"together":Xl(t,!1,null,null,void 0);break;default:t.memoizedState=null}return t.child}function ni(e,t){!(t.mode&1)&&e!==null&&(e.alternate=null,t.alternate=null,t.flags|=2)}function zt(e,t,n){if(e!==null&&(t.dependencies=e.dependencies),xn|=t.lanes,!(n&t.childLanes))return null;if(e!==null&&t.child!==e.child)throw Error(k(153));if(t.child!==null){for(e=t.child,n=Jt(e,e.pendingProps),t.child=n,n.return=t;e.sibling!==null;)e=e.sibling,n=n.sibling=Jt(e,e.pendingProps),n.return=t;n.sibling=null}return t.child}function C0(e,t,n){switch(t.tag){case 3:Cp(t),er();break;case 5:Jd(t);break;case 1:Qe(t.type)&&gi(t);break;case 4:gs(t,t.stateNode.containerInfo);break;case 10:var r=t.type._context,o=t.memoizedProps.value;G(xi,r._currentValue),r._currentValue=o;break;case 13:if(r=t.memoizedState,r!==null)return r.dehydrated!==null?(G(te,te.current&1),t.flags|=128,null):n&t.child.childLanes?Mp(e,t,n):(G(te,te.current&1),e=zt(e,t,n),e!==null?e.sibling:null);G(te,te.current&1);break;case 19:if(r=(n&t.childLanes)!==0,e.flags&128){if(r)return _p(e,t,n);t.flags|=128}if(o=t.memoizedState,o!==null&&(o.rendering=null,o.tail=null,o.lastEffect=null),G(te,te.current),r)break;return null;case 22:case 23:return t.lanes=0,Sp(e,t,n)}return zt(e,t,n)}var bp,Qa,zp,Pp;bp=function(e,t){for(var n=t.child;n!==null;){if(n.tag===5||n.tag===6)e.appendChild(n.stateNode);else if(n.tag!==4&&n.child!==null){n.child.return=n,n=n.child;continue}if(n===t)break;for(;n.sibling===null;){if(n.return===null||n.return===t)return;n=n.return}n.sibling.return=n.return,n=n.sibling}};Qa=function(){};zp=function(e,t,n,r){var o=e.memoizedProps;if(o!==r){e=t.stateNode,fn(mt.current);var i=null;switch(n){case"input":o=ia(e,o),r=ia(e,r),i=[];break;case"select":o=re({},o,{value:void 0}),r=re({},r,{value:void 0}),i=[];break;case"textarea":o=sa(e,o),r=sa(e,r),i=[];break;default:typeof o.onClick!="function"&&typeof r.onClick=="function"&&(e.onclick=hi)}ca(n,r);var l;n=null;for(p in o)if(!r.hasOwnProperty(p)&&o.hasOwnProperty(p)&&o[p]!=null)if(p==="style"){var a=o[p];for(l in a)a.hasOwnProperty(l)&&(n||(n={}),n[l]="")}else p!=="dangerouslySetInnerHTML"&&p!=="children"&&p!=="suppressContentEditableWarning"&&p!=="suppressHydrationWarning"&&p!=="autoFocus"&&(Hr.hasOwnProperty(p)?i||(i=[]):(i=i||[]).push(p,null));for(p in r){var u=r[p];if(a=o!=null?o[p]:void 0,r.hasOwnProperty(p)&&u!==a&&(u!=null||a!=null))if(p==="style")if(a){for(l in a)!a.hasOwnProperty(l)||u&&u.hasOwnProperty(l)||(n||(n={}),n[l]="");for(l in u)u.hasOwnProperty(l)&&a[l]!==u[l]&&(n||(n={}),n[l]=u[l])}else n||(i||(i=[]),i.push(p,n)),n=u;else p==="dangerouslySetInnerHTML"?(u=u?u.__html:void 0,a=a?a.__html:void 0,u!=null&&a!==u&&(i=i||[]).push(p,u)):p==="children"?typeof u!="string"&&typeof u!="number"||(i=i||[]).push(p,""+u):p!=="suppressContentEditableWarning"&&p!=="suppressHydrationWarning"&&(Hr.hasOwnProperty(p)?(u!=null&&p==="onScroll"&&q("scroll",e),i||a===u||(i=[])):(i=i||[]).push(p,u))}n&&(i=i||[]).push("style",n);var p=i;(t.updateQueue=p)&&(t.flags|=4)}};Pp=function(e,t,n,r){n!==r&&(t.flags|=4)};function br(e,t){if(!ee)switch(e.tailMode){case"hidden":t=e.tail;for(var n=null;t!==null;)t.alternate!==null&&(n=t),t=t.sibling;n===null?e.tail=null:n.sibling=null;break;case"collapsed":n=e.tail;for(var r=null;n!==null;)n.alternate!==null&&(r=n),n=n.sibling;r===null?t||e.tail===null?e.tail=null:e.tail.sibling=null:r.sibling=null}}function Se(e){var t=e.alternate!==null&&e.alternate.child===e.child,n=0,r=0;if(t)for(var o=e.child;o!==null;)n|=o.lanes|o.childLanes,r|=o.subtreeFlags&14680064,r|=o.flags&14680064,o.return=e,o=o.sibling;else for(o=e.child;o!==null;)n|=o.lanes|o.childLanes,r|=o.subtreeFlags,r|=o.flags,o.return=e,o=o.sibling;return e.subtreeFlags|=r,e.childLanes=n,t}function M0(e,t,n){var r=t.pendingProps;switch(us(t),t.tag){case 2:case 16:case 15:case 0:case 11:case 7:case 8:case 12:case 9:case 14:return Se(t),null;case 1:return Qe(t.type)&&mi(),Se(t),null;case 3:return r=t.stateNode,nr(),J(De),J(Ce),ys(),r.pendingContext&&(r.context=r.pendingContext,r.pendingContext=null),(e===null||e.child===null)&&(Zo(t)?t.flags|=4:e===null||e.memoizedState.isDehydrated&&!(t.flags&256)||(t.flags|=1024,lt!==null&&(Za(lt),lt=null))),Qa(e,t),Se(t),null;case 5:vs(t);var o=fn(no.current);if(n=t.type,e!==null&&t.stateNode!=null)zp(e,t,n,r,o),e.ref!==t.ref&&(t.flags|=512,t.flags|=2097152);else{if(!r){if(t.stateNode===null)throw Error(k(166));return Se(t),null}if(e=fn(mt.current),Zo(t)){r=t.stateNode,n=t.type;var i=t.memoizedProps;switch(r[ft]=t,r[eo]=i,e=(t.mode&1)!==0,n){case"dialog":q("cancel",r),q("close",r);break;case"iframe":case"object":case"embed":q("load",r);break;case"video":case"audio":for(o=0;o<Ir.length;o++)q(Ir[o],r);break;case"source":q("error",r);break;case"img":case"image":case"link":q("error",r),q("load",r);break;case"details":q("toggle",r);break;case"input":Wu(r,i),q("invalid",r);break;case"select":r._wrapperState={wasMultiple:!!i.multiple},q("invalid",r);break;case"textarea":Yu(r,i),q("invalid",r)}ca(n,i),o=null;for(var l in i)if(i.hasOwnProperty(l)){var a=i[l];l==="children"?typeof a=="string"?r.textContent!==a&&(i.suppressHydrationWarning!==!0&&Ho(r.textContent,a,e),o=["children",a]):typeof a=="number"&&r.textContent!==""+a&&(i.suppressHydrationWarning!==!0&&Ho(r.textContent,a,e),o=["children",""+a]):Hr.hasOwnProperty(l)&&a!=null&&l==="onScroll"&&q("scroll",r)}switch(n){case"input":To(r),Ku(r,i,!0);break;case"textarea":To(r),Gu(r);break;case"select":case"option":break;default:typeof i.onClick=="function"&&(r.onclick=hi)}r=o,t.updateQueue=r,r!==null&&(t.flags|=4)}else{l=o.nodeType===9?o:o.ownerDocument,e==="http://www.w3.org/1999/xhtml"&&(e=od(n)),e==="http://www.w3.org/1999/xhtml"?n==="script"?(e=l.createElement("div"),e.innerHTML="<script><\/script>",e=e.removeChild(e.firstChild)):typeof r.is=="string"?e=l.createElement(n,{is:r.is}):(e=l.createElement(n),n==="select"&&(l=e,r.multiple?l.multiple=!0:r.size&&(l.size=r.size))):e=l.createElementNS(e,n),e[ft]=t,e[eo]=r,bp(e,t,!1,!1),t.stateNode=e;e:{switch(l=da(n,r),n){case"dialog":q("cancel",e),q("close",e),o=r;break;case"iframe":case"object":case"embed":q("load",e),o=r;break;case"video":case"audio":for(o=0;o<Ir.length;o++)q(Ir[o],e);o=r;break;case"source":q("error",e),o=r;break;case"img":case"image":case"link":q("error",e),q("load",e),o=r;break;case"details":q("toggle",e),o=r;break;case"input":Wu(e,r),o=ia(e,r),q("invalid",e);break;case"option":o=r;break;case"select":e._wrapperState={wasMultiple:!!r.multiple},o=re({},r,{value:void 0}),q("invalid",e);break;case"textarea":Yu(e,r),o=sa(e,r),q("invalid",e);break;default:o=r}ca(n,o),a=o;for(i in a)if(a.hasOwnProperty(i)){var u=a[i];i==="style"?ad(e,u):i==="dangerouslySetInnerHTML"?(u=u?u.__html:void 0,u!=null&&id(e,u)):i==="children"?typeof u=="string"?(n!=="textarea"||u!=="")&&Zr(e,u):typeof u=="number"&&Zr(e,""+u):i!=="suppressContentEditableWarning"&&i!=="suppressHydrationWarning"&&i!=="autoFocus"&&(Hr.hasOwnProperty(i)?u!=null&&i==="onScroll"&&q("scroll",e):u!=null&&Ka(e,i,u,l))}switch(n){case"input":To(e),Ku(e,r,!1);break;case"textarea":To(e),Gu(e);break;case"option":r.value!=null&&e.setAttribute("value",""+en(r.value));break;case"select":e.multiple=!!r.multiple,i=r.value,i!=null?$n(e,!!r.multiple,i,!1):r.defaultValue!=null&&$n(e,!!r.multiple,r.defaultValue,!0);break;default:typeof o.onClick=="function"&&(e.onclick=hi)}switch(n){case"button":case"input":case"select":case"textarea":r=!!r.autoFocus;break e;case"img":r=!0;break e;default:r=!1}}r&&(t.flags|=4)}t.ref!==null&&(t.flags|=512,t.flags|=2097152)}return Se(t),null;case 6:if(e&&t.stateNode!=null)Pp(e,t,e.memoizedProps,r);else{if(typeof r!="string"&&t.stateNode===null)throw Error(k(166));if(n=fn(no.current),fn(mt.current),Zo(t)){if(r=t.stateNode,n=t.memoizedProps,r[ft]=t,(i=r.nodeValue!==n)&&(e=Be,e!==null))switch(e.tag){case 3:Ho(r.nodeValue,n,(e.mode&1)!==0);break;case 5:e.memoizedProps.suppressHydrationWarning!==!0&&Ho(r.nodeValue,n,(e.mode&1)!==0)}i&&(t.flags|=4)}else r=(n.nodeType===9?n:n.ownerDocument).createTextNode(r),r[ft]=t,t.stateNode=r}return Se(t),null;case 13:if(J(te),r=t.memoizedState,e===null||e.memoizedState!==null&&e.memoizedState.dehydrated!==null){if(ee&&Ue!==null&&t.mode&1&&!(t.flags&128))Kd(),er(),t.flags|=98560,i=!1;else if(i=Zo(t),r!==null&&r.dehydrated!==null){if(e===null){if(!i)throw Error(k(318));if(i=t.memoizedState,i=i!==null?i.dehydrated:null,!i)throw Error(k(317));i[ft]=t}else er(),!(t.flags&128)&&(t.memoizedState=null),t.flags|=4;Se(t),i=!1}else lt!==null&&(Za(lt),lt=null),i=!0;if(!i)return t.flags&65536?t:null}return t.flags&128?(t.lanes=n,t):(r=r!==null,r!==(e!==null&&e.memoizedState!==null)&&r&&(t.child.flags|=8192,t.mode&1&&(e===null||te.current&1?ce===0&&(ce=3):Ps())),t.updateQueue!==null&&(t.flags|=4),Se(t),null);case 4:return nr(),Qa(e,t),e===null&&qr(t.stateNode.containerInfo),Se(t),null;case 10:return fs(t.type._context),Se(t),null;case 17:return Qe(t.type)&&mi(),Se(t),null;case 19:if(J(te),i=t.memoizedState,i===null)return Se(t),null;if(r=(t.flags&128)!==0,l=i.rendering,l===null)if(r)br(i,!1);else{if(ce!==0||e!==null&&e.flags&128)for(e=t.child;e!==null;){if(l=Li(e),l!==null){for(t.flags|=128,br(i,!1),r=l.updateQueue,r!==null&&(t.updateQueue=r,t.flags|=4),t.subtreeFlags=0,r=n,n=t.child;n!==null;)i=n,e=r,i.flags&=14680066,l=i.alternate,l===null?(i.childLanes=0,i.lanes=e,i.child=null,i.subtreeFlags=0,i.memoizedProps=null,i.memoizedState=null,i.updateQueue=null,i.dependencies=null,i.stateNode=null):(i.childLanes=l.childLanes,i.lanes=l.lanes,i.child=l.child,i.subtreeFlags=0,i.deletions=null,i.memoizedProps=l.memoizedProps,i.memoizedState=l.memoizedState,i.updateQueue=l.updateQueue,i.type=l.type,e=l.dependencies,i.dependencies=e===null?null:{lanes:e.lanes,firstContext:e.firstContext}),n=n.sibling;return G(te,te.current&1|2),t.child}e=e.sibling}i.tail!==null&&le()>or&&(t.flags|=128,r=!0,br(i,!1),t.lanes=4194304)}else{if(!r)if(e=Li(l),e!==null){if(t.flags|=128,r=!0,n=e.updateQueue,n!==null&&(t.updateQueue=n,t.flags|=4),br(i,!0),i.tail===null&&i.tailMode==="hidden"&&!l.alternate&&!ee)return Se(t),null}else 2*le()-i.renderingStartTime>or&&n!==1073741824&&(t.flags|=128,r=!0,br(i,!1),t.lanes=4194304);i.isBackwards?(l.sibling=t.child,t.child=l):(n=i.last,n!==null?n.sibling=l:t.child=l,i.last=l)}return i.tail!==null?(t=i.tail,i.rendering=t,i.tail=t.sibling,i.renderingStartTime=le(),t.sibling=null,n=te.current,G(te,r?n&1|2:n&1),t):(Se(t),null);case 22:case 23:return zs(),r=t.memoizedState!==null,e!==null&&e.memoizedState!==null!==r&&(t.flags|=8192),r&&t.mode&1?Fe&1073741824&&(Se(t),t.subtreeFlags&6&&(t.flags|=8192)):Se(t),null;case 24:return null;case 25:return null}throw Error(k(156,t.tag))}function _0(e,t){switch(us(t),t.tag){case 1:return Qe(t.type)&&mi(),e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 3:return nr(),J(De),J(Ce),ys(),e=t.flags,e&65536&&!(e&128)?(t.flags=e&-65537|128,t):null;case 5:return vs(t),null;case 13:if(J(te),e=t.memoizedState,e!==null&&e.dehydrated!==null){if(t.alternate===null)throw Error(k(340));er()}return e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 19:return J(te),null;case 4:return nr(),null;case 10:return fs(t.type._context),null;case 22:case 23:return zs(),null;case 24:return null;default:return null}}var Ko=!1,Ee=!1,b0=typeof WeakSet=="function"?WeakSet:Set,P=null;function Hn(e,t){var n=e.ref;if(n!==null)if(typeof n=="function")try{n(null)}catch(r){ie(e,t,r)}else n.current=null}function ja(e,t,n){try{n()}catch(r){ie(e,t,r)}}var Fc=!1;function z0(e,t){if(ka=di,e=Od(),as(e)){if("selectionStart"in e)var n={start:e.selectionStart,end:e.selectionEnd};else e:{n=(n=e.ownerDocument)&&n.defaultView||window;var r=n.getSelection&&n.getSelection();if(r&&r.rangeCount!==0){n=r.anchorNode;var o=r.anchorOffset,i=r.focusNode;r=r.focusOffset;try{n.nodeType,i.nodeType}catch{n=null;break e}var l=0,a=-1,u=-1,p=0,v=0,g=e,m=null;t:for(;;){for(var C;g!==n||o!==0&&g.nodeType!==3||(a=l+o),g!==i||r!==0&&g.nodeType!==3||(u=l+r),g.nodeType===3&&(l+=g.nodeValue.length),(C=g.firstChild)!==null;)m=g,g=C;for(;;){if(g===e)break t;if(m===n&&++p===o&&(a=l),m===i&&++v===r&&(u=l),(C=g.nextSibling)!==null)break;g=m,m=g.parentNode}g=C}n=a===-1||u===-1?null:{start:a,end:u}}else n=null}n=n||{start:0,end:0}}else n=null;for(La={focusedElem:e,selectionRange:n},di=!1,P=t;P!==null;)if(t=P,e=t.child,(t.subtreeFlags&1028)!==0&&e!==null)e.return=t,P=e;else for(;P!==null;){t=P;try{var M=t.alternate;if(t.flags&1024)switch(t.tag){case 0:case 11:case 15:break;case 1:if(M!==null){var z=M.memoizedProps,Z=M.memoizedState,f=t.stateNode,c=f.getSnapshotBeforeUpdate(t.elementType===t.type?z:ot(t.type,z),Z);f.__reactInternalSnapshotBeforeUpdate=c}break;case 3:var h=t.stateNode.containerInfo;h.nodeType===1?h.textContent="":h.nodeType===9&&h.documentElement&&h.removeChild(h.documentElement);break;case 5:case 6:case 4:case 17:break;default:throw Error(k(163))}}catch(x){ie(t,t.return,x)}if(e=t.sibling,e!==null){e.return=t.return,P=e;break}P=t.return}return M=Fc,Fc=!1,M}function Ur(e,t,n){var r=t.updateQueue;if(r=r!==null?r.lastEffect:null,r!==null){var o=r=r.next;do{if((o.tag&e)===e){var i=o.destroy;o.destroy=void 0,i!==void 0&&ja(t,n,i)}o=o.next}while(o!==r)}}function ji(e,t){if(t=t.updateQueue,t=t!==null?t.lastEffect:null,t!==null){var n=t=t.next;do{if((n.tag&e)===e){var r=n.create;n.destroy=r()}n=n.next}while(n!==t)}}function Aa(e){var t=e.ref;if(t!==null){var n=e.stateNode;switch(e.tag){case 5:e=n;break;default:e=n}typeof t=="function"?t(e):t.current=e}}function Np(e){var t=e.alternate;t!==null&&(e.alternate=null,Np(t)),e.child=null,e.deletions=null,e.sibling=null,e.tag===5&&(t=e.stateNode,t!==null&&(delete t[ft],delete t[eo],delete t[Ca],delete t[d0],delete t[p0])),e.stateNode=null,e.return=null,e.dependencies=null,e.memoizedProps=null,e.memoizedState=null,e.pendingProps=null,e.stateNode=null,e.updateQueue=null}function Tp(e){return e.tag===5||e.tag===3||e.tag===4}function Uc(e){e:for(;;){for(;e.sibling===null;){if(e.return===null||Tp(e.return))return null;e=e.return}for(e.sibling.return=e.return,e=e.sibling;e.tag!==5&&e.tag!==6&&e.tag!==18;){if(e.flags&2||e.child===null||e.tag===4)continue e;e.child.return=e,e=e.child}if(!(e.flags&2))return e.stateNode}}function Fa(e,t,n){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?n.nodeType===8?n.parentNode.insertBefore(e,t):n.insertBefore(e,t):(n.nodeType===8?(t=n.parentNode,t.insertBefore(e,n)):(t=n,t.appendChild(e)),n=n._reactRootContainer,n!=null||t.onclick!==null||(t.onclick=hi));else if(r!==4&&(e=e.child,e!==null))for(Fa(e,t,n),e=e.sibling;e!==null;)Fa(e,t,n),e=e.sibling}function Ua(e,t,n){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?n.insertBefore(e,t):n.appendChild(e);else if(r!==4&&(e=e.child,e!==null))for(Ua(e,t,n),e=e.sibling;e!==null;)Ua(e,t,n),e=e.sibling}var ve=null,it=!1;function At(e,t,n){for(n=n.child;n!==null;)Rp(e,t,n),n=n.sibling}function Rp(e,t,n){if(ht&&typeof ht.onCommitFiberUnmount=="function")try{ht.onCommitFiberUnmount(Pi,n)}catch{}switch(n.tag){case 5:Ee||Hn(n,t);case 6:var r=ve,o=it;ve=null,At(e,t,n),ve=r,it=o,ve!==null&&(it?(e=ve,n=n.stateNode,e.nodeType===8?e.parentNode.removeChild(n):e.removeChild(n)):ve.removeChild(n.stateNode));break;case 18:ve!==null&&(it?(e=ve,n=n.stateNode,e.nodeType===8?Hl(e.parentNode,n):e.nodeType===1&&Hl(e,n),Yr(e)):Hl(ve,n.stateNode));break;case 4:r=ve,o=it,ve=n.stateNode.containerInfo,it=!0,At(e,t,n),ve=r,it=o;break;case 0:case 11:case 14:case 15:if(!Ee&&(r=n.updateQueue,r!==null&&(r=r.lastEffect,r!==null))){o=r=r.next;do{var i=o,l=i.destroy;i=i.tag,l!==void 0&&(i&2||i&4)&&ja(n,t,l),o=o.next}while(o!==r)}At(e,t,n);break;case 1:if(!Ee&&(Hn(n,t),r=n.stateNode,typeof r.componentWillUnmount=="function"))try{r.props=n.memoizedProps,r.state=n.memoizedState,r.componentWillUnmount()}catch(a){ie(n,t,a)}At(e,t,n);break;case 21:At(e,t,n);break;case 22:n.mode&1?(Ee=(r=Ee)||n.memoizedState!==null,At(e,t,n),Ee=r):At(e,t,n);break;default:At(e,t,n)}}function Bc(e){var t=e.updateQueue;if(t!==null){e.updateQueue=null;var n=e.stateNode;n===null&&(n=e.stateNode=new b0),t.forEach(function(r){var o=j0.bind(null,e,r);n.has(r)||(n.add(r),r.then(o,o))})}}function rt(e,t){var n=t.deletions;if(n!==null)for(var r=0;r<n.length;r++){var o=n[r];try{var i=e,l=t,a=l;e:for(;a!==null;){switch(a.tag){case 5:ve=a.stateNode,it=!1;break e;case 3:ve=a.stateNode.containerInfo,it=!0;break e;case 4:ve=a.stateNode.containerInfo,it=!0;break e}a=a.return}if(ve===null)throw Error(k(160));Rp(i,l,o),ve=null,it=!1;var u=o.alternate;u!==null&&(u.return=null),o.return=null}catch(p){ie(o,t,p)}}if(t.subtreeFlags&12854)for(t=t.child;t!==null;)Ip(t,e),t=t.sibling}function Ip(e,t){var n=e.alternate,r=e.flags;switch(e.tag){case 0:case 11:case 14:case 15:if(rt(t,e),dt(e),r&4){try{Ur(3,e,e.return),ji(3,e)}catch(z){ie(e,e.return,z)}try{Ur(5,e,e.return)}catch(z){ie(e,e.return,z)}}break;case 1:rt(t,e),dt(e),r&512&&n!==null&&Hn(n,n.return);break;case 5:if(rt(t,e),dt(e),r&512&&n!==null&&Hn(n,n.return),e.flags&32){var o=e.stateNode;try{Zr(o,"")}catch(z){ie(e,e.return,z)}}if(r&4&&(o=e.stateNode,o!=null)){var i=e.memoizedProps,l=n!==null?n.memoizedProps:i,a=e.type,u=e.updateQueue;if(e.updateQueue=null,u!==null)try{a==="input"&&i.type==="radio"&&i.name!=null&&nd(o,i),da(a,l);var p=da(a,i);for(l=0;l<u.length;l+=2){var v=u[l],g=u[l+1];v==="style"?ad(o,g):v==="dangerouslySetInnerHTML"?id(o,g):v==="children"?Zr(o,g):Ka(o,v,g,p)}switch(a){case"input":la(o,i);break;case"textarea":rd(o,i);break;case"select":var m=o._wrapperState.wasMultiple;o._wrapperState.wasMultiple=!!i.multiple;var C=i.value;C!=null?$n(o,!!i.multiple,C,!1):m!==!!i.multiple&&(i.defaultValue!=null?$n(o,!!i.multiple,i.defaultValue,!0):$n(o,!!i.multiple,i.multiple?[]:"",!1))}o[eo]=i}catch(z){ie(e,e.return,z)}}break;case 6:if(rt(t,e),dt(e),r&4){if(e.stateNode===null)throw Error(k(162));o=e.stateNode,i=e.memoizedProps;try{o.nodeValue=i}catch(z){ie(e,e.return,z)}}break;case 3:if(rt(t,e),dt(e),r&4&&n!==null&&n.memoizedState.isDehydrated)try{Yr(t.containerInfo)}catch(z){ie(e,e.return,z)}break;case 4:rt(t,e),dt(e);break;case 13:rt(t,e),dt(e),o=e.child,o.flags&8192&&(i=o.memoizedState!==null,o.stateNode.isHidden=i,!i||o.alternate!==null&&o.alternate.memoizedState!==null||(_s=le())),r&4&&Bc(e);break;case 22:if(v=n!==null&&n.memoizedState!==null,e.mode&1?(Ee=(p=Ee)||v,rt(t,e),Ee=p):rt(t,e),dt(e),r&8192){if(p=e.memoizedState!==null,(e.stateNode.isHidden=p)&&!v&&e.mode&1)for(P=e,v=e.child;v!==null;){for(g=P=v;P!==null;){switch(m=P,C=m.child,m.tag){case 0:case 11:case 14:case 15:Ur(4,m,m.return);break;case 1:Hn(m,m.return);var M=m.stateNode;if(typeof M.componentWillUnmount=="function"){r=m,n=m.return;try{t=r,M.props=t.memoizedProps,M.state=t.memoizedState,M.componentWillUnmount()}catch(z){ie(r,n,z)}}break;case 5:Hn(m,m.return);break;case 22:if(m.memoizedState!==null){Hc(g);continue}}C!==null?(C.return=m,P=C):Hc(g)}v=v.sibling}e:for(v=null,g=e;;){if(g.tag===5){if(v===null){v=g;try{o=g.stateNode,p?(i=o.style,typeof i.setProperty=="function"?i.setProperty("display","none","important"):i.display="none"):(a=g.stateNode,u=g.memoizedProps.style,l=u!=null&&u.hasOwnProperty("display")?u.display:null,a.style.display=ld("display",l))}catch(z){ie(e,e.return,z)}}}else if(g.tag===6){if(v===null)try{g.stateNode.nodeValue=p?"":g.memoizedProps}catch(z){ie(e,e.return,z)}}else if((g.tag!==22&&g.tag!==23||g.memoizedState===null||g===e)&&g.child!==null){g.child.return=g,g=g.child;continue}if(g===e)break e;for(;g.sibling===null;){if(g.return===null||g.return===e)break e;v===g&&(v=null),g=g.return}v===g&&(v=null),g.sibling.return=g.return,g=g.sibling}}break;case 19:rt(t,e),dt(e),r&4&&Bc(e);break;case 21:break;default:rt(t,e),dt(e)}}function dt(e){var t=e.flags;if(t&2){try{e:{for(var n=e.return;n!==null;){if(Tp(n)){var r=n;break e}n=n.return}throw Error(k(160))}switch(r.tag){case 5:var o=r.stateNode;r.flags&32&&(Zr(o,""),r.flags&=-33);var i=Uc(e);Ua(e,i,o);break;case 3:case 4:var l=r.stateNode.containerInfo,a=Uc(e);Fa(e,a,l);break;default:throw Error(k(161))}}catch(u){ie(e,e.return,u)}e.flags&=-3}t&4096&&(e.flags&=-4097)}function P0(e,t,n){P=e,Op(e,t,n)}function Op(e,t,n){for(var r=(e.mode&1)!==0;P!==null;){var o=P,i=o.child;if(o.tag===22&&r){var l=o.memoizedState!==null||Ko;if(!l){var a=o.alternate,u=a!==null&&a.memoizedState!==null||Ee;a=Ko;var p=Ee;if(Ko=l,(Ee=u)&&!p)for(P=o;P!==null;)l=P,u=l.child,l.tag===22&&l.memoizedState!==null?Zc(o):u!==null?(u.return=l,P=u):Zc(o);for(;i!==null;)P=i,Op(i,t,n),i=i.sibling;P=o,Ko=a,Ee=p}Vc(e,t,n)}else o.subtreeFlags&8772&&i!==null?(i.return=o,P=i):Vc(e,t,n)}}function Vc(e){for(;P!==null;){var t=P;if(t.flags&8772){var n=t.alternate;try{if(t.flags&8772)switch(t.tag){case 0:case 11:case 15:Ee||ji(5,t);break;case 1:var r=t.stateNode;if(t.flags&4&&!Ee)if(n===null)r.componentDidMount();else{var o=t.elementType===t.type?n.memoizedProps:ot(t.type,n.memoizedProps);r.componentDidUpdate(o,n.memoizedState,r.__reactInternalSnapshotBeforeUpdate)}var i=t.updateQueue;i!==null&&_c(t,i,r);break;case 3:var l=t.updateQueue;if(l!==null){if(n=null,t.child!==null)switch(t.child.tag){case 5:n=t.child.stateNode;break;case 1:n=t.child.stateNode}_c(t,l,n)}break;case 5:var a=t.stateNode;if(n===null&&t.flags&4){n=a;var u=t.memoizedProps;switch(t.type){case"button":case"input":case"select":case"textarea":u.autoFocus&&n.focus();break;case"img":u.src&&(n.src=u.src)}}break;case 6:break;case 4:break;case 12:break;case 13:if(t.memoizedState===null){var p=t.alternate;if(p!==null){var v=p.memoizedState;if(v!==null){var g=v.dehydrated;g!==null&&Yr(g)}}}break;case 19:case 17:case 21:case 22:case 23:case 25:break;default:throw Error(k(163))}Ee||t.flags&512&&Aa(t)}catch(m){ie(t,t.return,m)}}if(t===e){P=null;break}if(n=t.sibling,n!==null){n.return=t.return,P=n;break}P=t.return}}function Hc(e){for(;P!==null;){var t=P;if(t===e){P=null;break}var n=t.sibling;if(n!==null){n.return=t.return,P=n;break}P=t.return}}function Zc(e){for(;P!==null;){var t=P;try{switch(t.tag){case 0:case 11:case 15:var n=t.return;try{ji(4,t)}catch(u){ie(t,n,u)}break;case 1:var r=t.stateNode;if(typeof r.componentDidMount=="function"){var o=t.return;try{r.componentDidMount()}catch(u){ie(t,o,u)}}var i=t.return;try{Aa(t)}catch(u){ie(t,i,u)}break;case 5:var l=t.return;try{Aa(t)}catch(u){ie(t,l,u)}}}catch(u){ie(t,t.return,u)}if(t===e){P=null;break}var a=t.sibling;if(a!==null){a.return=t.return,P=a;break}P=t.return}}var N0=Math.ceil,Ci=Pt.ReactCurrentDispatcher,Cs=Pt.ReactCurrentOwner,Je=Pt.ReactCurrentBatchConfig,H=0,he=null,se=null,ye=0,Fe=0,Zn=rn(0),ce=0,lo=null,xn=0,Ai=0,Ms=0,Br=null,Ie=null,_s=0,or=1/0,kt=null,Mi=!1,Ba=null,Xt=null,Yo=!1,Zt=null,_i=0,Vr=0,Va=null,ri=-1,oi=0;function Ne(){return H&6?le():ri!==-1?ri:ri=le()}function qt(e){return e.mode&1?H&2&&ye!==0?ye&-ye:h0.transition!==null?(oi===0&&(oi=xd()),oi):(e=$,e!==0||(e=window.event,e=e===void 0?16:Md(e.type)),e):1}function st(e,t,n,r){if(50<Vr)throw Vr=0,Va=null,Error(k(185));ao(e,n,r),(!(H&2)||e!==he)&&(e===he&&(!(H&2)&&(Ai|=n),ce===4&&Vt(e,ye)),je(e,r),n===1&&H===0&&!(t.mode&1)&&(or=le()+500,Oi&&on()))}function je(e,t){var n=e.callbackNode;gh(e,t);var r=ci(e,e===he?ye:0);if(r===0)n!==null&&Ju(n),e.callbackNode=null,e.callbackPriority=0;else if(t=r&-r,e.callbackPriority!==t){if(n!=null&&Ju(n),t===1)e.tag===0?f0($c.bind(null,e)):Zd($c.bind(null,e)),u0(function(){!(H&6)&&on()}),n=null;else{switch(wd(r)){case 1:n=Ja;break;case 4:n=vd;break;case 16:n=ui;break;case 536870912:n=yd;break;default:n=ui}n=Vp(n,Dp.bind(null,e))}e.callbackPriority=t,e.callbackNode=n}}function Dp(e,t){if(ri=-1,oi=0,H&6)throw Error(k(327));var n=e.callbackNode;if(Xn()&&e.callbackNode!==n)return null;var r=ci(e,e===he?ye:0);if(r===0)return null;if(r&30||r&e.expiredLanes||t)t=bi(e,r);else{t=r;var o=H;H|=2;var i=jp();(he!==e||ye!==t)&&(kt=null,or=le()+500,hn(e,t));do try{I0();break}catch(a){Qp(e,a)}while(!0);ps(),Ci.current=i,H=o,se!==null?t=0:(he=null,ye=0,t=ce)}if(t!==0){if(t===2&&(o=ga(e),o!==0&&(r=o,t=Ha(e,o))),t===1)throw n=lo,hn(e,0),Vt(e,r),je(e,le()),n;if(t===6)Vt(e,r);else{if(o=e.current.alternate,!(r&30)&&!T0(o)&&(t=bi(e,r),t===2&&(i=ga(e),i!==0&&(r=i,t=Ha(e,i))),t===1))throw n=lo,hn(e,0),Vt(e,r),je(e,le()),n;switch(e.finishedWork=o,e.finishedLanes=r,t){case 0:case 1:throw Error(k(345));case 2:cn(e,Ie,kt);break;case 3:if(Vt(e,r),(r&130023424)===r&&(t=_s+500-le(),10<t)){if(ci(e,0)!==0)break;if(o=e.suspendedLanes,(o&r)!==r){Ne(),e.pingedLanes|=e.suspendedLanes&o;break}e.timeoutHandle=Ea(cn.bind(null,e,Ie,kt),t);break}cn(e,Ie,kt);break;case 4:if(Vt(e,r),(r&4194240)===r)break;for(t=e.eventTimes,o=-1;0<r;){var l=31-at(r);i=1<<l,l=t[l],l>o&&(o=l),r&=~i}if(r=o,r=le()-r,r=(120>r?120:480>r?480:1080>r?1080:1920>r?1920:3e3>r?3e3:4320>r?4320:1960*N0(r/1960))-r,10<r){e.timeoutHandle=Ea(cn.bind(null,e,Ie,kt),r);break}cn(e,Ie,kt);break;case 5:cn(e,Ie,kt);break;default:throw Error(k(329))}}}return je(e,le()),e.callbackNode===n?Dp.bind(null,e):null}function Ha(e,t){var n=Br;return e.current.memoizedState.isDehydrated&&(hn(e,t).flags|=256),e=bi(e,t),e!==2&&(t=Ie,Ie=n,t!==null&&Za(t)),e}function Za(e){Ie===null?Ie=e:Ie.push.apply(Ie,e)}function T0(e){for(var t=e;;){if(t.flags&16384){var n=t.updateQueue;if(n!==null&&(n=n.stores,n!==null))for(var r=0;r<n.length;r++){var o=n[r],i=o.getSnapshot;o=o.value;try{if(!ut(i(),o))return!1}catch{return!1}}}if(n=t.child,t.subtreeFlags&16384&&n!==null)n.return=t,t=n;else{if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return!0;t=t.return}t.sibling.return=t.return,t=t.sibling}}return!0}function Vt(e,t){for(t&=~Ms,t&=~Ai,e.suspendedLanes|=t,e.pingedLanes&=~t,e=e.expirationTimes;0<t;){var n=31-at(t),r=1<<n;e[n]=-1,t&=~r}}function $c(e){if(H&6)throw Error(k(327));Xn();var t=ci(e,0);if(!(t&1))return je(e,le()),null;var n=bi(e,t);if(e.tag!==0&&n===2){var r=ga(e);r!==0&&(t=r,n=Ha(e,r))}if(n===1)throw n=lo,hn(e,0),Vt(e,t),je(e,le()),n;if(n===6)throw Error(k(345));return e.finishedWork=e.current.alternate,e.finishedLanes=t,cn(e,Ie,kt),je(e,le()),null}function bs(e,t){var n=H;H|=1;try{return e(t)}finally{H=n,H===0&&(or=le()+500,Oi&&on())}}function wn(e){Zt!==null&&Zt.tag===0&&!(H&6)&&Xn();var t=H;H|=1;var n=Je.transition,r=$;try{if(Je.transition=null,$=1,e)return e()}finally{$=r,Je.transition=n,H=t,!(H&6)&&on()}}function zs(){Fe=Zn.current,J(Zn)}function hn(e,t){e.finishedWork=null,e.finishedLanes=0;var n=e.timeoutHandle;if(n!==-1&&(e.timeoutHandle=-1,s0(n)),se!==null)for(n=se.return;n!==null;){var r=n;switch(us(r),r.tag){case 1:r=r.type.childContextTypes,r!=null&&mi();break;case 3:nr(),J(De),J(Ce),ys();break;case 5:vs(r);break;case 4:nr();break;case 13:J(te);break;case 19:J(te);break;case 10:fs(r.type._context);break;case 22:case 23:zs()}n=n.return}if(he=e,se=e=Jt(e.current,null),ye=Fe=t,ce=0,lo=null,Ms=Ai=xn=0,Ie=Br=null,pn!==null){for(t=0;t<pn.length;t++)if(n=pn[t],r=n.interleaved,r!==null){n.interleaved=null;var o=r.next,i=n.pending;if(i!==null){var l=i.next;i.next=o,r.next=l}n.pending=r}pn=null}return e}function Qp(e,t){do{var n=se;try{if(ps(),ei.current=Ei,Si){for(var r=ne.memoizedState;r!==null;){var o=r.queue;o!==null&&(o.pending=null),r=r.next}Si=!1}if(yn=0,fe=ue=ne=null,Fr=!1,ro=0,Cs.current=null,n===null||n.return===null){ce=1,lo=t,se=null;break}e:{var i=e,l=n.return,a=n,u=t;if(t=ye,a.flags|=32768,u!==null&&typeof u=="object"&&typeof u.then=="function"){var p=u,v=a,g=v.tag;if(!(v.mode&1)&&(g===0||g===11||g===15)){var m=v.alternate;m?(v.updateQueue=m.updateQueue,v.memoizedState=m.memoizedState,v.lanes=m.lanes):(v.updateQueue=null,v.memoizedState=null)}var C=Rc(l);if(C!==null){C.flags&=-257,Ic(C,l,a,i,t),C.mode&1&&Tc(i,p,t),t=C,u=p;var M=t.updateQueue;if(M===null){var z=new Set;z.add(u),t.updateQueue=z}else M.add(u);break e}else{if(!(t&1)){Tc(i,p,t),Ps();break e}u=Error(k(426))}}else if(ee&&a.mode&1){var Z=Rc(l);if(Z!==null){!(Z.flags&65536)&&(Z.flags|=256),Ic(Z,l,a,i,t),cs(rr(u,a));break e}}i=u=rr(u,a),ce!==4&&(ce=2),Br===null?Br=[i]:Br.push(i),i=l;do{switch(i.tag){case 3:i.flags|=65536,t&=-t,i.lanes|=t;var f=wp(i,u,t);Mc(i,f);break e;case 1:a=u;var c=i.type,h=i.stateNode;if(!(i.flags&128)&&(typeof c.getDerivedStateFromError=="function"||h!==null&&typeof h.componentDidCatch=="function"&&(Xt===null||!Xt.has(h)))){i.flags|=65536,t&=-t,i.lanes|=t;var x=kp(i,a,t);Mc(i,x);break e}}i=i.return}while(i!==null)}Fp(n)}catch(b){t=b,se===n&&n!==null&&(se=n=n.return);continue}break}while(!0)}function jp(){var e=Ci.current;return Ci.current=Ei,e===null?Ei:e}function Ps(){(ce===0||ce===3||ce===2)&&(ce=4),he===null||!(xn&268435455)&&!(Ai&268435455)||Vt(he,ye)}function bi(e,t){var n=H;H|=2;var r=jp();(he!==e||ye!==t)&&(kt=null,hn(e,t));do try{R0();break}catch(o){Qp(e,o)}while(!0);if(ps(),H=n,Ci.current=r,se!==null)throw Error(k(261));return he=null,ye=0,ce}function R0(){for(;se!==null;)Ap(se)}function I0(){for(;se!==null&&!ah();)Ap(se)}function Ap(e){var t=Bp(e.alternate,e,Fe);e.memoizedProps=e.pendingProps,t===null?Fp(e):se=t,Cs.current=null}function Fp(e){var t=e;do{var n=t.alternate;if(e=t.return,t.flags&32768){if(n=_0(n,t),n!==null){n.flags&=32767,se=n;return}if(e!==null)e.flags|=32768,e.subtreeFlags=0,e.deletions=null;else{ce=6,se=null;return}}else if(n=M0(n,t,Fe),n!==null){se=n;return}if(t=t.sibling,t!==null){se=t;return}se=t=e}while(t!==null);ce===0&&(ce=5)}function cn(e,t,n){var r=$,o=Je.transition;try{Je.transition=null,$=1,O0(e,t,n,r)}finally{Je.transition=o,$=r}return null}function O0(e,t,n,r){do Xn();while(Zt!==null);if(H&6)throw Error(k(327));n=e.finishedWork;var o=e.finishedLanes;if(n===null)return null;if(e.finishedWork=null,e.finishedLanes=0,n===e.current)throw Error(k(177));e.callbackNode=null,e.callbackPriority=0;var i=n.lanes|n.childLanes;if(vh(e,i),e===he&&(se=he=null,ye=0),!(n.subtreeFlags&2064)&&!(n.flags&2064)||Yo||(Yo=!0,Vp(ui,function(){return Xn(),null})),i=(n.flags&15990)!==0,n.subtreeFlags&15990||i){i=Je.transition,Je.transition=null;var l=$;$=1;var a=H;H|=4,Cs.current=null,z0(e,n),Ip(n,e),r0(La),di=!!ka,La=ka=null,e.current=n,P0(n,e,o),sh(),H=a,$=l,Je.transition=i}else e.current=n;if(Yo&&(Yo=!1,Zt=e,_i=o),i=e.pendingLanes,i===0&&(Xt=null),dh(n.stateNode,r),je(e,le()),t!==null)for(r=e.onRecoverableError,n=0;n<t.length;n++)o=t[n],r(o.value,{componentStack:o.stack,digest:o.digest});if(Mi)throw Mi=!1,e=Ba,Ba=null,e;return _i&1&&e.tag!==0&&Xn(),i=e.pendingLanes,i&1?e===Va?Vr++:(Vr=0,Va=e):Vr=0,on(),null}function Xn(){if(Zt!==null){var e=wd(_i),t=Je.transition,n=$;try{if(Je.transition=null,$=16>e?16:e,Zt===null)var r=!1;else{if(e=Zt,Zt=null,_i=0,H&6)throw Error(k(331));var o=H;for(H|=4,P=e.current;P!==null;){var i=P,l=i.child;if(P.flags&16){var a=i.deletions;if(a!==null){for(var u=0;u<a.length;u++){var p=a[u];for(P=p;P!==null;){var v=P;switch(v.tag){case 0:case 11:case 15:Ur(8,v,i)}var g=v.child;if(g!==null)g.return=v,P=g;else for(;P!==null;){v=P;var m=v.sibling,C=v.return;if(Np(v),v===p){P=null;break}if(m!==null){m.return=C,P=m;break}P=C}}}var M=i.alternate;if(M!==null){var z=M.child;if(z!==null){M.child=null;do{var Z=z.sibling;z.sibling=null,z=Z}while(z!==null)}}P=i}}if(i.subtreeFlags&2064&&l!==null)l.return=i,P=l;else e:for(;P!==null;){if(i=P,i.flags&2048)switch(i.tag){case 0:case 11:case 15:Ur(9,i,i.return)}var f=i.sibling;if(f!==null){f.return=i.return,P=f;break e}P=i.return}}var c=e.current;for(P=c;P!==null;){l=P;var h=l.child;if(l.subtreeFlags&2064&&h!==null)h.return=l,P=h;else e:for(l=c;P!==null;){if(a=P,a.flags&2048)try{switch(a.tag){case 0:case 11:case 15:ji(9,a)}}catch(b){ie(a,a.return,b)}if(a===l){P=null;break e}var x=a.sibling;if(x!==null){x.return=a.return,P=x;break e}P=a.return}}if(H=o,on(),ht&&typeof ht.onPostCommitFiberRoot=="function")try{ht.onPostCommitFiberRoot(Pi,e)}catch{}r=!0}return r}finally{$=n,Je.transition=t}}return!1}function Wc(e,t,n){t=rr(n,t),t=wp(e,t,1),e=Gt(e,t,1),t=Ne(),e!==null&&(ao(e,1,t),je(e,t))}function ie(e,t,n){if(e.tag===3)Wc(e,e,n);else for(;t!==null;){if(t.tag===3){Wc(t,e,n);break}else if(t.tag===1){var r=t.stateNode;if(typeof t.type.getDerivedStateFromError=="function"||typeof r.componentDidCatch=="function"&&(Xt===null||!Xt.has(r))){e=rr(n,e),e=kp(t,e,1),t=Gt(t,e,1),e=Ne(),t!==null&&(ao(t,1,e),je(t,e));break}}t=t.return}}function D0(e,t,n){var r=e.pingCache;r!==null&&r.delete(t),t=Ne(),e.pingedLanes|=e.suspendedLanes&n,he===e&&(ye&n)===n&&(ce===4||ce===3&&(ye&130023424)===ye&&500>le()-_s?hn(e,0):Ms|=n),je(e,t)}function Up(e,t){t===0&&(e.mode&1?(t=Oo,Oo<<=1,!(Oo&130023424)&&(Oo=4194304)):t=1);var n=Ne();e=bt(e,t),e!==null&&(ao(e,t,n),je(e,n))}function Q0(e){var t=e.memoizedState,n=0;t!==null&&(n=t.retryLane),Up(e,n)}function j0(e,t){var n=0;switch(e.tag){case 13:var r=e.stateNode,o=e.memoizedState;o!==null&&(n=o.retryLane);break;case 19:r=e.stateNode;break;default:throw Error(k(314))}r!==null&&r.delete(t),Up(e,n)}var Bp;Bp=function(e,t,n){if(e!==null)if(e.memoizedProps!==t.pendingProps||De.current)Oe=!0;else{if(!(e.lanes&n)&&!(t.flags&128))return Oe=!1,C0(e,t,n);Oe=!!(e.flags&131072)}else Oe=!1,ee&&t.flags&1048576&&$d(t,yi,t.index);switch(t.lanes=0,t.tag){case 2:var r=t.type;ni(e,t),e=t.pendingProps;var o=Jn(t,Ce.current);Gn(t,n),o=ws(null,t,r,e,o,n);var i=ks();return t.flags|=1,typeof o=="object"&&o!==null&&typeof o.render=="function"&&o.$$typeof===void 0?(t.tag=1,t.memoizedState=null,t.updateQueue=null,Qe(r)?(i=!0,gi(t)):i=!1,t.memoizedState=o.state!==null&&o.state!==void 0?o.state:null,ms(t),o.updater=Qi,t.stateNode=o,o._reactInternals=t,Na(t,r,e,n),t=Ia(null,t,r,!0,i,n)):(t.tag=0,ee&&i&&ss(t),Pe(null,t,o,n),t=t.child),t;case 16:r=t.elementType;e:{switch(ni(e,t),e=t.pendingProps,o=r._init,r=o(r._payload),t.type=r,o=t.tag=F0(r),e=ot(r,e),o){case 0:t=Ra(null,t,r,e,n);break e;case 1:t=Qc(null,t,r,e,n);break e;case 11:t=Oc(null,t,r,e,n);break e;case 14:t=Dc(null,t,r,ot(r.type,e),n);break e}throw Error(k(306,r,""))}return t;case 0:return r=t.type,o=t.pendingProps,o=t.elementType===r?o:ot(r,o),Ra(e,t,r,o,n);case 1:return r=t.type,o=t.pendingProps,o=t.elementType===r?o:ot(r,o),Qc(e,t,r,o,n);case 3:e:{if(Cp(t),e===null)throw Error(k(387));r=t.pendingProps,i=t.memoizedState,o=i.element,qd(e,t),ki(t,r,null,n);var l=t.memoizedState;if(r=l.element,i.isDehydrated)if(i={element:r,isDehydrated:!1,cache:l.cache,pendingSuspenseBoundaries:l.pendingSuspenseBoundaries,transitions:l.transitions},t.updateQueue.baseState=i,t.memoizedState=i,t.flags&256){o=rr(Error(k(423)),t),t=jc(e,t,r,n,o);break e}else if(r!==o){o=rr(Error(k(424)),t),t=jc(e,t,r,n,o);break e}else for(Ue=Yt(t.stateNode.containerInfo.firstChild),Be=t,ee=!0,lt=null,n=Gd(t,null,r,n),t.child=n;n;)n.flags=n.flags&-3|4096,n=n.sibling;else{if(er(),r===o){t=zt(e,t,n);break e}Pe(e,t,r,n)}t=t.child}return t;case 5:return Jd(t),e===null&&ba(t),r=t.type,o=t.pendingProps,i=e!==null?e.memoizedProps:null,l=o.children,Sa(r,o)?l=null:i!==null&&Sa(r,i)&&(t.flags|=32),Ep(e,t),Pe(e,t,l,n),t.child;case 6:return e===null&&ba(t),null;case 13:return Mp(e,t,n);case 4:return gs(t,t.stateNode.containerInfo),r=t.pendingProps,e===null?t.child=tr(t,null,r,n):Pe(e,t,r,n),t.child;case 11:return r=t.type,o=t.pendingProps,o=t.elementType===r?o:ot(r,o),Oc(e,t,r,o,n);case 7:return Pe(e,t,t.pendingProps,n),t.child;case 8:return Pe(e,t,t.pendingProps.children,n),t.child;case 12:return Pe(e,t,t.pendingProps.children,n),t.child;case 10:e:{if(r=t.type._context,o=t.pendingProps,i=t.memoizedProps,l=o.value,G(xi,r._currentValue),r._currentValue=l,i!==null)if(ut(i.value,l)){if(i.children===o.children&&!De.current){t=zt(e,t,n);break e}}else for(i=t.child,i!==null&&(i.return=t);i!==null;){var a=i.dependencies;if(a!==null){l=i.child;for(var u=a.firstContext;u!==null;){if(u.context===r){if(i.tag===1){u=Ct(-1,n&-n),u.tag=2;var p=i.updateQueue;if(p!==null){p=p.shared;var v=p.pending;v===null?u.next=u:(u.next=v.next,v.next=u),p.pending=u}}i.lanes|=n,u=i.alternate,u!==null&&(u.lanes|=n),za(i.return,n,t),a.lanes|=n;break}u=u.next}}else if(i.tag===10)l=i.type===t.type?null:i.child;else if(i.tag===18){if(l=i.return,l===null)throw Error(k(341));l.lanes|=n,a=l.alternate,a!==null&&(a.lanes|=n),za(l,n,t),l=i.sibling}else l=i.child;if(l!==null)l.return=i;else for(l=i;l!==null;){if(l===t){l=null;break}if(i=l.sibling,i!==null){i.return=l.return,l=i;break}l=l.return}i=l}Pe(e,t,o.children,n),t=t.child}return t;case 9:return o=t.type,r=t.pendingProps.children,Gn(t,n),o=et(o),r=r(o),t.flags|=1,Pe(e,t,r,n),t.child;case 14:return r=t.type,o=ot(r,t.pendingProps),o=ot(r.type,o),Dc(e,t,r,o,n);case 15:return Lp(e,t,t.type,t.pendingProps,n);case 17:return r=t.type,o=t.pendingProps,o=t.elementType===r?o:ot(r,o),ni(e,t),t.tag=1,Qe(r)?(e=!0,gi(t)):e=!1,Gn(t,n),xp(t,r,o),Na(t,r,o,n),Ia(null,t,r,!0,e,n);case 19:return _p(e,t,n);case 22:return Sp(e,t,n)}throw Error(k(156,t.tag))};function Vp(e,t){return gd(e,t)}function A0(e,t,n,r){this.tag=e,this.key=n,this.sibling=this.child=this.return=this.stateNode=this.type=this.elementType=null,this.index=0,this.ref=null,this.pendingProps=t,this.dependencies=this.memoizedState=this.updateQueue=this.memoizedProps=null,this.mode=r,this.subtreeFlags=this.flags=0,this.deletions=null,this.childLanes=this.lanes=0,this.alternate=null}function qe(e,t,n,r){return new A0(e,t,n,r)}function Ns(e){return e=e.prototype,!(!e||!e.isReactComponent)}function F0(e){if(typeof e=="function")return Ns(e)?1:0;if(e!=null){if(e=e.$$typeof,e===Ga)return 11;if(e===Xa)return 14}return 2}function Jt(e,t){var n=e.alternate;return n===null?(n=qe(e.tag,t,e.key,e.mode),n.elementType=e.elementType,n.type=e.type,n.stateNode=e.stateNode,n.alternate=e,e.alternate=n):(n.pendingProps=t,n.type=e.type,n.flags=0,n.subtreeFlags=0,n.deletions=null),n.flags=e.flags&14680064,n.childLanes=e.childLanes,n.lanes=e.lanes,n.child=e.child,n.memoizedProps=e.memoizedProps,n.memoizedState=e.memoizedState,n.updateQueue=e.updateQueue,t=e.dependencies,n.dependencies=t===null?null:{lanes:t.lanes,firstContext:t.firstContext},n.sibling=e.sibling,n.index=e.index,n.ref=e.ref,n}function ii(e,t,n,r,o,i){var l=2;if(r=e,typeof e=="function")Ns(e)&&(l=1);else if(typeof e=="string")l=5;else e:switch(e){case On:return mn(n.children,o,i,t);case Ya:l=8,o|=8;break;case ta:return e=qe(12,n,t,o|2),e.elementType=ta,e.lanes=i,e;case na:return e=qe(13,n,t,o),e.elementType=na,e.lanes=i,e;case ra:return e=qe(19,n,t,o),e.elementType=ra,e.lanes=i,e;case Jc:return Fi(n,o,i,t);default:if(typeof e=="object"&&e!==null)switch(e.$$typeof){case Xc:l=10;break e;case qc:l=9;break e;case Ga:l=11;break e;case Xa:l=14;break e;case Ft:l=16,r=null;break e}throw Error(k(130,e==null?e:typeof e,""))}return t=qe(l,n,t,o),t.elementType=e,t.type=r,t.lanes=i,t}function mn(e,t,n,r){return e=qe(7,e,r,t),e.lanes=n,e}function Fi(e,t,n,r){return e=qe(22,e,r,t),e.elementType=Jc,e.lanes=n,e.stateNode={isHidden:!1},e}function ql(e,t,n){return e=qe(6,e,null,t),e.lanes=n,e}function Jl(e,t,n){return t=qe(4,e.children!==null?e.children:[],e.key,t),t.lanes=n,t.stateNode={containerInfo:e.containerInfo,pendingChildren:null,implementation:e.implementation},t}function U0(e,t,n,r,o){this.tag=t,this.containerInfo=e,this.finishedWork=this.pingCache=this.current=this.pendingChildren=null,this.timeoutHandle=-1,this.callbackNode=this.pendingContext=this.context=null,this.callbackPriority=0,this.eventTimes=Dl(0),this.expirationTimes=Dl(-1),this.entangledLanes=this.finishedLanes=this.mutableReadLanes=this.expiredLanes=this.pingedLanes=this.suspendedLanes=this.pendingLanes=0,this.entanglements=Dl(0),this.identifierPrefix=r,this.onRecoverableError=o,this.mutableSourceEagerHydrationData=null}function Ts(e,t,n,r,o,i,l,a,u){return e=new U0(e,t,n,a,u),t===1?(t=1,i===!0&&(t|=8)):t=0,i=qe(3,null,null,t),e.current=i,i.stateNode=e,i.memoizedState={element:r,isDehydrated:n,cache:null,transitions:null,pendingSuspenseBoundaries:null},ms(i),e}function B0(e,t,n){var r=3<arguments.length&&arguments[3]!==void 0?arguments[3]:null;return{$$typeof:In,key:r==null?null:""+r,children:e,containerInfo:t,implementation:n}}function Hp(e){if(!e)return tn;e=e._reactInternals;e:{if(Ln(e)!==e||e.tag!==1)throw Error(k(170));var t=e;do{switch(t.tag){case 3:t=t.stateNode.context;break e;case 1:if(Qe(t.type)){t=t.stateNode.__reactInternalMemoizedMergedChildContext;break e}}t=t.return}while(t!==null);throw Error(k(171))}if(e.tag===1){var n=e.type;if(Qe(n))return Hd(e,n,t)}return t}function Zp(e,t,n,r,o,i,l,a,u){return e=Ts(n,r,!0,e,o,i,l,a,u),e.context=Hp(null),n=e.current,r=Ne(),o=qt(n),i=Ct(r,o),i.callback=t??null,Gt(n,i,o),e.current.lanes=o,ao(e,o,r),je(e,r),e}function Ui(e,t,n,r){var o=t.current,i=Ne(),l=qt(o);return n=Hp(n),t.context===null?t.context=n:t.pendingContext=n,t=Ct(i,l),t.payload={element:e},r=r===void 0?null:r,r!==null&&(t.callback=r),e=Gt(o,t,l),e!==null&&(st(e,o,l,i),Jo(e,o,l)),l}function zi(e){if(e=e.current,!e.child)return null;switch(e.child.tag){case 5:return e.child.stateNode;default:return e.child.stateNode}}function Kc(e,t){if(e=e.memoizedState,e!==null&&e.dehydrated!==null){var n=e.retryLane;e.retryLane=n!==0&&n<t?n:t}}function Rs(e,t){Kc(e,t),(e=e.alternate)&&Kc(e,t)}function V0(){return null}var $p=typeof reportError=="function"?reportError:function(e){console.error(e)};function Is(e){this._internalRoot=e}Bi.prototype.render=Is.prototype.render=function(e){var t=this._internalRoot;if(t===null)throw Error(k(409));Ui(e,t,null,null)};Bi.prototype.unmount=Is.prototype.unmount=function(){var e=this._internalRoot;if(e!==null){this._internalRoot=null;var t=e.containerInfo;wn(function(){Ui(null,e,null,null)}),t[_t]=null}};function Bi(e){this._internalRoot=e}Bi.prototype.unstable_scheduleHydration=function(e){if(e){var t=Sd();e={blockedOn:null,target:e,priority:t};for(var n=0;n<Bt.length&&t!==0&&t<Bt[n].priority;n++);Bt.splice(n,0,e),n===0&&Cd(e)}};function Os(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11)}function Vi(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11&&(e.nodeType!==8||e.nodeValue!==" react-mount-point-unstable "))}function Yc(){}function H0(e,t,n,r,o){if(o){if(typeof r=="function"){var i=r;r=function(){var p=zi(l);i.call(p)}}var l=Zp(t,r,e,0,null,!1,!1,"",Yc);return e._reactRootContainer=l,e[_t]=l.current,qr(e.nodeType===8?e.parentNode:e),wn(),l}for(;o=e.lastChild;)e.removeChild(o);if(typeof r=="function"){var a=r;r=function(){var p=zi(u);a.call(p)}}var u=Ts(e,0,!1,null,null,!1,!1,"",Yc);return e._reactRootContainer=u,e[_t]=u.current,qr(e.nodeType===8?e.parentNode:e),wn(function(){Ui(t,u,n,r)}),u}function Hi(e,t,n,r,o){var i=n._reactRootContainer;if(i){var l=i;if(typeof o=="function"){var a=o;o=function(){var u=zi(l);a.call(u)}}Ui(t,l,e,o)}else l=H0(n,t,e,o,r);return zi(l)}kd=function(e){switch(e.tag){case 3:var t=e.stateNode;if(t.current.memoizedState.isDehydrated){var n=Rr(t.pendingLanes);n!==0&&(es(t,n|1),je(t,le()),!(H&6)&&(or=le()+500,on()))}break;case 13:wn(function(){var r=bt(e,1);if(r!==null){var o=Ne();st(r,e,1,o)}}),Rs(e,1)}};ts=function(e){if(e.tag===13){var t=bt(e,134217728);if(t!==null){var n=Ne();st(t,e,134217728,n)}Rs(e,134217728)}};Ld=function(e){if(e.tag===13){var t=qt(e),n=bt(e,t);if(n!==null){var r=Ne();st(n,e,t,r)}Rs(e,t)}};Sd=function(){return $};Ed=function(e,t){var n=$;try{return $=e,t()}finally{$=n}};fa=function(e,t,n){switch(t){case"input":if(la(e,n),t=n.name,n.type==="radio"&&t!=null){for(n=e;n.parentNode;)n=n.parentNode;for(n=n.querySelectorAll("input[name="+JSON.stringify(""+t)+'][type="radio"]'),t=0;t<n.length;t++){var r=n[t];if(r!==e&&r.form===e.form){var o=Ii(r);if(!o)throw Error(k(90));td(r),la(r,o)}}}break;case"textarea":rd(e,n);break;case"select":t=n.value,t!=null&&$n(e,!!n.multiple,t,!1)}};cd=bs;dd=wn;var Z0={usingClientEntryPoint:!1,Events:[uo,An,Ii,sd,ud,bs]},zr={findFiberByHostInstance:dn,bundleType:0,version:"18.3.1",rendererPackageName:"react-dom"},$0={bundleType:zr.bundleType,version:zr.version,rendererPackageName:zr.rendererPackageName,rendererConfig:zr.rendererConfig,overrideHookState:null,overrideHookStateDeletePath:null,overrideHookStateRenamePath:null,overrideProps:null,overridePropsDeletePath:null,overridePropsRenamePath:null,setErrorHandler:null,setSuspenseHandler:null,scheduleUpdate:null,currentDispatcherRef:Pt.ReactCurrentDispatcher,findHostInstanceByFiber:function(e){return e=hd(e),e===null?null:e.stateNode},findFiberByHostInstance:zr.findFiberByHostInstance||V0,findHostInstancesForRefresh:null,scheduleRefresh:null,scheduleRoot:null,setRefreshHandler:null,getCurrentFiber:null,reconcilerVersion:"18.3.1-next-f1338f8080-20240426"};if(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__<"u"&&(Pr=__REACT_DEVTOOLS_GLOBAL_HOOK__,!Pr.isDisabled&&Pr.supportsFiber))try{Pi=Pr.inject($0),ht=Pr}catch{}var Pr;Ze.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=Z0;Ze.createPortal=function(e,t){var n=2<arguments.length&&arguments[2]!==void 0?arguments[2]:null;if(!Os(t))throw Error(k(200));return B0(e,t,null,n)};Ze.createRoot=function(e,t){if(!Os(e))throw Error(k(299));var n=!1,r="",o=$p;return t!=null&&(t.unstable_strictMode===!0&&(n=!0),t.identifierPrefix!==void 0&&(r=t.identifierPrefix),t.onRecoverableError!==void 0&&(o=t.onRecoverableError)),t=Ts(e,1,!1,null,null,n,!1,r,o),e[_t]=t.current,qr(e.nodeType===8?e.parentNode:e),new Is(t)};Ze.findDOMNode=function(e){if(e==null)return null;if(e.nodeType===1)return e;var t=e._reactInternals;if(t===void 0)throw typeof e.render=="function"?Error(k(188)):(e=Object.keys(e).join(","),Error(k(268,e)));return e=hd(t),e=e===null?null:e.stateNode,e};Ze.flushSync=function(e){return wn(e)};Ze.hydrate=function(e,t,n){if(!Vi(t))throw Error(k(200));return Hi(null,e,t,!0,n)};Ze.hydrateRoot=function(e,t,n){if(!Os(e))throw Error(k(405));var r=n!=null&&n.hydratedSources||null,o=!1,i="",l=$p;if(n!=null&&(n.unstable_strictMode===!0&&(o=!0),n.identifierPrefix!==void 0&&(i=n.identifierPrefix),n.onRecoverableError!==void 0&&(l=n.onRecoverableError)),t=Zp(t,null,e,1,n??null,o,!1,i,l),e[_t]=t.current,qr(e),r)for(e=0;e<r.length;e++)n=r[e],o=n._getVersion,o=o(n._source),t.mutableSourceEagerHydrationData==null?t.mutableSourceEagerHydrationData=[n,o]:t.mutableSourceEagerHydrationData.push(n,o);return new Bi(t)};Ze.render=function(e,t,n){if(!Vi(t))throw Error(k(200));return Hi(null,e,t,!1,n)};Ze.unmountComponentAtNode=function(e){if(!Vi(e))throw Error(k(40));return e._reactRootContainer?(wn(function(){Hi(null,null,e,!1,function(){e._reactRootContainer=null,e[_t]=null})}),!0):!1};Ze.unstable_batchedUpdates=bs;Ze.unstable_renderSubtreeIntoContainer=function(e,t,n,r){if(!Vi(n))throw Error(k(200));if(e==null||e._reactInternals===void 0)throw Error(k(38));return Hi(e,t,n,!1,r)};Ze.version="18.3.1-next-f1338f8080-20240426"});var Gp=wt((d1,Yp)=>{"use strict";function Kp(){if(!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__>"u"||typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE!="function"))try{__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(Kp)}catch(e){console.error(e)}}Kp(),Yp.exports=Wp()});var qp=wt(Ds=>{"use strict";var Xp=Gp();Ds.createRoot=Xp.createRoot,Ds.hydrateRoot=Xp.hydrateRoot;var p1});var ef=wt(Zi=>{"use strict";var W0=Co(),K0=Symbol.for("react.element"),Y0=Symbol.for("react.fragment"),G0=Object.prototype.hasOwnProperty,X0=W0.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentOwner,q0={key:!0,ref:!0,__self:!0,__source:!0};function Jp(e,t,n){var r,o={},i=null,l=null;n!==void 0&&(i=""+n),t.key!==void 0&&(i=""+t.key),t.ref!==void 0&&(l=t.ref);for(r in t)G0.call(t,r)&&!q0.hasOwnProperty(r)&&(o[r]=t[r]);if(e&&e.defaultProps)for(r in t=e.defaultProps,t)o[r]===void 0&&(o[r]=t[r]);return{$$typeof:K0,type:e,key:i,ref:l,props:o,_owner:X0.current}}Zi.Fragment=Y0;Zi.jsx=Jp;Zi.jsxs=Jp});var Qs=wt((m1,tf)=>{"use strict";tf.exports=ef()});var $i=ko(Co()),of=ko(qp()),As=ko(Qs());function js(e){let t={amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0",times:"\xD7",ndash:"\u2013",mdash:"\u2014",hellip:"\u2026",copy:"\xA9",reg:"\xAE",bull:"\u2022",middot:"\xB7",rarr:"\u2192",larr:"\u2190",uarr:"\u2191",darr:"\u2193",hearts:"\u2665",star:"\u2606",check:"\u2713"};return String(e).replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]+);/gi,(n,r)=>{var o;if(r[0]==="#"){let i=((o=r[1])==null?void 0:o.toLowerCase())==="x"?parseInt(r.slice(2),16):parseInt(r.slice(1),10);return i>0&&i<=1114111?String.fromCodePoint(i):"\uFFFD"}return t[r]??n})}function rf(e,t){let n=String(t??""),r=e.ownerDocument||document,o="http://www.w3.org/1999/xhtml",i="http://www.w3.org/2000/svg",l="http://www.w3.org/1998/Math/MathML",a=[e],u=new Set(["area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"]),p=0,v=g=>{g&&a[a.length-1].appendChild(r.createTextNode(js(g)))};for(;p<n.length;){let g=n.indexOf("<",p);if(g<0){v(n.slice(p));break}if(v(n.slice(p,g)),n.startsWith("<!--",g)){let B=n.indexOf("-->",g+4);p=B<0?n.length:B+3;continue}let m=g+1,C="";for(;m<n.length;m++){let B=n[m];if(C)B===C&&(C="");else if(B==='"'||B==="'")C=B;else if(B===">")break}if(m>=n.length){v(n.slice(g));break}let M=n.slice(g+1,m);if(p=m+1,/^\s*[!?]/.test(M))continue;let z=M.match(/^\s*\/\s*([\w:-]+)/);if(z){let B=z[1].toLowerCase();for(let Q=a.length-1;Q>0;Q--)if(a[Q].localName.toLowerCase()===B){a.length=Q;break}continue}let Z=M.match(/^\s*([A-Za-z][\w:-]*)/);if(!Z){v(n.slice(g,m+1));continue}let f=Z[1],c=f.toLowerCase(),h=a[a.length-1],x=h.namespaceURI||o;h.localName==="foreignObject"&&(x=o),c==="svg"?x=i:c==="math"&&(x=l);let b=x===o?r.createElement(c):r.createElementNS(x,f),I=M.slice(Z[0].length).replace(/\/\s*$/,""),O=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,D;for(;D=O.exec(I);){let B=D[1],Q=js(D[2]??D[3]??D[4]??"");B.startsWith("xlink:")?b.setAttributeNS("http://www.w3.org/1999/xlink",B,Q):b.setAttribute(B,Q)}if(h.appendChild(b),c==="style"||c==="script"||c==="textarea"){let B=n.toLowerCase().indexOf("</"+c,p);if(B>=0){b.textContent=c==="textarea"?js(n.slice(p,B)):n.slice(p,B);let Q=n.indexOf(">",B);p=Q<0?n.length:Q+1;continue}}!u.has(c)&&!/\/\s*$/.test(M)&&a.push(b)}return e}function J0(e,t){return e.replaceChildren(),rf(e,t),t}var e1=`/* style.css */
@font-face{
font-family:FaxPrint;src:url(assets/fonts/SpecialElite.a776fcb4ceb8.ttf) format('truetype');font-style:normal;font-weight:400;font-display:block}

:root{
color-scheme:light;--ink:#242126;--paper:#f4f0e2;--violet:#ad70d2;--hand:FaxPrint,monospace;--print:FaxPrint,monospace}

*{
box-sizing:border-box}
html,body{
margin:0;min-height:100%;background:var(--paper);color:var(--ink)}
body{
font:400 14px/1.3 var(--print);min-height:100svh;display:flex;align-items:center;justify-content:center}
button{
font:400 14px/1.2 var(--print);cursor:pointer;color:inherit;background:none;border:0;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
button:focus-visible,canvas:focus-visible{
outline:2px dashed var(--ink);outline-offset:4px}

/* Pointer drawing focuses the canvas for shortcuts without a keyboard ring. */
#ink[data-pointer-focus]:focus{
outline:none}
button:disabled{
opacity:.35;cursor:default}
button:active:not(:disabled){
translate:0 2px}
[hidden]{
display:none!important}
.filter-defs{
position:absolute;width:0;height:0;pointer-events:none}

#app{
width:390px;min-height:598px;padding:30px 30px 50px;position:relative;isolation:isolate;background:var(--paper)}
#scene-blocks{
position:absolute;inset:0;width:100%;height:100%;z-index:-1;pointer-events:none}
.field-block{
fill:var(--violet);filter:url(#ui-grain)}
.field-line{
fill:none;stroke:var(--ink);stroke-width:1;opacity:.65}

header{
height:38px;display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;gap:8px;position:relative;z-index:1}
h1,h2{
font:400 24px/1.15 var(--hand);letter-spacing:-.8px;margin:0}
h1{
transform:rotate(-1.7deg);white-space:nowrap}
h2{
font-size:29px;line-height:1.1;letter-spacing:-.5px}
.text-button{
min-height:44px;padding:6px 0;font-size:13px;line-height:1.3;text-decoration:none}
#choose{
width:80px;min-width:80px;min-height:48px;display:flex;align-items:center;justify-content:flex-end;gap:4px;font-size:12px;line-height:1.1;transform:rotate(2deg);padding:0}
#choose span{
max-width:49px;text-align:left}
#choose svg{
width:25px;height:28px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}

.paper{
width:330px;height:330px;position:relative;isolation:isolate;background:var(--paper)}
.paper canvas{
position:absolute;inset:0;width:100%;height:100%}
.paper-mat{
position:absolute;inset:-6px;width:calc(100% + 12px);height:calc(100% + 12px);z-index:-1;pointer-events:none;overflow:visible}
.paper-mat path{
fill:var(--paper);stroke:var(--ink);stroke-width:1.4;stroke-linejoin:round}
.paper-mat .echo{
fill:none;stroke-width:.55;opacity:.65}
#ink{
touch-action:none;cursor:crosshair}
#app[data-phase=feed] #ink,#app[data-phase=result] #ink{
pointer-events:none}
#guide{
position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
#guide path{
fill:none;stroke:var(--ink);stroke-width:2.7;stroke-dasharray:12 14;opacity:.42}
#guide text{
font:400 46px var(--hand);fill:var(--ink)}
#nib{
position:absolute;width:19px;height:33px;transform:translate(-9px,-30px) rotate(27deg);transform-origin:50% 100%;pointer-events:none;display:none}
#keyboard-cursor{
position:absolute;width:8px;height:8px;border:1px solid var(--ink);border-radius:50%;pointer-events:none;transform:translate(-50%,-50%)}
#loading{
position:absolute;inset:0;display:grid;place-items:center;background:var(--paper);font:400 19px var(--print)}

.actions{
padding-top:28px;display:flex;flex-direction:column;gap:5px;align-items:center}
.primary{
position:relative;isolation:isolate;min-height:47px;min-width:190px;padding:7px 23px 4px;font:400 19px/1.2 var(--hand);display:flex;align-items:center;justify-content:center;gap:15px;transform:rotate(-1.2deg)}
.button-shape{
position:absolute;inset:0;width:100%;height:100%;z-index:-1;overflow:visible;pointer-events:none}
.button-shape path{
fill:var(--action-fill);stroke:var(--ink);stroke-width:1.3;vector-effect:non-scaling-stroke;stroke-linejoin:round}
.button-shape .echo{
fill:none;stroke-width:.6;opacity:.75}
.primary:hover .button-shape path:not(.echo){
fill:var(--action-hover)}
.primary span{
font:400 25px/1 var(--hand)}
.compact{
min-width:96px;min-height:44px;font-size:24px;padding:7px 12px 4px;gap:7px}

.palette{
height:66px;display:flex;align-items:center;justify-content:space-between;padding-top:5px}
#colors{
display:flex;align-items:center;gap:3px;height:56px}
.swatch{
width:40px;height:52px;padding:0;display:grid;place-items:center;position:relative}
.swatch svg{
height:38px;width:26px;stroke:var(--ink);stroke-width:1.3;stroke-linecap:round;stroke-linejoin:round;transform:rotate(-4deg)}
.swatch:nth-child(even) svg{
transform:rotate(4deg)}
.swatch[aria-pressed=true]::before{
content:"";position:absolute;inset:3px 2px 1px;border:1.2px solid var(--ink);border-radius:45% 52% 39% 48%/50% 41% 55% 46%;transform:rotate(-9deg)}
.width-button{
width:44px;height:44px;display:grid;place-items:center;position:relative}
.width-button::before{
content:"";position:absolute;inset:3px 2px;border:1px solid var(--ink);border-radius:46% 52% 42% 45%;transform:rotate(8deg);background:#ede6d4}
.width-button span{
position:relative;display:block;width:23px;height:4px;background:var(--ink);border-radius:40% 32%;transform:rotate(-28deg)}
.toolbar{
display:flex;align-items:center;justify-content:space-between;gap:5px;padding-top:11px}
.tool{
width:44px;height:44px;display:grid;place-items:center;flex-shrink:0;position:relative}
.tool svg{
width:25px;height:25px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.tool.selected::before{
content:"";position:absolute;inset:1px;z-index:-1;background:var(--violet);border:1.2px solid var(--ink);border-radius:43% 13% 35% 10%/10% 39% 12% 37%;transform:rotate(-7deg)}
#undo{
transform:rotate(3deg)}
#restart{
transform:rotate(-5deg)}
.tool:not(.selected):not(:disabled):hover{
background:#28232a0c;border-radius:40%}
.result-links{
display:flex;justify-content:space-between;width:100%;padding-top:2px}
.result-links .text-button{
font-size:13px}
#status{
position:absolute;left:30px;right:30px;bottom:17px;font:400 12px/16px var(--print);text-align:center;pointer-events:none}

dialog{
background:var(--paper);color:var(--ink);width:350px;max-width:calc(100vw - 30px);max-height:calc(100svh - 50px);padding:23px 20px 20px;border:1.5px solid var(--ink);border-radius:5% 1% 3% 1%/1% 4% 1% 3%;box-shadow:3px 3px 0 #28232a70;overflow-y:auto}
dialog::backdrop{
background:#302733a8}
.picker-header{
display:flex;align-items:flex-start;gap:8px;margin:-23px -20px 23px;padding:22px 18px 16px;background:var(--violet);clip-path:polygon(0 0,100% 0,100% 96%,71% 99%,39% 95%,0 100%)}
.picker-header h2{
flex:1}
.picker-header .tool{
font:400 33px var(--hand);margin:-8px -8px 0 0;width:36px}
#page-grid{
display:grid;grid-template-columns:repeat(3,1fr);gap:15px 12px}
.page-option{
padding:0;text-align:left;position:relative;isolation:isolate}
.page-option img,.page-option canvas{
display:block;width:100%;aspect-ratio:1;object-fit:cover}
.thumb{
position:relative;aspect-ratio:1;background:#fff;border:1.15px solid var(--ink);border-radius:2% 1% 3% 1%;transform:rotate(-1.8deg);overflow:hidden}
.thumb canvas{
width:100%;height:100%}
.page-option:nth-child(even) .thumb{
transform:rotate(1.3deg)}
.page-option span{
display:block;padding-top:10px;font:400 12px/15px var(--print);min-height:41px}
.page-option small{
position:absolute;right:4px;top:4px;padding:0;background:none;border:0;transform:none;font:400 10px/13px var(--print)}
.page-option:hover .thumb{
border-color:#000}

@media(max-width:389px){
#app{
width:100%;min-height:560px;padding:30px 25px 50px}
.paper{
width:100%;height:auto;aspect-ratio:1}
h1{
font-size:25px;letter-spacing:-.7px}
header{
gap:3px}
#choose{
min-width:70px;width:70px;font-size:12px}
#choose svg{
width:21px}
.tool{
width:40px}
.toolbar{
gap:1px}
.compact{
min-width:84px;font-size:23px;padding:7px 9px 4px;gap:4px}
.swatch{
width:36px}
.palette{
height:65px}
#status{
left:25px;right:25px;bottom:14px}
h2{
font-size:27px}
}

@media(max-height:610px) and (min-width:390px){
body{
align-items:flex-start}
}
@media(prefers-reduced-motion:reduce){
*{
transition:none!important}
}


.inline-mark{
width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0}
.text-button .inline-mark{
width:14px;height:14px;vertical-align:-2px;margin-left:3px}
.button-shape path:not(.echo){
filter:url(#ui-grain)}


/* 10b production typography: FaxPrint = SpecialElite-Regular, weight 400. */
:root{
font-synthesis:none}
h1{
font-size:24px;line-height:1.15;letter-spacing:-1px;-webkit-text-stroke:.45px currentColor;text-shadow:.28px .18px 0 currentColor;transform:rotate(-.6deg)}
h2{
font-size:25px;font-weight:400;letter-spacing:-.6px;-webkit-text-stroke:.25px currentColor}
.primary{
font-size:19px;font-weight:400;padding-top:10px}
.compact{
font-size:18px;min-width:94px}
#choose{
width:88px;min-width:88px;font-size:12px}
#choose span{
max-width:59px}
#intro{
pointer-events:none}
#intro{
z-index:2}
#nib{
z-index:3}
.toolbar{
padding-top:29px;gap:4px}
.tool{
width:39px}
#redo{
transform:rotate(-2deg)}
.result-links .text-button{
font-size:12px}
#editor-controls{
min-height:110px}

@media(max-width:389px){
h1{
font-size:21px;letter-spacing:-1.1px}
#choose{
min-width:82px;width:82px;font-size:12px}
.toolbar{
gap:1px}
.tool{
width:36px}
.compact{
min-width:81px;font-size:17px;padding:10px 7px 6px;gap:5px}
h2{
font-size:24px}
.primary{
font-size:19px}
}


#choose{
margin-left:auto}


/* R6: one continuous violet field, source art stays on its original paper. */
html,body,#app{
background:var(--violet)}
.tool.selected::before{
background:var(--paper)}


/* R7: one compact action row, no editor title or decorative text underline. */
#app{
padding-top:20px}
header{
height:44px;margin-bottom:10px;justify-content:flex-end}
#choose{
width:auto;min-width:0;min-height:44px;gap:7px;font-size:12px;transform:rotate(-.7deg)}
#choose span{
max-width:none;white-space:nowrap}
#choose svg{
width:22px;height:26px}
.text-button,.text-button:hover,.text-button:active,.text-button:focus{
text-decoration:none}
#app[data-phase=result] header{
justify-content:flex-start}


/* R8: shorter picker heading and a tighter local violet header. */
.picker-header{
margin-bottom:16px;padding:12px 18px 10px}
.picker-header .tool{
width:32px;height:32px;margin:-2px -5px 0 0}


/* All action accents share the Done palette, including result and tool states. */
:root{
--action-fill:#efd25a;--action-hover:#f3dd7b;--action-pressed:#e2bf42;--action-disabled:#e6d68f}

.primary .button-shape path:not(.echo),#eraser svg{
fill:var(--action-fill)}

.primary:hover .button-shape path:not(.echo),#eraser:hover svg{
fill:var(--action-hover)}

.primary:active:not(:disabled) .button-shape path:not(.echo),#eraser:active:not(:disabled) svg{
fill:var(--action-pressed)}

.primary:disabled .button-shape path:not(.echo),#eraser:disabled svg{
fill:var(--action-disabled)}

#done:disabled{
opacity:1;color:#766b42}


#edit{
display:inline-flex;align-items:center;gap:3px}
#edit .back-mark{
margin-left:0}


/* R14: the same icon-to-label spacing in feed, editor and result actions. */
:root{
--icon-label-gap:8px}

.primary,#choose,#edit,#new-page{
display:inline-flex;align-items:center;justify-content:center;gap:var(--icon-label-gap)}

.primary .button-label,.text-button .button-label{
font:inherit;line-height:inherit;white-space:nowrap}

.text-button .inline-mark{
margin:0;vertical-align:initial}

#edit .back-mark{
margin:0}

.result-links{
gap:12px;flex-wrap:wrap}


/* R16: one title above the paper; one entry below, supplied by the host when embedded. */
#app[data-phase=feed] header{
justify-content:center;height:44px;margin-bottom:12px}

#app[data-phase=feed] #heading{
font-size:25px;line-height:1.15;letter-spacing:-.6px;text-align:center;transform:rotate(-.6deg)}

html[data-hosted=true] #app[data-phase=feed]{
padding-top:54px;min-height:100svh}

@media(max-width:389px){
#app[data-phase=feed] #heading{
font-size:23px}
}


/* R18: move the original warm-yellow action shape, outline and fine echo to the title. */
.title-wash{
display:none;position:absolute;inset:-4px -3px;width:calc(100% + 6px);height:calc(100% + 8px);z-index:-1;pointer-events:none;transform:rotate(-.65deg)}

.title-wash path{
fill:var(--action-fill);stroke:var(--ink);stroke-width:1.3;stroke-linejoin:round;vector-effect:non-scaling-stroke}

.title-wash path:not(.echo){
filter:url(#ui-grain)}

.title-wash .echo{
fill:none;stroke-width:.6;opacity:.75}

#app[data-phase=feed] header{
height:54px;margin-bottom:14px}

#app[data-phase=feed] .title-wash{
display:block}

#app[data-phase=feed] #heading{
cursor:default}

#app[data-phase=feed] #start .button-shape{
display:none}

#app[data-phase=feed] #start{
transform:none;min-height:48px;padding:8px 12px;background:none}

#app[data-phase=feed] #start:hover{
opacity:.8}

/* Feed-only trial: keep animated strokes, hide only the travelling nib overlay. */
#app[data-phase=feed] #nib{
visibility:hidden}


/* R20: navigation reads as a button; the drawing controls receive the space. */
.nav-action{
position:relative;isolation:isolate}

#choose,#edit,#new-page{
font-size:19px;line-height:1.2;min-height:56px;width:240px;max-width:100%;padding:10px 16px;gap:var(--icon-label-gap)}

#choose{
min-width:0;transform:rotate(-.7deg)}

#choose>svg:not(.button-shape),#edit .inline-mark,#new-page .inline-mark{
width:24px;height:24px;flex:0 0 24px;margin:0}

#choose>.button-shape{
inset:0;width:100%;height:100%;flex:none}

.nav-action:hover .button-shape path:not(.echo){
fill:var(--action-hover)}

.nav-action:active .button-shape path:not(.echo){
fill:var(--action-pressed)}

#app[data-phase=edit] header{
height:56px}

.result-links{
flex-direction:column;align-items:center;gap:6px}

#edit,#new-page{
justify-content:center}

#app[data-phase=result] #result-controls{
padding-top:18px}

.toolbar{
display:grid;grid-template-columns:repeat(4,52px) minmax(96px,1fr);gap:6px;padding-top:24px;align-items:center}

.toolbar .tool{
width:52px;height:56px;isolation:isolate;transform:none}

.toolbar #undo,.toolbar #restart{
transform:none}

.toolbar .tool>svg:not(.button-shape){
width:32px;height:32px}

.toolbar .tool>.button-shape{
width:100%;height:100%;inset:0;stroke:none;fill:none}

.toolbar .tool .button-shape path:not(.echo){
fill:var(--paper)}

.toolbar .tool.selected .button-shape path:not(.echo){
fill:var(--action-fill)}

.toolbar .tool:not(:disabled):hover .button-shape path:not(.echo){
fill:var(--action-hover)}

.toolbar .tool:not(:disabled):active .button-shape path:not(.echo){
fill:var(--action-pressed)}

.toolbar .tool.selected::before{
display:none}

.toolbar .tool:not(.selected):not(:disabled):hover{
background:none}

#done{
width:100%;min-width:0;min-height:56px;font-size:21px;line-height:1.2;padding:10px 8px;gap:var(--icon-label-gap);transform:none}

#done .inline-mark{
width:28px;height:28px;flex:0 0 28px}

#editor-controls{
min-height:110px}

@media(max-width:389px){

 .toolbar{
grid-template-columns:repeat(4,minmax(0,1fr));column-gap:8px;row-gap:10px}

 .toolbar .tool{
width:100%}

 #done{
grid-column:1/-1}

 #editor-controls{
min-height:146px}

}


/* R22: single-word result actions, no icons, with a centered Save primary. */
#result-controls{
display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr) minmax(0,1.5fr);gap:12px;align-items:stretch}

#result-controls>button{
display:flex;flex-direction:row;align-items:center;justify-content:center;width:100%;max-width:none;min-width:0;min-height:56px;padding:10px 4px;gap:0;font-size:18px;line-height:1.2;transform:none}

#result-controls .button-label{
display:block;white-space:nowrap;font:inherit;line-height:1.2;text-align:center}

#result-controls #save{
font-size:19px}

#result-controls .nav-action .button-shape path:not(.echo){
fill:var(--paper)}

#result-controls .nav-action:hover .button-shape path:not(.echo){
fill:#fffaf0}

#result-controls .nav-action:active .button-shape path:not(.echo){
fill:#e9dfc9}

@media(max-width:389px){
#result-controls{
gap:8px}
#result-controls>button{
font-size:17px}
#result-controls #save{
font-size:18px}
}


/* R23: equal action geometry, independent of label length. */
#result-controls{
grid-template-columns:repeat(3,minmax(0,1fr))}

@media(max-width:349px){
#result-controls{
width:calc(100% + 20px);margin-left:-10px;gap:10px}
}

/* A restrained print-paper trial, using the unchanged approved 10b fibre asset. */
:root{
--violet:#9c64d0;--feed-accent:#eee45b}

body{
isolation:isolate;position:relative}

body::before,#app::before{
content:"";position:absolute;inset:0;z-index:-1;pointer-events:none;background:url('assets/compiled/print-grain.a51fc5e01be1.webp') repeat;background-size:610px 610px;mix-blend-mode:soft-light;filter:contrast(1.5);opacity:.26}

body::before{
position:fixed;z-index:0}

#app{
z-index:1}

#app::before{
z-index:0}

.field-block{
filter:none}

#app[data-phase=feed] .title-wash path:not(.echo):not(.paper-fibres){
fill:var(--feed-accent)}

.title-wash .paper-fibres{
fill:url(#paper-fibres);stroke:none;filter:none;mix-blend-mode:multiply;opacity:.10}

.paper::after{
content:"";position:absolute;inset:0;z-index:4;pointer-events:none;background:url('assets/compiled/print-grain.a51fc5e01be1.webp') repeat;background-size:610px 610px;mix-blend-mode:multiply;filter:contrast(1.3) brightness(1.18);opacity:.055}


/* cover.css */
/* R25: violet poster title; compact snail paper with a yellow sheet underneath. */
.cover-decoration{
display:none;position:absolute;left:-6px;top:-6px;width:calc(100% + 12px);height:calc(100% + 24px);z-index:-1;pointer-events:none;overflow:visible}

#app[data-phase=feed] .cover-decoration{
display:block}

.cover-yellow{
fill:#eee45b;stroke:#242126;stroke-width:1.1;stroke-linejoin:round;vector-effect:non-scaling-stroke}

.cover-sheet{
fill:#f7f2df;stroke:#242126;stroke-width:1.6;stroke-linejoin:round;vector-effect:non-scaling-stroke}

.cover-fibres{
fill:url(#paper-fibres);stroke:none;mix-blend-mode:multiply;opacity:.08}

.cover-echo{
fill:none;stroke:#242126;stroke-width:.6;opacity:.7;stroke-linecap:round;vector-effect:non-scaling-stroke}

#app[data-phase=feed]{
padding:52px 29px 50px;overflow:hidden;min-height:598px}

#app[data-phase=feed] header{
height:105px;margin:0 0 42px;justify-content:center;align-items:flex-start}

#app[data-phase=feed] .title-wash{
display:none}

#app[data-phase=feed] #heading{
font-size:46px;line-height:1.05;letter-spacing:-1.5px;max-width:260px;text-align:center;white-space:normal;transform:rotate(-1.1deg);-webkit-text-stroke:.35px;text-shadow:none}

/* Keep source coordinates intact: show y=300..950 of the square feed canvases. */
#app[data-phase=feed] .paper{
width:100%;height:auto;aspect-ratio:1000/650;background:transparent;isolation:isolate}

#app[data-phase=feed] .paper canvas{
left:0;right:auto;top:-46.153846%;bottom:auto;width:100%;height:153.846154%;clip-path:inset(30% 0 5% 0)}

#app[data-phase=feed] .paper-mat,#app[data-phase=feed] .paper::after{
display:none}

#app[data-phase=feed] #base,#app[data-phase=feed] #ink{
mix-blend-mode:multiply}

#app[data-phase=feed] #loading{
background:#f7f2df}

#app[data-phase=feed] #feed-controls{
padding-top:32px}

#app[data-phase=feed] #start{
font-size:22px;line-height:1.2;min-height:52px;gap:8px}

#app[data-phase=feed] #start .inline-mark{
width:27px;height:27px}

html[data-hosted=true] #app[data-phase=feed]{
padding-top:68px;min-height:100svh}

@media(max-width:349px){

 #app[data-phase=feed]{
padding:47px 25px 48px;min-height:568px}

 #app[data-phase=feed] header{
height:98px;margin-bottom:46px}

 #app[data-phase=feed] #heading{
font-size:38px;letter-spacing:-1.1px;max-width:220px}

 #app[data-phase=feed] #feed-controls{
padding-top:34px}

}


/* studio.css */
/* R26 local visual system trial. Gameplay and canvas pixel data stay unchanged. */
:root{
--paper:#f7f2df;--paper-bright:#fff9e8;--paper-shade:#e8e0ca}

.studio-backing{
display:none;position:absolute;inset:-6px;width:calc(100% + 12px);height:calc(100% + 12px);pointer-events:none;z-index:-2;overflow:visible}

.studio-backing path{
fill:#eee45b;stroke:var(--ink);stroke-width:1.1;stroke-linejoin:round;vector-effect:non-scaling-stroke}

#app:not([data-phase=feed]) .studio-backing{
display:block}

#app:not([data-phase=feed]) .paper{
background:var(--paper)}

#app:not([data-phase=feed]) #base{
mix-blend-mode:multiply}

#app:not([data-phase=feed]) .paper::after{
filter:grayscale(1) contrast(1.15) brightness(1.25);opacity:.09}

.paper-mat path{
stroke-width:1.55}

.paper-mat .echo{
stroke-width:.6}

.nav-action::after,.primary::after{
content:"";position:absolute;inset:3px 1px;z-index:-1;pointer-events:none;background:url('assets/compiled/print-grain.a51fc5e01be1.webp') repeat;background-size:370px;mix-blend-mode:multiply;filter:grayscale(1) brightness(1.25);opacity:.09;clip-path:polygon(2% 10%,97% 4%,99% 90%,1% 96%)}

#app[data-phase=feed] #start::after{
display:none}

#choose .button-shape path:not(.echo){
fill:var(--paper)}

#choose:hover .button-shape path:not(.echo){
fill:var(--paper-bright)}

#choose:active .button-shape path:not(.echo){
fill:var(--paper-shade)}

.toolbar{
position:relative;isolation:isolate}

.tool-tray{
position:absolute;left:-3px;top:20px;width:calc(100% - 100px);height:64px;z-index:-1;pointer-events:none;overflow:visible}

.tool-tray path{
fill:var(--paper);stroke:var(--ink);stroke-width:1.3;stroke-linejoin:round;vector-effect:non-scaling-stroke}

.tool-tray .echo{
fill:none;stroke-width:.6;opacity:.65}

.toolbar .tool .button-shape path:not(.echo){
fill:none;stroke:none;filter:none}

.toolbar .tool .button-shape .echo{
display:none}

.toolbar .tool.selected .button-shape path:not(.echo){
fill:var(--action-fill);stroke:var(--ink);stroke-width:1.1}

.toolbar .tool:not(:disabled):hover .button-shape path:not(.echo){
fill:var(--action-hover)}

.toolbar .tool:not(:disabled):active .button-shape path:not(.echo){
fill:var(--action-pressed)}

.toolbar .tool:disabled{
opacity:1;color:#a49b95}

.toolbar::after{
content:"";position:absolute;left:0;top:25px;width:calc(100% - 104px);height:54px;z-index:-1;pointer-events:none;background:url('assets/compiled/print-grain.a51fc5e01be1.webp') repeat;background-size:370px;mix-blend-mode:multiply;filter:grayscale(1) brightness(1.25);opacity:.09}

#app[data-phase=result] header{
justify-content:center}

#app[data-phase=result] #heading{
font-size:28px;line-height:1.15;letter-spacing:-.8px;-webkit-text-stroke:.25px;text-shadow:none}

#result-controls .nav-action:hover .button-shape path:not(.echo){
fill:var(--paper-bright)}

#result-controls .nav-action:active .button-shape path:not(.echo){
fill:var(--paper-shade)}

/* The picker is the same paper material, without another colored header panel. */
dialog{
width:364px;max-width:calc(100vw - 26px);padding:22px 18px 18px;border:1.4px solid var(--ink);border-radius:1% 1.4% 1% .7%/.7% 1% .6% 1.1%;box-shadow:7px 8px 0 #eee45b,8px 9px 0 var(--ink);isolation:isolate}

dialog::before{
content:"";position:absolute;inset:0;pointer-events:none;z-index:-1;background:url('assets/compiled/print-grain.a51fc5e01be1.webp') repeat;background-size:610px;mix-blend-mode:multiply;filter:grayscale(1) contrast(1.15) brightness(1.25);opacity:.09}

dialog::backdrop{
background:#332040a6}

.picker-header{
margin:0 0 18px;padding:0;min-height:44px;align-items:center;background:none;clip-path:none}

.picker-header h2{
font-size:28px;line-height:1.1;letter-spacing:-.7px}

.picker-header .tool{
width:44px;height:44px;flex:0 0 44px;margin:-6px -8px -6px 0}

#page-grid{
gap:18px 12px}

.thumb{
background:var(--paper);border-width:1.2px}

.thumb canvas{
mix-blend-mode:multiply}

.thumb::after{
content:"";position:absolute;inset:0;pointer-events:none;background:url('assets/compiled/print-grain.a51fc5e01be1.webp') repeat;background-size:370px;mix-blend-mode:multiply;filter:grayscale(1) brightness(1.25);opacity:.07}

.page-option span{
font-size:13px;line-height:1.2;min-height:38px;padding-top:9px}

.page-option[aria-pressed=true] .thumb{
outline:1px solid var(--ink);outline-offset:2px}

.page-option small{
z-index:1;color:var(--ink)}

@media(max-width:389px){
.tool-tray{
width:calc(100% + 6px)}
.toolbar::after{
width:100%}
}

@media(max-width:349px){
dialog{
padding:20px 16px 16px}
#page-grid{
grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 16px}
.page-option span{
font-size:14px;min-height:34px}
.picker-header h2{
font-size:27px}
}


/* paper-material.css */
/* R28: keep the R26 editor layout and frame; align its paper with the cover. */
#app[data-phase=edit] .paper{
background:#f7f2df}

#app[data-phase=edit] .paper-mat path:not(.echo){
fill:#f7f2df}

#app[data-phase=edit] .paper::after{
background-size:370px 370px;filter:grayscale(1) contrast(1.15) brightness(1.25);opacity:.09;pointer-events:none}


/* stable-layout.css */
/* Stable edit/result positions: same header, paper and reserved action region. */
:root{
--studio-header-height:56px;--studio-footer-height:110px;--result-actions-offset:24px}

#app[data-phase=edit] header,#app[data-phase=result] header{
height:var(--studio-header-height);margin-bottom:10px}

#editor-controls{
min-height:var(--studio-footer-height)}

#app[data-phase=result] #result-controls{
min-height:var(--studio-footer-height);padding-top:var(--result-actions-offset);grid-template-rows:56px;align-content:start;align-items:start}

#app[data-phase=result] #result-controls>button{
height:56px}

#app[data-phase=result] .paper::after{
background-size:370px 370px;filter:grayscale(1) contrast(1.15) brightness(1.25);opacity:.09}

/* Every word shares one size, tracking and baseline; line breaks are explicit. */
#app[data-phase=feed] #heading{
font-size:46px;line-height:1.05;letter-spacing:-.5px;white-space:pre-line;transform:none}

@media(max-width:389px){
:root{
--studio-footer-height:146px;--result-actions-offset:90px}
}

@media(max-width:349px){
#app[data-phase=feed] #heading{
font-size:38px}
}


/* collage.css */
/* Independent cover style study; entering the game keeps the R29 editor. */
#collage-preview{
display:none;position:relative;width:100%;aspect-ratio:1}

#collage-base,#collage-ink{
position:absolute;inset:0;display:block;width:100%;height:100%;pointer-events:none}

#collage-ink path{
fill:none;stroke:#252c26;stroke-width:7.5;stroke-linecap:round;stroke-linejoin:round}

html:has(#app[data-phase=feed]),body:has(#app[data-phase=feed]),#app[data-phase=feed]{
background:#f65b0a}

#app[data-phase=feed] .field-block{
fill:#f65b0a}

#app[data-phase=feed]{
padding:34px 18px 26px;color:#252c26;min-height:598px}

#app[data-phase=feed] #collage-preview{
display:block}

#app[data-phase=feed] .paper{
display:none}

#app[data-phase=feed] header{
height:100px;margin:0 0 16px}

#app[data-phase=feed] #heading{
max-width:290px;font-size:46px;line-height:1.05;letter-spacing:-.5px;transform:none;white-space:pre-line}

#app[data-phase=feed] #feed-controls{
padding-top:16px}

#app[data-phase=feed] #start{
font-size:21px;min-height:52px;min-width:204px;gap:8px;padding:10px 20px 8px}

#app[data-phase=feed] #start .button-shape{
display:block}

#app[data-phase=feed] #start .button-shape path:not(.echo){
fill:#f7f2df}

#app[data-phase=feed] #start:hover .button-shape path:not(.echo){
fill:#fff9e8}

#app[data-phase=feed] #start:active .button-shape path:not(.echo){
fill:#e8e0ca}

html[data-hosted=true] #app[data-phase=feed]{
padding-top:38px;padding-bottom:12px;min-height:100svh}

@media(max-width:349px){
#app[data-phase=feed]{
padding:46px 14px 54px;min-height:560px}
#app[data-phase=feed] header{
height:84px;margin-bottom:12px}
#app[data-phase=feed] #heading{
font-size:38px;max-width:260px}
}


/* print-studio.css */
/* R31: one print-poster palette, original black line drawing and interaction geometry. */
:root{
--ink:#252c26;--poster:#f65b0a;--panel:#6d92f1;--panel-light:#85a5f7;--panel-pressed:#5c7fd3;--paper:#f7f2df;--paper-bright:#fff9e8;--paper-shade:#e8e0ca;--action-fill:var(--paper);--action-hover:var(--paper-bright);--action-pressed:var(--paper-shade);--action-disabled:#e9dfc4}

html,body,#app{
background:var(--poster)}

#scene-blocks .field-block{
fill:var(--poster)}

#collage-portrait{
position:absolute;inset:0;display:block;width:100%;height:100%;pointer-events:none;clip-path:inset(0 0 66.666666% 0)}

#collage-preview:not([data-ready=true]){
visibility:hidden}

#app:not([data-phase=feed]) .studio-backing{
display:none}

#app:not([data-phase=feed]) .paper-mat{
inset:-3%;width:106%;height:106%}

#app:not([data-phase=feed]) .paper-mat path.frame-band{
fill:var(--panel);stroke:var(--ink);stroke-width:1.35;vector-effect:non-scaling-stroke}

#app:not([data-phase=feed]) .paper-mat path.frame-inner{
fill:none;stroke:var(--ink);stroke-width:1.15;vector-effect:non-scaling-stroke}

#app:not([data-phase=feed]) .paper-mat .echo{
fill:none;stroke:var(--ink);stroke-width:.55;opacity:.65;vector-effect:non-scaling-stroke}

#app:not([data-phase=feed]) .paper{
background:var(--paper)}

#choose{
width:224px;font-size:18px;transform:none}

#choose .button-shape path:not(.echo){
fill:var(--panel)}

#choose:hover .button-shape path:not(.echo){
fill:var(--panel-light)}

#choose:active .button-shape path:not(.echo){
fill:var(--panel-pressed)}

.tool-tray{
top:20px;height:64px}

.tool-tray path:not(.echo){
fill:var(--panel);stroke:var(--ink);stroke-width:1.35}

.toolbar .tool.selected .button-shape path:not(.echo){
fill:var(--paper);stroke-width:1.25}

.toolbar .tool:not(:disabled):hover .button-shape path:not(.echo){
fill:var(--paper-bright)}

.toolbar .tool:not(:disabled):active .button-shape path:not(.echo){
fill:var(--paper-shade)}

.toolbar .tool:disabled{
color:#4d5b76;opacity:1}

#eraser>svg:not(.button-shape){
fill:none}

#done:disabled{
color:#756c57;opacity:1}

#done .button-shape path:not(.echo),#save .button-shape path:not(.echo){
fill:var(--paper)}

#done:not(:disabled):hover .button-shape path:not(.echo),#save:hover .button-shape path:not(.echo){
fill:var(--paper-bright)}

#done:not(:disabled):active .button-shape path:not(.echo),#save:active .button-shape path:not(.echo){
fill:var(--paper-shade)}

#result-controls .nav-action .button-shape path:not(.echo){
fill:var(--panel)}

#result-controls .nav-action:hover .button-shape path:not(.echo){
fill:var(--panel-light)}

#result-controls .nav-action:active .button-shape path:not(.echo){
fill:var(--panel-pressed)}

#app[data-phase=result] #heading{
transform:none;letter-spacing:-.5px}

dialog{
background:var(--panel);border-color:var(--ink);box-shadow:none}

dialog::backdrop{
background:#252c268c}

.thumb{
border-radius:0;transform:none;background:var(--paper);border-color:var(--ink)}

.page-option:nth-child(even) .thumb{
transform:none}

.page-option[aria-pressed=true] .thumb{
outline:0;outline-offset:0;transform:scale(1.12)}

.page-option span{
font-size:14px;padding-top:10px}

.page-option small{
background:none;padding:0}

.picker-header .tool:hover{
background:#f7f2df44;border-radius:0}

@media(max-width:349px){
#choose{
width:224px;font-size:18px}
}


/* R38: clearer 12% selection growth; same timing, no bounce or extra outline. */
.page-option .thumb{
transition:transform 160ms cubic-bezier(.22,.61,.36,1);transform-origin:50% 50%}

.page-option[aria-pressed=true] .thumb{
animation:base-select-grow 160ms cubic-bezier(.22,.61,.36,1)}

@keyframes base-select-grow{
from{
transform:scale(1)}
to{
transform:scale(1.12)}
}

@media(prefers-reduced-motion:reduce){
.page-option .thumb{
animation:none!important;transition:none!important}
}


/* editor-refinement.css */
/* R32: the drawing is the focus. Color is reserved for controls, not its frame. */
#app:not([data-phase=feed]) .paper-mat{
inset:-6px;width:calc(100% + 12px);height:calc(100% + 12px)}

#app:not([data-phase=feed]) .paper-mat path:not(.echo){
fill:var(--paper);stroke:var(--ink);stroke-width:1.3;vector-effect:non-scaling-stroke}

#app:not([data-phase=feed]) .paper-mat .echo{
fill:none;stroke:var(--ink);stroke-width:.5;opacity:.5;vector-effect:non-scaling-stroke}

#choose{
width:214px;min-height:52px;height:52px;font-size:18px;line-height:1.2;padding:10px 12px;gap:8px;transform:none}

#choose .button-shape path:not(.echo){
fill:var(--paper);stroke-width:1.15}

#choose .button-shape .echo{
display:none}

#choose:hover .button-shape path:not(.echo){
fill:var(--paper-bright)}

#choose:active .button-shape path:not(.echo){
fill:var(--paper-shade)}

#choose>svg:not(.button-shape){
width:23px;height:25px;flex-basis:23px;stroke-width:1.65}

#choose::after{
opacity:.055}

.toolbar::after{
display:none}

.toolbar .tool{
color:var(--ink);background:none}

.toolbar .tool .button-shape path:not(.echo){
fill:none;stroke:none;filter:none}

.toolbar .tool.selected .button-shape path:not(.echo){
fill:var(--panel);stroke:var(--ink);stroke-width:1.2}

.toolbar .tool:not(.selected):not(:disabled):hover .button-shape path:not(.echo){
fill:var(--paper);stroke:var(--ink);stroke-width:1.1}

.toolbar .tool.selected:not(:disabled):hover .button-shape path:not(.echo){
fill:var(--panel-light)}

.toolbar .tool:not(:disabled):active .button-shape path:not(.echo){
fill:var(--paper-shade);stroke:var(--ink);stroke-width:1.1}

.toolbar .tool>svg:not(.button-shape){
width:32px;height:32px;stroke-width:1.8;fill:none}

.toolbar .tool:disabled{
color:var(--ink);opacity:.4}

#done{
gap:0;padding:10px 12px;font-size:21px}

#done .button-shape path:not(.echo){
stroke-width:1.2}

#done .button-shape .echo{
display:none}

#done::after{
opacity:.055}

@media(max-width:349px){
#choose{
width:214px;font-size:18px}
}

/* Match the curved Undo arrow's optical weight to the taller pen and bin. */
.toolbar #undo>svg:not(.button-shape){
width:36px;height:36px;stroke-width:1.65}


/* detail-refinement.css */
/* R33: these are distinct controls with distinct frame requirements. */
#choose,#choose:hover,#choose:active{
background:none;border:0;box-shadow:none}

#choose::before,#choose::after{
display:none;content:none}

#choose:hover{
opacity:.78}

#choose:active{
opacity:.62}

/* Same unadorned contour, joins, and stroke weight as Done. Preserve colors. */
#result-controls .button-shape .echo{
display:none}

#result-controls .button-shape path:not(.echo){
stroke-width:1.2}


/* host-fit.css */
/* R39: use the actual game viewport; the surrounding system owns its entry. */
html[data-hosted=true] #feed-controls{
display:none!important}

html[data-hosted=true] #app{
min-height:100svh}

html[data-hosted=true] #app[data-phase=feed]{
padding-top:28px;padding-bottom:28px;min-height:100svh}

/* Reserve the same space on both sides of the full viewport. The real 402px
   host rail starts at x=350; a centered 294px grid ends at x=348. */
html[data-hosted=true] #app[data-phase=feed] header,
html[data-hosted=true] #app[data-phase=feed] #collage-preview{
width:min(100%,318px,calc(100vw - 108px));margin-inline:auto}

body{
height:100svh;min-height:100svh;overflow:hidden}

#app{
position:absolute;left:50%;top:50%;flex-shrink:0;transform:translate(-50%,-50%) scale(var(--viewport-scale,1));transform-origin:center}


/* startup.css */
/* Only present while an optional base is still loading or can be retried. */
.thumb .asset-state{
position:absolute;inset:0;display:grid;place-items:center;padding:8px;font:14px/1.2 FaxPrint,monospace;text-align:center;color:var(--ink);pointer-events:none}

.thumb .asset-state[hidden]{
display:none}

.page-option[aria-busy=true] .thumb canvas{
opacity:0}

.page-option[data-load=error] .thumb canvas{
opacity:0}


/* editor-balance.css */
/* Center the visible editor/result group, rather than a tall padded app box. */
#app[data-phase=edit],#app[data-phase=result],
html[data-hosted=true] #app[data-phase=edit],
html[data-hosted=true] #app[data-phase=result]{
min-height:0;height:auto;padding-top:0;padding-bottom:0}

#app[data-phase=edit] header,#app[data-phase=result] header{
height:32.2px;min-height:0;margin-bottom:22px}

#choose{
width:44px;min-width:44px;max-width:44px;height:44px;min-height:44px;padding:0;gap:0;flex-shrink:0;transform:none;align-items:center;justify-content:center}

#choose>svg:not(.button-shape){
width:32.2px;height:32.2px;flex:0 0 32.2px;stroke-width:1.75;stroke-linecap:square;stroke-linejoin:miter}

#editor-controls{
min-height:0}

#app[data-phase=result] #result-controls{
height:80px;min-height:80px;padding-top:26px;grid-template-rows:56px;overflow:visible}

#status{
top:calc(100% + 10px);bottom:auto}

/* Preserve the paper position when the editor tools wrap, while keeping the
   result buttons the same distance from the paper on narrow screens. */
@media(max-width:389px){
#app[data-phase=result] #result-controls{
height:146px;min-height:146px}
}

/* One full-viewport paper grain; shrinking the content must not create a seam. */
#app[data-phase]{
background:transparent}

#app::before{
display:none}

#scene-blocks{
display:none}

/* User review: lower the standby slightly; lift both drawing phases together
   to balance the visual weight of the bottom controls. */
#app[data-phase=feed]>header,
#app[data-phase=feed] #collage-preview,
#app[data-phase=feed] #feed-controls{
transform:translateY(12px)}

#app[data-phase=edit],#app[data-phase=result]{
top:calc(50% - 10px)}


@font-face{
font-family:FloraJP;src:url("./assets/flora-jp.woff");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}
body,button,input,textarea,select{
font-family:FloraJP,system-ui,sans-serif}
h1,h2,h3{
font-family:FloraJP,system-ui,sans-serif}
html[lang=ja]{
line-break:strict}
`,t1=`<svg class="filter-defs" aria-hidden="true"><defs><pattern id="paper-fibres" patternUnits="userSpaceOnUse" width="370" height="370"><image href="assets/compiled/print-grain.a51fc5e01be1.webp" width="370" height="370"/></pattern><filter id="print-edge"><feTurbulence type="fractalNoise" baseFrequency=".07" numOctaves="2" seed="5" result="noise"/><feDisplacementMap in="SourceGraphic" in2="noise" scale=".7" xChannelSelector="R" yChannelSelector="G"/></filter><filter id="print-grain"><feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="3" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/></filter><filter id="ui-grain"><feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="2" seed="9"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope=".07"/></feComponentTransfer><feComposite in2="SourceGraphic" operator="in"/><feBlend in2="SourceGraphic" mode="multiply"/></filter></defs></svg>
<main id="app" data-phase="feed" aria-label="\u63CF\u304D\u8DB3\u3057\u30DF\u30FC\u30E0\u306E\u304A\u7D75\u63CF\u304D\u753B\u9762">
  <svg id="scene-blocks" viewBox="0 0 390 598" preserveAspectRatio="none" aria-hidden="true"><path class="field-block" d="M0 0H390V598H0Z"/></svg>

  <header><svg class="title-wash" viewBox="0 0 200 50" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path d="M4 6Q51 2 104 5T196 4L198 43Q149 48 99 45T3 47Q1 24 4 6Z"/><path class="paper-fibres" d="M4 6Q51 2 104 5T196 4L198 43Q149 48 99 45T3 47Q1 24 4 6Z"/><path class="echo" d="M7 48Q49 46 81 48M198 9l1 30M6 2l52 1"/></svg><h1 id="heading">\u63CF\u304D\u8DB3\u3057\u30DF\u30FC\u30E0</h1><button id="choose" hidden disabled class="text-button nav-action" aria-haspopup="dialog" aria-label="\u4F5C\u54C1\u4E00\u89A7"><svg class="gallery-mark" viewBox="0 0 28 28" aria-hidden="true"><path d="M4 4H11V11H4Z M17 4H24V11H17Z M4 17H11V24H4Z M17 17H24V24H17Z"/></svg></button></header>
  <div id="collage-preview" aria-hidden="true"><canvas id="collage-base" width="1254" height="1254"></canvas><img id="collage-portrait" src="assets/compiled/grid-bald.cd5e53797634.webp" alt=""><svg id="collage-ink" viewBox="0 0 1254 1254"></svg></div>
  <div id="paper" class="paper">
    <svg class="cover-decoration" viewBox="0 0 342 230" preserveAspectRatio="none" aria-hidden="true"><path class="cover-yellow" d="M0 21L324 5L342 219L16 230Z"/><path class="cover-sheet" d="M7 5Q171 9 334 2L336 105L333 210Q172 207 4 214L8 106Z"/><path class="cover-fibres" d="M7 5Q171 9 334 2L336 105L333 210Q172 207 4 214L8 106Z"/><path class="cover-echo" d="M12 0Q120 3 202 0M339 109L337 202M14 219Q125 212 220 216"/></svg>
    <svg class="studio-backing" viewBox="0 0 342 342" preserveAspectRatio="none" aria-hidden="true"><path d="M1 13L328 4L341 336L15 343Z"/></svg>
    <svg class="paper-mat" viewBox="0 0 342 342" preserveAspectRatio="none" aria-hidden="true"><path d="M3 5Q82 1 163 4T338 3Q341 89 338 167T340 339Q257 336 174 340T3 338Q5 251 2 169T3 5Z"/><path class="echo" d="M5 0Q76 2 146 0M341 23Q338 91 341 129M337 342Q288 339 243 342M0 222Q3 268 1 320"/></svg>
    <canvas id="base" width="1000" height="1000" aria-hidden="true"></canvas>
    <canvas id="ink" width="1000" height="1000" tabindex="0" role="img" aria-label="\u597D\u304D\u306A\u5834\u6240\u306B\u63CF\u3051\u307E\u3059\u3002P\u3067\u30DA\u30F3\u3001E\u3067\u6D88\u3057\u30B4\u30E0\u3001\u2318\u307E\u305F\u306FCtrl\uFF0BZ\u3067\u5143\u306B\u623B\u3057\u307E\u3059\u3002\u77E2\u5370\u30AD\u30FC\u3068\u30B9\u30DA\u30FC\u30B9\u3067\u3082\u63CF\u3051\u307E\u3059\u3002"></canvas>
    <canvas id="intro" width="1000" height="1000" aria-hidden="true"></canvas>
    <svg id="nib" viewBox="0 0 40 68" aria-hidden="true"><path d="M16 3h12l-1 46-6 16-6-16Z" fill="#ffffff" stroke="#22211c" stroke-width="2"/><path d="m16 48 5 16 6-16Z" fill="#22211c"/><path d="M17 7h9v36h-9Z" fill="#ffffff"/></svg>
    <span id="keyboard-cursor" hidden></span>
    <div id="loading" role="status">\u30A4\u30F3\u30AF\u3092\u6E96\u5099\u4E2D\u2026</div>
  </div>
  <section id="feed-controls" class="actions" hidden><button id="start" disabled class="primary"><span class="button-label">\u30BF\u30C3\u30D7\u3067\u30B9\u30BF\u30FC\u30C8</span><svg class="inline-mark" viewBox="0 0 26 26" aria-hidden="true"><path d="M4 22Q12 14 21 5M10 5l11-.5.3 12"/></svg></button></section>
  <section id="editor-controls" hidden>

    <div class="toolbar" role="toolbar" aria-label="\u304A\u7D75\u63CF\u304D\u30C4\u30FC\u30EB">
      <button id="pen" class="tool selected" aria-label="\u30DA\u30F3" aria-pressed="true" title="\u30DA\u30F3\uFF08P\uFF09"><svg class="button-shape" viewBox="0 0 52 56" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><path d="M26 4C40 3 49 13 48 27C49 42 39 52 25 51C11 52 3 42 4 28C3 15 12 4 26 4Z"/></svg><svg class="tool-mark" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 16Q10 10 16 4L21 9Q14 15 8 21L3 22Z M13 7L18 12 M4 16L8 21"/></svg></button>
      <button id="eraser" class="tool" aria-label="\u6D88\u3057\u30B4\u30E0" aria-pressed="false" title="\u6D88\u3057\u30B4\u30E0\uFF08E\uFF09"><svg class="button-shape" viewBox="0 0 52 56" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><path d="M26 4C40 3 49 13 48 27C49 42 39 52 25 51C11 52 3 42 4 28C3 15 12 4 26 4Z"/></svg><svg class="tool-mark" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 13Q9 8 14 4L21 10L11 21H8L3 16Z M7 10L14 17 M11 21L21 21"/></svg></button>
      <button id="undo" class="tool" aria-label="\u5143\u306B\u623B\u3059" title="\u5143\u306B\u623B\u3059\uFF08\u2318/Ctrl Z\uFF09"><svg class="button-shape" viewBox="0 0 52 56" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><path d="M26 4C40 3 49 13 48 27C49 42 39 52 25 51C11 52 3 42 4 28C3 15 12 4 26 4Z"/></svg><svg class="tool-mark" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5L3 10L8 15 M3 10Q8 9 14 10C22 11 21 21 14 21"/></svg></button>
      <button id="redo" hidden aria-hidden="true" tabindex="-1" class="tool" aria-label="\u3084\u308A\u76F4\u3059" title="\u3084\u308A\u76F4\u3059\uFF08\u2318/Ctrl Shift Z\uFF09"><svg viewBox="0 0 24 24"><path d="m16 5 5 5-5 5M21 10H10a6 6 0 0 0 0 12" transform="translate(0 -2)"/></svg></button>
      <button id="restart" class="tool" aria-label="\u3059\u3079\u3066\u6D88\u3059" title="\u3059\u3079\u3066\u6D88\u3059\uFF08\u5143\u306B\u623B\u305B\u307E\u3059\uFF09"><svg class="button-shape" viewBox="0 0 52 56" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><path d="M26 4C40 3 49 13 48 27C49 42 39 52 25 51C11 52 3 42 4 28C3 15 12 4 26 4Z"/></svg><svg class="tool-mark" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7Q12 6 21 7 M9 6L9 3L16 3L16 6 M6 8L7 21Q12 23 18 21L19 8 M10 11L10.5 18 M15 11L14.5 18"/></svg></button>
      <button id="done" class="primary compact"><span class="button-label">\u5B8C\u6210</span></button>
    </div>
  </section>
  <section id="result-controls" class="actions" hidden><button id="edit" class="text-button nav-action" aria-label="\u7D9A\u3051\u308B"><svg class="button-shape" viewBox="0 0 200 50" preserveAspectRatio="none" aria-hidden="true"><path d="M4 6Q51 2 104 5T196 4L198 43Q149 48 99 45T3 47Q1 24 4 6Z"/><path class="echo" d="M7 48Q49 46 81 48M198 9l1 30M6 2l52 1"/></svg><span class="button-label">\u7D9A\u3051\u308B</span></button><button id="save" class="primary" aria-label="\u4FDD\u5B58"><span class="button-label">\u4FDD\u5B58</span></button><button id="new-page" class="text-button nav-action" aria-label="\u65B0\u898F"><svg class="button-shape" viewBox="0 0 200 50" preserveAspectRatio="none" aria-hidden="true"><path d="M4 6Q51 2 104 5T196 4L198 43Q149 48 99 45T3 47Q1 24 4 6Z"/><path class="echo" d="M7 48Q49 46 81 48M198 9l1 30M6 2l52 1"/></svg><span class="button-label">\u65B0\u898F</span></button></section>
  <div id="status" role="status" aria-live="polite"></div>
  <dialog id="picker" aria-labelledby="picker-title"><div class="picker-header"><h2 id="picker-title">\u5143\u306E\u7D75\u3092\u9078\u307C\u3046</h2><button id="close-picker" class="tool" aria-label="\u4E00\u89A7\u3092\u9589\u3058\u308B"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 4 14 16M19 4 5 19"/></svg></button></div><div id="page-grid"></div></dialog>
</main>
<noscript>\u304A\u7D75\u63CF\u304D\u306B\u306FJavaScript\u3092\u6709\u52B9\u306B\u3057\u3066\u304F\u3060\u3055\u3044\u3002</noscript>`,nf={"\u597D\u304D\u306A\u5834\u6240\u306B\u63CF\u3051\u307E\u3059\u3002P\u3067\u30DA\u30F3\u3001E\u3067\u6D88\u3057\u30B4\u30E0\u3001\u2318\u307E\u305F\u306FCtrl\uFF0BZ\u3067\u5143\u306B\u623B\u3057\u307E\u3059\u3002\u77E2\u5370\u30AD\u30FC\u3068\u30B9\u30DA\u30FC\u30B9\u3067\u3082\u63CF\u3051\u307E\u3059\u3002":"LABEL_1","\u304A\u7D75\u63CF\u304D\u306B\u306FJavaScript\u3092\u6709\u52B9\u306B\u3057\u3066\u304F\u3060\u3055\u3044\u3002":"LABEL_2",\u63CF\u304D\u8DB3\u3057\u30DF\u30FC\u30E0\u306E\u304A\u7D75\u63CF\u304D\u753B\u9762:"LABEL_3",\u4E00\u89A7\u3092\u9589\u3058\u308B:"LABEL_4","\u30A4\u30F3\u30AF\u3092\u6E96\u5099\u4E2D\u2026":"LABEL_5",\u4F5C\u54C1\u4E00\u89A7:"LABEL_6",\u304A\u7D75\u63CF\u304D\u30C4\u30FC\u30EB:"LABEL_7",\u3059\u3079\u3066\u6D88\u3059:"LABEL_8",\u30BF\u30C3\u30D7\u3067\u30B9\u30BF\u30FC\u30C8:"LABEL_9",\u5143\u306E\u7D75\u3092\u9078\u307C\u3046:"LABEL_10",\u7D9A\u3051\u308B:"LABEL_11",\u6D88\u3057\u30B4\u30E0:"LABEL_12",\u4FDD\u5B58:"LABEL_13",\u5B8C\u6210:"LABEL_14",\u5143\u306B\u623B\u3059:"LABEL_15",\u3084\u308A\u76F4\u3059:"LABEL_16",\u65B0\u898F:"LABEL_17",\u30DA\u30F3:"LABEL_18",\u63CF\u304D\u8DB3\u3057\u30DF\u30FC\u30E0:"GAME_TITLE"};function n1(e,t){let n=r=>t[nf[r]]??r;for(let r of e.querySelectorAll("*")){for(let o of["aria-label","alt","title","placeholder"])r.hasAttribute(o)&&r.setAttribute(o,n(r.getAttribute(o)));for(let o of r.childNodes)o.nodeType===Node.TEXT_NODE&&nf[o.data.trim()]&&(o.data=n(o.data.trim()))}}async function r1(e,t){let n=Object.fromEntries((t.texts||[]).map(o=>[o.id,o.value]));for(let[o,i]of Object.entries({lang:"ja"}))document.documentElement.setAttribute(o,i);for(let[o,i]of Object.entries({}))document.body.setAttribute(o,i);document.title=n.GAME_TITLE||"\u63CF\u304D\u8DB3\u3057\u30DF\u30FC\u30E0",e.setAttribute("aria-label",document.title);let r=document.createElement("style");r.textContent=e1,e.appendChild(r),rf(e,t1),n1(e,n),await async function(){var vu;function i({button:s,enabled:d,capture:y,filename:w,notice:L,messages:_}){let N=/iPhone|iPad|iPod/.test(navigator.userAgent)||navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1,T=!1,S=0,j=null,A=null,U=null,F=_;function Re(de){return new Promise((_e,oe)=>{let pe=setTimeout(()=>oe(new Error("Image preparation timed out")),1e4);try{de.toBlob(be=>{clearTimeout(pe),be?_e(be):oe(new Error("Empty image"))},"image/png")}catch(be){clearTimeout(pe),oe(be)}})}function R(){j&&(URL.revokeObjectURL(j),j=null),A=null}function X(){S++,T=!1,s.disabled=!1,R(),U==null||U.querySelector("img").removeAttribute("src")}function xt(){if(U)return U;let de=document.createElement("style");de.textContent=`
#image-export{position:fixed;inset:0;margin:auto;box-sizing:border-box;width:350px;max-width:calc(100vw - 32px);max-height:calc(100svh - 32px);max-height:calc(100dvh - 32px);overflow:auto;padding:16px;background:var(--paper,#f7f2df);color:var(--ink,#252c26);border:1.5px solid currentColor;border-radius:4px;box-shadow:4px 4px 0 #252c2644}
#image-export::before{display:none}#image-export::backdrop{background:#252c2688}
#image-export .export-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}
#image-export h2{font:24px/1.15 var(--hand,sans-serif);margin:0}
#image-export .export-close{flex:0 0 44px;width:44px;height:44px;border:1px solid currentColor;display:grid;place-items:center;font:24px/1 sans-serif}
#image-export .export-preview{display:block;width:100%;height:auto;aspect-ratio:1;max-height:54svh;max-height:54dvh;object-fit:contain;background:#fff;-webkit-touch-callout:default;user-select:auto}
#image-export p{font:14px/1.4 var(--print,sans-serif);margin:12px 0 0}
#image-export .export-actions{display:flex;gap:12px;margin-top:12px}
#image-export .export-action{flex:1;min-height:44px;border:1px solid currentColor;padding:8px 12px;font:16px/1.2 var(--print,sans-serif);touch-action:manipulation}
#image-export [hidden]{display:none!important}`,document.head.append(de),U=document.createElement("dialog"),U.id="image-export",U.setAttribute("aria-labelledby","image-export-title");let _e=document.createElement("div");_e.className="export-heading";let oe=document.createElement("h2");oe.id="image-export-title",oe.textContent=F.title;let pe=document.createElement("button");pe.className="export-close",pe.type="button",pe.textContent="\xD7",pe.setAttribute("aria-label",F.close),pe.onclick=()=>U.close(),_e.append(oe,pe);let be=document.createElement("img");be.className="export-preview",be.alt=F.alt,be.hidden=!0;let Dt=document.createElement("p");Dt.className="export-status",Dt.setAttribute("role","status");let zn=document.createElement("div");zn.className="export-actions";let Qt=document.createElement("button");Qt.className="export-action export-share",Qt.type="button",Qt.textContent=F.share,Qt.hidden=!0;let Pn=document.createElement("button");return Pn.className="export-action export-retry",Pn.type="button",Pn.textContent=F.retry,Pn.hidden=!0,Pn.onclick=()=>wo(),Qt.onclick=async()=>{if(!A||T)return;let gl=S;T=!0,Qt.disabled=!0;try{await navigator.share({files:[A],title:F.title}),gl===S&&(Dt.textContent=F.hint)}catch(vl){gl===S&&(Dt.textContent=(vl==null?void 0:vl.name)==="AbortError"?F.hint:F.shareError)}finally{gl===S&&(T=!1,Qt.disabled=!1)}},zn.append(Qt,Pn),U.append(_e,be,Dt,zn),e.append(U),U.addEventListener("close",X),U}async function wo(){let de=xt(),_e=++S;R(),T=!0;let oe=de.querySelector("img"),pe=de.querySelector(".export-status"),be=de.querySelector(".export-share"),Dt=de.querySelector(".export-retry");oe.hidden=!0,oe.removeAttribute("src"),be.hidden=!0,be.disabled=!1,Dt.hidden=!0,pe.textContent=F.preparing,de.open||de.showModal();try{let zn=await Re(y());if(_e!==S||!de.open||(j=URL.createObjectURL(zn),A=new File([zn],w(),{type:"image/png"}),oe.src=j,await oe.decode(),_e!==S||!de.open))return;oe.hidden=!1;try{be.hidden=!(typeof navigator.share=="function"&&typeof navigator.canShare=="function"&&navigator.canShare({files:[A]}))}catch{be.hidden=!0}pe.textContent=be.hidden?F.hold:F.hint}catch{_e===S&&de.open&&(R(),pe.textContent=F.error,Dt.hidden=!1)}finally{_e===S&&(T=!1,s.disabled=!1)}}s.onclick=async()=>{if(!(!d()||T)){if(N){wo();return}T=!0,s.disabled=!0;try{let de=await Re(y()),_e=URL.createObjectURL(de),oe=document.createElement("a");oe.href=_e,oe.download=w(),oe.hidden=!0,e.append(oe),oe.click(),oe.remove(),setTimeout(()=>URL.revokeObjectURL(_e),1e4)}catch{L(F.error)}finally{T=!1,s.disabled=!1}}}}var l={snail:{label:"\u80CC\u4E2D\u306B\u5BB6",anchors:[[330,779],[650,783]],paths:["M330 779L330 575L488 448L650 575L650 783","M330 575L650 575","M450 783L450 680Q480 666 510 680L510 783","M385 625L420 625L420 661L385 661Z","M555 625L591 625L591 661L555 661Z","M550 496L550 455L581 455L581 523"]},head:{label:"\u5C0F\u3055\u306A\u738B\u51A0",anchors:[],paths:["M400 425L387 326L453 369L500 278L552 369L616 326L603 425Q505 441 400 425Z","M405 401Q500 416 600 401","M489 369L501 351L514 369L502 385Z"]},wings:{label:"\u30C8\u30FC\u30B9\u30C8\u306E\u7FFC",anchors:[[465,397],[466,653],[535,397],[535,653]],paths:["M465 397Q427 355 397 366C407 311 339 293 315 328C260 292 214 350 247 389L244 626Q244 657 276 658L466 653","M535 397Q574 355 607 366C593 310 662 292 688 328C738 294 789 350 756 389L758 626Q757 656 727 658L535 653","M441 415Q416 391 382 400C390 347 345 342 325 366Q280 337 275 381L273 625L440 625","M559 415Q586 391 619 400C610 346 658 342 678 366Q722 337 729 381L728 625L560 625","M322 462L322 463","M398 550L398 551","M605 472L605 473","M690 561L690 562"]},legs:{label:"\u5927\u304D\u306A\u30BA\u30DC\u30F3\u3068\u5C0F\u3055\u306A\u9774",anchors:[[376,563],[619,563]],paths:["M376 563L352 795L455 795L498 657L548 795L646 795L619 563","M360 795L345 814L317 819Q306 838 334 839L454 838L454 795","M551 795L551 838L670 838Q698 833 681 818L650 813L638 795","M498 570L498 623","M373 769L462 769","M540 769L641 769"]},cat:{label:"\u9B5A\u306E\u3057\u3063\u307D",anchors:[[500,504],[500,651]],paths:["M500 504C604 496 680 512 725 542L839 470L803 576L844 675L725 610C653 650 588 662 500 651","M725 542Q751 575 725 610","M753 559L813 501","M754 589L814 645","M569 542Q597 563 569 584","M623 566Q649 588 623 610"]},lift:{label:"\u732B\u306E\u982D\u4E0A\u306E\u30D0\u30FC\u30D9\u30EB",anchors:[],paths:["M274 482L754 482L754 498L274 498Z","M226 398L273 398L273 593L226 593Z","M190 429L226 429L226 562L190 562Z","M754 398L802 398L802 593L754 593Z","M802 430L838 430L838 562L802 562Z"]},cage:{label:"\u304A\u308A\u306E\u4E2D\u306E\u5C0F\u3055\u306A\u304A\u3070\u3051",anchors:[],paths:["M474 653L476 510C476 447 555 447 555 510L557 653L535 633L515 654L494 634Z","M498 511L498 520","M535 511L535 520","M511 551Q515 540 521 551Q526 565 517 572Q508 564 511 551Z"]},rooster:{label:"\u30CB\u30EF\u30C8\u30EA\u306E\u8ECA",anchors:[[405,444],[330,489]],paths:["M405 444Q490 438 540 504L664 521Q692 539 685 616L648 616","M559 616L406 616","M318 616L274 616L278 550L330 489","M404 617C404 674 319 674 319 617C319 561 404 562 404 617Z","M648 617C648 674 560 674 560 617C560 560 648 560 648 617Z","M359 605L369 605L369 627L359 627Z","M600 605L610 605L610 627L600 627Z","M424 478L480 478L505 511L422 511Z","M659 554L686 554"]},duck:{label:"\u9577\u3044\u811A\u3068\u30CF\u30A4\u30D2\u30FC\u30EB",anchors:[[316,474],[652,474]],paths:["M316 474C375 531 582 536 652 474","M429 514Q423 680 428 846","M542 515Q550 683 543 846","M417 845L441 845L446 882Q467 899 491 919Q501 931 488 936L442 936Q432 933 426 908L417 886L416 936L405 936L405 869Q405 851 417 845Z","M532 845L556 845L561 882Q582 899 606 919Q616 931 603 936L557 936Q547 933 541 908L532 886L531 936L520 936L520 869Q520 851 532 845Z"]},raised:{label:"\u30D7\u30EA\u30FC\u30C4\u30B9\u30AB\u30FC\u30C8\u3068\u5C0F\u3055\u306A\u30D6\u30FC\u30C4",anchors:[[332,584],[661,582]],paths:["M332 584L279 759Q490 797 711 759L661 582","M399 595L369 772","M486 598L484 780","M575 595L609 775","M411 784L411 858L382 864Q371 884 402 886L455 886L455 787","M536 787L536 886L588 886Q619 884 607 864L579 858L579 784"]},approval:{label:"\u30A2\u30D2\u30EB\u306E\u304F\u3061\u3070\u3057\u3068\u624B\u306B\u6301\u3063\u305F\u82B1",anchors:[[483,252],[483,321],[561,428],[561,460]],paths:["M483 252Q574 243 674 265Q721 285 674 307L483 321","M501 283Q584 281 670 285","M561 428Q585 411 600 428L611 419Q622 421 617 435L606 454Q584 472 561 460","M597 436Q621 420 646 392","M645 392C611 405 606 378 629 372C610 346 638 337 649 360C661 335 688 352 670 374C697 388 675 411 657 393Z","M644 376Q648 368 654 376Q660 385 651 387Q643 384 644 376Z"]},mirror:{label:"\u93E1\u306E\u304B\u3051\u3089\u306B\u6620\u308B\u732B\u306E\u9854",anchors:[],paths:["M351 265L350 215L393 242Q426 229 452 244L492 216L488 275Q503 333 425 341Q350 339 351 265Z","M383 280L383 284","M460 280L460 284","M413 298L427 305L439 297","M427 305L427 316Q413 327 404 314","M427 316Q441 328 452 315","M368 305L343 300","M477 305L502 300"]},tin:{label:"\u7F36\u306E\u4E2D\u306E\u9B5A",anchors:[],paths:["M349 555C418 463 554 468 620 530L708 481L681 555L708 631L620 582C546 650 417 646 349 555Z","M414 543C430 542 430 564 414 565C399 564 399 543 414 543Z","M453 516Q483 555 453 595","M504 486L552 447L567 498","M503 625L547 661L567 618","M623 546L668 555L623 570"]}};function a({root:s,onStart:d,onActivity:y}){let w=new URLSearchParams(location.search),L=w.get("psession"),_=!1;try{_=parent!==window&&/^https?:$/.test(location.protocol)&&w.getAll("phost").length===1&&w.get("phost")==="1"&&w.getAll("psession").length===1&&/^[a-f0-9]{32}$/.test(L||"")&&new URL(document.referrer).origin===location.origin}catch{}if(!_)return{enabled:!1,ready(){}};document.documentElement.dataset.hosted="true";let N=!1,T=!1,S=!1;function j(U){parent.postMessage({channel:"playable-host",version:1,type:U,session:L,capabilities:["activity-v1"]},location.origin)}function A(U){var F;S=U,s.inert=!S,s.dataset.hostActivity=S?"active":"paused",y(S),S||(F=document.activeElement)==null||F.blur()}for(let U of["keydown","pointerdown","click"])document.addEventListener(U,F=>{F.target instanceof Element&&F.target.closest("#resource-recovery")||N&&!S&&(F.preventDefault(),F.stopImmediatePropagation())},!0);return addEventListener("message",U=>{let F=U.data;U.source!==parent||U.origin!==location.origin||!F||Array.isArray(F)||F.channel!=="playable-host"||F.version!==1||F.session!==L||!N||(F.type==="init"?j("ready"):F.type==="start"&&["tap-to-play","original-view"].includes(F.reason)?(T||(T=!0,A(!0),d()),j("started")):F.type==="activity"&&typeof F.active=="boolean"&&A(T&&F.active))}),{enabled:!0,ready(){N||(N=!0,A(!1),j("ready"))}}}var u=8,p={duck:"assets/compiled/base-duck.adb98eab754b.png",snail:"assets/compiled/base-snail.097140978de3.webp",head:"assets/compiled/base-head.ec7e7816d76a.webp",wings:"assets/compiled/base-wings.9bcdd177a6a5.webp",legs:"assets/compiled/base-legs.b3ffd934ce45.webp",cat:"assets/compiled/base-cat.33a70b030afa.webp",lift:"assets/compiled/base-lift.c5f2691a3106.webp",cage:"assets/compiled/base-cage.60e36d802ebc.webp",rooster:"assets/compiled/base-rooster.f545f5ffa384.webp",raised:"assets/compiled/base-raised.2cbc2634440a.webp",approval:"assets/compiled/base-approval.1518ff1b6691.webp",mirror:"assets/compiled/base-mirror.822c3da1443d.webp",tin:"assets/compiled/base-tin.3960d71a8f54.webp"},v={"grid-bases":"assets/compiled/grid-bases.b629cdac77ff.webp","grid-bald":"assets/compiled/grid-bald.cd5e53797634.webp","print-grain":"assets/compiled/print-grain.a51fc5e01be1.webp"};function g({sources:s,load:d,onChange:y=()=>{}}){let w=new Map,L=new Map,_=new Map(Object.keys(s).map(S=>[S,"idle"]));function N(S,j="high"){if(!Object.hasOwn(s,S))return Promise.reject(new Error("Unknown drawing"));if(w.has(S))return Promise.resolve(w.get(S));if(L.has(S))return L.get(S);_.set(S,"loading"),y(S);let A=Promise.resolve().then(()=>d(s[S],j)).then(U=>(w.set(S,U),_.set(S,"ready"),y(S),U),U=>{throw _.set(S,"error"),y(S),U}).finally(()=>L.delete(S));return L.set(S,A),A}async function T(S,j){for(let A of S)if(await j(),!(_.get(A)==="ready"||_.get(A)==="error"))try{await N(A,"low")}catch{}}return{ensure:N,warm:T,get:S=>w.get(S),state:S=>_.get(S),snapshot:()=>Object.fromEntries(_)}}var m=[{id:"toast-wing-butterfly",baseId:"wings",row:1,col:0,logical:!0,paths:["M465 397Q427 355 397 366C407 311 339 293 315 328C260 292 214 350 247 389L244 626Q244 657 276 658L466 653","M535 397Q574 355 607 366C593 310 662 292 688 328C738 294 789 350 756 389L758 626Q757 656 727 658L535 653","M441 415Q416 391 382 400C390 347 345 342 325 366Q280 337 275 381L273 625L440 625","M559 415Q586 391 619 400C610 346 658 342 678 366Q722 337 729 381L728 625L560 625","M322 462L322 463","M398 550L398 551","M605 472L605 473","M690 561L690 562"]},{id:"eight-heel-spider",baseId:"wings",row:1,col:1,logical:!0,paths:["M465 420L300 280L200 500","M188 500L212 500L213 554L203 554L201 525L180 554L138 554L135 545L170 520L188 500Z","M465 485L330 400L230 620","M218 620L242 620L243 674L233 674L231 645L210 674L168 674L165 665L200 640L218 620Z","M465 550L365 520L290 730","M278 730L302 730L303 784L293 784L291 755L270 784L228 784L225 775L260 750L278 730Z","M465 615L410 660L375 815","M363 815L387 815L388 869L378 869L376 840L355 869L313 869L310 860L345 835L363 815Z","M535 420L700 280L800 500","M812 500L788 500L787 554L797 554L799 525L820 554L862 554L865 545L830 520L812 500Z","M535 485L670 400L770 620","M782 620L758 620L757 674L767 674L769 645L790 674L832 674L835 665L800 640L782 620Z","M535 550L635 520L710 730","M722 730L698 730L697 784L707 784L709 755L730 784L772 784L775 775L740 750L722 730Z","M535 615L590 660L625 815","M637 815L613 815L612 869L622 869L624 840L645 869L687 869L690 860L655 835L637 815Z"]},{id:"zipper-insect",baseId:"wings",row:1,col:2,logical:!0,paths:["M440 687L210 200","M560 687L790 200","M417 687L182 200","M583 687L818 200","M465 683L427 683L420 778Q500 811 580 778L573 683L535 683","M238.3 260L268.3 246L281.3 274L251.3 288Z","M271.4 330L301.4 316L314.4 344L284.4 358Z","M304.5 400L334.5 386L347.5 414L317.5 428Z","M337.5 470L367.5 456L380.5 484L350.5 498Z","M370.6 540L400.6 526L413.6 554L383.6 568Z","M403.6 610L433.6 596L446.6 624L416.6 638Z","M761.7 260L731.7 246L718.7 274L748.7 288Z","M728.6 330L698.6 316L685.6 344L715.6 358Z","M695.5 400L665.5 386L652.5 414L682.5 428Z","M662.5 470L632.5 456L619.5 484L649.5 498Z","M629.4 540L599.4 526L586.4 554L616.4 568Z","M596.4 610L566.4 596L553.4 624L583.4 638Z","M475 803L475 888","M525 803L525 888","M475 808L510 808L510 820L490 820L490 831L525 831","M475 835L510 835L510 847L490 847L490 858L525 858","M475 862L510 862L510 874L490 874L490 885L525 885"]}],C=5,M="#141414";function z(s,d){var w;if(!s||![4,C].includes(s.version))return null;let y=Object.fromEntries(d.map(L=>[L,{history:[],cursor:0}]));for(let L of d){let _=(w=s.books)==null?void 0:w[L];if(!(!_||!Array.isArray(_.history)||_.history.length>600||!Number.isInteger(_.cursor)||_.cursor<0||_.cursor>_.history.length))for(let[N,T]of _.history.entries()){if(!T||!["pen","eraser","clear"].includes(T.kind))continue;let S={id:typeof T.id=="string"?T.id:`legacy-${L}-${N}`,kind:T.kind};if(T.kind!=="clear"){if(!Array.isArray(T.points)||T.points.length>6e3||(S.points=T.points.map(j=>Array.isArray(j)&&Number.isFinite(j[0])&&Number.isFinite(j[1])?[Math.max(0,Math.min(1e3,j[0])),Math.max(0,Math.min(1e3,j[1])),Number.isFinite(j[2])?Math.max(0,Math.min(1,j[2])):.5]:null),!S.points.some(Boolean)))continue;S.color=M,S.width=T.kind==="eraser"?45:u}y[L].history.push(S),N<_.cursor&&y[L].cursor++}}return{version:C,books:y,selected:d.includes(s.selected)?s.selected:d[0],seen:Object.fromEntries(d.filter(L=>{var _;return((_=s.seen)==null?void 0:_[L])===!0}).map(L=>[L,!0]))}}var Z=80,f=1800,c=Array.from({length:9},(s,d)=>{let y=(-150+d*30)*Math.PI/180,w=480+50*Math.cos(y),L=681+50*Math.sin(y);return`M${w} ${L}L${w+.1} ${L}`}).join(""),h=[{id:"snail-house",label:"\u80CC\u4E2D\u306B\u5BB6",paths:l.snail.paths},{id:"snail-phone",label:"\u306E\u3093\u3073\u308A\u56FA\u5B9A\u96FB\u8A71",paths:["M280 788Q278 736 315 709L362 590Q376 568 402 568L571 568Q599 570 614 600L650 716Q680 739 680 778","M338 551C305 545 287 527 296 503L313 459Q326 433 350 436L389 447C433 423 528 422 572 446L611 434Q637 432 651 459L669 503Q678 526 648 544L617 551Q599 553 594 531L584 501C523 478 442 477 404 501L394 533Q389 554 367 552Z","M550 681C552 721 520 750 481 750C440 750 411 721 412 681C411 641 442 612 481 612C520 613 549 642 550 681Z","M503 680C504 695 493 707 479 706C465 707 455 695 456 681C455 666 467 657 480 657C495 656 503 667 503 680Z","M365 552L365 584M610 551L610 593M318 533C277 526 257 552 270 565C289 582 249 583 258 600C278 621 241 619 251 638C271 657 235 658 249 679Q259 693 245 716",c]},{id:"snail-coffee",label:"\u3086\u3063\u304F\u308A\u904B\u3076\u30B3\u30FC\u30D2\u30FC",paths:["M350 783Q333 729 330 600M620 600Q618 729 610 788","M330 600C330 558 620 558 620 600C620 641 330 641 330 600Z","M620 641C736 600 773 754 615 758","M619 673C694 650 703 725 617 725","M395 535C350 500 430 484 393 447","M536 537C492 501 571 483 537 444"]},{id:"snail-sailboat",label:"\u4E16\u754C\u4E00\u9045\u3044\u30E8\u30C3\u30C8",paths:["M280 788L235 690L700 690L650 783","M480 690L480 350L560 373L480 398","M463 389L300 650L463 650Z","M500 441Q615 522 660 650L500 650Z","M375 739C375 759 345 759 345 739C345 719 375 719 375 739ZM496 742C496 763 465 763 465 742C465 722 496 722 496 742ZM615 736C615 756 585 756 585 736C585 716 615 716 615 736Z"]}];function x(){return h.map(s=>{let d=s.paths.map(L=>{let _=0,N=[];for(let T of L.match(/M[^M]+/g)||[]){let S=document.createElementNS("http://www.w3.org/2000/svg","path");S.setAttribute("d",T);let j=S.getTotalLength(),A=Math.max(1,Math.ceil(j/3));_+=j,N.length&&N.push(null);for(let U=0;U<=A;U++){let F=S.getPointAtLength(j*U/A);N.push([F.x,F.y,.5])}}return{d:L,length:_,points:N,width:u,color:M,kind:"pen"}}),y=d.reduce((L,_)=>L+_.length,0),w=1600-d.length*80;return d.forEach((L,_)=>{L.duration=80+w*L.length/y,L.pause=_===d.length-1?0:35}),{id:s.id,label:s.label,lead:Z,hold:450,fade:160,strokes:d}})}function b(s,d,y){if(d=Math.max(0,d),y){let T=Z+f,S=d%T;return{index:Math.floor(d/T)%s.length,time:S,phase:S<Z?"base":"static",inkOpacity:1}}let w=d%s.reduce((T,S)=>T+S.cycle,0),L=0;for(;w>=s[L].cycle&&L<s.length-1;)w-=s[L].cycle,L++;let _=s[L],N=_.finishedAt+_.hold;return{index:L,time:w,phase:w<_.lead?"base":w<_.finishedAt?"strokes":w<N?"finished":"fade",inkOpacity:w>=N?Math.max(0,1-(w-N)/_.fade):1}}var I={wings:{scale:.5434,x:-62.7,y:-73},snail:{scale:.445,x:-13.5,y:-84.25}};async function O(s){let d=new Image;return d.src=p[s],await d.decode(),d}function D(s,d,y){let w=document.createElement("canvas");w.width=w.height=1e3;let L=w.getContext("2d",{willReadFrequently:!0});L.drawImage(s,0,0);let _=L.getImageData(0,0,1e3,1e3),N=_.data,T=1e6,S=new Uint8Array(T),j=new Int32Array(T),A=0,U=0,F=R=>d==="wings"&&Math.floor(R/1e3)===310&&R%1e3>=490&&R%1e3<=504,Re=R=>{!S[R]&&!F(R)&&N[R*4]>128&&(S[R]=1,j[U++]=R)};for(let R=0;R<1e3;R++)Re(R),Re(999e3+R),Re(R*1e3),Re(R*1e3+999);for(;A<U;){let R=j[A++],X=R%1e3;X>0&&Re(R-1),X<999&&Re(R+1),R>=1e3&&Re(R-1e3),R<999e3&&Re(R+1e3)}for(let R=0;R<T;R++){let X=R*4;if(S[R])N[X+3]=Math.round(255*Math.max(0,Math.min(1,(255-N[X])/235))),N[X]=37,N[X+1]=44,N[X+2]=38;else if(N[X]>128){let xt=I[d],wo=Math.floor(R%1e3*xt.scale)%55,de=Math.floor(Math.floor(R/1e3)*xt.scale)%45,_e=(de*55+wo)*4,oe=(N[X]-20)/235;for(let pe=0;pe<3;pe++)N[X+pe]=Math.round(20+(y[_e+pe]-20)*oe)}}return L.putImageData(_,0,0),w}async function B(s){let d=s.getContext("2d"),y=await Promise.all(["wings","snail"].map(O)),w=new Image;w.src=v["grid-bald"],await w.decode();let L=document.createElement("canvas");L.width=55,L.height=45;let _=L.getContext("2d");_.drawImage(w,180,125,55,45,0,0,55,45);let N=_.getImageData(0,0,55,45).data,T=document.createElement("canvas");T.width=T.height=1254;let S=T.getContext("2d");S.drawImage(w,0,0,1254,1254);let j=S.getImageData(0,0,1254,418),A=j.data;for(let R=0;R<A.length;R+=4)A[R+2]>A[R]+35&&A[R+2]>A[R+1]+20&&(A[R]=109,A[R+1]=146,A[R+2]=241);S.putImageData(j,0,0);let U=document.querySelector("#collage-portrait");await U.decode(),U.src=T.toDataURL("image/png"),await U.decode();let F=y.map((R,X)=>D(R,["wings","snail"][X],N));function Re(){d.fillStyle="#6d92f1",d.fillRect(0,0,1254,1254);for(let R=1;R<=2;R++)for(let X=0;X<3;X++){let xt=I[R===1?"wings":"snail"];d.save(),d.beginPath(),d.rect(X*418,R*418,418,418),d.clip(),d.translate(X*418+xt.x,R*418+xt.y),d.scale(xt.scale,xt.scale),d.drawImage(F[R-1],0,0),d.restore()}d.strokeStyle="#252c26",d.lineWidth=6;for(let R=0;R<=3;R++){let X=R===0?3:R===3?1251:R*418;d.beginPath(),d.moveTo(X,0),d.lineTo(X,1254),d.stroke(),d.beginPath(),d.moveTo(0,X),d.lineTo(1254,X),d.stroke()}}return Re(),Re}var Q=document.querySelector("#collage-preview"),$e=document.querySelector("#collage-ink"),Wi=document.querySelector("#collage-base"),lf=document.querySelector("#app"),af="http://www.w3.org/2000/svg",ar=matchMedia("(prefers-reduced-motion:reduce)"),Ki=[{id:"crown",row:0,col:0,paths:["M145 141L135 63L183 98L214 43L245 98L285 66L270 127","M176 102L181 103","M246 104L248 105"]},{id:"cat-hat",row:0,col:1,paths:["M130 195C113 183 111 151 119 121C130 81 168 57 208 54Q237 48 260 61L273 29L286 64Q302 66 312 78Q327 92 323 111Q318 131 295 133L270 129","M111 171C96 207 104 234 93 260Q87 279 73 296C65 308 76 317 86 306Q111 281 116 252C110 223 107 201 124 183","M295 129Q307 149 305 176Q304 187 295 187Q289 187 290 177L290 145","M296 178L296 184M301 177L301 184","M240 87Q228 88 230 100Q235 110 248 108L262 107","M272 46L280 66M295 86Q300 92 306 86","M312 98Q300 101 302 113Q309 120 318 115","M322 96L329 102L322 106","M307 106L329 105M307 112L330 114M306 118L324 123"]},{id:"bird",row:0,col:2,dy:-22,paths:["M175 87C153 77 151 48 169 39C185 31 202 42 205 60L260 65L279 48Q291 90 249 106C217 116 188 109 175 87Z","M157 64L139 58L158 53","M176 52L177 53","M213 77Q230 98 251 90","M207 112L200 128","M229 111L235 128"]},...m,...h.slice(0,3).map((s,d)=>({id:s.id,baseId:"snail",row:2,col:d,logical:!0,paths:s.paths}))],Fs=120,Yi=[1800,2600,2e3],Us=[120,2070,4820],po=1e3,Bs=180,sr=6820,Vs=8e3,Gi=[],sf=()=>{},Xi=0,ur="loading",cr=-1,Sn=!0,Hs=!1,dr=0,pr=0;function Zs(s,d){let y=document.createElementNS(af,s);for(let[w,L]of Object.entries(d))y.setAttribute(w,String(L));return y}for(let s of Ki){let d=s.logical?I[s.baseId]:{x:0,y:0,scale:1},y=Zs("g",{transform:`translate(${s.col*418+d.x} ${s.row*418+(s.dy||0)+d.y}) scale(${d.scale})`,"data-card":s.id});$e.append(y),s.nodes=s.paths.flatMap((N,T)=>(N.match(/M[^M]+/g)||[]).map(S=>{let j=Zs("path",{d:S,opacity:0});s.logical&&(j.style.strokeWidth="12"),y.append(j);let A=j.getTotalLength();return j.style.strokeDasharray=`${A} ${A}`,j.style.strokeDashoffset=String(A),{p:j,length:A}}));let w=s.nodes.reduce((N,T)=>N+T.length,0),L=Yi[s.row]-40*s.nodes.length-20*(s.nodes.length-1),_=0;for(let N of s.nodes)N.start=_,N.duration=40+L*N.length/w,_+=N.duration+20,Gi.push(N)}function $s(){for(let s of Gi)s.p.style.opacity="0",s.p.style.strokeDashoffset=String(s.length);$e.style.opacity="1",dr=pr=0,cr=-1,ur="base",Q.dataset.phase=ur,Q.dataset.group="-1"}function uf(s){let d=ar.matches?s<Fs?s:sr:s%Vs;dr=pr=0,cr=-1,ur=d<Fs?"base":ar.matches?"static":d>=sr+po?"fade":d>=sr?"hold":"drawing",$e.style.opacity=String(d>=sr+po?Math.max(0,1-(d-sr-po)/Bs):1);for(let y of Ki){let w=d-Us[y.row];w>=Yi[y.row]?dr++:w>=0&&(pr++,cr=y.row);for(let L of y.nodes){let _=ar.matches?w>=0?1:0:Math.max(0,Math.min(1,(w-L.start)/L.duration));L.p.style.opacity=_?"1":"0",L.p.style.strokeDashoffset=String(L.length*(1-_))}}Q.dataset.phase=ur,Q.dataset.group=String(cr),Q.dataset.completed=String(dr),Q.dataset.active=String(pr)}function Ws(s){lf.dataset.phase==="feed"&&!document.hidden?(Sn&&(Xi=s,Sn=!1,$s()),uf(s-Xi)):Sn=!0,requestAnimationFrame(Ws)}document.addEventListener("visibilitychange",()=>{Sn=!0}),ar.addEventListener("change",()=>{Sn=!0}),window.__collage={snapshot:()=>({ready:Hs,phase:ur,group:cr,completed:dr,active:pr,paused:Sn,elapsed:performance.now()-Xi,cycle:Vs,starts:Us,durations:Yi,hold:po,fade:Bs,reduced:ar.matches,paths:Gi.length,cards:Ki.map(s=>({id:s.id,baseId:s.baseId||"approved-head",row:s.row,col:s.col,source:s.baseId?p[s.baseId]:"approved R39 first row"}))})};var cf=Promise.all([document.querySelector("#collage-portrait").decode(),B(Wi)]).then(([,s])=>{sf=s,$s(),Hs=!0,Q.dataset.ready="true",requestAnimationFrame(Ws)});cf.catch(s=>{console.error("Standby artwork unavailable",s),Q.dataset.ready="error"});var En=document.querySelector("#app"),qi=!1;function Ji(){qi=!1;let s=document.documentElement.clientWidth,d=window.innerHeight,y=En.dataset.phase==="feed"?d:Math.max(1,d-60),w=Math.min(1,s/En.offsetWidth,y/En.offsetHeight);En.style.setProperty("--viewport-scale",String(w))}function el(){qi||(qi=!0,requestAnimationFrame(Ji))}new ResizeObserver(Ji).observe(En),new MutationObserver(el).observe(En,{attributes:!0,attributeFilter:["data-phase"]}),addEventListener("resize",el),(vu=window.visualViewport)==null||vu.addEventListener("resize",el),Ji();var Ks="playable.10a.open-meme.local-r11",Ys="playable.10a.open-meme.local-r9",fo;async function df(){return new Promise((s,d)=>{let y=indexedDB.open(Ks,1);y.onupgradeneeded=()=>y.result.createObjectStore("state"),y.onsuccess=()=>{fo=y.result,s()},y.onerror=()=>d(y.error)})}var Gs=s=>new Promise((d,y)=>{let w=s.transaction("state").objectStore("state").get("drawing-book");w.onsuccess=()=>d(w.result),w.onerror=()=>y(w.error)});async function pf(){let s=await Gs(fo);if(s)return s;if(!(!indexedDB.databases||!(await indexedDB.databases()).some(y=>y.name===Ys)))return new Promise((y,w)=>{let L=indexedDB.open(Ys);L.onupgradeneeded=()=>L.transaction.abort(),L.onerror=()=>w(L.error),L.onsuccess=async()=>{let _=L.result;try{y(_.objectStoreNames.contains("state")?await Gs(_):void 0)}catch(N){w(N)}finally{_.close()}}})}async function Xs(s){if(fo)return new Promise((d,y)=>{let w=fo.transaction("state","readwrite");w.objectStore("state").put(s,"drawing-book"),w.oncomplete=d,w.onerror=()=>y(w.error)})}var ff=Ks,E=s=>document.getElementById(s),W=1e3,ln=[{id:"snail",label:"\u80CC\u4E2D\u306B\u306E\u305B\u3066",title:"\u80CC\u4E2D\u306B\u306E\u305B\u3066\u3002",intro:l.snail.paths},{id:"head",label:"\u5927\u304D\u306A\u5922",title:"\u5927\u304D\u306A\u5922\u3002",intro:l.head.paths},{id:"wings",label:"\u98DB\u3073\u7ACB\u3068\u3046",title:"\u98DB\u3073\u7ACB\u3068\u3046\u3002",intro:l.wings.paths},{id:"legs",label:"\u304A\u51FA\u304B\u3051",title:"\u304A\u51FA\u304B\u3051\u3002",intro:l.legs.paths},{id:"cat",label:"\u305D\u306E\u3042\u3068\u306F\u2026",title:"\u305D\u306E\u3042\u3068\u306F\u2026",intro:l.cat.paths},{id:"lift",label:"\u5927\u6F01\uFF01",title:"\u5927\u6F01\uFF01",intro:l.lift.paths},{id:"cage",label:"\u304A\u3075\u3056\u3051",intro:l.cage.paths},{id:"rooster",label:"\u6B21\u306F\u4F55\uFF1F",intro:l.rooster.paths},{id:"duck",label:"\u304A\u3057\u3083\u308C\u306A\u8DB3\u5143",intro:l.duck.paths},{id:"approval",label:"\u541B\u306E\u756A",intro:l.approval.paths},{id:"mirror",label:"\u3044\u3044\u611F\u3058",intro:l.mirror.paths},{id:"tin",label:"\u7F36\u306E\u4E2D\u8EAB",intro:l.tin.paths},{id:"raised",label:"\u624B\u3092\u4E0A\u3052\u3066",intro:l.raised.paths,legacy:!0}],fr=()=>{let s=document.createElement("canvas");return s.width=s.height=W,s},tl=E("base"),ae=E("ink"),nl=E("intro"),qs=tl.getContext("2d"),Nt=ae.getContext("2d"),rl=nl.getContext("2d"),Js=fr(),ho=Js.getContext("2d",{willReadFrequently:!0}),Tt=!1,Rt=Object.fromEntries(ln.map(s=>[s.id,{history:[],cursor:0}])),Cn={},me="snail",K="feed",gt="pen",We=null,It=null,Mn=[500,500],hr=!1,ge=null,hf,ol,eu=0,il=!1,tu=0,vt=0,_n=performance.now(),yt=null,ll="",mo=new Set,mr=matchMedia("(prefers-reduced-motion:reduce)"),nu=fr(),ru=nu.getContext("2d"),Ke=x(),ou={commits:0},al=mr.matches,we=()=>Rt[me],iu=s=>s.history.slice(0,s.cursor),mf=()=>ln.filter(s=>!s.legacy||Rt[s.id].history.length>0),an=g({sources:p,onChange:sl,load:async(s,d)=>{let y=new Image;if(y.fetchPriority=d,y.src=s,await y.decode(),y.naturalWidth!==W||y.naturalHeight!==W)throw new Error("\u7D75\u306E\u30B5\u30A4\u30BA\u304C\u6B63\u3057\u304F\u3042\u308A\u307E\u305B\u3093");let w=fr();return w.getContext("2d").drawImage(y,0,0),w}});function sl(s){let d=[...E("page-grid").children].find(_=>_.dataset.page===s);if(!d)return;let y=an.state(s),w=y==="ready";d.dataset.load=y,d.setAttribute("aria-busy",y==="loading");let L=d.querySelector(".asset-state");L.hidden=w,L.textContent=y==="error"?"\u30BF\u30C3\u30D7\u3067\u518D\u8A66\u884C":"\u8AAD\u307F\u8FBC\u307F\u4E2D\u2026",w&&d.querySelector("canvas").getContext("2d").drawImage(an.get(s),0,0,200,200)}async function gf(){for(await new Promise(s=>setTimeout(s,32));document.hidden;)await new Promise(s=>document.addEventListener("visibilitychange",s,{once:!0}))}function gr(s){E("status").textContent=s,clearTimeout(ol),ol=setTimeout(()=>E("status").textContent="",3500)}function Ot(){il&&Xs({version:C,selected:me,seen:Cn,books:Rt}).then(()=>{tu++}).catch(()=>gr("\u4E0B\u66F8\u304D\u304C\u3044\u3063\u3071\u3044\u3067\u3059\u3002\u3053\u306E\u30DA\u30FC\u30B8\u3092\u9589\u3058\u306A\u3044\u3067\u304F\u3060\u3055\u3044\u3002"))}function bn(s,d,y=1,w){let L=Math.max(1,Math.ceil(d.points.length*y));s.save(),s.globalCompositeOperation=w||(d.kind==="eraser"?"destination-out":"source-over"),s.lineCap="round",s.lineJoin="round",s.strokeStyle=d.color||M,s.fillStyle=d.color||M;let _=null,N=null;for(let T=0;T<L;T++){let S=d.points[T];if(!S){_=null;continue}N=S,s.lineWidth=d.width*(.8+(S[2]||.5)*.4)*(d.kind==="eraser"?1:1+.09*Math.sin(T*.57)),_?(s.beginPath(),s.moveTo(_[0],_[1]),s.lineTo(S[0],S[1]),s.stroke()):(s.beginPath(),s.arc(S[0],S[1],s.lineWidth/2,0,Math.PI*2),s.fill()),_=S}return s.restore(),N}function lu(s){s.kind==="clear"?ho.clearRect(0,0,W,W):bn(ho,s)}function ul(){ho.clearRect(0,0,W,W);for(let s of iu(we()))lu(s);vr(),go()}function vr(){Nt.clearRect(0,0,W,W),Nt.drawImage(Js,0,0),We&&bn(Nt,We)}function au(){let s=ho.getImageData(0,0,W,W).data;for(let d=3;d<s.length;d+=4)if(s[d]>80)return!0;return!1}function go(){for(let s of["pen","eraser"])E(s).classList.toggle("selected",gt===s),E(s).setAttribute("aria-pressed",gt===s);E("undo").disabled=!we().cursor,E("redo").disabled=we().cursor>=we().history.length,E("restart").disabled=!we().cursor,E("done").disabled=!au(),ae.style.cursor=gt==="eraser"?"cell":"crosshair"}function su(s){let d=an.get(s);d&&(qs.clearRect(0,0,W,W),qs.drawImage(d,0,0,W,W))}function yr(){Ae(),clearTimeout(ol),E("status").textContent="",E("app").dataset.phase=K,E("app").dataset.scene=K==="feed"?"snail":me,E("heading").hidden=K==="edit",E("heading").textContent=K==="feed"?`\u63CF\u304D\u8DB3\u3057
\u30DF\u30FC\u30E0`:K==="result"?"\u3042\u306A\u305F\u306E\u4F5C\u54C1\u3067\u3059\u3002":"",E("editor-controls").inert=!Tt,E("feed-controls").hidden=K!=="feed"||xo.enabled,E("editor-controls").hidden=K!=="edit",E("result-controls").hidden=K!=="result",E("choose").hidden=K!=="edit",E("nib").style.display="none",E("keyboard-cursor").hidden=!0,ae.tabIndex=K==="edit"?0:-1,ae.setAttribute("aria-label","\u597D\u304D\u306A\u5834\u6240\u306B\u63CF\u3051\u307E\u3059\u3002P\u3067\u30DA\u30F3\u3001E\u3067\u6D88\u3057\u30B4\u30E0\u3001\u2318\u307E\u305F\u306FCtrl\uFF0BZ\u3067\u5143\u306B\u623B\u3057\u3001Shift\u3092\u52A0\u3048\u308B\u3068\u3084\u308A\u76F4\u3057\u307E\u3059\u3002"),tl.style.opacity=ae.style.opacity="1",K==="feed"?(su("snail"),hu(performance.now())):(su(me),ul(),K==="edit"&&Tt&&yf())}function uu(s){let d=we();return d.cursor>=600?(gr("\u3053\u308C\u4EE5\u4E0A\u63CF\u3051\u307E\u305B\u3093\u3002\u3072\u3068\u3064\u623B\u3059\u304B\u3001\u6700\u521D\u304B\u3089\u3084\u308A\u76F4\u3057\u3066\u304F\u3060\u3055\u3044\u3002"),!1):(d.history.splice(d.cursor),d.history.push(s),d.cursor++,ou.commits++,lu(s),vr(),go(),Ot(),!0)}function Me(s=!1){if(!We)return;let d=We;if(We=null,It=null,hr=!1,s){vr(),go();return}d.id=Date.now().toString(36)+"-"+ ++eu,uu(d)}function cl(s){let d=ae.getBoundingClientRect(),y=(s.clientX-d.left)*W/d.width,w=(s.clientY-d.top)*W/d.height;return y>=0&&y<=W&&w>=0&&w<=W?[y,w,s.pressure||.5]:null}function dl(s){if(!We||We.points.length>=6e3)return;let d=We.points.at(-1);s&&d&&Math.hypot(s[0]-d[0],s[1]-d[1])<1||((s||d)&&We.points.push(s),vr())}function cu(s){Ae(),We={kind:gt,color:M,width:gt==="eraser"?45:u,points:[s]},vr()}ae.addEventListener("pointerdown",s=>{if(!Tt||K!=="edit"||We||!s.isPrimary||s.button!==0)return;Ae();let d=cl(s);d&&(s.preventDefault(),ae.dataset.pointerFocus="true",ae.focus({preventScroll:!0}),It=s.pointerId,E("keyboard-cursor").hidden=!0,cu(d),ae.setPointerCapture(It))}),ae.addEventListener("pointermove",s=>{var y;if(s.pointerId!==It||!We)return;s.preventDefault();let d=(y=s.getCoalescedEvents)==null?void 0:y.call(s);for(let w of d!=null&&d.length?d:[s])dl(cl(w))}),ae.addEventListener("pointerup",s=>{s.pointerId===It&&(dl(cl(s)),Me())}),ae.addEventListener("pointercancel",s=>{s.pointerId===It&&Me(!0)}),ae.addEventListener("lostpointercapture",s=>{s.pointerId===It&&Me(!0)});function pl(s){Me(),Ae(),gt=s,go()}function du(){Me(!0),Ae(),we().cursor&&we().cursor--,ul(),Ot()}function fl(){Me(!0),Ae(),we().cursor<we().history.length&&we().cursor++,ul(),Ot()}E("pen").onclick=()=>pl("pen"),E("eraser").onclick=()=>pl("eraser"),E("undo").onclick=du,E("redo").onclick=fl,E("restart").onclick=()=>{Me(),Ae(),we().cursor&&uu({id:Date.now().toString(36)+"-"+ ++eu,kind:"clear"}),gr("\u65B0\u3057\u3044\u7D19\u3067\u3059\u3002\u300C\u5143\u306B\u623B\u3059\u300D\u3067\u524D\u306E\u7D75\u306B\u623B\u308C\u307E\u3059\u3002")},E("done").onclick=()=>{Me(),Ae(),au()&&(K="result",yr())},E("edit").onclick=()=>{K="edit",yr()};function pu(){K==="feed"&&(K="edit",yr(),Tt&&Ot())}E("start").onclick=pu;var vo=0;function yo(){vo++}async function vf(s,d){yo();let y=vo,w=d.getAttribute("aria-pressed")==="true";for(let L of E("page-grid").children)L.setAttribute("aria-pressed",L===d);try{if(await Promise.all([an.ensure(s.id,"high"),new Promise(L=>setTimeout(L,mr.matches||w?0:160))]),y!==vo||!E("picker").open)return;me=s.id,gt="pen",K="edit",E("picker").close(),yr(),Ot()}catch{if(y!==vo||!E("picker").open)return;sl(s.id),d.focus({preventScroll:!0})}}function fu(){yo(),Me(),Ae(),K==="feed"&&hl("picker"),E("page-grid").replaceChildren(...mf().map(s=>{let d=document.createElement("button");if(d.className="page-option",d.dataset.page=s.id,d.setAttribute("aria-label","\u9078\u629E "+s.label),d.setAttribute("aria-pressed",me===s.id),J0(d,`<div class="thumb"><canvas width="200" height="200" aria-hidden="true"></canvas><span class="asset-state" role="status"></span></div><span>${s.label}</span>`),Rt[s.id].cursor){let y=document.createElement("small");y.textContent="\u4E0B\u66F8\u304D",d.querySelector(".thumb").append(y)}return d.onclick=()=>vf(s,d),d}));for(let s of ln)sl(s.id);E("picker").showModal()}E("picker").addEventListener("close",()=>{yo(),ml("picker")}),E("picker").addEventListener("cancel",yo),E("choose").onclick=fu,E("new-page").onclick=fu,E("close-picker").onclick=()=>E("picker").close(),E("picker").addEventListener("click",s=>{if(s.target===E("picker")){let d=E("picker").getBoundingClientRect();(s.clientX<d.left||s.clientX>d.right||s.clientY<d.top||s.clientY>d.bottom)&&E("picker").close()}});function Ae(){ge=null,rl.clearRect(0,0,W,W),nl.style.opacity="1",K!=="feed"&&(E("nib").style.display="none"),E("app").dataset.intro="off",delete E("app").dataset.introPart}document.addEventListener("pointerdown",()=>{K==="edit"&&Ae()},{capture:!0});function yf(){if(Cn[me]||we().cursor)return;Cn[me]=!0,Ot();let d=ln.find(N=>N.id===me).intro.map(N=>{let T=document.createElementNS("http://www.w3.org/2000/svg","path");T.setAttribute("d",N);let S=T.getTotalLength(),j=[],A=Math.max(1,Math.ceil(S/3));for(let U=0;U<=A;U++){let F=T.getPointAtLength(S*U/A);j.push([F.x,F.y,.5])}return{kind:"pen",color:M,width:u,points:j,length:S}}),y=Math.min(2300,1600+d.length*65),w=d.reduce((N,T)=>N+T.length,0),L=y-d.length*65,_=0;for(let N of d)N.start=_,N.duration=65+L*N.length/w,_+=N.duration,N.end=_;ge={started:performance.now(),strokes:d,drawing:y,parts:d.length,reduced:matchMedia("(prefers-reduced-motion:reduce)").matches},E("app").dataset.intro="waiting"}function xf(s){if(!ge)return;let d=s-ge.started,y=180,w=650,L=550,_=ge.reduced?550:y+ge.drawing+w,N=_+L;if(d>=N){Ae();return}if(rl.clearRect(0,0,W,W),!ge.reduced&&d<y)return;let T=ge.reduced?ge.drawing:Math.max(0,d-y),S=null,j=0;for(let A of ge.strokes){if(T<A.start)break;j++,S=bn(rl,A,Math.min(1,(T-A.start)/A.duration))}nl.style.opacity=String(.9*(d>_?Math.max(0,1-(d-_)/L):1)),E("app").dataset.intro=d>_?"fading":T>=ge.drawing?"hold":"drawing",E("app").dataset.introPart=String(j),!ge.reduced&&T<ge.drawing&&S?(E("nib").style.display="block",E("nib").style.left=S[0]/10+"%",E("nib").style.top=S[1]/10+"%"):E("nib").style.display="none"}function hl(s){mo.size||(yt=performance.now()),mo.add(s)}function ml(s){mo.delete(s),!mo.size&&yt!==null&&(_n+=performance.now()-yt,yt=null)}function wf(){for(let s of Ke){let d=fr(),y=d.getContext("2d"),w=s.lead;for(let L of s.strokes)bn(y,L),L.start=w,w+=L.duration+L.pause,L.end=w;s.complete=d,s.finishedAt=w,s.cycle=w+s.hold+s.fade}}function hu(s){if(K!=="feed"||yt!==null||!Ke[0].complete)return;al!==mr.matches&&(al=mr.matches,_n=s,ll="");let d=b(Ke,s-_n,al);vt=d.index;let y=Ke[vt];if(Nt.clearRect(0,0,W,W),ae.style.opacity=String(d.inkOpacity),E("nib").style.display="none",E("app").dataset.demoStep="0",E("app").dataset.demoPhase=d.phase,["static","finished","fade"].includes(d.phase)){Nt.drawImage(y.complete,0,0);return}if(d.phase==="base")return;let w=y.strokes.findIndex(j=>d.time<j.end);if(w<0){Nt.drawImage(y.complete,0,0);return}let L=y.strokes[w],_=d.time-L.start,N=y.id+":"+w;if(ll!==N){ru.clearRect(0,0,W,W);for(let j=0;j<w;j++)bn(ru,y.strokes[j]);ll=N}Nt.drawImage(nu,0,0),E("app").dataset.demoStep=String(w+1);let T=Math.max(0,Math.min(1,_/L.duration)),S=bn(Nt,L,T);T<1?(E("app").dataset.demoPhase="drawing",S&&(E("nib").style.display="block",E("nib").style.left=S[0]/10+"%",E("nib").style.top=S[1]/10+"%")):E("app").dataset.demoPhase="pause"}function mu(s){K==="feed"?hu(s):xf(s),requestAnimationFrame(mu)}function gu(){let s=fr(),d=s.getContext("2d");return d.drawImage(tl,0,0),d.drawImage(ae,0,0),s}i({button:E("save"),enabled:()=>K==="result",capture:gu,filename:()=>"make-it-weird-"+me+".png",notice:gr,messages:{title:"\u4F5C\u54C1\u3092\u4FDD\u5B58",close:"\u304A\u7D75\u63CF\u304D\u306B\u623B\u308B",alt:"\u5B8C\u6210\u3057\u305F\u7D75",share:"\u4FDD\u5B58\u30FB\u30B7\u30A7\u30A2",retry:"\u3082\u3046\u4E00\u5EA6",preparing:"\u753B\u50CF\u3092\u6E96\u5099\u4E2D\u2026",hold:"\u753B\u50CF\u3092\u9577\u62BC\u3057\u3057\u3066\u4FDD\u5B58\u3067\u304D\u307E\u3059\u3002",hint:"\u753B\u50CF\u3092\u9577\u62BC\u3057\u3059\u308B\u304B\u3001\u300C\u4FDD\u5B58\u30FB\u30B7\u30A7\u30A2\u300D\u3092\u62BC\u3057\u3066\u304F\u3060\u3055\u3044\u3002",error:"\u753B\u50CF\u3092\u4F5C\u6210\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\u3002\u7D75\u306F\u6B8B\u3063\u3066\u3044\u307E\u3059\u3002\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002",shareError:"\u3053\u306E\u74B0\u5883\u3067\u306F\u753B\u50CF\u3092\u9577\u62BC\u3057\u3057\u3066\u4FDD\u5B58\u3057\u3066\u304F\u3060\u3055\u3044\u3002"}}),document.addEventListener("keydown",s=>{delete ae.dataset.pointerFocus,!(!Tt||K!=="edit"||E("picker").open)&&((s.metaKey||s.ctrlKey)&&s.key.toLowerCase()==="z"?(s.preventDefault(),s.shiftKey?fl():du()):(s.metaKey||s.ctrlKey)&&s.key.toLowerCase()==="y"?(s.preventDefault(),fl()):!s.metaKey&&!s.ctrlKey&&!s.altKey&&["p","e"].includes(s.key.toLowerCase())&&pl(s.key.toLowerCase()==="p"?"pen":"eraser"))}),ae.addEventListener("keydown",s=>{if(!Tt||K!=="edit"||It!==null||s.ctrlKey||s.metaKey||s.altKey)return;let d={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};if(d[s.key])s.preventDefault(),Ae(),Mn=Mn.map((y,w)=>Math.max(0,Math.min(W,y+d[s.key][w]*(s.shiftKey?3:15)))),hr&&dl([...Mn,.5]),E("keyboard-cursor").hidden=!1,E("keyboard-cursor").style.left=Mn[0]/10+"%",E("keyboard-cursor").style.top=Mn[1]/10+"%";else if(s.code==="Space"){if(s.preventDefault(),s.repeat)return;hr?Me():(cu([...Mn,.5]),hr=!0)}else s.key==="Enter"?(s.preventDefault(),Me()):s.key==="Escape"&&Me(!0)}),ae.addEventListener("blur",()=>{delete ae.dataset.pointerFocus,hr&&Me(),E("keyboard-cursor").hidden=!0}),window.addEventListener("blur",()=>Me(!0)),document.addEventListener("visibilitychange",()=>{document.hidden?(Me(!0),Ae(),hl("hidden"),Ot()):ml("hidden")}),window.addEventListener("pageshow",()=>ml("pagehide")),window.addEventListener("pagehide",()=>{hl("pagehide"),clearTimeout(hf),il&&Xs({version:C,selected:me,seen:Cn,books:Rt}).catch(()=>{})});var xo=a({root:E("app"),onStart:pu,onActivity(){}});window.__10a={snapshot:()=>({mode:"line-only",readyToDraw:Tt,loadStates:an.snapshot(),hosted:xo.enabled,hostActivity:E("app").dataset.hostActivity||null,phase:K,selected:me,tool:gt,width:gt==="pen"?u:45,cursor:we().cursor,historyLength:we().history.length,actions:structuredClone(iu(we())),counts:Object.fromEntries(ln.map(s=>[s.id,Rt[s.id].cursor])),seen:{...Cn},intro:!!ge,introInfo:ge?{parts:ge.parts,drawing:ge.drawing,width:u,label:l[me].label}:null,metrics:structuredClone(ou),saveRevision:tu,storageScope:ff,demo:Ke[vt].id,demoPhase:E("app").dataset.demoPhase,demoStep:E("app").dataset.demoStep,demoInfo:{base:"snail",index:vt,paused:yt!==null,elapsed:(yt??performance.now())-_n,reduced:mr.matches,total:Ke.length,lead:Ke[vt].lead,hold:Ke[vt].hold,fade:Ke[vt].fade,cycle:Ke[vt].cycle,scenes:Ke.map(s=>({id:s.id,base:"snail",cycle:s.cycle,finishedAt:s.finishedAt})),steps:Ke[vt].strokes.map(s=>({width:s.width,start:s.start,end:s.end,duration:s.duration}))}}),composite:gu};var kf='<svg class="button-shape" viewBox="0 0 200 50" preserveAspectRatio="none" aria-hidden="true"><path d="M4 6Q51 2 104 5T196 4L198 43Q149 48 99 45T3 47Q1 24 4 6Z"/><path class="echo" d="M7 48Q49 46 81 48M198 9l1 30M6 2l52 1"/></svg>';for(let s of document.querySelectorAll(".primary"))s.insertAdjacentHTML("afterbegin",kf);var Lf={edit:"M4 6Q51 2 104 5T196 4L198 43Q149 48 99 45T3 47Q1 24 4 6Z",save:"M3 4Q51 7 102 4T197 5L196 47Q147 44 100 46T4 47Q5 24 3 4Z","new-page":"M4 5Q55 7 103 4T197 6L198 46Q148 44 100 47T3 46Q2 24 4 5Z"};for(let[s,d]of Object.entries(Lf))E(s).querySelector(".button-shape path:not(.echo)").setAttribute("d",d);async function Sf(){try{document.fonts.load("400 24px FaxPrint").catch(()=>{});try{await df();let d=z(await pf(),ln.map(y=>y.id));d&&(Rt=d.books,Cn=d.seen,me=d.selected,me==="raised"&&!Rt.raised.history.length&&(me="duck")),il=!0,d&&Ot()}catch{gr("\u3053\u306E\u30D6\u30E9\u30A6\u30B6\u30FC\u3067\u306F\u4E0B\u66F8\u304D\u3092\u4FDD\u5B58\u3067\u304D\u307E\u305B\u3093\u3002")}await an.ensure(me,"high"),Tt=!0,wf(),_n=performance.now(),yt!==null&&(yt=_n),yr(),xo.ready(),E("loading").hidden=!0,E("start").disabled=!1,E("choose").disabled=!1,requestAnimationFrame(mu),requestAnimationFrame(()=>{an.warm(ln.map(d=>d.id),gf)})}catch(s){console.error(s),E("loading").textContent="\u7528\u7D19\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093\u3067\u3057\u305F\u3002\u518D\u8AAD\u307F\u8FBC\u307F\u3057\u3066\u304F\u3060\u3055\u3044\u3002"}}xo.ready(),Sf()}()}function o1(){let e=$i.useRef(null);return $i.useLayoutEffect(()=>{let t=!0;return fetch("./game.config.json",{cache:"no-store"}).then(n=>n.json()).then(n=>{if(t)return r1(e.current,n)}).catch(n=>{t&&(console.error(n),e.current.textContent="\u30B2\u30FC\u30E0\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093\u3067\u3057\u305F\u3002")}),()=>{t=!1}},[]),(0,As.jsx)("div",{className:"game-scene-root",ref:e,style:{display:"contents"}})}of.createRoot(document.getElementById("root")).render((0,As.jsx)(o1,{}));})();
