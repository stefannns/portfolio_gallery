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

(()=>{var Kp=Object.create;var fu=Object.defineProperty;var qp=Object.getOwnPropertyDescriptor;var Zp=Object.getOwnPropertyNames;var Jp=Object.getPrototypeOf,eh=Object.prototype.hasOwnProperty;var Mt=(e,t)=>()=>(t||e((t={exports:{}}).exports,t),t.exports);var th=(e,t,n,r)=>{if(t&&typeof t=="object"||typeof t=="function")for(let i of Zp(t))!eh.call(e,i)&&i!==n&&fu(e,i,{get:()=>t[i],enumerable:!(r=qp(t,i))||r.enumerable});return e};var Mi=(e,t,n)=>(n=e!=null?Kp(Jp(e)):{},th(t||!e||!e.__esModule?fu(n,"default",{value:e,enumerable:!0}):n,e));var Cu=Mt(H=>{"use strict";var kr=Symbol.for("react.element"),nh=Symbol.for("react.portal"),rh=Symbol.for("react.fragment"),ih=Symbol.for("react.strict_mode"),oh=Symbol.for("react.profiler"),lh=Symbol.for("react.provider"),ah=Symbol.for("react.context"),sh=Symbol.for("react.forward_ref"),uh=Symbol.for("react.suspense"),ch=Symbol.for("react.memo"),dh=Symbol.for("react.lazy"),pu=Symbol.iterator;function fh(e){return e===null||typeof e!="object"?null:(e=pu&&e[pu]||e["@@iterator"],typeof e=="function"?e:null)}var gu={isMounted:function(){return!1},enqueueForceUpdate:function(){},enqueueReplaceState:function(){},enqueueSetState:function(){}},vu=Object.assign,yu={};function An(e,t,n){this.props=e,this.context=t,this.refs=yu,this.updater=n||gu}An.prototype.isReactComponent={};An.prototype.setState=function(e,t){if(typeof e!="object"&&typeof e!="function"&&e!=null)throw Error("setState(...): takes an object of state variables to update or a function which returns an object of state variables.");this.updater.enqueueSetState(this,e,t,"setState")};An.prototype.forceUpdate=function(e){this.updater.enqueueForceUpdate(this,e,"forceUpdate")};function wu(){}wu.prototype=An.prototype;function gl(e,t,n){this.props=e,this.context=t,this.refs=yu,this.updater=n||gu}var vl=gl.prototype=new wu;vl.constructor=gl;vu(vl,An.prototype);vl.isPureReactComponent=!0;var hu=Array.isArray,xu=Object.prototype.hasOwnProperty,yl={current:null},ku={key:!0,ref:!0,__self:!0,__source:!0};function Su(e,t,n){var r,i={},l=null,a=null;if(t!=null)for(r in t.ref!==void 0&&(a=t.ref),t.key!==void 0&&(l=""+t.key),t)xu.call(t,r)&&!ku.hasOwnProperty(r)&&(i[r]=t[r]);var c=arguments.length-2;if(c===1)i.children=n;else if(1<c){for(var d=Array(c),g=0;g<c;g++)d[g]=arguments[g+2];i.children=d}if(e&&e.defaultProps)for(r in c=e.defaultProps,c)i[r]===void 0&&(i[r]=c[r]);return{$$typeof:kr,type:e,key:l,ref:a,props:i,_owner:yl.current}}function ph(e,t){return{$$typeof:kr,type:e.type,key:t,ref:e.ref,props:e.props,_owner:e._owner}}function wl(e){return typeof e=="object"&&e!==null&&e.$$typeof===kr}function hh(e){var t={"=":"=0",":":"=2"};return"$"+e.replace(/[=:]/g,function(n){return t[n]})}var mu=/\/+/g;function ml(e,t){return typeof e=="object"&&e!==null&&e.key!=null?hh(""+e.key):t.toString(36)}function zi(e,t,n,r,i){var l=typeof e;(l==="undefined"||l==="boolean")&&(e=null);var a=!1;if(e===null)a=!0;else switch(l){case"string":case"number":a=!0;break;case"object":switch(e.$$typeof){case kr:case nh:a=!0}}if(a)return a=e,i=i(a),e=r===""?"."+ml(a,0):r,hu(i)?(n="",e!=null&&(n=e.replace(mu,"$&/")+"/"),zi(i,t,n,"",function(g){return g})):i!=null&&(wl(i)&&(i=ph(i,n+(!i.key||a&&a.key===i.key?"":(""+i.key).replace(mu,"$&/")+"/")+e)),t.push(i)),1;if(a=0,r=r===""?".":r+":",hu(e))for(var c=0;c<e.length;c++){l=e[c];var d=r+ml(l,c);a+=zi(l,t,n,d,i)}else if(d=fh(e),typeof d=="function")for(e=d.call(e),c=0;!(l=e.next()).done;)l=l.value,d=r+ml(l,c++),a+=zi(l,t,n,d,i);else if(l==="object")throw t=String(e),Error("Objects are not valid as a React child (found: "+(t==="[object Object]"?"object with keys {"+Object.keys(e).join(", ")+"}":t)+"). If you meant to render a collection of children, use an array instead.");return a}function Pi(e,t,n){if(e==null)return e;var r=[],i=0;return zi(e,r,"","",function(l){return t.call(n,l,i++)}),r}function mh(e){if(e._status===-1){var t=e._result;t=t(),t.then(function(n){(e._status===0||e._status===-1)&&(e._status=1,e._result=n)},function(n){(e._status===0||e._status===-1)&&(e._status=2,e._result=n)}),e._status===-1&&(e._status=0,e._result=t)}if(e._status===1)return e._result.default;throw e._result}var Ne={current:null},Li={transition:null},gh={ReactCurrentDispatcher:Ne,ReactCurrentBatchConfig:Li,ReactCurrentOwner:yl};function Eu(){throw Error("act(...) is not supported in production builds of React.")}H.Children={map:Pi,forEach:function(e,t,n){Pi(e,function(){t.apply(this,arguments)},n)},count:function(e){var t=0;return Pi(e,function(){t++}),t},toArray:function(e){return Pi(e,function(t){return t})||[]},only:function(e){if(!wl(e))throw Error("React.Children.only expected to receive a single React element child.");return e}};H.Component=An;H.Fragment=rh;H.Profiler=oh;H.PureComponent=gl;H.StrictMode=ih;H.Suspense=uh;H.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=gh;H.act=Eu;H.cloneElement=function(e,t,n){if(e==null)throw Error("React.cloneElement(...): The argument must be a React element, but you passed "+e+".");var r=vu({},e.props),i=e.key,l=e.ref,a=e._owner;if(t!=null){if(t.ref!==void 0&&(l=t.ref,a=yl.current),t.key!==void 0&&(i=""+t.key),e.type&&e.type.defaultProps)var c=e.type.defaultProps;for(d in t)xu.call(t,d)&&!ku.hasOwnProperty(d)&&(r[d]=t[d]===void 0&&c!==void 0?c[d]:t[d])}var d=arguments.length-2;if(d===1)r.children=n;else if(1<d){c=Array(d);for(var g=0;g<d;g++)c[g]=arguments[g+2];r.children=c}return{$$typeof:kr,type:e.type,key:i,ref:l,props:r,_owner:a}};H.createContext=function(e){return e={$$typeof:ah,_currentValue:e,_currentValue2:e,_threadCount:0,Provider:null,Consumer:null,_defaultValue:null,_globalName:null},e.Provider={$$typeof:lh,_context:e},e.Consumer=e};H.createElement=Su;H.createFactory=function(e){var t=Su.bind(null,e);return t.type=e,t};H.createRef=function(){return{current:null}};H.forwardRef=function(e){return{$$typeof:sh,render:e}};H.isValidElement=wl;H.lazy=function(e){return{$$typeof:dh,_payload:{_status:-1,_result:e},_init:mh}};H.memo=function(e,t){return{$$typeof:ch,type:e,compare:t===void 0?null:t}};H.startTransition=function(e){var t=Li.transition;Li.transition={};try{e()}finally{Li.transition=t}};H.unstable_act=Eu;H.useCallback=function(e,t){return Ne.current.useCallback(e,t)};H.useContext=function(e){return Ne.current.useContext(e)};H.useDebugValue=function(){};H.useDeferredValue=function(e){return Ne.current.useDeferredValue(e)};H.useEffect=function(e,t){return Ne.current.useEffect(e,t)};H.useId=function(){return Ne.current.useId()};H.useImperativeHandle=function(e,t,n){return Ne.current.useImperativeHandle(e,t,n)};H.useInsertionEffect=function(e,t){return Ne.current.useInsertionEffect(e,t)};H.useLayoutEffect=function(e,t){return Ne.current.useLayoutEffect(e,t)};H.useMemo=function(e,t){return Ne.current.useMemo(e,t)};H.useReducer=function(e,t,n){return Ne.current.useReducer(e,t,n)};H.useRef=function(e){return Ne.current.useRef(e)};H.useState=function(e){return Ne.current.useState(e)};H.useSyncExternalStore=function(e,t,n){return Ne.current.useSyncExternalStore(e,t,n)};H.useTransition=function(){return Ne.current.useTransition()};H.version="18.3.1"});var Ni=Mt((Im,_u)=>{"use strict";_u.exports=Cu()});var Au=Mt(K=>{"use strict";function El(e,t){var n=e.length;e.push(t);e:for(;0<n;){var r=n-1>>>1,i=e[r];if(0<Ri(i,t))e[r]=t,e[n]=i,n=r;else break e}}function lt(e){return e.length===0?null:e[0]}function bi(e){if(e.length===0)return null;var t=e[0],n=e.pop();if(n!==t){e[0]=n;e:for(var r=0,i=e.length,l=i>>>1;r<l;){var a=2*(r+1)-1,c=e[a],d=a+1,g=e[d];if(0>Ri(c,n))d<i&&0>Ri(g,c)?(e[r]=g,e[d]=n,r=d):(e[r]=c,e[a]=n,r=a);else if(d<i&&0>Ri(g,n))e[r]=g,e[d]=n,r=d;else break e}}return t}function Ri(e,t){var n=e.sortIndex-t.sortIndex;return n!==0?n:e.id-t.id}typeof performance=="object"&&typeof performance.now=="function"?(Mu=performance,K.unstable_now=function(){return Mu.now()}):(xl=Date,Pu=xl.now(),K.unstable_now=function(){return xl.now()-Pu});var Mu,xl,Pu,gt=[],Ut=[],vh=1,Ke=null,Ee=3,Ii=!1,fn=!1,Er=!1,Nu=typeof setTimeout=="function"?setTimeout:null,Ru=typeof clearTimeout=="function"?clearTimeout:null,zu=typeof setImmediate<"u"?setImmediate:null;typeof navigator<"u"&&navigator.scheduling!==void 0&&navigator.scheduling.isInputPending!==void 0&&navigator.scheduling.isInputPending.bind(navigator.scheduling);function Cl(e){for(var t=lt(Ut);t!==null;){if(t.callback===null)bi(Ut);else if(t.startTime<=e)bi(Ut),t.sortIndex=t.expirationTime,El(gt,t);else break;t=lt(Ut)}}function _l(e){if(Er=!1,Cl(e),!fn)if(lt(gt)!==null)fn=!0,Pl(Ml);else{var t=lt(Ut);t!==null&&zl(_l,t.startTime-e)}}function Ml(e,t){fn=!1,Er&&(Er=!1,Ru(Cr),Cr=-1),Ii=!0;var n=Ee;try{for(Cl(t),Ke=lt(gt);Ke!==null&&(!(Ke.expirationTime>t)||e&&!Iu());){var r=Ke.callback;if(typeof r=="function"){Ke.callback=null,Ee=Ke.priorityLevel;var i=r(Ke.expirationTime<=t);t=K.unstable_now(),typeof i=="function"?Ke.callback=i:Ke===lt(gt)&&bi(gt),Cl(t)}else bi(gt);Ke=lt(gt)}if(Ke!==null)var l=!0;else{var a=lt(Ut);a!==null&&zl(_l,a.startTime-t),l=!1}return l}finally{Ke=null,Ee=n,Ii=!1}}var Ai=!1,Ti=null,Cr=-1,Tu=5,bu=-1;function Iu(){return!(K.unstable_now()-bu<Tu)}function kl(){if(Ti!==null){var e=K.unstable_now();bu=e;var t=!0;try{t=Ti(!0,e)}finally{t?Sr():(Ai=!1,Ti=null)}}else Ai=!1}var Sr;typeof zu=="function"?Sr=function(){zu(kl)}:typeof MessageChannel<"u"?(Sl=new MessageChannel,Lu=Sl.port2,Sl.port1.onmessage=kl,Sr=function(){Lu.postMessage(null)}):Sr=function(){Nu(kl,0)};var Sl,Lu;function Pl(e){Ti=e,Ai||(Ai=!0,Sr())}function zl(e,t){Cr=Nu(function(){e(K.unstable_now())},t)}K.unstable_IdlePriority=5;K.unstable_ImmediatePriority=1;K.unstable_LowPriority=4;K.unstable_NormalPriority=3;K.unstable_Profiling=null;K.unstable_UserBlockingPriority=2;K.unstable_cancelCallback=function(e){e.callback=null};K.unstable_continueExecution=function(){fn||Ii||(fn=!0,Pl(Ml))};K.unstable_forceFrameRate=function(e){0>e||125<e?console.error("forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported"):Tu=0<e?Math.floor(1e3/e):5};K.unstable_getCurrentPriorityLevel=function(){return Ee};K.unstable_getFirstCallbackNode=function(){return lt(gt)};K.unstable_next=function(e){switch(Ee){case 1:case 2:case 3:var t=3;break;default:t=Ee}var n=Ee;Ee=t;try{return e()}finally{Ee=n}};K.unstable_pauseExecution=function(){};K.unstable_requestPaint=function(){};K.unstable_runWithPriority=function(e,t){switch(e){case 1:case 2:case 3:case 4:case 5:break;default:e=3}var n=Ee;Ee=e;try{return t()}finally{Ee=n}};K.unstable_scheduleCallback=function(e,t,n){var r=K.unstable_now();switch(typeof n=="object"&&n!==null?(n=n.delay,n=typeof n=="number"&&0<n?r+n:r):n=r,e){case 1:var i=-1;break;case 2:i=250;break;case 5:i=1073741823;break;case 4:i=1e4;break;default:i=5e3}return i=n+i,e={id:vh++,callback:t,priorityLevel:e,startTime:n,expirationTime:i,sortIndex:-1},n>r?(e.sortIndex=n,El(Ut,e),lt(gt)===null&&e===lt(Ut)&&(Er?(Ru(Cr),Cr=-1):Er=!0,zl(_l,n-r))):(e.sortIndex=i,El(gt,e),fn||Ii||(fn=!0,Pl(Ml))),e};K.unstable_shouldYield=Iu;K.unstable_wrapCallback=function(e){var t=Ee;return function(){var n=Ee;Ee=t;try{return e.apply(this,arguments)}finally{Ee=n}}}});var Ou=Mt((Fm,Fu)=>{"use strict";Fu.exports=Au()});var $f=Mt(Ge=>{"use strict";var yh=Ni(),We=Ou();function z(e){for(var t="https://reactjs.org/docs/error-decoder.html?invariant="+e,n=1;n<arguments.length;n++)t+="&args[]="+encodeURIComponent(arguments[n]);return"Minified React error #"+e+"; visit "+t+" for the full message or use the non-minified dev environment for full errors and additional helpful warnings."}var Hc=new Set,Qr={};function _n(e,t){nr(e,t),nr(e+"Capture",t)}function nr(e,t){for(Qr[e]=t,e=0;e<t.length;e++)Hc.add(t[e])}var Tt=!(typeof window>"u"||typeof window.document>"u"||typeof window.document.createElement>"u"),ql=Object.prototype.hasOwnProperty,wh=/^[:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD][:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\-.0-9\u00B7\u0300-\u036F\u203F-\u2040]*$/,Du={},Uu={};function xh(e){return ql.call(Uu,e)?!0:ql.call(Du,e)?!1:wh.test(e)?Uu[e]=!0:(Du[e]=!0,!1)}function kh(e,t,n,r){if(n!==null&&n.type===0)return!1;switch(typeof t){case"function":case"symbol":return!0;case"boolean":return r?!1:n!==null?!n.acceptsBooleans:(e=e.toLowerCase().slice(0,5),e!=="data-"&&e!=="aria-");default:return!1}}function Sh(e,t,n,r){if(t===null||typeof t>"u"||kh(e,t,n,r))return!0;if(r)return!1;if(n!==null)switch(n.type){case 3:return!t;case 4:return t===!1;case 5:return isNaN(t);case 6:return isNaN(t)||1>t}return!1}function be(e,t,n,r,i,l,a){this.acceptsBooleans=t===2||t===3||t===4,this.attributeName=r,this.attributeNamespace=i,this.mustUseProperty=n,this.propertyName=e,this.type=t,this.sanitizeURL=l,this.removeEmptyString=a}var ke={};"children dangerouslySetInnerHTML defaultValue defaultChecked innerHTML suppressContentEditableWarning suppressHydrationWarning style".split(" ").forEach(function(e){ke[e]=new be(e,0,!1,e,null,!1,!1)});[["acceptCharset","accept-charset"],["className","class"],["htmlFor","for"],["httpEquiv","http-equiv"]].forEach(function(e){var t=e[0];ke[t]=new be(t,1,!1,e[1],null,!1,!1)});["contentEditable","draggable","spellCheck","value"].forEach(function(e){ke[e]=new be(e,2,!1,e.toLowerCase(),null,!1,!1)});["autoReverse","externalResourcesRequired","focusable","preserveAlpha"].forEach(function(e){ke[e]=new be(e,2,!1,e,null,!1,!1)});"allowFullScreen async autoFocus autoPlay controls default defer disabled disablePictureInPicture disableRemotePlayback formNoValidate hidden loop noModule noValidate open playsInline readOnly required reversed scoped seamless itemScope".split(" ").forEach(function(e){ke[e]=new be(e,3,!1,e.toLowerCase(),null,!1,!1)});["checked","multiple","muted","selected"].forEach(function(e){ke[e]=new be(e,3,!0,e,null,!1,!1)});["capture","download"].forEach(function(e){ke[e]=new be(e,4,!1,e,null,!1,!1)});["cols","rows","size","span"].forEach(function(e){ke[e]=new be(e,6,!1,e,null,!1,!1)});["rowSpan","start"].forEach(function(e){ke[e]=new be(e,5,!1,e.toLowerCase(),null,!1,!1)});var Va=/[\-:]([a-z])/g;function Ha(e){return e[1].toUpperCase()}"accent-height alignment-baseline arabic-form baseline-shift cap-height clip-path clip-rule color-interpolation color-interpolation-filters color-profile color-rendering dominant-baseline enable-background fill-opacity fill-rule flood-color flood-opacity font-family font-size font-size-adjust font-stretch font-style font-variant font-weight glyph-name glyph-orientation-horizontal glyph-orientation-vertical horiz-adv-x horiz-origin-x image-rendering letter-spacing lighting-color marker-end marker-mid marker-start overline-position overline-thickness paint-order panose-1 pointer-events rendering-intent shape-rendering stop-color stop-opacity strikethrough-position strikethrough-thickness stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width text-anchor text-decoration text-rendering underline-position underline-thickness unicode-bidi unicode-range units-per-em v-alphabetic v-hanging v-ideographic v-mathematical vector-effect vert-adv-y vert-origin-x vert-origin-y word-spacing writing-mode xmlns:xlink x-height".split(" ").forEach(function(e){var t=e.replace(Va,Ha);ke[t]=new be(t,1,!1,e,null,!1,!1)});"xlink:actuate xlink:arcrole xlink:role xlink:show xlink:title xlink:type".split(" ").forEach(function(e){var t=e.replace(Va,Ha);ke[t]=new be(t,1,!1,e,"http://www.w3.org/1999/xlink",!1,!1)});["xml:base","xml:lang","xml:space"].forEach(function(e){var t=e.replace(Va,Ha);ke[t]=new be(t,1,!1,e,"http://www.w3.org/XML/1998/namespace",!1,!1)});["tabIndex","crossOrigin"].forEach(function(e){ke[e]=new be(e,1,!1,e.toLowerCase(),null,!1,!1)});ke.xlinkHref=new be("xlinkHref",1,!1,"xlink:href","http://www.w3.org/1999/xlink",!0,!1);["src","href","action","formAction"].forEach(function(e){ke[e]=new be(e,1,!1,e.toLowerCase(),null,!0,!0)});function Wa(e,t,n,r){var i=ke.hasOwnProperty(t)?ke[t]:null;(i!==null?i.type!==0:r||!(2<t.length)||t[0]!=="o"&&t[0]!=="O"||t[1]!=="n"&&t[1]!=="N")&&(Sh(t,n,i,r)&&(n=null),r||i===null?xh(t)&&(n===null?e.removeAttribute(t):e.setAttribute(t,""+n)):i.mustUseProperty?e[i.propertyName]=n===null?i.type===3?!1:"":n:(t=i.attributeName,r=i.attributeNamespace,n===null?e.removeAttribute(t):(i=i.type,n=i===3||i===4&&n===!0?"":""+n,r?e.setAttributeNS(r,t,n):e.setAttribute(t,n))))}var Ft=yh.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED,Fi=Symbol.for("react.element"),Dn=Symbol.for("react.portal"),Un=Symbol.for("react.fragment"),Qa=Symbol.for("react.strict_mode"),Zl=Symbol.for("react.profiler"),Wc=Symbol.for("react.provider"),Qc=Symbol.for("react.context"),Ga=Symbol.for("react.forward_ref"),Jl=Symbol.for("react.suspense"),ea=Symbol.for("react.suspense_list"),Ya=Symbol.for("react.memo"),Bt=Symbol.for("react.lazy");Symbol.for("react.scope");Symbol.for("react.debug_trace_mode");var Gc=Symbol.for("react.offscreen");Symbol.for("react.legacy_hidden");Symbol.for("react.cache");Symbol.for("react.tracing_marker");var ju=Symbol.iterator;function _r(e){return e===null||typeof e!="object"?null:(e=ju&&e[ju]||e["@@iterator"],typeof e=="function"?e:null)}var ie=Object.assign,Ll;function br(e){if(Ll===void 0)try{throw Error()}catch(n){var t=n.stack.trim().match(/\n( *(at )?)/);Ll=t&&t[1]||""}return`
`+Ll+e}var Nl=!1;function Rl(e,t){if(!e||Nl)return"";Nl=!0;var n=Error.prepareStackTrace;Error.prepareStackTrace=void 0;try{if(t)if(t=function(){throw Error()},Object.defineProperty(t.prototype,"props",{set:function(){throw Error()}}),typeof Reflect=="object"&&Reflect.construct){try{Reflect.construct(t,[])}catch(g){var r=g}Reflect.construct(e,[],t)}else{try{t.call()}catch(g){r=g}e.call(t.prototype)}else{try{throw Error()}catch(g){r=g}e()}}catch(g){if(g&&r&&typeof g.stack=="string"){for(var i=g.stack.split(`
`),l=r.stack.split(`
`),a=i.length-1,c=l.length-1;1<=a&&0<=c&&i[a]!==l[c];)c--;for(;1<=a&&0<=c;a--,c--)if(i[a]!==l[c]){if(a!==1||c!==1)do if(a--,c--,0>c||i[a]!==l[c]){var d=`
`+i[a].replace(" at new "," at ");return e.displayName&&d.includes("<anonymous>")&&(d=d.replace("<anonymous>",e.displayName)),d}while(1<=a&&0<=c);break}}}finally{Nl=!1,Error.prepareStackTrace=n}return(e=e?e.displayName||e.name:"")?br(e):""}function Eh(e){switch(e.tag){case 5:return br(e.type);case 16:return br("Lazy");case 13:return br("Suspense");case 19:return br("SuspenseList");case 0:case 2:case 15:return e=Rl(e.type,!1),e;case 11:return e=Rl(e.type.render,!1),e;case 1:return e=Rl(e.type,!0),e;default:return""}}function ta(e){if(e==null)return null;if(typeof e=="function")return e.displayName||e.name||null;if(typeof e=="string")return e;switch(e){case Un:return"Fragment";case Dn:return"Portal";case Zl:return"Profiler";case Qa:return"StrictMode";case Jl:return"Suspense";case ea:return"SuspenseList"}if(typeof e=="object")switch(e.$$typeof){case Qc:return(e.displayName||"Context")+".Consumer";case Wc:return(e._context.displayName||"Context")+".Provider";case Ga:var t=e.render;return e=e.displayName,e||(e=t.displayName||t.name||"",e=e!==""?"ForwardRef("+e+")":"ForwardRef"),e;case Ya:return t=e.displayName||null,t!==null?t:ta(e.type)||"Memo";case Bt:t=e._payload,e=e._init;try{return ta(e(t))}catch{}}return null}function Ch(e){var t=e.type;switch(e.tag){case 24:return"Cache";case 9:return(t.displayName||"Context")+".Consumer";case 10:return(t._context.displayName||"Context")+".Provider";case 18:return"DehydratedFragment";case 11:return e=t.render,e=e.displayName||e.name||"",t.displayName||(e!==""?"ForwardRef("+e+")":"ForwardRef");case 7:return"Fragment";case 5:return t;case 4:return"Portal";case 3:return"Root";case 6:return"Text";case 16:return ta(t);case 8:return t===Qa?"StrictMode":"Mode";case 22:return"Offscreen";case 12:return"Profiler";case 21:return"Scope";case 13:return"Suspense";case 19:return"SuspenseList";case 25:return"TracingMarker";case 1:case 0:case 17:case 2:case 14:case 15:if(typeof t=="function")return t.displayName||t.name||null;if(typeof t=="string")return t}return null}function tn(e){switch(typeof e){case"boolean":case"number":case"string":case"undefined":return e;case"object":return e;default:return""}}function Yc(e){var t=e.type;return(e=e.nodeName)&&e.toLowerCase()==="input"&&(t==="checkbox"||t==="radio")}function _h(e){var t=Yc(e)?"checked":"value",n=Object.getOwnPropertyDescriptor(e.constructor.prototype,t),r=""+e[t];if(!e.hasOwnProperty(t)&&typeof n<"u"&&typeof n.get=="function"&&typeof n.set=="function"){var i=n.get,l=n.set;return Object.defineProperty(e,t,{configurable:!0,get:function(){return i.call(this)},set:function(a){r=""+a,l.call(this,a)}}),Object.defineProperty(e,t,{enumerable:n.enumerable}),{getValue:function(){return r},setValue:function(a){r=""+a},stopTracking:function(){e._valueTracker=null,delete e[t]}}}}function Oi(e){e._valueTracker||(e._valueTracker=_h(e))}function Xc(e){if(!e)return!1;var t=e._valueTracker;if(!t)return!0;var n=t.getValue(),r="";return e&&(r=Yc(e)?e.checked?"true":"false":e.value),e=r,e!==n?(t.setValue(e),!0):!1}function fo(e){if(e=e||(typeof document<"u"?document:void 0),typeof e>"u")return null;try{return e.activeElement||e.body}catch{return e.body}}function na(e,t){var n=t.checked;return ie({},t,{defaultChecked:void 0,defaultValue:void 0,value:void 0,checked:n??e._wrapperState.initialChecked})}function Bu(e,t){var n=t.defaultValue==null?"":t.defaultValue,r=t.checked!=null?t.checked:t.defaultChecked;n=tn(t.value!=null?t.value:n),e._wrapperState={initialChecked:r,initialValue:n,controlled:t.type==="checkbox"||t.type==="radio"?t.checked!=null:t.value!=null}}function Kc(e,t){t=t.checked,t!=null&&Wa(e,"checked",t,!1)}function ra(e,t){Kc(e,t);var n=tn(t.value),r=t.type;if(n!=null)r==="number"?(n===0&&e.value===""||e.value!=n)&&(e.value=""+n):e.value!==""+n&&(e.value=""+n);else if(r==="submit"||r==="reset"){e.removeAttribute("value");return}t.hasOwnProperty("value")?ia(e,t.type,n):t.hasOwnProperty("defaultValue")&&ia(e,t.type,tn(t.defaultValue)),t.checked==null&&t.defaultChecked!=null&&(e.defaultChecked=!!t.defaultChecked)}function $u(e,t,n){if(t.hasOwnProperty("value")||t.hasOwnProperty("defaultValue")){var r=t.type;if(!(r!=="submit"&&r!=="reset"||t.value!==void 0&&t.value!==null))return;t=""+e._wrapperState.initialValue,n||t===e.value||(e.value=t),e.defaultValue=t}n=e.name,n!==""&&(e.name=""),e.defaultChecked=!!e._wrapperState.initialChecked,n!==""&&(e.name=n)}function ia(e,t,n){(t!=="number"||fo(e.ownerDocument)!==e)&&(n==null?e.defaultValue=""+e._wrapperState.initialValue:e.defaultValue!==""+n&&(e.defaultValue=""+n))}var Ir=Array.isArray;function Kn(e,t,n,r){if(e=e.options,t){t={};for(var i=0;i<n.length;i++)t["$"+n[i]]=!0;for(n=0;n<e.length;n++)i=t.hasOwnProperty("$"+e[n].value),e[n].selected!==i&&(e[n].selected=i),i&&r&&(e[n].defaultSelected=!0)}else{for(n=""+tn(n),t=null,i=0;i<e.length;i++){if(e[i].value===n){e[i].selected=!0,r&&(e[i].defaultSelected=!0);return}t!==null||e[i].disabled||(t=e[i])}t!==null&&(t.selected=!0)}}function oa(e,t){if(t.dangerouslySetInnerHTML!=null)throw Error(z(91));return ie({},t,{value:void 0,defaultValue:void 0,children:""+e._wrapperState.initialValue})}function Vu(e,t){var n=t.value;if(n==null){if(n=t.children,t=t.defaultValue,n!=null){if(t!=null)throw Error(z(92));if(Ir(n)){if(1<n.length)throw Error(z(93));n=n[0]}t=n}t==null&&(t=""),n=t}e._wrapperState={initialValue:tn(n)}}function qc(e,t){var n=tn(t.value),r=tn(t.defaultValue);n!=null&&(n=""+n,n!==e.value&&(e.value=n),t.defaultValue==null&&e.defaultValue!==n&&(e.defaultValue=n)),r!=null&&(e.defaultValue=""+r)}function Hu(e){var t=e.textContent;t===e._wrapperState.initialValue&&t!==""&&t!==null&&(e.value=t)}function Zc(e){switch(e){case"svg":return"http://www.w3.org/2000/svg";case"math":return"http://www.w3.org/1998/Math/MathML";default:return"http://www.w3.org/1999/xhtml"}}function la(e,t){return e==null||e==="http://www.w3.org/1999/xhtml"?Zc(t):e==="http://www.w3.org/2000/svg"&&t==="foreignObject"?"http://www.w3.org/1999/xhtml":e}var Di,Jc=function(e){return typeof MSApp<"u"&&MSApp.execUnsafeLocalFunction?function(t,n,r,i){MSApp.execUnsafeLocalFunction(function(){return e(t,n,r,i)})}:e}(function(e,t){if(e.namespaceURI!=="http://www.w3.org/2000/svg"||"innerHTML"in e)e.innerHTML=t;else{for(Di=Di||document.createElement("div"),Di.innerHTML="<svg>"+t.valueOf().toString()+"</svg>",t=Di.firstChild;e.firstChild;)e.removeChild(e.firstChild);for(;t.firstChild;)e.appendChild(t.firstChild)}});function Gr(e,t){if(t){var n=e.firstChild;if(n&&n===e.lastChild&&n.nodeType===3){n.nodeValue=t;return}}e.textContent=t}var Or={animationIterationCount:!0,aspectRatio:!0,borderImageOutset:!0,borderImageSlice:!0,borderImageWidth:!0,boxFlex:!0,boxFlexGroup:!0,boxOrdinalGroup:!0,columnCount:!0,columns:!0,flex:!0,flexGrow:!0,flexPositive:!0,flexShrink:!0,flexNegative:!0,flexOrder:!0,gridArea:!0,gridRow:!0,gridRowEnd:!0,gridRowSpan:!0,gridRowStart:!0,gridColumn:!0,gridColumnEnd:!0,gridColumnSpan:!0,gridColumnStart:!0,fontWeight:!0,lineClamp:!0,lineHeight:!0,opacity:!0,order:!0,orphans:!0,tabSize:!0,widows:!0,zIndex:!0,zoom:!0,fillOpacity:!0,floodOpacity:!0,stopOpacity:!0,strokeDasharray:!0,strokeDashoffset:!0,strokeMiterlimit:!0,strokeOpacity:!0,strokeWidth:!0},Mh=["Webkit","ms","Moz","O"];Object.keys(Or).forEach(function(e){Mh.forEach(function(t){t=t+e.charAt(0).toUpperCase()+e.substring(1),Or[t]=Or[e]})});function ed(e,t,n){return t==null||typeof t=="boolean"||t===""?"":n||typeof t!="number"||t===0||Or.hasOwnProperty(e)&&Or[e]?(""+t).trim():t+"px"}function td(e,t){e=e.style;for(var n in t)if(t.hasOwnProperty(n)){var r=n.indexOf("--")===0,i=ed(n,t[n],r);n==="float"&&(n="cssFloat"),r?e.setProperty(n,i):e[n]=i}}var Ph=ie({menuitem:!0},{area:!0,base:!0,br:!0,col:!0,embed:!0,hr:!0,img:!0,input:!0,keygen:!0,link:!0,meta:!0,param:!0,source:!0,track:!0,wbr:!0});function aa(e,t){if(t){if(Ph[e]&&(t.children!=null||t.dangerouslySetInnerHTML!=null))throw Error(z(137,e));if(t.dangerouslySetInnerHTML!=null){if(t.children!=null)throw Error(z(60));if(typeof t.dangerouslySetInnerHTML!="object"||!("__html"in t.dangerouslySetInnerHTML))throw Error(z(61))}if(t.style!=null&&typeof t.style!="object")throw Error(z(62))}}function sa(e,t){if(e.indexOf("-")===-1)return typeof t.is=="string";switch(e){case"annotation-xml":case"color-profile":case"font-face":case"font-face-src":case"font-face-uri":case"font-face-format":case"font-face-name":case"missing-glyph":return!1;default:return!0}}var ua=null;function Xa(e){return e=e.target||e.srcElement||window,e.correspondingUseElement&&(e=e.correspondingUseElement),e.nodeType===3?e.parentNode:e}var ca=null,qn=null,Zn=null;function Wu(e){if(e=di(e)){if(typeof ca!="function")throw Error(z(280));var t=e.stateNode;t&&(t=jo(t),ca(e.stateNode,e.type,t))}}function nd(e){qn?Zn?Zn.push(e):Zn=[e]:qn=e}function rd(){if(qn){var e=qn,t=Zn;if(Zn=qn=null,Wu(e),t)for(e=0;e<t.length;e++)Wu(t[e])}}function id(e,t){return e(t)}function od(){}var Tl=!1;function ld(e,t,n){if(Tl)return e(t,n);Tl=!0;try{return id(e,t,n)}finally{Tl=!1,(qn!==null||Zn!==null)&&(od(),rd())}}function Yr(e,t){var n=e.stateNode;if(n===null)return null;var r=jo(n);if(r===null)return null;n=r[t];e:switch(t){case"onClick":case"onClickCapture":case"onDoubleClick":case"onDoubleClickCapture":case"onMouseDown":case"onMouseDownCapture":case"onMouseMove":case"onMouseMoveCapture":case"onMouseUp":case"onMouseUpCapture":case"onMouseEnter":(r=!r.disabled)||(e=e.type,r=!(e==="button"||e==="input"||e==="select"||e==="textarea")),e=!r;break e;default:e=!1}if(e)return null;if(n&&typeof n!="function")throw Error(z(231,t,typeof n));return n}var da=!1;if(Tt)try{Fn={},Object.defineProperty(Fn,"passive",{get:function(){da=!0}}),window.addEventListener("test",Fn,Fn),window.removeEventListener("test",Fn,Fn)}catch{da=!1}var Fn;function zh(e,t,n,r,i,l,a,c,d){var g=Array.prototype.slice.call(arguments,3);try{t.apply(n,g)}catch(C){this.onError(C)}}var Dr=!1,po=null,ho=!1,fa=null,Lh={onError:function(e){Dr=!0,po=e}};function Nh(e,t,n,r,i,l,a,c,d){Dr=!1,po=null,zh.apply(Lh,arguments)}function Rh(e,t,n,r,i,l,a,c,d){if(Nh.apply(this,arguments),Dr){if(Dr){var g=po;Dr=!1,po=null}else throw Error(z(198));ho||(ho=!0,fa=g)}}function Mn(e){var t=e,n=e;if(e.alternate)for(;t.return;)t=t.return;else{e=t;do t=e,t.flags&4098&&(n=t.return),e=t.return;while(e)}return t.tag===3?n:null}function ad(e){if(e.tag===13){var t=e.memoizedState;if(t===null&&(e=e.alternate,e!==null&&(t=e.memoizedState)),t!==null)return t.dehydrated}return null}function Qu(e){if(Mn(e)!==e)throw Error(z(188))}function Th(e){var t=e.alternate;if(!t){if(t=Mn(e),t===null)throw Error(z(188));return t!==e?null:e}for(var n=e,r=t;;){var i=n.return;if(i===null)break;var l=i.alternate;if(l===null){if(r=i.return,r!==null){n=r;continue}break}if(i.child===l.child){for(l=i.child;l;){if(l===n)return Qu(i),e;if(l===r)return Qu(i),t;l=l.sibling}throw Error(z(188))}if(n.return!==r.return)n=i,r=l;else{for(var a=!1,c=i.child;c;){if(c===n){a=!0,n=i,r=l;break}if(c===r){a=!0,r=i,n=l;break}c=c.sibling}if(!a){for(c=l.child;c;){if(c===n){a=!0,n=l,r=i;break}if(c===r){a=!0,r=l,n=i;break}c=c.sibling}if(!a)throw Error(z(189))}}if(n.alternate!==r)throw Error(z(190))}if(n.tag!==3)throw Error(z(188));return n.stateNode.current===n?e:t}function sd(e){return e=Th(e),e!==null?ud(e):null}function ud(e){if(e.tag===5||e.tag===6)return e;for(e=e.child;e!==null;){var t=ud(e);if(t!==null)return t;e=e.sibling}return null}var cd=We.unstable_scheduleCallback,Gu=We.unstable_cancelCallback,bh=We.unstable_shouldYield,Ih=We.unstable_requestPaint,ce=We.unstable_now,Ah=We.unstable_getCurrentPriorityLevel,Ka=We.unstable_ImmediatePriority,dd=We.unstable_UserBlockingPriority,mo=We.unstable_NormalPriority,Fh=We.unstable_LowPriority,fd=We.unstable_IdlePriority,Fo=null,xt=null;function Oh(e){if(xt&&typeof xt.onCommitFiberRoot=="function")try{xt.onCommitFiberRoot(Fo,e,void 0,(e.current.flags&128)===128)}catch{}}var dt=Math.clz32?Math.clz32:jh,Dh=Math.log,Uh=Math.LN2;function jh(e){return e>>>=0,e===0?32:31-(Dh(e)/Uh|0)|0}var Ui=64,ji=4194304;function Ar(e){switch(e&-e){case 1:return 1;case 2:return 2;case 4:return 4;case 8:return 8;case 16:return 16;case 32:return 32;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return e&4194240;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return e&130023424;case 134217728:return 134217728;case 268435456:return 268435456;case 536870912:return 536870912;case 1073741824:return 1073741824;default:return e}}function go(e,t){var n=e.pendingLanes;if(n===0)return 0;var r=0,i=e.suspendedLanes,l=e.pingedLanes,a=n&268435455;if(a!==0){var c=a&~i;c!==0?r=Ar(c):(l&=a,l!==0&&(r=Ar(l)))}else a=n&~i,a!==0?r=Ar(a):l!==0&&(r=Ar(l));if(r===0)return 0;if(t!==0&&t!==r&&!(t&i)&&(i=r&-r,l=t&-t,i>=l||i===16&&(l&4194240)!==0))return t;if(r&4&&(r|=n&16),t=e.entangledLanes,t!==0)for(e=e.entanglements,t&=r;0<t;)n=31-dt(t),i=1<<n,r|=e[n],t&=~i;return r}function Bh(e,t){switch(e){case 1:case 2:case 4:return t+250;case 8:case 16:case 32:case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return t+5e3;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return-1;case 134217728:case 268435456:case 536870912:case 1073741824:return-1;default:return-1}}function $h(e,t){for(var n=e.suspendedLanes,r=e.pingedLanes,i=e.expirationTimes,l=e.pendingLanes;0<l;){var a=31-dt(l),c=1<<a,d=i[a];d===-1?(!(c&n)||c&r)&&(i[a]=Bh(c,t)):d<=t&&(e.expiredLanes|=c),l&=~c}}function pa(e){return e=e.pendingLanes&-1073741825,e!==0?e:e&1073741824?1073741824:0}function pd(){var e=Ui;return Ui<<=1,!(Ui&4194240)&&(Ui=64),e}function bl(e){for(var t=[],n=0;31>n;n++)t.push(e);return t}function ui(e,t,n){e.pendingLanes|=t,t!==536870912&&(e.suspendedLanes=0,e.pingedLanes=0),e=e.eventTimes,t=31-dt(t),e[t]=n}function Vh(e,t){var n=e.pendingLanes&~t;e.pendingLanes=t,e.suspendedLanes=0,e.pingedLanes=0,e.expiredLanes&=t,e.mutableReadLanes&=t,e.entangledLanes&=t,t=e.entanglements;var r=e.eventTimes;for(e=e.expirationTimes;0<n;){var i=31-dt(n),l=1<<i;t[i]=0,r[i]=-1,e[i]=-1,n&=~l}}function qa(e,t){var n=e.entangledLanes|=t;for(e=e.entanglements;n;){var r=31-dt(n),i=1<<r;i&t|e[r]&t&&(e[r]|=t),n&=~i}}var Y=0;function hd(e){return e&=-e,1<e?4<e?e&268435455?16:536870912:4:1}var md,Za,gd,vd,yd,ha=!1,Bi=[],Gt=null,Yt=null,Xt=null,Xr=new Map,Kr=new Map,Vt=[],Hh="mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset submit".split(" ");function Yu(e,t){switch(e){case"focusin":case"focusout":Gt=null;break;case"dragenter":case"dragleave":Yt=null;break;case"mouseover":case"mouseout":Xt=null;break;case"pointerover":case"pointerout":Xr.delete(t.pointerId);break;case"gotpointercapture":case"lostpointercapture":Kr.delete(t.pointerId)}}function Mr(e,t,n,r,i,l){return e===null||e.nativeEvent!==l?(e={blockedOn:t,domEventName:n,eventSystemFlags:r,nativeEvent:l,targetContainers:[i]},t!==null&&(t=di(t),t!==null&&Za(t)),e):(e.eventSystemFlags|=r,t=e.targetContainers,i!==null&&t.indexOf(i)===-1&&t.push(i),e)}function Wh(e,t,n,r,i){switch(t){case"focusin":return Gt=Mr(Gt,e,t,n,r,i),!0;case"dragenter":return Yt=Mr(Yt,e,t,n,r,i),!0;case"mouseover":return Xt=Mr(Xt,e,t,n,r,i),!0;case"pointerover":var l=i.pointerId;return Xr.set(l,Mr(Xr.get(l)||null,e,t,n,r,i)),!0;case"gotpointercapture":return l=i.pointerId,Kr.set(l,Mr(Kr.get(l)||null,e,t,n,r,i)),!0}return!1}function wd(e){var t=mn(e.target);if(t!==null){var n=Mn(t);if(n!==null){if(t=n.tag,t===13){if(t=ad(n),t!==null){e.blockedOn=t,yd(e.priority,function(){gd(n)});return}}else if(t===3&&n.stateNode.current.memoizedState.isDehydrated){e.blockedOn=n.tag===3?n.stateNode.containerInfo:null;return}}}e.blockedOn=null}function to(e){if(e.blockedOn!==null)return!1;for(var t=e.targetContainers;0<t.length;){var n=ma(e.domEventName,e.eventSystemFlags,t[0],e.nativeEvent);if(n===null){n=e.nativeEvent;var r=new n.constructor(n.type,n);ua=r,n.target.dispatchEvent(r),ua=null}else return t=di(n),t!==null&&Za(t),e.blockedOn=n,!1;t.shift()}return!0}function Xu(e,t,n){to(e)&&n.delete(t)}function Qh(){ha=!1,Gt!==null&&to(Gt)&&(Gt=null),Yt!==null&&to(Yt)&&(Yt=null),Xt!==null&&to(Xt)&&(Xt=null),Xr.forEach(Xu),Kr.forEach(Xu)}function Pr(e,t){e.blockedOn===t&&(e.blockedOn=null,ha||(ha=!0,We.unstable_scheduleCallback(We.unstable_NormalPriority,Qh)))}function qr(e){function t(i){return Pr(i,e)}if(0<Bi.length){Pr(Bi[0],e);for(var n=1;n<Bi.length;n++){var r=Bi[n];r.blockedOn===e&&(r.blockedOn=null)}}for(Gt!==null&&Pr(Gt,e),Yt!==null&&Pr(Yt,e),Xt!==null&&Pr(Xt,e),Xr.forEach(t),Kr.forEach(t),n=0;n<Vt.length;n++)r=Vt[n],r.blockedOn===e&&(r.blockedOn=null);for(;0<Vt.length&&(n=Vt[0],n.blockedOn===null);)wd(n),n.blockedOn===null&&Vt.shift()}var Jn=Ft.ReactCurrentBatchConfig,vo=!0;function Gh(e,t,n,r){var i=Y,l=Jn.transition;Jn.transition=null;try{Y=1,Ja(e,t,n,r)}finally{Y=i,Jn.transition=l}}function Yh(e,t,n,r){var i=Y,l=Jn.transition;Jn.transition=null;try{Y=4,Ja(e,t,n,r)}finally{Y=i,Jn.transition=l}}function Ja(e,t,n,r){if(vo){var i=ma(e,t,n,r);if(i===null)jl(e,t,r,yo,n),Yu(e,r);else if(Wh(i,e,t,n,r))r.stopPropagation();else if(Yu(e,r),t&4&&-1<Hh.indexOf(e)){for(;i!==null;){var l=di(i);if(l!==null&&md(l),l=ma(e,t,n,r),l===null&&jl(e,t,r,yo,n),l===i)break;i=l}i!==null&&r.stopPropagation()}else jl(e,t,r,null,n)}}var yo=null;function ma(e,t,n,r){if(yo=null,e=Xa(r),e=mn(e),e!==null)if(t=Mn(e),t===null)e=null;else if(n=t.tag,n===13){if(e=ad(t),e!==null)return e;e=null}else if(n===3){if(t.stateNode.current.memoizedState.isDehydrated)return t.tag===3?t.stateNode.containerInfo:null;e=null}else t!==e&&(e=null);return yo=e,null}function xd(e){switch(e){case"cancel":case"click":case"close":case"contextmenu":case"copy":case"cut":case"auxclick":case"dblclick":case"dragend":case"dragstart":case"drop":case"focusin":case"focusout":case"input":case"invalid":case"keydown":case"keypress":case"keyup":case"mousedown":case"mouseup":case"paste":case"pause":case"play":case"pointercancel":case"pointerdown":case"pointerup":case"ratechange":case"reset":case"resize":case"seeked":case"submit":case"touchcancel":case"touchend":case"touchstart":case"volumechange":case"change":case"selectionchange":case"textInput":case"compositionstart":case"compositionend":case"compositionupdate":case"beforeblur":case"afterblur":case"beforeinput":case"blur":case"fullscreenchange":case"focus":case"hashchange":case"popstate":case"select":case"selectstart":return 1;case"drag":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"mousemove":case"mouseout":case"mouseover":case"pointermove":case"pointerout":case"pointerover":case"scroll":case"toggle":case"touchmove":case"wheel":case"mouseenter":case"mouseleave":case"pointerenter":case"pointerleave":return 4;case"message":switch(Ah()){case Ka:return 1;case dd:return 4;case mo:case Fh:return 16;case fd:return 536870912;default:return 16}default:return 16}}var Wt=null,es=null,no=null;function kd(){if(no)return no;var e,t=es,n=t.length,r,i="value"in Wt?Wt.value:Wt.textContent,l=i.length;for(e=0;e<n&&t[e]===i[e];e++);var a=n-e;for(r=1;r<=a&&t[n-r]===i[l-r];r++);return no=i.slice(e,1<r?1-r:void 0)}function ro(e){var t=e.keyCode;return"charCode"in e?(e=e.charCode,e===0&&t===13&&(e=13)):e=t,e===10&&(e=13),32<=e||e===13?e:0}function $i(){return!0}function Ku(){return!1}function Qe(e){function t(n,r,i,l,a){this._reactName=n,this._targetInst=i,this.type=r,this.nativeEvent=l,this.target=a,this.currentTarget=null;for(var c in e)e.hasOwnProperty(c)&&(n=e[c],this[c]=n?n(l):l[c]);return this.isDefaultPrevented=(l.defaultPrevented!=null?l.defaultPrevented:l.returnValue===!1)?$i:Ku,this.isPropagationStopped=Ku,this}return ie(t.prototype,{preventDefault:function(){this.defaultPrevented=!0;var n=this.nativeEvent;n&&(n.preventDefault?n.preventDefault():typeof n.returnValue!="unknown"&&(n.returnValue=!1),this.isDefaultPrevented=$i)},stopPropagation:function(){var n=this.nativeEvent;n&&(n.stopPropagation?n.stopPropagation():typeof n.cancelBubble!="unknown"&&(n.cancelBubble=!0),this.isPropagationStopped=$i)},persist:function(){},isPersistent:$i}),t}var ur={eventPhase:0,bubbles:0,cancelable:0,timeStamp:function(e){return e.timeStamp||Date.now()},defaultPrevented:0,isTrusted:0},ts=Qe(ur),ci=ie({},ur,{view:0,detail:0}),Xh=Qe(ci),Il,Al,zr,Oo=ie({},ci,{screenX:0,screenY:0,clientX:0,clientY:0,pageX:0,pageY:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,getModifierState:ns,button:0,buttons:0,relatedTarget:function(e){return e.relatedTarget===void 0?e.fromElement===e.srcElement?e.toElement:e.fromElement:e.relatedTarget},movementX:function(e){return"movementX"in e?e.movementX:(e!==zr&&(zr&&e.type==="mousemove"?(Il=e.screenX-zr.screenX,Al=e.screenY-zr.screenY):Al=Il=0,zr=e),Il)},movementY:function(e){return"movementY"in e?e.movementY:Al}}),qu=Qe(Oo),Kh=ie({},Oo,{dataTransfer:0}),qh=Qe(Kh),Zh=ie({},ci,{relatedTarget:0}),Fl=Qe(Zh),Jh=ie({},ur,{animationName:0,elapsedTime:0,pseudoElement:0}),e0=Qe(Jh),t0=ie({},ur,{clipboardData:function(e){return"clipboardData"in e?e.clipboardData:window.clipboardData}}),n0=Qe(t0),r0=ie({},ur,{data:0}),Zu=Qe(r0),i0={Esc:"Escape",Spacebar:" ",Left:"ArrowLeft",Up:"ArrowUp",Right:"ArrowRight",Down:"ArrowDown",Del:"Delete",Win:"OS",Menu:"ContextMenu",Apps:"ContextMenu",Scroll:"ScrollLock",MozPrintableKey:"Unidentified"},o0={8:"Backspace",9:"Tab",12:"Clear",13:"Enter",16:"Shift",17:"Control",18:"Alt",19:"Pause",20:"CapsLock",27:"Escape",32:" ",33:"PageUp",34:"PageDown",35:"End",36:"Home",37:"ArrowLeft",38:"ArrowUp",39:"ArrowRight",40:"ArrowDown",45:"Insert",46:"Delete",112:"F1",113:"F2",114:"F3",115:"F4",116:"F5",117:"F6",118:"F7",119:"F8",120:"F9",121:"F10",122:"F11",123:"F12",144:"NumLock",145:"ScrollLock",224:"Meta"},l0={Alt:"altKey",Control:"ctrlKey",Meta:"metaKey",Shift:"shiftKey"};function a0(e){var t=this.nativeEvent;return t.getModifierState?t.getModifierState(e):(e=l0[e])?!!t[e]:!1}function ns(){return a0}var s0=ie({},ci,{key:function(e){if(e.key){var t=i0[e.key]||e.key;if(t!=="Unidentified")return t}return e.type==="keypress"?(e=ro(e),e===13?"Enter":String.fromCharCode(e)):e.type==="keydown"||e.type==="keyup"?o0[e.keyCode]||"Unidentified":""},code:0,location:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,repeat:0,locale:0,getModifierState:ns,charCode:function(e){return e.type==="keypress"?ro(e):0},keyCode:function(e){return e.type==="keydown"||e.type==="keyup"?e.keyCode:0},which:function(e){return e.type==="keypress"?ro(e):e.type==="keydown"||e.type==="keyup"?e.keyCode:0}}),u0=Qe(s0),c0=ie({},Oo,{pointerId:0,width:0,height:0,pressure:0,tangentialPressure:0,tiltX:0,tiltY:0,twist:0,pointerType:0,isPrimary:0}),Ju=Qe(c0),d0=ie({},ci,{touches:0,targetTouches:0,changedTouches:0,altKey:0,metaKey:0,ctrlKey:0,shiftKey:0,getModifierState:ns}),f0=Qe(d0),p0=ie({},ur,{propertyName:0,elapsedTime:0,pseudoElement:0}),h0=Qe(p0),m0=ie({},Oo,{deltaX:function(e){return"deltaX"in e?e.deltaX:"wheelDeltaX"in e?-e.wheelDeltaX:0},deltaY:function(e){return"deltaY"in e?e.deltaY:"wheelDeltaY"in e?-e.wheelDeltaY:"wheelDelta"in e?-e.wheelDelta:0},deltaZ:0,deltaMode:0}),g0=Qe(m0),v0=[9,13,27,32],rs=Tt&&"CompositionEvent"in window,Ur=null;Tt&&"documentMode"in document&&(Ur=document.documentMode);var y0=Tt&&"TextEvent"in window&&!Ur,Sd=Tt&&(!rs||Ur&&8<Ur&&11>=Ur),ec=" ",tc=!1;function Ed(e,t){switch(e){case"keyup":return v0.indexOf(t.keyCode)!==-1;case"keydown":return t.keyCode!==229;case"keypress":case"mousedown":case"focusout":return!0;default:return!1}}function Cd(e){return e=e.detail,typeof e=="object"&&"data"in e?e.data:null}var jn=!1;function w0(e,t){switch(e){case"compositionend":return Cd(t);case"keypress":return t.which!==32?null:(tc=!0,ec);case"textInput":return e=t.data,e===ec&&tc?null:e;default:return null}}function x0(e,t){if(jn)return e==="compositionend"||!rs&&Ed(e,t)?(e=kd(),no=es=Wt=null,jn=!1,e):null;switch(e){case"paste":return null;case"keypress":if(!(t.ctrlKey||t.altKey||t.metaKey)||t.ctrlKey&&t.altKey){if(t.char&&1<t.char.length)return t.char;if(t.which)return String.fromCharCode(t.which)}return null;case"compositionend":return Sd&&t.locale!=="ko"?null:t.data;default:return null}}var k0={color:!0,date:!0,datetime:!0,"datetime-local":!0,email:!0,month:!0,number:!0,password:!0,range:!0,search:!0,tel:!0,text:!0,time:!0,url:!0,week:!0};function nc(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t==="input"?!!k0[e.type]:t==="textarea"}function _d(e,t,n,r){nd(r),t=wo(t,"onChange"),0<t.length&&(n=new ts("onChange","change",null,n,r),e.push({event:n,listeners:t}))}var jr=null,Zr=null;function S0(e){Fd(e,0)}function Do(e){var t=Vn(e);if(Xc(t))return e}function E0(e,t){if(e==="change")return t}var Md=!1;Tt&&(Tt?(Hi="oninput"in document,Hi||(Ol=document.createElement("div"),Ol.setAttribute("oninput","return;"),Hi=typeof Ol.oninput=="function"),Vi=Hi):Vi=!1,Md=Vi&&(!document.documentMode||9<document.documentMode));var Vi,Hi,Ol;function rc(){jr&&(jr.detachEvent("onpropertychange",Pd),Zr=jr=null)}function Pd(e){if(e.propertyName==="value"&&Do(Zr)){var t=[];_d(t,Zr,e,Xa(e)),ld(S0,t)}}function C0(e,t,n){e==="focusin"?(rc(),jr=t,Zr=n,jr.attachEvent("onpropertychange",Pd)):e==="focusout"&&rc()}function _0(e){if(e==="selectionchange"||e==="keyup"||e==="keydown")return Do(Zr)}function M0(e,t){if(e==="click")return Do(t)}function P0(e,t){if(e==="input"||e==="change")return Do(t)}function z0(e,t){return e===t&&(e!==0||1/e===1/t)||e!==e&&t!==t}var pt=typeof Object.is=="function"?Object.is:z0;function Jr(e,t){if(pt(e,t))return!0;if(typeof e!="object"||e===null||typeof t!="object"||t===null)return!1;var n=Object.keys(e),r=Object.keys(t);if(n.length!==r.length)return!1;for(r=0;r<n.length;r++){var i=n[r];if(!ql.call(t,i)||!pt(e[i],t[i]))return!1}return!0}function ic(e){for(;e&&e.firstChild;)e=e.firstChild;return e}function oc(e,t){var n=ic(e);e=0;for(var r;n;){if(n.nodeType===3){if(r=e+n.textContent.length,e<=t&&r>=t)return{node:n,offset:t-e};e=r}e:{for(;n;){if(n.nextSibling){n=n.nextSibling;break e}n=n.parentNode}n=void 0}n=ic(n)}}function zd(e,t){return e&&t?e===t?!0:e&&e.nodeType===3?!1:t&&t.nodeType===3?zd(e,t.parentNode):"contains"in e?e.contains(t):e.compareDocumentPosition?!!(e.compareDocumentPosition(t)&16):!1:!1}function Ld(){for(var e=window,t=fo();t instanceof e.HTMLIFrameElement;){try{var n=typeof t.contentWindow.location.href=="string"}catch{n=!1}if(n)e=t.contentWindow;else break;t=fo(e.document)}return t}function is(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t&&(t==="input"&&(e.type==="text"||e.type==="search"||e.type==="tel"||e.type==="url"||e.type==="password")||t==="textarea"||e.contentEditable==="true")}function L0(e){var t=Ld(),n=e.focusedElem,r=e.selectionRange;if(t!==n&&n&&n.ownerDocument&&zd(n.ownerDocument.documentElement,n)){if(r!==null&&is(n)){if(t=r.start,e=r.end,e===void 0&&(e=t),"selectionStart"in n)n.selectionStart=t,n.selectionEnd=Math.min(e,n.value.length);else if(e=(t=n.ownerDocument||document)&&t.defaultView||window,e.getSelection){e=e.getSelection();var i=n.textContent.length,l=Math.min(r.start,i);r=r.end===void 0?l:Math.min(r.end,i),!e.extend&&l>r&&(i=r,r=l,l=i),i=oc(n,l);var a=oc(n,r);i&&a&&(e.rangeCount!==1||e.anchorNode!==i.node||e.anchorOffset!==i.offset||e.focusNode!==a.node||e.focusOffset!==a.offset)&&(t=t.createRange(),t.setStart(i.node,i.offset),e.removeAllRanges(),l>r?(e.addRange(t),e.extend(a.node,a.offset)):(t.setEnd(a.node,a.offset),e.addRange(t)))}}for(t=[],e=n;e=e.parentNode;)e.nodeType===1&&t.push({element:e,left:e.scrollLeft,top:e.scrollTop});for(typeof n.focus=="function"&&n.focus(),n=0;n<t.length;n++)e=t[n],e.element.scrollLeft=e.left,e.element.scrollTop=e.top}}var N0=Tt&&"documentMode"in document&&11>=document.documentMode,Bn=null,ga=null,Br=null,va=!1;function lc(e,t,n){var r=n.window===n?n.document:n.nodeType===9?n:n.ownerDocument;va||Bn==null||Bn!==fo(r)||(r=Bn,"selectionStart"in r&&is(r)?r={start:r.selectionStart,end:r.selectionEnd}:(r=(r.ownerDocument&&r.ownerDocument.defaultView||window).getSelection(),r={anchorNode:r.anchorNode,anchorOffset:r.anchorOffset,focusNode:r.focusNode,focusOffset:r.focusOffset}),Br&&Jr(Br,r)||(Br=r,r=wo(ga,"onSelect"),0<r.length&&(t=new ts("onSelect","select",null,t,n),e.push({event:t,listeners:r}),t.target=Bn)))}function Wi(e,t){var n={};return n[e.toLowerCase()]=t.toLowerCase(),n["Webkit"+e]="webkit"+t,n["Moz"+e]="moz"+t,n}var $n={animationend:Wi("Animation","AnimationEnd"),animationiteration:Wi("Animation","AnimationIteration"),animationstart:Wi("Animation","AnimationStart"),transitionend:Wi("Transition","TransitionEnd")},Dl={},Nd={};Tt&&(Nd=document.createElement("div").style,"AnimationEvent"in window||(delete $n.animationend.animation,delete $n.animationiteration.animation,delete $n.animationstart.animation),"TransitionEvent"in window||delete $n.transitionend.transition);function Uo(e){if(Dl[e])return Dl[e];if(!$n[e])return e;var t=$n[e],n;for(n in t)if(t.hasOwnProperty(n)&&n in Nd)return Dl[e]=t[n];return e}var Rd=Uo("animationend"),Td=Uo("animationiteration"),bd=Uo("animationstart"),Id=Uo("transitionend"),Ad=new Map,ac="abort auxClick cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll toggle touchMove waiting wheel".split(" ");function rn(e,t){Ad.set(e,t),_n(t,[e])}for(Qi=0;Qi<ac.length;Qi++)Gi=ac[Qi],sc=Gi.toLowerCase(),uc=Gi[0].toUpperCase()+Gi.slice(1),rn(sc,"on"+uc);var Gi,sc,uc,Qi;rn(Rd,"onAnimationEnd");rn(Td,"onAnimationIteration");rn(bd,"onAnimationStart");rn("dblclick","onDoubleClick");rn("focusin","onFocus");rn("focusout","onBlur");rn(Id,"onTransitionEnd");nr("onMouseEnter",["mouseout","mouseover"]);nr("onMouseLeave",["mouseout","mouseover"]);nr("onPointerEnter",["pointerout","pointerover"]);nr("onPointerLeave",["pointerout","pointerover"]);_n("onChange","change click focusin focusout input keydown keyup selectionchange".split(" "));_n("onSelect","focusout contextmenu dragend focusin keydown keyup mousedown mouseup selectionchange".split(" "));_n("onBeforeInput",["compositionend","keypress","textInput","paste"]);_n("onCompositionEnd","compositionend focusout keydown keypress keyup mousedown".split(" "));_n("onCompositionStart","compositionstart focusout keydown keypress keyup mousedown".split(" "));_n("onCompositionUpdate","compositionupdate focusout keydown keypress keyup mousedown".split(" "));var Fr="abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting".split(" "),R0=new Set("cancel close invalid load scroll toggle".split(" ").concat(Fr));function cc(e,t,n){var r=e.type||"unknown-event";e.currentTarget=n,Rh(r,t,void 0,e),e.currentTarget=null}function Fd(e,t){t=(t&4)!==0;for(var n=0;n<e.length;n++){var r=e[n],i=r.event;r=r.listeners;e:{var l=void 0;if(t)for(var a=r.length-1;0<=a;a--){var c=r[a],d=c.instance,g=c.currentTarget;if(c=c.listener,d!==l&&i.isPropagationStopped())break e;cc(i,c,g),l=d}else for(a=0;a<r.length;a++){if(c=r[a],d=c.instance,g=c.currentTarget,c=c.listener,d!==l&&i.isPropagationStopped())break e;cc(i,c,g),l=d}}}if(ho)throw e=fa,ho=!1,fa=null,e}function J(e,t){var n=t[Sa];n===void 0&&(n=t[Sa]=new Set);var r=e+"__bubble";n.has(r)||(Od(t,e,2,!1),n.add(r))}function Ul(e,t,n){var r=0;t&&(r|=4),Od(n,e,r,t)}var Yi="_reactListening"+Math.random().toString(36).slice(2);function ei(e){if(!e[Yi]){e[Yi]=!0,Hc.forEach(function(n){n!=="selectionchange"&&(R0.has(n)||Ul(n,!1,e),Ul(n,!0,e))});var t=e.nodeType===9?e:e.ownerDocument;t===null||t[Yi]||(t[Yi]=!0,Ul("selectionchange",!1,t))}}function Od(e,t,n,r){switch(xd(t)){case 1:var i=Gh;break;case 4:i=Yh;break;default:i=Ja}n=i.bind(null,t,n,e),i=void 0,!da||t!=="touchstart"&&t!=="touchmove"&&t!=="wheel"||(i=!0),r?i!==void 0?e.addEventListener(t,n,{capture:!0,passive:i}):e.addEventListener(t,n,!0):i!==void 0?e.addEventListener(t,n,{passive:i}):e.addEventListener(t,n,!1)}function jl(e,t,n,r,i){var l=r;if(!(t&1)&&!(t&2)&&r!==null)e:for(;;){if(r===null)return;var a=r.tag;if(a===3||a===4){var c=r.stateNode.containerInfo;if(c===i||c.nodeType===8&&c.parentNode===i)break;if(a===4)for(a=r.return;a!==null;){var d=a.tag;if((d===3||d===4)&&(d=a.stateNode.containerInfo,d===i||d.nodeType===8&&d.parentNode===i))return;a=a.return}for(;c!==null;){if(a=mn(c),a===null)return;if(d=a.tag,d===5||d===6){r=l=a;continue e}c=c.parentNode}}r=r.return}ld(function(){var g=l,C=Xa(n),E=[];e:{var S=Ad.get(e);if(S!==void 0){var L=ts,N=e;switch(e){case"keypress":if(ro(n)===0)break e;case"keydown":case"keyup":L=u0;break;case"focusin":N="focus",L=Fl;break;case"focusout":N="blur",L=Fl;break;case"beforeblur":case"afterblur":L=Fl;break;case"click":if(n.button===2)break e;case"auxclick":case"dblclick":case"mousedown":case"mousemove":case"mouseup":case"mouseout":case"mouseover":case"contextmenu":L=qu;break;case"drag":case"dragend":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"dragstart":case"drop":L=qh;break;case"touchcancel":case"touchend":case"touchmove":case"touchstart":L=f0;break;case Rd:case Td:case bd:L=e0;break;case Id:L=h0;break;case"scroll":L=Xh;break;case"wheel":L=g0;break;case"copy":case"cut":case"paste":L=n0;break;case"gotpointercapture":case"lostpointercapture":case"pointercancel":case"pointerdown":case"pointermove":case"pointerout":case"pointerover":case"pointerup":L=Ju}var T=(t&4)!==0,$=!T&&e==="scroll",v=T?S!==null?S+"Capture":null:S;T=[];for(var p=g,y;p!==null;){y=p;var _=y.stateNode;if(y.tag===5&&_!==null&&(y=_,v!==null&&(_=Yr(p,v),_!=null&&T.push(ti(p,_,y)))),$)break;p=p.return}0<T.length&&(S=new L(S,N,null,n,C),E.push({event:S,listeners:T}))}}if(!(t&7)){e:{if(S=e==="mouseover"||e==="pointerover",L=e==="mouseout"||e==="pointerout",S&&n!==ua&&(N=n.relatedTarget||n.fromElement)&&(mn(N)||N[bt]))break e;if((L||S)&&(S=C.window===C?C:(S=C.ownerDocument)?S.defaultView||S.parentWindow:window,L?(N=n.relatedTarget||n.toElement,L=g,N=N?mn(N):null,N!==null&&($=Mn(N),N!==$||N.tag!==5&&N.tag!==6)&&(N=null)):(L=null,N=g),L!==N)){if(T=qu,_="onMouseLeave",v="onMouseEnter",p="mouse",(e==="pointerout"||e==="pointerover")&&(T=Ju,_="onPointerLeave",v="onPointerEnter",p="pointer"),$=L==null?S:Vn(L),y=N==null?S:Vn(N),S=new T(_,p+"leave",L,n,C),S.target=$,S.relatedTarget=y,_=null,mn(C)===g&&(T=new T(v,p+"enter",N,n,C),T.target=y,T.relatedTarget=$,_=T),$=_,L&&N)t:{for(T=L,v=N,p=0,y=T;y;y=On(y))p++;for(y=0,_=v;_;_=On(_))y++;for(;0<p-y;)T=On(T),p--;for(;0<y-p;)v=On(v),y--;for(;p--;){if(T===v||v!==null&&T===v.alternate)break t;T=On(T),v=On(v)}T=null}else T=null;L!==null&&dc(E,S,L,T,!1),N!==null&&$!==null&&dc(E,$,N,T,!0)}}e:{if(S=g?Vn(g):window,L=S.nodeName&&S.nodeName.toLowerCase(),L==="select"||L==="input"&&S.type==="file")var R=E0;else if(nc(S))if(Md)R=P0;else{R=_0;var b=C0}else(L=S.nodeName)&&L.toLowerCase()==="input"&&(S.type==="checkbox"||S.type==="radio")&&(R=M0);if(R&&(R=R(e,g))){_d(E,R,n,C);break e}b&&b(e,S,g),e==="focusout"&&(b=S._wrapperState)&&b.controlled&&S.type==="number"&&ia(S,"number",S.value)}switch(b=g?Vn(g):window,e){case"focusin":(nc(b)||b.contentEditable==="true")&&(Bn=b,ga=g,Br=null);break;case"focusout":Br=ga=Bn=null;break;case"mousedown":va=!0;break;case"contextmenu":case"mouseup":case"dragend":va=!1,lc(E,n,C);break;case"selectionchange":if(N0)break;case"keydown":case"keyup":lc(E,n,C)}var O;if(rs)e:{switch(e){case"compositionstart":var D="onCompositionStart";break e;case"compositionend":D="onCompositionEnd";break e;case"compositionupdate":D="onCompositionUpdate";break e}D=void 0}else jn?Ed(e,n)&&(D="onCompositionEnd"):e==="keydown"&&n.keyCode===229&&(D="onCompositionStart");D&&(Sd&&n.locale!=="ko"&&(jn||D!=="onCompositionStart"?D==="onCompositionEnd"&&jn&&(O=kd()):(Wt=C,es="value"in Wt?Wt.value:Wt.textContent,jn=!0)),b=wo(g,D),0<b.length&&(D=new Zu(D,e,null,n,C),E.push({event:D,listeners:b}),O?D.data=O:(O=Cd(n),O!==null&&(D.data=O)))),(O=y0?w0(e,n):x0(e,n))&&(g=wo(g,"onBeforeInput"),0<g.length&&(C=new Zu("onBeforeInput","beforeinput",null,n,C),E.push({event:C,listeners:g}),C.data=O))}Fd(E,t)})}function ti(e,t,n){return{instance:e,listener:t,currentTarget:n}}function wo(e,t){for(var n=t+"Capture",r=[];e!==null;){var i=e,l=i.stateNode;i.tag===5&&l!==null&&(i=l,l=Yr(e,n),l!=null&&r.unshift(ti(e,l,i)),l=Yr(e,t),l!=null&&r.push(ti(e,l,i))),e=e.return}return r}function On(e){if(e===null)return null;do e=e.return;while(e&&e.tag!==5);return e||null}function dc(e,t,n,r,i){for(var l=t._reactName,a=[];n!==null&&n!==r;){var c=n,d=c.alternate,g=c.stateNode;if(d!==null&&d===r)break;c.tag===5&&g!==null&&(c=g,i?(d=Yr(n,l),d!=null&&a.unshift(ti(n,d,c))):i||(d=Yr(n,l),d!=null&&a.push(ti(n,d,c)))),n=n.return}a.length!==0&&e.push({event:t,listeners:a})}var T0=/\r\n?/g,b0=/\u0000|\uFFFD/g;function fc(e){return(typeof e=="string"?e:""+e).replace(T0,`
`).replace(b0,"")}function Xi(e,t,n){if(t=fc(t),fc(e)!==t&&n)throw Error(z(425))}function xo(){}var ya=null,wa=null;function xa(e,t){return e==="textarea"||e==="noscript"||typeof t.children=="string"||typeof t.children=="number"||typeof t.dangerouslySetInnerHTML=="object"&&t.dangerouslySetInnerHTML!==null&&t.dangerouslySetInnerHTML.__html!=null}var ka=typeof setTimeout=="function"?setTimeout:void 0,I0=typeof clearTimeout=="function"?clearTimeout:void 0,pc=typeof Promise=="function"?Promise:void 0,A0=typeof queueMicrotask=="function"?queueMicrotask:typeof pc<"u"?function(e){return pc.resolve(null).then(e).catch(F0)}:ka;function F0(e){setTimeout(function(){throw e})}function Bl(e,t){var n=t,r=0;do{var i=n.nextSibling;if(e.removeChild(n),i&&i.nodeType===8)if(n=i.data,n==="/$"){if(r===0){e.removeChild(i),qr(t);return}r--}else n!=="$"&&n!=="$?"&&n!=="$!"||r++;n=i}while(n);qr(t)}function Kt(e){for(;e!=null;e=e.nextSibling){var t=e.nodeType;if(t===1||t===3)break;if(t===8){if(t=e.data,t==="$"||t==="$!"||t==="$?")break;if(t==="/$")return null}}return e}function hc(e){e=e.previousSibling;for(var t=0;e;){if(e.nodeType===8){var n=e.data;if(n==="$"||n==="$!"||n==="$?"){if(t===0)return e;t--}else n==="/$"&&t++}e=e.previousSibling}return null}var cr=Math.random().toString(36).slice(2),wt="__reactFiber$"+cr,ni="__reactProps$"+cr,bt="__reactContainer$"+cr,Sa="__reactEvents$"+cr,O0="__reactListeners$"+cr,D0="__reactHandles$"+cr;function mn(e){var t=e[wt];if(t)return t;for(var n=e.parentNode;n;){if(t=n[bt]||n[wt]){if(n=t.alternate,t.child!==null||n!==null&&n.child!==null)for(e=hc(e);e!==null;){if(n=e[wt])return n;e=hc(e)}return t}e=n,n=e.parentNode}return null}function di(e){return e=e[wt]||e[bt],!e||e.tag!==5&&e.tag!==6&&e.tag!==13&&e.tag!==3?null:e}function Vn(e){if(e.tag===5||e.tag===6)return e.stateNode;throw Error(z(33))}function jo(e){return e[ni]||null}var Ea=[],Hn=-1;function on(e){return{current:e}}function ee(e){0>Hn||(e.current=Ea[Hn],Ea[Hn]=null,Hn--)}function q(e,t){Hn++,Ea[Hn]=e.current,e.current=t}var nn={},Pe=on(nn),De=on(!1),xn=nn;function rr(e,t){var n=e.type.contextTypes;if(!n)return nn;var r=e.stateNode;if(r&&r.__reactInternalMemoizedUnmaskedChildContext===t)return r.__reactInternalMemoizedMaskedChildContext;var i={},l;for(l in n)i[l]=t[l];return r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=t,e.__reactInternalMemoizedMaskedChildContext=i),i}function Ue(e){return e=e.childContextTypes,e!=null}function ko(){ee(De),ee(Pe)}function mc(e,t,n){if(Pe.current!==nn)throw Error(z(168));q(Pe,t),q(De,n)}function Dd(e,t,n){var r=e.stateNode;if(t=t.childContextTypes,typeof r.getChildContext!="function")return n;r=r.getChildContext();for(var i in r)if(!(i in t))throw Error(z(108,Ch(e)||"Unknown",i));return ie({},n,r)}function So(e){return e=(e=e.stateNode)&&e.__reactInternalMemoizedMergedChildContext||nn,xn=Pe.current,q(Pe,e),q(De,De.current),!0}function gc(e,t,n){var r=e.stateNode;if(!r)throw Error(z(169));n?(e=Dd(e,t,xn),r.__reactInternalMemoizedMergedChildContext=e,ee(De),ee(Pe),q(Pe,e)):ee(De),q(De,n)}var zt=null,Bo=!1,$l=!1;function Ud(e){zt===null?zt=[e]:zt.push(e)}function U0(e){Bo=!0,Ud(e)}function ln(){if(!$l&&zt!==null){$l=!0;var e=0,t=Y;try{var n=zt;for(Y=1;e<n.length;e++){var r=n[e];do r=r(!0);while(r!==null)}zt=null,Bo=!1}catch(i){throw zt!==null&&(zt=zt.slice(e+1)),cd(Ka,ln),i}finally{Y=t,$l=!1}}return null}var Wn=[],Qn=0,Eo=null,Co=0,qe=[],Ze=0,kn=null,Lt=1,Nt="";function pn(e,t){Wn[Qn++]=Co,Wn[Qn++]=Eo,Eo=e,Co=t}function jd(e,t,n){qe[Ze++]=Lt,qe[Ze++]=Nt,qe[Ze++]=kn,kn=e;var r=Lt;e=Nt;var i=32-dt(r)-1;r&=~(1<<i),n+=1;var l=32-dt(t)+i;if(30<l){var a=i-i%5;l=(r&(1<<a)-1).toString(32),r>>=a,i-=a,Lt=1<<32-dt(t)+i|n<<i|r,Nt=l+e}else Lt=1<<l|n<<i|r,Nt=e}function os(e){e.return!==null&&(pn(e,1),jd(e,1,0))}function ls(e){for(;e===Eo;)Eo=Wn[--Qn],Wn[Qn]=null,Co=Wn[--Qn],Wn[Qn]=null;for(;e===kn;)kn=qe[--Ze],qe[Ze]=null,Nt=qe[--Ze],qe[Ze]=null,Lt=qe[--Ze],qe[Ze]=null}var He=null,Ve=null,te=!1,ct=null;function Bd(e,t){var n=Je(5,null,null,0);n.elementType="DELETED",n.stateNode=t,n.return=e,t=e.deletions,t===null?(e.deletions=[n],e.flags|=16):t.push(n)}function vc(e,t){switch(e.tag){case 5:var n=e.type;return t=t.nodeType!==1||n.toLowerCase()!==t.nodeName.toLowerCase()?null:t,t!==null?(e.stateNode=t,He=e,Ve=Kt(t.firstChild),!0):!1;case 6:return t=e.pendingProps===""||t.nodeType!==3?null:t,t!==null?(e.stateNode=t,He=e,Ve=null,!0):!1;case 13:return t=t.nodeType!==8?null:t,t!==null?(n=kn!==null?{id:Lt,overflow:Nt}:null,e.memoizedState={dehydrated:t,treeContext:n,retryLane:1073741824},n=Je(18,null,null,0),n.stateNode=t,n.return=e,e.child=n,He=e,Ve=null,!0):!1;default:return!1}}function Ca(e){return(e.mode&1)!==0&&(e.flags&128)===0}function _a(e){if(te){var t=Ve;if(t){var n=t;if(!vc(e,t)){if(Ca(e))throw Error(z(418));t=Kt(n.nextSibling);var r=He;t&&vc(e,t)?Bd(r,n):(e.flags=e.flags&-4097|2,te=!1,He=e)}}else{if(Ca(e))throw Error(z(418));e.flags=e.flags&-4097|2,te=!1,He=e}}}function yc(e){for(e=e.return;e!==null&&e.tag!==5&&e.tag!==3&&e.tag!==13;)e=e.return;He=e}function Ki(e){if(e!==He)return!1;if(!te)return yc(e),te=!0,!1;var t;if((t=e.tag!==3)&&!(t=e.tag!==5)&&(t=e.type,t=t!=="head"&&t!=="body"&&!xa(e.type,e.memoizedProps)),t&&(t=Ve)){if(Ca(e))throw $d(),Error(z(418));for(;t;)Bd(e,t),t=Kt(t.nextSibling)}if(yc(e),e.tag===13){if(e=e.memoizedState,e=e!==null?e.dehydrated:null,!e)throw Error(z(317));e:{for(e=e.nextSibling,t=0;e;){if(e.nodeType===8){var n=e.data;if(n==="/$"){if(t===0){Ve=Kt(e.nextSibling);break e}t--}else n!=="$"&&n!=="$!"&&n!=="$?"||t++}e=e.nextSibling}Ve=null}}else Ve=He?Kt(e.stateNode.nextSibling):null;return!0}function $d(){for(var e=Ve;e;)e=Kt(e.nextSibling)}function ir(){Ve=He=null,te=!1}function as(e){ct===null?ct=[e]:ct.push(e)}var j0=Ft.ReactCurrentBatchConfig;function Lr(e,t,n){if(e=n.ref,e!==null&&typeof e!="function"&&typeof e!="object"){if(n._owner){if(n=n._owner,n){if(n.tag!==1)throw Error(z(309));var r=n.stateNode}if(!r)throw Error(z(147,e));var i=r,l=""+e;return t!==null&&t.ref!==null&&typeof t.ref=="function"&&t.ref._stringRef===l?t.ref:(t=function(a){var c=i.refs;a===null?delete c[l]:c[l]=a},t._stringRef=l,t)}if(typeof e!="string")throw Error(z(284));if(!n._owner)throw Error(z(290,e))}return e}function qi(e,t){throw e=Object.prototype.toString.call(t),Error(z(31,e==="[object Object]"?"object with keys {"+Object.keys(t).join(", ")+"}":e))}function wc(e){var t=e._init;return t(e._payload)}function Vd(e){function t(v,p){if(e){var y=v.deletions;y===null?(v.deletions=[p],v.flags|=16):y.push(p)}}function n(v,p){if(!e)return null;for(;p!==null;)t(v,p),p=p.sibling;return null}function r(v,p){for(v=new Map;p!==null;)p.key!==null?v.set(p.key,p):v.set(p.index,p),p=p.sibling;return v}function i(v,p){return v=en(v,p),v.index=0,v.sibling=null,v}function l(v,p,y){return v.index=y,e?(y=v.alternate,y!==null?(y=y.index,y<p?(v.flags|=2,p):y):(v.flags|=2,p)):(v.flags|=1048576,p)}function a(v){return e&&v.alternate===null&&(v.flags|=2),v}function c(v,p,y,_){return p===null||p.tag!==6?(p=Xl(y,v.mode,_),p.return=v,p):(p=i(p,y),p.return=v,p)}function d(v,p,y,_){var R=y.type;return R===Un?C(v,p,y.props.children,_,y.key):p!==null&&(p.elementType===R||typeof R=="object"&&R!==null&&R.$$typeof===Bt&&wc(R)===p.type)?(_=i(p,y.props),_.ref=Lr(v,p,y),_.return=v,_):(_=co(y.type,y.key,y.props,null,v.mode,_),_.ref=Lr(v,p,y),_.return=v,_)}function g(v,p,y,_){return p===null||p.tag!==4||p.stateNode.containerInfo!==y.containerInfo||p.stateNode.implementation!==y.implementation?(p=Kl(y,v.mode,_),p.return=v,p):(p=i(p,y.children||[]),p.return=v,p)}function C(v,p,y,_,R){return p===null||p.tag!==7?(p=wn(y,v.mode,_,R),p.return=v,p):(p=i(p,y),p.return=v,p)}function E(v,p,y){if(typeof p=="string"&&p!==""||typeof p=="number")return p=Xl(""+p,v.mode,y),p.return=v,p;if(typeof p=="object"&&p!==null){switch(p.$$typeof){case Fi:return y=co(p.type,p.key,p.props,null,v.mode,y),y.ref=Lr(v,null,p),y.return=v,y;case Dn:return p=Kl(p,v.mode,y),p.return=v,p;case Bt:var _=p._init;return E(v,_(p._payload),y)}if(Ir(p)||_r(p))return p=wn(p,v.mode,y,null),p.return=v,p;qi(v,p)}return null}function S(v,p,y,_){var R=p!==null?p.key:null;if(typeof y=="string"&&y!==""||typeof y=="number")return R!==null?null:c(v,p,""+y,_);if(typeof y=="object"&&y!==null){switch(y.$$typeof){case Fi:return y.key===R?d(v,p,y,_):null;case Dn:return y.key===R?g(v,p,y,_):null;case Bt:return R=y._init,S(v,p,R(y._payload),_)}if(Ir(y)||_r(y))return R!==null?null:C(v,p,y,_,null);qi(v,y)}return null}function L(v,p,y,_,R){if(typeof _=="string"&&_!==""||typeof _=="number")return v=v.get(y)||null,c(p,v,""+_,R);if(typeof _=="object"&&_!==null){switch(_.$$typeof){case Fi:return v=v.get(_.key===null?y:_.key)||null,d(p,v,_,R);case Dn:return v=v.get(_.key===null?y:_.key)||null,g(p,v,_,R);case Bt:var b=_._init;return L(v,p,y,b(_._payload),R)}if(Ir(_)||_r(_))return v=v.get(y)||null,C(p,v,_,R,null);qi(p,_)}return null}function N(v,p,y,_){for(var R=null,b=null,O=p,D=p=0,V=null;O!==null&&D<y.length;D++){O.index>D?(V=O,O=null):V=O.sibling;var j=S(v,O,y[D],_);if(j===null){O===null&&(O=V);break}e&&O&&j.alternate===null&&t(v,O),p=l(j,p,D),b===null?R=j:b.sibling=j,b=j,O=V}if(D===y.length)return n(v,O),te&&pn(v,D),R;if(O===null){for(;D<y.length;D++)O=E(v,y[D],_),O!==null&&(p=l(O,p,D),b===null?R=O:b.sibling=O,b=O);return te&&pn(v,D),R}for(O=r(v,O);D<y.length;D++)V=L(O,v,D,y[D],_),V!==null&&(e&&V.alternate!==null&&O.delete(V.key===null?D:V.key),p=l(V,p,D),b===null?R=V:b.sibling=V,b=V);return e&&O.forEach(function(Be){return t(v,Be)}),te&&pn(v,D),R}function T(v,p,y,_){var R=_r(y);if(typeof R!="function")throw Error(z(150));if(y=R.call(y),y==null)throw Error(z(151));for(var b=R=null,O=p,D=p=0,V=null,j=y.next();O!==null&&!j.done;D++,j=y.next()){O.index>D?(V=O,O=null):V=O.sibling;var Be=S(v,O,j.value,_);if(Be===null){O===null&&(O=V);break}e&&O&&Be.alternate===null&&t(v,O),p=l(Be,p,D),b===null?R=Be:b.sibling=Be,b=Be,O=V}if(j.done)return n(v,O),te&&pn(v,D),R;if(O===null){for(;!j.done;D++,j=y.next())j=E(v,j.value,_),j!==null&&(p=l(j,p,D),b===null?R=j:b.sibling=j,b=j);return te&&pn(v,D),R}for(O=r(v,O);!j.done;D++,j=y.next())j=L(O,v,D,j.value,_),j!==null&&(e&&j.alternate!==null&&O.delete(j.key===null?D:j.key),p=l(j,p,D),b===null?R=j:b.sibling=j,b=j);return e&&O.forEach(function(St){return t(v,St)}),te&&pn(v,D),R}function $(v,p,y,_){if(typeof y=="object"&&y!==null&&y.type===Un&&y.key===null&&(y=y.props.children),typeof y=="object"&&y!==null){switch(y.$$typeof){case Fi:e:{for(var R=y.key,b=p;b!==null;){if(b.key===R){if(R=y.type,R===Un){if(b.tag===7){n(v,b.sibling),p=i(b,y.props.children),p.return=v,v=p;break e}}else if(b.elementType===R||typeof R=="object"&&R!==null&&R.$$typeof===Bt&&wc(R)===b.type){n(v,b.sibling),p=i(b,y.props),p.ref=Lr(v,b,y),p.return=v,v=p;break e}n(v,b);break}else t(v,b);b=b.sibling}y.type===Un?(p=wn(y.props.children,v.mode,_,y.key),p.return=v,v=p):(_=co(y.type,y.key,y.props,null,v.mode,_),_.ref=Lr(v,p,y),_.return=v,v=_)}return a(v);case Dn:e:{for(b=y.key;p!==null;){if(p.key===b)if(p.tag===4&&p.stateNode.containerInfo===y.containerInfo&&p.stateNode.implementation===y.implementation){n(v,p.sibling),p=i(p,y.children||[]),p.return=v,v=p;break e}else{n(v,p);break}else t(v,p);p=p.sibling}p=Kl(y,v.mode,_),p.return=v,v=p}return a(v);case Bt:return b=y._init,$(v,p,b(y._payload),_)}if(Ir(y))return N(v,p,y,_);if(_r(y))return T(v,p,y,_);qi(v,y)}return typeof y=="string"&&y!==""||typeof y=="number"?(y=""+y,p!==null&&p.tag===6?(n(v,p.sibling),p=i(p,y),p.return=v,v=p):(n(v,p),p=Xl(y,v.mode,_),p.return=v,v=p),a(v)):n(v,p)}return $}var or=Vd(!0),Hd=Vd(!1),_o=on(null),Mo=null,Gn=null,ss=null;function us(){ss=Gn=Mo=null}function cs(e){var t=_o.current;ee(_o),e._currentValue=t}function Ma(e,t,n){for(;e!==null;){var r=e.alternate;if((e.childLanes&t)!==t?(e.childLanes|=t,r!==null&&(r.childLanes|=t)):r!==null&&(r.childLanes&t)!==t&&(r.childLanes|=t),e===n)break;e=e.return}}function er(e,t){Mo=e,ss=Gn=null,e=e.dependencies,e!==null&&e.firstContext!==null&&(e.lanes&t&&(Oe=!0),e.firstContext=null)}function tt(e){var t=e._currentValue;if(ss!==e)if(e={context:e,memoizedValue:t,next:null},Gn===null){if(Mo===null)throw Error(z(308));Gn=e,Mo.dependencies={lanes:0,firstContext:e}}else Gn=Gn.next=e;return t}var gn=null;function ds(e){gn===null?gn=[e]:gn.push(e)}function Wd(e,t,n,r){var i=t.interleaved;return i===null?(n.next=n,ds(t)):(n.next=i.next,i.next=n),t.interleaved=n,It(e,r)}function It(e,t){e.lanes|=t;var n=e.alternate;for(n!==null&&(n.lanes|=t),n=e,e=e.return;e!==null;)e.childLanes|=t,n=e.alternate,n!==null&&(n.childLanes|=t),n=e,e=e.return;return n.tag===3?n.stateNode:null}var $t=!1;function fs(e){e.updateQueue={baseState:e.memoizedState,firstBaseUpdate:null,lastBaseUpdate:null,shared:{pending:null,interleaved:null,lanes:0},effects:null}}function Qd(e,t){e=e.updateQueue,t.updateQueue===e&&(t.updateQueue={baseState:e.baseState,firstBaseUpdate:e.firstBaseUpdate,lastBaseUpdate:e.lastBaseUpdate,shared:e.shared,effects:e.effects})}function Rt(e,t){return{eventTime:e,lane:t,tag:0,payload:null,callback:null,next:null}}function qt(e,t,n){var r=e.updateQueue;if(r===null)return null;if(r=r.shared,Q&2){var i=r.pending;return i===null?t.next=t:(t.next=i.next,i.next=t),r.pending=t,It(e,n)}return i=r.interleaved,i===null?(t.next=t,ds(r)):(t.next=i.next,i.next=t),r.interleaved=t,It(e,n)}function io(e,t,n){if(t=t.updateQueue,t!==null&&(t=t.shared,(n&4194240)!==0)){var r=t.lanes;r&=e.pendingLanes,n|=r,t.lanes=n,qa(e,n)}}function xc(e,t){var n=e.updateQueue,r=e.alternate;if(r!==null&&(r=r.updateQueue,n===r)){var i=null,l=null;if(n=n.firstBaseUpdate,n!==null){do{var a={eventTime:n.eventTime,lane:n.lane,tag:n.tag,payload:n.payload,callback:n.callback,next:null};l===null?i=l=a:l=l.next=a,n=n.next}while(n!==null);l===null?i=l=t:l=l.next=t}else i=l=t;n={baseState:r.baseState,firstBaseUpdate:i,lastBaseUpdate:l,shared:r.shared,effects:r.effects},e.updateQueue=n;return}e=n.lastBaseUpdate,e===null?n.firstBaseUpdate=t:e.next=t,n.lastBaseUpdate=t}function Po(e,t,n,r){var i=e.updateQueue;$t=!1;var l=i.firstBaseUpdate,a=i.lastBaseUpdate,c=i.shared.pending;if(c!==null){i.shared.pending=null;var d=c,g=d.next;d.next=null,a===null?l=g:a.next=g,a=d;var C=e.alternate;C!==null&&(C=C.updateQueue,c=C.lastBaseUpdate,c!==a&&(c===null?C.firstBaseUpdate=g:c.next=g,C.lastBaseUpdate=d))}if(l!==null){var E=i.baseState;a=0,C=g=d=null,c=l;do{var S=c.lane,L=c.eventTime;if((r&S)===S){C!==null&&(C=C.next={eventTime:L,lane:0,tag:c.tag,payload:c.payload,callback:c.callback,next:null});e:{var N=e,T=c;switch(S=t,L=n,T.tag){case 1:if(N=T.payload,typeof N=="function"){E=N.call(L,E,S);break e}E=N;break e;case 3:N.flags=N.flags&-65537|128;case 0:if(N=T.payload,S=typeof N=="function"?N.call(L,E,S):N,S==null)break e;E=ie({},E,S);break e;case 2:$t=!0}}c.callback!==null&&c.lane!==0&&(e.flags|=64,S=i.effects,S===null?i.effects=[c]:S.push(c))}else L={eventTime:L,lane:S,tag:c.tag,payload:c.payload,callback:c.callback,next:null},C===null?(g=C=L,d=E):C=C.next=L,a|=S;if(c=c.next,c===null){if(c=i.shared.pending,c===null)break;S=c,c=S.next,S.next=null,i.lastBaseUpdate=S,i.shared.pending=null}}while(!0);if(C===null&&(d=E),i.baseState=d,i.firstBaseUpdate=g,i.lastBaseUpdate=C,t=i.shared.interleaved,t!==null){i=t;do a|=i.lane,i=i.next;while(i!==t)}else l===null&&(i.shared.lanes=0);En|=a,e.lanes=a,e.memoizedState=E}}function kc(e,t,n){if(e=t.effects,t.effects=null,e!==null)for(t=0;t<e.length;t++){var r=e[t],i=r.callback;if(i!==null){if(r.callback=null,r=n,typeof i!="function")throw Error(z(191,i));i.call(r)}}}var fi={},kt=on(fi),ri=on(fi),ii=on(fi);function vn(e){if(e===fi)throw Error(z(174));return e}function ps(e,t){switch(q(ii,t),q(ri,e),q(kt,fi),e=t.nodeType,e){case 9:case 11:t=(t=t.documentElement)?t.namespaceURI:la(null,"");break;default:e=e===8?t.parentNode:t,t=e.namespaceURI||null,e=e.tagName,t=la(t,e)}ee(kt),q(kt,t)}function lr(){ee(kt),ee(ri),ee(ii)}function Gd(e){vn(ii.current);var t=vn(kt.current),n=la(t,e.type);t!==n&&(q(ri,e),q(kt,n))}function hs(e){ri.current===e&&(ee(kt),ee(ri))}var ne=on(0);function zo(e){for(var t=e;t!==null;){if(t.tag===13){var n=t.memoizedState;if(n!==null&&(n=n.dehydrated,n===null||n.data==="$?"||n.data==="$!"))return t}else if(t.tag===19&&t.memoizedProps.revealOrder!==void 0){if(t.flags&128)return t}else if(t.child!==null){t.child.return=t,t=t.child;continue}if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return null;t=t.return}t.sibling.return=t.return,t=t.sibling}return null}var Vl=[];function ms(){for(var e=0;e<Vl.length;e++)Vl[e]._workInProgressVersionPrimary=null;Vl.length=0}var oo=Ft.ReactCurrentDispatcher,Hl=Ft.ReactCurrentBatchConfig,Sn=0,re=null,me=null,ve=null,Lo=!1,$r=!1,oi=0,B0=0;function Ce(){throw Error(z(321))}function gs(e,t){if(t===null)return!1;for(var n=0;n<t.length&&n<e.length;n++)if(!pt(e[n],t[n]))return!1;return!0}function vs(e,t,n,r,i,l){if(Sn=l,re=t,t.memoizedState=null,t.updateQueue=null,t.lanes=0,oo.current=e===null||e.memoizedState===null?W0:Q0,e=n(r,i),$r){l=0;do{if($r=!1,oi=0,25<=l)throw Error(z(301));l+=1,ve=me=null,t.updateQueue=null,oo.current=G0,e=n(r,i)}while($r)}if(oo.current=No,t=me!==null&&me.next!==null,Sn=0,ve=me=re=null,Lo=!1,t)throw Error(z(300));return e}function ys(){var e=oi!==0;return oi=0,e}function yt(){var e={memoizedState:null,baseState:null,baseQueue:null,queue:null,next:null};return ve===null?re.memoizedState=ve=e:ve=ve.next=e,ve}function nt(){if(me===null){var e=re.alternate;e=e!==null?e.memoizedState:null}else e=me.next;var t=ve===null?re.memoizedState:ve.next;if(t!==null)ve=t,me=e;else{if(e===null)throw Error(z(310));me=e,e={memoizedState:me.memoizedState,baseState:me.baseState,baseQueue:me.baseQueue,queue:me.queue,next:null},ve===null?re.memoizedState=ve=e:ve=ve.next=e}return ve}function li(e,t){return typeof t=="function"?t(e):t}function Wl(e){var t=nt(),n=t.queue;if(n===null)throw Error(z(311));n.lastRenderedReducer=e;var r=me,i=r.baseQueue,l=n.pending;if(l!==null){if(i!==null){var a=i.next;i.next=l.next,l.next=a}r.baseQueue=i=l,n.pending=null}if(i!==null){l=i.next,r=r.baseState;var c=a=null,d=null,g=l;do{var C=g.lane;if((Sn&C)===C)d!==null&&(d=d.next={lane:0,action:g.action,hasEagerState:g.hasEagerState,eagerState:g.eagerState,next:null}),r=g.hasEagerState?g.eagerState:e(r,g.action);else{var E={lane:C,action:g.action,hasEagerState:g.hasEagerState,eagerState:g.eagerState,next:null};d===null?(c=d=E,a=r):d=d.next=E,re.lanes|=C,En|=C}g=g.next}while(g!==null&&g!==l);d===null?a=r:d.next=c,pt(r,t.memoizedState)||(Oe=!0),t.memoizedState=r,t.baseState=a,t.baseQueue=d,n.lastRenderedState=r}if(e=n.interleaved,e!==null){i=e;do l=i.lane,re.lanes|=l,En|=l,i=i.next;while(i!==e)}else i===null&&(n.lanes=0);return[t.memoizedState,n.dispatch]}function Ql(e){var t=nt(),n=t.queue;if(n===null)throw Error(z(311));n.lastRenderedReducer=e;var r=n.dispatch,i=n.pending,l=t.memoizedState;if(i!==null){n.pending=null;var a=i=i.next;do l=e(l,a.action),a=a.next;while(a!==i);pt(l,t.memoizedState)||(Oe=!0),t.memoizedState=l,t.baseQueue===null&&(t.baseState=l),n.lastRenderedState=l}return[l,r]}function Yd(){}function Xd(e,t){var n=re,r=nt(),i=t(),l=!pt(r.memoizedState,i);if(l&&(r.memoizedState=i,Oe=!0),r=r.queue,ws(Zd.bind(null,n,r,e),[e]),r.getSnapshot!==t||l||ve!==null&&ve.memoizedState.tag&1){if(n.flags|=2048,ai(9,qd.bind(null,n,r,i,t),void 0,null),ye===null)throw Error(z(349));Sn&30||Kd(n,t,i)}return i}function Kd(e,t,n){e.flags|=16384,e={getSnapshot:t,value:n},t=re.updateQueue,t===null?(t={lastEffect:null,stores:null},re.updateQueue=t,t.stores=[e]):(n=t.stores,n===null?t.stores=[e]:n.push(e))}function qd(e,t,n,r){t.value=n,t.getSnapshot=r,Jd(t)&&ef(e)}function Zd(e,t,n){return n(function(){Jd(t)&&ef(e)})}function Jd(e){var t=e.getSnapshot;e=e.value;try{var n=t();return!pt(e,n)}catch{return!0}}function ef(e){var t=It(e,1);t!==null&&ft(t,e,1,-1)}function Sc(e){var t=yt();return typeof e=="function"&&(e=e()),t.memoizedState=t.baseState=e,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:li,lastRenderedState:e},t.queue=e,e=e.dispatch=H0.bind(null,re,e),[t.memoizedState,e]}function ai(e,t,n,r){return e={tag:e,create:t,destroy:n,deps:r,next:null},t=re.updateQueue,t===null?(t={lastEffect:null,stores:null},re.updateQueue=t,t.lastEffect=e.next=e):(n=t.lastEffect,n===null?t.lastEffect=e.next=e:(r=n.next,n.next=e,e.next=r,t.lastEffect=e)),e}function tf(){return nt().memoizedState}function lo(e,t,n,r){var i=yt();re.flags|=e,i.memoizedState=ai(1|t,n,void 0,r===void 0?null:r)}function $o(e,t,n,r){var i=nt();r=r===void 0?null:r;var l=void 0;if(me!==null){var a=me.memoizedState;if(l=a.destroy,r!==null&&gs(r,a.deps)){i.memoizedState=ai(t,n,l,r);return}}re.flags|=e,i.memoizedState=ai(1|t,n,l,r)}function Ec(e,t){return lo(8390656,8,e,t)}function ws(e,t){return $o(2048,8,e,t)}function nf(e,t){return $o(4,2,e,t)}function rf(e,t){return $o(4,4,e,t)}function of(e,t){if(typeof t=="function")return e=e(),t(e),function(){t(null)};if(t!=null)return e=e(),t.current=e,function(){t.current=null}}function lf(e,t,n){return n=n!=null?n.concat([e]):null,$o(4,4,of.bind(null,t,e),n)}function xs(){}function af(e,t){var n=nt();t=t===void 0?null:t;var r=n.memoizedState;return r!==null&&t!==null&&gs(t,r[1])?r[0]:(n.memoizedState=[e,t],e)}function sf(e,t){var n=nt();t=t===void 0?null:t;var r=n.memoizedState;return r!==null&&t!==null&&gs(t,r[1])?r[0]:(e=e(),n.memoizedState=[e,t],e)}function uf(e,t,n){return Sn&21?(pt(n,t)||(n=pd(),re.lanes|=n,En|=n,e.baseState=!0),t):(e.baseState&&(e.baseState=!1,Oe=!0),e.memoizedState=n)}function $0(e,t){var n=Y;Y=n!==0&&4>n?n:4,e(!0);var r=Hl.transition;Hl.transition={};try{e(!1),t()}finally{Y=n,Hl.transition=r}}function cf(){return nt().memoizedState}function V0(e,t,n){var r=Jt(e);if(n={lane:r,action:n,hasEagerState:!1,eagerState:null,next:null},df(e))ff(t,n);else if(n=Wd(e,t,n,r),n!==null){var i=Te();ft(n,e,r,i),pf(n,t,r)}}function H0(e,t,n){var r=Jt(e),i={lane:r,action:n,hasEagerState:!1,eagerState:null,next:null};if(df(e))ff(t,i);else{var l=e.alternate;if(e.lanes===0&&(l===null||l.lanes===0)&&(l=t.lastRenderedReducer,l!==null))try{var a=t.lastRenderedState,c=l(a,n);if(i.hasEagerState=!0,i.eagerState=c,pt(c,a)){var d=t.interleaved;d===null?(i.next=i,ds(t)):(i.next=d.next,d.next=i),t.interleaved=i;return}}catch{}finally{}n=Wd(e,t,i,r),n!==null&&(i=Te(),ft(n,e,r,i),pf(n,t,r))}}function df(e){var t=e.alternate;return e===re||t!==null&&t===re}function ff(e,t){$r=Lo=!0;var n=e.pending;n===null?t.next=t:(t.next=n.next,n.next=t),e.pending=t}function pf(e,t,n){if(n&4194240){var r=t.lanes;r&=e.pendingLanes,n|=r,t.lanes=n,qa(e,n)}}var No={readContext:tt,useCallback:Ce,useContext:Ce,useEffect:Ce,useImperativeHandle:Ce,useInsertionEffect:Ce,useLayoutEffect:Ce,useMemo:Ce,useReducer:Ce,useRef:Ce,useState:Ce,useDebugValue:Ce,useDeferredValue:Ce,useTransition:Ce,useMutableSource:Ce,useSyncExternalStore:Ce,useId:Ce,unstable_isNewReconciler:!1},W0={readContext:tt,useCallback:function(e,t){return yt().memoizedState=[e,t===void 0?null:t],e},useContext:tt,useEffect:Ec,useImperativeHandle:function(e,t,n){return n=n!=null?n.concat([e]):null,lo(4194308,4,of.bind(null,t,e),n)},useLayoutEffect:function(e,t){return lo(4194308,4,e,t)},useInsertionEffect:function(e,t){return lo(4,2,e,t)},useMemo:function(e,t){var n=yt();return t=t===void 0?null:t,e=e(),n.memoizedState=[e,t],e},useReducer:function(e,t,n){var r=yt();return t=n!==void 0?n(t):t,r.memoizedState=r.baseState=t,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:e,lastRenderedState:t},r.queue=e,e=e.dispatch=V0.bind(null,re,e),[r.memoizedState,e]},useRef:function(e){var t=yt();return e={current:e},t.memoizedState=e},useState:Sc,useDebugValue:xs,useDeferredValue:function(e){return yt().memoizedState=e},useTransition:function(){var e=Sc(!1),t=e[0];return e=$0.bind(null,e[1]),yt().memoizedState=e,[t,e]},useMutableSource:function(){},useSyncExternalStore:function(e,t,n){var r=re,i=yt();if(te){if(n===void 0)throw Error(z(407));n=n()}else{if(n=t(),ye===null)throw Error(z(349));Sn&30||Kd(r,t,n)}i.memoizedState=n;var l={value:n,getSnapshot:t};return i.queue=l,Ec(Zd.bind(null,r,l,e),[e]),r.flags|=2048,ai(9,qd.bind(null,r,l,n,t),void 0,null),n},useId:function(){var e=yt(),t=ye.identifierPrefix;if(te){var n=Nt,r=Lt;n=(r&~(1<<32-dt(r)-1)).toString(32)+n,t=":"+t+"R"+n,n=oi++,0<n&&(t+="H"+n.toString(32)),t+=":"}else n=B0++,t=":"+t+"r"+n.toString(32)+":";return e.memoizedState=t},unstable_isNewReconciler:!1},Q0={readContext:tt,useCallback:af,useContext:tt,useEffect:ws,useImperativeHandle:lf,useInsertionEffect:nf,useLayoutEffect:rf,useMemo:sf,useReducer:Wl,useRef:tf,useState:function(){return Wl(li)},useDebugValue:xs,useDeferredValue:function(e){var t=nt();return uf(t,me.memoizedState,e)},useTransition:function(){var e=Wl(li)[0],t=nt().memoizedState;return[e,t]},useMutableSource:Yd,useSyncExternalStore:Xd,useId:cf,unstable_isNewReconciler:!1},G0={readContext:tt,useCallback:af,useContext:tt,useEffect:ws,useImperativeHandle:lf,useInsertionEffect:nf,useLayoutEffect:rf,useMemo:sf,useReducer:Ql,useRef:tf,useState:function(){return Ql(li)},useDebugValue:xs,useDeferredValue:function(e){var t=nt();return me===null?t.memoizedState=e:uf(t,me.memoizedState,e)},useTransition:function(){var e=Ql(li)[0],t=nt().memoizedState;return[e,t]},useMutableSource:Yd,useSyncExternalStore:Xd,useId:cf,unstable_isNewReconciler:!1};function st(e,t){if(e&&e.defaultProps){t=ie({},t),e=e.defaultProps;for(var n in e)t[n]===void 0&&(t[n]=e[n]);return t}return t}function Pa(e,t,n,r){t=e.memoizedState,n=n(r,t),n=n==null?t:ie({},t,n),e.memoizedState=n,e.lanes===0&&(e.updateQueue.baseState=n)}var Vo={isMounted:function(e){return(e=e._reactInternals)?Mn(e)===e:!1},enqueueSetState:function(e,t,n){e=e._reactInternals;var r=Te(),i=Jt(e),l=Rt(r,i);l.payload=t,n!=null&&(l.callback=n),t=qt(e,l,i),t!==null&&(ft(t,e,i,r),io(t,e,i))},enqueueReplaceState:function(e,t,n){e=e._reactInternals;var r=Te(),i=Jt(e),l=Rt(r,i);l.tag=1,l.payload=t,n!=null&&(l.callback=n),t=qt(e,l,i),t!==null&&(ft(t,e,i,r),io(t,e,i))},enqueueForceUpdate:function(e,t){e=e._reactInternals;var n=Te(),r=Jt(e),i=Rt(n,r);i.tag=2,t!=null&&(i.callback=t),t=qt(e,i,r),t!==null&&(ft(t,e,r,n),io(t,e,r))}};function Cc(e,t,n,r,i,l,a){return e=e.stateNode,typeof e.shouldComponentUpdate=="function"?e.shouldComponentUpdate(r,l,a):t.prototype&&t.prototype.isPureReactComponent?!Jr(n,r)||!Jr(i,l):!0}function hf(e,t,n){var r=!1,i=nn,l=t.contextType;return typeof l=="object"&&l!==null?l=tt(l):(i=Ue(t)?xn:Pe.current,r=t.contextTypes,l=(r=r!=null)?rr(e,i):nn),t=new t(n,l),e.memoizedState=t.state!==null&&t.state!==void 0?t.state:null,t.updater=Vo,e.stateNode=t,t._reactInternals=e,r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=i,e.__reactInternalMemoizedMaskedChildContext=l),t}function _c(e,t,n,r){e=t.state,typeof t.componentWillReceiveProps=="function"&&t.componentWillReceiveProps(n,r),typeof t.UNSAFE_componentWillReceiveProps=="function"&&t.UNSAFE_componentWillReceiveProps(n,r),t.state!==e&&Vo.enqueueReplaceState(t,t.state,null)}function za(e,t,n,r){var i=e.stateNode;i.props=n,i.state=e.memoizedState,i.refs={},fs(e);var l=t.contextType;typeof l=="object"&&l!==null?i.context=tt(l):(l=Ue(t)?xn:Pe.current,i.context=rr(e,l)),i.state=e.memoizedState,l=t.getDerivedStateFromProps,typeof l=="function"&&(Pa(e,t,l,n),i.state=e.memoizedState),typeof t.getDerivedStateFromProps=="function"||typeof i.getSnapshotBeforeUpdate=="function"||typeof i.UNSAFE_componentWillMount!="function"&&typeof i.componentWillMount!="function"||(t=i.state,typeof i.componentWillMount=="function"&&i.componentWillMount(),typeof i.UNSAFE_componentWillMount=="function"&&i.UNSAFE_componentWillMount(),t!==i.state&&Vo.enqueueReplaceState(i,i.state,null),Po(e,n,i,r),i.state=e.memoizedState),typeof i.componentDidMount=="function"&&(e.flags|=4194308)}function ar(e,t){try{var n="",r=t;do n+=Eh(r),r=r.return;while(r);var i=n}catch(l){i=`
Error generating stack: `+l.message+`
`+l.stack}return{value:e,source:t,stack:i,digest:null}}function Gl(e,t,n){return{value:e,source:null,stack:n??null,digest:t??null}}function La(e,t){try{console.error(t.value)}catch(n){setTimeout(function(){throw n})}}var Y0=typeof WeakMap=="function"?WeakMap:Map;function mf(e,t,n){n=Rt(-1,n),n.tag=3,n.payload={element:null};var r=t.value;return n.callback=function(){To||(To=!0,Ua=r),La(e,t)},n}function gf(e,t,n){n=Rt(-1,n),n.tag=3;var r=e.type.getDerivedStateFromError;if(typeof r=="function"){var i=t.value;n.payload=function(){return r(i)},n.callback=function(){La(e,t)}}var l=e.stateNode;return l!==null&&typeof l.componentDidCatch=="function"&&(n.callback=function(){La(e,t),typeof r!="function"&&(Zt===null?Zt=new Set([this]):Zt.add(this));var a=t.stack;this.componentDidCatch(t.value,{componentStack:a!==null?a:""})}),n}function Mc(e,t,n){var r=e.pingCache;if(r===null){r=e.pingCache=new Y0;var i=new Set;r.set(t,i)}else i=r.get(t),i===void 0&&(i=new Set,r.set(t,i));i.has(n)||(i.add(n),e=sm.bind(null,e,t,n),t.then(e,e))}function Pc(e){do{var t;if((t=e.tag===13)&&(t=e.memoizedState,t=t!==null?t.dehydrated!==null:!0),t)return e;e=e.return}while(e!==null);return null}function zc(e,t,n,r,i){return e.mode&1?(e.flags|=65536,e.lanes=i,e):(e===t?e.flags|=65536:(e.flags|=128,n.flags|=131072,n.flags&=-52805,n.tag===1&&(n.alternate===null?n.tag=17:(t=Rt(-1,1),t.tag=2,qt(n,t,1))),n.lanes|=1),e)}var X0=Ft.ReactCurrentOwner,Oe=!1;function Re(e,t,n,r){t.child=e===null?Hd(t,null,n,r):or(t,e.child,n,r)}function Lc(e,t,n,r,i){n=n.render;var l=t.ref;return er(t,i),r=vs(e,t,n,r,l,i),n=ys(),e!==null&&!Oe?(t.updateQueue=e.updateQueue,t.flags&=-2053,e.lanes&=~i,At(e,t,i)):(te&&n&&os(t),t.flags|=1,Re(e,t,r,i),t.child)}function Nc(e,t,n,r,i){if(e===null){var l=n.type;return typeof l=="function"&&!zs(l)&&l.defaultProps===void 0&&n.compare===null&&n.defaultProps===void 0?(t.tag=15,t.type=l,vf(e,t,l,r,i)):(e=co(n.type,null,r,t,t.mode,i),e.ref=t.ref,e.return=t,t.child=e)}if(l=e.child,!(e.lanes&i)){var a=l.memoizedProps;if(n=n.compare,n=n!==null?n:Jr,n(a,r)&&e.ref===t.ref)return At(e,t,i)}return t.flags|=1,e=en(l,r),e.ref=t.ref,e.return=t,t.child=e}function vf(e,t,n,r,i){if(e!==null){var l=e.memoizedProps;if(Jr(l,r)&&e.ref===t.ref)if(Oe=!1,t.pendingProps=r=l,(e.lanes&i)!==0)e.flags&131072&&(Oe=!0);else return t.lanes=e.lanes,At(e,t,i)}return Na(e,t,n,r,i)}function yf(e,t,n){var r=t.pendingProps,i=r.children,l=e!==null?e.memoizedState:null;if(r.mode==="hidden")if(!(t.mode&1))t.memoizedState={baseLanes:0,cachePool:null,transitions:null},q(Xn,$e),$e|=n;else{if(!(n&1073741824))return e=l!==null?l.baseLanes|n:n,t.lanes=t.childLanes=1073741824,t.memoizedState={baseLanes:e,cachePool:null,transitions:null},t.updateQueue=null,q(Xn,$e),$e|=e,null;t.memoizedState={baseLanes:0,cachePool:null,transitions:null},r=l!==null?l.baseLanes:n,q(Xn,$e),$e|=r}else l!==null?(r=l.baseLanes|n,t.memoizedState=null):r=n,q(Xn,$e),$e|=r;return Re(e,t,i,n),t.child}function wf(e,t){var n=t.ref;(e===null&&n!==null||e!==null&&e.ref!==n)&&(t.flags|=512,t.flags|=2097152)}function Na(e,t,n,r,i){var l=Ue(n)?xn:Pe.current;return l=rr(t,l),er(t,i),n=vs(e,t,n,r,l,i),r=ys(),e!==null&&!Oe?(t.updateQueue=e.updateQueue,t.flags&=-2053,e.lanes&=~i,At(e,t,i)):(te&&r&&os(t),t.flags|=1,Re(e,t,n,i),t.child)}function Rc(e,t,n,r,i){if(Ue(n)){var l=!0;So(t)}else l=!1;if(er(t,i),t.stateNode===null)ao(e,t),hf(t,n,r),za(t,n,r,i),r=!0;else if(e===null){var a=t.stateNode,c=t.memoizedProps;a.props=c;var d=a.context,g=n.contextType;typeof g=="object"&&g!==null?g=tt(g):(g=Ue(n)?xn:Pe.current,g=rr(t,g));var C=n.getDerivedStateFromProps,E=typeof C=="function"||typeof a.getSnapshotBeforeUpdate=="function";E||typeof a.UNSAFE_componentWillReceiveProps!="function"&&typeof a.componentWillReceiveProps!="function"||(c!==r||d!==g)&&_c(t,a,r,g),$t=!1;var S=t.memoizedState;a.state=S,Po(t,r,a,i),d=t.memoizedState,c!==r||S!==d||De.current||$t?(typeof C=="function"&&(Pa(t,n,C,r),d=t.memoizedState),(c=$t||Cc(t,n,c,r,S,d,g))?(E||typeof a.UNSAFE_componentWillMount!="function"&&typeof a.componentWillMount!="function"||(typeof a.componentWillMount=="function"&&a.componentWillMount(),typeof a.UNSAFE_componentWillMount=="function"&&a.UNSAFE_componentWillMount()),typeof a.componentDidMount=="function"&&(t.flags|=4194308)):(typeof a.componentDidMount=="function"&&(t.flags|=4194308),t.memoizedProps=r,t.memoizedState=d),a.props=r,a.state=d,a.context=g,r=c):(typeof a.componentDidMount=="function"&&(t.flags|=4194308),r=!1)}else{a=t.stateNode,Qd(e,t),c=t.memoizedProps,g=t.type===t.elementType?c:st(t.type,c),a.props=g,E=t.pendingProps,S=a.context,d=n.contextType,typeof d=="object"&&d!==null?d=tt(d):(d=Ue(n)?xn:Pe.current,d=rr(t,d));var L=n.getDerivedStateFromProps;(C=typeof L=="function"||typeof a.getSnapshotBeforeUpdate=="function")||typeof a.UNSAFE_componentWillReceiveProps!="function"&&typeof a.componentWillReceiveProps!="function"||(c!==E||S!==d)&&_c(t,a,r,d),$t=!1,S=t.memoizedState,a.state=S,Po(t,r,a,i);var N=t.memoizedState;c!==E||S!==N||De.current||$t?(typeof L=="function"&&(Pa(t,n,L,r),N=t.memoizedState),(g=$t||Cc(t,n,g,r,S,N,d)||!1)?(C||typeof a.UNSAFE_componentWillUpdate!="function"&&typeof a.componentWillUpdate!="function"||(typeof a.componentWillUpdate=="function"&&a.componentWillUpdate(r,N,d),typeof a.UNSAFE_componentWillUpdate=="function"&&a.UNSAFE_componentWillUpdate(r,N,d)),typeof a.componentDidUpdate=="function"&&(t.flags|=4),typeof a.getSnapshotBeforeUpdate=="function"&&(t.flags|=1024)):(typeof a.componentDidUpdate!="function"||c===e.memoizedProps&&S===e.memoizedState||(t.flags|=4),typeof a.getSnapshotBeforeUpdate!="function"||c===e.memoizedProps&&S===e.memoizedState||(t.flags|=1024),t.memoizedProps=r,t.memoizedState=N),a.props=r,a.state=N,a.context=d,r=g):(typeof a.componentDidUpdate!="function"||c===e.memoizedProps&&S===e.memoizedState||(t.flags|=4),typeof a.getSnapshotBeforeUpdate!="function"||c===e.memoizedProps&&S===e.memoizedState||(t.flags|=1024),r=!1)}return Ra(e,t,n,r,l,i)}function Ra(e,t,n,r,i,l){wf(e,t);var a=(t.flags&128)!==0;if(!r&&!a)return i&&gc(t,n,!1),At(e,t,l);r=t.stateNode,X0.current=t;var c=a&&typeof n.getDerivedStateFromError!="function"?null:r.render();return t.flags|=1,e!==null&&a?(t.child=or(t,e.child,null,l),t.child=or(t,null,c,l)):Re(e,t,c,l),t.memoizedState=r.state,i&&gc(t,n,!0),t.child}function xf(e){var t=e.stateNode;t.pendingContext?mc(e,t.pendingContext,t.pendingContext!==t.context):t.context&&mc(e,t.context,!1),ps(e,t.containerInfo)}function Tc(e,t,n,r,i){return ir(),as(i),t.flags|=256,Re(e,t,n,r),t.child}var Ta={dehydrated:null,treeContext:null,retryLane:0};function ba(e){return{baseLanes:e,cachePool:null,transitions:null}}function kf(e,t,n){var r=t.pendingProps,i=ne.current,l=!1,a=(t.flags&128)!==0,c;if((c=a)||(c=e!==null&&e.memoizedState===null?!1:(i&2)!==0),c?(l=!0,t.flags&=-129):(e===null||e.memoizedState!==null)&&(i|=1),q(ne,i&1),e===null)return _a(t),e=t.memoizedState,e!==null&&(e=e.dehydrated,e!==null)?(t.mode&1?e.data==="$!"?t.lanes=8:t.lanes=1073741824:t.lanes=1,null):(a=r.children,e=r.fallback,l?(r=t.mode,l=t.child,a={mode:"hidden",children:a},!(r&1)&&l!==null?(l.childLanes=0,l.pendingProps=a):l=Qo(a,r,0,null),e=wn(e,r,n,null),l.return=t,e.return=t,l.sibling=e,t.child=l,t.child.memoizedState=ba(n),t.memoizedState=Ta,e):ks(t,a));if(i=e.memoizedState,i!==null&&(c=i.dehydrated,c!==null))return K0(e,t,a,r,c,i,n);if(l){l=r.fallback,a=t.mode,i=e.child,c=i.sibling;var d={mode:"hidden",children:r.children};return!(a&1)&&t.child!==i?(r=t.child,r.childLanes=0,r.pendingProps=d,t.deletions=null):(r=en(i,d),r.subtreeFlags=i.subtreeFlags&14680064),c!==null?l=en(c,l):(l=wn(l,a,n,null),l.flags|=2),l.return=t,r.return=t,r.sibling=l,t.child=r,r=l,l=t.child,a=e.child.memoizedState,a=a===null?ba(n):{baseLanes:a.baseLanes|n,cachePool:null,transitions:a.transitions},l.memoizedState=a,l.childLanes=e.childLanes&~n,t.memoizedState=Ta,r}return l=e.child,e=l.sibling,r=en(l,{mode:"visible",children:r.children}),!(t.mode&1)&&(r.lanes=n),r.return=t,r.sibling=null,e!==null&&(n=t.deletions,n===null?(t.deletions=[e],t.flags|=16):n.push(e)),t.child=r,t.memoizedState=null,r}function ks(e,t){return t=Qo({mode:"visible",children:t},e.mode,0,null),t.return=e,e.child=t}function Zi(e,t,n,r){return r!==null&&as(r),or(t,e.child,null,n),e=ks(t,t.pendingProps.children),e.flags|=2,t.memoizedState=null,e}function K0(e,t,n,r,i,l,a){if(n)return t.flags&256?(t.flags&=-257,r=Gl(Error(z(422))),Zi(e,t,a,r)):t.memoizedState!==null?(t.child=e.child,t.flags|=128,null):(l=r.fallback,i=t.mode,r=Qo({mode:"visible",children:r.children},i,0,null),l=wn(l,i,a,null),l.flags|=2,r.return=t,l.return=t,r.sibling=l,t.child=r,t.mode&1&&or(t,e.child,null,a),t.child.memoizedState=ba(a),t.memoizedState=Ta,l);if(!(t.mode&1))return Zi(e,t,a,null);if(i.data==="$!"){if(r=i.nextSibling&&i.nextSibling.dataset,r)var c=r.dgst;return r=c,l=Error(z(419)),r=Gl(l,r,void 0),Zi(e,t,a,r)}if(c=(a&e.childLanes)!==0,Oe||c){if(r=ye,r!==null){switch(a&-a){case 4:i=2;break;case 16:i=8;break;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:i=32;break;case 536870912:i=268435456;break;default:i=0}i=i&(r.suspendedLanes|a)?0:i,i!==0&&i!==l.retryLane&&(l.retryLane=i,It(e,i),ft(r,e,i,-1))}return Ps(),r=Gl(Error(z(421))),Zi(e,t,a,r)}return i.data==="$?"?(t.flags|=128,t.child=e.child,t=um.bind(null,e),i._reactRetry=t,null):(e=l.treeContext,Ve=Kt(i.nextSibling),He=t,te=!0,ct=null,e!==null&&(qe[Ze++]=Lt,qe[Ze++]=Nt,qe[Ze++]=kn,Lt=e.id,Nt=e.overflow,kn=t),t=ks(t,r.children),t.flags|=4096,t)}function bc(e,t,n){e.lanes|=t;var r=e.alternate;r!==null&&(r.lanes|=t),Ma(e.return,t,n)}function Yl(e,t,n,r,i){var l=e.memoizedState;l===null?e.memoizedState={isBackwards:t,rendering:null,renderingStartTime:0,last:r,tail:n,tailMode:i}:(l.isBackwards=t,l.rendering=null,l.renderingStartTime=0,l.last=r,l.tail=n,l.tailMode=i)}function Sf(e,t,n){var r=t.pendingProps,i=r.revealOrder,l=r.tail;if(Re(e,t,r.children,n),r=ne.current,r&2)r=r&1|2,t.flags|=128;else{if(e!==null&&e.flags&128)e:for(e=t.child;e!==null;){if(e.tag===13)e.memoizedState!==null&&bc(e,n,t);else if(e.tag===19)bc(e,n,t);else if(e.child!==null){e.child.return=e,e=e.child;continue}if(e===t)break e;for(;e.sibling===null;){if(e.return===null||e.return===t)break e;e=e.return}e.sibling.return=e.return,e=e.sibling}r&=1}if(q(ne,r),!(t.mode&1))t.memoizedState=null;else switch(i){case"forwards":for(n=t.child,i=null;n!==null;)e=n.alternate,e!==null&&zo(e)===null&&(i=n),n=n.sibling;n=i,n===null?(i=t.child,t.child=null):(i=n.sibling,n.sibling=null),Yl(t,!1,i,n,l);break;case"backwards":for(n=null,i=t.child,t.child=null;i!==null;){if(e=i.alternate,e!==null&&zo(e)===null){t.child=i;break}e=i.sibling,i.sibling=n,n=i,i=e}Yl(t,!0,n,null,l);break;case"together":Yl(t,!1,null,null,void 0);break;default:t.memoizedState=null}return t.child}function ao(e,t){!(t.mode&1)&&e!==null&&(e.alternate=null,t.alternate=null,t.flags|=2)}function At(e,t,n){if(e!==null&&(t.dependencies=e.dependencies),En|=t.lanes,!(n&t.childLanes))return null;if(e!==null&&t.child!==e.child)throw Error(z(153));if(t.child!==null){for(e=t.child,n=en(e,e.pendingProps),t.child=n,n.return=t;e.sibling!==null;)e=e.sibling,n=n.sibling=en(e,e.pendingProps),n.return=t;n.sibling=null}return t.child}function q0(e,t,n){switch(t.tag){case 3:xf(t),ir();break;case 5:Gd(t);break;case 1:Ue(t.type)&&So(t);break;case 4:ps(t,t.stateNode.containerInfo);break;case 10:var r=t.type._context,i=t.memoizedProps.value;q(_o,r._currentValue),r._currentValue=i;break;case 13:if(r=t.memoizedState,r!==null)return r.dehydrated!==null?(q(ne,ne.current&1),t.flags|=128,null):n&t.child.childLanes?kf(e,t,n):(q(ne,ne.current&1),e=At(e,t,n),e!==null?e.sibling:null);q(ne,ne.current&1);break;case 19:if(r=(n&t.childLanes)!==0,e.flags&128){if(r)return Sf(e,t,n);t.flags|=128}if(i=t.memoizedState,i!==null&&(i.rendering=null,i.tail=null,i.lastEffect=null),q(ne,ne.current),r)break;return null;case 22:case 23:return t.lanes=0,yf(e,t,n)}return At(e,t,n)}var Ef,Ia,Cf,_f;Ef=function(e,t){for(var n=t.child;n!==null;){if(n.tag===5||n.tag===6)e.appendChild(n.stateNode);else if(n.tag!==4&&n.child!==null){n.child.return=n,n=n.child;continue}if(n===t)break;for(;n.sibling===null;){if(n.return===null||n.return===t)return;n=n.return}n.sibling.return=n.return,n=n.sibling}};Ia=function(){};Cf=function(e,t,n,r){var i=e.memoizedProps;if(i!==r){e=t.stateNode,vn(kt.current);var l=null;switch(n){case"input":i=na(e,i),r=na(e,r),l=[];break;case"select":i=ie({},i,{value:void 0}),r=ie({},r,{value:void 0}),l=[];break;case"textarea":i=oa(e,i),r=oa(e,r),l=[];break;default:typeof i.onClick!="function"&&typeof r.onClick=="function"&&(e.onclick=xo)}aa(n,r);var a;n=null;for(g in i)if(!r.hasOwnProperty(g)&&i.hasOwnProperty(g)&&i[g]!=null)if(g==="style"){var c=i[g];for(a in c)c.hasOwnProperty(a)&&(n||(n={}),n[a]="")}else g!=="dangerouslySetInnerHTML"&&g!=="children"&&g!=="suppressContentEditableWarning"&&g!=="suppressHydrationWarning"&&g!=="autoFocus"&&(Qr.hasOwnProperty(g)?l||(l=[]):(l=l||[]).push(g,null));for(g in r){var d=r[g];if(c=i!=null?i[g]:void 0,r.hasOwnProperty(g)&&d!==c&&(d!=null||c!=null))if(g==="style")if(c){for(a in c)!c.hasOwnProperty(a)||d&&d.hasOwnProperty(a)||(n||(n={}),n[a]="");for(a in d)d.hasOwnProperty(a)&&c[a]!==d[a]&&(n||(n={}),n[a]=d[a])}else n||(l||(l=[]),l.push(g,n)),n=d;else g==="dangerouslySetInnerHTML"?(d=d?d.__html:void 0,c=c?c.__html:void 0,d!=null&&c!==d&&(l=l||[]).push(g,d)):g==="children"?typeof d!="string"&&typeof d!="number"||(l=l||[]).push(g,""+d):g!=="suppressContentEditableWarning"&&g!=="suppressHydrationWarning"&&(Qr.hasOwnProperty(g)?(d!=null&&g==="onScroll"&&J("scroll",e),l||c===d||(l=[])):(l=l||[]).push(g,d))}n&&(l=l||[]).push("style",n);var g=l;(t.updateQueue=g)&&(t.flags|=4)}};_f=function(e,t,n,r){n!==r&&(t.flags|=4)};function Nr(e,t){if(!te)switch(e.tailMode){case"hidden":t=e.tail;for(var n=null;t!==null;)t.alternate!==null&&(n=t),t=t.sibling;n===null?e.tail=null:n.sibling=null;break;case"collapsed":n=e.tail;for(var r=null;n!==null;)n.alternate!==null&&(r=n),n=n.sibling;r===null?t||e.tail===null?e.tail=null:e.tail.sibling=null:r.sibling=null}}function _e(e){var t=e.alternate!==null&&e.alternate.child===e.child,n=0,r=0;if(t)for(var i=e.child;i!==null;)n|=i.lanes|i.childLanes,r|=i.subtreeFlags&14680064,r|=i.flags&14680064,i.return=e,i=i.sibling;else for(i=e.child;i!==null;)n|=i.lanes|i.childLanes,r|=i.subtreeFlags,r|=i.flags,i.return=e,i=i.sibling;return e.subtreeFlags|=r,e.childLanes=n,t}function Z0(e,t,n){var r=t.pendingProps;switch(ls(t),t.tag){case 2:case 16:case 15:case 0:case 11:case 7:case 8:case 12:case 9:case 14:return _e(t),null;case 1:return Ue(t.type)&&ko(),_e(t),null;case 3:return r=t.stateNode,lr(),ee(De),ee(Pe),ms(),r.pendingContext&&(r.context=r.pendingContext,r.pendingContext=null),(e===null||e.child===null)&&(Ki(t)?t.flags|=4:e===null||e.memoizedState.isDehydrated&&!(t.flags&256)||(t.flags|=1024,ct!==null&&($a(ct),ct=null))),Ia(e,t),_e(t),null;case 5:hs(t);var i=vn(ii.current);if(n=t.type,e!==null&&t.stateNode!=null)Cf(e,t,n,r,i),e.ref!==t.ref&&(t.flags|=512,t.flags|=2097152);else{if(!r){if(t.stateNode===null)throw Error(z(166));return _e(t),null}if(e=vn(kt.current),Ki(t)){r=t.stateNode,n=t.type;var l=t.memoizedProps;switch(r[wt]=t,r[ni]=l,e=(t.mode&1)!==0,n){case"dialog":J("cancel",r),J("close",r);break;case"iframe":case"object":case"embed":J("load",r);break;case"video":case"audio":for(i=0;i<Fr.length;i++)J(Fr[i],r);break;case"source":J("error",r);break;case"img":case"image":case"link":J("error",r),J("load",r);break;case"details":J("toggle",r);break;case"input":Bu(r,l),J("invalid",r);break;case"select":r._wrapperState={wasMultiple:!!l.multiple},J("invalid",r);break;case"textarea":Vu(r,l),J("invalid",r)}aa(n,l),i=null;for(var a in l)if(l.hasOwnProperty(a)){var c=l[a];a==="children"?typeof c=="string"?r.textContent!==c&&(l.suppressHydrationWarning!==!0&&Xi(r.textContent,c,e),i=["children",c]):typeof c=="number"&&r.textContent!==""+c&&(l.suppressHydrationWarning!==!0&&Xi(r.textContent,c,e),i=["children",""+c]):Qr.hasOwnProperty(a)&&c!=null&&a==="onScroll"&&J("scroll",r)}switch(n){case"input":Oi(r),$u(r,l,!0);break;case"textarea":Oi(r),Hu(r);break;case"select":case"option":break;default:typeof l.onClick=="function"&&(r.onclick=xo)}r=i,t.updateQueue=r,r!==null&&(t.flags|=4)}else{a=i.nodeType===9?i:i.ownerDocument,e==="http://www.w3.org/1999/xhtml"&&(e=Zc(n)),e==="http://www.w3.org/1999/xhtml"?n==="script"?(e=a.createElement("div"),e.innerHTML="<script><\/script>",e=e.removeChild(e.firstChild)):typeof r.is=="string"?e=a.createElement(n,{is:r.is}):(e=a.createElement(n),n==="select"&&(a=e,r.multiple?a.multiple=!0:r.size&&(a.size=r.size))):e=a.createElementNS(e,n),e[wt]=t,e[ni]=r,Ef(e,t,!1,!1),t.stateNode=e;e:{switch(a=sa(n,r),n){case"dialog":J("cancel",e),J("close",e),i=r;break;case"iframe":case"object":case"embed":J("load",e),i=r;break;case"video":case"audio":for(i=0;i<Fr.length;i++)J(Fr[i],e);i=r;break;case"source":J("error",e),i=r;break;case"img":case"image":case"link":J("error",e),J("load",e),i=r;break;case"details":J("toggle",e),i=r;break;case"input":Bu(e,r),i=na(e,r),J("invalid",e);break;case"option":i=r;break;case"select":e._wrapperState={wasMultiple:!!r.multiple},i=ie({},r,{value:void 0}),J("invalid",e);break;case"textarea":Vu(e,r),i=oa(e,r),J("invalid",e);break;default:i=r}aa(n,i),c=i;for(l in c)if(c.hasOwnProperty(l)){var d=c[l];l==="style"?td(e,d):l==="dangerouslySetInnerHTML"?(d=d?d.__html:void 0,d!=null&&Jc(e,d)):l==="children"?typeof d=="string"?(n!=="textarea"||d!=="")&&Gr(e,d):typeof d=="number"&&Gr(e,""+d):l!=="suppressContentEditableWarning"&&l!=="suppressHydrationWarning"&&l!=="autoFocus"&&(Qr.hasOwnProperty(l)?d!=null&&l==="onScroll"&&J("scroll",e):d!=null&&Wa(e,l,d,a))}switch(n){case"input":Oi(e),$u(e,r,!1);break;case"textarea":Oi(e),Hu(e);break;case"option":r.value!=null&&e.setAttribute("value",""+tn(r.value));break;case"select":e.multiple=!!r.multiple,l=r.value,l!=null?Kn(e,!!r.multiple,l,!1):r.defaultValue!=null&&Kn(e,!!r.multiple,r.defaultValue,!0);break;default:typeof i.onClick=="function"&&(e.onclick=xo)}switch(n){case"button":case"input":case"select":case"textarea":r=!!r.autoFocus;break e;case"img":r=!0;break e;default:r=!1}}r&&(t.flags|=4)}t.ref!==null&&(t.flags|=512,t.flags|=2097152)}return _e(t),null;case 6:if(e&&t.stateNode!=null)_f(e,t,e.memoizedProps,r);else{if(typeof r!="string"&&t.stateNode===null)throw Error(z(166));if(n=vn(ii.current),vn(kt.current),Ki(t)){if(r=t.stateNode,n=t.memoizedProps,r[wt]=t,(l=r.nodeValue!==n)&&(e=He,e!==null))switch(e.tag){case 3:Xi(r.nodeValue,n,(e.mode&1)!==0);break;case 5:e.memoizedProps.suppressHydrationWarning!==!0&&Xi(r.nodeValue,n,(e.mode&1)!==0)}l&&(t.flags|=4)}else r=(n.nodeType===9?n:n.ownerDocument).createTextNode(r),r[wt]=t,t.stateNode=r}return _e(t),null;case 13:if(ee(ne),r=t.memoizedState,e===null||e.memoizedState!==null&&e.memoizedState.dehydrated!==null){if(te&&Ve!==null&&t.mode&1&&!(t.flags&128))$d(),ir(),t.flags|=98560,l=!1;else if(l=Ki(t),r!==null&&r.dehydrated!==null){if(e===null){if(!l)throw Error(z(318));if(l=t.memoizedState,l=l!==null?l.dehydrated:null,!l)throw Error(z(317));l[wt]=t}else ir(),!(t.flags&128)&&(t.memoizedState=null),t.flags|=4;_e(t),l=!1}else ct!==null&&($a(ct),ct=null),l=!0;if(!l)return t.flags&65536?t:null}return t.flags&128?(t.lanes=n,t):(r=r!==null,r!==(e!==null&&e.memoizedState!==null)&&r&&(t.child.flags|=8192,t.mode&1&&(e===null||ne.current&1?ge===0&&(ge=3):Ps())),t.updateQueue!==null&&(t.flags|=4),_e(t),null);case 4:return lr(),Ia(e,t),e===null&&ei(t.stateNode.containerInfo),_e(t),null;case 10:return cs(t.type._context),_e(t),null;case 17:return Ue(t.type)&&ko(),_e(t),null;case 19:if(ee(ne),l=t.memoizedState,l===null)return _e(t),null;if(r=(t.flags&128)!==0,a=l.rendering,a===null)if(r)Nr(l,!1);else{if(ge!==0||e!==null&&e.flags&128)for(e=t.child;e!==null;){if(a=zo(e),a!==null){for(t.flags|=128,Nr(l,!1),r=a.updateQueue,r!==null&&(t.updateQueue=r,t.flags|=4),t.subtreeFlags=0,r=n,n=t.child;n!==null;)l=n,e=r,l.flags&=14680066,a=l.alternate,a===null?(l.childLanes=0,l.lanes=e,l.child=null,l.subtreeFlags=0,l.memoizedProps=null,l.memoizedState=null,l.updateQueue=null,l.dependencies=null,l.stateNode=null):(l.childLanes=a.childLanes,l.lanes=a.lanes,l.child=a.child,l.subtreeFlags=0,l.deletions=null,l.memoizedProps=a.memoizedProps,l.memoizedState=a.memoizedState,l.updateQueue=a.updateQueue,l.type=a.type,e=a.dependencies,l.dependencies=e===null?null:{lanes:e.lanes,firstContext:e.firstContext}),n=n.sibling;return q(ne,ne.current&1|2),t.child}e=e.sibling}l.tail!==null&&ce()>sr&&(t.flags|=128,r=!0,Nr(l,!1),t.lanes=4194304)}else{if(!r)if(e=zo(a),e!==null){if(t.flags|=128,r=!0,n=e.updateQueue,n!==null&&(t.updateQueue=n,t.flags|=4),Nr(l,!0),l.tail===null&&l.tailMode==="hidden"&&!a.alternate&&!te)return _e(t),null}else 2*ce()-l.renderingStartTime>sr&&n!==1073741824&&(t.flags|=128,r=!0,Nr(l,!1),t.lanes=4194304);l.isBackwards?(a.sibling=t.child,t.child=a):(n=l.last,n!==null?n.sibling=a:t.child=a,l.last=a)}return l.tail!==null?(t=l.tail,l.rendering=t,l.tail=t.sibling,l.renderingStartTime=ce(),t.sibling=null,n=ne.current,q(ne,r?n&1|2:n&1),t):(_e(t),null);case 22:case 23:return Ms(),r=t.memoizedState!==null,e!==null&&e.memoizedState!==null!==r&&(t.flags|=8192),r&&t.mode&1?$e&1073741824&&(_e(t),t.subtreeFlags&6&&(t.flags|=8192)):_e(t),null;case 24:return null;case 25:return null}throw Error(z(156,t.tag))}function J0(e,t){switch(ls(t),t.tag){case 1:return Ue(t.type)&&ko(),e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 3:return lr(),ee(De),ee(Pe),ms(),e=t.flags,e&65536&&!(e&128)?(t.flags=e&-65537|128,t):null;case 5:return hs(t),null;case 13:if(ee(ne),e=t.memoizedState,e!==null&&e.dehydrated!==null){if(t.alternate===null)throw Error(z(340));ir()}return e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 19:return ee(ne),null;case 4:return lr(),null;case 10:return cs(t.type._context),null;case 22:case 23:return Ms(),null;case 24:return null;default:return null}}var Ji=!1,Me=!1,em=typeof WeakSet=="function"?WeakSet:Set,I=null;function Yn(e,t){var n=e.ref;if(n!==null)if(typeof n=="function")try{n(null)}catch(r){oe(e,t,r)}else n.current=null}function Aa(e,t,n){try{n()}catch(r){oe(e,t,r)}}var Ic=!1;function tm(e,t){if(ya=vo,e=Ld(),is(e)){if("selectionStart"in e)var n={start:e.selectionStart,end:e.selectionEnd};else e:{n=(n=e.ownerDocument)&&n.defaultView||window;var r=n.getSelection&&n.getSelection();if(r&&r.rangeCount!==0){n=r.anchorNode;var i=r.anchorOffset,l=r.focusNode;r=r.focusOffset;try{n.nodeType,l.nodeType}catch{n=null;break e}var a=0,c=-1,d=-1,g=0,C=0,E=e,S=null;t:for(;;){for(var L;E!==n||i!==0&&E.nodeType!==3||(c=a+i),E!==l||r!==0&&E.nodeType!==3||(d=a+r),E.nodeType===3&&(a+=E.nodeValue.length),(L=E.firstChild)!==null;)S=E,E=L;for(;;){if(E===e)break t;if(S===n&&++g===i&&(c=a),S===l&&++C===r&&(d=a),(L=E.nextSibling)!==null)break;E=S,S=E.parentNode}E=L}n=c===-1||d===-1?null:{start:c,end:d}}else n=null}n=n||{start:0,end:0}}else n=null;for(wa={focusedElem:e,selectionRange:n},vo=!1,I=t;I!==null;)if(t=I,e=t.child,(t.subtreeFlags&1028)!==0&&e!==null)e.return=t,I=e;else for(;I!==null;){t=I;try{var N=t.alternate;if(t.flags&1024)switch(t.tag){case 0:case 11:case 15:break;case 1:if(N!==null){var T=N.memoizedProps,$=N.memoizedState,v=t.stateNode,p=v.getSnapshotBeforeUpdate(t.elementType===t.type?T:st(t.type,T),$);v.__reactInternalSnapshotBeforeUpdate=p}break;case 3:var y=t.stateNode.containerInfo;y.nodeType===1?y.textContent="":y.nodeType===9&&y.documentElement&&y.removeChild(y.documentElement);break;case 5:case 6:case 4:case 17:break;default:throw Error(z(163))}}catch(_){oe(t,t.return,_)}if(e=t.sibling,e!==null){e.return=t.return,I=e;break}I=t.return}return N=Ic,Ic=!1,N}function Vr(e,t,n){var r=t.updateQueue;if(r=r!==null?r.lastEffect:null,r!==null){var i=r=r.next;do{if((i.tag&e)===e){var l=i.destroy;i.destroy=void 0,l!==void 0&&Aa(t,n,l)}i=i.next}while(i!==r)}}function Ho(e,t){if(t=t.updateQueue,t=t!==null?t.lastEffect:null,t!==null){var n=t=t.next;do{if((n.tag&e)===e){var r=n.create;n.destroy=r()}n=n.next}while(n!==t)}}function Fa(e){var t=e.ref;if(t!==null){var n=e.stateNode;switch(e.tag){case 5:e=n;break;default:e=n}typeof t=="function"?t(e):t.current=e}}function Mf(e){var t=e.alternate;t!==null&&(e.alternate=null,Mf(t)),e.child=null,e.deletions=null,e.sibling=null,e.tag===5&&(t=e.stateNode,t!==null&&(delete t[wt],delete t[ni],delete t[Sa],delete t[O0],delete t[D0])),e.stateNode=null,e.return=null,e.dependencies=null,e.memoizedProps=null,e.memoizedState=null,e.pendingProps=null,e.stateNode=null,e.updateQueue=null}function Pf(e){return e.tag===5||e.tag===3||e.tag===4}function Ac(e){e:for(;;){for(;e.sibling===null;){if(e.return===null||Pf(e.return))return null;e=e.return}for(e.sibling.return=e.return,e=e.sibling;e.tag!==5&&e.tag!==6&&e.tag!==18;){if(e.flags&2||e.child===null||e.tag===4)continue e;e.child.return=e,e=e.child}if(!(e.flags&2))return e.stateNode}}function Oa(e,t,n){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?n.nodeType===8?n.parentNode.insertBefore(e,t):n.insertBefore(e,t):(n.nodeType===8?(t=n.parentNode,t.insertBefore(e,n)):(t=n,t.appendChild(e)),n=n._reactRootContainer,n!=null||t.onclick!==null||(t.onclick=xo));else if(r!==4&&(e=e.child,e!==null))for(Oa(e,t,n),e=e.sibling;e!==null;)Oa(e,t,n),e=e.sibling}function Da(e,t,n){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?n.insertBefore(e,t):n.appendChild(e);else if(r!==4&&(e=e.child,e!==null))for(Da(e,t,n),e=e.sibling;e!==null;)Da(e,t,n),e=e.sibling}var we=null,ut=!1;function jt(e,t,n){for(n=n.child;n!==null;)zf(e,t,n),n=n.sibling}function zf(e,t,n){if(xt&&typeof xt.onCommitFiberUnmount=="function")try{xt.onCommitFiberUnmount(Fo,n)}catch{}switch(n.tag){case 5:Me||Yn(n,t);case 6:var r=we,i=ut;we=null,jt(e,t,n),we=r,ut=i,we!==null&&(ut?(e=we,n=n.stateNode,e.nodeType===8?e.parentNode.removeChild(n):e.removeChild(n)):we.removeChild(n.stateNode));break;case 18:we!==null&&(ut?(e=we,n=n.stateNode,e.nodeType===8?Bl(e.parentNode,n):e.nodeType===1&&Bl(e,n),qr(e)):Bl(we,n.stateNode));break;case 4:r=we,i=ut,we=n.stateNode.containerInfo,ut=!0,jt(e,t,n),we=r,ut=i;break;case 0:case 11:case 14:case 15:if(!Me&&(r=n.updateQueue,r!==null&&(r=r.lastEffect,r!==null))){i=r=r.next;do{var l=i,a=l.destroy;l=l.tag,a!==void 0&&(l&2||l&4)&&Aa(n,t,a),i=i.next}while(i!==r)}jt(e,t,n);break;case 1:if(!Me&&(Yn(n,t),r=n.stateNode,typeof r.componentWillUnmount=="function"))try{r.props=n.memoizedProps,r.state=n.memoizedState,r.componentWillUnmount()}catch(c){oe(n,t,c)}jt(e,t,n);break;case 21:jt(e,t,n);break;case 22:n.mode&1?(Me=(r=Me)||n.memoizedState!==null,jt(e,t,n),Me=r):jt(e,t,n);break;default:jt(e,t,n)}}function Fc(e){var t=e.updateQueue;if(t!==null){e.updateQueue=null;var n=e.stateNode;n===null&&(n=e.stateNode=new em),t.forEach(function(r){var i=cm.bind(null,e,r);n.has(r)||(n.add(r),r.then(i,i))})}}function at(e,t){var n=t.deletions;if(n!==null)for(var r=0;r<n.length;r++){var i=n[r];try{var l=e,a=t,c=a;e:for(;c!==null;){switch(c.tag){case 5:we=c.stateNode,ut=!1;break e;case 3:we=c.stateNode.containerInfo,ut=!0;break e;case 4:we=c.stateNode.containerInfo,ut=!0;break e}c=c.return}if(we===null)throw Error(z(160));zf(l,a,i),we=null,ut=!1;var d=i.alternate;d!==null&&(d.return=null),i.return=null}catch(g){oe(i,t,g)}}if(t.subtreeFlags&12854)for(t=t.child;t!==null;)Lf(t,e),t=t.sibling}function Lf(e,t){var n=e.alternate,r=e.flags;switch(e.tag){case 0:case 11:case 14:case 15:if(at(t,e),vt(e),r&4){try{Vr(3,e,e.return),Ho(3,e)}catch(T){oe(e,e.return,T)}try{Vr(5,e,e.return)}catch(T){oe(e,e.return,T)}}break;case 1:at(t,e),vt(e),r&512&&n!==null&&Yn(n,n.return);break;case 5:if(at(t,e),vt(e),r&512&&n!==null&&Yn(n,n.return),e.flags&32){var i=e.stateNode;try{Gr(i,"")}catch(T){oe(e,e.return,T)}}if(r&4&&(i=e.stateNode,i!=null)){var l=e.memoizedProps,a=n!==null?n.memoizedProps:l,c=e.type,d=e.updateQueue;if(e.updateQueue=null,d!==null)try{c==="input"&&l.type==="radio"&&l.name!=null&&Kc(i,l),sa(c,a);var g=sa(c,l);for(a=0;a<d.length;a+=2){var C=d[a],E=d[a+1];C==="style"?td(i,E):C==="dangerouslySetInnerHTML"?Jc(i,E):C==="children"?Gr(i,E):Wa(i,C,E,g)}switch(c){case"input":ra(i,l);break;case"textarea":qc(i,l);break;case"select":var S=i._wrapperState.wasMultiple;i._wrapperState.wasMultiple=!!l.multiple;var L=l.value;L!=null?Kn(i,!!l.multiple,L,!1):S!==!!l.multiple&&(l.defaultValue!=null?Kn(i,!!l.multiple,l.defaultValue,!0):Kn(i,!!l.multiple,l.multiple?[]:"",!1))}i[ni]=l}catch(T){oe(e,e.return,T)}}break;case 6:if(at(t,e),vt(e),r&4){if(e.stateNode===null)throw Error(z(162));i=e.stateNode,l=e.memoizedProps;try{i.nodeValue=l}catch(T){oe(e,e.return,T)}}break;case 3:if(at(t,e),vt(e),r&4&&n!==null&&n.memoizedState.isDehydrated)try{qr(t.containerInfo)}catch(T){oe(e,e.return,T)}break;case 4:at(t,e),vt(e);break;case 13:at(t,e),vt(e),i=e.child,i.flags&8192&&(l=i.memoizedState!==null,i.stateNode.isHidden=l,!l||i.alternate!==null&&i.alternate.memoizedState!==null||(Cs=ce())),r&4&&Fc(e);break;case 22:if(C=n!==null&&n.memoizedState!==null,e.mode&1?(Me=(g=Me)||C,at(t,e),Me=g):at(t,e),vt(e),r&8192){if(g=e.memoizedState!==null,(e.stateNode.isHidden=g)&&!C&&e.mode&1)for(I=e,C=e.child;C!==null;){for(E=I=C;I!==null;){switch(S=I,L=S.child,S.tag){case 0:case 11:case 14:case 15:Vr(4,S,S.return);break;case 1:Yn(S,S.return);var N=S.stateNode;if(typeof N.componentWillUnmount=="function"){r=S,n=S.return;try{t=r,N.props=t.memoizedProps,N.state=t.memoizedState,N.componentWillUnmount()}catch(T){oe(r,n,T)}}break;case 5:Yn(S,S.return);break;case 22:if(S.memoizedState!==null){Dc(E);continue}}L!==null?(L.return=S,I=L):Dc(E)}C=C.sibling}e:for(C=null,E=e;;){if(E.tag===5){if(C===null){C=E;try{i=E.stateNode,g?(l=i.style,typeof l.setProperty=="function"?l.setProperty("display","none","important"):l.display="none"):(c=E.stateNode,d=E.memoizedProps.style,a=d!=null&&d.hasOwnProperty("display")?d.display:null,c.style.display=ed("display",a))}catch(T){oe(e,e.return,T)}}}else if(E.tag===6){if(C===null)try{E.stateNode.nodeValue=g?"":E.memoizedProps}catch(T){oe(e,e.return,T)}}else if((E.tag!==22&&E.tag!==23||E.memoizedState===null||E===e)&&E.child!==null){E.child.return=E,E=E.child;continue}if(E===e)break e;for(;E.sibling===null;){if(E.return===null||E.return===e)break e;C===E&&(C=null),E=E.return}C===E&&(C=null),E.sibling.return=E.return,E=E.sibling}}break;case 19:at(t,e),vt(e),r&4&&Fc(e);break;case 21:break;default:at(t,e),vt(e)}}function vt(e){var t=e.flags;if(t&2){try{e:{for(var n=e.return;n!==null;){if(Pf(n)){var r=n;break e}n=n.return}throw Error(z(160))}switch(r.tag){case 5:var i=r.stateNode;r.flags&32&&(Gr(i,""),r.flags&=-33);var l=Ac(e);Da(e,l,i);break;case 3:case 4:var a=r.stateNode.containerInfo,c=Ac(e);Oa(e,c,a);break;default:throw Error(z(161))}}catch(d){oe(e,e.return,d)}e.flags&=-3}t&4096&&(e.flags&=-4097)}function nm(e,t,n){I=e,Nf(e,t,n)}function Nf(e,t,n){for(var r=(e.mode&1)!==0;I!==null;){var i=I,l=i.child;if(i.tag===22&&r){var a=i.memoizedState!==null||Ji;if(!a){var c=i.alternate,d=c!==null&&c.memoizedState!==null||Me;c=Ji;var g=Me;if(Ji=a,(Me=d)&&!g)for(I=i;I!==null;)a=I,d=a.child,a.tag===22&&a.memoizedState!==null?Uc(i):d!==null?(d.return=a,I=d):Uc(i);for(;l!==null;)I=l,Nf(l,t,n),l=l.sibling;I=i,Ji=c,Me=g}Oc(e,t,n)}else i.subtreeFlags&8772&&l!==null?(l.return=i,I=l):Oc(e,t,n)}}function Oc(e){for(;I!==null;){var t=I;if(t.flags&8772){var n=t.alternate;try{if(t.flags&8772)switch(t.tag){case 0:case 11:case 15:Me||Ho(5,t);break;case 1:var r=t.stateNode;if(t.flags&4&&!Me)if(n===null)r.componentDidMount();else{var i=t.elementType===t.type?n.memoizedProps:st(t.type,n.memoizedProps);r.componentDidUpdate(i,n.memoizedState,r.__reactInternalSnapshotBeforeUpdate)}var l=t.updateQueue;l!==null&&kc(t,l,r);break;case 3:var a=t.updateQueue;if(a!==null){if(n=null,t.child!==null)switch(t.child.tag){case 5:n=t.child.stateNode;break;case 1:n=t.child.stateNode}kc(t,a,n)}break;case 5:var c=t.stateNode;if(n===null&&t.flags&4){n=c;var d=t.memoizedProps;switch(t.type){case"button":case"input":case"select":case"textarea":d.autoFocus&&n.focus();break;case"img":d.src&&(n.src=d.src)}}break;case 6:break;case 4:break;case 12:break;case 13:if(t.memoizedState===null){var g=t.alternate;if(g!==null){var C=g.memoizedState;if(C!==null){var E=C.dehydrated;E!==null&&qr(E)}}}break;case 19:case 17:case 21:case 22:case 23:case 25:break;default:throw Error(z(163))}Me||t.flags&512&&Fa(t)}catch(S){oe(t,t.return,S)}}if(t===e){I=null;break}if(n=t.sibling,n!==null){n.return=t.return,I=n;break}I=t.return}}function Dc(e){for(;I!==null;){var t=I;if(t===e){I=null;break}var n=t.sibling;if(n!==null){n.return=t.return,I=n;break}I=t.return}}function Uc(e){for(;I!==null;){var t=I;try{switch(t.tag){case 0:case 11:case 15:var n=t.return;try{Ho(4,t)}catch(d){oe(t,n,d)}break;case 1:var r=t.stateNode;if(typeof r.componentDidMount=="function"){var i=t.return;try{r.componentDidMount()}catch(d){oe(t,i,d)}}var l=t.return;try{Fa(t)}catch(d){oe(t,l,d)}break;case 5:var a=t.return;try{Fa(t)}catch(d){oe(t,a,d)}}}catch(d){oe(t,t.return,d)}if(t===e){I=null;break}var c=t.sibling;if(c!==null){c.return=t.return,I=c;break}I=t.return}}var rm=Math.ceil,Ro=Ft.ReactCurrentDispatcher,Ss=Ft.ReactCurrentOwner,et=Ft.ReactCurrentBatchConfig,Q=0,ye=null,fe=null,xe=0,$e=0,Xn=on(0),ge=0,si=null,En=0,Wo=0,Es=0,Hr=null,Fe=null,Cs=0,sr=1/0,Pt=null,To=!1,Ua=null,Zt=null,eo=!1,Qt=null,bo=0,Wr=0,ja=null,so=-1,uo=0;function Te(){return Q&6?ce():so!==-1?so:so=ce()}function Jt(e){return e.mode&1?Q&2&&xe!==0?xe&-xe:j0.transition!==null?(uo===0&&(uo=pd()),uo):(e=Y,e!==0||(e=window.event,e=e===void 0?16:xd(e.type)),e):1}function ft(e,t,n,r){if(50<Wr)throw Wr=0,ja=null,Error(z(185));ui(e,n,r),(!(Q&2)||e!==ye)&&(e===ye&&(!(Q&2)&&(Wo|=n),ge===4&&Ht(e,xe)),je(e,r),n===1&&Q===0&&!(t.mode&1)&&(sr=ce()+500,Bo&&ln()))}function je(e,t){var n=e.callbackNode;$h(e,t);var r=go(e,e===ye?xe:0);if(r===0)n!==null&&Gu(n),e.callbackNode=null,e.callbackPriority=0;else if(t=r&-r,e.callbackPriority!==t){if(n!=null&&Gu(n),t===1)e.tag===0?U0(jc.bind(null,e)):Ud(jc.bind(null,e)),A0(function(){!(Q&6)&&ln()}),n=null;else{switch(hd(r)){case 1:n=Ka;break;case 4:n=dd;break;case 16:n=mo;break;case 536870912:n=fd;break;default:n=mo}n=Df(n,Rf.bind(null,e))}e.callbackPriority=t,e.callbackNode=n}}function Rf(e,t){if(so=-1,uo=0,Q&6)throw Error(z(327));var n=e.callbackNode;if(tr()&&e.callbackNode!==n)return null;var r=go(e,e===ye?xe:0);if(r===0)return null;if(r&30||r&e.expiredLanes||t)t=Io(e,r);else{t=r;var i=Q;Q|=2;var l=bf();(ye!==e||xe!==t)&&(Pt=null,sr=ce()+500,yn(e,t));do try{lm();break}catch(c){Tf(e,c)}while(!0);us(),Ro.current=l,Q=i,fe!==null?t=0:(ye=null,xe=0,t=ge)}if(t!==0){if(t===2&&(i=pa(e),i!==0&&(r=i,t=Ba(e,i))),t===1)throw n=si,yn(e,0),Ht(e,r),je(e,ce()),n;if(t===6)Ht(e,r);else{if(i=e.current.alternate,!(r&30)&&!im(i)&&(t=Io(e,r),t===2&&(l=pa(e),l!==0&&(r=l,t=Ba(e,l))),t===1))throw n=si,yn(e,0),Ht(e,r),je(e,ce()),n;switch(e.finishedWork=i,e.finishedLanes=r,t){case 0:case 1:throw Error(z(345));case 2:hn(e,Fe,Pt);break;case 3:if(Ht(e,r),(r&130023424)===r&&(t=Cs+500-ce(),10<t)){if(go(e,0)!==0)break;if(i=e.suspendedLanes,(i&r)!==r){Te(),e.pingedLanes|=e.suspendedLanes&i;break}e.timeoutHandle=ka(hn.bind(null,e,Fe,Pt),t);break}hn(e,Fe,Pt);break;case 4:if(Ht(e,r),(r&4194240)===r)break;for(t=e.eventTimes,i=-1;0<r;){var a=31-dt(r);l=1<<a,a=t[a],a>i&&(i=a),r&=~l}if(r=i,r=ce()-r,r=(120>r?120:480>r?480:1080>r?1080:1920>r?1920:3e3>r?3e3:4320>r?4320:1960*rm(r/1960))-r,10<r){e.timeoutHandle=ka(hn.bind(null,e,Fe,Pt),r);break}hn(e,Fe,Pt);break;case 5:hn(e,Fe,Pt);break;default:throw Error(z(329))}}}return je(e,ce()),e.callbackNode===n?Rf.bind(null,e):null}function Ba(e,t){var n=Hr;return e.current.memoizedState.isDehydrated&&(yn(e,t).flags|=256),e=Io(e,t),e!==2&&(t=Fe,Fe=n,t!==null&&$a(t)),e}function $a(e){Fe===null?Fe=e:Fe.push.apply(Fe,e)}function im(e){for(var t=e;;){if(t.flags&16384){var n=t.updateQueue;if(n!==null&&(n=n.stores,n!==null))for(var r=0;r<n.length;r++){var i=n[r],l=i.getSnapshot;i=i.value;try{if(!pt(l(),i))return!1}catch{return!1}}}if(n=t.child,t.subtreeFlags&16384&&n!==null)n.return=t,t=n;else{if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return!0;t=t.return}t.sibling.return=t.return,t=t.sibling}}return!0}function Ht(e,t){for(t&=~Es,t&=~Wo,e.suspendedLanes|=t,e.pingedLanes&=~t,e=e.expirationTimes;0<t;){var n=31-dt(t),r=1<<n;e[n]=-1,t&=~r}}function jc(e){if(Q&6)throw Error(z(327));tr();var t=go(e,0);if(!(t&1))return je(e,ce()),null;var n=Io(e,t);if(e.tag!==0&&n===2){var r=pa(e);r!==0&&(t=r,n=Ba(e,r))}if(n===1)throw n=si,yn(e,0),Ht(e,t),je(e,ce()),n;if(n===6)throw Error(z(345));return e.finishedWork=e.current.alternate,e.finishedLanes=t,hn(e,Fe,Pt),je(e,ce()),null}function _s(e,t){var n=Q;Q|=1;try{return e(t)}finally{Q=n,Q===0&&(sr=ce()+500,Bo&&ln())}}function Cn(e){Qt!==null&&Qt.tag===0&&!(Q&6)&&tr();var t=Q;Q|=1;var n=et.transition,r=Y;try{if(et.transition=null,Y=1,e)return e()}finally{Y=r,et.transition=n,Q=t,!(Q&6)&&ln()}}function Ms(){$e=Xn.current,ee(Xn)}function yn(e,t){e.finishedWork=null,e.finishedLanes=0;var n=e.timeoutHandle;if(n!==-1&&(e.timeoutHandle=-1,I0(n)),fe!==null)for(n=fe.return;n!==null;){var r=n;switch(ls(r),r.tag){case 1:r=r.type.childContextTypes,r!=null&&ko();break;case 3:lr(),ee(De),ee(Pe),ms();break;case 5:hs(r);break;case 4:lr();break;case 13:ee(ne);break;case 19:ee(ne);break;case 10:cs(r.type._context);break;case 22:case 23:Ms()}n=n.return}if(ye=e,fe=e=en(e.current,null),xe=$e=t,ge=0,si=null,Es=Wo=En=0,Fe=Hr=null,gn!==null){for(t=0;t<gn.length;t++)if(n=gn[t],r=n.interleaved,r!==null){n.interleaved=null;var i=r.next,l=n.pending;if(l!==null){var a=l.next;l.next=i,r.next=a}n.pending=r}gn=null}return e}function Tf(e,t){do{var n=fe;try{if(us(),oo.current=No,Lo){for(var r=re.memoizedState;r!==null;){var i=r.queue;i!==null&&(i.pending=null),r=r.next}Lo=!1}if(Sn=0,ve=me=re=null,$r=!1,oi=0,Ss.current=null,n===null||n.return===null){ge=1,si=t,fe=null;break}e:{var l=e,a=n.return,c=n,d=t;if(t=xe,c.flags|=32768,d!==null&&typeof d=="object"&&typeof d.then=="function"){var g=d,C=c,E=C.tag;if(!(C.mode&1)&&(E===0||E===11||E===15)){var S=C.alternate;S?(C.updateQueue=S.updateQueue,C.memoizedState=S.memoizedState,C.lanes=S.lanes):(C.updateQueue=null,C.memoizedState=null)}var L=Pc(a);if(L!==null){L.flags&=-257,zc(L,a,c,l,t),L.mode&1&&Mc(l,g,t),t=L,d=g;var N=t.updateQueue;if(N===null){var T=new Set;T.add(d),t.updateQueue=T}else N.add(d);break e}else{if(!(t&1)){Mc(l,g,t),Ps();break e}d=Error(z(426))}}else if(te&&c.mode&1){var $=Pc(a);if($!==null){!($.flags&65536)&&($.flags|=256),zc($,a,c,l,t),as(ar(d,c));break e}}l=d=ar(d,c),ge!==4&&(ge=2),Hr===null?Hr=[l]:Hr.push(l),l=a;do{switch(l.tag){case 3:l.flags|=65536,t&=-t,l.lanes|=t;var v=mf(l,d,t);xc(l,v);break e;case 1:c=d;var p=l.type,y=l.stateNode;if(!(l.flags&128)&&(typeof p.getDerivedStateFromError=="function"||y!==null&&typeof y.componentDidCatch=="function"&&(Zt===null||!Zt.has(y)))){l.flags|=65536,t&=-t,l.lanes|=t;var _=gf(l,c,t);xc(l,_);break e}}l=l.return}while(l!==null)}Af(n)}catch(R){t=R,fe===n&&n!==null&&(fe=n=n.return);continue}break}while(!0)}function bf(){var e=Ro.current;return Ro.current=No,e===null?No:e}function Ps(){(ge===0||ge===3||ge===2)&&(ge=4),ye===null||!(En&268435455)&&!(Wo&268435455)||Ht(ye,xe)}function Io(e,t){var n=Q;Q|=2;var r=bf();(ye!==e||xe!==t)&&(Pt=null,yn(e,t));do try{om();break}catch(i){Tf(e,i)}while(!0);if(us(),Q=n,Ro.current=r,fe!==null)throw Error(z(261));return ye=null,xe=0,ge}function om(){for(;fe!==null;)If(fe)}function lm(){for(;fe!==null&&!bh();)If(fe)}function If(e){var t=Of(e.alternate,e,$e);e.memoizedProps=e.pendingProps,t===null?Af(e):fe=t,Ss.current=null}function Af(e){var t=e;do{var n=t.alternate;if(e=t.return,t.flags&32768){if(n=J0(n,t),n!==null){n.flags&=32767,fe=n;return}if(e!==null)e.flags|=32768,e.subtreeFlags=0,e.deletions=null;else{ge=6,fe=null;return}}else if(n=Z0(n,t,$e),n!==null){fe=n;return}if(t=t.sibling,t!==null){fe=t;return}fe=t=e}while(t!==null);ge===0&&(ge=5)}function hn(e,t,n){var r=Y,i=et.transition;try{et.transition=null,Y=1,am(e,t,n,r)}finally{et.transition=i,Y=r}return null}function am(e,t,n,r){do tr();while(Qt!==null);if(Q&6)throw Error(z(327));n=e.finishedWork;var i=e.finishedLanes;if(n===null)return null;if(e.finishedWork=null,e.finishedLanes=0,n===e.current)throw Error(z(177));e.callbackNode=null,e.callbackPriority=0;var l=n.lanes|n.childLanes;if(Vh(e,l),e===ye&&(fe=ye=null,xe=0),!(n.subtreeFlags&2064)&&!(n.flags&2064)||eo||(eo=!0,Df(mo,function(){return tr(),null})),l=(n.flags&15990)!==0,n.subtreeFlags&15990||l){l=et.transition,et.transition=null;var a=Y;Y=1;var c=Q;Q|=4,Ss.current=null,tm(e,n),Lf(n,e),L0(wa),vo=!!ya,wa=ya=null,e.current=n,nm(n,e,i),Ih(),Q=c,Y=a,et.transition=l}else e.current=n;if(eo&&(eo=!1,Qt=e,bo=i),l=e.pendingLanes,l===0&&(Zt=null),Oh(n.stateNode,r),je(e,ce()),t!==null)for(r=e.onRecoverableError,n=0;n<t.length;n++)i=t[n],r(i.value,{componentStack:i.stack,digest:i.digest});if(To)throw To=!1,e=Ua,Ua=null,e;return bo&1&&e.tag!==0&&tr(),l=e.pendingLanes,l&1?e===ja?Wr++:(Wr=0,ja=e):Wr=0,ln(),null}function tr(){if(Qt!==null){var e=hd(bo),t=et.transition,n=Y;try{if(et.transition=null,Y=16>e?16:e,Qt===null)var r=!1;else{if(e=Qt,Qt=null,bo=0,Q&6)throw Error(z(331));var i=Q;for(Q|=4,I=e.current;I!==null;){var l=I,a=l.child;if(I.flags&16){var c=l.deletions;if(c!==null){for(var d=0;d<c.length;d++){var g=c[d];for(I=g;I!==null;){var C=I;switch(C.tag){case 0:case 11:case 15:Vr(8,C,l)}var E=C.child;if(E!==null)E.return=C,I=E;else for(;I!==null;){C=I;var S=C.sibling,L=C.return;if(Mf(C),C===g){I=null;break}if(S!==null){S.return=L,I=S;break}I=L}}}var N=l.alternate;if(N!==null){var T=N.child;if(T!==null){N.child=null;do{var $=T.sibling;T.sibling=null,T=$}while(T!==null)}}I=l}}if(l.subtreeFlags&2064&&a!==null)a.return=l,I=a;else e:for(;I!==null;){if(l=I,l.flags&2048)switch(l.tag){case 0:case 11:case 15:Vr(9,l,l.return)}var v=l.sibling;if(v!==null){v.return=l.return,I=v;break e}I=l.return}}var p=e.current;for(I=p;I!==null;){a=I;var y=a.child;if(a.subtreeFlags&2064&&y!==null)y.return=a,I=y;else e:for(a=p;I!==null;){if(c=I,c.flags&2048)try{switch(c.tag){case 0:case 11:case 15:Ho(9,c)}}catch(R){oe(c,c.return,R)}if(c===a){I=null;break e}var _=c.sibling;if(_!==null){_.return=c.return,I=_;break e}I=c.return}}if(Q=i,ln(),xt&&typeof xt.onPostCommitFiberRoot=="function")try{xt.onPostCommitFiberRoot(Fo,e)}catch{}r=!0}return r}finally{Y=n,et.transition=t}}return!1}function Bc(e,t,n){t=ar(n,t),t=mf(e,t,1),e=qt(e,t,1),t=Te(),e!==null&&(ui(e,1,t),je(e,t))}function oe(e,t,n){if(e.tag===3)Bc(e,e,n);else for(;t!==null;){if(t.tag===3){Bc(t,e,n);break}else if(t.tag===1){var r=t.stateNode;if(typeof t.type.getDerivedStateFromError=="function"||typeof r.componentDidCatch=="function"&&(Zt===null||!Zt.has(r))){e=ar(n,e),e=gf(t,e,1),t=qt(t,e,1),e=Te(),t!==null&&(ui(t,1,e),je(t,e));break}}t=t.return}}function sm(e,t,n){var r=e.pingCache;r!==null&&r.delete(t),t=Te(),e.pingedLanes|=e.suspendedLanes&n,ye===e&&(xe&n)===n&&(ge===4||ge===3&&(xe&130023424)===xe&&500>ce()-Cs?yn(e,0):Es|=n),je(e,t)}function Ff(e,t){t===0&&(e.mode&1?(t=ji,ji<<=1,!(ji&130023424)&&(ji=4194304)):t=1);var n=Te();e=It(e,t),e!==null&&(ui(e,t,n),je(e,n))}function um(e){var t=e.memoizedState,n=0;t!==null&&(n=t.retryLane),Ff(e,n)}function cm(e,t){var n=0;switch(e.tag){case 13:var r=e.stateNode,i=e.memoizedState;i!==null&&(n=i.retryLane);break;case 19:r=e.stateNode;break;default:throw Error(z(314))}r!==null&&r.delete(t),Ff(e,n)}var Of;Of=function(e,t,n){if(e!==null)if(e.memoizedProps!==t.pendingProps||De.current)Oe=!0;else{if(!(e.lanes&n)&&!(t.flags&128))return Oe=!1,q0(e,t,n);Oe=!!(e.flags&131072)}else Oe=!1,te&&t.flags&1048576&&jd(t,Co,t.index);switch(t.lanes=0,t.tag){case 2:var r=t.type;ao(e,t),e=t.pendingProps;var i=rr(t,Pe.current);er(t,n),i=vs(null,t,r,e,i,n);var l=ys();return t.flags|=1,typeof i=="object"&&i!==null&&typeof i.render=="function"&&i.$$typeof===void 0?(t.tag=1,t.memoizedState=null,t.updateQueue=null,Ue(r)?(l=!0,So(t)):l=!1,t.memoizedState=i.state!==null&&i.state!==void 0?i.state:null,fs(t),i.updater=Vo,t.stateNode=i,i._reactInternals=t,za(t,r,e,n),t=Ra(null,t,r,!0,l,n)):(t.tag=0,te&&l&&os(t),Re(null,t,i,n),t=t.child),t;case 16:r=t.elementType;e:{switch(ao(e,t),e=t.pendingProps,i=r._init,r=i(r._payload),t.type=r,i=t.tag=fm(r),e=st(r,e),i){case 0:t=Na(null,t,r,e,n);break e;case 1:t=Rc(null,t,r,e,n);break e;case 11:t=Lc(null,t,r,e,n);break e;case 14:t=Nc(null,t,r,st(r.type,e),n);break e}throw Error(z(306,r,""))}return t;case 0:return r=t.type,i=t.pendingProps,i=t.elementType===r?i:st(r,i),Na(e,t,r,i,n);case 1:return r=t.type,i=t.pendingProps,i=t.elementType===r?i:st(r,i),Rc(e,t,r,i,n);case 3:e:{if(xf(t),e===null)throw Error(z(387));r=t.pendingProps,l=t.memoizedState,i=l.element,Qd(e,t),Po(t,r,null,n);var a=t.memoizedState;if(r=a.element,l.isDehydrated)if(l={element:r,isDehydrated:!1,cache:a.cache,pendingSuspenseBoundaries:a.pendingSuspenseBoundaries,transitions:a.transitions},t.updateQueue.baseState=l,t.memoizedState=l,t.flags&256){i=ar(Error(z(423)),t),t=Tc(e,t,r,n,i);break e}else if(r!==i){i=ar(Error(z(424)),t),t=Tc(e,t,r,n,i);break e}else for(Ve=Kt(t.stateNode.containerInfo.firstChild),He=t,te=!0,ct=null,n=Hd(t,null,r,n),t.child=n;n;)n.flags=n.flags&-3|4096,n=n.sibling;else{if(ir(),r===i){t=At(e,t,n);break e}Re(e,t,r,n)}t=t.child}return t;case 5:return Gd(t),e===null&&_a(t),r=t.type,i=t.pendingProps,l=e!==null?e.memoizedProps:null,a=i.children,xa(r,i)?a=null:l!==null&&xa(r,l)&&(t.flags|=32),wf(e,t),Re(e,t,a,n),t.child;case 6:return e===null&&_a(t),null;case 13:return kf(e,t,n);case 4:return ps(t,t.stateNode.containerInfo),r=t.pendingProps,e===null?t.child=or(t,null,r,n):Re(e,t,r,n),t.child;case 11:return r=t.type,i=t.pendingProps,i=t.elementType===r?i:st(r,i),Lc(e,t,r,i,n);case 7:return Re(e,t,t.pendingProps,n),t.child;case 8:return Re(e,t,t.pendingProps.children,n),t.child;case 12:return Re(e,t,t.pendingProps.children,n),t.child;case 10:e:{if(r=t.type._context,i=t.pendingProps,l=t.memoizedProps,a=i.value,q(_o,r._currentValue),r._currentValue=a,l!==null)if(pt(l.value,a)){if(l.children===i.children&&!De.current){t=At(e,t,n);break e}}else for(l=t.child,l!==null&&(l.return=t);l!==null;){var c=l.dependencies;if(c!==null){a=l.child;for(var d=c.firstContext;d!==null;){if(d.context===r){if(l.tag===1){d=Rt(-1,n&-n),d.tag=2;var g=l.updateQueue;if(g!==null){g=g.shared;var C=g.pending;C===null?d.next=d:(d.next=C.next,C.next=d),g.pending=d}}l.lanes|=n,d=l.alternate,d!==null&&(d.lanes|=n),Ma(l.return,n,t),c.lanes|=n;break}d=d.next}}else if(l.tag===10)a=l.type===t.type?null:l.child;else if(l.tag===18){if(a=l.return,a===null)throw Error(z(341));a.lanes|=n,c=a.alternate,c!==null&&(c.lanes|=n),Ma(a,n,t),a=l.sibling}else a=l.child;if(a!==null)a.return=l;else for(a=l;a!==null;){if(a===t){a=null;break}if(l=a.sibling,l!==null){l.return=a.return,a=l;break}a=a.return}l=a}Re(e,t,i.children,n),t=t.child}return t;case 9:return i=t.type,r=t.pendingProps.children,er(t,n),i=tt(i),r=r(i),t.flags|=1,Re(e,t,r,n),t.child;case 14:return r=t.type,i=st(r,t.pendingProps),i=st(r.type,i),Nc(e,t,r,i,n);case 15:return vf(e,t,t.type,t.pendingProps,n);case 17:return r=t.type,i=t.pendingProps,i=t.elementType===r?i:st(r,i),ao(e,t),t.tag=1,Ue(r)?(e=!0,So(t)):e=!1,er(t,n),hf(t,r,i),za(t,r,i,n),Ra(null,t,r,!0,e,n);case 19:return Sf(e,t,n);case 22:return yf(e,t,n)}throw Error(z(156,t.tag))};function Df(e,t){return cd(e,t)}function dm(e,t,n,r){this.tag=e,this.key=n,this.sibling=this.child=this.return=this.stateNode=this.type=this.elementType=null,this.index=0,this.ref=null,this.pendingProps=t,this.dependencies=this.memoizedState=this.updateQueue=this.memoizedProps=null,this.mode=r,this.subtreeFlags=this.flags=0,this.deletions=null,this.childLanes=this.lanes=0,this.alternate=null}function Je(e,t,n,r){return new dm(e,t,n,r)}function zs(e){return e=e.prototype,!(!e||!e.isReactComponent)}function fm(e){if(typeof e=="function")return zs(e)?1:0;if(e!=null){if(e=e.$$typeof,e===Ga)return 11;if(e===Ya)return 14}return 2}function en(e,t){var n=e.alternate;return n===null?(n=Je(e.tag,t,e.key,e.mode),n.elementType=e.elementType,n.type=e.type,n.stateNode=e.stateNode,n.alternate=e,e.alternate=n):(n.pendingProps=t,n.type=e.type,n.flags=0,n.subtreeFlags=0,n.deletions=null),n.flags=e.flags&14680064,n.childLanes=e.childLanes,n.lanes=e.lanes,n.child=e.child,n.memoizedProps=e.memoizedProps,n.memoizedState=e.memoizedState,n.updateQueue=e.updateQueue,t=e.dependencies,n.dependencies=t===null?null:{lanes:t.lanes,firstContext:t.firstContext},n.sibling=e.sibling,n.index=e.index,n.ref=e.ref,n}function co(e,t,n,r,i,l){var a=2;if(r=e,typeof e=="function")zs(e)&&(a=1);else if(typeof e=="string")a=5;else e:switch(e){case Un:return wn(n.children,i,l,t);case Qa:a=8,i|=8;break;case Zl:return e=Je(12,n,t,i|2),e.elementType=Zl,e.lanes=l,e;case Jl:return e=Je(13,n,t,i),e.elementType=Jl,e.lanes=l,e;case ea:return e=Je(19,n,t,i),e.elementType=ea,e.lanes=l,e;case Gc:return Qo(n,i,l,t);default:if(typeof e=="object"&&e!==null)switch(e.$$typeof){case Wc:a=10;break e;case Qc:a=9;break e;case Ga:a=11;break e;case Ya:a=14;break e;case Bt:a=16,r=null;break e}throw Error(z(130,e==null?e:typeof e,""))}return t=Je(a,n,t,i),t.elementType=e,t.type=r,t.lanes=l,t}function wn(e,t,n,r){return e=Je(7,e,r,t),e.lanes=n,e}function Qo(e,t,n,r){return e=Je(22,e,r,t),e.elementType=Gc,e.lanes=n,e.stateNode={isHidden:!1},e}function Xl(e,t,n){return e=Je(6,e,null,t),e.lanes=n,e}function Kl(e,t,n){return t=Je(4,e.children!==null?e.children:[],e.key,t),t.lanes=n,t.stateNode={containerInfo:e.containerInfo,pendingChildren:null,implementation:e.implementation},t}function pm(e,t,n,r,i){this.tag=t,this.containerInfo=e,this.finishedWork=this.pingCache=this.current=this.pendingChildren=null,this.timeoutHandle=-1,this.callbackNode=this.pendingContext=this.context=null,this.callbackPriority=0,this.eventTimes=bl(0),this.expirationTimes=bl(-1),this.entangledLanes=this.finishedLanes=this.mutableReadLanes=this.expiredLanes=this.pingedLanes=this.suspendedLanes=this.pendingLanes=0,this.entanglements=bl(0),this.identifierPrefix=r,this.onRecoverableError=i,this.mutableSourceEagerHydrationData=null}function Ls(e,t,n,r,i,l,a,c,d){return e=new pm(e,t,n,c,d),t===1?(t=1,l===!0&&(t|=8)):t=0,l=Je(3,null,null,t),e.current=l,l.stateNode=e,l.memoizedState={element:r,isDehydrated:n,cache:null,transitions:null,pendingSuspenseBoundaries:null},fs(l),e}function hm(e,t,n){var r=3<arguments.length&&arguments[3]!==void 0?arguments[3]:null;return{$$typeof:Dn,key:r==null?null:""+r,children:e,containerInfo:t,implementation:n}}function Uf(e){if(!e)return nn;e=e._reactInternals;e:{if(Mn(e)!==e||e.tag!==1)throw Error(z(170));var t=e;do{switch(t.tag){case 3:t=t.stateNode.context;break e;case 1:if(Ue(t.type)){t=t.stateNode.__reactInternalMemoizedMergedChildContext;break e}}t=t.return}while(t!==null);throw Error(z(171))}if(e.tag===1){var n=e.type;if(Ue(n))return Dd(e,n,t)}return t}function jf(e,t,n,r,i,l,a,c,d){return e=Ls(n,r,!0,e,i,l,a,c,d),e.context=Uf(null),n=e.current,r=Te(),i=Jt(n),l=Rt(r,i),l.callback=t??null,qt(n,l,i),e.current.lanes=i,ui(e,i,r),je(e,r),e}function Go(e,t,n,r){var i=t.current,l=Te(),a=Jt(i);return n=Uf(n),t.context===null?t.context=n:t.pendingContext=n,t=Rt(l,a),t.payload={element:e},r=r===void 0?null:r,r!==null&&(t.callback=r),e=qt(i,t,a),e!==null&&(ft(e,i,a,l),io(e,i,a)),a}function Ao(e){if(e=e.current,!e.child)return null;switch(e.child.tag){case 5:return e.child.stateNode;default:return e.child.stateNode}}function $c(e,t){if(e=e.memoizedState,e!==null&&e.dehydrated!==null){var n=e.retryLane;e.retryLane=n!==0&&n<t?n:t}}function Ns(e,t){$c(e,t),(e=e.alternate)&&$c(e,t)}function mm(){return null}var Bf=typeof reportError=="function"?reportError:function(e){console.error(e)};function Rs(e){this._internalRoot=e}Yo.prototype.render=Rs.prototype.render=function(e){var t=this._internalRoot;if(t===null)throw Error(z(409));Go(e,t,null,null)};Yo.prototype.unmount=Rs.prototype.unmount=function(){var e=this._internalRoot;if(e!==null){this._internalRoot=null;var t=e.containerInfo;Cn(function(){Go(null,e,null,null)}),t[bt]=null}};function Yo(e){this._internalRoot=e}Yo.prototype.unstable_scheduleHydration=function(e){if(e){var t=vd();e={blockedOn:null,target:e,priority:t};for(var n=0;n<Vt.length&&t!==0&&t<Vt[n].priority;n++);Vt.splice(n,0,e),n===0&&wd(e)}};function Ts(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11)}function Xo(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11&&(e.nodeType!==8||e.nodeValue!==" react-mount-point-unstable "))}function Vc(){}function gm(e,t,n,r,i){if(i){if(typeof r=="function"){var l=r;r=function(){var g=Ao(a);l.call(g)}}var a=jf(t,r,e,0,null,!1,!1,"",Vc);return e._reactRootContainer=a,e[bt]=a.current,ei(e.nodeType===8?e.parentNode:e),Cn(),a}for(;i=e.lastChild;)e.removeChild(i);if(typeof r=="function"){var c=r;r=function(){var g=Ao(d);c.call(g)}}var d=Ls(e,0,!1,null,null,!1,!1,"",Vc);return e._reactRootContainer=d,e[bt]=d.current,ei(e.nodeType===8?e.parentNode:e),Cn(function(){Go(t,d,n,r)}),d}function Ko(e,t,n,r,i){var l=n._reactRootContainer;if(l){var a=l;if(typeof i=="function"){var c=i;i=function(){var d=Ao(a);c.call(d)}}Go(t,a,e,i)}else a=gm(n,t,e,i,r);return Ao(a)}md=function(e){switch(e.tag){case 3:var t=e.stateNode;if(t.current.memoizedState.isDehydrated){var n=Ar(t.pendingLanes);n!==0&&(qa(t,n|1),je(t,ce()),!(Q&6)&&(sr=ce()+500,ln()))}break;case 13:Cn(function(){var r=It(e,1);if(r!==null){var i=Te();ft(r,e,1,i)}}),Ns(e,1)}};Za=function(e){if(e.tag===13){var t=It(e,134217728);if(t!==null){var n=Te();ft(t,e,134217728,n)}Ns(e,134217728)}};gd=function(e){if(e.tag===13){var t=Jt(e),n=It(e,t);if(n!==null){var r=Te();ft(n,e,t,r)}Ns(e,t)}};vd=function(){return Y};yd=function(e,t){var n=Y;try{return Y=e,t()}finally{Y=n}};ca=function(e,t,n){switch(t){case"input":if(ra(e,n),t=n.name,n.type==="radio"&&t!=null){for(n=e;n.parentNode;)n=n.parentNode;for(n=n.querySelectorAll("input[name="+JSON.stringify(""+t)+'][type="radio"]'),t=0;t<n.length;t++){var r=n[t];if(r!==e&&r.form===e.form){var i=jo(r);if(!i)throw Error(z(90));Xc(r),ra(r,i)}}}break;case"textarea":qc(e,n);break;case"select":t=n.value,t!=null&&Kn(e,!!n.multiple,t,!1)}};id=_s;od=Cn;var vm={usingClientEntryPoint:!1,Events:[di,Vn,jo,nd,rd,_s]},Rr={findFiberByHostInstance:mn,bundleType:0,version:"18.3.1",rendererPackageName:"react-dom"},ym={bundleType:Rr.bundleType,version:Rr.version,rendererPackageName:Rr.rendererPackageName,rendererConfig:Rr.rendererConfig,overrideHookState:null,overrideHookStateDeletePath:null,overrideHookStateRenamePath:null,overrideProps:null,overridePropsDeletePath:null,overridePropsRenamePath:null,setErrorHandler:null,setSuspenseHandler:null,scheduleUpdate:null,currentDispatcherRef:Ft.ReactCurrentDispatcher,findHostInstanceByFiber:function(e){return e=sd(e),e===null?null:e.stateNode},findFiberByHostInstance:Rr.findFiberByHostInstance||mm,findHostInstancesForRefresh:null,scheduleRefresh:null,scheduleRoot:null,setRefreshHandler:null,getCurrentFiber:null,reconcilerVersion:"18.3.1-next-f1338f8080-20240426"};if(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__<"u"&&(Tr=__REACT_DEVTOOLS_GLOBAL_HOOK__,!Tr.isDisabled&&Tr.supportsFiber))try{Fo=Tr.inject(ym),xt=Tr}catch{}var Tr;Ge.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=vm;Ge.createPortal=function(e,t){var n=2<arguments.length&&arguments[2]!==void 0?arguments[2]:null;if(!Ts(t))throw Error(z(200));return hm(e,t,null,n)};Ge.createRoot=function(e,t){if(!Ts(e))throw Error(z(299));var n=!1,r="",i=Bf;return t!=null&&(t.unstable_strictMode===!0&&(n=!0),t.identifierPrefix!==void 0&&(r=t.identifierPrefix),t.onRecoverableError!==void 0&&(i=t.onRecoverableError)),t=Ls(e,1,!1,null,null,n,!1,r,i),e[bt]=t.current,ei(e.nodeType===8?e.parentNode:e),new Rs(t)};Ge.findDOMNode=function(e){if(e==null)return null;if(e.nodeType===1)return e;var t=e._reactInternals;if(t===void 0)throw typeof e.render=="function"?Error(z(188)):(e=Object.keys(e).join(","),Error(z(268,e)));return e=sd(t),e=e===null?null:e.stateNode,e};Ge.flushSync=function(e){return Cn(e)};Ge.hydrate=function(e,t,n){if(!Xo(t))throw Error(z(200));return Ko(null,e,t,!0,n)};Ge.hydrateRoot=function(e,t,n){if(!Ts(e))throw Error(z(405));var r=n!=null&&n.hydratedSources||null,i=!1,l="",a=Bf;if(n!=null&&(n.unstable_strictMode===!0&&(i=!0),n.identifierPrefix!==void 0&&(l=n.identifierPrefix),n.onRecoverableError!==void 0&&(a=n.onRecoverableError)),t=jf(t,null,e,1,n??null,i,!1,l,a),e[bt]=t.current,ei(e),r)for(e=0;e<r.length;e++)n=r[e],i=n._getVersion,i=i(n._source),t.mutableSourceEagerHydrationData==null?t.mutableSourceEagerHydrationData=[n,i]:t.mutableSourceEagerHydrationData.push(n,i);return new Yo(t)};Ge.render=function(e,t,n){if(!Xo(t))throw Error(z(200));return Ko(null,e,t,!1,n)};Ge.unmountComponentAtNode=function(e){if(!Xo(e))throw Error(z(40));return e._reactRootContainer?(Cn(function(){Ko(null,null,e,!1,function(){e._reactRootContainer=null,e[bt]=null})}),!0):!1};Ge.unstable_batchedUpdates=_s;Ge.unstable_renderSubtreeIntoContainer=function(e,t,n,r){if(!Xo(n))throw Error(z(200));if(e==null||e._reactInternals===void 0)throw Error(z(38));return Ko(e,t,n,!1,r)};Ge.version="18.3.1-next-f1338f8080-20240426"});var Wf=Mt((Dm,Hf)=>{"use strict";function Vf(){if(!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__>"u"||typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE!="function"))try{__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(Vf)}catch(e){console.error(e)}}Vf(),Hf.exports=$f()});var Gf=Mt(bs=>{"use strict";var Qf=Wf();bs.createRoot=Qf.createRoot,bs.hydrateRoot=Qf.hydrateRoot;var Um});var Xf=Mt(qo=>{"use strict";var wm=Ni(),xm=Symbol.for("react.element"),km=Symbol.for("react.fragment"),Sm=Object.prototype.hasOwnProperty,Em=wm.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentOwner,Cm={key:!0,ref:!0,__self:!0,__source:!0};function Yf(e,t,n){var r,i={},l=null,a=null;n!==void 0&&(l=""+n),t.key!==void 0&&(l=""+t.key),t.ref!==void 0&&(a=t.ref);for(r in t)Sm.call(t,r)&&!Cm.hasOwnProperty(r)&&(i[r]=t[r]);if(e&&e.defaultProps)for(r in t=e.defaultProps,t)i[r]===void 0&&(i[r]=t[r]);return{$$typeof:xm,type:e,key:l,ref:a,props:i,_owner:Em.current}}qo.Fragment=km;qo.jsx=Yf;qo.jsxs=Yf});var Is=Mt(($m,Kf)=>{"use strict";Kf.exports=Xf()});var Zo=Mi(Ni()),ep=Mi(Gf()),Fs=Mi(Is());function As(e){let t={amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0",times:"\xD7",ndash:"\u2013",mdash:"\u2014",hellip:"\u2026",copy:"\xA9",reg:"\xAE",bull:"\u2022",middot:"\xB7",rarr:"\u2192",larr:"\u2190",uarr:"\u2191",darr:"\u2193",hearts:"\u2665",star:"\u2606",check:"\u2713"};return String(e).replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]+);/gi,(n,r)=>{var i;if(r[0]==="#"){let l=((i=r[1])==null?void 0:i.toLowerCase())==="x"?parseInt(r.slice(2),16):parseInt(r.slice(1),10);return l>0&&l<=1114111?String.fromCodePoint(l):"\uFFFD"}return t[r]??n})}function Jf(e,t){let n=String(t??""),r=e.ownerDocument||document,i="http://www.w3.org/1999/xhtml",l="http://www.w3.org/2000/svg",a="http://www.w3.org/1998/Math/MathML",c=[e],d=new Set(["area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"]),g=0,C=E=>{E&&c[c.length-1].appendChild(r.createTextNode(As(E)))};for(;g<n.length;){let E=n.indexOf("<",g);if(E<0){C(n.slice(g));break}if(C(n.slice(g,E)),n.startsWith("<!--",E)){let V=n.indexOf("-->",E+4);g=V<0?n.length:V+3;continue}let S=E+1,L="";for(;S<n.length;S++){let V=n[S];if(L)V===L&&(L="");else if(V==='"'||V==="'")L=V;else if(V===">")break}if(S>=n.length){C(n.slice(E));break}let N=n.slice(E+1,S);if(g=S+1,/^\s*[!?]/.test(N))continue;let T=N.match(/^\s*\/\s*([\w:-]+)/);if(T){let V=T[1].toLowerCase();for(let j=c.length-1;j>0;j--)if(c[j].localName.toLowerCase()===V){c.length=j;break}continue}let $=N.match(/^\s*([A-Za-z][\w:-]*)/);if(!$){C(n.slice(E,S+1));continue}let v=$[1],p=v.toLowerCase(),y=c[c.length-1],_=y.namespaceURI||i;y.localName==="foreignObject"&&(_=i),p==="svg"?_=l:p==="math"&&(_=a);let R=_===i?r.createElement(p):r.createElementNS(_,v),b=N.slice($[0].length).replace(/\/\s*$/,""),O=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,D;for(;D=O.exec(b);){let V=D[1],j=As(D[2]??D[3]??D[4]??"");V.startsWith("xlink:")?R.setAttributeNS("http://www.w3.org/1999/xlink",V,j):R.setAttribute(V,j)}if(y.appendChild(R),p==="style"||p==="script"||p==="textarea"){let V=n.toLowerCase().indexOf("</"+p,g);if(V>=0){R.textContent=p==="textarea"?As(n.slice(g,V)):n.slice(g,V);let j=n.indexOf(">",V);g=j<0?n.length:j+1;continue}}!d.has(p)&&!/\/\s*$/.test(N)&&c.push(R)}return e}function qf(e,t){return e.replaceChildren(),Jf(e,t),t}var _m=`/* game.css */
@font-face {

  font-family:"22 UI Sans";
  font-style: italic;
  font-weight: 700;
  font-display: swap;
  src: url(./assets/fonts/BarlowCondensed-BoldItalic-vietnamese.woff2) format('woff2');
  unicode-range: U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB;
}

@font-face {

  font-family:"22 UI Sans";
  font-style: italic;
  font-weight: 700;
  font-display: swap;
  src: url(./assets/fonts/BarlowCondensed-BoldItalic-latin-ext.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}

@font-face {

  font-family:"22 UI Sans";
  font-style: italic;
  font-weight: 700;
  font-display: swap;
  src: url(./assets/fonts/BarlowCondensed-BoldItalic-latin.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}

:root{
--scene-image:url("./assets/background-user-960.webp");--scene-bg:var(--scene-image);--choice-fill:#111419;--choice-border:#515b68;--choice-ink:#eef3f8;--ui-ink:#eef3f8;--ui-muted:#a9b3c1;--ui-accent:#c4dce9;color-scheme:dark;font-family:"22 UI Sans";font-style:italic;font-weight:700;color:var(--ui-ink);background:#05040b;font-synthesis:none}

*{
box-sizing:border-box}
html,body{
width:100%;height:100%;margin:0;overflow:hidden}
body{
-webkit-tap-highlight-color:transparent;background:var(--scene-bg);background-color:#05040b;background-size:cover;background-position:62% top;background-repeat:no-repeat}
button{
font:inherit;cursor:pointer;color:inherit}
button:disabled{
cursor:default}
button:focus-visible{
outline:2px solid var(--ui-accent);outline-offset:4px}
button:active:not(:disabled){
opacity:.7}
[hidden]{
display:none!important}

#viewport{
position:fixed;inset:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);display:grid;place-items:center;background:transparent}

.stage{
position:absolute;width:390px;height:598px;transform:scale(var(--scale,1));transform-origin:center;isolation:isolate}

.topbar{
position:absolute;left:30px;right:24px;top:24px;height:44px;display:flex;justify-content:space-between;align-items:center;font-family:"22 UI Sans";font-size:18px;font-weight:700;letter-spacing:.06em;line-height:20px;font-variant-numeric:tabular-nums;z-index:3}

.icon-button{
width:44px;height:44px;display:grid;place-items:center;background:transparent;border:0;border-radius:8px;padding:11px}

.icon-button svg{
width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.sound-off{
display:none}
[aria-pressed="true"] .sound-waves{
display:none}
[aria-pressed="true"] .sound-off{
display:block}

.card-zone{
position:absolute;top:78px;left:30px;right:30px;height:297px;display:flex;align-items:center;justify-content:center;perspective:1000px}

.card{
position:relative;width:216px;aspect-ratio:320/440;container-type:inline-size;border-radius:var(--card-radius);overflow:hidden;transform-style:preserve-3d;will-change:transform;touch-action:none;user-select:none;-webkit-user-select:none;filter:drop-shadow(0 7px 9px #0003);cursor:grab;outline:none}

.card.dragging{
cursor:grabbing}
.photo-window{
position:absolute;left:var(--photo-x);top:var(--photo-y);width:var(--photo-w);height:var(--photo-h);border-radius:var(--photo-radius);overflow:hidden;background:#17191d;isolation:isolate}

.photo-window::after{
content:"";position:absolute;inset:0;pointer-events:none;background:linear-gradient(180deg,#0b0d1000 34%,#0b0d100d 48%,#0b0d1066 70%,#0b0d10df 90%,#0b0d10f5 100%)}

.photo-window img{
display:block;width:100%;height:100%;object-fit:cover;pointer-events:none;filter:saturate(.74) contrast(1.02)}
.card canvas{
position:absolute;inset:0;width:100%;height:100%;pointer-events:none}

.tiles{
position:absolute;left:var(--photo-x);top:var(--photo-y);width:var(--photo-w);height:var(--photo-h);border-radius:var(--photo-radius);overflow:hidden;display:grid;grid-template-columns:repeat(4,1fr);grid-template-rows:repeat(4,1fr)}

.tile{
margin:0;padding:0;border:0;background:none;border-radius:0;position:relative;touch-action:none;color:transparent;cursor:pointer}

.tile:focus-visible{
outline:none}
.tile:focus-visible::after{
content:"";position:absolute;inset:5px;border-radius:7px;border:1px solid #fff9;background:linear-gradient(135deg,#ffffff24,#ffffff05);box-shadow:0 0 0 1px #52657522,inset 0 1px 5px #fff3;pointer-events:none}
.tile:disabled{
cursor:grab}

/* A touch-visible opening cue, kept inside the central tile's real hit area.
   Light edge + translucent dark backing remain legible over bright/dark foil. */
.tile.tile-guide::after{
content:"";position:absolute;inset:5px;border:2px solid #fff5e9;border-radius:9px;background:linear-gradient(145deg,#43546b52,#26364d36);box-shadow:0 1px 5px #0b192d40,0 0 0 1px #31435b55,inset 0 0 9px #ffffff3b;pointer-events:none;transform-origin:center;animation:tile-guide-intro 750ms cubic-bezier(.2,.65,.2,1) both}

@keyframes tile-guide-intro{
from{
transform:scale(.84);opacity:.92}
to{
transform:scale(1.06);opacity:1}
}

.stage[data-paused="true"] .tile-guide::after{
animation-play-state:paused}

@media(prefers-reduced-motion:reduce){
.tile.tile-guide::after{
animation:none;transform:scale(1.06);opacity:1}
}

.card-name{
position:absolute;left:10%;right:8%;bottom:8.5%;display:flex;flex-direction:column;gap:2.5cqw;align-items:flex-start;text-align:left;line-height:1;color:#f5f3eb;pointer-events:none;opacity:0;text-shadow:0 2px 12px #0003}

.name-given{
font-size:4.2cqw;font-weight:700;line-height:1.1;letter-spacing:.18em;text-transform:uppercase;color:#e3e0d9}

.name-hero{
display:block;max-width:100%;font-family:"22 UI Sans";font-size:17.5cqw;font-weight:700;line-height:.94;letter-spacing:.025em;text-transform:uppercase}

.card-name[data-compact="true"] .name-hero{
font-size:15cqw}

.card.named .card-name{
opacity:1}


.feedback{
position:absolute;top:380px;left:30px;right:30px;text-align:center;font-size:18px;line-height:24px;min-height:24px}

.stage[data-feedback="correct"] .feedback{
font-family:"22 UI Sans";font-size:20px;font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:.04em;color:#a5e7dc}

.choices{
position:absolute;top:406px;left:30px;right:30px;display:flex;flex-direction:column;gap:5px}

.choice{
position:relative;display:flex;align-items:center;justify-content:flex-start;gap:12px;width:100%;min-height:44px;padding:10px 14px;border:1px solid var(--choice-border);border-radius:6px;background:var(--choice-fill);color:var(--choice-ink);text-align:left;font-family:"22 UI Sans";font-size:20px;font-weight:700;line-height:22px;letter-spacing:.01em;font-kerning:normal;box-shadow:inset 0 1px 0 #ffffff05,0 3px 8px #00000020;transition:background-color 120ms,border-color 120ms,transform 100ms,opacity 120ms}

.choice-icon{
display:flex;align-items:center;justify-content:center;width:18px;flex-shrink:0;line-height:1;order:-1;color:#bcc2cc}

.choice span:first-child{
overflow-wrap:anywhere}

.choice svg{
width:18px;height:18px;flex-shrink:0;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}

.choice:disabled{
opacity:1;background:#0d0e11;border-color:#282a2f;color:#9fa3aa}

.choice:disabled .choice-icon{
color:#777d87}

@media(hover:hover){
.choice.ready:hover{
background:#222428;border-color:#969ba4}
}

.choice:active:not(:disabled){
opacity:1;background:#30343a;border-color:#d3d7dd;transform:scale(.985)}

.choice:focus-visible{
outline:2px solid #e3e6eb;outline-offset:2px}

.stage[data-feedback="correct"] .choice:disabled:not(.correct),.stage[data-feedback="wrong"] .choice:disabled:not(.wrong):not(.correct){
opacity:.5}

.choice.correct:disabled{
background:#112b2b;border-color:#6bcec1;color:#eafff9}

.choice.correct .choice-icon{
color:#c6f1e9}

.choice.wrong:disabled{
background:#2c1924;border-color:#bb718b;color:#fff0f6}

.choice.wrong .choice-icon{
color:#f3c2cf}

@media(prefers-reduced-motion:reduce){
.choice{
transition:none}
}


.welcome{
position:absolute;left:30px;right:30px;bottom:50px;text-align:center}
.welcome p{
font-size:18px;line-height:25px;margin:0 0 24px;font-weight:700}
.primary{
width:100%;height:44px;border:1px solid #f0f2f4;border-radius:6px;background:linear-gradient(180deg,#eff0f2,#caced4);color:#16181c;font-family:"22 UI Sans";font-size:20px;line-height:22px;font-weight:700;letter-spacing:.035em;box-shadow:inset 0 1px 0 #ffffff18}
.primary:hover{
background:linear-gradient(180deg,#fff,#e1e4e9)}

.stage[data-phase="idle"] .card-zone{
top:86px;height:332px}
.stage[data-phase="idle"] .card{
width:241.45px}

.stage[data-phase="idle"] .tiles{
display:none;pointer-events:none}
.stage[data-phase="idle"] .card{
pointer-events:none}
.stage[data-phase="loading"] .card-zone{
visibility:hidden}

/* The game keeps its sound effects and host audio policy; only its own control is hidden. */
#sound{
display:none;pointer-events:none}

.stage[data-phase="end"] #round{
visibility:hidden}

.stage[data-phase="end"] > .card-zone{
display:none}

.result{
position:absolute;left:30px;right:30px;top:0;bottom:0;text-align:center;font-family:"22 UI Sans";pointer-events:none}

.result h1{
position:absolute;top:var(--result-titleTop);left:0;right:0;font-size:24px;font-weight:700;line-height:30px;margin:0;letter-spacing:.015em}

.result-stats{
position:absolute;top:var(--result-statsTop);left:16px;right:16px;display:grid;grid-template-columns:1fr 1fr;gap:20px}

.result-stat{
display:flex;flex-direction:column;align-items:center;gap:8px;margin:0}

.result-stat strong{
font-size:28px;font-weight:700;line-height:34px;letter-spacing:0;font-variant-numeric:tabular-nums}

.result-stat span{
font-size:15px;font-weight:700;line-height:22px;letter-spacing:.025em;color:#a8acb4}

.result .primary{
position:absolute;top:var(--result-replayTop);left:12px;width:calc(100% - 24px);border-radius:6px;pointer-events:auto;font-family:"22 UI Sans";font-weight:700;letter-spacing:.035em}

.collection{
position:absolute;left:30px;right:30px;top:var(--result-cardTop);height:var(--result-cardHeight)}

.fan-viewport{
width:100%;height:100%;overflow-x:auto;overflow-y:hidden;overscroll-behavior-x:contain;touch-action:pan-x;scrollbar-width:thin;scrollbar-color:#ffffff30 transparent}

.fan-track{
position:relative;width:100%;height:100%}

.fan-slot{
position:absolute;left:50%;top:var(--result-cardCenter);width:var(--fan-width);aspect-ratio:320/440;padding:0;border:0;border-radius:12px;background:transparent;touch-action:pan-x;z-index:var(--fan-z);transform:translate(-50%,-50%) translateX(var(--fan-x)) translateY(var(--fan-y)) rotate(var(--fan-angle));animation:fan-open 560ms cubic-bezier(.2,.65,.2,1) var(--fan-delay) both}

.fan-float{
width:100%;height:100%;pointer-events:none;animation:fan-drift 5.6s ease-in-out var(--float-phase) infinite}

@keyframes fan-drift{
0%,100%{
transform:translateY(2.5px)}
50%{
transform:translateY(-2.5px)}
}

.fan-slot .card{
width:100%;pointer-events:none;cursor:inherit}

.fan-slot:focus-visible{
outline:2px solid #d7dbe2;outline-offset:4px;z-index:30}

@media(hover:hover){
.fan-slot:hover{
z-index:30}
}

/* Keep each card in its own lateral lane throughout the entrance. Starting all
   five at x=0 hid every earlier card under the next one's stacking context. */
@keyframes fan-open{
from{
opacity:0;transform:translate(-50%,-50%) translateX(var(--fan-x)) translateY(calc(var(--fan-y) + 14px)) rotate(0deg) scale(.94)}
35%{
opacity:1}
to{
opacity:1;transform:translate(-50%,-50%) translateX(var(--fan-x)) translateY(var(--fan-y)) rotate(var(--fan-angle))}
}

.stage[data-paused="true"] .fan-slot,.stage[data-paused="true"] .fan-float{
animation-play-state:paused}

.card-detail{
position:absolute;inset:0;background:transparent;z-index:20}

/* Continue the same viewport gradient through detail/loading without a second
   gradient restarting at the fixed composition boundary. Existing inert/overlay
   behavior is retained; hidden content cannot show through the clear backdrop. */
.stage:has(> .card-detail:not([hidden])) > :not(.card-detail):not(.pause),.stage:has(> .loading:not([hidden])) > :not(.loading){
visibility:hidden}

.detail-close{
position:absolute;right:24px;top:24px;z-index:2;width:max(44px,calc(44px / var(--scale,1)));height:max(44px,calc(44px / var(--scale,1)))}

.detail-card-zone{
position:absolute;left:30px;right:30px;top:96px;height:376px;display:flex;align-items:center;justify-content:center;perspective:1000px}

.detail-card-zone .card{
width:268px}

.stage[data-phase="end"] .pause{
z-index:40}

@media(prefers-reduced-motion:reduce){
.fan-slot,.fan-float{
animation:none}
}

.loading{
position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:24px;background:transparent;z-index:5;padding:30px;text-align:center;font-size:18px;line-height:26px}
.pause{
position:absolute;inset:0;display:grid;place-items:center;background:#17191de8;z-index:10;font-size:18px;backdrop-filter:blur(8px)}

.sr-only{
position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}

@media(prefers-reduced-motion:reduce){
.card{
will-change:auto}
}

/* New, local-only flat card faces. Existing classic portraits keep their styling. */
.card[data-edition="prism"] .photo-window img{
filter:saturate(.92) contrast(1.025)}

.card[data-edition="prism"] .photo-window::after{
background:linear-gradient(180deg,#050b1000 48%,#080c1444 66%,#080c14d9 83%,#080c14fc 100%)}

.card[data-edition="prism"] .card-name{
bottom:9.2%;gap:2cqw}

.card[data-edition="prism"] .name-given{
color:var(--accent);letter-spacing:.19em}

.card[data-edition="prism"] .name-hero{
font-family:"22 UI Sans";letter-spacing:.018em;color:#f4f2ea}

/* Removed the extra inset frame and shadow; original photo-derived rim retained. */
.stage[data-phase="idle"] .welcome p{
display:none}

.stage[data-phase="idle"] .card-zone{
top:76px;height:332px}

.card.carousel-enter{
animation:carousel-in 700ms cubic-bezier(.22,.6,.25,1) both}

@keyframes carousel-in{
from{
opacity:.18;filter:drop-shadow(0 7px 9px #0003) brightness(.88)}
to{
opacity:1;filter:drop-shadow(0 7px 9px #0003) brightness(1)}
}

@media(prefers-reduced-motion:reduce){
.card.carousel-enter{
animation:none}
}

.card[data-edition="prism"] .photo-window img{
transform:scale(var(--portrait-zoom,1))}

.card[data-edition="prism"] .photo-window::before{
content:"";position:absolute;left:0;right:0;bottom:0;height:34%;z-index:1;pointer-events:none;background:repeating-linear-gradient(118deg,#bfcae40a 0px,#bfcae40a .65px,transparent 1px,transparent 6px);mask-image:linear-gradient(transparent,#0008 30%,#000 80%)}


/* The selected reference is a diagonal flat lay, not a single floating card. */
.flat-table{
position:absolute;left:0;top:0;width:390px;height:598px;overflow:hidden;pointer-events:none;isolation:isolate;background:transparent}

.flat-table::after{
content:"";position:absolute;inset:0;pointer-events:none;background:radial-gradient(ellipse 105px 44px at 50% 86%,#080d142b,transparent 100%)}

.flat-plane{
position:absolute;left:202px;top:229px;width:0;height:0;transform:scaleY(.81) rotate(32deg);transform-origin:0 0}

.flat-rail{
position:absolute;inset:0;will-change:transform}

.flat-slot{
position:absolute;width:195px;height:268.125px;filter:drop-shadow(0 5px 4px #0009);pointer-events:none}

.stage[data-phase="idle"] .flat-slot .card{
width:195px;filter:none;cursor:default;will-change:auto;transform:none!important}

.flat-slot .photo-window,.flat-slot .card-name{
transition:opacity 400ms ease}

.flat-slot[data-loaded="false"] .photo-window,.flat-slot[data-loaded="false"] .card-name{
opacity:0}

.stage[data-phase="idle"] > .card-zone{
display:none}

.stage:not([data-phase="idle"]) .flat-table{
display:none!important}

@media(prefers-reduced-motion:reduce){
.flat-rail{
will-change:auto}
.flat-slot .photo-window,.flat-slot .card-name{
transition:none}
}


@media(min-width:700px){
:root{
--scene-image:url("./assets/background-user-1532.webp")}
}


/* R23: graphite controls, cold-silver edges, narrow sports typography.
   Background, card typography/foil, layout, timing, rules and audio stay R22. */
.topbar{
color:var(--ui-ink);letter-spacing:.035em}

.choice{
font-size:20px;letter-spacing:.012em;border-radius:4px;box-shadow:inset 0 1px 0 #e0ebfa08,0 3px 8px #0003}

.choice-icon{
color:#b7c5d3}

.choice:disabled{
background:#0f1217;border-color:#303640;color:#a4adbb}

.choice:disabled .choice-icon{
color:#798594}

@media(hover:hover){
.choice.ready:hover{
background:#202732;border-color:#9cabbc}
}

.choice:active:not(:disabled){
background:#2a3543;border-color:#d1e6f5}

.choice:focus-visible{
outline-color:#d1e6f5}

.choice.correct:disabled{
background:#182630;border-color:#abcfe3;color:#eff9ff;box-shadow:inset 3px 0 0 #c9e8f8,inset 0 1px 0 #e9f5ff0d}

.choice.correct .choice-icon{
color:#d0edfc}

.choice.wrong:disabled{
background:#231c22;border-color:#b47d89;color:#f4e8ed;box-shadow:inset 3px 0 0 #dca9b5,inset 0 1px 0 #ffe9ed08}

.choice.wrong .choice-icon{
color:#e3acb8}

.stage[data-feedback="correct"] .feedback{
color:#d0edfc;letter-spacing:.025em}

.primary,.result .primary{
font-family:"22 UI Sans";font-size:24px;line-height:24px;font-style:italic;font-weight:700;letter-spacing:.055em;text-transform:uppercase;border-radius:4px;border:1px solid #8f9aa8;color:#f5f8fc;background:linear-gradient(156deg,#38434f 0%,#252d37 28%,#171d25 62%,#232c36 100%);box-shadow:inset 0 1px 0 #dce9f73d,inset 0 -1px 0 #02050b99,0 4px 12px #0005}

.primary:hover{
background:linear-gradient(156deg,#475565,#303b48 40%,#202a35);border-color:#c8d6e6}

.primary:active:not(:disabled){
opacity:1;background:#2b3948;border-color:#deeffc;box-shadow:inset 0 1px 4px #0008;color:#fff}

.primary:focus-visible{
outline-color:#d9ecfa}

.result-stat strong{
color:#eef3f8;font-weight:700}

.result-stat span{
color:var(--ui-muted);font-weight:700;letter-spacing:.03em}

.fan-slot:focus-visible{
outline-color:var(--ui-accent)}

.detail-close{
background:#111820ed;border:1px solid #697787;color:#eef5fb}

.loading,.pause{
font-family:"22 UI Sans";font-weight:700;color:var(--ui-muted)}

.pause{
background:#0a0e16e8;color:var(--ui-ink)}


/* R27: answers use the same Barlow Condensed bold italic face as Play.
   Approved primary buttons and selected graphite surfaces remain unchanged. */
.choice{
font-family:"22 UI Sans";font-style:italic;font-weight:700;font-size:22px;line-height:22px;letter-spacing:.02em;font-synthesis:none}

.choice.correct:disabled,.choice.wrong:disabled{
background:linear-gradient(156deg,#38434f 0%,#252d37 28%,#171d25 62%,#232c36 100%);border-color:#8f9aa8;color:#f5f8fc;box-shadow:inset 0 1px 0 #dce9f73d,inset 0 -1px 0 #02050b99,0 4px 12px #0005}

.choice.correct .choice-icon{
color:#d5e5ef}

.choice.wrong .choice-icon{
color:#e3acb8}


/* R28: all game lettering and numbers use the approved Play face.
   Size, spacing, alignment, casing and all non-typographic styling stay intact. */

/* R34: one blue-black / electric-lime theme, based on the three user references.
   The small ice-to-lilac lettering accent echoes the references; photographs,
   photo-sampled rims and foil keep their own approved colors. Geometry is fixed. */
:root{

  --scene-bg:linear-gradient(142deg,#193b85 0%,#0c1c3b 17%,#07101f 36%,#040910 62%,#02050a 100%);
  --choice-fill:linear-gradient(112deg,#15233b 0%,#0e1729 72%,#17192c 100%);
  --choice-border:#465a7b;--choice-ink:#edf4ff;
  --ui-ink:#edf4ff;--ui-muted:#a1b1cb;--ui-accent:#b4e80b;
  --action-fill:linear-gradient(112deg,#c6ef29 0%,#b4e80b 64%,#aada0b 100%);
  --action-ink:#111b05;--action-border:#d2f16c;
  --ice-lettering:linear-gradient(105deg,#e5f3ff 12%,#dcd4f3 66%,#efbfd9 100%);
  background:#02050a;
}

body{
background-color:#02050a;background-position:center}

.topbar{
color:var(--ui-ink)}

#round,.result-stat strong{
color:#e5f3ff;background-image:var(--ice-lettering);background-clip:text;-webkit-background-clip:text;-webkit-text-fill-color:transparent}

.choice{
background:var(--choice-fill);border-color:var(--choice-border);color:var(--choice-ink);box-shadow:inset 0 1px 0 #c8dbff0d,0 3px 8px #0003}

.choice-icon{
color:var(--ui-accent)}

.choice:disabled{
background:#0c1423;border-color:#354461;color:#a1b1cb}

.choice:disabled .choice-icon{
color:#8295b3}

@media(hover:hover){
.choice.ready:hover{
background:#1b2c43;border-color:#a9cd43}
}

.choice:active:not(:disabled){
background:#21362a;border-color:var(--action-border);color:#f4ffe6}

.choice:focus-visible{
outline-color:var(--ui-accent)}

.choice.correct:disabled{
background:var(--action-fill);border-color:var(--action-border);color:var(--action-ink);box-shadow:inset 0 1px 0 #eeffc77a,0 4px 12px #0004}

.choice.correct .choice-icon{
color:var(--action-ink)}

.choice.wrong:disabled{
background:linear-gradient(112deg,#241e34,#30243c);border-color:#cf9bbd;color:#f3ddeb;box-shadow:inset 0 1px 0 #f4d7ec19,0 4px 12px #0004}

.choice.wrong .choice-icon{
color:#edb8d8}

.primary,.result .primary{
background:var(--action-fill);border-color:var(--action-border);color:var(--action-ink);box-shadow:inset 0 1px 0 #f1ffd18c,0 4px 12px #0005}

.primary:hover{
background:linear-gradient(112deg,#d7f75a,#bff022);border-color:#e2ffa0;color:var(--action-ink)}

.primary:active:not(:disabled){
background:#abd90d;border-color:#d9f78d;color:#111b05;box-shadow:inset 0 2px 4px #51680755}

.primary:focus-visible{
outline-color:var(--ui-accent)}

.stage[data-feedback="correct"] .feedback{
color:#c5f032}

.result-stat strong{
color:var(--ui-ink)}

.result-stat span{
color:var(--ui-muted)}

.tile.tile-guide::after{
border-color:#def59e;background:linear-gradient(145deg,#18333c52,#26364d36);box-shadow:0 1px 5px #0b192d40,0 0 0 1px #8ea24966,inset 0 0 9px #f1ffd12e}

.tile:focus-visible::after{
border-color:#d7f58c}

.detail-close{
background:#101b2d;border-color:#788eaa;color:#eaf3ff}

.detail-close:active:not(:disabled){
background:#253923;color:#d6f667}

.loading{
color:var(--ui-muted)}

.pause{
background:#060e1aeb;color:var(--ui-ink)}


/* R37: shared cyan key / violet-pink fill, on a fine-grain dark surface.
   Scene color is rendered once over the full viewport; controls keep R35. */
:root{
--scene-bg:
 radial-gradient(ellipse 90% 64% at -8% 2%,#08758288 0%,#0856653b 40%,#08566500 76%),
 radial-gradient(ellipse 85% 72% at 108% -4%,#781c666b 0%,#4c17453b 42%,#4c174500 78%),
 radial-gradient(ellipse 70% 57% at 9% 71%,#5834a05c 0%,#3c246b26 48%,#3c246b00 78%),
 radial-gradient(ellipse 61% 34% at 58% 21%,#6975ab19 0%,#6975ab00 80%),
 linear-gradient(165deg,#0b1120 0%,#090b18 44%,#050711 100%);background:#050711}

body{
background-color:#050711;background-position:center}

body::before{
content:"";position:fixed;inset:0;background:url("./assets/scene-grain.svg") repeat;background-size:192px 192px;opacity:.32;mix-blend-mode:soft-light;pointer-events:none;z-index:0}

#viewport{
z-index:1}

.card{
filter:drop-shadow(2px 3px 2px #0008) drop-shadow(9px 16px 12px #01020b85)}

.fan-slot .card{
filter:drop-shadow(1px 2px 1px #0009) drop-shadow(4px 6px 3.5px #01020b66)}

.flat-slot{
filter:drop-shadow(5px 3px 2px #0009) drop-shadow(14px 6px 8px #01030c99)}

.stage[data-phase="idle"] .flat-slot .card{
filter:none}

.round-atmosphere{
position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:0}

/* Keep the existing subtle scene grain visible above the new colour field,
   but below the later #viewport stacking context and every card/UI pixel. */
body::before{
z-index:1}


/* R38: broad violet light spill; no isolated background light point.
   Silver-white specular peaks stay on card surfaces, not behind the UI. */
:root{
--scene-bg:
 radial-gradient(ellipse 280px 265px at calc(50% - 85px) 27%,#8550c9a3 0%,#6334aa73 28%,#50288636 56%,#50288600 88%),
 radial-gradient(ellipse 73% 62% at 74% -3%,#7145b67a 0%,#4c256333 43%,#4c256300 80%),
 radial-gradient(ellipse 56% 48% at 4% 78%,#753bd375 0%,#5e2d9a37 47%,#5e2d9a00 83%),
 radial-gradient(ellipse 42% 51% at 100% 29%,#6527573d 0%,#65275700 80%),
 linear-gradient(160deg,#11101b 0%,#0a0915 44%,#03060c 100%);background:#03060c}

body{
background-color:#03060c}

.card{
filter:drop-shadow(-2px -2px 3px #c0e8ff61) drop-shadow(3px -1px 5px #d8a7f03b) drop-shadow(7px 14px 11px #01020b80)}

.fan-slot .card{
filter:drop-shadow(-1px -1px 2px #c9eaff61) drop-shadow(2px 0 3px #d5a4ef37) drop-shadow(4px 6px 3.5px #01020b66)}

/* All 0\u20135 cards fit the existing track; allow only their light spill past it. */
.collection .fan-viewport{
overflow:visible}

.flat-slot{
filter:drop-shadow(-2px 0 3px #b8e6ff4f) drop-shadow(2px -1px 3px #dfb5f22b) drop-shadow(12px 6px 7px #01030c94)}

.stage[data-phase="idle"] .flat-slot .card{
filter:none}


/* R39: a luminous, broad studio wash. The bright source is outside the frame;
   the visible reflection has a wide plateau, never an isolated point light. */
:root{
--scene-bg:
 radial-gradient(ellipse 100% 67% at 68% -8%,#c4a8ffdb 0%,#a76be9c7 24%,#7847b876 52%,#59338100 88%),
 radial-gradient(ellipse 92% 58% at -22% 79%,#bf8bffe0 0%,#a158edba 24%,#7845b972 51%,#4f286c00 87%),
 radial-gradient(ellipse 82% 55% at 104% 30%,#82badc42 0%,#6c7bad24 43%,#6c7bad00 80%),
 linear-gradient(155deg,#12121d 0%,#100c1c 40%,#04060b 100%);background:#04060b}

body{
background-color:#04060b}

/* Lift exposure without putting a translucent white sheet over the portrait. */
.photo-window img{
filter:saturate(.86) contrast(1.015) brightness(1.08)}

.card{
filter:drop-shadow(-2px -2px 4px #d8efff80) drop-shadow(3px -1px 7px #cbb5f359) drop-shadow(7px 14px 11px #01020b80)}

.fan-slot .card{
filter:drop-shadow(-1px -1px 2.5px #d7eeff80) drop-shadow(2px 0 4px #d1b3ef4d) drop-shadow(4px 6px 3.5px #01020b66)}

.flat-slot{
filter:drop-shadow(-2px 0 3px #d0e8ff73) drop-shadow(2px -1px 4px #dfbff347) drop-shadow(12px 6px 7px #01030c94)}

.stage[data-phase="idle"] .flat-slot .card{
filter:none}


/* R42: one continuous wide glare field from lower-left through the card
   to upper-right. The other diagonal stays dark. Full-viewport mapping
   preserves the uninterrupted field across screen ratios. */
:root{
--scene-bg:url("./assets/scene-spectrum.svg");background:#050711}

body{
background-color:#050711;background-size:100% 100%;background-position:center}

.card{
filter:drop-shadow(2px -3px 4px #c3f4ff80) drop-shadow(-3px 4px 5px #d7a8d450) drop-shadow(8px 14px 11px #01020b85)}

.fan-slot .card{
filter:drop-shadow(1px -2px 2.5px #c3f4ff73) drop-shadow(-2px 2px 3px #d7a8d448) drop-shadow(4px 6px 3.5px #01020b66)}

.flat-slot{
filter:drop-shadow(2px -2px 3px #c3f4ff6b) drop-shadow(-3px 3px 4px #d7a8d448) drop-shadow(10px 8px 7px #01030c94)}

.stage[data-phase="idle"] .flat-slot .card{
filter:none}

/* Keep the small result labels legible over the continuous illuminated field. */
.result-stat span{
color:#b8c6da}

/* Keep replay directly reachable on narrow/short screens while the visible
   result group remains centered with equal card\u2192stats\u2192button spacing. */
.result .primary{
height:max(44px,calc(44px / var(--scale,1)))}


/* R45 LOCAL EXPERIMENT: reflected light originates on each card, with bounded
   scatter behind it. Geometry, controls, typography and photos remain R44. */
:root{
--scene-bg:#06090e;background:#06090e}

body{
background:#06090e}

body::before{
opacity:.07}

.reflected-air{
position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:0}

.reflection-anchor{
position:absolute;width:0;height:0;pointer-events:none;visibility:hidden}

.card{
filter:drop-shadow(5px 10px 9px #0008)}

.fan-slot .card{
filter:drop-shadow(3px 5px 4px #0007)}

.flat-slot{
filter:drop-shadow(8px 6px 6px #0008)}

.stage[data-phase="idle"] .flat-slot .card{
filter:none}


/* Keep the original animated card table; the native start button is now an invisible, accessible display-area target. */
.stage[data-phase="idle"] #welcome{
inset:0;z-index:4;margin:0;pointer-events:none}

.stage[data-phase="idle"] #welcome p{
display:none}

.stage[data-phase="idle"] #start{
position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;pointer-events:auto;touch-action:pan-y pinch-zoom}

.stage[data-phase="idle"] #start:focus-visible{
opacity:1;background:transparent;color:transparent;outline:2px solid #fff;outline-offset:-4px;border:0;box-shadow:none}


html:lang(ja) .choice{
font-size:16px;font-style:normal;letter-spacing:0}
html:lang(ja) .name-hero{
line-height:1.15;white-space:nowrap}


@font-face{
font-family:FloraJP;src:url("./assets/flora-jp.woff2");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}
body,button,input,textarea,select{
font-family:FloraJP,system-ui,sans-serif}
h1,h2,h3{
font-family:FloraJP,system-ui,sans-serif}
html[lang=ja]{
line-break:strict}
`,Mm=`<main id="viewport" aria-label="\u3053\u306E\u30B5\u30C3\u30AB\u30FC\u9078\u624B\u306F\u3060\u308C\uFF1F">
    <div id="stage" class="stage" data-phase="loading">
      <header class="topbar">
        <span id="round" aria-label="\u30E9\u30A6\u30F3\u30C9"></span>
        <button id="sound" class="icon-button" type="button" aria-label="\u97F3\u3092\u6D88\u3059" aria-pressed="false">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4 6 8H3v8h3l5 4z"/><path class="sound-waves" d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/><path class="sound-off" d="m15 9 6 6m0-6-6 6"/></svg>
        </button>
      </header>
      <section id="flat-table" class="flat-table" aria-label="\u9078\u624B\u30AB\u30FC\u30C9\u4E00\u89A7\u306E\u30D7\u30EC\u30D3\u30E5\u30FC" hidden><div class="flat-plane"><div class="flat-rail"></div></div></section>
      <div class="card-zone">
        <div id="card" class="card" aria-label="\u30DB\u30ED\u30B0\u30E9\u30E0\u306E\u9078\u624B\u30AB\u30FC\u30C9\u3002\u30C9\u30E9\u30C3\u30B0\u3067\u50BE\u3051\u3066\u3001\u30BF\u30C3\u30D7\u3067\u30D1\u30CD\u30EB\u3092\u958B\u3053\u3046\u3002">
          <div class="photo-window"><img id="photo" alt="\u5F53\u3066\u308B\u9078\u624B" draggable="false" hidden></div>
          <canvas id="foil" width="640" height="880" aria-hidden="true"></canvas>
          <div id="tiles" class="tiles" role="group" aria-label="\u30D1\u30CD\u30EB\u4E00\u89A7"></div>
          <div id="card-name" class="card-name"></div>
        </div>
      </div>
      <section id="collection" class="collection" aria-label="\u6B63\u89E3\u3057\u305F\u9078\u624B\u306E\u30AB\u30FC\u30C9" hidden>
        <div class="fan-viewport"><div class="fan-track"></div></div>
      </section>
      <div id="feedback" class="feedback" role="status" aria-live="polite"></div>
      <section id="choices" class="choices" aria-label="\u9078\u624B\u3092\u9078\u307C\u3046"></section>
      <section id="welcome" class="welcome" hidden>
        <p>\u30D1\u30CD\u30EB\u3092\u958B\u3044\u3066\u9078\u624B\u3092\u5F53\u3066\u3088\u3046\uFF01</p>
        <button id="start" type="button" class="primary">\u30D7\u30EC\u30A4</button>
      </section>
      <section id="result" class="result" hidden>
        <h1 id="result-title"></h1>
        <div class="result-stats">
          <p class="result-stat"><strong id="score"></strong><span>\u70B9</span></p>
          <p class="result-stat"><strong id="found-count"></strong><span>\u4EBA\u6B63\u89E3</span></p>
        </div>
        <button id="replay" type="button" class="primary">\u3082\u3046\u4E00\u5EA6</button>
      </section>
      <section id="card-detail" class="card-detail" role="dialog" aria-modal="true" aria-label="\u9078\u624B\u30AB\u30FC\u30C9" hidden>
        <button type="button" class="icon-button detail-close" aria-label="\u30AB\u30FC\u30C9\u3092\u9589\u3058\u308B"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
        <div class="detail-card-zone"><div class="card named">
          <div class="photo-window"><img alt="" draggable="false"></div>
          <canvas aria-hidden="true"></canvas><div class="card-name"></div>
        </div></div>
      </section>
      <div id="loading" class="loading" role="status"><span id="load-status">\u30AB\u30FC\u30C9\u3092\u6E96\u5099\u4E2D\u2026</span><button id="retry" class="primary" type="button" hidden>\u518D\u8A66\u884C</button></div>
      <div id="pause" class="pause" hidden><span>\u4E00\u6642\u505C\u6B62\u4E2D</span></div>
      <p id="announcement" class="sr-only" aria-live="polite"></p>
    </div>
  </main>`,Zf={"\u3053\u306E\u30B5\u30C3\u30AB\u30FC\u9078\u624B\u306F\u3060\u308C\uFF1F":"GAME_TITLE"};function Pm(e,t){let n=r=>t[Zf[r]]??r;for(let r of e.querySelectorAll("*")){for(let i of["aria-label","alt","title","placeholder"])r.hasAttribute(i)&&r.setAttribute(i,n(r.getAttribute(i)));for(let i of r.childNodes)i.nodeType===Node.TEXT_NODE&&Zf[i.data.trim()]&&(i.data=n(i.data.trim()))}}async function zm(e,t){let n=Object.fromEntries((t.texts||[]).map(i=>[i.id,i.value]));for(let[i,l]of Object.entries({lang:"ja"}))document.documentElement.setAttribute(i,l);for(let[i,l]of Object.entries({}))document.body.setAttribute(i,l);document.title=n.GAME_TITLE||"\u3053\u306E\u30B5\u30C3\u30AB\u30FC\u9078\u624B\u306F\u3060\u308C\uFF1F",e.setAttribute("aria-label",document.title);let r=document.createElement("style");r.textContent=_m,e.appendChild(r),Jf(e,Mm),Pm(e,n),await async function(){var au;var l=16,a=5;function c(o,s=Math.random){let u=[...o];for(let f=u.length-1;f>0;--f){let m=Math.floor(s()*(f+1));[u[f],u[m]]=[u[m],u[f]]}return u}function d(o,s=Math.random){if(o.length!==a)throw new Error("Exactly five player cards are required.");return{phase:"playing",round:0,score:0,revealed:[],feedback:null,selected:null,matched:0,fewest:null,answers:Array(a).fill(null),rounds:o.map(u=>({...u,options:c(u.options,s)}))}}function g(o,s){return o.phase!=="playing"||o.feedback||!Number.isInteger(s)||s<0||s>=l||o.revealed.includes(s)?o:{...o,revealed:[...o.revealed,s]}}function C(o,s){if(o.phase!=="playing"||o.feedback||o.answers[o.round]!==null||!o.revealed.length||!o.rounds[o.round].options.includes(s))return o;let u=s===o.rounds[o.round].correct,f=u?l-o.revealed.length:0,m=[...o.answers];return m[o.round]={answer:s,correct:u,points:f},{...o,selected:s,feedback:u?"correct":"wrong",answers:m,score:o.score+f,matched:o.matched+Number(u),fewest:u?Math.min(o.fewest??l,o.revealed.length):o.fewest}}function E(o){return o.phase!=="playing"||!o.feedback?o:o.round===a-1?{...o,phase:"end",won:o.matched===a,feedback:null}:{...o,round:o.round+1,revealed:[],feedback:null,selected:null}}function S({distance:o,elapsed:s,cancelled:u,inside:f}){return!u&&f&&o<=8&&s<=600}function L(){let o=Math.min(innerWidth,innerHeight*.75),s=Math.min(innerHeight,o*1.55),u=innerWidth*.5,f=innerHeight*.43,m=Math.hypot(o*.68,s*.7),h=o*.68/m,w=-s*.7/m,x=-w,M=h,k=o*1.3,P=s*.6;return{across:[u-x*k/2,f-M*k/2,u+x*k/2,f+M*k/2],along:[u+h*P,f+w*P,u-h*P,f-w*P]}}function N(o,s,u){let f=o.createLinearGradient(...s);for(let[m,h]of u)f.addColorStop(m,h);return f}var T=o=>[1,3,5].map(s=>parseInt(o.slice(s,s+2),16)),$=(o,...s)=>({name:o,colors:s.map(T)}),v={"original-1":$("Rose / Amethyst","#100817","#080d1a","#414eac","#bb4d98","#7c4ce0"),"original-2":$("Glacier / Teal","#06151b","#080b1d","#197d95","#49b3bd","#5b64c6"),"original-3":$("Cobalt / Violet","#090e22","#0e081a","#3f65d1","#8970de","#b34cb9"),"original-4":$("Orchid / Sapphire","#11091e","#080c20","#384bb5","#b74ca4","#666ae0"),"original-5":$("Jade / Azure","#061612","#080e20","#217d77","#65ae92","#387fc5"),"haaland-prism":$("Copper / Iris","#1b0c12","#090c1c","#814666","#c07866","#7464c8"),"salah-prism":$("Garnet / Amber","#1a0814","#110d19","#9c325c","#cd7168","#ad8852"),"kane-prism":$("Cerulean / Ice","#061122","#0b0c20","#287ebc","#71b3ce","#7163ce"),"de-bruyne-prism":$("Petrol / Silver Blue","#06141c","#080c1a","#277c91","#81a6c4","#5674cb"),"bellingham-prism":$("Royal Blue / Lavender","#090d20","#0f091b","#405ab5","#9a80dc","#bb6baf"),"son-prism":$("Lilac / Aquamarine","#100c21","#06151b","#456db4","#a67de0","#4babb9"),"lewandowski-prism":$("Crimson / Champagne","#1a0a14","#100d1b","#a54867","#c59373","#8359b7"),"benzema-prism":$("Bronze / Lilac","#19120b","#100b1b","#93724d","#c8a46e","#a172c0"),"vinicius-prism":$("Citron / Lagoon","#0c1716","#0d1120","#3a9297","#b3bc78","#5484c0"),"saka-prism":$("Emerald / Periwinkle","#081714","#090f20","#369b83","#88ba91","#6b7bd2"),"griezmann-prism":$("Arctic Blue / Iris","#081222","#100a20","#397fc3","#7ca3e1","#9b64ca"),"yamal-prism":$("Olive Gold / Peacock","#171509","#07171c","#6d946b","#c6b36d","#3b99aa")},p="son-prism",y=1e3,_=null,R=(o,s,u)=>o.map((f,m)=>f+(s[m]-f)*u),b=(o,s=1)=>`rgba(${o.map(u=>Math.round(u)).join(",")},${s})`;function O(){let o=(_==null?void 0:_.current)||v[p].colors;return[[0,b(o[2])],[.25,b(R(o[2],o[3],.28))],[.47,b(o[3])],[.72,b(R(o[3],o[4],.55))],[1,b(o[4])]]}var D=class{constructor(){this.canvas=document.createElement("canvas"),this.canvas.className="round-atmosphere",this.canvas.setAttribute("aria-hidden","true"),this.canvas.dataset.theme=p,e.insertBefore(this.canvas,e.firstChild),this.ctx=this.canvas.getContext("2d",{alpha:!1}),this.current=v[p].colors.map(o=>[...o]),this.id=p,this.frames=0,this.totalMs=0,this.maxMs=0,this.transitions=0,this.raf=null,this.reduced=matchMedia("(prefers-reduced-motion: reduce)"),this.stage=document.getElementById("stage"),this.resize=()=>{this.dpr=Math.min(devicePixelRatio||1,1.5),this.canvas.width=Math.round(innerWidth*this.dpr),this.canvas.height=Math.round(innerHeight*this.dpr),this.draw()},this.resize(),window.addEventListener("resize",this.resize),this.observer=new MutationObserver(()=>this.sync()),this.observer.observe(this.stage,{subtree:!0,childList:!0,attributes:!0,attributeFilter:["data-phase","data-card-id","hidden"]}),this.reduced.addEventListener("change",()=>{this.reduced.matches&&this.target&&(this.current=this.target,this.target=null,cancelAnimationFrame(this.raf),this.raf=null,this.draw())}),document.addEventListener("visibilitychange",()=>{document.hidden?(cancelAnimationFrame(this.raf),this.raf=null):this.target&&this.wake()}),window.addEventListener("pagehide",()=>{cancelAnimationFrame(this.raf),this.raf=null}),window.addEventListener("pageshow",()=>{this.sync(),this.target&&this.wake()}),this.sync()}sync(){let o=this.stage.dataset.phase,s=document.getElementById("card-detail"),u;s.hidden?o==="end"?u=document.querySelector(".fan-slot .card")||document.getElementById("card"):o!=="idle"&&(u=document.getElementById("card")):u=s.querySelector(".card");let f=(u==null?void 0:u.dataset.cardId)||p;f===this.id||!v[f]||(this.from=this.current.map(m=>[...m]),this.target=v[f].colors,this.id=f,this.start=performance.now(),this.transitions++,this.canvas.dataset.theme=f,this.reduced.matches?(this.current=this.target,this.target=null,this.draw()):this.wake())}wake(){this.raf===null&&!document.hidden&&(this.raf=requestAnimationFrame(o=>this.frame(o)))}frame(o){if(this.raf=null,!this.target)return;let s=Math.min(1,(o-this.start)/y),u=s*s*(3-2*s);this.current=this.from.map((f,m)=>R(f,this.target[m],u)),this.draw(),s<1?this.wake():this.target=null}draw(){let o=performance.now(),s=this.ctx,u=innerWidth,f=innerHeight,[m,h,w,x,M]=this.current;s.setTransform(this.dpr,0,0,this.dpr,0,0),s.globalCompositeOperation="source-over";let k=s.createLinearGradient(0,0,u,f);k.addColorStop(0,b(m)),k.addColorStop(.55,b(R(m,h,.45))),k.addColorStop(1,b(h)),s.fillStyle=k,s.fillRect(0,0,u,f);let P=Math.hypot(u*.74,f*.84),B=f*.84/P,G=u*.74/P,F=u*1.18,W=u*.5,Z=f*.42;k=s.createLinearGradient(W-B*F/2,Z-G*F/2,W+B*F/2,Z+G*F/2);for(let[Le,ue,Xe]of[[0,w,.08],[.16,w,.42],[.32,w,.78],[.46,x,.76],[.61,M,.64],[.78,M,.29],[1,h,.08]])k.addColorStop(Le,b(ue,Xe));s.fillStyle=k,s.fillRect(0,0,u,f),k=s.createLinearGradient(u*.94,f*.04,u*.06,f*.98),k.addColorStop(0,"#0307110d"),k.addColorStop(.4,"#03071122"),k.addColorStop(1,"#0307118a"),s.fillStyle=k,s.fillRect(0,0,u,f);let se=this.stage.getBoundingClientRect(),he=R(m,h,.62);k=s.createLinearGradient(se.left,0,se.right,0);for(let[Le,ue]of[[0,.86],[.12,.5],[.24,.08],[.35,0],[.65,0],[.76,.08],[.88,.5],[1,.86]])k.addColorStop(Le,b(he,ue));s.fillStyle=k,s.fillRect(0,0,u,f),k=s.createLinearGradient(0,se.top,0,se.bottom);for(let[Le,ue]of[[0,.9],[.1,.38],[.24,0],[.5,.03],[.6,.38],[.68,.82],[.78,.97],[1,.99]])k.addColorStop(Le,b(he,ue));s.fillStyle=k,s.fillRect(0,0,u,f);let Ae=performance.now()-o;this.frames++,this.totalMs+=Ae,this.maxMs=Math.max(Ae,this.maxMs)}};function V(){return _||(_=new D),_}var j=new Map,Be=new Map,St=null,Os=o=>o.dataset.paused==="true"&&o.dataset.phase!=="idle",ht={frames:0,totalMs:0,maxMs:0,visibleSources:0,emissions:0,textureBuilds:0,textureBuildMs:0,lightRefreshes:0};function tp(o){let s=2166136261;for(let u of o)s=Math.imul(s^u.charCodeAt(0),16777619);return s>>>0}function np(o){if(Be.has(o))return Be.get(o);let s=performance.now(),u=256,f=320,m=document.createElement("canvas");m.width=u,m.height=f;let h=m.getContext("2d"),w=h.createImageData(u,f),x=tp(o),M=()=>(x=Math.imul(x,1664525)+1013904223>>>0)/4294967296,k=M()*Math.PI*2,P=M()*Math.PI*2,B=.32+M()*.36,G=.25+M()*.4,F=[123,190,209],W=[203,153,174],Z=[162,181,199],se=[[110,175,229],[187,154,216],[221,149,181],[122,188,163]],he=ue=>ue[0]*.2126+ue[1]*.7152+ue[2]*.0722,Ae=[he(F),he(W),he(Z)],Le=se.map(he);for(let ue=0;ue<f;ue++)for(let Xe=0;Xe<u;Xe++){let Dt=-.85+(Xe+.5)/u*2.7,dn=-.65+(ue+.5)/f*2.3;if(Dt>.06&&Dt<.94&&dn>.05&&dn<.95)continue;let jp=Math.max(-Dt,Dt-1,0),Bp=Math.max(-dn,dn-1,0)*1.36,$p=Math.hypot(jp,Bp),yr=Math.atan2((dn-G)*1.36,Dt-B),Vp=.32+.09*Math.cos(yr-P)+.025*Math.sin(yr*2+k),Hp=.56+.19*Math.cos(yr-k)+.07*Math.sin(yr*2+P),Wp=Math.min(Xe/(u*.18),(u-1-Xe)/(u*.18),ue/(f*.18),(f-1-ue)/(f*.18),1),fl=Math.max(0,Wp),Qp=fl*fl*(3-2*fl),Gp=Math.exp(-Math.pow($p/Vp,1.35))*Hp*Qp,pl=.5+.38*Math.sin(yr+k*.7)+.08*Math.sin(dn*2.2+P),su=.24+.12*Math.sin(Dt*1.6+dn*1.3+k),Nm=M(),Yp=0,uu=(ue*u+Xe)*4,cu=Math.max(0,Math.min(1,pl))*3,wr=Math.min(2,Math.floor(cu)),hl=cu-wr,_i=hl*hl*(3-2*hl),Xp=((Ae[0]*(1-pl)+Ae[1]*pl)*(1-su)+Ae[2]*su)/(Le[wr]*(1-_i)+Le[wr+1]*_i);for(let xr=0;xr<3;xr++)w.data[uu+xr]=(se[wr][xr]*(1-_i)+se[wr+1][xr]*_i)*Xp;let du=Math.max(0,Gp*(104+Yp)/255);w.data[uu+3]=Math.round(Math.min(1,du*(.45+du*4))*255)}return h.putImageData(w,0,0),Be.set(o,m),ht.textureBuilds++,ht.textureBuildMs+=performance.now()-s,m}var rp=class{constructor(){V(),this.canvas=document.createElement("canvas"),this.canvas.className="reflected-air",this.canvas.setAttribute("aria-hidden","true"),e.insertBefore(this.canvas,document.getElementById("viewport")),this.ctx=this.canvas.getContext("2d"),this.reduced=matchMedia("(prefers-reduced-motion: reduce)"),this.raf=null,this.last=-1/0,this.dirty=!0,this.resize=()=>{this.viewportRevision=(this.viewportRevision||0)+1,this.dpr=Math.min(1.5,devicePixelRatio||1),this.canvas.width=Math.round(innerWidth*this.dpr),this.canvas.height=Math.round(innerHeight*this.dpr),this.dirty=!0,this.wake()},window.addEventListener("resize",this.resize),this.resize(),this.observer=new MutationObserver(()=>{this.dirty=!0,this.wake()}),this.observer.observe(document.getElementById("stage"),{attributes:!0,attributeFilter:["data-phase","data-paused","hidden"],subtree:!0,childList:!0}),this.reduced.addEventListener("change",()=>{this.dirty=!0,this.wake()}),document.addEventListener("visibilitychange",()=>{document.hidden?(cancelAnimationFrame(this.raf),this.raf=null):(this.dirty=!0,this.wake())}),window.addEventListener("pagehide",()=>{cancelAnimationFrame(this.raf),this.raf=null}),window.addEventListener("pageshow",()=>{this.dirty=!0,this.wake()})}wake(){this.raf===null&&!document.hidden&&(this.raf=requestAnimationFrame(o=>this.frame(o)))}frame(o){if(this.raf=null,document.hidden)return;let s=Os(document.getElementById("stage"));((this.reduced.matches||s)&&this.dirty||o-this.last>=33)&&(this.draw(),this.last=o,this.dirty=this.pendingTextures),!s&&(this.pendingTextures||!this.reduced.matches&&ht.visibleSources>0)&&this.wake()}draw(){var G;let o=performance.now(),s=document.getElementById("stage"),u=s.dataset.phase,f=!document.getElementById("card-detail").hidden,m=!document.getElementById("loading").hidden,h=[];for(let[F,W]of j){if(!F.isConnected){j.delete(F);continue}if(m||Os(s)||(f?!W.detail:W.detail)||!f&&(u==="idle"?!W.table:u==="end"?!W.fan:W.table||W.fan)||W.table&&(W.slot.hidden||W.slot.dataset.loaded!=="true"))continue;let Z=F.getBoundingClientRect();if(!Z.width||Z.right<0||Z.left>innerWidth||Z.bottom<0||Z.top>innerHeight)continue;let se=W.fan?Number(getComputedStyle(F.closest(".fan-slot")).opacity):1;h.push({s:W,r:Z,opacity:se,d:Math.hypot(Z.x+Z.width/2-innerWidth/2,Z.y+Z.height/2-innerHeight*.42)})}h.sort((F,W)=>F.d-W.d);let w=h.slice(0,8),x=this.ctx;x.setTransform(this.dpr,0,0,this.dpr,0,0),x.clearRect(0,0,innerWidth,innerHeight),x.globalCompositeOperation="screen";let M=0,k=!1;this.pendingTextures=!1;for(let{s:F,opacity:W}of w){let Z=Be.get(F.id);if(!Z){if(k){this.pendingTextures=!0;continue}Z=np(F.id),k=!0}let[se,he,Ae]=F.markers.map(Xe=>Xe.getBoundingClientRect()),Le=[se.x,se.y,he.x,he.y,Ae.x,Ae.y];(F.viewportRevision!==this.viewportRevision||F.fan&&(!F.basis||Le.some((Xe,Dt)=>Math.abs(Xe-F.basis[Dt])>1.5)))&&(F.basis=Le,F.viewportRevision=this.viewportRevision,(G=F.refresh)==null||G.call(F),ht.lightRefreshes++);let ue=F.fan?Math.pow(Math.max(1,w.length),-.48):1;x.save(),x.transform(he.x-se.x,he.y-se.y,Ae.x-se.x,Ae.y-se.y,se.x,se.y),x.globalAlpha=F.amount*(F.table?.42:1)*ue*W,x.drawImage(Z,-.85,-.65,2.7,2.3),M++,x.restore()}let P=L();x.globalAlpha=1,x.globalCompositeOperation="source-in",x.fillStyle=N(x,P.across,O()),x.fillRect(0,0,innerWidth,innerHeight),x.globalCompositeOperation="destination-in",x.fillStyle=N(x,P.along,[[0,"#ffffffff"],[.35,"#fffffff5"],[.75,"#ffffffe3"],[1,"#ffffffd4"]]),x.fillRect(0,0,innerWidth,innerHeight),x.globalCompositeOperation="source-over";let B=performance.now()-o;ht.frames++,ht.totalMs+=B,ht.maxMs=Math.max(ht.maxMs,B),ht.visibleSources=w.length,ht.emissions=M}};function ip(o,s,u,f,m,h){if(!document.getElementById("stage"))return;St||(St=new rp);let w=j.get(o);w||(w={markers:[[0,0],[100,0],[0,100]].map(([M,k])=>{let P=document.createElement("i");return P.className="reflection-anchor",P.setAttribute("aria-hidden","true"),P.style.left=M+"%",P.style.top=k+"%",o.append(P),P}),table:f,slot:o.closest(".flat-slot"),fan:!!o.closest(".fan-slot"),detail:!!o.closest("#card-detail")},j.set(o,w)),w.id=o.dataset.cardId||"foil",w.amount=.35+m*.65,h&&(w.refresh=h),St.dirty=!0,St.wake()}function op(o){let s=j.get(o);s==null||s.markers.forEach(u=>u.remove()),j.delete(o),St&&(St.dirty=!0,St.wake())}var lp={tile:720,card:2500},ap=o=>Math.max(0,Math.min(1,o)),sp=o=>o*o*o*(o*(o*6-15)+10),dr={x:-.12,y:.05,scale:1,lift:0};function up(o,s="tile",u=dr){let f=s==="card",m=ap(o/lp[s]);if(m===1)return{...dr,progress:1,glow:0,done:!0};let h=f?[[0,u],[.24,{x:-1.65,y:.28,scale:1.02,lift:-2}],[.67,{x:1.5,y:-.2,scale:1.02,lift:-2}],[.93,dr],[1,dr]]:[[0,u],[.24,{x:-.85,y:.2,scale:1.01,lift:-1}],[.62,{x:.75,y:-.12,scale:1.01,lift:-1}],[1,dr]],w=1;for(;w<h.length-1&&m>h[w][0];)w++;let[x,M]=h[w-1],[k,P]=h[w],B=sp((m-x)/(k-x));return{...Object.fromEntries(["x","y","scale","lift"].map(F=>[F,M[F]+(P[F]-M[F])*B])),progress:m,glow:Math.sin(m*Math.PI)*(f?.16:.08),done:m===1}}function Ds(o,s,u=!1){return[{u:.77+o*.1,v:.035+s*.045,color:"cool",power:.84+o*.12},{u:.025+o*.035,v:.31-s*.12,color:"warm",power:.62-o*.1}]}function Us(o,s,u,f,m,h){o.save(),o.translate(s,u),o.scale(f,m);let w=o.createRadialGradient(0,0,0,0,0,1);for(let[x,M]of h)w.addColorStop(x,M);o.fillStyle=w,o.fillRect(-1,-1,2,2),o.restore()}function cp(o,s,u,f,m,h=!1){for(let w of Ds(s,u,h)){let x=w.color==="cool";Us(o,w.u*f,w.v*m,f*(x?.36:.2),m*(x?.17:.23),[[0,"#f8ffffe6"],[.12,x?"#e5fcffe0":"#ffedf2d6"],[.34,x?"#a4e6f6ae":"#e8b3c99e"],[.65,x?"#91b8cf38":"#c68ea831"],[1,"#ffffff00"]])}}function dp(o,s,u,f,m,h=!1){for(let w of Ds(s,u,h)){let x=w.color==="cool";Us(o,w.u*f,w.v*m,f*(x?.31:.22),m*(x?.18:.24),[[0,x?"#edffff91":"#fff1f47c"],[.12,x?"#dff8ff73":"#ffe1ec5e"],[.37,x?"#b5e9f63a":"#eab7ce2d"],[.7,x?"#9bc9de0b":"#d8a5ba09"],[1,"#ffffff00"]])}}function fp(o,s,u){let f=o.createLinearGradient(0,u,s,0);return[[0,"#9f9eaa"],[.25,"#bfadc1"],[.46,"#8c95a5"],[.72,"#adcad4"],[.9,"#e8faff"],[1,"#b7cbd4"]].forEach(([m,h])=>f.addColorStop(m,h)),f}var pp=class{constructor(o,s,u,f,m){this.width=o,this.height=s,this.dpr=u,this.relief=f,this.ink=m,this.canvas=document.createElement("canvas"),this.canvas.width=o*u,this.canvas.height=s*u,this.ctx=this.canvas.getContext("2d"),this.etch=document.createElement("canvas"),this.etch.width=o*u,this.etch.height=s*u,this.etchCtx=this.etch.getContext("2d")}spectrum(o,s,u){let f=o.createLinearGradient(-125+s*105,-80+u*80,440+s*105,410+u*80),m=["#4986f8","#b154e8","#ee8c9e","#efd371","#72d8b3","#53b5d3","#787ae0","#d082bc","#d7a04a"];return m.forEach((h,w)=>f.addColorStop(w/(m.length-1),h)),f}render(o,s,u=!1){let f=this.ctx,m=this.width,h=this.height,w=this.dpr;f.setTransform(w,0,0,w,0,0),f.clearRect(0,0,m,h);let x=Math.min(1,Math.hypot(o,s)/1.65);f.fillStyle=this.spectrum(f,o,s),f.globalAlpha=.006+x*.006,f.fillRect(0,0,m,h);let M=145+o*105+s*50,k=f.createLinearGradient(M-90,20,M+95,125);[[0,"#87dfe600"],[.2,"#23c7d94d"],[.38,"#606eff66"],[.51,"#b34de473"],[.64,"#ed76aa66"],[.79,"#e9b7584d"],[1,"#e4f2c300"]].forEach(([F,W])=>k.addColorStop(F,W)),f.globalAlpha=.08+x*.18,f.fillStyle=k,f.fillRect(0,0,m,h);let P=this.etchCtx;P.setTransform(w,0,0,w,0,0),P.clearRect(0,0,m,h),P.globalCompositeOperation="source-over",P.drawImage(this.relief,0,0,m,h),P.globalCompositeOperation="source-in",P.fillStyle=this.spectrum(P,o,s),P.fillRect(0,0,m,h),P.globalCompositeOperation="destination-in";let B=P.createLinearGradient(M-100,20,M+105,125);[[0,"#ffffff12"],[.22,"#ffffff35"],[.5,"#ffffff"],[.78,"#ffffff35"],[1,"#ffffff12"]].forEach(([F,W])=>B.addColorStop(F,W)),P.fillStyle=B,P.fillRect(0,0,m,h),P.globalCompositeOperation="source-over",f.globalAlpha=.025+x*.055,f.drawImage(this.etch,.25+o*.3,.25+s*.3,m,h),f.globalAlpha=.009,f.drawImage(this.ink,-.22-o*.18,-.22-s*.18,m,h);let G=f.createLinearGradient(M-70,20,M+75,102);return[[0,"#ffffff00"],[.35,"#ffffff00"],[.47,"#f6faff0a"],[.53,"#ffffff38"],[.59,"#fffaf50a"],[.7,"#ffffff00"],[1,"#ffffff00"]].forEach(([F,W])=>G.addColorStop(F,W)),f.globalAlpha=.06+x*.3,f.fillStyle=G,f.fillRect(0,0,m,h),f.globalAlpha=1,dp(f,o,s,m,h,u),this.canvas}},hp={"original-1":{primary:"#ecb4c5",secondary:"#8fd5fe"},"original-2":{primary:"#87bfc9",secondary:"#03446c"},"original-3":{primary:"#3e485d",secondary:"#bcdd87"},"original-4":{primary:"#24357d",secondary:"#9c1040"},"original-5":{primary:"#0558c0",secondary:"#82b052"},"haaland-prism":{primary:"#991512",secondary:"#2d3b58"},"salah-prism":{primary:"#7e131a",secondary:"#cbdb5d"},"kane-prism":{primary:"#023597",secondary:"#0387be"},"de-bruyne-prism":{primary:"#1f353f",secondary:"#5f7996"},"bellingham-prism":{primary:"#2a5092",secondary:"#2c3047"},"son-prism":{primary:"#cdd2e9",secondary:"#884541"},"lewandowski-prism":{primary:"#9f030c",secondary:"#e2c404"},"benzema-prism":{primary:"#b59601",secondary:"#edb068"},"vinicius-prism":{primary:"#f4ea9e",secondary:"#016e95"},"saka-prism":{primary:"#cbde70",secondary:"#143155"},"griezmann-prism":{primary:"#5a96f8",secondary:"#356982"},"yamal-prism":{primary:"#f9d350",secondary:"#8cad4c"}},mp=new Set(["original-1","original-2","salah-prism","benzema-prism","griezmann-prism"]);function gp(o){let[s,u,f]=o.match(/[a-f\d]{2}/gi).map(P=>parseInt(P,16)/255),m=Math.max(s,u,f),h=Math.min(s,u,f),w=m-h,x=(m+h)/2,M=0,k=0;return w&&(k=w/(1-Math.abs(2*x-1)),M=m===s?((u-f)/w+6)%6:m===u?(f-s)/w+2:(s-u)/w+4,M/=6),[M*360,k,x]}function Ot(o,s,u=1){let[f,m]=gp(o);return`hsl(${f} ${Math.min(.82,Math.max(.18,m*u))*100}% ${s*100}%)`}function vp(o,s,u,f,m,h,w,x){let M=hp[s];if(!M)return;let k=145+u*135+f*65,P=o.createLinearGradient(-65+u*80,-35+f*60,m+75+u*80,h+20);[[0,Ot(M.primary,.91,.5)],[.15,Ot(M.primary,.65)],[.29,Ot(M.primary,.42)],[.43,Ot(M.secondary,.67,.8)],[.54,Ot(M.primary,.88,.55)],[.68,Ot(M.primary,.54)],[.83,Ot(M.primary,.72,.8)],[1,Ot(M.secondary,.81,.6)]].forEach(([F,W])=>P.addColorStop(F,W)),o.fillStyle=P,o.fillRect(0,0,m,h),o.globalAlpha=.15,o.drawImage(w,0,0,m,h),o.globalAlpha=.32,o.drawImage(x,.35+u*.35,.35+f*.35,m,h),o.globalAlpha=1;let B=o.createLinearGradient(k-130,10,k+190,h);[[0,"#ffffff00"],[.27,"#ffffff00"],[.42,"#ffffff30"],[.51,"#fffff8a8"],[.6,"#f1f9ff28"],[.77,"#ffffff00"],[1,"#ffffff00"]].forEach(([F,W])=>B.addColorStop(F,W)),o.fillStyle=B,o.fillRect(0,0,m,h);let G=o.createRadialGradient(m-u*80,h-f*80,1,m-u*80,h-f*80,180);G.addColorStop(0,"#f6f9ff48"),G.addColorStop(1,"#ffffff00"),o.fillStyle=G,o.fillRect(0,0,m,h)}var Ie=Object.freeze({width:320,height:440,radius:24,inset:12}),ze=Object.freeze({x:12,y:12,width:296,height:416,radius:12});function yp(o){let s=(u,f)=>`${u/f*100}%`;o.style.setProperty("--photo-x",s(ze.x,Ie.width)),o.style.setProperty("--photo-y",s(ze.y,Ie.height)),o.style.setProperty("--photo-w",s(ze.width,Ie.width)),o.style.setProperty("--photo-h",s(ze.height,Ie.height)),o.style.setProperty("--photo-radius",`${s(ze.radius,ze.width)} / ${s(ze.radius,ze.height)}`),o.style.setProperty("--card-radius",`${s(Ie.radius,Ie.width)} / ${s(Ie.radius,Ie.height)}`)}function js(o,s){o.replaceChildren(),o.setAttribute("aria-label",s);let u=Math.max(s.indexOf("\u30FB"),s.lastIndexOf(" ")),f=s.endsWith(" Jr");if(o.dataset.compact=String(f),!s)return;if(u>0&&!f){let h=document.createElement("span");h.className="name-given",h.textContent=s.slice(0,u),o.append(h)}let m=document.createElement("span");m.className="name-hero",m.textContent=f||u<0?s:s.slice(u+1),m.style.fontSize=Math.min(15,76/m.textContent.length)+"cqw",o.append(m)}function Bs(o,s){o.style.objectPosition=s===0||s===1||s===4?"center 20%":"center"}var{width:le,height:ae}=Ie,{x:an,y:sn,width:Et,height:Ct}=ze,$s=(o,s,u)=>Math.max(s,Math.min(u,o)),Jo=new Path2D;Jo.roundRect(0,0,le,ae,Ie.radius);var pi=new Path2D;pi.roundRect(an,sn,Et,Ct,ze.radius);var fr=new Path2D(Jo);fr.addPath(pi);var Vs=new Path2D;Vs.roundRect(.8,.8,le-1.6,ae-1.6,Ie.radius-.8);var el=new Map;function Hs(o,s){let u=`${o}:${s}`;if(el.has(u))return el.get(u);let f=document.createElement("canvas");f.width=le*o,f.height=ae*o;let m=f.getContext("2d");m.scale(o,o),m.strokeStyle=s?"#fff":"#34445f",m.lineWidth=.42;for(let h=-1;h<9;h++)for(let w=-1;w<7;w++){let x=Math.sin(h*17.3+w*8.7),M=w*62+(h%2?31:0)+x*9,k=h*59+Math.cos(w*6.1+h*2.8)*8;for(let P=3;P<43+x*4;P+=2.7)m.beginPath(),m.ellipse(M,k,P,P*.98,0,0,Math.PI*2),m.stroke()}return el.set(u,f),f}var hi=class{constructor(o,s,{pixelRatio:u}={}){yp(o),this.card=o,this.canvas=s,this.ctx=s.getContext("2d"),this.tableLight=!!o.closest(".flat-slot"),this.dpr=u||Math.min(3,Math.max(2,window.devicePixelRatio||1)),s.width=le*this.dpr,s.height=ae*this.dpr,this.ink=Hs(this.dpr,!1),this.relief=Hs(this.dpr,!0),this.faceFoil=new pp(le,ae,this.dpr,this.relief,this.ink),this.reduced=matchMedia("(prefers-reduced-motion: reduce)"),this.values=Array(16).fill(0),this.targets=Array(16).fill(0),this.x=-.12,this.y=.05,this.scale=1,this.lift=0,this.target=null,this.mode="idle",this.presentation=null,this.pose=null,this.active=!0,this.lastTime=0,this.clock=0,this.lastDraw=0,this.dirty=!0,this.raf=null,this.onReduce=()=>{var f;if(this.reduced.matches){let m=(f=this.presentation)==null?void 0:f.complete;this.resetPresentation(),m==null||m()}this.dirty=!0,this.wake()},this.reduced.addEventListener("change",this.onReduce),this.wake()}wake(){this.active&&this.raf===null&&(this.raf=requestAnimationFrame(o=>this.frame(o)))}setMode(o){this.mode=o,this.dirty=!0,this.wake()}resetPresentation(){this.presentation=null,this.pose=null,this.scale=1,this.lift=0,this.card.dataset.reveal="none"}present(o,s){if(this.reduced.matches){s==null||s();return}this.presentation={kind:o,complete:s,elapsed:0,from:{x:this.x,y:this.y,scale:this.scale,lift:this.lift}},this.target=null,this.lastTime=0,this.dirty=!0,this.card.dataset.reveal=o,this.wake()}reveal(o,s=!1){this.targets=Array.from({length:16},(u,f)=>Number(o.includes(f))),(s||this.reduced.matches)&&(this.values=[...this.targets],this.resetPresentation(),this.x=-.12,this.y=.05,this.target=null),this.dirty=!0,this.wake()}point(o,s){this.target={x:$s(o,-1,1),y:$s(s,-1,1)},this.wake()}rest(){this.target=null,this.wake()}setActive(o){this.active=o,this.lastTime=0,o?this.wake():(cancelAnimationFrame(this.raf),this.raf=null)}frame(o){var w;if(this.raf=null,!this.active)return;let s=this.lastTime?Math.min(50,o-this.lastTime):0;this.lastTime=o,this.clock+=s;let u=this.reduced.matches,f=u?{x:-.12,y:.05}:this.target||{x:-.12,y:.05},m=!1;if(this.presentation&&!u){let x=this.presentation;x.elapsed+=s,this.pose=up(x.elapsed,x.kind,x.from),Object.assign(this,{x:this.pose.x,y:this.pose.y,scale:this.pose.scale,lift:this.pose.lift}),this.card.style.setProperty("--reveal-progress",this.pose.progress.toFixed(4)),m=!0,this.pose.done&&(this.resetPresentation(),(w=x.complete)==null||w.call(x))}else{let x=u?1:1-Math.exp(-s/100);this.x+=(f.x-this.x)*x,this.y+=(f.y-this.y)*x,m=Math.abs(f.x-this.x)+Math.abs(f.y-this.y)>.001}let h=!1;this.values=this.values.map((x,M)=>{let k=this.targets[M]-x;return Math.abs(k)>.002&&(h=!0),Math.abs(k)<.002||u?this.targets[M]:x+k*(1-Math.exp(-s/60))}),this.card.style.transform=u?"none":`translateY(${this.lift}px) rotateX(${-this.y*8}deg) rotateY(${this.x*10}deg) rotateZ(${this.x*.42}deg) scale(${this.scale})`,this.card.style.setProperty("--light-x",`${50+this.x*36}%`),this.card.style.setProperty("--light-y",`${30+this.y*40}%`),(this.dirty||h||m&&o-this.lastDraw>=32)&&(this.draw(),this.lastDraw=o,this.dirty=!1),(m||h)&&this.wake()}draw(){let o=this.ctx,s=this.x,u=this.y;o.setTransform(this.dpr,0,0,this.dpr,0,0),o.clearRect(0,0,le,ae),o.save(),o.clip(Jo);let f=o.createLinearGradient(-80+s*100,u*50,le+100+s*80,ae);[[0,"#efdc99"],[.2,"#bbe5d6"],[.42,"#b8c4f1"],[.66,"#e4b4d6"],[.83,"#edc799"],[1,"#c2e9dd"]].forEach(([k,P])=>f.addColorStop(k,P)),o.fillStyle=f,o.fillRect(0,0,le,ae);for(let[k,P,B,G]of[[48,270,180,"#e5adc64d"],[250,65,175,"#a69ce14a"],[220,255,170,"#99dfe545"],[95,400,140,"#e9dea847"]]){let F=o.createRadialGradient(k+s*24,P+u*25,0,k+s*24,P+u*25,B);F.addColorStop(0,G),F.addColorStop(1,"#ffffff00"),o.fillStyle=F,o.fillRect(0,0,le,ae)}let m=o.createRadialGradient(68+s*135,58+u*120,0,100+s*80,125,320);m.addColorStop(0,"#fff7e073"),m.addColorStop(.4,"#e0f3f22b"),m.addColorStop(1,"#6c63a514"),o.fillStyle=m,o.fillRect(0,0,le,ae),o.globalAlpha=.28,o.drawImage(this.ink,0,0,le,ae),o.globalAlpha=.38,o.drawImage(this.relief,.38+s*.38,.4+u*.38,le,ae),o.globalAlpha=1;let h=90+s*155+u*55,w=o.createLinearGradient(h-125,30,h+225,220);[[0,"#ffffff00"],[.22,"#ffffff00"],[.42,"#fffefb35"],[.52,"#fffdf266"],[.65,"#eef9ff22"],[1,"#ffffff00"]].forEach(([k,P])=>w.addColorStop(k,P)),o.fillStyle=w,o.fillRect(0,0,le,ae);let x=o.createRadialGradient(260-s*100,350-u*100,12,260-s*100,350-u*100,230);x.addColorStop(0,"#b3eaf638"),x.addColorStop(.55,"#dab5f618"),x.addColorStop(1,"#ffffff00"),o.fillStyle=x,o.fillRect(0,0,le,ae),o.save(),o.clip(pi),o.strokeStyle="#ffffff50",o.lineWidth=.65;for(let k=1;k<4;k++)o.beginPath(),o.moveTo(an+Et/4*k,sn),o.lineTo(an+Et/4*k,sn+Ct),o.stroke(),o.beginPath(),o.moveTo(an,sn+Ct/4*k),o.lineTo(an+Et,sn+Ct/4*k),o.stroke();o.globalCompositeOperation="destination-out";for(let k=0;k<16;k++)this.values[k]&&(o.globalAlpha=this.values[k],o.fillStyle="#000",o.fillRect(an+k%4*Et/4,sn+Math.floor(k/4)*Ct/4,Et/4+.15,Ct/4+.15));if(o.restore(),o.restore(),this.values.some(k=>k>.001)){let k=this.faceFoil.render(s,u,this.tableLight);o.save(),o.clip(pi);for(let P=0;P<16;P++)if(this.values[P]>.001){let B=an+P%4*Et/4,G=sn+Math.floor(P/4)*Ct/4;o.globalAlpha=this.values[P],o.drawImage(k,B*this.dpr,G*this.dpr,Et/4*this.dpr,Ct/4*this.dpr,B,G,Et/4,Ct/4)}o.restore()}if(this.card.dataset.edition==="prism"){o.save(),o.clip(fr,"evenodd");let k=this.card.style.getPropertyValue("--accent")||"#abc8e0",P=o.createLinearGradient(0,0,le,ae);[[0,"#c8d3d8"],[.15,k],[.3,"#1a2734"],[.52,k],[.72,"#e1e0d6"],[1,"#283345"]].forEach(([B,G])=>P.addColorStop(B,G)),o.fillStyle=P,o.fillRect(0,0,le,ae),o.globalAlpha=.2,o.drawImage(this.ink,0,0,le,ae),o.restore()}o.save(),o.clip(fr,"evenodd"),o.fillStyle="#17203540",o.fillRect(0,0,le,ae),o.restore(),mp.has(this.card.dataset.cardId)&&(o.save(),o.clip(fr,"evenodd"),vp(o,this.card.dataset.cardId,s,u,le,ae,this.ink,this.relief),o.restore()),o.save(),o.clip(fr,"evenodd"),cp(o,s,u,le,ae,this.tableLight),o.restore();let M=fp(o,le,ae,this.tableLight);o.strokeStyle=M,o.lineWidth=1.1,o.stroke(Vs),ip(this.card,s,u,this.tableLight,this.values.reduce((k,P)=>k+P,0)/16)}destroy(){op(this.card),this.setActive(!1),this.reduced.removeEventListener("change",this.onReduce)}},Ws=150;function Qs(o){if(!Number.isInteger(o)||o<0||o>5)throw new RangeError("Invalid collection size");let[s,u,f]=[null,[224,0,0],[174,138,3],[140,90,3],[120,66,1.5],[108,54,1]][o]||[0,0,0];return Array.from({length:o},(m,h)=>{let w=h-(o-1)/2;return{width:s,x:w*u,y:Math.abs(w)*9,angle:w*f,z:10+h}})}function wp(o,s,{inkTop:u=8.4,inkBottom:f=61.985,replayHeight:m=44}={}){let h=Qs(o),w=0,x=0;for(let he of h){let Ae=he.angle*Math.PI/180,Le=he.width*24/320,ue=(Math.abs(Math.sin(Ae))*(he.width-2*Le)+Math.cos(Ae)*(he.width*440/320-2*Le))/2+Le;w=Math.min(w,he.y-ue),x=Math.max(x,he.y+ue)}let M=o?x-w:0,k=f-u,P=36,B=s?48:0,F=(598-(B+M+(o?P:0)+k+P+m))/2,W=F+B-18,Z=F+B+M+(o?P:0)-u,se=Z+f+P;return{titleTop:F,cardTop:W,cardHeight:o?M+36:0,cardCenter:18-w,statsTop:Z,replayTop:se}}var xp=class{constructor(){this.context=null,this.muted=!1,this.active=!0,this.voices=new Set,this.resuming=null,this.pendingCue=null}unlock(){if(!(this.muted||!this.active))try{this.context||(this.context=new(window.AudioContext||window.webkitAudioContext)),this.context.state==="suspended"&&!this.resuming&&(this.resuming=this.context.resume(),this.resuming.then(()=>{this.resuming=null;let o=this.pendingCue;this.pendingCue=null,o&&performance.now()<=o.expires&&this.active&&!this.muted&&this.play(o.kind,o.options)}).catch(()=>{this.resuming=null,this.pendingCue=null}))}catch{}}stop(){this.pendingCue=null;for(let o of this.voices)try{o.stop()}catch{}this.voices.clear()}setMuted(o){this.muted=o,o?this.stop():this.unlock()}setActive(o){var s;this.active=o,o?this.context&&!this.muted&&this.context.resume().catch(()=>{}):(this.stop(),((s=this.context)==null?void 0:s.state)==="running"&&this.context.suspend().catch(()=>{}))}play(o,s={}){let u=this.context;if(!(!u||this.muted||!this.active)){if(u.state!=="running"){this.resuming&&(this.pendingCue={kind:o,options:s,expires:performance.now()+220});return}if(this.pendingCue=null,o==="result"){this.showcase(u,s);return}if(o==="turn"){this.turn(u);return}if(o==="correct"||o==="wrong"){this.feedback(u,o);return}this.tone(u,{frequency:880,at:u.currentTime,duration:.09,level:.055})}}tone(o,{frequency:s,at:u,duration:f,level:m,type:h="sine",endFrequency:w=null,attack:x=.008,cutoff:M=null}){let k=o.createOscillator(),P=o.createGain();k.type=h,k.frequency.setValueAtTime(s,u),w&&k.frequency.exponentialRampToValueAtTime(w,u+f),P.gain.setValueAtTime(0,u),P.gain.linearRampToValueAtTime(m,u+x),P.gain.exponentialRampToValueAtTime(1e-4,u+f);let B=M?o.createBiquadFilter():null;B?(B.type="lowpass",B.frequency.value=M,B.Q.value=.55,k.connect(B),B.connect(P)):k.connect(P),P.connect(o.destination),this.voices.add(k),k.onended=()=>{k.disconnect(),B==null||B.disconnect(),P.disconnect(),this.voices.delete(k)},k.start(u),k.stop(u+f+.02)}feedback(o,s){let u=o.currentTime;s==="correct"?(this.tone(o,{frequency:659.25,at:u,duration:.18,level:.065}),this.tone(o,{frequency:1318.5,at:u+.006,duration:.12,level:.011}),this.tone(o,{frequency:987.77,at:u+.085,duration:.28,level:.066}),this.tone(o,{frequency:1975.54,at:u+.09,duration:.18,level:.009})):(this.tone(o,{frequency:196,endFrequency:164.81,at:u,duration:.12,level:.052,type:"triangle"}),this.tone(o,{frequency:146.83,endFrequency:130.81,at:u+.1,duration:.16,level:.048,type:"triangle"}))}showcase(o,{cardCount:s=0,reducedMotion:u=!1}={}){if(!Number.isInteger(s)||s<1||s>5)return;let f=o.currentTime,m=u?1:s,h=Ws/1e3;for(let x=0;x<m;x++)this.turn(o,{at:f+x*h,duration:.24,level:.075,frequency:850+x*70});let w=f+(m-1)*h+.3;this.flourish(o,w)}flourish(o,s=o.currentTime){this.tone(o,{frequency:659.25,at:s,duration:.16,level:.038,type:"triangle",attack:.012,cutoff:2400}),this.tone(o,{frequency:783.99,at:s+.115,duration:.18,level:.04,type:"triangle",attack:.012,cutoff:2400});let u=s+.23;this.tone(o,{frequency:1046.5,at:u,duration:.38,level:.032,type:"triangle",attack:.014,cutoff:2400}),this.tone(o,{frequency:523.25,at:u,duration:.4,level:.02,attack:.018}),this.tone(o,{frequency:659.25,at:u,duration:.36,level:.01,attack:.018}),this.tone(o,{frequency:783.99,at:u,duration:.36,level:.008,attack:.018})}turn(o,{at:s=o.currentTime,duration:u=.38,level:f=.022,frequency:m=1100}={}){let h=o.createBufferSource(),w=o.createBiquadFilter(),x=o.createGain(),M=o.createBuffer(1,Math.ceil(o.sampleRate*u),o.sampleRate),k=M.getChannelData(0);for(let P=0;P<k.length;P++)k[P]=Math.random()*2-1;h.buffer=M,w.type="bandpass",w.frequency.value=m,w.Q.value=.65,x.gain.setValueAtTime(0,s),x.gain.linearRampToValueAtTime(f,s+.045),x.gain.exponentialRampToValueAtTime(1e-4,s+u),h.connect(w),w.connect(x),x.connect(o.destination),this.voices.add(h),h.onended=()=>{h.disconnect(),w.disconnect(),x.disconnect(),this.voices.delete(h)},h.start(s),h.stop(s+u)}destroy(){this.stop(),this.context&&this.context.close().catch(()=>{})}};function kp(o){return{title:"",score:o.score,found:o.matched,total:o.rounds.length,cards:o.answers.flatMap((s,u)=>s!=null&&s.correct?[{...o.rounds[u],index:u}]:[])}}function pr(o,s,u,f){if(o.dataset.cardId=f.card_id||"",o.dataset.edition=f.edition||"classic",o.style.setProperty("--accent",f.accent||"#b5c5d8"),s.style.objectPosition=f.position||"center",s.style.setProperty("--portrait-zoom",f.zoom||1),s.style.transformOrigin=f.position||"center",f.legacy_index!==void 0&&Bs(s,f.legacy_index),js(u,f.name||f.correct||""),f.edition==="prism"){u.replaceChildren();let m=document.createElement("span");m.className="name-given",m.textContent=f.given;let h=document.createElement("span");h.className="name-hero",h.textContent=f.surname,h.style.fontSize=Math.min(15,76/f.surname.length)+"cqw",u.append(m,h)}}var tl=Array.from({length:16},(o,s)=>s),Gs=document.createElement("canvas").getContext("2d");function Sp(o){let s=[];for(let u of o.querySelectorAll(".result-stat")){let f=0;for(let m of u.children){let h=getComputedStyle(m),w=parseFloat(h.lineHeight);Gs.font=`${h.fontStyle} ${h.fontWeight} ${h.fontSize} ${h.fontFamily}`;let x=Gs.measureText(m.textContent),M=(w-x.fontBoundingBoxAscent-x.fontBoundingBoxDescent)/2+x.fontBoundingBoxAscent;s.push([f+M-x.actualBoundingBoxAscent,f+M+x.actualBoundingBoxDescent]),f+=w+parseFloat(getComputedStyle(u).gap)}}return{inkTop:Math.min(...s.map(u=>u[0])),inkBottom:Math.max(...s.map(u=>u[1])),replayHeight:parseFloat(getComputedStyle(o.querySelector("#replay")).height)}}function Ep(o){let{correct:s,image:u,index:f}=o,m=document.createElement("div");m.className="card named";let h=document.createElement("div");h.className="photo-window";let w=document.createElement("img");w.src=u,w.alt=s,w.draggable=!1,Bs(w,f),h.append(w);let x=document.createElement("canvas");x.setAttribute("aria-hidden","true");let M=document.createElement("div");return M.className="card-name",js(M,s),m.append(h,x,M),pr(m,w,M,o),{card:m,canvas:x}}var Cp=class{constructor(o,s){this.container=o,this.detail=s,this.stage=s.parentElement,this.track=o.querySelector(".fan-track"),this.scroller=o.querySelector(".fan-viewport"),this.detailCard=s.querySelector(".card"),this.photo=s.querySelector("img"),this.name=s.querySelector(".card-name"),this.closeButton=s.querySelector(".detail-close"),this.foil=new hi(this.detailCard,s.querySelector("canvas")),this.foil.setActive(!1),this.items=[],this.active=!0,this.generation=0,this.inertSiblings=[],this.pointer=null,this.layoutObserver=new ResizeObserver(()=>{this.stage.dataset.phase==="end"&&this.layout()}),this.layoutObserver.observe(this.stage.querySelector("#replay")),document.fonts.ready.then(()=>{this.stage.dataset.phase==="end"&&this.layout()}),this.closeButton.addEventListener("click",()=>this.close()),s.addEventListener("click",m=>{(m.target===s||m.target.classList.contains("detail-card-zone"))&&this.close()}),s.addEventListener("keydown",m=>{m.key==="Escape"&&(m.preventDefault(),this.close()),m.key==="Tab"&&(m.preventDefault(),this.closeButton.focus())});let u=m=>{let h=this.detailCard.getBoundingClientRect();this.foil.point((m.clientX-h.left)/h.width*2-1,(m.clientY-h.top)/h.height*2-1)};this.detailCard.addEventListener("pointerdown",m=>{!this.active||m.button!==0||(this.pointer=m.pointerId,this.detailCard.setPointerCapture(m.pointerId),u(m))}),this.detailCard.addEventListener("pointermove",m=>{this.active&&(this.pointer===m.pointerId||m.pointerType==="mouse")&&u(m)});let f=()=>{this.pointer=null,this.foil.rest()};this.detailCard.addEventListener("pointerup",f),this.detailCard.addEventListener("pointercancel",f),this.detailCard.addEventListener("lostpointercapture",f),this.detailCard.addEventListener("pointerleave",()=>{this.pointer===null&&this.foil.rest()})}layout(){var o;for(let[s,u]of Object.entries(wp(((o=this.cards)==null?void 0:o.length)||0,this.hasTitle,Sp(this.stage))))this.stage.style.setProperty("--result-"+s,u+"px")}show(o,s=!1){this.clear(),this.cards=o,this.hasTitle=s,this.container.dataset.count=o.length,this.stage.dataset.found=o.length,this.container.hidden=!o.length,this.layout();let u=Qs(o.length);o.forEach((f,m)=>{let h=document.createElement("button");h.type="button",h.className="fan-slot",h.setAttribute("aria-label",`\u30AB\u30FC\u30C9\u3092\u898B\u308B ${f.correct}`),h.dataset.playerIndex=f.index;let w=u[m];for(let[B,G]of Object.entries(w))h.style.setProperty("--fan-"+B,B==="z"?G:B==="angle"?G+"deg":G+"px");h.style.setProperty("--fan-delay",m*Ws+"ms"),h.style.setProperty("--float-phase",-m*1.12+"s");let{card:x,canvas:M}=Ep(f),k=document.createElement("div");k.className="fan-float",k.append(x),h.append(k),this.track.append(h);let P=new hi(x,M);P.reveal(tl,!0),P.setMode("end"),P.setActive(!1),P.draw(),h.addEventListener("click",()=>this.open(m,h)),this.items.push({button:h,foil:P})}),this.scroller.scrollLeft=Math.max(0,(this.scroller.scrollWidth-this.scroller.clientWidth)/2)}async open(o,s){var m;let u=(m=this.cards)==null?void 0:m[o];if(!u||!this.active)return;let f=++this.generation;this.returnFocus=s,this.detail.hidden=!1,this.detail.setAttribute("aria-label",u.correct),this.inertSiblings=[...this.stage.children].filter(h=>h!==this.detail).map(h=>[h,h.inert]);for(let[h]of this.inertSiblings)h.inert=!0;this.photo.src=u.image,this.photo.alt=u.correct,pr(this.detailCard,this.photo,this.name,u),this.closeButton.focus({preventScroll:!0}),this.foil.reveal(tl,!0);try{await this.photo.decode()}catch{}f!==this.generation||this.detail.hidden||(this.foil.setActive(this.active),this.foil.present("card"))}close(o=!0){var s;++this.generation,this.detail.hidden=!0,this.pointer=null,this.foil.reveal(tl,!0),this.foil.setActive(!1);for(let[u,f]of this.inertSiblings)u.inert=f;this.inertSiblings=[],o&&((s=this.returnFocus)!=null&&s.isConnected)&&this.returnFocus.focus({preventScroll:!0})}setActive(o){this.active=o,this.foil.setActive(o&&!this.detail.hidden)}clear(){this.close(!1);for(let{foil:o}of this.items)o.setActive(!1),o.reduced.removeEventListener("change",o.onReduce);this.items=[],this.cards=[],this.track.replaceChildren(),this.container.hidden=!0,delete this.stage.dataset.found}},_p=class{constructor(o=()=>new Image){this.create=o,this.entries=new Map}has(o){var s;return((s=this.entries.get(o))==null?void 0:s.ready)===!0}ensure(o,s="high"){let u=this.entries.get(o);if(u)return s==="high"&&(u.image.fetchPriority="high"),u.promise;let f=this.create(),m={image:f,ready:!1,promise:null};return f.decoding="async",f.fetchPriority=s,f.src=o,m.promise=f.decode().then(()=>(m.ready=!0,f),h=>{throw this.entries.get(o)===m&&this.entries.delete(o),h}),this.entries.set(o,m),m.promise}warm(o){o&&this.ensure(o,"low").catch(()=>{})}};function Mp(o,s){return o.compact_source===o.path&&o.compact_path&&o.compact_width>=s?o.compact_path:o.path}function Pp(o){if(o.schema_version!==1||!Array.isArray(o.cards)||!o.cards.length)throw new Error("Invalid card catalog");let s=new Set;for(let u of o.cards){if(!u.card_id||s.has(u.card_id)||!u.player_id||!u.name||!u.image||!u.compact_image)throw new Error("Invalid card");s.add(u.card_id)}return o.cards}function nl(o,s=Math.random){let u=[...o];for(let f=u.length-1;f>0;f--){let m=Math.floor(s()*(f+1));[u[f],u[m]]=[u[m],u[f]]}return u}function Ys(o,s=Math.random){let u=new Set([o[0].player_id]),f=nl(o.slice(1),s).filter(m=>!u.has(m.player_id)&&u.add(m.player_id));return[o[0],...f.slice(0,4)].map(m=>({...m,correct:m.name,options:nl([m.name,...nl(o.filter(h=>h.player_id!==m.player_id),s).slice(0,2).map(h=>h.name)],s)}))}var un=Ie.width,cn=Ie.height,mi=Math.cos(-2.66*Math.PI/180),gi=Math.sin(-2.66*Math.PI/180),zp=Math.min(0,un*mi)+Math.min(0,cn*gi),Lp=Math.abs(un*mi)+Math.abs(cn*gi),rl=new Path2D;rl.roundRect(0,0,un,cn,Ie.radius);var Xs=new Path2D(rl);Xs.roundRect(ze.x,ze.y,ze.width,ze.height,ze.radius);function Np(o,s,u=!1){let f=s*.173,m=7600+s%3*350,h=u?.5:.5-.5*Math.cos((o/m+f)*Math.PI*2);return{center:zp-100+h*(Lp+200),strength:u?.22:1}}var Rp=class{constructor(o,s=1.25){this.canvas=o,this.dpr=s,o.width=un*s,o.height=cn*s,this.ctx=o.getContext("2d")}clear(){this.ctx.clearRect(0,0,this.canvas.width,this.canvas.height)}draw(o,s,u=!1){let{center:f,strength:m}=Np(o,s,u),h=this.ctx;h.setTransform(this.dpr,0,0,this.dpr,0,0),h.clearRect(0,0,un,cn),h.save(),h.clip(rl),h.globalAlpha=m;let w=h.createLinearGradient((f-170)*mi,(f-170)*gi,(f+170)*mi,(f+170)*gi);[[0,"#d5e0e800"],[.16,"#d5e0e801"],[.34,"#e1e9ef05"],[.5,"#edf0ed09"],[.66,"#e9e3e706"],[.84,"#e9e3e701"],[1,"#e9e3e700"]].forEach(([x,M])=>w.addColorStop(x,M)),h.fillStyle=w,h.fillRect(0,0,un,cn),h.clip(Xs,"evenodd"),h.globalAlpha=m*2,h.fillRect(0,0,un,cn),h.restore()}},X={width:195,height:268.125,pitchX:215,pitchY:291,angle:32,flatten:.81,period:12e3},Ks=X.angle*Math.PI/180,Pn=Math.cos(Ks),zn=Math.sin(Ks);function il(o=390,s=598){let u={x:o/2,y:Math.min(215,s*.36)},f=[[0,0],[o,0],[0,s],[o,s]].map(([M,k])=>{let P=M-u.x,B=(k-u.y)/X.flatten;return{u:P*Pn+B*zn,v:-P*zn+B*Pn}}),m=Math.min(...f.map(M=>M.u)),h=Math.max(...f.map(M=>M.u)),w=Math.min(...f.map(M=>M.v)),x=Math.max(...f.map(M=>M.v));return{width:o,height:s,origin:u,minU:m,maxU:h,minV:w,maxV:x,firstColumn:Math.ceil((m-X.width/2)/X.pitchX),lastColumn:Math.floor((h+X.width/2)/X.pitchX),recycleAt:(w-X.height/2)/X.pitchY-.1,rowCount:Math.ceil((x-w+X.height)/X.pitchY)+1,halfW:(X.width*Pn+X.height*zn)/2,halfH:(X.width*zn+X.height*Pn)*X.flatten/2}}function Tp(o,s,u=0,f=il()){let m=o*X.pitchX,h=(s-u)*X.pitchY;return{x:f.origin.x+m*Pn-h*zn,y:f.origin.y+(m*zn+h*Pn)*X.flatten}}function qs(o,s,u){return((s*4+o)%u+u)%u}function Zs(o,s,u=0){return o.x+s.halfW>-u&&o.x-s.halfW<s.width+u&&o.y+s.halfH>-u&&o.y-s.halfH<s.height+u}var bp=Array.from({length:16},(o,s)=>s),Ip=class{constructor(o,s){this.root=o,this.images=s,this.cards=[],this.slots=[],this.active=!0,this.running=!1,this.elapsed=0,this.last=null,this.raf=null,this.generation=0,this.pending=new Map,this.lastLight=-1/0,this.lastReflection=-1/0,this.reduced=matchMedia("(prefers-reduced-motion: reduce)"),this.plane=o.querySelector(".flat-plane"),this.rail=o.querySelector(".flat-rail"),this.geometry=il()}resize(o,s){let u=il(o,s),f=this.geometry.width!==o||this.geometry.height!==s;this.geometry=u,Object.assign(this.root.style,{left:`${(390-o)/2}px`,top:`${(598-s)/2}px`,width:`${o}px`,height:`${s}px`}),this.plane.style.left=`${u.origin.x}px`,this.plane.style.top=`${u.origin.y}px`,f&&this.running&&this.start(this.cards,this.elapsed)}start(o,s=0){this.stop(),this.cards=o,this.running=!0,this.root.hidden=!1,this.elapsed=s,this.last=null;let u=this.geometry,f=Math.ceil(u.recycleAt+s/X.period);for(let w=u.firstColumn;w<=u.lastColumn;w++)for(let x=f;x<f+u.rowCount;x++){let M=document.createElement("div");M.className="flat-slot";let k=document.createElement("div");k.className="card named";let P=document.createElement("div");P.className="photo-window";let B=new Image;B.alt="",B.draggable=!1,P.append(B);let G=document.createElement("canvas");G.setAttribute("aria-hidden","true");let F=document.createElement("canvas");F.className="idle-reflection",F.setAttribute("aria-hidden","true");let W=document.createElement("div");W.className="card-name",k.append(P,G,F,W),M.append(k),this.rail.append(M);let Z={holder:M,card:k,photo:B,canvas:G,name:W,col:w,row:x,player:null,foil:null,reflection:new Rp(F),ready:!1,failedAt:-1/0};this.slots.push(Z),this.assign(Z,x)}this.layout();let m=this.slots.find(w=>w.col===0&&w.row===0);m&&s===0&&this.showImage(m,o[0].image),this.root.dataset.tableReady="true";let h=this.generation;setTimeout(()=>{h===this.generation&&this.loadNext()},300),this.wake()}assign(o,s){o.row=s,o.player=this.cards[qs(o.col,s,this.cards.length)],o.ready=!1,o.reflection.clear(),o.failedAt=-1/0,o.photo.hidden=!0,o.name.hidden=!0,o.holder.dataset.player=o.player.name,o.holder.dataset.loaded="false",pr(o.card,o.photo,o.name,o.player),o.holder.style.left=`${o.col*X.pitchX-X.width/2}px`,o.holder.style.top=`${o.row*X.pitchY-X.height/2}px`,o.foil&&(o.foil.reveal([],!0),o.foil.setActive(!1),o.foil.draw())}prepareFoil(o){o.foil||(o.foil=new hi(o.card,o.canvas,{pixelRatio:1.25}),o.foil.setActive(!1),o.foil.reveal([],!0),o.foil.draw())}showImage(o,s){this.prepareFoil(o),o.photo.src=s,o.photo.alt=o.player.name,o.photo.hidden=!1,o.name.hidden=!1,o.foil.reveal(bp,!0),o.foil.setActive(!1),o.foil.draw(),o.ready=!0,o.holder.dataset.loaded="true"}layout(){let o=this.elapsed/X.period,s=this.geometry;for(let u of this.slots){for(;u.row-o<s.recycleAt;)this.assign(u,u.row+s.rowCount);let f=Tp(u.col,u.row,o,s);u.visible=Zs(f,s),u.near=Zs(f,s,130),u.distance=Math.hypot(f.x-s.origin.x,(f.y-s.origin.y)*.85)+(u.visible?0:500),u.holder.hidden=!u.visible}this.rail.style.transform=`translate3d(0,${-o*X.pitchY}px,0)`}source(o){if(o.idle_source&&o.image!==o.idle_source&&o.image!==o.compact_image)return o.image;let u=(Number.parseFloat(this.root.parentElement.style.getPropertyValue("--scale"))||1)*(window.devicePixelRatio||1)*(o.zoom||1);return o.idle_width>=X.width*u&&o.idle_height>=X.height*u&&o.idle_image?o.idle_image:o.compact_image||o.image}loadNext(){if(!this.running||!this.active)return;let o=this.pending,s=this.generation;for(;o.size<3;){let u=performance.now(),f=this.slots.filter(h=>h.near&&!h.ready&&u-h.failedAt>5e3&&!o.has(this.source(h.player))).sort((h,w)=>h.distance-w.distance)[0];if(!f)return;let m=this.source(f.player);o.set(m,!0),this.images.ensure(m,"low").then(()=>{if(!(!this.running||s!==this.generation))for(let h of this.slots)!h.ready&&this.source(h.player)===m&&this.showImage(h,m)}).catch(()=>{if(s===this.generation)for(let h of this.slots)this.source(h.player)===m&&(h.failedAt=performance.now())}).finally(()=>{o.delete(m),s===this.generation&&this.loadNext()})}}setActive(o){this.active=o,this.last=null,o?(this.wake(),this.loadNext()):(cancelAnimationFrame(this.raf),this.raf=null)}wake(){this.running&&this.active&&this.raf===null&&(this.raf=requestAnimationFrame(o=>this.frame(o)))}frame(o){if(this.raf=null,!this.running||!this.active)return;let s=this.last===null?0:Math.min(60,o-this.last);if(this.last=o,this.reduced.matches||(this.elapsed+=s),this.layout(),o-this.lastLight>110){this.lastLight=o;for(let u of this.slots.filter(f=>f.visible)){this.prepareFoil(u);let f=this.elapsed/4200+u.col*.44+u.row*.3;u.foil.x=this.reduced.matches?-.2:Math.sin(f)*.68,u.foil.y=this.reduced.matches?.1:Math.cos(f*.7)*.3,u.foil.draw()}this.loadNext()}if(o-this.lastReflection>=32){this.lastReflection=o;for(let u of this.slots)if(u.visible&&u.ready){let f=qs(u.col,u.row,this.cards.length);u.reflection.draw(this.elapsed,f,this.reduced.matches)}}this.reduced.matches||this.wake()}stop(){var o;this.running=!1,++this.generation,cancelAnimationFrame(this.raf),this.raf=null,this.last=null,this.pending=new Map;for(let s of this.slots)(o=s.foil)==null||o.destroy();this.slots=[],this.rail.replaceChildren(),this.root.hidden=!0,delete this.root.dataset.tableReady}},A=o=>document.getElementById(o),Ln=A("stage"),de=A("card"),Nn=A("photo"),Se=new xp,mt=new hi(de,A("foil")),vi=new Cp(A("collection"),A("card-detail")),ol=new URLSearchParams(location.search);document.documentElement.dataset.palette=ol.get("palette")==="violet"?"violet":"blue";var ll=ol.get("psession"),hr=parent!==window&&ol.get("phost")==="1"&&/^[a-f0-9]{32}$/.test(ll||""),Ap=Array.from({length:16},(o,s)=>s),Js='<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/></svg>',Fp='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m3 10 4 4 10-10"/></svg>',Op='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 5 10 10m0-10L5 15"/></svg>',yi=[],U=null,Rn=!1,rt=!1,eu=!hr,Ye=!1,pe=null,al=-1,it=null,sl=0,_t=null,ul=0,wi=Ei,mr=new _p,xi=[];Se.setMuted(!0);var gr=new Ip(A("flat-table"),mr);for(let o=0;o<16;o++){let s=document.createElement("button");s.type="button",s.className="tile",s.dataset.tile=o,s.setAttribute("aria-label",`\u30D1\u30CD\u30EB\u3092\u958B\u304F ${o+1}`),s.disabled=!0,s.addEventListener("click",u=>{u.detail===0&&ou(o)}),A("tiles").append(s)}var tu=[...A("tiles").children],nu=5;function cl(){var u,f;if(!((f=(u=document.querySelector('link[href$="game.css"]'))==null?void 0:u.sheet)!=null&&f.cssRules.length))return;let o=A("viewport").getBoundingClientRect(),s=Math.min(o.width/390,o.height/598);Ln.style.setProperty("--scale",s),gr.resize(o.width/s,o.height/s)}(au=document.querySelector('link[href$="game.css"]'))==null||au.addEventListener("load",cl),new ResizeObserver(cl).observe(A("viewport")),cl();function ki(o){hr&&parent.postMessage({channel:"playable-host",version:1,type:o,session:ll,...o==="ready"?{capabilities:["activity-v1"]}:{}},location.origin)}function Dp(){clearTimeout(it),it=null,_t=null}function Si(o){_t=o,!Ye&&(sl=performance.now()+o,it=setTimeout(()=>{it=null,_t=null,ru()},o))}async function ru(){let o=U,s=E(U);if(s.round!==o.round){let u=s.rounds[s.round].image;mr.has(u)||(A("loading").hidden=!1,A("retry").hidden=!0,A("load-status").textContent="\u30AB\u30FC\u30C9\u3092\u6E96\u5099\u4E2D\u2026");try{await mr.ensure(u)}catch{if(U!==o)return;A("load-status").textContent="\u30AB\u30FC\u30C9\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093\u3067\u3057\u305F\u3002\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002",A("retry").hidden=!1,wi=ru;return}}U===o&&(A("loading").hidden=!0,wi=Ei,U=s,Ci())}function iu(o){setTimeout(()=>{var s;rt&&mr.warm((s=yi[o+1])==null?void 0:s.image)},150)}function Tn(){let o=document.hidden||hr&&!eu,s=!document.hidden&&!rt;mt.setActive(rt&&!o),vi.setActive(!o),Se.setActive(rt&&!o),gr.setActive(s),o!==Ye&&(Ye=o,Ln.dataset.paused=String(Ye),A("pause").hidden=!Ye||!rt,Ye?(vr(),it!==null&&(_t=Math.max(0,sl-performance.now()),clearTimeout(it),it=null)):U!=null&&U.feedback&&_t!==null&&Si(_t))}async function Ei(){let o=++ul;Rn=!1,wi=Ei,A("loading").hidden=!1,A("retry").hidden=!0,A("load-status").textContent="\u30AB\u30FC\u30C9\u3092\u6E96\u5099\u4E2D\u2026";try{let[s,u]=await Promise.all([fetch("./game.config.json"),fetch("./assets/card-catalog.json")]);if(!s.ok||!u.ok)throw new Error("config");let f=await s.json(),m=await u.json(),h={};for(let k of[...f.texts||[],...f.tweaks||[]])h[k.id]=k.value;let w=A("viewport").getBoundingClientRect(),x=268*Math.min(w.width/390,w.height/598)*(window.devicePixelRatio||1);for(let k of f.images||[])h[k.id]=Mp(k,x);xi=Pp(m).map(k=>({...k,image:k.legacy_index!==void 0?h[`IMG_P${k.legacy_index+1}`]:x<=k.compact_width?k.compact_image:k.image}));let M=Ys(xi);if(await mr.ensure(M[0].image),o!==ul)return;yi=M,Rn=!0,Ln.dataset.phase="idle",A("loading").hidden=!0,A("welcome").hidden=hr,A("choices").hidden=!0,de.setAttribute("aria-label","\u9078\u624B\u30AB\u30FC\u30C9\u306E\u30D7\u30EC\u30D3\u30E5\u30FC"),gr.start(xi),document.documentElement.dataset.sceneReady="true",ki("ready"),Tn(),iu(0)}catch{if(o!==ul)return;A("load-status").textContent="\u30AB\u30FC\u30C9\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093\u3067\u3057\u305F\u3002\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002",A("retry").hidden=!1}}function dl(o=!1){if(!(!Rn||!o&&Ye)){if(o&&rt){ki("started");return}gr.stop(),rt?yi=Ys(xi):(Se.setMuted(!1),A("sound").setAttribute("aria-pressed","false"),A("sound").setAttribute("aria-label","\u97F3\u3092\u6D88\u3059")),de.setAttribute("aria-label","\u30DB\u30ED\u30B0\u30E9\u30E0\u306E\u9078\u624B\u30AB\u30FC\u30C9\u3002\u30C9\u30E9\u30C3\u30B0\u3067\u50BE\u3051\u3066\u3001\u30BF\u30C3\u30D7\u3067\u30D1\u30CD\u30EB\u3092\u958B\u3053\u3046\u3002"),vi.clear(),Dp(),Se.stop(),o||Se.unlock(),rt=!0,al=-1,U=d(yi),Ci(),ki("started"),Tn(),o||Se.unlock()}}function ou(o){if(!U||Ye)return;let s=g(U,o);s!==U&&(U=s,Se.unlock(),Se.play("tap"),Ci(),mt.present("tile"))}function Up(o){if(!U||Ye)return;let s=C(U,o);s!==U&&(U=s,Se.unlock(),Se.play(U.feedback),Ci(),U.feedback==="correct"?mt.present("card",()=>Si(260)):Si(1850))}function Ci(){let o=U.rounds[U.round],s=U.phase==="end",u=U.feedback==="correct",f=al!==U.round,m=s&&Ln.dataset.phase!=="end";if(Ln.dataset.phase=U.phase,Ln.dataset.feedback=U.feedback||"",A("round").textContent=`${U.round+1} / ${U.rounds.length}`,A("round").setAttribute("aria-label",`\u30E9\u30A6\u30F3\u30C9 ${U.round+1} / ${U.rounds.length}`),A("welcome").hidden=!0,A("choices").hidden=s,A("result").hidden=!s,A("feedback").hidden=s,A("feedback").textContent=u?`+${16-U.revealed.length}`:"",f){Nn.src=o.image,Nn.hidden=!1,Nn.alt="\u5F53\u3066\u308B\u9078\u624B",pr(de,Nn,A("card-name"),o),A("choices").replaceChildren();for(let h of o.options){let w=document.createElement("button");w.className="choice",w.type="button";let x=document.createElement("span");x.textContent=h,w.append(x);let M=document.createElement("span");M.className="choice-icon",qf(M,Js),w.append(M),w.addEventListener("click",()=>Up(h)),A("choices").append(w)}mt.reveal([],!0),al=U.round,iu(U.round)}mt.setMode(s?"end":u?"correct":"playing"),mt.reveal(u||s?Ap:U.revealed),de.classList.toggle("named",u||s),u||s?pr(de,Nn,A("card-name"),o):(A("card-name").replaceChildren(),A("card-name").removeAttribute("aria-label")),Nn.alt=u||s?o.correct:"\u5F53\u3066\u308B\u9078\u624B";for(let[h,w]of tu.entries())w.disabled=s||!!U.feedback||U.revealed.includes(h),w.classList.toggle("tile-guide",h===nu&&U.round===0&&!s&&!U.feedback&&!U.revealed.length);for(let[h,w]of[...A("choices").children].entries()){let x=o.options[h],M=U.selected===x;w.disabled=!U.revealed.length||!!U.feedback||s;let k=!!U.feedback&&x===o.correct;w.className=`choice${k?" correct":U.feedback==="wrong"&&M?" wrong":w.disabled?"":" ready"}`,qf(w.querySelector(".choice-icon"),k?Fp:U.feedback==="wrong"&&M?Op:Js)}if(s){let h=kp(U);A("result-title").textContent=h.title,A("result-title").hidden=!h.title,A("score").textContent=h.score,A("found-count").textContent=`${h.found} / ${h.total}`,A("found-count").setAttribute("aria-label",`${h.found} / ${h.total}`),A("announcement").textContent=`${h.title?h.title+". ":""}${h.score}\u70B9\u3002${h.found} / ${h.total} \u4EBA\u6B63\u89E3\u3002\u3082\u3046\u4E00\u5EA6\u904A\u3079\u307E\u3059\u3002`,m&&(vi.show(h.cards,!!h.title),h.cards.length&&Se.play("result",{cardCount:h.cards.length,reducedMotion:matchMedia("(prefers-reduced-motion: reduce)").matches}),A("replay").focus({preventScroll:!0}))}else f&&(A("announcement").textContent=`\u30E9\u30A6\u30F3\u30C9 ${U.round+1}\u3002\u30D1\u30CD\u30EB\u3092\u958B\u3044\u3066\u9078\u624B\u3092\u9078\u307C\u3046\u3002\u958B\u304F\u679A\u6570\u304C\u5C11\u306A\u3044\u307B\u3069\u9AD8\u5F97\u70B9\uFF01`,U.round===0&&tu[nu].focus({preventScroll:!0}))}function lu(o){let s=de.getBoundingClientRect();mt.point((o.clientX-s.left)/s.width*2-1,(o.clientY-s.top)/s.height*2-1)}function vr(){pe&&de.hasPointerCapture(pe.id)&&de.releasePointerCapture(pe.id),pe=null,de.classList.remove("dragging"),mt.rest()}de.addEventListener("pointerdown",o=>{var s;if(!(Ye||!Rn||!rt||o.button!==0)){if(pe){vr();return}pe={id:o.pointerId,x:o.clientX,y:o.clientY,at:performance.now(),distance:0,tile:(s=o.target.closest("[data-tile]"))==null?void 0:s.dataset.tile},de.setPointerCapture(o.pointerId),lu(o),Se.unlock()}}),de.addEventListener("pointermove",o=>{if(!(Ye||!Rn||!rt)){if(pe){if(o.pointerId!==pe.id)return;pe.distance=Math.max(pe.distance,Math.hypot(o.clientX-pe.x,o.clientY-pe.y)),pe.distance>8&&de.classList.add("dragging")}(pe||o.pointerType==="mouse")&&lu(o)}}),de.addEventListener("pointerup",o=>{if(!pe||pe.id!==o.pointerId)return;let s=pe,u=de.getBoundingClientRect(),f=S({distance:s.distance,elapsed:performance.now()-s.at,cancelled:!1,inside:o.clientX>=u.left&&o.clientX<=u.right&&o.clientY>=u.top&&o.clientY<=u.bottom});vr(),f&&s.tile!==void 0&&ou(Number(s.tile))}),de.addEventListener("pointercancel",vr),de.addEventListener("lostpointercapture",()=>{pe&&vr()}),de.addEventListener("pointerleave",()=>{pe||mt.rest()}),de.addEventListener("contextmenu",o=>o.preventDefault());var bn=A("start"),ot=null,In=!1;bn.addEventListener("pointerdown",o=>{!o.isPrimary||o.button!==0||(In=!1,ot={id:o.pointerId,x:o.clientX,y:o.clientY})}),bn.addEventListener("pointermove",o=>{(ot==null?void 0:ot.id)===o.pointerId&&Math.hypot(o.clientX-ot.x,o.clientY-ot.y)>8&&(In=!0)}),bn.addEventListener("pointercancel",()=>{In=!0,ot=null}),bn.addEventListener("pointerup",o=>{if((ot==null?void 0:ot.id)!==o.pointerId)return;let s=bn.getBoundingClientRect();(o.clientX<s.left||o.clientX>s.right||o.clientY<s.top||o.clientY>s.bottom)&&(In=!0),ot=null}),bn.addEventListener("click",o=>{if(o.detail!==0&&In){o.preventDefault();return}In=!1,dl()}),A("replay").addEventListener("click",()=>dl()),A("retry").addEventListener("click",()=>wi());for(let o of["pointerdown","keydown"])document.addEventListener(o,s=>{s.isTrusted&&rt&&Se.unlock()},{capture:!0});A("sound").addEventListener("click",()=>{let o=!Se.muted;Se.setMuted(o),A("sound").setAttribute("aria-pressed",String(o)),A("sound").setAttribute("aria-label",o?"\u97F3\u3092\u51FA\u3059":"\u97F3\u3092\u6D88\u3059")}),window.addEventListener("message",o=>{let s=o.data;!hr||o.source!==parent||o.origin!==location.origin||(s==null?void 0:s.channel)!=="playable-host"||s.version!==1||s.session!==ll||(s.type==="init"&&Rn&&ki("ready"),s.type==="start"&&dl(!0),s.type==="activity"&&(eu=!!s.active,Tn()))}),document.addEventListener("visibilitychange",Tn),window.addEventListener("pagehide",()=>{mt.setActive(!1),vi.setActive(!1),Se.setActive(!1),gr.setActive(!1),it!==null&&(_t=Math.max(0,sl-performance.now()),clearTimeout(it),it=null)}),window.addEventListener("pageshow",()=>{Tn(),!Ye&&(U!=null&&U.feedback)&&it===null&&_t!==null&&Si(_t)}),Tn(),Ei()}()}function Lm(){let e=Zo.useRef(null);return Zo.useLayoutEffect(()=>{let t=!0;return fetch("./game.config.json",{cache:"no-store"}).then(n=>n.json()).then(n=>{if(t)return zm(e.current,n)}).catch(n=>{t&&(console.error(n),e.current.textContent="\u30B2\u30FC\u30E0\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093\u3067\u3057\u305F\u3002")}),()=>{t=!1}},[]),(0,Fs.jsx)("div",{className:"game-scene-root",ref:e,style:{display:"contents"}})}ep.createRoot(document.getElementById("root")).render((0,Fs.jsx)(Lm,{}));})();
