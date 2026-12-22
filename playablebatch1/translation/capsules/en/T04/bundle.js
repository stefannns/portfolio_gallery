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

"use strict";(()=>{var $d=Object.create;var Jf=Object.defineProperty;var Fd=Object.getOwnPropertyDescriptor;var Id=Object.getOwnPropertyNames;var Pd=Object.getPrototypeOf,t1=Object.prototype.hasOwnProperty;var Ft=(t,l)=>()=>(l||t((l={exports:{}}).exports,l),l.exports);var l1=(t,l,n,a)=>{if(l&&typeof l=="object"||typeof l=="function")for(let e of Id(l))!t1.call(t,e)&&e!==n&&Jf(t,e,{get:()=>l[e],enumerable:!(a=Fd(l,e))||a.enumerable});return t};var be=(t,l,n)=>(n=t!=null?$d(Pd(t)):{},l1(l||!t||!t.__esModule?Jf(n,"default",{value:t,enumerable:!0}):n,t));var uo=Ft(M=>{"use strict";var ai=Symbol.for("react.transitional.element"),n1=Symbol.for("react.portal"),a1=Symbol.for("react.fragment"),e1=Symbol.for("react.strict_mode"),u1=Symbol.for("react.profiler"),i1=Symbol.for("react.consumer"),c1=Symbol.for("react.context"),f1=Symbol.for("react.forward_ref"),o1=Symbol.for("react.suspense"),r1=Symbol.for("react.memo"),Pf=Symbol.for("react.lazy"),s1=Symbol.for("react.activity"),Wf=Symbol.iterator;function d1(t){return t===null||typeof t!="object"?null:(t=Wf&&t[Wf]||t["@@iterator"],typeof t=="function"?t:null)}var to={isMounted:function(){return!1},enqueueForceUpdate:function(){},enqueueReplaceState:function(){},enqueueSetState:function(){}},lo=Object.assign,no={};function _n(t,l,n){this.props=t,this.context=l,this.refs=no,this.updater=n||to}_n.prototype.isReactComponent={};_n.prototype.setState=function(t,l){if(typeof t!="object"&&typeof t!="function"&&t!=null)throw Error("takes an object of state variables to update or a function which returns an object of state variables.");this.updater.enqueueSetState(this,t,l,"setState")};_n.prototype.forceUpdate=function(t){this.updater.enqueueForceUpdate(this,t,"forceUpdate")};function ao(){}ao.prototype=_n.prototype;function ei(t,l,n){this.props=t,this.context=l,this.refs=no,this.updater=n||to}var ui=ei.prototype=new ao;ui.constructor=ei;lo(ui,_n.prototype);ui.isPureReactComponent=!0;var $f=Array.isArray;function ni(){}var V={H:null,A:null,T:null,S:null},eo=Object.prototype.hasOwnProperty;function ii(t,l,n){var a=n.ref;return{$$typeof:ai,type:t,key:l,ref:a!==void 0?a:null,props:n}}function m1(t,l){return ii(t.type,l,t.props)}function ci(t){return typeof t=="object"&&t!==null&&t.$$typeof===ai}function h1(t){var l={"=":"=0",":":"=2"};return"$"+t.replace(/[=:]/g,function(n){return l[n]})}var Ff=/\/+/g;function li(t,l){return typeof t=="object"&&t!==null&&t.key!=null?h1(""+t.key):l.toString(36)}function p1(t){switch(t.status){case"fulfilled":return t.value;case"rejected":throw t.reason;default:switch(typeof t.status=="string"?t.then(ni,ni):(t.status="pending",t.then(function(l){t.status==="pending"&&(t.status="fulfilled",t.value=l)},function(l){t.status==="pending"&&(t.status="rejected",t.reason=l)})),t.status){case"fulfilled":return t.value;case"rejected":throw t.reason}}throw t}function An(t,l,n,a,e){var u=typeof t;(u==="undefined"||u==="boolean")&&(t=null);var i=!1;if(t===null)i=!0;else switch(u){case"bigint":case"string":case"number":i=!0;break;case"object":switch(t.$$typeof){case ai:case n1:i=!0;break;case Pf:return i=t._init,An(i(t._payload),l,n,a,e)}}if(i)return e=e(t),i=a===""?"."+li(t,0):a,$f(e)?(n="",i!=null&&(n=i.replace(Ff,"$&/")+"/"),An(e,l,n,"",function(m){return m})):e!=null&&(ci(e)&&(e=m1(e,n+(e.key==null||t&&t.key===e.key?"":(""+e.key).replace(Ff,"$&/")+"/")+i)),l.push(e)),1;i=0;var c=a===""?".":a+":";if($f(t))for(var f=0;f<t.length;f++)a=t[f],u=c+li(a,f),i+=An(a,l,n,u,e);else if(f=d1(t),typeof f=="function")for(t=f.call(t),f=0;!(a=t.next()).done;)a=a.value,u=c+li(a,f++),i+=An(a,l,n,u,e);else if(u==="object"){if(typeof t.then=="function")return An(p1(t),l,n,a,e);throw l=String(t),Error("Objects are not valid as a React child (found: "+(l==="[object Object]"?"object with keys {"+Object.keys(t).join(", ")+"}":l)+"). If you meant to render a collection of children, use an array instead.")}return i}function Se(t,l,n){if(t==null)return t;var a=[],e=0;return An(t,a,"","",function(u){return l.call(n,u,e++)}),a}function y1(t){if(t._status===-1){var l=t._result;l=l(),l.then(function(n){(t._status===0||t._status===-1)&&(t._status=1,t._result=n)},function(n){(t._status===0||t._status===-1)&&(t._status=2,t._result=n)}),t._status===-1&&(t._status=0,t._result=l)}if(t._status===1)return t._result.default;throw t._result}var If=typeof reportError=="function"?reportError:function(t){if(typeof window=="object"&&typeof window.ErrorEvent=="function"){var l=new window.ErrorEvent("error",{bubbles:!0,cancelable:!0,message:typeof t=="object"&&t!==null&&typeof t.message=="string"?String(t.message):String(t),error:t});if(!window.dispatchEvent(l))return}else if(typeof process=="object"&&typeof process.emit=="function"){process.emit("uncaughtException",t);return}console.error(t)},v1={map:Se,forEach:function(t,l,n){Se(t,function(){l.apply(this,arguments)},n)},count:function(t){var l=0;return Se(t,function(){l++}),l},toArray:function(t){return Se(t,function(l){return l})||[]},only:function(t){if(!ci(t))throw Error("React.Children.only expected to receive a single React element child.");return t}};M.Activity=s1;M.Children=v1;M.Component=_n;M.Fragment=a1;M.Profiler=u1;M.PureComponent=ei;M.StrictMode=e1;M.Suspense=o1;M.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE=V;M.__COMPILER_RUNTIME={__proto__:null,c:function(t){return V.H.useMemoCache(t)}};M.cache=function(t){return function(){return t.apply(null,arguments)}};M.cacheSignal=function(){return null};M.cloneElement=function(t,l,n){if(t==null)throw Error("The argument must be a React element, but you passed "+t+".");var a=lo({},t.props),e=t.key;if(l!=null)for(u in l.key!==void 0&&(e=""+l.key),l)!eo.call(l,u)||u==="key"||u==="__self"||u==="__source"||u==="ref"&&l.ref===void 0||(a[u]=l[u]);var u=arguments.length-2;if(u===1)a.children=n;else if(1<u){for(var i=Array(u),c=0;c<u;c++)i[c]=arguments[c+2];a.children=i}return ii(t.type,e,a)};M.createContext=function(t){return t={$$typeof:c1,_currentValue:t,_currentValue2:t,_threadCount:0,Provider:null,Consumer:null},t.Provider=t,t.Consumer={$$typeof:i1,_context:t},t};M.createElement=function(t,l,n){var a,e={},u=null;if(l!=null)for(a in l.key!==void 0&&(u=""+l.key),l)eo.call(l,a)&&a!=="key"&&a!=="__self"&&a!=="__source"&&(e[a]=l[a]);var i=arguments.length-2;if(i===1)e.children=n;else if(1<i){for(var c=Array(i),f=0;f<i;f++)c[f]=arguments[f+2];e.children=c}if(t&&t.defaultProps)for(a in i=t.defaultProps,i)e[a]===void 0&&(e[a]=i[a]);return ii(t,u,e)};M.createRef=function(){return{current:null}};M.forwardRef=function(t){return{$$typeof:f1,render:t}};M.isValidElement=ci;M.lazy=function(t){return{$$typeof:Pf,_payload:{_status:-1,_result:t},_init:y1}};M.memo=function(t,l){return{$$typeof:r1,type:t,compare:l===void 0?null:l}};M.startTransition=function(t){var l=V.T,n={};V.T=n;try{var a=t(),e=V.S;e!==null&&e(n,a),typeof a=="object"&&a!==null&&typeof a.then=="function"&&a.then(ni,If)}catch(u){If(u)}finally{l!==null&&n.types!==null&&(l.types=n.types),V.T=l}};M.unstable_useCacheRefresh=function(){return V.H.useCacheRefresh()};M.use=function(t){return V.H.use(t)};M.useActionState=function(t,l,n){return V.H.useActionState(t,l,n)};M.useCallback=function(t,l){return V.H.useCallback(t,l)};M.useContext=function(t){return V.H.useContext(t)};M.useDebugValue=function(){};M.useDeferredValue=function(t,l){return V.H.useDeferredValue(t,l)};M.useEffect=function(t,l){return V.H.useEffect(t,l)};M.useEffectEvent=function(t){return V.H.useEffectEvent(t)};M.useId=function(){return V.H.useId()};M.useImperativeHandle=function(t,l,n){return V.H.useImperativeHandle(t,l,n)};M.useInsertionEffect=function(t,l){return V.H.useInsertionEffect(t,l)};M.useLayoutEffect=function(t,l){return V.H.useLayoutEffect(t,l)};M.useMemo=function(t,l){return V.H.useMemo(t,l)};M.useOptimistic=function(t,l){return V.H.useOptimistic(t,l)};M.useReducer=function(t,l,n){return V.H.useReducer(t,l,n)};M.useRef=function(t){return V.H.useRef(t)};M.useState=function(t){return V.H.useState(t)};M.useSyncExternalStore=function(t,l,n){return V.H.useSyncExternalStore(t,l,n)};M.useTransition=function(){return V.H.useTransition()};M.version="19.2.6"});var xe=Ft((dp,io)=>{"use strict";io.exports=uo()});var vo=Ft(W=>{"use strict";function si(t,l){var n=t.length;t.push(l);t:for(;0<n;){var a=n-1>>>1,e=t[a];if(0<Ee(e,l))t[a]=l,t[n]=e,n=a;else break t}}function ll(t){return t.length===0?null:t[0]}function ze(t){if(t.length===0)return null;var l=t[0],n=t.pop();if(n!==l){t[0]=n;t:for(var a=0,e=t.length,u=e>>>1;a<u;){var i=2*(a+1)-1,c=t[i],f=i+1,m=t[f];if(0>Ee(c,n))f<e&&0>Ee(m,c)?(t[a]=m,t[f]=n,a=f):(t[a]=c,t[i]=n,a=i);else if(f<e&&0>Ee(m,n))t[a]=m,t[f]=n,a=f;else break t}}return l}function Ee(t,l){var n=t.sortIndex-l.sortIndex;return n!==0?n:t.id-l.id}W.unstable_now=void 0;typeof performance=="object"&&typeof performance.now=="function"?(co=performance,W.unstable_now=function(){return co.now()}):(fi=Date,fo=fi.now(),W.unstable_now=function(){return fi.now()-fo});var co,fi,fo,fl=[],Ml=[],g1=1,wt=null,vt=3,di=!1,ga=!1,ba=!1,mi=!1,so=typeof setTimeout=="function"?setTimeout:null,mo=typeof clearTimeout=="function"?clearTimeout:null,oo=typeof setImmediate<"u"?setImmediate:null;function Te(t){for(var l=ll(Ml);l!==null;){if(l.callback===null)ze(Ml);else if(l.startTime<=t)ze(Ml),l.sortIndex=l.expirationTime,si(fl,l);else break;l=ll(Ml)}}function hi(t){if(ba=!1,Te(t),!ga)if(ll(fl)!==null)ga=!0,Cn||(Cn=!0,On());else{var l=ll(Ml);l!==null&&pi(hi,l.startTime-t)}}var Cn=!1,Sa=-1,ho=5,po=-1;function yo(){return mi?!0:!(W.unstable_now()-po<ho)}function oi(){if(mi=!1,Cn){var t=W.unstable_now();po=t;var l=!0;try{t:{ga=!1,ba&&(ba=!1,mo(Sa),Sa=-1),di=!0;var n=vt;try{l:{for(Te(t),wt=ll(fl);wt!==null&&!(wt.expirationTime>t&&yo());){var a=wt.callback;if(typeof a=="function"){wt.callback=null,vt=wt.priorityLevel;var e=a(wt.expirationTime<=t);if(t=W.unstable_now(),typeof e=="function"){wt.callback=e,Te(t),l=!0;break l}wt===ll(fl)&&ze(fl),Te(t)}else ze(fl);wt=ll(fl)}if(wt!==null)l=!0;else{var u=ll(Ml);u!==null&&pi(hi,u.startTime-t),l=!1}}break t}finally{wt=null,vt=n,di=!1}l=void 0}}finally{l?On():Cn=!1}}}var On;typeof oo=="function"?On=function(){oo(oi)}:typeof MessageChannel<"u"?(ri=new MessageChannel,ro=ri.port2,ri.port1.onmessage=oi,On=function(){ro.postMessage(null)}):On=function(){so(oi,0)};var ri,ro;function pi(t,l){Sa=so(function(){t(W.unstable_now())},l)}W.unstable_IdlePriority=5;W.unstable_ImmediatePriority=1;W.unstable_LowPriority=4;W.unstable_NormalPriority=3;W.unstable_Profiling=null;W.unstable_UserBlockingPriority=2;W.unstable_cancelCallback=function(t){t.callback=null};W.unstable_forceFrameRate=function(t){0>t||125<t?console.error("forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported"):ho=0<t?Math.floor(1e3/t):5};W.unstable_getCurrentPriorityLevel=function(){return vt};W.unstable_next=function(t){switch(vt){case 1:case 2:case 3:var l=3;break;default:l=vt}var n=vt;vt=l;try{return t()}finally{vt=n}};W.unstable_requestPaint=function(){mi=!0};W.unstable_runWithPriority=function(t,l){switch(t){case 1:case 2:case 3:case 4:case 5:break;default:t=3}var n=vt;vt=t;try{return l()}finally{vt=n}};W.unstable_scheduleCallback=function(t,l,n){var a=W.unstable_now();switch(typeof n=="object"&&n!==null?(n=n.delay,n=typeof n=="number"&&0<n?a+n:a):n=a,t){case 1:var e=-1;break;case 2:e=250;break;case 5:e=1073741823;break;case 4:e=1e4;break;default:e=5e3}return e=n+e,t={id:g1++,callback:l,priorityLevel:t,startTime:n,expirationTime:e,sortIndex:-1},n>a?(t.sortIndex=n,si(Ml,t),ll(fl)===null&&t===ll(Ml)&&(ba?(mo(Sa),Sa=-1):ba=!0,pi(hi,n-a))):(t.sortIndex=e,si(fl,t),ga||di||(ga=!0,Cn||(Cn=!0,On()))),t};W.unstable_shouldYield=yo;W.unstable_wrapCallback=function(t){var l=vt;return function(){var n=vt;vt=l;try{return t.apply(this,arguments)}finally{vt=n}}}});var bo=Ft((hp,go)=>{"use strict";go.exports=vo()});var xo=Ft(bt=>{"use strict";var b1=xe();function So(t){var l="https://react.dev/errors/"+t;if(1<arguments.length){l+="?args[]="+encodeURIComponent(arguments[1]);for(var n=2;n<arguments.length;n++)l+="&args[]="+encodeURIComponent(arguments[n])}return"Minified React error #"+t+"; visit "+l+" for the full message or use the non-minified dev environment for full errors and additional helpful warnings."}function Nl(){}var gt={d:{f:Nl,r:function(){throw Error(So(522))},D:Nl,C:Nl,L:Nl,m:Nl,X:Nl,S:Nl,M:Nl},p:0,findDOMNode:null},S1=Symbol.for("react.portal");function x1(t,l,n){var a=3<arguments.length&&arguments[3]!==void 0?arguments[3]:null;return{$$typeof:S1,key:a==null?null:""+a,children:t,containerInfo:l,implementation:n}}var xa=b1.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;function Ae(t,l){if(t==="font")return"";if(typeof l=="string")return l==="use-credentials"?l:""}bt.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE=gt;bt.createPortal=function(t,l){var n=2<arguments.length&&arguments[2]!==void 0?arguments[2]:null;if(!l||l.nodeType!==1&&l.nodeType!==9&&l.nodeType!==11)throw Error(So(299));return x1(t,l,null,n)};bt.flushSync=function(t){var l=xa.T,n=gt.p;try{if(xa.T=null,gt.p=2,t)return t()}finally{xa.T=l,gt.p=n,gt.d.f()}};bt.preconnect=function(t,l){typeof t=="string"&&(l?(l=l.crossOrigin,l=typeof l=="string"?l==="use-credentials"?l:"":void 0):l=null,gt.d.C(t,l))};bt.prefetchDNS=function(t){typeof t=="string"&&gt.d.D(t)};bt.preinit=function(t,l){if(typeof t=="string"&&l&&typeof l.as=="string"){var n=l.as,a=Ae(n,l.crossOrigin),e=typeof l.integrity=="string"?l.integrity:void 0,u=typeof l.fetchPriority=="string"?l.fetchPriority:void 0;n==="style"?gt.d.S(t,typeof l.precedence=="string"?l.precedence:void 0,{crossOrigin:a,integrity:e,fetchPriority:u}):n==="script"&&gt.d.X(t,{crossOrigin:a,integrity:e,fetchPriority:u,nonce:typeof l.nonce=="string"?l.nonce:void 0})}};bt.preinitModule=function(t,l){if(typeof t=="string")if(typeof l=="object"&&l!==null){if(l.as==null||l.as==="script"){var n=Ae(l.as,l.crossOrigin);gt.d.M(t,{crossOrigin:n,integrity:typeof l.integrity=="string"?l.integrity:void 0,nonce:typeof l.nonce=="string"?l.nonce:void 0})}}else l==null&&gt.d.M(t)};bt.preload=function(t,l){if(typeof t=="string"&&typeof l=="object"&&l!==null&&typeof l.as=="string"){var n=l.as,a=Ae(n,l.crossOrigin);gt.d.L(t,n,{crossOrigin:a,integrity:typeof l.integrity=="string"?l.integrity:void 0,nonce:typeof l.nonce=="string"?l.nonce:void 0,type:typeof l.type=="string"?l.type:void 0,fetchPriority:typeof l.fetchPriority=="string"?l.fetchPriority:void 0,referrerPolicy:typeof l.referrerPolicy=="string"?l.referrerPolicy:void 0,imageSrcSet:typeof l.imageSrcSet=="string"?l.imageSrcSet:void 0,imageSizes:typeof l.imageSizes=="string"?l.imageSizes:void 0,media:typeof l.media=="string"?l.media:void 0})}};bt.preloadModule=function(t,l){if(typeof t=="string")if(l){var n=Ae(l.as,l.crossOrigin);gt.d.m(t,{as:typeof l.as=="string"&&l.as!=="script"?l.as:void 0,crossOrigin:n,integrity:typeof l.integrity=="string"?l.integrity:void 0})}else gt.d.m(t)};bt.requestFormReset=function(t){gt.d.r(t)};bt.unstable_batchedUpdates=function(t,l){return t(l)};bt.useFormState=function(t,l,n){return xa.H.useFormState(t,l,n)};bt.useFormStatus=function(){return xa.H.useHostTransitionStatus()};bt.version="19.2.6"});var zo=Ft((yp,To)=>{"use strict";function Eo(){if(!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__>"u"||typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE!="function"))try{__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(Eo)}catch(t){console.error(t)}}Eo(),To.exports=xo()});var Bd=Ft($u=>{"use strict";var ct=bo(),$0=xe(),E1=zo();function g(t){var l="https://react.dev/errors/"+t;if(1<arguments.length){l+="?args[]="+encodeURIComponent(arguments[1]);for(var n=2;n<arguments.length;n++)l+="&args[]="+encodeURIComponent(arguments[n])}return"Minified React error #"+t+"; visit "+l+" for the full message or use the non-minified dev environment for full errors and additional helpful warnings."}function F0(t){return!(!t||t.nodeType!==1&&t.nodeType!==9&&t.nodeType!==11)}function ce(t){var l=t,n=t;if(t.alternate)for(;l.return;)l=l.return;else{t=l;do l=t,l.flags&4098&&(n=l.return),t=l.return;while(t)}return l.tag===3?n:null}function I0(t){if(t.tag===13){var l=t.memoizedState;if(l===null&&(t=t.alternate,t!==null&&(l=t.memoizedState)),l!==null)return l.dehydrated}return null}function P0(t){if(t.tag===31){var l=t.memoizedState;if(l===null&&(t=t.alternate,t!==null&&(l=t.memoizedState)),l!==null)return l.dehydrated}return null}function Ao(t){if(ce(t)!==t)throw Error(g(188))}function T1(t){var l=t.alternate;if(!l){if(l=ce(t),l===null)throw Error(g(188));return l!==t?null:t}for(var n=t,a=l;;){var e=n.return;if(e===null)break;var u=e.alternate;if(u===null){if(a=e.return,a!==null){n=a;continue}break}if(e.child===u.child){for(u=e.child;u;){if(u===n)return Ao(e),t;if(u===a)return Ao(e),l;u=u.sibling}throw Error(g(188))}if(n.return!==a.return)n=e,a=u;else{for(var i=!1,c=e.child;c;){if(c===n){i=!0,n=e,a=u;break}if(c===a){i=!0,a=e,n=u;break}c=c.sibling}if(!i){for(c=u.child;c;){if(c===n){i=!0,n=u,a=e;break}if(c===a){i=!0,a=u,n=e;break}c=c.sibling}if(!i)throw Error(g(189))}}if(n.alternate!==a)throw Error(g(190))}if(n.tag!==3)throw Error(g(188));return n.stateNode.current===n?t:l}function tr(t){var l=t.tag;if(l===5||l===26||l===27||l===6)return t;for(t=t.child;t!==null;){if(l=tr(t),l!==null)return l;t=t.sibling}return null}var J=Object.assign,z1=Symbol.for("react.element"),_e=Symbol.for("react.transitional.element"),Ma=Symbol.for("react.portal"),qn=Symbol.for("react.fragment"),lr=Symbol.for("react.strict_mode"),Wi=Symbol.for("react.profiler"),nr=Symbol.for("react.consumer"),yl=Symbol.for("react.context"),Zc=Symbol.for("react.forward_ref"),$i=Symbol.for("react.suspense"),Fi=Symbol.for("react.suspense_list"),Vc=Symbol.for("react.memo"),Rl=Symbol.for("react.lazy");Symbol.for("react.scope");var Ii=Symbol.for("react.activity");Symbol.for("react.legacy_hidden");Symbol.for("react.tracing_marker");var A1=Symbol.for("react.memo_cache_sentinel");Symbol.for("react.view_transition");var _o=Symbol.iterator;function Ea(t){return t===null||typeof t!="object"?null:(t=_o&&t[_o]||t["@@iterator"],typeof t=="function"?t:null)}var _1=Symbol.for("react.client.reference");function Pi(t){if(t==null)return null;if(typeof t=="function")return t.$$typeof===_1?null:t.displayName||t.name||null;if(typeof t=="string")return t;switch(t){case qn:return"Fragment";case Wi:return"Profiler";case lr:return"StrictMode";case $i:return"Suspense";case Fi:return"SuspenseList";case Ii:return"Activity"}if(typeof t=="object")switch(t.$$typeof){case Ma:return"Portal";case yl:return t.displayName||"Context";case nr:return(t._context.displayName||"Context")+".Consumer";case Zc:var l=t.render;return t=t.displayName,t||(t=l.displayName||l.name||"",t=t!==""?"ForwardRef("+t+")":"ForwardRef"),t;case Vc:return l=t.displayName||null,l!==null?l:Pi(t.type)||"Memo";case Rl:l=t._payload,t=t._init;try{return Pi(t(l))}catch{}}return null}var Na=Array.isArray,O=$0.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE,Y=E1.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE,rn={pending:!1,data:null,method:null,action:null},tc=[],Hn=-1;function il(t){return{current:t}}function rt(t){0>Hn||(t.current=tc[Hn],tc[Hn]=null,Hn--)}function Z(t,l){Hn++,tc[Hn]=t.current,t.current=l}var ul=il(null),ka=il(null),jl=il(null),uu=il(null);function iu(t,l){switch(Z(jl,l),Z(ka,t),Z(ul,null),l.nodeType){case 9:case 11:t=(t=l.documentElement)&&(t=t.namespaceURI)?U0(t):0;break;default:if(t=l.tagName,l=l.namespaceURI)l=U0(l),t=Ed(l,t);else switch(t){case"svg":t=1;break;case"math":t=2;break;default:t=0}}rt(ul),Z(ul,t)}function Pn(){rt(ul),rt(ka),rt(jl)}function lc(t){t.memoizedState!==null&&Z(uu,t);var l=ul.current,n=Ed(l,t.type);l!==n&&(Z(ka,t),Z(ul,n))}function cu(t){ka.current===t&&(rt(ul),rt(ka)),uu.current===t&&(rt(uu),ee._currentValue=rn)}var yi,Oo;function un(t){if(yi===void 0)try{throw Error()}catch(n){var l=n.stack.trim().match(/\n( *(at )?)/);yi=l&&l[1]||"",Oo=-1<n.stack.indexOf(`
    at`)?" (<anonymous>)":-1<n.stack.indexOf("@")?"@unknown:0:0":""}return`
`+yi+t+Oo}var vi=!1;function gi(t,l){if(!t||vi)return"";vi=!0;var n=Error.prepareStackTrace;Error.prepareStackTrace=void 0;try{var a={DetermineComponentFrameRoot:function(){try{if(l){var p=function(){throw Error()};if(Object.defineProperty(p.prototype,"props",{set:function(){throw Error()}}),typeof Reflect=="object"&&Reflect.construct){try{Reflect.construct(p,[])}catch(r){var s=r}Reflect.construct(t,[],p)}else{try{p.call()}catch(r){s=r}t.call(p.prototype)}}else{try{throw Error()}catch(r){s=r}(p=t())&&typeof p.catch=="function"&&p.catch(function(){})}}catch(r){if(r&&s&&typeof r.stack=="string")return[r.stack,s.stack]}return[null,null]}};a.DetermineComponentFrameRoot.displayName="DetermineComponentFrameRoot";var e=Object.getOwnPropertyDescriptor(a.DetermineComponentFrameRoot,"name");e&&e.configurable&&Object.defineProperty(a.DetermineComponentFrameRoot,"name",{value:"DetermineComponentFrameRoot"});var u=a.DetermineComponentFrameRoot(),i=u[0],c=u[1];if(i&&c){var f=i.split(`
`),m=c.split(`
`);for(e=a=0;a<f.length&&!f[a].includes("DetermineComponentFrameRoot");)a++;for(;e<m.length&&!m[e].includes("DetermineComponentFrameRoot");)e++;if(a===f.length||e===m.length)for(a=f.length-1,e=m.length-1;1<=a&&0<=e&&f[a]!==m[e];)e--;for(;1<=a&&0<=e;a--,e--)if(f[a]!==m[e]){if(a!==1||e!==1)do if(a--,e--,0>e||f[a]!==m[e]){var y=`
`+f[a].replace(" at new "," at ");return t.displayName&&y.includes("<anonymous>")&&(y=y.replace("<anonymous>",t.displayName)),y}while(1<=a&&0<=e);break}}}finally{vi=!1,Error.prepareStackTrace=n}return(n=t?t.displayName||t.name:"")?un(n):""}function O1(t,l){switch(t.tag){case 26:case 27:case 5:return un(t.type);case 16:return un("Lazy");case 13:return t.child!==l&&l!==null?un("Suspense Fallback"):un("Suspense");case 19:return un("SuspenseList");case 0:case 15:return gi(t.type,!1);case 11:return gi(t.type.render,!1);case 1:return gi(t.type,!0);case 31:return un("Activity");default:return""}}function Co(t){try{var l="",n=null;do l+=O1(t,n),n=t,t=t.return;while(t);return l}catch(a){return`
Error generating stack: `+a.message+`
`+a.stack}}var nc=Object.prototype.hasOwnProperty,Kc=ct.unstable_scheduleCallback,bi=ct.unstable_cancelCallback,C1=ct.unstable_shouldYield,M1=ct.unstable_requestPaint,Ut=ct.unstable_now,N1=ct.unstable_getCurrentPriorityLevel,ar=ct.unstable_ImmediatePriority,er=ct.unstable_UserBlockingPriority,fu=ct.unstable_NormalPriority,R1=ct.unstable_LowPriority,ur=ct.unstable_IdlePriority,D1=ct.log,U1=ct.unstable_setDisableYieldValue,fe=null,qt=null;function Yl(t){if(typeof D1=="function"&&U1(t),qt&&typeof qt.setStrictMode=="function")try{qt.setStrictMode(fe,t)}catch{}}var Ht=Math.clz32?Math.clz32:B1,q1=Math.log,H1=Math.LN2;function B1(t){return t>>>=0,t===0?32:31-(q1(t)/H1|0)|0}var Oe=256,Ce=262144,Me=4194304;function cn(t){var l=t&42;if(l!==0)return l;switch(t&-t){case 1:return 1;case 2:return 2;case 4:return 4;case 8:return 8;case 16:return 16;case 32:return 32;case 64:return 64;case 128:return 128;case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:return t&261888;case 262144:case 524288:case 1048576:case 2097152:return t&3932160;case 4194304:case 8388608:case 16777216:case 33554432:return t&62914560;case 67108864:return 67108864;case 134217728:return 134217728;case 268435456:return 268435456;case 536870912:return 536870912;case 1073741824:return 0;default:return t}}function qu(t,l,n){var a=t.pendingLanes;if(a===0)return 0;var e=0,u=t.suspendedLanes,i=t.pingedLanes;t=t.warmLanes;var c=a&134217727;return c!==0?(a=c&~u,a!==0?e=cn(a):(i&=c,i!==0?e=cn(i):n||(n=c&~t,n!==0&&(e=cn(n))))):(c=a&~u,c!==0?e=cn(c):i!==0?e=cn(i):n||(n=a&~t,n!==0&&(e=cn(n)))),e===0?0:l!==0&&l!==e&&!(l&u)&&(u=e&-e,n=l&-l,u>=n||u===32&&(n&4194048)!==0)?l:e}function oe(t,l){return(t.pendingLanes&~(t.suspendedLanes&~t.pingedLanes)&l)===0}function Y1(t,l){switch(t){case 1:case 2:case 4:case 8:case 64:return l+250;case 16:case 32:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return l+5e3;case 4194304:case 8388608:case 16777216:case 33554432:return-1;case 67108864:case 134217728:case 268435456:case 536870912:case 1073741824:return-1;default:return-1}}function ir(){var t=Me;return Me<<=1,!(Me&62914560)&&(Me=4194304),t}function Si(t){for(var l=[],n=0;31>n;n++)l.push(t);return l}function re(t,l){t.pendingLanes|=l,l!==268435456&&(t.suspendedLanes=0,t.pingedLanes=0,t.warmLanes=0)}function Q1(t,l,n,a,e,u){var i=t.pendingLanes;t.pendingLanes=n,t.suspendedLanes=0,t.pingedLanes=0,t.warmLanes=0,t.expiredLanes&=n,t.entangledLanes&=n,t.errorRecoveryDisabledLanes&=n,t.shellSuspendCounter=0;var c=t.entanglements,f=t.expirationTimes,m=t.hiddenUpdates;for(n=i&~n;0<n;){var y=31-Ht(n),p=1<<y;c[y]=0,f[y]=-1;var s=m[y];if(s!==null)for(m[y]=null,y=0;y<s.length;y++){var r=s[y];r!==null&&(r.lane&=-536870913)}n&=~p}a!==0&&cr(t,a,0),u!==0&&e===0&&t.tag!==0&&(t.suspendedLanes|=u&~(i&~l))}function cr(t,l,n){t.pendingLanes|=l,t.suspendedLanes&=~l;var a=31-Ht(l);t.entangledLanes|=l,t.entanglements[a]=t.entanglements[a]|1073741824|n&261930}function fr(t,l){var n=t.entangledLanes|=l;for(t=t.entanglements;n;){var a=31-Ht(n),e=1<<a;e&l|t[a]&l&&(t[a]|=l),n&=~e}}function or(t,l){var n=l&-l;return n=n&42?1:kc(n),n&(t.suspendedLanes|l)?0:n}function kc(t){switch(t){case 2:t=1;break;case 8:t=4;break;case 32:t=16;break;case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:case 4194304:case 8388608:case 16777216:case 33554432:t=128;break;case 268435456:t=134217728;break;default:t=0}return t}function Jc(t){return t&=-t,2<t?8<t?t&134217727?32:268435456:8:2}function rr(){var t=Y.p;return t!==0?t:(t=window.event,t===void 0?32:Ud(t.type))}function Mo(t,l){var n=Y.p;try{return Y.p=t,l()}finally{Y.p=n}}var ln=Math.random().toString(36).slice(2),mt="__reactFiber$"+ln,Ot="__reactProps$"+ln,ra="__reactContainer$"+ln,ac="__reactEvents$"+ln,G1="__reactListeners$"+ln,w1="__reactHandles$"+ln,No="__reactResources$"+ln,se="__reactMarker$"+ln;function Wc(t){delete t[mt],delete t[Ot],delete t[ac],delete t[G1],delete t[w1]}function Bn(t){var l=t[mt];if(l)return l;for(var n=t.parentNode;n;){if(l=n[ra]||n[mt]){if(n=l.alternate,l.child!==null||n!==null&&n.child!==null)for(t=Q0(t);t!==null;){if(n=t[mt])return n;t=Q0(t)}return l}t=n,n=t.parentNode}return null}function sa(t){if(t=t[mt]||t[ra]){var l=t.tag;if(l===5||l===6||l===13||l===31||l===26||l===27||l===3)return t}return null}function Ra(t){var l=t.tag;if(l===5||l===26||l===27||l===6)return t.stateNode;throw Error(g(33))}function Kn(t){var l=t[No];return l||(l=t[No]={hoistableStyles:new Map,hoistableScripts:new Map}),l}function ot(t){t[se]=!0}var sr=new Set,dr={};function Sn(t,l){ta(t,l),ta(t+"Capture",l)}function ta(t,l){for(dr[t]=l,t=0;t<l.length;t++)sr.add(l[t])}var X1=RegExp("^[:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD][:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040]*$"),Ro={},Do={};function j1(t){return nc.call(Do,t)?!0:nc.call(Ro,t)?!1:X1.test(t)?Do[t]=!0:(Ro[t]=!0,!1)}function Ze(t,l,n){if(j1(l))if(n===null)t.removeAttribute(l);else{switch(typeof n){case"undefined":case"function":case"symbol":t.removeAttribute(l);return;case"boolean":var a=l.toLowerCase().slice(0,5);if(a!=="data-"&&a!=="aria-"){t.removeAttribute(l);return}}t.setAttribute(l,""+n)}}function Ne(t,l,n){if(n===null)t.removeAttribute(l);else{switch(typeof n){case"undefined":case"function":case"symbol":case"boolean":t.removeAttribute(l);return}t.setAttribute(l,""+n)}}function ol(t,l,n,a){if(a===null)t.removeAttribute(n);else{switch(typeof a){case"undefined":case"function":case"symbol":case"boolean":t.removeAttribute(n);return}t.setAttributeNS(l,n,""+a)}}function jt(t){switch(typeof t){case"bigint":case"boolean":case"number":case"string":case"undefined":return t;case"object":return t;default:return""}}function mr(t){var l=t.type;return(t=t.nodeName)&&t.toLowerCase()==="input"&&(l==="checkbox"||l==="radio")}function L1(t,l,n){var a=Object.getOwnPropertyDescriptor(t.constructor.prototype,l);if(!t.hasOwnProperty(l)&&typeof a<"u"&&typeof a.get=="function"&&typeof a.set=="function"){var e=a.get,u=a.set;return Object.defineProperty(t,l,{configurable:!0,get:function(){return e.call(this)},set:function(i){n=""+i,u.call(this,i)}}),Object.defineProperty(t,l,{enumerable:a.enumerable}),{getValue:function(){return n},setValue:function(i){n=""+i},stopTracking:function(){t._valueTracker=null,delete t[l]}}}}function ec(t){if(!t._valueTracker){var l=mr(t)?"checked":"value";t._valueTracker=L1(t,l,""+t[l])}}function hr(t){if(!t)return!1;var l=t._valueTracker;if(!l)return!0;var n=l.getValue(),a="";return t&&(a=mr(t)?t.checked?"true":"false":t.value),t=a,t!==n?(l.setValue(t),!0):!1}function ou(t){if(t=t||(typeof document<"u"?document:void 0),typeof t>"u")return null;try{return t.activeElement||t.body}catch{return t.body}}var Z1=/[\n"\\]/g;function Vt(t){return t.replace(Z1,function(l){return"\\"+l.charCodeAt(0).toString(16)+" "})}function uc(t,l,n,a,e,u,i,c){t.name="",i!=null&&typeof i!="function"&&typeof i!="symbol"&&typeof i!="boolean"?t.type=i:t.removeAttribute("type"),l!=null?i==="number"?(l===0&&t.value===""||t.value!=l)&&(t.value=""+jt(l)):t.value!==""+jt(l)&&(t.value=""+jt(l)):i!=="submit"&&i!=="reset"||t.removeAttribute("value"),l!=null?ic(t,i,jt(l)):n!=null?ic(t,i,jt(n)):a!=null&&t.removeAttribute("value"),e==null&&u!=null&&(t.defaultChecked=!!u),e!=null&&(t.checked=e&&typeof e!="function"&&typeof e!="symbol"),c!=null&&typeof c!="function"&&typeof c!="symbol"&&typeof c!="boolean"?t.name=""+jt(c):t.removeAttribute("name")}function pr(t,l,n,a,e,u,i,c){if(u!=null&&typeof u!="function"&&typeof u!="symbol"&&typeof u!="boolean"&&(t.type=u),l!=null||n!=null){if(!(u!=="submit"&&u!=="reset"||l!=null)){ec(t);return}n=n!=null?""+jt(n):"",l=l!=null?""+jt(l):n,c||l===t.value||(t.value=l),t.defaultValue=l}a=a??e,a=typeof a!="function"&&typeof a!="symbol"&&!!a,t.checked=c?t.checked:!!a,t.defaultChecked=!!a,i!=null&&typeof i!="function"&&typeof i!="symbol"&&typeof i!="boolean"&&(t.name=i),ec(t)}function ic(t,l,n){l==="number"&&ou(t.ownerDocument)===t||t.defaultValue===""+n||(t.defaultValue=""+n)}function kn(t,l,n,a){if(t=t.options,l){l={};for(var e=0;e<n.length;e++)l["$"+n[e]]=!0;for(n=0;n<t.length;n++)e=l.hasOwnProperty("$"+t[n].value),t[n].selected!==e&&(t[n].selected=e),e&&a&&(t[n].defaultSelected=!0)}else{for(n=""+jt(n),l=null,e=0;e<t.length;e++){if(t[e].value===n){t[e].selected=!0,a&&(t[e].defaultSelected=!0);return}l!==null||t[e].disabled||(l=t[e])}l!==null&&(l.selected=!0)}}function yr(t,l,n){if(l!=null&&(l=""+jt(l),l!==t.value&&(t.value=l),n==null)){t.defaultValue!==l&&(t.defaultValue=l);return}t.defaultValue=n!=null?""+jt(n):""}function vr(t,l,n,a){if(l==null){if(a!=null){if(n!=null)throw Error(g(92));if(Na(a)){if(1<a.length)throw Error(g(93));a=a[0]}n=a}n==null&&(n=""),l=n}n=jt(l),t.defaultValue=n,a=t.textContent,a===n&&a!==""&&a!==null&&(t.value=a),ec(t)}function la(t,l){if(l){var n=t.firstChild;if(n&&n===t.lastChild&&n.nodeType===3){n.nodeValue=l;return}}t.textContent=l}var V1=new Set("animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth boxFlex boxFlexGroup boxOrdinalGroup columnCount columns flex flexGrow flexPositive flexShrink flexNegative flexOrder gridArea gridRow gridRowEnd gridRowSpan gridRowStart gridColumn gridColumnEnd gridColumnSpan gridColumnStart fontWeight lineClamp lineHeight opacity order orphans scale tabSize widows zIndex zoom fillOpacity floodOpacity stopOpacity strokeDasharray strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth MozAnimationIterationCount MozBoxFlex MozBoxFlexGroup MozLineClamp msAnimationIterationCount msFlex msZoom msFlexGrow msFlexNegative msFlexOrder msFlexPositive msFlexShrink msGridColumn msGridColumnSpan msGridRow msGridRowSpan WebkitAnimationIterationCount WebkitBoxFlex WebKitBoxFlexGroup WebkitBoxOrdinalGroup WebkitColumnCount WebkitColumns WebkitFlex WebkitFlexGrow WebkitFlexPositive WebkitFlexShrink WebkitLineClamp".split(" "));function Uo(t,l,n){var a=l.indexOf("--")===0;n==null||typeof n=="boolean"||n===""?a?t.setProperty(l,""):l==="float"?t.cssFloat="":t[l]="":a?t.setProperty(l,n):typeof n!="number"||n===0||V1.has(l)?l==="float"?t.cssFloat=n:t[l]=(""+n).trim():t[l]=n+"px"}function gr(t,l,n){if(l!=null&&typeof l!="object")throw Error(g(62));if(t=t.style,n!=null){for(var a in n)!n.hasOwnProperty(a)||l!=null&&l.hasOwnProperty(a)||(a.indexOf("--")===0?t.setProperty(a,""):a==="float"?t.cssFloat="":t[a]="");for(var e in l)a=l[e],l.hasOwnProperty(e)&&n[e]!==a&&Uo(t,e,a)}else for(var u in l)l.hasOwnProperty(u)&&Uo(t,u,l[u])}function $c(t){if(t.indexOf("-")===-1)return!1;switch(t){case"annotation-xml":case"color-profile":case"font-face":case"font-face-src":case"font-face-uri":case"font-face-format":case"font-face-name":case"missing-glyph":return!1;default:return!0}}var K1=new Map([["acceptCharset","accept-charset"],["htmlFor","for"],["httpEquiv","http-equiv"],["crossOrigin","crossorigin"],["accentHeight","accent-height"],["alignmentBaseline","alignment-baseline"],["arabicForm","arabic-form"],["baselineShift","baseline-shift"],["capHeight","cap-height"],["clipPath","clip-path"],["clipRule","clip-rule"],["colorInterpolation","color-interpolation"],["colorInterpolationFilters","color-interpolation-filters"],["colorProfile","color-profile"],["colorRendering","color-rendering"],["dominantBaseline","dominant-baseline"],["enableBackground","enable-background"],["fillOpacity","fill-opacity"],["fillRule","fill-rule"],["floodColor","flood-color"],["floodOpacity","flood-opacity"],["fontFamily","font-family"],["fontSize","font-size"],["fontSizeAdjust","font-size-adjust"],["fontStretch","font-stretch"],["fontStyle","font-style"],["fontVariant","font-variant"],["fontWeight","font-weight"],["glyphName","glyph-name"],["glyphOrientationHorizontal","glyph-orientation-horizontal"],["glyphOrientationVertical","glyph-orientation-vertical"],["horizAdvX","horiz-adv-x"],["horizOriginX","horiz-origin-x"],["imageRendering","image-rendering"],["letterSpacing","letter-spacing"],["lightingColor","lighting-color"],["markerEnd","marker-end"],["markerMid","marker-mid"],["markerStart","marker-start"],["overlinePosition","overline-position"],["overlineThickness","overline-thickness"],["paintOrder","paint-order"],["panose-1","panose-1"],["pointerEvents","pointer-events"],["renderingIntent","rendering-intent"],["shapeRendering","shape-rendering"],["stopColor","stop-color"],["stopOpacity","stop-opacity"],["strikethroughPosition","strikethrough-position"],["strikethroughThickness","strikethrough-thickness"],["strokeDasharray","stroke-dasharray"],["strokeDashoffset","stroke-dashoffset"],["strokeLinecap","stroke-linecap"],["strokeLinejoin","stroke-linejoin"],["strokeMiterlimit","stroke-miterlimit"],["strokeOpacity","stroke-opacity"],["strokeWidth","stroke-width"],["textAnchor","text-anchor"],["textDecoration","text-decoration"],["textRendering","text-rendering"],["transformOrigin","transform-origin"],["underlinePosition","underline-position"],["underlineThickness","underline-thickness"],["unicodeBidi","unicode-bidi"],["unicodeRange","unicode-range"],["unitsPerEm","units-per-em"],["vAlphabetic","v-alphabetic"],["vHanging","v-hanging"],["vIdeographic","v-ideographic"],["vMathematical","v-mathematical"],["vectorEffect","vector-effect"],["vertAdvY","vert-adv-y"],["vertOriginX","vert-origin-x"],["vertOriginY","vert-origin-y"],["wordSpacing","word-spacing"],["writingMode","writing-mode"],["xmlnsXlink","xmlns:xlink"],["xHeight","x-height"]]),k1=/^[\u0000-\u001F ]*j[\r\n\t]*a[\r\n\t]*v[\r\n\t]*a[\r\n\t]*s[\r\n\t]*c[\r\n\t]*r[\r\n\t]*i[\r\n\t]*p[\r\n\t]*t[\r\n\t]*:/i;function Ve(t){return k1.test(""+t)?"javascript:throw new Error('React has blocked a javascript: URL as a security precaution.')":t}function vl(){}var cc=null;function Fc(t){return t=t.target||t.srcElement||window,t.correspondingUseElement&&(t=t.correspondingUseElement),t.nodeType===3?t.parentNode:t}var Yn=null,Jn=null;function qo(t){var l=sa(t);if(l&&(t=l.stateNode)){var n=t[Ot]||null;t:switch(t=l.stateNode,l.type){case"input":if(uc(t,n.value,n.defaultValue,n.defaultValue,n.checked,n.defaultChecked,n.type,n.name),l=n.name,n.type==="radio"&&l!=null){for(n=t;n.parentNode;)n=n.parentNode;for(n=n.querySelectorAll('input[name="'+Vt(""+l)+'"][type="radio"]'),l=0;l<n.length;l++){var a=n[l];if(a!==t&&a.form===t.form){var e=a[Ot]||null;if(!e)throw Error(g(90));uc(a,e.value,e.defaultValue,e.defaultValue,e.checked,e.defaultChecked,e.type,e.name)}}for(l=0;l<n.length;l++)a=n[l],a.form===t.form&&hr(a)}break t;case"textarea":yr(t,n.value,n.defaultValue);break t;case"select":l=n.value,l!=null&&kn(t,!!n.multiple,l,!1)}}}var xi=!1;function br(t,l,n){if(xi)return t(l,n);xi=!0;try{var a=t(l);return a}finally{if(xi=!1,(Yn!==null||Jn!==null)&&(Ku(),Yn&&(l=Yn,t=Jn,Jn=Yn=null,qo(l),t)))for(l=0;l<t.length;l++)qo(t[l])}}function Ja(t,l){var n=t.stateNode;if(n===null)return null;var a=n[Ot]||null;if(a===null)return null;n=a[l];t:switch(l){case"onClick":case"onClickCapture":case"onDoubleClick":case"onDoubleClickCapture":case"onMouseDown":case"onMouseDownCapture":case"onMouseMove":case"onMouseMoveCapture":case"onMouseUp":case"onMouseUpCapture":case"onMouseEnter":(a=!a.disabled)||(t=t.type,a=!(t==="button"||t==="input"||t==="select"||t==="textarea")),t=!a;break t;default:t=!1}if(t)return null;if(n&&typeof n!="function")throw Error(g(231,l,typeof n));return n}var El=!(typeof window>"u"||typeof window.document>"u"||typeof window.document.createElement>"u"),fc=!1;if(El)try{Mn={},Object.defineProperty(Mn,"passive",{get:function(){fc=!0}}),window.addEventListener("test",Mn,Mn),window.removeEventListener("test",Mn,Mn)}catch{fc=!1}var Mn,Ql=null,Ic=null,Ke=null;function Sr(){if(Ke)return Ke;var t,l=Ic,n=l.length,a,e="value"in Ql?Ql.value:Ql.textContent,u=e.length;for(t=0;t<n&&l[t]===e[t];t++);var i=n-t;for(a=1;a<=i&&l[n-a]===e[u-a];a++);return Ke=e.slice(t,1<a?1-a:void 0)}function ke(t){var l=t.keyCode;return"charCode"in t?(t=t.charCode,t===0&&l===13&&(t=13)):t=l,t===10&&(t=13),32<=t||t===13?t:0}function Re(){return!0}function Ho(){return!1}function Ct(t){function l(n,a,e,u,i){this._reactName=n,this._targetInst=e,this.type=a,this.nativeEvent=u,this.target=i,this.currentTarget=null;for(var c in t)t.hasOwnProperty(c)&&(n=t[c],this[c]=n?n(u):u[c]);return this.isDefaultPrevented=(u.defaultPrevented!=null?u.defaultPrevented:u.returnValue===!1)?Re:Ho,this.isPropagationStopped=Ho,this}return J(l.prototype,{preventDefault:function(){this.defaultPrevented=!0;var n=this.nativeEvent;n&&(n.preventDefault?n.preventDefault():typeof n.returnValue!="unknown"&&(n.returnValue=!1),this.isDefaultPrevented=Re)},stopPropagation:function(){var n=this.nativeEvent;n&&(n.stopPropagation?n.stopPropagation():typeof n.cancelBubble!="unknown"&&(n.cancelBubble=!0),this.isPropagationStopped=Re)},persist:function(){},isPersistent:Re}),l}var xn={eventPhase:0,bubbles:0,cancelable:0,timeStamp:function(t){return t.timeStamp||Date.now()},defaultPrevented:0,isTrusted:0},Hu=Ct(xn),de=J({},xn,{view:0,detail:0}),J1=Ct(de),Ei,Ti,Ta,Bu=J({},de,{screenX:0,screenY:0,clientX:0,clientY:0,pageX:0,pageY:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,getModifierState:Pc,button:0,buttons:0,relatedTarget:function(t){return t.relatedTarget===void 0?t.fromElement===t.srcElement?t.toElement:t.fromElement:t.relatedTarget},movementX:function(t){return"movementX"in t?t.movementX:(t!==Ta&&(Ta&&t.type==="mousemove"?(Ei=t.screenX-Ta.screenX,Ti=t.screenY-Ta.screenY):Ti=Ei=0,Ta=t),Ei)},movementY:function(t){return"movementY"in t?t.movementY:Ti}}),Bo=Ct(Bu),W1=J({},Bu,{dataTransfer:0}),$1=Ct(W1),F1=J({},de,{relatedTarget:0}),zi=Ct(F1),I1=J({},xn,{animationName:0,elapsedTime:0,pseudoElement:0}),P1=Ct(I1),tm=J({},xn,{clipboardData:function(t){return"clipboardData"in t?t.clipboardData:window.clipboardData}}),lm=Ct(tm),nm=J({},xn,{data:0}),Yo=Ct(nm),am={Esc:"Escape",Spacebar:" ",Left:"ArrowLeft",Up:"ArrowUp",Right:"ArrowRight",Down:"ArrowDown",Del:"Delete",Win:"OS",Menu:"ContextMenu",Apps:"ContextMenu",Scroll:"ScrollLock",MozPrintableKey:"Unidentified"},em={8:"Backspace",9:"Tab",12:"Clear",13:"Enter",16:"Shift",17:"Control",18:"Alt",19:"Pause",20:"CapsLock",27:"Escape",32:" ",33:"PageUp",34:"PageDown",35:"End",36:"Home",37:"ArrowLeft",38:"ArrowUp",39:"ArrowRight",40:"ArrowDown",45:"Insert",46:"Delete",112:"F1",113:"F2",114:"F3",115:"F4",116:"F5",117:"F6",118:"F7",119:"F8",120:"F9",121:"F10",122:"F11",123:"F12",144:"NumLock",145:"ScrollLock",224:"Meta"},um={Alt:"altKey",Control:"ctrlKey",Meta:"metaKey",Shift:"shiftKey"};function im(t){var l=this.nativeEvent;return l.getModifierState?l.getModifierState(t):(t=um[t])?!!l[t]:!1}function Pc(){return im}var cm=J({},de,{key:function(t){if(t.key){var l=am[t.key]||t.key;if(l!=="Unidentified")return l}return t.type==="keypress"?(t=ke(t),t===13?"Enter":String.fromCharCode(t)):t.type==="keydown"||t.type==="keyup"?em[t.keyCode]||"Unidentified":""},code:0,location:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,repeat:0,locale:0,getModifierState:Pc,charCode:function(t){return t.type==="keypress"?ke(t):0},keyCode:function(t){return t.type==="keydown"||t.type==="keyup"?t.keyCode:0},which:function(t){return t.type==="keypress"?ke(t):t.type==="keydown"||t.type==="keyup"?t.keyCode:0}}),fm=Ct(cm),om=J({},Bu,{pointerId:0,width:0,height:0,pressure:0,tangentialPressure:0,tiltX:0,tiltY:0,twist:0,pointerType:0,isPrimary:0}),Qo=Ct(om),rm=J({},de,{touches:0,targetTouches:0,changedTouches:0,altKey:0,metaKey:0,ctrlKey:0,shiftKey:0,getModifierState:Pc}),sm=Ct(rm),dm=J({},xn,{propertyName:0,elapsedTime:0,pseudoElement:0}),mm=Ct(dm),hm=J({},Bu,{deltaX:function(t){return"deltaX"in t?t.deltaX:"wheelDeltaX"in t?-t.wheelDeltaX:0},deltaY:function(t){return"deltaY"in t?t.deltaY:"wheelDeltaY"in t?-t.wheelDeltaY:"wheelDelta"in t?-t.wheelDelta:0},deltaZ:0,deltaMode:0}),pm=Ct(hm),ym=J({},xn,{newState:0,oldState:0}),vm=Ct(ym),gm=[9,13,27,32],tf=El&&"CompositionEvent"in window,qa=null;El&&"documentMode"in document&&(qa=document.documentMode);var bm=El&&"TextEvent"in window&&!qa,xr=El&&(!tf||qa&&8<qa&&11>=qa),Go=" ",wo=!1;function Er(t,l){switch(t){case"keyup":return gm.indexOf(l.keyCode)!==-1;case"keydown":return l.keyCode!==229;case"keypress":case"mousedown":case"focusout":return!0;default:return!1}}function Tr(t){return t=t.detail,typeof t=="object"&&"data"in t?t.data:null}var Qn=!1;function Sm(t,l){switch(t){case"compositionend":return Tr(l);case"keypress":return l.which!==32?null:(wo=!0,Go);case"textInput":return t=l.data,t===Go&&wo?null:t;default:return null}}function xm(t,l){if(Qn)return t==="compositionend"||!tf&&Er(t,l)?(t=Sr(),Ke=Ic=Ql=null,Qn=!1,t):null;switch(t){case"paste":return null;case"keypress":if(!(l.ctrlKey||l.altKey||l.metaKey)||l.ctrlKey&&l.altKey){if(l.char&&1<l.char.length)return l.char;if(l.which)return String.fromCharCode(l.which)}return null;case"compositionend":return xr&&l.locale!=="ko"?null:l.data;default:return null}}var Em={color:!0,date:!0,datetime:!0,"datetime-local":!0,email:!0,month:!0,number:!0,password:!0,range:!0,search:!0,tel:!0,text:!0,time:!0,url:!0,week:!0};function Xo(t){var l=t&&t.nodeName&&t.nodeName.toLowerCase();return l==="input"?!!Em[t.type]:l==="textarea"}function zr(t,l,n,a){Yn?Jn?Jn.push(a):Jn=[a]:Yn=a,l=Ou(l,"onChange"),0<l.length&&(n=new Hu("onChange","change",null,n,a),t.push({event:n,listeners:l}))}var Ha=null,Wa=null;function Tm(t){bd(t,0)}function Yu(t){var l=Ra(t);if(hr(l))return t}function jo(t,l){if(t==="change")return l}var Ar=!1;El&&(El?(Ue="oninput"in document,Ue||(Ai=document.createElement("div"),Ai.setAttribute("oninput","return;"),Ue=typeof Ai.oninput=="function"),De=Ue):De=!1,Ar=De&&(!document.documentMode||9<document.documentMode));var De,Ue,Ai;function Lo(){Ha&&(Ha.detachEvent("onpropertychange",_r),Wa=Ha=null)}function _r(t){if(t.propertyName==="value"&&Yu(Wa)){var l=[];zr(l,Wa,t,Fc(t)),br(Tm,l)}}function zm(t,l,n){t==="focusin"?(Lo(),Ha=l,Wa=n,Ha.attachEvent("onpropertychange",_r)):t==="focusout"&&Lo()}function Am(t){if(t==="selectionchange"||t==="keyup"||t==="keydown")return Yu(Wa)}function _m(t,l){if(t==="click")return Yu(l)}function Om(t,l){if(t==="input"||t==="change")return Yu(l)}function Cm(t,l){return t===l&&(t!==0||1/t===1/l)||t!==t&&l!==l}var Yt=typeof Object.is=="function"?Object.is:Cm;function $a(t,l){if(Yt(t,l))return!0;if(typeof t!="object"||t===null||typeof l!="object"||l===null)return!1;var n=Object.keys(t),a=Object.keys(l);if(n.length!==a.length)return!1;for(a=0;a<n.length;a++){var e=n[a];if(!nc.call(l,e)||!Yt(t[e],l[e]))return!1}return!0}function Zo(t){for(;t&&t.firstChild;)t=t.firstChild;return t}function Vo(t,l){var n=Zo(t);t=0;for(var a;n;){if(n.nodeType===3){if(a=t+n.textContent.length,t<=l&&a>=l)return{node:n,offset:l-t};t=a}t:{for(;n;){if(n.nextSibling){n=n.nextSibling;break t}n=n.parentNode}n=void 0}n=Zo(n)}}function Or(t,l){return t&&l?t===l?!0:t&&t.nodeType===3?!1:l&&l.nodeType===3?Or(t,l.parentNode):"contains"in t?t.contains(l):t.compareDocumentPosition?!!(t.compareDocumentPosition(l)&16):!1:!1}function Cr(t){t=t!=null&&t.ownerDocument!=null&&t.ownerDocument.defaultView!=null?t.ownerDocument.defaultView:window;for(var l=ou(t.document);l instanceof t.HTMLIFrameElement;){try{var n=typeof l.contentWindow.location.href=="string"}catch{n=!1}if(n)t=l.contentWindow;else break;l=ou(t.document)}return l}function lf(t){var l=t&&t.nodeName&&t.nodeName.toLowerCase();return l&&(l==="input"&&(t.type==="text"||t.type==="search"||t.type==="tel"||t.type==="url"||t.type==="password")||l==="textarea"||t.contentEditable==="true")}var Mm=El&&"documentMode"in document&&11>=document.documentMode,Gn=null,oc=null,Ba=null,rc=!1;function Ko(t,l,n){var a=n.window===n?n.document:n.nodeType===9?n:n.ownerDocument;rc||Gn==null||Gn!==ou(a)||(a=Gn,"selectionStart"in a&&lf(a)?a={start:a.selectionStart,end:a.selectionEnd}:(a=(a.ownerDocument&&a.ownerDocument.defaultView||window).getSelection(),a={anchorNode:a.anchorNode,anchorOffset:a.anchorOffset,focusNode:a.focusNode,focusOffset:a.focusOffset}),Ba&&$a(Ba,a)||(Ba=a,a=Ou(oc,"onSelect"),0<a.length&&(l=new Hu("onSelect","select",null,l,n),t.push({event:l,listeners:a}),l.target=Gn)))}function en(t,l){var n={};return n[t.toLowerCase()]=l.toLowerCase(),n["Webkit"+t]="webkit"+l,n["Moz"+t]="moz"+l,n}var wn={animationend:en("Animation","AnimationEnd"),animationiteration:en("Animation","AnimationIteration"),animationstart:en("Animation","AnimationStart"),transitionrun:en("Transition","TransitionRun"),transitionstart:en("Transition","TransitionStart"),transitioncancel:en("Transition","TransitionCancel"),transitionend:en("Transition","TransitionEnd")},_i={},Mr={};El&&(Mr=document.createElement("div").style,"AnimationEvent"in window||(delete wn.animationend.animation,delete wn.animationiteration.animation,delete wn.animationstart.animation),"TransitionEvent"in window||delete wn.transitionend.transition);function En(t){if(_i[t])return _i[t];if(!wn[t])return t;var l=wn[t],n;for(n in l)if(l.hasOwnProperty(n)&&n in Mr)return _i[t]=l[n];return t}var Nr=En("animationend"),Rr=En("animationiteration"),Dr=En("animationstart"),Nm=En("transitionrun"),Rm=En("transitionstart"),Dm=En("transitioncancel"),Ur=En("transitionend"),qr=new Map,sc="abort auxClick beforeToggle cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll toggle touchMove waiting wheel".split(" ");sc.push("scrollEnd");function tl(t,l){qr.set(t,l),Sn(l,[t])}var ru=typeof reportError=="function"?reportError:function(t){if(typeof window=="object"&&typeof window.ErrorEvent=="function"){var l=new window.ErrorEvent("error",{bubbles:!0,cancelable:!0,message:typeof t=="object"&&t!==null&&typeof t.message=="string"?String(t.message):String(t),error:t});if(!window.dispatchEvent(l))return}else if(typeof process=="object"&&typeof process.emit=="function"){process.emit("uncaughtException",t);return}console.error(t)},Xt=[],Xn=0,nf=0;function Qu(){for(var t=Xn,l=nf=Xn=0;l<t;){var n=Xt[l];Xt[l++]=null;var a=Xt[l];Xt[l++]=null;var e=Xt[l];Xt[l++]=null;var u=Xt[l];if(Xt[l++]=null,a!==null&&e!==null){var i=a.pending;i===null?e.next=e:(e.next=i.next,i.next=e),a.pending=e}u!==0&&Hr(n,e,u)}}function Gu(t,l,n,a){Xt[Xn++]=t,Xt[Xn++]=l,Xt[Xn++]=n,Xt[Xn++]=a,nf|=a,t.lanes|=a,t=t.alternate,t!==null&&(t.lanes|=a)}function af(t,l,n,a){return Gu(t,l,n,a),su(t)}function Tn(t,l){return Gu(t,null,null,l),su(t)}function Hr(t,l,n){t.lanes|=n;var a=t.alternate;a!==null&&(a.lanes|=n);for(var e=!1,u=t.return;u!==null;)u.childLanes|=n,a=u.alternate,a!==null&&(a.childLanes|=n),u.tag===22&&(t=u.stateNode,t===null||t._visibility&1||(e=!0)),t=u,u=u.return;return t.tag===3?(u=t.stateNode,e&&l!==null&&(e=31-Ht(n),t=u.hiddenUpdates,a=t[e],a===null?t[e]=[l]:a.push(l),l.lane=n|536870912),u):null}function su(t){if(50<Va)throw Va=0,Dc=null,Error(g(185));for(var l=t.return;l!==null;)t=l,l=t.return;return t.tag===3?t.stateNode:null}var jn={};function Um(t,l,n,a){this.tag=t,this.key=n,this.sibling=this.child=this.return=this.stateNode=this.type=this.elementType=null,this.index=0,this.refCleanup=this.ref=null,this.pendingProps=l,this.dependencies=this.memoizedState=this.updateQueue=this.memoizedProps=null,this.mode=a,this.subtreeFlags=this.flags=0,this.deletions=null,this.childLanes=this.lanes=0,this.alternate=null}function Rt(t,l,n,a){return new Um(t,l,n,a)}function ef(t){return t=t.prototype,!(!t||!t.isReactComponent)}function bl(t,l){var n=t.alternate;return n===null?(n=Rt(t.tag,l,t.key,t.mode),n.elementType=t.elementType,n.type=t.type,n.stateNode=t.stateNode,n.alternate=t,t.alternate=n):(n.pendingProps=l,n.type=t.type,n.flags=0,n.subtreeFlags=0,n.deletions=null),n.flags=t.flags&65011712,n.childLanes=t.childLanes,n.lanes=t.lanes,n.child=t.child,n.memoizedProps=t.memoizedProps,n.memoizedState=t.memoizedState,n.updateQueue=t.updateQueue,l=t.dependencies,n.dependencies=l===null?null:{lanes:l.lanes,firstContext:l.firstContext},n.sibling=t.sibling,n.index=t.index,n.ref=t.ref,n.refCleanup=t.refCleanup,n}function Br(t,l){t.flags&=65011714;var n=t.alternate;return n===null?(t.childLanes=0,t.lanes=l,t.child=null,t.subtreeFlags=0,t.memoizedProps=null,t.memoizedState=null,t.updateQueue=null,t.dependencies=null,t.stateNode=null):(t.childLanes=n.childLanes,t.lanes=n.lanes,t.child=n.child,t.subtreeFlags=0,t.deletions=null,t.memoizedProps=n.memoizedProps,t.memoizedState=n.memoizedState,t.updateQueue=n.updateQueue,t.type=n.type,l=n.dependencies,t.dependencies=l===null?null:{lanes:l.lanes,firstContext:l.firstContext}),t}function Je(t,l,n,a,e,u){var i=0;if(a=t,typeof t=="function")ef(t)&&(i=1);else if(typeof t=="string")i=Bh(t,n,ul.current)?26:t==="html"||t==="head"||t==="body"?27:5;else t:switch(t){case Ii:return t=Rt(31,n,l,e),t.elementType=Ii,t.lanes=u,t;case qn:return sn(n.children,e,u,l);case lr:i=8,e|=24;break;case Wi:return t=Rt(12,n,l,e|2),t.elementType=Wi,t.lanes=u,t;case $i:return t=Rt(13,n,l,e),t.elementType=$i,t.lanes=u,t;case Fi:return t=Rt(19,n,l,e),t.elementType=Fi,t.lanes=u,t;default:if(typeof t=="object"&&t!==null)switch(t.$$typeof){case yl:i=10;break t;case nr:i=9;break t;case Zc:i=11;break t;case Vc:i=14;break t;case Rl:i=16,a=null;break t}i=29,n=Error(g(130,t===null?"null":typeof t,"")),a=null}return l=Rt(i,n,l,e),l.elementType=t,l.type=a,l.lanes=u,l}function sn(t,l,n,a){return t=Rt(7,t,a,l),t.lanes=n,t}function Oi(t,l,n){return t=Rt(6,t,null,l),t.lanes=n,t}function Yr(t){var l=Rt(18,null,null,0);return l.stateNode=t,l}function Ci(t,l,n){return l=Rt(4,t.children!==null?t.children:[],t.key,l),l.lanes=n,l.stateNode={containerInfo:t.containerInfo,pendingChildren:null,implementation:t.implementation},l}var ko=new WeakMap;function Kt(t,l){if(typeof t=="object"&&t!==null){var n=ko.get(t);return n!==void 0?n:(l={value:t,source:l,stack:Co(l)},ko.set(t,l),l)}return{value:t,source:l,stack:Co(l)}}var Ln=[],Zn=0,du=null,Fa=0,Lt=[],Zt=0,Fl=null,nl=1,al="";function hl(t,l){Ln[Zn++]=Fa,Ln[Zn++]=du,du=t,Fa=l}function Qr(t,l,n){Lt[Zt++]=nl,Lt[Zt++]=al,Lt[Zt++]=Fl,Fl=t;var a=nl;t=al;var e=32-Ht(a)-1;a&=~(1<<e),n+=1;var u=32-Ht(l)+e;if(30<u){var i=e-e%5;u=(a&(1<<i)-1).toString(32),a>>=i,e-=i,nl=1<<32-Ht(l)+e|n<<e|a,al=u+t}else nl=1<<u|n<<e|a,al=t}function uf(t){t.return!==null&&(hl(t,1),Qr(t,1,0))}function cf(t){for(;t===du;)du=Ln[--Zn],Ln[Zn]=null,Fa=Ln[--Zn],Ln[Zn]=null;for(;t===Fl;)Fl=Lt[--Zt],Lt[Zt]=null,al=Lt[--Zt],Lt[Zt]=null,nl=Lt[--Zt],Lt[Zt]=null}function Gr(t,l){Lt[Zt++]=nl,Lt[Zt++]=al,Lt[Zt++]=Fl,nl=l.id,al=l.overflow,Fl=t}var ht=null,k=null,H=!1,Ll=null,kt=!1,dc=Error(g(519));function Il(t){var l=Error(g(418,1<arguments.length&&arguments[1]!==void 0&&arguments[1]?"text":"HTML",""));throw Ia(Kt(l,t)),dc}function Jo(t){var l=t.stateNode,n=t.type,a=t.memoizedProps;switch(l[mt]=t,l[Ot]=a,n){case"dialog":D("cancel",l),D("close",l);break;case"iframe":case"object":case"embed":D("load",l);break;case"video":case"audio":for(n=0;n<ne.length;n++)D(ne[n],l);break;case"source":D("error",l);break;case"img":case"image":case"link":D("error",l),D("load",l);break;case"details":D("toggle",l);break;case"input":D("invalid",l),pr(l,a.value,a.defaultValue,a.checked,a.defaultChecked,a.type,a.name,!0);break;case"select":D("invalid",l);break;case"textarea":D("invalid",l),vr(l,a.value,a.defaultValue,a.children)}n=a.children,typeof n!="string"&&typeof n!="number"&&typeof n!="bigint"||l.textContent===""+n||a.suppressHydrationWarning===!0||xd(l.textContent,n)?(a.popover!=null&&(D("beforetoggle",l),D("toggle",l)),a.onScroll!=null&&D("scroll",l),a.onScrollEnd!=null&&D("scrollend",l),a.onClick!=null&&(l.onclick=vl),l=!0):l=!1,l||Il(t,!0)}function Wo(t){for(ht=t.return;ht;)switch(ht.tag){case 5:case 31:case 13:kt=!1;return;case 27:case 3:kt=!0;return;default:ht=ht.return}}function Nn(t){if(t!==ht)return!1;if(!H)return Wo(t),H=!0,!1;var l=t.tag,n;if((n=l!==3&&l!==27)&&((n=l===5)&&(n=t.type,n=!(n!=="form"&&n!=="button")||Yc(t.type,t.memoizedProps)),n=!n),n&&k&&Il(t),Wo(t),l===13){if(t=t.memoizedState,t=t!==null?t.dehydrated:null,!t)throw Error(g(317));k=Y0(t)}else if(l===31){if(t=t.memoizedState,t=t!==null?t.dehydrated:null,!t)throw Error(g(317));k=Y0(t)}else l===27?(l=k,nn(t.type)?(t=Xc,Xc=null,k=t):k=l):k=ht?Wt(t.stateNode.nextSibling):null;return!0}function pn(){k=ht=null,H=!1}function Mi(){var t=Ll;return t!==null&&(At===null?At=t:At.push.apply(At,t),Ll=null),t}function Ia(t){Ll===null?Ll=[t]:Ll.push(t)}var mc=il(null),zn=null,gl=null;function Ul(t,l,n){Z(mc,l._currentValue),l._currentValue=n}function Sl(t){t._currentValue=mc.current,rt(mc)}function hc(t,l,n){for(;t!==null;){var a=t.alternate;if((t.childLanes&l)!==l?(t.childLanes|=l,a!==null&&(a.childLanes|=l)):a!==null&&(a.childLanes&l)!==l&&(a.childLanes|=l),t===n)break;t=t.return}}function pc(t,l,n,a){var e=t.child;for(e!==null&&(e.return=t);e!==null;){var u=e.dependencies;if(u!==null){var i=e.child;u=u.firstContext;t:for(;u!==null;){var c=u;u=e;for(var f=0;f<l.length;f++)if(c.context===l[f]){u.lanes|=n,c=u.alternate,c!==null&&(c.lanes|=n),hc(u.return,n,t),a||(i=null);break t}u=c.next}}else if(e.tag===18){if(i=e.return,i===null)throw Error(g(341));i.lanes|=n,u=i.alternate,u!==null&&(u.lanes|=n),hc(i,n,t),i=null}else i=e.child;if(i!==null)i.return=e;else for(i=e;i!==null;){if(i===t){i=null;break}if(e=i.sibling,e!==null){e.return=i.return,i=e;break}i=i.return}e=i}}function da(t,l,n,a){t=null;for(var e=l,u=!1;e!==null;){if(!u){if(e.flags&524288)u=!0;else if(e.flags&262144)break}if(e.tag===10){var i=e.alternate;if(i===null)throw Error(g(387));if(i=i.memoizedProps,i!==null){var c=e.type;Yt(e.pendingProps.value,i.value)||(t!==null?t.push(c):t=[c])}}else if(e===uu.current){if(i=e.alternate,i===null)throw Error(g(387));i.memoizedState.memoizedState!==e.memoizedState.memoizedState&&(t!==null?t.push(ee):t=[ee])}e=e.return}t!==null&&pc(l,t,n,a),l.flags|=262144}function mu(t){for(t=t.firstContext;t!==null;){if(!Yt(t.context._currentValue,t.memoizedValue))return!0;t=t.next}return!1}function yn(t){zn=t,gl=null,t=t.dependencies,t!==null&&(t.firstContext=null)}function pt(t){return wr(zn,t)}function qe(t,l){return zn===null&&yn(t),wr(t,l)}function wr(t,l){var n=l._currentValue;if(l={context:l,memoizedValue:n,next:null},gl===null){if(t===null)throw Error(g(308));gl=l,t.dependencies={lanes:0,firstContext:l},t.flags|=524288}else gl=gl.next=l;return n}var qm=typeof AbortController<"u"?AbortController:function(){var t=[],l=this.signal={aborted:!1,addEventListener:function(n,a){t.push(a)}};this.abort=function(){l.aborted=!0,t.forEach(function(n){return n()})}},Hm=ct.unstable_scheduleCallback,Bm=ct.unstable_NormalPriority,et={$$typeof:yl,Consumer:null,Provider:null,_currentValue:null,_currentValue2:null,_threadCount:0};function ff(){return{controller:new qm,data:new Map,refCount:0}}function me(t){t.refCount--,t.refCount===0&&Hm(Bm,function(){t.controller.abort()})}var Ya=null,yc=0,na=0,Wn=null;function Ym(t,l){if(Ya===null){var n=Ya=[];yc=0,na=Uf(),Wn={status:"pending",value:void 0,then:function(a){n.push(a)}}}return yc++,l.then($o,$o),l}function $o(){if(--yc===0&&Ya!==null){Wn!==null&&(Wn.status="fulfilled");var t=Ya;Ya=null,na=0,Wn=null;for(var l=0;l<t.length;l++)(0,t[l])()}}function Qm(t,l){var n=[],a={status:"pending",value:null,reason:null,then:function(e){n.push(e)}};return t.then(function(){a.status="fulfilled",a.value=l;for(var e=0;e<n.length;e++)(0,n[e])(l)},function(e){for(a.status="rejected",a.reason=e,e=0;e<n.length;e++)(0,n[e])(void 0)}),a}var Fo=O.S;O.S=function(t,l){td=Ut(),typeof l=="object"&&l!==null&&typeof l.then=="function"&&Ym(t,l),Fo!==null&&Fo(t,l)};var dn=il(null);function of(){var t=dn.current;return t!==null?t:j.pooledCache}function We(t,l){l===null?Z(dn,dn.current):Z(dn,l.pool)}function Xr(){var t=of();return t===null?null:{parent:et._currentValue,pool:t}}var ma=Error(g(460)),rf=Error(g(474)),wu=Error(g(542)),hu={then:function(){}};function Io(t){return t=t.status,t==="fulfilled"||t==="rejected"}function jr(t,l,n){switch(n=t[n],n===void 0?t.push(l):n!==l&&(l.then(vl,vl),l=n),l.status){case"fulfilled":return l.value;case"rejected":throw t=l.reason,t0(t),t;default:if(typeof l.status=="string")l.then(vl,vl);else{if(t=j,t!==null&&100<t.shellSuspendCounter)throw Error(g(482));t=l,t.status="pending",t.then(function(a){if(l.status==="pending"){var e=l;e.status="fulfilled",e.value=a}},function(a){if(l.status==="pending"){var e=l;e.status="rejected",e.reason=a}})}switch(l.status){case"fulfilled":return l.value;case"rejected":throw t=l.reason,t0(t),t}throw mn=l,ma}}function fn(t){try{var l=t._init;return l(t._payload)}catch(n){throw n!==null&&typeof n=="object"&&typeof n.then=="function"?(mn=n,ma):n}}var mn=null;function Po(){if(mn===null)throw Error(g(459));var t=mn;return mn=null,t}function t0(t){if(t===ma||t===wu)throw Error(g(483))}var $n=null,Pa=0;function He(t){var l=Pa;return Pa+=1,$n===null&&($n=[]),jr($n,t,l)}function za(t,l){l=l.props.ref,t.ref=l!==void 0?l:null}function Be(t,l){throw l.$$typeof===z1?Error(g(525)):(t=Object.prototype.toString.call(l),Error(g(31,t==="[object Object]"?"object with keys {"+Object.keys(l).join(", ")+"}":t)))}function Lr(t){function l(d,o){if(t){var h=d.deletions;h===null?(d.deletions=[o],d.flags|=16):h.push(o)}}function n(d,o){if(!t)return null;for(;o!==null;)l(d,o),o=o.sibling;return null}function a(d){for(var o=new Map;d!==null;)d.key!==null?o.set(d.key,d):o.set(d.index,d),d=d.sibling;return o}function e(d,o){return d=bl(d,o),d.index=0,d.sibling=null,d}function u(d,o,h){return d.index=h,t?(h=d.alternate,h!==null?(h=h.index,h<o?(d.flags|=67108866,o):h):(d.flags|=67108866,o)):(d.flags|=1048576,o)}function i(d){return t&&d.alternate===null&&(d.flags|=67108866),d}function c(d,o,h,v){return o===null||o.tag!==6?(o=Oi(h,d.mode,v),o.return=d,o):(o=e(o,h),o.return=d,o)}function f(d,o,h,v){var E=h.type;return E===qn?y(d,o,h.props.children,v,h.key):o!==null&&(o.elementType===E||typeof E=="object"&&E!==null&&E.$$typeof===Rl&&fn(E)===o.type)?(o=e(o,h.props),za(o,h),o.return=d,o):(o=Je(h.type,h.key,h.props,null,d.mode,v),za(o,h),o.return=d,o)}function m(d,o,h,v){return o===null||o.tag!==4||o.stateNode.containerInfo!==h.containerInfo||o.stateNode.implementation!==h.implementation?(o=Ci(h,d.mode,v),o.return=d,o):(o=e(o,h.children||[]),o.return=d,o)}function y(d,o,h,v,E){return o===null||o.tag!==7?(o=sn(h,d.mode,v,E),o.return=d,o):(o=e(o,h),o.return=d,o)}function p(d,o,h){if(typeof o=="string"&&o!==""||typeof o=="number"||typeof o=="bigint")return o=Oi(""+o,d.mode,h),o.return=d,o;if(typeof o=="object"&&o!==null){switch(o.$$typeof){case _e:return h=Je(o.type,o.key,o.props,null,d.mode,h),za(h,o),h.return=d,h;case Ma:return o=Ci(o,d.mode,h),o.return=d,o;case Rl:return o=fn(o),p(d,o,h)}if(Na(o)||Ea(o))return o=sn(o,d.mode,h,null),o.return=d,o;if(typeof o.then=="function")return p(d,He(o),h);if(o.$$typeof===yl)return p(d,qe(d,o),h);Be(d,o)}return null}function s(d,o,h,v){var E=o!==null?o.key:null;if(typeof h=="string"&&h!==""||typeof h=="number"||typeof h=="bigint")return E!==null?null:c(d,o,""+h,v);if(typeof h=="object"&&h!==null){switch(h.$$typeof){case _e:return h.key===E?f(d,o,h,v):null;case Ma:return h.key===E?m(d,o,h,v):null;case Rl:return h=fn(h),s(d,o,h,v)}if(Na(h)||Ea(h))return E!==null?null:y(d,o,h,v,null);if(typeof h.then=="function")return s(d,o,He(h),v);if(h.$$typeof===yl)return s(d,o,qe(d,h),v);Be(d,h)}return null}function r(d,o,h,v,E){if(typeof v=="string"&&v!==""||typeof v=="number"||typeof v=="bigint")return d=d.get(h)||null,c(o,d,""+v,E);if(typeof v=="object"&&v!==null){switch(v.$$typeof){case _e:return d=d.get(v.key===null?h:v.key)||null,f(o,d,v,E);case Ma:return d=d.get(v.key===null?h:v.key)||null,m(o,d,v,E);case Rl:return v=fn(v),r(d,o,h,v,E)}if(Na(v)||Ea(v))return d=d.get(h)||null,y(o,d,v,E,null);if(typeof v.then=="function")return r(d,o,h,He(v),E);if(v.$$typeof===yl)return r(d,o,h,qe(o,v),E);Be(o,v)}return null}function b(d,o,h,v){for(var E=null,z=null,x=o,T=o=0,_=null;x!==null&&T<h.length;T++){x.index>T?(_=x,x=null):_=x.sibling;var R=s(d,x,h[T],v);if(R===null){x===null&&(x=_);break}t&&x&&R.alternate===null&&l(d,x),o=u(R,o,T),z===null?E=R:z.sibling=R,z=R,x=_}if(T===h.length)return n(d,x),H&&hl(d,T),E;if(x===null){for(;T<h.length;T++)x=p(d,h[T],v),x!==null&&(o=u(x,o,T),z===null?E=x:z.sibling=x,z=x);return H&&hl(d,T),E}for(x=a(x);T<h.length;T++)_=r(x,d,T,h[T],v),_!==null&&(t&&_.alternate!==null&&x.delete(_.key===null?T:_.key),o=u(_,o,T),z===null?E=_:z.sibling=_,z=_);return t&&x.forEach(function(F){return l(d,F)}),H&&hl(d,T),E}function S(d,o,h,v){if(h==null)throw Error(g(151));for(var E=null,z=null,x=o,T=o=0,_=null,R=h.next();x!==null&&!R.done;T++,R=h.next()){x.index>T?(_=x,x=null):_=x.sibling;var F=s(d,x,R.value,v);if(F===null){x===null&&(x=_);break}t&&x&&F.alternate===null&&l(d,x),o=u(F,o,T),z===null?E=F:z.sibling=F,z=F,x=_}if(R.done)return n(d,x),H&&hl(d,T),E;if(x===null){for(;!R.done;T++,R=h.next())R=p(d,R.value,v),R!==null&&(o=u(R,o,T),z===null?E=R:z.sibling=R,z=R);return H&&hl(d,T),E}for(x=a(x);!R.done;T++,R=h.next())R=r(x,d,T,R.value,v),R!==null&&(t&&R.alternate!==null&&x.delete(R.key===null?T:R.key),o=u(R,o,T),z===null?E=R:z.sibling=R,z=R);return t&&x.forEach(function(Cl){return l(d,Cl)}),H&&hl(d,T),E}function A(d,o,h,v){if(typeof h=="object"&&h!==null&&h.type===qn&&h.key===null&&(h=h.props.children),typeof h=="object"&&h!==null){switch(h.$$typeof){case _e:t:{for(var E=h.key;o!==null;){if(o.key===E){if(E=h.type,E===qn){if(o.tag===7){n(d,o.sibling),v=e(o,h.props.children),v.return=d,d=v;break t}}else if(o.elementType===E||typeof E=="object"&&E!==null&&E.$$typeof===Rl&&fn(E)===o.type){n(d,o.sibling),v=e(o,h.props),za(v,h),v.return=d,d=v;break t}n(d,o);break}else l(d,o);o=o.sibling}h.type===qn?(v=sn(h.props.children,d.mode,v,h.key),v.return=d,d=v):(v=Je(h.type,h.key,h.props,null,d.mode,v),za(v,h),v.return=d,d=v)}return i(d);case Ma:t:{for(E=h.key;o!==null;){if(o.key===E)if(o.tag===4&&o.stateNode.containerInfo===h.containerInfo&&o.stateNode.implementation===h.implementation){n(d,o.sibling),v=e(o,h.children||[]),v.return=d,d=v;break t}else{n(d,o);break}else l(d,o);o=o.sibling}v=Ci(h,d.mode,v),v.return=d,d=v}return i(d);case Rl:return h=fn(h),A(d,o,h,v)}if(Na(h))return b(d,o,h,v);if(Ea(h)){if(E=Ea(h),typeof E!="function")throw Error(g(150));return h=E.call(h),S(d,o,h,v)}if(typeof h.then=="function")return A(d,o,He(h),v);if(h.$$typeof===yl)return A(d,o,qe(d,h),v);Be(d,h)}return typeof h=="string"&&h!==""||typeof h=="number"||typeof h=="bigint"?(h=""+h,o!==null&&o.tag===6?(n(d,o.sibling),v=e(o,h),v.return=d,d=v):(n(d,o),v=Oi(h,d.mode,v),v.return=d,d=v),i(d)):n(d,o)}return function(d,o,h,v){try{Pa=0;var E=A(d,o,h,v);return $n=null,E}catch(x){if(x===ma||x===wu)throw x;var z=Rt(29,x,null,d.mode);return z.lanes=v,z.return=d,z}finally{}}}var vn=Lr(!0),Zr=Lr(!1),Dl=!1;function sf(t){t.updateQueue={baseState:t.memoizedState,firstBaseUpdate:null,lastBaseUpdate:null,shared:{pending:null,lanes:0,hiddenCallbacks:null},callbacks:null}}function vc(t,l){t=t.updateQueue,l.updateQueue===t&&(l.updateQueue={baseState:t.baseState,firstBaseUpdate:t.firstBaseUpdate,lastBaseUpdate:t.lastBaseUpdate,shared:t.shared,callbacks:null})}function Zl(t){return{lane:t,tag:0,payload:null,callback:null,next:null}}function Vl(t,l,n){var a=t.updateQueue;if(a===null)return null;if(a=a.shared,B&2){var e=a.pending;return e===null?l.next=l:(l.next=e.next,e.next=l),a.pending=l,l=su(t),Hr(t,null,n),l}return Gu(t,a,l,n),su(t)}function Qa(t,l,n){if(l=l.updateQueue,l!==null&&(l=l.shared,(n&4194048)!==0)){var a=l.lanes;a&=t.pendingLanes,n|=a,l.lanes=n,fr(t,n)}}function Ni(t,l){var n=t.updateQueue,a=t.alternate;if(a!==null&&(a=a.updateQueue,n===a)){var e=null,u=null;if(n=n.firstBaseUpdate,n!==null){do{var i={lane:n.lane,tag:n.tag,payload:n.payload,callback:null,next:null};u===null?e=u=i:u=u.next=i,n=n.next}while(n!==null);u===null?e=u=l:u=u.next=l}else e=u=l;n={baseState:a.baseState,firstBaseUpdate:e,lastBaseUpdate:u,shared:a.shared,callbacks:a.callbacks},t.updateQueue=n;return}t=n.lastBaseUpdate,t===null?n.firstBaseUpdate=l:t.next=l,n.lastBaseUpdate=l}var gc=!1;function Ga(){if(gc){var t=Wn;if(t!==null)throw t}}function wa(t,l,n,a){gc=!1;var e=t.updateQueue;Dl=!1;var u=e.firstBaseUpdate,i=e.lastBaseUpdate,c=e.shared.pending;if(c!==null){e.shared.pending=null;var f=c,m=f.next;f.next=null,i===null?u=m:i.next=m,i=f;var y=t.alternate;y!==null&&(y=y.updateQueue,c=y.lastBaseUpdate,c!==i&&(c===null?y.firstBaseUpdate=m:c.next=m,y.lastBaseUpdate=f))}if(u!==null){var p=e.baseState;i=0,y=m=f=null,c=u;do{var s=c.lane&-536870913,r=s!==c.lane;if(r?(q&s)===s:(a&s)===s){s!==0&&s===na&&(gc=!0),y!==null&&(y=y.next={lane:0,tag:c.tag,payload:c.payload,callback:null,next:null});t:{var b=t,S=c;s=l;var A=n;switch(S.tag){case 1:if(b=S.payload,typeof b=="function"){p=b.call(A,p,s);break t}p=b;break t;case 3:b.flags=b.flags&-65537|128;case 0:if(b=S.payload,s=typeof b=="function"?b.call(A,p,s):b,s==null)break t;p=J({},p,s);break t;case 2:Dl=!0}}s=c.callback,s!==null&&(t.flags|=64,r&&(t.flags|=8192),r=e.callbacks,r===null?e.callbacks=[s]:r.push(s))}else r={lane:s,tag:c.tag,payload:c.payload,callback:c.callback,next:null},y===null?(m=y=r,f=p):y=y.next=r,i|=s;if(c=c.next,c===null){if(c=e.shared.pending,c===null)break;r=c,c=r.next,r.next=null,e.lastBaseUpdate=r,e.shared.pending=null}}while(!0);y===null&&(f=p),e.baseState=f,e.firstBaseUpdate=m,e.lastBaseUpdate=y,u===null&&(e.shared.lanes=0),tn|=i,t.lanes=i,t.memoizedState=p}}function Vr(t,l){if(typeof t!="function")throw Error(g(191,t));t.call(l)}function Kr(t,l){var n=t.callbacks;if(n!==null)for(t.callbacks=null,t=0;t<n.length;t++)Vr(n[t],l)}var aa=il(null),pu=il(0);function l0(t,l){t=_l,Z(pu,t),Z(aa,l),_l=t|l.baseLanes}function bc(){Z(pu,_l),Z(aa,aa.current)}function df(){_l=pu.current,rt(aa),rt(pu)}var Qt=il(null),Jt=null;function ql(t){var l=t.alternate;Z(tt,tt.current&1),Z(Qt,t),Jt===null&&(l===null||aa.current!==null||l.memoizedState!==null)&&(Jt=t)}function Sc(t){Z(tt,tt.current),Z(Qt,t),Jt===null&&(Jt=t)}function kr(t){t.tag===22?(Z(tt,tt.current),Z(Qt,t),Jt===null&&(Jt=t)):Hl(t)}function Hl(){Z(tt,tt.current),Z(Qt,Qt.current)}function Nt(t){rt(Qt),Jt===t&&(Jt=null),rt(tt)}var tt=il(0);function yu(t){for(var l=t;l!==null;){if(l.tag===13){var n=l.memoizedState;if(n!==null&&(n=n.dehydrated,n===null||Gc(n)||wc(n)))return l}else if(l.tag===19&&(l.memoizedProps.revealOrder==="forwards"||l.memoizedProps.revealOrder==="backwards"||l.memoizedProps.revealOrder==="unstable_legacy-backwards"||l.memoizedProps.revealOrder==="together")){if(l.flags&128)return l}else if(l.child!==null){l.child.return=l,l=l.child;continue}if(l===t)break;for(;l.sibling===null;){if(l.return===null||l.return===t)return null;l=l.return}l.sibling.return=l.return,l=l.sibling}return null}var Tl=0,N=null,X=null,nt=null,vu=!1,Fn=!1,gn=!1,gu=0,te=0,In=null,Gm=0;function I(){throw Error(g(321))}function mf(t,l){if(l===null)return!1;for(var n=0;n<l.length&&n<t.length;n++)if(!Yt(t[n],l[n]))return!1;return!0}function hf(t,l,n,a,e,u){return Tl=u,N=l,l.memoizedState=null,l.updateQueue=null,l.lanes=0,O.H=t===null||t.memoizedState===null?zs:Af,gn=!1,u=n(a,e),gn=!1,Fn&&(u=Wr(l,n,a,e)),Jr(t),u}function Jr(t){O.H=le;var l=X!==null&&X.next!==null;if(Tl=0,nt=X=N=null,vu=!1,te=0,In=null,l)throw Error(g(300));t===null||ut||(t=t.dependencies,t!==null&&mu(t)&&(ut=!0))}function Wr(t,l,n,a){N=t;var e=0;do{if(Fn&&(In=null),te=0,Fn=!1,25<=e)throw Error(g(301));if(e+=1,nt=X=null,t.updateQueue!=null){var u=t.updateQueue;u.lastEffect=null,u.events=null,u.stores=null,u.memoCache!=null&&(u.memoCache.index=0)}O.H=As,u=l(n,a)}while(Fn);return u}function wm(){var t=O.H,l=t.useState()[0];return l=typeof l.then=="function"?he(l):l,t=t.useState()[0],(X!==null?X.memoizedState:null)!==t&&(N.flags|=1024),l}function pf(){var t=gu!==0;return gu=0,t}function yf(t,l,n){l.updateQueue=t.updateQueue,l.flags&=-2053,t.lanes&=~n}function vf(t){if(vu){for(t=t.memoizedState;t!==null;){var l=t.queue;l!==null&&(l.pending=null),t=t.next}vu=!1}Tl=0,nt=X=N=null,Fn=!1,te=gu=0,In=null}function St(){var t={memoizedState:null,baseState:null,baseQueue:null,queue:null,next:null};return nt===null?N.memoizedState=nt=t:nt=nt.next=t,nt}function lt(){if(X===null){var t=N.alternate;t=t!==null?t.memoizedState:null}else t=X.next;var l=nt===null?N.memoizedState:nt.next;if(l!==null)nt=l,X=t;else{if(t===null)throw N.alternate===null?Error(g(467)):Error(g(310));X=t,t={memoizedState:X.memoizedState,baseState:X.baseState,baseQueue:X.baseQueue,queue:X.queue,next:null},nt===null?N.memoizedState=nt=t:nt=nt.next=t}return nt}function Xu(){return{lastEffect:null,events:null,stores:null,memoCache:null}}function he(t){var l=te;return te+=1,In===null&&(In=[]),t=jr(In,t,l),l=N,(nt===null?l.memoizedState:nt.next)===null&&(l=l.alternate,O.H=l===null||l.memoizedState===null?zs:Af),t}function ju(t){if(t!==null&&typeof t=="object"){if(typeof t.then=="function")return he(t);if(t.$$typeof===yl)return pt(t)}throw Error(g(438,String(t)))}function gf(t){var l=null,n=N.updateQueue;if(n!==null&&(l=n.memoCache),l==null){var a=N.alternate;a!==null&&(a=a.updateQueue,a!==null&&(a=a.memoCache,a!=null&&(l={data:a.data.map(function(e){return e.slice()}),index:0})))}if(l==null&&(l={data:[],index:0}),n===null&&(n=Xu(),N.updateQueue=n),n.memoCache=l,n=l.data[l.index],n===void 0)for(n=l.data[l.index]=Array(t),a=0;a<t;a++)n[a]=A1;return l.index++,n}function zl(t,l){return typeof l=="function"?l(t):l}function $e(t){var l=lt();return bf(l,X,t)}function bf(t,l,n){var a=t.queue;if(a===null)throw Error(g(311));a.lastRenderedReducer=n;var e=t.baseQueue,u=a.pending;if(u!==null){if(e!==null){var i=e.next;e.next=u.next,u.next=i}l.baseQueue=e=u,a.pending=null}if(u=t.baseState,e===null)t.memoizedState=u;else{l=e.next;var c=i=null,f=null,m=l,y=!1;do{var p=m.lane&-536870913;if(p!==m.lane?(q&p)===p:(Tl&p)===p){var s=m.revertLane;if(s===0)f!==null&&(f=f.next={lane:0,revertLane:0,gesture:null,action:m.action,hasEagerState:m.hasEagerState,eagerState:m.eagerState,next:null}),p===na&&(y=!0);else if((Tl&s)===s){m=m.next,s===na&&(y=!0);continue}else p={lane:0,revertLane:m.revertLane,gesture:null,action:m.action,hasEagerState:m.hasEagerState,eagerState:m.eagerState,next:null},f===null?(c=f=p,i=u):f=f.next=p,N.lanes|=s,tn|=s;p=m.action,gn&&n(u,p),u=m.hasEagerState?m.eagerState:n(u,p)}else s={lane:p,revertLane:m.revertLane,gesture:m.gesture,action:m.action,hasEagerState:m.hasEagerState,eagerState:m.eagerState,next:null},f===null?(c=f=s,i=u):f=f.next=s,N.lanes|=p,tn|=p;m=m.next}while(m!==null&&m!==l);if(f===null?i=u:f.next=c,!Yt(u,t.memoizedState)&&(ut=!0,y&&(n=Wn,n!==null)))throw n;t.memoizedState=u,t.baseState=i,t.baseQueue=f,a.lastRenderedState=u}return e===null&&(a.lanes=0),[t.memoizedState,a.dispatch]}function Ri(t){var l=lt(),n=l.queue;if(n===null)throw Error(g(311));n.lastRenderedReducer=t;var a=n.dispatch,e=n.pending,u=l.memoizedState;if(e!==null){n.pending=null;var i=e=e.next;do u=t(u,i.action),i=i.next;while(i!==e);Yt(u,l.memoizedState)||(ut=!0),l.memoizedState=u,l.baseQueue===null&&(l.baseState=u),n.lastRenderedState=u}return[u,a]}function $r(t,l,n){var a=N,e=lt(),u=H;if(u){if(n===void 0)throw Error(g(407));n=n()}else n=l();var i=!Yt((X||e).memoizedState,n);if(i&&(e.memoizedState=n,ut=!0),e=e.queue,Sf(Pr.bind(null,a,e,t),[t]),e.getSnapshot!==l||i||nt!==null&&nt.memoizedState.tag&1){if(a.flags|=2048,ea(9,{destroy:void 0},Ir.bind(null,a,e,n,l),null),j===null)throw Error(g(349));u||Tl&127||Fr(a,l,n)}return n}function Fr(t,l,n){t.flags|=16384,t={getSnapshot:l,value:n},l=N.updateQueue,l===null?(l=Xu(),N.updateQueue=l,l.stores=[t]):(n=l.stores,n===null?l.stores=[t]:n.push(t))}function Ir(t,l,n,a){l.value=n,l.getSnapshot=a,ts(l)&&ls(t)}function Pr(t,l,n){return n(function(){ts(l)&&ls(t)})}function ts(t){var l=t.getSnapshot;t=t.value;try{var n=l();return!Yt(t,n)}catch{return!0}}function ls(t){var l=Tn(t,2);l!==null&&_t(l,t,2)}function xc(t){var l=St();if(typeof t=="function"){var n=t;if(t=n(),gn){Yl(!0);try{n()}finally{Yl(!1)}}}return l.memoizedState=l.baseState=t,l.queue={pending:null,lanes:0,dispatch:null,lastRenderedReducer:zl,lastRenderedState:t},l}function ns(t,l,n,a){return t.baseState=n,bf(t,X,typeof a=="function"?a:zl)}function Xm(t,l,n,a,e){if(Zu(t))throw Error(g(485));if(t=l.action,t!==null){var u={payload:e,action:t,next:null,isTransition:!0,status:"pending",value:null,reason:null,listeners:[],then:function(i){u.listeners.push(i)}};O.T!==null?n(!0):u.isTransition=!1,a(u),n=l.pending,n===null?(u.next=l.pending=u,as(l,u)):(u.next=n.next,l.pending=n.next=u)}}function as(t,l){var n=l.action,a=l.payload,e=t.state;if(l.isTransition){var u=O.T,i={};O.T=i;try{var c=n(e,a),f=O.S;f!==null&&f(i,c),n0(t,l,c)}catch(m){Ec(t,l,m)}finally{u!==null&&i.types!==null&&(u.types=i.types),O.T=u}}else try{u=n(e,a),n0(t,l,u)}catch(m){Ec(t,l,m)}}function n0(t,l,n){n!==null&&typeof n=="object"&&typeof n.then=="function"?n.then(function(a){a0(t,l,a)},function(a){return Ec(t,l,a)}):a0(t,l,n)}function a0(t,l,n){l.status="fulfilled",l.value=n,es(l),t.state=n,l=t.pending,l!==null&&(n=l.next,n===l?t.pending=null:(n=n.next,l.next=n,as(t,n)))}function Ec(t,l,n){var a=t.pending;if(t.pending=null,a!==null){a=a.next;do l.status="rejected",l.reason=n,es(l),l=l.next;while(l!==a)}t.action=null}function es(t){t=t.listeners;for(var l=0;l<t.length;l++)(0,t[l])()}function us(t,l){return l}function e0(t,l){if(H){var n=j.formState;if(n!==null){t:{var a=N;if(H){if(k){l:{for(var e=k,u=kt;e.nodeType!==8;){if(!u){e=null;break l}if(e=Wt(e.nextSibling),e===null){e=null;break l}}u=e.data,e=u==="F!"||u==="F"?e:null}if(e){k=Wt(e.nextSibling),a=e.data==="F!";break t}}Il(a)}a=!1}a&&(l=n[0])}}return n=St(),n.memoizedState=n.baseState=l,a={pending:null,lanes:0,dispatch:null,lastRenderedReducer:us,lastRenderedState:l},n.queue=a,n=xs.bind(null,N,a),a.dispatch=n,a=xc(!1),u=zf.bind(null,N,!1,a.queue),a=St(),e={state:l,dispatch:null,action:t,pending:null},a.queue=e,n=Xm.bind(null,N,e,u,n),e.dispatch=n,a.memoizedState=t,[l,n,!1]}function u0(t){var l=lt();return is(l,X,t)}function is(t,l,n){if(l=bf(t,l,us)[0],t=$e(zl)[0],typeof l=="object"&&l!==null&&typeof l.then=="function")try{var a=he(l)}catch(i){throw i===ma?wu:i}else a=l;l=lt();var e=l.queue,u=e.dispatch;return n!==l.memoizedState&&(N.flags|=2048,ea(9,{destroy:void 0},jm.bind(null,e,n),null)),[a,u,t]}function jm(t,l){t.action=l}function i0(t){var l=lt(),n=X;if(n!==null)return is(l,n,t);lt(),l=l.memoizedState,n=lt();var a=n.queue.dispatch;return n.memoizedState=t,[l,a,!1]}function ea(t,l,n,a){return t={tag:t,create:n,deps:a,inst:l,next:null},l=N.updateQueue,l===null&&(l=Xu(),N.updateQueue=l),n=l.lastEffect,n===null?l.lastEffect=t.next=t:(a=n.next,n.next=t,t.next=a,l.lastEffect=t),t}function cs(){return lt().memoizedState}function Fe(t,l,n,a){var e=St();N.flags|=t,e.memoizedState=ea(1|l,{destroy:void 0},n,a===void 0?null:a)}function Lu(t,l,n,a){var e=lt();a=a===void 0?null:a;var u=e.memoizedState.inst;X!==null&&a!==null&&mf(a,X.memoizedState.deps)?e.memoizedState=ea(l,u,n,a):(N.flags|=t,e.memoizedState=ea(1|l,u,n,a))}function c0(t,l){Fe(8390656,8,t,l)}function Sf(t,l){Lu(2048,8,t,l)}function Lm(t){N.flags|=4;var l=N.updateQueue;if(l===null)l=Xu(),N.updateQueue=l,l.events=[t];else{var n=l.events;n===null?l.events=[t]:n.push(t)}}function fs(t){var l=lt().memoizedState;return Lm({ref:l,nextImpl:t}),function(){if(B&2)throw Error(g(440));return l.impl.apply(void 0,arguments)}}function os(t,l){return Lu(4,2,t,l)}function rs(t,l){return Lu(4,4,t,l)}function ss(t,l){if(typeof l=="function"){t=t();var n=l(t);return function(){typeof n=="function"?n():l(null)}}if(l!=null)return t=t(),l.current=t,function(){l.current=null}}function ds(t,l,n){n=n!=null?n.concat([t]):null,Lu(4,4,ss.bind(null,l,t),n)}function xf(){}function ms(t,l){var n=lt();l=l===void 0?null:l;var a=n.memoizedState;return l!==null&&mf(l,a[1])?a[0]:(n.memoizedState=[t,l],t)}function hs(t,l){var n=lt();l=l===void 0?null:l;var a=n.memoizedState;if(l!==null&&mf(l,a[1]))return a[0];if(a=t(),gn){Yl(!0);try{t()}finally{Yl(!1)}}return n.memoizedState=[a,l],a}function Ef(t,l,n){return n===void 0||Tl&1073741824&&!(q&261930)?t.memoizedState=l:(t.memoizedState=n,t=nd(),N.lanes|=t,tn|=t,n)}function ps(t,l,n,a){return Yt(n,l)?n:aa.current!==null?(t=Ef(t,n,a),Yt(t,l)||(ut=!0),t):!(Tl&42)||Tl&1073741824&&!(q&261930)?(ut=!0,t.memoizedState=n):(t=nd(),N.lanes|=t,tn|=t,l)}function ys(t,l,n,a,e){var u=Y.p;Y.p=u!==0&&8>u?u:8;var i=O.T,c={};O.T=c,zf(t,!1,l,n);try{var f=e(),m=O.S;if(m!==null&&m(c,f),f!==null&&typeof f=="object"&&typeof f.then=="function"){var y=Qm(f,a);Xa(t,l,y,Bt(t))}else Xa(t,l,a,Bt(t))}catch(p){Xa(t,l,{then:function(){},status:"rejected",reason:p},Bt())}finally{Y.p=u,i!==null&&c.types!==null&&(i.types=c.types),O.T=i}}function Zm(){}function Tc(t,l,n,a){if(t.tag!==5)throw Error(g(476));var e=vs(t).queue;ys(t,e,l,rn,n===null?Zm:function(){return gs(t),n(a)})}function vs(t){var l=t.memoizedState;if(l!==null)return l;l={memoizedState:rn,baseState:rn,baseQueue:null,queue:{pending:null,lanes:0,dispatch:null,lastRenderedReducer:zl,lastRenderedState:rn},next:null};var n={};return l.next={memoizedState:n,baseState:n,baseQueue:null,queue:{pending:null,lanes:0,dispatch:null,lastRenderedReducer:zl,lastRenderedState:n},next:null},t.memoizedState=l,t=t.alternate,t!==null&&(t.memoizedState=l),l}function gs(t){var l=vs(t);l.next===null&&(l=t.alternate.memoizedState),Xa(t,l.next.queue,{},Bt())}function Tf(){return pt(ee)}function bs(){return lt().memoizedState}function Ss(){return lt().memoizedState}function Vm(t){for(var l=t.return;l!==null;){switch(l.tag){case 24:case 3:var n=Bt();t=Zl(n);var a=Vl(l,t,n);a!==null&&(_t(a,l,n),Qa(a,l,n)),l={cache:ff()},t.payload=l;return}l=l.return}}function Km(t,l,n){var a=Bt();n={lane:a,revertLane:0,gesture:null,action:n,hasEagerState:!1,eagerState:null,next:null},Zu(t)?Es(l,n):(n=af(t,l,n,a),n!==null&&(_t(n,t,a),Ts(n,l,a)))}function xs(t,l,n){var a=Bt();Xa(t,l,n,a)}function Xa(t,l,n,a){var e={lane:a,revertLane:0,gesture:null,action:n,hasEagerState:!1,eagerState:null,next:null};if(Zu(t))Es(l,e);else{var u=t.alternate;if(t.lanes===0&&(u===null||u.lanes===0)&&(u=l.lastRenderedReducer,u!==null))try{var i=l.lastRenderedState,c=u(i,n);if(e.hasEagerState=!0,e.eagerState=c,Yt(c,i))return Gu(t,l,e,0),j===null&&Qu(),!1}catch{}finally{}if(n=af(t,l,e,a),n!==null)return _t(n,t,a),Ts(n,l,a),!0}return!1}function zf(t,l,n,a){if(a={lane:2,revertLane:Uf(),gesture:null,action:a,hasEagerState:!1,eagerState:null,next:null},Zu(t)){if(l)throw Error(g(479))}else l=af(t,n,a,2),l!==null&&_t(l,t,2)}function Zu(t){var l=t.alternate;return t===N||l!==null&&l===N}function Es(t,l){Fn=vu=!0;var n=t.pending;n===null?l.next=l:(l.next=n.next,n.next=l),t.pending=l}function Ts(t,l,n){if(n&4194048){var a=l.lanes;a&=t.pendingLanes,n|=a,l.lanes=n,fr(t,n)}}var le={readContext:pt,use:ju,useCallback:I,useContext:I,useEffect:I,useImperativeHandle:I,useLayoutEffect:I,useInsertionEffect:I,useMemo:I,useReducer:I,useRef:I,useState:I,useDebugValue:I,useDeferredValue:I,useTransition:I,useSyncExternalStore:I,useId:I,useHostTransitionStatus:I,useFormState:I,useActionState:I,useOptimistic:I,useMemoCache:I,useCacheRefresh:I};le.useEffectEvent=I;var zs={readContext:pt,use:ju,useCallback:function(t,l){return St().memoizedState=[t,l===void 0?null:l],t},useContext:pt,useEffect:c0,useImperativeHandle:function(t,l,n){n=n!=null?n.concat([t]):null,Fe(4194308,4,ss.bind(null,l,t),n)},useLayoutEffect:function(t,l){return Fe(4194308,4,t,l)},useInsertionEffect:function(t,l){Fe(4,2,t,l)},useMemo:function(t,l){var n=St();l=l===void 0?null:l;var a=t();if(gn){Yl(!0);try{t()}finally{Yl(!1)}}return n.memoizedState=[a,l],a},useReducer:function(t,l,n){var a=St();if(n!==void 0){var e=n(l);if(gn){Yl(!0);try{n(l)}finally{Yl(!1)}}}else e=l;return a.memoizedState=a.baseState=e,t={pending:null,lanes:0,dispatch:null,lastRenderedReducer:t,lastRenderedState:e},a.queue=t,t=t.dispatch=Km.bind(null,N,t),[a.memoizedState,t]},useRef:function(t){var l=St();return t={current:t},l.memoizedState=t},useState:function(t){t=xc(t);var l=t.queue,n=xs.bind(null,N,l);return l.dispatch=n,[t.memoizedState,n]},useDebugValue:xf,useDeferredValue:function(t,l){var n=St();return Ef(n,t,l)},useTransition:function(){var t=xc(!1);return t=ys.bind(null,N,t.queue,!0,!1),St().memoizedState=t,[!1,t]},useSyncExternalStore:function(t,l,n){var a=N,e=St();if(H){if(n===void 0)throw Error(g(407));n=n()}else{if(n=l(),j===null)throw Error(g(349));q&127||Fr(a,l,n)}e.memoizedState=n;var u={value:n,getSnapshot:l};return e.queue=u,c0(Pr.bind(null,a,u,t),[t]),a.flags|=2048,ea(9,{destroy:void 0},Ir.bind(null,a,u,n,l),null),n},useId:function(){var t=St(),l=j.identifierPrefix;if(H){var n=al,a=nl;n=(a&~(1<<32-Ht(a)-1)).toString(32)+n,l="_"+l+"R_"+n,n=gu++,0<n&&(l+="H"+n.toString(32)),l+="_"}else n=Gm++,l="_"+l+"r_"+n.toString(32)+"_";return t.memoizedState=l},useHostTransitionStatus:Tf,useFormState:e0,useActionState:e0,useOptimistic:function(t){var l=St();l.memoizedState=l.baseState=t;var n={pending:null,lanes:0,dispatch:null,lastRenderedReducer:null,lastRenderedState:null};return l.queue=n,l=zf.bind(null,N,!0,n),n.dispatch=l,[t,l]},useMemoCache:gf,useCacheRefresh:function(){return St().memoizedState=Vm.bind(null,N)},useEffectEvent:function(t){var l=St(),n={impl:t};return l.memoizedState=n,function(){if(B&2)throw Error(g(440));return n.impl.apply(void 0,arguments)}}},Af={readContext:pt,use:ju,useCallback:ms,useContext:pt,useEffect:Sf,useImperativeHandle:ds,useInsertionEffect:os,useLayoutEffect:rs,useMemo:hs,useReducer:$e,useRef:cs,useState:function(){return $e(zl)},useDebugValue:xf,useDeferredValue:function(t,l){var n=lt();return ps(n,X.memoizedState,t,l)},useTransition:function(){var t=$e(zl)[0],l=lt().memoizedState;return[typeof t=="boolean"?t:he(t),l]},useSyncExternalStore:$r,useId:bs,useHostTransitionStatus:Tf,useFormState:u0,useActionState:u0,useOptimistic:function(t,l){var n=lt();return ns(n,X,t,l)},useMemoCache:gf,useCacheRefresh:Ss};Af.useEffectEvent=fs;var As={readContext:pt,use:ju,useCallback:ms,useContext:pt,useEffect:Sf,useImperativeHandle:ds,useInsertionEffect:os,useLayoutEffect:rs,useMemo:hs,useReducer:Ri,useRef:cs,useState:function(){return Ri(zl)},useDebugValue:xf,useDeferredValue:function(t,l){var n=lt();return X===null?Ef(n,t,l):ps(n,X.memoizedState,t,l)},useTransition:function(){var t=Ri(zl)[0],l=lt().memoizedState;return[typeof t=="boolean"?t:he(t),l]},useSyncExternalStore:$r,useId:bs,useHostTransitionStatus:Tf,useFormState:i0,useActionState:i0,useOptimistic:function(t,l){var n=lt();return X!==null?ns(n,X,t,l):(n.baseState=t,[t,n.queue.dispatch])},useMemoCache:gf,useCacheRefresh:Ss};As.useEffectEvent=fs;function Di(t,l,n,a){l=t.memoizedState,n=n(a,l),n=n==null?l:J({},l,n),t.memoizedState=n,t.lanes===0&&(t.updateQueue.baseState=n)}var zc={enqueueSetState:function(t,l,n){t=t._reactInternals;var a=Bt(),e=Zl(a);e.payload=l,n!=null&&(e.callback=n),l=Vl(t,e,a),l!==null&&(_t(l,t,a),Qa(l,t,a))},enqueueReplaceState:function(t,l,n){t=t._reactInternals;var a=Bt(),e=Zl(a);e.tag=1,e.payload=l,n!=null&&(e.callback=n),l=Vl(t,e,a),l!==null&&(_t(l,t,a),Qa(l,t,a))},enqueueForceUpdate:function(t,l){t=t._reactInternals;var n=Bt(),a=Zl(n);a.tag=2,l!=null&&(a.callback=l),l=Vl(t,a,n),l!==null&&(_t(l,t,n),Qa(l,t,n))}};function f0(t,l,n,a,e,u,i){return t=t.stateNode,typeof t.shouldComponentUpdate=="function"?t.shouldComponentUpdate(a,u,i):l.prototype&&l.prototype.isPureReactComponent?!$a(n,a)||!$a(e,u):!0}function o0(t,l,n,a){t=l.state,typeof l.componentWillReceiveProps=="function"&&l.componentWillReceiveProps(n,a),typeof l.UNSAFE_componentWillReceiveProps=="function"&&l.UNSAFE_componentWillReceiveProps(n,a),l.state!==t&&zc.enqueueReplaceState(l,l.state,null)}function bn(t,l){var n=l;if("ref"in l){n={};for(var a in l)a!=="ref"&&(n[a]=l[a])}if(t=t.defaultProps){n===l&&(n=J({},n));for(var e in t)n[e]===void 0&&(n[e]=t[e])}return n}function _s(t){ru(t)}function Os(t){console.error(t)}function Cs(t){ru(t)}function bu(t,l){try{var n=t.onUncaughtError;n(l.value,{componentStack:l.stack})}catch(a){setTimeout(function(){throw a})}}function r0(t,l,n){try{var a=t.onCaughtError;a(n.value,{componentStack:n.stack,errorBoundary:l.tag===1?l.stateNode:null})}catch(e){setTimeout(function(){throw e})}}function Ac(t,l,n){return n=Zl(n),n.tag=3,n.payload={element:null},n.callback=function(){bu(t,l)},n}function Ms(t){return t=Zl(t),t.tag=3,t}function Ns(t,l,n,a){var e=n.type.getDerivedStateFromError;if(typeof e=="function"){var u=a.value;t.payload=function(){return e(u)},t.callback=function(){r0(l,n,a)}}var i=n.stateNode;i!==null&&typeof i.componentDidCatch=="function"&&(t.callback=function(){r0(l,n,a),typeof e!="function"&&(Kl===null?Kl=new Set([this]):Kl.add(this));var c=a.stack;this.componentDidCatch(a.value,{componentStack:c!==null?c:""})})}function km(t,l,n,a,e){if(n.flags|=32768,a!==null&&typeof a=="object"&&typeof a.then=="function"){if(l=n.alternate,l!==null&&da(l,n,e,!0),n=Qt.current,n!==null){switch(n.tag){case 31:case 13:return Jt===null?zu():n.alternate===null&&P===0&&(P=3),n.flags&=-257,n.flags|=65536,n.lanes=e,a===hu?n.flags|=16384:(l=n.updateQueue,l===null?n.updateQueue=new Set([a]):l.add(a),Li(t,a,e)),!1;case 22:return n.flags|=65536,a===hu?n.flags|=16384:(l=n.updateQueue,l===null?(l={transitions:null,markerInstances:null,retryQueue:new Set([a])},n.updateQueue=l):(n=l.retryQueue,n===null?l.retryQueue=new Set([a]):n.add(a)),Li(t,a,e)),!1}throw Error(g(435,n.tag))}return Li(t,a,e),zu(),!1}if(H)return l=Qt.current,l!==null?(!(l.flags&65536)&&(l.flags|=256),l.flags|=65536,l.lanes=e,a!==dc&&(t=Error(g(422),{cause:a}),Ia(Kt(t,n)))):(a!==dc&&(l=Error(g(423),{cause:a}),Ia(Kt(l,n))),t=t.current.alternate,t.flags|=65536,e&=-e,t.lanes|=e,a=Kt(a,n),e=Ac(t.stateNode,a,e),Ni(t,e),P!==4&&(P=2)),!1;var u=Error(g(520),{cause:a});if(u=Kt(u,n),Za===null?Za=[u]:Za.push(u),P!==4&&(P=2),l===null)return!0;a=Kt(a,n),n=l;do{switch(n.tag){case 3:return n.flags|=65536,t=e&-e,n.lanes|=t,t=Ac(n.stateNode,a,t),Ni(n,t),!1;case 1:if(l=n.type,u=n.stateNode,(n.flags&128)===0&&(typeof l.getDerivedStateFromError=="function"||u!==null&&typeof u.componentDidCatch=="function"&&(Kl===null||!Kl.has(u))))return n.flags|=65536,e&=-e,n.lanes|=e,e=Ms(e),Ns(e,t,n,a),Ni(n,e),!1}n=n.return}while(n!==null);return!1}var _f=Error(g(461)),ut=!1;function dt(t,l,n,a){l.child=t===null?Zr(l,null,n,a):vn(l,t.child,n,a)}function s0(t,l,n,a,e){n=n.render;var u=l.ref;if("ref"in a){var i={};for(var c in a)c!=="ref"&&(i[c]=a[c])}else i=a;return yn(l),a=hf(t,l,n,i,u,e),c=pf(),t!==null&&!ut?(yf(t,l,e),Al(t,l,e)):(H&&c&&uf(l),l.flags|=1,dt(t,l,a,e),l.child)}function d0(t,l,n,a,e){if(t===null){var u=n.type;return typeof u=="function"&&!ef(u)&&u.defaultProps===void 0&&n.compare===null?(l.tag=15,l.type=u,Rs(t,l,u,a,e)):(t=Je(n.type,null,a,l,l.mode,e),t.ref=l.ref,t.return=l,l.child=t)}if(u=t.child,!Of(t,e)){var i=u.memoizedProps;if(n=n.compare,n=n!==null?n:$a,n(i,a)&&t.ref===l.ref)return Al(t,l,e)}return l.flags|=1,t=bl(u,a),t.ref=l.ref,t.return=l,l.child=t}function Rs(t,l,n,a,e){if(t!==null){var u=t.memoizedProps;if($a(u,a)&&t.ref===l.ref)if(ut=!1,l.pendingProps=a=u,Of(t,e))t.flags&131072&&(ut=!0);else return l.lanes=t.lanes,Al(t,l,e)}return _c(t,l,n,a,e)}function Ds(t,l,n,a){var e=a.children,u=t!==null?t.memoizedState:null;if(t===null&&l.stateNode===null&&(l.stateNode={_visibility:1,_pendingMarkers:null,_retryCache:null,_transitions:null}),a.mode==="hidden"){if(l.flags&128){if(u=u!==null?u.baseLanes|n:n,t!==null){for(a=l.child=t.child,e=0;a!==null;)e=e|a.lanes|a.childLanes,a=a.sibling;a=e&~u}else a=0,l.child=null;return m0(t,l,u,n,a)}if(n&536870912)l.memoizedState={baseLanes:0,cachePool:null},t!==null&&We(l,u!==null?u.cachePool:null),u!==null?l0(l,u):bc(),kr(l);else return a=l.lanes=536870912,m0(t,l,u!==null?u.baseLanes|n:n,n,a)}else u!==null?(We(l,u.cachePool),l0(l,u),Hl(l),l.memoizedState=null):(t!==null&&We(l,null),bc(),Hl(l));return dt(t,l,e,n),l.child}function Da(t,l){return t!==null&&t.tag===22||l.stateNode!==null||(l.stateNode={_visibility:1,_pendingMarkers:null,_retryCache:null,_transitions:null}),l.sibling}function m0(t,l,n,a,e){var u=of();return u=u===null?null:{parent:et._currentValue,pool:u},l.memoizedState={baseLanes:n,cachePool:u},t!==null&&We(l,null),bc(),kr(l),t!==null&&da(t,l,a,!0),l.childLanes=e,null}function Ie(t,l){return l=Su({mode:l.mode,children:l.children},t.mode),l.ref=t.ref,t.child=l,l.return=t,l}function h0(t,l,n){return vn(l,t.child,null,n),t=Ie(l,l.pendingProps),t.flags|=2,Nt(l),l.memoizedState=null,t}function Jm(t,l,n){var a=l.pendingProps,e=(l.flags&128)!==0;if(l.flags&=-129,t===null){if(H){if(a.mode==="hidden")return t=Ie(l,a),l.lanes=536870912,Da(null,t);if(Sc(l),(t=k)?(t=zd(t,kt),t=t!==null&&t.data==="&"?t:null,t!==null&&(l.memoizedState={dehydrated:t,treeContext:Fl!==null?{id:nl,overflow:al}:null,retryLane:536870912,hydrationErrors:null},n=Yr(t),n.return=l,l.child=n,ht=l,k=null)):t=null,t===null)throw Il(l);return l.lanes=536870912,null}return Ie(l,a)}var u=t.memoizedState;if(u!==null){var i=u.dehydrated;if(Sc(l),e)if(l.flags&256)l.flags&=-257,l=h0(t,l,n);else if(l.memoizedState!==null)l.child=t.child,l.flags|=128,l=null;else throw Error(g(558));else if(ut||da(t,l,n,!1),e=(n&t.childLanes)!==0,ut||e){if(a=j,a!==null&&(i=or(a,n),i!==0&&i!==u.retryLane))throw u.retryLane=i,Tn(t,i),_t(a,t,i),_f;zu(),l=h0(t,l,n)}else t=u.treeContext,k=Wt(i.nextSibling),ht=l,H=!0,Ll=null,kt=!1,t!==null&&Gr(l,t),l=Ie(l,a),l.flags|=4096;return l}return t=bl(t.child,{mode:a.mode,children:a.children}),t.ref=l.ref,l.child=t,t.return=l,t}function Pe(t,l){var n=l.ref;if(n===null)t!==null&&t.ref!==null&&(l.flags|=4194816);else{if(typeof n!="function"&&typeof n!="object")throw Error(g(284));(t===null||t.ref!==n)&&(l.flags|=4194816)}}function _c(t,l,n,a,e){return yn(l),n=hf(t,l,n,a,void 0,e),a=pf(),t!==null&&!ut?(yf(t,l,e),Al(t,l,e)):(H&&a&&uf(l),l.flags|=1,dt(t,l,n,e),l.child)}function p0(t,l,n,a,e,u){return yn(l),l.updateQueue=null,n=Wr(l,a,n,e),Jr(t),a=pf(),t!==null&&!ut?(yf(t,l,u),Al(t,l,u)):(H&&a&&uf(l),l.flags|=1,dt(t,l,n,u),l.child)}function y0(t,l,n,a,e){if(yn(l),l.stateNode===null){var u=jn,i=n.contextType;typeof i=="object"&&i!==null&&(u=pt(i)),u=new n(a,u),l.memoizedState=u.state!==null&&u.state!==void 0?u.state:null,u.updater=zc,l.stateNode=u,u._reactInternals=l,u=l.stateNode,u.props=a,u.state=l.memoizedState,u.refs={},sf(l),i=n.contextType,u.context=typeof i=="object"&&i!==null?pt(i):jn,u.state=l.memoizedState,i=n.getDerivedStateFromProps,typeof i=="function"&&(Di(l,n,i,a),u.state=l.memoizedState),typeof n.getDerivedStateFromProps=="function"||typeof u.getSnapshotBeforeUpdate=="function"||typeof u.UNSAFE_componentWillMount!="function"&&typeof u.componentWillMount!="function"||(i=u.state,typeof u.componentWillMount=="function"&&u.componentWillMount(),typeof u.UNSAFE_componentWillMount=="function"&&u.UNSAFE_componentWillMount(),i!==u.state&&zc.enqueueReplaceState(u,u.state,null),wa(l,a,u,e),Ga(),u.state=l.memoizedState),typeof u.componentDidMount=="function"&&(l.flags|=4194308),a=!0}else if(t===null){u=l.stateNode;var c=l.memoizedProps,f=bn(n,c);u.props=f;var m=u.context,y=n.contextType;i=jn,typeof y=="object"&&y!==null&&(i=pt(y));var p=n.getDerivedStateFromProps;y=typeof p=="function"||typeof u.getSnapshotBeforeUpdate=="function",c=l.pendingProps!==c,y||typeof u.UNSAFE_componentWillReceiveProps!="function"&&typeof u.componentWillReceiveProps!="function"||(c||m!==i)&&o0(l,u,a,i),Dl=!1;var s=l.memoizedState;u.state=s,wa(l,a,u,e),Ga(),m=l.memoizedState,c||s!==m||Dl?(typeof p=="function"&&(Di(l,n,p,a),m=l.memoizedState),(f=Dl||f0(l,n,f,a,s,m,i))?(y||typeof u.UNSAFE_componentWillMount!="function"&&typeof u.componentWillMount!="function"||(typeof u.componentWillMount=="function"&&u.componentWillMount(),typeof u.UNSAFE_componentWillMount=="function"&&u.UNSAFE_componentWillMount()),typeof u.componentDidMount=="function"&&(l.flags|=4194308)):(typeof u.componentDidMount=="function"&&(l.flags|=4194308),l.memoizedProps=a,l.memoizedState=m),u.props=a,u.state=m,u.context=i,a=f):(typeof u.componentDidMount=="function"&&(l.flags|=4194308),a=!1)}else{u=l.stateNode,vc(t,l),i=l.memoizedProps,y=bn(n,i),u.props=y,p=l.pendingProps,s=u.context,m=n.contextType,f=jn,typeof m=="object"&&m!==null&&(f=pt(m)),c=n.getDerivedStateFromProps,(m=typeof c=="function"||typeof u.getSnapshotBeforeUpdate=="function")||typeof u.UNSAFE_componentWillReceiveProps!="function"&&typeof u.componentWillReceiveProps!="function"||(i!==p||s!==f)&&o0(l,u,a,f),Dl=!1,s=l.memoizedState,u.state=s,wa(l,a,u,e),Ga();var r=l.memoizedState;i!==p||s!==r||Dl||t!==null&&t.dependencies!==null&&mu(t.dependencies)?(typeof c=="function"&&(Di(l,n,c,a),r=l.memoizedState),(y=Dl||f0(l,n,y,a,s,r,f)||t!==null&&t.dependencies!==null&&mu(t.dependencies))?(m||typeof u.UNSAFE_componentWillUpdate!="function"&&typeof u.componentWillUpdate!="function"||(typeof u.componentWillUpdate=="function"&&u.componentWillUpdate(a,r,f),typeof u.UNSAFE_componentWillUpdate=="function"&&u.UNSAFE_componentWillUpdate(a,r,f)),typeof u.componentDidUpdate=="function"&&(l.flags|=4),typeof u.getSnapshotBeforeUpdate=="function"&&(l.flags|=1024)):(typeof u.componentDidUpdate!="function"||i===t.memoizedProps&&s===t.memoizedState||(l.flags|=4),typeof u.getSnapshotBeforeUpdate!="function"||i===t.memoizedProps&&s===t.memoizedState||(l.flags|=1024),l.memoizedProps=a,l.memoizedState=r),u.props=a,u.state=r,u.context=f,a=y):(typeof u.componentDidUpdate!="function"||i===t.memoizedProps&&s===t.memoizedState||(l.flags|=4),typeof u.getSnapshotBeforeUpdate!="function"||i===t.memoizedProps&&s===t.memoizedState||(l.flags|=1024),a=!1)}return u=a,Pe(t,l),a=(l.flags&128)!==0,u||a?(u=l.stateNode,n=a&&typeof n.getDerivedStateFromError!="function"?null:u.render(),l.flags|=1,t!==null&&a?(l.child=vn(l,t.child,null,e),l.child=vn(l,null,n,e)):dt(t,l,n,e),l.memoizedState=u.state,t=l.child):t=Al(t,l,e),t}function v0(t,l,n,a){return pn(),l.flags|=256,dt(t,l,n,a),l.child}var Ui={dehydrated:null,treeContext:null,retryLane:0,hydrationErrors:null};function qi(t){return{baseLanes:t,cachePool:Xr()}}function Hi(t,l,n){return t=t!==null?t.childLanes&~n:0,l&&(t|=Dt),t}function Us(t,l,n){var a=l.pendingProps,e=!1,u=(l.flags&128)!==0,i;if((i=u)||(i=t!==null&&t.memoizedState===null?!1:(tt.current&2)!==0),i&&(e=!0,l.flags&=-129),i=(l.flags&32)!==0,l.flags&=-33,t===null){if(H){if(e?ql(l):Hl(l),(t=k)?(t=zd(t,kt),t=t!==null&&t.data!=="&"?t:null,t!==null&&(l.memoizedState={dehydrated:t,treeContext:Fl!==null?{id:nl,overflow:al}:null,retryLane:536870912,hydrationErrors:null},n=Yr(t),n.return=l,l.child=n,ht=l,k=null)):t=null,t===null)throw Il(l);return wc(t)?l.lanes=32:l.lanes=536870912,null}var c=a.children;return a=a.fallback,e?(Hl(l),e=l.mode,c=Su({mode:"hidden",children:c},e),a=sn(a,e,n,null),c.return=l,a.return=l,c.sibling=a,l.child=c,a=l.child,a.memoizedState=qi(n),a.childLanes=Hi(t,i,n),l.memoizedState=Ui,Da(null,a)):(ql(l),Oc(l,c))}var f=t.memoizedState;if(f!==null&&(c=f.dehydrated,c!==null)){if(u)l.flags&256?(ql(l),l.flags&=-257,l=Bi(t,l,n)):l.memoizedState!==null?(Hl(l),l.child=t.child,l.flags|=128,l=null):(Hl(l),c=a.fallback,e=l.mode,a=Su({mode:"visible",children:a.children},e),c=sn(c,e,n,null),c.flags|=2,a.return=l,c.return=l,a.sibling=c,l.child=a,vn(l,t.child,null,n),a=l.child,a.memoizedState=qi(n),a.childLanes=Hi(t,i,n),l.memoizedState=Ui,l=Da(null,a));else if(ql(l),wc(c)){if(i=c.nextSibling&&c.nextSibling.dataset,i)var m=i.dgst;i=m,a=Error(g(419)),a.stack="",a.digest=i,Ia({value:a,source:null,stack:null}),l=Bi(t,l,n)}else if(ut||da(t,l,n,!1),i=(n&t.childLanes)!==0,ut||i){if(i=j,i!==null&&(a=or(i,n),a!==0&&a!==f.retryLane))throw f.retryLane=a,Tn(t,a),_t(i,t,a),_f;Gc(c)||zu(),l=Bi(t,l,n)}else Gc(c)?(l.flags|=192,l.child=t.child,l=null):(t=f.treeContext,k=Wt(c.nextSibling),ht=l,H=!0,Ll=null,kt=!1,t!==null&&Gr(l,t),l=Oc(l,a.children),l.flags|=4096);return l}return e?(Hl(l),c=a.fallback,e=l.mode,f=t.child,m=f.sibling,a=bl(f,{mode:"hidden",children:a.children}),a.subtreeFlags=f.subtreeFlags&65011712,m!==null?c=bl(m,c):(c=sn(c,e,n,null),c.flags|=2),c.return=l,a.return=l,a.sibling=c,l.child=a,Da(null,a),a=l.child,c=t.child.memoizedState,c===null?c=qi(n):(e=c.cachePool,e!==null?(f=et._currentValue,e=e.parent!==f?{parent:f,pool:f}:e):e=Xr(),c={baseLanes:c.baseLanes|n,cachePool:e}),a.memoizedState=c,a.childLanes=Hi(t,i,n),l.memoizedState=Ui,Da(t.child,a)):(ql(l),n=t.child,t=n.sibling,n=bl(n,{mode:"visible",children:a.children}),n.return=l,n.sibling=null,t!==null&&(i=l.deletions,i===null?(l.deletions=[t],l.flags|=16):i.push(t)),l.child=n,l.memoizedState=null,n)}function Oc(t,l){return l=Su({mode:"visible",children:l},t.mode),l.return=t,t.child=l}function Su(t,l){return t=Rt(22,t,null,l),t.lanes=0,t}function Bi(t,l,n){return vn(l,t.child,null,n),t=Oc(l,l.pendingProps.children),t.flags|=2,l.memoizedState=null,t}function g0(t,l,n){t.lanes|=l;var a=t.alternate;a!==null&&(a.lanes|=l),hc(t.return,l,n)}function Yi(t,l,n,a,e,u){var i=t.memoizedState;i===null?t.memoizedState={isBackwards:l,rendering:null,renderingStartTime:0,last:a,tail:n,tailMode:e,treeForkCount:u}:(i.isBackwards=l,i.rendering=null,i.renderingStartTime=0,i.last=a,i.tail=n,i.tailMode=e,i.treeForkCount=u)}function qs(t,l,n){var a=l.pendingProps,e=a.revealOrder,u=a.tail;a=a.children;var i=tt.current,c=(i&2)!==0;if(c?(i=i&1|2,l.flags|=128):i&=1,Z(tt,i),dt(t,l,a,n),a=H?Fa:0,!c&&t!==null&&t.flags&128)t:for(t=l.child;t!==null;){if(t.tag===13)t.memoizedState!==null&&g0(t,n,l);else if(t.tag===19)g0(t,n,l);else if(t.child!==null){t.child.return=t,t=t.child;continue}if(t===l)break t;for(;t.sibling===null;){if(t.return===null||t.return===l)break t;t=t.return}t.sibling.return=t.return,t=t.sibling}switch(e){case"forwards":for(n=l.child,e=null;n!==null;)t=n.alternate,t!==null&&yu(t)===null&&(e=n),n=n.sibling;n=e,n===null?(e=l.child,l.child=null):(e=n.sibling,n.sibling=null),Yi(l,!1,e,n,u,a);break;case"backwards":case"unstable_legacy-backwards":for(n=null,e=l.child,l.child=null;e!==null;){if(t=e.alternate,t!==null&&yu(t)===null){l.child=e;break}t=e.sibling,e.sibling=n,n=e,e=t}Yi(l,!0,n,null,u,a);break;case"together":Yi(l,!1,null,null,void 0,a);break;default:l.memoizedState=null}return l.child}function Al(t,l,n){if(t!==null&&(l.dependencies=t.dependencies),tn|=l.lanes,!(n&l.childLanes))if(t!==null){if(da(t,l,n,!1),(n&l.childLanes)===0)return null}else return null;if(t!==null&&l.child!==t.child)throw Error(g(153));if(l.child!==null){for(t=l.child,n=bl(t,t.pendingProps),l.child=n,n.return=l;t.sibling!==null;)t=t.sibling,n=n.sibling=bl(t,t.pendingProps),n.return=l;n.sibling=null}return l.child}function Of(t,l){return t.lanes&l?!0:(t=t.dependencies,!!(t!==null&&mu(t)))}function Wm(t,l,n){switch(l.tag){case 3:iu(l,l.stateNode.containerInfo),Ul(l,et,t.memoizedState.cache),pn();break;case 27:case 5:lc(l);break;case 4:iu(l,l.stateNode.containerInfo);break;case 10:Ul(l,l.type,l.memoizedProps.value);break;case 31:if(l.memoizedState!==null)return l.flags|=128,Sc(l),null;break;case 13:var a=l.memoizedState;if(a!==null)return a.dehydrated!==null?(ql(l),l.flags|=128,null):n&l.child.childLanes?Us(t,l,n):(ql(l),t=Al(t,l,n),t!==null?t.sibling:null);ql(l);break;case 19:var e=(t.flags&128)!==0;if(a=(n&l.childLanes)!==0,a||(da(t,l,n,!1),a=(n&l.childLanes)!==0),e){if(a)return qs(t,l,n);l.flags|=128}if(e=l.memoizedState,e!==null&&(e.rendering=null,e.tail=null,e.lastEffect=null),Z(tt,tt.current),a)break;return null;case 22:return l.lanes=0,Ds(t,l,n,l.pendingProps);case 24:Ul(l,et,t.memoizedState.cache)}return Al(t,l,n)}function Hs(t,l,n){if(t!==null)if(t.memoizedProps!==l.pendingProps)ut=!0;else{if(!Of(t,n)&&!(l.flags&128))return ut=!1,Wm(t,l,n);ut=!!(t.flags&131072)}else ut=!1,H&&l.flags&1048576&&Qr(l,Fa,l.index);switch(l.lanes=0,l.tag){case 16:t:{var a=l.pendingProps;if(t=fn(l.elementType),l.type=t,typeof t=="function")ef(t)?(a=bn(t,a),l.tag=1,l=y0(null,l,t,a,n)):(l.tag=0,l=_c(null,l,t,a,n));else{if(t!=null){var e=t.$$typeof;if(e===Zc){l.tag=11,l=s0(null,l,t,a,n);break t}else if(e===Vc){l.tag=14,l=d0(null,l,t,a,n);break t}}throw l=Pi(t)||t,Error(g(306,l,""))}}return l;case 0:return _c(t,l,l.type,l.pendingProps,n);case 1:return a=l.type,e=bn(a,l.pendingProps),y0(t,l,a,e,n);case 3:t:{if(iu(l,l.stateNode.containerInfo),t===null)throw Error(g(387));a=l.pendingProps;var u=l.memoizedState;e=u.element,vc(t,l),wa(l,a,null,n);var i=l.memoizedState;if(a=i.cache,Ul(l,et,a),a!==u.cache&&pc(l,[et],n,!0),Ga(),a=i.element,u.isDehydrated)if(u={element:a,isDehydrated:!1,cache:i.cache},l.updateQueue.baseState=u,l.memoizedState=u,l.flags&256){l=v0(t,l,a,n);break t}else if(a!==e){e=Kt(Error(g(424)),l),Ia(e),l=v0(t,l,a,n);break t}else{switch(t=l.stateNode.containerInfo,t.nodeType){case 9:t=t.body;break;default:t=t.nodeName==="HTML"?t.ownerDocument.body:t}for(k=Wt(t.firstChild),ht=l,H=!0,Ll=null,kt=!0,n=Zr(l,null,a,n),l.child=n;n;)n.flags=n.flags&-3|4096,n=n.sibling}else{if(pn(),a===e){l=Al(t,l,n);break t}dt(t,l,a,n)}l=l.child}return l;case 26:return Pe(t,l),t===null?(n=w0(l.type,null,l.pendingProps,null))?l.memoizedState=n:H||(n=l.type,t=l.pendingProps,a=Cu(jl.current).createElement(n),a[mt]=l,a[Ot]=t,yt(a,n,t),ot(a),l.stateNode=a):l.memoizedState=w0(l.type,t.memoizedProps,l.pendingProps,t.memoizedState),null;case 27:return lc(l),t===null&&H&&(a=l.stateNode=Ad(l.type,l.pendingProps,jl.current),ht=l,kt=!0,e=k,nn(l.type)?(Xc=e,k=Wt(a.firstChild)):k=e),dt(t,l,l.pendingProps.children,n),Pe(t,l),t===null&&(l.flags|=4194304),l.child;case 5:return t===null&&H&&((e=a=k)&&(a=Th(a,l.type,l.pendingProps,kt),a!==null?(l.stateNode=a,ht=l,k=Wt(a.firstChild),kt=!1,e=!0):e=!1),e||Il(l)),lc(l),e=l.type,u=l.pendingProps,i=t!==null?t.memoizedProps:null,a=u.children,Yc(e,u)?a=null:i!==null&&Yc(e,i)&&(l.flags|=32),l.memoizedState!==null&&(e=hf(t,l,wm,null,null,n),ee._currentValue=e),Pe(t,l),dt(t,l,a,n),l.child;case 6:return t===null&&H&&((t=n=k)&&(n=zh(n,l.pendingProps,kt),n!==null?(l.stateNode=n,ht=l,k=null,t=!0):t=!1),t||Il(l)),null;case 13:return Us(t,l,n);case 4:return iu(l,l.stateNode.containerInfo),a=l.pendingProps,t===null?l.child=vn(l,null,a,n):dt(t,l,a,n),l.child;case 11:return s0(t,l,l.type,l.pendingProps,n);case 7:return dt(t,l,l.pendingProps,n),l.child;case 8:return dt(t,l,l.pendingProps.children,n),l.child;case 12:return dt(t,l,l.pendingProps.children,n),l.child;case 10:return a=l.pendingProps,Ul(l,l.type,a.value),dt(t,l,a.children,n),l.child;case 9:return e=l.type._context,a=l.pendingProps.children,yn(l),e=pt(e),a=a(e),l.flags|=1,dt(t,l,a,n),l.child;case 14:return d0(t,l,l.type,l.pendingProps,n);case 15:return Rs(t,l,l.type,l.pendingProps,n);case 19:return qs(t,l,n);case 31:return Jm(t,l,n);case 22:return Ds(t,l,n,l.pendingProps);case 24:return yn(l),a=pt(et),t===null?(e=of(),e===null&&(e=j,u=ff(),e.pooledCache=u,u.refCount++,u!==null&&(e.pooledCacheLanes|=n),e=u),l.memoizedState={parent:a,cache:e},sf(l),Ul(l,et,e)):(t.lanes&n&&(vc(t,l),wa(l,null,null,n),Ga()),e=t.memoizedState,u=l.memoizedState,e.parent!==a?(e={parent:a,cache:a},l.memoizedState=e,l.lanes===0&&(l.memoizedState=l.updateQueue.baseState=e),Ul(l,et,a)):(a=u.cache,Ul(l,et,a),a!==e.cache&&pc(l,[et],n,!0))),dt(t,l,l.pendingProps.children,n),l.child;case 29:throw l.pendingProps}throw Error(g(156,l.tag))}function rl(t){t.flags|=4}function Qi(t,l,n,a,e){if((l=(t.mode&32)!==0)&&(l=!1),l){if(t.flags|=16777216,(e&335544128)===e)if(t.stateNode.complete)t.flags|=8192;else if(ud())t.flags|=8192;else throw mn=hu,rf}else t.flags&=-16777217}function b0(t,l){if(l.type!=="stylesheet"||l.state.loading&4)t.flags&=-16777217;else if(t.flags|=16777216,!Cd(l))if(ud())t.flags|=8192;else throw mn=hu,rf}function Ye(t,l){l!==null&&(t.flags|=4),t.flags&16384&&(l=t.tag!==22?ir():536870912,t.lanes|=l,ua|=l)}function Aa(t,l){if(!H)switch(t.tailMode){case"hidden":l=t.tail;for(var n=null;l!==null;)l.alternate!==null&&(n=l),l=l.sibling;n===null?t.tail=null:n.sibling=null;break;case"collapsed":n=t.tail;for(var a=null;n!==null;)n.alternate!==null&&(a=n),n=n.sibling;a===null?l||t.tail===null?t.tail=null:t.tail.sibling=null:a.sibling=null}}function K(t){var l=t.alternate!==null&&t.alternate.child===t.child,n=0,a=0;if(l)for(var e=t.child;e!==null;)n|=e.lanes|e.childLanes,a|=e.subtreeFlags&65011712,a|=e.flags&65011712,e.return=t,e=e.sibling;else for(e=t.child;e!==null;)n|=e.lanes|e.childLanes,a|=e.subtreeFlags,a|=e.flags,e.return=t,e=e.sibling;return t.subtreeFlags|=a,t.childLanes=n,l}function $m(t,l,n){var a=l.pendingProps;switch(cf(l),l.tag){case 16:case 15:case 0:case 11:case 7:case 8:case 12:case 9:case 14:return K(l),null;case 1:return K(l),null;case 3:return n=l.stateNode,a=null,t!==null&&(a=t.memoizedState.cache),l.memoizedState.cache!==a&&(l.flags|=2048),Sl(et),Pn(),n.pendingContext&&(n.context=n.pendingContext,n.pendingContext=null),(t===null||t.child===null)&&(Nn(l)?rl(l):t===null||t.memoizedState.isDehydrated&&!(l.flags&256)||(l.flags|=1024,Mi())),K(l),null;case 26:var e=l.type,u=l.memoizedState;return t===null?(rl(l),u!==null?(K(l),b0(l,u)):(K(l),Qi(l,e,null,a,n))):u?u!==t.memoizedState?(rl(l),K(l),b0(l,u)):(K(l),l.flags&=-16777217):(t=t.memoizedProps,t!==a&&rl(l),K(l),Qi(l,e,t,a,n)),null;case 27:if(cu(l),n=jl.current,e=l.type,t!==null&&l.stateNode!=null)t.memoizedProps!==a&&rl(l);else{if(!a){if(l.stateNode===null)throw Error(g(166));return K(l),null}t=ul.current,Nn(l)?Jo(l,t):(t=Ad(e,a,n),l.stateNode=t,rl(l))}return K(l),null;case 5:if(cu(l),e=l.type,t!==null&&l.stateNode!=null)t.memoizedProps!==a&&rl(l);else{if(!a){if(l.stateNode===null)throw Error(g(166));return K(l),null}if(u=ul.current,Nn(l))Jo(l,u);else{var i=Cu(jl.current);switch(u){case 1:u=i.createElementNS("http://www.w3.org/2000/svg",e);break;case 2:u=i.createElementNS("http://www.w3.org/1998/Math/MathML",e);break;default:switch(e){case"svg":u=i.createElementNS("http://www.w3.org/2000/svg",e);break;case"math":u=i.createElementNS("http://www.w3.org/1998/Math/MathML",e);break;case"script":u=i.createElement("div"),u.innerHTML="<script><\/script>",u=u.removeChild(u.firstChild);break;case"select":u=typeof a.is=="string"?i.createElement("select",{is:a.is}):i.createElement("select"),a.multiple?u.multiple=!0:a.size&&(u.size=a.size);break;default:u=typeof a.is=="string"?i.createElement(e,{is:a.is}):i.createElement(e)}}u[mt]=l,u[Ot]=a;t:for(i=l.child;i!==null;){if(i.tag===5||i.tag===6)u.appendChild(i.stateNode);else if(i.tag!==4&&i.tag!==27&&i.child!==null){i.child.return=i,i=i.child;continue}if(i===l)break t;for(;i.sibling===null;){if(i.return===null||i.return===l)break t;i=i.return}i.sibling.return=i.return,i=i.sibling}l.stateNode=u;t:switch(yt(u,e,a),e){case"button":case"input":case"select":case"textarea":a=!!a.autoFocus;break t;case"img":a=!0;break t;default:a=!1}a&&rl(l)}}return K(l),Qi(l,l.type,t===null?null:t.memoizedProps,l.pendingProps,n),null;case 6:if(t&&l.stateNode!=null)t.memoizedProps!==a&&rl(l);else{if(typeof a!="string"&&l.stateNode===null)throw Error(g(166));if(t=jl.current,Nn(l)){if(t=l.stateNode,n=l.memoizedProps,a=null,e=ht,e!==null)switch(e.tag){case 27:case 5:a=e.memoizedProps}t[mt]=l,t=!!(t.nodeValue===n||a!==null&&a.suppressHydrationWarning===!0||xd(t.nodeValue,n)),t||Il(l,!0)}else t=Cu(t).createTextNode(a),t[mt]=l,l.stateNode=t}return K(l),null;case 31:if(n=l.memoizedState,t===null||t.memoizedState!==null){if(a=Nn(l),n!==null){if(t===null){if(!a)throw Error(g(318));if(t=l.memoizedState,t=t!==null?t.dehydrated:null,!t)throw Error(g(557));t[mt]=l}else pn(),!(l.flags&128)&&(l.memoizedState=null),l.flags|=4;K(l),t=!1}else n=Mi(),t!==null&&t.memoizedState!==null&&(t.memoizedState.hydrationErrors=n),t=!0;if(!t)return l.flags&256?(Nt(l),l):(Nt(l),null);if(l.flags&128)throw Error(g(558))}return K(l),null;case 13:if(a=l.memoizedState,t===null||t.memoizedState!==null&&t.memoizedState.dehydrated!==null){if(e=Nn(l),a!==null&&a.dehydrated!==null){if(t===null){if(!e)throw Error(g(318));if(e=l.memoizedState,e=e!==null?e.dehydrated:null,!e)throw Error(g(317));e[mt]=l}else pn(),!(l.flags&128)&&(l.memoizedState=null),l.flags|=4;K(l),e=!1}else e=Mi(),t!==null&&t.memoizedState!==null&&(t.memoizedState.hydrationErrors=e),e=!0;if(!e)return l.flags&256?(Nt(l),l):(Nt(l),null)}return Nt(l),l.flags&128?(l.lanes=n,l):(n=a!==null,t=t!==null&&t.memoizedState!==null,n&&(a=l.child,e=null,a.alternate!==null&&a.alternate.memoizedState!==null&&a.alternate.memoizedState.cachePool!==null&&(e=a.alternate.memoizedState.cachePool.pool),u=null,a.memoizedState!==null&&a.memoizedState.cachePool!==null&&(u=a.memoizedState.cachePool.pool),u!==e&&(a.flags|=2048)),n!==t&&n&&(l.child.flags|=8192),Ye(l,l.updateQueue),K(l),null);case 4:return Pn(),t===null&&qf(l.stateNode.containerInfo),K(l),null;case 10:return Sl(l.type),K(l),null;case 19:if(rt(tt),a=l.memoizedState,a===null)return K(l),null;if(e=(l.flags&128)!==0,u=a.rendering,u===null)if(e)Aa(a,!1);else{if(P!==0||t!==null&&t.flags&128)for(t=l.child;t!==null;){if(u=yu(t),u!==null){for(l.flags|=128,Aa(a,!1),t=u.updateQueue,l.updateQueue=t,Ye(l,t),l.subtreeFlags=0,t=n,n=l.child;n!==null;)Br(n,t),n=n.sibling;return Z(tt,tt.current&1|2),H&&hl(l,a.treeForkCount),l.child}t=t.sibling}a.tail!==null&&Ut()>Eu&&(l.flags|=128,e=!0,Aa(a,!1),l.lanes=4194304)}else{if(!e)if(t=yu(u),t!==null){if(l.flags|=128,e=!0,t=t.updateQueue,l.updateQueue=t,Ye(l,t),Aa(a,!0),a.tail===null&&a.tailMode==="hidden"&&!u.alternate&&!H)return K(l),null}else 2*Ut()-a.renderingStartTime>Eu&&n!==536870912&&(l.flags|=128,e=!0,Aa(a,!1),l.lanes=4194304);a.isBackwards?(u.sibling=l.child,l.child=u):(t=a.last,t!==null?t.sibling=u:l.child=u,a.last=u)}return a.tail!==null?(t=a.tail,a.rendering=t,a.tail=t.sibling,a.renderingStartTime=Ut(),t.sibling=null,n=tt.current,Z(tt,e?n&1|2:n&1),H&&hl(l,a.treeForkCount),t):(K(l),null);case 22:case 23:return Nt(l),df(),a=l.memoizedState!==null,t!==null?t.memoizedState!==null!==a&&(l.flags|=8192):a&&(l.flags|=8192),a?n&536870912&&!(l.flags&128)&&(K(l),l.subtreeFlags&6&&(l.flags|=8192)):K(l),n=l.updateQueue,n!==null&&Ye(l,n.retryQueue),n=null,t!==null&&t.memoizedState!==null&&t.memoizedState.cachePool!==null&&(n=t.memoizedState.cachePool.pool),a=null,l.memoizedState!==null&&l.memoizedState.cachePool!==null&&(a=l.memoizedState.cachePool.pool),a!==n&&(l.flags|=2048),t!==null&&rt(dn),null;case 24:return n=null,t!==null&&(n=t.memoizedState.cache),l.memoizedState.cache!==n&&(l.flags|=2048),Sl(et),K(l),null;case 25:return null;case 30:return null}throw Error(g(156,l.tag))}function Fm(t,l){switch(cf(l),l.tag){case 1:return t=l.flags,t&65536?(l.flags=t&-65537|128,l):null;case 3:return Sl(et),Pn(),t=l.flags,t&65536&&!(t&128)?(l.flags=t&-65537|128,l):null;case 26:case 27:case 5:return cu(l),null;case 31:if(l.memoizedState!==null){if(Nt(l),l.alternate===null)throw Error(g(340));pn()}return t=l.flags,t&65536?(l.flags=t&-65537|128,l):null;case 13:if(Nt(l),t=l.memoizedState,t!==null&&t.dehydrated!==null){if(l.alternate===null)throw Error(g(340));pn()}return t=l.flags,t&65536?(l.flags=t&-65537|128,l):null;case 19:return rt(tt),null;case 4:return Pn(),null;case 10:return Sl(l.type),null;case 22:case 23:return Nt(l),df(),t!==null&&rt(dn),t=l.flags,t&65536?(l.flags=t&-65537|128,l):null;case 24:return Sl(et),null;case 25:return null;default:return null}}function Bs(t,l){switch(cf(l),l.tag){case 3:Sl(et),Pn();break;case 26:case 27:case 5:cu(l);break;case 4:Pn();break;case 31:l.memoizedState!==null&&Nt(l);break;case 13:Nt(l);break;case 19:rt(tt);break;case 10:Sl(l.type);break;case 22:case 23:Nt(l),df(),t!==null&&rt(dn);break;case 24:Sl(et)}}function pe(t,l){try{var n=l.updateQueue,a=n!==null?n.lastEffect:null;if(a!==null){var e=a.next;n=e;do{if((n.tag&t)===t){a=void 0;var u=n.create,i=n.inst;a=u(),i.destroy=a}n=n.next}while(n!==e)}}catch(c){G(l,l.return,c)}}function Pl(t,l,n){try{var a=l.updateQueue,e=a!==null?a.lastEffect:null;if(e!==null){var u=e.next;a=u;do{if((a.tag&t)===t){var i=a.inst,c=i.destroy;if(c!==void 0){i.destroy=void 0,e=l;var f=n,m=c;try{m()}catch(y){G(e,f,y)}}}a=a.next}while(a!==u)}}catch(y){G(l,l.return,y)}}function Ys(t){var l=t.updateQueue;if(l!==null){var n=t.stateNode;try{Kr(l,n)}catch(a){G(t,t.return,a)}}}function Qs(t,l,n){n.props=bn(t.type,t.memoizedProps),n.state=t.memoizedState;try{n.componentWillUnmount()}catch(a){G(t,l,a)}}function ja(t,l){try{var n=t.ref;if(n!==null){switch(t.tag){case 26:case 27:case 5:var a=t.stateNode;break;case 30:a=t.stateNode;break;default:a=t.stateNode}typeof n=="function"?t.refCleanup=n(a):n.current=a}}catch(e){G(t,l,e)}}function el(t,l){var n=t.ref,a=t.refCleanup;if(n!==null)if(typeof a=="function")try{a()}catch(e){G(t,l,e)}finally{t.refCleanup=null,t=t.alternate,t!=null&&(t.refCleanup=null)}else if(typeof n=="function")try{n(null)}catch(e){G(t,l,e)}else n.current=null}function Gs(t){var l=t.type,n=t.memoizedProps,a=t.stateNode;try{t:switch(l){case"button":case"input":case"select":case"textarea":n.autoFocus&&a.focus();break t;case"img":n.src?a.src=n.src:n.srcSet&&(a.srcset=n.srcSet)}}catch(e){G(t,t.return,e)}}function Gi(t,l,n){try{var a=t.stateNode;vh(a,t.type,n,l),a[Ot]=l}catch(e){G(t,t.return,e)}}function ws(t){return t.tag===5||t.tag===3||t.tag===26||t.tag===27&&nn(t.type)||t.tag===4}function wi(t){t:for(;;){for(;t.sibling===null;){if(t.return===null||ws(t.return))return null;t=t.return}for(t.sibling.return=t.return,t=t.sibling;t.tag!==5&&t.tag!==6&&t.tag!==18;){if(t.tag===27&&nn(t.type)||t.flags&2||t.child===null||t.tag===4)continue t;t.child.return=t,t=t.child}if(!(t.flags&2))return t.stateNode}}function Cc(t,l,n){var a=t.tag;if(a===5||a===6)t=t.stateNode,l?(n.nodeType===9?n.body:n.nodeName==="HTML"?n.ownerDocument.body:n).insertBefore(t,l):(l=n.nodeType===9?n.body:n.nodeName==="HTML"?n.ownerDocument.body:n,l.appendChild(t),n=n._reactRootContainer,n!=null||l.onclick!==null||(l.onclick=vl));else if(a!==4&&(a===27&&nn(t.type)&&(n=t.stateNode,l=null),t=t.child,t!==null))for(Cc(t,l,n),t=t.sibling;t!==null;)Cc(t,l,n),t=t.sibling}function xu(t,l,n){var a=t.tag;if(a===5||a===6)t=t.stateNode,l?n.insertBefore(t,l):n.appendChild(t);else if(a!==4&&(a===27&&nn(t.type)&&(n=t.stateNode),t=t.child,t!==null))for(xu(t,l,n),t=t.sibling;t!==null;)xu(t,l,n),t=t.sibling}function Xs(t){var l=t.stateNode,n=t.memoizedProps;try{for(var a=t.type,e=l.attributes;e.length;)l.removeAttributeNode(e[0]);yt(l,a,n),l[mt]=t,l[Ot]=n}catch(u){G(t,t.return,u)}}var pl=!1,at=!1,Xi=!1,S0=typeof WeakSet=="function"?WeakSet:Set,ft=null;function Im(t,l){if(t=t.containerInfo,Hc=Du,t=Cr(t),lf(t)){if("selectionStart"in t)var n={start:t.selectionStart,end:t.selectionEnd};else t:{n=(n=t.ownerDocument)&&n.defaultView||window;var a=n.getSelection&&n.getSelection();if(a&&a.rangeCount!==0){n=a.anchorNode;var e=a.anchorOffset,u=a.focusNode;a=a.focusOffset;try{n.nodeType,u.nodeType}catch{n=null;break t}var i=0,c=-1,f=-1,m=0,y=0,p=t,s=null;l:for(;;){for(var r;p!==n||e!==0&&p.nodeType!==3||(c=i+e),p!==u||a!==0&&p.nodeType!==3||(f=i+a),p.nodeType===3&&(i+=p.nodeValue.length),(r=p.firstChild)!==null;)s=p,p=r;for(;;){if(p===t)break l;if(s===n&&++m===e&&(c=i),s===u&&++y===a&&(f=i),(r=p.nextSibling)!==null)break;p=s,s=p.parentNode}p=r}n=c===-1||f===-1?null:{start:c,end:f}}else n=null}n=n||{start:0,end:0}}else n=null;for(Bc={focusedElem:t,selectionRange:n},Du=!1,ft=l;ft!==null;)if(l=ft,t=l.child,(l.subtreeFlags&1028)!==0&&t!==null)t.return=l,ft=t;else for(;ft!==null;){switch(l=ft,u=l.alternate,t=l.flags,l.tag){case 0:if(t&4&&(t=l.updateQueue,t=t!==null?t.events:null,t!==null))for(n=0;n<t.length;n++)e=t[n],e.ref.impl=e.nextImpl;break;case 11:case 15:break;case 1:if(t&1024&&u!==null){t=void 0,n=l,e=u.memoizedProps,u=u.memoizedState,a=n.stateNode;try{var b=bn(n.type,e);t=a.getSnapshotBeforeUpdate(b,u),a.__reactInternalSnapshotBeforeUpdate=t}catch(S){G(n,n.return,S)}}break;case 3:if(t&1024){if(t=l.stateNode.containerInfo,n=t.nodeType,n===9)Qc(t);else if(n===1)switch(t.nodeName){case"HEAD":case"HTML":case"BODY":Qc(t);break;default:t.textContent=""}}break;case 5:case 26:case 27:case 6:case 4:case 17:break;default:if(t&1024)throw Error(g(163))}if(t=l.sibling,t!==null){t.return=l.return,ft=t;break}ft=l.return}}function js(t,l,n){var a=n.flags;switch(n.tag){case 0:case 11:case 15:dl(t,n),a&4&&pe(5,n);break;case 1:if(dl(t,n),a&4)if(t=n.stateNode,l===null)try{t.componentDidMount()}catch(i){G(n,n.return,i)}else{var e=bn(n.type,l.memoizedProps);l=l.memoizedState;try{t.componentDidUpdate(e,l,t.__reactInternalSnapshotBeforeUpdate)}catch(i){G(n,n.return,i)}}a&64&&Ys(n),a&512&&ja(n,n.return);break;case 3:if(dl(t,n),a&64&&(t=n.updateQueue,t!==null)){if(l=null,n.child!==null)switch(n.child.tag){case 27:case 5:l=n.child.stateNode;break;case 1:l=n.child.stateNode}try{Kr(t,l)}catch(i){G(n,n.return,i)}}break;case 27:l===null&&a&4&&Xs(n);case 26:case 5:dl(t,n),l===null&&a&4&&Gs(n),a&512&&ja(n,n.return);break;case 12:dl(t,n);break;case 31:dl(t,n),a&4&&Vs(t,n);break;case 13:dl(t,n),a&4&&Ks(t,n),a&64&&(t=n.memoizedState,t!==null&&(t=t.dehydrated,t!==null&&(n=ch.bind(null,n),Ah(t,n))));break;case 22:if(a=n.memoizedState!==null||pl,!a){l=l!==null&&l.memoizedState!==null||at,e=pl;var u=at;pl=a,(at=l)&&!u?ml(t,n,(n.subtreeFlags&8772)!==0):dl(t,n),pl=e,at=u}break;case 30:break;default:dl(t,n)}}function Ls(t){var l=t.alternate;l!==null&&(t.alternate=null,Ls(l)),t.child=null,t.deletions=null,t.sibling=null,t.tag===5&&(l=t.stateNode,l!==null&&Wc(l)),t.stateNode=null,t.return=null,t.dependencies=null,t.memoizedProps=null,t.memoizedState=null,t.pendingProps=null,t.stateNode=null,t.updateQueue=null}var $=null,zt=!1;function sl(t,l,n){for(n=n.child;n!==null;)Zs(t,l,n),n=n.sibling}function Zs(t,l,n){if(qt&&typeof qt.onCommitFiberUnmount=="function")try{qt.onCommitFiberUnmount(fe,n)}catch{}switch(n.tag){case 26:at||el(n,l),sl(t,l,n),n.memoizedState?n.memoizedState.count--:n.stateNode&&(n=n.stateNode,n.parentNode.removeChild(n));break;case 27:at||el(n,l);var a=$,e=zt;nn(n.type)&&($=n.stateNode,zt=!1),sl(t,l,n),Ka(n.stateNode),$=a,zt=e;break;case 5:at||el(n,l);case 6:if(a=$,e=zt,$=null,sl(t,l,n),$=a,zt=e,$!==null)if(zt)try{($.nodeType===9?$.body:$.nodeName==="HTML"?$.ownerDocument.body:$).removeChild(n.stateNode)}catch(u){G(n,l,u)}else try{$.removeChild(n.stateNode)}catch(u){G(n,l,u)}break;case 18:$!==null&&(zt?(t=$,H0(t.nodeType===9?t.body:t.nodeName==="HTML"?t.ownerDocument.body:t,n.stateNode),oa(t)):H0($,n.stateNode));break;case 4:a=$,e=zt,$=n.stateNode.containerInfo,zt=!0,sl(t,l,n),$=a,zt=e;break;case 0:case 11:case 14:case 15:Pl(2,n,l),at||Pl(4,n,l),sl(t,l,n);break;case 1:at||(el(n,l),a=n.stateNode,typeof a.componentWillUnmount=="function"&&Qs(n,l,a)),sl(t,l,n);break;case 21:sl(t,l,n);break;case 22:at=(a=at)||n.memoizedState!==null,sl(t,l,n),at=a;break;default:sl(t,l,n)}}function Vs(t,l){if(l.memoizedState===null&&(t=l.alternate,t!==null&&(t=t.memoizedState,t!==null))){t=t.dehydrated;try{oa(t)}catch(n){G(l,l.return,n)}}}function Ks(t,l){if(l.memoizedState===null&&(t=l.alternate,t!==null&&(t=t.memoizedState,t!==null&&(t=t.dehydrated,t!==null))))try{oa(t)}catch(n){G(l,l.return,n)}}function Pm(t){switch(t.tag){case 31:case 13:case 19:var l=t.stateNode;return l===null&&(l=t.stateNode=new S0),l;case 22:return t=t.stateNode,l=t._retryCache,l===null&&(l=t._retryCache=new S0),l;default:throw Error(g(435,t.tag))}}function Qe(t,l){var n=Pm(t);l.forEach(function(a){if(!n.has(a)){n.add(a);var e=fh.bind(null,t,a);a.then(e,e)}})}function Et(t,l){var n=l.deletions;if(n!==null)for(var a=0;a<n.length;a++){var e=n[a],u=t,i=l,c=i;t:for(;c!==null;){switch(c.tag){case 27:if(nn(c.type)){$=c.stateNode,zt=!1;break t}break;case 5:$=c.stateNode,zt=!1;break t;case 3:case 4:$=c.stateNode.containerInfo,zt=!0;break t}c=c.return}if($===null)throw Error(g(160));Zs(u,i,e),$=null,zt=!1,u=e.alternate,u!==null&&(u.return=null),e.return=null}if(l.subtreeFlags&13886)for(l=l.child;l!==null;)ks(l,t),l=l.sibling}var Pt=null;function ks(t,l){var n=t.alternate,a=t.flags;switch(t.tag){case 0:case 11:case 14:case 15:Et(l,t),Tt(t),a&4&&(Pl(3,t,t.return),pe(3,t),Pl(5,t,t.return));break;case 1:Et(l,t),Tt(t),a&512&&(at||n===null||el(n,n.return)),a&64&&pl&&(t=t.updateQueue,t!==null&&(a=t.callbacks,a!==null&&(n=t.shared.hiddenCallbacks,t.shared.hiddenCallbacks=n===null?a:n.concat(a))));break;case 26:var e=Pt;if(Et(l,t),Tt(t),a&512&&(at||n===null||el(n,n.return)),a&4){var u=n!==null?n.memoizedState:null;if(a=t.memoizedState,n===null)if(a===null)if(t.stateNode===null){t:{a=t.type,n=t.memoizedProps,e=e.ownerDocument||e;l:switch(a){case"title":u=e.getElementsByTagName("title")[0],(!u||u[se]||u[mt]||u.namespaceURI==="http://www.w3.org/2000/svg"||u.hasAttribute("itemprop"))&&(u=e.createElement(a),e.head.insertBefore(u,e.querySelector("head > title"))),yt(u,a,n),u[mt]=t,ot(u),a=u;break t;case"link":var i=j0("link","href",e).get(a+(n.href||""));if(i){for(var c=0;c<i.length;c++)if(u=i[c],u.getAttribute("href")===(n.href==null||n.href===""?null:n.href)&&u.getAttribute("rel")===(n.rel==null?null:n.rel)&&u.getAttribute("title")===(n.title==null?null:n.title)&&u.getAttribute("crossorigin")===(n.crossOrigin==null?null:n.crossOrigin)){i.splice(c,1);break l}}u=e.createElement(a),yt(u,a,n),e.head.appendChild(u);break;case"meta":if(i=j0("meta","content",e).get(a+(n.content||""))){for(c=0;c<i.length;c++)if(u=i[c],u.getAttribute("content")===(n.content==null?null:""+n.content)&&u.getAttribute("name")===(n.name==null?null:n.name)&&u.getAttribute("property")===(n.property==null?null:n.property)&&u.getAttribute("http-equiv")===(n.httpEquiv==null?null:n.httpEquiv)&&u.getAttribute("charset")===(n.charSet==null?null:n.charSet)){i.splice(c,1);break l}}u=e.createElement(a),yt(u,a,n),e.head.appendChild(u);break;default:throw Error(g(468,a))}u[mt]=t,ot(u),a=u}t.stateNode=a}else L0(e,t.type,t.stateNode);else t.stateNode=X0(e,a,t.memoizedProps);else u!==a?(u===null?n.stateNode!==null&&(n=n.stateNode,n.parentNode.removeChild(n)):u.count--,a===null?L0(e,t.type,t.stateNode):X0(e,a,t.memoizedProps)):a===null&&t.stateNode!==null&&Gi(t,t.memoizedProps,n.memoizedProps)}break;case 27:Et(l,t),Tt(t),a&512&&(at||n===null||el(n,n.return)),n!==null&&a&4&&Gi(t,t.memoizedProps,n.memoizedProps);break;case 5:if(Et(l,t),Tt(t),a&512&&(at||n===null||el(n,n.return)),t.flags&32){e=t.stateNode;try{la(e,"")}catch(b){G(t,t.return,b)}}a&4&&t.stateNode!=null&&(e=t.memoizedProps,Gi(t,e,n!==null?n.memoizedProps:e)),a&1024&&(Xi=!0);break;case 6:if(Et(l,t),Tt(t),a&4){if(t.stateNode===null)throw Error(g(162));a=t.memoizedProps,n=t.stateNode;try{n.nodeValue=a}catch(b){G(t,t.return,b)}}break;case 3:if(nu=null,e=Pt,Pt=Mu(l.containerInfo),Et(l,t),Pt=e,Tt(t),a&4&&n!==null&&n.memoizedState.isDehydrated)try{oa(l.containerInfo)}catch(b){G(t,t.return,b)}Xi&&(Xi=!1,Js(t));break;case 4:a=Pt,Pt=Mu(t.stateNode.containerInfo),Et(l,t),Tt(t),Pt=a;break;case 12:Et(l,t),Tt(t);break;case 31:Et(l,t),Tt(t),a&4&&(a=t.updateQueue,a!==null&&(t.updateQueue=null,Qe(t,a)));break;case 13:Et(l,t),Tt(t),t.child.flags&8192&&t.memoizedState!==null!=(n!==null&&n.memoizedState!==null)&&(Vu=Ut()),a&4&&(a=t.updateQueue,a!==null&&(t.updateQueue=null,Qe(t,a)));break;case 22:e=t.memoizedState!==null;var f=n!==null&&n.memoizedState!==null,m=pl,y=at;if(pl=m||e,at=y||f,Et(l,t),at=y,pl=m,Tt(t),a&8192)t:for(l=t.stateNode,l._visibility=e?l._visibility&-2:l._visibility|1,e&&(n===null||f||pl||at||on(t)),n=null,l=t;;){if(l.tag===5||l.tag===26){if(n===null){f=n=l;try{if(u=f.stateNode,e)i=u.style,typeof i.setProperty=="function"?i.setProperty("display","none","important"):i.display="none";else{c=f.stateNode;var p=f.memoizedProps.style,s=p!=null&&p.hasOwnProperty("display")?p.display:null;c.style.display=s==null||typeof s=="boolean"?"":(""+s).trim()}}catch(b){G(f,f.return,b)}}}else if(l.tag===6){if(n===null){f=l;try{f.stateNode.nodeValue=e?"":f.memoizedProps}catch(b){G(f,f.return,b)}}}else if(l.tag===18){if(n===null){f=l;try{var r=f.stateNode;e?B0(r,!0):B0(f.stateNode,!1)}catch(b){G(f,f.return,b)}}}else if((l.tag!==22&&l.tag!==23||l.memoizedState===null||l===t)&&l.child!==null){l.child.return=l,l=l.child;continue}if(l===t)break t;for(;l.sibling===null;){if(l.return===null||l.return===t)break t;n===l&&(n=null),l=l.return}n===l&&(n=null),l.sibling.return=l.return,l=l.sibling}a&4&&(a=t.updateQueue,a!==null&&(n=a.retryQueue,n!==null&&(a.retryQueue=null,Qe(t,n))));break;case 19:Et(l,t),Tt(t),a&4&&(a=t.updateQueue,a!==null&&(t.updateQueue=null,Qe(t,a)));break;case 30:break;case 21:break;default:Et(l,t),Tt(t)}}function Tt(t){var l=t.flags;if(l&2){try{for(var n,a=t.return;a!==null;){if(ws(a)){n=a;break}a=a.return}if(n==null)throw Error(g(160));switch(n.tag){case 27:var e=n.stateNode,u=wi(t);xu(t,u,e);break;case 5:var i=n.stateNode;n.flags&32&&(la(i,""),n.flags&=-33);var c=wi(t);xu(t,c,i);break;case 3:case 4:var f=n.stateNode.containerInfo,m=wi(t);Cc(t,m,f);break;default:throw Error(g(161))}}catch(y){G(t,t.return,y)}t.flags&=-3}l&4096&&(t.flags&=-4097)}function Js(t){if(t.subtreeFlags&1024)for(t=t.child;t!==null;){var l=t;Js(l),l.tag===5&&l.flags&1024&&l.stateNode.reset(),t=t.sibling}}function dl(t,l){if(l.subtreeFlags&8772)for(l=l.child;l!==null;)js(t,l.alternate,l),l=l.sibling}function on(t){for(t=t.child;t!==null;){var l=t;switch(l.tag){case 0:case 11:case 14:case 15:Pl(4,l,l.return),on(l);break;case 1:el(l,l.return);var n=l.stateNode;typeof n.componentWillUnmount=="function"&&Qs(l,l.return,n),on(l);break;case 27:Ka(l.stateNode);case 26:case 5:el(l,l.return),on(l);break;case 22:l.memoizedState===null&&on(l);break;case 30:on(l);break;default:on(l)}t=t.sibling}}function ml(t,l,n){for(n=n&&(l.subtreeFlags&8772)!==0,l=l.child;l!==null;){var a=l.alternate,e=t,u=l,i=u.flags;switch(u.tag){case 0:case 11:case 15:ml(e,u,n),pe(4,u);break;case 1:if(ml(e,u,n),a=u,e=a.stateNode,typeof e.componentDidMount=="function")try{e.componentDidMount()}catch(m){G(a,a.return,m)}if(a=u,e=a.updateQueue,e!==null){var c=a.stateNode;try{var f=e.shared.hiddenCallbacks;if(f!==null)for(e.shared.hiddenCallbacks=null,e=0;e<f.length;e++)Vr(f[e],c)}catch(m){G(a,a.return,m)}}n&&i&64&&Ys(u),ja(u,u.return);break;case 27:Xs(u);case 26:case 5:ml(e,u,n),n&&a===null&&i&4&&Gs(u),ja(u,u.return);break;case 12:ml(e,u,n);break;case 31:ml(e,u,n),n&&i&4&&Vs(e,u);break;case 13:ml(e,u,n),n&&i&4&&Ks(e,u);break;case 22:u.memoizedState===null&&ml(e,u,n),ja(u,u.return);break;case 30:break;default:ml(e,u,n)}l=l.sibling}}function Cf(t,l){var n=null;t!==null&&t.memoizedState!==null&&t.memoizedState.cachePool!==null&&(n=t.memoizedState.cachePool.pool),t=null,l.memoizedState!==null&&l.memoizedState.cachePool!==null&&(t=l.memoizedState.cachePool.pool),t!==n&&(t!=null&&t.refCount++,n!=null&&me(n))}function Mf(t,l){t=null,l.alternate!==null&&(t=l.alternate.memoizedState.cache),l=l.memoizedState.cache,l!==t&&(l.refCount++,t!=null&&me(t))}function It(t,l,n,a){if(l.subtreeFlags&10256)for(l=l.child;l!==null;)Ws(t,l,n,a),l=l.sibling}function Ws(t,l,n,a){var e=l.flags;switch(l.tag){case 0:case 11:case 15:It(t,l,n,a),e&2048&&pe(9,l);break;case 1:It(t,l,n,a);break;case 3:It(t,l,n,a),e&2048&&(t=null,l.alternate!==null&&(t=l.alternate.memoizedState.cache),l=l.memoizedState.cache,l!==t&&(l.refCount++,t!=null&&me(t)));break;case 12:if(e&2048){It(t,l,n,a),t=l.stateNode;try{var u=l.memoizedProps,i=u.id,c=u.onPostCommit;typeof c=="function"&&c(i,l.alternate===null?"mount":"update",t.passiveEffectDuration,-0)}catch(f){G(l,l.return,f)}}else It(t,l,n,a);break;case 31:It(t,l,n,a);break;case 13:It(t,l,n,a);break;case 23:break;case 22:u=l.stateNode,i=l.alternate,l.memoizedState!==null?u._visibility&2?It(t,l,n,a):La(t,l):u._visibility&2?It(t,l,n,a):(u._visibility|=2,Dn(t,l,n,a,(l.subtreeFlags&10256)!==0||!1)),e&2048&&Cf(i,l);break;case 24:It(t,l,n,a),e&2048&&Mf(l.alternate,l);break;default:It(t,l,n,a)}}function Dn(t,l,n,a,e){for(e=e&&((l.subtreeFlags&10256)!==0||!1),l=l.child;l!==null;){var u=t,i=l,c=n,f=a,m=i.flags;switch(i.tag){case 0:case 11:case 15:Dn(u,i,c,f,e),pe(8,i);break;case 23:break;case 22:var y=i.stateNode;i.memoizedState!==null?y._visibility&2?Dn(u,i,c,f,e):La(u,i):(y._visibility|=2,Dn(u,i,c,f,e)),e&&m&2048&&Cf(i.alternate,i);break;case 24:Dn(u,i,c,f,e),e&&m&2048&&Mf(i.alternate,i);break;default:Dn(u,i,c,f,e)}l=l.sibling}}function La(t,l){if(l.subtreeFlags&10256)for(l=l.child;l!==null;){var n=t,a=l,e=a.flags;switch(a.tag){case 22:La(n,a),e&2048&&Cf(a.alternate,a);break;case 24:La(n,a),e&2048&&Mf(a.alternate,a);break;default:La(n,a)}l=l.sibling}}var Ua=8192;function Rn(t,l,n){if(t.subtreeFlags&Ua)for(t=t.child;t!==null;)$s(t,l,n),t=t.sibling}function $s(t,l,n){switch(t.tag){case 26:Rn(t,l,n),t.flags&Ua&&t.memoizedState!==null&&Yh(n,Pt,t.memoizedState,t.memoizedProps);break;case 5:Rn(t,l,n);break;case 3:case 4:var a=Pt;Pt=Mu(t.stateNode.containerInfo),Rn(t,l,n),Pt=a;break;case 22:t.memoizedState===null&&(a=t.alternate,a!==null&&a.memoizedState!==null?(a=Ua,Ua=16777216,Rn(t,l,n),Ua=a):Rn(t,l,n));break;default:Rn(t,l,n)}}function Fs(t){var l=t.alternate;if(l!==null&&(t=l.child,t!==null)){l.child=null;do l=t.sibling,t.sibling=null,t=l;while(t!==null)}}function _a(t){var l=t.deletions;if(t.flags&16){if(l!==null)for(var n=0;n<l.length;n++){var a=l[n];ft=a,Ps(a,t)}Fs(t)}if(t.subtreeFlags&10256)for(t=t.child;t!==null;)Is(t),t=t.sibling}function Is(t){switch(t.tag){case 0:case 11:case 15:_a(t),t.flags&2048&&Pl(9,t,t.return);break;case 3:_a(t);break;case 12:_a(t);break;case 22:var l=t.stateNode;t.memoizedState!==null&&l._visibility&2&&(t.return===null||t.return.tag!==13)?(l._visibility&=-3,tu(t)):_a(t);break;default:_a(t)}}function tu(t){var l=t.deletions;if(t.flags&16){if(l!==null)for(var n=0;n<l.length;n++){var a=l[n];ft=a,Ps(a,t)}Fs(t)}for(t=t.child;t!==null;){switch(l=t,l.tag){case 0:case 11:case 15:Pl(8,l,l.return),tu(l);break;case 22:n=l.stateNode,n._visibility&2&&(n._visibility&=-3,tu(l));break;default:tu(l)}t=t.sibling}}function Ps(t,l){for(;ft!==null;){var n=ft;switch(n.tag){case 0:case 11:case 15:Pl(8,n,l);break;case 23:case 22:if(n.memoizedState!==null&&n.memoizedState.cachePool!==null){var a=n.memoizedState.cachePool.pool;a!=null&&a.refCount++}break;case 24:me(n.memoizedState.cache)}if(a=n.child,a!==null)a.return=n,ft=a;else t:for(n=t;ft!==null;){a=ft;var e=a.sibling,u=a.return;if(Ls(a),a===n){ft=null;break t}if(e!==null){e.return=u,ft=e;break t}ft=u}}}var th={getCacheForType:function(t){var l=pt(et),n=l.data.get(t);return n===void 0&&(n=t(),l.data.set(t,n)),n},cacheSignal:function(){return pt(et).controller.signal}},lh=typeof WeakMap=="function"?WeakMap:Map,B=0,j=null,U=null,q=0,Q=0,Mt=null,Gl=!1,ha=!1,Nf=!1,_l=0,P=0,tn=0,hn=0,Rf=0,Dt=0,ua=0,Za=null,At=null,Mc=!1,Vu=0,td=0,Eu=1/0,Tu=null,Kl=null,it=0,kl=null,ia=null,xl=0,Nc=0,Rc=null,ld=null,Va=0,Dc=null;function Bt(){return B&2&&q!==0?q&-q:O.T!==null?Uf():rr()}function nd(){if(Dt===0)if(!(q&536870912)||H){var t=Ce;Ce<<=1,!(Ce&3932160)&&(Ce=262144),Dt=t}else Dt=536870912;return t=Qt.current,t!==null&&(t.flags|=32),Dt}function _t(t,l,n){(t===j&&(Q===2||Q===9)||t.cancelPendingCommit!==null)&&(ca(t,0),wl(t,q,Dt,!1)),re(t,n),(!(B&2)||t!==j)&&(t===j&&(!(B&2)&&(hn|=n),P===4&&wl(t,q,Dt,!1)),cl(t))}function ad(t,l,n){if(B&6)throw Error(g(327));var a=!n&&(l&127)===0&&(l&t.expiredLanes)===0||oe(t,l),e=a?eh(t,l):ji(t,l,!0),u=a;do{if(e===0){ha&&!a&&wl(t,l,0,!1);break}else{if(n=t.current.alternate,u&&!nh(n)){e=ji(t,l,!1),u=!1;continue}if(e===2){if(u=l,t.errorRecoveryDisabledLanes&u)var i=0;else i=t.pendingLanes&-536870913,i=i!==0?i:i&536870912?536870912:0;if(i!==0){l=i;t:{var c=t;e=Za;var f=c.current.memoizedState.isDehydrated;if(f&&(ca(c,i).flags|=256),i=ji(c,i,!1),i!==2){if(Nf&&!f){c.errorRecoveryDisabledLanes|=u,hn|=u,e=4;break t}u=At,At=e,u!==null&&(At===null?At=u:At.push.apply(At,u))}e=i}if(u=!1,e!==2)continue}}if(e===1){ca(t,0),wl(t,l,0,!0);break}t:{switch(a=t,u=e,u){case 0:case 1:throw Error(g(345));case 4:if((l&4194048)!==l)break;case 6:wl(a,l,Dt,!Gl);break t;case 2:At=null;break;case 3:case 5:break;default:throw Error(g(329))}if((l&62914560)===l&&(e=Vu+300-Ut(),10<e)){if(wl(a,l,Dt,!Gl),qu(a,0,!0)!==0)break t;xl=l,a.timeoutHandle=Td(x0.bind(null,a,n,At,Tu,Mc,l,Dt,hn,ua,Gl,u,"Throttled",-0,0),e);break t}x0(a,n,At,Tu,Mc,l,Dt,hn,ua,Gl,u,null,-0,0)}}break}while(!0);cl(t)}function x0(t,l,n,a,e,u,i,c,f,m,y,p,s,r){if(t.timeoutHandle=-1,p=l.subtreeFlags,p&8192||(p&16785408)===16785408){p={stylesheets:null,count:0,imgCount:0,imgBytes:0,suspenseyImages:[],waitingForImages:!0,waitingForViewTransition:!1,unsuspend:vl},$s(l,u,p);var b=(u&62914560)===u?Vu-Ut():(u&4194048)===u?td-Ut():0;if(b=Qh(p,b),b!==null){xl=u,t.cancelPendingCommit=b(T0.bind(null,t,l,u,n,a,e,i,c,f,y,p,null,s,r)),wl(t,u,i,!m);return}}T0(t,l,u,n,a,e,i,c,f)}function nh(t){for(var l=t;;){var n=l.tag;if((n===0||n===11||n===15)&&l.flags&16384&&(n=l.updateQueue,n!==null&&(n=n.stores,n!==null)))for(var a=0;a<n.length;a++){var e=n[a],u=e.getSnapshot;e=e.value;try{if(!Yt(u(),e))return!1}catch{return!1}}if(n=l.child,l.subtreeFlags&16384&&n!==null)n.return=l,l=n;else{if(l===t)break;for(;l.sibling===null;){if(l.return===null||l.return===t)return!0;l=l.return}l.sibling.return=l.return,l=l.sibling}}return!0}function wl(t,l,n,a){l&=~Rf,l&=~hn,t.suspendedLanes|=l,t.pingedLanes&=~l,a&&(t.warmLanes|=l),a=t.expirationTimes;for(var e=l;0<e;){var u=31-Ht(e),i=1<<u;a[u]=-1,e&=~i}n!==0&&cr(t,n,l)}function Ku(){return B&6?!0:(ye(0,!1),!1)}function Df(){if(U!==null){if(Q===0)var t=U.return;else t=U,gl=zn=null,vf(t),$n=null,Pa=0,t=U;for(;t!==null;)Bs(t.alternate,t),t=t.return;U=null}}function ca(t,l){var n=t.timeoutHandle;n!==-1&&(t.timeoutHandle=-1,Sh(n)),n=t.cancelPendingCommit,n!==null&&(t.cancelPendingCommit=null,n()),xl=0,Df(),j=t,U=n=bl(t.current,null),q=l,Q=0,Mt=null,Gl=!1,ha=oe(t,l),Nf=!1,ua=Dt=Rf=hn=tn=P=0,At=Za=null,Mc=!1,l&8&&(l|=l&32);var a=t.entangledLanes;if(a!==0)for(t=t.entanglements,a&=l;0<a;){var e=31-Ht(a),u=1<<e;l|=t[e],a&=~u}return _l=l,Qu(),n}function ed(t,l){N=null,O.H=le,l===ma||l===wu?(l=Po(),Q=3):l===rf?(l=Po(),Q=4):Q=l===_f?8:l!==null&&typeof l=="object"&&typeof l.then=="function"?6:1,Mt=l,U===null&&(P=1,bu(t,Kt(l,t.current)))}function ud(){var t=Qt.current;return t===null?!0:(q&4194048)===q?Jt===null:(q&62914560)===q||q&536870912?t===Jt:!1}function id(){var t=O.H;return O.H=le,t===null?le:t}function cd(){var t=O.A;return O.A=th,t}function zu(){P=4,Gl||(q&4194048)!==q&&Qt.current!==null||(ha=!0),!(tn&134217727)&&!(hn&134217727)||j===null||wl(j,q,Dt,!1)}function ji(t,l,n){var a=B;B|=2;var e=id(),u=cd();(j!==t||q!==l)&&(Tu=null,ca(t,l)),l=!1;var i=P;t:do try{if(Q!==0&&U!==null){var c=U,f=Mt;switch(Q){case 8:Df(),i=6;break t;case 3:case 2:case 9:case 6:Qt.current===null&&(l=!0);var m=Q;if(Q=0,Mt=null,Vn(t,c,f,m),n&&ha){i=0;break t}break;default:m=Q,Q=0,Mt=null,Vn(t,c,f,m)}}ah(),i=P;break}catch(y){ed(t,y)}while(!0);return l&&t.shellSuspendCounter++,gl=zn=null,B=a,O.H=e,O.A=u,U===null&&(j=null,q=0,Qu()),i}function ah(){for(;U!==null;)fd(U)}function eh(t,l){var n=B;B|=2;var a=id(),e=cd();j!==t||q!==l?(Tu=null,Eu=Ut()+500,ca(t,l)):ha=oe(t,l);t:do try{if(Q!==0&&U!==null){l=U;var u=Mt;l:switch(Q){case 1:Q=0,Mt=null,Vn(t,l,u,1);break;case 2:case 9:if(Io(u)){Q=0,Mt=null,E0(l);break}l=function(){Q!==2&&Q!==9||j!==t||(Q=7),cl(t)},u.then(l,l);break t;case 3:Q=7;break t;case 4:Q=5;break t;case 7:Io(u)?(Q=0,Mt=null,E0(l)):(Q=0,Mt=null,Vn(t,l,u,7));break;case 5:var i=null;switch(U.tag){case 26:i=U.memoizedState;case 5:case 27:var c=U;if(i?Cd(i):c.stateNode.complete){Q=0,Mt=null;var f=c.sibling;if(f!==null)U=f;else{var m=c.return;m!==null?(U=m,ku(m)):U=null}break l}}Q=0,Mt=null,Vn(t,l,u,5);break;case 6:Q=0,Mt=null,Vn(t,l,u,6);break;case 8:Df(),P=6;break t;default:throw Error(g(462))}}uh();break}catch(y){ed(t,y)}while(!0);return gl=zn=null,O.H=a,O.A=e,B=n,U!==null?0:(j=null,q=0,Qu(),P)}function uh(){for(;U!==null&&!C1();)fd(U)}function fd(t){var l=Hs(t.alternate,t,_l);t.memoizedProps=t.pendingProps,l===null?ku(t):U=l}function E0(t){var l=t,n=l.alternate;switch(l.tag){case 15:case 0:l=p0(n,l,l.pendingProps,l.type,void 0,q);break;case 11:l=p0(n,l,l.pendingProps,l.type.render,l.ref,q);break;case 5:vf(l);default:Bs(n,l),l=U=Br(l,_l),l=Hs(n,l,_l)}t.memoizedProps=t.pendingProps,l===null?ku(t):U=l}function Vn(t,l,n,a){gl=zn=null,vf(l),$n=null,Pa=0;var e=l.return;try{if(km(t,e,l,n,q)){P=1,bu(t,Kt(n,t.current)),U=null;return}}catch(u){if(e!==null)throw U=e,u;P=1,bu(t,Kt(n,t.current)),U=null;return}l.flags&32768?(H||a===1?t=!0:ha||q&536870912?t=!1:(Gl=t=!0,(a===2||a===9||a===3||a===6)&&(a=Qt.current,a!==null&&a.tag===13&&(a.flags|=16384))),od(l,t)):ku(l)}function ku(t){var l=t;do{if(l.flags&32768){od(l,Gl);return}t=l.return;var n=$m(l.alternate,l,_l);if(n!==null){U=n;return}if(l=l.sibling,l!==null){U=l;return}U=l=t}while(l!==null);P===0&&(P=5)}function od(t,l){do{var n=Fm(t.alternate,t);if(n!==null){n.flags&=32767,U=n;return}if(n=t.return,n!==null&&(n.flags|=32768,n.subtreeFlags=0,n.deletions=null),!l&&(t=t.sibling,t!==null)){U=t;return}U=t=n}while(t!==null);P=6,U=null}function T0(t,l,n,a,e,u,i,c,f){t.cancelPendingCommit=null;do Ju();while(it!==0);if(B&6)throw Error(g(327));if(l!==null){if(l===t.current)throw Error(g(177));if(u=l.lanes|l.childLanes,u|=nf,Q1(t,n,u,i,c,f),t===j&&(U=j=null,q=0),ia=l,kl=t,xl=n,Nc=u,Rc=e,ld=a,l.subtreeFlags&10256||l.flags&10256?(t.callbackNode=null,t.callbackPriority=0,oh(fu,function(){return hd(),null})):(t.callbackNode=null,t.callbackPriority=0),a=(l.flags&13878)!==0,l.subtreeFlags&13878||a){a=O.T,O.T=null,e=Y.p,Y.p=2,i=B,B|=4;try{Im(t,l,n)}finally{B=i,Y.p=e,O.T=a}}it=1,rd(),sd(),dd()}}function rd(){if(it===1){it=0;var t=kl,l=ia,n=(l.flags&13878)!==0;if(l.subtreeFlags&13878||n){n=O.T,O.T=null;var a=Y.p;Y.p=2;var e=B;B|=4;try{ks(l,t);var u=Bc,i=Cr(t.containerInfo),c=u.focusedElem,f=u.selectionRange;if(i!==c&&c&&c.ownerDocument&&Or(c.ownerDocument.documentElement,c)){if(f!==null&&lf(c)){var m=f.start,y=f.end;if(y===void 0&&(y=m),"selectionStart"in c)c.selectionStart=m,c.selectionEnd=Math.min(y,c.value.length);else{var p=c.ownerDocument||document,s=p&&p.defaultView||window;if(s.getSelection){var r=s.getSelection(),b=c.textContent.length,S=Math.min(f.start,b),A=f.end===void 0?S:Math.min(f.end,b);!r.extend&&S>A&&(i=A,A=S,S=i);var d=Vo(c,S),o=Vo(c,A);if(d&&o&&(r.rangeCount!==1||r.anchorNode!==d.node||r.anchorOffset!==d.offset||r.focusNode!==o.node||r.focusOffset!==o.offset)){var h=p.createRange();h.setStart(d.node,d.offset),r.removeAllRanges(),S>A?(r.addRange(h),r.extend(o.node,o.offset)):(h.setEnd(o.node,o.offset),r.addRange(h))}}}}for(p=[],r=c;r=r.parentNode;)r.nodeType===1&&p.push({element:r,left:r.scrollLeft,top:r.scrollTop});for(typeof c.focus=="function"&&c.focus(),c=0;c<p.length;c++){var v=p[c];v.element.scrollLeft=v.left,v.element.scrollTop=v.top}}Du=!!Hc,Bc=Hc=null}finally{B=e,Y.p=a,O.T=n}}t.current=l,it=2}}function sd(){if(it===2){it=0;var t=kl,l=ia,n=(l.flags&8772)!==0;if(l.subtreeFlags&8772||n){n=O.T,O.T=null;var a=Y.p;Y.p=2;var e=B;B|=4;try{js(t,l.alternate,l)}finally{B=e,Y.p=a,O.T=n}}it=3}}function dd(){if(it===4||it===3){it=0,M1();var t=kl,l=ia,n=xl,a=ld;l.subtreeFlags&10256||l.flags&10256?it=5:(it=0,ia=kl=null,md(t,t.pendingLanes));var e=t.pendingLanes;if(e===0&&(Kl=null),Jc(n),l=l.stateNode,qt&&typeof qt.onCommitFiberRoot=="function")try{qt.onCommitFiberRoot(fe,l,void 0,(l.current.flags&128)===128)}catch{}if(a!==null){l=O.T,e=Y.p,Y.p=2,O.T=null;try{for(var u=t.onRecoverableError,i=0;i<a.length;i++){var c=a[i];u(c.value,{componentStack:c.stack})}}finally{O.T=l,Y.p=e}}xl&3&&Ju(),cl(t),e=t.pendingLanes,n&261930&&e&42?t===Dc?Va++:(Va=0,Dc=t):Va=0,ye(0,!1)}}function md(t,l){(t.pooledCacheLanes&=l)===0&&(l=t.pooledCache,l!=null&&(t.pooledCache=null,me(l)))}function Ju(){return rd(),sd(),dd(),hd()}function hd(){if(it!==5)return!1;var t=kl,l=Nc;Nc=0;var n=Jc(xl),a=O.T,e=Y.p;try{Y.p=32>n?32:n,O.T=null,n=Rc,Rc=null;var u=kl,i=xl;if(it=0,ia=kl=null,xl=0,B&6)throw Error(g(331));var c=B;if(B|=4,Is(u.current),Ws(u,u.current,i,n),B=c,ye(0,!1),qt&&typeof qt.onPostCommitFiberRoot=="function")try{qt.onPostCommitFiberRoot(fe,u)}catch{}return!0}finally{Y.p=e,O.T=a,md(t,l)}}function z0(t,l,n){l=Kt(n,l),l=Ac(t.stateNode,l,2),t=Vl(t,l,2),t!==null&&(re(t,2),cl(t))}function G(t,l,n){if(t.tag===3)z0(t,t,n);else for(;l!==null;){if(l.tag===3){z0(l,t,n);break}else if(l.tag===1){var a=l.stateNode;if(typeof l.type.getDerivedStateFromError=="function"||typeof a.componentDidCatch=="function"&&(Kl===null||!Kl.has(a))){t=Kt(n,t),n=Ms(2),a=Vl(l,n,2),a!==null&&(Ns(n,a,l,t),re(a,2),cl(a));break}}l=l.return}}function Li(t,l,n){var a=t.pingCache;if(a===null){a=t.pingCache=new lh;var e=new Set;a.set(l,e)}else e=a.get(l),e===void 0&&(e=new Set,a.set(l,e));e.has(n)||(Nf=!0,e.add(n),t=ih.bind(null,t,l,n),l.then(t,t))}function ih(t,l,n){var a=t.pingCache;a!==null&&a.delete(l),t.pingedLanes|=t.suspendedLanes&n,t.warmLanes&=~n,j===t&&(q&n)===n&&(P===4||P===3&&(q&62914560)===q&&300>Ut()-Vu?!(B&2)&&ca(t,0):Rf|=n,ua===q&&(ua=0)),cl(t)}function pd(t,l){l===0&&(l=ir()),t=Tn(t,l),t!==null&&(re(t,l),cl(t))}function ch(t){var l=t.memoizedState,n=0;l!==null&&(n=l.retryLane),pd(t,n)}function fh(t,l){var n=0;switch(t.tag){case 31:case 13:var a=t.stateNode,e=t.memoizedState;e!==null&&(n=e.retryLane);break;case 19:a=t.stateNode;break;case 22:a=t.stateNode._retryCache;break;default:throw Error(g(314))}a!==null&&a.delete(l),pd(t,n)}function oh(t,l){return Kc(t,l)}var Au=null,Un=null,Uc=!1,_u=!1,Zi=!1,Xl=0;function cl(t){t!==Un&&t.next===null&&(Un===null?Au=Un=t:Un=Un.next=t),_u=!0,Uc||(Uc=!0,sh())}function ye(t,l){if(!Zi&&_u){Zi=!0;do for(var n=!1,a=Au;a!==null;){if(!l)if(t!==0){var e=a.pendingLanes;if(e===0)var u=0;else{var i=a.suspendedLanes,c=a.pingedLanes;u=(1<<31-Ht(42|t)+1)-1,u&=e&~(i&~c),u=u&201326741?u&201326741|1:u?u|2:0}u!==0&&(n=!0,A0(a,u))}else u=q,u=qu(a,a===j?u:0,a.cancelPendingCommit!==null||a.timeoutHandle!==-1),!(u&3)||oe(a,u)||(n=!0,A0(a,u));a=a.next}while(n);Zi=!1}}function rh(){yd()}function yd(){_u=Uc=!1;var t=0;Xl!==0&&bh()&&(t=Xl);for(var l=Ut(),n=null,a=Au;a!==null;){var e=a.next,u=vd(a,l);u===0?(a.next=null,n===null?Au=e:n.next=e,e===null&&(Un=n)):(n=a,(t!==0||u&3)&&(_u=!0)),a=e}it!==0&&it!==5||ye(t,!1),Xl!==0&&(Xl=0)}function vd(t,l){for(var n=t.suspendedLanes,a=t.pingedLanes,e=t.expirationTimes,u=t.pendingLanes&-62914561;0<u;){var i=31-Ht(u),c=1<<i,f=e[i];f===-1?(!(c&n)||c&a)&&(e[i]=Y1(c,l)):f<=l&&(t.expiredLanes|=c),u&=~c}if(l=j,n=q,n=qu(t,t===l?n:0,t.cancelPendingCommit!==null||t.timeoutHandle!==-1),a=t.callbackNode,n===0||t===l&&(Q===2||Q===9)||t.cancelPendingCommit!==null)return a!==null&&a!==null&&bi(a),t.callbackNode=null,t.callbackPriority=0;if(!(n&3)||oe(t,n)){if(l=n&-n,l===t.callbackPriority)return l;switch(a!==null&&bi(a),Jc(n)){case 2:case 8:n=er;break;case 32:n=fu;break;case 268435456:n=ur;break;default:n=fu}return a=gd.bind(null,t),n=Kc(n,a),t.callbackPriority=l,t.callbackNode=n,l}return a!==null&&a!==null&&bi(a),t.callbackPriority=2,t.callbackNode=null,2}function gd(t,l){if(it!==0&&it!==5)return t.callbackNode=null,t.callbackPriority=0,null;var n=t.callbackNode;if(Ju()&&t.callbackNode!==n)return null;var a=q;return a=qu(t,t===j?a:0,t.cancelPendingCommit!==null||t.timeoutHandle!==-1),a===0?null:(ad(t,a,l),vd(t,Ut()),t.callbackNode!=null&&t.callbackNode===n?gd.bind(null,t):null)}function A0(t,l){if(Ju())return null;ad(t,l,!0)}function sh(){xh(function(){B&6?Kc(ar,rh):yd()})}function Uf(){if(Xl===0){var t=na;t===0&&(t=Oe,Oe<<=1,!(Oe&261888)&&(Oe=256)),Xl=t}return Xl}function _0(t){return t==null||typeof t=="symbol"||typeof t=="boolean"?null:typeof t=="function"?t:Ve(""+t)}function O0(t,l){var n=l.ownerDocument.createElement("input");return n.name=l.name,n.value=l.value,t.id&&n.setAttribute("form",t.id),l.parentNode.insertBefore(n,l),t=new FormData(t),n.parentNode.removeChild(n),t}function dh(t,l,n,a,e){if(l==="submit"&&n&&n.stateNode===e){var u=_0((e[Ot]||null).action),i=a.submitter;i&&(l=(l=i[Ot]||null)?_0(l.formAction):i.getAttribute("formAction"),l!==null&&(u=l,i=null));var c=new Hu("action","action",null,a,e);t.push({event:c,listeners:[{instance:null,listener:function(){if(a.defaultPrevented){if(Xl!==0){var f=i?O0(e,i):new FormData(e);Tc(n,{pending:!0,data:f,method:e.method,action:u},null,f)}}else typeof u=="function"&&(c.preventDefault(),f=i?O0(e,i):new FormData(e),Tc(n,{pending:!0,data:f,method:e.method,action:u},u,f))},currentTarget:e}]})}}for(Ge=0;Ge<sc.length;Ge++)we=sc[Ge],C0=we.toLowerCase(),M0=we[0].toUpperCase()+we.slice(1),tl(C0,"on"+M0);var we,C0,M0,Ge;tl(Nr,"onAnimationEnd");tl(Rr,"onAnimationIteration");tl(Dr,"onAnimationStart");tl("dblclick","onDoubleClick");tl("focusin","onFocus");tl("focusout","onBlur");tl(Nm,"onTransitionRun");tl(Rm,"onTransitionStart");tl(Dm,"onTransitionCancel");tl(Ur,"onTransitionEnd");ta("onMouseEnter",["mouseout","mouseover"]);ta("onMouseLeave",["mouseout","mouseover"]);ta("onPointerEnter",["pointerout","pointerover"]);ta("onPointerLeave",["pointerout","pointerover"]);Sn("onChange","change click focusin focusout input keydown keyup selectionchange".split(" "));Sn("onSelect","focusout contextmenu dragend focusin keydown keyup mousedown mouseup selectionchange".split(" "));Sn("onBeforeInput",["compositionend","keypress","textInput","paste"]);Sn("onCompositionEnd","compositionend focusout keydown keypress keyup mousedown".split(" "));Sn("onCompositionStart","compositionstart focusout keydown keypress keyup mousedown".split(" "));Sn("onCompositionUpdate","compositionupdate focusout keydown keypress keyup mousedown".split(" "));var ne="abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting".split(" "),mh=new Set("beforetoggle cancel close invalid load scroll scrollend toggle".split(" ").concat(ne));function bd(t,l){l=(l&4)!==0;for(var n=0;n<t.length;n++){var a=t[n],e=a.event;a=a.listeners;t:{var u=void 0;if(l)for(var i=a.length-1;0<=i;i--){var c=a[i],f=c.instance,m=c.currentTarget;if(c=c.listener,f!==u&&e.isPropagationStopped())break t;u=c,e.currentTarget=m;try{u(e)}catch(y){ru(y)}e.currentTarget=null,u=f}else for(i=0;i<a.length;i++){if(c=a[i],f=c.instance,m=c.currentTarget,c=c.listener,f!==u&&e.isPropagationStopped())break t;u=c,e.currentTarget=m;try{u(e)}catch(y){ru(y)}e.currentTarget=null,u=f}}}}function D(t,l){var n=l[ac];n===void 0&&(n=l[ac]=new Set);var a=t+"__bubble";n.has(a)||(Sd(l,t,2,!1),n.add(a))}function Vi(t,l,n){var a=0;l&&(a|=4),Sd(n,t,a,l)}var Xe="_reactListening"+Math.random().toString(36).slice(2);function qf(t){if(!t[Xe]){t[Xe]=!0,sr.forEach(function(n){n!=="selectionchange"&&(mh.has(n)||Vi(n,!1,t),Vi(n,!0,t))});var l=t.nodeType===9?t:t.ownerDocument;l===null||l[Xe]||(l[Xe]=!0,Vi("selectionchange",!1,l))}}function Sd(t,l,n,a){switch(Ud(l)){case 2:var e=Xh;break;case 8:e=jh;break;default:e=Qf}n=e.bind(null,l,n,t),e=void 0,!fc||l!=="touchstart"&&l!=="touchmove"&&l!=="wheel"||(e=!0),a?e!==void 0?t.addEventListener(l,n,{capture:!0,passive:e}):t.addEventListener(l,n,!0):e!==void 0?t.addEventListener(l,n,{passive:e}):t.addEventListener(l,n,!1)}function Ki(t,l,n,a,e){var u=a;if(!(l&1)&&!(l&2)&&a!==null)t:for(;;){if(a===null)return;var i=a.tag;if(i===3||i===4){var c=a.stateNode.containerInfo;if(c===e)break;if(i===4)for(i=a.return;i!==null;){var f=i.tag;if((f===3||f===4)&&i.stateNode.containerInfo===e)return;i=i.return}for(;c!==null;){if(i=Bn(c),i===null)return;if(f=i.tag,f===5||f===6||f===26||f===27){a=u=i;continue t}c=c.parentNode}}a=a.return}br(function(){var m=u,y=Fc(n),p=[];t:{var s=qr.get(t);if(s!==void 0){var r=Hu,b=t;switch(t){case"keypress":if(ke(n)===0)break t;case"keydown":case"keyup":r=fm;break;case"focusin":b="focus",r=zi;break;case"focusout":b="blur",r=zi;break;case"beforeblur":case"afterblur":r=zi;break;case"click":if(n.button===2)break t;case"auxclick":case"dblclick":case"mousedown":case"mousemove":case"mouseup":case"mouseout":case"mouseover":case"contextmenu":r=Bo;break;case"drag":case"dragend":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"dragstart":case"drop":r=$1;break;case"touchcancel":case"touchend":case"touchmove":case"touchstart":r=sm;break;case Nr:case Rr:case Dr:r=P1;break;case Ur:r=mm;break;case"scroll":case"scrollend":r=J1;break;case"wheel":r=pm;break;case"copy":case"cut":case"paste":r=lm;break;case"gotpointercapture":case"lostpointercapture":case"pointercancel":case"pointerdown":case"pointermove":case"pointerout":case"pointerover":case"pointerup":r=Qo;break;case"toggle":case"beforetoggle":r=vm}var S=(l&4)!==0,A=!S&&(t==="scroll"||t==="scrollend"),d=S?s!==null?s+"Capture":null:s;S=[];for(var o=m,h;o!==null;){var v=o;if(h=v.stateNode,v=v.tag,v!==5&&v!==26&&v!==27||h===null||d===null||(v=Ja(o,d),v!=null&&S.push(ae(o,v,h))),A)break;o=o.return}0<S.length&&(s=new r(s,b,null,n,y),p.push({event:s,listeners:S}))}}if(!(l&7)){t:{if(s=t==="mouseover"||t==="pointerover",r=t==="mouseout"||t==="pointerout",s&&n!==cc&&(b=n.relatedTarget||n.fromElement)&&(Bn(b)||b[ra]))break t;if((r||s)&&(s=y.window===y?y:(s=y.ownerDocument)?s.defaultView||s.parentWindow:window,r?(b=n.relatedTarget||n.toElement,r=m,b=b?Bn(b):null,b!==null&&(A=ce(b),S=b.tag,b!==A||S!==5&&S!==27&&S!==6)&&(b=null)):(r=null,b=m),r!==b)){if(S=Bo,v="onMouseLeave",d="onMouseEnter",o="mouse",(t==="pointerout"||t==="pointerover")&&(S=Qo,v="onPointerLeave",d="onPointerEnter",o="pointer"),A=r==null?s:Ra(r),h=b==null?s:Ra(b),s=new S(v,o+"leave",r,n,y),s.target=A,s.relatedTarget=h,v=null,Bn(y)===m&&(S=new S(d,o+"enter",b,n,y),S.target=h,S.relatedTarget=A,v=S),A=v,r&&b)l:{for(S=hh,d=r,o=b,h=0,v=d;v;v=S(v))h++;v=0;for(var E=o;E;E=S(E))v++;for(;0<h-v;)d=S(d),h--;for(;0<v-h;)o=S(o),v--;for(;h--;){if(d===o||o!==null&&d===o.alternate){S=d;break l}d=S(d),o=S(o)}S=null}else S=null;r!==null&&N0(p,s,r,S,!1),b!==null&&A!==null&&N0(p,A,b,S,!0)}}t:{if(s=m?Ra(m):window,r=s.nodeName&&s.nodeName.toLowerCase(),r==="select"||r==="input"&&s.type==="file")var z=jo;else if(Xo(s))if(Ar)z=Om;else{z=Am;var x=zm}else r=s.nodeName,!r||r.toLowerCase()!=="input"||s.type!=="checkbox"&&s.type!=="radio"?m&&$c(m.elementType)&&(z=jo):z=_m;if(z&&(z=z(t,m))){zr(p,z,n,y);break t}x&&x(t,s,m),t==="focusout"&&m&&s.type==="number"&&m.memoizedProps.value!=null&&ic(s,"number",s.value)}switch(x=m?Ra(m):window,t){case"focusin":(Xo(x)||x.contentEditable==="true")&&(Gn=x,oc=m,Ba=null);break;case"focusout":Ba=oc=Gn=null;break;case"mousedown":rc=!0;break;case"contextmenu":case"mouseup":case"dragend":rc=!1,Ko(p,n,y);break;case"selectionchange":if(Mm)break;case"keydown":case"keyup":Ko(p,n,y)}var T;if(tf)t:{switch(t){case"compositionstart":var _="onCompositionStart";break t;case"compositionend":_="onCompositionEnd";break t;case"compositionupdate":_="onCompositionUpdate";break t}_=void 0}else Qn?Er(t,n)&&(_="onCompositionEnd"):t==="keydown"&&n.keyCode===229&&(_="onCompositionStart");_&&(xr&&n.locale!=="ko"&&(Qn||_!=="onCompositionStart"?_==="onCompositionEnd"&&Qn&&(T=Sr()):(Ql=y,Ic="value"in Ql?Ql.value:Ql.textContent,Qn=!0)),x=Ou(m,_),0<x.length&&(_=new Yo(_,t,null,n,y),p.push({event:_,listeners:x}),T?_.data=T:(T=Tr(n),T!==null&&(_.data=T)))),(T=bm?Sm(t,n):xm(t,n))&&(_=Ou(m,"onBeforeInput"),0<_.length&&(x=new Yo("onBeforeInput","beforeinput",null,n,y),p.push({event:x,listeners:_}),x.data=T)),dh(p,t,m,n,y)}bd(p,l)})}function ae(t,l,n){return{instance:t,listener:l,currentTarget:n}}function Ou(t,l){for(var n=l+"Capture",a=[];t!==null;){var e=t,u=e.stateNode;if(e=e.tag,e!==5&&e!==26&&e!==27||u===null||(e=Ja(t,n),e!=null&&a.unshift(ae(t,e,u)),e=Ja(t,l),e!=null&&a.push(ae(t,e,u))),t.tag===3)return a;t=t.return}return[]}function hh(t){if(t===null)return null;do t=t.return;while(t&&t.tag!==5&&t.tag!==27);return t||null}function N0(t,l,n,a,e){for(var u=l._reactName,i=[];n!==null&&n!==a;){var c=n,f=c.alternate,m=c.stateNode;if(c=c.tag,f!==null&&f===a)break;c!==5&&c!==26&&c!==27||m===null||(f=m,e?(m=Ja(n,u),m!=null&&i.unshift(ae(n,m,f))):e||(m=Ja(n,u),m!=null&&i.push(ae(n,m,f)))),n=n.return}i.length!==0&&t.push({event:l,listeners:i})}var ph=/\r\n?/g,yh=/\u0000|\uFFFD/g;function R0(t){return(typeof t=="string"?t:""+t).replace(ph,`
`).replace(yh,"")}function xd(t,l){return l=R0(l),R0(t)===l}function w(t,l,n,a,e,u){switch(n){case"children":typeof a=="string"?l==="body"||l==="textarea"&&a===""||la(t,a):(typeof a=="number"||typeof a=="bigint")&&l!=="body"&&la(t,""+a);break;case"className":Ne(t,"class",a);break;case"tabIndex":Ne(t,"tabindex",a);break;case"dir":case"role":case"viewBox":case"width":case"height":Ne(t,n,a);break;case"style":gr(t,a,u);break;case"data":if(l!=="object"){Ne(t,"data",a);break}case"src":case"href":if(a===""&&(l!=="a"||n!=="href")){t.removeAttribute(n);break}if(a==null||typeof a=="function"||typeof a=="symbol"||typeof a=="boolean"){t.removeAttribute(n);break}a=Ve(""+a),t.setAttribute(n,a);break;case"action":case"formAction":if(typeof a=="function"){t.setAttribute(n,"javascript:throw new Error('A React form was unexpectedly submitted. If you called form.submit() manually, consider using form.requestSubmit() instead. If you\\'re trying to use event.stopPropagation() in a submit event handler, consider also calling event.preventDefault().')");break}else typeof u=="function"&&(n==="formAction"?(l!=="input"&&w(t,l,"name",e.name,e,null),w(t,l,"formEncType",e.formEncType,e,null),w(t,l,"formMethod",e.formMethod,e,null),w(t,l,"formTarget",e.formTarget,e,null)):(w(t,l,"encType",e.encType,e,null),w(t,l,"method",e.method,e,null),w(t,l,"target",e.target,e,null)));if(a==null||typeof a=="symbol"||typeof a=="boolean"){t.removeAttribute(n);break}a=Ve(""+a),t.setAttribute(n,a);break;case"onClick":a!=null&&(t.onclick=vl);break;case"onScroll":a!=null&&D("scroll",t);break;case"onScrollEnd":a!=null&&D("scrollend",t);break;case"dangerouslySetInnerHTML":if(a!=null){if(typeof a!="object"||!("__html"in a))throw Error(g(61));if(n=a.__html,n!=null){if(e.children!=null)throw Error(g(60));t.innerHTML=n}}break;case"multiple":t.multiple=a&&typeof a!="function"&&typeof a!="symbol";break;case"muted":t.muted=a&&typeof a!="function"&&typeof a!="symbol";break;case"suppressContentEditableWarning":case"suppressHydrationWarning":case"defaultValue":case"defaultChecked":case"innerHTML":case"ref":break;case"autoFocus":break;case"xlinkHref":if(a==null||typeof a=="function"||typeof a=="boolean"||typeof a=="symbol"){t.removeAttribute("xlink:href");break}n=Ve(""+a),t.setAttributeNS("http://www.w3.org/1999/xlink","xlink:href",n);break;case"contentEditable":case"spellCheck":case"draggable":case"value":case"autoReverse":case"externalResourcesRequired":case"focusable":case"preserveAlpha":a!=null&&typeof a!="function"&&typeof a!="symbol"?t.setAttribute(n,""+a):t.removeAttribute(n);break;case"inert":case"allowFullScreen":case"async":case"autoPlay":case"controls":case"default":case"defer":case"disabled":case"disablePictureInPicture":case"disableRemotePlayback":case"formNoValidate":case"hidden":case"loop":case"noModule":case"noValidate":case"open":case"playsInline":case"readOnly":case"required":case"reversed":case"scoped":case"seamless":case"itemScope":a&&typeof a!="function"&&typeof a!="symbol"?t.setAttribute(n,""):t.removeAttribute(n);break;case"capture":case"download":a===!0?t.setAttribute(n,""):a!==!1&&a!=null&&typeof a!="function"&&typeof a!="symbol"?t.setAttribute(n,a):t.removeAttribute(n);break;case"cols":case"rows":case"size":case"span":a!=null&&typeof a!="function"&&typeof a!="symbol"&&!isNaN(a)&&1<=a?t.setAttribute(n,a):t.removeAttribute(n);break;case"rowSpan":case"start":a==null||typeof a=="function"||typeof a=="symbol"||isNaN(a)?t.removeAttribute(n):t.setAttribute(n,a);break;case"popover":D("beforetoggle",t),D("toggle",t),Ze(t,"popover",a);break;case"xlinkActuate":ol(t,"http://www.w3.org/1999/xlink","xlink:actuate",a);break;case"xlinkArcrole":ol(t,"http://www.w3.org/1999/xlink","xlink:arcrole",a);break;case"xlinkRole":ol(t,"http://www.w3.org/1999/xlink","xlink:role",a);break;case"xlinkShow":ol(t,"http://www.w3.org/1999/xlink","xlink:show",a);break;case"xlinkTitle":ol(t,"http://www.w3.org/1999/xlink","xlink:title",a);break;case"xlinkType":ol(t,"http://www.w3.org/1999/xlink","xlink:type",a);break;case"xmlBase":ol(t,"http://www.w3.org/XML/1998/namespace","xml:base",a);break;case"xmlLang":ol(t,"http://www.w3.org/XML/1998/namespace","xml:lang",a);break;case"xmlSpace":ol(t,"http://www.w3.org/XML/1998/namespace","xml:space",a);break;case"is":Ze(t,"is",a);break;case"innerText":case"textContent":break;default:(!(2<n.length)||n[0]!=="o"&&n[0]!=="O"||n[1]!=="n"&&n[1]!=="N")&&(n=K1.get(n)||n,Ze(t,n,a))}}function qc(t,l,n,a,e,u){switch(n){case"style":gr(t,a,u);break;case"dangerouslySetInnerHTML":if(a!=null){if(typeof a!="object"||!("__html"in a))throw Error(g(61));if(n=a.__html,n!=null){if(e.children!=null)throw Error(g(60));t.innerHTML=n}}break;case"children":typeof a=="string"?la(t,a):(typeof a=="number"||typeof a=="bigint")&&la(t,""+a);break;case"onScroll":a!=null&&D("scroll",t);break;case"onScrollEnd":a!=null&&D("scrollend",t);break;case"onClick":a!=null&&(t.onclick=vl);break;case"suppressContentEditableWarning":case"suppressHydrationWarning":case"innerHTML":case"ref":break;case"innerText":case"textContent":break;default:if(!dr.hasOwnProperty(n))t:{if(n[0]==="o"&&n[1]==="n"&&(e=n.endsWith("Capture"),l=n.slice(2,e?n.length-7:void 0),u=t[Ot]||null,u=u!=null?u[n]:null,typeof u=="function"&&t.removeEventListener(l,u,e),typeof a=="function")){typeof u!="function"&&u!==null&&(n in t?t[n]=null:t.hasAttribute(n)&&t.removeAttribute(n)),t.addEventListener(l,a,e);break t}n in t?t[n]=a:a===!0?t.setAttribute(n,""):Ze(t,n,a)}}}function yt(t,l,n){switch(l){case"div":case"span":case"svg":case"path":case"a":case"g":case"p":case"li":break;case"img":D("error",t),D("load",t);var a=!1,e=!1,u;for(u in n)if(n.hasOwnProperty(u)){var i=n[u];if(i!=null)switch(u){case"src":a=!0;break;case"srcSet":e=!0;break;case"children":case"dangerouslySetInnerHTML":throw Error(g(137,l));default:w(t,l,u,i,n,null)}}e&&w(t,l,"srcSet",n.srcSet,n,null),a&&w(t,l,"src",n.src,n,null);return;case"input":D("invalid",t);var c=u=i=e=null,f=null,m=null;for(a in n)if(n.hasOwnProperty(a)){var y=n[a];if(y!=null)switch(a){case"name":e=y;break;case"type":i=y;break;case"checked":f=y;break;case"defaultChecked":m=y;break;case"value":u=y;break;case"defaultValue":c=y;break;case"children":case"dangerouslySetInnerHTML":if(y!=null)throw Error(g(137,l));break;default:w(t,l,a,y,n,null)}}pr(t,u,c,f,m,i,e,!1);return;case"select":D("invalid",t),a=i=u=null;for(e in n)if(n.hasOwnProperty(e)&&(c=n[e],c!=null))switch(e){case"value":u=c;break;case"defaultValue":i=c;break;case"multiple":a=c;default:w(t,l,e,c,n,null)}l=u,n=i,t.multiple=!!a,l!=null?kn(t,!!a,l,!1):n!=null&&kn(t,!!a,n,!0);return;case"textarea":D("invalid",t),u=e=a=null;for(i in n)if(n.hasOwnProperty(i)&&(c=n[i],c!=null))switch(i){case"value":a=c;break;case"defaultValue":e=c;break;case"children":u=c;break;case"dangerouslySetInnerHTML":if(c!=null)throw Error(g(91));break;default:w(t,l,i,c,n,null)}vr(t,a,e,u);return;case"option":for(f in n)if(n.hasOwnProperty(f)&&(a=n[f],a!=null))switch(f){case"selected":t.selected=a&&typeof a!="function"&&typeof a!="symbol";break;default:w(t,l,f,a,n,null)}return;case"dialog":D("beforetoggle",t),D("toggle",t),D("cancel",t),D("close",t);break;case"iframe":case"object":D("load",t);break;case"video":case"audio":for(a=0;a<ne.length;a++)D(ne[a],t);break;case"image":D("error",t),D("load",t);break;case"details":D("toggle",t);break;case"embed":case"source":case"link":D("error",t),D("load",t);case"area":case"base":case"br":case"col":case"hr":case"keygen":case"meta":case"param":case"track":case"wbr":case"menuitem":for(m in n)if(n.hasOwnProperty(m)&&(a=n[m],a!=null))switch(m){case"children":case"dangerouslySetInnerHTML":throw Error(g(137,l));default:w(t,l,m,a,n,null)}return;default:if($c(l)){for(y in n)n.hasOwnProperty(y)&&(a=n[y],a!==void 0&&qc(t,l,y,a,n,void 0));return}}for(c in n)n.hasOwnProperty(c)&&(a=n[c],a!=null&&w(t,l,c,a,n,null))}function vh(t,l,n,a){switch(l){case"div":case"span":case"svg":case"path":case"a":case"g":case"p":case"li":break;case"input":var e=null,u=null,i=null,c=null,f=null,m=null,y=null;for(r in n){var p=n[r];if(n.hasOwnProperty(r)&&p!=null)switch(r){case"checked":break;case"value":break;case"defaultValue":f=p;default:a.hasOwnProperty(r)||w(t,l,r,null,a,p)}}for(var s in a){var r=a[s];if(p=n[s],a.hasOwnProperty(s)&&(r!=null||p!=null))switch(s){case"type":u=r;break;case"name":e=r;break;case"checked":m=r;break;case"defaultChecked":y=r;break;case"value":i=r;break;case"defaultValue":c=r;break;case"children":case"dangerouslySetInnerHTML":if(r!=null)throw Error(g(137,l));break;default:r!==p&&w(t,l,s,r,a,p)}}uc(t,i,c,f,m,y,u,e);return;case"select":r=i=c=s=null;for(u in n)if(f=n[u],n.hasOwnProperty(u)&&f!=null)switch(u){case"value":break;case"multiple":r=f;default:a.hasOwnProperty(u)||w(t,l,u,null,a,f)}for(e in a)if(u=a[e],f=n[e],a.hasOwnProperty(e)&&(u!=null||f!=null))switch(e){case"value":s=u;break;case"defaultValue":c=u;break;case"multiple":i=u;default:u!==f&&w(t,l,e,u,a,f)}l=c,n=i,a=r,s!=null?kn(t,!!n,s,!1):!!a!=!!n&&(l!=null?kn(t,!!n,l,!0):kn(t,!!n,n?[]:"",!1));return;case"textarea":r=s=null;for(c in n)if(e=n[c],n.hasOwnProperty(c)&&e!=null&&!a.hasOwnProperty(c))switch(c){case"value":break;case"children":break;default:w(t,l,c,null,a,e)}for(i in a)if(e=a[i],u=n[i],a.hasOwnProperty(i)&&(e!=null||u!=null))switch(i){case"value":s=e;break;case"defaultValue":r=e;break;case"children":break;case"dangerouslySetInnerHTML":if(e!=null)throw Error(g(91));break;default:e!==u&&w(t,l,i,e,a,u)}yr(t,s,r);return;case"option":for(var b in n)if(s=n[b],n.hasOwnProperty(b)&&s!=null&&!a.hasOwnProperty(b))switch(b){case"selected":t.selected=!1;break;default:w(t,l,b,null,a,s)}for(f in a)if(s=a[f],r=n[f],a.hasOwnProperty(f)&&s!==r&&(s!=null||r!=null))switch(f){case"selected":t.selected=s&&typeof s!="function"&&typeof s!="symbol";break;default:w(t,l,f,s,a,r)}return;case"img":case"link":case"area":case"base":case"br":case"col":case"embed":case"hr":case"keygen":case"meta":case"param":case"source":case"track":case"wbr":case"menuitem":for(var S in n)s=n[S],n.hasOwnProperty(S)&&s!=null&&!a.hasOwnProperty(S)&&w(t,l,S,null,a,s);for(m in a)if(s=a[m],r=n[m],a.hasOwnProperty(m)&&s!==r&&(s!=null||r!=null))switch(m){case"children":case"dangerouslySetInnerHTML":if(s!=null)throw Error(g(137,l));break;default:w(t,l,m,s,a,r)}return;default:if($c(l)){for(var A in n)s=n[A],n.hasOwnProperty(A)&&s!==void 0&&!a.hasOwnProperty(A)&&qc(t,l,A,void 0,a,s);for(y in a)s=a[y],r=n[y],!a.hasOwnProperty(y)||s===r||s===void 0&&r===void 0||qc(t,l,y,s,a,r);return}}for(var d in n)s=n[d],n.hasOwnProperty(d)&&s!=null&&!a.hasOwnProperty(d)&&w(t,l,d,null,a,s);for(p in a)s=a[p],r=n[p],!a.hasOwnProperty(p)||s===r||s==null&&r==null||w(t,l,p,s,a,r)}function D0(t){switch(t){case"css":case"script":case"font":case"img":case"image":case"input":case"link":return!0;default:return!1}}function gh(){if(typeof performance.getEntriesByType=="function"){for(var t=0,l=0,n=performance.getEntriesByType("resource"),a=0;a<n.length;a++){var e=n[a],u=e.transferSize,i=e.initiatorType,c=e.duration;if(u&&c&&D0(i)){for(i=0,c=e.responseEnd,a+=1;a<n.length;a++){var f=n[a],m=f.startTime;if(m>c)break;var y=f.transferSize,p=f.initiatorType;y&&D0(p)&&(f=f.responseEnd,i+=y*(f<c?1:(c-m)/(f-m)))}if(--a,l+=8*(u+i)/(e.duration/1e3),t++,10<t)break}}if(0<t)return l/t/1e6}return navigator.connection&&(t=navigator.connection.downlink,typeof t=="number")?t:5}var Hc=null,Bc=null;function Cu(t){return t.nodeType===9?t:t.ownerDocument}function U0(t){switch(t){case"http://www.w3.org/2000/svg":return 1;case"http://www.w3.org/1998/Math/MathML":return 2;default:return 0}}function Ed(t,l){if(t===0)switch(l){case"svg":return 1;case"math":return 2;default:return 0}return t===1&&l==="foreignObject"?0:t}function Yc(t,l){return t==="textarea"||t==="noscript"||typeof l.children=="string"||typeof l.children=="number"||typeof l.children=="bigint"||typeof l.dangerouslySetInnerHTML=="object"&&l.dangerouslySetInnerHTML!==null&&l.dangerouslySetInnerHTML.__html!=null}var ki=null;function bh(){var t=window.event;return t&&t.type==="popstate"?t===ki?!1:(ki=t,!0):(ki=null,!1)}var Td=typeof setTimeout=="function"?setTimeout:void 0,Sh=typeof clearTimeout=="function"?clearTimeout:void 0,q0=typeof Promise=="function"?Promise:void 0,xh=typeof queueMicrotask=="function"?queueMicrotask:typeof q0<"u"?function(t){return q0.resolve(null).then(t).catch(Eh)}:Td;function Eh(t){setTimeout(function(){throw t})}function nn(t){return t==="head"}function H0(t,l){var n=l,a=0;do{var e=n.nextSibling;if(t.removeChild(n),e&&e.nodeType===8)if(n=e.data,n==="/$"||n==="/&"){if(a===0){t.removeChild(e),oa(l);return}a--}else if(n==="$"||n==="$?"||n==="$~"||n==="$!"||n==="&")a++;else if(n==="html")Ka(t.ownerDocument.documentElement);else if(n==="head"){n=t.ownerDocument.head,Ka(n);for(var u=n.firstChild;u;){var i=u.nextSibling,c=u.nodeName;u[se]||c==="SCRIPT"||c==="STYLE"||c==="LINK"&&u.rel.toLowerCase()==="stylesheet"||n.removeChild(u),u=i}}else n==="body"&&Ka(t.ownerDocument.body);n=e}while(n);oa(l)}function B0(t,l){var n=t;t=0;do{var a=n.nextSibling;if(n.nodeType===1?l?(n._stashedDisplay=n.style.display,n.style.display="none"):(n.style.display=n._stashedDisplay||"",n.getAttribute("style")===""&&n.removeAttribute("style")):n.nodeType===3&&(l?(n._stashedText=n.nodeValue,n.nodeValue=""):n.nodeValue=n._stashedText||""),a&&a.nodeType===8)if(n=a.data,n==="/$"){if(t===0)break;t--}else n!=="$"&&n!=="$?"&&n!=="$~"&&n!=="$!"||t++;n=a}while(n)}function Qc(t){var l=t.firstChild;for(l&&l.nodeType===10&&(l=l.nextSibling);l;){var n=l;switch(l=l.nextSibling,n.nodeName){case"HTML":case"HEAD":case"BODY":Qc(n),Wc(n);continue;case"SCRIPT":case"STYLE":continue;case"LINK":if(n.rel.toLowerCase()==="stylesheet")continue}t.removeChild(n)}}function Th(t,l,n,a){for(;t.nodeType===1;){var e=n;if(t.nodeName.toLowerCase()!==l.toLowerCase()){if(!a&&(t.nodeName!=="INPUT"||t.type!=="hidden"))break}else if(a){if(!t[se])switch(l){case"meta":if(!t.hasAttribute("itemprop"))break;return t;case"link":if(u=t.getAttribute("rel"),u==="stylesheet"&&t.hasAttribute("data-precedence"))break;if(u!==e.rel||t.getAttribute("href")!==(e.href==null||e.href===""?null:e.href)||t.getAttribute("crossorigin")!==(e.crossOrigin==null?null:e.crossOrigin)||t.getAttribute("title")!==(e.title==null?null:e.title))break;return t;case"style":if(t.hasAttribute("data-precedence"))break;return t;case"script":if(u=t.getAttribute("src"),(u!==(e.src==null?null:e.src)||t.getAttribute("type")!==(e.type==null?null:e.type)||t.getAttribute("crossorigin")!==(e.crossOrigin==null?null:e.crossOrigin))&&u&&t.hasAttribute("async")&&!t.hasAttribute("itemprop"))break;return t;default:return t}}else if(l==="input"&&t.type==="hidden"){var u=e.name==null?null:""+e.name;if(e.type==="hidden"&&t.getAttribute("name")===u)return t}else return t;if(t=Wt(t.nextSibling),t===null)break}return null}function zh(t,l,n){if(l==="")return null;for(;t.nodeType!==3;)if((t.nodeType!==1||t.nodeName!=="INPUT"||t.type!=="hidden")&&!n||(t=Wt(t.nextSibling),t===null))return null;return t}function zd(t,l){for(;t.nodeType!==8;)if((t.nodeType!==1||t.nodeName!=="INPUT"||t.type!=="hidden")&&!l||(t=Wt(t.nextSibling),t===null))return null;return t}function Gc(t){return t.data==="$?"||t.data==="$~"}function wc(t){return t.data==="$!"||t.data==="$?"&&t.ownerDocument.readyState!=="loading"}function Ah(t,l){var n=t.ownerDocument;if(t.data==="$~")t._reactRetry=l;else if(t.data!=="$?"||n.readyState!=="loading")l();else{var a=function(){l(),n.removeEventListener("DOMContentLoaded",a)};n.addEventListener("DOMContentLoaded",a),t._reactRetry=a}}function Wt(t){for(;t!=null;t=t.nextSibling){var l=t.nodeType;if(l===1||l===3)break;if(l===8){if(l=t.data,l==="$"||l==="$!"||l==="$?"||l==="$~"||l==="&"||l==="F!"||l==="F")break;if(l==="/$"||l==="/&")return null}}return t}var Xc=null;function Y0(t){t=t.nextSibling;for(var l=0;t;){if(t.nodeType===8){var n=t.data;if(n==="/$"||n==="/&"){if(l===0)return Wt(t.nextSibling);l--}else n!=="$"&&n!=="$!"&&n!=="$?"&&n!=="$~"&&n!=="&"||l++}t=t.nextSibling}return null}function Q0(t){t=t.previousSibling;for(var l=0;t;){if(t.nodeType===8){var n=t.data;if(n==="$"||n==="$!"||n==="$?"||n==="$~"||n==="&"){if(l===0)return t;l--}else n!=="/$"&&n!=="/&"||l++}t=t.previousSibling}return null}function Ad(t,l,n){switch(l=Cu(n),t){case"html":if(t=l.documentElement,!t)throw Error(g(452));return t;case"head":if(t=l.head,!t)throw Error(g(453));return t;case"body":if(t=l.body,!t)throw Error(g(454));return t;default:throw Error(g(451))}}function Ka(t){for(var l=t.attributes;l.length;)t.removeAttributeNode(l[0]);Wc(t)}var $t=new Map,G0=new Set;function Mu(t){return typeof t.getRootNode=="function"?t.getRootNode():t.nodeType===9?t:t.ownerDocument}var Ol=Y.d;Y.d={f:_h,r:Oh,D:Ch,C:Mh,L:Nh,m:Rh,X:Uh,S:Dh,M:qh};function _h(){var t=Ol.f(),l=Ku();return t||l}function Oh(t){var l=sa(t);l!==null&&l.tag===5&&l.type==="form"?gs(l):Ol.r(t)}var pa=typeof document>"u"?null:document;function _d(t,l,n){var a=pa;if(a&&typeof l=="string"&&l){var e=Vt(l);e='link[rel="'+t+'"][href="'+e+'"]',typeof n=="string"&&(e+='[crossorigin="'+n+'"]'),G0.has(e)||(G0.add(e),t={rel:t,crossOrigin:n,href:l},a.querySelector(e)===null&&(l=a.createElement("link"),yt(l,"link",t),ot(l),a.head.appendChild(l)))}}function Ch(t){Ol.D(t),_d("dns-prefetch",t,null)}function Mh(t,l){Ol.C(t,l),_d("preconnect",t,l)}function Nh(t,l,n){Ol.L(t,l,n);var a=pa;if(a&&t&&l){var e='link[rel="preload"][as="'+Vt(l)+'"]';l==="image"&&n&&n.imageSrcSet?(e+='[imagesrcset="'+Vt(n.imageSrcSet)+'"]',typeof n.imageSizes=="string"&&(e+='[imagesizes="'+Vt(n.imageSizes)+'"]')):e+='[href="'+Vt(t)+'"]';var u=e;switch(l){case"style":u=fa(t);break;case"script":u=ya(t)}$t.has(u)||(t=J({rel:"preload",href:l==="image"&&n&&n.imageSrcSet?void 0:t,as:l},n),$t.set(u,t),a.querySelector(e)!==null||l==="style"&&a.querySelector(ve(u))||l==="script"&&a.querySelector(ge(u))||(l=a.createElement("link"),yt(l,"link",t),ot(l),a.head.appendChild(l)))}}function Rh(t,l){Ol.m(t,l);var n=pa;if(n&&t){var a=l&&typeof l.as=="string"?l.as:"script",e='link[rel="modulepreload"][as="'+Vt(a)+'"][href="'+Vt(t)+'"]',u=e;switch(a){case"audioworklet":case"paintworklet":case"serviceworker":case"sharedworker":case"worker":case"script":u=ya(t)}if(!$t.has(u)&&(t=J({rel:"modulepreload",href:t},l),$t.set(u,t),n.querySelector(e)===null)){switch(a){case"audioworklet":case"paintworklet":case"serviceworker":case"sharedworker":case"worker":case"script":if(n.querySelector(ge(u)))return}a=n.createElement("link"),yt(a,"link",t),ot(a),n.head.appendChild(a)}}}function Dh(t,l,n){Ol.S(t,l,n);var a=pa;if(a&&t){var e=Kn(a).hoistableStyles,u=fa(t);l=l||"default";var i=e.get(u);if(!i){var c={loading:0,preload:null};if(i=a.querySelector(ve(u)))c.loading=5;else{t=J({rel:"stylesheet",href:t,"data-precedence":l},n),(n=$t.get(u))&&Hf(t,n);var f=i=a.createElement("link");ot(f),yt(f,"link",t),f._p=new Promise(function(m,y){f.onload=m,f.onerror=y}),f.addEventListener("load",function(){c.loading|=1}),f.addEventListener("error",function(){c.loading|=2}),c.loading|=4,lu(i,l,a)}i={type:"stylesheet",instance:i,count:1,state:c},e.set(u,i)}}}function Uh(t,l){Ol.X(t,l);var n=pa;if(n&&t){var a=Kn(n).hoistableScripts,e=ya(t),u=a.get(e);u||(u=n.querySelector(ge(e)),u||(t=J({src:t,async:!0},l),(l=$t.get(e))&&Bf(t,l),u=n.createElement("script"),ot(u),yt(u,"link",t),n.head.appendChild(u)),u={type:"script",instance:u,count:1,state:null},a.set(e,u))}}function qh(t,l){Ol.M(t,l);var n=pa;if(n&&t){var a=Kn(n).hoistableScripts,e=ya(t),u=a.get(e);u||(u=n.querySelector(ge(e)),u||(t=J({src:t,async:!0,type:"module"},l),(l=$t.get(e))&&Bf(t,l),u=n.createElement("script"),ot(u),yt(u,"link",t),n.head.appendChild(u)),u={type:"script",instance:u,count:1,state:null},a.set(e,u))}}function w0(t,l,n,a){var e=(e=jl.current)?Mu(e):null;if(!e)throw Error(g(446));switch(t){case"meta":case"title":return null;case"style":return typeof n.precedence=="string"&&typeof n.href=="string"?(l=fa(n.href),n=Kn(e).hoistableStyles,a=n.get(l),a||(a={type:"style",instance:null,count:0,state:null},n.set(l,a)),a):{type:"void",instance:null,count:0,state:null};case"link":if(n.rel==="stylesheet"&&typeof n.href=="string"&&typeof n.precedence=="string"){t=fa(n.href);var u=Kn(e).hoistableStyles,i=u.get(t);if(i||(e=e.ownerDocument||e,i={type:"stylesheet",instance:null,count:0,state:{loading:0,preload:null}},u.set(t,i),(u=e.querySelector(ve(t)))&&!u._p&&(i.instance=u,i.state.loading=5),$t.has(t)||(n={rel:"preload",as:"style",href:n.href,crossOrigin:n.crossOrigin,integrity:n.integrity,media:n.media,hrefLang:n.hrefLang,referrerPolicy:n.referrerPolicy},$t.set(t,n),u||Hh(e,t,n,i.state))),l&&a===null)throw Error(g(528,""));return i}if(l&&a!==null)throw Error(g(529,""));return null;case"script":return l=n.async,n=n.src,typeof n=="string"&&l&&typeof l!="function"&&typeof l!="symbol"?(l=ya(n),n=Kn(e).hoistableScripts,a=n.get(l),a||(a={type:"script",instance:null,count:0,state:null},n.set(l,a)),a):{type:"void",instance:null,count:0,state:null};default:throw Error(g(444,t))}}function fa(t){return'href="'+Vt(t)+'"'}function ve(t){return'link[rel="stylesheet"]['+t+"]"}function Od(t){return J({},t,{"data-precedence":t.precedence,precedence:null})}function Hh(t,l,n,a){t.querySelector('link[rel="preload"][as="style"]['+l+"]")?a.loading=1:(l=t.createElement("link"),a.preload=l,l.addEventListener("load",function(){return a.loading|=1}),l.addEventListener("error",function(){return a.loading|=2}),yt(l,"link",n),ot(l),t.head.appendChild(l))}function ya(t){return'[src="'+Vt(t)+'"]'}function ge(t){return"script[async]"+t}function X0(t,l,n){if(l.count++,l.instance===null)switch(l.type){case"style":var a=t.querySelector('style[data-href~="'+Vt(n.href)+'"]');if(a)return l.instance=a,ot(a),a;var e=J({},n,{"data-href":n.href,"data-precedence":n.precedence,href:null,precedence:null});return a=(t.ownerDocument||t).createElement("style"),ot(a),yt(a,"style",e),lu(a,n.precedence,t),l.instance=a;case"stylesheet":e=fa(n.href);var u=t.querySelector(ve(e));if(u)return l.state.loading|=4,l.instance=u,ot(u),u;a=Od(n),(e=$t.get(e))&&Hf(a,e),u=(t.ownerDocument||t).createElement("link"),ot(u);var i=u;return i._p=new Promise(function(c,f){i.onload=c,i.onerror=f}),yt(u,"link",a),l.state.loading|=4,lu(u,n.precedence,t),l.instance=u;case"script":return u=ya(n.src),(e=t.querySelector(ge(u)))?(l.instance=e,ot(e),e):(a=n,(e=$t.get(u))&&(a=J({},n),Bf(a,e)),t=t.ownerDocument||t,e=t.createElement("script"),ot(e),yt(e,"link",a),t.head.appendChild(e),l.instance=e);case"void":return null;default:throw Error(g(443,l.type))}else l.type==="stylesheet"&&!(l.state.loading&4)&&(a=l.instance,l.state.loading|=4,lu(a,n.precedence,t));return l.instance}function lu(t,l,n){for(var a=n.querySelectorAll('link[rel="stylesheet"][data-precedence],style[data-precedence]'),e=a.length?a[a.length-1]:null,u=e,i=0;i<a.length;i++){var c=a[i];if(c.dataset.precedence===l)u=c;else if(u!==e)break}u?u.parentNode.insertBefore(t,u.nextSibling):(l=n.nodeType===9?n.head:n,l.insertBefore(t,l.firstChild))}function Hf(t,l){t.crossOrigin==null&&(t.crossOrigin=l.crossOrigin),t.referrerPolicy==null&&(t.referrerPolicy=l.referrerPolicy),t.title==null&&(t.title=l.title)}function Bf(t,l){t.crossOrigin==null&&(t.crossOrigin=l.crossOrigin),t.referrerPolicy==null&&(t.referrerPolicy=l.referrerPolicy),t.integrity==null&&(t.integrity=l.integrity)}var nu=null;function j0(t,l,n){if(nu===null){var a=new Map,e=nu=new Map;e.set(n,a)}else e=nu,a=e.get(n),a||(a=new Map,e.set(n,a));if(a.has(t))return a;for(a.set(t,null),n=n.getElementsByTagName(t),e=0;e<n.length;e++){var u=n[e];if(!(u[se]||u[mt]||t==="link"&&u.getAttribute("rel")==="stylesheet")&&u.namespaceURI!=="http://www.w3.org/2000/svg"){var i=u.getAttribute(l)||"";i=t+i;var c=a.get(i);c?c.push(u):a.set(i,[u])}}return a}function L0(t,l,n){t=t.ownerDocument||t,t.head.insertBefore(n,l==="title"?t.querySelector("head > title"):null)}function Bh(t,l,n){if(n===1||l.itemProp!=null)return!1;switch(t){case"meta":case"title":return!0;case"style":if(typeof l.precedence!="string"||typeof l.href!="string"||l.href==="")break;return!0;case"link":if(typeof l.rel!="string"||typeof l.href!="string"||l.href===""||l.onLoad||l.onError)break;switch(l.rel){case"stylesheet":return t=l.disabled,typeof l.precedence=="string"&&t==null;default:return!0}case"script":if(l.async&&typeof l.async!="function"&&typeof l.async!="symbol"&&!l.onLoad&&!l.onError&&l.src&&typeof l.src=="string")return!0}return!1}function Cd(t){return!(t.type==="stylesheet"&&!(t.state.loading&3))}function Yh(t,l,n,a){if(n.type==="stylesheet"&&(typeof a.media!="string"||matchMedia(a.media).matches!==!1)&&!(n.state.loading&4)){if(n.instance===null){var e=fa(a.href),u=l.querySelector(ve(e));if(u){l=u._p,l!==null&&typeof l=="object"&&typeof l.then=="function"&&(t.count++,t=Nu.bind(t),l.then(t,t)),n.state.loading|=4,n.instance=u,ot(u);return}u=l.ownerDocument||l,a=Od(a),(e=$t.get(e))&&Hf(a,e),u=u.createElement("link"),ot(u);var i=u;i._p=new Promise(function(c,f){i.onload=c,i.onerror=f}),yt(u,"link",a),n.instance=u}t.stylesheets===null&&(t.stylesheets=new Map),t.stylesheets.set(n,l),(l=n.state.preload)&&!(n.state.loading&3)&&(t.count++,n=Nu.bind(t),l.addEventListener("load",n),l.addEventListener("error",n))}}var Ji=0;function Qh(t,l){return t.stylesheets&&t.count===0&&au(t,t.stylesheets),0<t.count||0<t.imgCount?function(n){var a=setTimeout(function(){if(t.stylesheets&&au(t,t.stylesheets),t.unsuspend){var u=t.unsuspend;t.unsuspend=null,u()}},6e4+l);0<t.imgBytes&&Ji===0&&(Ji=62500*gh());var e=setTimeout(function(){if(t.waitingForImages=!1,t.count===0&&(t.stylesheets&&au(t,t.stylesheets),t.unsuspend)){var u=t.unsuspend;t.unsuspend=null,u()}},(t.imgBytes>Ji?50:800)+l);return t.unsuspend=n,function(){t.unsuspend=null,clearTimeout(a),clearTimeout(e)}}:null}function Nu(){if(this.count--,this.count===0&&(this.imgCount===0||!this.waitingForImages)){if(this.stylesheets)au(this,this.stylesheets);else if(this.unsuspend){var t=this.unsuspend;this.unsuspend=null,t()}}}var Ru=null;function au(t,l){t.stylesheets=null,t.unsuspend!==null&&(t.count++,Ru=new Map,l.forEach(Gh,t),Ru=null,Nu.call(t))}function Gh(t,l){if(!(l.state.loading&4)){var n=Ru.get(t);if(n)var a=n.get(null);else{n=new Map,Ru.set(t,n);for(var e=t.querySelectorAll("link[data-precedence],style[data-precedence]"),u=0;u<e.length;u++){var i=e[u];(i.nodeName==="LINK"||i.getAttribute("media")!=="not all")&&(n.set(i.dataset.precedence,i),a=i)}a&&n.set(null,a)}e=l.instance,i=e.getAttribute("data-precedence"),u=n.get(i)||a,u===a&&n.set(null,e),n.set(i,e),this.count++,a=Nu.bind(this),e.addEventListener("load",a),e.addEventListener("error",a),u?u.parentNode.insertBefore(e,u.nextSibling):(t=t.nodeType===9?t.head:t,t.insertBefore(e,t.firstChild)),l.state.loading|=4}}var ee={$$typeof:yl,Provider:null,Consumer:null,_currentValue:rn,_currentValue2:rn,_threadCount:0};function wh(t,l,n,a,e,u,i,c,f){this.tag=1,this.containerInfo=t,this.pingCache=this.current=this.pendingChildren=null,this.timeoutHandle=-1,this.callbackNode=this.next=this.pendingContext=this.context=this.cancelPendingCommit=null,this.callbackPriority=0,this.expirationTimes=Si(-1),this.entangledLanes=this.shellSuspendCounter=this.errorRecoveryDisabledLanes=this.expiredLanes=this.warmLanes=this.pingedLanes=this.suspendedLanes=this.pendingLanes=0,this.entanglements=Si(0),this.hiddenUpdates=Si(null),this.identifierPrefix=a,this.onUncaughtError=e,this.onCaughtError=u,this.onRecoverableError=i,this.pooledCache=null,this.pooledCacheLanes=0,this.formState=f,this.incompleteTransitions=new Map}function Md(t,l,n,a,e,u,i,c,f,m,y,p){return t=new wh(t,l,n,i,f,m,y,p,c),l=1,u===!0&&(l|=24),u=Rt(3,null,null,l),t.current=u,u.stateNode=t,l=ff(),l.refCount++,t.pooledCache=l,l.refCount++,u.memoizedState={element:a,isDehydrated:n,cache:l},sf(u),t}function Nd(t){return t?(t=jn,t):jn}function Rd(t,l,n,a,e,u){e=Nd(e),a.context===null?a.context=e:a.pendingContext=e,a=Zl(l),a.payload={element:n},u=u===void 0?null:u,u!==null&&(a.callback=u),n=Vl(t,a,l),n!==null&&(_t(n,t,l),Qa(n,t,l))}function Z0(t,l){if(t=t.memoizedState,t!==null&&t.dehydrated!==null){var n=t.retryLane;t.retryLane=n!==0&&n<l?n:l}}function Yf(t,l){Z0(t,l),(t=t.alternate)&&Z0(t,l)}function Dd(t){if(t.tag===13||t.tag===31){var l=Tn(t,67108864);l!==null&&_t(l,t,67108864),Yf(t,67108864)}}function V0(t){if(t.tag===13||t.tag===31){var l=Bt();l=kc(l);var n=Tn(t,l);n!==null&&_t(n,t,l),Yf(t,l)}}var Du=!0;function Xh(t,l,n,a){var e=O.T;O.T=null;var u=Y.p;try{Y.p=2,Qf(t,l,n,a)}finally{Y.p=u,O.T=e}}function jh(t,l,n,a){var e=O.T;O.T=null;var u=Y.p;try{Y.p=8,Qf(t,l,n,a)}finally{Y.p=u,O.T=e}}function Qf(t,l,n,a){if(Du){var e=jc(a);if(e===null)Ki(t,l,a,Uu,n),K0(t,a);else if(Zh(e,t,l,n,a))a.stopPropagation();else if(K0(t,a),l&4&&-1<Lh.indexOf(t)){for(;e!==null;){var u=sa(e);if(u!==null)switch(u.tag){case 3:if(u=u.stateNode,u.current.memoizedState.isDehydrated){var i=cn(u.pendingLanes);if(i!==0){var c=u;for(c.pendingLanes|=2,c.entangledLanes|=2;i;){var f=1<<31-Ht(i);c.entanglements[1]|=f,i&=~f}cl(u),!(B&6)&&(Eu=Ut()+500,ye(0,!1))}}break;case 31:case 13:c=Tn(u,2),c!==null&&_t(c,u,2),Ku(),Yf(u,2)}if(u=jc(a),u===null&&Ki(t,l,a,Uu,n),u===e)break;e=u}e!==null&&a.stopPropagation()}else Ki(t,l,a,null,n)}}function jc(t){return t=Fc(t),Gf(t)}var Uu=null;function Gf(t){if(Uu=null,t=Bn(t),t!==null){var l=ce(t);if(l===null)t=null;else{var n=l.tag;if(n===13){if(t=I0(l),t!==null)return t;t=null}else if(n===31){if(t=P0(l),t!==null)return t;t=null}else if(n===3){if(l.stateNode.current.memoizedState.isDehydrated)return l.tag===3?l.stateNode.containerInfo:null;t=null}else l!==t&&(t=null)}}return Uu=t,null}function Ud(t){switch(t){case"beforetoggle":case"cancel":case"click":case"close":case"contextmenu":case"copy":case"cut":case"auxclick":case"dblclick":case"dragend":case"dragstart":case"drop":case"focusin":case"focusout":case"input":case"invalid":case"keydown":case"keypress":case"keyup":case"mousedown":case"mouseup":case"paste":case"pause":case"play":case"pointercancel":case"pointerdown":case"pointerup":case"ratechange":case"reset":case"resize":case"seeked":case"submit":case"toggle":case"touchcancel":case"touchend":case"touchstart":case"volumechange":case"change":case"selectionchange":case"textInput":case"compositionstart":case"compositionend":case"compositionupdate":case"beforeblur":case"afterblur":case"beforeinput":case"blur":case"fullscreenchange":case"focus":case"hashchange":case"popstate":case"select":case"selectstart":return 2;case"drag":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"mousemove":case"mouseout":case"mouseover":case"pointermove":case"pointerout":case"pointerover":case"scroll":case"touchmove":case"wheel":case"mouseenter":case"mouseleave":case"pointerenter":case"pointerleave":return 8;case"message":switch(N1()){case ar:return 2;case er:return 8;case fu:case R1:return 32;case ur:return 268435456;default:return 32}default:return 32}}var Lc=!1,Jl=null,Wl=null,$l=null,ue=new Map,ie=new Map,Bl=[],Lh="mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset".split(" ");function K0(t,l){switch(t){case"focusin":case"focusout":Jl=null;break;case"dragenter":case"dragleave":Wl=null;break;case"mouseover":case"mouseout":$l=null;break;case"pointerover":case"pointerout":ue.delete(l.pointerId);break;case"gotpointercapture":case"lostpointercapture":ie.delete(l.pointerId)}}function Oa(t,l,n,a,e,u){return t===null||t.nativeEvent!==u?(t={blockedOn:l,domEventName:n,eventSystemFlags:a,nativeEvent:u,targetContainers:[e]},l!==null&&(l=sa(l),l!==null&&Dd(l)),t):(t.eventSystemFlags|=a,l=t.targetContainers,e!==null&&l.indexOf(e)===-1&&l.push(e),t)}function Zh(t,l,n,a,e){switch(l){case"focusin":return Jl=Oa(Jl,t,l,n,a,e),!0;case"dragenter":return Wl=Oa(Wl,t,l,n,a,e),!0;case"mouseover":return $l=Oa($l,t,l,n,a,e),!0;case"pointerover":var u=e.pointerId;return ue.set(u,Oa(ue.get(u)||null,t,l,n,a,e)),!0;case"gotpointercapture":return u=e.pointerId,ie.set(u,Oa(ie.get(u)||null,t,l,n,a,e)),!0}return!1}function qd(t){var l=Bn(t.target);if(l!==null){var n=ce(l);if(n!==null){if(l=n.tag,l===13){if(l=I0(n),l!==null){t.blockedOn=l,Mo(t.priority,function(){V0(n)});return}}else if(l===31){if(l=P0(n),l!==null){t.blockedOn=l,Mo(t.priority,function(){V0(n)});return}}else if(l===3&&n.stateNode.current.memoizedState.isDehydrated){t.blockedOn=n.tag===3?n.stateNode.containerInfo:null;return}}}t.blockedOn=null}function eu(t){if(t.blockedOn!==null)return!1;for(var l=t.targetContainers;0<l.length;){var n=jc(t.nativeEvent);if(n===null){n=t.nativeEvent;var a=new n.constructor(n.type,n);cc=a,n.target.dispatchEvent(a),cc=null}else return l=sa(n),l!==null&&Dd(l),t.blockedOn=n,!1;l.shift()}return!0}function k0(t,l,n){eu(t)&&n.delete(l)}function Vh(){Lc=!1,Jl!==null&&eu(Jl)&&(Jl=null),Wl!==null&&eu(Wl)&&(Wl=null),$l!==null&&eu($l)&&($l=null),ue.forEach(k0),ie.forEach(k0)}function je(t,l){t.blockedOn===l&&(t.blockedOn=null,Lc||(Lc=!0,ct.unstable_scheduleCallback(ct.unstable_NormalPriority,Vh)))}var Le=null;function J0(t){Le!==t&&(Le=t,ct.unstable_scheduleCallback(ct.unstable_NormalPriority,function(){Le===t&&(Le=null);for(var l=0;l<t.length;l+=3){var n=t[l],a=t[l+1],e=t[l+2];if(typeof a!="function"){if(Gf(a||n)===null)continue;break}var u=sa(n);u!==null&&(t.splice(l,3),l-=3,Tc(u,{pending:!0,data:e,method:n.method,action:a},a,e))}}))}function oa(t){function l(f){return je(f,t)}Jl!==null&&je(Jl,t),Wl!==null&&je(Wl,t),$l!==null&&je($l,t),ue.forEach(l),ie.forEach(l);for(var n=0;n<Bl.length;n++){var a=Bl[n];a.blockedOn===t&&(a.blockedOn=null)}for(;0<Bl.length&&(n=Bl[0],n.blockedOn===null);)qd(n),n.blockedOn===null&&Bl.shift();if(n=(t.ownerDocument||t).$$reactFormReplay,n!=null)for(a=0;a<n.length;a+=3){var e=n[a],u=n[a+1],i=e[Ot]||null;if(typeof u=="function")i||J0(n);else if(i){var c=null;if(u&&u.hasAttribute("formAction")){if(e=u,i=u[Ot]||null)c=i.formAction;else if(Gf(e)!==null)continue}else c=i.action;typeof c=="function"?n[a+1]=c:(n.splice(a,3),a-=3),J0(n)}}}function Hd(){function t(u){u.canIntercept&&u.info==="react-transition"&&u.intercept({handler:function(){return new Promise(function(i){return e=i})},focusReset:"manual",scroll:"manual"})}function l(){e!==null&&(e(),e=null),a||setTimeout(n,20)}function n(){if(!a&&!navigation.transition){var u=navigation.currentEntry;u&&u.url!=null&&navigation.navigate(u.url,{state:u.getState(),info:"react-transition",history:"replace"})}}if(typeof navigation=="object"){var a=!1,e=null;return navigation.addEventListener("navigate",t),navigation.addEventListener("navigatesuccess",l),navigation.addEventListener("navigateerror",l),setTimeout(n,100),function(){a=!0,navigation.removeEventListener("navigate",t),navigation.removeEventListener("navigatesuccess",l),navigation.removeEventListener("navigateerror",l),e!==null&&(e(),e=null)}}}function wf(t){this._internalRoot=t}Wu.prototype.render=wf.prototype.render=function(t){var l=this._internalRoot;if(l===null)throw Error(g(409));var n=l.current,a=Bt();Rd(n,a,t,l,null,null)};Wu.prototype.unmount=wf.prototype.unmount=function(){var t=this._internalRoot;if(t!==null){this._internalRoot=null;var l=t.containerInfo;Rd(t.current,2,null,t,null,null),Ku(),l[ra]=null}};function Wu(t){this._internalRoot=t}Wu.prototype.unstable_scheduleHydration=function(t){if(t){var l=rr();t={blockedOn:null,target:t,priority:l};for(var n=0;n<Bl.length&&l!==0&&l<Bl[n].priority;n++);Bl.splice(n,0,t),n===0&&qd(t)}};var W0=$0.version;if(W0!=="19.2.6")throw Error(g(527,W0,"19.2.6"));Y.findDOMNode=function(t){var l=t._reactInternals;if(l===void 0)throw typeof t.render=="function"?Error(g(188)):(t=Object.keys(t).join(","),Error(g(268,t)));return t=T1(l),t=t!==null?tr(t):null,t=t===null?null:t.stateNode,t};var Kh={bundleType:0,version:"19.2.6",rendererPackageName:"react-dom",currentDispatcherRef:O,reconcilerVersion:"19.2.6"};if(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__<"u"&&(Ca=__REACT_DEVTOOLS_GLOBAL_HOOK__,!Ca.isDisabled&&Ca.supportsFiber))try{fe=Ca.inject(Kh),qt=Ca}catch{}var Ca;$u.createRoot=function(t,l){if(!F0(t))throw Error(g(299));var n=!1,a="",e=_s,u=Os,i=Cs;return l!=null&&(l.unstable_strictMode===!0&&(n=!0),l.identifierPrefix!==void 0&&(a=l.identifierPrefix),l.onUncaughtError!==void 0&&(e=l.onUncaughtError),l.onCaughtError!==void 0&&(u=l.onCaughtError),l.onRecoverableError!==void 0&&(i=l.onRecoverableError)),l=Md(t,1,!1,null,null,n,a,null,e,u,i,Hd),t[ra]=l.current,qf(t),new wf(l)};$u.hydrateRoot=function(t,l,n){if(!F0(t))throw Error(g(299));var a=!1,e="",u=_s,i=Os,c=Cs,f=null;return n!=null&&(n.unstable_strictMode===!0&&(a=!0),n.identifierPrefix!==void 0&&(e=n.identifierPrefix),n.onUncaughtError!==void 0&&(u=n.onUncaughtError),n.onCaughtError!==void 0&&(i=n.onCaughtError),n.onRecoverableError!==void 0&&(c=n.onRecoverableError),n.formState!==void 0&&(f=n.formState)),l=Md(t,1,!0,l,n??null,a,e,f,u,i,c,Hd),l.context=Nd(null),n=l.current,a=Bt(),a=kc(a),e=Zl(a),e.callback=null,Vl(n,e,a),n=a,l.current.lanes=n,re(l,n),cl(l),t[ra]=l.current,qf(t),new Wu(l)};$u.version="19.2.6"});var Gd=Ft((gp,Qd)=>{"use strict";function Yd(){if(!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__>"u"||typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE!="function"))try{__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(Yd)}catch(t){console.error(t)}}Yd(),Qd.exports=Bd()});var Xd=Ft(Fu=>{"use strict";var kh=Symbol.for("react.transitional.element"),Jh=Symbol.for("react.fragment");function wd(t,l,n){var a=null;if(n!==void 0&&(a=""+n),l.key!==void 0&&(a=""+l.key),"key"in l){n={};for(var e in l)e!=="key"&&(n[e]=l[e])}else n=l;return l=n.ref,{$$typeof:kh,type:t,key:a,ref:l!==void 0?l:null,props:n}}Fu.Fragment=Jh;Fu.jsx=wd;Fu.jsxs=wd});var Xf=Ft((Sp,jd)=>{"use strict";jd.exports=Xd()});var op=Ft(Kd=>{var L=be(xe()),Zd=be(Gd()),C=be(Xf()),Wh=`@font-face {
  font-family: "Curious Cat";
  src: url("./assets/fonts/curious-cat/CuriousCat-AmaticSC-Bold.ttf") format("truetype");
  font-weight: 700;
  font-style: normal;
  font-display: swap;
}

:root {
  --desk: #f4efe5;
  --paper: #f4d942;
  --paper-purple: #c38be8;
  --paper-green: #61c98a;
  --paper-blue: #3d79cf;
  --paper-white: #fffdf5;
  --ink: #171714;
  --muted-ink: #56554e;
  --correct: #0b6f3c;
  --incorrect: #b92f29;
  --font-display: "Curious Cat", "Chalkboard SE", "Marker Felt", cursive;
  --font-body: "Curious Cat", "Chalkboard SE", "Marker Felt", cursive;
  --font-options: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --font-hand: "Curious Cat", "Chalkboard SE", "Marker Felt", cursive;
  --font-ui-size: clamp(24px, min(6vw, 4vh), 30px);
  --safe-x: max(25px, env(safe-area-inset-left, 0px));
  --safe-top: max(40px, env(safe-area-inset-top, 0px));
  --safe-bottom: max(40px, env(safe-area-inset-bottom, 0px));
  --paper-grain: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160' viewBox='0 0 160 160'%3E%3Cfilter id='n' x='0' y='0' width='100%25' height='100%25'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.74' numOctaves='3' seed='17'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3CfeComponentTransfer%3E%3CfeFuncA type='table' tableValues='0 .075'/%3E%3C/feComponentTransfer%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='.58'/%3E%3C/svg%3E");
  --paper-fibers: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='220' height='210' viewBox='0 0 220 210'%3E%3Cg fill='none' stroke='%2364573d' stroke-linecap='round' opacity='.055'%3E%3Cpath d='M12 24c9-4 18 3 28-1'/%3E%3Cpath d='M82 17c6 3 14-2 21 1'/%3E%3Cpath d='M157 34c11-4 19 4 33-1'/%3E%3Cpath d='M27 78c8 2 17-3 25 0'/%3E%3Cpath d='M113 69c11 4 18-3 29 0'/%3E%3Cpath d='M184 101c8-2 15 2 22-1'/%3E%3Cpath d='M39 139c10-4 19 3 30-1'/%3E%3Cpath d='M106 166c8 3 15-2 23 1'/%3E%3Cpath d='M168 187c9-3 17 2 27-1'/%3E%3C/g%3E%3Cg fill='%2364573d' opacity='.04'%3E%3Ccircle cx='57' cy='45' r='.7'/%3E%3Ccircle cx='191' cy='61' r='.6'/%3E%3Ccircle cx='19' cy='112' r='.7'/%3E%3Ccircle cx='91' cy='121' r='.5'/%3E%3Ccircle cx='149' cy='143' r='.6'/%3E%3Ccircle cx='61' cy='195' r='.6'/%3E%3C/g%3E%3C/svg%3E");
  --frame-sheet: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M3 3.7 C17 2.2 29 3.2 42 2.5 C57 1.7 75 3.3 97 2.6 C98 20 97.2 35 97.9 50 C98.6 68 97.4 83 97.7 97 C80 98.1 62 97.2 46 98 C30 98.4 15 97.1 2.8 97.5 C2.1 79 3.1 63 2.3 48 C1.8 31 3.4 15 3 3.7 Z' fill='none' stroke='%23171714' stroke-width='1.35' vector-effect='non-scaling-stroke' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  --frame-card: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M3.5 5.2 C18 3.4 31 4.6 45 3.8 C62 2.9 79 4.7 96.5 4 C97.2 23 96.2 37 97 51 C97.8 69 96.5 83 97 95 C79 96.8 63 95.8 48 96.7 C31 97.4 16 96 3.4 96.5 C2.8 78 3.9 63 3 49 C2.3 31 4.1 18 3.5 5.2 Z' fill='none' stroke='%23171714' stroke-width='1.5' vector-effect='non-scaling-stroke' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  --frame-choice: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M3.4 8 C19 4.8 34 6.2 49 5.4 C66 4.5 82 6 97 6.8 C97.7 34 96.6 62 97.2 92 C79 95.2 64 93.5 49 94.3 C31 95.6 17 93.6 3.1 94 C2.4 65 3.8 38 3.4 8 Z' fill='none' stroke='%23171714' stroke-width='1.7' vector-effect='non-scaling-stroke' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  --frame-stamp: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M4 12 C19 6 34 8 49 7 C66 5.8 82 8.5 96 9 C95.7 35 94.5 61 95 89 C76 94 61 91.5 47 92.5 C29 94 16 91.8 5 93 C4.4 67 5.6 39 4 12 Z' fill='none' stroke='currentColor' stroke-width='1.8' vector-effect='non-scaling-stroke' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  --line-hand: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 8' preserveAspectRatio='none'%3E%3Cpath d='M1 4.2 C15 3.2 29 4.8 43 4 C58 3.1 73 4.9 99 3.9' fill='none' stroke='%23171714' stroke-width='1.35' vector-effect='non-scaling-stroke' stroke-linecap='round'/%3E%3C/svg%3E");
}

* { box-sizing: border-box; }

html,
body,
#root {
  width: 100%;
  height: 100%;
  margin: 0;
  overflow: hidden;
}

body {
  background-color: var(--desk);
  background-image:
    linear-gradient(rgba(23, 23, 20, 0.075) 1px, transparent 1px),
    linear-gradient(90deg, rgba(23, 23, 20, 0.075) 1px, transparent 1px);
  background-size: 24px 24px;
  color: var(--ink);
  font-family: var(--font-body);
  -webkit-tap-highlight-color: transparent;
  overscroll-behavior: none;
}

button { font: inherit; }

#root {
  position: relative;
  display: grid;
  place-items: center;
  padding:
    var(--safe-top)
    max(32px, env(safe-area-inset-right, 0px))
    var(--safe-bottom)
    max(32px, env(safe-area-inset-left, 0px));
}

#root::before,
#root::after {
  position: absolute;
  z-index: 0;
  width: min(calc(100% - 64px), 520px);
  height: min(calc(100% - var(--safe-top) - var(--safe-bottom)), 900px);
  content: "";
  pointer-events: none;
}

#root::before {
  background-color: var(--paper-green);
  background-image:
    linear-gradient(112deg, rgba(255, 255, 255, 0.18), transparent 42%, rgba(42, 71, 50, 0.08)),
    var(--paper-grain),
    var(--paper-fibers);
  background-size: 100% 100%, 160px 160px, 220px 210px;
  background-blend-mode: soft-light, multiply, multiply;
  clip-path: polygon(1.5% 2%, 25% 1.2%, 49% 2%, 73% 1.1%, 98.5% 2.2%, 97.9% 32%, 98.7% 56%, 98% 98%, 72% 98.7%, 48% 98%, 23% 98.8%, 1.8% 97.5%, 2.7% 66%, 1.4% 38%);
  filter: drop-shadow(0 11px 12px rgba(23, 23, 20, 0.12));
  transform: translate(-9px, 11px) rotate(-1deg);
}

#root::after {
  background-color: var(--paper-purple);
  background-image:
    linear-gradient(106deg, rgba(255, 255, 255, 0.18), transparent 44%, rgba(65, 43, 80, 0.08)),
    var(--paper-grain),
    var(--paper-fibers);
  background-size: 100% 100%, 160px 160px, 220px 210px;
  background-blend-mode: soft-light, multiply, multiply;
  clip-path: polygon(1.3% 2.7%, 27% 1.3%, 51% 2.1%, 76% 1.2%, 98.7% 2%, 98% 29%, 98.8% 61%, 97.8% 97.6%, 74% 98.8%, 50% 98%, 26% 98.9%, 1.9% 96.9%, 2.8% 68%, 1.4% 39%);
  filter: drop-shadow(0 13px 14px rgba(23, 23, 20, 0.12));
  transform: translate(10px, 18px) rotate(0.8deg);
}

.game-screen,
.result-screen,
.loading {
  z-index: 1;
}

.loading {
  display: grid;
  width: min(100%, 520px);
  height: min(100%, 860px);
  place-items: center;
  border: 2px solid var(--ink);
  background-color: var(--paper);
  background-image: var(--paper-grain), var(--paper-fibers);
  background-size: 160px 160px, 220px 210px;
  box-shadow: -8px 10px 18px rgba(58, 124, 78, 0.28), 8px 18px 22px rgba(103, 58, 132, 0.22);
  font-family: var(--font-display);
  font-size: 2.2rem;
  letter-spacing: 0.08em;
}

.game-screen,
.result-card {
  position: relative;
  isolation: isolate;
  width: min(100%, 520px);
  max-height: 900px;
  border: 0;
  background: transparent;
}

.game-screen::before,
.result-card::before {
  position: absolute;
  z-index: 4;
  inset: 0;
  background: var(--frame-sheet) center / 100% 100% no-repeat;
  content: "";
  pointer-events: none;
}

.game-screen::after,
.result-card::after {
  position: absolute;
  z-index: -1;
  inset: 0;
  background-color: var(--paper);
  background-image:
    linear-gradient(118deg, rgba(255, 255, 255, 0.24), transparent 35%, rgba(102, 83, 18, 0.07)),
    var(--paper-grain),
    var(--paper-fibers);
  background-size: 100% 100%, 160px 160px, 220px 210px;
  background-blend-mode: soft-light, multiply, multiply;
  clip-path: polygon(1.8% 2.6%, 22% 1.2%, 39% 2.2%, 58% 1.2%, 78% 2%, 98.2% 1.6%, 97.6% 28%, 98.5% 49%, 97.7% 69%, 98% 97.4%, 77% 98.7%, 58% 97.8%, 38% 98.6%, 2.3% 97.2%, 3% 75%, 1.7% 56%, 2.7% 33%);
  content: "";
  filter: drop-shadow(0 18px 17px rgba(23, 23, 20, 0.18));
}

.game-screen {
  display: grid;
  height: 100%;
  min-height: 0;
  grid-template-rows: auto auto auto minmax(96px, 1fr) auto;
  gap: clamp(8px, 1.45cqh, 14px);
  padding: clamp(18px, 3.2cqh, 28px) clamp(16px, 4cqi, 28px) clamp(14px, 2.6cqh, 22px);
  container-type: size;
  animation: paper-enter 360ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
}

.paper-head {
  position: relative;
  display: block;
  padding: 0 4px clamp(8px, 1.2cqh, 12px);
  border-bottom: 2px solid transparent;
}

.paper-head::after {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  height: 8px;
  background: var(--line-hand) center / 100% 100% no-repeat;
  content: "";
  pointer-events: none;
}

.paper-head h1 {
  max-width: 100%;
  margin: 0;
  font-family: var(--font-display);
  font-size: clamp(2rem, min(8.8cqi, 5.3cqh), 3.3rem);
  font-weight: 600;
  letter-spacing: 0.01em;
  line-height: 1;
  overflow-wrap: anywhere;
  text-shadow: 0.35px 0.4px 0 rgba(23, 23, 20, 0.22);
  transform: rotate(-0.45deg);
}

.status-bar {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  min-width: 0;
  padding: 2px 7px;
  font-family: var(--font-display);
  font-size: clamp(0.9rem, 3.2cqi, 1.08rem);
  font-weight: 600;
  letter-spacing: 0.025em;
  text-shadow: 0.25px 0.3px 0 rgba(23, 23, 20, 0.18);
}

.question-count,
.timer-box,
.score-box { white-space: nowrap; }

.timer-box {
  min-width: 3ch;
  justify-self: center;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
  text-align: center;
}

.timer-box--urgent { color: var(--incorrect); }

.score-box {
  justify-self: end;
  padding: 0;
  border: 0;
  background: transparent;
}

.question-prompt {
  position: relative;
  max-width: 30ch;
  margin: 0 auto;
  padding: 0;
  font-size: clamp(1.05rem, min(4.4cqi, 2.8cqh), 1.48rem);
  font-weight: 600;
  letter-spacing: -0.012em;
  line-height: 1.18;
  text-align: center;
  text-shadow: 0.25px 0.3px 0 rgba(23, 23, 20, 0.16);
  text-wrap: balance;
}

.question-card {
  position: relative;
  isolation: isolate;
  display: grid;
  min-height: 0;
  grid-template-rows: minmax(0, 1fr) minmax(38px, auto);
  place-items: center;
  gap: 6px;
  overflow: visible;
  padding: clamp(8px, 1.4cqh, 14px);
  border: 0;
  background: transparent;
}

.question-card::before {
  position: absolute;
  z-index: -1;
  inset: 0;
  border-radius: 3.5% 2.7% 3.8% 2.4% / 2.8% 3.6% 2.5% 3.4%;
  background-color: rgba(255, 253, 245, 0.3);
  background-image:
    linear-gradient(110deg, rgba(255, 255, 255, 0.18), transparent 50%, rgba(85, 69, 23, 0.04)),
    var(--paper-grain),
    var(--paper-fibers);
  background-size: 100% 100%, 160px 160px, 220px 210px;
  background-blend-mode: soft-light, multiply, multiply;
  content: "";
  filter: drop-shadow(0 4px 5px rgba(23, 23, 20, 0.14));
}

.question-card::after {
  position: absolute;
  z-index: 1;
  inset: 0;
  background: var(--frame-card) center / 100% 100% no-repeat;
  content: "";
  pointer-events: none;
}

.flag-stage {
  display: grid;
  width: 100%;
  height: 100%;
  min-height: 0;
  place-items: center;
}

.question-visual {
  display: grid;
  min-width: 1.65em;
  min-height: 1.05em;
  place-items: center;
  font-family: "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif;
  font-size: clamp(78px, min(30cqi, 18cqh), 152px);
  font-variant-emoji: emoji;
  line-height: 1;
  filter: drop-shadow(3px 4px 0 rgba(23, 23, 20, 0.17));
  transform: rotate(-1.5deg) scaleX(1.13);
  transform-origin: center;
  animation: subject-in 260ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
}

.feedback {
  display: flex;
  width: min(100%, 360px);
  min-height: 38px;
  align-items: center;
  justify-content: center;
  padding: 5px 10px;
  color: transparent;
  font-family: var(--font-display);
  font-size: clamp(1.05rem, 4.4cqi, 1.42rem);
  letter-spacing: 0.06em;
  line-height: 1;
  text-align: center;
  overflow-wrap: anywhere;
}

.feedback:not(:empty) {
  position: relative;
  width: auto;
  border: 0;
  border-radius: 13px 10px 14px 11px / 10px 14px 9px 13px;
  background-color: var(--paper-white);
  background-image: var(--paper-grain), var(--paper-fibers);
  background-size: 160px 160px, 220px 210px;
  filter: drop-shadow(0 3px 4px rgba(23, 23, 20, 0.12));
  transform: rotate(-0.7deg);
  animation: stamp-in 180ms cubic-bezier(0.2, 0.9, 0.3, 1.25) both;
}

.feedback:not(:empty)::before {
  position: absolute;
  inset: 0;
  background: var(--frame-stamp) center / 100% 100% no-repeat;
  content: "";
  pointer-events: none;
}

.feedback--correct:not(:empty) { color: var(--correct); }
.feedback--incorrect:not(:empty) { color: var(--incorrect); }

.choices {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: clamp(8px, 1.65cqh, 13px) clamp(8px, 2.2cqi, 13px);
}

.choice {
  position: relative;
  display: grid;
  min-width: 0;
  min-height: clamp(54px, 8.2cqh, 72px);
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 9px 12px;
  border: 0;
  outline: none;
  border-radius: 15px 11px 16px 12px / 12px 16px 11px 15px;
  background-color: var(--paper-white);
  background-image:
    linear-gradient(112deg, rgba(255, 255, 255, 0.42), transparent 48%, rgba(85, 69, 23, 0.035)),
    var(--paper-grain),
    var(--paper-fibers);
  background-size: 100% 100%, 160px 160px, 220px 210px;
  background-blend-mode: soft-light, multiply, multiply;
  color: var(--ink);
  cursor: pointer;
  font-size: clamp(0.8rem, 3.15cqi, 1rem);
  font-weight: 600;
  line-height: 1.18;
  text-align: center;
  text-shadow: 0.2px 0.25px 0 rgba(23, 23, 20, 0.16);
  filter: drop-shadow(0 3px 4px rgba(23, 23, 20, 0.13));
  transition: transform 90ms ease, background 140ms ease, color 140ms ease;
  touch-action: manipulation;
}

.choice::before {
  position: absolute;
  inset: 0;
  background: var(--frame-choice) center / 100% 100% no-repeat;
  content: "";
  pointer-events: none;
}

.choice:nth-child(1) { border-radius: 15px 11px 16px 12px / 12px 16px 11px 15px; transform: rotate(-0.25deg); }
.choice:nth-child(2) { border-radius: 12px 16px 11px 15px / 15px 11px 16px 12px; transform: rotate(0.2deg); }
.choice:nth-child(3) { border-radius: 16px 12px 14px 10px / 11px 15px 12px 16px; transform: rotate(0.18deg); }
.choice:nth-child(4) { border-radius: 11px 15px 12px 16px / 16px 12px 15px 11px; transform: rotate(-0.2deg); }

.choice:not(:disabled):active { transform: translate(2px, 2px) rotate(0); }
.choice:focus-visible,
.play-again:focus-visible { outline: 3px dashed var(--ink); outline-offset: 4px; }
.choice:disabled { cursor: default; }

.choice--correct { background-color: var(--correct); color: #fffdf5; }
.choice--incorrect { background-color: var(--incorrect); color: #fffdf5; text-decoration: line-through 3px; }
.choice--muted { background-color: rgba(255, 253, 245, 0.38); color: rgba(23, 23, 20, 0.5); }
.choice__label { min-width: 0; overflow-wrap: anywhere; }

.choice__mark {
  display: grid;
  width: 22px;
  height: 22px;
  place-items: center;
  border: 2px solid currentColor;
  border-radius: 50%;
  font-family: var(--font-display);
  font-size: 0.9rem;
  line-height: 1;
  transform: rotate(-5deg);
}

.result-screen {
  display: grid;
  width: 100%;
  height: 100%;
  place-items: center;
  container-type: size;
}

.result-card {
  display: grid;
  min-height: min(620px, 88cqh);
  place-items: center;
  align-content: center;
  gap: clamp(12px, 2cqh, 18px);
  padding: clamp(28px, 6cqi, 46px) clamp(22px, 5cqi, 34px);
  text-align: center;
  animation: paper-enter 360ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
}

.result-kicker { position: relative; padding-bottom: 8px; border-bottom: 2px solid transparent; font-size: clamp(0.7rem, 2.7cqi, 0.9rem); font-weight: 600; letter-spacing: 0.08em; }
.result-kicker::after { position: absolute; right: 0; bottom: 0; left: 0; height: 8px; background: var(--line-hand) center / 100% 100% no-repeat; content: ""; }
.result-card h1 {
  max-width: 100%;
  margin: 0;
  font-family: var(--font-display);
  font-size: clamp(2.1rem, min(9cqi, 6cqh), 3.4rem);
  font-weight: 600;
  letter-spacing: 0.01em;
  line-height: 0.98;
  overflow-wrap: normal;
  text-shadow: 0.4px 0.45px 0 rgba(23, 23, 20, 0.2);
}
.result-score { position: relative; min-width: min(100%, 290px); padding: 4px 16px; font-family: var(--font-display); font-size: clamp(4.3rem, 18cqi, 6.5rem); letter-spacing: 0.04em; line-height: 1; }
.result-score::before,
.result-score::after { display: none; }
.result-score span { color: var(--muted-ink); font-size: 0.42em; }

.play-again {
  position: relative;
  width: auto;
  min-width: 154px;
  min-height: 48px;
  margin-bottom: clamp(14px, 2.4cqh, 20px);
  padding: 10px 22px;
  border: 0;
  border-radius: 17px 13px 18px 14px / 14px 18px 13px 17px;
  background-color: var(--ink);
  background-image: var(--paper-grain), var(--paper-fibers);
  background-size: 160px 160px, 220px 210px;
  color: var(--paper-white);
  box-shadow: 5px 5px 0 var(--paper-blue);
  cursor: pointer;
  font-family: var(--font-display);
  font-size: clamp(1rem, 4cqi, 1.25rem);
  letter-spacing: 0.06em;
  transition: transform 90ms ease, box-shadow 90ms ease;
}

.play-again::before {
  position: absolute;
  inset: 0;
  background: var(--frame-choice) center / 100% 100% no-repeat;
  content: "";
  opacity: 0.45;
  pointer-events: none;
}

.play-again:active { transform: translate(3px, 3px); box-shadow: 2px 2px 0 var(--paper-blue); }

/* Centered sticky-note stack */
:root {
  --frame-choice-bold: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M3.4 8 C19 4.8 34 6.2 49 5.4 C66 4.5 82 6 97 6.8 C97.7 34 96.6 62 97.2 92 C79 95.2 64 93.5 49 94.3 C31 95.6 17 93.6 3.1 94 C2.4 65 3.8 38 3.4 8 Z' fill='none' stroke='%23171714' stroke-width='2.6' vector-effect='non-scaling-stroke' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  --fill-choice: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M3.4 8 C19 4.8 34 6.2 49 5.4 C66 4.5 82 6 97 6.8 C97.7 34 96.6 62 97.2 92 C79 95.2 64 93.5 49 94.3 C31 95.6 17 93.6 3.1 94 C2.4 65 3.8 38 3.4 8 Z' fill='%23000'/%3E%3C/svg%3E");
}

#root {
  padding:
    var(--safe-top)
    max(25px, env(safe-area-inset-right, 0px))
    var(--safe-bottom)
    max(25px, env(safe-area-inset-left, 0px));
}

#root::before,
#root::after,
.game-screen::before,
.game-screen::after { display: none; }

.game-screen {
  position: relative;
  display: grid;
  width: min(100%, 650px);
  height: 100%;
  max-height: none;
  grid-template-rows: 1fr;
  place-items: center;
  padding: 0;
  background: transparent;
  container-type: size;
  animation: none;
}

.status-bar {
  position: absolute;
  z-index: 20;
  top: 0;
  right: 0;
  left: 0;
  display: grid;
  grid-template-columns: 1fr 1fr;
  align-items: center;
  padding: 1px 4px 0;
  color: var(--ink);
  font-size: var(--font-ui-size);
  letter-spacing: 0.01em;
  pointer-events: none;
}

.status-bar .score-box {
  justify-self: start;
  -webkit-text-stroke: 0.35px currentColor;
  paint-order: stroke fill;
}

.status-bar .timer-box {
  justify-self: end;
  -webkit-text-stroke: 0.35px currentColor;
  paint-order: stroke fill;
}

.status-bar .timer-box--paused {
  color: var(--ink);
}

.start-hint {
  position: absolute;
  z-index: 10;
  top: max(42px, calc(50% - min(48cqi, 35cqh, 260px) - clamp(26px, 4.5cqh, 42px) - 12px));
  left: 50%;
  width: min(90%, 360px);
  color: rgba(23, 23, 20, 0.64);
  font-family: var(--font-display);
  font-size: calc(var(--font-ui-size) * 0.8);
  font-weight: 600;
  letter-spacing: 0.035em;
  line-height: 1.1;
  text-align: center;
  text-wrap: balance;
  pointer-events: none;
  transform: translateX(-50%) rotate(-0.35deg);
  -webkit-text-stroke: 0.34px currentColor;
  paint-order: stroke fill;
}

.sticky-stage {
  position: relative;
  isolation: isolate;
  width: min(96cqi, 70cqh, 520px);
  aspect-ratio: 1;
  place-self: center;
  perspective: 1100px;
}

.sticky-layer,
.sticky-note {
  position: absolute;
  inset: 0;
  border: 0;
  border-radius: 10px 7px 11px 8px / 8px 11px 7px 10px;
  background-image:
    linear-gradient(118deg, rgba(255, 255, 255, 0.2), transparent 38%, rgba(65, 52, 14, 0.06)),
    var(--paper-grain),
    var(--paper-fibers);
  background-size: 100% 100%, 160px 160px, 220px 210px;
  background-blend-mode: soft-light, multiply, multiply;
  box-shadow:
    0 18px 24px rgba(23, 23, 20, 0.16),
    0 3px 4px rgba(23, 23, 20, 0.1),
    inset 0 1px rgba(255, 255, 255, 0.32);
  transform: translate3d(var(--note-x), var(--note-y), 0) rotate(var(--note-rotation));
  transform-origin: center;
}

.sticky-layer {
  pointer-events: none;
  contain: paint;
}

.sticky-layer--far { z-index: 1; }
.sticky-layer--near { z-index: 2; }
.sticky-note { z-index: 3; }

.sticky-layer--yellow,
.sticky-note--yellow { background-color: var(--paper); }

.sticky-layer--green,
.sticky-note--green { background-color: var(--paper-green); }

.sticky-layer--purple,
.sticky-note--purple { background-color: var(--paper-purple); }

.sticky-note {
  display: grid;
  min-width: 0;
  min-height: 0;
  grid-template-rows: auto minmax(0, 1fr) auto;
  gap: clamp(7px, 1.2cqh, 11px);
  overflow: hidden;
  padding: clamp(17px, 4.8cqi, 25px);
  animation: sticky-enter 260ms cubic-bezier(0.25, 1, 0.5, 1) both;
}

.sticky-note::before {
  position: absolute;
  z-index: -1;
  top: 0;
  right: 0;
  left: 0;
  height: 18%;
  background: linear-gradient(to bottom, rgba(255, 255, 255, 0.2), transparent 72%);
  content: "";
  pointer-events: none;
}

.sticky-note::after {
  position: absolute;
  right: 0;
  bottom: 0;
  width: clamp(32px, 10cqi, 54px);
  aspect-ratio: 1;
  background: linear-gradient(135deg, transparent 0 48%, rgba(255, 255, 255, 0.5) 51%, rgba(23, 23, 20, 0.09) 100%);
  clip-path: polygon(100% 0, 100% 100%, 0 100%);
  content: "";
  opacity: 0.44;
  pointer-events: none;
  transform: translate(30%, 30%) scale(0.72);
  transform-origin: 100% 100%;
}

.sticky-note__head {
  position: relative;
  z-index: 1;
  display: grid;
  min-width: 0;
  grid-template-columns: 1fr auto 1fr;
  align-items: baseline;
  gap: 8px;
}

.question-copy {
  grid-row: 2;
  max-width: 31ch;
  margin: 0 auto;
  color: var(--ink);
  font-size: var(--font-ui-size);
  font-weight: 600;
  line-height: 1.22;
  text-align: center;
  text-wrap: balance;
  overflow-wrap: anywhere;
  -webkit-text-stroke: 0.28px currentColor;
  paint-order: stroke fill;
}

.sticky-note__head .question-count {
  justify-self: start;
  padding-top: 0;
  font-size: calc(var(--font-ui-size) * 0.8);
  font-weight: 600;
  letter-spacing: 0.02em;
  -webkit-text-stroke: 0.32px currentColor;
  paint-order: stroke fill;
}

.sticky-note__head h1 {
  grid-column: 2;
  max-width: none;
  margin: 0;
  font-family: var(--font-display);
  font-size: clamp(28px, min(7vw, 4.8vh), 38px);
  font-weight: 600;
  letter-spacing: 0.005em;
  line-height: 1.02;
  text-align: center;
  white-space: nowrap;
  -webkit-text-stroke: 0.48px currentColor;
  paint-order: stroke fill;
}

.sticky-note .question-card {
  grid-row: 2;
  position: relative;
  display: grid;
  min-height: 0;
  grid-template-rows: minmax(0, 1fr);
  gap: 3px;
  padding: 0;
  background: transparent;
  filter: none;
}

.sticky-note .question-card--intro {
  grid-template-rows: minmax(0, 1fr);
}

.sticky-note .question-card--intro .feedback {
  display: none;
}

.sticky-note .question-card::before,
.sticky-note .question-card::after { display: none; }

.sticky-note .flag-stage {
  min-height: 0;
}

.sticky-note .question-visual {
  font-size: clamp(64px, min(23cqi, 16cqh), 110px);
  filter: drop-shadow(0 5px 5px rgba(23, 23, 20, 0.12));
  transform: none;
}

.sticky-note .feedback {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  min-height: 30px;
  padding: 2px 6px;
  font-family: var(--font-hand);
  font-size: var(--font-ui-size);
  font-weight: 700;
  letter-spacing: 0.055em;
  line-height: 1.1;
}

.sticky-note .feedback > span {
  flex: none;
  margin-inline-end: 0.42em;
}

.sticky-note .feedback:not(:empty) {
  position: relative;
  border-radius: 0;
  background: transparent;
  filter: none;
  transform: rotate(-0.35deg);
}

.sticky-note .question-card:has(.feedback:not(:empty)) {
  grid-template-rows: minmax(0, 1fr) auto;
}

.sticky-note .question-card:has(.feedback:not(:empty)) .question-visual {
  font-size: clamp(40px, min(16cqi, 10cqh), 76px);
}

.sticky-note .feedback:not(:empty)::before { display: none; }

.sticky-note .choices {
  grid-row: 3;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: clamp(7px, 1.25cqh, 10px) clamp(7px, 1.8cqi, 11px);
}

.sticky-note .choice {
  --choice-feedback-fill: color-mix(in srgb, var(--paper-white) 96%, transparent);
  min-height: clamp(48px, 7.5cqh, 60px);
  padding: 7px 10px;
  border-radius: 12px 9px 13px 10px / 9px 13px 8px 12px;
  background-color: transparent;
  background-image: none;
  box-shadow: none;
  color: var(--ink);
  filter: none;
  font-family: var(--font-options);
  font-size: clamp(0.85rem, 3.1cqi, 1rem);
  font-weight: 600;
  letter-spacing: 0.025em;
  line-height: 1.15;
  text-shadow: none;
}

.sticky-note .choice__mark { font-family: var(--font-options); }

.sticky-note .choice::before {
  z-index: 2;
  background: var(--frame-choice-bold) center / 100% 100% no-repeat;
}

.sticky-note .choice__label,
.sticky-note .choice__mark {
  position: relative;
  z-index: 3;
}

.sticky-note .choice:nth-child(1) { transform: rotate(-0.35deg); }
.sticky-note .choice:nth-child(2) { transform: rotate(0.28deg); }
.sticky-note .choice:nth-child(3) { transform: rotate(0.24deg); }
.sticky-note .choice:nth-child(4) { transform: rotate(-0.3deg); }

.sticky-note .choice--correct {
  --choice-feedback-fill: var(--correct);
  background-color: transparent;
  color: var(--paper-white);
}

.sticky-note .choice--incorrect {
  --choice-feedback-fill: var(--incorrect);
  background-color: transparent;
  color: var(--paper-white);
  text-decoration: none;
}

.sticky-note .choice::after {
  position: absolute;
  z-index: 1;
  inset: 0;
  background-color: var(--choice-feedback-fill);
  content: "";
  pointer-events: none;
  -webkit-mask: var(--fill-choice) center / 100% 100% no-repeat;
  mask: var(--fill-choice) center / 100% 100% no-repeat;
}

.sticky-note .choice--muted { --choice-feedback-fill: color-mix(in srgb, var(--paper-white) 76%, transparent); background-color: transparent; color: rgba(23, 23, 20, 0.42); }

.sticky-note--leaving {
  pointer-events: none;
  will-change: transform, opacity;
  animation: peel-note 440ms 470ms cubic-bezier(0.4, 0, 0.2, 1) forwards;
}

.sticky-note--leaving::after {
  animation: peel-corner 440ms 470ms cubic-bezier(0.4, 0, 0.2, 1) forwards;
}

.result-card {
  width: min(86cqi, 66cqh, 500px);
  min-height: min(86cqi, 66cqh, 500px);
  aspect-ratio: auto;
  border-radius: 10px 7px 11px 8px / 8px 11px 7px 10px;
  background-color: var(--paper);
  background-image:
    linear-gradient(118deg, rgba(255, 255, 255, 0.2), transparent 38%, rgba(65, 52, 14, 0.06)),
    var(--paper-grain),
    var(--paper-fibers);
  background-size: 100% 100%, 160px 160px, 220px 210px;
  background-blend-mode: soft-light, multiply, multiply;
  box-shadow: 0 18px 24px rgba(23, 23, 20, 0.16);
  transform: rotate(-0.4deg);
}

.result-card::before,
.result-card::after { display: none; }

/* Shared viewport-based size keeps HUD, note and guidance text identical. */
.result-kicker { font-size: var(--font-ui-size); }
.result-card h1 { font-size: clamp(38px, min(10vw, 6.6vh), 56px); }
.result-score { font-size: clamp(80px, min(22vw, 14vh), 120px); }
.play-again { font-size: var(--font-ui-size); }

@keyframes sticky-enter {
  from {
    opacity: 0.72;
    transform: translate3d(var(--note-x), calc(var(--note-y) + 10px), 0) rotate(var(--note-rotation)) scale(0.985);
  }
  to {
    opacity: 1;
    transform: translate3d(var(--note-x), var(--note-y), 0) rotate(var(--note-rotation)) scale(1);
  }
}

@keyframes peel-note {
  0% {
    opacity: 1;
    transform: translate3d(var(--note-x), var(--note-y), 0) rotate(var(--note-rotation)) rotateY(0) scale(1);
  }
  24% {
    opacity: 1;
    transform: translate3d(calc(var(--note-x) + 10px), calc(var(--note-y) - 5px), 28px) rotate(calc(var(--note-rotation) + 1.4deg)) rotateY(-7deg) scale(1.01);
  }
  100% {
    opacity: 0;
    transform: translate3d(calc(var(--note-x) + 112%), calc(var(--note-y) - 20%), 60px) rotate(calc(var(--note-rotation) + 15deg)) rotateY(-30deg) scale(0.97);
  }
}

@keyframes peel-corner {
  0% { opacity: 0.44; transform: translate(30%, 30%) scale(0.72); }
  35% { opacity: 0.92; transform: translate(6%, 6%) scale(1.12) rotate(-7deg); }
  100% { opacity: 0.12; transform: translate(-18%, -18%) scale(1.5) rotate(-14deg); }
}

@keyframes paper-enter {
  from { opacity: 0; transform: translateY(18px) rotate(0.8deg); }
  to { opacity: 1; transform: translateY(0) rotate(0); }
}

@keyframes subject-in {
  from { opacity: 0; transform: translateY(12px) rotate(-4deg) scale(0.88, 0.82); }
  to { opacity: 1; transform: translateY(0) rotate(-1.5deg) scale(1.13, 1); }
}

@keyframes stamp-in {
  from { opacity: 0; transform: rotate(-3deg) scale(1.14); }
  to { opacity: 1; transform: rotate(-0.7deg) scale(1); }
}

@media (max-width: 390px) {
  #root { padding-inline: max(25px, env(safe-area-inset-left, 0px)); }
  .game-screen { padding-inline: 0; }
  .paper-head h1 { font-size: clamp(1.85rem, 9cqi, 2.6rem); }
  .choice { padding-inline: 8px; }
}

@media (max-height: 690px) {
  #root { padding-block: var(--safe-top) var(--safe-bottom); }
  .game-screen { gap: 0; padding-block: 0; }
  .paper-head { padding-bottom: 6px; }
  .paper-head h1 { font-size: clamp(1.75rem, min(7.5cqi, 5cqh), 2.4rem); }
  .question-card { min-height: 88px; padding-block: 5px; }
  .sticky-note .question-card { min-height: 0; padding: 0; }
  .question-visual { font-size: clamp(64px, min(27cqi, 16cqh), 116px); }
  .choice { min-height: 48px; padding-block: 7px; }
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 1ms !important;
    animation-delay: 0ms !important;
    transition-duration: 1ms !important;
  }

  .sticky-note--leaving {
    opacity: 1 !important;
    transform: translate3d(var(--note-x), var(--note-y), 0) rotate(var(--note-rotation)) !important;
  }
}
`,Lf=document.createElement("style");Lf.dataset.quizBundleStyles="";Lf.textContent=Wh;document.head.appendChild(Lf);var $h=`
.sticky-note__head {
  grid-template-columns: 44px minmax(0, 1fr) 44px;
  align-items: start;
  column-gap: clamp(8px, 2.5cqi, 14px);
}

.sticky-note__head .question-count {
  max-width: 100%;
  overflow: hidden;
  text-overflow: clip;
  white-space: nowrap;
}

.sticky-note__head h1 {
  width: 100%;
  max-width: 100%;
  justify-self: center;
  font-size: clamp(
    var(--copy-min-size, 28px),
    min(var(--copy-fluid-width, 7vw), var(--copy-fluid-height, 4.8vh)),
    var(--copy-max-size, 38px)
  );
  line-height: 0.96;
  overflow: hidden;
  text-overflow: clip;
  white-space: nowrap;
}

.result-card {
  height: min(76cqh, 430px);
  min-height: min(76cqh, 430px);
  max-height: min(76cqh, 430px);
  grid-template-rows: auto auto auto auto;
  align-content: center;
  row-gap: clamp(14px, 2.5cqh, 20px);
  overflow: hidden;
}

.result-kicker {
  display: inline-block;
  width: max-content;
  max-width: 100%;
  margin: 0 0 2px;
  padding: 0 6px 12px;
  line-height: 1;
}

.result-kicker::after {
  right: 8%;
  left: 8%;
  height: 6px;
}

.result-card h1 {
  max-width: min(100%, 13em);
  margin: 0;
  padding-block: 3px 5px;
  align-self: center;
  font-size: clamp(
    var(--copy-min-size, 38px),
    min(var(--copy-fluid-width, 10vw), var(--copy-fluid-height, 6.6vh)),
    var(--copy-max-size, 56px)
  );
  line-height: 1.12;
  overflow-wrap: anywhere;
  text-wrap: balance;
}

.result-score {
  margin: 2px 0 4px;
  padding-block: 2px;
  line-height: 1;
}

.sticky-note .feedback > .feedback__content {
  display: inline-block;
  max-width: min(100%, 24ch);
  flex: 0 1 auto;
  margin-inline-end: 0;
  text-align: center;
}

.feedback__icon {
  display: inline;
  margin-inline-end: 0.38em;
  line-height: inherit;
  vertical-align: baseline;
}

.feedback__text {
  display: inline;
  overflow-wrap: anywhere;
}

.sticky-note .feedback:not(:empty) {
  animation: feedback-fade-in 140ms ease-out both;
}

@keyframes feedback-fade-in {
  from { opacity: 0; }
  to { opacity: 1; }
}

.sticky-note .question-card:has(.feedback:not(:empty)) .question-visual {
  font-size: clamp(36px, min(13cqi, 8cqh), 58px);
}

.sticky-note .question-card:has(.feedback:not(:empty)) {
  gap: 8px;
}

@media (max-height: 690px) {
  .sticky-note {
    gap: 5px;
    padding: 14px;
  }

  .sticky-note .feedback {
    font-size: 22px;
    line-height: 1.08;
  }

  .sticky-note .feedback > .feedback__content {
    max-width: 100%;
  }

  .sticky-note .question-card:has(.feedback:not(:empty)) .question-visual {
    animation: none;
    font-size: 50px;
    transform: none;
  }

  .sticky-note .choices {
    row-gap: 6px;
  }

  .sticky-note .choice {
    min-height: 44px;
    padding-block: 5px;
  }
}

.sticky-note .question-card:has(.feedback:not(:empty)) .question-visual {
  transform: translateY(-4px);
}
`,Zf=document.createElement("style");Zf.dataset.quizTextFitStyles="";Zf.textContent=$h;document.head.appendChild(Zf);(function(l,n){let a=n();l&&(l.QuizCore=a)})(typeof globalThis<"u"?globalThis:Kd,function(){function l(p,s){let r=[...p];for(let b=r.length-1;b>0;b-=1){let S=Math.floor(s()*(b+1));[r[b],r[S]]=[r[S],r[b]]}return r}function n(p){if(!Array.isArray(p)||p.length===0)throw new Error("Question pack must contain at least one question.");let s=new Set;p.forEach(r=>{if(!r||typeof r.id!="string"||!r.id.trim())throw new Error("Every question must have a non-empty id.");if(s.has(r.id))throw new Error(`Duplicate question id: ${r.id}`);if(s.add(r.id),!Array.isArray(r.choices)||r.choices.length<2)throw new Error(`Question ${r.id} must have at least two choices.`);if(!r.choices.includes(r.answer))throw new Error(`Question ${r.id}: answer must appear in choices.`)})}function a(p,s={}){n(p);let r=s.random||Math.random,b=s.mix||{easy:4,medium:4,hard:2},S=Math.floor(Number(s.count)),A=Math.min(p.length,Number.isFinite(S)&&S>0?S:10),d=new Set(s.previousIds||[]),o=[],h=Object.entries(b).filter(([,x])=>Number.isFinite(x)&&x>0),v=h.reduce((x,[,T])=>x+T,0),E=h.map(([x,T])=>{let _=A*T/v;return{difficulty:x,amount:Math.floor(_),remainder:_%1}}),z=A-E.reduce((x,T)=>x+T.amount,0);if([...E].sort((x,T)=>T.remainder-x.remainder).forEach(x=>{z>0&&(x.amount++,z--)}),E.forEach(({difficulty:x,amount:T})=>{let _=p.filter(va=>va.difficulty===x),R=Math.min(T,_.length),F=_.filter(va=>!d.has(va.id)),Cl=F.length>=R?F:_;o.push(...l(Cl,r).slice(0,R))}),o.length<A){let x=new Set(o.map(F=>F.id)),T=p.filter(F=>!x.has(F.id)),_=l(T.filter(F=>!d.has(F.id)),r),R=l(T.filter(F=>d.has(F.id)),r);o.push(...[..._,...R].slice(0,A-o.length))}return l(o,r).map(x=>({...x,displayChoices:l(x.choices,r)}))}function e(p,s,r){if(r.low!==void 0){let b=s>0?p/s:0;return b>=.9?r.perfect:b>=.7?r.great:b>=.4?r.good:r.low}return p===s?r.perfect:p>=s*.6?r.great:r.good}function u(p){let s=Math.max(0,Math.ceil(Number(p)||0)),r=Math.max(0,s-1);return{secondsLeft:r,timedOut:r===0}}function i({hasStarted:p,screen:s,locked:r}){let b=s==="playing";return{timerRunning:!!(p&&b&&!r),showStartHint:!!(!p&&b)}}function c(p){let s=Math.max(0,Math.floor(Number(p)||0)),r=["yellow","green","purple"],b=[-.6,.45,-.35,.7,-.45,.3],S=s%2===0;return[{color:r[s%r.length],rotation:b[s%b.length],x:0,y:0},{color:r[(s+1)%r.length],rotation:S?2.4:-2.6,x:S?-9:10,y:S?8:9},{color:r[(s+2)%r.length],rotation:S?-2.8:2.9,x:S?10:-8,y:S?14:15}]}function f(p={},s={},r={}){return{...p,...s,...r}}function m(p={}){let s={};return["tweaks","texts","images","mentions","motions"].forEach(r=>{(p[r]||[]).forEach(b=>{!b||!b.id||Object.prototype.hasOwnProperty.call(b,"default")&&b.value===b.default||(s[b.id]=b.value??b.path)})}),s}function y(p={},s={}){let r={background:"#f4efe5",cardPrimary:"#f4d942",cardSecondary:"#61c98a",cardTertiary:"#c38be8",option:"#fffdf5",text:"#171714",accent:"#3d79cf",correct:"#0b6f3c",incorrect:"#b92f29"},b=A=>typeof A=="string"&&/^#[0-9a-f]{3,4}(?:[0-9a-f]{3,4})?$/i.test(A.trim()),S=(A,d)=>{let o=p[A];if(b(o))return o.trim();let h=s[d];return b(h)?h.trim():r[d]};return{"--desk":S("COLOR_BACKGROUND","background"),"--paper":S("COLOR_CARD_PRIMARY","cardPrimary"),"--paper-green":S("COLOR_CARD_SECONDARY","cardSecondary"),"--paper-purple":S("COLOR_CARD_TERTIARY","cardTertiary"),"--paper-white":S("COLOR_OPTION","option"),"--ink":S("COLOR_TEXT","text"),"--paper-blue":S("COLOR_ACCENT","accent"),"--correct":S("COLOR_CORRECT","correct"),"--incorrect":S("COLOR_INCORRECT","incorrect")}}return{buildRound:a,extractReplacementValues:m,getStickyStack:c,getEvaluation:e,getQuizTimingState:i,mergeTemplateConfig:f,resolveThemeVariables:y,tickQuestionTimer:u}});window.QUIZ_PACK={id:"gen-z-emoji-language",config:{GAME_TITLE:"GEN Z EMOJI CHECK",QUESTION_PROMPT:"",TXT_START_HINT:"TAP AN ANSWER TO BEGIN",TXT_SCORE:"SCORE",MSG_CORRECT:"CORRECT",MSG_INCORRECT:"BEST MATCH:",BTN_PLAY_AGAIN:"TRY AGAIN",EVAL_PERFECT:"Certified Gen Z.",EVAL_GREAT:"Very online. Touch grass.",EVAL_GOOD:"Your memes have expired.",EVAL_LOW:"Nice try, Grandpa.",RESULT_KICKER:"RESULT",ROUND_QUESTIONS:6},mix:{easy:3,medium:2,hard:1},questions:[{id:"skull",difficulty:"easy",visual:"\u{1F480}",visualLabel:"Skull",answer:"I'm dead (laughing)",choices:["I'm dead (laughing)","That's dangerous","I'm sleepy","Keep it secret"]},{id:"nails",difficulty:"easy",visual:"\u{1F485}",visualLabel:"Nail polish",answer:"Slayed it",choices:["Slayed it","Need a hand","Running late","Feeling nervous"]},{id:"tea",difficulty:"easy",visual:"\u2615",visualLabel:"Hot beverage",answer:"Spill the tea",choices:["Spill the tea","Take a nap","Good morning","Calm down"]},{id:"cry",difficulty:"medium",visual:"\u{1F62D}",visualLabel:"Crying face",answer:"I'm crying laughing",choices:["I'm crying laughing","I'm bored","Hurry up","That's a promise"]},{id:"melting",difficulty:"medium",visual:"\u{1FAE0}",visualLabel:"Melting face",answer:"Dying of embarrassment",choices:["Dying of embarrassment","Feeling unstoppable","All sorted","Not impressed"]},{id:"stare",difficulty:"hard",visual:"\u{1F441}\uFE0F\u{1F444}\u{1F441}\uFE0F",visualLabel:"Eyes mouth eyes",answer:"Speechless stare",choices:["Speechless stare","Blowing a kiss","Happy tears","Secret wink"]}]};(()=>{function t(n,a){return Number.isFinite(n)&&Number.isFinite(a)&&a>0&&n/a>=.9}function l(n,a){let e=()=>{};if(!t(n,a)||matchMedia("(prefers-reduced-motion: reduce)").matches||document.hidden)return e;let u=document.createElement("canvas");u.setAttribute("aria-hidden","true"),u.style.cssText="position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:20";let i=u.getContext("2d");if(!i)return e;let c=innerWidth,f=innerHeight,m=Math.min(devicePixelRatio||1,2);u.width=c*m,u.height=f*m,i.scale(m,m);let y=["#ffe25e","#f66b7e","#7fd5ed","#fffbea","#aa8ae7"],p=Array.from({length:64},(d,o)=>{let h=o%2?1:-1;return{x:h<0?-16:c+16,y:f*.65,vx:-h*c*(.3+Math.random()*.32),vy:-f*(.65+Math.random()*.25),delay:Math.random()*.16,size:6+Math.random()*6,spin:(Math.random()-.5)*10,angle:Math.random()*6,color:y[o%y.length]}});document.body.append(u);let s=0,r=!1,b=performance.now();function S(){r||(r=!0,cancelAnimationFrame(s),u.remove(),removeEventListener("resize",S),document.removeEventListener("visibilitychange",S))}function A(d){var v;let o=(d-b)/1e3;if(o>=.66){S();return}i.clearRect(0,0,c,f);let h=(v=document.querySelector(".result-card"))==null?void 0:v.getBoundingClientRect();for(let E of p){let z=o-E.delay;z<0||z>=.5||(i.save(),h&&(i.beginPath(),i.rect(0,0,c,f),i.rect(h.left+18,h.top+18,h.width-36,h.height-36),i.clip("evenodd")),i.translate(E.x+E.vx*z,E.y+E.vy*z+f*.625*z*z),i.rotate(E.angle+E.spin*z),i.scale(1,.3+.7*Math.cos(z*11+E.angle)),i.globalAlpha=Math.min(1,(.5-z)/.22),i.fillStyle=E.color,i.fillRect(-E.size/2,-E.size/4,E.size,E.size/2),i.restore())}s=requestAnimationFrame(A)}return addEventListener("resize",S),document.addEventListener("visibilitychange",S),s=requestAnimationFrame(A),S}window.FootballConfetti={eligible:t,show:l}})();var Ld=1100,Fh={QUESTION_TIME_SECONDS:10,QUESTION_PROMPT:"",TXT_QUESTION:"Question",TXT_START_HINT:"TAP AN ANSWER TO BEGIN",TXT_SCORE:"SCORE",MSG_CORRECT:"CORRECT!",MSG_INCORRECT:"ANSWER:",BTN_PLAY_AGAIN:"TRY AGAIN",RESULT_KICKER:"RESULT",EVAL_PERFECT:"PERFECT!",EVAL_GREAT:"GREAT JOB!",EVAL_GOOD:"NICE TRY!",EVAL_LOW:"KEEP GOING!"};function Ih(t){return Array.from(String(t||"")).reduce((l,n)=>{let a=n.codePointAt(0)||0;return/\s/u.test(n)?l+.32:a>=11904&&a<=40959||a>=44032&&a<=55215||a>=63744&&a<=64255||a>=126976&&a<=129791?l+1:/[MW@#%&]/u.test(n)?l+.9:/[A-Z0-9]/u.test(n)?l+.68:/[ilI1.,'`!:;|]/u.test(n)?l+.34:l+.56},0)}function Vd(t,l){let n=Ih(t),a=l==="title",e=a?10:12,u=a?.58:.5,i=a?.72:.58,c=Math.max(u,Math.min(1,Math.pow(e/Math.max(n,e),i))),f=a?{min:28,width:7,height:4.8,max:38}:{min:38,width:10,height:6.6,max:56};return{"--copy-min-size":`${Math.round(f.min*c)}px`,"--copy-fluid-width":`${(f.width*c).toFixed(2)}vw`,"--copy-fluid-height":`${(f.height*c).toFixed(2)}vh`,"--copy-max-size":`${Math.round(f.max*c)}px`}}var Iu=null;function Ph(){if(Iu)return Iu;let t=window.AudioContext||window.webkitAudioContext;return t?(Iu=new t,Iu):null}function an(t,l,n,a,e=.045){let u=t.createOscillator(),i=t.createGain();u.type="sine",u.frequency.setValueAtTime(l,n),i.gain.setValueAtTime(1e-4,n),i.gain.exponentialRampToValueAtTime(e,n+.01),i.gain.exponentialRampToValueAtTime(1e-4,n+a),u.connect(i).connect(t.destination),u.start(n),u.stop(n+a+.02)}async function Pu(t){try{let l=Ph();if(!l)return;l.state==="suspended"&&await l.resume();let n=l.currentTime;t==="correct"?(an(l,523.25,n,.14),an(l,659.25,n+.12,.18)):t==="incorrect"?(an(l,220,n,.18),an(l,164.81,n+.14,.24)):t==="complete"?(an(l,523.25,n,.18),an(l,659.25,n+.14,.18),an(l,783.99,n+.28,.3)):an(l,392,n,.08,.025)}catch{}}function jf(t="light"){var l;try{(l=window.tt)!=null&&l.vibrate?window.tt.vibrate({style:t}):navigator.vibrate&&navigator.vibrate(t==="notification_error"?[35,35,55]:25)}catch{}}function tp(t={}){let l={};return["tweaks","texts","images","mentions","motions"].forEach(n=>{(t[n]||[]).forEach(a=>{!(a!=null&&a.id)||Object.prototype.hasOwnProperty.call(a,"default")&&a.value===a.default||(l[a.id]=a.value??a.path)})}),l}async function lp(){var t;try{let l=await fetch("./game.config.json",{cache:"no-store"});if(!l.ok)return{};let n=await l.json();return(t=window.QuizCore)!=null&&t.extractReplacementValues?window.QuizCore.extractReplacementValues(n):tp(n)}catch{return{}}}function np(t){var n;let l={...t,COLOR_BACKGROUND:t.COLOR_BACKGROUND,COLOR_CARD_PRIMARY:t.COLOR_CARD_PRIMARY,COLOR_CARD_SECONDARY:t.COLOR_CARD_SECONDARY,COLOR_CARD_TERTIARY:t.COLOR_CARD_TERTIARY,COLOR_OPTION:t.COLOR_OPTION,COLOR_TEXT:t.COLOR_TEXT,COLOR_ACCENT:t.COLOR_ACCENT,COLOR_CORRECT:t.COLOR_CORRECT,COLOR_INCORRECT:t.COLOR_INCORRECT};return window.QuizCore.resolveThemeVariables(l,(n=window.QUIZ_PACK)==null?void 0:n.theme)}function ap(t=[],l={}){return t.map((n,a)=>{let e=`Q${String(a+1).padStart(2,"0")}`,u=n.choices.map((m,y)=>String(l[`${e}_CHOICE_${y+1}`]??"").trim()||m),i=Math.max(0,n.choices.indexOf(n.answer)),f=String(l[`${e}_VISUAL`]??"").trim()||n.visual;return{...n,visual:f,visualLabel:f,choices:u,answer:u[i]}})}function ep(t=[],l={}){var e;let n=window.QUIZ_PACK||{},a=ap(n.questions||[],l);return window.QuizCore.buildRound(a,{count:Number(l.ROUND_QUESTIONS??((e=n.config)==null?void 0:e.ROUND_QUESTIONS))||6,mix:n.mix||{easy:3,medium:2,hard:1},previousIds:t,random:Math.random})}function up({choice:t,question:l,selectedAnswer:n,locked:a,onSelect:e}){let u=t===l.answer,i=t===n,c=a?u?"correct":i?"incorrect":"muted":"idle",f=a&&u?"\u2713":a&&i?"\u2715":null;return(0,C.jsxs)("button",{type:"button",className:`choice choice--${c}`,disabled:a,onClick:()=>e(t),children:[(0,C.jsx)("span",{className:"choice__label",children:t}),f&&(0,C.jsx)("span",{className:"choice__mark","aria-hidden":"true",children:f})]})}function ip({config:t,question:l,questionIndex:n,totalQuestions:a,score:e,selectedAnswer:u,locked:i,secondsLeft:c,timedOut:f,showStartHint:m,onSelect:y}){let p=i&&u===l.answer,s=l.visual||l.flagEmoji||"",r=l.prompt||t.QUESTION_PROMPT||"",b=window.QuizCore.getStickyStack(n),S=A=>({"--note-rotation":`${A.rotation}deg`,"--note-x":`${A.x}px`,"--note-y":`${A.y}px`});return(0,C.jsxs)("main",{className:"game-screen","aria-live":"polite",children:[(0,C.jsxs)("section",{className:"status-bar",children:[(0,C.jsxs)("div",{className:"score-box",children:[t.TXT_SCORE||"SCORE"," ",e]}),(0,C.jsxs)("div",{className:`timer-box${m?" timer-box--paused":c<=3?" timer-box--urgent":""}`,"aria-label":m?`Timer paused at ${c} seconds`:`${c} seconds remaining`,children:[c,"s"]})]}),m&&(0,C.jsx)("div",{className:"start-hint",children:t.TXT_START_HINT||"TAP AN ANSWER TO BEGIN"}),(0,C.jsxs)("section",{className:"sticky-stage",children:[(0,C.jsx)("div",{className:`sticky-layer sticky-layer--${b[2].color} sticky-layer--far`,style:S(b[2]),"aria-hidden":"true"}),(0,C.jsx)("div",{className:`sticky-layer sticky-layer--${b[1].color} sticky-layer--near`,style:S(b[1]),"aria-hidden":"true"}),(0,C.jsxs)("section",{className:`sticky-note sticky-note--${b[0].color}${i?" sticky-note--leaving":""}`,style:S(b[0]),children:[(0,C.jsxs)("header",{className:"sticky-note__head",children:[(0,C.jsxs)("span",{className:"question-count","aria-label":`${t.TXT_QUESTION||"Question"} ${n+1} of ${a}`,children:[n+1," / ",a]}),(0,C.jsx)("h1",{style:Vd(t.GAME_TITLE||"QUIZ CHECK","title"),children:t.GAME_TITLE||"QUIZ CHECK"})]}),s&&r&&(0,C.jsx)("p",{className:"question-copy",children:r}),(0,C.jsxs)("section",{className:`question-card${m?" question-card--intro":""}`,children:[(0,C.jsx)("div",{className:"flag-stage",children:s?(0,C.jsx)("div",{className:"question-visual",role:"img","aria-label":l.visualLabel||l.answer,children:s}):(0,C.jsx)("p",{className:"question-copy",children:r})}),(0,C.jsx)("div",{className:`feedback feedback--${p&&!f?"correct":"incorrect"}`,children:i&&(0,C.jsxs)("span",{className:"feedback__content",children:[(0,C.jsx)("span",{className:"feedback__icon","aria-hidden":"true",children:p&&!f?"\u2713":"\u2715"}),(0,C.jsx)("span",{className:"feedback__text",children:f?(0,C.jsxs)(C.Fragment,{children:["TIME'S UP \xB7 ",t.MSG_INCORRECT," ",l.answer]}):p?t.MSG_CORRECT:(0,C.jsxs)(C.Fragment,{children:[t.MSG_INCORRECT," ",l.answer]})})]})})]}),(0,C.jsx)("section",{className:"choices","aria-label":"Answer choices",children:l.displayChoices.map(A=>(0,C.jsx)(up,{choice:A,question:l,selectedAnswer:u,locked:i,onSelect:y},A))})]},l.id)]})]})}function cp({config:t,score:l,totalQuestions:n,onPlayAgain:a}){(0,L.useEffect)(()=>{var u;(u=window.FootballConfetti)==null||u.show(l,n)},[l,n]);let e=window.QuizCore.getEvaluation(l,n,{perfect:t.EVAL_PERFECT||"PERFECT!",great:t.EVAL_GREAT||"GREAT JOB!",good:t.EVAL_GOOD||"NICE TRY!",low:t.EVAL_LOW});return(0,C.jsx)("main",{className:"result-screen",children:(0,C.jsxs)("section",{className:"result-card",children:[(0,C.jsx)("div",{className:"result-kicker",children:t.RESULT_KICKER||"RESULT"}),(0,C.jsx)("h1",{style:Vd(e,"result"),children:e}),(0,C.jsxs)("div",{className:"result-score",children:[l,(0,C.jsxs)("span",{children:[" / ",n]})]}),(0,C.jsx)("button",{type:"button",className:"play-again",onClick:a,children:t.BTN_PLAY_AGAIN||"TRY AGAIN"})]})})}function fp(){var Kf;let[t,l]=(0,L.useState)(null),[n,a]=(0,L.useState)([]),[e,u]=(0,L.useState)(0),[i,c]=(0,L.useState)(0),[f,m]=(0,L.useState)(null),[y,p]=(0,L.useState)(!1),[s,r]=(0,L.useState)("loading"),[b,S]=(0,L.useState)(10),[A,d]=(0,L.useState)(!1),[o,h]=(0,L.useState)(!1),v=(0,L.useRef)([]),E=(0,L.useRef)(null),z=(0,L.useRef)(null),x=(0,L.useRef)(!1),T=(0,L.useCallback)(()=>{E.current&&window.clearTimeout(E.current),z.current&&window.clearInterval(z.current),E.current=null,z.current=null},[]),_=(0,L.useCallback)(st=>{T();let xt=ep(v.current,st);v.current=xt.map(Gt=>Gt.id),a(xt),u(0),c(0),m(null),x.current=!1,p(!1),S(Number(st.QUESTION_TIME_SECONDS)||10),d(!1),h(!1),r("playing")},[T]);(0,L.useEffect)(()=>{let st=!0;return lp().then(xt=>{var kf;if(!st)return;let Gt=window.QuizCore.mergeTemplateConfig(Fh,(kf=window.QUIZ_PACK)==null?void 0:kf.config,xt),ti=np(Gt);Object.entries(ti).forEach(([Jd,Wd])=>{document.documentElement.style.setProperty(Jd,Wd)}),l(Gt),_(Gt)}),()=>{var xt,Gt;st=!1,T(),(Gt=(xt=window.FootballConfetti)==null?void 0:xt.clear)==null||Gt.call(xt)}},[T,_]);let R=n.length||Number(t==null?void 0:t.ROUND_QUESTIONS)||6,F=((Kf=window.QuizCore)==null?void 0:Kf.getQuizTimingState({hasStarted:o,screen:s,locked:y}))||{timerRunning:!1,showStartHint:!o&&s==="playing"},Cl=(0,L.useCallback)(()=>{if(e>=n.length-1){r("result"),Pu("complete");return}u(st=>st+1),m(null),x.current=!1,p(!1),S(Number(t.QUESTION_TIME_SECONDS)||10),d(!1)},[t,e,n.length]),va=(0,L.useCallback)(st=>{if(x.current||y||s!=="playing"||b<=0)return;h(!0),z.current&&window.clearInterval(z.current);let xt=n[e],Gt=st===xt.answer;x.current=!0,p(!0),m(st),d(!1),Gt&&c(ti=>ti+1),jf(Gt?"notification_success":"notification_error"),Pu(Gt?"correct":"incorrect"),E.current=window.setTimeout(Cl,Ld)},[Cl,y,e,n,s,b]);(0,L.useEffect)(()=>{if(!(!t||!F.timerRunning))return z.current&&window.clearInterval(z.current),z.current=window.setInterval(()=>{S(st=>window.QuizCore.tickQuestionTimer(st).secondsLeft)},1e3),()=>{z.current&&window.clearInterval(z.current)}},[t,e,F.timerRunning]),(0,L.useEffect)(()=>{!t||!o||s!=="playing"||y||b!==0||x.current||(x.current=!0,z.current&&window.clearInterval(z.current),p(!0),m(null),d(!0),jf("notification_error"),Pu("incorrect"),E.current=window.setTimeout(Cl,Ld))},[Cl,t,o,y,s,b]);let kd=(0,L.useCallback)(()=>{var st,xt;jf("light"),Pu("tap"),(xt=(st=window.FootballConfetti)==null?void 0:st.clear)==null||xt.call(st),_(t)},[t,_]);if(!t||s==="loading")return(0,C.jsx)("div",{className:"loading",children:"Loading\u2026"});if(s==="result")return(0,C.jsx)(cp,{config:t,score:i,totalQuestions:R,onPlayAgain:kd});let Vf=n[e];return Vf?(0,C.jsx)(ip,{config:t,question:Vf,questionIndex:e,totalQuestions:R,score:i,selectedAnswer:f,locked:y,secondsLeft:b,timedOut:A,showStartHint:F.showStartHint,onSelect:va}):(0,C.jsx)("div",{className:"loading",children:"Loading\u2026"})}(0,Zd.createRoot)(document.getElementById("root")).render((0,C.jsx)(fp,{}))});op();})();
