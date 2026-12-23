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

(()=>{var hd=Object.create;var zo=Object.defineProperty;var yd=Object.getOwnPropertyDescriptor;var vd=Object.getOwnPropertyNames;var xd=Object.getPrototypeOf,wd=Object.prototype.hasOwnProperty;var et=(e,t)=>()=>(t||e((t={exports:{}}).exports,t),t.exports);var kd=(e,t,n,r)=>{if(t&&typeof t=="object"||typeof t=="function")for(let a of vd(t))!wd.call(e,a)&&a!==n&&zo(e,a,{get:()=>t[a],enumerable:!(r=yd(t,a))||r.enumerable});return e};var _r=(e,t,n)=>(n=e!=null?hd(xd(e)):{},kd(t||!e||!e.__esModule?zo(n,"default",{value:e,enumerable:!0}):n,e));var Uo=et(b=>{"use strict";var bn=Symbol.for("react.element"),Sd=Symbol.for("react.portal"),Ed=Symbol.for("react.fragment"),Cd=Symbol.for("react.strict_mode"),_d=Symbol.for("react.profiler"),Pd=Symbol.for("react.provider"),Nd=Symbol.for("react.context"),zd=Symbol.for("react.forward_ref"),Rd=Symbol.for("react.suspense"),Td=Symbol.for("react.memo"),bd=Symbol.for("react.lazy"),Ro=Symbol.iterator;function Ld(e){return e===null||typeof e!="object"?null:(e=Ro&&e[Ro]||e["@@iterator"],typeof e=="function"?e:null)}var Lo={isMounted:function(){return!1},enqueueForceUpdate:function(){},enqueueReplaceState:function(){},enqueueSetState:function(){}},Do=Object.assign,Oo={};function Jt(e,t,n){this.props=e,this.context=t,this.refs=Oo,this.updater=n||Lo}Jt.prototype.isReactComponent={};Jt.prototype.setState=function(e,t){if(typeof e!="object"&&typeof e!="function"&&e!=null)throw Error("setState(...): takes an object of state variables to update or a function which returns an object of state variables.");this.updater.enqueueSetState(this,e,t,"setState")};Jt.prototype.forceUpdate=function(e){this.updater.enqueueForceUpdate(this,e,"forceUpdate")};function Fo(){}Fo.prototype=Jt.prototype;function ei(e,t,n){this.props=e,this.context=t,this.refs=Oo,this.updater=n||Lo}var ti=ei.prototype=new Fo;ti.constructor=ei;Do(ti,Jt.prototype);ti.isPureReactComponent=!0;var To=Array.isArray,Io=Object.prototype.hasOwnProperty,ni={current:null},Mo={key:!0,ref:!0,__self:!0,__source:!0};function Ao(e,t,n){var r,a={},i=null,l=null;if(t!=null)for(r in t.ref!==void 0&&(l=t.ref),t.key!==void 0&&(i=""+t.key),t)Io.call(t,r)&&!Mo.hasOwnProperty(r)&&(a[r]=t[r]);var o=arguments.length-2;if(o===1)a.children=n;else if(1<o){for(var s=Array(o),c=0;c<o;c++)s[c]=arguments[c+2];a.children=s}if(e&&e.defaultProps)for(r in o=e.defaultProps,o)a[r]===void 0&&(a[r]=o[r]);return{$$typeof:bn,type:e,key:i,ref:l,props:a,_owner:ni.current}}function Dd(e,t){return{$$typeof:bn,type:e.type,key:t,ref:e.ref,props:e.props,_owner:e._owner}}function ri(e){return typeof e=="object"&&e!==null&&e.$$typeof===bn}function Od(e){var t={"=":"=0",":":"=2"};return"$"+e.replace(/[=:]/g,function(n){return t[n]})}var bo=/\/+/g;function Ja(e,t){return typeof e=="object"&&e!==null&&e.key!=null?Od(""+e.key):t.toString(36)}function Nr(e,t,n,r,a){var i=typeof e;(i==="undefined"||i==="boolean")&&(e=null);var l=!1;if(e===null)l=!0;else switch(i){case"string":case"number":l=!0;break;case"object":switch(e.$$typeof){case bn:case Sd:l=!0}}if(l)return l=e,a=a(l),e=r===""?"."+Ja(l,0):r,To(a)?(n="",e!=null&&(n=e.replace(bo,"$&/")+"/"),Nr(a,t,n,"",function(c){return c})):a!=null&&(ri(a)&&(a=Dd(a,n+(!a.key||l&&l.key===a.key?"":(""+a.key).replace(bo,"$&/")+"/")+e)),t.push(a)),1;if(l=0,r=r===""?".":r+":",To(e))for(var o=0;o<e.length;o++){i=e[o];var s=r+Ja(i,o);l+=Nr(i,t,n,s,a)}else if(s=Ld(e),typeof s=="function")for(e=s.call(e),o=0;!(i=e.next()).done;)i=i.value,s=r+Ja(i,o++),l+=Nr(i,t,n,s,a);else if(i==="object")throw t=String(e),Error("Objects are not valid as a React child (found: "+(t==="[object Object]"?"object with keys {"+Object.keys(e).join(", ")+"}":t)+"). If you meant to render a collection of children, use an array instead.");return l}function Pr(e,t,n){if(e==null)return e;var r=[],a=0;return Nr(e,r,"","",function(i){return t.call(n,i,a++)}),r}function Fd(e){if(e._status===-1){var t=e._result;t=t(),t.then(function(n){(e._status===0||e._status===-1)&&(e._status=1,e._result=n)},function(n){(e._status===0||e._status===-1)&&(e._status=2,e._result=n)}),e._status===-1&&(e._status=0,e._result=t)}if(e._status===1)return e._result.default;throw e._result}var ge={current:null},zr={transition:null},Id={ReactCurrentDispatcher:ge,ReactCurrentBatchConfig:zr,ReactCurrentOwner:ni};function jo(){throw Error("act(...) is not supported in production builds of React.")}b.Children={map:Pr,forEach:function(e,t,n){Pr(e,function(){t.apply(this,arguments)},n)},count:function(e){var t=0;return Pr(e,function(){t++}),t},toArray:function(e){return Pr(e,function(t){return t})||[]},only:function(e){if(!ri(e))throw Error("React.Children.only expected to receive a single React element child.");return e}};b.Component=Jt;b.Fragment=Ed;b.Profiler=_d;b.PureComponent=ei;b.StrictMode=Cd;b.Suspense=Rd;b.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=Id;b.act=jo;b.cloneElement=function(e,t,n){if(e==null)throw Error("React.cloneElement(...): The argument must be a React element, but you passed "+e+".");var r=Do({},e.props),a=e.key,i=e.ref,l=e._owner;if(t!=null){if(t.ref!==void 0&&(i=t.ref,l=ni.current),t.key!==void 0&&(a=""+t.key),e.type&&e.type.defaultProps)var o=e.type.defaultProps;for(s in t)Io.call(t,s)&&!Mo.hasOwnProperty(s)&&(r[s]=t[s]===void 0&&o!==void 0?o[s]:t[s])}var s=arguments.length-2;if(s===1)r.children=n;else if(1<s){o=Array(s);for(var c=0;c<s;c++)o[c]=arguments[c+2];r.children=o}return{$$typeof:bn,type:e.type,key:a,ref:i,props:r,_owner:l}};b.createContext=function(e){return e={$$typeof:Nd,_currentValue:e,_currentValue2:e,_threadCount:0,Provider:null,Consumer:null,_defaultValue:null,_globalName:null},e.Provider={$$typeof:Pd,_context:e},e.Consumer=e};b.createElement=Ao;b.createFactory=function(e){var t=Ao.bind(null,e);return t.type=e,t};b.createRef=function(){return{current:null}};b.forwardRef=function(e){return{$$typeof:zd,render:e}};b.isValidElement=ri;b.lazy=function(e){return{$$typeof:bd,_payload:{_status:-1,_result:e},_init:Fd}};b.memo=function(e,t){return{$$typeof:Td,type:e,compare:t===void 0?null:t}};b.startTransition=function(e){var t=zr.transition;zr.transition={};try{e()}finally{zr.transition=t}};b.unstable_act=jo;b.useCallback=function(e,t){return ge.current.useCallback(e,t)};b.useContext=function(e){return ge.current.useContext(e)};b.useDebugValue=function(){};b.useDeferredValue=function(e){return ge.current.useDeferredValue(e)};b.useEffect=function(e,t){return ge.current.useEffect(e,t)};b.useId=function(){return ge.current.useId()};b.useImperativeHandle=function(e,t,n){return ge.current.useImperativeHandle(e,t,n)};b.useInsertionEffect=function(e,t){return ge.current.useInsertionEffect(e,t)};b.useLayoutEffect=function(e,t){return ge.current.useLayoutEffect(e,t)};b.useMemo=function(e,t){return ge.current.useMemo(e,t)};b.useReducer=function(e,t,n){return ge.current.useReducer(e,t,n)};b.useRef=function(e){return ge.current.useRef(e)};b.useState=function(e){return ge.current.useState(e)};b.useSyncExternalStore=function(e,t,n){return ge.current.useSyncExternalStore(e,t,n)};b.useTransition=function(){return ge.current.useTransition()};b.version="18.3.1"});var Rr=et((nm,Bo)=>{"use strict";Bo.exports=Uo()});var qo=et(U=>{"use strict";function oi(e,t){var n=e.length;e.push(t);e:for(;0<n;){var r=n-1>>>1,a=e[r];if(0<Tr(a,t))e[r]=t,e[n]=a,n=r;else break e}}function Ae(e){return e.length===0?null:e[0]}function Lr(e){if(e.length===0)return null;var t=e[0],n=e.pop();if(n!==t){e[0]=n;e:for(var r=0,a=e.length,i=a>>>1;r<i;){var l=2*(r+1)-1,o=e[l],s=l+1,c=e[s];if(0>Tr(o,n))s<a&&0>Tr(c,o)?(e[r]=c,e[s]=n,r=s):(e[r]=o,e[l]=n,r=l);else if(s<a&&0>Tr(c,n))e[r]=c,e[s]=n,r=s;else break e}}return t}function Tr(e,t){var n=e.sortIndex-t.sortIndex;return n!==0?n:e.id-t.id}typeof performance=="object"&&typeof performance.now=="function"?(Vo=performance,U.unstable_now=function(){return Vo.now()}):(ai=Date,Ho=ai.now(),U.unstable_now=function(){return ai.now()-Ho});var Vo,ai,Ho,Ge=[],gt=[],Md=1,be=null,ue=3,Dr=!1,At=!1,Dn=!1,Qo=typeof setTimeout=="function"?setTimeout:null,Yo=typeof clearTimeout=="function"?clearTimeout:null,$o=typeof setImmediate<"u"?setImmediate:null;typeof navigator<"u"&&navigator.scheduling!==void 0&&navigator.scheduling.isInputPending!==void 0&&navigator.scheduling.isInputPending.bind(navigator.scheduling);function si(e){for(var t=Ae(gt);t!==null;){if(t.callback===null)Lr(gt);else if(t.startTime<=e)Lr(gt),t.sortIndex=t.expirationTime,oi(Ge,t);else break;t=Ae(gt)}}function ui(e){if(Dn=!1,si(e),!At)if(Ae(Ge)!==null)At=!0,di(ci);else{var t=Ae(gt);t!==null&&pi(ui,t.startTime-e)}}function ci(e,t){At=!1,Dn&&(Dn=!1,Yo(On),On=-1),Dr=!0;var n=ue;try{for(si(t),be=Ae(Ge);be!==null&&(!(be.expirationTime>t)||e&&!Xo());){var r=be.callback;if(typeof r=="function"){be.callback=null,ue=be.priorityLevel;var a=r(be.expirationTime<=t);t=U.unstable_now(),typeof a=="function"?be.callback=a:be===Ae(Ge)&&Lr(Ge),si(t)}else Lr(Ge);be=Ae(Ge)}if(be!==null)var i=!0;else{var l=Ae(gt);l!==null&&pi(ui,l.startTime-t),i=!1}return i}finally{be=null,ue=n,Dr=!1}}var Or=!1,br=null,On=-1,Go=5,Ko=-1;function Xo(){return!(U.unstable_now()-Ko<Go)}function ii(){if(br!==null){var e=U.unstable_now();Ko=e;var t=!0;try{t=br(!0,e)}finally{t?Ln():(Or=!1,br=null)}}else Or=!1}var Ln;typeof $o=="function"?Ln=function(){$o(ii)}:typeof MessageChannel<"u"?(li=new MessageChannel,Wo=li.port2,li.port1.onmessage=ii,Ln=function(){Wo.postMessage(null)}):Ln=function(){Qo(ii,0)};var li,Wo;function di(e){br=e,Or||(Or=!0,Ln())}function pi(e,t){On=Qo(function(){e(U.unstable_now())},t)}U.unstable_IdlePriority=5;U.unstable_ImmediatePriority=1;U.unstable_LowPriority=4;U.unstable_NormalPriority=3;U.unstable_Profiling=null;U.unstable_UserBlockingPriority=2;U.unstable_cancelCallback=function(e){e.callback=null};U.unstable_continueExecution=function(){At||Dr||(At=!0,di(ci))};U.unstable_forceFrameRate=function(e){0>e||125<e?console.error("forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported"):Go=0<e?Math.floor(1e3/e):5};U.unstable_getCurrentPriorityLevel=function(){return ue};U.unstable_getFirstCallbackNode=function(){return Ae(Ge)};U.unstable_next=function(e){switch(ue){case 1:case 2:case 3:var t=3;break;default:t=ue}var n=ue;ue=t;try{return e()}finally{ue=n}};U.unstable_pauseExecution=function(){};U.unstable_requestPaint=function(){};U.unstable_runWithPriority=function(e,t){switch(e){case 1:case 2:case 3:case 4:case 5:break;default:e=3}var n=ue;ue=e;try{return t()}finally{ue=n}};U.unstable_scheduleCallback=function(e,t,n){var r=U.unstable_now();switch(typeof n=="object"&&n!==null?(n=n.delay,n=typeof n=="number"&&0<n?r+n:r):n=r,e){case 1:var a=-1;break;case 2:a=250;break;case 5:a=1073741823;break;case 4:a=1e4;break;default:a=5e3}return a=n+a,e={id:Md++,callback:t,priorityLevel:e,startTime:n,expirationTime:a,sortIndex:-1},n>r?(e.sortIndex=n,oi(gt,e),Ae(Ge)===null&&e===Ae(gt)&&(Dn?(Yo(On),On=-1):Dn=!0,pi(ui,n-r))):(e.sortIndex=a,oi(Ge,e),At||Dr||(At=!0,di(ci))),e};U.unstable_shouldYield=Xo;U.unstable_wrapCallback=function(e){var t=ue;return function(){var n=ue;ue=t;try{return e.apply(this,arguments)}finally{ue=n}}}});var Jo=et((am,Zo)=>{"use strict";Zo.exports=qo()});var rd=et(Te=>{"use strict";var Ad=Rr(),ze=Jo();function S(e){for(var t="https://reactjs.org/docs/error-decoder.html?invariant="+e,n=1;n<arguments.length;n++)t+="&args[]="+encodeURIComponent(arguments[n]);return"Minified React error #"+e+"; visit "+t+" for the full message or use the non-minified dev environment for full errors and additional helpful warnings."}var lu=new Set,nr={};function qt(e,t){kn(e,t),kn(e+"Capture",t)}function kn(e,t){for(nr[e]=t,e=0;e<t.length;e++)lu.add(t[e])}var lt=!(typeof window>"u"||typeof window.document>"u"||typeof window.document.createElement>"u"),Fi=Object.prototype.hasOwnProperty,jd=/^[:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD][:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\-.0-9\u00B7\u0300-\u036F\u203F-\u2040]*$/,es={},ts={};function Ud(e){return Fi.call(ts,e)?!0:Fi.call(es,e)?!1:jd.test(e)?ts[e]=!0:(es[e]=!0,!1)}function Bd(e,t,n,r){if(n!==null&&n.type===0)return!1;switch(typeof t){case"function":case"symbol":return!0;case"boolean":return r?!1:n!==null?!n.acceptsBooleans:(e=e.toLowerCase().slice(0,5),e!=="data-"&&e!=="aria-");default:return!1}}function Vd(e,t,n,r){if(t===null||typeof t>"u"||Bd(e,t,n,r))return!0;if(r)return!1;if(n!==null)switch(n.type){case 3:return!t;case 4:return t===!1;case 5:return isNaN(t);case 6:return isNaN(t)||1>t}return!1}function ve(e,t,n,r,a,i,l){this.acceptsBooleans=t===2||t===3||t===4,this.attributeName=r,this.attributeNamespace=a,this.mustUseProperty=n,this.propertyName=e,this.type=t,this.sanitizeURL=i,this.removeEmptyString=l}var oe={};"children dangerouslySetInnerHTML defaultValue defaultChecked innerHTML suppressContentEditableWarning suppressHydrationWarning style".split(" ").forEach(function(e){oe[e]=new ve(e,0,!1,e,null,!1,!1)});[["acceptCharset","accept-charset"],["className","class"],["htmlFor","for"],["httpEquiv","http-equiv"]].forEach(function(e){var t=e[0];oe[t]=new ve(t,1,!1,e[1],null,!1,!1)});["contentEditable","draggable","spellCheck","value"].forEach(function(e){oe[e]=new ve(e,2,!1,e.toLowerCase(),null,!1,!1)});["autoReverse","externalResourcesRequired","focusable","preserveAlpha"].forEach(function(e){oe[e]=new ve(e,2,!1,e,null,!1,!1)});"allowFullScreen async autoFocus autoPlay controls default defer disabled disablePictureInPicture disableRemotePlayback formNoValidate hidden loop noModule noValidate open playsInline readOnly required reversed scoped seamless itemScope".split(" ").forEach(function(e){oe[e]=new ve(e,3,!1,e.toLowerCase(),null,!1,!1)});["checked","multiple","muted","selected"].forEach(function(e){oe[e]=new ve(e,3,!0,e,null,!1,!1)});["capture","download"].forEach(function(e){oe[e]=new ve(e,4,!1,e,null,!1,!1)});["cols","rows","size","span"].forEach(function(e){oe[e]=new ve(e,6,!1,e,null,!1,!1)});["rowSpan","start"].forEach(function(e){oe[e]=new ve(e,5,!1,e.toLowerCase(),null,!1,!1)});var Nl=/[\-:]([a-z])/g;function zl(e){return e[1].toUpperCase()}"accent-height alignment-baseline arabic-form baseline-shift cap-height clip-path clip-rule color-interpolation color-interpolation-filters color-profile color-rendering dominant-baseline enable-background fill-opacity fill-rule flood-color flood-opacity font-family font-size font-size-adjust font-stretch font-style font-variant font-weight glyph-name glyph-orientation-horizontal glyph-orientation-vertical horiz-adv-x horiz-origin-x image-rendering letter-spacing lighting-color marker-end marker-mid marker-start overline-position overline-thickness paint-order panose-1 pointer-events rendering-intent shape-rendering stop-color stop-opacity strikethrough-position strikethrough-thickness stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width text-anchor text-decoration text-rendering underline-position underline-thickness unicode-bidi unicode-range units-per-em v-alphabetic v-hanging v-ideographic v-mathematical vector-effect vert-adv-y vert-origin-x vert-origin-y word-spacing writing-mode xmlns:xlink x-height".split(" ").forEach(function(e){var t=e.replace(Nl,zl);oe[t]=new ve(t,1,!1,e,null,!1,!1)});"xlink:actuate xlink:arcrole xlink:role xlink:show xlink:title xlink:type".split(" ").forEach(function(e){var t=e.replace(Nl,zl);oe[t]=new ve(t,1,!1,e,"http://www.w3.org/1999/xlink",!1,!1)});["xml:base","xml:lang","xml:space"].forEach(function(e){var t=e.replace(Nl,zl);oe[t]=new ve(t,1,!1,e,"http://www.w3.org/XML/1998/namespace",!1,!1)});["tabIndex","crossOrigin"].forEach(function(e){oe[e]=new ve(e,1,!1,e.toLowerCase(),null,!1,!1)});oe.xlinkHref=new ve("xlinkHref",1,!1,"xlink:href","http://www.w3.org/1999/xlink",!0,!1);["src","href","action","formAction"].forEach(function(e){oe[e]=new ve(e,1,!1,e.toLowerCase(),null,!0,!0)});function Rl(e,t,n,r){var a=oe.hasOwnProperty(t)?oe[t]:null;(a!==null?a.type!==0:r||!(2<t.length)||t[0]!=="o"&&t[0]!=="O"||t[1]!=="n"&&t[1]!=="N")&&(Vd(t,n,a,r)&&(n=null),r||a===null?Ud(t)&&(n===null?e.removeAttribute(t):e.setAttribute(t,""+n)):a.mustUseProperty?e[a.propertyName]=n===null?a.type===3?!1:"":n:(t=a.attributeName,r=a.attributeNamespace,n===null?e.removeAttribute(t):(a=a.type,n=a===3||a===4&&n===!0?"":""+n,r?e.setAttributeNS(r,t,n):e.setAttribute(t,n))))}var ct=Ad.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED,Fr=Symbol.for("react.element"),nn=Symbol.for("react.portal"),rn=Symbol.for("react.fragment"),Tl=Symbol.for("react.strict_mode"),Ii=Symbol.for("react.profiler"),ou=Symbol.for("react.provider"),su=Symbol.for("react.context"),bl=Symbol.for("react.forward_ref"),Mi=Symbol.for("react.suspense"),Ai=Symbol.for("react.suspense_list"),Ll=Symbol.for("react.memo"),yt=Symbol.for("react.lazy");Symbol.for("react.scope");Symbol.for("react.debug_trace_mode");var uu=Symbol.for("react.offscreen");Symbol.for("react.legacy_hidden");Symbol.for("react.cache");Symbol.for("react.tracing_marker");var ns=Symbol.iterator;function Fn(e){return e===null||typeof e!="object"?null:(e=ns&&e[ns]||e["@@iterator"],typeof e=="function"?e:null)}var Y=Object.assign,fi;function Hn(e){if(fi===void 0)try{throw Error()}catch(n){var t=n.stack.trim().match(/\n( *(at )?)/);fi=t&&t[1]||""}return`
`+fi+e}var mi=!1;function gi(e,t){if(!e||mi)return"";mi=!0;var n=Error.prepareStackTrace;Error.prepareStackTrace=void 0;try{if(t)if(t=function(){throw Error()},Object.defineProperty(t.prototype,"props",{set:function(){throw Error()}}),typeof Reflect=="object"&&Reflect.construct){try{Reflect.construct(t,[])}catch(c){var r=c}Reflect.construct(e,[],t)}else{try{t.call()}catch(c){r=c}e.call(t.prototype)}else{try{throw Error()}catch(c){r=c}e()}}catch(c){if(c&&r&&typeof c.stack=="string"){for(var a=c.stack.split(`
`),i=r.stack.split(`
`),l=a.length-1,o=i.length-1;1<=l&&0<=o&&a[l]!==i[o];)o--;for(;1<=l&&0<=o;l--,o--)if(a[l]!==i[o]){if(l!==1||o!==1)do if(l--,o--,0>o||a[l]!==i[o]){var s=`
`+a[l].replace(" at new "," at ");return e.displayName&&s.includes("<anonymous>")&&(s=s.replace("<anonymous>",e.displayName)),s}while(1<=l&&0<=o);break}}}finally{mi=!1,Error.prepareStackTrace=n}return(e=e?e.displayName||e.name:"")?Hn(e):""}function Hd(e){switch(e.tag){case 5:return Hn(e.type);case 16:return Hn("Lazy");case 13:return Hn("Suspense");case 19:return Hn("SuspenseList");case 0:case 2:case 15:return e=gi(e.type,!1),e;case 11:return e=gi(e.type.render,!1),e;case 1:return e=gi(e.type,!0),e;default:return""}}function ji(e){if(e==null)return null;if(typeof e=="function")return e.displayName||e.name||null;if(typeof e=="string")return e;switch(e){case rn:return"Fragment";case nn:return"Portal";case Ii:return"Profiler";case Tl:return"StrictMode";case Mi:return"Suspense";case Ai:return"SuspenseList"}if(typeof e=="object")switch(e.$$typeof){case su:return(e.displayName||"Context")+".Consumer";case ou:return(e._context.displayName||"Context")+".Provider";case bl:var t=e.render;return e=e.displayName,e||(e=t.displayName||t.name||"",e=e!==""?"ForwardRef("+e+")":"ForwardRef"),e;case Ll:return t=e.displayName||null,t!==null?t:ji(e.type)||"Memo";case yt:t=e._payload,e=e._init;try{return ji(e(t))}catch{}}return null}function $d(e){var t=e.type;switch(e.tag){case 24:return"Cache";case 9:return(t.displayName||"Context")+".Consumer";case 10:return(t._context.displayName||"Context")+".Provider";case 18:return"DehydratedFragment";case 11:return e=t.render,e=e.displayName||e.name||"",t.displayName||(e!==""?"ForwardRef("+e+")":"ForwardRef");case 7:return"Fragment";case 5:return t;case 4:return"Portal";case 3:return"Root";case 6:return"Text";case 16:return ji(t);case 8:return t===Tl?"StrictMode":"Mode";case 22:return"Offscreen";case 12:return"Profiler";case 21:return"Scope";case 13:return"Suspense";case 19:return"SuspenseList";case 25:return"TracingMarker";case 1:case 0:case 17:case 2:case 14:case 15:if(typeof t=="function")return t.displayName||t.name||null;if(typeof t=="string")return t}return null}function bt(e){switch(typeof e){case"boolean":case"number":case"string":case"undefined":return e;case"object":return e;default:return""}}function cu(e){var t=e.type;return(e=e.nodeName)&&e.toLowerCase()==="input"&&(t==="checkbox"||t==="radio")}function Wd(e){var t=cu(e)?"checked":"value",n=Object.getOwnPropertyDescriptor(e.constructor.prototype,t),r=""+e[t];if(!e.hasOwnProperty(t)&&typeof n<"u"&&typeof n.get=="function"&&typeof n.set=="function"){var a=n.get,i=n.set;return Object.defineProperty(e,t,{configurable:!0,get:function(){return a.call(this)},set:function(l){r=""+l,i.call(this,l)}}),Object.defineProperty(e,t,{enumerable:n.enumerable}),{getValue:function(){return r},setValue:function(l){r=""+l},stopTracking:function(){e._valueTracker=null,delete e[t]}}}}function Ir(e){e._valueTracker||(e._valueTracker=Wd(e))}function du(e){if(!e)return!1;var t=e._valueTracker;if(!t)return!0;var n=t.getValue(),r="";return e&&(r=cu(e)?e.checked?"true":"false":e.value),e=r,e!==n?(t.setValue(e),!0):!1}function ca(e){if(e=e||(typeof document<"u"?document:void 0),typeof e>"u")return null;try{return e.activeElement||e.body}catch{return e.body}}function Ui(e,t){var n=t.checked;return Y({},t,{defaultChecked:void 0,defaultValue:void 0,value:void 0,checked:n??e._wrapperState.initialChecked})}function rs(e,t){var n=t.defaultValue==null?"":t.defaultValue,r=t.checked!=null?t.checked:t.defaultChecked;n=bt(t.value!=null?t.value:n),e._wrapperState={initialChecked:r,initialValue:n,controlled:t.type==="checkbox"||t.type==="radio"?t.checked!=null:t.value!=null}}function pu(e,t){t=t.checked,t!=null&&Rl(e,"checked",t,!1)}function Bi(e,t){pu(e,t);var n=bt(t.value),r=t.type;if(n!=null)r==="number"?(n===0&&e.value===""||e.value!=n)&&(e.value=""+n):e.value!==""+n&&(e.value=""+n);else if(r==="submit"||r==="reset"){e.removeAttribute("value");return}t.hasOwnProperty("value")?Vi(e,t.type,n):t.hasOwnProperty("defaultValue")&&Vi(e,t.type,bt(t.defaultValue)),t.checked==null&&t.defaultChecked!=null&&(e.defaultChecked=!!t.defaultChecked)}function as(e,t,n){if(t.hasOwnProperty("value")||t.hasOwnProperty("defaultValue")){var r=t.type;if(!(r!=="submit"&&r!=="reset"||t.value!==void 0&&t.value!==null))return;t=""+e._wrapperState.initialValue,n||t===e.value||(e.value=t),e.defaultValue=t}n=e.name,n!==""&&(e.name=""),e.defaultChecked=!!e._wrapperState.initialChecked,n!==""&&(e.name=n)}function Vi(e,t,n){(t!=="number"||ca(e.ownerDocument)!==e)&&(n==null?e.defaultValue=""+e._wrapperState.initialValue:e.defaultValue!==""+n&&(e.defaultValue=""+n))}var $n=Array.isArray;function gn(e,t,n,r){if(e=e.options,t){t={};for(var a=0;a<n.length;a++)t["$"+n[a]]=!0;for(n=0;n<e.length;n++)a=t.hasOwnProperty("$"+e[n].value),e[n].selected!==a&&(e[n].selected=a),a&&r&&(e[n].defaultSelected=!0)}else{for(n=""+bt(n),t=null,a=0;a<e.length;a++){if(e[a].value===n){e[a].selected=!0,r&&(e[a].defaultSelected=!0);return}t!==null||e[a].disabled||(t=e[a])}t!==null&&(t.selected=!0)}}function Hi(e,t){if(t.dangerouslySetInnerHTML!=null)throw Error(S(91));return Y({},t,{value:void 0,defaultValue:void 0,children:""+e._wrapperState.initialValue})}function is(e,t){var n=t.value;if(n==null){if(n=t.children,t=t.defaultValue,n!=null){if(t!=null)throw Error(S(92));if($n(n)){if(1<n.length)throw Error(S(93));n=n[0]}t=n}t==null&&(t=""),n=t}e._wrapperState={initialValue:bt(n)}}function fu(e,t){var n=bt(t.value),r=bt(t.defaultValue);n!=null&&(n=""+n,n!==e.value&&(e.value=n),t.defaultValue==null&&e.defaultValue!==n&&(e.defaultValue=n)),r!=null&&(e.defaultValue=""+r)}function ls(e){var t=e.textContent;t===e._wrapperState.initialValue&&t!==""&&t!==null&&(e.value=t)}function mu(e){switch(e){case"svg":return"http://www.w3.org/2000/svg";case"math":return"http://www.w3.org/1998/Math/MathML";default:return"http://www.w3.org/1999/xhtml"}}function $i(e,t){return e==null||e==="http://www.w3.org/1999/xhtml"?mu(t):e==="http://www.w3.org/2000/svg"&&t==="foreignObject"?"http://www.w3.org/1999/xhtml":e}var Mr,gu=function(e){return typeof MSApp<"u"&&MSApp.execUnsafeLocalFunction?function(t,n,r,a){MSApp.execUnsafeLocalFunction(function(){return e(t,n,r,a)})}:e}(function(e,t){if(e.namespaceURI!=="http://www.w3.org/2000/svg"||"innerHTML"in e)e.innerHTML=t;else{for(Mr=Mr||document.createElement("div"),Mr.innerHTML="<svg>"+t.valueOf().toString()+"</svg>",t=Mr.firstChild;e.firstChild;)e.removeChild(e.firstChild);for(;t.firstChild;)e.appendChild(t.firstChild)}});function rr(e,t){if(t){var n=e.firstChild;if(n&&n===e.lastChild&&n.nodeType===3){n.nodeValue=t;return}}e.textContent=t}var Yn={animationIterationCount:!0,aspectRatio:!0,borderImageOutset:!0,borderImageSlice:!0,borderImageWidth:!0,boxFlex:!0,boxFlexGroup:!0,boxOrdinalGroup:!0,columnCount:!0,columns:!0,flex:!0,flexGrow:!0,flexPositive:!0,flexShrink:!0,flexNegative:!0,flexOrder:!0,gridArea:!0,gridRow:!0,gridRowEnd:!0,gridRowSpan:!0,gridRowStart:!0,gridColumn:!0,gridColumnEnd:!0,gridColumnSpan:!0,gridColumnStart:!0,fontWeight:!0,lineClamp:!0,lineHeight:!0,opacity:!0,order:!0,orphans:!0,tabSize:!0,widows:!0,zIndex:!0,zoom:!0,fillOpacity:!0,floodOpacity:!0,stopOpacity:!0,strokeDasharray:!0,strokeDashoffset:!0,strokeMiterlimit:!0,strokeOpacity:!0,strokeWidth:!0},Qd=["Webkit","ms","Moz","O"];Object.keys(Yn).forEach(function(e){Qd.forEach(function(t){t=t+e.charAt(0).toUpperCase()+e.substring(1),Yn[t]=Yn[e]})});function hu(e,t,n){return t==null||typeof t=="boolean"||t===""?"":n||typeof t!="number"||t===0||Yn.hasOwnProperty(e)&&Yn[e]?(""+t).trim():t+"px"}function yu(e,t){e=e.style;for(var n in t)if(t.hasOwnProperty(n)){var r=n.indexOf("--")===0,a=hu(n,t[n],r);n==="float"&&(n="cssFloat"),r?e.setProperty(n,a):e[n]=a}}var Yd=Y({menuitem:!0},{area:!0,base:!0,br:!0,col:!0,embed:!0,hr:!0,img:!0,input:!0,keygen:!0,link:!0,meta:!0,param:!0,source:!0,track:!0,wbr:!0});function Wi(e,t){if(t){if(Yd[e]&&(t.children!=null||t.dangerouslySetInnerHTML!=null))throw Error(S(137,e));if(t.dangerouslySetInnerHTML!=null){if(t.children!=null)throw Error(S(60));if(typeof t.dangerouslySetInnerHTML!="object"||!("__html"in t.dangerouslySetInnerHTML))throw Error(S(61))}if(t.style!=null&&typeof t.style!="object")throw Error(S(62))}}function Qi(e,t){if(e.indexOf("-")===-1)return typeof t.is=="string";switch(e){case"annotation-xml":case"color-profile":case"font-face":case"font-face-src":case"font-face-uri":case"font-face-format":case"font-face-name":case"missing-glyph":return!1;default:return!0}}var Yi=null;function Dl(e){return e=e.target||e.srcElement||window,e.correspondingUseElement&&(e=e.correspondingUseElement),e.nodeType===3?e.parentNode:e}var Gi=null,hn=null,yn=null;function os(e){if(e=kr(e)){if(typeof Gi!="function")throw Error(S(280));var t=e.stateNode;t&&(t=Aa(t),Gi(e.stateNode,e.type,t))}}function vu(e){hn?yn?yn.push(e):yn=[e]:hn=e}function xu(){if(hn){var e=hn,t=yn;if(yn=hn=null,os(e),t)for(e=0;e<t.length;e++)os(t[e])}}function wu(e,t){return e(t)}function ku(){}var hi=!1;function Su(e,t,n){if(hi)return e(t,n);hi=!0;try{return wu(e,t,n)}finally{hi=!1,(hn!==null||yn!==null)&&(ku(),xu())}}function ar(e,t){var n=e.stateNode;if(n===null)return null;var r=Aa(n);if(r===null)return null;n=r[t];e:switch(t){case"onClick":case"onClickCapture":case"onDoubleClick":case"onDoubleClickCapture":case"onMouseDown":case"onMouseDownCapture":case"onMouseMove":case"onMouseMoveCapture":case"onMouseUp":case"onMouseUpCapture":case"onMouseEnter":(r=!r.disabled)||(e=e.type,r=!(e==="button"||e==="input"||e==="select"||e==="textarea")),e=!r;break e;default:e=!1}if(e)return null;if(n&&typeof n!="function")throw Error(S(231,t,typeof n));return n}var Ki=!1;if(lt)try{en={},Object.defineProperty(en,"passive",{get:function(){Ki=!0}}),window.addEventListener("test",en,en),window.removeEventListener("test",en,en)}catch{Ki=!1}var en;function Gd(e,t,n,r,a,i,l,o,s){var c=Array.prototype.slice.call(arguments,3);try{t.apply(n,c)}catch(m){this.onError(m)}}var Gn=!1,da=null,pa=!1,Xi=null,Kd={onError:function(e){Gn=!0,da=e}};function Xd(e,t,n,r,a,i,l,o,s){Gn=!1,da=null,Gd.apply(Kd,arguments)}function qd(e,t,n,r,a,i,l,o,s){if(Xd.apply(this,arguments),Gn){if(Gn){var c=da;Gn=!1,da=null}else throw Error(S(198));pa||(pa=!0,Xi=c)}}function Zt(e){var t=e,n=e;if(e.alternate)for(;t.return;)t=t.return;else{e=t;do t=e,t.flags&4098&&(n=t.return),e=t.return;while(e)}return t.tag===3?n:null}function Eu(e){if(e.tag===13){var t=e.memoizedState;if(t===null&&(e=e.alternate,e!==null&&(t=e.memoizedState)),t!==null)return t.dehydrated}return null}function ss(e){if(Zt(e)!==e)throw Error(S(188))}function Zd(e){var t=e.alternate;if(!t){if(t=Zt(e),t===null)throw Error(S(188));return t!==e?null:e}for(var n=e,r=t;;){var a=n.return;if(a===null)break;var i=a.alternate;if(i===null){if(r=a.return,r!==null){n=r;continue}break}if(a.child===i.child){for(i=a.child;i;){if(i===n)return ss(a),e;if(i===r)return ss(a),t;i=i.sibling}throw Error(S(188))}if(n.return!==r.return)n=a,r=i;else{for(var l=!1,o=a.child;o;){if(o===n){l=!0,n=a,r=i;break}if(o===r){l=!0,r=a,n=i;break}o=o.sibling}if(!l){for(o=i.child;o;){if(o===n){l=!0,n=i,r=a;break}if(o===r){l=!0,r=i,n=a;break}o=o.sibling}if(!l)throw Error(S(189))}}if(n.alternate!==r)throw Error(S(190))}if(n.tag!==3)throw Error(S(188));return n.stateNode.current===n?e:t}function Cu(e){return e=Zd(e),e!==null?_u(e):null}function _u(e){if(e.tag===5||e.tag===6)return e;for(e=e.child;e!==null;){var t=_u(e);if(t!==null)return t;e=e.sibling}return null}var Pu=ze.unstable_scheduleCallback,us=ze.unstable_cancelCallback,Jd=ze.unstable_shouldYield,ep=ze.unstable_requestPaint,X=ze.unstable_now,tp=ze.unstable_getCurrentPriorityLevel,Ol=ze.unstable_ImmediatePriority,Nu=ze.unstable_UserBlockingPriority,fa=ze.unstable_NormalPriority,np=ze.unstable_LowPriority,zu=ze.unstable_IdlePriority,Oa=null,Ze=null;function rp(e){if(Ze&&typeof Ze.onCommitFiberRoot=="function")try{Ze.onCommitFiberRoot(Oa,e,void 0,(e.current.flags&128)===128)}catch{}}var He=Math.clz32?Math.clz32:lp,ap=Math.log,ip=Math.LN2;function lp(e){return e>>>=0,e===0?32:31-(ap(e)/ip|0)|0}var Ar=64,jr=4194304;function Wn(e){switch(e&-e){case 1:return 1;case 2:return 2;case 4:return 4;case 8:return 8;case 16:return 16;case 32:return 32;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return e&4194240;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return e&130023424;case 134217728:return 134217728;case 268435456:return 268435456;case 536870912:return 536870912;case 1073741824:return 1073741824;default:return e}}function ma(e,t){var n=e.pendingLanes;if(n===0)return 0;var r=0,a=e.suspendedLanes,i=e.pingedLanes,l=n&268435455;if(l!==0){var o=l&~a;o!==0?r=Wn(o):(i&=l,i!==0&&(r=Wn(i)))}else l=n&~a,l!==0?r=Wn(l):i!==0&&(r=Wn(i));if(r===0)return 0;if(t!==0&&t!==r&&!(t&a)&&(a=r&-r,i=t&-t,a>=i||a===16&&(i&4194240)!==0))return t;if(r&4&&(r|=n&16),t=e.entangledLanes,t!==0)for(e=e.entanglements,t&=r;0<t;)n=31-He(t),a=1<<n,r|=e[n],t&=~a;return r}function op(e,t){switch(e){case 1:case 2:case 4:return t+250;case 8:case 16:case 32:case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return t+5e3;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return-1;case 134217728:case 268435456:case 536870912:case 1073741824:return-1;default:return-1}}function sp(e,t){for(var n=e.suspendedLanes,r=e.pingedLanes,a=e.expirationTimes,i=e.pendingLanes;0<i;){var l=31-He(i),o=1<<l,s=a[l];s===-1?(!(o&n)||o&r)&&(a[l]=op(o,t)):s<=t&&(e.expiredLanes|=o),i&=~o}}function qi(e){return e=e.pendingLanes&-1073741825,e!==0?e:e&1073741824?1073741824:0}function Ru(){var e=Ar;return Ar<<=1,!(Ar&4194240)&&(Ar=64),e}function yi(e){for(var t=[],n=0;31>n;n++)t.push(e);return t}function xr(e,t,n){e.pendingLanes|=t,t!==536870912&&(e.suspendedLanes=0,e.pingedLanes=0),e=e.eventTimes,t=31-He(t),e[t]=n}function up(e,t){var n=e.pendingLanes&~t;e.pendingLanes=t,e.suspendedLanes=0,e.pingedLanes=0,e.expiredLanes&=t,e.mutableReadLanes&=t,e.entangledLanes&=t,t=e.entanglements;var r=e.eventTimes;for(e=e.expirationTimes;0<n;){var a=31-He(n),i=1<<a;t[a]=0,r[a]=-1,e[a]=-1,n&=~i}}function Fl(e,t){var n=e.entangledLanes|=t;for(e=e.entanglements;n;){var r=31-He(n),a=1<<r;a&t|e[r]&t&&(e[r]|=t),n&=~a}}var M=0;function Tu(e){return e&=-e,1<e?4<e?e&268435455?16:536870912:4:1}var bu,Il,Lu,Du,Ou,Zi=!1,Ur=[],Et=null,Ct=null,_t=null,ir=new Map,lr=new Map,xt=[],cp="mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset submit".split(" ");function cs(e,t){switch(e){case"focusin":case"focusout":Et=null;break;case"dragenter":case"dragleave":Ct=null;break;case"mouseover":case"mouseout":_t=null;break;case"pointerover":case"pointerout":ir.delete(t.pointerId);break;case"gotpointercapture":case"lostpointercapture":lr.delete(t.pointerId)}}function In(e,t,n,r,a,i){return e===null||e.nativeEvent!==i?(e={blockedOn:t,domEventName:n,eventSystemFlags:r,nativeEvent:i,targetContainers:[a]},t!==null&&(t=kr(t),t!==null&&Il(t)),e):(e.eventSystemFlags|=r,t=e.targetContainers,a!==null&&t.indexOf(a)===-1&&t.push(a),e)}function dp(e,t,n,r,a){switch(t){case"focusin":return Et=In(Et,e,t,n,r,a),!0;case"dragenter":return Ct=In(Ct,e,t,n,r,a),!0;case"mouseover":return _t=In(_t,e,t,n,r,a),!0;case"pointerover":var i=a.pointerId;return ir.set(i,In(ir.get(i)||null,e,t,n,r,a)),!0;case"gotpointercapture":return i=a.pointerId,lr.set(i,In(lr.get(i)||null,e,t,n,r,a)),!0}return!1}function Fu(e){var t=Bt(e.target);if(t!==null){var n=Zt(t);if(n!==null){if(t=n.tag,t===13){if(t=Eu(n),t!==null){e.blockedOn=t,Ou(e.priority,function(){Lu(n)});return}}else if(t===3&&n.stateNode.current.memoizedState.isDehydrated){e.blockedOn=n.tag===3?n.stateNode.containerInfo:null;return}}}e.blockedOn=null}function ea(e){if(e.blockedOn!==null)return!1;for(var t=e.targetContainers;0<t.length;){var n=Ji(e.domEventName,e.eventSystemFlags,t[0],e.nativeEvent);if(n===null){n=e.nativeEvent;var r=new n.constructor(n.type,n);Yi=r,n.target.dispatchEvent(r),Yi=null}else return t=kr(n),t!==null&&Il(t),e.blockedOn=n,!1;t.shift()}return!0}function ds(e,t,n){ea(e)&&n.delete(t)}function pp(){Zi=!1,Et!==null&&ea(Et)&&(Et=null),Ct!==null&&ea(Ct)&&(Ct=null),_t!==null&&ea(_t)&&(_t=null),ir.forEach(ds),lr.forEach(ds)}function Mn(e,t){e.blockedOn===t&&(e.blockedOn=null,Zi||(Zi=!0,ze.unstable_scheduleCallback(ze.unstable_NormalPriority,pp)))}function or(e){function t(a){return Mn(a,e)}if(0<Ur.length){Mn(Ur[0],e);for(var n=1;n<Ur.length;n++){var r=Ur[n];r.blockedOn===e&&(r.blockedOn=null)}}for(Et!==null&&Mn(Et,e),Ct!==null&&Mn(Ct,e),_t!==null&&Mn(_t,e),ir.forEach(t),lr.forEach(t),n=0;n<xt.length;n++)r=xt[n],r.blockedOn===e&&(r.blockedOn=null);for(;0<xt.length&&(n=xt[0],n.blockedOn===null);)Fu(n),n.blockedOn===null&&xt.shift()}var vn=ct.ReactCurrentBatchConfig,ga=!0;function fp(e,t,n,r){var a=M,i=vn.transition;vn.transition=null;try{M=1,Ml(e,t,n,r)}finally{M=a,vn.transition=i}}function mp(e,t,n,r){var a=M,i=vn.transition;vn.transition=null;try{M=4,Ml(e,t,n,r)}finally{M=a,vn.transition=i}}function Ml(e,t,n,r){if(ga){var a=Ji(e,t,n,r);if(a===null)Ci(e,t,r,ha,n),cs(e,r);else if(dp(a,e,t,n,r))r.stopPropagation();else if(cs(e,r),t&4&&-1<cp.indexOf(e)){for(;a!==null;){var i=kr(a);if(i!==null&&bu(i),i=Ji(e,t,n,r),i===null&&Ci(e,t,r,ha,n),i===a)break;a=i}a!==null&&r.stopPropagation()}else Ci(e,t,r,null,n)}}var ha=null;function Ji(e,t,n,r){if(ha=null,e=Dl(r),e=Bt(e),e!==null)if(t=Zt(e),t===null)e=null;else if(n=t.tag,n===13){if(e=Eu(t),e!==null)return e;e=null}else if(n===3){if(t.stateNode.current.memoizedState.isDehydrated)return t.tag===3?t.stateNode.containerInfo:null;e=null}else t!==e&&(e=null);return ha=e,null}function Iu(e){switch(e){case"cancel":case"click":case"close":case"contextmenu":case"copy":case"cut":case"auxclick":case"dblclick":case"dragend":case"dragstart":case"drop":case"focusin":case"focusout":case"input":case"invalid":case"keydown":case"keypress":case"keyup":case"mousedown":case"mouseup":case"paste":case"pause":case"play":case"pointercancel":case"pointerdown":case"pointerup":case"ratechange":case"reset":case"resize":case"seeked":case"submit":case"touchcancel":case"touchend":case"touchstart":case"volumechange":case"change":case"selectionchange":case"textInput":case"compositionstart":case"compositionend":case"compositionupdate":case"beforeblur":case"afterblur":case"beforeinput":case"blur":case"fullscreenchange":case"focus":case"hashchange":case"popstate":case"select":case"selectstart":return 1;case"drag":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"mousemove":case"mouseout":case"mouseover":case"pointermove":case"pointerout":case"pointerover":case"scroll":case"toggle":case"touchmove":case"wheel":case"mouseenter":case"mouseleave":case"pointerenter":case"pointerleave":return 4;case"message":switch(tp()){case Ol:return 1;case Nu:return 4;case fa:case np:return 16;case zu:return 536870912;default:return 16}default:return 16}}var kt=null,Al=null,ta=null;function Mu(){if(ta)return ta;var e,t=Al,n=t.length,r,a="value"in kt?kt.value:kt.textContent,i=a.length;for(e=0;e<n&&t[e]===a[e];e++);var l=n-e;for(r=1;r<=l&&t[n-r]===a[i-r];r++);return ta=a.slice(e,1<r?1-r:void 0)}function na(e){var t=e.keyCode;return"charCode"in e?(e=e.charCode,e===0&&t===13&&(e=13)):e=t,e===10&&(e=13),32<=e||e===13?e:0}function Br(){return!0}function ps(){return!1}function Re(e){function t(n,r,a,i,l){this._reactName=n,this._targetInst=a,this.type=r,this.nativeEvent=i,this.target=l,this.currentTarget=null;for(var o in e)e.hasOwnProperty(o)&&(n=e[o],this[o]=n?n(i):i[o]);return this.isDefaultPrevented=(i.defaultPrevented!=null?i.defaultPrevented:i.returnValue===!1)?Br:ps,this.isPropagationStopped=ps,this}return Y(t.prototype,{preventDefault:function(){this.defaultPrevented=!0;var n=this.nativeEvent;n&&(n.preventDefault?n.preventDefault():typeof n.returnValue!="unknown"&&(n.returnValue=!1),this.isDefaultPrevented=Br)},stopPropagation:function(){var n=this.nativeEvent;n&&(n.stopPropagation?n.stopPropagation():typeof n.cancelBubble!="unknown"&&(n.cancelBubble=!0),this.isPropagationStopped=Br)},persist:function(){},isPersistent:Br}),t}var zn={eventPhase:0,bubbles:0,cancelable:0,timeStamp:function(e){return e.timeStamp||Date.now()},defaultPrevented:0,isTrusted:0},jl=Re(zn),wr=Y({},zn,{view:0,detail:0}),gp=Re(wr),vi,xi,An,Fa=Y({},wr,{screenX:0,screenY:0,clientX:0,clientY:0,pageX:0,pageY:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,getModifierState:Ul,button:0,buttons:0,relatedTarget:function(e){return e.relatedTarget===void 0?e.fromElement===e.srcElement?e.toElement:e.fromElement:e.relatedTarget},movementX:function(e){return"movementX"in e?e.movementX:(e!==An&&(An&&e.type==="mousemove"?(vi=e.screenX-An.screenX,xi=e.screenY-An.screenY):xi=vi=0,An=e),vi)},movementY:function(e){return"movementY"in e?e.movementY:xi}}),fs=Re(Fa),hp=Y({},Fa,{dataTransfer:0}),yp=Re(hp),vp=Y({},wr,{relatedTarget:0}),wi=Re(vp),xp=Y({},zn,{animationName:0,elapsedTime:0,pseudoElement:0}),wp=Re(xp),kp=Y({},zn,{clipboardData:function(e){return"clipboardData"in e?e.clipboardData:window.clipboardData}}),Sp=Re(kp),Ep=Y({},zn,{data:0}),ms=Re(Ep),Cp={Esc:"Escape",Spacebar:" ",Left:"ArrowLeft",Up:"ArrowUp",Right:"ArrowRight",Down:"ArrowDown",Del:"Delete",Win:"OS",Menu:"ContextMenu",Apps:"ContextMenu",Scroll:"ScrollLock",MozPrintableKey:"Unidentified"},_p={8:"Backspace",9:"Tab",12:"Clear",13:"Enter",16:"Shift",17:"Control",18:"Alt",19:"Pause",20:"CapsLock",27:"Escape",32:" ",33:"PageUp",34:"PageDown",35:"End",36:"Home",37:"ArrowLeft",38:"ArrowUp",39:"ArrowRight",40:"ArrowDown",45:"Insert",46:"Delete",112:"F1",113:"F2",114:"F3",115:"F4",116:"F5",117:"F6",118:"F7",119:"F8",120:"F9",121:"F10",122:"F11",123:"F12",144:"NumLock",145:"ScrollLock",224:"Meta"},Pp={Alt:"altKey",Control:"ctrlKey",Meta:"metaKey",Shift:"shiftKey"};function Np(e){var t=this.nativeEvent;return t.getModifierState?t.getModifierState(e):(e=Pp[e])?!!t[e]:!1}function Ul(){return Np}var zp=Y({},wr,{key:function(e){if(e.key){var t=Cp[e.key]||e.key;if(t!=="Unidentified")return t}return e.type==="keypress"?(e=na(e),e===13?"Enter":String.fromCharCode(e)):e.type==="keydown"||e.type==="keyup"?_p[e.keyCode]||"Unidentified":""},code:0,location:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,repeat:0,locale:0,getModifierState:Ul,charCode:function(e){return e.type==="keypress"?na(e):0},keyCode:function(e){return e.type==="keydown"||e.type==="keyup"?e.keyCode:0},which:function(e){return e.type==="keypress"?na(e):e.type==="keydown"||e.type==="keyup"?e.keyCode:0}}),Rp=Re(zp),Tp=Y({},Fa,{pointerId:0,width:0,height:0,pressure:0,tangentialPressure:0,tiltX:0,tiltY:0,twist:0,pointerType:0,isPrimary:0}),gs=Re(Tp),bp=Y({},wr,{touches:0,targetTouches:0,changedTouches:0,altKey:0,metaKey:0,ctrlKey:0,shiftKey:0,getModifierState:Ul}),Lp=Re(bp),Dp=Y({},zn,{propertyName:0,elapsedTime:0,pseudoElement:0}),Op=Re(Dp),Fp=Y({},Fa,{deltaX:function(e){return"deltaX"in e?e.deltaX:"wheelDeltaX"in e?-e.wheelDeltaX:0},deltaY:function(e){return"deltaY"in e?e.deltaY:"wheelDeltaY"in e?-e.wheelDeltaY:"wheelDelta"in e?-e.wheelDelta:0},deltaZ:0,deltaMode:0}),Ip=Re(Fp),Mp=[9,13,27,32],Bl=lt&&"CompositionEvent"in window,Kn=null;lt&&"documentMode"in document&&(Kn=document.documentMode);var Ap=lt&&"TextEvent"in window&&!Kn,Au=lt&&(!Bl||Kn&&8<Kn&&11>=Kn),hs=" ",ys=!1;function ju(e,t){switch(e){case"keyup":return Mp.indexOf(t.keyCode)!==-1;case"keydown":return t.keyCode!==229;case"keypress":case"mousedown":case"focusout":return!0;default:return!1}}function Uu(e){return e=e.detail,typeof e=="object"&&"data"in e?e.data:null}var an=!1;function jp(e,t){switch(e){case"compositionend":return Uu(t);case"keypress":return t.which!==32?null:(ys=!0,hs);case"textInput":return e=t.data,e===hs&&ys?null:e;default:return null}}function Up(e,t){if(an)return e==="compositionend"||!Bl&&ju(e,t)?(e=Mu(),ta=Al=kt=null,an=!1,e):null;switch(e){case"paste":return null;case"keypress":if(!(t.ctrlKey||t.altKey||t.metaKey)||t.ctrlKey&&t.altKey){if(t.char&&1<t.char.length)return t.char;if(t.which)return String.fromCharCode(t.which)}return null;case"compositionend":return Au&&t.locale!=="ko"?null:t.data;default:return null}}var Bp={color:!0,date:!0,datetime:!0,"datetime-local":!0,email:!0,month:!0,number:!0,password:!0,range:!0,search:!0,tel:!0,text:!0,time:!0,url:!0,week:!0};function vs(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t==="input"?!!Bp[e.type]:t==="textarea"}function Bu(e,t,n,r){vu(r),t=ya(t,"onChange"),0<t.length&&(n=new jl("onChange","change",null,n,r),e.push({event:n,listeners:t}))}var Xn=null,sr=null;function Vp(e){Zu(e,0)}function Ia(e){var t=sn(e);if(du(t))return e}function Hp(e,t){if(e==="change")return t}var Vu=!1;lt&&(lt?(Hr="oninput"in document,Hr||(ki=document.createElement("div"),ki.setAttribute("oninput","return;"),Hr=typeof ki.oninput=="function"),Vr=Hr):Vr=!1,Vu=Vr&&(!document.documentMode||9<document.documentMode));var Vr,Hr,ki;function xs(){Xn&&(Xn.detachEvent("onpropertychange",Hu),sr=Xn=null)}function Hu(e){if(e.propertyName==="value"&&Ia(sr)){var t=[];Bu(t,sr,e,Dl(e)),Su(Vp,t)}}function $p(e,t,n){e==="focusin"?(xs(),Xn=t,sr=n,Xn.attachEvent("onpropertychange",Hu)):e==="focusout"&&xs()}function Wp(e){if(e==="selectionchange"||e==="keyup"||e==="keydown")return Ia(sr)}function Qp(e,t){if(e==="click")return Ia(t)}function Yp(e,t){if(e==="input"||e==="change")return Ia(t)}function Gp(e,t){return e===t&&(e!==0||1/e===1/t)||e!==e&&t!==t}var We=typeof Object.is=="function"?Object.is:Gp;function ur(e,t){if(We(e,t))return!0;if(typeof e!="object"||e===null||typeof t!="object"||t===null)return!1;var n=Object.keys(e),r=Object.keys(t);if(n.length!==r.length)return!1;for(r=0;r<n.length;r++){var a=n[r];if(!Fi.call(t,a)||!We(e[a],t[a]))return!1}return!0}function ws(e){for(;e&&e.firstChild;)e=e.firstChild;return e}function ks(e,t){var n=ws(e);e=0;for(var r;n;){if(n.nodeType===3){if(r=e+n.textContent.length,e<=t&&r>=t)return{node:n,offset:t-e};e=r}e:{for(;n;){if(n.nextSibling){n=n.nextSibling;break e}n=n.parentNode}n=void 0}n=ws(n)}}function $u(e,t){return e&&t?e===t?!0:e&&e.nodeType===3?!1:t&&t.nodeType===3?$u(e,t.parentNode):"contains"in e?e.contains(t):e.compareDocumentPosition?!!(e.compareDocumentPosition(t)&16):!1:!1}function Wu(){for(var e=window,t=ca();t instanceof e.HTMLIFrameElement;){try{var n=typeof t.contentWindow.location.href=="string"}catch{n=!1}if(n)e=t.contentWindow;else break;t=ca(e.document)}return t}function Vl(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t&&(t==="input"&&(e.type==="text"||e.type==="search"||e.type==="tel"||e.type==="url"||e.type==="password")||t==="textarea"||e.contentEditable==="true")}function Kp(e){var t=Wu(),n=e.focusedElem,r=e.selectionRange;if(t!==n&&n&&n.ownerDocument&&$u(n.ownerDocument.documentElement,n)){if(r!==null&&Vl(n)){if(t=r.start,e=r.end,e===void 0&&(e=t),"selectionStart"in n)n.selectionStart=t,n.selectionEnd=Math.min(e,n.value.length);else if(e=(t=n.ownerDocument||document)&&t.defaultView||window,e.getSelection){e=e.getSelection();var a=n.textContent.length,i=Math.min(r.start,a);r=r.end===void 0?i:Math.min(r.end,a),!e.extend&&i>r&&(a=r,r=i,i=a),a=ks(n,i);var l=ks(n,r);a&&l&&(e.rangeCount!==1||e.anchorNode!==a.node||e.anchorOffset!==a.offset||e.focusNode!==l.node||e.focusOffset!==l.offset)&&(t=t.createRange(),t.setStart(a.node,a.offset),e.removeAllRanges(),i>r?(e.addRange(t),e.extend(l.node,l.offset)):(t.setEnd(l.node,l.offset),e.addRange(t)))}}for(t=[],e=n;e=e.parentNode;)e.nodeType===1&&t.push({element:e,left:e.scrollLeft,top:e.scrollTop});for(typeof n.focus=="function"&&n.focus(),n=0;n<t.length;n++)e=t[n],e.element.scrollLeft=e.left,e.element.scrollTop=e.top}}var Xp=lt&&"documentMode"in document&&11>=document.documentMode,ln=null,el=null,qn=null,tl=!1;function Ss(e,t,n){var r=n.window===n?n.document:n.nodeType===9?n:n.ownerDocument;tl||ln==null||ln!==ca(r)||(r=ln,"selectionStart"in r&&Vl(r)?r={start:r.selectionStart,end:r.selectionEnd}:(r=(r.ownerDocument&&r.ownerDocument.defaultView||window).getSelection(),r={anchorNode:r.anchorNode,anchorOffset:r.anchorOffset,focusNode:r.focusNode,focusOffset:r.focusOffset}),qn&&ur(qn,r)||(qn=r,r=ya(el,"onSelect"),0<r.length&&(t=new jl("onSelect","select",null,t,n),e.push({event:t,listeners:r}),t.target=ln)))}function $r(e,t){var n={};return n[e.toLowerCase()]=t.toLowerCase(),n["Webkit"+e]="webkit"+t,n["Moz"+e]="moz"+t,n}var on={animationend:$r("Animation","AnimationEnd"),animationiteration:$r("Animation","AnimationIteration"),animationstart:$r("Animation","AnimationStart"),transitionend:$r("Transition","TransitionEnd")},Si={},Qu={};lt&&(Qu=document.createElement("div").style,"AnimationEvent"in window||(delete on.animationend.animation,delete on.animationiteration.animation,delete on.animationstart.animation),"TransitionEvent"in window||delete on.transitionend.transition);function Ma(e){if(Si[e])return Si[e];if(!on[e])return e;var t=on[e],n;for(n in t)if(t.hasOwnProperty(n)&&n in Qu)return Si[e]=t[n];return e}var Yu=Ma("animationend"),Gu=Ma("animationiteration"),Ku=Ma("animationstart"),Xu=Ma("transitionend"),qu=new Map,Es="abort auxClick cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll toggle touchMove waiting wheel".split(" ");function Dt(e,t){qu.set(e,t),qt(t,[e])}for(Wr=0;Wr<Es.length;Wr++)Qr=Es[Wr],Cs=Qr.toLowerCase(),_s=Qr[0].toUpperCase()+Qr.slice(1),Dt(Cs,"on"+_s);var Qr,Cs,_s,Wr;Dt(Yu,"onAnimationEnd");Dt(Gu,"onAnimationIteration");Dt(Ku,"onAnimationStart");Dt("dblclick","onDoubleClick");Dt("focusin","onFocus");Dt("focusout","onBlur");Dt(Xu,"onTransitionEnd");kn("onMouseEnter",["mouseout","mouseover"]);kn("onMouseLeave",["mouseout","mouseover"]);kn("onPointerEnter",["pointerout","pointerover"]);kn("onPointerLeave",["pointerout","pointerover"]);qt("onChange","change click focusin focusout input keydown keyup selectionchange".split(" "));qt("onSelect","focusout contextmenu dragend focusin keydown keyup mousedown mouseup selectionchange".split(" "));qt("onBeforeInput",["compositionend","keypress","textInput","paste"]);qt("onCompositionEnd","compositionend focusout keydown keypress keyup mousedown".split(" "));qt("onCompositionStart","compositionstart focusout keydown keypress keyup mousedown".split(" "));qt("onCompositionUpdate","compositionupdate focusout keydown keypress keyup mousedown".split(" "));var Qn="abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting".split(" "),qp=new Set("cancel close invalid load scroll toggle".split(" ").concat(Qn));function Ps(e,t,n){var r=e.type||"unknown-event";e.currentTarget=n,qd(r,t,void 0,e),e.currentTarget=null}function Zu(e,t){t=(t&4)!==0;for(var n=0;n<e.length;n++){var r=e[n],a=r.event;r=r.listeners;e:{var i=void 0;if(t)for(var l=r.length-1;0<=l;l--){var o=r[l],s=o.instance,c=o.currentTarget;if(o=o.listener,s!==i&&a.isPropagationStopped())break e;Ps(a,o,c),i=s}else for(l=0;l<r.length;l++){if(o=r[l],s=o.instance,c=o.currentTarget,o=o.listener,s!==i&&a.isPropagationStopped())break e;Ps(a,o,c),i=s}}}if(pa)throw e=Xi,pa=!1,Xi=null,e}function V(e,t){var n=t[ll];n===void 0&&(n=t[ll]=new Set);var r=e+"__bubble";n.has(r)||(Ju(t,e,2,!1),n.add(r))}function Ei(e,t,n){var r=0;t&&(r|=4),Ju(n,e,r,t)}var Yr="_reactListening"+Math.random().toString(36).slice(2);function cr(e){if(!e[Yr]){e[Yr]=!0,lu.forEach(function(n){n!=="selectionchange"&&(qp.has(n)||Ei(n,!1,e),Ei(n,!0,e))});var t=e.nodeType===9?e:e.ownerDocument;t===null||t[Yr]||(t[Yr]=!0,Ei("selectionchange",!1,t))}}function Ju(e,t,n,r){switch(Iu(t)){case 1:var a=fp;break;case 4:a=mp;break;default:a=Ml}n=a.bind(null,t,n,e),a=void 0,!Ki||t!=="touchstart"&&t!=="touchmove"&&t!=="wheel"||(a=!0),r?a!==void 0?e.addEventListener(t,n,{capture:!0,passive:a}):e.addEventListener(t,n,!0):a!==void 0?e.addEventListener(t,n,{passive:a}):e.addEventListener(t,n,!1)}function Ci(e,t,n,r,a){var i=r;if(!(t&1)&&!(t&2)&&r!==null)e:for(;;){if(r===null)return;var l=r.tag;if(l===3||l===4){var o=r.stateNode.containerInfo;if(o===a||o.nodeType===8&&o.parentNode===a)break;if(l===4)for(l=r.return;l!==null;){var s=l.tag;if((s===3||s===4)&&(s=l.stateNode.containerInfo,s===a||s.nodeType===8&&s.parentNode===a))return;l=l.return}for(;o!==null;){if(l=Bt(o),l===null)return;if(s=l.tag,s===5||s===6){r=i=l;continue e}o=o.parentNode}}r=r.return}Su(function(){var c=i,m=Dl(n),f=[];e:{var g=qu.get(e);if(g!==void 0){var y=jl,k=e;switch(e){case"keypress":if(na(n)===0)break e;case"keydown":case"keyup":y=Rp;break;case"focusin":k="focus",y=wi;break;case"focusout":k="blur",y=wi;break;case"beforeblur":case"afterblur":y=wi;break;case"click":if(n.button===2)break e;case"auxclick":case"dblclick":case"mousedown":case"mousemove":case"mouseup":case"mouseout":case"mouseover":case"contextmenu":y=fs;break;case"drag":case"dragend":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"dragstart":case"drop":y=yp;break;case"touchcancel":case"touchend":case"touchmove":case"touchstart":y=Lp;break;case Yu:case Gu:case Ku:y=wp;break;case Xu:y=Op;break;case"scroll":y=gp;break;case"wheel":y=Ip;break;case"copy":case"cut":case"paste":y=Sp;break;case"gotpointercapture":case"lostpointercapture":case"pointercancel":case"pointerdown":case"pointermove":case"pointerout":case"pointerover":case"pointerup":y=gs}var x=(t&4)!==0,P=!x&&e==="scroll",d=x?g!==null?g+"Capture":null:g;x=[];for(var u=c,p;u!==null;){p=u;var h=p.stateNode;if(p.tag===5&&h!==null&&(p=h,d!==null&&(h=ar(u,d),h!=null&&x.push(dr(u,h,p)))),P)break;u=u.return}0<x.length&&(g=new y(g,k,null,n,m),f.push({event:g,listeners:x}))}}if(!(t&7)){e:{if(g=e==="mouseover"||e==="pointerover",y=e==="mouseout"||e==="pointerout",g&&n!==Yi&&(k=n.relatedTarget||n.fromElement)&&(Bt(k)||k[ot]))break e;if((y||g)&&(g=m.window===m?m:(g=m.ownerDocument)?g.defaultView||g.parentWindow:window,y?(k=n.relatedTarget||n.toElement,y=c,k=k?Bt(k):null,k!==null&&(P=Zt(k),k!==P||k.tag!==5&&k.tag!==6)&&(k=null)):(y=null,k=c),y!==k)){if(x=fs,h="onMouseLeave",d="onMouseEnter",u="mouse",(e==="pointerout"||e==="pointerover")&&(x=gs,h="onPointerLeave",d="onPointerEnter",u="pointer"),P=y==null?g:sn(y),p=k==null?g:sn(k),g=new x(h,u+"leave",y,n,m),g.target=P,g.relatedTarget=p,h=null,Bt(m)===c&&(x=new x(d,u+"enter",k,n,m),x.target=p,x.relatedTarget=P,h=x),P=h,y&&k)t:{for(x=y,d=k,u=0,p=x;p;p=tn(p))u++;for(p=0,h=d;h;h=tn(h))p++;for(;0<u-p;)x=tn(x),u--;for(;0<p-u;)d=tn(d),p--;for(;u--;){if(x===d||d!==null&&x===d.alternate)break t;x=tn(x),d=tn(d)}x=null}else x=null;y!==null&&Ns(f,g,y,x,!1),k!==null&&P!==null&&Ns(f,P,k,x,!0)}}e:{if(g=c?sn(c):window,y=g.nodeName&&g.nodeName.toLowerCase(),y==="select"||y==="input"&&g.type==="file")var v=Hp;else if(vs(g))if(Vu)v=Yp;else{v=Wp;var w=$p}else(y=g.nodeName)&&y.toLowerCase()==="input"&&(g.type==="checkbox"||g.type==="radio")&&(v=Qp);if(v&&(v=v(e,c))){Bu(f,v,n,m);break e}w&&w(e,g,c),e==="focusout"&&(w=g._wrapperState)&&w.controlled&&g.type==="number"&&Vi(g,"number",g.value)}switch(w=c?sn(c):window,e){case"focusin":(vs(w)||w.contentEditable==="true")&&(ln=w,el=c,qn=null);break;case"focusout":qn=el=ln=null;break;case"mousedown":tl=!0;break;case"contextmenu":case"mouseup":case"dragend":tl=!1,Ss(f,n,m);break;case"selectionchange":if(Xp)break;case"keydown":case"keyup":Ss(f,n,m)}var E;if(Bl)e:{switch(e){case"compositionstart":var C="onCompositionStart";break e;case"compositionend":C="onCompositionEnd";break e;case"compositionupdate":C="onCompositionUpdate";break e}C=void 0}else an?ju(e,n)&&(C="onCompositionEnd"):e==="keydown"&&n.keyCode===229&&(C="onCompositionStart");C&&(Au&&n.locale!=="ko"&&(an||C!=="onCompositionStart"?C==="onCompositionEnd"&&an&&(E=Mu()):(kt=m,Al="value"in kt?kt.value:kt.textContent,an=!0)),w=ya(c,C),0<w.length&&(C=new ms(C,e,null,n,m),f.push({event:C,listeners:w}),E?C.data=E:(E=Uu(n),E!==null&&(C.data=E)))),(E=Ap?jp(e,n):Up(e,n))&&(c=ya(c,"onBeforeInput"),0<c.length&&(m=new ms("onBeforeInput","beforeinput",null,n,m),f.push({event:m,listeners:c}),m.data=E))}Zu(f,t)})}function dr(e,t,n){return{instance:e,listener:t,currentTarget:n}}function ya(e,t){for(var n=t+"Capture",r=[];e!==null;){var a=e,i=a.stateNode;a.tag===5&&i!==null&&(a=i,i=ar(e,n),i!=null&&r.unshift(dr(e,i,a)),i=ar(e,t),i!=null&&r.push(dr(e,i,a))),e=e.return}return r}function tn(e){if(e===null)return null;do e=e.return;while(e&&e.tag!==5);return e||null}function Ns(e,t,n,r,a){for(var i=t._reactName,l=[];n!==null&&n!==r;){var o=n,s=o.alternate,c=o.stateNode;if(s!==null&&s===r)break;o.tag===5&&c!==null&&(o=c,a?(s=ar(n,i),s!=null&&l.unshift(dr(n,s,o))):a||(s=ar(n,i),s!=null&&l.push(dr(n,s,o)))),n=n.return}l.length!==0&&e.push({event:t,listeners:l})}var Zp=/\r\n?/g,Jp=/\u0000|\uFFFD/g;function zs(e){return(typeof e=="string"?e:""+e).replace(Zp,`
`).replace(Jp,"")}function Gr(e,t,n){if(t=zs(t),zs(e)!==t&&n)throw Error(S(425))}function va(){}var nl=null,rl=null;function al(e,t){return e==="textarea"||e==="noscript"||typeof t.children=="string"||typeof t.children=="number"||typeof t.dangerouslySetInnerHTML=="object"&&t.dangerouslySetInnerHTML!==null&&t.dangerouslySetInnerHTML.__html!=null}var il=typeof setTimeout=="function"?setTimeout:void 0,ef=typeof clearTimeout=="function"?clearTimeout:void 0,Rs=typeof Promise=="function"?Promise:void 0,tf=typeof queueMicrotask=="function"?queueMicrotask:typeof Rs<"u"?function(e){return Rs.resolve(null).then(e).catch(nf)}:il;function nf(e){setTimeout(function(){throw e})}function _i(e,t){var n=t,r=0;do{var a=n.nextSibling;if(e.removeChild(n),a&&a.nodeType===8)if(n=a.data,n==="/$"){if(r===0){e.removeChild(a),or(t);return}r--}else n!=="$"&&n!=="$?"&&n!=="$!"||r++;n=a}while(n);or(t)}function Pt(e){for(;e!=null;e=e.nextSibling){var t=e.nodeType;if(t===1||t===3)break;if(t===8){if(t=e.data,t==="$"||t==="$!"||t==="$?")break;if(t==="/$")return null}}return e}function Ts(e){e=e.previousSibling;for(var t=0;e;){if(e.nodeType===8){var n=e.data;if(n==="$"||n==="$!"||n==="$?"){if(t===0)return e;t--}else n==="/$"&&t++}e=e.previousSibling}return null}var Rn=Math.random().toString(36).slice(2),qe="__reactFiber$"+Rn,pr="__reactProps$"+Rn,ot="__reactContainer$"+Rn,ll="__reactEvents$"+Rn,rf="__reactListeners$"+Rn,af="__reactHandles$"+Rn;function Bt(e){var t=e[qe];if(t)return t;for(var n=e.parentNode;n;){if(t=n[ot]||n[qe]){if(n=t.alternate,t.child!==null||n!==null&&n.child!==null)for(e=Ts(e);e!==null;){if(n=e[qe])return n;e=Ts(e)}return t}e=n,n=e.parentNode}return null}function kr(e){return e=e[qe]||e[ot],!e||e.tag!==5&&e.tag!==6&&e.tag!==13&&e.tag!==3?null:e}function sn(e){if(e.tag===5||e.tag===6)return e.stateNode;throw Error(S(33))}function Aa(e){return e[pr]||null}var ol=[],un=-1;function Ot(e){return{current:e}}function H(e){0>un||(e.current=ol[un],ol[un]=null,un--)}function B(e,t){un++,ol[un]=e.current,e.current=t}var Lt={},fe=Ot(Lt),Se=Ot(!1),Qt=Lt;function Sn(e,t){var n=e.type.contextTypes;if(!n)return Lt;var r=e.stateNode;if(r&&r.__reactInternalMemoizedUnmaskedChildContext===t)return r.__reactInternalMemoizedMaskedChildContext;var a={},i;for(i in n)a[i]=t[i];return r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=t,e.__reactInternalMemoizedMaskedChildContext=a),a}function Ee(e){return e=e.childContextTypes,e!=null}function xa(){H(Se),H(fe)}function bs(e,t,n){if(fe.current!==Lt)throw Error(S(168));B(fe,t),B(Se,n)}function ec(e,t,n){var r=e.stateNode;if(t=t.childContextTypes,typeof r.getChildContext!="function")return n;r=r.getChildContext();for(var a in r)if(!(a in t))throw Error(S(108,$d(e)||"Unknown",a));return Y({},n,r)}function wa(e){return e=(e=e.stateNode)&&e.__reactInternalMemoizedMergedChildContext||Lt,Qt=fe.current,B(fe,e),B(Se,Se.current),!0}function Ls(e,t,n){var r=e.stateNode;if(!r)throw Error(S(169));n?(e=ec(e,t,Qt),r.__reactInternalMemoizedMergedChildContext=e,H(Se),H(fe),B(fe,e)):H(Se),B(Se,n)}var nt=null,ja=!1,Pi=!1;function tc(e){nt===null?nt=[e]:nt.push(e)}function lf(e){ja=!0,tc(e)}function Ft(){if(!Pi&&nt!==null){Pi=!0;var e=0,t=M;try{var n=nt;for(M=1;e<n.length;e++){var r=n[e];do r=r(!0);while(r!==null)}nt=null,ja=!1}catch(a){throw nt!==null&&(nt=nt.slice(e+1)),Pu(Ol,Ft),a}finally{M=t,Pi=!1}}return null}var cn=[],dn=0,ka=null,Sa=0,Le=[],De=0,Yt=null,rt=1,at="";function jt(e,t){cn[dn++]=Sa,cn[dn++]=ka,ka=e,Sa=t}function nc(e,t,n){Le[De++]=rt,Le[De++]=at,Le[De++]=Yt,Yt=e;var r=rt;e=at;var a=32-He(r)-1;r&=~(1<<a),n+=1;var i=32-He(t)+a;if(30<i){var l=a-a%5;i=(r&(1<<l)-1).toString(32),r>>=l,a-=l,rt=1<<32-He(t)+a|n<<a|r,at=i+e}else rt=1<<i|n<<a|r,at=e}function Hl(e){e.return!==null&&(jt(e,1),nc(e,1,0))}function $l(e){for(;e===ka;)ka=cn[--dn],cn[dn]=null,Sa=cn[--dn],cn[dn]=null;for(;e===Yt;)Yt=Le[--De],Le[De]=null,at=Le[--De],Le[De]=null,rt=Le[--De],Le[De]=null}var Ne=null,Pe=null,$=!1,Ve=null;function rc(e,t){var n=Oe(5,null,null,0);n.elementType="DELETED",n.stateNode=t,n.return=e,t=e.deletions,t===null?(e.deletions=[n],e.flags|=16):t.push(n)}function Ds(e,t){switch(e.tag){case 5:var n=e.type;return t=t.nodeType!==1||n.toLowerCase()!==t.nodeName.toLowerCase()?null:t,t!==null?(e.stateNode=t,Ne=e,Pe=Pt(t.firstChild),!0):!1;case 6:return t=e.pendingProps===""||t.nodeType!==3?null:t,t!==null?(e.stateNode=t,Ne=e,Pe=null,!0):!1;case 13:return t=t.nodeType!==8?null:t,t!==null?(n=Yt!==null?{id:rt,overflow:at}:null,e.memoizedState={dehydrated:t,treeContext:n,retryLane:1073741824},n=Oe(18,null,null,0),n.stateNode=t,n.return=e,e.child=n,Ne=e,Pe=null,!0):!1;default:return!1}}function sl(e){return(e.mode&1)!==0&&(e.flags&128)===0}function ul(e){if($){var t=Pe;if(t){var n=t;if(!Ds(e,t)){if(sl(e))throw Error(S(418));t=Pt(n.nextSibling);var r=Ne;t&&Ds(e,t)?rc(r,n):(e.flags=e.flags&-4097|2,$=!1,Ne=e)}}else{if(sl(e))throw Error(S(418));e.flags=e.flags&-4097|2,$=!1,Ne=e}}}function Os(e){for(e=e.return;e!==null&&e.tag!==5&&e.tag!==3&&e.tag!==13;)e=e.return;Ne=e}function Kr(e){if(e!==Ne)return!1;if(!$)return Os(e),$=!0,!1;var t;if((t=e.tag!==3)&&!(t=e.tag!==5)&&(t=e.type,t=t!=="head"&&t!=="body"&&!al(e.type,e.memoizedProps)),t&&(t=Pe)){if(sl(e))throw ac(),Error(S(418));for(;t;)rc(e,t),t=Pt(t.nextSibling)}if(Os(e),e.tag===13){if(e=e.memoizedState,e=e!==null?e.dehydrated:null,!e)throw Error(S(317));e:{for(e=e.nextSibling,t=0;e;){if(e.nodeType===8){var n=e.data;if(n==="/$"){if(t===0){Pe=Pt(e.nextSibling);break e}t--}else n!=="$"&&n!=="$!"&&n!=="$?"||t++}e=e.nextSibling}Pe=null}}else Pe=Ne?Pt(e.stateNode.nextSibling):null;return!0}function ac(){for(var e=Pe;e;)e=Pt(e.nextSibling)}function En(){Pe=Ne=null,$=!1}function Wl(e){Ve===null?Ve=[e]:Ve.push(e)}var of=ct.ReactCurrentBatchConfig;function jn(e,t,n){if(e=n.ref,e!==null&&typeof e!="function"&&typeof e!="object"){if(n._owner){if(n=n._owner,n){if(n.tag!==1)throw Error(S(309));var r=n.stateNode}if(!r)throw Error(S(147,e));var a=r,i=""+e;return t!==null&&t.ref!==null&&typeof t.ref=="function"&&t.ref._stringRef===i?t.ref:(t=function(l){var o=a.refs;l===null?delete o[i]:o[i]=l},t._stringRef=i,t)}if(typeof e!="string")throw Error(S(284));if(!n._owner)throw Error(S(290,e))}return e}function Xr(e,t){throw e=Object.prototype.toString.call(t),Error(S(31,e==="[object Object]"?"object with keys {"+Object.keys(t).join(", ")+"}":e))}function Fs(e){var t=e._init;return t(e._payload)}function ic(e){function t(d,u){if(e){var p=d.deletions;p===null?(d.deletions=[u],d.flags|=16):p.push(u)}}function n(d,u){if(!e)return null;for(;u!==null;)t(d,u),u=u.sibling;return null}function r(d,u){for(d=new Map;u!==null;)u.key!==null?d.set(u.key,u):d.set(u.index,u),u=u.sibling;return d}function a(d,u){return d=Tt(d,u),d.index=0,d.sibling=null,d}function i(d,u,p){return d.index=p,e?(p=d.alternate,p!==null?(p=p.index,p<u?(d.flags|=2,u):p):(d.flags|=2,u)):(d.flags|=1048576,u)}function l(d){return e&&d.alternate===null&&(d.flags|=2),d}function o(d,u,p,h){return u===null||u.tag!==6?(u=Di(p,d.mode,h),u.return=d,u):(u=a(u,p),u.return=d,u)}function s(d,u,p,h){var v=p.type;return v===rn?m(d,u,p.props.children,h,p.key):u!==null&&(u.elementType===v||typeof v=="object"&&v!==null&&v.$$typeof===yt&&Fs(v)===u.type)?(h=a(u,p.props),h.ref=jn(d,u,p),h.return=d,h):(h=ua(p.type,p.key,p.props,null,d.mode,h),h.ref=jn(d,u,p),h.return=d,h)}function c(d,u,p,h){return u===null||u.tag!==4||u.stateNode.containerInfo!==p.containerInfo||u.stateNode.implementation!==p.implementation?(u=Oi(p,d.mode,h),u.return=d,u):(u=a(u,p.children||[]),u.return=d,u)}function m(d,u,p,h,v){return u===null||u.tag!==7?(u=Wt(p,d.mode,h,v),u.return=d,u):(u=a(u,p),u.return=d,u)}function f(d,u,p){if(typeof u=="string"&&u!==""||typeof u=="number")return u=Di(""+u,d.mode,p),u.return=d,u;if(typeof u=="object"&&u!==null){switch(u.$$typeof){case Fr:return p=ua(u.type,u.key,u.props,null,d.mode,p),p.ref=jn(d,null,u),p.return=d,p;case nn:return u=Oi(u,d.mode,p),u.return=d,u;case yt:var h=u._init;return f(d,h(u._payload),p)}if($n(u)||Fn(u))return u=Wt(u,d.mode,p,null),u.return=d,u;Xr(d,u)}return null}function g(d,u,p,h){var v=u!==null?u.key:null;if(typeof p=="string"&&p!==""||typeof p=="number")return v!==null?null:o(d,u,""+p,h);if(typeof p=="object"&&p!==null){switch(p.$$typeof){case Fr:return p.key===v?s(d,u,p,h):null;case nn:return p.key===v?c(d,u,p,h):null;case yt:return v=p._init,g(d,u,v(p._payload),h)}if($n(p)||Fn(p))return v!==null?null:m(d,u,p,h,null);Xr(d,p)}return null}function y(d,u,p,h,v){if(typeof h=="string"&&h!==""||typeof h=="number")return d=d.get(p)||null,o(u,d,""+h,v);if(typeof h=="object"&&h!==null){switch(h.$$typeof){case Fr:return d=d.get(h.key===null?p:h.key)||null,s(u,d,h,v);case nn:return d=d.get(h.key===null?p:h.key)||null,c(u,d,h,v);case yt:var w=h._init;return y(d,u,p,w(h._payload),v)}if($n(h)||Fn(h))return d=d.get(p)||null,m(u,d,h,v,null);Xr(u,h)}return null}function k(d,u,p,h){for(var v=null,w=null,E=u,C=u=0,N=null;E!==null&&C<p.length;C++){E.index>C?(N=E,E=null):N=E.sibling;var _=g(d,E,p[C],h);if(_===null){E===null&&(E=N);break}e&&E&&_.alternate===null&&t(d,E),u=i(_,u,C),w===null?v=_:w.sibling=_,w=_,E=N}if(C===p.length)return n(d,E),$&&jt(d,C),v;if(E===null){for(;C<p.length;C++)E=f(d,p[C],h),E!==null&&(u=i(E,u,C),w===null?v=E:w.sibling=E,w=E);return $&&jt(d,C),v}for(E=r(d,E);C<p.length;C++)N=y(E,d,C,p[C],h),N!==null&&(e&&N.alternate!==null&&E.delete(N.key===null?C:N.key),u=i(N,u,C),w===null?v=N:w.sibling=N,w=N);return e&&E.forEach(function(L){return t(d,L)}),$&&jt(d,C),v}function x(d,u,p,h){var v=Fn(p);if(typeof v!="function")throw Error(S(150));if(p=v.call(p),p==null)throw Error(S(151));for(var w=v=null,E=u,C=u=0,N=null,_=p.next();E!==null&&!_.done;C++,_=p.next()){E.index>C?(N=E,E=null):N=E.sibling;var L=g(d,E,_.value,h);if(L===null){E===null&&(E=N);break}e&&E&&L.alternate===null&&t(d,E),u=i(L,u,C),w===null?v=L:w.sibling=L,w=L,E=N}if(_.done)return n(d,E),$&&jt(d,C),v;if(E===null){for(;!_.done;C++,_=p.next())_=f(d,_.value,h),_!==null&&(u=i(_,u,C),w===null?v=_:w.sibling=_,w=_);return $&&jt(d,C),v}for(E=r(d,E);!_.done;C++,_=p.next())_=y(E,d,C,_.value,h),_!==null&&(e&&_.alternate!==null&&E.delete(_.key===null?C:_.key),u=i(_,u,C),w===null?v=_:w.sibling=_,w=_);return e&&E.forEach(function(Z){return t(d,Z)}),$&&jt(d,C),v}function P(d,u,p,h){if(typeof p=="object"&&p!==null&&p.type===rn&&p.key===null&&(p=p.props.children),typeof p=="object"&&p!==null){switch(p.$$typeof){case Fr:e:{for(var v=p.key,w=u;w!==null;){if(w.key===v){if(v=p.type,v===rn){if(w.tag===7){n(d,w.sibling),u=a(w,p.props.children),u.return=d,d=u;break e}}else if(w.elementType===v||typeof v=="object"&&v!==null&&v.$$typeof===yt&&Fs(v)===w.type){n(d,w.sibling),u=a(w,p.props),u.ref=jn(d,w,p),u.return=d,d=u;break e}n(d,w);break}else t(d,w);w=w.sibling}p.type===rn?(u=Wt(p.props.children,d.mode,h,p.key),u.return=d,d=u):(h=ua(p.type,p.key,p.props,null,d.mode,h),h.ref=jn(d,u,p),h.return=d,d=h)}return l(d);case nn:e:{for(w=p.key;u!==null;){if(u.key===w)if(u.tag===4&&u.stateNode.containerInfo===p.containerInfo&&u.stateNode.implementation===p.implementation){n(d,u.sibling),u=a(u,p.children||[]),u.return=d,d=u;break e}else{n(d,u);break}else t(d,u);u=u.sibling}u=Oi(p,d.mode,h),u.return=d,d=u}return l(d);case yt:return w=p._init,P(d,u,w(p._payload),h)}if($n(p))return k(d,u,p,h);if(Fn(p))return x(d,u,p,h);Xr(d,p)}return typeof p=="string"&&p!==""||typeof p=="number"?(p=""+p,u!==null&&u.tag===6?(n(d,u.sibling),u=a(u,p),u.return=d,d=u):(n(d,u),u=Di(p,d.mode,h),u.return=d,d=u),l(d)):n(d,u)}return P}var Cn=ic(!0),lc=ic(!1),Ea=Ot(null),Ca=null,pn=null,Ql=null;function Yl(){Ql=pn=Ca=null}function Gl(e){var t=Ea.current;H(Ea),e._currentValue=t}function cl(e,t,n){for(;e!==null;){var r=e.alternate;if((e.childLanes&t)!==t?(e.childLanes|=t,r!==null&&(r.childLanes|=t)):r!==null&&(r.childLanes&t)!==t&&(r.childLanes|=t),e===n)break;e=e.return}}function xn(e,t){Ca=e,Ql=pn=null,e=e.dependencies,e!==null&&e.firstContext!==null&&(e.lanes&t&&(ke=!0),e.firstContext=null)}function Ie(e){var t=e._currentValue;if(Ql!==e)if(e={context:e,memoizedValue:t,next:null},pn===null){if(Ca===null)throw Error(S(308));pn=e,Ca.dependencies={lanes:0,firstContext:e}}else pn=pn.next=e;return t}var Vt=null;function Kl(e){Vt===null?Vt=[e]:Vt.push(e)}function oc(e,t,n,r){var a=t.interleaved;return a===null?(n.next=n,Kl(t)):(n.next=a.next,a.next=n),t.interleaved=n,st(e,r)}function st(e,t){e.lanes|=t;var n=e.alternate;for(n!==null&&(n.lanes|=t),n=e,e=e.return;e!==null;)e.childLanes|=t,n=e.alternate,n!==null&&(n.childLanes|=t),n=e,e=e.return;return n.tag===3?n.stateNode:null}var vt=!1;function Xl(e){e.updateQueue={baseState:e.memoizedState,firstBaseUpdate:null,lastBaseUpdate:null,shared:{pending:null,interleaved:null,lanes:0},effects:null}}function sc(e,t){e=e.updateQueue,t.updateQueue===e&&(t.updateQueue={baseState:e.baseState,firstBaseUpdate:e.firstBaseUpdate,lastBaseUpdate:e.lastBaseUpdate,shared:e.shared,effects:e.effects})}function it(e,t){return{eventTime:e,lane:t,tag:0,payload:null,callback:null,next:null}}function Nt(e,t,n){var r=e.updateQueue;if(r===null)return null;if(r=r.shared,F&2){var a=r.pending;return a===null?t.next=t:(t.next=a.next,a.next=t),r.pending=t,st(e,n)}return a=r.interleaved,a===null?(t.next=t,Kl(r)):(t.next=a.next,a.next=t),r.interleaved=t,st(e,n)}function ra(e,t,n){if(t=t.updateQueue,t!==null&&(t=t.shared,(n&4194240)!==0)){var r=t.lanes;r&=e.pendingLanes,n|=r,t.lanes=n,Fl(e,n)}}function Is(e,t){var n=e.updateQueue,r=e.alternate;if(r!==null&&(r=r.updateQueue,n===r)){var a=null,i=null;if(n=n.firstBaseUpdate,n!==null){do{var l={eventTime:n.eventTime,lane:n.lane,tag:n.tag,payload:n.payload,callback:n.callback,next:null};i===null?a=i=l:i=i.next=l,n=n.next}while(n!==null);i===null?a=i=t:i=i.next=t}else a=i=t;n={baseState:r.baseState,firstBaseUpdate:a,lastBaseUpdate:i,shared:r.shared,effects:r.effects},e.updateQueue=n;return}e=n.lastBaseUpdate,e===null?n.firstBaseUpdate=t:e.next=t,n.lastBaseUpdate=t}function _a(e,t,n,r){var a=e.updateQueue;vt=!1;var i=a.firstBaseUpdate,l=a.lastBaseUpdate,o=a.shared.pending;if(o!==null){a.shared.pending=null;var s=o,c=s.next;s.next=null,l===null?i=c:l.next=c,l=s;var m=e.alternate;m!==null&&(m=m.updateQueue,o=m.lastBaseUpdate,o!==l&&(o===null?m.firstBaseUpdate=c:o.next=c,m.lastBaseUpdate=s))}if(i!==null){var f=a.baseState;l=0,m=c=s=null,o=i;do{var g=o.lane,y=o.eventTime;if((r&g)===g){m!==null&&(m=m.next={eventTime:y,lane:0,tag:o.tag,payload:o.payload,callback:o.callback,next:null});e:{var k=e,x=o;switch(g=t,y=n,x.tag){case 1:if(k=x.payload,typeof k=="function"){f=k.call(y,f,g);break e}f=k;break e;case 3:k.flags=k.flags&-65537|128;case 0:if(k=x.payload,g=typeof k=="function"?k.call(y,f,g):k,g==null)break e;f=Y({},f,g);break e;case 2:vt=!0}}o.callback!==null&&o.lane!==0&&(e.flags|=64,g=a.effects,g===null?a.effects=[o]:g.push(o))}else y={eventTime:y,lane:g,tag:o.tag,payload:o.payload,callback:o.callback,next:null},m===null?(c=m=y,s=f):m=m.next=y,l|=g;if(o=o.next,o===null){if(o=a.shared.pending,o===null)break;g=o,o=g.next,g.next=null,a.lastBaseUpdate=g,a.shared.pending=null}}while(!0);if(m===null&&(s=f),a.baseState=s,a.firstBaseUpdate=c,a.lastBaseUpdate=m,t=a.shared.interleaved,t!==null){a=t;do l|=a.lane,a=a.next;while(a!==t)}else i===null&&(a.shared.lanes=0);Kt|=l,e.lanes=l,e.memoizedState=f}}function Ms(e,t,n){if(e=t.effects,t.effects=null,e!==null)for(t=0;t<e.length;t++){var r=e[t],a=r.callback;if(a!==null){if(r.callback=null,r=n,typeof a!="function")throw Error(S(191,a));a.call(r)}}}var Sr={},Je=Ot(Sr),fr=Ot(Sr),mr=Ot(Sr);function Ht(e){if(e===Sr)throw Error(S(174));return e}function ql(e,t){switch(B(mr,t),B(fr,e),B(Je,Sr),e=t.nodeType,e){case 9:case 11:t=(t=t.documentElement)?t.namespaceURI:$i(null,"");break;default:e=e===8?t.parentNode:t,t=e.namespaceURI||null,e=e.tagName,t=$i(t,e)}H(Je),B(Je,t)}function _n(){H(Je),H(fr),H(mr)}function uc(e){Ht(mr.current);var t=Ht(Je.current),n=$i(t,e.type);t!==n&&(B(fr,e),B(Je,n))}function Zl(e){fr.current===e&&(H(Je),H(fr))}var W=Ot(0);function Pa(e){for(var t=e;t!==null;){if(t.tag===13){var n=t.memoizedState;if(n!==null&&(n=n.dehydrated,n===null||n.data==="$?"||n.data==="$!"))return t}else if(t.tag===19&&t.memoizedProps.revealOrder!==void 0){if(t.flags&128)return t}else if(t.child!==null){t.child.return=t,t=t.child;continue}if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return null;t=t.return}t.sibling.return=t.return,t=t.sibling}return null}var Ni=[];function Jl(){for(var e=0;e<Ni.length;e++)Ni[e]._workInProgressVersionPrimary=null;Ni.length=0}var aa=ct.ReactCurrentDispatcher,zi=ct.ReactCurrentBatchConfig,Gt=0,Q=null,ee=null,ne=null,Na=!1,Zn=!1,gr=0,sf=0;function ce(){throw Error(S(321))}function eo(e,t){if(t===null)return!1;for(var n=0;n<t.length&&n<e.length;n++)if(!We(e[n],t[n]))return!1;return!0}function to(e,t,n,r,a,i){if(Gt=i,Q=t,t.memoizedState=null,t.updateQueue=null,t.lanes=0,aa.current=e===null||e.memoizedState===null?pf:ff,e=n(r,a),Zn){i=0;do{if(Zn=!1,gr=0,25<=i)throw Error(S(301));i+=1,ne=ee=null,t.updateQueue=null,aa.current=mf,e=n(r,a)}while(Zn)}if(aa.current=za,t=ee!==null&&ee.next!==null,Gt=0,ne=ee=Q=null,Na=!1,t)throw Error(S(300));return e}function no(){var e=gr!==0;return gr=0,e}function Xe(){var e={memoizedState:null,baseState:null,baseQueue:null,queue:null,next:null};return ne===null?Q.memoizedState=ne=e:ne=ne.next=e,ne}function Me(){if(ee===null){var e=Q.alternate;e=e!==null?e.memoizedState:null}else e=ee.next;var t=ne===null?Q.memoizedState:ne.next;if(t!==null)ne=t,ee=e;else{if(e===null)throw Error(S(310));ee=e,e={memoizedState:ee.memoizedState,baseState:ee.baseState,baseQueue:ee.baseQueue,queue:ee.queue,next:null},ne===null?Q.memoizedState=ne=e:ne=ne.next=e}return ne}function hr(e,t){return typeof t=="function"?t(e):t}function Ri(e){var t=Me(),n=t.queue;if(n===null)throw Error(S(311));n.lastRenderedReducer=e;var r=ee,a=r.baseQueue,i=n.pending;if(i!==null){if(a!==null){var l=a.next;a.next=i.next,i.next=l}r.baseQueue=a=i,n.pending=null}if(a!==null){i=a.next,r=r.baseState;var o=l=null,s=null,c=i;do{var m=c.lane;if((Gt&m)===m)s!==null&&(s=s.next={lane:0,action:c.action,hasEagerState:c.hasEagerState,eagerState:c.eagerState,next:null}),r=c.hasEagerState?c.eagerState:e(r,c.action);else{var f={lane:m,action:c.action,hasEagerState:c.hasEagerState,eagerState:c.eagerState,next:null};s===null?(o=s=f,l=r):s=s.next=f,Q.lanes|=m,Kt|=m}c=c.next}while(c!==null&&c!==i);s===null?l=r:s.next=o,We(r,t.memoizedState)||(ke=!0),t.memoizedState=r,t.baseState=l,t.baseQueue=s,n.lastRenderedState=r}if(e=n.interleaved,e!==null){a=e;do i=a.lane,Q.lanes|=i,Kt|=i,a=a.next;while(a!==e)}else a===null&&(n.lanes=0);return[t.memoizedState,n.dispatch]}function Ti(e){var t=Me(),n=t.queue;if(n===null)throw Error(S(311));n.lastRenderedReducer=e;var r=n.dispatch,a=n.pending,i=t.memoizedState;if(a!==null){n.pending=null;var l=a=a.next;do i=e(i,l.action),l=l.next;while(l!==a);We(i,t.memoizedState)||(ke=!0),t.memoizedState=i,t.baseQueue===null&&(t.baseState=i),n.lastRenderedState=i}return[i,r]}function cc(){}function dc(e,t){var n=Q,r=Me(),a=t(),i=!We(r.memoizedState,a);if(i&&(r.memoizedState=a,ke=!0),r=r.queue,ro(mc.bind(null,n,r,e),[e]),r.getSnapshot!==t||i||ne!==null&&ne.memoizedState.tag&1){if(n.flags|=2048,yr(9,fc.bind(null,n,r,a,t),void 0,null),re===null)throw Error(S(349));Gt&30||pc(n,t,a)}return a}function pc(e,t,n){e.flags|=16384,e={getSnapshot:t,value:n},t=Q.updateQueue,t===null?(t={lastEffect:null,stores:null},Q.updateQueue=t,t.stores=[e]):(n=t.stores,n===null?t.stores=[e]:n.push(e))}function fc(e,t,n,r){t.value=n,t.getSnapshot=r,gc(t)&&hc(e)}function mc(e,t,n){return n(function(){gc(t)&&hc(e)})}function gc(e){var t=e.getSnapshot;e=e.value;try{var n=t();return!We(e,n)}catch{return!0}}function hc(e){var t=st(e,1);t!==null&&$e(t,e,1,-1)}function As(e){var t=Xe();return typeof e=="function"&&(e=e()),t.memoizedState=t.baseState=e,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:hr,lastRenderedState:e},t.queue=e,e=e.dispatch=df.bind(null,Q,e),[t.memoizedState,e]}function yr(e,t,n,r){return e={tag:e,create:t,destroy:n,deps:r,next:null},t=Q.updateQueue,t===null?(t={lastEffect:null,stores:null},Q.updateQueue=t,t.lastEffect=e.next=e):(n=t.lastEffect,n===null?t.lastEffect=e.next=e:(r=n.next,n.next=e,e.next=r,t.lastEffect=e)),e}function yc(){return Me().memoizedState}function ia(e,t,n,r){var a=Xe();Q.flags|=e,a.memoizedState=yr(1|t,n,void 0,r===void 0?null:r)}function Ua(e,t,n,r){var a=Me();r=r===void 0?null:r;var i=void 0;if(ee!==null){var l=ee.memoizedState;if(i=l.destroy,r!==null&&eo(r,l.deps)){a.memoizedState=yr(t,n,i,r);return}}Q.flags|=e,a.memoizedState=yr(1|t,n,i,r)}function js(e,t){return ia(8390656,8,e,t)}function ro(e,t){return Ua(2048,8,e,t)}function vc(e,t){return Ua(4,2,e,t)}function xc(e,t){return Ua(4,4,e,t)}function wc(e,t){if(typeof t=="function")return e=e(),t(e),function(){t(null)};if(t!=null)return e=e(),t.current=e,function(){t.current=null}}function kc(e,t,n){return n=n!=null?n.concat([e]):null,Ua(4,4,wc.bind(null,t,e),n)}function ao(){}function Sc(e,t){var n=Me();t=t===void 0?null:t;var r=n.memoizedState;return r!==null&&t!==null&&eo(t,r[1])?r[0]:(n.memoizedState=[e,t],e)}function Ec(e,t){var n=Me();t=t===void 0?null:t;var r=n.memoizedState;return r!==null&&t!==null&&eo(t,r[1])?r[0]:(e=e(),n.memoizedState=[e,t],e)}function Cc(e,t,n){return Gt&21?(We(n,t)||(n=Ru(),Q.lanes|=n,Kt|=n,e.baseState=!0),t):(e.baseState&&(e.baseState=!1,ke=!0),e.memoizedState=n)}function uf(e,t){var n=M;M=n!==0&&4>n?n:4,e(!0);var r=zi.transition;zi.transition={};try{e(!1),t()}finally{M=n,zi.transition=r}}function _c(){return Me().memoizedState}function cf(e,t,n){var r=Rt(e);if(n={lane:r,action:n,hasEagerState:!1,eagerState:null,next:null},Pc(e))Nc(t,n);else if(n=oc(e,t,n,r),n!==null){var a=ye();$e(n,e,r,a),zc(n,t,r)}}function df(e,t,n){var r=Rt(e),a={lane:r,action:n,hasEagerState:!1,eagerState:null,next:null};if(Pc(e))Nc(t,a);else{var i=e.alternate;if(e.lanes===0&&(i===null||i.lanes===0)&&(i=t.lastRenderedReducer,i!==null))try{var l=t.lastRenderedState,o=i(l,n);if(a.hasEagerState=!0,a.eagerState=o,We(o,l)){var s=t.interleaved;s===null?(a.next=a,Kl(t)):(a.next=s.next,s.next=a),t.interleaved=a;return}}catch{}finally{}n=oc(e,t,a,r),n!==null&&(a=ye(),$e(n,e,r,a),zc(n,t,r))}}function Pc(e){var t=e.alternate;return e===Q||t!==null&&t===Q}function Nc(e,t){Zn=Na=!0;var n=e.pending;n===null?t.next=t:(t.next=n.next,n.next=t),e.pending=t}function zc(e,t,n){if(n&4194240){var r=t.lanes;r&=e.pendingLanes,n|=r,t.lanes=n,Fl(e,n)}}var za={readContext:Ie,useCallback:ce,useContext:ce,useEffect:ce,useImperativeHandle:ce,useInsertionEffect:ce,useLayoutEffect:ce,useMemo:ce,useReducer:ce,useRef:ce,useState:ce,useDebugValue:ce,useDeferredValue:ce,useTransition:ce,useMutableSource:ce,useSyncExternalStore:ce,useId:ce,unstable_isNewReconciler:!1},pf={readContext:Ie,useCallback:function(e,t){return Xe().memoizedState=[e,t===void 0?null:t],e},useContext:Ie,useEffect:js,useImperativeHandle:function(e,t,n){return n=n!=null?n.concat([e]):null,ia(4194308,4,wc.bind(null,t,e),n)},useLayoutEffect:function(e,t){return ia(4194308,4,e,t)},useInsertionEffect:function(e,t){return ia(4,2,e,t)},useMemo:function(e,t){var n=Xe();return t=t===void 0?null:t,e=e(),n.memoizedState=[e,t],e},useReducer:function(e,t,n){var r=Xe();return t=n!==void 0?n(t):t,r.memoizedState=r.baseState=t,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:e,lastRenderedState:t},r.queue=e,e=e.dispatch=cf.bind(null,Q,e),[r.memoizedState,e]},useRef:function(e){var t=Xe();return e={current:e},t.memoizedState=e},useState:As,useDebugValue:ao,useDeferredValue:function(e){return Xe().memoizedState=e},useTransition:function(){var e=As(!1),t=e[0];return e=uf.bind(null,e[1]),Xe().memoizedState=e,[t,e]},useMutableSource:function(){},useSyncExternalStore:function(e,t,n){var r=Q,a=Xe();if($){if(n===void 0)throw Error(S(407));n=n()}else{if(n=t(),re===null)throw Error(S(349));Gt&30||pc(r,t,n)}a.memoizedState=n;var i={value:n,getSnapshot:t};return a.queue=i,js(mc.bind(null,r,i,e),[e]),r.flags|=2048,yr(9,fc.bind(null,r,i,n,t),void 0,null),n},useId:function(){var e=Xe(),t=re.identifierPrefix;if($){var n=at,r=rt;n=(r&~(1<<32-He(r)-1)).toString(32)+n,t=":"+t+"R"+n,n=gr++,0<n&&(t+="H"+n.toString(32)),t+=":"}else n=sf++,t=":"+t+"r"+n.toString(32)+":";return e.memoizedState=t},unstable_isNewReconciler:!1},ff={readContext:Ie,useCallback:Sc,useContext:Ie,useEffect:ro,useImperativeHandle:kc,useInsertionEffect:vc,useLayoutEffect:xc,useMemo:Ec,useReducer:Ri,useRef:yc,useState:function(){return Ri(hr)},useDebugValue:ao,useDeferredValue:function(e){var t=Me();return Cc(t,ee.memoizedState,e)},useTransition:function(){var e=Ri(hr)[0],t=Me().memoizedState;return[e,t]},useMutableSource:cc,useSyncExternalStore:dc,useId:_c,unstable_isNewReconciler:!1},mf={readContext:Ie,useCallback:Sc,useContext:Ie,useEffect:ro,useImperativeHandle:kc,useInsertionEffect:vc,useLayoutEffect:xc,useMemo:Ec,useReducer:Ti,useRef:yc,useState:function(){return Ti(hr)},useDebugValue:ao,useDeferredValue:function(e){var t=Me();return ee===null?t.memoizedState=e:Cc(t,ee.memoizedState,e)},useTransition:function(){var e=Ti(hr)[0],t=Me().memoizedState;return[e,t]},useMutableSource:cc,useSyncExternalStore:dc,useId:_c,unstable_isNewReconciler:!1};function Ue(e,t){if(e&&e.defaultProps){t=Y({},t),e=e.defaultProps;for(var n in e)t[n]===void 0&&(t[n]=e[n]);return t}return t}function dl(e,t,n,r){t=e.memoizedState,n=n(r,t),n=n==null?t:Y({},t,n),e.memoizedState=n,e.lanes===0&&(e.updateQueue.baseState=n)}var Ba={isMounted:function(e){return(e=e._reactInternals)?Zt(e)===e:!1},enqueueSetState:function(e,t,n){e=e._reactInternals;var r=ye(),a=Rt(e),i=it(r,a);i.payload=t,n!=null&&(i.callback=n),t=Nt(e,i,a),t!==null&&($e(t,e,a,r),ra(t,e,a))},enqueueReplaceState:function(e,t,n){e=e._reactInternals;var r=ye(),a=Rt(e),i=it(r,a);i.tag=1,i.payload=t,n!=null&&(i.callback=n),t=Nt(e,i,a),t!==null&&($e(t,e,a,r),ra(t,e,a))},enqueueForceUpdate:function(e,t){e=e._reactInternals;var n=ye(),r=Rt(e),a=it(n,r);a.tag=2,t!=null&&(a.callback=t),t=Nt(e,a,r),t!==null&&($e(t,e,r,n),ra(t,e,r))}};function Us(e,t,n,r,a,i,l){return e=e.stateNode,typeof e.shouldComponentUpdate=="function"?e.shouldComponentUpdate(r,i,l):t.prototype&&t.prototype.isPureReactComponent?!ur(n,r)||!ur(a,i):!0}function Rc(e,t,n){var r=!1,a=Lt,i=t.contextType;return typeof i=="object"&&i!==null?i=Ie(i):(a=Ee(t)?Qt:fe.current,r=t.contextTypes,i=(r=r!=null)?Sn(e,a):Lt),t=new t(n,i),e.memoizedState=t.state!==null&&t.state!==void 0?t.state:null,t.updater=Ba,e.stateNode=t,t._reactInternals=e,r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=a,e.__reactInternalMemoizedMaskedChildContext=i),t}function Bs(e,t,n,r){e=t.state,typeof t.componentWillReceiveProps=="function"&&t.componentWillReceiveProps(n,r),typeof t.UNSAFE_componentWillReceiveProps=="function"&&t.UNSAFE_componentWillReceiveProps(n,r),t.state!==e&&Ba.enqueueReplaceState(t,t.state,null)}function pl(e,t,n,r){var a=e.stateNode;a.props=n,a.state=e.memoizedState,a.refs={},Xl(e);var i=t.contextType;typeof i=="object"&&i!==null?a.context=Ie(i):(i=Ee(t)?Qt:fe.current,a.context=Sn(e,i)),a.state=e.memoizedState,i=t.getDerivedStateFromProps,typeof i=="function"&&(dl(e,t,i,n),a.state=e.memoizedState),typeof t.getDerivedStateFromProps=="function"||typeof a.getSnapshotBeforeUpdate=="function"||typeof a.UNSAFE_componentWillMount!="function"&&typeof a.componentWillMount!="function"||(t=a.state,typeof a.componentWillMount=="function"&&a.componentWillMount(),typeof a.UNSAFE_componentWillMount=="function"&&a.UNSAFE_componentWillMount(),t!==a.state&&Ba.enqueueReplaceState(a,a.state,null),_a(e,n,a,r),a.state=e.memoizedState),typeof a.componentDidMount=="function"&&(e.flags|=4194308)}function Pn(e,t){try{var n="",r=t;do n+=Hd(r),r=r.return;while(r);var a=n}catch(i){a=`
Error generating stack: `+i.message+`
`+i.stack}return{value:e,source:t,stack:a,digest:null}}function bi(e,t,n){return{value:e,source:null,stack:n??null,digest:t??null}}function fl(e,t){try{console.error(t.value)}catch(n){setTimeout(function(){throw n})}}var gf=typeof WeakMap=="function"?WeakMap:Map;function Tc(e,t,n){n=it(-1,n),n.tag=3,n.payload={element:null};var r=t.value;return n.callback=function(){Ta||(Ta=!0,El=r),fl(e,t)},n}function bc(e,t,n){n=it(-1,n),n.tag=3;var r=e.type.getDerivedStateFromError;if(typeof r=="function"){var a=t.value;n.payload=function(){return r(a)},n.callback=function(){fl(e,t)}}var i=e.stateNode;return i!==null&&typeof i.componentDidCatch=="function"&&(n.callback=function(){fl(e,t),typeof r!="function"&&(zt===null?zt=new Set([this]):zt.add(this));var l=t.stack;this.componentDidCatch(t.value,{componentStack:l!==null?l:""})}),n}function Vs(e,t,n){var r=e.pingCache;if(r===null){r=e.pingCache=new gf;var a=new Set;r.set(t,a)}else a=r.get(t),a===void 0&&(a=new Set,r.set(t,a));a.has(n)||(a.add(n),e=Rf.bind(null,e,t,n),t.then(e,e))}function Hs(e){do{var t;if((t=e.tag===13)&&(t=e.memoizedState,t=t!==null?t.dehydrated!==null:!0),t)return e;e=e.return}while(e!==null);return null}function $s(e,t,n,r,a){return e.mode&1?(e.flags|=65536,e.lanes=a,e):(e===t?e.flags|=65536:(e.flags|=128,n.flags|=131072,n.flags&=-52805,n.tag===1&&(n.alternate===null?n.tag=17:(t=it(-1,1),t.tag=2,Nt(n,t,1))),n.lanes|=1),e)}var hf=ct.ReactCurrentOwner,ke=!1;function he(e,t,n,r){t.child=e===null?lc(t,null,n,r):Cn(t,e.child,n,r)}function Ws(e,t,n,r,a){n=n.render;var i=t.ref;return xn(t,a),r=to(e,t,n,r,i,a),n=no(),e!==null&&!ke?(t.updateQueue=e.updateQueue,t.flags&=-2053,e.lanes&=~a,ut(e,t,a)):($&&n&&Hl(t),t.flags|=1,he(e,t,r,a),t.child)}function Qs(e,t,n,r,a){if(e===null){var i=n.type;return typeof i=="function"&&!fo(i)&&i.defaultProps===void 0&&n.compare===null&&n.defaultProps===void 0?(t.tag=15,t.type=i,Lc(e,t,i,r,a)):(e=ua(n.type,null,r,t,t.mode,a),e.ref=t.ref,e.return=t,t.child=e)}if(i=e.child,!(e.lanes&a)){var l=i.memoizedProps;if(n=n.compare,n=n!==null?n:ur,n(l,r)&&e.ref===t.ref)return ut(e,t,a)}return t.flags|=1,e=Tt(i,r),e.ref=t.ref,e.return=t,t.child=e}function Lc(e,t,n,r,a){if(e!==null){var i=e.memoizedProps;if(ur(i,r)&&e.ref===t.ref)if(ke=!1,t.pendingProps=r=i,(e.lanes&a)!==0)e.flags&131072&&(ke=!0);else return t.lanes=e.lanes,ut(e,t,a)}return ml(e,t,n,r,a)}function Dc(e,t,n){var r=t.pendingProps,a=r.children,i=e!==null?e.memoizedState:null;if(r.mode==="hidden")if(!(t.mode&1))t.memoizedState={baseLanes:0,cachePool:null,transitions:null},B(mn,_e),_e|=n;else{if(!(n&1073741824))return e=i!==null?i.baseLanes|n:n,t.lanes=t.childLanes=1073741824,t.memoizedState={baseLanes:e,cachePool:null,transitions:null},t.updateQueue=null,B(mn,_e),_e|=e,null;t.memoizedState={baseLanes:0,cachePool:null,transitions:null},r=i!==null?i.baseLanes:n,B(mn,_e),_e|=r}else i!==null?(r=i.baseLanes|n,t.memoizedState=null):r=n,B(mn,_e),_e|=r;return he(e,t,a,n),t.child}function Oc(e,t){var n=t.ref;(e===null&&n!==null||e!==null&&e.ref!==n)&&(t.flags|=512,t.flags|=2097152)}function ml(e,t,n,r,a){var i=Ee(n)?Qt:fe.current;return i=Sn(t,i),xn(t,a),n=to(e,t,n,r,i,a),r=no(),e!==null&&!ke?(t.updateQueue=e.updateQueue,t.flags&=-2053,e.lanes&=~a,ut(e,t,a)):($&&r&&Hl(t),t.flags|=1,he(e,t,n,a),t.child)}function Ys(e,t,n,r,a){if(Ee(n)){var i=!0;wa(t)}else i=!1;if(xn(t,a),t.stateNode===null)la(e,t),Rc(t,n,r),pl(t,n,r,a),r=!0;else if(e===null){var l=t.stateNode,o=t.memoizedProps;l.props=o;var s=l.context,c=n.contextType;typeof c=="object"&&c!==null?c=Ie(c):(c=Ee(n)?Qt:fe.current,c=Sn(t,c));var m=n.getDerivedStateFromProps,f=typeof m=="function"||typeof l.getSnapshotBeforeUpdate=="function";f||typeof l.UNSAFE_componentWillReceiveProps!="function"&&typeof l.componentWillReceiveProps!="function"||(o!==r||s!==c)&&Bs(t,l,r,c),vt=!1;var g=t.memoizedState;l.state=g,_a(t,r,l,a),s=t.memoizedState,o!==r||g!==s||Se.current||vt?(typeof m=="function"&&(dl(t,n,m,r),s=t.memoizedState),(o=vt||Us(t,n,o,r,g,s,c))?(f||typeof l.UNSAFE_componentWillMount!="function"&&typeof l.componentWillMount!="function"||(typeof l.componentWillMount=="function"&&l.componentWillMount(),typeof l.UNSAFE_componentWillMount=="function"&&l.UNSAFE_componentWillMount()),typeof l.componentDidMount=="function"&&(t.flags|=4194308)):(typeof l.componentDidMount=="function"&&(t.flags|=4194308),t.memoizedProps=r,t.memoizedState=s),l.props=r,l.state=s,l.context=c,r=o):(typeof l.componentDidMount=="function"&&(t.flags|=4194308),r=!1)}else{l=t.stateNode,sc(e,t),o=t.memoizedProps,c=t.type===t.elementType?o:Ue(t.type,o),l.props=c,f=t.pendingProps,g=l.context,s=n.contextType,typeof s=="object"&&s!==null?s=Ie(s):(s=Ee(n)?Qt:fe.current,s=Sn(t,s));var y=n.getDerivedStateFromProps;(m=typeof y=="function"||typeof l.getSnapshotBeforeUpdate=="function")||typeof l.UNSAFE_componentWillReceiveProps!="function"&&typeof l.componentWillReceiveProps!="function"||(o!==f||g!==s)&&Bs(t,l,r,s),vt=!1,g=t.memoizedState,l.state=g,_a(t,r,l,a);var k=t.memoizedState;o!==f||g!==k||Se.current||vt?(typeof y=="function"&&(dl(t,n,y,r),k=t.memoizedState),(c=vt||Us(t,n,c,r,g,k,s)||!1)?(m||typeof l.UNSAFE_componentWillUpdate!="function"&&typeof l.componentWillUpdate!="function"||(typeof l.componentWillUpdate=="function"&&l.componentWillUpdate(r,k,s),typeof l.UNSAFE_componentWillUpdate=="function"&&l.UNSAFE_componentWillUpdate(r,k,s)),typeof l.componentDidUpdate=="function"&&(t.flags|=4),typeof l.getSnapshotBeforeUpdate=="function"&&(t.flags|=1024)):(typeof l.componentDidUpdate!="function"||o===e.memoizedProps&&g===e.memoizedState||(t.flags|=4),typeof l.getSnapshotBeforeUpdate!="function"||o===e.memoizedProps&&g===e.memoizedState||(t.flags|=1024),t.memoizedProps=r,t.memoizedState=k),l.props=r,l.state=k,l.context=s,r=c):(typeof l.componentDidUpdate!="function"||o===e.memoizedProps&&g===e.memoizedState||(t.flags|=4),typeof l.getSnapshotBeforeUpdate!="function"||o===e.memoizedProps&&g===e.memoizedState||(t.flags|=1024),r=!1)}return gl(e,t,n,r,i,a)}function gl(e,t,n,r,a,i){Oc(e,t);var l=(t.flags&128)!==0;if(!r&&!l)return a&&Ls(t,n,!1),ut(e,t,i);r=t.stateNode,hf.current=t;var o=l&&typeof n.getDerivedStateFromError!="function"?null:r.render();return t.flags|=1,e!==null&&l?(t.child=Cn(t,e.child,null,i),t.child=Cn(t,null,o,i)):he(e,t,o,i),t.memoizedState=r.state,a&&Ls(t,n,!0),t.child}function Fc(e){var t=e.stateNode;t.pendingContext?bs(e,t.pendingContext,t.pendingContext!==t.context):t.context&&bs(e,t.context,!1),ql(e,t.containerInfo)}function Gs(e,t,n,r,a){return En(),Wl(a),t.flags|=256,he(e,t,n,r),t.child}var hl={dehydrated:null,treeContext:null,retryLane:0};function yl(e){return{baseLanes:e,cachePool:null,transitions:null}}function Ic(e,t,n){var r=t.pendingProps,a=W.current,i=!1,l=(t.flags&128)!==0,o;if((o=l)||(o=e!==null&&e.memoizedState===null?!1:(a&2)!==0),o?(i=!0,t.flags&=-129):(e===null||e.memoizedState!==null)&&(a|=1),B(W,a&1),e===null)return ul(t),e=t.memoizedState,e!==null&&(e=e.dehydrated,e!==null)?(t.mode&1?e.data==="$!"?t.lanes=8:t.lanes=1073741824:t.lanes=1,null):(l=r.children,e=r.fallback,i?(r=t.mode,i=t.child,l={mode:"hidden",children:l},!(r&1)&&i!==null?(i.childLanes=0,i.pendingProps=l):i=$a(l,r,0,null),e=Wt(e,r,n,null),i.return=t,e.return=t,i.sibling=e,t.child=i,t.child.memoizedState=yl(n),t.memoizedState=hl,e):io(t,l));if(a=e.memoizedState,a!==null&&(o=a.dehydrated,o!==null))return yf(e,t,l,r,o,a,n);if(i){i=r.fallback,l=t.mode,a=e.child,o=a.sibling;var s={mode:"hidden",children:r.children};return!(l&1)&&t.child!==a?(r=t.child,r.childLanes=0,r.pendingProps=s,t.deletions=null):(r=Tt(a,s),r.subtreeFlags=a.subtreeFlags&14680064),o!==null?i=Tt(o,i):(i=Wt(i,l,n,null),i.flags|=2),i.return=t,r.return=t,r.sibling=i,t.child=r,r=i,i=t.child,l=e.child.memoizedState,l=l===null?yl(n):{baseLanes:l.baseLanes|n,cachePool:null,transitions:l.transitions},i.memoizedState=l,i.childLanes=e.childLanes&~n,t.memoizedState=hl,r}return i=e.child,e=i.sibling,r=Tt(i,{mode:"visible",children:r.children}),!(t.mode&1)&&(r.lanes=n),r.return=t,r.sibling=null,e!==null&&(n=t.deletions,n===null?(t.deletions=[e],t.flags|=16):n.push(e)),t.child=r,t.memoizedState=null,r}function io(e,t){return t=$a({mode:"visible",children:t},e.mode,0,null),t.return=e,e.child=t}function qr(e,t,n,r){return r!==null&&Wl(r),Cn(t,e.child,null,n),e=io(t,t.pendingProps.children),e.flags|=2,t.memoizedState=null,e}function yf(e,t,n,r,a,i,l){if(n)return t.flags&256?(t.flags&=-257,r=bi(Error(S(422))),qr(e,t,l,r)):t.memoizedState!==null?(t.child=e.child,t.flags|=128,null):(i=r.fallback,a=t.mode,r=$a({mode:"visible",children:r.children},a,0,null),i=Wt(i,a,l,null),i.flags|=2,r.return=t,i.return=t,r.sibling=i,t.child=r,t.mode&1&&Cn(t,e.child,null,l),t.child.memoizedState=yl(l),t.memoizedState=hl,i);if(!(t.mode&1))return qr(e,t,l,null);if(a.data==="$!"){if(r=a.nextSibling&&a.nextSibling.dataset,r)var o=r.dgst;return r=o,i=Error(S(419)),r=bi(i,r,void 0),qr(e,t,l,r)}if(o=(l&e.childLanes)!==0,ke||o){if(r=re,r!==null){switch(l&-l){case 4:a=2;break;case 16:a=8;break;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:a=32;break;case 536870912:a=268435456;break;default:a=0}a=a&(r.suspendedLanes|l)?0:a,a!==0&&a!==i.retryLane&&(i.retryLane=a,st(e,a),$e(r,e,a,-1))}return po(),r=bi(Error(S(421))),qr(e,t,l,r)}return a.data==="$?"?(t.flags|=128,t.child=e.child,t=Tf.bind(null,e),a._reactRetry=t,null):(e=i.treeContext,Pe=Pt(a.nextSibling),Ne=t,$=!0,Ve=null,e!==null&&(Le[De++]=rt,Le[De++]=at,Le[De++]=Yt,rt=e.id,at=e.overflow,Yt=t),t=io(t,r.children),t.flags|=4096,t)}function Ks(e,t,n){e.lanes|=t;var r=e.alternate;r!==null&&(r.lanes|=t),cl(e.return,t,n)}function Li(e,t,n,r,a){var i=e.memoizedState;i===null?e.memoizedState={isBackwards:t,rendering:null,renderingStartTime:0,last:r,tail:n,tailMode:a}:(i.isBackwards=t,i.rendering=null,i.renderingStartTime=0,i.last=r,i.tail=n,i.tailMode=a)}function Mc(e,t,n){var r=t.pendingProps,a=r.revealOrder,i=r.tail;if(he(e,t,r.children,n),r=W.current,r&2)r=r&1|2,t.flags|=128;else{if(e!==null&&e.flags&128)e:for(e=t.child;e!==null;){if(e.tag===13)e.memoizedState!==null&&Ks(e,n,t);else if(e.tag===19)Ks(e,n,t);else if(e.child!==null){e.child.return=e,e=e.child;continue}if(e===t)break e;for(;e.sibling===null;){if(e.return===null||e.return===t)break e;e=e.return}e.sibling.return=e.return,e=e.sibling}r&=1}if(B(W,r),!(t.mode&1))t.memoizedState=null;else switch(a){case"forwards":for(n=t.child,a=null;n!==null;)e=n.alternate,e!==null&&Pa(e)===null&&(a=n),n=n.sibling;n=a,n===null?(a=t.child,t.child=null):(a=n.sibling,n.sibling=null),Li(t,!1,a,n,i);break;case"backwards":for(n=null,a=t.child,t.child=null;a!==null;){if(e=a.alternate,e!==null&&Pa(e)===null){t.child=a;break}e=a.sibling,a.sibling=n,n=a,a=e}Li(t,!0,n,null,i);break;case"together":Li(t,!1,null,null,void 0);break;default:t.memoizedState=null}return t.child}function la(e,t){!(t.mode&1)&&e!==null&&(e.alternate=null,t.alternate=null,t.flags|=2)}function ut(e,t,n){if(e!==null&&(t.dependencies=e.dependencies),Kt|=t.lanes,!(n&t.childLanes))return null;if(e!==null&&t.child!==e.child)throw Error(S(153));if(t.child!==null){for(e=t.child,n=Tt(e,e.pendingProps),t.child=n,n.return=t;e.sibling!==null;)e=e.sibling,n=n.sibling=Tt(e,e.pendingProps),n.return=t;n.sibling=null}return t.child}function vf(e,t,n){switch(t.tag){case 3:Fc(t),En();break;case 5:uc(t);break;case 1:Ee(t.type)&&wa(t);break;case 4:ql(t,t.stateNode.containerInfo);break;case 10:var r=t.type._context,a=t.memoizedProps.value;B(Ea,r._currentValue),r._currentValue=a;break;case 13:if(r=t.memoizedState,r!==null)return r.dehydrated!==null?(B(W,W.current&1),t.flags|=128,null):n&t.child.childLanes?Ic(e,t,n):(B(W,W.current&1),e=ut(e,t,n),e!==null?e.sibling:null);B(W,W.current&1);break;case 19:if(r=(n&t.childLanes)!==0,e.flags&128){if(r)return Mc(e,t,n);t.flags|=128}if(a=t.memoizedState,a!==null&&(a.rendering=null,a.tail=null,a.lastEffect=null),B(W,W.current),r)break;return null;case 22:case 23:return t.lanes=0,Dc(e,t,n)}return ut(e,t,n)}var Ac,vl,jc,Uc;Ac=function(e,t){for(var n=t.child;n!==null;){if(n.tag===5||n.tag===6)e.appendChild(n.stateNode);else if(n.tag!==4&&n.child!==null){n.child.return=n,n=n.child;continue}if(n===t)break;for(;n.sibling===null;){if(n.return===null||n.return===t)return;n=n.return}n.sibling.return=n.return,n=n.sibling}};vl=function(){};jc=function(e,t,n,r){var a=e.memoizedProps;if(a!==r){e=t.stateNode,Ht(Je.current);var i=null;switch(n){case"input":a=Ui(e,a),r=Ui(e,r),i=[];break;case"select":a=Y({},a,{value:void 0}),r=Y({},r,{value:void 0}),i=[];break;case"textarea":a=Hi(e,a),r=Hi(e,r),i=[];break;default:typeof a.onClick!="function"&&typeof r.onClick=="function"&&(e.onclick=va)}Wi(n,r);var l;n=null;for(c in a)if(!r.hasOwnProperty(c)&&a.hasOwnProperty(c)&&a[c]!=null)if(c==="style"){var o=a[c];for(l in o)o.hasOwnProperty(l)&&(n||(n={}),n[l]="")}else c!=="dangerouslySetInnerHTML"&&c!=="children"&&c!=="suppressContentEditableWarning"&&c!=="suppressHydrationWarning"&&c!=="autoFocus"&&(nr.hasOwnProperty(c)?i||(i=[]):(i=i||[]).push(c,null));for(c in r){var s=r[c];if(o=a!=null?a[c]:void 0,r.hasOwnProperty(c)&&s!==o&&(s!=null||o!=null))if(c==="style")if(o){for(l in o)!o.hasOwnProperty(l)||s&&s.hasOwnProperty(l)||(n||(n={}),n[l]="");for(l in s)s.hasOwnProperty(l)&&o[l]!==s[l]&&(n||(n={}),n[l]=s[l])}else n||(i||(i=[]),i.push(c,n)),n=s;else c==="dangerouslySetInnerHTML"?(s=s?s.__html:void 0,o=o?o.__html:void 0,s!=null&&o!==s&&(i=i||[]).push(c,s)):c==="children"?typeof s!="string"&&typeof s!="number"||(i=i||[]).push(c,""+s):c!=="suppressContentEditableWarning"&&c!=="suppressHydrationWarning"&&(nr.hasOwnProperty(c)?(s!=null&&c==="onScroll"&&V("scroll",e),i||o===s||(i=[])):(i=i||[]).push(c,s))}n&&(i=i||[]).push("style",n);var c=i;(t.updateQueue=c)&&(t.flags|=4)}};Uc=function(e,t,n,r){n!==r&&(t.flags|=4)};function Un(e,t){if(!$)switch(e.tailMode){case"hidden":t=e.tail;for(var n=null;t!==null;)t.alternate!==null&&(n=t),t=t.sibling;n===null?e.tail=null:n.sibling=null;break;case"collapsed":n=e.tail;for(var r=null;n!==null;)n.alternate!==null&&(r=n),n=n.sibling;r===null?t||e.tail===null?e.tail=null:e.tail.sibling=null:r.sibling=null}}function de(e){var t=e.alternate!==null&&e.alternate.child===e.child,n=0,r=0;if(t)for(var a=e.child;a!==null;)n|=a.lanes|a.childLanes,r|=a.subtreeFlags&14680064,r|=a.flags&14680064,a.return=e,a=a.sibling;else for(a=e.child;a!==null;)n|=a.lanes|a.childLanes,r|=a.subtreeFlags,r|=a.flags,a.return=e,a=a.sibling;return e.subtreeFlags|=r,e.childLanes=n,t}function xf(e,t,n){var r=t.pendingProps;switch($l(t),t.tag){case 2:case 16:case 15:case 0:case 11:case 7:case 8:case 12:case 9:case 14:return de(t),null;case 1:return Ee(t.type)&&xa(),de(t),null;case 3:return r=t.stateNode,_n(),H(Se),H(fe),Jl(),r.pendingContext&&(r.context=r.pendingContext,r.pendingContext=null),(e===null||e.child===null)&&(Kr(t)?t.flags|=4:e===null||e.memoizedState.isDehydrated&&!(t.flags&256)||(t.flags|=1024,Ve!==null&&(Pl(Ve),Ve=null))),vl(e,t),de(t),null;case 5:Zl(t);var a=Ht(mr.current);if(n=t.type,e!==null&&t.stateNode!=null)jc(e,t,n,r,a),e.ref!==t.ref&&(t.flags|=512,t.flags|=2097152);else{if(!r){if(t.stateNode===null)throw Error(S(166));return de(t),null}if(e=Ht(Je.current),Kr(t)){r=t.stateNode,n=t.type;var i=t.memoizedProps;switch(r[qe]=t,r[pr]=i,e=(t.mode&1)!==0,n){case"dialog":V("cancel",r),V("close",r);break;case"iframe":case"object":case"embed":V("load",r);break;case"video":case"audio":for(a=0;a<Qn.length;a++)V(Qn[a],r);break;case"source":V("error",r);break;case"img":case"image":case"link":V("error",r),V("load",r);break;case"details":V("toggle",r);break;case"input":rs(r,i),V("invalid",r);break;case"select":r._wrapperState={wasMultiple:!!i.multiple},V("invalid",r);break;case"textarea":is(r,i),V("invalid",r)}Wi(n,i),a=null;for(var l in i)if(i.hasOwnProperty(l)){var o=i[l];l==="children"?typeof o=="string"?r.textContent!==o&&(i.suppressHydrationWarning!==!0&&Gr(r.textContent,o,e),a=["children",o]):typeof o=="number"&&r.textContent!==""+o&&(i.suppressHydrationWarning!==!0&&Gr(r.textContent,o,e),a=["children",""+o]):nr.hasOwnProperty(l)&&o!=null&&l==="onScroll"&&V("scroll",r)}switch(n){case"input":Ir(r),as(r,i,!0);break;case"textarea":Ir(r),ls(r);break;case"select":case"option":break;default:typeof i.onClick=="function"&&(r.onclick=va)}r=a,t.updateQueue=r,r!==null&&(t.flags|=4)}else{l=a.nodeType===9?a:a.ownerDocument,e==="http://www.w3.org/1999/xhtml"&&(e=mu(n)),e==="http://www.w3.org/1999/xhtml"?n==="script"?(e=l.createElement("div"),e.innerHTML="<script><\/script>",e=e.removeChild(e.firstChild)):typeof r.is=="string"?e=l.createElement(n,{is:r.is}):(e=l.createElement(n),n==="select"&&(l=e,r.multiple?l.multiple=!0:r.size&&(l.size=r.size))):e=l.createElementNS(e,n),e[qe]=t,e[pr]=r,Ac(e,t,!1,!1),t.stateNode=e;e:{switch(l=Qi(n,r),n){case"dialog":V("cancel",e),V("close",e),a=r;break;case"iframe":case"object":case"embed":V("load",e),a=r;break;case"video":case"audio":for(a=0;a<Qn.length;a++)V(Qn[a],e);a=r;break;case"source":V("error",e),a=r;break;case"img":case"image":case"link":V("error",e),V("load",e),a=r;break;case"details":V("toggle",e),a=r;break;case"input":rs(e,r),a=Ui(e,r),V("invalid",e);break;case"option":a=r;break;case"select":e._wrapperState={wasMultiple:!!r.multiple},a=Y({},r,{value:void 0}),V("invalid",e);break;case"textarea":is(e,r),a=Hi(e,r),V("invalid",e);break;default:a=r}Wi(n,a),o=a;for(i in o)if(o.hasOwnProperty(i)){var s=o[i];i==="style"?yu(e,s):i==="dangerouslySetInnerHTML"?(s=s?s.__html:void 0,s!=null&&gu(e,s)):i==="children"?typeof s=="string"?(n!=="textarea"||s!=="")&&rr(e,s):typeof s=="number"&&rr(e,""+s):i!=="suppressContentEditableWarning"&&i!=="suppressHydrationWarning"&&i!=="autoFocus"&&(nr.hasOwnProperty(i)?s!=null&&i==="onScroll"&&V("scroll",e):s!=null&&Rl(e,i,s,l))}switch(n){case"input":Ir(e),as(e,r,!1);break;case"textarea":Ir(e),ls(e);break;case"option":r.value!=null&&e.setAttribute("value",""+bt(r.value));break;case"select":e.multiple=!!r.multiple,i=r.value,i!=null?gn(e,!!r.multiple,i,!1):r.defaultValue!=null&&gn(e,!!r.multiple,r.defaultValue,!0);break;default:typeof a.onClick=="function"&&(e.onclick=va)}switch(n){case"button":case"input":case"select":case"textarea":r=!!r.autoFocus;break e;case"img":r=!0;break e;default:r=!1}}r&&(t.flags|=4)}t.ref!==null&&(t.flags|=512,t.flags|=2097152)}return de(t),null;case 6:if(e&&t.stateNode!=null)Uc(e,t,e.memoizedProps,r);else{if(typeof r!="string"&&t.stateNode===null)throw Error(S(166));if(n=Ht(mr.current),Ht(Je.current),Kr(t)){if(r=t.stateNode,n=t.memoizedProps,r[qe]=t,(i=r.nodeValue!==n)&&(e=Ne,e!==null))switch(e.tag){case 3:Gr(r.nodeValue,n,(e.mode&1)!==0);break;case 5:e.memoizedProps.suppressHydrationWarning!==!0&&Gr(r.nodeValue,n,(e.mode&1)!==0)}i&&(t.flags|=4)}else r=(n.nodeType===9?n:n.ownerDocument).createTextNode(r),r[qe]=t,t.stateNode=r}return de(t),null;case 13:if(H(W),r=t.memoizedState,e===null||e.memoizedState!==null&&e.memoizedState.dehydrated!==null){if($&&Pe!==null&&t.mode&1&&!(t.flags&128))ac(),En(),t.flags|=98560,i=!1;else if(i=Kr(t),r!==null&&r.dehydrated!==null){if(e===null){if(!i)throw Error(S(318));if(i=t.memoizedState,i=i!==null?i.dehydrated:null,!i)throw Error(S(317));i[qe]=t}else En(),!(t.flags&128)&&(t.memoizedState=null),t.flags|=4;de(t),i=!1}else Ve!==null&&(Pl(Ve),Ve=null),i=!0;if(!i)return t.flags&65536?t:null}return t.flags&128?(t.lanes=n,t):(r=r!==null,r!==(e!==null&&e.memoizedState!==null)&&r&&(t.child.flags|=8192,t.mode&1&&(e===null||W.current&1?te===0&&(te=3):po())),t.updateQueue!==null&&(t.flags|=4),de(t),null);case 4:return _n(),vl(e,t),e===null&&cr(t.stateNode.containerInfo),de(t),null;case 10:return Gl(t.type._context),de(t),null;case 17:return Ee(t.type)&&xa(),de(t),null;case 19:if(H(W),i=t.memoizedState,i===null)return de(t),null;if(r=(t.flags&128)!==0,l=i.rendering,l===null)if(r)Un(i,!1);else{if(te!==0||e!==null&&e.flags&128)for(e=t.child;e!==null;){if(l=Pa(e),l!==null){for(t.flags|=128,Un(i,!1),r=l.updateQueue,r!==null&&(t.updateQueue=r,t.flags|=4),t.subtreeFlags=0,r=n,n=t.child;n!==null;)i=n,e=r,i.flags&=14680066,l=i.alternate,l===null?(i.childLanes=0,i.lanes=e,i.child=null,i.subtreeFlags=0,i.memoizedProps=null,i.memoizedState=null,i.updateQueue=null,i.dependencies=null,i.stateNode=null):(i.childLanes=l.childLanes,i.lanes=l.lanes,i.child=l.child,i.subtreeFlags=0,i.deletions=null,i.memoizedProps=l.memoizedProps,i.memoizedState=l.memoizedState,i.updateQueue=l.updateQueue,i.type=l.type,e=l.dependencies,i.dependencies=e===null?null:{lanes:e.lanes,firstContext:e.firstContext}),n=n.sibling;return B(W,W.current&1|2),t.child}e=e.sibling}i.tail!==null&&X()>Nn&&(t.flags|=128,r=!0,Un(i,!1),t.lanes=4194304)}else{if(!r)if(e=Pa(l),e!==null){if(t.flags|=128,r=!0,n=e.updateQueue,n!==null&&(t.updateQueue=n,t.flags|=4),Un(i,!0),i.tail===null&&i.tailMode==="hidden"&&!l.alternate&&!$)return de(t),null}else 2*X()-i.renderingStartTime>Nn&&n!==1073741824&&(t.flags|=128,r=!0,Un(i,!1),t.lanes=4194304);i.isBackwards?(l.sibling=t.child,t.child=l):(n=i.last,n!==null?n.sibling=l:t.child=l,i.last=l)}return i.tail!==null?(t=i.tail,i.rendering=t,i.tail=t.sibling,i.renderingStartTime=X(),t.sibling=null,n=W.current,B(W,r?n&1|2:n&1),t):(de(t),null);case 22:case 23:return co(),r=t.memoizedState!==null,e!==null&&e.memoizedState!==null!==r&&(t.flags|=8192),r&&t.mode&1?_e&1073741824&&(de(t),t.subtreeFlags&6&&(t.flags|=8192)):de(t),null;case 24:return null;case 25:return null}throw Error(S(156,t.tag))}function wf(e,t){switch($l(t),t.tag){case 1:return Ee(t.type)&&xa(),e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 3:return _n(),H(Se),H(fe),Jl(),e=t.flags,e&65536&&!(e&128)?(t.flags=e&-65537|128,t):null;case 5:return Zl(t),null;case 13:if(H(W),e=t.memoizedState,e!==null&&e.dehydrated!==null){if(t.alternate===null)throw Error(S(340));En()}return e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 19:return H(W),null;case 4:return _n(),null;case 10:return Gl(t.type._context),null;case 22:case 23:return co(),null;case 24:return null;default:return null}}var Zr=!1,pe=!1,kf=typeof WeakSet=="function"?WeakSet:Set,z=null;function fn(e,t){var n=e.ref;if(n!==null)if(typeof n=="function")try{n(null)}catch(r){K(e,t,r)}else n.current=null}function xl(e,t,n){try{n()}catch(r){K(e,t,r)}}var Xs=!1;function Sf(e,t){if(nl=ga,e=Wu(),Vl(e)){if("selectionStart"in e)var n={start:e.selectionStart,end:e.selectionEnd};else e:{n=(n=e.ownerDocument)&&n.defaultView||window;var r=n.getSelection&&n.getSelection();if(r&&r.rangeCount!==0){n=r.anchorNode;var a=r.anchorOffset,i=r.focusNode;r=r.focusOffset;try{n.nodeType,i.nodeType}catch{n=null;break e}var l=0,o=-1,s=-1,c=0,m=0,f=e,g=null;t:for(;;){for(var y;f!==n||a!==0&&f.nodeType!==3||(o=l+a),f!==i||r!==0&&f.nodeType!==3||(s=l+r),f.nodeType===3&&(l+=f.nodeValue.length),(y=f.firstChild)!==null;)g=f,f=y;for(;;){if(f===e)break t;if(g===n&&++c===a&&(o=l),g===i&&++m===r&&(s=l),(y=f.nextSibling)!==null)break;f=g,g=f.parentNode}f=y}n=o===-1||s===-1?null:{start:o,end:s}}else n=null}n=n||{start:0,end:0}}else n=null;for(rl={focusedElem:e,selectionRange:n},ga=!1,z=t;z!==null;)if(t=z,e=t.child,(t.subtreeFlags&1028)!==0&&e!==null)e.return=t,z=e;else for(;z!==null;){t=z;try{var k=t.alternate;if(t.flags&1024)switch(t.tag){case 0:case 11:case 15:break;case 1:if(k!==null){var x=k.memoizedProps,P=k.memoizedState,d=t.stateNode,u=d.getSnapshotBeforeUpdate(t.elementType===t.type?x:Ue(t.type,x),P);d.__reactInternalSnapshotBeforeUpdate=u}break;case 3:var p=t.stateNode.containerInfo;p.nodeType===1?p.textContent="":p.nodeType===9&&p.documentElement&&p.removeChild(p.documentElement);break;case 5:case 6:case 4:case 17:break;default:throw Error(S(163))}}catch(h){K(t,t.return,h)}if(e=t.sibling,e!==null){e.return=t.return,z=e;break}z=t.return}return k=Xs,Xs=!1,k}function Jn(e,t,n){var r=t.updateQueue;if(r=r!==null?r.lastEffect:null,r!==null){var a=r=r.next;do{if((a.tag&e)===e){var i=a.destroy;a.destroy=void 0,i!==void 0&&xl(t,n,i)}a=a.next}while(a!==r)}}function Va(e,t){if(t=t.updateQueue,t=t!==null?t.lastEffect:null,t!==null){var n=t=t.next;do{if((n.tag&e)===e){var r=n.create;n.destroy=r()}n=n.next}while(n!==t)}}function wl(e){var t=e.ref;if(t!==null){var n=e.stateNode;switch(e.tag){case 5:e=n;break;default:e=n}typeof t=="function"?t(e):t.current=e}}function Bc(e){var t=e.alternate;t!==null&&(e.alternate=null,Bc(t)),e.child=null,e.deletions=null,e.sibling=null,e.tag===5&&(t=e.stateNode,t!==null&&(delete t[qe],delete t[pr],delete t[ll],delete t[rf],delete t[af])),e.stateNode=null,e.return=null,e.dependencies=null,e.memoizedProps=null,e.memoizedState=null,e.pendingProps=null,e.stateNode=null,e.updateQueue=null}function Vc(e){return e.tag===5||e.tag===3||e.tag===4}function qs(e){e:for(;;){for(;e.sibling===null;){if(e.return===null||Vc(e.return))return null;e=e.return}for(e.sibling.return=e.return,e=e.sibling;e.tag!==5&&e.tag!==6&&e.tag!==18;){if(e.flags&2||e.child===null||e.tag===4)continue e;e.child.return=e,e=e.child}if(!(e.flags&2))return e.stateNode}}function kl(e,t,n){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?n.nodeType===8?n.parentNode.insertBefore(e,t):n.insertBefore(e,t):(n.nodeType===8?(t=n.parentNode,t.insertBefore(e,n)):(t=n,t.appendChild(e)),n=n._reactRootContainer,n!=null||t.onclick!==null||(t.onclick=va));else if(r!==4&&(e=e.child,e!==null))for(kl(e,t,n),e=e.sibling;e!==null;)kl(e,t,n),e=e.sibling}function Sl(e,t,n){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?n.insertBefore(e,t):n.appendChild(e);else if(r!==4&&(e=e.child,e!==null))for(Sl(e,t,n),e=e.sibling;e!==null;)Sl(e,t,n),e=e.sibling}var ie=null,Be=!1;function ht(e,t,n){for(n=n.child;n!==null;)Hc(e,t,n),n=n.sibling}function Hc(e,t,n){if(Ze&&typeof Ze.onCommitFiberUnmount=="function")try{Ze.onCommitFiberUnmount(Oa,n)}catch{}switch(n.tag){case 5:pe||fn(n,t);case 6:var r=ie,a=Be;ie=null,ht(e,t,n),ie=r,Be=a,ie!==null&&(Be?(e=ie,n=n.stateNode,e.nodeType===8?e.parentNode.removeChild(n):e.removeChild(n)):ie.removeChild(n.stateNode));break;case 18:ie!==null&&(Be?(e=ie,n=n.stateNode,e.nodeType===8?_i(e.parentNode,n):e.nodeType===1&&_i(e,n),or(e)):_i(ie,n.stateNode));break;case 4:r=ie,a=Be,ie=n.stateNode.containerInfo,Be=!0,ht(e,t,n),ie=r,Be=a;break;case 0:case 11:case 14:case 15:if(!pe&&(r=n.updateQueue,r!==null&&(r=r.lastEffect,r!==null))){a=r=r.next;do{var i=a,l=i.destroy;i=i.tag,l!==void 0&&(i&2||i&4)&&xl(n,t,l),a=a.next}while(a!==r)}ht(e,t,n);break;case 1:if(!pe&&(fn(n,t),r=n.stateNode,typeof r.componentWillUnmount=="function"))try{r.props=n.memoizedProps,r.state=n.memoizedState,r.componentWillUnmount()}catch(o){K(n,t,o)}ht(e,t,n);break;case 21:ht(e,t,n);break;case 22:n.mode&1?(pe=(r=pe)||n.memoizedState!==null,ht(e,t,n),pe=r):ht(e,t,n);break;default:ht(e,t,n)}}function Zs(e){var t=e.updateQueue;if(t!==null){e.updateQueue=null;var n=e.stateNode;n===null&&(n=e.stateNode=new kf),t.forEach(function(r){var a=bf.bind(null,e,r);n.has(r)||(n.add(r),r.then(a,a))})}}function je(e,t){var n=t.deletions;if(n!==null)for(var r=0;r<n.length;r++){var a=n[r];try{var i=e,l=t,o=l;e:for(;o!==null;){switch(o.tag){case 5:ie=o.stateNode,Be=!1;break e;case 3:ie=o.stateNode.containerInfo,Be=!0;break e;case 4:ie=o.stateNode.containerInfo,Be=!0;break e}o=o.return}if(ie===null)throw Error(S(160));Hc(i,l,a),ie=null,Be=!1;var s=a.alternate;s!==null&&(s.return=null),a.return=null}catch(c){K(a,t,c)}}if(t.subtreeFlags&12854)for(t=t.child;t!==null;)$c(t,e),t=t.sibling}function $c(e,t){var n=e.alternate,r=e.flags;switch(e.tag){case 0:case 11:case 14:case 15:if(je(t,e),Ke(e),r&4){try{Jn(3,e,e.return),Va(3,e)}catch(x){K(e,e.return,x)}try{Jn(5,e,e.return)}catch(x){K(e,e.return,x)}}break;case 1:je(t,e),Ke(e),r&512&&n!==null&&fn(n,n.return);break;case 5:if(je(t,e),Ke(e),r&512&&n!==null&&fn(n,n.return),e.flags&32){var a=e.stateNode;try{rr(a,"")}catch(x){K(e,e.return,x)}}if(r&4&&(a=e.stateNode,a!=null)){var i=e.memoizedProps,l=n!==null?n.memoizedProps:i,o=e.type,s=e.updateQueue;if(e.updateQueue=null,s!==null)try{o==="input"&&i.type==="radio"&&i.name!=null&&pu(a,i),Qi(o,l);var c=Qi(o,i);for(l=0;l<s.length;l+=2){var m=s[l],f=s[l+1];m==="style"?yu(a,f):m==="dangerouslySetInnerHTML"?gu(a,f):m==="children"?rr(a,f):Rl(a,m,f,c)}switch(o){case"input":Bi(a,i);break;case"textarea":fu(a,i);break;case"select":var g=a._wrapperState.wasMultiple;a._wrapperState.wasMultiple=!!i.multiple;var y=i.value;y!=null?gn(a,!!i.multiple,y,!1):g!==!!i.multiple&&(i.defaultValue!=null?gn(a,!!i.multiple,i.defaultValue,!0):gn(a,!!i.multiple,i.multiple?[]:"",!1))}a[pr]=i}catch(x){K(e,e.return,x)}}break;case 6:if(je(t,e),Ke(e),r&4){if(e.stateNode===null)throw Error(S(162));a=e.stateNode,i=e.memoizedProps;try{a.nodeValue=i}catch(x){K(e,e.return,x)}}break;case 3:if(je(t,e),Ke(e),r&4&&n!==null&&n.memoizedState.isDehydrated)try{or(t.containerInfo)}catch(x){K(e,e.return,x)}break;case 4:je(t,e),Ke(e);break;case 13:je(t,e),Ke(e),a=e.child,a.flags&8192&&(i=a.memoizedState!==null,a.stateNode.isHidden=i,!i||a.alternate!==null&&a.alternate.memoizedState!==null||(so=X())),r&4&&Zs(e);break;case 22:if(m=n!==null&&n.memoizedState!==null,e.mode&1?(pe=(c=pe)||m,je(t,e),pe=c):je(t,e),Ke(e),r&8192){if(c=e.memoizedState!==null,(e.stateNode.isHidden=c)&&!m&&e.mode&1)for(z=e,m=e.child;m!==null;){for(f=z=m;z!==null;){switch(g=z,y=g.child,g.tag){case 0:case 11:case 14:case 15:Jn(4,g,g.return);break;case 1:fn(g,g.return);var k=g.stateNode;if(typeof k.componentWillUnmount=="function"){r=g,n=g.return;try{t=r,k.props=t.memoizedProps,k.state=t.memoizedState,k.componentWillUnmount()}catch(x){K(r,n,x)}}break;case 5:fn(g,g.return);break;case 22:if(g.memoizedState!==null){eu(f);continue}}y!==null?(y.return=g,z=y):eu(f)}m=m.sibling}e:for(m=null,f=e;;){if(f.tag===5){if(m===null){m=f;try{a=f.stateNode,c?(i=a.style,typeof i.setProperty=="function"?i.setProperty("display","none","important"):i.display="none"):(o=f.stateNode,s=f.memoizedProps.style,l=s!=null&&s.hasOwnProperty("display")?s.display:null,o.style.display=hu("display",l))}catch(x){K(e,e.return,x)}}}else if(f.tag===6){if(m===null)try{f.stateNode.nodeValue=c?"":f.memoizedProps}catch(x){K(e,e.return,x)}}else if((f.tag!==22&&f.tag!==23||f.memoizedState===null||f===e)&&f.child!==null){f.child.return=f,f=f.child;continue}if(f===e)break e;for(;f.sibling===null;){if(f.return===null||f.return===e)break e;m===f&&(m=null),f=f.return}m===f&&(m=null),f.sibling.return=f.return,f=f.sibling}}break;case 19:je(t,e),Ke(e),r&4&&Zs(e);break;case 21:break;default:je(t,e),Ke(e)}}function Ke(e){var t=e.flags;if(t&2){try{e:{for(var n=e.return;n!==null;){if(Vc(n)){var r=n;break e}n=n.return}throw Error(S(160))}switch(r.tag){case 5:var a=r.stateNode;r.flags&32&&(rr(a,""),r.flags&=-33);var i=qs(e);Sl(e,i,a);break;case 3:case 4:var l=r.stateNode.containerInfo,o=qs(e);kl(e,o,l);break;default:throw Error(S(161))}}catch(s){K(e,e.return,s)}e.flags&=-3}t&4096&&(e.flags&=-4097)}function Ef(e,t,n){z=e,Wc(e,t,n)}function Wc(e,t,n){for(var r=(e.mode&1)!==0;z!==null;){var a=z,i=a.child;if(a.tag===22&&r){var l=a.memoizedState!==null||Zr;if(!l){var o=a.alternate,s=o!==null&&o.memoizedState!==null||pe;o=Zr;var c=pe;if(Zr=l,(pe=s)&&!c)for(z=a;z!==null;)l=z,s=l.child,l.tag===22&&l.memoizedState!==null?tu(a):s!==null?(s.return=l,z=s):tu(a);for(;i!==null;)z=i,Wc(i,t,n),i=i.sibling;z=a,Zr=o,pe=c}Js(e,t,n)}else a.subtreeFlags&8772&&i!==null?(i.return=a,z=i):Js(e,t,n)}}function Js(e){for(;z!==null;){var t=z;if(t.flags&8772){var n=t.alternate;try{if(t.flags&8772)switch(t.tag){case 0:case 11:case 15:pe||Va(5,t);break;case 1:var r=t.stateNode;if(t.flags&4&&!pe)if(n===null)r.componentDidMount();else{var a=t.elementType===t.type?n.memoizedProps:Ue(t.type,n.memoizedProps);r.componentDidUpdate(a,n.memoizedState,r.__reactInternalSnapshotBeforeUpdate)}var i=t.updateQueue;i!==null&&Ms(t,i,r);break;case 3:var l=t.updateQueue;if(l!==null){if(n=null,t.child!==null)switch(t.child.tag){case 5:n=t.child.stateNode;break;case 1:n=t.child.stateNode}Ms(t,l,n)}break;case 5:var o=t.stateNode;if(n===null&&t.flags&4){n=o;var s=t.memoizedProps;switch(t.type){case"button":case"input":case"select":case"textarea":s.autoFocus&&n.focus();break;case"img":s.src&&(n.src=s.src)}}break;case 6:break;case 4:break;case 12:break;case 13:if(t.memoizedState===null){var c=t.alternate;if(c!==null){var m=c.memoizedState;if(m!==null){var f=m.dehydrated;f!==null&&or(f)}}}break;case 19:case 17:case 21:case 22:case 23:case 25:break;default:throw Error(S(163))}pe||t.flags&512&&wl(t)}catch(g){K(t,t.return,g)}}if(t===e){z=null;break}if(n=t.sibling,n!==null){n.return=t.return,z=n;break}z=t.return}}function eu(e){for(;z!==null;){var t=z;if(t===e){z=null;break}var n=t.sibling;if(n!==null){n.return=t.return,z=n;break}z=t.return}}function tu(e){for(;z!==null;){var t=z;try{switch(t.tag){case 0:case 11:case 15:var n=t.return;try{Va(4,t)}catch(s){K(t,n,s)}break;case 1:var r=t.stateNode;if(typeof r.componentDidMount=="function"){var a=t.return;try{r.componentDidMount()}catch(s){K(t,a,s)}}var i=t.return;try{wl(t)}catch(s){K(t,i,s)}break;case 5:var l=t.return;try{wl(t)}catch(s){K(t,l,s)}}}catch(s){K(t,t.return,s)}if(t===e){z=null;break}var o=t.sibling;if(o!==null){o.return=t.return,z=o;break}z=t.return}}var Cf=Math.ceil,Ra=ct.ReactCurrentDispatcher,lo=ct.ReactCurrentOwner,Fe=ct.ReactCurrentBatchConfig,F=0,re=null,q=null,le=0,_e=0,mn=Ot(0),te=0,vr=null,Kt=0,Ha=0,oo=0,er=null,we=null,so=0,Nn=1/0,tt=null,Ta=!1,El=null,zt=null,Jr=!1,St=null,ba=0,tr=0,Cl=null,oa=-1,sa=0;function ye(){return F&6?X():oa!==-1?oa:oa=X()}function Rt(e){return e.mode&1?F&2&&le!==0?le&-le:of.transition!==null?(sa===0&&(sa=Ru()),sa):(e=M,e!==0||(e=window.event,e=e===void 0?16:Iu(e.type)),e):1}function $e(e,t,n,r){if(50<tr)throw tr=0,Cl=null,Error(S(185));xr(e,n,r),(!(F&2)||e!==re)&&(e===re&&(!(F&2)&&(Ha|=n),te===4&&wt(e,le)),Ce(e,r),n===1&&F===0&&!(t.mode&1)&&(Nn=X()+500,ja&&Ft()))}function Ce(e,t){var n=e.callbackNode;sp(e,t);var r=ma(e,e===re?le:0);if(r===0)n!==null&&us(n),e.callbackNode=null,e.callbackPriority=0;else if(t=r&-r,e.callbackPriority!==t){if(n!=null&&us(n),t===1)e.tag===0?lf(nu.bind(null,e)):tc(nu.bind(null,e)),tf(function(){!(F&6)&&Ft()}),n=null;else{switch(Tu(r)){case 1:n=Ol;break;case 4:n=Nu;break;case 16:n=fa;break;case 536870912:n=zu;break;default:n=fa}n=Jc(n,Qc.bind(null,e))}e.callbackPriority=t,e.callbackNode=n}}function Qc(e,t){if(oa=-1,sa=0,F&6)throw Error(S(327));var n=e.callbackNode;if(wn()&&e.callbackNode!==n)return null;var r=ma(e,e===re?le:0);if(r===0)return null;if(r&30||r&e.expiredLanes||t)t=La(e,r);else{t=r;var a=F;F|=2;var i=Gc();(re!==e||le!==t)&&(tt=null,Nn=X()+500,$t(e,t));do try{Nf();break}catch(o){Yc(e,o)}while(!0);Yl(),Ra.current=i,F=a,q!==null?t=0:(re=null,le=0,t=te)}if(t!==0){if(t===2&&(a=qi(e),a!==0&&(r=a,t=_l(e,a))),t===1)throw n=vr,$t(e,0),wt(e,r),Ce(e,X()),n;if(t===6)wt(e,r);else{if(a=e.current.alternate,!(r&30)&&!_f(a)&&(t=La(e,r),t===2&&(i=qi(e),i!==0&&(r=i,t=_l(e,i))),t===1))throw n=vr,$t(e,0),wt(e,r),Ce(e,X()),n;switch(e.finishedWork=a,e.finishedLanes=r,t){case 0:case 1:throw Error(S(345));case 2:Ut(e,we,tt);break;case 3:if(wt(e,r),(r&130023424)===r&&(t=so+500-X(),10<t)){if(ma(e,0)!==0)break;if(a=e.suspendedLanes,(a&r)!==r){ye(),e.pingedLanes|=e.suspendedLanes&a;break}e.timeoutHandle=il(Ut.bind(null,e,we,tt),t);break}Ut(e,we,tt);break;case 4:if(wt(e,r),(r&4194240)===r)break;for(t=e.eventTimes,a=-1;0<r;){var l=31-He(r);i=1<<l,l=t[l],l>a&&(a=l),r&=~i}if(r=a,r=X()-r,r=(120>r?120:480>r?480:1080>r?1080:1920>r?1920:3e3>r?3e3:4320>r?4320:1960*Cf(r/1960))-r,10<r){e.timeoutHandle=il(Ut.bind(null,e,we,tt),r);break}Ut(e,we,tt);break;case 5:Ut(e,we,tt);break;default:throw Error(S(329))}}}return Ce(e,X()),e.callbackNode===n?Qc.bind(null,e):null}function _l(e,t){var n=er;return e.current.memoizedState.isDehydrated&&($t(e,t).flags|=256),e=La(e,t),e!==2&&(t=we,we=n,t!==null&&Pl(t)),e}function Pl(e){we===null?we=e:we.push.apply(we,e)}function _f(e){for(var t=e;;){if(t.flags&16384){var n=t.updateQueue;if(n!==null&&(n=n.stores,n!==null))for(var r=0;r<n.length;r++){var a=n[r],i=a.getSnapshot;a=a.value;try{if(!We(i(),a))return!1}catch{return!1}}}if(n=t.child,t.subtreeFlags&16384&&n!==null)n.return=t,t=n;else{if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return!0;t=t.return}t.sibling.return=t.return,t=t.sibling}}return!0}function wt(e,t){for(t&=~oo,t&=~Ha,e.suspendedLanes|=t,e.pingedLanes&=~t,e=e.expirationTimes;0<t;){var n=31-He(t),r=1<<n;e[n]=-1,t&=~r}}function nu(e){if(F&6)throw Error(S(327));wn();var t=ma(e,0);if(!(t&1))return Ce(e,X()),null;var n=La(e,t);if(e.tag!==0&&n===2){var r=qi(e);r!==0&&(t=r,n=_l(e,r))}if(n===1)throw n=vr,$t(e,0),wt(e,t),Ce(e,X()),n;if(n===6)throw Error(S(345));return e.finishedWork=e.current.alternate,e.finishedLanes=t,Ut(e,we,tt),Ce(e,X()),null}function uo(e,t){var n=F;F|=1;try{return e(t)}finally{F=n,F===0&&(Nn=X()+500,ja&&Ft())}}function Xt(e){St!==null&&St.tag===0&&!(F&6)&&wn();var t=F;F|=1;var n=Fe.transition,r=M;try{if(Fe.transition=null,M=1,e)return e()}finally{M=r,Fe.transition=n,F=t,!(F&6)&&Ft()}}function co(){_e=mn.current,H(mn)}function $t(e,t){e.finishedWork=null,e.finishedLanes=0;var n=e.timeoutHandle;if(n!==-1&&(e.timeoutHandle=-1,ef(n)),q!==null)for(n=q.return;n!==null;){var r=n;switch($l(r),r.tag){case 1:r=r.type.childContextTypes,r!=null&&xa();break;case 3:_n(),H(Se),H(fe),Jl();break;case 5:Zl(r);break;case 4:_n();break;case 13:H(W);break;case 19:H(W);break;case 10:Gl(r.type._context);break;case 22:case 23:co()}n=n.return}if(re=e,q=e=Tt(e.current,null),le=_e=t,te=0,vr=null,oo=Ha=Kt=0,we=er=null,Vt!==null){for(t=0;t<Vt.length;t++)if(n=Vt[t],r=n.interleaved,r!==null){n.interleaved=null;var a=r.next,i=n.pending;if(i!==null){var l=i.next;i.next=a,r.next=l}n.pending=r}Vt=null}return e}function Yc(e,t){do{var n=q;try{if(Yl(),aa.current=za,Na){for(var r=Q.memoizedState;r!==null;){var a=r.queue;a!==null&&(a.pending=null),r=r.next}Na=!1}if(Gt=0,ne=ee=Q=null,Zn=!1,gr=0,lo.current=null,n===null||n.return===null){te=1,vr=t,q=null;break}e:{var i=e,l=n.return,o=n,s=t;if(t=le,o.flags|=32768,s!==null&&typeof s=="object"&&typeof s.then=="function"){var c=s,m=o,f=m.tag;if(!(m.mode&1)&&(f===0||f===11||f===15)){var g=m.alternate;g?(m.updateQueue=g.updateQueue,m.memoizedState=g.memoizedState,m.lanes=g.lanes):(m.updateQueue=null,m.memoizedState=null)}var y=Hs(l);if(y!==null){y.flags&=-257,$s(y,l,o,i,t),y.mode&1&&Vs(i,c,t),t=y,s=c;var k=t.updateQueue;if(k===null){var x=new Set;x.add(s),t.updateQueue=x}else k.add(s);break e}else{if(!(t&1)){Vs(i,c,t),po();break e}s=Error(S(426))}}else if($&&o.mode&1){var P=Hs(l);if(P!==null){!(P.flags&65536)&&(P.flags|=256),$s(P,l,o,i,t),Wl(Pn(s,o));break e}}i=s=Pn(s,o),te!==4&&(te=2),er===null?er=[i]:er.push(i),i=l;do{switch(i.tag){case 3:i.flags|=65536,t&=-t,i.lanes|=t;var d=Tc(i,s,t);Is(i,d);break e;case 1:o=s;var u=i.type,p=i.stateNode;if(!(i.flags&128)&&(typeof u.getDerivedStateFromError=="function"||p!==null&&typeof p.componentDidCatch=="function"&&(zt===null||!zt.has(p)))){i.flags|=65536,t&=-t,i.lanes|=t;var h=bc(i,o,t);Is(i,h);break e}}i=i.return}while(i!==null)}Xc(n)}catch(v){t=v,q===n&&n!==null&&(q=n=n.return);continue}break}while(!0)}function Gc(){var e=Ra.current;return Ra.current=za,e===null?za:e}function po(){(te===0||te===3||te===2)&&(te=4),re===null||!(Kt&268435455)&&!(Ha&268435455)||wt(re,le)}function La(e,t){var n=F;F|=2;var r=Gc();(re!==e||le!==t)&&(tt=null,$t(e,t));do try{Pf();break}catch(a){Yc(e,a)}while(!0);if(Yl(),F=n,Ra.current=r,q!==null)throw Error(S(261));return re=null,le=0,te}function Pf(){for(;q!==null;)Kc(q)}function Nf(){for(;q!==null&&!Jd();)Kc(q)}function Kc(e){var t=Zc(e.alternate,e,_e);e.memoizedProps=e.pendingProps,t===null?Xc(e):q=t,lo.current=null}function Xc(e){var t=e;do{var n=t.alternate;if(e=t.return,t.flags&32768){if(n=wf(n,t),n!==null){n.flags&=32767,q=n;return}if(e!==null)e.flags|=32768,e.subtreeFlags=0,e.deletions=null;else{te=6,q=null;return}}else if(n=xf(n,t,_e),n!==null){q=n;return}if(t=t.sibling,t!==null){q=t;return}q=t=e}while(t!==null);te===0&&(te=5)}function Ut(e,t,n){var r=M,a=Fe.transition;try{Fe.transition=null,M=1,zf(e,t,n,r)}finally{Fe.transition=a,M=r}return null}function zf(e,t,n,r){do wn();while(St!==null);if(F&6)throw Error(S(327));n=e.finishedWork;var a=e.finishedLanes;if(n===null)return null;if(e.finishedWork=null,e.finishedLanes=0,n===e.current)throw Error(S(177));e.callbackNode=null,e.callbackPriority=0;var i=n.lanes|n.childLanes;if(up(e,i),e===re&&(q=re=null,le=0),!(n.subtreeFlags&2064)&&!(n.flags&2064)||Jr||(Jr=!0,Jc(fa,function(){return wn(),null})),i=(n.flags&15990)!==0,n.subtreeFlags&15990||i){i=Fe.transition,Fe.transition=null;var l=M;M=1;var o=F;F|=4,lo.current=null,Sf(e,n),$c(n,e),Kp(rl),ga=!!nl,rl=nl=null,e.current=n,Ef(n,e,a),ep(),F=o,M=l,Fe.transition=i}else e.current=n;if(Jr&&(Jr=!1,St=e,ba=a),i=e.pendingLanes,i===0&&(zt=null),rp(n.stateNode,r),Ce(e,X()),t!==null)for(r=e.onRecoverableError,n=0;n<t.length;n++)a=t[n],r(a.value,{componentStack:a.stack,digest:a.digest});if(Ta)throw Ta=!1,e=El,El=null,e;return ba&1&&e.tag!==0&&wn(),i=e.pendingLanes,i&1?e===Cl?tr++:(tr=0,Cl=e):tr=0,Ft(),null}function wn(){if(St!==null){var e=Tu(ba),t=Fe.transition,n=M;try{if(Fe.transition=null,M=16>e?16:e,St===null)var r=!1;else{if(e=St,St=null,ba=0,F&6)throw Error(S(331));var a=F;for(F|=4,z=e.current;z!==null;){var i=z,l=i.child;if(z.flags&16){var o=i.deletions;if(o!==null){for(var s=0;s<o.length;s++){var c=o[s];for(z=c;z!==null;){var m=z;switch(m.tag){case 0:case 11:case 15:Jn(8,m,i)}var f=m.child;if(f!==null)f.return=m,z=f;else for(;z!==null;){m=z;var g=m.sibling,y=m.return;if(Bc(m),m===c){z=null;break}if(g!==null){g.return=y,z=g;break}z=y}}}var k=i.alternate;if(k!==null){var x=k.child;if(x!==null){k.child=null;do{var P=x.sibling;x.sibling=null,x=P}while(x!==null)}}z=i}}if(i.subtreeFlags&2064&&l!==null)l.return=i,z=l;else e:for(;z!==null;){if(i=z,i.flags&2048)switch(i.tag){case 0:case 11:case 15:Jn(9,i,i.return)}var d=i.sibling;if(d!==null){d.return=i.return,z=d;break e}z=i.return}}var u=e.current;for(z=u;z!==null;){l=z;var p=l.child;if(l.subtreeFlags&2064&&p!==null)p.return=l,z=p;else e:for(l=u;z!==null;){if(o=z,o.flags&2048)try{switch(o.tag){case 0:case 11:case 15:Va(9,o)}}catch(v){K(o,o.return,v)}if(o===l){z=null;break e}var h=o.sibling;if(h!==null){h.return=o.return,z=h;break e}z=o.return}}if(F=a,Ft(),Ze&&typeof Ze.onPostCommitFiberRoot=="function")try{Ze.onPostCommitFiberRoot(Oa,e)}catch{}r=!0}return r}finally{M=n,Fe.transition=t}}return!1}function ru(e,t,n){t=Pn(n,t),t=Tc(e,t,1),e=Nt(e,t,1),t=ye(),e!==null&&(xr(e,1,t),Ce(e,t))}function K(e,t,n){if(e.tag===3)ru(e,e,n);else for(;t!==null;){if(t.tag===3){ru(t,e,n);break}else if(t.tag===1){var r=t.stateNode;if(typeof t.type.getDerivedStateFromError=="function"||typeof r.componentDidCatch=="function"&&(zt===null||!zt.has(r))){e=Pn(n,e),e=bc(t,e,1),t=Nt(t,e,1),e=ye(),t!==null&&(xr(t,1,e),Ce(t,e));break}}t=t.return}}function Rf(e,t,n){var r=e.pingCache;r!==null&&r.delete(t),t=ye(),e.pingedLanes|=e.suspendedLanes&n,re===e&&(le&n)===n&&(te===4||te===3&&(le&130023424)===le&&500>X()-so?$t(e,0):oo|=n),Ce(e,t)}function qc(e,t){t===0&&(e.mode&1?(t=jr,jr<<=1,!(jr&130023424)&&(jr=4194304)):t=1);var n=ye();e=st(e,t),e!==null&&(xr(e,t,n),Ce(e,n))}function Tf(e){var t=e.memoizedState,n=0;t!==null&&(n=t.retryLane),qc(e,n)}function bf(e,t){var n=0;switch(e.tag){case 13:var r=e.stateNode,a=e.memoizedState;a!==null&&(n=a.retryLane);break;case 19:r=e.stateNode;break;default:throw Error(S(314))}r!==null&&r.delete(t),qc(e,n)}var Zc;Zc=function(e,t,n){if(e!==null)if(e.memoizedProps!==t.pendingProps||Se.current)ke=!0;else{if(!(e.lanes&n)&&!(t.flags&128))return ke=!1,vf(e,t,n);ke=!!(e.flags&131072)}else ke=!1,$&&t.flags&1048576&&nc(t,Sa,t.index);switch(t.lanes=0,t.tag){case 2:var r=t.type;la(e,t),e=t.pendingProps;var a=Sn(t,fe.current);xn(t,n),a=to(null,t,r,e,a,n);var i=no();return t.flags|=1,typeof a=="object"&&a!==null&&typeof a.render=="function"&&a.$$typeof===void 0?(t.tag=1,t.memoizedState=null,t.updateQueue=null,Ee(r)?(i=!0,wa(t)):i=!1,t.memoizedState=a.state!==null&&a.state!==void 0?a.state:null,Xl(t),a.updater=Ba,t.stateNode=a,a._reactInternals=t,pl(t,r,e,n),t=gl(null,t,r,!0,i,n)):(t.tag=0,$&&i&&Hl(t),he(null,t,a,n),t=t.child),t;case 16:r=t.elementType;e:{switch(la(e,t),e=t.pendingProps,a=r._init,r=a(r._payload),t.type=r,a=t.tag=Df(r),e=Ue(r,e),a){case 0:t=ml(null,t,r,e,n);break e;case 1:t=Ys(null,t,r,e,n);break e;case 11:t=Ws(null,t,r,e,n);break e;case 14:t=Qs(null,t,r,Ue(r.type,e),n);break e}throw Error(S(306,r,""))}return t;case 0:return r=t.type,a=t.pendingProps,a=t.elementType===r?a:Ue(r,a),ml(e,t,r,a,n);case 1:return r=t.type,a=t.pendingProps,a=t.elementType===r?a:Ue(r,a),Ys(e,t,r,a,n);case 3:e:{if(Fc(t),e===null)throw Error(S(387));r=t.pendingProps,i=t.memoizedState,a=i.element,sc(e,t),_a(t,r,null,n);var l=t.memoizedState;if(r=l.element,i.isDehydrated)if(i={element:r,isDehydrated:!1,cache:l.cache,pendingSuspenseBoundaries:l.pendingSuspenseBoundaries,transitions:l.transitions},t.updateQueue.baseState=i,t.memoizedState=i,t.flags&256){a=Pn(Error(S(423)),t),t=Gs(e,t,r,n,a);break e}else if(r!==a){a=Pn(Error(S(424)),t),t=Gs(e,t,r,n,a);break e}else for(Pe=Pt(t.stateNode.containerInfo.firstChild),Ne=t,$=!0,Ve=null,n=lc(t,null,r,n),t.child=n;n;)n.flags=n.flags&-3|4096,n=n.sibling;else{if(En(),r===a){t=ut(e,t,n);break e}he(e,t,r,n)}t=t.child}return t;case 5:return uc(t),e===null&&ul(t),r=t.type,a=t.pendingProps,i=e!==null?e.memoizedProps:null,l=a.children,al(r,a)?l=null:i!==null&&al(r,i)&&(t.flags|=32),Oc(e,t),he(e,t,l,n),t.child;case 6:return e===null&&ul(t),null;case 13:return Ic(e,t,n);case 4:return ql(t,t.stateNode.containerInfo),r=t.pendingProps,e===null?t.child=Cn(t,null,r,n):he(e,t,r,n),t.child;case 11:return r=t.type,a=t.pendingProps,a=t.elementType===r?a:Ue(r,a),Ws(e,t,r,a,n);case 7:return he(e,t,t.pendingProps,n),t.child;case 8:return he(e,t,t.pendingProps.children,n),t.child;case 12:return he(e,t,t.pendingProps.children,n),t.child;case 10:e:{if(r=t.type._context,a=t.pendingProps,i=t.memoizedProps,l=a.value,B(Ea,r._currentValue),r._currentValue=l,i!==null)if(We(i.value,l)){if(i.children===a.children&&!Se.current){t=ut(e,t,n);break e}}else for(i=t.child,i!==null&&(i.return=t);i!==null;){var o=i.dependencies;if(o!==null){l=i.child;for(var s=o.firstContext;s!==null;){if(s.context===r){if(i.tag===1){s=it(-1,n&-n),s.tag=2;var c=i.updateQueue;if(c!==null){c=c.shared;var m=c.pending;m===null?s.next=s:(s.next=m.next,m.next=s),c.pending=s}}i.lanes|=n,s=i.alternate,s!==null&&(s.lanes|=n),cl(i.return,n,t),o.lanes|=n;break}s=s.next}}else if(i.tag===10)l=i.type===t.type?null:i.child;else if(i.tag===18){if(l=i.return,l===null)throw Error(S(341));l.lanes|=n,o=l.alternate,o!==null&&(o.lanes|=n),cl(l,n,t),l=i.sibling}else l=i.child;if(l!==null)l.return=i;else for(l=i;l!==null;){if(l===t){l=null;break}if(i=l.sibling,i!==null){i.return=l.return,l=i;break}l=l.return}i=l}he(e,t,a.children,n),t=t.child}return t;case 9:return a=t.type,r=t.pendingProps.children,xn(t,n),a=Ie(a),r=r(a),t.flags|=1,he(e,t,r,n),t.child;case 14:return r=t.type,a=Ue(r,t.pendingProps),a=Ue(r.type,a),Qs(e,t,r,a,n);case 15:return Lc(e,t,t.type,t.pendingProps,n);case 17:return r=t.type,a=t.pendingProps,a=t.elementType===r?a:Ue(r,a),la(e,t),t.tag=1,Ee(r)?(e=!0,wa(t)):e=!1,xn(t,n),Rc(t,r,a),pl(t,r,a,n),gl(null,t,r,!0,e,n);case 19:return Mc(e,t,n);case 22:return Dc(e,t,n)}throw Error(S(156,t.tag))};function Jc(e,t){return Pu(e,t)}function Lf(e,t,n,r){this.tag=e,this.key=n,this.sibling=this.child=this.return=this.stateNode=this.type=this.elementType=null,this.index=0,this.ref=null,this.pendingProps=t,this.dependencies=this.memoizedState=this.updateQueue=this.memoizedProps=null,this.mode=r,this.subtreeFlags=this.flags=0,this.deletions=null,this.childLanes=this.lanes=0,this.alternate=null}function Oe(e,t,n,r){return new Lf(e,t,n,r)}function fo(e){return e=e.prototype,!(!e||!e.isReactComponent)}function Df(e){if(typeof e=="function")return fo(e)?1:0;if(e!=null){if(e=e.$$typeof,e===bl)return 11;if(e===Ll)return 14}return 2}function Tt(e,t){var n=e.alternate;return n===null?(n=Oe(e.tag,t,e.key,e.mode),n.elementType=e.elementType,n.type=e.type,n.stateNode=e.stateNode,n.alternate=e,e.alternate=n):(n.pendingProps=t,n.type=e.type,n.flags=0,n.subtreeFlags=0,n.deletions=null),n.flags=e.flags&14680064,n.childLanes=e.childLanes,n.lanes=e.lanes,n.child=e.child,n.memoizedProps=e.memoizedProps,n.memoizedState=e.memoizedState,n.updateQueue=e.updateQueue,t=e.dependencies,n.dependencies=t===null?null:{lanes:t.lanes,firstContext:t.firstContext},n.sibling=e.sibling,n.index=e.index,n.ref=e.ref,n}function ua(e,t,n,r,a,i){var l=2;if(r=e,typeof e=="function")fo(e)&&(l=1);else if(typeof e=="string")l=5;else e:switch(e){case rn:return Wt(n.children,a,i,t);case Tl:l=8,a|=8;break;case Ii:return e=Oe(12,n,t,a|2),e.elementType=Ii,e.lanes=i,e;case Mi:return e=Oe(13,n,t,a),e.elementType=Mi,e.lanes=i,e;case Ai:return e=Oe(19,n,t,a),e.elementType=Ai,e.lanes=i,e;case uu:return $a(n,a,i,t);default:if(typeof e=="object"&&e!==null)switch(e.$$typeof){case ou:l=10;break e;case su:l=9;break e;case bl:l=11;break e;case Ll:l=14;break e;case yt:l=16,r=null;break e}throw Error(S(130,e==null?e:typeof e,""))}return t=Oe(l,n,t,a),t.elementType=e,t.type=r,t.lanes=i,t}function Wt(e,t,n,r){return e=Oe(7,e,r,t),e.lanes=n,e}function $a(e,t,n,r){return e=Oe(22,e,r,t),e.elementType=uu,e.lanes=n,e.stateNode={isHidden:!1},e}function Di(e,t,n){return e=Oe(6,e,null,t),e.lanes=n,e}function Oi(e,t,n){return t=Oe(4,e.children!==null?e.children:[],e.key,t),t.lanes=n,t.stateNode={containerInfo:e.containerInfo,pendingChildren:null,implementation:e.implementation},t}function Of(e,t,n,r,a){this.tag=t,this.containerInfo=e,this.finishedWork=this.pingCache=this.current=this.pendingChildren=null,this.timeoutHandle=-1,this.callbackNode=this.pendingContext=this.context=null,this.callbackPriority=0,this.eventTimes=yi(0),this.expirationTimes=yi(-1),this.entangledLanes=this.finishedLanes=this.mutableReadLanes=this.expiredLanes=this.pingedLanes=this.suspendedLanes=this.pendingLanes=0,this.entanglements=yi(0),this.identifierPrefix=r,this.onRecoverableError=a,this.mutableSourceEagerHydrationData=null}function mo(e,t,n,r,a,i,l,o,s){return e=new Of(e,t,n,o,s),t===1?(t=1,i===!0&&(t|=8)):t=0,i=Oe(3,null,null,t),e.current=i,i.stateNode=e,i.memoizedState={element:r,isDehydrated:n,cache:null,transitions:null,pendingSuspenseBoundaries:null},Xl(i),e}function Ff(e,t,n){var r=3<arguments.length&&arguments[3]!==void 0?arguments[3]:null;return{$$typeof:nn,key:r==null?null:""+r,children:e,containerInfo:t,implementation:n}}function ed(e){if(!e)return Lt;e=e._reactInternals;e:{if(Zt(e)!==e||e.tag!==1)throw Error(S(170));var t=e;do{switch(t.tag){case 3:t=t.stateNode.context;break e;case 1:if(Ee(t.type)){t=t.stateNode.__reactInternalMemoizedMergedChildContext;break e}}t=t.return}while(t!==null);throw Error(S(171))}if(e.tag===1){var n=e.type;if(Ee(n))return ec(e,n,t)}return t}function td(e,t,n,r,a,i,l,o,s){return e=mo(n,r,!0,e,a,i,l,o,s),e.context=ed(null),n=e.current,r=ye(),a=Rt(n),i=it(r,a),i.callback=t??null,Nt(n,i,a),e.current.lanes=a,xr(e,a,r),Ce(e,r),e}function Wa(e,t,n,r){var a=t.current,i=ye(),l=Rt(a);return n=ed(n),t.context===null?t.context=n:t.pendingContext=n,t=it(i,l),t.payload={element:e},r=r===void 0?null:r,r!==null&&(t.callback=r),e=Nt(a,t,l),e!==null&&($e(e,a,l,i),ra(e,a,l)),l}function Da(e){if(e=e.current,!e.child)return null;switch(e.child.tag){case 5:return e.child.stateNode;default:return e.child.stateNode}}function au(e,t){if(e=e.memoizedState,e!==null&&e.dehydrated!==null){var n=e.retryLane;e.retryLane=n!==0&&n<t?n:t}}function go(e,t){au(e,t),(e=e.alternate)&&au(e,t)}function If(){return null}var nd=typeof reportError=="function"?reportError:function(e){console.error(e)};function ho(e){this._internalRoot=e}Qa.prototype.render=ho.prototype.render=function(e){var t=this._internalRoot;if(t===null)throw Error(S(409));Wa(e,t,null,null)};Qa.prototype.unmount=ho.prototype.unmount=function(){var e=this._internalRoot;if(e!==null){this._internalRoot=null;var t=e.containerInfo;Xt(function(){Wa(null,e,null,null)}),t[ot]=null}};function Qa(e){this._internalRoot=e}Qa.prototype.unstable_scheduleHydration=function(e){if(e){var t=Du();e={blockedOn:null,target:e,priority:t};for(var n=0;n<xt.length&&t!==0&&t<xt[n].priority;n++);xt.splice(n,0,e),n===0&&Fu(e)}};function yo(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11)}function Ya(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11&&(e.nodeType!==8||e.nodeValue!==" react-mount-point-unstable "))}function iu(){}function Mf(e,t,n,r,a){if(a){if(typeof r=="function"){var i=r;r=function(){var c=Da(l);i.call(c)}}var l=td(t,r,e,0,null,!1,!1,"",iu);return e._reactRootContainer=l,e[ot]=l.current,cr(e.nodeType===8?e.parentNode:e),Xt(),l}for(;a=e.lastChild;)e.removeChild(a);if(typeof r=="function"){var o=r;r=function(){var c=Da(s);o.call(c)}}var s=mo(e,0,!1,null,null,!1,!1,"",iu);return e._reactRootContainer=s,e[ot]=s.current,cr(e.nodeType===8?e.parentNode:e),Xt(function(){Wa(t,s,n,r)}),s}function Ga(e,t,n,r,a){var i=n._reactRootContainer;if(i){var l=i;if(typeof a=="function"){var o=a;a=function(){var s=Da(l);o.call(s)}}Wa(t,l,e,a)}else l=Mf(n,t,e,a,r);return Da(l)}bu=function(e){switch(e.tag){case 3:var t=e.stateNode;if(t.current.memoizedState.isDehydrated){var n=Wn(t.pendingLanes);n!==0&&(Fl(t,n|1),Ce(t,X()),!(F&6)&&(Nn=X()+500,Ft()))}break;case 13:Xt(function(){var r=st(e,1);if(r!==null){var a=ye();$e(r,e,1,a)}}),go(e,1)}};Il=function(e){if(e.tag===13){var t=st(e,134217728);if(t!==null){var n=ye();$e(t,e,134217728,n)}go(e,134217728)}};Lu=function(e){if(e.tag===13){var t=Rt(e),n=st(e,t);if(n!==null){var r=ye();$e(n,e,t,r)}go(e,t)}};Du=function(){return M};Ou=function(e,t){var n=M;try{return M=e,t()}finally{M=n}};Gi=function(e,t,n){switch(t){case"input":if(Bi(e,n),t=n.name,n.type==="radio"&&t!=null){for(n=e;n.parentNode;)n=n.parentNode;for(n=n.querySelectorAll("input[name="+JSON.stringify(""+t)+'][type="radio"]'),t=0;t<n.length;t++){var r=n[t];if(r!==e&&r.form===e.form){var a=Aa(r);if(!a)throw Error(S(90));du(r),Bi(r,a)}}}break;case"textarea":fu(e,n);break;case"select":t=n.value,t!=null&&gn(e,!!n.multiple,t,!1)}};wu=uo;ku=Xt;var Af={usingClientEntryPoint:!1,Events:[kr,sn,Aa,vu,xu,uo]},Bn={findFiberByHostInstance:Bt,bundleType:0,version:"18.3.1",rendererPackageName:"react-dom"},jf={bundleType:Bn.bundleType,version:Bn.version,rendererPackageName:Bn.rendererPackageName,rendererConfig:Bn.rendererConfig,overrideHookState:null,overrideHookStateDeletePath:null,overrideHookStateRenamePath:null,overrideProps:null,overridePropsDeletePath:null,overridePropsRenamePath:null,setErrorHandler:null,setSuspenseHandler:null,scheduleUpdate:null,currentDispatcherRef:ct.ReactCurrentDispatcher,findHostInstanceByFiber:function(e){return e=Cu(e),e===null?null:e.stateNode},findFiberByHostInstance:Bn.findFiberByHostInstance||If,findHostInstancesForRefresh:null,scheduleRefresh:null,scheduleRoot:null,setRefreshHandler:null,getCurrentFiber:null,reconcilerVersion:"18.3.1-next-f1338f8080-20240426"};if(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__<"u"&&(Vn=__REACT_DEVTOOLS_GLOBAL_HOOK__,!Vn.isDisabled&&Vn.supportsFiber))try{Oa=Vn.inject(jf),Ze=Vn}catch{}var Vn;Te.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=Af;Te.createPortal=function(e,t){var n=2<arguments.length&&arguments[2]!==void 0?arguments[2]:null;if(!yo(t))throw Error(S(200));return Ff(e,t,null,n)};Te.createRoot=function(e,t){if(!yo(e))throw Error(S(299));var n=!1,r="",a=nd;return t!=null&&(t.unstable_strictMode===!0&&(n=!0),t.identifierPrefix!==void 0&&(r=t.identifierPrefix),t.onRecoverableError!==void 0&&(a=t.onRecoverableError)),t=mo(e,1,!1,null,null,n,!1,r,a),e[ot]=t.current,cr(e.nodeType===8?e.parentNode:e),new ho(t)};Te.findDOMNode=function(e){if(e==null)return null;if(e.nodeType===1)return e;var t=e._reactInternals;if(t===void 0)throw typeof e.render=="function"?Error(S(188)):(e=Object.keys(e).join(","),Error(S(268,e)));return e=Cu(t),e=e===null?null:e.stateNode,e};Te.flushSync=function(e){return Xt(e)};Te.hydrate=function(e,t,n){if(!Ya(t))throw Error(S(200));return Ga(null,e,t,!0,n)};Te.hydrateRoot=function(e,t,n){if(!yo(e))throw Error(S(405));var r=n!=null&&n.hydratedSources||null,a=!1,i="",l=nd;if(n!=null&&(n.unstable_strictMode===!0&&(a=!0),n.identifierPrefix!==void 0&&(i=n.identifierPrefix),n.onRecoverableError!==void 0&&(l=n.onRecoverableError)),t=td(t,null,e,1,n??null,a,!1,i,l),e[ot]=t.current,cr(e),r)for(e=0;e<r.length;e++)n=r[e],a=n._getVersion,a=a(n._source),t.mutableSourceEagerHydrationData==null?t.mutableSourceEagerHydrationData=[n,a]:t.mutableSourceEagerHydrationData.push(n,a);return new Qa(t)};Te.render=function(e,t,n){if(!Ya(t))throw Error(S(200));return Ga(null,e,t,!1,n)};Te.unmountComponentAtNode=function(e){if(!Ya(e))throw Error(S(40));return e._reactRootContainer?(Xt(function(){Ga(null,null,e,!1,function(){e._reactRootContainer=null,e[ot]=null})}),!0):!1};Te.unstable_batchedUpdates=uo;Te.unstable_renderSubtreeIntoContainer=function(e,t,n,r){if(!Ya(n))throw Error(S(200));if(e==null||e._reactInternals===void 0)throw Error(S(38));return Ga(e,t,n,!1,r)};Te.version="18.3.1-next-f1338f8080-20240426"});var ld=et((lm,id)=>{"use strict";function ad(){if(!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__>"u"||typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE!="function"))try{__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(ad)}catch(e){console.error(e)}}ad(),id.exports=rd()});var sd=et(vo=>{"use strict";var od=ld();vo.createRoot=od.createRoot,vo.hydrateRoot=od.hydrateRoot;var om});var cd=et(Ka=>{"use strict";var Uf=Rr(),Bf=Symbol.for("react.element"),Vf=Symbol.for("react.fragment"),Hf=Object.prototype.hasOwnProperty,$f=Uf.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentOwner,Wf={key:!0,ref:!0,__self:!0,__source:!0};function ud(e,t,n){var r,a={},i=null,l=null;n!==void 0&&(i=""+n),t.key!==void 0&&(i=""+t.key),t.ref!==void 0&&(l=t.ref);for(r in t)Hf.call(t,r)&&!Wf.hasOwnProperty(r)&&(a[r]=t[r]);if(e&&e.defaultProps)for(r in t=e.defaultProps,t)a[r]===void 0&&(a[r]=t[r]);return{$$typeof:Bf,type:e,key:i,ref:l,props:a,_owner:$f.current}}Ka.Fragment=Vf;Ka.jsx=ud;Ka.jsxs=ud});var xo=et((cm,dd)=>{"use strict";dd.exports=cd()});var ae=_r(Rr()),ko=_r(sd()),T=_r(xo());function wo(e){let t={amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0",times:"\xD7",ndash:"\u2013",mdash:"\u2014",hellip:"\u2026",copy:"\xA9",reg:"\xAE",bull:"\u2022",middot:"\xB7",rarr:"\u2192",larr:"\u2190",uarr:"\u2191",darr:"\u2193",hearts:"\u2665",star:"\u2606",check:"\u2713"};return String(e).replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]+);/gi,(n,r)=>{var a;if(r[0]==="#"){let i=((a=r[1])==null?void 0:a.toLowerCase())==="x"?parseInt(r.slice(2),16):parseInt(r.slice(1),10);return i>0&&i<=1114111?String.fromCodePoint(i):"\uFFFD"}return t[r]??n})}function Qf(e,t){let n=String(t??""),r=e.ownerDocument||document,a="http://www.w3.org/1999/xhtml",i="http://www.w3.org/2000/svg",l="http://www.w3.org/1998/Math/MathML",o=[e],s=new Set(["area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"]),c=0,m=f=>{f&&o[o.length-1].appendChild(r.createTextNode(wo(f)))};for(;c<n.length;){let f=n.indexOf("<",c);if(f<0){m(n.slice(c));break}if(m(n.slice(c,f)),n.startsWith("<!--",f)){let N=n.indexOf("-->",f+4);c=N<0?n.length:N+3;continue}let g=f+1,y="";for(;g<n.length;g++){let N=n[g];if(y)N===y&&(y="");else if(N==='"'||N==="'")y=N;else if(N===">")break}if(g>=n.length){m(n.slice(f));break}let k=n.slice(f+1,g);if(c=g+1,/^\s*[!?]/.test(k))continue;let x=k.match(/^\s*\/\s*([\w:-]+)/);if(x){let N=x[1].toLowerCase();for(let _=o.length-1;_>0;_--)if(o[_].localName.toLowerCase()===N){o.length=_;break}continue}let P=k.match(/^\s*([A-Za-z][\w:-]*)/);if(!P){m(n.slice(f,g+1));continue}let d=P[1],u=d.toLowerCase(),p=o[o.length-1],h=p.namespaceURI||a;p.localName==="foreignObject"&&(h=a),u==="svg"?h=i:u==="math"&&(h=l);let v=h===a?r.createElement(u):r.createElementNS(h,d),w=k.slice(P[0].length).replace(/\/\s*$/,""),E=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,C;for(;C=E.exec(w);){let N=C[1],_=wo(C[2]??C[3]??C[4]??"");N.startsWith("xlink:")?v.setAttributeNS("http://www.w3.org/1999/xlink",N,_):v.setAttribute(N,_)}if(p.appendChild(v),u==="style"||u==="script"||u==="textarea"){let N=n.toLowerCase().indexOf("</"+u,c);if(N>=0){v.textContent=u==="textarea"?wo(n.slice(c,N)):n.slice(c,N);let _=n.indexOf(">",N);c=_<0?n.length:_+1;continue}}!s.has(u)&&!/\/\s*$/.test(k)&&o.push(v)}return e}function Yf(e){let t={};return(e.tweaks||[]).forEach(n=>{t[n.id]=n.value}),(e.texts||[]).forEach(n=>{t[n.id]=n.value}),(e.images||[]).forEach(n=>{t[n.id]=n.path}),(e.mentions||[]).forEach(n=>{t[n.id]=n.path!=null&&n.path!==""?n.path:n.value}),(e.motions||[]).forEach(n=>{!n||!n.id||(n.base_path!=null&&n.base_path!==""&&(t[n.id]=n.base_path,t[n.id+"_BASE"]=n.base_path),n.frame_count!=null&&(t[n.id+"_COUNT"]=n.frame_count))}),t}function pd({primary:e,secondary:t,image:n,className:r=""}){return(0,T.jsxs)("div",{className:`aura-stage ${e.aura} ${r}`,style:{"--primary":e.primary,"--secondary":e.secondary||t.primary,"--secondary-opacity":.22},children:[(0,T.jsx)("img",{className:"aura-art aura-art-soft",src:`./assets/aura-v10/${e.id==="vital"?"vital-soft":e.id}.webp`,alt:"","aria-hidden":"true"}),(0,T.jsx)("img",{className:"aura-art",src:`./assets/aura-v10/${e.id}.webp`,alt:""}),(0,T.jsx)("div",{className:"aura-core"}),(0,T.jsx)("div",{className:"aura-secondary"}),(0,T.jsx)("div",{className:"aura-texture"}),(0,T.jsx)("img",{className:"silhouette",src:n,alt:"\u4EBA\u7269\u306E\u30B7\u30EB\u30A8\u30C3\u30C8"}),(0,T.jsx)("div",{className:"aura-foreground",children:[0,1,2,3,4,5,6,7,8,9,10,11].map(a=>(0,T.jsx)("span",{className:"aura-particle"},a))})]})}function Gf(){let e=window.SoulColorData,[t,n]=ae.useState(null),[r,a]=ae.useState("init"),[i,l]=ae.useState([]),[o,s]=ae.useState(0),[c,m]=ae.useState(e?e.emptyScore():null),[f,g]=ae.useState(null),[y,k]=ae.useState(null),[x,P]=ae.useState(0);ae.useEffect(()=>{let w=!0;return(async()=>{let E={tweaks:[],texts:[],images:[]};try{let C=await fetch("./game.config.json",{cache:"no-store"});C.ok&&(E=await C.json())}catch{}w&&(n(Yf(E)),a("intro"))})(),()=>{w=!1}},[]);let d=(w="C5")=>window.SoulColorAudio.tap(w),u=()=>{let w=e.generateSession();l(w),s(0),m(e.emptyScore()),g(null),k(null),P(0),a("quiz"),window.SoulColorStandby.hide(),d("C5")};ae.useEffect(()=>{if(!t||!e)return;let w=!0;return window.SoulColorStandby.configure(t),window.SoulColorStandby.assetsReady().then(()=>{w&&window.SoulColorStandby.ready(u)}),()=>{w=!1}},[t]),ae.useEffect(()=>{document.documentElement.dataset.soulPhase=r,r==="loading"&&window.SoulColorAudio.waiting(),r==="result"&&window.SoulColorAudio.reveal()},[r]);let p=w=>{if(f!==null)return;d("E5"),g(w.id);let E=e.addEffect(c,w.effect);m(E),setTimeout(()=>{if(o<i.length-1)s(C=>C+1),g(null);else{let C=e.personalityVector(E);k(e.matchResult(C)),a("loading")}},420)};if(ae.useEffect(()=>{if(r!=="loading"||!y)return;let w=0,E=setInterval(()=>{w=(w+1)%3,P(w)},1200),C=setTimeout(()=>{clearInterval(E),a("result")},4300);return()=>{clearInterval(E),clearTimeout(C)}},[r,y]),!e)return(0,T.jsx)("div",{className:"soul-shell",children:"\u8A3A\u65AD\u30C7\u30FC\u30BF\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093\u3067\u3057\u305F\u3002"});if(!t)return(0,T.jsx)("div",{className:"soul-shell"});let h=t.IMG_SILHOUETTE||"./assets/img_silhouette_flow-v3.png",v=[t.LOADING_1||"\u3042\u306A\u305F\u306E\u7B54\u3048\u3092\u8AAD\u307F\u53D6\u308A\u4E2D\u2026",t.LOADING_2||"\u3042\u306A\u305F\u3089\u3057\u3055\u3092\u63A2\u3057\u3066\u3044\u307E\u3059\u2026",t.LOADING_3||"\u5FC3\u306E\u8272\u304C\u898B\u3048\u3066\u304D\u307E\u3057\u305F\u2026"];return(0,T.jsxs)("main",{className:"soul-shell",children:[r==="quiz"&&i[o]&&(0,T.jsxs)("section",{className:"soul-screen quiz-screen",children:[(0,T.jsxs)("header",{className:"progress-block",children:[(0,T.jsxs)("div",{className:"progress-label",children:[(0,T.jsx)("span",{children:"\u8CEA\u554F"}),(0,T.jsxs)("span",{children:[o+1," / ",i.length]})]}),(0,T.jsx)("div",{className:"progress-track",children:(0,T.jsx)("div",{className:"progress-fill",style:{width:`${(o+1)/i.length*100}%`}})})]}),(0,T.jsxs)("div",{className:"question-wrap",children:[(0,T.jsx)("h2",{className:"question-title",children:i[o].text}),(0,T.jsx)("div",{className:"answers",children:i[o].options.map(w=>(0,T.jsx)("button",{className:`answer-button ${f===w.id?"selected":""}`,onClick:()=>p(w),disabled:f!==null,"aria-pressed":f===w.id,children:w.label},w.id))})]})]}),r==="loading"&&y&&(0,T.jsxs)("section",{className:"soul-screen loading-screen",children:[(0,T.jsx)(pd,{primary:y.primary,secondary:y.secondary,image:h,className:"loading-stage"}),(0,T.jsx)("p",{className:"loading-line",children:v[x]},x)]}),r==="result"&&y&&(0,T.jsxs)("section",{className:"soul-screen result-screen",style:{"--primary":y.primary.primary,"--secondary":y.secondary.primary},children:[(0,T.jsx)("p",{className:"eyebrow",children:t.RES_SUBTITLE||"\u3042\u306A\u305F\u306E\u5FC3\u306E\u8272\u306F"}),(0,T.jsx)("h1",{className:"result-title",children:y.primary.name}),(0,T.jsxs)("p",{className:"color-description",children:[y.primary.colorText," \u30FB\u5DEE\u3057\u8272\uFF1A ",y.secondary.name]}),(0,T.jsx)(pd,{primary:y.primary,secondary:y.secondary,image:h,className:"result-stage"}),(0,T.jsxs)("div",{className:"result-panel",children:[(0,T.jsx)("p",{className:"archetype",children:y.primary.archetype}),(0,T.jsx)("div",{className:"traits",children:y.primary.traits.map(w=>(0,T.jsx)("span",{className:"trait",children:w},w))}),(0,T.jsx)("p",{className:"result-copy",children:y.primary.desc})]}),(0,T.jsx)("button",{className:"primary-button retake",onClick:u,children:t.BTN_RETAKE||"\u3082\u3046\u4E00\u5EA6\u8A3A\u65AD\u3059\u308B"})]})]})}var Kf=`html,body,#game-root{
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


@font-face{
font-family:FloraJP;src:url("./assets/flora-jp.woff");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}
body,button,input,textarea,select{
font-family:FloraJP,system-ui,sans-serif}
h1,h2,h3{
font-family:FloraJP,system-ui,sans-serif}
html[lang=ja]{
line-break:strict}
`,Xf=`<div id="game-root"></div>
  <button id="soul-audio-toggle" type="button" aria-label="\u30B5\u30A6\u30F3\u30C9\u3092\u30AA\u30F3" aria-pressed="false" title="\u30B5\u30A6\u30F3\u30C9">
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z"/><path class="sound-on" d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/><path class="sound-off" d="m16 9 5 6m0-6-5 6"/></svg>
  </button>
  <section id="soul-standby" aria-label="\u5FC3\u306E\u8272\u8A3A\u65AD\u306E\u5F85\u6A5F\u753B\u9762">
    <h1 id="standby-title">\u5FC3\u306E\u8272\u8A3A\u65AD</h1>
    <div class="standby-art" aria-hidden="true">
      <div class="standby-halo halo-cyan"></div><div class="standby-halo halo-violet"></div><div class="standby-halo halo-rose"></div>
      <img id="standby-figure" src="./assets/img_silhouette_flow-v3.png" alt="" />
      <span class="standby-dust dust-one"></span><span class="standby-dust dust-two"></span><span class="standby-dust dust-three"></span>
    </div>
    <div class="standby-copy"><p>\u3042\u306A\u305F\u306E\u5FC3\u306F\u4F55\u8272\uFF1F</p></div>
    <button id="soul-start" type="button" class="primary-button">\u30BF\u30C3\u30D7\u3057\u3066\u30B9\u30BF\u30FC\u30C8</button>
  </section>`,fd={\u5FC3\u306E\u8272\u8A3A\u65AD:"GAME_TITLE"};function qf(e,t){let n=r=>t[fd[r]]??r;for(let r of e.querySelectorAll("*")){for(let a of["aria-label","alt","title","placeholder"])r.hasAttribute(a)&&r.setAttribute(a,n(r.getAttribute(a)));for(let a of r.childNodes)a.nodeType===Node.TEXT_NODE&&fd[a.data.trim()]&&(a.data=n(a.data.trim()))}}async function Zf(e,t){let n=Object.fromEntries((t.texts||[]).map(a=>[a.id,a.value]));for(let[a,i]of Object.entries({lang:"ja"}))document.documentElement.setAttribute(a,i);for(let[a,i]of Object.entries({}))document.body.setAttribute(a,i);document.title=n.GAME_TITLE||"\u5FC3\u306E\u8272\u8A3A\u65AD",e.setAttribute("aria-label",document.title);let r=document.createElement("style");r.textContent=Kf,e.appendChild(r),Qf(e,Xf),qf(e,n),function(){let i={};(function(l,o){l.createSoulBgm=o})(typeof window=="object"?window:globalThis,function(l){"use strict";let o=l.document.documentElement,s={play:.1,waiting:.02,result:.03},c=null,m=null,f=null,g=null,y=!1,k=!1,x=!1,P=!1,d=!1,u=null,p=0,h=0;function v(D){o.dataset.soulBgm=D}function w(D,I,O,G,xe){let Tn=Math.max(1,Math.ceil(xe*60));for(let It=1;It<=Tn;It++){let dt=It/Tn,pt=dt*dt*(3-2*dt),Xa=It===Tn?O:I>0&&O>0?Math.exp(Math.log(I)+(Math.log(O)-Math.log(I))*pt):I+(O-I)*pt;D.linearRampToValueAtTime(Xa,G+xe*dt)}}function E(D,I=0){if(!f)return;let O=f.gain,G=g.currentTime,xe=O.value;O.cancelAndHoldAtTime?O.cancelAndHoldAtTime(G):O.cancelScheduledValues(G),O.setValueAtTime(xe,G),I?w(O,xe,D,G,I):O.setValueAtTime(D,G),o.dataset.soulBgmTarget=String(D)}function C(){x=!1,p++,u=null,h=0,E(0),c&&c.pause(),v(y?"unavailable":"paused")}function N(){y=!0,C()}function _(D,I){if(c)return!0;try{return g=D,c=new l.Audio,c.preload="none",c.loop=!0,c.src="./assets/audio/weightless-silence.m4a",c.addEventListener("error",N),m=g.createMediaElementSource(c),f=g.createGain(),f.gain.value=0,m.connect(f),f.connect(I||g.destination),!0}catch{return N(),!1}}function L(D,I,O,G){if(P=!!O,k||y||!I||(D==null?void 0:D.state)!=="running"){C();return}if(x=!0,!_(D,G)||!c.paused||u!==null)return;let xe=++p;u=xe,v("loading");try{Promise.resolve(c.play()).then(()=>{if(xe===p){if(u=null,!x||k){c.pause();return}(!P||g.currentTime>=h)&&E(P?s.result:d?s.waiting:s.play,2.4),v("playing")}},()=>{xe===p&&(u=null,E(0),c.pause(),v("blocked"))})}catch{u=null,E(0),c.pause(),v("blocked")}}function Z(){d||P||k||(d=!0,o.dataset.soulBgmPhase="waiting",f&&x&&!y&&E(s.waiting,3.8))}function se(){if(P=!0,o.dataset.soulBgmPhase="result",!f||!x||y||k)return;let D=g.currentTime;h=D+4.6,E(s.waiting,.6),f.gain.setValueAtTime(s.waiting,D+2.8),w(f.gain,s.waiting,s.result,D+2.8,1.8),o.dataset.soulBgmTarget=String(s.result)}function j(){if(C(),P=!1,d=!1,o.dataset.soulBgmPhase="quiz",c)try{c.currentTime=0}catch{}}return v("idle"),Object.freeze({sync:L,pause:C,waitForReveal:Z,reveal:se,reset:j,destroy(){k=!0,C(),c&&(c.removeEventListener("error",N),c.removeAttribute("src"),c.load());try{m==null||m.disconnect(),f==null||f.disconnect()}catch{}v("destroyed")}})})}(),function(){let i={};(function(l,o){l.createSoulStandbyBgm=o})(typeof window=="object"?window:globalThis,function(l){"use strict";let o=l.document.documentElement,s=.06,c=null,m=null,f=null,g=null,y=null,k=null,x=!1,P=!1,d=!1,u=_=>{o.dataset.soulStandbyMusic=_,o.dataset.soulStandbyVoices=g?"1":"0"};function p(_,L=0){if(!m)return;let Z=m.gain,se=c.currentTime,j=Z.value;if(Z.cancelAndHoldAtTime?Z.cancelAndHoldAtTime(se):Z.cancelScheduledValues(se),Z.setValueAtTime(j,se),!L){Z.setValueAtTime(_,se);return}let D=Math.ceil(L*60);for(let I=1;I<=D;I++){let O=I/D,G=O*O*(3-2*O);Z.linearRampToValueAtTime(j+(_-j)*G,se+L*O)}}function h(){k!==null&&(l.clearTimeout(k),k=null)}function v(){if(h(),p(0),g){let _=g;g=null;try{_.stop(),_.disconnect()}catch{}}u(P?"unavailable":"paused")}function w(_=0){if(x=!1,!g||!_){v();return}k===null&&(p(0,_),u("fading"),k=l.setTimeout(v,_*1e3+40))}function E(){if(!(!x||d||P||!f||c.state!=="running")){if(g){k!==null&&(h(),p(s,3.2),u("playing"));return}g=c.createBufferSource(),g.buffer=f,g.loop=!0,g.connect(m),g.start(),p(s,3.2),u("playing")}}function C(_){let L=Math.round(_.sampleRate*.05),Z=_.length-L,se=c.createBuffer(_.numberOfChannels,Z,_.sampleRate);for(let j=0;j<_.numberOfChannels;j++){let D=_.getChannelData(j),I=se.getChannelData(j);I.set(D.subarray(L));for(let O=0;O<L;O++){let G=.5-.5*Math.cos(Math.PI*O/L);I[Z-L+O]=D[_.length-L+O]*(1-G)+D[O]*G}}return se}function N(_,L,Z,se=0){if(d||P||!L||(_==null?void 0:_.state)!=="running"){w(se);return}if(x=!0,m||(c=_,m=c.createGain(),m.gain.value=0,m.connect(Z||_.destination)),f){E();return}y||(u("loading"),y=l.fetch("./assets/audio/weightless-standby.m4a").then(j=>{if(!j.ok)throw Error("Standby audio unavailable");return j.arrayBuffer()}).then(j=>c.decodeAudioData(j)).then(j=>{d||(f=C(j),E())}).catch(()=>{P=!0,v()}).finally(()=>{y=null}))}return u("paused"),Object.freeze({sync:N,pause:w,destroy(){d=!0,x=!1,v();try{m==null||m.disconnect()}catch{}f=null,u("destroyed")}})})}(),function(){let i={};(function(l,o){l.SoulColorAudio=o(l)})(typeof window=="object"?window:globalThis,function(l){"use strict";var Po;let o=l.document,s=o.documentElement,c=o.querySelector("#soul-audio-toggle"),m=o.querySelector("#standby-figure"),f=new Set,g="soulColorAudioMuted",y=l.createSoulBgm(l),k=l.createSoulStandbyBgm(l),x=null,P=!1,d=!0,u=!0,p=0,h=null,v=0,w=0,E=0,C=!1,N=!1,_=!1,L=null,Z=!1;try{P=l.localStorage.getItem(g)==="1"}catch{}let se=()=>!_&&!o.hidden&&(d||u);function j(){y.sync(x,!N&&!P&&!d&&u&&!_&&!o.hidden,C,L),k.sync(x,!N&&!P&&d&&Z&&!_&&!o.hidden,L,!d&&!P&&!_&&!o.hidden&&u?2.4:0)}let D=()=>x&&x.state==="running";function I(){let R=P?"muted":D()?"enabled":"locked";s.dataset.soulAudio=R,s.dataset.soulAudioCues=String(w),s.dataset.soulRevealCues=String(E),c&&(c.setAttribute("aria-label",P?"\u30B5\u30A6\u30F3\u30C9\u3092\u30AA\u30F3":D()?"\u30B5\u30A6\u30F3\u30C9\u3092\u30AA\u30D5":"\u30B5\u30A6\u30F3\u30C9\u3092\u30AA\u30F3"),c.setAttribute("aria-pressed",String(P)),c.dataset.state=R)}function O(){v++;for(let R of f){try{R.osc.stop()}catch{}try{R.osc.disconnect(),R.gain.disconnect()}catch{}}f.clear(),s.dataset.soulAudioVoices="0"}function G(){if(N||P||!se())return Promise.resolve(!1);try{if(!x||x.state==="closed"){let R=l.AudioContext||l.webkitAudioContext;if(!R)return Promise.resolve(!1);x=new R,L=x.createGain(),L.gain.value=4,L.connect(x.destination),s.dataset.soulMasterGain="4",x.addEventListener("statechange",()=>{I(),j()})}return x.state==="running"?(I(),j(),Promise.resolve(!0)):Promise.resolve(x.resume()).then(()=>(I(),j(),D()),()=>(I(),!1))}catch{return I(),Promise.resolve(!1)}}function xe(R,A,J,me,Ye,Cr=0,gd=L){if(!D()||P||!se()||N)return;let Mt=x.currentTime+Cr,ft=x.createOscillator(),mt=x.createGain();ft.type="sine",ft.frequency.setValueAtTime(R,Mt),mt.gain.setValueAtTime(1e-4,Mt),mt.gain.linearRampToValueAtTime(A,Mt+J),mt.gain.exponentialRampToValueAtTime(1e-4,Mt+me),mt.gain.linearRampToValueAtTime(0,Mt+Ye),ft.connect(mt),mt.connect(gd);let No={osc:ft,gain:mt};f.add(No),s.dataset.soulAudioVoices=String(f.size),ft.onended=()=>{f.delete(No),ft.disconnect(),mt.disconnect(),s.dataset.soulAudioVoices=String(f.size)},ft.start(Mt),ft.stop(Mt+Ye+.01)}function Tn(){}function It(){var me;if(p=0,N||o.hidden||!d)return;let R=m==null?void 0:m.getAnimations().find(Ye=>Ye.animationName==="standbyBreathe"),A=(me=R==null?void 0:R.effect)==null?void 0:me.getComputedTiming(),J=A==null?void 0:A.progress;(R==null?void 0:R.playState)==="running"&&typeof J=="number"?(h!==null&&h<.44&&J>=.44&&void 0,h=J):h=null,p=l.requestAnimationFrame(It)}function dt(){!p&&!N&&!o.hidden&&d&&(p=l.requestAnimationFrame(It))}function pt(R){P=!!R,P&&O(),j();try{l.localStorage.setItem(g,P?"1":"0")}catch{}I()}function Xa(R="C5"){let A=++v,J=()=>{if(A===v&&se()&&!P){let me={C5:523.2511306,E5:659.2551138,G5:783.990872};xe(me[R]||me.C5,.02,.01,.13,.18)}};D()?J():G().then(me=>{me&&J()})}function md(){if(N||C||d||s.dataset.soulPhase!=="result"||(C=!0,y.reveal(),!u||o.hidden||P||!D()))return;O();let R=[[261.6255653,.01,.42,2.65,3.1,0],[391.995436,.007,.5,2.8,3.25,.06],[523.2511306,.006,.34,2.55,2.9,.28],[659.2551138,.005,.3,2.2,2.55,.64],[783.990872,.004,.26,1.95,2.3,1.02],[1046.502261,.0025,.18,1.55,1.95,1.4]];for(let A of R)xe(...A,x.destination);E++,I()}function Er(R){var A,J;R.isTrusted&&!P&&!((J=(A=R.target)==null?void 0:A.closest)!=null&&J.call(A,"#soul-audio-toggle"))&&G()}function So(){o.hidden?(O(),p&&l.cancelAnimationFrame(p),p=0,h=null):dt(),j(),I()}function Eo(R){R.stopPropagation(),P?(pt(!1),G()):D()?pt(!0):G()}let Qe=null;function qa(R){var me,Ye,Cr;if(!R.isTrusted||!d||P)return;let A=(me=l.frameElement)==null?void 0:me.closest(".fyp-preview"),J=(Cr=(Ye=R.target)==null?void 0:Ye.closest)==null?void 0:Cr.call(Ye,".fyp-enter");A&&J&&A.contains(J)&&A.dataset.scene==="play"&&G()}try{let R=new URLSearchParams(l.location.search);l.parent!==l&&/^https?:$/.test(l.location.protocol)&&new URL(o.referrer).origin===l.location.origin&&R.getAll("phost").length===1&&R.get("phost")==="1"&&R.getAll("psession").length===1&&/^[a-f0-9]{32}$/.test(R.get("psession")||"")&&(Qe=(Po=l.frameElement)==null?void 0:Po.closest(".fyp-preview"),Qe==null||Qe.addEventListener("click",qa))}catch{}function Co(){_=!1,j(),N||Qe==null||Qe.addEventListener("click",qa)}function Za(){_=!0,O(),y.pause(),k.pause(),Qe==null||Qe.removeEventListener("click",qa)}function _o(R){let A=R.data,J=new URLSearchParams(l.location.search),me=J.get("psession");try{if(!/^https?:$/.test(l.location.protocol)||new URL(o.referrer).origin!==l.location.origin)return}catch{return}l.parent===l||R.source!==l.parent||R.origin!==l.location.origin||J.getAll("phost").length!==1||J.get("phost")!=="1"||J.getAll("psession").length!==1||!/^[a-f0-9]{32}$/.test(me||"")||!A||A.channel!=="soul-audio"||A.version!==1||A.session!==me||(A.type==="enable"&&(pt(!1),G()),A.type==="mute"&&pt(!0))}return o.addEventListener("pointerdown",Er,{passive:!0}),o.addEventListener("keydown",Er),o.addEventListener("visibilitychange",So),l.addEventListener("pagehide",Za),l.addEventListener("pageshow",Co),l.addEventListener("message",_o),c==null||c.addEventListener("click",Eo),I(),dt(),Object.freeze({unlock:G,tap:Xa,reveal:md,setMuted:pt,setPreviewStandby(R){Z=!!R,j()},waiting(){!N&&!d&&!C&&s.dataset.soulPhase==="loading"&&y.waitForReveal()},setStandby(R){d=!!R,d||(C=!1),y.reset(),O(),j(),h=null,p&&l.cancelAnimationFrame(p),p=0,dt(),I()},setActive(R){u=!!R,!u&&!d&&O(),j(),I()},destroy(){N=!0,Za(),y.destroy(),k.destroy(),p&&l.cancelAnimationFrame(p),p=0,o.removeEventListener("pointerdown",Er),o.removeEventListener("keydown",Er),o.removeEventListener("visibilitychange",So),l.removeEventListener("pagehide",Za),l.removeEventListener("pageshow",Co),l.removeEventListener("message",_o),c==null||c.removeEventListener("click",Eo),L==null||L.disconnect(),x&&x.close().catch(()=>{})}})})}(),function(){let i={};(function(l,o){l.createSoulHost=o})(typeof window=="object"?window:globalThis,function(l,o){"use strict";let s=!1,c="",m=!1,f=!1,g=null;try{let P=new URLSearchParams(l.location.search);c=P.get("psession")||"",s=l.parent!==l&&/^https?:$/.test(l.location.protocol)&&P.getAll("phost").length===1&&P.get("phost")==="1"&&P.getAll("psession").length===1&&/^[a-f0-9]{32}$/.test(c)&&new URL(l.document.referrer).origin===l.location.origin}catch{}function y(P){s&&l.parent.postMessage({channel:"playable-host",version:1,type:P,session:c,capabilities:["activity-v1"]},l.location.origin)}function k(){!m||!g||(f||(f=!0,g()),y("started"))}function x(P){let d=P.data;P.source!==l.parent||P.origin!==l.location.origin||!d||Array.isArray(d)||d.channel!=="playable-host"||d.version!==1||d.session!==c||(d.type==="init"?g&&y("ready"):d.type==="start"&&["tap-to-play","original-view"].includes(d.reason)?(m=!0,k()):d.type==="activity"&&typeof d.active=="boolean"&&o(d.active))}return s&&l.addEventListener("message",x),Object.freeze({hosted:s,ready(P){g||(g=P,y("ready"),k())},request(){s||(m=!0,k())},destroy(){l.removeEventListener("message",x),g=null}})})}(),function(){(()=>{"use strict";let i=document.documentElement,l=document.querySelector("#soul-standby"),o=document.querySelector("#soul-start"),s=document.querySelector("#standby-figure"),c=window.createSoulHost(window,m=>{i.dataset.soulActive=String(m),window.SoulColorAudio.setActive(m)});i.dataset.soulHosted=String(c.hosted),o.hidden=c.hosted,o.disabled=c.hosted,o.inert=c.hosted,o.addEventListener("click",()=>{o.textContent="\u8AAD\u307F\u8FBC\u307F\u4E2D\u2026",o.disabled=!0,c.request()}),document.addEventListener("visibilitychange",()=>{i.dataset.soulVisible=String(!document.hidden)}),window.SoulColorStandby=Object.freeze({hosted:c.hosted,configure(m){document.querySelector("#standby-title").textContent=m.TITLE||"\u5FC3\u306E\u8272\u8A3A\u65AD",m.IMG_SILHOUETTE&&(s.src=m.IMG_SILHOUETTE)},assetsReady(){return Promise.allSettled([s.decode(),document.fonts.ready])},ready(m){i.dataset.soulReady="true",c.ready(m)},hide(){l.hidden=!0,i.dataset.soulStarted="true",window.SoulColorAudio.setStandby(!1)}})})()}(),function(){(()=>{"use strict";var x,P,d,u;let i=document.documentElement,l=window.SoulColorAudio,o=null,s=null,c=window,m=!0;try{if(i.dataset.soulHosted==="true"){if(c=window.parent,o=(x=window.frameElement)==null?void 0:x.closest(".fyp-preview"),!o||new URL(document.referrer).origin!==location.origin||(s=(P=c.PlayablePreviewAudio)==null?void 0:P.attach(window.frameElement,o),!(s!=null&&s.setStandbyActive)))return}else if(window.parent!==window)return}catch{return}function f(){let p=i.dataset.soulStarted!=="true",h=!o||o.dataset.mode==="fyp"&&o.dataset.scene==="feed",v=p&&h&&m&&!document.hidden&&!c.document.hidden;return s==null||s.setStandbyActive(v),l.setPreviewStandby(v),v}function g(p){var h,v;!p.isTrusted||(v=(h=p.target)==null?void 0:h.closest)!=null&&v.call(h,".fyp-enter,#soul-start")||f()&&l.unlock()}let y=o||document;y.addEventListener("pointerdown",g,{passive:!0}),y.addEventListener("keydown",g);let k=new MutationObserver(f);k.observe(i,{attributes:!0,attributeFilter:["data-soul-started"]}),o&&(k.observe(o,{attributes:!0,attributeFilter:["data-mode","data-scene"]}),new IntersectionObserver(h=>{m=h[0].isIntersecting&&h[0].intersectionRatio>=.25,f()},{threshold:[0,.25]}).observe(o)),document.addEventListener("visibilitychange",f),c.document.addEventListener("visibilitychange",f),window.addEventListener("pagehide",()=>{s==null||s.setStandbyActive(!1),l.setPreviewStandby(!1)}),window.addEventListener("pageshow",f),f()&&((d=navigator.userActivation)!=null&&d.hasBeenActive||(u=c.navigator.userActivation)!=null&&u.hasBeenActive)&&l.unlock()})()}(),function(){(function(){"use strict";let i=["S","D","P","R","E"],l=["SD","SP","SR","SE","DP","DR","DE","PR","PE","RE"],o=(d,u,p,h,v)=>{let[w,E]=u.split("");return{id:d,pair:u,tag:p,text:h,options:v.map(([C,N,_],L)=>({id:`${d}-${L+1}`,label:C,effect:{[w]:N,[E]:_}}))}},s=[o("SD1","SD","gathering","\u4EBA\u3067\u3044\u3063\u3071\u3044\u306E\u90E8\u5C4B\u306B\u5165\u3063\u305F\u3089\uFF1F",[["\u4E00\u756A\u76DB\u308A\u4E0A\u304C\u3063\u3066\u3044\u308B\u8F2A\u306B\u5165\u308B",2,1],["\u307E\u305A\u9854\u898B\u77E5\u308A\u3092\u63A2\u3059",0,1],["\u884C\u304D\u5148\u3092\u6C7A\u3081\u308B\u524D\u306B\u69D8\u5B50\u3092\u898B\u308B",-1,-2],["\u9759\u304B\u306A\u9685\u3067\u3069\u3046\u3059\u308B\u304B\u8003\u3048\u308B",-2,-1]]),o("SD2","SD","choice","\u307F\u3093\u306A\u306E\u610F\u898B\u304C\u307E\u3068\u307E\u3089\u306A\u3044\u3002\u3069\u3046\u3059\u308B\uFF1F",[["\u305D\u308C\u305E\u308C\u306E\u826F\u3044\u70B9\u3068\u60AA\u3044\u70B9\u3092\u6319\u3052\u308B",1,-2],["\u307F\u3093\u306A\u304C\u5FC3\u5730\u3088\u304F\u904E\u3054\u305B\u308B\u6848\u3092\u805E\u304F",1,2],["\u307E\u305A\u805E\u304D\u5F79\u306B\u56DE\u308A\u3001\u8003\u3048\u3066\u304B\u3089\u8A71\u3059",-1,-1],["\u5834\u304C\u4E38\u304F\u53CE\u307E\u308B\u6848\u306B\u8CDB\u6210\u3059\u308B",0,2]]),o("SD3","SD","invitation","\u6025\u306A\u304A\u8A98\u3044\u3002\u771F\u3063\u5148\u306B\u6D6E\u304B\u3076\u306E\u306F\uFF1F",[["\u8AB0\u304C\u6765\u308B\u306E\u304B\u306A\u3002\u884C\u3063\u3066\u307F\u3088\u3046\u304B\u306A",2,0],["\u4ECA\u306E\u4E88\u5B9A\u3068\u4E21\u7ACB\u3067\u304D\u308B\u304B\u306A",-1,-2],["\u6C17\u5206\u304C\u4E57\u308C\u3070\u697D\u3057\u305D\u3046",1,2],["\u4E00\u4EBA\u3067\u3086\u3063\u304F\u308A\u6C7A\u3081\u305F\u3044",-2,0]]),o("SD4","SD","discussion","\u8B70\u8AD6\u304C\u76DB\u308A\u4E0A\u304C\u3063\u3066\u304D\u305F\u3089\uFF1F",[["\u5177\u4F53\u4F8B\u3092\u6319\u3052\u3066\u78BA\u304B\u3081\u308B",1,-2],["\u4E00\u4EBA\u3072\u3068\u308A\u306E\u6C17\u6301\u3061\u306B\u76EE\u3092\u5411\u3051\u308B",1,2],["\u81EA\u5206\u306E\u8003\u3048\u3092\u307E\u3068\u3081\u3066\u304B\u3089\u8A71\u3059",-2,-1],["\u307F\u3093\u306A\u304C\u7D0D\u5F97\u3067\u304D\u308B\u59A5\u5354\u70B9\u3092\u63A2\u3059",0,2]]),o("SD5","SD","purchase","\u53CB\u3060\u3061\u3068\u30B7\u30A7\u30A2\u3059\u308B\u3082\u306E\u3092\u9078\u3076\u3068\u304D\u306F\uFF1F",[["\u5019\u88DC\u3092\u6BD4\u3079\u3066\u4E00\u3064\u3059\u3059\u3081\u308B",1,-2],["\u307F\u3093\u306A\u304C\u4E00\u756A\u559C\u3073\u305D\u3046\u306A\u3082\u306E\u306B\u3059\u308B",1,2],["\u805E\u304B\u308C\u306A\u3044\u9650\u308A\u304A\u307E\u304B\u305B\u3059\u308B",-2,0],["\u81EA\u5206\u3082\u7D0D\u5F97\u3067\u304D\u308B\u304B\u305D\u3063\u3068\u8003\u3048\u308B",-1,1]]),o("SD6","SD","conflict","\u77E5\u308A\u5408\u3044\u4E8C\u4EBA\u306E\u610F\u898B\u304C\u98DF\u3044\u9055\u3063\u305F\u3089\uFF1F",[["\u4E8B\u5B9F\u3068\u601D\u3044\u8FBC\u307F\u3092\u6574\u7406\u3059\u308B",0,-2],["\u4E8C\u4EBA\u306B\u305D\u308C\u305E\u308C\u306E\u6C17\u6301\u3061\u3092\u805E\u304F",1,2],["\u9593\u306B\u5165\u308B\u524D\u306B\u4E00\u4EBA\u3067\u8003\u3048\u308B",-2,-1],["\u305D\u3070\u306B\u3044\u3066\u5834\u3092\u548C\u307E\u305B\u308B",1,1]]),o("SP1","SP","place","\u521D\u3081\u3066\u306E\u5834\u6240\u3067\u76EE\u306B\u7559\u307E\u308B\u306E\u306F\uFF1F",[["\u4EBA\u3068\u4EBA\u3068\u306E\u3084\u308A\u3068\u308A",2,1],["\u76EE\u5370\u306B\u306A\u308B\u5EFA\u7269\u3084\u770B\u677F",0,-2],["\u305D\u306E\u5834\u6240\u306E\u96F0\u56F2\u6C17",-1,2],["\u9759\u304B\u306B\u89B3\u5BDF\u3067\u304D\u305D\u3046\u306A\u4E00\u89D2",-2,-1]]),o("SP2","SP","story","\u8AB0\u304B\u304C\u4E0D\u601D\u8B70\u306A\u8A71\u3092\u3057\u3066\u304F\u308C\u305F\u3089\uFF1F",[["\u5177\u4F53\u7684\u306B\u4F55\u304C\u8D77\u304D\u305F\u306E\u304B\u3092\u805E\u304F",0,-2],["\u3069\u3093\u306A\u610F\u5473\u304C\u3042\u308B\u306E\u304B\u60F3\u50CF\u3059\u308B",-1,2],["\u601D\u3044\u3064\u3044\u305F\u53EF\u80FD\u6027\u3092\u53E3\u306B\u3059\u308B",2,2],["\u8A71\u3092\u906E\u3089\u305A\u306B\u3058\u3063\u304F\u308A\u805E\u304F",-2,0]]),o("SP3","SP","image","\u62BD\u8C61\u753B\u3092\u898B\u3066\u6C17\u306B\u306A\u308B\u306E\u306F\uFF1F",[["\u5F62\u3084\u8272\u305D\u306E\u3082\u306E",-1,-2],["\u96A0\u308C\u305F\u98A8\u666F\u3084\u611F\u60C5",-1,2],["\u307B\u304B\u306E\u4EBA\u306B\u306F\u4F55\u304C\u898B\u3048\u308B\u304B",2,1],["\u7D75\u306E\u5370\u8C61\u3092\u6C7A\u3081\u308B\u7D30\u304B\u3044\u90E8\u5206",-2,-1]]),o("SP4","SP","directions","\u77E5\u3089\u306A\u3044\u5834\u6240\u3067\u9053\u3092\u63A2\u3059\u3068\u304D\u306F\uFF1F",[["\u6848\u5185\u8868\u793A\u3092\u9806\u756A\u306B\u305F\u3069\u308B",0,-2],["\u81EA\u5206\u306E\u65B9\u5411\u611F\u899A\u3092\u983C\u308A\u306B\u3059\u308B",-1,2],["\u8FD1\u304F\u306E\u4EBA\u306B\u805E\u304F",2,-1],["\u7ACB\u3061\u6B62\u307E\u3063\u3066\u982D\u306E\u4E2D\u3067\u5730\u56F3\u3092\u63CF\u304F",-2,1]]),o("SP5","SP","conversation","\u8A71\u304C\u307C\u3093\u3084\u308A\u3057\u3066\u304D\u305F\u3089\uFF1F",[["\u5177\u4F53\u4F8B\u3092\u805E\u304F",1,-2],["\u3069\u3053\u306B\u884C\u304D\u7740\u304F\u306E\u304B\u8A71\u306B\u4E57\u3063\u3066\u307F\u308B",1,2],["\u8A00\u8449\u306B\u306A\u3063\u3066\u3044\u306A\u3044\u90E8\u5206\u3092\u611F\u3058\u53D6\u308B",-2,2],["\u8981\u70B9\u304C\u898B\u3048\u308B\u307E\u3067\u9ED9\u3063\u3066\u805E\u304F",-1,-1]]),o("SP6","SP","memory","\u4E00\u65E5\u3092\u632F\u308A\u8FD4\u3063\u3066\u601D\u3044\u51FA\u3059\u306E\u306F\uFF1F",[["\u5370\u8C61\u7684\u306A\u5834\u9762\u3084\u7D30\u304B\u306A\u5149\u666F",-1,-2],["\u51FA\u6765\u4E8B\u306E\u9806\u756A\u3088\u308A\u3082\u305D\u306E\u5834\u306E\u7A7A\u6C17",-1,2],["\u5FC3\u304C\u901A\u3058\u5408\u3063\u305F\u76F8\u624B",2,0],["\u81EA\u5206\u306E\u4E2D\u306B\u6B8B\u3063\u305F\u4F59\u97FB",-2,1]]),o("SR1","SR","weekend","\u7406\u60F3\u306E\u4F11\u65E5\u306F\uFF1F",[["\u4EBA\u3068\u4F1A\u3046\u4E88\u5B9A\u304C\u304E\u3063\u3057\u308A",2,-2],["\u601D\u3044\u304C\u3051\u306A\u3044\u3053\u3068\u3082\u697D\u3057\u3081\u308B\u4E00\u65E5",1,2],["\u3056\u3063\u304F\u308A\u4E88\u5B9A\u3092\u6C7A\u3081\u3066\u306E\u3093\u3073\u308A",-2,-1],["\u4E88\u5B9A\u3092\u5165\u308C\u305A\u3001\u4E00\u4EBA\u3067\u81EA\u7531\u306B",-1,2]]),o("SR2","SR","outing","\u3061\u3087\u3063\u3068\u51FA\u304B\u3051\u308B\u524D\u306B\u3069\u3046\u3059\u308B\uFF1F",[["\u6642\u9593\u3068\u30EB\u30FC\u30C8\u3092\u6C7A\u3081\u308B",1,-2],["\u65B9\u5411\u3060\u3051\u6C7A\u3081\u3066\u3042\u3068\u306F\u6C17\u5206\u6B21\u7B2C",1,2],["\u6BB5\u53D6\u308A\u306F\u8AB0\u304B\u306B\u4EFB\u305B\u308B",-1,0],["\u982D\u306E\u4E2D\u3067\u81EA\u5206\u306A\u308A\u306E\u8A08\u753B\u3092\u7ACB\u3066\u308B",-2,-1]]),o("SR3","SR","delay","\u5F85\u3061\u6642\u9593\u304C\u6025\u306B\u5EF6\u3073\u305F\u3089\uFF1F",[["\u8FD1\u304F\u306E\u4EBA\u3068\u304A\u3057\u3083\u3079\u308A\u3059\u308B",2,1],["\u3053\u306E\u5F8C\u306E\u4E88\u5B9A\u3092\u7D44\u307F\u76F4\u3059",0,-2],["\u9762\u767D\u3044\u3082\u306E\u3092\u63A2\u3057\u3066\u3076\u3089\u3076\u3089\u3059\u308B",0,2],["\u9759\u304B\u306A\u5834\u6240\u3067\u4E00\u4EBA\u306E\u6642\u9593\u3092\u697D\u3057\u3080",-2,0]]),o("SR4","SR","activity","\u307F\u3093\u306A\u3067\u4F55\u304B\u3059\u308B\u306A\u3089\uFF1F",[["\u5168\u54E1\u304C\u52D5\u304D\u3084\u3059\u3044\u660E\u78BA\u306A\u8A08\u753B\u3067",1,-2],["\u9014\u4E2D\u3067\u81EA\u7531\u306B\u5909\u3048\u3089\u308C\u308B\u3082\u306E\u3092",1,2],["\u6BB5\u53D6\u308A\u304C\u5C11\u306A\u304F\u3066\u6E08\u3080\u7A4F\u3084\u304B\u306A\u3082\u306E\u3092",-1,-1],["\u305D\u306E\u3068\u304D\u306E\u6C17\u5206\u3067\u53C2\u52A0\u3092\u6C7A\u3081\u305F\u3044",-2,1]]),o("SR5","SR","morning","\u6642\u9593\u306B\u4F59\u88D5\u306E\u3042\u308B\u671D\u306F\uFF1F",[["\u3044\u3064\u3082\u306E\u6D41\u308C\u3067\u904E\u3054\u3059",-1,-2],["\u8AB0\u304B\u306B\u9023\u7D61\u3057\u3066\u4E88\u5B9A\u3092\u7ACB\u3066\u308B",2,-1],["\u4ECA\u4F55\u304C\u3057\u305F\u3044\u304B\u8003\u3048\u308B",-1,2],["\u307E\u305A\u51FA\u304B\u3051\u3066\u3001\u3042\u3068\u306F\u6210\u308A\u884C\u304D\u3067",1,2]]),o("SR6","SR","event","\u6C17\u8EFD\u306A\u96C6\u307E\u308A\u3067\u4E00\u756A\u843D\u3061\u7740\u304F\u306E\u306F\uFF1F",[["\u4E88\u5B9A\u3082\u53C2\u52A0\u8005\u3082\u308F\u304B\u3063\u3066\u3044\u308B\u3068\u304D",1,-2],["\u305D\u306E\u5834\u306E\u6D41\u308C\u3067\u81EA\u7531\u306B\u52D5\u3051\u308B\u3068\u304D",2,2],["\u3044\u3064\u3067\u3082\u9759\u304B\u306A\u5834\u6240\u306B\u623B\u308C\u308B\u3068\u304D",-1,-1],["\u76EE\u7ACB\u305F\u305A\u51FA\u5165\u308A\u3067\u304D\u308B\u3068\u304D",-2,1]]),o("SE1","SE","good-news","\u601D\u3044\u304C\u3051\u306A\u3044\u6717\u5831\u304C\u5C4A\u3044\u305F\u3089\uFF1F",[["\u3059\u3050\u8AB0\u304B\u306B\u4F1D\u3048\u308B",2,2],["\u306B\u3063\u3053\u308A\u3057\u3066\u3001\u4E00\u4EBA\u3067\u3058\u3063\u304F\u308A\u5473\u308F\u3046",-1,-1],["\u4FE1\u983C\u3059\u308B\u4E00\u4EBA\u306B\u3060\u3051\u4F1D\u3048\u308B",0,1],["\u3046\u308C\u3057\u3055\u3092\u80F8\u306B\u3057\u307E\u3063\u3066\u304A\u304F",-2,-2]]),o("SE2","SE","humor","\u9759\u304B\u306A\u90E8\u5C4B\u3067\u7B11\u3044\u305D\u3046\u306B\u306A\u3063\u305F\u3089\uFF1F",[["\u601D\u3044\u304D\u308A\u7B11\u3063\u3066\u5468\u308A\u3082\u5DFB\u304D\u8FBC\u3080",2,2],["\u8AB0\u304B\u3068\u76EE\u3092\u5408\u308F\u305B\u3066\u306B\u3063\u3053\u308A",1,0],["\u7B11\u3044\u3092\u3053\u3089\u3048\u3066\u5FC3\u306E\u4E2D\u3067\u697D\u3057\u3080",-1,-1],["\u307B\u3068\u3093\u3069\u9854\u306B\u51FA\u3055\u306A\u3044",-2,-2]]),o("SE3","SE","surprise","\u5FC3\u306E\u3053\u3082\u3063\u305F\u30B5\u30D7\u30E9\u30A4\u30BA\u306B\u611F\u52D5\u3057\u305F\u3089\uFF1F",[["\u611F\u52D5\u3057\u305F\u6C17\u6301\u3061\u3092\u305D\u306E\u307E\u307E\u8868\u3059",1,2],["\u843D\u3061\u7740\u3044\u3066\u5FC3\u304B\u3089\u304A\u793C\u3092\u8A00\u3046",0,0],["\u5C11\u3057\u6C17\u6301\u3061\u3092\u843D\u3061\u7740\u3051\u3066\u304B\u3089\u5FDC\u3048\u308B",-2,-1],["\u5F8C\u3067\u500B\u5225\u306B\u30E1\u30C3\u30BB\u30FC\u30B8\u3092\u9001\u308B",-1,1]]),o("SE4","SE","tension","\u5834\u306E\u7A7A\u6C17\u304C\u30D4\u30EA\u30D4\u30EA\u3057\u3066\u3044\u305F\u3089\uFF1F",[["\u4ECA\u306E\u7A7A\u6C17\u3092\u8A00\u8449\u306B\u3059\u308B",1,2],["\u3055\u308A\u3052\u306A\u304F\u5834\u3092\u548C\u307E\u305B\u308B",0,1],["\u843D\u3061\u7740\u3044\u3066\u5468\u308A\u3092\u3088\u304F\u898B\u308B",-2,-2],["\u8AB0\u304B\u4E00\u4EBA\u306B\u8A71\u3057\u3066\u307F\u308B",-1,1]]),o("SE5","SE","celebration","\u5468\u308A\u304C\u304A\u795D\u3044\u30E0\u30FC\u30C9\u306E\u3068\u304D\u306F\uFF1F",[["\u540C\u3058\u30C6\u30F3\u30B7\u30E7\u30F3\u3067\u76DB\u308A\u4E0A\u304C\u308B",2,2],["\u7B11\u9854\u3067\u305D\u3063\u3068\u8F2A\u306B\u52A0\u308F\u308B",1,0],["\u5C11\u3057\u96E2\u308C\u3066\u898B\u5B88\u308B\u306E\u304C\u697D\u3057\u3044",-1,-1],["\u8868\u306B\u306F\u51FA\u3055\u305A\u306B\u559C\u3073\u3092\u304B\u307F\u3057\u3081\u308B",-2,-2]]),o("SE6","SE","compliment","\u8912\u3081\u3089\u308C\u305F\u3068\u304D\u3001\u3069\u3046\u53CD\u5FDC\u3059\u308B\uFF1F",[["\u559C\u3073\u3092\u7D20\u76F4\u306B\u9854\u306B\u51FA\u3059",1,2],["\u8EFD\u3084\u304B\u306B\u3042\u308A\u304C\u3068\u3046\u3068\u8FD4\u3059",1,0],["\u3046\u308C\u3057\u3044\u3051\u308C\u3069\u8A00\u8449\u306B\u8A70\u307E\u308B",-1,-1],["\u8A71\u984C\u3092\u305D\u3089\u3057\u3066\u5F8C\u3067\u3058\u3063\u304F\u308A\u5473\u308F\u3046",-2,-2]]),o("DP1","DP","decision","\u6B63\u89E3\u304C\u898B\u3048\u306A\u3044\u9078\u629E\u3002\u4F55\u3092\u983C\u308A\u306B\u3059\u308B\uFF1F",[["\u6839\u62E0\u3092\u4E26\u3079\u3001\u7D50\u679C\u3092\u6BD4\u3079\u308B",-2,-2],["\u81EA\u5206\u306B\u3068\u3063\u3066\u610F\u5473\u304C\u3042\u308B\u304B\u3069\u3046\u304B",2,1],["\u5168\u4F53\u306B\u5171\u901A\u3059\u308B\u30D1\u30BF\u30FC\u30F3",0,2],["\u4E00\u3064\u306E\u78BA\u304B\u306A\u4E8B\u5B9F",-1,-1]]),o("DP2","DP","explanation","\u8AAC\u660E\u3092\u805E\u3044\u3066\u672C\u5F53\u306B\u7D0D\u5F97\u3067\u304D\u308B\u306E\u306F\uFF1F",[["\u7D30\u90E8\u307E\u3067\u78BA\u304B\u3081\u3089\u308C\u308B\u3068\u304D",-2,-2],["\u5168\u4F53\u306E\u6D41\u308C\u3068\u3064\u3058\u3064\u307E\u304C\u5408\u3046\u3068\u304D",-1,2],["\u81EA\u5206\u306E\u4FA1\u5024\u89B3\u306B\u97FF\u304F\u3068\u304D",2,1],["\u6B21\u306B\u3067\u304D\u308B\u3053\u3068\u304C\u308F\u304B\u3063\u305F\u3068\u304D",0,-1]]),o("DP3","DP","gift","\u3061\u3087\u3063\u3068\u3057\u305F\u8D08\u308A\u7269\u3067\u91CD\u8996\u3059\u308B\u306E\u306F\uFF1F",[["\u76F8\u624B\u304C\u672C\u5F53\u306B\u4F7F\u3048\u308B\u3053\u3068",-1,-2],["\u4E8C\u4EBA\u3060\u3051\u306E\u601D\u3044\u51FA\u304C\u3042\u308B\u3053\u3068",2,1],["\u610F\u5916\u3060\u3051\u3069\u305D\u306E\u4EBA\u306B\u3074\u3063\u305F\u308A\u306A\u3053\u3068",1,2],["\u8CEA\u304C\u826F\u304F\u3001\u5024\u6BB5\u306B\u898B\u5408\u3046\u3053\u3068",-2,-1]]),o("DP4","DP","problem","\u4E0D\u601D\u8B70\u306A\u554F\u984C\u304C\u8D77\u304D\u305F\u3089\u3001\u307E\u305A\u4F55\u3092\u3059\u308B\uFF1F",[["\u76EE\u306B\u898B\u3048\u308B\u90E8\u5206\u304B\u3089\u5207\u308A\u5206\u3051\u308B",-2,-2],["\u539F\u56E0\u3092\u3044\u304F\u3064\u304B\u60F3\u50CF\u3059\u308B",-1,2],["\u3069\u3046\u306A\u308C\u3070\u7D0D\u5F97\u3067\u304D\u308B\u304B\u8003\u3048\u308B",2,0],["\u4E00\u756A\u30D4\u30F3\u3068\u304D\u305F\u4EEE\u8AAC\u3092\u78BA\u304B\u3081\u308B",1,1]]),o("DP5","DP","recommendation","\u6B63\u53CD\u5BFE\u306E\u30A2\u30C9\u30D0\u30A4\u30B9\u3092\u3082\u3089\u3063\u305F\u3089\uFF1F",[["\u60C5\u5831\u6E90\u3068\u6839\u62E0\u3092\u6BD4\u3079\u308B",-2,-2],["\u4ECA\u306E\u72B6\u6CC1\u306B\u5408\u3046\u307B\u3046\u3092\u76F4\u611F\u3067\u9078\u3076",1,2],["\u4EBA\u306B\u512A\u3057\u3044\u7D50\u679C\u306B\u306A\u308B\u307B\u3046\u3092\u9078\u3076",2,0],["\u4E21\u65B9\u306B\u5171\u901A\u3059\u308B\u5B9F\u7528\u7684\u306A\u70B9\u3092\u63A2\u3059",-1,-1]]),o("DP6","DP","future","\u672A\u6765\u3092\u8003\u3048\u308B\u3068\u304D\u3001\u983C\u308A\u306B\u3059\u308B\u306E\u306F\uFF1F",[["\u81EA\u5206\u3067\u78BA\u304B\u3081\u3089\u308C\u308B\u50BE\u5411",-2,-1],["\u3053\u3093\u306A\u3053\u3068\u3082\u3067\u304D\u305D\u3046\u3001\u3068\u3044\u3046\u60F3\u50CF",0,2],["\u76EE\u6307\u3059\u4FA1\u5024\u304C\u3042\u308B\u3068\u611F\u3058\u308B\u3082\u306E",2,1],["\u4ECA\u3059\u3050\u8E0F\u307F\u51FA\u305B\u308B\u5177\u4F53\u7684\u306A\u4E00\u6B69",-1,-2]]),o("DR1","DR","plans","\u8A08\u753B\u304C\u9014\u4E2D\u3067\u3046\u307E\u304F\u3044\u304B\u306A\u304F\u306A\u3063\u305F\u3089\uFF1F",[["\u65B0\u3057\u304F\u308F\u304B\u3063\u305F\u3053\u3068\u3092\u57FA\u306B\u7DF4\u308A\u76F4\u3059",-2,-2],["\u4E00\u756A\u3046\u307E\u304F\u3044\u304D\u305D\u3046\u306A\u6848\u3092\u9078\u3076",1,2],["\u76EE\u6A19\u306F\u305D\u306E\u307E\u307E\u3001\u3084\u308A\u65B9\u306F\u67D4\u8EDF\u306B",-1,1],["\u5927\u5207\u306A\u3082\u306E\u3092\u5B88\u308B\u305F\u3081\u306B\u65B9\u5411\u8EE2\u63DB\u3059\u308B",2,0]]),o("DR2","DR","schedule","\u7406\u60F3\u306E\u30B9\u30B1\u30B8\u30E5\u30FC\u30EB\u306F\uFF1F",[["\u6574\u7406\u3055\u308C\u3066\u3044\u3066\u7121\u7406\u304C\u306A\u3044",-2,-2],["\u6C17\u5206\u3067\u52D5\u3051\u308B\u4F59\u767D\u304C\u3042\u308B",1,2],["\u5927\u5207\u306A\u3053\u3068\u3092\u512A\u5148\u3057\u3066\u3042\u308B",2,-1],["\u76EE\u5B89\u304F\u3089\u3044\u3067\u3001\u7E1B\u3089\u308C\u306A\u3044",0,1]]),o("DR3","DR","task","\u8907\u96D1\u306A\u4F5C\u696D\u3092\u59CB\u3081\u308B\u3068\u304D\u306F\uFF1F",[["\u5148\u306B\u624B\u9806\u3092\u6C7A\u3081\u308B",-2,-2],["\u4E00\u756A\u8208\u5473\u306E\u3042\u308B\u3068\u3053\u308D\u304B\u3089\u624B\u3092\u3064\u3051\u308B",1,2],["\u4E00\u533A\u5207\u308A\u3060\u3051\u6C7A\u3081\u3066\u3001\u3042\u3068\u306F\u8ABF\u6574\u3059\u308B",-1,0],["\u4E00\u756A\u5927\u4E8B\u3060\u3068\u611F\u3058\u308B\u90E8\u5206\u304B\u3089\u59CB\u3081\u308B",2,-1]]),o("DR4","DR","change","\u601D\u3044\u304C\u3051\u306A\u3044\u30C1\u30E3\u30F3\u30B9\u304C\u6765\u305F\u3089\uFF1F",[["\u5F97\u308B\u3082\u306E\u3068\u5931\u3046\u3082\u306E\u3092\u78BA\u304B\u3081\u308B",-2,-1],["\u30EF\u30AF\u30EF\u30AF\u3057\u305F\u3089\u98DB\u3073\u3064\u304F",1,2],["\u4ECA\u306E\u8A08\u753B\u306B\u7D44\u307F\u8FBC\u3080",-1,0],["\u81EA\u5206\u304C\u4E00\u756A\u5927\u5207\u306B\u3057\u305F\u3044\u3053\u3068\u3092\u512A\u5148\u3059\u308B",2,1]]),o("DR5","DR","packing","\u5C0F\u65C5\u884C\u306E\u8377\u9020\u308A\u306F\uFF1F",[["\u30EA\u30B9\u30C8\u3092\u4F5C\u3063\u3066\u65E9\u3081\u306B\u6E96\u5099\u3059\u308B",-2,-2],["\u76F4\u524D\u306B\u30D4\u30F3\u3068\u304D\u305F\u3082\u306E\u3092\u8A70\u3081\u308B",1,2],["\u5FC5\u9700\u54C1\u3060\u3051\u62BC\u3055\u3048\u3066\u3042\u3068\u306F\u73FE\u5730\u3067",-1,1],["\u601D\u3044\u5165\u308C\u306E\u3042\u308B\u3082\u306E\u3092\u6301\u3063\u3066\u3044\u304F",2,0]]),o("DR6","DR","routine","\u3044\u3064\u3082\u306E\u7FD2\u6163\u306B\u98FD\u304D\u305F\u3089\uFF1F",[["\u7D9A\u3051\u306A\u304C\u3089\u5DE5\u592B\u3092\u52A0\u3048\u308B",-2,-1],["\u3044\u3063\u305F\u3093\u3084\u3081\u3066\u65B0\u3057\u3044\u3053\u3068\u3092\u8A66\u3059",0,2],["\u5FC3\u5730\u3088\u3044\u90E8\u5206\u3060\u3051\u6B8B\u3059",2,1],["\u5909\u3048\u308B\u7406\u7531\u304C\u306F\u3063\u304D\u308A\u3059\u308B\u307E\u3067\u5F85\u3064",-1,-2]]),o("DE1","DE","feedback","\u4E88\u60F3\u5916\u306E\u610F\u898B\u3092\u3082\u3089\u3063\u305F\u3089\uFF1F",[["\u6307\u6458\u304C\u6B63\u3057\u3044\u304B\u8003\u3048\u308B",-2,-1],["\u305D\u306E\u5834\u3067\u7D20\u76F4\u306B\u53CD\u5FDC\u3059\u308B",1,2],["\u8A00\u8449\u306E\u88CF\u306B\u3042\u308B\u6C17\u6301\u3061\u3092\u8003\u3048\u308B",2,0],["\u51B7\u9759\u306B\u53D7\u3051\u6B62\u3081\u3066\u5F8C\u3067\u632F\u308A\u8FD4\u308B",-1,-2]]),o("DE2","DE","apology","\u8AB0\u304B\u306B\u8B1D\u308B\u3068\u304D\u306B\u5927\u5207\u306A\u306E\u306F\uFF1F",[["\u4F55\u304C\u60AA\u304B\u3063\u305F\u304B\u306F\u3063\u304D\u308A\u8AAC\u660E\u3059\u308B",-1,0],["\u8A00\u8449\u3092\u98FE\u3089\u305A\u672C\u5FC3\u3092\u4F1D\u3048\u308B",2,2],["\u8A00\u8449\u3092\u9078\u3093\u3067\u843D\u3061\u7740\u3044\u3066\u8A71\u3059",0,-2],["\u3069\u3046\u3059\u308C\u3070\u57CB\u3081\u5408\u308F\u305B\u304C\u3067\u304D\u308B\u304B\u8003\u3048\u308B",-2,1]]),o("DE3","DE","disappointment","\u4E0D\u610F\u306B\u3061\u3087\u3063\u3068\u304C\u3063\u304B\u308A\u3057\u305F\u3089\uFF1F",[["\u5927\u3057\u305F\u3053\u3068\u3067\u306F\u306A\u3044\u3068\u3059\u3050\u5207\u308A\u66FF\u3048\u308B",-2,-1],["\u304C\u3063\u304B\u308A\u3057\u305F\u6C17\u6301\u3061\u3092\u51FA\u3057\u3066\u6B21\u3078\u9032\u3080",1,2],["\u843D\u3061\u7740\u304F\u307E\u3067\u80F8\u306B\u3057\u307E\u3063\u3066\u304A\u304F",-1,-2],["\u306A\u305C\u305D\u3046\u611F\u3058\u305F\u306E\u304B\u8003\u3048\u308B",2,0]]),o("DE4","DE","support","\u56F0\u3063\u3066\u3044\u308B\u4EBA\u304C\u3044\u305F\u3089\u3001\u307E\u305A\u3069\u3046\u3059\u308B\uFF1F",[["\u5177\u4F53\u7684\u306A\u89E3\u6C7A\u7B56\u3092\u63D0\u6848\u3059\u308B",-2,0],["\u6E29\u304B\u304F\u58F0\u3092\u304B\u3051\u308B",2,2],["\u611F\u60C5\u3092\u631F\u307E\u305A\u9759\u304B\u306B\u8A71\u3092\u805E\u304F",-1,-2],["\u76F8\u624B\u306E\u6C17\u6301\u3061\u306B\u5BC4\u308A\u6DFB\u3046",1,1]]),o("DE5","DE","message","\u610F\u5473\u304C\u66D6\u6627\u306A\u30E1\u30C3\u30BB\u30FC\u30B8\u304C\u5C4A\u3044\u305F\u3089\uFF1F",[["\u4E00\u5B57\u4E00\u53E5\u8AAD\u307F\u76F4\u3059",-2,-1],["\u307E\u305A\u81EA\u5206\u304C\u3069\u3046\u611F\u3058\u305F\u304B\u306B\u76EE\u3092\u5411\u3051\u308B",2,1],["\u51B7\u9759\u306B\u76F8\u624B\u306B\u805E\u3044\u3066\u307F\u308B",-1,0],["\u3069\u3046\u53D7\u3051\u53D6\u3063\u305F\u304B\u304C\u4F1D\u308F\u308B\u3088\u3046\u306B\u8FD4\u3059",1,2]]),o("DE6","DE","mistake","\u5931\u6557\u3057\u3066\u3057\u307E\u3063\u305F\u3089\uFF1F",[["\u539F\u56E0\u3092\u5206\u6790\u3057\u3066\u3084\u308A\u65B9\u3092\u5909\u3048\u308B",-2,-1],["\u4ECA\u306E\u6C17\u6301\u3061\u3092\u6B63\u76F4\u306B\u8A71\u3059",1,2],["\u4E00\u4EBA\u3067\u6C17\u6301\u3061\u3092\u6574\u7406\u3059\u308B",1,-2],["\u5468\u308A\u3078\u306E\u30D5\u30A9\u30ED\u30FC\u3092\u512A\u5148\u3059\u308B",2,0]]),o("PR1","PR","explore","\u5348\u5F8C\u3044\u3063\u3071\u3044\u6563\u7B56\u3059\u308B\u306A\u3089\uFF1F",[["\u76EE\u5370\u3092\u78BA\u8A8D\u3057\u3066\u6C7A\u3081\u305F\u30EB\u30FC\u30C8\u3092\u6B69\u304F",-2,-2],["\u6C17\u306B\u306A\u308B\u5834\u6240\u3078\u3075\u3089\u3063\u3068\u5411\u304B\u3046",2,2],["\u76EE\u7684\u5730\u3092\u4E00\u3064\u6C7A\u3081\u3066\u5468\u8FBA\u306F\u81EA\u7531\u306B",-1,1],["\u30C6\u30FC\u30DE\u3060\u3051\u3086\u308B\u304F\u6C7A\u3081\u3066\u6B69\u304F",1,0]]),o("PR2","PR","recipe","\u521D\u3081\u3066\u306E\u30EC\u30B7\u30D4\u306B\u6311\u6226\u3059\u308B\u3068\u304D\u306F\uFF1F",[["\u624B\u9806\u3092\u4E00\u3064\u305A\u3064\u5B88\u308B",-2,-2],["\u30D2\u30F3\u30C8\u306B\u3057\u3066\u81EA\u7531\u306B\u30A2\u30EC\u30F3\u30B8\u3059\u308B",2,2],["\u5927\u4E8B\u306A\u3068\u3053\u308D\u3092\u62BC\u3055\u3048\u3066\u8ABF\u6574\u3059\u308B",-1,1],["\u4ED5\u4E0A\u304C\u308A\u306E\u5473\u3092\u60F3\u50CF\u3057\u3066\u6C7A\u3081\u308B",1,0]]),o("PR3","PR","project","\u771F\u3063\u767D\u306A\u30DA\u30FC\u30B8\u306B\u30EF\u30AF\u30EF\u30AF\u3059\u308B\u306E\u306F\uFF1F",[["\u4F55\u3092\u66F8\u304F\u304B\u306F\u3063\u304D\u308A\u6C7A\u307E\u3063\u3066\u3044\u308B\u3068\u304D",-2,-2],["\u4F55\u304C\u751F\u307E\u308C\u3066\u3082\u4E0D\u601D\u8B70\u3058\u3083\u306A\u3044\u3068\u304D",2,2],["\u53C2\u8003\u306B\u306A\u308B\u4F8B\u304C\u3044\u304F\u3064\u304B\u3042\u308B\u3068\u304D",-1,0],["\u3059\u3067\u306B\u30A4\u30E1\u30FC\u30B8\u304C\u6D6E\u304B\u3073\u59CB\u3081\u305F\u3068\u304D",2,1]]),o("PR4","PR","instructions","\u7C21\u5358\u306A\u6307\u793A\u3092\u53D7\u3051\u305F\u3089\uFF1F",[["\u5177\u4F53\u7684\u306B\u4F55\u304C\u5FC5\u8981\u304B\u78BA\u8A8D\u3059\u308B",-2,-1],["\u8DB3\u308A\u306A\u3044\u90E8\u5206\u306F\u81EA\u5206\u306A\u308A\u306B\u89E3\u91C8\u3059\u308B",2,1],["\u59CB\u3081\u308B\u524D\u306B\u9806\u756A\u3092\u6C7A\u3081\u308B",-1,-2],["\u624B\u3092\u52D5\u304B\u3057\u306A\u304C\u3089\u5F62\u306B\u3057\u3066\u3044\u304F",1,2]]),o("PR5","PR","collection","\u3044\u308D\u3044\u308D\u306A\u3082\u306E\u3092\u6574\u7406\u3059\u308B\u3068\u304D\u306F\uFF1F",[["\u898B\u305F\u76EE\u306E\u7279\u5FB4\u3067\u5206\u3051\u308B",-2,-2],["\u96F0\u56F2\u6C17\u304C\u4F3C\u3066\u3044\u308B\u3082\u306E\u3092\u96C6\u3081\u308B",2,1],["\u4F5C\u696D\u3057\u306A\u304C\u3089\u5206\u3051\u65B9\u3092\u8003\u3048\u308B",0,2],["\u304D\u3063\u3061\u308A\u5206\u985E\u3057\u3064\u3064\u3001\u4F8B\u5916\u3092\u4E00\u3064\u4F5C\u308B",1,-1]]),o("PR6","PR","detour","\u9053\u306E\u9014\u4E2D\u3067\u601D\u308F\u306C\u5BC4\u308A\u9053\u3092\u898B\u3064\u3051\u305F\u3089\uFF1F",[["\u77E5\u3063\u3066\u3044\u308B\u9053\u3092\u305D\u306E\u307E\u307E\u9032\u3080",-2,-2],["\u3069\u3053\u306B\u7740\u304F\u304B\u6C17\u306B\u306A\u308B\u306E\u3067\u5BC4\u308A\u9053\u3059\u308B",1,2],["\u5148\u306B\u4F55\u304C\u3042\u308B\u304B\u60F3\u50CF\u3057\u3066\u307F\u308B",2,0],["\u5730\u56F3\u3092\u898B\u3066\u304B\u3089\u6C7A\u3081\u308B",-1,-1]]),o("PE1","PE","music","\u66F2\u304C\u5FC3\u306B\u6B8B\u308B\u7406\u7531\u306F\uFF1F",[["\u7279\u5B9A\u306E\u30EA\u30BA\u30E0\u3084\u697D\u5668\u306E\u97F3",-2,-1],["\u982D\u306B\u6D6E\u304B\u3076\u98A8\u666F",2,1],["\u308F\u304D\u4E0A\u304C\u308B\u611F\u60C5",1,2],["\u3046\u307E\u304F\u8A00\u8449\u306B\u3067\u304D\u306A\u3044\u611F\u899A",2,0]]),o("PE2","PE","silence","\u8AB0\u304B\u3068\u306E\u4F1A\u8A71\u304C\u3075\u3068\u9014\u5207\u308C\u305F\u3068\u304D\u3001\u611F\u3058\u308B\u306E\u306F\uFF1F",[["\u5C0F\u3055\u306A\u97F3\u3084\u76F8\u624B\u306E\u3057\u3050\u3055",-2,-1],["\u8A00\u8449\u306B\u3057\u306A\u304F\u3066\u3082\u4F1D\u308F\u308B\u7A7A\u6C17",2,1],["\u81EA\u5206\u306E\u4E2D\u306B\u308F\u3044\u3066\u304F\u308B\u6C17\u6301\u3061",0,2],["\u4F55\u3082\u8868\u3055\u306A\u304F\u3066\u3044\u3044\u5FC3\u5730\u3088\u3055",-1,-2]]),o("PE3","PE","art","\u82B8\u8853\u4F5C\u54C1\u306B\u5FC3\u3092\u52D5\u304B\u3055\u308C\u308B\u306E\u306F\uFF1F",[["\u6280\u8853\u3068\u7D30\u90E8\u3078\u306E\u3053\u3060\u308F\u308A",-2,-1],["\u96A0\u3055\u308C\u305F\u610F\u5473",2,0],["\u4E00\u6C17\u306B\u62BC\u3057\u5BC4\u305B\u308B\u611F\u60C5",1,2],["\u81EA\u5206\u3060\u3051\u306E\u304B\u3059\u304B\u306A\u611F\u52D5",1,-2]]),o("PE4","PE","weather","\u6025\u306B\u5929\u6C17\u304C\u5909\u308F\u3063\u305F\u3089\u3001\u307E\u305A\u4F55\u306B\u6C17\u3065\u304F\uFF1F",[["\u6E29\u5EA6\u3084\u5149\u3001\u7A7A\u6C17\u306E\u5909\u5316",-2,-1],["\u8FBA\u308A\u306E\u96F0\u56F2\u6C17\u306E\u5909\u5316",2,0],["\u81EA\u5206\u306E\u6C17\u5206\u306E\u5909\u5316",0,2],["\u5FC3\u306E\u5965\u306E\u5C0F\u3055\u306A\u52D5\u304D",1,-2]]),o("PE5","PE","expression","\u300C\u5927\u4E08\u592B\u300D\u3068\u8A00\u3046\u3051\u308C\u3069\u3001\u3044\u3064\u3082\u3068\u9055\u3046\u3002\u3069\u3046\u3059\u308B\uFF1F",[["\u5177\u4F53\u7684\u306A\u30B5\u30A4\u30F3\u3092\u63A2\u3059",-2,-1],["\u8A00\u8449\u306E\u5965\u306B\u3042\u308B\u6C17\u6301\u3061\u3092\u4FE1\u3058\u308B",2,0],["\u5FC3\u914D\u3057\u3066\u3044\u308B\u3068\u7D20\u76F4\u306B\u4F1D\u3048\u308B",1,2],["\u6C17\u306B\u306F\u306A\u308B\u3051\u308C\u3069\u3001\u305D\u3063\u3068\u3057\u3066\u304A\u304F",0,-2]]),o("PE6","PE","dream","\u9BAE\u3084\u304B\u306A\u5922\u3092\u898B\u305F\u5F8C\u306F\uFF1F",[["\u51FA\u6765\u4E8B\u3092\u9806\u756A\u306B\u601D\u3044\u51FA\u3059",-2,-1],["\u4F55\u3092\u610F\u5473\u3059\u308B\u306E\u304B\u8003\u3048\u308B",2,0],["\u3069\u3093\u306A\u6C17\u5206\u3060\u3063\u305F\u304B\u8AB0\u304B\u306B\u8A71\u3059",1,2],["\u3057\u3070\u3089\u304F\u4E00\u4EBA\u3067\u4F59\u97FB\u306B\u6D78\u308B",1,-2]]),o("RE1","RE","mood","\u6025\u306B\u6C17\u5206\u304C\u660E\u308B\u304F\u306A\u3063\u305F\u3089\uFF1F",[["\u3044\u3064\u3082\u306E\u30DA\u30FC\u30B9\u3067\u9759\u304B\u306B\u697D\u3057\u3080",-2,-1],["\u6C17\u5206\u306B\u5408\u308F\u305B\u3066\u4E88\u5B9A\u3092\u5909\u3048\u308B",2,1],["\u3059\u3050\u9854\u3084\u614B\u5EA6\u306B\u51FA\u308B",1,2],["\u4ECA\u3084\u3063\u3066\u3044\u308B\u3053\u3068\u306B\u52E2\u3044\u3092\u3064\u3051\u308B",-1,0]]),o("RE2","RE","bad-day","\u3064\u3089\u3044\u3053\u3068\u304C\u3042\u3063\u305F\u5F8C\u3001\u7ACB\u3061\u76F4\u308C\u308B\u306E\u306F\uFF1F",[["\u3044\u3064\u3082\u306E\u751F\u6D3B\u306B\u623B\u3063\u305F\u3068\u304D",-2,-1],["\u601D\u3044\u3064\u304D\u3067\u4F55\u304B\u3057\u305F\u3068\u304D",2,1],["\u611F\u60C5\u3092\u5168\u90E8\u51FA\u3057\u5207\u3063\u305F\u3068\u304D",0,2],["\u4E00\u4EBA\u3067\u3086\u3063\u304F\u308A\u843D\u3061\u7740\u3044\u305F\u3068\u304D",-1,-2]]),o("RE3","RE","celebrate","\u5C0F\u3055\u306A\u6210\u529F\u3092\u3069\u3046\u795D\u3046\uFF1F",[["\u3044\u3064\u3082\u306E\u304A\u795D\u3044\u3092\u3059\u308B",-2,0],["\u601D\u3044\u3064\u304D\u3067\u81EA\u5206\u306B\u3054\u8912\u7F8E\u3092\u3042\u3052\u308B",2,1],["\u307F\u3093\u306A\u3068\u559C\u3073\u3092\u5206\u304B\u3061\u5408\u3046",1,2],["\u9759\u304B\u306B\u9054\u6210\u611F\u3092\u5473\u308F\u3046",-1,-2]]),o("RE4","RE","pressure","\u6642\u9593\u304C\u8DB3\u308A\u306A\u3044\u3068\u304D\u306F\uFF1F",[["\u843D\u3061\u7740\u3044\u3066\u8A08\u753B\u3069\u304A\u308A\u306B\u9032\u3081\u308B",-2,-2],["\u3059\u3050\u306B\u5BFE\u5FDC\u3057\u3066\u5FC5\u8981\u306A\u3053\u3068\u3092\u4F1D\u3048\u308B",2,2],["\u7126\u308A\u306F\u898B\u305B\u305A\u3001\u9806\u756A\u3092\u5909\u3048\u308B",1,-1],["\u6BB5\u53D6\u308A\u3092\u5B88\u308A\u306A\u304C\u3089\u5468\u308A\u3092\u5B89\u5FC3\u3055\u305B\u308B",-1,1]]),o("RE5","RE","quiet-evening","\u9759\u304B\u306A\u591C\u306E\u4E88\u5B9A\u304C\u6025\u306B\u5909\u308F\u3063\u305F\u3089\uFF1F",[["\u5143\u306E\u4E88\u5B9A\u3092\u5B88\u308A\u305F\u3044",-2,-1],["\u65B0\u3057\u3044\u5C55\u958B\u3092\u6B53\u8FCE\u3059\u308B",2,1],["\u559C\u3073\u3084\u304C\u3063\u304B\u308A\u3057\u305F\u6C17\u6301\u3061\u304C\u9854\u306B\u51FA\u308B",0,2],["\u3042\u307E\u308A\u9854\u306B\u51FA\u3055\u305A\u67D4\u8EDF\u306B\u5BFE\u5FDC\u3059\u308B",1,-2]]),o("RE6","RE","energy","\u6025\u306B\u3084\u308B\u6C17\u304C\u308F\u3044\u305F\u3089\uFF1F",[["\u4E88\u5B9A\u3057\u3066\u3044\u305F\u4F5C\u696D\u306B\u96C6\u4E2D\u3059\u308B",-2,0],["\u52E2\u3044\u306E\u307E\u307E\u601D\u308F\u306C\u3053\u3068\u306B\u6311\u6226\u3059\u308B",2,1],["\u5468\u308A\u307E\u3067\u5143\u6C17\u306B\u306A\u308B\u307B\u3069\u306F\u3057\u3083\u3050",1,2],["\u6C17\u6301\u3061\u304C\u51B7\u3081\u306A\u3044\u3046\u3061\u306B\u9ED9\u3005\u3068\u53D6\u308A\u7D44\u3080",-1,-2]])],c=[{id:"mystical",name:"\u795E\u79D8",vector:[-.9,.9,1.8,.3,-.3],calibration:.082,primary:"#8767C7",secondary:"#AFC7E8",colorText:"\u9280\u9752\u8272\u3092\u5E2F\u3073\u305F\u7D2B",archetype:"\u76F4\u611F\u3067\u63CF\u304F\u5922\u60F3\u5BB6",traits:["\u76F4\u611F\u7684","\u601D\u616E\u6DF1\u3044","\u60F3\u50CF\u529B\u8C4A\u304B"],desc:"\u4EBA\u304C\u898B\u904E\u3054\u3057\u304C\u3061\u306A\u5C0F\u3055\u306A\u3064\u306A\u304C\u308A\u3084\u53EF\u80FD\u6027\u306B\u6C17\u3065\u304F\u3042\u306A\u305F\u3002\u5FC3\u306E\u5965\u306B\u306F\u3001\u7E4A\u7D30\u3067\u8C4A\u304B\u306A\u60F3\u50CF\u306E\u4E16\u754C\u304C\u5E83\u304C\u3063\u3066\u3044\u307E\u3059\u3002",aura:"ripple"},{id:"healing",name:"\u7652\u3084\u3057",vector:[-.5,1.6,.7,-.8,-.4],calibration:.011,primary:"#8FD8C4",secondary:"#DDF9F4",colorText:"\u6DE1\u3044\u6C34\u8272\u3092\u5E2F\u3073\u305F\u30DF\u30F3\u30C8",archetype:"\u305D\u3063\u3068\u5BC4\u308A\u6DFB\u3046\u7652\u3084\u3057\u624B",traits:["\u7A4F\u3084\u304B","\u30D0\u30E9\u30F3\u30B9\u611F\u899A","\u5171\u611F\u529B"],desc:"\u76EE\u7ACB\u305F\u306A\u304F\u3066\u3082\u3001\u3042\u306A\u305F\u304C\u3044\u308B\u3068\u5834\u304C\u843D\u3061\u7740\u304D\u307E\u3059\u3002\u9759\u304B\u306B\u8A71\u3092\u805E\u304D\u3001\u305D\u3063\u3068\u5BC4\u308A\u6DFB\u3046\u59FF\u306B\u3001\u5468\u308A\u306F\u512A\u3057\u3055\u3092\u611F\u3058\u3066\u3044\u307E\u3059\u3002",aura:"halo"},{id:"radiant",name:"\u8F1D\u304D",vector:[1.6,.4,-.2,.8,1.5],calibration:.072,primary:"#F5C84C",secondary:"#FFE8A3",colorText:"\u6E29\u304B\u306A\u7425\u73C0\u8272\u3092\u5E2F\u3073\u305F\u91D1",archetype:"\u5468\u308A\u3092\u7167\u3089\u3059\u592A\u967D",traits:["\u6E29\u304B\u3044","\u4EBA\u3092\u5F15\u304D\u3064\u3051\u308B","\u4EBA\u3092\u52C7\u6C17\u3065\u3051\u308B"],desc:"\u3042\u306A\u305F\u306E\u7D20\u76F4\u306A\u660E\u308B\u3055\u306B\u3001\u5468\u308A\u3082\u3064\u3089\u308C\u3066\u524D\u5411\u304D\u306B\u3002\u6E29\u304B\u3044\u3072\u3068\u8A00\u304C\u3001\u8AB0\u304B\u306E\u80CC\u4E2D\u3092\u305D\u3063\u3068\u62BC\u3057\u3066\u3044\u307E\u3059\u3002",aura:"rays"},{id:"moonlit",name:"\u6708\u660E\u304B\u308A",vector:[-1.7,-1.4,-.8,-1.1,-1.6],calibration:-.268,primary:"#C8D0DC",secondary:"#DDEBFA",colorText:"\u6DE1\u3044\u9752\u307F\u3092\u5E2F\u3073\u305F\u9280",archetype:"\u9759\u304B\u306A\u89B3\u5BDF\u8005",traits:["\u7A4F\u3084\u304B","\u89B3\u5BDF\u529B","\u81EA\u7ACB\u5FC3"],desc:"\u4E00\u6B69\u5F15\u3044\u3066\u7269\u4E8B\u3092\u898B\u3064\u3081\u3001\u3059\u3050\u306B\u306F\u7B54\u3048\u3092\u51FA\u3055\u306A\u3044\u3042\u306A\u305F\u3002\u51B7\u9759\u306B\u898B\u6975\u3081\u3001\u81EA\u5206\u3067\u5224\u65AD\u3067\u304D\u308B\u306E\u304C\u5F37\u307F\u3067\u3059\u3002",aura:"veil"},{id:"infinite",name:"\u7121\u9650",vector:[-.3,0,1.8,1.8,-.9],calibration:.007,primary:"#F5F7FF",secondary:"#CFE7F5",colorText:"\u8679\u8272\u306B\u7E01\u53D6\u3089\u308C\u305F\u900F\u660E\u306A\u767D",archetype:"\u81EA\u7531\u306A\u65C5\u4EBA",traits:["\u304A\u304A\u3089\u304B","\u8996\u91CE\u304C\u5E83\u3044","\u578B\u306B\u3068\u3089\u308F\u308C\u306A\u3044"],desc:"\u4E88\u5B9A\u3069\u304A\u308A\u306B\u3044\u304B\u306A\u3044\u9762\u767D\u3055\u3082\u697D\u3057\u3081\u308B\u3042\u306A\u305F\u3002\u6C7A\u3081\u3064\u3051\u305A\u3001\u3069\u3093\u306A\u53EF\u80FD\u6027\u306B\u3082\u5FC3\u3092\u958B\u3044\u3066\u3044\u307E\u3059\u3002",aura:"iridescent"},{id:"warmth",name:"\u306C\u304F\u3082\u308A",vector:[.6,1.8,.3,-.6,1],calibration:.031,primary:"#EFA9B8",secondary:"#FFD0B8",colorText:"\u6DE1\u3044\u6843\u8272\u3092\u5E2F\u3073\u305F\u30ED\u30FC\u30BA\u30D4\u30F3\u30AF",archetype:"\u5FC3\u3092\u3064\u306A\u3050\u4EBA",traits:["\u512A\u3057\u3044","\u601D\u3044\u3084\u308A","\u7D46\u3092\u5927\u5207\u306B\u3059\u308B"],desc:"\u4EBA\u306E\u6C17\u6301\u3061\u306B\u81EA\u7136\u3068\u5BC4\u308A\u6DFB\u3048\u308B\u3042\u306A\u305F\u3002\u7D30\u3084\u304B\u306A\u6C17\u9063\u3044\u3068\u3055\u308A\u3052\u306A\u3044\u512A\u3057\u3055\u304C\u3001\u5B89\u5FC3\u3057\u3066\u8A71\u305B\u308B\u7A7A\u6C17\u3092\u4F5C\u3063\u3066\u3044\u307E\u3059\u3002",aura:"mist"},{id:"vital",name:"\u751F\u547D\u529B",vector:[1.4,-.8,-1.2,1.5,1.8],calibration:-.066,primary:"#F07167",secondary:"#F7B267",colorText:"\u30AA\u30EC\u30F3\u30B8\u30B4\u30FC\u30EB\u30C9\u306B\u8F1D\u304F\u30B3\u30FC\u30E9\u30EB\u30EC\u30C3\u30C9",archetype:"\u80F8\u306B\u706F\u308B\u708E",traits:["\u5927\u80C6","\u751F\u304D\u751F\u304D","\u610F\u5FD7\u304C\u5F37\u3044"],desc:"\u4F55\u4E8B\u306B\u3082\u307E\u3063\u3059\u3050\u5411\u304D\u5408\u3044\u3001\u601D\u3044\u3092\u884C\u52D5\u306B\u79FB\u305B\u308B\u3042\u306A\u305F\u3002\u3064\u307E\u305A\u3044\u3066\u3082\u7ACB\u3061\u4E0A\u304C\u308B\u5F37\u3055\u3092\u6301\u3063\u3066\u3044\u307E\u3059\u3002",aura:"pulse"},{id:"creative",name:"\u5275\u9020\u529B",vector:[.9,.6,1.7,1.5,1.2],calibration:.131,primary:"#62D6D6",secondary:"#B58AE8",colorText:"\u7D2B\u3068\u30D4\u30F3\u30AF\u306B\u8F1D\u304F\u9752\u7DD1",archetype:"\u3072\u3089\u3081\u304D\u306E\u9054\u4EBA",traits:["\u767A\u60F3\u529B","\u904A\u3073\u5FC3","\u8868\u73FE\u529B"],desc:"\u8A66\u3057\u3066\u306F\u5DE5\u592B\u3059\u308B\u3046\u3061\u306B\u3001\u30A2\u30A4\u30C7\u30A2\u3092\u5F62\u306B\u3057\u3066\u3044\u304F\u3042\u306A\u305F\u3002\u597D\u5947\u5FC3\u3068\u904A\u3073\u5FC3\u3067\u3001\u3044\u3064\u3082\u306E\u666F\u8272\u306B\u3082\u9762\u767D\u3055\u3092\u898B\u3064\u3051\u307E\u3059\u3002",aura:"orbs"}],m=d=>{let u=d.slice();for(let p=u.length-1;p>0;p-=1){let h=Math.floor(Math.random()*(p+1));[u[p],u[h]]=[u[h],u[p]]}return u},f=()=>{let d=[];try{d=JSON.parse(localStorage.getItem("soulColorPreviousIds")||"[]")}catch{}let u=l.map(h=>{let v=s.filter(N=>N.pair===h),w=v.filter(N=>!d.includes(N.id)),E=w.length?w:v,C=E[Math.floor(Math.random()*E.length)];return{...C,options:m(C.options).map(N=>({...N,effect:{...N.effect}}))}}),p=m(u);for(let h=0;h<12;h+=1){let v=p.findIndex((E,C)=>C>0&&E.tag===p[C-1].tag);if(v<0)break;let w=p.findIndex((E,C)=>{var N;return C>v&&E.tag!==p[v-1].tag&&E.tag!==((N=p[v+1])==null?void 0:N.tag)});w>v?[p[v],p[w]]=[p[w],p[v]]:p=m(p)}try{localStorage.setItem("soulColorPreviousIds",JSON.stringify(p.map(h=>h.id)))}catch{}return window.__SOUL_COLOR_LAST_SESSION__=p,p},g=()=>({totals:{S:0,D:0,P:0,R:0,E:0},counts:{S:0,D:0,P:0,R:0,E:0}}),y=(d,u)=>{let p={totals:{...d.totals},counts:{...d.counts}};return Object.entries(u).forEach(([h,v])=>{p.totals[h]+=v,p.counts[h]+=1}),p},k=d=>i.reduce((u,p)=>(u[p]=d.counts[p]?d.totals[p]/d.counts[p]:0,u),{}),x=d=>{let u=c.map(v=>{let w=i.reduce((E,C,N)=>E+Math.pow(d[C]-v.vector[N],2),0);return{result:v,distance:Math.sqrt(w/i.length)+v.calibration}}).sort((v,w)=>v.distance-w.distance),p=u[1].distance-u[0].distance,h=p<.04?.6:p<.1?.7:.85;return{primary:u[0].result,secondary:u[1].result,ratio:h,vector:d,ranked:u}},P=()=>{let d=[];return s.length!==60&&d.push(`Expected 60 questions, found ${s.length}`),l.forEach(u=>{let p=s.filter(h=>h.pair===u);p.length!==6&&d.push(`${u} has ${p.length} questions`),p.forEach(h=>h.options.forEach(v=>{Object.keys(v.effect).sort().join("")!==u.split("").sort().join("")&&d.push(`${h.id} has invalid dimensions`),Object.values(v.effect).forEach(E=>{[-2,-1,0,1,2].includes(E)||d.push(`${h.id} has invalid score ${E}`)})}))}),d};window.SoulColorData={DIMENSIONS:i,PAIRS:l,questionBank:s,results:c,generateSession:f,emptyScore:g,addEffect:y,personalityVector:k,matchResult:x,validate:P}})()}(),ko.createRoot(document.getElementById("game-root")).render((0,T.jsx)(Gf,{}))}function Jf(){let e=ae.useRef(null);return ae.useLayoutEffect(()=>{let t=!0;return fetch("./game.config.json",{cache:"no-store"}).then(n=>n.json()).then(n=>{if(t)return Zf(e.current,n)}).catch(n=>{t&&(console.error(n),e.current.textContent="\u30B2\u30FC\u30E0\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093\u3067\u3057\u305F\u3002")}),()=>{t=!1}},[]),(0,T.jsx)("div",{className:"game-scene-root",ref:e,style:{display:"contents"}})}ko.createRoot(document.getElementById("root")).render((0,T.jsx)(Jf,{}));})();
