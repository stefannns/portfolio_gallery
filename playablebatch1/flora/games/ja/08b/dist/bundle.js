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

(()=>{var Up=Object.create;var zs=Object.defineProperty;var bp=Object.getOwnPropertyDescriptor;var Vp=Object.getOwnPropertyNames;var Hp=Object.getPrototypeOf,$p=Object.prototype.hasOwnProperty;var ct=(e,t)=>()=>(t||e((t={exports:{}}).exports,t),t.exports);var Bp=(e,t,n,r)=>{if(t&&typeof t=="object"||typeof t=="function")for(let i of Vp(t))!$p.call(e,i)&&i!==n&&zs(e,i,{get:()=>t[i],enumerable:!(r=bp(t,i))||r.enumerable});return e};var Gr=(e,t,n)=>(n=e!=null?Up(Hp(e)):{},Bp(t||!e||!e.__esModule?zs(n,"default",{value:e,enumerable:!0}):n,e));var js=ct(b=>{"use strict";var Xn=Symbol.for("react.element"),Wp=Symbol.for("react.portal"),Qp=Symbol.for("react.fragment"),qp=Symbol.for("react.strict_mode"),Yp=Symbol.for("react.profiler"),Kp=Symbol.for("react.provider"),Gp=Symbol.for("react.context"),Xp=Symbol.for("react.forward_ref"),Zp=Symbol.for("react.suspense"),Jp=Symbol.for("react.memo"),ef=Symbol.for("react.lazy"),Cs=Symbol.iterator;function tf(e){return e===null||typeof e!="object"?null:(e=Cs&&e[Cs]||e["@@iterator"],typeof e=="function"?e:null)}var Ns={isMounted:function(){return!1},enqueueForceUpdate:function(){},enqueueReplaceState:function(){},enqueueSetState:function(){}},Ls=Object.assign,Rs={};function gn(e,t,n){this.props=e,this.context=t,this.refs=Rs,this.updater=n||Ns}gn.prototype.isReactComponent={};gn.prototype.setState=function(e,t){if(typeof e!="object"&&typeof e!="function"&&e!=null)throw Error("setState(...): takes an object of state variables to update or a function which returns an object of state variables.");this.updater.enqueueSetState(this,e,t,"setState")};gn.prototype.forceUpdate=function(e){this.updater.enqueueForceUpdate(this,e,"forceUpdate")};function Ms(){}Ms.prototype=gn.prototype;function Ao(e,t,n){this.props=e,this.context=t,this.refs=Rs,this.updater=n||Ns}var jo=Ao.prototype=new Ms;jo.constructor=Ao;Ls(jo,gn.prototype);jo.isPureReactComponent=!0;var Ps=Array.isArray,Os=Object.prototype.hasOwnProperty,Do={current:null},Is={key:!0,ref:!0,__self:!0,__source:!0};function Fs(e,t,n){var r,i={},o=null,l=null;if(t!=null)for(r in t.ref!==void 0&&(l=t.ref),t.key!==void 0&&(o=""+t.key),t)Os.call(t,r)&&!Is.hasOwnProperty(r)&&(i[r]=t[r]);var a=arguments.length-2;if(a===1)i.children=n;else if(1<a){for(var s=Array(a),p=0;p<a;p++)s[p]=arguments[p+2];i.children=s}if(e&&e.defaultProps)for(r in a=e.defaultProps,a)i[r]===void 0&&(i[r]=a[r]);return{$$typeof:Xn,type:e,key:o,ref:l,props:i,_owner:Do.current}}function nf(e,t){return{$$typeof:Xn,type:e.type,key:t,ref:e.ref,props:e.props,_owner:e._owner}}function Uo(e){return typeof e=="object"&&e!==null&&e.$$typeof===Xn}function rf(e){var t={"=":"=0",":":"=2"};return"$"+e.replace(/[=:]/g,function(n){return t[n]})}var Ts=/\/+/g;function Fo(e,t){return typeof e=="object"&&e!==null&&e.key!=null?rf(""+e.key):t.toString(36)}function Zr(e,t,n,r,i){var o=typeof e;(o==="undefined"||o==="boolean")&&(e=null);var l=!1;if(e===null)l=!0;else switch(o){case"string":case"number":l=!0;break;case"object":switch(e.$$typeof){case Xn:case Wp:l=!0}}if(l)return l=e,i=i(l),e=r===""?"."+Fo(l,0):r,Ps(i)?(n="",e!=null&&(n=e.replace(Ts,"$&/")+"/"),Zr(i,t,n,"",function(p){return p})):i!=null&&(Uo(i)&&(i=nf(i,n+(!i.key||l&&l.key===i.key?"":(""+i.key).replace(Ts,"$&/")+"/")+e)),t.push(i)),1;if(l=0,r=r===""?".":r+":",Ps(e))for(var a=0;a<e.length;a++){o=e[a];var s=r+Fo(o,a);l+=Zr(o,t,n,s,i)}else if(s=tf(e),typeof s=="function")for(e=s.call(e),a=0;!(o=e.next()).done;)o=o.value,s=r+Fo(o,a++),l+=Zr(o,t,n,s,i);else if(o==="object")throw t=String(e),Error("Objects are not valid as a React child (found: "+(t==="[object Object]"?"object with keys {"+Object.keys(e).join(", ")+"}":t)+"). If you meant to render a collection of children, use an array instead.");return l}function Xr(e,t,n){if(e==null)return e;var r=[],i=0;return Zr(e,r,"","",function(o){return t.call(n,o,i++)}),r}function of(e){if(e._status===-1){var t=e._result;t=t(),t.then(function(n){(e._status===0||e._status===-1)&&(e._status=1,e._result=n)},function(n){(e._status===0||e._status===-1)&&(e._status=2,e._result=n)}),e._status===-1&&(e._status=0,e._result=t)}if(e._status===1)return e._result.default;throw e._result}var Ee={current:null},Jr={transition:null},lf={ReactCurrentDispatcher:Ee,ReactCurrentBatchConfig:Jr,ReactCurrentOwner:Do};function As(){throw Error("act(...) is not supported in production builds of React.")}b.Children={map:Xr,forEach:function(e,t,n){Xr(e,function(){t.apply(this,arguments)},n)},count:function(e){var t=0;return Xr(e,function(){t++}),t},toArray:function(e){return Xr(e,function(t){return t})||[]},only:function(e){if(!Uo(e))throw Error("React.Children.only expected to receive a single React element child.");return e}};b.Component=gn;b.Fragment=Qp;b.Profiler=Yp;b.PureComponent=Ao;b.StrictMode=qp;b.Suspense=Zp;b.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=lf;b.act=As;b.cloneElement=function(e,t,n){if(e==null)throw Error("React.cloneElement(...): The argument must be a React element, but you passed "+e+".");var r=Ls({},e.props),i=e.key,o=e.ref,l=e._owner;if(t!=null){if(t.ref!==void 0&&(o=t.ref,l=Do.current),t.key!==void 0&&(i=""+t.key),e.type&&e.type.defaultProps)var a=e.type.defaultProps;for(s in t)Os.call(t,s)&&!Is.hasOwnProperty(s)&&(r[s]=t[s]===void 0&&a!==void 0?a[s]:t[s])}var s=arguments.length-2;if(s===1)r.children=n;else if(1<s){a=Array(s);for(var p=0;p<s;p++)a[p]=arguments[p+2];r.children=a}return{$$typeof:Xn,type:e.type,key:i,ref:o,props:r,_owner:l}};b.createContext=function(e){return e={$$typeof:Gp,_currentValue:e,_currentValue2:e,_threadCount:0,Provider:null,Consumer:null,_defaultValue:null,_globalName:null},e.Provider={$$typeof:Kp,_context:e},e.Consumer=e};b.createElement=Fs;b.createFactory=function(e){var t=Fs.bind(null,e);return t.type=e,t};b.createRef=function(){return{current:null}};b.forwardRef=function(e){return{$$typeof:Xp,render:e}};b.isValidElement=Uo;b.lazy=function(e){return{$$typeof:ef,_payload:{_status:-1,_result:e},_init:of}};b.memo=function(e,t){return{$$typeof:Jp,type:e,compare:t===void 0?null:t}};b.startTransition=function(e){var t=Jr.transition;Jr.transition={};try{e()}finally{Jr.transition=t}};b.unstable_act=As;b.useCallback=function(e,t){return Ee.current.useCallback(e,t)};b.useContext=function(e){return Ee.current.useContext(e)};b.useDebugValue=function(){};b.useDeferredValue=function(e){return Ee.current.useDeferredValue(e)};b.useEffect=function(e,t){return Ee.current.useEffect(e,t)};b.useId=function(){return Ee.current.useId()};b.useImperativeHandle=function(e,t,n){return Ee.current.useImperativeHandle(e,t,n)};b.useInsertionEffect=function(e,t){return Ee.current.useInsertionEffect(e,t)};b.useLayoutEffect=function(e,t){return Ee.current.useLayoutEffect(e,t)};b.useMemo=function(e,t){return Ee.current.useMemo(e,t)};b.useReducer=function(e,t,n){return Ee.current.useReducer(e,t,n)};b.useRef=function(e){return Ee.current.useRef(e)};b.useState=function(e){return Ee.current.useState(e)};b.useSyncExternalStore=function(e,t,n){return Ee.current.useSyncExternalStore(e,t,n)};b.useTransition=function(){return Ee.current.useTransition()};b.version="18.3.1"});var ei=ct((Sg,Ds)=>{"use strict";Ds.exports=js()});var Ys=ct(W=>{"use strict";function $o(e,t){var n=e.length;e.push(t);e:for(;0<n;){var r=n-1>>>1,i=e[r];if(0<ti(i,t))e[r]=t,e[n]=i,n=r;else break e}}function Ke(e){return e.length===0?null:e[0]}function ri(e){if(e.length===0)return null;var t=e[0],n=e.pop();if(n!==t){e[0]=n;e:for(var r=0,i=e.length,o=i>>>1;r<o;){var l=2*(r+1)-1,a=e[l],s=l+1,p=e[s];if(0>ti(a,n))s<i&&0>ti(p,a)?(e[r]=p,e[s]=n,r=s):(e[r]=a,e[l]=n,r=l);else if(s<i&&0>ti(p,n))e[r]=p,e[s]=n,r=s;else break e}}return t}function ti(e,t){var n=e.sortIndex-t.sortIndex;return n!==0?n:e.id-t.id}typeof performance=="object"&&typeof performance.now=="function"?(Us=performance,W.unstable_now=function(){return Us.now()}):(bo=Date,bs=bo.now(),W.unstable_now=function(){return bo.now()-bs});var Us,bo,bs,rt=[],Et=[],af=1,Ve=null,xe=3,ii=!1,qt=!1,Jn=!1,$s=typeof setTimeout=="function"?setTimeout:null,Bs=typeof clearTimeout=="function"?clearTimeout:null,Vs=typeof setImmediate<"u"?setImmediate:null;typeof navigator<"u"&&navigator.scheduling!==void 0&&navigator.scheduling.isInputPending!==void 0&&navigator.scheduling.isInputPending.bind(navigator.scheduling);function Bo(e){for(var t=Ke(Et);t!==null;){if(t.callback===null)ri(Et);else if(t.startTime<=e)ri(Et),t.sortIndex=t.expirationTime,$o(rt,t);else break;t=Ke(Et)}}function Wo(e){if(Jn=!1,Bo(e),!qt)if(Ke(rt)!==null)qt=!0,qo(Qo);else{var t=Ke(Et);t!==null&&Yo(Wo,t.startTime-e)}}function Qo(e,t){qt=!1,Jn&&(Jn=!1,Bs(er),er=-1),ii=!0;var n=xe;try{for(Bo(t),Ve=Ke(rt);Ve!==null&&(!(Ve.expirationTime>t)||e&&!qs());){var r=Ve.callback;if(typeof r=="function"){Ve.callback=null,xe=Ve.priorityLevel;var i=r(Ve.expirationTime<=t);t=W.unstable_now(),typeof i=="function"?Ve.callback=i:Ve===Ke(rt)&&ri(rt),Bo(t)}else ri(rt);Ve=Ke(rt)}if(Ve!==null)var o=!0;else{var l=Ke(Et);l!==null&&Yo(Wo,l.startTime-t),o=!1}return o}finally{Ve=null,xe=n,ii=!1}}var oi=!1,ni=null,er=-1,Ws=5,Qs=-1;function qs(){return!(W.unstable_now()-Qs<Ws)}function Vo(){if(ni!==null){var e=W.unstable_now();Qs=e;var t=!0;try{t=ni(!0,e)}finally{t?Zn():(oi=!1,ni=null)}}else oi=!1}var Zn;typeof Vs=="function"?Zn=function(){Vs(Vo)}:typeof MessageChannel<"u"?(Ho=new MessageChannel,Hs=Ho.port2,Ho.port1.onmessage=Vo,Zn=function(){Hs.postMessage(null)}):Zn=function(){$s(Vo,0)};var Ho,Hs;function qo(e){ni=e,oi||(oi=!0,Zn())}function Yo(e,t){er=$s(function(){e(W.unstable_now())},t)}W.unstable_IdlePriority=5;W.unstable_ImmediatePriority=1;W.unstable_LowPriority=4;W.unstable_NormalPriority=3;W.unstable_Profiling=null;W.unstable_UserBlockingPriority=2;W.unstable_cancelCallback=function(e){e.callback=null};W.unstable_continueExecution=function(){qt||ii||(qt=!0,qo(Qo))};W.unstable_forceFrameRate=function(e){0>e||125<e?console.error("forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported"):Ws=0<e?Math.floor(1e3/e):5};W.unstable_getCurrentPriorityLevel=function(){return xe};W.unstable_getFirstCallbackNode=function(){return Ke(rt)};W.unstable_next=function(e){switch(xe){case 1:case 2:case 3:var t=3;break;default:t=xe}var n=xe;xe=t;try{return e()}finally{xe=n}};W.unstable_pauseExecution=function(){};W.unstable_requestPaint=function(){};W.unstable_runWithPriority=function(e,t){switch(e){case 1:case 2:case 3:case 4:case 5:break;default:e=3}var n=xe;xe=e;try{return t()}finally{xe=n}};W.unstable_scheduleCallback=function(e,t,n){var r=W.unstable_now();switch(typeof n=="object"&&n!==null?(n=n.delay,n=typeof n=="number"&&0<n?r+n:r):n=r,e){case 1:var i=-1;break;case 2:i=250;break;case 5:i=1073741823;break;case 4:i=1e4;break;default:i=5e3}return i=n+i,e={id:af++,callback:t,priorityLevel:e,startTime:n,expirationTime:i,sortIndex:-1},n>r?(e.sortIndex=n,$o(Et,e),Ke(rt)===null&&e===Ke(Et)&&(Jn?(Bs(er),er=-1):Jn=!0,Yo(Wo,n-r))):(e.sortIndex=i,$o(rt,e),qt||ii||(qt=!0,qo(Qo))),e};W.unstable_shouldYield=qs;W.unstable_wrapCallback=function(e){var t=xe;return function(){var n=xe;xe=t;try{return e.apply(this,arguments)}finally{xe=n}}}});var Gs=ct((Eg,Ks)=>{"use strict";Ks.exports=Ys()});var ep=ct(De=>{"use strict";var sf=ei(),Ae=Gs();function E(e){for(var t="https://reactjs.org/docs/error-decoder.html?invariant="+e,n=1;n<arguments.length;n++)t+="&args[]="+encodeURIComponent(arguments[n]);return"Minified React error #"+e+"; visit "+t+" for the full message or use the non-minified dev environment for full errors and additional helpful warnings."}var rc=new Set,Sr={};function an(e,t){An(e,t),An(e+"Capture",t)}function An(e,t){for(Sr[e]=t,e=0;e<t.length;e++)rc.add(t[e])}var ht=!(typeof window>"u"||typeof window.document>"u"||typeof window.document.createElement>"u"),yl=Object.prototype.hasOwnProperty,uf=/^[:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD][:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\-.0-9\u00B7\u0300-\u036F\u203F-\u2040]*$/,Xs={},Zs={};function cf(e){return yl.call(Zs,e)?!0:yl.call(Xs,e)?!1:uf.test(e)?Zs[e]=!0:(Xs[e]=!0,!1)}function df(e,t,n,r){if(n!==null&&n.type===0)return!1;switch(typeof t){case"function":case"symbol":return!0;case"boolean":return r?!1:n!==null?!n.acceptsBooleans:(e=e.toLowerCase().slice(0,5),e!=="data-"&&e!=="aria-");default:return!1}}function pf(e,t,n,r){if(t===null||typeof t>"u"||df(e,t,n,r))return!0;if(r)return!1;if(n!==null)switch(n.type){case 3:return!t;case 4:return t===!1;case 5:return isNaN(t);case 6:return isNaN(t)||1>t}return!1}function Pe(e,t,n,r,i,o,l){this.acceptsBooleans=t===2||t===3||t===4,this.attributeName=r,this.attributeNamespace=i,this.mustUseProperty=n,this.propertyName=e,this.type=t,this.sanitizeURL=o,this.removeEmptyString=l}var ge={};"children dangerouslySetInnerHTML defaultValue defaultChecked innerHTML suppressContentEditableWarning suppressHydrationWarning style".split(" ").forEach(function(e){ge[e]=new Pe(e,0,!1,e,null,!1,!1)});[["acceptCharset","accept-charset"],["className","class"],["htmlFor","for"],["httpEquiv","http-equiv"]].forEach(function(e){var t=e[0];ge[t]=new Pe(t,1,!1,e[1],null,!1,!1)});["contentEditable","draggable","spellCheck","value"].forEach(function(e){ge[e]=new Pe(e,2,!1,e.toLowerCase(),null,!1,!1)});["autoReverse","externalResourcesRequired","focusable","preserveAlpha"].forEach(function(e){ge[e]=new Pe(e,2,!1,e,null,!1,!1)});"allowFullScreen async autoFocus autoPlay controls default defer disabled disablePictureInPicture disableRemotePlayback formNoValidate hidden loop noModule noValidate open playsInline readOnly required reversed scoped seamless itemScope".split(" ").forEach(function(e){ge[e]=new Pe(e,3,!1,e.toLowerCase(),null,!1,!1)});["checked","multiple","muted","selected"].forEach(function(e){ge[e]=new Pe(e,3,!0,e,null,!1,!1)});["capture","download"].forEach(function(e){ge[e]=new Pe(e,4,!1,e,null,!1,!1)});["cols","rows","size","span"].forEach(function(e){ge[e]=new Pe(e,6,!1,e,null,!1,!1)});["rowSpan","start"].forEach(function(e){ge[e]=new Pe(e,5,!1,e.toLowerCase(),null,!1,!1)});var ua=/[\-:]([a-z])/g;function ca(e){return e[1].toUpperCase()}"accent-height alignment-baseline arabic-form baseline-shift cap-height clip-path clip-rule color-interpolation color-interpolation-filters color-profile color-rendering dominant-baseline enable-background fill-opacity fill-rule flood-color flood-opacity font-family font-size font-size-adjust font-stretch font-style font-variant font-weight glyph-name glyph-orientation-horizontal glyph-orientation-vertical horiz-adv-x horiz-origin-x image-rendering letter-spacing lighting-color marker-end marker-mid marker-start overline-position overline-thickness paint-order panose-1 pointer-events rendering-intent shape-rendering stop-color stop-opacity strikethrough-position strikethrough-thickness stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width text-anchor text-decoration text-rendering underline-position underline-thickness unicode-bidi unicode-range units-per-em v-alphabetic v-hanging v-ideographic v-mathematical vector-effect vert-adv-y vert-origin-x vert-origin-y word-spacing writing-mode xmlns:xlink x-height".split(" ").forEach(function(e){var t=e.replace(ua,ca);ge[t]=new Pe(t,1,!1,e,null,!1,!1)});"xlink:actuate xlink:arcrole xlink:role xlink:show xlink:title xlink:type".split(" ").forEach(function(e){var t=e.replace(ua,ca);ge[t]=new Pe(t,1,!1,e,"http://www.w3.org/1999/xlink",!1,!1)});["xml:base","xml:lang","xml:space"].forEach(function(e){var t=e.replace(ua,ca);ge[t]=new Pe(t,1,!1,e,"http://www.w3.org/XML/1998/namespace",!1,!1)});["tabIndex","crossOrigin"].forEach(function(e){ge[e]=new Pe(e,1,!1,e.toLowerCase(),null,!1,!1)});ge.xlinkHref=new Pe("xlinkHref",1,!1,"xlink:href","http://www.w3.org/1999/xlink",!0,!1);["src","href","action","formAction"].forEach(function(e){ge[e]=new Pe(e,1,!1,e.toLowerCase(),null,!0,!0)});function da(e,t,n,r){var i=ge.hasOwnProperty(t)?ge[t]:null;(i!==null?i.type!==0:r||!(2<t.length)||t[0]!=="o"&&t[0]!=="O"||t[1]!=="n"&&t[1]!=="N")&&(pf(t,n,i,r)&&(n=null),r||i===null?cf(t)&&(n===null?e.removeAttribute(t):e.setAttribute(t,""+n)):i.mustUseProperty?e[i.propertyName]=n===null?i.type===3?!1:"":n:(t=i.attributeName,r=i.attributeNamespace,n===null?e.removeAttribute(t):(i=i.type,n=i===3||i===4&&n===!0?"":""+n,r?e.setAttributeNS(r,t,n):e.setAttribute(t,n))))}var wt=sf.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED,li=Symbol.for("react.element"),vn=Symbol.for("react.portal"),xn=Symbol.for("react.fragment"),pa=Symbol.for("react.strict_mode"),vl=Symbol.for("react.profiler"),ic=Symbol.for("react.provider"),oc=Symbol.for("react.context"),fa=Symbol.for("react.forward_ref"),xl=Symbol.for("react.suspense"),wl=Symbol.for("react.suspense_list"),ma=Symbol.for("react.memo"),Ct=Symbol.for("react.lazy");Symbol.for("react.scope");Symbol.for("react.debug_trace_mode");var lc=Symbol.for("react.offscreen");Symbol.for("react.legacy_hidden");Symbol.for("react.cache");Symbol.for("react.tracing_marker");var Js=Symbol.iterator;function tr(e){return e===null||typeof e!="object"?null:(e=Js&&e[Js]||e["@@iterator"],typeof e=="function"?e:null)}var ee=Object.assign,Ko;function ur(e){if(Ko===void 0)try{throw Error()}catch(n){var t=n.stack.trim().match(/\n( *(at )?)/);Ko=t&&t[1]||""}return`
`+Ko+e}var Go=!1;function Xo(e,t){if(!e||Go)return"";Go=!0;var n=Error.prepareStackTrace;Error.prepareStackTrace=void 0;try{if(t)if(t=function(){throw Error()},Object.defineProperty(t.prototype,"props",{set:function(){throw Error()}}),typeof Reflect=="object"&&Reflect.construct){try{Reflect.construct(t,[])}catch(p){var r=p}Reflect.construct(e,[],t)}else{try{t.call()}catch(p){r=p}e.call(t.prototype)}else{try{throw Error()}catch(p){r=p}e()}}catch(p){if(p&&r&&typeof p.stack=="string"){for(var i=p.stack.split(`
`),o=r.stack.split(`
`),l=i.length-1,a=o.length-1;1<=l&&0<=a&&i[l]!==o[a];)a--;for(;1<=l&&0<=a;l--,a--)if(i[l]!==o[a]){if(l!==1||a!==1)do if(l--,a--,0>a||i[l]!==o[a]){var s=`
`+i[l].replace(" at new "," at ");return e.displayName&&s.includes("<anonymous>")&&(s=s.replace("<anonymous>",e.displayName)),s}while(1<=l&&0<=a);break}}}finally{Go=!1,Error.prepareStackTrace=n}return(e=e?e.displayName||e.name:"")?ur(e):""}function ff(e){switch(e.tag){case 5:return ur(e.type);case 16:return ur("Lazy");case 13:return ur("Suspense");case 19:return ur("SuspenseList");case 0:case 2:case 15:return e=Xo(e.type,!1),e;case 11:return e=Xo(e.type.render,!1),e;case 1:return e=Xo(e.type,!0),e;default:return""}}function kl(e){if(e==null)return null;if(typeof e=="function")return e.displayName||e.name||null;if(typeof e=="string")return e;switch(e){case xn:return"Fragment";case vn:return"Portal";case vl:return"Profiler";case pa:return"StrictMode";case xl:return"Suspense";case wl:return"SuspenseList"}if(typeof e=="object")switch(e.$$typeof){case oc:return(e.displayName||"Context")+".Consumer";case ic:return(e._context.displayName||"Context")+".Provider";case fa:var t=e.render;return e=e.displayName,e||(e=t.displayName||t.name||"",e=e!==""?"ForwardRef("+e+")":"ForwardRef"),e;case ma:return t=e.displayName||null,t!==null?t:kl(e.type)||"Memo";case Ct:t=e._payload,e=e._init;try{return kl(e(t))}catch{}}return null}function mf(e){var t=e.type;switch(e.tag){case 24:return"Cache";case 9:return(t.displayName||"Context")+".Consumer";case 10:return(t._context.displayName||"Context")+".Provider";case 18:return"DehydratedFragment";case 11:return e=t.render,e=e.displayName||e.name||"",t.displayName||(e!==""?"ForwardRef("+e+")":"ForwardRef");case 7:return"Fragment";case 5:return t;case 4:return"Portal";case 3:return"Root";case 6:return"Text";case 16:return kl(t);case 8:return t===pa?"StrictMode":"Mode";case 22:return"Offscreen";case 12:return"Profiler";case 21:return"Scope";case 13:return"Suspense";case 19:return"SuspenseList";case 25:return"TracingMarker";case 1:case 0:case 17:case 2:case 14:case 15:if(typeof t=="function")return t.displayName||t.name||null;if(typeof t=="string")return t}return null}function bt(e){switch(typeof e){case"boolean":case"number":case"string":case"undefined":return e;case"object":return e;default:return""}}function ac(e){var t=e.type;return(e=e.nodeName)&&e.toLowerCase()==="input"&&(t==="checkbox"||t==="radio")}function gf(e){var t=ac(e)?"checked":"value",n=Object.getOwnPropertyDescriptor(e.constructor.prototype,t),r=""+e[t];if(!e.hasOwnProperty(t)&&typeof n<"u"&&typeof n.get=="function"&&typeof n.set=="function"){var i=n.get,o=n.set;return Object.defineProperty(e,t,{configurable:!0,get:function(){return i.call(this)},set:function(l){r=""+l,o.call(this,l)}}),Object.defineProperty(e,t,{enumerable:n.enumerable}),{getValue:function(){return r},setValue:function(l){r=""+l},stopTracking:function(){e._valueTracker=null,delete e[t]}}}}function ai(e){e._valueTracker||(e._valueTracker=gf(e))}function sc(e){if(!e)return!1;var t=e._valueTracker;if(!t)return!0;var n=t.getValue(),r="";return e&&(r=ac(e)?e.checked?"true":"false":e.value),e=r,e!==n?(t.setValue(e),!0):!1}function Fi(e){if(e=e||(typeof document<"u"?document:void 0),typeof e>"u")return null;try{return e.activeElement||e.body}catch{return e.body}}function Sl(e,t){var n=t.checked;return ee({},t,{defaultChecked:void 0,defaultValue:void 0,value:void 0,checked:n??e._wrapperState.initialChecked})}function eu(e,t){var n=t.defaultValue==null?"":t.defaultValue,r=t.checked!=null?t.checked:t.defaultChecked;n=bt(t.value!=null?t.value:n),e._wrapperState={initialChecked:r,initialValue:n,controlled:t.type==="checkbox"||t.type==="radio"?t.checked!=null:t.value!=null}}function uc(e,t){t=t.checked,t!=null&&da(e,"checked",t,!1)}function _l(e,t){uc(e,t);var n=bt(t.value),r=t.type;if(n!=null)r==="number"?(n===0&&e.value===""||e.value!=n)&&(e.value=""+n):e.value!==""+n&&(e.value=""+n);else if(r==="submit"||r==="reset"){e.removeAttribute("value");return}t.hasOwnProperty("value")?El(e,t.type,n):t.hasOwnProperty("defaultValue")&&El(e,t.type,bt(t.defaultValue)),t.checked==null&&t.defaultChecked!=null&&(e.defaultChecked=!!t.defaultChecked)}function tu(e,t,n){if(t.hasOwnProperty("value")||t.hasOwnProperty("defaultValue")){var r=t.type;if(!(r!=="submit"&&r!=="reset"||t.value!==void 0&&t.value!==null))return;t=""+e._wrapperState.initialValue,n||t===e.value||(e.value=t),e.defaultValue=t}n=e.name,n!==""&&(e.name=""),e.defaultChecked=!!e._wrapperState.initialChecked,n!==""&&(e.name=n)}function El(e,t,n){(t!=="number"||Fi(e.ownerDocument)!==e)&&(n==null?e.defaultValue=""+e._wrapperState.initialValue:e.defaultValue!==""+n&&(e.defaultValue=""+n))}var cr=Array.isArray;function Ln(e,t,n,r){if(e=e.options,t){t={};for(var i=0;i<n.length;i++)t["$"+n[i]]=!0;for(n=0;n<e.length;n++)i=t.hasOwnProperty("$"+e[n].value),e[n].selected!==i&&(e[n].selected=i),i&&r&&(e[n].defaultSelected=!0)}else{for(n=""+bt(n),t=null,i=0;i<e.length;i++){if(e[i].value===n){e[i].selected=!0,r&&(e[i].defaultSelected=!0);return}t!==null||e[i].disabled||(t=e[i])}t!==null&&(t.selected=!0)}}function zl(e,t){if(t.dangerouslySetInnerHTML!=null)throw Error(E(91));return ee({},t,{value:void 0,defaultValue:void 0,children:""+e._wrapperState.initialValue})}function nu(e,t){var n=t.value;if(n==null){if(n=t.children,t=t.defaultValue,n!=null){if(t!=null)throw Error(E(92));if(cr(n)){if(1<n.length)throw Error(E(93));n=n[0]}t=n}t==null&&(t=""),n=t}e._wrapperState={initialValue:bt(n)}}function cc(e,t){var n=bt(t.value),r=bt(t.defaultValue);n!=null&&(n=""+n,n!==e.value&&(e.value=n),t.defaultValue==null&&e.defaultValue!==n&&(e.defaultValue=n)),r!=null&&(e.defaultValue=""+r)}function ru(e){var t=e.textContent;t===e._wrapperState.initialValue&&t!==""&&t!==null&&(e.value=t)}function dc(e){switch(e){case"svg":return"http://www.w3.org/2000/svg";case"math":return"http://www.w3.org/1998/Math/MathML";default:return"http://www.w3.org/1999/xhtml"}}function Cl(e,t){return e==null||e==="http://www.w3.org/1999/xhtml"?dc(t):e==="http://www.w3.org/2000/svg"&&t==="foreignObject"?"http://www.w3.org/1999/xhtml":e}var si,pc=function(e){return typeof MSApp<"u"&&MSApp.execUnsafeLocalFunction?function(t,n,r,i){MSApp.execUnsafeLocalFunction(function(){return e(t,n,r,i)})}:e}(function(e,t){if(e.namespaceURI!=="http://www.w3.org/2000/svg"||"innerHTML"in e)e.innerHTML=t;else{for(si=si||document.createElement("div"),si.innerHTML="<svg>"+t.valueOf().toString()+"</svg>",t=si.firstChild;e.firstChild;)e.removeChild(e.firstChild);for(;t.firstChild;)e.appendChild(t.firstChild)}});function _r(e,t){if(t){var n=e.firstChild;if(n&&n===e.lastChild&&n.nodeType===3){n.nodeValue=t;return}}e.textContent=t}var fr={animationIterationCount:!0,aspectRatio:!0,borderImageOutset:!0,borderImageSlice:!0,borderImageWidth:!0,boxFlex:!0,boxFlexGroup:!0,boxOrdinalGroup:!0,columnCount:!0,columns:!0,flex:!0,flexGrow:!0,flexPositive:!0,flexShrink:!0,flexNegative:!0,flexOrder:!0,gridArea:!0,gridRow:!0,gridRowEnd:!0,gridRowSpan:!0,gridRowStart:!0,gridColumn:!0,gridColumnEnd:!0,gridColumnSpan:!0,gridColumnStart:!0,fontWeight:!0,lineClamp:!0,lineHeight:!0,opacity:!0,order:!0,orphans:!0,tabSize:!0,widows:!0,zIndex:!0,zoom:!0,fillOpacity:!0,floodOpacity:!0,stopOpacity:!0,strokeDasharray:!0,strokeDashoffset:!0,strokeMiterlimit:!0,strokeOpacity:!0,strokeWidth:!0},hf=["Webkit","ms","Moz","O"];Object.keys(fr).forEach(function(e){hf.forEach(function(t){t=t+e.charAt(0).toUpperCase()+e.substring(1),fr[t]=fr[e]})});function fc(e,t,n){return t==null||typeof t=="boolean"||t===""?"":n||typeof t!="number"||t===0||fr.hasOwnProperty(e)&&fr[e]?(""+t).trim():t+"px"}function mc(e,t){e=e.style;for(var n in t)if(t.hasOwnProperty(n)){var r=n.indexOf("--")===0,i=fc(n,t[n],r);n==="float"&&(n="cssFloat"),r?e.setProperty(n,i):e[n]=i}}var yf=ee({menuitem:!0},{area:!0,base:!0,br:!0,col:!0,embed:!0,hr:!0,img:!0,input:!0,keygen:!0,link:!0,meta:!0,param:!0,source:!0,track:!0,wbr:!0});function Pl(e,t){if(t){if(yf[e]&&(t.children!=null||t.dangerouslySetInnerHTML!=null))throw Error(E(137,e));if(t.dangerouslySetInnerHTML!=null){if(t.children!=null)throw Error(E(60));if(typeof t.dangerouslySetInnerHTML!="object"||!("__html"in t.dangerouslySetInnerHTML))throw Error(E(61))}if(t.style!=null&&typeof t.style!="object")throw Error(E(62))}}function Tl(e,t){if(e.indexOf("-")===-1)return typeof t.is=="string";switch(e){case"annotation-xml":case"color-profile":case"font-face":case"font-face-src":case"font-face-uri":case"font-face-format":case"font-face-name":case"missing-glyph":return!1;default:return!0}}var Nl=null;function ga(e){return e=e.target||e.srcElement||window,e.correspondingUseElement&&(e=e.correspondingUseElement),e.nodeType===3?e.parentNode:e}var Ll=null,Rn=null,Mn=null;function iu(e){if(e=Vr(e)){if(typeof Ll!="function")throw Error(E(280));var t=e.stateNode;t&&(t=uo(t),Ll(e.stateNode,e.type,t))}}function gc(e){Rn?Mn?Mn.push(e):Mn=[e]:Rn=e}function hc(){if(Rn){var e=Rn,t=Mn;if(Mn=Rn=null,iu(e),t)for(e=0;e<t.length;e++)iu(t[e])}}function yc(e,t){return e(t)}function vc(){}var Zo=!1;function xc(e,t,n){if(Zo)return e(t,n);Zo=!0;try{return yc(e,t,n)}finally{Zo=!1,(Rn!==null||Mn!==null)&&(vc(),hc())}}function Er(e,t){var n=e.stateNode;if(n===null)return null;var r=uo(n);if(r===null)return null;n=r[t];e:switch(t){case"onClick":case"onClickCapture":case"onDoubleClick":case"onDoubleClickCapture":case"onMouseDown":case"onMouseDownCapture":case"onMouseMove":case"onMouseMoveCapture":case"onMouseUp":case"onMouseUpCapture":case"onMouseEnter":(r=!r.disabled)||(e=e.type,r=!(e==="button"||e==="input"||e==="select"||e==="textarea")),e=!r;break e;default:e=!1}if(e)return null;if(n&&typeof n!="function")throw Error(E(231,t,typeof n));return n}var Rl=!1;if(ht)try{hn={},Object.defineProperty(hn,"passive",{get:function(){Rl=!0}}),window.addEventListener("test",hn,hn),window.removeEventListener("test",hn,hn)}catch{Rl=!1}var hn;function vf(e,t,n,r,i,o,l,a,s){var p=Array.prototype.slice.call(arguments,3);try{t.apply(n,p)}catch(x){this.onError(x)}}var mr=!1,Ai=null,ji=!1,Ml=null,xf={onError:function(e){mr=!0,Ai=e}};function wf(e,t,n,r,i,o,l,a,s){mr=!1,Ai=null,vf.apply(xf,arguments)}function kf(e,t,n,r,i,o,l,a,s){if(wf.apply(this,arguments),mr){if(mr){var p=Ai;mr=!1,Ai=null}else throw Error(E(198));ji||(ji=!0,Ml=p)}}function sn(e){var t=e,n=e;if(e.alternate)for(;t.return;)t=t.return;else{e=t;do t=e,t.flags&4098&&(n=t.return),e=t.return;while(e)}return t.tag===3?n:null}function wc(e){if(e.tag===13){var t=e.memoizedState;if(t===null&&(e=e.alternate,e!==null&&(t=e.memoizedState)),t!==null)return t.dehydrated}return null}function ou(e){if(sn(e)!==e)throw Error(E(188))}function Sf(e){var t=e.alternate;if(!t){if(t=sn(e),t===null)throw Error(E(188));return t!==e?null:e}for(var n=e,r=t;;){var i=n.return;if(i===null)break;var o=i.alternate;if(o===null){if(r=i.return,r!==null){n=r;continue}break}if(i.child===o.child){for(o=i.child;o;){if(o===n)return ou(i),e;if(o===r)return ou(i),t;o=o.sibling}throw Error(E(188))}if(n.return!==r.return)n=i,r=o;else{for(var l=!1,a=i.child;a;){if(a===n){l=!0,n=i,r=o;break}if(a===r){l=!0,r=i,n=o;break}a=a.sibling}if(!l){for(a=o.child;a;){if(a===n){l=!0,n=o,r=i;break}if(a===r){l=!0,r=o,n=i;break}a=a.sibling}if(!l)throw Error(E(189))}}if(n.alternate!==r)throw Error(E(190))}if(n.tag!==3)throw Error(E(188));return n.stateNode.current===n?e:t}function kc(e){return e=Sf(e),e!==null?Sc(e):null}function Sc(e){if(e.tag===5||e.tag===6)return e;for(e=e.child;e!==null;){var t=Sc(e);if(t!==null)return t;e=e.sibling}return null}var _c=Ae.unstable_scheduleCallback,lu=Ae.unstable_cancelCallback,_f=Ae.unstable_shouldYield,Ef=Ae.unstable_requestPaint,re=Ae.unstable_now,zf=Ae.unstable_getCurrentPriorityLevel,ha=Ae.unstable_ImmediatePriority,Ec=Ae.unstable_UserBlockingPriority,Di=Ae.unstable_NormalPriority,Cf=Ae.unstable_LowPriority,zc=Ae.unstable_IdlePriority,oo=null,at=null;function Pf(e){if(at&&typeof at.onCommitFiberRoot=="function")try{at.onCommitFiberRoot(oo,e,void 0,(e.current.flags&128)===128)}catch{}}var et=Math.clz32?Math.clz32:Lf,Tf=Math.log,Nf=Math.LN2;function Lf(e){return e>>>=0,e===0?32:31-(Tf(e)/Nf|0)|0}var ui=64,ci=4194304;function dr(e){switch(e&-e){case 1:return 1;case 2:return 2;case 4:return 4;case 8:return 8;case 16:return 16;case 32:return 32;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return e&4194240;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return e&130023424;case 134217728:return 134217728;case 268435456:return 268435456;case 536870912:return 536870912;case 1073741824:return 1073741824;default:return e}}function Ui(e,t){var n=e.pendingLanes;if(n===0)return 0;var r=0,i=e.suspendedLanes,o=e.pingedLanes,l=n&268435455;if(l!==0){var a=l&~i;a!==0?r=dr(a):(o&=l,o!==0&&(r=dr(o)))}else l=n&~i,l!==0?r=dr(l):o!==0&&(r=dr(o));if(r===0)return 0;if(t!==0&&t!==r&&!(t&i)&&(i=r&-r,o=t&-t,i>=o||i===16&&(o&4194240)!==0))return t;if(r&4&&(r|=n&16),t=e.entangledLanes,t!==0)for(e=e.entanglements,t&=r;0<t;)n=31-et(t),i=1<<n,r|=e[n],t&=~i;return r}function Rf(e,t){switch(e){case 1:case 2:case 4:return t+250;case 8:case 16:case 32:case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return t+5e3;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return-1;case 134217728:case 268435456:case 536870912:case 1073741824:return-1;default:return-1}}function Mf(e,t){for(var n=e.suspendedLanes,r=e.pingedLanes,i=e.expirationTimes,o=e.pendingLanes;0<o;){var l=31-et(o),a=1<<l,s=i[l];s===-1?(!(a&n)||a&r)&&(i[l]=Rf(a,t)):s<=t&&(e.expiredLanes|=a),o&=~a}}function Ol(e){return e=e.pendingLanes&-1073741825,e!==0?e:e&1073741824?1073741824:0}function Cc(){var e=ui;return ui<<=1,!(ui&4194240)&&(ui=64),e}function Jo(e){for(var t=[],n=0;31>n;n++)t.push(e);return t}function Ur(e,t,n){e.pendingLanes|=t,t!==536870912&&(e.suspendedLanes=0,e.pingedLanes=0),e=e.eventTimes,t=31-et(t),e[t]=n}function Of(e,t){var n=e.pendingLanes&~t;e.pendingLanes=t,e.suspendedLanes=0,e.pingedLanes=0,e.expiredLanes&=t,e.mutableReadLanes&=t,e.entangledLanes&=t,t=e.entanglements;var r=e.eventTimes;for(e=e.expirationTimes;0<n;){var i=31-et(n),o=1<<i;t[i]=0,r[i]=-1,e[i]=-1,n&=~o}}function ya(e,t){var n=e.entangledLanes|=t;for(e=e.entanglements;n;){var r=31-et(n),i=1<<r;i&t|e[r]&t&&(e[r]|=t),n&=~i}}var $=0;function Pc(e){return e&=-e,1<e?4<e?e&268435455?16:536870912:4:1}var Tc,va,Nc,Lc,Rc,Il=!1,di=[],Mt=null,Ot=null,It=null,zr=new Map,Cr=new Map,Tt=[],If="mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset submit".split(" ");function au(e,t){switch(e){case"focusin":case"focusout":Mt=null;break;case"dragenter":case"dragleave":Ot=null;break;case"mouseover":case"mouseout":It=null;break;case"pointerover":case"pointerout":zr.delete(t.pointerId);break;case"gotpointercapture":case"lostpointercapture":Cr.delete(t.pointerId)}}function nr(e,t,n,r,i,o){return e===null||e.nativeEvent!==o?(e={blockedOn:t,domEventName:n,eventSystemFlags:r,nativeEvent:o,targetContainers:[i]},t!==null&&(t=Vr(t),t!==null&&va(t)),e):(e.eventSystemFlags|=r,t=e.targetContainers,i!==null&&t.indexOf(i)===-1&&t.push(i),e)}function Ff(e,t,n,r,i){switch(t){case"focusin":return Mt=nr(Mt,e,t,n,r,i),!0;case"dragenter":return Ot=nr(Ot,e,t,n,r,i),!0;case"mouseover":return It=nr(It,e,t,n,r,i),!0;case"pointerover":var o=i.pointerId;return zr.set(o,nr(zr.get(o)||null,e,t,n,r,i)),!0;case"gotpointercapture":return o=i.pointerId,Cr.set(o,nr(Cr.get(o)||null,e,t,n,r,i)),!0}return!1}function Mc(e){var t=Gt(e.target);if(t!==null){var n=sn(t);if(n!==null){if(t=n.tag,t===13){if(t=wc(n),t!==null){e.blockedOn=t,Rc(e.priority,function(){Nc(n)});return}}else if(t===3&&n.stateNode.current.memoizedState.isDehydrated){e.blockedOn=n.tag===3?n.stateNode.containerInfo:null;return}}}e.blockedOn=null}function zi(e){if(e.blockedOn!==null)return!1;for(var t=e.targetContainers;0<t.length;){var n=Fl(e.domEventName,e.eventSystemFlags,t[0],e.nativeEvent);if(n===null){n=e.nativeEvent;var r=new n.constructor(n.type,n);Nl=r,n.target.dispatchEvent(r),Nl=null}else return t=Vr(n),t!==null&&va(t),e.blockedOn=n,!1;t.shift()}return!0}function su(e,t,n){zi(e)&&n.delete(t)}function Af(){Il=!1,Mt!==null&&zi(Mt)&&(Mt=null),Ot!==null&&zi(Ot)&&(Ot=null),It!==null&&zi(It)&&(It=null),zr.forEach(su),Cr.forEach(su)}function rr(e,t){e.blockedOn===t&&(e.blockedOn=null,Il||(Il=!0,Ae.unstable_scheduleCallback(Ae.unstable_NormalPriority,Af)))}function Pr(e){function t(i){return rr(i,e)}if(0<di.length){rr(di[0],e);for(var n=1;n<di.length;n++){var r=di[n];r.blockedOn===e&&(r.blockedOn=null)}}for(Mt!==null&&rr(Mt,e),Ot!==null&&rr(Ot,e),It!==null&&rr(It,e),zr.forEach(t),Cr.forEach(t),n=0;n<Tt.length;n++)r=Tt[n],r.blockedOn===e&&(r.blockedOn=null);for(;0<Tt.length&&(n=Tt[0],n.blockedOn===null);)Mc(n),n.blockedOn===null&&Tt.shift()}var On=wt.ReactCurrentBatchConfig,bi=!0;function jf(e,t,n,r){var i=$,o=On.transition;On.transition=null;try{$=1,xa(e,t,n,r)}finally{$=i,On.transition=o}}function Df(e,t,n,r){var i=$,o=On.transition;On.transition=null;try{$=4,xa(e,t,n,r)}finally{$=i,On.transition=o}}function xa(e,t,n,r){if(bi){var i=Fl(e,t,n,r);if(i===null)ll(e,t,r,Vi,n),au(e,r);else if(Ff(i,e,t,n,r))r.stopPropagation();else if(au(e,r),t&4&&-1<If.indexOf(e)){for(;i!==null;){var o=Vr(i);if(o!==null&&Tc(o),o=Fl(e,t,n,r),o===null&&ll(e,t,r,Vi,n),o===i)break;i=o}i!==null&&r.stopPropagation()}else ll(e,t,r,null,n)}}var Vi=null;function Fl(e,t,n,r){if(Vi=null,e=ga(r),e=Gt(e),e!==null)if(t=sn(e),t===null)e=null;else if(n=t.tag,n===13){if(e=wc(t),e!==null)return e;e=null}else if(n===3){if(t.stateNode.current.memoizedState.isDehydrated)return t.tag===3?t.stateNode.containerInfo:null;e=null}else t!==e&&(e=null);return Vi=e,null}function Oc(e){switch(e){case"cancel":case"click":case"close":case"contextmenu":case"copy":case"cut":case"auxclick":case"dblclick":case"dragend":case"dragstart":case"drop":case"focusin":case"focusout":case"input":case"invalid":case"keydown":case"keypress":case"keyup":case"mousedown":case"mouseup":case"paste":case"pause":case"play":case"pointercancel":case"pointerdown":case"pointerup":case"ratechange":case"reset":case"resize":case"seeked":case"submit":case"touchcancel":case"touchend":case"touchstart":case"volumechange":case"change":case"selectionchange":case"textInput":case"compositionstart":case"compositionend":case"compositionupdate":case"beforeblur":case"afterblur":case"beforeinput":case"blur":case"fullscreenchange":case"focus":case"hashchange":case"popstate":case"select":case"selectstart":return 1;case"drag":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"mousemove":case"mouseout":case"mouseover":case"pointermove":case"pointerout":case"pointerover":case"scroll":case"toggle":case"touchmove":case"wheel":case"mouseenter":case"mouseleave":case"pointerenter":case"pointerleave":return 4;case"message":switch(zf()){case ha:return 1;case Ec:return 4;case Di:case Cf:return 16;case zc:return 536870912;default:return 16}default:return 16}}var Lt=null,wa=null,Ci=null;function Ic(){if(Ci)return Ci;var e,t=wa,n=t.length,r,i="value"in Lt?Lt.value:Lt.textContent,o=i.length;for(e=0;e<n&&t[e]===i[e];e++);var l=n-e;for(r=1;r<=l&&t[n-r]===i[o-r];r++);return Ci=i.slice(e,1<r?1-r:void 0)}function Pi(e){var t=e.keyCode;return"charCode"in e?(e=e.charCode,e===0&&t===13&&(e=13)):e=t,e===10&&(e=13),32<=e||e===13?e:0}function pi(){return!0}function uu(){return!1}function je(e){function t(n,r,i,o,l){this._reactName=n,this._targetInst=i,this.type=r,this.nativeEvent=o,this.target=l,this.currentTarget=null;for(var a in e)e.hasOwnProperty(a)&&(n=e[a],this[a]=n?n(o):o[a]);return this.isDefaultPrevented=(o.defaultPrevented!=null?o.defaultPrevented:o.returnValue===!1)?pi:uu,this.isPropagationStopped=uu,this}return ee(t.prototype,{preventDefault:function(){this.defaultPrevented=!0;var n=this.nativeEvent;n&&(n.preventDefault?n.preventDefault():typeof n.returnValue!="unknown"&&(n.returnValue=!1),this.isDefaultPrevented=pi)},stopPropagation:function(){var n=this.nativeEvent;n&&(n.stopPropagation?n.stopPropagation():typeof n.cancelBubble!="unknown"&&(n.cancelBubble=!0),this.isPropagationStopped=pi)},persist:function(){},isPersistent:pi}),t}var $n={eventPhase:0,bubbles:0,cancelable:0,timeStamp:function(e){return e.timeStamp||Date.now()},defaultPrevented:0,isTrusted:0},ka=je($n),br=ee({},$n,{view:0,detail:0}),Uf=je(br),el,tl,ir,lo=ee({},br,{screenX:0,screenY:0,clientX:0,clientY:0,pageX:0,pageY:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,getModifierState:Sa,button:0,buttons:0,relatedTarget:function(e){return e.relatedTarget===void 0?e.fromElement===e.srcElement?e.toElement:e.fromElement:e.relatedTarget},movementX:function(e){return"movementX"in e?e.movementX:(e!==ir&&(ir&&e.type==="mousemove"?(el=e.screenX-ir.screenX,tl=e.screenY-ir.screenY):tl=el=0,ir=e),el)},movementY:function(e){return"movementY"in e?e.movementY:tl}}),cu=je(lo),bf=ee({},lo,{dataTransfer:0}),Vf=je(bf),Hf=ee({},br,{relatedTarget:0}),nl=je(Hf),$f=ee({},$n,{animationName:0,elapsedTime:0,pseudoElement:0}),Bf=je($f),Wf=ee({},$n,{clipboardData:function(e){return"clipboardData"in e?e.clipboardData:window.clipboardData}}),Qf=je(Wf),qf=ee({},$n,{data:0}),du=je(qf),Yf={Esc:"Escape",Spacebar:" ",Left:"ArrowLeft",Up:"ArrowUp",Right:"ArrowRight",Down:"ArrowDown",Del:"Delete",Win:"OS",Menu:"ContextMenu",Apps:"ContextMenu",Scroll:"ScrollLock",MozPrintableKey:"Unidentified"},Kf={8:"Backspace",9:"Tab",12:"Clear",13:"Enter",16:"Shift",17:"Control",18:"Alt",19:"Pause",20:"CapsLock",27:"Escape",32:" ",33:"PageUp",34:"PageDown",35:"End",36:"Home",37:"ArrowLeft",38:"ArrowUp",39:"ArrowRight",40:"ArrowDown",45:"Insert",46:"Delete",112:"F1",113:"F2",114:"F3",115:"F4",116:"F5",117:"F6",118:"F7",119:"F8",120:"F9",121:"F10",122:"F11",123:"F12",144:"NumLock",145:"ScrollLock",224:"Meta"},Gf={Alt:"altKey",Control:"ctrlKey",Meta:"metaKey",Shift:"shiftKey"};function Xf(e){var t=this.nativeEvent;return t.getModifierState?t.getModifierState(e):(e=Gf[e])?!!t[e]:!1}function Sa(){return Xf}var Zf=ee({},br,{key:function(e){if(e.key){var t=Yf[e.key]||e.key;if(t!=="Unidentified")return t}return e.type==="keypress"?(e=Pi(e),e===13?"Enter":String.fromCharCode(e)):e.type==="keydown"||e.type==="keyup"?Kf[e.keyCode]||"Unidentified":""},code:0,location:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,repeat:0,locale:0,getModifierState:Sa,charCode:function(e){return e.type==="keypress"?Pi(e):0},keyCode:function(e){return e.type==="keydown"||e.type==="keyup"?e.keyCode:0},which:function(e){return e.type==="keypress"?Pi(e):e.type==="keydown"||e.type==="keyup"?e.keyCode:0}}),Jf=je(Zf),em=ee({},lo,{pointerId:0,width:0,height:0,pressure:0,tangentialPressure:0,tiltX:0,tiltY:0,twist:0,pointerType:0,isPrimary:0}),pu=je(em),tm=ee({},br,{touches:0,targetTouches:0,changedTouches:0,altKey:0,metaKey:0,ctrlKey:0,shiftKey:0,getModifierState:Sa}),nm=je(tm),rm=ee({},$n,{propertyName:0,elapsedTime:0,pseudoElement:0}),im=je(rm),om=ee({},lo,{deltaX:function(e){return"deltaX"in e?e.deltaX:"wheelDeltaX"in e?-e.wheelDeltaX:0},deltaY:function(e){return"deltaY"in e?e.deltaY:"wheelDeltaY"in e?-e.wheelDeltaY:"wheelDelta"in e?-e.wheelDelta:0},deltaZ:0,deltaMode:0}),lm=je(om),am=[9,13,27,32],_a=ht&&"CompositionEvent"in window,gr=null;ht&&"documentMode"in document&&(gr=document.documentMode);var sm=ht&&"TextEvent"in window&&!gr,Fc=ht&&(!_a||gr&&8<gr&&11>=gr),fu=" ",mu=!1;function Ac(e,t){switch(e){case"keyup":return am.indexOf(t.keyCode)!==-1;case"keydown":return t.keyCode!==229;case"keypress":case"mousedown":case"focusout":return!0;default:return!1}}function jc(e){return e=e.detail,typeof e=="object"&&"data"in e?e.data:null}var wn=!1;function um(e,t){switch(e){case"compositionend":return jc(t);case"keypress":return t.which!==32?null:(mu=!0,fu);case"textInput":return e=t.data,e===fu&&mu?null:e;default:return null}}function cm(e,t){if(wn)return e==="compositionend"||!_a&&Ac(e,t)?(e=Ic(),Ci=wa=Lt=null,wn=!1,e):null;switch(e){case"paste":return null;case"keypress":if(!(t.ctrlKey||t.altKey||t.metaKey)||t.ctrlKey&&t.altKey){if(t.char&&1<t.char.length)return t.char;if(t.which)return String.fromCharCode(t.which)}return null;case"compositionend":return Fc&&t.locale!=="ko"?null:t.data;default:return null}}var dm={color:!0,date:!0,datetime:!0,"datetime-local":!0,email:!0,month:!0,number:!0,password:!0,range:!0,search:!0,tel:!0,text:!0,time:!0,url:!0,week:!0};function gu(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t==="input"?!!dm[e.type]:t==="textarea"}function Dc(e,t,n,r){gc(r),t=Hi(t,"onChange"),0<t.length&&(n=new ka("onChange","change",null,n,r),e.push({event:n,listeners:t}))}var hr=null,Tr=null;function pm(e){Kc(e,0)}function ao(e){var t=_n(e);if(sc(t))return e}function fm(e,t){if(e==="change")return t}var Uc=!1;ht&&(ht?(mi="oninput"in document,mi||(rl=document.createElement("div"),rl.setAttribute("oninput","return;"),mi=typeof rl.oninput=="function"),fi=mi):fi=!1,Uc=fi&&(!document.documentMode||9<document.documentMode));var fi,mi,rl;function hu(){hr&&(hr.detachEvent("onpropertychange",bc),Tr=hr=null)}function bc(e){if(e.propertyName==="value"&&ao(Tr)){var t=[];Dc(t,Tr,e,ga(e)),xc(pm,t)}}function mm(e,t,n){e==="focusin"?(hu(),hr=t,Tr=n,hr.attachEvent("onpropertychange",bc)):e==="focusout"&&hu()}function gm(e){if(e==="selectionchange"||e==="keyup"||e==="keydown")return ao(Tr)}function hm(e,t){if(e==="click")return ao(t)}function ym(e,t){if(e==="input"||e==="change")return ao(t)}function vm(e,t){return e===t&&(e!==0||1/e===1/t)||e!==e&&t!==t}var nt=typeof Object.is=="function"?Object.is:vm;function Nr(e,t){if(nt(e,t))return!0;if(typeof e!="object"||e===null||typeof t!="object"||t===null)return!1;var n=Object.keys(e),r=Object.keys(t);if(n.length!==r.length)return!1;for(r=0;r<n.length;r++){var i=n[r];if(!yl.call(t,i)||!nt(e[i],t[i]))return!1}return!0}function yu(e){for(;e&&e.firstChild;)e=e.firstChild;return e}function vu(e,t){var n=yu(e);e=0;for(var r;n;){if(n.nodeType===3){if(r=e+n.textContent.length,e<=t&&r>=t)return{node:n,offset:t-e};e=r}e:{for(;n;){if(n.nextSibling){n=n.nextSibling;break e}n=n.parentNode}n=void 0}n=yu(n)}}function Vc(e,t){return e&&t?e===t?!0:e&&e.nodeType===3?!1:t&&t.nodeType===3?Vc(e,t.parentNode):"contains"in e?e.contains(t):e.compareDocumentPosition?!!(e.compareDocumentPosition(t)&16):!1:!1}function Hc(){for(var e=window,t=Fi();t instanceof e.HTMLIFrameElement;){try{var n=typeof t.contentWindow.location.href=="string"}catch{n=!1}if(n)e=t.contentWindow;else break;t=Fi(e.document)}return t}function Ea(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t&&(t==="input"&&(e.type==="text"||e.type==="search"||e.type==="tel"||e.type==="url"||e.type==="password")||t==="textarea"||e.contentEditable==="true")}function xm(e){var t=Hc(),n=e.focusedElem,r=e.selectionRange;if(t!==n&&n&&n.ownerDocument&&Vc(n.ownerDocument.documentElement,n)){if(r!==null&&Ea(n)){if(t=r.start,e=r.end,e===void 0&&(e=t),"selectionStart"in n)n.selectionStart=t,n.selectionEnd=Math.min(e,n.value.length);else if(e=(t=n.ownerDocument||document)&&t.defaultView||window,e.getSelection){e=e.getSelection();var i=n.textContent.length,o=Math.min(r.start,i);r=r.end===void 0?o:Math.min(r.end,i),!e.extend&&o>r&&(i=r,r=o,o=i),i=vu(n,o);var l=vu(n,r);i&&l&&(e.rangeCount!==1||e.anchorNode!==i.node||e.anchorOffset!==i.offset||e.focusNode!==l.node||e.focusOffset!==l.offset)&&(t=t.createRange(),t.setStart(i.node,i.offset),e.removeAllRanges(),o>r?(e.addRange(t),e.extend(l.node,l.offset)):(t.setEnd(l.node,l.offset),e.addRange(t)))}}for(t=[],e=n;e=e.parentNode;)e.nodeType===1&&t.push({element:e,left:e.scrollLeft,top:e.scrollTop});for(typeof n.focus=="function"&&n.focus(),n=0;n<t.length;n++)e=t[n],e.element.scrollLeft=e.left,e.element.scrollTop=e.top}}var wm=ht&&"documentMode"in document&&11>=document.documentMode,kn=null,Al=null,yr=null,jl=!1;function xu(e,t,n){var r=n.window===n?n.document:n.nodeType===9?n:n.ownerDocument;jl||kn==null||kn!==Fi(r)||(r=kn,"selectionStart"in r&&Ea(r)?r={start:r.selectionStart,end:r.selectionEnd}:(r=(r.ownerDocument&&r.ownerDocument.defaultView||window).getSelection(),r={anchorNode:r.anchorNode,anchorOffset:r.anchorOffset,focusNode:r.focusNode,focusOffset:r.focusOffset}),yr&&Nr(yr,r)||(yr=r,r=Hi(Al,"onSelect"),0<r.length&&(t=new ka("onSelect","select",null,t,n),e.push({event:t,listeners:r}),t.target=kn)))}function gi(e,t){var n={};return n[e.toLowerCase()]=t.toLowerCase(),n["Webkit"+e]="webkit"+t,n["Moz"+e]="moz"+t,n}var Sn={animationend:gi("Animation","AnimationEnd"),animationiteration:gi("Animation","AnimationIteration"),animationstart:gi("Animation","AnimationStart"),transitionend:gi("Transition","TransitionEnd")},il={},$c={};ht&&($c=document.createElement("div").style,"AnimationEvent"in window||(delete Sn.animationend.animation,delete Sn.animationiteration.animation,delete Sn.animationstart.animation),"TransitionEvent"in window||delete Sn.transitionend.transition);function so(e){if(il[e])return il[e];if(!Sn[e])return e;var t=Sn[e],n;for(n in t)if(t.hasOwnProperty(n)&&n in $c)return il[e]=t[n];return e}var Bc=so("animationend"),Wc=so("animationiteration"),Qc=so("animationstart"),qc=so("transitionend"),Yc=new Map,wu="abort auxClick cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll toggle touchMove waiting wheel".split(" ");function Ht(e,t){Yc.set(e,t),an(t,[e])}for(hi=0;hi<wu.length;hi++)yi=wu[hi],ku=yi.toLowerCase(),Su=yi[0].toUpperCase()+yi.slice(1),Ht(ku,"on"+Su);var yi,ku,Su,hi;Ht(Bc,"onAnimationEnd");Ht(Wc,"onAnimationIteration");Ht(Qc,"onAnimationStart");Ht("dblclick","onDoubleClick");Ht("focusin","onFocus");Ht("focusout","onBlur");Ht(qc,"onTransitionEnd");An("onMouseEnter",["mouseout","mouseover"]);An("onMouseLeave",["mouseout","mouseover"]);An("onPointerEnter",["pointerout","pointerover"]);An("onPointerLeave",["pointerout","pointerover"]);an("onChange","change click focusin focusout input keydown keyup selectionchange".split(" "));an("onSelect","focusout contextmenu dragend focusin keydown keyup mousedown mouseup selectionchange".split(" "));an("onBeforeInput",["compositionend","keypress","textInput","paste"]);an("onCompositionEnd","compositionend focusout keydown keypress keyup mousedown".split(" "));an("onCompositionStart","compositionstart focusout keydown keypress keyup mousedown".split(" "));an("onCompositionUpdate","compositionupdate focusout keydown keypress keyup mousedown".split(" "));var pr="abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting".split(" "),km=new Set("cancel close invalid load scroll toggle".split(" ").concat(pr));function _u(e,t,n){var r=e.type||"unknown-event";e.currentTarget=n,kf(r,t,void 0,e),e.currentTarget=null}function Kc(e,t){t=(t&4)!==0;for(var n=0;n<e.length;n++){var r=e[n],i=r.event;r=r.listeners;e:{var o=void 0;if(t)for(var l=r.length-1;0<=l;l--){var a=r[l],s=a.instance,p=a.currentTarget;if(a=a.listener,s!==o&&i.isPropagationStopped())break e;_u(i,a,p),o=s}else for(l=0;l<r.length;l++){if(a=r[l],s=a.instance,p=a.currentTarget,a=a.listener,s!==o&&i.isPropagationStopped())break e;_u(i,a,p),o=s}}}if(ji)throw e=Ml,ji=!1,Ml=null,e}function K(e,t){var n=t[Hl];n===void 0&&(n=t[Hl]=new Set);var r=e+"__bubble";n.has(r)||(Gc(t,e,2,!1),n.add(r))}function ol(e,t,n){var r=0;t&&(r|=4),Gc(n,e,r,t)}var vi="_reactListening"+Math.random().toString(36).slice(2);function Lr(e){if(!e[vi]){e[vi]=!0,rc.forEach(function(n){n!=="selectionchange"&&(km.has(n)||ol(n,!1,e),ol(n,!0,e))});var t=e.nodeType===9?e:e.ownerDocument;t===null||t[vi]||(t[vi]=!0,ol("selectionchange",!1,t))}}function Gc(e,t,n,r){switch(Oc(t)){case 1:var i=jf;break;case 4:i=Df;break;default:i=xa}n=i.bind(null,t,n,e),i=void 0,!Rl||t!=="touchstart"&&t!=="touchmove"&&t!=="wheel"||(i=!0),r?i!==void 0?e.addEventListener(t,n,{capture:!0,passive:i}):e.addEventListener(t,n,!0):i!==void 0?e.addEventListener(t,n,{passive:i}):e.addEventListener(t,n,!1)}function ll(e,t,n,r,i){var o=r;if(!(t&1)&&!(t&2)&&r!==null)e:for(;;){if(r===null)return;var l=r.tag;if(l===3||l===4){var a=r.stateNode.containerInfo;if(a===i||a.nodeType===8&&a.parentNode===i)break;if(l===4)for(l=r.return;l!==null;){var s=l.tag;if((s===3||s===4)&&(s=l.stateNode.containerInfo,s===i||s.nodeType===8&&s.parentNode===i))return;l=l.return}for(;a!==null;){if(l=Gt(a),l===null)return;if(s=l.tag,s===5||s===6){r=o=l;continue e}a=a.parentNode}}r=r.return}xc(function(){var p=o,x=ga(n),h=[];e:{var m=Yc.get(e);if(m!==void 0){var k=ka,_=e;switch(e){case"keypress":if(Pi(n)===0)break e;case"keydown":case"keyup":k=Jf;break;case"focusin":_="focus",k=nl;break;case"focusout":_="blur",k=nl;break;case"beforeblur":case"afterblur":k=nl;break;case"click":if(n.button===2)break e;case"auxclick":case"dblclick":case"mousedown":case"mousemove":case"mouseup":case"mouseout":case"mouseover":case"contextmenu":k=cu;break;case"drag":case"dragend":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"dragstart":case"drop":k=Vf;break;case"touchcancel":case"touchend":case"touchmove":case"touchstart":k=nm;break;case Bc:case Wc:case Qc:k=Bf;break;case qc:k=im;break;case"scroll":k=Uf;break;case"wheel":k=lm;break;case"copy":case"cut":case"paste":k=Qf;break;case"gotpointercapture":case"lostpointercapture":case"pointercancel":case"pointerdown":case"pointermove":case"pointerout":case"pointerover":case"pointerup":k=pu}var w=(t&4)!==0,T=!w&&e==="scroll",c=w?m!==null?m+"Capture":null:m;w=[];for(var u=p,f;u!==null;){f=u;var y=f.stateNode;if(f.tag===5&&y!==null&&(f=y,c!==null&&(y=Er(u,c),y!=null&&w.push(Rr(u,y,f)))),T)break;u=u.return}0<w.length&&(m=new k(m,_,null,n,x),h.push({event:m,listeners:w}))}}if(!(t&7)){e:{if(m=e==="mouseover"||e==="pointerover",k=e==="mouseout"||e==="pointerout",m&&n!==Nl&&(_=n.relatedTarget||n.fromElement)&&(Gt(_)||_[yt]))break e;if((k||m)&&(m=x.window===x?x:(m=x.ownerDocument)?m.defaultView||m.parentWindow:window,k?(_=n.relatedTarget||n.toElement,k=p,_=_?Gt(_):null,_!==null&&(T=sn(_),_!==T||_.tag!==5&&_.tag!==6)&&(_=null)):(k=null,_=p),k!==_)){if(w=cu,y="onMouseLeave",c="onMouseEnter",u="mouse",(e==="pointerout"||e==="pointerover")&&(w=pu,y="onPointerLeave",c="onPointerEnter",u="pointer"),T=k==null?m:_n(k),f=_==null?m:_n(_),m=new w(y,u+"leave",k,n,x),m.target=T,m.relatedTarget=f,y=null,Gt(x)===p&&(w=new w(c,u+"enter",_,n,x),w.target=f,w.relatedTarget=T,y=w),T=y,k&&_)t:{for(w=k,c=_,u=0,f=w;f;f=yn(f))u++;for(f=0,y=c;y;y=yn(y))f++;for(;0<u-f;)w=yn(w),u--;for(;0<f-u;)c=yn(c),f--;for(;u--;){if(w===c||c!==null&&w===c.alternate)break t;w=yn(w),c=yn(c)}w=null}else w=null;k!==null&&Eu(h,m,k,w,!1),_!==null&&T!==null&&Eu(h,T,_,w,!0)}}e:{if(m=p?_n(p):window,k=m.nodeName&&m.nodeName.toLowerCase(),k==="select"||k==="input"&&m.type==="file")var S=fm;else if(gu(m))if(Uc)S=ym;else{S=gm;var N=mm}else(k=m.nodeName)&&k.toLowerCase()==="input"&&(m.type==="checkbox"||m.type==="radio")&&(S=hm);if(S&&(S=S(e,p))){Dc(h,S,n,x);break e}N&&N(e,m,p),e==="focusout"&&(N=m._wrapperState)&&N.controlled&&m.type==="number"&&El(m,"number",m.value)}switch(N=p?_n(p):window,e){case"focusin":(gu(N)||N.contentEditable==="true")&&(kn=N,Al=p,yr=null);break;case"focusout":yr=Al=kn=null;break;case"mousedown":jl=!0;break;case"contextmenu":case"mouseup":case"dragend":jl=!1,xu(h,n,x);break;case"selectionchange":if(wm)break;case"keydown":case"keyup":xu(h,n,x)}var R;if(_a)e:{switch(e){case"compositionstart":var P="onCompositionStart";break e;case"compositionend":P="onCompositionEnd";break e;case"compositionupdate":P="onCompositionUpdate";break e}P=void 0}else wn?Ac(e,n)&&(P="onCompositionEnd"):e==="keydown"&&n.keyCode===229&&(P="onCompositionStart");P&&(Fc&&n.locale!=="ko"&&(wn||P!=="onCompositionStart"?P==="onCompositionEnd"&&wn&&(R=Ic()):(Lt=x,wa="value"in Lt?Lt.value:Lt.textContent,wn=!0)),N=Hi(p,P),0<N.length&&(P=new du(P,e,null,n,x),h.push({event:P,listeners:N}),R?P.data=R:(R=jc(n),R!==null&&(P.data=R)))),(R=sm?um(e,n):cm(e,n))&&(p=Hi(p,"onBeforeInput"),0<p.length&&(x=new du("onBeforeInput","beforeinput",null,n,x),h.push({event:x,listeners:p}),x.data=R))}Kc(h,t)})}function Rr(e,t,n){return{instance:e,listener:t,currentTarget:n}}function Hi(e,t){for(var n=t+"Capture",r=[];e!==null;){var i=e,o=i.stateNode;i.tag===5&&o!==null&&(i=o,o=Er(e,n),o!=null&&r.unshift(Rr(e,o,i)),o=Er(e,t),o!=null&&r.push(Rr(e,o,i))),e=e.return}return r}function yn(e){if(e===null)return null;do e=e.return;while(e&&e.tag!==5);return e||null}function Eu(e,t,n,r,i){for(var o=t._reactName,l=[];n!==null&&n!==r;){var a=n,s=a.alternate,p=a.stateNode;if(s!==null&&s===r)break;a.tag===5&&p!==null&&(a=p,i?(s=Er(n,o),s!=null&&l.unshift(Rr(n,s,a))):i||(s=Er(n,o),s!=null&&l.push(Rr(n,s,a)))),n=n.return}l.length!==0&&e.push({event:t,listeners:l})}var Sm=/\r\n?/g,_m=/\u0000|\uFFFD/g;function zu(e){return(typeof e=="string"?e:""+e).replace(Sm,`
`).replace(_m,"")}function xi(e,t,n){if(t=zu(t),zu(e)!==t&&n)throw Error(E(425))}function $i(){}var Dl=null,Ul=null;function bl(e,t){return e==="textarea"||e==="noscript"||typeof t.children=="string"||typeof t.children=="number"||typeof t.dangerouslySetInnerHTML=="object"&&t.dangerouslySetInnerHTML!==null&&t.dangerouslySetInnerHTML.__html!=null}var Vl=typeof setTimeout=="function"?setTimeout:void 0,Em=typeof clearTimeout=="function"?clearTimeout:void 0,Cu=typeof Promise=="function"?Promise:void 0,zm=typeof queueMicrotask=="function"?queueMicrotask:typeof Cu<"u"?function(e){return Cu.resolve(null).then(e).catch(Cm)}:Vl;function Cm(e){setTimeout(function(){throw e})}function al(e,t){var n=t,r=0;do{var i=n.nextSibling;if(e.removeChild(n),i&&i.nodeType===8)if(n=i.data,n==="/$"){if(r===0){e.removeChild(i),Pr(t);return}r--}else n!=="$"&&n!=="$?"&&n!=="$!"||r++;n=i}while(n);Pr(t)}function Ft(e){for(;e!=null;e=e.nextSibling){var t=e.nodeType;if(t===1||t===3)break;if(t===8){if(t=e.data,t==="$"||t==="$!"||t==="$?")break;if(t==="/$")return null}}return e}function Pu(e){e=e.previousSibling;for(var t=0;e;){if(e.nodeType===8){var n=e.data;if(n==="$"||n==="$!"||n==="$?"){if(t===0)return e;t--}else n==="/$"&&t++}e=e.previousSibling}return null}var Bn=Math.random().toString(36).slice(2),lt="__reactFiber$"+Bn,Mr="__reactProps$"+Bn,yt="__reactContainer$"+Bn,Hl="__reactEvents$"+Bn,Pm="__reactListeners$"+Bn,Tm="__reactHandles$"+Bn;function Gt(e){var t=e[lt];if(t)return t;for(var n=e.parentNode;n;){if(t=n[yt]||n[lt]){if(n=t.alternate,t.child!==null||n!==null&&n.child!==null)for(e=Pu(e);e!==null;){if(n=e[lt])return n;e=Pu(e)}return t}e=n,n=e.parentNode}return null}function Vr(e){return e=e[lt]||e[yt],!e||e.tag!==5&&e.tag!==6&&e.tag!==13&&e.tag!==3?null:e}function _n(e){if(e.tag===5||e.tag===6)return e.stateNode;throw Error(E(33))}function uo(e){return e[Mr]||null}var $l=[],En=-1;function $t(e){return{current:e}}function G(e){0>En||(e.current=$l[En],$l[En]=null,En--)}function Q(e,t){En++,$l[En]=e.current,e.current=t}var Vt={},_e=$t(Vt),Le=$t(!1),tn=Vt;function jn(e,t){var n=e.type.contextTypes;if(!n)return Vt;var r=e.stateNode;if(r&&r.__reactInternalMemoizedUnmaskedChildContext===t)return r.__reactInternalMemoizedMaskedChildContext;var i={},o;for(o in n)i[o]=t[o];return r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=t,e.__reactInternalMemoizedMaskedChildContext=i),i}function Re(e){return e=e.childContextTypes,e!=null}function Bi(){G(Le),G(_e)}function Tu(e,t,n){if(_e.current!==Vt)throw Error(E(168));Q(_e,t),Q(Le,n)}function Xc(e,t,n){var r=e.stateNode;if(t=t.childContextTypes,typeof r.getChildContext!="function")return n;r=r.getChildContext();for(var i in r)if(!(i in t))throw Error(E(108,mf(e)||"Unknown",i));return ee({},n,r)}function Wi(e){return e=(e=e.stateNode)&&e.__reactInternalMemoizedMergedChildContext||Vt,tn=_e.current,Q(_e,e),Q(Le,Le.current),!0}function Nu(e,t,n){var r=e.stateNode;if(!r)throw Error(E(169));n?(e=Xc(e,t,tn),r.__reactInternalMemoizedMergedChildContext=e,G(Le),G(_e),Q(_e,e)):G(Le),Q(Le,n)}var pt=null,co=!1,sl=!1;function Zc(e){pt===null?pt=[e]:pt.push(e)}function Nm(e){co=!0,Zc(e)}function Bt(){if(!sl&&pt!==null){sl=!0;var e=0,t=$;try{var n=pt;for($=1;e<n.length;e++){var r=n[e];do r=r(!0);while(r!==null)}pt=null,co=!1}catch(i){throw pt!==null&&(pt=pt.slice(e+1)),_c(ha,Bt),i}finally{$=t,sl=!1}}return null}var zn=[],Cn=0,Qi=null,qi=0,He=[],$e=0,nn=null,ft=1,mt="";function Yt(e,t){zn[Cn++]=qi,zn[Cn++]=Qi,Qi=e,qi=t}function Jc(e,t,n){He[$e++]=ft,He[$e++]=mt,He[$e++]=nn,nn=e;var r=ft;e=mt;var i=32-et(r)-1;r&=~(1<<i),n+=1;var o=32-et(t)+i;if(30<o){var l=i-i%5;o=(r&(1<<l)-1).toString(32),r>>=l,i-=l,ft=1<<32-et(t)+i|n<<i|r,mt=o+e}else ft=1<<o|n<<i|r,mt=e}function za(e){e.return!==null&&(Yt(e,1),Jc(e,1,0))}function Ca(e){for(;e===Qi;)Qi=zn[--Cn],zn[Cn]=null,qi=zn[--Cn],zn[Cn]=null;for(;e===nn;)nn=He[--$e],He[$e]=null,mt=He[--$e],He[$e]=null,ft=He[--$e],He[$e]=null}var Fe=null,Ie=null,X=!1,Je=null;function ed(e,t){var n=Be(5,null,null,0);n.elementType="DELETED",n.stateNode=t,n.return=e,t=e.deletions,t===null?(e.deletions=[n],e.flags|=16):t.push(n)}function Lu(e,t){switch(e.tag){case 5:var n=e.type;return t=t.nodeType!==1||n.toLowerCase()!==t.nodeName.toLowerCase()?null:t,t!==null?(e.stateNode=t,Fe=e,Ie=Ft(t.firstChild),!0):!1;case 6:return t=e.pendingProps===""||t.nodeType!==3?null:t,t!==null?(e.stateNode=t,Fe=e,Ie=null,!0):!1;case 13:return t=t.nodeType!==8?null:t,t!==null?(n=nn!==null?{id:ft,overflow:mt}:null,e.memoizedState={dehydrated:t,treeContext:n,retryLane:1073741824},n=Be(18,null,null,0),n.stateNode=t,n.return=e,e.child=n,Fe=e,Ie=null,!0):!1;default:return!1}}function Bl(e){return(e.mode&1)!==0&&(e.flags&128)===0}function Wl(e){if(X){var t=Ie;if(t){var n=t;if(!Lu(e,t)){if(Bl(e))throw Error(E(418));t=Ft(n.nextSibling);var r=Fe;t&&Lu(e,t)?ed(r,n):(e.flags=e.flags&-4097|2,X=!1,Fe=e)}}else{if(Bl(e))throw Error(E(418));e.flags=e.flags&-4097|2,X=!1,Fe=e}}}function Ru(e){for(e=e.return;e!==null&&e.tag!==5&&e.tag!==3&&e.tag!==13;)e=e.return;Fe=e}function wi(e){if(e!==Fe)return!1;if(!X)return Ru(e),X=!0,!1;var t;if((t=e.tag!==3)&&!(t=e.tag!==5)&&(t=e.type,t=t!=="head"&&t!=="body"&&!bl(e.type,e.memoizedProps)),t&&(t=Ie)){if(Bl(e))throw td(),Error(E(418));for(;t;)ed(e,t),t=Ft(t.nextSibling)}if(Ru(e),e.tag===13){if(e=e.memoizedState,e=e!==null?e.dehydrated:null,!e)throw Error(E(317));e:{for(e=e.nextSibling,t=0;e;){if(e.nodeType===8){var n=e.data;if(n==="/$"){if(t===0){Ie=Ft(e.nextSibling);break e}t--}else n!=="$"&&n!=="$!"&&n!=="$?"||t++}e=e.nextSibling}Ie=null}}else Ie=Fe?Ft(e.stateNode.nextSibling):null;return!0}function td(){for(var e=Ie;e;)e=Ft(e.nextSibling)}function Dn(){Ie=Fe=null,X=!1}function Pa(e){Je===null?Je=[e]:Je.push(e)}var Lm=wt.ReactCurrentBatchConfig;function or(e,t,n){if(e=n.ref,e!==null&&typeof e!="function"&&typeof e!="object"){if(n._owner){if(n=n._owner,n){if(n.tag!==1)throw Error(E(309));var r=n.stateNode}if(!r)throw Error(E(147,e));var i=r,o=""+e;return t!==null&&t.ref!==null&&typeof t.ref=="function"&&t.ref._stringRef===o?t.ref:(t=function(l){var a=i.refs;l===null?delete a[o]:a[o]=l},t._stringRef=o,t)}if(typeof e!="string")throw Error(E(284));if(!n._owner)throw Error(E(290,e))}return e}function ki(e,t){throw e=Object.prototype.toString.call(t),Error(E(31,e==="[object Object]"?"object with keys {"+Object.keys(t).join(", ")+"}":e))}function Mu(e){var t=e._init;return t(e._payload)}function nd(e){function t(c,u){if(e){var f=c.deletions;f===null?(c.deletions=[u],c.flags|=16):f.push(u)}}function n(c,u){if(!e)return null;for(;u!==null;)t(c,u),u=u.sibling;return null}function r(c,u){for(c=new Map;u!==null;)u.key!==null?c.set(u.key,u):c.set(u.index,u),u=u.sibling;return c}function i(c,u){return c=Ut(c,u),c.index=0,c.sibling=null,c}function o(c,u,f){return c.index=f,e?(f=c.alternate,f!==null?(f=f.index,f<u?(c.flags|=2,u):f):(c.flags|=2,u)):(c.flags|=1048576,u)}function l(c){return e&&c.alternate===null&&(c.flags|=2),c}function a(c,u,f,y){return u===null||u.tag!==6?(u=gl(f,c.mode,y),u.return=c,u):(u=i(u,f),u.return=c,u)}function s(c,u,f,y){var S=f.type;return S===xn?x(c,u,f.props.children,y,f.key):u!==null&&(u.elementType===S||typeof S=="object"&&S!==null&&S.$$typeof===Ct&&Mu(S)===u.type)?(y=i(u,f.props),y.ref=or(c,u,f),y.return=c,y):(y=Ii(f.type,f.key,f.props,null,c.mode,y),y.ref=or(c,u,f),y.return=c,y)}function p(c,u,f,y){return u===null||u.tag!==4||u.stateNode.containerInfo!==f.containerInfo||u.stateNode.implementation!==f.implementation?(u=hl(f,c.mode,y),u.return=c,u):(u=i(u,f.children||[]),u.return=c,u)}function x(c,u,f,y,S){return u===null||u.tag!==7?(u=en(f,c.mode,y,S),u.return=c,u):(u=i(u,f),u.return=c,u)}function h(c,u,f){if(typeof u=="string"&&u!==""||typeof u=="number")return u=gl(""+u,c.mode,f),u.return=c,u;if(typeof u=="object"&&u!==null){switch(u.$$typeof){case li:return f=Ii(u.type,u.key,u.props,null,c.mode,f),f.ref=or(c,null,u),f.return=c,f;case vn:return u=hl(u,c.mode,f),u.return=c,u;case Ct:var y=u._init;return h(c,y(u._payload),f)}if(cr(u)||tr(u))return u=en(u,c.mode,f,null),u.return=c,u;ki(c,u)}return null}function m(c,u,f,y){var S=u!==null?u.key:null;if(typeof f=="string"&&f!==""||typeof f=="number")return S!==null?null:a(c,u,""+f,y);if(typeof f=="object"&&f!==null){switch(f.$$typeof){case li:return f.key===S?s(c,u,f,y):null;case vn:return f.key===S?p(c,u,f,y):null;case Ct:return S=f._init,m(c,u,S(f._payload),y)}if(cr(f)||tr(f))return S!==null?null:x(c,u,f,y,null);ki(c,f)}return null}function k(c,u,f,y,S){if(typeof y=="string"&&y!==""||typeof y=="number")return c=c.get(f)||null,a(u,c,""+y,S);if(typeof y=="object"&&y!==null){switch(y.$$typeof){case li:return c=c.get(y.key===null?f:y.key)||null,s(u,c,y,S);case vn:return c=c.get(y.key===null?f:y.key)||null,p(u,c,y,S);case Ct:var N=y._init;return k(c,u,f,N(y._payload),S)}if(cr(y)||tr(y))return c=c.get(f)||null,x(u,c,y,S,null);ki(u,y)}return null}function _(c,u,f,y){for(var S=null,N=null,R=u,P=u=0,A=null;R!==null&&P<f.length;P++){R.index>P?(A=R,R=null):A=R.sibling;var O=m(c,R,f[P],y);if(O===null){R===null&&(R=A);break}e&&R&&O.alternate===null&&t(c,R),u=o(O,u,P),N===null?S=O:N.sibling=O,N=O,R=A}if(P===f.length)return n(c,R),X&&Yt(c,P),S;if(R===null){for(;P<f.length;P++)R=h(c,f[P],y),R!==null&&(u=o(R,u,P),N===null?S=R:N.sibling=R,N=R);return X&&Yt(c,P),S}for(R=r(c,R);P<f.length;P++)A=k(R,c,P,f[P],y),A!==null&&(e&&A.alternate!==null&&R.delete(A.key===null?P:A.key),u=o(A,u,P),N===null?S=A:N.sibling=A,N=A);return e&&R.forEach(function(le){return t(c,le)}),X&&Yt(c,P),S}function w(c,u,f,y){var S=tr(f);if(typeof S!="function")throw Error(E(150));if(f=S.call(f),f==null)throw Error(E(151));for(var N=S=null,R=u,P=u=0,A=null,O=f.next();R!==null&&!O.done;P++,O=f.next()){R.index>P?(A=R,R=null):A=R.sibling;var le=m(c,R,O.value,y);if(le===null){R===null&&(R=A);break}e&&R&&le.alternate===null&&t(c,R),u=o(le,u,P),N===null?S=le:N.sibling=le,N=le,R=A}if(O.done)return n(c,R),X&&Yt(c,P),S;if(R===null){for(;!O.done;P++,O=f.next())O=h(c,O.value,y),O!==null&&(u=o(O,u,P),N===null?S=O:N.sibling=O,N=O);return X&&Yt(c,P),S}for(R=r(c,R);!O.done;P++,O=f.next())O=k(R,c,P,O.value,y),O!==null&&(e&&O.alternate!==null&&R.delete(O.key===null?P:O.key),u=o(O,u,P),N===null?S=O:N.sibling=O,N=O);return e&&R.forEach(function(he){return t(c,he)}),X&&Yt(c,P),S}function T(c,u,f,y){if(typeof f=="object"&&f!==null&&f.type===xn&&f.key===null&&(f=f.props.children),typeof f=="object"&&f!==null){switch(f.$$typeof){case li:e:{for(var S=f.key,N=u;N!==null;){if(N.key===S){if(S=f.type,S===xn){if(N.tag===7){n(c,N.sibling),u=i(N,f.props.children),u.return=c,c=u;break e}}else if(N.elementType===S||typeof S=="object"&&S!==null&&S.$$typeof===Ct&&Mu(S)===N.type){n(c,N.sibling),u=i(N,f.props),u.ref=or(c,N,f),u.return=c,c=u;break e}n(c,N);break}else t(c,N);N=N.sibling}f.type===xn?(u=en(f.props.children,c.mode,y,f.key),u.return=c,c=u):(y=Ii(f.type,f.key,f.props,null,c.mode,y),y.ref=or(c,u,f),y.return=c,c=y)}return l(c);case vn:e:{for(N=f.key;u!==null;){if(u.key===N)if(u.tag===4&&u.stateNode.containerInfo===f.containerInfo&&u.stateNode.implementation===f.implementation){n(c,u.sibling),u=i(u,f.children||[]),u.return=c,c=u;break e}else{n(c,u);break}else t(c,u);u=u.sibling}u=hl(f,c.mode,y),u.return=c,c=u}return l(c);case Ct:return N=f._init,T(c,u,N(f._payload),y)}if(cr(f))return _(c,u,f,y);if(tr(f))return w(c,u,f,y);ki(c,f)}return typeof f=="string"&&f!==""||typeof f=="number"?(f=""+f,u!==null&&u.tag===6?(n(c,u.sibling),u=i(u,f),u.return=c,c=u):(n(c,u),u=gl(f,c.mode,y),u.return=c,c=u),l(c)):n(c,u)}return T}var Un=nd(!0),rd=nd(!1),Yi=$t(null),Ki=null,Pn=null,Ta=null;function Na(){Ta=Pn=Ki=null}function La(e){var t=Yi.current;G(Yi),e._currentValue=t}function Ql(e,t,n){for(;e!==null;){var r=e.alternate;if((e.childLanes&t)!==t?(e.childLanes|=t,r!==null&&(r.childLanes|=t)):r!==null&&(r.childLanes&t)!==t&&(r.childLanes|=t),e===n)break;e=e.return}}function In(e,t){Ki=e,Ta=Pn=null,e=e.dependencies,e!==null&&e.firstContext!==null&&(e.lanes&t&&(Ne=!0),e.firstContext=null)}function Qe(e){var t=e._currentValue;if(Ta!==e)if(e={context:e,memoizedValue:t,next:null},Pn===null){if(Ki===null)throw Error(E(308));Pn=e,Ki.dependencies={lanes:0,firstContext:e}}else Pn=Pn.next=e;return t}var Xt=null;function Ra(e){Xt===null?Xt=[e]:Xt.push(e)}function id(e,t,n,r){var i=t.interleaved;return i===null?(n.next=n,Ra(t)):(n.next=i.next,i.next=n),t.interleaved=n,vt(e,r)}function vt(e,t){e.lanes|=t;var n=e.alternate;for(n!==null&&(n.lanes|=t),n=e,e=e.return;e!==null;)e.childLanes|=t,n=e.alternate,n!==null&&(n.childLanes|=t),n=e,e=e.return;return n.tag===3?n.stateNode:null}var Pt=!1;function Ma(e){e.updateQueue={baseState:e.memoizedState,firstBaseUpdate:null,lastBaseUpdate:null,shared:{pending:null,interleaved:null,lanes:0},effects:null}}function od(e,t){e=e.updateQueue,t.updateQueue===e&&(t.updateQueue={baseState:e.baseState,firstBaseUpdate:e.firstBaseUpdate,lastBaseUpdate:e.lastBaseUpdate,shared:e.shared,effects:e.effects})}function gt(e,t){return{eventTime:e,lane:t,tag:0,payload:null,callback:null,next:null}}function At(e,t,n){var r=e.updateQueue;if(r===null)return null;if(r=r.shared,V&2){var i=r.pending;return i===null?t.next=t:(t.next=i.next,i.next=t),r.pending=t,vt(e,n)}return i=r.interleaved,i===null?(t.next=t,Ra(r)):(t.next=i.next,i.next=t),r.interleaved=t,vt(e,n)}function Ti(e,t,n){if(t=t.updateQueue,t!==null&&(t=t.shared,(n&4194240)!==0)){var r=t.lanes;r&=e.pendingLanes,n|=r,t.lanes=n,ya(e,n)}}function Ou(e,t){var n=e.updateQueue,r=e.alternate;if(r!==null&&(r=r.updateQueue,n===r)){var i=null,o=null;if(n=n.firstBaseUpdate,n!==null){do{var l={eventTime:n.eventTime,lane:n.lane,tag:n.tag,payload:n.payload,callback:n.callback,next:null};o===null?i=o=l:o=o.next=l,n=n.next}while(n!==null);o===null?i=o=t:o=o.next=t}else i=o=t;n={baseState:r.baseState,firstBaseUpdate:i,lastBaseUpdate:o,shared:r.shared,effects:r.effects},e.updateQueue=n;return}e=n.lastBaseUpdate,e===null?n.firstBaseUpdate=t:e.next=t,n.lastBaseUpdate=t}function Gi(e,t,n,r){var i=e.updateQueue;Pt=!1;var o=i.firstBaseUpdate,l=i.lastBaseUpdate,a=i.shared.pending;if(a!==null){i.shared.pending=null;var s=a,p=s.next;s.next=null,l===null?o=p:l.next=p,l=s;var x=e.alternate;x!==null&&(x=x.updateQueue,a=x.lastBaseUpdate,a!==l&&(a===null?x.firstBaseUpdate=p:a.next=p,x.lastBaseUpdate=s))}if(o!==null){var h=i.baseState;l=0,x=p=s=null,a=o;do{var m=a.lane,k=a.eventTime;if((r&m)===m){x!==null&&(x=x.next={eventTime:k,lane:0,tag:a.tag,payload:a.payload,callback:a.callback,next:null});e:{var _=e,w=a;switch(m=t,k=n,w.tag){case 1:if(_=w.payload,typeof _=="function"){h=_.call(k,h,m);break e}h=_;break e;case 3:_.flags=_.flags&-65537|128;case 0:if(_=w.payload,m=typeof _=="function"?_.call(k,h,m):_,m==null)break e;h=ee({},h,m);break e;case 2:Pt=!0}}a.callback!==null&&a.lane!==0&&(e.flags|=64,m=i.effects,m===null?i.effects=[a]:m.push(a))}else k={eventTime:k,lane:m,tag:a.tag,payload:a.payload,callback:a.callback,next:null},x===null?(p=x=k,s=h):x=x.next=k,l|=m;if(a=a.next,a===null){if(a=i.shared.pending,a===null)break;m=a,a=m.next,m.next=null,i.lastBaseUpdate=m,i.shared.pending=null}}while(!0);if(x===null&&(s=h),i.baseState=s,i.firstBaseUpdate=p,i.lastBaseUpdate=x,t=i.shared.interleaved,t!==null){i=t;do l|=i.lane,i=i.next;while(i!==t)}else o===null&&(i.shared.lanes=0);on|=l,e.lanes=l,e.memoizedState=h}}function Iu(e,t,n){if(e=t.effects,t.effects=null,e!==null)for(t=0;t<e.length;t++){var r=e[t],i=r.callback;if(i!==null){if(r.callback=null,r=n,typeof i!="function")throw Error(E(191,i));i.call(r)}}}var Hr={},st=$t(Hr),Or=$t(Hr),Ir=$t(Hr);function Zt(e){if(e===Hr)throw Error(E(174));return e}function Oa(e,t){switch(Q(Ir,t),Q(Or,e),Q(st,Hr),e=t.nodeType,e){case 9:case 11:t=(t=t.documentElement)?t.namespaceURI:Cl(null,"");break;default:e=e===8?t.parentNode:t,t=e.namespaceURI||null,e=e.tagName,t=Cl(t,e)}G(st),Q(st,t)}function bn(){G(st),G(Or),G(Ir)}function ld(e){Zt(Ir.current);var t=Zt(st.current),n=Cl(t,e.type);t!==n&&(Q(Or,e),Q(st,n))}function Ia(e){Or.current===e&&(G(st),G(Or))}var Z=$t(0);function Xi(e){for(var t=e;t!==null;){if(t.tag===13){var n=t.memoizedState;if(n!==null&&(n=n.dehydrated,n===null||n.data==="$?"||n.data==="$!"))return t}else if(t.tag===19&&t.memoizedProps.revealOrder!==void 0){if(t.flags&128)return t}else if(t.child!==null){t.child.return=t,t=t.child;continue}if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return null;t=t.return}t.sibling.return=t.return,t=t.sibling}return null}var ul=[];function Fa(){for(var e=0;e<ul.length;e++)ul[e]._workInProgressVersionPrimary=null;ul.length=0}var Ni=wt.ReactCurrentDispatcher,cl=wt.ReactCurrentBatchConfig,rn=0,J=null,ae=null,ue=null,Zi=!1,vr=!1,Fr=0,Rm=0;function we(){throw Error(E(321))}function Aa(e,t){if(t===null)return!1;for(var n=0;n<t.length&&n<e.length;n++)if(!nt(e[n],t[n]))return!1;return!0}function ja(e,t,n,r,i,o){if(rn=o,J=t,t.memoizedState=null,t.updateQueue=null,t.lanes=0,Ni.current=e===null||e.memoizedState===null?Fm:Am,e=n(r,i),vr){o=0;do{if(vr=!1,Fr=0,25<=o)throw Error(E(301));o+=1,ue=ae=null,t.updateQueue=null,Ni.current=jm,e=n(r,i)}while(vr)}if(Ni.current=Ji,t=ae!==null&&ae.next!==null,rn=0,ue=ae=J=null,Zi=!1,t)throw Error(E(300));return e}function Da(){var e=Fr!==0;return Fr=0,e}function ot(){var e={memoizedState:null,baseState:null,baseQueue:null,queue:null,next:null};return ue===null?J.memoizedState=ue=e:ue=ue.next=e,ue}function qe(){if(ae===null){var e=J.alternate;e=e!==null?e.memoizedState:null}else e=ae.next;var t=ue===null?J.memoizedState:ue.next;if(t!==null)ue=t,ae=e;else{if(e===null)throw Error(E(310));ae=e,e={memoizedState:ae.memoizedState,baseState:ae.baseState,baseQueue:ae.baseQueue,queue:ae.queue,next:null},ue===null?J.memoizedState=ue=e:ue=ue.next=e}return ue}function Ar(e,t){return typeof t=="function"?t(e):t}function dl(e){var t=qe(),n=t.queue;if(n===null)throw Error(E(311));n.lastRenderedReducer=e;var r=ae,i=r.baseQueue,o=n.pending;if(o!==null){if(i!==null){var l=i.next;i.next=o.next,o.next=l}r.baseQueue=i=o,n.pending=null}if(i!==null){o=i.next,r=r.baseState;var a=l=null,s=null,p=o;do{var x=p.lane;if((rn&x)===x)s!==null&&(s=s.next={lane:0,action:p.action,hasEagerState:p.hasEagerState,eagerState:p.eagerState,next:null}),r=p.hasEagerState?p.eagerState:e(r,p.action);else{var h={lane:x,action:p.action,hasEagerState:p.hasEagerState,eagerState:p.eagerState,next:null};s===null?(a=s=h,l=r):s=s.next=h,J.lanes|=x,on|=x}p=p.next}while(p!==null&&p!==o);s===null?l=r:s.next=a,nt(r,t.memoizedState)||(Ne=!0),t.memoizedState=r,t.baseState=l,t.baseQueue=s,n.lastRenderedState=r}if(e=n.interleaved,e!==null){i=e;do o=i.lane,J.lanes|=o,on|=o,i=i.next;while(i!==e)}else i===null&&(n.lanes=0);return[t.memoizedState,n.dispatch]}function pl(e){var t=qe(),n=t.queue;if(n===null)throw Error(E(311));n.lastRenderedReducer=e;var r=n.dispatch,i=n.pending,o=t.memoizedState;if(i!==null){n.pending=null;var l=i=i.next;do o=e(o,l.action),l=l.next;while(l!==i);nt(o,t.memoizedState)||(Ne=!0),t.memoizedState=o,t.baseQueue===null&&(t.baseState=o),n.lastRenderedState=o}return[o,r]}function ad(){}function sd(e,t){var n=J,r=qe(),i=t(),o=!nt(r.memoizedState,i);if(o&&(r.memoizedState=i,Ne=!0),r=r.queue,Ua(dd.bind(null,n,r,e),[e]),r.getSnapshot!==t||o||ue!==null&&ue.memoizedState.tag&1){if(n.flags|=2048,jr(9,cd.bind(null,n,r,i,t),void 0,null),ce===null)throw Error(E(349));rn&30||ud(n,t,i)}return i}function ud(e,t,n){e.flags|=16384,e={getSnapshot:t,value:n},t=J.updateQueue,t===null?(t={lastEffect:null,stores:null},J.updateQueue=t,t.stores=[e]):(n=t.stores,n===null?t.stores=[e]:n.push(e))}function cd(e,t,n,r){t.value=n,t.getSnapshot=r,pd(t)&&fd(e)}function dd(e,t,n){return n(function(){pd(t)&&fd(e)})}function pd(e){var t=e.getSnapshot;e=e.value;try{var n=t();return!nt(e,n)}catch{return!0}}function fd(e){var t=vt(e,1);t!==null&&tt(t,e,1,-1)}function Fu(e){var t=ot();return typeof e=="function"&&(e=e()),t.memoizedState=t.baseState=e,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:Ar,lastRenderedState:e},t.queue=e,e=e.dispatch=Im.bind(null,J,e),[t.memoizedState,e]}function jr(e,t,n,r){return e={tag:e,create:t,destroy:n,deps:r,next:null},t=J.updateQueue,t===null?(t={lastEffect:null,stores:null},J.updateQueue=t,t.lastEffect=e.next=e):(n=t.lastEffect,n===null?t.lastEffect=e.next=e:(r=n.next,n.next=e,e.next=r,t.lastEffect=e)),e}function md(){return qe().memoizedState}function Li(e,t,n,r){var i=ot();J.flags|=e,i.memoizedState=jr(1|t,n,void 0,r===void 0?null:r)}function po(e,t,n,r){var i=qe();r=r===void 0?null:r;var o=void 0;if(ae!==null){var l=ae.memoizedState;if(o=l.destroy,r!==null&&Aa(r,l.deps)){i.memoizedState=jr(t,n,o,r);return}}J.flags|=e,i.memoizedState=jr(1|t,n,o,r)}function Au(e,t){return Li(8390656,8,e,t)}function Ua(e,t){return po(2048,8,e,t)}function gd(e,t){return po(4,2,e,t)}function hd(e,t){return po(4,4,e,t)}function yd(e,t){if(typeof t=="function")return e=e(),t(e),function(){t(null)};if(t!=null)return e=e(),t.current=e,function(){t.current=null}}function vd(e,t,n){return n=n!=null?n.concat([e]):null,po(4,4,yd.bind(null,t,e),n)}function ba(){}function xd(e,t){var n=qe();t=t===void 0?null:t;var r=n.memoizedState;return r!==null&&t!==null&&Aa(t,r[1])?r[0]:(n.memoizedState=[e,t],e)}function wd(e,t){var n=qe();t=t===void 0?null:t;var r=n.memoizedState;return r!==null&&t!==null&&Aa(t,r[1])?r[0]:(e=e(),n.memoizedState=[e,t],e)}function kd(e,t,n){return rn&21?(nt(n,t)||(n=Cc(),J.lanes|=n,on|=n,e.baseState=!0),t):(e.baseState&&(e.baseState=!1,Ne=!0),e.memoizedState=n)}function Mm(e,t){var n=$;$=n!==0&&4>n?n:4,e(!0);var r=cl.transition;cl.transition={};try{e(!1),t()}finally{$=n,cl.transition=r}}function Sd(){return qe().memoizedState}function Om(e,t,n){var r=Dt(e);if(n={lane:r,action:n,hasEagerState:!1,eagerState:null,next:null},_d(e))Ed(t,n);else if(n=id(e,t,n,r),n!==null){var i=Ce();tt(n,e,r,i),zd(n,t,r)}}function Im(e,t,n){var r=Dt(e),i={lane:r,action:n,hasEagerState:!1,eagerState:null,next:null};if(_d(e))Ed(t,i);else{var o=e.alternate;if(e.lanes===0&&(o===null||o.lanes===0)&&(o=t.lastRenderedReducer,o!==null))try{var l=t.lastRenderedState,a=o(l,n);if(i.hasEagerState=!0,i.eagerState=a,nt(a,l)){var s=t.interleaved;s===null?(i.next=i,Ra(t)):(i.next=s.next,s.next=i),t.interleaved=i;return}}catch{}finally{}n=id(e,t,i,r),n!==null&&(i=Ce(),tt(n,e,r,i),zd(n,t,r))}}function _d(e){var t=e.alternate;return e===J||t!==null&&t===J}function Ed(e,t){vr=Zi=!0;var n=e.pending;n===null?t.next=t:(t.next=n.next,n.next=t),e.pending=t}function zd(e,t,n){if(n&4194240){var r=t.lanes;r&=e.pendingLanes,n|=r,t.lanes=n,ya(e,n)}}var Ji={readContext:Qe,useCallback:we,useContext:we,useEffect:we,useImperativeHandle:we,useInsertionEffect:we,useLayoutEffect:we,useMemo:we,useReducer:we,useRef:we,useState:we,useDebugValue:we,useDeferredValue:we,useTransition:we,useMutableSource:we,useSyncExternalStore:we,useId:we,unstable_isNewReconciler:!1},Fm={readContext:Qe,useCallback:function(e,t){return ot().memoizedState=[e,t===void 0?null:t],e},useContext:Qe,useEffect:Au,useImperativeHandle:function(e,t,n){return n=n!=null?n.concat([e]):null,Li(4194308,4,yd.bind(null,t,e),n)},useLayoutEffect:function(e,t){return Li(4194308,4,e,t)},useInsertionEffect:function(e,t){return Li(4,2,e,t)},useMemo:function(e,t){var n=ot();return t=t===void 0?null:t,e=e(),n.memoizedState=[e,t],e},useReducer:function(e,t,n){var r=ot();return t=n!==void 0?n(t):t,r.memoizedState=r.baseState=t,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:e,lastRenderedState:t},r.queue=e,e=e.dispatch=Om.bind(null,J,e),[r.memoizedState,e]},useRef:function(e){var t=ot();return e={current:e},t.memoizedState=e},useState:Fu,useDebugValue:ba,useDeferredValue:function(e){return ot().memoizedState=e},useTransition:function(){var e=Fu(!1),t=e[0];return e=Mm.bind(null,e[1]),ot().memoizedState=e,[t,e]},useMutableSource:function(){},useSyncExternalStore:function(e,t,n){var r=J,i=ot();if(X){if(n===void 0)throw Error(E(407));n=n()}else{if(n=t(),ce===null)throw Error(E(349));rn&30||ud(r,t,n)}i.memoizedState=n;var o={value:n,getSnapshot:t};return i.queue=o,Au(dd.bind(null,r,o,e),[e]),r.flags|=2048,jr(9,cd.bind(null,r,o,n,t),void 0,null),n},useId:function(){var e=ot(),t=ce.identifierPrefix;if(X){var n=mt,r=ft;n=(r&~(1<<32-et(r)-1)).toString(32)+n,t=":"+t+"R"+n,n=Fr++,0<n&&(t+="H"+n.toString(32)),t+=":"}else n=Rm++,t=":"+t+"r"+n.toString(32)+":";return e.memoizedState=t},unstable_isNewReconciler:!1},Am={readContext:Qe,useCallback:xd,useContext:Qe,useEffect:Ua,useImperativeHandle:vd,useInsertionEffect:gd,useLayoutEffect:hd,useMemo:wd,useReducer:dl,useRef:md,useState:function(){return dl(Ar)},useDebugValue:ba,useDeferredValue:function(e){var t=qe();return kd(t,ae.memoizedState,e)},useTransition:function(){var e=dl(Ar)[0],t=qe().memoizedState;return[e,t]},useMutableSource:ad,useSyncExternalStore:sd,useId:Sd,unstable_isNewReconciler:!1},jm={readContext:Qe,useCallback:xd,useContext:Qe,useEffect:Ua,useImperativeHandle:vd,useInsertionEffect:gd,useLayoutEffect:hd,useMemo:wd,useReducer:pl,useRef:md,useState:function(){return pl(Ar)},useDebugValue:ba,useDeferredValue:function(e){var t=qe();return ae===null?t.memoizedState=e:kd(t,ae.memoizedState,e)},useTransition:function(){var e=pl(Ar)[0],t=qe().memoizedState;return[e,t]},useMutableSource:ad,useSyncExternalStore:sd,useId:Sd,unstable_isNewReconciler:!1};function Xe(e,t){if(e&&e.defaultProps){t=ee({},t),e=e.defaultProps;for(var n in e)t[n]===void 0&&(t[n]=e[n]);return t}return t}function ql(e,t,n,r){t=e.memoizedState,n=n(r,t),n=n==null?t:ee({},t,n),e.memoizedState=n,e.lanes===0&&(e.updateQueue.baseState=n)}var fo={isMounted:function(e){return(e=e._reactInternals)?sn(e)===e:!1},enqueueSetState:function(e,t,n){e=e._reactInternals;var r=Ce(),i=Dt(e),o=gt(r,i);o.payload=t,n!=null&&(o.callback=n),t=At(e,o,i),t!==null&&(tt(t,e,i,r),Ti(t,e,i))},enqueueReplaceState:function(e,t,n){e=e._reactInternals;var r=Ce(),i=Dt(e),o=gt(r,i);o.tag=1,o.payload=t,n!=null&&(o.callback=n),t=At(e,o,i),t!==null&&(tt(t,e,i,r),Ti(t,e,i))},enqueueForceUpdate:function(e,t){e=e._reactInternals;var n=Ce(),r=Dt(e),i=gt(n,r);i.tag=2,t!=null&&(i.callback=t),t=At(e,i,r),t!==null&&(tt(t,e,r,n),Ti(t,e,r))}};function ju(e,t,n,r,i,o,l){return e=e.stateNode,typeof e.shouldComponentUpdate=="function"?e.shouldComponentUpdate(r,o,l):t.prototype&&t.prototype.isPureReactComponent?!Nr(n,r)||!Nr(i,o):!0}function Cd(e,t,n){var r=!1,i=Vt,o=t.contextType;return typeof o=="object"&&o!==null?o=Qe(o):(i=Re(t)?tn:_e.current,r=t.contextTypes,o=(r=r!=null)?jn(e,i):Vt),t=new t(n,o),e.memoizedState=t.state!==null&&t.state!==void 0?t.state:null,t.updater=fo,e.stateNode=t,t._reactInternals=e,r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=i,e.__reactInternalMemoizedMaskedChildContext=o),t}function Du(e,t,n,r){e=t.state,typeof t.componentWillReceiveProps=="function"&&t.componentWillReceiveProps(n,r),typeof t.UNSAFE_componentWillReceiveProps=="function"&&t.UNSAFE_componentWillReceiveProps(n,r),t.state!==e&&fo.enqueueReplaceState(t,t.state,null)}function Yl(e,t,n,r){var i=e.stateNode;i.props=n,i.state=e.memoizedState,i.refs={},Ma(e);var o=t.contextType;typeof o=="object"&&o!==null?i.context=Qe(o):(o=Re(t)?tn:_e.current,i.context=jn(e,o)),i.state=e.memoizedState,o=t.getDerivedStateFromProps,typeof o=="function"&&(ql(e,t,o,n),i.state=e.memoizedState),typeof t.getDerivedStateFromProps=="function"||typeof i.getSnapshotBeforeUpdate=="function"||typeof i.UNSAFE_componentWillMount!="function"&&typeof i.componentWillMount!="function"||(t=i.state,typeof i.componentWillMount=="function"&&i.componentWillMount(),typeof i.UNSAFE_componentWillMount=="function"&&i.UNSAFE_componentWillMount(),t!==i.state&&fo.enqueueReplaceState(i,i.state,null),Gi(e,n,i,r),i.state=e.memoizedState),typeof i.componentDidMount=="function"&&(e.flags|=4194308)}function Vn(e,t){try{var n="",r=t;do n+=ff(r),r=r.return;while(r);var i=n}catch(o){i=`
Error generating stack: `+o.message+`
`+o.stack}return{value:e,source:t,stack:i,digest:null}}function fl(e,t,n){return{value:e,source:null,stack:n??null,digest:t??null}}function Kl(e,t){try{console.error(t.value)}catch(n){setTimeout(function(){throw n})}}var Dm=typeof WeakMap=="function"?WeakMap:Map;function Pd(e,t,n){n=gt(-1,n),n.tag=3,n.payload={element:null};var r=t.value;return n.callback=function(){to||(to=!0,oa=r),Kl(e,t)},n}function Td(e,t,n){n=gt(-1,n),n.tag=3;var r=e.type.getDerivedStateFromError;if(typeof r=="function"){var i=t.value;n.payload=function(){return r(i)},n.callback=function(){Kl(e,t)}}var o=e.stateNode;return o!==null&&typeof o.componentDidCatch=="function"&&(n.callback=function(){Kl(e,t),typeof r!="function"&&(jt===null?jt=new Set([this]):jt.add(this));var l=t.stack;this.componentDidCatch(t.value,{componentStack:l!==null?l:""})}),n}function Uu(e,t,n){var r=e.pingCache;if(r===null){r=e.pingCache=new Dm;var i=new Set;r.set(t,i)}else i=r.get(t),i===void 0&&(i=new Set,r.set(t,i));i.has(n)||(i.add(n),e=Zm.bind(null,e,t,n),t.then(e,e))}function bu(e){do{var t;if((t=e.tag===13)&&(t=e.memoizedState,t=t!==null?t.dehydrated!==null:!0),t)return e;e=e.return}while(e!==null);return null}function Vu(e,t,n,r,i){return e.mode&1?(e.flags|=65536,e.lanes=i,e):(e===t?e.flags|=65536:(e.flags|=128,n.flags|=131072,n.flags&=-52805,n.tag===1&&(n.alternate===null?n.tag=17:(t=gt(-1,1),t.tag=2,At(n,t,1))),n.lanes|=1),e)}var Um=wt.ReactCurrentOwner,Ne=!1;function ze(e,t,n,r){t.child=e===null?rd(t,null,n,r):Un(t,e.child,n,r)}function Hu(e,t,n,r,i){n=n.render;var o=t.ref;return In(t,i),r=ja(e,t,n,r,o,i),n=Da(),e!==null&&!Ne?(t.updateQueue=e.updateQueue,t.flags&=-2053,e.lanes&=~i,xt(e,t,i)):(X&&n&&za(t),t.flags|=1,ze(e,t,r,i),t.child)}function $u(e,t,n,r,i){if(e===null){var o=n.type;return typeof o=="function"&&!Ya(o)&&o.defaultProps===void 0&&n.compare===null&&n.defaultProps===void 0?(t.tag=15,t.type=o,Nd(e,t,o,r,i)):(e=Ii(n.type,null,r,t,t.mode,i),e.ref=t.ref,e.return=t,t.child=e)}if(o=e.child,!(e.lanes&i)){var l=o.memoizedProps;if(n=n.compare,n=n!==null?n:Nr,n(l,r)&&e.ref===t.ref)return xt(e,t,i)}return t.flags|=1,e=Ut(o,r),e.ref=t.ref,e.return=t,t.child=e}function Nd(e,t,n,r,i){if(e!==null){var o=e.memoizedProps;if(Nr(o,r)&&e.ref===t.ref)if(Ne=!1,t.pendingProps=r=o,(e.lanes&i)!==0)e.flags&131072&&(Ne=!0);else return t.lanes=e.lanes,xt(e,t,i)}return Gl(e,t,n,r,i)}function Ld(e,t,n){var r=t.pendingProps,i=r.children,o=e!==null?e.memoizedState:null;if(r.mode==="hidden")if(!(t.mode&1))t.memoizedState={baseLanes:0,cachePool:null,transitions:null},Q(Nn,Oe),Oe|=n;else{if(!(n&1073741824))return e=o!==null?o.baseLanes|n:n,t.lanes=t.childLanes=1073741824,t.memoizedState={baseLanes:e,cachePool:null,transitions:null},t.updateQueue=null,Q(Nn,Oe),Oe|=e,null;t.memoizedState={baseLanes:0,cachePool:null,transitions:null},r=o!==null?o.baseLanes:n,Q(Nn,Oe),Oe|=r}else o!==null?(r=o.baseLanes|n,t.memoizedState=null):r=n,Q(Nn,Oe),Oe|=r;return ze(e,t,i,n),t.child}function Rd(e,t){var n=t.ref;(e===null&&n!==null||e!==null&&e.ref!==n)&&(t.flags|=512,t.flags|=2097152)}function Gl(e,t,n,r,i){var o=Re(n)?tn:_e.current;return o=jn(t,o),In(t,i),n=ja(e,t,n,r,o,i),r=Da(),e!==null&&!Ne?(t.updateQueue=e.updateQueue,t.flags&=-2053,e.lanes&=~i,xt(e,t,i)):(X&&r&&za(t),t.flags|=1,ze(e,t,n,i),t.child)}function Bu(e,t,n,r,i){if(Re(n)){var o=!0;Wi(t)}else o=!1;if(In(t,i),t.stateNode===null)Ri(e,t),Cd(t,n,r),Yl(t,n,r,i),r=!0;else if(e===null){var l=t.stateNode,a=t.memoizedProps;l.props=a;var s=l.context,p=n.contextType;typeof p=="object"&&p!==null?p=Qe(p):(p=Re(n)?tn:_e.current,p=jn(t,p));var x=n.getDerivedStateFromProps,h=typeof x=="function"||typeof l.getSnapshotBeforeUpdate=="function";h||typeof l.UNSAFE_componentWillReceiveProps!="function"&&typeof l.componentWillReceiveProps!="function"||(a!==r||s!==p)&&Du(t,l,r,p),Pt=!1;var m=t.memoizedState;l.state=m,Gi(t,r,l,i),s=t.memoizedState,a!==r||m!==s||Le.current||Pt?(typeof x=="function"&&(ql(t,n,x,r),s=t.memoizedState),(a=Pt||ju(t,n,a,r,m,s,p))?(h||typeof l.UNSAFE_componentWillMount!="function"&&typeof l.componentWillMount!="function"||(typeof l.componentWillMount=="function"&&l.componentWillMount(),typeof l.UNSAFE_componentWillMount=="function"&&l.UNSAFE_componentWillMount()),typeof l.componentDidMount=="function"&&(t.flags|=4194308)):(typeof l.componentDidMount=="function"&&(t.flags|=4194308),t.memoizedProps=r,t.memoizedState=s),l.props=r,l.state=s,l.context=p,r=a):(typeof l.componentDidMount=="function"&&(t.flags|=4194308),r=!1)}else{l=t.stateNode,od(e,t),a=t.memoizedProps,p=t.type===t.elementType?a:Xe(t.type,a),l.props=p,h=t.pendingProps,m=l.context,s=n.contextType,typeof s=="object"&&s!==null?s=Qe(s):(s=Re(n)?tn:_e.current,s=jn(t,s));var k=n.getDerivedStateFromProps;(x=typeof k=="function"||typeof l.getSnapshotBeforeUpdate=="function")||typeof l.UNSAFE_componentWillReceiveProps!="function"&&typeof l.componentWillReceiveProps!="function"||(a!==h||m!==s)&&Du(t,l,r,s),Pt=!1,m=t.memoizedState,l.state=m,Gi(t,r,l,i);var _=t.memoizedState;a!==h||m!==_||Le.current||Pt?(typeof k=="function"&&(ql(t,n,k,r),_=t.memoizedState),(p=Pt||ju(t,n,p,r,m,_,s)||!1)?(x||typeof l.UNSAFE_componentWillUpdate!="function"&&typeof l.componentWillUpdate!="function"||(typeof l.componentWillUpdate=="function"&&l.componentWillUpdate(r,_,s),typeof l.UNSAFE_componentWillUpdate=="function"&&l.UNSAFE_componentWillUpdate(r,_,s)),typeof l.componentDidUpdate=="function"&&(t.flags|=4),typeof l.getSnapshotBeforeUpdate=="function"&&(t.flags|=1024)):(typeof l.componentDidUpdate!="function"||a===e.memoizedProps&&m===e.memoizedState||(t.flags|=4),typeof l.getSnapshotBeforeUpdate!="function"||a===e.memoizedProps&&m===e.memoizedState||(t.flags|=1024),t.memoizedProps=r,t.memoizedState=_),l.props=r,l.state=_,l.context=s,r=p):(typeof l.componentDidUpdate!="function"||a===e.memoizedProps&&m===e.memoizedState||(t.flags|=4),typeof l.getSnapshotBeforeUpdate!="function"||a===e.memoizedProps&&m===e.memoizedState||(t.flags|=1024),r=!1)}return Xl(e,t,n,r,o,i)}function Xl(e,t,n,r,i,o){Rd(e,t);var l=(t.flags&128)!==0;if(!r&&!l)return i&&Nu(t,n,!1),xt(e,t,o);r=t.stateNode,Um.current=t;var a=l&&typeof n.getDerivedStateFromError!="function"?null:r.render();return t.flags|=1,e!==null&&l?(t.child=Un(t,e.child,null,o),t.child=Un(t,null,a,o)):ze(e,t,a,o),t.memoizedState=r.state,i&&Nu(t,n,!0),t.child}function Md(e){var t=e.stateNode;t.pendingContext?Tu(e,t.pendingContext,t.pendingContext!==t.context):t.context&&Tu(e,t.context,!1),Oa(e,t.containerInfo)}function Wu(e,t,n,r,i){return Dn(),Pa(i),t.flags|=256,ze(e,t,n,r),t.child}var Zl={dehydrated:null,treeContext:null,retryLane:0};function Jl(e){return{baseLanes:e,cachePool:null,transitions:null}}function Od(e,t,n){var r=t.pendingProps,i=Z.current,o=!1,l=(t.flags&128)!==0,a;if((a=l)||(a=e!==null&&e.memoizedState===null?!1:(i&2)!==0),a?(o=!0,t.flags&=-129):(e===null||e.memoizedState!==null)&&(i|=1),Q(Z,i&1),e===null)return Wl(t),e=t.memoizedState,e!==null&&(e=e.dehydrated,e!==null)?(t.mode&1?e.data==="$!"?t.lanes=8:t.lanes=1073741824:t.lanes=1,null):(l=r.children,e=r.fallback,o?(r=t.mode,o=t.child,l={mode:"hidden",children:l},!(r&1)&&o!==null?(o.childLanes=0,o.pendingProps=l):o=ho(l,r,0,null),e=en(e,r,n,null),o.return=t,e.return=t,o.sibling=e,t.child=o,t.child.memoizedState=Jl(n),t.memoizedState=Zl,e):Va(t,l));if(i=e.memoizedState,i!==null&&(a=i.dehydrated,a!==null))return bm(e,t,l,r,a,i,n);if(o){o=r.fallback,l=t.mode,i=e.child,a=i.sibling;var s={mode:"hidden",children:r.children};return!(l&1)&&t.child!==i?(r=t.child,r.childLanes=0,r.pendingProps=s,t.deletions=null):(r=Ut(i,s),r.subtreeFlags=i.subtreeFlags&14680064),a!==null?o=Ut(a,o):(o=en(o,l,n,null),o.flags|=2),o.return=t,r.return=t,r.sibling=o,t.child=r,r=o,o=t.child,l=e.child.memoizedState,l=l===null?Jl(n):{baseLanes:l.baseLanes|n,cachePool:null,transitions:l.transitions},o.memoizedState=l,o.childLanes=e.childLanes&~n,t.memoizedState=Zl,r}return o=e.child,e=o.sibling,r=Ut(o,{mode:"visible",children:r.children}),!(t.mode&1)&&(r.lanes=n),r.return=t,r.sibling=null,e!==null&&(n=t.deletions,n===null?(t.deletions=[e],t.flags|=16):n.push(e)),t.child=r,t.memoizedState=null,r}function Va(e,t){return t=ho({mode:"visible",children:t},e.mode,0,null),t.return=e,e.child=t}function Si(e,t,n,r){return r!==null&&Pa(r),Un(t,e.child,null,n),e=Va(t,t.pendingProps.children),e.flags|=2,t.memoizedState=null,e}function bm(e,t,n,r,i,o,l){if(n)return t.flags&256?(t.flags&=-257,r=fl(Error(E(422))),Si(e,t,l,r)):t.memoizedState!==null?(t.child=e.child,t.flags|=128,null):(o=r.fallback,i=t.mode,r=ho({mode:"visible",children:r.children},i,0,null),o=en(o,i,l,null),o.flags|=2,r.return=t,o.return=t,r.sibling=o,t.child=r,t.mode&1&&Un(t,e.child,null,l),t.child.memoizedState=Jl(l),t.memoizedState=Zl,o);if(!(t.mode&1))return Si(e,t,l,null);if(i.data==="$!"){if(r=i.nextSibling&&i.nextSibling.dataset,r)var a=r.dgst;return r=a,o=Error(E(419)),r=fl(o,r,void 0),Si(e,t,l,r)}if(a=(l&e.childLanes)!==0,Ne||a){if(r=ce,r!==null){switch(l&-l){case 4:i=2;break;case 16:i=8;break;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:i=32;break;case 536870912:i=268435456;break;default:i=0}i=i&(r.suspendedLanes|l)?0:i,i!==0&&i!==o.retryLane&&(o.retryLane=i,vt(e,i),tt(r,e,i,-1))}return qa(),r=fl(Error(E(421))),Si(e,t,l,r)}return i.data==="$?"?(t.flags|=128,t.child=e.child,t=Jm.bind(null,e),i._reactRetry=t,null):(e=o.treeContext,Ie=Ft(i.nextSibling),Fe=t,X=!0,Je=null,e!==null&&(He[$e++]=ft,He[$e++]=mt,He[$e++]=nn,ft=e.id,mt=e.overflow,nn=t),t=Va(t,r.children),t.flags|=4096,t)}function Qu(e,t,n){e.lanes|=t;var r=e.alternate;r!==null&&(r.lanes|=t),Ql(e.return,t,n)}function ml(e,t,n,r,i){var o=e.memoizedState;o===null?e.memoizedState={isBackwards:t,rendering:null,renderingStartTime:0,last:r,tail:n,tailMode:i}:(o.isBackwards=t,o.rendering=null,o.renderingStartTime=0,o.last=r,o.tail=n,o.tailMode=i)}function Id(e,t,n){var r=t.pendingProps,i=r.revealOrder,o=r.tail;if(ze(e,t,r.children,n),r=Z.current,r&2)r=r&1|2,t.flags|=128;else{if(e!==null&&e.flags&128)e:for(e=t.child;e!==null;){if(e.tag===13)e.memoizedState!==null&&Qu(e,n,t);else if(e.tag===19)Qu(e,n,t);else if(e.child!==null){e.child.return=e,e=e.child;continue}if(e===t)break e;for(;e.sibling===null;){if(e.return===null||e.return===t)break e;e=e.return}e.sibling.return=e.return,e=e.sibling}r&=1}if(Q(Z,r),!(t.mode&1))t.memoizedState=null;else switch(i){case"forwards":for(n=t.child,i=null;n!==null;)e=n.alternate,e!==null&&Xi(e)===null&&(i=n),n=n.sibling;n=i,n===null?(i=t.child,t.child=null):(i=n.sibling,n.sibling=null),ml(t,!1,i,n,o);break;case"backwards":for(n=null,i=t.child,t.child=null;i!==null;){if(e=i.alternate,e!==null&&Xi(e)===null){t.child=i;break}e=i.sibling,i.sibling=n,n=i,i=e}ml(t,!0,n,null,o);break;case"together":ml(t,!1,null,null,void 0);break;default:t.memoizedState=null}return t.child}function Ri(e,t){!(t.mode&1)&&e!==null&&(e.alternate=null,t.alternate=null,t.flags|=2)}function xt(e,t,n){if(e!==null&&(t.dependencies=e.dependencies),on|=t.lanes,!(n&t.childLanes))return null;if(e!==null&&t.child!==e.child)throw Error(E(153));if(t.child!==null){for(e=t.child,n=Ut(e,e.pendingProps),t.child=n,n.return=t;e.sibling!==null;)e=e.sibling,n=n.sibling=Ut(e,e.pendingProps),n.return=t;n.sibling=null}return t.child}function Vm(e,t,n){switch(t.tag){case 3:Md(t),Dn();break;case 5:ld(t);break;case 1:Re(t.type)&&Wi(t);break;case 4:Oa(t,t.stateNode.containerInfo);break;case 10:var r=t.type._context,i=t.memoizedProps.value;Q(Yi,r._currentValue),r._currentValue=i;break;case 13:if(r=t.memoizedState,r!==null)return r.dehydrated!==null?(Q(Z,Z.current&1),t.flags|=128,null):n&t.child.childLanes?Od(e,t,n):(Q(Z,Z.current&1),e=xt(e,t,n),e!==null?e.sibling:null);Q(Z,Z.current&1);break;case 19:if(r=(n&t.childLanes)!==0,e.flags&128){if(r)return Id(e,t,n);t.flags|=128}if(i=t.memoizedState,i!==null&&(i.rendering=null,i.tail=null,i.lastEffect=null),Q(Z,Z.current),r)break;return null;case 22:case 23:return t.lanes=0,Ld(e,t,n)}return xt(e,t,n)}var Fd,ea,Ad,jd;Fd=function(e,t){for(var n=t.child;n!==null;){if(n.tag===5||n.tag===6)e.appendChild(n.stateNode);else if(n.tag!==4&&n.child!==null){n.child.return=n,n=n.child;continue}if(n===t)break;for(;n.sibling===null;){if(n.return===null||n.return===t)return;n=n.return}n.sibling.return=n.return,n=n.sibling}};ea=function(){};Ad=function(e,t,n,r){var i=e.memoizedProps;if(i!==r){e=t.stateNode,Zt(st.current);var o=null;switch(n){case"input":i=Sl(e,i),r=Sl(e,r),o=[];break;case"select":i=ee({},i,{value:void 0}),r=ee({},r,{value:void 0}),o=[];break;case"textarea":i=zl(e,i),r=zl(e,r),o=[];break;default:typeof i.onClick!="function"&&typeof r.onClick=="function"&&(e.onclick=$i)}Pl(n,r);var l;n=null;for(p in i)if(!r.hasOwnProperty(p)&&i.hasOwnProperty(p)&&i[p]!=null)if(p==="style"){var a=i[p];for(l in a)a.hasOwnProperty(l)&&(n||(n={}),n[l]="")}else p!=="dangerouslySetInnerHTML"&&p!=="children"&&p!=="suppressContentEditableWarning"&&p!=="suppressHydrationWarning"&&p!=="autoFocus"&&(Sr.hasOwnProperty(p)?o||(o=[]):(o=o||[]).push(p,null));for(p in r){var s=r[p];if(a=i!=null?i[p]:void 0,r.hasOwnProperty(p)&&s!==a&&(s!=null||a!=null))if(p==="style")if(a){for(l in a)!a.hasOwnProperty(l)||s&&s.hasOwnProperty(l)||(n||(n={}),n[l]="");for(l in s)s.hasOwnProperty(l)&&a[l]!==s[l]&&(n||(n={}),n[l]=s[l])}else n||(o||(o=[]),o.push(p,n)),n=s;else p==="dangerouslySetInnerHTML"?(s=s?s.__html:void 0,a=a?a.__html:void 0,s!=null&&a!==s&&(o=o||[]).push(p,s)):p==="children"?typeof s!="string"&&typeof s!="number"||(o=o||[]).push(p,""+s):p!=="suppressContentEditableWarning"&&p!=="suppressHydrationWarning"&&(Sr.hasOwnProperty(p)?(s!=null&&p==="onScroll"&&K("scroll",e),o||a===s||(o=[])):(o=o||[]).push(p,s))}n&&(o=o||[]).push("style",n);var p=o;(t.updateQueue=p)&&(t.flags|=4)}};jd=function(e,t,n,r){n!==r&&(t.flags|=4)};function lr(e,t){if(!X)switch(e.tailMode){case"hidden":t=e.tail;for(var n=null;t!==null;)t.alternate!==null&&(n=t),t=t.sibling;n===null?e.tail=null:n.sibling=null;break;case"collapsed":n=e.tail;for(var r=null;n!==null;)n.alternate!==null&&(r=n),n=n.sibling;r===null?t||e.tail===null?e.tail=null:e.tail.sibling=null:r.sibling=null}}function ke(e){var t=e.alternate!==null&&e.alternate.child===e.child,n=0,r=0;if(t)for(var i=e.child;i!==null;)n|=i.lanes|i.childLanes,r|=i.subtreeFlags&14680064,r|=i.flags&14680064,i.return=e,i=i.sibling;else for(i=e.child;i!==null;)n|=i.lanes|i.childLanes,r|=i.subtreeFlags,r|=i.flags,i.return=e,i=i.sibling;return e.subtreeFlags|=r,e.childLanes=n,t}function Hm(e,t,n){var r=t.pendingProps;switch(Ca(t),t.tag){case 2:case 16:case 15:case 0:case 11:case 7:case 8:case 12:case 9:case 14:return ke(t),null;case 1:return Re(t.type)&&Bi(),ke(t),null;case 3:return r=t.stateNode,bn(),G(Le),G(_e),Fa(),r.pendingContext&&(r.context=r.pendingContext,r.pendingContext=null),(e===null||e.child===null)&&(wi(t)?t.flags|=4:e===null||e.memoizedState.isDehydrated&&!(t.flags&256)||(t.flags|=1024,Je!==null&&(sa(Je),Je=null))),ea(e,t),ke(t),null;case 5:Ia(t);var i=Zt(Ir.current);if(n=t.type,e!==null&&t.stateNode!=null)Ad(e,t,n,r,i),e.ref!==t.ref&&(t.flags|=512,t.flags|=2097152);else{if(!r){if(t.stateNode===null)throw Error(E(166));return ke(t),null}if(e=Zt(st.current),wi(t)){r=t.stateNode,n=t.type;var o=t.memoizedProps;switch(r[lt]=t,r[Mr]=o,e=(t.mode&1)!==0,n){case"dialog":K("cancel",r),K("close",r);break;case"iframe":case"object":case"embed":K("load",r);break;case"video":case"audio":for(i=0;i<pr.length;i++)K(pr[i],r);break;case"source":K("error",r);break;case"img":case"image":case"link":K("error",r),K("load",r);break;case"details":K("toggle",r);break;case"input":eu(r,o),K("invalid",r);break;case"select":r._wrapperState={wasMultiple:!!o.multiple},K("invalid",r);break;case"textarea":nu(r,o),K("invalid",r)}Pl(n,o),i=null;for(var l in o)if(o.hasOwnProperty(l)){var a=o[l];l==="children"?typeof a=="string"?r.textContent!==a&&(o.suppressHydrationWarning!==!0&&xi(r.textContent,a,e),i=["children",a]):typeof a=="number"&&r.textContent!==""+a&&(o.suppressHydrationWarning!==!0&&xi(r.textContent,a,e),i=["children",""+a]):Sr.hasOwnProperty(l)&&a!=null&&l==="onScroll"&&K("scroll",r)}switch(n){case"input":ai(r),tu(r,o,!0);break;case"textarea":ai(r),ru(r);break;case"select":case"option":break;default:typeof o.onClick=="function"&&(r.onclick=$i)}r=i,t.updateQueue=r,r!==null&&(t.flags|=4)}else{l=i.nodeType===9?i:i.ownerDocument,e==="http://www.w3.org/1999/xhtml"&&(e=dc(n)),e==="http://www.w3.org/1999/xhtml"?n==="script"?(e=l.createElement("div"),e.innerHTML="<script><\/script>",e=e.removeChild(e.firstChild)):typeof r.is=="string"?e=l.createElement(n,{is:r.is}):(e=l.createElement(n),n==="select"&&(l=e,r.multiple?l.multiple=!0:r.size&&(l.size=r.size))):e=l.createElementNS(e,n),e[lt]=t,e[Mr]=r,Fd(e,t,!1,!1),t.stateNode=e;e:{switch(l=Tl(n,r),n){case"dialog":K("cancel",e),K("close",e),i=r;break;case"iframe":case"object":case"embed":K("load",e),i=r;break;case"video":case"audio":for(i=0;i<pr.length;i++)K(pr[i],e);i=r;break;case"source":K("error",e),i=r;break;case"img":case"image":case"link":K("error",e),K("load",e),i=r;break;case"details":K("toggle",e),i=r;break;case"input":eu(e,r),i=Sl(e,r),K("invalid",e);break;case"option":i=r;break;case"select":e._wrapperState={wasMultiple:!!r.multiple},i=ee({},r,{value:void 0}),K("invalid",e);break;case"textarea":nu(e,r),i=zl(e,r),K("invalid",e);break;default:i=r}Pl(n,i),a=i;for(o in a)if(a.hasOwnProperty(o)){var s=a[o];o==="style"?mc(e,s):o==="dangerouslySetInnerHTML"?(s=s?s.__html:void 0,s!=null&&pc(e,s)):o==="children"?typeof s=="string"?(n!=="textarea"||s!=="")&&_r(e,s):typeof s=="number"&&_r(e,""+s):o!=="suppressContentEditableWarning"&&o!=="suppressHydrationWarning"&&o!=="autoFocus"&&(Sr.hasOwnProperty(o)?s!=null&&o==="onScroll"&&K("scroll",e):s!=null&&da(e,o,s,l))}switch(n){case"input":ai(e),tu(e,r,!1);break;case"textarea":ai(e),ru(e);break;case"option":r.value!=null&&e.setAttribute("value",""+bt(r.value));break;case"select":e.multiple=!!r.multiple,o=r.value,o!=null?Ln(e,!!r.multiple,o,!1):r.defaultValue!=null&&Ln(e,!!r.multiple,r.defaultValue,!0);break;default:typeof i.onClick=="function"&&(e.onclick=$i)}switch(n){case"button":case"input":case"select":case"textarea":r=!!r.autoFocus;break e;case"img":r=!0;break e;default:r=!1}}r&&(t.flags|=4)}t.ref!==null&&(t.flags|=512,t.flags|=2097152)}return ke(t),null;case 6:if(e&&t.stateNode!=null)jd(e,t,e.memoizedProps,r);else{if(typeof r!="string"&&t.stateNode===null)throw Error(E(166));if(n=Zt(Ir.current),Zt(st.current),wi(t)){if(r=t.stateNode,n=t.memoizedProps,r[lt]=t,(o=r.nodeValue!==n)&&(e=Fe,e!==null))switch(e.tag){case 3:xi(r.nodeValue,n,(e.mode&1)!==0);break;case 5:e.memoizedProps.suppressHydrationWarning!==!0&&xi(r.nodeValue,n,(e.mode&1)!==0)}o&&(t.flags|=4)}else r=(n.nodeType===9?n:n.ownerDocument).createTextNode(r),r[lt]=t,t.stateNode=r}return ke(t),null;case 13:if(G(Z),r=t.memoizedState,e===null||e.memoizedState!==null&&e.memoizedState.dehydrated!==null){if(X&&Ie!==null&&t.mode&1&&!(t.flags&128))td(),Dn(),t.flags|=98560,o=!1;else if(o=wi(t),r!==null&&r.dehydrated!==null){if(e===null){if(!o)throw Error(E(318));if(o=t.memoizedState,o=o!==null?o.dehydrated:null,!o)throw Error(E(317));o[lt]=t}else Dn(),!(t.flags&128)&&(t.memoizedState=null),t.flags|=4;ke(t),o=!1}else Je!==null&&(sa(Je),Je=null),o=!0;if(!o)return t.flags&65536?t:null}return t.flags&128?(t.lanes=n,t):(r=r!==null,r!==(e!==null&&e.memoizedState!==null)&&r&&(t.child.flags|=8192,t.mode&1&&(e===null||Z.current&1?se===0&&(se=3):qa())),t.updateQueue!==null&&(t.flags|=4),ke(t),null);case 4:return bn(),ea(e,t),e===null&&Lr(t.stateNode.containerInfo),ke(t),null;case 10:return La(t.type._context),ke(t),null;case 17:return Re(t.type)&&Bi(),ke(t),null;case 19:if(G(Z),o=t.memoizedState,o===null)return ke(t),null;if(r=(t.flags&128)!==0,l=o.rendering,l===null)if(r)lr(o,!1);else{if(se!==0||e!==null&&e.flags&128)for(e=t.child;e!==null;){if(l=Xi(e),l!==null){for(t.flags|=128,lr(o,!1),r=l.updateQueue,r!==null&&(t.updateQueue=r,t.flags|=4),t.subtreeFlags=0,r=n,n=t.child;n!==null;)o=n,e=r,o.flags&=14680066,l=o.alternate,l===null?(o.childLanes=0,o.lanes=e,o.child=null,o.subtreeFlags=0,o.memoizedProps=null,o.memoizedState=null,o.updateQueue=null,o.dependencies=null,o.stateNode=null):(o.childLanes=l.childLanes,o.lanes=l.lanes,o.child=l.child,o.subtreeFlags=0,o.deletions=null,o.memoizedProps=l.memoizedProps,o.memoizedState=l.memoizedState,o.updateQueue=l.updateQueue,o.type=l.type,e=l.dependencies,o.dependencies=e===null?null:{lanes:e.lanes,firstContext:e.firstContext}),n=n.sibling;return Q(Z,Z.current&1|2),t.child}e=e.sibling}o.tail!==null&&re()>Hn&&(t.flags|=128,r=!0,lr(o,!1),t.lanes=4194304)}else{if(!r)if(e=Xi(l),e!==null){if(t.flags|=128,r=!0,n=e.updateQueue,n!==null&&(t.updateQueue=n,t.flags|=4),lr(o,!0),o.tail===null&&o.tailMode==="hidden"&&!l.alternate&&!X)return ke(t),null}else 2*re()-o.renderingStartTime>Hn&&n!==1073741824&&(t.flags|=128,r=!0,lr(o,!1),t.lanes=4194304);o.isBackwards?(l.sibling=t.child,t.child=l):(n=o.last,n!==null?n.sibling=l:t.child=l,o.last=l)}return o.tail!==null?(t=o.tail,o.rendering=t,o.tail=t.sibling,o.renderingStartTime=re(),t.sibling=null,n=Z.current,Q(Z,r?n&1|2:n&1),t):(ke(t),null);case 22:case 23:return Qa(),r=t.memoizedState!==null,e!==null&&e.memoizedState!==null!==r&&(t.flags|=8192),r&&t.mode&1?Oe&1073741824&&(ke(t),t.subtreeFlags&6&&(t.flags|=8192)):ke(t),null;case 24:return null;case 25:return null}throw Error(E(156,t.tag))}function $m(e,t){switch(Ca(t),t.tag){case 1:return Re(t.type)&&Bi(),e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 3:return bn(),G(Le),G(_e),Fa(),e=t.flags,e&65536&&!(e&128)?(t.flags=e&-65537|128,t):null;case 5:return Ia(t),null;case 13:if(G(Z),e=t.memoizedState,e!==null&&e.dehydrated!==null){if(t.alternate===null)throw Error(E(340));Dn()}return e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 19:return G(Z),null;case 4:return bn(),null;case 10:return La(t.type._context),null;case 22:case 23:return Qa(),null;case 24:return null;default:return null}}var _i=!1,Se=!1,Bm=typeof WeakSet=="function"?WeakSet:Set,F=null;function Tn(e,t){var n=e.ref;if(n!==null)if(typeof n=="function")try{n(null)}catch(r){te(e,t,r)}else n.current=null}function ta(e,t,n){try{n()}catch(r){te(e,t,r)}}var qu=!1;function Wm(e,t){if(Dl=bi,e=Hc(),Ea(e)){if("selectionStart"in e)var n={start:e.selectionStart,end:e.selectionEnd};else e:{n=(n=e.ownerDocument)&&n.defaultView||window;var r=n.getSelection&&n.getSelection();if(r&&r.rangeCount!==0){n=r.anchorNode;var i=r.anchorOffset,o=r.focusNode;r=r.focusOffset;try{n.nodeType,o.nodeType}catch{n=null;break e}var l=0,a=-1,s=-1,p=0,x=0,h=e,m=null;t:for(;;){for(var k;h!==n||i!==0&&h.nodeType!==3||(a=l+i),h!==o||r!==0&&h.nodeType!==3||(s=l+r),h.nodeType===3&&(l+=h.nodeValue.length),(k=h.firstChild)!==null;)m=h,h=k;for(;;){if(h===e)break t;if(m===n&&++p===i&&(a=l),m===o&&++x===r&&(s=l),(k=h.nextSibling)!==null)break;h=m,m=h.parentNode}h=k}n=a===-1||s===-1?null:{start:a,end:s}}else n=null}n=n||{start:0,end:0}}else n=null;for(Ul={focusedElem:e,selectionRange:n},bi=!1,F=t;F!==null;)if(t=F,e=t.child,(t.subtreeFlags&1028)!==0&&e!==null)e.return=t,F=e;else for(;F!==null;){t=F;try{var _=t.alternate;if(t.flags&1024)switch(t.tag){case 0:case 11:case 15:break;case 1:if(_!==null){var w=_.memoizedProps,T=_.memoizedState,c=t.stateNode,u=c.getSnapshotBeforeUpdate(t.elementType===t.type?w:Xe(t.type,w),T);c.__reactInternalSnapshotBeforeUpdate=u}break;case 3:var f=t.stateNode.containerInfo;f.nodeType===1?f.textContent="":f.nodeType===9&&f.documentElement&&f.removeChild(f.documentElement);break;case 5:case 6:case 4:case 17:break;default:throw Error(E(163))}}catch(y){te(t,t.return,y)}if(e=t.sibling,e!==null){e.return=t.return,F=e;break}F=t.return}return _=qu,qu=!1,_}function xr(e,t,n){var r=t.updateQueue;if(r=r!==null?r.lastEffect:null,r!==null){var i=r=r.next;do{if((i.tag&e)===e){var o=i.destroy;i.destroy=void 0,o!==void 0&&ta(t,n,o)}i=i.next}while(i!==r)}}function mo(e,t){if(t=t.updateQueue,t=t!==null?t.lastEffect:null,t!==null){var n=t=t.next;do{if((n.tag&e)===e){var r=n.create;n.destroy=r()}n=n.next}while(n!==t)}}function na(e){var t=e.ref;if(t!==null){var n=e.stateNode;switch(e.tag){case 5:e=n;break;default:e=n}typeof t=="function"?t(e):t.current=e}}function Dd(e){var t=e.alternate;t!==null&&(e.alternate=null,Dd(t)),e.child=null,e.deletions=null,e.sibling=null,e.tag===5&&(t=e.stateNode,t!==null&&(delete t[lt],delete t[Mr],delete t[Hl],delete t[Pm],delete t[Tm])),e.stateNode=null,e.return=null,e.dependencies=null,e.memoizedProps=null,e.memoizedState=null,e.pendingProps=null,e.stateNode=null,e.updateQueue=null}function Ud(e){return e.tag===5||e.tag===3||e.tag===4}function Yu(e){e:for(;;){for(;e.sibling===null;){if(e.return===null||Ud(e.return))return null;e=e.return}for(e.sibling.return=e.return,e=e.sibling;e.tag!==5&&e.tag!==6&&e.tag!==18;){if(e.flags&2||e.child===null||e.tag===4)continue e;e.child.return=e,e=e.child}if(!(e.flags&2))return e.stateNode}}function ra(e,t,n){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?n.nodeType===8?n.parentNode.insertBefore(e,t):n.insertBefore(e,t):(n.nodeType===8?(t=n.parentNode,t.insertBefore(e,n)):(t=n,t.appendChild(e)),n=n._reactRootContainer,n!=null||t.onclick!==null||(t.onclick=$i));else if(r!==4&&(e=e.child,e!==null))for(ra(e,t,n),e=e.sibling;e!==null;)ra(e,t,n),e=e.sibling}function ia(e,t,n){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?n.insertBefore(e,t):n.appendChild(e);else if(r!==4&&(e=e.child,e!==null))for(ia(e,t,n),e=e.sibling;e!==null;)ia(e,t,n),e=e.sibling}var fe=null,Ze=!1;function zt(e,t,n){for(n=n.child;n!==null;)bd(e,t,n),n=n.sibling}function bd(e,t,n){if(at&&typeof at.onCommitFiberUnmount=="function")try{at.onCommitFiberUnmount(oo,n)}catch{}switch(n.tag){case 5:Se||Tn(n,t);case 6:var r=fe,i=Ze;fe=null,zt(e,t,n),fe=r,Ze=i,fe!==null&&(Ze?(e=fe,n=n.stateNode,e.nodeType===8?e.parentNode.removeChild(n):e.removeChild(n)):fe.removeChild(n.stateNode));break;case 18:fe!==null&&(Ze?(e=fe,n=n.stateNode,e.nodeType===8?al(e.parentNode,n):e.nodeType===1&&al(e,n),Pr(e)):al(fe,n.stateNode));break;case 4:r=fe,i=Ze,fe=n.stateNode.containerInfo,Ze=!0,zt(e,t,n),fe=r,Ze=i;break;case 0:case 11:case 14:case 15:if(!Se&&(r=n.updateQueue,r!==null&&(r=r.lastEffect,r!==null))){i=r=r.next;do{var o=i,l=o.destroy;o=o.tag,l!==void 0&&(o&2||o&4)&&ta(n,t,l),i=i.next}while(i!==r)}zt(e,t,n);break;case 1:if(!Se&&(Tn(n,t),r=n.stateNode,typeof r.componentWillUnmount=="function"))try{r.props=n.memoizedProps,r.state=n.memoizedState,r.componentWillUnmount()}catch(a){te(n,t,a)}zt(e,t,n);break;case 21:zt(e,t,n);break;case 22:n.mode&1?(Se=(r=Se)||n.memoizedState!==null,zt(e,t,n),Se=r):zt(e,t,n);break;default:zt(e,t,n)}}function Ku(e){var t=e.updateQueue;if(t!==null){e.updateQueue=null;var n=e.stateNode;n===null&&(n=e.stateNode=new Bm),t.forEach(function(r){var i=eg.bind(null,e,r);n.has(r)||(n.add(r),r.then(i,i))})}}function Ge(e,t){var n=t.deletions;if(n!==null)for(var r=0;r<n.length;r++){var i=n[r];try{var o=e,l=t,a=l;e:for(;a!==null;){switch(a.tag){case 5:fe=a.stateNode,Ze=!1;break e;case 3:fe=a.stateNode.containerInfo,Ze=!0;break e;case 4:fe=a.stateNode.containerInfo,Ze=!0;break e}a=a.return}if(fe===null)throw Error(E(160));bd(o,l,i),fe=null,Ze=!1;var s=i.alternate;s!==null&&(s.return=null),i.return=null}catch(p){te(i,t,p)}}if(t.subtreeFlags&12854)for(t=t.child;t!==null;)Vd(t,e),t=t.sibling}function Vd(e,t){var n=e.alternate,r=e.flags;switch(e.tag){case 0:case 11:case 14:case 15:if(Ge(t,e),it(e),r&4){try{xr(3,e,e.return),mo(3,e)}catch(w){te(e,e.return,w)}try{xr(5,e,e.return)}catch(w){te(e,e.return,w)}}break;case 1:Ge(t,e),it(e),r&512&&n!==null&&Tn(n,n.return);break;case 5:if(Ge(t,e),it(e),r&512&&n!==null&&Tn(n,n.return),e.flags&32){var i=e.stateNode;try{_r(i,"")}catch(w){te(e,e.return,w)}}if(r&4&&(i=e.stateNode,i!=null)){var o=e.memoizedProps,l=n!==null?n.memoizedProps:o,a=e.type,s=e.updateQueue;if(e.updateQueue=null,s!==null)try{a==="input"&&o.type==="radio"&&o.name!=null&&uc(i,o),Tl(a,l);var p=Tl(a,o);for(l=0;l<s.length;l+=2){var x=s[l],h=s[l+1];x==="style"?mc(i,h):x==="dangerouslySetInnerHTML"?pc(i,h):x==="children"?_r(i,h):da(i,x,h,p)}switch(a){case"input":_l(i,o);break;case"textarea":cc(i,o);break;case"select":var m=i._wrapperState.wasMultiple;i._wrapperState.wasMultiple=!!o.multiple;var k=o.value;k!=null?Ln(i,!!o.multiple,k,!1):m!==!!o.multiple&&(o.defaultValue!=null?Ln(i,!!o.multiple,o.defaultValue,!0):Ln(i,!!o.multiple,o.multiple?[]:"",!1))}i[Mr]=o}catch(w){te(e,e.return,w)}}break;case 6:if(Ge(t,e),it(e),r&4){if(e.stateNode===null)throw Error(E(162));i=e.stateNode,o=e.memoizedProps;try{i.nodeValue=o}catch(w){te(e,e.return,w)}}break;case 3:if(Ge(t,e),it(e),r&4&&n!==null&&n.memoizedState.isDehydrated)try{Pr(t.containerInfo)}catch(w){te(e,e.return,w)}break;case 4:Ge(t,e),it(e);break;case 13:Ge(t,e),it(e),i=e.child,i.flags&8192&&(o=i.memoizedState!==null,i.stateNode.isHidden=o,!o||i.alternate!==null&&i.alternate.memoizedState!==null||(Ba=re())),r&4&&Ku(e);break;case 22:if(x=n!==null&&n.memoizedState!==null,e.mode&1?(Se=(p=Se)||x,Ge(t,e),Se=p):Ge(t,e),it(e),r&8192){if(p=e.memoizedState!==null,(e.stateNode.isHidden=p)&&!x&&e.mode&1)for(F=e,x=e.child;x!==null;){for(h=F=x;F!==null;){switch(m=F,k=m.child,m.tag){case 0:case 11:case 14:case 15:xr(4,m,m.return);break;case 1:Tn(m,m.return);var _=m.stateNode;if(typeof _.componentWillUnmount=="function"){r=m,n=m.return;try{t=r,_.props=t.memoizedProps,_.state=t.memoizedState,_.componentWillUnmount()}catch(w){te(r,n,w)}}break;case 5:Tn(m,m.return);break;case 22:if(m.memoizedState!==null){Xu(h);continue}}k!==null?(k.return=m,F=k):Xu(h)}x=x.sibling}e:for(x=null,h=e;;){if(h.tag===5){if(x===null){x=h;try{i=h.stateNode,p?(o=i.style,typeof o.setProperty=="function"?o.setProperty("display","none","important"):o.display="none"):(a=h.stateNode,s=h.memoizedProps.style,l=s!=null&&s.hasOwnProperty("display")?s.display:null,a.style.display=fc("display",l))}catch(w){te(e,e.return,w)}}}else if(h.tag===6){if(x===null)try{h.stateNode.nodeValue=p?"":h.memoizedProps}catch(w){te(e,e.return,w)}}else if((h.tag!==22&&h.tag!==23||h.memoizedState===null||h===e)&&h.child!==null){h.child.return=h,h=h.child;continue}if(h===e)break e;for(;h.sibling===null;){if(h.return===null||h.return===e)break e;x===h&&(x=null),h=h.return}x===h&&(x=null),h.sibling.return=h.return,h=h.sibling}}break;case 19:Ge(t,e),it(e),r&4&&Ku(e);break;case 21:break;default:Ge(t,e),it(e)}}function it(e){var t=e.flags;if(t&2){try{e:{for(var n=e.return;n!==null;){if(Ud(n)){var r=n;break e}n=n.return}throw Error(E(160))}switch(r.tag){case 5:var i=r.stateNode;r.flags&32&&(_r(i,""),r.flags&=-33);var o=Yu(e);ia(e,o,i);break;case 3:case 4:var l=r.stateNode.containerInfo,a=Yu(e);ra(e,a,l);break;default:throw Error(E(161))}}catch(s){te(e,e.return,s)}e.flags&=-3}t&4096&&(e.flags&=-4097)}function Qm(e,t,n){F=e,Hd(e,t,n)}function Hd(e,t,n){for(var r=(e.mode&1)!==0;F!==null;){var i=F,o=i.child;if(i.tag===22&&r){var l=i.memoizedState!==null||_i;if(!l){var a=i.alternate,s=a!==null&&a.memoizedState!==null||Se;a=_i;var p=Se;if(_i=l,(Se=s)&&!p)for(F=i;F!==null;)l=F,s=l.child,l.tag===22&&l.memoizedState!==null?Zu(i):s!==null?(s.return=l,F=s):Zu(i);for(;o!==null;)F=o,Hd(o,t,n),o=o.sibling;F=i,_i=a,Se=p}Gu(e,t,n)}else i.subtreeFlags&8772&&o!==null?(o.return=i,F=o):Gu(e,t,n)}}function Gu(e){for(;F!==null;){var t=F;if(t.flags&8772){var n=t.alternate;try{if(t.flags&8772)switch(t.tag){case 0:case 11:case 15:Se||mo(5,t);break;case 1:var r=t.stateNode;if(t.flags&4&&!Se)if(n===null)r.componentDidMount();else{var i=t.elementType===t.type?n.memoizedProps:Xe(t.type,n.memoizedProps);r.componentDidUpdate(i,n.memoizedState,r.__reactInternalSnapshotBeforeUpdate)}var o=t.updateQueue;o!==null&&Iu(t,o,r);break;case 3:var l=t.updateQueue;if(l!==null){if(n=null,t.child!==null)switch(t.child.tag){case 5:n=t.child.stateNode;break;case 1:n=t.child.stateNode}Iu(t,l,n)}break;case 5:var a=t.stateNode;if(n===null&&t.flags&4){n=a;var s=t.memoizedProps;switch(t.type){case"button":case"input":case"select":case"textarea":s.autoFocus&&n.focus();break;case"img":s.src&&(n.src=s.src)}}break;case 6:break;case 4:break;case 12:break;case 13:if(t.memoizedState===null){var p=t.alternate;if(p!==null){var x=p.memoizedState;if(x!==null){var h=x.dehydrated;h!==null&&Pr(h)}}}break;case 19:case 17:case 21:case 22:case 23:case 25:break;default:throw Error(E(163))}Se||t.flags&512&&na(t)}catch(m){te(t,t.return,m)}}if(t===e){F=null;break}if(n=t.sibling,n!==null){n.return=t.return,F=n;break}F=t.return}}function Xu(e){for(;F!==null;){var t=F;if(t===e){F=null;break}var n=t.sibling;if(n!==null){n.return=t.return,F=n;break}F=t.return}}function Zu(e){for(;F!==null;){var t=F;try{switch(t.tag){case 0:case 11:case 15:var n=t.return;try{mo(4,t)}catch(s){te(t,n,s)}break;case 1:var r=t.stateNode;if(typeof r.componentDidMount=="function"){var i=t.return;try{r.componentDidMount()}catch(s){te(t,i,s)}}var o=t.return;try{na(t)}catch(s){te(t,o,s)}break;case 5:var l=t.return;try{na(t)}catch(s){te(t,l,s)}}}catch(s){te(t,t.return,s)}if(t===e){F=null;break}var a=t.sibling;if(a!==null){a.return=t.return,F=a;break}F=t.return}}var qm=Math.ceil,eo=wt.ReactCurrentDispatcher,Ha=wt.ReactCurrentOwner,We=wt.ReactCurrentBatchConfig,V=0,ce=null,oe=null,me=0,Oe=0,Nn=$t(0),se=0,Dr=null,on=0,go=0,$a=0,wr=null,Te=null,Ba=0,Hn=1/0,dt=null,to=!1,oa=null,jt=null,Ei=!1,Rt=null,no=0,kr=0,la=null,Mi=-1,Oi=0;function Ce(){return V&6?re():Mi!==-1?Mi:Mi=re()}function Dt(e){return e.mode&1?V&2&&me!==0?me&-me:Lm.transition!==null?(Oi===0&&(Oi=Cc()),Oi):(e=$,e!==0||(e=window.event,e=e===void 0?16:Oc(e.type)),e):1}function tt(e,t,n,r){if(50<kr)throw kr=0,la=null,Error(E(185));Ur(e,n,r),(!(V&2)||e!==ce)&&(e===ce&&(!(V&2)&&(go|=n),se===4&&Nt(e,me)),Me(e,r),n===1&&V===0&&!(t.mode&1)&&(Hn=re()+500,co&&Bt()))}function Me(e,t){var n=e.callbackNode;Mf(e,t);var r=Ui(e,e===ce?me:0);if(r===0)n!==null&&lu(n),e.callbackNode=null,e.callbackPriority=0;else if(t=r&-r,e.callbackPriority!==t){if(n!=null&&lu(n),t===1)e.tag===0?Nm(Ju.bind(null,e)):Zc(Ju.bind(null,e)),zm(function(){!(V&6)&&Bt()}),n=null;else{switch(Pc(r)){case 1:n=ha;break;case 4:n=Ec;break;case 16:n=Di;break;case 536870912:n=zc;break;default:n=Di}n=Gd(n,$d.bind(null,e))}e.callbackPriority=t,e.callbackNode=n}}function $d(e,t){if(Mi=-1,Oi=0,V&6)throw Error(E(327));var n=e.callbackNode;if(Fn()&&e.callbackNode!==n)return null;var r=Ui(e,e===ce?me:0);if(r===0)return null;if(r&30||r&e.expiredLanes||t)t=ro(e,r);else{t=r;var i=V;V|=2;var o=Wd();(ce!==e||me!==t)&&(dt=null,Hn=re()+500,Jt(e,t));do try{Gm();break}catch(a){Bd(e,a)}while(!0);Na(),eo.current=o,V=i,oe!==null?t=0:(ce=null,me=0,t=se)}if(t!==0){if(t===2&&(i=Ol(e),i!==0&&(r=i,t=aa(e,i))),t===1)throw n=Dr,Jt(e,0),Nt(e,r),Me(e,re()),n;if(t===6)Nt(e,r);else{if(i=e.current.alternate,!(r&30)&&!Ym(i)&&(t=ro(e,r),t===2&&(o=Ol(e),o!==0&&(r=o,t=aa(e,o))),t===1))throw n=Dr,Jt(e,0),Nt(e,r),Me(e,re()),n;switch(e.finishedWork=i,e.finishedLanes=r,t){case 0:case 1:throw Error(E(345));case 2:Kt(e,Te,dt);break;case 3:if(Nt(e,r),(r&130023424)===r&&(t=Ba+500-re(),10<t)){if(Ui(e,0)!==0)break;if(i=e.suspendedLanes,(i&r)!==r){Ce(),e.pingedLanes|=e.suspendedLanes&i;break}e.timeoutHandle=Vl(Kt.bind(null,e,Te,dt),t);break}Kt(e,Te,dt);break;case 4:if(Nt(e,r),(r&4194240)===r)break;for(t=e.eventTimes,i=-1;0<r;){var l=31-et(r);o=1<<l,l=t[l],l>i&&(i=l),r&=~o}if(r=i,r=re()-r,r=(120>r?120:480>r?480:1080>r?1080:1920>r?1920:3e3>r?3e3:4320>r?4320:1960*qm(r/1960))-r,10<r){e.timeoutHandle=Vl(Kt.bind(null,e,Te,dt),r);break}Kt(e,Te,dt);break;case 5:Kt(e,Te,dt);break;default:throw Error(E(329))}}}return Me(e,re()),e.callbackNode===n?$d.bind(null,e):null}function aa(e,t){var n=wr;return e.current.memoizedState.isDehydrated&&(Jt(e,t).flags|=256),e=ro(e,t),e!==2&&(t=Te,Te=n,t!==null&&sa(t)),e}function sa(e){Te===null?Te=e:Te.push.apply(Te,e)}function Ym(e){for(var t=e;;){if(t.flags&16384){var n=t.updateQueue;if(n!==null&&(n=n.stores,n!==null))for(var r=0;r<n.length;r++){var i=n[r],o=i.getSnapshot;i=i.value;try{if(!nt(o(),i))return!1}catch{return!1}}}if(n=t.child,t.subtreeFlags&16384&&n!==null)n.return=t,t=n;else{if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return!0;t=t.return}t.sibling.return=t.return,t=t.sibling}}return!0}function Nt(e,t){for(t&=~$a,t&=~go,e.suspendedLanes|=t,e.pingedLanes&=~t,e=e.expirationTimes;0<t;){var n=31-et(t),r=1<<n;e[n]=-1,t&=~r}}function Ju(e){if(V&6)throw Error(E(327));Fn();var t=Ui(e,0);if(!(t&1))return Me(e,re()),null;var n=ro(e,t);if(e.tag!==0&&n===2){var r=Ol(e);r!==0&&(t=r,n=aa(e,r))}if(n===1)throw n=Dr,Jt(e,0),Nt(e,t),Me(e,re()),n;if(n===6)throw Error(E(345));return e.finishedWork=e.current.alternate,e.finishedLanes=t,Kt(e,Te,dt),Me(e,re()),null}function Wa(e,t){var n=V;V|=1;try{return e(t)}finally{V=n,V===0&&(Hn=re()+500,co&&Bt())}}function ln(e){Rt!==null&&Rt.tag===0&&!(V&6)&&Fn();var t=V;V|=1;var n=We.transition,r=$;try{if(We.transition=null,$=1,e)return e()}finally{$=r,We.transition=n,V=t,!(V&6)&&Bt()}}function Qa(){Oe=Nn.current,G(Nn)}function Jt(e,t){e.finishedWork=null,e.finishedLanes=0;var n=e.timeoutHandle;if(n!==-1&&(e.timeoutHandle=-1,Em(n)),oe!==null)for(n=oe.return;n!==null;){var r=n;switch(Ca(r),r.tag){case 1:r=r.type.childContextTypes,r!=null&&Bi();break;case 3:bn(),G(Le),G(_e),Fa();break;case 5:Ia(r);break;case 4:bn();break;case 13:G(Z);break;case 19:G(Z);break;case 10:La(r.type._context);break;case 22:case 23:Qa()}n=n.return}if(ce=e,oe=e=Ut(e.current,null),me=Oe=t,se=0,Dr=null,$a=go=on=0,Te=wr=null,Xt!==null){for(t=0;t<Xt.length;t++)if(n=Xt[t],r=n.interleaved,r!==null){n.interleaved=null;var i=r.next,o=n.pending;if(o!==null){var l=o.next;o.next=i,r.next=l}n.pending=r}Xt=null}return e}function Bd(e,t){do{var n=oe;try{if(Na(),Ni.current=Ji,Zi){for(var r=J.memoizedState;r!==null;){var i=r.queue;i!==null&&(i.pending=null),r=r.next}Zi=!1}if(rn=0,ue=ae=J=null,vr=!1,Fr=0,Ha.current=null,n===null||n.return===null){se=1,Dr=t,oe=null;break}e:{var o=e,l=n.return,a=n,s=t;if(t=me,a.flags|=32768,s!==null&&typeof s=="object"&&typeof s.then=="function"){var p=s,x=a,h=x.tag;if(!(x.mode&1)&&(h===0||h===11||h===15)){var m=x.alternate;m?(x.updateQueue=m.updateQueue,x.memoizedState=m.memoizedState,x.lanes=m.lanes):(x.updateQueue=null,x.memoizedState=null)}var k=bu(l);if(k!==null){k.flags&=-257,Vu(k,l,a,o,t),k.mode&1&&Uu(o,p,t),t=k,s=p;var _=t.updateQueue;if(_===null){var w=new Set;w.add(s),t.updateQueue=w}else _.add(s);break e}else{if(!(t&1)){Uu(o,p,t),qa();break e}s=Error(E(426))}}else if(X&&a.mode&1){var T=bu(l);if(T!==null){!(T.flags&65536)&&(T.flags|=256),Vu(T,l,a,o,t),Pa(Vn(s,a));break e}}o=s=Vn(s,a),se!==4&&(se=2),wr===null?wr=[o]:wr.push(o),o=l;do{switch(o.tag){case 3:o.flags|=65536,t&=-t,o.lanes|=t;var c=Pd(o,s,t);Ou(o,c);break e;case 1:a=s;var u=o.type,f=o.stateNode;if(!(o.flags&128)&&(typeof u.getDerivedStateFromError=="function"||f!==null&&typeof f.componentDidCatch=="function"&&(jt===null||!jt.has(f)))){o.flags|=65536,t&=-t,o.lanes|=t;var y=Td(o,a,t);Ou(o,y);break e}}o=o.return}while(o!==null)}qd(n)}catch(S){t=S,oe===n&&n!==null&&(oe=n=n.return);continue}break}while(!0)}function Wd(){var e=eo.current;return eo.current=Ji,e===null?Ji:e}function qa(){(se===0||se===3||se===2)&&(se=4),ce===null||!(on&268435455)&&!(go&268435455)||Nt(ce,me)}function ro(e,t){var n=V;V|=2;var r=Wd();(ce!==e||me!==t)&&(dt=null,Jt(e,t));do try{Km();break}catch(i){Bd(e,i)}while(!0);if(Na(),V=n,eo.current=r,oe!==null)throw Error(E(261));return ce=null,me=0,se}function Km(){for(;oe!==null;)Qd(oe)}function Gm(){for(;oe!==null&&!_f();)Qd(oe)}function Qd(e){var t=Kd(e.alternate,e,Oe);e.memoizedProps=e.pendingProps,t===null?qd(e):oe=t,Ha.current=null}function qd(e){var t=e;do{var n=t.alternate;if(e=t.return,t.flags&32768){if(n=$m(n,t),n!==null){n.flags&=32767,oe=n;return}if(e!==null)e.flags|=32768,e.subtreeFlags=0,e.deletions=null;else{se=6,oe=null;return}}else if(n=Hm(n,t,Oe),n!==null){oe=n;return}if(t=t.sibling,t!==null){oe=t;return}oe=t=e}while(t!==null);se===0&&(se=5)}function Kt(e,t,n){var r=$,i=We.transition;try{We.transition=null,$=1,Xm(e,t,n,r)}finally{We.transition=i,$=r}return null}function Xm(e,t,n,r){do Fn();while(Rt!==null);if(V&6)throw Error(E(327));n=e.finishedWork;var i=e.finishedLanes;if(n===null)return null;if(e.finishedWork=null,e.finishedLanes=0,n===e.current)throw Error(E(177));e.callbackNode=null,e.callbackPriority=0;var o=n.lanes|n.childLanes;if(Of(e,o),e===ce&&(oe=ce=null,me=0),!(n.subtreeFlags&2064)&&!(n.flags&2064)||Ei||(Ei=!0,Gd(Di,function(){return Fn(),null})),o=(n.flags&15990)!==0,n.subtreeFlags&15990||o){o=We.transition,We.transition=null;var l=$;$=1;var a=V;V|=4,Ha.current=null,Wm(e,n),Vd(n,e),xm(Ul),bi=!!Dl,Ul=Dl=null,e.current=n,Qm(n,e,i),Ef(),V=a,$=l,We.transition=o}else e.current=n;if(Ei&&(Ei=!1,Rt=e,no=i),o=e.pendingLanes,o===0&&(jt=null),Pf(n.stateNode,r),Me(e,re()),t!==null)for(r=e.onRecoverableError,n=0;n<t.length;n++)i=t[n],r(i.value,{componentStack:i.stack,digest:i.digest});if(to)throw to=!1,e=oa,oa=null,e;return no&1&&e.tag!==0&&Fn(),o=e.pendingLanes,o&1?e===la?kr++:(kr=0,la=e):kr=0,Bt(),null}function Fn(){if(Rt!==null){var e=Pc(no),t=We.transition,n=$;try{if(We.transition=null,$=16>e?16:e,Rt===null)var r=!1;else{if(e=Rt,Rt=null,no=0,V&6)throw Error(E(331));var i=V;for(V|=4,F=e.current;F!==null;){var o=F,l=o.child;if(F.flags&16){var a=o.deletions;if(a!==null){for(var s=0;s<a.length;s++){var p=a[s];for(F=p;F!==null;){var x=F;switch(x.tag){case 0:case 11:case 15:xr(8,x,o)}var h=x.child;if(h!==null)h.return=x,F=h;else for(;F!==null;){x=F;var m=x.sibling,k=x.return;if(Dd(x),x===p){F=null;break}if(m!==null){m.return=k,F=m;break}F=k}}}var _=o.alternate;if(_!==null){var w=_.child;if(w!==null){_.child=null;do{var T=w.sibling;w.sibling=null,w=T}while(w!==null)}}F=o}}if(o.subtreeFlags&2064&&l!==null)l.return=o,F=l;else e:for(;F!==null;){if(o=F,o.flags&2048)switch(o.tag){case 0:case 11:case 15:xr(9,o,o.return)}var c=o.sibling;if(c!==null){c.return=o.return,F=c;break e}F=o.return}}var u=e.current;for(F=u;F!==null;){l=F;var f=l.child;if(l.subtreeFlags&2064&&f!==null)f.return=l,F=f;else e:for(l=u;F!==null;){if(a=F,a.flags&2048)try{switch(a.tag){case 0:case 11:case 15:mo(9,a)}}catch(S){te(a,a.return,S)}if(a===l){F=null;break e}var y=a.sibling;if(y!==null){y.return=a.return,F=y;break e}F=a.return}}if(V=i,Bt(),at&&typeof at.onPostCommitFiberRoot=="function")try{at.onPostCommitFiberRoot(oo,e)}catch{}r=!0}return r}finally{$=n,We.transition=t}}return!1}function ec(e,t,n){t=Vn(n,t),t=Pd(e,t,1),e=At(e,t,1),t=Ce(),e!==null&&(Ur(e,1,t),Me(e,t))}function te(e,t,n){if(e.tag===3)ec(e,e,n);else for(;t!==null;){if(t.tag===3){ec(t,e,n);break}else if(t.tag===1){var r=t.stateNode;if(typeof t.type.getDerivedStateFromError=="function"||typeof r.componentDidCatch=="function"&&(jt===null||!jt.has(r))){e=Vn(n,e),e=Td(t,e,1),t=At(t,e,1),e=Ce(),t!==null&&(Ur(t,1,e),Me(t,e));break}}t=t.return}}function Zm(e,t,n){var r=e.pingCache;r!==null&&r.delete(t),t=Ce(),e.pingedLanes|=e.suspendedLanes&n,ce===e&&(me&n)===n&&(se===4||se===3&&(me&130023424)===me&&500>re()-Ba?Jt(e,0):$a|=n),Me(e,t)}function Yd(e,t){t===0&&(e.mode&1?(t=ci,ci<<=1,!(ci&130023424)&&(ci=4194304)):t=1);var n=Ce();e=vt(e,t),e!==null&&(Ur(e,t,n),Me(e,n))}function Jm(e){var t=e.memoizedState,n=0;t!==null&&(n=t.retryLane),Yd(e,n)}function eg(e,t){var n=0;switch(e.tag){case 13:var r=e.stateNode,i=e.memoizedState;i!==null&&(n=i.retryLane);break;case 19:r=e.stateNode;break;default:throw Error(E(314))}r!==null&&r.delete(t),Yd(e,n)}var Kd;Kd=function(e,t,n){if(e!==null)if(e.memoizedProps!==t.pendingProps||Le.current)Ne=!0;else{if(!(e.lanes&n)&&!(t.flags&128))return Ne=!1,Vm(e,t,n);Ne=!!(e.flags&131072)}else Ne=!1,X&&t.flags&1048576&&Jc(t,qi,t.index);switch(t.lanes=0,t.tag){case 2:var r=t.type;Ri(e,t),e=t.pendingProps;var i=jn(t,_e.current);In(t,n),i=ja(null,t,r,e,i,n);var o=Da();return t.flags|=1,typeof i=="object"&&i!==null&&typeof i.render=="function"&&i.$$typeof===void 0?(t.tag=1,t.memoizedState=null,t.updateQueue=null,Re(r)?(o=!0,Wi(t)):o=!1,t.memoizedState=i.state!==null&&i.state!==void 0?i.state:null,Ma(t),i.updater=fo,t.stateNode=i,i._reactInternals=t,Yl(t,r,e,n),t=Xl(null,t,r,!0,o,n)):(t.tag=0,X&&o&&za(t),ze(null,t,i,n),t=t.child),t;case 16:r=t.elementType;e:{switch(Ri(e,t),e=t.pendingProps,i=r._init,r=i(r._payload),t.type=r,i=t.tag=ng(r),e=Xe(r,e),i){case 0:t=Gl(null,t,r,e,n);break e;case 1:t=Bu(null,t,r,e,n);break e;case 11:t=Hu(null,t,r,e,n);break e;case 14:t=$u(null,t,r,Xe(r.type,e),n);break e}throw Error(E(306,r,""))}return t;case 0:return r=t.type,i=t.pendingProps,i=t.elementType===r?i:Xe(r,i),Gl(e,t,r,i,n);case 1:return r=t.type,i=t.pendingProps,i=t.elementType===r?i:Xe(r,i),Bu(e,t,r,i,n);case 3:e:{if(Md(t),e===null)throw Error(E(387));r=t.pendingProps,o=t.memoizedState,i=o.element,od(e,t),Gi(t,r,null,n);var l=t.memoizedState;if(r=l.element,o.isDehydrated)if(o={element:r,isDehydrated:!1,cache:l.cache,pendingSuspenseBoundaries:l.pendingSuspenseBoundaries,transitions:l.transitions},t.updateQueue.baseState=o,t.memoizedState=o,t.flags&256){i=Vn(Error(E(423)),t),t=Wu(e,t,r,n,i);break e}else if(r!==i){i=Vn(Error(E(424)),t),t=Wu(e,t,r,n,i);break e}else for(Ie=Ft(t.stateNode.containerInfo.firstChild),Fe=t,X=!0,Je=null,n=rd(t,null,r,n),t.child=n;n;)n.flags=n.flags&-3|4096,n=n.sibling;else{if(Dn(),r===i){t=xt(e,t,n);break e}ze(e,t,r,n)}t=t.child}return t;case 5:return ld(t),e===null&&Wl(t),r=t.type,i=t.pendingProps,o=e!==null?e.memoizedProps:null,l=i.children,bl(r,i)?l=null:o!==null&&bl(r,o)&&(t.flags|=32),Rd(e,t),ze(e,t,l,n),t.child;case 6:return e===null&&Wl(t),null;case 13:return Od(e,t,n);case 4:return Oa(t,t.stateNode.containerInfo),r=t.pendingProps,e===null?t.child=Un(t,null,r,n):ze(e,t,r,n),t.child;case 11:return r=t.type,i=t.pendingProps,i=t.elementType===r?i:Xe(r,i),Hu(e,t,r,i,n);case 7:return ze(e,t,t.pendingProps,n),t.child;case 8:return ze(e,t,t.pendingProps.children,n),t.child;case 12:return ze(e,t,t.pendingProps.children,n),t.child;case 10:e:{if(r=t.type._context,i=t.pendingProps,o=t.memoizedProps,l=i.value,Q(Yi,r._currentValue),r._currentValue=l,o!==null)if(nt(o.value,l)){if(o.children===i.children&&!Le.current){t=xt(e,t,n);break e}}else for(o=t.child,o!==null&&(o.return=t);o!==null;){var a=o.dependencies;if(a!==null){l=o.child;for(var s=a.firstContext;s!==null;){if(s.context===r){if(o.tag===1){s=gt(-1,n&-n),s.tag=2;var p=o.updateQueue;if(p!==null){p=p.shared;var x=p.pending;x===null?s.next=s:(s.next=x.next,x.next=s),p.pending=s}}o.lanes|=n,s=o.alternate,s!==null&&(s.lanes|=n),Ql(o.return,n,t),a.lanes|=n;break}s=s.next}}else if(o.tag===10)l=o.type===t.type?null:o.child;else if(o.tag===18){if(l=o.return,l===null)throw Error(E(341));l.lanes|=n,a=l.alternate,a!==null&&(a.lanes|=n),Ql(l,n,t),l=o.sibling}else l=o.child;if(l!==null)l.return=o;else for(l=o;l!==null;){if(l===t){l=null;break}if(o=l.sibling,o!==null){o.return=l.return,l=o;break}l=l.return}o=l}ze(e,t,i.children,n),t=t.child}return t;case 9:return i=t.type,r=t.pendingProps.children,In(t,n),i=Qe(i),r=r(i),t.flags|=1,ze(e,t,r,n),t.child;case 14:return r=t.type,i=Xe(r,t.pendingProps),i=Xe(r.type,i),$u(e,t,r,i,n);case 15:return Nd(e,t,t.type,t.pendingProps,n);case 17:return r=t.type,i=t.pendingProps,i=t.elementType===r?i:Xe(r,i),Ri(e,t),t.tag=1,Re(r)?(e=!0,Wi(t)):e=!1,In(t,n),Cd(t,r,i),Yl(t,r,i,n),Xl(null,t,r,!0,e,n);case 19:return Id(e,t,n);case 22:return Ld(e,t,n)}throw Error(E(156,t.tag))};function Gd(e,t){return _c(e,t)}function tg(e,t,n,r){this.tag=e,this.key=n,this.sibling=this.child=this.return=this.stateNode=this.type=this.elementType=null,this.index=0,this.ref=null,this.pendingProps=t,this.dependencies=this.memoizedState=this.updateQueue=this.memoizedProps=null,this.mode=r,this.subtreeFlags=this.flags=0,this.deletions=null,this.childLanes=this.lanes=0,this.alternate=null}function Be(e,t,n,r){return new tg(e,t,n,r)}function Ya(e){return e=e.prototype,!(!e||!e.isReactComponent)}function ng(e){if(typeof e=="function")return Ya(e)?1:0;if(e!=null){if(e=e.$$typeof,e===fa)return 11;if(e===ma)return 14}return 2}function Ut(e,t){var n=e.alternate;return n===null?(n=Be(e.tag,t,e.key,e.mode),n.elementType=e.elementType,n.type=e.type,n.stateNode=e.stateNode,n.alternate=e,e.alternate=n):(n.pendingProps=t,n.type=e.type,n.flags=0,n.subtreeFlags=0,n.deletions=null),n.flags=e.flags&14680064,n.childLanes=e.childLanes,n.lanes=e.lanes,n.child=e.child,n.memoizedProps=e.memoizedProps,n.memoizedState=e.memoizedState,n.updateQueue=e.updateQueue,t=e.dependencies,n.dependencies=t===null?null:{lanes:t.lanes,firstContext:t.firstContext},n.sibling=e.sibling,n.index=e.index,n.ref=e.ref,n}function Ii(e,t,n,r,i,o){var l=2;if(r=e,typeof e=="function")Ya(e)&&(l=1);else if(typeof e=="string")l=5;else e:switch(e){case xn:return en(n.children,i,o,t);case pa:l=8,i|=8;break;case vl:return e=Be(12,n,t,i|2),e.elementType=vl,e.lanes=o,e;case xl:return e=Be(13,n,t,i),e.elementType=xl,e.lanes=o,e;case wl:return e=Be(19,n,t,i),e.elementType=wl,e.lanes=o,e;case lc:return ho(n,i,o,t);default:if(typeof e=="object"&&e!==null)switch(e.$$typeof){case ic:l=10;break e;case oc:l=9;break e;case fa:l=11;break e;case ma:l=14;break e;case Ct:l=16,r=null;break e}throw Error(E(130,e==null?e:typeof e,""))}return t=Be(l,n,t,i),t.elementType=e,t.type=r,t.lanes=o,t}function en(e,t,n,r){return e=Be(7,e,r,t),e.lanes=n,e}function ho(e,t,n,r){return e=Be(22,e,r,t),e.elementType=lc,e.lanes=n,e.stateNode={isHidden:!1},e}function gl(e,t,n){return e=Be(6,e,null,t),e.lanes=n,e}function hl(e,t,n){return t=Be(4,e.children!==null?e.children:[],e.key,t),t.lanes=n,t.stateNode={containerInfo:e.containerInfo,pendingChildren:null,implementation:e.implementation},t}function rg(e,t,n,r,i){this.tag=t,this.containerInfo=e,this.finishedWork=this.pingCache=this.current=this.pendingChildren=null,this.timeoutHandle=-1,this.callbackNode=this.pendingContext=this.context=null,this.callbackPriority=0,this.eventTimes=Jo(0),this.expirationTimes=Jo(-1),this.entangledLanes=this.finishedLanes=this.mutableReadLanes=this.expiredLanes=this.pingedLanes=this.suspendedLanes=this.pendingLanes=0,this.entanglements=Jo(0),this.identifierPrefix=r,this.onRecoverableError=i,this.mutableSourceEagerHydrationData=null}function Ka(e,t,n,r,i,o,l,a,s){return e=new rg(e,t,n,a,s),t===1?(t=1,o===!0&&(t|=8)):t=0,o=Be(3,null,null,t),e.current=o,o.stateNode=e,o.memoizedState={element:r,isDehydrated:n,cache:null,transitions:null,pendingSuspenseBoundaries:null},Ma(o),e}function ig(e,t,n){var r=3<arguments.length&&arguments[3]!==void 0?arguments[3]:null;return{$$typeof:vn,key:r==null?null:""+r,children:e,containerInfo:t,implementation:n}}function Xd(e){if(!e)return Vt;e=e._reactInternals;e:{if(sn(e)!==e||e.tag!==1)throw Error(E(170));var t=e;do{switch(t.tag){case 3:t=t.stateNode.context;break e;case 1:if(Re(t.type)){t=t.stateNode.__reactInternalMemoizedMergedChildContext;break e}}t=t.return}while(t!==null);throw Error(E(171))}if(e.tag===1){var n=e.type;if(Re(n))return Xc(e,n,t)}return t}function Zd(e,t,n,r,i,o,l,a,s){return e=Ka(n,r,!0,e,i,o,l,a,s),e.context=Xd(null),n=e.current,r=Ce(),i=Dt(n),o=gt(r,i),o.callback=t??null,At(n,o,i),e.current.lanes=i,Ur(e,i,r),Me(e,r),e}function yo(e,t,n,r){var i=t.current,o=Ce(),l=Dt(i);return n=Xd(n),t.context===null?t.context=n:t.pendingContext=n,t=gt(o,l),t.payload={element:e},r=r===void 0?null:r,r!==null&&(t.callback=r),e=At(i,t,l),e!==null&&(tt(e,i,l,o),Ti(e,i,l)),l}function io(e){if(e=e.current,!e.child)return null;switch(e.child.tag){case 5:return e.child.stateNode;default:return e.child.stateNode}}function tc(e,t){if(e=e.memoizedState,e!==null&&e.dehydrated!==null){var n=e.retryLane;e.retryLane=n!==0&&n<t?n:t}}function Ga(e,t){tc(e,t),(e=e.alternate)&&tc(e,t)}function og(){return null}var Jd=typeof reportError=="function"?reportError:function(e){console.error(e)};function Xa(e){this._internalRoot=e}vo.prototype.render=Xa.prototype.render=function(e){var t=this._internalRoot;if(t===null)throw Error(E(409));yo(e,t,null,null)};vo.prototype.unmount=Xa.prototype.unmount=function(){var e=this._internalRoot;if(e!==null){this._internalRoot=null;var t=e.containerInfo;ln(function(){yo(null,e,null,null)}),t[yt]=null}};function vo(e){this._internalRoot=e}vo.prototype.unstable_scheduleHydration=function(e){if(e){var t=Lc();e={blockedOn:null,target:e,priority:t};for(var n=0;n<Tt.length&&t!==0&&t<Tt[n].priority;n++);Tt.splice(n,0,e),n===0&&Mc(e)}};function Za(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11)}function xo(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11&&(e.nodeType!==8||e.nodeValue!==" react-mount-point-unstable "))}function nc(){}function lg(e,t,n,r,i){if(i){if(typeof r=="function"){var o=r;r=function(){var p=io(l);o.call(p)}}var l=Zd(t,r,e,0,null,!1,!1,"",nc);return e._reactRootContainer=l,e[yt]=l.current,Lr(e.nodeType===8?e.parentNode:e),ln(),l}for(;i=e.lastChild;)e.removeChild(i);if(typeof r=="function"){var a=r;r=function(){var p=io(s);a.call(p)}}var s=Ka(e,0,!1,null,null,!1,!1,"",nc);return e._reactRootContainer=s,e[yt]=s.current,Lr(e.nodeType===8?e.parentNode:e),ln(function(){yo(t,s,n,r)}),s}function wo(e,t,n,r,i){var o=n._reactRootContainer;if(o){var l=o;if(typeof i=="function"){var a=i;i=function(){var s=io(l);a.call(s)}}yo(t,l,e,i)}else l=lg(n,t,e,i,r);return io(l)}Tc=function(e){switch(e.tag){case 3:var t=e.stateNode;if(t.current.memoizedState.isDehydrated){var n=dr(t.pendingLanes);n!==0&&(ya(t,n|1),Me(t,re()),!(V&6)&&(Hn=re()+500,Bt()))}break;case 13:ln(function(){var r=vt(e,1);if(r!==null){var i=Ce();tt(r,e,1,i)}}),Ga(e,1)}};va=function(e){if(e.tag===13){var t=vt(e,134217728);if(t!==null){var n=Ce();tt(t,e,134217728,n)}Ga(e,134217728)}};Nc=function(e){if(e.tag===13){var t=Dt(e),n=vt(e,t);if(n!==null){var r=Ce();tt(n,e,t,r)}Ga(e,t)}};Lc=function(){return $};Rc=function(e,t){var n=$;try{return $=e,t()}finally{$=n}};Ll=function(e,t,n){switch(t){case"input":if(_l(e,n),t=n.name,n.type==="radio"&&t!=null){for(n=e;n.parentNode;)n=n.parentNode;for(n=n.querySelectorAll("input[name="+JSON.stringify(""+t)+'][type="radio"]'),t=0;t<n.length;t++){var r=n[t];if(r!==e&&r.form===e.form){var i=uo(r);if(!i)throw Error(E(90));sc(r),_l(r,i)}}}break;case"textarea":cc(e,n);break;case"select":t=n.value,t!=null&&Ln(e,!!n.multiple,t,!1)}};yc=Wa;vc=ln;var ag={usingClientEntryPoint:!1,Events:[Vr,_n,uo,gc,hc,Wa]},ar={findFiberByHostInstance:Gt,bundleType:0,version:"18.3.1",rendererPackageName:"react-dom"},sg={bundleType:ar.bundleType,version:ar.version,rendererPackageName:ar.rendererPackageName,rendererConfig:ar.rendererConfig,overrideHookState:null,overrideHookStateDeletePath:null,overrideHookStateRenamePath:null,overrideProps:null,overridePropsDeletePath:null,overridePropsRenamePath:null,setErrorHandler:null,setSuspenseHandler:null,scheduleUpdate:null,currentDispatcherRef:wt.ReactCurrentDispatcher,findHostInstanceByFiber:function(e){return e=kc(e),e===null?null:e.stateNode},findFiberByHostInstance:ar.findFiberByHostInstance||og,findHostInstancesForRefresh:null,scheduleRefresh:null,scheduleRoot:null,setRefreshHandler:null,getCurrentFiber:null,reconcilerVersion:"18.3.1-next-f1338f8080-20240426"};if(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__<"u"&&(sr=__REACT_DEVTOOLS_GLOBAL_HOOK__,!sr.isDisabled&&sr.supportsFiber))try{oo=sr.inject(sg),at=sr}catch{}var sr;De.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=ag;De.createPortal=function(e,t){var n=2<arguments.length&&arguments[2]!==void 0?arguments[2]:null;if(!Za(t))throw Error(E(200));return ig(e,t,null,n)};De.createRoot=function(e,t){if(!Za(e))throw Error(E(299));var n=!1,r="",i=Jd;return t!=null&&(t.unstable_strictMode===!0&&(n=!0),t.identifierPrefix!==void 0&&(r=t.identifierPrefix),t.onRecoverableError!==void 0&&(i=t.onRecoverableError)),t=Ka(e,1,!1,null,null,n,!1,r,i),e[yt]=t.current,Lr(e.nodeType===8?e.parentNode:e),new Xa(t)};De.findDOMNode=function(e){if(e==null)return null;if(e.nodeType===1)return e;var t=e._reactInternals;if(t===void 0)throw typeof e.render=="function"?Error(E(188)):(e=Object.keys(e).join(","),Error(E(268,e)));return e=kc(t),e=e===null?null:e.stateNode,e};De.flushSync=function(e){return ln(e)};De.hydrate=function(e,t,n){if(!xo(t))throw Error(E(200));return wo(null,e,t,!0,n)};De.hydrateRoot=function(e,t,n){if(!Za(e))throw Error(E(405));var r=n!=null&&n.hydratedSources||null,i=!1,o="",l=Jd;if(n!=null&&(n.unstable_strictMode===!0&&(i=!0),n.identifierPrefix!==void 0&&(o=n.identifierPrefix),n.onRecoverableError!==void 0&&(l=n.onRecoverableError)),t=Zd(t,null,e,1,n??null,i,!1,o,l),e[yt]=t.current,Lr(e),r)for(e=0;e<r.length;e++)n=r[e],i=n._getVersion,i=i(n._source),t.mutableSourceEagerHydrationData==null?t.mutableSourceEagerHydrationData=[n,i]:t.mutableSourceEagerHydrationData.push(n,i);return new vo(t)};De.render=function(e,t,n){if(!xo(t))throw Error(E(200));return wo(null,e,t,!1,n)};De.unmountComponentAtNode=function(e){if(!xo(e))throw Error(E(40));return e._reactRootContainer?(ln(function(){wo(null,null,e,!1,function(){e._reactRootContainer=null,e[yt]=null})}),!0):!1};De.unstable_batchedUpdates=Wa;De.unstable_renderSubtreeIntoContainer=function(e,t,n,r){if(!xo(n))throw Error(E(200));if(e==null||e._reactInternals===void 0)throw Error(E(38));return wo(e,t,n,!1,r)};De.version="18.3.1-next-f1338f8080-20240426"});var rp=ct((Cg,np)=>{"use strict";function tp(){if(!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__>"u"||typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE!="function"))try{__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(tp)}catch(e){console.error(e)}}tp(),np.exports=ep()});var op=ct(Ja=>{"use strict";var ip=rp();Ja.createRoot=ip.createRoot,Ja.hydrateRoot=ip.hydrateRoot;var Pg});var ap=ct(ko=>{"use strict";var ug=ei(),cg=Symbol.for("react.element"),dg=Symbol.for("react.fragment"),pg=Object.prototype.hasOwnProperty,fg=ug.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentOwner,mg={key:!0,ref:!0,__self:!0,__source:!0};function lp(e,t,n){var r,i={},o=null,l=null;n!==void 0&&(o=""+n),t.key!==void 0&&(o=""+t.key),t.ref!==void 0&&(l=t.ref);for(r in t)pg.call(t,r)&&!mg.hasOwnProperty(r)&&(i[r]=t[r]);if(e&&e.defaultProps)for(r in t=e.defaultProps,t)i[r]===void 0&&(i[r]=t[r]);return{$$typeof:cg,type:e,key:o,ref:l,props:i,_owner:fg.current}}ko.Fragment=dg;ko.jsx=lp;ko.jsxs=lp});var es=ct((Lg,sp)=>{"use strict";sp.exports=ap()});var So=Gr(ei()),dp=Gr(op()),ns=Gr(es());function ts(e){let t={amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0",times:"\xD7",ndash:"\u2013",mdash:"\u2014",hellip:"\u2026",copy:"\xA9",reg:"\xAE",bull:"\u2022",middot:"\xB7",rarr:"\u2192",larr:"\u2190",uarr:"\u2191",darr:"\u2193",hearts:"\u2665",star:"\u2606",check:"\u2713"};return String(e).replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]+);/gi,(n,r)=>{var i;if(r[0]==="#"){let o=((i=r[1])==null?void 0:i.toLowerCase())==="x"?parseInt(r.slice(2),16):parseInt(r.slice(1),10);return o>0&&o<=1114111?String.fromCodePoint(o):"\uFFFD"}return t[r]??n})}function cp(e,t){let n=String(t??""),r=e.ownerDocument||document,i="http://www.w3.org/1999/xhtml",o="http://www.w3.org/2000/svg",l="http://www.w3.org/1998/Math/MathML",a=[e],s=new Set(["area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"]),p=0,x=h=>{h&&a[a.length-1].appendChild(r.createTextNode(ts(h)))};for(;p<n.length;){let h=n.indexOf("<",p);if(h<0){x(n.slice(p));break}if(x(n.slice(p,h)),n.startsWith("<!--",h)){let A=n.indexOf("-->",h+4);p=A<0?n.length:A+3;continue}let m=h+1,k="";for(;m<n.length;m++){let A=n[m];if(k)A===k&&(k="");else if(A==='"'||A==="'")k=A;else if(A===">")break}if(m>=n.length){x(n.slice(h));break}let _=n.slice(h+1,m);if(p=m+1,/^\s*[!?]/.test(_))continue;let w=_.match(/^\s*\/\s*([\w:-]+)/);if(w){let A=w[1].toLowerCase();for(let O=a.length-1;O>0;O--)if(a[O].localName.toLowerCase()===A){a.length=O;break}continue}let T=_.match(/^\s*([A-Za-z][\w:-]*)/);if(!T){x(n.slice(h,m+1));continue}let c=T[1],u=c.toLowerCase(),f=a[a.length-1],y=f.namespaceURI||i;f.localName==="foreignObject"&&(y=i),u==="svg"?y=o:u==="math"&&(y=l);let S=y===i?r.createElement(u):r.createElementNS(y,c),N=_.slice(T[0].length).replace(/\/\s*$/,""),R=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,P;for(;P=R.exec(N);){let A=P[1],O=ts(P[2]??P[3]??P[4]??"");A.startsWith("xlink:")?S.setAttributeNS("http://www.w3.org/1999/xlink",A,O):S.setAttribute(A,O)}if(f.appendChild(S),u==="style"||u==="script"||u==="textarea"){let A=n.toLowerCase().indexOf("</"+u,p);if(A>=0){S.textContent=u==="textarea"?ts(n.slice(p,A)):n.slice(p,A);let O=n.indexOf(">",A);p=O<0?n.length:O+1;continue}}!s.has(u)&&!/\/\s*$/.test(_)&&a.push(S)}return e}function Wn(e,t){return e.replaceChildren(),cp(e,t),t}var gg=`/* style.css */
@font-face{
font-family:Fredoka;src:url('assets/fonts/Fredoka.ttf') format('truetype');font-weight:300 700;font-display:swap}

:root{
color-scheme:light;--paper:#7ea9b9;--ink:#10364e;--muted:#315b6d;--accent:#f7d56b;--body:Fredoka,-apple-system,BlinkMacSystemFont,"Helvetica Neue","PingFang SC","Microsoft YaHei",sans-serif}

*{
box-sizing:border-box}
html,body{
margin:0;min-width:280px;width:100%;height:100%;background:var(--paper)}
body{
font-family:var(--body);color:var(--ink);-webkit-tap-highlight-color:transparent}
button{
font:inherit;cursor:pointer;touch-action:manipulation;user-select:none;transition:transform .13s,box-shadow .13s,background .13s}
button:disabled{
cursor:default;opacity:.46}
button:focus-visible{
outline:3px solid #ffefb5;outline-offset:5px}
#app{
height:100svh;height:100dvh;display:flex;align-items:center;justify-content:center;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);opacity:0;transition:opacity .18s}
#app.ready{
opacity:1}
.screen{
width:100%;max-width:390px;height:100%;max-height:720px;min-height:0;padding:30px 40px 50px;display:grid;justify-items:center;gap:12px;position:relative}
.screen h1{
font-size:26px;line-height:1.2;font-weight:600;letter-spacing:-.35px;margin:0;text-align:center;max-width:290px}
.home{
grid-template-rows:auto minmax(0,1fr) auto}
.hero{
width:100%;height:100%;min-height:0;display:flex;align-items:center;justify-content:center}
.hearing-mark{
position:relative;width:154px;height:166px;flex:none;transform-origin:44% 55%}
.ear-art{
position:absolute;width:104px;height:166px;left:4px;top:0;overflow:visible}
.sound-waves{
position:absolute;width:52px;height:94px;right:0;top:40px;overflow:visible;stroke:#fff0bd;stroke-width:8;stroke-linecap:round}
.sound-waves path{
transform-origin:left center}
.home .wave-outer{
animation:home-wave 3.6s ease-in-out infinite}
.home-footer{
width:100%;display:grid;gap:13px}
.instruction{
font-size:13px;line-height:18px;text-align:center;color:var(--muted);margin:0}
.primary,.secondary{
min-height:56px;width:100%;border-radius:24px;font-weight:600;font-size:20px;line-height:1.2;border:0;display:flex;align-items:center;justify-content:center;gap:10px;padding:14px 12px;flex-shrink:0}
.primary{
color:var(--ink);background:var(--accent);box-shadow:0 5px 0 #d4ab43}
.primary:hover:not(:disabled){
background:#ffdd73}
.primary:active:not(:disabled){
transform:translateY(4px);box-shadow:0 1px 0 #d4ab43}
.secondary{
color:var(--ink);background:#a8c8d1;box-shadow:0 4px 0 #6393a5}
.secondary:active:not(:disabled){
transform:translateY(3px);box-shadow:0 1px 0 #6393a5}
.icon-button{
width:40px;height:40px;display:grid;place-items:center;background:transparent;border:0;color:var(--ink);border-radius:50%;padding:8px}
.icon-button:hover{
background:#ffffff16}
.icon-button:active{
transform:scale(.9)}
.icon-button svg,.primary svg{
width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round}
.screen-header{
display:flex;justify-content:space-between;width:calc(100% + 20px);height:40px}
.playing{
grid-template-rows:40px minmax(0,1fr) auto;gap:0}
.listen-scene{
min-height:0;width:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:24px;padding:6px 0}
.listen-scene .hero{
height:auto;flex:0 1 166px}
.playing:not(.paused) .ear-art{
animation:ear-listen var(--pulse-duration,2.4s) ease-in-out infinite}
.playing:not(.paused) .wave-inner{
animation:listen-wave var(--pulse-duration,2.4s) ease-in-out infinite}
.playing:not(.paused) .wave-outer{
animation:listen-wave var(--pulse-duration,2.4s) ease-in-out .35s infinite}
.playing.paused .sound-waves{
opacity:.2}
.playing.paused .ear-art{
opacity:.7;filter:saturate(.6)}
.playing.paused .readout{
opacity:.66}
.readout{
display:flex;align-items:baseline;justify-content:center;gap:7px;max-width:100%;font-size:60px;font-weight:600;line-height:1.1;letter-spacing:-1px;font-variant-numeric:tabular-nums;white-space:nowrap}
.readout small{
font-size:27px;font-weight:500;letter-spacing:0}
.play-footer{
width:100%}
.state-message{
font-size:14px;line-height:18px;text-align:center;color:var(--ink);margin:0 0 12px}
.state-message:empty{
display:none}
.actions{
display:grid;gap:12px;width:100%}
.playing.at-limit .listen-scene{
gap:16px}
.playing.at-limit .hearing-mark{
transform:scale(.9)}
.playing.at-limit .hero{
flex-basis:145px}
.avatar{
width:34px;height:34px;flex:none;display:grid;place-items:center;overflow:hidden;border-radius:50%;background:#f7d56b;color:var(--ink)}
.avatar img{
width:100%;height:100%;object-fit:cover}
.avatar svg{
width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.result{
grid-template-rows:auto minmax(0,1fr) auto auto;gap:18px;animation:result-in .28s ease-out both}
.result-profile{
display:flex;align-items:center;justify-content:center;gap:10px;max-width:100%;min-height:34px}
.profile-name{
font-size:15px;line-height:1.35;font-weight:400;white-space:pre-wrap;overflow-wrap:anywhere;min-width:0}
.result-measure{
width:100%;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}
.result h1.eyebrow{
font-size:15px;color:var(--muted);font-weight:400;letter-spacing:0;line-height:1.4}
.score{
display:flex;align-items:baseline;justify-content:center;gap:8px;font-size:112px;line-height:1.05;font-weight:600;letter-spacing:-3px;font-variant-numeric:tabular-nums;margin:18px 0}
.score small{
font-size:23px;font-weight:400;letter-spacing:0}
.result-frequency{
font-size:15px;line-height:1.4;color:var(--muted);margin:0}
.result-frequency span{
margin:0 3px}
.result-detail{
width:100%;display:flex;align-items:center;flex-direction:column;padding:0 0 8px}
.result-kind{
font-size:20px;line-height:1.3;font-weight:500;letter-spacing:0;max-width:100%;margin:0 0 8px;text-align:center}
.result-note{
font-size:12px;color:var(--muted);line-height:1.4;margin:0}
.result .actions{
grid-template-columns:1fr 1fr;gap:12px}
.result .primary,.result .secondary{
font-size:16px;padding:13px 8px;min-height:52px;border-radius:20px}
.result .primary svg{
width:18px;height:18px}
#toast{
position:fixed;bottom:max(18px,env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);width:max-content;max-width:calc(100vw - 40px);border:0;border-radius:16px;background:#29272bee;color:#fff;font:500 14px/1.35 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;letter-spacing:0;text-align:center;padding:8px 14px;box-shadow:0 3px 12px #0002;z-index:20;pointer-events:none;opacity:0;transition:opacity .2s;filter:none}
#toast.visible{
opacity:1}
[hidden]{
display:none!important}
@keyframes home-wave{
0%,100%{
opacity:.5}
50%{
opacity:1}
}
@keyframes ear-listen{
0%,100%{
transform:rotate(-1deg)}
50%{
transform:rotate(1deg)}
}
@keyframes listen-wave{
0%,100%{
opacity:.32;transform:translateX(-1px)}
50%{
opacity:1;transform:translateX(2px)}
}
@keyframes result-in{
from{
opacity:0;transform:translateY(8px)}
to{
opacity:1;transform:translateY(0)}
}
@media(max-width:350px){
.screen{
padding-left:30px;padding-right:30px}
.screen h1{
font-size:24px}
.readout{
font-size:54px}
.readout small{
font-size:23px}
.score{
font-size:102px}
.result-kind{
font-size:18px}
.result .primary,.result .secondary{
font-size:15px}
}
@media(max-height:560px){
.screen{
padding-top:24px;padding-bottom:34px;gap:10px}
.playing{
gap:0}
.listen-scene{
gap:16px}
.hearing-mark{
transform:scale(.9)}
.listen-scene .hero{
flex-basis:150px}
.result{
gap:12px}
.score{
font-size:98px;margin:12px 0}
.result-detail{
padding-bottom:3px}
}
@media(max-height:480px){
.screen{
padding-top:16px;padding-bottom:25px;gap:8px}
.screen h1{
font-size:24px;max-width:100%;line-height:1.2}
.home-footer{
gap:10px}
.primary,.secondary{
min-height:48px;padding-top:11px;padding-bottom:11px;font-size:18px;border-radius:20px}
.playing{
grid-template-rows:36px minmax(0,1fr) auto;gap:0}
.screen-header,.icon-button{
height:36px}
.icon-button{
width:36px;padding:7px}
.readout{
font-size:50px;line-height:1.1}
.readout small{
font-size:23px}
.listen-scene{
gap:10px;padding:0}
.listen-scene .hero{
flex-basis:138px}
.hearing-mark{
transform:scale(.8)}
.state-message{
font-size:13px;line-height:17px;margin:0 0 8px}
.actions{
gap:10px}
.playing.at-limit .listen-scene{
gap:4px}
.playing.at-limit .hero{
flex-basis:110px}
.playing.at-limit .hearing-mark{
transform:scale(.62)}
.result{
gap:9px}
.score{
font-size:86px;margin:9px 0}
.result h1.eyebrow,.result-frequency{
font-size:14px}
.result-kind{
font-size:18px;margin-bottom:5px}
.profile-name{
font-size:14px}
.result .primary,.result .secondary{
font-size:15px;min-height:48px}
}
@media(max-height:380px){
.screen{
padding-top:12px;padding-bottom:20px;gap:6px}
.home .hearing-mark{
transform:scale(.65)}
.listen-scene{
gap:0}
.listen-scene .hero{
flex-basis:105px}
.hearing-mark{
transform:scale(.62)}
.playing.at-limit .hero{
flex-basis:66px}
.playing.at-limit .hearing-mark{
transform:scale(.45)}
.readout{
font-size:44px}
.result .score{
font-size:72px;margin:6px 0}
.result-profile{
min-height:28px}
.avatar{
width:28px;height:28px}
.result-kind{
font-size:16px}
}
@media(prefers-reduced-motion:reduce){
*,*::before,*::after{
animation:none!important;transition:none!important}
}

/* Host names keep their complete source value and export text; the game header uses two lines. */
.profile-name{
display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;max-height:2.7em}


/* Standby is visual only. Audio still needs \u8074\u3044\u3066\u307F\u308B / Resume. */
.feed-demo{
display:none;position:fixed;inset:0;background:var(--paper);pointer-events:none}

#app.host-feed{
visibility:hidden}

#app.host-feed~.feed-demo{
display:block}

.feed-demo h1{
position:absolute;top:16%;left:30px;right:60px;margin:0;text-align:center;font-size:26px;font-weight:600;line-height:1.2}

.feed-demo .hero{
position:absolute;left:30px;right:70px;top:32%;width:auto;height:35%}

.feed-demo .ear-art{
animation:standby-ear 3.4s ease-in-out infinite}

.feed-demo .wave-inner{
animation:listen-wave 3.4s ease-in-out infinite}

.feed-demo .wave-outer{
animation:listen-wave 3.4s ease-in-out .4s infinite}

@keyframes standby-ear{
0%,100%{
transform:rotate(-2deg) translateY(2px)}
50%{
transform:rotate(2deg) translateY(-2px)}
}

@media(prefers-reduced-motion:reduce){
.feed-demo *{
animation:none!important}
}


/* collage.css */
/* 08b V4-r5 collage: presentation only; main/audio/profile/host state stay intact. */
:root{
--paper:#b7a5e3;--ink:#202020;--muted:#3f354e;--accent:#badcee;--body:"Helvetica Neue",Arial,"PingFang SC","Microsoft YaHei",sans-serif}

html,body{
background:var(--paper)}

/* R14: the background paper carries the common print screen, behind all UI.
   One diagonal ink lattice; no rotated CMYK overlays or full-screen filter. */
body::before,.feed-demo::before{
content:"";position:fixed;inset:0;pointer-events:none;background-image:radial-gradient(circle at 1.5px 1.5px,rgba(86,63,120,.22) .48px,rgba(86,63,120,.1) .62px,transparent .8px),radial-gradient(circle at 4.5px 4.5px,rgba(86,63,120,.22) .48px,rgba(86,63,120,.1) .62px,transparent .8px),url("assets/paper-grain.svg");background-size:6px 6px,6px 6px,280px 280px;background-repeat:repeat;opacity:.5;z-index:0}

#app{
position:relative;z-index:1}

.screen{
padding:34px 36px 50px;max-height:720px;gap:16px;grid-template-columns:minmax(0,1fr)}

.hero,.listen-scene,.home-footer,.play-footer{
min-width:0}

.screen h1,.feed-demo h1{
font-family:var(--body);font-size:24px;line-height:1.18;font-weight:700;letter-spacing:-.7px;background:#fffdf7;padding:12px 15px;box-shadow:1px 2px 0 #30203d24;transform:rotate(-3deg);max-width:100%}

.home h1{
margin-top:8px;width:max-content;max-width:100%}

.home{
grid-template-rows:auto minmax(0,1fr) auto;gap:18px}

.hero{
position:relative;isolation:isolate}

.hearing-mark{
width:280px;height:270px;transform-origin:center;max-width:100%}

.hearing-mark::before{
content:"";position:absolute;width:150px;height:208px;left:54px;top:30px;background:#f6bed1;transform:rotate(11deg);clip-path:polygon(1% 1%,28% 0,54% 1%,77% 0,99% 1%,100% 24%,99% 49%,100% 75%,99% 100%,75% 99%,49% 100%,24% 99%,0 100%,1% 70%,0 40%);box-shadow:2px 2px 0 #28202b15}

.ear-art{
width:270px;height:270px;left:-12px;top:0;background:url("assets/ear-collage.webp") center/contain no-repeat;filter:drop-shadow(1px 2px 0 #30203d28)}

.ear-art image{
visibility:hidden}

.sound-waves{
width:58px;height:96px;right:5px;top:82px;stroke:#202020;stroke-width:4.7;filter:drop-shadow(2px 1px 0 #fffdf7)}

.home-footer{
gap:19px;justify-items:center}

.instruction{
background:#fffdf7;color:var(--ink);font-size:18px;line-height:24px;padding:5px 12px;transform:rotate(2deg);box-shadow:1px 2px 0 #30203d1a}

.primary,.secondary{
border-radius:1px;border:1px solid #25212a;min-height:56px;font-size:18px;line-height:1.25;font-weight:700;letter-spacing:-.25px;padding:14px 12px;box-shadow:3px 3px 0 #24202a;transform:rotate(-1deg);position:relative}

.primary{
background:var(--accent);color:var(--ink)}

.primary:hover:not(:disabled){
background:#c9e7f5}

.secondary{
background:#fffdf7;color:var(--ink);transform:rotate(1deg)}

.secondary:hover:not(:disabled){
background:#fff}

.primary:active:not(:disabled),.secondary:active:not(:disabled){
transform:translate(2px,2px);box-shadow:1px 1px 0 #24202a}

button:focus-visible{
outline:3px solid #fffdf7;outline-offset:5px}

button:disabled{
opacity:.5}

.primary svg,.icon-button svg{
stroke-width:2}

.playing{
grid-template-rows:44px minmax(0,1fr) auto;gap:0}

.screen-header{
width:100%;height:44px;position:relative;z-index:2}

.icon-button{
width:44px;height:44px;border-radius:0;background:#fffdf7;border:1px solid #25212a;box-shadow:2px 2px 0 #24202a;padding:10px;transform:rotate(-3deg)}

.icon-button:last-child{
transform:rotate(3deg);background:#badcee}

.icon-button:hover{
background:#e3edf3}
.icon-button:active{
transform:translate(1px,1px);box-shadow:1px 1px 0 #24202a}

.listen-scene{
gap:12px;padding:12px 0 20px}

.listen-scene .hero{
flex:0 1 232px;width:100%;min-height:0}

.listen-scene .hearing-mark{
transform:scale(.84)}

.readout{
font-size:52px;font-weight:700;line-height:1.12;letter-spacing:-2px;gap:7px;background:#badcee;border:1px solid #25212a;padding:8px 14px;box-shadow:2px 2px 0 #30203d38;transform:rotate(-2deg)}

.readout small{
font-size:22px;font-weight:500;letter-spacing:-.2px}

.play-footer{
position:relative;z-index:2}

.state-message{
font-size:16px;line-height:21px;background:#fffdf7;width:fit-content;max-width:100%;margin:0 auto 14px;padding:5px 11px;transform:rotate(1.5deg);color:var(--ink)}

.actions{
gap:14px}

.playing.paused .ear-art{
filter:grayscale(1) drop-shadow(1px 2px 0 #30203d28);opacity:.7}

.playing.at-limit .listen-scene{
gap:8px;padding:5px 0 16px}

.playing.at-limit .hero{
flex-basis:162px}

.playing.at-limit .hearing-mark{
transform:scale(.63)}

.playing.at-limit .readout{
font-size:46px;padding:6px 14px}

.result{
gap:18px;grid-template-rows:auto minmax(0,1fr) auto auto}

.result-profile{
background:#fffdf7;padding:7px 14px 7px 8px;border:1px solid #25212a;transform:rotate(-2deg);gap:10px;max-width:100%;box-shadow:2px 2px 0 #30203d22}

.avatar{
background:#f6bed1;width:34px;height:34px}

.profile-name{
font-size:16px;font-weight:500;line-height:1.3;max-height:2.6em}

.result-measure{
position:relative;isolation:isolate;padding:12px 0}

.result-measure::before{
content:"";position:absolute;z-index:-1;inset:2% 8% 0;background:url("assets/ear-collage.webp") left center/auto 100% no-repeat;opacity:1;transform:rotate(-12deg)}

.result h1.eyebrow{
font-size:18px;font-weight:600;color:var(--ink);padding:8px 16px;letter-spacing:-.3px;transform:rotate(2deg);margin:0 0 2px;line-height:1.25}

.score{
font-size:90px;line-height:1;letter-spacing:-5px;font-weight:700;margin:13px 0 18px;gap:0;transform:rotate(-3deg);align-items:center}

.score>span{
background:#badcee;border:1px solid #25212a;padding:7px 16px 8px 10px;box-shadow:2px 2px 0 #30203d3b}

.score small{
font-size:22px;line-height:1;letter-spacing:-.5px;background:#fffdf7;padding:8px;margin:36px 0 0 -3px;transform:rotate(7deg);border:1px solid #25212a}

.result-frequency{
font-size:16px;color:var(--ink);line-height:1.4;background:#fffdf7;padding:8px 12px;transform:rotate(1deg);max-width:100%}

.result-detail{
padding:0;gap:10px}

.result-kind{
font-size:18px;line-height:1.3;font-weight:700;background:#f6bed1;border:1px solid #25212a;padding:10px 12px;transform:rotate(-1.5deg);margin:0;width:100%;box-shadow:2px 2px 0 #30203d28}

.result-note{
font-size:14px;line-height:1.4;color:var(--ink);background:#fffdf7;padding:3px 10px;transform:rotate(1deg)}

.result .actions{
gap:14px}

.result .primary,.result .secondary{
border-radius:0;min-height:52px;font-size:16px;padding:12px 7px}


.feed-demo{
z-index:2;isolation:isolate}

.feed-demo h1{
top:16%;left:35px;right:60px;text-align:center;font-size:24px;transform:rotate(-3deg);z-index:1}

.feed-demo .hero{
left:30px;right:60px;top:32%;height:35%;z-index:1}

.feed-demo .hearing-mark{
transform:scale(.88)}

@media(max-width:350px){
.screen{
padding-left:30px;padding-right:30px}
.screen h1,.feed-demo h1{
font-size:24px}
.home .hearing-mark{
transform:scale(.88)}
.readout{
font-size:46px}
.result .score{
font-size:82px}
.result-kind{
font-size:18px}
.result .primary,.result .secondary{
font-size:15px}
.result-frequency{
font-size:15px}
}

@media(max-height:560px){
.screen{
padding-top:30px;padding-bottom:40px;gap:12px}
.home-footer{
gap:14px}
.home .hearing-mark{
transform:scale(.78)}
.playing{
gap:0}
.listen-scene{
gap:8px;padding:4px 0 14px}
.listen-scene .hero{
flex-basis:174px}
.listen-scene .hearing-mark{
transform:scale(.65)}
.readout{
font-size:46px}
.playing.at-limit .hero{
flex-basis:124px}
.playing.at-limit .hearing-mark{
transform:scale(.48)}
.playing.at-limit .readout{
font-size:40px}
.result .score{
font-size:78px;margin:8px 0 12px}
.result{
gap:12px}
.result-measure{
padding:6px 0}
.result-detail{
gap:8px}
.result h1.eyebrow{
font-size:17px}
.result-kind{
padding:8px 10px}
}

@media(max-height:480px){
.screen{
padding-top:22px;padding-bottom:34px;gap:10px}
.home h1{
margin-top:0}
.home-footer{
gap:12px}
.home .hearing-mark{
transform:scale(.62)}
.primary,.secondary{
min-height:48px;padding:10px 12px;font-size:17px}
.instruction{
font-size:16px;line-height:21px;padding:4px 10px}
.playing{
grid-template-rows:44px minmax(0,1fr) auto;gap:0}
.listen-scene{
gap:4px;padding:4px 0 12px}
.listen-scene .hero{
flex-basis:135px}
.listen-scene .hearing-mark{
transform:scale(.5)}
.readout{
font-size:40px;padding:5px 12px}
.readout small{
font-size:20px}
.state-message{
font-size:14px;line-height:18px;margin-bottom:10px;padding:3px 9px}
.actions{
gap:12px}
.playing.at-limit .hero{
flex-basis:80px}
.playing.at-limit .hearing-mark{
transform:scale(.3)}
.playing.at-limit .readout{
font-size:36px;padding:4px 12px}
.playing.at-limit .listen-scene{
gap:4px;padding:4px 0 10px}
.result{
gap:10px}
.result-profile{
padding-top:4px;padding-bottom:4px}
.result .score{
font-size:64px;margin:5px 0 9px}
.score small{
font-size:18px;margin-top:28px;padding:6px}
.result h1.eyebrow{
font-size:16px;padding:6px 12px}
.result-frequency{
font-size:14px;padding:5px 9px}
.result-kind{
font-size:16px;padding:6px 8px}
.result-note{
font-size:12px;padding:2px 8px}
.result .primary,.result .secondary{
min-height:48px;font-size:15px}
.result-detail{
gap:6px}
.result-measure{
padding:2px 0}
}

@media(prefers-reduced-motion:reduce){
*,*::before,*::after{
animation:none!important;transition:none!important}
}


/* fax.css */
/* R6: scanned fax-paper typography. Presentation only. */
@font-face{
font-family:Fax;src:url("assets/fonts/SpecialElite-Regular.woff2") format("woff2"),url("assets/fonts/SpecialElite-Regular.ttf") format("truetype");font-style:normal;font-weight:400;font-display:swap}

:root{
--body:Fax,"Courier New","PingFang SC","Microsoft YaHei",monospace;--ink:#232126}

body,button{
font-family:var(--body);font-weight:400;font-synthesis:none}

/* Real scanned strip, with the generated alpha used to retain its cut edge. */
:is(.home h1,.feed-demo h1,.instruction,.primary,.secondary,.icon-button,.readout,.state-message,.result-profile,.eyebrow,.score>span,.score small,.result-frequency,.result-kind,.result-note){
position:relative;isolation:isolate;background:none;border:0;box-shadow:none;filter:drop-shadow(1px 2px 1px #382b4535)}

:is(.home h1,.feed-demo h1,.instruction,.primary,.secondary,.icon-button,.readout,.state-message,.result-profile,.eyebrow,.score>span,.score small,.result-frequency,.result-kind,.result-note)::before{
content:"";position:absolute;inset:-2px -4px;z-index:-1;pointer-events:none;background:var(--slip,#fffdf8) url("assets/fax-paper-strip.webp") center/100% 145% no-repeat;background-blend-mode:multiply;mask:url("assets/fax-paper-strip.webp") center/100% 145% no-repeat;-webkit-mask:url("assets/fax-paper-strip.webp") center/100% 145% no-repeat}

.home h1,.feed-demo h1{
font-family:var(--body);font-size:24px;font-weight:400;letter-spacing:-.65px;line-height:1.14;max-width:258px;text-wrap:balance;padding:11px 12px 13px;transform:rotate(-4deg);--slip:#fbf5d7}

.home h1{
width:258px;margin-top:3px}

.home{
gap:14px}

.home-footer{
gap:20px}

.instruction{
font-size:18px;line-height:24px;padding:9px 16px 7px;letter-spacing:.1px;transform:rotate(2.3deg)}

.primary,.secondary{
font-family:var(--body);font-weight:400;font-size:19px;letter-spacing:.1px;min-height:56px;padding:16px 16px 12px;--slip:#c7e0ed;transform:rotate(-1.5deg);transition:transform .12s ease,filter .12s ease}

.secondary{
--slip:#fffdf8;transform:rotate(1.2deg)}

.primary:hover:not(:disabled),.secondary:hover:not(:disabled),.icon-button:hover{
background:none;filter:drop-shadow(1px 3px 2px #382b4540)}

.primary:active:not(:disabled),.secondary:active:not(:disabled),.icon-button:active{
background:none;box-shadow:none;transform:translateY(2px) rotate(-.3deg);filter:drop-shadow(0 1px 0 #382b4530)}

.primary svg{
width:21px;height:21px;stroke-width:1.7}

.icon-button{
--slip:#fffdf8;padding:11px;transform:rotate(-4deg)}

.icon-button:last-child{
--slip:#c7e0ed;background:none}

.icon-button::before{
inset:-1px -1px}

.hearing-mark::before{
background:#f6bed1 url("assets/fax-paper-strip.webp") center/100% 145%;background-blend-mode:multiply;clip-path:none;mask:url("assets/fax-paper-strip.webp") center/100% 145% no-repeat;-webkit-mask:url("assets/fax-paper-strip.webp") center/100% 145% no-repeat;width:157px;height:202px;transform:rotate(11deg)}

.readout{
--slip:#c7e0ed;font-family:var(--body);font-weight:400;font-size:50px;letter-spacing:-2px;padding:12px 18px 6px;line-height:1.1}

.readout small{
font-family:var(--body);font-size:21px;font-weight:400;letter-spacing:0}

.state-message{
font-size:16px;letter-spacing:0;padding:8px 15px 6px}

.result-profile{
padding:8px 16px 6px 10px;transform:rotate(-2deg)}

.profile-name{
font-family:var(--body);font-size:16px;font-weight:400;letter-spacing:0}

.result h1.eyebrow{
font-family:var(--body);font-size:18px;font-weight:400;letter-spacing:0;padding:10px 17px 7px;line-height:1.2}

.score{
font-family:var(--body);font-weight:400;font-size:86px;letter-spacing:-5px;gap:0;margin:13px 0 18px}

.score>span{
--slip:#c7e0ed;padding:15px 18px 1px 12px}

.score small{
font-family:var(--body);font-weight:400;font-size:22px;letter-spacing:0;padding:11px 11px 7px;margin-top:36px;transform:rotate(7deg)}

.result-frequency{
font-family:var(--body);font-size:16px;line-height:1.4;padding:10px 14px 6px;letter-spacing:-.4px}

.result-kind{
--slip:#f6bed1;font-family:var(--body);font-size:18px;font-weight:400;line-height:1.3;letter-spacing:-.25px;padding:13px 14px 9px}

.result-note{
font-size:14px;padding:6px 12px 3px}

.result .primary,.result .secondary{
font-size:16px;font-weight:400;padding:15px 9px 11px;min-height:52px;letter-spacing:-.3px}


.feed-demo h1{
position:absolute;max-width:none;left:40px;right:65px;top:15%;font-size:24px;padding:12px 20px}

@media(max-width:350px){
.home h1{
width:240px;max-width:100%}
.result-kind{
font-size:17px}
.result-frequency{
font-size:14px}
.result .primary,.result .secondary{
font-size:15px}
.readout{
font-size:44px}
.result .score{
font-size:78px}
}

@media(max-height:560px){
.home-footer{
gap:16px}
.result .score{
font-size:74px;margin:8px 0 12px}
.readout{
font-size:44px}
.result-kind{
padding-top:10px;padding-bottom:7px}
}

@media(max-height:480px){
.home h1{
font-size:24px;line-height:1.1;padding:9px 15px 10px}
.home-footer{
gap:13px}
.primary,.secondary{
min-height:48px;font-size:17px;padding:13px 13px 9px}
.instruction{
font-size:16px;line-height:21px;padding:7px 12px 5px}
.readout{
font-size:38px;padding:9px 15px 5px}
.state-message{
font-size:14px;padding:6px 10px 4px}
.result .score{
font-size:62px;margin:4px 0 8px}
.score>span{
padding:10px 14px 0 10px}
.score small{
font-size:18px;padding:9px 9px 5px;margin-top:26px}
.result h1.eyebrow{
font-size:16px;padding:8px 13px 5px}
.result-frequency{
font-size:14px;padding:7px 11px 4px}
.result-kind{
font-size:16px;padding:9px 12px 6px}
.result-note{
font-size:12px;padding:5px 10px 2px}
.result .primary,.result .secondary{
min-height:48px;font-size:15px;padding:13px 8px 9px}
}

/* One main result sheet: no image behind the score, no nested label boxes. */
.result{
gap:22px}

.result-profile{
align-self:start;padding:7px 18px 7px 10px}

.result-measure{
position:relative;isolation:isolate;max-width:292px;height:100%;max-height:280px;align-self:center;justify-self:center;padding:23px 14px 20px;transform:rotate(-1.4deg);filter:drop-shadow(1px 3px 1px #382b4530)}

.result-measure::before{
content:"";position:absolute;inset:-2px -2px;background:#fffdf8 url("assets/fax-paper-strip.webp") center/100% 145% no-repeat;background-blend-mode:multiply;mask:url("assets/fax-paper-strip.webp") center/100% 145% no-repeat;-webkit-mask:url("assets/fax-paper-strip.webp") center/100% 145% no-repeat;transform:none;opacity:1;z-index:-1}

.result :is(.eyebrow,.score>span,.score small,.result-frequency,.result-note){
background:none;border:0;box-shadow:none;filter:none;transform:none}

.result :is(.eyebrow,.score>span,.score small,.result-frequency,.result-note)::before{
display:none}

.result h1.eyebrow{
font-size:18px;line-height:1.25;padding:0;letter-spacing:.1px;margin:0}

.result .score{
font-family:var(--body);font-weight:400;font-size:88px;line-height:1;letter-spacing:-5px;margin:29px 0 20px;transform:none;gap:9px;align-items:baseline}

.result .score>span{
padding:0}

.result .score small{
font-size:22px;line-height:1;letter-spacing:0;margin:0;padding:0}

.result-frequency{
padding:15px 0 0;font-size:16px;letter-spacing:-.4px;line-height:1.3;width:100%;border-top:1px dashed #51475765!important}

.result-detail{
gap:16px;max-width:100%;justify-self:center}

.result-kind{
width:100%;padding:12px 12px 9px;transform:rotate(1.2deg);font-size:18px}

.result-note{
font-size:14px;line-height:1.4;padding:0;color:#342c40}

.result .actions{
gap:16px}

@media(max-width:350px){
.result .score{
font-size:80px}
.result-kind{
font-size:17px}
.result-frequency{
font-size:14px}
.result h1.eyebrow{
font-size:17px}
}

@media(max-height:560px){
.result{
gap:17px}
.result-measure{
padding:18px 12px 16px;max-height:248px}
.result .score{
font-size:78px;margin:22px 0 15px}
.result-detail{
gap:13px}
.result-frequency{
padding-top:12px}
}

@media(max-height:480px){
.result{
gap:13px}
.result-profile{
padding:4px 15px 4px 8px}
.result-measure{
padding:12px 10px 10px;max-height:200px}
.result h1.eyebrow{
font-size:16px}
.result .score{
font-size:62px;margin:15px 0 9px}
.result .score small{
font-size:19px}
.result-frequency{
font-size:14px;padding-top:9px}
.result-detail{
gap:9px}
.result-kind{
font-size:16px;padding:9px 9px 6px}
.result-note{
font-size:12px}
}





/* Final title refinement: retain the approved material, compress the printed line. */
.home h1,.feed-demo h1{
font-family:var(--body);font-size:24px;font-weight:400;letter-spacing:-1.05px;word-spacing:-2px;-webkit-text-stroke:.42px currentColor;paint-order:stroke fill;line-height:1.12;padding:10px 12px 11px}

.home h1{
width:242px;max-width:100%}

.feed-demo h1{
left:46px;right:71px}

@media(max-width:350px){
.home h1{
width:236px}
}


/* Authorized headline + ear composition refinement; result and controls retained. */
.home h1.printed-title,.feed-demo h1.printed-title{
color:transparent;-webkit-text-stroke:0;text-shadow:none;background:url("assets/title-print-collage.webp") center/contain no-repeat;filter:none;transform:rotate(-2deg);padding:0;width:274px;max-width:100%;height:102px;font-size:24px;line-height:1.15;overflow:hidden}

.home h1.printed-title::before,.feed-demo h1.printed-title::before{
display:none}

.home h1.printed-title{
margin:0;align-self:center}

.feed-demo h1.printed-title{
position:absolute;left:30px;right:auto;width:calc(100% - 90px);top:12%;height:20%}

.hearing-mark::before{
display:none}

.ear-art{
background-image:url("assets/ear-collage.webp");width:280px;height:280px;left:0;top:-5px;filter:drop-shadow(1px 2px 0 #30203d18)}

.sound-waves{
visibility:hidden}

.home .hearing-mark{
transform:scale(.94)}

/* Preserve the animation instance and reserve the pause-message line. */
.screen.playing .ear-art{
animation:ear-listen var(--pulse-duration,2.4s) ease-in-out infinite}

.screen.playing.paused .ear-art{
animation-play-state:paused}

.state-message{
min-height:35px}

.state-message:empty{
display:block;visibility:hidden}

@media(max-width:350px){
.home h1.printed-title{
width:250px;height:94px}
.home .hearing-mark{
transform:scale(.86)}
}

@media(max-height:560px){
.home .hearing-mark{
transform:scale(.77)}
.home h1.printed-title{
height:90px;width:258px}
}

@media(max-height:480px){
.home .hearing-mark{
transform:scale(.58)}
.home h1.printed-title{
height:80px;width:238px}
.state-message{
min-height:28px}
}

@media(prefers-reduced-motion:reduce){
.screen.playing .ear-art{
animation:none!important}
}


/* R11: user-requested removals and the original instruction's ivory paper. */
.primary,.secondary,.screen .icon-button{
--slip:#fffdf8}

.result-profile{
background:none;box-shadow:none;filter:none}

.result-profile::before{
display:none}

/* Preserve the accepted ear/title/button positions after removing the caption. */
.home-footer{
padding-top:60px}

@media(max-height:560px){
.home-footer{
padding-top:56px}
}

@media(max-height:480px){
.home-footer{
padding-top:46px}
}


/* R14: a lighter impression on actual paper surfaces, under the unchanged
   text. Existing alpha masks preserve the torn edges. The raster headline
   already contains printed ink/paper; never overlay its black lettering. */
:is(.primary,.secondary,.icon-button,.readout,.state-message,.result-measure)::before,

/* R15: restore only \u30AB\u30FC\u30C9\u3092\u4FDD\u5B58 to its pre-R11 paper tint. */
.result .primary[data-action="save"]{
--slip:#c7e0ed}


/* motion.css */
/* R20: same160ms clock; still / prepare / listen / rebound / rest. No tweening. */
.motion-collage{
width:300px;height:280px;max-width:none}

.motion-collage .collage-backplate{
position:absolute;inset:0 auto auto 0;width:280px;height:280px;pointer-events:none;user-select:none}

.motion-collage .ear-art{
width:252px;height:252px;left:-12px;top:31px;background-image:url("assets/ear-collage.webp");transform-origin:50% 55%;filter:drop-shadow(1px 2px 0 #30203d18);opacity:1}

.motion-collage .sound-waves{
display:none}

.motion-collage .collage-wave{
position:absolute;left:190px;top:132px;width:112px;height:96px;overflow:visible;pointer-events:none;filter:drop-shadow(.3px .6px 0 #55364a20)}

.home .motion-collage{
transform:translateY(-4px)}

.home .motion-collage .ear-art{
width:260px;height:260px;left:-16px;top:24px}

.feed-demo .motion-collage{
transform:scale(1)}

.feed-demo .hero{
top:36%;height:37%}

.screen.playing .listen-scene{
display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr) auto;align-items:center;justify-items:center;gap:28px;padding:12px 0 8px}

.screen.playing .listen-scene .hero{
height:100%;min-height:0}

.screen.playing .listen-scene .motion-collage{
transform:scale(.88)}

.screen.playing.at-limit .listen-scene{
gap:24px;padding:10px 0 8px}

.screen.playing.at-limit .listen-scene .motion-collage{
transform:scale(.63)}

/* The existing status line occupies the same box before and during pause. */
.screen.playing .state-message{
min-height:35px}

.screen.playing .state-message:empty{
display:block;visibility:hidden}

@media(max-width:350px){

 .home .motion-collage{
transform:translateY(-4px) scale(.87)}

 .feed-demo .motion-collage{
transform:scale(.84)}

 .screen.playing .listen-scene .motion-collage{
transform:scale(.81)}

 .screen.playing.at-limit .listen-scene .motion-collage{
transform:scale(.6)}

}

@media(max-height:560px){

 .home .motion-collage{
transform:translateY(-3px) scale(.82)}

 .feed-demo .motion-collage{
transform:scale(.82)}

 .screen.playing .listen-scene{
gap:24px;padding:8px 0}

 .screen.playing .listen-scene .motion-collage{
transform:scale(.67)}

 .screen.playing.at-limit .listen-scene{
gap:20px;padding:6px 0}

 .screen.playing.at-limit .listen-scene .motion-collage{
transform:scale(.48)}

}

@media(max-height:480px){

 .home .motion-collage{
transform:translateY(-3px) scale(.63)}

 .feed-demo .motion-collage{
transform:scale(.67)}

 .screen.playing .listen-scene{
gap:22px;padding:6px 0 8px}

 .screen.playing .listen-scene .motion-collage{
transform:scale(.58)}

 .screen.playing.at-limit .listen-scene{
gap:18px;padding:6px 0}

 .screen.playing.at-limit .listen-scene .motion-collage{
transform:scale(.4)}

 .screen.playing .state-message{
min-height:28px}

}

@media(max-height:420px){

 .home .motion-collage{
transform:translateY(-3px) scale(.52)}

 .screen.playing .listen-scene{
gap:18px;padding:5px 0}

 .screen.playing .listen-scene .motion-collage{
transform:scale(.42)}

 .screen.playing.at-limit .listen-scene{
gap:12px;padding:5px 0}

 .screen.playing.at-limit .listen-scene .motion-collage{
transform:scale(.27)}

}

/* R14: the ear keeps its original photographic print grain; no extra
   thresholded dot skin. Color paper gets only a faint screen, like the field. */
.motion-collage .ear-art,.motion-collage .collage-backplate,.motion-collage .collage-wave{
transition:none}

.motion-collage .collage-backplate>img{
display:block;width:100%;height:100%;object-fit:contain}

.motion-collage .collage-backplate::after{

 content:"";position:absolute;inset:0;pointer-events:none;
 background-image:radial-gradient(circle at 1.5px 1.5px,#564078 .45px,transparent .7px),radial-gradient(circle at 4.5px 4.5px,#564078 .45px,transparent .7px);
 background-size:6px 6px;
 mask-image:url("assets/ear-backplate.webp");mask-position:center;mask-size:contain;mask-repeat:no-repeat;
 -webkit-mask-image:url("assets/ear-backplate.webp");-webkit-mask-position:center;-webkit-mask-size:contain;-webkit-mask-repeat:no-repeat;
 opacity:.07;
}

.motion-collage .collage-backplate{
transform-origin:50% 50%}

/* Disable inherited sticker timelines, including the hidden legacy wave SVG. */
.motion-collage :is(.ear-art,.collage-backplate,.collage-wave,.wave-frame,.sound-waves,.sound-waves *){
animation:none!important;transition:none!important}

.motion-collage .ear-art{
transform:rotate(var(--ear-idle,0deg))}

.screen.playing .motion-collage .ear-art{
transform:scale(var(--ear-scale,1))}

.motion-collage .collage-backplate{
transform:rotate(var(--plate-angle,-.25deg)) scale(var(--plate-scale,1))}

.collage-wave .wave-frame{
opacity:0}

.motion-collage[data-collage-frame="0"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="0"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="1"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="1"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="2"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="2"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="3"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="3"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="4"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="4"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="5"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="5"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="6"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="6"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="7"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="7"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="8"]{
--ear-idle:-2.5deg;--ear-scale:0.99;--plate-angle:-.25deg;--plate-scale:0.97}

.motion-collage[data-collage-frame="8"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="9"]{
--ear-idle:6.5deg;--ear-scale:1.055;--plate-angle:-.25deg;--plate-scale:1.06}

.motion-collage[data-collage-frame="9"] .wave-frame[data-frame="1"]{
opacity:1}

.motion-collage[data-collage-frame="10"]{
--ear-idle:6.5deg;--ear-scale:1.055;--plate-angle:-.25deg;--plate-scale:1.025}

.motion-collage[data-collage-frame="10"] .wave-frame[data-frame="2"]{
opacity:1}

.motion-collage[data-collage-frame="11"]{
--ear-idle:6.5deg;--ear-scale:1.055;--plate-angle:-.25deg;--plate-scale:1.025}

.motion-collage[data-collage-frame="11"] .wave-frame[data-frame="1"]{
opacity:1}

.motion-collage[data-collage-frame="12"]{
--ear-idle:-1.25deg;--ear-scale:0.995;--plate-angle:-.25deg;--plate-scale:0.99}

.motion-collage[data-collage-frame="12"] .wave-frame[data-frame="2"]{
opacity:1}

.motion-collage[data-collage-frame="13"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="13"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="14"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="14"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="15"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="15"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="16"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="16"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="17"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="17"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="18"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="18"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="19"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="19"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="20"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="20"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="21"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="21"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="22"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="22"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="23"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="23"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="24"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="24"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="25"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="25"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="26"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="26"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="27"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="27"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="28"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="28"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="29"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="29"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="30"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="30"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="31"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="31"] .wave-frame[data-frame="0"]{
opacity:1}

/* Keep the hidden Feed scene mounted; its shared pose/remainder is saved. */
.feed-demo{
display:block;visibility:hidden}

#app.host-feed~.feed-demo{
visibility:visible}

@media(prefers-reduced-motion:reduce){

 .motion-collage .ear-art,.screen.playing .motion-collage .ear-art,.motion-collage .collage-backplate{
transform:none}

 .motion-collage .wave-frame{
opacity:0!important}

 .motion-collage .wave-frame[data-frame="0"]{
opacity:1!important}

}


/* center.css */
/* R9: center the visible ear, without moving the approved paper decorations.
   Opaque bounds in the unchanged 1254px asset: x284..973, y25..1217.
   Center = (629,621.5), or (50.16%,49.56%) of the raster, not its faint fringe.
   Explicit border-box avoids using the legacy SVG viewBox as the pivot box. */
.motion-collage .ear-art{

  left:calc(50% - 126.4px);
  transform-box:border-box;
  transform-origin:50.16% 49.56%;
  z-index:1;
}

.home .motion-collage .ear-art{
left:calc(50% - 130.4px)}

/* The existing wave keeps its coordinates behind the paper ear at the overlap,
   so centering does not put the pink ribbon back inside the visible ear canal. */

/* R16: the removed caption must not keep a hidden footer row.
   The existing flexible hero now shares the free space above/below the whole
   collage; title/button anchors and the held sticker transforms stay intact. */
.home-footer{
padding-top:0}

/* Optical centering of the alpha-trimmed paper shapes across the held poses. */
.home>.hero{
top:-1.5px}


/* R17: only the silent Feed scene uses this asymmetric legacy hero box.
   Match its two gutters so the entire collage shares the host's center axis.
   Do not alter the title, game scenes, sticker pivots or held poses. */
.feed-demo .hero{
right:30px}


/* standby.css */
/* Feed/home rotate two paper poses; listening uses two centered scale poses. */
:is(.feed-demo,.home,.playing) .motion-collage[data-standby-ear="0"]{
--standby-angle:-1.6deg;--standby-ear-scale:1}

:is(.feed-demo,.home,.playing) .motion-collage[data-standby-ear="1"]{
--standby-angle:1.6deg;--standby-ear-scale:1.045}

:is(.feed-demo,.home,.playing) .motion-collage[data-standby-plate="0"]{
--standby-scale:1}

:is(.feed-demo,.home,.playing) .motion-collage[data-standby-plate="1"]{
--standby-scale:1.045}

:is(.feed-demo,.home,.playing) .motion-collage .ear-art{
transform:rotate(var(--standby-angle,0deg))}

:is(.feed-demo,.home,.playing) .motion-collage .collage-backplate{
transform:rotate(-.25deg) scale(var(--standby-scale,1))}

:is(.feed-demo,.home,.playing) .motion-collage .wave-frame{
opacity:0!important}

:is(.feed-demo,.home,.playing) .motion-collage[data-standby-wave="0"] .wave-frame[data-frame="0"],
:is(.feed-demo,.home,.playing) .motion-collage[data-standby-wave="1"] .wave-frame[data-frame="1"],
:is(.feed-demo,.home,.playing) .motion-collage[data-standby-wave="2"] .wave-frame[data-frame="2"]{
opacity:1!important}

.screen.playing .motion-collage .ear-art{
transform:scale(var(--standby-ear-scale,1))}

@media(prefers-reduced-motion:reduce){

 .screen.playing .motion-collage .ear-art,:is(.feed-demo,.home,.playing) .motion-collage .ear-art,:is(.feed-demo,.home,.playing) .motion-collage .collage-backplate{
transform:none}

 :is(.feed-demo,.home,.playing) .motion-collage[data-standby-wave] .wave-frame[data-frame]{
opacity:0!important}

 :is(.feed-demo,.home,.playing) .motion-collage[data-standby-wave] .wave-frame[data-frame="0"]{
opacity:1!important}

}


/* Do not expose fallback text or half-loaded paper layers during startup. */
html:not([data-visual-state="ready"]) #app,
html:not([data-visual-state="ready"]) #app.host-feed~.feed-demo{
visibility:hidden}


/* print-screen.css */
/* R28: lift the paper ground without weakening the shared 18% ink lattice.
   Neutral grain uses soft light; only blank paper surfaces receive exposure. */
/* R25: one small ink tile, shared with the PNG exporter. No page-specific
   strengths and no animated texture; original paper scans remain underneath. */
:root{
--paper:#c1b0eb;--print-paper-brightness:1.025;--print-screen:url("assets/print-screen.svg");--print-pitch:6px 6px}

body,.feed-demo{
background-image:var(--print-screen);background-size:var(--print-pitch);background-repeat:repeat;background-blend-mode:multiply}

/* Preserve the existing grain at its original opacity, independently of ink. */
body::before,.feed-demo::before{
background-image:url("assets/paper-grain.svg");background-size:280px 280px;opacity:.5;mix-blend-mode:soft-light}

:root :is(.primary,.secondary,.icon-button,.readout,.state-message,.result-measure)::before{

 background-image:var(--print-screen),url("assets/fax-paper-strip.webp");
 background-size:var(--print-pitch),100% 145%;background-position:0 0,center;
 background-repeat:repeat,no-repeat;background-blend-mode:multiply;
 filter:brightness(var(--print-paper-brightness));
}

.motion-collage .collage-backplate::after{
background-image:var(--print-screen);background-size:var(--print-pitch);opacity:1;mix-blend-mode:multiply}

/* Mask to each existing cutout so its clear margins stay clear. Black title
   ink stays dark; the paper and light photographic areas carry the screen. */
.motion-collage .ear-art::after,.printed-title::after{

 content:"";position:absolute;inset:0;pointer-events:none;
 background-image:var(--print-screen);background-size:var(--print-pitch);
 mix-blend-mode:multiply;
 mask-position:center;mask-size:contain;mask-repeat:no-repeat;
 -webkit-mask-position:center;-webkit-mask-size:contain;-webkit-mask-repeat:no-repeat;
}

.motion-collage .ear-art::after{
mask-image:url("assets/ear-collage.webp");-webkit-mask-image:url("assets/ear-collage.webp")}

.printed-title::after{
mask-image:url("assets/title-print-collage.webp");-webkit-mask-image:url("assets/title-print-collage.webp")}


html[lang=ja] .result .actions button{
font-size:16px;gap:5px;padding-inline:6px;white-space:nowrap}


@font-face{
font-family:FloraJP;src:url("./assets/flora-jp.woff");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}
body,button,input,textarea,select{
font-family:FloraJP,system-ui,sans-serif}
h1,h2,h3{
font-family:FloraJP,system-ui,sans-serif}
html[lang=ja]{
line-break:strict}
`,hg=`<main id="app" aria-live="off"></main><noscript>\u3053\u306E\u30B2\u30FC\u30E0\u306B\u306FJavaScript\u304C\u5FC5\u8981\u3067\u3059\u3002</noscript>

<div id="toast" role="status"></div>`,up={\u8033\u5E74\u9F62\u30C1\u30A7\u30C3\u30AF:"GAME_TITLE"};function yg(e,t){let n=r=>t[up[r]]??r;for(let r of e.querySelectorAll("*")){for(let i of["aria-label","alt","title","placeholder"])r.hasAttribute(i)&&r.setAttribute(i,n(r.getAttribute(i)));for(let i of r.childNodes)i.nodeType===Node.TEXT_NODE&&up[i.data.trim()]&&(i.data=n(i.data.trim()))}}async function vg(e,t){let n=Object.fromEntries((t.texts||[]).map(i=>[i.id,i.value]));for(let[i,o]of Object.entries({"data-visual-state":"pending",lang:"ja"}))document.documentElement.setAttribute(i,o);for(let[i,o]of Object.entries({}))document.body.setAttribute(i,o);document.title=n.GAME_TITLE||"\u8033\u5E74\u9F62\u30C1\u30A7\u30C3\u30AF",e.setAttribute("aria-label",document.title);let r=document.createElement("style");r.textContent=gg,e.appendChild(r),cp(e,hg),yg(e,n),function(){let o={};(function(){"use strict";function l(s,p){let x={getItem:s.getItem.bind(s),setItem:s.setItem.bind(s),removeItem:s.removeItem.bind(s),key:s.key.bind(s)},h=()=>{let w=[];for(let T=0;T<s.length;T++){let c=x.key(T);c!==null&&c.startsWith(p)&&w.push(c.slice(p.length))}return w},m=(w,T,c)=>{if(c<T)throw new TypeError(w+" requires "+T+" argument(s)")},k={getItem(w){return m("getItem",1,arguments.length),x.getItem(p+String(w))},setItem(w,T){m("setItem",2,arguments.length),x.setItem(p+String(w),String(T))},removeItem(w){m("removeItem",1,arguments.length),x.removeItem(p+String(w))},clear(){for(let w of h())x.removeItem(p+w)},key(w){m("key",1,arguments.length);let T=Number(w),c=Number.isFinite(T)?Math.trunc(T)>>>0:0;return h()[c]??null}},_=Object.create(Object.getPrototypeOf(s));return new Proxy(_,{get(w,T,c){if(T===Symbol.toStringTag)return"Storage";if(T==="length")return h().length;if(Object.prototype.hasOwnProperty.call(k,T))return k[T];if(typeof T=="string"){let u=k.getItem(T);if(u!==null)return u}return Reflect.get(w,T,c)},set(w,T,c){return typeof T!="string"?!1:(k.setItem(T,c),!0)},deleteProperty(w,T){return typeof T=="string"&&k.removeItem(T),!0},has(w,T){return T==="length"||Object.prototype.hasOwnProperty.call(k,T)||typeof T=="string"&&k.getItem(T)!==null||Reflect.has(w,T)},ownKeys:h,getOwnPropertyDescriptor(w,T){if(typeof T!="string")return;let c=k.getItem(T);return c===null?void 0:{value:c,writable:!0,enumerable:!0,configurable:!0}},defineProperty(w,T,c){return typeof T!="string"||!("value"in c)||c.configurable===!1?!1:(k.setItem(T,c.value),!0)},preventExtensions(){return!1}})}function a(s,p){if(typeof p!="string"||!p||!p.endsWith(":"))throw new TypeError("A fixed snapshot storage namespace ending in : is required");if(s.__PLAYABLE_HISTORY_STORAGE__!==void 0){if(s.__PLAYABLE_HISTORY_STORAGE__===p)return;throw new Error("This window already uses another snapshot storage namespace")}let x=["localStorage","sessionStorage"].map(h=>{let m=s;for(;m&&!Object.prototype.hasOwnProperty.call(m,h);)m=Object.getPrototypeOf(m);let k=m&&Object.getOwnPropertyDescriptor(m,h);if(!k||m===s&&k.configurable===!1)throw new Error("Cannot isolate "+h);let _,w,T=k.get?()=>k.get.call(s):()=>k.value;return{name:h,descriptor:{configurable:!0,enumerable:k.enumerable,get(){let c=T();return c!==_&&(w=l(c,p),_=c),w}}}});for(let h of x)Object.defineProperty(s,h.name,h.descriptor);Object.defineProperty(s,"__PLAYABLE_HISTORY_STORAGE__",{value:p})}typeof window<"u"&&window.document&&a(window,"playable-history:08b:v4-r28-print-light-local:")})()}(),function(){(function(o){"use strict";let l=new URL("./assets/img_user_avatar_default_3x.png",document.baseURI).href,a=()=>new DOMException("Session ended","AbortError");function s(c,u){return(typeof c=="string"?c.replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu,"").trim():"")||u}function p(c){if(typeof c!="string"||c.length>2e6||!c.trim())return"";if(/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(c))return c;try{let u=new URL(c,document.baseURI);if(!u.username&&!u.password&&(u.protocol==="https:"||u.protocol==="http:"&&u.origin===location.origin))return u.href}catch{}return""}function x(c,u){return new Promise((f,y)=>{if(u!=null&&u.aborted)return y(a());let S=()=>{clearTimeout(N),y(a())},N=setTimeout(()=>{u==null||u.removeEventListener("abort",S),f()},c);u==null||u.addEventListener("abort",S,{once:!0})})}function h(){let c=o;for(let u=0;u<8;u++)try{if(c.location.origin!==o.location.origin)return null;if(c.tt&&typeof c.tt.getUserInfo=="function")return c.tt;if(c.parent===c)return null;c=c.parent}catch{return null}return null}function m(c){return new Promise((u,f)=>{if(c.aborted)return f(a());let y=!1,S=A=>{y||(y=!0,clearTimeout(R),c.removeEventListener("abort",N),u(A))},N=()=>{y||(y=!0,clearTimeout(R),f(a()))},R=setTimeout(()=>S({ok:!1}),6e3);c.addEventListener("abort",N,{once:!0});let P=h();if(!P){S({ok:!1});return}try{P.getUserInfo({success(A){S({ok:!0,user:A&&typeof A.user=="object"&&A.user||{}})},fail(){S({ok:!1})},complete(){}})}catch{S({ok:!1})}})}function k(c,u){return new Promise((f,y)=>{if(u!=null&&u.aborted)return y(a());let S=new Image,N=!1,R=(O,le)=>{N||(N=!0,clearTimeout(A),S.onload=S.onerror=null,u==null||u.removeEventListener("abort",P),le?(S.removeAttribute("src"),y(le)):f(O))},P=()=>R(null,a()),A=setTimeout(()=>R(null,Error("Avatar timeout")),6e3);u==null||u.addEventListener("abort",P,{once:!0}),S.crossOrigin="anonymous",S.referrerPolicy="no-referrer",S.onload=()=>{try{if(!S.naturalWidth||!S.naturalHeight)throw Error("Empty avatar");let O=document.createElement("canvas");O.width=O.height=256;let le=O.getContext("2d"),he=Math.min(S.naturalWidth,S.naturalHeight);le.drawImage(S,(S.naturalWidth-he)/2,(S.naturalHeight-he)/2,he,he,0,0,256,256),R({avatarUrl:c===l?l:O.toDataURL("image/png"),image:S})}catch(O){R(null,O)}},S.onerror=()=>R(null,Error("Avatar failed")),S.src=c})}async function _(c,u){let f=p(c)||l;for(let y=0;y<4;y++)try{return await k(f,u)}catch(S){if(S.name==="AbortError")throw S;y<3&&await x(300*(y+1),u)}if(console.warn("[current_user] avatar unavailable; using bundled default"),f!==l)try{return await k(l,u)}catch(y){if(y.name==="AbortError")throw y}return{avatarUrl:l,image:null}}async function w(c,u,f){let y=c&&typeof c=="object"?c:{};return{nickname:s(y.nickname,u),...await _(y.avatarUrl,f)}}function T(c,{defaultName:u="\u81EA\u5206"}={}){let f=null,y=Promise.resolve(),S=!1,N=!0,R=!0,P=!0,A=new URLSearchParams(location.search),O=A.get("psession");try{o.parent!==o&&A.get("phost")==="1"&&/^[a-f0-9]{32}$/.test(O||"")&&new URL(document.referrer).origin===location.origin&&(R=!1)}catch{}let le=()=>({nickname:u,avatarUrl:l,image:null});function he(){f==null||f.abort(),f=null,y=Promise.resolve(),c(le())}function kt(){if(S||!N)return y;he();let ye=f=new AbortController,de=ye.signal;return y=(async()=>{for(let Wt=0;Wt<4;Wt++){let $r=await m(de);if($r.ok){let Br=$r.user,_o=await w({nickname:Br.nickname,avatarUrl:Br.avatar},u,de);de.aborted||c(_o);return}Wt<3&&(console.warn("[current_user] getUserInfo unavailable; retry",Wt+1),await x(300*(Wt+1),de))}console.warn("[current_user] getUserInfo unavailable after retries; using defaults");let dn=await w(null,u,de);de.aborted||c(dn)})().catch(dn=>{dn.name!=="AbortError"&&console.warn("[current_user] profile unavailable")}),y}function St(){let ye=R&&P&&!document.hidden;ye!==N&&(N=ye,N?kt():he())}let Qn=()=>{P=!1,St()},un=()=>{P=!0,St()},cn=ye=>{let de=ye.data;A.get("phost")!=="1"||!/^[a-f0-9]{32}$/.test(O||"")||ye.source!==o.parent||ye.origin!==location.origin||ye.origin==="null"||(de==null?void 0:de.channel)!=="playable-host"||de.version!==1||de.session!==O||de.type==="activity"&&typeof de.active=="boolean"&&(R=de.active,St())};return document.addEventListener("visibilitychange",St),o.addEventListener("pagehide",Qn),o.addEventListener("pageshow",un),o.addEventListener("message",cn),N=R&&!document.hidden,N?kt():c(le()),Object.freeze({refresh:kt,async ready(){let ye;do ye=y,await ye;while(ye!==y)},dispose(){S=!0,f==null||f.abort(),f=null,document.removeEventListener("visibilitychange",St),o.removeEventListener("pagehide",Qn),o.removeEventListener("pageshow",un),o.removeEventListener("message",cn)}})}o.PlayableCurrentUser=Object.freeze({connect:T,resolveProfile:w,avatar:_,DEFAULT_AVATAR:l})})(window)}(),function(){let o={};(function(l,a){l.PlayableHostV1=a})(typeof window=="object"?window:globalThis,function(a,s){"use strict";let p=!1,x="",h=!1;try{let _=new URLSearchParams(a.location.search);x=_.get("psession")||"",p=a.parent!==a&&/^https?:$/.test(a.location.protocol)&&_.getAll("phost").length===1&&_.get("phost")==="1"&&_.getAll("psession").length===1&&/^[a-f0-9]{32}$/.test(x)&&new URL(a.document.referrer).origin===a.location.origin}catch{p=!1}function m(_){a.parent.postMessage({channel:"playable-host",version:1,type:_,session:x,phase:s.phase(),capabilities:["activity-v1"]},a.location.origin)}function k(_){var T;let w=_.data;_.source!==a.parent||_.origin!==a.location.origin||!w||typeof w!="object"||Array.isArray(w)||w.channel!=="playable-host"||w.version!==1||w.session!==x||(w.type==="activity"&&typeof w.active=="boolean"&&((T=s.activity)==null||T.call(s,w.active,h)),w.type==="init"?m("ready"):w.type==="start"&&["tap-to-play","original-view"].includes(w.reason)&&(h||(h=!0,s.start()),m("started")))}return p&&(a.addEventListener("message",k),m("ready")),Object.freeze({enabled:p,get requested(){return h}})})}(),await async function(){var o=Object.defineProperty,l=Object.getOwnPropertyNames,a=(d,g)=>function(){return d&&(g=(0,d[l(d)[0]])(d=0)),g},s=(d,g)=>{for(var v in g)o(d,v,{get:g[v],enumerable:!0})},p={};s(p,{createResultBlob:()=>R,printScreen:()=>y});function x(d,g){return getComputedStyle(document.documentElement).getPropertyValue(d).trim()||g}function h(d){return un?Array.from(un.segment(d),g=>g.segment):Array.from(d)}function m(d,g=""){return String(d??"").replace(/[\u0000-\u001f\u007f]/gu," ").replace(/\s+/gu," ").trim()||g}function k(d,g=400){return`400 ${d}px ${Qn}`}function _(d,g=600){return k(d,g)}function w(d){return k(d)}function T(d,g,v){let z=h(g),C=[],L=0;for(;L<z.length;){let I=L,D=-1,j="";for(;I<z.length;){let H=j+z[I];if(d.measureText(H).width>v&&I>L)break;j=H,/\s/u.test(z[I])&&(D=I),I+=1}for(I<z.length&&D>L&&(I=D),C.push(z.slice(L,I).join("").trim()),L=I;L<z.length&&/\s/u.test(z[L]);)L+=1}return C.length?C:[""]}async function c(d,g=5e3){let v=new Image;if(v.decoding="async",await new Promise((z,C)=>{let L=!1,I,D=j=>{L||(L=!0,clearTimeout(I),v.onload=null,v.onerror=null,j?(v.removeAttribute("src"),C(j)):z())};v.onload=()=>D(),v.onerror=()=>D(new Error("\u7D50\u679C\u30AB\u30FC\u30C9\u306E\u753B\u50CF\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093\u3067\u3057\u305F\u3002")),I=setTimeout(()=>D(new Error("\u7D50\u679C\u30AB\u30FC\u30C9\u306E\u753B\u50CF\u306E\u8AAD\u307F\u8FBC\u307F\u304C\u30BF\u30A4\u30E0\u30A2\u30A6\u30C8\u3057\u307E\u3057\u305F\u3002")),g),v.src=d}),!v.naturalWidth||!v.naturalHeight)throw new Error("\u7D50\u679C\u30AB\u30FC\u30C9\u306E\u753B\u50CF\u304C\u7A7A\u3067\u3059\u3002");return v}async function u(d){if(typeof d!="string"||!/^data:image\/png;base64,/i.test(d))return null;try{return await c(d,2500)}catch{return null}}function f(d,g,v,z,C){if(d.save(),d.beginPath(),d.arc(v,z,C,0,Math.PI*2),d.clip(),d.fillStyle=St,d.fillRect(v-C,z-C,C*2,C*2),g){let L=Math.min(g.naturalWidth,g.naturalHeight);d.drawImage(g,(g.naturalWidth-L)/2,(g.naturalHeight-L)/2,L,L,v-C,z-C,C*2,C*2)}else d.translate(v-12,z-12),d.strokeStyle=he,d.lineWidth=1.5,d.lineCap="round",d.lineJoin="round",d.beginPath(),d.arc(12,8,3.5,0,Math.PI*2),d.stroke(),d.beginPath(),d.moveTo(5,21),d.lineTo(5,19),d.arc(12,19,7,Math.PI,0),d.lineTo(19,21),d.stroke();d.restore()}function y(d,g,v,z,C=1){d.save();let L=d.getTransform(),I=Math.max(1,Math.ceil(Math.max(Math.hypot(L.a,L.b),Math.hypot(L.c,L.d))*C)),D=cn.get(z);D||(D=new Map,cn.set(z,D));let j=D.get(I);j||(j=document.createElement("canvas"),j.width=z.naturalWidth*I,j.height=z.naturalHeight*I,j.getContext("2d").drawImage(z,0,0,j.width,j.height),D.set(I,j));let H=d.createPattern(j,"repeat");H.setTransform(new DOMMatrix().scale(C/I)),d.globalCompositeOperation="multiply",d.fillStyle=H,d.fillRect(0,0,g,v),d.restore()}function S(d,g,v,z,C,L,I){let D=document.createElement("canvas");D.width=Math.ceil(L*O),D.height=Math.ceil(I*O);let j=D.getContext("2d");j.drawImage(g,0,0,D.width,D.height),y(j,D.width,D.height,v,O),j.globalCompositeOperation="destination-in",j.drawImage(g,0,0,D.width,D.height),d.drawImage(D,z,C,L,I)}function N(d,g,v,z,C,L,I,D="#fffdf8",j=0,H=!1){let U=document.createElement("canvas");U.width=Math.ceil(L*O),U.height=Math.ceil(I*O);let pe=U.getContext("2d");pe.drawImage(g,0,g.naturalHeight*.14,g.naturalWidth,g.naturalHeight*.73,0,0,U.width,U.height),pe.globalCompositeOperation="multiply",pe.fillStyle=D,pe.fillRect(0,0,U.width,U.height),y(pe,U.width,U.height,v,O),pe.globalCompositeOperation="destination-in",pe.drawImage(g,0,g.naturalHeight*.14,g.naturalWidth,g.naturalHeight*.73,0,0,U.width,U.height),d.save(),d.translate(z+L/2,C+I/2),d.rotate(j),d.filter=`brightness(${x("--print-paper-brightness","1.025")})`,d.shadowColor="#382b4535",d.shadowBlur=2,d.shadowOffsetX=1,d.shadowOffsetY=2,d.drawImage(U,-L/2,-I/2,L,I),d.restore()}async function R({nickname:d,avatar:g,frequency:v,stillAudible:z,age:C,kind:L,title:I="\u8033\u5E74\u9F62\u306F\u4F55\u6B73"}={}){let j=(typeof d=="string"?d.replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu,"").trim():"")||"\u30D7\u30EC\u30A4\u30E4\u30FC",H=m(I,"\u8033\u5E74\u9F62\u306F\u4F55\u6B73"),U=/[?？]$/.test(H)?H:`${H}?`,pe=document.fonts?document.fonts.ready.then(()=>Promise.allSettled([document.fonts.load(w(24),U),document.fonts.load(k(16,600),j),document.fonts.load(_(92,700)),document.fonts.load(k(22))])):Promise.resolve(),[ne,,B,ve,Y]=await Promise.all([u(g),pe,c(new URL("./assets/fax-paper-strip.webp",document.baseURI).href),U==="How old is my ear?"?c(new URL("./assets/title-print-collage.webp",document.baseURI).href):Promise.resolve(null),c(new URL("./assets/print-screen.svg",document.baseURI).href)]),mn=document.createElement("canvas"),M=mn.getContext("2d");if(!M)throw new Error("\u30D6\u30E9\u30A6\u30B6\u3067\u7D50\u679C\u753B\u50CF\u3092\u4F5C\u6210\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\u3002");M.font=w(24),M.letterSpacing="-1.05px",M.wordSpacing="-2px";let qr=T(M,U,330);M.letterSpacing="0px",M.wordSpacing="0px",M.font=k(16,600);let Yr=T(M,j,276),Fp=Math.max(...Yr.map(ut=>M.measureText(ut).width)),Lo=(ve?132:90)+(qr.length-1)*30,Ro=Math.max(42,Yr.length*22),Kr=Lo+Ro+67,Mo=Kr+112,Gn=Mo+42,xs=Gn+70,Oo=Math.max(A,xs+52);mn.width=P*O,mn.height=Math.ceil(Oo*O),M.scale(O,O),M.imageSmoothingEnabled=!0,M.imageSmoothingQuality="high",M.textBaseline="alphabetic",M.fillStyle=x("--paper",le),M.fillRect(0,0,P,Oo),y(M,P,Oo,Y),ve?S(M,ve,Y,62,20,266,100):N(M,B,Y,48,28,294,qr.length*30+10,"#fbf5d7",-.035),N(M,B,Y,40,Kr-31,310,Gn-Kr+55,"#fffdf8",-.024),M.save(),M.strokeStyle="#51475765",M.lineWidth=.7,M.setLineDash([2,3]),M.beginPath(),M.moveTo(63,Gn-25),M.lineTo(327,Gn-25),M.stroke(),M.restore(),M.fillStyle=he,M.textAlign="center",M.font=w(24),M.letterSpacing="-1.05px",M.wordSpacing="-2px",M.strokeStyle=he,M.lineWidth=.42,M.globalAlpha=ve?0:1,qr.forEach((ut,Qt)=>M.strokeText(ut,P/2,54+Qt*30)),qr.forEach((ut,Qt)=>M.fillText(ut,P/2,54+Qt*30)),M.globalAlpha=1,M.letterSpacing="0px",M.wordSpacing="0px";let ws=(P-54-Fp)/2;f(M,ne,ws+21,Lo+Ro/2,21),M.fillStyle=he,M.textAlign="left",M.font=k(16,600);let Ap=Lo+(Ro-Yr.length*22)/2+16;Yr.forEach((ut,Qt)=>M.fillText(ut,ws+54,Ap+Qt*22)),M.textAlign="center",M.fillStyle=kt,M.font=k(14,500),M.fillText("\u8033\u5E74\u9F62\u30B9\u30B3\u30A2",P/2,Kr);let ks=m(C,"\u2014");M.font=_(92,700);let Ss=M.measureText(ks).width;M.font=k(22);let jp=M.measureText("\u6B73").width,_s=(P-Ss-10-jp)/2;M.textAlign="left",M.fillStyle=he,M.font=_(92,700),M.fillText(ks,_s,Mo),M.fillStyle=kt,M.font=k(22),M.fillText("\u6B73",_s+Ss+10,Mo);let Io=Number(v),Dp=Number.isFinite(Io)&&Io>0?new Intl.NumberFormat("en-US",{maximumFractionDigits:0}).format(Io):"\u2014";return M.textAlign="center",M.font=k(15),M.fillText(`${z?"\u5C11\u306A\u304F\u3068\u3082":"\u805E\u3053\u3048\u305F\u4E0A\u9650"} \xB7 ${Dp} Hz`,P/2,Gn),M.fillStyle=kt,M.textAlign="center",M.font=k(11),M.fillText("\u904A\u3073\u7528\u306E\u7D50\u679C\u3067\u3059\u3002",P/2,xs),new Promise((ut,Qt)=>{mn.toBlob(Es=>{Es?ut(Es):Qt(new Error("\u7D50\u679C\u753B\u50CF\u3092\u4FDD\u5B58\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\u3002"))},"image/png")})}var P,A,O,le,he,kt,St,Qn,un,cn,ye=a({"sound-card-export.js"(){P=390,A=550,O=2,le="#C1B0EB",he="#202020",kt="#3F354E",St="#F6BED1",Qn='Fax, "Courier New", "PingFang SC", "Microsoft YaHei", "Apple Color Emoji", "Segoe UI Emoji", monospace',un=typeof Intl.Segmenter=="function"?new Intl.Segmenter(void 0,{granularity:"grapheme"}):null,cn=new WeakMap}}),de="How old is my ear?",dn=new Image;dn.src=new URL("./assets/title-print-collage.webp",document.baseURI).href;var Wt=dn.decode().then(()=>{let d=()=>{for(let g of document.querySelectorAll(".home h1, .feed-demo h1"))g.classList.toggle("printed-title",g.textContent===de)};return d(),new MutationObserver(d).observe(document.body,{childList:!0,subtree:!0,characterData:!0}),!0}).catch(()=>!1),$r=new URL("./assets/print-screen.svg",document.baseURI).href,Br=[[6,48],[19,29],[32,33],[43,63],[56,67],[68,30],[80,32],[93,61],[105,55],[110,48]],_o=[[6,48],[19,58],[31,66],[43,32],[55,28],[68,61],[80,64],[93,33],[105,39],[110,48]],pp=(d,g)=>{let v=g*(d.length-1),z=Math.min(d.length-2,Math.floor(v)),C=v-z,L=d[Math.max(0,z-1)],I=d[z],D=d[z+1],j=d[Math.min(d.length-1,z+2)];return[0,1].map(H=>.5*(2*I[H]+(-L[H]+D[H])*C+(2*L[H]-5*I[H]+4*D[H]-j[H])*C*C+(-L[H]+3*I[H]-3*D[H]+j[H])*C*C*C))},fp=[null,Br,_o].map((d,g)=>{let v=[],z=[];for(let L=0;L<=80;L++){let I=L/80,[D,j]=d?pp(d,I):[6+104*I,48+25*Math.sin(Math.PI*I)**.8*Math.sin(I*3.8*Math.PI)],H=4.5*Math.sin(Math.PI*I)**.55;v.push([D,j-H]),z.push([D,j+H])}let C="M"+v.concat(z.reverse()).map(([L,I])=>L.toFixed(2)+","+I.toFixed(2)).join(" L")+" Z";return`<g class="wave-frame" data-frame="${g}"><path id="r7-wave-pose-${g}" d="${C}"/><use href="#r7-wave-pose-${g}" fill="url(#r7-wave-dots)" style="mix-blend-mode:multiply"/></g>`}).join(""),mp=`<svg class="collage-wave" viewBox="0 0 116 96" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg">
<defs>
 <linearGradient id="r7-wave-ink" x1="0" y1="0" x2="1" y2=".3"><stop stop-color="#f4a5c7"/><stop offset=".5" stop-color="#ce99d6"/><stop offset="1" stop-color="#f3a0bf"/></linearGradient>
 <pattern id="r7-wave-dots" width="6" height="6" patternUnits="userSpaceOnUse">
  <image href="`+$r+`" width="6" height="6"/>
 </pattern>
</defs>
<g fill="url(#r7-wave-ink)">`+fp+"</g></svg>",gp=new URL("./assets/ear-backplate.webp",document.baseURI).href,hp=0,rs=()=>{for(let d of document.querySelectorAll(".hearing-mark:not([data-collage-decorated])")){let g=document.createElement("div");g.className="collage-backplate",g.setAttribute("aria-hidden","true");let v=document.createElement("img");v.crossOrigin="anonymous",v.src=gp,v.alt="",v.draggable=!1,g.append(v);let z=document.createElement("template");Wn(z.content,mp.replaceAll("r7-wave-",`r7-wave-${hp++}-`)),d.prepend(g),d.append(z.content),d.dataset.collageFrame="0",d.classList.add("motion-collage"),d.dataset.collageDecorated="true"}};new MutationObserver(rs).observe(document.body,{childList:!0,subtree:!0}),rs();var is=Object.freeze({ear:[[0,700],[1,700]],plate:[[0,420],[1,420]],wave:[[0,180],[1,180],[2,180],[1,180]]}),yp=Object.freeze({ear:[[0,1200],[1,1200]],wave:is.wave});function os({onPose:d,patterns:g=is,now:v=()=>performance.now(),schedule:z=(L,I)=>setTimeout(L,I),cancel:C=L=>clearTimeout(L)}){let L=Object.entries(g).map(([ne,B])=>({name:ne,steps:B,cycle:B.reduce((ve,Y)=>ve+Y[1],0),slot:0,remaining:B[0][1],deadline:0})),I=null,D=!1,j=0,H=()=>Object.fromEntries(L.map(ne=>[ne.name,ne.steps[ne.slot][0]])),U=()=>{let ne=j;I=z(()=>{if(!D||j!==ne)return;I=null;let B=v(),ve=!1;for(let Y of L)if(B>=Y.deadline){let mn=Y.steps[Y.slot][0];Y.deadline+=Math.floor((B-Y.deadline)/Y.cycle)*Y.cycle;do Y.slot=(Y.slot+1)%Y.steps.length,Y.deadline+=Y.steps[Y.slot][1];while(B>=Y.deadline);ve||(ve=mn!==Y.steps[Y.slot][0])}ve&&d(H()),U()},Math.max(0,Math.min(...L.map(B=>B.deadline))-v()))},pe=()=>{if(!D)return;let ne=v();for(let B of L)B.remaining=Math.max(0,B.deadline-ne);D=!1,j++,I!==null&&C(I),I=null};return{resume(){if(D)return;let ne=v();for(let B of L)B.deadline=ne+B.remaining;D=!0,j++,U()},pause:pe,snapshot(){let ne=v();return L.map(B=>({name:B.name,slot:B.slot,remaining:D?Math.max(0,B.deadline-ne):B.remaining}))},restore(ne){pe();for(let B of L){let ve=ne==null?void 0:ne.find(Y=>Y.name===B.name);B.slot=(ve==null?void 0:ve.slot)??0,B.remaining=(ve==null?void 0:ve.remaining)??B.steps[0][1]}d(H())}}}var ls=matchMedia("(prefers-reduced-motion: reduce)"),as=new WeakMap,Ye=null,Ue=null,Eo=!1,ss=(d,g)=>{if(!(!Ye||Ue!==d)){d==="listening"&&(g={...g,plate:0});for(let[v,z]of Object.entries(g)){let C="standby"+v[0].toUpperCase()+v.slice(1);Ye.dataset[C]!==String(z)&&(Ye.dataset[C]=String(z))}}},pn={idle:os({onPose:d=>ss("idle",d)}),listening:os({patterns:yp,onPose:d=>ss("listening",d)})};function fn(){let d=document.getElementById("app"),g=d!=null&&d.classList.contains("host-feed")?document.querySelector(".feed-demo .motion-collage"):d==null?void 0:d.querySelector(".home .motion-collage,.playing .motion-collage");g!==Ye&&(Ue&&(pn[Ue].pause(),Ue==="listening"&&Ye&&as.set(Ye,pn[Ue].snapshot())),Ye=g||null,Ue=Ye?Ye.closest(".playing")?"listening":"idle":null,Ue&&pn[Ue].restore(Ue==="idle"?pn.idle.snapshot():as.get(Ye))),Ue&&(document.hidden||Eo||ls.matches||Ye.closest(".playing.paused")?pn[Ue].pause():pn[Ue].resume())}new MutationObserver(fn).observe(document.body,{childList:!0,subtree:!0,attributes:!0,attributeFilter:["class"]}),document.addEventListener("visibilitychange",fn),window.addEventListener("pagehide",()=>{Eo=!0,fn()}),window.addEventListener("pageshow",()=>{Eo=!1,fn()}),ls.addEventListener("change",fn),fn();var vp=[["ear-collage.webp"],["ear-backplate.webp","anonymous"],["fax-paper-strip.webp"],["paper-grain.svg"],["print-screen.svg"]],xp=vp.map(([d,g])=>{let v=new Image;return g&&(v.crossOrigin=g),v.src=new URL("./assets/"+d,document.baseURI).href,v.decode()}),us,wp=new Promise((d,g)=>{us=setTimeout(()=>g(new Error("First scene timed out")),12e3)}),kp=Promise.all([...xp,document.fonts.load("400 19px Fax"),Wt.then(d=>{if(!d)throw new Error("Title unavailable")})]),Sp=Promise.race([kp,wp]).then(()=>({ok:!0}),d=>({ok:!1,error:d})).finally(()=>clearTimeout(us));async function _p(){await Promise.resolve();let d;try{return await Promise.race([Promise.all([...document.querySelectorAll(".collage-backplate img")].map(g=>g.decode())),new Promise((g,v)=>{d=setTimeout(()=>v(new Error("Rendered scene timed out")),12e3)})]),!0}catch{return cs(),!1}finally{clearTimeout(d)}}function cs(){let d=document.documentElement.lang==="it",g=document.createElement("div");g.setAttribute("role","alert"),g.style.cssText="position:fixed;inset:0;display:grid;place-content:center;gap:18px;padding:30px;text-align:center;z-index:10";let v=document.createElement("p");v.textContent="\u753B\u9762\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093\u3067\u3057\u305F\u3002";let z=document.createElement("button");z.type="button",z.className="primary",z.textContent=d?"\u3082\u3046\u4E00\u5EA6":"\u518D\u8A66\u884C",z.addEventListener("click",()=>location.reload()),g.append(v,z),e.append(g),document.documentElement.dataset.visualState="error"}var Ep=10**(-24/20),zp=.15,zo=.1,Cp=class{constructor({startFrequency:d=500,endFrequency:g=2e4,duration:v=30,onUpdate:z,onState:C,onError:L}={}){var I,D;if(![d,g,v].every(Number.isFinite)||d<=0||g<d||v<=0)throw new TypeError("Invalid sweep frequency or duration.");this.startFrequency=d,this.endFrequency=g,this.duration=v,this.onUpdate=z,this.onState=C,this.onError=L,this._state="idle",this._limit=g,this._elapsed=0,this._startedAt=0,this._context=null,this._voice=null,this._retiring=new Set,this._frame=null,this._operation=0,this._pending=null,this._startingFrom="idle",this._destroyed=!1,this._document=globalThis.document,this._window=globalThis.window,this._onVisibility=()=>{var j;(j=this._document)!=null&&j.hidden&&this.pause()},this._onPageHide=()=>{this.pause(),this._stopVoice(0);for(let j of this._retiring)this._disposeVoice(j)},this._onContextState=()=>{var j;this._state==="playing"&&((j=this._context)==null?void 0:j.state)!=="running"&&this.pause()},(I=this._document)==null||I.addEventListener("visibilitychange",this._onVisibility),(D=this._window)==null||D.addEventListener("pagehide",this._onPageHide)}get state(){return this._state}get atLimit(){return this._elapsedNow()>=this.duration}get frequency(){return Math.round(this._frequencyAt(this._elapsedNow()))}get maxFrequency(){return Math.round(this._limit)}async start(){var d;return this._destroyed?!1:this._state==="starting"?this._pending:this._state==="playing"?!0:this._state==="paused"?this.resume():this._state!=="idle"||(d=this._document)!=null&&d.hidden?!1:this._begin("idle")}pause(){if(this._state==="starting"){this._operation+=1,this._pending=null,this._setState(this._startingFrom);return}this._state==="playing"&&(this._elapsed=this._elapsedNow(),this._cancelFrame(),this._holdFrequency(),this._voice&&this._fade(this._voice,0,zo),this._setState("paused"),this._emitUpdate())}async resume(){var d;return this._destroyed?!1:this._state==="starting"?this._pending:this._state==="playing"?!0:this._state!=="paused"||(d=this._document)!=null&&d.hidden?!1:this._begin("paused")}finish(d=!1){if(this._state!=="playing")return null;this._elapsed=this._elapsedNow();let g=this._elapsed>=this.duration,v={frequency:Math.round(this._frequencyAt(this._elapsed)),stillAudible:g&&d===!0,atLimit:g};return this._operation+=1,this._cancelFrame(),this._holdFrequency(),this._stopVoice(zo),this._setState("result"),this._emitUpdate(),v}reset(){this._operation+=1,this._pending=null,this._cancelFrame(),this._stopVoice(zo),this._elapsed=0,this._startedAt=0,this._setState("idle"),this._emitUpdate()}destroy(){var d,g;if(!this._destroyed){this._destroyed=!0,this.reset(),(d=this._document)==null||d.removeEventListener("visibilitychange",this._onVisibility),(g=this._window)==null||g.removeEventListener("pagehide",this._onPageHide);for(let v of this._retiring)this._disposeVoice(v);if(this._context){this._context.removeEventListener("statechange",this._onContextState);try{this._context.close().catch(()=>{})}catch{}this._context=null}}}_begin(d){let g=++this._operation;this._startingFrom=d,this._setState("starting");let v=this._activate(g,d);return this._pending=v,v}async _activate(d,g){var v,z;try{if(!this._context||this._context.state==="closed"){this._stopVoice(0),(v=this._context)==null||v.removeEventListener("statechange",this._onContextState);let j=globalThis.AudioContext||globalThis.webkitAudioContext;if(!j)throw new Error("\u3053\u306E\u30D6\u30E9\u30A6\u30B6\u3067\u306F\u97F3\u58F0\u3092\u518D\u751F\u3067\u304D\u307E\u305B\u3093\u3002");this._context=new j,this._context.addEventListener("statechange",this._onContextState)}let C=this._context;if(C.state!=="running"&&await C.resume(),d!==this._operation||this._destroyed)return!1;if((z=this._document)!=null&&z.hidden)return this._setState(g),!1;if(C.state!=="running")throw new Error("\u518D\u751F\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\u3002\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002");if(this._limit=Math.min(this.endFrequency,C.sampleRate*.48),this._limit<this.startFrequency)throw new Error("\u3053\u306E\u7AEF\u672B\u3067\u306F\u3053\u306E\u97F3\u57DF\u3092\u518D\u751F\u3067\u304D\u307E\u305B\u3093\u3002");let L=C.currentTime;this._voice||(this._voice=this._createVoice(C,L));let I=this._voice;I.oscillator.frequency.cancelScheduledValues(L),I.oscillator.frequency.setValueAtTime(this._frequencyAt(this._elapsed),L);let D=Math.max(0,this.duration-this._elapsed);return D>0&&I.oscillator.frequency.linearRampToValueAtTime(this._limit,L+D),this._fade(I,Ep,zp),this._startedAt=L,this._setState("playing"),this._emitUpdate(),this._tick(),!0}catch(C){return d===this._operation&&!this._destroyed&&(this._stopVoice(0),this._setState(g),this._notify(this.onError,C instanceof Error?C:new Error(String(C)))),!1}finally{d===this._operation&&(this._pending=null)}}_createVoice(d,g){let v=d.createOscillator(),z=d.createGain(),C={oscillator:v,gain:z,envelope:{from:0,to:0,time:g,duration:0},stopped:!1};try{return v.type="sine",z.gain.setValueAtTime(0,g),v.connect(z),z.connect(d.destination),v.onended=()=>this._disposeVoice(C),v.start(g),C}catch(L){throw this._disposeVoice(C),L}}_elapsedNow(){let d=this._state==="playing"&&this._context?this._elapsed+Math.max(0,this._context.currentTime-this._startedAt):this._elapsed;return Math.min(this.duration,d)}_frequencyAt(d){return this.startFrequency+(this._limit-this.startFrequency)*(d/this.duration)}_holdFrequency(){if(!this._voice||!this._context)return;let d=this._context.currentTime;this._voice.oscillator.frequency.cancelScheduledValues(d),this._voice.oscillator.frequency.setValueAtTime(this._frequencyAt(this._elapsed),d)}_fade(d,g,v){let z=this._context.currentTime,C=d.envelope,L=C.duration?Math.min(1,Math.max(0,(z-C.time)/C.duration)):1,I=C.from+(C.to-C.from)*L;d.gain.gain.cancelScheduledValues(z),d.gain.gain.setValueAtTime(I,z),d.gain.gain.linearRampToValueAtTime(g,z+v),d.envelope={from:I,to:g,time:z,duration:v}}_stopVoice(d){var v;let g=this._voice;g&&(this._voice=null,d>0&&((v=this._context)==null?void 0:v.state)==="running"?(this._fade(g,0,d),this._retiring.add(g),g.oscillator.stop(this._context.currentTime+d),g.stopped=!0):this._disposeVoice(g))}_disposeVoice(d){if(!d.stopped){try{d.oscillator.stop()}catch{}d.stopped=!0}d.oscillator.onended=null,d.oscillator.disconnect(),d.gain.disconnect(),this._retiring.delete(d)}_tick(){if(this._cancelFrame(),this._state!=="playing")return;let d=this.atLimit;this._emitUpdate(),d||(this._frame=requestAnimationFrame(()=>this._tick()))}_cancelFrame(){this._frame!==null&&cancelAnimationFrame(this._frame),this._frame=null}_emitUpdate(){let d=this._elapsedNow();this._notify(this.onUpdate,{frequency:Math.round(this._frequencyAt(d)),progress:d/this.duration,atLimit:d>=this.duration})}_setState(d){this._state!==d&&(this._state=d,this._notify(this.onState,d))}_notify(d,g){if(typeof d=="function")try{d(g)}catch(v){console.error("SweepAudio callback failed:",v)}}},Co="\u30D7\u30EC\u30A4\u30E4\u30FC";function Pp(d){let g=window.PlayableCurrentUser,v=0,z=Promise.resolve(),C=null,L={nickname:Co,avatarUrl:g.DEFAULT_AVATAR},I=()=>({...L});function D(U){L={nickname:U.nickname,avatarUrl:U.avatarUrl},d({nickname:U.nickname,avatar:U.avatarUrl})}function j(U){let pe=++v;return C==null||C.abort(),C=new AbortController,z=g.resolveProfile(U,Co,C.signal).then(ne=>{pe===v&&D(ne)}).catch(()=>{}),I()}let H=g.connect(U=>{v++,C==null||C.abort(),D(U)},{defaultName:Co});return window.PlayableProfile=Object.freeze({setProfile:j,getProfile:I,refresh:H.refresh}),window.addEventListener("message",U=>{var pe;window.parent===window||U.source!==window.parent||U.origin!==location.origin||U.origin==="null"||((pe=U.data)==null?void 0:pe.type)==="playable:profile"&&U.data.version===1&&j(U.data.profile)}),window.__PLAYABLE_PROFILE__&&j(window.__PLAYABLE_PROFILE__),window.parent!==window&&location.origin!=="null"&&window.parent.postMessage({type:"playable:profile-ready",version:1,gameId:"08b"},location.origin),Object.freeze({refresh:H.refresh,async ready(){await H.ready();let U;do U=z,await U;while(U!==z)}})}var q=document.querySelector("#app"),Tp='<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/></svg>',ds='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 11 7-11 7Z"/></svg>',Np='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 6-6 6 6 6"/></svg>',Lp='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/></svg>',qn=d=>String(d).replace(/[&<>"']/g,g=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[g]),Yn={nickname:"",avatar:""},_t=null,Kn=!1,ps=-1/0,fs,be,Wr,ms={FREQ_START:500,FREQ_END:2e4,SWEEP_DURATION:30,GAME_TITLE:"\u8033\u5E74\u9F62\u306F\u4F55\u6B73",RES_YOUNG:"\u9AD8\u97F3\u57DF\u30BF\u30A4\u30D7",RES_MID:"\u4E2D\u97F3\u57DF\u30BF\u30A4\u30D7",RES_OLD:"\u4F4E\u97F3\u57DF\u30BF\u30A4\u30D7"},ie={...ms},Po=d=>Math.round(d).toLocaleString("en-US");function Qr(d){let g=document.querySelector("#toast");g.textContent=d,g.classList.add("visible"),clearTimeout(fs),fs=setTimeout(()=>g.classList.remove("visible"),3200)}function Rp(d){return d.avatar?`<img src="${qn(d.avatar)}" alt="">`:Tp}function To(){return'<div class="hero" aria-hidden="true"><div class="hearing-mark motion-collage"><div class="ear-art"></div><svg class="sound-waves" viewBox="0 0 58 104" fill="none"><path class="wave-inner" d="M9 33q23 24 0 49"/><path class="wave-outer" d="M29 10q43 47 0 93"/></svg></div></div>'}function gs(){Wn(q,`<section class="screen home"><h1>${qn(ie.GAME_TITLE)}?</h1>${To()}<div class="home-footer"><button class="primary" data-action="start">\u8074\u3044\u3066\u307F\u308B ${ds}</button></div></section>`),window.scrollTo(0,0)}function Mp(){Wn(q,`<section class="screen playing"><header class="screen-header"><button class="icon-button" data-action="back" aria-label="\u6700\u521D\u306B\u623B\u308B">${Np}</button></header><div class="listen-scene">${To()}<div class="readout"><span id="frequency">${Po(ie.FREQ_START)}</span><small>Hz</small></div></div><div class="play-footer"><p class="state-message" id="listening-instruction" role="status"></p><div class="actions"><button class="primary" data-action="finish">\u3082\u3046\u805E\u3053\u3048\u306A\u3044</button><button class="secondary" data-action="limit" hidden>\u307E\u3060\u805E\u3053\u3048\u308B\u30FB\u7D42\u4E86</button></div></div></section>`),ys({frequency:be.frequency,progress:0,atLimit:be.atLimit}),window.scrollTo(0,0)}function hs(){return{...Yn,..._t,age:Math.round(Math.max(16,Math.min(80,80-(_t.frequency-500)/19500*64))),kind:_t.frequency>=14e3?ie.RES_YOUNG:_t.frequency>=1e4?ie.RES_MID:ie.RES_OLD,title:ie.GAME_TITLE}}function No(){let d=hs();Wn(q,`<section class="screen result"><div class="result-profile"><span class="avatar">${Rp(Yn)}</span><span class="profile-name" title="${qn(Yn.nickname||"\u30D7\u30EC\u30A4\u30E4\u30FC")}">${qn(Yn.nickname||"\u30D7\u30EC\u30A4\u30E4\u30FC")}</span></div><div class="result-measure"><h1 class="eyebrow">\u8033\u5E74\u9F62\u30B9\u30B3\u30A2</h1><div class="score"><span>${d.age}</span><small>\u6B73</small></div><p class="result-frequency">${d.stillAudible?"\u5C11\u306A\u304F\u3068\u3082":"\u805E\u3053\u3048\u305F\u4E0A\u9650"} <span aria-hidden="true">\xB7</span> ${Po(d.frequency)} Hz</p></div><div class="result-detail"><p class="result-note">\u904A\u3073\u3068\u3057\u3066\u304A\u697D\u3057\u307F\u304F\u3060\u3055\u3044\u3002</p></div><div class="actions"><button class="secondary" data-action="replay">\u3082\u3046\u4E00\u5EA6</button><button class="primary" data-action="save">${Lp} \u30AB\u30FC\u30C9\u3092\u4FDD\u5B58</button></div></section>`),window.scrollTo(0,0)}function ys({frequency:d,progress:g,atLimit:v}){let z=q.querySelector("#frequency");z&&(z.textContent=Po(d),q.querySelector(".playing").classList.toggle("at-limit",v),q.querySelector(".playing").style.setProperty("--pulse-duration",`${2.4-Math.max(0,Math.min(1,g||0))*.8}s`),q.querySelector('[data-action="limit"]').hidden=!v,v&&be.state==="playing"&&(q.querySelector("#listening-instruction").textContent="\u307E\u3060\u805E\u3053\u3048\u307E\u3059\u304B\uFF1F"))}function Op(d){var g;if(q.dataset.audioState=d,d==="starting"){let v=q.querySelector('[data-action="start"],[data-action="resume"]');v&&(v.disabled=!0,v.textContent="\u958B\u59CB\u3057\u3066\u3044\u307E\u3059\u2026")}else if(d==="playing"){q.querySelector(".playing")||Mp(),q.querySelector(".playing").classList.remove("paused"),q.querySelector("#listening-instruction").textContent=be.atLimit?"\u307E\u3060\u805E\u3053\u3048\u307E\u3059\u304B\uFF1F":"";let v=q.querySelector(".playing .primary");v.dataset.action="finish",v.disabled=!1,v.textContent="\u3082\u3046\u805E\u3053\u3048\u306A\u3044",q.querySelector('[data-action="limit"]').disabled=!1}else if(d==="paused"){(g=q.querySelector(".playing"))==null||g.classList.add("paused");let v=q.querySelector(".playing .primary");v&&(q.querySelector("#listening-instruction").textContent="\u4E00\u6642\u505C\u6B62\u4E2D",v.dataset.action="resume",v.disabled=!1,Wn(v,`\u8074\u3044\u3066\u307F\u308B ${ds}`),q.querySelector('[data-action="limit"]').disabled=!0)}else d==="idle"&&gs()}var vs=Pp(d=>{Yn=d,_t&&!Kn&&No()});document.addEventListener("click",async d=>{let g=d.target.closest("[data-action]");if(!g||g.disabled)return;let v=g.dataset.action;if(!(performance.now()-ps<500||d.detail>1)){if(ps=performance.now(),v==="start"&&await be.start(),v==="resume"&&await be.resume(),v==="finish"||v==="limit"){let z=be.finish(v==="limit");z&&(_t=z,No())}if((v==="back"||v==="replay")&&!Kn&&(_t=null,vs.refresh(),be.reset()),v==="save"&&!Kn&&_t){Kn=!0,g.disabled=!0,g.textContent="\u6E96\u5099\u4E2D\u2026",q.querySelector('[data-action="replay"]').disabled=!0;try{let{createResultBlob:z}=await Promise.resolve().then(()=>(ye(),p));await vs.ready();let C=await z(hs()),L=URL.createObjectURL(C),I=document.createElement("a");I.href=L,I.download="my-sound-card-v4.png",I.click(),setTimeout(()=>URL.revokeObjectURL(L),6e4),Qr("\u30AB\u30FC\u30C9\u3092\u4FDD\u5B58\u3057\u307E\u3057\u305F\u3002")}catch{Qr("\u30AB\u30FC\u30C9\u3092\u4F5C\u308C\u307E\u305B\u3093\u3067\u3057\u305F\u3002\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002")}finally{Kn=!1,No()}}}});async function Ip(){var g;try{let v=await fetch("./game.config.json");if(!v.ok)throw Error("config");let z=await v.json();for(let C of[...z.tweaks||[],...z.texts||[]])C.id in ie&&(ie[C.id]=C.value);if(!Number.isFinite(ie.FREQ_START)||!Number.isFinite(ie.FREQ_END)||!Number.isFinite(ie.SWEEP_DURATION)||ie.FREQ_START<=0||ie.FREQ_END<=ie.FREQ_START||ie.SWEEP_DURATION<=0)throw Error("config")}catch{Object.assign(ie,ms),Qr("\u521D\u671F\u306E\u97F3\u58F0\u8A2D\u5B9A\u3092\u4F7F\u7528\u3057\u3066\u3044\u307E\u3059\u3002")}if(be=new Cp({startFrequency:ie.FREQ_START,endFrequency:ie.FREQ_END,duration:ie.SWEEP_DURATION,onUpdate:ys,onState:Op,onError:()=>Qr("\u518D\u751F\u3067\u304D\u307E\u305B\u3093\u3002\u97F3\u58F0\u8A2D\u5B9A\u3092\u78BA\u8A8D\u3057\u3066\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002")}),!(await Sp).ok){cs();return}if(gs(),q.dataset.audioState=be.state,Wr=(g=window.PlayableHostV1)==null?void 0:g.call(window,window,{phase:()=>be.state,start(){q.classList.remove("host-feed")},activity(v){q.classList.toggle("host-feed",!v),v||be.pause()}}),Wr!=null&&Wr.enabled){q.classList.add("host-feed");let v=document.createElement("section");v.className="feed-demo",v.setAttribute("aria-label","\u8033\u3068\u97F3\u6CE2\u306E\u7121\u97F3\u30C7\u30E2"),Wn(v,`<h1>${qn(ie.GAME_TITLE)}?</h1>${To()}`),e.append(v)}await _p()&&(document.documentElement.dataset.visualState="ready",q.classList.add("ready"))}Ip()}()}function xg(){let e=So.useRef(null);return So.useLayoutEffect(()=>{let t=!0;return fetch("./game.config.json",{cache:"no-store"}).then(n=>n.json()).then(n=>{if(t)return vg(e.current,n)}).catch(n=>{t&&(console.error(n),e.current.textContent="\u30B2\u30FC\u30E0\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093\u3067\u3057\u305F\u3002")}),()=>{t=!1}},[]),(0,ns.jsx)("div",{className:"game-scene-root",ref:e,style:{display:"contents"}})}dp.createRoot(document.getElementById("root")).render((0,ns.jsx)(xg,{}));})();
