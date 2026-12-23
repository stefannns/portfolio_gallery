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

(()=>{var fd=Object.create;var vs=Object.defineProperty;var dd=Object.getOwnPropertyDescriptor;var pd=Object.getOwnPropertyNames;var md=Object.getPrototypeOf,hd=Object.prototype.hasOwnProperty;var kt=(e,t)=>()=>(t||e((t={exports:{}}).exports,t),t.exports);var gd=(e,t,n,r)=>{if(t&&typeof t=="object"||typeof t=="function")for(let l of pd(t))!hd.call(e,l)&&l!==n&&vs(e,l,{get:()=>t[l],enumerable:!(r=dd(t,l))||r.enumerable});return e};var qr=(e,t,n)=>(n=e!=null?fd(md(e)):{},gd(t||!e||!e.__esModule?vs(n,"default",{value:e,enumerable:!0}):n,e));var zs=kt(D=>{"use strict";var er=Symbol.for("react.element"),vd=Symbol.for("react.portal"),yd=Symbol.for("react.fragment"),wd=Symbol.for("react.strict_mode"),xd=Symbol.for("react.profiler"),kd=Symbol.for("react.provider"),Sd=Symbol.for("react.context"),Ed=Symbol.for("react.forward_ref"),Cd=Symbol.for("react.suspense"),_d=Symbol.for("react.memo"),Nd=Symbol.for("react.lazy"),ys=Symbol.iterator;function Td(e){return e===null||typeof e!="object"?null:(e=ys&&e[ys]||e["@@iterator"],typeof e=="function"?e:null)}var ks={isMounted:function(){return!1},enqueueForceUpdate:function(){},enqueueReplaceState:function(){},enqueueSetState:function(){}},Ss=Object.assign,Es={};function Cn(e,t,n){this.props=e,this.context=t,this.refs=Es,this.updater=n||ks}Cn.prototype.isReactComponent={};Cn.prototype.setState=function(e,t){if(typeof e!="object"&&typeof e!="function"&&e!=null)throw Error("setState(...): takes an object of state variables to update or a function which returns an object of state variables.");this.updater.enqueueSetState(this,e,t,"setState")};Cn.prototype.forceUpdate=function(e){this.updater.enqueueForceUpdate(this,e,"forceUpdate")};function Cs(){}Cs.prototype=Cn.prototype;function Oi(e,t,n){this.props=e,this.context=t,this.refs=Es,this.updater=n||ks}var Ai=Oi.prototype=new Cs;Ai.constructor=Oi;Ss(Ai,Cn.prototype);Ai.isPureReactComponent=!0;var ws=Array.isArray,_s=Object.prototype.hasOwnProperty,Ii={current:null},Ns={key:!0,ref:!0,__self:!0,__source:!0};function Ts(e,t,n){var r,l={},i=null,o=null;if(t!=null)for(r in t.ref!==void 0&&(o=t.ref),t.key!==void 0&&(i=""+t.key),t)_s.call(t,r)&&!Ns.hasOwnProperty(r)&&(l[r]=t[r]);var u=arguments.length-2;if(u===1)l.children=n;else if(1<u){for(var s=Array(u),c=0;c<u;c++)s[c]=arguments[c+2];l.children=s}if(e&&e.defaultProps)for(r in u=e.defaultProps,u)l[r]===void 0&&(l[r]=u[r]);return{$$typeof:er,type:e,key:i,ref:o,props:l,_owner:Ii.current}}function Pd(e,t){return{$$typeof:er,type:e.type,key:t,ref:e.ref,props:e.props,_owner:e._owner}}function ji(e){return typeof e=="object"&&e!==null&&e.$$typeof===er}function zd(e){var t={"=":"=0",":":"=2"};return"$"+e.replace(/[=:]/g,function(n){return t[n]})}var xs=/\/+/g;function Di(e,t){return typeof e=="object"&&e!==null&&e.key!=null?zd(""+e.key):t.toString(36)}function Jr(e,t,n,r,l){var i=typeof e;(i==="undefined"||i==="boolean")&&(e=null);var o=!1;if(e===null)o=!0;else switch(i){case"string":case"number":o=!0;break;case"object":switch(e.$$typeof){case er:case vd:o=!0}}if(o)return o=e,l=l(o),e=r===""?"."+Di(o,0):r,ws(l)?(n="",e!=null&&(n=e.replace(xs,"$&/")+"/"),Jr(l,t,n,"",function(c){return c})):l!=null&&(ji(l)&&(l=Pd(l,n+(!l.key||o&&o.key===l.key?"":(""+l.key).replace(xs,"$&/")+"/")+e)),t.push(l)),1;if(o=0,r=r===""?".":r+":",ws(e))for(var u=0;u<e.length;u++){i=e[u];var s=r+Di(i,u);o+=Jr(i,t,n,s,l)}else if(s=Td(e),typeof s=="function")for(e=s.call(e),u=0;!(i=e.next()).done;)i=i.value,s=r+Di(i,u++),o+=Jr(i,t,n,s,l);else if(i==="object")throw t=String(e),Error("Objects are not valid as a React child (found: "+(t==="[object Object]"?"object with keys {"+Object.keys(e).join(", ")+"}":t)+"). If you meant to render a collection of children, use an array instead.");return o}function Zr(e,t,n){if(e==null)return e;var r=[],l=0;return Jr(e,r,"","",function(i){return t.call(n,i,l++)}),r}function Md(e){if(e._status===-1){var t=e._result;t=t(),t.then(function(n){(e._status===0||e._status===-1)&&(e._status=1,e._result=n)},function(n){(e._status===0||e._status===-1)&&(e._status=2,e._result=n)}),e._status===-1&&(e._status=0,e._result=t)}if(e._status===1)return e._result.default;throw e._result}var Me={current:null},br={transition:null},Ld={ReactCurrentDispatcher:Me,ReactCurrentBatchConfig:br,ReactCurrentOwner:Ii};function Ps(){throw Error("act(...) is not supported in production builds of React.")}D.Children={map:Zr,forEach:function(e,t,n){Zr(e,function(){t.apply(this,arguments)},n)},count:function(e){var t=0;return Zr(e,function(){t++}),t},toArray:function(e){return Zr(e,function(t){return t})||[]},only:function(e){if(!ji(e))throw Error("React.Children.only expected to receive a single React element child.");return e}};D.Component=Cn;D.Fragment=yd;D.Profiler=xd;D.PureComponent=Oi;D.StrictMode=wd;D.Suspense=Cd;D.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=Ld;D.act=Ps;D.cloneElement=function(e,t,n){if(e==null)throw Error("React.cloneElement(...): The argument must be a React element, but you passed "+e+".");var r=Ss({},e.props),l=e.key,i=e.ref,o=e._owner;if(t!=null){if(t.ref!==void 0&&(i=t.ref,o=Ii.current),t.key!==void 0&&(l=""+t.key),e.type&&e.type.defaultProps)var u=e.type.defaultProps;for(s in t)_s.call(t,s)&&!Ns.hasOwnProperty(s)&&(r[s]=t[s]===void 0&&u!==void 0?u[s]:t[s])}var s=arguments.length-2;if(s===1)r.children=n;else if(1<s){u=Array(s);for(var c=0;c<s;c++)u[c]=arguments[c+2];r.children=u}return{$$typeof:er,type:e.type,key:l,ref:i,props:r,_owner:o}};D.createContext=function(e){return e={$$typeof:Sd,_currentValue:e,_currentValue2:e,_threadCount:0,Provider:null,Consumer:null,_defaultValue:null,_globalName:null},e.Provider={$$typeof:kd,_context:e},e.Consumer=e};D.createElement=Ts;D.createFactory=function(e){var t=Ts.bind(null,e);return t.type=e,t};D.createRef=function(){return{current:null}};D.forwardRef=function(e){return{$$typeof:Ed,render:e}};D.isValidElement=ji;D.lazy=function(e){return{$$typeof:Nd,_payload:{_status:-1,_result:e},_init:Md}};D.memo=function(e,t){return{$$typeof:_d,type:e,compare:t===void 0?null:t}};D.startTransition=function(e){var t=br.transition;br.transition={};try{e()}finally{br.transition=t}};D.unstable_act=Ps;D.useCallback=function(e,t){return Me.current.useCallback(e,t)};D.useContext=function(e){return Me.current.useContext(e)};D.useDebugValue=function(){};D.useDeferredValue=function(e){return Me.current.useDeferredValue(e)};D.useEffect=function(e,t){return Me.current.useEffect(e,t)};D.useId=function(){return Me.current.useId()};D.useImperativeHandle=function(e,t,n){return Me.current.useImperativeHandle(e,t,n)};D.useInsertionEffect=function(e,t){return Me.current.useInsertionEffect(e,t)};D.useLayoutEffect=function(e,t){return Me.current.useLayoutEffect(e,t)};D.useMemo=function(e,t){return Me.current.useMemo(e,t)};D.useReducer=function(e,t,n){return Me.current.useReducer(e,t,n)};D.useRef=function(e){return Me.current.useRef(e)};D.useState=function(e){return Me.current.useState(e)};D.useSyncExternalStore=function(e,t,n){return Me.current.useSyncExternalStore(e,t,n)};D.useTransition=function(){return Me.current.useTransition()};D.version="18.3.1"});var el=kt((Km,Ms)=>{"use strict";Ms.exports=zs()});var Vs=kt(q=>{"use strict";function $i(e,t){var n=e.length;e.push(t);e:for(;0<n;){var r=n-1>>>1,l=e[r];if(0<tl(l,t))e[r]=t,e[n]=l,n=r;else break e}}function rt(e){return e.length===0?null:e[0]}function rl(e){if(e.length===0)return null;var t=e[0],n=e.pop();if(n!==t){e[0]=n;e:for(var r=0,l=e.length,i=l>>>1;r<i;){var o=2*(r+1)-1,u=e[o],s=o+1,c=e[s];if(0>tl(u,n))s<l&&0>tl(c,u)?(e[r]=c,e[s]=n,r=s):(e[r]=u,e[o]=n,r=o);else if(s<l&&0>tl(c,n))e[r]=c,e[s]=n,r=s;else break e}}return t}function tl(e,t){var n=e.sortIndex-t.sortIndex;return n!==0?n:e.id-t.id}typeof performance=="object"&&typeof performance.now=="function"?(Ls=performance,q.unstable_now=function(){return Ls.now()}):(Ui=Date,Fs=Ui.now(),q.unstable_now=function(){return Ui.now()-Fs});var Ls,Ui,Fs,pt=[],Ot=[],Fd=1,Ge=null,Ce=3,ll=!1,un=!1,nr=!1,Os=typeof setTimeout=="function"?setTimeout:null,As=typeof clearTimeout=="function"?clearTimeout:null,Rs=typeof setImmediate<"u"?setImmediate:null;typeof navigator<"u"&&navigator.scheduling!==void 0&&navigator.scheduling.isInputPending!==void 0&&navigator.scheduling.isInputPending.bind(navigator.scheduling);function Hi(e){for(var t=rt(Ot);t!==null;){if(t.callback===null)rl(Ot);else if(t.startTime<=e)rl(Ot),t.sortIndex=t.expirationTime,$i(pt,t);else break;t=rt(Ot)}}function Wi(e){if(nr=!1,Hi(e),!un)if(rt(pt)!==null)un=!0,Yi(Qi);else{var t=rt(Ot);t!==null&&Ki(Wi,t.startTime-e)}}function Qi(e,t){un=!1,nr&&(nr=!1,As(rr),rr=-1),ll=!0;var n=Ce;try{for(Hi(t),Ge=rt(pt);Ge!==null&&(!(Ge.expirationTime>t)||e&&!Us());){var r=Ge.callback;if(typeof r=="function"){Ge.callback=null,Ce=Ge.priorityLevel;var l=r(Ge.expirationTime<=t);t=q.unstable_now(),typeof l=="function"?Ge.callback=l:Ge===rt(pt)&&rl(pt),Hi(t)}else rl(pt);Ge=rt(pt)}if(Ge!==null)var i=!0;else{var o=rt(Ot);o!==null&&Ki(Wi,o.startTime-t),i=!1}return i}finally{Ge=null,Ce=n,ll=!1}}var il=!1,nl=null,rr=-1,Is=5,js=-1;function Us(){return!(q.unstable_now()-js<Is)}function Vi(){if(nl!==null){var e=q.unstable_now();js=e;var t=!0;try{t=nl(!0,e)}finally{t?tr():(il=!1,nl=null)}}else il=!1}var tr;typeof Rs=="function"?tr=function(){Rs(Vi)}:typeof MessageChannel<"u"?(Bi=new MessageChannel,Ds=Bi.port2,Bi.port1.onmessage=Vi,tr=function(){Ds.postMessage(null)}):tr=function(){Os(Vi,0)};var Bi,Ds;function Yi(e){nl=e,il||(il=!0,tr())}function Ki(e,t){rr=Os(function(){e(q.unstable_now())},t)}q.unstable_IdlePriority=5;q.unstable_ImmediatePriority=1;q.unstable_LowPriority=4;q.unstable_NormalPriority=3;q.unstable_Profiling=null;q.unstable_UserBlockingPriority=2;q.unstable_cancelCallback=function(e){e.callback=null};q.unstable_continueExecution=function(){un||ll||(un=!0,Yi(Qi))};q.unstable_forceFrameRate=function(e){0>e||125<e?console.error("forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported"):Is=0<e?Math.floor(1e3/e):5};q.unstable_getCurrentPriorityLevel=function(){return Ce};q.unstable_getFirstCallbackNode=function(){return rt(pt)};q.unstable_next=function(e){switch(Ce){case 1:case 2:case 3:var t=3;break;default:t=Ce}var n=Ce;Ce=t;try{return e()}finally{Ce=n}};q.unstable_pauseExecution=function(){};q.unstable_requestPaint=function(){};q.unstable_runWithPriority=function(e,t){switch(e){case 1:case 2:case 3:case 4:case 5:break;default:e=3}var n=Ce;Ce=e;try{return t()}finally{Ce=n}};q.unstable_scheduleCallback=function(e,t,n){var r=q.unstable_now();switch(typeof n=="object"&&n!==null?(n=n.delay,n=typeof n=="number"&&0<n?r+n:r):n=r,e){case 1:var l=-1;break;case 2:l=250;break;case 5:l=1073741823;break;case 4:l=1e4;break;default:l=5e3}return l=n+l,e={id:Fd++,callback:t,priorityLevel:e,startTime:n,expirationTime:l,sortIndex:-1},n>r?(e.sortIndex=n,$i(Ot,e),rt(pt)===null&&e===rt(Ot)&&(nr?(As(rr),rr=-1):nr=!0,Ki(Wi,n-r))):(e.sortIndex=l,$i(pt,e),un||ll||(un=!0,Yi(Qi))),e};q.unstable_shouldYield=Us;q.unstable_wrapCallback=function(e){var t=Ce;return function(){var n=Ce;Ce=t;try{return e.apply(this,arguments)}finally{Ce=n}}}});var $s=kt((Gm,Bs)=>{"use strict";Bs.exports=Vs()});var Kf=kt(Ke=>{"use strict";var Rd=el(),Qe=$s();function x(e){for(var t="https://reactjs.org/docs/error-decoder.html?invariant="+e,n=1;n<arguments.length;n++)t+="&args[]="+encodeURIComponent(arguments[n]);return"Minified React error #"+e+"; visit "+t+" for the full message or use the non-minified dev environment for full errors and additional helpful warnings."}var Ga=new Set,_r={};function xn(e,t){Qn(e,t),Qn(e+"Capture",t)}function Qn(e,t){for(_r[e]=t,e=0;e<t.length;e++)Ga.add(t[e])}var Tt=!(typeof window>"u"||typeof window.document>"u"||typeof window.document.createElement>"u"),vo=Object.prototype.hasOwnProperty,Dd=/^[:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD][:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\-.0-9\u00B7\u0300-\u036F\u203F-\u2040]*$/,Hs={},Ws={};function Od(e){return vo.call(Ws,e)?!0:vo.call(Hs,e)?!1:Dd.test(e)?Ws[e]=!0:(Hs[e]=!0,!1)}function Ad(e,t,n,r){if(n!==null&&n.type===0)return!1;switch(typeof t){case"function":case"symbol":return!0;case"boolean":return r?!1:n!==null?!n.acceptsBooleans:(e=e.toLowerCase().slice(0,5),e!=="data-"&&e!=="aria-");default:return!1}}function Id(e,t,n,r){if(t===null||typeof t>"u"||Ad(e,t,n,r))return!0;if(r)return!1;if(n!==null)switch(n.type){case 3:return!t;case 4:return t===!1;case 5:return isNaN(t);case 6:return isNaN(t)||1>t}return!1}function Re(e,t,n,r,l,i,o){this.acceptsBooleans=t===2||t===3||t===4,this.attributeName=r,this.attributeNamespace=l,this.mustUseProperty=n,this.propertyName=e,this.type=t,this.sanitizeURL=i,this.removeEmptyString=o}var Ee={};"children dangerouslySetInnerHTML defaultValue defaultChecked innerHTML suppressContentEditableWarning suppressHydrationWarning style".split(" ").forEach(function(e){Ee[e]=new Re(e,0,!1,e,null,!1,!1)});[["acceptCharset","accept-charset"],["className","class"],["htmlFor","for"],["httpEquiv","http-equiv"]].forEach(function(e){var t=e[0];Ee[t]=new Re(t,1,!1,e[1],null,!1,!1)});["contentEditable","draggable","spellCheck","value"].forEach(function(e){Ee[e]=new Re(e,2,!1,e.toLowerCase(),null,!1,!1)});["autoReverse","externalResourcesRequired","focusable","preserveAlpha"].forEach(function(e){Ee[e]=new Re(e,2,!1,e,null,!1,!1)});"allowFullScreen async autoFocus autoPlay controls default defer disabled disablePictureInPicture disableRemotePlayback formNoValidate hidden loop noModule noValidate open playsInline readOnly required reversed scoped seamless itemScope".split(" ").forEach(function(e){Ee[e]=new Re(e,3,!1,e.toLowerCase(),null,!1,!1)});["checked","multiple","muted","selected"].forEach(function(e){Ee[e]=new Re(e,3,!0,e,null,!1,!1)});["capture","download"].forEach(function(e){Ee[e]=new Re(e,4,!1,e,null,!1,!1)});["cols","rows","size","span"].forEach(function(e){Ee[e]=new Re(e,6,!1,e,null,!1,!1)});["rowSpan","start"].forEach(function(e){Ee[e]=new Re(e,5,!1,e.toLowerCase(),null,!1,!1)});var au=/[\-:]([a-z])/g;function cu(e){return e[1].toUpperCase()}"accent-height alignment-baseline arabic-form baseline-shift cap-height clip-path clip-rule color-interpolation color-interpolation-filters color-profile color-rendering dominant-baseline enable-background fill-opacity fill-rule flood-color flood-opacity font-family font-size font-size-adjust font-stretch font-style font-variant font-weight glyph-name glyph-orientation-horizontal glyph-orientation-vertical horiz-adv-x horiz-origin-x image-rendering letter-spacing lighting-color marker-end marker-mid marker-start overline-position overline-thickness paint-order panose-1 pointer-events rendering-intent shape-rendering stop-color stop-opacity strikethrough-position strikethrough-thickness stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width text-anchor text-decoration text-rendering underline-position underline-thickness unicode-bidi unicode-range units-per-em v-alphabetic v-hanging v-ideographic v-mathematical vector-effect vert-adv-y vert-origin-x vert-origin-y word-spacing writing-mode xmlns:xlink x-height".split(" ").forEach(function(e){var t=e.replace(au,cu);Ee[t]=new Re(t,1,!1,e,null,!1,!1)});"xlink:actuate xlink:arcrole xlink:role xlink:show xlink:title xlink:type".split(" ").forEach(function(e){var t=e.replace(au,cu);Ee[t]=new Re(t,1,!1,e,"http://www.w3.org/1999/xlink",!1,!1)});["xml:base","xml:lang","xml:space"].forEach(function(e){var t=e.replace(au,cu);Ee[t]=new Re(t,1,!1,e,"http://www.w3.org/XML/1998/namespace",!1,!1)});["tabIndex","crossOrigin"].forEach(function(e){Ee[e]=new Re(e,1,!1,e.toLowerCase(),null,!1,!1)});Ee.xlinkHref=new Re("xlinkHref",1,!1,"xlink:href","http://www.w3.org/1999/xlink",!0,!1);["src","href","action","formAction"].forEach(function(e){Ee[e]=new Re(e,1,!1,e.toLowerCase(),null,!0,!0)});function fu(e,t,n,r){var l=Ee.hasOwnProperty(t)?Ee[t]:null;(l!==null?l.type!==0:r||!(2<t.length)||t[0]!=="o"&&t[0]!=="O"||t[1]!=="n"&&t[1]!=="N")&&(Id(t,n,l,r)&&(n=null),r||l===null?Od(t)&&(n===null?e.removeAttribute(t):e.setAttribute(t,""+n)):l.mustUseProperty?e[l.propertyName]=n===null?l.type===3?!1:"":n:(t=l.attributeName,r=l.attributeNamespace,n===null?e.removeAttribute(t):(l=l.type,n=l===3||l===4&&n===!0?"":""+n,r?e.setAttributeNS(r,t,n):e.setAttribute(t,n))))}var Lt=Rd.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED,ol=Symbol.for("react.element"),Tn=Symbol.for("react.portal"),Pn=Symbol.for("react.fragment"),du=Symbol.for("react.strict_mode"),yo=Symbol.for("react.profiler"),qa=Symbol.for("react.provider"),Za=Symbol.for("react.context"),pu=Symbol.for("react.forward_ref"),wo=Symbol.for("react.suspense"),xo=Symbol.for("react.suspense_list"),mu=Symbol.for("react.memo"),It=Symbol.for("react.lazy");Symbol.for("react.scope");Symbol.for("react.debug_trace_mode");var Ja=Symbol.for("react.offscreen");Symbol.for("react.legacy_hidden");Symbol.for("react.cache");Symbol.for("react.tracing_marker");var Qs=Symbol.iterator;function lr(e){return e===null||typeof e!="object"?null:(e=Qs&&e[Qs]||e["@@iterator"],typeof e=="function"?e:null)}var oe=Object.assign,Xi;function dr(e){if(Xi===void 0)try{throw Error()}catch(n){var t=n.stack.trim().match(/\n( *(at )?)/);Xi=t&&t[1]||""}return`
`+Xi+e}var Gi=!1;function qi(e,t){if(!e||Gi)return"";Gi=!0;var n=Error.prepareStackTrace;Error.prepareStackTrace=void 0;try{if(t)if(t=function(){throw Error()},Object.defineProperty(t.prototype,"props",{set:function(){throw Error()}}),typeof Reflect=="object"&&Reflect.construct){try{Reflect.construct(t,[])}catch(c){var r=c}Reflect.construct(e,[],t)}else{try{t.call()}catch(c){r=c}e.call(t.prototype)}else{try{throw Error()}catch(c){r=c}e()}}catch(c){if(c&&r&&typeof c.stack=="string"){for(var l=c.stack.split(`
`),i=r.stack.split(`
`),o=l.length-1,u=i.length-1;1<=o&&0<=u&&l[o]!==i[u];)u--;for(;1<=o&&0<=u;o--,u--)if(l[o]!==i[u]){if(o!==1||u!==1)do if(o--,u--,0>u||l[o]!==i[u]){var s=`
`+l[o].replace(" at new "," at ");return e.displayName&&s.includes("<anonymous>")&&(s=s.replace("<anonymous>",e.displayName)),s}while(1<=o&&0<=u);break}}}finally{Gi=!1,Error.prepareStackTrace=n}return(e=e?e.displayName||e.name:"")?dr(e):""}function jd(e){switch(e.tag){case 5:return dr(e.type);case 16:return dr("Lazy");case 13:return dr("Suspense");case 19:return dr("SuspenseList");case 0:case 2:case 15:return e=qi(e.type,!1),e;case 11:return e=qi(e.type.render,!1),e;case 1:return e=qi(e.type,!0),e;default:return""}}function ko(e){if(e==null)return null;if(typeof e=="function")return e.displayName||e.name||null;if(typeof e=="string")return e;switch(e){case Pn:return"Fragment";case Tn:return"Portal";case yo:return"Profiler";case du:return"StrictMode";case wo:return"Suspense";case xo:return"SuspenseList"}if(typeof e=="object")switch(e.$$typeof){case Za:return(e.displayName||"Context")+".Consumer";case qa:return(e._context.displayName||"Context")+".Provider";case pu:var t=e.render;return e=e.displayName,e||(e=t.displayName||t.name||"",e=e!==""?"ForwardRef("+e+")":"ForwardRef"),e;case mu:return t=e.displayName||null,t!==null?t:ko(e.type)||"Memo";case It:t=e._payload,e=e._init;try{return ko(e(t))}catch{}}return null}function Ud(e){var t=e.type;switch(e.tag){case 24:return"Cache";case 9:return(t.displayName||"Context")+".Consumer";case 10:return(t._context.displayName||"Context")+".Provider";case 18:return"DehydratedFragment";case 11:return e=t.render,e=e.displayName||e.name||"",t.displayName||(e!==""?"ForwardRef("+e+")":"ForwardRef");case 7:return"Fragment";case 5:return t;case 4:return"Portal";case 3:return"Root";case 6:return"Text";case 16:return ko(t);case 8:return t===du?"StrictMode":"Mode";case 22:return"Offscreen";case 12:return"Profiler";case 21:return"Scope";case 13:return"Suspense";case 19:return"SuspenseList";case 25:return"TracingMarker";case 1:case 0:case 17:case 2:case 14:case 15:if(typeof t=="function")return t.displayName||t.name||null;if(typeof t=="string")return t}return null}function Zt(e){switch(typeof e){case"boolean":case"number":case"string":case"undefined":return e;case"object":return e;default:return""}}function ba(e){var t=e.type;return(e=e.nodeName)&&e.toLowerCase()==="input"&&(t==="checkbox"||t==="radio")}function Vd(e){var t=ba(e)?"checked":"value",n=Object.getOwnPropertyDescriptor(e.constructor.prototype,t),r=""+e[t];if(!e.hasOwnProperty(t)&&typeof n<"u"&&typeof n.get=="function"&&typeof n.set=="function"){var l=n.get,i=n.set;return Object.defineProperty(e,t,{configurable:!0,get:function(){return l.call(this)},set:function(o){r=""+o,i.call(this,o)}}),Object.defineProperty(e,t,{enumerable:n.enumerable}),{getValue:function(){return r},setValue:function(o){r=""+o},stopTracking:function(){e._valueTracker=null,delete e[t]}}}}function ul(e){e._valueTracker||(e._valueTracker=Vd(e))}function ec(e){if(!e)return!1;var t=e._valueTracker;if(!t)return!0;var n=t.getValue(),r="";return e&&(r=ba(e)?e.checked?"true":"false":e.value),e=r,e!==n?(t.setValue(e),!0):!1}function Ol(e){if(e=e||(typeof document<"u"?document:void 0),typeof e>"u")return null;try{return e.activeElement||e.body}catch{return e.body}}function So(e,t){var n=t.checked;return oe({},t,{defaultChecked:void 0,defaultValue:void 0,value:void 0,checked:n??e._wrapperState.initialChecked})}function Ys(e,t){var n=t.defaultValue==null?"":t.defaultValue,r=t.checked!=null?t.checked:t.defaultChecked;n=Zt(t.value!=null?t.value:n),e._wrapperState={initialChecked:r,initialValue:n,controlled:t.type==="checkbox"||t.type==="radio"?t.checked!=null:t.value!=null}}function tc(e,t){t=t.checked,t!=null&&fu(e,"checked",t,!1)}function Eo(e,t){tc(e,t);var n=Zt(t.value),r=t.type;if(n!=null)r==="number"?(n===0&&e.value===""||e.value!=n)&&(e.value=""+n):e.value!==""+n&&(e.value=""+n);else if(r==="submit"||r==="reset"){e.removeAttribute("value");return}t.hasOwnProperty("value")?Co(e,t.type,n):t.hasOwnProperty("defaultValue")&&Co(e,t.type,Zt(t.defaultValue)),t.checked==null&&t.defaultChecked!=null&&(e.defaultChecked=!!t.defaultChecked)}function Ks(e,t,n){if(t.hasOwnProperty("value")||t.hasOwnProperty("defaultValue")){var r=t.type;if(!(r!=="submit"&&r!=="reset"||t.value!==void 0&&t.value!==null))return;t=""+e._wrapperState.initialValue,n||t===e.value||(e.value=t),e.defaultValue=t}n=e.name,n!==""&&(e.name=""),e.defaultChecked=!!e._wrapperState.initialChecked,n!==""&&(e.name=n)}function Co(e,t,n){(t!=="number"||Ol(e.ownerDocument)!==e)&&(n==null?e.defaultValue=""+e._wrapperState.initialValue:e.defaultValue!==""+n&&(e.defaultValue=""+n))}var pr=Array.isArray;function Un(e,t,n,r){if(e=e.options,t){t={};for(var l=0;l<n.length;l++)t["$"+n[l]]=!0;for(n=0;n<e.length;n++)l=t.hasOwnProperty("$"+e[n].value),e[n].selected!==l&&(e[n].selected=l),l&&r&&(e[n].defaultSelected=!0)}else{for(n=""+Zt(n),t=null,l=0;l<e.length;l++){if(e[l].value===n){e[l].selected=!0,r&&(e[l].defaultSelected=!0);return}t!==null||e[l].disabled||(t=e[l])}t!==null&&(t.selected=!0)}}function _o(e,t){if(t.dangerouslySetInnerHTML!=null)throw Error(x(91));return oe({},t,{value:void 0,defaultValue:void 0,children:""+e._wrapperState.initialValue})}function Xs(e,t){var n=t.value;if(n==null){if(n=t.children,t=t.defaultValue,n!=null){if(t!=null)throw Error(x(92));if(pr(n)){if(1<n.length)throw Error(x(93));n=n[0]}t=n}t==null&&(t=""),n=t}e._wrapperState={initialValue:Zt(n)}}function nc(e,t){var n=Zt(t.value),r=Zt(t.defaultValue);n!=null&&(n=""+n,n!==e.value&&(e.value=n),t.defaultValue==null&&e.defaultValue!==n&&(e.defaultValue=n)),r!=null&&(e.defaultValue=""+r)}function Gs(e){var t=e.textContent;t===e._wrapperState.initialValue&&t!==""&&t!==null&&(e.value=t)}function rc(e){switch(e){case"svg":return"http://www.w3.org/2000/svg";case"math":return"http://www.w3.org/1998/Math/MathML";default:return"http://www.w3.org/1999/xhtml"}}function No(e,t){return e==null||e==="http://www.w3.org/1999/xhtml"?rc(t):e==="http://www.w3.org/2000/svg"&&t==="foreignObject"?"http://www.w3.org/1999/xhtml":e}var sl,lc=function(e){return typeof MSApp<"u"&&MSApp.execUnsafeLocalFunction?function(t,n,r,l){MSApp.execUnsafeLocalFunction(function(){return e(t,n,r,l)})}:e}(function(e,t){if(e.namespaceURI!=="http://www.w3.org/2000/svg"||"innerHTML"in e)e.innerHTML=t;else{for(sl=sl||document.createElement("div"),sl.innerHTML="<svg>"+t.valueOf().toString()+"</svg>",t=sl.firstChild;e.firstChild;)e.removeChild(e.firstChild);for(;t.firstChild;)e.appendChild(t.firstChild)}});function Nr(e,t){if(t){var n=e.firstChild;if(n&&n===e.lastChild&&n.nodeType===3){n.nodeValue=t;return}}e.textContent=t}var gr={animationIterationCount:!0,aspectRatio:!0,borderImageOutset:!0,borderImageSlice:!0,borderImageWidth:!0,boxFlex:!0,boxFlexGroup:!0,boxOrdinalGroup:!0,columnCount:!0,columns:!0,flex:!0,flexGrow:!0,flexPositive:!0,flexShrink:!0,flexNegative:!0,flexOrder:!0,gridArea:!0,gridRow:!0,gridRowEnd:!0,gridRowSpan:!0,gridRowStart:!0,gridColumn:!0,gridColumnEnd:!0,gridColumnSpan:!0,gridColumnStart:!0,fontWeight:!0,lineClamp:!0,lineHeight:!0,opacity:!0,order:!0,orphans:!0,tabSize:!0,widows:!0,zIndex:!0,zoom:!0,fillOpacity:!0,floodOpacity:!0,stopOpacity:!0,strokeDasharray:!0,strokeDashoffset:!0,strokeMiterlimit:!0,strokeOpacity:!0,strokeWidth:!0},Bd=["Webkit","ms","Moz","O"];Object.keys(gr).forEach(function(e){Bd.forEach(function(t){t=t+e.charAt(0).toUpperCase()+e.substring(1),gr[t]=gr[e]})});function ic(e,t,n){return t==null||typeof t=="boolean"||t===""?"":n||typeof t!="number"||t===0||gr.hasOwnProperty(e)&&gr[e]?(""+t).trim():t+"px"}function oc(e,t){e=e.style;for(var n in t)if(t.hasOwnProperty(n)){var r=n.indexOf("--")===0,l=ic(n,t[n],r);n==="float"&&(n="cssFloat"),r?e.setProperty(n,l):e[n]=l}}var $d=oe({menuitem:!0},{area:!0,base:!0,br:!0,col:!0,embed:!0,hr:!0,img:!0,input:!0,keygen:!0,link:!0,meta:!0,param:!0,source:!0,track:!0,wbr:!0});function To(e,t){if(t){if($d[e]&&(t.children!=null||t.dangerouslySetInnerHTML!=null))throw Error(x(137,e));if(t.dangerouslySetInnerHTML!=null){if(t.children!=null)throw Error(x(60));if(typeof t.dangerouslySetInnerHTML!="object"||!("__html"in t.dangerouslySetInnerHTML))throw Error(x(61))}if(t.style!=null&&typeof t.style!="object")throw Error(x(62))}}function Po(e,t){if(e.indexOf("-")===-1)return typeof t.is=="string";switch(e){case"annotation-xml":case"color-profile":case"font-face":case"font-face-src":case"font-face-uri":case"font-face-format":case"font-face-name":case"missing-glyph":return!1;default:return!0}}var zo=null;function hu(e){return e=e.target||e.srcElement||window,e.correspondingUseElement&&(e=e.correspondingUseElement),e.nodeType===3?e.parentNode:e}var Mo=null,Vn=null,Bn=null;function qs(e){if(e=Wr(e)){if(typeof Mo!="function")throw Error(x(280));var t=e.stateNode;t&&(t=ai(t),Mo(e.stateNode,e.type,t))}}function uc(e){Vn?Bn?Bn.push(e):Bn=[e]:Vn=e}function sc(){if(Vn){var e=Vn,t=Bn;if(Bn=Vn=null,qs(e),t)for(e=0;e<t.length;e++)qs(t[e])}}function ac(e,t){return e(t)}function cc(){}var Zi=!1;function fc(e,t,n){if(Zi)return e(t,n);Zi=!0;try{return ac(e,t,n)}finally{Zi=!1,(Vn!==null||Bn!==null)&&(cc(),sc())}}function Tr(e,t){var n=e.stateNode;if(n===null)return null;var r=ai(n);if(r===null)return null;n=r[t];e:switch(t){case"onClick":case"onClickCapture":case"onDoubleClick":case"onDoubleClickCapture":case"onMouseDown":case"onMouseDownCapture":case"onMouseMove":case"onMouseMoveCapture":case"onMouseUp":case"onMouseUpCapture":case"onMouseEnter":(r=!r.disabled)||(e=e.type,r=!(e==="button"||e==="input"||e==="select"||e==="textarea")),e=!r;break e;default:e=!1}if(e)return null;if(n&&typeof n!="function")throw Error(x(231,t,typeof n));return n}var Lo=!1;if(Tt)try{_n={},Object.defineProperty(_n,"passive",{get:function(){Lo=!0}}),window.addEventListener("test",_n,_n),window.removeEventListener("test",_n,_n)}catch{Lo=!1}var _n;function Hd(e,t,n,r,l,i,o,u,s){var c=Array.prototype.slice.call(arguments,3);try{t.apply(n,c)}catch(v){this.onError(v)}}var vr=!1,Al=null,Il=!1,Fo=null,Wd={onError:function(e){vr=!0,Al=e}};function Qd(e,t,n,r,l,i,o,u,s){vr=!1,Al=null,Hd.apply(Wd,arguments)}function Yd(e,t,n,r,l,i,o,u,s){if(Qd.apply(this,arguments),vr){if(vr){var c=Al;vr=!1,Al=null}else throw Error(x(198));Il||(Il=!0,Fo=c)}}function kn(e){var t=e,n=e;if(e.alternate)for(;t.return;)t=t.return;else{e=t;do t=e,t.flags&4098&&(n=t.return),e=t.return;while(e)}return t.tag===3?n:null}function dc(e){if(e.tag===13){var t=e.memoizedState;if(t===null&&(e=e.alternate,e!==null&&(t=e.memoizedState)),t!==null)return t.dehydrated}return null}function Zs(e){if(kn(e)!==e)throw Error(x(188))}function Kd(e){var t=e.alternate;if(!t){if(t=kn(e),t===null)throw Error(x(188));return t!==e?null:e}for(var n=e,r=t;;){var l=n.return;if(l===null)break;var i=l.alternate;if(i===null){if(r=l.return,r!==null){n=r;continue}break}if(l.child===i.child){for(i=l.child;i;){if(i===n)return Zs(l),e;if(i===r)return Zs(l),t;i=i.sibling}throw Error(x(188))}if(n.return!==r.return)n=l,r=i;else{for(var o=!1,u=l.child;u;){if(u===n){o=!0,n=l,r=i;break}if(u===r){o=!0,r=l,n=i;break}u=u.sibling}if(!o){for(u=i.child;u;){if(u===n){o=!0,n=i,r=l;break}if(u===r){o=!0,r=i,n=l;break}u=u.sibling}if(!o)throw Error(x(189))}}if(n.alternate!==r)throw Error(x(190))}if(n.tag!==3)throw Error(x(188));return n.stateNode.current===n?e:t}function pc(e){return e=Kd(e),e!==null?mc(e):null}function mc(e){if(e.tag===5||e.tag===6)return e;for(e=e.child;e!==null;){var t=mc(e);if(t!==null)return t;e=e.sibling}return null}var hc=Qe.unstable_scheduleCallback,Js=Qe.unstable_cancelCallback,Xd=Qe.unstable_shouldYield,Gd=Qe.unstable_requestPaint,fe=Qe.unstable_now,qd=Qe.unstable_getCurrentPriorityLevel,gu=Qe.unstable_ImmediatePriority,gc=Qe.unstable_UserBlockingPriority,jl=Qe.unstable_NormalPriority,Zd=Qe.unstable_LowPriority,vc=Qe.unstable_IdlePriority,ii=null,vt=null;function Jd(e){if(vt&&typeof vt.onCommitFiberRoot=="function")try{vt.onCommitFiberRoot(ii,e,void 0,(e.current.flags&128)===128)}catch{}}var st=Math.clz32?Math.clz32:tp,bd=Math.log,ep=Math.LN2;function tp(e){return e>>>=0,e===0?32:31-(bd(e)/ep|0)|0}var al=64,cl=4194304;function mr(e){switch(e&-e){case 1:return 1;case 2:return 2;case 4:return 4;case 8:return 8;case 16:return 16;case 32:return 32;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return e&4194240;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return e&130023424;case 134217728:return 134217728;case 268435456:return 268435456;case 536870912:return 536870912;case 1073741824:return 1073741824;default:return e}}function Ul(e,t){var n=e.pendingLanes;if(n===0)return 0;var r=0,l=e.suspendedLanes,i=e.pingedLanes,o=n&268435455;if(o!==0){var u=o&~l;u!==0?r=mr(u):(i&=o,i!==0&&(r=mr(i)))}else o=n&~l,o!==0?r=mr(o):i!==0&&(r=mr(i));if(r===0)return 0;if(t!==0&&t!==r&&!(t&l)&&(l=r&-r,i=t&-t,l>=i||l===16&&(i&4194240)!==0))return t;if(r&4&&(r|=n&16),t=e.entangledLanes,t!==0)for(e=e.entanglements,t&=r;0<t;)n=31-st(t),l=1<<n,r|=e[n],t&=~l;return r}function np(e,t){switch(e){case 1:case 2:case 4:return t+250;case 8:case 16:case 32:case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return t+5e3;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return-1;case 134217728:case 268435456:case 536870912:case 1073741824:return-1;default:return-1}}function rp(e,t){for(var n=e.suspendedLanes,r=e.pingedLanes,l=e.expirationTimes,i=e.pendingLanes;0<i;){var o=31-st(i),u=1<<o,s=l[o];s===-1?(!(u&n)||u&r)&&(l[o]=np(u,t)):s<=t&&(e.expiredLanes|=u),i&=~u}}function Ro(e){return e=e.pendingLanes&-1073741825,e!==0?e:e&1073741824?1073741824:0}function yc(){var e=al;return al<<=1,!(al&4194240)&&(al=64),e}function Ji(e){for(var t=[],n=0;31>n;n++)t.push(e);return t}function $r(e,t,n){e.pendingLanes|=t,t!==536870912&&(e.suspendedLanes=0,e.pingedLanes=0),e=e.eventTimes,t=31-st(t),e[t]=n}function lp(e,t){var n=e.pendingLanes&~t;e.pendingLanes=t,e.suspendedLanes=0,e.pingedLanes=0,e.expiredLanes&=t,e.mutableReadLanes&=t,e.entangledLanes&=t,t=e.entanglements;var r=e.eventTimes;for(e=e.expirationTimes;0<n;){var l=31-st(n),i=1<<l;t[l]=0,r[l]=-1,e[l]=-1,n&=~i}}function vu(e,t){var n=e.entangledLanes|=t;for(e=e.entanglements;n;){var r=31-st(n),l=1<<r;l&t|e[r]&t&&(e[r]|=t),n&=~l}}var B=0;function wc(e){return e&=-e,1<e?4<e?e&268435455?16:536870912:4:1}var xc,yu,kc,Sc,Ec,Do=!1,fl=[],Ht=null,Wt=null,Qt=null,Pr=new Map,zr=new Map,Ut=[],ip="mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset submit".split(" ");function bs(e,t){switch(e){case"focusin":case"focusout":Ht=null;break;case"dragenter":case"dragleave":Wt=null;break;case"mouseover":case"mouseout":Qt=null;break;case"pointerover":case"pointerout":Pr.delete(t.pointerId);break;case"gotpointercapture":case"lostpointercapture":zr.delete(t.pointerId)}}function ir(e,t,n,r,l,i){return e===null||e.nativeEvent!==i?(e={blockedOn:t,domEventName:n,eventSystemFlags:r,nativeEvent:i,targetContainers:[l]},t!==null&&(t=Wr(t),t!==null&&yu(t)),e):(e.eventSystemFlags|=r,t=e.targetContainers,l!==null&&t.indexOf(l)===-1&&t.push(l),e)}function op(e,t,n,r,l){switch(t){case"focusin":return Ht=ir(Ht,e,t,n,r,l),!0;case"dragenter":return Wt=ir(Wt,e,t,n,r,l),!0;case"mouseover":return Qt=ir(Qt,e,t,n,r,l),!0;case"pointerover":var i=l.pointerId;return Pr.set(i,ir(Pr.get(i)||null,e,t,n,r,l)),!0;case"gotpointercapture":return i=l.pointerId,zr.set(i,ir(zr.get(i)||null,e,t,n,r,l)),!0}return!1}function Cc(e){var t=cn(e.target);if(t!==null){var n=kn(t);if(n!==null){if(t=n.tag,t===13){if(t=dc(n),t!==null){e.blockedOn=t,Ec(e.priority,function(){kc(n)});return}}else if(t===3&&n.stateNode.current.memoizedState.isDehydrated){e.blockedOn=n.tag===3?n.stateNode.containerInfo:null;return}}}e.blockedOn=null}function _l(e){if(e.blockedOn!==null)return!1;for(var t=e.targetContainers;0<t.length;){var n=Oo(e.domEventName,e.eventSystemFlags,t[0],e.nativeEvent);if(n===null){n=e.nativeEvent;var r=new n.constructor(n.type,n);zo=r,n.target.dispatchEvent(r),zo=null}else return t=Wr(n),t!==null&&yu(t),e.blockedOn=n,!1;t.shift()}return!0}function ea(e,t,n){_l(e)&&n.delete(t)}function up(){Do=!1,Ht!==null&&_l(Ht)&&(Ht=null),Wt!==null&&_l(Wt)&&(Wt=null),Qt!==null&&_l(Qt)&&(Qt=null),Pr.forEach(ea),zr.forEach(ea)}function or(e,t){e.blockedOn===t&&(e.blockedOn=null,Do||(Do=!0,Qe.unstable_scheduleCallback(Qe.unstable_NormalPriority,up)))}function Mr(e){function t(l){return or(l,e)}if(0<fl.length){or(fl[0],e);for(var n=1;n<fl.length;n++){var r=fl[n];r.blockedOn===e&&(r.blockedOn=null)}}for(Ht!==null&&or(Ht,e),Wt!==null&&or(Wt,e),Qt!==null&&or(Qt,e),Pr.forEach(t),zr.forEach(t),n=0;n<Ut.length;n++)r=Ut[n],r.blockedOn===e&&(r.blockedOn=null);for(;0<Ut.length&&(n=Ut[0],n.blockedOn===null);)Cc(n),n.blockedOn===null&&Ut.shift()}var $n=Lt.ReactCurrentBatchConfig,Vl=!0;function sp(e,t,n,r){var l=B,i=$n.transition;$n.transition=null;try{B=1,wu(e,t,n,r)}finally{B=l,$n.transition=i}}function ap(e,t,n,r){var l=B,i=$n.transition;$n.transition=null;try{B=4,wu(e,t,n,r)}finally{B=l,$n.transition=i}}function wu(e,t,n,r){if(Vl){var l=Oo(e,t,n,r);if(l===null)io(e,t,r,Bl,n),bs(e,r);else if(op(l,e,t,n,r))r.stopPropagation();else if(bs(e,r),t&4&&-1<ip.indexOf(e)){for(;l!==null;){var i=Wr(l);if(i!==null&&xc(i),i=Oo(e,t,n,r),i===null&&io(e,t,r,Bl,n),i===l)break;l=i}l!==null&&r.stopPropagation()}else io(e,t,r,null,n)}}var Bl=null;function Oo(e,t,n,r){if(Bl=null,e=hu(r),e=cn(e),e!==null)if(t=kn(e),t===null)e=null;else if(n=t.tag,n===13){if(e=dc(t),e!==null)return e;e=null}else if(n===3){if(t.stateNode.current.memoizedState.isDehydrated)return t.tag===3?t.stateNode.containerInfo:null;e=null}else t!==e&&(e=null);return Bl=e,null}function _c(e){switch(e){case"cancel":case"click":case"close":case"contextmenu":case"copy":case"cut":case"auxclick":case"dblclick":case"dragend":case"dragstart":case"drop":case"focusin":case"focusout":case"input":case"invalid":case"keydown":case"keypress":case"keyup":case"mousedown":case"mouseup":case"paste":case"pause":case"play":case"pointercancel":case"pointerdown":case"pointerup":case"ratechange":case"reset":case"resize":case"seeked":case"submit":case"touchcancel":case"touchend":case"touchstart":case"volumechange":case"change":case"selectionchange":case"textInput":case"compositionstart":case"compositionend":case"compositionupdate":case"beforeblur":case"afterblur":case"beforeinput":case"blur":case"fullscreenchange":case"focus":case"hashchange":case"popstate":case"select":case"selectstart":return 1;case"drag":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"mousemove":case"mouseout":case"mouseover":case"pointermove":case"pointerout":case"pointerover":case"scroll":case"toggle":case"touchmove":case"wheel":case"mouseenter":case"mouseleave":case"pointerenter":case"pointerleave":return 4;case"message":switch(qd()){case gu:return 1;case gc:return 4;case jl:case Zd:return 16;case vc:return 536870912;default:return 16}default:return 16}}var Bt=null,xu=null,Nl=null;function Nc(){if(Nl)return Nl;var e,t=xu,n=t.length,r,l="value"in Bt?Bt.value:Bt.textContent,i=l.length;for(e=0;e<n&&t[e]===l[e];e++);var o=n-e;for(r=1;r<=o&&t[n-r]===l[i-r];r++);return Nl=l.slice(e,1<r?1-r:void 0)}function Tl(e){var t=e.keyCode;return"charCode"in e?(e=e.charCode,e===0&&t===13&&(e=13)):e=t,e===10&&(e=13),32<=e||e===13?e:0}function dl(){return!0}function ta(){return!1}function Ye(e){function t(n,r,l,i,o){this._reactName=n,this._targetInst=l,this.type=r,this.nativeEvent=i,this.target=o,this.currentTarget=null;for(var u in e)e.hasOwnProperty(u)&&(n=e[u],this[u]=n?n(i):i[u]);return this.isDefaultPrevented=(i.defaultPrevented!=null?i.defaultPrevented:i.returnValue===!1)?dl:ta,this.isPropagationStopped=ta,this}return oe(t.prototype,{preventDefault:function(){this.defaultPrevented=!0;var n=this.nativeEvent;n&&(n.preventDefault?n.preventDefault():typeof n.returnValue!="unknown"&&(n.returnValue=!1),this.isDefaultPrevented=dl)},stopPropagation:function(){var n=this.nativeEvent;n&&(n.stopPropagation?n.stopPropagation():typeof n.cancelBubble!="unknown"&&(n.cancelBubble=!0),this.isPropagationStopped=dl)},persist:function(){},isPersistent:dl}),t}var Jn={eventPhase:0,bubbles:0,cancelable:0,timeStamp:function(e){return e.timeStamp||Date.now()},defaultPrevented:0,isTrusted:0},ku=Ye(Jn),Hr=oe({},Jn,{view:0,detail:0}),cp=Ye(Hr),bi,eo,ur,oi=oe({},Hr,{screenX:0,screenY:0,clientX:0,clientY:0,pageX:0,pageY:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,getModifierState:Su,button:0,buttons:0,relatedTarget:function(e){return e.relatedTarget===void 0?e.fromElement===e.srcElement?e.toElement:e.fromElement:e.relatedTarget},movementX:function(e){return"movementX"in e?e.movementX:(e!==ur&&(ur&&e.type==="mousemove"?(bi=e.screenX-ur.screenX,eo=e.screenY-ur.screenY):eo=bi=0,ur=e),bi)},movementY:function(e){return"movementY"in e?e.movementY:eo}}),na=Ye(oi),fp=oe({},oi,{dataTransfer:0}),dp=Ye(fp),pp=oe({},Hr,{relatedTarget:0}),to=Ye(pp),mp=oe({},Jn,{animationName:0,elapsedTime:0,pseudoElement:0}),hp=Ye(mp),gp=oe({},Jn,{clipboardData:function(e){return"clipboardData"in e?e.clipboardData:window.clipboardData}}),vp=Ye(gp),yp=oe({},Jn,{data:0}),ra=Ye(yp),wp={Esc:"Escape",Spacebar:" ",Left:"ArrowLeft",Up:"ArrowUp",Right:"ArrowRight",Down:"ArrowDown",Del:"Delete",Win:"OS",Menu:"ContextMenu",Apps:"ContextMenu",Scroll:"ScrollLock",MozPrintableKey:"Unidentified"},xp={8:"Backspace",9:"Tab",12:"Clear",13:"Enter",16:"Shift",17:"Control",18:"Alt",19:"Pause",20:"CapsLock",27:"Escape",32:" ",33:"PageUp",34:"PageDown",35:"End",36:"Home",37:"ArrowLeft",38:"ArrowUp",39:"ArrowRight",40:"ArrowDown",45:"Insert",46:"Delete",112:"F1",113:"F2",114:"F3",115:"F4",116:"F5",117:"F6",118:"F7",119:"F8",120:"F9",121:"F10",122:"F11",123:"F12",144:"NumLock",145:"ScrollLock",224:"Meta"},kp={Alt:"altKey",Control:"ctrlKey",Meta:"metaKey",Shift:"shiftKey"};function Sp(e){var t=this.nativeEvent;return t.getModifierState?t.getModifierState(e):(e=kp[e])?!!t[e]:!1}function Su(){return Sp}var Ep=oe({},Hr,{key:function(e){if(e.key){var t=wp[e.key]||e.key;if(t!=="Unidentified")return t}return e.type==="keypress"?(e=Tl(e),e===13?"Enter":String.fromCharCode(e)):e.type==="keydown"||e.type==="keyup"?xp[e.keyCode]||"Unidentified":""},code:0,location:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,repeat:0,locale:0,getModifierState:Su,charCode:function(e){return e.type==="keypress"?Tl(e):0},keyCode:function(e){return e.type==="keydown"||e.type==="keyup"?e.keyCode:0},which:function(e){return e.type==="keypress"?Tl(e):e.type==="keydown"||e.type==="keyup"?e.keyCode:0}}),Cp=Ye(Ep),_p=oe({},oi,{pointerId:0,width:0,height:0,pressure:0,tangentialPressure:0,tiltX:0,tiltY:0,twist:0,pointerType:0,isPrimary:0}),la=Ye(_p),Np=oe({},Hr,{touches:0,targetTouches:0,changedTouches:0,altKey:0,metaKey:0,ctrlKey:0,shiftKey:0,getModifierState:Su}),Tp=Ye(Np),Pp=oe({},Jn,{propertyName:0,elapsedTime:0,pseudoElement:0}),zp=Ye(Pp),Mp=oe({},oi,{deltaX:function(e){return"deltaX"in e?e.deltaX:"wheelDeltaX"in e?-e.wheelDeltaX:0},deltaY:function(e){return"deltaY"in e?e.deltaY:"wheelDeltaY"in e?-e.wheelDeltaY:"wheelDelta"in e?-e.wheelDelta:0},deltaZ:0,deltaMode:0}),Lp=Ye(Mp),Fp=[9,13,27,32],Eu=Tt&&"CompositionEvent"in window,yr=null;Tt&&"documentMode"in document&&(yr=document.documentMode);var Rp=Tt&&"TextEvent"in window&&!yr,Tc=Tt&&(!Eu||yr&&8<yr&&11>=yr),ia=" ",oa=!1;function Pc(e,t){switch(e){case"keyup":return Fp.indexOf(t.keyCode)!==-1;case"keydown":return t.keyCode!==229;case"keypress":case"mousedown":case"focusout":return!0;default:return!1}}function zc(e){return e=e.detail,typeof e=="object"&&"data"in e?e.data:null}var zn=!1;function Dp(e,t){switch(e){case"compositionend":return zc(t);case"keypress":return t.which!==32?null:(oa=!0,ia);case"textInput":return e=t.data,e===ia&&oa?null:e;default:return null}}function Op(e,t){if(zn)return e==="compositionend"||!Eu&&Pc(e,t)?(e=Nc(),Nl=xu=Bt=null,zn=!1,e):null;switch(e){case"paste":return null;case"keypress":if(!(t.ctrlKey||t.altKey||t.metaKey)||t.ctrlKey&&t.altKey){if(t.char&&1<t.char.length)return t.char;if(t.which)return String.fromCharCode(t.which)}return null;case"compositionend":return Tc&&t.locale!=="ko"?null:t.data;default:return null}}var Ap={color:!0,date:!0,datetime:!0,"datetime-local":!0,email:!0,month:!0,number:!0,password:!0,range:!0,search:!0,tel:!0,text:!0,time:!0,url:!0,week:!0};function ua(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t==="input"?!!Ap[e.type]:t==="textarea"}function Mc(e,t,n,r){uc(r),t=$l(t,"onChange"),0<t.length&&(n=new ku("onChange","change",null,n,r),e.push({event:n,listeners:t}))}var wr=null,Lr=null;function Ip(e){Bc(e,0)}function ui(e){var t=Fn(e);if(ec(t))return e}function jp(e,t){if(e==="change")return t}var Lc=!1;Tt&&(Tt?(ml="oninput"in document,ml||(no=document.createElement("div"),no.setAttribute("oninput","return;"),ml=typeof no.oninput=="function"),pl=ml):pl=!1,Lc=pl&&(!document.documentMode||9<document.documentMode));var pl,ml,no;function sa(){wr&&(wr.detachEvent("onpropertychange",Fc),Lr=wr=null)}function Fc(e){if(e.propertyName==="value"&&ui(Lr)){var t=[];Mc(t,Lr,e,hu(e)),fc(Ip,t)}}function Up(e,t,n){e==="focusin"?(sa(),wr=t,Lr=n,wr.attachEvent("onpropertychange",Fc)):e==="focusout"&&sa()}function Vp(e){if(e==="selectionchange"||e==="keyup"||e==="keydown")return ui(Lr)}function Bp(e,t){if(e==="click")return ui(t)}function $p(e,t){if(e==="input"||e==="change")return ui(t)}function Hp(e,t){return e===t&&(e!==0||1/e===1/t)||e!==e&&t!==t}var ct=typeof Object.is=="function"?Object.is:Hp;function Fr(e,t){if(ct(e,t))return!0;if(typeof e!="object"||e===null||typeof t!="object"||t===null)return!1;var n=Object.keys(e),r=Object.keys(t);if(n.length!==r.length)return!1;for(r=0;r<n.length;r++){var l=n[r];if(!vo.call(t,l)||!ct(e[l],t[l]))return!1}return!0}function aa(e){for(;e&&e.firstChild;)e=e.firstChild;return e}function ca(e,t){var n=aa(e);e=0;for(var r;n;){if(n.nodeType===3){if(r=e+n.textContent.length,e<=t&&r>=t)return{node:n,offset:t-e};e=r}e:{for(;n;){if(n.nextSibling){n=n.nextSibling;break e}n=n.parentNode}n=void 0}n=aa(n)}}function Rc(e,t){return e&&t?e===t?!0:e&&e.nodeType===3?!1:t&&t.nodeType===3?Rc(e,t.parentNode):"contains"in e?e.contains(t):e.compareDocumentPosition?!!(e.compareDocumentPosition(t)&16):!1:!1}function Dc(){for(var e=window,t=Ol();t instanceof e.HTMLIFrameElement;){try{var n=typeof t.contentWindow.location.href=="string"}catch{n=!1}if(n)e=t.contentWindow;else break;t=Ol(e.document)}return t}function Cu(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t&&(t==="input"&&(e.type==="text"||e.type==="search"||e.type==="tel"||e.type==="url"||e.type==="password")||t==="textarea"||e.contentEditable==="true")}function Wp(e){var t=Dc(),n=e.focusedElem,r=e.selectionRange;if(t!==n&&n&&n.ownerDocument&&Rc(n.ownerDocument.documentElement,n)){if(r!==null&&Cu(n)){if(t=r.start,e=r.end,e===void 0&&(e=t),"selectionStart"in n)n.selectionStart=t,n.selectionEnd=Math.min(e,n.value.length);else if(e=(t=n.ownerDocument||document)&&t.defaultView||window,e.getSelection){e=e.getSelection();var l=n.textContent.length,i=Math.min(r.start,l);r=r.end===void 0?i:Math.min(r.end,l),!e.extend&&i>r&&(l=r,r=i,i=l),l=ca(n,i);var o=ca(n,r);l&&o&&(e.rangeCount!==1||e.anchorNode!==l.node||e.anchorOffset!==l.offset||e.focusNode!==o.node||e.focusOffset!==o.offset)&&(t=t.createRange(),t.setStart(l.node,l.offset),e.removeAllRanges(),i>r?(e.addRange(t),e.extend(o.node,o.offset)):(t.setEnd(o.node,o.offset),e.addRange(t)))}}for(t=[],e=n;e=e.parentNode;)e.nodeType===1&&t.push({element:e,left:e.scrollLeft,top:e.scrollTop});for(typeof n.focus=="function"&&n.focus(),n=0;n<t.length;n++)e=t[n],e.element.scrollLeft=e.left,e.element.scrollTop=e.top}}var Qp=Tt&&"documentMode"in document&&11>=document.documentMode,Mn=null,Ao=null,xr=null,Io=!1;function fa(e,t,n){var r=n.window===n?n.document:n.nodeType===9?n:n.ownerDocument;Io||Mn==null||Mn!==Ol(r)||(r=Mn,"selectionStart"in r&&Cu(r)?r={start:r.selectionStart,end:r.selectionEnd}:(r=(r.ownerDocument&&r.ownerDocument.defaultView||window).getSelection(),r={anchorNode:r.anchorNode,anchorOffset:r.anchorOffset,focusNode:r.focusNode,focusOffset:r.focusOffset}),xr&&Fr(xr,r)||(xr=r,r=$l(Ao,"onSelect"),0<r.length&&(t=new ku("onSelect","select",null,t,n),e.push({event:t,listeners:r}),t.target=Mn)))}function hl(e,t){var n={};return n[e.toLowerCase()]=t.toLowerCase(),n["Webkit"+e]="webkit"+t,n["Moz"+e]="moz"+t,n}var Ln={animationend:hl("Animation","AnimationEnd"),animationiteration:hl("Animation","AnimationIteration"),animationstart:hl("Animation","AnimationStart"),transitionend:hl("Transition","TransitionEnd")},ro={},Oc={};Tt&&(Oc=document.createElement("div").style,"AnimationEvent"in window||(delete Ln.animationend.animation,delete Ln.animationiteration.animation,delete Ln.animationstart.animation),"TransitionEvent"in window||delete Ln.transitionend.transition);function si(e){if(ro[e])return ro[e];if(!Ln[e])return e;var t=Ln[e],n;for(n in t)if(t.hasOwnProperty(n)&&n in Oc)return ro[e]=t[n];return e}var Ac=si("animationend"),Ic=si("animationiteration"),jc=si("animationstart"),Uc=si("transitionend"),Vc=new Map,da="abort auxClick cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll toggle touchMove waiting wheel".split(" ");function bt(e,t){Vc.set(e,t),xn(t,[e])}for(gl=0;gl<da.length;gl++)vl=da[gl],pa=vl.toLowerCase(),ma=vl[0].toUpperCase()+vl.slice(1),bt(pa,"on"+ma);var vl,pa,ma,gl;bt(Ac,"onAnimationEnd");bt(Ic,"onAnimationIteration");bt(jc,"onAnimationStart");bt("dblclick","onDoubleClick");bt("focusin","onFocus");bt("focusout","onBlur");bt(Uc,"onTransitionEnd");Qn("onMouseEnter",["mouseout","mouseover"]);Qn("onMouseLeave",["mouseout","mouseover"]);Qn("onPointerEnter",["pointerout","pointerover"]);Qn("onPointerLeave",["pointerout","pointerover"]);xn("onChange","change click focusin focusout input keydown keyup selectionchange".split(" "));xn("onSelect","focusout contextmenu dragend focusin keydown keyup mousedown mouseup selectionchange".split(" "));xn("onBeforeInput",["compositionend","keypress","textInput","paste"]);xn("onCompositionEnd","compositionend focusout keydown keypress keyup mousedown".split(" "));xn("onCompositionStart","compositionstart focusout keydown keypress keyup mousedown".split(" "));xn("onCompositionUpdate","compositionupdate focusout keydown keypress keyup mousedown".split(" "));var hr="abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting".split(" "),Yp=new Set("cancel close invalid load scroll toggle".split(" ").concat(hr));function ha(e,t,n){var r=e.type||"unknown-event";e.currentTarget=n,Yd(r,t,void 0,e),e.currentTarget=null}function Bc(e,t){t=(t&4)!==0;for(var n=0;n<e.length;n++){var r=e[n],l=r.event;r=r.listeners;e:{var i=void 0;if(t)for(var o=r.length-1;0<=o;o--){var u=r[o],s=u.instance,c=u.currentTarget;if(u=u.listener,s!==i&&l.isPropagationStopped())break e;ha(l,u,c),i=s}else for(o=0;o<r.length;o++){if(u=r[o],s=u.instance,c=u.currentTarget,u=u.listener,s!==i&&l.isPropagationStopped())break e;ha(l,u,c),i=s}}}if(Il)throw e=Fo,Il=!1,Fo=null,e}function ee(e,t){var n=t[$o];n===void 0&&(n=t[$o]=new Set);var r=e+"__bubble";n.has(r)||($c(t,e,2,!1),n.add(r))}function lo(e,t,n){var r=0;t&&(r|=4),$c(n,e,r,t)}var yl="_reactListening"+Math.random().toString(36).slice(2);function Rr(e){if(!e[yl]){e[yl]=!0,Ga.forEach(function(n){n!=="selectionchange"&&(Yp.has(n)||lo(n,!1,e),lo(n,!0,e))});var t=e.nodeType===9?e:e.ownerDocument;t===null||t[yl]||(t[yl]=!0,lo("selectionchange",!1,t))}}function $c(e,t,n,r){switch(_c(t)){case 1:var l=sp;break;case 4:l=ap;break;default:l=wu}n=l.bind(null,t,n,e),l=void 0,!Lo||t!=="touchstart"&&t!=="touchmove"&&t!=="wheel"||(l=!0),r?l!==void 0?e.addEventListener(t,n,{capture:!0,passive:l}):e.addEventListener(t,n,!0):l!==void 0?e.addEventListener(t,n,{passive:l}):e.addEventListener(t,n,!1)}function io(e,t,n,r,l){var i=r;if(!(t&1)&&!(t&2)&&r!==null)e:for(;;){if(r===null)return;var o=r.tag;if(o===3||o===4){var u=r.stateNode.containerInfo;if(u===l||u.nodeType===8&&u.parentNode===l)break;if(o===4)for(o=r.return;o!==null;){var s=o.tag;if((s===3||s===4)&&(s=o.stateNode.containerInfo,s===l||s.nodeType===8&&s.parentNode===l))return;o=o.return}for(;u!==null;){if(o=cn(u),o===null)return;if(s=o.tag,s===5||s===6){r=i=o;continue e}u=u.parentNode}}r=r.return}fc(function(){var c=i,v=hu(n),g=[];e:{var m=Vc.get(e);if(m!==void 0){var E=ku,C=e;switch(e){case"keypress":if(Tl(n)===0)break e;case"keydown":case"keyup":E=Cp;break;case"focusin":C="focus",E=to;break;case"focusout":C="blur",E=to;break;case"beforeblur":case"afterblur":E=to;break;case"click":if(n.button===2)break e;case"auxclick":case"dblclick":case"mousedown":case"mousemove":case"mouseup":case"mouseout":case"mouseover":case"contextmenu":E=na;break;case"drag":case"dragend":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"dragstart":case"drop":E=dp;break;case"touchcancel":case"touchend":case"touchmove":case"touchstart":E=Tp;break;case Ac:case Ic:case jc:E=hp;break;case Uc:E=zp;break;case"scroll":E=cp;break;case"wheel":E=Lp;break;case"copy":case"cut":case"paste":E=vp;break;case"gotpointercapture":case"lostpointercapture":case"pointercancel":case"pointerdown":case"pointermove":case"pointerout":case"pointerover":case"pointerup":E=la}var N=(t&4)!==0,H=!N&&e==="scroll",f=N?m!==null?m+"Capture":null:m;N=[];for(var a=c,p;a!==null;){p=a;var y=p.stateNode;if(p.tag===5&&y!==null&&(p=y,f!==null&&(y=Tr(a,f),y!=null&&N.push(Dr(a,y,p)))),H)break;a=a.return}0<N.length&&(m=new E(m,C,null,n,v),g.push({event:m,listeners:N}))}}if(!(t&7)){e:{if(m=e==="mouseover"||e==="pointerover",E=e==="mouseout"||e==="pointerout",m&&n!==zo&&(C=n.relatedTarget||n.fromElement)&&(cn(C)||C[Pt]))break e;if((E||m)&&(m=v.window===v?v:(m=v.ownerDocument)?m.defaultView||m.parentWindow:window,E?(C=n.relatedTarget||n.toElement,E=c,C=C?cn(C):null,C!==null&&(H=kn(C),C!==H||C.tag!==5&&C.tag!==6)&&(C=null)):(E=null,C=c),E!==C)){if(N=na,y="onMouseLeave",f="onMouseEnter",a="mouse",(e==="pointerout"||e==="pointerover")&&(N=la,y="onPointerLeave",f="onPointerEnter",a="pointer"),H=E==null?m:Fn(E),p=C==null?m:Fn(C),m=new N(y,a+"leave",E,n,v),m.target=H,m.relatedTarget=p,y=null,cn(v)===c&&(N=new N(f,a+"enter",C,n,v),N.target=p,N.relatedTarget=H,y=N),H=y,E&&C)t:{for(N=E,f=C,a=0,p=N;p;p=Nn(p))a++;for(p=0,y=f;y;y=Nn(y))p++;for(;0<a-p;)N=Nn(N),a--;for(;0<p-a;)f=Nn(f),p--;for(;a--;){if(N===f||f!==null&&N===f.alternate)break t;N=Nn(N),f=Nn(f)}N=null}else N=null;E!==null&&ga(g,m,E,N,!1),C!==null&&H!==null&&ga(g,H,C,N,!0)}}e:{if(m=c?Fn(c):window,E=m.nodeName&&m.nodeName.toLowerCase(),E==="select"||E==="input"&&m.type==="file")var _=jp;else if(ua(m))if(Lc)_=$p;else{_=Vp;var z=Up}else(E=m.nodeName)&&E.toLowerCase()==="input"&&(m.type==="checkbox"||m.type==="radio")&&(_=Bp);if(_&&(_=_(e,c))){Mc(g,_,n,v);break e}z&&z(e,m,c),e==="focusout"&&(z=m._wrapperState)&&z.controlled&&m.type==="number"&&Co(m,"number",m.value)}switch(z=c?Fn(c):window,e){case"focusin":(ua(z)||z.contentEditable==="true")&&(Mn=z,Ao=c,xr=null);break;case"focusout":xr=Ao=Mn=null;break;case"mousedown":Io=!0;break;case"contextmenu":case"mouseup":case"dragend":Io=!1,fa(g,n,v);break;case"selectionchange":if(Qp)break;case"keydown":case"keyup":fa(g,n,v)}var d;if(Eu)e:{switch(e){case"compositionstart":var h="onCompositionStart";break e;case"compositionend":h="onCompositionEnd";break e;case"compositionupdate":h="onCompositionUpdate";break e}h=void 0}else zn?Pc(e,n)&&(h="onCompositionEnd"):e==="keydown"&&n.keyCode===229&&(h="onCompositionStart");h&&(Tc&&n.locale!=="ko"&&(zn||h!=="onCompositionStart"?h==="onCompositionEnd"&&zn&&(d=Nc()):(Bt=v,xu="value"in Bt?Bt.value:Bt.textContent,zn=!0)),z=$l(c,h),0<z.length&&(h=new ra(h,e,null,n,v),g.push({event:h,listeners:z}),d?h.data=d:(d=zc(n),d!==null&&(h.data=d)))),(d=Rp?Dp(e,n):Op(e,n))&&(c=$l(c,"onBeforeInput"),0<c.length&&(v=new ra("onBeforeInput","beforeinput",null,n,v),g.push({event:v,listeners:c}),v.data=d))}Bc(g,t)})}function Dr(e,t,n){return{instance:e,listener:t,currentTarget:n}}function $l(e,t){for(var n=t+"Capture",r=[];e!==null;){var l=e,i=l.stateNode;l.tag===5&&i!==null&&(l=i,i=Tr(e,n),i!=null&&r.unshift(Dr(e,i,l)),i=Tr(e,t),i!=null&&r.push(Dr(e,i,l))),e=e.return}return r}function Nn(e){if(e===null)return null;do e=e.return;while(e&&e.tag!==5);return e||null}function ga(e,t,n,r,l){for(var i=t._reactName,o=[];n!==null&&n!==r;){var u=n,s=u.alternate,c=u.stateNode;if(s!==null&&s===r)break;u.tag===5&&c!==null&&(u=c,l?(s=Tr(n,i),s!=null&&o.unshift(Dr(n,s,u))):l||(s=Tr(n,i),s!=null&&o.push(Dr(n,s,u)))),n=n.return}o.length!==0&&e.push({event:t,listeners:o})}var Kp=/\r\n?/g,Xp=/\u0000|\uFFFD/g;function va(e){return(typeof e=="string"?e:""+e).replace(Kp,`
`).replace(Xp,"")}function wl(e,t,n){if(t=va(t),va(e)!==t&&n)throw Error(x(425))}function Hl(){}var jo=null,Uo=null;function Vo(e,t){return e==="textarea"||e==="noscript"||typeof t.children=="string"||typeof t.children=="number"||typeof t.dangerouslySetInnerHTML=="object"&&t.dangerouslySetInnerHTML!==null&&t.dangerouslySetInnerHTML.__html!=null}var Bo=typeof setTimeout=="function"?setTimeout:void 0,Gp=typeof clearTimeout=="function"?clearTimeout:void 0,ya=typeof Promise=="function"?Promise:void 0,qp=typeof queueMicrotask=="function"?queueMicrotask:typeof ya<"u"?function(e){return ya.resolve(null).then(e).catch(Zp)}:Bo;function Zp(e){setTimeout(function(){throw e})}function oo(e,t){var n=t,r=0;do{var l=n.nextSibling;if(e.removeChild(n),l&&l.nodeType===8)if(n=l.data,n==="/$"){if(r===0){e.removeChild(l),Mr(t);return}r--}else n!=="$"&&n!=="$?"&&n!=="$!"||r++;n=l}while(n);Mr(t)}function Yt(e){for(;e!=null;e=e.nextSibling){var t=e.nodeType;if(t===1||t===3)break;if(t===8){if(t=e.data,t==="$"||t==="$!"||t==="$?")break;if(t==="/$")return null}}return e}function wa(e){e=e.previousSibling;for(var t=0;e;){if(e.nodeType===8){var n=e.data;if(n==="$"||n==="$!"||n==="$?"){if(t===0)return e;t--}else n==="/$"&&t++}e=e.previousSibling}return null}var bn=Math.random().toString(36).slice(2),gt="__reactFiber$"+bn,Or="__reactProps$"+bn,Pt="__reactContainer$"+bn,$o="__reactEvents$"+bn,Jp="__reactListeners$"+bn,bp="__reactHandles$"+bn;function cn(e){var t=e[gt];if(t)return t;for(var n=e.parentNode;n;){if(t=n[Pt]||n[gt]){if(n=t.alternate,t.child!==null||n!==null&&n.child!==null)for(e=wa(e);e!==null;){if(n=e[gt])return n;e=wa(e)}return t}e=n,n=e.parentNode}return null}function Wr(e){return e=e[gt]||e[Pt],!e||e.tag!==5&&e.tag!==6&&e.tag!==13&&e.tag!==3?null:e}function Fn(e){if(e.tag===5||e.tag===6)return e.stateNode;throw Error(x(33))}function ai(e){return e[Or]||null}var Ho=[],Rn=-1;function en(e){return{current:e}}function te(e){0>Rn||(e.current=Ho[Rn],Ho[Rn]=null,Rn--)}function Z(e,t){Rn++,Ho[Rn]=e.current,e.current=t}var Jt={},Pe=en(Jt),je=en(!1),hn=Jt;function Yn(e,t){var n=e.type.contextTypes;if(!n)return Jt;var r=e.stateNode;if(r&&r.__reactInternalMemoizedUnmaskedChildContext===t)return r.__reactInternalMemoizedMaskedChildContext;var l={},i;for(i in n)l[i]=t[i];return r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=t,e.__reactInternalMemoizedMaskedChildContext=l),l}function Ue(e){return e=e.childContextTypes,e!=null}function Wl(){te(je),te(Pe)}function xa(e,t,n){if(Pe.current!==Jt)throw Error(x(168));Z(Pe,t),Z(je,n)}function Hc(e,t,n){var r=e.stateNode;if(t=t.childContextTypes,typeof r.getChildContext!="function")return n;r=r.getChildContext();for(var l in r)if(!(l in t))throw Error(x(108,Ud(e)||"Unknown",l));return oe({},n,r)}function Ql(e){return e=(e=e.stateNode)&&e.__reactInternalMemoizedMergedChildContext||Jt,hn=Pe.current,Z(Pe,e),Z(je,je.current),!0}function ka(e,t,n){var r=e.stateNode;if(!r)throw Error(x(169));n?(e=Hc(e,t,hn),r.__reactInternalMemoizedMergedChildContext=e,te(je),te(Pe),Z(Pe,e)):te(je),Z(je,n)}var Et=null,ci=!1,uo=!1;function Wc(e){Et===null?Et=[e]:Et.push(e)}function em(e){ci=!0,Wc(e)}function tn(){if(!uo&&Et!==null){uo=!0;var e=0,t=B;try{var n=Et;for(B=1;e<n.length;e++){var r=n[e];do r=r(!0);while(r!==null)}Et=null,ci=!1}catch(l){throw Et!==null&&(Et=Et.slice(e+1)),hc(gu,tn),l}finally{B=t,uo=!1}}return null}var Dn=[],On=0,Yl=null,Kl=0,qe=[],Ze=0,gn=null,Ct=1,_t="";function sn(e,t){Dn[On++]=Kl,Dn[On++]=Yl,Yl=e,Kl=t}function Qc(e,t,n){qe[Ze++]=Ct,qe[Ze++]=_t,qe[Ze++]=gn,gn=e;var r=Ct;e=_t;var l=32-st(r)-1;r&=~(1<<l),n+=1;var i=32-st(t)+l;if(30<i){var o=l-l%5;i=(r&(1<<o)-1).toString(32),r>>=o,l-=o,Ct=1<<32-st(t)+l|n<<l|r,_t=i+e}else Ct=1<<i|n<<l|r,_t=e}function _u(e){e.return!==null&&(sn(e,1),Qc(e,1,0))}function Nu(e){for(;e===Yl;)Yl=Dn[--On],Dn[On]=null,Kl=Dn[--On],Dn[On]=null;for(;e===gn;)gn=qe[--Ze],qe[Ze]=null,_t=qe[--Ze],qe[Ze]=null,Ct=qe[--Ze],qe[Ze]=null}var We=null,He=null,re=!1,ut=null;function Yc(e,t){var n=Je(5,null,null,0);n.elementType="DELETED",n.stateNode=t,n.return=e,t=e.deletions,t===null?(e.deletions=[n],e.flags|=16):t.push(n)}function Sa(e,t){switch(e.tag){case 5:var n=e.type;return t=t.nodeType!==1||n.toLowerCase()!==t.nodeName.toLowerCase()?null:t,t!==null?(e.stateNode=t,We=e,He=Yt(t.firstChild),!0):!1;case 6:return t=e.pendingProps===""||t.nodeType!==3?null:t,t!==null?(e.stateNode=t,We=e,He=null,!0):!1;case 13:return t=t.nodeType!==8?null:t,t!==null?(n=gn!==null?{id:Ct,overflow:_t}:null,e.memoizedState={dehydrated:t,treeContext:n,retryLane:1073741824},n=Je(18,null,null,0),n.stateNode=t,n.return=e,e.child=n,We=e,He=null,!0):!1;default:return!1}}function Wo(e){return(e.mode&1)!==0&&(e.flags&128)===0}function Qo(e){if(re){var t=He;if(t){var n=t;if(!Sa(e,t)){if(Wo(e))throw Error(x(418));t=Yt(n.nextSibling);var r=We;t&&Sa(e,t)?Yc(r,n):(e.flags=e.flags&-4097|2,re=!1,We=e)}}else{if(Wo(e))throw Error(x(418));e.flags=e.flags&-4097|2,re=!1,We=e}}}function Ea(e){for(e=e.return;e!==null&&e.tag!==5&&e.tag!==3&&e.tag!==13;)e=e.return;We=e}function xl(e){if(e!==We)return!1;if(!re)return Ea(e),re=!0,!1;var t;if((t=e.tag!==3)&&!(t=e.tag!==5)&&(t=e.type,t=t!=="head"&&t!=="body"&&!Vo(e.type,e.memoizedProps)),t&&(t=He)){if(Wo(e))throw Kc(),Error(x(418));for(;t;)Yc(e,t),t=Yt(t.nextSibling)}if(Ea(e),e.tag===13){if(e=e.memoizedState,e=e!==null?e.dehydrated:null,!e)throw Error(x(317));e:{for(e=e.nextSibling,t=0;e;){if(e.nodeType===8){var n=e.data;if(n==="/$"){if(t===0){He=Yt(e.nextSibling);break e}t--}else n!=="$"&&n!=="$!"&&n!=="$?"||t++}e=e.nextSibling}He=null}}else He=We?Yt(e.stateNode.nextSibling):null;return!0}function Kc(){for(var e=He;e;)e=Yt(e.nextSibling)}function Kn(){He=We=null,re=!1}function Tu(e){ut===null?ut=[e]:ut.push(e)}var tm=Lt.ReactCurrentBatchConfig;function sr(e,t,n){if(e=n.ref,e!==null&&typeof e!="function"&&typeof e!="object"){if(n._owner){if(n=n._owner,n){if(n.tag!==1)throw Error(x(309));var r=n.stateNode}if(!r)throw Error(x(147,e));var l=r,i=""+e;return t!==null&&t.ref!==null&&typeof t.ref=="function"&&t.ref._stringRef===i?t.ref:(t=function(o){var u=l.refs;o===null?delete u[i]:u[i]=o},t._stringRef=i,t)}if(typeof e!="string")throw Error(x(284));if(!n._owner)throw Error(x(290,e))}return e}function kl(e,t){throw e=Object.prototype.toString.call(t),Error(x(31,e==="[object Object]"?"object with keys {"+Object.keys(t).join(", ")+"}":e))}function Ca(e){var t=e._init;return t(e._payload)}function Xc(e){function t(f,a){if(e){var p=f.deletions;p===null?(f.deletions=[a],f.flags|=16):p.push(a)}}function n(f,a){if(!e)return null;for(;a!==null;)t(f,a),a=a.sibling;return null}function r(f,a){for(f=new Map;a!==null;)a.key!==null?f.set(a.key,a):f.set(a.index,a),a=a.sibling;return f}function l(f,a){return f=qt(f,a),f.index=0,f.sibling=null,f}function i(f,a,p){return f.index=p,e?(p=f.alternate,p!==null?(p=p.index,p<a?(f.flags|=2,a):p):(f.flags|=2,a)):(f.flags|=1048576,a)}function o(f){return e&&f.alternate===null&&(f.flags|=2),f}function u(f,a,p,y){return a===null||a.tag!==6?(a=ho(p,f.mode,y),a.return=f,a):(a=l(a,p),a.return=f,a)}function s(f,a,p,y){var _=p.type;return _===Pn?v(f,a,p.props.children,y,p.key):a!==null&&(a.elementType===_||typeof _=="object"&&_!==null&&_.$$typeof===It&&Ca(_)===a.type)?(y=l(a,p.props),y.ref=sr(f,a,p),y.return=f,y):(y=Dl(p.type,p.key,p.props,null,f.mode,y),y.ref=sr(f,a,p),y.return=f,y)}function c(f,a,p,y){return a===null||a.tag!==4||a.stateNode.containerInfo!==p.containerInfo||a.stateNode.implementation!==p.implementation?(a=go(p,f.mode,y),a.return=f,a):(a=l(a,p.children||[]),a.return=f,a)}function v(f,a,p,y,_){return a===null||a.tag!==7?(a=mn(p,f.mode,y,_),a.return=f,a):(a=l(a,p),a.return=f,a)}function g(f,a,p){if(typeof a=="string"&&a!==""||typeof a=="number")return a=ho(""+a,f.mode,p),a.return=f,a;if(typeof a=="object"&&a!==null){switch(a.$$typeof){case ol:return p=Dl(a.type,a.key,a.props,null,f.mode,p),p.ref=sr(f,null,a),p.return=f,p;case Tn:return a=go(a,f.mode,p),a.return=f,a;case It:var y=a._init;return g(f,y(a._payload),p)}if(pr(a)||lr(a))return a=mn(a,f.mode,p,null),a.return=f,a;kl(f,a)}return null}function m(f,a,p,y){var _=a!==null?a.key:null;if(typeof p=="string"&&p!==""||typeof p=="number")return _!==null?null:u(f,a,""+p,y);if(typeof p=="object"&&p!==null){switch(p.$$typeof){case ol:return p.key===_?s(f,a,p,y):null;case Tn:return p.key===_?c(f,a,p,y):null;case It:return _=p._init,m(f,a,_(p._payload),y)}if(pr(p)||lr(p))return _!==null?null:v(f,a,p,y,null);kl(f,p)}return null}function E(f,a,p,y,_){if(typeof y=="string"&&y!==""||typeof y=="number")return f=f.get(p)||null,u(a,f,""+y,_);if(typeof y=="object"&&y!==null){switch(y.$$typeof){case ol:return f=f.get(y.key===null?p:y.key)||null,s(a,f,y,_);case Tn:return f=f.get(y.key===null?p:y.key)||null,c(a,f,y,_);case It:var z=y._init;return E(f,a,p,z(y._payload),_)}if(pr(y)||lr(y))return f=f.get(p)||null,v(a,f,y,_,null);kl(a,y)}return null}function C(f,a,p,y){for(var _=null,z=null,d=a,h=a=0,S=null;d!==null&&h<p.length;h++){d.index>h?(S=d,d=null):S=d.sibling;var w=m(f,d,p[h],y);if(w===null){d===null&&(d=S);break}e&&d&&w.alternate===null&&t(f,d),a=i(w,a,h),z===null?_=w:z.sibling=w,z=w,d=S}if(h===p.length)return n(f,d),re&&sn(f,h),_;if(d===null){for(;h<p.length;h++)d=g(f,p[h],y),d!==null&&(a=i(d,a,h),z===null?_=d:z.sibling=d,z=d);return re&&sn(f,h),_}for(d=r(f,d);h<p.length;h++)S=E(d,f,h,p[h],y),S!==null&&(e&&S.alternate!==null&&d.delete(S.key===null?h:S.key),a=i(S,a,h),z===null?_=S:z.sibling=S,z=S);return e&&d.forEach(function(P){return t(f,P)}),re&&sn(f,h),_}function N(f,a,p,y){var _=lr(p);if(typeof _!="function")throw Error(x(150));if(p=_.call(p),p==null)throw Error(x(151));for(var z=_=null,d=a,h=a=0,S=null,w=p.next();d!==null&&!w.done;h++,w=p.next()){d.index>h?(S=d,d=null):S=d.sibling;var P=m(f,d,w.value,y);if(P===null){d===null&&(d=S);break}e&&d&&P.alternate===null&&t(f,d),a=i(P,a,h),z===null?_=P:z.sibling=P,z=P,d=S}if(w.done)return n(f,d),re&&sn(f,h),_;if(d===null){for(;!w.done;h++,w=p.next())w=g(f,w.value,y),w!==null&&(a=i(w,a,h),z===null?_=w:z.sibling=w,z=w);return re&&sn(f,h),_}for(d=r(f,d);!w.done;h++,w=p.next())w=E(d,f,h,w.value,y),w!==null&&(e&&w.alternate!==null&&d.delete(w.key===null?h:w.key),a=i(w,a,h),z===null?_=w:z.sibling=w,z=w);return e&&d.forEach(function(R){return t(f,R)}),re&&sn(f,h),_}function H(f,a,p,y){if(typeof p=="object"&&p!==null&&p.type===Pn&&p.key===null&&(p=p.props.children),typeof p=="object"&&p!==null){switch(p.$$typeof){case ol:e:{for(var _=p.key,z=a;z!==null;){if(z.key===_){if(_=p.type,_===Pn){if(z.tag===7){n(f,z.sibling),a=l(z,p.props.children),a.return=f,f=a;break e}}else if(z.elementType===_||typeof _=="object"&&_!==null&&_.$$typeof===It&&Ca(_)===z.type){n(f,z.sibling),a=l(z,p.props),a.ref=sr(f,z,p),a.return=f,f=a;break e}n(f,z);break}else t(f,z);z=z.sibling}p.type===Pn?(a=mn(p.props.children,f.mode,y,p.key),a.return=f,f=a):(y=Dl(p.type,p.key,p.props,null,f.mode,y),y.ref=sr(f,a,p),y.return=f,f=y)}return o(f);case Tn:e:{for(z=p.key;a!==null;){if(a.key===z)if(a.tag===4&&a.stateNode.containerInfo===p.containerInfo&&a.stateNode.implementation===p.implementation){n(f,a.sibling),a=l(a,p.children||[]),a.return=f,f=a;break e}else{n(f,a);break}else t(f,a);a=a.sibling}a=go(p,f.mode,y),a.return=f,f=a}return o(f);case It:return z=p._init,H(f,a,z(p._payload),y)}if(pr(p))return C(f,a,p,y);if(lr(p))return N(f,a,p,y);kl(f,p)}return typeof p=="string"&&p!==""||typeof p=="number"?(p=""+p,a!==null&&a.tag===6?(n(f,a.sibling),a=l(a,p),a.return=f,f=a):(n(f,a),a=ho(p,f.mode,y),a.return=f,f=a),o(f)):n(f,a)}return H}var Xn=Xc(!0),Gc=Xc(!1),Xl=en(null),Gl=null,An=null,Pu=null;function zu(){Pu=An=Gl=null}function Mu(e){var t=Xl.current;te(Xl),e._currentValue=t}function Yo(e,t,n){for(;e!==null;){var r=e.alternate;if((e.childLanes&t)!==t?(e.childLanes|=t,r!==null&&(r.childLanes|=t)):r!==null&&(r.childLanes&t)!==t&&(r.childLanes|=t),e===n)break;e=e.return}}function Hn(e,t){Gl=e,Pu=An=null,e=e.dependencies,e!==null&&e.firstContext!==null&&(e.lanes&t&&(Ie=!0),e.firstContext=null)}function et(e){var t=e._currentValue;if(Pu!==e)if(e={context:e,memoizedValue:t,next:null},An===null){if(Gl===null)throw Error(x(308));An=e,Gl.dependencies={lanes:0,firstContext:e}}else An=An.next=e;return t}var fn=null;function Lu(e){fn===null?fn=[e]:fn.push(e)}function qc(e,t,n,r){var l=t.interleaved;return l===null?(n.next=n,Lu(t)):(n.next=l.next,l.next=n),t.interleaved=n,zt(e,r)}function zt(e,t){e.lanes|=t;var n=e.alternate;for(n!==null&&(n.lanes|=t),n=e,e=e.return;e!==null;)e.childLanes|=t,n=e.alternate,n!==null&&(n.childLanes|=t),n=e,e=e.return;return n.tag===3?n.stateNode:null}var jt=!1;function Fu(e){e.updateQueue={baseState:e.memoizedState,firstBaseUpdate:null,lastBaseUpdate:null,shared:{pending:null,interleaved:null,lanes:0},effects:null}}function Zc(e,t){e=e.updateQueue,t.updateQueue===e&&(t.updateQueue={baseState:e.baseState,firstBaseUpdate:e.firstBaseUpdate,lastBaseUpdate:e.lastBaseUpdate,shared:e.shared,effects:e.effects})}function Nt(e,t){return{eventTime:e,lane:t,tag:0,payload:null,callback:null,next:null}}function Kt(e,t,n){var r=e.updateQueue;if(r===null)return null;if(r=r.shared,j&2){var l=r.pending;return l===null?t.next=t:(t.next=l.next,l.next=t),r.pending=t,zt(e,n)}return l=r.interleaved,l===null?(t.next=t,Lu(r)):(t.next=l.next,l.next=t),r.interleaved=t,zt(e,n)}function Pl(e,t,n){if(t=t.updateQueue,t!==null&&(t=t.shared,(n&4194240)!==0)){var r=t.lanes;r&=e.pendingLanes,n|=r,t.lanes=n,vu(e,n)}}function _a(e,t){var n=e.updateQueue,r=e.alternate;if(r!==null&&(r=r.updateQueue,n===r)){var l=null,i=null;if(n=n.firstBaseUpdate,n!==null){do{var o={eventTime:n.eventTime,lane:n.lane,tag:n.tag,payload:n.payload,callback:n.callback,next:null};i===null?l=i=o:i=i.next=o,n=n.next}while(n!==null);i===null?l=i=t:i=i.next=t}else l=i=t;n={baseState:r.baseState,firstBaseUpdate:l,lastBaseUpdate:i,shared:r.shared,effects:r.effects},e.updateQueue=n;return}e=n.lastBaseUpdate,e===null?n.firstBaseUpdate=t:e.next=t,n.lastBaseUpdate=t}function ql(e,t,n,r){var l=e.updateQueue;jt=!1;var i=l.firstBaseUpdate,o=l.lastBaseUpdate,u=l.shared.pending;if(u!==null){l.shared.pending=null;var s=u,c=s.next;s.next=null,o===null?i=c:o.next=c,o=s;var v=e.alternate;v!==null&&(v=v.updateQueue,u=v.lastBaseUpdate,u!==o&&(u===null?v.firstBaseUpdate=c:u.next=c,v.lastBaseUpdate=s))}if(i!==null){var g=l.baseState;o=0,v=c=s=null,u=i;do{var m=u.lane,E=u.eventTime;if((r&m)===m){v!==null&&(v=v.next={eventTime:E,lane:0,tag:u.tag,payload:u.payload,callback:u.callback,next:null});e:{var C=e,N=u;switch(m=t,E=n,N.tag){case 1:if(C=N.payload,typeof C=="function"){g=C.call(E,g,m);break e}g=C;break e;case 3:C.flags=C.flags&-65537|128;case 0:if(C=N.payload,m=typeof C=="function"?C.call(E,g,m):C,m==null)break e;g=oe({},g,m);break e;case 2:jt=!0}}u.callback!==null&&u.lane!==0&&(e.flags|=64,m=l.effects,m===null?l.effects=[u]:m.push(u))}else E={eventTime:E,lane:m,tag:u.tag,payload:u.payload,callback:u.callback,next:null},v===null?(c=v=E,s=g):v=v.next=E,o|=m;if(u=u.next,u===null){if(u=l.shared.pending,u===null)break;m=u,u=m.next,m.next=null,l.lastBaseUpdate=m,l.shared.pending=null}}while(!0);if(v===null&&(s=g),l.baseState=s,l.firstBaseUpdate=c,l.lastBaseUpdate=v,t=l.shared.interleaved,t!==null){l=t;do o|=l.lane,l=l.next;while(l!==t)}else i===null&&(l.shared.lanes=0);yn|=o,e.lanes=o,e.memoizedState=g}}function Na(e,t,n){if(e=t.effects,t.effects=null,e!==null)for(t=0;t<e.length;t++){var r=e[t],l=r.callback;if(l!==null){if(r.callback=null,r=n,typeof l!="function")throw Error(x(191,l));l.call(r)}}}var Qr={},yt=en(Qr),Ar=en(Qr),Ir=en(Qr);function dn(e){if(e===Qr)throw Error(x(174));return e}function Ru(e,t){switch(Z(Ir,t),Z(Ar,e),Z(yt,Qr),e=t.nodeType,e){case 9:case 11:t=(t=t.documentElement)?t.namespaceURI:No(null,"");break;default:e=e===8?t.parentNode:t,t=e.namespaceURI||null,e=e.tagName,t=No(t,e)}te(yt),Z(yt,t)}function Gn(){te(yt),te(Ar),te(Ir)}function Jc(e){dn(Ir.current);var t=dn(yt.current),n=No(t,e.type);t!==n&&(Z(Ar,e),Z(yt,n))}function Du(e){Ar.current===e&&(te(yt),te(Ar))}var le=en(0);function Zl(e){for(var t=e;t!==null;){if(t.tag===13){var n=t.memoizedState;if(n!==null&&(n=n.dehydrated,n===null||n.data==="$?"||n.data==="$!"))return t}else if(t.tag===19&&t.memoizedProps.revealOrder!==void 0){if(t.flags&128)return t}else if(t.child!==null){t.child.return=t,t=t.child;continue}if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return null;t=t.return}t.sibling.return=t.return,t=t.sibling}return null}var so=[];function Ou(){for(var e=0;e<so.length;e++)so[e]._workInProgressVersionPrimary=null;so.length=0}var zl=Lt.ReactCurrentDispatcher,ao=Lt.ReactCurrentBatchConfig,vn=0,ie=null,he=null,we=null,Jl=!1,kr=!1,jr=0,nm=0;function _e(){throw Error(x(321))}function Au(e,t){if(t===null)return!1;for(var n=0;n<t.length&&n<e.length;n++)if(!ct(e[n],t[n]))return!1;return!0}function Iu(e,t,n,r,l,i){if(vn=i,ie=t,t.memoizedState=null,t.updateQueue=null,t.lanes=0,zl.current=e===null||e.memoizedState===null?om:um,e=n(r,l),kr){i=0;do{if(kr=!1,jr=0,25<=i)throw Error(x(301));i+=1,we=he=null,t.updateQueue=null,zl.current=sm,e=n(r,l)}while(kr)}if(zl.current=bl,t=he!==null&&he.next!==null,vn=0,we=he=ie=null,Jl=!1,t)throw Error(x(300));return e}function ju(){var e=jr!==0;return jr=0,e}function ht(){var e={memoizedState:null,baseState:null,baseQueue:null,queue:null,next:null};return we===null?ie.memoizedState=we=e:we=we.next=e,we}function tt(){if(he===null){var e=ie.alternate;e=e!==null?e.memoizedState:null}else e=he.next;var t=we===null?ie.memoizedState:we.next;if(t!==null)we=t,he=e;else{if(e===null)throw Error(x(310));he=e,e={memoizedState:he.memoizedState,baseState:he.baseState,baseQueue:he.baseQueue,queue:he.queue,next:null},we===null?ie.memoizedState=we=e:we=we.next=e}return we}function Ur(e,t){return typeof t=="function"?t(e):t}function co(e){var t=tt(),n=t.queue;if(n===null)throw Error(x(311));n.lastRenderedReducer=e;var r=he,l=r.baseQueue,i=n.pending;if(i!==null){if(l!==null){var o=l.next;l.next=i.next,i.next=o}r.baseQueue=l=i,n.pending=null}if(l!==null){i=l.next,r=r.baseState;var u=o=null,s=null,c=i;do{var v=c.lane;if((vn&v)===v)s!==null&&(s=s.next={lane:0,action:c.action,hasEagerState:c.hasEagerState,eagerState:c.eagerState,next:null}),r=c.hasEagerState?c.eagerState:e(r,c.action);else{var g={lane:v,action:c.action,hasEagerState:c.hasEagerState,eagerState:c.eagerState,next:null};s===null?(u=s=g,o=r):s=s.next=g,ie.lanes|=v,yn|=v}c=c.next}while(c!==null&&c!==i);s===null?o=r:s.next=u,ct(r,t.memoizedState)||(Ie=!0),t.memoizedState=r,t.baseState=o,t.baseQueue=s,n.lastRenderedState=r}if(e=n.interleaved,e!==null){l=e;do i=l.lane,ie.lanes|=i,yn|=i,l=l.next;while(l!==e)}else l===null&&(n.lanes=0);return[t.memoizedState,n.dispatch]}function fo(e){var t=tt(),n=t.queue;if(n===null)throw Error(x(311));n.lastRenderedReducer=e;var r=n.dispatch,l=n.pending,i=t.memoizedState;if(l!==null){n.pending=null;var o=l=l.next;do i=e(i,o.action),o=o.next;while(o!==l);ct(i,t.memoizedState)||(Ie=!0),t.memoizedState=i,t.baseQueue===null&&(t.baseState=i),n.lastRenderedState=i}return[i,r]}function bc(){}function ef(e,t){var n=ie,r=tt(),l=t(),i=!ct(r.memoizedState,l);if(i&&(r.memoizedState=l,Ie=!0),r=r.queue,Uu(rf.bind(null,n,r,e),[e]),r.getSnapshot!==t||i||we!==null&&we.memoizedState.tag&1){if(n.flags|=2048,Vr(9,nf.bind(null,n,r,l,t),void 0,null),xe===null)throw Error(x(349));vn&30||tf(n,t,l)}return l}function tf(e,t,n){e.flags|=16384,e={getSnapshot:t,value:n},t=ie.updateQueue,t===null?(t={lastEffect:null,stores:null},ie.updateQueue=t,t.stores=[e]):(n=t.stores,n===null?t.stores=[e]:n.push(e))}function nf(e,t,n,r){t.value=n,t.getSnapshot=r,lf(t)&&of(e)}function rf(e,t,n){return n(function(){lf(t)&&of(e)})}function lf(e){var t=e.getSnapshot;e=e.value;try{var n=t();return!ct(e,n)}catch{return!0}}function of(e){var t=zt(e,1);t!==null&&at(t,e,1,-1)}function Ta(e){var t=ht();return typeof e=="function"&&(e=e()),t.memoizedState=t.baseState=e,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:Ur,lastRenderedState:e},t.queue=e,e=e.dispatch=im.bind(null,ie,e),[t.memoizedState,e]}function Vr(e,t,n,r){return e={tag:e,create:t,destroy:n,deps:r,next:null},t=ie.updateQueue,t===null?(t={lastEffect:null,stores:null},ie.updateQueue=t,t.lastEffect=e.next=e):(n=t.lastEffect,n===null?t.lastEffect=e.next=e:(r=n.next,n.next=e,e.next=r,t.lastEffect=e)),e}function uf(){return tt().memoizedState}function Ml(e,t,n,r){var l=ht();ie.flags|=e,l.memoizedState=Vr(1|t,n,void 0,r===void 0?null:r)}function fi(e,t,n,r){var l=tt();r=r===void 0?null:r;var i=void 0;if(he!==null){var o=he.memoizedState;if(i=o.destroy,r!==null&&Au(r,o.deps)){l.memoizedState=Vr(t,n,i,r);return}}ie.flags|=e,l.memoizedState=Vr(1|t,n,i,r)}function Pa(e,t){return Ml(8390656,8,e,t)}function Uu(e,t){return fi(2048,8,e,t)}function sf(e,t){return fi(4,2,e,t)}function af(e,t){return fi(4,4,e,t)}function cf(e,t){if(typeof t=="function")return e=e(),t(e),function(){t(null)};if(t!=null)return e=e(),t.current=e,function(){t.current=null}}function ff(e,t,n){return n=n!=null?n.concat([e]):null,fi(4,4,cf.bind(null,t,e),n)}function Vu(){}function df(e,t){var n=tt();t=t===void 0?null:t;var r=n.memoizedState;return r!==null&&t!==null&&Au(t,r[1])?r[0]:(n.memoizedState=[e,t],e)}function pf(e,t){var n=tt();t=t===void 0?null:t;var r=n.memoizedState;return r!==null&&t!==null&&Au(t,r[1])?r[0]:(e=e(),n.memoizedState=[e,t],e)}function mf(e,t,n){return vn&21?(ct(n,t)||(n=yc(),ie.lanes|=n,yn|=n,e.baseState=!0),t):(e.baseState&&(e.baseState=!1,Ie=!0),e.memoizedState=n)}function rm(e,t){var n=B;B=n!==0&&4>n?n:4,e(!0);var r=ao.transition;ao.transition={};try{e(!1),t()}finally{B=n,ao.transition=r}}function hf(){return tt().memoizedState}function lm(e,t,n){var r=Gt(e);if(n={lane:r,action:n,hasEagerState:!1,eagerState:null,next:null},gf(e))vf(t,n);else if(n=qc(e,t,n,r),n!==null){var l=Fe();at(n,e,r,l),yf(n,t,r)}}function im(e,t,n){var r=Gt(e),l={lane:r,action:n,hasEagerState:!1,eagerState:null,next:null};if(gf(e))vf(t,l);else{var i=e.alternate;if(e.lanes===0&&(i===null||i.lanes===0)&&(i=t.lastRenderedReducer,i!==null))try{var o=t.lastRenderedState,u=i(o,n);if(l.hasEagerState=!0,l.eagerState=u,ct(u,o)){var s=t.interleaved;s===null?(l.next=l,Lu(t)):(l.next=s.next,s.next=l),t.interleaved=l;return}}catch{}finally{}n=qc(e,t,l,r),n!==null&&(l=Fe(),at(n,e,r,l),yf(n,t,r))}}function gf(e){var t=e.alternate;return e===ie||t!==null&&t===ie}function vf(e,t){kr=Jl=!0;var n=e.pending;n===null?t.next=t:(t.next=n.next,n.next=t),e.pending=t}function yf(e,t,n){if(n&4194240){var r=t.lanes;r&=e.pendingLanes,n|=r,t.lanes=n,vu(e,n)}}var bl={readContext:et,useCallback:_e,useContext:_e,useEffect:_e,useImperativeHandle:_e,useInsertionEffect:_e,useLayoutEffect:_e,useMemo:_e,useReducer:_e,useRef:_e,useState:_e,useDebugValue:_e,useDeferredValue:_e,useTransition:_e,useMutableSource:_e,useSyncExternalStore:_e,useId:_e,unstable_isNewReconciler:!1},om={readContext:et,useCallback:function(e,t){return ht().memoizedState=[e,t===void 0?null:t],e},useContext:et,useEffect:Pa,useImperativeHandle:function(e,t,n){return n=n!=null?n.concat([e]):null,Ml(4194308,4,cf.bind(null,t,e),n)},useLayoutEffect:function(e,t){return Ml(4194308,4,e,t)},useInsertionEffect:function(e,t){return Ml(4,2,e,t)},useMemo:function(e,t){var n=ht();return t=t===void 0?null:t,e=e(),n.memoizedState=[e,t],e},useReducer:function(e,t,n){var r=ht();return t=n!==void 0?n(t):t,r.memoizedState=r.baseState=t,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:e,lastRenderedState:t},r.queue=e,e=e.dispatch=lm.bind(null,ie,e),[r.memoizedState,e]},useRef:function(e){var t=ht();return e={current:e},t.memoizedState=e},useState:Ta,useDebugValue:Vu,useDeferredValue:function(e){return ht().memoizedState=e},useTransition:function(){var e=Ta(!1),t=e[0];return e=rm.bind(null,e[1]),ht().memoizedState=e,[t,e]},useMutableSource:function(){},useSyncExternalStore:function(e,t,n){var r=ie,l=ht();if(re){if(n===void 0)throw Error(x(407));n=n()}else{if(n=t(),xe===null)throw Error(x(349));vn&30||tf(r,t,n)}l.memoizedState=n;var i={value:n,getSnapshot:t};return l.queue=i,Pa(rf.bind(null,r,i,e),[e]),r.flags|=2048,Vr(9,nf.bind(null,r,i,n,t),void 0,null),n},useId:function(){var e=ht(),t=xe.identifierPrefix;if(re){var n=_t,r=Ct;n=(r&~(1<<32-st(r)-1)).toString(32)+n,t=":"+t+"R"+n,n=jr++,0<n&&(t+="H"+n.toString(32)),t+=":"}else n=nm++,t=":"+t+"r"+n.toString(32)+":";return e.memoizedState=t},unstable_isNewReconciler:!1},um={readContext:et,useCallback:df,useContext:et,useEffect:Uu,useImperativeHandle:ff,useInsertionEffect:sf,useLayoutEffect:af,useMemo:pf,useReducer:co,useRef:uf,useState:function(){return co(Ur)},useDebugValue:Vu,useDeferredValue:function(e){var t=tt();return mf(t,he.memoizedState,e)},useTransition:function(){var e=co(Ur)[0],t=tt().memoizedState;return[e,t]},useMutableSource:bc,useSyncExternalStore:ef,useId:hf,unstable_isNewReconciler:!1},sm={readContext:et,useCallback:df,useContext:et,useEffect:Uu,useImperativeHandle:ff,useInsertionEffect:sf,useLayoutEffect:af,useMemo:pf,useReducer:fo,useRef:uf,useState:function(){return fo(Ur)},useDebugValue:Vu,useDeferredValue:function(e){var t=tt();return he===null?t.memoizedState=e:mf(t,he.memoizedState,e)},useTransition:function(){var e=fo(Ur)[0],t=tt().memoizedState;return[e,t]},useMutableSource:bc,useSyncExternalStore:ef,useId:hf,unstable_isNewReconciler:!1};function it(e,t){if(e&&e.defaultProps){t=oe({},t),e=e.defaultProps;for(var n in e)t[n]===void 0&&(t[n]=e[n]);return t}return t}function Ko(e,t,n,r){t=e.memoizedState,n=n(r,t),n=n==null?t:oe({},t,n),e.memoizedState=n,e.lanes===0&&(e.updateQueue.baseState=n)}var di={isMounted:function(e){return(e=e._reactInternals)?kn(e)===e:!1},enqueueSetState:function(e,t,n){e=e._reactInternals;var r=Fe(),l=Gt(e),i=Nt(r,l);i.payload=t,n!=null&&(i.callback=n),t=Kt(e,i,l),t!==null&&(at(t,e,l,r),Pl(t,e,l))},enqueueReplaceState:function(e,t,n){e=e._reactInternals;var r=Fe(),l=Gt(e),i=Nt(r,l);i.tag=1,i.payload=t,n!=null&&(i.callback=n),t=Kt(e,i,l),t!==null&&(at(t,e,l,r),Pl(t,e,l))},enqueueForceUpdate:function(e,t){e=e._reactInternals;var n=Fe(),r=Gt(e),l=Nt(n,r);l.tag=2,t!=null&&(l.callback=t),t=Kt(e,l,r),t!==null&&(at(t,e,r,n),Pl(t,e,r))}};function za(e,t,n,r,l,i,o){return e=e.stateNode,typeof e.shouldComponentUpdate=="function"?e.shouldComponentUpdate(r,i,o):t.prototype&&t.prototype.isPureReactComponent?!Fr(n,r)||!Fr(l,i):!0}function wf(e,t,n){var r=!1,l=Jt,i=t.contextType;return typeof i=="object"&&i!==null?i=et(i):(l=Ue(t)?hn:Pe.current,r=t.contextTypes,i=(r=r!=null)?Yn(e,l):Jt),t=new t(n,i),e.memoizedState=t.state!==null&&t.state!==void 0?t.state:null,t.updater=di,e.stateNode=t,t._reactInternals=e,r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=l,e.__reactInternalMemoizedMaskedChildContext=i),t}function Ma(e,t,n,r){e=t.state,typeof t.componentWillReceiveProps=="function"&&t.componentWillReceiveProps(n,r),typeof t.UNSAFE_componentWillReceiveProps=="function"&&t.UNSAFE_componentWillReceiveProps(n,r),t.state!==e&&di.enqueueReplaceState(t,t.state,null)}function Xo(e,t,n,r){var l=e.stateNode;l.props=n,l.state=e.memoizedState,l.refs={},Fu(e);var i=t.contextType;typeof i=="object"&&i!==null?l.context=et(i):(i=Ue(t)?hn:Pe.current,l.context=Yn(e,i)),l.state=e.memoizedState,i=t.getDerivedStateFromProps,typeof i=="function"&&(Ko(e,t,i,n),l.state=e.memoizedState),typeof t.getDerivedStateFromProps=="function"||typeof l.getSnapshotBeforeUpdate=="function"||typeof l.UNSAFE_componentWillMount!="function"&&typeof l.componentWillMount!="function"||(t=l.state,typeof l.componentWillMount=="function"&&l.componentWillMount(),typeof l.UNSAFE_componentWillMount=="function"&&l.UNSAFE_componentWillMount(),t!==l.state&&di.enqueueReplaceState(l,l.state,null),ql(e,n,l,r),l.state=e.memoizedState),typeof l.componentDidMount=="function"&&(e.flags|=4194308)}function qn(e,t){try{var n="",r=t;do n+=jd(r),r=r.return;while(r);var l=n}catch(i){l=`
Error generating stack: `+i.message+`
`+i.stack}return{value:e,source:t,stack:l,digest:null}}function po(e,t,n){return{value:e,source:null,stack:n??null,digest:t??null}}function Go(e,t){try{console.error(t.value)}catch(n){setTimeout(function(){throw n})}}var am=typeof WeakMap=="function"?WeakMap:Map;function xf(e,t,n){n=Nt(-1,n),n.tag=3,n.payload={element:null};var r=t.value;return n.callback=function(){ti||(ti=!0,iu=r),Go(e,t)},n}function kf(e,t,n){n=Nt(-1,n),n.tag=3;var r=e.type.getDerivedStateFromError;if(typeof r=="function"){var l=t.value;n.payload=function(){return r(l)},n.callback=function(){Go(e,t)}}var i=e.stateNode;return i!==null&&typeof i.componentDidCatch=="function"&&(n.callback=function(){Go(e,t),typeof r!="function"&&(Xt===null?Xt=new Set([this]):Xt.add(this));var o=t.stack;this.componentDidCatch(t.value,{componentStack:o!==null?o:""})}),n}function La(e,t,n){var r=e.pingCache;if(r===null){r=e.pingCache=new am;var l=new Set;r.set(t,l)}else l=r.get(t),l===void 0&&(l=new Set,r.set(t,l));l.has(n)||(l.add(n),e=Em.bind(null,e,t,n),t.then(e,e))}function Fa(e){do{var t;if((t=e.tag===13)&&(t=e.memoizedState,t=t!==null?t.dehydrated!==null:!0),t)return e;e=e.return}while(e!==null);return null}function Ra(e,t,n,r,l){return e.mode&1?(e.flags|=65536,e.lanes=l,e):(e===t?e.flags|=65536:(e.flags|=128,n.flags|=131072,n.flags&=-52805,n.tag===1&&(n.alternate===null?n.tag=17:(t=Nt(-1,1),t.tag=2,Kt(n,t,1))),n.lanes|=1),e)}var cm=Lt.ReactCurrentOwner,Ie=!1;function Le(e,t,n,r){t.child=e===null?Gc(t,null,n,r):Xn(t,e.child,n,r)}function Da(e,t,n,r,l){n=n.render;var i=t.ref;return Hn(t,l),r=Iu(e,t,n,r,i,l),n=ju(),e!==null&&!Ie?(t.updateQueue=e.updateQueue,t.flags&=-2053,e.lanes&=~l,Mt(e,t,l)):(re&&n&&_u(t),t.flags|=1,Le(e,t,r,l),t.child)}function Oa(e,t,n,r,l){if(e===null){var i=n.type;return typeof i=="function"&&!Xu(i)&&i.defaultProps===void 0&&n.compare===null&&n.defaultProps===void 0?(t.tag=15,t.type=i,Sf(e,t,i,r,l)):(e=Dl(n.type,null,r,t,t.mode,l),e.ref=t.ref,e.return=t,t.child=e)}if(i=e.child,!(e.lanes&l)){var o=i.memoizedProps;if(n=n.compare,n=n!==null?n:Fr,n(o,r)&&e.ref===t.ref)return Mt(e,t,l)}return t.flags|=1,e=qt(i,r),e.ref=t.ref,e.return=t,t.child=e}function Sf(e,t,n,r,l){if(e!==null){var i=e.memoizedProps;if(Fr(i,r)&&e.ref===t.ref)if(Ie=!1,t.pendingProps=r=i,(e.lanes&l)!==0)e.flags&131072&&(Ie=!0);else return t.lanes=e.lanes,Mt(e,t,l)}return qo(e,t,n,r,l)}function Ef(e,t,n){var r=t.pendingProps,l=r.children,i=e!==null?e.memoizedState:null;if(r.mode==="hidden")if(!(t.mode&1))t.memoizedState={baseLanes:0,cachePool:null,transitions:null},Z(jn,$e),$e|=n;else{if(!(n&1073741824))return e=i!==null?i.baseLanes|n:n,t.lanes=t.childLanes=1073741824,t.memoizedState={baseLanes:e,cachePool:null,transitions:null},t.updateQueue=null,Z(jn,$e),$e|=e,null;t.memoizedState={baseLanes:0,cachePool:null,transitions:null},r=i!==null?i.baseLanes:n,Z(jn,$e),$e|=r}else i!==null?(r=i.baseLanes|n,t.memoizedState=null):r=n,Z(jn,$e),$e|=r;return Le(e,t,l,n),t.child}function Cf(e,t){var n=t.ref;(e===null&&n!==null||e!==null&&e.ref!==n)&&(t.flags|=512,t.flags|=2097152)}function qo(e,t,n,r,l){var i=Ue(n)?hn:Pe.current;return i=Yn(t,i),Hn(t,l),n=Iu(e,t,n,r,i,l),r=ju(),e!==null&&!Ie?(t.updateQueue=e.updateQueue,t.flags&=-2053,e.lanes&=~l,Mt(e,t,l)):(re&&r&&_u(t),t.flags|=1,Le(e,t,n,l),t.child)}function Aa(e,t,n,r,l){if(Ue(n)){var i=!0;Ql(t)}else i=!1;if(Hn(t,l),t.stateNode===null)Ll(e,t),wf(t,n,r),Xo(t,n,r,l),r=!0;else if(e===null){var o=t.stateNode,u=t.memoizedProps;o.props=u;var s=o.context,c=n.contextType;typeof c=="object"&&c!==null?c=et(c):(c=Ue(n)?hn:Pe.current,c=Yn(t,c));var v=n.getDerivedStateFromProps,g=typeof v=="function"||typeof o.getSnapshotBeforeUpdate=="function";g||typeof o.UNSAFE_componentWillReceiveProps!="function"&&typeof o.componentWillReceiveProps!="function"||(u!==r||s!==c)&&Ma(t,o,r,c),jt=!1;var m=t.memoizedState;o.state=m,ql(t,r,o,l),s=t.memoizedState,u!==r||m!==s||je.current||jt?(typeof v=="function"&&(Ko(t,n,v,r),s=t.memoizedState),(u=jt||za(t,n,u,r,m,s,c))?(g||typeof o.UNSAFE_componentWillMount!="function"&&typeof o.componentWillMount!="function"||(typeof o.componentWillMount=="function"&&o.componentWillMount(),typeof o.UNSAFE_componentWillMount=="function"&&o.UNSAFE_componentWillMount()),typeof o.componentDidMount=="function"&&(t.flags|=4194308)):(typeof o.componentDidMount=="function"&&(t.flags|=4194308),t.memoizedProps=r,t.memoizedState=s),o.props=r,o.state=s,o.context=c,r=u):(typeof o.componentDidMount=="function"&&(t.flags|=4194308),r=!1)}else{o=t.stateNode,Zc(e,t),u=t.memoizedProps,c=t.type===t.elementType?u:it(t.type,u),o.props=c,g=t.pendingProps,m=o.context,s=n.contextType,typeof s=="object"&&s!==null?s=et(s):(s=Ue(n)?hn:Pe.current,s=Yn(t,s));var E=n.getDerivedStateFromProps;(v=typeof E=="function"||typeof o.getSnapshotBeforeUpdate=="function")||typeof o.UNSAFE_componentWillReceiveProps!="function"&&typeof o.componentWillReceiveProps!="function"||(u!==g||m!==s)&&Ma(t,o,r,s),jt=!1,m=t.memoizedState,o.state=m,ql(t,r,o,l);var C=t.memoizedState;u!==g||m!==C||je.current||jt?(typeof E=="function"&&(Ko(t,n,E,r),C=t.memoizedState),(c=jt||za(t,n,c,r,m,C,s)||!1)?(v||typeof o.UNSAFE_componentWillUpdate!="function"&&typeof o.componentWillUpdate!="function"||(typeof o.componentWillUpdate=="function"&&o.componentWillUpdate(r,C,s),typeof o.UNSAFE_componentWillUpdate=="function"&&o.UNSAFE_componentWillUpdate(r,C,s)),typeof o.componentDidUpdate=="function"&&(t.flags|=4),typeof o.getSnapshotBeforeUpdate=="function"&&(t.flags|=1024)):(typeof o.componentDidUpdate!="function"||u===e.memoizedProps&&m===e.memoizedState||(t.flags|=4),typeof o.getSnapshotBeforeUpdate!="function"||u===e.memoizedProps&&m===e.memoizedState||(t.flags|=1024),t.memoizedProps=r,t.memoizedState=C),o.props=r,o.state=C,o.context=s,r=c):(typeof o.componentDidUpdate!="function"||u===e.memoizedProps&&m===e.memoizedState||(t.flags|=4),typeof o.getSnapshotBeforeUpdate!="function"||u===e.memoizedProps&&m===e.memoizedState||(t.flags|=1024),r=!1)}return Zo(e,t,n,r,i,l)}function Zo(e,t,n,r,l,i){Cf(e,t);var o=(t.flags&128)!==0;if(!r&&!o)return l&&ka(t,n,!1),Mt(e,t,i);r=t.stateNode,cm.current=t;var u=o&&typeof n.getDerivedStateFromError!="function"?null:r.render();return t.flags|=1,e!==null&&o?(t.child=Xn(t,e.child,null,i),t.child=Xn(t,null,u,i)):Le(e,t,u,i),t.memoizedState=r.state,l&&ka(t,n,!0),t.child}function _f(e){var t=e.stateNode;t.pendingContext?xa(e,t.pendingContext,t.pendingContext!==t.context):t.context&&xa(e,t.context,!1),Ru(e,t.containerInfo)}function Ia(e,t,n,r,l){return Kn(),Tu(l),t.flags|=256,Le(e,t,n,r),t.child}var Jo={dehydrated:null,treeContext:null,retryLane:0};function bo(e){return{baseLanes:e,cachePool:null,transitions:null}}function Nf(e,t,n){var r=t.pendingProps,l=le.current,i=!1,o=(t.flags&128)!==0,u;if((u=o)||(u=e!==null&&e.memoizedState===null?!1:(l&2)!==0),u?(i=!0,t.flags&=-129):(e===null||e.memoizedState!==null)&&(l|=1),Z(le,l&1),e===null)return Qo(t),e=t.memoizedState,e!==null&&(e=e.dehydrated,e!==null)?(t.mode&1?e.data==="$!"?t.lanes=8:t.lanes=1073741824:t.lanes=1,null):(o=r.children,e=r.fallback,i?(r=t.mode,i=t.child,o={mode:"hidden",children:o},!(r&1)&&i!==null?(i.childLanes=0,i.pendingProps=o):i=hi(o,r,0,null),e=mn(e,r,n,null),i.return=t,e.return=t,i.sibling=e,t.child=i,t.child.memoizedState=bo(n),t.memoizedState=Jo,e):Bu(t,o));if(l=e.memoizedState,l!==null&&(u=l.dehydrated,u!==null))return fm(e,t,o,r,u,l,n);if(i){i=r.fallback,o=t.mode,l=e.child,u=l.sibling;var s={mode:"hidden",children:r.children};return!(o&1)&&t.child!==l?(r=t.child,r.childLanes=0,r.pendingProps=s,t.deletions=null):(r=qt(l,s),r.subtreeFlags=l.subtreeFlags&14680064),u!==null?i=qt(u,i):(i=mn(i,o,n,null),i.flags|=2),i.return=t,r.return=t,r.sibling=i,t.child=r,r=i,i=t.child,o=e.child.memoizedState,o=o===null?bo(n):{baseLanes:o.baseLanes|n,cachePool:null,transitions:o.transitions},i.memoizedState=o,i.childLanes=e.childLanes&~n,t.memoizedState=Jo,r}return i=e.child,e=i.sibling,r=qt(i,{mode:"visible",children:r.children}),!(t.mode&1)&&(r.lanes=n),r.return=t,r.sibling=null,e!==null&&(n=t.deletions,n===null?(t.deletions=[e],t.flags|=16):n.push(e)),t.child=r,t.memoizedState=null,r}function Bu(e,t){return t=hi({mode:"visible",children:t},e.mode,0,null),t.return=e,e.child=t}function Sl(e,t,n,r){return r!==null&&Tu(r),Xn(t,e.child,null,n),e=Bu(t,t.pendingProps.children),e.flags|=2,t.memoizedState=null,e}function fm(e,t,n,r,l,i,o){if(n)return t.flags&256?(t.flags&=-257,r=po(Error(x(422))),Sl(e,t,o,r)):t.memoizedState!==null?(t.child=e.child,t.flags|=128,null):(i=r.fallback,l=t.mode,r=hi({mode:"visible",children:r.children},l,0,null),i=mn(i,l,o,null),i.flags|=2,r.return=t,i.return=t,r.sibling=i,t.child=r,t.mode&1&&Xn(t,e.child,null,o),t.child.memoizedState=bo(o),t.memoizedState=Jo,i);if(!(t.mode&1))return Sl(e,t,o,null);if(l.data==="$!"){if(r=l.nextSibling&&l.nextSibling.dataset,r)var u=r.dgst;return r=u,i=Error(x(419)),r=po(i,r,void 0),Sl(e,t,o,r)}if(u=(o&e.childLanes)!==0,Ie||u){if(r=xe,r!==null){switch(o&-o){case 4:l=2;break;case 16:l=8;break;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:l=32;break;case 536870912:l=268435456;break;default:l=0}l=l&(r.suspendedLanes|o)?0:l,l!==0&&l!==i.retryLane&&(i.retryLane=l,zt(e,l),at(r,e,l,-1))}return Ku(),r=po(Error(x(421))),Sl(e,t,o,r)}return l.data==="$?"?(t.flags|=128,t.child=e.child,t=Cm.bind(null,e),l._reactRetry=t,null):(e=i.treeContext,He=Yt(l.nextSibling),We=t,re=!0,ut=null,e!==null&&(qe[Ze++]=Ct,qe[Ze++]=_t,qe[Ze++]=gn,Ct=e.id,_t=e.overflow,gn=t),t=Bu(t,r.children),t.flags|=4096,t)}function ja(e,t,n){e.lanes|=t;var r=e.alternate;r!==null&&(r.lanes|=t),Yo(e.return,t,n)}function mo(e,t,n,r,l){var i=e.memoizedState;i===null?e.memoizedState={isBackwards:t,rendering:null,renderingStartTime:0,last:r,tail:n,tailMode:l}:(i.isBackwards=t,i.rendering=null,i.renderingStartTime=0,i.last=r,i.tail=n,i.tailMode=l)}function Tf(e,t,n){var r=t.pendingProps,l=r.revealOrder,i=r.tail;if(Le(e,t,r.children,n),r=le.current,r&2)r=r&1|2,t.flags|=128;else{if(e!==null&&e.flags&128)e:for(e=t.child;e!==null;){if(e.tag===13)e.memoizedState!==null&&ja(e,n,t);else if(e.tag===19)ja(e,n,t);else if(e.child!==null){e.child.return=e,e=e.child;continue}if(e===t)break e;for(;e.sibling===null;){if(e.return===null||e.return===t)break e;e=e.return}e.sibling.return=e.return,e=e.sibling}r&=1}if(Z(le,r),!(t.mode&1))t.memoizedState=null;else switch(l){case"forwards":for(n=t.child,l=null;n!==null;)e=n.alternate,e!==null&&Zl(e)===null&&(l=n),n=n.sibling;n=l,n===null?(l=t.child,t.child=null):(l=n.sibling,n.sibling=null),mo(t,!1,l,n,i);break;case"backwards":for(n=null,l=t.child,t.child=null;l!==null;){if(e=l.alternate,e!==null&&Zl(e)===null){t.child=l;break}e=l.sibling,l.sibling=n,n=l,l=e}mo(t,!0,n,null,i);break;case"together":mo(t,!1,null,null,void 0);break;default:t.memoizedState=null}return t.child}function Ll(e,t){!(t.mode&1)&&e!==null&&(e.alternate=null,t.alternate=null,t.flags|=2)}function Mt(e,t,n){if(e!==null&&(t.dependencies=e.dependencies),yn|=t.lanes,!(n&t.childLanes))return null;if(e!==null&&t.child!==e.child)throw Error(x(153));if(t.child!==null){for(e=t.child,n=qt(e,e.pendingProps),t.child=n,n.return=t;e.sibling!==null;)e=e.sibling,n=n.sibling=qt(e,e.pendingProps),n.return=t;n.sibling=null}return t.child}function dm(e,t,n){switch(t.tag){case 3:_f(t),Kn();break;case 5:Jc(t);break;case 1:Ue(t.type)&&Ql(t);break;case 4:Ru(t,t.stateNode.containerInfo);break;case 10:var r=t.type._context,l=t.memoizedProps.value;Z(Xl,r._currentValue),r._currentValue=l;break;case 13:if(r=t.memoizedState,r!==null)return r.dehydrated!==null?(Z(le,le.current&1),t.flags|=128,null):n&t.child.childLanes?Nf(e,t,n):(Z(le,le.current&1),e=Mt(e,t,n),e!==null?e.sibling:null);Z(le,le.current&1);break;case 19:if(r=(n&t.childLanes)!==0,e.flags&128){if(r)return Tf(e,t,n);t.flags|=128}if(l=t.memoizedState,l!==null&&(l.rendering=null,l.tail=null,l.lastEffect=null),Z(le,le.current),r)break;return null;case 22:case 23:return t.lanes=0,Ef(e,t,n)}return Mt(e,t,n)}var Pf,eu,zf,Mf;Pf=function(e,t){for(var n=t.child;n!==null;){if(n.tag===5||n.tag===6)e.appendChild(n.stateNode);else if(n.tag!==4&&n.child!==null){n.child.return=n,n=n.child;continue}if(n===t)break;for(;n.sibling===null;){if(n.return===null||n.return===t)return;n=n.return}n.sibling.return=n.return,n=n.sibling}};eu=function(){};zf=function(e,t,n,r){var l=e.memoizedProps;if(l!==r){e=t.stateNode,dn(yt.current);var i=null;switch(n){case"input":l=So(e,l),r=So(e,r),i=[];break;case"select":l=oe({},l,{value:void 0}),r=oe({},r,{value:void 0}),i=[];break;case"textarea":l=_o(e,l),r=_o(e,r),i=[];break;default:typeof l.onClick!="function"&&typeof r.onClick=="function"&&(e.onclick=Hl)}To(n,r);var o;n=null;for(c in l)if(!r.hasOwnProperty(c)&&l.hasOwnProperty(c)&&l[c]!=null)if(c==="style"){var u=l[c];for(o in u)u.hasOwnProperty(o)&&(n||(n={}),n[o]="")}else c!=="dangerouslySetInnerHTML"&&c!=="children"&&c!=="suppressContentEditableWarning"&&c!=="suppressHydrationWarning"&&c!=="autoFocus"&&(_r.hasOwnProperty(c)?i||(i=[]):(i=i||[]).push(c,null));for(c in r){var s=r[c];if(u=l!=null?l[c]:void 0,r.hasOwnProperty(c)&&s!==u&&(s!=null||u!=null))if(c==="style")if(u){for(o in u)!u.hasOwnProperty(o)||s&&s.hasOwnProperty(o)||(n||(n={}),n[o]="");for(o in s)s.hasOwnProperty(o)&&u[o]!==s[o]&&(n||(n={}),n[o]=s[o])}else n||(i||(i=[]),i.push(c,n)),n=s;else c==="dangerouslySetInnerHTML"?(s=s?s.__html:void 0,u=u?u.__html:void 0,s!=null&&u!==s&&(i=i||[]).push(c,s)):c==="children"?typeof s!="string"&&typeof s!="number"||(i=i||[]).push(c,""+s):c!=="suppressContentEditableWarning"&&c!=="suppressHydrationWarning"&&(_r.hasOwnProperty(c)?(s!=null&&c==="onScroll"&&ee("scroll",e),i||u===s||(i=[])):(i=i||[]).push(c,s))}n&&(i=i||[]).push("style",n);var c=i;(t.updateQueue=c)&&(t.flags|=4)}};Mf=function(e,t,n,r){n!==r&&(t.flags|=4)};function ar(e,t){if(!re)switch(e.tailMode){case"hidden":t=e.tail;for(var n=null;t!==null;)t.alternate!==null&&(n=t),t=t.sibling;n===null?e.tail=null:n.sibling=null;break;case"collapsed":n=e.tail;for(var r=null;n!==null;)n.alternate!==null&&(r=n),n=n.sibling;r===null?t||e.tail===null?e.tail=null:e.tail.sibling=null:r.sibling=null}}function Ne(e){var t=e.alternate!==null&&e.alternate.child===e.child,n=0,r=0;if(t)for(var l=e.child;l!==null;)n|=l.lanes|l.childLanes,r|=l.subtreeFlags&14680064,r|=l.flags&14680064,l.return=e,l=l.sibling;else for(l=e.child;l!==null;)n|=l.lanes|l.childLanes,r|=l.subtreeFlags,r|=l.flags,l.return=e,l=l.sibling;return e.subtreeFlags|=r,e.childLanes=n,t}function pm(e,t,n){var r=t.pendingProps;switch(Nu(t),t.tag){case 2:case 16:case 15:case 0:case 11:case 7:case 8:case 12:case 9:case 14:return Ne(t),null;case 1:return Ue(t.type)&&Wl(),Ne(t),null;case 3:return r=t.stateNode,Gn(),te(je),te(Pe),Ou(),r.pendingContext&&(r.context=r.pendingContext,r.pendingContext=null),(e===null||e.child===null)&&(xl(t)?t.flags|=4:e===null||e.memoizedState.isDehydrated&&!(t.flags&256)||(t.flags|=1024,ut!==null&&(su(ut),ut=null))),eu(e,t),Ne(t),null;case 5:Du(t);var l=dn(Ir.current);if(n=t.type,e!==null&&t.stateNode!=null)zf(e,t,n,r,l),e.ref!==t.ref&&(t.flags|=512,t.flags|=2097152);else{if(!r){if(t.stateNode===null)throw Error(x(166));return Ne(t),null}if(e=dn(yt.current),xl(t)){r=t.stateNode,n=t.type;var i=t.memoizedProps;switch(r[gt]=t,r[Or]=i,e=(t.mode&1)!==0,n){case"dialog":ee("cancel",r),ee("close",r);break;case"iframe":case"object":case"embed":ee("load",r);break;case"video":case"audio":for(l=0;l<hr.length;l++)ee(hr[l],r);break;case"source":ee("error",r);break;case"img":case"image":case"link":ee("error",r),ee("load",r);break;case"details":ee("toggle",r);break;case"input":Ys(r,i),ee("invalid",r);break;case"select":r._wrapperState={wasMultiple:!!i.multiple},ee("invalid",r);break;case"textarea":Xs(r,i),ee("invalid",r)}To(n,i),l=null;for(var o in i)if(i.hasOwnProperty(o)){var u=i[o];o==="children"?typeof u=="string"?r.textContent!==u&&(i.suppressHydrationWarning!==!0&&wl(r.textContent,u,e),l=["children",u]):typeof u=="number"&&r.textContent!==""+u&&(i.suppressHydrationWarning!==!0&&wl(r.textContent,u,e),l=["children",""+u]):_r.hasOwnProperty(o)&&u!=null&&o==="onScroll"&&ee("scroll",r)}switch(n){case"input":ul(r),Ks(r,i,!0);break;case"textarea":ul(r),Gs(r);break;case"select":case"option":break;default:typeof i.onClick=="function"&&(r.onclick=Hl)}r=l,t.updateQueue=r,r!==null&&(t.flags|=4)}else{o=l.nodeType===9?l:l.ownerDocument,e==="http://www.w3.org/1999/xhtml"&&(e=rc(n)),e==="http://www.w3.org/1999/xhtml"?n==="script"?(e=o.createElement("div"),e.innerHTML="<script><\/script>",e=e.removeChild(e.firstChild)):typeof r.is=="string"?e=o.createElement(n,{is:r.is}):(e=o.createElement(n),n==="select"&&(o=e,r.multiple?o.multiple=!0:r.size&&(o.size=r.size))):e=o.createElementNS(e,n),e[gt]=t,e[Or]=r,Pf(e,t,!1,!1),t.stateNode=e;e:{switch(o=Po(n,r),n){case"dialog":ee("cancel",e),ee("close",e),l=r;break;case"iframe":case"object":case"embed":ee("load",e),l=r;break;case"video":case"audio":for(l=0;l<hr.length;l++)ee(hr[l],e);l=r;break;case"source":ee("error",e),l=r;break;case"img":case"image":case"link":ee("error",e),ee("load",e),l=r;break;case"details":ee("toggle",e),l=r;break;case"input":Ys(e,r),l=So(e,r),ee("invalid",e);break;case"option":l=r;break;case"select":e._wrapperState={wasMultiple:!!r.multiple},l=oe({},r,{value:void 0}),ee("invalid",e);break;case"textarea":Xs(e,r),l=_o(e,r),ee("invalid",e);break;default:l=r}To(n,l),u=l;for(i in u)if(u.hasOwnProperty(i)){var s=u[i];i==="style"?oc(e,s):i==="dangerouslySetInnerHTML"?(s=s?s.__html:void 0,s!=null&&lc(e,s)):i==="children"?typeof s=="string"?(n!=="textarea"||s!=="")&&Nr(e,s):typeof s=="number"&&Nr(e,""+s):i!=="suppressContentEditableWarning"&&i!=="suppressHydrationWarning"&&i!=="autoFocus"&&(_r.hasOwnProperty(i)?s!=null&&i==="onScroll"&&ee("scroll",e):s!=null&&fu(e,i,s,o))}switch(n){case"input":ul(e),Ks(e,r,!1);break;case"textarea":ul(e),Gs(e);break;case"option":r.value!=null&&e.setAttribute("value",""+Zt(r.value));break;case"select":e.multiple=!!r.multiple,i=r.value,i!=null?Un(e,!!r.multiple,i,!1):r.defaultValue!=null&&Un(e,!!r.multiple,r.defaultValue,!0);break;default:typeof l.onClick=="function"&&(e.onclick=Hl)}switch(n){case"button":case"input":case"select":case"textarea":r=!!r.autoFocus;break e;case"img":r=!0;break e;default:r=!1}}r&&(t.flags|=4)}t.ref!==null&&(t.flags|=512,t.flags|=2097152)}return Ne(t),null;case 6:if(e&&t.stateNode!=null)Mf(e,t,e.memoizedProps,r);else{if(typeof r!="string"&&t.stateNode===null)throw Error(x(166));if(n=dn(Ir.current),dn(yt.current),xl(t)){if(r=t.stateNode,n=t.memoizedProps,r[gt]=t,(i=r.nodeValue!==n)&&(e=We,e!==null))switch(e.tag){case 3:wl(r.nodeValue,n,(e.mode&1)!==0);break;case 5:e.memoizedProps.suppressHydrationWarning!==!0&&wl(r.nodeValue,n,(e.mode&1)!==0)}i&&(t.flags|=4)}else r=(n.nodeType===9?n:n.ownerDocument).createTextNode(r),r[gt]=t,t.stateNode=r}return Ne(t),null;case 13:if(te(le),r=t.memoizedState,e===null||e.memoizedState!==null&&e.memoizedState.dehydrated!==null){if(re&&He!==null&&t.mode&1&&!(t.flags&128))Kc(),Kn(),t.flags|=98560,i=!1;else if(i=xl(t),r!==null&&r.dehydrated!==null){if(e===null){if(!i)throw Error(x(318));if(i=t.memoizedState,i=i!==null?i.dehydrated:null,!i)throw Error(x(317));i[gt]=t}else Kn(),!(t.flags&128)&&(t.memoizedState=null),t.flags|=4;Ne(t),i=!1}else ut!==null&&(su(ut),ut=null),i=!0;if(!i)return t.flags&65536?t:null}return t.flags&128?(t.lanes=n,t):(r=r!==null,r!==(e!==null&&e.memoizedState!==null)&&r&&(t.child.flags|=8192,t.mode&1&&(e===null||le.current&1?ge===0&&(ge=3):Ku())),t.updateQueue!==null&&(t.flags|=4),Ne(t),null);case 4:return Gn(),eu(e,t),e===null&&Rr(t.stateNode.containerInfo),Ne(t),null;case 10:return Mu(t.type._context),Ne(t),null;case 17:return Ue(t.type)&&Wl(),Ne(t),null;case 19:if(te(le),i=t.memoizedState,i===null)return Ne(t),null;if(r=(t.flags&128)!==0,o=i.rendering,o===null)if(r)ar(i,!1);else{if(ge!==0||e!==null&&e.flags&128)for(e=t.child;e!==null;){if(o=Zl(e),o!==null){for(t.flags|=128,ar(i,!1),r=o.updateQueue,r!==null&&(t.updateQueue=r,t.flags|=4),t.subtreeFlags=0,r=n,n=t.child;n!==null;)i=n,e=r,i.flags&=14680066,o=i.alternate,o===null?(i.childLanes=0,i.lanes=e,i.child=null,i.subtreeFlags=0,i.memoizedProps=null,i.memoizedState=null,i.updateQueue=null,i.dependencies=null,i.stateNode=null):(i.childLanes=o.childLanes,i.lanes=o.lanes,i.child=o.child,i.subtreeFlags=0,i.deletions=null,i.memoizedProps=o.memoizedProps,i.memoizedState=o.memoizedState,i.updateQueue=o.updateQueue,i.type=o.type,e=o.dependencies,i.dependencies=e===null?null:{lanes:e.lanes,firstContext:e.firstContext}),n=n.sibling;return Z(le,le.current&1|2),t.child}e=e.sibling}i.tail!==null&&fe()>Zn&&(t.flags|=128,r=!0,ar(i,!1),t.lanes=4194304)}else{if(!r)if(e=Zl(o),e!==null){if(t.flags|=128,r=!0,n=e.updateQueue,n!==null&&(t.updateQueue=n,t.flags|=4),ar(i,!0),i.tail===null&&i.tailMode==="hidden"&&!o.alternate&&!re)return Ne(t),null}else 2*fe()-i.renderingStartTime>Zn&&n!==1073741824&&(t.flags|=128,r=!0,ar(i,!1),t.lanes=4194304);i.isBackwards?(o.sibling=t.child,t.child=o):(n=i.last,n!==null?n.sibling=o:t.child=o,i.last=o)}return i.tail!==null?(t=i.tail,i.rendering=t,i.tail=t.sibling,i.renderingStartTime=fe(),t.sibling=null,n=le.current,Z(le,r?n&1|2:n&1),t):(Ne(t),null);case 22:case 23:return Yu(),r=t.memoizedState!==null,e!==null&&e.memoizedState!==null!==r&&(t.flags|=8192),r&&t.mode&1?$e&1073741824&&(Ne(t),t.subtreeFlags&6&&(t.flags|=8192)):Ne(t),null;case 24:return null;case 25:return null}throw Error(x(156,t.tag))}function mm(e,t){switch(Nu(t),t.tag){case 1:return Ue(t.type)&&Wl(),e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 3:return Gn(),te(je),te(Pe),Ou(),e=t.flags,e&65536&&!(e&128)?(t.flags=e&-65537|128,t):null;case 5:return Du(t),null;case 13:if(te(le),e=t.memoizedState,e!==null&&e.dehydrated!==null){if(t.alternate===null)throw Error(x(340));Kn()}return e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 19:return te(le),null;case 4:return Gn(),null;case 10:return Mu(t.type._context),null;case 22:case 23:return Yu(),null;case 24:return null;default:return null}}var El=!1,Te=!1,hm=typeof WeakSet=="function"?WeakSet:Set,T=null;function In(e,t){var n=e.ref;if(n!==null)if(typeof n=="function")try{n(null)}catch(r){ae(e,t,r)}else n.current=null}function tu(e,t,n){try{n()}catch(r){ae(e,t,r)}}var Ua=!1;function gm(e,t){if(jo=Vl,e=Dc(),Cu(e)){if("selectionStart"in e)var n={start:e.selectionStart,end:e.selectionEnd};else e:{n=(n=e.ownerDocument)&&n.defaultView||window;var r=n.getSelection&&n.getSelection();if(r&&r.rangeCount!==0){n=r.anchorNode;var l=r.anchorOffset,i=r.focusNode;r=r.focusOffset;try{n.nodeType,i.nodeType}catch{n=null;break e}var o=0,u=-1,s=-1,c=0,v=0,g=e,m=null;t:for(;;){for(var E;g!==n||l!==0&&g.nodeType!==3||(u=o+l),g!==i||r!==0&&g.nodeType!==3||(s=o+r),g.nodeType===3&&(o+=g.nodeValue.length),(E=g.firstChild)!==null;)m=g,g=E;for(;;){if(g===e)break t;if(m===n&&++c===l&&(u=o),m===i&&++v===r&&(s=o),(E=g.nextSibling)!==null)break;g=m,m=g.parentNode}g=E}n=u===-1||s===-1?null:{start:u,end:s}}else n=null}n=n||{start:0,end:0}}else n=null;for(Uo={focusedElem:e,selectionRange:n},Vl=!1,T=t;T!==null;)if(t=T,e=t.child,(t.subtreeFlags&1028)!==0&&e!==null)e.return=t,T=e;else for(;T!==null;){t=T;try{var C=t.alternate;if(t.flags&1024)switch(t.tag){case 0:case 11:case 15:break;case 1:if(C!==null){var N=C.memoizedProps,H=C.memoizedState,f=t.stateNode,a=f.getSnapshotBeforeUpdate(t.elementType===t.type?N:it(t.type,N),H);f.__reactInternalSnapshotBeforeUpdate=a}break;case 3:var p=t.stateNode.containerInfo;p.nodeType===1?p.textContent="":p.nodeType===9&&p.documentElement&&p.removeChild(p.documentElement);break;case 5:case 6:case 4:case 17:break;default:throw Error(x(163))}}catch(y){ae(t,t.return,y)}if(e=t.sibling,e!==null){e.return=t.return,T=e;break}T=t.return}return C=Ua,Ua=!1,C}function Sr(e,t,n){var r=t.updateQueue;if(r=r!==null?r.lastEffect:null,r!==null){var l=r=r.next;do{if((l.tag&e)===e){var i=l.destroy;l.destroy=void 0,i!==void 0&&tu(t,n,i)}l=l.next}while(l!==r)}}function pi(e,t){if(t=t.updateQueue,t=t!==null?t.lastEffect:null,t!==null){var n=t=t.next;do{if((n.tag&e)===e){var r=n.create;n.destroy=r()}n=n.next}while(n!==t)}}function nu(e){var t=e.ref;if(t!==null){var n=e.stateNode;switch(e.tag){case 5:e=n;break;default:e=n}typeof t=="function"?t(e):t.current=e}}function Lf(e){var t=e.alternate;t!==null&&(e.alternate=null,Lf(t)),e.child=null,e.deletions=null,e.sibling=null,e.tag===5&&(t=e.stateNode,t!==null&&(delete t[gt],delete t[Or],delete t[$o],delete t[Jp],delete t[bp])),e.stateNode=null,e.return=null,e.dependencies=null,e.memoizedProps=null,e.memoizedState=null,e.pendingProps=null,e.stateNode=null,e.updateQueue=null}function Ff(e){return e.tag===5||e.tag===3||e.tag===4}function Va(e){e:for(;;){for(;e.sibling===null;){if(e.return===null||Ff(e.return))return null;e=e.return}for(e.sibling.return=e.return,e=e.sibling;e.tag!==5&&e.tag!==6&&e.tag!==18;){if(e.flags&2||e.child===null||e.tag===4)continue e;e.child.return=e,e=e.child}if(!(e.flags&2))return e.stateNode}}function ru(e,t,n){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?n.nodeType===8?n.parentNode.insertBefore(e,t):n.insertBefore(e,t):(n.nodeType===8?(t=n.parentNode,t.insertBefore(e,n)):(t=n,t.appendChild(e)),n=n._reactRootContainer,n!=null||t.onclick!==null||(t.onclick=Hl));else if(r!==4&&(e=e.child,e!==null))for(ru(e,t,n),e=e.sibling;e!==null;)ru(e,t,n),e=e.sibling}function lu(e,t,n){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?n.insertBefore(e,t):n.appendChild(e);else if(r!==4&&(e=e.child,e!==null))for(lu(e,t,n),e=e.sibling;e!==null;)lu(e,t,n),e=e.sibling}var ke=null,ot=!1;function At(e,t,n){for(n=n.child;n!==null;)Rf(e,t,n),n=n.sibling}function Rf(e,t,n){if(vt&&typeof vt.onCommitFiberUnmount=="function")try{vt.onCommitFiberUnmount(ii,n)}catch{}switch(n.tag){case 5:Te||In(n,t);case 6:var r=ke,l=ot;ke=null,At(e,t,n),ke=r,ot=l,ke!==null&&(ot?(e=ke,n=n.stateNode,e.nodeType===8?e.parentNode.removeChild(n):e.removeChild(n)):ke.removeChild(n.stateNode));break;case 18:ke!==null&&(ot?(e=ke,n=n.stateNode,e.nodeType===8?oo(e.parentNode,n):e.nodeType===1&&oo(e,n),Mr(e)):oo(ke,n.stateNode));break;case 4:r=ke,l=ot,ke=n.stateNode.containerInfo,ot=!0,At(e,t,n),ke=r,ot=l;break;case 0:case 11:case 14:case 15:if(!Te&&(r=n.updateQueue,r!==null&&(r=r.lastEffect,r!==null))){l=r=r.next;do{var i=l,o=i.destroy;i=i.tag,o!==void 0&&(i&2||i&4)&&tu(n,t,o),l=l.next}while(l!==r)}At(e,t,n);break;case 1:if(!Te&&(In(n,t),r=n.stateNode,typeof r.componentWillUnmount=="function"))try{r.props=n.memoizedProps,r.state=n.memoizedState,r.componentWillUnmount()}catch(u){ae(n,t,u)}At(e,t,n);break;case 21:At(e,t,n);break;case 22:n.mode&1?(Te=(r=Te)||n.memoizedState!==null,At(e,t,n),Te=r):At(e,t,n);break;default:At(e,t,n)}}function Ba(e){var t=e.updateQueue;if(t!==null){e.updateQueue=null;var n=e.stateNode;n===null&&(n=e.stateNode=new hm),t.forEach(function(r){var l=_m.bind(null,e,r);n.has(r)||(n.add(r),r.then(l,l))})}}function lt(e,t){var n=t.deletions;if(n!==null)for(var r=0;r<n.length;r++){var l=n[r];try{var i=e,o=t,u=o;e:for(;u!==null;){switch(u.tag){case 5:ke=u.stateNode,ot=!1;break e;case 3:ke=u.stateNode.containerInfo,ot=!0;break e;case 4:ke=u.stateNode.containerInfo,ot=!0;break e}u=u.return}if(ke===null)throw Error(x(160));Rf(i,o,l),ke=null,ot=!1;var s=l.alternate;s!==null&&(s.return=null),l.return=null}catch(c){ae(l,t,c)}}if(t.subtreeFlags&12854)for(t=t.child;t!==null;)Df(t,e),t=t.sibling}function Df(e,t){var n=e.alternate,r=e.flags;switch(e.tag){case 0:case 11:case 14:case 15:if(lt(t,e),mt(e),r&4){try{Sr(3,e,e.return),pi(3,e)}catch(N){ae(e,e.return,N)}try{Sr(5,e,e.return)}catch(N){ae(e,e.return,N)}}break;case 1:lt(t,e),mt(e),r&512&&n!==null&&In(n,n.return);break;case 5:if(lt(t,e),mt(e),r&512&&n!==null&&In(n,n.return),e.flags&32){var l=e.stateNode;try{Nr(l,"")}catch(N){ae(e,e.return,N)}}if(r&4&&(l=e.stateNode,l!=null)){var i=e.memoizedProps,o=n!==null?n.memoizedProps:i,u=e.type,s=e.updateQueue;if(e.updateQueue=null,s!==null)try{u==="input"&&i.type==="radio"&&i.name!=null&&tc(l,i),Po(u,o);var c=Po(u,i);for(o=0;o<s.length;o+=2){var v=s[o],g=s[o+1];v==="style"?oc(l,g):v==="dangerouslySetInnerHTML"?lc(l,g):v==="children"?Nr(l,g):fu(l,v,g,c)}switch(u){case"input":Eo(l,i);break;case"textarea":nc(l,i);break;case"select":var m=l._wrapperState.wasMultiple;l._wrapperState.wasMultiple=!!i.multiple;var E=i.value;E!=null?Un(l,!!i.multiple,E,!1):m!==!!i.multiple&&(i.defaultValue!=null?Un(l,!!i.multiple,i.defaultValue,!0):Un(l,!!i.multiple,i.multiple?[]:"",!1))}l[Or]=i}catch(N){ae(e,e.return,N)}}break;case 6:if(lt(t,e),mt(e),r&4){if(e.stateNode===null)throw Error(x(162));l=e.stateNode,i=e.memoizedProps;try{l.nodeValue=i}catch(N){ae(e,e.return,N)}}break;case 3:if(lt(t,e),mt(e),r&4&&n!==null&&n.memoizedState.isDehydrated)try{Mr(t.containerInfo)}catch(N){ae(e,e.return,N)}break;case 4:lt(t,e),mt(e);break;case 13:lt(t,e),mt(e),l=e.child,l.flags&8192&&(i=l.memoizedState!==null,l.stateNode.isHidden=i,!i||l.alternate!==null&&l.alternate.memoizedState!==null||(Wu=fe())),r&4&&Ba(e);break;case 22:if(v=n!==null&&n.memoizedState!==null,e.mode&1?(Te=(c=Te)||v,lt(t,e),Te=c):lt(t,e),mt(e),r&8192){if(c=e.memoizedState!==null,(e.stateNode.isHidden=c)&&!v&&e.mode&1)for(T=e,v=e.child;v!==null;){for(g=T=v;T!==null;){switch(m=T,E=m.child,m.tag){case 0:case 11:case 14:case 15:Sr(4,m,m.return);break;case 1:In(m,m.return);var C=m.stateNode;if(typeof C.componentWillUnmount=="function"){r=m,n=m.return;try{t=r,C.props=t.memoizedProps,C.state=t.memoizedState,C.componentWillUnmount()}catch(N){ae(r,n,N)}}break;case 5:In(m,m.return);break;case 22:if(m.memoizedState!==null){Ha(g);continue}}E!==null?(E.return=m,T=E):Ha(g)}v=v.sibling}e:for(v=null,g=e;;){if(g.tag===5){if(v===null){v=g;try{l=g.stateNode,c?(i=l.style,typeof i.setProperty=="function"?i.setProperty("display","none","important"):i.display="none"):(u=g.stateNode,s=g.memoizedProps.style,o=s!=null&&s.hasOwnProperty("display")?s.display:null,u.style.display=ic("display",o))}catch(N){ae(e,e.return,N)}}}else if(g.tag===6){if(v===null)try{g.stateNode.nodeValue=c?"":g.memoizedProps}catch(N){ae(e,e.return,N)}}else if((g.tag!==22&&g.tag!==23||g.memoizedState===null||g===e)&&g.child!==null){g.child.return=g,g=g.child;continue}if(g===e)break e;for(;g.sibling===null;){if(g.return===null||g.return===e)break e;v===g&&(v=null),g=g.return}v===g&&(v=null),g.sibling.return=g.return,g=g.sibling}}break;case 19:lt(t,e),mt(e),r&4&&Ba(e);break;case 21:break;default:lt(t,e),mt(e)}}function mt(e){var t=e.flags;if(t&2){try{e:{for(var n=e.return;n!==null;){if(Ff(n)){var r=n;break e}n=n.return}throw Error(x(160))}switch(r.tag){case 5:var l=r.stateNode;r.flags&32&&(Nr(l,""),r.flags&=-33);var i=Va(e);lu(e,i,l);break;case 3:case 4:var o=r.stateNode.containerInfo,u=Va(e);ru(e,u,o);break;default:throw Error(x(161))}}catch(s){ae(e,e.return,s)}e.flags&=-3}t&4096&&(e.flags&=-4097)}function vm(e,t,n){T=e,Of(e,t,n)}function Of(e,t,n){for(var r=(e.mode&1)!==0;T!==null;){var l=T,i=l.child;if(l.tag===22&&r){var o=l.memoizedState!==null||El;if(!o){var u=l.alternate,s=u!==null&&u.memoizedState!==null||Te;u=El;var c=Te;if(El=o,(Te=s)&&!c)for(T=l;T!==null;)o=T,s=o.child,o.tag===22&&o.memoizedState!==null?Wa(l):s!==null?(s.return=o,T=s):Wa(l);for(;i!==null;)T=i,Of(i,t,n),i=i.sibling;T=l,El=u,Te=c}$a(e,t,n)}else l.subtreeFlags&8772&&i!==null?(i.return=l,T=i):$a(e,t,n)}}function $a(e){for(;T!==null;){var t=T;if(t.flags&8772){var n=t.alternate;try{if(t.flags&8772)switch(t.tag){case 0:case 11:case 15:Te||pi(5,t);break;case 1:var r=t.stateNode;if(t.flags&4&&!Te)if(n===null)r.componentDidMount();else{var l=t.elementType===t.type?n.memoizedProps:it(t.type,n.memoizedProps);r.componentDidUpdate(l,n.memoizedState,r.__reactInternalSnapshotBeforeUpdate)}var i=t.updateQueue;i!==null&&Na(t,i,r);break;case 3:var o=t.updateQueue;if(o!==null){if(n=null,t.child!==null)switch(t.child.tag){case 5:n=t.child.stateNode;break;case 1:n=t.child.stateNode}Na(t,o,n)}break;case 5:var u=t.stateNode;if(n===null&&t.flags&4){n=u;var s=t.memoizedProps;switch(t.type){case"button":case"input":case"select":case"textarea":s.autoFocus&&n.focus();break;case"img":s.src&&(n.src=s.src)}}break;case 6:break;case 4:break;case 12:break;case 13:if(t.memoizedState===null){var c=t.alternate;if(c!==null){var v=c.memoizedState;if(v!==null){var g=v.dehydrated;g!==null&&Mr(g)}}}break;case 19:case 17:case 21:case 22:case 23:case 25:break;default:throw Error(x(163))}Te||t.flags&512&&nu(t)}catch(m){ae(t,t.return,m)}}if(t===e){T=null;break}if(n=t.sibling,n!==null){n.return=t.return,T=n;break}T=t.return}}function Ha(e){for(;T!==null;){var t=T;if(t===e){T=null;break}var n=t.sibling;if(n!==null){n.return=t.return,T=n;break}T=t.return}}function Wa(e){for(;T!==null;){var t=T;try{switch(t.tag){case 0:case 11:case 15:var n=t.return;try{pi(4,t)}catch(s){ae(t,n,s)}break;case 1:var r=t.stateNode;if(typeof r.componentDidMount=="function"){var l=t.return;try{r.componentDidMount()}catch(s){ae(t,l,s)}}var i=t.return;try{nu(t)}catch(s){ae(t,i,s)}break;case 5:var o=t.return;try{nu(t)}catch(s){ae(t,o,s)}}}catch(s){ae(t,t.return,s)}if(t===e){T=null;break}var u=t.sibling;if(u!==null){u.return=t.return,T=u;break}T=t.return}}var ym=Math.ceil,ei=Lt.ReactCurrentDispatcher,$u=Lt.ReactCurrentOwner,be=Lt.ReactCurrentBatchConfig,j=0,xe=null,de=null,Se=0,$e=0,jn=en(0),ge=0,Br=null,yn=0,mi=0,Hu=0,Er=null,Ae=null,Wu=0,Zn=1/0,St=null,ti=!1,iu=null,Xt=null,Cl=!1,$t=null,ni=0,Cr=0,ou=null,Fl=-1,Rl=0;function Fe(){return j&6?fe():Fl!==-1?Fl:Fl=fe()}function Gt(e){return e.mode&1?j&2&&Se!==0?Se&-Se:tm.transition!==null?(Rl===0&&(Rl=yc()),Rl):(e=B,e!==0||(e=window.event,e=e===void 0?16:_c(e.type)),e):1}function at(e,t,n,r){if(50<Cr)throw Cr=0,ou=null,Error(x(185));$r(e,n,r),(!(j&2)||e!==xe)&&(e===xe&&(!(j&2)&&(mi|=n),ge===4&&Vt(e,Se)),Ve(e,r),n===1&&j===0&&!(t.mode&1)&&(Zn=fe()+500,ci&&tn()))}function Ve(e,t){var n=e.callbackNode;rp(e,t);var r=Ul(e,e===xe?Se:0);if(r===0)n!==null&&Js(n),e.callbackNode=null,e.callbackPriority=0;else if(t=r&-r,e.callbackPriority!==t){if(n!=null&&Js(n),t===1)e.tag===0?em(Qa.bind(null,e)):Wc(Qa.bind(null,e)),qp(function(){!(j&6)&&tn()}),n=null;else{switch(wc(r)){case 1:n=gu;break;case 4:n=gc;break;case 16:n=jl;break;case 536870912:n=vc;break;default:n=jl}n=Hf(n,Af.bind(null,e))}e.callbackPriority=t,e.callbackNode=n}}function Af(e,t){if(Fl=-1,Rl=0,j&6)throw Error(x(327));var n=e.callbackNode;if(Wn()&&e.callbackNode!==n)return null;var r=Ul(e,e===xe?Se:0);if(r===0)return null;if(r&30||r&e.expiredLanes||t)t=ri(e,r);else{t=r;var l=j;j|=2;var i=jf();(xe!==e||Se!==t)&&(St=null,Zn=fe()+500,pn(e,t));do try{km();break}catch(u){If(e,u)}while(!0);zu(),ei.current=i,j=l,de!==null?t=0:(xe=null,Se=0,t=ge)}if(t!==0){if(t===2&&(l=Ro(e),l!==0&&(r=l,t=uu(e,l))),t===1)throw n=Br,pn(e,0),Vt(e,r),Ve(e,fe()),n;if(t===6)Vt(e,r);else{if(l=e.current.alternate,!(r&30)&&!wm(l)&&(t=ri(e,r),t===2&&(i=Ro(e),i!==0&&(r=i,t=uu(e,i))),t===1))throw n=Br,pn(e,0),Vt(e,r),Ve(e,fe()),n;switch(e.finishedWork=l,e.finishedLanes=r,t){case 0:case 1:throw Error(x(345));case 2:an(e,Ae,St);break;case 3:if(Vt(e,r),(r&130023424)===r&&(t=Wu+500-fe(),10<t)){if(Ul(e,0)!==0)break;if(l=e.suspendedLanes,(l&r)!==r){Fe(),e.pingedLanes|=e.suspendedLanes&l;break}e.timeoutHandle=Bo(an.bind(null,e,Ae,St),t);break}an(e,Ae,St);break;case 4:if(Vt(e,r),(r&4194240)===r)break;for(t=e.eventTimes,l=-1;0<r;){var o=31-st(r);i=1<<o,o=t[o],o>l&&(l=o),r&=~i}if(r=l,r=fe()-r,r=(120>r?120:480>r?480:1080>r?1080:1920>r?1920:3e3>r?3e3:4320>r?4320:1960*ym(r/1960))-r,10<r){e.timeoutHandle=Bo(an.bind(null,e,Ae,St),r);break}an(e,Ae,St);break;case 5:an(e,Ae,St);break;default:throw Error(x(329))}}}return Ve(e,fe()),e.callbackNode===n?Af.bind(null,e):null}function uu(e,t){var n=Er;return e.current.memoizedState.isDehydrated&&(pn(e,t).flags|=256),e=ri(e,t),e!==2&&(t=Ae,Ae=n,t!==null&&su(t)),e}function su(e){Ae===null?Ae=e:Ae.push.apply(Ae,e)}function wm(e){for(var t=e;;){if(t.flags&16384){var n=t.updateQueue;if(n!==null&&(n=n.stores,n!==null))for(var r=0;r<n.length;r++){var l=n[r],i=l.getSnapshot;l=l.value;try{if(!ct(i(),l))return!1}catch{return!1}}}if(n=t.child,t.subtreeFlags&16384&&n!==null)n.return=t,t=n;else{if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return!0;t=t.return}t.sibling.return=t.return,t=t.sibling}}return!0}function Vt(e,t){for(t&=~Hu,t&=~mi,e.suspendedLanes|=t,e.pingedLanes&=~t,e=e.expirationTimes;0<t;){var n=31-st(t),r=1<<n;e[n]=-1,t&=~r}}function Qa(e){if(j&6)throw Error(x(327));Wn();var t=Ul(e,0);if(!(t&1))return Ve(e,fe()),null;var n=ri(e,t);if(e.tag!==0&&n===2){var r=Ro(e);r!==0&&(t=r,n=uu(e,r))}if(n===1)throw n=Br,pn(e,0),Vt(e,t),Ve(e,fe()),n;if(n===6)throw Error(x(345));return e.finishedWork=e.current.alternate,e.finishedLanes=t,an(e,Ae,St),Ve(e,fe()),null}function Qu(e,t){var n=j;j|=1;try{return e(t)}finally{j=n,j===0&&(Zn=fe()+500,ci&&tn())}}function wn(e){$t!==null&&$t.tag===0&&!(j&6)&&Wn();var t=j;j|=1;var n=be.transition,r=B;try{if(be.transition=null,B=1,e)return e()}finally{B=r,be.transition=n,j=t,!(j&6)&&tn()}}function Yu(){$e=jn.current,te(jn)}function pn(e,t){e.finishedWork=null,e.finishedLanes=0;var n=e.timeoutHandle;if(n!==-1&&(e.timeoutHandle=-1,Gp(n)),de!==null)for(n=de.return;n!==null;){var r=n;switch(Nu(r),r.tag){case 1:r=r.type.childContextTypes,r!=null&&Wl();break;case 3:Gn(),te(je),te(Pe),Ou();break;case 5:Du(r);break;case 4:Gn();break;case 13:te(le);break;case 19:te(le);break;case 10:Mu(r.type._context);break;case 22:case 23:Yu()}n=n.return}if(xe=e,de=e=qt(e.current,null),Se=$e=t,ge=0,Br=null,Hu=mi=yn=0,Ae=Er=null,fn!==null){for(t=0;t<fn.length;t++)if(n=fn[t],r=n.interleaved,r!==null){n.interleaved=null;var l=r.next,i=n.pending;if(i!==null){var o=i.next;i.next=l,r.next=o}n.pending=r}fn=null}return e}function If(e,t){do{var n=de;try{if(zu(),zl.current=bl,Jl){for(var r=ie.memoizedState;r!==null;){var l=r.queue;l!==null&&(l.pending=null),r=r.next}Jl=!1}if(vn=0,we=he=ie=null,kr=!1,jr=0,$u.current=null,n===null||n.return===null){ge=1,Br=t,de=null;break}e:{var i=e,o=n.return,u=n,s=t;if(t=Se,u.flags|=32768,s!==null&&typeof s=="object"&&typeof s.then=="function"){var c=s,v=u,g=v.tag;if(!(v.mode&1)&&(g===0||g===11||g===15)){var m=v.alternate;m?(v.updateQueue=m.updateQueue,v.memoizedState=m.memoizedState,v.lanes=m.lanes):(v.updateQueue=null,v.memoizedState=null)}var E=Fa(o);if(E!==null){E.flags&=-257,Ra(E,o,u,i,t),E.mode&1&&La(i,c,t),t=E,s=c;var C=t.updateQueue;if(C===null){var N=new Set;N.add(s),t.updateQueue=N}else C.add(s);break e}else{if(!(t&1)){La(i,c,t),Ku();break e}s=Error(x(426))}}else if(re&&u.mode&1){var H=Fa(o);if(H!==null){!(H.flags&65536)&&(H.flags|=256),Ra(H,o,u,i,t),Tu(qn(s,u));break e}}i=s=qn(s,u),ge!==4&&(ge=2),Er===null?Er=[i]:Er.push(i),i=o;do{switch(i.tag){case 3:i.flags|=65536,t&=-t,i.lanes|=t;var f=xf(i,s,t);_a(i,f);break e;case 1:u=s;var a=i.type,p=i.stateNode;if(!(i.flags&128)&&(typeof a.getDerivedStateFromError=="function"||p!==null&&typeof p.componentDidCatch=="function"&&(Xt===null||!Xt.has(p)))){i.flags|=65536,t&=-t,i.lanes|=t;var y=kf(i,u,t);_a(i,y);break e}}i=i.return}while(i!==null)}Vf(n)}catch(_){t=_,de===n&&n!==null&&(de=n=n.return);continue}break}while(!0)}function jf(){var e=ei.current;return ei.current=bl,e===null?bl:e}function Ku(){(ge===0||ge===3||ge===2)&&(ge=4),xe===null||!(yn&268435455)&&!(mi&268435455)||Vt(xe,Se)}function ri(e,t){var n=j;j|=2;var r=jf();(xe!==e||Se!==t)&&(St=null,pn(e,t));do try{xm();break}catch(l){If(e,l)}while(!0);if(zu(),j=n,ei.current=r,de!==null)throw Error(x(261));return xe=null,Se=0,ge}function xm(){for(;de!==null;)Uf(de)}function km(){for(;de!==null&&!Xd();)Uf(de)}function Uf(e){var t=$f(e.alternate,e,$e);e.memoizedProps=e.pendingProps,t===null?Vf(e):de=t,$u.current=null}function Vf(e){var t=e;do{var n=t.alternate;if(e=t.return,t.flags&32768){if(n=mm(n,t),n!==null){n.flags&=32767,de=n;return}if(e!==null)e.flags|=32768,e.subtreeFlags=0,e.deletions=null;else{ge=6,de=null;return}}else if(n=pm(n,t,$e),n!==null){de=n;return}if(t=t.sibling,t!==null){de=t;return}de=t=e}while(t!==null);ge===0&&(ge=5)}function an(e,t,n){var r=B,l=be.transition;try{be.transition=null,B=1,Sm(e,t,n,r)}finally{be.transition=l,B=r}return null}function Sm(e,t,n,r){do Wn();while($t!==null);if(j&6)throw Error(x(327));n=e.finishedWork;var l=e.finishedLanes;if(n===null)return null;if(e.finishedWork=null,e.finishedLanes=0,n===e.current)throw Error(x(177));e.callbackNode=null,e.callbackPriority=0;var i=n.lanes|n.childLanes;if(lp(e,i),e===xe&&(de=xe=null,Se=0),!(n.subtreeFlags&2064)&&!(n.flags&2064)||Cl||(Cl=!0,Hf(jl,function(){return Wn(),null})),i=(n.flags&15990)!==0,n.subtreeFlags&15990||i){i=be.transition,be.transition=null;var o=B;B=1;var u=j;j|=4,$u.current=null,gm(e,n),Df(n,e),Wp(Uo),Vl=!!jo,Uo=jo=null,e.current=n,vm(n,e,l),Gd(),j=u,B=o,be.transition=i}else e.current=n;if(Cl&&(Cl=!1,$t=e,ni=l),i=e.pendingLanes,i===0&&(Xt=null),Jd(n.stateNode,r),Ve(e,fe()),t!==null)for(r=e.onRecoverableError,n=0;n<t.length;n++)l=t[n],r(l.value,{componentStack:l.stack,digest:l.digest});if(ti)throw ti=!1,e=iu,iu=null,e;return ni&1&&e.tag!==0&&Wn(),i=e.pendingLanes,i&1?e===ou?Cr++:(Cr=0,ou=e):Cr=0,tn(),null}function Wn(){if($t!==null){var e=wc(ni),t=be.transition,n=B;try{if(be.transition=null,B=16>e?16:e,$t===null)var r=!1;else{if(e=$t,$t=null,ni=0,j&6)throw Error(x(331));var l=j;for(j|=4,T=e.current;T!==null;){var i=T,o=i.child;if(T.flags&16){var u=i.deletions;if(u!==null){for(var s=0;s<u.length;s++){var c=u[s];for(T=c;T!==null;){var v=T;switch(v.tag){case 0:case 11:case 15:Sr(8,v,i)}var g=v.child;if(g!==null)g.return=v,T=g;else for(;T!==null;){v=T;var m=v.sibling,E=v.return;if(Lf(v),v===c){T=null;break}if(m!==null){m.return=E,T=m;break}T=E}}}var C=i.alternate;if(C!==null){var N=C.child;if(N!==null){C.child=null;do{var H=N.sibling;N.sibling=null,N=H}while(N!==null)}}T=i}}if(i.subtreeFlags&2064&&o!==null)o.return=i,T=o;else e:for(;T!==null;){if(i=T,i.flags&2048)switch(i.tag){case 0:case 11:case 15:Sr(9,i,i.return)}var f=i.sibling;if(f!==null){f.return=i.return,T=f;break e}T=i.return}}var a=e.current;for(T=a;T!==null;){o=T;var p=o.child;if(o.subtreeFlags&2064&&p!==null)p.return=o,T=p;else e:for(o=a;T!==null;){if(u=T,u.flags&2048)try{switch(u.tag){case 0:case 11:case 15:pi(9,u)}}catch(_){ae(u,u.return,_)}if(u===o){T=null;break e}var y=u.sibling;if(y!==null){y.return=u.return,T=y;break e}T=u.return}}if(j=l,tn(),vt&&typeof vt.onPostCommitFiberRoot=="function")try{vt.onPostCommitFiberRoot(ii,e)}catch{}r=!0}return r}finally{B=n,be.transition=t}}return!1}function Ya(e,t,n){t=qn(n,t),t=xf(e,t,1),e=Kt(e,t,1),t=Fe(),e!==null&&($r(e,1,t),Ve(e,t))}function ae(e,t,n){if(e.tag===3)Ya(e,e,n);else for(;t!==null;){if(t.tag===3){Ya(t,e,n);break}else if(t.tag===1){var r=t.stateNode;if(typeof t.type.getDerivedStateFromError=="function"||typeof r.componentDidCatch=="function"&&(Xt===null||!Xt.has(r))){e=qn(n,e),e=kf(t,e,1),t=Kt(t,e,1),e=Fe(),t!==null&&($r(t,1,e),Ve(t,e));break}}t=t.return}}function Em(e,t,n){var r=e.pingCache;r!==null&&r.delete(t),t=Fe(),e.pingedLanes|=e.suspendedLanes&n,xe===e&&(Se&n)===n&&(ge===4||ge===3&&(Se&130023424)===Se&&500>fe()-Wu?pn(e,0):Hu|=n),Ve(e,t)}function Bf(e,t){t===0&&(e.mode&1?(t=cl,cl<<=1,!(cl&130023424)&&(cl=4194304)):t=1);var n=Fe();e=zt(e,t),e!==null&&($r(e,t,n),Ve(e,n))}function Cm(e){var t=e.memoizedState,n=0;t!==null&&(n=t.retryLane),Bf(e,n)}function _m(e,t){var n=0;switch(e.tag){case 13:var r=e.stateNode,l=e.memoizedState;l!==null&&(n=l.retryLane);break;case 19:r=e.stateNode;break;default:throw Error(x(314))}r!==null&&r.delete(t),Bf(e,n)}var $f;$f=function(e,t,n){if(e!==null)if(e.memoizedProps!==t.pendingProps||je.current)Ie=!0;else{if(!(e.lanes&n)&&!(t.flags&128))return Ie=!1,dm(e,t,n);Ie=!!(e.flags&131072)}else Ie=!1,re&&t.flags&1048576&&Qc(t,Kl,t.index);switch(t.lanes=0,t.tag){case 2:var r=t.type;Ll(e,t),e=t.pendingProps;var l=Yn(t,Pe.current);Hn(t,n),l=Iu(null,t,r,e,l,n);var i=ju();return t.flags|=1,typeof l=="object"&&l!==null&&typeof l.render=="function"&&l.$$typeof===void 0?(t.tag=1,t.memoizedState=null,t.updateQueue=null,Ue(r)?(i=!0,Ql(t)):i=!1,t.memoizedState=l.state!==null&&l.state!==void 0?l.state:null,Fu(t),l.updater=di,t.stateNode=l,l._reactInternals=t,Xo(t,r,e,n),t=Zo(null,t,r,!0,i,n)):(t.tag=0,re&&i&&_u(t),Le(null,t,l,n),t=t.child),t;case 16:r=t.elementType;e:{switch(Ll(e,t),e=t.pendingProps,l=r._init,r=l(r._payload),t.type=r,l=t.tag=Tm(r),e=it(r,e),l){case 0:t=qo(null,t,r,e,n);break e;case 1:t=Aa(null,t,r,e,n);break e;case 11:t=Da(null,t,r,e,n);break e;case 14:t=Oa(null,t,r,it(r.type,e),n);break e}throw Error(x(306,r,""))}return t;case 0:return r=t.type,l=t.pendingProps,l=t.elementType===r?l:it(r,l),qo(e,t,r,l,n);case 1:return r=t.type,l=t.pendingProps,l=t.elementType===r?l:it(r,l),Aa(e,t,r,l,n);case 3:e:{if(_f(t),e===null)throw Error(x(387));r=t.pendingProps,i=t.memoizedState,l=i.element,Zc(e,t),ql(t,r,null,n);var o=t.memoizedState;if(r=o.element,i.isDehydrated)if(i={element:r,isDehydrated:!1,cache:o.cache,pendingSuspenseBoundaries:o.pendingSuspenseBoundaries,transitions:o.transitions},t.updateQueue.baseState=i,t.memoizedState=i,t.flags&256){l=qn(Error(x(423)),t),t=Ia(e,t,r,n,l);break e}else if(r!==l){l=qn(Error(x(424)),t),t=Ia(e,t,r,n,l);break e}else for(He=Yt(t.stateNode.containerInfo.firstChild),We=t,re=!0,ut=null,n=Gc(t,null,r,n),t.child=n;n;)n.flags=n.flags&-3|4096,n=n.sibling;else{if(Kn(),r===l){t=Mt(e,t,n);break e}Le(e,t,r,n)}t=t.child}return t;case 5:return Jc(t),e===null&&Qo(t),r=t.type,l=t.pendingProps,i=e!==null?e.memoizedProps:null,o=l.children,Vo(r,l)?o=null:i!==null&&Vo(r,i)&&(t.flags|=32),Cf(e,t),Le(e,t,o,n),t.child;case 6:return e===null&&Qo(t),null;case 13:return Nf(e,t,n);case 4:return Ru(t,t.stateNode.containerInfo),r=t.pendingProps,e===null?t.child=Xn(t,null,r,n):Le(e,t,r,n),t.child;case 11:return r=t.type,l=t.pendingProps,l=t.elementType===r?l:it(r,l),Da(e,t,r,l,n);case 7:return Le(e,t,t.pendingProps,n),t.child;case 8:return Le(e,t,t.pendingProps.children,n),t.child;case 12:return Le(e,t,t.pendingProps.children,n),t.child;case 10:e:{if(r=t.type._context,l=t.pendingProps,i=t.memoizedProps,o=l.value,Z(Xl,r._currentValue),r._currentValue=o,i!==null)if(ct(i.value,o)){if(i.children===l.children&&!je.current){t=Mt(e,t,n);break e}}else for(i=t.child,i!==null&&(i.return=t);i!==null;){var u=i.dependencies;if(u!==null){o=i.child;for(var s=u.firstContext;s!==null;){if(s.context===r){if(i.tag===1){s=Nt(-1,n&-n),s.tag=2;var c=i.updateQueue;if(c!==null){c=c.shared;var v=c.pending;v===null?s.next=s:(s.next=v.next,v.next=s),c.pending=s}}i.lanes|=n,s=i.alternate,s!==null&&(s.lanes|=n),Yo(i.return,n,t),u.lanes|=n;break}s=s.next}}else if(i.tag===10)o=i.type===t.type?null:i.child;else if(i.tag===18){if(o=i.return,o===null)throw Error(x(341));o.lanes|=n,u=o.alternate,u!==null&&(u.lanes|=n),Yo(o,n,t),o=i.sibling}else o=i.child;if(o!==null)o.return=i;else for(o=i;o!==null;){if(o===t){o=null;break}if(i=o.sibling,i!==null){i.return=o.return,o=i;break}o=o.return}i=o}Le(e,t,l.children,n),t=t.child}return t;case 9:return l=t.type,r=t.pendingProps.children,Hn(t,n),l=et(l),r=r(l),t.flags|=1,Le(e,t,r,n),t.child;case 14:return r=t.type,l=it(r,t.pendingProps),l=it(r.type,l),Oa(e,t,r,l,n);case 15:return Sf(e,t,t.type,t.pendingProps,n);case 17:return r=t.type,l=t.pendingProps,l=t.elementType===r?l:it(r,l),Ll(e,t),t.tag=1,Ue(r)?(e=!0,Ql(t)):e=!1,Hn(t,n),wf(t,r,l),Xo(t,r,l,n),Zo(null,t,r,!0,e,n);case 19:return Tf(e,t,n);case 22:return Ef(e,t,n)}throw Error(x(156,t.tag))};function Hf(e,t){return hc(e,t)}function Nm(e,t,n,r){this.tag=e,this.key=n,this.sibling=this.child=this.return=this.stateNode=this.type=this.elementType=null,this.index=0,this.ref=null,this.pendingProps=t,this.dependencies=this.memoizedState=this.updateQueue=this.memoizedProps=null,this.mode=r,this.subtreeFlags=this.flags=0,this.deletions=null,this.childLanes=this.lanes=0,this.alternate=null}function Je(e,t,n,r){return new Nm(e,t,n,r)}function Xu(e){return e=e.prototype,!(!e||!e.isReactComponent)}function Tm(e){if(typeof e=="function")return Xu(e)?1:0;if(e!=null){if(e=e.$$typeof,e===pu)return 11;if(e===mu)return 14}return 2}function qt(e,t){var n=e.alternate;return n===null?(n=Je(e.tag,t,e.key,e.mode),n.elementType=e.elementType,n.type=e.type,n.stateNode=e.stateNode,n.alternate=e,e.alternate=n):(n.pendingProps=t,n.type=e.type,n.flags=0,n.subtreeFlags=0,n.deletions=null),n.flags=e.flags&14680064,n.childLanes=e.childLanes,n.lanes=e.lanes,n.child=e.child,n.memoizedProps=e.memoizedProps,n.memoizedState=e.memoizedState,n.updateQueue=e.updateQueue,t=e.dependencies,n.dependencies=t===null?null:{lanes:t.lanes,firstContext:t.firstContext},n.sibling=e.sibling,n.index=e.index,n.ref=e.ref,n}function Dl(e,t,n,r,l,i){var o=2;if(r=e,typeof e=="function")Xu(e)&&(o=1);else if(typeof e=="string")o=5;else e:switch(e){case Pn:return mn(n.children,l,i,t);case du:o=8,l|=8;break;case yo:return e=Je(12,n,t,l|2),e.elementType=yo,e.lanes=i,e;case wo:return e=Je(13,n,t,l),e.elementType=wo,e.lanes=i,e;case xo:return e=Je(19,n,t,l),e.elementType=xo,e.lanes=i,e;case Ja:return hi(n,l,i,t);default:if(typeof e=="object"&&e!==null)switch(e.$$typeof){case qa:o=10;break e;case Za:o=9;break e;case pu:o=11;break e;case mu:o=14;break e;case It:o=16,r=null;break e}throw Error(x(130,e==null?e:typeof e,""))}return t=Je(o,n,t,l),t.elementType=e,t.type=r,t.lanes=i,t}function mn(e,t,n,r){return e=Je(7,e,r,t),e.lanes=n,e}function hi(e,t,n,r){return e=Je(22,e,r,t),e.elementType=Ja,e.lanes=n,e.stateNode={isHidden:!1},e}function ho(e,t,n){return e=Je(6,e,null,t),e.lanes=n,e}function go(e,t,n){return t=Je(4,e.children!==null?e.children:[],e.key,t),t.lanes=n,t.stateNode={containerInfo:e.containerInfo,pendingChildren:null,implementation:e.implementation},t}function Pm(e,t,n,r,l){this.tag=t,this.containerInfo=e,this.finishedWork=this.pingCache=this.current=this.pendingChildren=null,this.timeoutHandle=-1,this.callbackNode=this.pendingContext=this.context=null,this.callbackPriority=0,this.eventTimes=Ji(0),this.expirationTimes=Ji(-1),this.entangledLanes=this.finishedLanes=this.mutableReadLanes=this.expiredLanes=this.pingedLanes=this.suspendedLanes=this.pendingLanes=0,this.entanglements=Ji(0),this.identifierPrefix=r,this.onRecoverableError=l,this.mutableSourceEagerHydrationData=null}function Gu(e,t,n,r,l,i,o,u,s){return e=new Pm(e,t,n,u,s),t===1?(t=1,i===!0&&(t|=8)):t=0,i=Je(3,null,null,t),e.current=i,i.stateNode=e,i.memoizedState={element:r,isDehydrated:n,cache:null,transitions:null,pendingSuspenseBoundaries:null},Fu(i),e}function zm(e,t,n){var r=3<arguments.length&&arguments[3]!==void 0?arguments[3]:null;return{$$typeof:Tn,key:r==null?null:""+r,children:e,containerInfo:t,implementation:n}}function Wf(e){if(!e)return Jt;e=e._reactInternals;e:{if(kn(e)!==e||e.tag!==1)throw Error(x(170));var t=e;do{switch(t.tag){case 3:t=t.stateNode.context;break e;case 1:if(Ue(t.type)){t=t.stateNode.__reactInternalMemoizedMergedChildContext;break e}}t=t.return}while(t!==null);throw Error(x(171))}if(e.tag===1){var n=e.type;if(Ue(n))return Hc(e,n,t)}return t}function Qf(e,t,n,r,l,i,o,u,s){return e=Gu(n,r,!0,e,l,i,o,u,s),e.context=Wf(null),n=e.current,r=Fe(),l=Gt(n),i=Nt(r,l),i.callback=t??null,Kt(n,i,l),e.current.lanes=l,$r(e,l,r),Ve(e,r),e}function gi(e,t,n,r){var l=t.current,i=Fe(),o=Gt(l);return n=Wf(n),t.context===null?t.context=n:t.pendingContext=n,t=Nt(i,o),t.payload={element:e},r=r===void 0?null:r,r!==null&&(t.callback=r),e=Kt(l,t,o),e!==null&&(at(e,l,o,i),Pl(e,l,o)),o}function li(e){if(e=e.current,!e.child)return null;switch(e.child.tag){case 5:return e.child.stateNode;default:return e.child.stateNode}}function Ka(e,t){if(e=e.memoizedState,e!==null&&e.dehydrated!==null){var n=e.retryLane;e.retryLane=n!==0&&n<t?n:t}}function qu(e,t){Ka(e,t),(e=e.alternate)&&Ka(e,t)}function Mm(){return null}var Yf=typeof reportError=="function"?reportError:function(e){console.error(e)};function Zu(e){this._internalRoot=e}vi.prototype.render=Zu.prototype.render=function(e){var t=this._internalRoot;if(t===null)throw Error(x(409));gi(e,t,null,null)};vi.prototype.unmount=Zu.prototype.unmount=function(){var e=this._internalRoot;if(e!==null){this._internalRoot=null;var t=e.containerInfo;wn(function(){gi(null,e,null,null)}),t[Pt]=null}};function vi(e){this._internalRoot=e}vi.prototype.unstable_scheduleHydration=function(e){if(e){var t=Sc();e={blockedOn:null,target:e,priority:t};for(var n=0;n<Ut.length&&t!==0&&t<Ut[n].priority;n++);Ut.splice(n,0,e),n===0&&Cc(e)}};function Ju(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11)}function yi(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11&&(e.nodeType!==8||e.nodeValue!==" react-mount-point-unstable "))}function Xa(){}function Lm(e,t,n,r,l){if(l){if(typeof r=="function"){var i=r;r=function(){var c=li(o);i.call(c)}}var o=Qf(t,r,e,0,null,!1,!1,"",Xa);return e._reactRootContainer=o,e[Pt]=o.current,Rr(e.nodeType===8?e.parentNode:e),wn(),o}for(;l=e.lastChild;)e.removeChild(l);if(typeof r=="function"){var u=r;r=function(){var c=li(s);u.call(c)}}var s=Gu(e,0,!1,null,null,!1,!1,"",Xa);return e._reactRootContainer=s,e[Pt]=s.current,Rr(e.nodeType===8?e.parentNode:e),wn(function(){gi(t,s,n,r)}),s}function wi(e,t,n,r,l){var i=n._reactRootContainer;if(i){var o=i;if(typeof l=="function"){var u=l;l=function(){var s=li(o);u.call(s)}}gi(t,o,e,l)}else o=Lm(n,t,e,l,r);return li(o)}xc=function(e){switch(e.tag){case 3:var t=e.stateNode;if(t.current.memoizedState.isDehydrated){var n=mr(t.pendingLanes);n!==0&&(vu(t,n|1),Ve(t,fe()),!(j&6)&&(Zn=fe()+500,tn()))}break;case 13:wn(function(){var r=zt(e,1);if(r!==null){var l=Fe();at(r,e,1,l)}}),qu(e,1)}};yu=function(e){if(e.tag===13){var t=zt(e,134217728);if(t!==null){var n=Fe();at(t,e,134217728,n)}qu(e,134217728)}};kc=function(e){if(e.tag===13){var t=Gt(e),n=zt(e,t);if(n!==null){var r=Fe();at(n,e,t,r)}qu(e,t)}};Sc=function(){return B};Ec=function(e,t){var n=B;try{return B=e,t()}finally{B=n}};Mo=function(e,t,n){switch(t){case"input":if(Eo(e,n),t=n.name,n.type==="radio"&&t!=null){for(n=e;n.parentNode;)n=n.parentNode;for(n=n.querySelectorAll("input[name="+JSON.stringify(""+t)+'][type="radio"]'),t=0;t<n.length;t++){var r=n[t];if(r!==e&&r.form===e.form){var l=ai(r);if(!l)throw Error(x(90));ec(r),Eo(r,l)}}}break;case"textarea":nc(e,n);break;case"select":t=n.value,t!=null&&Un(e,!!n.multiple,t,!1)}};ac=Qu;cc=wn;var Fm={usingClientEntryPoint:!1,Events:[Wr,Fn,ai,uc,sc,Qu]},cr={findFiberByHostInstance:cn,bundleType:0,version:"18.3.1",rendererPackageName:"react-dom"},Rm={bundleType:cr.bundleType,version:cr.version,rendererPackageName:cr.rendererPackageName,rendererConfig:cr.rendererConfig,overrideHookState:null,overrideHookStateDeletePath:null,overrideHookStateRenamePath:null,overrideProps:null,overridePropsDeletePath:null,overridePropsRenamePath:null,setErrorHandler:null,setSuspenseHandler:null,scheduleUpdate:null,currentDispatcherRef:Lt.ReactCurrentDispatcher,findHostInstanceByFiber:function(e){return e=pc(e),e===null?null:e.stateNode},findFiberByHostInstance:cr.findFiberByHostInstance||Mm,findHostInstancesForRefresh:null,scheduleRefresh:null,scheduleRoot:null,setRefreshHandler:null,getCurrentFiber:null,reconcilerVersion:"18.3.1-next-f1338f8080-20240426"};if(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__<"u"&&(fr=__REACT_DEVTOOLS_GLOBAL_HOOK__,!fr.isDisabled&&fr.supportsFiber))try{ii=fr.inject(Rm),vt=fr}catch{}var fr;Ke.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=Fm;Ke.createPortal=function(e,t){var n=2<arguments.length&&arguments[2]!==void 0?arguments[2]:null;if(!Ju(t))throw Error(x(200));return zm(e,t,null,n)};Ke.createRoot=function(e,t){if(!Ju(e))throw Error(x(299));var n=!1,r="",l=Yf;return t!=null&&(t.unstable_strictMode===!0&&(n=!0),t.identifierPrefix!==void 0&&(r=t.identifierPrefix),t.onRecoverableError!==void 0&&(l=t.onRecoverableError)),t=Gu(e,1,!1,null,null,n,!1,r,l),e[Pt]=t.current,Rr(e.nodeType===8?e.parentNode:e),new Zu(t)};Ke.findDOMNode=function(e){if(e==null)return null;if(e.nodeType===1)return e;var t=e._reactInternals;if(t===void 0)throw typeof e.render=="function"?Error(x(188)):(e=Object.keys(e).join(","),Error(x(268,e)));return e=pc(t),e=e===null?null:e.stateNode,e};Ke.flushSync=function(e){return wn(e)};Ke.hydrate=function(e,t,n){if(!yi(t))throw Error(x(200));return wi(null,e,t,!0,n)};Ke.hydrateRoot=function(e,t,n){if(!Ju(e))throw Error(x(405));var r=n!=null&&n.hydratedSources||null,l=!1,i="",o=Yf;if(n!=null&&(n.unstable_strictMode===!0&&(l=!0),n.identifierPrefix!==void 0&&(i=n.identifierPrefix),n.onRecoverableError!==void 0&&(o=n.onRecoverableError)),t=Qf(t,null,e,1,n??null,l,!1,i,o),e[Pt]=t.current,Rr(e),r)for(e=0;e<r.length;e++)n=r[e],l=n._getVersion,l=l(n._source),t.mutableSourceEagerHydrationData==null?t.mutableSourceEagerHydrationData=[n,l]:t.mutableSourceEagerHydrationData.push(n,l);return new vi(t)};Ke.render=function(e,t,n){if(!yi(t))throw Error(x(200));return wi(null,e,t,!1,n)};Ke.unmountComponentAtNode=function(e){if(!yi(e))throw Error(x(40));return e._reactRootContainer?(wn(function(){wi(null,null,e,!1,function(){e._reactRootContainer=null,e[Pt]=null})}),!0):!1};Ke.unstable_batchedUpdates=Qu;Ke.unstable_renderSubtreeIntoContainer=function(e,t,n,r){if(!yi(n))throw Error(x(200));if(e==null||e._reactInternals===void 0)throw Error(x(38));return wi(e,t,n,!1,r)};Ke.version="18.3.1-next-f1338f8080-20240426"});var qf=kt((Zm,Gf)=>{"use strict";function Xf(){if(!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__>"u"||typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE!="function"))try{__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(Xf)}catch(e){console.error(e)}}Xf(),Gf.exports=Kf()});var Jf=kt(bu=>{"use strict";var Zf=qf();bu.createRoot=Zf.createRoot,bu.hydrateRoot=Zf.hydrateRoot;var Jm});var ed=kt(xi=>{"use strict";var Dm=el(),Om=Symbol.for("react.element"),Am=Symbol.for("react.fragment"),Im=Object.prototype.hasOwnProperty,jm=Dm.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentOwner,Um={key:!0,ref:!0,__self:!0,__source:!0};function bf(e,t,n){var r,l={},i=null,o=null;n!==void 0&&(i=""+n),t.key!==void 0&&(i=""+t.key),t.ref!==void 0&&(o=t.ref);for(r in t)Im.call(t,r)&&!Um.hasOwnProperty(r)&&(l[r]=t[r]);if(e&&e.defaultProps)for(r in t=e.defaultProps,t)l[r]===void 0&&(l[r]=t[r]);return{$$typeof:Om,type:e,key:i,ref:o,props:l,_owner:jm.current}}xi.Fragment=Am;xi.jsx=bf;xi.jsxs=bf});var es=kt((t0,td)=>{"use strict";td.exports=ed()});var Si=qr(el()),ld=qr(Jf()),ns=qr(es());function ts(e){let t={amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0",times:"\xD7",ndash:"\u2013",mdash:"\u2014",hellip:"\u2026",copy:"\xA9",reg:"\xAE",bull:"\u2022",middot:"\xB7",rarr:"\u2192",larr:"\u2190",uarr:"\u2191",darr:"\u2193",hearts:"\u2665",star:"\u2606",check:"\u2713"};return String(e).replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]+);/gi,(n,r)=>{var l;if(r[0]==="#"){let i=((l=r[1])==null?void 0:l.toLowerCase())==="x"?parseInt(r.slice(2),16):parseInt(r.slice(1),10);return i>0&&i<=1114111?String.fromCodePoint(i):"\uFFFD"}return t[r]??n})}function rd(e,t){let n=String(t??""),r=e.ownerDocument||document,l="http://www.w3.org/1999/xhtml",i="http://www.w3.org/2000/svg",o="http://www.w3.org/1998/Math/MathML",u=[e],s=new Set(["area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"]),c=0,v=g=>{g&&u[u.length-1].appendChild(r.createTextNode(ts(g)))};for(;c<n.length;){let g=n.indexOf("<",c);if(g<0){v(n.slice(c));break}if(v(n.slice(c,g)),n.startsWith("<!--",g)){let S=n.indexOf("-->",g+4);c=S<0?n.length:S+3;continue}let m=g+1,E="";for(;m<n.length;m++){let S=n[m];if(E)S===E&&(E="");else if(S==='"'||S==="'")E=S;else if(S===">")break}if(m>=n.length){v(n.slice(g));break}let C=n.slice(g+1,m);if(c=m+1,/^\s*[!?]/.test(C))continue;let N=C.match(/^\s*\/\s*([\w:-]+)/);if(N){let S=N[1].toLowerCase();for(let w=u.length-1;w>0;w--)if(u[w].localName.toLowerCase()===S){u.length=w;break}continue}let H=C.match(/^\s*([A-Za-z][\w:-]*)/);if(!H){v(n.slice(g,m+1));continue}let f=H[1],a=f.toLowerCase(),p=u[u.length-1],y=p.namespaceURI||l;p.localName==="foreignObject"&&(y=l),a==="svg"?y=i:a==="math"&&(y=o);let _=y===l?r.createElement(a):r.createElementNS(y,f),z=C.slice(H[0].length).replace(/\/\s*$/,""),d=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,h;for(;h=d.exec(z);){let S=h[1],w=ts(h[2]??h[3]??h[4]??"");S.startsWith("xlink:")?_.setAttributeNS("http://www.w3.org/1999/xlink",S,w):_.setAttribute(S,w)}if(p.appendChild(_),a==="style"||a==="script"||a==="textarea"){let S=n.toLowerCase().indexOf("</"+a,c);if(S>=0){_.textContent=a==="textarea"?ts(n.slice(c,S)):n.slice(c,S);let w=n.indexOf(">",S);c=w<0?n.length:w+1;continue}}!s.has(a)&&!/\/\s*$/.test(C)&&u.push(_)}return e}function ki(e,t){return e.replaceChildren(),rd(e,t),t}var Vm=`/* style.css */
@font-face{
font-family:Fredoka;src:url('assets/fonts/Fredoka.ttf') format('truetype');font-weight:300 700;font-display:swap}

:root{
font-family:Fredoka,"Arial Rounded MT Bold",Arial,"PingFang SC",sans-serif;color:#071337;background:#FDF6E6;font-synthesis:none}

*{
box-sizing:border-box}
html,body{
margin:0;width:100%;height:100%;overscroll-behavior:none}

button{
font:500 18px/1.2 Fredoka,"Arial Rounded MT Bold",Arial,sans-serif;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation}

button:focus-visible{
outline:3px solid #3988FF;outline-offset:5px}
button:active{
transform:translateY(2px)}
[hidden]{
display:none!important}

#game{
position:relative;isolation:isolate;width:100%;height:100%;min-height:300px;overflow:hidden;background:#FDF6E6;--target:#38D66B;--ink:#071337;--cream:#FDF6E6;--match:#4DB923}

.camera{
position:absolute;inset:0;width:100%;height:100%;object-fit:cover}

.shade{
position:absolute;inset:0;background:linear-gradient(#0000000d,transparent 24%,transparent 80%,#0000000a);pointer-events:none}

.layout{
position:absolute;inset:0;margin:auto;width:min(100%,390px);padding:calc(30px + env(safe-area-inset-top)) 30px calc(50px + env(safe-area-inset-bottom));display:flex;flex-direction:column;align-items:stretch;pointer-events:none}

.view{
position:absolute;inset:0;background:#FDF6E6;color:var(--ink)}
.view .layout{
pointer-events:auto}

.target{
align-self:flex-start;display:flex;align-items:center;gap:14px;padding:10px 13px 10px 20px;max-width:calc(100% - 94px);height:50px;border:0;border-radius:20px;background:#fff9e9f5;color:var(--ink)}

.target-name{
font-size:24px;font-weight:600;line-height:1.1;letter-spacing:-.4px;text-transform:none;white-space:nowrap}

.swatch{
display:block;width:30px;height:30px;flex-shrink:0;border-radius:50%;background:var(--target);box-shadow:inset 0 0 0 1.4px #07133760}

.hud-controls{
position:absolute;right:30px;top:calc(30px + env(safe-area-inset-top));display:flex;flex-direction:column;align-items:flex-end;gap:10px}

.timer{
display:flex;align-items:baseline;gap:1px;background:#171719bd;color:#fff;border:0;border-radius:16px;padding:7px 13px;font-variant-numeric:tabular-nums;line-height:1;min-height:44px;align-items:center;backdrop-filter:blur(6px)}

.timer strong{
font-size:28px;font-weight:500;letter-spacing:-.5px}
.timer span{
font-size:18px;font-weight:500}

.icon-button{
pointer-events:auto;border:0;border-radius:50%;width:44px;height:44px;display:grid;place-items:center;background:#171719bd;color:#fff;padding:11px;backdrop-filter:blur(6px)}

.icon-button svg{
width:22px;height:22px;stroke:currentColor;stroke-width:2.5;fill:none;stroke-linecap:round;stroke-linejoin:round}

.reticle{
position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:156px;height:156px;pointer-events:none;color:#fff}

.reticle svg{
width:100%;height:100%;overflow:visible}
.track-ring,.crosshair{
display:none}

.sample-ring{
fill:none;stroke:#fff;stroke-width:1.2;filter:drop-shadow(0 1px 2px #0003)}

.progress-ring{
stroke:var(--match);stroke-width:8;fill:none;stroke-linecap:round;transform:rotate(-90deg) scale(.25);transform-origin:78px 78px;stroke-dasharray:452.39;stroke-dashoffset:452.39}

.hint{
position:absolute;top:calc(50% + 38px);left:30px;right:30px;text-align:center;font-size:18px;line-height:1.3;color:#fff;text-shadow:0 1px 5px #0007}

.bottom,.result-stats{
position:absolute;left:30px;right:30px;bottom:calc(50px + env(safe-area-inset-bottom));display:flex;align-items:center;gap:8px}

.stat,.result-stats>span{
display:flex;align-items:baseline;gap:5px;padding:8px 12px;border-radius:14px;background:#171719b8;border:0;font-size:12px;font-weight:500;color:#fff;backdrop-filter:blur(6px)}

.stat b,.result-stats b{
font-size:18px;font-weight:500;color:#fff;font-variant-numeric:tabular-nums}

.primary{
border:0;background:#FEC71A;color:#071337;border-radius:22px;min-height:56px;width:100%;font-weight:600;display:flex;justify-content:center;align-items:center;gap:12px;box-shadow:0 6px 0 #D78C02;transition:transform .12s}

.primary svg{
width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2}
.primary:active{
transform:translateY(3px);box-shadow:0 3px 0 #D78C02}
.primary:disabled{
cursor:wait;opacity:.6}

.secondary{
border:0;background:none;color:inherit;min-height:44px;margin:0;font-size:14px;font-weight:500}

.permission-center{
flex:1;display:flex;flex-direction:column;justify-content:center;text-align:center;align-items:center;padding-bottom:16px}

.permission-title{
font-size:24px;line-height:1.15;font-weight:600;letter-spacing:-.4px;margin:0 0 16px}

.permission-copy{
font-size:18px;line-height:1.45;max-width:280px;margin:0;color:#071337a6}

.camera-symbol{
width:76px;height:76px;margin-bottom:26px;background:#FEC71A;border-radius:24px;display:grid;place-items:center;box-shadow:0 5px 0 #D78C02}

.camera-symbol svg{
width:32px;height:32px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linejoin:round;stroke-linecap:round}

.permission .retry-camera{
margin-bottom:6px}

/* Success is a live-camera celebration, visually separate from the play HUD. */
.result{
background:#FDF6E6;animation:result-reveal .16s ease-out}

.result:not(.failure){
background:transparent;animation:none}

.result:not(.failure)::before{
content:"";position:absolute;inset:0;background:#07133738;opacity:var(--success-veil-opacity,1)}

.result-top{
display:flex;align-items:center;justify-content:space-between;color:var(--ink)}

.result-color{
display:flex;align-items:center;gap:8px;font-size:18px;font-weight:600;line-height:1.1}

.result-color::after{
content:"";width:18px;height:18px;border-radius:50%;background:var(--target);box-shadow:inset 0 0 0 1.4px #07133760}

.result-top .replay{
position:absolute;right:30px;top:calc(30px + env(safe-area-inset-top));background:#0713370c;color:var(--ink)}

.result-center{
position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:30px;pointer-events:none}

.result:not(.failure) .result-center{
opacity:var(--success-opacity,1);transform:translateY(var(--success-y,-10px)) scale(var(--success-scale,1))}

.color-art{
position:relative;flex:none;order:1;width:112px;height:112px;margin:0 0 34px;background:var(--cream);border-radius:50%;box-shadow:0 7px 0 #07133715,0 12px 32px #07133720;animation:medal-enter .62s cubic-bezier(.2,.7,.25,1) both}

.success-badge{
position:absolute;inset:8px;display:grid;place-items:center;border-radius:50%;background:var(--match)}

.success-countdown{
position:absolute;inset:-8px;width:128px;height:128px;overflow:visible;transform:rotate(-90deg);filter:drop-shadow(0 1px 2px #07133755)}

.success-countdown circle{
fill:none;stroke-width:6}
.countdown-track{
stroke:#FDF6E680}
.countdown-progress{
stroke:#FEC71A;stroke-linecap:round;stroke-dasharray:1 1}

.success-badge svg{
width:60px;height:60px;fill:none;stroke:white;stroke-width:4.2;stroke-linecap:round;stroke-linejoin:round}

.success-badge path{
stroke-dasharray:70;animation:check-draw .36s ease-out .16s both}

.success-rays{
position:absolute;inset:0;pointer-events:none}

.success-rays i{
position:absolute;inset:0;transform:rotate(var(--ray-angle))}

.success-rays i::after{
content:"";position:absolute;left:calc(50% - 3px);top:calc(50% - 7px);width:6px;height:14px;border-radius:4px;background:#FEC71A;opacity:0;animation:ray-out .7s ease-out .08s both}

.result-title{
order:0;font-size:24px;font-weight:600;line-height:1.2;letter-spacing:-.3px;margin:0 0 36px;color:var(--cream);text-shadow:0 2px 8px #07133790;animation:reward-title-in .42s ease-out .18s both}

.earned{
order:2;display:flex;align-items:baseline;justify-content:center;gap:5px;margin:0;min-width:132px;padding:14px 22px;border-radius:22px;background:#FEC71A;color:var(--ink);box-shadow:0 5px 0 #D78C02;font-size:28px;font-weight:600;line-height:1;font-variant-numeric:tabular-nums;animation:reward-points-in .54s cubic-bezier(.2,.7,.25,1) .12s both}

.earned small{
font-size:18px;font-weight:500}

.result-stats{
margin:0;padding:0;border:0}
.seal{
display:none}

.result .next{
position:absolute;left:30px;right:30px;bottom:calc(56px + env(safe-area-inset-bottom));width:auto}

.failure .color-art{
display:none}

.failure .result-center{
padding:30px 30px 100px}

.failure .seal{
display:grid;place-items:center;width:64px;height:64px;margin:0 0 20px;border-radius:50%;background:#FEC71A;box-shadow:0 4px 0 #D78C02}

.seal svg{
width:30px;height:30px;fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}

.failure .result-title{
order:initial;margin:0 0 12px;color:var(--ink);text-shadow:none;animation:none}

.failure .earned{
order:initial;min-width:0;padding:0;background:transparent;margin:0;box-shadow:none;animation:none}

.failure .earned small{
font-size:14px}

.failure .result-stats{
bottom:calc(136px + env(safe-area-inset-bottom));justify-content:center}
.failure .result-stats>span{
background:#0713370b;color:#071337a6}
.failure .result-stats b{
color:var(--ink)}

.urgent{
color:#FFB7B7}
@keyframes result-reveal{
from{
opacity:0}
to{
opacity:1}
}

@keyframes medal-enter{
0%{
transform:scale(.35) rotate(-14deg);opacity:0}
58%{
transform:scale(1.15) rotate(3deg);opacity:1}
82%{
transform:scale(.97) rotate(-1deg);opacity:1}
100%{
transform:scale(1) rotate(0);opacity:1}
}

@keyframes check-draw{
from{
stroke-dashoffset:70}
to{
stroke-dashoffset:0}
}

@keyframes ray-out{
0%{
transform:translateY(-34px) scale(.3);opacity:0}
20%{
opacity:1}
65%{
opacity:1}
100%{
transform:translateY(-86px) scale(.4);opacity:0}
}

@keyframes reward-title-in{
from{
opacity:0;transform:translateY(8px)}
to{
opacity:1;transform:translateY(0)}
}

@keyframes reward-points-in{
0%{
transform:translateY(14px) scale(.75);opacity:0}
65%{
transform:translateY(-3px) scale(1.1);opacity:1}
100%{
transform:translateY(0) scale(1);opacity:1}
}

@media(max-width:350px){
.target{
gap:10px;padding-left:14px;padding-right:10px;max-width:calc(100% - 82px)}
.target-name{
font-size:24px}
.target .swatch{
width:24px;height:24px}
.timer{
padding-left:10px;padding-right:10px}
.reticle{
width:144px;height:144px}
}

@media(max-height:510px){
.layout{
padding-top:20px;padding-bottom:30px}
.target{
height:44px}
.hud-controls{
top:20px}
.bottom,.result-stats{
bottom:30px}
.result .next{
bottom:36px}
.failure .result-stats{
bottom:116px}
.failure .result-center{
padding-bottom:95px}
.failure .seal{
width:50px;height:50px;margin-bottom:14px}
.failure .result-top .replay{
top:20px}
.result:not(.failure) .result-title{
margin-bottom:26px}
.color-art{
margin-bottom:26px}
}

.result.resuming .color-art,.result.resuming .success-badge,.result.resuming .success-badge path,.result.resuming .success-rays i::after,.result.resuming .result-title,.result.resuming .earned{
animation:none}

@media(prefers-reduced-motion:reduce){
*,*::before,*::after{
animation:none!important;transition:none!important}
}


/* entry.css */
/* The approved Satisgame opening: one 1.5 second, camera-free demonstration. */
.intro{
background:linear-gradient(160deg,#fffaf0,#FDF6E6 55%,#fff3d7)}

.intro::before{
content:"";position:absolute;left:-20%;right:-20%;top:59%;bottom:-2px;border-radius:50% 50% 0 0 / 8% 8% 0 0;background:linear-gradient(135deg,#f8d18c,#f9d998);pointer-events:none}

.intro-head{
position:absolute;left:30px;right:30px;top:14.5%;text-align:center}

.intro-colors{
display:flex;justify-content:center;gap:10px;margin-bottom:18px}
.intro-colors i{
width:28px;height:28px;flex:none;border-radius:50%;animation:dot-pop .3s both;animation-delay:calc(var(--i)*.04s)}

.wordmark{
font-size:24px;font-weight:600;line-height:1.15;letter-spacing:0;margin:0}

.entry-demo{
position:absolute;left:30px;right:30px;top:42%;height:34%;max-height:220px;isolation:isolate}

.intro-objects{
position:absolute;inset:0;width:100%;height:100%;object-fit:contain;display:block}

.demo-target{
position:absolute;left:calc(50% - 19px);top:-35px;width:38px;height:38px;background:#fff;border:1.5px solid #73747a;border-radius:50%;z-index:1;animation:demo-target .2s .05s both}

.demo-reticle{
position:absolute;left:calc(50% - 18px);top:calc(53% - 18px);width:36px;height:36px;border:1.4px solid white;border-radius:50%;z-index:2;filter:drop-shadow(0 1px 2px #07133740);animation:demo-find 1.4s .1s both;pointer-events:none}

.demo-match{
position:absolute;left:calc(50% + 9px);top:calc(53% - 32px);width:28px;height:28px;display:grid;place-items:center;border-radius:50%;border:2px solid white;background:#4DB923;z-index:3;animation:demo-match .2s 1.3s both;pointer-events:none}

.demo-match svg{
display:block;width:19px;height:19px;fill:none;stroke:white;stroke-width:4;stroke-linecap:round;stroke-linejoin:round}

.intro .start-camera{
position:absolute;left:30px;right:30px;bottom:calc(56px + env(safe-area-inset-bottom));width:auto}

.permission .back{
position:absolute;left:30px;top:calc(30px + env(safe-area-inset-top));padding:0;text-align:left}

@keyframes dot-pop{
from{
opacity:0;transform:translateY(6px) scale(.8)}
to{
opacity:1;transform:none}
}

@keyframes demo-target{
from{
opacity:0;transform:scale(.65)}
to{
opacity:1;transform:none}
}

@keyframes demo-find{
0%,12%{
opacity:0;transform:translateX(85px)}
22%{
opacity:1;transform:translateX(85px)}
48%{
transform:translateX(-85px)}
75%,100%{
opacity:1;transform:translateX(0)}
}

@keyframes demo-match{
from{
opacity:0;transform:scale(.4)}
to{
opacity:1;transform:none}
}

@media(max-height:510px){
.intro-head{
top:12%}
.entry-demo{
top:39%;height:34%}
.demo-target{
top:-30px;width:32px;height:32px;left:calc(50% - 16px)}
.intro .start-camera{
bottom:calc(36px + env(safe-area-inset-bottom))}
.permission .back{
top:20px}
}

@media(prefers-reduced-motion:reduce){
.intro-colors i,.demo-target,.demo-reticle,.demo-match{
animation:none}
.demo-reticle{
transform:none}
}


/* Feed reserves the rail (x >= 330) and CTA (y >= 490). */
#game.host-feed .intro{
display:block!important}

#game.host-feed .hud,#game.host-feed .permission,#game.host-feed .result{
visibility:hidden}

#game.host-feed .start-camera{
display:none!important}

#game.host-feed .intro-head{
top:16%;left:30px;right:30px}

#game.host-feed .entry-demo{
left:60px;right:60px;top:38%;height:31%;max-height:190px}

#game.host-feed .intro::before{
top:58%}

#game.host-feed .demo-reticle{
animation:standby-find 4s ease-in-out infinite}

#game.host-feed .demo-match{
animation:standby-match 4s ease-in-out infinite}

@keyframes standby-find{
0%,10%{
opacity:0;transform:translateX(68px)}
20%{
opacity:1;transform:translateX(68px)}
45%{
transform:translateX(-68px)}
70%,92%{
opacity:1;transform:none}
100%{
opacity:0;transform:none}
}

@keyframes standby-match{
0%,65%,100%{
opacity:0;transform:scale(.5)}
74%,92%{
opacity:1;transform:scale(1)}
}

@media(prefers-reduced-motion:reduce){
#game.host-feed .demo-reticle,#game.host-feed .demo-match{
animation:none}
}


@font-face{
font-family:FloraJP;src:url("assets/flora-jp.woff");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}
body,button,input,textarea,select{
font-family:FloraJP,system-ui,sans-serif}
h1,h2,h3{
font-family:FloraJP,system-ui,sans-serif}
html[lang=ja]{
line-break:strict}
`,Bm='<main id="game"></main>',nd={\u8272\u3055\u304C\u3057:"GAME_TITLE"};function $m(e,t){let n=r=>t[nd[r]]??r;for(let r of e.querySelectorAll("*")){for(let l of["aria-label","alt","title","placeholder"])r.hasAttribute(l)&&r.setAttribute(l,n(r.getAttribute(l)));for(let l of r.childNodes)l.nodeType===Node.TEXT_NODE&&nd[l.data.trim()]&&(l.data=n(l.data.trim()))}}async function Hm(e,t){let n=Object.fromEntries((t.texts||[]).map(l=>[l.id,l.value]));for(let[l,i]of Object.entries({lang:"ja"}))document.documentElement.setAttribute(l,i);for(let[l,i]of Object.entries({}))document.body.setAttribute(l,i);document.title=n.GAME_TITLE||"\u8272\u3055\u304C\u3057",e.setAttribute("aria-label",document.title);let r=document.createElement("style");r.textContent=Vm,e.appendChild(r),rd(e,Bm),$m(e,n),await async function(){var i=[{id:"green",name:"\u7DD1",hex:"#38D66B",ranges:[[79,169]],saturation:22},{id:"blue",name:"\u9752",hex:"#3988FF",ranges:[[191,264]],saturation:25},{id:"red",name:"\u8D64",hex:"#FF4D57",ranges:[[0,24],[336,360]],saturation:25},{id:"yellow",name:"\u9EC4\u8272",hex:"#F5D43E",ranges:[[34,78]],saturation:25},{id:"purple",name:"\u7D2B",hex:"#B779EC",ranges:[[265,330]],saturation:22}];function o(d,h,S){d/=255,h/=255,S/=255;let w=Math.max(d,h,S),P=Math.min(d,h,S),R=w-P,M=0;return R&&(w===d?M=((h-S)/R+6)%6:w===h?M=(S-d)/R+2:M=(d-h)/R+4,M*=60),[M,w?R/w*100:0,w*100]}function u(d,h){let[S,w,P]=o(...d);if(h.black){let R=.2126*d[0]+.7152*d[1]+.0722*d[2],M=Math.max(...d),W=M-Math.min(...d);return R<=52&&M<=62&&W<=Math.max(5,.25*M)}return h.neutral?w<=h.saturationMax&&P>=h.valueMin&&P<=h.valueMax:P>=(h.valueMin??16)&&w>=h.saturation&&w<=(h.saturationMax??100)&&h.ranges.some(([R,M])=>S>=R&&S<=M)}function s(d,h,S=0){let w=0,P=0,R=0;for(let M=0;M<d.length;M+=4){if(S){let J=M/4,ve=J%S+.5-S/2,V=Math.floor(J/S)+.5-S/2;if(ve*ve+V*V>S*S/4)continue}let W=[d[M],d[M+1],d[M+2]];P++,Math.max(...W)>=41&&R++,u(W,h)&&w++}return{coverage:P?w/P:0,lit:P?R/P:0}}var c=class{constructor(d=380){this.duration=d,this.coverage=.48,this.strict=!1,this.reset()}reset(){this.held=0,this.gap=0}update(d,h){return this.strict&&h>180?(this.reset(),0):(h=Math.min(h,80),d>=this.coverage?(this.held+=h,this.gap=0):this.strict?this.reset():(this.gap+=h,this.gap>160&&(this.held=Math.max(0,this.held-h*2))),Math.min(1,this.held/this.duration))}};function v(d,h,S,w,P){let R=Math.max(S/d,w/h),M=P/R;return{x:(d-M)/2,y:(h-M)/2,size:M}}function g(d,h,S,w){let P=Math.max(S/d,w/h);return{x:(d-S/P)/2,y:(h-w/P)/2,width:S/P,height:w/P}}var m=[{id:"black",name:"\u9ED2",hex:"#242424",labelHex:"#D8DDD5",ink:"#fff",black:!0,matchCoverage:.72,matchDuration:750},{id:"white",name:"\u767D",hex:"#F4F3EA",labelHex:"#F4F3EA",ink:"#203027",neutral:!0,saturationMax:32,valueMin:55,valueMax:100}];function E(d,h,S,{sampleSize:w=6,top:P=0,bottom:R=0,random:M=Math.random}={}){let W=()=>({target:m[M()<.5?0:1],source:"default",coverage:0});if(!d||h<1||S<1||d.length<h*S*4)return W();let J=Math.max(0,Math.ceil(P)),ve=Math.min(S,Math.floor(S-R));if(ve<=J)return W();let V=Math.max(2,w/2),L=Math.max(1,Math.floor(V)),A=m.map(ue=>{let b=new Uint8Array(h*S),Q=0,ce=0;for(let Y=J;Y<ve;Y++)for(let ne=0;ne<h;ne++){let K=Y*h+ne,X=K*4;b[K]=u([d[X],d[X+1],d[X+2]],ue)?1:0,Q+=b[K]}for(let Y=J+V;Y<ve-V;Y+=L)for(let ne=V;ne<h-V;ne+=L){let K=0,X=0;for(let ye=Math.floor(Y-V);ye<=Math.ceil(Y+V);ye++)for(let me=Math.floor(ne-V);me<=Math.ceil(ne+V);me++)me<0||me>=h||ye<J||ye>=ve||(me+.5-ne)**2+(ye+.5-Y)**2>V**2||(X++,K+=b[ye*h+me]);X&&(ce=Math.max(ce,K/X))}return{target:ue,hits:Q,best:ce,coverage:Q/(h*(ve-J))}}).filter(ue=>ue.best>=(ue.target.matchCoverage??.48)).sort((ue,b)=>b.hits-ue.hits);if(!A.length)return W();let pe=A.length>1&&A[0].hits===A[1].hits?A[M()<.5?0:1]:A[0];return{target:pe.target,source:"visible-region",coverage:pe.coverage}}function C(d){let h=new Uint32Array(256),S=0,w=0;for(let M=0;M<d.length;M+=4){let W=Math.round(.2126*d[M]+.7152*d[M+1]+.0722*d[M+2]);h[W]++,S+=W,w++}let P=0,R=0;for(;R<255&&(P+=h[R],!(P>=w*.9));R++);return{mean:w?S/w:0,p90:R}}var N=class{constructor({minimum:d=1e3,stableFor:h=300,maximum:S=2500,minimumFrames:w=10}={}){Object.assign(this,{minimum:d,stableFor:h,maximum:S,minimumFrames:w}),this.reset()}reset(){this.firstAt=null,this.lastAt=null,this.frames=0,this.samples=[],this.reason=null}update(d,h){for(this.lastAt!==null&&d-this.lastAt>250&&this.reset(),this.firstAt===null&&(this.firstAt=d),this.lastAt=d,this.frames++,this.samples.push({at:d,...C(h)});this.samples.length>1&&this.samples[1].at<=d-this.stableFor;)this.samples.shift();let S=d-this.firstAt;if(S<this.minimum||this.frames<this.minimumFrames)return!1;let w=this.samples.map(M=>M.mean),P=this.samples.map(M=>M.p90),R=this.samples.length>=3&&d-this.samples[0].at>=this.stableFor&&Math.max(...w)-Math.min(...w)<=10&&Math.max(...P)-Math.min(...P)<=14;return R||S>=this.maximum?(this.reason=R?"stable":"bounded",!0):!1}};function H(){let d=null,h=null,S=!1,w=0,P=new Set;function R(L){clearTimeout(L.cleanup),P.delete(L);for(let $ of L.voices)try{$.stop()}catch{}for(let $ of L.nodes)$.disconnect()}function M(L,$=0){if(!$||d.state!=="running"){R(L);return}if(L.retired)return;L.retired=!0;let A=d.currentTime;L.output.gain.cancelScheduledValues(A),L.output.gain.setValueAtTime(L.output.gain.value,A),L.output.gain.linearRampToValueAtTime(0,A+$),clearTimeout(L.cleanup),L.cleanup=setTimeout(()=>R(L),$*1e3+30)}function W(L,$,A,pe,ue,{attack:b=.016,harmonics:Q=!0}={}){let ce=Q?[[1,1],[2,.1],[3,.015]]:[[1,1]];for(let[Y,ne]of ce){let K=d.createOscillator(),X=d.createGain();L.voices.push(K),L.nodes.push(K,X);let ye=Y===1?pe:pe*.68,me=ue*ne;K.type="sine",K.frequency.setValueAtTime($*Y,A),X.gain.setValueAtTime(0,A),X.gain.linearRampToValueAtTime(me,A+b),X.gain.linearRampToValueAtTime(me*.82,A+Math.max(b+.012,ye*.13)),X.gain.exponentialRampToValueAtTime(me*.17,A+Math.min(ye*.64,.25)),X.gain.exponentialRampToValueAtTime(1e-5,A+ye),K.connect(X),X.connect(L.filter),K.start(A),K.stop(A+ye+.025),L.end=Math.max(L.end,A+ye+.025)}}function J(L){for(let ce of P)M(ce,.03);for(;P.size>1;)R(P.values().next().value);let $=d.createBiquadFilter(),A=d.createGain(),pe=d.createDelay(.2),ue=d.createGain();$.type="lowpass",$.frequency.value=2800,$.Q.value=.5,pe.delayTime.value=L==="success"?.115:.08,ue.gain.value=L==="success"?.12:.07,$.connect(A),$.connect(pe),pe.connect(ue),ue.connect(A),A.connect(h);let b={filter:$,output:A,voices:[],nodes:[$,A,pe,ue],end:d.currentTime,cleanup:0,retired:!1};P.add(b);let Q=d.currentTime+.008;if(L==="success"){for(let[ce,Y,ne,K]of[[523.2511,0,.4,.23],[659.2551,.14,.43,.2],[783.9909,.28,.48,.21],[1046.5023,.46,.84,.24]])W(b,ce,Q+Y,ne,K);for(let ce of[261.6256,391.9954])W(b,ce,Q+.23,.82,.036,{attack:.055,harmonics:!1})}else L==="fail"?(W(b,391.9954,Q,.25,.17,{attack:.024}),W(b,261.6256,Q+.13,.44,.19,{attack:.024})):W(b,523.2511,Q,.2,.17,{attack:.014});b.cleanup=setTimeout(()=>R(b),(b.end-d.currentTime+pe.delayTime.value+.07)*1e3)}function ve(L,$){if(S||document.hidden)return Promise.resolve(!1);let A=++w,pe=performance.now();try{if(!d||d.state==="closed"){if(!$)return Promise.resolve(!1);let b=window.AudioContext||window.webkitAudioContext;if(!b)return Promise.resolve(!1);d=new b,h=d.createGain(),h.gain.value=.8;let Q=d.createDynamicsCompressor();Q.threshold.value=-10,Q.knee.value=6,Q.ratio.value=12,Q.attack.value=.003,Q.release.value=.16,h.connect(Q),Q.connect(d.destination)}let ue=()=>S||A!==w||document.hidden||d.state!=="running"||performance.now()-pe>350?!1:(L&&J(L),!0);return d.state==="running"?Promise.resolve(ue()):d.resume().then(ue,()=>!1).catch(()=>!1)}catch{return Promise.resolve(!1)}}function V(){++w;for(let L of P)R(L)}return{unlock(L="click"){return ve(L,!0)},play(L){return ve(L,!1)},stop:V,suspend(){V(),d&&d.state!=="closed"&&d.suspend().catch(()=>{})},destroy(){S||(S=!0,V(),d&&d.state!=="closed"&&d.close().catch(()=>{}))}}}var f={pause:'<path d="M8 5v14M16 5v14"/>',arrow:'<path d="M5 12h14m-6-6 6 6-6 6"/>',replay:'<path d="M5 9a8 8 0 1 1-1 7M5 4v5h5"/>',check:'<path d="m6 20 9 9L34 10"/>',camera:'<path d="M4 8h5l2-3h6l2 3h5v14H4z"/><circle cx="14" cy="15" r="4"/>'},a=(d,h="0 0 24 24")=>`<svg viewBox="${h}" aria-hidden="true">${f[d]}</svg>`,p=3e3;function y(d,{getMedia:h=()=>navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"},width:{ideal:640},height:{ideal:480},frameRate:{ideal:30,max:30}},audio:!1}),config:S={}}={}){var gs;let w="intro",P=!1,R=!1,M=null,W=!1,J=!1,ve=0,V=0,L=0,$=0,A=0,pe=-1,ue=null,b,Q=0,ce=i[0],Y=S.TIME_LIMIT||10,ne=1,K=0,X=0,ye=0,me=0,rs="playing",wt=!1,Ei=null,nn=0,Ci=0,Ft=p,_i=0,Be=!1,Rt=null,Ni=0,rn=!1,ln=new N,ft=H(),xt=document.createElement("canvas"),ls=xt.getContext("2d",{willReadFrequently:!0}),is=()=>{let k=i.filter(U=>U.name!==ce.name);return k[Math.floor(Math.random()*k.length)]},se=new c(S.MATCH_DURATION||380),Ti=document.createElement("canvas");Ti.width=Ti.height=24;let os=Ti.getContext("2d",{willReadFrequently:!0});ki(d,`<video class="camera" playsinline autoplay muted aria-label="\u30AB\u30E1\u30E9\u6620\u50CF"></video><div class="shade"></div><section class="layout hud" hidden><div class="target" aria-label="\u63A2\u3059\u8272"><strong class="target-name">\u7DD1</strong><i class="swatch" aria-hidden="true"></i></div><div class="hud-controls"><div class="timer" aria-label="\u6B8B\u308A\u6642\u9593"><strong>10.0</strong><span>\u79D2</span></div><button class="icon-button pause" aria-label="\u4E00\u6642\u505C\u6B62">${a("pause")}</button></div><div class="reticle" aria-label="\u8272\u306E\u4E00\u81F4\u5EA6"><svg viewBox="0 0 156 156"><circle class="track-ring" cx="78" cy="78" r="72"/><circle class="progress-ring" cx="78" cy="78" r="72"/><circle class="sample-ring" cx="78" cy="78" r="18"/><path class="crosshair" d="M73 78h10M78 73v10"/></svg></div><div class="hint" hidden></div><div class="bottom"><div class="stat">\u30B9\u30B3\u30A2 <b class="score">0</b></div><div class="stat">\u9023\u7D9A\u6210\u529F <b class="streak">0</b></div></div></section><section class="view intro"><div class="layout intro-layout"><div class="intro-head"><div class="intro-colors">${i.map((k,U)=>`<i style="background:${k.hex};--i:${U}"></i>`).join("")}</div><h1 class="wordmark">\u8272\u3055\u304C\u3057</h1></div><div class="entry-demo" role="img" aria-label="\u30AB\u30C3\u30D7\u306E\u767D\u3044\u90E8\u5206\u3092\u63A2\u305D\u3046"><i class="demo-target" aria-hidden="true"></i><img class="intro-objects" src="assets/intro-objects.png" alt="" width="1609" height="977" fetchpriority="high"><i class="demo-reticle" aria-hidden="true"></i><span class="demo-match" aria-hidden="true">${a("check","0 0 40 40")}</span></div><button class="primary start-camera">\u30AB\u30E1\u30E9\u3092\u8D77\u52D5</button></div></section><section class="view permission" hidden><div class="layout"><button class="secondary back" aria-label="\u6700\u521D\u306B\u623B\u308B">\u6700\u521D\u306B\u623B\u308B</button><div class="permission-center"><div class="camera-symbol">${a("camera","0 0 28 28")}</div><h2 class="permission-title"></h2><p class="permission-copy"></p></div><button class="primary retry-camera">\u518D\u8A66\u884C</button></div></section><section class="view result" hidden><div class="layout"><div class="result-top"><span class="result-color"><span class="result-color-name">\u7DD1</span></span><button class="icon-button replay" aria-label="\u3082\u3046\u4E00\u5EA6">${a("replay")}</button></div><div class="result-center"><div class="color-art" aria-hidden="true"><svg class="success-countdown" viewBox="0 0 128 128"><circle class="countdown-track" cx="64" cy="64" r="60"/><circle class="countdown-progress" cx="64" cy="64" r="60" pathLength="1"/></svg><span class="success-rays">${Array.from({length:8},(k,U)=>`<i style="--ray-angle:${U*45}deg"></i>`).join("")}</span><span class="success-badge">${a("check","0 0 40 40")}</span></div><div class="seal">${a("check","0 0 40 40")}</div><h2 class="result-title">\u898B\u3064\u3051\u305F\uFF01</h2><p class="earned">+0 <small>\u70B9</small></p><div class="result-stats"><span>\u30B9\u30B3\u30A2 <b class="result-score">0</b></span><span>\u9023\u7D9A\u6210\u529F <b class="result-streak">0</b></span></div></div><button class="primary next" hidden>\u3082\u3046\u4E00\u5EA6 ${a("arrow")}</button></div></section>`);let F=k=>d.querySelector(k),O=F("video"),id=F(".hud"),od=F(".intro"),ud=F(".permission"),nt=F(".result");O.muted=!0;let Yr=()=>{d.dataset.state=w,d.dataset.target=Be||ne>1?ce.id:"",d.dataset.firstSelected=String(Be),d.dataset.pickDelayMs=Rt==null?"":String(Math.round(Rt-Ni)),d.dataset.score=K,d.dataset.streak=X,d.dataset.round=ne,d.dataset.timed=String(P&&Be&&rn),d.dataset.cameraSettled=String(rn),d.dataset.settleFrames=String(ln.frames),d.dataset.settleReason=ln.reason||"",d.dataset.remaining=P?Y.toFixed(2):"",d.dataset.coverage=me.toFixed(3),d.dispatchEvent(new CustomEvent("colorhuntstate",{detail:{state:w,target:Be||ne>1?ce.id:null,firstSelected:Be,firstPickedAt:Rt,score:K,streak:X,round:ne,timed:P&&Be&&rn,remaining:P?Y:null}}))};function Pi(k){let U=F(".countdown-progress");if(!U)return;let I=Math.max(0,Math.min(1,k/p)),G=Math.max(0,p-k);U.setAttribute("stroke-dashoffset",String(-(1-I)));let ze=matchMedia("(prefers-reduced-motion: reduce)").matches,Oe=Math.min(1,k/220);nt.style.setProperty("--success-opacity",Oe),nt.style.setProperty("--success-veil-opacity",Oe*(nt.classList.contains("resuming")||ze?1:Math.min(1,G/200))),nt.style.setProperty("--success-y",-10-(ze?0:6*(1-Oe))+"px"),nt.style.setProperty("--success-scale",String(ze?1:.96+.04*Oe))}function zi(){++_i,nn&&(cancelAnimationFrame(nn),Ft=Math.max(0,Ft-(performance.now()-Ci)),nn=0,Pi(Ft))}function Kr(){zi(),Ft=p,Ei=null}function us(){if(w!=="success"||J||document.hidden||wt||nn)return;let k=++_i;Ci=performance.now(),Pi(Ft);let U=I=>{if(k!==_i||J||w!=="success")return;nn=0;let G=Math.min(Ft,Math.max(0,Ft-(I-Ci)));if(Pi(G),document.hidden||wt){Ft=G;return}if(G<=0){fs(!1);return}nn=requestAnimationFrame(U)};nn=requestAnimationFrame(U)}function on(k){w=k,id.hidden=!["playing","settling"].includes(k),F(".target").hidden=k==="settling"&&!Be,F(".timer").hidden=k==="settling",ud.hidden=!["waiting","permission","paused"].includes(k),nt.hidden=!["success","timeout"].includes(k),od.hidden=k!=="intro",Yr()}function Xr(k){ce=k,se.duration=k.matchDuration||S.MATCH_DURATION||380,se.coverage=k.matchCoverage??.48,se.strict=!!k.black,se.reset(),d.style.setProperty("--target",k.hex),d.style.setProperty("--target-label",k.labelHex||k.hex),d.style.setProperty("--target-ink",k.ink||"#fff"),F(".target-name").textContent=k.name,F(".target").setAttribute("aria-label",`\u63A2\u3059\u8272 ${k.name}`),F(".result-color-name").textContent=k.name,nt.style.setProperty("--result-target",k.hex),Yr()}function Gr(){Be=!1,Rt=null,Ni=performance.now(),Yr()}function ss(){let k=d.getBoundingClientRect();if(k.width<1||k.height<1||!O.videoWidth||!O.videoHeight)return null;let U=64/k.width;xt.width=64,xt.height=Math.round(k.height*U);let I=g(O.videoWidth,O.videoHeight,k.width,k.height);return ls.drawImage(O,I.x,I.y,I.width,I.height,0,0,xt.width,xt.height),{pixels:ls.getImageData(0,0,xt.width,xt.height).data,w:xt.width,h:xt.height,scale:U,bounds:k}}function sd(k){if(Be||ne!==1)return;let U=E(null,0,0);try{let I=ss();if(I){let G=I.bounds.width<=350?144:156;U=E(I.pixels,I.w,I.h,{sampleSize:G*.23*I.scale,top:110*I.scale,bottom:85*I.scale})}}catch{}Be=!0,Rt=k,d.dataset.starterSource=U.source,Xr(U.target),se.reset()}function Sn(){F(".timer").hidden=w==="settling",F(".timer strong").textContent=Y.toFixed(1),F(".timer").classList.toggle("urgent",Y<=3),F(".score").textContent=K,F(".streak").textContent=X,F(".progress-ring").style.strokeDashoffset=452.39*(1-Math.min(1,se.held/se.duration)),F(".reticle").setAttribute("aria-valuenow",Math.round(100*se.held/se.duration)),Yr()}function De(){rn=!1,ln.reset(),++ve,W=!1,clearTimeout(b),ue!==null&&O.cancelVideoFrameCallback&&O.cancelVideoFrameCallback(ue),ue=null,cancelAnimationFrame(V),V=0;let k=M;M=null,k&&k.getTracks().forEach(U=>U.stop()),O.pause(),O.srcObject=null}function dt(k,U,I="\u518D\u8A66\u884C",G="permission",ze=!1){G!=="waiting"&&ft.stop(),F(".permission-title").textContent=k,F(".permission-copy").textContent=U,F(".retry-camera").textContent=I,F(".retry-camera").disabled=ze,on(G)}function as(){!M||J||!O.requestVideoFrameCallback||(ue=O.requestVideoFrameCallback(()=>{A++,$=performance.now(),as()}))}function Mi(){if(!(J||document.hidden||wt||!P||!M||O.readyState<2||!O.videoWidth)){if(!rn){ln.reset(),d.dataset.settleElapsedMs="",F(".hint").hidden=!0,se.reset(),me=0,L=performance.now(),$=L,pe=O.requestVideoFrameCallback?A:O.currentTime,on("settling"),Sn(),cancelAnimationFrame(V),V=requestAnimationFrame(En);return}if(R){R=!1,nt.classList.add("resuming"),cancelAnimationFrame(Q),F(".points-value").textContent="+"+ye,on("success"),us();return}sd(performance.now()),se.reset(),me=0,L=performance.now(),$=L,pe=O.requestVideoFrameCallback?A:O.currentTime,on("playing"),Sn(),cancelAnimationFrame(V),V=requestAnimationFrame(En)}}async function Li(){if(!P||W||J||document.hidden)return;if(M!=null&&M.getVideoTracks().some(I=>I.readyState==="live")&&O.readyState>=2&&!O.paused){Mi();return}De(),W=!0;let k=ve;P&&dt("\u30AB\u30E1\u30E9\u3092\u8D77\u52D5\u4E2D","\u30D6\u30E9\u30A6\u30B6\u30FC\u3067\u30AB\u30E1\u30E9\u306E\u4F7F\u7528\u3092\u8A31\u53EF\u3057\u3066\u304F\u3060\u3055\u3044\u3002","\u30AB\u30E1\u30E9\u3092\u6E96\u5099\u4E2D","waiting",!0),b=setTimeout(()=>{k===ve&&W&&P&&dt("\u30AB\u30E1\u30E9\u306E\u8A31\u53EF\u304C\u5FC5\u8981\u3067\u3059","\u30D6\u30E9\u30A6\u30B6\u30FC\u3067\u30AB\u30E1\u30E9\u306E\u4F7F\u7528\u3092\u8A31\u53EF\u3057\u3066\u304B\u3089\u3001\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002")},15e3);let U;try{if(!navigator.mediaDevices&&!S.TEST_MEDIA)throw new DOMException("\u30AB\u30E1\u30E9\u304C\u4F7F\u3048\u307E\u305B\u3093","NotSupportedError");let I=await h();if(k!==ve||J||document.hidden){I.getTracks().forEach(G=>G.stop());return}if(clearTimeout(b),M=I,O.srcObject=M,M.getVideoTracks().forEach(G=>{G.addEventListener("ended",()=>{M===I&&(w==="success"&&(R=!0,zi()),De(),se.reset(),Dt={title:"\u30AB\u30E1\u30E9\u304C\u5207\u65AD\u3055\u308C\u307E\u3057\u305F",copy:"\u30AB\u30E1\u30E9\u3092\u3064\u306A\u304E\u76F4\u3057\u3066\u3001\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002"},P&&dt(Dt.title,Dt.copy))}),G.addEventListener("mute",()=>{$=performance.now()-1600})}),await Promise.race([(async()=>{await O.play(),!(O.readyState>=2&&O.videoWidth)&&await new Promise(G=>O.addEventListener("loadeddata",G,{once:!0}))})(),new Promise((G,ze)=>{U=setTimeout(()=>ze(new DOMException("No frames","NotReadableError")),7e3)})]),clearTimeout(U),k!==ve||J||document.hidden)return;W=!1,as(),Mi()}catch(I){if(clearTimeout(U),k!==ve||J)return;De();let G=["NotAllowedError","SecurityError"].includes(I.name),ze=["NotFoundError","NotSupportedError"].includes(I.name),Oe=G?"\u30AB\u30E1\u30E9\u304C\u30D6\u30ED\u30C3\u30AF\u3055\u308C\u3066\u3044\u307E\u3059":ze?"\u30AB\u30E1\u30E9\u304C\u4F7F\u3048\u307E\u305B\u3093":"\u30AB\u30E1\u30E9\u3092\u6E96\u5099\u3067\u304D\u307E\u305B\u3093",Xe=G?"\u30D6\u30E9\u30A6\u30B6\u30FC\u306E\u8A2D\u5B9A\u3067\u30AB\u30E1\u30E9\u306E\u4F7F\u7528\u3092\u8A31\u53EF\u3057\u3066\u304B\u3089\u3001\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002":ze?"\u30AB\u30E1\u30E9\u4ED8\u304D\u306E\u7AEF\u672B\u3067\u958B\u3044\u3066\u304F\u3060\u3055\u3044\u3002":"\u307B\u304B\u306E\u30A2\u30D7\u30EA\u304C\u30AB\u30E1\u30E9\u3092\u4F7F\u7528\u3057\u3066\u3044\u306A\u3044\u304B\u78BA\u8A8D\u3057\u3001\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002";Dt={title:Oe,copy:Xe},P&&dt(Oe,Xe)}}let Dt=null;function En(k){if(!["playing","settling"].includes(w)||document.hidden||!M||J)return;if(O.readyState<2||O.paused||!O.videoWidth){if(se.reset(),w==="settling"&&ln.reset(),k-$>1800){De(),dt("\u30AB\u30E1\u30E9\u3092\u4E00\u6642\u505C\u6B62\u4E2D","\u30AB\u30E1\u30E9\u3092\u78BA\u8A8D\u3057\u3066\u304B\u3089\u3001\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002");return}L=k,V=requestAnimationFrame(En);return}if(!(O.requestVideoFrameCallback?A!==pe:O.currentTime!==pe)){if(k-$>1800){De(),se.reset(),dt("\u30AB\u30E1\u30E9\u3092\u4E00\u6642\u505C\u6B62\u4E2D","\u30AB\u30E1\u30E9\u3092\u78BA\u8A8D\u3057\u3066\u304B\u3089\u3001\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002");return}V=requestAnimationFrame(En);return}if(pe=O.requestVideoFrameCallback?A:O.currentTime,O.requestVideoFrameCallback||($=k),w==="settling"){try{let Xe=ss();if(se.reset(),me=0,Xe&&ln.update(k,Xe.pixels)){rn=!0,d.dataset.settleElapsedMs=String(Math.round(k-ln.firstAt)),Mi();return}}catch{De(),dt("\u30AB\u30E1\u30E9\u3092\u6E96\u5099\u3067\u304D\u307E\u305B\u3093","\u30AB\u30E1\u30E9\u3092\u78BA\u8A8D\u3057\u3066\u304B\u3089\u3001\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002");return}Sn(),V=requestAnimationFrame(En);return}let I=Math.max(0,k-L);L=k;let G=d.getBoundingClientRect(),ze=F(".reticle").getBoundingClientRect().width*.23,Oe=v(O.videoWidth,O.videoHeight,G.width,G.height,ze);try{os.drawImage(O,Oe.x,Oe.y,Oe.size,Oe.size,0,0,24,24);let Xe=s(os.getImageData(0,0,24,24).data,ce,24);me=Xe.coverage;let cd=se.update(me,I);if(Y=Math.max(0,Y-I/1e3),F(".hint").hidden=ce.black||Xe.lit>.25||Xe.coverage>=se.coverage,F(".hint").textContent="\u3082\u3063\u3068\u660E\u308B\u304F\u3057\u3066\u306D",Sn(),Y<=0){cs(!1);return}if(cd>=1){cs(!0);return}}catch{De(),dt("\u30AB\u30E1\u30E9\u3092\u6E96\u5099\u3067\u304D\u307E\u305B\u3093","\u30AB\u30E1\u30E9\u3092\u78BA\u8A8D\u3057\u3066\u304B\u3089\u3001\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002");return}V=requestAnimationFrame(En)}function cs(k){var U;if(cancelAnimationFrame(V),V=0,k||De(),Kr(),k?(ye=Math.ceil(Y*10),K+=ye,X++,Ei=is()):(ye=0,X=0),nt.classList.remove("resuming"),nt.classList.toggle("failure",!k),F(".result-title").textContent=k?"\u898B\u3064\u3051\u305F\uFF01":"\u6642\u9593\u5207\u308C\uFF01",F(".result-top").hidden=k,F(".result-stats").hidden=k,F(".result-color-name").textContent=ce.name,nt.style.setProperty("--result-target",ce.hex),ki(F(".earned"),k?'<span class="points-value">+0</span> <small>\u70B9</small>':`${K} <small>\u70B9</small>`),F(".result-score").textContent=K,F(".result-streak").textContent=X,F(".next").hidden=k,ki(F(".seal"),k?a("check","0 0 40 40"):a("replay")),on(k?"success":"timeout"),ft.play(k?"success":"fail"),k){let I=performance.now(),G=matchMedia("(prefers-reduced-motion: reduce)").matches,ze=Oe=>{if(w!=="success"||J)return;let Xe=G?1:Math.min(1,(Oe-I)/620);F(".points-value").textContent="+"+Math.round(ye*(1-Math.pow(1-Xe,3))),Xe<1&&(Q=requestAnimationFrame(ze))};Q=requestAnimationFrame(ze),(U=navigator.userActivation)!=null&&U.hasBeenActive&&navigator.vibrate&&navigator.vibrate([25,40,45]),us()}}function fs(k=!1){if(!P||W||J)return;k||ft.play("click");let U=k?i[0]:Ei||is();Kr(),cancelAnimationFrame(Q),Dt=null,wt=!1,R=!1,k?(K=0,X=0,ne=1):ne++,Y=S.TIME_LIMIT||10,se.reset(),Xr(U),k&&Gr(),Sn(),Li()}let ds=()=>{ft.unlock(),fs(!0)};F(".next").addEventListener("click",ds),F(".replay").addEventListener("click",ds),F(".pause").addEventListener("click",()=>{ft.suspend(),wt=!0,rs="playing",De(),se.reset(),dt("\u4E00\u6642\u505C\u6B62\u4E2D","\u63A2\u3059\u8272\u304C\u3053\u3053\u306B\u8868\u793A\u3055\u308C\u307E\u3059\u3002","\u518D\u958B","paused")}),F(".retry-camera").addEventListener("click",()=>{ft.unlock(),wt=!1,Dt=null,W&&De(),Li()});function ad(){ft.suspend(),P=!1,wt=!1,R=!1,Dt=null,Kr(),cancelAnimationFrame(Q),De(),K=0,X=0,ne=1,Y=S.TIME_LIMIT||10,me=0,se.reset(),Xr(i[0]),Gr(),Sn(),on("intro")}function ps(){P||J||(ft.unlock(),P=!0,wt=!1,Dt=null,Gr(),Li())}F(".start-camera").addEventListener("click",ps),d.querySelectorAll(".back").forEach(k=>k.addEventListener("click",ad));function Fi(){!P||J||(ft.suspend(),["playing","waiting","settling","success"].includes(w)?(rs=w,w==="success"&&(R=!0),zi(),De(),se.reset(),wt=!0,dt("\u4E00\u6642\u505C\u6B62\u4E2D","\u63A2\u3059\u8272\u304C\u3053\u3053\u306B\u8868\u793A\u3055\u308C\u307E\u3059\u3002","\u518D\u958B","paused")):De())}function ms(){document.hidden&&Fi()}function hs(){Fi()}document.addEventListener("visibilitychange",ms),window.addEventListener("pagehide",hs),Xr(i[0]),Gr(),on("intro");let Ri=(gs=window.PlayableHostV1)==null?void 0:gs.call(window,window,{phase:()=>w,start:ps,activity(k){d.classList.toggle("host-feed",!k),k||Fi()}});return Ri!=null&&Ri.enabled&&d.classList.add("host-feed"),{snapshot:()=>({pickDelayMs:Rt==null?null:Math.round(Rt-Ni),state:w,target:Be||ne>1?ce.id:null,firstSelected:Be,firstPickedAt:Rt,score:K,streak:X,round:ne,timed:P&&Be&&rn,remaining:P?Y:null,coverage:me,held:se.held,streamLive:!!(M!=null&&M.getVideoTracks().some(k=>k.readyState==="live")),requesting:W}),destroy(){J=!0,ft.destroy(),Kr(),cancelAnimationFrame(Q),De(),document.removeEventListener("visibilitychange",ms),window.removeEventListener("pagehide",hs),ki(d,"")}}}var _=await fetch("./game.config.json").then(d=>d.json()).catch(()=>({})),z=Object.fromEntries((_.tweaks||[]).map(d=>[d.id,d.value]));y(document.querySelector("#game"),{config:z})}()}function Wm(){let e=Si.useRef(null);return Si.useLayoutEffect(()=>{let t=!0;return fetch("./game.config.json",{cache:"no-store"}).then(n=>n.json()).then(n=>{if(t)return Hm(e.current,n)}).catch(n=>{t&&(console.error(n),e.current.textContent="\u30B2\u30FC\u30E0\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093\u3067\u3057\u305F\u3002")}),()=>{t=!1}},[]),(0,ns.jsx)("div",{className:"game-scene-root",ref:e,style:{display:"contents"}})}ld.createRoot(document.getElementById("root")).render((0,ns.jsx)(Wm,{}));})();
