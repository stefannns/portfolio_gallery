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

(()=>{var gd=Object.create;var Tl=Object.defineProperty;var yd=Object.getOwnPropertyDescriptor;var vd=Object.getOwnPropertyNames;var wd=Object.getPrototypeOf,xd=Object.prototype.hasOwnProperty;var et=(e,t)=>()=>(t||e((t={exports:{}}).exports,t),t.exports);var kd=(e,t,n,r)=>{if(t&&typeof t=="object"||typeof t=="function")for(let a of vd(t))!xd.call(e,a)&&a!==n&&Tl(e,a,{get:()=>t[a],enumerable:!(r=yd(t,a))||r.enumerable});return e};var _r=(e,t,n)=>(n=e!=null?gd(wd(e)):{},kd(t||!e||!e.__esModule?Tl(n,"default",{value:e,enumerable:!0}):n,e));var Bl=et(R=>{"use strict";var Rn=Symbol.for("react.element"),Sd=Symbol.for("react.portal"),Ed=Symbol.for("react.fragment"),Cd=Symbol.for("react.strict_mode"),_d=Symbol.for("react.profiler"),bd=Symbol.for("react.provider"),Pd=Symbol.for("react.context"),Td=Symbol.for("react.forward_ref"),Nd=Symbol.for("react.suspense"),zd=Symbol.for("react.memo"),Rd=Symbol.for("react.lazy"),Nl=Symbol.iterator;function Ld(e){return e===null||typeof e!="object"?null:(e=Nl&&e[Nl]||e["@@iterator"],typeof e=="function"?e:null)}var Ll={isMounted:function(){return!1},enqueueForceUpdate:function(){},enqueueReplaceState:function(){},enqueueSetState:function(){}},Dl=Object.assign,Al={};function Jt(e,t,n){this.props=e,this.context=t,this.refs=Al,this.updater=n||Ll}Jt.prototype.isReactComponent={};Jt.prototype.setState=function(e,t){if(typeof e!="object"&&typeof e!="function"&&e!=null)throw Error("setState(...): takes an object of state variables to update or a function which returns an object of state variables.");this.updater.enqueueSetState(this,e,t,"setState")};Jt.prototype.forceUpdate=function(e){this.updater.enqueueForceUpdate(this,e,"forceUpdate")};function Il(){}Il.prototype=Jt.prototype;function ei(e,t,n){this.props=e,this.context=t,this.refs=Al,this.updater=n||Ll}var ti=ei.prototype=new Il;ti.constructor=ei;Dl(ti,Jt.prototype);ti.isPureReactComponent=!0;var zl=Array.isArray,Ol=Object.prototype.hasOwnProperty,ni={current:null},Fl={key:!0,ref:!0,__self:!0,__source:!0};function Ml(e,t,n){var r,a={},i=null,o=null;if(t!=null)for(r in t.ref!==void 0&&(o=t.ref),t.key!==void 0&&(i=""+t.key),t)Ol.call(t,r)&&!Fl.hasOwnProperty(r)&&(a[r]=t[r]);var l=arguments.length-2;if(l===1)a.children=n;else if(1<l){for(var s=Array(l),c=0;c<l;c++)s[c]=arguments[c+2];a.children=s}if(e&&e.defaultProps)for(r in l=e.defaultProps,l)a[r]===void 0&&(a[r]=l[r]);return{$$typeof:Rn,type:e,key:i,ref:o,props:a,_owner:ni.current}}function Dd(e,t){return{$$typeof:Rn,type:e.type,key:t,ref:e.ref,props:e.props,_owner:e._owner}}function ri(e){return typeof e=="object"&&e!==null&&e.$$typeof===Rn}function Ad(e){var t={"=":"=0",":":"=2"};return"$"+e.replace(/[=:]/g,function(n){return t[n]})}var Rl=/\/+/g;function Ja(e,t){return typeof e=="object"&&e!==null&&e.key!=null?Ad(""+e.key):t.toString(36)}function Pr(e,t,n,r,a){var i=typeof e;(i==="undefined"||i==="boolean")&&(e=null);var o=!1;if(e===null)o=!0;else switch(i){case"string":case"number":o=!0;break;case"object":switch(e.$$typeof){case Rn:case Sd:o=!0}}if(o)return o=e,a=a(o),e=r===""?"."+Ja(o,0):r,zl(a)?(n="",e!=null&&(n=e.replace(Rl,"$&/")+"/"),Pr(a,t,n,"",function(c){return c})):a!=null&&(ri(a)&&(a=Dd(a,n+(!a.key||o&&o.key===a.key?"":(""+a.key).replace(Rl,"$&/")+"/")+e)),t.push(a)),1;if(o=0,r=r===""?".":r+":",zl(e))for(var l=0;l<e.length;l++){i=e[l];var s=r+Ja(i,l);o+=Pr(i,t,n,s,a)}else if(s=Ld(e),typeof s=="function")for(e=s.call(e),l=0;!(i=e.next()).done;)i=i.value,s=r+Ja(i,l++),o+=Pr(i,t,n,s,a);else if(i==="object")throw t=String(e),Error("Objects are not valid as a React child (found: "+(t==="[object Object]"?"object with keys {"+Object.keys(e).join(", ")+"}":t)+"). If you meant to render a collection of children, use an array instead.");return o}function br(e,t,n){if(e==null)return e;var r=[],a=0;return Pr(e,r,"","",function(i){return t.call(n,i,a++)}),r}function Id(e){if(e._status===-1){var t=e._result;t=t(),t.then(function(n){(e._status===0||e._status===-1)&&(e._status=1,e._result=n)},function(n){(e._status===0||e._status===-1)&&(e._status=2,e._result=n)}),e._status===-1&&(e._status=0,e._result=t)}if(e._status===1)return e._result.default;throw e._result}var he={current:null},Tr={transition:null},Od={ReactCurrentDispatcher:he,ReactCurrentBatchConfig:Tr,ReactCurrentOwner:ni};function jl(){throw Error("act(...) is not supported in production builds of React.")}R.Children={map:br,forEach:function(e,t,n){br(e,function(){t.apply(this,arguments)},n)},count:function(e){var t=0;return br(e,function(){t++}),t},toArray:function(e){return br(e,function(t){return t})||[]},only:function(e){if(!ri(e))throw Error("React.Children.only expected to receive a single React element child.");return e}};R.Component=Jt;R.Fragment=Ed;R.Profiler=_d;R.PureComponent=ei;R.StrictMode=Cd;R.Suspense=Nd;R.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=Od;R.act=jl;R.cloneElement=function(e,t,n){if(e==null)throw Error("React.cloneElement(...): The argument must be a React element, but you passed "+e+".");var r=Dl({},e.props),a=e.key,i=e.ref,o=e._owner;if(t!=null){if(t.ref!==void 0&&(i=t.ref,o=ni.current),t.key!==void 0&&(a=""+t.key),e.type&&e.type.defaultProps)var l=e.type.defaultProps;for(s in t)Ol.call(t,s)&&!Fl.hasOwnProperty(s)&&(r[s]=t[s]===void 0&&l!==void 0?l[s]:t[s])}var s=arguments.length-2;if(s===1)r.children=n;else if(1<s){l=Array(s);for(var c=0;c<s;c++)l[c]=arguments[c+2];r.children=l}return{$$typeof:Rn,type:e.type,key:a,ref:i,props:r,_owner:o}};R.createContext=function(e){return e={$$typeof:Pd,_currentValue:e,_currentValue2:e,_threadCount:0,Provider:null,Consumer:null,_defaultValue:null,_globalName:null},e.Provider={$$typeof:bd,_context:e},e.Consumer=e};R.createElement=Ml;R.createFactory=function(e){var t=Ml.bind(null,e);return t.type=e,t};R.createRef=function(){return{current:null}};R.forwardRef=function(e){return{$$typeof:Td,render:e}};R.isValidElement=ri;R.lazy=function(e){return{$$typeof:Rd,_payload:{_status:-1,_result:e},_init:Id}};R.memo=function(e,t){return{$$typeof:zd,type:e,compare:t===void 0?null:t}};R.startTransition=function(e){var t=Tr.transition;Tr.transition={};try{e()}finally{Tr.transition=t}};R.unstable_act=jl;R.useCallback=function(e,t){return he.current.useCallback(e,t)};R.useContext=function(e){return he.current.useContext(e)};R.useDebugValue=function(){};R.useDeferredValue=function(e){return he.current.useDeferredValue(e)};R.useEffect=function(e,t){return he.current.useEffect(e,t)};R.useId=function(){return he.current.useId()};R.useImperativeHandle=function(e,t,n){return he.current.useImperativeHandle(e,t,n)};R.useInsertionEffect=function(e,t){return he.current.useInsertionEffect(e,t)};R.useLayoutEffect=function(e,t){return he.current.useLayoutEffect(e,t)};R.useMemo=function(e,t){return he.current.useMemo(e,t)};R.useReducer=function(e,t,n){return he.current.useReducer(e,t,n)};R.useRef=function(e){return he.current.useRef(e)};R.useState=function(e){return he.current.useState(e)};R.useSyncExternalStore=function(e,t,n){return he.current.useSyncExternalStore(e,t,n)};R.useTransition=function(){return he.current.useTransition()};R.version="18.3.1"});var Nr=et((nm,Ul)=>{"use strict";Ul.exports=Bl()});var Xl=et(B=>{"use strict";function li(e,t){var n=e.length;e.push(t);e:for(;0<n;){var r=n-1>>>1,a=e[r];if(0<zr(a,t))e[r]=t,e[n]=a,n=r;else break e}}function Me(e){return e.length===0?null:e[0]}function Lr(e){if(e.length===0)return null;var t=e[0],n=e.pop();if(n!==t){e[0]=n;e:for(var r=0,a=e.length,i=a>>>1;r<i;){var o=2*(r+1)-1,l=e[o],s=o+1,c=e[s];if(0>zr(l,n))s<a&&0>zr(c,l)?(e[r]=c,e[s]=n,r=s):(e[r]=l,e[o]=n,r=o);else if(s<a&&0>zr(c,n))e[r]=c,e[s]=n,r=s;else break e}}return t}function zr(e,t){var n=e.sortIndex-t.sortIndex;return n!==0?n:e.id-t.id}typeof performance=="object"&&typeof performance.now=="function"?(Wl=performance,B.unstable_now=function(){return Wl.now()}):(ai=Date,Vl=ai.now(),B.unstable_now=function(){return ai.now()-Vl});var Wl,ai,Vl,qe=[],ht=[],Fd=1,Re=null,ue=3,Dr=!1,Mt=!1,Dn=!1,Ql=typeof setTimeout=="function"?setTimeout:null,Yl=typeof clearTimeout=="function"?clearTimeout:null,Hl=typeof setImmediate<"u"?setImmediate:null;typeof navigator<"u"&&navigator.scheduling!==void 0&&navigator.scheduling.isInputPending!==void 0&&navigator.scheduling.isInputPending.bind(navigator.scheduling);function si(e){for(var t=Me(ht);t!==null;){if(t.callback===null)Lr(ht);else if(t.startTime<=e)Lr(ht),t.sortIndex=t.expirationTime,li(qe,t);else break;t=Me(ht)}}function ui(e){if(Dn=!1,si(e),!Mt)if(Me(qe)!==null)Mt=!0,di(ci);else{var t=Me(ht);t!==null&&pi(ui,t.startTime-e)}}function ci(e,t){Mt=!1,Dn&&(Dn=!1,Yl(An),An=-1),Dr=!0;var n=ue;try{for(si(t),Re=Me(qe);Re!==null&&(!(Re.expirationTime>t)||e&&!Kl());){var r=Re.callback;if(typeof r=="function"){Re.callback=null,ue=Re.priorityLevel;var a=r(Re.expirationTime<=t);t=B.unstable_now(),typeof a=="function"?Re.callback=a:Re===Me(qe)&&Lr(qe),si(t)}else Lr(qe);Re=Me(qe)}if(Re!==null)var i=!0;else{var o=Me(ht);o!==null&&pi(ui,o.startTime-t),i=!1}return i}finally{Re=null,ue=n,Dr=!1}}var Ar=!1,Rr=null,An=-1,ql=5,Gl=-1;function Kl(){return!(B.unstable_now()-Gl<ql)}function ii(){if(Rr!==null){var e=B.unstable_now();Gl=e;var t=!0;try{t=Rr(!0,e)}finally{t?Ln():(Ar=!1,Rr=null)}}else Ar=!1}var Ln;typeof Hl=="function"?Ln=function(){Hl(ii)}:typeof MessageChannel<"u"?(oi=new MessageChannel,$l=oi.port2,oi.port1.onmessage=ii,Ln=function(){$l.postMessage(null)}):Ln=function(){Ql(ii,0)};var oi,$l;function di(e){Rr=e,Ar||(Ar=!0,Ln())}function pi(e,t){An=Ql(function(){e(B.unstable_now())},t)}B.unstable_IdlePriority=5;B.unstable_ImmediatePriority=1;B.unstable_LowPriority=4;B.unstable_NormalPriority=3;B.unstable_Profiling=null;B.unstable_UserBlockingPriority=2;B.unstable_cancelCallback=function(e){e.callback=null};B.unstable_continueExecution=function(){Mt||Dr||(Mt=!0,di(ci))};B.unstable_forceFrameRate=function(e){0>e||125<e?console.error("forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported"):ql=0<e?Math.floor(1e3/e):5};B.unstable_getCurrentPriorityLevel=function(){return ue};B.unstable_getFirstCallbackNode=function(){return Me(qe)};B.unstable_next=function(e){switch(ue){case 1:case 2:case 3:var t=3;break;default:t=ue}var n=ue;ue=t;try{return e()}finally{ue=n}};B.unstable_pauseExecution=function(){};B.unstable_requestPaint=function(){};B.unstable_runWithPriority=function(e,t){switch(e){case 1:case 2:case 3:case 4:case 5:break;default:e=3}var n=ue;ue=e;try{return t()}finally{ue=n}};B.unstable_scheduleCallback=function(e,t,n){var r=B.unstable_now();switch(typeof n=="object"&&n!==null?(n=n.delay,n=typeof n=="number"&&0<n?r+n:r):n=r,e){case 1:var a=-1;break;case 2:a=250;break;case 5:a=1073741823;break;case 4:a=1e4;break;default:a=5e3}return a=n+a,e={id:Fd++,callback:t,priorityLevel:e,startTime:n,expirationTime:a,sortIndex:-1},n>r?(e.sortIndex=n,li(ht,e),Me(qe)===null&&e===Me(ht)&&(Dn?(Yl(An),An=-1):Dn=!0,pi(ui,n-r))):(e.sortIndex=a,li(qe,e),Mt||Dr||(Mt=!0,di(ci))),e};B.unstable_shouldYield=Kl;B.unstable_wrapCallback=function(e){var t=ue;return function(){var n=ue;ue=t;try{return e.apply(this,arguments)}finally{ue=n}}}});var Jl=et((am,Zl)=>{"use strict";Zl.exports=Xl()});var rd=et(ze=>{"use strict";var Md=Nr(),Te=Jl();function S(e){for(var t="https://reactjs.org/docs/error-decoder.html?invariant="+e,n=1;n<arguments.length;n++)t+="&args[]="+encodeURIComponent(arguments[n]);return"Minified React error #"+e+"; visit "+t+" for the full message or use the non-minified dev environment for full errors and additional helpful warnings."}var ou=new Set,nr={};function Xt(e,t){kn(e,t),kn(e+"Capture",t)}function kn(e,t){for(nr[e]=t,e=0;e<t.length;e++)ou.add(t[e])}var ot=!(typeof window>"u"||typeof window.document>"u"||typeof window.document.createElement>"u"),Ii=Object.prototype.hasOwnProperty,jd=/^[:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD][:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\-.0-9\u00B7\u0300-\u036F\u203F-\u2040]*$/,es={},ts={};function Bd(e){return Ii.call(ts,e)?!0:Ii.call(es,e)?!1:jd.test(e)?ts[e]=!0:(es[e]=!0,!1)}function Ud(e,t,n,r){if(n!==null&&n.type===0)return!1;switch(typeof t){case"function":case"symbol":return!0;case"boolean":return r?!1:n!==null?!n.acceptsBooleans:(e=e.toLowerCase().slice(0,5),e!=="data-"&&e!=="aria-");default:return!1}}function Wd(e,t,n,r){if(t===null||typeof t>"u"||Ud(e,t,n,r))return!0;if(r)return!1;if(n!==null)switch(n.type){case 3:return!t;case 4:return t===!1;case 5:return isNaN(t);case 6:return isNaN(t)||1>t}return!1}function ve(e,t,n,r,a,i,o){this.acceptsBooleans=t===2||t===3||t===4,this.attributeName=r,this.attributeNamespace=a,this.mustUseProperty=n,this.propertyName=e,this.type=t,this.sanitizeURL=i,this.removeEmptyString=o}var le={};"children dangerouslySetInnerHTML defaultValue defaultChecked innerHTML suppressContentEditableWarning suppressHydrationWarning style".split(" ").forEach(function(e){le[e]=new ve(e,0,!1,e,null,!1,!1)});[["acceptCharset","accept-charset"],["className","class"],["htmlFor","for"],["httpEquiv","http-equiv"]].forEach(function(e){var t=e[0];le[t]=new ve(t,1,!1,e[1],null,!1,!1)});["contentEditable","draggable","spellCheck","value"].forEach(function(e){le[e]=new ve(e,2,!1,e.toLowerCase(),null,!1,!1)});["autoReverse","externalResourcesRequired","focusable","preserveAlpha"].forEach(function(e){le[e]=new ve(e,2,!1,e,null,!1,!1)});"allowFullScreen async autoFocus autoPlay controls default defer disabled disablePictureInPicture disableRemotePlayback formNoValidate hidden loop noModule noValidate open playsInline readOnly required reversed scoped seamless itemScope".split(" ").forEach(function(e){le[e]=new ve(e,3,!1,e.toLowerCase(),null,!1,!1)});["checked","multiple","muted","selected"].forEach(function(e){le[e]=new ve(e,3,!0,e,null,!1,!1)});["capture","download"].forEach(function(e){le[e]=new ve(e,4,!1,e,null,!1,!1)});["cols","rows","size","span"].forEach(function(e){le[e]=new ve(e,6,!1,e,null,!1,!1)});["rowSpan","start"].forEach(function(e){le[e]=new ve(e,5,!1,e.toLowerCase(),null,!1,!1)});var To=/[\-:]([a-z])/g;function No(e){return e[1].toUpperCase()}"accent-height alignment-baseline arabic-form baseline-shift cap-height clip-path clip-rule color-interpolation color-interpolation-filters color-profile color-rendering dominant-baseline enable-background fill-opacity fill-rule flood-color flood-opacity font-family font-size font-size-adjust font-stretch font-style font-variant font-weight glyph-name glyph-orientation-horizontal glyph-orientation-vertical horiz-adv-x horiz-origin-x image-rendering letter-spacing lighting-color marker-end marker-mid marker-start overline-position overline-thickness paint-order panose-1 pointer-events rendering-intent shape-rendering stop-color stop-opacity strikethrough-position strikethrough-thickness stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width text-anchor text-decoration text-rendering underline-position underline-thickness unicode-bidi unicode-range units-per-em v-alphabetic v-hanging v-ideographic v-mathematical vector-effect vert-adv-y vert-origin-x vert-origin-y word-spacing writing-mode xmlns:xlink x-height".split(" ").forEach(function(e){var t=e.replace(To,No);le[t]=new ve(t,1,!1,e,null,!1,!1)});"xlink:actuate xlink:arcrole xlink:role xlink:show xlink:title xlink:type".split(" ").forEach(function(e){var t=e.replace(To,No);le[t]=new ve(t,1,!1,e,"http://www.w3.org/1999/xlink",!1,!1)});["xml:base","xml:lang","xml:space"].forEach(function(e){var t=e.replace(To,No);le[t]=new ve(t,1,!1,e,"http://www.w3.org/XML/1998/namespace",!1,!1)});["tabIndex","crossOrigin"].forEach(function(e){le[e]=new ve(e,1,!1,e.toLowerCase(),null,!1,!1)});le.xlinkHref=new ve("xlinkHref",1,!1,"xlink:href","http://www.w3.org/1999/xlink",!0,!1);["src","href","action","formAction"].forEach(function(e){le[e]=new ve(e,1,!1,e.toLowerCase(),null,!0,!0)});function zo(e,t,n,r){var a=le.hasOwnProperty(t)?le[t]:null;(a!==null?a.type!==0:r||!(2<t.length)||t[0]!=="o"&&t[0]!=="O"||t[1]!=="n"&&t[1]!=="N")&&(Wd(t,n,a,r)&&(n=null),r||a===null?Bd(t)&&(n===null?e.removeAttribute(t):e.setAttribute(t,""+n)):a.mustUseProperty?e[a.propertyName]=n===null?a.type===3?!1:"":n:(t=a.attributeName,r=a.attributeNamespace,n===null?e.removeAttribute(t):(a=a.type,n=a===3||a===4&&n===!0?"":""+n,r?e.setAttributeNS(r,t,n):e.setAttribute(t,n))))}var ct=Md.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED,Ir=Symbol.for("react.element"),nn=Symbol.for("react.portal"),rn=Symbol.for("react.fragment"),Ro=Symbol.for("react.strict_mode"),Oi=Symbol.for("react.profiler"),lu=Symbol.for("react.provider"),su=Symbol.for("react.context"),Lo=Symbol.for("react.forward_ref"),Fi=Symbol.for("react.suspense"),Mi=Symbol.for("react.suspense_list"),Do=Symbol.for("react.memo"),yt=Symbol.for("react.lazy");Symbol.for("react.scope");Symbol.for("react.debug_trace_mode");var uu=Symbol.for("react.offscreen");Symbol.for("react.legacy_hidden");Symbol.for("react.cache");Symbol.for("react.tracing_marker");var ns=Symbol.iterator;function In(e){return e===null||typeof e!="object"?null:(e=ns&&e[ns]||e["@@iterator"],typeof e=="function"?e:null)}var Y=Object.assign,fi;function Vn(e){if(fi===void 0)try{throw Error()}catch(n){var t=n.stack.trim().match(/\n( *(at )?)/);fi=t&&t[1]||""}return`
`+fi+e}var mi=!1;function hi(e,t){if(!e||mi)return"";mi=!0;var n=Error.prepareStackTrace;Error.prepareStackTrace=void 0;try{if(t)if(t=function(){throw Error()},Object.defineProperty(t.prototype,"props",{set:function(){throw Error()}}),typeof Reflect=="object"&&Reflect.construct){try{Reflect.construct(t,[])}catch(c){var r=c}Reflect.construct(e,[],t)}else{try{t.call()}catch(c){r=c}e.call(t.prototype)}else{try{throw Error()}catch(c){r=c}e()}}catch(c){if(c&&r&&typeof c.stack=="string"){for(var a=c.stack.split(`
`),i=r.stack.split(`
`),o=a.length-1,l=i.length-1;1<=o&&0<=l&&a[o]!==i[l];)l--;for(;1<=o&&0<=l;o--,l--)if(a[o]!==i[l]){if(o!==1||l!==1)do if(o--,l--,0>l||a[o]!==i[l]){var s=`
`+a[o].replace(" at new "," at ");return e.displayName&&s.includes("<anonymous>")&&(s=s.replace("<anonymous>",e.displayName)),s}while(1<=o&&0<=l);break}}}finally{mi=!1,Error.prepareStackTrace=n}return(e=e?e.displayName||e.name:"")?Vn(e):""}function Vd(e){switch(e.tag){case 5:return Vn(e.type);case 16:return Vn("Lazy");case 13:return Vn("Suspense");case 19:return Vn("SuspenseList");case 0:case 2:case 15:return e=hi(e.type,!1),e;case 11:return e=hi(e.type.render,!1),e;case 1:return e=hi(e.type,!0),e;default:return""}}function ji(e){if(e==null)return null;if(typeof e=="function")return e.displayName||e.name||null;if(typeof e=="string")return e;switch(e){case rn:return"Fragment";case nn:return"Portal";case Oi:return"Profiler";case Ro:return"StrictMode";case Fi:return"Suspense";case Mi:return"SuspenseList"}if(typeof e=="object")switch(e.$$typeof){case su:return(e.displayName||"Context")+".Consumer";case lu:return(e._context.displayName||"Context")+".Provider";case Lo:var t=e.render;return e=e.displayName,e||(e=t.displayName||t.name||"",e=e!==""?"ForwardRef("+e+")":"ForwardRef"),e;case Do:return t=e.displayName||null,t!==null?t:ji(e.type)||"Memo";case yt:t=e._payload,e=e._init;try{return ji(e(t))}catch{}}return null}function Hd(e){var t=e.type;switch(e.tag){case 24:return"Cache";case 9:return(t.displayName||"Context")+".Consumer";case 10:return(t._context.displayName||"Context")+".Provider";case 18:return"DehydratedFragment";case 11:return e=t.render,e=e.displayName||e.name||"",t.displayName||(e!==""?"ForwardRef("+e+")":"ForwardRef");case 7:return"Fragment";case 5:return t;case 4:return"Portal";case 3:return"Root";case 6:return"Text";case 16:return ji(t);case 8:return t===Ro?"StrictMode":"Mode";case 22:return"Offscreen";case 12:return"Profiler";case 21:return"Scope";case 13:return"Suspense";case 19:return"SuspenseList";case 25:return"TracingMarker";case 1:case 0:case 17:case 2:case 14:case 15:if(typeof t=="function")return t.displayName||t.name||null;if(typeof t=="string")return t}return null}function Rt(e){switch(typeof e){case"boolean":case"number":case"string":case"undefined":return e;case"object":return e;default:return""}}function cu(e){var t=e.type;return(e=e.nodeName)&&e.toLowerCase()==="input"&&(t==="checkbox"||t==="radio")}function $d(e){var t=cu(e)?"checked":"value",n=Object.getOwnPropertyDescriptor(e.constructor.prototype,t),r=""+e[t];if(!e.hasOwnProperty(t)&&typeof n<"u"&&typeof n.get=="function"&&typeof n.set=="function"){var a=n.get,i=n.set;return Object.defineProperty(e,t,{configurable:!0,get:function(){return a.call(this)},set:function(o){r=""+o,i.call(this,o)}}),Object.defineProperty(e,t,{enumerable:n.enumerable}),{getValue:function(){return r},setValue:function(o){r=""+o},stopTracking:function(){e._valueTracker=null,delete e[t]}}}}function Or(e){e._valueTracker||(e._valueTracker=$d(e))}function du(e){if(!e)return!1;var t=e._valueTracker;if(!t)return!0;var n=t.getValue(),r="";return e&&(r=cu(e)?e.checked?"true":"false":e.value),e=r,e!==n?(t.setValue(e),!0):!1}function ca(e){if(e=e||(typeof document<"u"?document:void 0),typeof e>"u")return null;try{return e.activeElement||e.body}catch{return e.body}}function Bi(e,t){var n=t.checked;return Y({},t,{defaultChecked:void 0,defaultValue:void 0,value:void 0,checked:n??e._wrapperState.initialChecked})}function rs(e,t){var n=t.defaultValue==null?"":t.defaultValue,r=t.checked!=null?t.checked:t.defaultChecked;n=Rt(t.value!=null?t.value:n),e._wrapperState={initialChecked:r,initialValue:n,controlled:t.type==="checkbox"||t.type==="radio"?t.checked!=null:t.value!=null}}function pu(e,t){t=t.checked,t!=null&&zo(e,"checked",t,!1)}function Ui(e,t){pu(e,t);var n=Rt(t.value),r=t.type;if(n!=null)r==="number"?(n===0&&e.value===""||e.value!=n)&&(e.value=""+n):e.value!==""+n&&(e.value=""+n);else if(r==="submit"||r==="reset"){e.removeAttribute("value");return}t.hasOwnProperty("value")?Wi(e,t.type,n):t.hasOwnProperty("defaultValue")&&Wi(e,t.type,Rt(t.defaultValue)),t.checked==null&&t.defaultChecked!=null&&(e.defaultChecked=!!t.defaultChecked)}function as(e,t,n){if(t.hasOwnProperty("value")||t.hasOwnProperty("defaultValue")){var r=t.type;if(!(r!=="submit"&&r!=="reset"||t.value!==void 0&&t.value!==null))return;t=""+e._wrapperState.initialValue,n||t===e.value||(e.value=t),e.defaultValue=t}n=e.name,n!==""&&(e.name=""),e.defaultChecked=!!e._wrapperState.initialChecked,n!==""&&(e.name=n)}function Wi(e,t,n){(t!=="number"||ca(e.ownerDocument)!==e)&&(n==null?e.defaultValue=""+e._wrapperState.initialValue:e.defaultValue!==""+n&&(e.defaultValue=""+n))}var Hn=Array.isArray;function hn(e,t,n,r){if(e=e.options,t){t={};for(var a=0;a<n.length;a++)t["$"+n[a]]=!0;for(n=0;n<e.length;n++)a=t.hasOwnProperty("$"+e[n].value),e[n].selected!==a&&(e[n].selected=a),a&&r&&(e[n].defaultSelected=!0)}else{for(n=""+Rt(n),t=null,a=0;a<e.length;a++){if(e[a].value===n){e[a].selected=!0,r&&(e[a].defaultSelected=!0);return}t!==null||e[a].disabled||(t=e[a])}t!==null&&(t.selected=!0)}}function Vi(e,t){if(t.dangerouslySetInnerHTML!=null)throw Error(S(91));return Y({},t,{value:void 0,defaultValue:void 0,children:""+e._wrapperState.initialValue})}function is(e,t){var n=t.value;if(n==null){if(n=t.children,t=t.defaultValue,n!=null){if(t!=null)throw Error(S(92));if(Hn(n)){if(1<n.length)throw Error(S(93));n=n[0]}t=n}t==null&&(t=""),n=t}e._wrapperState={initialValue:Rt(n)}}function fu(e,t){var n=Rt(t.value),r=Rt(t.defaultValue);n!=null&&(n=""+n,n!==e.value&&(e.value=n),t.defaultValue==null&&e.defaultValue!==n&&(e.defaultValue=n)),r!=null&&(e.defaultValue=""+r)}function os(e){var t=e.textContent;t===e._wrapperState.initialValue&&t!==""&&t!==null&&(e.value=t)}function mu(e){switch(e){case"svg":return"http://www.w3.org/2000/svg";case"math":return"http://www.w3.org/1998/Math/MathML";default:return"http://www.w3.org/1999/xhtml"}}function Hi(e,t){return e==null||e==="http://www.w3.org/1999/xhtml"?mu(t):e==="http://www.w3.org/2000/svg"&&t==="foreignObject"?"http://www.w3.org/1999/xhtml":e}var Fr,hu=function(e){return typeof MSApp<"u"&&MSApp.execUnsafeLocalFunction?function(t,n,r,a){MSApp.execUnsafeLocalFunction(function(){return e(t,n,r,a)})}:e}(function(e,t){if(e.namespaceURI!=="http://www.w3.org/2000/svg"||"innerHTML"in e)e.innerHTML=t;else{for(Fr=Fr||document.createElement("div"),Fr.innerHTML="<svg>"+t.valueOf().toString()+"</svg>",t=Fr.firstChild;e.firstChild;)e.removeChild(e.firstChild);for(;t.firstChild;)e.appendChild(t.firstChild)}});function rr(e,t){if(t){var n=e.firstChild;if(n&&n===e.lastChild&&n.nodeType===3){n.nodeValue=t;return}}e.textContent=t}var Yn={animationIterationCount:!0,aspectRatio:!0,borderImageOutset:!0,borderImageSlice:!0,borderImageWidth:!0,boxFlex:!0,boxFlexGroup:!0,boxOrdinalGroup:!0,columnCount:!0,columns:!0,flex:!0,flexGrow:!0,flexPositive:!0,flexShrink:!0,flexNegative:!0,flexOrder:!0,gridArea:!0,gridRow:!0,gridRowEnd:!0,gridRowSpan:!0,gridRowStart:!0,gridColumn:!0,gridColumnEnd:!0,gridColumnSpan:!0,gridColumnStart:!0,fontWeight:!0,lineClamp:!0,lineHeight:!0,opacity:!0,order:!0,orphans:!0,tabSize:!0,widows:!0,zIndex:!0,zoom:!0,fillOpacity:!0,floodOpacity:!0,stopOpacity:!0,strokeDasharray:!0,strokeDashoffset:!0,strokeMiterlimit:!0,strokeOpacity:!0,strokeWidth:!0},Qd=["Webkit","ms","Moz","O"];Object.keys(Yn).forEach(function(e){Qd.forEach(function(t){t=t+e.charAt(0).toUpperCase()+e.substring(1),Yn[t]=Yn[e]})});function gu(e,t,n){return t==null||typeof t=="boolean"||t===""?"":n||typeof t!="number"||t===0||Yn.hasOwnProperty(e)&&Yn[e]?(""+t).trim():t+"px"}function yu(e,t){e=e.style;for(var n in t)if(t.hasOwnProperty(n)){var r=n.indexOf("--")===0,a=gu(n,t[n],r);n==="float"&&(n="cssFloat"),r?e.setProperty(n,a):e[n]=a}}var Yd=Y({menuitem:!0},{area:!0,base:!0,br:!0,col:!0,embed:!0,hr:!0,img:!0,input:!0,keygen:!0,link:!0,meta:!0,param:!0,source:!0,track:!0,wbr:!0});function $i(e,t){if(t){if(Yd[e]&&(t.children!=null||t.dangerouslySetInnerHTML!=null))throw Error(S(137,e));if(t.dangerouslySetInnerHTML!=null){if(t.children!=null)throw Error(S(60));if(typeof t.dangerouslySetInnerHTML!="object"||!("__html"in t.dangerouslySetInnerHTML))throw Error(S(61))}if(t.style!=null&&typeof t.style!="object")throw Error(S(62))}}function Qi(e,t){if(e.indexOf("-")===-1)return typeof t.is=="string";switch(e){case"annotation-xml":case"color-profile":case"font-face":case"font-face-src":case"font-face-uri":case"font-face-format":case"font-face-name":case"missing-glyph":return!1;default:return!0}}var Yi=null;function Ao(e){return e=e.target||e.srcElement||window,e.correspondingUseElement&&(e=e.correspondingUseElement),e.nodeType===3?e.parentNode:e}var qi=null,gn=null,yn=null;function ls(e){if(e=kr(e)){if(typeof qi!="function")throw Error(S(280));var t=e.stateNode;t&&(t=Ma(t),qi(e.stateNode,e.type,t))}}function vu(e){gn?yn?yn.push(e):yn=[e]:gn=e}function wu(){if(gn){var e=gn,t=yn;if(yn=gn=null,ls(e),t)for(e=0;e<t.length;e++)ls(t[e])}}function xu(e,t){return e(t)}function ku(){}var gi=!1;function Su(e,t,n){if(gi)return e(t,n);gi=!0;try{return xu(e,t,n)}finally{gi=!1,(gn!==null||yn!==null)&&(ku(),wu())}}function ar(e,t){var n=e.stateNode;if(n===null)return null;var r=Ma(n);if(r===null)return null;n=r[t];e:switch(t){case"onClick":case"onClickCapture":case"onDoubleClick":case"onDoubleClickCapture":case"onMouseDown":case"onMouseDownCapture":case"onMouseMove":case"onMouseMoveCapture":case"onMouseUp":case"onMouseUpCapture":case"onMouseEnter":(r=!r.disabled)||(e=e.type,r=!(e==="button"||e==="input"||e==="select"||e==="textarea")),e=!r;break e;default:e=!1}if(e)return null;if(n&&typeof n!="function")throw Error(S(231,t,typeof n));return n}var Gi=!1;if(ot)try{en={},Object.defineProperty(en,"passive",{get:function(){Gi=!0}}),window.addEventListener("test",en,en),window.removeEventListener("test",en,en)}catch{Gi=!1}var en;function qd(e,t,n,r,a,i,o,l,s){var c=Array.prototype.slice.call(arguments,3);try{t.apply(n,c)}catch(m){this.onError(m)}}var qn=!1,da=null,pa=!1,Ki=null,Gd={onError:function(e){qn=!0,da=e}};function Kd(e,t,n,r,a,i,o,l,s){qn=!1,da=null,qd.apply(Gd,arguments)}function Xd(e,t,n,r,a,i,o,l,s){if(Kd.apply(this,arguments),qn){if(qn){var c=da;qn=!1,da=null}else throw Error(S(198));pa||(pa=!0,Ki=c)}}function Zt(e){var t=e,n=e;if(e.alternate)for(;t.return;)t=t.return;else{e=t;do t=e,t.flags&4098&&(n=t.return),e=t.return;while(e)}return t.tag===3?n:null}function Eu(e){if(e.tag===13){var t=e.memoizedState;if(t===null&&(e=e.alternate,e!==null&&(t=e.memoizedState)),t!==null)return t.dehydrated}return null}function ss(e){if(Zt(e)!==e)throw Error(S(188))}function Zd(e){var t=e.alternate;if(!t){if(t=Zt(e),t===null)throw Error(S(188));return t!==e?null:e}for(var n=e,r=t;;){var a=n.return;if(a===null)break;var i=a.alternate;if(i===null){if(r=a.return,r!==null){n=r;continue}break}if(a.child===i.child){for(i=a.child;i;){if(i===n)return ss(a),e;if(i===r)return ss(a),t;i=i.sibling}throw Error(S(188))}if(n.return!==r.return)n=a,r=i;else{for(var o=!1,l=a.child;l;){if(l===n){o=!0,n=a,r=i;break}if(l===r){o=!0,r=a,n=i;break}l=l.sibling}if(!o){for(l=i.child;l;){if(l===n){o=!0,n=i,r=a;break}if(l===r){o=!0,r=i,n=a;break}l=l.sibling}if(!o)throw Error(S(189))}}if(n.alternate!==r)throw Error(S(190))}if(n.tag!==3)throw Error(S(188));return n.stateNode.current===n?e:t}function Cu(e){return e=Zd(e),e!==null?_u(e):null}function _u(e){if(e.tag===5||e.tag===6)return e;for(e=e.child;e!==null;){var t=_u(e);if(t!==null)return t;e=e.sibling}return null}var bu=Te.unstable_scheduleCallback,us=Te.unstable_cancelCallback,Jd=Te.unstable_shouldYield,ep=Te.unstable_requestPaint,K=Te.unstable_now,tp=Te.unstable_getCurrentPriorityLevel,Io=Te.unstable_ImmediatePriority,Pu=Te.unstable_UserBlockingPriority,fa=Te.unstable_NormalPriority,np=Te.unstable_LowPriority,Tu=Te.unstable_IdlePriority,Aa=null,Ze=null;function rp(e){if(Ze&&typeof Ze.onCommitFiberRoot=="function")try{Ze.onCommitFiberRoot(Aa,e,void 0,(e.current.flags&128)===128)}catch{}}var Ve=Math.clz32?Math.clz32:op,ap=Math.log,ip=Math.LN2;function op(e){return e>>>=0,e===0?32:31-(ap(e)/ip|0)|0}var Mr=64,jr=4194304;function $n(e){switch(e&-e){case 1:return 1;case 2:return 2;case 4:return 4;case 8:return 8;case 16:return 16;case 32:return 32;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return e&4194240;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return e&130023424;case 134217728:return 134217728;case 268435456:return 268435456;case 536870912:return 536870912;case 1073741824:return 1073741824;default:return e}}function ma(e,t){var n=e.pendingLanes;if(n===0)return 0;var r=0,a=e.suspendedLanes,i=e.pingedLanes,o=n&268435455;if(o!==0){var l=o&~a;l!==0?r=$n(l):(i&=o,i!==0&&(r=$n(i)))}else o=n&~a,o!==0?r=$n(o):i!==0&&(r=$n(i));if(r===0)return 0;if(t!==0&&t!==r&&!(t&a)&&(a=r&-r,i=t&-t,a>=i||a===16&&(i&4194240)!==0))return t;if(r&4&&(r|=n&16),t=e.entangledLanes,t!==0)for(e=e.entanglements,t&=r;0<t;)n=31-Ve(t),a=1<<n,r|=e[n],t&=~a;return r}function lp(e,t){switch(e){case 1:case 2:case 4:return t+250;case 8:case 16:case 32:case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return t+5e3;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return-1;case 134217728:case 268435456:case 536870912:case 1073741824:return-1;default:return-1}}function sp(e,t){for(var n=e.suspendedLanes,r=e.pingedLanes,a=e.expirationTimes,i=e.pendingLanes;0<i;){var o=31-Ve(i),l=1<<o,s=a[o];s===-1?(!(l&n)||l&r)&&(a[o]=lp(l,t)):s<=t&&(e.expiredLanes|=l),i&=~l}}function Xi(e){return e=e.pendingLanes&-1073741825,e!==0?e:e&1073741824?1073741824:0}function Nu(){var e=Mr;return Mr<<=1,!(Mr&4194240)&&(Mr=64),e}function yi(e){for(var t=[],n=0;31>n;n++)t.push(e);return t}function wr(e,t,n){e.pendingLanes|=t,t!==536870912&&(e.suspendedLanes=0,e.pingedLanes=0),e=e.eventTimes,t=31-Ve(t),e[t]=n}function up(e,t){var n=e.pendingLanes&~t;e.pendingLanes=t,e.suspendedLanes=0,e.pingedLanes=0,e.expiredLanes&=t,e.mutableReadLanes&=t,e.entangledLanes&=t,t=e.entanglements;var r=e.eventTimes;for(e=e.expirationTimes;0<n;){var a=31-Ve(n),i=1<<a;t[a]=0,r[a]=-1,e[a]=-1,n&=~i}}function Oo(e,t){var n=e.entangledLanes|=t;for(e=e.entanglements;n;){var r=31-Ve(n),a=1<<r;a&t|e[r]&t&&(e[r]|=t),n&=~a}}var F=0;function zu(e){return e&=-e,1<e?4<e?e&268435455?16:536870912:4:1}var Ru,Fo,Lu,Du,Au,Zi=!1,Br=[],Et=null,Ct=null,_t=null,ir=new Map,or=new Map,wt=[],cp="mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset submit".split(" ");function cs(e,t){switch(e){case"focusin":case"focusout":Et=null;break;case"dragenter":case"dragleave":Ct=null;break;case"mouseover":case"mouseout":_t=null;break;case"pointerover":case"pointerout":ir.delete(t.pointerId);break;case"gotpointercapture":case"lostpointercapture":or.delete(t.pointerId)}}function On(e,t,n,r,a,i){return e===null||e.nativeEvent!==i?(e={blockedOn:t,domEventName:n,eventSystemFlags:r,nativeEvent:i,targetContainers:[a]},t!==null&&(t=kr(t),t!==null&&Fo(t)),e):(e.eventSystemFlags|=r,t=e.targetContainers,a!==null&&t.indexOf(a)===-1&&t.push(a),e)}function dp(e,t,n,r,a){switch(t){case"focusin":return Et=On(Et,e,t,n,r,a),!0;case"dragenter":return Ct=On(Ct,e,t,n,r,a),!0;case"mouseover":return _t=On(_t,e,t,n,r,a),!0;case"pointerover":var i=a.pointerId;return ir.set(i,On(ir.get(i)||null,e,t,n,r,a)),!0;case"gotpointercapture":return i=a.pointerId,or.set(i,On(or.get(i)||null,e,t,n,r,a)),!0}return!1}function Iu(e){var t=Ut(e.target);if(t!==null){var n=Zt(t);if(n!==null){if(t=n.tag,t===13){if(t=Eu(n),t!==null){e.blockedOn=t,Au(e.priority,function(){Lu(n)});return}}else if(t===3&&n.stateNode.current.memoizedState.isDehydrated){e.blockedOn=n.tag===3?n.stateNode.containerInfo:null;return}}}e.blockedOn=null}function ea(e){if(e.blockedOn!==null)return!1;for(var t=e.targetContainers;0<t.length;){var n=Ji(e.domEventName,e.eventSystemFlags,t[0],e.nativeEvent);if(n===null){n=e.nativeEvent;var r=new n.constructor(n.type,n);Yi=r,n.target.dispatchEvent(r),Yi=null}else return t=kr(n),t!==null&&Fo(t),e.blockedOn=n,!1;t.shift()}return!0}function ds(e,t,n){ea(e)&&n.delete(t)}function pp(){Zi=!1,Et!==null&&ea(Et)&&(Et=null),Ct!==null&&ea(Ct)&&(Ct=null),_t!==null&&ea(_t)&&(_t=null),ir.forEach(ds),or.forEach(ds)}function Fn(e,t){e.blockedOn===t&&(e.blockedOn=null,Zi||(Zi=!0,Te.unstable_scheduleCallback(Te.unstable_NormalPriority,pp)))}function lr(e){function t(a){return Fn(a,e)}if(0<Br.length){Fn(Br[0],e);for(var n=1;n<Br.length;n++){var r=Br[n];r.blockedOn===e&&(r.blockedOn=null)}}for(Et!==null&&Fn(Et,e),Ct!==null&&Fn(Ct,e),_t!==null&&Fn(_t,e),ir.forEach(t),or.forEach(t),n=0;n<wt.length;n++)r=wt[n],r.blockedOn===e&&(r.blockedOn=null);for(;0<wt.length&&(n=wt[0],n.blockedOn===null);)Iu(n),n.blockedOn===null&&wt.shift()}var vn=ct.ReactCurrentBatchConfig,ha=!0;function fp(e,t,n,r){var a=F,i=vn.transition;vn.transition=null;try{F=1,Mo(e,t,n,r)}finally{F=a,vn.transition=i}}function mp(e,t,n,r){var a=F,i=vn.transition;vn.transition=null;try{F=4,Mo(e,t,n,r)}finally{F=a,vn.transition=i}}function Mo(e,t,n,r){if(ha){var a=Ji(e,t,n,r);if(a===null)Ci(e,t,r,ga,n),cs(e,r);else if(dp(a,e,t,n,r))r.stopPropagation();else if(cs(e,r),t&4&&-1<cp.indexOf(e)){for(;a!==null;){var i=kr(a);if(i!==null&&Ru(i),i=Ji(e,t,n,r),i===null&&Ci(e,t,r,ga,n),i===a)break;a=i}a!==null&&r.stopPropagation()}else Ci(e,t,r,null,n)}}var ga=null;function Ji(e,t,n,r){if(ga=null,e=Ao(r),e=Ut(e),e!==null)if(t=Zt(e),t===null)e=null;else if(n=t.tag,n===13){if(e=Eu(t),e!==null)return e;e=null}else if(n===3){if(t.stateNode.current.memoizedState.isDehydrated)return t.tag===3?t.stateNode.containerInfo:null;e=null}else t!==e&&(e=null);return ga=e,null}function Ou(e){switch(e){case"cancel":case"click":case"close":case"contextmenu":case"copy":case"cut":case"auxclick":case"dblclick":case"dragend":case"dragstart":case"drop":case"focusin":case"focusout":case"input":case"invalid":case"keydown":case"keypress":case"keyup":case"mousedown":case"mouseup":case"paste":case"pause":case"play":case"pointercancel":case"pointerdown":case"pointerup":case"ratechange":case"reset":case"resize":case"seeked":case"submit":case"touchcancel":case"touchend":case"touchstart":case"volumechange":case"change":case"selectionchange":case"textInput":case"compositionstart":case"compositionend":case"compositionupdate":case"beforeblur":case"afterblur":case"beforeinput":case"blur":case"fullscreenchange":case"focus":case"hashchange":case"popstate":case"select":case"selectstart":return 1;case"drag":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"mousemove":case"mouseout":case"mouseover":case"pointermove":case"pointerout":case"pointerover":case"scroll":case"toggle":case"touchmove":case"wheel":case"mouseenter":case"mouseleave":case"pointerenter":case"pointerleave":return 4;case"message":switch(tp()){case Io:return 1;case Pu:return 4;case fa:case np:return 16;case Tu:return 536870912;default:return 16}default:return 16}}var kt=null,jo=null,ta=null;function Fu(){if(ta)return ta;var e,t=jo,n=t.length,r,a="value"in kt?kt.value:kt.textContent,i=a.length;for(e=0;e<n&&t[e]===a[e];e++);var o=n-e;for(r=1;r<=o&&t[n-r]===a[i-r];r++);return ta=a.slice(e,1<r?1-r:void 0)}function na(e){var t=e.keyCode;return"charCode"in e?(e=e.charCode,e===0&&t===13&&(e=13)):e=t,e===10&&(e=13),32<=e||e===13?e:0}function Ur(){return!0}function ps(){return!1}function Ne(e){function t(n,r,a,i,o){this._reactName=n,this._targetInst=a,this.type=r,this.nativeEvent=i,this.target=o,this.currentTarget=null;for(var l in e)e.hasOwnProperty(l)&&(n=e[l],this[l]=n?n(i):i[l]);return this.isDefaultPrevented=(i.defaultPrevented!=null?i.defaultPrevented:i.returnValue===!1)?Ur:ps,this.isPropagationStopped=ps,this}return Y(t.prototype,{preventDefault:function(){this.defaultPrevented=!0;var n=this.nativeEvent;n&&(n.preventDefault?n.preventDefault():typeof n.returnValue!="unknown"&&(n.returnValue=!1),this.isDefaultPrevented=Ur)},stopPropagation:function(){var n=this.nativeEvent;n&&(n.stopPropagation?n.stopPropagation():typeof n.cancelBubble!="unknown"&&(n.cancelBubble=!0),this.isPropagationStopped=Ur)},persist:function(){},isPersistent:Ur}),t}var Tn={eventPhase:0,bubbles:0,cancelable:0,timeStamp:function(e){return e.timeStamp||Date.now()},defaultPrevented:0,isTrusted:0},Bo=Ne(Tn),xr=Y({},Tn,{view:0,detail:0}),hp=Ne(xr),vi,wi,Mn,Ia=Y({},xr,{screenX:0,screenY:0,clientX:0,clientY:0,pageX:0,pageY:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,getModifierState:Uo,button:0,buttons:0,relatedTarget:function(e){return e.relatedTarget===void 0?e.fromElement===e.srcElement?e.toElement:e.fromElement:e.relatedTarget},movementX:function(e){return"movementX"in e?e.movementX:(e!==Mn&&(Mn&&e.type==="mousemove"?(vi=e.screenX-Mn.screenX,wi=e.screenY-Mn.screenY):wi=vi=0,Mn=e),vi)},movementY:function(e){return"movementY"in e?e.movementY:wi}}),fs=Ne(Ia),gp=Y({},Ia,{dataTransfer:0}),yp=Ne(gp),vp=Y({},xr,{relatedTarget:0}),xi=Ne(vp),wp=Y({},Tn,{animationName:0,elapsedTime:0,pseudoElement:0}),xp=Ne(wp),kp=Y({},Tn,{clipboardData:function(e){return"clipboardData"in e?e.clipboardData:window.clipboardData}}),Sp=Ne(kp),Ep=Y({},Tn,{data:0}),ms=Ne(Ep),Cp={Esc:"Escape",Spacebar:" ",Left:"ArrowLeft",Up:"ArrowUp",Right:"ArrowRight",Down:"ArrowDown",Del:"Delete",Win:"OS",Menu:"ContextMenu",Apps:"ContextMenu",Scroll:"ScrollLock",MozPrintableKey:"Unidentified"},_p={8:"Backspace",9:"Tab",12:"Clear",13:"Enter",16:"Shift",17:"Control",18:"Alt",19:"Pause",20:"CapsLock",27:"Escape",32:" ",33:"PageUp",34:"PageDown",35:"End",36:"Home",37:"ArrowLeft",38:"ArrowUp",39:"ArrowRight",40:"ArrowDown",45:"Insert",46:"Delete",112:"F1",113:"F2",114:"F3",115:"F4",116:"F5",117:"F6",118:"F7",119:"F8",120:"F9",121:"F10",122:"F11",123:"F12",144:"NumLock",145:"ScrollLock",224:"Meta"},bp={Alt:"altKey",Control:"ctrlKey",Meta:"metaKey",Shift:"shiftKey"};function Pp(e){var t=this.nativeEvent;return t.getModifierState?t.getModifierState(e):(e=bp[e])?!!t[e]:!1}function Uo(){return Pp}var Tp=Y({},xr,{key:function(e){if(e.key){var t=Cp[e.key]||e.key;if(t!=="Unidentified")return t}return e.type==="keypress"?(e=na(e),e===13?"Enter":String.fromCharCode(e)):e.type==="keydown"||e.type==="keyup"?_p[e.keyCode]||"Unidentified":""},code:0,location:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,repeat:0,locale:0,getModifierState:Uo,charCode:function(e){return e.type==="keypress"?na(e):0},keyCode:function(e){return e.type==="keydown"||e.type==="keyup"?e.keyCode:0},which:function(e){return e.type==="keypress"?na(e):e.type==="keydown"||e.type==="keyup"?e.keyCode:0}}),Np=Ne(Tp),zp=Y({},Ia,{pointerId:0,width:0,height:0,pressure:0,tangentialPressure:0,tiltX:0,tiltY:0,twist:0,pointerType:0,isPrimary:0}),hs=Ne(zp),Rp=Y({},xr,{touches:0,targetTouches:0,changedTouches:0,altKey:0,metaKey:0,ctrlKey:0,shiftKey:0,getModifierState:Uo}),Lp=Ne(Rp),Dp=Y({},Tn,{propertyName:0,elapsedTime:0,pseudoElement:0}),Ap=Ne(Dp),Ip=Y({},Ia,{deltaX:function(e){return"deltaX"in e?e.deltaX:"wheelDeltaX"in e?-e.wheelDeltaX:0},deltaY:function(e){return"deltaY"in e?e.deltaY:"wheelDeltaY"in e?-e.wheelDeltaY:"wheelDelta"in e?-e.wheelDelta:0},deltaZ:0,deltaMode:0}),Op=Ne(Ip),Fp=[9,13,27,32],Wo=ot&&"CompositionEvent"in window,Gn=null;ot&&"documentMode"in document&&(Gn=document.documentMode);var Mp=ot&&"TextEvent"in window&&!Gn,Mu=ot&&(!Wo||Gn&&8<Gn&&11>=Gn),gs=" ",ys=!1;function ju(e,t){switch(e){case"keyup":return Fp.indexOf(t.keyCode)!==-1;case"keydown":return t.keyCode!==229;case"keypress":case"mousedown":case"focusout":return!0;default:return!1}}function Bu(e){return e=e.detail,typeof e=="object"&&"data"in e?e.data:null}var an=!1;function jp(e,t){switch(e){case"compositionend":return Bu(t);case"keypress":return t.which!==32?null:(ys=!0,gs);case"textInput":return e=t.data,e===gs&&ys?null:e;default:return null}}function Bp(e,t){if(an)return e==="compositionend"||!Wo&&ju(e,t)?(e=Fu(),ta=jo=kt=null,an=!1,e):null;switch(e){case"paste":return null;case"keypress":if(!(t.ctrlKey||t.altKey||t.metaKey)||t.ctrlKey&&t.altKey){if(t.char&&1<t.char.length)return t.char;if(t.which)return String.fromCharCode(t.which)}return null;case"compositionend":return Mu&&t.locale!=="ko"?null:t.data;default:return null}}var Up={color:!0,date:!0,datetime:!0,"datetime-local":!0,email:!0,month:!0,number:!0,password:!0,range:!0,search:!0,tel:!0,text:!0,time:!0,url:!0,week:!0};function vs(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t==="input"?!!Up[e.type]:t==="textarea"}function Uu(e,t,n,r){vu(r),t=ya(t,"onChange"),0<t.length&&(n=new Bo("onChange","change",null,n,r),e.push({event:n,listeners:t}))}var Kn=null,sr=null;function Wp(e){Zu(e,0)}function Oa(e){var t=sn(e);if(du(t))return e}function Vp(e,t){if(e==="change")return t}var Wu=!1;ot&&(ot?(Vr="oninput"in document,Vr||(ki=document.createElement("div"),ki.setAttribute("oninput","return;"),Vr=typeof ki.oninput=="function"),Wr=Vr):Wr=!1,Wu=Wr&&(!document.documentMode||9<document.documentMode));var Wr,Vr,ki;function ws(){Kn&&(Kn.detachEvent("onpropertychange",Vu),sr=Kn=null)}function Vu(e){if(e.propertyName==="value"&&Oa(sr)){var t=[];Uu(t,sr,e,Ao(e)),Su(Wp,t)}}function Hp(e,t,n){e==="focusin"?(ws(),Kn=t,sr=n,Kn.attachEvent("onpropertychange",Vu)):e==="focusout"&&ws()}function $p(e){if(e==="selectionchange"||e==="keyup"||e==="keydown")return Oa(sr)}function Qp(e,t){if(e==="click")return Oa(t)}function Yp(e,t){if(e==="input"||e==="change")return Oa(t)}function qp(e,t){return e===t&&(e!==0||1/e===1/t)||e!==e&&t!==t}var $e=typeof Object.is=="function"?Object.is:qp;function ur(e,t){if($e(e,t))return!0;if(typeof e!="object"||e===null||typeof t!="object"||t===null)return!1;var n=Object.keys(e),r=Object.keys(t);if(n.length!==r.length)return!1;for(r=0;r<n.length;r++){var a=n[r];if(!Ii.call(t,a)||!$e(e[a],t[a]))return!1}return!0}function xs(e){for(;e&&e.firstChild;)e=e.firstChild;return e}function ks(e,t){var n=xs(e);e=0;for(var r;n;){if(n.nodeType===3){if(r=e+n.textContent.length,e<=t&&r>=t)return{node:n,offset:t-e};e=r}e:{for(;n;){if(n.nextSibling){n=n.nextSibling;break e}n=n.parentNode}n=void 0}n=xs(n)}}function Hu(e,t){return e&&t?e===t?!0:e&&e.nodeType===3?!1:t&&t.nodeType===3?Hu(e,t.parentNode):"contains"in e?e.contains(t):e.compareDocumentPosition?!!(e.compareDocumentPosition(t)&16):!1:!1}function $u(){for(var e=window,t=ca();t instanceof e.HTMLIFrameElement;){try{var n=typeof t.contentWindow.location.href=="string"}catch{n=!1}if(n)e=t.contentWindow;else break;t=ca(e.document)}return t}function Vo(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t&&(t==="input"&&(e.type==="text"||e.type==="search"||e.type==="tel"||e.type==="url"||e.type==="password")||t==="textarea"||e.contentEditable==="true")}function Gp(e){var t=$u(),n=e.focusedElem,r=e.selectionRange;if(t!==n&&n&&n.ownerDocument&&Hu(n.ownerDocument.documentElement,n)){if(r!==null&&Vo(n)){if(t=r.start,e=r.end,e===void 0&&(e=t),"selectionStart"in n)n.selectionStart=t,n.selectionEnd=Math.min(e,n.value.length);else if(e=(t=n.ownerDocument||document)&&t.defaultView||window,e.getSelection){e=e.getSelection();var a=n.textContent.length,i=Math.min(r.start,a);r=r.end===void 0?i:Math.min(r.end,a),!e.extend&&i>r&&(a=r,r=i,i=a),a=ks(n,i);var o=ks(n,r);a&&o&&(e.rangeCount!==1||e.anchorNode!==a.node||e.anchorOffset!==a.offset||e.focusNode!==o.node||e.focusOffset!==o.offset)&&(t=t.createRange(),t.setStart(a.node,a.offset),e.removeAllRanges(),i>r?(e.addRange(t),e.extend(o.node,o.offset)):(t.setEnd(o.node,o.offset),e.addRange(t)))}}for(t=[],e=n;e=e.parentNode;)e.nodeType===1&&t.push({element:e,left:e.scrollLeft,top:e.scrollTop});for(typeof n.focus=="function"&&n.focus(),n=0;n<t.length;n++)e=t[n],e.element.scrollLeft=e.left,e.element.scrollTop=e.top}}var Kp=ot&&"documentMode"in document&&11>=document.documentMode,on=null,eo=null,Xn=null,to=!1;function Ss(e,t,n){var r=n.window===n?n.document:n.nodeType===9?n:n.ownerDocument;to||on==null||on!==ca(r)||(r=on,"selectionStart"in r&&Vo(r)?r={start:r.selectionStart,end:r.selectionEnd}:(r=(r.ownerDocument&&r.ownerDocument.defaultView||window).getSelection(),r={anchorNode:r.anchorNode,anchorOffset:r.anchorOffset,focusNode:r.focusNode,focusOffset:r.focusOffset}),Xn&&ur(Xn,r)||(Xn=r,r=ya(eo,"onSelect"),0<r.length&&(t=new Bo("onSelect","select",null,t,n),e.push({event:t,listeners:r}),t.target=on)))}function Hr(e,t){var n={};return n[e.toLowerCase()]=t.toLowerCase(),n["Webkit"+e]="webkit"+t,n["Moz"+e]="moz"+t,n}var ln={animationend:Hr("Animation","AnimationEnd"),animationiteration:Hr("Animation","AnimationIteration"),animationstart:Hr("Animation","AnimationStart"),transitionend:Hr("Transition","TransitionEnd")},Si={},Qu={};ot&&(Qu=document.createElement("div").style,"AnimationEvent"in window||(delete ln.animationend.animation,delete ln.animationiteration.animation,delete ln.animationstart.animation),"TransitionEvent"in window||delete ln.transitionend.transition);function Fa(e){if(Si[e])return Si[e];if(!ln[e])return e;var t=ln[e],n;for(n in t)if(t.hasOwnProperty(n)&&n in Qu)return Si[e]=t[n];return e}var Yu=Fa("animationend"),qu=Fa("animationiteration"),Gu=Fa("animationstart"),Ku=Fa("transitionend"),Xu=new Map,Es="abort auxClick cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll toggle touchMove waiting wheel".split(" ");function Dt(e,t){Xu.set(e,t),Xt(t,[e])}for($r=0;$r<Es.length;$r++)Qr=Es[$r],Cs=Qr.toLowerCase(),_s=Qr[0].toUpperCase()+Qr.slice(1),Dt(Cs,"on"+_s);var Qr,Cs,_s,$r;Dt(Yu,"onAnimationEnd");Dt(qu,"onAnimationIteration");Dt(Gu,"onAnimationStart");Dt("dblclick","onDoubleClick");Dt("focusin","onFocus");Dt("focusout","onBlur");Dt(Ku,"onTransitionEnd");kn("onMouseEnter",["mouseout","mouseover"]);kn("onMouseLeave",["mouseout","mouseover"]);kn("onPointerEnter",["pointerout","pointerover"]);kn("onPointerLeave",["pointerout","pointerover"]);Xt("onChange","change click focusin focusout input keydown keyup selectionchange".split(" "));Xt("onSelect","focusout contextmenu dragend focusin keydown keyup mousedown mouseup selectionchange".split(" "));Xt("onBeforeInput",["compositionend","keypress","textInput","paste"]);Xt("onCompositionEnd","compositionend focusout keydown keypress keyup mousedown".split(" "));Xt("onCompositionStart","compositionstart focusout keydown keypress keyup mousedown".split(" "));Xt("onCompositionUpdate","compositionupdate focusout keydown keypress keyup mousedown".split(" "));var Qn="abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting".split(" "),Xp=new Set("cancel close invalid load scroll toggle".split(" ").concat(Qn));function bs(e,t,n){var r=e.type||"unknown-event";e.currentTarget=n,Xd(r,t,void 0,e),e.currentTarget=null}function Zu(e,t){t=(t&4)!==0;for(var n=0;n<e.length;n++){var r=e[n],a=r.event;r=r.listeners;e:{var i=void 0;if(t)for(var o=r.length-1;0<=o;o--){var l=r[o],s=l.instance,c=l.currentTarget;if(l=l.listener,s!==i&&a.isPropagationStopped())break e;bs(a,l,c),i=s}else for(o=0;o<r.length;o++){if(l=r[o],s=l.instance,c=l.currentTarget,l=l.listener,s!==i&&a.isPropagationStopped())break e;bs(a,l,c),i=s}}}if(pa)throw e=Ki,pa=!1,Ki=null,e}function W(e,t){var n=t[oo];n===void 0&&(n=t[oo]=new Set);var r=e+"__bubble";n.has(r)||(Ju(t,e,2,!1),n.add(r))}function Ei(e,t,n){var r=0;t&&(r|=4),Ju(n,e,r,t)}var Yr="_reactListening"+Math.random().toString(36).slice(2);function cr(e){if(!e[Yr]){e[Yr]=!0,ou.forEach(function(n){n!=="selectionchange"&&(Xp.has(n)||Ei(n,!1,e),Ei(n,!0,e))});var t=e.nodeType===9?e:e.ownerDocument;t===null||t[Yr]||(t[Yr]=!0,Ei("selectionchange",!1,t))}}function Ju(e,t,n,r){switch(Ou(t)){case 1:var a=fp;break;case 4:a=mp;break;default:a=Mo}n=a.bind(null,t,n,e),a=void 0,!Gi||t!=="touchstart"&&t!=="touchmove"&&t!=="wheel"||(a=!0),r?a!==void 0?e.addEventListener(t,n,{capture:!0,passive:a}):e.addEventListener(t,n,!0):a!==void 0?e.addEventListener(t,n,{passive:a}):e.addEventListener(t,n,!1)}function Ci(e,t,n,r,a){var i=r;if(!(t&1)&&!(t&2)&&r!==null)e:for(;;){if(r===null)return;var o=r.tag;if(o===3||o===4){var l=r.stateNode.containerInfo;if(l===a||l.nodeType===8&&l.parentNode===a)break;if(o===4)for(o=r.return;o!==null;){var s=o.tag;if((s===3||s===4)&&(s=o.stateNode.containerInfo,s===a||s.nodeType===8&&s.parentNode===a))return;o=o.return}for(;l!==null;){if(o=Ut(l),o===null)return;if(s=o.tag,s===5||s===6){r=i=o;continue e}l=l.parentNode}}r=r.return}Su(function(){var c=i,m=Ao(n),f=[];e:{var h=Xu.get(e);if(h!==void 0){var y=Bo,k=e;switch(e){case"keypress":if(na(n)===0)break e;case"keydown":case"keyup":y=Np;break;case"focusin":k="focus",y=xi;break;case"focusout":k="blur",y=xi;break;case"beforeblur":case"afterblur":y=xi;break;case"click":if(n.button===2)break e;case"auxclick":case"dblclick":case"mousedown":case"mousemove":case"mouseup":case"mouseout":case"mouseover":case"contextmenu":y=fs;break;case"drag":case"dragend":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"dragstart":case"drop":y=yp;break;case"touchcancel":case"touchend":case"touchmove":case"touchstart":y=Lp;break;case Yu:case qu:case Gu:y=xp;break;case Ku:y=Ap;break;case"scroll":y=hp;break;case"wheel":y=Op;break;case"copy":case"cut":case"paste":y=Sp;break;case"gotpointercapture":case"lostpointercapture":case"pointercancel":case"pointerdown":case"pointermove":case"pointerout":case"pointerover":case"pointerup":y=hs}var w=(t&4)!==0,b=!w&&e==="scroll",d=w?h!==null?h+"Capture":null:h;w=[];for(var u=c,p;u!==null;){p=u;var g=p.stateNode;if(p.tag===5&&g!==null&&(p=g,d!==null&&(g=ar(u,d),g!=null&&w.push(dr(u,g,p)))),b)break;u=u.return}0<w.length&&(h=new y(h,k,null,n,m),f.push({event:h,listeners:w}))}}if(!(t&7)){e:{if(h=e==="mouseover"||e==="pointerover",y=e==="mouseout"||e==="pointerout",h&&n!==Yi&&(k=n.relatedTarget||n.fromElement)&&(Ut(k)||k[lt]))break e;if((y||h)&&(h=m.window===m?m:(h=m.ownerDocument)?h.defaultView||h.parentWindow:window,y?(k=n.relatedTarget||n.toElement,y=c,k=k?Ut(k):null,k!==null&&(b=Zt(k),k!==b||k.tag!==5&&k.tag!==6)&&(k=null)):(y=null,k=c),y!==k)){if(w=fs,g="onMouseLeave",d="onMouseEnter",u="mouse",(e==="pointerout"||e==="pointerover")&&(w=hs,g="onPointerLeave",d="onPointerEnter",u="pointer"),b=y==null?h:sn(y),p=k==null?h:sn(k),h=new w(g,u+"leave",y,n,m),h.target=b,h.relatedTarget=p,g=null,Ut(m)===c&&(w=new w(d,u+"enter",k,n,m),w.target=p,w.relatedTarget=b,g=w),b=g,y&&k)t:{for(w=y,d=k,u=0,p=w;p;p=tn(p))u++;for(p=0,g=d;g;g=tn(g))p++;for(;0<u-p;)w=tn(w),u--;for(;0<p-u;)d=tn(d),p--;for(;u--;){if(w===d||d!==null&&w===d.alternate)break t;w=tn(w),d=tn(d)}w=null}else w=null;y!==null&&Ps(f,h,y,w,!1),k!==null&&b!==null&&Ps(f,b,k,w,!0)}}e:{if(h=c?sn(c):window,y=h.nodeName&&h.nodeName.toLowerCase(),y==="select"||y==="input"&&h.type==="file")var v=Vp;else if(vs(h))if(Wu)v=Yp;else{v=$p;var x=Hp}else(y=h.nodeName)&&y.toLowerCase()==="input"&&(h.type==="checkbox"||h.type==="radio")&&(v=Qp);if(v&&(v=v(e,c))){Uu(f,v,n,m);break e}x&&x(e,h,c),e==="focusout"&&(x=h._wrapperState)&&x.controlled&&h.type==="number"&&Wi(h,"number",h.value)}switch(x=c?sn(c):window,e){case"focusin":(vs(x)||x.contentEditable==="true")&&(on=x,eo=c,Xn=null);break;case"focusout":Xn=eo=on=null;break;case"mousedown":to=!0;break;case"contextmenu":case"mouseup":case"dragend":to=!1,Ss(f,n,m);break;case"selectionchange":if(Kp)break;case"keydown":case"keyup":Ss(f,n,m)}var E;if(Wo)e:{switch(e){case"compositionstart":var C="onCompositionStart";break e;case"compositionend":C="onCompositionEnd";break e;case"compositionupdate":C="onCompositionUpdate";break e}C=void 0}else an?ju(e,n)&&(C="onCompositionEnd"):e==="keydown"&&n.keyCode===229&&(C="onCompositionStart");C&&(Mu&&n.locale!=="ko"&&(an||C!=="onCompositionStart"?C==="onCompositionEnd"&&an&&(E=Fu()):(kt=m,jo="value"in kt?kt.value:kt.textContent,an=!0)),x=ya(c,C),0<x.length&&(C=new ms(C,e,null,n,m),f.push({event:C,listeners:x}),E?C.data=E:(E=Bu(n),E!==null&&(C.data=E)))),(E=Mp?jp(e,n):Bp(e,n))&&(c=ya(c,"onBeforeInput"),0<c.length&&(m=new ms("onBeforeInput","beforeinput",null,n,m),f.push({event:m,listeners:c}),m.data=E))}Zu(f,t)})}function dr(e,t,n){return{instance:e,listener:t,currentTarget:n}}function ya(e,t){for(var n=t+"Capture",r=[];e!==null;){var a=e,i=a.stateNode;a.tag===5&&i!==null&&(a=i,i=ar(e,n),i!=null&&r.unshift(dr(e,i,a)),i=ar(e,t),i!=null&&r.push(dr(e,i,a))),e=e.return}return r}function tn(e){if(e===null)return null;do e=e.return;while(e&&e.tag!==5);return e||null}function Ps(e,t,n,r,a){for(var i=t._reactName,o=[];n!==null&&n!==r;){var l=n,s=l.alternate,c=l.stateNode;if(s!==null&&s===r)break;l.tag===5&&c!==null&&(l=c,a?(s=ar(n,i),s!=null&&o.unshift(dr(n,s,l))):a||(s=ar(n,i),s!=null&&o.push(dr(n,s,l)))),n=n.return}o.length!==0&&e.push({event:t,listeners:o})}var Zp=/\r\n?/g,Jp=/\u0000|\uFFFD/g;function Ts(e){return(typeof e=="string"?e:""+e).replace(Zp,`
`).replace(Jp,"")}function qr(e,t,n){if(t=Ts(t),Ts(e)!==t&&n)throw Error(S(425))}function va(){}var no=null,ro=null;function ao(e,t){return e==="textarea"||e==="noscript"||typeof t.children=="string"||typeof t.children=="number"||typeof t.dangerouslySetInnerHTML=="object"&&t.dangerouslySetInnerHTML!==null&&t.dangerouslySetInnerHTML.__html!=null}var io=typeof setTimeout=="function"?setTimeout:void 0,ef=typeof clearTimeout=="function"?clearTimeout:void 0,Ns=typeof Promise=="function"?Promise:void 0,tf=typeof queueMicrotask=="function"?queueMicrotask:typeof Ns<"u"?function(e){return Ns.resolve(null).then(e).catch(nf)}:io;function nf(e){setTimeout(function(){throw e})}function _i(e,t){var n=t,r=0;do{var a=n.nextSibling;if(e.removeChild(n),a&&a.nodeType===8)if(n=a.data,n==="/$"){if(r===0){e.removeChild(a),lr(t);return}r--}else n!=="$"&&n!=="$?"&&n!=="$!"||r++;n=a}while(n);lr(t)}function bt(e){for(;e!=null;e=e.nextSibling){var t=e.nodeType;if(t===1||t===3)break;if(t===8){if(t=e.data,t==="$"||t==="$!"||t==="$?")break;if(t==="/$")return null}}return e}function zs(e){e=e.previousSibling;for(var t=0;e;){if(e.nodeType===8){var n=e.data;if(n==="$"||n==="$!"||n==="$?"){if(t===0)return e;t--}else n==="/$"&&t++}e=e.previousSibling}return null}var Nn=Math.random().toString(36).slice(2),Xe="__reactFiber$"+Nn,pr="__reactProps$"+Nn,lt="__reactContainer$"+Nn,oo="__reactEvents$"+Nn,rf="__reactListeners$"+Nn,af="__reactHandles$"+Nn;function Ut(e){var t=e[Xe];if(t)return t;for(var n=e.parentNode;n;){if(t=n[lt]||n[Xe]){if(n=t.alternate,t.child!==null||n!==null&&n.child!==null)for(e=zs(e);e!==null;){if(n=e[Xe])return n;e=zs(e)}return t}e=n,n=e.parentNode}return null}function kr(e){return e=e[Xe]||e[lt],!e||e.tag!==5&&e.tag!==6&&e.tag!==13&&e.tag!==3?null:e}function sn(e){if(e.tag===5||e.tag===6)return e.stateNode;throw Error(S(33))}function Ma(e){return e[pr]||null}var lo=[],un=-1;function At(e){return{current:e}}function V(e){0>un||(e.current=lo[un],lo[un]=null,un--)}function U(e,t){un++,lo[un]=e.current,e.current=t}var Lt={},fe=At(Lt),Se=At(!1),Qt=Lt;function Sn(e,t){var n=e.type.contextTypes;if(!n)return Lt;var r=e.stateNode;if(r&&r.__reactInternalMemoizedUnmaskedChildContext===t)return r.__reactInternalMemoizedMaskedChildContext;var a={},i;for(i in n)a[i]=t[i];return r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=t,e.__reactInternalMemoizedMaskedChildContext=a),a}function Ee(e){return e=e.childContextTypes,e!=null}function wa(){V(Se),V(fe)}function Rs(e,t,n){if(fe.current!==Lt)throw Error(S(168));U(fe,t),U(Se,n)}function ec(e,t,n){var r=e.stateNode;if(t=t.childContextTypes,typeof r.getChildContext!="function")return n;r=r.getChildContext();for(var a in r)if(!(a in t))throw Error(S(108,Hd(e)||"Unknown",a));return Y({},n,r)}function xa(e){return e=(e=e.stateNode)&&e.__reactInternalMemoizedMergedChildContext||Lt,Qt=fe.current,U(fe,e),U(Se,Se.current),!0}function Ls(e,t,n){var r=e.stateNode;if(!r)throw Error(S(169));n?(e=ec(e,t,Qt),r.__reactInternalMemoizedMergedChildContext=e,V(Se),V(fe),U(fe,e)):V(Se),U(Se,n)}var nt=null,ja=!1,bi=!1;function tc(e){nt===null?nt=[e]:nt.push(e)}function of(e){ja=!0,tc(e)}function It(){if(!bi&&nt!==null){bi=!0;var e=0,t=F;try{var n=nt;for(F=1;e<n.length;e++){var r=n[e];do r=r(!0);while(r!==null)}nt=null,ja=!1}catch(a){throw nt!==null&&(nt=nt.slice(e+1)),bu(Io,It),a}finally{F=t,bi=!1}}return null}var cn=[],dn=0,ka=null,Sa=0,Le=[],De=0,Yt=null,rt=1,at="";function jt(e,t){cn[dn++]=Sa,cn[dn++]=ka,ka=e,Sa=t}function nc(e,t,n){Le[De++]=rt,Le[De++]=at,Le[De++]=Yt,Yt=e;var r=rt;e=at;var a=32-Ve(r)-1;r&=~(1<<a),n+=1;var i=32-Ve(t)+a;if(30<i){var o=a-a%5;i=(r&(1<<o)-1).toString(32),r>>=o,a-=o,rt=1<<32-Ve(t)+a|n<<a|r,at=i+e}else rt=1<<i|n<<a|r,at=e}function Ho(e){e.return!==null&&(jt(e,1),nc(e,1,0))}function $o(e){for(;e===ka;)ka=cn[--dn],cn[dn]=null,Sa=cn[--dn],cn[dn]=null;for(;e===Yt;)Yt=Le[--De],Le[De]=null,at=Le[--De],Le[De]=null,rt=Le[--De],Le[De]=null}var Pe=null,be=null,H=!1,We=null;function rc(e,t){var n=Ae(5,null,null,0);n.elementType="DELETED",n.stateNode=t,n.return=e,t=e.deletions,t===null?(e.deletions=[n],e.flags|=16):t.push(n)}function Ds(e,t){switch(e.tag){case 5:var n=e.type;return t=t.nodeType!==1||n.toLowerCase()!==t.nodeName.toLowerCase()?null:t,t!==null?(e.stateNode=t,Pe=e,be=bt(t.firstChild),!0):!1;case 6:return t=e.pendingProps===""||t.nodeType!==3?null:t,t!==null?(e.stateNode=t,Pe=e,be=null,!0):!1;case 13:return t=t.nodeType!==8?null:t,t!==null?(n=Yt!==null?{id:rt,overflow:at}:null,e.memoizedState={dehydrated:t,treeContext:n,retryLane:1073741824},n=Ae(18,null,null,0),n.stateNode=t,n.return=e,e.child=n,Pe=e,be=null,!0):!1;default:return!1}}function so(e){return(e.mode&1)!==0&&(e.flags&128)===0}function uo(e){if(H){var t=be;if(t){var n=t;if(!Ds(e,t)){if(so(e))throw Error(S(418));t=bt(n.nextSibling);var r=Pe;t&&Ds(e,t)?rc(r,n):(e.flags=e.flags&-4097|2,H=!1,Pe=e)}}else{if(so(e))throw Error(S(418));e.flags=e.flags&-4097|2,H=!1,Pe=e}}}function As(e){for(e=e.return;e!==null&&e.tag!==5&&e.tag!==3&&e.tag!==13;)e=e.return;Pe=e}function Gr(e){if(e!==Pe)return!1;if(!H)return As(e),H=!0,!1;var t;if((t=e.tag!==3)&&!(t=e.tag!==5)&&(t=e.type,t=t!=="head"&&t!=="body"&&!ao(e.type,e.memoizedProps)),t&&(t=be)){if(so(e))throw ac(),Error(S(418));for(;t;)rc(e,t),t=bt(t.nextSibling)}if(As(e),e.tag===13){if(e=e.memoizedState,e=e!==null?e.dehydrated:null,!e)throw Error(S(317));e:{for(e=e.nextSibling,t=0;e;){if(e.nodeType===8){var n=e.data;if(n==="/$"){if(t===0){be=bt(e.nextSibling);break e}t--}else n!=="$"&&n!=="$!"&&n!=="$?"||t++}e=e.nextSibling}be=null}}else be=Pe?bt(e.stateNode.nextSibling):null;return!0}function ac(){for(var e=be;e;)e=bt(e.nextSibling)}function En(){be=Pe=null,H=!1}function Qo(e){We===null?We=[e]:We.push(e)}var lf=ct.ReactCurrentBatchConfig;function jn(e,t,n){if(e=n.ref,e!==null&&typeof e!="function"&&typeof e!="object"){if(n._owner){if(n=n._owner,n){if(n.tag!==1)throw Error(S(309));var r=n.stateNode}if(!r)throw Error(S(147,e));var a=r,i=""+e;return t!==null&&t.ref!==null&&typeof t.ref=="function"&&t.ref._stringRef===i?t.ref:(t=function(o){var l=a.refs;o===null?delete l[i]:l[i]=o},t._stringRef=i,t)}if(typeof e!="string")throw Error(S(284));if(!n._owner)throw Error(S(290,e))}return e}function Kr(e,t){throw e=Object.prototype.toString.call(t),Error(S(31,e==="[object Object]"?"object with keys {"+Object.keys(t).join(", ")+"}":e))}function Is(e){var t=e._init;return t(e._payload)}function ic(e){function t(d,u){if(e){var p=d.deletions;p===null?(d.deletions=[u],d.flags|=16):p.push(u)}}function n(d,u){if(!e)return null;for(;u!==null;)t(d,u),u=u.sibling;return null}function r(d,u){for(d=new Map;u!==null;)u.key!==null?d.set(u.key,u):d.set(u.index,u),u=u.sibling;return d}function a(d,u){return d=zt(d,u),d.index=0,d.sibling=null,d}function i(d,u,p){return d.index=p,e?(p=d.alternate,p!==null?(p=p.index,p<u?(d.flags|=2,u):p):(d.flags|=2,u)):(d.flags|=1048576,u)}function o(d){return e&&d.alternate===null&&(d.flags|=2),d}function l(d,u,p,g){return u===null||u.tag!==6?(u=Di(p,d.mode,g),u.return=d,u):(u=a(u,p),u.return=d,u)}function s(d,u,p,g){var v=p.type;return v===rn?m(d,u,p.props.children,g,p.key):u!==null&&(u.elementType===v||typeof v=="object"&&v!==null&&v.$$typeof===yt&&Is(v)===u.type)?(g=a(u,p.props),g.ref=jn(d,u,p),g.return=d,g):(g=ua(p.type,p.key,p.props,null,d.mode,g),g.ref=jn(d,u,p),g.return=d,g)}function c(d,u,p,g){return u===null||u.tag!==4||u.stateNode.containerInfo!==p.containerInfo||u.stateNode.implementation!==p.implementation?(u=Ai(p,d.mode,g),u.return=d,u):(u=a(u,p.children||[]),u.return=d,u)}function m(d,u,p,g,v){return u===null||u.tag!==7?(u=$t(p,d.mode,g,v),u.return=d,u):(u=a(u,p),u.return=d,u)}function f(d,u,p){if(typeof u=="string"&&u!==""||typeof u=="number")return u=Di(""+u,d.mode,p),u.return=d,u;if(typeof u=="object"&&u!==null){switch(u.$$typeof){case Ir:return p=ua(u.type,u.key,u.props,null,d.mode,p),p.ref=jn(d,null,u),p.return=d,p;case nn:return u=Ai(u,d.mode,p),u.return=d,u;case yt:var g=u._init;return f(d,g(u._payload),p)}if(Hn(u)||In(u))return u=$t(u,d.mode,p,null),u.return=d,u;Kr(d,u)}return null}function h(d,u,p,g){var v=u!==null?u.key:null;if(typeof p=="string"&&p!==""||typeof p=="number")return v!==null?null:l(d,u,""+p,g);if(typeof p=="object"&&p!==null){switch(p.$$typeof){case Ir:return p.key===v?s(d,u,p,g):null;case nn:return p.key===v?c(d,u,p,g):null;case yt:return v=p._init,h(d,u,v(p._payload),g)}if(Hn(p)||In(p))return v!==null?null:m(d,u,p,g,null);Kr(d,p)}return null}function y(d,u,p,g,v){if(typeof g=="string"&&g!==""||typeof g=="number")return d=d.get(p)||null,l(u,d,""+g,v);if(typeof g=="object"&&g!==null){switch(g.$$typeof){case Ir:return d=d.get(g.key===null?p:g.key)||null,s(u,d,g,v);case nn:return d=d.get(g.key===null?p:g.key)||null,c(u,d,g,v);case yt:var x=g._init;return y(d,u,p,x(g._payload),v)}if(Hn(g)||In(g))return d=d.get(p)||null,m(u,d,g,v,null);Kr(u,g)}return null}function k(d,u,p,g){for(var v=null,x=null,E=u,C=u=0,P=null;E!==null&&C<p.length;C++){E.index>C?(P=E,E=null):P=E.sibling;var _=h(d,E,p[C],g);if(_===null){E===null&&(E=P);break}e&&E&&_.alternate===null&&t(d,E),u=i(_,u,C),x===null?v=_:x.sibling=_,x=_,E=P}if(C===p.length)return n(d,E),H&&jt(d,C),v;if(E===null){for(;C<p.length;C++)E=f(d,p[C],g),E!==null&&(u=i(E,u,C),x===null?v=E:x.sibling=E,x=E);return H&&jt(d,C),v}for(E=r(d,E);C<p.length;C++)P=y(E,d,C,p[C],g),P!==null&&(e&&P.alternate!==null&&E.delete(P.key===null?C:P.key),u=i(P,u,C),x===null?v=P:x.sibling=P,x=P);return e&&E.forEach(function(L){return t(d,L)}),H&&jt(d,C),v}function w(d,u,p,g){var v=In(p);if(typeof v!="function")throw Error(S(150));if(p=v.call(p),p==null)throw Error(S(151));for(var x=v=null,E=u,C=u=0,P=null,_=p.next();E!==null&&!_.done;C++,_=p.next()){E.index>C?(P=E,E=null):P=E.sibling;var L=h(d,E,_.value,g);if(L===null){E===null&&(E=P);break}e&&E&&L.alternate===null&&t(d,E),u=i(L,u,C),x===null?v=L:x.sibling=L,x=L,E=P}if(_.done)return n(d,E),H&&jt(d,C),v;if(E===null){for(;!_.done;C++,_=p.next())_=f(d,_.value,g),_!==null&&(u=i(_,u,C),x===null?v=_:x.sibling=_,x=_);return H&&jt(d,C),v}for(E=r(d,E);!_.done;C++,_=p.next())_=y(E,d,C,_.value,g),_!==null&&(e&&_.alternate!==null&&E.delete(_.key===null?C:_.key),u=i(_,u,C),x===null?v=_:x.sibling=_,x=_);return e&&E.forEach(function(Z){return t(d,Z)}),H&&jt(d,C),v}function b(d,u,p,g){if(typeof p=="object"&&p!==null&&p.type===rn&&p.key===null&&(p=p.props.children),typeof p=="object"&&p!==null){switch(p.$$typeof){case Ir:e:{for(var v=p.key,x=u;x!==null;){if(x.key===v){if(v=p.type,v===rn){if(x.tag===7){n(d,x.sibling),u=a(x,p.props.children),u.return=d,d=u;break e}}else if(x.elementType===v||typeof v=="object"&&v!==null&&v.$$typeof===yt&&Is(v)===x.type){n(d,x.sibling),u=a(x,p.props),u.ref=jn(d,x,p),u.return=d,d=u;break e}n(d,x);break}else t(d,x);x=x.sibling}p.type===rn?(u=$t(p.props.children,d.mode,g,p.key),u.return=d,d=u):(g=ua(p.type,p.key,p.props,null,d.mode,g),g.ref=jn(d,u,p),g.return=d,d=g)}return o(d);case nn:e:{for(x=p.key;u!==null;){if(u.key===x)if(u.tag===4&&u.stateNode.containerInfo===p.containerInfo&&u.stateNode.implementation===p.implementation){n(d,u.sibling),u=a(u,p.children||[]),u.return=d,d=u;break e}else{n(d,u);break}else t(d,u);u=u.sibling}u=Ai(p,d.mode,g),u.return=d,d=u}return o(d);case yt:return x=p._init,b(d,u,x(p._payload),g)}if(Hn(p))return k(d,u,p,g);if(In(p))return w(d,u,p,g);Kr(d,p)}return typeof p=="string"&&p!==""||typeof p=="number"?(p=""+p,u!==null&&u.tag===6?(n(d,u.sibling),u=a(u,p),u.return=d,d=u):(n(d,u),u=Di(p,d.mode,g),u.return=d,d=u),o(d)):n(d,u)}return b}var Cn=ic(!0),oc=ic(!1),Ea=At(null),Ca=null,pn=null,Yo=null;function qo(){Yo=pn=Ca=null}function Go(e){var t=Ea.current;V(Ea),e._currentValue=t}function co(e,t,n){for(;e!==null;){var r=e.alternate;if((e.childLanes&t)!==t?(e.childLanes|=t,r!==null&&(r.childLanes|=t)):r!==null&&(r.childLanes&t)!==t&&(r.childLanes|=t),e===n)break;e=e.return}}function wn(e,t){Ca=e,Yo=pn=null,e=e.dependencies,e!==null&&e.firstContext!==null&&(e.lanes&t&&(ke=!0),e.firstContext=null)}function Oe(e){var t=e._currentValue;if(Yo!==e)if(e={context:e,memoizedValue:t,next:null},pn===null){if(Ca===null)throw Error(S(308));pn=e,Ca.dependencies={lanes:0,firstContext:e}}else pn=pn.next=e;return t}var Wt=null;function Ko(e){Wt===null?Wt=[e]:Wt.push(e)}function lc(e,t,n,r){var a=t.interleaved;return a===null?(n.next=n,Ko(t)):(n.next=a.next,a.next=n),t.interleaved=n,st(e,r)}function st(e,t){e.lanes|=t;var n=e.alternate;for(n!==null&&(n.lanes|=t),n=e,e=e.return;e!==null;)e.childLanes|=t,n=e.alternate,n!==null&&(n.childLanes|=t),n=e,e=e.return;return n.tag===3?n.stateNode:null}var vt=!1;function Xo(e){e.updateQueue={baseState:e.memoizedState,firstBaseUpdate:null,lastBaseUpdate:null,shared:{pending:null,interleaved:null,lanes:0},effects:null}}function sc(e,t){e=e.updateQueue,t.updateQueue===e&&(t.updateQueue={baseState:e.baseState,firstBaseUpdate:e.firstBaseUpdate,lastBaseUpdate:e.lastBaseUpdate,shared:e.shared,effects:e.effects})}function it(e,t){return{eventTime:e,lane:t,tag:0,payload:null,callback:null,next:null}}function Pt(e,t,n){var r=e.updateQueue;if(r===null)return null;if(r=r.shared,I&2){var a=r.pending;return a===null?t.next=t:(t.next=a.next,a.next=t),r.pending=t,st(e,n)}return a=r.interleaved,a===null?(t.next=t,Ko(r)):(t.next=a.next,a.next=t),r.interleaved=t,st(e,n)}function ra(e,t,n){if(t=t.updateQueue,t!==null&&(t=t.shared,(n&4194240)!==0)){var r=t.lanes;r&=e.pendingLanes,n|=r,t.lanes=n,Oo(e,n)}}function Os(e,t){var n=e.updateQueue,r=e.alternate;if(r!==null&&(r=r.updateQueue,n===r)){var a=null,i=null;if(n=n.firstBaseUpdate,n!==null){do{var o={eventTime:n.eventTime,lane:n.lane,tag:n.tag,payload:n.payload,callback:n.callback,next:null};i===null?a=i=o:i=i.next=o,n=n.next}while(n!==null);i===null?a=i=t:i=i.next=t}else a=i=t;n={baseState:r.baseState,firstBaseUpdate:a,lastBaseUpdate:i,shared:r.shared,effects:r.effects},e.updateQueue=n;return}e=n.lastBaseUpdate,e===null?n.firstBaseUpdate=t:e.next=t,n.lastBaseUpdate=t}function _a(e,t,n,r){var a=e.updateQueue;vt=!1;var i=a.firstBaseUpdate,o=a.lastBaseUpdate,l=a.shared.pending;if(l!==null){a.shared.pending=null;var s=l,c=s.next;s.next=null,o===null?i=c:o.next=c,o=s;var m=e.alternate;m!==null&&(m=m.updateQueue,l=m.lastBaseUpdate,l!==o&&(l===null?m.firstBaseUpdate=c:l.next=c,m.lastBaseUpdate=s))}if(i!==null){var f=a.baseState;o=0,m=c=s=null,l=i;do{var h=l.lane,y=l.eventTime;if((r&h)===h){m!==null&&(m=m.next={eventTime:y,lane:0,tag:l.tag,payload:l.payload,callback:l.callback,next:null});e:{var k=e,w=l;switch(h=t,y=n,w.tag){case 1:if(k=w.payload,typeof k=="function"){f=k.call(y,f,h);break e}f=k;break e;case 3:k.flags=k.flags&-65537|128;case 0:if(k=w.payload,h=typeof k=="function"?k.call(y,f,h):k,h==null)break e;f=Y({},f,h);break e;case 2:vt=!0}}l.callback!==null&&l.lane!==0&&(e.flags|=64,h=a.effects,h===null?a.effects=[l]:h.push(l))}else y={eventTime:y,lane:h,tag:l.tag,payload:l.payload,callback:l.callback,next:null},m===null?(c=m=y,s=f):m=m.next=y,o|=h;if(l=l.next,l===null){if(l=a.shared.pending,l===null)break;h=l,l=h.next,h.next=null,a.lastBaseUpdate=h,a.shared.pending=null}}while(!0);if(m===null&&(s=f),a.baseState=s,a.firstBaseUpdate=c,a.lastBaseUpdate=m,t=a.shared.interleaved,t!==null){a=t;do o|=a.lane,a=a.next;while(a!==t)}else i===null&&(a.shared.lanes=0);Gt|=o,e.lanes=o,e.memoizedState=f}}function Fs(e,t,n){if(e=t.effects,t.effects=null,e!==null)for(t=0;t<e.length;t++){var r=e[t],a=r.callback;if(a!==null){if(r.callback=null,r=n,typeof a!="function")throw Error(S(191,a));a.call(r)}}}var Sr={},Je=At(Sr),fr=At(Sr),mr=At(Sr);function Vt(e){if(e===Sr)throw Error(S(174));return e}function Zo(e,t){switch(U(mr,t),U(fr,e),U(Je,Sr),e=t.nodeType,e){case 9:case 11:t=(t=t.documentElement)?t.namespaceURI:Hi(null,"");break;default:e=e===8?t.parentNode:t,t=e.namespaceURI||null,e=e.tagName,t=Hi(t,e)}V(Je),U(Je,t)}function _n(){V(Je),V(fr),V(mr)}function uc(e){Vt(mr.current);var t=Vt(Je.current),n=Hi(t,e.type);t!==n&&(U(fr,e),U(Je,n))}function Jo(e){fr.current===e&&(V(Je),V(fr))}var $=At(0);function ba(e){for(var t=e;t!==null;){if(t.tag===13){var n=t.memoizedState;if(n!==null&&(n=n.dehydrated,n===null||n.data==="$?"||n.data==="$!"))return t}else if(t.tag===19&&t.memoizedProps.revealOrder!==void 0){if(t.flags&128)return t}else if(t.child!==null){t.child.return=t,t=t.child;continue}if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return null;t=t.return}t.sibling.return=t.return,t=t.sibling}return null}var Pi=[];function el(){for(var e=0;e<Pi.length;e++)Pi[e]._workInProgressVersionPrimary=null;Pi.length=0}var aa=ct.ReactCurrentDispatcher,Ti=ct.ReactCurrentBatchConfig,qt=0,Q=null,ee=null,ne=null,Pa=!1,Zn=!1,hr=0,sf=0;function ce(){throw Error(S(321))}function tl(e,t){if(t===null)return!1;for(var n=0;n<t.length&&n<e.length;n++)if(!$e(e[n],t[n]))return!1;return!0}function nl(e,t,n,r,a,i){if(qt=i,Q=t,t.memoizedState=null,t.updateQueue=null,t.lanes=0,aa.current=e===null||e.memoizedState===null?pf:ff,e=n(r,a),Zn){i=0;do{if(Zn=!1,hr=0,25<=i)throw Error(S(301));i+=1,ne=ee=null,t.updateQueue=null,aa.current=mf,e=n(r,a)}while(Zn)}if(aa.current=Ta,t=ee!==null&&ee.next!==null,qt=0,ne=ee=Q=null,Pa=!1,t)throw Error(S(300));return e}function rl(){var e=hr!==0;return hr=0,e}function Ke(){var e={memoizedState:null,baseState:null,baseQueue:null,queue:null,next:null};return ne===null?Q.memoizedState=ne=e:ne=ne.next=e,ne}function Fe(){if(ee===null){var e=Q.alternate;e=e!==null?e.memoizedState:null}else e=ee.next;var t=ne===null?Q.memoizedState:ne.next;if(t!==null)ne=t,ee=e;else{if(e===null)throw Error(S(310));ee=e,e={memoizedState:ee.memoizedState,baseState:ee.baseState,baseQueue:ee.baseQueue,queue:ee.queue,next:null},ne===null?Q.memoizedState=ne=e:ne=ne.next=e}return ne}function gr(e,t){return typeof t=="function"?t(e):t}function Ni(e){var t=Fe(),n=t.queue;if(n===null)throw Error(S(311));n.lastRenderedReducer=e;var r=ee,a=r.baseQueue,i=n.pending;if(i!==null){if(a!==null){var o=a.next;a.next=i.next,i.next=o}r.baseQueue=a=i,n.pending=null}if(a!==null){i=a.next,r=r.baseState;var l=o=null,s=null,c=i;do{var m=c.lane;if((qt&m)===m)s!==null&&(s=s.next={lane:0,action:c.action,hasEagerState:c.hasEagerState,eagerState:c.eagerState,next:null}),r=c.hasEagerState?c.eagerState:e(r,c.action);else{var f={lane:m,action:c.action,hasEagerState:c.hasEagerState,eagerState:c.eagerState,next:null};s===null?(l=s=f,o=r):s=s.next=f,Q.lanes|=m,Gt|=m}c=c.next}while(c!==null&&c!==i);s===null?o=r:s.next=l,$e(r,t.memoizedState)||(ke=!0),t.memoizedState=r,t.baseState=o,t.baseQueue=s,n.lastRenderedState=r}if(e=n.interleaved,e!==null){a=e;do i=a.lane,Q.lanes|=i,Gt|=i,a=a.next;while(a!==e)}else a===null&&(n.lanes=0);return[t.memoizedState,n.dispatch]}function zi(e){var t=Fe(),n=t.queue;if(n===null)throw Error(S(311));n.lastRenderedReducer=e;var r=n.dispatch,a=n.pending,i=t.memoizedState;if(a!==null){n.pending=null;var o=a=a.next;do i=e(i,o.action),o=o.next;while(o!==a);$e(i,t.memoizedState)||(ke=!0),t.memoizedState=i,t.baseQueue===null&&(t.baseState=i),n.lastRenderedState=i}return[i,r]}function cc(){}function dc(e,t){var n=Q,r=Fe(),a=t(),i=!$e(r.memoizedState,a);if(i&&(r.memoizedState=a,ke=!0),r=r.queue,al(mc.bind(null,n,r,e),[e]),r.getSnapshot!==t||i||ne!==null&&ne.memoizedState.tag&1){if(n.flags|=2048,yr(9,fc.bind(null,n,r,a,t),void 0,null),re===null)throw Error(S(349));qt&30||pc(n,t,a)}return a}function pc(e,t,n){e.flags|=16384,e={getSnapshot:t,value:n},t=Q.updateQueue,t===null?(t={lastEffect:null,stores:null},Q.updateQueue=t,t.stores=[e]):(n=t.stores,n===null?t.stores=[e]:n.push(e))}function fc(e,t,n,r){t.value=n,t.getSnapshot=r,hc(t)&&gc(e)}function mc(e,t,n){return n(function(){hc(t)&&gc(e)})}function hc(e){var t=e.getSnapshot;e=e.value;try{var n=t();return!$e(e,n)}catch{return!0}}function gc(e){var t=st(e,1);t!==null&&He(t,e,1,-1)}function Ms(e){var t=Ke();return typeof e=="function"&&(e=e()),t.memoizedState=t.baseState=e,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:gr,lastRenderedState:e},t.queue=e,e=e.dispatch=df.bind(null,Q,e),[t.memoizedState,e]}function yr(e,t,n,r){return e={tag:e,create:t,destroy:n,deps:r,next:null},t=Q.updateQueue,t===null?(t={lastEffect:null,stores:null},Q.updateQueue=t,t.lastEffect=e.next=e):(n=t.lastEffect,n===null?t.lastEffect=e.next=e:(r=n.next,n.next=e,e.next=r,t.lastEffect=e)),e}function yc(){return Fe().memoizedState}function ia(e,t,n,r){var a=Ke();Q.flags|=e,a.memoizedState=yr(1|t,n,void 0,r===void 0?null:r)}function Ba(e,t,n,r){var a=Fe();r=r===void 0?null:r;var i=void 0;if(ee!==null){var o=ee.memoizedState;if(i=o.destroy,r!==null&&tl(r,o.deps)){a.memoizedState=yr(t,n,i,r);return}}Q.flags|=e,a.memoizedState=yr(1|t,n,i,r)}function js(e,t){return ia(8390656,8,e,t)}function al(e,t){return Ba(2048,8,e,t)}function vc(e,t){return Ba(4,2,e,t)}function wc(e,t){return Ba(4,4,e,t)}function xc(e,t){if(typeof t=="function")return e=e(),t(e),function(){t(null)};if(t!=null)return e=e(),t.current=e,function(){t.current=null}}function kc(e,t,n){return n=n!=null?n.concat([e]):null,Ba(4,4,xc.bind(null,t,e),n)}function il(){}function Sc(e,t){var n=Fe();t=t===void 0?null:t;var r=n.memoizedState;return r!==null&&t!==null&&tl(t,r[1])?r[0]:(n.memoizedState=[e,t],e)}function Ec(e,t){var n=Fe();t=t===void 0?null:t;var r=n.memoizedState;return r!==null&&t!==null&&tl(t,r[1])?r[0]:(e=e(),n.memoizedState=[e,t],e)}function Cc(e,t,n){return qt&21?($e(n,t)||(n=Nu(),Q.lanes|=n,Gt|=n,e.baseState=!0),t):(e.baseState&&(e.baseState=!1,ke=!0),e.memoizedState=n)}function uf(e,t){var n=F;F=n!==0&&4>n?n:4,e(!0);var r=Ti.transition;Ti.transition={};try{e(!1),t()}finally{F=n,Ti.transition=r}}function _c(){return Fe().memoizedState}function cf(e,t,n){var r=Nt(e);if(n={lane:r,action:n,hasEagerState:!1,eagerState:null,next:null},bc(e))Pc(t,n);else if(n=lc(e,t,n,r),n!==null){var a=ye();He(n,e,r,a),Tc(n,t,r)}}function df(e,t,n){var r=Nt(e),a={lane:r,action:n,hasEagerState:!1,eagerState:null,next:null};if(bc(e))Pc(t,a);else{var i=e.alternate;if(e.lanes===0&&(i===null||i.lanes===0)&&(i=t.lastRenderedReducer,i!==null))try{var o=t.lastRenderedState,l=i(o,n);if(a.hasEagerState=!0,a.eagerState=l,$e(l,o)){var s=t.interleaved;s===null?(a.next=a,Ko(t)):(a.next=s.next,s.next=a),t.interleaved=a;return}}catch{}finally{}n=lc(e,t,a,r),n!==null&&(a=ye(),He(n,e,r,a),Tc(n,t,r))}}function bc(e){var t=e.alternate;return e===Q||t!==null&&t===Q}function Pc(e,t){Zn=Pa=!0;var n=e.pending;n===null?t.next=t:(t.next=n.next,n.next=t),e.pending=t}function Tc(e,t,n){if(n&4194240){var r=t.lanes;r&=e.pendingLanes,n|=r,t.lanes=n,Oo(e,n)}}var Ta={readContext:Oe,useCallback:ce,useContext:ce,useEffect:ce,useImperativeHandle:ce,useInsertionEffect:ce,useLayoutEffect:ce,useMemo:ce,useReducer:ce,useRef:ce,useState:ce,useDebugValue:ce,useDeferredValue:ce,useTransition:ce,useMutableSource:ce,useSyncExternalStore:ce,useId:ce,unstable_isNewReconciler:!1},pf={readContext:Oe,useCallback:function(e,t){return Ke().memoizedState=[e,t===void 0?null:t],e},useContext:Oe,useEffect:js,useImperativeHandle:function(e,t,n){return n=n!=null?n.concat([e]):null,ia(4194308,4,xc.bind(null,t,e),n)},useLayoutEffect:function(e,t){return ia(4194308,4,e,t)},useInsertionEffect:function(e,t){return ia(4,2,e,t)},useMemo:function(e,t){var n=Ke();return t=t===void 0?null:t,e=e(),n.memoizedState=[e,t],e},useReducer:function(e,t,n){var r=Ke();return t=n!==void 0?n(t):t,r.memoizedState=r.baseState=t,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:e,lastRenderedState:t},r.queue=e,e=e.dispatch=cf.bind(null,Q,e),[r.memoizedState,e]},useRef:function(e){var t=Ke();return e={current:e},t.memoizedState=e},useState:Ms,useDebugValue:il,useDeferredValue:function(e){return Ke().memoizedState=e},useTransition:function(){var e=Ms(!1),t=e[0];return e=uf.bind(null,e[1]),Ke().memoizedState=e,[t,e]},useMutableSource:function(){},useSyncExternalStore:function(e,t,n){var r=Q,a=Ke();if(H){if(n===void 0)throw Error(S(407));n=n()}else{if(n=t(),re===null)throw Error(S(349));qt&30||pc(r,t,n)}a.memoizedState=n;var i={value:n,getSnapshot:t};return a.queue=i,js(mc.bind(null,r,i,e),[e]),r.flags|=2048,yr(9,fc.bind(null,r,i,n,t),void 0,null),n},useId:function(){var e=Ke(),t=re.identifierPrefix;if(H){var n=at,r=rt;n=(r&~(1<<32-Ve(r)-1)).toString(32)+n,t=":"+t+"R"+n,n=hr++,0<n&&(t+="H"+n.toString(32)),t+=":"}else n=sf++,t=":"+t+"r"+n.toString(32)+":";return e.memoizedState=t},unstable_isNewReconciler:!1},ff={readContext:Oe,useCallback:Sc,useContext:Oe,useEffect:al,useImperativeHandle:kc,useInsertionEffect:vc,useLayoutEffect:wc,useMemo:Ec,useReducer:Ni,useRef:yc,useState:function(){return Ni(gr)},useDebugValue:il,useDeferredValue:function(e){var t=Fe();return Cc(t,ee.memoizedState,e)},useTransition:function(){var e=Ni(gr)[0],t=Fe().memoizedState;return[e,t]},useMutableSource:cc,useSyncExternalStore:dc,useId:_c,unstable_isNewReconciler:!1},mf={readContext:Oe,useCallback:Sc,useContext:Oe,useEffect:al,useImperativeHandle:kc,useInsertionEffect:vc,useLayoutEffect:wc,useMemo:Ec,useReducer:zi,useRef:yc,useState:function(){return zi(gr)},useDebugValue:il,useDeferredValue:function(e){var t=Fe();return ee===null?t.memoizedState=e:Cc(t,ee.memoizedState,e)},useTransition:function(){var e=zi(gr)[0],t=Fe().memoizedState;return[e,t]},useMutableSource:cc,useSyncExternalStore:dc,useId:_c,unstable_isNewReconciler:!1};function Be(e,t){if(e&&e.defaultProps){t=Y({},t),e=e.defaultProps;for(var n in e)t[n]===void 0&&(t[n]=e[n]);return t}return t}function po(e,t,n,r){t=e.memoizedState,n=n(r,t),n=n==null?t:Y({},t,n),e.memoizedState=n,e.lanes===0&&(e.updateQueue.baseState=n)}var Ua={isMounted:function(e){return(e=e._reactInternals)?Zt(e)===e:!1},enqueueSetState:function(e,t,n){e=e._reactInternals;var r=ye(),a=Nt(e),i=it(r,a);i.payload=t,n!=null&&(i.callback=n),t=Pt(e,i,a),t!==null&&(He(t,e,a,r),ra(t,e,a))},enqueueReplaceState:function(e,t,n){e=e._reactInternals;var r=ye(),a=Nt(e),i=it(r,a);i.tag=1,i.payload=t,n!=null&&(i.callback=n),t=Pt(e,i,a),t!==null&&(He(t,e,a,r),ra(t,e,a))},enqueueForceUpdate:function(e,t){e=e._reactInternals;var n=ye(),r=Nt(e),a=it(n,r);a.tag=2,t!=null&&(a.callback=t),t=Pt(e,a,r),t!==null&&(He(t,e,r,n),ra(t,e,r))}};function Bs(e,t,n,r,a,i,o){return e=e.stateNode,typeof e.shouldComponentUpdate=="function"?e.shouldComponentUpdate(r,i,o):t.prototype&&t.prototype.isPureReactComponent?!ur(n,r)||!ur(a,i):!0}function Nc(e,t,n){var r=!1,a=Lt,i=t.contextType;return typeof i=="object"&&i!==null?i=Oe(i):(a=Ee(t)?Qt:fe.current,r=t.contextTypes,i=(r=r!=null)?Sn(e,a):Lt),t=new t(n,i),e.memoizedState=t.state!==null&&t.state!==void 0?t.state:null,t.updater=Ua,e.stateNode=t,t._reactInternals=e,r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=a,e.__reactInternalMemoizedMaskedChildContext=i),t}function Us(e,t,n,r){e=t.state,typeof t.componentWillReceiveProps=="function"&&t.componentWillReceiveProps(n,r),typeof t.UNSAFE_componentWillReceiveProps=="function"&&t.UNSAFE_componentWillReceiveProps(n,r),t.state!==e&&Ua.enqueueReplaceState(t,t.state,null)}function fo(e,t,n,r){var a=e.stateNode;a.props=n,a.state=e.memoizedState,a.refs={},Xo(e);var i=t.contextType;typeof i=="object"&&i!==null?a.context=Oe(i):(i=Ee(t)?Qt:fe.current,a.context=Sn(e,i)),a.state=e.memoizedState,i=t.getDerivedStateFromProps,typeof i=="function"&&(po(e,t,i,n),a.state=e.memoizedState),typeof t.getDerivedStateFromProps=="function"||typeof a.getSnapshotBeforeUpdate=="function"||typeof a.UNSAFE_componentWillMount!="function"&&typeof a.componentWillMount!="function"||(t=a.state,typeof a.componentWillMount=="function"&&a.componentWillMount(),typeof a.UNSAFE_componentWillMount=="function"&&a.UNSAFE_componentWillMount(),t!==a.state&&Ua.enqueueReplaceState(a,a.state,null),_a(e,n,a,r),a.state=e.memoizedState),typeof a.componentDidMount=="function"&&(e.flags|=4194308)}function bn(e,t){try{var n="",r=t;do n+=Vd(r),r=r.return;while(r);var a=n}catch(i){a=`
Error generating stack: `+i.message+`
`+i.stack}return{value:e,source:t,stack:a,digest:null}}function Ri(e,t,n){return{value:e,source:null,stack:n??null,digest:t??null}}function mo(e,t){try{console.error(t.value)}catch(n){setTimeout(function(){throw n})}}var hf=typeof WeakMap=="function"?WeakMap:Map;function zc(e,t,n){n=it(-1,n),n.tag=3,n.payload={element:null};var r=t.value;return n.callback=function(){za||(za=!0,Co=r),mo(e,t)},n}function Rc(e,t,n){n=it(-1,n),n.tag=3;var r=e.type.getDerivedStateFromError;if(typeof r=="function"){var a=t.value;n.payload=function(){return r(a)},n.callback=function(){mo(e,t)}}var i=e.stateNode;return i!==null&&typeof i.componentDidCatch=="function"&&(n.callback=function(){mo(e,t),typeof r!="function"&&(Tt===null?Tt=new Set([this]):Tt.add(this));var o=t.stack;this.componentDidCatch(t.value,{componentStack:o!==null?o:""})}),n}function Ws(e,t,n){var r=e.pingCache;if(r===null){r=e.pingCache=new hf;var a=new Set;r.set(t,a)}else a=r.get(t),a===void 0&&(a=new Set,r.set(t,a));a.has(n)||(a.add(n),e=Nf.bind(null,e,t,n),t.then(e,e))}function Vs(e){do{var t;if((t=e.tag===13)&&(t=e.memoizedState,t=t!==null?t.dehydrated!==null:!0),t)return e;e=e.return}while(e!==null);return null}function Hs(e,t,n,r,a){return e.mode&1?(e.flags|=65536,e.lanes=a,e):(e===t?e.flags|=65536:(e.flags|=128,n.flags|=131072,n.flags&=-52805,n.tag===1&&(n.alternate===null?n.tag=17:(t=it(-1,1),t.tag=2,Pt(n,t,1))),n.lanes|=1),e)}var gf=ct.ReactCurrentOwner,ke=!1;function ge(e,t,n,r){t.child=e===null?oc(t,null,n,r):Cn(t,e.child,n,r)}function $s(e,t,n,r,a){n=n.render;var i=t.ref;return wn(t,a),r=nl(e,t,n,r,i,a),n=rl(),e!==null&&!ke?(t.updateQueue=e.updateQueue,t.flags&=-2053,e.lanes&=~a,ut(e,t,a)):(H&&n&&Ho(t),t.flags|=1,ge(e,t,r,a),t.child)}function Qs(e,t,n,r,a){if(e===null){var i=n.type;return typeof i=="function"&&!fl(i)&&i.defaultProps===void 0&&n.compare===null&&n.defaultProps===void 0?(t.tag=15,t.type=i,Lc(e,t,i,r,a)):(e=ua(n.type,null,r,t,t.mode,a),e.ref=t.ref,e.return=t,t.child=e)}if(i=e.child,!(e.lanes&a)){var o=i.memoizedProps;if(n=n.compare,n=n!==null?n:ur,n(o,r)&&e.ref===t.ref)return ut(e,t,a)}return t.flags|=1,e=zt(i,r),e.ref=t.ref,e.return=t,t.child=e}function Lc(e,t,n,r,a){if(e!==null){var i=e.memoizedProps;if(ur(i,r)&&e.ref===t.ref)if(ke=!1,t.pendingProps=r=i,(e.lanes&a)!==0)e.flags&131072&&(ke=!0);else return t.lanes=e.lanes,ut(e,t,a)}return ho(e,t,n,r,a)}function Dc(e,t,n){var r=t.pendingProps,a=r.children,i=e!==null?e.memoizedState:null;if(r.mode==="hidden")if(!(t.mode&1))t.memoizedState={baseLanes:0,cachePool:null,transitions:null},U(mn,_e),_e|=n;else{if(!(n&1073741824))return e=i!==null?i.baseLanes|n:n,t.lanes=t.childLanes=1073741824,t.memoizedState={baseLanes:e,cachePool:null,transitions:null},t.updateQueue=null,U(mn,_e),_e|=e,null;t.memoizedState={baseLanes:0,cachePool:null,transitions:null},r=i!==null?i.baseLanes:n,U(mn,_e),_e|=r}else i!==null?(r=i.baseLanes|n,t.memoizedState=null):r=n,U(mn,_e),_e|=r;return ge(e,t,a,n),t.child}function Ac(e,t){var n=t.ref;(e===null&&n!==null||e!==null&&e.ref!==n)&&(t.flags|=512,t.flags|=2097152)}function ho(e,t,n,r,a){var i=Ee(n)?Qt:fe.current;return i=Sn(t,i),wn(t,a),n=nl(e,t,n,r,i,a),r=rl(),e!==null&&!ke?(t.updateQueue=e.updateQueue,t.flags&=-2053,e.lanes&=~a,ut(e,t,a)):(H&&r&&Ho(t),t.flags|=1,ge(e,t,n,a),t.child)}function Ys(e,t,n,r,a){if(Ee(n)){var i=!0;xa(t)}else i=!1;if(wn(t,a),t.stateNode===null)oa(e,t),Nc(t,n,r),fo(t,n,r,a),r=!0;else if(e===null){var o=t.stateNode,l=t.memoizedProps;o.props=l;var s=o.context,c=n.contextType;typeof c=="object"&&c!==null?c=Oe(c):(c=Ee(n)?Qt:fe.current,c=Sn(t,c));var m=n.getDerivedStateFromProps,f=typeof m=="function"||typeof o.getSnapshotBeforeUpdate=="function";f||typeof o.UNSAFE_componentWillReceiveProps!="function"&&typeof o.componentWillReceiveProps!="function"||(l!==r||s!==c)&&Us(t,o,r,c),vt=!1;var h=t.memoizedState;o.state=h,_a(t,r,o,a),s=t.memoizedState,l!==r||h!==s||Se.current||vt?(typeof m=="function"&&(po(t,n,m,r),s=t.memoizedState),(l=vt||Bs(t,n,l,r,h,s,c))?(f||typeof o.UNSAFE_componentWillMount!="function"&&typeof o.componentWillMount!="function"||(typeof o.componentWillMount=="function"&&o.componentWillMount(),typeof o.UNSAFE_componentWillMount=="function"&&o.UNSAFE_componentWillMount()),typeof o.componentDidMount=="function"&&(t.flags|=4194308)):(typeof o.componentDidMount=="function"&&(t.flags|=4194308),t.memoizedProps=r,t.memoizedState=s),o.props=r,o.state=s,o.context=c,r=l):(typeof o.componentDidMount=="function"&&(t.flags|=4194308),r=!1)}else{o=t.stateNode,sc(e,t),l=t.memoizedProps,c=t.type===t.elementType?l:Be(t.type,l),o.props=c,f=t.pendingProps,h=o.context,s=n.contextType,typeof s=="object"&&s!==null?s=Oe(s):(s=Ee(n)?Qt:fe.current,s=Sn(t,s));var y=n.getDerivedStateFromProps;(m=typeof y=="function"||typeof o.getSnapshotBeforeUpdate=="function")||typeof o.UNSAFE_componentWillReceiveProps!="function"&&typeof o.componentWillReceiveProps!="function"||(l!==f||h!==s)&&Us(t,o,r,s),vt=!1,h=t.memoizedState,o.state=h,_a(t,r,o,a);var k=t.memoizedState;l!==f||h!==k||Se.current||vt?(typeof y=="function"&&(po(t,n,y,r),k=t.memoizedState),(c=vt||Bs(t,n,c,r,h,k,s)||!1)?(m||typeof o.UNSAFE_componentWillUpdate!="function"&&typeof o.componentWillUpdate!="function"||(typeof o.componentWillUpdate=="function"&&o.componentWillUpdate(r,k,s),typeof o.UNSAFE_componentWillUpdate=="function"&&o.UNSAFE_componentWillUpdate(r,k,s)),typeof o.componentDidUpdate=="function"&&(t.flags|=4),typeof o.getSnapshotBeforeUpdate=="function"&&(t.flags|=1024)):(typeof o.componentDidUpdate!="function"||l===e.memoizedProps&&h===e.memoizedState||(t.flags|=4),typeof o.getSnapshotBeforeUpdate!="function"||l===e.memoizedProps&&h===e.memoizedState||(t.flags|=1024),t.memoizedProps=r,t.memoizedState=k),o.props=r,o.state=k,o.context=s,r=c):(typeof o.componentDidUpdate!="function"||l===e.memoizedProps&&h===e.memoizedState||(t.flags|=4),typeof o.getSnapshotBeforeUpdate!="function"||l===e.memoizedProps&&h===e.memoizedState||(t.flags|=1024),r=!1)}return go(e,t,n,r,i,a)}function go(e,t,n,r,a,i){Ac(e,t);var o=(t.flags&128)!==0;if(!r&&!o)return a&&Ls(t,n,!1),ut(e,t,i);r=t.stateNode,gf.current=t;var l=o&&typeof n.getDerivedStateFromError!="function"?null:r.render();return t.flags|=1,e!==null&&o?(t.child=Cn(t,e.child,null,i),t.child=Cn(t,null,l,i)):ge(e,t,l,i),t.memoizedState=r.state,a&&Ls(t,n,!0),t.child}function Ic(e){var t=e.stateNode;t.pendingContext?Rs(e,t.pendingContext,t.pendingContext!==t.context):t.context&&Rs(e,t.context,!1),Zo(e,t.containerInfo)}function qs(e,t,n,r,a){return En(),Qo(a),t.flags|=256,ge(e,t,n,r),t.child}var yo={dehydrated:null,treeContext:null,retryLane:0};function vo(e){return{baseLanes:e,cachePool:null,transitions:null}}function Oc(e,t,n){var r=t.pendingProps,a=$.current,i=!1,o=(t.flags&128)!==0,l;if((l=o)||(l=e!==null&&e.memoizedState===null?!1:(a&2)!==0),l?(i=!0,t.flags&=-129):(e===null||e.memoizedState!==null)&&(a|=1),U($,a&1),e===null)return uo(t),e=t.memoizedState,e!==null&&(e=e.dehydrated,e!==null)?(t.mode&1?e.data==="$!"?t.lanes=8:t.lanes=1073741824:t.lanes=1,null):(o=r.children,e=r.fallback,i?(r=t.mode,i=t.child,o={mode:"hidden",children:o},!(r&1)&&i!==null?(i.childLanes=0,i.pendingProps=o):i=Ha(o,r,0,null),e=$t(e,r,n,null),i.return=t,e.return=t,i.sibling=e,t.child=i,t.child.memoizedState=vo(n),t.memoizedState=yo,e):ol(t,o));if(a=e.memoizedState,a!==null&&(l=a.dehydrated,l!==null))return yf(e,t,o,r,l,a,n);if(i){i=r.fallback,o=t.mode,a=e.child,l=a.sibling;var s={mode:"hidden",children:r.children};return!(o&1)&&t.child!==a?(r=t.child,r.childLanes=0,r.pendingProps=s,t.deletions=null):(r=zt(a,s),r.subtreeFlags=a.subtreeFlags&14680064),l!==null?i=zt(l,i):(i=$t(i,o,n,null),i.flags|=2),i.return=t,r.return=t,r.sibling=i,t.child=r,r=i,i=t.child,o=e.child.memoizedState,o=o===null?vo(n):{baseLanes:o.baseLanes|n,cachePool:null,transitions:o.transitions},i.memoizedState=o,i.childLanes=e.childLanes&~n,t.memoizedState=yo,r}return i=e.child,e=i.sibling,r=zt(i,{mode:"visible",children:r.children}),!(t.mode&1)&&(r.lanes=n),r.return=t,r.sibling=null,e!==null&&(n=t.deletions,n===null?(t.deletions=[e],t.flags|=16):n.push(e)),t.child=r,t.memoizedState=null,r}function ol(e,t){return t=Ha({mode:"visible",children:t},e.mode,0,null),t.return=e,e.child=t}function Xr(e,t,n,r){return r!==null&&Qo(r),Cn(t,e.child,null,n),e=ol(t,t.pendingProps.children),e.flags|=2,t.memoizedState=null,e}function yf(e,t,n,r,a,i,o){if(n)return t.flags&256?(t.flags&=-257,r=Ri(Error(S(422))),Xr(e,t,o,r)):t.memoizedState!==null?(t.child=e.child,t.flags|=128,null):(i=r.fallback,a=t.mode,r=Ha({mode:"visible",children:r.children},a,0,null),i=$t(i,a,o,null),i.flags|=2,r.return=t,i.return=t,r.sibling=i,t.child=r,t.mode&1&&Cn(t,e.child,null,o),t.child.memoizedState=vo(o),t.memoizedState=yo,i);if(!(t.mode&1))return Xr(e,t,o,null);if(a.data==="$!"){if(r=a.nextSibling&&a.nextSibling.dataset,r)var l=r.dgst;return r=l,i=Error(S(419)),r=Ri(i,r,void 0),Xr(e,t,o,r)}if(l=(o&e.childLanes)!==0,ke||l){if(r=re,r!==null){switch(o&-o){case 4:a=2;break;case 16:a=8;break;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:a=32;break;case 536870912:a=268435456;break;default:a=0}a=a&(r.suspendedLanes|o)?0:a,a!==0&&a!==i.retryLane&&(i.retryLane=a,st(e,a),He(r,e,a,-1))}return pl(),r=Ri(Error(S(421))),Xr(e,t,o,r)}return a.data==="$?"?(t.flags|=128,t.child=e.child,t=zf.bind(null,e),a._reactRetry=t,null):(e=i.treeContext,be=bt(a.nextSibling),Pe=t,H=!0,We=null,e!==null&&(Le[De++]=rt,Le[De++]=at,Le[De++]=Yt,rt=e.id,at=e.overflow,Yt=t),t=ol(t,r.children),t.flags|=4096,t)}function Gs(e,t,n){e.lanes|=t;var r=e.alternate;r!==null&&(r.lanes|=t),co(e.return,t,n)}function Li(e,t,n,r,a){var i=e.memoizedState;i===null?e.memoizedState={isBackwards:t,rendering:null,renderingStartTime:0,last:r,tail:n,tailMode:a}:(i.isBackwards=t,i.rendering=null,i.renderingStartTime=0,i.last=r,i.tail=n,i.tailMode=a)}function Fc(e,t,n){var r=t.pendingProps,a=r.revealOrder,i=r.tail;if(ge(e,t,r.children,n),r=$.current,r&2)r=r&1|2,t.flags|=128;else{if(e!==null&&e.flags&128)e:for(e=t.child;e!==null;){if(e.tag===13)e.memoizedState!==null&&Gs(e,n,t);else if(e.tag===19)Gs(e,n,t);else if(e.child!==null){e.child.return=e,e=e.child;continue}if(e===t)break e;for(;e.sibling===null;){if(e.return===null||e.return===t)break e;e=e.return}e.sibling.return=e.return,e=e.sibling}r&=1}if(U($,r),!(t.mode&1))t.memoizedState=null;else switch(a){case"forwards":for(n=t.child,a=null;n!==null;)e=n.alternate,e!==null&&ba(e)===null&&(a=n),n=n.sibling;n=a,n===null?(a=t.child,t.child=null):(a=n.sibling,n.sibling=null),Li(t,!1,a,n,i);break;case"backwards":for(n=null,a=t.child,t.child=null;a!==null;){if(e=a.alternate,e!==null&&ba(e)===null){t.child=a;break}e=a.sibling,a.sibling=n,n=a,a=e}Li(t,!0,n,null,i);break;case"together":Li(t,!1,null,null,void 0);break;default:t.memoizedState=null}return t.child}function oa(e,t){!(t.mode&1)&&e!==null&&(e.alternate=null,t.alternate=null,t.flags|=2)}function ut(e,t,n){if(e!==null&&(t.dependencies=e.dependencies),Gt|=t.lanes,!(n&t.childLanes))return null;if(e!==null&&t.child!==e.child)throw Error(S(153));if(t.child!==null){for(e=t.child,n=zt(e,e.pendingProps),t.child=n,n.return=t;e.sibling!==null;)e=e.sibling,n=n.sibling=zt(e,e.pendingProps),n.return=t;n.sibling=null}return t.child}function vf(e,t,n){switch(t.tag){case 3:Ic(t),En();break;case 5:uc(t);break;case 1:Ee(t.type)&&xa(t);break;case 4:Zo(t,t.stateNode.containerInfo);break;case 10:var r=t.type._context,a=t.memoizedProps.value;U(Ea,r._currentValue),r._currentValue=a;break;case 13:if(r=t.memoizedState,r!==null)return r.dehydrated!==null?(U($,$.current&1),t.flags|=128,null):n&t.child.childLanes?Oc(e,t,n):(U($,$.current&1),e=ut(e,t,n),e!==null?e.sibling:null);U($,$.current&1);break;case 19:if(r=(n&t.childLanes)!==0,e.flags&128){if(r)return Fc(e,t,n);t.flags|=128}if(a=t.memoizedState,a!==null&&(a.rendering=null,a.tail=null,a.lastEffect=null),U($,$.current),r)break;return null;case 22:case 23:return t.lanes=0,Dc(e,t,n)}return ut(e,t,n)}var Mc,wo,jc,Bc;Mc=function(e,t){for(var n=t.child;n!==null;){if(n.tag===5||n.tag===6)e.appendChild(n.stateNode);else if(n.tag!==4&&n.child!==null){n.child.return=n,n=n.child;continue}if(n===t)break;for(;n.sibling===null;){if(n.return===null||n.return===t)return;n=n.return}n.sibling.return=n.return,n=n.sibling}};wo=function(){};jc=function(e,t,n,r){var a=e.memoizedProps;if(a!==r){e=t.stateNode,Vt(Je.current);var i=null;switch(n){case"input":a=Bi(e,a),r=Bi(e,r),i=[];break;case"select":a=Y({},a,{value:void 0}),r=Y({},r,{value:void 0}),i=[];break;case"textarea":a=Vi(e,a),r=Vi(e,r),i=[];break;default:typeof a.onClick!="function"&&typeof r.onClick=="function"&&(e.onclick=va)}$i(n,r);var o;n=null;for(c in a)if(!r.hasOwnProperty(c)&&a.hasOwnProperty(c)&&a[c]!=null)if(c==="style"){var l=a[c];for(o in l)l.hasOwnProperty(o)&&(n||(n={}),n[o]="")}else c!=="dangerouslySetInnerHTML"&&c!=="children"&&c!=="suppressContentEditableWarning"&&c!=="suppressHydrationWarning"&&c!=="autoFocus"&&(nr.hasOwnProperty(c)?i||(i=[]):(i=i||[]).push(c,null));for(c in r){var s=r[c];if(l=a!=null?a[c]:void 0,r.hasOwnProperty(c)&&s!==l&&(s!=null||l!=null))if(c==="style")if(l){for(o in l)!l.hasOwnProperty(o)||s&&s.hasOwnProperty(o)||(n||(n={}),n[o]="");for(o in s)s.hasOwnProperty(o)&&l[o]!==s[o]&&(n||(n={}),n[o]=s[o])}else n||(i||(i=[]),i.push(c,n)),n=s;else c==="dangerouslySetInnerHTML"?(s=s?s.__html:void 0,l=l?l.__html:void 0,s!=null&&l!==s&&(i=i||[]).push(c,s)):c==="children"?typeof s!="string"&&typeof s!="number"||(i=i||[]).push(c,""+s):c!=="suppressContentEditableWarning"&&c!=="suppressHydrationWarning"&&(nr.hasOwnProperty(c)?(s!=null&&c==="onScroll"&&W("scroll",e),i||l===s||(i=[])):(i=i||[]).push(c,s))}n&&(i=i||[]).push("style",n);var c=i;(t.updateQueue=c)&&(t.flags|=4)}};Bc=function(e,t,n,r){n!==r&&(t.flags|=4)};function Bn(e,t){if(!H)switch(e.tailMode){case"hidden":t=e.tail;for(var n=null;t!==null;)t.alternate!==null&&(n=t),t=t.sibling;n===null?e.tail=null:n.sibling=null;break;case"collapsed":n=e.tail;for(var r=null;n!==null;)n.alternate!==null&&(r=n),n=n.sibling;r===null?t||e.tail===null?e.tail=null:e.tail.sibling=null:r.sibling=null}}function de(e){var t=e.alternate!==null&&e.alternate.child===e.child,n=0,r=0;if(t)for(var a=e.child;a!==null;)n|=a.lanes|a.childLanes,r|=a.subtreeFlags&14680064,r|=a.flags&14680064,a.return=e,a=a.sibling;else for(a=e.child;a!==null;)n|=a.lanes|a.childLanes,r|=a.subtreeFlags,r|=a.flags,a.return=e,a=a.sibling;return e.subtreeFlags|=r,e.childLanes=n,t}function wf(e,t,n){var r=t.pendingProps;switch($o(t),t.tag){case 2:case 16:case 15:case 0:case 11:case 7:case 8:case 12:case 9:case 14:return de(t),null;case 1:return Ee(t.type)&&wa(),de(t),null;case 3:return r=t.stateNode,_n(),V(Se),V(fe),el(),r.pendingContext&&(r.context=r.pendingContext,r.pendingContext=null),(e===null||e.child===null)&&(Gr(t)?t.flags|=4:e===null||e.memoizedState.isDehydrated&&!(t.flags&256)||(t.flags|=1024,We!==null&&(Po(We),We=null))),wo(e,t),de(t),null;case 5:Jo(t);var a=Vt(mr.current);if(n=t.type,e!==null&&t.stateNode!=null)jc(e,t,n,r,a),e.ref!==t.ref&&(t.flags|=512,t.flags|=2097152);else{if(!r){if(t.stateNode===null)throw Error(S(166));return de(t),null}if(e=Vt(Je.current),Gr(t)){r=t.stateNode,n=t.type;var i=t.memoizedProps;switch(r[Xe]=t,r[pr]=i,e=(t.mode&1)!==0,n){case"dialog":W("cancel",r),W("close",r);break;case"iframe":case"object":case"embed":W("load",r);break;case"video":case"audio":for(a=0;a<Qn.length;a++)W(Qn[a],r);break;case"source":W("error",r);break;case"img":case"image":case"link":W("error",r),W("load",r);break;case"details":W("toggle",r);break;case"input":rs(r,i),W("invalid",r);break;case"select":r._wrapperState={wasMultiple:!!i.multiple},W("invalid",r);break;case"textarea":is(r,i),W("invalid",r)}$i(n,i),a=null;for(var o in i)if(i.hasOwnProperty(o)){var l=i[o];o==="children"?typeof l=="string"?r.textContent!==l&&(i.suppressHydrationWarning!==!0&&qr(r.textContent,l,e),a=["children",l]):typeof l=="number"&&r.textContent!==""+l&&(i.suppressHydrationWarning!==!0&&qr(r.textContent,l,e),a=["children",""+l]):nr.hasOwnProperty(o)&&l!=null&&o==="onScroll"&&W("scroll",r)}switch(n){case"input":Or(r),as(r,i,!0);break;case"textarea":Or(r),os(r);break;case"select":case"option":break;default:typeof i.onClick=="function"&&(r.onclick=va)}r=a,t.updateQueue=r,r!==null&&(t.flags|=4)}else{o=a.nodeType===9?a:a.ownerDocument,e==="http://www.w3.org/1999/xhtml"&&(e=mu(n)),e==="http://www.w3.org/1999/xhtml"?n==="script"?(e=o.createElement("div"),e.innerHTML="<script><\/script>",e=e.removeChild(e.firstChild)):typeof r.is=="string"?e=o.createElement(n,{is:r.is}):(e=o.createElement(n),n==="select"&&(o=e,r.multiple?o.multiple=!0:r.size&&(o.size=r.size))):e=o.createElementNS(e,n),e[Xe]=t,e[pr]=r,Mc(e,t,!1,!1),t.stateNode=e;e:{switch(o=Qi(n,r),n){case"dialog":W("cancel",e),W("close",e),a=r;break;case"iframe":case"object":case"embed":W("load",e),a=r;break;case"video":case"audio":for(a=0;a<Qn.length;a++)W(Qn[a],e);a=r;break;case"source":W("error",e),a=r;break;case"img":case"image":case"link":W("error",e),W("load",e),a=r;break;case"details":W("toggle",e),a=r;break;case"input":rs(e,r),a=Bi(e,r),W("invalid",e);break;case"option":a=r;break;case"select":e._wrapperState={wasMultiple:!!r.multiple},a=Y({},r,{value:void 0}),W("invalid",e);break;case"textarea":is(e,r),a=Vi(e,r),W("invalid",e);break;default:a=r}$i(n,a),l=a;for(i in l)if(l.hasOwnProperty(i)){var s=l[i];i==="style"?yu(e,s):i==="dangerouslySetInnerHTML"?(s=s?s.__html:void 0,s!=null&&hu(e,s)):i==="children"?typeof s=="string"?(n!=="textarea"||s!=="")&&rr(e,s):typeof s=="number"&&rr(e,""+s):i!=="suppressContentEditableWarning"&&i!=="suppressHydrationWarning"&&i!=="autoFocus"&&(nr.hasOwnProperty(i)?s!=null&&i==="onScroll"&&W("scroll",e):s!=null&&zo(e,i,s,o))}switch(n){case"input":Or(e),as(e,r,!1);break;case"textarea":Or(e),os(e);break;case"option":r.value!=null&&e.setAttribute("value",""+Rt(r.value));break;case"select":e.multiple=!!r.multiple,i=r.value,i!=null?hn(e,!!r.multiple,i,!1):r.defaultValue!=null&&hn(e,!!r.multiple,r.defaultValue,!0);break;default:typeof a.onClick=="function"&&(e.onclick=va)}switch(n){case"button":case"input":case"select":case"textarea":r=!!r.autoFocus;break e;case"img":r=!0;break e;default:r=!1}}r&&(t.flags|=4)}t.ref!==null&&(t.flags|=512,t.flags|=2097152)}return de(t),null;case 6:if(e&&t.stateNode!=null)Bc(e,t,e.memoizedProps,r);else{if(typeof r!="string"&&t.stateNode===null)throw Error(S(166));if(n=Vt(mr.current),Vt(Je.current),Gr(t)){if(r=t.stateNode,n=t.memoizedProps,r[Xe]=t,(i=r.nodeValue!==n)&&(e=Pe,e!==null))switch(e.tag){case 3:qr(r.nodeValue,n,(e.mode&1)!==0);break;case 5:e.memoizedProps.suppressHydrationWarning!==!0&&qr(r.nodeValue,n,(e.mode&1)!==0)}i&&(t.flags|=4)}else r=(n.nodeType===9?n:n.ownerDocument).createTextNode(r),r[Xe]=t,t.stateNode=r}return de(t),null;case 13:if(V($),r=t.memoizedState,e===null||e.memoizedState!==null&&e.memoizedState.dehydrated!==null){if(H&&be!==null&&t.mode&1&&!(t.flags&128))ac(),En(),t.flags|=98560,i=!1;else if(i=Gr(t),r!==null&&r.dehydrated!==null){if(e===null){if(!i)throw Error(S(318));if(i=t.memoizedState,i=i!==null?i.dehydrated:null,!i)throw Error(S(317));i[Xe]=t}else En(),!(t.flags&128)&&(t.memoizedState=null),t.flags|=4;de(t),i=!1}else We!==null&&(Po(We),We=null),i=!0;if(!i)return t.flags&65536?t:null}return t.flags&128?(t.lanes=n,t):(r=r!==null,r!==(e!==null&&e.memoizedState!==null)&&r&&(t.child.flags|=8192,t.mode&1&&(e===null||$.current&1?te===0&&(te=3):pl())),t.updateQueue!==null&&(t.flags|=4),de(t),null);case 4:return _n(),wo(e,t),e===null&&cr(t.stateNode.containerInfo),de(t),null;case 10:return Go(t.type._context),de(t),null;case 17:return Ee(t.type)&&wa(),de(t),null;case 19:if(V($),i=t.memoizedState,i===null)return de(t),null;if(r=(t.flags&128)!==0,o=i.rendering,o===null)if(r)Bn(i,!1);else{if(te!==0||e!==null&&e.flags&128)for(e=t.child;e!==null;){if(o=ba(e),o!==null){for(t.flags|=128,Bn(i,!1),r=o.updateQueue,r!==null&&(t.updateQueue=r,t.flags|=4),t.subtreeFlags=0,r=n,n=t.child;n!==null;)i=n,e=r,i.flags&=14680066,o=i.alternate,o===null?(i.childLanes=0,i.lanes=e,i.child=null,i.subtreeFlags=0,i.memoizedProps=null,i.memoizedState=null,i.updateQueue=null,i.dependencies=null,i.stateNode=null):(i.childLanes=o.childLanes,i.lanes=o.lanes,i.child=o.child,i.subtreeFlags=0,i.deletions=null,i.memoizedProps=o.memoizedProps,i.memoizedState=o.memoizedState,i.updateQueue=o.updateQueue,i.type=o.type,e=o.dependencies,i.dependencies=e===null?null:{lanes:e.lanes,firstContext:e.firstContext}),n=n.sibling;return U($,$.current&1|2),t.child}e=e.sibling}i.tail!==null&&K()>Pn&&(t.flags|=128,r=!0,Bn(i,!1),t.lanes=4194304)}else{if(!r)if(e=ba(o),e!==null){if(t.flags|=128,r=!0,n=e.updateQueue,n!==null&&(t.updateQueue=n,t.flags|=4),Bn(i,!0),i.tail===null&&i.tailMode==="hidden"&&!o.alternate&&!H)return de(t),null}else 2*K()-i.renderingStartTime>Pn&&n!==1073741824&&(t.flags|=128,r=!0,Bn(i,!1),t.lanes=4194304);i.isBackwards?(o.sibling=t.child,t.child=o):(n=i.last,n!==null?n.sibling=o:t.child=o,i.last=o)}return i.tail!==null?(t=i.tail,i.rendering=t,i.tail=t.sibling,i.renderingStartTime=K(),t.sibling=null,n=$.current,U($,r?n&1|2:n&1),t):(de(t),null);case 22:case 23:return dl(),r=t.memoizedState!==null,e!==null&&e.memoizedState!==null!==r&&(t.flags|=8192),r&&t.mode&1?_e&1073741824&&(de(t),t.subtreeFlags&6&&(t.flags|=8192)):de(t),null;case 24:return null;case 25:return null}throw Error(S(156,t.tag))}function xf(e,t){switch($o(t),t.tag){case 1:return Ee(t.type)&&wa(),e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 3:return _n(),V(Se),V(fe),el(),e=t.flags,e&65536&&!(e&128)?(t.flags=e&-65537|128,t):null;case 5:return Jo(t),null;case 13:if(V($),e=t.memoizedState,e!==null&&e.dehydrated!==null){if(t.alternate===null)throw Error(S(340));En()}return e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 19:return V($),null;case 4:return _n(),null;case 10:return Go(t.type._context),null;case 22:case 23:return dl(),null;case 24:return null;default:return null}}var Zr=!1,pe=!1,kf=typeof WeakSet=="function"?WeakSet:Set,T=null;function fn(e,t){var n=e.ref;if(n!==null)if(typeof n=="function")try{n(null)}catch(r){G(e,t,r)}else n.current=null}function xo(e,t,n){try{n()}catch(r){G(e,t,r)}}var Ks=!1;function Sf(e,t){if(no=ha,e=$u(),Vo(e)){if("selectionStart"in e)var n={start:e.selectionStart,end:e.selectionEnd};else e:{n=(n=e.ownerDocument)&&n.defaultView||window;var r=n.getSelection&&n.getSelection();if(r&&r.rangeCount!==0){n=r.anchorNode;var a=r.anchorOffset,i=r.focusNode;r=r.focusOffset;try{n.nodeType,i.nodeType}catch{n=null;break e}var o=0,l=-1,s=-1,c=0,m=0,f=e,h=null;t:for(;;){for(var y;f!==n||a!==0&&f.nodeType!==3||(l=o+a),f!==i||r!==0&&f.nodeType!==3||(s=o+r),f.nodeType===3&&(o+=f.nodeValue.length),(y=f.firstChild)!==null;)h=f,f=y;for(;;){if(f===e)break t;if(h===n&&++c===a&&(l=o),h===i&&++m===r&&(s=o),(y=f.nextSibling)!==null)break;f=h,h=f.parentNode}f=y}n=l===-1||s===-1?null:{start:l,end:s}}else n=null}n=n||{start:0,end:0}}else n=null;for(ro={focusedElem:e,selectionRange:n},ha=!1,T=t;T!==null;)if(t=T,e=t.child,(t.subtreeFlags&1028)!==0&&e!==null)e.return=t,T=e;else for(;T!==null;){t=T;try{var k=t.alternate;if(t.flags&1024)switch(t.tag){case 0:case 11:case 15:break;case 1:if(k!==null){var w=k.memoizedProps,b=k.memoizedState,d=t.stateNode,u=d.getSnapshotBeforeUpdate(t.elementType===t.type?w:Be(t.type,w),b);d.__reactInternalSnapshotBeforeUpdate=u}break;case 3:var p=t.stateNode.containerInfo;p.nodeType===1?p.textContent="":p.nodeType===9&&p.documentElement&&p.removeChild(p.documentElement);break;case 5:case 6:case 4:case 17:break;default:throw Error(S(163))}}catch(g){G(t,t.return,g)}if(e=t.sibling,e!==null){e.return=t.return,T=e;break}T=t.return}return k=Ks,Ks=!1,k}function Jn(e,t,n){var r=t.updateQueue;if(r=r!==null?r.lastEffect:null,r!==null){var a=r=r.next;do{if((a.tag&e)===e){var i=a.destroy;a.destroy=void 0,i!==void 0&&xo(t,n,i)}a=a.next}while(a!==r)}}function Wa(e,t){if(t=t.updateQueue,t=t!==null?t.lastEffect:null,t!==null){var n=t=t.next;do{if((n.tag&e)===e){var r=n.create;n.destroy=r()}n=n.next}while(n!==t)}}function ko(e){var t=e.ref;if(t!==null){var n=e.stateNode;switch(e.tag){case 5:e=n;break;default:e=n}typeof t=="function"?t(e):t.current=e}}function Uc(e){var t=e.alternate;t!==null&&(e.alternate=null,Uc(t)),e.child=null,e.deletions=null,e.sibling=null,e.tag===5&&(t=e.stateNode,t!==null&&(delete t[Xe],delete t[pr],delete t[oo],delete t[rf],delete t[af])),e.stateNode=null,e.return=null,e.dependencies=null,e.memoizedProps=null,e.memoizedState=null,e.pendingProps=null,e.stateNode=null,e.updateQueue=null}function Wc(e){return e.tag===5||e.tag===3||e.tag===4}function Xs(e){e:for(;;){for(;e.sibling===null;){if(e.return===null||Wc(e.return))return null;e=e.return}for(e.sibling.return=e.return,e=e.sibling;e.tag!==5&&e.tag!==6&&e.tag!==18;){if(e.flags&2||e.child===null||e.tag===4)continue e;e.child.return=e,e=e.child}if(!(e.flags&2))return e.stateNode}}function So(e,t,n){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?n.nodeType===8?n.parentNode.insertBefore(e,t):n.insertBefore(e,t):(n.nodeType===8?(t=n.parentNode,t.insertBefore(e,n)):(t=n,t.appendChild(e)),n=n._reactRootContainer,n!=null||t.onclick!==null||(t.onclick=va));else if(r!==4&&(e=e.child,e!==null))for(So(e,t,n),e=e.sibling;e!==null;)So(e,t,n),e=e.sibling}function Eo(e,t,n){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?n.insertBefore(e,t):n.appendChild(e);else if(r!==4&&(e=e.child,e!==null))for(Eo(e,t,n),e=e.sibling;e!==null;)Eo(e,t,n),e=e.sibling}var ie=null,Ue=!1;function gt(e,t,n){for(n=n.child;n!==null;)Vc(e,t,n),n=n.sibling}function Vc(e,t,n){if(Ze&&typeof Ze.onCommitFiberUnmount=="function")try{Ze.onCommitFiberUnmount(Aa,n)}catch{}switch(n.tag){case 5:pe||fn(n,t);case 6:var r=ie,a=Ue;ie=null,gt(e,t,n),ie=r,Ue=a,ie!==null&&(Ue?(e=ie,n=n.stateNode,e.nodeType===8?e.parentNode.removeChild(n):e.removeChild(n)):ie.removeChild(n.stateNode));break;case 18:ie!==null&&(Ue?(e=ie,n=n.stateNode,e.nodeType===8?_i(e.parentNode,n):e.nodeType===1&&_i(e,n),lr(e)):_i(ie,n.stateNode));break;case 4:r=ie,a=Ue,ie=n.stateNode.containerInfo,Ue=!0,gt(e,t,n),ie=r,Ue=a;break;case 0:case 11:case 14:case 15:if(!pe&&(r=n.updateQueue,r!==null&&(r=r.lastEffect,r!==null))){a=r=r.next;do{var i=a,o=i.destroy;i=i.tag,o!==void 0&&(i&2||i&4)&&xo(n,t,o),a=a.next}while(a!==r)}gt(e,t,n);break;case 1:if(!pe&&(fn(n,t),r=n.stateNode,typeof r.componentWillUnmount=="function"))try{r.props=n.memoizedProps,r.state=n.memoizedState,r.componentWillUnmount()}catch(l){G(n,t,l)}gt(e,t,n);break;case 21:gt(e,t,n);break;case 22:n.mode&1?(pe=(r=pe)||n.memoizedState!==null,gt(e,t,n),pe=r):gt(e,t,n);break;default:gt(e,t,n)}}function Zs(e){var t=e.updateQueue;if(t!==null){e.updateQueue=null;var n=e.stateNode;n===null&&(n=e.stateNode=new kf),t.forEach(function(r){var a=Rf.bind(null,e,r);n.has(r)||(n.add(r),r.then(a,a))})}}function je(e,t){var n=t.deletions;if(n!==null)for(var r=0;r<n.length;r++){var a=n[r];try{var i=e,o=t,l=o;e:for(;l!==null;){switch(l.tag){case 5:ie=l.stateNode,Ue=!1;break e;case 3:ie=l.stateNode.containerInfo,Ue=!0;break e;case 4:ie=l.stateNode.containerInfo,Ue=!0;break e}l=l.return}if(ie===null)throw Error(S(160));Vc(i,o,a),ie=null,Ue=!1;var s=a.alternate;s!==null&&(s.return=null),a.return=null}catch(c){G(a,t,c)}}if(t.subtreeFlags&12854)for(t=t.child;t!==null;)Hc(t,e),t=t.sibling}function Hc(e,t){var n=e.alternate,r=e.flags;switch(e.tag){case 0:case 11:case 14:case 15:if(je(t,e),Ge(e),r&4){try{Jn(3,e,e.return),Wa(3,e)}catch(w){G(e,e.return,w)}try{Jn(5,e,e.return)}catch(w){G(e,e.return,w)}}break;case 1:je(t,e),Ge(e),r&512&&n!==null&&fn(n,n.return);break;case 5:if(je(t,e),Ge(e),r&512&&n!==null&&fn(n,n.return),e.flags&32){var a=e.stateNode;try{rr(a,"")}catch(w){G(e,e.return,w)}}if(r&4&&(a=e.stateNode,a!=null)){var i=e.memoizedProps,o=n!==null?n.memoizedProps:i,l=e.type,s=e.updateQueue;if(e.updateQueue=null,s!==null)try{l==="input"&&i.type==="radio"&&i.name!=null&&pu(a,i),Qi(l,o);var c=Qi(l,i);for(o=0;o<s.length;o+=2){var m=s[o],f=s[o+1];m==="style"?yu(a,f):m==="dangerouslySetInnerHTML"?hu(a,f):m==="children"?rr(a,f):zo(a,m,f,c)}switch(l){case"input":Ui(a,i);break;case"textarea":fu(a,i);break;case"select":var h=a._wrapperState.wasMultiple;a._wrapperState.wasMultiple=!!i.multiple;var y=i.value;y!=null?hn(a,!!i.multiple,y,!1):h!==!!i.multiple&&(i.defaultValue!=null?hn(a,!!i.multiple,i.defaultValue,!0):hn(a,!!i.multiple,i.multiple?[]:"",!1))}a[pr]=i}catch(w){G(e,e.return,w)}}break;case 6:if(je(t,e),Ge(e),r&4){if(e.stateNode===null)throw Error(S(162));a=e.stateNode,i=e.memoizedProps;try{a.nodeValue=i}catch(w){G(e,e.return,w)}}break;case 3:if(je(t,e),Ge(e),r&4&&n!==null&&n.memoizedState.isDehydrated)try{lr(t.containerInfo)}catch(w){G(e,e.return,w)}break;case 4:je(t,e),Ge(e);break;case 13:je(t,e),Ge(e),a=e.child,a.flags&8192&&(i=a.memoizedState!==null,a.stateNode.isHidden=i,!i||a.alternate!==null&&a.alternate.memoizedState!==null||(ul=K())),r&4&&Zs(e);break;case 22:if(m=n!==null&&n.memoizedState!==null,e.mode&1?(pe=(c=pe)||m,je(t,e),pe=c):je(t,e),Ge(e),r&8192){if(c=e.memoizedState!==null,(e.stateNode.isHidden=c)&&!m&&e.mode&1)for(T=e,m=e.child;m!==null;){for(f=T=m;T!==null;){switch(h=T,y=h.child,h.tag){case 0:case 11:case 14:case 15:Jn(4,h,h.return);break;case 1:fn(h,h.return);var k=h.stateNode;if(typeof k.componentWillUnmount=="function"){r=h,n=h.return;try{t=r,k.props=t.memoizedProps,k.state=t.memoizedState,k.componentWillUnmount()}catch(w){G(r,n,w)}}break;case 5:fn(h,h.return);break;case 22:if(h.memoizedState!==null){eu(f);continue}}y!==null?(y.return=h,T=y):eu(f)}m=m.sibling}e:for(m=null,f=e;;){if(f.tag===5){if(m===null){m=f;try{a=f.stateNode,c?(i=a.style,typeof i.setProperty=="function"?i.setProperty("display","none","important"):i.display="none"):(l=f.stateNode,s=f.memoizedProps.style,o=s!=null&&s.hasOwnProperty("display")?s.display:null,l.style.display=gu("display",o))}catch(w){G(e,e.return,w)}}}else if(f.tag===6){if(m===null)try{f.stateNode.nodeValue=c?"":f.memoizedProps}catch(w){G(e,e.return,w)}}else if((f.tag!==22&&f.tag!==23||f.memoizedState===null||f===e)&&f.child!==null){f.child.return=f,f=f.child;continue}if(f===e)break e;for(;f.sibling===null;){if(f.return===null||f.return===e)break e;m===f&&(m=null),f=f.return}m===f&&(m=null),f.sibling.return=f.return,f=f.sibling}}break;case 19:je(t,e),Ge(e),r&4&&Zs(e);break;case 21:break;default:je(t,e),Ge(e)}}function Ge(e){var t=e.flags;if(t&2){try{e:{for(var n=e.return;n!==null;){if(Wc(n)){var r=n;break e}n=n.return}throw Error(S(160))}switch(r.tag){case 5:var a=r.stateNode;r.flags&32&&(rr(a,""),r.flags&=-33);var i=Xs(e);Eo(e,i,a);break;case 3:case 4:var o=r.stateNode.containerInfo,l=Xs(e);So(e,l,o);break;default:throw Error(S(161))}}catch(s){G(e,e.return,s)}e.flags&=-3}t&4096&&(e.flags&=-4097)}function Ef(e,t,n){T=e,$c(e,t,n)}function $c(e,t,n){for(var r=(e.mode&1)!==0;T!==null;){var a=T,i=a.child;if(a.tag===22&&r){var o=a.memoizedState!==null||Zr;if(!o){var l=a.alternate,s=l!==null&&l.memoizedState!==null||pe;l=Zr;var c=pe;if(Zr=o,(pe=s)&&!c)for(T=a;T!==null;)o=T,s=o.child,o.tag===22&&o.memoizedState!==null?tu(a):s!==null?(s.return=o,T=s):tu(a);for(;i!==null;)T=i,$c(i,t,n),i=i.sibling;T=a,Zr=l,pe=c}Js(e,t,n)}else a.subtreeFlags&8772&&i!==null?(i.return=a,T=i):Js(e,t,n)}}function Js(e){for(;T!==null;){var t=T;if(t.flags&8772){var n=t.alternate;try{if(t.flags&8772)switch(t.tag){case 0:case 11:case 15:pe||Wa(5,t);break;case 1:var r=t.stateNode;if(t.flags&4&&!pe)if(n===null)r.componentDidMount();else{var a=t.elementType===t.type?n.memoizedProps:Be(t.type,n.memoizedProps);r.componentDidUpdate(a,n.memoizedState,r.__reactInternalSnapshotBeforeUpdate)}var i=t.updateQueue;i!==null&&Fs(t,i,r);break;case 3:var o=t.updateQueue;if(o!==null){if(n=null,t.child!==null)switch(t.child.tag){case 5:n=t.child.stateNode;break;case 1:n=t.child.stateNode}Fs(t,o,n)}break;case 5:var l=t.stateNode;if(n===null&&t.flags&4){n=l;var s=t.memoizedProps;switch(t.type){case"button":case"input":case"select":case"textarea":s.autoFocus&&n.focus();break;case"img":s.src&&(n.src=s.src)}}break;case 6:break;case 4:break;case 12:break;case 13:if(t.memoizedState===null){var c=t.alternate;if(c!==null){var m=c.memoizedState;if(m!==null){var f=m.dehydrated;f!==null&&lr(f)}}}break;case 19:case 17:case 21:case 22:case 23:case 25:break;default:throw Error(S(163))}pe||t.flags&512&&ko(t)}catch(h){G(t,t.return,h)}}if(t===e){T=null;break}if(n=t.sibling,n!==null){n.return=t.return,T=n;break}T=t.return}}function eu(e){for(;T!==null;){var t=T;if(t===e){T=null;break}var n=t.sibling;if(n!==null){n.return=t.return,T=n;break}T=t.return}}function tu(e){for(;T!==null;){var t=T;try{switch(t.tag){case 0:case 11:case 15:var n=t.return;try{Wa(4,t)}catch(s){G(t,n,s)}break;case 1:var r=t.stateNode;if(typeof r.componentDidMount=="function"){var a=t.return;try{r.componentDidMount()}catch(s){G(t,a,s)}}var i=t.return;try{ko(t)}catch(s){G(t,i,s)}break;case 5:var o=t.return;try{ko(t)}catch(s){G(t,o,s)}}}catch(s){G(t,t.return,s)}if(t===e){T=null;break}var l=t.sibling;if(l!==null){l.return=t.return,T=l;break}T=t.return}}var Cf=Math.ceil,Na=ct.ReactCurrentDispatcher,ll=ct.ReactCurrentOwner,Ie=ct.ReactCurrentBatchConfig,I=0,re=null,X=null,oe=0,_e=0,mn=At(0),te=0,vr=null,Gt=0,Va=0,sl=0,er=null,xe=null,ul=0,Pn=1/0,tt=null,za=!1,Co=null,Tt=null,Jr=!1,St=null,Ra=0,tr=0,_o=null,la=-1,sa=0;function ye(){return I&6?K():la!==-1?la:la=K()}function Nt(e){return e.mode&1?I&2&&oe!==0?oe&-oe:lf.transition!==null?(sa===0&&(sa=Nu()),sa):(e=F,e!==0||(e=window.event,e=e===void 0?16:Ou(e.type)),e):1}function He(e,t,n,r){if(50<tr)throw tr=0,_o=null,Error(S(185));wr(e,n,r),(!(I&2)||e!==re)&&(e===re&&(!(I&2)&&(Va|=n),te===4&&xt(e,oe)),Ce(e,r),n===1&&I===0&&!(t.mode&1)&&(Pn=K()+500,ja&&It()))}function Ce(e,t){var n=e.callbackNode;sp(e,t);var r=ma(e,e===re?oe:0);if(r===0)n!==null&&us(n),e.callbackNode=null,e.callbackPriority=0;else if(t=r&-r,e.callbackPriority!==t){if(n!=null&&us(n),t===1)e.tag===0?of(nu.bind(null,e)):tc(nu.bind(null,e)),tf(function(){!(I&6)&&It()}),n=null;else{switch(zu(r)){case 1:n=Io;break;case 4:n=Pu;break;case 16:n=fa;break;case 536870912:n=Tu;break;default:n=fa}n=Jc(n,Qc.bind(null,e))}e.callbackPriority=t,e.callbackNode=n}}function Qc(e,t){if(la=-1,sa=0,I&6)throw Error(S(327));var n=e.callbackNode;if(xn()&&e.callbackNode!==n)return null;var r=ma(e,e===re?oe:0);if(r===0)return null;if(r&30||r&e.expiredLanes||t)t=La(e,r);else{t=r;var a=I;I|=2;var i=qc();(re!==e||oe!==t)&&(tt=null,Pn=K()+500,Ht(e,t));do try{Pf();break}catch(l){Yc(e,l)}while(!0);qo(),Na.current=i,I=a,X!==null?t=0:(re=null,oe=0,t=te)}if(t!==0){if(t===2&&(a=Xi(e),a!==0&&(r=a,t=bo(e,a))),t===1)throw n=vr,Ht(e,0),xt(e,r),Ce(e,K()),n;if(t===6)xt(e,r);else{if(a=e.current.alternate,!(r&30)&&!_f(a)&&(t=La(e,r),t===2&&(i=Xi(e),i!==0&&(r=i,t=bo(e,i))),t===1))throw n=vr,Ht(e,0),xt(e,r),Ce(e,K()),n;switch(e.finishedWork=a,e.finishedLanes=r,t){case 0:case 1:throw Error(S(345));case 2:Bt(e,xe,tt);break;case 3:if(xt(e,r),(r&130023424)===r&&(t=ul+500-K(),10<t)){if(ma(e,0)!==0)break;if(a=e.suspendedLanes,(a&r)!==r){ye(),e.pingedLanes|=e.suspendedLanes&a;break}e.timeoutHandle=io(Bt.bind(null,e,xe,tt),t);break}Bt(e,xe,tt);break;case 4:if(xt(e,r),(r&4194240)===r)break;for(t=e.eventTimes,a=-1;0<r;){var o=31-Ve(r);i=1<<o,o=t[o],o>a&&(a=o),r&=~i}if(r=a,r=K()-r,r=(120>r?120:480>r?480:1080>r?1080:1920>r?1920:3e3>r?3e3:4320>r?4320:1960*Cf(r/1960))-r,10<r){e.timeoutHandle=io(Bt.bind(null,e,xe,tt),r);break}Bt(e,xe,tt);break;case 5:Bt(e,xe,tt);break;default:throw Error(S(329))}}}return Ce(e,K()),e.callbackNode===n?Qc.bind(null,e):null}function bo(e,t){var n=er;return e.current.memoizedState.isDehydrated&&(Ht(e,t).flags|=256),e=La(e,t),e!==2&&(t=xe,xe=n,t!==null&&Po(t)),e}function Po(e){xe===null?xe=e:xe.push.apply(xe,e)}function _f(e){for(var t=e;;){if(t.flags&16384){var n=t.updateQueue;if(n!==null&&(n=n.stores,n!==null))for(var r=0;r<n.length;r++){var a=n[r],i=a.getSnapshot;a=a.value;try{if(!$e(i(),a))return!1}catch{return!1}}}if(n=t.child,t.subtreeFlags&16384&&n!==null)n.return=t,t=n;else{if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return!0;t=t.return}t.sibling.return=t.return,t=t.sibling}}return!0}function xt(e,t){for(t&=~sl,t&=~Va,e.suspendedLanes|=t,e.pingedLanes&=~t,e=e.expirationTimes;0<t;){var n=31-Ve(t),r=1<<n;e[n]=-1,t&=~r}}function nu(e){if(I&6)throw Error(S(327));xn();var t=ma(e,0);if(!(t&1))return Ce(e,K()),null;var n=La(e,t);if(e.tag!==0&&n===2){var r=Xi(e);r!==0&&(t=r,n=bo(e,r))}if(n===1)throw n=vr,Ht(e,0),xt(e,t),Ce(e,K()),n;if(n===6)throw Error(S(345));return e.finishedWork=e.current.alternate,e.finishedLanes=t,Bt(e,xe,tt),Ce(e,K()),null}function cl(e,t){var n=I;I|=1;try{return e(t)}finally{I=n,I===0&&(Pn=K()+500,ja&&It())}}function Kt(e){St!==null&&St.tag===0&&!(I&6)&&xn();var t=I;I|=1;var n=Ie.transition,r=F;try{if(Ie.transition=null,F=1,e)return e()}finally{F=r,Ie.transition=n,I=t,!(I&6)&&It()}}function dl(){_e=mn.current,V(mn)}function Ht(e,t){e.finishedWork=null,e.finishedLanes=0;var n=e.timeoutHandle;if(n!==-1&&(e.timeoutHandle=-1,ef(n)),X!==null)for(n=X.return;n!==null;){var r=n;switch($o(r),r.tag){case 1:r=r.type.childContextTypes,r!=null&&wa();break;case 3:_n(),V(Se),V(fe),el();break;case 5:Jo(r);break;case 4:_n();break;case 13:V($);break;case 19:V($);break;case 10:Go(r.type._context);break;case 22:case 23:dl()}n=n.return}if(re=e,X=e=zt(e.current,null),oe=_e=t,te=0,vr=null,sl=Va=Gt=0,xe=er=null,Wt!==null){for(t=0;t<Wt.length;t++)if(n=Wt[t],r=n.interleaved,r!==null){n.interleaved=null;var a=r.next,i=n.pending;if(i!==null){var o=i.next;i.next=a,r.next=o}n.pending=r}Wt=null}return e}function Yc(e,t){do{var n=X;try{if(qo(),aa.current=Ta,Pa){for(var r=Q.memoizedState;r!==null;){var a=r.queue;a!==null&&(a.pending=null),r=r.next}Pa=!1}if(qt=0,ne=ee=Q=null,Zn=!1,hr=0,ll.current=null,n===null||n.return===null){te=1,vr=t,X=null;break}e:{var i=e,o=n.return,l=n,s=t;if(t=oe,l.flags|=32768,s!==null&&typeof s=="object"&&typeof s.then=="function"){var c=s,m=l,f=m.tag;if(!(m.mode&1)&&(f===0||f===11||f===15)){var h=m.alternate;h?(m.updateQueue=h.updateQueue,m.memoizedState=h.memoizedState,m.lanes=h.lanes):(m.updateQueue=null,m.memoizedState=null)}var y=Vs(o);if(y!==null){y.flags&=-257,Hs(y,o,l,i,t),y.mode&1&&Ws(i,c,t),t=y,s=c;var k=t.updateQueue;if(k===null){var w=new Set;w.add(s),t.updateQueue=w}else k.add(s);break e}else{if(!(t&1)){Ws(i,c,t),pl();break e}s=Error(S(426))}}else if(H&&l.mode&1){var b=Vs(o);if(b!==null){!(b.flags&65536)&&(b.flags|=256),Hs(b,o,l,i,t),Qo(bn(s,l));break e}}i=s=bn(s,l),te!==4&&(te=2),er===null?er=[i]:er.push(i),i=o;do{switch(i.tag){case 3:i.flags|=65536,t&=-t,i.lanes|=t;var d=zc(i,s,t);Os(i,d);break e;case 1:l=s;var u=i.type,p=i.stateNode;if(!(i.flags&128)&&(typeof u.getDerivedStateFromError=="function"||p!==null&&typeof p.componentDidCatch=="function"&&(Tt===null||!Tt.has(p)))){i.flags|=65536,t&=-t,i.lanes|=t;var g=Rc(i,l,t);Os(i,g);break e}}i=i.return}while(i!==null)}Kc(n)}catch(v){t=v,X===n&&n!==null&&(X=n=n.return);continue}break}while(!0)}function qc(){var e=Na.current;return Na.current=Ta,e===null?Ta:e}function pl(){(te===0||te===3||te===2)&&(te=4),re===null||!(Gt&268435455)&&!(Va&268435455)||xt(re,oe)}function La(e,t){var n=I;I|=2;var r=qc();(re!==e||oe!==t)&&(tt=null,Ht(e,t));do try{bf();break}catch(a){Yc(e,a)}while(!0);if(qo(),I=n,Na.current=r,X!==null)throw Error(S(261));return re=null,oe=0,te}function bf(){for(;X!==null;)Gc(X)}function Pf(){for(;X!==null&&!Jd();)Gc(X)}function Gc(e){var t=Zc(e.alternate,e,_e);e.memoizedProps=e.pendingProps,t===null?Kc(e):X=t,ll.current=null}function Kc(e){var t=e;do{var n=t.alternate;if(e=t.return,t.flags&32768){if(n=xf(n,t),n!==null){n.flags&=32767,X=n;return}if(e!==null)e.flags|=32768,e.subtreeFlags=0,e.deletions=null;else{te=6,X=null;return}}else if(n=wf(n,t,_e),n!==null){X=n;return}if(t=t.sibling,t!==null){X=t;return}X=t=e}while(t!==null);te===0&&(te=5)}function Bt(e,t,n){var r=F,a=Ie.transition;try{Ie.transition=null,F=1,Tf(e,t,n,r)}finally{Ie.transition=a,F=r}return null}function Tf(e,t,n,r){do xn();while(St!==null);if(I&6)throw Error(S(327));n=e.finishedWork;var a=e.finishedLanes;if(n===null)return null;if(e.finishedWork=null,e.finishedLanes=0,n===e.current)throw Error(S(177));e.callbackNode=null,e.callbackPriority=0;var i=n.lanes|n.childLanes;if(up(e,i),e===re&&(X=re=null,oe=0),!(n.subtreeFlags&2064)&&!(n.flags&2064)||Jr||(Jr=!0,Jc(fa,function(){return xn(),null})),i=(n.flags&15990)!==0,n.subtreeFlags&15990||i){i=Ie.transition,Ie.transition=null;var o=F;F=1;var l=I;I|=4,ll.current=null,Sf(e,n),Hc(n,e),Gp(ro),ha=!!no,ro=no=null,e.current=n,Ef(n,e,a),ep(),I=l,F=o,Ie.transition=i}else e.current=n;if(Jr&&(Jr=!1,St=e,Ra=a),i=e.pendingLanes,i===0&&(Tt=null),rp(n.stateNode,r),Ce(e,K()),t!==null)for(r=e.onRecoverableError,n=0;n<t.length;n++)a=t[n],r(a.value,{componentStack:a.stack,digest:a.digest});if(za)throw za=!1,e=Co,Co=null,e;return Ra&1&&e.tag!==0&&xn(),i=e.pendingLanes,i&1?e===_o?tr++:(tr=0,_o=e):tr=0,It(),null}function xn(){if(St!==null){var e=zu(Ra),t=Ie.transition,n=F;try{if(Ie.transition=null,F=16>e?16:e,St===null)var r=!1;else{if(e=St,St=null,Ra=0,I&6)throw Error(S(331));var a=I;for(I|=4,T=e.current;T!==null;){var i=T,o=i.child;if(T.flags&16){var l=i.deletions;if(l!==null){for(var s=0;s<l.length;s++){var c=l[s];for(T=c;T!==null;){var m=T;switch(m.tag){case 0:case 11:case 15:Jn(8,m,i)}var f=m.child;if(f!==null)f.return=m,T=f;else for(;T!==null;){m=T;var h=m.sibling,y=m.return;if(Uc(m),m===c){T=null;break}if(h!==null){h.return=y,T=h;break}T=y}}}var k=i.alternate;if(k!==null){var w=k.child;if(w!==null){k.child=null;do{var b=w.sibling;w.sibling=null,w=b}while(w!==null)}}T=i}}if(i.subtreeFlags&2064&&o!==null)o.return=i,T=o;else e:for(;T!==null;){if(i=T,i.flags&2048)switch(i.tag){case 0:case 11:case 15:Jn(9,i,i.return)}var d=i.sibling;if(d!==null){d.return=i.return,T=d;break e}T=i.return}}var u=e.current;for(T=u;T!==null;){o=T;var p=o.child;if(o.subtreeFlags&2064&&p!==null)p.return=o,T=p;else e:for(o=u;T!==null;){if(l=T,l.flags&2048)try{switch(l.tag){case 0:case 11:case 15:Wa(9,l)}}catch(v){G(l,l.return,v)}if(l===o){T=null;break e}var g=l.sibling;if(g!==null){g.return=l.return,T=g;break e}T=l.return}}if(I=a,It(),Ze&&typeof Ze.onPostCommitFiberRoot=="function")try{Ze.onPostCommitFiberRoot(Aa,e)}catch{}r=!0}return r}finally{F=n,Ie.transition=t}}return!1}function ru(e,t,n){t=bn(n,t),t=zc(e,t,1),e=Pt(e,t,1),t=ye(),e!==null&&(wr(e,1,t),Ce(e,t))}function G(e,t,n){if(e.tag===3)ru(e,e,n);else for(;t!==null;){if(t.tag===3){ru(t,e,n);break}else if(t.tag===1){var r=t.stateNode;if(typeof t.type.getDerivedStateFromError=="function"||typeof r.componentDidCatch=="function"&&(Tt===null||!Tt.has(r))){e=bn(n,e),e=Rc(t,e,1),t=Pt(t,e,1),e=ye(),t!==null&&(wr(t,1,e),Ce(t,e));break}}t=t.return}}function Nf(e,t,n){var r=e.pingCache;r!==null&&r.delete(t),t=ye(),e.pingedLanes|=e.suspendedLanes&n,re===e&&(oe&n)===n&&(te===4||te===3&&(oe&130023424)===oe&&500>K()-ul?Ht(e,0):sl|=n),Ce(e,t)}function Xc(e,t){t===0&&(e.mode&1?(t=jr,jr<<=1,!(jr&130023424)&&(jr=4194304)):t=1);var n=ye();e=st(e,t),e!==null&&(wr(e,t,n),Ce(e,n))}function zf(e){var t=e.memoizedState,n=0;t!==null&&(n=t.retryLane),Xc(e,n)}function Rf(e,t){var n=0;switch(e.tag){case 13:var r=e.stateNode,a=e.memoizedState;a!==null&&(n=a.retryLane);break;case 19:r=e.stateNode;break;default:throw Error(S(314))}r!==null&&r.delete(t),Xc(e,n)}var Zc;Zc=function(e,t,n){if(e!==null)if(e.memoizedProps!==t.pendingProps||Se.current)ke=!0;else{if(!(e.lanes&n)&&!(t.flags&128))return ke=!1,vf(e,t,n);ke=!!(e.flags&131072)}else ke=!1,H&&t.flags&1048576&&nc(t,Sa,t.index);switch(t.lanes=0,t.tag){case 2:var r=t.type;oa(e,t),e=t.pendingProps;var a=Sn(t,fe.current);wn(t,n),a=nl(null,t,r,e,a,n);var i=rl();return t.flags|=1,typeof a=="object"&&a!==null&&typeof a.render=="function"&&a.$$typeof===void 0?(t.tag=1,t.memoizedState=null,t.updateQueue=null,Ee(r)?(i=!0,xa(t)):i=!1,t.memoizedState=a.state!==null&&a.state!==void 0?a.state:null,Xo(t),a.updater=Ua,t.stateNode=a,a._reactInternals=t,fo(t,r,e,n),t=go(null,t,r,!0,i,n)):(t.tag=0,H&&i&&Ho(t),ge(null,t,a,n),t=t.child),t;case 16:r=t.elementType;e:{switch(oa(e,t),e=t.pendingProps,a=r._init,r=a(r._payload),t.type=r,a=t.tag=Df(r),e=Be(r,e),a){case 0:t=ho(null,t,r,e,n);break e;case 1:t=Ys(null,t,r,e,n);break e;case 11:t=$s(null,t,r,e,n);break e;case 14:t=Qs(null,t,r,Be(r.type,e),n);break e}throw Error(S(306,r,""))}return t;case 0:return r=t.type,a=t.pendingProps,a=t.elementType===r?a:Be(r,a),ho(e,t,r,a,n);case 1:return r=t.type,a=t.pendingProps,a=t.elementType===r?a:Be(r,a),Ys(e,t,r,a,n);case 3:e:{if(Ic(t),e===null)throw Error(S(387));r=t.pendingProps,i=t.memoizedState,a=i.element,sc(e,t),_a(t,r,null,n);var o=t.memoizedState;if(r=o.element,i.isDehydrated)if(i={element:r,isDehydrated:!1,cache:o.cache,pendingSuspenseBoundaries:o.pendingSuspenseBoundaries,transitions:o.transitions},t.updateQueue.baseState=i,t.memoizedState=i,t.flags&256){a=bn(Error(S(423)),t),t=qs(e,t,r,n,a);break e}else if(r!==a){a=bn(Error(S(424)),t),t=qs(e,t,r,n,a);break e}else for(be=bt(t.stateNode.containerInfo.firstChild),Pe=t,H=!0,We=null,n=oc(t,null,r,n),t.child=n;n;)n.flags=n.flags&-3|4096,n=n.sibling;else{if(En(),r===a){t=ut(e,t,n);break e}ge(e,t,r,n)}t=t.child}return t;case 5:return uc(t),e===null&&uo(t),r=t.type,a=t.pendingProps,i=e!==null?e.memoizedProps:null,o=a.children,ao(r,a)?o=null:i!==null&&ao(r,i)&&(t.flags|=32),Ac(e,t),ge(e,t,o,n),t.child;case 6:return e===null&&uo(t),null;case 13:return Oc(e,t,n);case 4:return Zo(t,t.stateNode.containerInfo),r=t.pendingProps,e===null?t.child=Cn(t,null,r,n):ge(e,t,r,n),t.child;case 11:return r=t.type,a=t.pendingProps,a=t.elementType===r?a:Be(r,a),$s(e,t,r,a,n);case 7:return ge(e,t,t.pendingProps,n),t.child;case 8:return ge(e,t,t.pendingProps.children,n),t.child;case 12:return ge(e,t,t.pendingProps.children,n),t.child;case 10:e:{if(r=t.type._context,a=t.pendingProps,i=t.memoizedProps,o=a.value,U(Ea,r._currentValue),r._currentValue=o,i!==null)if($e(i.value,o)){if(i.children===a.children&&!Se.current){t=ut(e,t,n);break e}}else for(i=t.child,i!==null&&(i.return=t);i!==null;){var l=i.dependencies;if(l!==null){o=i.child;for(var s=l.firstContext;s!==null;){if(s.context===r){if(i.tag===1){s=it(-1,n&-n),s.tag=2;var c=i.updateQueue;if(c!==null){c=c.shared;var m=c.pending;m===null?s.next=s:(s.next=m.next,m.next=s),c.pending=s}}i.lanes|=n,s=i.alternate,s!==null&&(s.lanes|=n),co(i.return,n,t),l.lanes|=n;break}s=s.next}}else if(i.tag===10)o=i.type===t.type?null:i.child;else if(i.tag===18){if(o=i.return,o===null)throw Error(S(341));o.lanes|=n,l=o.alternate,l!==null&&(l.lanes|=n),co(o,n,t),o=i.sibling}else o=i.child;if(o!==null)o.return=i;else for(o=i;o!==null;){if(o===t){o=null;break}if(i=o.sibling,i!==null){i.return=o.return,o=i;break}o=o.return}i=o}ge(e,t,a.children,n),t=t.child}return t;case 9:return a=t.type,r=t.pendingProps.children,wn(t,n),a=Oe(a),r=r(a),t.flags|=1,ge(e,t,r,n),t.child;case 14:return r=t.type,a=Be(r,t.pendingProps),a=Be(r.type,a),Qs(e,t,r,a,n);case 15:return Lc(e,t,t.type,t.pendingProps,n);case 17:return r=t.type,a=t.pendingProps,a=t.elementType===r?a:Be(r,a),oa(e,t),t.tag=1,Ee(r)?(e=!0,xa(t)):e=!1,wn(t,n),Nc(t,r,a),fo(t,r,a,n),go(null,t,r,!0,e,n);case 19:return Fc(e,t,n);case 22:return Dc(e,t,n)}throw Error(S(156,t.tag))};function Jc(e,t){return bu(e,t)}function Lf(e,t,n,r){this.tag=e,this.key=n,this.sibling=this.child=this.return=this.stateNode=this.type=this.elementType=null,this.index=0,this.ref=null,this.pendingProps=t,this.dependencies=this.memoizedState=this.updateQueue=this.memoizedProps=null,this.mode=r,this.subtreeFlags=this.flags=0,this.deletions=null,this.childLanes=this.lanes=0,this.alternate=null}function Ae(e,t,n,r){return new Lf(e,t,n,r)}function fl(e){return e=e.prototype,!(!e||!e.isReactComponent)}function Df(e){if(typeof e=="function")return fl(e)?1:0;if(e!=null){if(e=e.$$typeof,e===Lo)return 11;if(e===Do)return 14}return 2}function zt(e,t){var n=e.alternate;return n===null?(n=Ae(e.tag,t,e.key,e.mode),n.elementType=e.elementType,n.type=e.type,n.stateNode=e.stateNode,n.alternate=e,e.alternate=n):(n.pendingProps=t,n.type=e.type,n.flags=0,n.subtreeFlags=0,n.deletions=null),n.flags=e.flags&14680064,n.childLanes=e.childLanes,n.lanes=e.lanes,n.child=e.child,n.memoizedProps=e.memoizedProps,n.memoizedState=e.memoizedState,n.updateQueue=e.updateQueue,t=e.dependencies,n.dependencies=t===null?null:{lanes:t.lanes,firstContext:t.firstContext},n.sibling=e.sibling,n.index=e.index,n.ref=e.ref,n}function ua(e,t,n,r,a,i){var o=2;if(r=e,typeof e=="function")fl(e)&&(o=1);else if(typeof e=="string")o=5;else e:switch(e){case rn:return $t(n.children,a,i,t);case Ro:o=8,a|=8;break;case Oi:return e=Ae(12,n,t,a|2),e.elementType=Oi,e.lanes=i,e;case Fi:return e=Ae(13,n,t,a),e.elementType=Fi,e.lanes=i,e;case Mi:return e=Ae(19,n,t,a),e.elementType=Mi,e.lanes=i,e;case uu:return Ha(n,a,i,t);default:if(typeof e=="object"&&e!==null)switch(e.$$typeof){case lu:o=10;break e;case su:o=9;break e;case Lo:o=11;break e;case Do:o=14;break e;case yt:o=16,r=null;break e}throw Error(S(130,e==null?e:typeof e,""))}return t=Ae(o,n,t,a),t.elementType=e,t.type=r,t.lanes=i,t}function $t(e,t,n,r){return e=Ae(7,e,r,t),e.lanes=n,e}function Ha(e,t,n,r){return e=Ae(22,e,r,t),e.elementType=uu,e.lanes=n,e.stateNode={isHidden:!1},e}function Di(e,t,n){return e=Ae(6,e,null,t),e.lanes=n,e}function Ai(e,t,n){return t=Ae(4,e.children!==null?e.children:[],e.key,t),t.lanes=n,t.stateNode={containerInfo:e.containerInfo,pendingChildren:null,implementation:e.implementation},t}function Af(e,t,n,r,a){this.tag=t,this.containerInfo=e,this.finishedWork=this.pingCache=this.current=this.pendingChildren=null,this.timeoutHandle=-1,this.callbackNode=this.pendingContext=this.context=null,this.callbackPriority=0,this.eventTimes=yi(0),this.expirationTimes=yi(-1),this.entangledLanes=this.finishedLanes=this.mutableReadLanes=this.expiredLanes=this.pingedLanes=this.suspendedLanes=this.pendingLanes=0,this.entanglements=yi(0),this.identifierPrefix=r,this.onRecoverableError=a,this.mutableSourceEagerHydrationData=null}function ml(e,t,n,r,a,i,o,l,s){return e=new Af(e,t,n,l,s),t===1?(t=1,i===!0&&(t|=8)):t=0,i=Ae(3,null,null,t),e.current=i,i.stateNode=e,i.memoizedState={element:r,isDehydrated:n,cache:null,transitions:null,pendingSuspenseBoundaries:null},Xo(i),e}function If(e,t,n){var r=3<arguments.length&&arguments[3]!==void 0?arguments[3]:null;return{$$typeof:nn,key:r==null?null:""+r,children:e,containerInfo:t,implementation:n}}function ed(e){if(!e)return Lt;e=e._reactInternals;e:{if(Zt(e)!==e||e.tag!==1)throw Error(S(170));var t=e;do{switch(t.tag){case 3:t=t.stateNode.context;break e;case 1:if(Ee(t.type)){t=t.stateNode.__reactInternalMemoizedMergedChildContext;break e}}t=t.return}while(t!==null);throw Error(S(171))}if(e.tag===1){var n=e.type;if(Ee(n))return ec(e,n,t)}return t}function td(e,t,n,r,a,i,o,l,s){return e=ml(n,r,!0,e,a,i,o,l,s),e.context=ed(null),n=e.current,r=ye(),a=Nt(n),i=it(r,a),i.callback=t??null,Pt(n,i,a),e.current.lanes=a,wr(e,a,r),Ce(e,r),e}function $a(e,t,n,r){var a=t.current,i=ye(),o=Nt(a);return n=ed(n),t.context===null?t.context=n:t.pendingContext=n,t=it(i,o),t.payload={element:e},r=r===void 0?null:r,r!==null&&(t.callback=r),e=Pt(a,t,o),e!==null&&(He(e,a,o,i),ra(e,a,o)),o}function Da(e){if(e=e.current,!e.child)return null;switch(e.child.tag){case 5:return e.child.stateNode;default:return e.child.stateNode}}function au(e,t){if(e=e.memoizedState,e!==null&&e.dehydrated!==null){var n=e.retryLane;e.retryLane=n!==0&&n<t?n:t}}function hl(e,t){au(e,t),(e=e.alternate)&&au(e,t)}function Of(){return null}var nd=typeof reportError=="function"?reportError:function(e){console.error(e)};function gl(e){this._internalRoot=e}Qa.prototype.render=gl.prototype.render=function(e){var t=this._internalRoot;if(t===null)throw Error(S(409));$a(e,t,null,null)};Qa.prototype.unmount=gl.prototype.unmount=function(){var e=this._internalRoot;if(e!==null){this._internalRoot=null;var t=e.containerInfo;Kt(function(){$a(null,e,null,null)}),t[lt]=null}};function Qa(e){this._internalRoot=e}Qa.prototype.unstable_scheduleHydration=function(e){if(e){var t=Du();e={blockedOn:null,target:e,priority:t};for(var n=0;n<wt.length&&t!==0&&t<wt[n].priority;n++);wt.splice(n,0,e),n===0&&Iu(e)}};function yl(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11)}function Ya(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11&&(e.nodeType!==8||e.nodeValue!==" react-mount-point-unstable "))}function iu(){}function Ff(e,t,n,r,a){if(a){if(typeof r=="function"){var i=r;r=function(){var c=Da(o);i.call(c)}}var o=td(t,r,e,0,null,!1,!1,"",iu);return e._reactRootContainer=o,e[lt]=o.current,cr(e.nodeType===8?e.parentNode:e),Kt(),o}for(;a=e.lastChild;)e.removeChild(a);if(typeof r=="function"){var l=r;r=function(){var c=Da(s);l.call(c)}}var s=ml(e,0,!1,null,null,!1,!1,"",iu);return e._reactRootContainer=s,e[lt]=s.current,cr(e.nodeType===8?e.parentNode:e),Kt(function(){$a(t,s,n,r)}),s}function qa(e,t,n,r,a){var i=n._reactRootContainer;if(i){var o=i;if(typeof a=="function"){var l=a;a=function(){var s=Da(o);l.call(s)}}$a(t,o,e,a)}else o=Ff(n,t,e,a,r);return Da(o)}Ru=function(e){switch(e.tag){case 3:var t=e.stateNode;if(t.current.memoizedState.isDehydrated){var n=$n(t.pendingLanes);n!==0&&(Oo(t,n|1),Ce(t,K()),!(I&6)&&(Pn=K()+500,It()))}break;case 13:Kt(function(){var r=st(e,1);if(r!==null){var a=ye();He(r,e,1,a)}}),hl(e,1)}};Fo=function(e){if(e.tag===13){var t=st(e,134217728);if(t!==null){var n=ye();He(t,e,134217728,n)}hl(e,134217728)}};Lu=function(e){if(e.tag===13){var t=Nt(e),n=st(e,t);if(n!==null){var r=ye();He(n,e,t,r)}hl(e,t)}};Du=function(){return F};Au=function(e,t){var n=F;try{return F=e,t()}finally{F=n}};qi=function(e,t,n){switch(t){case"input":if(Ui(e,n),t=n.name,n.type==="radio"&&t!=null){for(n=e;n.parentNode;)n=n.parentNode;for(n=n.querySelectorAll("input[name="+JSON.stringify(""+t)+'][type="radio"]'),t=0;t<n.length;t++){var r=n[t];if(r!==e&&r.form===e.form){var a=Ma(r);if(!a)throw Error(S(90));du(r),Ui(r,a)}}}break;case"textarea":fu(e,n);break;case"select":t=n.value,t!=null&&hn(e,!!n.multiple,t,!1)}};xu=cl;ku=Kt;var Mf={usingClientEntryPoint:!1,Events:[kr,sn,Ma,vu,wu,cl]},Un={findFiberByHostInstance:Ut,bundleType:0,version:"18.3.1",rendererPackageName:"react-dom"},jf={bundleType:Un.bundleType,version:Un.version,rendererPackageName:Un.rendererPackageName,rendererConfig:Un.rendererConfig,overrideHookState:null,overrideHookStateDeletePath:null,overrideHookStateRenamePath:null,overrideProps:null,overridePropsDeletePath:null,overridePropsRenamePath:null,setErrorHandler:null,setSuspenseHandler:null,scheduleUpdate:null,currentDispatcherRef:ct.ReactCurrentDispatcher,findHostInstanceByFiber:function(e){return e=Cu(e),e===null?null:e.stateNode},findFiberByHostInstance:Un.findFiberByHostInstance||Of,findHostInstancesForRefresh:null,scheduleRefresh:null,scheduleRoot:null,setRefreshHandler:null,getCurrentFiber:null,reconcilerVersion:"18.3.1-next-f1338f8080-20240426"};if(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__<"u"&&(Wn=__REACT_DEVTOOLS_GLOBAL_HOOK__,!Wn.isDisabled&&Wn.supportsFiber))try{Aa=Wn.inject(jf),Ze=Wn}catch{}var Wn;ze.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=Mf;ze.createPortal=function(e,t){var n=2<arguments.length&&arguments[2]!==void 0?arguments[2]:null;if(!yl(t))throw Error(S(200));return If(e,t,null,n)};ze.createRoot=function(e,t){if(!yl(e))throw Error(S(299));var n=!1,r="",a=nd;return t!=null&&(t.unstable_strictMode===!0&&(n=!0),t.identifierPrefix!==void 0&&(r=t.identifierPrefix),t.onRecoverableError!==void 0&&(a=t.onRecoverableError)),t=ml(e,1,!1,null,null,n,!1,r,a),e[lt]=t.current,cr(e.nodeType===8?e.parentNode:e),new gl(t)};ze.findDOMNode=function(e){if(e==null)return null;if(e.nodeType===1)return e;var t=e._reactInternals;if(t===void 0)throw typeof e.render=="function"?Error(S(188)):(e=Object.keys(e).join(","),Error(S(268,e)));return e=Cu(t),e=e===null?null:e.stateNode,e};ze.flushSync=function(e){return Kt(e)};ze.hydrate=function(e,t,n){if(!Ya(t))throw Error(S(200));return qa(null,e,t,!0,n)};ze.hydrateRoot=function(e,t,n){if(!yl(e))throw Error(S(405));var r=n!=null&&n.hydratedSources||null,a=!1,i="",o=nd;if(n!=null&&(n.unstable_strictMode===!0&&(a=!0),n.identifierPrefix!==void 0&&(i=n.identifierPrefix),n.onRecoverableError!==void 0&&(o=n.onRecoverableError)),t=td(t,null,e,1,n??null,a,!1,i,o),e[lt]=t.current,cr(e),r)for(e=0;e<r.length;e++)n=r[e],a=n._getVersion,a=a(n._source),t.mutableSourceEagerHydrationData==null?t.mutableSourceEagerHydrationData=[n,a]:t.mutableSourceEagerHydrationData.push(n,a);return new Qa(t)};ze.render=function(e,t,n){if(!Ya(t))throw Error(S(200));return qa(null,e,t,!1,n)};ze.unmountComponentAtNode=function(e){if(!Ya(e))throw Error(S(40));return e._reactRootContainer?(Kt(function(){qa(null,null,e,!1,function(){e._reactRootContainer=null,e[lt]=null})}),!0):!1};ze.unstable_batchedUpdates=cl;ze.unstable_renderSubtreeIntoContainer=function(e,t,n,r){if(!Ya(n))throw Error(S(200));if(e==null||e._reactInternals===void 0)throw Error(S(38));return qa(e,t,n,!1,r)};ze.version="18.3.1-next-f1338f8080-20240426"});var od=et((om,id)=>{"use strict";function ad(){if(!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__>"u"||typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE!="function"))try{__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(ad)}catch(e){console.error(e)}}ad(),id.exports=rd()});var sd=et(vl=>{"use strict";var ld=od();vl.createRoot=ld.createRoot,vl.hydrateRoot=ld.hydrateRoot;var lm});var cd=et(Ga=>{"use strict";var Bf=Nr(),Uf=Symbol.for("react.element"),Wf=Symbol.for("react.fragment"),Vf=Object.prototype.hasOwnProperty,Hf=Bf.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentOwner,$f={key:!0,ref:!0,__self:!0,__source:!0};function ud(e,t,n){var r,a={},i=null,o=null;n!==void 0&&(i=""+n),t.key!==void 0&&(i=""+t.key),t.ref!==void 0&&(o=t.ref);for(r in t)Vf.call(t,r)&&!$f.hasOwnProperty(r)&&(a[r]=t[r]);if(e&&e.defaultProps)for(r in t=e.defaultProps,t)a[r]===void 0&&(a[r]=t[r]);return{$$typeof:Uf,type:e,key:i,ref:o,props:a,_owner:Hf.current}}Ga.Fragment=Wf;Ga.jsx=ud;Ga.jsxs=ud});var wl=et((cm,dd)=>{"use strict";dd.exports=cd()});var ae=_r(Nr()),kl=_r(sd()),z=_r(wl());function xl(e){let t={amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0",times:"\xD7",ndash:"\u2013",mdash:"\u2014",hellip:"\u2026",copy:"\xA9",reg:"\xAE",bull:"\u2022",middot:"\xB7",rarr:"\u2192",larr:"\u2190",uarr:"\u2191",darr:"\u2193",hearts:"\u2665",star:"\u2606",check:"\u2713"};return String(e).replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]+);/gi,(n,r)=>{var a;if(r[0]==="#"){let i=((a=r[1])==null?void 0:a.toLowerCase())==="x"?parseInt(r.slice(2),16):parseInt(r.slice(1),10);return i>0&&i<=1114111?String.fromCodePoint(i):"\uFFFD"}return t[r]??n})}function Qf(e,t){let n=String(t??""),r=e.ownerDocument||document,a="http://www.w3.org/1999/xhtml",i="http://www.w3.org/2000/svg",o="http://www.w3.org/1998/Math/MathML",l=[e],s=new Set(["area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"]),c=0,m=f=>{f&&l[l.length-1].appendChild(r.createTextNode(xl(f)))};for(;c<n.length;){let f=n.indexOf("<",c);if(f<0){m(n.slice(c));break}if(m(n.slice(c,f)),n.startsWith("<!--",f)){let P=n.indexOf("-->",f+4);c=P<0?n.length:P+3;continue}let h=f+1,y="";for(;h<n.length;h++){let P=n[h];if(y)P===y&&(y="");else if(P==='"'||P==="'")y=P;else if(P===">")break}if(h>=n.length){m(n.slice(f));break}let k=n.slice(f+1,h);if(c=h+1,/^\s*[!?]/.test(k))continue;let w=k.match(/^\s*\/\s*([\w:-]+)/);if(w){let P=w[1].toLowerCase();for(let _=l.length-1;_>0;_--)if(l[_].localName.toLowerCase()===P){l.length=_;break}continue}let b=k.match(/^\s*([A-Za-z][\w:-]*)/);if(!b){m(n.slice(f,h+1));continue}let d=b[1],u=d.toLowerCase(),p=l[l.length-1],g=p.namespaceURI||a;p.localName==="foreignObject"&&(g=a),u==="svg"?g=i:u==="math"&&(g=o);let v=g===a?r.createElement(u):r.createElementNS(g,d),x=k.slice(b[0].length).replace(/\/\s*$/,""),E=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,C;for(;C=E.exec(x);){let P=C[1],_=xl(C[2]??C[3]??C[4]??"");P.startsWith("xlink:")?v.setAttributeNS("http://www.w3.org/1999/xlink",P,_):v.setAttribute(P,_)}if(p.appendChild(v),u==="style"||u==="script"||u==="textarea"){let P=n.toLowerCase().indexOf("</"+u,c);if(P>=0){v.textContent=u==="textarea"?xl(n.slice(c,P)):n.slice(c,P);let _=n.indexOf(">",P);c=_<0?n.length:_+1;continue}}!s.has(u)&&!/\/\s*$/.test(k)&&l.push(v)}return e}function Yf(e){let t={};return(e.tweaks||[]).forEach(n=>{t[n.id]=n.value}),(e.texts||[]).forEach(n=>{t[n.id]=n.value}),(e.images||[]).forEach(n=>{t[n.id]=n.path}),(e.mentions||[]).forEach(n=>{t[n.id]=n.path!=null&&n.path!==""?n.path:n.value}),(e.motions||[]).forEach(n=>{!n||!n.id||(n.base_path!=null&&n.base_path!==""&&(t[n.id]=n.base_path,t[n.id+"_BASE"]=n.base_path),n.frame_count!=null&&(t[n.id+"_COUNT"]=n.frame_count))}),t}function pd({primary:e,secondary:t,image:n,className:r=""}){return(0,z.jsxs)("div",{className:`aura-stage ${e.aura} ${r}`,style:{"--primary":e.primary,"--secondary":e.secondary||t.primary,"--secondary-opacity":.22},children:[(0,z.jsx)("img",{className:"aura-art aura-art-soft",src:`./assets/aura-v10/${e.id==="vital"?"vital-soft":e.id}.webp`,alt:"","aria-hidden":"true"}),(0,z.jsx)("img",{className:"aura-art",src:`./assets/aura-v10/${e.id}.webp`,alt:""}),(0,z.jsx)("div",{className:"aura-core"}),(0,z.jsx)("div",{className:"aura-secondary"}),(0,z.jsx)("div",{className:"aura-texture"}),(0,z.jsx)("img",{className:"silhouette",src:n,alt:"Neutral human silhouette"}),(0,z.jsx)("div",{className:"aura-foreground",children:[0,1,2,3,4,5,6,7,8,9,10,11].map(a=>(0,z.jsx)("span",{className:"aura-particle"},a))})]})}function qf(){let e=window.SoulColorData,[t,n]=ae.useState(null),[r,a]=ae.useState("init"),[i,o]=ae.useState([]),[l,s]=ae.useState(0),[c,m]=ae.useState(e?e.emptyScore():null),[f,h]=ae.useState(null),[y,k]=ae.useState(null),[w,b]=ae.useState(0);ae.useEffect(()=>{let x=!0;return(async()=>{let E={tweaks:[],texts:[],images:[]};try{let C=await fetch("./game.config.json",{cache:"no-store"});C.ok&&(E=await C.json())}catch{}x&&(n(Yf(E)),a("intro"))})(),()=>{x=!1}},[]);let d=(x="C5")=>window.SoulColorAudio.tap(x),u=()=>{let x=e.generateSession();o(x),s(0),m(e.emptyScore()),h(null),k(null),b(0),a("quiz"),window.SoulColorStandby.hide(),d("C5")};ae.useEffect(()=>{if(!t||!e)return;let x=!0;return window.SoulColorStandby.configure(t),window.SoulColorStandby.assetsReady().then(()=>{x&&window.SoulColorStandby.ready(u)}),()=>{x=!1}},[t]),ae.useEffect(()=>{document.documentElement.dataset.soulPhase=r,r==="loading"&&window.SoulColorAudio.waiting(),r==="result"&&window.SoulColorAudio.reveal()},[r]);let p=x=>{if(f!==null)return;d("E5"),h(x.id);let E=e.addEffect(c,x.effect);m(E),setTimeout(()=>{if(l<i.length-1)s(C=>C+1),h(null);else{let C=e.personalityVector(E);k(e.matchResult(C)),a("loading")}},420)};if(ae.useEffect(()=>{if(r!=="loading"||!y)return;let x=0,E=setInterval(()=>{x=(x+1)%3,b(x)},1200),C=setTimeout(()=>{clearInterval(E),a("result")},4300);return()=>{clearInterval(E),clearTimeout(C)}},[r,y]),!e)return(0,z.jsx)("div",{className:"soul-shell",children:"Soul Color data could not be loaded."});if(!t)return(0,z.jsx)("div",{className:"soul-shell"});let g=t.IMG_SILHOUETTE||"./assets/img_silhouette_flow-v3.png",v=[t.LOADING_1||"Reading your choices...",t.LOADING_2||"Tracing your inner patterns...",t.LOADING_3||"Revealing your soul energy..."];return(0,z.jsxs)("main",{className:"soul-shell",children:[r==="quiz"&&i[l]&&(0,z.jsxs)("section",{className:"soul-screen quiz-screen",children:[(0,z.jsxs)("header",{className:"progress-block",children:[(0,z.jsxs)("div",{className:"progress-label",children:[(0,z.jsx)("span",{children:"Question"}),(0,z.jsxs)("span",{children:[l+1," / ",i.length]})]}),(0,z.jsx)("div",{className:"progress-track",children:(0,z.jsx)("div",{className:"progress-fill",style:{width:`${(l+1)/i.length*100}%`}})})]}),(0,z.jsxs)("div",{className:"question-wrap",children:[(0,z.jsx)("h2",{className:"question-title",children:i[l].text}),(0,z.jsx)("div",{className:"answers",children:i[l].options.map(x=>(0,z.jsx)("button",{className:`answer-button ${f===x.id?"selected":""}`,onClick:()=>p(x),disabled:f!==null,"aria-pressed":f===x.id,children:x.label},x.id))})]})]}),r==="loading"&&y&&(0,z.jsxs)("section",{className:"soul-screen loading-screen",children:[(0,z.jsx)(pd,{primary:y.primary,secondary:y.secondary,image:g,className:"loading-stage"}),(0,z.jsx)("p",{className:"loading-line",children:v[w]},w)]}),r==="result"&&y&&(0,z.jsxs)("section",{className:"soul-screen result-screen",style:{"--primary":y.primary.primary,"--secondary":y.secondary.primary},children:[(0,z.jsx)("p",{className:"eyebrow",children:t.RES_SUBTITLE||"Your Soul Energy Is"}),(0,z.jsx)("h1",{className:"result-title",children:y.primary.name}),(0,z.jsxs)("p",{className:"color-description",children:[y.primary.colorText," \xB7 Hint: ",y.secondary.name]}),(0,z.jsx)(pd,{primary:y.primary,secondary:y.secondary,image:g,className:"result-stage"}),(0,z.jsxs)("div",{className:"result-panel",children:[(0,z.jsx)("p",{className:"archetype",children:y.primary.archetype}),(0,z.jsx)("div",{className:"traits",children:y.primary.traits.map(x=>(0,z.jsx)("span",{className:"trait",children:x},x))}),(0,z.jsx)("p",{className:"result-copy",children:y.primary.desc})]}),(0,z.jsx)("button",{className:"primary-button retake",onClick:u,children:t.BTN_RETAKE||"Retake Test"})]})]})}var Gf=`html,body,#game-root{
width:100%;height:100%;margin:0;overflow:hidden;background:#0b0d11}
#soul-standby[hidden]{
display:none!important}
html:not([data-soul-started="true"]) #soul-audio-toggle,html[data-soul-active="false"] #soul-audio-toggle{
display:none!important;pointer-events:none!important}

/* bundle.css */
@font-face {

  font-family: "Poppins";
  src: url("./assets/fonts/poppins/Poppins-Regular.woff2") format("woff2");
  font-weight: 400;
  font-display: swap;
}


@font-face {

  font-family: "Poppins";
  src: url("./assets/fonts/poppins/Poppins-Bold.woff2") format("woff2");
  font-weight: 700;
  font-display: swap;
}


:root {

  --ink: #344255;
  --muted: #718096;
  --paper: #f7f5ef;
  --panel: rgba(255, 255, 255, 0.68);
  --line: rgba(108, 124, 145, 0.16);
}


html, body, #game-root {

  width: 100%;
  height: 100%;
  margin: 0;
  overflow: hidden;
  background: var(--paper);
  color: var(--ink);
  font-family: "Poppins", "PingFang SC", system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
  -webkit-tap-highlight-color: transparent;
}


* {
 box-sizing: border-box; }

button {
 font: inherit; }


.soul-shell {

  width: 100%;
  height: 100%;
  min-width: 0;
  overflow: hidden;
  background:
    radial-gradient(circle at 20% 0%, rgba(216, 229, 235, 0.48), transparent 38%),
    radial-gradient(circle at 90% 90%, rgba(238, 226, 218, 0.44), transparent 38%),
    var(--paper);
}


.soul-screen {

  width: 100%;
  height: 100%;
  min-width: 0;
  padding: max(40px, env(safe-area-inset-top)) max(25px, env(safe-area-inset-right)) max(40px, env(safe-area-inset-bottom)) max(25px, env(safe-area-inset-left));
}


.intro-screen, .loading-screen {

  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
}


.eyebrow {

  margin: 0 0 10px;
  color: var(--muted);
  font-size: clamp(0.72rem, 2.7vw, 0.9rem);
  letter-spacing: 0.16em;
  text-transform: uppercase;
}


.intro-title, .result-title {

  max-width: 100%;
  margin: 0;
  font-size: clamp(2.1rem, 10vw, 4rem);
  line-height: 1.08;
  overflow-wrap: anywhere;
}


.tips-panel, .result-panel {

  width: min(100%, 560px);
  min-width: 0;
  margin: 28px 0 22px;
  padding: clamp(20px, 5vw, 30px);
  border: 1px solid rgba(255,255,255,.92);
  border-radius: 26px;
  background: var(--panel);
  box-shadow: 0 18px 55px rgba(67, 82, 99, 0.08);
  backdrop-filter: blur(15px);
}


.tips-panel p, .result-copy, .color-description, .archetype {

  max-width: 100%;
  margin: 0;
  overflow-wrap: anywhere;
  word-break: normal;
  hyphens: auto;
}


.tips-panel p {
 color: var(--muted); line-height: 1.7; }

.meta {
 margin-top: 18px !important; font-size: .86rem; opacity: .78; }


.primary-button {

  min-width: min(220px, 100%);
  max-width: 100%;
  min-height: 52px;
  padding: 14px 28px;
  border: 0;
  border-radius: 999px;
  background: var(--ink);
  color: #fff;
  font-weight: 700;
  cursor: pointer;
  white-space: normal;
  overflow-wrap: anywhere;
  transition: transform .18s ease, box-shadow .18s ease;
}

.primary-button:active {
 transform: scale(.97); }


.quiz-screen {
 display: flex; flex-direction: column; min-height: 0; }

.progress-block {
 flex: 0 0 auto; }

.progress-label {
 display: flex; justify-content: space-between; gap: 12px; color: var(--muted); font-size: .82rem; }

.progress-track {
 height: 3px; margin-top: 9px; overflow: hidden; border-radius: 99px; background: rgba(52,66,85,.08); }

.progress-fill {
 height: 100%; border-radius: inherit; background: #5f7086; transition: width .35s ease; }

.question-wrap {
 flex: 1; min-height: 0; display: flex; flex-direction: column; justify-content: center; padding: clamp(18px, 5vh, 42px) 0; }

.question-title {
 max-width: 760px; margin: 0 0 clamp(18px, 4vh, 30px); font-size: clamp(1.28rem, 5.6vw, 2rem); line-height: 1.35; overflow-wrap: anywhere; }

.answers {
 display: grid; gap: clamp(9px, 1.8vh, 13px); }

.answer-button {

  position: relative;
  width: 100%;
  min-width: 0;
  min-height: 54px;
  padding: 14px clamp(16px, 4vw, 22px);
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 17px;
  background: rgba(255,255,255,.76);
  color: var(--ink);
  text-align: left;
  line-height: 1.45;
  white-space: normal;
  overflow-wrap: anywhere;
  cursor: pointer;
  transition: transform .18s ease, border-color .18s ease, background .18s ease, box-shadow .18s ease;
}

.answer-button:active {
 transform: scale(.985); }

.answer-button.selected {
 border-color: rgba(91,112,137,.45); background: #f9fbfc; box-shadow: 0 0 0 4px rgba(126,151,177,.1), 0 9px 30px rgba(90,112,137,.12); }

.answer-button.selected::after {
 content: ""; position: absolute; inset: 50% auto auto 50%; width: 18px; height: 18px; border: 1px solid rgba(96,128,160,.35); border-radius: 50%; transform: translate(-50%,-50%); animation: answerRipple .45s ease-out forwards; }

@keyframes answerRipple {
 to {
 width: 160%; height: 280%; opacity: 0; }
 }


.aura-stage {
 position: relative; width: min(64vw, 260px); aspect-ratio: 2 / 3; flex: 0 1 auto; }

.aura-art {
 position: absolute; inset: -5%; width: 110%; height: 110%; object-fit: contain; z-index: 0; opacity: .82; pointer-events: none; animation: artFloat 6.5s ease-in-out infinite alternate; }

.silhouette {
 position: absolute; inset: 8% 18%; width: 64%; height: 84%; object-fit: contain; z-index: 3; mix-blend-mode: screen; opacity: .93; filter: brightness(1.08) saturate(.72) drop-shadow(0 0 13px color-mix(in srgb, var(--primary) 38%, transparent)); }

.aura-core, .aura-secondary, .aura-texture, .aura-foreground {
 position: absolute; inset: 8%; border-radius: 48%; pointer-events: none; }

.aura-core {
 z-index: 1; background: radial-gradient(circle, color-mix(in srgb, var(--primary) 62%, white) 0%, color-mix(in srgb, var(--primary) 42%, transparent) 32%, transparent 70%); filter: blur(17px); animation: auraBreathe 3.4s ease-in-out infinite; }

.aura-secondary {
 z-index: 2; inset: 4%; opacity: var(--secondary-opacity, .3); background: radial-gradient(ellipse at 65% 35%, var(--secondary), transparent 58%); filter: blur(13px); animation: auraDrift 5s ease-in-out infinite alternate; }

.aura-texture {
 z-index: 4; inset: 0; opacity: .42; mix-blend-mode: screen; }

.aura-foreground {
 z-index: 5; inset: -2%; overflow: hidden; }

.aura-particle {
 position: absolute; width: 4px; height: 4px; border-radius: 50%; background: white; box-shadow: 0 0 8px 2px var(--secondary); opacity: .7; animation: particleFloat 3.6s ease-in-out infinite alternate; }

.aura-particle:nth-child(1){
left:24%;top:19%;animation-delay:-.4s}
.aura-particle:nth-child(2){
left:72%;top:27%;animation-delay:-1.8s}
.aura-particle:nth-child(3){
left:18%;top:47%;animation-delay:-2.4s}
.aura-particle:nth-child(4){
left:80%;top:55%;animation-delay:-.9s}
.aura-particle:nth-child(5){
left:31%;top:74%;animation-delay:-3.1s}
.aura-particle:nth-child(6){
left:67%;top:82%;animation-delay:-1.3s}

.aura-stage.ripple .aura-texture {
 background: repeating-radial-gradient(ellipse, transparent 0 17%, color-mix(in srgb, var(--primary) 32%, transparent) 18% 19%, transparent 20% 27%); animation: ripple 4s ease-out infinite; }

.aura-stage.halo .aura-texture {
 box-shadow: 0 0 40px 12px color-mix(in srgb, var(--primary) 48%, transparent), inset 0 0 34px color-mix(in srgb, var(--secondary) 40%, transparent); animation: auraBreathe 4.4s ease-in-out infinite; }

.aura-stage.rays .aura-texture {
 background: repeating-conic-gradient(from 0deg, color-mix(in srgb, var(--primary) 35%, transparent) 0 3deg, transparent 4deg 17deg); mask-image: radial-gradient(circle, transparent 0 22%, #000 55%, transparent 75%); animation: slowSpin 18s linear infinite; }

.aura-stage.veil .aura-texture {
 background: linear-gradient(100deg, transparent 12%, color-mix(in srgb, var(--secondary) 44%, transparent) 38%, transparent 56%, color-mix(in srgb, var(--primary) 35%, transparent) 78%, transparent); filter: blur(9px); animation: veil 6s ease-in-out infinite alternate; }

.aura-stage.iridescent .aura-texture {
 background: conic-gradient(from 40deg, transparent, #dff6f0, #f3dff4, #dcecff, transparent); filter: blur(14px); mix-blend-mode: multiply; animation: slowSpin 15s linear infinite; }

.aura-stage.mist .aura-texture {
 background: radial-gradient(circle at 30% 38%, var(--secondary), transparent 26%), radial-gradient(circle at 68% 62%, var(--primary), transparent 34%); filter: blur(20px); animation: auraDrift 6s ease-in-out infinite alternate; }

.aura-stage.pulse .aura-texture {
 border: 2px solid color-mix(in srgb, var(--primary) 55%, transparent); box-shadow: 0 0 22px var(--primary), inset 0 0 28px var(--secondary); animation: pulseCore 1.55s ease-in-out infinite; }

.aura-stage.orbs .aura-texture {
 background: radial-gradient(circle at 25% 25%, var(--secondary) 0 4%, transparent 5%), radial-gradient(circle at 75% 35%, var(--primary) 0 5%, transparent 6%), radial-gradient(circle at 35% 78%, #fff 0 3%, transparent 4%), radial-gradient(circle at 72% 72%, var(--secondary) 0 3%, transparent 4%); animation: orbs 4.8s ease-in-out infinite alternate; }

@keyframes auraBreathe {
 0%,100%{
 transform: scale(.92); opacity:.58 }
 50%{
 transform: scale(1.08); opacity:.86 }
 }

@keyframes artFloat {
 from{
 transform:translateY(1.5%) scale(.98);opacity:.72 }
 to{
 transform:translateY(-1.5%) scale(1.025);opacity:.9 }
 }

@keyframes particleFloat {
 from{
 transform:translateY(10px) scale(.7);opacity:.25 }
 to{
 transform:translateY(-10px) scale(1.25);opacity:.85 }
 }

@keyframes auraDrift {
 from{
 transform: translate(-3%,2%) scale(.96) }
 to{
 transform: translate(4%,-3%) scale(1.05) }
 }

@keyframes ripple {
 from{
 transform: scale(.78); opacity:.85 }
 to{
 transform: scale(1.1); opacity:.2 }
 }

@keyframes slowSpin {
 to{
 transform: rotate(360deg) }
 }

@keyframes veil {
 from{
 transform: translateX(-7%) skewX(-4deg) }
 to{
 transform: translateX(7%) skewX(4deg) }
 }

@keyframes pulseCore {
 0%,100%{
 transform:scale(.9); opacity:.48 }
 45%{
 transform:scale(1.08); opacity:.88 }
 }

@keyframes orbs {
 from{
 transform:translateY(4%) scale(.96) }
 to{
 transform:translateY(-5%) scale(1.04) }
 }


.loading-screen {
 gap: clamp(18px, 4vh, 30px); }

.loading-stage {
 --primary: #dfe9eb; --secondary: #f5f7fa; --secondary-opacity: .16; opacity: .75; animation: loadingReveal 3s ease-in-out forwards; }

.loading-line {
 min-height: 1.8em; max-width: 100%; margin: 0; color: var(--muted); text-align: center; overflow-wrap: anywhere; animation: textFade 1s ease both; }

@keyframes loadingReveal {
 0%{
 opacity:.24 }
 70%{
 opacity:.78 }
 100%{
 opacity:1 }
 }

@keyframes textFade {
 from{
 opacity:0; transform:translateY(6px) }
 to{
 opacity:1; transform:none }
 }


.result-screen {
 overflow: hidden; display: grid; grid-template-rows: auto auto auto minmax(150px, 1fr) auto auto; align-items: center; justify-items: center; gap: clamp(3px, .85vh, 7px); text-align: center; }

.result-screen > .eyebrow {
 margin: 0; }

.result-title {
 color: var(--primary); text-shadow: 0 0 28px color-mix(in srgb, var(--primary) 48%, transparent); }

.color-description {
 margin-top: 7px; color: var(--muted); font-size: clamp(.82rem, 3.4vw, 1rem); }

.result-stage {
 width: min(58vw, 250px); height: 100%; max-height: 32.5vh; margin: 0; align-self: center; }

.result-panel {
 margin: 0; padding: clamp(12px, 3.4vw, 18px); }

.archetype {
 font-size: clamp(1rem, 4vw, 1.25rem); font-weight: 700; }

.traits {
 display: flex; justify-content: center; flex-wrap: wrap; gap: 6px; margin: 8px 0 9px; }

.trait {
 max-width: 100%; padding: 5px 10px; border-radius: 99px; background: rgba(67,82,99,.055); font-size: .78rem; overflow-wrap: anywhere; }

.result-copy {
 color: #536276; line-height: 1.46; font-size: clamp(.78rem, 2.9vw, .92rem); }

.retake {
 flex: 0 0 auto; margin-top: clamp(9px, 1.4vh, 13px); background: transparent; color: var(--ink); border: 1px solid rgba(52,66,85,.45); }


@media (max-height: 680px) {

  .soul-screen {
 padding-top: max(28px, env(safe-area-inset-top)); padding-bottom: max(28px, env(safe-area-inset-bottom)); }

  .question-wrap {
 padding: 14px 0; }

  .question-title {
 margin-bottom: 15px; font-size: clamp(1.08rem, 4.8vw, 1.55rem); }

  .answers {
 gap: 8px; }

  .answer-button {
 min-height: 46px; padding-top: 10px; padding-bottom: 10px; font-size: .88rem; }

  .result-screen {
 gap: 3px; }

  .result-title {
 font-size: clamp(1.8rem, 8vw, 2.7rem); }

  .color-description {
 margin-top: 2px; font-size: .74rem; }

  .result-stage {
 width: min(44vw, 190px); max-height: 29.5vh; }

  .result-panel {
 padding: 10px 13px; }

  .archetype {
 font-size: .94rem; }

  .traits {
 margin: 6px 0; gap: 4px; }

  .trait {
 padding: 3px 8px; font-size: .69rem; }

  .result-copy {
 font-size: .73rem; line-height: 1.35; }

  .retake {
 min-height: 44px; padding: 10px 22px; }

}


@media (prefers-reduced-motion: reduce) {

  *, *::before, *::after {
 animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; }

}


/* Simplified reveal: only the original result art fades in; no added geometry or progress UI. */
.loading-stage::before,
.loading-stage::after {
 content: none !important; display: none !important; }

.loading-stage,
.result-stage {
 animation: originalArtFade 2.8s ease-out both; }

.loading-stage .aura-core,
.loading-stage .aura-secondary,
.loading-stage .aura-texture,
.result-stage .aura-core,
.result-stage .aura-secondary,
.result-stage .aura-texture {
 display: none !important; }

.loading-stage .aura-art {
 opacity: .82 !important; animation: artFloat 6.5s ease-in-out infinite alternate !important; }

.loading-stage .aura-foreground {
 opacity: 1 !important; animation: none !important; }

.loading-stage .silhouette {
 opacity: .96; animation: none; filter: brightness(1.15) saturate(.82) drop-shadow(0 0 16px color-mix(in srgb, var(--primary) 54%, transparent)); }

.result-stage .aura-art {
 animation: artFloat 6.5s ease-in-out infinite alternate; }

.result-stage .aura-foreground {
 animation: none; }

.result-stage .silhouette {
 animation: none; }

.result-screen > .eyebrow {
 animation-delay: 1.45s; }

.result-screen > .result-title {
 animation-delay: 1.58s; }

.result-screen > .color-description {
 animation-delay: 1.72s; }

.result-screen > .result-panel {
 animation-delay: 1.94s; }

.result-screen > .retake {
 animation-delay: 2.22s; }

@keyframes originalArtFade {

  from {
 opacity: 0; }

  to {
 opacity: 1; }

}


/* Dark spiritual edition */
:root {

  --ink: #eee9df;
  --muted: #a9adba;
  --paper: #0b0d11;
  --panel: rgba(25, 27, 33, 0.76);
  --line: rgba(237, 229, 214, 0.13);
  --serif: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, "Times New Roman", serif;
}


html, body, #game-root {

  background: #0b0d11;
  color: var(--ink);
  font-family: var(--serif);
}


.soul-shell {

  position: relative;
  isolation: isolate;
  background:
    radial-gradient(circle at 50% 8%, rgba(91, 88, 119, 0.2), transparent 36%),
    radial-gradient(circle at 12% 76%, rgba(61, 95, 94, 0.13), transparent 38%),
    radial-gradient(circle at 90% 85%, rgba(104, 69, 82, 0.12), transparent 40%),
    linear-gradient(154deg, #090b0e 0%, #15171c 50%, #0b0d11 100%);
}


.soul-shell::before,
.soul-shell::after {

  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
}


.soul-shell::before {

  opacity: .2;
  background-image:
    repeating-radial-gradient(circle at 17% 29%, rgba(255,255,255,.12) 0 1px, transparent 1px 5px),
    repeating-linear-gradient(118deg, rgba(255,255,255,.025) 0 1px, transparent 1px 7px);
  background-size: 9px 9px, 13px 13px;
  mix-blend-mode: soft-light;
}


.soul-shell::after {

  background: radial-gradient(ellipse at center, transparent 48%, rgba(0,0,0,.48) 100%);
}


.soul-screen {
 position: relative; z-index: 1; }


.intro-title,
.question-title,
.result-title,
.archetype,
.primary-button,
.answer-button,
.result-copy,
.color-description,
.tips-panel p {

  font-family: var(--serif);
}


.intro-title,
.question-title,
.result-title,
.archetype {

  font-weight: 600;
  letter-spacing: .012em;
}


.eyebrow,
.progress-label,
.meta,
.trait {

  font-family: "Poppins", "PingFang SC", system-ui, sans-serif;
}


.eyebrow {
 color: #aeb4c4; }


.tips-panel,
.result-panel {

  border-color: rgba(241, 232, 215, .13);
  background: linear-gradient(145deg, rgba(33,35,42,.8), rgba(18,20,25,.72));
  box-shadow: 0 24px 70px rgba(0,0,0,.35), inset 0 1px rgba(255,255,255,.035);
  backdrop-filter: blur(18px);
}


.tips-panel p,
.color-description,
.loading-line,
.progress-label {
 color: var(--muted); }


.primary-button {

  border: 1px solid rgba(240,232,217,.22);
  background: linear-gradient(135deg, #e5dfd5, #bdb8ba);
  color: #17191e;
  box-shadow: 0 10px 32px rgba(0,0,0,.25), 0 0 20px rgba(223,229,235,.08);
}


.progress-track {
 background: rgba(255,255,255,.09); }

.progress-fill {
 background: linear-gradient(90deg, #9b93b8, #d8d4df); box-shadow: 0 0 10px rgba(196,188,224,.38); }


.answer-button {

  border-color: rgba(239,232,219,.13);
  background: linear-gradient(145deg, rgba(31,34,41,.86), rgba(18,20,25,.82));
  color: #ebe6dc;
  box-shadow: inset 0 1px rgba(255,255,255,.025), 0 10px 28px rgba(0,0,0,.12);
}


.answer-button.selected {

  border-color: rgba(199,191,224,.55);
  background: linear-gradient(145deg, rgba(70,66,89,.88), rgba(35,37,48,.92));
  box-shadow: 0 0 0 3px rgba(174,163,213,.1), 0 12px 34px rgba(0,0,0,.24);
}


.result-title {
 text-shadow: 0 0 22px color-mix(in srgb, var(--primary) 55%, transparent), 0 0 50px color-mix(in srgb, var(--primary) 24%, transparent); }

.result-copy {
 color: #cbc7c1; }

.trait {
 background: rgba(240,234,223,.09); color: #ddd8d0; border: 1px solid rgba(240,234,223,.06); }


.retake {

  background: rgba(17,19,24,.6);
  color: #eee9df;
  border-color: rgba(237,229,214,.34);
  box-shadow: 0 9px 30px rgba(0,0,0,.22), inset 0 1px rgba(255,255,255,.035);
}


.aura-art {
 opacity: .82; filter: saturate(.66) contrast(.96); mix-blend-mode: screen; }

.silhouette {
 opacity: .96; filter: brightness(1.15) saturate(.82) drop-shadow(0 0 16px color-mix(in srgb, var(--primary) 54%, transparent)); }

.aura-particle {
 box-shadow: 0 0 10px 3px var(--secondary); }


/* V3 layered aura system: broader bases with result-specific foreground motion */
.aura-art {
 inset: -8% -17%; width: 134%; height: 116%; }

.aura-stage.ripple .aura-art {
 left: -22%; width: 144%; }

.aura-stage.halo .aura-art {
 left: -19%; width: 138%; }

.aura-stage.rays .aura-art {
 left: -20%; width: 140%; }

.aura-stage.veil .aura-art {
 left: -14%; width: 128%; }

.aura-stage.iridescent .aura-art {
 left: -21%; width: 142%; }

.aura-stage.mist .aura-art {
 left: -18%; width: 136%; }

.aura-stage.pulse .aura-art {
 left: -20%; width: 140%; }

.aura-stage.orbs .aura-art {
 left: -21%; width: 142%; }

.aura-stage.rays .aura-art,
.aura-stage.iridescent .aura-art,
.aura-stage.mist .aura-art,
.aura-stage.pulse .aura-art,
.aura-stage.orbs .aura-art {
 animation: artFloatWide 6.8s ease-in-out infinite alternate; }


.aura-core {
 opacity: .46; }

.aura-secondary {
 opacity: calc(var(--secondary-opacity, .22) * .72); }

.aura-texture {
 opacity: .24; }


.aura-stage.ripple .aura-texture {

  inset: 12% -10%;
  background: repeating-radial-gradient(ellipse, transparent 0 18%, color-mix(in srgb, var(--primary) 24%, transparent) 19% 20%, transparent 21% 30%);
  animation: ripple 5.2s ease-out infinite;
}

.aura-stage.halo .aura-texture {

  inset: 8% -5%;
  background: radial-gradient(ellipse, color-mix(in srgb, var(--secondary) 13%, transparent), transparent 66%);
  box-shadow: 0 0 34px color-mix(in srgb, var(--primary) 25%, transparent);
  animation: auraBreathe 5.6s ease-in-out infinite;
}

.aura-stage.rays .aura-texture {

  inset: 12% -6%;
  background: radial-gradient(ellipse, color-mix(in srgb, var(--secondary) 18%, transparent), transparent 67%);
  mask-image: none;
  animation: auraBreathe 5s ease-in-out infinite;
}

.aura-stage.veil .aura-texture {

  inset: 5% -4%;
  background: linear-gradient(104deg, transparent 20%, color-mix(in srgb, var(--secondary) 22%, transparent) 45%, transparent 68%);
  filter: blur(12px);
  animation: veil 7s ease-in-out infinite alternate;
}

.aura-stage.iridescent .aura-texture {

  inset: 9% -8%;
  background: radial-gradient(ellipse, transparent 42%, color-mix(in srgb, var(--secondary) 18%, transparent) 66%, transparent 78%);
  filter: blur(8px);
  mix-blend-mode: screen;
  animation: auraBreathe 6.2s ease-in-out infinite;
}

.aura-stage.mist .aura-texture {

  inset: 8% -4%;
  background: radial-gradient(circle at 28% 40%, color-mix(in srgb, var(--secondary) 18%, transparent), transparent 26%), radial-gradient(circle at 72% 60%, color-mix(in srgb, var(--primary) 16%, transparent), transparent 30%);
  filter: blur(22px);
  animation: auraDrift 7.2s ease-in-out infinite alternate;
}

.aura-stage.pulse .aura-texture {

  inset: 12% -5%;
  border: 0;
  background: radial-gradient(ellipse, color-mix(in srgb, var(--secondary) 20%, transparent), transparent 64%);
  box-shadow: none;
  animation: pulseCore 2.8s ease-in-out infinite;
}

.aura-stage.orbs .aura-texture {

  inset: 8% -8%;
  background: radial-gradient(circle at 22% 35%, color-mix(in srgb, var(--secondary) 17%, transparent), transparent 22%), radial-gradient(circle at 76% 60%, color-mix(in srgb, var(--primary) 14%, transparent), transparent 24%);
  animation: auraDrift 6.8s ease-in-out infinite alternate;
}


.aura-stage.rays .aura-particle,
.aura-stage.mist .aura-particle,
.aura-stage.pulse .aura-particle {
 width: 3px; height: 3px; opacity: .58; animation: particleDrift 4.8s ease-in-out infinite alternate; }

.aura-stage.halo .aura-particle {
 width: 7px; height: 7px; opacity: .28; filter: blur(1.5px); animation: orbDrift 6s ease-in-out infinite alternate; }

.aura-stage.veil .aura-particle {
 width: 3px; height: 3px; border-radius: 50%; opacity: .44; filter: blur(.4px); animation: softTwinkle 4.2s ease-in-out infinite; }

.aura-stage.orbs .aura-particle {
 width: 2px; height: 9px; border-radius: 99px; opacity: .52; animation: starTwinkle 3.8s ease-in-out infinite; }

.aura-stage.orbs .aura-particle::after {
 content: ""; position: absolute; width: 9px; height: 2px; left: -3.5px; top: 3.5px; border-radius: 99px; background: inherit; box-shadow: inherit; }

.aura-stage.iridescent .aura-particle {
 width: 3px; height: 3px; opacity: .42; animation: shimmerDrift 5.8s ease-in-out infinite alternate; }


@keyframes particleDrift {
 from {
 transform: translate(-3px, 9px) scale(.72); opacity:.18 }
 to {
 transform: translate(5px,-12px) scale(1.12); opacity:.68 }
 }

@keyframes orbDrift {
 from {
 transform: translate(-5px, 7px) scale(.75); opacity:.12 }
 to {
 transform: translate(7px,-8px) scale(1.25); opacity:.4 }
 }

@keyframes starTwinkle {
 0%,100% {
 transform: scale(.45) rotate(0deg); opacity:.16 }
 48% {
 transform: scale(1.1) rotate(18deg); opacity:.82 }
 }

@keyframes softTwinkle {
 0%,100% {
 transform: scale(.65); opacity:.16 }
 50% {
 transform: scale(1.35); opacity:.62 }
 }

@keyframes shimmerDrift {
 from {
 transform: translate(-8px,5px); filter:hue-rotate(-8deg) }
 to {
 transform: translate(8px,-7px); filter:hue-rotate(8deg) }
 }

@keyframes artFloatWide {
 from {
 transform: translateY(1.5%) scaleX(1.2) scaleY(.98); opacity:.72 }
 to {
 transform: translateY(-1.5%) scaleX(1.26) scaleY(1.02); opacity:.9 }
 }


.soul-shell::before {

  opacity: .34;
  background-image:
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.72' numOctaves='4' seed='11' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='.2'/%3E%3C/svg%3E"),
    repeating-linear-gradient(112deg, rgba(255,255,255,.028) 0 1px, transparent 1px 9px),
    repeating-radial-gradient(circle at 22% 31%, rgba(255,255,255,.08) 0 1px, transparent 1px 6px);
  background-size: 180px 180px, 17px 17px, 11px 11px;
  mix-blend-mode: soft-light;
}

.soul-shell::after {

  background: radial-gradient(ellipse at center, transparent 44%, rgba(0,0,0,.54) 100%);
}


/* V4: feathered bases, visible foreground interaction, richer human material */
.aura-stage:not(.ripple) .aura-art {

  -webkit-mask-image: radial-gradient(ellipse 64% 54% at center, #000 0 54%, rgba(0,0,0,.86) 69%, rgba(0,0,0,.32) 84%, transparent 100%);
  mask-image: radial-gradient(ellipse 64% 54% at center, #000 0 54%, rgba(0,0,0,.86) 69%, rgba(0,0,0,.32) 84%, transparent 100%);
}

.aura-stage.halo .aura-art {
 filter: blur(1.8px) saturate(.5) contrast(.9); }

.aura-stage.rays .aura-art,
.aura-stage.mist .aura-art,
.aura-stage.pulse .aura-art,
.aura-stage.orbs .aura-art {
 filter: blur(1.3px) saturate(.57) contrast(.92); }

.aura-stage.veil .aura-art,
.aura-stage.iridescent .aura-art {
 filter: blur(.7px) saturate(.55) contrast(.94); }

.aura-stage.halo .aura-texture {
 box-shadow: none; }


.silhouette {

  opacity: .88;
  mix-blend-mode: screen;
  filter: brightness(.94) saturate(1.08) contrast(.9) drop-shadow(0 0 14px color-mix(in srgb, var(--primary) 38%, transparent));
}

.aura-foreground {
 inset: -7%; overflow: visible; }

.aura-particle:nth-child(7){
left:8%;top:31%;animation-delay:-2.1s}

.aura-particle:nth-child(8){
left:91%;top:39%;animation-delay:-.7s}

.aura-particle:nth-child(9){
left:12%;top:66%;animation-delay:-3.6s}

.aura-particle:nth-child(10){
left:88%;top:72%;animation-delay:-1.5s}

.aura-particle:nth-child(11){
left:43%;top:10%;animation-delay:-2.8s}

.aura-particle:nth-child(12){
left:56%;top:91%;animation-delay:-.2s}


.aura-stage.halo .aura-particle {

  width: 18px;
  height: 18px;
  opacity: .62;
  background: radial-gradient(circle, rgba(249,255,252,.88) 0 8%, color-mix(in srgb, var(--primary) 54%, transparent) 30%, transparent 72%);
  box-shadow: none;
  filter: blur(.35px);
  animation: healingOrb 5.8s ease-in-out infinite alternate;
}

.aura-stage.halo .aura-particle:nth-child(3n) {
 width: 10px; height: 10px; opacity: .48; }

.aura-stage.halo .aura-particle:nth-child(n+10) {
 display: none; }


.aura-stage.rays .aura-particle {

  width: 13px; height: 13px; box-shadow: none; filter: blur(.25px);
  background: radial-gradient(circle, rgba(255,250,232,.9) 0 7%, rgba(224,200,145,.46) 30%, transparent 72%);
}

.aura-stage.mist .aura-particle {

  width: 14px; height: 14px; box-shadow: none; filter: blur(.35px); animation-duration: 6.2s;
  background: radial-gradient(circle, rgba(255,247,246,.86) 0 7%, rgba(222,163,179,.4) 31%, transparent 74%);
}

.aura-stage.pulse .aura-particle {

  width: 16px; height: 16px; border-radius: 50%; box-shadow: none; filter: blur(.3px);
  background: radial-gradient(circle, rgba(255,248,246,.92) 0 7%, color-mix(in srgb, var(--primary) 46%, transparent) 29%, transparent 73%);
  animation: emberRise 5.2s ease-in-out infinite alternate;
}

.aura-stage.pulse .aura-particle:nth-child(3n) {
 width: 9px; height: 9px; opacity: .46; }

.aura-stage.pulse .aura-particle:nth-child(4n) {
 width: 21px; height: 21px; opacity: .34; }

.aura-stage.veil .aura-particle {

  width: 13px; height: 13px; box-shadow: none; filter: blur(.25px);
  background: radial-gradient(circle, rgba(250,253,255,.9) 0 7%, rgba(199,216,239,.42) 29%, transparent 72%);
}

.aura-stage.iridescent .aura-particle {

  width: 12px; height: 12px; box-shadow: none; filter: blur(.25px);
  background: radial-gradient(circle, rgba(252,255,255,.9) 0 7%, color-mix(in srgb, var(--primary) 42%, transparent) 29%, transparent 72%);
}

.aura-stage.orbs .aura-particle {

  width: 14px;
  height: 14px;
  border-radius: 50%;
  opacity: .64;
  background: radial-gradient(circle, rgba(249,255,255,.9) 0 7%, color-mix(in srgb, var(--primary) 44%, transparent) 30%, transparent 73%);
  box-shadow: none;
  filter: blur(.3px);
  animation: creativeDrift 5.4s ease-in-out infinite alternate;
}

.aura-stage.orbs .aura-particle:nth-child(even) {
 background: radial-gradient(circle, rgba(253,250,255,.88) 0 7%, color-mix(in srgb, var(--secondary) 42%, transparent) 30%, transparent 73%); }

.aura-stage.orbs .aura-particle:nth-child(4n) {
 width: 21px; height: 21px; opacity: .34; filter: blur(.45px); }

.aura-stage.orbs .aura-particle::after {
 display: none; }


@keyframes healingOrb {
 from {
 transform: translate(-8px,12px) scale(.72); opacity:.18 }
 to {
 transform: translate(10px,-14px) scale(1.15); opacity:.65 }
 }

@keyframes emberRise {
 from {
 transform: translate(-5px,10px) scale(.72); opacity:.12 }
 to {
 transform: translate(6px,-16px) scale(1.14); opacity:.58 }
 }

@keyframes creativeDrift {
 from {
 transform: translate(-11px,7px) scale(.72); opacity:.18 }
 to {
 transform: translate(12px,-9px) scale(1.22); opacity:.72 }
 }


/* V5: individual particle families and stronger result differentiation */
.aura-stage.ripple .aura-particle {

  width: 5px; height: 5px;
  background: radial-gradient(circle, rgba(255,255,255,.88) 0 10%, rgba(183,169,235,.48) 34%, transparent 74%);
  box-shadow: none; filter: blur(.2px);
  animation: mysticDust 7.4s ease-in-out infinite;
}

.aura-stage.ripple .aura-particle:nth-child(3n) {
 width: 11px; height: 11px; opacity: .44; animation-duration: 9.2s; }

.aura-stage.ripple .aura-particle:nth-child(4n) {
 width: 3px; height: 3px; animation-duration: 5.8s; }


.aura-stage.halo .aura-particle {
 display: block; animation: healingOrbit 8.6s ease-in-out infinite; }

.aura-stage.halo .aura-particle:nth-child(2n) {
 width: 9px; height: 9px; animation-duration: 6.8s; }

.aura-stage.halo .aura-particle:nth-child(3n) {
 width: 22px; height: 22px; opacity: .38; animation-duration: 10.4s; }

.aura-stage.halo .aura-particle:nth-child(5n) {
 width: 5px; height: 5px; opacity: .72; animation-duration: 7.7s; }

.aura-stage.halo .aura-particle:nth-child(n+10) {
 display: block; }


.aura-stage.rays .aura-particle {
 animation: radiantLift 6.6s cubic-bezier(.35,.02,.25,1) infinite; }

.aura-stage.rays .aura-particle:nth-child(2n) {
 width: 6px; height: 6px; animation-duration: 4.9s; }

.aura-stage.rays .aura-particle:nth-child(3n) {
 width: 18px; height: 18px; opacity: .36; animation-duration: 8.1s; }

.aura-stage.rays .aura-particle:nth-child(5n) {
 width: 3px; height: 3px; opacity: .78; }


.aura-stage.veil .aura-particle {
 animation: moonDust 9.4s linear infinite; }

.aura-stage.veil .aura-particle:nth-child(2n) {
 width: 6px; height: 6px; opacity: .58; animation-duration: 7.1s; }

.aura-stage.veil .aura-particle:nth-child(3n) {
 width: 19px; height: 19px; opacity: .25; filter: blur(.55px); animation-duration: 12.6s; }

.aura-stage.veil .aura-particle:nth-child(4n) {
 width: 3px; height: 3px; opacity: .74; animation-duration: 5.7s; }


.aura-stage.iridescent .aura-particle {
 animation: pearlGlide 10.2s ease-in-out infinite; }

.aura-stage.iridescent .aura-particle:nth-child(2n) {
 width: 7px; height: 7px; animation-duration: 7.8s; }

.aura-stage.iridescent .aura-particle:nth-child(3n) {
 width: 17px; height: 17px; opacity: .28; animation-duration: 12.1s; }

.aura-stage.iridescent .aura-particle:nth-child(5n) {
 width: 3px; height: 3px; opacity: .68; }


.aura-stage.mist .aura-particle {
 animation: pollenSway 8.8s ease-in-out infinite; }

.aura-stage.mist .aura-particle:nth-child(2n) {
 width: 6px; height: 6px; animation-duration: 6.4s; }

.aura-stage.mist .aura-particle:nth-child(3n) {
 width: 19px; height: 19px; opacity: .28; animation-duration: 11.3s; }

.aura-stage.mist .aura-particle:nth-child(5n) {
 width: 4px; height: 4px; opacity: .72; }


.aura-stage.pulse .aura-art {
 transform-origin: 52% 63%; animation: vitalGroundPulse 4.6s ease-in-out infinite; }

.aura-stage.pulse .aura-particle {
 animation: vitalRise 6.9s cubic-bezier(.22,.3,.24,1) infinite; }

.aura-stage.pulse .aura-particle:nth-child(2n) {
 width: 7px; height: 7px; animation-duration: 5.3s; }

.aura-stage.pulse .aura-particle:nth-child(3n) {
 width: 18px; height: 18px; opacity: .34; animation-duration: 8.7s; }

.aura-stage.pulse .aura-particle:nth-child(4n) {
 width: 11px; height: 11px; opacity: .5; animation-duration: 7.6s; }


.aura-stage.orbs .aura-particle {
 animation: creativeWander 8.1s ease-in-out infinite; }

.aura-stage.orbs .aura-particle:nth-child(2n) {
 width: 8px; height: 8px; animation-duration: 5.9s; }

.aura-stage.orbs .aura-particle:nth-child(3n) {
 width: 20px; height: 20px; opacity: .3; animation-duration: 10.7s; }

.aura-stage.orbs .aura-particle:nth-child(5n) {
 width: 4px; height: 4px; opacity: .76; }


@keyframes mysticDust {

  0% {
 transform: translate(-4px,10px) scale(.65); opacity:.08 }

  34% {
 opacity:.54 }

  67% {
 transform: translate(7px,-5px) scale(1.08); opacity:.34 }

  100% {
 transform: translate(2px,-15px) scale(.82); opacity:.05 }

}

@keyframes healingOrbit {

  0%,100% {
 transform: translate(-8px,8px) scale(.72); opacity:.1 }

  28% {
 opacity:.48 }

  58% {
 transform: translate(12px,-4px) scale(1.08); opacity:.62 }

  82% {
 transform: translate(4px,-13px) scale(.9); opacity:.22 }

}

@keyframes radiantLift {

  0% {
 transform: translate(-3px,16px) scale(.55); opacity:0 }

  22% {
 opacity:.72 }

  58% {
 transform: translate(8px,-2px) scale(1.05); opacity:.42 }

  100% {
 transform: translate(13px,-19px) scale(.7); opacity:0 }

}

@keyframes moonDust {

  0% {
 transform: translate(-12px,5px) scale(.76); opacity:.08 }

  18% {
 opacity:.34 }

  46% {
 transform: translate(3px,-3px) scale(1); opacity:.58 }

  73% {
 opacity:.2 }

  100% {
 transform: translate(15px,-9px) scale(.86); opacity:.06 }

}

@keyframes pearlGlide {

  0%,100% {
 transform: translate(-10px,0) scale(.76); opacity:.08 }

  35% {
 transform: translate(2px,-8px) scale(1.12); opacity:.46 }

  70% {
 transform: translate(12px,3px) scale(.9); opacity:.2 }

}

@keyframes pollenSway {

  0% {
 transform: translate(-5px,12px) scale(.64); opacity:.04 }

  27% {
 transform: translate(7px,4px) scale(.92); opacity:.52 }

  64% {
 transform: translate(-8px,-6px) scale(1.08); opacity:.38 }

  100% {
 transform: translate(5px,-16px) scale(.72); opacity:.03 }

}

@keyframes vitalRise {

  0% {
 transform: translate(-7px,18px) scale(.58); opacity:0 }

  20% {
 opacity:.46 }

  48% {
 transform: translate(9px,1px) scale(1.08); opacity:.62 }

  72% {
 transform: translate(-3px,-12px) scale(.88); opacity:.28 }

  100% {
 transform: translate(8px,-25px) scale(.62); opacity:0 }

}

@keyframes creativeWander {

  0%,100% {
 transform: translate(-13px,7px) scale(.62); opacity:.05 }

  24% {
 transform: translate(5px,-5px) scale(1.14); opacity:.58 }

  51% {
 transform: translate(15px,4px) scale(.86); opacity:.24 }

  76% {
 transform: translate(-2px,-14px) scale(1.2); opacity:.7 }

}

@keyframes vitalGroundPulse {

  0%,100% {
 transform: scale(.96) translateY(1%); opacity:.68 }

  45% {
 transform: scale(1.035) translateY(-1%); opacity:.9 }

}


.aura-stage.pulse .aura-art {

  filter: blur(1.1px) saturate(.68) contrast(.96);
}


/* V6: Vital is code-native, so there is no raster edge to cut out. */
.aura-stage.pulse .aura-art {
 display: none; }

.aura-stage.pulse::before,
.aura-stage.pulse::after {

  content: "";
  position: absolute;
  pointer-events: none;
}

.aura-stage.pulse::before {

  z-index: 0;
  inset: 8% -19% 4%;
  border-radius: 46%;
  background:
    radial-gradient(ellipse 42% 28% at 35% 38%, color-mix(in srgb, var(--primary) 45%, transparent) 0%, transparent 72%),
    radial-gradient(ellipse 48% 34% at 66% 59%, color-mix(in srgb, var(--secondary) 34%, transparent) 0%, transparent 70%),
    radial-gradient(ellipse 62% 38% at 48% 52%, rgba(255,239,226,.3) 0%, color-mix(in srgb, var(--primary) 31%, transparent) 36%, transparent 76%);
  filter: blur(18px);
  animation: vitalField 5.2s ease-in-out infinite;
}

.aura-stage.pulse::after {

  z-index: 4;
  inset: 11% -22% 8%;
  background:
    radial-gradient(ellipse 46% 10% at 43% 34%, transparent 66%, rgba(255,210,191,.5) 72%, color-mix(in srgb, var(--primary) 45%, transparent) 76%, transparent 82%),
    radial-gradient(ellipse 61% 13% at 56% 53%, transparent 66%, rgba(255,225,204,.58) 72%, color-mix(in srgb, var(--primary) 47%, transparent) 76%, transparent 83%),
    radial-gradient(ellipse 48% 10% at 45% 72%, transparent 66%, rgba(255,216,188,.4) 72%, color-mix(in srgb, var(--secondary) 35%, transparent) 76%, transparent 83%);
  -webkit-mask-image: linear-gradient(102deg, transparent 2%, #000 18%, #000 43%, rgba(0,0,0,.28) 54%, #000 68%, #000 86%, transparent 98%);
  mask-image: linear-gradient(102deg, transparent 2%, #000 18%, #000 43%, rgba(0,0,0,.28) 54%, #000 68%, #000 86%, transparent 98%);
  filter: blur(.7px);
  animation: vitalWaveField 3.1s ease-in-out infinite;
}

.aura-stage.pulse .aura-core {

  z-index: 2;
  inset: 25% 9% 21%;
  border-radius: 50%;
  background:
    radial-gradient(circle at 50% 52%, rgba(255,250,242,.88) 0 5%, rgba(255,221,194,.52) 11%, color-mix(in srgb, var(--primary) 38%, transparent) 27%, transparent 64%);
  filter: blur(10px);
  animation: vitalHeartbeat 2.55s cubic-bezier(.4,0,.25,1) infinite;
}

.aura-stage.pulse .aura-secondary {

  z-index: 1;
  inset: 13% -10%;
  border-radius: 44%;
  background: radial-gradient(ellipse at 62% 58%, color-mix(in srgb, var(--secondary) 25%, transparent), transparent 56%);
  filter: blur(17px);
  animation: vitalSecondaryDrift 6.4s ease-in-out infinite alternate;
}

.aura-stage.pulse .aura-texture {

  display: none;
}

.aura-stage.pulse .aura-particle {

  background: radial-gradient(circle, rgba(255,248,237,.94) 0 7%, color-mix(in srgb, var(--primary) 48%, transparent) 28%, transparent 72%);
}

@keyframes vitalHeartbeat {

  0%,100% {
 transform: scale(.88); opacity:.48 }

  12% {
 transform: scale(1.03); opacity:.9 }

  24% {
 transform: scale(.95); opacity:.64 }

  37% {
 transform: scale(1.08); opacity:.84 }

  58% {
 transform: scale(.96); opacity:.56 }

}

@keyframes vitalField {

  0%,100% {
 transform: translate(-1.5%,1%) scale(.96); opacity:.66 }

  48% {
 transform: translate(2%,-1.5%) scale(1.045); opacity:.92 }

}

@keyframes vitalWaveField {

  0%,100% {
 transform: scale(.9,.92); opacity:.3 }

  42% {
 transform: scale(1.035,1.06); opacity:.72 }

  74% {
 transform: scale(1.1,1.12); opacity:.18 }

}

@keyframes vitalSecondaryDrift {

  from {
 transform: translate(-3%,2%) scale(.95); opacity:.42 }

  to {
 transform: translate(4%,-2%) scale(1.04); opacity:.72 }

}


/* V7: Vital uses the same layered raster system as the other seven results. */
.aura-stage.pulse {

  overflow: visible;
}

.aura-stage.pulse::before,
.aura-stage.pulse::after {

  display: none;
}

.aura-stage.pulse .aura-art {

  display: block;
  inset: 0;
  left: 0;
  width: 100%;
  height: 100%;
  opacity: .82;
  object-fit: contain;
  transform-origin: 50% 54%;
  filter: blur(.9px) saturate(.9) contrast(.96) hue-rotate(-5deg);
  -webkit-mask-image: radial-gradient(ellipse 72% 67% at 50% 52%, #000 0 52%, rgba(0,0,0,.74) 67%, rgba(0,0,0,.26) 82%, transparent 97%);
  mask-image: radial-gradient(ellipse 72% 67% at 50% 52%, #000 0 52%, rgba(0,0,0,.74) 67%, rgba(0,0,0,.26) 82%, transparent 97%);
  animation: vitalArtBreathe 4.8s ease-in-out infinite;
}

.aura-stage.pulse .aura-core {

  z-index: 2;
  inset: 31% 22% 28%;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(255,249,238,.78) 0 5%, rgba(255,217,182,.38) 12%, color-mix(in srgb, var(--primary) 24%, transparent) 32%, transparent 68%);
  filter: blur(11px);
  animation: vitalHeartbeat 2.55s cubic-bezier(.4,0,.25,1) infinite;
}

.aura-stage.pulse .aura-secondary {

  z-index: 1;
  inset: 19% 2% 14%;
  border-radius: 46%;
  background: radial-gradient(ellipse at 59% 57%, color-mix(in srgb, var(--secondary) 13%, transparent), transparent 60%);
  filter: blur(18px);
  animation: vitalSecondaryDrift 6.4s ease-in-out infinite alternate;
}

.aura-stage.pulse .aura-texture {

  display: block;
  z-index: 4;
  inset: 18% 7% 15%;
  border: 0;
  background:
    radial-gradient(ellipse 48% 12% at 47% 39%, transparent 68%, rgba(255,218,194,.28) 73%, color-mix(in srgb, var(--primary) 22%, transparent) 77%, transparent 83%),
    radial-gradient(ellipse 57% 13% at 53% 66%, transparent 68%, rgba(255,224,198,.3) 73%, color-mix(in srgb, var(--secondary) 20%, transparent) 77%, transparent 84%);
  box-shadow: none;
  filter: blur(.9px);
  animation: pulseCore 3.4s ease-in-out infinite;
}

@keyframes vitalArtBreathe {

  0%,100% {
 transform: translateY(1%) scale(.975); opacity:.58 }

  44% {
 transform: translateY(-1%) scale(1.025); opacity:.74 }

}


/* V8: a diffused duplicate softens Vital's raster alpha transition. */
.aura-art-soft {

  display: none;
}

.aura-stage.pulse .aura-art-soft {

  display: block;
  z-index: 0;
  inset: 0;
  left: 0;
  width: 100%;
  height: 100%;
  opacity: .62;
  object-fit: contain;
  mix-blend-mode: screen;
  filter: saturate(.76) brightness(1.1);
  -webkit-mask-image: none;
  mask-image: none;
  animation: vitalSoftBreathe 5.4s ease-in-out infinite;
}

@keyframes vitalSoftBreathe {

  0%,100% {
 transform: translateY(1%) scale(1.01); opacity:.5 }

  48% {
 transform: translateY(-1%) scale(1.045); opacity:.68 }

}


/* V9: distributed color halos bridge the remaining hard nebula contour. */
.aura-stage.pulse::before {

  display: block;
  z-index: 0;
  inset: 5% 3% 7%;
  border-radius: 46%;
  background:
    radial-gradient(ellipse 32% 23% at 22% 32%, color-mix(in srgb, var(--primary) 24%, transparent) 0%, color-mix(in srgb, var(--primary) 10%, transparent) 36%, transparent 72%),
    radial-gradient(ellipse 29% 21% at 79% 41%, color-mix(in srgb, var(--secondary) 21%, transparent) 0%, color-mix(in srgb, var(--secondary) 8%, transparent) 38%, transparent 74%),
    radial-gradient(ellipse 30% 24% at 27% 70%, color-mix(in srgb, var(--primary) 19%, transparent) 0%, color-mix(in srgb, var(--primary) 7%, transparent) 40%, transparent 76%),
    radial-gradient(ellipse 27% 20% at 74% 76%, color-mix(in srgb, var(--secondary) 17%, transparent) 0%, color-mix(in srgb, var(--secondary) 6%, transparent) 42%, transparent 78%),
    radial-gradient(ellipse 56% 42% at 51% 53%, color-mix(in srgb, var(--primary) 10%, transparent) 0%, transparent 72%);
  filter: blur(13px);
  opacity: .82;
  animation: vitalAmbientHalos 7.2s ease-in-out infinite alternate;
}

@keyframes vitalAmbientHalos {

  from {
 transform: translate(-1.5%,1.2%) scale(.97); opacity:.62 }

  to {
 transform: translate(1.8%,-1.4%) scale(1.045); opacity:.88 }

}


/* Subtle aurora tint for the intro title only. */
.intro-title {

  color: #e5e1e8;
  background: linear-gradient(105deg, #ebe7ec 0%, #cedbe7 30%, #d8cde5 61%, #e6d1d5 100%);
  background-clip: text;
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  text-shadow: 0 0 28px rgba(190,181,216,.12);
}


/* Reveal sequence: keep the final aura secret while it is being calculated. */
.loading-screen {
 gap: clamp(11px, 2.2vh, 18px); }

.loading-stage {
 opacity: 1; animation: none; }

.loading-stage .aura-art,
.loading-stage .aura-core,
.loading-stage .aura-secondary,
.loading-stage .aura-texture,
.loading-stage .aura-foreground {
 opacity: 0 !important; animation: none !important; }

.loading-stage::before,
.loading-stage::after {

  content: "";
  position: absolute;
  pointer-events: none;
}

.loading-stage::before {

  inset: 9% 20%;
  z-index: 1;
  border: 1px solid rgba(221,225,237,.18);
  border-radius: 48%;
  box-shadow: 0 0 28px rgba(183,190,216,.13), inset 0 0 24px rgba(207,212,230,.08);
  animation: loadingOutline 2.2s ease-in-out infinite;
}

.loading-stage::after {

  left: 20%;
  right: 20%;
  top: 13%;
  z-index: 4;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(231,234,245,.74), transparent);
  box-shadow: 0 0 12px rgba(215,220,240,.48);
  animation: loadingScan 2.7s ease-in-out infinite;
}

.loading-stage .silhouette {

  opacity: .32;
  filter: grayscale(1) brightness(1.35) drop-shadow(0 0 10px rgba(213,218,235,.32));
  animation: loadingFigure 2.5s ease-in-out infinite;
}

.loading-progress {

  width: min(190px, 58vw);
  display: grid;
  gap: 7px;
  color: #c9cbd6;
  font-family: "Poppins", "PingFang SC", system-ui, sans-serif;
  font-size: .7rem;
  letter-spacing: .14em;
}

.loading-progress-track {

  height: 2px;
  overflow: hidden;
  border-radius: 99px;
  background: rgba(255,255,255,.08);
}

.loading-progress-track i {

  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, rgba(153,160,190,.6), rgba(226,224,235,.9));
  box-shadow: 0 0 9px rgba(202,204,225,.34);
  transition: width .08s linear;
}

.loading-screen .loading-line {

  margin-top: 3px;
  color: #aeb1bd;
  font-size: clamp(.82rem, 3.2vw, .95rem);
  letter-spacing: .015em;
}

@keyframes loadingOutline {

  0%,100% {
 transform: scale(.94); opacity:.3 }

  50% {
 transform: scale(1.035); opacity:.72 }

}

@keyframes loadingScan {

  0% {
 transform: translateY(0); opacity:0 }

  16% {
 opacity:.8 }

  84% {
 opacity:.45 }

  100% {
 transform: translateY(54vh); opacity:0 }

}

@keyframes loadingFigure {

  0%,100% {
 opacity:.2; filter:grayscale(1) brightness(1.2) drop-shadow(0 0 7px rgba(213,218,235,.22)) }

  50% {
 opacity:.43; filter:grayscale(1) brightness(1.55) drop-shadow(0 0 15px rgba(213,218,235,.4)) }

}


/* The figure arrives first; energy and copy then build from 0 to 100. */
.result-screen > .eyebrow,
.result-screen > .result-title,
.result-screen > .color-description,
.result-screen > .result-panel,
.result-screen > .retake {
 opacity: 0; }

.result-screen > .eyebrow {
 animation: resultCopyIn .7s 2.05s ease-out forwards; }

.result-screen > .result-title {
 animation: resultCopyIn .8s 2.18s ease-out forwards; }

.result-screen > .color-description {
 animation: resultCopyIn .8s 2.32s ease-out forwards; }

.result-screen > .result-panel {
 animation: resultPanelIn .85s 2.55s ease-out forwards; }

.result-screen > .retake {
 animation: resultCopyIn .7s 2.88s ease-out forwards; }

.result-stage .silhouette {

  animation: resultFigureIn .78s .08s cubic-bezier(.2,.78,.28,1) both;
}

.result-stage .aura-art {

  animation: resultEnergyIn 1.75s .5s cubic-bezier(.2,.7,.22,1) both, artFloat 6.5s 2.25s ease-in-out infinite alternate;
}

.result-stage .aura-core {

  animation: resultEnergyIn 1.7s .58s cubic-bezier(.2,.7,.22,1) both, auraBreathe 3.4s 2.28s ease-in-out infinite;
}

.result-stage .aura-secondary {

  animation: resultEnergyIn 1.65s .7s cubic-bezier(.2,.7,.22,1) both, auraDrift 5s 2.35s ease-in-out infinite alternate;
}

.result-stage .aura-texture,
.result-stage .aura-foreground {

  animation: resultEnergyIn 1.55s .82s cubic-bezier(.2,.7,.22,1) both;
}

@keyframes resultFigureIn {

  from {
 opacity:0; transform:scale(.9); filter:brightness(1.55) saturate(.2) blur(5px) drop-shadow(0 0 24px rgba(225,228,240,.5)) }

  to {
 opacity:.96; transform:scale(1); filter:brightness(1.15) saturate(.82) blur(0) drop-shadow(0 0 16px color-mix(in srgb, var(--primary) 54%, transparent)) }

}

@keyframes resultEnergyIn {

  0% {
 opacity:0; clip-path:inset(50% 42% 50% 42% round 50%); filter:blur(18px) saturate(.4); transform:scale(.74) }

  55% {
 opacity:.5; clip-path:inset(18% 12% 18% 12% round 38%); filter:blur(8px) saturate(.7); transform:scale(.92) }

  100% {
 opacity:.86; clip-path:inset(0 round 0); filter:blur(0) saturate(.76); transform:scale(1) }

}

@keyframes resultCopyIn {

  from {
 opacity:0; transform:translateY(10px); filter:blur(5px) }

  to {
 opacity:1; transform:none; filter:blur(0) }

}

@keyframes resultPanelIn {

  from {
 opacity:0; transform:translateY(14px) scale(.98); filter:blur(5px) }

  to {
 opacity:1; transform:none; filter:blur(0) }

}


@media (prefers-reduced-motion: reduce) {

  .loading-stage::before,
  .loading-stage::after,
  .loading-stage .silhouette,
  .result-screen > *,
  .result-stage * {
 animation-duration: .01ms !important; animation-delay: 0s !important; }

}


/* Final reveal override: animate opacity only on the existing raster result. */
.loading-stage,
.result-stage {

  opacity: 0;
  animation: pureOpacityReveal 3s ease-in-out forwards !important;
}

.loading-stage::before,
.loading-stage::after,
.result-stage::before,
.result-stage::after {

  content: none !important;
  display: none !important;
}

.loading-stage .aura-core,
.loading-stage .aura-secondary,
.loading-stage .aura-texture,
.loading-stage .aura-foreground,
.result-stage .aura-core,
.result-stage .aura-secondary,
.result-stage .aura-texture,
.result-stage .aura-foreground,
.loading-stage .aura-art-soft,
.result-stage .aura-art-soft {

  display: none !important;
}

.loading-stage .aura-art:not(.aura-art-soft),
.result-stage .aura-art:not(.aura-art-soft) {

  display: block !important;
  opacity: .82 !important;
  clip-path: none !important;
  -webkit-mask-image: none !important;
  mask-image: none !important;
  animation: artFloat 6.5s ease-in-out infinite alternate !important;
}

.loading-stage .silhouette,
.result-stage .silhouette {

  opacity: .96 !important;
  animation: none !important;
}

@keyframes pureOpacityReveal {

  from {
 opacity: 0; }

  to {
 opacity: 1; }

}


/* Loading is neutral; the complete preview-matched aura appears only on the result screen. */
.loading-stage {

  opacity: 1;
  animation: none !important;
}

.loading-stage::before,
.loading-stage::after {
 content: none !important; display: none !important; }

.loading-stage .aura-art,
.loading-stage .aura-art-soft,
.loading-stage .aura-core,
.loading-stage .aura-secondary,
.loading-stage .aura-texture {
 display: none !important; }

.loading-stage .aura-foreground {

  display: block !important;
  opacity: 1 !important;
  animation: none !important;
}

.loading-stage .silhouette {

  opacity: .48 !important;
  filter: grayscale(1) brightness(1.35) drop-shadow(0 0 12px rgba(216,221,237,.28)) !important;
  animation: loadingHumanBreathe 3.1s ease-in-out infinite !important;
}

.loading-stage .aura-particle {

  display: block !important;
  width: 5px !important;
  height: 5px !important;
  border-radius: 50% !important;
  opacity: .42 !important;
  background: radial-gradient(circle, rgba(244,246,255,.92) 0 10%, rgba(190,198,224,.34) 35%, transparent 74%) !important;
  box-shadow: none !important;
  filter: blur(.25px) !important;
  animation: loadingDust 5.8s ease-in-out infinite !important;
}

.loading-stage .aura-particle:nth-child(3n) {
 width: 9px !important; height: 9px !important; opacity: .23 !important; animation-duration: 7.4s !important; }

.loading-stage .aura-particle:nth-child(4n) {
 width: 3px !important; height: 3px !important; opacity: .55 !important; animation-duration: 4.7s !important; }

.loading-stage .aura-particle::after {
 display: none !important; }

@keyframes loadingHumanBreathe {
 0%,100%{
opacity:.34;transform:scale(.985)}
 50%{
opacity:.56;transform:scale(1.015)}
 }

@keyframes loadingDust {
 0%,100%{
transform:translate(-4px,8px) scale(.7);opacity:.08}
 45%{
transform:translate(5px,-5px) scale(1.08);opacity:.5}
 75%{
transform:translate(-2px,-12px) scale(.88);opacity:.22}
 }


.result-stage {

  opacity: 0;
  animation: pureOpacityReveal 2.35s ease-out forwards !important;
}

.result-stage::before {
 content: "" !important; }

.result-stage::after {
 content: "" !important; }

.result-stage:not(.pulse)::before,
.result-stage:not(.pulse)::after {
 display: none !important; }

.result-stage.pulse::before {
 display: block !important; }

.result-stage.pulse::after {
 display: none !important; }

.result-stage .aura-art:not(.aura-art-soft),
.result-stage .aura-core,
.result-stage .aura-secondary,
.result-stage .aura-texture,
.result-stage .aura-foreground {
 display: block !important; }

.result-stage .aura-art-soft {
 display: none !important; }

.result-stage.pulse .aura-art-soft {
 display: block !important; }

.result-stage .aura-foreground {
 opacity: 1 !important; animation: none !important; }

.result-stage .silhouette {
 opacity: .88 !important; animation: none !important; }

.result-stage:not(.ripple):not(.pulse) .aura-art:not(.aura-art-soft) {

  -webkit-mask-image: radial-gradient(ellipse 64% 54% at center, #000 0 54%, rgba(0,0,0,.86) 69%, rgba(0,0,0,.32) 84%, transparent 100%) !important;
  mask-image: radial-gradient(ellipse 64% 54% at center, #000 0 54%, rgba(0,0,0,.86) 69%, rgba(0,0,0,.32) 84%, transparent 100%) !important;
}

.result-stage.pulse .aura-art:not(.aura-art-soft) {

  -webkit-mask-image: radial-gradient(ellipse 72% 67% at 50% 52%, #000 0 52%, rgba(0,0,0,.74) 67%, rgba(0,0,0,.26) 82%, transparent 97%) !important;
  mask-image: radial-gradient(ellipse 72% 67% at 50% 52%, #000 0 52%, rgba(0,0,0,.74) 67%, rgba(0,0,0,.26) 82%, transparent 97%) !important;
}

.result-stage.ripple .aura-art,
.result-stage.halo .aura-art,
.result-stage.veil .aura-art {
 animation: artFloat 6.5s ease-in-out infinite alternate !important; }

.result-stage.rays .aura-art,
.result-stage.iridescent .aura-art,
.result-stage.mist .aura-art,
.result-stage.orbs .aura-art {
 animation: artFloatWide 6.8s ease-in-out infinite alternate !important; }

.result-stage.pulse .aura-art:not(.aura-art-soft) {
 animation: vitalArtBreathe 4.8s ease-in-out infinite !important; }

.result-stage.pulse .aura-art-soft {
 animation: vitalSoftBreathe 5.4s ease-in-out infinite !important; }

.result-stage .aura-core {
 animation: auraBreathe 3.4s ease-in-out infinite !important; }

.result-stage .aura-secondary {
 animation: auraDrift 5s ease-in-out infinite alternate !important; }

.result-stage.ripple .aura-texture {
 animation: ripple 5.2s ease-out infinite !important; }

.result-stage.halo .aura-texture {
 animation: auraBreathe 5.6s ease-in-out infinite !important; }

.result-stage.rays .aura-texture {
 animation: auraBreathe 5s ease-in-out infinite !important; }

.result-stage.veil .aura-texture {
 animation: veil 7s ease-in-out infinite alternate !important; }

.result-stage.iridescent .aura-texture {
 animation: auraBreathe 6.2s ease-in-out infinite !important; }

.result-stage.mist .aura-texture {
 animation: auraDrift 7.2s ease-in-out infinite alternate !important; }

.result-stage.pulse .aura-core {
 animation: vitalHeartbeat 2.55s cubic-bezier(.4,0,.25,1) infinite !important; }

.result-stage.pulse .aura-secondary {
 animation: vitalSecondaryDrift 6.4s ease-in-out infinite alternate !important; }

.result-stage.pulse .aura-texture {
 animation: pulseCore 3.4s ease-in-out infinite !important; }

.result-stage.orbs .aura-texture {
 animation: auraDrift 6.8s ease-in-out infinite alternate !important; }

.result-screen > .eyebrow {
 animation-delay: .18s; }

.result-screen > .result-title {
 animation-delay: .28s; }

.result-screen > .color-description {
 animation-delay: .4s; }

.result-screen > .result-panel {
 animation-delay: .66s; }

.result-screen > .retake {
 animation-delay: .9s; }


/* Never expose the matched raster artwork during loading. */
.loading-stage .aura-art:not(.aura-art-soft) {

  display: none !important;
}


/* Round 4: readable complete result, retaining original art and reveal timing. */
.soul-screen.result-screen {

  padding: max(30px, env(safe-area-inset-top)) 24px max(50px, env(safe-area-inset-bottom));
  grid-template-rows: auto auto auto minmax(64px, 1fr) auto auto;
  gap: 5px; overflow-x: hidden; overflow-y: auto; align-content: start;
}

.result-screen > .eyebrow {
 font-size: 12px; line-height: 1.35; letter-spacing: .12em; }

.result-screen > .result-title {
 font-size: 36px; line-height: 1.08; }

.result-screen > .color-description {
 margin: 0; font-size: clamp(13px, 3.6vw, 14px); line-height: 1.3; color: #c9ccd6; hyphens: none; overflow-wrap: normal; }

.result-screen > .result-stage {
 width: min(52vw, 200px); height: 100%; min-height: 64px; max-height: 190px; }

.result-screen > .result-panel {
 padding: 12px 14px; border-radius: 22px; }

.result-screen .archetype {
 font-size: 21px; line-height: 1.15; hyphens: none; overflow-wrap: normal; text-wrap: balance; }

.result-screen .traits {
 gap: 5px; margin: 8px 0; }

.result-screen .trait {
 padding: 3px 8px; font-size: 13px; line-height: 1.3; }

.result-screen .result-copy {
 font-size: 16px; line-height: 1.32; color: #dedad3; }

.result-screen > .retake {
 margin-top: 6px; min-height: 44px; padding: 10px 26px; font-size: 18px; line-height: 1.2; }


/* standby.css */
/* Local V5 standby revision. Quiz, loading and result styling stay byte-identical. */
#soul-standby {

  position:fixed;inset:0;z-index:10;overflow:hidden;
  display:grid;grid-template-rows:auto minmax(90px,1fr) auto auto;
  align-items:center;justify-items:center;gap:14px;
  padding:calc(40px + env(safe-area-inset-top)) calc(30px + env(safe-area-inset-right)) calc(50px + env(safe-area-inset-bottom)) calc(30px + env(safe-area-inset-left));
  background:radial-gradient(ellipse at 48% 42%,#1c1d29 0%,#111217 44%,#0b0d11 82%);
  color:#e5e1e8;text-align:center;
}

#soul-standby[hidden],#soul-start[hidden]{
display:none!important}

#standby-title{

  position:relative;z-index:2;margin:0;max-width:100%;
  font:600 24px/1.2 Georgia,'Times New Roman','Songti SC',serif;
  letter-spacing:.025em;overflow-wrap:anywhere;
  background:linear-gradient(105deg,#e8e5ec,#cbdfe7 35%,#dbcae8 68%,#e7ced6);
  color:#e5e1e8;background-clip:text;-webkit-background-clip:text;-webkit-text-fill-color:transparent;
}

.standby-art{
position:relative;width:min(100%,270px);height:100%;max-height:340px;min-height:0;isolation:isolate;pointer-events:none}

.standby-halo{
position:absolute;inset:14% 6%;border-radius:50%;filter:blur(18px);opacity:.45;will-change:transform,opacity}

.halo-cyan{
background:radial-gradient(ellipse,#7bb8c8 0%,#497d9677 35%,transparent 70%);animation:standbyCyan 9s ease-in-out infinite}

.halo-violet{
background:radial-gradient(ellipse,#b89cd3 0%,#836caa66 37%,transparent 72%);animation:standbyViolet 9s ease-in-out infinite}

.halo-rose{
background:radial-gradient(ellipse,#d2a8bc 0%,#a36b8c66 32%,transparent 68%);animation:standbyRose 9s ease-in-out infinite}

#standby-figure{
position:absolute;inset:8% 20%;width:60%;height:84%;object-fit:contain;mix-blend-mode:screen;opacity:.78;filter:brightness(1.04) saturate(.4) drop-shadow(0 0 13px #d7dce940);animation:standbyBreathe 5.5s ease-in-out infinite}

.standby-dust{
position:absolute;width:3px;height:3px;border-radius:50%;background:#e8e7f3;box-shadow:0 0 8px #d7dcea80;animation:standbyDust 6.5s ease-in-out infinite}

.dust-one{
left:19%;top:29%;animation-delay:-1s}
.dust-two{
right:21%;top:53%;animation-delay:-3s}
.dust-three{
left:30%;top:78%;animation-delay:-4.8s}

.standby-copy{
position:relative;z-index:2;max-width:100%}

.standby-copy p{
margin:0;font:400 18px/1.35 Georgia,'Times New Roman','Songti SC',serif;overflow-wrap:anywhere}

#soul-start{
position:relative;z-index:2;min-height:44px;min-width:190px;font-size:16px}

html[data-soul-hosted="true"] #soul-standby{
grid-template-rows:auto minmax(90px,1fr) auto;padding-bottom:calc(140px + env(safe-area-inset-bottom))}

html[data-soul-visible="false"] #soul-standby *,html[data-soul-started="true"] #soul-standby *{
animation-play-state:paused!important}

@keyframes standbyBreathe{
0%,100%{
transform:translateY(3px) scale(.985);opacity:.66}
50%{
transform:translateY(-3px) scale(1.015);opacity:.86}
}

@keyframes standbyCyan{
0%,100%{
transform:translate(-10%,3%) scale(.94);opacity:.6}
50%{
transform:translate(9%,-4%) scale(1.06);opacity:.16}
}

@keyframes standbyViolet{
0%,100%{
transform:translate(7%,-3%) scale(1.02);opacity:.22}
45%{
transform:translate(-8%,5%) scale(.94);opacity:.64}
}

@keyframes standbyRose{
0%,100%{
transform:translate(3%,8%) scale(.9);opacity:.1}
70%{
transform:translate(-5%,-4%) scale(1.03);opacity:.4}
}

@keyframes standbyDust{
0%,100%{
transform:translateY(6px);opacity:.12}
50%{
transform:translateY(-7px);opacity:.65}
}

@media(max-height:540px){
#soul-standby{
gap:10px}
}

@media(prefers-reduced-motion:reduce){
#soul-standby *{
animation:none!important}
}


/* A quiet sound control; no new bottom standby UI. */
#soul-audio-toggle{
position:fixed;z-index:20;top:calc(40px + env(safe-area-inset-top));right:calc(30px + env(safe-area-inset-right));width:44px;height:44px;padding:13px;border:0;border-radius:50%;background:transparent;color:#c4c5d4;cursor:pointer;touch-action:manipulation;opacity:.65}

#soul-audio-toggle:hover,#soul-audio-toggle:focus-visible{
opacity:1;background:#ffffff0c;outline:1px solid #ffffff30}

#soul-audio-toggle .sound-on{
display:none}

#soul-audio-toggle[data-state="enabled"] .sound-on{
display:block}

#soul-audio-toggle[data-state="enabled"] .sound-off{
display:none}

html[data-soul-phase="quiz"] #soul-audio-toggle{
top:22px;left:50%;right:auto;transform:translateX(-50%)}

@media(max-height:680px){
html[data-soul-phase="quiz"] #soul-audio-toggle{
top:10px}
}

`,Kf=`<div id="game-root"></div>
  <button id="soul-audio-toggle" type="button" aria-label="Enable sound" aria-pressed="false" title="Sound">
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z"/><path class="sound-on" d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/><path class="sound-off" d="m16 9 5 6m0-6-5 6"/></svg>
  </button>
  <section id="soul-standby" aria-label="Soul Color standby">
    <h1 id="standby-title">Soul Color</h1>
    <div class="standby-art" aria-hidden="true">
      <div class="standby-halo halo-cyan"></div><div class="standby-halo halo-violet"></div><div class="standby-halo halo-rose"></div>
      <img id="standby-figure" src="./assets/img_silhouette_flow-v3.png" alt="" />
      <span class="standby-dust dust-one"></span><span class="standby-dust dust-two"></span><span class="standby-dust dust-three"></span>
    </div>
    <div class="standby-copy"><p>What color is your soul?</p></div>
    <button id="soul-start" type="button" class="primary-button">Tap to Play</button>
  </section>`,fd={"Soul Color":"GAME_TITLE"};function Xf(e,t){let n=r=>t[fd[r]]??r;for(let r of e.querySelectorAll("*")){for(let a of["aria-label","alt","title","placeholder"])r.hasAttribute(a)&&r.setAttribute(a,n(r.getAttribute(a)));for(let a of r.childNodes)a.nodeType===Node.TEXT_NODE&&fd[a.data.trim()]&&(a.data=n(a.data.trim()))}}async function Zf(e,t){let n=Object.fromEntries((t.texts||[]).map(a=>[a.id,a.value]));for(let[a,i]of Object.entries({lang:"en"}))document.documentElement.setAttribute(a,i);for(let[a,i]of Object.entries({}))document.body.setAttribute(a,i);document.title=n.GAME_TITLE||"Soul Color",e.setAttribute("aria-label",document.title);let r=document.createElement("style");r.textContent=Gf,e.appendChild(r),Qf(e,Kf),Xf(e,n),function(){let i={};(function(o,l){o.createSoulBgm=l})(typeof window=="object"?window:globalThis,function(o){"use strict";let l=o.document.documentElement,s={play:.1,waiting:.02,result:.03},c=null,m=null,f=null,h=null,y=!1,k=!1,w=!1,b=!1,d=!1,u=null,p=0,g=0;function v(D){l.dataset.soulBgm=D}function x(D,O,A,q,we){let zn=Math.max(1,Math.ceil(we*60));for(let Ot=1;Ot<=zn;Ot++){let dt=Ot/zn,pt=dt*dt*(3-2*dt),Ka=Ot===zn?A:O>0&&A>0?Math.exp(Math.log(O)+(Math.log(A)-Math.log(O))*pt):O+(A-O)*pt;D.linearRampToValueAtTime(Ka,q+we*dt)}}function E(D,O=0){if(!f)return;let A=f.gain,q=h.currentTime,we=A.value;A.cancelAndHoldAtTime?A.cancelAndHoldAtTime(q):A.cancelScheduledValues(q),A.setValueAtTime(we,q),O?x(A,we,D,q,O):A.setValueAtTime(D,q),l.dataset.soulBgmTarget=String(D)}function C(){w=!1,p++,u=null,g=0,E(0),c&&c.pause(),v(y?"unavailable":"paused")}function P(){y=!0,C()}function _(D,O){if(c)return!0;try{return h=D,c=new o.Audio,c.preload="none",c.loop=!0,c.src="./assets/audio/weightless-silence.m4a",c.addEventListener("error",P),m=h.createMediaElementSource(c),f=h.createGain(),f.gain.value=0,m.connect(f),f.connect(O||h.destination),!0}catch{return P(),!1}}function L(D,O,A,q){if(b=!!A,k||y||!O||(D==null?void 0:D.state)!=="running"){C();return}if(w=!0,!_(D,q)||!c.paused||u!==null)return;let we=++p;u=we,v("loading");try{Promise.resolve(c.play()).then(()=>{if(we===p){if(u=null,!w||k){c.pause();return}(!b||h.currentTime>=g)&&E(b?s.result:d?s.waiting:s.play,2.4),v("playing")}},()=>{we===p&&(u=null,E(0),c.pause(),v("blocked"))})}catch{u=null,E(0),c.pause(),v("blocked")}}function Z(){d||b||k||(d=!0,l.dataset.soulBgmPhase="waiting",f&&w&&!y&&E(s.waiting,3.8))}function se(){if(b=!0,l.dataset.soulBgmPhase="result",!f||!w||y||k)return;let D=h.currentTime;g=D+4.6,E(s.waiting,.6),f.gain.setValueAtTime(s.waiting,D+2.8),x(f.gain,s.waiting,s.result,D+2.8,1.8),l.dataset.soulBgmTarget=String(s.result)}function j(){if(C(),b=!1,d=!1,l.dataset.soulBgmPhase="quiz",c)try{c.currentTime=0}catch{}}return v("idle"),Object.freeze({sync:L,pause:C,waitForReveal:Z,reveal:se,reset:j,destroy(){k=!0,C(),c&&(c.removeEventListener("error",P),c.removeAttribute("src"),c.load());try{m==null||m.disconnect(),f==null||f.disconnect()}catch{}v("destroyed")}})})}(),function(){let i={};(function(o,l){o.createSoulStandbyBgm=l})(typeof window=="object"?window:globalThis,function(o){"use strict";let l=o.document.documentElement,s=.06,c=null,m=null,f=null,h=null,y=null,k=null,w=!1,b=!1,d=!1,u=_=>{l.dataset.soulStandbyMusic=_,l.dataset.soulStandbyVoices=h?"1":"0"};function p(_,L=0){if(!m)return;let Z=m.gain,se=c.currentTime,j=Z.value;if(Z.cancelAndHoldAtTime?Z.cancelAndHoldAtTime(se):Z.cancelScheduledValues(se),Z.setValueAtTime(j,se),!L){Z.setValueAtTime(_,se);return}let D=Math.ceil(L*60);for(let O=1;O<=D;O++){let A=O/D,q=A*A*(3-2*A);Z.linearRampToValueAtTime(j+(_-j)*q,se+L*A)}}function g(){k!==null&&(o.clearTimeout(k),k=null)}function v(){if(g(),p(0),h){let _=h;h=null;try{_.stop(),_.disconnect()}catch{}}u(b?"unavailable":"paused")}function x(_=0){if(w=!1,!h||!_){v();return}k===null&&(p(0,_),u("fading"),k=o.setTimeout(v,_*1e3+40))}function E(){if(!(!w||d||b||!f||c.state!=="running")){if(h){k!==null&&(g(),p(s,3.2),u("playing"));return}h=c.createBufferSource(),h.buffer=f,h.loop=!0,h.connect(m),h.start(),p(s,3.2),u("playing")}}function C(_){let L=Math.round(_.sampleRate*.05),Z=_.length-L,se=c.createBuffer(_.numberOfChannels,Z,_.sampleRate);for(let j=0;j<_.numberOfChannels;j++){let D=_.getChannelData(j),O=se.getChannelData(j);O.set(D.subarray(L));for(let A=0;A<L;A++){let q=.5-.5*Math.cos(Math.PI*A/L);O[Z-L+A]=D[_.length-L+A]*(1-q)+D[A]*q}}return se}function P(_,L,Z,se=0){if(d||b||!L||(_==null?void 0:_.state)!=="running"){x(se);return}if(w=!0,m||(c=_,m=c.createGain(),m.gain.value=0,m.connect(Z||_.destination)),f){E();return}y||(u("loading"),y=o.fetch("./assets/audio/weightless-standby.m4a").then(j=>{if(!j.ok)throw Error("Standby audio unavailable");return j.arrayBuffer()}).then(j=>c.decodeAudioData(j)).then(j=>{d||(f=C(j),E())}).catch(()=>{b=!0,v()}).finally(()=>{y=null}))}return u("paused"),Object.freeze({sync:P,pause:x,destroy(){d=!0,w=!1,v();try{m==null||m.disconnect()}catch{}f=null,u("destroyed")}})})}(),function(){let i={};(function(o,l){o.SoulColorAudio=l(o)})(typeof window=="object"?window:globalThis,function(o){"use strict";var bl;let l=o.document,s=l.documentElement,c=l.querySelector("#soul-audio-toggle"),m=l.querySelector("#standby-figure"),f=new Set,h="soulColorAudioMuted",y=o.createSoulBgm(o),k=o.createSoulStandbyBgm(o),w=null,b=!1,d=!0,u=!0,p=0,g=null,v=0,x=0,E=0,C=!1,P=!1,_=!1,L=null,Z=!1;try{b=o.localStorage.getItem(h)==="1"}catch{}let se=()=>!_&&!l.hidden&&(d||u);function j(){y.sync(w,!P&&!b&&!d&&u&&!_&&!l.hidden,C,L),k.sync(w,!P&&!b&&d&&Z&&!_&&!l.hidden,L,!d&&!b&&!_&&!l.hidden&&u?2.4:0)}let D=()=>w&&w.state==="running";function O(){let N=b?"muted":D()?"enabled":"locked";s.dataset.soulAudio=N,s.dataset.soulAudioCues=String(x),s.dataset.soulRevealCues=String(E),c&&(c.setAttribute("aria-label",b?"Unmute sound":D()?"Mute sound":"Enable sound"),c.setAttribute("aria-pressed",String(b)),c.dataset.state=N)}function A(){v++;for(let N of f){try{N.osc.stop()}catch{}try{N.osc.disconnect(),N.gain.disconnect()}catch{}}f.clear(),s.dataset.soulAudioVoices="0"}function q(){if(P||b||!se())return Promise.resolve(!1);try{if(!w||w.state==="closed"){let N=o.AudioContext||o.webkitAudioContext;if(!N)return Promise.resolve(!1);w=new N,L=w.createGain(),L.gain.value=4,L.connect(w.destination),s.dataset.soulMasterGain="4",w.addEventListener("statechange",()=>{O(),j()})}return w.state==="running"?(O(),j(),Promise.resolve(!0)):Promise.resolve(w.resume()).then(()=>(O(),j(),D()),()=>(O(),!1))}catch{return O(),Promise.resolve(!1)}}function we(N,M,J,me,Ye,Cr=0,hd=L){if(!D()||b||!se()||P)return;let Ft=w.currentTime+Cr,ft=w.createOscillator(),mt=w.createGain();ft.type="sine",ft.frequency.setValueAtTime(N,Ft),mt.gain.setValueAtTime(1e-4,Ft),mt.gain.linearRampToValueAtTime(M,Ft+J),mt.gain.exponentialRampToValueAtTime(1e-4,Ft+me),mt.gain.linearRampToValueAtTime(0,Ft+Ye),ft.connect(mt),mt.connect(hd);let Pl={osc:ft,gain:mt};f.add(Pl),s.dataset.soulAudioVoices=String(f.size),ft.onended=()=>{f.delete(Pl),ft.disconnect(),mt.disconnect(),s.dataset.soulAudioVoices=String(f.size)},ft.start(Ft),ft.stop(Ft+Ye+.01)}function zn(){}function Ot(){var me;if(p=0,P||l.hidden||!d)return;let N=m==null?void 0:m.getAnimations().find(Ye=>Ye.animationName==="standbyBreathe"),M=(me=N==null?void 0:N.effect)==null?void 0:me.getComputedTiming(),J=M==null?void 0:M.progress;(N==null?void 0:N.playState)==="running"&&typeof J=="number"?(g!==null&&g<.44&&J>=.44&&void 0,g=J):g=null,p=o.requestAnimationFrame(Ot)}function dt(){!p&&!P&&!l.hidden&&d&&(p=o.requestAnimationFrame(Ot))}function pt(N){b=!!N,b&&A(),j();try{o.localStorage.setItem(h,b?"1":"0")}catch{}O()}function Ka(N="C5"){let M=++v,J=()=>{if(M===v&&se()&&!b){let me={C5:523.2511306,E5:659.2551138,G5:783.990872};we(me[N]||me.C5,.02,.01,.13,.18)}};D()?J():q().then(me=>{me&&J()})}function md(){if(P||C||d||s.dataset.soulPhase!=="result"||(C=!0,y.reveal(),!u||l.hidden||b||!D()))return;A();let N=[[261.6255653,.01,.42,2.65,3.1,0],[391.995436,.007,.5,2.8,3.25,.06],[523.2511306,.006,.34,2.55,2.9,.28],[659.2551138,.005,.3,2.2,2.55,.64],[783.990872,.004,.26,1.95,2.3,1.02],[1046.502261,.0025,.18,1.55,1.95,1.4]];for(let M of N)we(...M,w.destination);E++,O()}function Er(N){var M,J;N.isTrusted&&!b&&!((J=(M=N.target)==null?void 0:M.closest)!=null&&J.call(M,"#soul-audio-toggle"))&&q()}function Sl(){l.hidden?(A(),p&&o.cancelAnimationFrame(p),p=0,g=null):dt(),j(),O()}function El(N){N.stopPropagation(),b?(pt(!1),q()):D()?pt(!0):q()}let Qe=null;function Xa(N){var me,Ye,Cr;if(!N.isTrusted||!d||b)return;let M=(me=o.frameElement)==null?void 0:me.closest(".fyp-preview"),J=(Cr=(Ye=N.target)==null?void 0:Ye.closest)==null?void 0:Cr.call(Ye,".fyp-enter");M&&J&&M.contains(J)&&M.dataset.scene==="play"&&q()}try{let N=new URLSearchParams(o.location.search);o.parent!==o&&/^https?:$/.test(o.location.protocol)&&new URL(l.referrer).origin===o.location.origin&&N.getAll("phost").length===1&&N.get("phost")==="1"&&N.getAll("psession").length===1&&/^[a-f0-9]{32}$/.test(N.get("psession")||"")&&(Qe=(bl=o.frameElement)==null?void 0:bl.closest(".fyp-preview"),Qe==null||Qe.addEventListener("click",Xa))}catch{}function Cl(){_=!1,j(),P||Qe==null||Qe.addEventListener("click",Xa)}function Za(){_=!0,A(),y.pause(),k.pause(),Qe==null||Qe.removeEventListener("click",Xa)}function _l(N){let M=N.data,J=new URLSearchParams(o.location.search),me=J.get("psession");try{if(!/^https?:$/.test(o.location.protocol)||new URL(l.referrer).origin!==o.location.origin)return}catch{return}o.parent===o||N.source!==o.parent||N.origin!==o.location.origin||J.getAll("phost").length!==1||J.get("phost")!=="1"||J.getAll("psession").length!==1||!/^[a-f0-9]{32}$/.test(me||"")||!M||M.channel!=="soul-audio"||M.version!==1||M.session!==me||(M.type==="enable"&&(pt(!1),q()),M.type==="mute"&&pt(!0))}return l.addEventListener("pointerdown",Er,{passive:!0}),l.addEventListener("keydown",Er),l.addEventListener("visibilitychange",Sl),o.addEventListener("pagehide",Za),o.addEventListener("pageshow",Cl),o.addEventListener("message",_l),c==null||c.addEventListener("click",El),O(),dt(),Object.freeze({unlock:q,tap:Ka,reveal:md,setMuted:pt,setPreviewStandby(N){Z=!!N,j()},waiting(){!P&&!d&&!C&&s.dataset.soulPhase==="loading"&&y.waitForReveal()},setStandby(N){d=!!N,d||(C=!1),y.reset(),A(),j(),g=null,p&&o.cancelAnimationFrame(p),p=0,dt(),O()},setActive(N){u=!!N,!u&&!d&&A(),j(),O()},destroy(){P=!0,Za(),y.destroy(),k.destroy(),p&&o.cancelAnimationFrame(p),p=0,l.removeEventListener("pointerdown",Er),l.removeEventListener("keydown",Er),l.removeEventListener("visibilitychange",Sl),o.removeEventListener("pagehide",Za),o.removeEventListener("pageshow",Cl),o.removeEventListener("message",_l),c==null||c.removeEventListener("click",El),L==null||L.disconnect(),w&&w.close().catch(()=>{})}})})}(),function(){let i={};(function(o,l){o.createSoulHost=l})(typeof window=="object"?window:globalThis,function(o,l){"use strict";let s=!1,c="",m=!1,f=!1,h=null;try{let b=new URLSearchParams(o.location.search);c=b.get("psession")||"",s=o.parent!==o&&/^https?:$/.test(o.location.protocol)&&b.getAll("phost").length===1&&b.get("phost")==="1"&&b.getAll("psession").length===1&&/^[a-f0-9]{32}$/.test(c)&&new URL(o.document.referrer).origin===o.location.origin}catch{}function y(b){s&&o.parent.postMessage({channel:"playable-host",version:1,type:b,session:c,capabilities:["activity-v1"]},o.location.origin)}function k(){!m||!h||(f||(f=!0,h()),y("started"))}function w(b){let d=b.data;b.source!==o.parent||b.origin!==o.location.origin||!d||Array.isArray(d)||d.channel!=="playable-host"||d.version!==1||d.session!==c||(d.type==="init"?h&&y("ready"):d.type==="start"&&["tap-to-play","original-view"].includes(d.reason)?(m=!0,k()):d.type==="activity"&&typeof d.active=="boolean"&&l(d.active))}return s&&o.addEventListener("message",w),Object.freeze({hosted:s,ready(b){h||(h=b,y("ready"),k())},request(){s||(m=!0,k())},destroy(){o.removeEventListener("message",w),h=null}})})}(),function(){(()=>{"use strict";let i=document.documentElement,o=document.querySelector("#soul-standby"),l=document.querySelector("#soul-start"),s=document.querySelector("#standby-figure"),c=window.createSoulHost(window,m=>{i.dataset.soulActive=String(m),window.SoulColorAudio.setActive(m)});i.dataset.soulHosted=String(c.hosted),l.hidden=c.hosted,l.disabled=c.hosted,l.inert=c.hosted,l.addEventListener("click",()=>{l.textContent="Loading\u2026",l.disabled=!0,c.request()}),document.addEventListener("visibilitychange",()=>{i.dataset.soulVisible=String(!document.hidden)}),window.SoulColorStandby=Object.freeze({hosted:c.hosted,configure(m){document.querySelector("#standby-title").textContent=m.TITLE||"Soul Color",m.IMG_SILHOUETTE&&(s.src=m.IMG_SILHOUETTE)},assetsReady(){return Promise.allSettled([s.decode(),document.fonts.ready])},ready(m){i.dataset.soulReady="true",c.ready(m)},hide(){o.hidden=!0,i.dataset.soulStarted="true",window.SoulColorAudio.setStandby(!1)}})})()}(),function(){(()=>{"use strict";var w,b,d,u;let i=document.documentElement,o=window.SoulColorAudio,l=null,s=null,c=window,m=!0;try{if(i.dataset.soulHosted==="true"){if(c=window.parent,l=(w=window.frameElement)==null?void 0:w.closest(".fyp-preview"),!l||new URL(document.referrer).origin!==location.origin||(s=(b=c.PlayablePreviewAudio)==null?void 0:b.attach(window.frameElement,l),!(s!=null&&s.setStandbyActive)))return}else if(window.parent!==window)return}catch{return}function f(){let p=i.dataset.soulStarted!=="true",g=!l||l.dataset.mode==="fyp"&&l.dataset.scene==="feed",v=p&&g&&m&&!document.hidden&&!c.document.hidden;return s==null||s.setStandbyActive(v),o.setPreviewStandby(v),v}function h(p){var g,v;!p.isTrusted||(v=(g=p.target)==null?void 0:g.closest)!=null&&v.call(g,".fyp-enter,#soul-start")||f()&&o.unlock()}let y=l||document;y.addEventListener("pointerdown",h,{passive:!0}),y.addEventListener("keydown",h);let k=new MutationObserver(f);k.observe(i,{attributes:!0,attributeFilter:["data-soul-started"]}),l&&(k.observe(l,{attributes:!0,attributeFilter:["data-mode","data-scene"]}),new IntersectionObserver(g=>{m=g[0].isIntersecting&&g[0].intersectionRatio>=.25,f()},{threshold:[0,.25]}).observe(l)),document.addEventListener("visibilitychange",f),c.document.addEventListener("visibilitychange",f),window.addEventListener("pagehide",()=>{s==null||s.setStandbyActive(!1),o.setPreviewStandby(!1)}),window.addEventListener("pageshow",f),f()&&((d=navigator.userActivation)!=null&&d.hasBeenActive||(u=c.navigator.userActivation)!=null&&u.hasBeenActive)&&o.unlock()})()}(),function(){(function(){"use strict";let i=["S","D","P","R","E"],o=["SD","SP","SR","SE","DP","DR","DE","PR","PE","RE"],l=(d,u,p,g,v)=>{let[x,E]=u.split("");return{id:d,pair:u,tag:p,text:g,options:v.map(([C,P,_],L)=>({id:`${d}-${L+1}`,label:C,effect:{[x]:P,[E]:_}}))}},s=[l("SD1","SD","gathering","When you enter a crowded room, you usually\u2026",[["Join the liveliest group and follow the mood",2,1],["Start with one familiar face",0,1],["Observe before deciding where to go",-1,-2],["Find a quiet edge and weigh the options",-2,-1]]),l("SD2","SD","choice","A group cannot agree on what to do. What do you do?",[["Lay out the practical pros and cons",1,-2],["Ask what would feel best for everyone",1,2],["Listen first, then offer a measured view",-1,-1],["Support the choice that keeps harmony",0,2]]),l("SD3","SD","invitation","A last-minute invitation arrives. Your first thought is\u2026",[["Who will be there? I might go",2,0],["Does it fit what I already planned?",-1,-2],["It sounds fun if the mood feels right",1,2],["I would rather decide quietly for myself",-2,0]]),l("SD4","SD","discussion","During a lively discussion, you tend to\u2026",[["Test the idea with clear examples",1,-2],["Notice how each person feels about it",1,2],["Think it through before speaking",-2,-1],["Help the group find a human middle ground",0,2]]),l("SD5","SD","purchase","Friends are choosing something to share. What do you do?",[["Compare the options and recommend one",1,-2],["Go with the option everyone seems happiest about",1,2],["Let others choose unless asked",-2,0],["Quietly check whether the choice feels right",-1,1]]),l("SD6","SD","conflict","Two people you know see things differently. What do you do?",[["Help separate facts from assumptions",0,-2],["Encourage each person to say how it felt",1,2],["Reflect privately before getting involved",-2,-1],["Stay close and soften the atmosphere",1,1]]),l("SP1","SP","place","In a new place, what catches you first?",[["People and the flow between them",2,1],["Useful landmarks and clear details",0,-2],["The mood the place seems to carry",-1,2],["A small corner I can study quietly",-2,-1]]),l("SP2","SP","story","Someone tells you an unusual story. What do you do?",[["Ask what exactly happened",0,-2],["Imagine what it might mean",-1,2],["Share the possibilities out loud",2,2],["Listen closely without interrupting",-2,0]]),l("SP3","SP","image","Looking at an abstract image, you notice\u2026",[["The shapes and colors themselves",-1,-2],["A hidden scene or feeling",-1,2],["What others are seeing in it",2,1],["One precise detail that anchors it",-2,-1]]),l("SP4","SP","directions","When finding your way somewhere new, you prefer\u2026",[["Following visible signs step by step",0,-2],["Trusting the overall sense of direction",-1,2],["Asking someone nearby",2,-1],["Pausing to form a mental picture",-2,1]]),l("SP5","SP","conversation","A conversation becomes vague. What do you do?",[["Ask for a concrete example",1,-2],["Follow the idea to see where it leads",1,2],["Listen for what is not being said",-2,2],["Stay quiet until the point is clearer",-1,-1]]),l("SP6","SP","memory","When remembering a day, you recall\u2026",[["Specific moments and visible details",-1,-2],["The atmosphere more than the sequence",-1,2],["Who you connected with",2,0],["A private impression that stayed with you",-2,1]]),l("SR1","SR","weekend","Your ideal free day feels\u2026",[["Planned, social, and full",2,-2],["Open-ended with room for surprises",1,2],["Quiet with a simple loose plan",-2,-1],["Completely unplanned and private",-1,2]]),l("SR2","SR","outing","Before a casual outing, you usually\u2026",[["Set the time and route clearly",1,-2],["Pick a direction and improvise",1,2],["Let someone else coordinate",-1,0],["Keep a private plan in mind",-2,-1]]),l("SR3","SR","delay","A wait suddenly becomes much longer. What do you do?",[["Chat with someone nearby",2,1],["Reorganize what comes next",0,-2],["Wander and see what appears",0,2],["Settle into your own quiet space",-2,0]]),l("SR4","SR","activity","Choosing an activity with others, you prefer\u2026",[["A clear plan everyone can follow",1,-2],["Something flexible that can evolve",1,2],["A calm option with little coordination",-1,-1],["Joining only if the moment feels right",-2,1]]),l("SR5","SR","morning","On an unhurried morning, you tend to\u2026",[["Follow a familiar routine",-1,-2],["Message someone and make a plan",2,-1],["See what you feel like doing",-1,2],["Head out and let the day unfold",1,2]]),l("SR6","SR","event","At an informal event, you are most comfortable\u2026",[["Knowing the schedule and who is there",1,-2],["Moving freely between whatever happens",2,2],["Having one calm base to return to",-1,-1],["Leaving yourself room to arrive or go quietly",-2,1]]),l("SE1","SE","good-news","You receive unexpectedly good news. What do you do?",[["Tell someone immediately",2,2],["Smile, then let it sink in privately",-1,-1],["Share it with one trusted person",0,1],["Keep the feeling mostly to yourself",-2,-2]]),l("SE2","SE","humor","Something makes you laugh in a quiet room. What do you do?",[["Laugh openly and draw others in",2,2],["Exchange a quick smile with someone",1,0],["Hold it in but enjoy the moment",-1,-1],["Keep your reaction almost invisible",-2,-2]]),l("SE3","SE","surprise","A thoughtful surprise moves you. What do you do?",[["Show exactly how touched you are",1,2],["Thank them warmly but stay composed",0,0],["Need a quiet moment before responding",-2,-1],["Express it later in a personal message",-1,1]]),l("SE4","SE","tension","When a room feels tense, you tend to\u2026",[["Name the feeling out loud",1,2],["Offer warmth without making a scene",0,1],["Stay composed and watch carefully",-2,-2],["Talk it through with one person",-1,1]]),l("SE5","SE","celebration","When people celebrate around you, you\u2026",[["Match the energy openly",2,2],["Join in with a gentle smile",1,0],["Enjoy watching from the side",-1,-1],["Feel it deeply without showing much",-2,-2]]),l("SE6","SE","compliment","When someone compliments you, you usually\u2026",[["Respond with visible delight",1,2],["Thank them and keep the moment light",1,0],["Feel pleased but become quiet",-1,-1],["Deflect attention and process it later",-2,-2]]),l("DP1","DP","decision","A choice has no obvious best answer. What do you do?",[["List the evidence and compare outcomes",-2,-2],["Choose what feels meaningful",2,1],["Look for a pattern that connects it all",0,2],["Use one concrete fact as an anchor",-1,-1]]),l("DP2","DP","explanation","An explanation sounds convincing. You trust it most when\u2026",[["The details can be checked",-2,-2],["It fits the larger pattern",-1,2],["It resonates with your values",2,1],["It gives a practical next step",0,-1]]),l("DP3","DP","gift","Choosing a small gift, you focus on\u2026",[["What the person will genuinely use",-1,-2],["What carries the most personal meaning",2,1],["A surprising idea that feels uniquely right",1,2],["Quality and clear value",-2,-1]]),l("DP4","DP","problem","A strange problem appears. Your first move is\u2026",[["Break it into observable parts",-2,-2],["Imagine several possible causes",-1,2],["Ask what outcome would feel right",2,0],["Follow the strongest hunch, then check it",1,1]]),l("DP5","DP","recommendation","Two recommendations conflict. What do you do?",[["Compare the source and supporting facts",-2,-2],["Sense which one fits the situation",1,2],["Choose the kinder consequence",2,0],["Find a practical detail they both share",-1,-1]]),l("DP6","DP","future","Thinking about the future, you rely on\u2026",[["Trends I can verify",-2,-1],["A picture of what could become possible",0,2],["What feels worth moving toward",2,1],["The next concrete step",-1,-2]]),l("DR1","DR","plans","A plan stops working halfway through. What do you do?",[["Rebuild it around the new facts",-2,-2],["Follow the option that feels most promising",1,2],["Keep the goal but loosen the route",-1,1],["Change direction to protect what matters",2,0]]),l("DR2","DR","schedule","Your calendar feels best when it is\u2026",[["Clear, ordered, and realistic",-2,-2],["Light enough to follow your mood",1,2],["Built around meaningful priorities",2,-1],["A rough guide rather than a rule",0,1]]),l("DR3","DR","task","Starting a complicated task, you\u2026",[["Define steps before beginning",-2,-2],["Begin where your interest is strongest",1,2],["Set one checkpoint, then adapt",-1,0],["Choose the part that feels most important",2,-1]]),l("DR4","DR","change","An unexpected opportunity appears. What do you do?",[["Check the tradeoffs before moving",-2,-1],["Take it if it feels exciting",1,2],["Make space for it within the plan",-1,0],["Choose according to what matters most",2,1]]),l("DR5","DR","packing","For a short trip, you are likely to\u2026",[["Use a checklist and pack early",-2,-2],["Pack what feels right at the last moment",1,2],["Cover the essentials, then improvise",-1,1],["Bring items with personal meaning",2,0]]),l("DR6","DR","routine","A familiar routine becomes boring. What do you do?",[["Improve the system without abandoning it",-2,-1],["Break it and try something new",0,2],["Keep only the parts that still feel good",2,1],["Wait until there is a clear reason to change",-1,-2]]),l("DE1","DE","feedback","You hear feedback you did not expect. What do you do?",[["Examine whether it is accurate",-2,-1],["React honestly in the moment",1,2],["Consider the feeling behind the words",2,0],["Stay composed and revisit it later",-1,-2]]),l("DE2","DE","apology","When you owe someone an apology, you prefer to\u2026",[["Explain clearly what went wrong",-1,0],["Speak from the heart without scripting",2,2],["Choose careful words and keep calm",0,-2],["Focus on what will repair the impact",-2,1]]),l("DE3","DE","disappointment","A small disappointment catches you off guard. What do you do?",[["Put it in perspective quickly",-2,-1],["Let the feeling show, then move on",1,2],["Keep it private until it settles",-1,-2],["Ask what the feeling is telling you",2,0]]),l("DE4","DE","support","Someone needs support. Your instinct is to\u2026",[["Offer a practical way forward",-2,0],["Respond with visible warmth",2,2],["Listen calmly without adding emotion",-1,-2],["Mirror what they seem to be feeling",1,1]]),l("DE5","DE","message","A message feels ambiguous. What do you do?",[["Read the exact wording again",-2,-1],["Notice your emotional reaction first",2,1],["Ask directly and keep the tone neutral",-1,0],["Reply in a way that shows how it landed",1,2]]),l("DE6","DE","mistake","After making a mistake, you tend to\u2026",[["Analyze the cause and adjust",-2,-1],["Say openly how you feel about it",1,2],["Process the emotion quietly",1,-2],["Focus on making things right for others",2,0]]),l("PR1","PR","explore","With an afternoon to explore, you prefer\u2026",[["A mapped route with real landmarks",-2,-2],["Following whichever place feels intriguing",2,2],["One destination and freedom around it",-1,1],["A loose theme rather than a route",1,0]]),l("PR2","PR","recipe","Trying an unfamiliar recipe, you\u2026",[["Follow each step closely",-2,-2],["Use it as inspiration and improvise",2,2],["Check the essentials, then adjust",-1,1],["Imagine the final taste before deciding",1,0]]),l("PR3","PR","project","A blank page feels most inviting when\u2026",[["There is a clear brief to work from",-2,-2],["Anything could emerge",2,2],["A few examples provide a starting point",-1,0],["An image or possibility is already forming",2,1]]),l("PR4","PR","instructions","Given brief instructions, you usually\u2026",[["Clarify the concrete requirements",-2,-1],["Fill the gaps with your own interpretation",2,1],["Create a sequence before starting",-1,-2],["Start and discover the shape as you go",1,2]]),l("PR5","PR","collection","Organizing a mixed collection, you\u2026",[["Sort by visible features",-2,-2],["Group items by the feeling they share",2,1],["Invent a flexible system as you go",0,2],["Use clear categories with one creative exception",1,-1]]),l("PR6","PR","detour","A path offers an unexpected detour. What do you do?",[["Stay with the known route",-2,-2],["Take it to see where it leads",1,2],["Picture what might be there first",2,0],["Check the map, then decide",-1,-1]]),l("PE1","PE","music","A piece of music stays with you because of\u2026",[["A precise rhythm or instrument",-2,-1],["The images it creates in your mind",2,1],["The emotion it releases",1,2],["A feeling you cannot quite name",2,0]]),l("PE2","PE","silence","In a quiet pause with someone, you notice\u2026",[["Small sounds and visible cues",-2,-1],["The unspoken mood between you",2,1],["Your feeling rising to the surface",0,2],["The calm without needing to show anything",-1,-2]]),l("PE3","PE","art","A work of art affects you most through\u2026",[["Its craft and tangible detail",-2,-1],["Its hidden meaning",2,0],["An immediate emotional wave",1,2],["A subtle feeling you keep private",1,-2]]),l("PE4","PE","weather","When the weather suddenly changes, you first notice\u2026",[["The temperature, light, and air",-2,-1],["A shift in the whole atmosphere",2,0],["How it changes your mood",0,2],["A quiet inner response",1,-2]]),l("PE5","PE","expression","Someone says they are fine, but seems different. What do you do?",[["Look for specific signs",-2,-1],["Trust the feeling beneath the words",2,0],["Show concern openly",1,2],["Notice it but give them quiet space",0,-2]]),l("PE6","PE","dream","After a vivid dream, you are drawn to\u2026",[["Remembering the exact sequence",-2,-1],["Wondering what it symbolizes",2,0],["Sharing how it made you feel",1,2],["Keeping its mood privately for a while",1,-2]]),l("RE1","RE","mood","Your mood lifts unexpectedly. What do you do?",[["Keep your pace and enjoy it quietly",-2,-1],["Change plans to follow the feeling",2,1],["Let the energy show immediately",1,2],["Fold it into what you were already doing",-1,0]]),l("RE2","RE","bad-day","After a difficult moment, you recover best by\u2026",[["Returning to a steady routine",-2,-1],["Doing something spontaneous",2,1],["Expressing the feeling fully",0,2],["Taking private time until it settles",-1,-2]]),l("RE3","RE","celebrate","When a small win happens, you prefer to\u2026",[["Mark it with a familiar ritual",-2,0],["Turn it into an unplanned treat",2,1],["Celebrate visibly with others",1,2],["Hold the satisfaction quietly",-1,-2]]),l("RE4","RE","pressure","When time feels tight, you tend to\u2026",[["Follow the plan and stay composed",-2,-2],["Adapt quickly and voice what you need",2,2],["Change the order but keep feelings contained",1,-1],["Stay structured while reassuring others",-1,1]]),l("RE5","RE","quiet-evening","A quiet evening changes unexpectedly. What do you do?",[["Prefer to keep the original plan",-2,-1],["Welcome the new direction",2,1],["Show clear excitement or disappointment",0,2],["Adjust without revealing much",1,-2]]),l("RE6","RE","energy","When you feel a burst of energy, you\u2026",[["Channel it into a planned task",-2,0],["Follow it somewhere unexpected",2,1],["Let it become visible and contagious",1,2],["Use it quietly before it fades",-1,-2]])],c=[{id:"mystical",name:"Mystical",vector:[-.9,.9,1.8,.3,-.3],calibration:.082,primary:"#8767C7",secondary:"#AFC7E8",colorText:"Purple, silver-blue tint",archetype:"The Intuitive Dreamer",traits:["Intuitive","Reflective","Imaginative"],desc:"You notice quiet patterns and possibilities that others often pass by. Your imagination is deep, private, and gently perceptive.",aura:"ripple"},{id:"healing",name:"Healing",vector:[-.5,1.6,.7,-.8,-.4],calibration:.011,primary:"#8FD8C4",secondary:"#DDF9F4",colorText:"Mint, soft aqua-white",archetype:"The Quiet Healer",traits:["Gentle","Balanced","Empathetic"],desc:"You bring steadiness without needing the spotlight. People feel your care through calm attention and thoughtful presence.",aura:"halo"},{id:"radiant",name:"Radiant",vector:[1.6,.4,-.2,.8,1.5],calibration:.072,primary:"#F5C84C",secondary:"#FFE8A3",colorText:"Gold, warm amber-white",archetype:"The Natural Light",traits:["Warm","Magnetic","Inspiring"],desc:"Your openness gives momentum to the spaces you enter. You naturally share warmth, optimism, and encouraging energy.",aura:"rays"},{id:"moonlit",name:"Moonlit",vector:[-1.7,-1.4,-.8,-1.1,-1.6],calibration:-.268,primary:"#C8D0DC",secondary:"#DDEBFA",colorText:"Silver, pale blue-white",archetype:"The Silent Observer",traits:["Calm","Observant","Independent"],desc:"You see clearly from a quiet distance and rarely rush your response. Your strength is composed, precise, and self-directed.",aura:"veil"},{id:"infinite",name:"Infinite",vector:[-.3,0,1.8,1.8,-.9],calibration:.007,primary:"#F5F7FF",secondary:"#CFE7F5",colorText:"Sheer white, iridescent edge",archetype:"The Free Spirit",traits:["Open","Expansive","Unbound"],desc:"You leave room for life to surprise you. Possibility matters more than rigid definitions, and your inner world stays wide open.",aura:"iridescent"},{id:"warmth",name:"Warmth",vector:[.6,1.8,.3,-.6,1],calibration:.031,primary:"#EFA9B8",secondary:"#FFD0B8",colorText:"Rose pink, peach-white",archetype:"The Heart Connector",traits:["Tender","Caring","Connected"],desc:"You understand people through the heart and make connection feel safe. Your care is sincere, attentive, and quietly generous.",aura:"mist"},{id:"vital",name:"Vital",vector:[1.4,-.8,-1.2,1.5,1.8],calibration:-.066,primary:"#F07167",secondary:"#F7B267",colorText:"Coral red, orange-gold",archetype:"The Fire Within",traits:["Bold","Alive","Driven"],desc:"You meet life with directness and motion. Your energy is expressive, resilient, and ready to turn intention into action.",aura:"pulse"},{id:"creative",name:"Creative",vector:[.9,.6,1.7,1.5,1.2],calibration:.131,primary:"#62D6D6",secondary:"#B58AE8",colorText:"Cyan-aqua, purple-pink glow",archetype:"The Idea Spark",traits:["Inventive","Playful","Expressive"],desc:"Ideas come alive when you can explore and reshape them. You bring curiosity, play, and expressive movement to ordinary moments.",aura:"orbs"}],m=d=>{let u=d.slice();for(let p=u.length-1;p>0;p-=1){let g=Math.floor(Math.random()*(p+1));[u[p],u[g]]=[u[g],u[p]]}return u},f=()=>{let d=[];try{d=JSON.parse(localStorage.getItem("soulColorPreviousIds")||"[]")}catch{}let u=o.map(g=>{let v=s.filter(P=>P.pair===g),x=v.filter(P=>!d.includes(P.id)),E=x.length?x:v,C=E[Math.floor(Math.random()*E.length)];return{...C,options:m(C.options).map(P=>({...P,effect:{...P.effect}}))}}),p=m(u);for(let g=0;g<12;g+=1){let v=p.findIndex((E,C)=>C>0&&E.tag===p[C-1].tag);if(v<0)break;let x=p.findIndex((E,C)=>{var P;return C>v&&E.tag!==p[v-1].tag&&E.tag!==((P=p[v+1])==null?void 0:P.tag)});x>v?[p[v],p[x]]=[p[x],p[v]]:p=m(p)}try{localStorage.setItem("soulColorPreviousIds",JSON.stringify(p.map(g=>g.id)))}catch{}return window.__SOUL_COLOR_LAST_SESSION__=p,p},h=()=>({totals:{S:0,D:0,P:0,R:0,E:0},counts:{S:0,D:0,P:0,R:0,E:0}}),y=(d,u)=>{let p={totals:{...d.totals},counts:{...d.counts}};return Object.entries(u).forEach(([g,v])=>{p.totals[g]+=v,p.counts[g]+=1}),p},k=d=>i.reduce((u,p)=>(u[p]=d.counts[p]?d.totals[p]/d.counts[p]:0,u),{}),w=d=>{let u=c.map(v=>{let x=i.reduce((E,C,P)=>E+Math.pow(d[C]-v.vector[P],2),0);return{result:v,distance:Math.sqrt(x/i.length)+v.calibration}}).sort((v,x)=>v.distance-x.distance),p=u[1].distance-u[0].distance,g=p<.04?.6:p<.1?.7:.85;return{primary:u[0].result,secondary:u[1].result,ratio:g,vector:d,ranked:u}},b=()=>{let d=[];return s.length!==60&&d.push(`Expected 60 questions, found ${s.length}`),o.forEach(u=>{let p=s.filter(g=>g.pair===u);p.length!==6&&d.push(`${u} has ${p.length} questions`),p.forEach(g=>g.options.forEach(v=>{Object.keys(v.effect).sort().join("")!==u.split("").sort().join("")&&d.push(`${g.id} has invalid dimensions`),Object.values(v.effect).forEach(E=>{[-2,-1,0,1,2].includes(E)||d.push(`${g.id} has invalid score ${E}`)})}))}),d};window.SoulColorData={DIMENSIONS:i,PAIRS:o,questionBank:s,results:c,generateSession:f,emptyScore:h,addEffect:y,personalityVector:k,matchResult:w,validate:b}})()}(),kl.createRoot(document.getElementById("game-root")).render((0,z.jsx)(qf,{}))}function Jf(){let e=ae.useRef(null);return ae.useLayoutEffect(()=>{let t=!0;return fetch("./game.config.json",{cache:"no-store"}).then(n=>n.json()).then(n=>{if(t)return Zf(e.current,n)}).catch(n=>{t&&(console.error(n),e.current.textContent="Could not load the game.")}),()=>{t=!1}},[]),(0,z.jsx)("div",{className:"game-scene-root",ref:e,style:{display:"contents"}})}kl.createRoot(document.getElementById("root")).render((0,z.jsx)(Jf,{}));})();
