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

(()=>{var Zc=Object.create;var sa=Object.defineProperty;var Jc=Object.getOwnPropertyDescriptor;var bc=Object.getOwnPropertyNames;var ef=Object.getPrototypeOf,tf=Object.prototype.hasOwnProperty;var qe=(e,t)=>()=>(t||e((t={exports:{}}).exports,t),t.exports);var nf=(e,t,n,r)=>{if(t&&typeof t=="object"||typeof t=="function")for(let i of bc(t))!tf.call(e,i)&&i!==n&&sa(e,i,{get:()=>t[i],enumerable:!(r=Jc(t,i))||r.enumerable});return e};var ur=(e,t,n)=>(n=e!=null?Zc(ef(e)):{},nf(t||!e||!e.__esModule?sa(n,"default",{value:e,enumerable:!0}):n,e));var ka=qe(L=>{"use strict";var gn=Symbol.for("react.element"),rf=Symbol.for("react.portal"),lf=Symbol.for("react.fragment"),of=Symbol.for("react.strict_mode"),af=Symbol.for("react.profiler"),uf=Symbol.for("react.provider"),sf=Symbol.for("react.context"),cf=Symbol.for("react.forward_ref"),ff=Symbol.for("react.suspense"),df=Symbol.for("react.memo"),pf=Symbol.for("react.lazy"),ca=Symbol.iterator;function mf(e){return e===null||typeof e!="object"?null:(e=ca&&e[ca]||e["@@iterator"],typeof e=="function"?e:null)}var pa={isMounted:function(){return!1},enqueueForceUpdate:function(){},enqueueReplaceState:function(){},enqueueSetState:function(){}},ma=Object.assign,ha={};function jt(e,t,n){this.props=e,this.context=t,this.refs=ha,this.updater=n||pa}jt.prototype.isReactComponent={};jt.prototype.setState=function(e,t){if(typeof e!="object"&&typeof e!="function"&&e!=null)throw Error("setState(...): takes an object of state variables to update or a function which returns an object of state variables.");this.updater.enqueueSetState(this,e,t,"setState")};jt.prototype.forceUpdate=function(e){this.updater.enqueueForceUpdate(this,e,"forceUpdate")};function ga(){}ga.prototype=jt.prototype;function Fi(e,t,n){this.props=e,this.context=t,this.refs=ha,this.updater=n||pa}var ji=Fi.prototype=new ga;ji.constructor=Fi;ma(ji,jt.prototype);ji.isPureReactComponent=!0;var fa=Array.isArray,va=Object.prototype.hasOwnProperty,Ui={current:null},ya={key:!0,ref:!0,__self:!0,__source:!0};function wa(e,t,n){var r,i={},l=null,o=null;if(t!=null)for(r in t.ref!==void 0&&(o=t.ref),t.key!==void 0&&(l=""+t.key),t)va.call(t,r)&&!ya.hasOwnProperty(r)&&(i[r]=t[r]);var a=arguments.length-2;if(a===1)i.children=n;else if(1<a){for(var u=Array(a),d=0;d<a;d++)u[d]=arguments[d+2];i.children=u}if(e&&e.defaultProps)for(r in a=e.defaultProps,a)i[r]===void 0&&(i[r]=a[r]);return{$$typeof:gn,type:e,key:l,ref:o,props:i,_owner:Ui.current}}function hf(e,t){return{$$typeof:gn,type:e.type,key:t,ref:e.ref,props:e.props,_owner:e._owner}}function Qi(e){return typeof e=="object"&&e!==null&&e.$$typeof===gn}function gf(e){var t={"=":"=0",":":"=2"};return"$"+e.replace(/[=:]/g,function(n){return t[n]})}var da=/\/+/g;function Di(e,t){return typeof e=="object"&&e!==null&&e.key!=null?gf(""+e.key):t.toString(36)}function cr(e,t,n,r,i){var l=typeof e;(l==="undefined"||l==="boolean")&&(e=null);var o=!1;if(e===null)o=!0;else switch(l){case"string":case"number":o=!0;break;case"object":switch(e.$$typeof){case gn:case rf:o=!0}}if(o)return o=e,i=i(o),e=r===""?"."+Di(o,0):r,fa(i)?(n="",e!=null&&(n=e.replace(da,"$&/")+"/"),cr(i,t,n,"",function(d){return d})):i!=null&&(Qi(i)&&(i=hf(i,n+(!i.key||o&&o.key===i.key?"":(""+i.key).replace(da,"$&/")+"/")+e)),t.push(i)),1;if(o=0,r=r===""?".":r+":",fa(e))for(var a=0;a<e.length;a++){l=e[a];var u=r+Di(l,a);o+=cr(l,t,n,u,i)}else if(u=mf(e),typeof u=="function")for(e=u.call(e),a=0;!(l=e.next()).done;)l=l.value,u=r+Di(l,a++),o+=cr(l,t,n,u,i);else if(l==="object")throw t=String(e),Error("Objects are not valid as a React child (found: "+(t==="[object Object]"?"object with keys {"+Object.keys(e).join(", ")+"}":t)+"). If you meant to render a collection of children, use an array instead.");return o}function sr(e,t,n){if(e==null)return e;var r=[],i=0;return cr(e,r,"","",function(l){return t.call(n,l,i++)}),r}function vf(e){if(e._status===-1){var t=e._result;t=t(),t.then(function(n){(e._status===0||e._status===-1)&&(e._status=1,e._result=n)},function(n){(e._status===0||e._status===-1)&&(e._status=2,e._result=n)}),e._status===-1&&(e._status=0,e._result=t)}if(e._status===1)return e._result.default;throw e._result}var le={current:null},fr={transition:null},yf={ReactCurrentDispatcher:le,ReactCurrentBatchConfig:fr,ReactCurrentOwner:Ui};function xa(){throw Error("act(...) is not supported in production builds of React.")}L.Children={map:sr,forEach:function(e,t,n){sr(e,function(){t.apply(this,arguments)},n)},count:function(e){var t=0;return sr(e,function(){t++}),t},toArray:function(e){return sr(e,function(t){return t})||[]},only:function(e){if(!Qi(e))throw Error("React.Children.only expected to receive a single React element child.");return e}};L.Component=jt;L.Fragment=lf;L.Profiler=af;L.PureComponent=Fi;L.StrictMode=of;L.Suspense=ff;L.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=yf;L.act=xa;L.cloneElement=function(e,t,n){if(e==null)throw Error("React.cloneElement(...): The argument must be a React element, but you passed "+e+".");var r=ma({},e.props),i=e.key,l=e.ref,o=e._owner;if(t!=null){if(t.ref!==void 0&&(l=t.ref,o=Ui.current),t.key!==void 0&&(i=""+t.key),e.type&&e.type.defaultProps)var a=e.type.defaultProps;for(u in t)va.call(t,u)&&!ya.hasOwnProperty(u)&&(r[u]=t[u]===void 0&&a!==void 0?a[u]:t[u])}var u=arguments.length-2;if(u===1)r.children=n;else if(1<u){a=Array(u);for(var d=0;d<u;d++)a[d]=arguments[d+2];r.children=a}return{$$typeof:gn,type:e.type,key:i,ref:l,props:r,_owner:o}};L.createContext=function(e){return e={$$typeof:sf,_currentValue:e,_currentValue2:e,_threadCount:0,Provider:null,Consumer:null,_defaultValue:null,_globalName:null},e.Provider={$$typeof:uf,_context:e},e.Consumer=e};L.createElement=wa;L.createFactory=function(e){var t=wa.bind(null,e);return t.type=e,t};L.createRef=function(){return{current:null}};L.forwardRef=function(e){return{$$typeof:cf,render:e}};L.isValidElement=Qi;L.lazy=function(e){return{$$typeof:pf,_payload:{_status:-1,_result:e},_init:vf}};L.memo=function(e,t){return{$$typeof:df,type:e,compare:t===void 0?null:t}};L.startTransition=function(e){var t=fr.transition;fr.transition={};try{e()}finally{fr.transition=t}};L.unstable_act=xa;L.useCallback=function(e,t){return le.current.useCallback(e,t)};L.useContext=function(e){return le.current.useContext(e)};L.useDebugValue=function(){};L.useDeferredValue=function(e){return le.current.useDeferredValue(e)};L.useEffect=function(e,t){return le.current.useEffect(e,t)};L.useId=function(){return le.current.useId()};L.useImperativeHandle=function(e,t,n){return le.current.useImperativeHandle(e,t,n)};L.useInsertionEffect=function(e,t){return le.current.useInsertionEffect(e,t)};L.useLayoutEffect=function(e,t){return le.current.useLayoutEffect(e,t)};L.useMemo=function(e,t){return le.current.useMemo(e,t)};L.useReducer=function(e,t,n){return le.current.useReducer(e,t,n)};L.useRef=function(e){return le.current.useRef(e)};L.useState=function(e){return le.current.useState(e)};L.useSyncExternalStore=function(e,t,n){return le.current.useSyncExternalStore(e,t,n)};L.useTransition=function(){return le.current.useTransition()};L.version="18.3.1"});var dr=qe((Hp,Sa)=>{"use strict";Sa.exports=ka()});var Pa=qe(I=>{"use strict";function qi(e,t){var n=e.length;e.push(t);e:for(;0<n;){var r=n-1>>>1,i=e[r];if(0<pr(i,t))e[r]=t,e[n]=i,n=r;else break e}}function Te(e){return e.length===0?null:e[0]}function hr(e){if(e.length===0)return null;var t=e[0],n=e.pop();if(n!==t){e[0]=n;e:for(var r=0,i=e.length,l=i>>>1;r<l;){var o=2*(r+1)-1,a=e[o],u=o+1,d=e[u];if(0>pr(a,n))u<i&&0>pr(d,a)?(e[r]=d,e[u]=n,r=u):(e[r]=a,e[o]=n,r=o);else if(u<i&&0>pr(d,n))e[r]=d,e[u]=n,r=u;else break e}}return t}function pr(e,t){var n=e.sortIndex-t.sortIndex;return n!==0?n:e.id-t.id}typeof performance=="object"&&typeof performance.now=="function"?(Ca=performance,I.unstable_now=function(){return Ca.now()}):(Vi=Date,Ea=Vi.now(),I.unstable_now=function(){return Vi.now()-Ea});var Ca,Vi,Ea,Fe=[],tt=[],wf=1,Se=null,ee=3,gr=!1,Ct=!1,yn=!1,Na=typeof setTimeout=="function"?setTimeout:null,Ra=typeof clearTimeout=="function"?clearTimeout:null,_a=typeof setImmediate<"u"?setImmediate:null;typeof navigator<"u"&&navigator.scheduling!==void 0&&navigator.scheduling.isInputPending!==void 0&&navigator.scheduling.isInputPending.bind(navigator.scheduling);function Hi(e){for(var t=Te(tt);t!==null;){if(t.callback===null)hr(tt);else if(t.startTime<=e)hr(tt),t.sortIndex=t.expirationTime,qi(Fe,t);else break;t=Te(tt)}}function Wi(e){if(yn=!1,Hi(e),!Ct)if(Te(Fe)!==null)Ct=!0,Ki(Yi);else{var t=Te(tt);t!==null&&Gi(Wi,t.startTime-e)}}function Yi(e,t){Ct=!1,yn&&(yn=!1,Ra(wn),wn=-1),gr=!0;var n=ee;try{for(Hi(t),Se=Te(Fe);Se!==null&&(!(Se.expirationTime>t)||e&&!Oa());){var r=Se.callback;if(typeof r=="function"){Se.callback=null,ee=Se.priorityLevel;var i=r(Se.expirationTime<=t);t=I.unstable_now(),typeof i=="function"?Se.callback=i:Se===Te(Fe)&&hr(Fe),Hi(t)}else hr(Fe);Se=Te(Fe)}if(Se!==null)var l=!0;else{var o=Te(tt);o!==null&&Gi(Wi,o.startTime-t),l=!1}return l}finally{Se=null,ee=n,gr=!1}}var vr=!1,mr=null,wn=-1,Ta=5,La=-1;function Oa(){return!(I.unstable_now()-La<Ta)}function Bi(){if(mr!==null){var e=I.unstable_now();La=e;var t=!0;try{t=mr(!0,e)}finally{t?vn():(vr=!1,mr=null)}}else vr=!1}var vn;typeof _a=="function"?vn=function(){_a(Bi)}:typeof MessageChannel<"u"?($i=new MessageChannel,za=$i.port2,$i.port1.onmessage=Bi,vn=function(){za.postMessage(null)}):vn=function(){Na(Bi,0)};var $i,za;function Ki(e){mr=e,vr||(vr=!0,vn())}function Gi(e,t){wn=Na(function(){e(I.unstable_now())},t)}I.unstable_IdlePriority=5;I.unstable_ImmediatePriority=1;I.unstable_LowPriority=4;I.unstable_NormalPriority=3;I.unstable_Profiling=null;I.unstable_UserBlockingPriority=2;I.unstable_cancelCallback=function(e){e.callback=null};I.unstable_continueExecution=function(){Ct||gr||(Ct=!0,Ki(Yi))};I.unstable_forceFrameRate=function(e){0>e||125<e?console.error("forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported"):Ta=0<e?Math.floor(1e3/e):5};I.unstable_getCurrentPriorityLevel=function(){return ee};I.unstable_getFirstCallbackNode=function(){return Te(Fe)};I.unstable_next=function(e){switch(ee){case 1:case 2:case 3:var t=3;break;default:t=ee}var n=ee;ee=t;try{return e()}finally{ee=n}};I.unstable_pauseExecution=function(){};I.unstable_requestPaint=function(){};I.unstable_runWithPriority=function(e,t){switch(e){case 1:case 2:case 3:case 4:case 5:break;default:e=3}var n=ee;ee=e;try{return t()}finally{ee=n}};I.unstable_scheduleCallback=function(e,t,n){var r=I.unstable_now();switch(typeof n=="object"&&n!==null?(n=n.delay,n=typeof n=="number"&&0<n?r+n:r):n=r,e){case 1:var i=-1;break;case 2:i=250;break;case 5:i=1073741823;break;case 4:i=1e4;break;default:i=5e3}return i=n+i,e={id:wf++,callback:t,priorityLevel:e,startTime:n,expirationTime:i,sortIndex:-1},n>r?(e.sortIndex=n,qi(tt,e),Te(Fe)===null&&e===Te(tt)&&(yn?(Ra(wn),wn=-1):yn=!0,Gi(Wi,n-r))):(e.sortIndex=i,qi(Fe,e),Ct||gr||(Ct=!0,Ki(Yi))),e};I.unstable_shouldYield=Oa;I.unstable_wrapCallback=function(e){var t=ee;return function(){var n=ee;ee=t;try{return e.apply(this,arguments)}finally{ee=n}}}});var Ia=qe((Yp,Ma)=>{"use strict";Ma.exports=Pa()});var jc=qe(xe=>{"use strict";var xf=dr(),ye=Ia();function k(e){for(var t="https://reactjs.org/docs/error-decoder.html?invariant="+e,n=1;n<arguments.length;n++)t+="&args[]="+encodeURIComponent(arguments[n]);return"Minified React error #"+e+"; visit "+t+" for the full message or use the non-minified dev environment for full errors and additional helpful warnings."}var Vu=new Set,Vn={};function Dt(e,t){on(e,t),on(e+"Capture",t)}function on(e,t){for(Vn[e]=t,e=0;e<t.length;e++)Vu.add(t[e])}var Xe=!(typeof window>"u"||typeof window.document>"u"||typeof window.document.createElement>"u"),yl=Object.prototype.hasOwnProperty,kf=/^[:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD][:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\-.0-9\u00B7\u0300-\u036F\u203F-\u2040]*$/,Aa={},Da={};function Sf(e){return yl.call(Da,e)?!0:yl.call(Aa,e)?!1:kf.test(e)?Da[e]=!0:(Aa[e]=!0,!1)}function Cf(e,t,n,r){if(n!==null&&n.type===0)return!1;switch(typeof t){case"function":case"symbol":return!0;case"boolean":return r?!1:n!==null?!n.acceptsBooleans:(e=e.toLowerCase().slice(0,5),e!=="data-"&&e!=="aria-");default:return!1}}function Ef(e,t,n,r){if(t===null||typeof t>"u"||Cf(e,t,n,r))return!0;if(r)return!1;if(n!==null)switch(n.type){case 3:return!t;case 4:return t===!1;case 5:return isNaN(t);case 6:return isNaN(t)||1>t}return!1}function ue(e,t,n,r,i,l,o){this.acceptsBooleans=t===2||t===3||t===4,this.attributeName=r,this.attributeNamespace=i,this.mustUseProperty=n,this.propertyName=e,this.type=t,this.sanitizeURL=l,this.removeEmptyString=o}var b={};"children dangerouslySetInnerHTML defaultValue defaultChecked innerHTML suppressContentEditableWarning suppressHydrationWarning style".split(" ").forEach(function(e){b[e]=new ue(e,0,!1,e,null,!1,!1)});[["acceptCharset","accept-charset"],["className","class"],["htmlFor","for"],["httpEquiv","http-equiv"]].forEach(function(e){var t=e[0];b[t]=new ue(t,1,!1,e[1],null,!1,!1)});["contentEditable","draggable","spellCheck","value"].forEach(function(e){b[e]=new ue(e,2,!1,e.toLowerCase(),null,!1,!1)});["autoReverse","externalResourcesRequired","focusable","preserveAlpha"].forEach(function(e){b[e]=new ue(e,2,!1,e,null,!1,!1)});"allowFullScreen async autoFocus autoPlay controls default defer disabled disablePictureInPicture disableRemotePlayback formNoValidate hidden loop noModule noValidate open playsInline readOnly required reversed scoped seamless itemScope".split(" ").forEach(function(e){b[e]=new ue(e,3,!1,e.toLowerCase(),null,!1,!1)});["checked","multiple","muted","selected"].forEach(function(e){b[e]=new ue(e,3,!0,e,null,!1,!1)});["capture","download"].forEach(function(e){b[e]=new ue(e,4,!1,e,null,!1,!1)});["cols","rows","size","span"].forEach(function(e){b[e]=new ue(e,6,!1,e,null,!1,!1)});["rowSpan","start"].forEach(function(e){b[e]=new ue(e,5,!1,e.toLowerCase(),null,!1,!1)});var co=/[\-:]([a-z])/g;function fo(e){return e[1].toUpperCase()}"accent-height alignment-baseline arabic-form baseline-shift cap-height clip-path clip-rule color-interpolation color-interpolation-filters color-profile color-rendering dominant-baseline enable-background fill-opacity fill-rule flood-color flood-opacity font-family font-size font-size-adjust font-stretch font-style font-variant font-weight glyph-name glyph-orientation-horizontal glyph-orientation-vertical horiz-adv-x horiz-origin-x image-rendering letter-spacing lighting-color marker-end marker-mid marker-start overline-position overline-thickness paint-order panose-1 pointer-events rendering-intent shape-rendering stop-color stop-opacity strikethrough-position strikethrough-thickness stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width text-anchor text-decoration text-rendering underline-position underline-thickness unicode-bidi unicode-range units-per-em v-alphabetic v-hanging v-ideographic v-mathematical vector-effect vert-adv-y vert-origin-x vert-origin-y word-spacing writing-mode xmlns:xlink x-height".split(" ").forEach(function(e){var t=e.replace(co,fo);b[t]=new ue(t,1,!1,e,null,!1,!1)});"xlink:actuate xlink:arcrole xlink:role xlink:show xlink:title xlink:type".split(" ").forEach(function(e){var t=e.replace(co,fo);b[t]=new ue(t,1,!1,e,"http://www.w3.org/1999/xlink",!1,!1)});["xml:base","xml:lang","xml:space"].forEach(function(e){var t=e.replace(co,fo);b[t]=new ue(t,1,!1,e,"http://www.w3.org/XML/1998/namespace",!1,!1)});["tabIndex","crossOrigin"].forEach(function(e){b[e]=new ue(e,1,!1,e.toLowerCase(),null,!1,!1)});b.xlinkHref=new ue("xlinkHref",1,!1,"xlink:href","http://www.w3.org/1999/xlink",!0,!1);["src","href","action","formAction"].forEach(function(e){b[e]=new ue(e,1,!1,e.toLowerCase(),null,!0,!0)});function po(e,t,n,r){var i=b.hasOwnProperty(t)?b[t]:null;(i!==null?i.type!==0:r||!(2<t.length)||t[0]!=="o"&&t[0]!=="O"||t[1]!=="n"&&t[1]!=="N")&&(Ef(t,n,i,r)&&(n=null),r||i===null?Sf(t)&&(n===null?e.removeAttribute(t):e.setAttribute(t,""+n)):i.mustUseProperty?e[i.propertyName]=n===null?i.type===3?!1:"":n:(t=i.attributeName,r=i.attributeNamespace,n===null?e.removeAttribute(t):(i=i.type,n=i===3||i===4&&n===!0?"":""+n,r?e.setAttributeNS(r,t,n):e.setAttribute(t,n))))}var et=xf.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED,yr=Symbol.for("react.element"),Vt=Symbol.for("react.portal"),Bt=Symbol.for("react.fragment"),mo=Symbol.for("react.strict_mode"),wl=Symbol.for("react.profiler"),Bu=Symbol.for("react.provider"),$u=Symbol.for("react.context"),ho=Symbol.for("react.forward_ref"),xl=Symbol.for("react.suspense"),kl=Symbol.for("react.suspense_list"),go=Symbol.for("react.memo"),rt=Symbol.for("react.lazy");Symbol.for("react.scope");Symbol.for("react.debug_trace_mode");var qu=Symbol.for("react.offscreen");Symbol.for("react.legacy_hidden");Symbol.for("react.cache");Symbol.for("react.tracing_marker");var Fa=Symbol.iterator;function xn(e){return e===null||typeof e!="object"?null:(e=Fa&&e[Fa]||e["@@iterator"],typeof e=="function"?e:null)}var B=Object.assign,Xi;function Rn(e){if(Xi===void 0)try{throw Error()}catch(n){var t=n.stack.trim().match(/\n( *(at )?)/);Xi=t&&t[1]||""}return`
`+Xi+e}var Zi=!1;function Ji(e,t){if(!e||Zi)return"";Zi=!0;var n=Error.prepareStackTrace;Error.prepareStackTrace=void 0;try{if(t)if(t=function(){throw Error()},Object.defineProperty(t.prototype,"props",{set:function(){throw Error()}}),typeof Reflect=="object"&&Reflect.construct){try{Reflect.construct(t,[])}catch(d){var r=d}Reflect.construct(e,[],t)}else{try{t.call()}catch(d){r=d}e.call(t.prototype)}else{try{throw Error()}catch(d){r=d}e()}}catch(d){if(d&&r&&typeof d.stack=="string"){for(var i=d.stack.split(`
`),l=r.stack.split(`
`),o=i.length-1,a=l.length-1;1<=o&&0<=a&&i[o]!==l[a];)a--;for(;1<=o&&0<=a;o--,a--)if(i[o]!==l[a]){if(o!==1||a!==1)do if(o--,a--,0>a||i[o]!==l[a]){var u=`
`+i[o].replace(" at new "," at ");return e.displayName&&u.includes("<anonymous>")&&(u=u.replace("<anonymous>",e.displayName)),u}while(1<=o&&0<=a);break}}}finally{Zi=!1,Error.prepareStackTrace=n}return(e=e?e.displayName||e.name:"")?Rn(e):""}function _f(e){switch(e.tag){case 5:return Rn(e.type);case 16:return Rn("Lazy");case 13:return Rn("Suspense");case 19:return Rn("SuspenseList");case 0:case 2:case 15:return e=Ji(e.type,!1),e;case 11:return e=Ji(e.type.render,!1),e;case 1:return e=Ji(e.type,!0),e;default:return""}}function Sl(e){if(e==null)return null;if(typeof e=="function")return e.displayName||e.name||null;if(typeof e=="string")return e;switch(e){case Bt:return"Fragment";case Vt:return"Portal";case wl:return"Profiler";case mo:return"StrictMode";case xl:return"Suspense";case kl:return"SuspenseList"}if(typeof e=="object")switch(e.$$typeof){case $u:return(e.displayName||"Context")+".Consumer";case Bu:return(e._context.displayName||"Context")+".Provider";case ho:var t=e.render;return e=e.displayName,e||(e=t.displayName||t.name||"",e=e!==""?"ForwardRef("+e+")":"ForwardRef"),e;case go:return t=e.displayName||null,t!==null?t:Sl(e.type)||"Memo";case rt:t=e._payload,e=e._init;try{return Sl(e(t))}catch{}}return null}function zf(e){var t=e.type;switch(e.tag){case 24:return"Cache";case 9:return(t.displayName||"Context")+".Consumer";case 10:return(t._context.displayName||"Context")+".Provider";case 18:return"DehydratedFragment";case 11:return e=t.render,e=e.displayName||e.name||"",t.displayName||(e!==""?"ForwardRef("+e+")":"ForwardRef");case 7:return"Fragment";case 5:return t;case 4:return"Portal";case 3:return"Root";case 6:return"Text";case 16:return Sl(t);case 8:return t===mo?"StrictMode":"Mode";case 22:return"Offscreen";case 12:return"Profiler";case 21:return"Scope";case 13:return"Suspense";case 19:return"SuspenseList";case 25:return"TracingMarker";case 1:case 0:case 17:case 2:case 14:case 15:if(typeof t=="function")return t.displayName||t.name||null;if(typeof t=="string")return t}return null}function vt(e){switch(typeof e){case"boolean":case"number":case"string":case"undefined":return e;case"object":return e;default:return""}}function Hu(e){var t=e.type;return(e=e.nodeName)&&e.toLowerCase()==="input"&&(t==="checkbox"||t==="radio")}function Nf(e){var t=Hu(e)?"checked":"value",n=Object.getOwnPropertyDescriptor(e.constructor.prototype,t),r=""+e[t];if(!e.hasOwnProperty(t)&&typeof n<"u"&&typeof n.get=="function"&&typeof n.set=="function"){var i=n.get,l=n.set;return Object.defineProperty(e,t,{configurable:!0,get:function(){return i.call(this)},set:function(o){r=""+o,l.call(this,o)}}),Object.defineProperty(e,t,{enumerable:n.enumerable}),{getValue:function(){return r},setValue:function(o){r=""+o},stopTracking:function(){e._valueTracker=null,delete e[t]}}}}function wr(e){e._valueTracker||(e._valueTracker=Nf(e))}function Wu(e){if(!e)return!1;var t=e._valueTracker;if(!t)return!0;var n=t.getValue(),r="";return e&&(r=Hu(e)?e.checked?"true":"false":e.value),e=r,e!==n?(t.setValue(e),!0):!1}function Yr(e){if(e=e||(typeof document<"u"?document:void 0),typeof e>"u")return null;try{return e.activeElement||e.body}catch{return e.body}}function Cl(e,t){var n=t.checked;return B({},t,{defaultChecked:void 0,defaultValue:void 0,value:void 0,checked:n??e._wrapperState.initialChecked})}function ja(e,t){var n=t.defaultValue==null?"":t.defaultValue,r=t.checked!=null?t.checked:t.defaultChecked;n=vt(t.value!=null?t.value:n),e._wrapperState={initialChecked:r,initialValue:n,controlled:t.type==="checkbox"||t.type==="radio"?t.checked!=null:t.value!=null}}function Yu(e,t){t=t.checked,t!=null&&po(e,"checked",t,!1)}function El(e,t){Yu(e,t);var n=vt(t.value),r=t.type;if(n!=null)r==="number"?(n===0&&e.value===""||e.value!=n)&&(e.value=""+n):e.value!==""+n&&(e.value=""+n);else if(r==="submit"||r==="reset"){e.removeAttribute("value");return}t.hasOwnProperty("value")?_l(e,t.type,n):t.hasOwnProperty("defaultValue")&&_l(e,t.type,vt(t.defaultValue)),t.checked==null&&t.defaultChecked!=null&&(e.defaultChecked=!!t.defaultChecked)}function Ua(e,t,n){if(t.hasOwnProperty("value")||t.hasOwnProperty("defaultValue")){var r=t.type;if(!(r!=="submit"&&r!=="reset"||t.value!==void 0&&t.value!==null))return;t=""+e._wrapperState.initialValue,n||t===e.value||(e.value=t),e.defaultValue=t}n=e.name,n!==""&&(e.name=""),e.defaultChecked=!!e._wrapperState.initialChecked,n!==""&&(e.name=n)}function _l(e,t,n){(t!=="number"||Yr(e.ownerDocument)!==e)&&(n==null?e.defaultValue=""+e._wrapperState.initialValue:e.defaultValue!==""+n&&(e.defaultValue=""+n))}var Tn=Array.isArray;function bt(e,t,n,r){if(e=e.options,t){t={};for(var i=0;i<n.length;i++)t["$"+n[i]]=!0;for(n=0;n<e.length;n++)i=t.hasOwnProperty("$"+e[n].value),e[n].selected!==i&&(e[n].selected=i),i&&r&&(e[n].defaultSelected=!0)}else{for(n=""+vt(n),t=null,i=0;i<e.length;i++){if(e[i].value===n){e[i].selected=!0,r&&(e[i].defaultSelected=!0);return}t!==null||e[i].disabled||(t=e[i])}t!==null&&(t.selected=!0)}}function zl(e,t){if(t.dangerouslySetInnerHTML!=null)throw Error(k(91));return B({},t,{value:void 0,defaultValue:void 0,children:""+e._wrapperState.initialValue})}function Qa(e,t){var n=t.value;if(n==null){if(n=t.children,t=t.defaultValue,n!=null){if(t!=null)throw Error(k(92));if(Tn(n)){if(1<n.length)throw Error(k(93));n=n[0]}t=n}t==null&&(t=""),n=t}e._wrapperState={initialValue:vt(n)}}function Ku(e,t){var n=vt(t.value),r=vt(t.defaultValue);n!=null&&(n=""+n,n!==e.value&&(e.value=n),t.defaultValue==null&&e.defaultValue!==n&&(e.defaultValue=n)),r!=null&&(e.defaultValue=""+r)}function Va(e){var t=e.textContent;t===e._wrapperState.initialValue&&t!==""&&t!==null&&(e.value=t)}function Gu(e){switch(e){case"svg":return"http://www.w3.org/2000/svg";case"math":return"http://www.w3.org/1998/Math/MathML";default:return"http://www.w3.org/1999/xhtml"}}function Nl(e,t){return e==null||e==="http://www.w3.org/1999/xhtml"?Gu(t):e==="http://www.w3.org/2000/svg"&&t==="foreignObject"?"http://www.w3.org/1999/xhtml":e}var xr,Xu=function(e){return typeof MSApp<"u"&&MSApp.execUnsafeLocalFunction?function(t,n,r,i){MSApp.execUnsafeLocalFunction(function(){return e(t,n,r,i)})}:e}(function(e,t){if(e.namespaceURI!=="http://www.w3.org/2000/svg"||"innerHTML"in e)e.innerHTML=t;else{for(xr=xr||document.createElement("div"),xr.innerHTML="<svg>"+t.valueOf().toString()+"</svg>",t=xr.firstChild;e.firstChild;)e.removeChild(e.firstChild);for(;t.firstChild;)e.appendChild(t.firstChild)}});function Bn(e,t){if(t){var n=e.firstChild;if(n&&n===e.lastChild&&n.nodeType===3){n.nodeValue=t;return}}e.textContent=t}var Pn={animationIterationCount:!0,aspectRatio:!0,borderImageOutset:!0,borderImageSlice:!0,borderImageWidth:!0,boxFlex:!0,boxFlexGroup:!0,boxOrdinalGroup:!0,columnCount:!0,columns:!0,flex:!0,flexGrow:!0,flexPositive:!0,flexShrink:!0,flexNegative:!0,flexOrder:!0,gridArea:!0,gridRow:!0,gridRowEnd:!0,gridRowSpan:!0,gridRowStart:!0,gridColumn:!0,gridColumnEnd:!0,gridColumnSpan:!0,gridColumnStart:!0,fontWeight:!0,lineClamp:!0,lineHeight:!0,opacity:!0,order:!0,orphans:!0,tabSize:!0,widows:!0,zIndex:!0,zoom:!0,fillOpacity:!0,floodOpacity:!0,stopOpacity:!0,strokeDasharray:!0,strokeDashoffset:!0,strokeMiterlimit:!0,strokeOpacity:!0,strokeWidth:!0},Rf=["Webkit","ms","Moz","O"];Object.keys(Pn).forEach(function(e){Rf.forEach(function(t){t=t+e.charAt(0).toUpperCase()+e.substring(1),Pn[t]=Pn[e]})});function Zu(e,t,n){return t==null||typeof t=="boolean"||t===""?"":n||typeof t!="number"||t===0||Pn.hasOwnProperty(e)&&Pn[e]?(""+t).trim():t+"px"}function Ju(e,t){e=e.style;for(var n in t)if(t.hasOwnProperty(n)){var r=n.indexOf("--")===0,i=Zu(n,t[n],r);n==="float"&&(n="cssFloat"),r?e.setProperty(n,i):e[n]=i}}var Tf=B({menuitem:!0},{area:!0,base:!0,br:!0,col:!0,embed:!0,hr:!0,img:!0,input:!0,keygen:!0,link:!0,meta:!0,param:!0,source:!0,track:!0,wbr:!0});function Rl(e,t){if(t){if(Tf[e]&&(t.children!=null||t.dangerouslySetInnerHTML!=null))throw Error(k(137,e));if(t.dangerouslySetInnerHTML!=null){if(t.children!=null)throw Error(k(60));if(typeof t.dangerouslySetInnerHTML!="object"||!("__html"in t.dangerouslySetInnerHTML))throw Error(k(61))}if(t.style!=null&&typeof t.style!="object")throw Error(k(62))}}function Tl(e,t){if(e.indexOf("-")===-1)return typeof t.is=="string";switch(e){case"annotation-xml":case"color-profile":case"font-face":case"font-face-src":case"font-face-uri":case"font-face-format":case"font-face-name":case"missing-glyph":return!1;default:return!0}}var Ll=null;function vo(e){return e=e.target||e.srcElement||window,e.correspondingUseElement&&(e=e.correspondingUseElement),e.nodeType===3?e.parentNode:e}var Ol=null,en=null,tn=null;function Ba(e){if(e=or(e)){if(typeof Ol!="function")throw Error(k(280));var t=e.stateNode;t&&(t=ki(t),Ol(e.stateNode,e.type,t))}}function bu(e){en?tn?tn.push(e):tn=[e]:en=e}function es(){if(en){var e=en,t=tn;if(tn=en=null,Ba(e),t)for(e=0;e<t.length;e++)Ba(t[e])}}function ts(e,t){return e(t)}function ns(){}var bi=!1;function rs(e,t,n){if(bi)return e(t,n);bi=!0;try{return ts(e,t,n)}finally{bi=!1,(en!==null||tn!==null)&&(ns(),es())}}function $n(e,t){var n=e.stateNode;if(n===null)return null;var r=ki(n);if(r===null)return null;n=r[t];e:switch(t){case"onClick":case"onClickCapture":case"onDoubleClick":case"onDoubleClickCapture":case"onMouseDown":case"onMouseDownCapture":case"onMouseMove":case"onMouseMoveCapture":case"onMouseUp":case"onMouseUpCapture":case"onMouseEnter":(r=!r.disabled)||(e=e.type,r=!(e==="button"||e==="input"||e==="select"||e==="textarea")),e=!r;break e;default:e=!1}if(e)return null;if(n&&typeof n!="function")throw Error(k(231,t,typeof n));return n}var Pl=!1;if(Xe)try{Ut={},Object.defineProperty(Ut,"passive",{get:function(){Pl=!0}}),window.addEventListener("test",Ut,Ut),window.removeEventListener("test",Ut,Ut)}catch{Pl=!1}var Ut;function Lf(e,t,n,r,i,l,o,a,u){var d=Array.prototype.slice.call(arguments,3);try{t.apply(n,d)}catch(g){this.onError(g)}}var Mn=!1,Kr=null,Gr=!1,Ml=null,Of={onError:function(e){Mn=!0,Kr=e}};function Pf(e,t,n,r,i,l,o,a,u){Mn=!1,Kr=null,Lf.apply(Of,arguments)}function Mf(e,t,n,r,i,l,o,a,u){if(Pf.apply(this,arguments),Mn){if(Mn){var d=Kr;Mn=!1,Kr=null}else throw Error(k(198));Gr||(Gr=!0,Ml=d)}}function Ft(e){var t=e,n=e;if(e.alternate)for(;t.return;)t=t.return;else{e=t;do t=e,t.flags&4098&&(n=t.return),e=t.return;while(e)}return t.tag===3?n:null}function is(e){if(e.tag===13){var t=e.memoizedState;if(t===null&&(e=e.alternate,e!==null&&(t=e.memoizedState)),t!==null)return t.dehydrated}return null}function $a(e){if(Ft(e)!==e)throw Error(k(188))}function If(e){var t=e.alternate;if(!t){if(t=Ft(e),t===null)throw Error(k(188));return t!==e?null:e}for(var n=e,r=t;;){var i=n.return;if(i===null)break;var l=i.alternate;if(l===null){if(r=i.return,r!==null){n=r;continue}break}if(i.child===l.child){for(l=i.child;l;){if(l===n)return $a(i),e;if(l===r)return $a(i),t;l=l.sibling}throw Error(k(188))}if(n.return!==r.return)n=i,r=l;else{for(var o=!1,a=i.child;a;){if(a===n){o=!0,n=i,r=l;break}if(a===r){o=!0,r=i,n=l;break}a=a.sibling}if(!o){for(a=l.child;a;){if(a===n){o=!0,n=l,r=i;break}if(a===r){o=!0,r=l,n=i;break}a=a.sibling}if(!o)throw Error(k(189))}}if(n.alternate!==r)throw Error(k(190))}if(n.tag!==3)throw Error(k(188));return n.stateNode.current===n?e:t}function ls(e){return e=If(e),e!==null?os(e):null}function os(e){if(e.tag===5||e.tag===6)return e;for(e=e.child;e!==null;){var t=os(e);if(t!==null)return t;e=e.sibling}return null}var as=ye.unstable_scheduleCallback,qa=ye.unstable_cancelCallback,Af=ye.unstable_shouldYield,Df=ye.unstable_requestPaint,q=ye.unstable_now,Ff=ye.unstable_getCurrentPriorityLevel,yo=ye.unstable_ImmediatePriority,us=ye.unstable_UserBlockingPriority,Xr=ye.unstable_NormalPriority,jf=ye.unstable_LowPriority,ss=ye.unstable_IdlePriority,vi=null,Ve=null;function Uf(e){if(Ve&&typeof Ve.onCommitFiberRoot=="function")try{Ve.onCommitFiberRoot(vi,e,void 0,(e.current.flags&128)===128)}catch{}}var Ie=Math.clz32?Math.clz32:Bf,Qf=Math.log,Vf=Math.LN2;function Bf(e){return e>>>=0,e===0?32:31-(Qf(e)/Vf|0)|0}var kr=64,Sr=4194304;function Ln(e){switch(e&-e){case 1:return 1;case 2:return 2;case 4:return 4;case 8:return 8;case 16:return 16;case 32:return 32;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return e&4194240;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return e&130023424;case 134217728:return 134217728;case 268435456:return 268435456;case 536870912:return 536870912;case 1073741824:return 1073741824;default:return e}}function Zr(e,t){var n=e.pendingLanes;if(n===0)return 0;var r=0,i=e.suspendedLanes,l=e.pingedLanes,o=n&268435455;if(o!==0){var a=o&~i;a!==0?r=Ln(a):(l&=o,l!==0&&(r=Ln(l)))}else o=n&~i,o!==0?r=Ln(o):l!==0&&(r=Ln(l));if(r===0)return 0;if(t!==0&&t!==r&&!(t&i)&&(i=r&-r,l=t&-t,i>=l||i===16&&(l&4194240)!==0))return t;if(r&4&&(r|=n&16),t=e.entangledLanes,t!==0)for(e=e.entanglements,t&=r;0<t;)n=31-Ie(t),i=1<<n,r|=e[n],t&=~i;return r}function $f(e,t){switch(e){case 1:case 2:case 4:return t+250;case 8:case 16:case 32:case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return t+5e3;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return-1;case 134217728:case 268435456:case 536870912:case 1073741824:return-1;default:return-1}}function qf(e,t){for(var n=e.suspendedLanes,r=e.pingedLanes,i=e.expirationTimes,l=e.pendingLanes;0<l;){var o=31-Ie(l),a=1<<o,u=i[o];u===-1?(!(a&n)||a&r)&&(i[o]=$f(a,t)):u<=t&&(e.expiredLanes|=a),l&=~a}}function Il(e){return e=e.pendingLanes&-1073741825,e!==0?e:e&1073741824?1073741824:0}function cs(){var e=kr;return kr<<=1,!(kr&4194240)&&(kr=64),e}function el(e){for(var t=[],n=0;31>n;n++)t.push(e);return t}function ir(e,t,n){e.pendingLanes|=t,t!==536870912&&(e.suspendedLanes=0,e.pingedLanes=0),e=e.eventTimes,t=31-Ie(t),e[t]=n}function Hf(e,t){var n=e.pendingLanes&~t;e.pendingLanes=t,e.suspendedLanes=0,e.pingedLanes=0,e.expiredLanes&=t,e.mutableReadLanes&=t,e.entangledLanes&=t,t=e.entanglements;var r=e.eventTimes;for(e=e.expirationTimes;0<n;){var i=31-Ie(n),l=1<<i;t[i]=0,r[i]=-1,e[i]=-1,n&=~l}}function wo(e,t){var n=e.entangledLanes|=t;for(e=e.entanglements;n;){var r=31-Ie(n),i=1<<r;i&t|e[r]&t&&(e[r]|=t),n&=~i}}var M=0;function fs(e){return e&=-e,1<e?4<e?e&268435455?16:536870912:4:1}var ds,xo,ps,ms,hs,Al=!1,Cr=[],st=null,ct=null,ft=null,qn=new Map,Hn=new Map,lt=[],Wf="mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset submit".split(" ");function Ha(e,t){switch(e){case"focusin":case"focusout":st=null;break;case"dragenter":case"dragleave":ct=null;break;case"mouseover":case"mouseout":ft=null;break;case"pointerover":case"pointerout":qn.delete(t.pointerId);break;case"gotpointercapture":case"lostpointercapture":Hn.delete(t.pointerId)}}function kn(e,t,n,r,i,l){return e===null||e.nativeEvent!==l?(e={blockedOn:t,domEventName:n,eventSystemFlags:r,nativeEvent:l,targetContainers:[i]},t!==null&&(t=or(t),t!==null&&xo(t)),e):(e.eventSystemFlags|=r,t=e.targetContainers,i!==null&&t.indexOf(i)===-1&&t.push(i),e)}function Yf(e,t,n,r,i){switch(t){case"focusin":return st=kn(st,e,t,n,r,i),!0;case"dragenter":return ct=kn(ct,e,t,n,r,i),!0;case"mouseover":return ft=kn(ft,e,t,n,r,i),!0;case"pointerover":var l=i.pointerId;return qn.set(l,kn(qn.get(l)||null,e,t,n,r,i)),!0;case"gotpointercapture":return l=i.pointerId,Hn.set(l,kn(Hn.get(l)||null,e,t,n,r,i)),!0}return!1}function gs(e){var t=zt(e.target);if(t!==null){var n=Ft(t);if(n!==null){if(t=n.tag,t===13){if(t=is(n),t!==null){e.blockedOn=t,hs(e.priority,function(){ps(n)});return}}else if(t===3&&n.stateNode.current.memoizedState.isDehydrated){e.blockedOn=n.tag===3?n.stateNode.containerInfo:null;return}}}e.blockedOn=null}function Fr(e){if(e.blockedOn!==null)return!1;for(var t=e.targetContainers;0<t.length;){var n=Dl(e.domEventName,e.eventSystemFlags,t[0],e.nativeEvent);if(n===null){n=e.nativeEvent;var r=new n.constructor(n.type,n);Ll=r,n.target.dispatchEvent(r),Ll=null}else return t=or(n),t!==null&&xo(t),e.blockedOn=n,!1;t.shift()}return!0}function Wa(e,t,n){Fr(e)&&n.delete(t)}function Kf(){Al=!1,st!==null&&Fr(st)&&(st=null),ct!==null&&Fr(ct)&&(ct=null),ft!==null&&Fr(ft)&&(ft=null),qn.forEach(Wa),Hn.forEach(Wa)}function Sn(e,t){e.blockedOn===t&&(e.blockedOn=null,Al||(Al=!0,ye.unstable_scheduleCallback(ye.unstable_NormalPriority,Kf)))}function Wn(e){function t(i){return Sn(i,e)}if(0<Cr.length){Sn(Cr[0],e);for(var n=1;n<Cr.length;n++){var r=Cr[n];r.blockedOn===e&&(r.blockedOn=null)}}for(st!==null&&Sn(st,e),ct!==null&&Sn(ct,e),ft!==null&&Sn(ft,e),qn.forEach(t),Hn.forEach(t),n=0;n<lt.length;n++)r=lt[n],r.blockedOn===e&&(r.blockedOn=null);for(;0<lt.length&&(n=lt[0],n.blockedOn===null);)gs(n),n.blockedOn===null&&lt.shift()}var nn=et.ReactCurrentBatchConfig,Jr=!0;function Gf(e,t,n,r){var i=M,l=nn.transition;nn.transition=null;try{M=1,ko(e,t,n,r)}finally{M=i,nn.transition=l}}function Xf(e,t,n,r){var i=M,l=nn.transition;nn.transition=null;try{M=4,ko(e,t,n,r)}finally{M=i,nn.transition=l}}function ko(e,t,n,r){if(Jr){var i=Dl(e,t,n,r);if(i===null)al(e,t,r,br,n),Ha(e,r);else if(Yf(i,e,t,n,r))r.stopPropagation();else if(Ha(e,r),t&4&&-1<Wf.indexOf(e)){for(;i!==null;){var l=or(i);if(l!==null&&ds(l),l=Dl(e,t,n,r),l===null&&al(e,t,r,br,n),l===i)break;i=l}i!==null&&r.stopPropagation()}else al(e,t,r,null,n)}}var br=null;function Dl(e,t,n,r){if(br=null,e=vo(r),e=zt(e),e!==null)if(t=Ft(e),t===null)e=null;else if(n=t.tag,n===13){if(e=is(t),e!==null)return e;e=null}else if(n===3){if(t.stateNode.current.memoizedState.isDehydrated)return t.tag===3?t.stateNode.containerInfo:null;e=null}else t!==e&&(e=null);return br=e,null}function vs(e){switch(e){case"cancel":case"click":case"close":case"contextmenu":case"copy":case"cut":case"auxclick":case"dblclick":case"dragend":case"dragstart":case"drop":case"focusin":case"focusout":case"input":case"invalid":case"keydown":case"keypress":case"keyup":case"mousedown":case"mouseup":case"paste":case"pause":case"play":case"pointercancel":case"pointerdown":case"pointerup":case"ratechange":case"reset":case"resize":case"seeked":case"submit":case"touchcancel":case"touchend":case"touchstart":case"volumechange":case"change":case"selectionchange":case"textInput":case"compositionstart":case"compositionend":case"compositionupdate":case"beforeblur":case"afterblur":case"beforeinput":case"blur":case"fullscreenchange":case"focus":case"hashchange":case"popstate":case"select":case"selectstart":return 1;case"drag":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"mousemove":case"mouseout":case"mouseover":case"pointermove":case"pointerout":case"pointerover":case"scroll":case"toggle":case"touchmove":case"wheel":case"mouseenter":case"mouseleave":case"pointerenter":case"pointerleave":return 4;case"message":switch(Ff()){case yo:return 1;case us:return 4;case Xr:case jf:return 16;case ss:return 536870912;default:return 16}default:return 16}}var at=null,So=null,jr=null;function ys(){if(jr)return jr;var e,t=So,n=t.length,r,i="value"in at?at.value:at.textContent,l=i.length;for(e=0;e<n&&t[e]===i[e];e++);var o=n-e;for(r=1;r<=o&&t[n-r]===i[l-r];r++);return jr=i.slice(e,1<r?1-r:void 0)}function Ur(e){var t=e.keyCode;return"charCode"in e?(e=e.charCode,e===0&&t===13&&(e=13)):e=t,e===10&&(e=13),32<=e||e===13?e:0}function Er(){return!0}function Ya(){return!1}function we(e){function t(n,r,i,l,o){this._reactName=n,this._targetInst=i,this.type=r,this.nativeEvent=l,this.target=o,this.currentTarget=null;for(var a in e)e.hasOwnProperty(a)&&(n=e[a],this[a]=n?n(l):l[a]);return this.isDefaultPrevented=(l.defaultPrevented!=null?l.defaultPrevented:l.returnValue===!1)?Er:Ya,this.isPropagationStopped=Ya,this}return B(t.prototype,{preventDefault:function(){this.defaultPrevented=!0;var n=this.nativeEvent;n&&(n.preventDefault?n.preventDefault():typeof n.returnValue!="unknown"&&(n.returnValue=!1),this.isDefaultPrevented=Er)},stopPropagation:function(){var n=this.nativeEvent;n&&(n.stopPropagation?n.stopPropagation():typeof n.cancelBubble!="unknown"&&(n.cancelBubble=!0),this.isPropagationStopped=Er)},persist:function(){},isPersistent:Er}),t}var pn={eventPhase:0,bubbles:0,cancelable:0,timeStamp:function(e){return e.timeStamp||Date.now()},defaultPrevented:0,isTrusted:0},Co=we(pn),lr=B({},pn,{view:0,detail:0}),Zf=we(lr),tl,nl,Cn,yi=B({},lr,{screenX:0,screenY:0,clientX:0,clientY:0,pageX:0,pageY:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,getModifierState:Eo,button:0,buttons:0,relatedTarget:function(e){return e.relatedTarget===void 0?e.fromElement===e.srcElement?e.toElement:e.fromElement:e.relatedTarget},movementX:function(e){return"movementX"in e?e.movementX:(e!==Cn&&(Cn&&e.type==="mousemove"?(tl=e.screenX-Cn.screenX,nl=e.screenY-Cn.screenY):nl=tl=0,Cn=e),tl)},movementY:function(e){return"movementY"in e?e.movementY:nl}}),Ka=we(yi),Jf=B({},yi,{dataTransfer:0}),bf=we(Jf),ed=B({},lr,{relatedTarget:0}),rl=we(ed),td=B({},pn,{animationName:0,elapsedTime:0,pseudoElement:0}),nd=we(td),rd=B({},pn,{clipboardData:function(e){return"clipboardData"in e?e.clipboardData:window.clipboardData}}),id=we(rd),ld=B({},pn,{data:0}),Ga=we(ld),od={Esc:"Escape",Spacebar:" ",Left:"ArrowLeft",Up:"ArrowUp",Right:"ArrowRight",Down:"ArrowDown",Del:"Delete",Win:"OS",Menu:"ContextMenu",Apps:"ContextMenu",Scroll:"ScrollLock",MozPrintableKey:"Unidentified"},ad={8:"Backspace",9:"Tab",12:"Clear",13:"Enter",16:"Shift",17:"Control",18:"Alt",19:"Pause",20:"CapsLock",27:"Escape",32:" ",33:"PageUp",34:"PageDown",35:"End",36:"Home",37:"ArrowLeft",38:"ArrowUp",39:"ArrowRight",40:"ArrowDown",45:"Insert",46:"Delete",112:"F1",113:"F2",114:"F3",115:"F4",116:"F5",117:"F6",118:"F7",119:"F8",120:"F9",121:"F10",122:"F11",123:"F12",144:"NumLock",145:"ScrollLock",224:"Meta"},ud={Alt:"altKey",Control:"ctrlKey",Meta:"metaKey",Shift:"shiftKey"};function sd(e){var t=this.nativeEvent;return t.getModifierState?t.getModifierState(e):(e=ud[e])?!!t[e]:!1}function Eo(){return sd}var cd=B({},lr,{key:function(e){if(e.key){var t=od[e.key]||e.key;if(t!=="Unidentified")return t}return e.type==="keypress"?(e=Ur(e),e===13?"Enter":String.fromCharCode(e)):e.type==="keydown"||e.type==="keyup"?ad[e.keyCode]||"Unidentified":""},code:0,location:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,repeat:0,locale:0,getModifierState:Eo,charCode:function(e){return e.type==="keypress"?Ur(e):0},keyCode:function(e){return e.type==="keydown"||e.type==="keyup"?e.keyCode:0},which:function(e){return e.type==="keypress"?Ur(e):e.type==="keydown"||e.type==="keyup"?e.keyCode:0}}),fd=we(cd),dd=B({},yi,{pointerId:0,width:0,height:0,pressure:0,tangentialPressure:0,tiltX:0,tiltY:0,twist:0,pointerType:0,isPrimary:0}),Xa=we(dd),pd=B({},lr,{touches:0,targetTouches:0,changedTouches:0,altKey:0,metaKey:0,ctrlKey:0,shiftKey:0,getModifierState:Eo}),md=we(pd),hd=B({},pn,{propertyName:0,elapsedTime:0,pseudoElement:0}),gd=we(hd),vd=B({},yi,{deltaX:function(e){return"deltaX"in e?e.deltaX:"wheelDeltaX"in e?-e.wheelDeltaX:0},deltaY:function(e){return"deltaY"in e?e.deltaY:"wheelDeltaY"in e?-e.wheelDeltaY:"wheelDelta"in e?-e.wheelDelta:0},deltaZ:0,deltaMode:0}),yd=we(vd),wd=[9,13,27,32],_o=Xe&&"CompositionEvent"in window,In=null;Xe&&"documentMode"in document&&(In=document.documentMode);var xd=Xe&&"TextEvent"in window&&!In,ws=Xe&&(!_o||In&&8<In&&11>=In),Za=" ",Ja=!1;function xs(e,t){switch(e){case"keyup":return wd.indexOf(t.keyCode)!==-1;case"keydown":return t.keyCode!==229;case"keypress":case"mousedown":case"focusout":return!0;default:return!1}}function ks(e){return e=e.detail,typeof e=="object"&&"data"in e?e.data:null}var $t=!1;function kd(e,t){switch(e){case"compositionend":return ks(t);case"keypress":return t.which!==32?null:(Ja=!0,Za);case"textInput":return e=t.data,e===Za&&Ja?null:e;default:return null}}function Sd(e,t){if($t)return e==="compositionend"||!_o&&xs(e,t)?(e=ys(),jr=So=at=null,$t=!1,e):null;switch(e){case"paste":return null;case"keypress":if(!(t.ctrlKey||t.altKey||t.metaKey)||t.ctrlKey&&t.altKey){if(t.char&&1<t.char.length)return t.char;if(t.which)return String.fromCharCode(t.which)}return null;case"compositionend":return ws&&t.locale!=="ko"?null:t.data;default:return null}}var Cd={color:!0,date:!0,datetime:!0,"datetime-local":!0,email:!0,month:!0,number:!0,password:!0,range:!0,search:!0,tel:!0,text:!0,time:!0,url:!0,week:!0};function ba(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t==="input"?!!Cd[e.type]:t==="textarea"}function Ss(e,t,n,r){bu(r),t=ei(t,"onChange"),0<t.length&&(n=new Co("onChange","change",null,n,r),e.push({event:n,listeners:t}))}var An=null,Yn=null;function Ed(e){Ms(e,0)}function wi(e){var t=Wt(e);if(Wu(t))return e}function _d(e,t){if(e==="change")return t}var Cs=!1;Xe&&(Xe?(zr="oninput"in document,zr||(il=document.createElement("div"),il.setAttribute("oninput","return;"),zr=typeof il.oninput=="function"),_r=zr):_r=!1,Cs=_r&&(!document.documentMode||9<document.documentMode));var _r,zr,il;function eu(){An&&(An.detachEvent("onpropertychange",Es),Yn=An=null)}function Es(e){if(e.propertyName==="value"&&wi(Yn)){var t=[];Ss(t,Yn,e,vo(e)),rs(Ed,t)}}function zd(e,t,n){e==="focusin"?(eu(),An=t,Yn=n,An.attachEvent("onpropertychange",Es)):e==="focusout"&&eu()}function Nd(e){if(e==="selectionchange"||e==="keyup"||e==="keydown")return wi(Yn)}function Rd(e,t){if(e==="click")return wi(t)}function Td(e,t){if(e==="input"||e==="change")return wi(t)}function Ld(e,t){return e===t&&(e!==0||1/e===1/t)||e!==e&&t!==t}var De=typeof Object.is=="function"?Object.is:Ld;function Kn(e,t){if(De(e,t))return!0;if(typeof e!="object"||e===null||typeof t!="object"||t===null)return!1;var n=Object.keys(e),r=Object.keys(t);if(n.length!==r.length)return!1;for(r=0;r<n.length;r++){var i=n[r];if(!yl.call(t,i)||!De(e[i],t[i]))return!1}return!0}function tu(e){for(;e&&e.firstChild;)e=e.firstChild;return e}function nu(e,t){var n=tu(e);e=0;for(var r;n;){if(n.nodeType===3){if(r=e+n.textContent.length,e<=t&&r>=t)return{node:n,offset:t-e};e=r}e:{for(;n;){if(n.nextSibling){n=n.nextSibling;break e}n=n.parentNode}n=void 0}n=tu(n)}}function _s(e,t){return e&&t?e===t?!0:e&&e.nodeType===3?!1:t&&t.nodeType===3?_s(e,t.parentNode):"contains"in e?e.contains(t):e.compareDocumentPosition?!!(e.compareDocumentPosition(t)&16):!1:!1}function zs(){for(var e=window,t=Yr();t instanceof e.HTMLIFrameElement;){try{var n=typeof t.contentWindow.location.href=="string"}catch{n=!1}if(n)e=t.contentWindow;else break;t=Yr(e.document)}return t}function zo(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t&&(t==="input"&&(e.type==="text"||e.type==="search"||e.type==="tel"||e.type==="url"||e.type==="password")||t==="textarea"||e.contentEditable==="true")}function Od(e){var t=zs(),n=e.focusedElem,r=e.selectionRange;if(t!==n&&n&&n.ownerDocument&&_s(n.ownerDocument.documentElement,n)){if(r!==null&&zo(n)){if(t=r.start,e=r.end,e===void 0&&(e=t),"selectionStart"in n)n.selectionStart=t,n.selectionEnd=Math.min(e,n.value.length);else if(e=(t=n.ownerDocument||document)&&t.defaultView||window,e.getSelection){e=e.getSelection();var i=n.textContent.length,l=Math.min(r.start,i);r=r.end===void 0?l:Math.min(r.end,i),!e.extend&&l>r&&(i=r,r=l,l=i),i=nu(n,l);var o=nu(n,r);i&&o&&(e.rangeCount!==1||e.anchorNode!==i.node||e.anchorOffset!==i.offset||e.focusNode!==o.node||e.focusOffset!==o.offset)&&(t=t.createRange(),t.setStart(i.node,i.offset),e.removeAllRanges(),l>r?(e.addRange(t),e.extend(o.node,o.offset)):(t.setEnd(o.node,o.offset),e.addRange(t)))}}for(t=[],e=n;e=e.parentNode;)e.nodeType===1&&t.push({element:e,left:e.scrollLeft,top:e.scrollTop});for(typeof n.focus=="function"&&n.focus(),n=0;n<t.length;n++)e=t[n],e.element.scrollLeft=e.left,e.element.scrollTop=e.top}}var Pd=Xe&&"documentMode"in document&&11>=document.documentMode,qt=null,Fl=null,Dn=null,jl=!1;function ru(e,t,n){var r=n.window===n?n.document:n.nodeType===9?n:n.ownerDocument;jl||qt==null||qt!==Yr(r)||(r=qt,"selectionStart"in r&&zo(r)?r={start:r.selectionStart,end:r.selectionEnd}:(r=(r.ownerDocument&&r.ownerDocument.defaultView||window).getSelection(),r={anchorNode:r.anchorNode,anchorOffset:r.anchorOffset,focusNode:r.focusNode,focusOffset:r.focusOffset}),Dn&&Kn(Dn,r)||(Dn=r,r=ei(Fl,"onSelect"),0<r.length&&(t=new Co("onSelect","select",null,t,n),e.push({event:t,listeners:r}),t.target=qt)))}function Nr(e,t){var n={};return n[e.toLowerCase()]=t.toLowerCase(),n["Webkit"+e]="webkit"+t,n["Moz"+e]="moz"+t,n}var Ht={animationend:Nr("Animation","AnimationEnd"),animationiteration:Nr("Animation","AnimationIteration"),animationstart:Nr("Animation","AnimationStart"),transitionend:Nr("Transition","TransitionEnd")},ll={},Ns={};Xe&&(Ns=document.createElement("div").style,"AnimationEvent"in window||(delete Ht.animationend.animation,delete Ht.animationiteration.animation,delete Ht.animationstart.animation),"TransitionEvent"in window||delete Ht.transitionend.transition);function xi(e){if(ll[e])return ll[e];if(!Ht[e])return e;var t=Ht[e],n;for(n in t)if(t.hasOwnProperty(n)&&n in Ns)return ll[e]=t[n];return e}var Rs=xi("animationend"),Ts=xi("animationiteration"),Ls=xi("animationstart"),Os=xi("transitionend"),Ps=new Map,iu="abort auxClick cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll toggle touchMove waiting wheel".split(" ");function wt(e,t){Ps.set(e,t),Dt(t,[e])}for(Rr=0;Rr<iu.length;Rr++)Tr=iu[Rr],lu=Tr.toLowerCase(),ou=Tr[0].toUpperCase()+Tr.slice(1),wt(lu,"on"+ou);var Tr,lu,ou,Rr;wt(Rs,"onAnimationEnd");wt(Ts,"onAnimationIteration");wt(Ls,"onAnimationStart");wt("dblclick","onDoubleClick");wt("focusin","onFocus");wt("focusout","onBlur");wt(Os,"onTransitionEnd");on("onMouseEnter",["mouseout","mouseover"]);on("onMouseLeave",["mouseout","mouseover"]);on("onPointerEnter",["pointerout","pointerover"]);on("onPointerLeave",["pointerout","pointerover"]);Dt("onChange","change click focusin focusout input keydown keyup selectionchange".split(" "));Dt("onSelect","focusout contextmenu dragend focusin keydown keyup mousedown mouseup selectionchange".split(" "));Dt("onBeforeInput",["compositionend","keypress","textInput","paste"]);Dt("onCompositionEnd","compositionend focusout keydown keypress keyup mousedown".split(" "));Dt("onCompositionStart","compositionstart focusout keydown keypress keyup mousedown".split(" "));Dt("onCompositionUpdate","compositionupdate focusout keydown keypress keyup mousedown".split(" "));var On="abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting".split(" "),Md=new Set("cancel close invalid load scroll toggle".split(" ").concat(On));function au(e,t,n){var r=e.type||"unknown-event";e.currentTarget=n,Mf(r,t,void 0,e),e.currentTarget=null}function Ms(e,t){t=(t&4)!==0;for(var n=0;n<e.length;n++){var r=e[n],i=r.event;r=r.listeners;e:{var l=void 0;if(t)for(var o=r.length-1;0<=o;o--){var a=r[o],u=a.instance,d=a.currentTarget;if(a=a.listener,u!==l&&i.isPropagationStopped())break e;au(i,a,d),l=u}else for(o=0;o<r.length;o++){if(a=r[o],u=a.instance,d=a.currentTarget,a=a.listener,u!==l&&i.isPropagationStopped())break e;au(i,a,d),l=u}}}if(Gr)throw e=Ml,Gr=!1,Ml=null,e}function F(e,t){var n=t[$l];n===void 0&&(n=t[$l]=new Set);var r=e+"__bubble";n.has(r)||(Is(t,e,2,!1),n.add(r))}function ol(e,t,n){var r=0;t&&(r|=4),Is(n,e,r,t)}var Lr="_reactListening"+Math.random().toString(36).slice(2);function Gn(e){if(!e[Lr]){e[Lr]=!0,Vu.forEach(function(n){n!=="selectionchange"&&(Md.has(n)||ol(n,!1,e),ol(n,!0,e))});var t=e.nodeType===9?e:e.ownerDocument;t===null||t[Lr]||(t[Lr]=!0,ol("selectionchange",!1,t))}}function Is(e,t,n,r){switch(vs(t)){case 1:var i=Gf;break;case 4:i=Xf;break;default:i=ko}n=i.bind(null,t,n,e),i=void 0,!Pl||t!=="touchstart"&&t!=="touchmove"&&t!=="wheel"||(i=!0),r?i!==void 0?e.addEventListener(t,n,{capture:!0,passive:i}):e.addEventListener(t,n,!0):i!==void 0?e.addEventListener(t,n,{passive:i}):e.addEventListener(t,n,!1)}function al(e,t,n,r,i){var l=r;if(!(t&1)&&!(t&2)&&r!==null)e:for(;;){if(r===null)return;var o=r.tag;if(o===3||o===4){var a=r.stateNode.containerInfo;if(a===i||a.nodeType===8&&a.parentNode===i)break;if(o===4)for(o=r.return;o!==null;){var u=o.tag;if((u===3||u===4)&&(u=o.stateNode.containerInfo,u===i||u.nodeType===8&&u.parentNode===i))return;o=o.return}for(;a!==null;){if(o=zt(a),o===null)return;if(u=o.tag,u===5||u===6){r=l=o;continue e}a=a.parentNode}}r=r.return}rs(function(){var d=l,g=vo(n),m=[];e:{var h=Ps.get(e);if(h!==void 0){var w=Co,y=e;switch(e){case"keypress":if(Ur(n)===0)break e;case"keydown":case"keyup":w=fd;break;case"focusin":y="focus",w=rl;break;case"focusout":y="blur",w=rl;break;case"beforeblur":case"afterblur":w=rl;break;case"click":if(n.button===2)break e;case"auxclick":case"dblclick":case"mousedown":case"mousemove":case"mouseup":case"mouseout":case"mouseover":case"contextmenu":w=Ka;break;case"drag":case"dragend":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"dragstart":case"drop":w=bf;break;case"touchcancel":case"touchend":case"touchmove":case"touchstart":w=md;break;case Rs:case Ts:case Ls:w=nd;break;case Os:w=gd;break;case"scroll":w=Zf;break;case"wheel":w=yd;break;case"copy":case"cut":case"paste":w=id;break;case"gotpointercapture":case"lostpointercapture":case"pointercancel":case"pointerdown":case"pointermove":case"pointerout":case"pointerover":case"pointerup":w=Xa}var x=(t&4)!==0,T=!x&&e==="scroll",f=x?h!==null?h+"Capture":null:h;x=[];for(var s=d,c;s!==null;){c=s;var p=c.stateNode;if(c.tag===5&&p!==null&&(c=p,f!==null&&(p=$n(s,f),p!=null&&x.push(Xn(s,p,c)))),T)break;s=s.return}0<x.length&&(h=new w(h,y,null,n,g),m.push({event:h,listeners:x}))}}if(!(t&7)){e:{if(h=e==="mouseover"||e==="pointerover",w=e==="mouseout"||e==="pointerout",h&&n!==Ll&&(y=n.relatedTarget||n.fromElement)&&(zt(y)||y[Ze]))break e;if((w||h)&&(h=g.window===g?g:(h=g.ownerDocument)?h.defaultView||h.parentWindow:window,w?(y=n.relatedTarget||n.toElement,w=d,y=y?zt(y):null,y!==null&&(T=Ft(y),y!==T||y.tag!==5&&y.tag!==6)&&(y=null)):(w=null,y=d),w!==y)){if(x=Ka,p="onMouseLeave",f="onMouseEnter",s="mouse",(e==="pointerout"||e==="pointerover")&&(x=Xa,p="onPointerLeave",f="onPointerEnter",s="pointer"),T=w==null?h:Wt(w),c=y==null?h:Wt(y),h=new x(p,s+"leave",w,n,g),h.target=T,h.relatedTarget=c,p=null,zt(g)===d&&(x=new x(f,s+"enter",y,n,g),x.target=c,x.relatedTarget=T,p=x),T=p,w&&y)t:{for(x=w,f=y,s=0,c=x;c;c=Qt(c))s++;for(c=0,p=f;p;p=Qt(p))c++;for(;0<s-c;)x=Qt(x),s--;for(;0<c-s;)f=Qt(f),c--;for(;s--;){if(x===f||f!==null&&x===f.alternate)break t;x=Qt(x),f=Qt(f)}x=null}else x=null;w!==null&&uu(m,h,w,x,!1),y!==null&&T!==null&&uu(m,T,y,x,!0)}}e:{if(h=d?Wt(d):window,w=h.nodeName&&h.nodeName.toLowerCase(),w==="select"||w==="input"&&h.type==="file")var v=_d;else if(ba(h))if(Cs)v=Td;else{v=Nd;var S=zd}else(w=h.nodeName)&&w.toLowerCase()==="input"&&(h.type==="checkbox"||h.type==="radio")&&(v=Rd);if(v&&(v=v(e,d))){Ss(m,v,n,g);break e}S&&S(e,h,d),e==="focusout"&&(S=h._wrapperState)&&S.controlled&&h.type==="number"&&_l(h,"number",h.value)}switch(S=d?Wt(d):window,e){case"focusin":(ba(S)||S.contentEditable==="true")&&(qt=S,Fl=d,Dn=null);break;case"focusout":Dn=Fl=qt=null;break;case"mousedown":jl=!0;break;case"contextmenu":case"mouseup":case"dragend":jl=!1,ru(m,n,g);break;case"selectionchange":if(Pd)break;case"keydown":case"keyup":ru(m,n,g)}var C;if(_o)e:{switch(e){case"compositionstart":var E="onCompositionStart";break e;case"compositionend":E="onCompositionEnd";break e;case"compositionupdate":E="onCompositionUpdate";break e}E=void 0}else $t?xs(e,n)&&(E="onCompositionEnd"):e==="keydown"&&n.keyCode===229&&(E="onCompositionStart");E&&(ws&&n.locale!=="ko"&&($t||E!=="onCompositionStart"?E==="onCompositionEnd"&&$t&&(C=ys()):(at=g,So="value"in at?at.value:at.textContent,$t=!0)),S=ei(d,E),0<S.length&&(E=new Ga(E,e,null,n,g),m.push({event:E,listeners:S}),C?E.data=C:(C=ks(n),C!==null&&(E.data=C)))),(C=xd?kd(e,n):Sd(e,n))&&(d=ei(d,"onBeforeInput"),0<d.length&&(g=new Ga("onBeforeInput","beforeinput",null,n,g),m.push({event:g,listeners:d}),g.data=C))}Ms(m,t)})}function Xn(e,t,n){return{instance:e,listener:t,currentTarget:n}}function ei(e,t){for(var n=t+"Capture",r=[];e!==null;){var i=e,l=i.stateNode;i.tag===5&&l!==null&&(i=l,l=$n(e,n),l!=null&&r.unshift(Xn(e,l,i)),l=$n(e,t),l!=null&&r.push(Xn(e,l,i))),e=e.return}return r}function Qt(e){if(e===null)return null;do e=e.return;while(e&&e.tag!==5);return e||null}function uu(e,t,n,r,i){for(var l=t._reactName,o=[];n!==null&&n!==r;){var a=n,u=a.alternate,d=a.stateNode;if(u!==null&&u===r)break;a.tag===5&&d!==null&&(a=d,i?(u=$n(n,l),u!=null&&o.unshift(Xn(n,u,a))):i||(u=$n(n,l),u!=null&&o.push(Xn(n,u,a)))),n=n.return}o.length!==0&&e.push({event:t,listeners:o})}var Id=/\r\n?/g,Ad=/\u0000|\uFFFD/g;function su(e){return(typeof e=="string"?e:""+e).replace(Id,`
`).replace(Ad,"")}function Or(e,t,n){if(t=su(t),su(e)!==t&&n)throw Error(k(425))}function ti(){}var Ul=null,Ql=null;function Vl(e,t){return e==="textarea"||e==="noscript"||typeof t.children=="string"||typeof t.children=="number"||typeof t.dangerouslySetInnerHTML=="object"&&t.dangerouslySetInnerHTML!==null&&t.dangerouslySetInnerHTML.__html!=null}var Bl=typeof setTimeout=="function"?setTimeout:void 0,Dd=typeof clearTimeout=="function"?clearTimeout:void 0,cu=typeof Promise=="function"?Promise:void 0,Fd=typeof queueMicrotask=="function"?queueMicrotask:typeof cu<"u"?function(e){return cu.resolve(null).then(e).catch(jd)}:Bl;function jd(e){setTimeout(function(){throw e})}function ul(e,t){var n=t,r=0;do{var i=n.nextSibling;if(e.removeChild(n),i&&i.nodeType===8)if(n=i.data,n==="/$"){if(r===0){e.removeChild(i),Wn(t);return}r--}else n!=="$"&&n!=="$?"&&n!=="$!"||r++;n=i}while(n);Wn(t)}function dt(e){for(;e!=null;e=e.nextSibling){var t=e.nodeType;if(t===1||t===3)break;if(t===8){if(t=e.data,t==="$"||t==="$!"||t==="$?")break;if(t==="/$")return null}}return e}function fu(e){e=e.previousSibling;for(var t=0;e;){if(e.nodeType===8){var n=e.data;if(n==="$"||n==="$!"||n==="$?"){if(t===0)return e;t--}else n==="/$"&&t++}e=e.previousSibling}return null}var mn=Math.random().toString(36).slice(2),Qe="__reactFiber$"+mn,Zn="__reactProps$"+mn,Ze="__reactContainer$"+mn,$l="__reactEvents$"+mn,Ud="__reactListeners$"+mn,Qd="__reactHandles$"+mn;function zt(e){var t=e[Qe];if(t)return t;for(var n=e.parentNode;n;){if(t=n[Ze]||n[Qe]){if(n=t.alternate,t.child!==null||n!==null&&n.child!==null)for(e=fu(e);e!==null;){if(n=e[Qe])return n;e=fu(e)}return t}e=n,n=e.parentNode}return null}function or(e){return e=e[Qe]||e[Ze],!e||e.tag!==5&&e.tag!==6&&e.tag!==13&&e.tag!==3?null:e}function Wt(e){if(e.tag===5||e.tag===6)return e.stateNode;throw Error(k(33))}function ki(e){return e[Zn]||null}var ql=[],Yt=-1;function xt(e){return{current:e}}function j(e){0>Yt||(e.current=ql[Yt],ql[Yt]=null,Yt--)}function A(e,t){Yt++,ql[Yt]=e.current,e.current=t}var yt={},ie=xt(yt),de=xt(!1),Ot=yt;function an(e,t){var n=e.type.contextTypes;if(!n)return yt;var r=e.stateNode;if(r&&r.__reactInternalMemoizedUnmaskedChildContext===t)return r.__reactInternalMemoizedMaskedChildContext;var i={},l;for(l in n)i[l]=t[l];return r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=t,e.__reactInternalMemoizedMaskedChildContext=i),i}function pe(e){return e=e.childContextTypes,e!=null}function ni(){j(de),j(ie)}function du(e,t,n){if(ie.current!==yt)throw Error(k(168));A(ie,t),A(de,n)}function As(e,t,n){var r=e.stateNode;if(t=t.childContextTypes,typeof r.getChildContext!="function")return n;r=r.getChildContext();for(var i in r)if(!(i in t))throw Error(k(108,zf(e)||"Unknown",i));return B({},n,r)}function ri(e){return e=(e=e.stateNode)&&e.__reactInternalMemoizedMergedChildContext||yt,Ot=ie.current,A(ie,e),A(de,de.current),!0}function pu(e,t,n){var r=e.stateNode;if(!r)throw Error(k(169));n?(e=As(e,t,Ot),r.__reactInternalMemoizedMergedChildContext=e,j(de),j(ie),A(ie,e)):j(de),A(de,n)}var We=null,Si=!1,sl=!1;function Ds(e){We===null?We=[e]:We.push(e)}function Vd(e){Si=!0,Ds(e)}function kt(){if(!sl&&We!==null){sl=!0;var e=0,t=M;try{var n=We;for(M=1;e<n.length;e++){var r=n[e];do r=r(!0);while(r!==null)}We=null,Si=!1}catch(i){throw We!==null&&(We=We.slice(e+1)),as(yo,kt),i}finally{M=t,sl=!1}}return null}var Kt=[],Gt=0,ii=null,li=0,Ce=[],Ee=0,Pt=null,Ye=1,Ke="";function Et(e,t){Kt[Gt++]=li,Kt[Gt++]=ii,ii=e,li=t}function Fs(e,t,n){Ce[Ee++]=Ye,Ce[Ee++]=Ke,Ce[Ee++]=Pt,Pt=e;var r=Ye;e=Ke;var i=32-Ie(r)-1;r&=~(1<<i),n+=1;var l=32-Ie(t)+i;if(30<l){var o=i-i%5;l=(r&(1<<o)-1).toString(32),r>>=o,i-=o,Ye=1<<32-Ie(t)+i|n<<i|r,Ke=l+e}else Ye=1<<l|n<<i|r,Ke=e}function No(e){e.return!==null&&(Et(e,1),Fs(e,1,0))}function Ro(e){for(;e===ii;)ii=Kt[--Gt],Kt[Gt]=null,li=Kt[--Gt],Kt[Gt]=null;for(;e===Pt;)Pt=Ce[--Ee],Ce[Ee]=null,Ke=Ce[--Ee],Ce[Ee]=null,Ye=Ce[--Ee],Ce[Ee]=null}var ve=null,ge=null,U=!1,Me=null;function js(e,t){var n=_e(5,null,null,0);n.elementType="DELETED",n.stateNode=t,n.return=e,t=e.deletions,t===null?(e.deletions=[n],e.flags|=16):t.push(n)}function mu(e,t){switch(e.tag){case 5:var n=e.type;return t=t.nodeType!==1||n.toLowerCase()!==t.nodeName.toLowerCase()?null:t,t!==null?(e.stateNode=t,ve=e,ge=dt(t.firstChild),!0):!1;case 6:return t=e.pendingProps===""||t.nodeType!==3?null:t,t!==null?(e.stateNode=t,ve=e,ge=null,!0):!1;case 13:return t=t.nodeType!==8?null:t,t!==null?(n=Pt!==null?{id:Ye,overflow:Ke}:null,e.memoizedState={dehydrated:t,treeContext:n,retryLane:1073741824},n=_e(18,null,null,0),n.stateNode=t,n.return=e,e.child=n,ve=e,ge=null,!0):!1;default:return!1}}function Hl(e){return(e.mode&1)!==0&&(e.flags&128)===0}function Wl(e){if(U){var t=ge;if(t){var n=t;if(!mu(e,t)){if(Hl(e))throw Error(k(418));t=dt(n.nextSibling);var r=ve;t&&mu(e,t)?js(r,n):(e.flags=e.flags&-4097|2,U=!1,ve=e)}}else{if(Hl(e))throw Error(k(418));e.flags=e.flags&-4097|2,U=!1,ve=e}}}function hu(e){for(e=e.return;e!==null&&e.tag!==5&&e.tag!==3&&e.tag!==13;)e=e.return;ve=e}function Pr(e){if(e!==ve)return!1;if(!U)return hu(e),U=!0,!1;var t;if((t=e.tag!==3)&&!(t=e.tag!==5)&&(t=e.type,t=t!=="head"&&t!=="body"&&!Vl(e.type,e.memoizedProps)),t&&(t=ge)){if(Hl(e))throw Us(),Error(k(418));for(;t;)js(e,t),t=dt(t.nextSibling)}if(hu(e),e.tag===13){if(e=e.memoizedState,e=e!==null?e.dehydrated:null,!e)throw Error(k(317));e:{for(e=e.nextSibling,t=0;e;){if(e.nodeType===8){var n=e.data;if(n==="/$"){if(t===0){ge=dt(e.nextSibling);break e}t--}else n!=="$"&&n!=="$!"&&n!=="$?"||t++}e=e.nextSibling}ge=null}}else ge=ve?dt(e.stateNode.nextSibling):null;return!0}function Us(){for(var e=ge;e;)e=dt(e.nextSibling)}function un(){ge=ve=null,U=!1}function To(e){Me===null?Me=[e]:Me.push(e)}var Bd=et.ReactCurrentBatchConfig;function En(e,t,n){if(e=n.ref,e!==null&&typeof e!="function"&&typeof e!="object"){if(n._owner){if(n=n._owner,n){if(n.tag!==1)throw Error(k(309));var r=n.stateNode}if(!r)throw Error(k(147,e));var i=r,l=""+e;return t!==null&&t.ref!==null&&typeof t.ref=="function"&&t.ref._stringRef===l?t.ref:(t=function(o){var a=i.refs;o===null?delete a[l]:a[l]=o},t._stringRef=l,t)}if(typeof e!="string")throw Error(k(284));if(!n._owner)throw Error(k(290,e))}return e}function Mr(e,t){throw e=Object.prototype.toString.call(t),Error(k(31,e==="[object Object]"?"object with keys {"+Object.keys(t).join(", ")+"}":e))}function gu(e){var t=e._init;return t(e._payload)}function Qs(e){function t(f,s){if(e){var c=f.deletions;c===null?(f.deletions=[s],f.flags|=16):c.push(s)}}function n(f,s){if(!e)return null;for(;s!==null;)t(f,s),s=s.sibling;return null}function r(f,s){for(f=new Map;s!==null;)s.key!==null?f.set(s.key,s):f.set(s.index,s),s=s.sibling;return f}function i(f,s){return f=gt(f,s),f.index=0,f.sibling=null,f}function l(f,s,c){return f.index=c,e?(c=f.alternate,c!==null?(c=c.index,c<s?(f.flags|=2,s):c):(f.flags|=2,s)):(f.flags|=1048576,s)}function o(f){return e&&f.alternate===null&&(f.flags|=2),f}function a(f,s,c,p){return s===null||s.tag!==6?(s=gl(c,f.mode,p),s.return=f,s):(s=i(s,c),s.return=f,s)}function u(f,s,c,p){var v=c.type;return v===Bt?g(f,s,c.props.children,p,c.key):s!==null&&(s.elementType===v||typeof v=="object"&&v!==null&&v.$$typeof===rt&&gu(v)===s.type)?(p=i(s,c.props),p.ref=En(f,s,c),p.return=f,p):(p=Wr(c.type,c.key,c.props,null,f.mode,p),p.ref=En(f,s,c),p.return=f,p)}function d(f,s,c,p){return s===null||s.tag!==4||s.stateNode.containerInfo!==c.containerInfo||s.stateNode.implementation!==c.implementation?(s=vl(c,f.mode,p),s.return=f,s):(s=i(s,c.children||[]),s.return=f,s)}function g(f,s,c,p,v){return s===null||s.tag!==7?(s=Lt(c,f.mode,p,v),s.return=f,s):(s=i(s,c),s.return=f,s)}function m(f,s,c){if(typeof s=="string"&&s!==""||typeof s=="number")return s=gl(""+s,f.mode,c),s.return=f,s;if(typeof s=="object"&&s!==null){switch(s.$$typeof){case yr:return c=Wr(s.type,s.key,s.props,null,f.mode,c),c.ref=En(f,null,s),c.return=f,c;case Vt:return s=vl(s,f.mode,c),s.return=f,s;case rt:var p=s._init;return m(f,p(s._payload),c)}if(Tn(s)||xn(s))return s=Lt(s,f.mode,c,null),s.return=f,s;Mr(f,s)}return null}function h(f,s,c,p){var v=s!==null?s.key:null;if(typeof c=="string"&&c!==""||typeof c=="number")return v!==null?null:a(f,s,""+c,p);if(typeof c=="object"&&c!==null){switch(c.$$typeof){case yr:return c.key===v?u(f,s,c,p):null;case Vt:return c.key===v?d(f,s,c,p):null;case rt:return v=c._init,h(f,s,v(c._payload),p)}if(Tn(c)||xn(c))return v!==null?null:g(f,s,c,p,null);Mr(f,c)}return null}function w(f,s,c,p,v){if(typeof p=="string"&&p!==""||typeof p=="number")return f=f.get(c)||null,a(s,f,""+p,v);if(typeof p=="object"&&p!==null){switch(p.$$typeof){case yr:return f=f.get(p.key===null?c:p.key)||null,u(s,f,p,v);case Vt:return f=f.get(p.key===null?c:p.key)||null,d(s,f,p,v);case rt:var S=p._init;return w(f,s,c,S(p._payload),v)}if(Tn(p)||xn(p))return f=f.get(c)||null,g(s,f,p,v,null);Mr(s,p)}return null}function y(f,s,c,p){for(var v=null,S=null,C=s,E=s=0,N=null;C!==null&&E<c.length;E++){C.index>E?(N=C,C=null):N=C.sibling;var z=h(f,C,c[E],p);if(z===null){C===null&&(C=N);break}e&&C&&z.alternate===null&&t(f,C),s=l(z,s,E),S===null?v=z:S.sibling=z,S=z,C=N}if(E===c.length)return n(f,C),U&&Et(f,E),v;if(C===null){for(;E<c.length;E++)C=m(f,c[E],p),C!==null&&(s=l(C,s,E),S===null?v=C:S.sibling=C,S=C);return U&&Et(f,E),v}for(C=r(f,C);E<c.length;E++)N=w(C,f,E,c[E],p),N!==null&&(e&&N.alternate!==null&&C.delete(N.key===null?E:N.key),s=l(N,s,E),S===null?v=N:S.sibling=N,S=N);return e&&C.forEach(function(D){return t(f,D)}),U&&Et(f,E),v}function x(f,s,c,p){var v=xn(c);if(typeof v!="function")throw Error(k(150));if(c=v.call(c),c==null)throw Error(k(151));for(var S=v=null,C=s,E=s=0,N=null,z=c.next();C!==null&&!z.done;E++,z=c.next()){C.index>E?(N=C,C=null):N=C.sibling;var D=h(f,C,z.value,p);if(D===null){C===null&&(C=N);break}e&&C&&D.alternate===null&&t(f,C),s=l(D,s,E),S===null?v=D:S.sibling=D,S=D,C=N}if(z.done)return n(f,C),U&&Et(f,E),v;if(C===null){for(;!z.done;E++,z=c.next())z=m(f,z.value,p),z!==null&&(s=l(z,s,E),S===null?v=z:S.sibling=z,S=z);return U&&Et(f,E),v}for(C=r(f,C);!z.done;E++,z=c.next())z=w(C,f,E,z.value,p),z!==null&&(e&&z.alternate!==null&&C.delete(z.key===null?E:z.key),s=l(z,s,E),S===null?v=z:S.sibling=z,S=z);return e&&C.forEach(function($e){return t(f,$e)}),U&&Et(f,E),v}function T(f,s,c,p){if(typeof c=="object"&&c!==null&&c.type===Bt&&c.key===null&&(c=c.props.children),typeof c=="object"&&c!==null){switch(c.$$typeof){case yr:e:{for(var v=c.key,S=s;S!==null;){if(S.key===v){if(v=c.type,v===Bt){if(S.tag===7){n(f,S.sibling),s=i(S,c.props.children),s.return=f,f=s;break e}}else if(S.elementType===v||typeof v=="object"&&v!==null&&v.$$typeof===rt&&gu(v)===S.type){n(f,S.sibling),s=i(S,c.props),s.ref=En(f,S,c),s.return=f,f=s;break e}n(f,S);break}else t(f,S);S=S.sibling}c.type===Bt?(s=Lt(c.props.children,f.mode,p,c.key),s.return=f,f=s):(p=Wr(c.type,c.key,c.props,null,f.mode,p),p.ref=En(f,s,c),p.return=f,f=p)}return o(f);case Vt:e:{for(S=c.key;s!==null;){if(s.key===S)if(s.tag===4&&s.stateNode.containerInfo===c.containerInfo&&s.stateNode.implementation===c.implementation){n(f,s.sibling),s=i(s,c.children||[]),s.return=f,f=s;break e}else{n(f,s);break}else t(f,s);s=s.sibling}s=vl(c,f.mode,p),s.return=f,f=s}return o(f);case rt:return S=c._init,T(f,s,S(c._payload),p)}if(Tn(c))return y(f,s,c,p);if(xn(c))return x(f,s,c,p);Mr(f,c)}return typeof c=="string"&&c!==""||typeof c=="number"?(c=""+c,s!==null&&s.tag===6?(n(f,s.sibling),s=i(s,c),s.return=f,f=s):(n(f,s),s=gl(c,f.mode,p),s.return=f,f=s),o(f)):n(f,s)}return T}var sn=Qs(!0),Vs=Qs(!1),oi=xt(null),ai=null,Xt=null,Lo=null;function Oo(){Lo=Xt=ai=null}function Po(e){var t=oi.current;j(oi),e._currentValue=t}function Yl(e,t,n){for(;e!==null;){var r=e.alternate;if((e.childLanes&t)!==t?(e.childLanes|=t,r!==null&&(r.childLanes|=t)):r!==null&&(r.childLanes&t)!==t&&(r.childLanes|=t),e===n)break;e=e.return}}function rn(e,t){ai=e,Lo=Xt=null,e=e.dependencies,e!==null&&e.firstContext!==null&&(e.lanes&t&&(fe=!0),e.firstContext=null)}function Ne(e){var t=e._currentValue;if(Lo!==e)if(e={context:e,memoizedValue:t,next:null},Xt===null){if(ai===null)throw Error(k(308));Xt=e,ai.dependencies={lanes:0,firstContext:e}}else Xt=Xt.next=e;return t}var Nt=null;function Mo(e){Nt===null?Nt=[e]:Nt.push(e)}function Bs(e,t,n,r){var i=t.interleaved;return i===null?(n.next=n,Mo(t)):(n.next=i.next,i.next=n),t.interleaved=n,Je(e,r)}function Je(e,t){e.lanes|=t;var n=e.alternate;for(n!==null&&(n.lanes|=t),n=e,e=e.return;e!==null;)e.childLanes|=t,n=e.alternate,n!==null&&(n.childLanes|=t),n=e,e=e.return;return n.tag===3?n.stateNode:null}var it=!1;function Io(e){e.updateQueue={baseState:e.memoizedState,firstBaseUpdate:null,lastBaseUpdate:null,shared:{pending:null,interleaved:null,lanes:0},effects:null}}function $s(e,t){e=e.updateQueue,t.updateQueue===e&&(t.updateQueue={baseState:e.baseState,firstBaseUpdate:e.firstBaseUpdate,lastBaseUpdate:e.lastBaseUpdate,shared:e.shared,effects:e.effects})}function Ge(e,t){return{eventTime:e,lane:t,tag:0,payload:null,callback:null,next:null}}function pt(e,t,n){var r=e.updateQueue;if(r===null)return null;if(r=r.shared,P&2){var i=r.pending;return i===null?t.next=t:(t.next=i.next,i.next=t),r.pending=t,Je(e,n)}return i=r.interleaved,i===null?(t.next=t,Mo(r)):(t.next=i.next,i.next=t),r.interleaved=t,Je(e,n)}function Qr(e,t,n){if(t=t.updateQueue,t!==null&&(t=t.shared,(n&4194240)!==0)){var r=t.lanes;r&=e.pendingLanes,n|=r,t.lanes=n,wo(e,n)}}function vu(e,t){var n=e.updateQueue,r=e.alternate;if(r!==null&&(r=r.updateQueue,n===r)){var i=null,l=null;if(n=n.firstBaseUpdate,n!==null){do{var o={eventTime:n.eventTime,lane:n.lane,tag:n.tag,payload:n.payload,callback:n.callback,next:null};l===null?i=l=o:l=l.next=o,n=n.next}while(n!==null);l===null?i=l=t:l=l.next=t}else i=l=t;n={baseState:r.baseState,firstBaseUpdate:i,lastBaseUpdate:l,shared:r.shared,effects:r.effects},e.updateQueue=n;return}e=n.lastBaseUpdate,e===null?n.firstBaseUpdate=t:e.next=t,n.lastBaseUpdate=t}function ui(e,t,n,r){var i=e.updateQueue;it=!1;var l=i.firstBaseUpdate,o=i.lastBaseUpdate,a=i.shared.pending;if(a!==null){i.shared.pending=null;var u=a,d=u.next;u.next=null,o===null?l=d:o.next=d,o=u;var g=e.alternate;g!==null&&(g=g.updateQueue,a=g.lastBaseUpdate,a!==o&&(a===null?g.firstBaseUpdate=d:a.next=d,g.lastBaseUpdate=u))}if(l!==null){var m=i.baseState;o=0,g=d=u=null,a=l;do{var h=a.lane,w=a.eventTime;if((r&h)===h){g!==null&&(g=g.next={eventTime:w,lane:0,tag:a.tag,payload:a.payload,callback:a.callback,next:null});e:{var y=e,x=a;switch(h=t,w=n,x.tag){case 1:if(y=x.payload,typeof y=="function"){m=y.call(w,m,h);break e}m=y;break e;case 3:y.flags=y.flags&-65537|128;case 0:if(y=x.payload,h=typeof y=="function"?y.call(w,m,h):y,h==null)break e;m=B({},m,h);break e;case 2:it=!0}}a.callback!==null&&a.lane!==0&&(e.flags|=64,h=i.effects,h===null?i.effects=[a]:h.push(a))}else w={eventTime:w,lane:h,tag:a.tag,payload:a.payload,callback:a.callback,next:null},g===null?(d=g=w,u=m):g=g.next=w,o|=h;if(a=a.next,a===null){if(a=i.shared.pending,a===null)break;h=a,a=h.next,h.next=null,i.lastBaseUpdate=h,i.shared.pending=null}}while(!0);if(g===null&&(u=m),i.baseState=u,i.firstBaseUpdate=d,i.lastBaseUpdate=g,t=i.shared.interleaved,t!==null){i=t;do o|=i.lane,i=i.next;while(i!==t)}else l===null&&(i.shared.lanes=0);It|=o,e.lanes=o,e.memoizedState=m}}function yu(e,t,n){if(e=t.effects,t.effects=null,e!==null)for(t=0;t<e.length;t++){var r=e[t],i=r.callback;if(i!==null){if(r.callback=null,r=n,typeof i!="function")throw Error(k(191,i));i.call(r)}}}var ar={},Be=xt(ar),Jn=xt(ar),bn=xt(ar);function Rt(e){if(e===ar)throw Error(k(174));return e}function Ao(e,t){switch(A(bn,t),A(Jn,e),A(Be,ar),e=t.nodeType,e){case 9:case 11:t=(t=t.documentElement)?t.namespaceURI:Nl(null,"");break;default:e=e===8?t.parentNode:t,t=e.namespaceURI||null,e=e.tagName,t=Nl(t,e)}j(Be),A(Be,t)}function cn(){j(Be),j(Jn),j(bn)}function qs(e){Rt(bn.current);var t=Rt(Be.current),n=Nl(t,e.type);t!==n&&(A(Jn,e),A(Be,n))}function Do(e){Jn.current===e&&(j(Be),j(Jn))}var Q=xt(0);function si(e){for(var t=e;t!==null;){if(t.tag===13){var n=t.memoizedState;if(n!==null&&(n=n.dehydrated,n===null||n.data==="$?"||n.data==="$!"))return t}else if(t.tag===19&&t.memoizedProps.revealOrder!==void 0){if(t.flags&128)return t}else if(t.child!==null){t.child.return=t,t=t.child;continue}if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return null;t=t.return}t.sibling.return=t.return,t=t.sibling}return null}var cl=[];function Fo(){for(var e=0;e<cl.length;e++)cl[e]._workInProgressVersionPrimary=null;cl.length=0}var Vr=et.ReactCurrentDispatcher,fl=et.ReactCurrentBatchConfig,Mt=0,V=null,W=null,K=null,ci=!1,Fn=!1,er=0,$d=0;function te(){throw Error(k(321))}function jo(e,t){if(t===null)return!1;for(var n=0;n<t.length&&n<e.length;n++)if(!De(e[n],t[n]))return!1;return!0}function Uo(e,t,n,r,i,l){if(Mt=l,V=t,t.memoizedState=null,t.updateQueue=null,t.lanes=0,Vr.current=e===null||e.memoizedState===null?Yd:Kd,e=n(r,i),Fn){l=0;do{if(Fn=!1,er=0,25<=l)throw Error(k(301));l+=1,K=W=null,t.updateQueue=null,Vr.current=Gd,e=n(r,i)}while(Fn)}if(Vr.current=fi,t=W!==null&&W.next!==null,Mt=0,K=W=V=null,ci=!1,t)throw Error(k(300));return e}function Qo(){var e=er!==0;return er=0,e}function Ue(){var e={memoizedState:null,baseState:null,baseQueue:null,queue:null,next:null};return K===null?V.memoizedState=K=e:K=K.next=e,K}function Re(){if(W===null){var e=V.alternate;e=e!==null?e.memoizedState:null}else e=W.next;var t=K===null?V.memoizedState:K.next;if(t!==null)K=t,W=e;else{if(e===null)throw Error(k(310));W=e,e={memoizedState:W.memoizedState,baseState:W.baseState,baseQueue:W.baseQueue,queue:W.queue,next:null},K===null?V.memoizedState=K=e:K=K.next=e}return K}function tr(e,t){return typeof t=="function"?t(e):t}function dl(e){var t=Re(),n=t.queue;if(n===null)throw Error(k(311));n.lastRenderedReducer=e;var r=W,i=r.baseQueue,l=n.pending;if(l!==null){if(i!==null){var o=i.next;i.next=l.next,l.next=o}r.baseQueue=i=l,n.pending=null}if(i!==null){l=i.next,r=r.baseState;var a=o=null,u=null,d=l;do{var g=d.lane;if((Mt&g)===g)u!==null&&(u=u.next={lane:0,action:d.action,hasEagerState:d.hasEagerState,eagerState:d.eagerState,next:null}),r=d.hasEagerState?d.eagerState:e(r,d.action);else{var m={lane:g,action:d.action,hasEagerState:d.hasEagerState,eagerState:d.eagerState,next:null};u===null?(a=u=m,o=r):u=u.next=m,V.lanes|=g,It|=g}d=d.next}while(d!==null&&d!==l);u===null?o=r:u.next=a,De(r,t.memoizedState)||(fe=!0),t.memoizedState=r,t.baseState=o,t.baseQueue=u,n.lastRenderedState=r}if(e=n.interleaved,e!==null){i=e;do l=i.lane,V.lanes|=l,It|=l,i=i.next;while(i!==e)}else i===null&&(n.lanes=0);return[t.memoizedState,n.dispatch]}function pl(e){var t=Re(),n=t.queue;if(n===null)throw Error(k(311));n.lastRenderedReducer=e;var r=n.dispatch,i=n.pending,l=t.memoizedState;if(i!==null){n.pending=null;var o=i=i.next;do l=e(l,o.action),o=o.next;while(o!==i);De(l,t.memoizedState)||(fe=!0),t.memoizedState=l,t.baseQueue===null&&(t.baseState=l),n.lastRenderedState=l}return[l,r]}function Hs(){}function Ws(e,t){var n=V,r=Re(),i=t(),l=!De(r.memoizedState,i);if(l&&(r.memoizedState=i,fe=!0),r=r.queue,Vo(Gs.bind(null,n,r,e),[e]),r.getSnapshot!==t||l||K!==null&&K.memoizedState.tag&1){if(n.flags|=2048,nr(9,Ks.bind(null,n,r,i,t),void 0,null),G===null)throw Error(k(349));Mt&30||Ys(n,t,i)}return i}function Ys(e,t,n){e.flags|=16384,e={getSnapshot:t,value:n},t=V.updateQueue,t===null?(t={lastEffect:null,stores:null},V.updateQueue=t,t.stores=[e]):(n=t.stores,n===null?t.stores=[e]:n.push(e))}function Ks(e,t,n,r){t.value=n,t.getSnapshot=r,Xs(t)&&Zs(e)}function Gs(e,t,n){return n(function(){Xs(t)&&Zs(e)})}function Xs(e){var t=e.getSnapshot;e=e.value;try{var n=t();return!De(e,n)}catch{return!0}}function Zs(e){var t=Je(e,1);t!==null&&Ae(t,e,1,-1)}function wu(e){var t=Ue();return typeof e=="function"&&(e=e()),t.memoizedState=t.baseState=e,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:tr,lastRenderedState:e},t.queue=e,e=e.dispatch=Wd.bind(null,V,e),[t.memoizedState,e]}function nr(e,t,n,r){return e={tag:e,create:t,destroy:n,deps:r,next:null},t=V.updateQueue,t===null?(t={lastEffect:null,stores:null},V.updateQueue=t,t.lastEffect=e.next=e):(n=t.lastEffect,n===null?t.lastEffect=e.next=e:(r=n.next,n.next=e,e.next=r,t.lastEffect=e)),e}function Js(){return Re().memoizedState}function Br(e,t,n,r){var i=Ue();V.flags|=e,i.memoizedState=nr(1|t,n,void 0,r===void 0?null:r)}function Ci(e,t,n,r){var i=Re();r=r===void 0?null:r;var l=void 0;if(W!==null){var o=W.memoizedState;if(l=o.destroy,r!==null&&jo(r,o.deps)){i.memoizedState=nr(t,n,l,r);return}}V.flags|=e,i.memoizedState=nr(1|t,n,l,r)}function xu(e,t){return Br(8390656,8,e,t)}function Vo(e,t){return Ci(2048,8,e,t)}function bs(e,t){return Ci(4,2,e,t)}function ec(e,t){return Ci(4,4,e,t)}function tc(e,t){if(typeof t=="function")return e=e(),t(e),function(){t(null)};if(t!=null)return e=e(),t.current=e,function(){t.current=null}}function nc(e,t,n){return n=n!=null?n.concat([e]):null,Ci(4,4,tc.bind(null,t,e),n)}function Bo(){}function rc(e,t){var n=Re();t=t===void 0?null:t;var r=n.memoizedState;return r!==null&&t!==null&&jo(t,r[1])?r[0]:(n.memoizedState=[e,t],e)}function ic(e,t){var n=Re();t=t===void 0?null:t;var r=n.memoizedState;return r!==null&&t!==null&&jo(t,r[1])?r[0]:(e=e(),n.memoizedState=[e,t],e)}function lc(e,t,n){return Mt&21?(De(n,t)||(n=cs(),V.lanes|=n,It|=n,e.baseState=!0),t):(e.baseState&&(e.baseState=!1,fe=!0),e.memoizedState=n)}function qd(e,t){var n=M;M=n!==0&&4>n?n:4,e(!0);var r=fl.transition;fl.transition={};try{e(!1),t()}finally{M=n,fl.transition=r}}function oc(){return Re().memoizedState}function Hd(e,t,n){var r=ht(e);if(n={lane:r,action:n,hasEagerState:!1,eagerState:null,next:null},ac(e))uc(t,n);else if(n=Bs(e,t,n,r),n!==null){var i=ae();Ae(n,e,r,i),sc(n,t,r)}}function Wd(e,t,n){var r=ht(e),i={lane:r,action:n,hasEagerState:!1,eagerState:null,next:null};if(ac(e))uc(t,i);else{var l=e.alternate;if(e.lanes===0&&(l===null||l.lanes===0)&&(l=t.lastRenderedReducer,l!==null))try{var o=t.lastRenderedState,a=l(o,n);if(i.hasEagerState=!0,i.eagerState=a,De(a,o)){var u=t.interleaved;u===null?(i.next=i,Mo(t)):(i.next=u.next,u.next=i),t.interleaved=i;return}}catch{}finally{}n=Bs(e,t,i,r),n!==null&&(i=ae(),Ae(n,e,r,i),sc(n,t,r))}}function ac(e){var t=e.alternate;return e===V||t!==null&&t===V}function uc(e,t){Fn=ci=!0;var n=e.pending;n===null?t.next=t:(t.next=n.next,n.next=t),e.pending=t}function sc(e,t,n){if(n&4194240){var r=t.lanes;r&=e.pendingLanes,n|=r,t.lanes=n,wo(e,n)}}var fi={readContext:Ne,useCallback:te,useContext:te,useEffect:te,useImperativeHandle:te,useInsertionEffect:te,useLayoutEffect:te,useMemo:te,useReducer:te,useRef:te,useState:te,useDebugValue:te,useDeferredValue:te,useTransition:te,useMutableSource:te,useSyncExternalStore:te,useId:te,unstable_isNewReconciler:!1},Yd={readContext:Ne,useCallback:function(e,t){return Ue().memoizedState=[e,t===void 0?null:t],e},useContext:Ne,useEffect:xu,useImperativeHandle:function(e,t,n){return n=n!=null?n.concat([e]):null,Br(4194308,4,tc.bind(null,t,e),n)},useLayoutEffect:function(e,t){return Br(4194308,4,e,t)},useInsertionEffect:function(e,t){return Br(4,2,e,t)},useMemo:function(e,t){var n=Ue();return t=t===void 0?null:t,e=e(),n.memoizedState=[e,t],e},useReducer:function(e,t,n){var r=Ue();return t=n!==void 0?n(t):t,r.memoizedState=r.baseState=t,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:e,lastRenderedState:t},r.queue=e,e=e.dispatch=Hd.bind(null,V,e),[r.memoizedState,e]},useRef:function(e){var t=Ue();return e={current:e},t.memoizedState=e},useState:wu,useDebugValue:Bo,useDeferredValue:function(e){return Ue().memoizedState=e},useTransition:function(){var e=wu(!1),t=e[0];return e=qd.bind(null,e[1]),Ue().memoizedState=e,[t,e]},useMutableSource:function(){},useSyncExternalStore:function(e,t,n){var r=V,i=Ue();if(U){if(n===void 0)throw Error(k(407));n=n()}else{if(n=t(),G===null)throw Error(k(349));Mt&30||Ys(r,t,n)}i.memoizedState=n;var l={value:n,getSnapshot:t};return i.queue=l,xu(Gs.bind(null,r,l,e),[e]),r.flags|=2048,nr(9,Ks.bind(null,r,l,n,t),void 0,null),n},useId:function(){var e=Ue(),t=G.identifierPrefix;if(U){var n=Ke,r=Ye;n=(r&~(1<<32-Ie(r)-1)).toString(32)+n,t=":"+t+"R"+n,n=er++,0<n&&(t+="H"+n.toString(32)),t+=":"}else n=$d++,t=":"+t+"r"+n.toString(32)+":";return e.memoizedState=t},unstable_isNewReconciler:!1},Kd={readContext:Ne,useCallback:rc,useContext:Ne,useEffect:Vo,useImperativeHandle:nc,useInsertionEffect:bs,useLayoutEffect:ec,useMemo:ic,useReducer:dl,useRef:Js,useState:function(){return dl(tr)},useDebugValue:Bo,useDeferredValue:function(e){var t=Re();return lc(t,W.memoizedState,e)},useTransition:function(){var e=dl(tr)[0],t=Re().memoizedState;return[e,t]},useMutableSource:Hs,useSyncExternalStore:Ws,useId:oc,unstable_isNewReconciler:!1},Gd={readContext:Ne,useCallback:rc,useContext:Ne,useEffect:Vo,useImperativeHandle:nc,useInsertionEffect:bs,useLayoutEffect:ec,useMemo:ic,useReducer:pl,useRef:Js,useState:function(){return pl(tr)},useDebugValue:Bo,useDeferredValue:function(e){var t=Re();return W===null?t.memoizedState=e:lc(t,W.memoizedState,e)},useTransition:function(){var e=pl(tr)[0],t=Re().memoizedState;return[e,t]},useMutableSource:Hs,useSyncExternalStore:Ws,useId:oc,unstable_isNewReconciler:!1};function Oe(e,t){if(e&&e.defaultProps){t=B({},t),e=e.defaultProps;for(var n in e)t[n]===void 0&&(t[n]=e[n]);return t}return t}function Kl(e,t,n,r){t=e.memoizedState,n=n(r,t),n=n==null?t:B({},t,n),e.memoizedState=n,e.lanes===0&&(e.updateQueue.baseState=n)}var Ei={isMounted:function(e){return(e=e._reactInternals)?Ft(e)===e:!1},enqueueSetState:function(e,t,n){e=e._reactInternals;var r=ae(),i=ht(e),l=Ge(r,i);l.payload=t,n!=null&&(l.callback=n),t=pt(e,l,i),t!==null&&(Ae(t,e,i,r),Qr(t,e,i))},enqueueReplaceState:function(e,t,n){e=e._reactInternals;var r=ae(),i=ht(e),l=Ge(r,i);l.tag=1,l.payload=t,n!=null&&(l.callback=n),t=pt(e,l,i),t!==null&&(Ae(t,e,i,r),Qr(t,e,i))},enqueueForceUpdate:function(e,t){e=e._reactInternals;var n=ae(),r=ht(e),i=Ge(n,r);i.tag=2,t!=null&&(i.callback=t),t=pt(e,i,r),t!==null&&(Ae(t,e,r,n),Qr(t,e,r))}};function ku(e,t,n,r,i,l,o){return e=e.stateNode,typeof e.shouldComponentUpdate=="function"?e.shouldComponentUpdate(r,l,o):t.prototype&&t.prototype.isPureReactComponent?!Kn(n,r)||!Kn(i,l):!0}function cc(e,t,n){var r=!1,i=yt,l=t.contextType;return typeof l=="object"&&l!==null?l=Ne(l):(i=pe(t)?Ot:ie.current,r=t.contextTypes,l=(r=r!=null)?an(e,i):yt),t=new t(n,l),e.memoizedState=t.state!==null&&t.state!==void 0?t.state:null,t.updater=Ei,e.stateNode=t,t._reactInternals=e,r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=i,e.__reactInternalMemoizedMaskedChildContext=l),t}function Su(e,t,n,r){e=t.state,typeof t.componentWillReceiveProps=="function"&&t.componentWillReceiveProps(n,r),typeof t.UNSAFE_componentWillReceiveProps=="function"&&t.UNSAFE_componentWillReceiveProps(n,r),t.state!==e&&Ei.enqueueReplaceState(t,t.state,null)}function Gl(e,t,n,r){var i=e.stateNode;i.props=n,i.state=e.memoizedState,i.refs={},Io(e);var l=t.contextType;typeof l=="object"&&l!==null?i.context=Ne(l):(l=pe(t)?Ot:ie.current,i.context=an(e,l)),i.state=e.memoizedState,l=t.getDerivedStateFromProps,typeof l=="function"&&(Kl(e,t,l,n),i.state=e.memoizedState),typeof t.getDerivedStateFromProps=="function"||typeof i.getSnapshotBeforeUpdate=="function"||typeof i.UNSAFE_componentWillMount!="function"&&typeof i.componentWillMount!="function"||(t=i.state,typeof i.componentWillMount=="function"&&i.componentWillMount(),typeof i.UNSAFE_componentWillMount=="function"&&i.UNSAFE_componentWillMount(),t!==i.state&&Ei.enqueueReplaceState(i,i.state,null),ui(e,n,i,r),i.state=e.memoizedState),typeof i.componentDidMount=="function"&&(e.flags|=4194308)}function fn(e,t){try{var n="",r=t;do n+=_f(r),r=r.return;while(r);var i=n}catch(l){i=`
Error generating stack: `+l.message+`
`+l.stack}return{value:e,source:t,stack:i,digest:null}}function ml(e,t,n){return{value:e,source:null,stack:n??null,digest:t??null}}function Xl(e,t){try{console.error(t.value)}catch(n){setTimeout(function(){throw n})}}var Xd=typeof WeakMap=="function"?WeakMap:Map;function fc(e,t,n){n=Ge(-1,n),n.tag=3,n.payload={element:null};var r=t.value;return n.callback=function(){pi||(pi=!0,oo=r),Xl(e,t)},n}function dc(e,t,n){n=Ge(-1,n),n.tag=3;var r=e.type.getDerivedStateFromError;if(typeof r=="function"){var i=t.value;n.payload=function(){return r(i)},n.callback=function(){Xl(e,t)}}var l=e.stateNode;return l!==null&&typeof l.componentDidCatch=="function"&&(n.callback=function(){Xl(e,t),typeof r!="function"&&(mt===null?mt=new Set([this]):mt.add(this));var o=t.stack;this.componentDidCatch(t.value,{componentStack:o!==null?o:""})}),n}function Cu(e,t,n){var r=e.pingCache;if(r===null){r=e.pingCache=new Xd;var i=new Set;r.set(t,i)}else i=r.get(t),i===void 0&&(i=new Set,r.set(t,i));i.has(n)||(i.add(n),e=cp.bind(null,e,t,n),t.then(e,e))}function Eu(e){do{var t;if((t=e.tag===13)&&(t=e.memoizedState,t=t!==null?t.dehydrated!==null:!0),t)return e;e=e.return}while(e!==null);return null}function _u(e,t,n,r,i){return e.mode&1?(e.flags|=65536,e.lanes=i,e):(e===t?e.flags|=65536:(e.flags|=128,n.flags|=131072,n.flags&=-52805,n.tag===1&&(n.alternate===null?n.tag=17:(t=Ge(-1,1),t.tag=2,pt(n,t,1))),n.lanes|=1),e)}var Zd=et.ReactCurrentOwner,fe=!1;function oe(e,t,n,r){t.child=e===null?Vs(t,null,n,r):sn(t,e.child,n,r)}function zu(e,t,n,r,i){n=n.render;var l=t.ref;return rn(t,i),r=Uo(e,t,n,r,l,i),n=Qo(),e!==null&&!fe?(t.updateQueue=e.updateQueue,t.flags&=-2053,e.lanes&=~i,be(e,t,i)):(U&&n&&No(t),t.flags|=1,oe(e,t,r,i),t.child)}function Nu(e,t,n,r,i){if(e===null){var l=n.type;return typeof l=="function"&&!Xo(l)&&l.defaultProps===void 0&&n.compare===null&&n.defaultProps===void 0?(t.tag=15,t.type=l,pc(e,t,l,r,i)):(e=Wr(n.type,null,r,t,t.mode,i),e.ref=t.ref,e.return=t,t.child=e)}if(l=e.child,!(e.lanes&i)){var o=l.memoizedProps;if(n=n.compare,n=n!==null?n:Kn,n(o,r)&&e.ref===t.ref)return be(e,t,i)}return t.flags|=1,e=gt(l,r),e.ref=t.ref,e.return=t,t.child=e}function pc(e,t,n,r,i){if(e!==null){var l=e.memoizedProps;if(Kn(l,r)&&e.ref===t.ref)if(fe=!1,t.pendingProps=r=l,(e.lanes&i)!==0)e.flags&131072&&(fe=!0);else return t.lanes=e.lanes,be(e,t,i)}return Zl(e,t,n,r,i)}function mc(e,t,n){var r=t.pendingProps,i=r.children,l=e!==null?e.memoizedState:null;if(r.mode==="hidden")if(!(t.mode&1))t.memoizedState={baseLanes:0,cachePool:null,transitions:null},A(Jt,he),he|=n;else{if(!(n&1073741824))return e=l!==null?l.baseLanes|n:n,t.lanes=t.childLanes=1073741824,t.memoizedState={baseLanes:e,cachePool:null,transitions:null},t.updateQueue=null,A(Jt,he),he|=e,null;t.memoizedState={baseLanes:0,cachePool:null,transitions:null},r=l!==null?l.baseLanes:n,A(Jt,he),he|=r}else l!==null?(r=l.baseLanes|n,t.memoizedState=null):r=n,A(Jt,he),he|=r;return oe(e,t,i,n),t.child}function hc(e,t){var n=t.ref;(e===null&&n!==null||e!==null&&e.ref!==n)&&(t.flags|=512,t.flags|=2097152)}function Zl(e,t,n,r,i){var l=pe(n)?Ot:ie.current;return l=an(t,l),rn(t,i),n=Uo(e,t,n,r,l,i),r=Qo(),e!==null&&!fe?(t.updateQueue=e.updateQueue,t.flags&=-2053,e.lanes&=~i,be(e,t,i)):(U&&r&&No(t),t.flags|=1,oe(e,t,n,i),t.child)}function Ru(e,t,n,r,i){if(pe(n)){var l=!0;ri(t)}else l=!1;if(rn(t,i),t.stateNode===null)$r(e,t),cc(t,n,r),Gl(t,n,r,i),r=!0;else if(e===null){var o=t.stateNode,a=t.memoizedProps;o.props=a;var u=o.context,d=n.contextType;typeof d=="object"&&d!==null?d=Ne(d):(d=pe(n)?Ot:ie.current,d=an(t,d));var g=n.getDerivedStateFromProps,m=typeof g=="function"||typeof o.getSnapshotBeforeUpdate=="function";m||typeof o.UNSAFE_componentWillReceiveProps!="function"&&typeof o.componentWillReceiveProps!="function"||(a!==r||u!==d)&&Su(t,o,r,d),it=!1;var h=t.memoizedState;o.state=h,ui(t,r,o,i),u=t.memoizedState,a!==r||h!==u||de.current||it?(typeof g=="function"&&(Kl(t,n,g,r),u=t.memoizedState),(a=it||ku(t,n,a,r,h,u,d))?(m||typeof o.UNSAFE_componentWillMount!="function"&&typeof o.componentWillMount!="function"||(typeof o.componentWillMount=="function"&&o.componentWillMount(),typeof o.UNSAFE_componentWillMount=="function"&&o.UNSAFE_componentWillMount()),typeof o.componentDidMount=="function"&&(t.flags|=4194308)):(typeof o.componentDidMount=="function"&&(t.flags|=4194308),t.memoizedProps=r,t.memoizedState=u),o.props=r,o.state=u,o.context=d,r=a):(typeof o.componentDidMount=="function"&&(t.flags|=4194308),r=!1)}else{o=t.stateNode,$s(e,t),a=t.memoizedProps,d=t.type===t.elementType?a:Oe(t.type,a),o.props=d,m=t.pendingProps,h=o.context,u=n.contextType,typeof u=="object"&&u!==null?u=Ne(u):(u=pe(n)?Ot:ie.current,u=an(t,u));var w=n.getDerivedStateFromProps;(g=typeof w=="function"||typeof o.getSnapshotBeforeUpdate=="function")||typeof o.UNSAFE_componentWillReceiveProps!="function"&&typeof o.componentWillReceiveProps!="function"||(a!==m||h!==u)&&Su(t,o,r,u),it=!1,h=t.memoizedState,o.state=h,ui(t,r,o,i);var y=t.memoizedState;a!==m||h!==y||de.current||it?(typeof w=="function"&&(Kl(t,n,w,r),y=t.memoizedState),(d=it||ku(t,n,d,r,h,y,u)||!1)?(g||typeof o.UNSAFE_componentWillUpdate!="function"&&typeof o.componentWillUpdate!="function"||(typeof o.componentWillUpdate=="function"&&o.componentWillUpdate(r,y,u),typeof o.UNSAFE_componentWillUpdate=="function"&&o.UNSAFE_componentWillUpdate(r,y,u)),typeof o.componentDidUpdate=="function"&&(t.flags|=4),typeof o.getSnapshotBeforeUpdate=="function"&&(t.flags|=1024)):(typeof o.componentDidUpdate!="function"||a===e.memoizedProps&&h===e.memoizedState||(t.flags|=4),typeof o.getSnapshotBeforeUpdate!="function"||a===e.memoizedProps&&h===e.memoizedState||(t.flags|=1024),t.memoizedProps=r,t.memoizedState=y),o.props=r,o.state=y,o.context=u,r=d):(typeof o.componentDidUpdate!="function"||a===e.memoizedProps&&h===e.memoizedState||(t.flags|=4),typeof o.getSnapshotBeforeUpdate!="function"||a===e.memoizedProps&&h===e.memoizedState||(t.flags|=1024),r=!1)}return Jl(e,t,n,r,l,i)}function Jl(e,t,n,r,i,l){hc(e,t);var o=(t.flags&128)!==0;if(!r&&!o)return i&&pu(t,n,!1),be(e,t,l);r=t.stateNode,Zd.current=t;var a=o&&typeof n.getDerivedStateFromError!="function"?null:r.render();return t.flags|=1,e!==null&&o?(t.child=sn(t,e.child,null,l),t.child=sn(t,null,a,l)):oe(e,t,a,l),t.memoizedState=r.state,i&&pu(t,n,!0),t.child}function gc(e){var t=e.stateNode;t.pendingContext?du(e,t.pendingContext,t.pendingContext!==t.context):t.context&&du(e,t.context,!1),Ao(e,t.containerInfo)}function Tu(e,t,n,r,i){return un(),To(i),t.flags|=256,oe(e,t,n,r),t.child}var bl={dehydrated:null,treeContext:null,retryLane:0};function eo(e){return{baseLanes:e,cachePool:null,transitions:null}}function vc(e,t,n){var r=t.pendingProps,i=Q.current,l=!1,o=(t.flags&128)!==0,a;if((a=o)||(a=e!==null&&e.memoizedState===null?!1:(i&2)!==0),a?(l=!0,t.flags&=-129):(e===null||e.memoizedState!==null)&&(i|=1),A(Q,i&1),e===null)return Wl(t),e=t.memoizedState,e!==null&&(e=e.dehydrated,e!==null)?(t.mode&1?e.data==="$!"?t.lanes=8:t.lanes=1073741824:t.lanes=1,null):(o=r.children,e=r.fallback,l?(r=t.mode,l=t.child,o={mode:"hidden",children:o},!(r&1)&&l!==null?(l.childLanes=0,l.pendingProps=o):l=Ni(o,r,0,null),e=Lt(e,r,n,null),l.return=t,e.return=t,l.sibling=e,t.child=l,t.child.memoizedState=eo(n),t.memoizedState=bl,e):$o(t,o));if(i=e.memoizedState,i!==null&&(a=i.dehydrated,a!==null))return Jd(e,t,o,r,a,i,n);if(l){l=r.fallback,o=t.mode,i=e.child,a=i.sibling;var u={mode:"hidden",children:r.children};return!(o&1)&&t.child!==i?(r=t.child,r.childLanes=0,r.pendingProps=u,t.deletions=null):(r=gt(i,u),r.subtreeFlags=i.subtreeFlags&14680064),a!==null?l=gt(a,l):(l=Lt(l,o,n,null),l.flags|=2),l.return=t,r.return=t,r.sibling=l,t.child=r,r=l,l=t.child,o=e.child.memoizedState,o=o===null?eo(n):{baseLanes:o.baseLanes|n,cachePool:null,transitions:o.transitions},l.memoizedState=o,l.childLanes=e.childLanes&~n,t.memoizedState=bl,r}return l=e.child,e=l.sibling,r=gt(l,{mode:"visible",children:r.children}),!(t.mode&1)&&(r.lanes=n),r.return=t,r.sibling=null,e!==null&&(n=t.deletions,n===null?(t.deletions=[e],t.flags|=16):n.push(e)),t.child=r,t.memoizedState=null,r}function $o(e,t){return t=Ni({mode:"visible",children:t},e.mode,0,null),t.return=e,e.child=t}function Ir(e,t,n,r){return r!==null&&To(r),sn(t,e.child,null,n),e=$o(t,t.pendingProps.children),e.flags|=2,t.memoizedState=null,e}function Jd(e,t,n,r,i,l,o){if(n)return t.flags&256?(t.flags&=-257,r=ml(Error(k(422))),Ir(e,t,o,r)):t.memoizedState!==null?(t.child=e.child,t.flags|=128,null):(l=r.fallback,i=t.mode,r=Ni({mode:"visible",children:r.children},i,0,null),l=Lt(l,i,o,null),l.flags|=2,r.return=t,l.return=t,r.sibling=l,t.child=r,t.mode&1&&sn(t,e.child,null,o),t.child.memoizedState=eo(o),t.memoizedState=bl,l);if(!(t.mode&1))return Ir(e,t,o,null);if(i.data==="$!"){if(r=i.nextSibling&&i.nextSibling.dataset,r)var a=r.dgst;return r=a,l=Error(k(419)),r=ml(l,r,void 0),Ir(e,t,o,r)}if(a=(o&e.childLanes)!==0,fe||a){if(r=G,r!==null){switch(o&-o){case 4:i=2;break;case 16:i=8;break;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:i=32;break;case 536870912:i=268435456;break;default:i=0}i=i&(r.suspendedLanes|o)?0:i,i!==0&&i!==l.retryLane&&(l.retryLane=i,Je(e,i),Ae(r,e,i,-1))}return Go(),r=ml(Error(k(421))),Ir(e,t,o,r)}return i.data==="$?"?(t.flags|=128,t.child=e.child,t=fp.bind(null,e),i._reactRetry=t,null):(e=l.treeContext,ge=dt(i.nextSibling),ve=t,U=!0,Me=null,e!==null&&(Ce[Ee++]=Ye,Ce[Ee++]=Ke,Ce[Ee++]=Pt,Ye=e.id,Ke=e.overflow,Pt=t),t=$o(t,r.children),t.flags|=4096,t)}function Lu(e,t,n){e.lanes|=t;var r=e.alternate;r!==null&&(r.lanes|=t),Yl(e.return,t,n)}function hl(e,t,n,r,i){var l=e.memoizedState;l===null?e.memoizedState={isBackwards:t,rendering:null,renderingStartTime:0,last:r,tail:n,tailMode:i}:(l.isBackwards=t,l.rendering=null,l.renderingStartTime=0,l.last=r,l.tail=n,l.tailMode=i)}function yc(e,t,n){var r=t.pendingProps,i=r.revealOrder,l=r.tail;if(oe(e,t,r.children,n),r=Q.current,r&2)r=r&1|2,t.flags|=128;else{if(e!==null&&e.flags&128)e:for(e=t.child;e!==null;){if(e.tag===13)e.memoizedState!==null&&Lu(e,n,t);else if(e.tag===19)Lu(e,n,t);else if(e.child!==null){e.child.return=e,e=e.child;continue}if(e===t)break e;for(;e.sibling===null;){if(e.return===null||e.return===t)break e;e=e.return}e.sibling.return=e.return,e=e.sibling}r&=1}if(A(Q,r),!(t.mode&1))t.memoizedState=null;else switch(i){case"forwards":for(n=t.child,i=null;n!==null;)e=n.alternate,e!==null&&si(e)===null&&(i=n),n=n.sibling;n=i,n===null?(i=t.child,t.child=null):(i=n.sibling,n.sibling=null),hl(t,!1,i,n,l);break;case"backwards":for(n=null,i=t.child,t.child=null;i!==null;){if(e=i.alternate,e!==null&&si(e)===null){t.child=i;break}e=i.sibling,i.sibling=n,n=i,i=e}hl(t,!0,n,null,l);break;case"together":hl(t,!1,null,null,void 0);break;default:t.memoizedState=null}return t.child}function $r(e,t){!(t.mode&1)&&e!==null&&(e.alternate=null,t.alternate=null,t.flags|=2)}function be(e,t,n){if(e!==null&&(t.dependencies=e.dependencies),It|=t.lanes,!(n&t.childLanes))return null;if(e!==null&&t.child!==e.child)throw Error(k(153));if(t.child!==null){for(e=t.child,n=gt(e,e.pendingProps),t.child=n,n.return=t;e.sibling!==null;)e=e.sibling,n=n.sibling=gt(e,e.pendingProps),n.return=t;n.sibling=null}return t.child}function bd(e,t,n){switch(t.tag){case 3:gc(t),un();break;case 5:qs(t);break;case 1:pe(t.type)&&ri(t);break;case 4:Ao(t,t.stateNode.containerInfo);break;case 10:var r=t.type._context,i=t.memoizedProps.value;A(oi,r._currentValue),r._currentValue=i;break;case 13:if(r=t.memoizedState,r!==null)return r.dehydrated!==null?(A(Q,Q.current&1),t.flags|=128,null):n&t.child.childLanes?vc(e,t,n):(A(Q,Q.current&1),e=be(e,t,n),e!==null?e.sibling:null);A(Q,Q.current&1);break;case 19:if(r=(n&t.childLanes)!==0,e.flags&128){if(r)return yc(e,t,n);t.flags|=128}if(i=t.memoizedState,i!==null&&(i.rendering=null,i.tail=null,i.lastEffect=null),A(Q,Q.current),r)break;return null;case 22:case 23:return t.lanes=0,mc(e,t,n)}return be(e,t,n)}var wc,to,xc,kc;wc=function(e,t){for(var n=t.child;n!==null;){if(n.tag===5||n.tag===6)e.appendChild(n.stateNode);else if(n.tag!==4&&n.child!==null){n.child.return=n,n=n.child;continue}if(n===t)break;for(;n.sibling===null;){if(n.return===null||n.return===t)return;n=n.return}n.sibling.return=n.return,n=n.sibling}};to=function(){};xc=function(e,t,n,r){var i=e.memoizedProps;if(i!==r){e=t.stateNode,Rt(Be.current);var l=null;switch(n){case"input":i=Cl(e,i),r=Cl(e,r),l=[];break;case"select":i=B({},i,{value:void 0}),r=B({},r,{value:void 0}),l=[];break;case"textarea":i=zl(e,i),r=zl(e,r),l=[];break;default:typeof i.onClick!="function"&&typeof r.onClick=="function"&&(e.onclick=ti)}Rl(n,r);var o;n=null;for(d in i)if(!r.hasOwnProperty(d)&&i.hasOwnProperty(d)&&i[d]!=null)if(d==="style"){var a=i[d];for(o in a)a.hasOwnProperty(o)&&(n||(n={}),n[o]="")}else d!=="dangerouslySetInnerHTML"&&d!=="children"&&d!=="suppressContentEditableWarning"&&d!=="suppressHydrationWarning"&&d!=="autoFocus"&&(Vn.hasOwnProperty(d)?l||(l=[]):(l=l||[]).push(d,null));for(d in r){var u=r[d];if(a=i!=null?i[d]:void 0,r.hasOwnProperty(d)&&u!==a&&(u!=null||a!=null))if(d==="style")if(a){for(o in a)!a.hasOwnProperty(o)||u&&u.hasOwnProperty(o)||(n||(n={}),n[o]="");for(o in u)u.hasOwnProperty(o)&&a[o]!==u[o]&&(n||(n={}),n[o]=u[o])}else n||(l||(l=[]),l.push(d,n)),n=u;else d==="dangerouslySetInnerHTML"?(u=u?u.__html:void 0,a=a?a.__html:void 0,u!=null&&a!==u&&(l=l||[]).push(d,u)):d==="children"?typeof u!="string"&&typeof u!="number"||(l=l||[]).push(d,""+u):d!=="suppressContentEditableWarning"&&d!=="suppressHydrationWarning"&&(Vn.hasOwnProperty(d)?(u!=null&&d==="onScroll"&&F("scroll",e),l||a===u||(l=[])):(l=l||[]).push(d,u))}n&&(l=l||[]).push("style",n);var d=l;(t.updateQueue=d)&&(t.flags|=4)}};kc=function(e,t,n,r){n!==r&&(t.flags|=4)};function _n(e,t){if(!U)switch(e.tailMode){case"hidden":t=e.tail;for(var n=null;t!==null;)t.alternate!==null&&(n=t),t=t.sibling;n===null?e.tail=null:n.sibling=null;break;case"collapsed":n=e.tail;for(var r=null;n!==null;)n.alternate!==null&&(r=n),n=n.sibling;r===null?t||e.tail===null?e.tail=null:e.tail.sibling=null:r.sibling=null}}function ne(e){var t=e.alternate!==null&&e.alternate.child===e.child,n=0,r=0;if(t)for(var i=e.child;i!==null;)n|=i.lanes|i.childLanes,r|=i.subtreeFlags&14680064,r|=i.flags&14680064,i.return=e,i=i.sibling;else for(i=e.child;i!==null;)n|=i.lanes|i.childLanes,r|=i.subtreeFlags,r|=i.flags,i.return=e,i=i.sibling;return e.subtreeFlags|=r,e.childLanes=n,t}function ep(e,t,n){var r=t.pendingProps;switch(Ro(t),t.tag){case 2:case 16:case 15:case 0:case 11:case 7:case 8:case 12:case 9:case 14:return ne(t),null;case 1:return pe(t.type)&&ni(),ne(t),null;case 3:return r=t.stateNode,cn(),j(de),j(ie),Fo(),r.pendingContext&&(r.context=r.pendingContext,r.pendingContext=null),(e===null||e.child===null)&&(Pr(t)?t.flags|=4:e===null||e.memoizedState.isDehydrated&&!(t.flags&256)||(t.flags|=1024,Me!==null&&(so(Me),Me=null))),to(e,t),ne(t),null;case 5:Do(t);var i=Rt(bn.current);if(n=t.type,e!==null&&t.stateNode!=null)xc(e,t,n,r,i),e.ref!==t.ref&&(t.flags|=512,t.flags|=2097152);else{if(!r){if(t.stateNode===null)throw Error(k(166));return ne(t),null}if(e=Rt(Be.current),Pr(t)){r=t.stateNode,n=t.type;var l=t.memoizedProps;switch(r[Qe]=t,r[Zn]=l,e=(t.mode&1)!==0,n){case"dialog":F("cancel",r),F("close",r);break;case"iframe":case"object":case"embed":F("load",r);break;case"video":case"audio":for(i=0;i<On.length;i++)F(On[i],r);break;case"source":F("error",r);break;case"img":case"image":case"link":F("error",r),F("load",r);break;case"details":F("toggle",r);break;case"input":ja(r,l),F("invalid",r);break;case"select":r._wrapperState={wasMultiple:!!l.multiple},F("invalid",r);break;case"textarea":Qa(r,l),F("invalid",r)}Rl(n,l),i=null;for(var o in l)if(l.hasOwnProperty(o)){var a=l[o];o==="children"?typeof a=="string"?r.textContent!==a&&(l.suppressHydrationWarning!==!0&&Or(r.textContent,a,e),i=["children",a]):typeof a=="number"&&r.textContent!==""+a&&(l.suppressHydrationWarning!==!0&&Or(r.textContent,a,e),i=["children",""+a]):Vn.hasOwnProperty(o)&&a!=null&&o==="onScroll"&&F("scroll",r)}switch(n){case"input":wr(r),Ua(r,l,!0);break;case"textarea":wr(r),Va(r);break;case"select":case"option":break;default:typeof l.onClick=="function"&&(r.onclick=ti)}r=i,t.updateQueue=r,r!==null&&(t.flags|=4)}else{o=i.nodeType===9?i:i.ownerDocument,e==="http://www.w3.org/1999/xhtml"&&(e=Gu(n)),e==="http://www.w3.org/1999/xhtml"?n==="script"?(e=o.createElement("div"),e.innerHTML="<script><\/script>",e=e.removeChild(e.firstChild)):typeof r.is=="string"?e=o.createElement(n,{is:r.is}):(e=o.createElement(n),n==="select"&&(o=e,r.multiple?o.multiple=!0:r.size&&(o.size=r.size))):e=o.createElementNS(e,n),e[Qe]=t,e[Zn]=r,wc(e,t,!1,!1),t.stateNode=e;e:{switch(o=Tl(n,r),n){case"dialog":F("cancel",e),F("close",e),i=r;break;case"iframe":case"object":case"embed":F("load",e),i=r;break;case"video":case"audio":for(i=0;i<On.length;i++)F(On[i],e);i=r;break;case"source":F("error",e),i=r;break;case"img":case"image":case"link":F("error",e),F("load",e),i=r;break;case"details":F("toggle",e),i=r;break;case"input":ja(e,r),i=Cl(e,r),F("invalid",e);break;case"option":i=r;break;case"select":e._wrapperState={wasMultiple:!!r.multiple},i=B({},r,{value:void 0}),F("invalid",e);break;case"textarea":Qa(e,r),i=zl(e,r),F("invalid",e);break;default:i=r}Rl(n,i),a=i;for(l in a)if(a.hasOwnProperty(l)){var u=a[l];l==="style"?Ju(e,u):l==="dangerouslySetInnerHTML"?(u=u?u.__html:void 0,u!=null&&Xu(e,u)):l==="children"?typeof u=="string"?(n!=="textarea"||u!=="")&&Bn(e,u):typeof u=="number"&&Bn(e,""+u):l!=="suppressContentEditableWarning"&&l!=="suppressHydrationWarning"&&l!=="autoFocus"&&(Vn.hasOwnProperty(l)?u!=null&&l==="onScroll"&&F("scroll",e):u!=null&&po(e,l,u,o))}switch(n){case"input":wr(e),Ua(e,r,!1);break;case"textarea":wr(e),Va(e);break;case"option":r.value!=null&&e.setAttribute("value",""+vt(r.value));break;case"select":e.multiple=!!r.multiple,l=r.value,l!=null?bt(e,!!r.multiple,l,!1):r.defaultValue!=null&&bt(e,!!r.multiple,r.defaultValue,!0);break;default:typeof i.onClick=="function"&&(e.onclick=ti)}switch(n){case"button":case"input":case"select":case"textarea":r=!!r.autoFocus;break e;case"img":r=!0;break e;default:r=!1}}r&&(t.flags|=4)}t.ref!==null&&(t.flags|=512,t.flags|=2097152)}return ne(t),null;case 6:if(e&&t.stateNode!=null)kc(e,t,e.memoizedProps,r);else{if(typeof r!="string"&&t.stateNode===null)throw Error(k(166));if(n=Rt(bn.current),Rt(Be.current),Pr(t)){if(r=t.stateNode,n=t.memoizedProps,r[Qe]=t,(l=r.nodeValue!==n)&&(e=ve,e!==null))switch(e.tag){case 3:Or(r.nodeValue,n,(e.mode&1)!==0);break;case 5:e.memoizedProps.suppressHydrationWarning!==!0&&Or(r.nodeValue,n,(e.mode&1)!==0)}l&&(t.flags|=4)}else r=(n.nodeType===9?n:n.ownerDocument).createTextNode(r),r[Qe]=t,t.stateNode=r}return ne(t),null;case 13:if(j(Q),r=t.memoizedState,e===null||e.memoizedState!==null&&e.memoizedState.dehydrated!==null){if(U&&ge!==null&&t.mode&1&&!(t.flags&128))Us(),un(),t.flags|=98560,l=!1;else if(l=Pr(t),r!==null&&r.dehydrated!==null){if(e===null){if(!l)throw Error(k(318));if(l=t.memoizedState,l=l!==null?l.dehydrated:null,!l)throw Error(k(317));l[Qe]=t}else un(),!(t.flags&128)&&(t.memoizedState=null),t.flags|=4;ne(t),l=!1}else Me!==null&&(so(Me),Me=null),l=!0;if(!l)return t.flags&65536?t:null}return t.flags&128?(t.lanes=n,t):(r=r!==null,r!==(e!==null&&e.memoizedState!==null)&&r&&(t.child.flags|=8192,t.mode&1&&(e===null||Q.current&1?Y===0&&(Y=3):Go())),t.updateQueue!==null&&(t.flags|=4),ne(t),null);case 4:return cn(),to(e,t),e===null&&Gn(t.stateNode.containerInfo),ne(t),null;case 10:return Po(t.type._context),ne(t),null;case 17:return pe(t.type)&&ni(),ne(t),null;case 19:if(j(Q),l=t.memoizedState,l===null)return ne(t),null;if(r=(t.flags&128)!==0,o=l.rendering,o===null)if(r)_n(l,!1);else{if(Y!==0||e!==null&&e.flags&128)for(e=t.child;e!==null;){if(o=si(e),o!==null){for(t.flags|=128,_n(l,!1),r=o.updateQueue,r!==null&&(t.updateQueue=r,t.flags|=4),t.subtreeFlags=0,r=n,n=t.child;n!==null;)l=n,e=r,l.flags&=14680066,o=l.alternate,o===null?(l.childLanes=0,l.lanes=e,l.child=null,l.subtreeFlags=0,l.memoizedProps=null,l.memoizedState=null,l.updateQueue=null,l.dependencies=null,l.stateNode=null):(l.childLanes=o.childLanes,l.lanes=o.lanes,l.child=o.child,l.subtreeFlags=0,l.deletions=null,l.memoizedProps=o.memoizedProps,l.memoizedState=o.memoizedState,l.updateQueue=o.updateQueue,l.type=o.type,e=o.dependencies,l.dependencies=e===null?null:{lanes:e.lanes,firstContext:e.firstContext}),n=n.sibling;return A(Q,Q.current&1|2),t.child}e=e.sibling}l.tail!==null&&q()>dn&&(t.flags|=128,r=!0,_n(l,!1),t.lanes=4194304)}else{if(!r)if(e=si(o),e!==null){if(t.flags|=128,r=!0,n=e.updateQueue,n!==null&&(t.updateQueue=n,t.flags|=4),_n(l,!0),l.tail===null&&l.tailMode==="hidden"&&!o.alternate&&!U)return ne(t),null}else 2*q()-l.renderingStartTime>dn&&n!==1073741824&&(t.flags|=128,r=!0,_n(l,!1),t.lanes=4194304);l.isBackwards?(o.sibling=t.child,t.child=o):(n=l.last,n!==null?n.sibling=o:t.child=o,l.last=o)}return l.tail!==null?(t=l.tail,l.rendering=t,l.tail=t.sibling,l.renderingStartTime=q(),t.sibling=null,n=Q.current,A(Q,r?n&1|2:n&1),t):(ne(t),null);case 22:case 23:return Ko(),r=t.memoizedState!==null,e!==null&&e.memoizedState!==null!==r&&(t.flags|=8192),r&&t.mode&1?he&1073741824&&(ne(t),t.subtreeFlags&6&&(t.flags|=8192)):ne(t),null;case 24:return null;case 25:return null}throw Error(k(156,t.tag))}function tp(e,t){switch(Ro(t),t.tag){case 1:return pe(t.type)&&ni(),e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 3:return cn(),j(de),j(ie),Fo(),e=t.flags,e&65536&&!(e&128)?(t.flags=e&-65537|128,t):null;case 5:return Do(t),null;case 13:if(j(Q),e=t.memoizedState,e!==null&&e.dehydrated!==null){if(t.alternate===null)throw Error(k(340));un()}return e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 19:return j(Q),null;case 4:return cn(),null;case 10:return Po(t.type._context),null;case 22:case 23:return Ko(),null;case 24:return null;default:return null}}var Ar=!1,re=!1,np=typeof WeakSet=="function"?WeakSet:Set,_=null;function Zt(e,t){var n=e.ref;if(n!==null)if(typeof n=="function")try{n(null)}catch(r){$(e,t,r)}else n.current=null}function no(e,t,n){try{n()}catch(r){$(e,t,r)}}var Ou=!1;function rp(e,t){if(Ul=Jr,e=zs(),zo(e)){if("selectionStart"in e)var n={start:e.selectionStart,end:e.selectionEnd};else e:{n=(n=e.ownerDocument)&&n.defaultView||window;var r=n.getSelection&&n.getSelection();if(r&&r.rangeCount!==0){n=r.anchorNode;var i=r.anchorOffset,l=r.focusNode;r=r.focusOffset;try{n.nodeType,l.nodeType}catch{n=null;break e}var o=0,a=-1,u=-1,d=0,g=0,m=e,h=null;t:for(;;){for(var w;m!==n||i!==0&&m.nodeType!==3||(a=o+i),m!==l||r!==0&&m.nodeType!==3||(u=o+r),m.nodeType===3&&(o+=m.nodeValue.length),(w=m.firstChild)!==null;)h=m,m=w;for(;;){if(m===e)break t;if(h===n&&++d===i&&(a=o),h===l&&++g===r&&(u=o),(w=m.nextSibling)!==null)break;m=h,h=m.parentNode}m=w}n=a===-1||u===-1?null:{start:a,end:u}}else n=null}n=n||{start:0,end:0}}else n=null;for(Ql={focusedElem:e,selectionRange:n},Jr=!1,_=t;_!==null;)if(t=_,e=t.child,(t.subtreeFlags&1028)!==0&&e!==null)e.return=t,_=e;else for(;_!==null;){t=_;try{var y=t.alternate;if(t.flags&1024)switch(t.tag){case 0:case 11:case 15:break;case 1:if(y!==null){var x=y.memoizedProps,T=y.memoizedState,f=t.stateNode,s=f.getSnapshotBeforeUpdate(t.elementType===t.type?x:Oe(t.type,x),T);f.__reactInternalSnapshotBeforeUpdate=s}break;case 3:var c=t.stateNode.containerInfo;c.nodeType===1?c.textContent="":c.nodeType===9&&c.documentElement&&c.removeChild(c.documentElement);break;case 5:case 6:case 4:case 17:break;default:throw Error(k(163))}}catch(p){$(t,t.return,p)}if(e=t.sibling,e!==null){e.return=t.return,_=e;break}_=t.return}return y=Ou,Ou=!1,y}function jn(e,t,n){var r=t.updateQueue;if(r=r!==null?r.lastEffect:null,r!==null){var i=r=r.next;do{if((i.tag&e)===e){var l=i.destroy;i.destroy=void 0,l!==void 0&&no(t,n,l)}i=i.next}while(i!==r)}}function _i(e,t){if(t=t.updateQueue,t=t!==null?t.lastEffect:null,t!==null){var n=t=t.next;do{if((n.tag&e)===e){var r=n.create;n.destroy=r()}n=n.next}while(n!==t)}}function ro(e){var t=e.ref;if(t!==null){var n=e.stateNode;switch(e.tag){case 5:e=n;break;default:e=n}typeof t=="function"?t(e):t.current=e}}function Sc(e){var t=e.alternate;t!==null&&(e.alternate=null,Sc(t)),e.child=null,e.deletions=null,e.sibling=null,e.tag===5&&(t=e.stateNode,t!==null&&(delete t[Qe],delete t[Zn],delete t[$l],delete t[Ud],delete t[Qd])),e.stateNode=null,e.return=null,e.dependencies=null,e.memoizedProps=null,e.memoizedState=null,e.pendingProps=null,e.stateNode=null,e.updateQueue=null}function Cc(e){return e.tag===5||e.tag===3||e.tag===4}function Pu(e){e:for(;;){for(;e.sibling===null;){if(e.return===null||Cc(e.return))return null;e=e.return}for(e.sibling.return=e.return,e=e.sibling;e.tag!==5&&e.tag!==6&&e.tag!==18;){if(e.flags&2||e.child===null||e.tag===4)continue e;e.child.return=e,e=e.child}if(!(e.flags&2))return e.stateNode}}function io(e,t,n){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?n.nodeType===8?n.parentNode.insertBefore(e,t):n.insertBefore(e,t):(n.nodeType===8?(t=n.parentNode,t.insertBefore(e,n)):(t=n,t.appendChild(e)),n=n._reactRootContainer,n!=null||t.onclick!==null||(t.onclick=ti));else if(r!==4&&(e=e.child,e!==null))for(io(e,t,n),e=e.sibling;e!==null;)io(e,t,n),e=e.sibling}function lo(e,t,n){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?n.insertBefore(e,t):n.appendChild(e);else if(r!==4&&(e=e.child,e!==null))for(lo(e,t,n),e=e.sibling;e!==null;)lo(e,t,n),e=e.sibling}var Z=null,Pe=!1;function nt(e,t,n){for(n=n.child;n!==null;)Ec(e,t,n),n=n.sibling}function Ec(e,t,n){if(Ve&&typeof Ve.onCommitFiberUnmount=="function")try{Ve.onCommitFiberUnmount(vi,n)}catch{}switch(n.tag){case 5:re||Zt(n,t);case 6:var r=Z,i=Pe;Z=null,nt(e,t,n),Z=r,Pe=i,Z!==null&&(Pe?(e=Z,n=n.stateNode,e.nodeType===8?e.parentNode.removeChild(n):e.removeChild(n)):Z.removeChild(n.stateNode));break;case 18:Z!==null&&(Pe?(e=Z,n=n.stateNode,e.nodeType===8?ul(e.parentNode,n):e.nodeType===1&&ul(e,n),Wn(e)):ul(Z,n.stateNode));break;case 4:r=Z,i=Pe,Z=n.stateNode.containerInfo,Pe=!0,nt(e,t,n),Z=r,Pe=i;break;case 0:case 11:case 14:case 15:if(!re&&(r=n.updateQueue,r!==null&&(r=r.lastEffect,r!==null))){i=r=r.next;do{var l=i,o=l.destroy;l=l.tag,o!==void 0&&(l&2||l&4)&&no(n,t,o),i=i.next}while(i!==r)}nt(e,t,n);break;case 1:if(!re&&(Zt(n,t),r=n.stateNode,typeof r.componentWillUnmount=="function"))try{r.props=n.memoizedProps,r.state=n.memoizedState,r.componentWillUnmount()}catch(a){$(n,t,a)}nt(e,t,n);break;case 21:nt(e,t,n);break;case 22:n.mode&1?(re=(r=re)||n.memoizedState!==null,nt(e,t,n),re=r):nt(e,t,n);break;default:nt(e,t,n)}}function Mu(e){var t=e.updateQueue;if(t!==null){e.updateQueue=null;var n=e.stateNode;n===null&&(n=e.stateNode=new np),t.forEach(function(r){var i=dp.bind(null,e,r);n.has(r)||(n.add(r),r.then(i,i))})}}function Le(e,t){var n=t.deletions;if(n!==null)for(var r=0;r<n.length;r++){var i=n[r];try{var l=e,o=t,a=o;e:for(;a!==null;){switch(a.tag){case 5:Z=a.stateNode,Pe=!1;break e;case 3:Z=a.stateNode.containerInfo,Pe=!0;break e;case 4:Z=a.stateNode.containerInfo,Pe=!0;break e}a=a.return}if(Z===null)throw Error(k(160));Ec(l,o,i),Z=null,Pe=!1;var u=i.alternate;u!==null&&(u.return=null),i.return=null}catch(d){$(i,t,d)}}if(t.subtreeFlags&12854)for(t=t.child;t!==null;)_c(t,e),t=t.sibling}function _c(e,t){var n=e.alternate,r=e.flags;switch(e.tag){case 0:case 11:case 14:case 15:if(Le(t,e),je(e),r&4){try{jn(3,e,e.return),_i(3,e)}catch(x){$(e,e.return,x)}try{jn(5,e,e.return)}catch(x){$(e,e.return,x)}}break;case 1:Le(t,e),je(e),r&512&&n!==null&&Zt(n,n.return);break;case 5:if(Le(t,e),je(e),r&512&&n!==null&&Zt(n,n.return),e.flags&32){var i=e.stateNode;try{Bn(i,"")}catch(x){$(e,e.return,x)}}if(r&4&&(i=e.stateNode,i!=null)){var l=e.memoizedProps,o=n!==null?n.memoizedProps:l,a=e.type,u=e.updateQueue;if(e.updateQueue=null,u!==null)try{a==="input"&&l.type==="radio"&&l.name!=null&&Yu(i,l),Tl(a,o);var d=Tl(a,l);for(o=0;o<u.length;o+=2){var g=u[o],m=u[o+1];g==="style"?Ju(i,m):g==="dangerouslySetInnerHTML"?Xu(i,m):g==="children"?Bn(i,m):po(i,g,m,d)}switch(a){case"input":El(i,l);break;case"textarea":Ku(i,l);break;case"select":var h=i._wrapperState.wasMultiple;i._wrapperState.wasMultiple=!!l.multiple;var w=l.value;w!=null?bt(i,!!l.multiple,w,!1):h!==!!l.multiple&&(l.defaultValue!=null?bt(i,!!l.multiple,l.defaultValue,!0):bt(i,!!l.multiple,l.multiple?[]:"",!1))}i[Zn]=l}catch(x){$(e,e.return,x)}}break;case 6:if(Le(t,e),je(e),r&4){if(e.stateNode===null)throw Error(k(162));i=e.stateNode,l=e.memoizedProps;try{i.nodeValue=l}catch(x){$(e,e.return,x)}}break;case 3:if(Le(t,e),je(e),r&4&&n!==null&&n.memoizedState.isDehydrated)try{Wn(t.containerInfo)}catch(x){$(e,e.return,x)}break;case 4:Le(t,e),je(e);break;case 13:Le(t,e),je(e),i=e.child,i.flags&8192&&(l=i.memoizedState!==null,i.stateNode.isHidden=l,!l||i.alternate!==null&&i.alternate.memoizedState!==null||(Wo=q())),r&4&&Mu(e);break;case 22:if(g=n!==null&&n.memoizedState!==null,e.mode&1?(re=(d=re)||g,Le(t,e),re=d):Le(t,e),je(e),r&8192){if(d=e.memoizedState!==null,(e.stateNode.isHidden=d)&&!g&&e.mode&1)for(_=e,g=e.child;g!==null;){for(m=_=g;_!==null;){switch(h=_,w=h.child,h.tag){case 0:case 11:case 14:case 15:jn(4,h,h.return);break;case 1:Zt(h,h.return);var y=h.stateNode;if(typeof y.componentWillUnmount=="function"){r=h,n=h.return;try{t=r,y.props=t.memoizedProps,y.state=t.memoizedState,y.componentWillUnmount()}catch(x){$(r,n,x)}}break;case 5:Zt(h,h.return);break;case 22:if(h.memoizedState!==null){Au(m);continue}}w!==null?(w.return=h,_=w):Au(m)}g=g.sibling}e:for(g=null,m=e;;){if(m.tag===5){if(g===null){g=m;try{i=m.stateNode,d?(l=i.style,typeof l.setProperty=="function"?l.setProperty("display","none","important"):l.display="none"):(a=m.stateNode,u=m.memoizedProps.style,o=u!=null&&u.hasOwnProperty("display")?u.display:null,a.style.display=Zu("display",o))}catch(x){$(e,e.return,x)}}}else if(m.tag===6){if(g===null)try{m.stateNode.nodeValue=d?"":m.memoizedProps}catch(x){$(e,e.return,x)}}else if((m.tag!==22&&m.tag!==23||m.memoizedState===null||m===e)&&m.child!==null){m.child.return=m,m=m.child;continue}if(m===e)break e;for(;m.sibling===null;){if(m.return===null||m.return===e)break e;g===m&&(g=null),m=m.return}g===m&&(g=null),m.sibling.return=m.return,m=m.sibling}}break;case 19:Le(t,e),je(e),r&4&&Mu(e);break;case 21:break;default:Le(t,e),je(e)}}function je(e){var t=e.flags;if(t&2){try{e:{for(var n=e.return;n!==null;){if(Cc(n)){var r=n;break e}n=n.return}throw Error(k(160))}switch(r.tag){case 5:var i=r.stateNode;r.flags&32&&(Bn(i,""),r.flags&=-33);var l=Pu(e);lo(e,l,i);break;case 3:case 4:var o=r.stateNode.containerInfo,a=Pu(e);io(e,a,o);break;default:throw Error(k(161))}}catch(u){$(e,e.return,u)}e.flags&=-3}t&4096&&(e.flags&=-4097)}function ip(e,t,n){_=e,zc(e,t,n)}function zc(e,t,n){for(var r=(e.mode&1)!==0;_!==null;){var i=_,l=i.child;if(i.tag===22&&r){var o=i.memoizedState!==null||Ar;if(!o){var a=i.alternate,u=a!==null&&a.memoizedState!==null||re;a=Ar;var d=re;if(Ar=o,(re=u)&&!d)for(_=i;_!==null;)o=_,u=o.child,o.tag===22&&o.memoizedState!==null?Du(i):u!==null?(u.return=o,_=u):Du(i);for(;l!==null;)_=l,zc(l,t,n),l=l.sibling;_=i,Ar=a,re=d}Iu(e,t,n)}else i.subtreeFlags&8772&&l!==null?(l.return=i,_=l):Iu(e,t,n)}}function Iu(e){for(;_!==null;){var t=_;if(t.flags&8772){var n=t.alternate;try{if(t.flags&8772)switch(t.tag){case 0:case 11:case 15:re||_i(5,t);break;case 1:var r=t.stateNode;if(t.flags&4&&!re)if(n===null)r.componentDidMount();else{var i=t.elementType===t.type?n.memoizedProps:Oe(t.type,n.memoizedProps);r.componentDidUpdate(i,n.memoizedState,r.__reactInternalSnapshotBeforeUpdate)}var l=t.updateQueue;l!==null&&yu(t,l,r);break;case 3:var o=t.updateQueue;if(o!==null){if(n=null,t.child!==null)switch(t.child.tag){case 5:n=t.child.stateNode;break;case 1:n=t.child.stateNode}yu(t,o,n)}break;case 5:var a=t.stateNode;if(n===null&&t.flags&4){n=a;var u=t.memoizedProps;switch(t.type){case"button":case"input":case"select":case"textarea":u.autoFocus&&n.focus();break;case"img":u.src&&(n.src=u.src)}}break;case 6:break;case 4:break;case 12:break;case 13:if(t.memoizedState===null){var d=t.alternate;if(d!==null){var g=d.memoizedState;if(g!==null){var m=g.dehydrated;m!==null&&Wn(m)}}}break;case 19:case 17:case 21:case 22:case 23:case 25:break;default:throw Error(k(163))}re||t.flags&512&&ro(t)}catch(h){$(t,t.return,h)}}if(t===e){_=null;break}if(n=t.sibling,n!==null){n.return=t.return,_=n;break}_=t.return}}function Au(e){for(;_!==null;){var t=_;if(t===e){_=null;break}var n=t.sibling;if(n!==null){n.return=t.return,_=n;break}_=t.return}}function Du(e){for(;_!==null;){var t=_;try{switch(t.tag){case 0:case 11:case 15:var n=t.return;try{_i(4,t)}catch(u){$(t,n,u)}break;case 1:var r=t.stateNode;if(typeof r.componentDidMount=="function"){var i=t.return;try{r.componentDidMount()}catch(u){$(t,i,u)}}var l=t.return;try{ro(t)}catch(u){$(t,l,u)}break;case 5:var o=t.return;try{ro(t)}catch(u){$(t,o,u)}}}catch(u){$(t,t.return,u)}if(t===e){_=null;break}var a=t.sibling;if(a!==null){a.return=t.return,_=a;break}_=t.return}}var lp=Math.ceil,di=et.ReactCurrentDispatcher,qo=et.ReactCurrentOwner,ze=et.ReactCurrentBatchConfig,P=0,G=null,H=null,J=0,he=0,Jt=xt(0),Y=0,rr=null,It=0,zi=0,Ho=0,Un=null,ce=null,Wo=0,dn=1/0,He=null,pi=!1,oo=null,mt=null,Dr=!1,ut=null,mi=0,Qn=0,ao=null,qr=-1,Hr=0;function ae(){return P&6?q():qr!==-1?qr:qr=q()}function ht(e){return e.mode&1?P&2&&J!==0?J&-J:Bd.transition!==null?(Hr===0&&(Hr=cs()),Hr):(e=M,e!==0||(e=window.event,e=e===void 0?16:vs(e.type)),e):1}function Ae(e,t,n,r){if(50<Qn)throw Qn=0,ao=null,Error(k(185));ir(e,n,r),(!(P&2)||e!==G)&&(e===G&&(!(P&2)&&(zi|=n),Y===4&&ot(e,J)),me(e,r),n===1&&P===0&&!(t.mode&1)&&(dn=q()+500,Si&&kt()))}function me(e,t){var n=e.callbackNode;qf(e,t);var r=Zr(e,e===G?J:0);if(r===0)n!==null&&qa(n),e.callbackNode=null,e.callbackPriority=0;else if(t=r&-r,e.callbackPriority!==t){if(n!=null&&qa(n),t===1)e.tag===0?Vd(Fu.bind(null,e)):Ds(Fu.bind(null,e)),Fd(function(){!(P&6)&&kt()}),n=null;else{switch(fs(r)){case 1:n=yo;break;case 4:n=us;break;case 16:n=Xr;break;case 536870912:n=ss;break;default:n=Xr}n=Ic(n,Nc.bind(null,e))}e.callbackPriority=t,e.callbackNode=n}}function Nc(e,t){if(qr=-1,Hr=0,P&6)throw Error(k(327));var n=e.callbackNode;if(ln()&&e.callbackNode!==n)return null;var r=Zr(e,e===G?J:0);if(r===0)return null;if(r&30||r&e.expiredLanes||t)t=hi(e,r);else{t=r;var i=P;P|=2;var l=Tc();(G!==e||J!==t)&&(He=null,dn=q()+500,Tt(e,t));do try{up();break}catch(a){Rc(e,a)}while(!0);Oo(),di.current=l,P=i,H!==null?t=0:(G=null,J=0,t=Y)}if(t!==0){if(t===2&&(i=Il(e),i!==0&&(r=i,t=uo(e,i))),t===1)throw n=rr,Tt(e,0),ot(e,r),me(e,q()),n;if(t===6)ot(e,r);else{if(i=e.current.alternate,!(r&30)&&!op(i)&&(t=hi(e,r),t===2&&(l=Il(e),l!==0&&(r=l,t=uo(e,l))),t===1))throw n=rr,Tt(e,0),ot(e,r),me(e,q()),n;switch(e.finishedWork=i,e.finishedLanes=r,t){case 0:case 1:throw Error(k(345));case 2:_t(e,ce,He);break;case 3:if(ot(e,r),(r&130023424)===r&&(t=Wo+500-q(),10<t)){if(Zr(e,0)!==0)break;if(i=e.suspendedLanes,(i&r)!==r){ae(),e.pingedLanes|=e.suspendedLanes&i;break}e.timeoutHandle=Bl(_t.bind(null,e,ce,He),t);break}_t(e,ce,He);break;case 4:if(ot(e,r),(r&4194240)===r)break;for(t=e.eventTimes,i=-1;0<r;){var o=31-Ie(r);l=1<<o,o=t[o],o>i&&(i=o),r&=~l}if(r=i,r=q()-r,r=(120>r?120:480>r?480:1080>r?1080:1920>r?1920:3e3>r?3e3:4320>r?4320:1960*lp(r/1960))-r,10<r){e.timeoutHandle=Bl(_t.bind(null,e,ce,He),r);break}_t(e,ce,He);break;case 5:_t(e,ce,He);break;default:throw Error(k(329))}}}return me(e,q()),e.callbackNode===n?Nc.bind(null,e):null}function uo(e,t){var n=Un;return e.current.memoizedState.isDehydrated&&(Tt(e,t).flags|=256),e=hi(e,t),e!==2&&(t=ce,ce=n,t!==null&&so(t)),e}function so(e){ce===null?ce=e:ce.push.apply(ce,e)}function op(e){for(var t=e;;){if(t.flags&16384){var n=t.updateQueue;if(n!==null&&(n=n.stores,n!==null))for(var r=0;r<n.length;r++){var i=n[r],l=i.getSnapshot;i=i.value;try{if(!De(l(),i))return!1}catch{return!1}}}if(n=t.child,t.subtreeFlags&16384&&n!==null)n.return=t,t=n;else{if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return!0;t=t.return}t.sibling.return=t.return,t=t.sibling}}return!0}function ot(e,t){for(t&=~Ho,t&=~zi,e.suspendedLanes|=t,e.pingedLanes&=~t,e=e.expirationTimes;0<t;){var n=31-Ie(t),r=1<<n;e[n]=-1,t&=~r}}function Fu(e){if(P&6)throw Error(k(327));ln();var t=Zr(e,0);if(!(t&1))return me(e,q()),null;var n=hi(e,t);if(e.tag!==0&&n===2){var r=Il(e);r!==0&&(t=r,n=uo(e,r))}if(n===1)throw n=rr,Tt(e,0),ot(e,t),me(e,q()),n;if(n===6)throw Error(k(345));return e.finishedWork=e.current.alternate,e.finishedLanes=t,_t(e,ce,He),me(e,q()),null}function Yo(e,t){var n=P;P|=1;try{return e(t)}finally{P=n,P===0&&(dn=q()+500,Si&&kt())}}function At(e){ut!==null&&ut.tag===0&&!(P&6)&&ln();var t=P;P|=1;var n=ze.transition,r=M;try{if(ze.transition=null,M=1,e)return e()}finally{M=r,ze.transition=n,P=t,!(P&6)&&kt()}}function Ko(){he=Jt.current,j(Jt)}function Tt(e,t){e.finishedWork=null,e.finishedLanes=0;var n=e.timeoutHandle;if(n!==-1&&(e.timeoutHandle=-1,Dd(n)),H!==null)for(n=H.return;n!==null;){var r=n;switch(Ro(r),r.tag){case 1:r=r.type.childContextTypes,r!=null&&ni();break;case 3:cn(),j(de),j(ie),Fo();break;case 5:Do(r);break;case 4:cn();break;case 13:j(Q);break;case 19:j(Q);break;case 10:Po(r.type._context);break;case 22:case 23:Ko()}n=n.return}if(G=e,H=e=gt(e.current,null),J=he=t,Y=0,rr=null,Ho=zi=It=0,ce=Un=null,Nt!==null){for(t=0;t<Nt.length;t++)if(n=Nt[t],r=n.interleaved,r!==null){n.interleaved=null;var i=r.next,l=n.pending;if(l!==null){var o=l.next;l.next=i,r.next=o}n.pending=r}Nt=null}return e}function Rc(e,t){do{var n=H;try{if(Oo(),Vr.current=fi,ci){for(var r=V.memoizedState;r!==null;){var i=r.queue;i!==null&&(i.pending=null),r=r.next}ci=!1}if(Mt=0,K=W=V=null,Fn=!1,er=0,qo.current=null,n===null||n.return===null){Y=1,rr=t,H=null;break}e:{var l=e,o=n.return,a=n,u=t;if(t=J,a.flags|=32768,u!==null&&typeof u=="object"&&typeof u.then=="function"){var d=u,g=a,m=g.tag;if(!(g.mode&1)&&(m===0||m===11||m===15)){var h=g.alternate;h?(g.updateQueue=h.updateQueue,g.memoizedState=h.memoizedState,g.lanes=h.lanes):(g.updateQueue=null,g.memoizedState=null)}var w=Eu(o);if(w!==null){w.flags&=-257,_u(w,o,a,l,t),w.mode&1&&Cu(l,d,t),t=w,u=d;var y=t.updateQueue;if(y===null){var x=new Set;x.add(u),t.updateQueue=x}else y.add(u);break e}else{if(!(t&1)){Cu(l,d,t),Go();break e}u=Error(k(426))}}else if(U&&a.mode&1){var T=Eu(o);if(T!==null){!(T.flags&65536)&&(T.flags|=256),_u(T,o,a,l,t),To(fn(u,a));break e}}l=u=fn(u,a),Y!==4&&(Y=2),Un===null?Un=[l]:Un.push(l),l=o;do{switch(l.tag){case 3:l.flags|=65536,t&=-t,l.lanes|=t;var f=fc(l,u,t);vu(l,f);break e;case 1:a=u;var s=l.type,c=l.stateNode;if(!(l.flags&128)&&(typeof s.getDerivedStateFromError=="function"||c!==null&&typeof c.componentDidCatch=="function"&&(mt===null||!mt.has(c)))){l.flags|=65536,t&=-t,l.lanes|=t;var p=dc(l,a,t);vu(l,p);break e}}l=l.return}while(l!==null)}Oc(n)}catch(v){t=v,H===n&&n!==null&&(H=n=n.return);continue}break}while(!0)}function Tc(){var e=di.current;return di.current=fi,e===null?fi:e}function Go(){(Y===0||Y===3||Y===2)&&(Y=4),G===null||!(It&268435455)&&!(zi&268435455)||ot(G,J)}function hi(e,t){var n=P;P|=2;var r=Tc();(G!==e||J!==t)&&(He=null,Tt(e,t));do try{ap();break}catch(i){Rc(e,i)}while(!0);if(Oo(),P=n,di.current=r,H!==null)throw Error(k(261));return G=null,J=0,Y}function ap(){for(;H!==null;)Lc(H)}function up(){for(;H!==null&&!Af();)Lc(H)}function Lc(e){var t=Mc(e.alternate,e,he);e.memoizedProps=e.pendingProps,t===null?Oc(e):H=t,qo.current=null}function Oc(e){var t=e;do{var n=t.alternate;if(e=t.return,t.flags&32768){if(n=tp(n,t),n!==null){n.flags&=32767,H=n;return}if(e!==null)e.flags|=32768,e.subtreeFlags=0,e.deletions=null;else{Y=6,H=null;return}}else if(n=ep(n,t,he),n!==null){H=n;return}if(t=t.sibling,t!==null){H=t;return}H=t=e}while(t!==null);Y===0&&(Y=5)}function _t(e,t,n){var r=M,i=ze.transition;try{ze.transition=null,M=1,sp(e,t,n,r)}finally{ze.transition=i,M=r}return null}function sp(e,t,n,r){do ln();while(ut!==null);if(P&6)throw Error(k(327));n=e.finishedWork;var i=e.finishedLanes;if(n===null)return null;if(e.finishedWork=null,e.finishedLanes=0,n===e.current)throw Error(k(177));e.callbackNode=null,e.callbackPriority=0;var l=n.lanes|n.childLanes;if(Hf(e,l),e===G&&(H=G=null,J=0),!(n.subtreeFlags&2064)&&!(n.flags&2064)||Dr||(Dr=!0,Ic(Xr,function(){return ln(),null})),l=(n.flags&15990)!==0,n.subtreeFlags&15990||l){l=ze.transition,ze.transition=null;var o=M;M=1;var a=P;P|=4,qo.current=null,rp(e,n),_c(n,e),Od(Ql),Jr=!!Ul,Ql=Ul=null,e.current=n,ip(n,e,i),Df(),P=a,M=o,ze.transition=l}else e.current=n;if(Dr&&(Dr=!1,ut=e,mi=i),l=e.pendingLanes,l===0&&(mt=null),Uf(n.stateNode,r),me(e,q()),t!==null)for(r=e.onRecoverableError,n=0;n<t.length;n++)i=t[n],r(i.value,{componentStack:i.stack,digest:i.digest});if(pi)throw pi=!1,e=oo,oo=null,e;return mi&1&&e.tag!==0&&ln(),l=e.pendingLanes,l&1?e===ao?Qn++:(Qn=0,ao=e):Qn=0,kt(),null}function ln(){if(ut!==null){var e=fs(mi),t=ze.transition,n=M;try{if(ze.transition=null,M=16>e?16:e,ut===null)var r=!1;else{if(e=ut,ut=null,mi=0,P&6)throw Error(k(331));var i=P;for(P|=4,_=e.current;_!==null;){var l=_,o=l.child;if(_.flags&16){var a=l.deletions;if(a!==null){for(var u=0;u<a.length;u++){var d=a[u];for(_=d;_!==null;){var g=_;switch(g.tag){case 0:case 11:case 15:jn(8,g,l)}var m=g.child;if(m!==null)m.return=g,_=m;else for(;_!==null;){g=_;var h=g.sibling,w=g.return;if(Sc(g),g===d){_=null;break}if(h!==null){h.return=w,_=h;break}_=w}}}var y=l.alternate;if(y!==null){var x=y.child;if(x!==null){y.child=null;do{var T=x.sibling;x.sibling=null,x=T}while(x!==null)}}_=l}}if(l.subtreeFlags&2064&&o!==null)o.return=l,_=o;else e:for(;_!==null;){if(l=_,l.flags&2048)switch(l.tag){case 0:case 11:case 15:jn(9,l,l.return)}var f=l.sibling;if(f!==null){f.return=l.return,_=f;break e}_=l.return}}var s=e.current;for(_=s;_!==null;){o=_;var c=o.child;if(o.subtreeFlags&2064&&c!==null)c.return=o,_=c;else e:for(o=s;_!==null;){if(a=_,a.flags&2048)try{switch(a.tag){case 0:case 11:case 15:_i(9,a)}}catch(v){$(a,a.return,v)}if(a===o){_=null;break e}var p=a.sibling;if(p!==null){p.return=a.return,_=p;break e}_=a.return}}if(P=i,kt(),Ve&&typeof Ve.onPostCommitFiberRoot=="function")try{Ve.onPostCommitFiberRoot(vi,e)}catch{}r=!0}return r}finally{M=n,ze.transition=t}}return!1}function ju(e,t,n){t=fn(n,t),t=fc(e,t,1),e=pt(e,t,1),t=ae(),e!==null&&(ir(e,1,t),me(e,t))}function $(e,t,n){if(e.tag===3)ju(e,e,n);else for(;t!==null;){if(t.tag===3){ju(t,e,n);break}else if(t.tag===1){var r=t.stateNode;if(typeof t.type.getDerivedStateFromError=="function"||typeof r.componentDidCatch=="function"&&(mt===null||!mt.has(r))){e=fn(n,e),e=dc(t,e,1),t=pt(t,e,1),e=ae(),t!==null&&(ir(t,1,e),me(t,e));break}}t=t.return}}function cp(e,t,n){var r=e.pingCache;r!==null&&r.delete(t),t=ae(),e.pingedLanes|=e.suspendedLanes&n,G===e&&(J&n)===n&&(Y===4||Y===3&&(J&130023424)===J&&500>q()-Wo?Tt(e,0):Ho|=n),me(e,t)}function Pc(e,t){t===0&&(e.mode&1?(t=Sr,Sr<<=1,!(Sr&130023424)&&(Sr=4194304)):t=1);var n=ae();e=Je(e,t),e!==null&&(ir(e,t,n),me(e,n))}function fp(e){var t=e.memoizedState,n=0;t!==null&&(n=t.retryLane),Pc(e,n)}function dp(e,t){var n=0;switch(e.tag){case 13:var r=e.stateNode,i=e.memoizedState;i!==null&&(n=i.retryLane);break;case 19:r=e.stateNode;break;default:throw Error(k(314))}r!==null&&r.delete(t),Pc(e,n)}var Mc;Mc=function(e,t,n){if(e!==null)if(e.memoizedProps!==t.pendingProps||de.current)fe=!0;else{if(!(e.lanes&n)&&!(t.flags&128))return fe=!1,bd(e,t,n);fe=!!(e.flags&131072)}else fe=!1,U&&t.flags&1048576&&Fs(t,li,t.index);switch(t.lanes=0,t.tag){case 2:var r=t.type;$r(e,t),e=t.pendingProps;var i=an(t,ie.current);rn(t,n),i=Uo(null,t,r,e,i,n);var l=Qo();return t.flags|=1,typeof i=="object"&&i!==null&&typeof i.render=="function"&&i.$$typeof===void 0?(t.tag=1,t.memoizedState=null,t.updateQueue=null,pe(r)?(l=!0,ri(t)):l=!1,t.memoizedState=i.state!==null&&i.state!==void 0?i.state:null,Io(t),i.updater=Ei,t.stateNode=i,i._reactInternals=t,Gl(t,r,e,n),t=Jl(null,t,r,!0,l,n)):(t.tag=0,U&&l&&No(t),oe(null,t,i,n),t=t.child),t;case 16:r=t.elementType;e:{switch($r(e,t),e=t.pendingProps,i=r._init,r=i(r._payload),t.type=r,i=t.tag=mp(r),e=Oe(r,e),i){case 0:t=Zl(null,t,r,e,n);break e;case 1:t=Ru(null,t,r,e,n);break e;case 11:t=zu(null,t,r,e,n);break e;case 14:t=Nu(null,t,r,Oe(r.type,e),n);break e}throw Error(k(306,r,""))}return t;case 0:return r=t.type,i=t.pendingProps,i=t.elementType===r?i:Oe(r,i),Zl(e,t,r,i,n);case 1:return r=t.type,i=t.pendingProps,i=t.elementType===r?i:Oe(r,i),Ru(e,t,r,i,n);case 3:e:{if(gc(t),e===null)throw Error(k(387));r=t.pendingProps,l=t.memoizedState,i=l.element,$s(e,t),ui(t,r,null,n);var o=t.memoizedState;if(r=o.element,l.isDehydrated)if(l={element:r,isDehydrated:!1,cache:o.cache,pendingSuspenseBoundaries:o.pendingSuspenseBoundaries,transitions:o.transitions},t.updateQueue.baseState=l,t.memoizedState=l,t.flags&256){i=fn(Error(k(423)),t),t=Tu(e,t,r,n,i);break e}else if(r!==i){i=fn(Error(k(424)),t),t=Tu(e,t,r,n,i);break e}else for(ge=dt(t.stateNode.containerInfo.firstChild),ve=t,U=!0,Me=null,n=Vs(t,null,r,n),t.child=n;n;)n.flags=n.flags&-3|4096,n=n.sibling;else{if(un(),r===i){t=be(e,t,n);break e}oe(e,t,r,n)}t=t.child}return t;case 5:return qs(t),e===null&&Wl(t),r=t.type,i=t.pendingProps,l=e!==null?e.memoizedProps:null,o=i.children,Vl(r,i)?o=null:l!==null&&Vl(r,l)&&(t.flags|=32),hc(e,t),oe(e,t,o,n),t.child;case 6:return e===null&&Wl(t),null;case 13:return vc(e,t,n);case 4:return Ao(t,t.stateNode.containerInfo),r=t.pendingProps,e===null?t.child=sn(t,null,r,n):oe(e,t,r,n),t.child;case 11:return r=t.type,i=t.pendingProps,i=t.elementType===r?i:Oe(r,i),zu(e,t,r,i,n);case 7:return oe(e,t,t.pendingProps,n),t.child;case 8:return oe(e,t,t.pendingProps.children,n),t.child;case 12:return oe(e,t,t.pendingProps.children,n),t.child;case 10:e:{if(r=t.type._context,i=t.pendingProps,l=t.memoizedProps,o=i.value,A(oi,r._currentValue),r._currentValue=o,l!==null)if(De(l.value,o)){if(l.children===i.children&&!de.current){t=be(e,t,n);break e}}else for(l=t.child,l!==null&&(l.return=t);l!==null;){var a=l.dependencies;if(a!==null){o=l.child;for(var u=a.firstContext;u!==null;){if(u.context===r){if(l.tag===1){u=Ge(-1,n&-n),u.tag=2;var d=l.updateQueue;if(d!==null){d=d.shared;var g=d.pending;g===null?u.next=u:(u.next=g.next,g.next=u),d.pending=u}}l.lanes|=n,u=l.alternate,u!==null&&(u.lanes|=n),Yl(l.return,n,t),a.lanes|=n;break}u=u.next}}else if(l.tag===10)o=l.type===t.type?null:l.child;else if(l.tag===18){if(o=l.return,o===null)throw Error(k(341));o.lanes|=n,a=o.alternate,a!==null&&(a.lanes|=n),Yl(o,n,t),o=l.sibling}else o=l.child;if(o!==null)o.return=l;else for(o=l;o!==null;){if(o===t){o=null;break}if(l=o.sibling,l!==null){l.return=o.return,o=l;break}o=o.return}l=o}oe(e,t,i.children,n),t=t.child}return t;case 9:return i=t.type,r=t.pendingProps.children,rn(t,n),i=Ne(i),r=r(i),t.flags|=1,oe(e,t,r,n),t.child;case 14:return r=t.type,i=Oe(r,t.pendingProps),i=Oe(r.type,i),Nu(e,t,r,i,n);case 15:return pc(e,t,t.type,t.pendingProps,n);case 17:return r=t.type,i=t.pendingProps,i=t.elementType===r?i:Oe(r,i),$r(e,t),t.tag=1,pe(r)?(e=!0,ri(t)):e=!1,rn(t,n),cc(t,r,i),Gl(t,r,i,n),Jl(null,t,r,!0,e,n);case 19:return yc(e,t,n);case 22:return mc(e,t,n)}throw Error(k(156,t.tag))};function Ic(e,t){return as(e,t)}function pp(e,t,n,r){this.tag=e,this.key=n,this.sibling=this.child=this.return=this.stateNode=this.type=this.elementType=null,this.index=0,this.ref=null,this.pendingProps=t,this.dependencies=this.memoizedState=this.updateQueue=this.memoizedProps=null,this.mode=r,this.subtreeFlags=this.flags=0,this.deletions=null,this.childLanes=this.lanes=0,this.alternate=null}function _e(e,t,n,r){return new pp(e,t,n,r)}function Xo(e){return e=e.prototype,!(!e||!e.isReactComponent)}function mp(e){if(typeof e=="function")return Xo(e)?1:0;if(e!=null){if(e=e.$$typeof,e===ho)return 11;if(e===go)return 14}return 2}function gt(e,t){var n=e.alternate;return n===null?(n=_e(e.tag,t,e.key,e.mode),n.elementType=e.elementType,n.type=e.type,n.stateNode=e.stateNode,n.alternate=e,e.alternate=n):(n.pendingProps=t,n.type=e.type,n.flags=0,n.subtreeFlags=0,n.deletions=null),n.flags=e.flags&14680064,n.childLanes=e.childLanes,n.lanes=e.lanes,n.child=e.child,n.memoizedProps=e.memoizedProps,n.memoizedState=e.memoizedState,n.updateQueue=e.updateQueue,t=e.dependencies,n.dependencies=t===null?null:{lanes:t.lanes,firstContext:t.firstContext},n.sibling=e.sibling,n.index=e.index,n.ref=e.ref,n}function Wr(e,t,n,r,i,l){var o=2;if(r=e,typeof e=="function")Xo(e)&&(o=1);else if(typeof e=="string")o=5;else e:switch(e){case Bt:return Lt(n.children,i,l,t);case mo:o=8,i|=8;break;case wl:return e=_e(12,n,t,i|2),e.elementType=wl,e.lanes=l,e;case xl:return e=_e(13,n,t,i),e.elementType=xl,e.lanes=l,e;case kl:return e=_e(19,n,t,i),e.elementType=kl,e.lanes=l,e;case qu:return Ni(n,i,l,t);default:if(typeof e=="object"&&e!==null)switch(e.$$typeof){case Bu:o=10;break e;case $u:o=9;break e;case ho:o=11;break e;case go:o=14;break e;case rt:o=16,r=null;break e}throw Error(k(130,e==null?e:typeof e,""))}return t=_e(o,n,t,i),t.elementType=e,t.type=r,t.lanes=l,t}function Lt(e,t,n,r){return e=_e(7,e,r,t),e.lanes=n,e}function Ni(e,t,n,r){return e=_e(22,e,r,t),e.elementType=qu,e.lanes=n,e.stateNode={isHidden:!1},e}function gl(e,t,n){return e=_e(6,e,null,t),e.lanes=n,e}function vl(e,t,n){return t=_e(4,e.children!==null?e.children:[],e.key,t),t.lanes=n,t.stateNode={containerInfo:e.containerInfo,pendingChildren:null,implementation:e.implementation},t}function hp(e,t,n,r,i){this.tag=t,this.containerInfo=e,this.finishedWork=this.pingCache=this.current=this.pendingChildren=null,this.timeoutHandle=-1,this.callbackNode=this.pendingContext=this.context=null,this.callbackPriority=0,this.eventTimes=el(0),this.expirationTimes=el(-1),this.entangledLanes=this.finishedLanes=this.mutableReadLanes=this.expiredLanes=this.pingedLanes=this.suspendedLanes=this.pendingLanes=0,this.entanglements=el(0),this.identifierPrefix=r,this.onRecoverableError=i,this.mutableSourceEagerHydrationData=null}function Zo(e,t,n,r,i,l,o,a,u){return e=new hp(e,t,n,a,u),t===1?(t=1,l===!0&&(t|=8)):t=0,l=_e(3,null,null,t),e.current=l,l.stateNode=e,l.memoizedState={element:r,isDehydrated:n,cache:null,transitions:null,pendingSuspenseBoundaries:null},Io(l),e}function gp(e,t,n){var r=3<arguments.length&&arguments[3]!==void 0?arguments[3]:null;return{$$typeof:Vt,key:r==null?null:""+r,children:e,containerInfo:t,implementation:n}}function Ac(e){if(!e)return yt;e=e._reactInternals;e:{if(Ft(e)!==e||e.tag!==1)throw Error(k(170));var t=e;do{switch(t.tag){case 3:t=t.stateNode.context;break e;case 1:if(pe(t.type)){t=t.stateNode.__reactInternalMemoizedMergedChildContext;break e}}t=t.return}while(t!==null);throw Error(k(171))}if(e.tag===1){var n=e.type;if(pe(n))return As(e,n,t)}return t}function Dc(e,t,n,r,i,l,o,a,u){return e=Zo(n,r,!0,e,i,l,o,a,u),e.context=Ac(null),n=e.current,r=ae(),i=ht(n),l=Ge(r,i),l.callback=t??null,pt(n,l,i),e.current.lanes=i,ir(e,i,r),me(e,r),e}function Ri(e,t,n,r){var i=t.current,l=ae(),o=ht(i);return n=Ac(n),t.context===null?t.context=n:t.pendingContext=n,t=Ge(l,o),t.payload={element:e},r=r===void 0?null:r,r!==null&&(t.callback=r),e=pt(i,t,o),e!==null&&(Ae(e,i,o,l),Qr(e,i,o)),o}function gi(e){if(e=e.current,!e.child)return null;switch(e.child.tag){case 5:return e.child.stateNode;default:return e.child.stateNode}}function Uu(e,t){if(e=e.memoizedState,e!==null&&e.dehydrated!==null){var n=e.retryLane;e.retryLane=n!==0&&n<t?n:t}}function Jo(e,t){Uu(e,t),(e=e.alternate)&&Uu(e,t)}function vp(){return null}var Fc=typeof reportError=="function"?reportError:function(e){console.error(e)};function bo(e){this._internalRoot=e}Ti.prototype.render=bo.prototype.render=function(e){var t=this._internalRoot;if(t===null)throw Error(k(409));Ri(e,t,null,null)};Ti.prototype.unmount=bo.prototype.unmount=function(){var e=this._internalRoot;if(e!==null){this._internalRoot=null;var t=e.containerInfo;At(function(){Ri(null,e,null,null)}),t[Ze]=null}};function Ti(e){this._internalRoot=e}Ti.prototype.unstable_scheduleHydration=function(e){if(e){var t=ms();e={blockedOn:null,target:e,priority:t};for(var n=0;n<lt.length&&t!==0&&t<lt[n].priority;n++);lt.splice(n,0,e),n===0&&gs(e)}};function ea(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11)}function Li(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11&&(e.nodeType!==8||e.nodeValue!==" react-mount-point-unstable "))}function Qu(){}function yp(e,t,n,r,i){if(i){if(typeof r=="function"){var l=r;r=function(){var d=gi(o);l.call(d)}}var o=Dc(t,r,e,0,null,!1,!1,"",Qu);return e._reactRootContainer=o,e[Ze]=o.current,Gn(e.nodeType===8?e.parentNode:e),At(),o}for(;i=e.lastChild;)e.removeChild(i);if(typeof r=="function"){var a=r;r=function(){var d=gi(u);a.call(d)}}var u=Zo(e,0,!1,null,null,!1,!1,"",Qu);return e._reactRootContainer=u,e[Ze]=u.current,Gn(e.nodeType===8?e.parentNode:e),At(function(){Ri(t,u,n,r)}),u}function Oi(e,t,n,r,i){var l=n._reactRootContainer;if(l){var o=l;if(typeof i=="function"){var a=i;i=function(){var u=gi(o);a.call(u)}}Ri(t,o,e,i)}else o=yp(n,t,e,i,r);return gi(o)}ds=function(e){switch(e.tag){case 3:var t=e.stateNode;if(t.current.memoizedState.isDehydrated){var n=Ln(t.pendingLanes);n!==0&&(wo(t,n|1),me(t,q()),!(P&6)&&(dn=q()+500,kt()))}break;case 13:At(function(){var r=Je(e,1);if(r!==null){var i=ae();Ae(r,e,1,i)}}),Jo(e,1)}};xo=function(e){if(e.tag===13){var t=Je(e,134217728);if(t!==null){var n=ae();Ae(t,e,134217728,n)}Jo(e,134217728)}};ps=function(e){if(e.tag===13){var t=ht(e),n=Je(e,t);if(n!==null){var r=ae();Ae(n,e,t,r)}Jo(e,t)}};ms=function(){return M};hs=function(e,t){var n=M;try{return M=e,t()}finally{M=n}};Ol=function(e,t,n){switch(t){case"input":if(El(e,n),t=n.name,n.type==="radio"&&t!=null){for(n=e;n.parentNode;)n=n.parentNode;for(n=n.querySelectorAll("input[name="+JSON.stringify(""+t)+'][type="radio"]'),t=0;t<n.length;t++){var r=n[t];if(r!==e&&r.form===e.form){var i=ki(r);if(!i)throw Error(k(90));Wu(r),El(r,i)}}}break;case"textarea":Ku(e,n);break;case"select":t=n.value,t!=null&&bt(e,!!n.multiple,t,!1)}};ts=Yo;ns=At;var wp={usingClientEntryPoint:!1,Events:[or,Wt,ki,bu,es,Yo]},zn={findFiberByHostInstance:zt,bundleType:0,version:"18.3.1",rendererPackageName:"react-dom"},xp={bundleType:zn.bundleType,version:zn.version,rendererPackageName:zn.rendererPackageName,rendererConfig:zn.rendererConfig,overrideHookState:null,overrideHookStateDeletePath:null,overrideHookStateRenamePath:null,overrideProps:null,overridePropsDeletePath:null,overridePropsRenamePath:null,setErrorHandler:null,setSuspenseHandler:null,scheduleUpdate:null,currentDispatcherRef:et.ReactCurrentDispatcher,findHostInstanceByFiber:function(e){return e=ls(e),e===null?null:e.stateNode},findFiberByHostInstance:zn.findFiberByHostInstance||vp,findHostInstancesForRefresh:null,scheduleRefresh:null,scheduleRoot:null,setRefreshHandler:null,getCurrentFiber:null,reconcilerVersion:"18.3.1-next-f1338f8080-20240426"};if(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__<"u"&&(Nn=__REACT_DEVTOOLS_GLOBAL_HOOK__,!Nn.isDisabled&&Nn.supportsFiber))try{vi=Nn.inject(xp),Ve=Nn}catch{}var Nn;xe.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=wp;xe.createPortal=function(e,t){var n=2<arguments.length&&arguments[2]!==void 0?arguments[2]:null;if(!ea(t))throw Error(k(200));return gp(e,t,null,n)};xe.createRoot=function(e,t){if(!ea(e))throw Error(k(299));var n=!1,r="",i=Fc;return t!=null&&(t.unstable_strictMode===!0&&(n=!0),t.identifierPrefix!==void 0&&(r=t.identifierPrefix),t.onRecoverableError!==void 0&&(i=t.onRecoverableError)),t=Zo(e,1,!1,null,null,n,!1,r,i),e[Ze]=t.current,Gn(e.nodeType===8?e.parentNode:e),new bo(t)};xe.findDOMNode=function(e){if(e==null)return null;if(e.nodeType===1)return e;var t=e._reactInternals;if(t===void 0)throw typeof e.render=="function"?Error(k(188)):(e=Object.keys(e).join(","),Error(k(268,e)));return e=ls(t),e=e===null?null:e.stateNode,e};xe.flushSync=function(e){return At(e)};xe.hydrate=function(e,t,n){if(!Li(t))throw Error(k(200));return Oi(null,e,t,!0,n)};xe.hydrateRoot=function(e,t,n){if(!ea(e))throw Error(k(405));var r=n!=null&&n.hydratedSources||null,i=!1,l="",o=Fc;if(n!=null&&(n.unstable_strictMode===!0&&(i=!0),n.identifierPrefix!==void 0&&(l=n.identifierPrefix),n.onRecoverableError!==void 0&&(o=n.onRecoverableError)),t=Dc(t,null,e,1,n??null,i,!1,l,o),e[Ze]=t.current,Gn(e),r)for(e=0;e<r.length;e++)n=r[e],i=n._getVersion,i=i(n._source),t.mutableSourceEagerHydrationData==null?t.mutableSourceEagerHydrationData=[n,i]:t.mutableSourceEagerHydrationData.push(n,i);return new Ti(t)};xe.render=function(e,t,n){if(!Li(t))throw Error(k(200));return Oi(null,e,t,!1,n)};xe.unmountComponentAtNode=function(e){if(!Li(e))throw Error(k(40));return e._reactRootContainer?(At(function(){Oi(null,null,e,!1,function(){e._reactRootContainer=null,e[Ze]=null})}),!0):!1};xe.unstable_batchedUpdates=Yo;xe.unstable_renderSubtreeIntoContainer=function(e,t,n,r){if(!Li(n))throw Error(k(200));if(e==null||e._reactInternals===void 0)throw Error(k(38));return Oi(e,t,n,!1,r)};xe.version="18.3.1-next-f1338f8080-20240426"});var Vc=qe((Gp,Qc)=>{"use strict";function Uc(){if(!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__>"u"||typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE!="function"))try{__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(Uc)}catch(e){console.error(e)}}Uc(),Qc.exports=jc()});var $c=qe(ta=>{"use strict";var Bc=Vc();ta.createRoot=Bc.createRoot,ta.hydrateRoot=Bc.hydrateRoot;var Xp});var Hc=qe(Pi=>{"use strict";var kp=dr(),Sp=Symbol.for("react.element"),Cp=Symbol.for("react.fragment"),Ep=Object.prototype.hasOwnProperty,_p=kp.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentOwner,zp={key:!0,ref:!0,__self:!0,__source:!0};function qc(e,t,n){var r,i={},l=null,o=null;n!==void 0&&(l=""+n),t.key!==void 0&&(l=""+t.key),t.ref!==void 0&&(o=t.ref);for(r in t)Ep.call(t,r)&&!zp.hasOwnProperty(r)&&(i[r]=t[r]);if(e&&e.defaultProps)for(r in t=e.defaultProps,t)i[r]===void 0&&(i[r]=t[r]);return{$$typeof:Sp,type:e,key:l,ref:o,props:i,_owner:_p.current}}Pi.Fragment=Cp;Pi.jsx=qc;Pi.jsxs=qc});var na=qe((bp,Wc)=>{"use strict";Wc.exports=Hc()});var O=ur(dr()),la=ur($c()),R=ur(na());function ra(e){let t={amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0",times:"\xD7",ndash:"\u2013",mdash:"\u2014",hellip:"\u2026",copy:"\xA9",reg:"\xAE",bull:"\u2022",middot:"\xB7",rarr:"\u2192",larr:"\u2190",uarr:"\u2191",darr:"\u2193",hearts:"\u2665",star:"\u2606",check:"\u2713"};return String(e).replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]+);/gi,(n,r)=>{var i;if(r[0]==="#"){let l=((i=r[1])==null?void 0:i.toLowerCase())==="x"?parseInt(r.slice(2),16):parseInt(r.slice(1),10);return l>0&&l<=1114111?String.fromCodePoint(l):"\uFFFD"}return t[r]??n})}function Np(e,t){let n=String(t??""),r=e.ownerDocument||document,i="http://www.w3.org/1999/xhtml",l="http://www.w3.org/2000/svg",o="http://www.w3.org/1998/Math/MathML",a=[e],u=new Set(["area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"]),d=0,g=m=>{m&&a[a.length-1].appendChild(r.createTextNode(ra(m)))};for(;d<n.length;){let m=n.indexOf("<",d);if(m<0){g(n.slice(d));break}if(g(n.slice(d,m)),n.startsWith("<!--",m)){let N=n.indexOf("-->",m+4);d=N<0?n.length:N+3;continue}let h=m+1,w="";for(;h<n.length;h++){let N=n[h];if(w)N===w&&(w="");else if(N==='"'||N==="'")w=N;else if(N===">")break}if(h>=n.length){g(n.slice(m));break}let y=n.slice(m+1,h);if(d=h+1,/^\s*[!?]/.test(y))continue;let x=y.match(/^\s*\/\s*([\w:-]+)/);if(x){let N=x[1].toLowerCase();for(let z=a.length-1;z>0;z--)if(a[z].localName.toLowerCase()===N){a.length=z;break}continue}let T=y.match(/^\s*([A-Za-z][\w:-]*)/);if(!T){g(n.slice(m,h+1));continue}let f=T[1],s=f.toLowerCase(),c=a[a.length-1],p=c.namespaceURI||i;c.localName==="foreignObject"&&(p=i),s==="svg"?p=l:s==="math"&&(p=o);let v=p===i?r.createElement(s):r.createElementNS(p,f),S=y.slice(T[0].length).replace(/\/\s*$/,""),C=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,E;for(;E=C.exec(S);){let N=E[1],z=ra(E[2]??E[3]??E[4]??"");N.startsWith("xlink:")?v.setAttributeNS("http://www.w3.org/1999/xlink",N,z):v.setAttribute(N,z)}if(c.appendChild(v),s==="style"||s==="script"||s==="textarea"){let N=n.toLowerCase().indexOf("</"+s,d);if(N>=0){v.textContent=s==="textarea"?ra(n.slice(d,N)):n.slice(d,N);let z=n.indexOf(">",N);d=z<0?n.length:z+1;continue}}!u.has(s)&&!/\/\s*$/.test(y)&&a.push(v)}return e}var Rp={FEEDBACK_DELAY_MS:1100,QUESTION_TIME_SECONDS:10,QUESTION_PROMPT:"",TXT_START_HINT:"\u7B54\u3048\u3092\u30BF\u30C3\u30D7\u3057\u3066\u30B9\u30BF\u30FC\u30C8",TXT_SCORE:"\u30B9\u30B3\u30A2",MSG_CORRECT:"\u6B63\u89E3\uFF01",MSG_INCORRECT:"\u6B63\u89E3\u306F",BTN_PLAY_AGAIN:"\u3082\u3046\u4E00\u5EA6",RESULT_KICKER:"\u7D50\u679C",EVAL_PERFECT:"\u5B8C\u74A7\uFF01",EVAL_GREAT:"\u304A\u898B\u4E8B\uFF01",EVAL_GOOD:"\u60DC\u3057\u3044\uFF01",EVAL_LOW:"\u305D\u306E\u8ABF\u5B50\uFF01"},Mi=null;function Tp(){if(Mi)return Mi;let e=window.AudioContext||window.webkitAudioContext;return e?(Mi=new e,Mi):null}function St(e,t,n,r,i=.045){let l=e.createOscillator(),o=e.createGain();l.type="sine",l.frequency.setValueAtTime(t,n),o.gain.setValueAtTime(1e-4,n),o.gain.exponentialRampToValueAtTime(i,n+.01),o.gain.exponentialRampToValueAtTime(1e-4,n+r),l.connect(o).connect(e.destination),l.start(n),l.stop(n+r+.02)}async function Ii(e){try{let t=Tp();if(!t)return;t.state==="suspended"&&await t.resume();let n=t.currentTime;e==="correct"?(St(t,523.25,n,.14),St(t,659.25,n+.12,.18)):e==="incorrect"?(St(t,220,n,.18),St(t,164.81,n+.14,.24)):e==="complete"?(St(t,523.25,n,.18),St(t,659.25,n+.14,.18),St(t,783.99,n+.28,.3)):St(t,392,n,.08,.025)}catch{}}function ia(e="light"){var t;try{(t=window.tt)!=null&&t.vibrate?window.tt.vibrate({style:e}):navigator.vibrate&&navigator.vibrate(e==="notification_error"?[35,35,55]:25)}catch{}}function Lp(e={}){let t={};return["tweaks","texts","images","mentions","motions"].forEach(n=>{(e[n]||[]).forEach(r=>{!(r!=null&&r.id)||Object.prototype.hasOwnProperty.call(r,"default")&&r.value===r.default||(t[r.id]=r.value??r.path)})}),t}async function Op(){var e;try{let t=await fetch("./game.config.json",{cache:"no-store"});if(!t.ok)return{};let n=await t.json();return(e=window.QuizCore)!=null&&e.extractReplacementValues?window.QuizCore.extractReplacementValues(n):Lp(n)}catch{return{}}}function Pp(e){var n;let t={...e,COLOR_BACKGROUND:e.COLOR_BACKGROUND,COLOR_CARD_PRIMARY:e.COLOR_CARD_PRIMARY,COLOR_CARD_SECONDARY:e.COLOR_CARD_SECONDARY,COLOR_CARD_TERTIARY:e.COLOR_CARD_TERTIARY,COLOR_OPTION:e.COLOR_OPTION,COLOR_TEXT:e.COLOR_TEXT,COLOR_ACCENT:e.COLOR_ACCENT,COLOR_CORRECT:e.COLOR_CORRECT,COLOR_INCORRECT:e.COLOR_INCORRECT};return window.QuizCore.resolveThemeVariables(t,(n=window.QUIZ_PACK)==null?void 0:n.theme)}function Mp(e=[],t={}){var r;let n=window.QUIZ_PACK||{};return window.QuizCore.buildRound(n.questions||[],{count:Number(t.ROUND_QUESTIONS??((r=n.config)==null?void 0:r.ROUND_QUESTIONS))||10,mix:n.mix||{easy:4,medium:4,hard:2},previousIds:e,random:Math.random})}function Ip({choice:e,question:t,selectedAnswer:n,locked:r,onSelect:i}){let l=e===t.answer,o=e===n,a=r?l?"correct":o?"incorrect":"muted":"idle",u=r&&l?"\u2713":r&&o?"\u2715":null;return(0,R.jsxs)("button",{type:"button",className:`choice choice--${a}`,disabled:r,onClick:()=>i(e),children:[(0,R.jsx)("span",{className:"choice__label",children:e}),u&&(0,R.jsx)("span",{className:"choice__mark","aria-hidden":"true",children:u})]})}function Ap({config:e,question:t,questionIndex:n,totalQuestions:r,score:i,selectedAnswer:l,locked:o,secondsLeft:a,timedOut:u,showStartHint:d,onSelect:g}){let m=o&&l===t.answer,h=t.visual||t.flagEmoji||"",w=t.prompt||e.QUESTION_PROMPT||"",y=window.QuizCore.getStickyStack(n),x=T=>({"--note-rotation":`${T.rotation}deg`,"--note-x":`${T.x}px`,"--note-y":`${T.y}px`});return(0,R.jsxs)("main",{className:"game-screen","aria-live":"polite",children:[(0,R.jsxs)("section",{className:"status-bar",children:[(0,R.jsxs)("div",{className:"score-box",children:[e.TXT_SCORE||"\u30B9\u30B3\u30A2"," ",i]}),(0,R.jsxs)("div",{className:`timer-box${d?" timer-box--paused":a<=3?" timer-box--urgent":""}`,"aria-label":d?`\u4E00\u6642\u505C\u6B62\u4E2D\u3001\u6B8B\u308A ${a}\u79D2`:`\u6B8B\u308A${a}\u79D2`,children:[a,"\u79D2"]})]}),d&&(0,R.jsx)("div",{className:"start-hint",children:e.TXT_START_HINT||"\u7B54\u3048\u3092\u30BF\u30C3\u30D7\u3057\u3066\u30B9\u30BF\u30FC\u30C8"}),(0,R.jsxs)("section",{className:"sticky-stage",children:[(0,R.jsx)("div",{className:`sticky-layer sticky-layer--${y[2].color} sticky-layer--far`,style:x(y[2]),"aria-hidden":"true"}),(0,R.jsx)("div",{className:`sticky-layer sticky-layer--${y[1].color} sticky-layer--near`,style:x(y[1]),"aria-hidden":"true"}),(0,R.jsxs)("section",{className:`sticky-note sticky-note--${y[0].color}${o?" sticky-note--leaving":""}`,style:x(y[0]),children:[(0,R.jsxs)("header",{className:"sticky-note__head",children:[(0,R.jsxs)("span",{className:"question-count","aria-label":`\u554F\u984C ${n+1} / ${r}`,children:[n+1," / ",r]}),(0,R.jsx)("h1",{children:e.GAME_TITLE||"\u30AF\u30A4\u30BA"})]}),h&&w&&(0,R.jsx)("p",{className:"question-copy",children:w}),(0,R.jsxs)("section",{className:`question-card${d?" question-card--intro":""}`,children:[(0,R.jsx)("div",{className:"flag-stage",children:h?(0,R.jsx)("div",{className:"question-visual",role:"img","aria-label":t.visualLabel||t.answer,children:h}):(0,R.jsx)("p",{className:"question-copy",children:w})}),(0,R.jsx)("div",{className:`feedback feedback--${m&&!u?"correct":"incorrect"}`,children:o&&(u?(0,R.jsxs)(O.Fragment,{children:[(0,R.jsx)("span",{"aria-hidden":"true",children:"\u2715"})," \u6642\u9593\u5207\u308C\u30FB ",e.MSG_INCORRECT," ",t.answer]}):m?(0,R.jsxs)(O.Fragment,{children:[(0,R.jsx)("span",{"aria-hidden":"true",children:"\u2713"})," ",e.MSG_CORRECT]}):(0,R.jsxs)(O.Fragment,{children:[(0,R.jsx)("span",{"aria-hidden":"true",children:"\u2715"})," ",e.MSG_INCORRECT," ",t.answer]}))})]}),(0,R.jsx)("section",{className:"choices","aria-label":"\u9078\u629E\u80A2",children:t.displayChoices.map(T=>(0,R.jsx)(Ip,{choice:T,question:t,selectedAnswer:l,locked:o,onSelect:g},T))})]},t.id)]})]})}function Dp({config:e,score:t,totalQuestions:n,onPlayAgain:r}){O.useEffect(()=>{var l;(l=window.FootballConfetti)==null||l.show(t,n)},[t,n]);let i=window.QuizCore.getEvaluation(t,n,{perfect:e.EVAL_PERFECT||"\u5B8C\u74A7\uFF01",great:e.EVAL_GREAT||"\u304A\u898B\u4E8B\uFF01",good:e.EVAL_GOOD||"\u60DC\u3057\u3044\uFF01",low:e.EVAL_LOW});return(0,R.jsx)("main",{className:"result-screen",children:(0,R.jsxs)("section",{className:"result-card",children:[(0,R.jsx)("div",{className:"result-kicker",children:e.RESULT_KICKER||"\u7D50\u679C"}),(0,R.jsx)("h1",{children:i}),(0,R.jsxs)("div",{className:"result-score",children:[t,(0,R.jsxs)("span",{children:[" / ",n]})]}),(0,R.jsx)("button",{type:"button",className:"play-again",onClick:r,children:e.BTN_PLAY_AGAIN||"\u3082\u3046\u4E00\u5EA6"})]})})}function Fp(){var aa;let[e,t]=O.useState(null),[n,r]=O.useState([]),[i,l]=O.useState(0),[o,a]=O.useState(0),[u,d]=O.useState(null),[g,m]=O.useState(!1),[h,w]=O.useState("loading"),[y,x]=O.useState(10),[T,f]=O.useState(!1),[s,c]=O.useState(!1),p=O.useRef([]),v=O.useRef(null),S=O.useRef(null),C=O.useRef(!1),E=O.useCallback(()=>{v.current&&window.QuizClock.clearTimeout(v.current),S.current&&window.QuizClock.clearInterval(S.current),v.current=null,S.current=null},[]),N=O.useCallback(X=>{E();let se=Mp(p.current,X);p.current=se.map(ke=>ke.id),r(se),l(0),a(0),d(null),C.current=!1,m(!1),x(Number(X.QUESTION_TIME_SECONDS)||10),f(!1),c(!1),w("playing")},[E]);O.useEffect(()=>{let X=!0;return Op().then(se=>{var ua;if(!X)return;let ke=window.QuizCore.mergeTemplateConfig(Rp,(ua=window.QUIZ_PACK)==null?void 0:ua.config,se),Ai=Pp(ke);Object.entries(Ai).forEach(([Gc,Xc])=>{document.documentElement.style.setProperty(Gc,Xc)}),t(ke),N(ke)}),()=>{var se,ke;X=!1,E(),(ke=(se=window.FootballConfetti)==null?void 0:se.clear)==null||ke.call(se)}},[E,N]);let z=n.length||Number(e==null?void 0:e.ROUND_QUESTIONS)||10,D=((aa=window.QuizCore)==null?void 0:aa.getQuizTimingState({hasStarted:s,screen:h,locked:g}))||{timerRunning:!1,showStartHint:!s&&h==="playing"},$e=O.useCallback(()=>{if(i>=n.length-1){w("result"),Ii("complete");return}l(X=>X+1),d(null),C.current=!1,m(!1),x(Number(e.QUESTION_TIME_SECONDS)||10),f(!1)},[e,i,n.length]),hn=O.useCallback(X=>{if(C.current||g||h!=="playing"||y<=0)return;c(!0),S.current&&window.QuizClock.clearInterval(S.current);let se=n[i],ke=X===se.answer;C.current=!0,m(!0),d(X),f(!1),ke&&a(Ai=>Ai+1),ia(ke?"notification_success":"notification_error"),Ii(ke?"correct":"incorrect"),v.current=window.QuizClock.setTimeout($e,Number(e.FEEDBACK_DELAY_MS)||1100)},[$e,e,g,i,n,h,y]);O.useEffect(()=>{if(!(!e||!D.timerRunning))return S.current&&window.QuizClock.clearInterval(S.current),S.current=window.QuizClock.setInterval(()=>{x(X=>window.QuizCore.tickQuestionTimer(X).secondsLeft)},1e3),()=>{S.current&&window.QuizClock.clearInterval(S.current)}},[e,i,D.timerRunning]),O.useEffect(()=>{!e||!s||h!=="playing"||g||y!==0||C.current||(C.current=!0,S.current&&window.QuizClock.clearInterval(S.current),m(!0),d(null),f(!0),ia("notification_error"),Ii("incorrect"),v.current=window.QuizClock.setTimeout($e,Number(e.FEEDBACK_DELAY_MS)||1100))},[$e,e,s,g,h,y]);let Kc=O.useCallback(()=>{var X,se;ia("light"),Ii("tap"),(se=(X=window.FootballConfetti)==null?void 0:X.clear)==null||se.call(X),N(e)},[e,N]);if(!e||h==="loading")return(0,R.jsx)("div",{className:"loading",children:"\u8AAD\u307F\u8FBC\u307F\u4E2D\u2026"});if(h==="result")return(0,R.jsx)(Dp,{config:e,score:o,totalQuestions:z,onPlayAgain:Kc});let oa=n[i];return oa?(0,R.jsx)(Ap,{config:e,question:oa,questionIndex:i,totalQuestions:z,score:o,selectedAnswer:u,locked:g,secondsLeft:y,timedOut:T,showStartHint:D.showStartHint,onSelect:hn}):(0,R.jsx)("div",{className:"loading",children:"\u8AAD\u307F\u8FBC\u307F\u4E2D\u2026"})}var jp=`/* bundle.css */
@font-face {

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


* {
 box-sizing: border-box; }


html,
body,
#game-root {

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


button {
 font: inherit; }


#game-root {

  position: relative;
  display: grid;
  place-items: center;
  padding:
    var(--safe-top)
    max(32px, env(safe-area-inset-right, 0px))
    var(--safe-bottom)
    max(32px, env(safe-area-inset-left, 0px));
}


#game-root::before,
#game-root::after {

  position: absolute;
  z-index: 0;
  width: min(calc(100% - 64px), 520px);
  height: min(calc(100% - var(--safe-top) - var(--safe-bottom)), 900px);
  content: "";
  pointer-events: none;
}


#game-root::before {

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


#game-root::after {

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
.score-box {
 white-space: nowrap; }


.timer-box {

  min-width: 3ch;
  justify-self: center;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
  text-align: center;
}


.timer-box--urgent {
 color: var(--incorrect); }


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


.feedback--correct:not(:empty) {
 color: var(--correct); }

.feedback--incorrect:not(:empty) {
 color: var(--incorrect); }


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


.choice:nth-child(1) {
 border-radius: 15px 11px 16px 12px / 12px 16px 11px 15px; transform: rotate(-0.25deg); }

.choice:nth-child(2) {
 border-radius: 12px 16px 11px 15px / 15px 11px 16px 12px; transform: rotate(0.2deg); }

.choice:nth-child(3) {
 border-radius: 16px 12px 14px 10px / 11px 15px 12px 16px; transform: rotate(0.18deg); }

.choice:nth-child(4) {
 border-radius: 11px 15px 12px 16px / 16px 12px 15px 11px; transform: rotate(-0.2deg); }


.choice:not(:disabled):active {
 transform: translate(2px, 2px) rotate(0); }

.choice:focus-visible,
.play-again:focus-visible {
 outline: 3px dashed var(--ink); outline-offset: 4px; }

.choice:disabled {
 cursor: default; }


.choice--correct {
 background-color: var(--correct); color: #fffdf5; }

.choice--incorrect {
 background-color: var(--incorrect); color: #fffdf5; text-decoration: line-through 3px; }

.choice--muted {
 background-color: rgba(255, 253, 245, 0.38); color: rgba(23, 23, 20, 0.5); }

.choice__label {
 min-width: 0; overflow-wrap: anywhere; }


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


.result-kicker {
 position: relative; padding-bottom: 8px; border-bottom: 2px solid transparent; font-size: clamp(0.7rem, 2.7cqi, 0.9rem); font-weight: 600; letter-spacing: 0.08em; }

.result-kicker::after {
 position: absolute; right: 0; bottom: 0; left: 0; height: 8px; background: var(--line-hand) center / 100% 100% no-repeat; content: ""; }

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

.result-score {
 position: relative; min-width: min(100%, 290px); padding: 4px 16px; font-family: var(--font-display); font-size: clamp(4.3rem, 18cqi, 6.5rem); letter-spacing: 0.04em; line-height: 1; }

.result-score::before,
.result-score::after {
 display: none; }

.result-score span {
 color: var(--muted-ink); font-size: 0.42em; }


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


.play-again:active {
 transform: translate(3px, 3px); box-shadow: 2px 2px 0 var(--paper-blue); }


/* Centered sticky-note stack */
:root {

  --frame-choice-bold: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M3.4 8 C19 4.8 34 6.2 49 5.4 C66 4.5 82 6 97 6.8 C97.7 34 96.6 62 97.2 92 C79 95.2 64 93.5 49 94.3 C31 95.6 17 93.6 3.1 94 C2.4 65 3.8 38 3.4 8 Z' fill='none' stroke='%23171714' stroke-width='2.6' vector-effect='non-scaling-stroke' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  --fill-choice: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M3.4 8 C19 4.8 34 6.2 49 5.4 C66 4.5 82 6 97 6.8 C97.7 34 96.6 62 97.2 92 C79 95.2 64 93.5 49 94.3 C31 95.6 17 93.6 3.1 94 C2.4 65 3.8 38 3.4 8 Z' fill='%23000'/%3E%3C/svg%3E");
}


#game-root {

  padding:
    var(--safe-top)
    max(25px, env(safe-area-inset-right, 0px))
    var(--safe-bottom)
    max(25px, env(safe-area-inset-left, 0px));
}


#game-root::before,
#game-root::after,
.game-screen::before,
.game-screen::after {
 display: none; }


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


.sticky-layer--far {
 z-index: 1; }

.sticky-layer--near {
 z-index: 2; }

.sticky-note {
 z-index: 3; }


.sticky-layer--yellow,
.sticky-note--yellow {
 background-color: var(--paper); }


.sticky-layer--green,
.sticky-note--green {
 background-color: var(--paper-green); }


.sticky-layer--purple,
.sticky-note--purple {
 background-color: var(--paper-purple); }


.sticky-note {

  display: grid;
  min-width: 0;
  min-height: 0;
  grid-template-rows: auto auto minmax(0, 1fr) auto;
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

  grid-row: 3;
  display: grid;
  min-height: 0;
  grid-template-rows: minmax(0, 1fr) minmax(30px, auto);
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
.sticky-note .question-card::after {
 display: none; }


.sticky-note .flag-stage {

  min-height: 0;
}


.sticky-note .question-visual {

  font-size: clamp(72px, min(27cqi, 18cqh), 132px);
  filter: drop-shadow(0 5px 5px rgba(23, 23, 20, 0.12));
  transform: translateY(clamp(7px, 1.5cqh, 12px)) rotate(-0.5deg) scaleX(1.08);
}


.sticky-note .feedback {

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

  border-radius: 0;
  background: transparent;
  filter: none;
  transform: rotate(-0.35deg);
}


.sticky-note .feedback:not(:empty)::before {
 display: none; }


.sticky-note .choices {

  grid-row: 4;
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


.sticky-note .choice__mark {
 font-family: var(--font-options); }


.sticky-note .choice::before {

  z-index: 2;
  background: var(--frame-choice-bold) center / 100% 100% no-repeat;
}


.sticky-note .choice__label,
.sticky-note .choice__mark {

  position: relative;
  z-index: 3;
}


.sticky-note .choice:nth-child(1) {
 transform: rotate(-0.35deg); }

.sticky-note .choice:nth-child(2) {
 transform: rotate(0.28deg); }

.sticky-note .choice:nth-child(3) {
 transform: rotate(0.24deg); }

.sticky-note .choice:nth-child(4) {
 transform: rotate(-0.3deg); }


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


.sticky-note .choice--muted {
 --choice-feedback-fill: color-mix(in srgb, var(--paper-white) 76%, transparent); background-color: transparent; color: rgba(23, 23, 20, 0.42); }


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
.result-card::after {
 display: none; }


/* Shared viewport-based size keeps HUD, note and guidance text identical. */
.result-kicker {
 font-size: var(--font-ui-size); }

.result-card h1 {
 font-size: clamp(38px, min(10vw, 6.6vh), 56px); }

.result-score {
 font-size: clamp(80px, min(22vw, 14vh), 120px); }

.play-again {
 font-size: var(--font-ui-size); }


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

  0% {
 opacity: 0.44; transform: translate(30%, 30%) scale(0.72); }

  35% {
 opacity: 0.92; transform: translate(6%, 6%) scale(1.12) rotate(-7deg); }

  100% {
 opacity: 0.12; transform: translate(-18%, -18%) scale(1.5) rotate(-14deg); }

}


@keyframes paper-enter {

  from {
 opacity: 0; transform: translateY(18px) rotate(0.8deg); }

  to {
 opacity: 1; transform: translateY(0) rotate(0); }

}


@keyframes subject-in {

  from {
 opacity: 0; transform: translateY(12px) rotate(-4deg) scale(0.88, 0.82); }

  to {
 opacity: 1; transform: translateY(0) rotate(-1.5deg) scale(1.13, 1); }

}


@keyframes stamp-in {

  from {
 opacity: 0; transform: rotate(-3deg) scale(1.14); }

  to {
 opacity: 1; transform: rotate(-0.7deg) scale(1); }

}


@media (max-width: 390px) {

  #game-root {
 padding-inline: max(25px, env(safe-area-inset-left, 0px)); }

  .game-screen {
 padding-inline: 0; }

  .paper-head h1 {
 font-size: clamp(1.85rem, 9cqi, 2.6rem); }

  .choice {
 padding-inline: 8px; }

}


@media (max-height: 690px) {

  #game-root {
 padding-block: var(--safe-top) var(--safe-bottom); }

  .game-screen {
 gap: 0; padding-block: 0; }

  .paper-head {
 padding-bottom: 6px; }

  .paper-head h1 {
 font-size: clamp(1.75rem, min(7.5cqi, 5cqh), 2.4rem); }

  .question-card {
 min-height: 88px; padding-block: 5px; }

  .sticky-note .question-card {
 min-height: 0; padding: 0; }

  .question-visual {
 font-size: clamp(64px, min(27cqi, 16cqh), 116px); }

  .choice {
 min-height: 48px; padding-block: 7px; }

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



    html, body, #game-root {
 width: 100%; height: 100%; margin: 0; overflow: hidden; }

    body {
 -webkit-tap-highlight-color: transparent; }

  
@font-face{
font-family:FloraJP;src:url("./assets/flora-jp.woff");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}
body,button,input,textarea,select{
font-family:FloraJP,system-ui,sans-serif}
h1,h2,h3{
font-family:FloraJP,system-ui,sans-serif}
html[lang=ja]{
line-break:strict}
`,Up='<div id="game-root"></div>',Yc={\u4E16\u754C\u306E\u56FD\u65D7\u30AF\u30A4\u30BA:"GAME_TITLE"};function Qp(e,t){let n=r=>t[Yc[r]]??r;for(let r of e.querySelectorAll("*")){for(let i of["aria-label","alt","title","placeholder"])r.hasAttribute(i)&&r.setAttribute(i,n(r.getAttribute(i)));for(let i of r.childNodes)i.nodeType===Node.TEXT_NODE&&Yc[i.data.trim()]&&(i.data=n(i.data.trim()))}}async function Vp(e,t){let n=Object.fromEntries((t.texts||[]).map(i=>[i.id,i.value]));for(let[i,l]of Object.entries({lang:"ja"}))document.documentElement.setAttribute(i,l);for(let[i,l]of Object.entries({}))document.body.setAttribute(i,l);document.title=n.GAME_TITLE||"\u4E16\u754C\u306E\u56FD\u65D7\u30AF\u30A4\u30BA",e.setAttribute("aria-label",document.title);let r=document.createElement("style");r.textContent=jp,e.appendChild(r),Np(e,Up),Qp(e,n),function(){let l={};(function(a,u){let d=u();a&&(a.QuizCore=d)})(typeof globalThis<"u"?globalThis:this,function(){function a(f,s){let c=[...f];for(let p=c.length-1;p>0;p-=1){let v=Math.floor(s()*(p+1));[c[p],c[v]]=[c[v],c[p]]}return c}function u(f){if(!Array.isArray(f)||f.length===0)throw new Error("Question pack must contain at least one question.");let s=new Set;f.forEach(c=>{if(!c||typeof c.id!="string"||!c.id.trim())throw new Error("Every question must have a non-empty id.");if(s.has(c.id))throw new Error(`Duplicate question id: ${c.id}`);if(s.add(c.id),!Array.isArray(c.choices)||c.choices.length<2)throw new Error(`\u554F\u984C ${c.id} must have at least two choices.`);if(!c.choices.includes(c.answer))throw new Error(`\u554F\u984C ${c.id}: answer must appear in choices.`)})}function d(f,s={}){u(f);let c=s.random||Math.random,p=s.mix||{easy:4,medium:4,hard:2},v=Number(s.count)||Object.values(p).reduce((E,N)=>E+N,0),S=new Set(s.previousIds||[]),C=[];if(Object.entries(p).forEach(([E,N])=>{let z=f.filter(hn=>hn.difficulty===E),D=z.filter(hn=>!S.has(hn.id)),$e=D.length>=N?D:z;if($e.length<N)throw new Error(`Not enough ${E} questions to create a round.`);C.push(...a($e,c).slice(0,N))}),C.length!==v)throw new Error(`Difficulty mix must add up to ${v} questions.`);return a(C,c).map(E=>({...E,displayChoices:a(E.choices,c)}))}function g(f,s,c){return f===s?c.perfect:f>=s*.6?c.great:c.good}function m(f){let s=Math.max(0,Math.ceil(Number(f)||0)),c=Math.max(0,s-1);return{secondsLeft:c,timedOut:c===0}}function h({hasStarted:f,screen:s,locked:c}){let p=s==="playing";return{timerRunning:!!(f&&p&&!c),showStartHint:!!(!f&&p)}}function w(f){let s=Math.max(0,Math.floor(Number(f)||0)),c=["yellow","green","purple"],p=[-.6,.45,-.35,.7,-.45,.3],v=s%2===0;return[{color:c[s%c.length],rotation:p[s%p.length],x:0,y:0},{color:c[(s+1)%c.length],rotation:v?2.4:-2.6,x:v?-9:10,y:v?8:9},{color:c[(s+2)%c.length],rotation:v?-2.8:2.9,x:v?10:-8,y:v?14:15}]}function y(f={},s={},c={}){return{...f,...s,...c}}function x(f={}){let s={};return["tweaks","texts","images","mentions","motions"].forEach(c=>{(f[c]||[]).forEach(p=>{!p||!p.id||Object.prototype.hasOwnProperty.call(p,"default")&&p.value===p.default||(s[p.id]=p.value??p.path)})}),s}function T(f={},s={}){let c={background:"#f4efe5",cardPrimary:"#f4d942",cardSecondary:"#61c98a",cardTertiary:"#c38be8",option:"#fffdf5",text:"#171714",accent:"#3d79cf",correct:"#0b6f3c",incorrect:"#b92f29"},p=S=>typeof S=="string"&&/^#[0-9a-f]{3,4}(?:[0-9a-f]{3,4})?$/i.test(S.trim()),v=(S,C)=>{let E=f[S];if(p(E))return E.trim();let N=s[C];return p(N)?N.trim():c[C]};return{"--desk":v("COLOR_BACKGROUND","background"),"--paper":v("COLOR_CARD_PRIMARY","cardPrimary"),"--paper-green":v("COLOR_CARD_SECONDARY","cardSecondary"),"--paper-purple":v("COLOR_CARD_TERTIARY","cardTertiary"),"--paper-white":v("COLOR_OPTION","option"),"--ink":v("COLOR_TEXT","text"),"--paper-blue":v("COLOR_ACCENT","accent"),"--correct":v("COLOR_CORRECT","correct"),"--incorrect":v("COLOR_INCORRECT","incorrect")}}return{buildRound:d,extractReplacementValues:x,getStickyStack:w,getEvaluation:g,getQuizTimingState:h,mergeTemplateConfig:y,resolveThemeVariables:T,tickQuestionTimer:m}})}(),function(){window.QUIZ_PACK={id:"world-flags",config:{GAME_TITLE:"\u4E16\u754C\u306E\u56FD\u65D7\u30AF\u30A4\u30BA",QUESTION_PROMPT:"",TXT_START_HINT:"\u7B54\u3048\u3092\u30BF\u30C3\u30D7\u3057\u3066\u30B9\u30BF\u30FC\u30C8",TXT_SCORE:"\u30B9\u30B3\u30A2",MSG_CORRECT:"\u6B63\u89E3\uFF01",MSG_INCORRECT:"\u6B63\u89E3\u306F",BTN_PLAY_AGAIN:"\u3082\u3046\u4E00\u5EA6",EVAL_PERFECT:"\u56FD\u65D7\u535A\u58EB\uFF01",EVAL_GREAT:"\u304A\u898B\u4E8B\uFF01",EVAL_GOOD:"\u3082\u3063\u3068\u6311\u6226\u3057\u3088\u3046\uFF01",RESULT_KICKER:"\u7D50\u679C",ROUND_QUESTIONS:10},theme:{background:"#f4efe5",cardPrimary:"#f4d942",cardSecondary:"#61c98a",cardTertiary:"#c38be8",option:"#fffdf5",text:"#171714",accent:"#3d79cf",correct:"#0b6f3c",incorrect:"#b92f29"},mix:{easy:4,medium:4,hard:2},questions:[{id:"jp",difficulty:"easy",visual:"\u{1F1EF}\u{1F1F5}",visualLabel:"\u65E5\u672C\u306E\u56FD\u65D7",answer:"\u65E5\u672C",choices:["\u65E5\u672C","\u30D0\u30F3\u30B0\u30E9\u30C7\u30B7\u30E5","\u30D1\u30E9\u30AA","\u97D3\u56FD"]},{id:"cn",difficulty:"easy",visual:"\u{1F1E8}\u{1F1F3}",visualLabel:"\u4E2D\u56FD\u306E\u56FD\u65D7",answer:"\u4E2D\u56FD",choices:["\u4E2D\u56FD","\u30D9\u30C8\u30CA\u30E0","\u30E2\u30ED\u30C3\u30B3","\u30C8\u30EB\u30B3"]},{id:"in",difficulty:"easy",visual:"\u{1F1EE}\u{1F1F3}",visualLabel:"\u30A4\u30F3\u30C9\u306E\u56FD\u65D7",answer:"\u30A4\u30F3\u30C9",choices:["\u30A4\u30F3\u30C9","\u30CB\u30B8\u30A7\u30FC\u30EB","\u30A2\u30A4\u30EB\u30E9\u30F3\u30C9","\u30B3\u30FC\u30C8\u30B8\u30DC\u30EF\u30FC\u30EB"]},{id:"kr",difficulty:"easy",visual:"\u{1F1F0}\u{1F1F7}",visualLabel:"\u97D3\u56FD\u306E\u56FD\u65D7",answer:"\u97D3\u56FD",choices:["\u97D3\u56FD","\u65E5\u672C","\u4E2D\u56FD","\u30D0\u30F3\u30B0\u30E9\u30C7\u30B7\u30E5"]},{id:"gb",difficulty:"easy",visual:"\u{1F1EC}\u{1F1E7}",visualLabel:"\u30A4\u30AE\u30EA\u30B9\u306E\u56FD\u65D7",answer:"\u30A4\u30AE\u30EA\u30B9",choices:["\u30A4\u30AE\u30EA\u30B9","\u30AA\u30FC\u30B9\u30C8\u30E9\u30EA\u30A2","\u30CB\u30E5\u30FC\u30B8\u30FC\u30E9\u30F3\u30C9","\u30D5\u30A3\u30B8\u30FC"]},{id:"fr",difficulty:"easy",visual:"\u{1F1EB}\u{1F1F7}",visualLabel:"\u30D5\u30E9\u30F3\u30B9\u306E\u56FD\u65D7",answer:"\u30D5\u30E9\u30F3\u30B9",choices:["\u30D5\u30E9\u30F3\u30B9","\u30AA\u30E9\u30F3\u30C0","\u30ED\u30B7\u30A2","\u30A4\u30BF\u30EA\u30A2"]},{id:"de",difficulty:"easy",visual:"\u{1F1E9}\u{1F1EA}",visualLabel:"\u30C9\u30A4\u30C4\u306E\u56FD\u65D7",answer:"\u30C9\u30A4\u30C4",choices:["\u30C9\u30A4\u30C4","\u30D9\u30EB\u30AE\u30FC","\u30B9\u30DA\u30A4\u30F3","\u30AA\u30FC\u30B9\u30C8\u30EA\u30A2"]},{id:"it",difficulty:"easy",visual:"\u{1F1EE}\u{1F1F9}",visualLabel:"\u30A4\u30BF\u30EA\u30A2\u306E\u56FD\u65D7",answer:"\u30A4\u30BF\u30EA\u30A2",choices:["\u30A4\u30BF\u30EA\u30A2","\u30A2\u30A4\u30EB\u30E9\u30F3\u30C9","\u30E1\u30AD\u30B7\u30B3","\u30CF\u30F3\u30AC\u30EA\u30FC"]},{id:"es",difficulty:"easy",visual:"\u{1F1EA}\u{1F1F8}",visualLabel:"\u30B9\u30DA\u30A4\u30F3\u306E\u56FD\u65D7",answer:"\u30B9\u30DA\u30A4\u30F3",choices:["\u30B9\u30DA\u30A4\u30F3","\u30DD\u30EB\u30C8\u30AC\u30EB","\u30DC\u30EA\u30D3\u30A2","\u30A8\u30AF\u30A2\u30C9\u30EB"]},{id:"us",difficulty:"easy",visual:"\u{1F1FA}\u{1F1F8}",visualLabel:"\u30A2\u30E1\u30EA\u30AB\u306E\u56FD\u65D7",answer:"\u30A2\u30E1\u30EA\u30AB",choices:["\u30A2\u30E1\u30EA\u30AB","\u30EA\u30D9\u30EA\u30A2","\u30DE\u30EC\u30FC\u30B7\u30A2","\u30C1\u30EA"]},{id:"ca",difficulty:"easy",visual:"\u{1F1E8}\u{1F1E6}",visualLabel:"\u30AB\u30CA\u30C0\u306E\u56FD\u65D7",answer:"\u30AB\u30CA\u30C0",choices:["\u30AB\u30CA\u30C0","\u30DA\u30EB\u30FC","\u30EC\u30D0\u30CE\u30F3","\u30AA\u30FC\u30B9\u30C8\u30EA\u30A2"]},{id:"br",difficulty:"easy",visual:"\u{1F1E7}\u{1F1F7}",visualLabel:"\u30D6\u30E9\u30B8\u30EB\u306E\u56FD\u65D7",answer:"\u30D6\u30E9\u30B8\u30EB",choices:["\u30D6\u30E9\u30B8\u30EB","\u30A2\u30EB\u30BC\u30F3\u30C1\u30F3","\u30B3\u30ED\u30F3\u30D3\u30A2","\u30DD\u30EB\u30C8\u30AC\u30EB"]},{id:"th",difficulty:"medium",visual:"\u{1F1F9}\u{1F1ED}",visualLabel:"\u30BF\u30A4\u306E\u56FD\u65D7",answer:"\u30BF\u30A4",choices:["\u30BF\u30A4","\u30B3\u30B9\u30BF\u30EA\u30AB","\u5317\u671D\u9BAE","\u30AA\u30E9\u30F3\u30C0"]},{id:"vn",difficulty:"medium",visual:"\u{1F1FB}\u{1F1F3}",visualLabel:"\u30D9\u30C8\u30CA\u30E0\u306E\u56FD\u65D7",answer:"\u30D9\u30C8\u30CA\u30E0",choices:["\u30D9\u30C8\u30CA\u30E0","\u4E2D\u56FD","\u30E2\u30ED\u30C3\u30B3","\u30BD\u30DE\u30EA\u30A2"]},{id:"id",difficulty:"medium",visual:"\u{1F1EE}\u{1F1E9}",visualLabel:"\u30A4\u30F3\u30C9\u30CD\u30B7\u30A2\u306E\u56FD\u65D7",answer:"\u30A4\u30F3\u30C9\u30CD\u30B7\u30A2",choices:["\u30A4\u30F3\u30C9\u30CD\u30B7\u30A2","\u30E2\u30CA\u30B3","\u30DD\u30FC\u30E9\u30F3\u30C9","\u30B7\u30F3\u30AC\u30DD\u30FC\u30EB"]},{id:"sg",difficulty:"medium",visual:"\u{1F1F8}\u{1F1EC}",visualLabel:"\u30B7\u30F3\u30AC\u30DD\u30FC\u30EB\u306E\u56FD\u65D7",answer:"\u30B7\u30F3\u30AC\u30DD\u30FC\u30EB",choices:["\u30B7\u30F3\u30AC\u30DD\u30FC\u30EB","\u30A4\u30F3\u30C9\u30CD\u30B7\u30A2","\u30E2\u30CA\u30B3","\u30C8\u30EB\u30B3"]},{id:"se",difficulty:"medium",visual:"\u{1F1F8}\u{1F1EA}",visualLabel:"\u30B9\u30A6\u30A7\u30FC\u30C7\u30F3\u306E\u56FD\u65D7",answer:"\u30B9\u30A6\u30A7\u30FC\u30C7\u30F3",choices:["\u30B9\u30A6\u30A7\u30FC\u30C7\u30F3","\u30D5\u30A3\u30F3\u30E9\u30F3\u30C9","\u30CE\u30EB\u30A6\u30A7\u30FC","\u30C7\u30F3\u30DE\u30FC\u30AF"]},{id:"no",difficulty:"medium",visual:"\u{1F1F3}\u{1F1F4}",visualLabel:"\u30CE\u30EB\u30A6\u30A7\u30FC\u306E\u56FD\u65D7",answer:"\u30CE\u30EB\u30A6\u30A7\u30FC",choices:["\u30CE\u30EB\u30A6\u30A7\u30FC","\u30A2\u30A4\u30B9\u30E9\u30F3\u30C9","\u30C7\u30F3\u30DE\u30FC\u30AF","\u30D5\u30A3\u30F3\u30E9\u30F3\u30C9"]},{id:"ch",difficulty:"medium",visual:"\u{1F1E8}\u{1F1ED}",visualLabel:"\u30B9\u30A4\u30B9\u306E\u56FD\u65D7",answer:"\u30B9\u30A4\u30B9",choices:["\u30B9\u30A4\u30B9","\u30C7\u30F3\u30DE\u30FC\u30AF","\u30B8\u30E7\u30FC\u30B8\u30A2","\u30C8\u30F3\u30AC"]},{id:"nl",difficulty:"medium",visual:"\u{1F1F3}\u{1F1F1}",visualLabel:"\u30AA\u30E9\u30F3\u30C0\u306E\u56FD\u65D7",answer:"\u30AA\u30E9\u30F3\u30C0",choices:["\u30AA\u30E9\u30F3\u30C0","\u30D5\u30E9\u30F3\u30B9","\u30ED\u30B7\u30A2","\u30EB\u30AF\u30BB\u30F3\u30D6\u30EB\u30AF"]},{id:"za",difficulty:"medium",visual:"\u{1F1FF}\u{1F1E6}",visualLabel:"\u5357\u30A2\u30D5\u30EA\u30AB\u306E\u56FD\u65D7",answer:"\u5357\u30A2\u30D5\u30EA\u30AB",choices:["\u5357\u30A2\u30D5\u30EA\u30AB","\u30D0\u30CC\u30A2\u30C4","\u30CA\u30DF\u30D3\u30A2","\u30B8\u30F3\u30D0\u30D6\u30A8"]},{id:"ma",difficulty:"medium",visual:"\u{1F1F2}\u{1F1E6}",visualLabel:"\u30E2\u30ED\u30C3\u30B3\u306E\u56FD\u65D7",answer:"\u30E2\u30ED\u30C3\u30B3",choices:["\u30E2\u30ED\u30C3\u30B3","\u30D9\u30C8\u30CA\u30E0","\u30C8\u30EB\u30B3","\u30C1\u30E5\u30CB\u30B8\u30A2"]},{id:"au",difficulty:"medium",visual:"\u{1F1E6}\u{1F1FA}",visualLabel:"\u30AA\u30FC\u30B9\u30C8\u30E9\u30EA\u30A2\u306E\u56FD\u65D7",answer:"\u30AA\u30FC\u30B9\u30C8\u30E9\u30EA\u30A2",choices:["\u30AA\u30FC\u30B9\u30C8\u30E9\u30EA\u30A2","\u30CB\u30E5\u30FC\u30B8\u30FC\u30E9\u30F3\u30C9","\u30A4\u30AE\u30EA\u30B9","\u30D5\u30A3\u30B8\u30FC"]},{id:"nz",difficulty:"medium",visual:"\u{1F1F3}\u{1F1FF}",visualLabel:"\u30CB\u30E5\u30FC\u30B8\u30FC\u30E9\u30F3\u30C9\u306E\u56FD\u65D7",answer:"\u30CB\u30E5\u30FC\u30B8\u30FC\u30E9\u30F3\u30C9",choices:["\u30CB\u30E5\u30FC\u30B8\u30FC\u30E9\u30F3\u30C9","\u30AA\u30FC\u30B9\u30C8\u30E9\u30EA\u30A2","\u30D5\u30A3\u30B8\u30FC","\u30C4\u30D0\u30EB"]},{id:"ph",difficulty:"hard",visual:"\u{1F1F5}\u{1F1ED}",visualLabel:"\u30D5\u30A3\u30EA\u30D4\u30F3\u306E\u56FD\u65D7",answer:"\u30D5\u30A3\u30EA\u30D4\u30F3",choices:["\u30D5\u30A3\u30EA\u30D4\u30F3","\u30C1\u30A7\u30B3","\u30AD\u30E5\u30FC\u30D0","\u30B8\u30D6\u30C1"]},{id:"bd",difficulty:"hard",visual:"\u{1F1E7}\u{1F1E9}",visualLabel:"\u30D0\u30F3\u30B0\u30E9\u30C7\u30B7\u30E5\u306E\u56FD\u65D7",answer:"\u30D0\u30F3\u30B0\u30E9\u30C7\u30B7\u30E5",choices:["\u30D0\u30F3\u30B0\u30E9\u30C7\u30B7\u30E5","\u65E5\u672C","\u30D1\u30E9\u30AA","\u30E9\u30AA\u30B9"]},{id:"ci",difficulty:"hard",visual:"\u{1F1E8}\u{1F1EE}",visualLabel:"\u30B3\u30FC\u30C8\u30B8\u30DC\u30EF\u30FC\u30EB\u306E\u56FD\u65D7",answer:"\u30B3\u30FC\u30C8\u30B8\u30DC\u30EF\u30FC\u30EB",choices:["\u30B3\u30FC\u30C8\u30B8\u30DC\u30EF\u30FC\u30EB","\u30A2\u30A4\u30EB\u30E9\u30F3\u30C9","\u30A4\u30BF\u30EA\u30A2","\u30A4\u30F3\u30C9"]},{id:"uy",difficulty:"hard",visual:"\u{1F1FA}\u{1F1FE}",visualLabel:"\u30A6\u30EB\u30B0\u30A2\u30A4\u306E\u56FD\u65D7",answer:"\u30A6\u30EB\u30B0\u30A2\u30A4",choices:["\u30A6\u30EB\u30B0\u30A2\u30A4","\u30A2\u30EB\u30BC\u30F3\u30C1\u30F3","\u30DB\u30F3\u30B8\u30E5\u30E9\u30B9","\u30A8\u30EB\u30B5\u30EB\u30D0\u30C9\u30EB"]},{id:"pg",difficulty:"hard",visual:"\u{1F1F5}\u{1F1EC}",visualLabel:"\u30D1\u30D7\u30A2\u30CB\u30E5\u30FC\u30AE\u30CB\u30A2\u306E\u56FD\u65D7",answer:"\u30D1\u30D7\u30A2\u30CB\u30E5\u30FC\u30AE\u30CB\u30A2",choices:["\u30D1\u30D7\u30A2\u30CB\u30E5\u30FC\u30AE\u30CB\u30A2","\u30AD\u30EA\u30D0\u30B9","\u30D0\u30CC\u30A2\u30C4","\u30BD\u30ED\u30E2\u30F3\u8AF8\u5CF6"]},{id:"ki",difficulty:"hard",visual:"\u{1F1F0}\u{1F1EE}",visualLabel:"\u30AD\u30EA\u30D0\u30B9\u306E\u56FD\u65D7",answer:"\u30AD\u30EA\u30D0\u30B9",choices:["\u30AD\u30EA\u30D0\u30B9","\u30D5\u30A3\u30B8\u30FC","\u30C4\u30D0\u30EB","\u30D1\u30E9\u30AA"]}]}}(),function(){(()=>{function l(a,u){return Number.isFinite(a)&&Number.isFinite(u)&&u>0&&a/u>=.9}function o(a,u){let d=()=>{};if(!l(a,u)||matchMedia("(prefers-reduced-motion: reduce)").matches||document.hidden)return d;let g=document.createElement("canvas");g.setAttribute("aria-hidden","true"),g.style.cssText="position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:20";let m=g.getContext("2d");if(!m)return d;let h=innerWidth,w=innerHeight,y=Math.min(devicePixelRatio||1,2);g.width=h*y,g.height=w*y,m.scale(y,y);let x=["#ffe25e","#f66b7e","#7fd5ed","#fffbea","#aa8ae7"],T=Array.from({length:64},(S,C)=>{let E=C%2?1:-1;return{x:E<0?-16:h+16,y:w*.65,vx:-E*h*(.3+Math.random()*.32),vy:-w*(.65+Math.random()*.25),delay:Math.random()*.16,size:6+Math.random()*6,spin:(Math.random()-.5)*10,angle:Math.random()*6,color:x[C%x.length]}});e.append(g);let f=0,s=!1,c=performance.now();function p(){s||(s=!0,cancelAnimationFrame(f),g.remove(),removeEventListener("resize",p),document.removeEventListener("visibilitychange",p))}function v(S){var N;let C=(S-c)/1e3;if(C>=.66){p();return}m.clearRect(0,0,h,w);let E=(N=document.querySelector(".result-card"))==null?void 0:N.getBoundingClientRect();for(let z of T){let D=C-z.delay;D<0||D>=.5||(m.save(),E&&(m.beginPath(),m.rect(0,0,h,w),m.rect(E.left+18,E.top+18,E.width-36,E.height-36),m.clip("evenodd")),m.translate(z.x+z.vx*D,z.y+z.vy*D+w*.625*D*D),m.rotate(z.angle+z.spin*D),m.scale(1,.3+.7*Math.cos(D*11+z.angle)),m.globalAlpha=Math.min(1,(.5-D)/.22),m.fillStyle=z.color,m.fillRect(-z.size/2,-z.size/4,z.size,z.size/2),m.restore())}f=requestAnimationFrame(v)}return addEventListener("resize",p),document.addEventListener("visibilitychange",p),f=requestAnimationFrame(v),p}window.FootballConfetti={eligible:l,show:o}})()}(),function(){(function(l){"use strict";let o=l.document,a=new Map,u=0,d=!0,g=!1,m=null;try{m=l.frameElement}catch{}let h=()=>l.performance.now(),w=()=>!g&&!o.hidden&&!(m&&m.inert);function y(c){!d||!a.has(c.id)||(c.due=h()+c.remaining,c.native=l.setTimeout(()=>{c.native=null,x(),!(!d||!a.has(c.id))&&(c.repeat||a.delete(c.id),c.callback(),c.repeat&&a.has(c.id)&&(c.remaining=c.delay,y(c)))},c.remaining))}function x(){let c=w();if(c!==d){d=c,o.documentElement.dataset.quizPaused=String(!d);for(let p of a.values())d?y(p):(p.remaining=Math.max(0,p.due-h()),p.native!==null&&l.clearTimeout(p.native),p.native=null)}}function T(c,p,v){x();let S=Math.max(0,Number(p)||0),C={id:++u,callback:c,delay:S,remaining:S,repeat:v,native:null,due:h()+S};return a.set(C.id,C),y(C),C.id}function f(c){let p=a.get(c);p&&(p.native!==null&&l.clearTimeout(p.native),a.delete(c))}Object.defineProperty(l,"QuizClock",{value:Object.freeze({setTimeout:(c,p)=>T(c,p,!1),setInterval:(c,p)=>T(c,p,!0),clearTimeout:f,clearInterval:f})}),m&&new l.MutationObserver(x).observe(m,{attributes:!0,attributeFilter:["inert"]}),o.addEventListener("visibilitychange",x),l.addEventListener("pagehide",()=>{g=!0,x()}),l.addEventListener("pageshow",()=>{g=!1,x()});let s=o.createElement("style");s.textContent='[data-quiz-paused="true"] #root *, [data-quiz-paused="true"] #root *::before, [data-quiz-paused="true"] #root *::after {animation-play-state:paused!important}',o.head.appendChild(s),x()})(window)}(),la.createRoot(document.getElementById("game-root")).render((0,R.jsx)(Fp,{})),function(){(()=>{"use strict";let l=new URLSearchParams(location.search),o=l.get("psession"),a=!1,u=null;try{u=window.frameElement,a=parent!==window&&new URL(document.referrer).origin===location.origin&&l.getAll("phost").length===1&&l.get("phost")==="1"&&l.getAll("psession").length===1&&/^[a-f0-9]{32}$/.test(o||"")}catch{}let d=!1,g=!1,m=!1,h=null,w=()=>a?!d||!g:!!(u!=null&&u.inert),y=f=>parent.postMessage({channel:"playable-host",version:1,session:o,type:f,capabilities:["activity-v1"],phase:w()?"idle":"playing"},location.origin);function x(){var p;let f=document.getElementById("game-root"),s=f==null?void 0:f.querySelector(".sticky-stage");if(!s)return;if(!h){h=document.createElement("section"),h.id="quiz-standby",h.setAttribute("aria-label",(document.documentElement.lang==="it","\u56FD\u65D7\u30AF\u30A4\u30BA\u306E\u30D7\u30EC\u30D3\u30E5\u30FC"));let v=s.cloneNode(!0);v.querySelectorAll(".feedback,.question-copy").forEach(S=>S.remove()),v.querySelectorAll("[id]").forEach(S=>S.removeAttribute("id")),v.querySelectorAll("button").forEach(S=>{S.tabIndex=-1,S.setAttribute("aria-hidden","true")}),(p=v.querySelector(".question-card"))==null||p.classList.remove("question-card--intro"),h.append(v),e.append(h)}let c=w();h.hidden=!c,f.style.visibility=c?"hidden":"",f.inert=c,document.documentElement.dataset.quizStandby=String(c),m||(m=!0,a&&y("ready"))}let T=document.createElement("style");T.textContent="#quiz-standby{position:absolute;inset:0;display:grid;place-items:center;pointer-events:none;overflow:hidden}#quiz-standby[hidden]{display:none}#quiz-standby .sticky-stage{width:min(calc(100vw - 60px),70vh,520px);height:auto;aspect-ratio:1;transform:translateY(-16px);animation:quiz-paper-idle 4.2s ease-in-out infinite}#quiz-standby .question-card{transform:none!important;opacity:1!important;animation:none!important}#quiz-standby .question-visual{opacity:1!important;transform:none!important;animation:none!important}@keyframes quiz-paper-idle{0%,100%{transform:translateY(-16px) rotate(-2deg)}50%{transform:translateY(-23px) rotate(2deg)}}@media(prefers-reduced-motion:reduce){#quiz-standby .sticky-stage{animation:none}}",document.head.append(T),new MutationObserver(x).observe(document.getElementById("game-root"),{childList:!0,subtree:!0}),u&&new MutationObserver(x).observe(u,{attributes:!0,attributeFilter:["inert"]}),addEventListener("message",f=>{let s=f.data;!a||f.source!==parent||f.origin!==location.origin||(s==null?void 0:s.channel)!=="playable-host"||s.version!==1||s.session!==o||(s.type==="activity"&&typeof s.active=="boolean"&&(g=s.active,x()),s.type==="init"&&(x(),m&&y("ready")),s.type==="start"&&["tap-to-play","original-view"].includes(s.reason)&&(d=!0,g=!0,x(),m&&y("started")))}),x()})()}()}function Bp(){let e=O.useRef(null);return O.useLayoutEffect(()=>{let t=!0;return fetch("./game.config.json",{cache:"no-store"}).then(n=>n.json()).then(n=>{if(t)return Vp(e.current,n)}).catch(n=>{t&&(console.error(n),e.current.textContent="\u30B2\u30FC\u30E0\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093\u3067\u3057\u305F\u3002")}),()=>{t=!1}},[]),(0,R.jsx)("div",{className:"game-scene-root",ref:e,style:{display:"contents"}})}la.createRoot(document.getElementById("root")).render((0,R.jsx)(Bp,{}));})();
