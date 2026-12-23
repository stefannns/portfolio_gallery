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

(()=>{var Gc=Object.create;var ss=Object.defineProperty;var Xc=Object.getOwnPropertyDescriptor;var Kc=Object.getOwnPropertyNames;var Zc=Object.getPrototypeOf,Jc=Object.prototype.hasOwnProperty;var $e=(e,t)=>()=>(t||e((t={exports:{}}).exports,t),t.exports);var qc=(e,t,n,r)=>{if(t&&typeof t=="object"||typeof t=="function")for(let i of Kc(t))!Jc.call(e,i)&&i!==n&&ss(e,i,{get:()=>t[i],enumerable:!(r=Xc(t,i))||r.enumerable});return e};var pr=(e,t,n)=>(n=e!=null?Gc(Zc(e)):{},qc(t||!e||!e.__esModule?ss(n,"default",{value:e,enumerable:!0}):n,e));var xs=$e(L=>{"use strict";var wn=Symbol.for("react.element"),ed=Symbol.for("react.portal"),td=Symbol.for("react.fragment"),nd=Symbol.for("react.strict_mode"),rd=Symbol.for("react.profiler"),id=Symbol.for("react.provider"),ld=Symbol.for("react.context"),od=Symbol.for("react.forward_ref"),sd=Symbol.for("react.suspense"),ad=Symbol.for("react.memo"),ud=Symbol.for("react.lazy"),as=Symbol.iterator;function cd(e){return e===null||typeof e!="object"?null:(e=as&&e[as]||e["@@iterator"],typeof e=="function"?e:null)}var ds={isMounted:function(){return!1},enqueueForceUpdate:function(){},enqueueReplaceState:function(){},enqueueSetState:function(){}},ps=Object.assign,fs={};function Ut(e,t,n){this.props=e,this.context=t,this.refs=fs,this.updater=n||ds}Ut.prototype.isReactComponent={};Ut.prototype.setState=function(e,t){if(typeof e!="object"&&typeof e!="function"&&e!=null)throw Error("setState(...): takes an object of state variables to update or a function which returns an object of state variables.");this.updater.enqueueSetState(this,e,t,"setState")};Ut.prototype.forceUpdate=function(e){this.updater.enqueueForceUpdate(this,e,"forceUpdate")};function hs(){}hs.prototype=Ut.prototype;function Ii(e,t,n){this.props=e,this.context=t,this.refs=fs,this.updater=n||ds}var Ui=Ii.prototype=new hs;Ui.constructor=Ii;ps(Ui,Ut.prototype);Ui.isPureReactComponent=!0;var us=Array.isArray,ms=Object.prototype.hasOwnProperty,Vi={current:null},gs={key:!0,ref:!0,__self:!0,__source:!0};function ys(e,t,n){var r,i={},l=null,o=null;if(t!=null)for(r in t.ref!==void 0&&(o=t.ref),t.key!==void 0&&(l=""+t.key),t)ms.call(t,r)&&!gs.hasOwnProperty(r)&&(i[r]=t[r]);var s=arguments.length-2;if(s===1)i.children=n;else if(1<s){for(var a=Array(s),d=0;d<s;d++)a[d]=arguments[d+2];i.children=a}if(e&&e.defaultProps)for(r in s=e.defaultProps,s)i[r]===void 0&&(i[r]=s[r]);return{$$typeof:wn,type:e,key:l,ref:o,props:i,_owner:Vi.current}}function dd(e,t){return{$$typeof:wn,type:e.type,key:t,ref:e.ref,props:e.props,_owner:e._owner}}function Hi(e){return typeof e=="object"&&e!==null&&e.$$typeof===wn}function pd(e){var t={"=":"=0",":":"=2"};return"$"+e.replace(/[=:]/g,function(n){return t[n]})}var cs=/\/+/g;function Bi(e,t){return typeof e=="object"&&e!==null&&e.key!=null?pd(""+e.key):t.toString(36)}function hr(e,t,n,r,i){var l=typeof e;(l==="undefined"||l==="boolean")&&(e=null);var o=!1;if(e===null)o=!0;else switch(l){case"string":case"number":o=!0;break;case"object":switch(e.$$typeof){case wn:case ed:o=!0}}if(o)return o=e,i=i(o),e=r===""?"."+Bi(o,0):r,us(i)?(n="",e!=null&&(n=e.replace(cs,"$&/")+"/"),hr(i,t,n,"",function(d){return d})):i!=null&&(Hi(i)&&(i=dd(i,n+(!i.key||o&&o.key===i.key?"":(""+i.key).replace(cs,"$&/")+"/")+e)),t.push(i)),1;if(o=0,r=r===""?".":r+":",us(e))for(var s=0;s<e.length;s++){l=e[s];var a=r+Bi(l,s);o+=hr(l,t,n,a,i)}else if(a=cd(e),typeof a=="function")for(e=a.call(e),s=0;!(l=e.next()).done;)l=l.value,a=r+Bi(l,s++),o+=hr(l,t,n,a,i);else if(l==="object")throw t=String(e),Error("Objects are not valid as a React child (found: "+(t==="[object Object]"?"object with keys {"+Object.keys(e).join(", ")+"}":t)+"). If you meant to render a collection of children, use an array instead.");return o}function fr(e,t,n){if(e==null)return e;var r=[],i=0;return hr(e,r,"","",function(l){return t.call(n,l,i++)}),r}function fd(e){if(e._status===-1){var t=e._result;t=t(),t.then(function(n){(e._status===0||e._status===-1)&&(e._status=1,e._result=n)},function(n){(e._status===0||e._status===-1)&&(e._status=2,e._result=n)}),e._status===-1&&(e._status=0,e._result=t)}if(e._status===1)return e._result.default;throw e._result}var le={current:null},mr={transition:null},hd={ReactCurrentDispatcher:le,ReactCurrentBatchConfig:mr,ReactCurrentOwner:Vi};function vs(){throw Error("act(...) is not supported in production builds of React.")}L.Children={map:fr,forEach:function(e,t,n){fr(e,function(){t.apply(this,arguments)},n)},count:function(e){var t=0;return fr(e,function(){t++}),t},toArray:function(e){return fr(e,function(t){return t})||[]},only:function(e){if(!Hi(e))throw Error("React.Children.only expected to receive a single React element child.");return e}};L.Component=Ut;L.Fragment=td;L.Profiler=rd;L.PureComponent=Ii;L.StrictMode=nd;L.Suspense=sd;L.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=hd;L.act=vs;L.cloneElement=function(e,t,n){if(e==null)throw Error("React.cloneElement(...): The argument must be a React element, but you passed "+e+".");var r=ps({},e.props),i=e.key,l=e.ref,o=e._owner;if(t!=null){if(t.ref!==void 0&&(l=t.ref,o=Vi.current),t.key!==void 0&&(i=""+t.key),e.type&&e.type.defaultProps)var s=e.type.defaultProps;for(a in t)ms.call(t,a)&&!gs.hasOwnProperty(a)&&(r[a]=t[a]===void 0&&s!==void 0?s[a]:t[a])}var a=arguments.length-2;if(a===1)r.children=n;else if(1<a){s=Array(a);for(var d=0;d<a;d++)s[d]=arguments[d+2];r.children=s}return{$$typeof:wn,type:e.type,key:i,ref:l,props:r,_owner:o}};L.createContext=function(e){return e={$$typeof:ld,_currentValue:e,_currentValue2:e,_threadCount:0,Provider:null,Consumer:null,_defaultValue:null,_globalName:null},e.Provider={$$typeof:id,_context:e},e.Consumer=e};L.createElement=ys;L.createFactory=function(e){var t=ys.bind(null,e);return t.type=e,t};L.createRef=function(){return{current:null}};L.forwardRef=function(e){return{$$typeof:od,render:e}};L.isValidElement=Hi;L.lazy=function(e){return{$$typeof:ud,_payload:{_status:-1,_result:e},_init:fd}};L.memo=function(e,t){return{$$typeof:ad,type:e,compare:t===void 0?null:t}};L.startTransition=function(e){var t=mr.transition;mr.transition={};try{e()}finally{mr.transition=t}};L.unstable_act=vs;L.useCallback=function(e,t){return le.current.useCallback(e,t)};L.useContext=function(e){return le.current.useContext(e)};L.useDebugValue=function(){};L.useDeferredValue=function(e){return le.current.useDeferredValue(e)};L.useEffect=function(e,t){return le.current.useEffect(e,t)};L.useId=function(){return le.current.useId()};L.useImperativeHandle=function(e,t,n){return le.current.useImperativeHandle(e,t,n)};L.useInsertionEffect=function(e,t){return le.current.useInsertionEffect(e,t)};L.useLayoutEffect=function(e,t){return le.current.useLayoutEffect(e,t)};L.useMemo=function(e,t){return le.current.useMemo(e,t)};L.useReducer=function(e,t,n){return le.current.useReducer(e,t,n)};L.useRef=function(e){return le.current.useRef(e)};L.useState=function(e){return le.current.useState(e)};L.useSyncExternalStore=function(e,t,n){return le.current.useSyncExternalStore(e,t,n)};L.useTransition=function(){return le.current.useTransition()};L.version="18.3.1"});var gr=$e((Mf,ws)=>{"use strict";ws.exports=xs()});var Ts=$e(A=>{"use strict";function bi(e,t){var n=e.length;e.push(t);e:for(;0<n;){var r=n-1>>>1,i=e[r];if(0<yr(i,t))e[r]=t,e[n]=i,n=r;else break e}}function Le(e){return e.length===0?null:e[0]}function xr(e){if(e.length===0)return null;var t=e[0],n=e.pop();if(n!==t){e[0]=n;e:for(var r=0,i=e.length,l=i>>>1;r<l;){var o=2*(r+1)-1,s=e[o],a=o+1,d=e[a];if(0>yr(s,n))a<i&&0>yr(d,s)?(e[r]=d,e[a]=n,r=a):(e[r]=s,e[o]=n,r=o);else if(a<i&&0>yr(d,n))e[r]=d,e[a]=n,r=a;else break e}}return t}function yr(e,t){var n=e.sortIndex-t.sortIndex;return n!==0?n:e.id-t.id}typeof performance=="object"&&typeof performance.now=="function"?(ks=performance,A.unstable_now=function(){return ks.now()}):(Wi=Date,Ss=Wi.now(),A.unstable_now=function(){return Wi.now()-Ss});var ks,Wi,Ss,je=[],rt=[],md=1,Se=null,ee=3,wr=!1,_t=!1,Sn=!1,Cs=typeof setTimeout=="function"?setTimeout:null,Fs=typeof clearTimeout=="function"?clearTimeout:null,Es=typeof setImmediate<"u"?setImmediate:null;typeof navigator<"u"&&navigator.scheduling!==void 0&&navigator.scheduling.isInputPending!==void 0&&navigator.scheduling.isInputPending.bind(navigator.scheduling);function Yi(e){for(var t=Le(rt);t!==null;){if(t.callback===null)xr(rt);else if(t.startTime<=e)xr(rt),t.sortIndex=t.expirationTime,bi(je,t);else break;t=Le(rt)}}function Gi(e){if(Sn=!1,Yi(e),!_t)if(Le(je)!==null)_t=!0,Ki(Xi);else{var t=Le(rt);t!==null&&Zi(Gi,t.startTime-e)}}function Xi(e,t){_t=!1,Sn&&(Sn=!1,Fs(En),En=-1),wr=!0;var n=ee;try{for(Yi(t),Se=Le(je);Se!==null&&(!(Se.expirationTime>t)||e&&!Ls());){var r=Se.callback;if(typeof r=="function"){Se.callback=null,ee=Se.priorityLevel;var i=r(Se.expirationTime<=t);t=A.unstable_now(),typeof i=="function"?Se.callback=i:Se===Le(je)&&xr(je),Yi(t)}else xr(je);Se=Le(je)}if(Se!==null)var l=!0;else{var o=Le(rt);o!==null&&Zi(Gi,o.startTime-t),l=!1}return l}finally{Se=null,ee=n,wr=!1}}var kr=!1,vr=null,En=-1,zs=5,Ns=-1;function Ls(){return!(A.unstable_now()-Ns<zs)}function $i(){if(vr!==null){var e=A.unstable_now();Ns=e;var t=!0;try{t=vr(!0,e)}finally{t?kn():(kr=!1,vr=null)}}else kr=!1}var kn;typeof Es=="function"?kn=function(){Es($i)}:typeof MessageChannel<"u"?(Qi=new MessageChannel,_s=Qi.port2,Qi.port1.onmessage=$i,kn=function(){_s.postMessage(null)}):kn=function(){Cs($i,0)};var Qi,_s;function Ki(e){vr=e,kr||(kr=!0,kn())}function Zi(e,t){En=Cs(function(){e(A.unstable_now())},t)}A.unstable_IdlePriority=5;A.unstable_ImmediatePriority=1;A.unstable_LowPriority=4;A.unstable_NormalPriority=3;A.unstable_Profiling=null;A.unstable_UserBlockingPriority=2;A.unstable_cancelCallback=function(e){e.callback=null};A.unstable_continueExecution=function(){_t||wr||(_t=!0,Ki(Xi))};A.unstable_forceFrameRate=function(e){0>e||125<e?console.error("forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported"):zs=0<e?Math.floor(1e3/e):5};A.unstable_getCurrentPriorityLevel=function(){return ee};A.unstable_getFirstCallbackNode=function(){return Le(je)};A.unstable_next=function(e){switch(ee){case 1:case 2:case 3:var t=3;break;default:t=ee}var n=ee;ee=t;try{return e()}finally{ee=n}};A.unstable_pauseExecution=function(){};A.unstable_requestPaint=function(){};A.unstable_runWithPriority=function(e,t){switch(e){case 1:case 2:case 3:case 4:case 5:break;default:e=3}var n=ee;ee=e;try{return t()}finally{ee=n}};A.unstable_scheduleCallback=function(e,t,n){var r=A.unstable_now();switch(typeof n=="object"&&n!==null?(n=n.delay,n=typeof n=="number"&&0<n?r+n:r):n=r,e){case 1:var i=-1;break;case 2:i=250;break;case 5:i=1073741823;break;case 4:i=1e4;break;default:i=5e3}return i=n+i,e={id:md++,callback:t,priorityLevel:e,startTime:n,expirationTime:i,sortIndex:-1},n>r?(e.sortIndex=n,bi(rt,e),Le(je)===null&&e===Le(rt)&&(Sn?(Fs(En),En=-1):Sn=!0,Zi(Gi,n-r))):(e.sortIndex=i,bi(je,e),_t||wr||(_t=!0,Ki(Xi))),e};A.unstable_shouldYield=Ls;A.unstable_wrapCallback=function(e){var t=ee;return function(){var n=ee;ee=t;try{return e.apply(this,arguments)}finally{ee=n}}}});var Ms=$e((Af,Ps)=>{"use strict";Ps.exports=Ts()});var Oc=$e(ke=>{"use strict";var gd=gr(),xe=Ms();function k(e){for(var t="https://reactjs.org/docs/error-decoder.html?invariant="+e,n=1;n<arguments.length;n++)t+="&args[]="+encodeURIComponent(arguments[n]);return"Minified React error #"+e+"; visit "+t+" for the full message or use the non-minified dev environment for full errors and additional helpful warnings."}var Ia=new Set,Qn={};function jt(e,t){an(e,t),an(e+"Capture",t)}function an(e,t){for(Qn[e]=t,e=0;e<t.length;e++)Ia.add(t[e])}var Ke=!(typeof window>"u"||typeof window.document>"u"||typeof window.document.createElement>"u"),wl=Object.prototype.hasOwnProperty,yd=/^[:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD][:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\-.0-9\u00B7\u0300-\u036F\u203F-\u2040]*$/,Ds={},As={};function vd(e){return wl.call(As,e)?!0:wl.call(Ds,e)?!1:yd.test(e)?As[e]=!0:(Ds[e]=!0,!1)}function xd(e,t,n,r){if(n!==null&&n.type===0)return!1;switch(typeof t){case"function":case"symbol":return!0;case"boolean":return r?!1:n!==null?!n.acceptsBooleans:(e=e.toLowerCase().slice(0,5),e!=="data-"&&e!=="aria-");default:return!1}}function wd(e,t,n,r){if(t===null||typeof t>"u"||xd(e,t,n,r))return!0;if(r)return!1;if(n!==null)switch(n.type){case 3:return!t;case 4:return t===!1;case 5:return isNaN(t);case 6:return isNaN(t)||1>t}return!1}function ae(e,t,n,r,i,l,o){this.acceptsBooleans=t===2||t===3||t===4,this.attributeName=r,this.attributeNamespace=i,this.mustUseProperty=n,this.propertyName=e,this.type=t,this.sanitizeURL=l,this.removeEmptyString=o}var q={};"children dangerouslySetInnerHTML defaultValue defaultChecked innerHTML suppressContentEditableWarning suppressHydrationWarning style".split(" ").forEach(function(e){q[e]=new ae(e,0,!1,e,null,!1,!1)});[["acceptCharset","accept-charset"],["className","class"],["htmlFor","for"],["httpEquiv","http-equiv"]].forEach(function(e){var t=e[0];q[t]=new ae(t,1,!1,e[1],null,!1,!1)});["contentEditable","draggable","spellCheck","value"].forEach(function(e){q[e]=new ae(e,2,!1,e.toLowerCase(),null,!1,!1)});["autoReverse","externalResourcesRequired","focusable","preserveAlpha"].forEach(function(e){q[e]=new ae(e,2,!1,e,null,!1,!1)});"allowFullScreen async autoFocus autoPlay controls default defer disabled disablePictureInPicture disableRemotePlayback formNoValidate hidden loop noModule noValidate open playsInline readOnly required reversed scoped seamless itemScope".split(" ").forEach(function(e){q[e]=new ae(e,3,!1,e.toLowerCase(),null,!1,!1)});["checked","multiple","muted","selected"].forEach(function(e){q[e]=new ae(e,3,!0,e,null,!1,!1)});["capture","download"].forEach(function(e){q[e]=new ae(e,4,!1,e,null,!1,!1)});["cols","rows","size","span"].forEach(function(e){q[e]=new ae(e,6,!1,e,null,!1,!1)});["rowSpan","start"].forEach(function(e){q[e]=new ae(e,5,!1,e.toLowerCase(),null,!1,!1)});var fo=/[\-:]([a-z])/g;function ho(e){return e[1].toUpperCase()}"accent-height alignment-baseline arabic-form baseline-shift cap-height clip-path clip-rule color-interpolation color-interpolation-filters color-profile color-rendering dominant-baseline enable-background fill-opacity fill-rule flood-color flood-opacity font-family font-size font-size-adjust font-stretch font-style font-variant font-weight glyph-name glyph-orientation-horizontal glyph-orientation-vertical horiz-adv-x horiz-origin-x image-rendering letter-spacing lighting-color marker-end marker-mid marker-start overline-position overline-thickness paint-order panose-1 pointer-events rendering-intent shape-rendering stop-color stop-opacity strikethrough-position strikethrough-thickness stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width text-anchor text-decoration text-rendering underline-position underline-thickness unicode-bidi unicode-range units-per-em v-alphabetic v-hanging v-ideographic v-mathematical vector-effect vert-adv-y vert-origin-x vert-origin-y word-spacing writing-mode xmlns:xlink x-height".split(" ").forEach(function(e){var t=e.replace(fo,ho);q[t]=new ae(t,1,!1,e,null,!1,!1)});"xlink:actuate xlink:arcrole xlink:role xlink:show xlink:title xlink:type".split(" ").forEach(function(e){var t=e.replace(fo,ho);q[t]=new ae(t,1,!1,e,"http://www.w3.org/1999/xlink",!1,!1)});["xml:base","xml:lang","xml:space"].forEach(function(e){var t=e.replace(fo,ho);q[t]=new ae(t,1,!1,e,"http://www.w3.org/XML/1998/namespace",!1,!1)});["tabIndex","crossOrigin"].forEach(function(e){q[e]=new ae(e,1,!1,e.toLowerCase(),null,!1,!1)});q.xlinkHref=new ae("xlinkHref",1,!1,"xlink:href","http://www.w3.org/1999/xlink",!0,!1);["src","href","action","formAction"].forEach(function(e){q[e]=new ae(e,1,!1,e.toLowerCase(),null,!0,!0)});function mo(e,t,n,r){var i=q.hasOwnProperty(t)?q[t]:null;(i!==null?i.type!==0:r||!(2<t.length)||t[0]!=="o"&&t[0]!=="O"||t[1]!=="n"&&t[1]!=="N")&&(wd(t,n,i,r)&&(n=null),r||i===null?vd(t)&&(n===null?e.removeAttribute(t):e.setAttribute(t,""+n)):i.mustUseProperty?e[i.propertyName]=n===null?i.type===3?!1:"":n:(t=i.attributeName,r=i.attributeNamespace,n===null?e.removeAttribute(t):(i=i.type,n=i===3||i===4&&n===!0?"":""+n,r?e.setAttributeNS(r,t,n):e.setAttribute(t,n))))}var et=gd.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED,Sr=Symbol.for("react.element"),Wt=Symbol.for("react.portal"),$t=Symbol.for("react.fragment"),go=Symbol.for("react.strict_mode"),kl=Symbol.for("react.profiler"),Ua=Symbol.for("react.provider"),Va=Symbol.for("react.context"),yo=Symbol.for("react.forward_ref"),Sl=Symbol.for("react.suspense"),El=Symbol.for("react.suspense_list"),vo=Symbol.for("react.memo"),lt=Symbol.for("react.lazy");Symbol.for("react.scope");Symbol.for("react.debug_trace_mode");var Ha=Symbol.for("react.offscreen");Symbol.for("react.legacy_hidden");Symbol.for("react.cache");Symbol.for("react.tracing_marker");var Rs=Symbol.iterator;function _n(e){return e===null||typeof e!="object"?null:(e=Rs&&e[Rs]||e["@@iterator"],typeof e=="function"?e:null)}var H=Object.assign,Ji;function Mn(e){if(Ji===void 0)try{throw Error()}catch(n){var t=n.stack.trim().match(/\n( *(at )?)/);Ji=t&&t[1]||""}return`
`+Ji+e}var qi=!1;function el(e,t){if(!e||qi)return"";qi=!0;var n=Error.prepareStackTrace;Error.prepareStackTrace=void 0;try{if(t)if(t=function(){throw Error()},Object.defineProperty(t.prototype,"props",{set:function(){throw Error()}}),typeof Reflect=="object"&&Reflect.construct){try{Reflect.construct(t,[])}catch(d){var r=d}Reflect.construct(e,[],t)}else{try{t.call()}catch(d){r=d}e.call(t.prototype)}else{try{throw Error()}catch(d){r=d}e()}}catch(d){if(d&&r&&typeof d.stack=="string"){for(var i=d.stack.split(`
`),l=r.stack.split(`
`),o=i.length-1,s=l.length-1;1<=o&&0<=s&&i[o]!==l[s];)s--;for(;1<=o&&0<=s;o--,s--)if(i[o]!==l[s]){if(o!==1||s!==1)do if(o--,s--,0>s||i[o]!==l[s]){var a=`
`+i[o].replace(" at new "," at ");return e.displayName&&a.includes("<anonymous>")&&(a=a.replace("<anonymous>",e.displayName)),a}while(1<=o&&0<=s);break}}}finally{qi=!1,Error.prepareStackTrace=n}return(e=e?e.displayName||e.name:"")?Mn(e):""}function kd(e){switch(e.tag){case 5:return Mn(e.type);case 16:return Mn("Lazy");case 13:return Mn("Suspense");case 19:return Mn("SuspenseList");case 0:case 2:case 15:return e=el(e.type,!1),e;case 11:return e=el(e.type.render,!1),e;case 1:return e=el(e.type,!0),e;default:return""}}function _l(e){if(e==null)return null;if(typeof e=="function")return e.displayName||e.name||null;if(typeof e=="string")return e;switch(e){case $t:return"Fragment";case Wt:return"Portal";case kl:return"Profiler";case go:return"StrictMode";case Sl:return"Suspense";case El:return"SuspenseList"}if(typeof e=="object")switch(e.$$typeof){case Va:return(e.displayName||"Context")+".Consumer";case Ua:return(e._context.displayName||"Context")+".Provider";case yo:var t=e.render;return e=e.displayName,e||(e=t.displayName||t.name||"",e=e!==""?"ForwardRef("+e+")":"ForwardRef"),e;case vo:return t=e.displayName||null,t!==null?t:_l(e.type)||"Memo";case lt:t=e._payload,e=e._init;try{return _l(e(t))}catch{}}return null}function Sd(e){var t=e.type;switch(e.tag){case 24:return"Cache";case 9:return(t.displayName||"Context")+".Consumer";case 10:return(t._context.displayName||"Context")+".Provider";case 18:return"DehydratedFragment";case 11:return e=t.render,e=e.displayName||e.name||"",t.displayName||(e!==""?"ForwardRef("+e+")":"ForwardRef");case 7:return"Fragment";case 5:return t;case 4:return"Portal";case 3:return"Root";case 6:return"Text";case 16:return _l(t);case 8:return t===go?"StrictMode":"Mode";case 22:return"Offscreen";case 12:return"Profiler";case 21:return"Scope";case 13:return"Suspense";case 19:return"SuspenseList";case 25:return"TracingMarker";case 1:case 0:case 17:case 2:case 14:case 15:if(typeof t=="function")return t.displayName||t.name||null;if(typeof t=="string")return t}return null}function xt(e){switch(typeof e){case"boolean":case"number":case"string":case"undefined":return e;case"object":return e;default:return""}}function Wa(e){var t=e.type;return(e=e.nodeName)&&e.toLowerCase()==="input"&&(t==="checkbox"||t==="radio")}function Ed(e){var t=Wa(e)?"checked":"value",n=Object.getOwnPropertyDescriptor(e.constructor.prototype,t),r=""+e[t];if(!e.hasOwnProperty(t)&&typeof n<"u"&&typeof n.get=="function"&&typeof n.set=="function"){var i=n.get,l=n.set;return Object.defineProperty(e,t,{configurable:!0,get:function(){return i.call(this)},set:function(o){r=""+o,l.call(this,o)}}),Object.defineProperty(e,t,{enumerable:n.enumerable}),{getValue:function(){return r},setValue:function(o){r=""+o},stopTracking:function(){e._valueTracker=null,delete e[t]}}}}function Er(e){e._valueTracker||(e._valueTracker=Ed(e))}function $a(e){if(!e)return!1;var t=e._valueTracker;if(!t)return!0;var n=t.getValue(),r="";return e&&(r=Wa(e)?e.checked?"true":"false":e.value),e=r,e!==n?(t.setValue(e),!0):!1}function Zr(e){if(e=e||(typeof document<"u"?document:void 0),typeof e>"u")return null;try{return e.activeElement||e.body}catch{return e.body}}function Cl(e,t){var n=t.checked;return H({},t,{defaultChecked:void 0,defaultValue:void 0,value:void 0,checked:n??e._wrapperState.initialChecked})}function Os(e,t){var n=t.defaultValue==null?"":t.defaultValue,r=t.checked!=null?t.checked:t.defaultChecked;n=xt(t.value!=null?t.value:n),e._wrapperState={initialChecked:r,initialValue:n,controlled:t.type==="checkbox"||t.type==="radio"?t.checked!=null:t.value!=null}}function Qa(e,t){t=t.checked,t!=null&&mo(e,"checked",t,!1)}function Fl(e,t){Qa(e,t);var n=xt(t.value),r=t.type;if(n!=null)r==="number"?(n===0&&e.value===""||e.value!=n)&&(e.value=""+n):e.value!==""+n&&(e.value=""+n);else if(r==="submit"||r==="reset"){e.removeAttribute("value");return}t.hasOwnProperty("value")?zl(e,t.type,n):t.hasOwnProperty("defaultValue")&&zl(e,t.type,xt(t.defaultValue)),t.checked==null&&t.defaultChecked!=null&&(e.defaultChecked=!!t.defaultChecked)}function js(e,t,n){if(t.hasOwnProperty("value")||t.hasOwnProperty("defaultValue")){var r=t.type;if(!(r!=="submit"&&r!=="reset"||t.value!==void 0&&t.value!==null))return;t=""+e._wrapperState.initialValue,n||t===e.value||(e.value=t),e.defaultValue=t}n=e.name,n!==""&&(e.name=""),e.defaultChecked=!!e._wrapperState.initialChecked,n!==""&&(e.name=n)}function zl(e,t,n){(t!=="number"||Zr(e.ownerDocument)!==e)&&(n==null?e.defaultValue=""+e._wrapperState.initialValue:e.defaultValue!==""+n&&(e.defaultValue=""+n))}var Dn=Array.isArray;function tn(e,t,n,r){if(e=e.options,t){t={};for(var i=0;i<n.length;i++)t["$"+n[i]]=!0;for(n=0;n<e.length;n++)i=t.hasOwnProperty("$"+e[n].value),e[n].selected!==i&&(e[n].selected=i),i&&r&&(e[n].defaultSelected=!0)}else{for(n=""+xt(n),t=null,i=0;i<e.length;i++){if(e[i].value===n){e[i].selected=!0,r&&(e[i].defaultSelected=!0);return}t!==null||e[i].disabled||(t=e[i])}t!==null&&(t.selected=!0)}}function Nl(e,t){if(t.dangerouslySetInnerHTML!=null)throw Error(k(91));return H({},t,{value:void 0,defaultValue:void 0,children:""+e._wrapperState.initialValue})}function Bs(e,t){var n=t.value;if(n==null){if(n=t.children,t=t.defaultValue,n!=null){if(t!=null)throw Error(k(92));if(Dn(n)){if(1<n.length)throw Error(k(93));n=n[0]}t=n}t==null&&(t=""),n=t}e._wrapperState={initialValue:xt(n)}}function ba(e,t){var n=xt(t.value),r=xt(t.defaultValue);n!=null&&(n=""+n,n!==e.value&&(e.value=n),t.defaultValue==null&&e.defaultValue!==n&&(e.defaultValue=n)),r!=null&&(e.defaultValue=""+r)}function Is(e){var t=e.textContent;t===e._wrapperState.initialValue&&t!==""&&t!==null&&(e.value=t)}function Ya(e){switch(e){case"svg":return"http://www.w3.org/2000/svg";case"math":return"http://www.w3.org/1998/Math/MathML";default:return"http://www.w3.org/1999/xhtml"}}function Ll(e,t){return e==null||e==="http://www.w3.org/1999/xhtml"?Ya(t):e==="http://www.w3.org/2000/svg"&&t==="foreignObject"?"http://www.w3.org/1999/xhtml":e}var _r,Ga=function(e){return typeof MSApp<"u"&&MSApp.execUnsafeLocalFunction?function(t,n,r,i){MSApp.execUnsafeLocalFunction(function(){return e(t,n,r,i)})}:e}(function(e,t){if(e.namespaceURI!=="http://www.w3.org/2000/svg"||"innerHTML"in e)e.innerHTML=t;else{for(_r=_r||document.createElement("div"),_r.innerHTML="<svg>"+t.valueOf().toString()+"</svg>",t=_r.firstChild;e.firstChild;)e.removeChild(e.firstChild);for(;t.firstChild;)e.appendChild(t.firstChild)}});function bn(e,t){if(t){var n=e.firstChild;if(n&&n===e.lastChild&&n.nodeType===3){n.nodeValue=t;return}}e.textContent=t}var On={animationIterationCount:!0,aspectRatio:!0,borderImageOutset:!0,borderImageSlice:!0,borderImageWidth:!0,boxFlex:!0,boxFlexGroup:!0,boxOrdinalGroup:!0,columnCount:!0,columns:!0,flex:!0,flexGrow:!0,flexPositive:!0,flexShrink:!0,flexNegative:!0,flexOrder:!0,gridArea:!0,gridRow:!0,gridRowEnd:!0,gridRowSpan:!0,gridRowStart:!0,gridColumn:!0,gridColumnEnd:!0,gridColumnSpan:!0,gridColumnStart:!0,fontWeight:!0,lineClamp:!0,lineHeight:!0,opacity:!0,order:!0,orphans:!0,tabSize:!0,widows:!0,zIndex:!0,zoom:!0,fillOpacity:!0,floodOpacity:!0,stopOpacity:!0,strokeDasharray:!0,strokeDashoffset:!0,strokeMiterlimit:!0,strokeOpacity:!0,strokeWidth:!0},_d=["Webkit","ms","Moz","O"];Object.keys(On).forEach(function(e){_d.forEach(function(t){t=t+e.charAt(0).toUpperCase()+e.substring(1),On[t]=On[e]})});function Xa(e,t,n){return t==null||typeof t=="boolean"||t===""?"":n||typeof t!="number"||t===0||On.hasOwnProperty(e)&&On[e]?(""+t).trim():t+"px"}function Ka(e,t){e=e.style;for(var n in t)if(t.hasOwnProperty(n)){var r=n.indexOf("--")===0,i=Xa(n,t[n],r);n==="float"&&(n="cssFloat"),r?e.setProperty(n,i):e[n]=i}}var Cd=H({menuitem:!0},{area:!0,base:!0,br:!0,col:!0,embed:!0,hr:!0,img:!0,input:!0,keygen:!0,link:!0,meta:!0,param:!0,source:!0,track:!0,wbr:!0});function Tl(e,t){if(t){if(Cd[e]&&(t.children!=null||t.dangerouslySetInnerHTML!=null))throw Error(k(137,e));if(t.dangerouslySetInnerHTML!=null){if(t.children!=null)throw Error(k(60));if(typeof t.dangerouslySetInnerHTML!="object"||!("__html"in t.dangerouslySetInnerHTML))throw Error(k(61))}if(t.style!=null&&typeof t.style!="object")throw Error(k(62))}}function Pl(e,t){if(e.indexOf("-")===-1)return typeof t.is=="string";switch(e){case"annotation-xml":case"color-profile":case"font-face":case"font-face-src":case"font-face-uri":case"font-face-format":case"font-face-name":case"missing-glyph":return!1;default:return!0}}var Ml=null;function xo(e){return e=e.target||e.srcElement||window,e.correspondingUseElement&&(e=e.correspondingUseElement),e.nodeType===3?e.parentNode:e}var Dl=null,nn=null,rn=null;function Us(e){if(e=cr(e)){if(typeof Dl!="function")throw Error(k(280));var t=e.stateNode;t&&(t=Ci(t),Dl(e.stateNode,e.type,t))}}function Za(e){nn?rn?rn.push(e):rn=[e]:nn=e}function Ja(){if(nn){var e=nn,t=rn;if(rn=nn=null,Us(e),t)for(e=0;e<t.length;e++)Us(t[e])}}function qa(e,t){return e(t)}function eu(){}var tl=!1;function tu(e,t,n){if(tl)return e(t,n);tl=!0;try{return qa(e,t,n)}finally{tl=!1,(nn!==null||rn!==null)&&(eu(),Ja())}}function Yn(e,t){var n=e.stateNode;if(n===null)return null;var r=Ci(n);if(r===null)return null;n=r[t];e:switch(t){case"onClick":case"onClickCapture":case"onDoubleClick":case"onDoubleClickCapture":case"onMouseDown":case"onMouseDownCapture":case"onMouseMove":case"onMouseMoveCapture":case"onMouseUp":case"onMouseUpCapture":case"onMouseEnter":(r=!r.disabled)||(e=e.type,r=!(e==="button"||e==="input"||e==="select"||e==="textarea")),e=!r;break e;default:e=!1}if(e)return null;if(n&&typeof n!="function")throw Error(k(231,t,typeof n));return n}var Al=!1;if(Ke)try{Vt={},Object.defineProperty(Vt,"passive",{get:function(){Al=!0}}),window.addEventListener("test",Vt,Vt),window.removeEventListener("test",Vt,Vt)}catch{Al=!1}var Vt;function Fd(e,t,n,r,i,l,o,s,a){var d=Array.prototype.slice.call(arguments,3);try{t.apply(n,d)}catch(g){this.onError(g)}}var jn=!1,Jr=null,qr=!1,Rl=null,zd={onError:function(e){jn=!0,Jr=e}};function Nd(e,t,n,r,i,l,o,s,a){jn=!1,Jr=null,Fd.apply(zd,arguments)}function Ld(e,t,n,r,i,l,o,s,a){if(Nd.apply(this,arguments),jn){if(jn){var d=Jr;jn=!1,Jr=null}else throw Error(k(198));qr||(qr=!0,Rl=d)}}function Bt(e){var t=e,n=e;if(e.alternate)for(;t.return;)t=t.return;else{e=t;do t=e,t.flags&4098&&(n=t.return),e=t.return;while(e)}return t.tag===3?n:null}function nu(e){if(e.tag===13){var t=e.memoizedState;if(t===null&&(e=e.alternate,e!==null&&(t=e.memoizedState)),t!==null)return t.dehydrated}return null}function Vs(e){if(Bt(e)!==e)throw Error(k(188))}function Td(e){var t=e.alternate;if(!t){if(t=Bt(e),t===null)throw Error(k(188));return t!==e?null:e}for(var n=e,r=t;;){var i=n.return;if(i===null)break;var l=i.alternate;if(l===null){if(r=i.return,r!==null){n=r;continue}break}if(i.child===l.child){for(l=i.child;l;){if(l===n)return Vs(i),e;if(l===r)return Vs(i),t;l=l.sibling}throw Error(k(188))}if(n.return!==r.return)n=i,r=l;else{for(var o=!1,s=i.child;s;){if(s===n){o=!0,n=i,r=l;break}if(s===r){o=!0,r=i,n=l;break}s=s.sibling}if(!o){for(s=l.child;s;){if(s===n){o=!0,n=l,r=i;break}if(s===r){o=!0,r=l,n=i;break}s=s.sibling}if(!o)throw Error(k(189))}}if(n.alternate!==r)throw Error(k(190))}if(n.tag!==3)throw Error(k(188));return n.stateNode.current===n?e:t}function ru(e){return e=Td(e),e!==null?iu(e):null}function iu(e){if(e.tag===5||e.tag===6)return e;for(e=e.child;e!==null;){var t=iu(e);if(t!==null)return t;e=e.sibling}return null}var lu=xe.unstable_scheduleCallback,Hs=xe.unstable_cancelCallback,Pd=xe.unstable_shouldYield,Md=xe.unstable_requestPaint,Q=xe.unstable_now,Dd=xe.unstable_getCurrentPriorityLevel,wo=xe.unstable_ImmediatePriority,ou=xe.unstable_UserBlockingPriority,ei=xe.unstable_NormalPriority,Ad=xe.unstable_LowPriority,su=xe.unstable_IdlePriority,ki=null,Ve=null;function Rd(e){if(Ve&&typeof Ve.onCommitFiberRoot=="function")try{Ve.onCommitFiberRoot(ki,e,void 0,(e.current.flags&128)===128)}catch{}}var Ae=Math.clz32?Math.clz32:Bd,Od=Math.log,jd=Math.LN2;function Bd(e){return e>>>=0,e===0?32:31-(Od(e)/jd|0)|0}var Cr=64,Fr=4194304;function An(e){switch(e&-e){case 1:return 1;case 2:return 2;case 4:return 4;case 8:return 8;case 16:return 16;case 32:return 32;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return e&4194240;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return e&130023424;case 134217728:return 134217728;case 268435456:return 268435456;case 536870912:return 536870912;case 1073741824:return 1073741824;default:return e}}function ti(e,t){var n=e.pendingLanes;if(n===0)return 0;var r=0,i=e.suspendedLanes,l=e.pingedLanes,o=n&268435455;if(o!==0){var s=o&~i;s!==0?r=An(s):(l&=o,l!==0&&(r=An(l)))}else o=n&~i,o!==0?r=An(o):l!==0&&(r=An(l));if(r===0)return 0;if(t!==0&&t!==r&&!(t&i)&&(i=r&-r,l=t&-t,i>=l||i===16&&(l&4194240)!==0))return t;if(r&4&&(r|=n&16),t=e.entangledLanes,t!==0)for(e=e.entanglements,t&=r;0<t;)n=31-Ae(t),i=1<<n,r|=e[n],t&=~i;return r}function Id(e,t){switch(e){case 1:case 2:case 4:return t+250;case 8:case 16:case 32:case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return t+5e3;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return-1;case 134217728:case 268435456:case 536870912:case 1073741824:return-1;default:return-1}}function Ud(e,t){for(var n=e.suspendedLanes,r=e.pingedLanes,i=e.expirationTimes,l=e.pendingLanes;0<l;){var o=31-Ae(l),s=1<<o,a=i[o];a===-1?(!(s&n)||s&r)&&(i[o]=Id(s,t)):a<=t&&(e.expiredLanes|=s),l&=~s}}function Ol(e){return e=e.pendingLanes&-1073741825,e!==0?e:e&1073741824?1073741824:0}function au(){var e=Cr;return Cr<<=1,!(Cr&4194240)&&(Cr=64),e}function nl(e){for(var t=[],n=0;31>n;n++)t.push(e);return t}function ar(e,t,n){e.pendingLanes|=t,t!==536870912&&(e.suspendedLanes=0,e.pingedLanes=0),e=e.eventTimes,t=31-Ae(t),e[t]=n}function Vd(e,t){var n=e.pendingLanes&~t;e.pendingLanes=t,e.suspendedLanes=0,e.pingedLanes=0,e.expiredLanes&=t,e.mutableReadLanes&=t,e.entangledLanes&=t,t=e.entanglements;var r=e.eventTimes;for(e=e.expirationTimes;0<n;){var i=31-Ae(n),l=1<<i;t[i]=0,r[i]=-1,e[i]=-1,n&=~l}}function ko(e,t){var n=e.entangledLanes|=t;for(e=e.entanglements;n;){var r=31-Ae(n),i=1<<r;i&t|e[r]&t&&(e[r]|=t),n&=~i}}var D=0;function uu(e){return e&=-e,1<e?4<e?e&268435455?16:536870912:4:1}var cu,So,du,pu,fu,jl=!1,zr=[],dt=null,pt=null,ft=null,Gn=new Map,Xn=new Map,st=[],Hd="mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset submit".split(" ");function Ws(e,t){switch(e){case"focusin":case"focusout":dt=null;break;case"dragenter":case"dragleave":pt=null;break;case"mouseover":case"mouseout":ft=null;break;case"pointerover":case"pointerout":Gn.delete(t.pointerId);break;case"gotpointercapture":case"lostpointercapture":Xn.delete(t.pointerId)}}function Cn(e,t,n,r,i,l){return e===null||e.nativeEvent!==l?(e={blockedOn:t,domEventName:n,eventSystemFlags:r,nativeEvent:l,targetContainers:[i]},t!==null&&(t=cr(t),t!==null&&So(t)),e):(e.eventSystemFlags|=r,t=e.targetContainers,i!==null&&t.indexOf(i)===-1&&t.push(i),e)}function Wd(e,t,n,r,i){switch(t){case"focusin":return dt=Cn(dt,e,t,n,r,i),!0;case"dragenter":return pt=Cn(pt,e,t,n,r,i),!0;case"mouseover":return ft=Cn(ft,e,t,n,r,i),!0;case"pointerover":var l=i.pointerId;return Gn.set(l,Cn(Gn.get(l)||null,e,t,n,r,i)),!0;case"gotpointercapture":return l=i.pointerId,Xn.set(l,Cn(Xn.get(l)||null,e,t,n,r,i)),!0}return!1}function hu(e){var t=zt(e.target);if(t!==null){var n=Bt(t);if(n!==null){if(t=n.tag,t===13){if(t=nu(n),t!==null){e.blockedOn=t,fu(e.priority,function(){du(n)});return}}else if(t===3&&n.stateNode.current.memoizedState.isDehydrated){e.blockedOn=n.tag===3?n.stateNode.containerInfo:null;return}}}e.blockedOn=null}function Vr(e){if(e.blockedOn!==null)return!1;for(var t=e.targetContainers;0<t.length;){var n=Bl(e.domEventName,e.eventSystemFlags,t[0],e.nativeEvent);if(n===null){n=e.nativeEvent;var r=new n.constructor(n.type,n);Ml=r,n.target.dispatchEvent(r),Ml=null}else return t=cr(n),t!==null&&So(t),e.blockedOn=n,!1;t.shift()}return!0}function $s(e,t,n){Vr(e)&&n.delete(t)}function $d(){jl=!1,dt!==null&&Vr(dt)&&(dt=null),pt!==null&&Vr(pt)&&(pt=null),ft!==null&&Vr(ft)&&(ft=null),Gn.forEach($s),Xn.forEach($s)}function Fn(e,t){e.blockedOn===t&&(e.blockedOn=null,jl||(jl=!0,xe.unstable_scheduleCallback(xe.unstable_NormalPriority,$d)))}function Kn(e){function t(i){return Fn(i,e)}if(0<zr.length){Fn(zr[0],e);for(var n=1;n<zr.length;n++){var r=zr[n];r.blockedOn===e&&(r.blockedOn=null)}}for(dt!==null&&Fn(dt,e),pt!==null&&Fn(pt,e),ft!==null&&Fn(ft,e),Gn.forEach(t),Xn.forEach(t),n=0;n<st.length;n++)r=st[n],r.blockedOn===e&&(r.blockedOn=null);for(;0<st.length&&(n=st[0],n.blockedOn===null);)hu(n),n.blockedOn===null&&st.shift()}var ln=et.ReactCurrentBatchConfig,ni=!0;function Qd(e,t,n,r){var i=D,l=ln.transition;ln.transition=null;try{D=1,Eo(e,t,n,r)}finally{D=i,ln.transition=l}}function bd(e,t,n,r){var i=D,l=ln.transition;ln.transition=null;try{D=4,Eo(e,t,n,r)}finally{D=i,ln.transition=l}}function Eo(e,t,n,r){if(ni){var i=Bl(e,t,n,r);if(i===null)ul(e,t,r,ri,n),Ws(e,r);else if(Wd(i,e,t,n,r))r.stopPropagation();else if(Ws(e,r),t&4&&-1<Hd.indexOf(e)){for(;i!==null;){var l=cr(i);if(l!==null&&cu(l),l=Bl(e,t,n,r),l===null&&ul(e,t,r,ri,n),l===i)break;i=l}i!==null&&r.stopPropagation()}else ul(e,t,r,null,n)}}var ri=null;function Bl(e,t,n,r){if(ri=null,e=xo(r),e=zt(e),e!==null)if(t=Bt(e),t===null)e=null;else if(n=t.tag,n===13){if(e=nu(t),e!==null)return e;e=null}else if(n===3){if(t.stateNode.current.memoizedState.isDehydrated)return t.tag===3?t.stateNode.containerInfo:null;e=null}else t!==e&&(e=null);return ri=e,null}function mu(e){switch(e){case"cancel":case"click":case"close":case"contextmenu":case"copy":case"cut":case"auxclick":case"dblclick":case"dragend":case"dragstart":case"drop":case"focusin":case"focusout":case"input":case"invalid":case"keydown":case"keypress":case"keyup":case"mousedown":case"mouseup":case"paste":case"pause":case"play":case"pointercancel":case"pointerdown":case"pointerup":case"ratechange":case"reset":case"resize":case"seeked":case"submit":case"touchcancel":case"touchend":case"touchstart":case"volumechange":case"change":case"selectionchange":case"textInput":case"compositionstart":case"compositionend":case"compositionupdate":case"beforeblur":case"afterblur":case"beforeinput":case"blur":case"fullscreenchange":case"focus":case"hashchange":case"popstate":case"select":case"selectstart":return 1;case"drag":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"mousemove":case"mouseout":case"mouseover":case"pointermove":case"pointerout":case"pointerover":case"scroll":case"toggle":case"touchmove":case"wheel":case"mouseenter":case"mouseleave":case"pointerenter":case"pointerleave":return 4;case"message":switch(Dd()){case wo:return 1;case ou:return 4;case ei:case Ad:return 16;case su:return 536870912;default:return 16}default:return 16}}var ut=null,_o=null,Hr=null;function gu(){if(Hr)return Hr;var e,t=_o,n=t.length,r,i="value"in ut?ut.value:ut.textContent,l=i.length;for(e=0;e<n&&t[e]===i[e];e++);var o=n-e;for(r=1;r<=o&&t[n-r]===i[l-r];r++);return Hr=i.slice(e,1<r?1-r:void 0)}function Wr(e){var t=e.keyCode;return"charCode"in e?(e=e.charCode,e===0&&t===13&&(e=13)):e=t,e===10&&(e=13),32<=e||e===13?e:0}function Nr(){return!0}function Qs(){return!1}function we(e){function t(n,r,i,l,o){this._reactName=n,this._targetInst=i,this.type=r,this.nativeEvent=l,this.target=o,this.currentTarget=null;for(var s in e)e.hasOwnProperty(s)&&(n=e[s],this[s]=n?n(l):l[s]);return this.isDefaultPrevented=(l.defaultPrevented!=null?l.defaultPrevented:l.returnValue===!1)?Nr:Qs,this.isPropagationStopped=Qs,this}return H(t.prototype,{preventDefault:function(){this.defaultPrevented=!0;var n=this.nativeEvent;n&&(n.preventDefault?n.preventDefault():typeof n.returnValue!="unknown"&&(n.returnValue=!1),this.isDefaultPrevented=Nr)},stopPropagation:function(){var n=this.nativeEvent;n&&(n.stopPropagation?n.stopPropagation():typeof n.cancelBubble!="unknown"&&(n.cancelBubble=!0),this.isPropagationStopped=Nr)},persist:function(){},isPersistent:Nr}),t}var mn={eventPhase:0,bubbles:0,cancelable:0,timeStamp:function(e){return e.timeStamp||Date.now()},defaultPrevented:0,isTrusted:0},Co=we(mn),ur=H({},mn,{view:0,detail:0}),Yd=we(ur),rl,il,zn,Si=H({},ur,{screenX:0,screenY:0,clientX:0,clientY:0,pageX:0,pageY:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,getModifierState:Fo,button:0,buttons:0,relatedTarget:function(e){return e.relatedTarget===void 0?e.fromElement===e.srcElement?e.toElement:e.fromElement:e.relatedTarget},movementX:function(e){return"movementX"in e?e.movementX:(e!==zn&&(zn&&e.type==="mousemove"?(rl=e.screenX-zn.screenX,il=e.screenY-zn.screenY):il=rl=0,zn=e),rl)},movementY:function(e){return"movementY"in e?e.movementY:il}}),bs=we(Si),Gd=H({},Si,{dataTransfer:0}),Xd=we(Gd),Kd=H({},ur,{relatedTarget:0}),ll=we(Kd),Zd=H({},mn,{animationName:0,elapsedTime:0,pseudoElement:0}),Jd=we(Zd),qd=H({},mn,{clipboardData:function(e){return"clipboardData"in e?e.clipboardData:window.clipboardData}}),ep=we(qd),tp=H({},mn,{data:0}),Ys=we(tp),np={Esc:"Escape",Spacebar:" ",Left:"ArrowLeft",Up:"ArrowUp",Right:"ArrowRight",Down:"ArrowDown",Del:"Delete",Win:"OS",Menu:"ContextMenu",Apps:"ContextMenu",Scroll:"ScrollLock",MozPrintableKey:"Unidentified"},rp={8:"Backspace",9:"Tab",12:"Clear",13:"Enter",16:"Shift",17:"Control",18:"Alt",19:"Pause",20:"CapsLock",27:"Escape",32:" ",33:"PageUp",34:"PageDown",35:"End",36:"Home",37:"ArrowLeft",38:"ArrowUp",39:"ArrowRight",40:"ArrowDown",45:"Insert",46:"Delete",112:"F1",113:"F2",114:"F3",115:"F4",116:"F5",117:"F6",118:"F7",119:"F8",120:"F9",121:"F10",122:"F11",123:"F12",144:"NumLock",145:"ScrollLock",224:"Meta"},ip={Alt:"altKey",Control:"ctrlKey",Meta:"metaKey",Shift:"shiftKey"};function lp(e){var t=this.nativeEvent;return t.getModifierState?t.getModifierState(e):(e=ip[e])?!!t[e]:!1}function Fo(){return lp}var op=H({},ur,{key:function(e){if(e.key){var t=np[e.key]||e.key;if(t!=="Unidentified")return t}return e.type==="keypress"?(e=Wr(e),e===13?"Enter":String.fromCharCode(e)):e.type==="keydown"||e.type==="keyup"?rp[e.keyCode]||"Unidentified":""},code:0,location:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,repeat:0,locale:0,getModifierState:Fo,charCode:function(e){return e.type==="keypress"?Wr(e):0},keyCode:function(e){return e.type==="keydown"||e.type==="keyup"?e.keyCode:0},which:function(e){return e.type==="keypress"?Wr(e):e.type==="keydown"||e.type==="keyup"?e.keyCode:0}}),sp=we(op),ap=H({},Si,{pointerId:0,width:0,height:0,pressure:0,tangentialPressure:0,tiltX:0,tiltY:0,twist:0,pointerType:0,isPrimary:0}),Gs=we(ap),up=H({},ur,{touches:0,targetTouches:0,changedTouches:0,altKey:0,metaKey:0,ctrlKey:0,shiftKey:0,getModifierState:Fo}),cp=we(up),dp=H({},mn,{propertyName:0,elapsedTime:0,pseudoElement:0}),pp=we(dp),fp=H({},Si,{deltaX:function(e){return"deltaX"in e?e.deltaX:"wheelDeltaX"in e?-e.wheelDeltaX:0},deltaY:function(e){return"deltaY"in e?e.deltaY:"wheelDeltaY"in e?-e.wheelDeltaY:"wheelDelta"in e?-e.wheelDelta:0},deltaZ:0,deltaMode:0}),hp=we(fp),mp=[9,13,27,32],zo=Ke&&"CompositionEvent"in window,Bn=null;Ke&&"documentMode"in document&&(Bn=document.documentMode);var gp=Ke&&"TextEvent"in window&&!Bn,yu=Ke&&(!zo||Bn&&8<Bn&&11>=Bn),Xs=" ",Ks=!1;function vu(e,t){switch(e){case"keyup":return mp.indexOf(t.keyCode)!==-1;case"keydown":return t.keyCode!==229;case"keypress":case"mousedown":case"focusout":return!0;default:return!1}}function xu(e){return e=e.detail,typeof e=="object"&&"data"in e?e.data:null}var Qt=!1;function yp(e,t){switch(e){case"compositionend":return xu(t);case"keypress":return t.which!==32?null:(Ks=!0,Xs);case"textInput":return e=t.data,e===Xs&&Ks?null:e;default:return null}}function vp(e,t){if(Qt)return e==="compositionend"||!zo&&vu(e,t)?(e=gu(),Hr=_o=ut=null,Qt=!1,e):null;switch(e){case"paste":return null;case"keypress":if(!(t.ctrlKey||t.altKey||t.metaKey)||t.ctrlKey&&t.altKey){if(t.char&&1<t.char.length)return t.char;if(t.which)return String.fromCharCode(t.which)}return null;case"compositionend":return yu&&t.locale!=="ko"?null:t.data;default:return null}}var xp={color:!0,date:!0,datetime:!0,"datetime-local":!0,email:!0,month:!0,number:!0,password:!0,range:!0,search:!0,tel:!0,text:!0,time:!0,url:!0,week:!0};function Zs(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t==="input"?!!xp[e.type]:t==="textarea"}function wu(e,t,n,r){Za(r),t=ii(t,"onChange"),0<t.length&&(n=new Co("onChange","change",null,n,r),e.push({event:n,listeners:t}))}var In=null,Zn=null;function wp(e){Pu(e,0)}function Ei(e){var t=Gt(e);if($a(t))return e}function kp(e,t){if(e==="change")return t}var ku=!1;Ke&&(Ke?(Tr="oninput"in document,Tr||(ol=document.createElement("div"),ol.setAttribute("oninput","return;"),Tr=typeof ol.oninput=="function"),Lr=Tr):Lr=!1,ku=Lr&&(!document.documentMode||9<document.documentMode));var Lr,Tr,ol;function Js(){In&&(In.detachEvent("onpropertychange",Su),Zn=In=null)}function Su(e){if(e.propertyName==="value"&&Ei(Zn)){var t=[];wu(t,Zn,e,xo(e)),tu(wp,t)}}function Sp(e,t,n){e==="focusin"?(Js(),In=t,Zn=n,In.attachEvent("onpropertychange",Su)):e==="focusout"&&Js()}function Ep(e){if(e==="selectionchange"||e==="keyup"||e==="keydown")return Ei(Zn)}function _p(e,t){if(e==="click")return Ei(t)}function Cp(e,t){if(e==="input"||e==="change")return Ei(t)}function Fp(e,t){return e===t&&(e!==0||1/e===1/t)||e!==e&&t!==t}var Oe=typeof Object.is=="function"?Object.is:Fp;function Jn(e,t){if(Oe(e,t))return!0;if(typeof e!="object"||e===null||typeof t!="object"||t===null)return!1;var n=Object.keys(e),r=Object.keys(t);if(n.length!==r.length)return!1;for(r=0;r<n.length;r++){var i=n[r];if(!wl.call(t,i)||!Oe(e[i],t[i]))return!1}return!0}function qs(e){for(;e&&e.firstChild;)e=e.firstChild;return e}function ea(e,t){var n=qs(e);e=0;for(var r;n;){if(n.nodeType===3){if(r=e+n.textContent.length,e<=t&&r>=t)return{node:n,offset:t-e};e=r}e:{for(;n;){if(n.nextSibling){n=n.nextSibling;break e}n=n.parentNode}n=void 0}n=qs(n)}}function Eu(e,t){return e&&t?e===t?!0:e&&e.nodeType===3?!1:t&&t.nodeType===3?Eu(e,t.parentNode):"contains"in e?e.contains(t):e.compareDocumentPosition?!!(e.compareDocumentPosition(t)&16):!1:!1}function _u(){for(var e=window,t=Zr();t instanceof e.HTMLIFrameElement;){try{var n=typeof t.contentWindow.location.href=="string"}catch{n=!1}if(n)e=t.contentWindow;else break;t=Zr(e.document)}return t}function No(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t&&(t==="input"&&(e.type==="text"||e.type==="search"||e.type==="tel"||e.type==="url"||e.type==="password")||t==="textarea"||e.contentEditable==="true")}function zp(e){var t=_u(),n=e.focusedElem,r=e.selectionRange;if(t!==n&&n&&n.ownerDocument&&Eu(n.ownerDocument.documentElement,n)){if(r!==null&&No(n)){if(t=r.start,e=r.end,e===void 0&&(e=t),"selectionStart"in n)n.selectionStart=t,n.selectionEnd=Math.min(e,n.value.length);else if(e=(t=n.ownerDocument||document)&&t.defaultView||window,e.getSelection){e=e.getSelection();var i=n.textContent.length,l=Math.min(r.start,i);r=r.end===void 0?l:Math.min(r.end,i),!e.extend&&l>r&&(i=r,r=l,l=i),i=ea(n,l);var o=ea(n,r);i&&o&&(e.rangeCount!==1||e.anchorNode!==i.node||e.anchorOffset!==i.offset||e.focusNode!==o.node||e.focusOffset!==o.offset)&&(t=t.createRange(),t.setStart(i.node,i.offset),e.removeAllRanges(),l>r?(e.addRange(t),e.extend(o.node,o.offset)):(t.setEnd(o.node,o.offset),e.addRange(t)))}}for(t=[],e=n;e=e.parentNode;)e.nodeType===1&&t.push({element:e,left:e.scrollLeft,top:e.scrollTop});for(typeof n.focus=="function"&&n.focus(),n=0;n<t.length;n++)e=t[n],e.element.scrollLeft=e.left,e.element.scrollTop=e.top}}var Np=Ke&&"documentMode"in document&&11>=document.documentMode,bt=null,Il=null,Un=null,Ul=!1;function ta(e,t,n){var r=n.window===n?n.document:n.nodeType===9?n:n.ownerDocument;Ul||bt==null||bt!==Zr(r)||(r=bt,"selectionStart"in r&&No(r)?r={start:r.selectionStart,end:r.selectionEnd}:(r=(r.ownerDocument&&r.ownerDocument.defaultView||window).getSelection(),r={anchorNode:r.anchorNode,anchorOffset:r.anchorOffset,focusNode:r.focusNode,focusOffset:r.focusOffset}),Un&&Jn(Un,r)||(Un=r,r=ii(Il,"onSelect"),0<r.length&&(t=new Co("onSelect","select",null,t,n),e.push({event:t,listeners:r}),t.target=bt)))}function Pr(e,t){var n={};return n[e.toLowerCase()]=t.toLowerCase(),n["Webkit"+e]="webkit"+t,n["Moz"+e]="moz"+t,n}var Yt={animationend:Pr("Animation","AnimationEnd"),animationiteration:Pr("Animation","AnimationIteration"),animationstart:Pr("Animation","AnimationStart"),transitionend:Pr("Transition","TransitionEnd")},sl={},Cu={};Ke&&(Cu=document.createElement("div").style,"AnimationEvent"in window||(delete Yt.animationend.animation,delete Yt.animationiteration.animation,delete Yt.animationstart.animation),"TransitionEvent"in window||delete Yt.transitionend.transition);function _i(e){if(sl[e])return sl[e];if(!Yt[e])return e;var t=Yt[e],n;for(n in t)if(t.hasOwnProperty(n)&&n in Cu)return sl[e]=t[n];return e}var Fu=_i("animationend"),zu=_i("animationiteration"),Nu=_i("animationstart"),Lu=_i("transitionend"),Tu=new Map,na="abort auxClick cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll toggle touchMove waiting wheel".split(" ");function kt(e,t){Tu.set(e,t),jt(t,[e])}for(Mr=0;Mr<na.length;Mr++)Dr=na[Mr],ra=Dr.toLowerCase(),ia=Dr[0].toUpperCase()+Dr.slice(1),kt(ra,"on"+ia);var Dr,ra,ia,Mr;kt(Fu,"onAnimationEnd");kt(zu,"onAnimationIteration");kt(Nu,"onAnimationStart");kt("dblclick","onDoubleClick");kt("focusin","onFocus");kt("focusout","onBlur");kt(Lu,"onTransitionEnd");an("onMouseEnter",["mouseout","mouseover"]);an("onMouseLeave",["mouseout","mouseover"]);an("onPointerEnter",["pointerout","pointerover"]);an("onPointerLeave",["pointerout","pointerover"]);jt("onChange","change click focusin focusout input keydown keyup selectionchange".split(" "));jt("onSelect","focusout contextmenu dragend focusin keydown keyup mousedown mouseup selectionchange".split(" "));jt("onBeforeInput",["compositionend","keypress","textInput","paste"]);jt("onCompositionEnd","compositionend focusout keydown keypress keyup mousedown".split(" "));jt("onCompositionStart","compositionstart focusout keydown keypress keyup mousedown".split(" "));jt("onCompositionUpdate","compositionupdate focusout keydown keypress keyup mousedown".split(" "));var Rn="abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting".split(" "),Lp=new Set("cancel close invalid load scroll toggle".split(" ").concat(Rn));function la(e,t,n){var r=e.type||"unknown-event";e.currentTarget=n,Ld(r,t,void 0,e),e.currentTarget=null}function Pu(e,t){t=(t&4)!==0;for(var n=0;n<e.length;n++){var r=e[n],i=r.event;r=r.listeners;e:{var l=void 0;if(t)for(var o=r.length-1;0<=o;o--){var s=r[o],a=s.instance,d=s.currentTarget;if(s=s.listener,a!==l&&i.isPropagationStopped())break e;la(i,s,d),l=a}else for(o=0;o<r.length;o++){if(s=r[o],a=s.instance,d=s.currentTarget,s=s.listener,a!==l&&i.isPropagationStopped())break e;la(i,s,d),l=a}}}if(qr)throw e=Rl,qr=!1,Rl=null,e}function O(e,t){var n=t[Ql];n===void 0&&(n=t[Ql]=new Set);var r=e+"__bubble";n.has(r)||(Mu(t,e,2,!1),n.add(r))}function al(e,t,n){var r=0;t&&(r|=4),Mu(n,e,r,t)}var Ar="_reactListening"+Math.random().toString(36).slice(2);function qn(e){if(!e[Ar]){e[Ar]=!0,Ia.forEach(function(n){n!=="selectionchange"&&(Lp.has(n)||al(n,!1,e),al(n,!0,e))});var t=e.nodeType===9?e:e.ownerDocument;t===null||t[Ar]||(t[Ar]=!0,al("selectionchange",!1,t))}}function Mu(e,t,n,r){switch(mu(t)){case 1:var i=Qd;break;case 4:i=bd;break;default:i=Eo}n=i.bind(null,t,n,e),i=void 0,!Al||t!=="touchstart"&&t!=="touchmove"&&t!=="wheel"||(i=!0),r?i!==void 0?e.addEventListener(t,n,{capture:!0,passive:i}):e.addEventListener(t,n,!0):i!==void 0?e.addEventListener(t,n,{passive:i}):e.addEventListener(t,n,!1)}function ul(e,t,n,r,i){var l=r;if(!(t&1)&&!(t&2)&&r!==null)e:for(;;){if(r===null)return;var o=r.tag;if(o===3||o===4){var s=r.stateNode.containerInfo;if(s===i||s.nodeType===8&&s.parentNode===i)break;if(o===4)for(o=r.return;o!==null;){var a=o.tag;if((a===3||a===4)&&(a=o.stateNode.containerInfo,a===i||a.nodeType===8&&a.parentNode===i))return;o=o.return}for(;s!==null;){if(o=zt(s),o===null)return;if(a=o.tag,a===5||a===6){r=l=o;continue e}s=s.parentNode}}r=r.return}tu(function(){var d=l,g=xo(n),m=[];e:{var h=Tu.get(e);if(h!==void 0){var E=Co,_=e;switch(e){case"keypress":if(Wr(n)===0)break e;case"keydown":case"keyup":E=sp;break;case"focusin":_="focus",E=ll;break;case"focusout":_="blur",E=ll;break;case"beforeblur":case"afterblur":E=ll;break;case"click":if(n.button===2)break e;case"auxclick":case"dblclick":case"mousedown":case"mousemove":case"mouseup":case"mouseout":case"mouseover":case"contextmenu":E=bs;break;case"drag":case"dragend":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"dragstart":case"drop":E=Xd;break;case"touchcancel":case"touchend":case"touchmove":case"touchstart":E=cp;break;case Fu:case zu:case Nu:E=Jd;break;case Lu:E=pp;break;case"scroll":E=Yd;break;case"wheel":E=hp;break;case"copy":case"cut":case"paste":E=ep;break;case"gotpointercapture":case"lostpointercapture":case"pointercancel":case"pointerdown":case"pointermove":case"pointerout":case"pointerover":case"pointerup":E=Gs}var C=(t&4)!==0,M=!C&&e==="scroll",p=C?h!==null?h+"Capture":null:h;C=[];for(var u=d,f;u!==null;){f=u;var x=f.stateNode;if(f.tag===5&&x!==null&&(f=x,p!==null&&(x=Yn(u,p),x!=null&&C.push(er(u,x,f)))),M)break;u=u.return}0<C.length&&(h=new E(h,_,null,n,g),m.push({event:h,listeners:C}))}}if(!(t&7)){e:{if(h=e==="mouseover"||e==="pointerover",E=e==="mouseout"||e==="pointerout",h&&n!==Ml&&(_=n.relatedTarget||n.fromElement)&&(zt(_)||_[Ze]))break e;if((E||h)&&(h=g.window===g?g:(h=g.ownerDocument)?h.defaultView||h.parentWindow:window,E?(_=n.relatedTarget||n.toElement,E=d,_=_?zt(_):null,_!==null&&(M=Bt(_),_!==M||_.tag!==5&&_.tag!==6)&&(_=null)):(E=null,_=d),E!==_)){if(C=bs,x="onMouseLeave",p="onMouseEnter",u="mouse",(e==="pointerout"||e==="pointerover")&&(C=Gs,x="onPointerLeave",p="onPointerEnter",u="pointer"),M=E==null?h:Gt(E),f=_==null?h:Gt(_),h=new C(x,u+"leave",E,n,g),h.target=M,h.relatedTarget=f,x=null,zt(g)===d&&(C=new C(p,u+"enter",_,n,g),C.target=f,C.relatedTarget=M,x=C),M=x,E&&_)t:{for(C=E,p=_,u=0,f=C;f;f=Ht(f))u++;for(f=0,x=p;x;x=Ht(x))f++;for(;0<u-f;)C=Ht(C),u--;for(;0<f-u;)p=Ht(p),f--;for(;u--;){if(C===p||p!==null&&C===p.alternate)break t;C=Ht(C),p=Ht(p)}C=null}else C=null;E!==null&&oa(m,h,E,C,!1),_!==null&&M!==null&&oa(m,M,_,C,!0)}}e:{if(h=d?Gt(d):window,E=h.nodeName&&h.nodeName.toLowerCase(),E==="select"||E==="input"&&h.type==="file")var w=kp;else if(Zs(h))if(ku)w=Cp;else{w=Ep;var c=Sp}else(E=h.nodeName)&&E.toLowerCase()==="input"&&(h.type==="checkbox"||h.type==="radio")&&(w=_p);if(w&&(w=w(e,d))){wu(m,w,n,g);break e}c&&c(e,h,d),e==="focusout"&&(c=h._wrapperState)&&c.controlled&&h.type==="number"&&zl(h,"number",h.value)}switch(c=d?Gt(d):window,e){case"focusin":(Zs(c)||c.contentEditable==="true")&&(bt=c,Il=d,Un=null);break;case"focusout":Un=Il=bt=null;break;case"mousedown":Ul=!0;break;case"contextmenu":case"mouseup":case"dragend":Ul=!1,ta(m,n,g);break;case"selectionchange":if(Np)break;case"keydown":case"keyup":ta(m,n,g)}var v;if(zo)e:{switch(e){case"compositionstart":var y="onCompositionStart";break e;case"compositionend":y="onCompositionEnd";break e;case"compositionupdate":y="onCompositionUpdate";break e}y=void 0}else Qt?vu(e,n)&&(y="onCompositionEnd"):e==="keydown"&&n.keyCode===229&&(y="onCompositionStart");y&&(yu&&n.locale!=="ko"&&(Qt||y!=="onCompositionStart"?y==="onCompositionEnd"&&Qt&&(v=gu()):(ut=g,_o="value"in ut?ut.value:ut.textContent,Qt=!0)),c=ii(d,y),0<c.length&&(y=new Ys(y,e,null,n,g),m.push({event:y,listeners:c}),v?y.data=v:(v=xu(n),v!==null&&(y.data=v)))),(v=gp?yp(e,n):vp(e,n))&&(d=ii(d,"onBeforeInput"),0<d.length&&(g=new Ys("onBeforeInput","beforeinput",null,n,g),m.push({event:g,listeners:d}),g.data=v))}Pu(m,t)})}function er(e,t,n){return{instance:e,listener:t,currentTarget:n}}function ii(e,t){for(var n=t+"Capture",r=[];e!==null;){var i=e,l=i.stateNode;i.tag===5&&l!==null&&(i=l,l=Yn(e,n),l!=null&&r.unshift(er(e,l,i)),l=Yn(e,t),l!=null&&r.push(er(e,l,i))),e=e.return}return r}function Ht(e){if(e===null)return null;do e=e.return;while(e&&e.tag!==5);return e||null}function oa(e,t,n,r,i){for(var l=t._reactName,o=[];n!==null&&n!==r;){var s=n,a=s.alternate,d=s.stateNode;if(a!==null&&a===r)break;s.tag===5&&d!==null&&(s=d,i?(a=Yn(n,l),a!=null&&o.unshift(er(n,a,s))):i||(a=Yn(n,l),a!=null&&o.push(er(n,a,s)))),n=n.return}o.length!==0&&e.push({event:t,listeners:o})}var Tp=/\r\n?/g,Pp=/\u0000|\uFFFD/g;function sa(e){return(typeof e=="string"?e:""+e).replace(Tp,`
`).replace(Pp,"")}function Rr(e,t,n){if(t=sa(t),sa(e)!==t&&n)throw Error(k(425))}function li(){}var Vl=null,Hl=null;function Wl(e,t){return e==="textarea"||e==="noscript"||typeof t.children=="string"||typeof t.children=="number"||typeof t.dangerouslySetInnerHTML=="object"&&t.dangerouslySetInnerHTML!==null&&t.dangerouslySetInnerHTML.__html!=null}var $l=typeof setTimeout=="function"?setTimeout:void 0,Mp=typeof clearTimeout=="function"?clearTimeout:void 0,aa=typeof Promise=="function"?Promise:void 0,Dp=typeof queueMicrotask=="function"?queueMicrotask:typeof aa<"u"?function(e){return aa.resolve(null).then(e).catch(Ap)}:$l;function Ap(e){setTimeout(function(){throw e})}function cl(e,t){var n=t,r=0;do{var i=n.nextSibling;if(e.removeChild(n),i&&i.nodeType===8)if(n=i.data,n==="/$"){if(r===0){e.removeChild(i),Kn(t);return}r--}else n!=="$"&&n!=="$?"&&n!=="$!"||r++;n=i}while(n);Kn(t)}function ht(e){for(;e!=null;e=e.nextSibling){var t=e.nodeType;if(t===1||t===3)break;if(t===8){if(t=e.data,t==="$"||t==="$!"||t==="$?")break;if(t==="/$")return null}}return e}function ua(e){e=e.previousSibling;for(var t=0;e;){if(e.nodeType===8){var n=e.data;if(n==="$"||n==="$!"||n==="$?"){if(t===0)return e;t--}else n==="/$"&&t++}e=e.previousSibling}return null}var gn=Math.random().toString(36).slice(2),Ue="__reactFiber$"+gn,tr="__reactProps$"+gn,Ze="__reactContainer$"+gn,Ql="__reactEvents$"+gn,Rp="__reactListeners$"+gn,Op="__reactHandles$"+gn;function zt(e){var t=e[Ue];if(t)return t;for(var n=e.parentNode;n;){if(t=n[Ze]||n[Ue]){if(n=t.alternate,t.child!==null||n!==null&&n.child!==null)for(e=ua(e);e!==null;){if(n=e[Ue])return n;e=ua(e)}return t}e=n,n=e.parentNode}return null}function cr(e){return e=e[Ue]||e[Ze],!e||e.tag!==5&&e.tag!==6&&e.tag!==13&&e.tag!==3?null:e}function Gt(e){if(e.tag===5||e.tag===6)return e.stateNode;throw Error(k(33))}function Ci(e){return e[tr]||null}var bl=[],Xt=-1;function St(e){return{current:e}}function j(e){0>Xt||(e.current=bl[Xt],bl[Xt]=null,Xt--)}function R(e,t){Xt++,bl[Xt]=e.current,e.current=t}var wt={},ie=St(wt),de=St(!1),Mt=wt;function un(e,t){var n=e.type.contextTypes;if(!n)return wt;var r=e.stateNode;if(r&&r.__reactInternalMemoizedUnmaskedChildContext===t)return r.__reactInternalMemoizedMaskedChildContext;var i={},l;for(l in n)i[l]=t[l];return r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=t,e.__reactInternalMemoizedMaskedChildContext=i),i}function pe(e){return e=e.childContextTypes,e!=null}function oi(){j(de),j(ie)}function ca(e,t,n){if(ie.current!==wt)throw Error(k(168));R(ie,t),R(de,n)}function Du(e,t,n){var r=e.stateNode;if(t=t.childContextTypes,typeof r.getChildContext!="function")return n;r=r.getChildContext();for(var i in r)if(!(i in t))throw Error(k(108,Sd(e)||"Unknown",i));return H({},n,r)}function si(e){return e=(e=e.stateNode)&&e.__reactInternalMemoizedMergedChildContext||wt,Mt=ie.current,R(ie,e),R(de,de.current),!0}function da(e,t,n){var r=e.stateNode;if(!r)throw Error(k(169));n?(e=Du(e,t,Mt),r.__reactInternalMemoizedMergedChildContext=e,j(de),j(ie),R(ie,e)):j(de),R(de,n)}var be=null,Fi=!1,dl=!1;function Au(e){be===null?be=[e]:be.push(e)}function jp(e){Fi=!0,Au(e)}function Et(){if(!dl&&be!==null){dl=!0;var e=0,t=D;try{var n=be;for(D=1;e<n.length;e++){var r=n[e];do r=r(!0);while(r!==null)}be=null,Fi=!1}catch(i){throw be!==null&&(be=be.slice(e+1)),lu(wo,Et),i}finally{D=t,dl=!1}}return null}var Kt=[],Zt=0,ai=null,ui=0,Ee=[],_e=0,Dt=null,Ye=1,Ge="";function Ct(e,t){Kt[Zt++]=ui,Kt[Zt++]=ai,ai=e,ui=t}function Ru(e,t,n){Ee[_e++]=Ye,Ee[_e++]=Ge,Ee[_e++]=Dt,Dt=e;var r=Ye;e=Ge;var i=32-Ae(r)-1;r&=~(1<<i),n+=1;var l=32-Ae(t)+i;if(30<l){var o=i-i%5;l=(r&(1<<o)-1).toString(32),r>>=o,i-=o,Ye=1<<32-Ae(t)+i|n<<i|r,Ge=l+e}else Ye=1<<l|n<<i|r,Ge=e}function Lo(e){e.return!==null&&(Ct(e,1),Ru(e,1,0))}function To(e){for(;e===ai;)ai=Kt[--Zt],Kt[Zt]=null,ui=Kt[--Zt],Kt[Zt]=null;for(;e===Dt;)Dt=Ee[--_e],Ee[_e]=null,Ge=Ee[--_e],Ee[_e]=null,Ye=Ee[--_e],Ee[_e]=null}var ve=null,ye=null,I=!1,De=null;function Ou(e,t){var n=Ce(5,null,null,0);n.elementType="DELETED",n.stateNode=t,n.return=e,t=e.deletions,t===null?(e.deletions=[n],e.flags|=16):t.push(n)}function pa(e,t){switch(e.tag){case 5:var n=e.type;return t=t.nodeType!==1||n.toLowerCase()!==t.nodeName.toLowerCase()?null:t,t!==null?(e.stateNode=t,ve=e,ye=ht(t.firstChild),!0):!1;case 6:return t=e.pendingProps===""||t.nodeType!==3?null:t,t!==null?(e.stateNode=t,ve=e,ye=null,!0):!1;case 13:return t=t.nodeType!==8?null:t,t!==null?(n=Dt!==null?{id:Ye,overflow:Ge}:null,e.memoizedState={dehydrated:t,treeContext:n,retryLane:1073741824},n=Ce(18,null,null,0),n.stateNode=t,n.return=e,e.child=n,ve=e,ye=null,!0):!1;default:return!1}}function Yl(e){return(e.mode&1)!==0&&(e.flags&128)===0}function Gl(e){if(I){var t=ye;if(t){var n=t;if(!pa(e,t)){if(Yl(e))throw Error(k(418));t=ht(n.nextSibling);var r=ve;t&&pa(e,t)?Ou(r,n):(e.flags=e.flags&-4097|2,I=!1,ve=e)}}else{if(Yl(e))throw Error(k(418));e.flags=e.flags&-4097|2,I=!1,ve=e}}}function fa(e){for(e=e.return;e!==null&&e.tag!==5&&e.tag!==3&&e.tag!==13;)e=e.return;ve=e}function Or(e){if(e!==ve)return!1;if(!I)return fa(e),I=!0,!1;var t;if((t=e.tag!==3)&&!(t=e.tag!==5)&&(t=e.type,t=t!=="head"&&t!=="body"&&!Wl(e.type,e.memoizedProps)),t&&(t=ye)){if(Yl(e))throw ju(),Error(k(418));for(;t;)Ou(e,t),t=ht(t.nextSibling)}if(fa(e),e.tag===13){if(e=e.memoizedState,e=e!==null?e.dehydrated:null,!e)throw Error(k(317));e:{for(e=e.nextSibling,t=0;e;){if(e.nodeType===8){var n=e.data;if(n==="/$"){if(t===0){ye=ht(e.nextSibling);break e}t--}else n!=="$"&&n!=="$!"&&n!=="$?"||t++}e=e.nextSibling}ye=null}}else ye=ve?ht(e.stateNode.nextSibling):null;return!0}function ju(){for(var e=ye;e;)e=ht(e.nextSibling)}function cn(){ye=ve=null,I=!1}function Po(e){De===null?De=[e]:De.push(e)}var Bp=et.ReactCurrentBatchConfig;function Nn(e,t,n){if(e=n.ref,e!==null&&typeof e!="function"&&typeof e!="object"){if(n._owner){if(n=n._owner,n){if(n.tag!==1)throw Error(k(309));var r=n.stateNode}if(!r)throw Error(k(147,e));var i=r,l=""+e;return t!==null&&t.ref!==null&&typeof t.ref=="function"&&t.ref._stringRef===l?t.ref:(t=function(o){var s=i.refs;o===null?delete s[l]:s[l]=o},t._stringRef=l,t)}if(typeof e!="string")throw Error(k(284));if(!n._owner)throw Error(k(290,e))}return e}function jr(e,t){throw e=Object.prototype.toString.call(t),Error(k(31,e==="[object Object]"?"object with keys {"+Object.keys(t).join(", ")+"}":e))}function ha(e){var t=e._init;return t(e._payload)}function Bu(e){function t(p,u){if(e){var f=p.deletions;f===null?(p.deletions=[u],p.flags|=16):f.push(u)}}function n(p,u){if(!e)return null;for(;u!==null;)t(p,u),u=u.sibling;return null}function r(p,u){for(p=new Map;u!==null;)u.key!==null?p.set(u.key,u):p.set(u.index,u),u=u.sibling;return p}function i(p,u){return p=vt(p,u),p.index=0,p.sibling=null,p}function l(p,u,f){return p.index=f,e?(f=p.alternate,f!==null?(f=f.index,f<u?(p.flags|=2,u):f):(p.flags|=2,u)):(p.flags|=1048576,u)}function o(p){return e&&p.alternate===null&&(p.flags|=2),p}function s(p,u,f,x){return u===null||u.tag!==6?(u=vl(f,p.mode,x),u.return=p,u):(u=i(u,f),u.return=p,u)}function a(p,u,f,x){var w=f.type;return w===$t?g(p,u,f.props.children,x,f.key):u!==null&&(u.elementType===w||typeof w=="object"&&w!==null&&w.$$typeof===lt&&ha(w)===u.type)?(x=i(u,f.props),x.ref=Nn(p,u,f),x.return=p,x):(x=Kr(f.type,f.key,f.props,null,p.mode,x),x.ref=Nn(p,u,f),x.return=p,x)}function d(p,u,f,x){return u===null||u.tag!==4||u.stateNode.containerInfo!==f.containerInfo||u.stateNode.implementation!==f.implementation?(u=xl(f,p.mode,x),u.return=p,u):(u=i(u,f.children||[]),u.return=p,u)}function g(p,u,f,x,w){return u===null||u.tag!==7?(u=Pt(f,p.mode,x,w),u.return=p,u):(u=i(u,f),u.return=p,u)}function m(p,u,f){if(typeof u=="string"&&u!==""||typeof u=="number")return u=vl(""+u,p.mode,f),u.return=p,u;if(typeof u=="object"&&u!==null){switch(u.$$typeof){case Sr:return f=Kr(u.type,u.key,u.props,null,p.mode,f),f.ref=Nn(p,null,u),f.return=p,f;case Wt:return u=xl(u,p.mode,f),u.return=p,u;case lt:var x=u._init;return m(p,x(u._payload),f)}if(Dn(u)||_n(u))return u=Pt(u,p.mode,f,null),u.return=p,u;jr(p,u)}return null}function h(p,u,f,x){var w=u!==null?u.key:null;if(typeof f=="string"&&f!==""||typeof f=="number")return w!==null?null:s(p,u,""+f,x);if(typeof f=="object"&&f!==null){switch(f.$$typeof){case Sr:return f.key===w?a(p,u,f,x):null;case Wt:return f.key===w?d(p,u,f,x):null;case lt:return w=f._init,h(p,u,w(f._payload),x)}if(Dn(f)||_n(f))return w!==null?null:g(p,u,f,x,null);jr(p,f)}return null}function E(p,u,f,x,w){if(typeof x=="string"&&x!==""||typeof x=="number")return p=p.get(f)||null,s(u,p,""+x,w);if(typeof x=="object"&&x!==null){switch(x.$$typeof){case Sr:return p=p.get(x.key===null?f:x.key)||null,a(u,p,x,w);case Wt:return p=p.get(x.key===null?f:x.key)||null,d(u,p,x,w);case lt:var c=x._init;return E(p,u,f,c(x._payload),w)}if(Dn(x)||_n(x))return p=p.get(f)||null,g(u,p,x,w,null);jr(u,x)}return null}function _(p,u,f,x){for(var w=null,c=null,v=u,y=u=0,S=null;v!==null&&y<f.length;y++){v.index>y?(S=v,v=null):S=v.sibling;var z=h(p,v,f[y],x);if(z===null){v===null&&(v=S);break}e&&v&&z.alternate===null&&t(p,v),u=l(z,u,y),c===null?w=z:c.sibling=z,c=z,v=S}if(y===f.length)return n(p,v),I&&Ct(p,y),w;if(v===null){for(;y<f.length;y++)v=m(p,f[y],x),v!==null&&(u=l(v,u,y),c===null?w=v:c.sibling=v,c=v);return I&&Ct(p,y),w}for(v=r(p,v);y<f.length;y++)S=E(v,p,y,f[y],x),S!==null&&(e&&S.alternate!==null&&v.delete(S.key===null?y:S.key),u=l(S,u,y),c===null?w=S:c.sibling=S,c=S);return e&&v.forEach(function($){return t(p,$)}),I&&Ct(p,y),w}function C(p,u,f,x){var w=_n(f);if(typeof w!="function")throw Error(k(150));if(f=w.call(f),f==null)throw Error(k(151));for(var c=w=null,v=u,y=u=0,S=null,z=f.next();v!==null&&!z.done;y++,z=f.next()){v.index>y?(S=v,v=null):S=v.sibling;var $=h(p,v,z.value,x);if($===null){v===null&&(v=S);break}e&&v&&$.alternate===null&&t(p,v),u=l($,u,y),c===null?w=$:c.sibling=$,c=$,v=S}if(z.done)return n(p,v),I&&Ct(p,y),w;if(v===null){for(;!z.done;y++,z=f.next())z=m(p,z.value,x),z!==null&&(u=l(z,u,y),c===null?w=z:c.sibling=z,c=z);return I&&Ct(p,y),w}for(v=r(p,v);!z.done;y++,z=f.next())z=E(v,p,y,z.value,x),z!==null&&(e&&z.alternate!==null&&v.delete(z.key===null?y:z.key),u=l(z,u,y),c===null?w=z:c.sibling=z,c=z);return e&&v.forEach(function(he){return t(p,he)}),I&&Ct(p,y),w}function M(p,u,f,x){if(typeof f=="object"&&f!==null&&f.type===$t&&f.key===null&&(f=f.props.children),typeof f=="object"&&f!==null){switch(f.$$typeof){case Sr:e:{for(var w=f.key,c=u;c!==null;){if(c.key===w){if(w=f.type,w===$t){if(c.tag===7){n(p,c.sibling),u=i(c,f.props.children),u.return=p,p=u;break e}}else if(c.elementType===w||typeof w=="object"&&w!==null&&w.$$typeof===lt&&ha(w)===c.type){n(p,c.sibling),u=i(c,f.props),u.ref=Nn(p,c,f),u.return=p,p=u;break e}n(p,c);break}else t(p,c);c=c.sibling}f.type===$t?(u=Pt(f.props.children,p.mode,x,f.key),u.return=p,p=u):(x=Kr(f.type,f.key,f.props,null,p.mode,x),x.ref=Nn(p,u,f),x.return=p,p=x)}return o(p);case Wt:e:{for(c=f.key;u!==null;){if(u.key===c)if(u.tag===4&&u.stateNode.containerInfo===f.containerInfo&&u.stateNode.implementation===f.implementation){n(p,u.sibling),u=i(u,f.children||[]),u.return=p,p=u;break e}else{n(p,u);break}else t(p,u);u=u.sibling}u=xl(f,p.mode,x),u.return=p,p=u}return o(p);case lt:return c=f._init,M(p,u,c(f._payload),x)}if(Dn(f))return _(p,u,f,x);if(_n(f))return C(p,u,f,x);jr(p,f)}return typeof f=="string"&&f!==""||typeof f=="number"?(f=""+f,u!==null&&u.tag===6?(n(p,u.sibling),u=i(u,f),u.return=p,p=u):(n(p,u),u=vl(f,p.mode,x),u.return=p,p=u),o(p)):n(p,u)}return M}var dn=Bu(!0),Iu=Bu(!1),ci=St(null),di=null,Jt=null,Mo=null;function Do(){Mo=Jt=di=null}function Ao(e){var t=ci.current;j(ci),e._currentValue=t}function Xl(e,t,n){for(;e!==null;){var r=e.alternate;if((e.childLanes&t)!==t?(e.childLanes|=t,r!==null&&(r.childLanes|=t)):r!==null&&(r.childLanes&t)!==t&&(r.childLanes|=t),e===n)break;e=e.return}}function on(e,t){di=e,Mo=Jt=null,e=e.dependencies,e!==null&&e.firstContext!==null&&(e.lanes&t&&(ce=!0),e.firstContext=null)}function ze(e){var t=e._currentValue;if(Mo!==e)if(e={context:e,memoizedValue:t,next:null},Jt===null){if(di===null)throw Error(k(308));Jt=e,di.dependencies={lanes:0,firstContext:e}}else Jt=Jt.next=e;return t}var Nt=null;function Ro(e){Nt===null?Nt=[e]:Nt.push(e)}function Uu(e,t,n,r){var i=t.interleaved;return i===null?(n.next=n,Ro(t)):(n.next=i.next,i.next=n),t.interleaved=n,Je(e,r)}function Je(e,t){e.lanes|=t;var n=e.alternate;for(n!==null&&(n.lanes|=t),n=e,e=e.return;e!==null;)e.childLanes|=t,n=e.alternate,n!==null&&(n.childLanes|=t),n=e,e=e.return;return n.tag===3?n.stateNode:null}var ot=!1;function Oo(e){e.updateQueue={baseState:e.memoizedState,firstBaseUpdate:null,lastBaseUpdate:null,shared:{pending:null,interleaved:null,lanes:0},effects:null}}function Vu(e,t){e=e.updateQueue,t.updateQueue===e&&(t.updateQueue={baseState:e.baseState,firstBaseUpdate:e.firstBaseUpdate,lastBaseUpdate:e.lastBaseUpdate,shared:e.shared,effects:e.effects})}function Xe(e,t){return{eventTime:e,lane:t,tag:0,payload:null,callback:null,next:null}}function mt(e,t,n){var r=e.updateQueue;if(r===null)return null;if(r=r.shared,T&2){var i=r.pending;return i===null?t.next=t:(t.next=i.next,i.next=t),r.pending=t,Je(e,n)}return i=r.interleaved,i===null?(t.next=t,Ro(r)):(t.next=i.next,i.next=t),r.interleaved=t,Je(e,n)}function $r(e,t,n){if(t=t.updateQueue,t!==null&&(t=t.shared,(n&4194240)!==0)){var r=t.lanes;r&=e.pendingLanes,n|=r,t.lanes=n,ko(e,n)}}function ma(e,t){var n=e.updateQueue,r=e.alternate;if(r!==null&&(r=r.updateQueue,n===r)){var i=null,l=null;if(n=n.firstBaseUpdate,n!==null){do{var o={eventTime:n.eventTime,lane:n.lane,tag:n.tag,payload:n.payload,callback:n.callback,next:null};l===null?i=l=o:l=l.next=o,n=n.next}while(n!==null);l===null?i=l=t:l=l.next=t}else i=l=t;n={baseState:r.baseState,firstBaseUpdate:i,lastBaseUpdate:l,shared:r.shared,effects:r.effects},e.updateQueue=n;return}e=n.lastBaseUpdate,e===null?n.firstBaseUpdate=t:e.next=t,n.lastBaseUpdate=t}function pi(e,t,n,r){var i=e.updateQueue;ot=!1;var l=i.firstBaseUpdate,o=i.lastBaseUpdate,s=i.shared.pending;if(s!==null){i.shared.pending=null;var a=s,d=a.next;a.next=null,o===null?l=d:o.next=d,o=a;var g=e.alternate;g!==null&&(g=g.updateQueue,s=g.lastBaseUpdate,s!==o&&(s===null?g.firstBaseUpdate=d:s.next=d,g.lastBaseUpdate=a))}if(l!==null){var m=i.baseState;o=0,g=d=a=null,s=l;do{var h=s.lane,E=s.eventTime;if((r&h)===h){g!==null&&(g=g.next={eventTime:E,lane:0,tag:s.tag,payload:s.payload,callback:s.callback,next:null});e:{var _=e,C=s;switch(h=t,E=n,C.tag){case 1:if(_=C.payload,typeof _=="function"){m=_.call(E,m,h);break e}m=_;break e;case 3:_.flags=_.flags&-65537|128;case 0:if(_=C.payload,h=typeof _=="function"?_.call(E,m,h):_,h==null)break e;m=H({},m,h);break e;case 2:ot=!0}}s.callback!==null&&s.lane!==0&&(e.flags|=64,h=i.effects,h===null?i.effects=[s]:h.push(s))}else E={eventTime:E,lane:h,tag:s.tag,payload:s.payload,callback:s.callback,next:null},g===null?(d=g=E,a=m):g=g.next=E,o|=h;if(s=s.next,s===null){if(s=i.shared.pending,s===null)break;h=s,s=h.next,h.next=null,i.lastBaseUpdate=h,i.shared.pending=null}}while(!0);if(g===null&&(a=m),i.baseState=a,i.firstBaseUpdate=d,i.lastBaseUpdate=g,t=i.shared.interleaved,t!==null){i=t;do o|=i.lane,i=i.next;while(i!==t)}else l===null&&(i.shared.lanes=0);Rt|=o,e.lanes=o,e.memoizedState=m}}function ga(e,t,n){if(e=t.effects,t.effects=null,e!==null)for(t=0;t<e.length;t++){var r=e[t],i=r.callback;if(i!==null){if(r.callback=null,r=n,typeof i!="function")throw Error(k(191,i));i.call(r)}}}var dr={},He=St(dr),nr=St(dr),rr=St(dr);function Lt(e){if(e===dr)throw Error(k(174));return e}function jo(e,t){switch(R(rr,t),R(nr,e),R(He,dr),e=t.nodeType,e){case 9:case 11:t=(t=t.documentElement)?t.namespaceURI:Ll(null,"");break;default:e=e===8?t.parentNode:t,t=e.namespaceURI||null,e=e.tagName,t=Ll(t,e)}j(He),R(He,t)}function pn(){j(He),j(nr),j(rr)}function Hu(e){Lt(rr.current);var t=Lt(He.current),n=Ll(t,e.type);t!==n&&(R(nr,e),R(He,n))}function Bo(e){nr.current===e&&(j(He),j(nr))}var U=St(0);function fi(e){for(var t=e;t!==null;){if(t.tag===13){var n=t.memoizedState;if(n!==null&&(n=n.dehydrated,n===null||n.data==="$?"||n.data==="$!"))return t}else if(t.tag===19&&t.memoizedProps.revealOrder!==void 0){if(t.flags&128)return t}else if(t.child!==null){t.child.return=t,t=t.child;continue}if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return null;t=t.return}t.sibling.return=t.return,t=t.sibling}return null}var pl=[];function Io(){for(var e=0;e<pl.length;e++)pl[e]._workInProgressVersionPrimary=null;pl.length=0}var Qr=et.ReactCurrentDispatcher,fl=et.ReactCurrentBatchConfig,At=0,V=null,Y=null,X=null,hi=!1,Vn=!1,ir=0,Ip=0;function te(){throw Error(k(321))}function Uo(e,t){if(t===null)return!1;for(var n=0;n<t.length&&n<e.length;n++)if(!Oe(e[n],t[n]))return!1;return!0}function Vo(e,t,n,r,i,l){if(At=l,V=t,t.memoizedState=null,t.updateQueue=null,t.lanes=0,Qr.current=e===null||e.memoizedState===null?Wp:$p,e=n(r,i),Vn){l=0;do{if(Vn=!1,ir=0,25<=l)throw Error(k(301));l+=1,X=Y=null,t.updateQueue=null,Qr.current=Qp,e=n(r,i)}while(Vn)}if(Qr.current=mi,t=Y!==null&&Y.next!==null,At=0,X=Y=V=null,hi=!1,t)throw Error(k(300));return e}function Ho(){var e=ir!==0;return ir=0,e}function Ie(){var e={memoizedState:null,baseState:null,baseQueue:null,queue:null,next:null};return X===null?V.memoizedState=X=e:X=X.next=e,X}function Ne(){if(Y===null){var e=V.alternate;e=e!==null?e.memoizedState:null}else e=Y.next;var t=X===null?V.memoizedState:X.next;if(t!==null)X=t,Y=e;else{if(e===null)throw Error(k(310));Y=e,e={memoizedState:Y.memoizedState,baseState:Y.baseState,baseQueue:Y.baseQueue,queue:Y.queue,next:null},X===null?V.memoizedState=X=e:X=X.next=e}return X}function lr(e,t){return typeof t=="function"?t(e):t}function hl(e){var t=Ne(),n=t.queue;if(n===null)throw Error(k(311));n.lastRenderedReducer=e;var r=Y,i=r.baseQueue,l=n.pending;if(l!==null){if(i!==null){var o=i.next;i.next=l.next,l.next=o}r.baseQueue=i=l,n.pending=null}if(i!==null){l=i.next,r=r.baseState;var s=o=null,a=null,d=l;do{var g=d.lane;if((At&g)===g)a!==null&&(a=a.next={lane:0,action:d.action,hasEagerState:d.hasEagerState,eagerState:d.eagerState,next:null}),r=d.hasEagerState?d.eagerState:e(r,d.action);else{var m={lane:g,action:d.action,hasEagerState:d.hasEagerState,eagerState:d.eagerState,next:null};a===null?(s=a=m,o=r):a=a.next=m,V.lanes|=g,Rt|=g}d=d.next}while(d!==null&&d!==l);a===null?o=r:a.next=s,Oe(r,t.memoizedState)||(ce=!0),t.memoizedState=r,t.baseState=o,t.baseQueue=a,n.lastRenderedState=r}if(e=n.interleaved,e!==null){i=e;do l=i.lane,V.lanes|=l,Rt|=l,i=i.next;while(i!==e)}else i===null&&(n.lanes=0);return[t.memoizedState,n.dispatch]}function ml(e){var t=Ne(),n=t.queue;if(n===null)throw Error(k(311));n.lastRenderedReducer=e;var r=n.dispatch,i=n.pending,l=t.memoizedState;if(i!==null){n.pending=null;var o=i=i.next;do l=e(l,o.action),o=o.next;while(o!==i);Oe(l,t.memoizedState)||(ce=!0),t.memoizedState=l,t.baseQueue===null&&(t.baseState=l),n.lastRenderedState=l}return[l,r]}function Wu(){}function $u(e,t){var n=V,r=Ne(),i=t(),l=!Oe(r.memoizedState,i);if(l&&(r.memoizedState=i,ce=!0),r=r.queue,Wo(Yu.bind(null,n,r,e),[e]),r.getSnapshot!==t||l||X!==null&&X.memoizedState.tag&1){if(n.flags|=2048,or(9,bu.bind(null,n,r,i,t),void 0,null),K===null)throw Error(k(349));At&30||Qu(n,t,i)}return i}function Qu(e,t,n){e.flags|=16384,e={getSnapshot:t,value:n},t=V.updateQueue,t===null?(t={lastEffect:null,stores:null},V.updateQueue=t,t.stores=[e]):(n=t.stores,n===null?t.stores=[e]:n.push(e))}function bu(e,t,n,r){t.value=n,t.getSnapshot=r,Gu(t)&&Xu(e)}function Yu(e,t,n){return n(function(){Gu(t)&&Xu(e)})}function Gu(e){var t=e.getSnapshot;e=e.value;try{var n=t();return!Oe(e,n)}catch{return!0}}function Xu(e){var t=Je(e,1);t!==null&&Re(t,e,1,-1)}function ya(e){var t=Ie();return typeof e=="function"&&(e=e()),t.memoizedState=t.baseState=e,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:lr,lastRenderedState:e},t.queue=e,e=e.dispatch=Hp.bind(null,V,e),[t.memoizedState,e]}function or(e,t,n,r){return e={tag:e,create:t,destroy:n,deps:r,next:null},t=V.updateQueue,t===null?(t={lastEffect:null,stores:null},V.updateQueue=t,t.lastEffect=e.next=e):(n=t.lastEffect,n===null?t.lastEffect=e.next=e:(r=n.next,n.next=e,e.next=r,t.lastEffect=e)),e}function Ku(){return Ne().memoizedState}function br(e,t,n,r){var i=Ie();V.flags|=e,i.memoizedState=or(1|t,n,void 0,r===void 0?null:r)}function zi(e,t,n,r){var i=Ne();r=r===void 0?null:r;var l=void 0;if(Y!==null){var o=Y.memoizedState;if(l=o.destroy,r!==null&&Uo(r,o.deps)){i.memoizedState=or(t,n,l,r);return}}V.flags|=e,i.memoizedState=or(1|t,n,l,r)}function va(e,t){return br(8390656,8,e,t)}function Wo(e,t){return zi(2048,8,e,t)}function Zu(e,t){return zi(4,2,e,t)}function Ju(e,t){return zi(4,4,e,t)}function qu(e,t){if(typeof t=="function")return e=e(),t(e),function(){t(null)};if(t!=null)return e=e(),t.current=e,function(){t.current=null}}function ec(e,t,n){return n=n!=null?n.concat([e]):null,zi(4,4,qu.bind(null,t,e),n)}function $o(){}function tc(e,t){var n=Ne();t=t===void 0?null:t;var r=n.memoizedState;return r!==null&&t!==null&&Uo(t,r[1])?r[0]:(n.memoizedState=[e,t],e)}function nc(e,t){var n=Ne();t=t===void 0?null:t;var r=n.memoizedState;return r!==null&&t!==null&&Uo(t,r[1])?r[0]:(e=e(),n.memoizedState=[e,t],e)}function rc(e,t,n){return At&21?(Oe(n,t)||(n=au(),V.lanes|=n,Rt|=n,e.baseState=!0),t):(e.baseState&&(e.baseState=!1,ce=!0),e.memoizedState=n)}function Up(e,t){var n=D;D=n!==0&&4>n?n:4,e(!0);var r=fl.transition;fl.transition={};try{e(!1),t()}finally{D=n,fl.transition=r}}function ic(){return Ne().memoizedState}function Vp(e,t,n){var r=yt(e);if(n={lane:r,action:n,hasEagerState:!1,eagerState:null,next:null},lc(e))oc(t,n);else if(n=Uu(e,t,n,r),n!==null){var i=se();Re(n,e,r,i),sc(n,t,r)}}function Hp(e,t,n){var r=yt(e),i={lane:r,action:n,hasEagerState:!1,eagerState:null,next:null};if(lc(e))oc(t,i);else{var l=e.alternate;if(e.lanes===0&&(l===null||l.lanes===0)&&(l=t.lastRenderedReducer,l!==null))try{var o=t.lastRenderedState,s=l(o,n);if(i.hasEagerState=!0,i.eagerState=s,Oe(s,o)){var a=t.interleaved;a===null?(i.next=i,Ro(t)):(i.next=a.next,a.next=i),t.interleaved=i;return}}catch{}finally{}n=Uu(e,t,i,r),n!==null&&(i=se(),Re(n,e,r,i),sc(n,t,r))}}function lc(e){var t=e.alternate;return e===V||t!==null&&t===V}function oc(e,t){Vn=hi=!0;var n=e.pending;n===null?t.next=t:(t.next=n.next,n.next=t),e.pending=t}function sc(e,t,n){if(n&4194240){var r=t.lanes;r&=e.pendingLanes,n|=r,t.lanes=n,ko(e,n)}}var mi={readContext:ze,useCallback:te,useContext:te,useEffect:te,useImperativeHandle:te,useInsertionEffect:te,useLayoutEffect:te,useMemo:te,useReducer:te,useRef:te,useState:te,useDebugValue:te,useDeferredValue:te,useTransition:te,useMutableSource:te,useSyncExternalStore:te,useId:te,unstable_isNewReconciler:!1},Wp={readContext:ze,useCallback:function(e,t){return Ie().memoizedState=[e,t===void 0?null:t],e},useContext:ze,useEffect:va,useImperativeHandle:function(e,t,n){return n=n!=null?n.concat([e]):null,br(4194308,4,qu.bind(null,t,e),n)},useLayoutEffect:function(e,t){return br(4194308,4,e,t)},useInsertionEffect:function(e,t){return br(4,2,e,t)},useMemo:function(e,t){var n=Ie();return t=t===void 0?null:t,e=e(),n.memoizedState=[e,t],e},useReducer:function(e,t,n){var r=Ie();return t=n!==void 0?n(t):t,r.memoizedState=r.baseState=t,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:e,lastRenderedState:t},r.queue=e,e=e.dispatch=Vp.bind(null,V,e),[r.memoizedState,e]},useRef:function(e){var t=Ie();return e={current:e},t.memoizedState=e},useState:ya,useDebugValue:$o,useDeferredValue:function(e){return Ie().memoizedState=e},useTransition:function(){var e=ya(!1),t=e[0];return e=Up.bind(null,e[1]),Ie().memoizedState=e,[t,e]},useMutableSource:function(){},useSyncExternalStore:function(e,t,n){var r=V,i=Ie();if(I){if(n===void 0)throw Error(k(407));n=n()}else{if(n=t(),K===null)throw Error(k(349));At&30||Qu(r,t,n)}i.memoizedState=n;var l={value:n,getSnapshot:t};return i.queue=l,va(Yu.bind(null,r,l,e),[e]),r.flags|=2048,or(9,bu.bind(null,r,l,n,t),void 0,null),n},useId:function(){var e=Ie(),t=K.identifierPrefix;if(I){var n=Ge,r=Ye;n=(r&~(1<<32-Ae(r)-1)).toString(32)+n,t=":"+t+"R"+n,n=ir++,0<n&&(t+="H"+n.toString(32)),t+=":"}else n=Ip++,t=":"+t+"r"+n.toString(32)+":";return e.memoizedState=t},unstable_isNewReconciler:!1},$p={readContext:ze,useCallback:tc,useContext:ze,useEffect:Wo,useImperativeHandle:ec,useInsertionEffect:Zu,useLayoutEffect:Ju,useMemo:nc,useReducer:hl,useRef:Ku,useState:function(){return hl(lr)},useDebugValue:$o,useDeferredValue:function(e){var t=Ne();return rc(t,Y.memoizedState,e)},useTransition:function(){var e=hl(lr)[0],t=Ne().memoizedState;return[e,t]},useMutableSource:Wu,useSyncExternalStore:$u,useId:ic,unstable_isNewReconciler:!1},Qp={readContext:ze,useCallback:tc,useContext:ze,useEffect:Wo,useImperativeHandle:ec,useInsertionEffect:Zu,useLayoutEffect:Ju,useMemo:nc,useReducer:ml,useRef:Ku,useState:function(){return ml(lr)},useDebugValue:$o,useDeferredValue:function(e){var t=Ne();return Y===null?t.memoizedState=e:rc(t,Y.memoizedState,e)},useTransition:function(){var e=ml(lr)[0],t=Ne().memoizedState;return[e,t]},useMutableSource:Wu,useSyncExternalStore:$u,useId:ic,unstable_isNewReconciler:!1};function Pe(e,t){if(e&&e.defaultProps){t=H({},t),e=e.defaultProps;for(var n in e)t[n]===void 0&&(t[n]=e[n]);return t}return t}function Kl(e,t,n,r){t=e.memoizedState,n=n(r,t),n=n==null?t:H({},t,n),e.memoizedState=n,e.lanes===0&&(e.updateQueue.baseState=n)}var Ni={isMounted:function(e){return(e=e._reactInternals)?Bt(e)===e:!1},enqueueSetState:function(e,t,n){e=e._reactInternals;var r=se(),i=yt(e),l=Xe(r,i);l.payload=t,n!=null&&(l.callback=n),t=mt(e,l,i),t!==null&&(Re(t,e,i,r),$r(t,e,i))},enqueueReplaceState:function(e,t,n){e=e._reactInternals;var r=se(),i=yt(e),l=Xe(r,i);l.tag=1,l.payload=t,n!=null&&(l.callback=n),t=mt(e,l,i),t!==null&&(Re(t,e,i,r),$r(t,e,i))},enqueueForceUpdate:function(e,t){e=e._reactInternals;var n=se(),r=yt(e),i=Xe(n,r);i.tag=2,t!=null&&(i.callback=t),t=mt(e,i,r),t!==null&&(Re(t,e,r,n),$r(t,e,r))}};function xa(e,t,n,r,i,l,o){return e=e.stateNode,typeof e.shouldComponentUpdate=="function"?e.shouldComponentUpdate(r,l,o):t.prototype&&t.prototype.isPureReactComponent?!Jn(n,r)||!Jn(i,l):!0}function ac(e,t,n){var r=!1,i=wt,l=t.contextType;return typeof l=="object"&&l!==null?l=ze(l):(i=pe(t)?Mt:ie.current,r=t.contextTypes,l=(r=r!=null)?un(e,i):wt),t=new t(n,l),e.memoizedState=t.state!==null&&t.state!==void 0?t.state:null,t.updater=Ni,e.stateNode=t,t._reactInternals=e,r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=i,e.__reactInternalMemoizedMaskedChildContext=l),t}function wa(e,t,n,r){e=t.state,typeof t.componentWillReceiveProps=="function"&&t.componentWillReceiveProps(n,r),typeof t.UNSAFE_componentWillReceiveProps=="function"&&t.UNSAFE_componentWillReceiveProps(n,r),t.state!==e&&Ni.enqueueReplaceState(t,t.state,null)}function Zl(e,t,n,r){var i=e.stateNode;i.props=n,i.state=e.memoizedState,i.refs={},Oo(e);var l=t.contextType;typeof l=="object"&&l!==null?i.context=ze(l):(l=pe(t)?Mt:ie.current,i.context=un(e,l)),i.state=e.memoizedState,l=t.getDerivedStateFromProps,typeof l=="function"&&(Kl(e,t,l,n),i.state=e.memoizedState),typeof t.getDerivedStateFromProps=="function"||typeof i.getSnapshotBeforeUpdate=="function"||typeof i.UNSAFE_componentWillMount!="function"&&typeof i.componentWillMount!="function"||(t=i.state,typeof i.componentWillMount=="function"&&i.componentWillMount(),typeof i.UNSAFE_componentWillMount=="function"&&i.UNSAFE_componentWillMount(),t!==i.state&&Ni.enqueueReplaceState(i,i.state,null),pi(e,n,i,r),i.state=e.memoizedState),typeof i.componentDidMount=="function"&&(e.flags|=4194308)}function fn(e,t){try{var n="",r=t;do n+=kd(r),r=r.return;while(r);var i=n}catch(l){i=`
Error generating stack: `+l.message+`
`+l.stack}return{value:e,source:t,stack:i,digest:null}}function gl(e,t,n){return{value:e,source:null,stack:n??null,digest:t??null}}function Jl(e,t){try{console.error(t.value)}catch(n){setTimeout(function(){throw n})}}var bp=typeof WeakMap=="function"?WeakMap:Map;function uc(e,t,n){n=Xe(-1,n),n.tag=3,n.payload={element:null};var r=t.value;return n.callback=function(){yi||(yi=!0,ao=r),Jl(e,t)},n}function cc(e,t,n){n=Xe(-1,n),n.tag=3;var r=e.type.getDerivedStateFromError;if(typeof r=="function"){var i=t.value;n.payload=function(){return r(i)},n.callback=function(){Jl(e,t)}}var l=e.stateNode;return l!==null&&typeof l.componentDidCatch=="function"&&(n.callback=function(){Jl(e,t),typeof r!="function"&&(gt===null?gt=new Set([this]):gt.add(this));var o=t.stack;this.componentDidCatch(t.value,{componentStack:o!==null?o:""})}),n}function ka(e,t,n){var r=e.pingCache;if(r===null){r=e.pingCache=new bp;var i=new Set;r.set(t,i)}else i=r.get(t),i===void 0&&(i=new Set,r.set(t,i));i.has(n)||(i.add(n),e=sf.bind(null,e,t,n),t.then(e,e))}function Sa(e){do{var t;if((t=e.tag===13)&&(t=e.memoizedState,t=t!==null?t.dehydrated!==null:!0),t)return e;e=e.return}while(e!==null);return null}function Ea(e,t,n,r,i){return e.mode&1?(e.flags|=65536,e.lanes=i,e):(e===t?e.flags|=65536:(e.flags|=128,n.flags|=131072,n.flags&=-52805,n.tag===1&&(n.alternate===null?n.tag=17:(t=Xe(-1,1),t.tag=2,mt(n,t,1))),n.lanes|=1),e)}var Yp=et.ReactCurrentOwner,ce=!1;function oe(e,t,n,r){t.child=e===null?Iu(t,null,n,r):dn(t,e.child,n,r)}function _a(e,t,n,r,i){n=n.render;var l=t.ref;return on(t,i),r=Vo(e,t,n,r,l,i),n=Ho(),e!==null&&!ce?(t.updateQueue=e.updateQueue,t.flags&=-2053,e.lanes&=~i,qe(e,t,i)):(I&&n&&Lo(t),t.flags|=1,oe(e,t,r,i),t.child)}function Ca(e,t,n,r,i){if(e===null){var l=n.type;return typeof l=="function"&&!Jo(l)&&l.defaultProps===void 0&&n.compare===null&&n.defaultProps===void 0?(t.tag=15,t.type=l,dc(e,t,l,r,i)):(e=Kr(n.type,null,r,t,t.mode,i),e.ref=t.ref,e.return=t,t.child=e)}if(l=e.child,!(e.lanes&i)){var o=l.memoizedProps;if(n=n.compare,n=n!==null?n:Jn,n(o,r)&&e.ref===t.ref)return qe(e,t,i)}return t.flags|=1,e=vt(l,r),e.ref=t.ref,e.return=t,t.child=e}function dc(e,t,n,r,i){if(e!==null){var l=e.memoizedProps;if(Jn(l,r)&&e.ref===t.ref)if(ce=!1,t.pendingProps=r=l,(e.lanes&i)!==0)e.flags&131072&&(ce=!0);else return t.lanes=e.lanes,qe(e,t,i)}return ql(e,t,n,r,i)}function pc(e,t,n){var r=t.pendingProps,i=r.children,l=e!==null?e.memoizedState:null;if(r.mode==="hidden")if(!(t.mode&1))t.memoizedState={baseLanes:0,cachePool:null,transitions:null},R(en,ge),ge|=n;else{if(!(n&1073741824))return e=l!==null?l.baseLanes|n:n,t.lanes=t.childLanes=1073741824,t.memoizedState={baseLanes:e,cachePool:null,transitions:null},t.updateQueue=null,R(en,ge),ge|=e,null;t.memoizedState={baseLanes:0,cachePool:null,transitions:null},r=l!==null?l.baseLanes:n,R(en,ge),ge|=r}else l!==null?(r=l.baseLanes|n,t.memoizedState=null):r=n,R(en,ge),ge|=r;return oe(e,t,i,n),t.child}function fc(e,t){var n=t.ref;(e===null&&n!==null||e!==null&&e.ref!==n)&&(t.flags|=512,t.flags|=2097152)}function ql(e,t,n,r,i){var l=pe(n)?Mt:ie.current;return l=un(t,l),on(t,i),n=Vo(e,t,n,r,l,i),r=Ho(),e!==null&&!ce?(t.updateQueue=e.updateQueue,t.flags&=-2053,e.lanes&=~i,qe(e,t,i)):(I&&r&&Lo(t),t.flags|=1,oe(e,t,n,i),t.child)}function Fa(e,t,n,r,i){if(pe(n)){var l=!0;si(t)}else l=!1;if(on(t,i),t.stateNode===null)Yr(e,t),ac(t,n,r),Zl(t,n,r,i),r=!0;else if(e===null){var o=t.stateNode,s=t.memoizedProps;o.props=s;var a=o.context,d=n.contextType;typeof d=="object"&&d!==null?d=ze(d):(d=pe(n)?Mt:ie.current,d=un(t,d));var g=n.getDerivedStateFromProps,m=typeof g=="function"||typeof o.getSnapshotBeforeUpdate=="function";m||typeof o.UNSAFE_componentWillReceiveProps!="function"&&typeof o.componentWillReceiveProps!="function"||(s!==r||a!==d)&&wa(t,o,r,d),ot=!1;var h=t.memoizedState;o.state=h,pi(t,r,o,i),a=t.memoizedState,s!==r||h!==a||de.current||ot?(typeof g=="function"&&(Kl(t,n,g,r),a=t.memoizedState),(s=ot||xa(t,n,s,r,h,a,d))?(m||typeof o.UNSAFE_componentWillMount!="function"&&typeof o.componentWillMount!="function"||(typeof o.componentWillMount=="function"&&o.componentWillMount(),typeof o.UNSAFE_componentWillMount=="function"&&o.UNSAFE_componentWillMount()),typeof o.componentDidMount=="function"&&(t.flags|=4194308)):(typeof o.componentDidMount=="function"&&(t.flags|=4194308),t.memoizedProps=r,t.memoizedState=a),o.props=r,o.state=a,o.context=d,r=s):(typeof o.componentDidMount=="function"&&(t.flags|=4194308),r=!1)}else{o=t.stateNode,Vu(e,t),s=t.memoizedProps,d=t.type===t.elementType?s:Pe(t.type,s),o.props=d,m=t.pendingProps,h=o.context,a=n.contextType,typeof a=="object"&&a!==null?a=ze(a):(a=pe(n)?Mt:ie.current,a=un(t,a));var E=n.getDerivedStateFromProps;(g=typeof E=="function"||typeof o.getSnapshotBeforeUpdate=="function")||typeof o.UNSAFE_componentWillReceiveProps!="function"&&typeof o.componentWillReceiveProps!="function"||(s!==m||h!==a)&&wa(t,o,r,a),ot=!1,h=t.memoizedState,o.state=h,pi(t,r,o,i);var _=t.memoizedState;s!==m||h!==_||de.current||ot?(typeof E=="function"&&(Kl(t,n,E,r),_=t.memoizedState),(d=ot||xa(t,n,d,r,h,_,a)||!1)?(g||typeof o.UNSAFE_componentWillUpdate!="function"&&typeof o.componentWillUpdate!="function"||(typeof o.componentWillUpdate=="function"&&o.componentWillUpdate(r,_,a),typeof o.UNSAFE_componentWillUpdate=="function"&&o.UNSAFE_componentWillUpdate(r,_,a)),typeof o.componentDidUpdate=="function"&&(t.flags|=4),typeof o.getSnapshotBeforeUpdate=="function"&&(t.flags|=1024)):(typeof o.componentDidUpdate!="function"||s===e.memoizedProps&&h===e.memoizedState||(t.flags|=4),typeof o.getSnapshotBeforeUpdate!="function"||s===e.memoizedProps&&h===e.memoizedState||(t.flags|=1024),t.memoizedProps=r,t.memoizedState=_),o.props=r,o.state=_,o.context=a,r=d):(typeof o.componentDidUpdate!="function"||s===e.memoizedProps&&h===e.memoizedState||(t.flags|=4),typeof o.getSnapshotBeforeUpdate!="function"||s===e.memoizedProps&&h===e.memoizedState||(t.flags|=1024),r=!1)}return eo(e,t,n,r,l,i)}function eo(e,t,n,r,i,l){fc(e,t);var o=(t.flags&128)!==0;if(!r&&!o)return i&&da(t,n,!1),qe(e,t,l);r=t.stateNode,Yp.current=t;var s=o&&typeof n.getDerivedStateFromError!="function"?null:r.render();return t.flags|=1,e!==null&&o?(t.child=dn(t,e.child,null,l),t.child=dn(t,null,s,l)):oe(e,t,s,l),t.memoizedState=r.state,i&&da(t,n,!0),t.child}function hc(e){var t=e.stateNode;t.pendingContext?ca(e,t.pendingContext,t.pendingContext!==t.context):t.context&&ca(e,t.context,!1),jo(e,t.containerInfo)}function za(e,t,n,r,i){return cn(),Po(i),t.flags|=256,oe(e,t,n,r),t.child}var to={dehydrated:null,treeContext:null,retryLane:0};function no(e){return{baseLanes:e,cachePool:null,transitions:null}}function mc(e,t,n){var r=t.pendingProps,i=U.current,l=!1,o=(t.flags&128)!==0,s;if((s=o)||(s=e!==null&&e.memoizedState===null?!1:(i&2)!==0),s?(l=!0,t.flags&=-129):(e===null||e.memoizedState!==null)&&(i|=1),R(U,i&1),e===null)return Gl(t),e=t.memoizedState,e!==null&&(e=e.dehydrated,e!==null)?(t.mode&1?e.data==="$!"?t.lanes=8:t.lanes=1073741824:t.lanes=1,null):(o=r.children,e=r.fallback,l?(r=t.mode,l=t.child,o={mode:"hidden",children:o},!(r&1)&&l!==null?(l.childLanes=0,l.pendingProps=o):l=Pi(o,r,0,null),e=Pt(e,r,n,null),l.return=t,e.return=t,l.sibling=e,t.child=l,t.child.memoizedState=no(n),t.memoizedState=to,e):Qo(t,o));if(i=e.memoizedState,i!==null&&(s=i.dehydrated,s!==null))return Gp(e,t,o,r,s,i,n);if(l){l=r.fallback,o=t.mode,i=e.child,s=i.sibling;var a={mode:"hidden",children:r.children};return!(o&1)&&t.child!==i?(r=t.child,r.childLanes=0,r.pendingProps=a,t.deletions=null):(r=vt(i,a),r.subtreeFlags=i.subtreeFlags&14680064),s!==null?l=vt(s,l):(l=Pt(l,o,n,null),l.flags|=2),l.return=t,r.return=t,r.sibling=l,t.child=r,r=l,l=t.child,o=e.child.memoizedState,o=o===null?no(n):{baseLanes:o.baseLanes|n,cachePool:null,transitions:o.transitions},l.memoizedState=o,l.childLanes=e.childLanes&~n,t.memoizedState=to,r}return l=e.child,e=l.sibling,r=vt(l,{mode:"visible",children:r.children}),!(t.mode&1)&&(r.lanes=n),r.return=t,r.sibling=null,e!==null&&(n=t.deletions,n===null?(t.deletions=[e],t.flags|=16):n.push(e)),t.child=r,t.memoizedState=null,r}function Qo(e,t){return t=Pi({mode:"visible",children:t},e.mode,0,null),t.return=e,e.child=t}function Br(e,t,n,r){return r!==null&&Po(r),dn(t,e.child,null,n),e=Qo(t,t.pendingProps.children),e.flags|=2,t.memoizedState=null,e}function Gp(e,t,n,r,i,l,o){if(n)return t.flags&256?(t.flags&=-257,r=gl(Error(k(422))),Br(e,t,o,r)):t.memoizedState!==null?(t.child=e.child,t.flags|=128,null):(l=r.fallback,i=t.mode,r=Pi({mode:"visible",children:r.children},i,0,null),l=Pt(l,i,o,null),l.flags|=2,r.return=t,l.return=t,r.sibling=l,t.child=r,t.mode&1&&dn(t,e.child,null,o),t.child.memoizedState=no(o),t.memoizedState=to,l);if(!(t.mode&1))return Br(e,t,o,null);if(i.data==="$!"){if(r=i.nextSibling&&i.nextSibling.dataset,r)var s=r.dgst;return r=s,l=Error(k(419)),r=gl(l,r,void 0),Br(e,t,o,r)}if(s=(o&e.childLanes)!==0,ce||s){if(r=K,r!==null){switch(o&-o){case 4:i=2;break;case 16:i=8;break;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:i=32;break;case 536870912:i=268435456;break;default:i=0}i=i&(r.suspendedLanes|o)?0:i,i!==0&&i!==l.retryLane&&(l.retryLane=i,Je(e,i),Re(r,e,i,-1))}return Zo(),r=gl(Error(k(421))),Br(e,t,o,r)}return i.data==="$?"?(t.flags|=128,t.child=e.child,t=af.bind(null,e),i._reactRetry=t,null):(e=l.treeContext,ye=ht(i.nextSibling),ve=t,I=!0,De=null,e!==null&&(Ee[_e++]=Ye,Ee[_e++]=Ge,Ee[_e++]=Dt,Ye=e.id,Ge=e.overflow,Dt=t),t=Qo(t,r.children),t.flags|=4096,t)}function Na(e,t,n){e.lanes|=t;var r=e.alternate;r!==null&&(r.lanes|=t),Xl(e.return,t,n)}function yl(e,t,n,r,i){var l=e.memoizedState;l===null?e.memoizedState={isBackwards:t,rendering:null,renderingStartTime:0,last:r,tail:n,tailMode:i}:(l.isBackwards=t,l.rendering=null,l.renderingStartTime=0,l.last=r,l.tail=n,l.tailMode=i)}function gc(e,t,n){var r=t.pendingProps,i=r.revealOrder,l=r.tail;if(oe(e,t,r.children,n),r=U.current,r&2)r=r&1|2,t.flags|=128;else{if(e!==null&&e.flags&128)e:for(e=t.child;e!==null;){if(e.tag===13)e.memoizedState!==null&&Na(e,n,t);else if(e.tag===19)Na(e,n,t);else if(e.child!==null){e.child.return=e,e=e.child;continue}if(e===t)break e;for(;e.sibling===null;){if(e.return===null||e.return===t)break e;e=e.return}e.sibling.return=e.return,e=e.sibling}r&=1}if(R(U,r),!(t.mode&1))t.memoizedState=null;else switch(i){case"forwards":for(n=t.child,i=null;n!==null;)e=n.alternate,e!==null&&fi(e)===null&&(i=n),n=n.sibling;n=i,n===null?(i=t.child,t.child=null):(i=n.sibling,n.sibling=null),yl(t,!1,i,n,l);break;case"backwards":for(n=null,i=t.child,t.child=null;i!==null;){if(e=i.alternate,e!==null&&fi(e)===null){t.child=i;break}e=i.sibling,i.sibling=n,n=i,i=e}yl(t,!0,n,null,l);break;case"together":yl(t,!1,null,null,void 0);break;default:t.memoizedState=null}return t.child}function Yr(e,t){!(t.mode&1)&&e!==null&&(e.alternate=null,t.alternate=null,t.flags|=2)}function qe(e,t,n){if(e!==null&&(t.dependencies=e.dependencies),Rt|=t.lanes,!(n&t.childLanes))return null;if(e!==null&&t.child!==e.child)throw Error(k(153));if(t.child!==null){for(e=t.child,n=vt(e,e.pendingProps),t.child=n,n.return=t;e.sibling!==null;)e=e.sibling,n=n.sibling=vt(e,e.pendingProps),n.return=t;n.sibling=null}return t.child}function Xp(e,t,n){switch(t.tag){case 3:hc(t),cn();break;case 5:Hu(t);break;case 1:pe(t.type)&&si(t);break;case 4:jo(t,t.stateNode.containerInfo);break;case 10:var r=t.type._context,i=t.memoizedProps.value;R(ci,r._currentValue),r._currentValue=i;break;case 13:if(r=t.memoizedState,r!==null)return r.dehydrated!==null?(R(U,U.current&1),t.flags|=128,null):n&t.child.childLanes?mc(e,t,n):(R(U,U.current&1),e=qe(e,t,n),e!==null?e.sibling:null);R(U,U.current&1);break;case 19:if(r=(n&t.childLanes)!==0,e.flags&128){if(r)return gc(e,t,n);t.flags|=128}if(i=t.memoizedState,i!==null&&(i.rendering=null,i.tail=null,i.lastEffect=null),R(U,U.current),r)break;return null;case 22:case 23:return t.lanes=0,pc(e,t,n)}return qe(e,t,n)}var yc,ro,vc,xc;yc=function(e,t){for(var n=t.child;n!==null;){if(n.tag===5||n.tag===6)e.appendChild(n.stateNode);else if(n.tag!==4&&n.child!==null){n.child.return=n,n=n.child;continue}if(n===t)break;for(;n.sibling===null;){if(n.return===null||n.return===t)return;n=n.return}n.sibling.return=n.return,n=n.sibling}};ro=function(){};vc=function(e,t,n,r){var i=e.memoizedProps;if(i!==r){e=t.stateNode,Lt(He.current);var l=null;switch(n){case"input":i=Cl(e,i),r=Cl(e,r),l=[];break;case"select":i=H({},i,{value:void 0}),r=H({},r,{value:void 0}),l=[];break;case"textarea":i=Nl(e,i),r=Nl(e,r),l=[];break;default:typeof i.onClick!="function"&&typeof r.onClick=="function"&&(e.onclick=li)}Tl(n,r);var o;n=null;for(d in i)if(!r.hasOwnProperty(d)&&i.hasOwnProperty(d)&&i[d]!=null)if(d==="style"){var s=i[d];for(o in s)s.hasOwnProperty(o)&&(n||(n={}),n[o]="")}else d!=="dangerouslySetInnerHTML"&&d!=="children"&&d!=="suppressContentEditableWarning"&&d!=="suppressHydrationWarning"&&d!=="autoFocus"&&(Qn.hasOwnProperty(d)?l||(l=[]):(l=l||[]).push(d,null));for(d in r){var a=r[d];if(s=i!=null?i[d]:void 0,r.hasOwnProperty(d)&&a!==s&&(a!=null||s!=null))if(d==="style")if(s){for(o in s)!s.hasOwnProperty(o)||a&&a.hasOwnProperty(o)||(n||(n={}),n[o]="");for(o in a)a.hasOwnProperty(o)&&s[o]!==a[o]&&(n||(n={}),n[o]=a[o])}else n||(l||(l=[]),l.push(d,n)),n=a;else d==="dangerouslySetInnerHTML"?(a=a?a.__html:void 0,s=s?s.__html:void 0,a!=null&&s!==a&&(l=l||[]).push(d,a)):d==="children"?typeof a!="string"&&typeof a!="number"||(l=l||[]).push(d,""+a):d!=="suppressContentEditableWarning"&&d!=="suppressHydrationWarning"&&(Qn.hasOwnProperty(d)?(a!=null&&d==="onScroll"&&O("scroll",e),l||s===a||(l=[])):(l=l||[]).push(d,a))}n&&(l=l||[]).push("style",n);var d=l;(t.updateQueue=d)&&(t.flags|=4)}};xc=function(e,t,n,r){n!==r&&(t.flags|=4)};function Ln(e,t){if(!I)switch(e.tailMode){case"hidden":t=e.tail;for(var n=null;t!==null;)t.alternate!==null&&(n=t),t=t.sibling;n===null?e.tail=null:n.sibling=null;break;case"collapsed":n=e.tail;for(var r=null;n!==null;)n.alternate!==null&&(r=n),n=n.sibling;r===null?t||e.tail===null?e.tail=null:e.tail.sibling=null:r.sibling=null}}function ne(e){var t=e.alternate!==null&&e.alternate.child===e.child,n=0,r=0;if(t)for(var i=e.child;i!==null;)n|=i.lanes|i.childLanes,r|=i.subtreeFlags&14680064,r|=i.flags&14680064,i.return=e,i=i.sibling;else for(i=e.child;i!==null;)n|=i.lanes|i.childLanes,r|=i.subtreeFlags,r|=i.flags,i.return=e,i=i.sibling;return e.subtreeFlags|=r,e.childLanes=n,t}function Kp(e,t,n){var r=t.pendingProps;switch(To(t),t.tag){case 2:case 16:case 15:case 0:case 11:case 7:case 8:case 12:case 9:case 14:return ne(t),null;case 1:return pe(t.type)&&oi(),ne(t),null;case 3:return r=t.stateNode,pn(),j(de),j(ie),Io(),r.pendingContext&&(r.context=r.pendingContext,r.pendingContext=null),(e===null||e.child===null)&&(Or(t)?t.flags|=4:e===null||e.memoizedState.isDehydrated&&!(t.flags&256)||(t.flags|=1024,De!==null&&(po(De),De=null))),ro(e,t),ne(t),null;case 5:Bo(t);var i=Lt(rr.current);if(n=t.type,e!==null&&t.stateNode!=null)vc(e,t,n,r,i),e.ref!==t.ref&&(t.flags|=512,t.flags|=2097152);else{if(!r){if(t.stateNode===null)throw Error(k(166));return ne(t),null}if(e=Lt(He.current),Or(t)){r=t.stateNode,n=t.type;var l=t.memoizedProps;switch(r[Ue]=t,r[tr]=l,e=(t.mode&1)!==0,n){case"dialog":O("cancel",r),O("close",r);break;case"iframe":case"object":case"embed":O("load",r);break;case"video":case"audio":for(i=0;i<Rn.length;i++)O(Rn[i],r);break;case"source":O("error",r);break;case"img":case"image":case"link":O("error",r),O("load",r);break;case"details":O("toggle",r);break;case"input":Os(r,l),O("invalid",r);break;case"select":r._wrapperState={wasMultiple:!!l.multiple},O("invalid",r);break;case"textarea":Bs(r,l),O("invalid",r)}Tl(n,l),i=null;for(var o in l)if(l.hasOwnProperty(o)){var s=l[o];o==="children"?typeof s=="string"?r.textContent!==s&&(l.suppressHydrationWarning!==!0&&Rr(r.textContent,s,e),i=["children",s]):typeof s=="number"&&r.textContent!==""+s&&(l.suppressHydrationWarning!==!0&&Rr(r.textContent,s,e),i=["children",""+s]):Qn.hasOwnProperty(o)&&s!=null&&o==="onScroll"&&O("scroll",r)}switch(n){case"input":Er(r),js(r,l,!0);break;case"textarea":Er(r),Is(r);break;case"select":case"option":break;default:typeof l.onClick=="function"&&(r.onclick=li)}r=i,t.updateQueue=r,r!==null&&(t.flags|=4)}else{o=i.nodeType===9?i:i.ownerDocument,e==="http://www.w3.org/1999/xhtml"&&(e=Ya(n)),e==="http://www.w3.org/1999/xhtml"?n==="script"?(e=o.createElement("div"),e.innerHTML="<script><\/script>",e=e.removeChild(e.firstChild)):typeof r.is=="string"?e=o.createElement(n,{is:r.is}):(e=o.createElement(n),n==="select"&&(o=e,r.multiple?o.multiple=!0:r.size&&(o.size=r.size))):e=o.createElementNS(e,n),e[Ue]=t,e[tr]=r,yc(e,t,!1,!1),t.stateNode=e;e:{switch(o=Pl(n,r),n){case"dialog":O("cancel",e),O("close",e),i=r;break;case"iframe":case"object":case"embed":O("load",e),i=r;break;case"video":case"audio":for(i=0;i<Rn.length;i++)O(Rn[i],e);i=r;break;case"source":O("error",e),i=r;break;case"img":case"image":case"link":O("error",e),O("load",e),i=r;break;case"details":O("toggle",e),i=r;break;case"input":Os(e,r),i=Cl(e,r),O("invalid",e);break;case"option":i=r;break;case"select":e._wrapperState={wasMultiple:!!r.multiple},i=H({},r,{value:void 0}),O("invalid",e);break;case"textarea":Bs(e,r),i=Nl(e,r),O("invalid",e);break;default:i=r}Tl(n,i),s=i;for(l in s)if(s.hasOwnProperty(l)){var a=s[l];l==="style"?Ka(e,a):l==="dangerouslySetInnerHTML"?(a=a?a.__html:void 0,a!=null&&Ga(e,a)):l==="children"?typeof a=="string"?(n!=="textarea"||a!=="")&&bn(e,a):typeof a=="number"&&bn(e,""+a):l!=="suppressContentEditableWarning"&&l!=="suppressHydrationWarning"&&l!=="autoFocus"&&(Qn.hasOwnProperty(l)?a!=null&&l==="onScroll"&&O("scroll",e):a!=null&&mo(e,l,a,o))}switch(n){case"input":Er(e),js(e,r,!1);break;case"textarea":Er(e),Is(e);break;case"option":r.value!=null&&e.setAttribute("value",""+xt(r.value));break;case"select":e.multiple=!!r.multiple,l=r.value,l!=null?tn(e,!!r.multiple,l,!1):r.defaultValue!=null&&tn(e,!!r.multiple,r.defaultValue,!0);break;default:typeof i.onClick=="function"&&(e.onclick=li)}switch(n){case"button":case"input":case"select":case"textarea":r=!!r.autoFocus;break e;case"img":r=!0;break e;default:r=!1}}r&&(t.flags|=4)}t.ref!==null&&(t.flags|=512,t.flags|=2097152)}return ne(t),null;case 6:if(e&&t.stateNode!=null)xc(e,t,e.memoizedProps,r);else{if(typeof r!="string"&&t.stateNode===null)throw Error(k(166));if(n=Lt(rr.current),Lt(He.current),Or(t)){if(r=t.stateNode,n=t.memoizedProps,r[Ue]=t,(l=r.nodeValue!==n)&&(e=ve,e!==null))switch(e.tag){case 3:Rr(r.nodeValue,n,(e.mode&1)!==0);break;case 5:e.memoizedProps.suppressHydrationWarning!==!0&&Rr(r.nodeValue,n,(e.mode&1)!==0)}l&&(t.flags|=4)}else r=(n.nodeType===9?n:n.ownerDocument).createTextNode(r),r[Ue]=t,t.stateNode=r}return ne(t),null;case 13:if(j(U),r=t.memoizedState,e===null||e.memoizedState!==null&&e.memoizedState.dehydrated!==null){if(I&&ye!==null&&t.mode&1&&!(t.flags&128))ju(),cn(),t.flags|=98560,l=!1;else if(l=Or(t),r!==null&&r.dehydrated!==null){if(e===null){if(!l)throw Error(k(318));if(l=t.memoizedState,l=l!==null?l.dehydrated:null,!l)throw Error(k(317));l[Ue]=t}else cn(),!(t.flags&128)&&(t.memoizedState=null),t.flags|=4;ne(t),l=!1}else De!==null&&(po(De),De=null),l=!0;if(!l)return t.flags&65536?t:null}return t.flags&128?(t.lanes=n,t):(r=r!==null,r!==(e!==null&&e.memoizedState!==null)&&r&&(t.child.flags|=8192,t.mode&1&&(e===null||U.current&1?G===0&&(G=3):Zo())),t.updateQueue!==null&&(t.flags|=4),ne(t),null);case 4:return pn(),ro(e,t),e===null&&qn(t.stateNode.containerInfo),ne(t),null;case 10:return Ao(t.type._context),ne(t),null;case 17:return pe(t.type)&&oi(),ne(t),null;case 19:if(j(U),l=t.memoizedState,l===null)return ne(t),null;if(r=(t.flags&128)!==0,o=l.rendering,o===null)if(r)Ln(l,!1);else{if(G!==0||e!==null&&e.flags&128)for(e=t.child;e!==null;){if(o=fi(e),o!==null){for(t.flags|=128,Ln(l,!1),r=o.updateQueue,r!==null&&(t.updateQueue=r,t.flags|=4),t.subtreeFlags=0,r=n,n=t.child;n!==null;)l=n,e=r,l.flags&=14680066,o=l.alternate,o===null?(l.childLanes=0,l.lanes=e,l.child=null,l.subtreeFlags=0,l.memoizedProps=null,l.memoizedState=null,l.updateQueue=null,l.dependencies=null,l.stateNode=null):(l.childLanes=o.childLanes,l.lanes=o.lanes,l.child=o.child,l.subtreeFlags=0,l.deletions=null,l.memoizedProps=o.memoizedProps,l.memoizedState=o.memoizedState,l.updateQueue=o.updateQueue,l.type=o.type,e=o.dependencies,l.dependencies=e===null?null:{lanes:e.lanes,firstContext:e.firstContext}),n=n.sibling;return R(U,U.current&1|2),t.child}e=e.sibling}l.tail!==null&&Q()>hn&&(t.flags|=128,r=!0,Ln(l,!1),t.lanes=4194304)}else{if(!r)if(e=fi(o),e!==null){if(t.flags|=128,r=!0,n=e.updateQueue,n!==null&&(t.updateQueue=n,t.flags|=4),Ln(l,!0),l.tail===null&&l.tailMode==="hidden"&&!o.alternate&&!I)return ne(t),null}else 2*Q()-l.renderingStartTime>hn&&n!==1073741824&&(t.flags|=128,r=!0,Ln(l,!1),t.lanes=4194304);l.isBackwards?(o.sibling=t.child,t.child=o):(n=l.last,n!==null?n.sibling=o:t.child=o,l.last=o)}return l.tail!==null?(t=l.tail,l.rendering=t,l.tail=t.sibling,l.renderingStartTime=Q(),t.sibling=null,n=U.current,R(U,r?n&1|2:n&1),t):(ne(t),null);case 22:case 23:return Ko(),r=t.memoizedState!==null,e!==null&&e.memoizedState!==null!==r&&(t.flags|=8192),r&&t.mode&1?ge&1073741824&&(ne(t),t.subtreeFlags&6&&(t.flags|=8192)):ne(t),null;case 24:return null;case 25:return null}throw Error(k(156,t.tag))}function Zp(e,t){switch(To(t),t.tag){case 1:return pe(t.type)&&oi(),e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 3:return pn(),j(de),j(ie),Io(),e=t.flags,e&65536&&!(e&128)?(t.flags=e&-65537|128,t):null;case 5:return Bo(t),null;case 13:if(j(U),e=t.memoizedState,e!==null&&e.dehydrated!==null){if(t.alternate===null)throw Error(k(340));cn()}return e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 19:return j(U),null;case 4:return pn(),null;case 10:return Ao(t.type._context),null;case 22:case 23:return Ko(),null;case 24:return null;default:return null}}var Ir=!1,re=!1,Jp=typeof WeakSet=="function"?WeakSet:Set,F=null;function qt(e,t){var n=e.ref;if(n!==null)if(typeof n=="function")try{n(null)}catch(r){W(e,t,r)}else n.current=null}function io(e,t,n){try{n()}catch(r){W(e,t,r)}}var La=!1;function qp(e,t){if(Vl=ni,e=_u(),No(e)){if("selectionStart"in e)var n={start:e.selectionStart,end:e.selectionEnd};else e:{n=(n=e.ownerDocument)&&n.defaultView||window;var r=n.getSelection&&n.getSelection();if(r&&r.rangeCount!==0){n=r.anchorNode;var i=r.anchorOffset,l=r.focusNode;r=r.focusOffset;try{n.nodeType,l.nodeType}catch{n=null;break e}var o=0,s=-1,a=-1,d=0,g=0,m=e,h=null;t:for(;;){for(var E;m!==n||i!==0&&m.nodeType!==3||(s=o+i),m!==l||r!==0&&m.nodeType!==3||(a=o+r),m.nodeType===3&&(o+=m.nodeValue.length),(E=m.firstChild)!==null;)h=m,m=E;for(;;){if(m===e)break t;if(h===n&&++d===i&&(s=o),h===l&&++g===r&&(a=o),(E=m.nextSibling)!==null)break;m=h,h=m.parentNode}m=E}n=s===-1||a===-1?null:{start:s,end:a}}else n=null}n=n||{start:0,end:0}}else n=null;for(Hl={focusedElem:e,selectionRange:n},ni=!1,F=t;F!==null;)if(t=F,e=t.child,(t.subtreeFlags&1028)!==0&&e!==null)e.return=t,F=e;else for(;F!==null;){t=F;try{var _=t.alternate;if(t.flags&1024)switch(t.tag){case 0:case 11:case 15:break;case 1:if(_!==null){var C=_.memoizedProps,M=_.memoizedState,p=t.stateNode,u=p.getSnapshotBeforeUpdate(t.elementType===t.type?C:Pe(t.type,C),M);p.__reactInternalSnapshotBeforeUpdate=u}break;case 3:var f=t.stateNode.containerInfo;f.nodeType===1?f.textContent="":f.nodeType===9&&f.documentElement&&f.removeChild(f.documentElement);break;case 5:case 6:case 4:case 17:break;default:throw Error(k(163))}}catch(x){W(t,t.return,x)}if(e=t.sibling,e!==null){e.return=t.return,F=e;break}F=t.return}return _=La,La=!1,_}function Hn(e,t,n){var r=t.updateQueue;if(r=r!==null?r.lastEffect:null,r!==null){var i=r=r.next;do{if((i.tag&e)===e){var l=i.destroy;i.destroy=void 0,l!==void 0&&io(t,n,l)}i=i.next}while(i!==r)}}function Li(e,t){if(t=t.updateQueue,t=t!==null?t.lastEffect:null,t!==null){var n=t=t.next;do{if((n.tag&e)===e){var r=n.create;n.destroy=r()}n=n.next}while(n!==t)}}function lo(e){var t=e.ref;if(t!==null){var n=e.stateNode;switch(e.tag){case 5:e=n;break;default:e=n}typeof t=="function"?t(e):t.current=e}}function wc(e){var t=e.alternate;t!==null&&(e.alternate=null,wc(t)),e.child=null,e.deletions=null,e.sibling=null,e.tag===5&&(t=e.stateNode,t!==null&&(delete t[Ue],delete t[tr],delete t[Ql],delete t[Rp],delete t[Op])),e.stateNode=null,e.return=null,e.dependencies=null,e.memoizedProps=null,e.memoizedState=null,e.pendingProps=null,e.stateNode=null,e.updateQueue=null}function kc(e){return e.tag===5||e.tag===3||e.tag===4}function Ta(e){e:for(;;){for(;e.sibling===null;){if(e.return===null||kc(e.return))return null;e=e.return}for(e.sibling.return=e.return,e=e.sibling;e.tag!==5&&e.tag!==6&&e.tag!==18;){if(e.flags&2||e.child===null||e.tag===4)continue e;e.child.return=e,e=e.child}if(!(e.flags&2))return e.stateNode}}function oo(e,t,n){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?n.nodeType===8?n.parentNode.insertBefore(e,t):n.insertBefore(e,t):(n.nodeType===8?(t=n.parentNode,t.insertBefore(e,n)):(t=n,t.appendChild(e)),n=n._reactRootContainer,n!=null||t.onclick!==null||(t.onclick=li));else if(r!==4&&(e=e.child,e!==null))for(oo(e,t,n),e=e.sibling;e!==null;)oo(e,t,n),e=e.sibling}function so(e,t,n){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?n.insertBefore(e,t):n.appendChild(e);else if(r!==4&&(e=e.child,e!==null))for(so(e,t,n),e=e.sibling;e!==null;)so(e,t,n),e=e.sibling}var Z=null,Me=!1;function it(e,t,n){for(n=n.child;n!==null;)Sc(e,t,n),n=n.sibling}function Sc(e,t,n){if(Ve&&typeof Ve.onCommitFiberUnmount=="function")try{Ve.onCommitFiberUnmount(ki,n)}catch{}switch(n.tag){case 5:re||qt(n,t);case 6:var r=Z,i=Me;Z=null,it(e,t,n),Z=r,Me=i,Z!==null&&(Me?(e=Z,n=n.stateNode,e.nodeType===8?e.parentNode.removeChild(n):e.removeChild(n)):Z.removeChild(n.stateNode));break;case 18:Z!==null&&(Me?(e=Z,n=n.stateNode,e.nodeType===8?cl(e.parentNode,n):e.nodeType===1&&cl(e,n),Kn(e)):cl(Z,n.stateNode));break;case 4:r=Z,i=Me,Z=n.stateNode.containerInfo,Me=!0,it(e,t,n),Z=r,Me=i;break;case 0:case 11:case 14:case 15:if(!re&&(r=n.updateQueue,r!==null&&(r=r.lastEffect,r!==null))){i=r=r.next;do{var l=i,o=l.destroy;l=l.tag,o!==void 0&&(l&2||l&4)&&io(n,t,o),i=i.next}while(i!==r)}it(e,t,n);break;case 1:if(!re&&(qt(n,t),r=n.stateNode,typeof r.componentWillUnmount=="function"))try{r.props=n.memoizedProps,r.state=n.memoizedState,r.componentWillUnmount()}catch(s){W(n,t,s)}it(e,t,n);break;case 21:it(e,t,n);break;case 22:n.mode&1?(re=(r=re)||n.memoizedState!==null,it(e,t,n),re=r):it(e,t,n);break;default:it(e,t,n)}}function Pa(e){var t=e.updateQueue;if(t!==null){e.updateQueue=null;var n=e.stateNode;n===null&&(n=e.stateNode=new Jp),t.forEach(function(r){var i=uf.bind(null,e,r);n.has(r)||(n.add(r),r.then(i,i))})}}function Te(e,t){var n=t.deletions;if(n!==null)for(var r=0;r<n.length;r++){var i=n[r];try{var l=e,o=t,s=o;e:for(;s!==null;){switch(s.tag){case 5:Z=s.stateNode,Me=!1;break e;case 3:Z=s.stateNode.containerInfo,Me=!0;break e;case 4:Z=s.stateNode.containerInfo,Me=!0;break e}s=s.return}if(Z===null)throw Error(k(160));Sc(l,o,i),Z=null,Me=!1;var a=i.alternate;a!==null&&(a.return=null),i.return=null}catch(d){W(i,t,d)}}if(t.subtreeFlags&12854)for(t=t.child;t!==null;)Ec(t,e),t=t.sibling}function Ec(e,t){var n=e.alternate,r=e.flags;switch(e.tag){case 0:case 11:case 14:case 15:if(Te(t,e),Be(e),r&4){try{Hn(3,e,e.return),Li(3,e)}catch(C){W(e,e.return,C)}try{Hn(5,e,e.return)}catch(C){W(e,e.return,C)}}break;case 1:Te(t,e),Be(e),r&512&&n!==null&&qt(n,n.return);break;case 5:if(Te(t,e),Be(e),r&512&&n!==null&&qt(n,n.return),e.flags&32){var i=e.stateNode;try{bn(i,"")}catch(C){W(e,e.return,C)}}if(r&4&&(i=e.stateNode,i!=null)){var l=e.memoizedProps,o=n!==null?n.memoizedProps:l,s=e.type,a=e.updateQueue;if(e.updateQueue=null,a!==null)try{s==="input"&&l.type==="radio"&&l.name!=null&&Qa(i,l),Pl(s,o);var d=Pl(s,l);for(o=0;o<a.length;o+=2){var g=a[o],m=a[o+1];g==="style"?Ka(i,m):g==="dangerouslySetInnerHTML"?Ga(i,m):g==="children"?bn(i,m):mo(i,g,m,d)}switch(s){case"input":Fl(i,l);break;case"textarea":ba(i,l);break;case"select":var h=i._wrapperState.wasMultiple;i._wrapperState.wasMultiple=!!l.multiple;var E=l.value;E!=null?tn(i,!!l.multiple,E,!1):h!==!!l.multiple&&(l.defaultValue!=null?tn(i,!!l.multiple,l.defaultValue,!0):tn(i,!!l.multiple,l.multiple?[]:"",!1))}i[tr]=l}catch(C){W(e,e.return,C)}}break;case 6:if(Te(t,e),Be(e),r&4){if(e.stateNode===null)throw Error(k(162));i=e.stateNode,l=e.memoizedProps;try{i.nodeValue=l}catch(C){W(e,e.return,C)}}break;case 3:if(Te(t,e),Be(e),r&4&&n!==null&&n.memoizedState.isDehydrated)try{Kn(t.containerInfo)}catch(C){W(e,e.return,C)}break;case 4:Te(t,e),Be(e);break;case 13:Te(t,e),Be(e),i=e.child,i.flags&8192&&(l=i.memoizedState!==null,i.stateNode.isHidden=l,!l||i.alternate!==null&&i.alternate.memoizedState!==null||(Go=Q())),r&4&&Pa(e);break;case 22:if(g=n!==null&&n.memoizedState!==null,e.mode&1?(re=(d=re)||g,Te(t,e),re=d):Te(t,e),Be(e),r&8192){if(d=e.memoizedState!==null,(e.stateNode.isHidden=d)&&!g&&e.mode&1)for(F=e,g=e.child;g!==null;){for(m=F=g;F!==null;){switch(h=F,E=h.child,h.tag){case 0:case 11:case 14:case 15:Hn(4,h,h.return);break;case 1:qt(h,h.return);var _=h.stateNode;if(typeof _.componentWillUnmount=="function"){r=h,n=h.return;try{t=r,_.props=t.memoizedProps,_.state=t.memoizedState,_.componentWillUnmount()}catch(C){W(r,n,C)}}break;case 5:qt(h,h.return);break;case 22:if(h.memoizedState!==null){Da(m);continue}}E!==null?(E.return=h,F=E):Da(m)}g=g.sibling}e:for(g=null,m=e;;){if(m.tag===5){if(g===null){g=m;try{i=m.stateNode,d?(l=i.style,typeof l.setProperty=="function"?l.setProperty("display","none","important"):l.display="none"):(s=m.stateNode,a=m.memoizedProps.style,o=a!=null&&a.hasOwnProperty("display")?a.display:null,s.style.display=Xa("display",o))}catch(C){W(e,e.return,C)}}}else if(m.tag===6){if(g===null)try{m.stateNode.nodeValue=d?"":m.memoizedProps}catch(C){W(e,e.return,C)}}else if((m.tag!==22&&m.tag!==23||m.memoizedState===null||m===e)&&m.child!==null){m.child.return=m,m=m.child;continue}if(m===e)break e;for(;m.sibling===null;){if(m.return===null||m.return===e)break e;g===m&&(g=null),m=m.return}g===m&&(g=null),m.sibling.return=m.return,m=m.sibling}}break;case 19:Te(t,e),Be(e),r&4&&Pa(e);break;case 21:break;default:Te(t,e),Be(e)}}function Be(e){var t=e.flags;if(t&2){try{e:{for(var n=e.return;n!==null;){if(kc(n)){var r=n;break e}n=n.return}throw Error(k(160))}switch(r.tag){case 5:var i=r.stateNode;r.flags&32&&(bn(i,""),r.flags&=-33);var l=Ta(e);so(e,l,i);break;case 3:case 4:var o=r.stateNode.containerInfo,s=Ta(e);oo(e,s,o);break;default:throw Error(k(161))}}catch(a){W(e,e.return,a)}e.flags&=-3}t&4096&&(e.flags&=-4097)}function ef(e,t,n){F=e,_c(e,t,n)}function _c(e,t,n){for(var r=(e.mode&1)!==0;F!==null;){var i=F,l=i.child;if(i.tag===22&&r){var o=i.memoizedState!==null||Ir;if(!o){var s=i.alternate,a=s!==null&&s.memoizedState!==null||re;s=Ir;var d=re;if(Ir=o,(re=a)&&!d)for(F=i;F!==null;)o=F,a=o.child,o.tag===22&&o.memoizedState!==null?Aa(i):a!==null?(a.return=o,F=a):Aa(i);for(;l!==null;)F=l,_c(l,t,n),l=l.sibling;F=i,Ir=s,re=d}Ma(e,t,n)}else i.subtreeFlags&8772&&l!==null?(l.return=i,F=l):Ma(e,t,n)}}function Ma(e){for(;F!==null;){var t=F;if(t.flags&8772){var n=t.alternate;try{if(t.flags&8772)switch(t.tag){case 0:case 11:case 15:re||Li(5,t);break;case 1:var r=t.stateNode;if(t.flags&4&&!re)if(n===null)r.componentDidMount();else{var i=t.elementType===t.type?n.memoizedProps:Pe(t.type,n.memoizedProps);r.componentDidUpdate(i,n.memoizedState,r.__reactInternalSnapshotBeforeUpdate)}var l=t.updateQueue;l!==null&&ga(t,l,r);break;case 3:var o=t.updateQueue;if(o!==null){if(n=null,t.child!==null)switch(t.child.tag){case 5:n=t.child.stateNode;break;case 1:n=t.child.stateNode}ga(t,o,n)}break;case 5:var s=t.stateNode;if(n===null&&t.flags&4){n=s;var a=t.memoizedProps;switch(t.type){case"button":case"input":case"select":case"textarea":a.autoFocus&&n.focus();break;case"img":a.src&&(n.src=a.src)}}break;case 6:break;case 4:break;case 12:break;case 13:if(t.memoizedState===null){var d=t.alternate;if(d!==null){var g=d.memoizedState;if(g!==null){var m=g.dehydrated;m!==null&&Kn(m)}}}break;case 19:case 17:case 21:case 22:case 23:case 25:break;default:throw Error(k(163))}re||t.flags&512&&lo(t)}catch(h){W(t,t.return,h)}}if(t===e){F=null;break}if(n=t.sibling,n!==null){n.return=t.return,F=n;break}F=t.return}}function Da(e){for(;F!==null;){var t=F;if(t===e){F=null;break}var n=t.sibling;if(n!==null){n.return=t.return,F=n;break}F=t.return}}function Aa(e){for(;F!==null;){var t=F;try{switch(t.tag){case 0:case 11:case 15:var n=t.return;try{Li(4,t)}catch(a){W(t,n,a)}break;case 1:var r=t.stateNode;if(typeof r.componentDidMount=="function"){var i=t.return;try{r.componentDidMount()}catch(a){W(t,i,a)}}var l=t.return;try{lo(t)}catch(a){W(t,l,a)}break;case 5:var o=t.return;try{lo(t)}catch(a){W(t,o,a)}}}catch(a){W(t,t.return,a)}if(t===e){F=null;break}var s=t.sibling;if(s!==null){s.return=t.return,F=s;break}F=t.return}}var tf=Math.ceil,gi=et.ReactCurrentDispatcher,bo=et.ReactCurrentOwner,Fe=et.ReactCurrentBatchConfig,T=0,K=null,b=null,J=0,ge=0,en=St(0),G=0,sr=null,Rt=0,Ti=0,Yo=0,Wn=null,ue=null,Go=0,hn=1/0,Qe=null,yi=!1,ao=null,gt=null,Ur=!1,ct=null,vi=0,$n=0,uo=null,Gr=-1,Xr=0;function se(){return T&6?Q():Gr!==-1?Gr:Gr=Q()}function yt(e){return e.mode&1?T&2&&J!==0?J&-J:Bp.transition!==null?(Xr===0&&(Xr=au()),Xr):(e=D,e!==0||(e=window.event,e=e===void 0?16:mu(e.type)),e):1}function Re(e,t,n,r){if(50<$n)throw $n=0,uo=null,Error(k(185));ar(e,n,r),(!(T&2)||e!==K)&&(e===K&&(!(T&2)&&(Ti|=n),G===4&&at(e,J)),fe(e,r),n===1&&T===0&&!(t.mode&1)&&(hn=Q()+500,Fi&&Et()))}function fe(e,t){var n=e.callbackNode;Ud(e,t);var r=ti(e,e===K?J:0);if(r===0)n!==null&&Hs(n),e.callbackNode=null,e.callbackPriority=0;else if(t=r&-r,e.callbackPriority!==t){if(n!=null&&Hs(n),t===1)e.tag===0?jp(Ra.bind(null,e)):Au(Ra.bind(null,e)),Dp(function(){!(T&6)&&Et()}),n=null;else{switch(uu(r)){case 1:n=wo;break;case 4:n=ou;break;case 16:n=ei;break;case 536870912:n=su;break;default:n=ei}n=Mc(n,Cc.bind(null,e))}e.callbackPriority=t,e.callbackNode=n}}function Cc(e,t){if(Gr=-1,Xr=0,T&6)throw Error(k(327));var n=e.callbackNode;if(sn()&&e.callbackNode!==n)return null;var r=ti(e,e===K?J:0);if(r===0)return null;if(r&30||r&e.expiredLanes||t)t=xi(e,r);else{t=r;var i=T;T|=2;var l=zc();(K!==e||J!==t)&&(Qe=null,hn=Q()+500,Tt(e,t));do try{lf();break}catch(s){Fc(e,s)}while(!0);Do(),gi.current=l,T=i,b!==null?t=0:(K=null,J=0,t=G)}if(t!==0){if(t===2&&(i=Ol(e),i!==0&&(r=i,t=co(e,i))),t===1)throw n=sr,Tt(e,0),at(e,r),fe(e,Q()),n;if(t===6)at(e,r);else{if(i=e.current.alternate,!(r&30)&&!nf(i)&&(t=xi(e,r),t===2&&(l=Ol(e),l!==0&&(r=l,t=co(e,l))),t===1))throw n=sr,Tt(e,0),at(e,r),fe(e,Q()),n;switch(e.finishedWork=i,e.finishedLanes=r,t){case 0:case 1:throw Error(k(345));case 2:Ft(e,ue,Qe);break;case 3:if(at(e,r),(r&130023424)===r&&(t=Go+500-Q(),10<t)){if(ti(e,0)!==0)break;if(i=e.suspendedLanes,(i&r)!==r){se(),e.pingedLanes|=e.suspendedLanes&i;break}e.timeoutHandle=$l(Ft.bind(null,e,ue,Qe),t);break}Ft(e,ue,Qe);break;case 4:if(at(e,r),(r&4194240)===r)break;for(t=e.eventTimes,i=-1;0<r;){var o=31-Ae(r);l=1<<o,o=t[o],o>i&&(i=o),r&=~l}if(r=i,r=Q()-r,r=(120>r?120:480>r?480:1080>r?1080:1920>r?1920:3e3>r?3e3:4320>r?4320:1960*tf(r/1960))-r,10<r){e.timeoutHandle=$l(Ft.bind(null,e,ue,Qe),r);break}Ft(e,ue,Qe);break;case 5:Ft(e,ue,Qe);break;default:throw Error(k(329))}}}return fe(e,Q()),e.callbackNode===n?Cc.bind(null,e):null}function co(e,t){var n=Wn;return e.current.memoizedState.isDehydrated&&(Tt(e,t).flags|=256),e=xi(e,t),e!==2&&(t=ue,ue=n,t!==null&&po(t)),e}function po(e){ue===null?ue=e:ue.push.apply(ue,e)}function nf(e){for(var t=e;;){if(t.flags&16384){var n=t.updateQueue;if(n!==null&&(n=n.stores,n!==null))for(var r=0;r<n.length;r++){var i=n[r],l=i.getSnapshot;i=i.value;try{if(!Oe(l(),i))return!1}catch{return!1}}}if(n=t.child,t.subtreeFlags&16384&&n!==null)n.return=t,t=n;else{if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return!0;t=t.return}t.sibling.return=t.return,t=t.sibling}}return!0}function at(e,t){for(t&=~Yo,t&=~Ti,e.suspendedLanes|=t,e.pingedLanes&=~t,e=e.expirationTimes;0<t;){var n=31-Ae(t),r=1<<n;e[n]=-1,t&=~r}}function Ra(e){if(T&6)throw Error(k(327));sn();var t=ti(e,0);if(!(t&1))return fe(e,Q()),null;var n=xi(e,t);if(e.tag!==0&&n===2){var r=Ol(e);r!==0&&(t=r,n=co(e,r))}if(n===1)throw n=sr,Tt(e,0),at(e,t),fe(e,Q()),n;if(n===6)throw Error(k(345));return e.finishedWork=e.current.alternate,e.finishedLanes=t,Ft(e,ue,Qe),fe(e,Q()),null}function Xo(e,t){var n=T;T|=1;try{return e(t)}finally{T=n,T===0&&(hn=Q()+500,Fi&&Et())}}function Ot(e){ct!==null&&ct.tag===0&&!(T&6)&&sn();var t=T;T|=1;var n=Fe.transition,r=D;try{if(Fe.transition=null,D=1,e)return e()}finally{D=r,Fe.transition=n,T=t,!(T&6)&&Et()}}function Ko(){ge=en.current,j(en)}function Tt(e,t){e.finishedWork=null,e.finishedLanes=0;var n=e.timeoutHandle;if(n!==-1&&(e.timeoutHandle=-1,Mp(n)),b!==null)for(n=b.return;n!==null;){var r=n;switch(To(r),r.tag){case 1:r=r.type.childContextTypes,r!=null&&oi();break;case 3:pn(),j(de),j(ie),Io();break;case 5:Bo(r);break;case 4:pn();break;case 13:j(U);break;case 19:j(U);break;case 10:Ao(r.type._context);break;case 22:case 23:Ko()}n=n.return}if(K=e,b=e=vt(e.current,null),J=ge=t,G=0,sr=null,Yo=Ti=Rt=0,ue=Wn=null,Nt!==null){for(t=0;t<Nt.length;t++)if(n=Nt[t],r=n.interleaved,r!==null){n.interleaved=null;var i=r.next,l=n.pending;if(l!==null){var o=l.next;l.next=i,r.next=o}n.pending=r}Nt=null}return e}function Fc(e,t){do{var n=b;try{if(Do(),Qr.current=mi,hi){for(var r=V.memoizedState;r!==null;){var i=r.queue;i!==null&&(i.pending=null),r=r.next}hi=!1}if(At=0,X=Y=V=null,Vn=!1,ir=0,bo.current=null,n===null||n.return===null){G=1,sr=t,b=null;break}e:{var l=e,o=n.return,s=n,a=t;if(t=J,s.flags|=32768,a!==null&&typeof a=="object"&&typeof a.then=="function"){var d=a,g=s,m=g.tag;if(!(g.mode&1)&&(m===0||m===11||m===15)){var h=g.alternate;h?(g.updateQueue=h.updateQueue,g.memoizedState=h.memoizedState,g.lanes=h.lanes):(g.updateQueue=null,g.memoizedState=null)}var E=Sa(o);if(E!==null){E.flags&=-257,Ea(E,o,s,l,t),E.mode&1&&ka(l,d,t),t=E,a=d;var _=t.updateQueue;if(_===null){var C=new Set;C.add(a),t.updateQueue=C}else _.add(a);break e}else{if(!(t&1)){ka(l,d,t),Zo();break e}a=Error(k(426))}}else if(I&&s.mode&1){var M=Sa(o);if(M!==null){!(M.flags&65536)&&(M.flags|=256),Ea(M,o,s,l,t),Po(fn(a,s));break e}}l=a=fn(a,s),G!==4&&(G=2),Wn===null?Wn=[l]:Wn.push(l),l=o;do{switch(l.tag){case 3:l.flags|=65536,t&=-t,l.lanes|=t;var p=uc(l,a,t);ma(l,p);break e;case 1:s=a;var u=l.type,f=l.stateNode;if(!(l.flags&128)&&(typeof u.getDerivedStateFromError=="function"||f!==null&&typeof f.componentDidCatch=="function"&&(gt===null||!gt.has(f)))){l.flags|=65536,t&=-t,l.lanes|=t;var x=cc(l,s,t);ma(l,x);break e}}l=l.return}while(l!==null)}Lc(n)}catch(w){t=w,b===n&&n!==null&&(b=n=n.return);continue}break}while(!0)}function zc(){var e=gi.current;return gi.current=mi,e===null?mi:e}function Zo(){(G===0||G===3||G===2)&&(G=4),K===null||!(Rt&268435455)&&!(Ti&268435455)||at(K,J)}function xi(e,t){var n=T;T|=2;var r=zc();(K!==e||J!==t)&&(Qe=null,Tt(e,t));do try{rf();break}catch(i){Fc(e,i)}while(!0);if(Do(),T=n,gi.current=r,b!==null)throw Error(k(261));return K=null,J=0,G}function rf(){for(;b!==null;)Nc(b)}function lf(){for(;b!==null&&!Pd();)Nc(b)}function Nc(e){var t=Pc(e.alternate,e,ge);e.memoizedProps=e.pendingProps,t===null?Lc(e):b=t,bo.current=null}function Lc(e){var t=e;do{var n=t.alternate;if(e=t.return,t.flags&32768){if(n=Zp(n,t),n!==null){n.flags&=32767,b=n;return}if(e!==null)e.flags|=32768,e.subtreeFlags=0,e.deletions=null;else{G=6,b=null;return}}else if(n=Kp(n,t,ge),n!==null){b=n;return}if(t=t.sibling,t!==null){b=t;return}b=t=e}while(t!==null);G===0&&(G=5)}function Ft(e,t,n){var r=D,i=Fe.transition;try{Fe.transition=null,D=1,of(e,t,n,r)}finally{Fe.transition=i,D=r}return null}function of(e,t,n,r){do sn();while(ct!==null);if(T&6)throw Error(k(327));n=e.finishedWork;var i=e.finishedLanes;if(n===null)return null;if(e.finishedWork=null,e.finishedLanes=0,n===e.current)throw Error(k(177));e.callbackNode=null,e.callbackPriority=0;var l=n.lanes|n.childLanes;if(Vd(e,l),e===K&&(b=K=null,J=0),!(n.subtreeFlags&2064)&&!(n.flags&2064)||Ur||(Ur=!0,Mc(ei,function(){return sn(),null})),l=(n.flags&15990)!==0,n.subtreeFlags&15990||l){l=Fe.transition,Fe.transition=null;var o=D;D=1;var s=T;T|=4,bo.current=null,qp(e,n),Ec(n,e),zp(Hl),ni=!!Vl,Hl=Vl=null,e.current=n,ef(n,e,i),Md(),T=s,D=o,Fe.transition=l}else e.current=n;if(Ur&&(Ur=!1,ct=e,vi=i),l=e.pendingLanes,l===0&&(gt=null),Rd(n.stateNode,r),fe(e,Q()),t!==null)for(r=e.onRecoverableError,n=0;n<t.length;n++)i=t[n],r(i.value,{componentStack:i.stack,digest:i.digest});if(yi)throw yi=!1,e=ao,ao=null,e;return vi&1&&e.tag!==0&&sn(),l=e.pendingLanes,l&1?e===uo?$n++:($n=0,uo=e):$n=0,Et(),null}function sn(){if(ct!==null){var e=uu(vi),t=Fe.transition,n=D;try{if(Fe.transition=null,D=16>e?16:e,ct===null)var r=!1;else{if(e=ct,ct=null,vi=0,T&6)throw Error(k(331));var i=T;for(T|=4,F=e.current;F!==null;){var l=F,o=l.child;if(F.flags&16){var s=l.deletions;if(s!==null){for(var a=0;a<s.length;a++){var d=s[a];for(F=d;F!==null;){var g=F;switch(g.tag){case 0:case 11:case 15:Hn(8,g,l)}var m=g.child;if(m!==null)m.return=g,F=m;else for(;F!==null;){g=F;var h=g.sibling,E=g.return;if(wc(g),g===d){F=null;break}if(h!==null){h.return=E,F=h;break}F=E}}}var _=l.alternate;if(_!==null){var C=_.child;if(C!==null){_.child=null;do{var M=C.sibling;C.sibling=null,C=M}while(C!==null)}}F=l}}if(l.subtreeFlags&2064&&o!==null)o.return=l,F=o;else e:for(;F!==null;){if(l=F,l.flags&2048)switch(l.tag){case 0:case 11:case 15:Hn(9,l,l.return)}var p=l.sibling;if(p!==null){p.return=l.return,F=p;break e}F=l.return}}var u=e.current;for(F=u;F!==null;){o=F;var f=o.child;if(o.subtreeFlags&2064&&f!==null)f.return=o,F=f;else e:for(o=u;F!==null;){if(s=F,s.flags&2048)try{switch(s.tag){case 0:case 11:case 15:Li(9,s)}}catch(w){W(s,s.return,w)}if(s===o){F=null;break e}var x=s.sibling;if(x!==null){x.return=s.return,F=x;break e}F=s.return}}if(T=i,Et(),Ve&&typeof Ve.onPostCommitFiberRoot=="function")try{Ve.onPostCommitFiberRoot(ki,e)}catch{}r=!0}return r}finally{D=n,Fe.transition=t}}return!1}function Oa(e,t,n){t=fn(n,t),t=uc(e,t,1),e=mt(e,t,1),t=se(),e!==null&&(ar(e,1,t),fe(e,t))}function W(e,t,n){if(e.tag===3)Oa(e,e,n);else for(;t!==null;){if(t.tag===3){Oa(t,e,n);break}else if(t.tag===1){var r=t.stateNode;if(typeof t.type.getDerivedStateFromError=="function"||typeof r.componentDidCatch=="function"&&(gt===null||!gt.has(r))){e=fn(n,e),e=cc(t,e,1),t=mt(t,e,1),e=se(),t!==null&&(ar(t,1,e),fe(t,e));break}}t=t.return}}function sf(e,t,n){var r=e.pingCache;r!==null&&r.delete(t),t=se(),e.pingedLanes|=e.suspendedLanes&n,K===e&&(J&n)===n&&(G===4||G===3&&(J&130023424)===J&&500>Q()-Go?Tt(e,0):Yo|=n),fe(e,t)}function Tc(e,t){t===0&&(e.mode&1?(t=Fr,Fr<<=1,!(Fr&130023424)&&(Fr=4194304)):t=1);var n=se();e=Je(e,t),e!==null&&(ar(e,t,n),fe(e,n))}function af(e){var t=e.memoizedState,n=0;t!==null&&(n=t.retryLane),Tc(e,n)}function uf(e,t){var n=0;switch(e.tag){case 13:var r=e.stateNode,i=e.memoizedState;i!==null&&(n=i.retryLane);break;case 19:r=e.stateNode;break;default:throw Error(k(314))}r!==null&&r.delete(t),Tc(e,n)}var Pc;Pc=function(e,t,n){if(e!==null)if(e.memoizedProps!==t.pendingProps||de.current)ce=!0;else{if(!(e.lanes&n)&&!(t.flags&128))return ce=!1,Xp(e,t,n);ce=!!(e.flags&131072)}else ce=!1,I&&t.flags&1048576&&Ru(t,ui,t.index);switch(t.lanes=0,t.tag){case 2:var r=t.type;Yr(e,t),e=t.pendingProps;var i=un(t,ie.current);on(t,n),i=Vo(null,t,r,e,i,n);var l=Ho();return t.flags|=1,typeof i=="object"&&i!==null&&typeof i.render=="function"&&i.$$typeof===void 0?(t.tag=1,t.memoizedState=null,t.updateQueue=null,pe(r)?(l=!0,si(t)):l=!1,t.memoizedState=i.state!==null&&i.state!==void 0?i.state:null,Oo(t),i.updater=Ni,t.stateNode=i,i._reactInternals=t,Zl(t,r,e,n),t=eo(null,t,r,!0,l,n)):(t.tag=0,I&&l&&Lo(t),oe(null,t,i,n),t=t.child),t;case 16:r=t.elementType;e:{switch(Yr(e,t),e=t.pendingProps,i=r._init,r=i(r._payload),t.type=r,i=t.tag=df(r),e=Pe(r,e),i){case 0:t=ql(null,t,r,e,n);break e;case 1:t=Fa(null,t,r,e,n);break e;case 11:t=_a(null,t,r,e,n);break e;case 14:t=Ca(null,t,r,Pe(r.type,e),n);break e}throw Error(k(306,r,""))}return t;case 0:return r=t.type,i=t.pendingProps,i=t.elementType===r?i:Pe(r,i),ql(e,t,r,i,n);case 1:return r=t.type,i=t.pendingProps,i=t.elementType===r?i:Pe(r,i),Fa(e,t,r,i,n);case 3:e:{if(hc(t),e===null)throw Error(k(387));r=t.pendingProps,l=t.memoizedState,i=l.element,Vu(e,t),pi(t,r,null,n);var o=t.memoizedState;if(r=o.element,l.isDehydrated)if(l={element:r,isDehydrated:!1,cache:o.cache,pendingSuspenseBoundaries:o.pendingSuspenseBoundaries,transitions:o.transitions},t.updateQueue.baseState=l,t.memoizedState=l,t.flags&256){i=fn(Error(k(423)),t),t=za(e,t,r,n,i);break e}else if(r!==i){i=fn(Error(k(424)),t),t=za(e,t,r,n,i);break e}else for(ye=ht(t.stateNode.containerInfo.firstChild),ve=t,I=!0,De=null,n=Iu(t,null,r,n),t.child=n;n;)n.flags=n.flags&-3|4096,n=n.sibling;else{if(cn(),r===i){t=qe(e,t,n);break e}oe(e,t,r,n)}t=t.child}return t;case 5:return Hu(t),e===null&&Gl(t),r=t.type,i=t.pendingProps,l=e!==null?e.memoizedProps:null,o=i.children,Wl(r,i)?o=null:l!==null&&Wl(r,l)&&(t.flags|=32),fc(e,t),oe(e,t,o,n),t.child;case 6:return e===null&&Gl(t),null;case 13:return mc(e,t,n);case 4:return jo(t,t.stateNode.containerInfo),r=t.pendingProps,e===null?t.child=dn(t,null,r,n):oe(e,t,r,n),t.child;case 11:return r=t.type,i=t.pendingProps,i=t.elementType===r?i:Pe(r,i),_a(e,t,r,i,n);case 7:return oe(e,t,t.pendingProps,n),t.child;case 8:return oe(e,t,t.pendingProps.children,n),t.child;case 12:return oe(e,t,t.pendingProps.children,n),t.child;case 10:e:{if(r=t.type._context,i=t.pendingProps,l=t.memoizedProps,o=i.value,R(ci,r._currentValue),r._currentValue=o,l!==null)if(Oe(l.value,o)){if(l.children===i.children&&!de.current){t=qe(e,t,n);break e}}else for(l=t.child,l!==null&&(l.return=t);l!==null;){var s=l.dependencies;if(s!==null){o=l.child;for(var a=s.firstContext;a!==null;){if(a.context===r){if(l.tag===1){a=Xe(-1,n&-n),a.tag=2;var d=l.updateQueue;if(d!==null){d=d.shared;var g=d.pending;g===null?a.next=a:(a.next=g.next,g.next=a),d.pending=a}}l.lanes|=n,a=l.alternate,a!==null&&(a.lanes|=n),Xl(l.return,n,t),s.lanes|=n;break}a=a.next}}else if(l.tag===10)o=l.type===t.type?null:l.child;else if(l.tag===18){if(o=l.return,o===null)throw Error(k(341));o.lanes|=n,s=o.alternate,s!==null&&(s.lanes|=n),Xl(o,n,t),o=l.sibling}else o=l.child;if(o!==null)o.return=l;else for(o=l;o!==null;){if(o===t){o=null;break}if(l=o.sibling,l!==null){l.return=o.return,o=l;break}o=o.return}l=o}oe(e,t,i.children,n),t=t.child}return t;case 9:return i=t.type,r=t.pendingProps.children,on(t,n),i=ze(i),r=r(i),t.flags|=1,oe(e,t,r,n),t.child;case 14:return r=t.type,i=Pe(r,t.pendingProps),i=Pe(r.type,i),Ca(e,t,r,i,n);case 15:return dc(e,t,t.type,t.pendingProps,n);case 17:return r=t.type,i=t.pendingProps,i=t.elementType===r?i:Pe(r,i),Yr(e,t),t.tag=1,pe(r)?(e=!0,si(t)):e=!1,on(t,n),ac(t,r,i),Zl(t,r,i,n),eo(null,t,r,!0,e,n);case 19:return gc(e,t,n);case 22:return pc(e,t,n)}throw Error(k(156,t.tag))};function Mc(e,t){return lu(e,t)}function cf(e,t,n,r){this.tag=e,this.key=n,this.sibling=this.child=this.return=this.stateNode=this.type=this.elementType=null,this.index=0,this.ref=null,this.pendingProps=t,this.dependencies=this.memoizedState=this.updateQueue=this.memoizedProps=null,this.mode=r,this.subtreeFlags=this.flags=0,this.deletions=null,this.childLanes=this.lanes=0,this.alternate=null}function Ce(e,t,n,r){return new cf(e,t,n,r)}function Jo(e){return e=e.prototype,!(!e||!e.isReactComponent)}function df(e){if(typeof e=="function")return Jo(e)?1:0;if(e!=null){if(e=e.$$typeof,e===yo)return 11;if(e===vo)return 14}return 2}function vt(e,t){var n=e.alternate;return n===null?(n=Ce(e.tag,t,e.key,e.mode),n.elementType=e.elementType,n.type=e.type,n.stateNode=e.stateNode,n.alternate=e,e.alternate=n):(n.pendingProps=t,n.type=e.type,n.flags=0,n.subtreeFlags=0,n.deletions=null),n.flags=e.flags&14680064,n.childLanes=e.childLanes,n.lanes=e.lanes,n.child=e.child,n.memoizedProps=e.memoizedProps,n.memoizedState=e.memoizedState,n.updateQueue=e.updateQueue,t=e.dependencies,n.dependencies=t===null?null:{lanes:t.lanes,firstContext:t.firstContext},n.sibling=e.sibling,n.index=e.index,n.ref=e.ref,n}function Kr(e,t,n,r,i,l){var o=2;if(r=e,typeof e=="function")Jo(e)&&(o=1);else if(typeof e=="string")o=5;else e:switch(e){case $t:return Pt(n.children,i,l,t);case go:o=8,i|=8;break;case kl:return e=Ce(12,n,t,i|2),e.elementType=kl,e.lanes=l,e;case Sl:return e=Ce(13,n,t,i),e.elementType=Sl,e.lanes=l,e;case El:return e=Ce(19,n,t,i),e.elementType=El,e.lanes=l,e;case Ha:return Pi(n,i,l,t);default:if(typeof e=="object"&&e!==null)switch(e.$$typeof){case Ua:o=10;break e;case Va:o=9;break e;case yo:o=11;break e;case vo:o=14;break e;case lt:o=16,r=null;break e}throw Error(k(130,e==null?e:typeof e,""))}return t=Ce(o,n,t,i),t.elementType=e,t.type=r,t.lanes=l,t}function Pt(e,t,n,r){return e=Ce(7,e,r,t),e.lanes=n,e}function Pi(e,t,n,r){return e=Ce(22,e,r,t),e.elementType=Ha,e.lanes=n,e.stateNode={isHidden:!1},e}function vl(e,t,n){return e=Ce(6,e,null,t),e.lanes=n,e}function xl(e,t,n){return t=Ce(4,e.children!==null?e.children:[],e.key,t),t.lanes=n,t.stateNode={containerInfo:e.containerInfo,pendingChildren:null,implementation:e.implementation},t}function pf(e,t,n,r,i){this.tag=t,this.containerInfo=e,this.finishedWork=this.pingCache=this.current=this.pendingChildren=null,this.timeoutHandle=-1,this.callbackNode=this.pendingContext=this.context=null,this.callbackPriority=0,this.eventTimes=nl(0),this.expirationTimes=nl(-1),this.entangledLanes=this.finishedLanes=this.mutableReadLanes=this.expiredLanes=this.pingedLanes=this.suspendedLanes=this.pendingLanes=0,this.entanglements=nl(0),this.identifierPrefix=r,this.onRecoverableError=i,this.mutableSourceEagerHydrationData=null}function qo(e,t,n,r,i,l,o,s,a){return e=new pf(e,t,n,s,a),t===1?(t=1,l===!0&&(t|=8)):t=0,l=Ce(3,null,null,t),e.current=l,l.stateNode=e,l.memoizedState={element:r,isDehydrated:n,cache:null,transitions:null,pendingSuspenseBoundaries:null},Oo(l),e}function ff(e,t,n){var r=3<arguments.length&&arguments[3]!==void 0?arguments[3]:null;return{$$typeof:Wt,key:r==null?null:""+r,children:e,containerInfo:t,implementation:n}}function Dc(e){if(!e)return wt;e=e._reactInternals;e:{if(Bt(e)!==e||e.tag!==1)throw Error(k(170));var t=e;do{switch(t.tag){case 3:t=t.stateNode.context;break e;case 1:if(pe(t.type)){t=t.stateNode.__reactInternalMemoizedMergedChildContext;break e}}t=t.return}while(t!==null);throw Error(k(171))}if(e.tag===1){var n=e.type;if(pe(n))return Du(e,n,t)}return t}function Ac(e,t,n,r,i,l,o,s,a){return e=qo(n,r,!0,e,i,l,o,s,a),e.context=Dc(null),n=e.current,r=se(),i=yt(n),l=Xe(r,i),l.callback=t??null,mt(n,l,i),e.current.lanes=i,ar(e,i,r),fe(e,r),e}function Mi(e,t,n,r){var i=t.current,l=se(),o=yt(i);return n=Dc(n),t.context===null?t.context=n:t.pendingContext=n,t=Xe(l,o),t.payload={element:e},r=r===void 0?null:r,r!==null&&(t.callback=r),e=mt(i,t,o),e!==null&&(Re(e,i,o,l),$r(e,i,o)),o}function wi(e){if(e=e.current,!e.child)return null;switch(e.child.tag){case 5:return e.child.stateNode;default:return e.child.stateNode}}function ja(e,t){if(e=e.memoizedState,e!==null&&e.dehydrated!==null){var n=e.retryLane;e.retryLane=n!==0&&n<t?n:t}}function es(e,t){ja(e,t),(e=e.alternate)&&ja(e,t)}function hf(){return null}var Rc=typeof reportError=="function"?reportError:function(e){console.error(e)};function ts(e){this._internalRoot=e}Di.prototype.render=ts.prototype.render=function(e){var t=this._internalRoot;if(t===null)throw Error(k(409));Mi(e,t,null,null)};Di.prototype.unmount=ts.prototype.unmount=function(){var e=this._internalRoot;if(e!==null){this._internalRoot=null;var t=e.containerInfo;Ot(function(){Mi(null,e,null,null)}),t[Ze]=null}};function Di(e){this._internalRoot=e}Di.prototype.unstable_scheduleHydration=function(e){if(e){var t=pu();e={blockedOn:null,target:e,priority:t};for(var n=0;n<st.length&&t!==0&&t<st[n].priority;n++);st.splice(n,0,e),n===0&&hu(e)}};function ns(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11)}function Ai(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11&&(e.nodeType!==8||e.nodeValue!==" react-mount-point-unstable "))}function Ba(){}function mf(e,t,n,r,i){if(i){if(typeof r=="function"){var l=r;r=function(){var d=wi(o);l.call(d)}}var o=Ac(t,r,e,0,null,!1,!1,"",Ba);return e._reactRootContainer=o,e[Ze]=o.current,qn(e.nodeType===8?e.parentNode:e),Ot(),o}for(;i=e.lastChild;)e.removeChild(i);if(typeof r=="function"){var s=r;r=function(){var d=wi(a);s.call(d)}}var a=qo(e,0,!1,null,null,!1,!1,"",Ba);return e._reactRootContainer=a,e[Ze]=a.current,qn(e.nodeType===8?e.parentNode:e),Ot(function(){Mi(t,a,n,r)}),a}function Ri(e,t,n,r,i){var l=n._reactRootContainer;if(l){var o=l;if(typeof i=="function"){var s=i;i=function(){var a=wi(o);s.call(a)}}Mi(t,o,e,i)}else o=mf(n,t,e,i,r);return wi(o)}cu=function(e){switch(e.tag){case 3:var t=e.stateNode;if(t.current.memoizedState.isDehydrated){var n=An(t.pendingLanes);n!==0&&(ko(t,n|1),fe(t,Q()),!(T&6)&&(hn=Q()+500,Et()))}break;case 13:Ot(function(){var r=Je(e,1);if(r!==null){var i=se();Re(r,e,1,i)}}),es(e,1)}};So=function(e){if(e.tag===13){var t=Je(e,134217728);if(t!==null){var n=se();Re(t,e,134217728,n)}es(e,134217728)}};du=function(e){if(e.tag===13){var t=yt(e),n=Je(e,t);if(n!==null){var r=se();Re(n,e,t,r)}es(e,t)}};pu=function(){return D};fu=function(e,t){var n=D;try{return D=e,t()}finally{D=n}};Dl=function(e,t,n){switch(t){case"input":if(Fl(e,n),t=n.name,n.type==="radio"&&t!=null){for(n=e;n.parentNode;)n=n.parentNode;for(n=n.querySelectorAll("input[name="+JSON.stringify(""+t)+'][type="radio"]'),t=0;t<n.length;t++){var r=n[t];if(r!==e&&r.form===e.form){var i=Ci(r);if(!i)throw Error(k(90));$a(r),Fl(r,i)}}}break;case"textarea":ba(e,n);break;case"select":t=n.value,t!=null&&tn(e,!!n.multiple,t,!1)}};qa=Xo;eu=Ot;var gf={usingClientEntryPoint:!1,Events:[cr,Gt,Ci,Za,Ja,Xo]},Tn={findFiberByHostInstance:zt,bundleType:0,version:"18.3.1",rendererPackageName:"react-dom"},yf={bundleType:Tn.bundleType,version:Tn.version,rendererPackageName:Tn.rendererPackageName,rendererConfig:Tn.rendererConfig,overrideHookState:null,overrideHookStateDeletePath:null,overrideHookStateRenamePath:null,overrideProps:null,overridePropsDeletePath:null,overridePropsRenamePath:null,setErrorHandler:null,setSuspenseHandler:null,scheduleUpdate:null,currentDispatcherRef:et.ReactCurrentDispatcher,findHostInstanceByFiber:function(e){return e=ru(e),e===null?null:e.stateNode},findFiberByHostInstance:Tn.findFiberByHostInstance||hf,findHostInstancesForRefresh:null,scheduleRefresh:null,scheduleRoot:null,setRefreshHandler:null,getCurrentFiber:null,reconcilerVersion:"18.3.1-next-f1338f8080-20240426"};if(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__<"u"&&(Pn=__REACT_DEVTOOLS_GLOBAL_HOOK__,!Pn.isDisabled&&Pn.supportsFiber))try{ki=Pn.inject(yf),Ve=Pn}catch{}var Pn;ke.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=gf;ke.createPortal=function(e,t){var n=2<arguments.length&&arguments[2]!==void 0?arguments[2]:null;if(!ns(t))throw Error(k(200));return ff(e,t,null,n)};ke.createRoot=function(e,t){if(!ns(e))throw Error(k(299));var n=!1,r="",i=Rc;return t!=null&&(t.unstable_strictMode===!0&&(n=!0),t.identifierPrefix!==void 0&&(r=t.identifierPrefix),t.onRecoverableError!==void 0&&(i=t.onRecoverableError)),t=qo(e,1,!1,null,null,n,!1,r,i),e[Ze]=t.current,qn(e.nodeType===8?e.parentNode:e),new ts(t)};ke.findDOMNode=function(e){if(e==null)return null;if(e.nodeType===1)return e;var t=e._reactInternals;if(t===void 0)throw typeof e.render=="function"?Error(k(188)):(e=Object.keys(e).join(","),Error(k(268,e)));return e=ru(t),e=e===null?null:e.stateNode,e};ke.flushSync=function(e){return Ot(e)};ke.hydrate=function(e,t,n){if(!Ai(t))throw Error(k(200));return Ri(null,e,t,!0,n)};ke.hydrateRoot=function(e,t,n){if(!ns(e))throw Error(k(405));var r=n!=null&&n.hydratedSources||null,i=!1,l="",o=Rc;if(n!=null&&(n.unstable_strictMode===!0&&(i=!0),n.identifierPrefix!==void 0&&(l=n.identifierPrefix),n.onRecoverableError!==void 0&&(o=n.onRecoverableError)),t=Ac(t,null,e,1,n??null,i,!1,l,o),e[Ze]=t.current,qn(e),r)for(e=0;e<r.length;e++)n=r[e],i=n._getVersion,i=i(n._source),t.mutableSourceEagerHydrationData==null?t.mutableSourceEagerHydrationData=[n,i]:t.mutableSourceEagerHydrationData.push(n,i);return new Di(t)};ke.render=function(e,t,n){if(!Ai(t))throw Error(k(200));return Ri(null,e,t,!1,n)};ke.unmountComponentAtNode=function(e){if(!Ai(e))throw Error(k(40));return e._reactRootContainer?(Ot(function(){Ri(null,null,e,!1,function(){e._reactRootContainer=null,e[Ze]=null})}),!0):!1};ke.unstable_batchedUpdates=Xo;ke.unstable_renderSubtreeIntoContainer=function(e,t,n,r){if(!Ai(n))throw Error(k(200));if(e==null||e._reactInternals===void 0)throw Error(k(38));return Ri(e,t,n,!1,r)};ke.version="18.3.1-next-f1338f8080-20240426"});var Ic=$e((Of,Bc)=>{"use strict";function jc(){if(!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__>"u"||typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE!="function"))try{__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(jc)}catch(e){console.error(e)}}jc(),Bc.exports=Oc()});var Vc=$e(rs=>{"use strict";var Uc=Ic();rs.createRoot=Uc.createRoot,rs.hydrateRoot=Uc.hydrateRoot;var jf});var Wc=$e(Oi=>{"use strict";var vf=gr(),xf=Symbol.for("react.element"),wf=Symbol.for("react.fragment"),kf=Object.prototype.hasOwnProperty,Sf=vf.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentOwner,Ef={key:!0,ref:!0,__self:!0,__source:!0};function Hc(e,t,n){var r,i={},l=null,o=null;n!==void 0&&(l=""+n),t.key!==void 0&&(l=""+t.key),t.ref!==void 0&&(o=t.ref);for(r in t)kf.call(t,r)&&!Ef.hasOwnProperty(r)&&(i[r]=t[r]);if(e&&e.defaultProps)for(r in t=e.defaultProps,t)i[r]===void 0&&(i[r]=t[r]);return{$$typeof:xf,type:e,key:l,ref:o,props:i,_owner:Sf.current}}Oi.Fragment=wf;Oi.jsx=Hc;Oi.jsxs=Hc});var is=$e((Uf,$c)=>{"use strict";$c.exports=Wc()});var ji=pr(gr()),Yc=pr(Vc()),os=pr(is());function ls(e){let t={amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0",times:"\xD7",ndash:"\u2013",mdash:"\u2014",hellip:"\u2026",copy:"\xA9",reg:"\xAE",bull:"\u2022",middot:"\xB7",rarr:"\u2192",larr:"\u2190",uarr:"\u2191",darr:"\u2193",hearts:"\u2665",star:"\u2606",check:"\u2713"};return String(e).replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]+);/gi,(n,r)=>{var i;if(r[0]==="#"){let l=((i=r[1])==null?void 0:i.toLowerCase())==="x"?parseInt(r.slice(2),16):parseInt(r.slice(1),10);return l>0&&l<=1114111?String.fromCodePoint(l):"\uFFFD"}return t[r]??n})}function bc(e,t){let n=String(t??""),r=e.ownerDocument||document,i="http://www.w3.org/1999/xhtml",l="http://www.w3.org/2000/svg",o="http://www.w3.org/1998/Math/MathML",s=[e],a=new Set(["area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"]),d=0,g=m=>{m&&s[s.length-1].appendChild(r.createTextNode(ls(m)))};for(;d<n.length;){let m=n.indexOf("<",d);if(m<0){g(n.slice(d));break}if(g(n.slice(d,m)),n.startsWith("<!--",m)){let S=n.indexOf("-->",m+4);d=S<0?n.length:S+3;continue}let h=m+1,E="";for(;h<n.length;h++){let S=n[h];if(E)S===E&&(E="");else if(S==='"'||S==="'")E=S;else if(S===">")break}if(h>=n.length){g(n.slice(m));break}let _=n.slice(m+1,h);if(d=h+1,/^\s*[!?]/.test(_))continue;let C=_.match(/^\s*\/\s*([\w:-]+)/);if(C){let S=C[1].toLowerCase();for(let z=s.length-1;z>0;z--)if(s[z].localName.toLowerCase()===S){s.length=z;break}continue}let M=_.match(/^\s*([A-Za-z][\w:-]*)/);if(!M){g(n.slice(m,h+1));continue}let p=M[1],u=p.toLowerCase(),f=s[s.length-1],x=f.namespaceURI||i;f.localName==="foreignObject"&&(x=i),u==="svg"?x=l:u==="math"&&(x=o);let w=x===i?r.createElement(u):r.createElementNS(x,p),c=_.slice(M[0].length).replace(/\/\s*$/,""),v=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,y;for(;y=v.exec(c);){let S=y[1],z=ls(y[2]??y[3]??y[4]??"");S.startsWith("xlink:")?w.setAttributeNS("http://www.w3.org/1999/xlink",S,z):w.setAttribute(S,z)}if(f.appendChild(w),u==="style"||u==="script"||u==="textarea"){let S=n.toLowerCase().indexOf("</"+u,d);if(S>=0){w.textContent=u==="textarea"?ls(n.slice(d,S)):n.slice(d,S);let z=n.indexOf(">",S);d=z<0?n.length:z+1;continue}}!a.has(u)&&!/\/\s*$/.test(_)&&s.push(w)}return e}function _f(e,t){return e.replaceChildren(),bc(e,t),t}var Cf=`
@font-face{
font-family:'Special Elite';src:url(assets/fonts/SpecialElite-Regular.ttf) format('truetype');font-display:swap}

@font-face{
font-family:'Gochi Hand';src:url(assets/fonts/GochiHand-Regular.ttf) format('truetype');font-display:swap}

@font-face{
font-family:'Amatic SC';font-weight:700;src:url(assets/fonts/AmaticSC-Bold.ttf) format('truetype');font-display:swap}

html,body{
height:100%}

body{
margin:0;transition:background .4s;background:#F3F1EA;overflow:hidden;touch-action:none;-webkit-tap-highlight-color:transparent}

#paper{
position:fixed;inset:0;width:100%;height:100%;pointer-events:none;mix-blend-mode:multiply;opacity:.2}

#fit{
position:absolute;left:50%;top:50%;width:390px;height:598px;transform-origin:0 0}

body.paused *{
animation-play-state:paused!important}

.if,.for{
display:contents}
.if[hidden]{
display:none}


button{
font:inherit;color:inherit;border:0;padding:0;background:none;cursor:pointer}

@keyframes myg-pulse{
0%{
transform:scale(.86);opacity:.95}
70%,100%{
transform:scale(1.5);opacity:0}
}

@keyframes myg-nudge{
0%,100%{
transform:translate(0,0) scale(.94);opacity:.7}
50%{
transform:translate(0,5px) scale(1.06);opacity:1}
}

@keyframes myg-point{
0%,100%{
transform:translate(0,0)}
50%{
transform:translate(-5px,11px)}
}

@keyframes myg-upload{
from{
width:8%}
to{
width:100%}
}

@keyframes myg-breathe{
0%,100%{
transform:scale(.96);opacity:.78}
50%{
transform:scale(1.07);opacity:1}
}

@keyframes myg-swipe{
0%{
transform:translateX(0);opacity:0}
15%{
opacity:1}
75%{
transform:translateX(104px);opacity:1}
100%{
transform:translateX(104px);opacity:0}
}

@keyframes myg-x0{
to{
transform:translateX(-7px)}
}
@keyframes myg-y0{
0%{
transform:translateY(0) rotate(0deg) scale(.4);opacity:0;animation-timing-function:cubic-bezier(.15,.7,.4,1)}
9%{
opacity:1}
36%{
transform:translateY(-59px) rotate(-109deg) scale(1);animation-timing-function:cubic-bezier(.5,0,.9,.7)}
80%{
opacity:1}
100%{
transform:translateY(83px) rotate(-271deg) scale(1);opacity:0}
}
@keyframes myg-x1{
to{
transform:translateX(9px)}
}
@keyframes myg-y1{
0%{
transform:translateY(0) rotate(0deg) scale(.4);opacity:0;animation-timing-function:cubic-bezier(.15,.7,.4,1)}
9%{
opacity:1}
36%{
transform:translateY(-33px) rotate(-75deg) scale(1);animation-timing-function:cubic-bezier(.5,0,.9,.7)}
80%{
opacity:1}
100%{
transform:translateY(63px) rotate(-189deg) scale(1);opacity:0}
}
@keyframes myg-x2{
to{
transform:translateX(-38px)}
}
@keyframes myg-y2{
0%{
transform:translateY(0) rotate(0deg) scale(.4);opacity:0;animation-timing-function:cubic-bezier(.15,.7,.4,1)}
9%{
opacity:1}
36%{
transform:translateY(-40px) rotate(59deg) scale(1);animation-timing-function:cubic-bezier(.5,0,.9,.7)}
80%{
opacity:1}
100%{
transform:translateY(90px) rotate(149deg) scale(1);opacity:0}
}
@keyframes myg-x3{
to{
transform:translateX(-15px)}
}
@keyframes myg-y3{
0%{
transform:translateY(0) rotate(0deg) scale(.4);opacity:0;animation-timing-function:cubic-bezier(.15,.7,.4,1)}
9%{
opacity:1}
36%{
transform:translateY(-34px) rotate(-63deg) scale(1);animation-timing-function:cubic-bezier(.5,0,.9,.7)}
80%{
opacity:1}
100%{
transform:translateY(93px) rotate(-158deg) scale(1);opacity:0}
}
@keyframes myg-x4{
to{
transform:translateX(-33px)}
}
@keyframes myg-y4{
0%{
transform:translateY(0) rotate(0deg) scale(.4);opacity:0;animation-timing-function:cubic-bezier(.15,.7,.4,1)}
9%{
opacity:1}
36%{
transform:translateY(-68px) rotate(-61deg) scale(1);animation-timing-function:cubic-bezier(.5,0,.9,.7)}
80%{
opacity:1}
100%{
transform:translateY(67px) rotate(-153deg) scale(1);opacity:0}
}
@keyframes myg-x5{
to{
transform:translateX(-22px)}
}
@keyframes myg-y5{
0%{
transform:translateY(0) rotate(0deg) scale(.4);opacity:0;animation-timing-function:cubic-bezier(.15,.7,.4,1)}
9%{
opacity:1}
36%{
transform:translateY(-43px) rotate(-67deg) scale(1);animation-timing-function:cubic-bezier(.5,0,.9,.7)}
80%{
opacity:1}
100%{
transform:translateY(45px) rotate(-167deg) scale(1);opacity:0}
}
@keyframes myg-x6{
to{
transform:translateX(-55px)}
}
@keyframes myg-y6{
0%{
transform:translateY(0) rotate(0deg) scale(.4);opacity:0;animation-timing-function:cubic-bezier(.15,.7,.4,1)}
9%{
opacity:1}
36%{
transform:translateY(-56px) rotate(74deg) scale(1);animation-timing-function:cubic-bezier(.5,0,.9,.7)}
80%{
opacity:1}
100%{
transform:translateY(55px) rotate(184deg) scale(1);opacity:0}
}
@keyframes myg-x7{
to{
transform:translateX(-13px)}
}
@keyframes myg-y7{
0%{
transform:translateY(0) rotate(0deg) scale(.4);opacity:0;animation-timing-function:cubic-bezier(.15,.7,.4,1)}
9%{
opacity:1}
36%{
transform:translateY(-58px) rotate(-116deg) scale(1);animation-timing-function:cubic-bezier(.5,0,.9,.7)}
80%{
opacity:1}
100%{
transform:translateY(38px) rotate(-291deg) scale(1);opacity:0}
}
@keyframes myg-x8{
to{
transform:translateX(6px)}
}
@keyframes myg-y8{
0%{
transform:translateY(0) rotate(0deg) scale(.4);opacity:0;animation-timing-function:cubic-bezier(.15,.7,.4,1)}
9%{
opacity:1}
36%{
transform:translateY(-43px) rotate(-81deg) scale(1);animation-timing-function:cubic-bezier(.5,0,.9,.7)}
80%{
opacity:1}
100%{
transform:translateY(70px) rotate(-202deg) scale(1);opacity:0}
}
@keyframes myg-x9{
to{
transform:translateX(-32px)}
}
@keyframes myg-y9{
0%{
transform:translateY(0) rotate(0deg) scale(.4);opacity:0;animation-timing-function:cubic-bezier(.15,.7,.4,1)}
9%{
opacity:1}
36%{
transform:translateY(-38px) rotate(73deg) scale(1);animation-timing-function:cubic-bezier(.5,0,.9,.7)}
80%{
opacity:1}
100%{
transform:translateY(84px) rotate(182deg) scale(1);opacity:0}
}

@keyframes myg-caret{
50%{
opacity:0}
}

@keyframes myg-stamp{
0%{
transform:rotate(-7deg) scale(1.7);opacity:0}
45%{
transform:rotate(-7deg) scale(.94);opacity:1}
100%{
transform:rotate(-7deg) scale(1);opacity:1}
}

@keyframes myg-bump{
0%,100%{
transform:translate(0,0)}
35%{
transform:translate(-3px,1px)}
70%{
transform:translate(3px,-1px)}
}

.myg-bumping{
animation:myg-bump .18s}

@keyframes myg-ring{
0%,100%{
transform:scale(1)}
50%{
transform:scale(1.14)}
}

@media(prefers-reduced-motion:reduce){
.myg-anim{
animation:none!important}
.myg-swipe{
opacity:1!important;transform:translateX(104px)!important}
.myg-device,.myg-screen{
transition:none!important}
}



@font-face{
font-family:FloraJP;src:url("assets/flora-jp.woff");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}
body,button,input,textarea,select{
font-family:FloraJP,system-ui,sans-serif}
h1,h2,h3{
font-family:FloraJP,system-ui,sans-serif}
html[lang=ja]{
line-break:strict}

[data-for="0"]{
font-size:40px!important}
[data-for="1"]{
font-size:49px!important}
[data-for="2"]{
font-size:66px!important}
[data-for="3"],[data-for="4"]{
font-size:42px!important}


.ja-preview,.ja-tools,.ja-post,.ja-tilt{
pointer-events:none;box-sizing:border-box}

.ja-preview{
position:absolute;overflow:hidden;background:#235fd9;color:#fff7dc;font-weight:700}

.ja-preview img{
position:absolute;inset:0;width:100%;height:100%;clip-path:inset(13% 0 25% 0)}

.ja-preview .top,.ja-preview .bottom{
position:absolute;left:0;right:0;display:flex;align-items:center;justify-content:space-between;line-height:1.22}

.ja-preview .top{
top:0;height:13%;padding:0 8%;font-size:.81em}

.ja-preview .bottom{
bottom:0;height:25%;text-align:center;justify-content:center}

.ja-tools{
position:absolute;left:15px;top:354px;width:142px;display:flex;justify-content:space-between;color:#a4a6aa;font-size:8px;padding-top:23px}

.ja-tools span{
width:24%;text-align:center}

.ja-tools img{
position:absolute;top:0;left:0;width:142px;height:31px;opacity:.55;clip-path:inset(0 0 34% 0)}

.ja-tilt{
display:inline-flex;gap:3px;align-items:center;border-radius:12px;background:#3c3b3d;padding:1px 7px 1px 3px;font-size:12px}

.ja-tilt i{
width:20px;height:21px;background:url('assets/tilt.png') no-repeat left center/61px 23px;border-radius:12px}

.ja-post{
display:flex;gap:5px;align-items:center;justify-content:center;border-radius:17px;background:#fff;width:115px;height:34px;color:#111;font-size:13px;font-weight:700}

.ja-post i{
background:#111;color:#fff;border-radius:50%;font:700 13px/15px sans-serif;text-align:center;width:15px;height:15px}

`,Ff=`<svg id="paper" aria-hidden="true"><filter id="pg" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="2"></feTurbulence><feColorMatrix type="matrix" values="0 0 0 0 0.35  0 0 0 0 0.3  0 0 0 0 0.22  1.3 0 0 0 -0.5"></feColorMatrix></filter><rect width="100%" height="100%" filter="url(#pg)"></rect></svg>
<div id="fit">
<div id="game-root" style="width: 390px; height: 598px; position: absolute; left: 0; top: 0; overflow: hidden; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; user-select: none; -webkit-user-select: none">

<svg aria-hidden="true" width="0" height="0" style="position: absolute">
<defs>
<filter id="myg-rough" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.03" numOctaves="1" seed="7" result="n"></feTurbulence><feDisplacementMap in="SourceGraphic" in2="n" scale="3" xChannelSelector="R" yChannelSelector="G"></feDisplacementMap></filter>
<filter id="myg-grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="1" seed="11"></feTurbulence><feColorMatrix type="matrix" values="0 0 0 0 0.16  0 0 0 0 0.12  0 0 0 0 0.08  1.4 0 0 0 -0.62"></feColorMatrix></filter>
<filter id="myg-wob" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.034" numOctaves="1" seed="5" result="n"></feTurbulence><feDisplacementMap in="SourceGraphic" in2="n" scale="4" xChannelSelector="R" yChannelSelector="G"></feDisplacementMap></filter>
<filter id="myg-crayon" x="-20%" y="-20%" width="140%" height="140%"><feTurbulence type="fractalNoise" baseFrequency="0.75" numOctaves="2" seed="4" result="n"></feTurbulence><feDisplacementMap in="SourceGraphic" in2="n" scale="2.4" xChannelSelector="R" yChannelSelector="G" result="d"></feDisplacementMap><feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -2.4 1.95" result="h"></feColorMatrix><feComposite in="d" in2="h" operator="in"></feComposite></filter>
<filter id="myg-hand" x="-4%" y="-3%" width="108%" height="106%"><feTurbulence type="fractalNoise" baseFrequency="0.018" numOctaves="2" seed="9" result="n"></feTurbulence><feDisplacementMap in="SourceGraphic" in2="n" scale="3.5" xChannelSelector="R" yChannelSelector="G"></feDisplacementMap></filter>
</defs>
</svg>


<div class="myg-device" style="position: absolute; left: 0; top: 0; width: 390px; height: 694px; transform-origin: 0 0; transition: transform .75s cubic-bezier(.65,0,.2,1); transform: {{ zoomT }}">
<div aria-hidden="true" style="position: absolute; left: 52px; top: 39px; width: 286px; height: 582px; box-sizing: border-box; border: 2px solid {{ shellLine }}; border-radius: 44px 41px 45px 42px / 42px 45px 41px 44px; background: {{ shellBg }}; transition: background .2s, border-color .2s; filter: url(#myg-hand)"></div>
<div style="position: absolute; left: 53px; top: 40px; width: 284px; height: 580px; box-sizing: border-box; border: 0; border-radius: 42px; padding: 6.5px">
<div class="myg-screen" style="position: relative; width: 271px; height: 567px; border-radius: {{ scrR }}; transition: border-radius .75s; overflow: hidden; background: #111214; color: #FFFFFF">


<span class="if" data-if="s1">
<div style="position: absolute; inset: 0; background: #2461DE">
<div role="img" aria-label="\u81EA\u5206\u3060\u3051\u306E\u30B2\u30FC\u30E0\u3092\u4F5C\u308D\u3046" style="position: absolute; left: 0; right: 0; top: 76px; text-align: center; font-family: 'Gochi Hand', 'Comic Sans MS', cursive; line-height: .98">
<div style="font-size: 80px; color: #E1F04B; text-shadow: 4px 5px 0 #0F1A55; white-space: nowrap"><span class="for" data-for="0"></span></div>
<div style="font-size: 58px; color: #FF69AC; text-shadow: 4px 5px 0 #0F1A55; white-space: nowrap"><span class="for" data-for="1"></span></div>
<div style="font-size: 92px; color: #E1F04B; text-shadow: 4px 5px 0 #0F1A55; white-space: nowrap"><span class="for" data-for="2"></span></div>
</div>
<div aria-hidden="true" style="position: absolute; left: 0; top: 379px; width: 271px; height: 112px; background: linear-gradient(rgba(0,0,0,0), rgba(0,0,0,.5))"></div>
<svg class="myg-anim" aria-hidden="true" width="120" height="150" viewBox="0 0 120 150" fill="none" stroke="#FF69AC" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" style="position: absolute; left: 96px; top: 330px; overflow: visible; filter: drop-shadow(3px 4px 0 #0F1A55); animation: myg-point 1.3s ease-in-out infinite"><path d="M92 6 C 112 52, 96 96, 48 132"></path><path d="M44 100 L44 136 L80 128"></path></svg>
<div style="position: absolute; left: 0; right: 0; bottom: 0; height: 76px; display: flex; align-items: center; justify-content: space-between; padding: 0 22px; box-sizing: border-box; background: #000000">
<div aria-hidden="true" style="width: 11px; height: 11px; border-radius: 50%; background: rgba(255,255,255,.22)"></div>
<div aria-hidden="true" style="width: 11px; height: 11px; border-radius: 50%; background: rgba(255,255,255,.22)"></div>
<div style="position: relative; width: 76px; height: 56px">
<div class="myg-anim" aria-hidden="true" style="position: absolute; inset: 3px 1px; border-radius: 18px; border: 1.5px solid #FFFFFF; animation: myg-pulse 1.6s ease-out infinite"></div>
<button aria-label="\uFF0B\u3092\u30BF\u30C3\u30D7\u3057\u3066\u4F5C\u6210" data-on-click="goCamera" style="position: absolute; inset: 0; display: block">
<span aria-hidden="true" style="position: absolute; left: 5px; top: 8px; width: 58px; height: 40px; border-radius: 12px; background: #25F4EE"></span>
<span aria-hidden="true" style="position: absolute; left: 13px; top: 8px; width: 58px; height: 40px; border-radius: 12px; background: #FE2C55"></span>
<span aria-hidden="true" style="position: absolute; left: 9px; top: 8px; width: 58px; height: 40px; border-radius: 12px; background: #FFFFFF; display: flex; align-items: center; justify-content: center"><svg width="24" height="24" viewBox="0 0 20 20" fill="none" stroke="#000000" stroke-width="2.8" stroke-linecap="round"><path d="M10 3.5v13M3.5 10h13"></path></svg></span>
</button>
</div>
<div aria-hidden="true" style="width: 11px; height: 11px; border-radius: 50%; background: rgba(255,255,255,.22)"></div>
<div aria-hidden="true" style="width: 11px; height: 11px; border-radius: 50%; background: rgba(255,255,255,.22)"></div>
</div>
<svg aria-hidden="true" width="271" height="567" style="position: absolute; left: 0; top: 0; pointer-events: none; mix-blend-mode: multiply"><rect width="271" height="567" filter="url(#myg-grain)" opacity=".1"></rect></svg>
</div>
</span>


<span class="if" data-if="s2">
<div data-on-pointerdown="swipeDown" data-on-pointerup="swipeUp" style="position: absolute; inset: 0; background: #1B1D21; touch-action: none">
<div aria-hidden="true" style="position: absolute; left: 22px; top: 54px; width: 227px; height: 300px">
<div style="position: absolute; left: 0; top: 0; width: 18px; height: 18px; border-left: 1.5px solid rgba(255,255,255,.28); border-top: 1.5px solid rgba(255,255,255,.28); border-top-left-radius: 6px"></div>
<div style="position: absolute; right: 0; top: 0; width: 18px; height: 18px; border-right: 1.5px solid rgba(255,255,255,.28); border-top: 1.5px solid rgba(255,255,255,.28); border-top-right-radius: 6px"></div>
<div style="position: absolute; left: 0; bottom: 0; width: 18px; height: 18px; border-left: 1.5px solid rgba(255,255,255,.28); border-bottom: 1.5px solid rgba(255,255,255,.28); border-bottom-left-radius: 6px"></div>
<div style="position: absolute; right: 0; bottom: 0; width: 18px; height: 18px; border-right: 1.5px solid rgba(255,255,255,.28); border-bottom: 1.5px solid rgba(255,255,255,.28); border-bottom-right-radius: 6px"></div>
</div>
<div aria-hidden="true" style="position: absolute; left: 106px; bottom: 104px; width: 56px; height: 56px; border-radius: 50%; border: 2px solid rgba(255,255,255,.35); box-sizing: border-box"></div>
<div role="img" aria-label="\u30B9\u30EF\u30A4\u30D7\u3067\u30B2\u30FC\u30E0\u3078" style="position: absolute; left: 0; right: 0; top: 138px; text-align: center; font-family: 'Gochi Hand', 'Comic Sans MS', cursive; line-height: 1; pointer-events: none">
<div style="font-size: 52px; color: #E1F04B; text-shadow: 3px 3px 0 #2461DE; white-space: nowrap"><span class="for" data-for="3"></span></div>
<div style="font-size: 58px; color: #FF69AC; text-shadow: 3px 3px 0 #2461DE; white-space: nowrap"><span class="for" data-for="4"></span></div>
</div>
<div aria-hidden="true" style="position: absolute; left: 34px; bottom: 60px; width: 140px; height: 26px; pointer-events: none">
<div style="position: absolute; left: 10px; right: 14px; top: 11px; height: 0; border-top: 3.5px dashed #FF69AC"></div>
<svg width="16" height="24" viewBox="0 0 16 24" fill="none" stroke="#FF69AC" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" style="position: absolute; right: -4px; top: 1px"><path d="M3 3l10 9-10 9"></path></svg>
<div class="myg-anim myg-swipe" style="position: absolute; left: 0; top: 0; width: 26px; height: 26px; box-sizing: border-box; border-radius: 50%; background: #E1F04B; border: 3px solid #2461DE; animation: myg-swipe 1.7s ease-in-out infinite"></div>
</div>
<div style="position: absolute; left: 0; bottom: 14px; width: 252px; height: 44px; display: flex; transition: transform .36s cubic-bezier(.3,.7,.2,1); transform: {{ stripShift }}">
<button aria-label="\u30B2\u30FC\u30E0\u4F5C\u6210\u306B\u5207\u308A\u66FF\u3048\u308B" data-on-click="goIdeas" style="width: 84px; height: 44px; font-size: 11px; font-weight: 600; letter-spacing: .08em; color: #FFFFFF">\u30B2\u30FC\u30E0</button>
<div aria-hidden="true" style="width: 84px; height: 44px; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 600; letter-spacing: .08em; color: {{ postColor }}">\u6295\u7A3F</div>
<div aria-hidden="true" style="width: 84px; height: 44px; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 600; letter-spacing: .08em; color: rgba(255,255,255,.3)">\u4F5C\u6210</div>
</div>
<div aria-hidden="true" style="position: absolute; left: 133px; bottom: 12px; width: 5px; height: 5px; border-radius: 50%; background: #FFFFFF"></div>
</div>
</span>


<span class="if" data-if="composer">
<div style="position: absolute; inset: 0; background: #111214">
<div style="position: absolute; left: 0; right: 0; top: 18px; text-align: center; font-size: 11px; font-weight: 600; letter-spacing: .12em; color: rgba(255,255,255,.85)">\u30B2\u30FC\u30E0</div>
<div style="position: absolute; left: 11px; top: 46px; width: 249px; height: 250px; box-sizing: border-box; border-radius: 20px; background: #1B1B1B; padding: 16px 16px 0">
<span class="if" data-if="s3">
<div style="font-size: 14px; font-weight: 500; color: #8E929B"><span class="myg-anim" style="display: inline-block; width: 1.5px; height: 15px; background: #B9C4FF; vertical-align: -2px; margin-right: 3px; animation: myg-caret 1s steps(2,end) infinite"></span>\u30A2\u30A4\u30C7\u30A2\u3092\u5165\u529B</div>
</span>
<span class="if" data-if="s4">
<div style="font-size: 13.5px; line-height: 1.52; font-weight: 600; color: #F6F6F8">{{ promptA }}<span class="if" data-if="hasChip"><span class="ja-tilt"><i aria-hidden="true"></i>\u50BE\u304D\u64CD\u4F5C</span></span>{{ promptB }}<span class="if" data-if="typing"><span class="myg-anim" style="display: inline-block; width: 1.5px; height: 14px; background: #B9C4FF; vertical-align: -2px; margin-left: 2px; animation: myg-caret 1s steps(2,end) infinite"></span></span></div>
</span>

<div style="position: absolute; left: 10px; bottom: 10px; width: 44px; height: 44px">
<span class="if" data-if="s3"><div class="myg-anim" aria-hidden="true" style="position: absolute; inset: 2px; border-radius: 50%; border: 2px solid #E1F04B; animation: myg-pulse 1.6s ease-out infinite"></div></span>
<button aria-label="\u30A2\u30A4\u30C7\u30A2\u3092\u30BF\u30C3\u30D7" data-on-click="goType" style="position: absolute; inset: 0; border-radius: 50%; display: flex; align-items: center; justify-content: center">
<span class="if" data-if="s3"><img src="assets/bulb_off.png" alt="" style="display: block; width: 30px; height: 35px"></span><span class="if" data-if="s4"><img src="assets/bulb_on.png" alt="" style="display: block; width: 28px; height: 36px"></span>
</button>
</div>

<div style="position: absolute; right: 10px; bottom: 10px; width: 60px; height: 44px">
<span class="if" data-if="starReady"><div class="myg-anim" aria-hidden="true" style="position: absolute; inset: 3px 0; border-radius: 20px; border: 2px solid #FF69AC; animation: myg-pulse 1.6s ease-out infinite"></div></span>
<button aria-label="\u50BE\u304D\u8FF7\u8DEF\u3092\u4F5C\u308B" data-on-click="goMaze" style="position: absolute; inset: 0; display: flex; align-items: center; justify-content: center">
<img src="assets/star.png" alt="" style="display: block; width: 54px; height: 33px; border-radius: 17px; transition: filter .25s, opacity .25s; filter: {{ starFilter }}; opacity: {{ starOpacity }}">
</button>
<img src="assets/at.png" alt="" aria-hidden="true" style="position: absolute; right: 70px; top: 10px; width: 23px; height: 24px; opacity: .9">
</div>

<span class="if" data-if="s3">
<div style="position: absolute; left: 18px; bottom: 62px; display: flex; flex-direction: column; align-items: flex-start; gap: 4px; pointer-events: none">
<div class="myg-anim" role="img" aria-label="\u30A2\u30A4\u30C7\u30A2\u3092\u30BF\u30C3\u30D7" style="font-family: 'Gochi Hand', 'Comic Sans MS', cursive; font-size: 23px; line-height: 1; color: #E1F04B; text-shadow: 1.5px 1.5px 0 #2461DE; white-space: nowrap; animation: myg-breathe 2.2s ease-in-out infinite;"><span class="for" data-for="5"></span></div>
<svg class="myg-anim" aria-hidden="true" width="16" height="24" viewBox="0 0 16 24" fill="none" stroke="#E1F04B" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" style="margin-left: 6px; animation: myg-nudge 2.2s ease-in-out infinite"><path d="M8 1v20M2 15l6 7 6-7"></path></svg>
</div>
</span>
<span class="if" data-if="starReady">
<div style="position: absolute; right: 22px; bottom: 62px; display: flex; flex-direction: column; align-items: flex-end; gap: 4px; pointer-events: none">
<div class="myg-anim" role="img" aria-label="\u30BF\u30C3\u30D7\u3057\u3066\u4F5C\u6210" style="font-family: 'Gochi Hand', 'Comic Sans MS', cursive; font-size: 23px; line-height: 1; color: #FF69AC; text-shadow: 1.5px 1.5px 0 #2461DE; white-space: nowrap; animation: myg-breathe 2.2s ease-in-out infinite;"><span class="for" data-for="6"></span></div>
<svg class="myg-anim" aria-hidden="true" width="16" height="24" viewBox="0 0 16 24" fill="none" stroke="#FF69AC" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" style="margin-right: 10px; animation: myg-nudge 2.2s ease-in-out infinite"><path d="M8 1v20M2 15l6 7 6-7"></path></svg>
</div>
</span>
</div>

<span class="if" data-if="s3">
<div aria-hidden="true" style="position: absolute; left: 11px; top: 312px; width: 249px; display: flex; flex-direction: column; gap: 16px">
<div style="display: flex; justify-content: space-around; font-size: 12px; font-weight: 600">
<div style="color: #8E929B">\u753B\u50CF</div>
<div style="color: #FFFFFF">\u4ED5\u639B\u3051</div>
<div style="color: #8E929B">\u30C6\u30F3\u30D7\u30EC\u30FC\u30C8</div>
</div>
<div style="display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px">
<div style="height: 56px; border-radius: 12px; background: #1B1B1B"></div>
<div style="height: 56px; border-radius: 12px; background: #1B1B1B"></div>
<div style="height: 56px; border-radius: 12px; background: #1B1B1B"></div>
<div style="height: 56px; border-radius: 12px; background: #1B1B1B"></div>
</div>
</div>
</span>
<span class="if" data-if="s4">
<div aria-hidden="true" style="position: absolute; left: 0; right: 0; top: 304px; height: 263px; box-sizing: border-box; background: #191B1F; padding: 12px 8px 0; display: flex; flex-direction: column; gap: 9px; align-items: center">
<div style="display: grid; grid-template-columns: repeat(10, minmax(0, 1fr)); gap: 5px; width: 255px">
<span class="for" data-for="7"></span>
</div>
<div style="display: grid; grid-template-columns: repeat(9, minmax(0, 1fr)); gap: 5px; width: 229px">
<span class="for" data-for="8"></span>
</div>
<div style="display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 5px; width: 177px">
<span class="for" data-for="9"></span>
</div>
</div>
</span>
</div>
</span>



<span class="if" data-if="e1">
<div style="position: absolute; inset: 0; background: #111214">
<svg aria-hidden="true" width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="rgba(255,255,255,.45)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="position: absolute; left: 14px; top: 15px"><path d="M11 3L5 9l6 6"></path></svg>
<div style="position: absolute; left: 0; right: 0; top: 18px; text-align: center; font-size: 11px; font-weight: 600; letter-spacing: .12em; color: rgba(255,255,255,.85)">\u30B2\u30FC\u30E0</div>
<div class="ja-preview" role="img" aria-label="\u4F5C\u6210\u3057\u305F\u8FF7\u8DEF\u30B2\u30FC\u30E0" style="position: absolute; left: 54px; top: 42px; width: 163px; height: 250px; border-radius: 16px; display: block;font-size:11px"><img src="assets/maze.jpg" alt=""><div class="top"><span>\u30EC\u30D9\u30EB 1</span><span>\u30B9\u30B3\u30A2 0</span></div><div class="bottom">\u50BE\u3051\u308B\u304B\u30B9\u30EF\u30A4\u30D7\u3057\u3066<br>\u8F2A\u306E\u4E2D\u3078</div></div>
<div aria-hidden="true" style="position: absolute; left: 14px; top: 304px; width: 182px; height: 30px; box-sizing: border-box; border-radius: 15px; background: #1B1B1B; color: #6E727B; font-size: 10.5px; display: flex; align-items: center; padding: 0 13px">\u30A2\u30A4\u30C7\u30A2\u3092\u5165\u529B\u2026</div>
<div class="ja-tools" aria-hidden="true"><img src="assets/toolbar.png" alt=""><span>\u7DE8\u96C6</span><span>\u6587\u5B57</span><span>\u753B\u50CF</span><span>\u97F3\u697D</span></div>
<div style="position: absolute; right: 10px; top: 346px; width: 44px; height: 44px">
<div class="myg-anim" aria-hidden="true" style="position: absolute; inset: 1px; border-radius: 50%; border: 2px solid #E1F04B; animation: myg-pulse 1.6s ease-out infinite"></div>
<button aria-label="\u6B21\u3078" data-on-click="goConfirm" style="position: absolute; inset: 0; display: flex; align-items: center; justify-content: center"><img src="assets/next.png" alt="" style="display: block; width: 34px; height: 34px"></button>
</div>
<div style="position: absolute; right: 16px; top: 284px; display: flex; flex-direction: column; align-items: flex-end; gap: 4px; pointer-events: none">
<div class="myg-anim" role="img" aria-label="\u300C\u6B21\u3078\u300D\u3092\u30BF\u30C3\u30D7" style="font-family: 'Gochi Hand', 'Comic Sans MS', cursive; font-size: 23px; line-height: 1; color: #E1F04B; text-shadow: 1.5px 1.5px 0 #2461DE; white-space: nowrap; animation: myg-breathe 2.2s ease-in-out infinite;"><span class="for" data-for="10"></span></div>
<div style="margin-right: 8px"><svg class="myg-anim" aria-hidden="true" width="16" height="24" viewBox="0 0 16 24" fill="none" stroke="#E1F04B" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" style="display: block; animation: myg-nudge 2.2s ease-in-out infinite"><path d="M8 1v20M2 15l6 7 6-7"></path></svg></div>
</div>
</div>
</span>


<span class="if" data-if="e2">
<div style="position: absolute; inset: 0; background: #111214">
<svg aria-hidden="true" width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="rgba(255,255,255,.45)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="position: absolute; left: 14px; top: 15px"><path d="M11 3L5 9l6 6"></path></svg>
<div style="position: absolute; left: 0; right: 0; top: 17px; text-align: center; font-size: 12px; font-weight: 600; color: rgba(255,255,255,.9)">\u65B0\u3057\u3044\u30B2\u30FC\u30E0</div>
<div class="ja-preview" role="img" aria-label="\u3042\u306A\u305F\u306E\u30B2\u30FC\u30E0" style="position: absolute; left: 97px; top: 42px; width: 77px; height: 118px; border-radius: 10px; display: block;font-size:5.2px"><img src="assets/maze.jpg" alt=""><div class="top"><span>\u30EC\u30D9\u30EB 1</span><span>\u30B9\u30B3\u30A2 0</span></div><div class="bottom">\u50BE\u3051\u308B\u304B\u30B9\u30EF\u30A4\u30D7\u3057\u3066<br>\u8F2A\u306E\u4E2D\u3078</div></div>
<div aria-hidden="true" style="position: absolute; left: 14px; top: 172px; width: 243px; height: 32px; box-sizing: border-box; border-radius: 16px; background: #1B1B1B; color: #6E727B; font-size: 11px; display: flex; align-items: center; padding: 0 13px"><span class="myg-anim" style="display: inline-block; width: 1.5px; height: 14px; background: #B9C4FF; margin-right: 3px; animation: myg-caret 1s steps(2,end) infinite"></span>\u8AAC\u660E\u3092\u8FFD\u52A0</div>
<div aria-hidden="true" style="position: absolute; left: 14px; top: 214px; width: 118px; height: 34px; box-sizing: border-box; border-radius: 17px; background: #1F2023; color: rgba(255,255,255,.4); font-size: 11.5px; font-weight: 600; display: flex; align-items: center; justify-content: center">\u9001\u4FE1</div>
<div style="position: absolute; left: 135px; top: 209px; width: 126px; height: 44px">
<div class="myg-anim" aria-hidden="true" style="position: absolute; inset: 2px 0; border-radius: 22px; border: 2px solid #FF69AC; animation: myg-pulse 1.6s ease-out infinite"></div>
<button aria-label="\u6295\u7A3F" data-on-click="goPost" style="position: absolute; inset: 0; display: flex; align-items: center; justify-content: center"><span class="ja-post"><i aria-hidden="true">\u2191</i>\u6295\u7A3F</span></button>
</div>
<div aria-hidden="true" style="position: absolute; left: 0; right: 0; top: 262px; height: 305px; box-sizing: border-box; background: #191B1F; padding: 12px 8px 0; display: flex; flex-direction: column; gap: 8px; opacity: .55">
<div style="display: grid; grid-template-columns: repeat(10, minmax(0, 1fr)); gap: 5px"><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div></div>
<div style="display: grid; grid-template-columns: repeat(9, minmax(0, 1fr)); gap: 5px; padding: 0 13px"><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div></div>
<div style="display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 5px; padding: 0 38px"><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div></div>
</div>
<div style="position: absolute; right: 22px; top: 258px; display: flex; flex-direction: column; align-items: flex-end; gap: 4px; pointer-events: none">
<div style="margin-right: 42px; transform: rotate(180deg)"><svg class="myg-anim" aria-hidden="true" width="16" height="24" viewBox="0 0 16 24" fill="none" stroke="#FF69AC" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" style="display: block; animation: myg-nudge 2.2s ease-in-out infinite"><path d="M8 1v20M2 15l6 7 6-7"></path></svg></div>
<div class="myg-anim" role="img" aria-label="\u300C\u6295\u7A3F\u300D\u3092\u30BF\u30C3\u30D7" style="font-family: 'Gochi Hand', 'Comic Sans MS', cursive; font-size: 23px; line-height: 1; color: #FF69AC; text-shadow: 1.5px 1.5px 0 #2461DE; white-space: nowrap; animation: myg-breathe 2.2s ease-in-out infinite;"><span class="for" data-for="11"></span></div>
</div>
</div>
</span>

<span class="if" data-if="s5">
<div style="position: absolute; inset: 0; background: {{ g.bg }}; color: {{ g.fg }}; font-family: 'Special Elite', 'Courier New', monospace; transition: background .4s">
<div style="position: absolute; left: 22px; right: 22px; top: 22px; display: flex; align-items: baseline; justify-content: space-between; font-size: 13px; letter-spacing: .14em">
<div>\u30EC\u30D9\u30EB {{ levelNo }}</div>
<div>\u30B9\u30B3\u30A2 {{ score }}</div>
</div>
<div class="{{ boardClass }}" role="application" aria-label="\u30B9\u30EF\u30A4\u30D7\u3001\u7AEF\u672B\u306E\u50BE\u304D\u3001\u77E2\u5370\u30AD\u30FC\u3067\u767D\u3044\u30DC\u30FC\u30EB\u3092\u8F2A\u306E\u4E2D\u307E\u3067\u8EE2\u304C\u305D\u3046\u3002" tabindex="0" data-on-keydown="keyDown" data-on-pointerdown="dragDown" data-on-pointermove="dragMove" data-on-pointerup="dragUp" data-on-pointercancel="dragUp" style="position: absolute; left: 12px; top: 56px; width: 247px; height: 247px; box-sizing: border-box; background: {{ g.paper }}; border: 2px solid #1E1B16; border-radius: 13px 16px 12px 17px / 16px 12px 17px 13px; box-shadow: 2px 3px 0 #1E1B16; touch-action: none; cursor: grab; outline-offset: 4px">
<div style="position: absolute; left: 12.5px; top: 12.5px; width: 218px; height: 218px">
<div style="position: absolute; inset: 0; filter: url(#myg-rough)">
<span class="for" data-for="12"></span>
<span class="for" data-for="13"></span>
</div>
<span class="for" data-for="14"></span>
<div class="myg-anim" aria-hidden="true" style="position: absolute; box-sizing: border-box; border-radius: 50%; border: 3.5px solid {{ g.ring }}; outline: 2px solid #1E1B16; background: {{ g.paper }}; animation: myg-ring 1.5s ease-in-out infinite; {{ exitPos }}"></div>
<div aria-hidden="true" style="position: absolute; box-sizing: border-box; border-radius: 50%; background: #FFFFFF; border: 2.5px solid #1E1B16; transition: left .11s ease-out, top .11s ease-out; {{ ballPos }}"></div>
</div>
<span class="if" data-if="stamp">
<div class="myg-anim" style="position: absolute; left: 85px; top: 85px; width: 74px; height: 74px; box-sizing: border-box; display: flex; align-items: center; justify-content: center; background: {{ g.sticker }}; color: #1E1B16; border: 2px solid #1E1B16; border-radius: 50%; transform: rotate(-7deg); animation: myg-stamp .38s ease-out both; font-family: 'Amatic SC', cursive; font-weight: 700; font-size: 44px; line-height: 1">+1</div>
</span>
</div>
<div aria-live="polite" style="position: absolute; left: 20px; right: 20px; top: 316px; text-align: center; font-family: 'Amatic SC', 'Special Elite', cursive; font-weight: 700; font-size: 18px; line-height: 1.28; letter-spacing: 0">{{ hint }}</div>
<span class="if" data-if="done">
<button data-on-click="replay" style="position: absolute; left: 62px; top: 360px; width: 147px; height: 46px; background: {{ g.paper }}; color: #1E1B16; border: 2px solid #1E1B16; border-radius: 12px 15px 11px 16px / 15px 11px 15px 12px; box-shadow: 2px 3px 0 #1E1B16; font-family: 'Special Elite', monospace; font-size: 14px; letter-spacing: .1em; padding-top: 3px">\u6700\u521D\u304B\u3089</button>
</span>
<svg aria-hidden="true" width="271" height="567" style="position: absolute; left: 0; top: 0; pointer-events: none; mix-blend-mode: multiply">
<rect width="271" height="567" filter="url(#myg-grain)" opacity=".3"></rect>
</svg>
</div>
</span>

</div>
</div>

</div>
</div>
</div>`,Qc={"\u300C\u6295\u7A3F\u300D\u3092\u30BF\u30C3\u30D7":"LABEL_1","\u300C\u6B21\u3078\u300D\u3092\u30BF\u30C3\u30D7":"LABEL_2",\u30BF\u30C3\u30D7\u3057\u3066\u4F5C\u6210:"LABEL_3",\u30A2\u30A4\u30C7\u30A2\u3092\u30BF\u30C3\u30D7:"LABEL_4",\u30B9\u30EF\u30A4\u30D7\u3067\u30B2\u30FC\u30E0\u3078:"LABEL_5",\u6700\u521D\u304B\u3089:"LABEL_6","\u30B9\u30EF\u30A4\u30D7\u3001\u7AEF\u672B\u306E\u50BE\u304D\u3001\u77E2\u5370\u30AD\u30FC\u3067\u767D\u3044\u30DC\u30FC\u30EB\u3092\u8F2A\u306E\u4E2D\u307E\u3067\u8EE2\u304C\u305D\u3046\u3002":"LABEL_7",\u6295\u7A3F:"LABEL_8",\u9001\u4FE1:"LABEL_9",\u8AAC\u660E\u3092\u8FFD\u52A0:"LABEL_10",\u3042\u306A\u305F\u306E\u30B2\u30FC\u30E0:"LABEL_11",\u65B0\u3057\u3044\u30B2\u30FC\u30E0:"LABEL_12",\u6B21\u3078:"LABEL_13","\u30A2\u30A4\u30C7\u30A2\u3092\u5165\u529B\u2026":"LABEL_14",\u4F5C\u6210\u3057\u305F\u8FF7\u8DEF\u30B2\u30FC\u30E0:"LABEL_15",\u30B2\u30FC\u30E0:"LABEL_16",\u30C6\u30F3\u30D7\u30EC\u30FC\u30C8:"LABEL_17",\u4ED5\u639B\u3051:"LABEL_18",\u753B\u50CF:"LABEL_19",\u50BE\u304D\u8FF7\u8DEF\u3092\u4F5C\u308B:"LABEL_20",\u50BE\u304D\u64CD\u4F5C:"LABEL_21",\u30A2\u30A4\u30C7\u30A2\u3092\u5165\u529B:"LABEL_22",\u4F5C\u6210:"LABEL_23",\u30B2\u30FC\u30E0\u4F5C\u6210\u306B\u5207\u308A\u66FF\u3048\u308B:"LABEL_24",\u81EA\u5206\u3060\u3051\u306E\u30B2\u30FC\u30E0\u3092\u4F5C\u308D\u3046:"GAME_TITLE"};function zf(e,t){let n=r=>t[Qc[r]]??r;for(let r of e.querySelectorAll("*")){for(let i of["aria-label","alt","title","placeholder"])r.hasAttribute(i)&&r.setAttribute(i,n(r.getAttribute(i)));for(let i of r.childNodes)i.nodeType===Node.TEXT_NODE&&Qc[i.data.trim()]&&(i.data=n(i.data.trim()))}}async function Nf(e,t){let n=Object.fromEntries((t.texts||[]).map(i=>[i.id,i.value]));for(let[i,l]of Object.entries({lang:"ja"}))document.documentElement.setAttribute(i,l);for(let[i,l]of Object.entries({}))document.body.setAttribute(i,l);document.title=n.GAME_TITLE||"\u81EA\u5206\u3060\u3051\u306E\u30B2\u30FC\u30E0\u3092\u4F5C\u308D\u3046",e.setAttribute("aria-label",document.title);let r=document.createElement("style");r.textContent=Cf,e.appendChild(r),bc(e,Ff),zf(e,n),function(){let l="\u50BE\u304D\u64CD\u4F5C\u3067\u904A\u3079\u308B\u8FF7\u8DEF\u3092\u4F5C\u3063\u3066\u3002\u5206\u304B\u308C\u9053\u3084\u884C\u304D\u6B62\u307E\u308A\u3092\u907F\u3051\u3066\u30DC\u30FC\u30EB\u3092\u30B4\u30FC\u30EB\u307E\u3067\u904B\u3076\u30681\u70B9\u7372\u5F97\u3002\u30AF\u30EA\u30A2\u3059\u308B\u305F\u3073\u306B\u96E3\u3057\u304F\u3057\u3066\u306D\u3002",o=l.indexOf("\u50BE\u304D\u64CD\u4F5C"),s=[["1111111","1000001","1011101","1000101","1110101","1000001","1111111"],["111111111","100010001","101010101","101000101","101110101","100010101","111010101","100000101","111111111"],["11111111111","10000010001","10111010101","10100000101","10101111101","10100010001","10111010111","10001010001","11101011101","10000000001","11111111111"]],a=[{bg:"#2461DE",fg:"#FFF7DC",paper:"#FFF7DC",path:"#F7E835",ring:"#EC58A6",sticker:"#38D2A0",btn:"#FF6E83",mis:"#EC58A6"},{bg:"#F65B0A",fg:"#1E1B16",paper:"#F7F2DF",path:"#6D92F1",ring:"#FFF22B",sticker:"#F7E835",btn:"#F7F2DF",mis:"#FFF22B"},{bg:"#AD79D9",fg:"#1E1B16",paper:"#FFF4D5",path:"#E1F04B",ring:"#FF69AC",sticker:"#FF69AC",btn:"#E1F04B",mis:"#E1F04B"}],d=218;class g{constructor(){this.props={startStep:new URLSearchParams(location.search).get("step")||1},this.state={}}setState(c){Object.assign(this.state,c),window.__update&&window.__update()}S(){let c=Number(this.props.startStep??1)||1,v={step:c===41||c===42?c:Math.min(c,5),level:c===6?1:c===7||c===8?2:0,typed:c===4||c>=41?l.length:0,sliding:!1,posted:!1,col:1,row:1,trail:[],score:c===6?1:c===7?2:c===8?3:0,phase:c===8?"done":"play",zoomed:c>=3,bump:!1,tiltOn:!1,tiltFail:!1};return c===8&&(v.col=9,v.row=9),Object.assign(v,this.state||{})}componentWillUnmount(){clearInterval(this._type),clearTimeout(this._t1),clearTimeout(this._t2),clearTimeout(this._t3),clearTimeout(this._tz),clearTimeout(this._tp1),clearTimeout(this._tp2),this.stopTilt()}tone(c){try{this._ac=this._ac||new(window.AudioContext||window.webkitAudioContext);let v=this._ac,y=v.createOscillator(),S=v.createGain();y.frequency.value=c,S.gain.setValueAtTime(.04,v.currentTime),S.gain.exponentialRampToValueAtTime(.001,v.currentTime+.13),y.connect(S).connect(v.destination),y.start(),y.stop(v.currentTime+.14)}catch{}}goIdeas(){this.S().sliding||(this.setState({sliding:!0}),this._t1=setTimeout(()=>{let c=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;this.setState({step:3,sliding:!1,zoomed:c}),c||(this._tz=setTimeout(()=>this.setState({zoomed:!0}),550))},400))}goType(){if(this.S().step!==3)return;this.tone(440);let c=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;this.setState({step:4,typed:c?l.length:0}),!c&&(this._type=setInterval(()=>{let v=Math.min(l.length,this.S().typed+2);this.setState({typed:v}),v>=l.length&&clearInterval(this._type)},16))}move(c,v){let y=this.S();if(y.step!==5||y.phase!=="play")return;let S=s[y.level],z=S.length;if(!S[y.row+v]||S[y.row+v][y.col+c]!=="0"){this.tone(130),this.setState({bump:!0}),this._t3=setTimeout(()=>this.setState({bump:!1}),180);return}let $=y.col+c,he=y.row+v,We=y.trail.concat([[y.col,y.row]]).slice(-120);if($!==z-2||he!==z-2){this.tone(330),this.setState({col:$,row:he,trail:We});return}this.tone(680),this.setState({col:$,row:he,trail:We,score:y.score+1,phase:"stamp"}),this._t2=setTimeout(()=>{let tt=this.S();tt.level<s.length-1?this.setState({level:tt.level+1,col:1,row:1,trail:[],phase:"play"}):(this.stopTilt(),this.setState({phase:"done",tiltOn:!1}))},1150)}stopTilt(){var v,y,S,z;let c=this._tilt;if(this._tilt=null,this._tiltAsked=!1,!!c){try{(y=(v=window.tt)==null?void 0:v.offGyroscopeChange)==null||y.call(v,c)}catch{}try{(z=(S=window.tt)==null?void 0:S.stopGyroscope)==null||z.call(S)}catch{}}}enableTilt(){var $,he;if(this._tilt||this.S().step!==5)return;if(!(($=window.tt)!=null&&$.onGyroscopeChange)||!((he=window.tt)!=null&&he.startGyroscope)){this.setState({tiltFail:!0,tiltOn:!1});return}let c,v,y=0,S=We=>{if(this._tilt!==S||document.hidden||this._p||!We||We.result===-1)return;let{roll:tt,pitch:yn}=We;if(!Number.isFinite(tt)||!Number.isFinite(yn))return;if(c===void 0){c=tt,v=yn,this.setState({tiltOn:!0,tiltFail:!1});return}let vn=tt-c,me=yn-v;Math.max(Math.abs(vn),Math.abs(me))<Math.PI/20||performance.now()-y<235||(y=performance.now(),Math.abs(vn)>Math.abs(me)?this.move(Math.sign(vn),0):this.move(0,Math.sign(me)))};this._tilt=S;let z=()=>{this._tilt===S&&(this.stopTilt(),this.setState({tiltOn:!1,tiltFail:!0}))};try{window.tt.onGyroscopeChange(S),window.tt.startGyroscope({interval:50,fail:z})}catch{z()}}renderVals(){let c=this.S(),v=s[c.level],y=v.length,S=d/y,z=a[c.level],$=[];for(let N=0;N<y;N++)for(let P=0;P<y;P++)if(v[N][P]==="0"){let B=P*S,nt=N*S;$.push({ink:"left:"+(B-2.6).toFixed(1)+"px;top:"+(nt-2.6).toFixed(1)+"px;width:"+(S+5.2).toFixed(1)+"px;height:"+(S+5.2).toFixed(1)+"px;border-radius:5px",fill:"left:"+(B-1).toFixed(1)+"px;top:"+(nt-1).toFixed(1)+"px;width:"+(S+2).toFixed(1)+"px;height:"+(S+2).toFixed(1)+"px"})}let he=(N,P,B)=>"left:"+((N+.5)*S-B/2).toFixed(1)+"px;top:"+((P+.5)*S-B/2).toFixed(1)+"px;width:"+B.toFixed(1)+"px;height:"+B.toFixed(1)+"px",We={},tt=c.trail.filter(([N,P])=>{let B=N+"_"+P;return We[B]?!1:(We[B]=1,!0)}).map(([N,P])=>({pos:"left:"+((N+.5)*S-2).toFixed(1)+"px;top:"+((P+.5)*S-2).toFixed(1)+"px"})),yn=c.step===5&&c.phase==="play",vn=["\uFF0B\u3092\u30BF\u30C3\u30D7","\u30B9\u30EF\u30A4\u30D7\u3067\u30B2\u30FC\u30E0\u3078","\u30A2\u30A4\u30C7\u30A2\u3092\u30BF\u30C3\u30D7","\u661F\u3092\u30BF\u30C3\u30D7","\u8FF7\u8DEF\u3067\u904A\u307C\u3046"],me=c.typed,xn=N=>N.split("").map((P,B)=>({ch:P===" "?"\xA0":P,st:"transform: translateY("+(Math.sin(B*2.3+N.length)*1.5).toFixed(1)+"px) rotate("+(Math.sin(B*4.1+N.length)*6).toFixed(1)+"deg)"})),It=N=>N.split("").map((P,B)=>({ch:P===" "?"\xA0":P,st:"transform: translateY("+(Math.sin(B*2.3+N.length)*2.2).toFixed(1)+"px) rotate("+(Math.sin(B*4.1+1)*9).toFixed(1)+"deg) scale(1,"+(1+Math.cos(B*3.1)*.1).toFixed(2)+")"}));return{s1:c.step===1,s2:c.step===2,s3:c.step===3,s4:c.step===4,s5:c.step===5,composer:c.step===3||c.step===4,goCamera:()=>this.setState({step:2}),shellBg:c.zoomed&&c.step>=3?c.step===5?z.bg:"#111214":"#FFFFFF",shellLine:c.zoomed&&c.step>=3?c.step===5?z.bg:"#111214":"#17181A",pageBg:c.step===5?z.bg:c.zoomed&&c.step>=3?"#111214":"#F3F1EA",zoomT:c.zoomed&&c.step>=3?"translate(-86.2px, -67.5px) scale(1.4435)":"translate(15.6px, -4.6px) scale(.92)",scrR:c.zoomed&&c.step>=3?"0px":"36px",cA:xn("\u81EA\u5206\u3060\u3051\u306E"),cB:xn("\u30B2\u30FC\u30E0\u3092"),cC:xn("\u4F5C\u308D\u3046"),wA:xn("\u30B9\u30EF\u30A4\u30D7\u3067"),wB:xn("\u30B2\u30FC\u30E0\u3078"),goIdeas:()=>this.goIdeas(),swipeDown:N=>{this._sw={x:N.clientX,y:N.clientY}},swipeUp:N=>{let P=this._sw;if(this._sw=null,!P)return;let B=N.clientX-P.x,nt=N.clientY-P.y;Math.abs(B)>22&&Math.abs(B)>Math.abs(nt)*1.2&&this.goIdeas()},stripShift:c.sliding?"translateX(93.5px)":"translateX(9.5px)",postColor:c.sliding?"rgba(255,255,255,.3)":"rgba(255,255,255,.55)",goType:()=>this.goType(),bulbSrc:c.step===3?"/_blob/f6d37c7d5a8bc75e5435b9bfb4f52264":"/_blob/0f8522b0c36ee8afb3b56356048f2547",gTap:It("\u30BF\u30C3\u30D7\u3057\u3066\u4F5C\u6210"),gSwipe:It("\u30B9\u30EF\u30A4\u30D7\u3067\u30B2\u30FC\u30E0\u3078"),gIdeas:It("\u30A2\u30A4\u30C7\u30A2\u3092\u30BF\u30C3\u30D7"),gCreate:It("\u30BF\u30C3\u30D7\u3057\u3066\u4F5C\u6210"),promptA:l.slice(0,Math.min(me,o)),hasChip:me>o,promptChip:l.slice(o,Math.min(me,o+4)),promptB:me>o+4?l.slice(o+4,me):"",typing:c.step===4&&me<l.length,starReady:c.step===4&&me>=l.length,starFilter:c.step===4&&me>=l.length?"none":"grayscale(1)",starOpacity:c.step===4&&me>=l.length?"1":".4",goMaze:()=>{let N=this.S();N.step!==4||N.typed<l.length||(this.tone(550),this.setState({step:41}))},goConfirm:()=>{this.S().step===41&&(this.tone(550),this.setState({step:42}))},goPost:()=>{this.S().step===42&&(this.tone(660),this.setState({step:5,level:0,col:1,row:1,trail:[],score:0,phase:"play"}))},e1:c.step===41,e2:c.step===42,gNext:It("\u300C\u6B21\u3078\u300D\u3092\u30BF\u30C3\u30D7"),gPost:It("\u300C\u6295\u7A3F\u300D\u3092\u30BF\u30C3\u30D7"),keys10:Array(10).fill(0),keys9:Array(9).fill(0),keys7:Array(7).fill(0),g:z,levelNo:c.level+1,score:c.score,scoreLabel:"\u30B9\u30B3\u30A2 "+c.score,cells:$,dots:tt,exitPos:he(y-2,y-2,S*.64),ballPos:he(c.col,c.row,S*.6),boardClass:c.bump?"myg-anim myg-bumping":"",stamp:c.step===5&&c.phase==="stamp",done:c.step===5&&c.phase==="done",hint:c.phase==="done"?"\u3084\u3063\u305F\u306D\uFF01":c.phase==="stamp"?"\u6B21\u306F\u5206\u304B\u308C\u9053\u304C\u5897\u3048\u308B\u3088":"\u50BE\u3051\u308B\u304B\u30B9\u30EF\u30A4\u30D7\u3057\u3066\u8F2A\u306E\u4E2D\u3078",dragDown:N=>{if(!(!yn||this._p)){this._tiltAsked||(this._tiltAsked=!0,this.enableTilt());try{N.currentTarget.setPointerCapture(N.pointerId)}catch{}this._p={id:N.pointerId,x:N.clientX,y:N.clientY}}},dragMove:N=>{let P=this._p;if(!P||P.id!==N.pointerId)return;let B=N.clientX-P.x,nt=N.clientY-P.y;Math.max(Math.abs(B),Math.abs(nt))<S*.6||(P.x=N.clientX,P.y=N.clientY,Math.abs(B)>Math.abs(nt)?this.move(Math.sign(B),0):this.move(0,Math.sign(nt)))},keyDown:N=>{let P={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[N.key];P&&(N.preventDefault(),this.move(P[0],P[1]))},dragUp:()=>{this._p=null},mvU:()=>this.move(0,-1),mvD:()=>this.move(0,1),mvL:()=>this.move(-1,0),mvR:()=>this.move(1,0),pad:c.phase!=="done",enableTilt:()=>this.enableTilt(),tiltLabel:c.tiltOn?"\u50BE\u304D\u64CD\u4F5C\u30AA\u30F3":c.tiltFail?"\u30B9\u30EF\u30A4\u30D7\u3067\u64CD\u4F5C":"\u50BE\u304D\u64CD\u4F5C\u3092\u6709\u52B9\u306B",replay:()=>{this.stopTilt(),clearInterval(this._type),clearTimeout(this._tp1),clearTimeout(this._tp2),this.setState({posted:!1,step:1,zoomed:!1,sliding:!1,typed:0,level:0,col:1,row:1,trail:[],score:0,phase:"play"})},stepLabel:c.step+" / 5 \xB7 "+vn[c.step-1],pips:[1,2,3,4,5].map(N=>({style:"width:"+(N===c.step?18:5)+"px;background:"+(N===c.step?"#17181A":N<c.step?"#8C8F94":"#CFCDC5")}))}}}let m=[["cA","l",'<span aria-hidden="true" style="display: inline-block; {{ l.st }}">{{ l.ch }}</span>'],["cB","l",'<span aria-hidden="true" style="display: inline-block; {{ l.st }}">{{ l.ch }}</span>'],["cC","l",'<span aria-hidden="true" style="display: inline-block; {{ l.st }}">{{ l.ch }}</span>'],["wA","l",'<span aria-hidden="true" style="display: inline-block; {{ l.st }}">{{ l.ch }}</span>'],["wB","l",'<span aria-hidden="true" style="display: inline-block; {{ l.st }}">{{ l.ch }}</span>'],["gIdeas","l",'<span aria-hidden="true" style="display: inline-block; {{ l.st }}">{{ l.ch }}</span>'],["gCreate","l",'<span aria-hidden="true" style="display: inline-block; {{ l.st }}">{{ l.ch }}</span>'],["keys10","k",'<div style="height: 27px; border-radius: 6px; background: #2A2D33"></div>'],["keys9","k",'<div style="height: 27px; border-radius: 6px; background: #2A2D33"></div>'],["keys7","k",'<div style="height: 27px; border-radius: 6px; background: #2A2D33"></div>'],["gNext","l",'<span aria-hidden="true" style="display: inline-block; {{ l.st }}">{{ l.ch }}</span>'],["gPost","l",'<span aria-hidden="true" style="display: inline-block; {{ l.st }}">{{ l.ch }}</span>'],["cells","c",'<div style="position: absolute; background: #1E1B16; {{ c.ink }}"></div>'],["cells","c",'<div style="position: absolute; background: {{ g.path }}; {{ c.fill }}"></div>'],["dots","d",'<div aria-hidden="true" style="position: absolute; width: 4px; height: 4px; border-radius: 50%; background: #1E1B16; opacity: .4; {{ d.pos }}"></div>']],h=new g,E=(w,c)=>c.split(".").reduce((v,y)=>v==null?v:v[y],w),_=(w,c)=>w.replace(/\{\{\s*([\w.$]+)\s*\}\}/g,(v,y)=>{let S=E(c,y);return S==null?"":String(S).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/"/g,"&quot;")}),C=(w,c)=>w.replace(/\{\{\s*([\w.$]+)\s*\}\}/g,(v,y)=>{let S=E(c,y);return S==null?"":String(S)}),M=[],p={};(function(){let c=document.getElementById("fit"),v=document.createTreeWalker(c,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT),y;for(;y=v.nextNode();){if(y.nodeType===3){y.nodeValue.includes("{{")&&M.push({node:y,tpl:y.nodeValue,last:null});continue}for(let S of Array.from(y.attributes))if(S.name.startsWith("data-on-")){let z=S.name.slice(8),$=S.value;y.addEventListener(z,he=>p[$]&&p[$](he))}else S.value.includes("{{")&&M.push({el:y,attr:S.name,tpl:S.value,last:null})}})();let u=Array.from(document.querySelectorAll("[data-if]")),f=Array.from(document.querySelectorAll("[data-for]")).map(w=>({el:w,t:m[+w.dataset.for],last:null}));window.__update=function(){let w=h.renderVals();p=w,document.body.style.background=w.pageBg;for(let c of u)c.hidden=!w[c.dataset.if];for(let c of f){let y=(E(w,c.t[0])||[]).map((S,z)=>_(c.t[2],Object.assign({},w,{[c.t[1]]:S,$index:z}))).join("");y!==c.last&&(_f(c.el,y),c.last=y)}for(let c of M){let v=C(c.tpl,w);v!==c.last&&(c.last=v,c.node?c.node.nodeValue=v:c.el.setAttribute(c.attr,v))}},window.__update();function x(){let w=innerWidth/390,c=innerHeight/598;Math.abs(w/c-1)>.06&&(w=c=Math.min(w,c));let v=document.getElementById("fit");v.style.transform="translate("+-195*w+"px,"+-299*c+"px) scale("+w+","+c+")"}addEventListener("resize",x),x(),document.addEventListener("keydown",w=>{let c={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[w.key];c&&!w.defaultPrevented&&h.S().step===5&&(w.preventDefault(),h.move(c[0],c[1]))}),window.game=h,window.addEventListener("pagehide",()=>h.stopTilt()),document.addEventListener("visibilitychange",()=>{document.hidden&&h.stopTilt()}),window.PlayableStartup={getState:()=>({ready:!0,phase:h.S().step===5?"playing":"idle",paused:document.body.classList.contains("paused")}),pause(){h.stopTilt(),document.body.classList.add("paused")},resume(){document.body.classList.remove("paused")},reset(){h.componentWillUnmount(),h.state={},h._p=null,h._tiltAsked=!1,window.__update()}}}()}function Lf(){let e=ji.useRef(null);return ji.useLayoutEffect(()=>{let t=!0;return fetch("./game.config.json",{cache:"no-store"}).then(n=>n.json()).then(n=>{if(t)return Nf(e.current,n)}).catch(n=>{t&&(console.error(n),e.current.textContent="\u30B2\u30FC\u30E0\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093\u3067\u3057\u305F\u3002")}),()=>{t=!1}},[]),(0,os.jsx)("div",{className:"game-scene-root",ref:e,style:{display:"contents"}})}Yc.createRoot(document.getElementById("root")).render((0,os.jsx)(Lf,{}));})();
