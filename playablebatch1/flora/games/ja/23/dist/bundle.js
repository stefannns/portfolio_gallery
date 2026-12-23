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

(()=>{var of=Object.create;var ls=Object.defineProperty;var uf=Object.getOwnPropertyDescriptor;var sf=Object.getOwnPropertyNames;var af=Object.getPrototypeOf,cf=Object.prototype.hasOwnProperty;var st=(e,t)=>()=>(t||e((t={exports:{}}).exports,t),t.exports);var df=(e,t,n,r)=>{if(t&&typeof t=="object"||typeof t=="function")for(let l of sf(t))!cf.call(e,l)&&l!==n&&ls(e,l,{get:()=>t[l],enumerable:!(r=uf(t,l))||r.enumerable});return e};var Vr=(e,t,n)=>(n=e!=null?of(af(e)):{},df(t||!e||!e.__esModule?ls(n,"default",{value:e,enumerable:!0}):n,e));var vs=st(V=>{"use strict";var $n=Symbol.for("react.element"),ff=Symbol.for("react.portal"),pf=Symbol.for("react.fragment"),mf=Symbol.for("react.strict_mode"),hf=Symbol.for("react.profiler"),vf=Symbol.for("react.provider"),gf=Symbol.for("react.context"),yf=Symbol.for("react.forward_ref"),wf=Symbol.for("react.suspense"),xf=Symbol.for("react.memo"),kf=Symbol.for("react.lazy"),os=Symbol.iterator;function Sf(e){return e===null||typeof e!="object"?null:(e=os&&e[os]||e["@@iterator"],typeof e=="function"?e:null)}var ss={isMounted:function(){return!1},enqueueForceUpdate:function(){},enqueueReplaceState:function(){},enqueueSetState:function(){}},as=Object.assign,cs={};function sn(e,t,n){this.props=e,this.context=t,this.refs=cs,this.updater=n||ss}sn.prototype.isReactComponent={};sn.prototype.setState=function(e,t){if(typeof e!="object"&&typeof e!="function"&&e!=null)throw Error("setState(...): takes an object of state variables to update or a function which returns an object of state variables.");this.updater.enqueueSetState(this,e,t,"setState")};sn.prototype.forceUpdate=function(e){this.updater.enqueueForceUpdate(this,e,"forceUpdate")};function ds(){}ds.prototype=sn.prototype;function Co(e,t,n){this.props=e,this.context=t,this.refs=cs,this.updater=n||ss}var _o=Co.prototype=new ds;_o.constructor=Co;as(_o,sn.prototype);_o.isPureReactComponent=!0;var is=Array.isArray,fs=Object.prototype.hasOwnProperty,zo={current:null},ps={key:!0,ref:!0,__self:!0,__source:!0};function ms(e,t,n){var r,l={},o=null,i=null;if(t!=null)for(r in t.ref!==void 0&&(i=t.ref),t.key!==void 0&&(o=""+t.key),t)fs.call(t,r)&&!ps.hasOwnProperty(r)&&(l[r]=t[r]);var s=arguments.length-2;if(s===1)l.children=n;else if(1<s){for(var a=Array(s),f=0;f<s;f++)a[f]=arguments[f+2];l.children=a}if(e&&e.defaultProps)for(r in s=e.defaultProps,s)l[r]===void 0&&(l[r]=s[r]);return{$$typeof:$n,type:e,key:o,ref:i,props:l,_owner:zo.current}}function Ef(e,t){return{$$typeof:$n,type:e.type,key:t,ref:e.ref,props:e.props,_owner:e._owner}}function Lo(e){return typeof e=="object"&&e!==null&&e.$$typeof===$n}function Cf(e){var t={"=":"=0",":":"=2"};return"$"+e.replace(/[=:]/g,function(n){return t[n]})}var us=/\/+/g;function Eo(e,t){return typeof e=="object"&&e!==null&&e.key!=null?Cf(""+e.key):t.toString(36)}function Wr(e,t,n,r,l){var o=typeof e;(o==="undefined"||o==="boolean")&&(e=null);var i=!1;if(e===null)i=!0;else switch(o){case"string":case"number":i=!0;break;case"object":switch(e.$$typeof){case $n:case ff:i=!0}}if(i)return i=e,l=l(i),e=r===""?"."+Eo(i,0):r,is(l)?(n="",e!=null&&(n=e.replace(us,"$&/")+"/"),Wr(l,t,n,"",function(f){return f})):l!=null&&(Lo(l)&&(l=Ef(l,n+(!l.key||i&&i.key===l.key?"":(""+l.key).replace(us,"$&/")+"/")+e)),t.push(l)),1;if(i=0,r=r===""?".":r+":",is(e))for(var s=0;s<e.length;s++){o=e[s];var a=r+Eo(o,s);i+=Wr(o,t,n,a,l)}else if(a=Sf(e),typeof a=="function")for(e=a.call(e),s=0;!(o=e.next()).done;)o=o.value,a=r+Eo(o,s++),i+=Wr(o,t,n,a,l);else if(o==="object")throw t=String(e),Error("Objects are not valid as a React child (found: "+(t==="[object Object]"?"object with keys {"+Object.keys(e).join(", ")+"}":t)+"). If you meant to render a collection of children, use an array instead.");return i}function $r(e,t,n){if(e==null)return e;var r=[],l=0;return Wr(e,r,"","",function(o){return t.call(n,o,l++)}),r}function _f(e){if(e._status===-1){var t=e._result;t=t(),t.then(function(n){(e._status===0||e._status===-1)&&(e._status=1,e._result=n)},function(n){(e._status===0||e._status===-1)&&(e._status=2,e._result=n)}),e._status===-1&&(e._status=0,e._result=t)}if(e._status===1)return e._result.default;throw e._result}var ye={current:null},Hr={transition:null},zf={ReactCurrentDispatcher:ye,ReactCurrentBatchConfig:Hr,ReactCurrentOwner:zo};function hs(){throw Error("act(...) is not supported in production builds of React.")}V.Children={map:$r,forEach:function(e,t,n){$r(e,function(){t.apply(this,arguments)},n)},count:function(e){var t=0;return $r(e,function(){t++}),t},toArray:function(e){return $r(e,function(t){return t})||[]},only:function(e){if(!Lo(e))throw Error("React.Children.only expected to receive a single React element child.");return e}};V.Component=sn;V.Fragment=pf;V.Profiler=hf;V.PureComponent=Co;V.StrictMode=mf;V.Suspense=wf;V.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=zf;V.act=hs;V.cloneElement=function(e,t,n){if(e==null)throw Error("React.cloneElement(...): The argument must be a React element, but you passed "+e+".");var r=as({},e.props),l=e.key,o=e.ref,i=e._owner;if(t!=null){if(t.ref!==void 0&&(o=t.ref,i=zo.current),t.key!==void 0&&(l=""+t.key),e.type&&e.type.defaultProps)var s=e.type.defaultProps;for(a in t)fs.call(t,a)&&!ps.hasOwnProperty(a)&&(r[a]=t[a]===void 0&&s!==void 0?s[a]:t[a])}var a=arguments.length-2;if(a===1)r.children=n;else if(1<a){s=Array(a);for(var f=0;f<a;f++)s[f]=arguments[f+2];r.children=s}return{$$typeof:$n,type:e.type,key:l,ref:o,props:r,_owner:i}};V.createContext=function(e){return e={$$typeof:gf,_currentValue:e,_currentValue2:e,_threadCount:0,Provider:null,Consumer:null,_defaultValue:null,_globalName:null},e.Provider={$$typeof:vf,_context:e},e.Consumer=e};V.createElement=ms;V.createFactory=function(e){var t=ms.bind(null,e);return t.type=e,t};V.createRef=function(){return{current:null}};V.forwardRef=function(e){return{$$typeof:yf,render:e}};V.isValidElement=Lo;V.lazy=function(e){return{$$typeof:kf,_payload:{_status:-1,_result:e},_init:_f}};V.memo=function(e,t){return{$$typeof:xf,type:e,compare:t===void 0?null:t}};V.startTransition=function(e){var t=Hr.transition;Hr.transition={};try{e()}finally{Hr.transition=t}};V.unstable_act=hs;V.useCallback=function(e,t){return ye.current.useCallback(e,t)};V.useContext=function(e){return ye.current.useContext(e)};V.useDebugValue=function(){};V.useDeferredValue=function(e){return ye.current.useDeferredValue(e)};V.useEffect=function(e,t){return ye.current.useEffect(e,t)};V.useId=function(){return ye.current.useId()};V.useImperativeHandle=function(e,t,n){return ye.current.useImperativeHandle(e,t,n)};V.useInsertionEffect=function(e,t){return ye.current.useInsertionEffect(e,t)};V.useLayoutEffect=function(e,t){return ye.current.useLayoutEffect(e,t)};V.useMemo=function(e,t){return ye.current.useMemo(e,t)};V.useReducer=function(e,t,n){return ye.current.useReducer(e,t,n)};V.useRef=function(e){return ye.current.useRef(e)};V.useState=function(e){return ye.current.useState(e)};V.useSyncExternalStore=function(e,t,n){return ye.current.useSyncExternalStore(e,t,n)};V.useTransition=function(){return ye.current.useTransition()};V.version="18.3.1"});var Qr=st((Wm,gs)=>{"use strict";gs.exports=vs()});var Ls=st(K=>{"use strict";function Ro(e,t){var n=e.length;e.push(t);e:for(;0<n;){var r=n-1>>>1,l=e[r];if(0<Kr(l,t))e[r]=t,e[n]=l,n=r;else break e}}function He(e){return e.length===0?null:e[0]}function Gr(e){if(e.length===0)return null;var t=e[0],n=e.pop();if(n!==t){e[0]=n;e:for(var r=0,l=e.length,o=l>>>1;r<o;){var i=2*(r+1)-1,s=e[i],a=i+1,f=e[a];if(0>Kr(s,n))a<l&&0>Kr(f,s)?(e[r]=f,e[a]=n,r=a):(e[r]=s,e[i]=n,r=i);else if(a<l&&0>Kr(f,n))e[r]=f,e[a]=n,r=a;else break e}}return t}function Kr(e,t){var n=e.sortIndex-t.sortIndex;return n!==0?n:e.id-t.id}typeof performance=="object"&&typeof performance.now=="function"?(ys=performance,K.unstable_now=function(){return ys.now()}):(No=Date,ws=No.now(),K.unstable_now=function(){return No.now()-ws});var ys,No,ws,et=[],St=[],Lf=1,De=null,pe=3,Xr=!1,Wt=!1,Hn=!1,Ss=typeof setTimeout=="function"?setTimeout:null,Es=typeof clearTimeout=="function"?clearTimeout:null,xs=typeof setImmediate<"u"?setImmediate:null;typeof navigator<"u"&&navigator.scheduling!==void 0&&navigator.scheduling.isInputPending!==void 0&&navigator.scheduling.isInputPending.bind(navigator.scheduling);function Oo(e){for(var t=He(St);t!==null;){if(t.callback===null)Gr(St);else if(t.startTime<=e)Gr(St),t.sortIndex=t.expirationTime,Ro(et,t);else break;t=He(St)}}function Io(e){if(Hn=!1,Oo(e),!Wt)if(He(et)!==null)Wt=!0,Mo(Ao);else{var t=He(St);t!==null&&Fo(Io,t.startTime-e)}}function Ao(e,t){Wt=!1,Hn&&(Hn=!1,Es(Qn),Qn=-1),Xr=!0;var n=pe;try{for(Oo(t),De=He(et);De!==null&&(!(De.expirationTime>t)||e&&!zs());){var r=De.callback;if(typeof r=="function"){De.callback=null,pe=De.priorityLevel;var l=r(De.expirationTime<=t);t=K.unstable_now(),typeof l=="function"?De.callback=l:De===He(et)&&Gr(et),Oo(t)}else Gr(et);De=He(et)}if(De!==null)var o=!0;else{var i=He(St);i!==null&&Fo(Io,i.startTime-t),o=!1}return o}finally{De=null,pe=n,Xr=!1}}var Zr=!1,Yr=null,Qn=-1,Cs=5,_s=-1;function zs(){return!(K.unstable_now()-_s<Cs)}function Po(){if(Yr!==null){var e=K.unstable_now();_s=e;var t=!0;try{t=Yr(!0,e)}finally{t?Wn():(Zr=!1,Yr=null)}}else Zr=!1}var Wn;typeof xs=="function"?Wn=function(){xs(Po)}:typeof MessageChannel<"u"?(To=new MessageChannel,ks=To.port2,To.port1.onmessage=Po,Wn=function(){ks.postMessage(null)}):Wn=function(){Ss(Po,0)};var To,ks;function Mo(e){Yr=e,Zr||(Zr=!0,Wn())}function Fo(e,t){Qn=Ss(function(){e(K.unstable_now())},t)}K.unstable_IdlePriority=5;K.unstable_ImmediatePriority=1;K.unstable_LowPriority=4;K.unstable_NormalPriority=3;K.unstable_Profiling=null;K.unstable_UserBlockingPriority=2;K.unstable_cancelCallback=function(e){e.callback=null};K.unstable_continueExecution=function(){Wt||Xr||(Wt=!0,Mo(Ao))};K.unstable_forceFrameRate=function(e){0>e||125<e?console.error("forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported"):Cs=0<e?Math.floor(1e3/e):5};K.unstable_getCurrentPriorityLevel=function(){return pe};K.unstable_getFirstCallbackNode=function(){return He(et)};K.unstable_next=function(e){switch(pe){case 1:case 2:case 3:var t=3;break;default:t=pe}var n=pe;pe=t;try{return e()}finally{pe=n}};K.unstable_pauseExecution=function(){};K.unstable_requestPaint=function(){};K.unstable_runWithPriority=function(e,t){switch(e){case 1:case 2:case 3:case 4:case 5:break;default:e=3}var n=pe;pe=e;try{return t()}finally{pe=n}};K.unstable_scheduleCallback=function(e,t,n){var r=K.unstable_now();switch(typeof n=="object"&&n!==null?(n=n.delay,n=typeof n=="number"&&0<n?r+n:r):n=r,e){case 1:var l=-1;break;case 2:l=250;break;case 5:l=1073741823;break;case 4:l=1e4;break;default:l=5e3}return l=n+l,e={id:Lf++,callback:t,priorityLevel:e,startTime:n,expirationTime:l,sortIndex:-1},n>r?(e.sortIndex=n,Ro(St,e),He(et)===null&&e===He(St)&&(Hn?(Es(Qn),Qn=-1):Hn=!0,Fo(Io,n-r))):(e.sortIndex=l,Ro(et,e),Wt||Xr||(Wt=!0,Mo(Ao))),e};K.unstable_shouldYield=zs;K.unstable_wrapCallback=function(e){var t=pe;return function(){var n=pe;pe=t;try{return e.apply(this,arguments)}finally{pe=n}}}});var Ps=st((Qm,Ns)=>{"use strict";Ns.exports=Ls()});var Id=st(Ae=>{"use strict";var Nf=Qr(),Oe=Ps();function C(e){for(var t="https://reactjs.org/docs/error-decoder.html?invariant="+e,n=1;n<arguments.length;n++)t+="&args[]="+encodeURIComponent(arguments[n]);return"Minified React error #"+e+"; visit "+t+" for the full message or use the non-minified dev environment for full errors and additional helpful warnings."}var Fa=new Set,pr={};function nn(e,t){Pn(e,t),Pn(e+"Capture",t)}function Pn(e,t){for(pr[e]=t,e=0;e<t.length;e++)Fa.add(t[e])}var mt=!(typeof window>"u"||typeof window.document>"u"||typeof window.document.createElement>"u"),oi=Object.prototype.hasOwnProperty,Pf=/^[:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD][:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\-.0-9\u00B7\u0300-\u036F\u203F-\u2040]*$/,Ts={},Rs={};function Tf(e){return oi.call(Rs,e)?!0:oi.call(Ts,e)?!1:Pf.test(e)?Rs[e]=!0:(Ts[e]=!0,!1)}function Rf(e,t,n,r){if(n!==null&&n.type===0)return!1;switch(typeof t){case"function":case"symbol":return!0;case"boolean":return r?!1:n!==null?!n.acceptsBooleans:(e=e.toLowerCase().slice(0,5),e!=="data-"&&e!=="aria-");default:return!1}}function Of(e,t,n,r){if(t===null||typeof t>"u"||Rf(e,t,n,r))return!0;if(r)return!1;if(n!==null)switch(n.type){case 3:return!t;case 4:return t===!1;case 5:return isNaN(t);case 6:return isNaN(t)||1>t}return!1}function ke(e,t,n,r,l,o,i){this.acceptsBooleans=t===2||t===3||t===4,this.attributeName=r,this.attributeNamespace=l,this.mustUseProperty=n,this.propertyName=e,this.type=t,this.sanitizeURL=o,this.removeEmptyString=i}var de={};"children dangerouslySetInnerHTML defaultValue defaultChecked innerHTML suppressContentEditableWarning suppressHydrationWarning style".split(" ").forEach(function(e){de[e]=new ke(e,0,!1,e,null,!1,!1)});[["acceptCharset","accept-charset"],["className","class"],["htmlFor","for"],["httpEquiv","http-equiv"]].forEach(function(e){var t=e[0];de[t]=new ke(t,1,!1,e[1],null,!1,!1)});["contentEditable","draggable","spellCheck","value"].forEach(function(e){de[e]=new ke(e,2,!1,e.toLowerCase(),null,!1,!1)});["autoReverse","externalResourcesRequired","focusable","preserveAlpha"].forEach(function(e){de[e]=new ke(e,2,!1,e,null,!1,!1)});"allowFullScreen async autoFocus autoPlay controls default defer disabled disablePictureInPicture disableRemotePlayback formNoValidate hidden loop noModule noValidate open playsInline readOnly required reversed scoped seamless itemScope".split(" ").forEach(function(e){de[e]=new ke(e,3,!1,e.toLowerCase(),null,!1,!1)});["checked","multiple","muted","selected"].forEach(function(e){de[e]=new ke(e,3,!0,e,null,!1,!1)});["capture","download"].forEach(function(e){de[e]=new ke(e,4,!1,e,null,!1,!1)});["cols","rows","size","span"].forEach(function(e){de[e]=new ke(e,6,!1,e,null,!1,!1)});["rowSpan","start"].forEach(function(e){de[e]=new ke(e,5,!1,e.toLowerCase(),null,!1,!1)});var Ji=/[\-:]([a-z])/g;function qi(e){return e[1].toUpperCase()}"accent-height alignment-baseline arabic-form baseline-shift cap-height clip-path clip-rule color-interpolation color-interpolation-filters color-profile color-rendering dominant-baseline enable-background fill-opacity fill-rule flood-color flood-opacity font-family font-size font-size-adjust font-stretch font-style font-variant font-weight glyph-name glyph-orientation-horizontal glyph-orientation-vertical horiz-adv-x horiz-origin-x image-rendering letter-spacing lighting-color marker-end marker-mid marker-start overline-position overline-thickness paint-order panose-1 pointer-events rendering-intent shape-rendering stop-color stop-opacity strikethrough-position strikethrough-thickness stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width text-anchor text-decoration text-rendering underline-position underline-thickness unicode-bidi unicode-range units-per-em v-alphabetic v-hanging v-ideographic v-mathematical vector-effect vert-adv-y vert-origin-x vert-origin-y word-spacing writing-mode xmlns:xlink x-height".split(" ").forEach(function(e){var t=e.replace(Ji,qi);de[t]=new ke(t,1,!1,e,null,!1,!1)});"xlink:actuate xlink:arcrole xlink:role xlink:show xlink:title xlink:type".split(" ").forEach(function(e){var t=e.replace(Ji,qi);de[t]=new ke(t,1,!1,e,"http://www.w3.org/1999/xlink",!1,!1)});["xml:base","xml:lang","xml:space"].forEach(function(e){var t=e.replace(Ji,qi);de[t]=new ke(t,1,!1,e,"http://www.w3.org/XML/1998/namespace",!1,!1)});["tabIndex","crossOrigin"].forEach(function(e){de[e]=new ke(e,1,!1,e.toLowerCase(),null,!1,!1)});de.xlinkHref=new ke("xlinkHref",1,!1,"xlink:href","http://www.w3.org/1999/xlink",!0,!1);["src","href","action","formAction"].forEach(function(e){de[e]=new ke(e,1,!1,e.toLowerCase(),null,!0,!0)});function bi(e,t,n,r){var l=de.hasOwnProperty(t)?de[t]:null;(l!==null?l.type!==0:r||!(2<t.length)||t[0]!=="o"&&t[0]!=="O"||t[1]!=="n"&&t[1]!=="N")&&(Of(t,n,l,r)&&(n=null),r||l===null?Tf(t)&&(n===null?e.removeAttribute(t):e.setAttribute(t,""+n)):l.mustUseProperty?e[l.propertyName]=n===null?l.type===3?!1:"":n:(t=l.attributeName,r=l.attributeNamespace,n===null?e.removeAttribute(t):(l=l.type,n=l===3||l===4&&n===!0?"":""+n,r?e.setAttributeNS(r,t,n):e.setAttribute(t,n))))}var yt=Nf.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED,Jr=Symbol.for("react.element"),dn=Symbol.for("react.portal"),fn=Symbol.for("react.fragment"),eu=Symbol.for("react.strict_mode"),ii=Symbol.for("react.profiler"),Da=Symbol.for("react.provider"),ja=Symbol.for("react.context"),tu=Symbol.for("react.forward_ref"),ui=Symbol.for("react.suspense"),si=Symbol.for("react.suspense_list"),nu=Symbol.for("react.memo"),Ct=Symbol.for("react.lazy");Symbol.for("react.scope");Symbol.for("react.debug_trace_mode");var Ua=Symbol.for("react.offscreen");Symbol.for("react.legacy_hidden");Symbol.for("react.cache");Symbol.for("react.tracing_marker");var Os=Symbol.iterator;function Kn(e){return e===null||typeof e!="object"?null:(e=Os&&e[Os]||e["@@iterator"],typeof e=="function"?e:null)}var b=Object.assign,Do;function er(e){if(Do===void 0)try{throw Error()}catch(n){var t=n.stack.trim().match(/\n( *(at )?)/);Do=t&&t[1]||""}return`
`+Do+e}var jo=!1;function Uo(e,t){if(!e||jo)return"";jo=!0;var n=Error.prepareStackTrace;Error.prepareStackTrace=void 0;try{if(t)if(t=function(){throw Error()},Object.defineProperty(t.prototype,"props",{set:function(){throw Error()}}),typeof Reflect=="object"&&Reflect.construct){try{Reflect.construct(t,[])}catch(f){var r=f}Reflect.construct(e,[],t)}else{try{t.call()}catch(f){r=f}e.call(t.prototype)}else{try{throw Error()}catch(f){r=f}e()}}catch(f){if(f&&r&&typeof f.stack=="string"){for(var l=f.stack.split(`
`),o=r.stack.split(`
`),i=l.length-1,s=o.length-1;1<=i&&0<=s&&l[i]!==o[s];)s--;for(;1<=i&&0<=s;i--,s--)if(l[i]!==o[s]){if(i!==1||s!==1)do if(i--,s--,0>s||l[i]!==o[s]){var a=`
`+l[i].replace(" at new "," at ");return e.displayName&&a.includes("<anonymous>")&&(a=a.replace("<anonymous>",e.displayName)),a}while(1<=i&&0<=s);break}}}finally{jo=!1,Error.prepareStackTrace=n}return(e=e?e.displayName||e.name:"")?er(e):""}function If(e){switch(e.tag){case 5:return er(e.type);case 16:return er("Lazy");case 13:return er("Suspense");case 19:return er("SuspenseList");case 0:case 2:case 15:return e=Uo(e.type,!1),e;case 11:return e=Uo(e.type.render,!1),e;case 1:return e=Uo(e.type,!0),e;default:return""}}function ai(e){if(e==null)return null;if(typeof e=="function")return e.displayName||e.name||null;if(typeof e=="string")return e;switch(e){case fn:return"Fragment";case dn:return"Portal";case ii:return"Profiler";case eu:return"StrictMode";case ui:return"Suspense";case si:return"SuspenseList"}if(typeof e=="object")switch(e.$$typeof){case ja:return(e.displayName||"Context")+".Consumer";case Da:return(e._context.displayName||"Context")+".Provider";case tu:var t=e.render;return e=e.displayName,e||(e=t.displayName||t.name||"",e=e!==""?"ForwardRef("+e+")":"ForwardRef"),e;case nu:return t=e.displayName||null,t!==null?t:ai(e.type)||"Memo";case Ct:t=e._payload,e=e._init;try{return ai(e(t))}catch{}}return null}function Af(e){var t=e.type;switch(e.tag){case 24:return"Cache";case 9:return(t.displayName||"Context")+".Consumer";case 10:return(t._context.displayName||"Context")+".Provider";case 18:return"DehydratedFragment";case 11:return e=t.render,e=e.displayName||e.name||"",t.displayName||(e!==""?"ForwardRef("+e+")":"ForwardRef");case 7:return"Fragment";case 5:return t;case 4:return"Portal";case 3:return"Root";case 6:return"Text";case 16:return ai(t);case 8:return t===eu?"StrictMode":"Mode";case 22:return"Offscreen";case 12:return"Profiler";case 21:return"Scope";case 13:return"Suspense";case 19:return"SuspenseList";case 25:return"TracingMarker";case 1:case 0:case 17:case 2:case 14:case 15:if(typeof t=="function")return t.displayName||t.name||null;if(typeof t=="string")return t}return null}function jt(e){switch(typeof e){case"boolean":case"number":case"string":case"undefined":return e;case"object":return e;default:return""}}function Ba(e){var t=e.type;return(e=e.nodeName)&&e.toLowerCase()==="input"&&(t==="checkbox"||t==="radio")}function Mf(e){var t=Ba(e)?"checked":"value",n=Object.getOwnPropertyDescriptor(e.constructor.prototype,t),r=""+e[t];if(!e.hasOwnProperty(t)&&typeof n<"u"&&typeof n.get=="function"&&typeof n.set=="function"){var l=n.get,o=n.set;return Object.defineProperty(e,t,{configurable:!0,get:function(){return l.call(this)},set:function(i){r=""+i,o.call(this,i)}}),Object.defineProperty(e,t,{enumerable:n.enumerable}),{getValue:function(){return r},setValue:function(i){r=""+i},stopTracking:function(){e._valueTracker=null,delete e[t]}}}}function qr(e){e._valueTracker||(e._valueTracker=Mf(e))}function Va(e){if(!e)return!1;var t=e._valueTracker;if(!t)return!0;var n=t.getValue(),r="";return e&&(r=Ba(e)?e.checked?"true":"false":e.value),e=r,e!==n?(t.setValue(e),!0):!1}function zl(e){if(e=e||(typeof document<"u"?document:void 0),typeof e>"u")return null;try{return e.activeElement||e.body}catch{return e.body}}function ci(e,t){var n=t.checked;return b({},t,{defaultChecked:void 0,defaultValue:void 0,value:void 0,checked:n??e._wrapperState.initialChecked})}function Is(e,t){var n=t.defaultValue==null?"":t.defaultValue,r=t.checked!=null?t.checked:t.defaultChecked;n=jt(t.value!=null?t.value:n),e._wrapperState={initialChecked:r,initialValue:n,controlled:t.type==="checkbox"||t.type==="radio"?t.checked!=null:t.value!=null}}function $a(e,t){t=t.checked,t!=null&&bi(e,"checked",t,!1)}function di(e,t){$a(e,t);var n=jt(t.value),r=t.type;if(n!=null)r==="number"?(n===0&&e.value===""||e.value!=n)&&(e.value=""+n):e.value!==""+n&&(e.value=""+n);else if(r==="submit"||r==="reset"){e.removeAttribute("value");return}t.hasOwnProperty("value")?fi(e,t.type,n):t.hasOwnProperty("defaultValue")&&fi(e,t.type,jt(t.defaultValue)),t.checked==null&&t.defaultChecked!=null&&(e.defaultChecked=!!t.defaultChecked)}function As(e,t,n){if(t.hasOwnProperty("value")||t.hasOwnProperty("defaultValue")){var r=t.type;if(!(r!=="submit"&&r!=="reset"||t.value!==void 0&&t.value!==null))return;t=""+e._wrapperState.initialValue,n||t===e.value||(e.value=t),e.defaultValue=t}n=e.name,n!==""&&(e.name=""),e.defaultChecked=!!e._wrapperState.initialChecked,n!==""&&(e.name=n)}function fi(e,t,n){(t!=="number"||zl(e.ownerDocument)!==e)&&(n==null?e.defaultValue=""+e._wrapperState.initialValue:e.defaultValue!==""+n&&(e.defaultValue=""+n))}var tr=Array.isArray;function En(e,t,n,r){if(e=e.options,t){t={};for(var l=0;l<n.length;l++)t["$"+n[l]]=!0;for(n=0;n<e.length;n++)l=t.hasOwnProperty("$"+e[n].value),e[n].selected!==l&&(e[n].selected=l),l&&r&&(e[n].defaultSelected=!0)}else{for(n=""+jt(n),t=null,l=0;l<e.length;l++){if(e[l].value===n){e[l].selected=!0,r&&(e[l].defaultSelected=!0);return}t!==null||e[l].disabled||(t=e[l])}t!==null&&(t.selected=!0)}}function pi(e,t){if(t.dangerouslySetInnerHTML!=null)throw Error(C(91));return b({},t,{value:void 0,defaultValue:void 0,children:""+e._wrapperState.initialValue})}function Ms(e,t){var n=t.value;if(n==null){if(n=t.children,t=t.defaultValue,n!=null){if(t!=null)throw Error(C(92));if(tr(n)){if(1<n.length)throw Error(C(93));n=n[0]}t=n}t==null&&(t=""),n=t}e._wrapperState={initialValue:jt(n)}}function Wa(e,t){var n=jt(t.value),r=jt(t.defaultValue);n!=null&&(n=""+n,n!==e.value&&(e.value=n),t.defaultValue==null&&e.defaultValue!==n&&(e.defaultValue=n)),r!=null&&(e.defaultValue=""+r)}function Fs(e){var t=e.textContent;t===e._wrapperState.initialValue&&t!==""&&t!==null&&(e.value=t)}function Ha(e){switch(e){case"svg":return"http://www.w3.org/2000/svg";case"math":return"http://www.w3.org/1998/Math/MathML";default:return"http://www.w3.org/1999/xhtml"}}function mi(e,t){return e==null||e==="http://www.w3.org/1999/xhtml"?Ha(t):e==="http://www.w3.org/2000/svg"&&t==="foreignObject"?"http://www.w3.org/1999/xhtml":e}var br,Qa=function(e){return typeof MSApp<"u"&&MSApp.execUnsafeLocalFunction?function(t,n,r,l){MSApp.execUnsafeLocalFunction(function(){return e(t,n,r,l)})}:e}(function(e,t){if(e.namespaceURI!=="http://www.w3.org/2000/svg"||"innerHTML"in e)e.innerHTML=t;else{for(br=br||document.createElement("div"),br.innerHTML="<svg>"+t.valueOf().toString()+"</svg>",t=br.firstChild;e.firstChild;)e.removeChild(e.firstChild);for(;t.firstChild;)e.appendChild(t.firstChild)}});function mr(e,t){if(t){var n=e.firstChild;if(n&&n===e.lastChild&&n.nodeType===3){n.nodeValue=t;return}}e.textContent=t}var lr={animationIterationCount:!0,aspectRatio:!0,borderImageOutset:!0,borderImageSlice:!0,borderImageWidth:!0,boxFlex:!0,boxFlexGroup:!0,boxOrdinalGroup:!0,columnCount:!0,columns:!0,flex:!0,flexGrow:!0,flexPositive:!0,flexShrink:!0,flexNegative:!0,flexOrder:!0,gridArea:!0,gridRow:!0,gridRowEnd:!0,gridRowSpan:!0,gridRowStart:!0,gridColumn:!0,gridColumnEnd:!0,gridColumnSpan:!0,gridColumnStart:!0,fontWeight:!0,lineClamp:!0,lineHeight:!0,opacity:!0,order:!0,orphans:!0,tabSize:!0,widows:!0,zIndex:!0,zoom:!0,fillOpacity:!0,floodOpacity:!0,stopOpacity:!0,strokeDasharray:!0,strokeDashoffset:!0,strokeMiterlimit:!0,strokeOpacity:!0,strokeWidth:!0},Ff=["Webkit","ms","Moz","O"];Object.keys(lr).forEach(function(e){Ff.forEach(function(t){t=t+e.charAt(0).toUpperCase()+e.substring(1),lr[t]=lr[e]})});function Ka(e,t,n){return t==null||typeof t=="boolean"||t===""?"":n||typeof t!="number"||t===0||lr.hasOwnProperty(e)&&lr[e]?(""+t).trim():t+"px"}function Ya(e,t){e=e.style;for(var n in t)if(t.hasOwnProperty(n)){var r=n.indexOf("--")===0,l=Ka(n,t[n],r);n==="float"&&(n="cssFloat"),r?e.setProperty(n,l):e[n]=l}}var Df=b({menuitem:!0},{area:!0,base:!0,br:!0,col:!0,embed:!0,hr:!0,img:!0,input:!0,keygen:!0,link:!0,meta:!0,param:!0,source:!0,track:!0,wbr:!0});function hi(e,t){if(t){if(Df[e]&&(t.children!=null||t.dangerouslySetInnerHTML!=null))throw Error(C(137,e));if(t.dangerouslySetInnerHTML!=null){if(t.children!=null)throw Error(C(60));if(typeof t.dangerouslySetInnerHTML!="object"||!("__html"in t.dangerouslySetInnerHTML))throw Error(C(61))}if(t.style!=null&&typeof t.style!="object")throw Error(C(62))}}function vi(e,t){if(e.indexOf("-")===-1)return typeof t.is=="string";switch(e){case"annotation-xml":case"color-profile":case"font-face":case"font-face-src":case"font-face-uri":case"font-face-format":case"font-face-name":case"missing-glyph":return!1;default:return!0}}var gi=null;function ru(e){return e=e.target||e.srcElement||window,e.correspondingUseElement&&(e=e.correspondingUseElement),e.nodeType===3?e.parentNode:e}var yi=null,Cn=null,_n=null;function Ds(e){if(e=Or(e)){if(typeof yi!="function")throw Error(C(280));var t=e.stateNode;t&&(t=eo(t),yi(e.stateNode,e.type,t))}}function Ga(e){Cn?_n?_n.push(e):_n=[e]:Cn=e}function Xa(){if(Cn){var e=Cn,t=_n;if(_n=Cn=null,Ds(e),t)for(e=0;e<t.length;e++)Ds(t[e])}}function Za(e,t){return e(t)}function Ja(){}var Bo=!1;function qa(e,t,n){if(Bo)return e(t,n);Bo=!0;try{return Za(e,t,n)}finally{Bo=!1,(Cn!==null||_n!==null)&&(Ja(),Xa())}}function hr(e,t){var n=e.stateNode;if(n===null)return null;var r=eo(n);if(r===null)return null;n=r[t];e:switch(t){case"onClick":case"onClickCapture":case"onDoubleClick":case"onDoubleClickCapture":case"onMouseDown":case"onMouseDownCapture":case"onMouseMove":case"onMouseMoveCapture":case"onMouseUp":case"onMouseUpCapture":case"onMouseEnter":(r=!r.disabled)||(e=e.type,r=!(e==="button"||e==="input"||e==="select"||e==="textarea")),e=!r;break e;default:e=!1}if(e)return null;if(n&&typeof n!="function")throw Error(C(231,t,typeof n));return n}var wi=!1;if(mt)try{an={},Object.defineProperty(an,"passive",{get:function(){wi=!0}}),window.addEventListener("test",an,an),window.removeEventListener("test",an,an)}catch{wi=!1}var an;function jf(e,t,n,r,l,o,i,s,a){var f=Array.prototype.slice.call(arguments,3);try{t.apply(n,f)}catch(y){this.onError(y)}}var or=!1,Ll=null,Nl=!1,xi=null,Uf={onError:function(e){or=!0,Ll=e}};function Bf(e,t,n,r,l,o,i,s,a){or=!1,Ll=null,jf.apply(Uf,arguments)}function Vf(e,t,n,r,l,o,i,s,a){if(Bf.apply(this,arguments),or){if(or){var f=Ll;or=!1,Ll=null}else throw Error(C(198));Nl||(Nl=!0,xi=f)}}function rn(e){var t=e,n=e;if(e.alternate)for(;t.return;)t=t.return;else{e=t;do t=e,t.flags&4098&&(n=t.return),e=t.return;while(e)}return t.tag===3?n:null}function ba(e){if(e.tag===13){var t=e.memoizedState;if(t===null&&(e=e.alternate,e!==null&&(t=e.memoizedState)),t!==null)return t.dehydrated}return null}function js(e){if(rn(e)!==e)throw Error(C(188))}function $f(e){var t=e.alternate;if(!t){if(t=rn(e),t===null)throw Error(C(188));return t!==e?null:e}for(var n=e,r=t;;){var l=n.return;if(l===null)break;var o=l.alternate;if(o===null){if(r=l.return,r!==null){n=r;continue}break}if(l.child===o.child){for(o=l.child;o;){if(o===n)return js(l),e;if(o===r)return js(l),t;o=o.sibling}throw Error(C(188))}if(n.return!==r.return)n=l,r=o;else{for(var i=!1,s=l.child;s;){if(s===n){i=!0,n=l,r=o;break}if(s===r){i=!0,r=l,n=o;break}s=s.sibling}if(!i){for(s=o.child;s;){if(s===n){i=!0,n=o,r=l;break}if(s===r){i=!0,r=o,n=l;break}s=s.sibling}if(!i)throw Error(C(189))}}if(n.alternate!==r)throw Error(C(190))}if(n.tag!==3)throw Error(C(188));return n.stateNode.current===n?e:t}function ec(e){return e=$f(e),e!==null?tc(e):null}function tc(e){if(e.tag===5||e.tag===6)return e;for(e=e.child;e!==null;){var t=tc(e);if(t!==null)return t;e=e.sibling}return null}var nc=Oe.unstable_scheduleCallback,Us=Oe.unstable_cancelCallback,Wf=Oe.unstable_shouldYield,Hf=Oe.unstable_requestPaint,te=Oe.unstable_now,Qf=Oe.unstable_getCurrentPriorityLevel,lu=Oe.unstable_ImmediatePriority,rc=Oe.unstable_UserBlockingPriority,Pl=Oe.unstable_NormalPriority,Kf=Oe.unstable_LowPriority,lc=Oe.unstable_IdlePriority,Zl=null,lt=null;function Yf(e){if(lt&&typeof lt.onCommitFiberRoot=="function")try{lt.onCommitFiberRoot(Zl,e,void 0,(e.current.flags&128)===128)}catch{}}var Xe=Math.clz32?Math.clz32:Zf,Gf=Math.log,Xf=Math.LN2;function Zf(e){return e>>>=0,e===0?32:31-(Gf(e)/Xf|0)|0}var el=64,tl=4194304;function nr(e){switch(e&-e){case 1:return 1;case 2:return 2;case 4:return 4;case 8:return 8;case 16:return 16;case 32:return 32;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return e&4194240;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return e&130023424;case 134217728:return 134217728;case 268435456:return 268435456;case 536870912:return 536870912;case 1073741824:return 1073741824;default:return e}}function Tl(e,t){var n=e.pendingLanes;if(n===0)return 0;var r=0,l=e.suspendedLanes,o=e.pingedLanes,i=n&268435455;if(i!==0){var s=i&~l;s!==0?r=nr(s):(o&=i,o!==0&&(r=nr(o)))}else i=n&~l,i!==0?r=nr(i):o!==0&&(r=nr(o));if(r===0)return 0;if(t!==0&&t!==r&&!(t&l)&&(l=r&-r,o=t&-t,l>=o||l===16&&(o&4194240)!==0))return t;if(r&4&&(r|=n&16),t=e.entangledLanes,t!==0)for(e=e.entanglements,t&=r;0<t;)n=31-Xe(t),l=1<<n,r|=e[n],t&=~l;return r}function Jf(e,t){switch(e){case 1:case 2:case 4:return t+250;case 8:case 16:case 32:case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return t+5e3;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return-1;case 134217728:case 268435456:case 536870912:case 1073741824:return-1;default:return-1}}function qf(e,t){for(var n=e.suspendedLanes,r=e.pingedLanes,l=e.expirationTimes,o=e.pendingLanes;0<o;){var i=31-Xe(o),s=1<<i,a=l[i];a===-1?(!(s&n)||s&r)&&(l[i]=Jf(s,t)):a<=t&&(e.expiredLanes|=s),o&=~s}}function ki(e){return e=e.pendingLanes&-1073741825,e!==0?e:e&1073741824?1073741824:0}function oc(){var e=el;return el<<=1,!(el&4194240)&&(el=64),e}function Vo(e){for(var t=[],n=0;31>n;n++)t.push(e);return t}function Tr(e,t,n){e.pendingLanes|=t,t!==536870912&&(e.suspendedLanes=0,e.pingedLanes=0),e=e.eventTimes,t=31-Xe(t),e[t]=n}function bf(e,t){var n=e.pendingLanes&~t;e.pendingLanes=t,e.suspendedLanes=0,e.pingedLanes=0,e.expiredLanes&=t,e.mutableReadLanes&=t,e.entangledLanes&=t,t=e.entanglements;var r=e.eventTimes;for(e=e.expirationTimes;0<n;){var l=31-Xe(n),o=1<<l;t[l]=0,r[l]=-1,e[l]=-1,n&=~o}}function ou(e,t){var n=e.entangledLanes|=t;for(e=e.entanglements;n;){var r=31-Xe(n),l=1<<r;l&t|e[r]&t&&(e[r]|=t),n&=~l}}var Q=0;function ic(e){return e&=-e,1<e?4<e?e&268435455?16:536870912:4:1}var uc,iu,sc,ac,cc,Si=!1,nl=[],Tt=null,Rt=null,Ot=null,vr=new Map,gr=new Map,zt=[],ep="mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset submit".split(" ");function Bs(e,t){switch(e){case"focusin":case"focusout":Tt=null;break;case"dragenter":case"dragleave":Rt=null;break;case"mouseover":case"mouseout":Ot=null;break;case"pointerover":case"pointerout":vr.delete(t.pointerId);break;case"gotpointercapture":case"lostpointercapture":gr.delete(t.pointerId)}}function Yn(e,t,n,r,l,o){return e===null||e.nativeEvent!==o?(e={blockedOn:t,domEventName:n,eventSystemFlags:r,nativeEvent:o,targetContainers:[l]},t!==null&&(t=Or(t),t!==null&&iu(t)),e):(e.eventSystemFlags|=r,t=e.targetContainers,l!==null&&t.indexOf(l)===-1&&t.push(l),e)}function tp(e,t,n,r,l){switch(t){case"focusin":return Tt=Yn(Tt,e,t,n,r,l),!0;case"dragenter":return Rt=Yn(Rt,e,t,n,r,l),!0;case"mouseover":return Ot=Yn(Ot,e,t,n,r,l),!0;case"pointerover":var o=l.pointerId;return vr.set(o,Yn(vr.get(o)||null,e,t,n,r,l)),!0;case"gotpointercapture":return o=l.pointerId,gr.set(o,Yn(gr.get(o)||null,e,t,n,r,l)),!0}return!1}function dc(e){var t=Kt(e.target);if(t!==null){var n=rn(t);if(n!==null){if(t=n.tag,t===13){if(t=ba(n),t!==null){e.blockedOn=t,cc(e.priority,function(){sc(n)});return}}else if(t===3&&n.stateNode.current.memoizedState.isDehydrated){e.blockedOn=n.tag===3?n.stateNode.containerInfo:null;return}}}e.blockedOn=null}function vl(e){if(e.blockedOn!==null)return!1;for(var t=e.targetContainers;0<t.length;){var n=Ei(e.domEventName,e.eventSystemFlags,t[0],e.nativeEvent);if(n===null){n=e.nativeEvent;var r=new n.constructor(n.type,n);gi=r,n.target.dispatchEvent(r),gi=null}else return t=Or(n),t!==null&&iu(t),e.blockedOn=n,!1;t.shift()}return!0}function Vs(e,t,n){vl(e)&&n.delete(t)}function np(){Si=!1,Tt!==null&&vl(Tt)&&(Tt=null),Rt!==null&&vl(Rt)&&(Rt=null),Ot!==null&&vl(Ot)&&(Ot=null),vr.forEach(Vs),gr.forEach(Vs)}function Gn(e,t){e.blockedOn===t&&(e.blockedOn=null,Si||(Si=!0,Oe.unstable_scheduleCallback(Oe.unstable_NormalPriority,np)))}function yr(e){function t(l){return Gn(l,e)}if(0<nl.length){Gn(nl[0],e);for(var n=1;n<nl.length;n++){var r=nl[n];r.blockedOn===e&&(r.blockedOn=null)}}for(Tt!==null&&Gn(Tt,e),Rt!==null&&Gn(Rt,e),Ot!==null&&Gn(Ot,e),vr.forEach(t),gr.forEach(t),n=0;n<zt.length;n++)r=zt[n],r.blockedOn===e&&(r.blockedOn=null);for(;0<zt.length&&(n=zt[0],n.blockedOn===null);)dc(n),n.blockedOn===null&&zt.shift()}var zn=yt.ReactCurrentBatchConfig,Rl=!0;function rp(e,t,n,r){var l=Q,o=zn.transition;zn.transition=null;try{Q=1,uu(e,t,n,r)}finally{Q=l,zn.transition=o}}function lp(e,t,n,r){var l=Q,o=zn.transition;zn.transition=null;try{Q=4,uu(e,t,n,r)}finally{Q=l,zn.transition=o}}function uu(e,t,n,r){if(Rl){var l=Ei(e,t,n,r);if(l===null)Go(e,t,r,Ol,n),Bs(e,r);else if(tp(l,e,t,n,r))r.stopPropagation();else if(Bs(e,r),t&4&&-1<ep.indexOf(e)){for(;l!==null;){var o=Or(l);if(o!==null&&uc(o),o=Ei(e,t,n,r),o===null&&Go(e,t,r,Ol,n),o===l)break;l=o}l!==null&&r.stopPropagation()}else Go(e,t,r,null,n)}}var Ol=null;function Ei(e,t,n,r){if(Ol=null,e=ru(r),e=Kt(e),e!==null)if(t=rn(e),t===null)e=null;else if(n=t.tag,n===13){if(e=ba(t),e!==null)return e;e=null}else if(n===3){if(t.stateNode.current.memoizedState.isDehydrated)return t.tag===3?t.stateNode.containerInfo:null;e=null}else t!==e&&(e=null);return Ol=e,null}function fc(e){switch(e){case"cancel":case"click":case"close":case"contextmenu":case"copy":case"cut":case"auxclick":case"dblclick":case"dragend":case"dragstart":case"drop":case"focusin":case"focusout":case"input":case"invalid":case"keydown":case"keypress":case"keyup":case"mousedown":case"mouseup":case"paste":case"pause":case"play":case"pointercancel":case"pointerdown":case"pointerup":case"ratechange":case"reset":case"resize":case"seeked":case"submit":case"touchcancel":case"touchend":case"touchstart":case"volumechange":case"change":case"selectionchange":case"textInput":case"compositionstart":case"compositionend":case"compositionupdate":case"beforeblur":case"afterblur":case"beforeinput":case"blur":case"fullscreenchange":case"focus":case"hashchange":case"popstate":case"select":case"selectstart":return 1;case"drag":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"mousemove":case"mouseout":case"mouseover":case"pointermove":case"pointerout":case"pointerover":case"scroll":case"toggle":case"touchmove":case"wheel":case"mouseenter":case"mouseleave":case"pointerenter":case"pointerleave":return 4;case"message":switch(Qf()){case lu:return 1;case rc:return 4;case Pl:case Kf:return 16;case lc:return 536870912;default:return 16}default:return 16}}var Nt=null,su=null,gl=null;function pc(){if(gl)return gl;var e,t=su,n=t.length,r,l="value"in Nt?Nt.value:Nt.textContent,o=l.length;for(e=0;e<n&&t[e]===l[e];e++);var i=n-e;for(r=1;r<=i&&t[n-r]===l[o-r];r++);return gl=l.slice(e,1<r?1-r:void 0)}function yl(e){var t=e.keyCode;return"charCode"in e?(e=e.charCode,e===0&&t===13&&(e=13)):e=t,e===10&&(e=13),32<=e||e===13?e:0}function rl(){return!0}function $s(){return!1}function Ie(e){function t(n,r,l,o,i){this._reactName=n,this._targetInst=l,this.type=r,this.nativeEvent=o,this.target=i,this.currentTarget=null;for(var s in e)e.hasOwnProperty(s)&&(n=e[s],this[s]=n?n(o):o[s]);return this.isDefaultPrevented=(o.defaultPrevented!=null?o.defaultPrevented:o.returnValue===!1)?rl:$s,this.isPropagationStopped=$s,this}return b(t.prototype,{preventDefault:function(){this.defaultPrevented=!0;var n=this.nativeEvent;n&&(n.preventDefault?n.preventDefault():typeof n.returnValue!="unknown"&&(n.returnValue=!1),this.isDefaultPrevented=rl)},stopPropagation:function(){var n=this.nativeEvent;n&&(n.stopPropagation?n.stopPropagation():typeof n.cancelBubble!="unknown"&&(n.cancelBubble=!0),this.isPropagationStopped=rl)},persist:function(){},isPersistent:rl}),t}var Fn={eventPhase:0,bubbles:0,cancelable:0,timeStamp:function(e){return e.timeStamp||Date.now()},defaultPrevented:0,isTrusted:0},au=Ie(Fn),Rr=b({},Fn,{view:0,detail:0}),op=Ie(Rr),$o,Wo,Xn,Jl=b({},Rr,{screenX:0,screenY:0,clientX:0,clientY:0,pageX:0,pageY:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,getModifierState:cu,button:0,buttons:0,relatedTarget:function(e){return e.relatedTarget===void 0?e.fromElement===e.srcElement?e.toElement:e.fromElement:e.relatedTarget},movementX:function(e){return"movementX"in e?e.movementX:(e!==Xn&&(Xn&&e.type==="mousemove"?($o=e.screenX-Xn.screenX,Wo=e.screenY-Xn.screenY):Wo=$o=0,Xn=e),$o)},movementY:function(e){return"movementY"in e?e.movementY:Wo}}),Ws=Ie(Jl),ip=b({},Jl,{dataTransfer:0}),up=Ie(ip),sp=b({},Rr,{relatedTarget:0}),Ho=Ie(sp),ap=b({},Fn,{animationName:0,elapsedTime:0,pseudoElement:0}),cp=Ie(ap),dp=b({},Fn,{clipboardData:function(e){return"clipboardData"in e?e.clipboardData:window.clipboardData}}),fp=Ie(dp),pp=b({},Fn,{data:0}),Hs=Ie(pp),mp={Esc:"Escape",Spacebar:" ",Left:"ArrowLeft",Up:"ArrowUp",Right:"ArrowRight",Down:"ArrowDown",Del:"Delete",Win:"OS",Menu:"ContextMenu",Apps:"ContextMenu",Scroll:"ScrollLock",MozPrintableKey:"Unidentified"},hp={8:"Backspace",9:"Tab",12:"Clear",13:"Enter",16:"Shift",17:"Control",18:"Alt",19:"Pause",20:"CapsLock",27:"Escape",32:" ",33:"PageUp",34:"PageDown",35:"End",36:"Home",37:"ArrowLeft",38:"ArrowUp",39:"ArrowRight",40:"ArrowDown",45:"Insert",46:"Delete",112:"F1",113:"F2",114:"F3",115:"F4",116:"F5",117:"F6",118:"F7",119:"F8",120:"F9",121:"F10",122:"F11",123:"F12",144:"NumLock",145:"ScrollLock",224:"Meta"},vp={Alt:"altKey",Control:"ctrlKey",Meta:"metaKey",Shift:"shiftKey"};function gp(e){var t=this.nativeEvent;return t.getModifierState?t.getModifierState(e):(e=vp[e])?!!t[e]:!1}function cu(){return gp}var yp=b({},Rr,{key:function(e){if(e.key){var t=mp[e.key]||e.key;if(t!=="Unidentified")return t}return e.type==="keypress"?(e=yl(e),e===13?"Enter":String.fromCharCode(e)):e.type==="keydown"||e.type==="keyup"?hp[e.keyCode]||"Unidentified":""},code:0,location:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,repeat:0,locale:0,getModifierState:cu,charCode:function(e){return e.type==="keypress"?yl(e):0},keyCode:function(e){return e.type==="keydown"||e.type==="keyup"?e.keyCode:0},which:function(e){return e.type==="keypress"?yl(e):e.type==="keydown"||e.type==="keyup"?e.keyCode:0}}),wp=Ie(yp),xp=b({},Jl,{pointerId:0,width:0,height:0,pressure:0,tangentialPressure:0,tiltX:0,tiltY:0,twist:0,pointerType:0,isPrimary:0}),Qs=Ie(xp),kp=b({},Rr,{touches:0,targetTouches:0,changedTouches:0,altKey:0,metaKey:0,ctrlKey:0,shiftKey:0,getModifierState:cu}),Sp=Ie(kp),Ep=b({},Fn,{propertyName:0,elapsedTime:0,pseudoElement:0}),Cp=Ie(Ep),_p=b({},Jl,{deltaX:function(e){return"deltaX"in e?e.deltaX:"wheelDeltaX"in e?-e.wheelDeltaX:0},deltaY:function(e){return"deltaY"in e?e.deltaY:"wheelDeltaY"in e?-e.wheelDeltaY:"wheelDelta"in e?-e.wheelDelta:0},deltaZ:0,deltaMode:0}),zp=Ie(_p),Lp=[9,13,27,32],du=mt&&"CompositionEvent"in window,ir=null;mt&&"documentMode"in document&&(ir=document.documentMode);var Np=mt&&"TextEvent"in window&&!ir,mc=mt&&(!du||ir&&8<ir&&11>=ir),Ks=" ",Ys=!1;function hc(e,t){switch(e){case"keyup":return Lp.indexOf(t.keyCode)!==-1;case"keydown":return t.keyCode!==229;case"keypress":case"mousedown":case"focusout":return!0;default:return!1}}function vc(e){return e=e.detail,typeof e=="object"&&"data"in e?e.data:null}var pn=!1;function Pp(e,t){switch(e){case"compositionend":return vc(t);case"keypress":return t.which!==32?null:(Ys=!0,Ks);case"textInput":return e=t.data,e===Ks&&Ys?null:e;default:return null}}function Tp(e,t){if(pn)return e==="compositionend"||!du&&hc(e,t)?(e=pc(),gl=su=Nt=null,pn=!1,e):null;switch(e){case"paste":return null;case"keypress":if(!(t.ctrlKey||t.altKey||t.metaKey)||t.ctrlKey&&t.altKey){if(t.char&&1<t.char.length)return t.char;if(t.which)return String.fromCharCode(t.which)}return null;case"compositionend":return mc&&t.locale!=="ko"?null:t.data;default:return null}}var Rp={color:!0,date:!0,datetime:!0,"datetime-local":!0,email:!0,month:!0,number:!0,password:!0,range:!0,search:!0,tel:!0,text:!0,time:!0,url:!0,week:!0};function Gs(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t==="input"?!!Rp[e.type]:t==="textarea"}function gc(e,t,n,r){Ga(r),t=Il(t,"onChange"),0<t.length&&(n=new au("onChange","change",null,n,r),e.push({event:n,listeners:t}))}var ur=null,wr=null;function Op(e){Nc(e,0)}function ql(e){var t=vn(e);if(Va(t))return e}function Ip(e,t){if(e==="change")return t}var yc=!1;mt&&(mt?(ol="oninput"in document,ol||(Qo=document.createElement("div"),Qo.setAttribute("oninput","return;"),ol=typeof Qo.oninput=="function"),ll=ol):ll=!1,yc=ll&&(!document.documentMode||9<document.documentMode));var ll,ol,Qo;function Xs(){ur&&(ur.detachEvent("onpropertychange",wc),wr=ur=null)}function wc(e){if(e.propertyName==="value"&&ql(wr)){var t=[];gc(t,wr,e,ru(e)),qa(Op,t)}}function Ap(e,t,n){e==="focusin"?(Xs(),ur=t,wr=n,ur.attachEvent("onpropertychange",wc)):e==="focusout"&&Xs()}function Mp(e){if(e==="selectionchange"||e==="keyup"||e==="keydown")return ql(wr)}function Fp(e,t){if(e==="click")return ql(t)}function Dp(e,t){if(e==="input"||e==="change")return ql(t)}function jp(e,t){return e===t&&(e!==0||1/e===1/t)||e!==e&&t!==t}var Je=typeof Object.is=="function"?Object.is:jp;function xr(e,t){if(Je(e,t))return!0;if(typeof e!="object"||e===null||typeof t!="object"||t===null)return!1;var n=Object.keys(e),r=Object.keys(t);if(n.length!==r.length)return!1;for(r=0;r<n.length;r++){var l=n[r];if(!oi.call(t,l)||!Je(e[l],t[l]))return!1}return!0}function Zs(e){for(;e&&e.firstChild;)e=e.firstChild;return e}function Js(e,t){var n=Zs(e);e=0;for(var r;n;){if(n.nodeType===3){if(r=e+n.textContent.length,e<=t&&r>=t)return{node:n,offset:t-e};e=r}e:{for(;n;){if(n.nextSibling){n=n.nextSibling;break e}n=n.parentNode}n=void 0}n=Zs(n)}}function xc(e,t){return e&&t?e===t?!0:e&&e.nodeType===3?!1:t&&t.nodeType===3?xc(e,t.parentNode):"contains"in e?e.contains(t):e.compareDocumentPosition?!!(e.compareDocumentPosition(t)&16):!1:!1}function kc(){for(var e=window,t=zl();t instanceof e.HTMLIFrameElement;){try{var n=typeof t.contentWindow.location.href=="string"}catch{n=!1}if(n)e=t.contentWindow;else break;t=zl(e.document)}return t}function fu(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t&&(t==="input"&&(e.type==="text"||e.type==="search"||e.type==="tel"||e.type==="url"||e.type==="password")||t==="textarea"||e.contentEditable==="true")}function Up(e){var t=kc(),n=e.focusedElem,r=e.selectionRange;if(t!==n&&n&&n.ownerDocument&&xc(n.ownerDocument.documentElement,n)){if(r!==null&&fu(n)){if(t=r.start,e=r.end,e===void 0&&(e=t),"selectionStart"in n)n.selectionStart=t,n.selectionEnd=Math.min(e,n.value.length);else if(e=(t=n.ownerDocument||document)&&t.defaultView||window,e.getSelection){e=e.getSelection();var l=n.textContent.length,o=Math.min(r.start,l);r=r.end===void 0?o:Math.min(r.end,l),!e.extend&&o>r&&(l=r,r=o,o=l),l=Js(n,o);var i=Js(n,r);l&&i&&(e.rangeCount!==1||e.anchorNode!==l.node||e.anchorOffset!==l.offset||e.focusNode!==i.node||e.focusOffset!==i.offset)&&(t=t.createRange(),t.setStart(l.node,l.offset),e.removeAllRanges(),o>r?(e.addRange(t),e.extend(i.node,i.offset)):(t.setEnd(i.node,i.offset),e.addRange(t)))}}for(t=[],e=n;e=e.parentNode;)e.nodeType===1&&t.push({element:e,left:e.scrollLeft,top:e.scrollTop});for(typeof n.focus=="function"&&n.focus(),n=0;n<t.length;n++)e=t[n],e.element.scrollLeft=e.left,e.element.scrollTop=e.top}}var Bp=mt&&"documentMode"in document&&11>=document.documentMode,mn=null,Ci=null,sr=null,_i=!1;function qs(e,t,n){var r=n.window===n?n.document:n.nodeType===9?n:n.ownerDocument;_i||mn==null||mn!==zl(r)||(r=mn,"selectionStart"in r&&fu(r)?r={start:r.selectionStart,end:r.selectionEnd}:(r=(r.ownerDocument&&r.ownerDocument.defaultView||window).getSelection(),r={anchorNode:r.anchorNode,anchorOffset:r.anchorOffset,focusNode:r.focusNode,focusOffset:r.focusOffset}),sr&&xr(sr,r)||(sr=r,r=Il(Ci,"onSelect"),0<r.length&&(t=new au("onSelect","select",null,t,n),e.push({event:t,listeners:r}),t.target=mn)))}function il(e,t){var n={};return n[e.toLowerCase()]=t.toLowerCase(),n["Webkit"+e]="webkit"+t,n["Moz"+e]="moz"+t,n}var hn={animationend:il("Animation","AnimationEnd"),animationiteration:il("Animation","AnimationIteration"),animationstart:il("Animation","AnimationStart"),transitionend:il("Transition","TransitionEnd")},Ko={},Sc={};mt&&(Sc=document.createElement("div").style,"AnimationEvent"in window||(delete hn.animationend.animation,delete hn.animationiteration.animation,delete hn.animationstart.animation),"TransitionEvent"in window||delete hn.transitionend.transition);function bl(e){if(Ko[e])return Ko[e];if(!hn[e])return e;var t=hn[e],n;for(n in t)if(t.hasOwnProperty(n)&&n in Sc)return Ko[e]=t[n];return e}var Ec=bl("animationend"),Cc=bl("animationiteration"),_c=bl("animationstart"),zc=bl("transitionend"),Lc=new Map,bs="abort auxClick cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll toggle touchMove waiting wheel".split(" ");function Bt(e,t){Lc.set(e,t),nn(t,[e])}for(ul=0;ul<bs.length;ul++)sl=bs[ul],ea=sl.toLowerCase(),ta=sl[0].toUpperCase()+sl.slice(1),Bt(ea,"on"+ta);var sl,ea,ta,ul;Bt(Ec,"onAnimationEnd");Bt(Cc,"onAnimationIteration");Bt(_c,"onAnimationStart");Bt("dblclick","onDoubleClick");Bt("focusin","onFocus");Bt("focusout","onBlur");Bt(zc,"onTransitionEnd");Pn("onMouseEnter",["mouseout","mouseover"]);Pn("onMouseLeave",["mouseout","mouseover"]);Pn("onPointerEnter",["pointerout","pointerover"]);Pn("onPointerLeave",["pointerout","pointerover"]);nn("onChange","change click focusin focusout input keydown keyup selectionchange".split(" "));nn("onSelect","focusout contextmenu dragend focusin keydown keyup mousedown mouseup selectionchange".split(" "));nn("onBeforeInput",["compositionend","keypress","textInput","paste"]);nn("onCompositionEnd","compositionend focusout keydown keypress keyup mousedown".split(" "));nn("onCompositionStart","compositionstart focusout keydown keypress keyup mousedown".split(" "));nn("onCompositionUpdate","compositionupdate focusout keydown keypress keyup mousedown".split(" "));var rr="abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting".split(" "),Vp=new Set("cancel close invalid load scroll toggle".split(" ").concat(rr));function na(e,t,n){var r=e.type||"unknown-event";e.currentTarget=n,Vf(r,t,void 0,e),e.currentTarget=null}function Nc(e,t){t=(t&4)!==0;for(var n=0;n<e.length;n++){var r=e[n],l=r.event;r=r.listeners;e:{var o=void 0;if(t)for(var i=r.length-1;0<=i;i--){var s=r[i],a=s.instance,f=s.currentTarget;if(s=s.listener,a!==o&&l.isPropagationStopped())break e;na(l,s,f),o=a}else for(i=0;i<r.length;i++){if(s=r[i],a=s.instance,f=s.currentTarget,s=s.listener,a!==o&&l.isPropagationStopped())break e;na(l,s,f),o=a}}}if(Nl)throw e=xi,Nl=!1,xi=null,e}function G(e,t){var n=t[Ti];n===void 0&&(n=t[Ti]=new Set);var r=e+"__bubble";n.has(r)||(Pc(t,e,2,!1),n.add(r))}function Yo(e,t,n){var r=0;t&&(r|=4),Pc(n,e,r,t)}var al="_reactListening"+Math.random().toString(36).slice(2);function kr(e){if(!e[al]){e[al]=!0,Fa.forEach(function(n){n!=="selectionchange"&&(Vp.has(n)||Yo(n,!1,e),Yo(n,!0,e))});var t=e.nodeType===9?e:e.ownerDocument;t===null||t[al]||(t[al]=!0,Yo("selectionchange",!1,t))}}function Pc(e,t,n,r){switch(fc(t)){case 1:var l=rp;break;case 4:l=lp;break;default:l=uu}n=l.bind(null,t,n,e),l=void 0,!wi||t!=="touchstart"&&t!=="touchmove"&&t!=="wheel"||(l=!0),r?l!==void 0?e.addEventListener(t,n,{capture:!0,passive:l}):e.addEventListener(t,n,!0):l!==void 0?e.addEventListener(t,n,{passive:l}):e.addEventListener(t,n,!1)}function Go(e,t,n,r,l){var o=r;if(!(t&1)&&!(t&2)&&r!==null)e:for(;;){if(r===null)return;var i=r.tag;if(i===3||i===4){var s=r.stateNode.containerInfo;if(s===l||s.nodeType===8&&s.parentNode===l)break;if(i===4)for(i=r.return;i!==null;){var a=i.tag;if((a===3||a===4)&&(a=i.stateNode.containerInfo,a===l||a.nodeType===8&&a.parentNode===l))return;i=i.return}for(;s!==null;){if(i=Kt(s),i===null)return;if(a=i.tag,a===5||a===6){r=o=i;continue e}s=s.parentNode}}r=r.return}qa(function(){var f=o,y=ru(n),g=[];e:{var w=Lc.get(e);if(w!==void 0){var L=au,E=e;switch(e){case"keypress":if(yl(n)===0)break e;case"keydown":case"keyup":L=wp;break;case"focusin":E="focus",L=Ho;break;case"focusout":E="blur",L=Ho;break;case"beforeblur":case"afterblur":L=Ho;break;case"click":if(n.button===2)break e;case"auxclick":case"dblclick":case"mousedown":case"mousemove":case"mouseup":case"mouseout":case"mouseover":case"contextmenu":L=Ws;break;case"drag":case"dragend":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"dragstart":case"drop":L=up;break;case"touchcancel":case"touchend":case"touchmove":case"touchstart":L=Sp;break;case Ec:case Cc:case _c:L=cp;break;case zc:L=Cp;break;case"scroll":L=op;break;case"wheel":L=zp;break;case"copy":case"cut":case"paste":L=fp;break;case"gotpointercapture":case"lostpointercapture":case"pointercancel":case"pointerdown":case"pointermove":case"pointerout":case"pointerover":case"pointerup":L=Qs}var z=(t&4)!==0,M=!z&&e==="scroll",p=z?w!==null?w+"Capture":null:w;z=[];for(var c=f,m;c!==null;){m=c;var S=m.stateNode;if(m.tag===5&&S!==null&&(m=S,p!==null&&(S=hr(c,p),S!=null&&z.push(Sr(c,S,m)))),M)break;c=c.return}0<z.length&&(w=new L(w,E,null,n,y),g.push({event:w,listeners:z}))}}if(!(t&7)){e:{if(w=e==="mouseover"||e==="pointerover",L=e==="mouseout"||e==="pointerout",w&&n!==gi&&(E=n.relatedTarget||n.fromElement)&&(Kt(E)||E[ht]))break e;if((L||w)&&(w=y.window===y?y:(w=y.ownerDocument)?w.defaultView||w.parentWindow:window,L?(E=n.relatedTarget||n.toElement,L=f,E=E?Kt(E):null,E!==null&&(M=rn(E),E!==M||E.tag!==5&&E.tag!==6)&&(E=null)):(L=null,E=f),L!==E)){if(z=Ws,S="onMouseLeave",p="onMouseEnter",c="mouse",(e==="pointerout"||e==="pointerover")&&(z=Qs,S="onPointerLeave",p="onPointerEnter",c="pointer"),M=L==null?w:vn(L),m=E==null?w:vn(E),w=new z(S,c+"leave",L,n,y),w.target=M,w.relatedTarget=m,S=null,Kt(y)===f&&(z=new z(p,c+"enter",E,n,y),z.target=m,z.relatedTarget=M,S=z),M=S,L&&E)t:{for(z=L,p=E,c=0,m=z;m;m=cn(m))c++;for(m=0,S=p;S;S=cn(S))m++;for(;0<c-m;)z=cn(z),c--;for(;0<m-c;)p=cn(p),m--;for(;c--;){if(z===p||p!==null&&z===p.alternate)break t;z=cn(z),p=cn(p)}z=null}else z=null;L!==null&&ra(g,w,L,z,!1),E!==null&&M!==null&&ra(g,M,E,z,!0)}}e:{if(w=f?vn(f):window,L=w.nodeName&&w.nodeName.toLowerCase(),L==="select"||L==="input"&&w.type==="file")var N=Ip;else if(Gs(w))if(yc)N=Dp;else{N=Mp;var R=Ap}else(L=w.nodeName)&&L.toLowerCase()==="input"&&(w.type==="checkbox"||w.type==="radio")&&(N=Fp);if(N&&(N=N(e,f))){gc(g,N,n,y);break e}R&&R(e,w,f),e==="focusout"&&(R=w._wrapperState)&&R.controlled&&w.type==="number"&&fi(w,"number",w.value)}switch(R=f?vn(f):window,e){case"focusin":(Gs(R)||R.contentEditable==="true")&&(mn=R,Ci=f,sr=null);break;case"focusout":sr=Ci=mn=null;break;case"mousedown":_i=!0;break;case"contextmenu":case"mouseup":case"dragend":_i=!1,qs(g,n,y);break;case"selectionchange":if(Bp)break;case"keydown":case"keyup":qs(g,n,y)}var I;if(du)e:{switch(e){case"compositionstart":var A="onCompositionStart";break e;case"compositionend":A="onCompositionEnd";break e;case"compositionupdate":A="onCompositionUpdate";break e}A=void 0}else pn?hc(e,n)&&(A="onCompositionEnd"):e==="keydown"&&n.keyCode===229&&(A="onCompositionStart");A&&(mc&&n.locale!=="ko"&&(pn||A!=="onCompositionStart"?A==="onCompositionEnd"&&pn&&(I=pc()):(Nt=y,su="value"in Nt?Nt.value:Nt.textContent,pn=!0)),R=Il(f,A),0<R.length&&(A=new Hs(A,e,null,n,y),g.push({event:A,listeners:R}),I?A.data=I:(I=vc(n),I!==null&&(A.data=I)))),(I=Np?Pp(e,n):Tp(e,n))&&(f=Il(f,"onBeforeInput"),0<f.length&&(y=new Hs("onBeforeInput","beforeinput",null,n,y),g.push({event:y,listeners:f}),y.data=I))}Nc(g,t)})}function Sr(e,t,n){return{instance:e,listener:t,currentTarget:n}}function Il(e,t){for(var n=t+"Capture",r=[];e!==null;){var l=e,o=l.stateNode;l.tag===5&&o!==null&&(l=o,o=hr(e,n),o!=null&&r.unshift(Sr(e,o,l)),o=hr(e,t),o!=null&&r.push(Sr(e,o,l))),e=e.return}return r}function cn(e){if(e===null)return null;do e=e.return;while(e&&e.tag!==5);return e||null}function ra(e,t,n,r,l){for(var o=t._reactName,i=[];n!==null&&n!==r;){var s=n,a=s.alternate,f=s.stateNode;if(a!==null&&a===r)break;s.tag===5&&f!==null&&(s=f,l?(a=hr(n,o),a!=null&&i.unshift(Sr(n,a,s))):l||(a=hr(n,o),a!=null&&i.push(Sr(n,a,s)))),n=n.return}i.length!==0&&e.push({event:t,listeners:i})}var $p=/\r\n?/g,Wp=/\u0000|\uFFFD/g;function la(e){return(typeof e=="string"?e:""+e).replace($p,`
`).replace(Wp,"")}function cl(e,t,n){if(t=la(t),la(e)!==t&&n)throw Error(C(425))}function Al(){}var zi=null,Li=null;function Ni(e,t){return e==="textarea"||e==="noscript"||typeof t.children=="string"||typeof t.children=="number"||typeof t.dangerouslySetInnerHTML=="object"&&t.dangerouslySetInnerHTML!==null&&t.dangerouslySetInnerHTML.__html!=null}var Pi=typeof setTimeout=="function"?setTimeout:void 0,Hp=typeof clearTimeout=="function"?clearTimeout:void 0,oa=typeof Promise=="function"?Promise:void 0,Qp=typeof queueMicrotask=="function"?queueMicrotask:typeof oa<"u"?function(e){return oa.resolve(null).then(e).catch(Kp)}:Pi;function Kp(e){setTimeout(function(){throw e})}function Xo(e,t){var n=t,r=0;do{var l=n.nextSibling;if(e.removeChild(n),l&&l.nodeType===8)if(n=l.data,n==="/$"){if(r===0){e.removeChild(l),yr(t);return}r--}else n!=="$"&&n!=="$?"&&n!=="$!"||r++;n=l}while(n);yr(t)}function It(e){for(;e!=null;e=e.nextSibling){var t=e.nodeType;if(t===1||t===3)break;if(t===8){if(t=e.data,t==="$"||t==="$!"||t==="$?")break;if(t==="/$")return null}}return e}function ia(e){e=e.previousSibling;for(var t=0;e;){if(e.nodeType===8){var n=e.data;if(n==="$"||n==="$!"||n==="$?"){if(t===0)return e;t--}else n==="/$"&&t++}e=e.previousSibling}return null}var Dn=Math.random().toString(36).slice(2),rt="__reactFiber$"+Dn,Er="__reactProps$"+Dn,ht="__reactContainer$"+Dn,Ti="__reactEvents$"+Dn,Yp="__reactListeners$"+Dn,Gp="__reactHandles$"+Dn;function Kt(e){var t=e[rt];if(t)return t;for(var n=e.parentNode;n;){if(t=n[ht]||n[rt]){if(n=t.alternate,t.child!==null||n!==null&&n.child!==null)for(e=ia(e);e!==null;){if(n=e[rt])return n;e=ia(e)}return t}e=n,n=e.parentNode}return null}function Or(e){return e=e[rt]||e[ht],!e||e.tag!==5&&e.tag!==6&&e.tag!==13&&e.tag!==3?null:e}function vn(e){if(e.tag===5||e.tag===6)return e.stateNode;throw Error(C(33))}function eo(e){return e[Er]||null}var Ri=[],gn=-1;function Vt(e){return{current:e}}function X(e){0>gn||(e.current=Ri[gn],Ri[gn]=null,gn--)}function Y(e,t){gn++,Ri[gn]=e.current,e.current=t}var Ut={},ge=Vt(Ut),_e=Vt(!1),Jt=Ut;function Tn(e,t){var n=e.type.contextTypes;if(!n)return Ut;var r=e.stateNode;if(r&&r.__reactInternalMemoizedUnmaskedChildContext===t)return r.__reactInternalMemoizedMaskedChildContext;var l={},o;for(o in n)l[o]=t[o];return r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=t,e.__reactInternalMemoizedMaskedChildContext=l),l}function ze(e){return e=e.childContextTypes,e!=null}function Ml(){X(_e),X(ge)}function ua(e,t,n){if(ge.current!==Ut)throw Error(C(168));Y(ge,t),Y(_e,n)}function Tc(e,t,n){var r=e.stateNode;if(t=t.childContextTypes,typeof r.getChildContext!="function")return n;r=r.getChildContext();for(var l in r)if(!(l in t))throw Error(C(108,Af(e)||"Unknown",l));return b({},n,r)}function Fl(e){return e=(e=e.stateNode)&&e.__reactInternalMemoizedMergedChildContext||Ut,Jt=ge.current,Y(ge,e),Y(_e,_e.current),!0}function sa(e,t,n){var r=e.stateNode;if(!r)throw Error(C(169));n?(e=Tc(e,t,Jt),r.__reactInternalMemoizedMergedChildContext=e,X(_e),X(ge),Y(ge,e)):X(_e),Y(_e,n)}var ct=null,to=!1,Zo=!1;function Rc(e){ct===null?ct=[e]:ct.push(e)}function Xp(e){to=!0,Rc(e)}function $t(){if(!Zo&&ct!==null){Zo=!0;var e=0,t=Q;try{var n=ct;for(Q=1;e<n.length;e++){var r=n[e];do r=r(!0);while(r!==null)}ct=null,to=!1}catch(l){throw ct!==null&&(ct=ct.slice(e+1)),nc(lu,$t),l}finally{Q=t,Zo=!1}}return null}var yn=[],wn=0,Dl=null,jl=0,je=[],Ue=0,qt=null,dt=1,ft="";function Ht(e,t){yn[wn++]=jl,yn[wn++]=Dl,Dl=e,jl=t}function Oc(e,t,n){je[Ue++]=dt,je[Ue++]=ft,je[Ue++]=qt,qt=e;var r=dt;e=ft;var l=32-Xe(r)-1;r&=~(1<<l),n+=1;var o=32-Xe(t)+l;if(30<o){var i=l-l%5;o=(r&(1<<i)-1).toString(32),r>>=i,l-=i,dt=1<<32-Xe(t)+l|n<<l|r,ft=o+e}else dt=1<<o|n<<l|r,ft=e}function pu(e){e.return!==null&&(Ht(e,1),Oc(e,1,0))}function mu(e){for(;e===Dl;)Dl=yn[--wn],yn[wn]=null,jl=yn[--wn],yn[wn]=null;for(;e===qt;)qt=je[--Ue],je[Ue]=null,ft=je[--Ue],je[Ue]=null,dt=je[--Ue],je[Ue]=null}var Re=null,Te=null,Z=!1,Ge=null;function Ic(e,t){var n=Be(5,null,null,0);n.elementType="DELETED",n.stateNode=t,n.return=e,t=e.deletions,t===null?(e.deletions=[n],e.flags|=16):t.push(n)}function aa(e,t){switch(e.tag){case 5:var n=e.type;return t=t.nodeType!==1||n.toLowerCase()!==t.nodeName.toLowerCase()?null:t,t!==null?(e.stateNode=t,Re=e,Te=It(t.firstChild),!0):!1;case 6:return t=e.pendingProps===""||t.nodeType!==3?null:t,t!==null?(e.stateNode=t,Re=e,Te=null,!0):!1;case 13:return t=t.nodeType!==8?null:t,t!==null?(n=qt!==null?{id:dt,overflow:ft}:null,e.memoizedState={dehydrated:t,treeContext:n,retryLane:1073741824},n=Be(18,null,null,0),n.stateNode=t,n.return=e,e.child=n,Re=e,Te=null,!0):!1;default:return!1}}function Oi(e){return(e.mode&1)!==0&&(e.flags&128)===0}function Ii(e){if(Z){var t=Te;if(t){var n=t;if(!aa(e,t)){if(Oi(e))throw Error(C(418));t=It(n.nextSibling);var r=Re;t&&aa(e,t)?Ic(r,n):(e.flags=e.flags&-4097|2,Z=!1,Re=e)}}else{if(Oi(e))throw Error(C(418));e.flags=e.flags&-4097|2,Z=!1,Re=e}}}function ca(e){for(e=e.return;e!==null&&e.tag!==5&&e.tag!==3&&e.tag!==13;)e=e.return;Re=e}function dl(e){if(e!==Re)return!1;if(!Z)return ca(e),Z=!0,!1;var t;if((t=e.tag!==3)&&!(t=e.tag!==5)&&(t=e.type,t=t!=="head"&&t!=="body"&&!Ni(e.type,e.memoizedProps)),t&&(t=Te)){if(Oi(e))throw Ac(),Error(C(418));for(;t;)Ic(e,t),t=It(t.nextSibling)}if(ca(e),e.tag===13){if(e=e.memoizedState,e=e!==null?e.dehydrated:null,!e)throw Error(C(317));e:{for(e=e.nextSibling,t=0;e;){if(e.nodeType===8){var n=e.data;if(n==="/$"){if(t===0){Te=It(e.nextSibling);break e}t--}else n!=="$"&&n!=="$!"&&n!=="$?"||t++}e=e.nextSibling}Te=null}}else Te=Re?It(e.stateNode.nextSibling):null;return!0}function Ac(){for(var e=Te;e;)e=It(e.nextSibling)}function Rn(){Te=Re=null,Z=!1}function hu(e){Ge===null?Ge=[e]:Ge.push(e)}var Zp=yt.ReactCurrentBatchConfig;function Zn(e,t,n){if(e=n.ref,e!==null&&typeof e!="function"&&typeof e!="object"){if(n._owner){if(n=n._owner,n){if(n.tag!==1)throw Error(C(309));var r=n.stateNode}if(!r)throw Error(C(147,e));var l=r,o=""+e;return t!==null&&t.ref!==null&&typeof t.ref=="function"&&t.ref._stringRef===o?t.ref:(t=function(i){var s=l.refs;i===null?delete s[o]:s[o]=i},t._stringRef=o,t)}if(typeof e!="string")throw Error(C(284));if(!n._owner)throw Error(C(290,e))}return e}function fl(e,t){throw e=Object.prototype.toString.call(t),Error(C(31,e==="[object Object]"?"object with keys {"+Object.keys(t).join(", ")+"}":e))}function da(e){var t=e._init;return t(e._payload)}function Mc(e){function t(p,c){if(e){var m=p.deletions;m===null?(p.deletions=[c],p.flags|=16):m.push(c)}}function n(p,c){if(!e)return null;for(;c!==null;)t(p,c),c=c.sibling;return null}function r(p,c){for(p=new Map;c!==null;)c.key!==null?p.set(c.key,c):p.set(c.index,c),c=c.sibling;return p}function l(p,c){return p=Dt(p,c),p.index=0,p.sibling=null,p}function o(p,c,m){return p.index=m,e?(m=p.alternate,m!==null?(m=m.index,m<c?(p.flags|=2,c):m):(p.flags|=2,c)):(p.flags|=1048576,c)}function i(p){return e&&p.alternate===null&&(p.flags|=2),p}function s(p,c,m,S){return c===null||c.tag!==6?(c=ri(m,p.mode,S),c.return=p,c):(c=l(c,m),c.return=p,c)}function a(p,c,m,S){var N=m.type;return N===fn?y(p,c,m.props.children,S,m.key):c!==null&&(c.elementType===N||typeof N=="object"&&N!==null&&N.$$typeof===Ct&&da(N)===c.type)?(S=l(c,m.props),S.ref=Zn(p,c,m),S.return=p,S):(S=_l(m.type,m.key,m.props,null,p.mode,S),S.ref=Zn(p,c,m),S.return=p,S)}function f(p,c,m,S){return c===null||c.tag!==4||c.stateNode.containerInfo!==m.containerInfo||c.stateNode.implementation!==m.implementation?(c=li(m,p.mode,S),c.return=p,c):(c=l(c,m.children||[]),c.return=p,c)}function y(p,c,m,S,N){return c===null||c.tag!==7?(c=Zt(m,p.mode,S,N),c.return=p,c):(c=l(c,m),c.return=p,c)}function g(p,c,m){if(typeof c=="string"&&c!==""||typeof c=="number")return c=ri(""+c,p.mode,m),c.return=p,c;if(typeof c=="object"&&c!==null){switch(c.$$typeof){case Jr:return m=_l(c.type,c.key,c.props,null,p.mode,m),m.ref=Zn(p,null,c),m.return=p,m;case dn:return c=li(c,p.mode,m),c.return=p,c;case Ct:var S=c._init;return g(p,S(c._payload),m)}if(tr(c)||Kn(c))return c=Zt(c,p.mode,m,null),c.return=p,c;fl(p,c)}return null}function w(p,c,m,S){var N=c!==null?c.key:null;if(typeof m=="string"&&m!==""||typeof m=="number")return N!==null?null:s(p,c,""+m,S);if(typeof m=="object"&&m!==null){switch(m.$$typeof){case Jr:return m.key===N?a(p,c,m,S):null;case dn:return m.key===N?f(p,c,m,S):null;case Ct:return N=m._init,w(p,c,N(m._payload),S)}if(tr(m)||Kn(m))return N!==null?null:y(p,c,m,S,null);fl(p,m)}return null}function L(p,c,m,S,N){if(typeof S=="string"&&S!==""||typeof S=="number")return p=p.get(m)||null,s(c,p,""+S,N);if(typeof S=="object"&&S!==null){switch(S.$$typeof){case Jr:return p=p.get(S.key===null?m:S.key)||null,a(c,p,S,N);case dn:return p=p.get(S.key===null?m:S.key)||null,f(c,p,S,N);case Ct:var R=S._init;return L(p,c,m,R(S._payload),N)}if(tr(S)||Kn(S))return p=p.get(m)||null,y(c,p,S,N,null);fl(c,S)}return null}function E(p,c,m,S){for(var N=null,R=null,I=c,A=c=0,B=null;I!==null&&A<m.length;A++){I.index>A?(B=I,I=null):B=I.sibling;var j=w(p,I,m[A],S);if(j===null){I===null&&(I=B);break}e&&I&&j.alternate===null&&t(p,I),c=o(j,c,A),R===null?N=j:R.sibling=j,R=j,I=B}if(A===m.length)return n(p,I),Z&&Ht(p,A),N;if(I===null){for(;A<m.length;A++)I=g(p,m[A],S),I!==null&&(c=o(I,c,A),R===null?N=I:R.sibling=I,R=I);return Z&&Ht(p,A),N}for(I=r(p,I);A<m.length;A++)B=L(I,p,A,m[A],S),B!==null&&(e&&B.alternate!==null&&I.delete(B.key===null?A:B.key),c=o(B,c,A),R===null?N=B:R.sibling=B,R=B);return e&&I.forEach(function(qe){return t(p,qe)}),Z&&Ht(p,A),N}function z(p,c,m,S){var N=Kn(m);if(typeof N!="function")throw Error(C(150));if(m=N.call(m),m==null)throw Error(C(151));for(var R=N=null,I=c,A=c=0,B=null,j=m.next();I!==null&&!j.done;A++,j=m.next()){I.index>A?(B=I,I=null):B=I.sibling;var qe=w(p,I,j.value,S);if(qe===null){I===null&&(I=B);break}e&&I&&qe.alternate===null&&t(p,I),c=o(qe,c,A),R===null?N=qe:R.sibling=qe,R=qe,I=B}if(j.done)return n(p,I),Z&&Ht(p,A),N;if(I===null){for(;!j.done;A++,j=m.next())j=g(p,j.value,S),j!==null&&(c=o(j,c,A),R===null?N=j:R.sibling=j,R=j);return Z&&Ht(p,A),N}for(I=r(p,I);!j.done;A++,j=m.next())j=L(I,p,A,j.value,S),j!==null&&(e&&j.alternate!==null&&I.delete(j.key===null?A:j.key),c=o(j,c,A),R===null?N=j:R.sibling=j,R=j);return e&&I.forEach(function(Ar){return t(p,Ar)}),Z&&Ht(p,A),N}function M(p,c,m,S){if(typeof m=="object"&&m!==null&&m.type===fn&&m.key===null&&(m=m.props.children),typeof m=="object"&&m!==null){switch(m.$$typeof){case Jr:e:{for(var N=m.key,R=c;R!==null;){if(R.key===N){if(N=m.type,N===fn){if(R.tag===7){n(p,R.sibling),c=l(R,m.props.children),c.return=p,p=c;break e}}else if(R.elementType===N||typeof N=="object"&&N!==null&&N.$$typeof===Ct&&da(N)===R.type){n(p,R.sibling),c=l(R,m.props),c.ref=Zn(p,R,m),c.return=p,p=c;break e}n(p,R);break}else t(p,R);R=R.sibling}m.type===fn?(c=Zt(m.props.children,p.mode,S,m.key),c.return=p,p=c):(S=_l(m.type,m.key,m.props,null,p.mode,S),S.ref=Zn(p,c,m),S.return=p,p=S)}return i(p);case dn:e:{for(R=m.key;c!==null;){if(c.key===R)if(c.tag===4&&c.stateNode.containerInfo===m.containerInfo&&c.stateNode.implementation===m.implementation){n(p,c.sibling),c=l(c,m.children||[]),c.return=p,p=c;break e}else{n(p,c);break}else t(p,c);c=c.sibling}c=li(m,p.mode,S),c.return=p,p=c}return i(p);case Ct:return R=m._init,M(p,c,R(m._payload),S)}if(tr(m))return E(p,c,m,S);if(Kn(m))return z(p,c,m,S);fl(p,m)}return typeof m=="string"&&m!==""||typeof m=="number"?(m=""+m,c!==null&&c.tag===6?(n(p,c.sibling),c=l(c,m),c.return=p,p=c):(n(p,c),c=ri(m,p.mode,S),c.return=p,p=c),i(p)):n(p,c)}return M}var On=Mc(!0),Fc=Mc(!1),Ul=Vt(null),Bl=null,xn=null,vu=null;function gu(){vu=xn=Bl=null}function yu(e){var t=Ul.current;X(Ul),e._currentValue=t}function Ai(e,t,n){for(;e!==null;){var r=e.alternate;if((e.childLanes&t)!==t?(e.childLanes|=t,r!==null&&(r.childLanes|=t)):r!==null&&(r.childLanes&t)!==t&&(r.childLanes|=t),e===n)break;e=e.return}}function Ln(e,t){Bl=e,vu=xn=null,e=e.dependencies,e!==null&&e.firstContext!==null&&(e.lanes&t&&(Ce=!0),e.firstContext=null)}function $e(e){var t=e._currentValue;if(vu!==e)if(e={context:e,memoizedValue:t,next:null},xn===null){if(Bl===null)throw Error(C(308));xn=e,Bl.dependencies={lanes:0,firstContext:e}}else xn=xn.next=e;return t}var Yt=null;function wu(e){Yt===null?Yt=[e]:Yt.push(e)}function Dc(e,t,n,r){var l=t.interleaved;return l===null?(n.next=n,wu(t)):(n.next=l.next,l.next=n),t.interleaved=n,vt(e,r)}function vt(e,t){e.lanes|=t;var n=e.alternate;for(n!==null&&(n.lanes|=t),n=e,e=e.return;e!==null;)e.childLanes|=t,n=e.alternate,n!==null&&(n.childLanes|=t),n=e,e=e.return;return n.tag===3?n.stateNode:null}var _t=!1;function xu(e){e.updateQueue={baseState:e.memoizedState,firstBaseUpdate:null,lastBaseUpdate:null,shared:{pending:null,interleaved:null,lanes:0},effects:null}}function jc(e,t){e=e.updateQueue,t.updateQueue===e&&(t.updateQueue={baseState:e.baseState,firstBaseUpdate:e.firstBaseUpdate,lastBaseUpdate:e.lastBaseUpdate,shared:e.shared,effects:e.effects})}function pt(e,t){return{eventTime:e,lane:t,tag:0,payload:null,callback:null,next:null}}function At(e,t,n){var r=e.updateQueue;if(r===null)return null;if(r=r.shared,W&2){var l=r.pending;return l===null?t.next=t:(t.next=l.next,l.next=t),r.pending=t,vt(e,n)}return l=r.interleaved,l===null?(t.next=t,wu(r)):(t.next=l.next,l.next=t),r.interleaved=t,vt(e,n)}function wl(e,t,n){if(t=t.updateQueue,t!==null&&(t=t.shared,(n&4194240)!==0)){var r=t.lanes;r&=e.pendingLanes,n|=r,t.lanes=n,ou(e,n)}}function fa(e,t){var n=e.updateQueue,r=e.alternate;if(r!==null&&(r=r.updateQueue,n===r)){var l=null,o=null;if(n=n.firstBaseUpdate,n!==null){do{var i={eventTime:n.eventTime,lane:n.lane,tag:n.tag,payload:n.payload,callback:n.callback,next:null};o===null?l=o=i:o=o.next=i,n=n.next}while(n!==null);o===null?l=o=t:o=o.next=t}else l=o=t;n={baseState:r.baseState,firstBaseUpdate:l,lastBaseUpdate:o,shared:r.shared,effects:r.effects},e.updateQueue=n;return}e=n.lastBaseUpdate,e===null?n.firstBaseUpdate=t:e.next=t,n.lastBaseUpdate=t}function Vl(e,t,n,r){var l=e.updateQueue;_t=!1;var o=l.firstBaseUpdate,i=l.lastBaseUpdate,s=l.shared.pending;if(s!==null){l.shared.pending=null;var a=s,f=a.next;a.next=null,i===null?o=f:i.next=f,i=a;var y=e.alternate;y!==null&&(y=y.updateQueue,s=y.lastBaseUpdate,s!==i&&(s===null?y.firstBaseUpdate=f:s.next=f,y.lastBaseUpdate=a))}if(o!==null){var g=l.baseState;i=0,y=f=a=null,s=o;do{var w=s.lane,L=s.eventTime;if((r&w)===w){y!==null&&(y=y.next={eventTime:L,lane:0,tag:s.tag,payload:s.payload,callback:s.callback,next:null});e:{var E=e,z=s;switch(w=t,L=n,z.tag){case 1:if(E=z.payload,typeof E=="function"){g=E.call(L,g,w);break e}g=E;break e;case 3:E.flags=E.flags&-65537|128;case 0:if(E=z.payload,w=typeof E=="function"?E.call(L,g,w):E,w==null)break e;g=b({},g,w);break e;case 2:_t=!0}}s.callback!==null&&s.lane!==0&&(e.flags|=64,w=l.effects,w===null?l.effects=[s]:w.push(s))}else L={eventTime:L,lane:w,tag:s.tag,payload:s.payload,callback:s.callback,next:null},y===null?(f=y=L,a=g):y=y.next=L,i|=w;if(s=s.next,s===null){if(s=l.shared.pending,s===null)break;w=s,s=w.next,w.next=null,l.lastBaseUpdate=w,l.shared.pending=null}}while(!0);if(y===null&&(a=g),l.baseState=a,l.firstBaseUpdate=f,l.lastBaseUpdate=y,t=l.shared.interleaved,t!==null){l=t;do i|=l.lane,l=l.next;while(l!==t)}else o===null&&(l.shared.lanes=0);en|=i,e.lanes=i,e.memoizedState=g}}function pa(e,t,n){if(e=t.effects,t.effects=null,e!==null)for(t=0;t<e.length;t++){var r=e[t],l=r.callback;if(l!==null){if(r.callback=null,r=n,typeof l!="function")throw Error(C(191,l));l.call(r)}}}var Ir={},ot=Vt(Ir),Cr=Vt(Ir),_r=Vt(Ir);function Gt(e){if(e===Ir)throw Error(C(174));return e}function ku(e,t){switch(Y(_r,t),Y(Cr,e),Y(ot,Ir),e=t.nodeType,e){case 9:case 11:t=(t=t.documentElement)?t.namespaceURI:mi(null,"");break;default:e=e===8?t.parentNode:t,t=e.namespaceURI||null,e=e.tagName,t=mi(t,e)}X(ot),Y(ot,t)}function In(){X(ot),X(Cr),X(_r)}function Uc(e){Gt(_r.current);var t=Gt(ot.current),n=mi(t,e.type);t!==n&&(Y(Cr,e),Y(ot,n))}function Su(e){Cr.current===e&&(X(ot),X(Cr))}var J=Vt(0);function $l(e){for(var t=e;t!==null;){if(t.tag===13){var n=t.memoizedState;if(n!==null&&(n=n.dehydrated,n===null||n.data==="$?"||n.data==="$!"))return t}else if(t.tag===19&&t.memoizedProps.revealOrder!==void 0){if(t.flags&128)return t}else if(t.child!==null){t.child.return=t,t=t.child;continue}if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return null;t=t.return}t.sibling.return=t.return,t=t.sibling}return null}var Jo=[];function Eu(){for(var e=0;e<Jo.length;e++)Jo[e]._workInProgressVersionPrimary=null;Jo.length=0}var xl=yt.ReactCurrentDispatcher,qo=yt.ReactCurrentBatchConfig,bt=0,q=null,le=null,ue=null,Wl=!1,ar=!1,zr=0,Jp=0;function me(){throw Error(C(321))}function Cu(e,t){if(t===null)return!1;for(var n=0;n<t.length&&n<e.length;n++)if(!Je(e[n],t[n]))return!1;return!0}function _u(e,t,n,r,l,o){if(bt=o,q=t,t.memoizedState=null,t.updateQueue=null,t.lanes=0,xl.current=e===null||e.memoizedState===null?tm:nm,e=n(r,l),ar){o=0;do{if(ar=!1,zr=0,25<=o)throw Error(C(301));o+=1,ue=le=null,t.updateQueue=null,xl.current=rm,e=n(r,l)}while(ar)}if(xl.current=Hl,t=le!==null&&le.next!==null,bt=0,ue=le=q=null,Wl=!1,t)throw Error(C(300));return e}function zu(){var e=zr!==0;return zr=0,e}function nt(){var e={memoizedState:null,baseState:null,baseQueue:null,queue:null,next:null};return ue===null?q.memoizedState=ue=e:ue=ue.next=e,ue}function We(){if(le===null){var e=q.alternate;e=e!==null?e.memoizedState:null}else e=le.next;var t=ue===null?q.memoizedState:ue.next;if(t!==null)ue=t,le=e;else{if(e===null)throw Error(C(310));le=e,e={memoizedState:le.memoizedState,baseState:le.baseState,baseQueue:le.baseQueue,queue:le.queue,next:null},ue===null?q.memoizedState=ue=e:ue=ue.next=e}return ue}function Lr(e,t){return typeof t=="function"?t(e):t}function bo(e){var t=We(),n=t.queue;if(n===null)throw Error(C(311));n.lastRenderedReducer=e;var r=le,l=r.baseQueue,o=n.pending;if(o!==null){if(l!==null){var i=l.next;l.next=o.next,o.next=i}r.baseQueue=l=o,n.pending=null}if(l!==null){o=l.next,r=r.baseState;var s=i=null,a=null,f=o;do{var y=f.lane;if((bt&y)===y)a!==null&&(a=a.next={lane:0,action:f.action,hasEagerState:f.hasEagerState,eagerState:f.eagerState,next:null}),r=f.hasEagerState?f.eagerState:e(r,f.action);else{var g={lane:y,action:f.action,hasEagerState:f.hasEagerState,eagerState:f.eagerState,next:null};a===null?(s=a=g,i=r):a=a.next=g,q.lanes|=y,en|=y}f=f.next}while(f!==null&&f!==o);a===null?i=r:a.next=s,Je(r,t.memoizedState)||(Ce=!0),t.memoizedState=r,t.baseState=i,t.baseQueue=a,n.lastRenderedState=r}if(e=n.interleaved,e!==null){l=e;do o=l.lane,q.lanes|=o,en|=o,l=l.next;while(l!==e)}else l===null&&(n.lanes=0);return[t.memoizedState,n.dispatch]}function ei(e){var t=We(),n=t.queue;if(n===null)throw Error(C(311));n.lastRenderedReducer=e;var r=n.dispatch,l=n.pending,o=t.memoizedState;if(l!==null){n.pending=null;var i=l=l.next;do o=e(o,i.action),i=i.next;while(i!==l);Je(o,t.memoizedState)||(Ce=!0),t.memoizedState=o,t.baseQueue===null&&(t.baseState=o),n.lastRenderedState=o}return[o,r]}function Bc(){}function Vc(e,t){var n=q,r=We(),l=t(),o=!Je(r.memoizedState,l);if(o&&(r.memoizedState=l,Ce=!0),r=r.queue,Lu(Hc.bind(null,n,r,e),[e]),r.getSnapshot!==t||o||ue!==null&&ue.memoizedState.tag&1){if(n.flags|=2048,Nr(9,Wc.bind(null,n,r,l,t),void 0,null),se===null)throw Error(C(349));bt&30||$c(n,t,l)}return l}function $c(e,t,n){e.flags|=16384,e={getSnapshot:t,value:n},t=q.updateQueue,t===null?(t={lastEffect:null,stores:null},q.updateQueue=t,t.stores=[e]):(n=t.stores,n===null?t.stores=[e]:n.push(e))}function Wc(e,t,n,r){t.value=n,t.getSnapshot=r,Qc(t)&&Kc(e)}function Hc(e,t,n){return n(function(){Qc(t)&&Kc(e)})}function Qc(e){var t=e.getSnapshot;e=e.value;try{var n=t();return!Je(e,n)}catch{return!0}}function Kc(e){var t=vt(e,1);t!==null&&Ze(t,e,1,-1)}function ma(e){var t=nt();return typeof e=="function"&&(e=e()),t.memoizedState=t.baseState=e,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:Lr,lastRenderedState:e},t.queue=e,e=e.dispatch=em.bind(null,q,e),[t.memoizedState,e]}function Nr(e,t,n,r){return e={tag:e,create:t,destroy:n,deps:r,next:null},t=q.updateQueue,t===null?(t={lastEffect:null,stores:null},q.updateQueue=t,t.lastEffect=e.next=e):(n=t.lastEffect,n===null?t.lastEffect=e.next=e:(r=n.next,n.next=e,e.next=r,t.lastEffect=e)),e}function Yc(){return We().memoizedState}function kl(e,t,n,r){var l=nt();q.flags|=e,l.memoizedState=Nr(1|t,n,void 0,r===void 0?null:r)}function no(e,t,n,r){var l=We();r=r===void 0?null:r;var o=void 0;if(le!==null){var i=le.memoizedState;if(o=i.destroy,r!==null&&Cu(r,i.deps)){l.memoizedState=Nr(t,n,o,r);return}}q.flags|=e,l.memoizedState=Nr(1|t,n,o,r)}function ha(e,t){return kl(8390656,8,e,t)}function Lu(e,t){return no(2048,8,e,t)}function Gc(e,t){return no(4,2,e,t)}function Xc(e,t){return no(4,4,e,t)}function Zc(e,t){if(typeof t=="function")return e=e(),t(e),function(){t(null)};if(t!=null)return e=e(),t.current=e,function(){t.current=null}}function Jc(e,t,n){return n=n!=null?n.concat([e]):null,no(4,4,Zc.bind(null,t,e),n)}function Nu(){}function qc(e,t){var n=We();t=t===void 0?null:t;var r=n.memoizedState;return r!==null&&t!==null&&Cu(t,r[1])?r[0]:(n.memoizedState=[e,t],e)}function bc(e,t){var n=We();t=t===void 0?null:t;var r=n.memoizedState;return r!==null&&t!==null&&Cu(t,r[1])?r[0]:(e=e(),n.memoizedState=[e,t],e)}function ed(e,t,n){return bt&21?(Je(n,t)||(n=oc(),q.lanes|=n,en|=n,e.baseState=!0),t):(e.baseState&&(e.baseState=!1,Ce=!0),e.memoizedState=n)}function qp(e,t){var n=Q;Q=n!==0&&4>n?n:4,e(!0);var r=qo.transition;qo.transition={};try{e(!1),t()}finally{Q=n,qo.transition=r}}function td(){return We().memoizedState}function bp(e,t,n){var r=Ft(e);if(n={lane:r,action:n,hasEagerState:!1,eagerState:null,next:null},nd(e))rd(t,n);else if(n=Dc(e,t,n,r),n!==null){var l=xe();Ze(n,e,r,l),ld(n,t,r)}}function em(e,t,n){var r=Ft(e),l={lane:r,action:n,hasEagerState:!1,eagerState:null,next:null};if(nd(e))rd(t,l);else{var o=e.alternate;if(e.lanes===0&&(o===null||o.lanes===0)&&(o=t.lastRenderedReducer,o!==null))try{var i=t.lastRenderedState,s=o(i,n);if(l.hasEagerState=!0,l.eagerState=s,Je(s,i)){var a=t.interleaved;a===null?(l.next=l,wu(t)):(l.next=a.next,a.next=l),t.interleaved=l;return}}catch{}finally{}n=Dc(e,t,l,r),n!==null&&(l=xe(),Ze(n,e,r,l),ld(n,t,r))}}function nd(e){var t=e.alternate;return e===q||t!==null&&t===q}function rd(e,t){ar=Wl=!0;var n=e.pending;n===null?t.next=t:(t.next=n.next,n.next=t),e.pending=t}function ld(e,t,n){if(n&4194240){var r=t.lanes;r&=e.pendingLanes,n|=r,t.lanes=n,ou(e,n)}}var Hl={readContext:$e,useCallback:me,useContext:me,useEffect:me,useImperativeHandle:me,useInsertionEffect:me,useLayoutEffect:me,useMemo:me,useReducer:me,useRef:me,useState:me,useDebugValue:me,useDeferredValue:me,useTransition:me,useMutableSource:me,useSyncExternalStore:me,useId:me,unstable_isNewReconciler:!1},tm={readContext:$e,useCallback:function(e,t){return nt().memoizedState=[e,t===void 0?null:t],e},useContext:$e,useEffect:ha,useImperativeHandle:function(e,t,n){return n=n!=null?n.concat([e]):null,kl(4194308,4,Zc.bind(null,t,e),n)},useLayoutEffect:function(e,t){return kl(4194308,4,e,t)},useInsertionEffect:function(e,t){return kl(4,2,e,t)},useMemo:function(e,t){var n=nt();return t=t===void 0?null:t,e=e(),n.memoizedState=[e,t],e},useReducer:function(e,t,n){var r=nt();return t=n!==void 0?n(t):t,r.memoizedState=r.baseState=t,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:e,lastRenderedState:t},r.queue=e,e=e.dispatch=bp.bind(null,q,e),[r.memoizedState,e]},useRef:function(e){var t=nt();return e={current:e},t.memoizedState=e},useState:ma,useDebugValue:Nu,useDeferredValue:function(e){return nt().memoizedState=e},useTransition:function(){var e=ma(!1),t=e[0];return e=qp.bind(null,e[1]),nt().memoizedState=e,[t,e]},useMutableSource:function(){},useSyncExternalStore:function(e,t,n){var r=q,l=nt();if(Z){if(n===void 0)throw Error(C(407));n=n()}else{if(n=t(),se===null)throw Error(C(349));bt&30||$c(r,t,n)}l.memoizedState=n;var o={value:n,getSnapshot:t};return l.queue=o,ha(Hc.bind(null,r,o,e),[e]),r.flags|=2048,Nr(9,Wc.bind(null,r,o,n,t),void 0,null),n},useId:function(){var e=nt(),t=se.identifierPrefix;if(Z){var n=ft,r=dt;n=(r&~(1<<32-Xe(r)-1)).toString(32)+n,t=":"+t+"R"+n,n=zr++,0<n&&(t+="H"+n.toString(32)),t+=":"}else n=Jp++,t=":"+t+"r"+n.toString(32)+":";return e.memoizedState=t},unstable_isNewReconciler:!1},nm={readContext:$e,useCallback:qc,useContext:$e,useEffect:Lu,useImperativeHandle:Jc,useInsertionEffect:Gc,useLayoutEffect:Xc,useMemo:bc,useReducer:bo,useRef:Yc,useState:function(){return bo(Lr)},useDebugValue:Nu,useDeferredValue:function(e){var t=We();return ed(t,le.memoizedState,e)},useTransition:function(){var e=bo(Lr)[0],t=We().memoizedState;return[e,t]},useMutableSource:Bc,useSyncExternalStore:Vc,useId:td,unstable_isNewReconciler:!1},rm={readContext:$e,useCallback:qc,useContext:$e,useEffect:Lu,useImperativeHandle:Jc,useInsertionEffect:Gc,useLayoutEffect:Xc,useMemo:bc,useReducer:ei,useRef:Yc,useState:function(){return ei(Lr)},useDebugValue:Nu,useDeferredValue:function(e){var t=We();return le===null?t.memoizedState=e:ed(t,le.memoizedState,e)},useTransition:function(){var e=ei(Lr)[0],t=We().memoizedState;return[e,t]},useMutableSource:Bc,useSyncExternalStore:Vc,useId:td,unstable_isNewReconciler:!1};function Ke(e,t){if(e&&e.defaultProps){t=b({},t),e=e.defaultProps;for(var n in e)t[n]===void 0&&(t[n]=e[n]);return t}return t}function Mi(e,t,n,r){t=e.memoizedState,n=n(r,t),n=n==null?t:b({},t,n),e.memoizedState=n,e.lanes===0&&(e.updateQueue.baseState=n)}var ro={isMounted:function(e){return(e=e._reactInternals)?rn(e)===e:!1},enqueueSetState:function(e,t,n){e=e._reactInternals;var r=xe(),l=Ft(e),o=pt(r,l);o.payload=t,n!=null&&(o.callback=n),t=At(e,o,l),t!==null&&(Ze(t,e,l,r),wl(t,e,l))},enqueueReplaceState:function(e,t,n){e=e._reactInternals;var r=xe(),l=Ft(e),o=pt(r,l);o.tag=1,o.payload=t,n!=null&&(o.callback=n),t=At(e,o,l),t!==null&&(Ze(t,e,l,r),wl(t,e,l))},enqueueForceUpdate:function(e,t){e=e._reactInternals;var n=xe(),r=Ft(e),l=pt(n,r);l.tag=2,t!=null&&(l.callback=t),t=At(e,l,r),t!==null&&(Ze(t,e,r,n),wl(t,e,r))}};function va(e,t,n,r,l,o,i){return e=e.stateNode,typeof e.shouldComponentUpdate=="function"?e.shouldComponentUpdate(r,o,i):t.prototype&&t.prototype.isPureReactComponent?!xr(n,r)||!xr(l,o):!0}function od(e,t,n){var r=!1,l=Ut,o=t.contextType;return typeof o=="object"&&o!==null?o=$e(o):(l=ze(t)?Jt:ge.current,r=t.contextTypes,o=(r=r!=null)?Tn(e,l):Ut),t=new t(n,o),e.memoizedState=t.state!==null&&t.state!==void 0?t.state:null,t.updater=ro,e.stateNode=t,t._reactInternals=e,r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=l,e.__reactInternalMemoizedMaskedChildContext=o),t}function ga(e,t,n,r){e=t.state,typeof t.componentWillReceiveProps=="function"&&t.componentWillReceiveProps(n,r),typeof t.UNSAFE_componentWillReceiveProps=="function"&&t.UNSAFE_componentWillReceiveProps(n,r),t.state!==e&&ro.enqueueReplaceState(t,t.state,null)}function Fi(e,t,n,r){var l=e.stateNode;l.props=n,l.state=e.memoizedState,l.refs={},xu(e);var o=t.contextType;typeof o=="object"&&o!==null?l.context=$e(o):(o=ze(t)?Jt:ge.current,l.context=Tn(e,o)),l.state=e.memoizedState,o=t.getDerivedStateFromProps,typeof o=="function"&&(Mi(e,t,o,n),l.state=e.memoizedState),typeof t.getDerivedStateFromProps=="function"||typeof l.getSnapshotBeforeUpdate=="function"||typeof l.UNSAFE_componentWillMount!="function"&&typeof l.componentWillMount!="function"||(t=l.state,typeof l.componentWillMount=="function"&&l.componentWillMount(),typeof l.UNSAFE_componentWillMount=="function"&&l.UNSAFE_componentWillMount(),t!==l.state&&ro.enqueueReplaceState(l,l.state,null),Vl(e,n,l,r),l.state=e.memoizedState),typeof l.componentDidMount=="function"&&(e.flags|=4194308)}function An(e,t){try{var n="",r=t;do n+=If(r),r=r.return;while(r);var l=n}catch(o){l=`
Error generating stack: `+o.message+`
`+o.stack}return{value:e,source:t,stack:l,digest:null}}function ti(e,t,n){return{value:e,source:null,stack:n??null,digest:t??null}}function Di(e,t){try{console.error(t.value)}catch(n){setTimeout(function(){throw n})}}var lm=typeof WeakMap=="function"?WeakMap:Map;function id(e,t,n){n=pt(-1,n),n.tag=3,n.payload={element:null};var r=t.value;return n.callback=function(){Kl||(Kl=!0,Yi=r),Di(e,t)},n}function ud(e,t,n){n=pt(-1,n),n.tag=3;var r=e.type.getDerivedStateFromError;if(typeof r=="function"){var l=t.value;n.payload=function(){return r(l)},n.callback=function(){Di(e,t)}}var o=e.stateNode;return o!==null&&typeof o.componentDidCatch=="function"&&(n.callback=function(){Di(e,t),typeof r!="function"&&(Mt===null?Mt=new Set([this]):Mt.add(this));var i=t.stack;this.componentDidCatch(t.value,{componentStack:i!==null?i:""})}),n}function ya(e,t,n){var r=e.pingCache;if(r===null){r=e.pingCache=new lm;var l=new Set;r.set(t,l)}else l=r.get(t),l===void 0&&(l=new Set,r.set(t,l));l.has(n)||(l.add(n),e=ym.bind(null,e,t,n),t.then(e,e))}function wa(e){do{var t;if((t=e.tag===13)&&(t=e.memoizedState,t=t!==null?t.dehydrated!==null:!0),t)return e;e=e.return}while(e!==null);return null}function xa(e,t,n,r,l){return e.mode&1?(e.flags|=65536,e.lanes=l,e):(e===t?e.flags|=65536:(e.flags|=128,n.flags|=131072,n.flags&=-52805,n.tag===1&&(n.alternate===null?n.tag=17:(t=pt(-1,1),t.tag=2,At(n,t,1))),n.lanes|=1),e)}var om=yt.ReactCurrentOwner,Ce=!1;function we(e,t,n,r){t.child=e===null?Fc(t,null,n,r):On(t,e.child,n,r)}function ka(e,t,n,r,l){n=n.render;var o=t.ref;return Ln(t,l),r=_u(e,t,n,r,o,l),n=zu(),e!==null&&!Ce?(t.updateQueue=e.updateQueue,t.flags&=-2053,e.lanes&=~l,gt(e,t,l)):(Z&&n&&pu(t),t.flags|=1,we(e,t,r,l),t.child)}function Sa(e,t,n,r,l){if(e===null){var o=n.type;return typeof o=="function"&&!Fu(o)&&o.defaultProps===void 0&&n.compare===null&&n.defaultProps===void 0?(t.tag=15,t.type=o,sd(e,t,o,r,l)):(e=_l(n.type,null,r,t,t.mode,l),e.ref=t.ref,e.return=t,t.child=e)}if(o=e.child,!(e.lanes&l)){var i=o.memoizedProps;if(n=n.compare,n=n!==null?n:xr,n(i,r)&&e.ref===t.ref)return gt(e,t,l)}return t.flags|=1,e=Dt(o,r),e.ref=t.ref,e.return=t,t.child=e}function sd(e,t,n,r,l){if(e!==null){var o=e.memoizedProps;if(xr(o,r)&&e.ref===t.ref)if(Ce=!1,t.pendingProps=r=o,(e.lanes&l)!==0)e.flags&131072&&(Ce=!0);else return t.lanes=e.lanes,gt(e,t,l)}return ji(e,t,n,r,l)}function ad(e,t,n){var r=t.pendingProps,l=r.children,o=e!==null?e.memoizedState:null;if(r.mode==="hidden")if(!(t.mode&1))t.memoizedState={baseLanes:0,cachePool:null,transitions:null},Y(Sn,Pe),Pe|=n;else{if(!(n&1073741824))return e=o!==null?o.baseLanes|n:n,t.lanes=t.childLanes=1073741824,t.memoizedState={baseLanes:e,cachePool:null,transitions:null},t.updateQueue=null,Y(Sn,Pe),Pe|=e,null;t.memoizedState={baseLanes:0,cachePool:null,transitions:null},r=o!==null?o.baseLanes:n,Y(Sn,Pe),Pe|=r}else o!==null?(r=o.baseLanes|n,t.memoizedState=null):r=n,Y(Sn,Pe),Pe|=r;return we(e,t,l,n),t.child}function cd(e,t){var n=t.ref;(e===null&&n!==null||e!==null&&e.ref!==n)&&(t.flags|=512,t.flags|=2097152)}function ji(e,t,n,r,l){var o=ze(n)?Jt:ge.current;return o=Tn(t,o),Ln(t,l),n=_u(e,t,n,r,o,l),r=zu(),e!==null&&!Ce?(t.updateQueue=e.updateQueue,t.flags&=-2053,e.lanes&=~l,gt(e,t,l)):(Z&&r&&pu(t),t.flags|=1,we(e,t,n,l),t.child)}function Ea(e,t,n,r,l){if(ze(n)){var o=!0;Fl(t)}else o=!1;if(Ln(t,l),t.stateNode===null)Sl(e,t),od(t,n,r),Fi(t,n,r,l),r=!0;else if(e===null){var i=t.stateNode,s=t.memoizedProps;i.props=s;var a=i.context,f=n.contextType;typeof f=="object"&&f!==null?f=$e(f):(f=ze(n)?Jt:ge.current,f=Tn(t,f));var y=n.getDerivedStateFromProps,g=typeof y=="function"||typeof i.getSnapshotBeforeUpdate=="function";g||typeof i.UNSAFE_componentWillReceiveProps!="function"&&typeof i.componentWillReceiveProps!="function"||(s!==r||a!==f)&&ga(t,i,r,f),_t=!1;var w=t.memoizedState;i.state=w,Vl(t,r,i,l),a=t.memoizedState,s!==r||w!==a||_e.current||_t?(typeof y=="function"&&(Mi(t,n,y,r),a=t.memoizedState),(s=_t||va(t,n,s,r,w,a,f))?(g||typeof i.UNSAFE_componentWillMount!="function"&&typeof i.componentWillMount!="function"||(typeof i.componentWillMount=="function"&&i.componentWillMount(),typeof i.UNSAFE_componentWillMount=="function"&&i.UNSAFE_componentWillMount()),typeof i.componentDidMount=="function"&&(t.flags|=4194308)):(typeof i.componentDidMount=="function"&&(t.flags|=4194308),t.memoizedProps=r,t.memoizedState=a),i.props=r,i.state=a,i.context=f,r=s):(typeof i.componentDidMount=="function"&&(t.flags|=4194308),r=!1)}else{i=t.stateNode,jc(e,t),s=t.memoizedProps,f=t.type===t.elementType?s:Ke(t.type,s),i.props=f,g=t.pendingProps,w=i.context,a=n.contextType,typeof a=="object"&&a!==null?a=$e(a):(a=ze(n)?Jt:ge.current,a=Tn(t,a));var L=n.getDerivedStateFromProps;(y=typeof L=="function"||typeof i.getSnapshotBeforeUpdate=="function")||typeof i.UNSAFE_componentWillReceiveProps!="function"&&typeof i.componentWillReceiveProps!="function"||(s!==g||w!==a)&&ga(t,i,r,a),_t=!1,w=t.memoizedState,i.state=w,Vl(t,r,i,l);var E=t.memoizedState;s!==g||w!==E||_e.current||_t?(typeof L=="function"&&(Mi(t,n,L,r),E=t.memoizedState),(f=_t||va(t,n,f,r,w,E,a)||!1)?(y||typeof i.UNSAFE_componentWillUpdate!="function"&&typeof i.componentWillUpdate!="function"||(typeof i.componentWillUpdate=="function"&&i.componentWillUpdate(r,E,a),typeof i.UNSAFE_componentWillUpdate=="function"&&i.UNSAFE_componentWillUpdate(r,E,a)),typeof i.componentDidUpdate=="function"&&(t.flags|=4),typeof i.getSnapshotBeforeUpdate=="function"&&(t.flags|=1024)):(typeof i.componentDidUpdate!="function"||s===e.memoizedProps&&w===e.memoizedState||(t.flags|=4),typeof i.getSnapshotBeforeUpdate!="function"||s===e.memoizedProps&&w===e.memoizedState||(t.flags|=1024),t.memoizedProps=r,t.memoizedState=E),i.props=r,i.state=E,i.context=a,r=f):(typeof i.componentDidUpdate!="function"||s===e.memoizedProps&&w===e.memoizedState||(t.flags|=4),typeof i.getSnapshotBeforeUpdate!="function"||s===e.memoizedProps&&w===e.memoizedState||(t.flags|=1024),r=!1)}return Ui(e,t,n,r,o,l)}function Ui(e,t,n,r,l,o){cd(e,t);var i=(t.flags&128)!==0;if(!r&&!i)return l&&sa(t,n,!1),gt(e,t,o);r=t.stateNode,om.current=t;var s=i&&typeof n.getDerivedStateFromError!="function"?null:r.render();return t.flags|=1,e!==null&&i?(t.child=On(t,e.child,null,o),t.child=On(t,null,s,o)):we(e,t,s,o),t.memoizedState=r.state,l&&sa(t,n,!0),t.child}function dd(e){var t=e.stateNode;t.pendingContext?ua(e,t.pendingContext,t.pendingContext!==t.context):t.context&&ua(e,t.context,!1),ku(e,t.containerInfo)}function Ca(e,t,n,r,l){return Rn(),hu(l),t.flags|=256,we(e,t,n,r),t.child}var Bi={dehydrated:null,treeContext:null,retryLane:0};function Vi(e){return{baseLanes:e,cachePool:null,transitions:null}}function fd(e,t,n){var r=t.pendingProps,l=J.current,o=!1,i=(t.flags&128)!==0,s;if((s=i)||(s=e!==null&&e.memoizedState===null?!1:(l&2)!==0),s?(o=!0,t.flags&=-129):(e===null||e.memoizedState!==null)&&(l|=1),Y(J,l&1),e===null)return Ii(t),e=t.memoizedState,e!==null&&(e=e.dehydrated,e!==null)?(t.mode&1?e.data==="$!"?t.lanes=8:t.lanes=1073741824:t.lanes=1,null):(i=r.children,e=r.fallback,o?(r=t.mode,o=t.child,i={mode:"hidden",children:i},!(r&1)&&o!==null?(o.childLanes=0,o.pendingProps=i):o=io(i,r,0,null),e=Zt(e,r,n,null),o.return=t,e.return=t,o.sibling=e,t.child=o,t.child.memoizedState=Vi(n),t.memoizedState=Bi,e):Pu(t,i));if(l=e.memoizedState,l!==null&&(s=l.dehydrated,s!==null))return im(e,t,i,r,s,l,n);if(o){o=r.fallback,i=t.mode,l=e.child,s=l.sibling;var a={mode:"hidden",children:r.children};return!(i&1)&&t.child!==l?(r=t.child,r.childLanes=0,r.pendingProps=a,t.deletions=null):(r=Dt(l,a),r.subtreeFlags=l.subtreeFlags&14680064),s!==null?o=Dt(s,o):(o=Zt(o,i,n,null),o.flags|=2),o.return=t,r.return=t,r.sibling=o,t.child=r,r=o,o=t.child,i=e.child.memoizedState,i=i===null?Vi(n):{baseLanes:i.baseLanes|n,cachePool:null,transitions:i.transitions},o.memoizedState=i,o.childLanes=e.childLanes&~n,t.memoizedState=Bi,r}return o=e.child,e=o.sibling,r=Dt(o,{mode:"visible",children:r.children}),!(t.mode&1)&&(r.lanes=n),r.return=t,r.sibling=null,e!==null&&(n=t.deletions,n===null?(t.deletions=[e],t.flags|=16):n.push(e)),t.child=r,t.memoizedState=null,r}function Pu(e,t){return t=io({mode:"visible",children:t},e.mode,0,null),t.return=e,e.child=t}function pl(e,t,n,r){return r!==null&&hu(r),On(t,e.child,null,n),e=Pu(t,t.pendingProps.children),e.flags|=2,t.memoizedState=null,e}function im(e,t,n,r,l,o,i){if(n)return t.flags&256?(t.flags&=-257,r=ti(Error(C(422))),pl(e,t,i,r)):t.memoizedState!==null?(t.child=e.child,t.flags|=128,null):(o=r.fallback,l=t.mode,r=io({mode:"visible",children:r.children},l,0,null),o=Zt(o,l,i,null),o.flags|=2,r.return=t,o.return=t,r.sibling=o,t.child=r,t.mode&1&&On(t,e.child,null,i),t.child.memoizedState=Vi(i),t.memoizedState=Bi,o);if(!(t.mode&1))return pl(e,t,i,null);if(l.data==="$!"){if(r=l.nextSibling&&l.nextSibling.dataset,r)var s=r.dgst;return r=s,o=Error(C(419)),r=ti(o,r,void 0),pl(e,t,i,r)}if(s=(i&e.childLanes)!==0,Ce||s){if(r=se,r!==null){switch(i&-i){case 4:l=2;break;case 16:l=8;break;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:l=32;break;case 536870912:l=268435456;break;default:l=0}l=l&(r.suspendedLanes|i)?0:l,l!==0&&l!==o.retryLane&&(o.retryLane=l,vt(e,l),Ze(r,e,l,-1))}return Mu(),r=ti(Error(C(421))),pl(e,t,i,r)}return l.data==="$?"?(t.flags|=128,t.child=e.child,t=wm.bind(null,e),l._reactRetry=t,null):(e=o.treeContext,Te=It(l.nextSibling),Re=t,Z=!0,Ge=null,e!==null&&(je[Ue++]=dt,je[Ue++]=ft,je[Ue++]=qt,dt=e.id,ft=e.overflow,qt=t),t=Pu(t,r.children),t.flags|=4096,t)}function _a(e,t,n){e.lanes|=t;var r=e.alternate;r!==null&&(r.lanes|=t),Ai(e.return,t,n)}function ni(e,t,n,r,l){var o=e.memoizedState;o===null?e.memoizedState={isBackwards:t,rendering:null,renderingStartTime:0,last:r,tail:n,tailMode:l}:(o.isBackwards=t,o.rendering=null,o.renderingStartTime=0,o.last=r,o.tail=n,o.tailMode=l)}function pd(e,t,n){var r=t.pendingProps,l=r.revealOrder,o=r.tail;if(we(e,t,r.children,n),r=J.current,r&2)r=r&1|2,t.flags|=128;else{if(e!==null&&e.flags&128)e:for(e=t.child;e!==null;){if(e.tag===13)e.memoizedState!==null&&_a(e,n,t);else if(e.tag===19)_a(e,n,t);else if(e.child!==null){e.child.return=e,e=e.child;continue}if(e===t)break e;for(;e.sibling===null;){if(e.return===null||e.return===t)break e;e=e.return}e.sibling.return=e.return,e=e.sibling}r&=1}if(Y(J,r),!(t.mode&1))t.memoizedState=null;else switch(l){case"forwards":for(n=t.child,l=null;n!==null;)e=n.alternate,e!==null&&$l(e)===null&&(l=n),n=n.sibling;n=l,n===null?(l=t.child,t.child=null):(l=n.sibling,n.sibling=null),ni(t,!1,l,n,o);break;case"backwards":for(n=null,l=t.child,t.child=null;l!==null;){if(e=l.alternate,e!==null&&$l(e)===null){t.child=l;break}e=l.sibling,l.sibling=n,n=l,l=e}ni(t,!0,n,null,o);break;case"together":ni(t,!1,null,null,void 0);break;default:t.memoizedState=null}return t.child}function Sl(e,t){!(t.mode&1)&&e!==null&&(e.alternate=null,t.alternate=null,t.flags|=2)}function gt(e,t,n){if(e!==null&&(t.dependencies=e.dependencies),en|=t.lanes,!(n&t.childLanes))return null;if(e!==null&&t.child!==e.child)throw Error(C(153));if(t.child!==null){for(e=t.child,n=Dt(e,e.pendingProps),t.child=n,n.return=t;e.sibling!==null;)e=e.sibling,n=n.sibling=Dt(e,e.pendingProps),n.return=t;n.sibling=null}return t.child}function um(e,t,n){switch(t.tag){case 3:dd(t),Rn();break;case 5:Uc(t);break;case 1:ze(t.type)&&Fl(t);break;case 4:ku(t,t.stateNode.containerInfo);break;case 10:var r=t.type._context,l=t.memoizedProps.value;Y(Ul,r._currentValue),r._currentValue=l;break;case 13:if(r=t.memoizedState,r!==null)return r.dehydrated!==null?(Y(J,J.current&1),t.flags|=128,null):n&t.child.childLanes?fd(e,t,n):(Y(J,J.current&1),e=gt(e,t,n),e!==null?e.sibling:null);Y(J,J.current&1);break;case 19:if(r=(n&t.childLanes)!==0,e.flags&128){if(r)return pd(e,t,n);t.flags|=128}if(l=t.memoizedState,l!==null&&(l.rendering=null,l.tail=null,l.lastEffect=null),Y(J,J.current),r)break;return null;case 22:case 23:return t.lanes=0,ad(e,t,n)}return gt(e,t,n)}var md,$i,hd,vd;md=function(e,t){for(var n=t.child;n!==null;){if(n.tag===5||n.tag===6)e.appendChild(n.stateNode);else if(n.tag!==4&&n.child!==null){n.child.return=n,n=n.child;continue}if(n===t)break;for(;n.sibling===null;){if(n.return===null||n.return===t)return;n=n.return}n.sibling.return=n.return,n=n.sibling}};$i=function(){};hd=function(e,t,n,r){var l=e.memoizedProps;if(l!==r){e=t.stateNode,Gt(ot.current);var o=null;switch(n){case"input":l=ci(e,l),r=ci(e,r),o=[];break;case"select":l=b({},l,{value:void 0}),r=b({},r,{value:void 0}),o=[];break;case"textarea":l=pi(e,l),r=pi(e,r),o=[];break;default:typeof l.onClick!="function"&&typeof r.onClick=="function"&&(e.onclick=Al)}hi(n,r);var i;n=null;for(f in l)if(!r.hasOwnProperty(f)&&l.hasOwnProperty(f)&&l[f]!=null)if(f==="style"){var s=l[f];for(i in s)s.hasOwnProperty(i)&&(n||(n={}),n[i]="")}else f!=="dangerouslySetInnerHTML"&&f!=="children"&&f!=="suppressContentEditableWarning"&&f!=="suppressHydrationWarning"&&f!=="autoFocus"&&(pr.hasOwnProperty(f)?o||(o=[]):(o=o||[]).push(f,null));for(f in r){var a=r[f];if(s=l!=null?l[f]:void 0,r.hasOwnProperty(f)&&a!==s&&(a!=null||s!=null))if(f==="style")if(s){for(i in s)!s.hasOwnProperty(i)||a&&a.hasOwnProperty(i)||(n||(n={}),n[i]="");for(i in a)a.hasOwnProperty(i)&&s[i]!==a[i]&&(n||(n={}),n[i]=a[i])}else n||(o||(o=[]),o.push(f,n)),n=a;else f==="dangerouslySetInnerHTML"?(a=a?a.__html:void 0,s=s?s.__html:void 0,a!=null&&s!==a&&(o=o||[]).push(f,a)):f==="children"?typeof a!="string"&&typeof a!="number"||(o=o||[]).push(f,""+a):f!=="suppressContentEditableWarning"&&f!=="suppressHydrationWarning"&&(pr.hasOwnProperty(f)?(a!=null&&f==="onScroll"&&G("scroll",e),o||s===a||(o=[])):(o=o||[]).push(f,a))}n&&(o=o||[]).push("style",n);var f=o;(t.updateQueue=f)&&(t.flags|=4)}};vd=function(e,t,n,r){n!==r&&(t.flags|=4)};function Jn(e,t){if(!Z)switch(e.tailMode){case"hidden":t=e.tail;for(var n=null;t!==null;)t.alternate!==null&&(n=t),t=t.sibling;n===null?e.tail=null:n.sibling=null;break;case"collapsed":n=e.tail;for(var r=null;n!==null;)n.alternate!==null&&(r=n),n=n.sibling;r===null?t||e.tail===null?e.tail=null:e.tail.sibling=null:r.sibling=null}}function he(e){var t=e.alternate!==null&&e.alternate.child===e.child,n=0,r=0;if(t)for(var l=e.child;l!==null;)n|=l.lanes|l.childLanes,r|=l.subtreeFlags&14680064,r|=l.flags&14680064,l.return=e,l=l.sibling;else for(l=e.child;l!==null;)n|=l.lanes|l.childLanes,r|=l.subtreeFlags,r|=l.flags,l.return=e,l=l.sibling;return e.subtreeFlags|=r,e.childLanes=n,t}function sm(e,t,n){var r=t.pendingProps;switch(mu(t),t.tag){case 2:case 16:case 15:case 0:case 11:case 7:case 8:case 12:case 9:case 14:return he(t),null;case 1:return ze(t.type)&&Ml(),he(t),null;case 3:return r=t.stateNode,In(),X(_e),X(ge),Eu(),r.pendingContext&&(r.context=r.pendingContext,r.pendingContext=null),(e===null||e.child===null)&&(dl(t)?t.flags|=4:e===null||e.memoizedState.isDehydrated&&!(t.flags&256)||(t.flags|=1024,Ge!==null&&(Zi(Ge),Ge=null))),$i(e,t),he(t),null;case 5:Su(t);var l=Gt(_r.current);if(n=t.type,e!==null&&t.stateNode!=null)hd(e,t,n,r,l),e.ref!==t.ref&&(t.flags|=512,t.flags|=2097152);else{if(!r){if(t.stateNode===null)throw Error(C(166));return he(t),null}if(e=Gt(ot.current),dl(t)){r=t.stateNode,n=t.type;var o=t.memoizedProps;switch(r[rt]=t,r[Er]=o,e=(t.mode&1)!==0,n){case"dialog":G("cancel",r),G("close",r);break;case"iframe":case"object":case"embed":G("load",r);break;case"video":case"audio":for(l=0;l<rr.length;l++)G(rr[l],r);break;case"source":G("error",r);break;case"img":case"image":case"link":G("error",r),G("load",r);break;case"details":G("toggle",r);break;case"input":Is(r,o),G("invalid",r);break;case"select":r._wrapperState={wasMultiple:!!o.multiple},G("invalid",r);break;case"textarea":Ms(r,o),G("invalid",r)}hi(n,o),l=null;for(var i in o)if(o.hasOwnProperty(i)){var s=o[i];i==="children"?typeof s=="string"?r.textContent!==s&&(o.suppressHydrationWarning!==!0&&cl(r.textContent,s,e),l=["children",s]):typeof s=="number"&&r.textContent!==""+s&&(o.suppressHydrationWarning!==!0&&cl(r.textContent,s,e),l=["children",""+s]):pr.hasOwnProperty(i)&&s!=null&&i==="onScroll"&&G("scroll",r)}switch(n){case"input":qr(r),As(r,o,!0);break;case"textarea":qr(r),Fs(r);break;case"select":case"option":break;default:typeof o.onClick=="function"&&(r.onclick=Al)}r=l,t.updateQueue=r,r!==null&&(t.flags|=4)}else{i=l.nodeType===9?l:l.ownerDocument,e==="http://www.w3.org/1999/xhtml"&&(e=Ha(n)),e==="http://www.w3.org/1999/xhtml"?n==="script"?(e=i.createElement("div"),e.innerHTML="<script><\/script>",e=e.removeChild(e.firstChild)):typeof r.is=="string"?e=i.createElement(n,{is:r.is}):(e=i.createElement(n),n==="select"&&(i=e,r.multiple?i.multiple=!0:r.size&&(i.size=r.size))):e=i.createElementNS(e,n),e[rt]=t,e[Er]=r,md(e,t,!1,!1),t.stateNode=e;e:{switch(i=vi(n,r),n){case"dialog":G("cancel",e),G("close",e),l=r;break;case"iframe":case"object":case"embed":G("load",e),l=r;break;case"video":case"audio":for(l=0;l<rr.length;l++)G(rr[l],e);l=r;break;case"source":G("error",e),l=r;break;case"img":case"image":case"link":G("error",e),G("load",e),l=r;break;case"details":G("toggle",e),l=r;break;case"input":Is(e,r),l=ci(e,r),G("invalid",e);break;case"option":l=r;break;case"select":e._wrapperState={wasMultiple:!!r.multiple},l=b({},r,{value:void 0}),G("invalid",e);break;case"textarea":Ms(e,r),l=pi(e,r),G("invalid",e);break;default:l=r}hi(n,l),s=l;for(o in s)if(s.hasOwnProperty(o)){var a=s[o];o==="style"?Ya(e,a):o==="dangerouslySetInnerHTML"?(a=a?a.__html:void 0,a!=null&&Qa(e,a)):o==="children"?typeof a=="string"?(n!=="textarea"||a!=="")&&mr(e,a):typeof a=="number"&&mr(e,""+a):o!=="suppressContentEditableWarning"&&o!=="suppressHydrationWarning"&&o!=="autoFocus"&&(pr.hasOwnProperty(o)?a!=null&&o==="onScroll"&&G("scroll",e):a!=null&&bi(e,o,a,i))}switch(n){case"input":qr(e),As(e,r,!1);break;case"textarea":qr(e),Fs(e);break;case"option":r.value!=null&&e.setAttribute("value",""+jt(r.value));break;case"select":e.multiple=!!r.multiple,o=r.value,o!=null?En(e,!!r.multiple,o,!1):r.defaultValue!=null&&En(e,!!r.multiple,r.defaultValue,!0);break;default:typeof l.onClick=="function"&&(e.onclick=Al)}switch(n){case"button":case"input":case"select":case"textarea":r=!!r.autoFocus;break e;case"img":r=!0;break e;default:r=!1}}r&&(t.flags|=4)}t.ref!==null&&(t.flags|=512,t.flags|=2097152)}return he(t),null;case 6:if(e&&t.stateNode!=null)vd(e,t,e.memoizedProps,r);else{if(typeof r!="string"&&t.stateNode===null)throw Error(C(166));if(n=Gt(_r.current),Gt(ot.current),dl(t)){if(r=t.stateNode,n=t.memoizedProps,r[rt]=t,(o=r.nodeValue!==n)&&(e=Re,e!==null))switch(e.tag){case 3:cl(r.nodeValue,n,(e.mode&1)!==0);break;case 5:e.memoizedProps.suppressHydrationWarning!==!0&&cl(r.nodeValue,n,(e.mode&1)!==0)}o&&(t.flags|=4)}else r=(n.nodeType===9?n:n.ownerDocument).createTextNode(r),r[rt]=t,t.stateNode=r}return he(t),null;case 13:if(X(J),r=t.memoizedState,e===null||e.memoizedState!==null&&e.memoizedState.dehydrated!==null){if(Z&&Te!==null&&t.mode&1&&!(t.flags&128))Ac(),Rn(),t.flags|=98560,o=!1;else if(o=dl(t),r!==null&&r.dehydrated!==null){if(e===null){if(!o)throw Error(C(318));if(o=t.memoizedState,o=o!==null?o.dehydrated:null,!o)throw Error(C(317));o[rt]=t}else Rn(),!(t.flags&128)&&(t.memoizedState=null),t.flags|=4;he(t),o=!1}else Ge!==null&&(Zi(Ge),Ge=null),o=!0;if(!o)return t.flags&65536?t:null}return t.flags&128?(t.lanes=n,t):(r=r!==null,r!==(e!==null&&e.memoizedState!==null)&&r&&(t.child.flags|=8192,t.mode&1&&(e===null||J.current&1?oe===0&&(oe=3):Mu())),t.updateQueue!==null&&(t.flags|=4),he(t),null);case 4:return In(),$i(e,t),e===null&&kr(t.stateNode.containerInfo),he(t),null;case 10:return yu(t.type._context),he(t),null;case 17:return ze(t.type)&&Ml(),he(t),null;case 19:if(X(J),o=t.memoizedState,o===null)return he(t),null;if(r=(t.flags&128)!==0,i=o.rendering,i===null)if(r)Jn(o,!1);else{if(oe!==0||e!==null&&e.flags&128)for(e=t.child;e!==null;){if(i=$l(e),i!==null){for(t.flags|=128,Jn(o,!1),r=i.updateQueue,r!==null&&(t.updateQueue=r,t.flags|=4),t.subtreeFlags=0,r=n,n=t.child;n!==null;)o=n,e=r,o.flags&=14680066,i=o.alternate,i===null?(o.childLanes=0,o.lanes=e,o.child=null,o.subtreeFlags=0,o.memoizedProps=null,o.memoizedState=null,o.updateQueue=null,o.dependencies=null,o.stateNode=null):(o.childLanes=i.childLanes,o.lanes=i.lanes,o.child=i.child,o.subtreeFlags=0,o.deletions=null,o.memoizedProps=i.memoizedProps,o.memoizedState=i.memoizedState,o.updateQueue=i.updateQueue,o.type=i.type,e=i.dependencies,o.dependencies=e===null?null:{lanes:e.lanes,firstContext:e.firstContext}),n=n.sibling;return Y(J,J.current&1|2),t.child}e=e.sibling}o.tail!==null&&te()>Mn&&(t.flags|=128,r=!0,Jn(o,!1),t.lanes=4194304)}else{if(!r)if(e=$l(i),e!==null){if(t.flags|=128,r=!0,n=e.updateQueue,n!==null&&(t.updateQueue=n,t.flags|=4),Jn(o,!0),o.tail===null&&o.tailMode==="hidden"&&!i.alternate&&!Z)return he(t),null}else 2*te()-o.renderingStartTime>Mn&&n!==1073741824&&(t.flags|=128,r=!0,Jn(o,!1),t.lanes=4194304);o.isBackwards?(i.sibling=t.child,t.child=i):(n=o.last,n!==null?n.sibling=i:t.child=i,o.last=i)}return o.tail!==null?(t=o.tail,o.rendering=t,o.tail=t.sibling,o.renderingStartTime=te(),t.sibling=null,n=J.current,Y(J,r?n&1|2:n&1),t):(he(t),null);case 22:case 23:return Au(),r=t.memoizedState!==null,e!==null&&e.memoizedState!==null!==r&&(t.flags|=8192),r&&t.mode&1?Pe&1073741824&&(he(t),t.subtreeFlags&6&&(t.flags|=8192)):he(t),null;case 24:return null;case 25:return null}throw Error(C(156,t.tag))}function am(e,t){switch(mu(t),t.tag){case 1:return ze(t.type)&&Ml(),e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 3:return In(),X(_e),X(ge),Eu(),e=t.flags,e&65536&&!(e&128)?(t.flags=e&-65537|128,t):null;case 5:return Su(t),null;case 13:if(X(J),e=t.memoizedState,e!==null&&e.dehydrated!==null){if(t.alternate===null)throw Error(C(340));Rn()}return e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 19:return X(J),null;case 4:return In(),null;case 10:return yu(t.type._context),null;case 22:case 23:return Au(),null;case 24:return null;default:return null}}var ml=!1,ve=!1,cm=typeof WeakSet=="function"?WeakSet:Set,P=null;function kn(e,t){var n=e.ref;if(n!==null)if(typeof n=="function")try{n(null)}catch(r){ee(e,t,r)}else n.current=null}function Wi(e,t,n){try{n()}catch(r){ee(e,t,r)}}var za=!1;function dm(e,t){if(zi=Rl,e=kc(),fu(e)){if("selectionStart"in e)var n={start:e.selectionStart,end:e.selectionEnd};else e:{n=(n=e.ownerDocument)&&n.defaultView||window;var r=n.getSelection&&n.getSelection();if(r&&r.rangeCount!==0){n=r.anchorNode;var l=r.anchorOffset,o=r.focusNode;r=r.focusOffset;try{n.nodeType,o.nodeType}catch{n=null;break e}var i=0,s=-1,a=-1,f=0,y=0,g=e,w=null;t:for(;;){for(var L;g!==n||l!==0&&g.nodeType!==3||(s=i+l),g!==o||r!==0&&g.nodeType!==3||(a=i+r),g.nodeType===3&&(i+=g.nodeValue.length),(L=g.firstChild)!==null;)w=g,g=L;for(;;){if(g===e)break t;if(w===n&&++f===l&&(s=i),w===o&&++y===r&&(a=i),(L=g.nextSibling)!==null)break;g=w,w=g.parentNode}g=L}n=s===-1||a===-1?null:{start:s,end:a}}else n=null}n=n||{start:0,end:0}}else n=null;for(Li={focusedElem:e,selectionRange:n},Rl=!1,P=t;P!==null;)if(t=P,e=t.child,(t.subtreeFlags&1028)!==0&&e!==null)e.return=t,P=e;else for(;P!==null;){t=P;try{var E=t.alternate;if(t.flags&1024)switch(t.tag){case 0:case 11:case 15:break;case 1:if(E!==null){var z=E.memoizedProps,M=E.memoizedState,p=t.stateNode,c=p.getSnapshotBeforeUpdate(t.elementType===t.type?z:Ke(t.type,z),M);p.__reactInternalSnapshotBeforeUpdate=c}break;case 3:var m=t.stateNode.containerInfo;m.nodeType===1?m.textContent="":m.nodeType===9&&m.documentElement&&m.removeChild(m.documentElement);break;case 5:case 6:case 4:case 17:break;default:throw Error(C(163))}}catch(S){ee(t,t.return,S)}if(e=t.sibling,e!==null){e.return=t.return,P=e;break}P=t.return}return E=za,za=!1,E}function cr(e,t,n){var r=t.updateQueue;if(r=r!==null?r.lastEffect:null,r!==null){var l=r=r.next;do{if((l.tag&e)===e){var o=l.destroy;l.destroy=void 0,o!==void 0&&Wi(t,n,o)}l=l.next}while(l!==r)}}function lo(e,t){if(t=t.updateQueue,t=t!==null?t.lastEffect:null,t!==null){var n=t=t.next;do{if((n.tag&e)===e){var r=n.create;n.destroy=r()}n=n.next}while(n!==t)}}function Hi(e){var t=e.ref;if(t!==null){var n=e.stateNode;switch(e.tag){case 5:e=n;break;default:e=n}typeof t=="function"?t(e):t.current=e}}function gd(e){var t=e.alternate;t!==null&&(e.alternate=null,gd(t)),e.child=null,e.deletions=null,e.sibling=null,e.tag===5&&(t=e.stateNode,t!==null&&(delete t[rt],delete t[Er],delete t[Ti],delete t[Yp],delete t[Gp])),e.stateNode=null,e.return=null,e.dependencies=null,e.memoizedProps=null,e.memoizedState=null,e.pendingProps=null,e.stateNode=null,e.updateQueue=null}function yd(e){return e.tag===5||e.tag===3||e.tag===4}function La(e){e:for(;;){for(;e.sibling===null;){if(e.return===null||yd(e.return))return null;e=e.return}for(e.sibling.return=e.return,e=e.sibling;e.tag!==5&&e.tag!==6&&e.tag!==18;){if(e.flags&2||e.child===null||e.tag===4)continue e;e.child.return=e,e=e.child}if(!(e.flags&2))return e.stateNode}}function Qi(e,t,n){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?n.nodeType===8?n.parentNode.insertBefore(e,t):n.insertBefore(e,t):(n.nodeType===8?(t=n.parentNode,t.insertBefore(e,n)):(t=n,t.appendChild(e)),n=n._reactRootContainer,n!=null||t.onclick!==null||(t.onclick=Al));else if(r!==4&&(e=e.child,e!==null))for(Qi(e,t,n),e=e.sibling;e!==null;)Qi(e,t,n),e=e.sibling}function Ki(e,t,n){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?n.insertBefore(e,t):n.appendChild(e);else if(r!==4&&(e=e.child,e!==null))for(Ki(e,t,n),e=e.sibling;e!==null;)Ki(e,t,n),e=e.sibling}var ae=null,Ye=!1;function Et(e,t,n){for(n=n.child;n!==null;)wd(e,t,n),n=n.sibling}function wd(e,t,n){if(lt&&typeof lt.onCommitFiberUnmount=="function")try{lt.onCommitFiberUnmount(Zl,n)}catch{}switch(n.tag){case 5:ve||kn(n,t);case 6:var r=ae,l=Ye;ae=null,Et(e,t,n),ae=r,Ye=l,ae!==null&&(Ye?(e=ae,n=n.stateNode,e.nodeType===8?e.parentNode.removeChild(n):e.removeChild(n)):ae.removeChild(n.stateNode));break;case 18:ae!==null&&(Ye?(e=ae,n=n.stateNode,e.nodeType===8?Xo(e.parentNode,n):e.nodeType===1&&Xo(e,n),yr(e)):Xo(ae,n.stateNode));break;case 4:r=ae,l=Ye,ae=n.stateNode.containerInfo,Ye=!0,Et(e,t,n),ae=r,Ye=l;break;case 0:case 11:case 14:case 15:if(!ve&&(r=n.updateQueue,r!==null&&(r=r.lastEffect,r!==null))){l=r=r.next;do{var o=l,i=o.destroy;o=o.tag,i!==void 0&&(o&2||o&4)&&Wi(n,t,i),l=l.next}while(l!==r)}Et(e,t,n);break;case 1:if(!ve&&(kn(n,t),r=n.stateNode,typeof r.componentWillUnmount=="function"))try{r.props=n.memoizedProps,r.state=n.memoizedState,r.componentWillUnmount()}catch(s){ee(n,t,s)}Et(e,t,n);break;case 21:Et(e,t,n);break;case 22:n.mode&1?(ve=(r=ve)||n.memoizedState!==null,Et(e,t,n),ve=r):Et(e,t,n);break;default:Et(e,t,n)}}function Na(e){var t=e.updateQueue;if(t!==null){e.updateQueue=null;var n=e.stateNode;n===null&&(n=e.stateNode=new cm),t.forEach(function(r){var l=xm.bind(null,e,r);n.has(r)||(n.add(r),r.then(l,l))})}}function Qe(e,t){var n=t.deletions;if(n!==null)for(var r=0;r<n.length;r++){var l=n[r];try{var o=e,i=t,s=i;e:for(;s!==null;){switch(s.tag){case 5:ae=s.stateNode,Ye=!1;break e;case 3:ae=s.stateNode.containerInfo,Ye=!0;break e;case 4:ae=s.stateNode.containerInfo,Ye=!0;break e}s=s.return}if(ae===null)throw Error(C(160));wd(o,i,l),ae=null,Ye=!1;var a=l.alternate;a!==null&&(a.return=null),l.return=null}catch(f){ee(l,t,f)}}if(t.subtreeFlags&12854)for(t=t.child;t!==null;)xd(t,e),t=t.sibling}function xd(e,t){var n=e.alternate,r=e.flags;switch(e.tag){case 0:case 11:case 14:case 15:if(Qe(t,e),tt(e),r&4){try{cr(3,e,e.return),lo(3,e)}catch(z){ee(e,e.return,z)}try{cr(5,e,e.return)}catch(z){ee(e,e.return,z)}}break;case 1:Qe(t,e),tt(e),r&512&&n!==null&&kn(n,n.return);break;case 5:if(Qe(t,e),tt(e),r&512&&n!==null&&kn(n,n.return),e.flags&32){var l=e.stateNode;try{mr(l,"")}catch(z){ee(e,e.return,z)}}if(r&4&&(l=e.stateNode,l!=null)){var o=e.memoizedProps,i=n!==null?n.memoizedProps:o,s=e.type,a=e.updateQueue;if(e.updateQueue=null,a!==null)try{s==="input"&&o.type==="radio"&&o.name!=null&&$a(l,o),vi(s,i);var f=vi(s,o);for(i=0;i<a.length;i+=2){var y=a[i],g=a[i+1];y==="style"?Ya(l,g):y==="dangerouslySetInnerHTML"?Qa(l,g):y==="children"?mr(l,g):bi(l,y,g,f)}switch(s){case"input":di(l,o);break;case"textarea":Wa(l,o);break;case"select":var w=l._wrapperState.wasMultiple;l._wrapperState.wasMultiple=!!o.multiple;var L=o.value;L!=null?En(l,!!o.multiple,L,!1):w!==!!o.multiple&&(o.defaultValue!=null?En(l,!!o.multiple,o.defaultValue,!0):En(l,!!o.multiple,o.multiple?[]:"",!1))}l[Er]=o}catch(z){ee(e,e.return,z)}}break;case 6:if(Qe(t,e),tt(e),r&4){if(e.stateNode===null)throw Error(C(162));l=e.stateNode,o=e.memoizedProps;try{l.nodeValue=o}catch(z){ee(e,e.return,z)}}break;case 3:if(Qe(t,e),tt(e),r&4&&n!==null&&n.memoizedState.isDehydrated)try{yr(t.containerInfo)}catch(z){ee(e,e.return,z)}break;case 4:Qe(t,e),tt(e);break;case 13:Qe(t,e),tt(e),l=e.child,l.flags&8192&&(o=l.memoizedState!==null,l.stateNode.isHidden=o,!o||l.alternate!==null&&l.alternate.memoizedState!==null||(Ou=te())),r&4&&Na(e);break;case 22:if(y=n!==null&&n.memoizedState!==null,e.mode&1?(ve=(f=ve)||y,Qe(t,e),ve=f):Qe(t,e),tt(e),r&8192){if(f=e.memoizedState!==null,(e.stateNode.isHidden=f)&&!y&&e.mode&1)for(P=e,y=e.child;y!==null;){for(g=P=y;P!==null;){switch(w=P,L=w.child,w.tag){case 0:case 11:case 14:case 15:cr(4,w,w.return);break;case 1:kn(w,w.return);var E=w.stateNode;if(typeof E.componentWillUnmount=="function"){r=w,n=w.return;try{t=r,E.props=t.memoizedProps,E.state=t.memoizedState,E.componentWillUnmount()}catch(z){ee(r,n,z)}}break;case 5:kn(w,w.return);break;case 22:if(w.memoizedState!==null){Ta(g);continue}}L!==null?(L.return=w,P=L):Ta(g)}y=y.sibling}e:for(y=null,g=e;;){if(g.tag===5){if(y===null){y=g;try{l=g.stateNode,f?(o=l.style,typeof o.setProperty=="function"?o.setProperty("display","none","important"):o.display="none"):(s=g.stateNode,a=g.memoizedProps.style,i=a!=null&&a.hasOwnProperty("display")?a.display:null,s.style.display=Ka("display",i))}catch(z){ee(e,e.return,z)}}}else if(g.tag===6){if(y===null)try{g.stateNode.nodeValue=f?"":g.memoizedProps}catch(z){ee(e,e.return,z)}}else if((g.tag!==22&&g.tag!==23||g.memoizedState===null||g===e)&&g.child!==null){g.child.return=g,g=g.child;continue}if(g===e)break e;for(;g.sibling===null;){if(g.return===null||g.return===e)break e;y===g&&(y=null),g=g.return}y===g&&(y=null),g.sibling.return=g.return,g=g.sibling}}break;case 19:Qe(t,e),tt(e),r&4&&Na(e);break;case 21:break;default:Qe(t,e),tt(e)}}function tt(e){var t=e.flags;if(t&2){try{e:{for(var n=e.return;n!==null;){if(yd(n)){var r=n;break e}n=n.return}throw Error(C(160))}switch(r.tag){case 5:var l=r.stateNode;r.flags&32&&(mr(l,""),r.flags&=-33);var o=La(e);Ki(e,o,l);break;case 3:case 4:var i=r.stateNode.containerInfo,s=La(e);Qi(e,s,i);break;default:throw Error(C(161))}}catch(a){ee(e,e.return,a)}e.flags&=-3}t&4096&&(e.flags&=-4097)}function fm(e,t,n){P=e,kd(e,t,n)}function kd(e,t,n){for(var r=(e.mode&1)!==0;P!==null;){var l=P,o=l.child;if(l.tag===22&&r){var i=l.memoizedState!==null||ml;if(!i){var s=l.alternate,a=s!==null&&s.memoizedState!==null||ve;s=ml;var f=ve;if(ml=i,(ve=a)&&!f)for(P=l;P!==null;)i=P,a=i.child,i.tag===22&&i.memoizedState!==null?Ra(l):a!==null?(a.return=i,P=a):Ra(l);for(;o!==null;)P=o,kd(o,t,n),o=o.sibling;P=l,ml=s,ve=f}Pa(e,t,n)}else l.subtreeFlags&8772&&o!==null?(o.return=l,P=o):Pa(e,t,n)}}function Pa(e){for(;P!==null;){var t=P;if(t.flags&8772){var n=t.alternate;try{if(t.flags&8772)switch(t.tag){case 0:case 11:case 15:ve||lo(5,t);break;case 1:var r=t.stateNode;if(t.flags&4&&!ve)if(n===null)r.componentDidMount();else{var l=t.elementType===t.type?n.memoizedProps:Ke(t.type,n.memoizedProps);r.componentDidUpdate(l,n.memoizedState,r.__reactInternalSnapshotBeforeUpdate)}var o=t.updateQueue;o!==null&&pa(t,o,r);break;case 3:var i=t.updateQueue;if(i!==null){if(n=null,t.child!==null)switch(t.child.tag){case 5:n=t.child.stateNode;break;case 1:n=t.child.stateNode}pa(t,i,n)}break;case 5:var s=t.stateNode;if(n===null&&t.flags&4){n=s;var a=t.memoizedProps;switch(t.type){case"button":case"input":case"select":case"textarea":a.autoFocus&&n.focus();break;case"img":a.src&&(n.src=a.src)}}break;case 6:break;case 4:break;case 12:break;case 13:if(t.memoizedState===null){var f=t.alternate;if(f!==null){var y=f.memoizedState;if(y!==null){var g=y.dehydrated;g!==null&&yr(g)}}}break;case 19:case 17:case 21:case 22:case 23:case 25:break;default:throw Error(C(163))}ve||t.flags&512&&Hi(t)}catch(w){ee(t,t.return,w)}}if(t===e){P=null;break}if(n=t.sibling,n!==null){n.return=t.return,P=n;break}P=t.return}}function Ta(e){for(;P!==null;){var t=P;if(t===e){P=null;break}var n=t.sibling;if(n!==null){n.return=t.return,P=n;break}P=t.return}}function Ra(e){for(;P!==null;){var t=P;try{switch(t.tag){case 0:case 11:case 15:var n=t.return;try{lo(4,t)}catch(a){ee(t,n,a)}break;case 1:var r=t.stateNode;if(typeof r.componentDidMount=="function"){var l=t.return;try{r.componentDidMount()}catch(a){ee(t,l,a)}}var o=t.return;try{Hi(t)}catch(a){ee(t,o,a)}break;case 5:var i=t.return;try{Hi(t)}catch(a){ee(t,i,a)}}}catch(a){ee(t,t.return,a)}if(t===e){P=null;break}var s=t.sibling;if(s!==null){s.return=t.return,P=s;break}P=t.return}}var pm=Math.ceil,Ql=yt.ReactCurrentDispatcher,Tu=yt.ReactCurrentOwner,Ve=yt.ReactCurrentBatchConfig,W=0,se=null,ne=null,ce=0,Pe=0,Sn=Vt(0),oe=0,Pr=null,en=0,oo=0,Ru=0,dr=null,Ee=null,Ou=0,Mn=1/0,at=null,Kl=!1,Yi=null,Mt=null,hl=!1,Pt=null,Yl=0,fr=0,Gi=null,El=-1,Cl=0;function xe(){return W&6?te():El!==-1?El:El=te()}function Ft(e){return e.mode&1?W&2&&ce!==0?ce&-ce:Zp.transition!==null?(Cl===0&&(Cl=oc()),Cl):(e=Q,e!==0||(e=window.event,e=e===void 0?16:fc(e.type)),e):1}function Ze(e,t,n,r){if(50<fr)throw fr=0,Gi=null,Error(C(185));Tr(e,n,r),(!(W&2)||e!==se)&&(e===se&&(!(W&2)&&(oo|=n),oe===4&&Lt(e,ce)),Le(e,r),n===1&&W===0&&!(t.mode&1)&&(Mn=te()+500,to&&$t()))}function Le(e,t){var n=e.callbackNode;qf(e,t);var r=Tl(e,e===se?ce:0);if(r===0)n!==null&&Us(n),e.callbackNode=null,e.callbackPriority=0;else if(t=r&-r,e.callbackPriority!==t){if(n!=null&&Us(n),t===1)e.tag===0?Xp(Oa.bind(null,e)):Rc(Oa.bind(null,e)),Qp(function(){!(W&6)&&$t()}),n=null;else{switch(ic(r)){case 1:n=lu;break;case 4:n=rc;break;case 16:n=Pl;break;case 536870912:n=lc;break;default:n=Pl}n=Pd(n,Sd.bind(null,e))}e.callbackPriority=t,e.callbackNode=n}}function Sd(e,t){if(El=-1,Cl=0,W&6)throw Error(C(327));var n=e.callbackNode;if(Nn()&&e.callbackNode!==n)return null;var r=Tl(e,e===se?ce:0);if(r===0)return null;if(r&30||r&e.expiredLanes||t)t=Gl(e,r);else{t=r;var l=W;W|=2;var o=Cd();(se!==e||ce!==t)&&(at=null,Mn=te()+500,Xt(e,t));do try{vm();break}catch(s){Ed(e,s)}while(!0);gu(),Ql.current=o,W=l,ne!==null?t=0:(se=null,ce=0,t=oe)}if(t!==0){if(t===2&&(l=ki(e),l!==0&&(r=l,t=Xi(e,l))),t===1)throw n=Pr,Xt(e,0),Lt(e,r),Le(e,te()),n;if(t===6)Lt(e,r);else{if(l=e.current.alternate,!(r&30)&&!mm(l)&&(t=Gl(e,r),t===2&&(o=ki(e),o!==0&&(r=o,t=Xi(e,o))),t===1))throw n=Pr,Xt(e,0),Lt(e,r),Le(e,te()),n;switch(e.finishedWork=l,e.finishedLanes=r,t){case 0:case 1:throw Error(C(345));case 2:Qt(e,Ee,at);break;case 3:if(Lt(e,r),(r&130023424)===r&&(t=Ou+500-te(),10<t)){if(Tl(e,0)!==0)break;if(l=e.suspendedLanes,(l&r)!==r){xe(),e.pingedLanes|=e.suspendedLanes&l;break}e.timeoutHandle=Pi(Qt.bind(null,e,Ee,at),t);break}Qt(e,Ee,at);break;case 4:if(Lt(e,r),(r&4194240)===r)break;for(t=e.eventTimes,l=-1;0<r;){var i=31-Xe(r);o=1<<i,i=t[i],i>l&&(l=i),r&=~o}if(r=l,r=te()-r,r=(120>r?120:480>r?480:1080>r?1080:1920>r?1920:3e3>r?3e3:4320>r?4320:1960*pm(r/1960))-r,10<r){e.timeoutHandle=Pi(Qt.bind(null,e,Ee,at),r);break}Qt(e,Ee,at);break;case 5:Qt(e,Ee,at);break;default:throw Error(C(329))}}}return Le(e,te()),e.callbackNode===n?Sd.bind(null,e):null}function Xi(e,t){var n=dr;return e.current.memoizedState.isDehydrated&&(Xt(e,t).flags|=256),e=Gl(e,t),e!==2&&(t=Ee,Ee=n,t!==null&&Zi(t)),e}function Zi(e){Ee===null?Ee=e:Ee.push.apply(Ee,e)}function mm(e){for(var t=e;;){if(t.flags&16384){var n=t.updateQueue;if(n!==null&&(n=n.stores,n!==null))for(var r=0;r<n.length;r++){var l=n[r],o=l.getSnapshot;l=l.value;try{if(!Je(o(),l))return!1}catch{return!1}}}if(n=t.child,t.subtreeFlags&16384&&n!==null)n.return=t,t=n;else{if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return!0;t=t.return}t.sibling.return=t.return,t=t.sibling}}return!0}function Lt(e,t){for(t&=~Ru,t&=~oo,e.suspendedLanes|=t,e.pingedLanes&=~t,e=e.expirationTimes;0<t;){var n=31-Xe(t),r=1<<n;e[n]=-1,t&=~r}}function Oa(e){if(W&6)throw Error(C(327));Nn();var t=Tl(e,0);if(!(t&1))return Le(e,te()),null;var n=Gl(e,t);if(e.tag!==0&&n===2){var r=ki(e);r!==0&&(t=r,n=Xi(e,r))}if(n===1)throw n=Pr,Xt(e,0),Lt(e,t),Le(e,te()),n;if(n===6)throw Error(C(345));return e.finishedWork=e.current.alternate,e.finishedLanes=t,Qt(e,Ee,at),Le(e,te()),null}function Iu(e,t){var n=W;W|=1;try{return e(t)}finally{W=n,W===0&&(Mn=te()+500,to&&$t())}}function tn(e){Pt!==null&&Pt.tag===0&&!(W&6)&&Nn();var t=W;W|=1;var n=Ve.transition,r=Q;try{if(Ve.transition=null,Q=1,e)return e()}finally{Q=r,Ve.transition=n,W=t,!(W&6)&&$t()}}function Au(){Pe=Sn.current,X(Sn)}function Xt(e,t){e.finishedWork=null,e.finishedLanes=0;var n=e.timeoutHandle;if(n!==-1&&(e.timeoutHandle=-1,Hp(n)),ne!==null)for(n=ne.return;n!==null;){var r=n;switch(mu(r),r.tag){case 1:r=r.type.childContextTypes,r!=null&&Ml();break;case 3:In(),X(_e),X(ge),Eu();break;case 5:Su(r);break;case 4:In();break;case 13:X(J);break;case 19:X(J);break;case 10:yu(r.type._context);break;case 22:case 23:Au()}n=n.return}if(se=e,ne=e=Dt(e.current,null),ce=Pe=t,oe=0,Pr=null,Ru=oo=en=0,Ee=dr=null,Yt!==null){for(t=0;t<Yt.length;t++)if(n=Yt[t],r=n.interleaved,r!==null){n.interleaved=null;var l=r.next,o=n.pending;if(o!==null){var i=o.next;o.next=l,r.next=i}n.pending=r}Yt=null}return e}function Ed(e,t){do{var n=ne;try{if(gu(),xl.current=Hl,Wl){for(var r=q.memoizedState;r!==null;){var l=r.queue;l!==null&&(l.pending=null),r=r.next}Wl=!1}if(bt=0,ue=le=q=null,ar=!1,zr=0,Tu.current=null,n===null||n.return===null){oe=1,Pr=t,ne=null;break}e:{var o=e,i=n.return,s=n,a=t;if(t=ce,s.flags|=32768,a!==null&&typeof a=="object"&&typeof a.then=="function"){var f=a,y=s,g=y.tag;if(!(y.mode&1)&&(g===0||g===11||g===15)){var w=y.alternate;w?(y.updateQueue=w.updateQueue,y.memoizedState=w.memoizedState,y.lanes=w.lanes):(y.updateQueue=null,y.memoizedState=null)}var L=wa(i);if(L!==null){L.flags&=-257,xa(L,i,s,o,t),L.mode&1&&ya(o,f,t),t=L,a=f;var E=t.updateQueue;if(E===null){var z=new Set;z.add(a),t.updateQueue=z}else E.add(a);break e}else{if(!(t&1)){ya(o,f,t),Mu();break e}a=Error(C(426))}}else if(Z&&s.mode&1){var M=wa(i);if(M!==null){!(M.flags&65536)&&(M.flags|=256),xa(M,i,s,o,t),hu(An(a,s));break e}}o=a=An(a,s),oe!==4&&(oe=2),dr===null?dr=[o]:dr.push(o),o=i;do{switch(o.tag){case 3:o.flags|=65536,t&=-t,o.lanes|=t;var p=id(o,a,t);fa(o,p);break e;case 1:s=a;var c=o.type,m=o.stateNode;if(!(o.flags&128)&&(typeof c.getDerivedStateFromError=="function"||m!==null&&typeof m.componentDidCatch=="function"&&(Mt===null||!Mt.has(m)))){o.flags|=65536,t&=-t,o.lanes|=t;var S=ud(o,s,t);fa(o,S);break e}}o=o.return}while(o!==null)}zd(n)}catch(N){t=N,ne===n&&n!==null&&(ne=n=n.return);continue}break}while(!0)}function Cd(){var e=Ql.current;return Ql.current=Hl,e===null?Hl:e}function Mu(){(oe===0||oe===3||oe===2)&&(oe=4),se===null||!(en&268435455)&&!(oo&268435455)||Lt(se,ce)}function Gl(e,t){var n=W;W|=2;var r=Cd();(se!==e||ce!==t)&&(at=null,Xt(e,t));do try{hm();break}catch(l){Ed(e,l)}while(!0);if(gu(),W=n,Ql.current=r,ne!==null)throw Error(C(261));return se=null,ce=0,oe}function hm(){for(;ne!==null;)_d(ne)}function vm(){for(;ne!==null&&!Wf();)_d(ne)}function _d(e){var t=Nd(e.alternate,e,Pe);e.memoizedProps=e.pendingProps,t===null?zd(e):ne=t,Tu.current=null}function zd(e){var t=e;do{var n=t.alternate;if(e=t.return,t.flags&32768){if(n=am(n,t),n!==null){n.flags&=32767,ne=n;return}if(e!==null)e.flags|=32768,e.subtreeFlags=0,e.deletions=null;else{oe=6,ne=null;return}}else if(n=sm(n,t,Pe),n!==null){ne=n;return}if(t=t.sibling,t!==null){ne=t;return}ne=t=e}while(t!==null);oe===0&&(oe=5)}function Qt(e,t,n){var r=Q,l=Ve.transition;try{Ve.transition=null,Q=1,gm(e,t,n,r)}finally{Ve.transition=l,Q=r}return null}function gm(e,t,n,r){do Nn();while(Pt!==null);if(W&6)throw Error(C(327));n=e.finishedWork;var l=e.finishedLanes;if(n===null)return null;if(e.finishedWork=null,e.finishedLanes=0,n===e.current)throw Error(C(177));e.callbackNode=null,e.callbackPriority=0;var o=n.lanes|n.childLanes;if(bf(e,o),e===se&&(ne=se=null,ce=0),!(n.subtreeFlags&2064)&&!(n.flags&2064)||hl||(hl=!0,Pd(Pl,function(){return Nn(),null})),o=(n.flags&15990)!==0,n.subtreeFlags&15990||o){o=Ve.transition,Ve.transition=null;var i=Q;Q=1;var s=W;W|=4,Tu.current=null,dm(e,n),xd(n,e),Up(Li),Rl=!!zi,Li=zi=null,e.current=n,fm(n,e,l),Hf(),W=s,Q=i,Ve.transition=o}else e.current=n;if(hl&&(hl=!1,Pt=e,Yl=l),o=e.pendingLanes,o===0&&(Mt=null),Yf(n.stateNode,r),Le(e,te()),t!==null)for(r=e.onRecoverableError,n=0;n<t.length;n++)l=t[n],r(l.value,{componentStack:l.stack,digest:l.digest});if(Kl)throw Kl=!1,e=Yi,Yi=null,e;return Yl&1&&e.tag!==0&&Nn(),o=e.pendingLanes,o&1?e===Gi?fr++:(fr=0,Gi=e):fr=0,$t(),null}function Nn(){if(Pt!==null){var e=ic(Yl),t=Ve.transition,n=Q;try{if(Ve.transition=null,Q=16>e?16:e,Pt===null)var r=!1;else{if(e=Pt,Pt=null,Yl=0,W&6)throw Error(C(331));var l=W;for(W|=4,P=e.current;P!==null;){var o=P,i=o.child;if(P.flags&16){var s=o.deletions;if(s!==null){for(var a=0;a<s.length;a++){var f=s[a];for(P=f;P!==null;){var y=P;switch(y.tag){case 0:case 11:case 15:cr(8,y,o)}var g=y.child;if(g!==null)g.return=y,P=g;else for(;P!==null;){y=P;var w=y.sibling,L=y.return;if(gd(y),y===f){P=null;break}if(w!==null){w.return=L,P=w;break}P=L}}}var E=o.alternate;if(E!==null){var z=E.child;if(z!==null){E.child=null;do{var M=z.sibling;z.sibling=null,z=M}while(z!==null)}}P=o}}if(o.subtreeFlags&2064&&i!==null)i.return=o,P=i;else e:for(;P!==null;){if(o=P,o.flags&2048)switch(o.tag){case 0:case 11:case 15:cr(9,o,o.return)}var p=o.sibling;if(p!==null){p.return=o.return,P=p;break e}P=o.return}}var c=e.current;for(P=c;P!==null;){i=P;var m=i.child;if(i.subtreeFlags&2064&&m!==null)m.return=i,P=m;else e:for(i=c;P!==null;){if(s=P,s.flags&2048)try{switch(s.tag){case 0:case 11:case 15:lo(9,s)}}catch(N){ee(s,s.return,N)}if(s===i){P=null;break e}var S=s.sibling;if(S!==null){S.return=s.return,P=S;break e}P=s.return}}if(W=l,$t(),lt&&typeof lt.onPostCommitFiberRoot=="function")try{lt.onPostCommitFiberRoot(Zl,e)}catch{}r=!0}return r}finally{Q=n,Ve.transition=t}}return!1}function Ia(e,t,n){t=An(n,t),t=id(e,t,1),e=At(e,t,1),t=xe(),e!==null&&(Tr(e,1,t),Le(e,t))}function ee(e,t,n){if(e.tag===3)Ia(e,e,n);else for(;t!==null;){if(t.tag===3){Ia(t,e,n);break}else if(t.tag===1){var r=t.stateNode;if(typeof t.type.getDerivedStateFromError=="function"||typeof r.componentDidCatch=="function"&&(Mt===null||!Mt.has(r))){e=An(n,e),e=ud(t,e,1),t=At(t,e,1),e=xe(),t!==null&&(Tr(t,1,e),Le(t,e));break}}t=t.return}}function ym(e,t,n){var r=e.pingCache;r!==null&&r.delete(t),t=xe(),e.pingedLanes|=e.suspendedLanes&n,se===e&&(ce&n)===n&&(oe===4||oe===3&&(ce&130023424)===ce&&500>te()-Ou?Xt(e,0):Ru|=n),Le(e,t)}function Ld(e,t){t===0&&(e.mode&1?(t=tl,tl<<=1,!(tl&130023424)&&(tl=4194304)):t=1);var n=xe();e=vt(e,t),e!==null&&(Tr(e,t,n),Le(e,n))}function wm(e){var t=e.memoizedState,n=0;t!==null&&(n=t.retryLane),Ld(e,n)}function xm(e,t){var n=0;switch(e.tag){case 13:var r=e.stateNode,l=e.memoizedState;l!==null&&(n=l.retryLane);break;case 19:r=e.stateNode;break;default:throw Error(C(314))}r!==null&&r.delete(t),Ld(e,n)}var Nd;Nd=function(e,t,n){if(e!==null)if(e.memoizedProps!==t.pendingProps||_e.current)Ce=!0;else{if(!(e.lanes&n)&&!(t.flags&128))return Ce=!1,um(e,t,n);Ce=!!(e.flags&131072)}else Ce=!1,Z&&t.flags&1048576&&Oc(t,jl,t.index);switch(t.lanes=0,t.tag){case 2:var r=t.type;Sl(e,t),e=t.pendingProps;var l=Tn(t,ge.current);Ln(t,n),l=_u(null,t,r,e,l,n);var o=zu();return t.flags|=1,typeof l=="object"&&l!==null&&typeof l.render=="function"&&l.$$typeof===void 0?(t.tag=1,t.memoizedState=null,t.updateQueue=null,ze(r)?(o=!0,Fl(t)):o=!1,t.memoizedState=l.state!==null&&l.state!==void 0?l.state:null,xu(t),l.updater=ro,t.stateNode=l,l._reactInternals=t,Fi(t,r,e,n),t=Ui(null,t,r,!0,o,n)):(t.tag=0,Z&&o&&pu(t),we(null,t,l,n),t=t.child),t;case 16:r=t.elementType;e:{switch(Sl(e,t),e=t.pendingProps,l=r._init,r=l(r._payload),t.type=r,l=t.tag=Sm(r),e=Ke(r,e),l){case 0:t=ji(null,t,r,e,n);break e;case 1:t=Ea(null,t,r,e,n);break e;case 11:t=ka(null,t,r,e,n);break e;case 14:t=Sa(null,t,r,Ke(r.type,e),n);break e}throw Error(C(306,r,""))}return t;case 0:return r=t.type,l=t.pendingProps,l=t.elementType===r?l:Ke(r,l),ji(e,t,r,l,n);case 1:return r=t.type,l=t.pendingProps,l=t.elementType===r?l:Ke(r,l),Ea(e,t,r,l,n);case 3:e:{if(dd(t),e===null)throw Error(C(387));r=t.pendingProps,o=t.memoizedState,l=o.element,jc(e,t),Vl(t,r,null,n);var i=t.memoizedState;if(r=i.element,o.isDehydrated)if(o={element:r,isDehydrated:!1,cache:i.cache,pendingSuspenseBoundaries:i.pendingSuspenseBoundaries,transitions:i.transitions},t.updateQueue.baseState=o,t.memoizedState=o,t.flags&256){l=An(Error(C(423)),t),t=Ca(e,t,r,n,l);break e}else if(r!==l){l=An(Error(C(424)),t),t=Ca(e,t,r,n,l);break e}else for(Te=It(t.stateNode.containerInfo.firstChild),Re=t,Z=!0,Ge=null,n=Fc(t,null,r,n),t.child=n;n;)n.flags=n.flags&-3|4096,n=n.sibling;else{if(Rn(),r===l){t=gt(e,t,n);break e}we(e,t,r,n)}t=t.child}return t;case 5:return Uc(t),e===null&&Ii(t),r=t.type,l=t.pendingProps,o=e!==null?e.memoizedProps:null,i=l.children,Ni(r,l)?i=null:o!==null&&Ni(r,o)&&(t.flags|=32),cd(e,t),we(e,t,i,n),t.child;case 6:return e===null&&Ii(t),null;case 13:return fd(e,t,n);case 4:return ku(t,t.stateNode.containerInfo),r=t.pendingProps,e===null?t.child=On(t,null,r,n):we(e,t,r,n),t.child;case 11:return r=t.type,l=t.pendingProps,l=t.elementType===r?l:Ke(r,l),ka(e,t,r,l,n);case 7:return we(e,t,t.pendingProps,n),t.child;case 8:return we(e,t,t.pendingProps.children,n),t.child;case 12:return we(e,t,t.pendingProps.children,n),t.child;case 10:e:{if(r=t.type._context,l=t.pendingProps,o=t.memoizedProps,i=l.value,Y(Ul,r._currentValue),r._currentValue=i,o!==null)if(Je(o.value,i)){if(o.children===l.children&&!_e.current){t=gt(e,t,n);break e}}else for(o=t.child,o!==null&&(o.return=t);o!==null;){var s=o.dependencies;if(s!==null){i=o.child;for(var a=s.firstContext;a!==null;){if(a.context===r){if(o.tag===1){a=pt(-1,n&-n),a.tag=2;var f=o.updateQueue;if(f!==null){f=f.shared;var y=f.pending;y===null?a.next=a:(a.next=y.next,y.next=a),f.pending=a}}o.lanes|=n,a=o.alternate,a!==null&&(a.lanes|=n),Ai(o.return,n,t),s.lanes|=n;break}a=a.next}}else if(o.tag===10)i=o.type===t.type?null:o.child;else if(o.tag===18){if(i=o.return,i===null)throw Error(C(341));i.lanes|=n,s=i.alternate,s!==null&&(s.lanes|=n),Ai(i,n,t),i=o.sibling}else i=o.child;if(i!==null)i.return=o;else for(i=o;i!==null;){if(i===t){i=null;break}if(o=i.sibling,o!==null){o.return=i.return,i=o;break}i=i.return}o=i}we(e,t,l.children,n),t=t.child}return t;case 9:return l=t.type,r=t.pendingProps.children,Ln(t,n),l=$e(l),r=r(l),t.flags|=1,we(e,t,r,n),t.child;case 14:return r=t.type,l=Ke(r,t.pendingProps),l=Ke(r.type,l),Sa(e,t,r,l,n);case 15:return sd(e,t,t.type,t.pendingProps,n);case 17:return r=t.type,l=t.pendingProps,l=t.elementType===r?l:Ke(r,l),Sl(e,t),t.tag=1,ze(r)?(e=!0,Fl(t)):e=!1,Ln(t,n),od(t,r,l),Fi(t,r,l,n),Ui(null,t,r,!0,e,n);case 19:return pd(e,t,n);case 22:return ad(e,t,n)}throw Error(C(156,t.tag))};function Pd(e,t){return nc(e,t)}function km(e,t,n,r){this.tag=e,this.key=n,this.sibling=this.child=this.return=this.stateNode=this.type=this.elementType=null,this.index=0,this.ref=null,this.pendingProps=t,this.dependencies=this.memoizedState=this.updateQueue=this.memoizedProps=null,this.mode=r,this.subtreeFlags=this.flags=0,this.deletions=null,this.childLanes=this.lanes=0,this.alternate=null}function Be(e,t,n,r){return new km(e,t,n,r)}function Fu(e){return e=e.prototype,!(!e||!e.isReactComponent)}function Sm(e){if(typeof e=="function")return Fu(e)?1:0;if(e!=null){if(e=e.$$typeof,e===tu)return 11;if(e===nu)return 14}return 2}function Dt(e,t){var n=e.alternate;return n===null?(n=Be(e.tag,t,e.key,e.mode),n.elementType=e.elementType,n.type=e.type,n.stateNode=e.stateNode,n.alternate=e,e.alternate=n):(n.pendingProps=t,n.type=e.type,n.flags=0,n.subtreeFlags=0,n.deletions=null),n.flags=e.flags&14680064,n.childLanes=e.childLanes,n.lanes=e.lanes,n.child=e.child,n.memoizedProps=e.memoizedProps,n.memoizedState=e.memoizedState,n.updateQueue=e.updateQueue,t=e.dependencies,n.dependencies=t===null?null:{lanes:t.lanes,firstContext:t.firstContext},n.sibling=e.sibling,n.index=e.index,n.ref=e.ref,n}function _l(e,t,n,r,l,o){var i=2;if(r=e,typeof e=="function")Fu(e)&&(i=1);else if(typeof e=="string")i=5;else e:switch(e){case fn:return Zt(n.children,l,o,t);case eu:i=8,l|=8;break;case ii:return e=Be(12,n,t,l|2),e.elementType=ii,e.lanes=o,e;case ui:return e=Be(13,n,t,l),e.elementType=ui,e.lanes=o,e;case si:return e=Be(19,n,t,l),e.elementType=si,e.lanes=o,e;case Ua:return io(n,l,o,t);default:if(typeof e=="object"&&e!==null)switch(e.$$typeof){case Da:i=10;break e;case ja:i=9;break e;case tu:i=11;break e;case nu:i=14;break e;case Ct:i=16,r=null;break e}throw Error(C(130,e==null?e:typeof e,""))}return t=Be(i,n,t,l),t.elementType=e,t.type=r,t.lanes=o,t}function Zt(e,t,n,r){return e=Be(7,e,r,t),e.lanes=n,e}function io(e,t,n,r){return e=Be(22,e,r,t),e.elementType=Ua,e.lanes=n,e.stateNode={isHidden:!1},e}function ri(e,t,n){return e=Be(6,e,null,t),e.lanes=n,e}function li(e,t,n){return t=Be(4,e.children!==null?e.children:[],e.key,t),t.lanes=n,t.stateNode={containerInfo:e.containerInfo,pendingChildren:null,implementation:e.implementation},t}function Em(e,t,n,r,l){this.tag=t,this.containerInfo=e,this.finishedWork=this.pingCache=this.current=this.pendingChildren=null,this.timeoutHandle=-1,this.callbackNode=this.pendingContext=this.context=null,this.callbackPriority=0,this.eventTimes=Vo(0),this.expirationTimes=Vo(-1),this.entangledLanes=this.finishedLanes=this.mutableReadLanes=this.expiredLanes=this.pingedLanes=this.suspendedLanes=this.pendingLanes=0,this.entanglements=Vo(0),this.identifierPrefix=r,this.onRecoverableError=l,this.mutableSourceEagerHydrationData=null}function Du(e,t,n,r,l,o,i,s,a){return e=new Em(e,t,n,s,a),t===1?(t=1,o===!0&&(t|=8)):t=0,o=Be(3,null,null,t),e.current=o,o.stateNode=e,o.memoizedState={element:r,isDehydrated:n,cache:null,transitions:null,pendingSuspenseBoundaries:null},xu(o),e}function Cm(e,t,n){var r=3<arguments.length&&arguments[3]!==void 0?arguments[3]:null;return{$$typeof:dn,key:r==null?null:""+r,children:e,containerInfo:t,implementation:n}}function Td(e){if(!e)return Ut;e=e._reactInternals;e:{if(rn(e)!==e||e.tag!==1)throw Error(C(170));var t=e;do{switch(t.tag){case 3:t=t.stateNode.context;break e;case 1:if(ze(t.type)){t=t.stateNode.__reactInternalMemoizedMergedChildContext;break e}}t=t.return}while(t!==null);throw Error(C(171))}if(e.tag===1){var n=e.type;if(ze(n))return Tc(e,n,t)}return t}function Rd(e,t,n,r,l,o,i,s,a){return e=Du(n,r,!0,e,l,o,i,s,a),e.context=Td(null),n=e.current,r=xe(),l=Ft(n),o=pt(r,l),o.callback=t??null,At(n,o,l),e.current.lanes=l,Tr(e,l,r),Le(e,r),e}function uo(e,t,n,r){var l=t.current,o=xe(),i=Ft(l);return n=Td(n),t.context===null?t.context=n:t.pendingContext=n,t=pt(o,i),t.payload={element:e},r=r===void 0?null:r,r!==null&&(t.callback=r),e=At(l,t,i),e!==null&&(Ze(e,l,i,o),wl(e,l,i)),i}function Xl(e){if(e=e.current,!e.child)return null;switch(e.child.tag){case 5:return e.child.stateNode;default:return e.child.stateNode}}function Aa(e,t){if(e=e.memoizedState,e!==null&&e.dehydrated!==null){var n=e.retryLane;e.retryLane=n!==0&&n<t?n:t}}function ju(e,t){Aa(e,t),(e=e.alternate)&&Aa(e,t)}function _m(){return null}var Od=typeof reportError=="function"?reportError:function(e){console.error(e)};function Uu(e){this._internalRoot=e}so.prototype.render=Uu.prototype.render=function(e){var t=this._internalRoot;if(t===null)throw Error(C(409));uo(e,t,null,null)};so.prototype.unmount=Uu.prototype.unmount=function(){var e=this._internalRoot;if(e!==null){this._internalRoot=null;var t=e.containerInfo;tn(function(){uo(null,e,null,null)}),t[ht]=null}};function so(e){this._internalRoot=e}so.prototype.unstable_scheduleHydration=function(e){if(e){var t=ac();e={blockedOn:null,target:e,priority:t};for(var n=0;n<zt.length&&t!==0&&t<zt[n].priority;n++);zt.splice(n,0,e),n===0&&dc(e)}};function Bu(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11)}function ao(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11&&(e.nodeType!==8||e.nodeValue!==" react-mount-point-unstable "))}function Ma(){}function zm(e,t,n,r,l){if(l){if(typeof r=="function"){var o=r;r=function(){var f=Xl(i);o.call(f)}}var i=Rd(t,r,e,0,null,!1,!1,"",Ma);return e._reactRootContainer=i,e[ht]=i.current,kr(e.nodeType===8?e.parentNode:e),tn(),i}for(;l=e.lastChild;)e.removeChild(l);if(typeof r=="function"){var s=r;r=function(){var f=Xl(a);s.call(f)}}var a=Du(e,0,!1,null,null,!1,!1,"",Ma);return e._reactRootContainer=a,e[ht]=a.current,kr(e.nodeType===8?e.parentNode:e),tn(function(){uo(t,a,n,r)}),a}function co(e,t,n,r,l){var o=n._reactRootContainer;if(o){var i=o;if(typeof l=="function"){var s=l;l=function(){var a=Xl(i);s.call(a)}}uo(t,i,e,l)}else i=zm(n,t,e,l,r);return Xl(i)}uc=function(e){switch(e.tag){case 3:var t=e.stateNode;if(t.current.memoizedState.isDehydrated){var n=nr(t.pendingLanes);n!==0&&(ou(t,n|1),Le(t,te()),!(W&6)&&(Mn=te()+500,$t()))}break;case 13:tn(function(){var r=vt(e,1);if(r!==null){var l=xe();Ze(r,e,1,l)}}),ju(e,1)}};iu=function(e){if(e.tag===13){var t=vt(e,134217728);if(t!==null){var n=xe();Ze(t,e,134217728,n)}ju(e,134217728)}};sc=function(e){if(e.tag===13){var t=Ft(e),n=vt(e,t);if(n!==null){var r=xe();Ze(n,e,t,r)}ju(e,t)}};ac=function(){return Q};cc=function(e,t){var n=Q;try{return Q=e,t()}finally{Q=n}};yi=function(e,t,n){switch(t){case"input":if(di(e,n),t=n.name,n.type==="radio"&&t!=null){for(n=e;n.parentNode;)n=n.parentNode;for(n=n.querySelectorAll("input[name="+JSON.stringify(""+t)+'][type="radio"]'),t=0;t<n.length;t++){var r=n[t];if(r!==e&&r.form===e.form){var l=eo(r);if(!l)throw Error(C(90));Va(r),di(r,l)}}}break;case"textarea":Wa(e,n);break;case"select":t=n.value,t!=null&&En(e,!!n.multiple,t,!1)}};Za=Iu;Ja=tn;var Lm={usingClientEntryPoint:!1,Events:[Or,vn,eo,Ga,Xa,Iu]},qn={findFiberByHostInstance:Kt,bundleType:0,version:"18.3.1",rendererPackageName:"react-dom"},Nm={bundleType:qn.bundleType,version:qn.version,rendererPackageName:qn.rendererPackageName,rendererConfig:qn.rendererConfig,overrideHookState:null,overrideHookStateDeletePath:null,overrideHookStateRenamePath:null,overrideProps:null,overridePropsDeletePath:null,overridePropsRenamePath:null,setErrorHandler:null,setSuspenseHandler:null,scheduleUpdate:null,currentDispatcherRef:yt.ReactCurrentDispatcher,findHostInstanceByFiber:function(e){return e=ec(e),e===null?null:e.stateNode},findFiberByHostInstance:qn.findFiberByHostInstance||_m,findHostInstancesForRefresh:null,scheduleRefresh:null,scheduleRoot:null,setRefreshHandler:null,getCurrentFiber:null,reconcilerVersion:"18.3.1-next-f1338f8080-20240426"};if(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__<"u"&&(bn=__REACT_DEVTOOLS_GLOBAL_HOOK__,!bn.isDisabled&&bn.supportsFiber))try{Zl=bn.inject(Nm),lt=bn}catch{}var bn;Ae.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=Lm;Ae.createPortal=function(e,t){var n=2<arguments.length&&arguments[2]!==void 0?arguments[2]:null;if(!Bu(t))throw Error(C(200));return Cm(e,t,null,n)};Ae.createRoot=function(e,t){if(!Bu(e))throw Error(C(299));var n=!1,r="",l=Od;return t!=null&&(t.unstable_strictMode===!0&&(n=!0),t.identifierPrefix!==void 0&&(r=t.identifierPrefix),t.onRecoverableError!==void 0&&(l=t.onRecoverableError)),t=Du(e,1,!1,null,null,n,!1,r,l),e[ht]=t.current,kr(e.nodeType===8?e.parentNode:e),new Uu(t)};Ae.findDOMNode=function(e){if(e==null)return null;if(e.nodeType===1)return e;var t=e._reactInternals;if(t===void 0)throw typeof e.render=="function"?Error(C(188)):(e=Object.keys(e).join(","),Error(C(268,e)));return e=ec(t),e=e===null?null:e.stateNode,e};Ae.flushSync=function(e){return tn(e)};Ae.hydrate=function(e,t,n){if(!ao(t))throw Error(C(200));return co(null,e,t,!0,n)};Ae.hydrateRoot=function(e,t,n){if(!Bu(e))throw Error(C(405));var r=n!=null&&n.hydratedSources||null,l=!1,o="",i=Od;if(n!=null&&(n.unstable_strictMode===!0&&(l=!0),n.identifierPrefix!==void 0&&(o=n.identifierPrefix),n.onRecoverableError!==void 0&&(i=n.onRecoverableError)),t=Rd(t,null,e,1,n??null,l,!1,o,i),e[ht]=t.current,kr(e),r)for(e=0;e<r.length;e++)n=r[e],l=n._getVersion,l=l(n._source),t.mutableSourceEagerHydrationData==null?t.mutableSourceEagerHydrationData=[n,l]:t.mutableSourceEagerHydrationData.push(n,l);return new so(t)};Ae.render=function(e,t,n){if(!ao(t))throw Error(C(200));return co(null,e,t,!1,n)};Ae.unmountComponentAtNode=function(e){if(!ao(e))throw Error(C(40));return e._reactRootContainer?(tn(function(){co(null,null,e,!1,function(){e._reactRootContainer=null,e[ht]=null})}),!0):!1};Ae.unstable_batchedUpdates=Iu;Ae.unstable_renderSubtreeIntoContainer=function(e,t,n,r){if(!ao(n))throw Error(C(200));if(e==null||e._reactInternals===void 0)throw Error(C(38));return co(e,t,n,!1,r)};Ae.version="18.3.1-next-f1338f8080-20240426"});var Fd=st((Ym,Md)=>{"use strict";function Ad(){if(!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__>"u"||typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE!="function"))try{__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(Ad)}catch(e){console.error(e)}}Ad(),Md.exports=Id()});var jd=st(Vu=>{"use strict";var Dd=Fd();Vu.createRoot=Dd.createRoot,Vu.hydrateRoot=Dd.hydrateRoot;var Gm});var Bd=st(fo=>{"use strict";var Pm=Qr(),Tm=Symbol.for("react.element"),Rm=Symbol.for("react.fragment"),Om=Object.prototype.hasOwnProperty,Im=Pm.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentOwner,Am={key:!0,ref:!0,__self:!0,__source:!0};function Ud(e,t,n){var r,l={},o=null,i=null;n!==void 0&&(o=""+n),t.key!==void 0&&(o=""+t.key),t.ref!==void 0&&(i=t.ref);for(r in t)Om.call(t,r)&&!Am.hasOwnProperty(r)&&(l[r]=t[r]);if(e&&e.defaultProps)for(r in t=e.defaultProps,t)l[r]===void 0&&(l[r]=t[r]);return{$$typeof:Tm,type:e,key:o,ref:i,props:l,_owner:Im.current}}fo.Fragment=Rm;fo.jsx=Ud;fo.jsxs=Ud});var $u=st((Jm,Vd)=>{"use strict";Vd.exports=Bd()});var po=Vr(Qr()),Wd=Vr(jd()),Hu=Vr($u());function Wu(e){let t={amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0",times:"\xD7",ndash:"\u2013",mdash:"\u2014",hellip:"\u2026",copy:"\xA9",reg:"\xAE",bull:"\u2022",middot:"\xB7",rarr:"\u2192",larr:"\u2190",uarr:"\u2191",darr:"\u2193",hearts:"\u2665",star:"\u2606",check:"\u2713"};return String(e).replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]+);/gi,(n,r)=>{var l;if(r[0]==="#"){let o=((l=r[1])==null?void 0:l.toLowerCase())==="x"?parseInt(r.slice(2),16):parseInt(r.slice(1),10);return o>0&&o<=1114111?String.fromCodePoint(o):"\uFFFD"}return t[r]??n})}function Mm(e,t){let n=String(t??""),r=e.ownerDocument||document,l="http://www.w3.org/1999/xhtml",o="http://www.w3.org/2000/svg",i="http://www.w3.org/1998/Math/MathML",s=[e],a=new Set(["area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"]),f=0,y=g=>{g&&s[s.length-1].appendChild(r.createTextNode(Wu(g)))};for(;f<n.length;){let g=n.indexOf("<",f);if(g<0){y(n.slice(f));break}if(y(n.slice(f,g)),n.startsWith("<!--",g)){let B=n.indexOf("-->",g+4);f=B<0?n.length:B+3;continue}let w=g+1,L="";for(;w<n.length;w++){let B=n[w];if(L)B===L&&(L="");else if(B==='"'||B==="'")L=B;else if(B===">")break}if(w>=n.length){y(n.slice(g));break}let E=n.slice(g+1,w);if(f=w+1,/^\s*[!?]/.test(E))continue;let z=E.match(/^\s*\/\s*([\w:-]+)/);if(z){let B=z[1].toLowerCase();for(let j=s.length-1;j>0;j--)if(s[j].localName.toLowerCase()===B){s.length=j;break}continue}let M=E.match(/^\s*([A-Za-z][\w:-]*)/);if(!M){y(n.slice(g,w+1));continue}let p=M[1],c=p.toLowerCase(),m=s[s.length-1],S=m.namespaceURI||l;m.localName==="foreignObject"&&(S=l),c==="svg"?S=o:c==="math"&&(S=i);let N=S===l?r.createElement(c):r.createElementNS(S,p),R=E.slice(M[0].length).replace(/\/\s*$/,""),I=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,A;for(;A=I.exec(R);){let B=A[1],j=Wu(A[2]??A[3]??A[4]??"");B.startsWith("xlink:")?N.setAttributeNS("http://www.w3.org/1999/xlink",B,j):N.setAttribute(B,j)}if(m.appendChild(N),c==="style"||c==="script"||c==="textarea"){let B=n.toLowerCase().indexOf("</"+c,f);if(B>=0){N.textContent=c==="textarea"?Wu(n.slice(f,B)):n.slice(f,B);let j=n.indexOf(">",B);f=j<0?n.length:j+1;continue}}!a.has(c)&&!/\/\s*$/.test(E)&&s.push(N)}return e}var Fm=`/* style.css */
/* Exact font asset/family from 26's Italian Food Wheel. */
@font-face{
font-family:Food Hand;src:url('./assets/AmaticSC-Bold.ttf') format('truetype');font-style:normal;font-weight:700;font-display:swap}

:root{
--butter:#f5e6b8;--brown:#422b26;--paper:#e9dec5;--ink:#30261f;--teal:#287e6c;--card-size:48px;font-family:Food Hand,"Kaiti SC",STKaiti,cursive;font-weight:700;font-synthesis:none;color:var(--ink);background:var(--brown)}

*{
box-sizing:border-box;-webkit-tap-highlight-color:transparent}

body{
margin:0;min-height:100svh;padding:12px;display:grid;place-items:center;background-image:linear-gradient(90deg,#bb976622 .6px,transparent .6px),linear-gradient(#bb976622 .6px,transparent .6px);background-size:8px 8px}

button{
font:inherit;color:inherit;cursor:pointer;touch-action:manipulation}
button:disabled{
cursor:default}
button:focus-visible{
outline:2px solid #77cbb1;outline-offset:4px}
button svg{
pointer-events:none}
svg{
fill:none;stroke:currentColor;stroke-width:1.3;stroke-linecap:round;stroke-linejoin:round}
p{
margin:0}

.game{
position:relative;isolation:isolate;width:min(100%,406px);height:min(calc(100svh - 24px),680px);min-height:500px;padding:18px 18px 38px;display:grid;grid-template-rows:52px minmax(230px,1fr) 104px;gap:18px;background:transparent;border:1px solid transparent;box-shadow:none}

.toolbar{
display:grid;grid-template-columns:1fr 86px 1fr;align-items:center;gap:8px;min-width:0}
.utilities{
display:flex;align-items:center;gap:8px}
.utilities:last-child{
justify-content:flex-end}

.round{
position:relative;display:grid;place-items:center;width:30px;height:30px;flex:0 0 30px;border:1.2px solid #191c15;border-radius:50%;background:#dfa071;padding:6px;box-shadow:-1px 1.5px 0 #1c1a15}

.round::before{
content:'';position:absolute;inset:-6px;border-radius:50%}
.round svg{
width:17px;height:17px}
.round.reset{
background:#e7be57}
.round.help{
background:#b7a0d4;font-size:29px;line-height:1;padding:0 0 2px}
.round:disabled{
opacity:.38}
.round:active:not(:disabled){
transform:translateY(1px);box-shadow:none}

.level{
position:relative;height:37px;padding:3px;border:1.2px solid #151f18;border-radius:24px;background:#287e6c;box-shadow:0 1px 0 #161e17}

.level-face{
height:100%;border:1px solid #232820;border-radius:21px;background:#f2e8cf;display:flex;align-items:center;justify-content:center;gap:7px;padding-bottom:1px}

.level-current{
font-size:30px;line-height:1;letter-spacing:.5px;color:#256e5b;-webkit-text-stroke:.5px #182c23;paint-order:stroke fill;transform:translateY(1px)}

.level-rest{
display:block;color:#256e5b;font-size:23px;line-height:1;letter-spacing:2px;padding-top:3px;-webkit-text-stroke:.25px #182c23;paint-order:stroke fill}

.board-surface{
position:relative;background-color:var(--paper);background-image:radial-gradient(#76694e45 .6px,transparent .8px);background-size:17px 17px;background-position:8px 8px;border:1px solid #20241c;box-shadow:0 1.5px 0 #181c14;overflow:visible}

.board{
display:grid;grid-template-columns:repeat(var(--columns,5),var(--pitch,44px));grid-template-rows:repeat(var(--rows,5),var(--pitch,44px));position:absolute;left:50%;top:50%;transform:translate(-50%,-50%)}

.cell{
min-width:0;min-height:0;margin:2px;position:relative;display:grid;place-items:center;padding:0;border:1px solid var(--ink);border-radius:1px;background:#f5ecd9;color:var(--ink);box-shadow:0 1px 1px #49493445;transition:background 150ms}

.cell .letter{
position:absolute;inset:0;display:grid;place-items:center;font-size:var(--glyph,42px);font-weight:700;line-height:1;letter-spacing:0;padding-bottom:2px}

.cell.empty::after{
content:'';width:3px;height:3px;border-radius:50%;background:#91836465}
.cell.fixed{
background:#cbd0b8;box-shadow:none}
.cell.fixed::after{
content:'';position:absolute;top:4px;right:4px;width:3px;height:3px;border:.8px solid #596852;border-radius:50%}
.cell.filled{
background:var(--tile)}

.cell.current,.cell:focus-visible{
outline:2px solid var(--teal);outline-offset:1px;z-index:1}
.cell.current.empty{
background:#f6d778}
.cell.correct:not(.current){
box-shadow:0 1.5px 0 #54775b}
.cell.error::before{
content:'';position:absolute;bottom:3px;left:50%;width:9px;height:1.5px;transform:translateX(-50%);background:#a13e32}
.cell.enter .letter{
animation:place-letter 180ms cubic-bezier(.2,.8,.2,1)}

@keyframes place-letter{
from{
transform:translateY(-6px);opacity:.3}
to{
transform:translateY(0);opacity:1}
}

.actions{
position:relative;display:grid;place-items:center;min-width:0}

.rack{
display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;width:100%;height:100%;padding:0}

.rack-row{
display:flex;justify-content:center;gap:8px;width:100%}

.pool-slot{
position:relative;width:var(--card-size);height:var(--card-size);flex:0 0 var(--card-size)}

.pool-slot.vacant::after{
content:'';position:absolute;inset:0;border:1px dashed #d2c5a52b;border-radius:1px;pointer-events:none}

.pool-tile{
position:relative;display:block;width:100%;height:100%;padding:0;border:1px solid #25291f;border-radius:1px;background-color:var(--tile);background-image:radial-gradient(#38372114 .45px,transparent .65px);background-size:4px 4px;box-shadow:0 1px 2px #141c1838;outline-offset:3px}

.pool-tile[hidden]{
display:none}

.card-letter{
position:absolute;inset:0;display:grid;place-items:center;padding-bottom:2px;font-size:40px;line-height:1;letter-spacing:.4px;pointer-events:none}

.pool-tile:active:not(:disabled){
translate:0 2px}
.pool-tile:disabled{
opacity:.4}

.paper-button{
min-width:136px;min-height:44px;padding:5px 24px 7px;border:1px solid #22291e;border-radius:24px;box-shadow:0 1.5px 0 #181e1680;background:#e7be57;font-size:29px;line-height:1;letter-spacing:1px}
.paper-button:active{
transform:translateY(1px);box-shadow:none}
.start{
position:absolute}
.again{
background:#a0c8ad}

.outcome{
position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:12px}
.completion{
display:flex;align-items:center;justify-content:center;gap:7px;font-size:26px;line-height:1;color:#d8e5cb;letter-spacing:.8px}
.completion svg{
width:17px;height:17px}

[data-phase=start] .rack,[data-phase=start] .outcome,[data-phase=start] .reset{
visibility:hidden;pointer-events:none}

[data-phase=playing] .start,[data-phase=playing] .outcome,[data-phase=won] .rack,[data-phase=won] .start{
visibility:hidden;pointer-events:none}

[data-phase=won] .level{
background:#70af8c}
[data-phase=won] .cell{
box-shadow:0 1.5px 0 #54775b}
[data-phase=won] .cell .letter{
animation:complete-letter 380ms ease-out both;animation-delay:var(--delay,0ms)}

@keyframes complete-letter{
0%{
transform:translateY(0)}
40%{
transform:translateY(-3px)}
100%{
transform:translateY(0)}
}

[data-hosted=true][data-phase=start] .start,[data-hosted=true][inert] .actions,[data-hosted=true][inert] .reset{
visibility:hidden;pointer-events:none}

dialog{
width:min(calc(100% - 40px),330px);padding:24px;background:#f2e8cf;color:var(--ink);border:1px solid var(--ink);border-radius:3px;box-shadow:2px 3px 0 #181e1650}
dialog::backdrop{
background:#211a12b5}
dialog h2{
font:700 31px/1.1 Food Hand,"Kaiti SC",STKaiti,cursive;margin:0}
dialog p{
font-size:24px;line-height:1.25;margin:18px 0}
.dialog-heading{
display:flex;align-items:center;gap:8px;justify-content:space-between}
.close{
background:none;border:0;font-size:30px;width:32px;height:32px}
.help-dialog .paper-button{
width:100%}
.dialog-actions{
display:flex;gap:12px;align-items:center}
.dialog-actions button{
flex:1;min-width:0;font-size:23px}
.cancel-reset{
background:none;border:0;min-height:44px}
.sr-only{
position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}

@media(max-width:350px){
:root{
--card-size:44px}
.game{
gap:15px;grid-template-rows:48px minmax(220px,1fr) 104px}
.toolbar{
grid-template-columns:1fr 82px 1fr;gap:5px}
.utilities{
gap:6px}
.round{
width:28px;height:28px;flex-basis:28px;padding:5px}
.level{
height:35px}
.level-current{
font-size:30px}
.card-letter{
font-size:37px}
}

@media(max-height:550px){
.game{
min-height:480px;grid-template-rows:46px minmax(210px,1fr) 104px;gap:12px}
}

@media(prefers-reduced-motion:reduce){
*,*::before,*::after{
animation:none!important;transition:none!important}
}

/* R5: add only the remaining-Hint label, without moving the approved toolbar. */
.hint-control{
position:relative}
.hint-count{
position:absolute;top:calc(50% + 20px);right:0;width:30px;text-align:center;font-size:16px;line-height:1;letter-spacing:.3px;color:#eee0c4;white-space:nowrap;pointer-events:none}

[data-phase=start] .hint-count{
visibility:hidden}

@media(max-width:350px){
.hint-count{
width:28px}
}

@media(max-height:550px){
.hint-count{
top:calc(50% + 18px);font-size:14px}
}

/* The standalone demo starts from the board surface, without a Play control. */
[data-phase=start] .board-surface{
pointer-events:none}

/* Word feedback never changes letter colours or board/rack geometry. */
.cell.error::before{
bottom:2px;width:calc(100% - 10px);height:2px;background:none;border-bottom:2px dashed #873e32}

.cell.rejected{
animation:reject-word 340ms ease-out}

.cell.rejected::after,.cell.confirmed::after{
position:absolute;inset:2px 2px auto auto;display:grid;place-items:center;width:12px;height:12px;border-radius:50%;background:#fff4dc;font:600 12px/1 Arial,sans-serif;pointer-events:none}

.cell.rejected::after{
content:'\xD7';color:#873e32}

.cell.confirmed::after{
content:'\u2713';color:#256e5b}

@keyframes reject-word{
0%,100%{
transform:translateX(0)}
20%,60%{
transform:translateX(-3px)}
40%,80%{
transform:translateX(3px)}
}

.error-message{
position:absolute;inset:0;display:flex;align-items:center;justify-content:center;gap:9px;color:#f2e8cf;font-size:29px;line-height:1;letter-spacing:.5px;pointer-events:none}

.error-message[hidden]{
display:none}
.error-symbol{
display:grid;place-items:center;width:22px;height:22px;border:1px solid #df928b;border-radius:50%;color:#efb5a2;font:400 19px/1 Arial,sans-serif}

[data-full-error=true] .rack{
visibility:hidden;pointer-events:none}


/* Standby only: preserve toolbar geometry for the first real interaction. */
[data-phase=start] .level{
visibility:hidden;pointer-events:none}

.cell.demo-enter .letter{
animation:place-letter 180ms cubic-bezier(.2,.8,.2,1)}


/* Standby shares the exact playing geometry; only controls are hidden. */
[data-phase=start] .hint-control{
visibility:hidden;pointer-events:none}


/* Give the letter cards more breathing room without moving the board. */
[data-phase=playing] .rack{
translate:0 10px}


/* A 5x5 word grid has equal visible padding on every edge, at the approved width. */
.game[data-square=true]{
grid-template-rows:var(--toolbar-row,52px) minmax(max-content,1fr) var(--rack-height,104px)}

.game[data-square=true] .board-surface{
aspect-ratio:1;align-self:start}

.game[data-compact-rack=true] .rack{
flex-direction:row;gap:var(--compact-rack-gap,8px)}

.game[data-compact-rack=true] .rack-row{
display:contents}

@media(max-width:350px){
.game[data-square=true]{
--toolbar-row:48px}
}

@media(max-height:550px){
.game[data-square=true]{
--toolbar-row:46px}
.game[data-square=true][data-compact-rack=true]{
--rack-height:var(--card-size)}
}


/* Selection and Hint protection stay inside the existing cells. */
.cell.moving{
outline:2px dashed var(--teal);outline-offset:1px;box-shadow:inset 0 0 0 2px #287e6c38;z-index:1}

.cell.hint-locked::after{
content:'';position:absolute;top:4px;right:4px;width:3px;height:3px;border:1px solid #285b49;border-radius:50%}


/* R7 palette restoration only. R20 layout, controls and border removal stay intact. */
:root{
--butter:#f3e9b2;--brown:#3b2d20;--paper:#cfcebf;--ink:#25251e;--teal:#3f9982;background:var(--brown)}

body{
background-image:linear-gradient(90deg,#aa8c5f22 .6px,transparent .6px),linear-gradient(#aa8c5f22 .6px,transparent .6px)}

button:focus-visible{
outline-color:#71cbb2}

.round{
background:#c89d7e}
.round.reset{
background:#cbbc78}
.round.help{
background:#b7a8ba}

.level{
background:#3f9982}
.level-face{
background:#d4d7cb}

.level-current{
color:#327d67}
.level-rest{
color:#286c56}

.board-surface{
background-image:radial-gradient(#3d423a52 .6px,transparent .8px)}

.cell{
background:#dedbca}
.cell.fixed{
background:#bfc2af}
.cell.filled{
background:var(--tile)}

.cell.empty::after{
background:#777b6850}
.cell.fixed::after{
border-color:#5e6854}

.cell.current.empty{
background:#eddfa6}

.paper-button{
background:#d8c688}
.again{
background:#bcc6a9}

.completion{
color:#c6d0b3}
[data-phase=won] .level{
background:#86ac90}

dialog{
background:#e5e1ce}
.hint-count{
color:#d5cfbc}

/* Later feedback and movement states inherit the same muted palette. */
.cell.error::before{
border-bottom-color:#9c4a36}

.cell.rejected::after,.cell.confirmed::after{
background:#e5e1ce}

.cell.rejected::after{
color:#9c4a36}
.cell.confirmed::after{
color:#327d67}

.error-message{
color:#e5e1ce}
.error-symbol{
border-color:#d1b3af;color:#d1b3af}

.cell.moving{
box-shadow:inset 0 0 0 2px #3f998238}

.cell.hint-locked::after{
border-color:#327d67}


/* Keep the board, letter pool and controls reachable on short landscape screens. */
@media (min-width:600px) and (max-height:500px) {

 body{
height:100svh;min-height:0;overflow:hidden}

 .game,.game[data-square=true]{
width:min(100%,780px);height:calc(100svh - 24px);min-height:0;padding:12px;gap:12px 24px;grid-template-columns:minmax(0,1fr) minmax(180px,.7fr);grid-template-rows:52px minmax(0,1fr)}

 .toolbar{
grid-column:2;grid-row:1}

 .game .board-surface{
grid-column:1;grid-row:1 / span 2;width:100%;height:100%;min-height:0;aspect-ratio:auto;align-self:stretch}

 .actions{
grid-column:2;grid-row:2;min-height:0}

 .game[data-compact-rack=true] .rack{
flex-direction:column;gap:8px}

 .game[data-compact-rack=true] .rack-row{
display:flex}

 .rack-row{
gap:6px}
.pool-slot{
width:min(var(--card-size),calc((100% - 30px)/6));flex:0 1 min(var(--card-size),calc((100% - 30px)/6));height:auto;aspect-ratio:1}
.card-letter{
font-size:clamp(24px,4vw,40px)}

 [data-phase=playing] .rack{
translate:none}

 .completion{
font-size:24px;text-align:center}

 dialog{
max-height:calc(100svh - 24px);overflow:auto}

}


@font-face{
font-family:FloraJP;src:url("./assets/flora-jp.woff");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}
body,button,input,textarea,select{
font-family:FloraJP,system-ui,sans-serif}
h1,h2,h3{
font-family:FloraJP,system-ui,sans-serif}
html[lang=ja]{
line-break:strict}
`,Dm=`<main class="game" data-phase="start" aria-label="\u30AF\u30ED\u30B9\u30EF\u30FC\u30C9\u306E\u624B\u672D">
 <header class="toolbar">
  <div class="utilities">
   <button class="round reset" aria-label="\u3053\u306E\u554F\u984C\u3092\u3084\u308A\u76F4\u3059"><svg viewBox="0 0 24 24"><path d="M4 8a8 8 0 1 1 0 8M4 3v5h5"/></svg></button>
  </div>
  <div class="level" aria-label="\u554F\u984C1 / 3"><div class="level-face"><span class="level-current" aria-hidden="true">1</span><span class="level-rest" aria-hidden="true">/ 3</span></div></div>
  <div class="utilities hint-control">
   <button class="round help" aria-label="\u30D2\u30F3\u30C8" aria-describedby="hint-remaining" title="\u30D2\u30F3\u30C8">?</button>
   <span id="hint-remaining" class="hint-count" aria-live="polite">\u6B8B\u308A3\u56DE</span>
  </div>
 </header>
 <section class="board-surface" aria-label="\u30D1\u30BA\u30EB\u306E\u76E4\u9762"><div class="board" role="group" aria-label="\u6587\u5B57\u3092\u7F6E\u304F\u30DE\u30B9"></div></section>
 <footer class="actions">
  <div class="rack" role="group" aria-label="\u624B\u672D"></div>
  <p class="error-message" hidden aria-hidden="true"><span class="error-symbol">\xD7</span><span>\u3042\u3068\u5C11\u3057\uFF01</span></p>
  <div class="outcome"><p class="completion"><svg viewBox="0 0 24 24"><path d="m4 12 5 5L20 6"/></svg><span>\u5B8C\u6210\uFF01</span></p><button class="paper-button again">\u6B21\u306E\u554F\u984C</button></div>
 </footer>
 <span class="sr-only announcement" aria-live="polite"></span>
</main>
<dialog class="reset-dialog" aria-labelledby="reset-title"><h2 id="reset-title">\u3053\u306E\u554F\u984C\u3092\u3084\u308A\u76F4\u3059\uFF1F</h2><div class="dialog-actions"><button class="cancel-reset">\u7D9A\u3051\u308B</button><button class="confirm-reset paper-button">\u3084\u308A\u76F4\u3059</button></div></dialog>`,$d={\u30AF\u30ED\u30B9\u30EF\u30FC\u30C9\u306E\u624B\u672D:"LABEL_1","\u5B8C\u6210\uFF01":"LABEL_2",\u6B21\u306E\u554F\u984C:"LABEL_3",\u30D2\u30F3\u30C8:"LABEL_4",\u624B\u672D:"LABEL_5","\u3053\u306E\u554F\u984C\u3092\u3084\u308A\u76F4\u3059\uFF1F":"LABEL_6",\u3053\u306E\u554F\u984C\u3092\u3084\u308A\u76F4\u3059:"LABEL_7","\u3042\u3068\u5C11\u3057\uFF01":"LABEL_8","\u554F\u984C1 / 3":"LABEL_9",\u6587\u5B57\u3092\u7F6E\u304F\u30DE\u30B9:"LABEL_10",\u7D9A\u3051\u308B:"LABEL_11",\u30D1\u30BA\u30EB\u306E\u76E4\u9762:"LABEL_12",\u3084\u308A\u76F4\u3059:"LABEL_13",\u6B8B\u308A3\u56DE:"LABEL_14",\u82F1\u5358\u8A9E\u30AF\u30ED\u30B9\u30EF\u30FC\u30C9:"GAME_TITLE"};function jm(e,t){let n=r=>t[$d[r]]??r;for(let r of e.querySelectorAll("*")){for(let l of["aria-label","alt","title","placeholder"])r.hasAttribute(l)&&r.setAttribute(l,n(r.getAttribute(l)));for(let l of r.childNodes)l.nodeType===Node.TEXT_NODE&&$d[l.data.trim()]&&(l.data=n(l.data.trim()))}}async function Um(e,t){let n=Object.fromEntries((t.texts||[]).map(l=>[l.id,l.value]));for(let[l,o]of Object.entries({lang:"ja"}))document.documentElement.setAttribute(l,o);for(let[l,o]of Object.entries({}))document.body.setAttribute(l,o);document.title=n.GAME_TITLE||"\u82F1\u5358\u8A9E\u30AF\u30ED\u30B9\u30EF\u30FC\u30C9",e.setAttribute("aria-label",document.title);let r=document.createElement("style");r.textContent=Fm,e.appendChild(r),Mm(e,Dm),jm(e,n),function(){(()=>{let o=new URLSearchParams(location.search),i=o.get("psession"),s=!1;try{s=parent!==window&&o.getAll("phost").length===1&&o.get("phost")==="1"&&o.getAll("psession").length===1&&/^[a-f0-9]{32}$/.test(i||"")&&new URL(document.referrer).origin===location.origin}catch{}if(!s)return;let a=!1,f=!1,y=!1,g=()=>document.querySelector(".game");function w(z){parent.postMessage({channel:"playable-host",version:1,session:i,type:z,capabilities:["activity-v1"]},location.origin)}function L(z){var M;a=z,g().inert=!z,z||(M=document.activeElement)==null||M.blur()}for(let z of["keydown","pointerdown","click"])document.addEventListener(z,M=>{M.target instanceof Element&&M.target.closest("#resource-recovery")||a||(M.preventDefault(),M.stopImmediatePropagation())},!0);addEventListener("message",z=>{let M=z.data;z.source!==parent||z.origin!==location.origin||!M||M.channel!=="playable-host"||M.version!==1||M.session!==i||!y||(M.type==="init"?w("ready"):M.type==="start"&&["tap-to-play","original-view"].includes(M.reason)?(f||(f=!0,L(!0),document.dispatchEvent(new Event("playable23-host-start"))),w("started")):M.type==="activity"&&typeof M.active=="boolean"&&L(f&&M.active))});function E(){y=!0,g().dataset.hosted="true",L(!1),w("ready")}document.readyState==="loading"?document.addEventListener("DOMContentLoaded",E,{once:!0}):E()})()}(),await async function(){var o=(u,d,h,k)=>({answer:u,x:d,y:h,direction:k}),i=["easy","medium","hard"],s=[{id:"everyday-table",difficulty:"easy",width:5,height:5,fixed:["1,0","1,3","1,4","0,1"],words:[o("APPLE",0,1,"across"),o("SPOON",1,0,"down")],rack:["P","L","O","E"]},{id:"everyday-home",difficulty:"medium",width:6,height:4,fixed:["0,0","1,0","4,0","1,3"],words:[o("ORANGE",0,0,"across"),o("GATE",4,0,"down"),o("CAKE",1,3,"across")],rack:["A","T","E","N","K"]},{id:"everyday-around",difficulty:"hard",width:6,height:5,fixed:["5,0","3,2","2,3","0,4"],words:[o("RAIN",2,0,"across"),o("AREA",3,0,"down"),o("SOFA",0,3,"across"),o("FISH",0,1,"down")],rack:["F","O","R","I","S","A"]},{id:"everyday-04",difficulty:"easy",width:5,height:5,fixed:["1,0","1,3","1,4","0,1"],words:[o("BREAD",0,1,"across"),o("CREAM",1,0,"down")],rack:["R","A","D","E"]},{id:"everyday-05",difficulty:"medium",width:6,height:4,fixed:["0,0","1,0","4,0","1,3"],words:[o("BUTTER",0,0,"across"),o("EAST",4,0,"down"),o("BOAT",1,3,"across")],rack:["A","O","R","S","T"]},{id:"everyday-06",difficulty:"easy",width:6,height:5,fixed:["3,0","3,3","5,0","0,4","2,0","3,1","0,1","1,3"],words:[o("BLUE",2,0,"across"),o("LAKE",3,0,"down"),o("KITE",0,3,"across"),o("BIKE",0,1,"down")],rack:["I","K","T","U"]},{id:"everyday-07",difficulty:"medium",width:5,height:5,fixed:["1,0","1,3","1,4"],words:[o("PLANT",0,1,"across"),o("FLOOR",1,0,"down")],rack:["L","N","O","P","T","A"]},{id:"everyday-08",difficulty:"medium",width:6,height:4,fixed:["0,0","1,0","4,0","1,3"],words:[o("LETTER",0,0,"across"),o("EYES",4,0,"down"),o("CARS",1,3,"across")],rack:["R","S","T","Y","A","E"]},{id:"everyday-09",difficulty:"hard",width:6,height:5,fixed:["5,0","3,2","2,3","0,4"],words:[o("BOOK",2,0,"across"),o("OATS",3,0,"down"),o("TOYS",0,3,"across"),o("HATS",0,1,"down")],rack:["O","T","A","B","H","S"]},{id:"everyday-10",difficulty:"medium",width:5,height:5,fixed:["1,0","1,3","1,4"],words:[o("CLOUD",0,1,"across"),o("SLEEP",1,0,"down")],rack:["O","U","C","D","E","L"]},{id:"everyday-11",difficulty:"easy",width:6,height:4,fixed:["0,0","1,0","4,0","1,3","2,0","4,1","2,3"],words:[o("BOTTLE",0,0,"across"),o("LEAF",4,0,"down"),o("ROOF",1,3,"across")],rack:["E","F","O","T","A"]},{id:"everyday-12",difficulty:"hard",width:6,height:5,fixed:["5,0","3,2","2,3","0,4"],words:[o("COOK",2,0,"across"),o("OPEN",3,0,"down"),o("LION",0,3,"across"),o("COLD",0,1,"down")],rack:["C","I","L","O","P","N"]},{id:"everyday-13",difficulty:"easy",width:5,height:5,fixed:["1,0","1,3","1,4","0,1"],words:[o("GRASS",0,1,"across"),o("TRAIN",1,0,"down")],rack:["R","S","A"]},{id:"everyday-14",difficulty:"hard",width:6,height:4,fixed:["0,0","4,0","1,3"],words:[o("MARKET",0,0,"across"),o("EAST",4,0,"down"),o("SALT",1,3,"across")],rack:["L","R","S","T","A","K"]},{id:"everyday-15",difficulty:"medium",width:6,height:5,fixed:["3,0","3,3","5,0","0,4","3,1"],words:[o("DRAW",2,0,"across"),o("READ",3,0,"down"),o("ROAD",0,3,"across"),o("FARM",0,1,"down")],rack:["F","O","R","A","D"]},{id:"everyday-16",difficulty:"easy",width:5,height:5,fixed:["1,0","1,3","1,4","0,1"],words:[o("TABLE",0,1,"across"),o("WATER",1,0,"down")],rack:["B","E","L","T","A"]},{id:"everyday-17",difficulty:"hard",width:6,height:4,fixed:["0,0","4,0","1,3"],words:[o("PENCIL",0,0,"across"),o("IRON",4,0,"down"),o("CORN",1,3,"across")],rack:["N","O","R","C","L","E"]},{id:"everyday-18",difficulty:"easy",width:6,height:5,fixed:["3,0","3,3","5,0","0,4","2,0","3,1","0,1","1,3"],words:[o("FROG",2,0,"across"),o("REST",3,0,"down"),o("COAT",0,3,"across"),o("FACE",0,1,"down")],rack:["A","C","O","S"]},{id:"everyday-19",difficulty:"medium",width:6,height:4,fixed:["0,0","1,0","4,0","1,3"],words:[o("TOMATO",0,0,"across"),o("TREE",4,0,"down"),o("GAME",1,3,"across")],rack:["R","A","E","M","O"]},{id:"everyday-20",difficulty:"hard",width:6,height:5,fixed:["5,0","3,2","2,3","0,4"],words:[o("GRAY",2,0,"across"),o("RING",3,0,"down"),o("SING",0,3,"across"),o("FAST",0,1,"down")],rack:["G","I","S","A","F","R"]}];function a(u){let d=s[u];if(!d)throw Error("Unknown puzzle");let h=new Map,k=d.words.map((_,T)=>({..._,index:T,cells:[..._.answer].map((D,U)=>{let H=_.x+(_.direction==="across"?U:0),re=_.y+(_.direction==="down"?U:0),Fe=`${H},${re}`;if(H<0||re<0||H>=d.width||re>=d.height)throw Error("Out of bounds");if(h.has(Fe)&&h.get(Fe).answer!==D)throw Error("Inconsistent crossing");return h.has(Fe)||h.set(Fe,{id:Fe,x:H,y:re,answer:D,fixed:d.fixed.includes(Fe),words:[]}),h.get(Fe).words.push(T),Fe})})),x=[...h.values()].sort((_,T)=>_.y-T.y||_.x-T.x),v=x.filter(_=>!_.fixed).map((_,T)=>({id:`${d.id}:${T}`,letter:_.answer}));if(new Set(d.rack).size!==d.rack.length||d.rack.length>6||v.some(_=>!d.rack.includes(_.letter))||d.rack.some(_=>!v.some(T=>T.letter===_)))throw Error("Invalid rack groups");return{...d,words:k,cells:x,tokens:v}}var f=3,y=3;function g(u=0){let d=a(u);return{level:u,board:d,placed:{},selected:d.cells.find(h=>!h.fixed).id,word:0,history:[],hintsUsed:0,locked:[]}}var w=u=>Math.max(0,y-u.hintsUsed);function L(u){let d=g(u.level);return d.hintsUsed=u.hintsUsed,d}var E=(u,d)=>u.board.cells.find(h=>h.id===d),z=(u,d)=>u.board.tokens.find(h=>h.id===d),M=(u,d)=>{var h;return!!((h=E(u,d))!=null&&h.fixed)||u.locked.includes(d)};function p(u,d){var k;let h=E(u,d);return h!=null&&h.fixed?h.answer:((k=z(u,u.placed[d]))==null?void 0:k.letter)||""}var c=u=>u.board.tokens.filter(d=>!Object.values(u.placed).includes(d.id));function m(u,d){let h=u.board.words[d],k=h.cells.map(x=>p(u,x));return k.some(x=>!x)?"open":k.join("")===h.answer?"correct":"wrong"}var S=u=>u.board.words.every((d,h)=>m(u,h)==="correct"),N=u=>({placed:{...u.placed},selected:u.selected,word:u.word});function R(u){u.history.push(N(u)),u.history.length>40&&u.history.shift()}function I(u,d){let h=E(u,d);return!h||M(u,d)||S(u)?!1:(u.selected=d,h.words.includes(u.word)||(u.word=h.words[0]),!0)}function A(u,d){let h=E(u,u.selected),k=c(u).find(x=>x.id===d);return!h||M(u,h.id)||!k||S(u)?!1:(R(u),u.placed[h.id]=k.id,!0)}function B(u,d=u.selected){let h=E(u,d);return!h||M(u,d)||!u.placed[d]||S(u)?!1:(R(u),delete u.placed[d],u.selected=d,h.words.includes(u.word)||(u.word=h.words[0]),!0)}function j(u,d,h){let k=E(u,d),x=E(u,h);if(!k||!x||d===h||M(u,d)||M(u,h)||!u.placed[d]||S(u))return!1;R(u);let v=u.placed[d],_=u.placed[h];return _?u.placed[d]=_:delete u.placed[d],u.placed[h]=v,u.selected=h,x.words.includes(u.word)||(u.word=x.words[0]),{from:d,to:h,token:v,other:_||null}}function qe(u){if(!w(u)||S(u))return null;let d=D=>{let U=E(u,D);return U&&!M(u,D)&&p(u,D)!==U.answer},h=[u.selected,...u.board.words[u.word].cells,...u.board.cells.map(D=>D.id)].find(d);if(!h)return null;let k=E(u,h),x=c(u).find(D=>D.letter===k.answer),v=x?null:u.board.cells.find(D=>!M(u,D.id)&&D.id!==h&&p(u,D.id)===k.answer&&D.answer!==k.answer),_=(x==null?void 0:x.id)||v&&u.placed[v.id];if(!_)return null;R(u);let T=u.placed[h]||null;return v&&delete u.placed[v.id],u.placed[h]=_,u.selected=h,k.words.includes(u.word)||(u.word=k.words[0]),u.hintsUsed++,u.locked.push(h),{cellId:h,letter:k.answer,reclaimedFrom:(v==null?void 0:v.id)||null,returnedToken:T}}function Ar(u){if(S(u)||m(u,u.word)==="wrong")return;let d=u.board.words[u.word].cells,h=d.indexOf(u.selected),k=[...d.slice(h+1),...d.slice(0,h)].find(v=>!E(u,v).fixed&&!u.placed[v]);if(k){u.selected=k;return}let x=u.board.cells.find(v=>!v.fixed&&!u.placed[v.id]);x&&(u.selected=x.id,u.word=x.words[0])}function Hd(u){return{schema:f,puzzle:u.board.id,level:u.level,...N(u),history:u.history,hintsUsed:u.hintsUsed,locked:[...u.locked]}}function Qd(u){if(!u||![1,2,f].includes(u.schema)||!Number.isInteger(u.level)||!s[u.level]||s[u.level].id!==u.puzzle)return g();let d=g(u.level);d.hintsUsed=u.schema===1&&u.hintsUsed===void 0?0:Number.isInteger(u.hintsUsed)&&u.hintsUsed>=0?Math.min(y,u.hintsUsed):y;let h=v=>{if(!v||!v.placed||typeof v.placed!="object"||Array.isArray(v.placed)||!Number.isInteger(v.word)||!d.board.words[v.word])return null;let _=Object.keys(v.placed),T=Object.values(v.placed);return new Set(T).size!==T.length||_.some(D=>!E(d,D)||E(d,D).fixed)||T.some(D=>!z(d,D))||!E(d,v.selected)||E(d,v.selected).fixed||!E(d,v.selected).words.includes(v.word)?null:{placed:{...v.placed},selected:v.selected,word:v.word}},k=h(u);if(!k)return d;let x=u.schema===f?u.locked:[];return!Array.isArray(x)||new Set(x).size!==x.length||x.length>d.hintsUsed||x.some(v=>{var _;return!E(d,v)||E(d,v).fixed||((_=z(d,k.placed[v]))==null?void 0:_.letter)!==E(d,v).answer})||(Object.assign(d,k),d.locked=[...x],Array.isArray(u.history)&&(d.history=u.history.slice(-40).map(h).filter(Boolean))),d}var wt=3,Qu=2,it=u=>s.findIndex(d=>d.id===u),Mr=u=>Array.isArray(u)?[...new Set(u.filter(d=>it(d)>=0))].slice(0,wt):[];function Ku(u,d,h){let k=s.filter(_=>_.difficulty===u).map(_=>_.id);if(!k.length)throw Error(`No puzzles in ${u} tier`);let x=k.filter(_=>!d.has(_)),v=x.length?x:k;return v[Math.floor(h()*v.length)]}function mo(u){var k;let d={};for(let x of u.puzzleIds){let v=(k=u.hintUsage)==null?void 0:k[x];d[x]=v===void 0?0:Number.isInteger(v)&&v>=0?Math.min(y,v):y}let h=u.game.board.id;return d[h]=Math.max(d[h]||0,u.game.hintsUsed),d}function Yu(u,d){let h=mo(u),k=g(it(u.puzzleIds[d]));return k.hintsUsed=h[k.board.id],{...u,position:d,game:k,hintUsage:h}}function Kd(u){return Yu(u,0)}function Yd(u=[],d=Math.random){let h=new Set(u);return i.map(k=>Ku(k,h,d))}function ln(u=[],d=Math.random){let h=Mr(u),k=Yd(h,d);return{puzzleIds:k,position:0,previousPuzzleIds:h,game:g(it(k[0])),hintUsage:{}}}function Gd(u,d=Math.random){return S(u.game)?u.position===wt-1?ln(u.puzzleIds,d):Yu(u,u.position+1):u}function Gu(u){return{roundSchema:Qu,puzzleIds:[...u.puzzleIds],position:u.position,previousPuzzleIds:[...u.previousPuzzleIds],hintUsage:mo(u),game:Hd(u.game)}}function Xu(u,d){var D,U;let h=Mr(u.puzzleIds),k=Mr(u.previousPuzzleIds),x=new Set([...h,...k]),v=i.map(H=>h.find(re=>s[it(re)].difficulty===H)||Ku(H,x,d)),_={};for(let H of v){let re=(D=u.hintUsage)==null?void 0:D[H];_[H]=re===void 0?0:Number.isInteger(re)&&re>=0?Math.min(y,re):y}if(v.includes((U=u.game)==null?void 0:U.puzzle)){let H=u.game.hintsUsed,re=u.game.schema===1&&H===void 0?0:Number.isInteger(H)&&H>=0?Math.min(y,H):y;_[u.game.puzzle]=Math.max(_[u.game.puzzle],re)}let T=g(it(v[0]));return T.hintsUsed=_[T.board.id],{puzzleIds:v,position:0,previousPuzzleIds:k,game:T,hintUsage:_}}function Xd(u,d=Math.random){if(!u||![1,Qu].includes(u.roundSchema)||!Array.isArray(u.puzzleIds)||u.puzzleIds.length!==wt||new Set(u.puzzleIds).size!==wt||u.puzzleIds.some(v=>it(v)<0)||!Number.isInteger(u.position)||u.position<0||u.position>=wt)return ln([],d);let h=u.puzzleIds[u.position];if(!u.game||![1,2,f].includes(u.game.schema)||u.game.puzzle!==h)return ln([],d);if(u.roundSchema===1||u.puzzleIds.some((v,_)=>s[it(v)].difficulty!==i[_]))return Xu(u,d);let k=Qd({...u.game,level:it(h)}),x={puzzleIds:[...u.puzzleIds],position:u.position,previousPuzzleIds:Mr(u.previousPuzzleIds),game:k,hintUsage:u.hintUsage};return x.hintUsage=mo(x),k.hintsUsed=x.hintUsage[k.board.id],x}function Zd(u,d=Math.random){return!u||![1,2,f].includes(u.schema)||it(u.puzzle)<0?ln([],d):Xu({puzzleIds:[u.puzzle],game:u},d)}function Jd(u,d,h=u.currentTime){let k=[];return(d==="complete"?[523.25,659.25,783.99]:d==="wrong"?[294,220]:[d==="erase"?330:560]).forEach((v,_)=>{let T=u.createOscillator(),D=u.createGain(),U=h+_*(d==="wrong"?.08:.095),H=d==="complete"||d==="wrong"?.085:d==="erase"?.05:.075,re=d==="complete"?.035:d==="wrong"?.028:d==="erase"?.025:.045;T.type="sine",T.frequency.setValueAtTime(v,U),d!=="complete"&&T.frequency.exponentialRampToValueAtTime(v*.84,U+H),D.gain.setValueAtTime(0,U),D.gain.linearRampToValueAtTime(re,U+.007),D.gain.exponentialRampToValueAtTime(1e-4,U+H-.004),D.gain.linearRampToValueAtTime(0,U+H),T.connect(D),D.connect(u.destination),T.start(U),T.stop(U+H+.01),T.onended=()=>{T.disconnect(),D.disconnect()},k.push(T)}),k}function qd(){let u,d=!1,h=!1,k,x=0,v=new Set;try{d=localStorage.getItem("playable-23-sound-muted")==="true"}catch{}let _=()=>{x++;for(let T of v)try{T.stop()}catch{}v.clear()};return{get muted(){return d},setActive(T){h=T,h||_()},unlock(T){var D;if(!(!(T!=null&&T.isTrusted||(D=navigator.userActivation)!=null&&D.isActive)||!h||d||document.hidden))try{let U=window.AudioContext||window.webkitAudioContext;if(!U)return;u??(u=new U),k=u.state==="suspended"?u.resume().catch(()=>{}):Promise.resolve()}catch{}},play(T="letter"){if(!h||d||document.hidden||!u)return;_();let D=x;Promise.resolve(k).then(()=>{if(!(D!==x||!h||d||document.hidden||u.state!=="running"))for(let U of Jd(u,T))v.add(U),U.addEventListener("ended",()=>v.delete(U),{once:!0})})},toggle(T){d=!d,d?_():this.unlock(T);try{localStorage.setItem("playable-23-sound-muted",String(d))}catch{}return d},stop:_}}function Fr(u){return{words:u.board.words.map((h,k)=>({state:m(u,k),value:h.cells.map(x=>p(u,x)).join("")})),full:u.board.cells.every(h=>!!p(u,h.id))}}function bd(u,d){let h=[],k=[];d.words.forEach((v,_)=>{let T=u.words[_];v.state==="wrong"&&(T.state!=="wrong"||T.value!==v.value)&&h.push(_),v.state==="correct"&&T.state!=="correct"&&k.push(_)});let x=d.full&&d.words.some(v=>v.state==="wrong");return{wrong:h,correct:k,fullWrong:x,firstFullWrong:x&&!u.full}}var ie=u=>document.querySelector(u),F={game:ie(".game"),board:ie(".board"),surface:ie(".board-surface"),rack:ie(".rack"),again:ie(".again"),hint:ie(".help"),reset:ie(".reset-dialog")},ho="playable:23:letter-pool:r7",ef=["playable:23:letter-pool:r6","playable:23:letter-pool:r5","playable:23:letter-pool:r4"],be=qd(),Zu=matchMedia("(prefers-reduced-motion: reduce)"),vo=["#d8bf65","#c0b1c7","#a6b3a0","#d1b3af","#cf9c77","#a9b7c3"];function tf(){let u;try{let d=localStorage.getItem(ho);if(d!==null)u=Xd(JSON.parse(d));else{let h=ef.map(k=>localStorage.getItem(k)).find(k=>k!==null);u=h?Zd(JSON.parse(h)):ln()}}catch{u=ln()}u=Kd(u);try{localStorage.setItem(ho,JSON.stringify(Gu(u)))}catch{}return u}var ut=tf(),O=ut.game,$="start",Se=g(O.level),Ju,qu,bu=!0,Dr=700,jr,Ne=new Map,jn=new Map,Un=new Map,fe=null,es=u=>({H:1,A:2,R:0,Y:4,P:3,T:2,L:1,N:2,M:4,O:3,S:0})[u]??u.charCodeAt(0)%5,go=new Map;function nf(){let u=new Set;go=new Map;for(let d of O.board.rack){let h=es(d),k=u.has(h)?vo.findIndex((x,v)=>!u.has(v)):h;u.add(k),go.set(d,vo[k])}}var ts=u=>go.get(u)??vo[es(u)];function on(){ut.game=O;try{localStorage.setItem(ho,JSON.stringify(Gu(ut)))}catch{Bn("\u3053\u306E\u30D6\u30E9\u30A6\u30B6\u30FC\u3067\u306F\u9032\u307F\u5177\u5408\u3092\u4FDD\u5B58\u3067\u304D\u307E\u305B\u3093\u3002")}}function Bn(u=""){u&&xt(u)}function xt(u){ie(".announcement").textContent=u}function yo(){fe=null,xo(),F.game.dataset.square=String(O.board.width===5&&O.board.height===5),nf(),F.board.replaceChildren(),F.rack.replaceChildren(),Ne.clear(),jn.clear(),F.board.style.setProperty("--columns",O.board.width),F.board.style.setProperty("--rows",O.board.height);for(let k of O.board.cells){let x=document.createElement(k.fixed?"span":"button");x.className="cell",x.dataset.cell=k.id,x.style.gridColumn=k.x+1,x.style.gridRow=k.y+1,x.style.setProperty("--delay",(k.x+k.y)*30+"ms");let v=document.createElement("span");v.className="letter",v.setAttribute("aria-hidden","true"),x.append(v),k.fixed?(x.classList.add("fixed"),x.setAttribute("role","img"),x.setAttribute("aria-label",k.answer+"\u3001\u56FA\u5B9A\u3055\u308C\u305F\u6587\u5B57")):(x.type="button",x.addEventListener("click",()=>rf(k.id))),Ne.set(k.id,x),F.board.append(x)}let u=O.board.rack.flatMap(k=>O.board.tokens.filter(x=>x.letter===k)),d=Math.ceil(u.length/2),h;u.forEach((k,x)=>{x%d===0&&(h=document.createElement("div"),h.className="rack-row",F.rack.append(h));let v=document.createElement("div");v.className="pool-slot",v.dataset.slot=k.id;let _=document.createElement("button");_.type="button",_.className="pool-tile",_.dataset.token=k.id,_.dataset.letter=k.letter,_.style.setProperty("--tile",ts(k.letter));let T=u.filter(U=>U.letter===k.letter);_.setAttribute("aria-label",`${k.letter}\u3001\u30AB\u30FC\u30C9 ${T.findIndex(U=>U.id===k.id)+1} / ${T.length}`);let D=document.createElement("span");D.className="card-letter",D.textContent=k.letter,D.setAttribute("aria-hidden","true"),_.append(D),_.addEventListener("click",()=>lf(k.id)),jn.set(k.id,_),v.append(_),h.append(v)}),wo()}function wo(){let u=F.surface.getBoundingClientRect(),d=parseFloat(getComputedStyle(F.game).getPropertyValue("--card-size"))||48,h=O.board.tokens.length,k=F.game.dataset.square==="true"&&innerHeight<=550&&u.width>=h*d+(h-1)*2;F.game.dataset.compactRack=String(k),k&&F.rack.style.setProperty("--compact-rack-gap",Math.min(8,(u.width-h*d)/(h-1))+"px");let x=Math.max(24,Math.floor(Math.min((u.width-24)/O.board.width,(u.height-30)/O.board.height,60)));F.board.style.setProperty("--pitch",x+"px"),F.board.style.setProperty("--glyph",Math.min(49,Math.round(x*.93))+"px")}function Me(){F.game.dataset.phase=$,F.game.dataset.moving=String($==="playing"&&!!fe);let u=$==="start"?Se:O,d=u.board.words.map((x,v)=>m(u,v));ie(".level-current").textContent=ut.position+1,ie(".level-rest").textContent="/ "+wt,ie(".level").setAttribute("aria-label",`\u554F\u984C ${ut.position+1} / ${wt}`);for(let x of u.board.cells){let v=Ne.get(x.id),_=p(u,x.id);v.querySelector(".letter").textContent=_;let T=M(u,x.id),D=$==="playing"&&fe===x.id;v.classList.toggle("filled",!x.fixed&&!!_),v.classList.toggle("empty",!_),v.classList.toggle("current",$!=="won"&&!T&&u.selected===x.id),v.classList.toggle("moving",D),v.classList.toggle("hint-locked",!x.fixed&&T),v.classList.toggle("correct",x.words.some(U=>d[U]==="correct")),v.classList.toggle("error",!T&&!!_&&x.words.some(U=>d[U]==="wrong")),_&&v.style.setProperty("--tile",ts(_)),x.fixed||(v.disabled=$!=="playing"||T,v.tabIndex=$==="playing"&&!T&&O.selected===x.id?0:-1,v.setAttribute("aria-label",`\u884C ${x.y+1}\u3001\u5217 ${x.x+1}: ${_||"\u7A7A\u6B04"}. ${T?"\u30D2\u30F3\u30C8\u3067\u57CB\u307E\u3063\u305F\u30DE\u30B9\u3067\u3059\u3002":D?"\u79FB\u52D5\u5148\u3092\u9078\u3093\u3067\u304F\u3060\u3055\u3044\u3002\u3082\u3046\u4E00\u5EA6\u9078\u3076\u3068\u624B\u672D\u306B\u623B\u308A\u307E\u3059\u3002":_?"\u9078\u629E\u3057\u3066\u79FB\u52D5\u307E\u305F\u306F\u5165\u308C\u66FF\u3048\u3002":"\u9078\u629E\u3057\u3066\u6587\u5B57\u3092\u7F6E\u304D\u307E\u3059\u3002"}`),v.setAttribute("aria-pressed",String(D)),v.removeAttribute("aria-describedby"),v.classList.contains("error")&&v.setAttribute("aria-label",v.getAttribute("aria-label")+" \u5358\u8A9E\u304C\u9055\u3044\u307E\u3059\u3002"))}let h=$==="playing"&&u.board.cells.every(x=>!!p(u,x.id))&&d.includes("wrong");F.game.dataset.fullError=String(h),ie(".error-message").hidden=!h;let k=new Set(c(O).map(x=>x.id));for(let[x,v]of jn){let _=k.has(x);v.hidden=!_,v.disabled=$!=="playing"||!_,v.parentElement.classList.toggle("vacant",!_)}ie(".reset").disabled=$==="start",F.hint.disabled=$!=="playing"||!w(O),ie(".hint-count").textContent=`\u6B8B\u308A${w(O)}\u56DE`,F.rack.inert=$!=="playing",ie(".reset").inert=$==="start",F.again.inert=$!=="won",$==="start"?(F.game.setAttribute("role","button"),F.game.tabIndex=0,F.game.setAttribute("aria-label","\u30AF\u30ED\u30B9\u30EF\u30FC\u30C9\u3092\u59CB\u3081\u308B")):(F.game.removeAttribute("role"),F.game.removeAttribute("tabindex"),F.game.setAttribute("aria-label","\u30AF\u30ED\u30B9\u30EF\u30FC\u30C9\u306E\u624B\u672D")),F.again.textContent=ut.position===wt-1?"\u3082\u3046\u4E00\u5EA6":"\u6B21\u306E\u554F\u984C"}function Vn(){fe&&(fe=null,Me(),xt("\u79FB\u52D5\u3092\u53D6\u308A\u6D88\u3057\u307E\u3057\u305F\u3002"))}function rf(u){if(!($!=="playing"||F.reset.open||F.game.inert||M(O,u))){if(fe===u){ns();return}if(fe){let d=fe,h=Fr(O);if(!j(O,d,u))return;fe=null,ko(u,!1,h,[d,u]);return}I(O,u)&&(O.placed[u]&&(fe=u,xt(`${p(O,u)} \u3092\u9078\u629E\u4E2D\u3002\u307B\u304B\u306E\u30DE\u30B9\u3092\u9078\u3093\u3067\u79FB\u52D5\u307E\u305F\u306F\u4EA4\u63DB\u3057\u307E\u3059\u3002\u540C\u3058\u6587\u5B57\u3092\u9078\u3076\u3068\u624B\u672D\u306B\u623B\u308A\u3001Esc\u3067\u30AD\u30E3\u30F3\u30BB\u30EB\u3067\u304D\u307E\u3059\u3002`)),Me(),on())}}function ns(){var d;if($!=="playing"||F.reset.open||F.game.inert)return;let u=fe||O.selected;B(O,u)&&(fe=null,xo(),be.play("erase"),Me(),on(),xt("\u6587\u5B57\u3092\u624B\u672D\u306B\u623B\u3057\u307E\u3057\u305F\u3002"),(d=Ne.get(u))==null||d.focus({preventScroll:!0}))}function lf(u){var _;if($!=="playing"||F.reset.open)return;let d=c(O).find(T=>T.id===u);if(!d)return;let h=O.selected,k=jn.get(u),x=k===document.activeElement&&k.matches(":focus-visible"),v=Fr(O);if(A(O,d.id)&&(fe=null,ko(h,!1,v),x&&$==="playing")){let T=[...jn.values()],D=T.indexOf(k);(_=[...T.slice(D+1),...T.slice(0,D)].find(H=>!H.hidden&&!H.disabled)||Ne.get(O.selected))==null||_.focus({preventScroll:!0})}}function xo(){for(let u of Un.values())clearTimeout(u);Un.clear();for(let u of Ne.values())u.classList.remove("rejected","confirmed")}function rs(u,d,h=new Set){let k=new Set(u.flatMap(x=>O.board.words[x].cells));for(let x of k){let v=Ne.get(x);!v||M(O,x)||h.has(x)||(clearTimeout(Un.get(x)),v.classList.remove("rejected","confirmed"),v.offsetWidth,v.classList.add(d),Un.set(x,setTimeout(()=>{v.classList.remove(d),Un.delete(x)},1300)))}}function ko(u,d=!1,h,k=[u]){xo(),Bn();let x=Fr(O),v=bd(h,x),_=k.some(U=>E(O,U).words.some(H=>m(O,H)==="wrong")),T=p(O,u),D=!d&&(v.wrong.length>0||v.firstFullWrong);if(S(O)){$="won",be.play("complete"),xt("\u5B8C\u6210\uFF01");let U=O;setTimeout(()=>{$==="won"&&O===U&&F.again.focus({preventScroll:!0})},360)}else be.play(D?"wrong":"letter"),v.fullWrong?xt("\u6587\u5B57\u3092\u30BF\u30C3\u30D7\u3057\u3066\u5165\u308C\u66FF\u3048\u308B\u304B\u3001\u30D2\u30F3\u30C8\u3092\u4F7F\u304A\u3046\u3002"):_&&!d?xt("\u5358\u8A9E\u304C\u9055\u3046\u3088\u3002\u6587\u5B57\u3092\u5165\u308C\u66FF\u3048\u308B\u304B\u624B\u672D\u306B\u623B\u305D\u3046\u3002"):(Ar(O),xt(d?`\u30D2\u30F3\u30C8 ${T} \u3092\u6B63\u3057\u3044\u4F4D\u7F6E\u306B\u7F6E\u304D\u307E\u3057\u305F\u3002`:T+" placed."));if(Me(),on(),$==="playing"){let U=v.firstFullWrong?x.words.flatMap((re,Fe)=>re.state==="wrong"?[Fe]:[]):v.wrong,H=new Set(x.words.flatMap((re,Fe)=>re.state==="wrong"?O.board.words[Fe].cells:[]));rs(v.correct,"confirmed",H),D&&rs(U,"rejected")}for(let U of new Set(k)){let H=Ne.get(U);H.classList.remove("enter"),H.offsetWidth,H.classList.add("enter"),setTimeout(()=>H.classList.remove("enter"),220)}}function Ur(){be.setActive($!=="start"&&!document.hidden&&!F.game.inert)}function So(u){var d;$==="start"&&(Br(),un(),$=S(O)?"won":"playing",Ur(),be.unlock(u),Bn(),Me(),$==="playing"&&((d=Ne.get(O.selected))==null||d.focus({preventScroll:!0})))}function Br(){clearTimeout(Ju)}function un(){clearTimeout(qu);for(let u of Ne.values())u.classList.remove("demo-enter")}function kt(){if(Br(),$!=="start"||document.hidden||!bu||Zu.matches){un();return}Ju=setTimeout(()=>{if(S(Se)){Se=g(O.level),Dr=700,Me(),kt();return}let u=Se.board.words.filter((k,x)=>m(Se,x)==="correct").length,d=E(Se,Se.selected),h=c(Se).find(k=>k.letter===d.answer);if(h){A(Se,h.id),Ar(Se);let k=Se.board.words.filter((v,_)=>m(Se,_)==="correct").length;Dr=S(Se)?2e3:k>u?1e3:520,Me(),un();let x=Ne.get(d.id);x.classList.add("demo-enter"),qu=setTimeout(()=>x.classList.remove("demo-enter"),220)}kt()},Dr)}F.game.addEventListener("click",u=>{$==="start"&&F.game.dataset.hosted!=="true"&&So(u)}),F.game.addEventListener("keydown",u=>{$==="start"&&F.game.dataset.hosted!=="true"&&["Enter"," "].includes(u.key)&&(u.preventDefault(),So(u))}),document.addEventListener("playable23-host-start",u=>{F.game.dataset.hosted==="true"&&!F.game.inert&&So(u)}),F.again.addEventListener("click",()=>{$==="won"&&(be.stop(),ut=Gd(ut),O=ut.game,$="playing",Bn(),yo(),Me(),on(),Ne.get(O.selected).focus({preventScroll:!0}))}),F.hint.addEventListener("click",()=>{if($!=="playing"||F.reset.open)return;fe=null;let u=Fr(O),d=qe(O);d&&ko(d.cellId,!0,u)}),ie(".reset").addEventListener("click",()=>{jr=document.activeElement,F.reset.showModal(),be.stop()}),ie(".cancel-reset").addEventListener("click",()=>F.reset.close()),ie(".confirm-reset").addEventListener("click",()=>{O=L(O),$="playing",Bn(),yo(),Me(),on(),F.reset.close()}),F.reset.addEventListener("close",()=>{jr==null||jr.focus({preventScroll:!0}),kt()});for(let u of["pointerdown","keydown"])document.addEventListener(u,d=>be.unlock(d),!0);F.board.addEventListener("keydown",u=>{if($!=="playing"||F.reset.open)return;if(["Backspace","Delete"].includes(u.key)){u.preventDefault(),ns();return}let d={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[u.key];if(!d)return;u.preventDefault();let h=E(O,O.selected),k=h.x+d[0],x=h.y+d[1];for(;k>=0&&x>=0&&k<O.board.width&&x<O.board.height;){if(I(O,`${k},${x}`)){Me(),Ne.get(O.selected).focus({preventScroll:!0}),on();break}k+=d[0],x+=d[1]}}),document.addEventListener("keydown",u=>{u.key==="Escape"&&fe&&!F.reset.open&&(u.preventDefault(),Vn())}),document.addEventListener("pointerdown",u=>{fe&&!u.target.closest(".cell,.pool-slot")&&Vn()}),new MutationObserver(()=>{Ur(),F.game.inert&&Vn()}).observe(F.game,{attributes:!0,attributeFilter:["inert"]}),document.addEventListener("visibilitychange",()=>{Ur(),document.hidden?(Vn(),Br(),un(),be.stop()):kt()}),addEventListener("pagehide",()=>{Vn(),Br(),un(),be.setActive(!1)}),addEventListener("pageshow",()=>{Ur(),kt()}),Zu.addEventListener("change",()=>{Se=g(O.level),Dr=700,un(),Me(),kt()}),yo(),Me(),new ResizeObserver(wo).observe(F.surface),addEventListener("resize",wo),new IntersectionObserver(([u])=>{bu=u.isIntersecting,kt()}).observe(F.game),kt()}()}function Bm(){let e=po.useRef(null);return po.useLayoutEffect(()=>{let t=!0;return fetch("./game.config.json",{cache:"no-store"}).then(n=>n.json()).then(n=>{if(t)return Um(e.current,n)}).catch(n=>{t&&(console.error(n),e.current.textContent="\u30B2\u30FC\u30E0\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093\u3067\u3057\u305F\u3002")}),()=>{t=!1}},[]),(0,Hu.jsx)("div",{className:"game-scene-root",ref:e,style:{display:"contents"}})}Wd.createRoot(document.getElementById("root")).render((0,Hu.jsx)(Bm,{}));})();
