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

(()=>{var ld=Object.create;var cu=Object.defineProperty;var od=Object.getOwnPropertyDescriptor;var sd=Object.getOwnPropertyNames;var ud=Object.getPrototypeOf,ad=Object.prototype.hasOwnProperty;var ft=(e,t)=>()=>(t||e((t={exports:{}}).exports,t),t.exports);var cd=(e,t,n,r)=>{if(t&&typeof t=="object"||typeof t=="function")for(let i of sd(t))!ad.call(e,i)&&i!==n&&cu(e,i,{get:()=>t[i],enumerable:!(r=od(t,i))||r.enumerable});return e};var Qr=(e,t,n)=>(n=e!=null?ld(ud(e)):{},cd(t||!e||!e.__esModule?cu(n,"default",{value:e,enumerable:!0}):n,e));var xu=ft(F=>{"use strict";var Gn=Symbol.for("react.element"),fd=Symbol.for("react.portal"),dd=Symbol.for("react.fragment"),pd=Symbol.for("react.strict_mode"),md=Symbol.for("react.profiler"),hd=Symbol.for("react.provider"),vd=Symbol.for("react.context"),gd=Symbol.for("react.forward_ref"),yd=Symbol.for("react.suspense"),wd=Symbol.for("react.memo"),kd=Symbol.for("react.lazy"),fu=Symbol.iterator;function Sd(e){return e===null||typeof e!="object"?null:(e=fu&&e[fu]||e["@@iterator"],typeof e=="function"?e:null)}var mu={isMounted:function(){return!1},enqueueForceUpdate:function(){},enqueueReplaceState:function(){},enqueueSetState:function(){}},hu=Object.assign,vu={};function cn(e,t,n){this.props=e,this.context=t,this.refs=vu,this.updater=n||mu}cn.prototype.isReactComponent={};cn.prototype.setState=function(e,t){if(typeof e!="object"&&typeof e!="function"&&e!=null)throw Error("setState(...): takes an object of state variables to update or a function which returns an object of state variables.");this.updater.enqueueSetState(this,e,t,"setState")};cn.prototype.forceUpdate=function(e){this.updater.enqueueForceUpdate(this,e,"forceUpdate")};function gu(){}gu.prototype=cn.prototype;function El(e,t,n){this.props=e,this.context=t,this.refs=vu,this.updater=n||mu}var _l=El.prototype=new gu;_l.constructor=El;hu(_l,cn.prototype);_l.isPureReactComponent=!0;var du=Array.isArray,yu=Object.prototype.hasOwnProperty,Cl={current:null},wu={key:!0,ref:!0,__self:!0,__source:!0};function ku(e,t,n){var r,i={},l=null,o=null;if(t!=null)for(r in t.ref!==void 0&&(o=t.ref),t.key!==void 0&&(l=""+t.key),t)yu.call(t,r)&&!wu.hasOwnProperty(r)&&(i[r]=t[r]);var s=arguments.length-2;if(s===1)i.children=n;else if(1<s){for(var u=Array(s),f=0;f<s;f++)u[f]=arguments[f+2];i.children=u}if(e&&e.defaultProps)for(r in s=e.defaultProps,s)i[r]===void 0&&(i[r]=s[r]);return{$$typeof:Gn,type:e,key:l,ref:o,props:i,_owner:Cl.current}}function xd(e,t){return{$$typeof:Gn,type:e.type,key:t,ref:e.ref,props:e.props,_owner:e._owner}}function Nl(e){return typeof e=="object"&&e!==null&&e.$$typeof===Gn}function Ed(e){var t={"=":"=0",":":"=2"};return"$"+e.replace(/[=:]/g,function(n){return t[n]})}var pu=/\/+/g;function xl(e,t){return typeof e=="object"&&e!==null&&e.key!=null?Ed(""+e.key):t.toString(36)}function Wr(e,t,n,r,i){var l=typeof e;(l==="undefined"||l==="boolean")&&(e=null);var o=!1;if(e===null)o=!0;else switch(l){case"string":case"number":o=!0;break;case"object":switch(e.$$typeof){case Gn:case fd:o=!0}}if(o)return o=e,i=i(o),e=r===""?"."+xl(o,0):r,du(i)?(n="",e!=null&&(n=e.replace(pu,"$&/")+"/"),Wr(i,t,n,"",function(f){return f})):i!=null&&(Nl(i)&&(i=xd(i,n+(!i.key||o&&o.key===i.key?"":(""+i.key).replace(pu,"$&/")+"/")+e)),t.push(i)),1;if(o=0,r=r===""?".":r+":",du(e))for(var s=0;s<e.length;s++){l=e[s];var u=r+xl(l,s);o+=Wr(l,t,n,u,i)}else if(u=Sd(e),typeof u=="function")for(e=u.call(e),s=0;!(l=e.next()).done;)l=l.value,u=r+xl(l,s++),o+=Wr(l,t,n,u,i);else if(l==="object")throw t=String(e),Error("Objects are not valid as a React child (found: "+(t==="[object Object]"?"object with keys {"+Object.keys(e).join(", ")+"}":t)+"). If you meant to render a collection of children, use an array instead.");return o}function Hr(e,t,n){if(e==null)return e;var r=[],i=0;return Wr(e,r,"","",function(l){return t.call(n,l,i++)}),r}function _d(e){if(e._status===-1){var t=e._result;t=t(),t.then(function(n){(e._status===0||e._status===-1)&&(e._status=1,e._result=n)},function(n){(e._status===0||e._status===-1)&&(e._status=2,e._result=n)}),e._status===-1&&(e._status=0,e._result=t)}if(e._status===1)return e._result.default;throw e._result}var ge={current:null},Kr={transition:null},Cd={ReactCurrentDispatcher:ge,ReactCurrentBatchConfig:Kr,ReactCurrentOwner:Cl};function Su(){throw Error("act(...) is not supported in production builds of React.")}F.Children={map:Hr,forEach:function(e,t,n){Hr(e,function(){t.apply(this,arguments)},n)},count:function(e){var t=0;return Hr(e,function(){t++}),t},toArray:function(e){return Hr(e,function(t){return t})||[]},only:function(e){if(!Nl(e))throw Error("React.Children.only expected to receive a single React element child.");return e}};F.Component=cn;F.Fragment=dd;F.Profiler=md;F.PureComponent=El;F.StrictMode=pd;F.Suspense=yd;F.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=Cd;F.act=Su;F.cloneElement=function(e,t,n){if(e==null)throw Error("React.cloneElement(...): The argument must be a React element, but you passed "+e+".");var r=hu({},e.props),i=e.key,l=e.ref,o=e._owner;if(t!=null){if(t.ref!==void 0&&(l=t.ref,o=Cl.current),t.key!==void 0&&(i=""+t.key),e.type&&e.type.defaultProps)var s=e.type.defaultProps;for(u in t)yu.call(t,u)&&!wu.hasOwnProperty(u)&&(r[u]=t[u]===void 0&&s!==void 0?s[u]:t[u])}var u=arguments.length-2;if(u===1)r.children=n;else if(1<u){s=Array(u);for(var f=0;f<u;f++)s[f]=arguments[f+2];r.children=s}return{$$typeof:Gn,type:e.type,key:i,ref:l,props:r,_owner:o}};F.createContext=function(e){return e={$$typeof:vd,_currentValue:e,_currentValue2:e,_threadCount:0,Provider:null,Consumer:null,_defaultValue:null,_globalName:null},e.Provider={$$typeof:hd,_context:e},e.Consumer=e};F.createElement=ku;F.createFactory=function(e){var t=ku.bind(null,e);return t.type=e,t};F.createRef=function(){return{current:null}};F.forwardRef=function(e){return{$$typeof:gd,render:e}};F.isValidElement=Nl;F.lazy=function(e){return{$$typeof:kd,_payload:{_status:-1,_result:e},_init:_d}};F.memo=function(e,t){return{$$typeof:wd,type:e,compare:t===void 0?null:t}};F.startTransition=function(e){var t=Kr.transition;Kr.transition={};try{e()}finally{Kr.transition=t}};F.unstable_act=Su;F.useCallback=function(e,t){return ge.current.useCallback(e,t)};F.useContext=function(e){return ge.current.useContext(e)};F.useDebugValue=function(){};F.useDeferredValue=function(e){return ge.current.useDeferredValue(e)};F.useEffect=function(e,t){return ge.current.useEffect(e,t)};F.useId=function(){return ge.current.useId()};F.useImperativeHandle=function(e,t,n){return ge.current.useImperativeHandle(e,t,n)};F.useInsertionEffect=function(e,t){return ge.current.useInsertionEffect(e,t)};F.useLayoutEffect=function(e,t){return ge.current.useLayoutEffect(e,t)};F.useMemo=function(e,t){return ge.current.useMemo(e,t)};F.useReducer=function(e,t,n){return ge.current.useReducer(e,t,n)};F.useRef=function(e){return ge.current.useRef(e)};F.useState=function(e){return ge.current.useState(e)};F.useSyncExternalStore=function(e,t,n){return ge.current.useSyncExternalStore(e,t,n)};F.useTransition=function(){return ge.current.useTransition()};F.version="18.3.1"});var Yr=ft((Vm,Eu)=>{"use strict";Eu.exports=xu()});var Ru=ft(Q=>{"use strict";function zl(e,t){var n=e.length;e.push(t);e:for(;0<n;){var r=n-1>>>1,i=e[r];if(0<Gr(i,t))e[r]=t,e[n]=i,n=r;else break e}}function Xe(e){return e.length===0?null:e[0]}function Zr(e){if(e.length===0)return null;var t=e[0],n=e.pop();if(n!==t){e[0]=n;e:for(var r=0,i=e.length,l=i>>>1;r<l;){var o=2*(r+1)-1,s=e[o],u=o+1,f=e[u];if(0>Gr(s,n))u<i&&0>Gr(f,s)?(e[r]=f,e[u]=n,r=u):(e[r]=s,e[o]=n,r=o);else if(u<i&&0>Gr(f,n))e[r]=f,e[u]=n,r=u;else break e}}return t}function Gr(e,t){var n=e.sortIndex-t.sortIndex;return n!==0?n:e.id-t.id}typeof performance=="object"&&typeof performance.now=="function"?(_u=performance,Q.unstable_now=function(){return _u.now()}):(Tl=Date,Cu=Tl.now(),Q.unstable_now=function(){return Tl.now()-Cu});var _u,Tl,Cu,it=[],xt=[],Nd=1,Ue=null,de=3,qr=!1,Qt=!1,Zn=!1,Lu=typeof setTimeout=="function"?setTimeout:null,Pu=typeof clearTimeout=="function"?clearTimeout:null,Nu=typeof setImmediate<"u"?setImmediate:null;typeof navigator<"u"&&navigator.scheduling!==void 0&&navigator.scheduling.isInputPending!==void 0&&navigator.scheduling.isInputPending.bind(navigator.scheduling);function Ol(e){for(var t=Xe(xt);t!==null;){if(t.callback===null)Zr(xt);else if(t.startTime<=e)Zr(xt),t.sortIndex=t.expirationTime,zl(it,t);else break;t=Xe(xt)}}function Ml(e){if(Zn=!1,Ol(e),!Qt)if(Xe(it)!==null)Qt=!0,jl(Rl);else{var t=Xe(xt);t!==null&&Il(Ml,t.startTime-e)}}function Rl(e,t){Qt=!1,Zn&&(Zn=!1,Pu(qn),qn=-1),qr=!0;var n=de;try{for(Ol(t),Ue=Xe(it);Ue!==null&&(!(Ue.expirationTime>t)||e&&!Mu());){var r=Ue.callback;if(typeof r=="function"){Ue.callback=null,de=Ue.priorityLevel;var i=r(Ue.expirationTime<=t);t=Q.unstable_now(),typeof i=="function"?Ue.callback=i:Ue===Xe(it)&&Zr(it),Ol(t)}else Zr(it);Ue=Xe(it)}if(Ue!==null)var l=!0;else{var o=Xe(xt);o!==null&&Il(Ml,o.startTime-t),l=!1}return l}finally{Ue=null,de=n,qr=!1}}var Jr=!1,Xr=null,qn=-1,zu=5,Ou=-1;function Mu(){return!(Q.unstable_now()-Ou<zu)}function Ll(){if(Xr!==null){var e=Q.unstable_now();Ou=e;var t=!0;try{t=Xr(!0,e)}finally{t?Xn():(Jr=!1,Xr=null)}}else Jr=!1}var Xn;typeof Nu=="function"?Xn=function(){Nu(Ll)}:typeof MessageChannel<"u"?(Pl=new MessageChannel,Tu=Pl.port2,Pl.port1.onmessage=Ll,Xn=function(){Tu.postMessage(null)}):Xn=function(){Lu(Ll,0)};var Pl,Tu;function jl(e){Xr=e,Jr||(Jr=!0,Xn())}function Il(e,t){qn=Lu(function(){e(Q.unstable_now())},t)}Q.unstable_IdlePriority=5;Q.unstable_ImmediatePriority=1;Q.unstable_LowPriority=4;Q.unstable_NormalPriority=3;Q.unstable_Profiling=null;Q.unstable_UserBlockingPriority=2;Q.unstable_cancelCallback=function(e){e.callback=null};Q.unstable_continueExecution=function(){Qt||qr||(Qt=!0,jl(Rl))};Q.unstable_forceFrameRate=function(e){0>e||125<e?console.error("forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported"):zu=0<e?Math.floor(1e3/e):5};Q.unstable_getCurrentPriorityLevel=function(){return de};Q.unstable_getFirstCallbackNode=function(){return Xe(it)};Q.unstable_next=function(e){switch(de){case 1:case 2:case 3:var t=3;break;default:t=de}var n=de;de=t;try{return e()}finally{de=n}};Q.unstable_pauseExecution=function(){};Q.unstable_requestPaint=function(){};Q.unstable_runWithPriority=function(e,t){switch(e){case 1:case 2:case 3:case 4:case 5:break;default:e=3}var n=de;de=e;try{return t()}finally{de=n}};Q.unstable_scheduleCallback=function(e,t,n){var r=Q.unstable_now();switch(typeof n=="object"&&n!==null?(n=n.delay,n=typeof n=="number"&&0<n?r+n:r):n=r,e){case 1:var i=-1;break;case 2:i=250;break;case 5:i=1073741823;break;case 4:i=1e4;break;default:i=5e3}return i=n+i,e={id:Nd++,callback:t,priorityLevel:e,startTime:n,expirationTime:i,sortIndex:-1},n>r?(e.sortIndex=n,zl(xt,e),Xe(it)===null&&e===Xe(xt)&&(Zn?(Pu(qn),qn=-1):Zn=!0,Il(Ml,n-r))):(e.sortIndex=i,zl(it,e),Qt||qr||(Qt=!0,jl(Rl))),e};Q.unstable_shouldYield=Mu;Q.unstable_wrapCallback=function(e){var t=de;return function(){var n=de;de=t;try{return e.apply(this,arguments)}finally{de=n}}}});var Iu=ft((Qm,ju)=>{"use strict";ju.exports=Ru()});var $f=ft(Fe=>{"use strict";var Td=Yr(),je=Iu();function w(e){for(var t="https://reactjs.org/docs/error-decoder.html?invariant="+e,n=1;n<arguments.length;n++)t+="&args[]="+encodeURIComponent(arguments[n]);return"Minified React error #"+e+"; visit "+t+" for the full message or use the non-minified dev environment for full errors and additional helpful warnings."}var Ba=new Set,wr={};function nn(e,t){On(e,t),On(e+"Capture",t)}function On(e,t){for(wr[e]=t,e=0;e<t.length;e++)Ba.add(t[e])}var gt=!(typeof window>"u"||typeof window.document>"u"||typeof window.document.createElement>"u"),io=Object.prototype.hasOwnProperty,Ld=/^[:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD][:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\-.0-9\u00B7\u0300-\u036F\u203F-\u2040]*$/,Fu={},Du={};function Pd(e){return io.call(Du,e)?!0:io.call(Fu,e)?!1:Ld.test(e)?Du[e]=!0:(Fu[e]=!0,!1)}function zd(e,t,n,r){if(n!==null&&n.type===0)return!1;switch(typeof t){case"function":case"symbol":return!0;case"boolean":return r?!1:n!==null?!n.acceptsBooleans:(e=e.toLowerCase().slice(0,5),e!=="data-"&&e!=="aria-");default:return!1}}function Od(e,t,n,r){if(t===null||typeof t>"u"||zd(e,t,n,r))return!0;if(r)return!1;if(n!==null)switch(n.type){case 3:return!t;case 4:return t===!1;case 5:return isNaN(t);case 6:return isNaN(t)||1>t}return!1}function ke(e,t,n,r,i,l,o){this.acceptsBooleans=t===2||t===3||t===4,this.attributeName=r,this.attributeNamespace=i,this.mustUseProperty=n,this.propertyName=e,this.type=t,this.sanitizeURL=l,this.removeEmptyString=o}var fe={};"children dangerouslySetInnerHTML defaultValue defaultChecked innerHTML suppressContentEditableWarning suppressHydrationWarning style".split(" ").forEach(function(e){fe[e]=new ke(e,0,!1,e,null,!1,!1)});[["acceptCharset","accept-charset"],["className","class"],["htmlFor","for"],["httpEquiv","http-equiv"]].forEach(function(e){var t=e[0];fe[t]=new ke(t,1,!1,e[1],null,!1,!1)});["contentEditable","draggable","spellCheck","value"].forEach(function(e){fe[e]=new ke(e,2,!1,e.toLowerCase(),null,!1,!1)});["autoReverse","externalResourcesRequired","focusable","preserveAlpha"].forEach(function(e){fe[e]=new ke(e,2,!1,e,null,!1,!1)});"allowFullScreen async autoFocus autoPlay controls default defer disabled disablePictureInPicture disableRemotePlayback formNoValidate hidden loop noModule noValidate open playsInline readOnly required reversed scoped seamless itemScope".split(" ").forEach(function(e){fe[e]=new ke(e,3,!1,e.toLowerCase(),null,!1,!1)});["checked","multiple","muted","selected"].forEach(function(e){fe[e]=new ke(e,3,!0,e,null,!1,!1)});["capture","download"].forEach(function(e){fe[e]=new ke(e,4,!1,e,null,!1,!1)});["cols","rows","size","span"].forEach(function(e){fe[e]=new ke(e,6,!1,e,null,!1,!1)});["rowSpan","start"].forEach(function(e){fe[e]=new ke(e,5,!1,e.toLowerCase(),null,!1,!1)});var qo=/[\-:]([a-z])/g;function Jo(e){return e[1].toUpperCase()}"accent-height alignment-baseline arabic-form baseline-shift cap-height clip-path clip-rule color-interpolation color-interpolation-filters color-profile color-rendering dominant-baseline enable-background fill-opacity fill-rule flood-color flood-opacity font-family font-size font-size-adjust font-stretch font-style font-variant font-weight glyph-name glyph-orientation-horizontal glyph-orientation-vertical horiz-adv-x horiz-origin-x image-rendering letter-spacing lighting-color marker-end marker-mid marker-start overline-position overline-thickness paint-order panose-1 pointer-events rendering-intent shape-rendering stop-color stop-opacity strikethrough-position strikethrough-thickness stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width text-anchor text-decoration text-rendering underline-position underline-thickness unicode-bidi unicode-range units-per-em v-alphabetic v-hanging v-ideographic v-mathematical vector-effect vert-adv-y vert-origin-x vert-origin-y word-spacing writing-mode xmlns:xlink x-height".split(" ").forEach(function(e){var t=e.replace(qo,Jo);fe[t]=new ke(t,1,!1,e,null,!1,!1)});"xlink:actuate xlink:arcrole xlink:role xlink:show xlink:title xlink:type".split(" ").forEach(function(e){var t=e.replace(qo,Jo);fe[t]=new ke(t,1,!1,e,"http://www.w3.org/1999/xlink",!1,!1)});["xml:base","xml:lang","xml:space"].forEach(function(e){var t=e.replace(qo,Jo);fe[t]=new ke(t,1,!1,e,"http://www.w3.org/XML/1998/namespace",!1,!1)});["tabIndex","crossOrigin"].forEach(function(e){fe[e]=new ke(e,1,!1,e.toLowerCase(),null,!1,!1)});fe.xlinkHref=new ke("xlinkHref",1,!1,"xlink:href","http://www.w3.org/1999/xlink",!0,!1);["src","href","action","formAction"].forEach(function(e){fe[e]=new ke(e,1,!1,e.toLowerCase(),null,!0,!0)});function bo(e,t,n,r){var i=fe.hasOwnProperty(t)?fe[t]:null;(i!==null?i.type!==0:r||!(2<t.length)||t[0]!=="o"&&t[0]!=="O"||t[1]!=="n"&&t[1]!=="N")&&(Od(t,n,i,r)&&(n=null),r||i===null?Pd(t)&&(n===null?e.removeAttribute(t):e.setAttribute(t,""+n)):i.mustUseProperty?e[i.propertyName]=n===null?i.type===3?!1:"":n:(t=i.attributeName,r=i.attributeNamespace,n===null?e.removeAttribute(t):(i=i.type,n=i===3||i===4&&n===!0?"":""+n,r?e.setAttributeNS(r,t,n):e.setAttribute(t,n))))}var St=Td.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED,br=Symbol.for("react.element"),pn=Symbol.for("react.portal"),mn=Symbol.for("react.fragment"),es=Symbol.for("react.strict_mode"),lo=Symbol.for("react.profiler"),Qa=Symbol.for("react.provider"),Ha=Symbol.for("react.context"),ts=Symbol.for("react.forward_ref"),oo=Symbol.for("react.suspense"),so=Symbol.for("react.suspense_list"),ns=Symbol.for("react.memo"),_t=Symbol.for("react.lazy");Symbol.for("react.scope");Symbol.for("react.debug_trace_mode");var Wa=Symbol.for("react.offscreen");Symbol.for("react.legacy_hidden");Symbol.for("react.cache");Symbol.for("react.tracing_marker");var Au=Symbol.iterator;function Jn(e){return e===null||typeof e!="object"?null:(e=Au&&e[Au]||e["@@iterator"],typeof e=="function"?e:null)}var Z=Object.assign,Fl;function or(e){if(Fl===void 0)try{throw Error()}catch(n){var t=n.stack.trim().match(/\n( *(at )?)/);Fl=t&&t[1]||""}return`
`+Fl+e}var Dl=!1;function Al(e,t){if(!e||Dl)return"";Dl=!0;var n=Error.prepareStackTrace;Error.prepareStackTrace=void 0;try{if(t)if(t=function(){throw Error()},Object.defineProperty(t.prototype,"props",{set:function(){throw Error()}}),typeof Reflect=="object"&&Reflect.construct){try{Reflect.construct(t,[])}catch(f){var r=f}Reflect.construct(e,[],t)}else{try{t.call()}catch(f){r=f}e.call(t.prototype)}else{try{throw Error()}catch(f){r=f}e()}}catch(f){if(f&&r&&typeof f.stack=="string"){for(var i=f.stack.split(`
`),l=r.stack.split(`
`),o=i.length-1,s=l.length-1;1<=o&&0<=s&&i[o]!==l[s];)s--;for(;1<=o&&0<=s;o--,s--)if(i[o]!==l[s]){if(o!==1||s!==1)do if(o--,s--,0>s||i[o]!==l[s]){var u=`
`+i[o].replace(" at new "," at ");return e.displayName&&u.includes("<anonymous>")&&(u=u.replace("<anonymous>",e.displayName)),u}while(1<=o&&0<=s);break}}}finally{Dl=!1,Error.prepareStackTrace=n}return(e=e?e.displayName||e.name:"")?or(e):""}function Md(e){switch(e.tag){case 5:return or(e.type);case 16:return or("Lazy");case 13:return or("Suspense");case 19:return or("SuspenseList");case 0:case 2:case 15:return e=Al(e.type,!1),e;case 11:return e=Al(e.type.render,!1),e;case 1:return e=Al(e.type,!0),e;default:return""}}function uo(e){if(e==null)return null;if(typeof e=="function")return e.displayName||e.name||null;if(typeof e=="string")return e;switch(e){case mn:return"Fragment";case pn:return"Portal";case lo:return"Profiler";case es:return"StrictMode";case oo:return"Suspense";case so:return"SuspenseList"}if(typeof e=="object")switch(e.$$typeof){case Ha:return(e.displayName||"Context")+".Consumer";case Qa:return(e._context.displayName||"Context")+".Provider";case ts:var t=e.render;return e=e.displayName,e||(e=t.displayName||t.name||"",e=e!==""?"ForwardRef("+e+")":"ForwardRef"),e;case ns:return t=e.displayName||null,t!==null?t:uo(e.type)||"Memo";case _t:t=e._payload,e=e._init;try{return uo(e(t))}catch{}}return null}function Rd(e){var t=e.type;switch(e.tag){case 24:return"Cache";case 9:return(t.displayName||"Context")+".Consumer";case 10:return(t._context.displayName||"Context")+".Provider";case 18:return"DehydratedFragment";case 11:return e=t.render,e=e.displayName||e.name||"",t.displayName||(e!==""?"ForwardRef("+e+")":"ForwardRef");case 7:return"Fragment";case 5:return t;case 4:return"Portal";case 3:return"Root";case 6:return"Text";case 16:return uo(t);case 8:return t===es?"StrictMode":"Mode";case 22:return"Offscreen";case 12:return"Profiler";case 21:return"Scope";case 13:return"Suspense";case 19:return"SuspenseList";case 25:return"TracingMarker";case 1:case 0:case 17:case 2:case 14:case 15:if(typeof t=="function")return t.displayName||t.name||null;if(typeof t=="string")return t}return null}function At(e){switch(typeof e){case"boolean":case"number":case"string":case"undefined":return e;case"object":return e;default:return""}}function Ka(e){var t=e.type;return(e=e.nodeName)&&e.toLowerCase()==="input"&&(t==="checkbox"||t==="radio")}function jd(e){var t=Ka(e)?"checked":"value",n=Object.getOwnPropertyDescriptor(e.constructor.prototype,t),r=""+e[t];if(!e.hasOwnProperty(t)&&typeof n<"u"&&typeof n.get=="function"&&typeof n.set=="function"){var i=n.get,l=n.set;return Object.defineProperty(e,t,{configurable:!0,get:function(){return i.call(this)},set:function(o){r=""+o,l.call(this,o)}}),Object.defineProperty(e,t,{enumerable:n.enumerable}),{getValue:function(){return r},setValue:function(o){r=""+o},stopTracking:function(){e._valueTracker=null,delete e[t]}}}}function ei(e){e._valueTracker||(e._valueTracker=jd(e))}function Ya(e){if(!e)return!1;var t=e._valueTracker;if(!t)return!0;var n=t.getValue(),r="";return e&&(r=Ka(e)?e.checked?"true":"false":e.value),e=r,e!==n?(t.setValue(e),!0):!1}function Li(e){if(e=e||(typeof document<"u"?document:void 0),typeof e>"u")return null;try{return e.activeElement||e.body}catch{return e.body}}function ao(e,t){var n=t.checked;return Z({},t,{defaultChecked:void 0,defaultValue:void 0,value:void 0,checked:n??e._wrapperState.initialChecked})}function Uu(e,t){var n=t.defaultValue==null?"":t.defaultValue,r=t.checked!=null?t.checked:t.defaultChecked;n=At(t.value!=null?t.value:n),e._wrapperState={initialChecked:r,initialValue:n,controlled:t.type==="checkbox"||t.type==="radio"?t.checked!=null:t.value!=null}}function Ga(e,t){t=t.checked,t!=null&&bo(e,"checked",t,!1)}function co(e,t){Ga(e,t);var n=At(t.value),r=t.type;if(n!=null)r==="number"?(n===0&&e.value===""||e.value!=n)&&(e.value=""+n):e.value!==""+n&&(e.value=""+n);else if(r==="submit"||r==="reset"){e.removeAttribute("value");return}t.hasOwnProperty("value")?fo(e,t.type,n):t.hasOwnProperty("defaultValue")&&fo(e,t.type,At(t.defaultValue)),t.checked==null&&t.defaultChecked!=null&&(e.defaultChecked=!!t.defaultChecked)}function $u(e,t,n){if(t.hasOwnProperty("value")||t.hasOwnProperty("defaultValue")){var r=t.type;if(!(r!=="submit"&&r!=="reset"||t.value!==void 0&&t.value!==null))return;t=""+e._wrapperState.initialValue,n||t===e.value||(e.value=t),e.defaultValue=t}n=e.name,n!==""&&(e.name=""),e.defaultChecked=!!e._wrapperState.initialChecked,n!==""&&(e.name=n)}function fo(e,t,n){(t!=="number"||Li(e.ownerDocument)!==e)&&(n==null?e.defaultValue=""+e._wrapperState.initialValue:e.defaultValue!==""+n&&(e.defaultValue=""+n))}var sr=Array.isArray;function Cn(e,t,n,r){if(e=e.options,t){t={};for(var i=0;i<n.length;i++)t["$"+n[i]]=!0;for(n=0;n<e.length;n++)i=t.hasOwnProperty("$"+e[n].value),e[n].selected!==i&&(e[n].selected=i),i&&r&&(e[n].defaultSelected=!0)}else{for(n=""+At(n),t=null,i=0;i<e.length;i++){if(e[i].value===n){e[i].selected=!0,r&&(e[i].defaultSelected=!0);return}t!==null||e[i].disabled||(t=e[i])}t!==null&&(t.selected=!0)}}function po(e,t){if(t.dangerouslySetInnerHTML!=null)throw Error(w(91));return Z({},t,{value:void 0,defaultValue:void 0,children:""+e._wrapperState.initialValue})}function Vu(e,t){var n=t.value;if(n==null){if(n=t.children,t=t.defaultValue,n!=null){if(t!=null)throw Error(w(92));if(sr(n)){if(1<n.length)throw Error(w(93));n=n[0]}t=n}t==null&&(t=""),n=t}e._wrapperState={initialValue:At(n)}}function Xa(e,t){var n=At(t.value),r=At(t.defaultValue);n!=null&&(n=""+n,n!==e.value&&(e.value=n),t.defaultValue==null&&e.defaultValue!==n&&(e.defaultValue=n)),r!=null&&(e.defaultValue=""+r)}function Bu(e){var t=e.textContent;t===e._wrapperState.initialValue&&t!==""&&t!==null&&(e.value=t)}function Za(e){switch(e){case"svg":return"http://www.w3.org/2000/svg";case"math":return"http://www.w3.org/1998/Math/MathML";default:return"http://www.w3.org/1999/xhtml"}}function mo(e,t){return e==null||e==="http://www.w3.org/1999/xhtml"?Za(t):e==="http://www.w3.org/2000/svg"&&t==="foreignObject"?"http://www.w3.org/1999/xhtml":e}var ti,qa=function(e){return typeof MSApp<"u"&&MSApp.execUnsafeLocalFunction?function(t,n,r,i){MSApp.execUnsafeLocalFunction(function(){return e(t,n,r,i)})}:e}(function(e,t){if(e.namespaceURI!=="http://www.w3.org/2000/svg"||"innerHTML"in e)e.innerHTML=t;else{for(ti=ti||document.createElement("div"),ti.innerHTML="<svg>"+t.valueOf().toString()+"</svg>",t=ti.firstChild;e.firstChild;)e.removeChild(e.firstChild);for(;t.firstChild;)e.appendChild(t.firstChild)}});function kr(e,t){if(t){var n=e.firstChild;if(n&&n===e.lastChild&&n.nodeType===3){n.nodeValue=t;return}}e.textContent=t}var cr={animationIterationCount:!0,aspectRatio:!0,borderImageOutset:!0,borderImageSlice:!0,borderImageWidth:!0,boxFlex:!0,boxFlexGroup:!0,boxOrdinalGroup:!0,columnCount:!0,columns:!0,flex:!0,flexGrow:!0,flexPositive:!0,flexShrink:!0,flexNegative:!0,flexOrder:!0,gridArea:!0,gridRow:!0,gridRowEnd:!0,gridRowSpan:!0,gridRowStart:!0,gridColumn:!0,gridColumnEnd:!0,gridColumnSpan:!0,gridColumnStart:!0,fontWeight:!0,lineClamp:!0,lineHeight:!0,opacity:!0,order:!0,orphans:!0,tabSize:!0,widows:!0,zIndex:!0,zoom:!0,fillOpacity:!0,floodOpacity:!0,stopOpacity:!0,strokeDasharray:!0,strokeDashoffset:!0,strokeMiterlimit:!0,strokeOpacity:!0,strokeWidth:!0},Id=["Webkit","ms","Moz","O"];Object.keys(cr).forEach(function(e){Id.forEach(function(t){t=t+e.charAt(0).toUpperCase()+e.substring(1),cr[t]=cr[e]})});function Ja(e,t,n){return t==null||typeof t=="boolean"||t===""?"":n||typeof t!="number"||t===0||cr.hasOwnProperty(e)&&cr[e]?(""+t).trim():t+"px"}function ba(e,t){e=e.style;for(var n in t)if(t.hasOwnProperty(n)){var r=n.indexOf("--")===0,i=Ja(n,t[n],r);n==="float"&&(n="cssFloat"),r?e.setProperty(n,i):e[n]=i}}var Fd=Z({menuitem:!0},{area:!0,base:!0,br:!0,col:!0,embed:!0,hr:!0,img:!0,input:!0,keygen:!0,link:!0,meta:!0,param:!0,source:!0,track:!0,wbr:!0});function ho(e,t){if(t){if(Fd[e]&&(t.children!=null||t.dangerouslySetInnerHTML!=null))throw Error(w(137,e));if(t.dangerouslySetInnerHTML!=null){if(t.children!=null)throw Error(w(60));if(typeof t.dangerouslySetInnerHTML!="object"||!("__html"in t.dangerouslySetInnerHTML))throw Error(w(61))}if(t.style!=null&&typeof t.style!="object")throw Error(w(62))}}function vo(e,t){if(e.indexOf("-")===-1)return typeof t.is=="string";switch(e){case"annotation-xml":case"color-profile":case"font-face":case"font-face-src":case"font-face-uri":case"font-face-format":case"font-face-name":case"missing-glyph":return!1;default:return!0}}var go=null;function rs(e){return e=e.target||e.srcElement||window,e.correspondingUseElement&&(e=e.correspondingUseElement),e.nodeType===3?e.parentNode:e}var yo=null,Nn=null,Tn=null;function Qu(e){if(e=Ar(e)){if(typeof yo!="function")throw Error(w(280));var t=e.stateNode;t&&(t=nl(t),yo(e.stateNode,e.type,t))}}function ec(e){Nn?Tn?Tn.push(e):Tn=[e]:Nn=e}function tc(){if(Nn){var e=Nn,t=Tn;if(Tn=Nn=null,Qu(e),t)for(e=0;e<t.length;e++)Qu(t[e])}}function nc(e,t){return e(t)}function rc(){}var Ul=!1;function ic(e,t,n){if(Ul)return e(t,n);Ul=!0;try{return nc(e,t,n)}finally{Ul=!1,(Nn!==null||Tn!==null)&&(rc(),tc())}}function Sr(e,t){var n=e.stateNode;if(n===null)return null;var r=nl(n);if(r===null)return null;n=r[t];e:switch(t){case"onClick":case"onClickCapture":case"onDoubleClick":case"onDoubleClickCapture":case"onMouseDown":case"onMouseDownCapture":case"onMouseMove":case"onMouseMoveCapture":case"onMouseUp":case"onMouseUpCapture":case"onMouseEnter":(r=!r.disabled)||(e=e.type,r=!(e==="button"||e==="input"||e==="select"||e==="textarea")),e=!r;break e;default:e=!1}if(e)return null;if(n&&typeof n!="function")throw Error(w(231,t,typeof n));return n}var wo=!1;if(gt)try{fn={},Object.defineProperty(fn,"passive",{get:function(){wo=!0}}),window.addEventListener("test",fn,fn),window.removeEventListener("test",fn,fn)}catch{wo=!1}var fn;function Dd(e,t,n,r,i,l,o,s,u){var f=Array.prototype.slice.call(arguments,3);try{t.apply(n,f)}catch(g){this.onError(g)}}var fr=!1,Pi=null,zi=!1,ko=null,Ad={onError:function(e){fr=!0,Pi=e}};function Ud(e,t,n,r,i,l,o,s,u){fr=!1,Pi=null,Dd.apply(Ad,arguments)}function $d(e,t,n,r,i,l,o,s,u){if(Ud.apply(this,arguments),fr){if(fr){var f=Pi;fr=!1,Pi=null}else throw Error(w(198));zi||(zi=!0,ko=f)}}function rn(e){var t=e,n=e;if(e.alternate)for(;t.return;)t=t.return;else{e=t;do t=e,t.flags&4098&&(n=t.return),e=t.return;while(e)}return t.tag===3?n:null}function lc(e){if(e.tag===13){var t=e.memoizedState;if(t===null&&(e=e.alternate,e!==null&&(t=e.memoizedState)),t!==null)return t.dehydrated}return null}function Hu(e){if(rn(e)!==e)throw Error(w(188))}function Vd(e){var t=e.alternate;if(!t){if(t=rn(e),t===null)throw Error(w(188));return t!==e?null:e}for(var n=e,r=t;;){var i=n.return;if(i===null)break;var l=i.alternate;if(l===null){if(r=i.return,r!==null){n=r;continue}break}if(i.child===l.child){for(l=i.child;l;){if(l===n)return Hu(i),e;if(l===r)return Hu(i),t;l=l.sibling}throw Error(w(188))}if(n.return!==r.return)n=i,r=l;else{for(var o=!1,s=i.child;s;){if(s===n){o=!0,n=i,r=l;break}if(s===r){o=!0,r=i,n=l;break}s=s.sibling}if(!o){for(s=l.child;s;){if(s===n){o=!0,n=l,r=i;break}if(s===r){o=!0,r=l,n=i;break}s=s.sibling}if(!o)throw Error(w(189))}}if(n.alternate!==r)throw Error(w(190))}if(n.tag!==3)throw Error(w(188));return n.stateNode.current===n?e:t}function oc(e){return e=Vd(e),e!==null?sc(e):null}function sc(e){if(e.tag===5||e.tag===6)return e;for(e=e.child;e!==null;){var t=sc(e);if(t!==null)return t;e=e.sibling}return null}var uc=je.unstable_scheduleCallback,Wu=je.unstable_cancelCallback,Bd=je.unstable_shouldYield,Qd=je.unstable_requestPaint,J=je.unstable_now,Hd=je.unstable_getCurrentPriorityLevel,is=je.unstable_ImmediatePriority,ac=je.unstable_UserBlockingPriority,Oi=je.unstable_NormalPriority,Wd=je.unstable_LowPriority,cc=je.unstable_IdlePriority,Ji=null,ut=null;function Kd(e){if(ut&&typeof ut.onCommitFiberRoot=="function")try{ut.onCommitFiberRoot(Ji,e,void 0,(e.current.flags&128)===128)}catch{}}var et=Math.clz32?Math.clz32:Xd,Yd=Math.log,Gd=Math.LN2;function Xd(e){return e>>>=0,e===0?32:31-(Yd(e)/Gd|0)|0}var ni=64,ri=4194304;function ur(e){switch(e&-e){case 1:return 1;case 2:return 2;case 4:return 4;case 8:return 8;case 16:return 16;case 32:return 32;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return e&4194240;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return e&130023424;case 134217728:return 134217728;case 268435456:return 268435456;case 536870912:return 536870912;case 1073741824:return 1073741824;default:return e}}function Mi(e,t){var n=e.pendingLanes;if(n===0)return 0;var r=0,i=e.suspendedLanes,l=e.pingedLanes,o=n&268435455;if(o!==0){var s=o&~i;s!==0?r=ur(s):(l&=o,l!==0&&(r=ur(l)))}else o=n&~i,o!==0?r=ur(o):l!==0&&(r=ur(l));if(r===0)return 0;if(t!==0&&t!==r&&!(t&i)&&(i=r&-r,l=t&-t,i>=l||i===16&&(l&4194240)!==0))return t;if(r&4&&(r|=n&16),t=e.entangledLanes,t!==0)for(e=e.entanglements,t&=r;0<t;)n=31-et(t),i=1<<n,r|=e[n],t&=~i;return r}function Zd(e,t){switch(e){case 1:case 2:case 4:return t+250;case 8:case 16:case 32:case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return t+5e3;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return-1;case 134217728:case 268435456:case 536870912:case 1073741824:return-1;default:return-1}}function qd(e,t){for(var n=e.suspendedLanes,r=e.pingedLanes,i=e.expirationTimes,l=e.pendingLanes;0<l;){var o=31-et(l),s=1<<o,u=i[o];u===-1?(!(s&n)||s&r)&&(i[o]=Zd(s,t)):u<=t&&(e.expiredLanes|=s),l&=~s}}function So(e){return e=e.pendingLanes&-1073741825,e!==0?e:e&1073741824?1073741824:0}function fc(){var e=ni;return ni<<=1,!(ni&4194240)&&(ni=64),e}function $l(e){for(var t=[],n=0;31>n;n++)t.push(e);return t}function Fr(e,t,n){e.pendingLanes|=t,t!==536870912&&(e.suspendedLanes=0,e.pingedLanes=0),e=e.eventTimes,t=31-et(t),e[t]=n}function Jd(e,t){var n=e.pendingLanes&~t;e.pendingLanes=t,e.suspendedLanes=0,e.pingedLanes=0,e.expiredLanes&=t,e.mutableReadLanes&=t,e.entangledLanes&=t,t=e.entanglements;var r=e.eventTimes;for(e=e.expirationTimes;0<n;){var i=31-et(n),l=1<<i;t[i]=0,r[i]=-1,e[i]=-1,n&=~l}}function ls(e,t){var n=e.entangledLanes|=t;for(e=e.entanglements;n;){var r=31-et(n),i=1<<r;i&t|e[r]&t&&(e[r]|=t),n&=~i}}var V=0;function dc(e){return e&=-e,1<e?4<e?e&268435455?16:536870912:4:1}var pc,os,mc,hc,vc,xo=!1,ii=[],zt=null,Ot=null,Mt=null,xr=new Map,Er=new Map,Nt=[],bd="mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset submit".split(" ");function Ku(e,t){switch(e){case"focusin":case"focusout":zt=null;break;case"dragenter":case"dragleave":Ot=null;break;case"mouseover":case"mouseout":Mt=null;break;case"pointerover":case"pointerout":xr.delete(t.pointerId);break;case"gotpointercapture":case"lostpointercapture":Er.delete(t.pointerId)}}function bn(e,t,n,r,i,l){return e===null||e.nativeEvent!==l?(e={blockedOn:t,domEventName:n,eventSystemFlags:r,nativeEvent:l,targetContainers:[i]},t!==null&&(t=Ar(t),t!==null&&os(t)),e):(e.eventSystemFlags|=r,t=e.targetContainers,i!==null&&t.indexOf(i)===-1&&t.push(i),e)}function ep(e,t,n,r,i){switch(t){case"focusin":return zt=bn(zt,e,t,n,r,i),!0;case"dragenter":return Ot=bn(Ot,e,t,n,r,i),!0;case"mouseover":return Mt=bn(Mt,e,t,n,r,i),!0;case"pointerover":var l=i.pointerId;return xr.set(l,bn(xr.get(l)||null,e,t,n,r,i)),!0;case"gotpointercapture":return l=i.pointerId,Er.set(l,bn(Er.get(l)||null,e,t,n,r,i)),!0}return!1}function gc(e){var t=Kt(e.target);if(t!==null){var n=rn(t);if(n!==null){if(t=n.tag,t===13){if(t=lc(n),t!==null){e.blockedOn=t,vc(e.priority,function(){mc(n)});return}}else if(t===3&&n.stateNode.current.memoizedState.isDehydrated){e.blockedOn=n.tag===3?n.stateNode.containerInfo:null;return}}}e.blockedOn=null}function yi(e){if(e.blockedOn!==null)return!1;for(var t=e.targetContainers;0<t.length;){var n=Eo(e.domEventName,e.eventSystemFlags,t[0],e.nativeEvent);if(n===null){n=e.nativeEvent;var r=new n.constructor(n.type,n);go=r,n.target.dispatchEvent(r),go=null}else return t=Ar(n),t!==null&&os(t),e.blockedOn=n,!1;t.shift()}return!0}function Yu(e,t,n){yi(e)&&n.delete(t)}function tp(){xo=!1,zt!==null&&yi(zt)&&(zt=null),Ot!==null&&yi(Ot)&&(Ot=null),Mt!==null&&yi(Mt)&&(Mt=null),xr.forEach(Yu),Er.forEach(Yu)}function er(e,t){e.blockedOn===t&&(e.blockedOn=null,xo||(xo=!0,je.unstable_scheduleCallback(je.unstable_NormalPriority,tp)))}function _r(e){function t(i){return er(i,e)}if(0<ii.length){er(ii[0],e);for(var n=1;n<ii.length;n++){var r=ii[n];r.blockedOn===e&&(r.blockedOn=null)}}for(zt!==null&&er(zt,e),Ot!==null&&er(Ot,e),Mt!==null&&er(Mt,e),xr.forEach(t),Er.forEach(t),n=0;n<Nt.length;n++)r=Nt[n],r.blockedOn===e&&(r.blockedOn=null);for(;0<Nt.length&&(n=Nt[0],n.blockedOn===null);)gc(n),n.blockedOn===null&&Nt.shift()}var Ln=St.ReactCurrentBatchConfig,Ri=!0;function np(e,t,n,r){var i=V,l=Ln.transition;Ln.transition=null;try{V=1,ss(e,t,n,r)}finally{V=i,Ln.transition=l}}function rp(e,t,n,r){var i=V,l=Ln.transition;Ln.transition=null;try{V=4,ss(e,t,n,r)}finally{V=i,Ln.transition=l}}function ss(e,t,n,r){if(Ri){var i=Eo(e,t,n,r);if(i===null)Yl(e,t,r,ji,n),Ku(e,r);else if(ep(i,e,t,n,r))r.stopPropagation();else if(Ku(e,r),t&4&&-1<bd.indexOf(e)){for(;i!==null;){var l=Ar(i);if(l!==null&&pc(l),l=Eo(e,t,n,r),l===null&&Yl(e,t,r,ji,n),l===i)break;i=l}i!==null&&r.stopPropagation()}else Yl(e,t,r,null,n)}}var ji=null;function Eo(e,t,n,r){if(ji=null,e=rs(r),e=Kt(e),e!==null)if(t=rn(e),t===null)e=null;else if(n=t.tag,n===13){if(e=lc(t),e!==null)return e;e=null}else if(n===3){if(t.stateNode.current.memoizedState.isDehydrated)return t.tag===3?t.stateNode.containerInfo:null;e=null}else t!==e&&(e=null);return ji=e,null}function yc(e){switch(e){case"cancel":case"click":case"close":case"contextmenu":case"copy":case"cut":case"auxclick":case"dblclick":case"dragend":case"dragstart":case"drop":case"focusin":case"focusout":case"input":case"invalid":case"keydown":case"keypress":case"keyup":case"mousedown":case"mouseup":case"paste":case"pause":case"play":case"pointercancel":case"pointerdown":case"pointerup":case"ratechange":case"reset":case"resize":case"seeked":case"submit":case"touchcancel":case"touchend":case"touchstart":case"volumechange":case"change":case"selectionchange":case"textInput":case"compositionstart":case"compositionend":case"compositionupdate":case"beforeblur":case"afterblur":case"beforeinput":case"blur":case"fullscreenchange":case"focus":case"hashchange":case"popstate":case"select":case"selectstart":return 1;case"drag":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"mousemove":case"mouseout":case"mouseover":case"pointermove":case"pointerout":case"pointerover":case"scroll":case"toggle":case"touchmove":case"wheel":case"mouseenter":case"mouseleave":case"pointerenter":case"pointerleave":return 4;case"message":switch(Hd()){case is:return 1;case ac:return 4;case Oi:case Wd:return 16;case cc:return 536870912;default:return 16}default:return 16}}var Lt=null,us=null,wi=null;function wc(){if(wi)return wi;var e,t=us,n=t.length,r,i="value"in Lt?Lt.value:Lt.textContent,l=i.length;for(e=0;e<n&&t[e]===i[e];e++);var o=n-e;for(r=1;r<=o&&t[n-r]===i[l-r];r++);return wi=i.slice(e,1<r?1-r:void 0)}function ki(e){var t=e.keyCode;return"charCode"in e?(e=e.charCode,e===0&&t===13&&(e=13)):e=t,e===10&&(e=13),32<=e||e===13?e:0}function li(){return!0}function Gu(){return!1}function Ie(e){function t(n,r,i,l,o){this._reactName=n,this._targetInst=i,this.type=r,this.nativeEvent=l,this.target=o,this.currentTarget=null;for(var s in e)e.hasOwnProperty(s)&&(n=e[s],this[s]=n?n(l):l[s]);return this.isDefaultPrevented=(l.defaultPrevented!=null?l.defaultPrevented:l.returnValue===!1)?li:Gu,this.isPropagationStopped=Gu,this}return Z(t.prototype,{preventDefault:function(){this.defaultPrevented=!0;var n=this.nativeEvent;n&&(n.preventDefault?n.preventDefault():typeof n.returnValue!="unknown"&&(n.returnValue=!1),this.isDefaultPrevented=li)},stopPropagation:function(){var n=this.nativeEvent;n&&(n.stopPropagation?n.stopPropagation():typeof n.cancelBubble!="unknown"&&(n.cancelBubble=!0),this.isPropagationStopped=li)},persist:function(){},isPersistent:li}),t}var An={eventPhase:0,bubbles:0,cancelable:0,timeStamp:function(e){return e.timeStamp||Date.now()},defaultPrevented:0,isTrusted:0},as=Ie(An),Dr=Z({},An,{view:0,detail:0}),ip=Ie(Dr),Vl,Bl,tr,bi=Z({},Dr,{screenX:0,screenY:0,clientX:0,clientY:0,pageX:0,pageY:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,getModifierState:cs,button:0,buttons:0,relatedTarget:function(e){return e.relatedTarget===void 0?e.fromElement===e.srcElement?e.toElement:e.fromElement:e.relatedTarget},movementX:function(e){return"movementX"in e?e.movementX:(e!==tr&&(tr&&e.type==="mousemove"?(Vl=e.screenX-tr.screenX,Bl=e.screenY-tr.screenY):Bl=Vl=0,tr=e),Vl)},movementY:function(e){return"movementY"in e?e.movementY:Bl}}),Xu=Ie(bi),lp=Z({},bi,{dataTransfer:0}),op=Ie(lp),sp=Z({},Dr,{relatedTarget:0}),Ql=Ie(sp),up=Z({},An,{animationName:0,elapsedTime:0,pseudoElement:0}),ap=Ie(up),cp=Z({},An,{clipboardData:function(e){return"clipboardData"in e?e.clipboardData:window.clipboardData}}),fp=Ie(cp),dp=Z({},An,{data:0}),Zu=Ie(dp),pp={Esc:"Escape",Spacebar:" ",Left:"ArrowLeft",Up:"ArrowUp",Right:"ArrowRight",Down:"ArrowDown",Del:"Delete",Win:"OS",Menu:"ContextMenu",Apps:"ContextMenu",Scroll:"ScrollLock",MozPrintableKey:"Unidentified"},mp={8:"Backspace",9:"Tab",12:"Clear",13:"Enter",16:"Shift",17:"Control",18:"Alt",19:"Pause",20:"CapsLock",27:"Escape",32:" ",33:"PageUp",34:"PageDown",35:"End",36:"Home",37:"ArrowLeft",38:"ArrowUp",39:"ArrowRight",40:"ArrowDown",45:"Insert",46:"Delete",112:"F1",113:"F2",114:"F3",115:"F4",116:"F5",117:"F6",118:"F7",119:"F8",120:"F9",121:"F10",122:"F11",123:"F12",144:"NumLock",145:"ScrollLock",224:"Meta"},hp={Alt:"altKey",Control:"ctrlKey",Meta:"metaKey",Shift:"shiftKey"};function vp(e){var t=this.nativeEvent;return t.getModifierState?t.getModifierState(e):(e=hp[e])?!!t[e]:!1}function cs(){return vp}var gp=Z({},Dr,{key:function(e){if(e.key){var t=pp[e.key]||e.key;if(t!=="Unidentified")return t}return e.type==="keypress"?(e=ki(e),e===13?"Enter":String.fromCharCode(e)):e.type==="keydown"||e.type==="keyup"?mp[e.keyCode]||"Unidentified":""},code:0,location:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,repeat:0,locale:0,getModifierState:cs,charCode:function(e){return e.type==="keypress"?ki(e):0},keyCode:function(e){return e.type==="keydown"||e.type==="keyup"?e.keyCode:0},which:function(e){return e.type==="keypress"?ki(e):e.type==="keydown"||e.type==="keyup"?e.keyCode:0}}),yp=Ie(gp),wp=Z({},bi,{pointerId:0,width:0,height:0,pressure:0,tangentialPressure:0,tiltX:0,tiltY:0,twist:0,pointerType:0,isPrimary:0}),qu=Ie(wp),kp=Z({},Dr,{touches:0,targetTouches:0,changedTouches:0,altKey:0,metaKey:0,ctrlKey:0,shiftKey:0,getModifierState:cs}),Sp=Ie(kp),xp=Z({},An,{propertyName:0,elapsedTime:0,pseudoElement:0}),Ep=Ie(xp),_p=Z({},bi,{deltaX:function(e){return"deltaX"in e?e.deltaX:"wheelDeltaX"in e?-e.wheelDeltaX:0},deltaY:function(e){return"deltaY"in e?e.deltaY:"wheelDeltaY"in e?-e.wheelDeltaY:"wheelDelta"in e?-e.wheelDelta:0},deltaZ:0,deltaMode:0}),Cp=Ie(_p),Np=[9,13,27,32],fs=gt&&"CompositionEvent"in window,dr=null;gt&&"documentMode"in document&&(dr=document.documentMode);var Tp=gt&&"TextEvent"in window&&!dr,kc=gt&&(!fs||dr&&8<dr&&11>=dr),Ju=" ",bu=!1;function Sc(e,t){switch(e){case"keyup":return Np.indexOf(t.keyCode)!==-1;case"keydown":return t.keyCode!==229;case"keypress":case"mousedown":case"focusout":return!0;default:return!1}}function xc(e){return e=e.detail,typeof e=="object"&&"data"in e?e.data:null}var hn=!1;function Lp(e,t){switch(e){case"compositionend":return xc(t);case"keypress":return t.which!==32?null:(bu=!0,Ju);case"textInput":return e=t.data,e===Ju&&bu?null:e;default:return null}}function Pp(e,t){if(hn)return e==="compositionend"||!fs&&Sc(e,t)?(e=wc(),wi=us=Lt=null,hn=!1,e):null;switch(e){case"paste":return null;case"keypress":if(!(t.ctrlKey||t.altKey||t.metaKey)||t.ctrlKey&&t.altKey){if(t.char&&1<t.char.length)return t.char;if(t.which)return String.fromCharCode(t.which)}return null;case"compositionend":return kc&&t.locale!=="ko"?null:t.data;default:return null}}var zp={color:!0,date:!0,datetime:!0,"datetime-local":!0,email:!0,month:!0,number:!0,password:!0,range:!0,search:!0,tel:!0,text:!0,time:!0,url:!0,week:!0};function ea(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t==="input"?!!zp[e.type]:t==="textarea"}function Ec(e,t,n,r){ec(r),t=Ii(t,"onChange"),0<t.length&&(n=new as("onChange","change",null,n,r),e.push({event:n,listeners:t}))}var pr=null,Cr=null;function Op(e){jc(e,0)}function el(e){var t=yn(e);if(Ya(t))return e}function Mp(e,t){if(e==="change")return t}var _c=!1;gt&&(gt?(si="oninput"in document,si||(Hl=document.createElement("div"),Hl.setAttribute("oninput","return;"),si=typeof Hl.oninput=="function"),oi=si):oi=!1,_c=oi&&(!document.documentMode||9<document.documentMode));var oi,si,Hl;function ta(){pr&&(pr.detachEvent("onpropertychange",Cc),Cr=pr=null)}function Cc(e){if(e.propertyName==="value"&&el(Cr)){var t=[];Ec(t,Cr,e,rs(e)),ic(Op,t)}}function Rp(e,t,n){e==="focusin"?(ta(),pr=t,Cr=n,pr.attachEvent("onpropertychange",Cc)):e==="focusout"&&ta()}function jp(e){if(e==="selectionchange"||e==="keyup"||e==="keydown")return el(Cr)}function Ip(e,t){if(e==="click")return el(t)}function Fp(e,t){if(e==="input"||e==="change")return el(t)}function Dp(e,t){return e===t&&(e!==0||1/e===1/t)||e!==e&&t!==t}var nt=typeof Object.is=="function"?Object.is:Dp;function Nr(e,t){if(nt(e,t))return!0;if(typeof e!="object"||e===null||typeof t!="object"||t===null)return!1;var n=Object.keys(e),r=Object.keys(t);if(n.length!==r.length)return!1;for(r=0;r<n.length;r++){var i=n[r];if(!io.call(t,i)||!nt(e[i],t[i]))return!1}return!0}function na(e){for(;e&&e.firstChild;)e=e.firstChild;return e}function ra(e,t){var n=na(e);e=0;for(var r;n;){if(n.nodeType===3){if(r=e+n.textContent.length,e<=t&&r>=t)return{node:n,offset:t-e};e=r}e:{for(;n;){if(n.nextSibling){n=n.nextSibling;break e}n=n.parentNode}n=void 0}n=na(n)}}function Nc(e,t){return e&&t?e===t?!0:e&&e.nodeType===3?!1:t&&t.nodeType===3?Nc(e,t.parentNode):"contains"in e?e.contains(t):e.compareDocumentPosition?!!(e.compareDocumentPosition(t)&16):!1:!1}function Tc(){for(var e=window,t=Li();t instanceof e.HTMLIFrameElement;){try{var n=typeof t.contentWindow.location.href=="string"}catch{n=!1}if(n)e=t.contentWindow;else break;t=Li(e.document)}return t}function ds(e){var t=e&&e.nodeName&&e.nodeName.toLowerCase();return t&&(t==="input"&&(e.type==="text"||e.type==="search"||e.type==="tel"||e.type==="url"||e.type==="password")||t==="textarea"||e.contentEditable==="true")}function Ap(e){var t=Tc(),n=e.focusedElem,r=e.selectionRange;if(t!==n&&n&&n.ownerDocument&&Nc(n.ownerDocument.documentElement,n)){if(r!==null&&ds(n)){if(t=r.start,e=r.end,e===void 0&&(e=t),"selectionStart"in n)n.selectionStart=t,n.selectionEnd=Math.min(e,n.value.length);else if(e=(t=n.ownerDocument||document)&&t.defaultView||window,e.getSelection){e=e.getSelection();var i=n.textContent.length,l=Math.min(r.start,i);r=r.end===void 0?l:Math.min(r.end,i),!e.extend&&l>r&&(i=r,r=l,l=i),i=ra(n,l);var o=ra(n,r);i&&o&&(e.rangeCount!==1||e.anchorNode!==i.node||e.anchorOffset!==i.offset||e.focusNode!==o.node||e.focusOffset!==o.offset)&&(t=t.createRange(),t.setStart(i.node,i.offset),e.removeAllRanges(),l>r?(e.addRange(t),e.extend(o.node,o.offset)):(t.setEnd(o.node,o.offset),e.addRange(t)))}}for(t=[],e=n;e=e.parentNode;)e.nodeType===1&&t.push({element:e,left:e.scrollLeft,top:e.scrollTop});for(typeof n.focus=="function"&&n.focus(),n=0;n<t.length;n++)e=t[n],e.element.scrollLeft=e.left,e.element.scrollTop=e.top}}var Up=gt&&"documentMode"in document&&11>=document.documentMode,vn=null,_o=null,mr=null,Co=!1;function ia(e,t,n){var r=n.window===n?n.document:n.nodeType===9?n:n.ownerDocument;Co||vn==null||vn!==Li(r)||(r=vn,"selectionStart"in r&&ds(r)?r={start:r.selectionStart,end:r.selectionEnd}:(r=(r.ownerDocument&&r.ownerDocument.defaultView||window).getSelection(),r={anchorNode:r.anchorNode,anchorOffset:r.anchorOffset,focusNode:r.focusNode,focusOffset:r.focusOffset}),mr&&Nr(mr,r)||(mr=r,r=Ii(_o,"onSelect"),0<r.length&&(t=new as("onSelect","select",null,t,n),e.push({event:t,listeners:r}),t.target=vn)))}function ui(e,t){var n={};return n[e.toLowerCase()]=t.toLowerCase(),n["Webkit"+e]="webkit"+t,n["Moz"+e]="moz"+t,n}var gn={animationend:ui("Animation","AnimationEnd"),animationiteration:ui("Animation","AnimationIteration"),animationstart:ui("Animation","AnimationStart"),transitionend:ui("Transition","TransitionEnd")},Wl={},Lc={};gt&&(Lc=document.createElement("div").style,"AnimationEvent"in window||(delete gn.animationend.animation,delete gn.animationiteration.animation,delete gn.animationstart.animation),"TransitionEvent"in window||delete gn.transitionend.transition);function tl(e){if(Wl[e])return Wl[e];if(!gn[e])return e;var t=gn[e],n;for(n in t)if(t.hasOwnProperty(n)&&n in Lc)return Wl[e]=t[n];return e}var Pc=tl("animationend"),zc=tl("animationiteration"),Oc=tl("animationstart"),Mc=tl("transitionend"),Rc=new Map,la="abort auxClick cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll toggle touchMove waiting wheel".split(" ");function $t(e,t){Rc.set(e,t),nn(t,[e])}for(ai=0;ai<la.length;ai++)ci=la[ai],oa=ci.toLowerCase(),sa=ci[0].toUpperCase()+ci.slice(1),$t(oa,"on"+sa);var ci,oa,sa,ai;$t(Pc,"onAnimationEnd");$t(zc,"onAnimationIteration");$t(Oc,"onAnimationStart");$t("dblclick","onDoubleClick");$t("focusin","onFocus");$t("focusout","onBlur");$t(Mc,"onTransitionEnd");On("onMouseEnter",["mouseout","mouseover"]);On("onMouseLeave",["mouseout","mouseover"]);On("onPointerEnter",["pointerout","pointerover"]);On("onPointerLeave",["pointerout","pointerover"]);nn("onChange","change click focusin focusout input keydown keyup selectionchange".split(" "));nn("onSelect","focusout contextmenu dragend focusin keydown keyup mousedown mouseup selectionchange".split(" "));nn("onBeforeInput",["compositionend","keypress","textInput","paste"]);nn("onCompositionEnd","compositionend focusout keydown keypress keyup mousedown".split(" "));nn("onCompositionStart","compositionstart focusout keydown keypress keyup mousedown".split(" "));nn("onCompositionUpdate","compositionupdate focusout keydown keypress keyup mousedown".split(" "));var ar="abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting".split(" "),$p=new Set("cancel close invalid load scroll toggle".split(" ").concat(ar));function ua(e,t,n){var r=e.type||"unknown-event";e.currentTarget=n,$d(r,t,void 0,e),e.currentTarget=null}function jc(e,t){t=(t&4)!==0;for(var n=0;n<e.length;n++){var r=e[n],i=r.event;r=r.listeners;e:{var l=void 0;if(t)for(var o=r.length-1;0<=o;o--){var s=r[o],u=s.instance,f=s.currentTarget;if(s=s.listener,u!==l&&i.isPropagationStopped())break e;ua(i,s,f),l=u}else for(o=0;o<r.length;o++){if(s=r[o],u=s.instance,f=s.currentTarget,s=s.listener,u!==l&&i.isPropagationStopped())break e;ua(i,s,f),l=u}}}if(zi)throw e=ko,zi=!1,ko=null,e}function W(e,t){var n=t[zo];n===void 0&&(n=t[zo]=new Set);var r=e+"__bubble";n.has(r)||(Ic(t,e,2,!1),n.add(r))}function Kl(e,t,n){var r=0;t&&(r|=4),Ic(n,e,r,t)}var fi="_reactListening"+Math.random().toString(36).slice(2);function Tr(e){if(!e[fi]){e[fi]=!0,Ba.forEach(function(n){n!=="selectionchange"&&($p.has(n)||Kl(n,!1,e),Kl(n,!0,e))});var t=e.nodeType===9?e:e.ownerDocument;t===null||t[fi]||(t[fi]=!0,Kl("selectionchange",!1,t))}}function Ic(e,t,n,r){switch(yc(t)){case 1:var i=np;break;case 4:i=rp;break;default:i=ss}n=i.bind(null,t,n,e),i=void 0,!wo||t!=="touchstart"&&t!=="touchmove"&&t!=="wheel"||(i=!0),r?i!==void 0?e.addEventListener(t,n,{capture:!0,passive:i}):e.addEventListener(t,n,!0):i!==void 0?e.addEventListener(t,n,{passive:i}):e.addEventListener(t,n,!1)}function Yl(e,t,n,r,i){var l=r;if(!(t&1)&&!(t&2)&&r!==null)e:for(;;){if(r===null)return;var o=r.tag;if(o===3||o===4){var s=r.stateNode.containerInfo;if(s===i||s.nodeType===8&&s.parentNode===i)break;if(o===4)for(o=r.return;o!==null;){var u=o.tag;if((u===3||u===4)&&(u=o.stateNode.containerInfo,u===i||u.nodeType===8&&u.parentNode===i))return;o=o.return}for(;s!==null;){if(o=Kt(s),o===null)return;if(u=o.tag,u===5||u===6){r=l=o;continue e}s=s.parentNode}}r=r.return}ic(function(){var f=l,g=rs(n),v=[];e:{var h=Rc.get(e);if(h!==void 0){var k=as,E=e;switch(e){case"keypress":if(ki(n)===0)break e;case"keydown":case"keyup":k=yp;break;case"focusin":E="focus",k=Ql;break;case"focusout":E="blur",k=Ql;break;case"beforeblur":case"afterblur":k=Ql;break;case"click":if(n.button===2)break e;case"auxclick":case"dblclick":case"mousedown":case"mousemove":case"mouseup":case"mouseout":case"mouseover":case"contextmenu":k=Xu;break;case"drag":case"dragend":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"dragstart":case"drop":k=op;break;case"touchcancel":case"touchend":case"touchmove":case"touchstart":k=Sp;break;case Pc:case zc:case Oc:k=ap;break;case Mc:k=Ep;break;case"scroll":k=ip;break;case"wheel":k=Cp;break;case"copy":case"cut":case"paste":k=fp;break;case"gotpointercapture":case"lostpointercapture":case"pointercancel":case"pointerdown":case"pointermove":case"pointerout":case"pointerover":case"pointerup":k=qu}var S=(t&4)!==0,M=!S&&e==="scroll",d=S?h!==null?h+"Capture":null:h;S=[];for(var a=f,p;a!==null;){p=a;var y=p.stateNode;if(p.tag===5&&y!==null&&(p=y,d!==null&&(y=Sr(a,d),y!=null&&S.push(Lr(a,y,p)))),M)break;a=a.return}0<S.length&&(h=new k(h,E,null,n,g),v.push({event:h,listeners:S}))}}if(!(t&7)){e:{if(h=e==="mouseover"||e==="pointerover",k=e==="mouseout"||e==="pointerout",h&&n!==go&&(E=n.relatedTarget||n.fromElement)&&(Kt(E)||E[yt]))break e;if((k||h)&&(h=g.window===g?g:(h=g.ownerDocument)?h.defaultView||h.parentWindow:window,k?(E=n.relatedTarget||n.toElement,k=f,E=E?Kt(E):null,E!==null&&(M=rn(E),E!==M||E.tag!==5&&E.tag!==6)&&(E=null)):(k=null,E=f),k!==E)){if(S=Xu,y="onMouseLeave",d="onMouseEnter",a="mouse",(e==="pointerout"||e==="pointerover")&&(S=qu,y="onPointerLeave",d="onPointerEnter",a="pointer"),M=k==null?h:yn(k),p=E==null?h:yn(E),h=new S(y,a+"leave",k,n,g),h.target=M,h.relatedTarget=p,y=null,Kt(g)===f&&(S=new S(d,a+"enter",E,n,g),S.target=p,S.relatedTarget=M,y=S),M=y,k&&E)t:{for(S=k,d=E,a=0,p=S;p;p=dn(p))a++;for(p=0,y=d;y;y=dn(y))p++;for(;0<a-p;)S=dn(S),a--;for(;0<p-a;)d=dn(d),p--;for(;a--;){if(S===d||d!==null&&S===d.alternate)break t;S=dn(S),d=dn(d)}S=null}else S=null;k!==null&&aa(v,h,k,S,!1),E!==null&&M!==null&&aa(v,M,E,S,!0)}}e:{if(h=f?yn(f):window,k=h.nodeName&&h.nodeName.toLowerCase(),k==="select"||k==="input"&&h.type==="file")var _=Mp;else if(ea(h))if(_c)_=Fp;else{_=jp;var T=Rp}else(k=h.nodeName)&&k.toLowerCase()==="input"&&(h.type==="checkbox"||h.type==="radio")&&(_=Ip);if(_&&(_=_(e,f))){Ec(v,_,n,g);break e}T&&T(e,h,f),e==="focusout"&&(T=h._wrapperState)&&T.controlled&&h.type==="number"&&fo(h,"number",h.value)}switch(T=f?yn(f):window,e){case"focusin":(ea(T)||T.contentEditable==="true")&&(vn=T,_o=f,mr=null);break;case"focusout":mr=_o=vn=null;break;case"mousedown":Co=!0;break;case"contextmenu":case"mouseup":case"dragend":Co=!1,ia(v,n,g);break;case"selectionchange":if(Up)break;case"keydown":case"keyup":ia(v,n,g)}var N;if(fs)e:{switch(e){case"compositionstart":var L="onCompositionStart";break e;case"compositionend":L="onCompositionEnd";break e;case"compositionupdate":L="onCompositionUpdate";break e}L=void 0}else hn?Sc(e,n)&&(L="onCompositionEnd"):e==="keydown"&&n.keyCode===229&&(L="onCompositionStart");L&&(kc&&n.locale!=="ko"&&(hn||L!=="onCompositionStart"?L==="onCompositionEnd"&&hn&&(N=wc()):(Lt=g,us="value"in Lt?Lt.value:Lt.textContent,hn=!0)),T=Ii(f,L),0<T.length&&(L=new Zu(L,e,null,n,g),v.push({event:L,listeners:T}),N?L.data=N:(N=xc(n),N!==null&&(L.data=N)))),(N=Tp?Lp(e,n):Pp(e,n))&&(f=Ii(f,"onBeforeInput"),0<f.length&&(g=new Zu("onBeforeInput","beforeinput",null,n,g),v.push({event:g,listeners:f}),g.data=N))}jc(v,t)})}function Lr(e,t,n){return{instance:e,listener:t,currentTarget:n}}function Ii(e,t){for(var n=t+"Capture",r=[];e!==null;){var i=e,l=i.stateNode;i.tag===5&&l!==null&&(i=l,l=Sr(e,n),l!=null&&r.unshift(Lr(e,l,i)),l=Sr(e,t),l!=null&&r.push(Lr(e,l,i))),e=e.return}return r}function dn(e){if(e===null)return null;do e=e.return;while(e&&e.tag!==5);return e||null}function aa(e,t,n,r,i){for(var l=t._reactName,o=[];n!==null&&n!==r;){var s=n,u=s.alternate,f=s.stateNode;if(u!==null&&u===r)break;s.tag===5&&f!==null&&(s=f,i?(u=Sr(n,l),u!=null&&o.unshift(Lr(n,u,s))):i||(u=Sr(n,l),u!=null&&o.push(Lr(n,u,s)))),n=n.return}o.length!==0&&e.push({event:t,listeners:o})}var Vp=/\r\n?/g,Bp=/\u0000|\uFFFD/g;function ca(e){return(typeof e=="string"?e:""+e).replace(Vp,`
`).replace(Bp,"")}function di(e,t,n){if(t=ca(t),ca(e)!==t&&n)throw Error(w(425))}function Fi(){}var No=null,To=null;function Lo(e,t){return e==="textarea"||e==="noscript"||typeof t.children=="string"||typeof t.children=="number"||typeof t.dangerouslySetInnerHTML=="object"&&t.dangerouslySetInnerHTML!==null&&t.dangerouslySetInnerHTML.__html!=null}var Po=typeof setTimeout=="function"?setTimeout:void 0,Qp=typeof clearTimeout=="function"?clearTimeout:void 0,fa=typeof Promise=="function"?Promise:void 0,Hp=typeof queueMicrotask=="function"?queueMicrotask:typeof fa<"u"?function(e){return fa.resolve(null).then(e).catch(Wp)}:Po;function Wp(e){setTimeout(function(){throw e})}function Gl(e,t){var n=t,r=0;do{var i=n.nextSibling;if(e.removeChild(n),i&&i.nodeType===8)if(n=i.data,n==="/$"){if(r===0){e.removeChild(i),_r(t);return}r--}else n!=="$"&&n!=="$?"&&n!=="$!"||r++;n=i}while(n);_r(t)}function Rt(e){for(;e!=null;e=e.nextSibling){var t=e.nodeType;if(t===1||t===3)break;if(t===8){if(t=e.data,t==="$"||t==="$!"||t==="$?")break;if(t==="/$")return null}}return e}function da(e){e=e.previousSibling;for(var t=0;e;){if(e.nodeType===8){var n=e.data;if(n==="$"||n==="$!"||n==="$?"){if(t===0)return e;t--}else n==="/$"&&t++}e=e.previousSibling}return null}var Un=Math.random().toString(36).slice(2),st="__reactFiber$"+Un,Pr="__reactProps$"+Un,yt="__reactContainer$"+Un,zo="__reactEvents$"+Un,Kp="__reactListeners$"+Un,Yp="__reactHandles$"+Un;function Kt(e){var t=e[st];if(t)return t;for(var n=e.parentNode;n;){if(t=n[yt]||n[st]){if(n=t.alternate,t.child!==null||n!==null&&n.child!==null)for(e=da(e);e!==null;){if(n=e[st])return n;e=da(e)}return t}e=n,n=e.parentNode}return null}function Ar(e){return e=e[st]||e[yt],!e||e.tag!==5&&e.tag!==6&&e.tag!==13&&e.tag!==3?null:e}function yn(e){if(e.tag===5||e.tag===6)return e.stateNode;throw Error(w(33))}function nl(e){return e[Pr]||null}var Oo=[],wn=-1;function Vt(e){return{current:e}}function K(e){0>wn||(e.current=Oo[wn],Oo[wn]=null,wn--)}function H(e,t){wn++,Oo[wn]=e.current,e.current=t}var Ut={},ve=Vt(Ut),Ee=Vt(!1),qt=Ut;function Mn(e,t){var n=e.type.contextTypes;if(!n)return Ut;var r=e.stateNode;if(r&&r.__reactInternalMemoizedUnmaskedChildContext===t)return r.__reactInternalMemoizedMaskedChildContext;var i={},l;for(l in n)i[l]=t[l];return r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=t,e.__reactInternalMemoizedMaskedChildContext=i),i}function _e(e){return e=e.childContextTypes,e!=null}function Di(){K(Ee),K(ve)}function pa(e,t,n){if(ve.current!==Ut)throw Error(w(168));H(ve,t),H(Ee,n)}function Fc(e,t,n){var r=e.stateNode;if(t=t.childContextTypes,typeof r.getChildContext!="function")return n;r=r.getChildContext();for(var i in r)if(!(i in t))throw Error(w(108,Rd(e)||"Unknown",i));return Z({},n,r)}function Ai(e){return e=(e=e.stateNode)&&e.__reactInternalMemoizedMergedChildContext||Ut,qt=ve.current,H(ve,e),H(Ee,Ee.current),!0}function ma(e,t,n){var r=e.stateNode;if(!r)throw Error(w(169));n?(e=Fc(e,t,qt),r.__reactInternalMemoizedMergedChildContext=e,K(Ee),K(ve),H(ve,e)):K(Ee),H(Ee,n)}var pt=null,rl=!1,Xl=!1;function Dc(e){pt===null?pt=[e]:pt.push(e)}function Gp(e){rl=!0,Dc(e)}function Bt(){if(!Xl&&pt!==null){Xl=!0;var e=0,t=V;try{var n=pt;for(V=1;e<n.length;e++){var r=n[e];do r=r(!0);while(r!==null)}pt=null,rl=!1}catch(i){throw pt!==null&&(pt=pt.slice(e+1)),uc(is,Bt),i}finally{V=t,Xl=!1}}return null}var kn=[],Sn=0,Ui=null,$i=0,$e=[],Ve=0,Jt=null,mt=1,ht="";function Ht(e,t){kn[Sn++]=$i,kn[Sn++]=Ui,Ui=e,$i=t}function Ac(e,t,n){$e[Ve++]=mt,$e[Ve++]=ht,$e[Ve++]=Jt,Jt=e;var r=mt;e=ht;var i=32-et(r)-1;r&=~(1<<i),n+=1;var l=32-et(t)+i;if(30<l){var o=i-i%5;l=(r&(1<<o)-1).toString(32),r>>=o,i-=o,mt=1<<32-et(t)+i|n<<i|r,ht=l+e}else mt=1<<l|n<<i|r,ht=e}function ps(e){e.return!==null&&(Ht(e,1),Ac(e,1,0))}function ms(e){for(;e===Ui;)Ui=kn[--Sn],kn[Sn]=null,$i=kn[--Sn],kn[Sn]=null;for(;e===Jt;)Jt=$e[--Ve],$e[Ve]=null,ht=$e[--Ve],$e[Ve]=null,mt=$e[--Ve],$e[Ve]=null}var Re=null,Me=null,Y=!1,be=null;function Uc(e,t){var n=Be(5,null,null,0);n.elementType="DELETED",n.stateNode=t,n.return=e,t=e.deletions,t===null?(e.deletions=[n],e.flags|=16):t.push(n)}function ha(e,t){switch(e.tag){case 5:var n=e.type;return t=t.nodeType!==1||n.toLowerCase()!==t.nodeName.toLowerCase()?null:t,t!==null?(e.stateNode=t,Re=e,Me=Rt(t.firstChild),!0):!1;case 6:return t=e.pendingProps===""||t.nodeType!==3?null:t,t!==null?(e.stateNode=t,Re=e,Me=null,!0):!1;case 13:return t=t.nodeType!==8?null:t,t!==null?(n=Jt!==null?{id:mt,overflow:ht}:null,e.memoizedState={dehydrated:t,treeContext:n,retryLane:1073741824},n=Be(18,null,null,0),n.stateNode=t,n.return=e,e.child=n,Re=e,Me=null,!0):!1;default:return!1}}function Mo(e){return(e.mode&1)!==0&&(e.flags&128)===0}function Ro(e){if(Y){var t=Me;if(t){var n=t;if(!ha(e,t)){if(Mo(e))throw Error(w(418));t=Rt(n.nextSibling);var r=Re;t&&ha(e,t)?Uc(r,n):(e.flags=e.flags&-4097|2,Y=!1,Re=e)}}else{if(Mo(e))throw Error(w(418));e.flags=e.flags&-4097|2,Y=!1,Re=e}}}function va(e){for(e=e.return;e!==null&&e.tag!==5&&e.tag!==3&&e.tag!==13;)e=e.return;Re=e}function pi(e){if(e!==Re)return!1;if(!Y)return va(e),Y=!0,!1;var t;if((t=e.tag!==3)&&!(t=e.tag!==5)&&(t=e.type,t=t!=="head"&&t!=="body"&&!Lo(e.type,e.memoizedProps)),t&&(t=Me)){if(Mo(e))throw $c(),Error(w(418));for(;t;)Uc(e,t),t=Rt(t.nextSibling)}if(va(e),e.tag===13){if(e=e.memoizedState,e=e!==null?e.dehydrated:null,!e)throw Error(w(317));e:{for(e=e.nextSibling,t=0;e;){if(e.nodeType===8){var n=e.data;if(n==="/$"){if(t===0){Me=Rt(e.nextSibling);break e}t--}else n!=="$"&&n!=="$!"&&n!=="$?"||t++}e=e.nextSibling}Me=null}}else Me=Re?Rt(e.stateNode.nextSibling):null;return!0}function $c(){for(var e=Me;e;)e=Rt(e.nextSibling)}function Rn(){Me=Re=null,Y=!1}function hs(e){be===null?be=[e]:be.push(e)}var Xp=St.ReactCurrentBatchConfig;function nr(e,t,n){if(e=n.ref,e!==null&&typeof e!="function"&&typeof e!="object"){if(n._owner){if(n=n._owner,n){if(n.tag!==1)throw Error(w(309));var r=n.stateNode}if(!r)throw Error(w(147,e));var i=r,l=""+e;return t!==null&&t.ref!==null&&typeof t.ref=="function"&&t.ref._stringRef===l?t.ref:(t=function(o){var s=i.refs;o===null?delete s[l]:s[l]=o},t._stringRef=l,t)}if(typeof e!="string")throw Error(w(284));if(!n._owner)throw Error(w(290,e))}return e}function mi(e,t){throw e=Object.prototype.toString.call(t),Error(w(31,e==="[object Object]"?"object with keys {"+Object.keys(t).join(", ")+"}":e))}function ga(e){var t=e._init;return t(e._payload)}function Vc(e){function t(d,a){if(e){var p=d.deletions;p===null?(d.deletions=[a],d.flags|=16):p.push(a)}}function n(d,a){if(!e)return null;for(;a!==null;)t(d,a),a=a.sibling;return null}function r(d,a){for(d=new Map;a!==null;)a.key!==null?d.set(a.key,a):d.set(a.index,a),a=a.sibling;return d}function i(d,a){return d=Dt(d,a),d.index=0,d.sibling=null,d}function l(d,a,p){return d.index=p,e?(p=d.alternate,p!==null?(p=p.index,p<a?(d.flags|=2,a):p):(d.flags|=2,a)):(d.flags|=1048576,a)}function o(d){return e&&d.alternate===null&&(d.flags|=2),d}function s(d,a,p,y){return a===null||a.tag!==6?(a=no(p,d.mode,y),a.return=d,a):(a=i(a,p),a.return=d,a)}function u(d,a,p,y){var _=p.type;return _===mn?g(d,a,p.props.children,y,p.key):a!==null&&(a.elementType===_||typeof _=="object"&&_!==null&&_.$$typeof===_t&&ga(_)===a.type)?(y=i(a,p.props),y.ref=nr(d,a,p),y.return=d,y):(y=Ti(p.type,p.key,p.props,null,d.mode,y),y.ref=nr(d,a,p),y.return=d,y)}function f(d,a,p,y){return a===null||a.tag!==4||a.stateNode.containerInfo!==p.containerInfo||a.stateNode.implementation!==p.implementation?(a=ro(p,d.mode,y),a.return=d,a):(a=i(a,p.children||[]),a.return=d,a)}function g(d,a,p,y,_){return a===null||a.tag!==7?(a=Zt(p,d.mode,y,_),a.return=d,a):(a=i(a,p),a.return=d,a)}function v(d,a,p){if(typeof a=="string"&&a!==""||typeof a=="number")return a=no(""+a,d.mode,p),a.return=d,a;if(typeof a=="object"&&a!==null){switch(a.$$typeof){case br:return p=Ti(a.type,a.key,a.props,null,d.mode,p),p.ref=nr(d,null,a),p.return=d,p;case pn:return a=ro(a,d.mode,p),a.return=d,a;case _t:var y=a._init;return v(d,y(a._payload),p)}if(sr(a)||Jn(a))return a=Zt(a,d.mode,p,null),a.return=d,a;mi(d,a)}return null}function h(d,a,p,y){var _=a!==null?a.key:null;if(typeof p=="string"&&p!==""||typeof p=="number")return _!==null?null:s(d,a,""+p,y);if(typeof p=="object"&&p!==null){switch(p.$$typeof){case br:return p.key===_?u(d,a,p,y):null;case pn:return p.key===_?f(d,a,p,y):null;case _t:return _=p._init,h(d,a,_(p._payload),y)}if(sr(p)||Jn(p))return _!==null?null:g(d,a,p,y,null);mi(d,p)}return null}function k(d,a,p,y,_){if(typeof y=="string"&&y!==""||typeof y=="number")return d=d.get(p)||null,s(a,d,""+y,_);if(typeof y=="object"&&y!==null){switch(y.$$typeof){case br:return d=d.get(y.key===null?p:y.key)||null,u(a,d,y,_);case pn:return d=d.get(y.key===null?p:y.key)||null,f(a,d,y,_);case _t:var T=y._init;return k(d,a,p,T(y._payload),_)}if(sr(y)||Jn(y))return d=d.get(p)||null,g(a,d,y,_,null);mi(a,y)}return null}function E(d,a,p,y){for(var _=null,T=null,N=a,L=a=0,z=null;N!==null&&L<p.length;L++){N.index>L?(z=N,N=null):z=N.sibling;var R=h(d,N,p[L],y);if(R===null){N===null&&(N=z);break}e&&N&&R.alternate===null&&t(d,N),a=l(R,a,L),T===null?_=R:T.sibling=R,T=R,N=z}if(L===p.length)return n(d,N),Y&&Ht(d,L),_;if(N===null){for(;L<p.length;L++)N=v(d,p[L],y),N!==null&&(a=l(N,a,L),T===null?_=N:T.sibling=N,T=N);return Y&&Ht(d,L),_}for(N=r(d,N);L<p.length;L++)z=k(N,d,L,p[L],y),z!==null&&(e&&z.alternate!==null&&N.delete(z.key===null?L:z.key),a=l(z,a,L),T===null?_=z:T.sibling=z,T=z);return e&&N.forEach(function(Ne){return t(d,Ne)}),Y&&Ht(d,L),_}function S(d,a,p,y){var _=Jn(p);if(typeof _!="function")throw Error(w(150));if(p=_.call(p),p==null)throw Error(w(151));for(var T=_=null,N=a,L=a=0,z=null,R=p.next();N!==null&&!R.done;L++,R=p.next()){N.index>L?(z=N,N=null):z=N.sibling;var Ne=h(d,N,R.value,y);if(Ne===null){N===null&&(N=z);break}e&&N&&Ne.alternate===null&&t(d,N),a=l(Ne,a,L),T===null?_=Ne:T.sibling=Ne,T=Ne,N=z}if(R.done)return n(d,N),Y&&Ht(d,L),_;if(N===null){for(;!R.done;L++,R=p.next())R=v(d,R.value,y),R!==null&&(a=l(R,a,L),T===null?_=R:T.sibling=R,T=R);return Y&&Ht(d,L),_}for(N=r(d,N);!R.done;L++,R=p.next())R=k(N,d,L,R.value,y),R!==null&&(e&&R.alternate!==null&&N.delete(R.key===null?L:R.key),a=l(R,a,L),T===null?_=R:T.sibling=R,T=R);return e&&N.forEach(function(Te){return t(d,Te)}),Y&&Ht(d,L),_}function M(d,a,p,y){if(typeof p=="object"&&p!==null&&p.type===mn&&p.key===null&&(p=p.props.children),typeof p=="object"&&p!==null){switch(p.$$typeof){case br:e:{for(var _=p.key,T=a;T!==null;){if(T.key===_){if(_=p.type,_===mn){if(T.tag===7){n(d,T.sibling),a=i(T,p.props.children),a.return=d,d=a;break e}}else if(T.elementType===_||typeof _=="object"&&_!==null&&_.$$typeof===_t&&ga(_)===T.type){n(d,T.sibling),a=i(T,p.props),a.ref=nr(d,T,p),a.return=d,d=a;break e}n(d,T);break}else t(d,T);T=T.sibling}p.type===mn?(a=Zt(p.props.children,d.mode,y,p.key),a.return=d,d=a):(y=Ti(p.type,p.key,p.props,null,d.mode,y),y.ref=nr(d,a,p),y.return=d,d=y)}return o(d);case pn:e:{for(T=p.key;a!==null;){if(a.key===T)if(a.tag===4&&a.stateNode.containerInfo===p.containerInfo&&a.stateNode.implementation===p.implementation){n(d,a.sibling),a=i(a,p.children||[]),a.return=d,d=a;break e}else{n(d,a);break}else t(d,a);a=a.sibling}a=ro(p,d.mode,y),a.return=d,d=a}return o(d);case _t:return T=p._init,M(d,a,T(p._payload),y)}if(sr(p))return E(d,a,p,y);if(Jn(p))return S(d,a,p,y);mi(d,p)}return typeof p=="string"&&p!==""||typeof p=="number"?(p=""+p,a!==null&&a.tag===6?(n(d,a.sibling),a=i(a,p),a.return=d,d=a):(n(d,a),a=no(p,d.mode,y),a.return=d,d=a),o(d)):n(d,a)}return M}var jn=Vc(!0),Bc=Vc(!1),Vi=Vt(null),Bi=null,xn=null,vs=null;function gs(){vs=xn=Bi=null}function ys(e){var t=Vi.current;K(Vi),e._currentValue=t}function jo(e,t,n){for(;e!==null;){var r=e.alternate;if((e.childLanes&t)!==t?(e.childLanes|=t,r!==null&&(r.childLanes|=t)):r!==null&&(r.childLanes&t)!==t&&(r.childLanes|=t),e===n)break;e=e.return}}function Pn(e,t){Bi=e,vs=xn=null,e=e.dependencies,e!==null&&e.firstContext!==null&&(e.lanes&t&&(xe=!0),e.firstContext=null)}function He(e){var t=e._currentValue;if(vs!==e)if(e={context:e,memoizedValue:t,next:null},xn===null){if(Bi===null)throw Error(w(308));xn=e,Bi.dependencies={lanes:0,firstContext:e}}else xn=xn.next=e;return t}var Yt=null;function ws(e){Yt===null?Yt=[e]:Yt.push(e)}function Qc(e,t,n,r){var i=t.interleaved;return i===null?(n.next=n,ws(t)):(n.next=i.next,i.next=n),t.interleaved=n,wt(e,r)}function wt(e,t){e.lanes|=t;var n=e.alternate;for(n!==null&&(n.lanes|=t),n=e,e=e.return;e!==null;)e.childLanes|=t,n=e.alternate,n!==null&&(n.childLanes|=t),n=e,e=e.return;return n.tag===3?n.stateNode:null}var Ct=!1;function ks(e){e.updateQueue={baseState:e.memoizedState,firstBaseUpdate:null,lastBaseUpdate:null,shared:{pending:null,interleaved:null,lanes:0},effects:null}}function Hc(e,t){e=e.updateQueue,t.updateQueue===e&&(t.updateQueue={baseState:e.baseState,firstBaseUpdate:e.firstBaseUpdate,lastBaseUpdate:e.lastBaseUpdate,shared:e.shared,effects:e.effects})}function vt(e,t){return{eventTime:e,lane:t,tag:0,payload:null,callback:null,next:null}}function jt(e,t,n){var r=e.updateQueue;if(r===null)return null;if(r=r.shared,D&2){var i=r.pending;return i===null?t.next=t:(t.next=i.next,i.next=t),r.pending=t,wt(e,n)}return i=r.interleaved,i===null?(t.next=t,ws(r)):(t.next=i.next,i.next=t),r.interleaved=t,wt(e,n)}function Si(e,t,n){if(t=t.updateQueue,t!==null&&(t=t.shared,(n&4194240)!==0)){var r=t.lanes;r&=e.pendingLanes,n|=r,t.lanes=n,ls(e,n)}}function ya(e,t){var n=e.updateQueue,r=e.alternate;if(r!==null&&(r=r.updateQueue,n===r)){var i=null,l=null;if(n=n.firstBaseUpdate,n!==null){do{var o={eventTime:n.eventTime,lane:n.lane,tag:n.tag,payload:n.payload,callback:n.callback,next:null};l===null?i=l=o:l=l.next=o,n=n.next}while(n!==null);l===null?i=l=t:l=l.next=t}else i=l=t;n={baseState:r.baseState,firstBaseUpdate:i,lastBaseUpdate:l,shared:r.shared,effects:r.effects},e.updateQueue=n;return}e=n.lastBaseUpdate,e===null?n.firstBaseUpdate=t:e.next=t,n.lastBaseUpdate=t}function Qi(e,t,n,r){var i=e.updateQueue;Ct=!1;var l=i.firstBaseUpdate,o=i.lastBaseUpdate,s=i.shared.pending;if(s!==null){i.shared.pending=null;var u=s,f=u.next;u.next=null,o===null?l=f:o.next=f,o=u;var g=e.alternate;g!==null&&(g=g.updateQueue,s=g.lastBaseUpdate,s!==o&&(s===null?g.firstBaseUpdate=f:s.next=f,g.lastBaseUpdate=u))}if(l!==null){var v=i.baseState;o=0,g=f=u=null,s=l;do{var h=s.lane,k=s.eventTime;if((r&h)===h){g!==null&&(g=g.next={eventTime:k,lane:0,tag:s.tag,payload:s.payload,callback:s.callback,next:null});e:{var E=e,S=s;switch(h=t,k=n,S.tag){case 1:if(E=S.payload,typeof E=="function"){v=E.call(k,v,h);break e}v=E;break e;case 3:E.flags=E.flags&-65537|128;case 0:if(E=S.payload,h=typeof E=="function"?E.call(k,v,h):E,h==null)break e;v=Z({},v,h);break e;case 2:Ct=!0}}s.callback!==null&&s.lane!==0&&(e.flags|=64,h=i.effects,h===null?i.effects=[s]:h.push(s))}else k={eventTime:k,lane:h,tag:s.tag,payload:s.payload,callback:s.callback,next:null},g===null?(f=g=k,u=v):g=g.next=k,o|=h;if(s=s.next,s===null){if(s=i.shared.pending,s===null)break;h=s,s=h.next,h.next=null,i.lastBaseUpdate=h,i.shared.pending=null}}while(!0);if(g===null&&(u=v),i.baseState=u,i.firstBaseUpdate=f,i.lastBaseUpdate=g,t=i.shared.interleaved,t!==null){i=t;do o|=i.lane,i=i.next;while(i!==t)}else l===null&&(i.shared.lanes=0);en|=o,e.lanes=o,e.memoizedState=v}}function wa(e,t,n){if(e=t.effects,t.effects=null,e!==null)for(t=0;t<e.length;t++){var r=e[t],i=r.callback;if(i!==null){if(r.callback=null,r=n,typeof i!="function")throw Error(w(191,i));i.call(r)}}}var Ur={},at=Vt(Ur),zr=Vt(Ur),Or=Vt(Ur);function Gt(e){if(e===Ur)throw Error(w(174));return e}function Ss(e,t){switch(H(Or,t),H(zr,e),H(at,Ur),e=t.nodeType,e){case 9:case 11:t=(t=t.documentElement)?t.namespaceURI:mo(null,"");break;default:e=e===8?t.parentNode:t,t=e.namespaceURI||null,e=e.tagName,t=mo(t,e)}K(at),H(at,t)}function In(){K(at),K(zr),K(Or)}function Wc(e){Gt(Or.current);var t=Gt(at.current),n=mo(t,e.type);t!==n&&(H(zr,e),H(at,n))}function xs(e){zr.current===e&&(K(at),K(zr))}var G=Vt(0);function Hi(e){for(var t=e;t!==null;){if(t.tag===13){var n=t.memoizedState;if(n!==null&&(n=n.dehydrated,n===null||n.data==="$?"||n.data==="$!"))return t}else if(t.tag===19&&t.memoizedProps.revealOrder!==void 0){if(t.flags&128)return t}else if(t.child!==null){t.child.return=t,t=t.child;continue}if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return null;t=t.return}t.sibling.return=t.return,t=t.sibling}return null}var Zl=[];function Es(){for(var e=0;e<Zl.length;e++)Zl[e]._workInProgressVersionPrimary=null;Zl.length=0}var xi=St.ReactCurrentDispatcher,ql=St.ReactCurrentBatchConfig,bt=0,X=null,re=null,le=null,Wi=!1,hr=!1,Mr=0,Zp=0;function pe(){throw Error(w(321))}function _s(e,t){if(t===null)return!1;for(var n=0;n<t.length&&n<e.length;n++)if(!nt(e[n],t[n]))return!1;return!0}function Cs(e,t,n,r,i,l){if(bt=l,X=t,t.memoizedState=null,t.updateQueue=null,t.lanes=0,xi.current=e===null||e.memoizedState===null?em:tm,e=n(r,i),hr){l=0;do{if(hr=!1,Mr=0,25<=l)throw Error(w(301));l+=1,le=re=null,t.updateQueue=null,xi.current=nm,e=n(r,i)}while(hr)}if(xi.current=Ki,t=re!==null&&re.next!==null,bt=0,le=re=X=null,Wi=!1,t)throw Error(w(300));return e}function Ns(){var e=Mr!==0;return Mr=0,e}function ot(){var e={memoizedState:null,baseState:null,baseQueue:null,queue:null,next:null};return le===null?X.memoizedState=le=e:le=le.next=e,le}function We(){if(re===null){var e=X.alternate;e=e!==null?e.memoizedState:null}else e=re.next;var t=le===null?X.memoizedState:le.next;if(t!==null)le=t,re=e;else{if(e===null)throw Error(w(310));re=e,e={memoizedState:re.memoizedState,baseState:re.baseState,baseQueue:re.baseQueue,queue:re.queue,next:null},le===null?X.memoizedState=le=e:le=le.next=e}return le}function Rr(e,t){return typeof t=="function"?t(e):t}function Jl(e){var t=We(),n=t.queue;if(n===null)throw Error(w(311));n.lastRenderedReducer=e;var r=re,i=r.baseQueue,l=n.pending;if(l!==null){if(i!==null){var o=i.next;i.next=l.next,l.next=o}r.baseQueue=i=l,n.pending=null}if(i!==null){l=i.next,r=r.baseState;var s=o=null,u=null,f=l;do{var g=f.lane;if((bt&g)===g)u!==null&&(u=u.next={lane:0,action:f.action,hasEagerState:f.hasEagerState,eagerState:f.eagerState,next:null}),r=f.hasEagerState?f.eagerState:e(r,f.action);else{var v={lane:g,action:f.action,hasEagerState:f.hasEagerState,eagerState:f.eagerState,next:null};u===null?(s=u=v,o=r):u=u.next=v,X.lanes|=g,en|=g}f=f.next}while(f!==null&&f!==l);u===null?o=r:u.next=s,nt(r,t.memoizedState)||(xe=!0),t.memoizedState=r,t.baseState=o,t.baseQueue=u,n.lastRenderedState=r}if(e=n.interleaved,e!==null){i=e;do l=i.lane,X.lanes|=l,en|=l,i=i.next;while(i!==e)}else i===null&&(n.lanes=0);return[t.memoizedState,n.dispatch]}function bl(e){var t=We(),n=t.queue;if(n===null)throw Error(w(311));n.lastRenderedReducer=e;var r=n.dispatch,i=n.pending,l=t.memoizedState;if(i!==null){n.pending=null;var o=i=i.next;do l=e(l,o.action),o=o.next;while(o!==i);nt(l,t.memoizedState)||(xe=!0),t.memoizedState=l,t.baseQueue===null&&(t.baseState=l),n.lastRenderedState=l}return[l,r]}function Kc(){}function Yc(e,t){var n=X,r=We(),i=t(),l=!nt(r.memoizedState,i);if(l&&(r.memoizedState=i,xe=!0),r=r.queue,Ts(Zc.bind(null,n,r,e),[e]),r.getSnapshot!==t||l||le!==null&&le.memoizedState.tag&1){if(n.flags|=2048,jr(9,Xc.bind(null,n,r,i,t),void 0,null),oe===null)throw Error(w(349));bt&30||Gc(n,t,i)}return i}function Gc(e,t,n){e.flags|=16384,e={getSnapshot:t,value:n},t=X.updateQueue,t===null?(t={lastEffect:null,stores:null},X.updateQueue=t,t.stores=[e]):(n=t.stores,n===null?t.stores=[e]:n.push(e))}function Xc(e,t,n,r){t.value=n,t.getSnapshot=r,qc(t)&&Jc(e)}function Zc(e,t,n){return n(function(){qc(t)&&Jc(e)})}function qc(e){var t=e.getSnapshot;e=e.value;try{var n=t();return!nt(e,n)}catch{return!0}}function Jc(e){var t=wt(e,1);t!==null&&tt(t,e,1,-1)}function ka(e){var t=ot();return typeof e=="function"&&(e=e()),t.memoizedState=t.baseState=e,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:Rr,lastRenderedState:e},t.queue=e,e=e.dispatch=bp.bind(null,X,e),[t.memoizedState,e]}function jr(e,t,n,r){return e={tag:e,create:t,destroy:n,deps:r,next:null},t=X.updateQueue,t===null?(t={lastEffect:null,stores:null},X.updateQueue=t,t.lastEffect=e.next=e):(n=t.lastEffect,n===null?t.lastEffect=e.next=e:(r=n.next,n.next=e,e.next=r,t.lastEffect=e)),e}function bc(){return We().memoizedState}function Ei(e,t,n,r){var i=ot();X.flags|=e,i.memoizedState=jr(1|t,n,void 0,r===void 0?null:r)}function il(e,t,n,r){var i=We();r=r===void 0?null:r;var l=void 0;if(re!==null){var o=re.memoizedState;if(l=o.destroy,r!==null&&_s(r,o.deps)){i.memoizedState=jr(t,n,l,r);return}}X.flags|=e,i.memoizedState=jr(1|t,n,l,r)}function Sa(e,t){return Ei(8390656,8,e,t)}function Ts(e,t){return il(2048,8,e,t)}function ef(e,t){return il(4,2,e,t)}function tf(e,t){return il(4,4,e,t)}function nf(e,t){if(typeof t=="function")return e=e(),t(e),function(){t(null)};if(t!=null)return e=e(),t.current=e,function(){t.current=null}}function rf(e,t,n){return n=n!=null?n.concat([e]):null,il(4,4,nf.bind(null,t,e),n)}function Ls(){}function lf(e,t){var n=We();t=t===void 0?null:t;var r=n.memoizedState;return r!==null&&t!==null&&_s(t,r[1])?r[0]:(n.memoizedState=[e,t],e)}function of(e,t){var n=We();t=t===void 0?null:t;var r=n.memoizedState;return r!==null&&t!==null&&_s(t,r[1])?r[0]:(e=e(),n.memoizedState=[e,t],e)}function sf(e,t,n){return bt&21?(nt(n,t)||(n=fc(),X.lanes|=n,en|=n,e.baseState=!0),t):(e.baseState&&(e.baseState=!1,xe=!0),e.memoizedState=n)}function qp(e,t){var n=V;V=n!==0&&4>n?n:4,e(!0);var r=ql.transition;ql.transition={};try{e(!1),t()}finally{V=n,ql.transition=r}}function uf(){return We().memoizedState}function Jp(e,t,n){var r=Ft(e);if(n={lane:r,action:n,hasEagerState:!1,eagerState:null,next:null},af(e))cf(t,n);else if(n=Qc(e,t,n,r),n!==null){var i=we();tt(n,e,r,i),ff(n,t,r)}}function bp(e,t,n){var r=Ft(e),i={lane:r,action:n,hasEagerState:!1,eagerState:null,next:null};if(af(e))cf(t,i);else{var l=e.alternate;if(e.lanes===0&&(l===null||l.lanes===0)&&(l=t.lastRenderedReducer,l!==null))try{var o=t.lastRenderedState,s=l(o,n);if(i.hasEagerState=!0,i.eagerState=s,nt(s,o)){var u=t.interleaved;u===null?(i.next=i,ws(t)):(i.next=u.next,u.next=i),t.interleaved=i;return}}catch{}finally{}n=Qc(e,t,i,r),n!==null&&(i=we(),tt(n,e,r,i),ff(n,t,r))}}function af(e){var t=e.alternate;return e===X||t!==null&&t===X}function cf(e,t){hr=Wi=!0;var n=e.pending;n===null?t.next=t:(t.next=n.next,n.next=t),e.pending=t}function ff(e,t,n){if(n&4194240){var r=t.lanes;r&=e.pendingLanes,n|=r,t.lanes=n,ls(e,n)}}var Ki={readContext:He,useCallback:pe,useContext:pe,useEffect:pe,useImperativeHandle:pe,useInsertionEffect:pe,useLayoutEffect:pe,useMemo:pe,useReducer:pe,useRef:pe,useState:pe,useDebugValue:pe,useDeferredValue:pe,useTransition:pe,useMutableSource:pe,useSyncExternalStore:pe,useId:pe,unstable_isNewReconciler:!1},em={readContext:He,useCallback:function(e,t){return ot().memoizedState=[e,t===void 0?null:t],e},useContext:He,useEffect:Sa,useImperativeHandle:function(e,t,n){return n=n!=null?n.concat([e]):null,Ei(4194308,4,nf.bind(null,t,e),n)},useLayoutEffect:function(e,t){return Ei(4194308,4,e,t)},useInsertionEffect:function(e,t){return Ei(4,2,e,t)},useMemo:function(e,t){var n=ot();return t=t===void 0?null:t,e=e(),n.memoizedState=[e,t],e},useReducer:function(e,t,n){var r=ot();return t=n!==void 0?n(t):t,r.memoizedState=r.baseState=t,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:e,lastRenderedState:t},r.queue=e,e=e.dispatch=Jp.bind(null,X,e),[r.memoizedState,e]},useRef:function(e){var t=ot();return e={current:e},t.memoizedState=e},useState:ka,useDebugValue:Ls,useDeferredValue:function(e){return ot().memoizedState=e},useTransition:function(){var e=ka(!1),t=e[0];return e=qp.bind(null,e[1]),ot().memoizedState=e,[t,e]},useMutableSource:function(){},useSyncExternalStore:function(e,t,n){var r=X,i=ot();if(Y){if(n===void 0)throw Error(w(407));n=n()}else{if(n=t(),oe===null)throw Error(w(349));bt&30||Gc(r,t,n)}i.memoizedState=n;var l={value:n,getSnapshot:t};return i.queue=l,Sa(Zc.bind(null,r,l,e),[e]),r.flags|=2048,jr(9,Xc.bind(null,r,l,n,t),void 0,null),n},useId:function(){var e=ot(),t=oe.identifierPrefix;if(Y){var n=ht,r=mt;n=(r&~(1<<32-et(r)-1)).toString(32)+n,t=":"+t+"R"+n,n=Mr++,0<n&&(t+="H"+n.toString(32)),t+=":"}else n=Zp++,t=":"+t+"r"+n.toString(32)+":";return e.memoizedState=t},unstable_isNewReconciler:!1},tm={readContext:He,useCallback:lf,useContext:He,useEffect:Ts,useImperativeHandle:rf,useInsertionEffect:ef,useLayoutEffect:tf,useMemo:of,useReducer:Jl,useRef:bc,useState:function(){return Jl(Rr)},useDebugValue:Ls,useDeferredValue:function(e){var t=We();return sf(t,re.memoizedState,e)},useTransition:function(){var e=Jl(Rr)[0],t=We().memoizedState;return[e,t]},useMutableSource:Kc,useSyncExternalStore:Yc,useId:uf,unstable_isNewReconciler:!1},nm={readContext:He,useCallback:lf,useContext:He,useEffect:Ts,useImperativeHandle:rf,useInsertionEffect:ef,useLayoutEffect:tf,useMemo:of,useReducer:bl,useRef:bc,useState:function(){return bl(Rr)},useDebugValue:Ls,useDeferredValue:function(e){var t=We();return re===null?t.memoizedState=e:sf(t,re.memoizedState,e)},useTransition:function(){var e=bl(Rr)[0],t=We().memoizedState;return[e,t]},useMutableSource:Kc,useSyncExternalStore:Yc,useId:uf,unstable_isNewReconciler:!1};function qe(e,t){if(e&&e.defaultProps){t=Z({},t),e=e.defaultProps;for(var n in e)t[n]===void 0&&(t[n]=e[n]);return t}return t}function Io(e,t,n,r){t=e.memoizedState,n=n(r,t),n=n==null?t:Z({},t,n),e.memoizedState=n,e.lanes===0&&(e.updateQueue.baseState=n)}var ll={isMounted:function(e){return(e=e._reactInternals)?rn(e)===e:!1},enqueueSetState:function(e,t,n){e=e._reactInternals;var r=we(),i=Ft(e),l=vt(r,i);l.payload=t,n!=null&&(l.callback=n),t=jt(e,l,i),t!==null&&(tt(t,e,i,r),Si(t,e,i))},enqueueReplaceState:function(e,t,n){e=e._reactInternals;var r=we(),i=Ft(e),l=vt(r,i);l.tag=1,l.payload=t,n!=null&&(l.callback=n),t=jt(e,l,i),t!==null&&(tt(t,e,i,r),Si(t,e,i))},enqueueForceUpdate:function(e,t){e=e._reactInternals;var n=we(),r=Ft(e),i=vt(n,r);i.tag=2,t!=null&&(i.callback=t),t=jt(e,i,r),t!==null&&(tt(t,e,r,n),Si(t,e,r))}};function xa(e,t,n,r,i,l,o){return e=e.stateNode,typeof e.shouldComponentUpdate=="function"?e.shouldComponentUpdate(r,l,o):t.prototype&&t.prototype.isPureReactComponent?!Nr(n,r)||!Nr(i,l):!0}function df(e,t,n){var r=!1,i=Ut,l=t.contextType;return typeof l=="object"&&l!==null?l=He(l):(i=_e(t)?qt:ve.current,r=t.contextTypes,l=(r=r!=null)?Mn(e,i):Ut),t=new t(n,l),e.memoizedState=t.state!==null&&t.state!==void 0?t.state:null,t.updater=ll,e.stateNode=t,t._reactInternals=e,r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=i,e.__reactInternalMemoizedMaskedChildContext=l),t}function Ea(e,t,n,r){e=t.state,typeof t.componentWillReceiveProps=="function"&&t.componentWillReceiveProps(n,r),typeof t.UNSAFE_componentWillReceiveProps=="function"&&t.UNSAFE_componentWillReceiveProps(n,r),t.state!==e&&ll.enqueueReplaceState(t,t.state,null)}function Fo(e,t,n,r){var i=e.stateNode;i.props=n,i.state=e.memoizedState,i.refs={},ks(e);var l=t.contextType;typeof l=="object"&&l!==null?i.context=He(l):(l=_e(t)?qt:ve.current,i.context=Mn(e,l)),i.state=e.memoizedState,l=t.getDerivedStateFromProps,typeof l=="function"&&(Io(e,t,l,n),i.state=e.memoizedState),typeof t.getDerivedStateFromProps=="function"||typeof i.getSnapshotBeforeUpdate=="function"||typeof i.UNSAFE_componentWillMount!="function"&&typeof i.componentWillMount!="function"||(t=i.state,typeof i.componentWillMount=="function"&&i.componentWillMount(),typeof i.UNSAFE_componentWillMount=="function"&&i.UNSAFE_componentWillMount(),t!==i.state&&ll.enqueueReplaceState(i,i.state,null),Qi(e,n,i,r),i.state=e.memoizedState),typeof i.componentDidMount=="function"&&(e.flags|=4194308)}function Fn(e,t){try{var n="",r=t;do n+=Md(r),r=r.return;while(r);var i=n}catch(l){i=`
Error generating stack: `+l.message+`
`+l.stack}return{value:e,source:t,stack:i,digest:null}}function eo(e,t,n){return{value:e,source:null,stack:n??null,digest:t??null}}function Do(e,t){try{console.error(t.value)}catch(n){setTimeout(function(){throw n})}}var rm=typeof WeakMap=="function"?WeakMap:Map;function pf(e,t,n){n=vt(-1,n),n.tag=3,n.payload={element:null};var r=t.value;return n.callback=function(){Gi||(Gi=!0,Yo=r),Do(e,t)},n}function mf(e,t,n){n=vt(-1,n),n.tag=3;var r=e.type.getDerivedStateFromError;if(typeof r=="function"){var i=t.value;n.payload=function(){return r(i)},n.callback=function(){Do(e,t)}}var l=e.stateNode;return l!==null&&typeof l.componentDidCatch=="function"&&(n.callback=function(){Do(e,t),typeof r!="function"&&(It===null?It=new Set([this]):It.add(this));var o=t.stack;this.componentDidCatch(t.value,{componentStack:o!==null?o:""})}),n}function _a(e,t,n){var r=e.pingCache;if(r===null){r=e.pingCache=new rm;var i=new Set;r.set(t,i)}else i=r.get(t),i===void 0&&(i=new Set,r.set(t,i));i.has(n)||(i.add(n),e=gm.bind(null,e,t,n),t.then(e,e))}function Ca(e){do{var t;if((t=e.tag===13)&&(t=e.memoizedState,t=t!==null?t.dehydrated!==null:!0),t)return e;e=e.return}while(e!==null);return null}function Na(e,t,n,r,i){return e.mode&1?(e.flags|=65536,e.lanes=i,e):(e===t?e.flags|=65536:(e.flags|=128,n.flags|=131072,n.flags&=-52805,n.tag===1&&(n.alternate===null?n.tag=17:(t=vt(-1,1),t.tag=2,jt(n,t,1))),n.lanes|=1),e)}var im=St.ReactCurrentOwner,xe=!1;function ye(e,t,n,r){t.child=e===null?Bc(t,null,n,r):jn(t,e.child,n,r)}function Ta(e,t,n,r,i){n=n.render;var l=t.ref;return Pn(t,i),r=Cs(e,t,n,r,l,i),n=Ns(),e!==null&&!xe?(t.updateQueue=e.updateQueue,t.flags&=-2053,e.lanes&=~i,kt(e,t,i)):(Y&&n&&ps(t),t.flags|=1,ye(e,t,r,i),t.child)}function La(e,t,n,r,i){if(e===null){var l=n.type;return typeof l=="function"&&!Fs(l)&&l.defaultProps===void 0&&n.compare===null&&n.defaultProps===void 0?(t.tag=15,t.type=l,hf(e,t,l,r,i)):(e=Ti(n.type,null,r,t,t.mode,i),e.ref=t.ref,e.return=t,t.child=e)}if(l=e.child,!(e.lanes&i)){var o=l.memoizedProps;if(n=n.compare,n=n!==null?n:Nr,n(o,r)&&e.ref===t.ref)return kt(e,t,i)}return t.flags|=1,e=Dt(l,r),e.ref=t.ref,e.return=t,t.child=e}function hf(e,t,n,r,i){if(e!==null){var l=e.memoizedProps;if(Nr(l,r)&&e.ref===t.ref)if(xe=!1,t.pendingProps=r=l,(e.lanes&i)!==0)e.flags&131072&&(xe=!0);else return t.lanes=e.lanes,kt(e,t,i)}return Ao(e,t,n,r,i)}function vf(e,t,n){var r=t.pendingProps,i=r.children,l=e!==null?e.memoizedState:null;if(r.mode==="hidden")if(!(t.mode&1))t.memoizedState={baseLanes:0,cachePool:null,transitions:null},H(_n,Oe),Oe|=n;else{if(!(n&1073741824))return e=l!==null?l.baseLanes|n:n,t.lanes=t.childLanes=1073741824,t.memoizedState={baseLanes:e,cachePool:null,transitions:null},t.updateQueue=null,H(_n,Oe),Oe|=e,null;t.memoizedState={baseLanes:0,cachePool:null,transitions:null},r=l!==null?l.baseLanes:n,H(_n,Oe),Oe|=r}else l!==null?(r=l.baseLanes|n,t.memoizedState=null):r=n,H(_n,Oe),Oe|=r;return ye(e,t,i,n),t.child}function gf(e,t){var n=t.ref;(e===null&&n!==null||e!==null&&e.ref!==n)&&(t.flags|=512,t.flags|=2097152)}function Ao(e,t,n,r,i){var l=_e(n)?qt:ve.current;return l=Mn(t,l),Pn(t,i),n=Cs(e,t,n,r,l,i),r=Ns(),e!==null&&!xe?(t.updateQueue=e.updateQueue,t.flags&=-2053,e.lanes&=~i,kt(e,t,i)):(Y&&r&&ps(t),t.flags|=1,ye(e,t,n,i),t.child)}function Pa(e,t,n,r,i){if(_e(n)){var l=!0;Ai(t)}else l=!1;if(Pn(t,i),t.stateNode===null)_i(e,t),df(t,n,r),Fo(t,n,r,i),r=!0;else if(e===null){var o=t.stateNode,s=t.memoizedProps;o.props=s;var u=o.context,f=n.contextType;typeof f=="object"&&f!==null?f=He(f):(f=_e(n)?qt:ve.current,f=Mn(t,f));var g=n.getDerivedStateFromProps,v=typeof g=="function"||typeof o.getSnapshotBeforeUpdate=="function";v||typeof o.UNSAFE_componentWillReceiveProps!="function"&&typeof o.componentWillReceiveProps!="function"||(s!==r||u!==f)&&Ea(t,o,r,f),Ct=!1;var h=t.memoizedState;o.state=h,Qi(t,r,o,i),u=t.memoizedState,s!==r||h!==u||Ee.current||Ct?(typeof g=="function"&&(Io(t,n,g,r),u=t.memoizedState),(s=Ct||xa(t,n,s,r,h,u,f))?(v||typeof o.UNSAFE_componentWillMount!="function"&&typeof o.componentWillMount!="function"||(typeof o.componentWillMount=="function"&&o.componentWillMount(),typeof o.UNSAFE_componentWillMount=="function"&&o.UNSAFE_componentWillMount()),typeof o.componentDidMount=="function"&&(t.flags|=4194308)):(typeof o.componentDidMount=="function"&&(t.flags|=4194308),t.memoizedProps=r,t.memoizedState=u),o.props=r,o.state=u,o.context=f,r=s):(typeof o.componentDidMount=="function"&&(t.flags|=4194308),r=!1)}else{o=t.stateNode,Hc(e,t),s=t.memoizedProps,f=t.type===t.elementType?s:qe(t.type,s),o.props=f,v=t.pendingProps,h=o.context,u=n.contextType,typeof u=="object"&&u!==null?u=He(u):(u=_e(n)?qt:ve.current,u=Mn(t,u));var k=n.getDerivedStateFromProps;(g=typeof k=="function"||typeof o.getSnapshotBeforeUpdate=="function")||typeof o.UNSAFE_componentWillReceiveProps!="function"&&typeof o.componentWillReceiveProps!="function"||(s!==v||h!==u)&&Ea(t,o,r,u),Ct=!1,h=t.memoizedState,o.state=h,Qi(t,r,o,i);var E=t.memoizedState;s!==v||h!==E||Ee.current||Ct?(typeof k=="function"&&(Io(t,n,k,r),E=t.memoizedState),(f=Ct||xa(t,n,f,r,h,E,u)||!1)?(g||typeof o.UNSAFE_componentWillUpdate!="function"&&typeof o.componentWillUpdate!="function"||(typeof o.componentWillUpdate=="function"&&o.componentWillUpdate(r,E,u),typeof o.UNSAFE_componentWillUpdate=="function"&&o.UNSAFE_componentWillUpdate(r,E,u)),typeof o.componentDidUpdate=="function"&&(t.flags|=4),typeof o.getSnapshotBeforeUpdate=="function"&&(t.flags|=1024)):(typeof o.componentDidUpdate!="function"||s===e.memoizedProps&&h===e.memoizedState||(t.flags|=4),typeof o.getSnapshotBeforeUpdate!="function"||s===e.memoizedProps&&h===e.memoizedState||(t.flags|=1024),t.memoizedProps=r,t.memoizedState=E),o.props=r,o.state=E,o.context=u,r=f):(typeof o.componentDidUpdate!="function"||s===e.memoizedProps&&h===e.memoizedState||(t.flags|=4),typeof o.getSnapshotBeforeUpdate!="function"||s===e.memoizedProps&&h===e.memoizedState||(t.flags|=1024),r=!1)}return Uo(e,t,n,r,l,i)}function Uo(e,t,n,r,i,l){gf(e,t);var o=(t.flags&128)!==0;if(!r&&!o)return i&&ma(t,n,!1),kt(e,t,l);r=t.stateNode,im.current=t;var s=o&&typeof n.getDerivedStateFromError!="function"?null:r.render();return t.flags|=1,e!==null&&o?(t.child=jn(t,e.child,null,l),t.child=jn(t,null,s,l)):ye(e,t,s,l),t.memoizedState=r.state,i&&ma(t,n,!0),t.child}function yf(e){var t=e.stateNode;t.pendingContext?pa(e,t.pendingContext,t.pendingContext!==t.context):t.context&&pa(e,t.context,!1),Ss(e,t.containerInfo)}function za(e,t,n,r,i){return Rn(),hs(i),t.flags|=256,ye(e,t,n,r),t.child}var $o={dehydrated:null,treeContext:null,retryLane:0};function Vo(e){return{baseLanes:e,cachePool:null,transitions:null}}function wf(e,t,n){var r=t.pendingProps,i=G.current,l=!1,o=(t.flags&128)!==0,s;if((s=o)||(s=e!==null&&e.memoizedState===null?!1:(i&2)!==0),s?(l=!0,t.flags&=-129):(e===null||e.memoizedState!==null)&&(i|=1),H(G,i&1),e===null)return Ro(t),e=t.memoizedState,e!==null&&(e=e.dehydrated,e!==null)?(t.mode&1?e.data==="$!"?t.lanes=8:t.lanes=1073741824:t.lanes=1,null):(o=r.children,e=r.fallback,l?(r=t.mode,l=t.child,o={mode:"hidden",children:o},!(r&1)&&l!==null?(l.childLanes=0,l.pendingProps=o):l=ul(o,r,0,null),e=Zt(e,r,n,null),l.return=t,e.return=t,l.sibling=e,t.child=l,t.child.memoizedState=Vo(n),t.memoizedState=$o,e):Ps(t,o));if(i=e.memoizedState,i!==null&&(s=i.dehydrated,s!==null))return lm(e,t,o,r,s,i,n);if(l){l=r.fallback,o=t.mode,i=e.child,s=i.sibling;var u={mode:"hidden",children:r.children};return!(o&1)&&t.child!==i?(r=t.child,r.childLanes=0,r.pendingProps=u,t.deletions=null):(r=Dt(i,u),r.subtreeFlags=i.subtreeFlags&14680064),s!==null?l=Dt(s,l):(l=Zt(l,o,n,null),l.flags|=2),l.return=t,r.return=t,r.sibling=l,t.child=r,r=l,l=t.child,o=e.child.memoizedState,o=o===null?Vo(n):{baseLanes:o.baseLanes|n,cachePool:null,transitions:o.transitions},l.memoizedState=o,l.childLanes=e.childLanes&~n,t.memoizedState=$o,r}return l=e.child,e=l.sibling,r=Dt(l,{mode:"visible",children:r.children}),!(t.mode&1)&&(r.lanes=n),r.return=t,r.sibling=null,e!==null&&(n=t.deletions,n===null?(t.deletions=[e],t.flags|=16):n.push(e)),t.child=r,t.memoizedState=null,r}function Ps(e,t){return t=ul({mode:"visible",children:t},e.mode,0,null),t.return=e,e.child=t}function hi(e,t,n,r){return r!==null&&hs(r),jn(t,e.child,null,n),e=Ps(t,t.pendingProps.children),e.flags|=2,t.memoizedState=null,e}function lm(e,t,n,r,i,l,o){if(n)return t.flags&256?(t.flags&=-257,r=eo(Error(w(422))),hi(e,t,o,r)):t.memoizedState!==null?(t.child=e.child,t.flags|=128,null):(l=r.fallback,i=t.mode,r=ul({mode:"visible",children:r.children},i,0,null),l=Zt(l,i,o,null),l.flags|=2,r.return=t,l.return=t,r.sibling=l,t.child=r,t.mode&1&&jn(t,e.child,null,o),t.child.memoizedState=Vo(o),t.memoizedState=$o,l);if(!(t.mode&1))return hi(e,t,o,null);if(i.data==="$!"){if(r=i.nextSibling&&i.nextSibling.dataset,r)var s=r.dgst;return r=s,l=Error(w(419)),r=eo(l,r,void 0),hi(e,t,o,r)}if(s=(o&e.childLanes)!==0,xe||s){if(r=oe,r!==null){switch(o&-o){case 4:i=2;break;case 16:i=8;break;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:i=32;break;case 536870912:i=268435456;break;default:i=0}i=i&(r.suspendedLanes|o)?0:i,i!==0&&i!==l.retryLane&&(l.retryLane=i,wt(e,i),tt(r,e,i,-1))}return Is(),r=eo(Error(w(421))),hi(e,t,o,r)}return i.data==="$?"?(t.flags|=128,t.child=e.child,t=ym.bind(null,e),i._reactRetry=t,null):(e=l.treeContext,Me=Rt(i.nextSibling),Re=t,Y=!0,be=null,e!==null&&($e[Ve++]=mt,$e[Ve++]=ht,$e[Ve++]=Jt,mt=e.id,ht=e.overflow,Jt=t),t=Ps(t,r.children),t.flags|=4096,t)}function Oa(e,t,n){e.lanes|=t;var r=e.alternate;r!==null&&(r.lanes|=t),jo(e.return,t,n)}function to(e,t,n,r,i){var l=e.memoizedState;l===null?e.memoizedState={isBackwards:t,rendering:null,renderingStartTime:0,last:r,tail:n,tailMode:i}:(l.isBackwards=t,l.rendering=null,l.renderingStartTime=0,l.last=r,l.tail=n,l.tailMode=i)}function kf(e,t,n){var r=t.pendingProps,i=r.revealOrder,l=r.tail;if(ye(e,t,r.children,n),r=G.current,r&2)r=r&1|2,t.flags|=128;else{if(e!==null&&e.flags&128)e:for(e=t.child;e!==null;){if(e.tag===13)e.memoizedState!==null&&Oa(e,n,t);else if(e.tag===19)Oa(e,n,t);else if(e.child!==null){e.child.return=e,e=e.child;continue}if(e===t)break e;for(;e.sibling===null;){if(e.return===null||e.return===t)break e;e=e.return}e.sibling.return=e.return,e=e.sibling}r&=1}if(H(G,r),!(t.mode&1))t.memoizedState=null;else switch(i){case"forwards":for(n=t.child,i=null;n!==null;)e=n.alternate,e!==null&&Hi(e)===null&&(i=n),n=n.sibling;n=i,n===null?(i=t.child,t.child=null):(i=n.sibling,n.sibling=null),to(t,!1,i,n,l);break;case"backwards":for(n=null,i=t.child,t.child=null;i!==null;){if(e=i.alternate,e!==null&&Hi(e)===null){t.child=i;break}e=i.sibling,i.sibling=n,n=i,i=e}to(t,!0,n,null,l);break;case"together":to(t,!1,null,null,void 0);break;default:t.memoizedState=null}return t.child}function _i(e,t){!(t.mode&1)&&e!==null&&(e.alternate=null,t.alternate=null,t.flags|=2)}function kt(e,t,n){if(e!==null&&(t.dependencies=e.dependencies),en|=t.lanes,!(n&t.childLanes))return null;if(e!==null&&t.child!==e.child)throw Error(w(153));if(t.child!==null){for(e=t.child,n=Dt(e,e.pendingProps),t.child=n,n.return=t;e.sibling!==null;)e=e.sibling,n=n.sibling=Dt(e,e.pendingProps),n.return=t;n.sibling=null}return t.child}function om(e,t,n){switch(t.tag){case 3:yf(t),Rn();break;case 5:Wc(t);break;case 1:_e(t.type)&&Ai(t);break;case 4:Ss(t,t.stateNode.containerInfo);break;case 10:var r=t.type._context,i=t.memoizedProps.value;H(Vi,r._currentValue),r._currentValue=i;break;case 13:if(r=t.memoizedState,r!==null)return r.dehydrated!==null?(H(G,G.current&1),t.flags|=128,null):n&t.child.childLanes?wf(e,t,n):(H(G,G.current&1),e=kt(e,t,n),e!==null?e.sibling:null);H(G,G.current&1);break;case 19:if(r=(n&t.childLanes)!==0,e.flags&128){if(r)return kf(e,t,n);t.flags|=128}if(i=t.memoizedState,i!==null&&(i.rendering=null,i.tail=null,i.lastEffect=null),H(G,G.current),r)break;return null;case 22:case 23:return t.lanes=0,vf(e,t,n)}return kt(e,t,n)}var Sf,Bo,xf,Ef;Sf=function(e,t){for(var n=t.child;n!==null;){if(n.tag===5||n.tag===6)e.appendChild(n.stateNode);else if(n.tag!==4&&n.child!==null){n.child.return=n,n=n.child;continue}if(n===t)break;for(;n.sibling===null;){if(n.return===null||n.return===t)return;n=n.return}n.sibling.return=n.return,n=n.sibling}};Bo=function(){};xf=function(e,t,n,r){var i=e.memoizedProps;if(i!==r){e=t.stateNode,Gt(at.current);var l=null;switch(n){case"input":i=ao(e,i),r=ao(e,r),l=[];break;case"select":i=Z({},i,{value:void 0}),r=Z({},r,{value:void 0}),l=[];break;case"textarea":i=po(e,i),r=po(e,r),l=[];break;default:typeof i.onClick!="function"&&typeof r.onClick=="function"&&(e.onclick=Fi)}ho(n,r);var o;n=null;for(f in i)if(!r.hasOwnProperty(f)&&i.hasOwnProperty(f)&&i[f]!=null)if(f==="style"){var s=i[f];for(o in s)s.hasOwnProperty(o)&&(n||(n={}),n[o]="")}else f!=="dangerouslySetInnerHTML"&&f!=="children"&&f!=="suppressContentEditableWarning"&&f!=="suppressHydrationWarning"&&f!=="autoFocus"&&(wr.hasOwnProperty(f)?l||(l=[]):(l=l||[]).push(f,null));for(f in r){var u=r[f];if(s=i!=null?i[f]:void 0,r.hasOwnProperty(f)&&u!==s&&(u!=null||s!=null))if(f==="style")if(s){for(o in s)!s.hasOwnProperty(o)||u&&u.hasOwnProperty(o)||(n||(n={}),n[o]="");for(o in u)u.hasOwnProperty(o)&&s[o]!==u[o]&&(n||(n={}),n[o]=u[o])}else n||(l||(l=[]),l.push(f,n)),n=u;else f==="dangerouslySetInnerHTML"?(u=u?u.__html:void 0,s=s?s.__html:void 0,u!=null&&s!==u&&(l=l||[]).push(f,u)):f==="children"?typeof u!="string"&&typeof u!="number"||(l=l||[]).push(f,""+u):f!=="suppressContentEditableWarning"&&f!=="suppressHydrationWarning"&&(wr.hasOwnProperty(f)?(u!=null&&f==="onScroll"&&W("scroll",e),l||s===u||(l=[])):(l=l||[]).push(f,u))}n&&(l=l||[]).push("style",n);var f=l;(t.updateQueue=f)&&(t.flags|=4)}};Ef=function(e,t,n,r){n!==r&&(t.flags|=4)};function rr(e,t){if(!Y)switch(e.tailMode){case"hidden":t=e.tail;for(var n=null;t!==null;)t.alternate!==null&&(n=t),t=t.sibling;n===null?e.tail=null:n.sibling=null;break;case"collapsed":n=e.tail;for(var r=null;n!==null;)n.alternate!==null&&(r=n),n=n.sibling;r===null?t||e.tail===null?e.tail=null:e.tail.sibling=null:r.sibling=null}}function me(e){var t=e.alternate!==null&&e.alternate.child===e.child,n=0,r=0;if(t)for(var i=e.child;i!==null;)n|=i.lanes|i.childLanes,r|=i.subtreeFlags&14680064,r|=i.flags&14680064,i.return=e,i=i.sibling;else for(i=e.child;i!==null;)n|=i.lanes|i.childLanes,r|=i.subtreeFlags,r|=i.flags,i.return=e,i=i.sibling;return e.subtreeFlags|=r,e.childLanes=n,t}function sm(e,t,n){var r=t.pendingProps;switch(ms(t),t.tag){case 2:case 16:case 15:case 0:case 11:case 7:case 8:case 12:case 9:case 14:return me(t),null;case 1:return _e(t.type)&&Di(),me(t),null;case 3:return r=t.stateNode,In(),K(Ee),K(ve),Es(),r.pendingContext&&(r.context=r.pendingContext,r.pendingContext=null),(e===null||e.child===null)&&(pi(t)?t.flags|=4:e===null||e.memoizedState.isDehydrated&&!(t.flags&256)||(t.flags|=1024,be!==null&&(Zo(be),be=null))),Bo(e,t),me(t),null;case 5:xs(t);var i=Gt(Or.current);if(n=t.type,e!==null&&t.stateNode!=null)xf(e,t,n,r,i),e.ref!==t.ref&&(t.flags|=512,t.flags|=2097152);else{if(!r){if(t.stateNode===null)throw Error(w(166));return me(t),null}if(e=Gt(at.current),pi(t)){r=t.stateNode,n=t.type;var l=t.memoizedProps;switch(r[st]=t,r[Pr]=l,e=(t.mode&1)!==0,n){case"dialog":W("cancel",r),W("close",r);break;case"iframe":case"object":case"embed":W("load",r);break;case"video":case"audio":for(i=0;i<ar.length;i++)W(ar[i],r);break;case"source":W("error",r);break;case"img":case"image":case"link":W("error",r),W("load",r);break;case"details":W("toggle",r);break;case"input":Uu(r,l),W("invalid",r);break;case"select":r._wrapperState={wasMultiple:!!l.multiple},W("invalid",r);break;case"textarea":Vu(r,l),W("invalid",r)}ho(n,l),i=null;for(var o in l)if(l.hasOwnProperty(o)){var s=l[o];o==="children"?typeof s=="string"?r.textContent!==s&&(l.suppressHydrationWarning!==!0&&di(r.textContent,s,e),i=["children",s]):typeof s=="number"&&r.textContent!==""+s&&(l.suppressHydrationWarning!==!0&&di(r.textContent,s,e),i=["children",""+s]):wr.hasOwnProperty(o)&&s!=null&&o==="onScroll"&&W("scroll",r)}switch(n){case"input":ei(r),$u(r,l,!0);break;case"textarea":ei(r),Bu(r);break;case"select":case"option":break;default:typeof l.onClick=="function"&&(r.onclick=Fi)}r=i,t.updateQueue=r,r!==null&&(t.flags|=4)}else{o=i.nodeType===9?i:i.ownerDocument,e==="http://www.w3.org/1999/xhtml"&&(e=Za(n)),e==="http://www.w3.org/1999/xhtml"?n==="script"?(e=o.createElement("div"),e.innerHTML="<script><\/script>",e=e.removeChild(e.firstChild)):typeof r.is=="string"?e=o.createElement(n,{is:r.is}):(e=o.createElement(n),n==="select"&&(o=e,r.multiple?o.multiple=!0:r.size&&(o.size=r.size))):e=o.createElementNS(e,n),e[st]=t,e[Pr]=r,Sf(e,t,!1,!1),t.stateNode=e;e:{switch(o=vo(n,r),n){case"dialog":W("cancel",e),W("close",e),i=r;break;case"iframe":case"object":case"embed":W("load",e),i=r;break;case"video":case"audio":for(i=0;i<ar.length;i++)W(ar[i],e);i=r;break;case"source":W("error",e),i=r;break;case"img":case"image":case"link":W("error",e),W("load",e),i=r;break;case"details":W("toggle",e),i=r;break;case"input":Uu(e,r),i=ao(e,r),W("invalid",e);break;case"option":i=r;break;case"select":e._wrapperState={wasMultiple:!!r.multiple},i=Z({},r,{value:void 0}),W("invalid",e);break;case"textarea":Vu(e,r),i=po(e,r),W("invalid",e);break;default:i=r}ho(n,i),s=i;for(l in s)if(s.hasOwnProperty(l)){var u=s[l];l==="style"?ba(e,u):l==="dangerouslySetInnerHTML"?(u=u?u.__html:void 0,u!=null&&qa(e,u)):l==="children"?typeof u=="string"?(n!=="textarea"||u!=="")&&kr(e,u):typeof u=="number"&&kr(e,""+u):l!=="suppressContentEditableWarning"&&l!=="suppressHydrationWarning"&&l!=="autoFocus"&&(wr.hasOwnProperty(l)?u!=null&&l==="onScroll"&&W("scroll",e):u!=null&&bo(e,l,u,o))}switch(n){case"input":ei(e),$u(e,r,!1);break;case"textarea":ei(e),Bu(e);break;case"option":r.value!=null&&e.setAttribute("value",""+At(r.value));break;case"select":e.multiple=!!r.multiple,l=r.value,l!=null?Cn(e,!!r.multiple,l,!1):r.defaultValue!=null&&Cn(e,!!r.multiple,r.defaultValue,!0);break;default:typeof i.onClick=="function"&&(e.onclick=Fi)}switch(n){case"button":case"input":case"select":case"textarea":r=!!r.autoFocus;break e;case"img":r=!0;break e;default:r=!1}}r&&(t.flags|=4)}t.ref!==null&&(t.flags|=512,t.flags|=2097152)}return me(t),null;case 6:if(e&&t.stateNode!=null)Ef(e,t,e.memoizedProps,r);else{if(typeof r!="string"&&t.stateNode===null)throw Error(w(166));if(n=Gt(Or.current),Gt(at.current),pi(t)){if(r=t.stateNode,n=t.memoizedProps,r[st]=t,(l=r.nodeValue!==n)&&(e=Re,e!==null))switch(e.tag){case 3:di(r.nodeValue,n,(e.mode&1)!==0);break;case 5:e.memoizedProps.suppressHydrationWarning!==!0&&di(r.nodeValue,n,(e.mode&1)!==0)}l&&(t.flags|=4)}else r=(n.nodeType===9?n:n.ownerDocument).createTextNode(r),r[st]=t,t.stateNode=r}return me(t),null;case 13:if(K(G),r=t.memoizedState,e===null||e.memoizedState!==null&&e.memoizedState.dehydrated!==null){if(Y&&Me!==null&&t.mode&1&&!(t.flags&128))$c(),Rn(),t.flags|=98560,l=!1;else if(l=pi(t),r!==null&&r.dehydrated!==null){if(e===null){if(!l)throw Error(w(318));if(l=t.memoizedState,l=l!==null?l.dehydrated:null,!l)throw Error(w(317));l[st]=t}else Rn(),!(t.flags&128)&&(t.memoizedState=null),t.flags|=4;me(t),l=!1}else be!==null&&(Zo(be),be=null),l=!0;if(!l)return t.flags&65536?t:null}return t.flags&128?(t.lanes=n,t):(r=r!==null,r!==(e!==null&&e.memoizedState!==null)&&r&&(t.child.flags|=8192,t.mode&1&&(e===null||G.current&1?ie===0&&(ie=3):Is())),t.updateQueue!==null&&(t.flags|=4),me(t),null);case 4:return In(),Bo(e,t),e===null&&Tr(t.stateNode.containerInfo),me(t),null;case 10:return ys(t.type._context),me(t),null;case 17:return _e(t.type)&&Di(),me(t),null;case 19:if(K(G),l=t.memoizedState,l===null)return me(t),null;if(r=(t.flags&128)!==0,o=l.rendering,o===null)if(r)rr(l,!1);else{if(ie!==0||e!==null&&e.flags&128)for(e=t.child;e!==null;){if(o=Hi(e),o!==null){for(t.flags|=128,rr(l,!1),r=o.updateQueue,r!==null&&(t.updateQueue=r,t.flags|=4),t.subtreeFlags=0,r=n,n=t.child;n!==null;)l=n,e=r,l.flags&=14680066,o=l.alternate,o===null?(l.childLanes=0,l.lanes=e,l.child=null,l.subtreeFlags=0,l.memoizedProps=null,l.memoizedState=null,l.updateQueue=null,l.dependencies=null,l.stateNode=null):(l.childLanes=o.childLanes,l.lanes=o.lanes,l.child=o.child,l.subtreeFlags=0,l.deletions=null,l.memoizedProps=o.memoizedProps,l.memoizedState=o.memoizedState,l.updateQueue=o.updateQueue,l.type=o.type,e=o.dependencies,l.dependencies=e===null?null:{lanes:e.lanes,firstContext:e.firstContext}),n=n.sibling;return H(G,G.current&1|2),t.child}e=e.sibling}l.tail!==null&&J()>Dn&&(t.flags|=128,r=!0,rr(l,!1),t.lanes=4194304)}else{if(!r)if(e=Hi(o),e!==null){if(t.flags|=128,r=!0,n=e.updateQueue,n!==null&&(t.updateQueue=n,t.flags|=4),rr(l,!0),l.tail===null&&l.tailMode==="hidden"&&!o.alternate&&!Y)return me(t),null}else 2*J()-l.renderingStartTime>Dn&&n!==1073741824&&(t.flags|=128,r=!0,rr(l,!1),t.lanes=4194304);l.isBackwards?(o.sibling=t.child,t.child=o):(n=l.last,n!==null?n.sibling=o:t.child=o,l.last=o)}return l.tail!==null?(t=l.tail,l.rendering=t,l.tail=t.sibling,l.renderingStartTime=J(),t.sibling=null,n=G.current,H(G,r?n&1|2:n&1),t):(me(t),null);case 22:case 23:return js(),r=t.memoizedState!==null,e!==null&&e.memoizedState!==null!==r&&(t.flags|=8192),r&&t.mode&1?Oe&1073741824&&(me(t),t.subtreeFlags&6&&(t.flags|=8192)):me(t),null;case 24:return null;case 25:return null}throw Error(w(156,t.tag))}function um(e,t){switch(ms(t),t.tag){case 1:return _e(t.type)&&Di(),e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 3:return In(),K(Ee),K(ve),Es(),e=t.flags,e&65536&&!(e&128)?(t.flags=e&-65537|128,t):null;case 5:return xs(t),null;case 13:if(K(G),e=t.memoizedState,e!==null&&e.dehydrated!==null){if(t.alternate===null)throw Error(w(340));Rn()}return e=t.flags,e&65536?(t.flags=e&-65537|128,t):null;case 19:return K(G),null;case 4:return In(),null;case 10:return ys(t.type._context),null;case 22:case 23:return js(),null;case 24:return null;default:return null}}var vi=!1,he=!1,am=typeof WeakSet=="function"?WeakSet:Set,C=null;function En(e,t){var n=e.ref;if(n!==null)if(typeof n=="function")try{n(null)}catch(r){q(e,t,r)}else n.current=null}function Qo(e,t,n){try{n()}catch(r){q(e,t,r)}}var Ma=!1;function cm(e,t){if(No=Ri,e=Tc(),ds(e)){if("selectionStart"in e)var n={start:e.selectionStart,end:e.selectionEnd};else e:{n=(n=e.ownerDocument)&&n.defaultView||window;var r=n.getSelection&&n.getSelection();if(r&&r.rangeCount!==0){n=r.anchorNode;var i=r.anchorOffset,l=r.focusNode;r=r.focusOffset;try{n.nodeType,l.nodeType}catch{n=null;break e}var o=0,s=-1,u=-1,f=0,g=0,v=e,h=null;t:for(;;){for(var k;v!==n||i!==0&&v.nodeType!==3||(s=o+i),v!==l||r!==0&&v.nodeType!==3||(u=o+r),v.nodeType===3&&(o+=v.nodeValue.length),(k=v.firstChild)!==null;)h=v,v=k;for(;;){if(v===e)break t;if(h===n&&++f===i&&(s=o),h===l&&++g===r&&(u=o),(k=v.nextSibling)!==null)break;v=h,h=v.parentNode}v=k}n=s===-1||u===-1?null:{start:s,end:u}}else n=null}n=n||{start:0,end:0}}else n=null;for(To={focusedElem:e,selectionRange:n},Ri=!1,C=t;C!==null;)if(t=C,e=t.child,(t.subtreeFlags&1028)!==0&&e!==null)e.return=t,C=e;else for(;C!==null;){t=C;try{var E=t.alternate;if(t.flags&1024)switch(t.tag){case 0:case 11:case 15:break;case 1:if(E!==null){var S=E.memoizedProps,M=E.memoizedState,d=t.stateNode,a=d.getSnapshotBeforeUpdate(t.elementType===t.type?S:qe(t.type,S),M);d.__reactInternalSnapshotBeforeUpdate=a}break;case 3:var p=t.stateNode.containerInfo;p.nodeType===1?p.textContent="":p.nodeType===9&&p.documentElement&&p.removeChild(p.documentElement);break;case 5:case 6:case 4:case 17:break;default:throw Error(w(163))}}catch(y){q(t,t.return,y)}if(e=t.sibling,e!==null){e.return=t.return,C=e;break}C=t.return}return E=Ma,Ma=!1,E}function vr(e,t,n){var r=t.updateQueue;if(r=r!==null?r.lastEffect:null,r!==null){var i=r=r.next;do{if((i.tag&e)===e){var l=i.destroy;i.destroy=void 0,l!==void 0&&Qo(t,n,l)}i=i.next}while(i!==r)}}function ol(e,t){if(t=t.updateQueue,t=t!==null?t.lastEffect:null,t!==null){var n=t=t.next;do{if((n.tag&e)===e){var r=n.create;n.destroy=r()}n=n.next}while(n!==t)}}function Ho(e){var t=e.ref;if(t!==null){var n=e.stateNode;switch(e.tag){case 5:e=n;break;default:e=n}typeof t=="function"?t(e):t.current=e}}function _f(e){var t=e.alternate;t!==null&&(e.alternate=null,_f(t)),e.child=null,e.deletions=null,e.sibling=null,e.tag===5&&(t=e.stateNode,t!==null&&(delete t[st],delete t[Pr],delete t[zo],delete t[Kp],delete t[Yp])),e.stateNode=null,e.return=null,e.dependencies=null,e.memoizedProps=null,e.memoizedState=null,e.pendingProps=null,e.stateNode=null,e.updateQueue=null}function Cf(e){return e.tag===5||e.tag===3||e.tag===4}function Ra(e){e:for(;;){for(;e.sibling===null;){if(e.return===null||Cf(e.return))return null;e=e.return}for(e.sibling.return=e.return,e=e.sibling;e.tag!==5&&e.tag!==6&&e.tag!==18;){if(e.flags&2||e.child===null||e.tag===4)continue e;e.child.return=e,e=e.child}if(!(e.flags&2))return e.stateNode}}function Wo(e,t,n){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?n.nodeType===8?n.parentNode.insertBefore(e,t):n.insertBefore(e,t):(n.nodeType===8?(t=n.parentNode,t.insertBefore(e,n)):(t=n,t.appendChild(e)),n=n._reactRootContainer,n!=null||t.onclick!==null||(t.onclick=Fi));else if(r!==4&&(e=e.child,e!==null))for(Wo(e,t,n),e=e.sibling;e!==null;)Wo(e,t,n),e=e.sibling}function Ko(e,t,n){var r=e.tag;if(r===5||r===6)e=e.stateNode,t?n.insertBefore(e,t):n.appendChild(e);else if(r!==4&&(e=e.child,e!==null))for(Ko(e,t,n),e=e.sibling;e!==null;)Ko(e,t,n),e=e.sibling}var ae=null,Je=!1;function Et(e,t,n){for(n=n.child;n!==null;)Nf(e,t,n),n=n.sibling}function Nf(e,t,n){if(ut&&typeof ut.onCommitFiberUnmount=="function")try{ut.onCommitFiberUnmount(Ji,n)}catch{}switch(n.tag){case 5:he||En(n,t);case 6:var r=ae,i=Je;ae=null,Et(e,t,n),ae=r,Je=i,ae!==null&&(Je?(e=ae,n=n.stateNode,e.nodeType===8?e.parentNode.removeChild(n):e.removeChild(n)):ae.removeChild(n.stateNode));break;case 18:ae!==null&&(Je?(e=ae,n=n.stateNode,e.nodeType===8?Gl(e.parentNode,n):e.nodeType===1&&Gl(e,n),_r(e)):Gl(ae,n.stateNode));break;case 4:r=ae,i=Je,ae=n.stateNode.containerInfo,Je=!0,Et(e,t,n),ae=r,Je=i;break;case 0:case 11:case 14:case 15:if(!he&&(r=n.updateQueue,r!==null&&(r=r.lastEffect,r!==null))){i=r=r.next;do{var l=i,o=l.destroy;l=l.tag,o!==void 0&&(l&2||l&4)&&Qo(n,t,o),i=i.next}while(i!==r)}Et(e,t,n);break;case 1:if(!he&&(En(n,t),r=n.stateNode,typeof r.componentWillUnmount=="function"))try{r.props=n.memoizedProps,r.state=n.memoizedState,r.componentWillUnmount()}catch(s){q(n,t,s)}Et(e,t,n);break;case 21:Et(e,t,n);break;case 22:n.mode&1?(he=(r=he)||n.memoizedState!==null,Et(e,t,n),he=r):Et(e,t,n);break;default:Et(e,t,n)}}function ja(e){var t=e.updateQueue;if(t!==null){e.updateQueue=null;var n=e.stateNode;n===null&&(n=e.stateNode=new am),t.forEach(function(r){var i=wm.bind(null,e,r);n.has(r)||(n.add(r),r.then(i,i))})}}function Ze(e,t){var n=t.deletions;if(n!==null)for(var r=0;r<n.length;r++){var i=n[r];try{var l=e,o=t,s=o;e:for(;s!==null;){switch(s.tag){case 5:ae=s.stateNode,Je=!1;break e;case 3:ae=s.stateNode.containerInfo,Je=!0;break e;case 4:ae=s.stateNode.containerInfo,Je=!0;break e}s=s.return}if(ae===null)throw Error(w(160));Nf(l,o,i),ae=null,Je=!1;var u=i.alternate;u!==null&&(u.return=null),i.return=null}catch(f){q(i,t,f)}}if(t.subtreeFlags&12854)for(t=t.child;t!==null;)Tf(t,e),t=t.sibling}function Tf(e,t){var n=e.alternate,r=e.flags;switch(e.tag){case 0:case 11:case 14:case 15:if(Ze(t,e),lt(e),r&4){try{vr(3,e,e.return),ol(3,e)}catch(S){q(e,e.return,S)}try{vr(5,e,e.return)}catch(S){q(e,e.return,S)}}break;case 1:Ze(t,e),lt(e),r&512&&n!==null&&En(n,n.return);break;case 5:if(Ze(t,e),lt(e),r&512&&n!==null&&En(n,n.return),e.flags&32){var i=e.stateNode;try{kr(i,"")}catch(S){q(e,e.return,S)}}if(r&4&&(i=e.stateNode,i!=null)){var l=e.memoizedProps,o=n!==null?n.memoizedProps:l,s=e.type,u=e.updateQueue;if(e.updateQueue=null,u!==null)try{s==="input"&&l.type==="radio"&&l.name!=null&&Ga(i,l),vo(s,o);var f=vo(s,l);for(o=0;o<u.length;o+=2){var g=u[o],v=u[o+1];g==="style"?ba(i,v):g==="dangerouslySetInnerHTML"?qa(i,v):g==="children"?kr(i,v):bo(i,g,v,f)}switch(s){case"input":co(i,l);break;case"textarea":Xa(i,l);break;case"select":var h=i._wrapperState.wasMultiple;i._wrapperState.wasMultiple=!!l.multiple;var k=l.value;k!=null?Cn(i,!!l.multiple,k,!1):h!==!!l.multiple&&(l.defaultValue!=null?Cn(i,!!l.multiple,l.defaultValue,!0):Cn(i,!!l.multiple,l.multiple?[]:"",!1))}i[Pr]=l}catch(S){q(e,e.return,S)}}break;case 6:if(Ze(t,e),lt(e),r&4){if(e.stateNode===null)throw Error(w(162));i=e.stateNode,l=e.memoizedProps;try{i.nodeValue=l}catch(S){q(e,e.return,S)}}break;case 3:if(Ze(t,e),lt(e),r&4&&n!==null&&n.memoizedState.isDehydrated)try{_r(t.containerInfo)}catch(S){q(e,e.return,S)}break;case 4:Ze(t,e),lt(e);break;case 13:Ze(t,e),lt(e),i=e.child,i.flags&8192&&(l=i.memoizedState!==null,i.stateNode.isHidden=l,!l||i.alternate!==null&&i.alternate.memoizedState!==null||(Ms=J())),r&4&&ja(e);break;case 22:if(g=n!==null&&n.memoizedState!==null,e.mode&1?(he=(f=he)||g,Ze(t,e),he=f):Ze(t,e),lt(e),r&8192){if(f=e.memoizedState!==null,(e.stateNode.isHidden=f)&&!g&&e.mode&1)for(C=e,g=e.child;g!==null;){for(v=C=g;C!==null;){switch(h=C,k=h.child,h.tag){case 0:case 11:case 14:case 15:vr(4,h,h.return);break;case 1:En(h,h.return);var E=h.stateNode;if(typeof E.componentWillUnmount=="function"){r=h,n=h.return;try{t=r,E.props=t.memoizedProps,E.state=t.memoizedState,E.componentWillUnmount()}catch(S){q(r,n,S)}}break;case 5:En(h,h.return);break;case 22:if(h.memoizedState!==null){Fa(v);continue}}k!==null?(k.return=h,C=k):Fa(v)}g=g.sibling}e:for(g=null,v=e;;){if(v.tag===5){if(g===null){g=v;try{i=v.stateNode,f?(l=i.style,typeof l.setProperty=="function"?l.setProperty("display","none","important"):l.display="none"):(s=v.stateNode,u=v.memoizedProps.style,o=u!=null&&u.hasOwnProperty("display")?u.display:null,s.style.display=Ja("display",o))}catch(S){q(e,e.return,S)}}}else if(v.tag===6){if(g===null)try{v.stateNode.nodeValue=f?"":v.memoizedProps}catch(S){q(e,e.return,S)}}else if((v.tag!==22&&v.tag!==23||v.memoizedState===null||v===e)&&v.child!==null){v.child.return=v,v=v.child;continue}if(v===e)break e;for(;v.sibling===null;){if(v.return===null||v.return===e)break e;g===v&&(g=null),v=v.return}g===v&&(g=null),v.sibling.return=v.return,v=v.sibling}}break;case 19:Ze(t,e),lt(e),r&4&&ja(e);break;case 21:break;default:Ze(t,e),lt(e)}}function lt(e){var t=e.flags;if(t&2){try{e:{for(var n=e.return;n!==null;){if(Cf(n)){var r=n;break e}n=n.return}throw Error(w(160))}switch(r.tag){case 5:var i=r.stateNode;r.flags&32&&(kr(i,""),r.flags&=-33);var l=Ra(e);Ko(e,l,i);break;case 3:case 4:var o=r.stateNode.containerInfo,s=Ra(e);Wo(e,s,o);break;default:throw Error(w(161))}}catch(u){q(e,e.return,u)}e.flags&=-3}t&4096&&(e.flags&=-4097)}function fm(e,t,n){C=e,Lf(e,t,n)}function Lf(e,t,n){for(var r=(e.mode&1)!==0;C!==null;){var i=C,l=i.child;if(i.tag===22&&r){var o=i.memoizedState!==null||vi;if(!o){var s=i.alternate,u=s!==null&&s.memoizedState!==null||he;s=vi;var f=he;if(vi=o,(he=u)&&!f)for(C=i;C!==null;)o=C,u=o.child,o.tag===22&&o.memoizedState!==null?Da(i):u!==null?(u.return=o,C=u):Da(i);for(;l!==null;)C=l,Lf(l,t,n),l=l.sibling;C=i,vi=s,he=f}Ia(e,t,n)}else i.subtreeFlags&8772&&l!==null?(l.return=i,C=l):Ia(e,t,n)}}function Ia(e){for(;C!==null;){var t=C;if(t.flags&8772){var n=t.alternate;try{if(t.flags&8772)switch(t.tag){case 0:case 11:case 15:he||ol(5,t);break;case 1:var r=t.stateNode;if(t.flags&4&&!he)if(n===null)r.componentDidMount();else{var i=t.elementType===t.type?n.memoizedProps:qe(t.type,n.memoizedProps);r.componentDidUpdate(i,n.memoizedState,r.__reactInternalSnapshotBeforeUpdate)}var l=t.updateQueue;l!==null&&wa(t,l,r);break;case 3:var o=t.updateQueue;if(o!==null){if(n=null,t.child!==null)switch(t.child.tag){case 5:n=t.child.stateNode;break;case 1:n=t.child.stateNode}wa(t,o,n)}break;case 5:var s=t.stateNode;if(n===null&&t.flags&4){n=s;var u=t.memoizedProps;switch(t.type){case"button":case"input":case"select":case"textarea":u.autoFocus&&n.focus();break;case"img":u.src&&(n.src=u.src)}}break;case 6:break;case 4:break;case 12:break;case 13:if(t.memoizedState===null){var f=t.alternate;if(f!==null){var g=f.memoizedState;if(g!==null){var v=g.dehydrated;v!==null&&_r(v)}}}break;case 19:case 17:case 21:case 22:case 23:case 25:break;default:throw Error(w(163))}he||t.flags&512&&Ho(t)}catch(h){q(t,t.return,h)}}if(t===e){C=null;break}if(n=t.sibling,n!==null){n.return=t.return,C=n;break}C=t.return}}function Fa(e){for(;C!==null;){var t=C;if(t===e){C=null;break}var n=t.sibling;if(n!==null){n.return=t.return,C=n;break}C=t.return}}function Da(e){for(;C!==null;){var t=C;try{switch(t.tag){case 0:case 11:case 15:var n=t.return;try{ol(4,t)}catch(u){q(t,n,u)}break;case 1:var r=t.stateNode;if(typeof r.componentDidMount=="function"){var i=t.return;try{r.componentDidMount()}catch(u){q(t,i,u)}}var l=t.return;try{Ho(t)}catch(u){q(t,l,u)}break;case 5:var o=t.return;try{Ho(t)}catch(u){q(t,o,u)}}}catch(u){q(t,t.return,u)}if(t===e){C=null;break}var s=t.sibling;if(s!==null){s.return=t.return,C=s;break}C=t.return}}var dm=Math.ceil,Yi=St.ReactCurrentDispatcher,zs=St.ReactCurrentOwner,Qe=St.ReactCurrentBatchConfig,D=0,oe=null,ee=null,ce=0,Oe=0,_n=Vt(0),ie=0,Ir=null,en=0,sl=0,Os=0,gr=null,Se=null,Ms=0,Dn=1/0,dt=null,Gi=!1,Yo=null,It=null,gi=!1,Pt=null,Xi=0,yr=0,Go=null,Ci=-1,Ni=0;function we(){return D&6?J():Ci!==-1?Ci:Ci=J()}function Ft(e){return e.mode&1?D&2&&ce!==0?ce&-ce:Xp.transition!==null?(Ni===0&&(Ni=fc()),Ni):(e=V,e!==0||(e=window.event,e=e===void 0?16:yc(e.type)),e):1}function tt(e,t,n,r){if(50<yr)throw yr=0,Go=null,Error(w(185));Fr(e,n,r),(!(D&2)||e!==oe)&&(e===oe&&(!(D&2)&&(sl|=n),ie===4&&Tt(e,ce)),Ce(e,r),n===1&&D===0&&!(t.mode&1)&&(Dn=J()+500,rl&&Bt()))}function Ce(e,t){var n=e.callbackNode;qd(e,t);var r=Mi(e,e===oe?ce:0);if(r===0)n!==null&&Wu(n),e.callbackNode=null,e.callbackPriority=0;else if(t=r&-r,e.callbackPriority!==t){if(n!=null&&Wu(n),t===1)e.tag===0?Gp(Aa.bind(null,e)):Dc(Aa.bind(null,e)),Hp(function(){!(D&6)&&Bt()}),n=null;else{switch(dc(r)){case 1:n=is;break;case 4:n=ac;break;case 16:n=Oi;break;case 536870912:n=cc;break;default:n=Oi}n=Ff(n,Pf.bind(null,e))}e.callbackPriority=t,e.callbackNode=n}}function Pf(e,t){if(Ci=-1,Ni=0,D&6)throw Error(w(327));var n=e.callbackNode;if(zn()&&e.callbackNode!==n)return null;var r=Mi(e,e===oe?ce:0);if(r===0)return null;if(r&30||r&e.expiredLanes||t)t=Zi(e,r);else{t=r;var i=D;D|=2;var l=Of();(oe!==e||ce!==t)&&(dt=null,Dn=J()+500,Xt(e,t));do try{hm();break}catch(s){zf(e,s)}while(!0);gs(),Yi.current=l,D=i,ee!==null?t=0:(oe=null,ce=0,t=ie)}if(t!==0){if(t===2&&(i=So(e),i!==0&&(r=i,t=Xo(e,i))),t===1)throw n=Ir,Xt(e,0),Tt(e,r),Ce(e,J()),n;if(t===6)Tt(e,r);else{if(i=e.current.alternate,!(r&30)&&!pm(i)&&(t=Zi(e,r),t===2&&(l=So(e),l!==0&&(r=l,t=Xo(e,l))),t===1))throw n=Ir,Xt(e,0),Tt(e,r),Ce(e,J()),n;switch(e.finishedWork=i,e.finishedLanes=r,t){case 0:case 1:throw Error(w(345));case 2:Wt(e,Se,dt);break;case 3:if(Tt(e,r),(r&130023424)===r&&(t=Ms+500-J(),10<t)){if(Mi(e,0)!==0)break;if(i=e.suspendedLanes,(i&r)!==r){we(),e.pingedLanes|=e.suspendedLanes&i;break}e.timeoutHandle=Po(Wt.bind(null,e,Se,dt),t);break}Wt(e,Se,dt);break;case 4:if(Tt(e,r),(r&4194240)===r)break;for(t=e.eventTimes,i=-1;0<r;){var o=31-et(r);l=1<<o,o=t[o],o>i&&(i=o),r&=~l}if(r=i,r=J()-r,r=(120>r?120:480>r?480:1080>r?1080:1920>r?1920:3e3>r?3e3:4320>r?4320:1960*dm(r/1960))-r,10<r){e.timeoutHandle=Po(Wt.bind(null,e,Se,dt),r);break}Wt(e,Se,dt);break;case 5:Wt(e,Se,dt);break;default:throw Error(w(329))}}}return Ce(e,J()),e.callbackNode===n?Pf.bind(null,e):null}function Xo(e,t){var n=gr;return e.current.memoizedState.isDehydrated&&(Xt(e,t).flags|=256),e=Zi(e,t),e!==2&&(t=Se,Se=n,t!==null&&Zo(t)),e}function Zo(e){Se===null?Se=e:Se.push.apply(Se,e)}function pm(e){for(var t=e;;){if(t.flags&16384){var n=t.updateQueue;if(n!==null&&(n=n.stores,n!==null))for(var r=0;r<n.length;r++){var i=n[r],l=i.getSnapshot;i=i.value;try{if(!nt(l(),i))return!1}catch{return!1}}}if(n=t.child,t.subtreeFlags&16384&&n!==null)n.return=t,t=n;else{if(t===e)break;for(;t.sibling===null;){if(t.return===null||t.return===e)return!0;t=t.return}t.sibling.return=t.return,t=t.sibling}}return!0}function Tt(e,t){for(t&=~Os,t&=~sl,e.suspendedLanes|=t,e.pingedLanes&=~t,e=e.expirationTimes;0<t;){var n=31-et(t),r=1<<n;e[n]=-1,t&=~r}}function Aa(e){if(D&6)throw Error(w(327));zn();var t=Mi(e,0);if(!(t&1))return Ce(e,J()),null;var n=Zi(e,t);if(e.tag!==0&&n===2){var r=So(e);r!==0&&(t=r,n=Xo(e,r))}if(n===1)throw n=Ir,Xt(e,0),Tt(e,t),Ce(e,J()),n;if(n===6)throw Error(w(345));return e.finishedWork=e.current.alternate,e.finishedLanes=t,Wt(e,Se,dt),Ce(e,J()),null}function Rs(e,t){var n=D;D|=1;try{return e(t)}finally{D=n,D===0&&(Dn=J()+500,rl&&Bt())}}function tn(e){Pt!==null&&Pt.tag===0&&!(D&6)&&zn();var t=D;D|=1;var n=Qe.transition,r=V;try{if(Qe.transition=null,V=1,e)return e()}finally{V=r,Qe.transition=n,D=t,!(D&6)&&Bt()}}function js(){Oe=_n.current,K(_n)}function Xt(e,t){e.finishedWork=null,e.finishedLanes=0;var n=e.timeoutHandle;if(n!==-1&&(e.timeoutHandle=-1,Qp(n)),ee!==null)for(n=ee.return;n!==null;){var r=n;switch(ms(r),r.tag){case 1:r=r.type.childContextTypes,r!=null&&Di();break;case 3:In(),K(Ee),K(ve),Es();break;case 5:xs(r);break;case 4:In();break;case 13:K(G);break;case 19:K(G);break;case 10:ys(r.type._context);break;case 22:case 23:js()}n=n.return}if(oe=e,ee=e=Dt(e.current,null),ce=Oe=t,ie=0,Ir=null,Os=sl=en=0,Se=gr=null,Yt!==null){for(t=0;t<Yt.length;t++)if(n=Yt[t],r=n.interleaved,r!==null){n.interleaved=null;var i=r.next,l=n.pending;if(l!==null){var o=l.next;l.next=i,r.next=o}n.pending=r}Yt=null}return e}function zf(e,t){do{var n=ee;try{if(gs(),xi.current=Ki,Wi){for(var r=X.memoizedState;r!==null;){var i=r.queue;i!==null&&(i.pending=null),r=r.next}Wi=!1}if(bt=0,le=re=X=null,hr=!1,Mr=0,zs.current=null,n===null||n.return===null){ie=1,Ir=t,ee=null;break}e:{var l=e,o=n.return,s=n,u=t;if(t=ce,s.flags|=32768,u!==null&&typeof u=="object"&&typeof u.then=="function"){var f=u,g=s,v=g.tag;if(!(g.mode&1)&&(v===0||v===11||v===15)){var h=g.alternate;h?(g.updateQueue=h.updateQueue,g.memoizedState=h.memoizedState,g.lanes=h.lanes):(g.updateQueue=null,g.memoizedState=null)}var k=Ca(o);if(k!==null){k.flags&=-257,Na(k,o,s,l,t),k.mode&1&&_a(l,f,t),t=k,u=f;var E=t.updateQueue;if(E===null){var S=new Set;S.add(u),t.updateQueue=S}else E.add(u);break e}else{if(!(t&1)){_a(l,f,t),Is();break e}u=Error(w(426))}}else if(Y&&s.mode&1){var M=Ca(o);if(M!==null){!(M.flags&65536)&&(M.flags|=256),Na(M,o,s,l,t),hs(Fn(u,s));break e}}l=u=Fn(u,s),ie!==4&&(ie=2),gr===null?gr=[l]:gr.push(l),l=o;do{switch(l.tag){case 3:l.flags|=65536,t&=-t,l.lanes|=t;var d=pf(l,u,t);ya(l,d);break e;case 1:s=u;var a=l.type,p=l.stateNode;if(!(l.flags&128)&&(typeof a.getDerivedStateFromError=="function"||p!==null&&typeof p.componentDidCatch=="function"&&(It===null||!It.has(p)))){l.flags|=65536,t&=-t,l.lanes|=t;var y=mf(l,s,t);ya(l,y);break e}}l=l.return}while(l!==null)}Rf(n)}catch(_){t=_,ee===n&&n!==null&&(ee=n=n.return);continue}break}while(!0)}function Of(){var e=Yi.current;return Yi.current=Ki,e===null?Ki:e}function Is(){(ie===0||ie===3||ie===2)&&(ie=4),oe===null||!(en&268435455)&&!(sl&268435455)||Tt(oe,ce)}function Zi(e,t){var n=D;D|=2;var r=Of();(oe!==e||ce!==t)&&(dt=null,Xt(e,t));do try{mm();break}catch(i){zf(e,i)}while(!0);if(gs(),D=n,Yi.current=r,ee!==null)throw Error(w(261));return oe=null,ce=0,ie}function mm(){for(;ee!==null;)Mf(ee)}function hm(){for(;ee!==null&&!Bd();)Mf(ee)}function Mf(e){var t=If(e.alternate,e,Oe);e.memoizedProps=e.pendingProps,t===null?Rf(e):ee=t,zs.current=null}function Rf(e){var t=e;do{var n=t.alternate;if(e=t.return,t.flags&32768){if(n=um(n,t),n!==null){n.flags&=32767,ee=n;return}if(e!==null)e.flags|=32768,e.subtreeFlags=0,e.deletions=null;else{ie=6,ee=null;return}}else if(n=sm(n,t,Oe),n!==null){ee=n;return}if(t=t.sibling,t!==null){ee=t;return}ee=t=e}while(t!==null);ie===0&&(ie=5)}function Wt(e,t,n){var r=V,i=Qe.transition;try{Qe.transition=null,V=1,vm(e,t,n,r)}finally{Qe.transition=i,V=r}return null}function vm(e,t,n,r){do zn();while(Pt!==null);if(D&6)throw Error(w(327));n=e.finishedWork;var i=e.finishedLanes;if(n===null)return null;if(e.finishedWork=null,e.finishedLanes=0,n===e.current)throw Error(w(177));e.callbackNode=null,e.callbackPriority=0;var l=n.lanes|n.childLanes;if(Jd(e,l),e===oe&&(ee=oe=null,ce=0),!(n.subtreeFlags&2064)&&!(n.flags&2064)||gi||(gi=!0,Ff(Oi,function(){return zn(),null})),l=(n.flags&15990)!==0,n.subtreeFlags&15990||l){l=Qe.transition,Qe.transition=null;var o=V;V=1;var s=D;D|=4,zs.current=null,cm(e,n),Tf(n,e),Ap(To),Ri=!!No,To=No=null,e.current=n,fm(n,e,i),Qd(),D=s,V=o,Qe.transition=l}else e.current=n;if(gi&&(gi=!1,Pt=e,Xi=i),l=e.pendingLanes,l===0&&(It=null),Kd(n.stateNode,r),Ce(e,J()),t!==null)for(r=e.onRecoverableError,n=0;n<t.length;n++)i=t[n],r(i.value,{componentStack:i.stack,digest:i.digest});if(Gi)throw Gi=!1,e=Yo,Yo=null,e;return Xi&1&&e.tag!==0&&zn(),l=e.pendingLanes,l&1?e===Go?yr++:(yr=0,Go=e):yr=0,Bt(),null}function zn(){if(Pt!==null){var e=dc(Xi),t=Qe.transition,n=V;try{if(Qe.transition=null,V=16>e?16:e,Pt===null)var r=!1;else{if(e=Pt,Pt=null,Xi=0,D&6)throw Error(w(331));var i=D;for(D|=4,C=e.current;C!==null;){var l=C,o=l.child;if(C.flags&16){var s=l.deletions;if(s!==null){for(var u=0;u<s.length;u++){var f=s[u];for(C=f;C!==null;){var g=C;switch(g.tag){case 0:case 11:case 15:vr(8,g,l)}var v=g.child;if(v!==null)v.return=g,C=v;else for(;C!==null;){g=C;var h=g.sibling,k=g.return;if(_f(g),g===f){C=null;break}if(h!==null){h.return=k,C=h;break}C=k}}}var E=l.alternate;if(E!==null){var S=E.child;if(S!==null){E.child=null;do{var M=S.sibling;S.sibling=null,S=M}while(S!==null)}}C=l}}if(l.subtreeFlags&2064&&o!==null)o.return=l,C=o;else e:for(;C!==null;){if(l=C,l.flags&2048)switch(l.tag){case 0:case 11:case 15:vr(9,l,l.return)}var d=l.sibling;if(d!==null){d.return=l.return,C=d;break e}C=l.return}}var a=e.current;for(C=a;C!==null;){o=C;var p=o.child;if(o.subtreeFlags&2064&&p!==null)p.return=o,C=p;else e:for(o=a;C!==null;){if(s=C,s.flags&2048)try{switch(s.tag){case 0:case 11:case 15:ol(9,s)}}catch(_){q(s,s.return,_)}if(s===o){C=null;break e}var y=s.sibling;if(y!==null){y.return=s.return,C=y;break e}C=s.return}}if(D=i,Bt(),ut&&typeof ut.onPostCommitFiberRoot=="function")try{ut.onPostCommitFiberRoot(Ji,e)}catch{}r=!0}return r}finally{V=n,Qe.transition=t}}return!1}function Ua(e,t,n){t=Fn(n,t),t=pf(e,t,1),e=jt(e,t,1),t=we(),e!==null&&(Fr(e,1,t),Ce(e,t))}function q(e,t,n){if(e.tag===3)Ua(e,e,n);else for(;t!==null;){if(t.tag===3){Ua(t,e,n);break}else if(t.tag===1){var r=t.stateNode;if(typeof t.type.getDerivedStateFromError=="function"||typeof r.componentDidCatch=="function"&&(It===null||!It.has(r))){e=Fn(n,e),e=mf(t,e,1),t=jt(t,e,1),e=we(),t!==null&&(Fr(t,1,e),Ce(t,e));break}}t=t.return}}function gm(e,t,n){var r=e.pingCache;r!==null&&r.delete(t),t=we(),e.pingedLanes|=e.suspendedLanes&n,oe===e&&(ce&n)===n&&(ie===4||ie===3&&(ce&130023424)===ce&&500>J()-Ms?Xt(e,0):Os|=n),Ce(e,t)}function jf(e,t){t===0&&(e.mode&1?(t=ri,ri<<=1,!(ri&130023424)&&(ri=4194304)):t=1);var n=we();e=wt(e,t),e!==null&&(Fr(e,t,n),Ce(e,n))}function ym(e){var t=e.memoizedState,n=0;t!==null&&(n=t.retryLane),jf(e,n)}function wm(e,t){var n=0;switch(e.tag){case 13:var r=e.stateNode,i=e.memoizedState;i!==null&&(n=i.retryLane);break;case 19:r=e.stateNode;break;default:throw Error(w(314))}r!==null&&r.delete(t),jf(e,n)}var If;If=function(e,t,n){if(e!==null)if(e.memoizedProps!==t.pendingProps||Ee.current)xe=!0;else{if(!(e.lanes&n)&&!(t.flags&128))return xe=!1,om(e,t,n);xe=!!(e.flags&131072)}else xe=!1,Y&&t.flags&1048576&&Ac(t,$i,t.index);switch(t.lanes=0,t.tag){case 2:var r=t.type;_i(e,t),e=t.pendingProps;var i=Mn(t,ve.current);Pn(t,n),i=Cs(null,t,r,e,i,n);var l=Ns();return t.flags|=1,typeof i=="object"&&i!==null&&typeof i.render=="function"&&i.$$typeof===void 0?(t.tag=1,t.memoizedState=null,t.updateQueue=null,_e(r)?(l=!0,Ai(t)):l=!1,t.memoizedState=i.state!==null&&i.state!==void 0?i.state:null,ks(t),i.updater=ll,t.stateNode=i,i._reactInternals=t,Fo(t,r,e,n),t=Uo(null,t,r,!0,l,n)):(t.tag=0,Y&&l&&ps(t),ye(null,t,i,n),t=t.child),t;case 16:r=t.elementType;e:{switch(_i(e,t),e=t.pendingProps,i=r._init,r=i(r._payload),t.type=r,i=t.tag=Sm(r),e=qe(r,e),i){case 0:t=Ao(null,t,r,e,n);break e;case 1:t=Pa(null,t,r,e,n);break e;case 11:t=Ta(null,t,r,e,n);break e;case 14:t=La(null,t,r,qe(r.type,e),n);break e}throw Error(w(306,r,""))}return t;case 0:return r=t.type,i=t.pendingProps,i=t.elementType===r?i:qe(r,i),Ao(e,t,r,i,n);case 1:return r=t.type,i=t.pendingProps,i=t.elementType===r?i:qe(r,i),Pa(e,t,r,i,n);case 3:e:{if(yf(t),e===null)throw Error(w(387));r=t.pendingProps,l=t.memoizedState,i=l.element,Hc(e,t),Qi(t,r,null,n);var o=t.memoizedState;if(r=o.element,l.isDehydrated)if(l={element:r,isDehydrated:!1,cache:o.cache,pendingSuspenseBoundaries:o.pendingSuspenseBoundaries,transitions:o.transitions},t.updateQueue.baseState=l,t.memoizedState=l,t.flags&256){i=Fn(Error(w(423)),t),t=za(e,t,r,n,i);break e}else if(r!==i){i=Fn(Error(w(424)),t),t=za(e,t,r,n,i);break e}else for(Me=Rt(t.stateNode.containerInfo.firstChild),Re=t,Y=!0,be=null,n=Bc(t,null,r,n),t.child=n;n;)n.flags=n.flags&-3|4096,n=n.sibling;else{if(Rn(),r===i){t=kt(e,t,n);break e}ye(e,t,r,n)}t=t.child}return t;case 5:return Wc(t),e===null&&Ro(t),r=t.type,i=t.pendingProps,l=e!==null?e.memoizedProps:null,o=i.children,Lo(r,i)?o=null:l!==null&&Lo(r,l)&&(t.flags|=32),gf(e,t),ye(e,t,o,n),t.child;case 6:return e===null&&Ro(t),null;case 13:return wf(e,t,n);case 4:return Ss(t,t.stateNode.containerInfo),r=t.pendingProps,e===null?t.child=jn(t,null,r,n):ye(e,t,r,n),t.child;case 11:return r=t.type,i=t.pendingProps,i=t.elementType===r?i:qe(r,i),Ta(e,t,r,i,n);case 7:return ye(e,t,t.pendingProps,n),t.child;case 8:return ye(e,t,t.pendingProps.children,n),t.child;case 12:return ye(e,t,t.pendingProps.children,n),t.child;case 10:e:{if(r=t.type._context,i=t.pendingProps,l=t.memoizedProps,o=i.value,H(Vi,r._currentValue),r._currentValue=o,l!==null)if(nt(l.value,o)){if(l.children===i.children&&!Ee.current){t=kt(e,t,n);break e}}else for(l=t.child,l!==null&&(l.return=t);l!==null;){var s=l.dependencies;if(s!==null){o=l.child;for(var u=s.firstContext;u!==null;){if(u.context===r){if(l.tag===1){u=vt(-1,n&-n),u.tag=2;var f=l.updateQueue;if(f!==null){f=f.shared;var g=f.pending;g===null?u.next=u:(u.next=g.next,g.next=u),f.pending=u}}l.lanes|=n,u=l.alternate,u!==null&&(u.lanes|=n),jo(l.return,n,t),s.lanes|=n;break}u=u.next}}else if(l.tag===10)o=l.type===t.type?null:l.child;else if(l.tag===18){if(o=l.return,o===null)throw Error(w(341));o.lanes|=n,s=o.alternate,s!==null&&(s.lanes|=n),jo(o,n,t),o=l.sibling}else o=l.child;if(o!==null)o.return=l;else for(o=l;o!==null;){if(o===t){o=null;break}if(l=o.sibling,l!==null){l.return=o.return,o=l;break}o=o.return}l=o}ye(e,t,i.children,n),t=t.child}return t;case 9:return i=t.type,r=t.pendingProps.children,Pn(t,n),i=He(i),r=r(i),t.flags|=1,ye(e,t,r,n),t.child;case 14:return r=t.type,i=qe(r,t.pendingProps),i=qe(r.type,i),La(e,t,r,i,n);case 15:return hf(e,t,t.type,t.pendingProps,n);case 17:return r=t.type,i=t.pendingProps,i=t.elementType===r?i:qe(r,i),_i(e,t),t.tag=1,_e(r)?(e=!0,Ai(t)):e=!1,Pn(t,n),df(t,r,i),Fo(t,r,i,n),Uo(null,t,r,!0,e,n);case 19:return kf(e,t,n);case 22:return vf(e,t,n)}throw Error(w(156,t.tag))};function Ff(e,t){return uc(e,t)}function km(e,t,n,r){this.tag=e,this.key=n,this.sibling=this.child=this.return=this.stateNode=this.type=this.elementType=null,this.index=0,this.ref=null,this.pendingProps=t,this.dependencies=this.memoizedState=this.updateQueue=this.memoizedProps=null,this.mode=r,this.subtreeFlags=this.flags=0,this.deletions=null,this.childLanes=this.lanes=0,this.alternate=null}function Be(e,t,n,r){return new km(e,t,n,r)}function Fs(e){return e=e.prototype,!(!e||!e.isReactComponent)}function Sm(e){if(typeof e=="function")return Fs(e)?1:0;if(e!=null){if(e=e.$$typeof,e===ts)return 11;if(e===ns)return 14}return 2}function Dt(e,t){var n=e.alternate;return n===null?(n=Be(e.tag,t,e.key,e.mode),n.elementType=e.elementType,n.type=e.type,n.stateNode=e.stateNode,n.alternate=e,e.alternate=n):(n.pendingProps=t,n.type=e.type,n.flags=0,n.subtreeFlags=0,n.deletions=null),n.flags=e.flags&14680064,n.childLanes=e.childLanes,n.lanes=e.lanes,n.child=e.child,n.memoizedProps=e.memoizedProps,n.memoizedState=e.memoizedState,n.updateQueue=e.updateQueue,t=e.dependencies,n.dependencies=t===null?null:{lanes:t.lanes,firstContext:t.firstContext},n.sibling=e.sibling,n.index=e.index,n.ref=e.ref,n}function Ti(e,t,n,r,i,l){var o=2;if(r=e,typeof e=="function")Fs(e)&&(o=1);else if(typeof e=="string")o=5;else e:switch(e){case mn:return Zt(n.children,i,l,t);case es:o=8,i|=8;break;case lo:return e=Be(12,n,t,i|2),e.elementType=lo,e.lanes=l,e;case oo:return e=Be(13,n,t,i),e.elementType=oo,e.lanes=l,e;case so:return e=Be(19,n,t,i),e.elementType=so,e.lanes=l,e;case Wa:return ul(n,i,l,t);default:if(typeof e=="object"&&e!==null)switch(e.$$typeof){case Qa:o=10;break e;case Ha:o=9;break e;case ts:o=11;break e;case ns:o=14;break e;case _t:o=16,r=null;break e}throw Error(w(130,e==null?e:typeof e,""))}return t=Be(o,n,t,i),t.elementType=e,t.type=r,t.lanes=l,t}function Zt(e,t,n,r){return e=Be(7,e,r,t),e.lanes=n,e}function ul(e,t,n,r){return e=Be(22,e,r,t),e.elementType=Wa,e.lanes=n,e.stateNode={isHidden:!1},e}function no(e,t,n){return e=Be(6,e,null,t),e.lanes=n,e}function ro(e,t,n){return t=Be(4,e.children!==null?e.children:[],e.key,t),t.lanes=n,t.stateNode={containerInfo:e.containerInfo,pendingChildren:null,implementation:e.implementation},t}function xm(e,t,n,r,i){this.tag=t,this.containerInfo=e,this.finishedWork=this.pingCache=this.current=this.pendingChildren=null,this.timeoutHandle=-1,this.callbackNode=this.pendingContext=this.context=null,this.callbackPriority=0,this.eventTimes=$l(0),this.expirationTimes=$l(-1),this.entangledLanes=this.finishedLanes=this.mutableReadLanes=this.expiredLanes=this.pingedLanes=this.suspendedLanes=this.pendingLanes=0,this.entanglements=$l(0),this.identifierPrefix=r,this.onRecoverableError=i,this.mutableSourceEagerHydrationData=null}function Ds(e,t,n,r,i,l,o,s,u){return e=new xm(e,t,n,s,u),t===1?(t=1,l===!0&&(t|=8)):t=0,l=Be(3,null,null,t),e.current=l,l.stateNode=e,l.memoizedState={element:r,isDehydrated:n,cache:null,transitions:null,pendingSuspenseBoundaries:null},ks(l),e}function Em(e,t,n){var r=3<arguments.length&&arguments[3]!==void 0?arguments[3]:null;return{$$typeof:pn,key:r==null?null:""+r,children:e,containerInfo:t,implementation:n}}function Df(e){if(!e)return Ut;e=e._reactInternals;e:{if(rn(e)!==e||e.tag!==1)throw Error(w(170));var t=e;do{switch(t.tag){case 3:t=t.stateNode.context;break e;case 1:if(_e(t.type)){t=t.stateNode.__reactInternalMemoizedMergedChildContext;break e}}t=t.return}while(t!==null);throw Error(w(171))}if(e.tag===1){var n=e.type;if(_e(n))return Fc(e,n,t)}return t}function Af(e,t,n,r,i,l,o,s,u){return e=Ds(n,r,!0,e,i,l,o,s,u),e.context=Df(null),n=e.current,r=we(),i=Ft(n),l=vt(r,i),l.callback=t??null,jt(n,l,i),e.current.lanes=i,Fr(e,i,r),Ce(e,r),e}function al(e,t,n,r){var i=t.current,l=we(),o=Ft(i);return n=Df(n),t.context===null?t.context=n:t.pendingContext=n,t=vt(l,o),t.payload={element:e},r=r===void 0?null:r,r!==null&&(t.callback=r),e=jt(i,t,o),e!==null&&(tt(e,i,o,l),Si(e,i,o)),o}function qi(e){if(e=e.current,!e.child)return null;switch(e.child.tag){case 5:return e.child.stateNode;default:return e.child.stateNode}}function $a(e,t){if(e=e.memoizedState,e!==null&&e.dehydrated!==null){var n=e.retryLane;e.retryLane=n!==0&&n<t?n:t}}function As(e,t){$a(e,t),(e=e.alternate)&&$a(e,t)}function _m(){return null}var Uf=typeof reportError=="function"?reportError:function(e){console.error(e)};function Us(e){this._internalRoot=e}cl.prototype.render=Us.prototype.render=function(e){var t=this._internalRoot;if(t===null)throw Error(w(409));al(e,t,null,null)};cl.prototype.unmount=Us.prototype.unmount=function(){var e=this._internalRoot;if(e!==null){this._internalRoot=null;var t=e.containerInfo;tn(function(){al(null,e,null,null)}),t[yt]=null}};function cl(e){this._internalRoot=e}cl.prototype.unstable_scheduleHydration=function(e){if(e){var t=hc();e={blockedOn:null,target:e,priority:t};for(var n=0;n<Nt.length&&t!==0&&t<Nt[n].priority;n++);Nt.splice(n,0,e),n===0&&gc(e)}};function $s(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11)}function fl(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11&&(e.nodeType!==8||e.nodeValue!==" react-mount-point-unstable "))}function Va(){}function Cm(e,t,n,r,i){if(i){if(typeof r=="function"){var l=r;r=function(){var f=qi(o);l.call(f)}}var o=Af(t,r,e,0,null,!1,!1,"",Va);return e._reactRootContainer=o,e[yt]=o.current,Tr(e.nodeType===8?e.parentNode:e),tn(),o}for(;i=e.lastChild;)e.removeChild(i);if(typeof r=="function"){var s=r;r=function(){var f=qi(u);s.call(f)}}var u=Ds(e,0,!1,null,null,!1,!1,"",Va);return e._reactRootContainer=u,e[yt]=u.current,Tr(e.nodeType===8?e.parentNode:e),tn(function(){al(t,u,n,r)}),u}function dl(e,t,n,r,i){var l=n._reactRootContainer;if(l){var o=l;if(typeof i=="function"){var s=i;i=function(){var u=qi(o);s.call(u)}}al(t,o,e,i)}else o=Cm(n,t,e,i,r);return qi(o)}pc=function(e){switch(e.tag){case 3:var t=e.stateNode;if(t.current.memoizedState.isDehydrated){var n=ur(t.pendingLanes);n!==0&&(ls(t,n|1),Ce(t,J()),!(D&6)&&(Dn=J()+500,Bt()))}break;case 13:tn(function(){var r=wt(e,1);if(r!==null){var i=we();tt(r,e,1,i)}}),As(e,1)}};os=function(e){if(e.tag===13){var t=wt(e,134217728);if(t!==null){var n=we();tt(t,e,134217728,n)}As(e,134217728)}};mc=function(e){if(e.tag===13){var t=Ft(e),n=wt(e,t);if(n!==null){var r=we();tt(n,e,t,r)}As(e,t)}};hc=function(){return V};vc=function(e,t){var n=V;try{return V=e,t()}finally{V=n}};yo=function(e,t,n){switch(t){case"input":if(co(e,n),t=n.name,n.type==="radio"&&t!=null){for(n=e;n.parentNode;)n=n.parentNode;for(n=n.querySelectorAll("input[name="+JSON.stringify(""+t)+'][type="radio"]'),t=0;t<n.length;t++){var r=n[t];if(r!==e&&r.form===e.form){var i=nl(r);if(!i)throw Error(w(90));Ya(r),co(r,i)}}}break;case"textarea":Xa(e,n);break;case"select":t=n.value,t!=null&&Cn(e,!!n.multiple,t,!1)}};nc=Rs;rc=tn;var Nm={usingClientEntryPoint:!1,Events:[Ar,yn,nl,ec,tc,Rs]},ir={findFiberByHostInstance:Kt,bundleType:0,version:"18.3.1",rendererPackageName:"react-dom"},Tm={bundleType:ir.bundleType,version:ir.version,rendererPackageName:ir.rendererPackageName,rendererConfig:ir.rendererConfig,overrideHookState:null,overrideHookStateDeletePath:null,overrideHookStateRenamePath:null,overrideProps:null,overridePropsDeletePath:null,overridePropsRenamePath:null,setErrorHandler:null,setSuspenseHandler:null,scheduleUpdate:null,currentDispatcherRef:St.ReactCurrentDispatcher,findHostInstanceByFiber:function(e){return e=oc(e),e===null?null:e.stateNode},findFiberByHostInstance:ir.findFiberByHostInstance||_m,findHostInstancesForRefresh:null,scheduleRefresh:null,scheduleRoot:null,setRefreshHandler:null,getCurrentFiber:null,reconcilerVersion:"18.3.1-next-f1338f8080-20240426"};if(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__<"u"&&(lr=__REACT_DEVTOOLS_GLOBAL_HOOK__,!lr.isDisabled&&lr.supportsFiber))try{Ji=lr.inject(Tm),ut=lr}catch{}var lr;Fe.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=Nm;Fe.createPortal=function(e,t){var n=2<arguments.length&&arguments[2]!==void 0?arguments[2]:null;if(!$s(t))throw Error(w(200));return Em(e,t,null,n)};Fe.createRoot=function(e,t){if(!$s(e))throw Error(w(299));var n=!1,r="",i=Uf;return t!=null&&(t.unstable_strictMode===!0&&(n=!0),t.identifierPrefix!==void 0&&(r=t.identifierPrefix),t.onRecoverableError!==void 0&&(i=t.onRecoverableError)),t=Ds(e,1,!1,null,null,n,!1,r,i),e[yt]=t.current,Tr(e.nodeType===8?e.parentNode:e),new Us(t)};Fe.findDOMNode=function(e){if(e==null)return null;if(e.nodeType===1)return e;var t=e._reactInternals;if(t===void 0)throw typeof e.render=="function"?Error(w(188)):(e=Object.keys(e).join(","),Error(w(268,e)));return e=oc(t),e=e===null?null:e.stateNode,e};Fe.flushSync=function(e){return tn(e)};Fe.hydrate=function(e,t,n){if(!fl(t))throw Error(w(200));return dl(null,e,t,!0,n)};Fe.hydrateRoot=function(e,t,n){if(!$s(e))throw Error(w(405));var r=n!=null&&n.hydratedSources||null,i=!1,l="",o=Uf;if(n!=null&&(n.unstable_strictMode===!0&&(i=!0),n.identifierPrefix!==void 0&&(l=n.identifierPrefix),n.onRecoverableError!==void 0&&(o=n.onRecoverableError)),t=Af(t,null,e,1,n??null,i,!1,l,o),e[yt]=t.current,Tr(e),r)for(e=0;e<r.length;e++)n=r[e],i=n._getVersion,i=i(n._source),t.mutableSourceEagerHydrationData==null?t.mutableSourceEagerHydrationData=[n,i]:t.mutableSourceEagerHydrationData.push(n,i);return new cl(t)};Fe.render=function(e,t,n){if(!fl(t))throw Error(w(200));return dl(null,e,t,!1,n)};Fe.unmountComponentAtNode=function(e){if(!fl(e))throw Error(w(40));return e._reactRootContainer?(tn(function(){dl(null,null,e,!1,function(){e._reactRootContainer=null,e[yt]=null})}),!0):!1};Fe.unstable_batchedUpdates=Rs;Fe.unstable_renderSubtreeIntoContainer=function(e,t,n,r){if(!fl(n))throw Error(w(200));if(e==null||e._reactInternals===void 0)throw Error(w(38));return dl(e,t,n,!1,r)};Fe.version="18.3.1-next-f1338f8080-20240426"});var Qf=ft((Wm,Bf)=>{"use strict";function Vf(){if(!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__>"u"||typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE!="function"))try{__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(Vf)}catch(e){console.error(e)}}Vf(),Bf.exports=$f()});var Wf=ft(Vs=>{"use strict";var Hf=Qf();Vs.createRoot=Hf.createRoot,Vs.hydrateRoot=Hf.hydrateRoot;var Km});var Yf=ft(pl=>{"use strict";var Lm=Yr(),Pm=Symbol.for("react.element"),zm=Symbol.for("react.fragment"),Om=Object.prototype.hasOwnProperty,Mm=Lm.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentOwner,Rm={key:!0,ref:!0,__self:!0,__source:!0};function Kf(e,t,n){var r,i={},l=null,o=null;n!==void 0&&(l=""+n),t.key!==void 0&&(l=""+t.key),t.ref!==void 0&&(o=t.ref);for(r in t)Om.call(t,r)&&!Rm.hasOwnProperty(r)&&(i[r]=t[r]);if(e&&e.defaultProps)for(r in t=e.defaultProps,t)i[r]===void 0&&(i[r]=t[r]);return{$$typeof:Pm,type:e,key:l,ref:o,props:i,_owner:Mm.current}}pl.Fragment=zm;pl.jsx=Kf;pl.jsxs=Kf});var Bs=ft((Xm,Gf)=>{"use strict";Gf.exports=Yf()});var ml=Qr(Yr()),Jf=Qr(Wf()),Hs=Qr(Bs());function Qs(e){let t={amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0",times:"\xD7",ndash:"\u2013",mdash:"\u2014",hellip:"\u2026",copy:"\xA9",reg:"\xAE",bull:"\u2022",middot:"\xB7",rarr:"\u2192",larr:"\u2190",uarr:"\u2191",darr:"\u2193",hearts:"\u2665",star:"\u2606",check:"\u2713"};return String(e).replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]+);/gi,(n,r)=>{var i;if(r[0]==="#"){let l=((i=r[1])==null?void 0:i.toLowerCase())==="x"?parseInt(r.slice(2),16):parseInt(r.slice(1),10);return l>0&&l<=1114111?String.fromCodePoint(l):"\uFFFD"}return t[r]??n})}function qf(e,t){let n=String(t??""),r=e.ownerDocument||document,i="http://www.w3.org/1999/xhtml",l="http://www.w3.org/2000/svg",o="http://www.w3.org/1998/Math/MathML",s=[e],u=new Set(["area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"]),f=0,g=v=>{v&&s[s.length-1].appendChild(r.createTextNode(Qs(v)))};for(;f<n.length;){let v=n.indexOf("<",f);if(v<0){g(n.slice(f));break}if(g(n.slice(f,v)),n.startsWith("<!--",v)){let z=n.indexOf("-->",v+4);f=z<0?n.length:z+3;continue}let h=v+1,k="";for(;h<n.length;h++){let z=n[h];if(k)z===k&&(k="");else if(z==='"'||z==="'")k=z;else if(z===">")break}if(h>=n.length){g(n.slice(v));break}let E=n.slice(v+1,h);if(f=h+1,/^\s*[!?]/.test(E))continue;let S=E.match(/^\s*\/\s*([\w:-]+)/);if(S){let z=S[1].toLowerCase();for(let R=s.length-1;R>0;R--)if(s[R].localName.toLowerCase()===z){s.length=R;break}continue}let M=E.match(/^\s*([A-Za-z][\w:-]*)/);if(!M){g(n.slice(v,h+1));continue}let d=M[1],a=d.toLowerCase(),p=s[s.length-1],y=p.namespaceURI||i;p.localName==="foreignObject"&&(y=i),a==="svg"?y=l:a==="math"&&(y=o);let _=y===i?r.createElement(a):r.createElementNS(y,d),T=E.slice(M[0].length).replace(/\/\s*$/,""),N=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,L;for(;L=N.exec(T);){let z=L[1],R=Qs(L[2]??L[3]??L[4]??"");z.startsWith("xlink:")?_.setAttributeNS("http://www.w3.org/1999/xlink",z,R):_.setAttribute(z,R)}if(p.appendChild(_),a==="style"||a==="script"||a==="textarea"){let z=n.toLowerCase().indexOf("</"+a,f);if(z>=0){_.textContent=a==="textarea"?Qs(n.slice(f,z)):n.slice(f,z);let R=n.indexOf(">",z);f=R<0?n.length:R+1;continue}}!u.has(a)&&!/\/\s*$/.test(E)&&s.push(_)}return e}function Xf(e,t){return e.replaceChildren(),qf(e,t),t}var jm=`/* print.css */
@font-face{
font-family:FaxPrint;src:url('./assets/SpecialElite-Regular.ttf') format('truetype');font-style:normal;font-weight:400;font-display:swap}

@font-face{
font-family:PrintSerif;src:url('./assets/Fraunces.ttf') format('truetype');font-style:normal;font-weight:100 900;font-display:swap}

:root{
--field:#b6ed24;--paper:#fffbe6;--path:#fff22b;--hot:#ff58a7;--ink:#171912;--on-path:var(--ink);--on-hot:var(--ink);--win:#f9d4e8;--grain:.62;--safe-top:env(safe-area-inset-top,0px);--safe-bottom:env(safe-area-inset-bottom,0px);font-family:Arial,"PingFang SC",sans-serif;color:var(--ink);background:var(--field);font-synthesis:none}

:root[data-palette=violet]{
--field:#ad79d9;--paper:#fff8df;--path:#e1f04b;--hot:#ff69ac;--win:#decbf0;--success-action:#3a204d;--success-action-hover:#4c2c62;--success-label:#fff8ef;--ink:#231528}

:root[data-palette=lime]{
--success-action:#153e2c;--success-action-hover:#1c4c37;--progress-track-ink:var(--ink)}

:root[data-palette=cream]{
--field:#fff4d5;--paper:#fffef3;--path:#3451d8;--hot:#ff6e83;--win:#f7d765;--ink:#192448;--on-path:#fffef3;--seal-tick-ink:var(--on-path);--finish-endpoint-ink:var(--on-path);--grain:.35}

*{
box-sizing:border-box;-webkit-tap-highlight-color:transparent}

html,body{
margin:0;min-height:100%;width:100%}

body{
min-height:100svh;display:grid;place-items:center;overscroll-behavior:none;background:var(--field);isolation:isolate}

/* Two stationary print passes: coarse paper fibre and finer toner/paper tooth. */
body::before,body::after{
content:"";position:fixed;inset:0;pointer-events:none;background:url('./assets/print-grain.webp') repeat}

body::before{
z-index:29;background-size:610px 610px;mix-blend-mode:soft-light;filter:contrast(2.25);opacity:var(--grain)}

body::after{
z-index:30;background-size:286px 286px;mix-blend-mode:multiply;filter:contrast(1.75) brightness(1.35);opacity:.23}

.print-filters{
position:absolute;width:0;height:0;overflow:hidden;pointer-events:none}

button{
font:inherit;color:inherit;cursor:pointer;touch-action:manipulation}

[hidden]{
display:none!important}

button:disabled{
cursor:default}

.game{
position:relative;width:min(100%,390px);height:calc(598px + var(--safe-top) + var(--safe-bottom));max-height:100svh;min-height:460px;padding:calc(48px + var(--safe-top)) calc(30px + env(safe-area-inset-right,0px)) calc(50px + var(--safe-bottom)) calc(30px + env(safe-area-inset-left,0px));display:grid;grid-template-rows:60px minmax(0,1fr) 44px;gap:18px;user-select:none;-webkit-user-select:none}

.header{
display:flex;justify-content:center;align-items:flex-start;padding-top:7px}

h1{
font-family:FaxPrint,"Courier New",monospace;font-weight:400;font-size:24px;line-height:1.15;letter-spacing:-1px;margin:0;-webkit-text-stroke:.45px currentColor;text-shadow:.28px .18px 0 currentColor;filter:url(#ink-edge);transform:rotate(-.6deg)}

.sr-only{
position:absolute!important;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}

.board-area{
display:grid;place-items:center;min-width:0;min-height:0;container-type:size}

.board{
width:min(100cqw,100cqh,326px);aspect-ratio:1;position:relative;touch-action:none;transform:translateY(var(--board-balance,0px))}

.tiles,.connections{
position:absolute;inset:0;width:100%;height:100%}

.tiles{
display:grid;grid-template-columns:repeat(5,1fr);grid-template-rows:repeat(5,1fr);gap:5px;z-index:2}

.connections{
pointer-events:none;z-index:1}

.connections polyline{
fill:none;stroke:var(--ink);stroke-width:.9;stroke-linecap:round;stroke-linejoin:round}

.tile{
--tile-fill:var(--paper);--tile-ink:var(--ink);min-width:0;min-height:0;position:relative;display:grid;place-items:center;padding:0;border:0;border-radius:0;background:transparent;box-shadow:none;touch-action:none;outline:none}

.tile>*{
pointer-events:none}

.tile-paint{
position:absolute;inset:0;width:100%;height:100%;overflow:visible}

.tile-paint path{
fill:var(--tile-fill);stroke:var(--ink);stroke-width:1.6;stroke-linejoin:round;stroke-linecap:round;vector-effect:non-scaling-stroke;transition:fill 130ms ease}

.number{
position:relative;display:grid;place-items:center;min-width:34px;min-height:36px;font-family:FaxPrint,"Courier New",monospace;font-size:28px;font-weight:400;line-height:1;letter-spacing:-1.4px;text-shadow:.2px .15px 0 currentColor;font-variant-numeric:lining-nums tabular-nums;color:var(--tile-ink)}

.tile.filled{
--tile-fill:var(--path);--tile-ink:var(--on-path)}

.tile.current{
--tile-fill:var(--hot);--tile-ink:var(--on-hot)}

.tile-paint{
filter:url(#ink-edge)}

.tile-paint .edge{
fill:none!important;stroke-width:.8;opacity:.46}

.tile-paint .current-frame{
display:none;fill:none!important;stroke-width:.85}

.tile.current .current-frame{
display:block}

.tile:nth-child(4n+1) .number{
transform:rotate(-1.2deg) translateY(.4px)}

.tile:nth-child(4n+2) .number{
transform:rotate(.8deg) translateY(-.25px)}

.tile:nth-child(4n+3) .number{
transform:rotate(-.5deg)}

.game[data-state=won] .tile .current-frame{
display:none}

.tile.current .number::after{
content:"";width:4px;height:3px;background:currentColor;position:absolute;bottom:0;border-radius:50%}

.tile.entry-cue:not(.filled){
--tile-fill:var(--paper)}

.tile.entry-cue:not(.filled) .number{
opacity:.48;animation:cue 1.9s ease-in-out infinite}

.tile:focus-visible{
outline:2px dashed var(--ink);outline-offset:3px}

.tile.invalid{
animation:invalid .28s ease}

.tile.invalid .tile-paint path{
fill:#ffb4a9}

.tile.just-filled{
animation:place .19s cubic-bezier(.2,.8,.3,1)}

.feedback{
display:flex;align-items:center;justify-content:center;position:relative;text-align:center}

.connect-progress{
position:absolute;left:50%;top:50%;width:40px;height:40px;margin:-20px 0 0 -20px;pointer-events:none}

.connect-progress svg,.finish-seal svg{
width:100%;height:100%;display:block;overflow:visible}

.progress-disc{
fill:var(--paper);stroke:var(--ink);stroke-width:2.2}

.progress-track,.progress-fill{
fill:none;stroke-width:5}

.progress-track{
stroke:var(--progress-track-ink,var(--success-action,var(--ink)))}

.progress-fill{
stroke:var(--path);stroke-linecap:round;stroke-dasharray:100;stroke-dashoffset:calc(100 - var(--connect-progress,0));transition:stroke-dashoffset 140ms ease-out}

#finish-line,.finish-seal{
display:none}

.game[data-state=won] .tile.filled{
animation:finish-ripple 600ms cubic-bezier(.22,.7,.25,1) both;animation-delay:var(--wave)}

.game[data-state=won] .tile.filled .tile-paint path{
animation:finish-color 240ms ease-out both;animation-delay:var(--wave)}

.game[data-state=won] .tile.filled .number{
animation:finish-number 240ms ease-out both;animation-delay:var(--wave)}

.game[data-state=won] .tile.current{
--finish-fill:var(--path);--finish-number:var(--finish-endpoint-ink,var(--ink))}

.game[data-state=won] .tile.current::after,.game[data-state=won] .tile.current .number::after{
display:none}

.game[data-state=won] #finish-line{
display:block;stroke:var(--hot);stroke-width:1.5;stroke-dasharray:100;animation:finish-route 1050ms ease-out both}

.game[data-state=won] .connect-progress{
animation:progress-handoff 180ms ease-out 660ms both}

.game[data-state=won] .finish-seal{
display:block;width:44px;height:44px;flex:0 0 44px;animation:finish-seal 580ms cubic-bezier(.2,.75,.3,1.1) 660ms both}

.seal-disc{
fill:var(--path);stroke:var(--ink);stroke-width:2.2}

.seal-tick{
fill:none;stroke:var(--seal-tick-ink,var(--ink));stroke-width:5;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:1}

.game[data-state=won] .seal-tick{
animation:finish-tick 280ms ease-out 900ms both}

.primary{
font-family:FaxPrint,"Courier New",monospace;font-weight:400;font-size:18px;line-height:24px;border:1.5px solid var(--ink);border-radius:50px;min-height:44px;padding:8px 24px;background:var(--paper);color:var(--ink);transition:background 130ms,transform 130ms}

.game[data-state=won] .primary{
background:var(--success-action,var(--ink));color:var(--success-label,var(--paper));border-color:var(--ink)}

.primary:hover{
background:var(--path);color:var(--on-path)}

.game[data-state=won] .primary:hover{
background:var(--success-action-hover,var(--ink));color:var(--success-label,var(--paper))}
.primary:active{
transform:translateY(1px)}
.primary:focus-visible{
outline:2px dashed var(--ink);outline-offset:4px}

.game[data-state=won][data-level="3"] .finish-seal{
position:absolute;left:50%;top:50%;margin:-22px 0 0 -22px;pointer-events:none;transition:left 420ms cubic-bezier(.4,0,.2,1)}

.game[data-state=won][data-level="3"]:is([data-finale=shift],[data-finale=reveal],[data-finale=ready]) .finish-seal{
left:22px}

.game[data-state=won][data-level="3"] .primary{
position:absolute;left:60px;right:0;top:0;width:calc(100% - 60px);height:44px}

.game[data-state=won][data-level="3"][data-finale=reveal] .primary{
pointer-events:none;animation:replay-enter 240ms ease-out both}

.formal-area,.demo-area{
grid-area:2 / 1}

.demo-area{
display:none;place-items:center;min-width:0;min-height:0;pointer-events:none}

.demo-board{
width:290px;max-width:100%;max-height:100%;overflow:visible}

.demo-route{
fill:none;stroke:var(--ink);stroke-width:3;stroke-linecap:round;stroke-linejoin:round}

.demo-paint{
fill:var(--paper);stroke:var(--ink);stroke-width:1.4;stroke-linejoin:round;transition:fill 130ms}

.demo-number{
font-family:FaxPrint,"Courier New",monospace;font-weight:400;font-size:28px;letter-spacing:-1.4px;stroke:var(--ink);stroke-width:.2;fill:var(--ink);text-anchor:middle;dominant-baseline:central}

.demo-paint,.demo-route,.progress-disc,.seal-disc,.seal-tick{
filter:url(#ink-edge)}

.demo-dot{
display:none}

.demo-node.filled .demo-paint{
fill:var(--path)}
.demo-node.filled .demo-number{
fill:var(--on-path)}

.demo-node.current .demo-paint{
fill:var(--hot)}
.demo-node.current .demo-number{
fill:var(--on-hot)}

.game[data-scene=feed] .formal-area,.game[data-scene=feed] .feedback{
visibility:hidden;pointer-events:none}

.game[data-scene=feed] .demo-area{
display:grid}

/* Bring the Feed title closer to its demo; the formal layout stays untouched. */
.game[data-scene=feed] .header{
transform:translateY(clamp(24px,calc(60svh - 276px),60px))}

.game[data-scene=feed] .feedback *{
pointer-events:none!important}

@keyframes cue{
0%,100%{
opacity:.35}
50%{
opacity:.65}
}

@keyframes place{
0%{
transform:scale(.96)}
65%{
transform:scale(1.025)}
100%{
transform:scale(1)}
}

@keyframes invalid{
25%{
transform:translateX(-2px)}
65%{
transform:translateX(2px)}
100%{
transform:translateX(0)}
}

@keyframes finish-ripple{
0%,100%{
transform:translateY(0)}
30%{
transform:translateY(-3px)}
60%{
transform:translateY(1px)}
}

@keyframes finish-color{
to{
fill:var(--finish-fill,var(--win))}
}

@keyframes finish-number{
to{
color:var(--finish-number,var(--ink))}
}

@keyframes finish-route{
0%{
stroke-dashoffset:100;opacity:1}
70%{
stroke-dashoffset:0;opacity:1}
100%{
stroke-dashoffset:0;opacity:0}
}

@keyframes progress-handoff{
to{
opacity:0;transform:scale(.86)}
}

@keyframes finish-seal{
0%{
opacity:0;transform:scale(.45) rotate(-12deg)}
55%{
opacity:1;transform:scale(1.08) rotate(3deg)}
100%{
opacity:1;transform:scale(1)}
}

@keyframes finish-tick{
from{
stroke-dashoffset:1}
to{
stroke-dashoffset:0}
}

@keyframes replay-enter{
from{
opacity:0;transform:translateY(4px)}
to{
opacity:1;transform:translateY(0)}
}

@media(max-width:350px){
.tiles{
gap:4px}
}

@media(max-height:520px){
.game{
padding-top:30px;grid-template-rows:42px minmax(0,1fr) 44px;gap:12px}
}

.game[data-motion=reduce] *, .game[data-motion=reduce] *::after{
animation:none!important;transition:none!important}

.game[data-motion=reduce][data-state=won] .connect-progress,.game[data-motion=reduce] #finish-line{
display:none}

.game[data-motion=reduce][data-state=won] .tile-paint path{
fill:var(--finish-fill,var(--win))}

.game[data-motion=reduce][data-state=won] .number{
color:var(--finish-number,var(--ink))}

@media(prefers-reduced-motion:reduce){
*,*::after{
animation:none!important;transition:none!important}
.game[data-state=won] .connect-progress,#finish-line{
display:none!important}
.game[data-state=won] .tile-paint path{
fill:var(--finish-fill,var(--win))}
.game[data-state=won] .number{
color:var(--finish-number,var(--ink))}
}



/* Review-only calipers. Never intercept pointer input or affect game layout. */
.layout-measurements{
position:fixed;inset:0;width:100%;height:100%;z-index:45;pointer-events:none;display:none;overflow:visible}

:root[data-measure=true] .layout-measurements{
display:block}

.layout-measurements .measure-edge{
stroke:#37154b;stroke-width:1;stroke-dasharray:3 3;opacity:.7}

.layout-measurements .measure-bracket{
stroke:#37154b;stroke-width:1.3;fill:none}

.layout-measurements .measure-tag{
fill:#fff8ef;stroke:#37154b;stroke-width:.7}

.layout-measurements text{
font:11px Arial,"PingFang SC",sans-serif;fill:#37154b;text-anchor:middle;dominant-baseline:middle}


/* Cumulative theme highlights; the original success seal remains intact. */
.connect-progress{
width:112px;height:28px;margin:-14px 0 0 -56px;display:flex;align-items:center;justify-content:center;gap:13px}
.level-square{
width:24px;height:24px;flex:0 0 24px;border:2px solid var(--ink);background:#fff;box-sizing:border-box;transform:rotate(-2deg)}
.level-square:nth-child(2){
transform:rotate(1deg)}
.level-square:nth-child(3){
transform:rotate(-1deg)}
.level-square[data-active=true],.level-square[data-complete=true]{
background:var(--current-level-theme)}


/* Keep the board and result controls inside short landscape viewports. */
@media(max-height:459px){
.game{
min-height:0;height:100svh;padding-top:calc(30px + var(--safe-top));padding-bottom:calc(50px + var(--safe-bottom));grid-template-rows:36px minmax(0,1fr) 44px;gap:10px}
.number{
min-width:0;min-height:0;font-size:clamp(18px,6vh,28px)}
}


@font-face{
font-family:FloraJP;src:url("./assets/flora-jp.woff");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}
body,button,input,textarea,select{
font-family:FloraJP,system-ui,sans-serif}
h1,h2,h3{
font-family:FloraJP,system-ui,sans-serif}
html[lang=ja]{
line-break:strict}
`,Im=`<svg class="print-filters" aria-hidden="true"><defs><filter id="ink-edge" x="-8%" y="-8%" width="116%" height="116%"><feTurbulence type="fractalNoise" baseFrequency=".58 .31" numOctaves="2" seed="17" result="paper"/><feDisplacementMap in="SourceGraphic" in2="paper" scale=".72" xChannelSelector="R" yChannelSelector="G"/></filter></defs></svg>
  <main class="game" id="game" data-state="idle" aria-label="\u6570\u5B57\u3064\u306A\u304E\u30D1\u30BA\u30EB">
    
    <header class="header">
      <h1>\u6570\u5B57\u3092\u3064\u306A\u3054\u3046</h1>
    </header>
    <section class="board-area formal-area" aria-label="\u96A3\u306E\u30DE\u30B9\u3092\u6570\u5B57\u306E\u9806\u306B\u3064\u306A\u3054\u3046\u3002\u9006\u306B\u306A\u305E\u308B\u3068\u623B\u308C\u307E\u3059\u30021\u3092\u30BF\u30C3\u30D7\u3057\u3066\u6700\u521D\u304B\u3089\u3002">
      <div class="board" id="board">
        <svg class="connections" viewBox="0 0 100 100" aria-hidden="true"><polyline id="path-line"/><polyline id="finish-line" pathLength="100"/></svg>
        <div class="tiles" id="tiles"></div>
      </div>
    </section>
    <footer class="feedback">
      <div class="connect-progress" role="img" aria-label="\u30B9\u30C6\u30FC\u30B81 / 3"><span class="level-square" data-step="1"></span><span class="level-square" data-step="2"></span><span class="level-square" data-step="3"></span></div>
      <div class="finish-seal" aria-hidden="true"><svg viewBox="0 0 64 64"><path class="seal-disc" d="M33 6C48 5 59 17 57 33S45 60 29 57 5 44 7 28 18 6 33 6Z"/><path class="seal-tick" pathLength="1" d="m19 32 9 10 18-22"/></svg></div>
      <button id="replay" class="primary" type="button" hidden>\u3082\u3046\u4E00\u5EA6</button>
    </footer>
    <p id="message" class="sr-only" role="status" aria-live="polite"></p>
  </main>
  <noscript>JavaScript\u3092\u6709\u52B9\u306B\u3057\u3066\u304F\u3060\u3055\u3044\u3002</noscript>`,Zf={"\u96A3\u306E\u30DE\u30B9\u3092\u6570\u5B57\u306E\u9806\u306B\u3064\u306A\u3054\u3046\u3002\u9006\u306B\u306A\u305E\u308B\u3068\u623B\u308C\u307E\u3059\u30021\u3092\u30BF\u30C3\u30D7\u3057\u3066\u6700\u521D\u304B\u3089\u3002":"LABEL_1",\u6570\u5B57\u3064\u306A\u304E\u30D1\u30BA\u30EB:"LABEL_2","JavaScript\u3092\u6709\u52B9\u306B\u3057\u3066\u304F\u3060\u3055\u3044\u3002":"LABEL_3","\u30B9\u30C6\u30FC\u30B81 / 3":"LABEL_4",\u3082\u3046\u4E00\u5EA6:"LABEL_5",\u6570\u5B57\u3092\u3064\u306A\u3054\u3046:"GAME_TITLE"};function Fm(e,t){let n=r=>t[Zf[r]]??r;for(let r of e.querySelectorAll("*")){for(let i of["aria-label","alt","title","placeholder"])r.hasAttribute(i)&&r.setAttribute(i,n(r.getAttribute(i)));for(let i of r.childNodes)i.nodeType===Node.TEXT_NODE&&Zf[i.data.trim()]&&(i.data=n(i.data.trim()))}}async function Dm(e,t){let n=Object.fromEntries((t.texts||[]).map(l=>[l.id,l.value]));for(let[l,o]of Object.entries({"data-palette":"violet",lang:"ja"}))document.documentElement.setAttribute(l,o);for(let[l,o]of Object.entries({}))document.body.setAttribute(l,o);document.title=n.GAME_TITLE||"\u6570\u5B57\u3092\u3064\u306A\u3054\u3046",e.setAttribute("aria-label",document.title);let r=document.createElement("style");r.textContent=jm,e.appendChild(r),qf(e,Im),Fm(e,n);let i=document.createElement("meta");i.name="theme-color",document.head.append(i),function(){(()=>{let o=!1;try{let s=new URLSearchParams(location.search);o=parent!==window&&/^https?:$/.test(location.protocol)&&s.getAll("phost").length===1&&s.get("phost")==="1"&&s.getAll("psession").length===1&&/^[a-f0-9]{32}$/.test(s.get("psession")||"")&&new URL(document.referrer).origin===location.origin}catch{}document.getElementById("game").dataset.scene=o?"feed":"play"})()}(),function(){let o={};(function(s,u){s.PlayableHostV1=u})(typeof window=="object"?window:globalThis,function(u,f){"use strict";let g=!1,v="",h=!1;try{let S=new URLSearchParams(u.location.search);v=S.get("psession")||"",g=u.parent!==u&&/^https?:$/.test(u.location.protocol)&&S.getAll("phost").length===1&&S.get("phost")==="1"&&S.getAll("psession").length===1&&/^[a-f0-9]{32}$/.test(v)&&new URL(u.document.referrer).origin===u.location.origin}catch{g=!1}function k(S){u.parent.postMessage({channel:"playable-host",version:1,type:S,session:v,phase:f.phase(),capabilities:["activity-v1"]},u.location.origin)}function E(S){var d;let M=S.data;S.source!==u.parent||S.origin!==u.location.origin||!M||typeof M!="object"||Array.isArray(M)||M.channel!=="playable-host"||M.version!==1||M.session!==v||(M.type==="activity"&&typeof M.active=="boolean"&&((d=f.activity)==null||d.call(f,M.active,h)),M.type==="init"?k("ready"):M.type==="start"&&["tap-to-play","original-view"].includes(M.reason)&&(h||(h=!0,f.start()),k("started")))}return g&&(u.addEventListener("message",E),k("ready")),Object.freeze({enabled:g,get requested(){return h}})})}(),function(){(()=>{let o=document.querySelector(".game"),s=o.querySelector("h1"),u=o.querySelector(".board"),f=o.querySelector(".feedback"),g=o.querySelector(".connect-progress"),v=document.documentElement,h=document.createElementNS("http://www.w3.org/2000/svg","svg");h.classList.add("layout-measurements"),h.setAttribute("aria-hidden","true"),e.append(h),v.dataset.measure=String(new URLSearchParams(location.search).get("measure")==="1");let k=0,E=0;function S(){k=0;let d=s.getBoundingClientRect(),a=(o.dataset.state==="won"?f:g).getBoundingClientRect(),p=u.getBoundingClientRect(),y=(d.bottom+a.top-p.top-p.bottom)/2;Math.abs(y)>.005&&(E+=y,u.style.setProperty("--board-balance",`${E}px`),p=u.getBoundingClientRect());let _=p.top-d.bottom,T=a.top-p.bottom;Object.assign(u.dataset,{gapTop:_.toFixed(3),gapBottom:T.toFixed(3)}),h.setAttribute("viewBox",`0 0 ${innerWidth} ${innerHeight}`);let N=p.left,L=p.right,z=Math.min(innerWidth-12,L+15),R=(N+L)/2,Ne=(Te,ln,hl)=>{let $r=(Te+ln)/2;return`<path class="measure-edge" d="M${N} ${Te}H${z}M${N} ${ln}H${z}"/><path class="measure-bracket" d="M${z-4} ${Te}h8M${z} ${Te}V${ln}M${z-4} ${ln}h8"/><rect class="measure-tag" x="${R-47}" y="${$r-8}" width="94" height="16" rx="3"/><text x="${R}" y="${$r+.5}">${hl}</text>`};Xf(h,Ne(d.bottom,p.top,`\u4E0A ${_.toFixed(1)} px`)+Ne(p.bottom,a.top,`\u4E0B ${T.toFixed(1)} px`)),h.style.visibility=o.dataset.scene==="feed"?"hidden":"visible"}function M(){k||(k=requestAnimationFrame(S))}new ResizeObserver(M).observe(o),new ResizeObserver(M).observe(u),new ResizeObserver(M).observe(s),new ResizeObserver(M).observe(f),new MutationObserver(M).observe(o,{attributes:!0,attributeFilter:["data-state","data-scene","data-level","data-finale"]}),document.fonts.ready.then(M),addEventListener("resize",M),addEventListener("message",d=>{var a;d.source!==parent||d.origin!==location.origin||((a=d.data)==null?void 0:a.channel)!=="coinnects-local-review"||d.data.type!=="measure"||(v.dataset.measure=String(d.data.value===!0),M())}),M()})()}(),await async function(){var o=[[{id:"easy-01",cols:5,rows:5,active:[0,1,2,7,8,9,14,13,12,11,16,21,22,23],start:0,fixed:{9:6,11:10}},{id:"easy-02",cols:5,rows:5,active:[0,1,2,3,4,9,11,14,16,17,18,19,23,24],start:0,fixed:{9:6,23:10}},{id:"easy-03",cols:5,rows:5,active:[0,1,5,6,10,15,17,18,19,20,21,22,23,24],start:0,fixed:{15:6,23:12}},{id:"easy-04",cols:5,rows:5,active:[0,1,2,3,4,7,8,9,12,13,14,19,23,24],start:0,fixed:{4:5,13:10}}],[{id:"medium-01",cols:5,rows:5,active:[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,17,18,19,23,24],start:4,fixed:{0:7,8:15}},{id:"medium-02",cols:5,rows:5,active:[0,1,2,3,4,5,7,8,9,10,13,14,15,18,19,20,21,22,23,24],start:4,fixed:{14:7,21:14}},{id:"medium-03",cols:5,rows:5,active:[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,18,19,20,21],start:4,fixed:{3:8,12:15}},{id:"medium-04",cols:5,rows:5,active:[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,20,21,22,23],start:4,fixed:{11:14,13:6}}],[{id:"hard-01",cols:5,rows:5,active:[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24],start:0,fixed:{9:14,10:7,15:20}},{id:"hard-02",cols:5,rows:5,active:[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24],start:0,fixed:{6:21,9:8,12:15}},{id:"hard-03",cols:5,rows:5,active:[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24],start:0,fixed:{4:7,5:14,23:20}},{id:"hard-04",cols:5,rows:5,active:[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24],start:0,fixed:{5:20,8:13,9:6}}]],s=c=>Object.freeze({...c,active:Object.freeze([...c.active]),fixed:Object.freeze({...c.fixed})}),u=Object.freeze(o.map(c=>s(c[0])));function f(c,m){let x=m%4,O=m>=4,P=I=>{let j=I%c.cols,B=Math.floor(I/c.cols);O&&(j=c.cols-1-j);for(let b=0;b<x;b++)[j,B]=[c.rows-1-B,j];return B*c.cols+j};return s({...c,orientation:m,active:c.active.map(P).sort((I,j)=>I-j),start:P(c.start),fixed:Object.fromEntries(Object.entries(c.fixed).map(([I,j])=>[P(Number(I)),j]))})}function g(c=[],m=Math.random){let x=Array.isArray(c)?c:[],O=o.map((P,I)=>{let j=P.filter(b=>b.id!==x[I]),B=j[Math.floor(m()*j.length)];return f(B,Math.floor(m()*8))});return Object.freeze({levels:Object.freeze(O),ids:Object.freeze(O.map(P=>P.id))})}function v(c,m,x=5){return!Number.isInteger(c)||!Number.isInteger(m)||!Number.isInteger(x)||x<1||c<0||m<0?!1:Math.abs(c%x-m%x)+Math.abs(Math.floor(c/x)-Math.floor(m/x))===1}function h(c,m,x){return c.fixed[m]!==void 0&&c.fixed[m]!==x?"fixed-step":Object.entries(c.fixed).some(([O,P])=>P===x&&Number(O)!==m)?"missed-fixed":null}function k(c,m){if(!Array.isArray(m)||m.length>c.active.length||m.length&&m[0]!==c.start)return!1;let x=new Set;return m.every((O,P)=>!Number.isInteger(O)||!c.active.includes(O)||x.has(O)||h(c,O,P+1)||P>0&&!v(m[P-1],O,c.cols)?!1:(x.add(O),!0))}function E(c,m,x){if(!k(c,m))return{kind:"invalid",reason:"invalid-path"};if(!Number.isInteger(x)||!c.active.includes(x))return{kind:"invalid",reason:"inactive"};if(!m.length)return x!==c.start?{kind:"invalid",reason:"start-required"}:{kind:"advance",reason:"advance",path:[x],won:c.active.length===1};let O=m[m.length-1];if(x===O)return{kind:"same",reason:"same"};if(m.length>1&&x===m[m.length-2])return{kind:"undo",reason:"undo",path:m.slice(0,-1),won:!1};if(m.includes(x))return{kind:"invalid",reason:"visited"};if(!v(O,x,c.cols))return{kind:"invalid",reason:"not-adjacent"};let P=h(c,x,m.length+1);if(P)return{kind:"invalid",reason:P};let I=[...m,x],j=I.length===c.active.length;return{kind:"advance",reason:j?"complete":"advance",path:I,won:j}}function S(c,m){let x=new Set(c.active),O=new Set(m),P=[...m],I=new Map(c.active.map(U=>[U,c.active.filter($=>v(U,$,c.cols))])),j=new Set,B=new Map(c.active.map((U,$)=>[U,$])),b=(U,$)=>Math.abs(U%c.cols-$%c.cols)+Math.abs(Math.floor(U/c.cols)-Math.floor($/c.cols)),ne=()=>{if(P.length===x.size)return[...P];let U=P[P.length-1];for(let[ze,Ge]of Object.entries(c.fixed)){if(Ge<=P.length)continue;let uu=Ge-P.length,au=b(U,Number(ze));if(au>uu||(uu-au)%2!==0)return null}let $=new Set([U]),Ye=[U];for(let ze=0;ze<Ye.length;ze++)for(let Ge of I.get(Ye[ze]))(!O.has(Ge)||Ge===U)&&!$.has(Ge)&&($.add(Ge),Ye.push(Ge));if($.size!==x.size-P.length+1)return null;let ou=0n;for(let ze of O)ou|=1n<<BigInt(B.get(ze));let su=`${U}:${ou}`;if(j.has(su))return null;for(let ze of I.get(U)){if(O.has(ze)||h(c,ze,P.length+1))continue;P.push(ze),O.add(ze);let Ge=ne();if(Ge)return Ge;O.delete(ze),P.pop()}return j.add(su),null};return ne()}function M(c,m){if(!k(c,m)||m.length===c.active.length)return null;if(!m.length)return c.start;let x=S(c,m);return x?x[m.length]:m.length>1?m[m.length-2]:null}var d=.16,a=8,p=.004,y=[[1,.82],[2.71,.12],[4.13,.045]],_=[261.6256,293.6648,329.6276,391.9954,440,523.2511,587.3295,659.2551],T=[[0,391.9954,.12,.46],[.065,523.2511,.14,.5],[.13,659.2551,.16,.54],[.24,523.2511,.48,.42],[.24,659.2551,.48,.42],[.24,783.9909,.52,.5],[.66,1046.5023,.22,.66],[.96,1046.5023,.54,.62]],N=class{constructor(){var c,m;this._context=null,this._master=null,this._muted=!1,this._voices=new Set,this._unlocking=null,this._lastStep=-1/0,this._lastError=-1/0,this._onVisibility=()=>{var x;(x=globalThis.document)!=null&&x.hidden&&this.stop()},(c=globalThis.document)==null||c.addEventListener("visibilitychange",this._onVisibility),(m=globalThis.addEventListener)==null||m.call(globalThis,"pagehide",()=>this.stop())}async unlock(){if(this._unlocking)return this._unlocking;this._unlocking=(async()=>{try{let c=globalThis.AudioContext||globalThis.webkitAudioContext;return c?((!this._context||this._context.state==="closed")&&(this._context=new c({latencyHint:"interactive"}),this._master=this._context.createGain(),this._master.gain.value=this._muted?0:d,this._master.connect(this._context.destination)),this._context.state!=="running"&&await this._context.resume(),this._context.state==="running"):!1}catch{return!1}})();try{return await this._unlocking}finally{this._unlocking=null}}get status(){var c;return{ready:((c=this._context)==null?void 0:c.state)==="running",muted:this._muted,activeVoices:this._voices.size}}setMuted(c){if(this._muted=!!c,this._muted&&this.stop(),this._master){let m=this._context.currentTime;this._master.gain.cancelScheduledValues(m),this._master.gain.setValueAtTime(this._muted?0:d,m)}}_canPlay(){var c;return this.status.ready&&!this._muted&&!((c=globalThis.document)!=null&&c.hidden)}_endVoice(c){if(this._voices.delete(c)){for(let m of c.oscillators){m.onended=null;try{m.stop()}catch{}m.disconnect()}for(let m of c.gains)m.disconnect()}}_note(c,m,x,O=0,P=y){if(!this._canPlay())return;for(;this._voices.size>=a;)this._endVoice(this._voices.values().next().value);let I=this._context,j=I.currentTime+O,B={oscillators:[],gains:[]};this._voices.add(B);for(let[b,ne]of P){let U=I.createOscillator(),$=I.createGain(),Ye=Math.max(1e-4,x*ne);U.type="sine",U.frequency.setValueAtTime(c*b*1.006,j),U.frequency.linearRampToValueAtTime(c*b,j+.045),$.gain.setValueAtTime(0,j),$.gain.linearRampToValueAtTime(Ye,j+p),$.gain.exponentialRampToValueAtTime(1e-4,j+m-.012),$.gain.linearRampToValueAtTime(0,j+m),U.connect($),$.connect(this._master),B.oscillators.push(U),B.gains.push($),U.start(j),U.stop(j+m+.002)}B.oscillators[0].onended=()=>this._endVoice(B)}step(c){if(!this._canPlay())return;let m=this._context.currentTime;if(m-this._lastStep<.028)return;this._lastStep=m;let x=((Math.floor(Number(c)||0)-1)%_.length+_.length)%_.length;this._note(_[x],.2,.55)}error(){if(!this._canPlay())return;let c=this._context.currentTime;c-this._lastError<.18||(this._lastError=c,this._note(196,.1,.35,0,[[1,.9],[2,.05]]),this._note(174.6141,.12,.26,.085,[[1,.9],[2,.05]]))}win(){if(this.stop(),!!this._canPlay())for(let[c,m,x,O]of T)this._note(m,x,O,c)}stop(){for(let c of[...this._voices])this._endVoice(c);this._lastStep=-1/0,this._lastError=-1/0}},L=class{constructor(c,{now:m=()=>globalThis.performance.now(),setTimeout:x=(P,I)=>globalThis.setTimeout(P,I),clearTimeout:O=P=>globalThis.clearTimeout(P)}={}){if(typeof c!="function")throw new TypeError("onAdvance must be a function");this._onAdvance=c,this._now=m,this._setTimeout=x,this._clearTimeout=O,this._timer=null,this._token=0,this._pending=!1,this._paused=!1,this._remaining=0,this._deadline=0}get pending(){return this._pending}start(c,m=!1){if(!Number.isFinite(c)||c<0)throw new RangeError("delay must be a finite nonnegative number");this.cancel(),this._pending=!0,this._paused=!!m,this._remaining=c,this._paused||this._arm(c)}pause(){!this._pending||this._paused||(this._remaining=Math.max(0,this._deadline-this._now()),this._paused=!0,this._clearTimer())}resume(){!this._pending||!this._paused||(this._paused=!1,this._arm(Math.max(300,this._remaining)))}cancel(){this._clearTimer(),this._pending=!1,this._paused=!1,this._remaining=0,this._deadline=0}_clearTimer(){this._token++,this._timer!==null&&this._clearTimeout(this._timer),this._timer=null}_arm(c){let m=++this._token;this._remaining=c,this._deadline=this._now()+c,this._timer=this._setTimeout(()=>{m!==this._token||!this._pending||this._paused||(this.cancel(),this._onAdvance())},c)}},z=Object.freeze([5,6,7,8,13,12,11,10,15,16,17,18]),R=Object.freeze({id:"idle-only-12",cols:5,rows:5,start:5,active:Object.freeze([...z].sort((c,m)=>c-m)),fixed:Object.freeze({13:5,15:9})}),Ne=class{constructor(c,{setTimeout:m=(O,P)=>globalThis.setTimeout(O,P),clearTimeout:x=O=>globalThis.clearTimeout(O)}={}){this.frame=c,this.schedule=m,this.clear=x,this.timer=null,this.epoch=0,this.running=!1,this.step=1}start({reduced:c=!1}={}){this.stop(),this.running=!0,this.step=c?z.length:1,this.frame(z.slice(0,this.step),!1),c||this.arm(750)}arm(c){let m=this.epoch;this.timer=this.schedule(()=>{!this.running||m!==this.epoch||(this.timer=null,this.step=this.step===z.length?1:this.step+1,this.frame(z.slice(0,this.step),this.step===z.length),this.arm(this.step===z.length?2600:this.step===1?750:390))},c)}stop(){this.running=!1,this.epoch++,this.timer!==null&&this.clear(this.timer),this.timer=null}},Te="http://www.w3.org/2000/svg",ln=["M4 3 Q30 1 60 4 L61 31 L59 60 Q30 62 3 59 L2 32 Z","M3 4 Q32 2 60 3 L61 34 L59 61 Q30 59 3 60 Z"];function hl(c){let m=document.createElement("div");m.className="demo-area",m.setAttribute("aria-hidden","true"),m.inert=!0;let x=document.createElementNS(Te,"svg");x.classList.add("demo-board"),x.setAttribute("viewBox","0 0 268 200");let O=document.createElementNS(Te,"polyline");O.classList.add("demo-route"),x.append(O);let P=new Map,I=new Map;for(let j of R.active){let B=j%5*68,b=(Math.floor(j/5)-1)*68,ne=document.createElementNS(Te,"g");ne.classList.add("demo-node"),ne.dataset.demoIndex=j,ne.setAttribute("transform",`translate(${B} ${b})`);let U=document.createElementNS(Te,"path");U.classList.add("demo-paint"),U.setAttribute("d",ln[j%2]);let $=document.createElementNS(Te,"circle");$.classList.add("demo-dot"),$.setAttribute("cx","32"),$.setAttribute("cy","32"),$.setAttribute("r","2");let Ye=document.createElementNS(Te,"text");Ye.classList.add("demo-number"),Ye.setAttribute("x","32"),Ye.setAttribute("y","32"),ne.append(U,$,Ye),x.append(ne),P.set(j,{g:ne,text:Ye}),I.set(j,[B+32,b+32])}return m.append(x),c.append(m),j=>{P.forEach(({g:B,text:b},ne)=>{let U=j.indexOf(ne),$=R.fixed[ne];B.classList.toggle("filled",U>=0),B.classList.toggle("fixed",!!$),B.classList.toggle("current",ne===j.at(-1)),b.textContent=U>=0?U+1:$||""}),O.setAttribute("points",j.map(B=>I.get(B).join(",")).join(" ")),x.dataset.step=j.length}}var $r=Object.freeze(["violet","lime","cream"]),bf=Object.freeze({violet:"#ad79d9",lime:"#b6ed24",cream:"#fff4d5"}),De=null;function Ws(){De&&parent!==window&&parent.postMessage({channel:"coinnects-local-review",type:"palette-applied",...De},location.origin)}function ed({scene:c,level:m}){let x=c==="feed"?"violet":$r[m-1]||"violet";document.documentElement.dataset.palette=x,document.querySelector('meta[name="theme-color"]').content=bf[x],!((De==null?void 0:De.scene)===c&&(De==null?void 0:De.level)===m&&(De==null?void 0:De.palette)===x)&&(De={scene:c,level:m,palette:x},Ws())}addEventListener("message",c=>{var m;c.source!==parent||c.origin!==location.origin||((m=c.data)==null?void 0:m.channel)!=="coinnects-local-review"||(c.data.type==="palette-status"&&Ws(),c.data.type==="mute"&&typeof c.data.value=="boolean"&&dispatchEvent(new CustomEvent("coinnects-mute",{detail:c.data.value})))});var A=Object.fromEntries(["game","board","tiles","path-line","finish-line","message","replay"].map(c=>[c,document.getElementById(c)])),Ks="playable-history:10b:v4.3:",Ys=(c,m)=>{try{return JSON.parse(localStorage.getItem(Ks+c))??m}catch{return m}},Gs=(c,m)=>{try{localStorage.setItem(Ks+c,JSON.stringify(m))}catch{}},Xs=Ys("last-puzzles",[]),Vr=Ys("muted",!1),on=null,te=0,Le=[],td=[],se="idle",Zs=0,qs=null,vl=!0,Ae="none",ue=!1,nd=hl(A.game),Js=document.querySelector(".formal-area"),bs=document.querySelector(".feedback"),$n=[],sn=null,Vn=!1,eu=0,Bn=null,Qn=new Set,un=new Map,Pe=new N,tu=matchMedia("(prefers-reduced-motion: reduce)"),Ke=()=>tu.matches||new URLSearchParams(location.search).get("motion")==="reduce",Hn=()=>on?on[te]:R,Br=new L(()=>{se==="won"&&te<2&&Yn(te+1)}),an=new L(()=>{se!=="won"||te!==2||(Ae==="confirm"?(Ae="shift",rt(),an.start(Ke()?200:420,document.hidden)):Ae==="shift"?(Ae="reveal",rt(),an.start(Ke()?0:240,document.hidden)):Ae==="reveal"&&(Ae="ready",rt()))}),gl=(c,m)=>{let x=setTimeout(()=>{Qn.delete(x),c()},m);return Qn.add(x),x};function yl(){Qn.forEach(clearTimeout),Qn.clear(),Bn=null}function Wn(){let c=sn;sn=null,Vn=!1,c!==null&&A.board.hasPointerCapture(c)&&A.board.releasePointerCapture(c)}function Kn(c="",m=!1){Bn&&(clearTimeout(Bn),Qn.delete(Bn)),A.message.textContent=c,m&&(Bn=gl(()=>Kn(),1700))}function rd(){un.clear(),A.tiles.replaceChildren();let c=Hn();for(let m=0;m<25;m++){let x=c.active.includes(m),O=document.createElement(x?"button":"div");O.className=x?"tile":"ghost",x?(O.type="button",O.dataset.index=m,Xf(O,`<svg class="tile-paint" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="${["M4 4 Q23 2 48 4 T96 3 Q98 26 96 49 T97 96 Q73 98 48 96 T3 97 Q1 74 3 49 T4 4Z","M3 5 Q25 2 50 3 T96 4 Q95 28 97 50 T96 97 Q75 95 50 97 T4 95 Q2 72 4 48 T3 5Z","M4 3 Q28 5 49 3 T96 4 Q98 25 96 49 T95 97 Q70 98 49 96 T3 96 Q4 70 2 49 T4 3Z","M3 4 Q26 3 50 5 T97 3 Q96 28 97 51 T96 96 Q72 95 51 98 T4 96 Q2 74 4 51 T3 4Z"][m%4]}"/><path class="edge" d="M7 5 Q25 3 43 5 M96 12 Q95 32 97 47 M88 96 Q67 94 53 97 M4 84 Q5 68 3 58"/><path class="current-frame" d="M10 10 Q51 9 90 10 L89 49 L90 89 Q51 91 10 89 L11 50 Z"/></svg><span class="number"></span>`),un.set(m,O)):O.setAttribute("aria-hidden","true"),A.tiles.append(O)}}function rt(){if(A.game.dataset.scene=ue?"play":"feed",ed({scene:A.game.dataset.scene,level:te+1}),Js.inert=!ue,bs.inert=!ue,Js.setAttribute("aria-hidden",String(!ue)),bs.setAttribute("aria-hidden",String(!ue)),!on){A.game.dataset.state="idle",A.game.dataset.motion=Ke()?"reduce":"full";return}let c=Hn(),m=se==="idle"?td:Le,x=A.game.querySelector(".connect-progress");x.style.setProperty("--current-level-theme",["#e1f04b","#fff22b","#3451d8"][te]),x.setAttribute("aria-label","\u30B9\u30C6\u30FC\u30B8 "+(te+1)+" / 3");for(let P of x.children){let I=Number(P.dataset.step)-1,j=I<te||I===te&&se==="won";P.dataset.active=String(I===te),P.dataset.complete=String(j),P.textContent=""}A.game.style.setProperty("--connect-progress",String(100*Math.max(0,m.length-1)/Math.max(1,c.active.length-1))),Object.assign(A.game.dataset,{state:se,level:se==="idle"?"0":String(te+1),puzzle:c.id,formalRunCount:String(Zs),finale:Ae,motion:Ke()?"reduce":"full"}),A.replay.hidden=!(se==="won"&&te===2&&["reveal","ready"].includes(Ae)),A.replay.disabled=Ae!=="ready",A.game.setAttribute("aria-label",se==="idle"?"\u6570\u5B57\u3064\u306A\u304E\u306E\u904A\u3073\u65B9":`\u6570\u5B57\u3064\u306A\u304E\u3001\u30B9\u30C6\u30FC\u30B8 ${te+1} / 3`),un.forEach((P,I)=>{let j=m.indexOf(I),B=j>=0,b=c.fixed[I],ne=vl&&se==="playing"&&te===0&&Le.length===1&&I===qs;for(let[U,$]of Object.entries({filled:B,empty:!B&&!b,fixed:!!b,current:I===m.at(-1),"entry-cue":ne,start:I===c.start}))P.classList.toggle(U,$);P.disabled=se!=="playing",P.querySelector(".number").textContent=B?j+1:b||(ne?"2":""),P.style.setProperty("--wave",`${Math.max(0,j)*22}ms`),P.setAttribute("aria-label",`\u30DE\u30B9 ${I+1}${b?`\u3001\u5FC5\u8981\u306A\u6570\u5B57\u306F ${b}`:""}${B?`\u3001\u3064\u306A\u3044\u3060\u6570\u5B57\u306F ${j+1}`:""}${ne?"\u3001\u6B21\u306E\u30DE\u30B9\u30672\u306B\u3064\u306A\u3050":""}${I===c.start?"\u3001\u30BF\u30C3\u30D7\u3067\u3084\u308A\u76F4\u3057":""}`)});let O=m.map(P=>{let I=un.get(P);return`${(I.offsetLeft+I.offsetWidth/2)/A.tiles.clientWidth*100},${(I.offsetTop+I.offsetHeight/2)/A.tiles.clientHeight*100}`}).join(" ");A["path-line"].setAttribute("points",O),A["finish-line"].setAttribute("points",O)}function wl(){let c=g(Xs);Xs=c.ids,Gs("last-puzzles",c.ids),on=c.levels,Zs++,vl=!0}function Yn(c=te){an.cancel(),Ae="none",Br.cancel(),yl(),Pe.stop(),Wn(),te=c,se="playing",Le=[Hn().start],qs=M(Hn(),Le),rd(),rt(),Kn()}function kl(){Br.pause(),an.pause(),Wn(),Pe.stop();let c=A.game.getAnimations({subtree:!0}).filter(m=>m.playState==="running");for(let m of c)m.pause(),$n.includes(m)||$n.push(m)}function Sl(){$n.forEach(c=>{try{c.play()}catch{}}),$n=[],Br.resume(),an.resume()}function nu(c){ue!==c&&(ue=c,c?(ct.stop(),Pe.stop(),document.hidden||Sl()):(kl(),document.hidden||ct.start({reduced:Ke()})),rt())}function ru(){nu(!0),!on&&(ct.stop(),wl(),Yn(0))}function iu(c){if(!ue||se!=="playing")return;let m=Hn();if(c===m.start&&Le.length>2){Yn(),Pe.step(1);return}let x=E(m,Le,c);if(x.kind==="same")return;if(x.kind==="invalid"){let P=un.get(c);if(!P)return;P.classList.remove("invalid"),P.offsetWidth,P.classList.add("invalid"),gl(()=>P.classList.remove("invalid"),300),Pe.error(),Kn(x.reason==="visited"?"1\u30DE\u30B9\u305A\u3064\u306A\u305E\u3063\u3066\u623B\u308D\u3046\u3002":x.reason==="missed-fixed"?`\u9806\u756A\u306B ${Le.length+1} \u307E\u3067\u3064\u306A\u3054\u3046\u3002`:m.fixed[c]&&m.fixed[c]!==Le.length+1?`\u9806\u756A\u306B ${m.fixed[c]} \u307E\u3067\u3064\u306A\u3054\u3046\u3002`:"\u96A3\u306E\u30DE\u30B9\u306B\u3064\u306A\u3054\u3046\u3002",!0);return}x.kind==="advance"&&(vl=!1),Le=x.path,rt(),Kn(`\u3064\u306A\u3044\u3060\u6570 ${Le.length}.`),Pe.step(Le.length);let O=un.get(c);O.classList.remove("just-filled"),O.offsetWidth,O.classList.add("just-filled"),gl(()=>O.classList.remove("just-filled"),200),x.won&&(se="won",Ae=te===2?"confirm":"none",Wn(),yl(),rt(),Kn("\u5168\u90E8\u3064\u306A\u304C\u3063\u305F\uFF01"),Pe.win(),te<2?Br.start(3400,document.hidden):an.start(Ke()?1200:2100,document.hidden))}A.replay.addEventListener("click",()=>{ue&&se==="won"&&te===2&&Ae==="ready"&&(wl(),Yn(0))}),A.tiles.addEventListener("click",c=>{if(!ue||performance.now()<eu)return;let m=c.target.closest("[data-index]");m&&(Pe.unlock(),iu(Number(m.dataset.index)))}),A.board.addEventListener("pointerdown",c=>{if(!ue||c.isPrimary===!1||se!=="playing")return;let m=c.target.closest("[data-index]");!m||Number(m.dataset.index)!==Le.at(-1)||(Pe.unlock(),sn=c.pointerId,Vn=!1,A.board.setPointerCapture(c.pointerId))}),A.board.addEventListener("pointermove",c=>{var x;if(!ue||sn!==c.pointerId||se!=="playing")return;let m=(x=document.elementFromPoint(c.clientX,c.clientY))==null?void 0:x.closest("[data-index]");m&&A.tiles.contains(m)&&Number(m.dataset.index)!==Le.at(-1)&&(Vn=!0,iu(Number(m.dataset.index)))});function lu(c){c.pointerId===sn&&(Vn&&(eu=performance.now()+80),Wn())}A.board.addEventListener("pointerup",lu),A.board.addEventListener("pointercancel",lu),A.board.addEventListener("lostpointercapture",()=>{sn=null,Vn=!1}),A.board.addEventListener("contextmenu",c=>c.preventDefault());var ct=new Ne(c=>{ue||(nd(c),c.length>1&&!Ke()&&Pe.step(c.length))}),id=window.PlayableHostV1(window,{phase:()=>ue?se:"idle",start:ru,activity:nu});Pe.setMuted(Vr),window.addEventListener("coinnects-mute",c=>{Vr=!!c.detail,Gs("muted",Vr),Pe.setMuted(Vr)}),id.enabled?(rt(),ct.start({reduced:Ke()})):ru(),new ResizeObserver(rt).observe(A.board),addEventListener("blur",()=>{Wn(),Pe.stop()}),document.addEventListener("visibilitychange",()=>{document.hidden?(ct.stop(),kl()):ue?Sl():ct.start({reduced:Ke()})}),addEventListener("pagehide",()=>{ct.stop(),kl(),yl()}),addEventListener("pageshow",c=>{c.persisted&&on&&($n=[],wl(),Yn(0)),document.hidden||(ue?Sl():ct.start({reduced:Ke()}))}),tu.addEventListener("change",()=>{ue||ct.start({reduced:Ke()}),rt()})}()}function Am(){let e=ml.useRef(null);return ml.useLayoutEffect(()=>{let t=!0;return fetch("./game.config.json",{cache:"no-store"}).then(n=>n.json()).then(n=>{if(t)return Dm(e.current,n)}).catch(n=>{t&&(console.error(n),e.current.textContent="\u30B2\u30FC\u30E0\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093\u3067\u3057\u305F\u3002")}),()=>{t=!1}},[]),(0,Hs.jsx)("div",{className:"game-scene-root",ref:e,style:{display:"contents"}})}Jf.createRoot(document.getElementById("root")).render((0,Hs.jsx)(Am,{}));})();
