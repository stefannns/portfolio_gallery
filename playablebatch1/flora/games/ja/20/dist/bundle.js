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

(()=>{var bc=Object.create;var sa=Object.defineProperty;var ed=Object.getOwnPropertyDescriptor;var nd=Object.getOwnPropertyNames;var td=Object.getPrototypeOf,rd=Object.prototype.hasOwnProperty;var Ae=(e,n)=>()=>(n||e((n={exports:{}}).exports,n),n.exports);var od=(e,n,t,r)=>{if(n&&typeof n=="object"||typeof n=="function")for(let o of nd(n))!rd.call(e,o)&&o!==t&&sa(e,o,{get:()=>n[o],enumerable:!(r=ed(n,o))||r.enumerable});return e};var sr=(e,n,t)=>(t=e!=null?bc(td(e)):{},od(n||!e||!e.__esModule?sa(t,"default",{value:e,enumerable:!0}):t,e));var ka=Ae(O=>{"use strict";var vt=Symbol.for("react.element"),id=Symbol.for("react.portal"),ld=Symbol.for("react.fragment"),ad=Symbol.for("react.strict_mode"),ud=Symbol.for("react.profiler"),sd=Symbol.for("react.provider"),cd=Symbol.for("react.context"),dd=Symbol.for("react.forward_ref"),fd=Symbol.for("react.suspense"),pd=Symbol.for("react.memo"),md=Symbol.for("react.lazy"),ca=Symbol.iterator;function hd(e){return e===null||typeof e!="object"?null:(e=ca&&e[ca]||e["@@iterator"],typeof e=="function"?e:null)}var pa={isMounted:function(){return!1},enqueueForceUpdate:function(){},enqueueReplaceState:function(){},enqueueSetState:function(){}},ma=Object.assign,ha={};function Bn(e,n,t){this.props=e,this.context=n,this.refs=ha,this.updater=t||pa}Bn.prototype.isReactComponent={};Bn.prototype.setState=function(e,n){if(typeof e!="object"&&typeof e!="function"&&e!=null)throw Error("setState(...): takes an object of state variables to update or a function which returns an object of state variables.");this.updater.enqueueSetState(this,e,n,"setState")};Bn.prototype.forceUpdate=function(e){this.updater.enqueueForceUpdate(this,e,"forceUpdate")};function ga(){}ga.prototype=Bn.prototype;function Uo(e,n,t){this.props=e,this.context=n,this.refs=ha,this.updater=t||pa}var Vo=Uo.prototype=new ga;Vo.constructor=Uo;ma(Vo,Bn.prototype);Vo.isPureReactComponent=!0;var da=Array.isArray,va=Object.prototype.hasOwnProperty,Bo={current:null},ya={key:!0,ref:!0,__self:!0,__source:!0};function wa(e,n,t){var r,o={},i=null,l=null;if(n!=null)for(r in n.ref!==void 0&&(l=n.ref),n.key!==void 0&&(i=""+n.key),n)va.call(n,r)&&!ya.hasOwnProperty(r)&&(o[r]=n[r]);var a=arguments.length-2;if(a===1)o.children=t;else if(1<a){for(var u=Array(a),c=0;c<a;c++)u[c]=arguments[c+2];o.children=u}if(e&&e.defaultProps)for(r in a=e.defaultProps,a)o[r]===void 0&&(o[r]=a[r]);return{$$typeof:vt,type:e,key:i,ref:l,props:o,_owner:Bo.current}}function gd(e,n){return{$$typeof:vt,type:e.type,key:n,ref:e.ref,props:e.props,_owner:e._owner}}function Qo(e){return typeof e=="object"&&e!==null&&e.$$typeof===vt}function vd(e){var n={"=":"=0",":":"=2"};return"$"+e.replace(/[=:]/g,function(t){return n[t]})}var fa=/\/+/g;function jo(e,n){return typeof e=="object"&&e!==null&&e.key!=null?vd(""+e.key):n.toString(36)}function dr(e,n,t,r,o){var i=typeof e;(i==="undefined"||i==="boolean")&&(e=null);var l=!1;if(e===null)l=!0;else switch(i){case"string":case"number":l=!0;break;case"object":switch(e.$$typeof){case vt:case id:l=!0}}if(l)return l=e,o=o(l),e=r===""?"."+jo(l,0):r,da(o)?(t="",e!=null&&(t=e.replace(fa,"$&/")+"/"),dr(o,n,t,"",function(c){return c})):o!=null&&(Qo(o)&&(o=gd(o,t+(!o.key||l&&l.key===o.key?"":(""+o.key).replace(fa,"$&/")+"/")+e)),n.push(o)),1;if(l=0,r=r===""?".":r+":",da(e))for(var a=0;a<e.length;a++){i=e[a];var u=r+jo(i,a);l+=dr(i,n,t,u,o)}else if(u=hd(e),typeof u=="function")for(e=u.call(e),a=0;!(i=e.next()).done;)i=i.value,u=r+jo(i,a++),l+=dr(i,n,t,u,o);else if(i==="object")throw n=String(e),Error("Objects are not valid as a React child (found: "+(n==="[object Object]"?"object with keys {"+Object.keys(e).join(", ")+"}":n)+"). If you meant to render a collection of children, use an array instead.");return l}function cr(e,n,t){if(e==null)return e;var r=[],o=0;return dr(e,r,"","",function(i){return n.call(t,i,o++)}),r}function yd(e){if(e._status===-1){var n=e._result;n=n(),n.then(function(t){(e._status===0||e._status===-1)&&(e._status=1,e._result=t)},function(t){(e._status===0||e._status===-1)&&(e._status=2,e._result=t)}),e._status===-1&&(e._status=0,e._result=n)}if(e._status===1)return e._result.default;throw e._result}var le={current:null},fr={transition:null},wd={ReactCurrentDispatcher:le,ReactCurrentBatchConfig:fr,ReactCurrentOwner:Bo};function xa(){throw Error("act(...) is not supported in production builds of React.")}O.Children={map:cr,forEach:function(e,n,t){cr(e,function(){n.apply(this,arguments)},t)},count:function(e){var n=0;return cr(e,function(){n++}),n},toArray:function(e){return cr(e,function(n){return n})||[]},only:function(e){if(!Qo(e))throw Error("React.Children.only expected to receive a single React element child.");return e}};O.Component=Bn;O.Fragment=ld;O.Profiler=ud;O.PureComponent=Uo;O.StrictMode=ad;O.Suspense=fd;O.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=wd;O.act=xa;O.cloneElement=function(e,n,t){if(e==null)throw Error("React.cloneElement(...): The argument must be a React element, but you passed "+e+".");var r=ma({},e.props),o=e.key,i=e.ref,l=e._owner;if(n!=null){if(n.ref!==void 0&&(i=n.ref,l=Bo.current),n.key!==void 0&&(o=""+n.key),e.type&&e.type.defaultProps)var a=e.type.defaultProps;for(u in n)va.call(n,u)&&!ya.hasOwnProperty(u)&&(r[u]=n[u]===void 0&&a!==void 0?a[u]:n[u])}var u=arguments.length-2;if(u===1)r.children=t;else if(1<u){a=Array(u);for(var c=0;c<u;c++)a[c]=arguments[c+2];r.children=a}return{$$typeof:vt,type:e.type,key:o,ref:i,props:r,_owner:l}};O.createContext=function(e){return e={$$typeof:cd,_currentValue:e,_currentValue2:e,_threadCount:0,Provider:null,Consumer:null,_defaultValue:null,_globalName:null},e.Provider={$$typeof:sd,_context:e},e.Consumer=e};O.createElement=wa;O.createFactory=function(e){var n=wa.bind(null,e);return n.type=e,n};O.createRef=function(){return{current:null}};O.forwardRef=function(e){return{$$typeof:dd,render:e}};O.isValidElement=Qo;O.lazy=function(e){return{$$typeof:md,_payload:{_status:-1,_result:e},_init:yd}};O.memo=function(e,n){return{$$typeof:pd,type:e,compare:n===void 0?null:n}};O.startTransition=function(e){var n=fr.transition;fr.transition={};try{e()}finally{fr.transition=n}};O.unstable_act=xa;O.useCallback=function(e,n){return le.current.useCallback(e,n)};O.useContext=function(e){return le.current.useContext(e)};O.useDebugValue=function(){};O.useDeferredValue=function(e){return le.current.useDeferredValue(e)};O.useEffect=function(e,n){return le.current.useEffect(e,n)};O.useId=function(){return le.current.useId()};O.useImperativeHandle=function(e,n,t){return le.current.useImperativeHandle(e,n,t)};O.useInsertionEffect=function(e,n){return le.current.useInsertionEffect(e,n)};O.useLayoutEffect=function(e,n){return le.current.useLayoutEffect(e,n)};O.useMemo=function(e,n){return le.current.useMemo(e,n)};O.useReducer=function(e,n,t){return le.current.useReducer(e,n,t)};O.useRef=function(e){return le.current.useRef(e)};O.useState=function(e){return le.current.useState(e)};O.useSyncExternalStore=function(e,n,t){return le.current.useSyncExternalStore(e,n,t)};O.useTransition=function(){return le.current.useTransition()};O.version="18.3.1"});var pr=Ae((Wp,Sa)=>{"use strict";Sa.exports=ka()});var La=Ae(D=>{"use strict";function Ko(e,n){var t=e.length;e.push(n);e:for(;0<t;){var r=t-1>>>1,o=e[r];if(0<mr(o,n))e[r]=n,e[t]=o,t=r;else break e}}function Re(e){return e.length===0?null:e[0]}function gr(e){if(e.length===0)return null;var n=e[0],t=e.pop();if(t!==n){e[0]=t;e:for(var r=0,o=e.length,i=o>>>1;r<i;){var l=2*(r+1)-1,a=e[l],u=l+1,c=e[u];if(0>mr(a,t))u<o&&0>mr(c,a)?(e[r]=c,e[u]=t,r=u):(e[r]=a,e[l]=t,r=l);else if(u<o&&0>mr(c,t))e[r]=c,e[u]=t,r=u;else break e}}return n}function mr(e,n){var t=e.sortIndex-n.sortIndex;return t!==0?t:e.id-n.id}typeof performance=="object"&&typeof performance.now=="function"?(Ca=performance,D.unstable_now=function(){return Ca.now()}):($o=Date,Ea=$o.now(),D.unstable_now=function(){return $o.now()-Ea});var Ca,$o,Ea,je=[],nn=[],xd=1,Se=null,ne=3,vr=!1,_n=!1,wt=!1,za=typeof setTimeout=="function"?setTimeout:null,Ta=typeof clearTimeout=="function"?clearTimeout:null,_a=typeof setImmediate<"u"?setImmediate:null;typeof navigator<"u"&&navigator.scheduling!==void 0&&navigator.scheduling.isInputPending!==void 0&&navigator.scheduling.isInputPending.bind(navigator.scheduling);function qo(e){for(var n=Re(nn);n!==null;){if(n.callback===null)gr(nn);else if(n.startTime<=e)gr(nn),n.sortIndex=n.expirationTime,Ko(je,n);else break;n=Re(nn)}}function Yo(e){if(wt=!1,qo(e),!_n)if(Re(je)!==null)_n=!0,Xo(Go);else{var n=Re(nn);n!==null&&Zo(Yo,n.startTime-e)}}function Go(e,n){_n=!1,wt&&(wt=!1,Ta(xt),xt=-1),vr=!0;var t=ne;try{for(qo(n),Se=Re(je);Se!==null&&(!(Se.expirationTime>n)||e&&!Pa());){var r=Se.callback;if(typeof r=="function"){Se.callback=null,ne=Se.priorityLevel;var o=r(Se.expirationTime<=n);n=D.unstable_now(),typeof o=="function"?Se.callback=o:Se===Re(je)&&gr(je),qo(n)}else gr(je);Se=Re(je)}if(Se!==null)var i=!0;else{var l=Re(nn);l!==null&&Zo(Yo,l.startTime-n),i=!1}return i}finally{Se=null,ne=t,vr=!1}}var yr=!1,hr=null,xt=-1,Ra=5,Oa=-1;function Pa(){return!(D.unstable_now()-Oa<Ra)}function Wo(){if(hr!==null){var e=D.unstable_now();Oa=e;var n=!0;try{n=hr(!0,e)}finally{n?yt():(yr=!1,hr=null)}}else yr=!1}var yt;typeof _a=="function"?yt=function(){_a(Wo)}:typeof MessageChannel<"u"?(Ho=new MessageChannel,Na=Ho.port2,Ho.port1.onmessage=Wo,yt=function(){Na.postMessage(null)}):yt=function(){za(Wo,0)};var Ho,Na;function Xo(e){hr=e,yr||(yr=!0,yt())}function Zo(e,n){xt=za(function(){e(D.unstable_now())},n)}D.unstable_IdlePriority=5;D.unstable_ImmediatePriority=1;D.unstable_LowPriority=4;D.unstable_NormalPriority=3;D.unstable_Profiling=null;D.unstable_UserBlockingPriority=2;D.unstable_cancelCallback=function(e){e.callback=null};D.unstable_continueExecution=function(){_n||vr||(_n=!0,Xo(Go))};D.unstable_forceFrameRate=function(e){0>e||125<e?console.error("forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported"):Ra=0<e?Math.floor(1e3/e):5};D.unstable_getCurrentPriorityLevel=function(){return ne};D.unstable_getFirstCallbackNode=function(){return Re(je)};D.unstable_next=function(e){switch(ne){case 1:case 2:case 3:var n=3;break;default:n=ne}var t=ne;ne=n;try{return e()}finally{ne=t}};D.unstable_pauseExecution=function(){};D.unstable_requestPaint=function(){};D.unstable_runWithPriority=function(e,n){switch(e){case 1:case 2:case 3:case 4:case 5:break;default:e=3}var t=ne;ne=e;try{return n()}finally{ne=t}};D.unstable_scheduleCallback=function(e,n,t){var r=D.unstable_now();switch(typeof t=="object"&&t!==null?(t=t.delay,t=typeof t=="number"&&0<t?r+t:r):t=r,e){case 1:var o=-1;break;case 2:o=250;break;case 5:o=1073741823;break;case 4:o=1e4;break;default:o=5e3}return o=t+o,e={id:xd++,callback:n,priorityLevel:e,startTime:t,expirationTime:o,sortIndex:-1},t>r?(e.sortIndex=t,Ko(nn,e),Re(je)===null&&e===Re(nn)&&(wt?(Ta(xt),xt=-1):wt=!0,Zo(Yo,t-r))):(e.sortIndex=o,Ko(je,e),_n||vr||(_n=!0,Xo(Go))),e};D.unstable_shouldYield=Pa;D.unstable_wrapCallback=function(e){var n=ne;return function(){var t=ne;ne=n;try{return e.apply(this,arguments)}finally{ne=t}}}});var Ia=Ae((Kp,Ma)=>{"use strict";Ma.exports=La()});var jc=Ae(xe=>{"use strict";var kd=pr(),ye=Ia();function x(e){for(var n="https://reactjs.org/docs/error-decoder.html?invariant="+e,t=1;t<arguments.length;t++)n+="&args[]="+encodeURIComponent(arguments[t]);return"Minified React error #"+e+"; visit "+n+" for the full message or use the non-minified dev environment for full errors and additional helpful warnings."}var Bu=new Set,Qt={};function jn(e,n){ut(e,n),ut(e+"Capture",n)}function ut(e,n){for(Qt[e]=n,e=0;e<n.length;e++)Bu.add(n[e])}var Ge=!(typeof window>"u"||typeof window.document>"u"||typeof window.document.createElement>"u"),xi=Object.prototype.hasOwnProperty,Sd=/^[:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD][:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\-.0-9\u00B7\u0300-\u036F\u203F-\u2040]*$/,Da={},Fa={};function Cd(e){return xi.call(Fa,e)?!0:xi.call(Da,e)?!1:Sd.test(e)?Fa[e]=!0:(Da[e]=!0,!1)}function Ed(e,n,t,r){if(t!==null&&t.type===0)return!1;switch(typeof n){case"function":case"symbol":return!0;case"boolean":return r?!1:t!==null?!t.acceptsBooleans:(e=e.toLowerCase().slice(0,5),e!=="data-"&&e!=="aria-");default:return!1}}function _d(e,n,t,r){if(n===null||typeof n>"u"||Ed(e,n,t,r))return!0;if(r)return!1;if(t!==null)switch(t.type){case 3:return!n;case 4:return n===!1;case 5:return isNaN(n);case 6:return isNaN(n)||1>n}return!1}function se(e,n,t,r,o,i,l){this.acceptsBooleans=n===2||n===3||n===4,this.attributeName=r,this.attributeNamespace=o,this.mustUseProperty=t,this.propertyName=e,this.type=n,this.sanitizeURL=i,this.removeEmptyString=l}var ee={};"children dangerouslySetInnerHTML defaultValue defaultChecked innerHTML suppressContentEditableWarning suppressHydrationWarning style".split(" ").forEach(function(e){ee[e]=new se(e,0,!1,e,null,!1,!1)});[["acceptCharset","accept-charset"],["className","class"],["htmlFor","for"],["httpEquiv","http-equiv"]].forEach(function(e){var n=e[0];ee[n]=new se(n,1,!1,e[1],null,!1,!1)});["contentEditable","draggable","spellCheck","value"].forEach(function(e){ee[e]=new se(e,2,!1,e.toLowerCase(),null,!1,!1)});["autoReverse","externalResourcesRequired","focusable","preserveAlpha"].forEach(function(e){ee[e]=new se(e,2,!1,e,null,!1,!1)});"allowFullScreen async autoFocus autoPlay controls default defer disabled disablePictureInPicture disableRemotePlayback formNoValidate hidden loop noModule noValidate open playsInline readOnly required reversed scoped seamless itemScope".split(" ").forEach(function(e){ee[e]=new se(e,3,!1,e.toLowerCase(),null,!1,!1)});["checked","multiple","muted","selected"].forEach(function(e){ee[e]=new se(e,3,!0,e,null,!1,!1)});["capture","download"].forEach(function(e){ee[e]=new se(e,4,!1,e,null,!1,!1)});["cols","rows","size","span"].forEach(function(e){ee[e]=new se(e,6,!1,e,null,!1,!1)});["rowSpan","start"].forEach(function(e){ee[e]=new se(e,5,!1,e.toLowerCase(),null,!1,!1)});var fl=/[\-:]([a-z])/g;function pl(e){return e[1].toUpperCase()}"accent-height alignment-baseline arabic-form baseline-shift cap-height clip-path clip-rule color-interpolation color-interpolation-filters color-profile color-rendering dominant-baseline enable-background fill-opacity fill-rule flood-color flood-opacity font-family font-size font-size-adjust font-stretch font-style font-variant font-weight glyph-name glyph-orientation-horizontal glyph-orientation-vertical horiz-adv-x horiz-origin-x image-rendering letter-spacing lighting-color marker-end marker-mid marker-start overline-position overline-thickness paint-order panose-1 pointer-events rendering-intent shape-rendering stop-color stop-opacity strikethrough-position strikethrough-thickness stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width text-anchor text-decoration text-rendering underline-position underline-thickness unicode-bidi unicode-range units-per-em v-alphabetic v-hanging v-ideographic v-mathematical vector-effect vert-adv-y vert-origin-x vert-origin-y word-spacing writing-mode xmlns:xlink x-height".split(" ").forEach(function(e){var n=e.replace(fl,pl);ee[n]=new se(n,1,!1,e,null,!1,!1)});"xlink:actuate xlink:arcrole xlink:role xlink:show xlink:title xlink:type".split(" ").forEach(function(e){var n=e.replace(fl,pl);ee[n]=new se(n,1,!1,e,"http://www.w3.org/1999/xlink",!1,!1)});["xml:base","xml:lang","xml:space"].forEach(function(e){var n=e.replace(fl,pl);ee[n]=new se(n,1,!1,e,"http://www.w3.org/XML/1998/namespace",!1,!1)});["tabIndex","crossOrigin"].forEach(function(e){ee[e]=new se(e,1,!1,e.toLowerCase(),null,!1,!1)});ee.xlinkHref=new se("xlinkHref",1,!1,"xlink:href","http://www.w3.org/1999/xlink",!0,!1);["src","href","action","formAction"].forEach(function(e){ee[e]=new se(e,1,!1,e.toLowerCase(),null,!0,!0)});function ml(e,n,t,r){var o=ee.hasOwnProperty(n)?ee[n]:null;(o!==null?o.type!==0:r||!(2<n.length)||n[0]!=="o"&&n[0]!=="O"||n[1]!=="n"&&n[1]!=="N")&&(_d(n,t,o,r)&&(t=null),r||o===null?Cd(n)&&(t===null?e.removeAttribute(n):e.setAttribute(n,""+t)):o.mustUseProperty?e[o.propertyName]=t===null?o.type===3?!1:"":t:(n=o.attributeName,r=o.attributeNamespace,t===null?e.removeAttribute(n):(o=o.type,t=o===3||o===4&&t===!0?"":""+t,r?e.setAttributeNS(r,n,t):e.setAttribute(n,t))))}var be=kd.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED,wr=Symbol.for("react.element"),Wn=Symbol.for("react.portal"),Hn=Symbol.for("react.fragment"),hl=Symbol.for("react.strict_mode"),ki=Symbol.for("react.profiler"),Qu=Symbol.for("react.provider"),$u=Symbol.for("react.context"),gl=Symbol.for("react.forward_ref"),Si=Symbol.for("react.suspense"),Ci=Symbol.for("react.suspense_list"),vl=Symbol.for("react.memo"),rn=Symbol.for("react.lazy");Symbol.for("react.scope");Symbol.for("react.debug_trace_mode");var Wu=Symbol.for("react.offscreen");Symbol.for("react.legacy_hidden");Symbol.for("react.cache");Symbol.for("react.tracing_marker");var Aa=Symbol.iterator;function kt(e){return e===null||typeof e!="object"?null:(e=Aa&&e[Aa]||e["@@iterator"],typeof e=="function"?e:null)}var Q=Object.assign,Jo;function Rt(e){if(Jo===void 0)try{throw Error()}catch(t){var n=t.stack.trim().match(/\n( *(at )?)/);Jo=n&&n[1]||""}return`
`+Jo+e}var bo=!1;function ei(e,n){if(!e||bo)return"";bo=!0;var t=Error.prepareStackTrace;Error.prepareStackTrace=void 0;try{if(n)if(n=function(){throw Error()},Object.defineProperty(n.prototype,"props",{set:function(){throw Error()}}),typeof Reflect=="object"&&Reflect.construct){try{Reflect.construct(n,[])}catch(c){var r=c}Reflect.construct(e,[],n)}else{try{n.call()}catch(c){r=c}e.call(n.prototype)}else{try{throw Error()}catch(c){r=c}e()}}catch(c){if(c&&r&&typeof c.stack=="string"){for(var o=c.stack.split(`
`),i=r.stack.split(`
`),l=o.length-1,a=i.length-1;1<=l&&0<=a&&o[l]!==i[a];)a--;for(;1<=l&&0<=a;l--,a--)if(o[l]!==i[a]){if(l!==1||a!==1)do if(l--,a--,0>a||o[l]!==i[a]){var u=`
`+o[l].replace(" at new "," at ");return e.displayName&&u.includes("<anonymous>")&&(u=u.replace("<anonymous>",e.displayName)),u}while(1<=l&&0<=a);break}}}finally{bo=!1,Error.prepareStackTrace=t}return(e=e?e.displayName||e.name:"")?Rt(e):""}function Nd(e){switch(e.tag){case 5:return Rt(e.type);case 16:return Rt("Lazy");case 13:return Rt("Suspense");case 19:return Rt("SuspenseList");case 0:case 2:case 15:return e=ei(e.type,!1),e;case 11:return e=ei(e.type.render,!1),e;case 1:return e=ei(e.type,!0),e;default:return""}}function Ei(e){if(e==null)return null;if(typeof e=="function")return e.displayName||e.name||null;if(typeof e=="string")return e;switch(e){case Hn:return"Fragment";case Wn:return"Portal";case ki:return"Profiler";case hl:return"StrictMode";case Si:return"Suspense";case Ci:return"SuspenseList"}if(typeof e=="object")switch(e.$$typeof){case $u:return(e.displayName||"Context")+".Consumer";case Qu:return(e._context.displayName||"Context")+".Provider";case gl:var n=e.render;return e=e.displayName,e||(e=n.displayName||n.name||"",e=e!==""?"ForwardRef("+e+")":"ForwardRef"),e;case vl:return n=e.displayName||null,n!==null?n:Ei(e.type)||"Memo";case rn:n=e._payload,e=e._init;try{return Ei(e(n))}catch{}}return null}function zd(e){var n=e.type;switch(e.tag){case 24:return"Cache";case 9:return(n.displayName||"Context")+".Consumer";case 10:return(n._context.displayName||"Context")+".Provider";case 18:return"DehydratedFragment";case 11:return e=n.render,e=e.displayName||e.name||"",n.displayName||(e!==""?"ForwardRef("+e+")":"ForwardRef");case 7:return"Fragment";case 5:return n;case 4:return"Portal";case 3:return"Root";case 6:return"Text";case 16:return Ei(n);case 8:return n===hl?"StrictMode":"Mode";case 22:return"Offscreen";case 12:return"Profiler";case 21:return"Scope";case 13:return"Suspense";case 19:return"SuspenseList";case 25:return"TracingMarker";case 1:case 0:case 17:case 2:case 14:case 15:if(typeof n=="function")return n.displayName||n.name||null;if(typeof n=="string")return n}return null}function yn(e){switch(typeof e){case"boolean":case"number":case"string":case"undefined":return e;case"object":return e;default:return""}}function Hu(e){var n=e.type;return(e=e.nodeName)&&e.toLowerCase()==="input"&&(n==="checkbox"||n==="radio")}function Td(e){var n=Hu(e)?"checked":"value",t=Object.getOwnPropertyDescriptor(e.constructor.prototype,n),r=""+e[n];if(!e.hasOwnProperty(n)&&typeof t<"u"&&typeof t.get=="function"&&typeof t.set=="function"){var o=t.get,i=t.set;return Object.defineProperty(e,n,{configurable:!0,get:function(){return o.call(this)},set:function(l){r=""+l,i.call(this,l)}}),Object.defineProperty(e,n,{enumerable:t.enumerable}),{getValue:function(){return r},setValue:function(l){r=""+l},stopTracking:function(){e._valueTracker=null,delete e[n]}}}}function xr(e){e._valueTracker||(e._valueTracker=Td(e))}function Ku(e){if(!e)return!1;var n=e._valueTracker;if(!n)return!0;var t=n.getValue(),r="";return e&&(r=Hu(e)?e.checked?"true":"false":e.value),e=r,e!==t?(n.setValue(e),!0):!1}function Yr(e){if(e=e||(typeof document<"u"?document:void 0),typeof e>"u")return null;try{return e.activeElement||e.body}catch{return e.body}}function _i(e,n){var t=n.checked;return Q({},n,{defaultChecked:void 0,defaultValue:void 0,value:void 0,checked:t??e._wrapperState.initialChecked})}function ja(e,n){var t=n.defaultValue==null?"":n.defaultValue,r=n.checked!=null?n.checked:n.defaultChecked;t=yn(n.value!=null?n.value:t),e._wrapperState={initialChecked:r,initialValue:t,controlled:n.type==="checkbox"||n.type==="radio"?n.checked!=null:n.value!=null}}function qu(e,n){n=n.checked,n!=null&&ml(e,"checked",n,!1)}function Ni(e,n){qu(e,n);var t=yn(n.value),r=n.type;if(t!=null)r==="number"?(t===0&&e.value===""||e.value!=t)&&(e.value=""+t):e.value!==""+t&&(e.value=""+t);else if(r==="submit"||r==="reset"){e.removeAttribute("value");return}n.hasOwnProperty("value")?zi(e,n.type,t):n.hasOwnProperty("defaultValue")&&zi(e,n.type,yn(n.defaultValue)),n.checked==null&&n.defaultChecked!=null&&(e.defaultChecked=!!n.defaultChecked)}function Ua(e,n,t){if(n.hasOwnProperty("value")||n.hasOwnProperty("defaultValue")){var r=n.type;if(!(r!=="submit"&&r!=="reset"||n.value!==void 0&&n.value!==null))return;n=""+e._wrapperState.initialValue,t||n===e.value||(e.value=n),e.defaultValue=n}t=e.name,t!==""&&(e.name=""),e.defaultChecked=!!e._wrapperState.initialChecked,t!==""&&(e.name=t)}function zi(e,n,t){(n!=="number"||Yr(e.ownerDocument)!==e)&&(t==null?e.defaultValue=""+e._wrapperState.initialValue:e.defaultValue!==""+t&&(e.defaultValue=""+t))}var Ot=Array.isArray;function tt(e,n,t,r){if(e=e.options,n){n={};for(var o=0;o<t.length;o++)n["$"+t[o]]=!0;for(t=0;t<e.length;t++)o=n.hasOwnProperty("$"+e[t].value),e[t].selected!==o&&(e[t].selected=o),o&&r&&(e[t].defaultSelected=!0)}else{for(t=""+yn(t),n=null,o=0;o<e.length;o++){if(e[o].value===t){e[o].selected=!0,r&&(e[o].defaultSelected=!0);return}n!==null||e[o].disabled||(n=e[o])}n!==null&&(n.selected=!0)}}function Ti(e,n){if(n.dangerouslySetInnerHTML!=null)throw Error(x(91));return Q({},n,{value:void 0,defaultValue:void 0,children:""+e._wrapperState.initialValue})}function Va(e,n){var t=n.value;if(t==null){if(t=n.children,n=n.defaultValue,t!=null){if(n!=null)throw Error(x(92));if(Ot(t)){if(1<t.length)throw Error(x(93));t=t[0]}n=t}n==null&&(n=""),t=n}e._wrapperState={initialValue:yn(t)}}function Yu(e,n){var t=yn(n.value),r=yn(n.defaultValue);t!=null&&(t=""+t,t!==e.value&&(e.value=t),n.defaultValue==null&&e.defaultValue!==t&&(e.defaultValue=t)),r!=null&&(e.defaultValue=""+r)}function Ba(e){var n=e.textContent;n===e._wrapperState.initialValue&&n!==""&&n!==null&&(e.value=n)}function Gu(e){switch(e){case"svg":return"http://www.w3.org/2000/svg";case"math":return"http://www.w3.org/1998/Math/MathML";default:return"http://www.w3.org/1999/xhtml"}}function Ri(e,n){return e==null||e==="http://www.w3.org/1999/xhtml"?Gu(n):e==="http://www.w3.org/2000/svg"&&n==="foreignObject"?"http://www.w3.org/1999/xhtml":e}var kr,Xu=function(e){return typeof MSApp<"u"&&MSApp.execUnsafeLocalFunction?function(n,t,r,o){MSApp.execUnsafeLocalFunction(function(){return e(n,t,r,o)})}:e}(function(e,n){if(e.namespaceURI!=="http://www.w3.org/2000/svg"||"innerHTML"in e)e.innerHTML=n;else{for(kr=kr||document.createElement("div"),kr.innerHTML="<svg>"+n.valueOf().toString()+"</svg>",n=kr.firstChild;e.firstChild;)e.removeChild(e.firstChild);for(;n.firstChild;)e.appendChild(n.firstChild)}});function $t(e,n){if(n){var t=e.firstChild;if(t&&t===e.lastChild&&t.nodeType===3){t.nodeValue=n;return}}e.textContent=n}var Mt={animationIterationCount:!0,aspectRatio:!0,borderImageOutset:!0,borderImageSlice:!0,borderImageWidth:!0,boxFlex:!0,boxFlexGroup:!0,boxOrdinalGroup:!0,columnCount:!0,columns:!0,flex:!0,flexGrow:!0,flexPositive:!0,flexShrink:!0,flexNegative:!0,flexOrder:!0,gridArea:!0,gridRow:!0,gridRowEnd:!0,gridRowSpan:!0,gridRowStart:!0,gridColumn:!0,gridColumnEnd:!0,gridColumnSpan:!0,gridColumnStart:!0,fontWeight:!0,lineClamp:!0,lineHeight:!0,opacity:!0,order:!0,orphans:!0,tabSize:!0,widows:!0,zIndex:!0,zoom:!0,fillOpacity:!0,floodOpacity:!0,stopOpacity:!0,strokeDasharray:!0,strokeDashoffset:!0,strokeMiterlimit:!0,strokeOpacity:!0,strokeWidth:!0},Rd=["Webkit","ms","Moz","O"];Object.keys(Mt).forEach(function(e){Rd.forEach(function(n){n=n+e.charAt(0).toUpperCase()+e.substring(1),Mt[n]=Mt[e]})});function Zu(e,n,t){return n==null||typeof n=="boolean"||n===""?"":t||typeof n!="number"||n===0||Mt.hasOwnProperty(e)&&Mt[e]?(""+n).trim():n+"px"}function Ju(e,n){e=e.style;for(var t in n)if(n.hasOwnProperty(t)){var r=t.indexOf("--")===0,o=Zu(t,n[t],r);t==="float"&&(t="cssFloat"),r?e.setProperty(t,o):e[t]=o}}var Od=Q({menuitem:!0},{area:!0,base:!0,br:!0,col:!0,embed:!0,hr:!0,img:!0,input:!0,keygen:!0,link:!0,meta:!0,param:!0,source:!0,track:!0,wbr:!0});function Oi(e,n){if(n){if(Od[e]&&(n.children!=null||n.dangerouslySetInnerHTML!=null))throw Error(x(137,e));if(n.dangerouslySetInnerHTML!=null){if(n.children!=null)throw Error(x(60));if(typeof n.dangerouslySetInnerHTML!="object"||!("__html"in n.dangerouslySetInnerHTML))throw Error(x(61))}if(n.style!=null&&typeof n.style!="object")throw Error(x(62))}}function Pi(e,n){if(e.indexOf("-")===-1)return typeof n.is=="string";switch(e){case"annotation-xml":case"color-profile":case"font-face":case"font-face-src":case"font-face-uri":case"font-face-format":case"font-face-name":case"missing-glyph":return!1;default:return!0}}var Li=null;function yl(e){return e=e.target||e.srcElement||window,e.correspondingUseElement&&(e=e.correspondingUseElement),e.nodeType===3?e.parentNode:e}var Mi=null,rt=null,ot=null;function Qa(e){if(e=ar(e)){if(typeof Mi!="function")throw Error(x(280));var n=e.stateNode;n&&(n=Co(n),Mi(e.stateNode,e.type,n))}}function bu(e){rt?ot?ot.push(e):ot=[e]:rt=e}function es(){if(rt){var e=rt,n=ot;if(ot=rt=null,Qa(e),n)for(e=0;e<n.length;e++)Qa(n[e])}}function ns(e,n){return e(n)}function ts(){}var ni=!1;function rs(e,n,t){if(ni)return e(n,t);ni=!0;try{return ns(e,n,t)}finally{ni=!1,(rt!==null||ot!==null)&&(ts(),es())}}function Wt(e,n){var t=e.stateNode;if(t===null)return null;var r=Co(t);if(r===null)return null;t=r[n];e:switch(n){case"onClick":case"onClickCapture":case"onDoubleClick":case"onDoubleClickCapture":case"onMouseDown":case"onMouseDownCapture":case"onMouseMove":case"onMouseMoveCapture":case"onMouseUp":case"onMouseUpCapture":case"onMouseEnter":(r=!r.disabled)||(e=e.type,r=!(e==="button"||e==="input"||e==="select"||e==="textarea")),e=!r;break e;default:e=!1}if(e)return null;if(t&&typeof t!="function")throw Error(x(231,n,typeof t));return t}var Ii=!1;if(Ge)try{Qn={},Object.defineProperty(Qn,"passive",{get:function(){Ii=!0}}),window.addEventListener("test",Qn,Qn),window.removeEventListener("test",Qn,Qn)}catch{Ii=!1}var Qn;function Pd(e,n,t,r,o,i,l,a,u){var c=Array.prototype.slice.call(arguments,3);try{n.apply(t,c)}catch(g){this.onError(g)}}var It=!1,Gr=null,Xr=!1,Di=null,Ld={onError:function(e){It=!0,Gr=e}};function Md(e,n,t,r,o,i,l,a,u){It=!1,Gr=null,Pd.apply(Ld,arguments)}function Id(e,n,t,r,o,i,l,a,u){if(Md.apply(this,arguments),It){if(It){var c=Gr;It=!1,Gr=null}else throw Error(x(198));Xr||(Xr=!0,Di=c)}}function Un(e){var n=e,t=e;if(e.alternate)for(;n.return;)n=n.return;else{e=n;do n=e,n.flags&4098&&(t=n.return),e=n.return;while(e)}return n.tag===3?t:null}function os(e){if(e.tag===13){var n=e.memoizedState;if(n===null&&(e=e.alternate,e!==null&&(n=e.memoizedState)),n!==null)return n.dehydrated}return null}function $a(e){if(Un(e)!==e)throw Error(x(188))}function Dd(e){var n=e.alternate;if(!n){if(n=Un(e),n===null)throw Error(x(188));return n!==e?null:e}for(var t=e,r=n;;){var o=t.return;if(o===null)break;var i=o.alternate;if(i===null){if(r=o.return,r!==null){t=r;continue}break}if(o.child===i.child){for(i=o.child;i;){if(i===t)return $a(o),e;if(i===r)return $a(o),n;i=i.sibling}throw Error(x(188))}if(t.return!==r.return)t=o,r=i;else{for(var l=!1,a=o.child;a;){if(a===t){l=!0,t=o,r=i;break}if(a===r){l=!0,r=o,t=i;break}a=a.sibling}if(!l){for(a=i.child;a;){if(a===t){l=!0,t=i,r=o;break}if(a===r){l=!0,r=i,t=o;break}a=a.sibling}if(!l)throw Error(x(189))}}if(t.alternate!==r)throw Error(x(190))}if(t.tag!==3)throw Error(x(188));return t.stateNode.current===t?e:n}function is(e){return e=Dd(e),e!==null?ls(e):null}function ls(e){if(e.tag===5||e.tag===6)return e;for(e=e.child;e!==null;){var n=ls(e);if(n!==null)return n;e=e.sibling}return null}var as=ye.unstable_scheduleCallback,Wa=ye.unstable_cancelCallback,Fd=ye.unstable_shouldYield,Ad=ye.unstable_requestPaint,H=ye.unstable_now,jd=ye.unstable_getCurrentPriorityLevel,wl=ye.unstable_ImmediatePriority,us=ye.unstable_UserBlockingPriority,Zr=ye.unstable_NormalPriority,Ud=ye.unstable_LowPriority,ss=ye.unstable_IdlePriority,wo=null,Qe=null;function Vd(e){if(Qe&&typeof Qe.onCommitFiberRoot=="function")try{Qe.onCommitFiberRoot(wo,e,void 0,(e.current.flags&128)===128)}catch{}}var Ie=Math.clz32?Math.clz32:$d,Bd=Math.log,Qd=Math.LN2;function $d(e){return e>>>=0,e===0?32:31-(Bd(e)/Qd|0)|0}var Sr=64,Cr=4194304;function Pt(e){switch(e&-e){case 1:return 1;case 2:return 2;case 4:return 4;case 8:return 8;case 16:return 16;case 32:return 32;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return e&4194240;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return e&130023424;case 134217728:return 134217728;case 268435456:return 268435456;case 536870912:return 536870912;case 1073741824:return 1073741824;default:return e}}function Jr(e,n){var t=e.pendingLanes;if(t===0)return 0;var r=0,o=e.suspendedLanes,i=e.pingedLanes,l=t&268435455;if(l!==0){var a=l&~o;a!==0?r=Pt(a):(i&=l,i!==0&&(r=Pt(i)))}else l=t&~o,l!==0?r=Pt(l):i!==0&&(r=Pt(i));if(r===0)return 0;if(n!==0&&n!==r&&!(n&o)&&(o=r&-r,i=n&-n,o>=i||o===16&&(i&4194240)!==0))return n;if(r&4&&(r|=t&16),n=e.entangledLanes,n!==0)for(e=e.entanglements,n&=r;0<n;)t=31-Ie(n),o=1<<t,r|=e[t],n&=~o;return r}function Wd(e,n){switch(e){case 1:case 2:case 4:return n+250;case 8:case 16:case 32:case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return n+5e3;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return-1;case 134217728:case 268435456:case 536870912:case 1073741824:return-1;default:return-1}}function Hd(e,n){for(var t=e.suspendedLanes,r=e.pingedLanes,o=e.expirationTimes,i=e.pendingLanes;0<i;){var l=31-Ie(i),a=1<<l,u=o[l];u===-1?(!(a&t)||a&r)&&(o[l]=Wd(a,n)):u<=n&&(e.expiredLanes|=a),i&=~a}}function Fi(e){return e=e.pendingLanes&-1073741825,e!==0?e:e&1073741824?1073741824:0}function cs(){var e=Sr;return Sr<<=1,!(Sr&4194240)&&(Sr=64),e}function ti(e){for(var n=[],t=0;31>t;t++)n.push(e);return n}function ir(e,n,t){e.pendingLanes|=n,n!==536870912&&(e.suspendedLanes=0,e.pingedLanes=0),e=e.eventTimes,n=31-Ie(n),e[n]=t}function Kd(e,n){var t=e.pendingLanes&~n;e.pendingLanes=n,e.suspendedLanes=0,e.pingedLanes=0,e.expiredLanes&=n,e.mutableReadLanes&=n,e.entangledLanes&=n,n=e.entanglements;var r=e.eventTimes;for(e=e.expirationTimes;0<t;){var o=31-Ie(t),i=1<<o;n[o]=0,r[o]=-1,e[o]=-1,t&=~i}}function xl(e,n){var t=e.entangledLanes|=n;for(e=e.entanglements;t;){var r=31-Ie(t),o=1<<r;o&n|e[r]&n&&(e[r]|=n),t&=~o}}var M=0;function ds(e){return e&=-e,1<e?4<e?e&268435455?16:536870912:4:1}var fs,kl,ps,ms,hs,Ai=!1,Er=[],cn=null,dn=null,fn=null,Ht=new Map,Kt=new Map,ln=[],qd="mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset submit".split(" ");function Ha(e,n){switch(e){case"focusin":case"focusout":cn=null;break;case"dragenter":case"dragleave":dn=null;break;case"mouseover":case"mouseout":fn=null;break;case"pointerover":case"pointerout":Ht.delete(n.pointerId);break;case"gotpointercapture":case"lostpointercapture":Kt.delete(n.pointerId)}}function St(e,n,t,r,o,i){return e===null||e.nativeEvent!==i?(e={blockedOn:n,domEventName:t,eventSystemFlags:r,nativeEvent:i,targetContainers:[o]},n!==null&&(n=ar(n),n!==null&&kl(n)),e):(e.eventSystemFlags|=r,n=e.targetContainers,o!==null&&n.indexOf(o)===-1&&n.push(o),e)}function Yd(e,n,t,r,o){switch(n){case"focusin":return cn=St(cn,e,n,t,r,o),!0;case"dragenter":return dn=St(dn,e,n,t,r,o),!0;case"mouseover":return fn=St(fn,e,n,t,r,o),!0;case"pointerover":var i=o.pointerId;return Ht.set(i,St(Ht.get(i)||null,e,n,t,r,o)),!0;case"gotpointercapture":return i=o.pointerId,Kt.set(i,St(Kt.get(i)||null,e,n,t,r,o)),!0}return!1}function gs(e){var n=Tn(e.target);if(n!==null){var t=Un(n);if(t!==null){if(n=t.tag,n===13){if(n=os(t),n!==null){e.blockedOn=n,hs(e.priority,function(){ps(t)});return}}else if(n===3&&t.stateNode.current.memoizedState.isDehydrated){e.blockedOn=t.tag===3?t.stateNode.containerInfo:null;return}}}e.blockedOn=null}function jr(e){if(e.blockedOn!==null)return!1;for(var n=e.targetContainers;0<n.length;){var t=ji(e.domEventName,e.eventSystemFlags,n[0],e.nativeEvent);if(t===null){t=e.nativeEvent;var r=new t.constructor(t.type,t);Li=r,t.target.dispatchEvent(r),Li=null}else return n=ar(t),n!==null&&kl(n),e.blockedOn=t,!1;n.shift()}return!0}function Ka(e,n,t){jr(e)&&t.delete(n)}function Gd(){Ai=!1,cn!==null&&jr(cn)&&(cn=null),dn!==null&&jr(dn)&&(dn=null),fn!==null&&jr(fn)&&(fn=null),Ht.forEach(Ka),Kt.forEach(Ka)}function Ct(e,n){e.blockedOn===n&&(e.blockedOn=null,Ai||(Ai=!0,ye.unstable_scheduleCallback(ye.unstable_NormalPriority,Gd)))}function qt(e){function n(o){return Ct(o,e)}if(0<Er.length){Ct(Er[0],e);for(var t=1;t<Er.length;t++){var r=Er[t];r.blockedOn===e&&(r.blockedOn=null)}}for(cn!==null&&Ct(cn,e),dn!==null&&Ct(dn,e),fn!==null&&Ct(fn,e),Ht.forEach(n),Kt.forEach(n),t=0;t<ln.length;t++)r=ln[t],r.blockedOn===e&&(r.blockedOn=null);for(;0<ln.length&&(t=ln[0],t.blockedOn===null);)gs(t),t.blockedOn===null&&ln.shift()}var it=be.ReactCurrentBatchConfig,br=!0;function Xd(e,n,t,r){var o=M,i=it.transition;it.transition=null;try{M=1,Sl(e,n,t,r)}finally{M=o,it.transition=i}}function Zd(e,n,t,r){var o=M,i=it.transition;it.transition=null;try{M=4,Sl(e,n,t,r)}finally{M=o,it.transition=i}}function Sl(e,n,t,r){if(br){var o=ji(e,n,t,r);if(o===null)si(e,n,r,eo,t),Ha(e,r);else if(Yd(o,e,n,t,r))r.stopPropagation();else if(Ha(e,r),n&4&&-1<qd.indexOf(e)){for(;o!==null;){var i=ar(o);if(i!==null&&fs(i),i=ji(e,n,t,r),i===null&&si(e,n,r,eo,t),i===o)break;o=i}o!==null&&r.stopPropagation()}else si(e,n,r,null,t)}}var eo=null;function ji(e,n,t,r){if(eo=null,e=yl(r),e=Tn(e),e!==null)if(n=Un(e),n===null)e=null;else if(t=n.tag,t===13){if(e=os(n),e!==null)return e;e=null}else if(t===3){if(n.stateNode.current.memoizedState.isDehydrated)return n.tag===3?n.stateNode.containerInfo:null;e=null}else n!==e&&(e=null);return eo=e,null}function vs(e){switch(e){case"cancel":case"click":case"close":case"contextmenu":case"copy":case"cut":case"auxclick":case"dblclick":case"dragend":case"dragstart":case"drop":case"focusin":case"focusout":case"input":case"invalid":case"keydown":case"keypress":case"keyup":case"mousedown":case"mouseup":case"paste":case"pause":case"play":case"pointercancel":case"pointerdown":case"pointerup":case"ratechange":case"reset":case"resize":case"seeked":case"submit":case"touchcancel":case"touchend":case"touchstart":case"volumechange":case"change":case"selectionchange":case"textInput":case"compositionstart":case"compositionend":case"compositionupdate":case"beforeblur":case"afterblur":case"beforeinput":case"blur":case"fullscreenchange":case"focus":case"hashchange":case"popstate":case"select":case"selectstart":return 1;case"drag":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"mousemove":case"mouseout":case"mouseover":case"pointermove":case"pointerout":case"pointerover":case"scroll":case"toggle":case"touchmove":case"wheel":case"mouseenter":case"mouseleave":case"pointerenter":case"pointerleave":return 4;case"message":switch(jd()){case wl:return 1;case us:return 4;case Zr:case Ud:return 16;case ss:return 536870912;default:return 16}default:return 16}}var un=null,Cl=null,Ur=null;function ys(){if(Ur)return Ur;var e,n=Cl,t=n.length,r,o="value"in un?un.value:un.textContent,i=o.length;for(e=0;e<t&&n[e]===o[e];e++);var l=t-e;for(r=1;r<=l&&n[t-r]===o[i-r];r++);return Ur=o.slice(e,1<r?1-r:void 0)}function Vr(e){var n=e.keyCode;return"charCode"in e?(e=e.charCode,e===0&&n===13&&(e=13)):e=n,e===10&&(e=13),32<=e||e===13?e:0}function _r(){return!0}function qa(){return!1}function we(e){function n(t,r,o,i,l){this._reactName=t,this._targetInst=o,this.type=r,this.nativeEvent=i,this.target=l,this.currentTarget=null;for(var a in e)e.hasOwnProperty(a)&&(t=e[a],this[a]=t?t(i):i[a]);return this.isDefaultPrevented=(i.defaultPrevented!=null?i.defaultPrevented:i.returnValue===!1)?_r:qa,this.isPropagationStopped=qa,this}return Q(n.prototype,{preventDefault:function(){this.defaultPrevented=!0;var t=this.nativeEvent;t&&(t.preventDefault?t.preventDefault():typeof t.returnValue!="unknown"&&(t.returnValue=!1),this.isDefaultPrevented=_r)},stopPropagation:function(){var t=this.nativeEvent;t&&(t.stopPropagation?t.stopPropagation():typeof t.cancelBubble!="unknown"&&(t.cancelBubble=!0),this.isPropagationStopped=_r)},persist:function(){},isPersistent:_r}),n}var ht={eventPhase:0,bubbles:0,cancelable:0,timeStamp:function(e){return e.timeStamp||Date.now()},defaultPrevented:0,isTrusted:0},El=we(ht),lr=Q({},ht,{view:0,detail:0}),Jd=we(lr),ri,oi,Et,xo=Q({},lr,{screenX:0,screenY:0,clientX:0,clientY:0,pageX:0,pageY:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,getModifierState:_l,button:0,buttons:0,relatedTarget:function(e){return e.relatedTarget===void 0?e.fromElement===e.srcElement?e.toElement:e.fromElement:e.relatedTarget},movementX:function(e){return"movementX"in e?e.movementX:(e!==Et&&(Et&&e.type==="mousemove"?(ri=e.screenX-Et.screenX,oi=e.screenY-Et.screenY):oi=ri=0,Et=e),ri)},movementY:function(e){return"movementY"in e?e.movementY:oi}}),Ya=we(xo),bd=Q({},xo,{dataTransfer:0}),ef=we(bd),nf=Q({},lr,{relatedTarget:0}),ii=we(nf),tf=Q({},ht,{animationName:0,elapsedTime:0,pseudoElement:0}),rf=we(tf),of=Q({},ht,{clipboardData:function(e){return"clipboardData"in e?e.clipboardData:window.clipboardData}}),lf=we(of),af=Q({},ht,{data:0}),Ga=we(af),uf={Esc:"Escape",Spacebar:" ",Left:"ArrowLeft",Up:"ArrowUp",Right:"ArrowRight",Down:"ArrowDown",Del:"Delete",Win:"OS",Menu:"ContextMenu",Apps:"ContextMenu",Scroll:"ScrollLock",MozPrintableKey:"Unidentified"},sf={8:"Backspace",9:"Tab",12:"Clear",13:"Enter",16:"Shift",17:"Control",18:"Alt",19:"Pause",20:"CapsLock",27:"Escape",32:" ",33:"PageUp",34:"PageDown",35:"End",36:"Home",37:"ArrowLeft",38:"ArrowUp",39:"ArrowRight",40:"ArrowDown",45:"Insert",46:"Delete",112:"F1",113:"F2",114:"F3",115:"F4",116:"F5",117:"F6",118:"F7",119:"F8",120:"F9",121:"F10",122:"F11",123:"F12",144:"NumLock",145:"ScrollLock",224:"Meta"},cf={Alt:"altKey",Control:"ctrlKey",Meta:"metaKey",Shift:"shiftKey"};function df(e){var n=this.nativeEvent;return n.getModifierState?n.getModifierState(e):(e=cf[e])?!!n[e]:!1}function _l(){return df}var ff=Q({},lr,{key:function(e){if(e.key){var n=uf[e.key]||e.key;if(n!=="Unidentified")return n}return e.type==="keypress"?(e=Vr(e),e===13?"Enter":String.fromCharCode(e)):e.type==="keydown"||e.type==="keyup"?sf[e.keyCode]||"Unidentified":""},code:0,location:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,repeat:0,locale:0,getModifierState:_l,charCode:function(e){return e.type==="keypress"?Vr(e):0},keyCode:function(e){return e.type==="keydown"||e.type==="keyup"?e.keyCode:0},which:function(e){return e.type==="keypress"?Vr(e):e.type==="keydown"||e.type==="keyup"?e.keyCode:0}}),pf=we(ff),mf=Q({},xo,{pointerId:0,width:0,height:0,pressure:0,tangentialPressure:0,tiltX:0,tiltY:0,twist:0,pointerType:0,isPrimary:0}),Xa=we(mf),hf=Q({},lr,{touches:0,targetTouches:0,changedTouches:0,altKey:0,metaKey:0,ctrlKey:0,shiftKey:0,getModifierState:_l}),gf=we(hf),vf=Q({},ht,{propertyName:0,elapsedTime:0,pseudoElement:0}),yf=we(vf),wf=Q({},xo,{deltaX:function(e){return"deltaX"in e?e.deltaX:"wheelDeltaX"in e?-e.wheelDeltaX:0},deltaY:function(e){return"deltaY"in e?e.deltaY:"wheelDeltaY"in e?-e.wheelDeltaY:"wheelDelta"in e?-e.wheelDelta:0},deltaZ:0,deltaMode:0}),xf=we(wf),kf=[9,13,27,32],Nl=Ge&&"CompositionEvent"in window,Dt=null;Ge&&"documentMode"in document&&(Dt=document.documentMode);var Sf=Ge&&"TextEvent"in window&&!Dt,ws=Ge&&(!Nl||Dt&&8<Dt&&11>=Dt),Za=" ",Ja=!1;function xs(e,n){switch(e){case"keyup":return kf.indexOf(n.keyCode)!==-1;case"keydown":return n.keyCode!==229;case"keypress":case"mousedown":case"focusout":return!0;default:return!1}}function ks(e){return e=e.detail,typeof e=="object"&&"data"in e?e.data:null}var Kn=!1;function Cf(e,n){switch(e){case"compositionend":return ks(n);case"keypress":return n.which!==32?null:(Ja=!0,Za);case"textInput":return e=n.data,e===Za&&Ja?null:e;default:return null}}function Ef(e,n){if(Kn)return e==="compositionend"||!Nl&&xs(e,n)?(e=ys(),Ur=Cl=un=null,Kn=!1,e):null;switch(e){case"paste":return null;case"keypress":if(!(n.ctrlKey||n.altKey||n.metaKey)||n.ctrlKey&&n.altKey){if(n.char&&1<n.char.length)return n.char;if(n.which)return String.fromCharCode(n.which)}return null;case"compositionend":return ws&&n.locale!=="ko"?null:n.data;default:return null}}var _f={color:!0,date:!0,datetime:!0,"datetime-local":!0,email:!0,month:!0,number:!0,password:!0,range:!0,search:!0,tel:!0,text:!0,time:!0,url:!0,week:!0};function ba(e){var n=e&&e.nodeName&&e.nodeName.toLowerCase();return n==="input"?!!_f[e.type]:n==="textarea"}function Ss(e,n,t,r){bu(r),n=no(n,"onChange"),0<n.length&&(t=new El("onChange","change",null,t,r),e.push({event:t,listeners:n}))}var Ft=null,Yt=null;function Nf(e){Ms(e,0)}function ko(e){var n=Gn(e);if(Ku(n))return e}function zf(e,n){if(e==="change")return n}var Cs=!1;Ge&&(Ge?(zr="oninput"in document,zr||(li=document.createElement("div"),li.setAttribute("oninput","return;"),zr=typeof li.oninput=="function"),Nr=zr):Nr=!1,Cs=Nr&&(!document.documentMode||9<document.documentMode));var Nr,zr,li;function eu(){Ft&&(Ft.detachEvent("onpropertychange",Es),Yt=Ft=null)}function Es(e){if(e.propertyName==="value"&&ko(Yt)){var n=[];Ss(n,Yt,e,yl(e)),rs(Nf,n)}}function Tf(e,n,t){e==="focusin"?(eu(),Ft=n,Yt=t,Ft.attachEvent("onpropertychange",Es)):e==="focusout"&&eu()}function Rf(e){if(e==="selectionchange"||e==="keyup"||e==="keydown")return ko(Yt)}function Of(e,n){if(e==="click")return ko(n)}function Pf(e,n){if(e==="input"||e==="change")return ko(n)}function Lf(e,n){return e===n&&(e!==0||1/e===1/n)||e!==e&&n!==n}var Fe=typeof Object.is=="function"?Object.is:Lf;function Gt(e,n){if(Fe(e,n))return!0;if(typeof e!="object"||e===null||typeof n!="object"||n===null)return!1;var t=Object.keys(e),r=Object.keys(n);if(t.length!==r.length)return!1;for(r=0;r<t.length;r++){var o=t[r];if(!xi.call(n,o)||!Fe(e[o],n[o]))return!1}return!0}function nu(e){for(;e&&e.firstChild;)e=e.firstChild;return e}function tu(e,n){var t=nu(e);e=0;for(var r;t;){if(t.nodeType===3){if(r=e+t.textContent.length,e<=n&&r>=n)return{node:t,offset:n-e};e=r}e:{for(;t;){if(t.nextSibling){t=t.nextSibling;break e}t=t.parentNode}t=void 0}t=nu(t)}}function _s(e,n){return e&&n?e===n?!0:e&&e.nodeType===3?!1:n&&n.nodeType===3?_s(e,n.parentNode):"contains"in e?e.contains(n):e.compareDocumentPosition?!!(e.compareDocumentPosition(n)&16):!1:!1}function Ns(){for(var e=window,n=Yr();n instanceof e.HTMLIFrameElement;){try{var t=typeof n.contentWindow.location.href=="string"}catch{t=!1}if(t)e=n.contentWindow;else break;n=Yr(e.document)}return n}function zl(e){var n=e&&e.nodeName&&e.nodeName.toLowerCase();return n&&(n==="input"&&(e.type==="text"||e.type==="search"||e.type==="tel"||e.type==="url"||e.type==="password")||n==="textarea"||e.contentEditable==="true")}function Mf(e){var n=Ns(),t=e.focusedElem,r=e.selectionRange;if(n!==t&&t&&t.ownerDocument&&_s(t.ownerDocument.documentElement,t)){if(r!==null&&zl(t)){if(n=r.start,e=r.end,e===void 0&&(e=n),"selectionStart"in t)t.selectionStart=n,t.selectionEnd=Math.min(e,t.value.length);else if(e=(n=t.ownerDocument||document)&&n.defaultView||window,e.getSelection){e=e.getSelection();var o=t.textContent.length,i=Math.min(r.start,o);r=r.end===void 0?i:Math.min(r.end,o),!e.extend&&i>r&&(o=r,r=i,i=o),o=tu(t,i);var l=tu(t,r);o&&l&&(e.rangeCount!==1||e.anchorNode!==o.node||e.anchorOffset!==o.offset||e.focusNode!==l.node||e.focusOffset!==l.offset)&&(n=n.createRange(),n.setStart(o.node,o.offset),e.removeAllRanges(),i>r?(e.addRange(n),e.extend(l.node,l.offset)):(n.setEnd(l.node,l.offset),e.addRange(n)))}}for(n=[],e=t;e=e.parentNode;)e.nodeType===1&&n.push({element:e,left:e.scrollLeft,top:e.scrollTop});for(typeof t.focus=="function"&&t.focus(),t=0;t<n.length;t++)e=n[t],e.element.scrollLeft=e.left,e.element.scrollTop=e.top}}var If=Ge&&"documentMode"in document&&11>=document.documentMode,qn=null,Ui=null,At=null,Vi=!1;function ru(e,n,t){var r=t.window===t?t.document:t.nodeType===9?t:t.ownerDocument;Vi||qn==null||qn!==Yr(r)||(r=qn,"selectionStart"in r&&zl(r)?r={start:r.selectionStart,end:r.selectionEnd}:(r=(r.ownerDocument&&r.ownerDocument.defaultView||window).getSelection(),r={anchorNode:r.anchorNode,anchorOffset:r.anchorOffset,focusNode:r.focusNode,focusOffset:r.focusOffset}),At&&Gt(At,r)||(At=r,r=no(Ui,"onSelect"),0<r.length&&(n=new El("onSelect","select",null,n,t),e.push({event:n,listeners:r}),n.target=qn)))}function Tr(e,n){var t={};return t[e.toLowerCase()]=n.toLowerCase(),t["Webkit"+e]="webkit"+n,t["Moz"+e]="moz"+n,t}var Yn={animationend:Tr("Animation","AnimationEnd"),animationiteration:Tr("Animation","AnimationIteration"),animationstart:Tr("Animation","AnimationStart"),transitionend:Tr("Transition","TransitionEnd")},ai={},zs={};Ge&&(zs=document.createElement("div").style,"AnimationEvent"in window||(delete Yn.animationend.animation,delete Yn.animationiteration.animation,delete Yn.animationstart.animation),"TransitionEvent"in window||delete Yn.transitionend.transition);function So(e){if(ai[e])return ai[e];if(!Yn[e])return e;var n=Yn[e],t;for(t in n)if(n.hasOwnProperty(t)&&t in zs)return ai[e]=n[t];return e}var Ts=So("animationend"),Rs=So("animationiteration"),Os=So("animationstart"),Ps=So("transitionend"),Ls=new Map,ou="abort auxClick cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll toggle touchMove waiting wheel".split(" ");function xn(e,n){Ls.set(e,n),jn(n,[e])}for(Rr=0;Rr<ou.length;Rr++)Or=ou[Rr],iu=Or.toLowerCase(),lu=Or[0].toUpperCase()+Or.slice(1),xn(iu,"on"+lu);var Or,iu,lu,Rr;xn(Ts,"onAnimationEnd");xn(Rs,"onAnimationIteration");xn(Os,"onAnimationStart");xn("dblclick","onDoubleClick");xn("focusin","onFocus");xn("focusout","onBlur");xn(Ps,"onTransitionEnd");ut("onMouseEnter",["mouseout","mouseover"]);ut("onMouseLeave",["mouseout","mouseover"]);ut("onPointerEnter",["pointerout","pointerover"]);ut("onPointerLeave",["pointerout","pointerover"]);jn("onChange","change click focusin focusout input keydown keyup selectionchange".split(" "));jn("onSelect","focusout contextmenu dragend focusin keydown keyup mousedown mouseup selectionchange".split(" "));jn("onBeforeInput",["compositionend","keypress","textInput","paste"]);jn("onCompositionEnd","compositionend focusout keydown keypress keyup mousedown".split(" "));jn("onCompositionStart","compositionstart focusout keydown keypress keyup mousedown".split(" "));jn("onCompositionUpdate","compositionupdate focusout keydown keypress keyup mousedown".split(" "));var Lt="abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting".split(" "),Df=new Set("cancel close invalid load scroll toggle".split(" ").concat(Lt));function au(e,n,t){var r=e.type||"unknown-event";e.currentTarget=t,Id(r,n,void 0,e),e.currentTarget=null}function Ms(e,n){n=(n&4)!==0;for(var t=0;t<e.length;t++){var r=e[t],o=r.event;r=r.listeners;e:{var i=void 0;if(n)for(var l=r.length-1;0<=l;l--){var a=r[l],u=a.instance,c=a.currentTarget;if(a=a.listener,u!==i&&o.isPropagationStopped())break e;au(o,a,c),i=u}else for(l=0;l<r.length;l++){if(a=r[l],u=a.instance,c=a.currentTarget,a=a.listener,u!==i&&o.isPropagationStopped())break e;au(o,a,c),i=u}}}if(Xr)throw e=Di,Xr=!1,Di=null,e}function A(e,n){var t=n[Hi];t===void 0&&(t=n[Hi]=new Set);var r=e+"__bubble";t.has(r)||(Is(n,e,2,!1),t.add(r))}function ui(e,n,t){var r=0;n&&(r|=4),Is(t,e,r,n)}var Pr="_reactListening"+Math.random().toString(36).slice(2);function Xt(e){if(!e[Pr]){e[Pr]=!0,Bu.forEach(function(t){t!=="selectionchange"&&(Df.has(t)||ui(t,!1,e),ui(t,!0,e))});var n=e.nodeType===9?e:e.ownerDocument;n===null||n[Pr]||(n[Pr]=!0,ui("selectionchange",!1,n))}}function Is(e,n,t,r){switch(vs(n)){case 1:var o=Xd;break;case 4:o=Zd;break;default:o=Sl}t=o.bind(null,n,t,e),o=void 0,!Ii||n!=="touchstart"&&n!=="touchmove"&&n!=="wheel"||(o=!0),r?o!==void 0?e.addEventListener(n,t,{capture:!0,passive:o}):e.addEventListener(n,t,!0):o!==void 0?e.addEventListener(n,t,{passive:o}):e.addEventListener(n,t,!1)}function si(e,n,t,r,o){var i=r;if(!(n&1)&&!(n&2)&&r!==null)e:for(;;){if(r===null)return;var l=r.tag;if(l===3||l===4){var a=r.stateNode.containerInfo;if(a===o||a.nodeType===8&&a.parentNode===o)break;if(l===4)for(l=r.return;l!==null;){var u=l.tag;if((u===3||u===4)&&(u=l.stateNode.containerInfo,u===o||u.nodeType===8&&u.parentNode===o))return;l=l.return}for(;a!==null;){if(l=Tn(a),l===null)return;if(u=l.tag,u===5||u===6){r=i=l;continue e}a=a.parentNode}}r=r.return}rs(function(){var c=i,g=yl(t),h=[];e:{var p=Ls.get(e);if(p!==void 0){var m=El,y=e;switch(e){case"keypress":if(Vr(t)===0)break e;case"keydown":case"keyup":m=pf;break;case"focusin":y="focus",m=ii;break;case"focusout":y="blur",m=ii;break;case"beforeblur":case"afterblur":m=ii;break;case"click":if(t.button===2)break e;case"auxclick":case"dblclick":case"mousedown":case"mousemove":case"mouseup":case"mouseout":case"mouseover":case"contextmenu":m=Ya;break;case"drag":case"dragend":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"dragstart":case"drop":m=ef;break;case"touchcancel":case"touchend":case"touchmove":case"touchstart":m=gf;break;case Ts:case Rs:case Os:m=rf;break;case Ps:m=yf;break;case"scroll":m=Jd;break;case"wheel":m=xf;break;case"copy":case"cut":case"paste":m=lf;break;case"gotpointercapture":case"lostpointercapture":case"pointercancel":case"pointerdown":case"pointermove":case"pointerout":case"pointerover":case"pointerup":m=Xa}var v=(n&4)!==0,T=!v&&e==="scroll",d=v?p!==null?p+"Capture":null:p;v=[];for(var s=c,f;s!==null;){f=s;var w=f.stateNode;if(f.tag===5&&w!==null&&(f=w,d!==null&&(w=Wt(s,d),w!=null&&v.push(Zt(s,w,f)))),T)break;s=s.return}0<v.length&&(p=new m(p,y,null,t,g),h.push({event:p,listeners:v}))}}if(!(n&7)){e:{if(p=e==="mouseover"||e==="pointerover",m=e==="mouseout"||e==="pointerout",p&&t!==Li&&(y=t.relatedTarget||t.fromElement)&&(Tn(y)||y[Xe]))break e;if((m||p)&&(p=g.window===g?g:(p=g.ownerDocument)?p.defaultView||p.parentWindow:window,m?(y=t.relatedTarget||t.toElement,m=c,y=y?Tn(y):null,y!==null&&(T=Un(y),y!==T||y.tag!==5&&y.tag!==6)&&(y=null)):(m=null,y=c),m!==y)){if(v=Ya,w="onMouseLeave",d="onMouseEnter",s="mouse",(e==="pointerout"||e==="pointerover")&&(v=Xa,w="onPointerLeave",d="onPointerEnter",s="pointer"),T=m==null?p:Gn(m),f=y==null?p:Gn(y),p=new v(w,s+"leave",m,t,g),p.target=T,p.relatedTarget=f,w=null,Tn(g)===c&&(v=new v(d,s+"enter",y,t,g),v.target=f,v.relatedTarget=T,w=v),T=w,m&&y)n:{for(v=m,d=y,s=0,f=v;f;f=$n(f))s++;for(f=0,w=d;w;w=$n(w))f++;for(;0<s-f;)v=$n(v),s--;for(;0<f-s;)d=$n(d),f--;for(;s--;){if(v===d||d!==null&&v===d.alternate)break n;v=$n(v),d=$n(d)}v=null}else v=null;m!==null&&uu(h,p,m,v,!1),y!==null&&T!==null&&uu(h,T,y,v,!0)}}e:{if(p=c?Gn(c):window,m=p.nodeName&&p.nodeName.toLowerCase(),m==="select"||m==="input"&&p.type==="file")var k=zf;else if(ba(p))if(Cs)k=Pf;else{k=Rf;var C=Tf}else(m=p.nodeName)&&m.toLowerCase()==="input"&&(p.type==="checkbox"||p.type==="radio")&&(k=Of);if(k&&(k=k(e,c))){Ss(h,k,t,g);break e}C&&C(e,p,c),e==="focusout"&&(C=p._wrapperState)&&C.controlled&&p.type==="number"&&zi(p,"number",p.value)}switch(C=c?Gn(c):window,e){case"focusin":(ba(C)||C.contentEditable==="true")&&(qn=C,Ui=c,At=null);break;case"focusout":At=Ui=qn=null;break;case"mousedown":Vi=!0;break;case"contextmenu":case"mouseup":case"dragend":Vi=!1,ru(h,t,g);break;case"selectionchange":if(If)break;case"keydown":case"keyup":ru(h,t,g)}var S;if(Nl)e:{switch(e){case"compositionstart":var E="onCompositionStart";break e;case"compositionend":E="onCompositionEnd";break e;case"compositionupdate":E="onCompositionUpdate";break e}E=void 0}else Kn?xs(e,t)&&(E="onCompositionEnd"):e==="keydown"&&t.keyCode===229&&(E="onCompositionStart");E&&(ws&&t.locale!=="ko"&&(Kn||E!=="onCompositionStart"?E==="onCompositionEnd"&&Kn&&(S=ys()):(un=g,Cl="value"in un?un.value:un.textContent,Kn=!0)),C=no(c,E),0<C.length&&(E=new Ga(E,e,null,t,g),h.push({event:E,listeners:C}),S?E.data=S:(S=ks(t),S!==null&&(E.data=S)))),(S=Sf?Cf(e,t):Ef(e,t))&&(c=no(c,"onBeforeInput"),0<c.length&&(g=new Ga("onBeforeInput","beforeinput",null,t,g),h.push({event:g,listeners:c}),g.data=S))}Ms(h,n)})}function Zt(e,n,t){return{instance:e,listener:n,currentTarget:t}}function no(e,n){for(var t=n+"Capture",r=[];e!==null;){var o=e,i=o.stateNode;o.tag===5&&i!==null&&(o=i,i=Wt(e,t),i!=null&&r.unshift(Zt(e,i,o)),i=Wt(e,n),i!=null&&r.push(Zt(e,i,o))),e=e.return}return r}function $n(e){if(e===null)return null;do e=e.return;while(e&&e.tag!==5);return e||null}function uu(e,n,t,r,o){for(var i=n._reactName,l=[];t!==null&&t!==r;){var a=t,u=a.alternate,c=a.stateNode;if(u!==null&&u===r)break;a.tag===5&&c!==null&&(a=c,o?(u=Wt(t,i),u!=null&&l.unshift(Zt(t,u,a))):o||(u=Wt(t,i),u!=null&&l.push(Zt(t,u,a)))),t=t.return}l.length!==0&&e.push({event:n,listeners:l})}var Ff=/\r\n?/g,Af=/\u0000|\uFFFD/g;function su(e){return(typeof e=="string"?e:""+e).replace(Ff,`
`).replace(Af,"")}function Lr(e,n,t){if(n=su(n),su(e)!==n&&t)throw Error(x(425))}function to(){}var Bi=null,Qi=null;function $i(e,n){return e==="textarea"||e==="noscript"||typeof n.children=="string"||typeof n.children=="number"||typeof n.dangerouslySetInnerHTML=="object"&&n.dangerouslySetInnerHTML!==null&&n.dangerouslySetInnerHTML.__html!=null}var Wi=typeof setTimeout=="function"?setTimeout:void 0,jf=typeof clearTimeout=="function"?clearTimeout:void 0,cu=typeof Promise=="function"?Promise:void 0,Uf=typeof queueMicrotask=="function"?queueMicrotask:typeof cu<"u"?function(e){return cu.resolve(null).then(e).catch(Vf)}:Wi;function Vf(e){setTimeout(function(){throw e})}function ci(e,n){var t=n,r=0;do{var o=t.nextSibling;if(e.removeChild(t),o&&o.nodeType===8)if(t=o.data,t==="/$"){if(r===0){e.removeChild(o),qt(n);return}r--}else t!=="$"&&t!=="$?"&&t!=="$!"||r++;t=o}while(t);qt(n)}function pn(e){for(;e!=null;e=e.nextSibling){var n=e.nodeType;if(n===1||n===3)break;if(n===8){if(n=e.data,n==="$"||n==="$!"||n==="$?")break;if(n==="/$")return null}}return e}function du(e){e=e.previousSibling;for(var n=0;e;){if(e.nodeType===8){var t=e.data;if(t==="$"||t==="$!"||t==="$?"){if(n===0)return e;n--}else t==="/$"&&n++}e=e.previousSibling}return null}var gt=Math.random().toString(36).slice(2),Be="__reactFiber$"+gt,Jt="__reactProps$"+gt,Xe="__reactContainer$"+gt,Hi="__reactEvents$"+gt,Bf="__reactListeners$"+gt,Qf="__reactHandles$"+gt;function Tn(e){var n=e[Be];if(n)return n;for(var t=e.parentNode;t;){if(n=t[Xe]||t[Be]){if(t=n.alternate,n.child!==null||t!==null&&t.child!==null)for(e=du(e);e!==null;){if(t=e[Be])return t;e=du(e)}return n}e=t,t=e.parentNode}return null}function ar(e){return e=e[Be]||e[Xe],!e||e.tag!==5&&e.tag!==6&&e.tag!==13&&e.tag!==3?null:e}function Gn(e){if(e.tag===5||e.tag===6)return e.stateNode;throw Error(x(33))}function Co(e){return e[Jt]||null}var Ki=[],Xn=-1;function kn(e){return{current:e}}function j(e){0>Xn||(e.current=Ki[Xn],Ki[Xn]=null,Xn--)}function F(e,n){Xn++,Ki[Xn]=e.current,e.current=n}var wn={},ie=kn(wn),fe=kn(!1),Mn=wn;function st(e,n){var t=e.type.contextTypes;if(!t)return wn;var r=e.stateNode;if(r&&r.__reactInternalMemoizedUnmaskedChildContext===n)return r.__reactInternalMemoizedMaskedChildContext;var o={},i;for(i in t)o[i]=n[i];return r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=n,e.__reactInternalMemoizedMaskedChildContext=o),o}function pe(e){return e=e.childContextTypes,e!=null}function ro(){j(fe),j(ie)}function fu(e,n,t){if(ie.current!==wn)throw Error(x(168));F(ie,n),F(fe,t)}function Ds(e,n,t){var r=e.stateNode;if(n=n.childContextTypes,typeof r.getChildContext!="function")return t;r=r.getChildContext();for(var o in r)if(!(o in n))throw Error(x(108,zd(e)||"Unknown",o));return Q({},t,r)}function oo(e){return e=(e=e.stateNode)&&e.__reactInternalMemoizedMergedChildContext||wn,Mn=ie.current,F(ie,e),F(fe,fe.current),!0}function pu(e,n,t){var r=e.stateNode;if(!r)throw Error(x(169));t?(e=Ds(e,n,Mn),r.__reactInternalMemoizedMergedChildContext=e,j(fe),j(ie),F(ie,e)):j(fe),F(fe,t)}var He=null,Eo=!1,di=!1;function Fs(e){He===null?He=[e]:He.push(e)}function $f(e){Eo=!0,Fs(e)}function Sn(){if(!di&&He!==null){di=!0;var e=0,n=M;try{var t=He;for(M=1;e<t.length;e++){var r=t[e];do r=r(!0);while(r!==null)}He=null,Eo=!1}catch(o){throw He!==null&&(He=He.slice(e+1)),as(wl,Sn),o}finally{M=n,di=!1}}return null}var Zn=[],Jn=0,io=null,lo=0,Ce=[],Ee=0,In=null,Ke=1,qe="";function Nn(e,n){Zn[Jn++]=lo,Zn[Jn++]=io,io=e,lo=n}function As(e,n,t){Ce[Ee++]=Ke,Ce[Ee++]=qe,Ce[Ee++]=In,In=e;var r=Ke;e=qe;var o=32-Ie(r)-1;r&=~(1<<o),t+=1;var i=32-Ie(n)+o;if(30<i){var l=o-o%5;i=(r&(1<<l)-1).toString(32),r>>=l,o-=l,Ke=1<<32-Ie(n)+o|t<<o|r,qe=i+e}else Ke=1<<i|t<<o|r,qe=e}function Tl(e){e.return!==null&&(Nn(e,1),As(e,1,0))}function Rl(e){for(;e===io;)io=Zn[--Jn],Zn[Jn]=null,lo=Zn[--Jn],Zn[Jn]=null;for(;e===In;)In=Ce[--Ee],Ce[Ee]=null,qe=Ce[--Ee],Ce[Ee]=null,Ke=Ce[--Ee],Ce[Ee]=null}var ve=null,ge=null,U=!1,Me=null;function js(e,n){var t=_e(5,null,null,0);t.elementType="DELETED",t.stateNode=n,t.return=e,n=e.deletions,n===null?(e.deletions=[t],e.flags|=16):n.push(t)}function mu(e,n){switch(e.tag){case 5:var t=e.type;return n=n.nodeType!==1||t.toLowerCase()!==n.nodeName.toLowerCase()?null:n,n!==null?(e.stateNode=n,ve=e,ge=pn(n.firstChild),!0):!1;case 6:return n=e.pendingProps===""||n.nodeType!==3?null:n,n!==null?(e.stateNode=n,ve=e,ge=null,!0):!1;case 13:return n=n.nodeType!==8?null:n,n!==null?(t=In!==null?{id:Ke,overflow:qe}:null,e.memoizedState={dehydrated:n,treeContext:t,retryLane:1073741824},t=_e(18,null,null,0),t.stateNode=n,t.return=e,e.child=t,ve=e,ge=null,!0):!1;default:return!1}}function qi(e){return(e.mode&1)!==0&&(e.flags&128)===0}function Yi(e){if(U){var n=ge;if(n){var t=n;if(!mu(e,n)){if(qi(e))throw Error(x(418));n=pn(t.nextSibling);var r=ve;n&&mu(e,n)?js(r,t):(e.flags=e.flags&-4097|2,U=!1,ve=e)}}else{if(qi(e))throw Error(x(418));e.flags=e.flags&-4097|2,U=!1,ve=e}}}function hu(e){for(e=e.return;e!==null&&e.tag!==5&&e.tag!==3&&e.tag!==13;)e=e.return;ve=e}function Mr(e){if(e!==ve)return!1;if(!U)return hu(e),U=!0,!1;var n;if((n=e.tag!==3)&&!(n=e.tag!==5)&&(n=e.type,n=n!=="head"&&n!=="body"&&!$i(e.type,e.memoizedProps)),n&&(n=ge)){if(qi(e))throw Us(),Error(x(418));for(;n;)js(e,n),n=pn(n.nextSibling)}if(hu(e),e.tag===13){if(e=e.memoizedState,e=e!==null?e.dehydrated:null,!e)throw Error(x(317));e:{for(e=e.nextSibling,n=0;e;){if(e.nodeType===8){var t=e.data;if(t==="/$"){if(n===0){ge=pn(e.nextSibling);break e}n--}else t!=="$"&&t!=="$!"&&t!=="$?"||n++}e=e.nextSibling}ge=null}}else ge=ve?pn(e.stateNode.nextSibling):null;return!0}function Us(){for(var e=ge;e;)e=pn(e.nextSibling)}function ct(){ge=ve=null,U=!1}function Ol(e){Me===null?Me=[e]:Me.push(e)}var Wf=be.ReactCurrentBatchConfig;function _t(e,n,t){if(e=t.ref,e!==null&&typeof e!="function"&&typeof e!="object"){if(t._owner){if(t=t._owner,t){if(t.tag!==1)throw Error(x(309));var r=t.stateNode}if(!r)throw Error(x(147,e));var o=r,i=""+e;return n!==null&&n.ref!==null&&typeof n.ref=="function"&&n.ref._stringRef===i?n.ref:(n=function(l){var a=o.refs;l===null?delete a[i]:a[i]=l},n._stringRef=i,n)}if(typeof e!="string")throw Error(x(284));if(!t._owner)throw Error(x(290,e))}return e}function Ir(e,n){throw e=Object.prototype.toString.call(n),Error(x(31,e==="[object Object]"?"object with keys {"+Object.keys(n).join(", ")+"}":e))}function gu(e){var n=e._init;return n(e._payload)}function Vs(e){function n(d,s){if(e){var f=d.deletions;f===null?(d.deletions=[s],d.flags|=16):f.push(s)}}function t(d,s){if(!e)return null;for(;s!==null;)n(d,s),s=s.sibling;return null}function r(d,s){for(d=new Map;s!==null;)s.key!==null?d.set(s.key,s):d.set(s.index,s),s=s.sibling;return d}function o(d,s){return d=vn(d,s),d.index=0,d.sibling=null,d}function i(d,s,f){return d.index=f,e?(f=d.alternate,f!==null?(f=f.index,f<s?(d.flags|=2,s):f):(d.flags|=2,s)):(d.flags|=1048576,s)}function l(d){return e&&d.alternate===null&&(d.flags|=2),d}function a(d,s,f,w){return s===null||s.tag!==6?(s=yi(f,d.mode,w),s.return=d,s):(s=o(s,f),s.return=d,s)}function u(d,s,f,w){var k=f.type;return k===Hn?g(d,s,f.props.children,w,f.key):s!==null&&(s.elementType===k||typeof k=="object"&&k!==null&&k.$$typeof===rn&&gu(k)===s.type)?(w=o(s,f.props),w.ref=_t(d,s,f),w.return=d,w):(w=qr(f.type,f.key,f.props,null,d.mode,w),w.ref=_t(d,s,f),w.return=d,w)}function c(d,s,f,w){return s===null||s.tag!==4||s.stateNode.containerInfo!==f.containerInfo||s.stateNode.implementation!==f.implementation?(s=wi(f,d.mode,w),s.return=d,s):(s=o(s,f.children||[]),s.return=d,s)}function g(d,s,f,w,k){return s===null||s.tag!==7?(s=Ln(f,d.mode,w,k),s.return=d,s):(s=o(s,f),s.return=d,s)}function h(d,s,f){if(typeof s=="string"&&s!==""||typeof s=="number")return s=yi(""+s,d.mode,f),s.return=d,s;if(typeof s=="object"&&s!==null){switch(s.$$typeof){case wr:return f=qr(s.type,s.key,s.props,null,d.mode,f),f.ref=_t(d,null,s),f.return=d,f;case Wn:return s=wi(s,d.mode,f),s.return=d,s;case rn:var w=s._init;return h(d,w(s._payload),f)}if(Ot(s)||kt(s))return s=Ln(s,d.mode,f,null),s.return=d,s;Ir(d,s)}return null}function p(d,s,f,w){var k=s!==null?s.key:null;if(typeof f=="string"&&f!==""||typeof f=="number")return k!==null?null:a(d,s,""+f,w);if(typeof f=="object"&&f!==null){switch(f.$$typeof){case wr:return f.key===k?u(d,s,f,w):null;case Wn:return f.key===k?c(d,s,f,w):null;case rn:return k=f._init,p(d,s,k(f._payload),w)}if(Ot(f)||kt(f))return k!==null?null:g(d,s,f,w,null);Ir(d,f)}return null}function m(d,s,f,w,k){if(typeof w=="string"&&w!==""||typeof w=="number")return d=d.get(f)||null,a(s,d,""+w,k);if(typeof w=="object"&&w!==null){switch(w.$$typeof){case wr:return d=d.get(w.key===null?f:w.key)||null,u(s,d,w,k);case Wn:return d=d.get(w.key===null?f:w.key)||null,c(s,d,w,k);case rn:var C=w._init;return m(d,s,f,C(w._payload),k)}if(Ot(w)||kt(w))return d=d.get(f)||null,g(s,d,w,k,null);Ir(s,w)}return null}function y(d,s,f,w){for(var k=null,C=null,S=s,E=s=0,R=null;S!==null&&E<f.length;E++){S.index>E?(R=S,S=null):R=S.sibling;var z=p(d,S,f[E],w);if(z===null){S===null&&(S=R);break}e&&S&&z.alternate===null&&n(d,S),s=i(z,s,E),C===null?k=z:C.sibling=z,C=z,S=R}if(E===f.length)return t(d,S),U&&Nn(d,E),k;if(S===null){for(;E<f.length;E++)S=h(d,f[E],w),S!==null&&(s=i(S,s,E),C===null?k=S:C.sibling=S,C=S);return U&&Nn(d,E),k}for(S=r(d,S);E<f.length;E++)R=m(S,d,E,f[E],w),R!==null&&(e&&R.alternate!==null&&S.delete(R.key===null?E:R.key),s=i(R,s,E),C===null?k=R:C.sibling=R,C=R);return e&&S.forEach(function(I){return n(d,I)}),U&&Nn(d,E),k}function v(d,s,f,w){var k=kt(f);if(typeof k!="function")throw Error(x(150));if(f=k.call(f),f==null)throw Error(x(151));for(var C=k=null,S=s,E=s=0,R=null,z=f.next();S!==null&&!z.done;E++,z=f.next()){S.index>E?(R=S,S=null):R=S.sibling;var I=p(d,S,z.value,w);if(I===null){S===null&&(S=R);break}e&&S&&I.alternate===null&&n(d,S),s=i(I,s,E),C===null?k=I:C.sibling=I,C=I,S=R}if(z.done)return t(d,S),U&&Nn(d,E),k;if(S===null){for(;!z.done;E++,z=f.next())z=h(d,z.value,w),z!==null&&(s=i(z,s,E),C===null?k=z:C.sibling=z,C=z);return U&&Nn(d,E),k}for(S=r(d,S);!z.done;E++,z=f.next())z=m(S,d,E,z.value,w),z!==null&&(e&&z.alternate!==null&&S.delete(z.key===null?E:z.key),s=i(z,s,E),C===null?k=z:C.sibling=z,C=z);return e&&S.forEach(function(en){return n(d,en)}),U&&Nn(d,E),k}function T(d,s,f,w){if(typeof f=="object"&&f!==null&&f.type===Hn&&f.key===null&&(f=f.props.children),typeof f=="object"&&f!==null){switch(f.$$typeof){case wr:e:{for(var k=f.key,C=s;C!==null;){if(C.key===k){if(k=f.type,k===Hn){if(C.tag===7){t(d,C.sibling),s=o(C,f.props.children),s.return=d,d=s;break e}}else if(C.elementType===k||typeof k=="object"&&k!==null&&k.$$typeof===rn&&gu(k)===C.type){t(d,C.sibling),s=o(C,f.props),s.ref=_t(d,C,f),s.return=d,d=s;break e}t(d,C);break}else n(d,C);C=C.sibling}f.type===Hn?(s=Ln(f.props.children,d.mode,w,f.key),s.return=d,d=s):(w=qr(f.type,f.key,f.props,null,d.mode,w),w.ref=_t(d,s,f),w.return=d,d=w)}return l(d);case Wn:e:{for(C=f.key;s!==null;){if(s.key===C)if(s.tag===4&&s.stateNode.containerInfo===f.containerInfo&&s.stateNode.implementation===f.implementation){t(d,s.sibling),s=o(s,f.children||[]),s.return=d,d=s;break e}else{t(d,s);break}else n(d,s);s=s.sibling}s=wi(f,d.mode,w),s.return=d,d=s}return l(d);case rn:return C=f._init,T(d,s,C(f._payload),w)}if(Ot(f))return y(d,s,f,w);if(kt(f))return v(d,s,f,w);Ir(d,f)}return typeof f=="string"&&f!==""||typeof f=="number"?(f=""+f,s!==null&&s.tag===6?(t(d,s.sibling),s=o(s,f),s.return=d,d=s):(t(d,s),s=yi(f,d.mode,w),s.return=d,d=s),l(d)):t(d,s)}return T}var dt=Vs(!0),Bs=Vs(!1),ao=kn(null),uo=null,bn=null,Pl=null;function Ll(){Pl=bn=uo=null}function Ml(e){var n=ao.current;j(ao),e._currentValue=n}function Gi(e,n,t){for(;e!==null;){var r=e.alternate;if((e.childLanes&n)!==n?(e.childLanes|=n,r!==null&&(r.childLanes|=n)):r!==null&&(r.childLanes&n)!==n&&(r.childLanes|=n),e===t)break;e=e.return}}function lt(e,n){uo=e,Pl=bn=null,e=e.dependencies,e!==null&&e.firstContext!==null&&(e.lanes&n&&(de=!0),e.firstContext=null)}function ze(e){var n=e._currentValue;if(Pl!==e)if(e={context:e,memoizedValue:n,next:null},bn===null){if(uo===null)throw Error(x(308));bn=e,uo.dependencies={lanes:0,firstContext:e}}else bn=bn.next=e;return n}var Rn=null;function Il(e){Rn===null?Rn=[e]:Rn.push(e)}function Qs(e,n,t,r){var o=n.interleaved;return o===null?(t.next=t,Il(n)):(t.next=o.next,o.next=t),n.interleaved=t,Ze(e,r)}function Ze(e,n){e.lanes|=n;var t=e.alternate;for(t!==null&&(t.lanes|=n),t=e,e=e.return;e!==null;)e.childLanes|=n,t=e.alternate,t!==null&&(t.childLanes|=n),t=e,e=e.return;return t.tag===3?t.stateNode:null}var on=!1;function Dl(e){e.updateQueue={baseState:e.memoizedState,firstBaseUpdate:null,lastBaseUpdate:null,shared:{pending:null,interleaved:null,lanes:0},effects:null}}function $s(e,n){e=e.updateQueue,n.updateQueue===e&&(n.updateQueue={baseState:e.baseState,firstBaseUpdate:e.firstBaseUpdate,lastBaseUpdate:e.lastBaseUpdate,shared:e.shared,effects:e.effects})}function Ye(e,n){return{eventTime:e,lane:n,tag:0,payload:null,callback:null,next:null}}function mn(e,n,t){var r=e.updateQueue;if(r===null)return null;if(r=r.shared,P&2){var o=r.pending;return o===null?n.next=n:(n.next=o.next,o.next=n),r.pending=n,Ze(e,t)}return o=r.interleaved,o===null?(n.next=n,Il(r)):(n.next=o.next,o.next=n),r.interleaved=n,Ze(e,t)}function Br(e,n,t){if(n=n.updateQueue,n!==null&&(n=n.shared,(t&4194240)!==0)){var r=n.lanes;r&=e.pendingLanes,t|=r,n.lanes=t,xl(e,t)}}function vu(e,n){var t=e.updateQueue,r=e.alternate;if(r!==null&&(r=r.updateQueue,t===r)){var o=null,i=null;if(t=t.firstBaseUpdate,t!==null){do{var l={eventTime:t.eventTime,lane:t.lane,tag:t.tag,payload:t.payload,callback:t.callback,next:null};i===null?o=i=l:i=i.next=l,t=t.next}while(t!==null);i===null?o=i=n:i=i.next=n}else o=i=n;t={baseState:r.baseState,firstBaseUpdate:o,lastBaseUpdate:i,shared:r.shared,effects:r.effects},e.updateQueue=t;return}e=t.lastBaseUpdate,e===null?t.firstBaseUpdate=n:e.next=n,t.lastBaseUpdate=n}function so(e,n,t,r){var o=e.updateQueue;on=!1;var i=o.firstBaseUpdate,l=o.lastBaseUpdate,a=o.shared.pending;if(a!==null){o.shared.pending=null;var u=a,c=u.next;u.next=null,l===null?i=c:l.next=c,l=u;var g=e.alternate;g!==null&&(g=g.updateQueue,a=g.lastBaseUpdate,a!==l&&(a===null?g.firstBaseUpdate=c:a.next=c,g.lastBaseUpdate=u))}if(i!==null){var h=o.baseState;l=0,g=c=u=null,a=i;do{var p=a.lane,m=a.eventTime;if((r&p)===p){g!==null&&(g=g.next={eventTime:m,lane:0,tag:a.tag,payload:a.payload,callback:a.callback,next:null});e:{var y=e,v=a;switch(p=n,m=t,v.tag){case 1:if(y=v.payload,typeof y=="function"){h=y.call(m,h,p);break e}h=y;break e;case 3:y.flags=y.flags&-65537|128;case 0:if(y=v.payload,p=typeof y=="function"?y.call(m,h,p):y,p==null)break e;h=Q({},h,p);break e;case 2:on=!0}}a.callback!==null&&a.lane!==0&&(e.flags|=64,p=o.effects,p===null?o.effects=[a]:p.push(a))}else m={eventTime:m,lane:p,tag:a.tag,payload:a.payload,callback:a.callback,next:null},g===null?(c=g=m,u=h):g=g.next=m,l|=p;if(a=a.next,a===null){if(a=o.shared.pending,a===null)break;p=a,a=p.next,p.next=null,o.lastBaseUpdate=p,o.shared.pending=null}}while(!0);if(g===null&&(u=h),o.baseState=u,o.firstBaseUpdate=c,o.lastBaseUpdate=g,n=o.shared.interleaved,n!==null){o=n;do l|=o.lane,o=o.next;while(o!==n)}else i===null&&(o.shared.lanes=0);Fn|=l,e.lanes=l,e.memoizedState=h}}function yu(e,n,t){if(e=n.effects,n.effects=null,e!==null)for(n=0;n<e.length;n++){var r=e[n],o=r.callback;if(o!==null){if(r.callback=null,r=t,typeof o!="function")throw Error(x(191,o));o.call(r)}}}var ur={},$e=kn(ur),bt=kn(ur),er=kn(ur);function On(e){if(e===ur)throw Error(x(174));return e}function Fl(e,n){switch(F(er,n),F(bt,e),F($e,ur),e=n.nodeType,e){case 9:case 11:n=(n=n.documentElement)?n.namespaceURI:Ri(null,"");break;default:e=e===8?n.parentNode:n,n=e.namespaceURI||null,e=e.tagName,n=Ri(n,e)}j($e),F($e,n)}function ft(){j($e),j(bt),j(er)}function Ws(e){On(er.current);var n=On($e.current),t=Ri(n,e.type);n!==t&&(F(bt,e),F($e,t))}function Al(e){bt.current===e&&(j($e),j(bt))}var V=kn(0);function co(e){for(var n=e;n!==null;){if(n.tag===13){var t=n.memoizedState;if(t!==null&&(t=t.dehydrated,t===null||t.data==="$?"||t.data==="$!"))return n}else if(n.tag===19&&n.memoizedProps.revealOrder!==void 0){if(n.flags&128)return n}else if(n.child!==null){n.child.return=n,n=n.child;continue}if(n===e)break;for(;n.sibling===null;){if(n.return===null||n.return===e)return null;n=n.return}n.sibling.return=n.return,n=n.sibling}return null}var fi=[];function jl(){for(var e=0;e<fi.length;e++)fi[e]._workInProgressVersionPrimary=null;fi.length=0}var Qr=be.ReactCurrentDispatcher,pi=be.ReactCurrentBatchConfig,Dn=0,B=null,q=null,G=null,fo=!1,jt=!1,nr=0,Hf=0;function te(){throw Error(x(321))}function Ul(e,n){if(n===null)return!1;for(var t=0;t<n.length&&t<e.length;t++)if(!Fe(e[t],n[t]))return!1;return!0}function Vl(e,n,t,r,o,i){if(Dn=i,B=n,n.memoizedState=null,n.updateQueue=null,n.lanes=0,Qr.current=e===null||e.memoizedState===null?Gf:Xf,e=t(r,o),jt){i=0;do{if(jt=!1,nr=0,25<=i)throw Error(x(301));i+=1,G=q=null,n.updateQueue=null,Qr.current=Zf,e=t(r,o)}while(jt)}if(Qr.current=po,n=q!==null&&q.next!==null,Dn=0,G=q=B=null,fo=!1,n)throw Error(x(300));return e}function Bl(){var e=nr!==0;return nr=0,e}function Ve(){var e={memoizedState:null,baseState:null,baseQueue:null,queue:null,next:null};return G===null?B.memoizedState=G=e:G=G.next=e,G}function Te(){if(q===null){var e=B.alternate;e=e!==null?e.memoizedState:null}else e=q.next;var n=G===null?B.memoizedState:G.next;if(n!==null)G=n,q=e;else{if(e===null)throw Error(x(310));q=e,e={memoizedState:q.memoizedState,baseState:q.baseState,baseQueue:q.baseQueue,queue:q.queue,next:null},G===null?B.memoizedState=G=e:G=G.next=e}return G}function tr(e,n){return typeof n=="function"?n(e):n}function mi(e){var n=Te(),t=n.queue;if(t===null)throw Error(x(311));t.lastRenderedReducer=e;var r=q,o=r.baseQueue,i=t.pending;if(i!==null){if(o!==null){var l=o.next;o.next=i.next,i.next=l}r.baseQueue=o=i,t.pending=null}if(o!==null){i=o.next,r=r.baseState;var a=l=null,u=null,c=i;do{var g=c.lane;if((Dn&g)===g)u!==null&&(u=u.next={lane:0,action:c.action,hasEagerState:c.hasEagerState,eagerState:c.eagerState,next:null}),r=c.hasEagerState?c.eagerState:e(r,c.action);else{var h={lane:g,action:c.action,hasEagerState:c.hasEagerState,eagerState:c.eagerState,next:null};u===null?(a=u=h,l=r):u=u.next=h,B.lanes|=g,Fn|=g}c=c.next}while(c!==null&&c!==i);u===null?l=r:u.next=a,Fe(r,n.memoizedState)||(de=!0),n.memoizedState=r,n.baseState=l,n.baseQueue=u,t.lastRenderedState=r}if(e=t.interleaved,e!==null){o=e;do i=o.lane,B.lanes|=i,Fn|=i,o=o.next;while(o!==e)}else o===null&&(t.lanes=0);return[n.memoizedState,t.dispatch]}function hi(e){var n=Te(),t=n.queue;if(t===null)throw Error(x(311));t.lastRenderedReducer=e;var r=t.dispatch,o=t.pending,i=n.memoizedState;if(o!==null){t.pending=null;var l=o=o.next;do i=e(i,l.action),l=l.next;while(l!==o);Fe(i,n.memoizedState)||(de=!0),n.memoizedState=i,n.baseQueue===null&&(n.baseState=i),t.lastRenderedState=i}return[i,r]}function Hs(){}function Ks(e,n){var t=B,r=Te(),o=n(),i=!Fe(r.memoizedState,o);if(i&&(r.memoizedState=o,de=!0),r=r.queue,Ql(Gs.bind(null,t,r,e),[e]),r.getSnapshot!==n||i||G!==null&&G.memoizedState.tag&1){if(t.flags|=2048,rr(9,Ys.bind(null,t,r,o,n),void 0,null),X===null)throw Error(x(349));Dn&30||qs(t,n,o)}return o}function qs(e,n,t){e.flags|=16384,e={getSnapshot:n,value:t},n=B.updateQueue,n===null?(n={lastEffect:null,stores:null},B.updateQueue=n,n.stores=[e]):(t=n.stores,t===null?n.stores=[e]:t.push(e))}function Ys(e,n,t,r){n.value=t,n.getSnapshot=r,Xs(n)&&Zs(e)}function Gs(e,n,t){return t(function(){Xs(n)&&Zs(e)})}function Xs(e){var n=e.getSnapshot;e=e.value;try{var t=n();return!Fe(e,t)}catch{return!0}}function Zs(e){var n=Ze(e,1);n!==null&&De(n,e,1,-1)}function wu(e){var n=Ve();return typeof e=="function"&&(e=e()),n.memoizedState=n.baseState=e,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:tr,lastRenderedState:e},n.queue=e,e=e.dispatch=Yf.bind(null,B,e),[n.memoizedState,e]}function rr(e,n,t,r){return e={tag:e,create:n,destroy:t,deps:r,next:null},n=B.updateQueue,n===null?(n={lastEffect:null,stores:null},B.updateQueue=n,n.lastEffect=e.next=e):(t=n.lastEffect,t===null?n.lastEffect=e.next=e:(r=t.next,t.next=e,e.next=r,n.lastEffect=e)),e}function Js(){return Te().memoizedState}function $r(e,n,t,r){var o=Ve();B.flags|=e,o.memoizedState=rr(1|n,t,void 0,r===void 0?null:r)}function _o(e,n,t,r){var o=Te();r=r===void 0?null:r;var i=void 0;if(q!==null){var l=q.memoizedState;if(i=l.destroy,r!==null&&Ul(r,l.deps)){o.memoizedState=rr(n,t,i,r);return}}B.flags|=e,o.memoizedState=rr(1|n,t,i,r)}function xu(e,n){return $r(8390656,8,e,n)}function Ql(e,n){return _o(2048,8,e,n)}function bs(e,n){return _o(4,2,e,n)}function ec(e,n){return _o(4,4,e,n)}function nc(e,n){if(typeof n=="function")return e=e(),n(e),function(){n(null)};if(n!=null)return e=e(),n.current=e,function(){n.current=null}}function tc(e,n,t){return t=t!=null?t.concat([e]):null,_o(4,4,nc.bind(null,n,e),t)}function $l(){}function rc(e,n){var t=Te();n=n===void 0?null:n;var r=t.memoizedState;return r!==null&&n!==null&&Ul(n,r[1])?r[0]:(t.memoizedState=[e,n],e)}function oc(e,n){var t=Te();n=n===void 0?null:n;var r=t.memoizedState;return r!==null&&n!==null&&Ul(n,r[1])?r[0]:(e=e(),t.memoizedState=[e,n],e)}function ic(e,n,t){return Dn&21?(Fe(t,n)||(t=cs(),B.lanes|=t,Fn|=t,e.baseState=!0),n):(e.baseState&&(e.baseState=!1,de=!0),e.memoizedState=t)}function Kf(e,n){var t=M;M=t!==0&&4>t?t:4,e(!0);var r=pi.transition;pi.transition={};try{e(!1),n()}finally{M=t,pi.transition=r}}function lc(){return Te().memoizedState}function qf(e,n,t){var r=gn(e);if(t={lane:r,action:t,hasEagerState:!1,eagerState:null,next:null},ac(e))uc(n,t);else if(t=Qs(e,n,t,r),t!==null){var o=ue();De(t,e,r,o),sc(t,n,r)}}function Yf(e,n,t){var r=gn(e),o={lane:r,action:t,hasEagerState:!1,eagerState:null,next:null};if(ac(e))uc(n,o);else{var i=e.alternate;if(e.lanes===0&&(i===null||i.lanes===0)&&(i=n.lastRenderedReducer,i!==null))try{var l=n.lastRenderedState,a=i(l,t);if(o.hasEagerState=!0,o.eagerState=a,Fe(a,l)){var u=n.interleaved;u===null?(o.next=o,Il(n)):(o.next=u.next,u.next=o),n.interleaved=o;return}}catch{}finally{}t=Qs(e,n,o,r),t!==null&&(o=ue(),De(t,e,r,o),sc(t,n,r))}}function ac(e){var n=e.alternate;return e===B||n!==null&&n===B}function uc(e,n){jt=fo=!0;var t=e.pending;t===null?n.next=n:(n.next=t.next,t.next=n),e.pending=n}function sc(e,n,t){if(t&4194240){var r=n.lanes;r&=e.pendingLanes,t|=r,n.lanes=t,xl(e,t)}}var po={readContext:ze,useCallback:te,useContext:te,useEffect:te,useImperativeHandle:te,useInsertionEffect:te,useLayoutEffect:te,useMemo:te,useReducer:te,useRef:te,useState:te,useDebugValue:te,useDeferredValue:te,useTransition:te,useMutableSource:te,useSyncExternalStore:te,useId:te,unstable_isNewReconciler:!1},Gf={readContext:ze,useCallback:function(e,n){return Ve().memoizedState=[e,n===void 0?null:n],e},useContext:ze,useEffect:xu,useImperativeHandle:function(e,n,t){return t=t!=null?t.concat([e]):null,$r(4194308,4,nc.bind(null,n,e),t)},useLayoutEffect:function(e,n){return $r(4194308,4,e,n)},useInsertionEffect:function(e,n){return $r(4,2,e,n)},useMemo:function(e,n){var t=Ve();return n=n===void 0?null:n,e=e(),t.memoizedState=[e,n],e},useReducer:function(e,n,t){var r=Ve();return n=t!==void 0?t(n):n,r.memoizedState=r.baseState=n,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:e,lastRenderedState:n},r.queue=e,e=e.dispatch=qf.bind(null,B,e),[r.memoizedState,e]},useRef:function(e){var n=Ve();return e={current:e},n.memoizedState=e},useState:wu,useDebugValue:$l,useDeferredValue:function(e){return Ve().memoizedState=e},useTransition:function(){var e=wu(!1),n=e[0];return e=Kf.bind(null,e[1]),Ve().memoizedState=e,[n,e]},useMutableSource:function(){},useSyncExternalStore:function(e,n,t){var r=B,o=Ve();if(U){if(t===void 0)throw Error(x(407));t=t()}else{if(t=n(),X===null)throw Error(x(349));Dn&30||qs(r,n,t)}o.memoizedState=t;var i={value:t,getSnapshot:n};return o.queue=i,xu(Gs.bind(null,r,i,e),[e]),r.flags|=2048,rr(9,Ys.bind(null,r,i,t,n),void 0,null),t},useId:function(){var e=Ve(),n=X.identifierPrefix;if(U){var t=qe,r=Ke;t=(r&~(1<<32-Ie(r)-1)).toString(32)+t,n=":"+n+"R"+t,t=nr++,0<t&&(n+="H"+t.toString(32)),n+=":"}else t=Hf++,n=":"+n+"r"+t.toString(32)+":";return e.memoizedState=n},unstable_isNewReconciler:!1},Xf={readContext:ze,useCallback:rc,useContext:ze,useEffect:Ql,useImperativeHandle:tc,useInsertionEffect:bs,useLayoutEffect:ec,useMemo:oc,useReducer:mi,useRef:Js,useState:function(){return mi(tr)},useDebugValue:$l,useDeferredValue:function(e){var n=Te();return ic(n,q.memoizedState,e)},useTransition:function(){var e=mi(tr)[0],n=Te().memoizedState;return[e,n]},useMutableSource:Hs,useSyncExternalStore:Ks,useId:lc,unstable_isNewReconciler:!1},Zf={readContext:ze,useCallback:rc,useContext:ze,useEffect:Ql,useImperativeHandle:tc,useInsertionEffect:bs,useLayoutEffect:ec,useMemo:oc,useReducer:hi,useRef:Js,useState:function(){return hi(tr)},useDebugValue:$l,useDeferredValue:function(e){var n=Te();return q===null?n.memoizedState=e:ic(n,q.memoizedState,e)},useTransition:function(){var e=hi(tr)[0],n=Te().memoizedState;return[e,n]},useMutableSource:Hs,useSyncExternalStore:Ks,useId:lc,unstable_isNewReconciler:!1};function Pe(e,n){if(e&&e.defaultProps){n=Q({},n),e=e.defaultProps;for(var t in e)n[t]===void 0&&(n[t]=e[t]);return n}return n}function Xi(e,n,t,r){n=e.memoizedState,t=t(r,n),t=t==null?n:Q({},n,t),e.memoizedState=t,e.lanes===0&&(e.updateQueue.baseState=t)}var No={isMounted:function(e){return(e=e._reactInternals)?Un(e)===e:!1},enqueueSetState:function(e,n,t){e=e._reactInternals;var r=ue(),o=gn(e),i=Ye(r,o);i.payload=n,t!=null&&(i.callback=t),n=mn(e,i,o),n!==null&&(De(n,e,o,r),Br(n,e,o))},enqueueReplaceState:function(e,n,t){e=e._reactInternals;var r=ue(),o=gn(e),i=Ye(r,o);i.tag=1,i.payload=n,t!=null&&(i.callback=t),n=mn(e,i,o),n!==null&&(De(n,e,o,r),Br(n,e,o))},enqueueForceUpdate:function(e,n){e=e._reactInternals;var t=ue(),r=gn(e),o=Ye(t,r);o.tag=2,n!=null&&(o.callback=n),n=mn(e,o,r),n!==null&&(De(n,e,r,t),Br(n,e,r))}};function ku(e,n,t,r,o,i,l){return e=e.stateNode,typeof e.shouldComponentUpdate=="function"?e.shouldComponentUpdate(r,i,l):n.prototype&&n.prototype.isPureReactComponent?!Gt(t,r)||!Gt(o,i):!0}function cc(e,n,t){var r=!1,o=wn,i=n.contextType;return typeof i=="object"&&i!==null?i=ze(i):(o=pe(n)?Mn:ie.current,r=n.contextTypes,i=(r=r!=null)?st(e,o):wn),n=new n(t,i),e.memoizedState=n.state!==null&&n.state!==void 0?n.state:null,n.updater=No,e.stateNode=n,n._reactInternals=e,r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=o,e.__reactInternalMemoizedMaskedChildContext=i),n}function Su(e,n,t,r){e=n.state,typeof n.componentWillReceiveProps=="function"&&n.componentWillReceiveProps(t,r),typeof n.UNSAFE_componentWillReceiveProps=="function"&&n.UNSAFE_componentWillReceiveProps(t,r),n.state!==e&&No.enqueueReplaceState(n,n.state,null)}function Zi(e,n,t,r){var o=e.stateNode;o.props=t,o.state=e.memoizedState,o.refs={},Dl(e);var i=n.contextType;typeof i=="object"&&i!==null?o.context=ze(i):(i=pe(n)?Mn:ie.current,o.context=st(e,i)),o.state=e.memoizedState,i=n.getDerivedStateFromProps,typeof i=="function"&&(Xi(e,n,i,t),o.state=e.memoizedState),typeof n.getDerivedStateFromProps=="function"||typeof o.getSnapshotBeforeUpdate=="function"||typeof o.UNSAFE_componentWillMount!="function"&&typeof o.componentWillMount!="function"||(n=o.state,typeof o.componentWillMount=="function"&&o.componentWillMount(),typeof o.UNSAFE_componentWillMount=="function"&&o.UNSAFE_componentWillMount(),n!==o.state&&No.enqueueReplaceState(o,o.state,null),so(e,t,o,r),o.state=e.memoizedState),typeof o.componentDidMount=="function"&&(e.flags|=4194308)}function pt(e,n){try{var t="",r=n;do t+=Nd(r),r=r.return;while(r);var o=t}catch(i){o=`
Error generating stack: `+i.message+`
`+i.stack}return{value:e,source:n,stack:o,digest:null}}function gi(e,n,t){return{value:e,source:null,stack:t??null,digest:n??null}}function Ji(e,n){try{console.error(n.value)}catch(t){setTimeout(function(){throw t})}}var Jf=typeof WeakMap=="function"?WeakMap:Map;function dc(e,n,t){t=Ye(-1,t),t.tag=3,t.payload={element:null};var r=n.value;return t.callback=function(){ho||(ho=!0,ul=r),Ji(e,n)},t}function fc(e,n,t){t=Ye(-1,t),t.tag=3;var r=e.type.getDerivedStateFromError;if(typeof r=="function"){var o=n.value;t.payload=function(){return r(o)},t.callback=function(){Ji(e,n)}}var i=e.stateNode;return i!==null&&typeof i.componentDidCatch=="function"&&(t.callback=function(){Ji(e,n),typeof r!="function"&&(hn===null?hn=new Set([this]):hn.add(this));var l=n.stack;this.componentDidCatch(n.value,{componentStack:l!==null?l:""})}),t}function Cu(e,n,t){var r=e.pingCache;if(r===null){r=e.pingCache=new Jf;var o=new Set;r.set(n,o)}else o=r.get(n),o===void 0&&(o=new Set,r.set(n,o));o.has(t)||(o.add(t),e=fp.bind(null,e,n,t),n.then(e,e))}function Eu(e){do{var n;if((n=e.tag===13)&&(n=e.memoizedState,n=n!==null?n.dehydrated!==null:!0),n)return e;e=e.return}while(e!==null);return null}function _u(e,n,t,r,o){return e.mode&1?(e.flags|=65536,e.lanes=o,e):(e===n?e.flags|=65536:(e.flags|=128,t.flags|=131072,t.flags&=-52805,t.tag===1&&(t.alternate===null?t.tag=17:(n=Ye(-1,1),n.tag=2,mn(t,n,1))),t.lanes|=1),e)}var bf=be.ReactCurrentOwner,de=!1;function ae(e,n,t,r){n.child=e===null?Bs(n,null,t,r):dt(n,e.child,t,r)}function Nu(e,n,t,r,o){t=t.render;var i=n.ref;return lt(n,o),r=Vl(e,n,t,r,i,o),t=Bl(),e!==null&&!de?(n.updateQueue=e.updateQueue,n.flags&=-2053,e.lanes&=~o,Je(e,n,o)):(U&&t&&Tl(n),n.flags|=1,ae(e,n,r,o),n.child)}function zu(e,n,t,r,o){if(e===null){var i=t.type;return typeof i=="function"&&!Zl(i)&&i.defaultProps===void 0&&t.compare===null&&t.defaultProps===void 0?(n.tag=15,n.type=i,pc(e,n,i,r,o)):(e=qr(t.type,null,r,n,n.mode,o),e.ref=n.ref,e.return=n,n.child=e)}if(i=e.child,!(e.lanes&o)){var l=i.memoizedProps;if(t=t.compare,t=t!==null?t:Gt,t(l,r)&&e.ref===n.ref)return Je(e,n,o)}return n.flags|=1,e=vn(i,r),e.ref=n.ref,e.return=n,n.child=e}function pc(e,n,t,r,o){if(e!==null){var i=e.memoizedProps;if(Gt(i,r)&&e.ref===n.ref)if(de=!1,n.pendingProps=r=i,(e.lanes&o)!==0)e.flags&131072&&(de=!0);else return n.lanes=e.lanes,Je(e,n,o)}return bi(e,n,t,r,o)}function mc(e,n,t){var r=n.pendingProps,o=r.children,i=e!==null?e.memoizedState:null;if(r.mode==="hidden")if(!(n.mode&1))n.memoizedState={baseLanes:0,cachePool:null,transitions:null},F(nt,he),he|=t;else{if(!(t&1073741824))return e=i!==null?i.baseLanes|t:t,n.lanes=n.childLanes=1073741824,n.memoizedState={baseLanes:e,cachePool:null,transitions:null},n.updateQueue=null,F(nt,he),he|=e,null;n.memoizedState={baseLanes:0,cachePool:null,transitions:null},r=i!==null?i.baseLanes:t,F(nt,he),he|=r}else i!==null?(r=i.baseLanes|t,n.memoizedState=null):r=t,F(nt,he),he|=r;return ae(e,n,o,t),n.child}function hc(e,n){var t=n.ref;(e===null&&t!==null||e!==null&&e.ref!==t)&&(n.flags|=512,n.flags|=2097152)}function bi(e,n,t,r,o){var i=pe(t)?Mn:ie.current;return i=st(n,i),lt(n,o),t=Vl(e,n,t,r,i,o),r=Bl(),e!==null&&!de?(n.updateQueue=e.updateQueue,n.flags&=-2053,e.lanes&=~o,Je(e,n,o)):(U&&r&&Tl(n),n.flags|=1,ae(e,n,t,o),n.child)}function Tu(e,n,t,r,o){if(pe(t)){var i=!0;oo(n)}else i=!1;if(lt(n,o),n.stateNode===null)Wr(e,n),cc(n,t,r),Zi(n,t,r,o),r=!0;else if(e===null){var l=n.stateNode,a=n.memoizedProps;l.props=a;var u=l.context,c=t.contextType;typeof c=="object"&&c!==null?c=ze(c):(c=pe(t)?Mn:ie.current,c=st(n,c));var g=t.getDerivedStateFromProps,h=typeof g=="function"||typeof l.getSnapshotBeforeUpdate=="function";h||typeof l.UNSAFE_componentWillReceiveProps!="function"&&typeof l.componentWillReceiveProps!="function"||(a!==r||u!==c)&&Su(n,l,r,c),on=!1;var p=n.memoizedState;l.state=p,so(n,r,l,o),u=n.memoizedState,a!==r||p!==u||fe.current||on?(typeof g=="function"&&(Xi(n,t,g,r),u=n.memoizedState),(a=on||ku(n,t,a,r,p,u,c))?(h||typeof l.UNSAFE_componentWillMount!="function"&&typeof l.componentWillMount!="function"||(typeof l.componentWillMount=="function"&&l.componentWillMount(),typeof l.UNSAFE_componentWillMount=="function"&&l.UNSAFE_componentWillMount()),typeof l.componentDidMount=="function"&&(n.flags|=4194308)):(typeof l.componentDidMount=="function"&&(n.flags|=4194308),n.memoizedProps=r,n.memoizedState=u),l.props=r,l.state=u,l.context=c,r=a):(typeof l.componentDidMount=="function"&&(n.flags|=4194308),r=!1)}else{l=n.stateNode,$s(e,n),a=n.memoizedProps,c=n.type===n.elementType?a:Pe(n.type,a),l.props=c,h=n.pendingProps,p=l.context,u=t.contextType,typeof u=="object"&&u!==null?u=ze(u):(u=pe(t)?Mn:ie.current,u=st(n,u));var m=t.getDerivedStateFromProps;(g=typeof m=="function"||typeof l.getSnapshotBeforeUpdate=="function")||typeof l.UNSAFE_componentWillReceiveProps!="function"&&typeof l.componentWillReceiveProps!="function"||(a!==h||p!==u)&&Su(n,l,r,u),on=!1,p=n.memoizedState,l.state=p,so(n,r,l,o);var y=n.memoizedState;a!==h||p!==y||fe.current||on?(typeof m=="function"&&(Xi(n,t,m,r),y=n.memoizedState),(c=on||ku(n,t,c,r,p,y,u)||!1)?(g||typeof l.UNSAFE_componentWillUpdate!="function"&&typeof l.componentWillUpdate!="function"||(typeof l.componentWillUpdate=="function"&&l.componentWillUpdate(r,y,u),typeof l.UNSAFE_componentWillUpdate=="function"&&l.UNSAFE_componentWillUpdate(r,y,u)),typeof l.componentDidUpdate=="function"&&(n.flags|=4),typeof l.getSnapshotBeforeUpdate=="function"&&(n.flags|=1024)):(typeof l.componentDidUpdate!="function"||a===e.memoizedProps&&p===e.memoizedState||(n.flags|=4),typeof l.getSnapshotBeforeUpdate!="function"||a===e.memoizedProps&&p===e.memoizedState||(n.flags|=1024),n.memoizedProps=r,n.memoizedState=y),l.props=r,l.state=y,l.context=u,r=c):(typeof l.componentDidUpdate!="function"||a===e.memoizedProps&&p===e.memoizedState||(n.flags|=4),typeof l.getSnapshotBeforeUpdate!="function"||a===e.memoizedProps&&p===e.memoizedState||(n.flags|=1024),r=!1)}return el(e,n,t,r,i,o)}function el(e,n,t,r,o,i){hc(e,n);var l=(n.flags&128)!==0;if(!r&&!l)return o&&pu(n,t,!1),Je(e,n,i);r=n.stateNode,bf.current=n;var a=l&&typeof t.getDerivedStateFromError!="function"?null:r.render();return n.flags|=1,e!==null&&l?(n.child=dt(n,e.child,null,i),n.child=dt(n,null,a,i)):ae(e,n,a,i),n.memoizedState=r.state,o&&pu(n,t,!0),n.child}function gc(e){var n=e.stateNode;n.pendingContext?fu(e,n.pendingContext,n.pendingContext!==n.context):n.context&&fu(e,n.context,!1),Fl(e,n.containerInfo)}function Ru(e,n,t,r,o){return ct(),Ol(o),n.flags|=256,ae(e,n,t,r),n.child}var nl={dehydrated:null,treeContext:null,retryLane:0};function tl(e){return{baseLanes:e,cachePool:null,transitions:null}}function vc(e,n,t){var r=n.pendingProps,o=V.current,i=!1,l=(n.flags&128)!==0,a;if((a=l)||(a=e!==null&&e.memoizedState===null?!1:(o&2)!==0),a?(i=!0,n.flags&=-129):(e===null||e.memoizedState!==null)&&(o|=1),F(V,o&1),e===null)return Yi(n),e=n.memoizedState,e!==null&&(e=e.dehydrated,e!==null)?(n.mode&1?e.data==="$!"?n.lanes=8:n.lanes=1073741824:n.lanes=1,null):(l=r.children,e=r.fallback,i?(r=n.mode,i=n.child,l={mode:"hidden",children:l},!(r&1)&&i!==null?(i.childLanes=0,i.pendingProps=l):i=Ro(l,r,0,null),e=Ln(e,r,t,null),i.return=n,e.return=n,i.sibling=e,n.child=i,n.child.memoizedState=tl(t),n.memoizedState=nl,e):Wl(n,l));if(o=e.memoizedState,o!==null&&(a=o.dehydrated,a!==null))return ep(e,n,l,r,a,o,t);if(i){i=r.fallback,l=n.mode,o=e.child,a=o.sibling;var u={mode:"hidden",children:r.children};return!(l&1)&&n.child!==o?(r=n.child,r.childLanes=0,r.pendingProps=u,n.deletions=null):(r=vn(o,u),r.subtreeFlags=o.subtreeFlags&14680064),a!==null?i=vn(a,i):(i=Ln(i,l,t,null),i.flags|=2),i.return=n,r.return=n,r.sibling=i,n.child=r,r=i,i=n.child,l=e.child.memoizedState,l=l===null?tl(t):{baseLanes:l.baseLanes|t,cachePool:null,transitions:l.transitions},i.memoizedState=l,i.childLanes=e.childLanes&~t,n.memoizedState=nl,r}return i=e.child,e=i.sibling,r=vn(i,{mode:"visible",children:r.children}),!(n.mode&1)&&(r.lanes=t),r.return=n,r.sibling=null,e!==null&&(t=n.deletions,t===null?(n.deletions=[e],n.flags|=16):t.push(e)),n.child=r,n.memoizedState=null,r}function Wl(e,n){return n=Ro({mode:"visible",children:n},e.mode,0,null),n.return=e,e.child=n}function Dr(e,n,t,r){return r!==null&&Ol(r),dt(n,e.child,null,t),e=Wl(n,n.pendingProps.children),e.flags|=2,n.memoizedState=null,e}function ep(e,n,t,r,o,i,l){if(t)return n.flags&256?(n.flags&=-257,r=gi(Error(x(422))),Dr(e,n,l,r)):n.memoizedState!==null?(n.child=e.child,n.flags|=128,null):(i=r.fallback,o=n.mode,r=Ro({mode:"visible",children:r.children},o,0,null),i=Ln(i,o,l,null),i.flags|=2,r.return=n,i.return=n,r.sibling=i,n.child=r,n.mode&1&&dt(n,e.child,null,l),n.child.memoizedState=tl(l),n.memoizedState=nl,i);if(!(n.mode&1))return Dr(e,n,l,null);if(o.data==="$!"){if(r=o.nextSibling&&o.nextSibling.dataset,r)var a=r.dgst;return r=a,i=Error(x(419)),r=gi(i,r,void 0),Dr(e,n,l,r)}if(a=(l&e.childLanes)!==0,de||a){if(r=X,r!==null){switch(l&-l){case 4:o=2;break;case 16:o=8;break;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:o=32;break;case 536870912:o=268435456;break;default:o=0}o=o&(r.suspendedLanes|l)?0:o,o!==0&&o!==i.retryLane&&(i.retryLane=o,Ze(e,o),De(r,e,o,-1))}return Xl(),r=gi(Error(x(421))),Dr(e,n,l,r)}return o.data==="$?"?(n.flags|=128,n.child=e.child,n=pp.bind(null,e),o._reactRetry=n,null):(e=i.treeContext,ge=pn(o.nextSibling),ve=n,U=!0,Me=null,e!==null&&(Ce[Ee++]=Ke,Ce[Ee++]=qe,Ce[Ee++]=In,Ke=e.id,qe=e.overflow,In=n),n=Wl(n,r.children),n.flags|=4096,n)}function Ou(e,n,t){e.lanes|=n;var r=e.alternate;r!==null&&(r.lanes|=n),Gi(e.return,n,t)}function vi(e,n,t,r,o){var i=e.memoizedState;i===null?e.memoizedState={isBackwards:n,rendering:null,renderingStartTime:0,last:r,tail:t,tailMode:o}:(i.isBackwards=n,i.rendering=null,i.renderingStartTime=0,i.last=r,i.tail=t,i.tailMode=o)}function yc(e,n,t){var r=n.pendingProps,o=r.revealOrder,i=r.tail;if(ae(e,n,r.children,t),r=V.current,r&2)r=r&1|2,n.flags|=128;else{if(e!==null&&e.flags&128)e:for(e=n.child;e!==null;){if(e.tag===13)e.memoizedState!==null&&Ou(e,t,n);else if(e.tag===19)Ou(e,t,n);else if(e.child!==null){e.child.return=e,e=e.child;continue}if(e===n)break e;for(;e.sibling===null;){if(e.return===null||e.return===n)break e;e=e.return}e.sibling.return=e.return,e=e.sibling}r&=1}if(F(V,r),!(n.mode&1))n.memoizedState=null;else switch(o){case"forwards":for(t=n.child,o=null;t!==null;)e=t.alternate,e!==null&&co(e)===null&&(o=t),t=t.sibling;t=o,t===null?(o=n.child,n.child=null):(o=t.sibling,t.sibling=null),vi(n,!1,o,t,i);break;case"backwards":for(t=null,o=n.child,n.child=null;o!==null;){if(e=o.alternate,e!==null&&co(e)===null){n.child=o;break}e=o.sibling,o.sibling=t,t=o,o=e}vi(n,!0,t,null,i);break;case"together":vi(n,!1,null,null,void 0);break;default:n.memoizedState=null}return n.child}function Wr(e,n){!(n.mode&1)&&e!==null&&(e.alternate=null,n.alternate=null,n.flags|=2)}function Je(e,n,t){if(e!==null&&(n.dependencies=e.dependencies),Fn|=n.lanes,!(t&n.childLanes))return null;if(e!==null&&n.child!==e.child)throw Error(x(153));if(n.child!==null){for(e=n.child,t=vn(e,e.pendingProps),n.child=t,t.return=n;e.sibling!==null;)e=e.sibling,t=t.sibling=vn(e,e.pendingProps),t.return=n;t.sibling=null}return n.child}function np(e,n,t){switch(n.tag){case 3:gc(n),ct();break;case 5:Ws(n);break;case 1:pe(n.type)&&oo(n);break;case 4:Fl(n,n.stateNode.containerInfo);break;case 10:var r=n.type._context,o=n.memoizedProps.value;F(ao,r._currentValue),r._currentValue=o;break;case 13:if(r=n.memoizedState,r!==null)return r.dehydrated!==null?(F(V,V.current&1),n.flags|=128,null):t&n.child.childLanes?vc(e,n,t):(F(V,V.current&1),e=Je(e,n,t),e!==null?e.sibling:null);F(V,V.current&1);break;case 19:if(r=(t&n.childLanes)!==0,e.flags&128){if(r)return yc(e,n,t);n.flags|=128}if(o=n.memoizedState,o!==null&&(o.rendering=null,o.tail=null,o.lastEffect=null),F(V,V.current),r)break;return null;case 22:case 23:return n.lanes=0,mc(e,n,t)}return Je(e,n,t)}var wc,rl,xc,kc;wc=function(e,n){for(var t=n.child;t!==null;){if(t.tag===5||t.tag===6)e.appendChild(t.stateNode);else if(t.tag!==4&&t.child!==null){t.child.return=t,t=t.child;continue}if(t===n)break;for(;t.sibling===null;){if(t.return===null||t.return===n)return;t=t.return}t.sibling.return=t.return,t=t.sibling}};rl=function(){};xc=function(e,n,t,r){var o=e.memoizedProps;if(o!==r){e=n.stateNode,On($e.current);var i=null;switch(t){case"input":o=_i(e,o),r=_i(e,r),i=[];break;case"select":o=Q({},o,{value:void 0}),r=Q({},r,{value:void 0}),i=[];break;case"textarea":o=Ti(e,o),r=Ti(e,r),i=[];break;default:typeof o.onClick!="function"&&typeof r.onClick=="function"&&(e.onclick=to)}Oi(t,r);var l;t=null;for(c in o)if(!r.hasOwnProperty(c)&&o.hasOwnProperty(c)&&o[c]!=null)if(c==="style"){var a=o[c];for(l in a)a.hasOwnProperty(l)&&(t||(t={}),t[l]="")}else c!=="dangerouslySetInnerHTML"&&c!=="children"&&c!=="suppressContentEditableWarning"&&c!=="suppressHydrationWarning"&&c!=="autoFocus"&&(Qt.hasOwnProperty(c)?i||(i=[]):(i=i||[]).push(c,null));for(c in r){var u=r[c];if(a=o!=null?o[c]:void 0,r.hasOwnProperty(c)&&u!==a&&(u!=null||a!=null))if(c==="style")if(a){for(l in a)!a.hasOwnProperty(l)||u&&u.hasOwnProperty(l)||(t||(t={}),t[l]="");for(l in u)u.hasOwnProperty(l)&&a[l]!==u[l]&&(t||(t={}),t[l]=u[l])}else t||(i||(i=[]),i.push(c,t)),t=u;else c==="dangerouslySetInnerHTML"?(u=u?u.__html:void 0,a=a?a.__html:void 0,u!=null&&a!==u&&(i=i||[]).push(c,u)):c==="children"?typeof u!="string"&&typeof u!="number"||(i=i||[]).push(c,""+u):c!=="suppressContentEditableWarning"&&c!=="suppressHydrationWarning"&&(Qt.hasOwnProperty(c)?(u!=null&&c==="onScroll"&&A("scroll",e),i||a===u||(i=[])):(i=i||[]).push(c,u))}t&&(i=i||[]).push("style",t);var c=i;(n.updateQueue=c)&&(n.flags|=4)}};kc=function(e,n,t,r){t!==r&&(n.flags|=4)};function Nt(e,n){if(!U)switch(e.tailMode){case"hidden":n=e.tail;for(var t=null;n!==null;)n.alternate!==null&&(t=n),n=n.sibling;t===null?e.tail=null:t.sibling=null;break;case"collapsed":t=e.tail;for(var r=null;t!==null;)t.alternate!==null&&(r=t),t=t.sibling;r===null?n||e.tail===null?e.tail=null:e.tail.sibling=null:r.sibling=null}}function re(e){var n=e.alternate!==null&&e.alternate.child===e.child,t=0,r=0;if(n)for(var o=e.child;o!==null;)t|=o.lanes|o.childLanes,r|=o.subtreeFlags&14680064,r|=o.flags&14680064,o.return=e,o=o.sibling;else for(o=e.child;o!==null;)t|=o.lanes|o.childLanes,r|=o.subtreeFlags,r|=o.flags,o.return=e,o=o.sibling;return e.subtreeFlags|=r,e.childLanes=t,n}function tp(e,n,t){var r=n.pendingProps;switch(Rl(n),n.tag){case 2:case 16:case 15:case 0:case 11:case 7:case 8:case 12:case 9:case 14:return re(n),null;case 1:return pe(n.type)&&ro(),re(n),null;case 3:return r=n.stateNode,ft(),j(fe),j(ie),jl(),r.pendingContext&&(r.context=r.pendingContext,r.pendingContext=null),(e===null||e.child===null)&&(Mr(n)?n.flags|=4:e===null||e.memoizedState.isDehydrated&&!(n.flags&256)||(n.flags|=1024,Me!==null&&(dl(Me),Me=null))),rl(e,n),re(n),null;case 5:Al(n);var o=On(er.current);if(t=n.type,e!==null&&n.stateNode!=null)xc(e,n,t,r,o),e.ref!==n.ref&&(n.flags|=512,n.flags|=2097152);else{if(!r){if(n.stateNode===null)throw Error(x(166));return re(n),null}if(e=On($e.current),Mr(n)){r=n.stateNode,t=n.type;var i=n.memoizedProps;switch(r[Be]=n,r[Jt]=i,e=(n.mode&1)!==0,t){case"dialog":A("cancel",r),A("close",r);break;case"iframe":case"object":case"embed":A("load",r);break;case"video":case"audio":for(o=0;o<Lt.length;o++)A(Lt[o],r);break;case"source":A("error",r);break;case"img":case"image":case"link":A("error",r),A("load",r);break;case"details":A("toggle",r);break;case"input":ja(r,i),A("invalid",r);break;case"select":r._wrapperState={wasMultiple:!!i.multiple},A("invalid",r);break;case"textarea":Va(r,i),A("invalid",r)}Oi(t,i),o=null;for(var l in i)if(i.hasOwnProperty(l)){var a=i[l];l==="children"?typeof a=="string"?r.textContent!==a&&(i.suppressHydrationWarning!==!0&&Lr(r.textContent,a,e),o=["children",a]):typeof a=="number"&&r.textContent!==""+a&&(i.suppressHydrationWarning!==!0&&Lr(r.textContent,a,e),o=["children",""+a]):Qt.hasOwnProperty(l)&&a!=null&&l==="onScroll"&&A("scroll",r)}switch(t){case"input":xr(r),Ua(r,i,!0);break;case"textarea":xr(r),Ba(r);break;case"select":case"option":break;default:typeof i.onClick=="function"&&(r.onclick=to)}r=o,n.updateQueue=r,r!==null&&(n.flags|=4)}else{l=o.nodeType===9?o:o.ownerDocument,e==="http://www.w3.org/1999/xhtml"&&(e=Gu(t)),e==="http://www.w3.org/1999/xhtml"?t==="script"?(e=l.createElement("div"),e.innerHTML="<script><\/script>",e=e.removeChild(e.firstChild)):typeof r.is=="string"?e=l.createElement(t,{is:r.is}):(e=l.createElement(t),t==="select"&&(l=e,r.multiple?l.multiple=!0:r.size&&(l.size=r.size))):e=l.createElementNS(e,t),e[Be]=n,e[Jt]=r,wc(e,n,!1,!1),n.stateNode=e;e:{switch(l=Pi(t,r),t){case"dialog":A("cancel",e),A("close",e),o=r;break;case"iframe":case"object":case"embed":A("load",e),o=r;break;case"video":case"audio":for(o=0;o<Lt.length;o++)A(Lt[o],e);o=r;break;case"source":A("error",e),o=r;break;case"img":case"image":case"link":A("error",e),A("load",e),o=r;break;case"details":A("toggle",e),o=r;break;case"input":ja(e,r),o=_i(e,r),A("invalid",e);break;case"option":o=r;break;case"select":e._wrapperState={wasMultiple:!!r.multiple},o=Q({},r,{value:void 0}),A("invalid",e);break;case"textarea":Va(e,r),o=Ti(e,r),A("invalid",e);break;default:o=r}Oi(t,o),a=o;for(i in a)if(a.hasOwnProperty(i)){var u=a[i];i==="style"?Ju(e,u):i==="dangerouslySetInnerHTML"?(u=u?u.__html:void 0,u!=null&&Xu(e,u)):i==="children"?typeof u=="string"?(t!=="textarea"||u!=="")&&$t(e,u):typeof u=="number"&&$t(e,""+u):i!=="suppressContentEditableWarning"&&i!=="suppressHydrationWarning"&&i!=="autoFocus"&&(Qt.hasOwnProperty(i)?u!=null&&i==="onScroll"&&A("scroll",e):u!=null&&ml(e,i,u,l))}switch(t){case"input":xr(e),Ua(e,r,!1);break;case"textarea":xr(e),Ba(e);break;case"option":r.value!=null&&e.setAttribute("value",""+yn(r.value));break;case"select":e.multiple=!!r.multiple,i=r.value,i!=null?tt(e,!!r.multiple,i,!1):r.defaultValue!=null&&tt(e,!!r.multiple,r.defaultValue,!0);break;default:typeof o.onClick=="function"&&(e.onclick=to)}switch(t){case"button":case"input":case"select":case"textarea":r=!!r.autoFocus;break e;case"img":r=!0;break e;default:r=!1}}r&&(n.flags|=4)}n.ref!==null&&(n.flags|=512,n.flags|=2097152)}return re(n),null;case 6:if(e&&n.stateNode!=null)kc(e,n,e.memoizedProps,r);else{if(typeof r!="string"&&n.stateNode===null)throw Error(x(166));if(t=On(er.current),On($e.current),Mr(n)){if(r=n.stateNode,t=n.memoizedProps,r[Be]=n,(i=r.nodeValue!==t)&&(e=ve,e!==null))switch(e.tag){case 3:Lr(r.nodeValue,t,(e.mode&1)!==0);break;case 5:e.memoizedProps.suppressHydrationWarning!==!0&&Lr(r.nodeValue,t,(e.mode&1)!==0)}i&&(n.flags|=4)}else r=(t.nodeType===9?t:t.ownerDocument).createTextNode(r),r[Be]=n,n.stateNode=r}return re(n),null;case 13:if(j(V),r=n.memoizedState,e===null||e.memoizedState!==null&&e.memoizedState.dehydrated!==null){if(U&&ge!==null&&n.mode&1&&!(n.flags&128))Us(),ct(),n.flags|=98560,i=!1;else if(i=Mr(n),r!==null&&r.dehydrated!==null){if(e===null){if(!i)throw Error(x(318));if(i=n.memoizedState,i=i!==null?i.dehydrated:null,!i)throw Error(x(317));i[Be]=n}else ct(),!(n.flags&128)&&(n.memoizedState=null),n.flags|=4;re(n),i=!1}else Me!==null&&(dl(Me),Me=null),i=!0;if(!i)return n.flags&65536?n:null}return n.flags&128?(n.lanes=t,n):(r=r!==null,r!==(e!==null&&e.memoizedState!==null)&&r&&(n.child.flags|=8192,n.mode&1&&(e===null||V.current&1?Y===0&&(Y=3):Xl())),n.updateQueue!==null&&(n.flags|=4),re(n),null);case 4:return ft(),rl(e,n),e===null&&Xt(n.stateNode.containerInfo),re(n),null;case 10:return Ml(n.type._context),re(n),null;case 17:return pe(n.type)&&ro(),re(n),null;case 19:if(j(V),i=n.memoizedState,i===null)return re(n),null;if(r=(n.flags&128)!==0,l=i.rendering,l===null)if(r)Nt(i,!1);else{if(Y!==0||e!==null&&e.flags&128)for(e=n.child;e!==null;){if(l=co(e),l!==null){for(n.flags|=128,Nt(i,!1),r=l.updateQueue,r!==null&&(n.updateQueue=r,n.flags|=4),n.subtreeFlags=0,r=t,t=n.child;t!==null;)i=t,e=r,i.flags&=14680066,l=i.alternate,l===null?(i.childLanes=0,i.lanes=e,i.child=null,i.subtreeFlags=0,i.memoizedProps=null,i.memoizedState=null,i.updateQueue=null,i.dependencies=null,i.stateNode=null):(i.childLanes=l.childLanes,i.lanes=l.lanes,i.child=l.child,i.subtreeFlags=0,i.deletions=null,i.memoizedProps=l.memoizedProps,i.memoizedState=l.memoizedState,i.updateQueue=l.updateQueue,i.type=l.type,e=l.dependencies,i.dependencies=e===null?null:{lanes:e.lanes,firstContext:e.firstContext}),t=t.sibling;return F(V,V.current&1|2),n.child}e=e.sibling}i.tail!==null&&H()>mt&&(n.flags|=128,r=!0,Nt(i,!1),n.lanes=4194304)}else{if(!r)if(e=co(l),e!==null){if(n.flags|=128,r=!0,t=e.updateQueue,t!==null&&(n.updateQueue=t,n.flags|=4),Nt(i,!0),i.tail===null&&i.tailMode==="hidden"&&!l.alternate&&!U)return re(n),null}else 2*H()-i.renderingStartTime>mt&&t!==1073741824&&(n.flags|=128,r=!0,Nt(i,!1),n.lanes=4194304);i.isBackwards?(l.sibling=n.child,n.child=l):(t=i.last,t!==null?t.sibling=l:n.child=l,i.last=l)}return i.tail!==null?(n=i.tail,i.rendering=n,i.tail=n.sibling,i.renderingStartTime=H(),n.sibling=null,t=V.current,F(V,r?t&1|2:t&1),n):(re(n),null);case 22:case 23:return Gl(),r=n.memoizedState!==null,e!==null&&e.memoizedState!==null!==r&&(n.flags|=8192),r&&n.mode&1?he&1073741824&&(re(n),n.subtreeFlags&6&&(n.flags|=8192)):re(n),null;case 24:return null;case 25:return null}throw Error(x(156,n.tag))}function rp(e,n){switch(Rl(n),n.tag){case 1:return pe(n.type)&&ro(),e=n.flags,e&65536?(n.flags=e&-65537|128,n):null;case 3:return ft(),j(fe),j(ie),jl(),e=n.flags,e&65536&&!(e&128)?(n.flags=e&-65537|128,n):null;case 5:return Al(n),null;case 13:if(j(V),e=n.memoizedState,e!==null&&e.dehydrated!==null){if(n.alternate===null)throw Error(x(340));ct()}return e=n.flags,e&65536?(n.flags=e&-65537|128,n):null;case 19:return j(V),null;case 4:return ft(),null;case 10:return Ml(n.type._context),null;case 22:case 23:return Gl(),null;case 24:return null;default:return null}}var Fr=!1,oe=!1,op=typeof WeakSet=="function"?WeakSet:Set,_=null;function et(e,n){var t=e.ref;if(t!==null)if(typeof t=="function")try{t(null)}catch(r){W(e,n,r)}else t.current=null}function ol(e,n,t){try{t()}catch(r){W(e,n,r)}}var Pu=!1;function ip(e,n){if(Bi=br,e=Ns(),zl(e)){if("selectionStart"in e)var t={start:e.selectionStart,end:e.selectionEnd};else e:{t=(t=e.ownerDocument)&&t.defaultView||window;var r=t.getSelection&&t.getSelection();if(r&&r.rangeCount!==0){t=r.anchorNode;var o=r.anchorOffset,i=r.focusNode;r=r.focusOffset;try{t.nodeType,i.nodeType}catch{t=null;break e}var l=0,a=-1,u=-1,c=0,g=0,h=e,p=null;n:for(;;){for(var m;h!==t||o!==0&&h.nodeType!==3||(a=l+o),h!==i||r!==0&&h.nodeType!==3||(u=l+r),h.nodeType===3&&(l+=h.nodeValue.length),(m=h.firstChild)!==null;)p=h,h=m;for(;;){if(h===e)break n;if(p===t&&++c===o&&(a=l),p===i&&++g===r&&(u=l),(m=h.nextSibling)!==null)break;h=p,p=h.parentNode}h=m}t=a===-1||u===-1?null:{start:a,end:u}}else t=null}t=t||{start:0,end:0}}else t=null;for(Qi={focusedElem:e,selectionRange:t},br=!1,_=n;_!==null;)if(n=_,e=n.child,(n.subtreeFlags&1028)!==0&&e!==null)e.return=n,_=e;else for(;_!==null;){n=_;try{var y=n.alternate;if(n.flags&1024)switch(n.tag){case 0:case 11:case 15:break;case 1:if(y!==null){var v=y.memoizedProps,T=y.memoizedState,d=n.stateNode,s=d.getSnapshotBeforeUpdate(n.elementType===n.type?v:Pe(n.type,v),T);d.__reactInternalSnapshotBeforeUpdate=s}break;case 3:var f=n.stateNode.containerInfo;f.nodeType===1?f.textContent="":f.nodeType===9&&f.documentElement&&f.removeChild(f.documentElement);break;case 5:case 6:case 4:case 17:break;default:throw Error(x(163))}}catch(w){W(n,n.return,w)}if(e=n.sibling,e!==null){e.return=n.return,_=e;break}_=n.return}return y=Pu,Pu=!1,y}function Ut(e,n,t){var r=n.updateQueue;if(r=r!==null?r.lastEffect:null,r!==null){var o=r=r.next;do{if((o.tag&e)===e){var i=o.destroy;o.destroy=void 0,i!==void 0&&ol(n,t,i)}o=o.next}while(o!==r)}}function zo(e,n){if(n=n.updateQueue,n=n!==null?n.lastEffect:null,n!==null){var t=n=n.next;do{if((t.tag&e)===e){var r=t.create;t.destroy=r()}t=t.next}while(t!==n)}}function il(e){var n=e.ref;if(n!==null){var t=e.stateNode;switch(e.tag){case 5:e=t;break;default:e=t}typeof n=="function"?n(e):n.current=e}}function Sc(e){var n=e.alternate;n!==null&&(e.alternate=null,Sc(n)),e.child=null,e.deletions=null,e.sibling=null,e.tag===5&&(n=e.stateNode,n!==null&&(delete n[Be],delete n[Jt],delete n[Hi],delete n[Bf],delete n[Qf])),e.stateNode=null,e.return=null,e.dependencies=null,e.memoizedProps=null,e.memoizedState=null,e.pendingProps=null,e.stateNode=null,e.updateQueue=null}function Cc(e){return e.tag===5||e.tag===3||e.tag===4}function Lu(e){e:for(;;){for(;e.sibling===null;){if(e.return===null||Cc(e.return))return null;e=e.return}for(e.sibling.return=e.return,e=e.sibling;e.tag!==5&&e.tag!==6&&e.tag!==18;){if(e.flags&2||e.child===null||e.tag===4)continue e;e.child.return=e,e=e.child}if(!(e.flags&2))return e.stateNode}}function ll(e,n,t){var r=e.tag;if(r===5||r===6)e=e.stateNode,n?t.nodeType===8?t.parentNode.insertBefore(e,n):t.insertBefore(e,n):(t.nodeType===8?(n=t.parentNode,n.insertBefore(e,t)):(n=t,n.appendChild(e)),t=t._reactRootContainer,t!=null||n.onclick!==null||(n.onclick=to));else if(r!==4&&(e=e.child,e!==null))for(ll(e,n,t),e=e.sibling;e!==null;)ll(e,n,t),e=e.sibling}function al(e,n,t){var r=e.tag;if(r===5||r===6)e=e.stateNode,n?t.insertBefore(e,n):t.appendChild(e);else if(r!==4&&(e=e.child,e!==null))for(al(e,n,t),e=e.sibling;e!==null;)al(e,n,t),e=e.sibling}var J=null,Le=!1;function tn(e,n,t){for(t=t.child;t!==null;)Ec(e,n,t),t=t.sibling}function Ec(e,n,t){if(Qe&&typeof Qe.onCommitFiberUnmount=="function")try{Qe.onCommitFiberUnmount(wo,t)}catch{}switch(t.tag){case 5:oe||et(t,n);case 6:var r=J,o=Le;J=null,tn(e,n,t),J=r,Le=o,J!==null&&(Le?(e=J,t=t.stateNode,e.nodeType===8?e.parentNode.removeChild(t):e.removeChild(t)):J.removeChild(t.stateNode));break;case 18:J!==null&&(Le?(e=J,t=t.stateNode,e.nodeType===8?ci(e.parentNode,t):e.nodeType===1&&ci(e,t),qt(e)):ci(J,t.stateNode));break;case 4:r=J,o=Le,J=t.stateNode.containerInfo,Le=!0,tn(e,n,t),J=r,Le=o;break;case 0:case 11:case 14:case 15:if(!oe&&(r=t.updateQueue,r!==null&&(r=r.lastEffect,r!==null))){o=r=r.next;do{var i=o,l=i.destroy;i=i.tag,l!==void 0&&(i&2||i&4)&&ol(t,n,l),o=o.next}while(o!==r)}tn(e,n,t);break;case 1:if(!oe&&(et(t,n),r=t.stateNode,typeof r.componentWillUnmount=="function"))try{r.props=t.memoizedProps,r.state=t.memoizedState,r.componentWillUnmount()}catch(a){W(t,n,a)}tn(e,n,t);break;case 21:tn(e,n,t);break;case 22:t.mode&1?(oe=(r=oe)||t.memoizedState!==null,tn(e,n,t),oe=r):tn(e,n,t);break;default:tn(e,n,t)}}function Mu(e){var n=e.updateQueue;if(n!==null){e.updateQueue=null;var t=e.stateNode;t===null&&(t=e.stateNode=new op),n.forEach(function(r){var o=mp.bind(null,e,r);t.has(r)||(t.add(r),r.then(o,o))})}}function Oe(e,n){var t=n.deletions;if(t!==null)for(var r=0;r<t.length;r++){var o=t[r];try{var i=e,l=n,a=l;e:for(;a!==null;){switch(a.tag){case 5:J=a.stateNode,Le=!1;break e;case 3:J=a.stateNode.containerInfo,Le=!0;break e;case 4:J=a.stateNode.containerInfo,Le=!0;break e}a=a.return}if(J===null)throw Error(x(160));Ec(i,l,o),J=null,Le=!1;var u=o.alternate;u!==null&&(u.return=null),o.return=null}catch(c){W(o,n,c)}}if(n.subtreeFlags&12854)for(n=n.child;n!==null;)_c(n,e),n=n.sibling}function _c(e,n){var t=e.alternate,r=e.flags;switch(e.tag){case 0:case 11:case 14:case 15:if(Oe(n,e),Ue(e),r&4){try{Ut(3,e,e.return),zo(3,e)}catch(v){W(e,e.return,v)}try{Ut(5,e,e.return)}catch(v){W(e,e.return,v)}}break;case 1:Oe(n,e),Ue(e),r&512&&t!==null&&et(t,t.return);break;case 5:if(Oe(n,e),Ue(e),r&512&&t!==null&&et(t,t.return),e.flags&32){var o=e.stateNode;try{$t(o,"")}catch(v){W(e,e.return,v)}}if(r&4&&(o=e.stateNode,o!=null)){var i=e.memoizedProps,l=t!==null?t.memoizedProps:i,a=e.type,u=e.updateQueue;if(e.updateQueue=null,u!==null)try{a==="input"&&i.type==="radio"&&i.name!=null&&qu(o,i),Pi(a,l);var c=Pi(a,i);for(l=0;l<u.length;l+=2){var g=u[l],h=u[l+1];g==="style"?Ju(o,h):g==="dangerouslySetInnerHTML"?Xu(o,h):g==="children"?$t(o,h):ml(o,g,h,c)}switch(a){case"input":Ni(o,i);break;case"textarea":Yu(o,i);break;case"select":var p=o._wrapperState.wasMultiple;o._wrapperState.wasMultiple=!!i.multiple;var m=i.value;m!=null?tt(o,!!i.multiple,m,!1):p!==!!i.multiple&&(i.defaultValue!=null?tt(o,!!i.multiple,i.defaultValue,!0):tt(o,!!i.multiple,i.multiple?[]:"",!1))}o[Jt]=i}catch(v){W(e,e.return,v)}}break;case 6:if(Oe(n,e),Ue(e),r&4){if(e.stateNode===null)throw Error(x(162));o=e.stateNode,i=e.memoizedProps;try{o.nodeValue=i}catch(v){W(e,e.return,v)}}break;case 3:if(Oe(n,e),Ue(e),r&4&&t!==null&&t.memoizedState.isDehydrated)try{qt(n.containerInfo)}catch(v){W(e,e.return,v)}break;case 4:Oe(n,e),Ue(e);break;case 13:Oe(n,e),Ue(e),o=e.child,o.flags&8192&&(i=o.memoizedState!==null,o.stateNode.isHidden=i,!i||o.alternate!==null&&o.alternate.memoizedState!==null||(ql=H())),r&4&&Mu(e);break;case 22:if(g=t!==null&&t.memoizedState!==null,e.mode&1?(oe=(c=oe)||g,Oe(n,e),oe=c):Oe(n,e),Ue(e),r&8192){if(c=e.memoizedState!==null,(e.stateNode.isHidden=c)&&!g&&e.mode&1)for(_=e,g=e.child;g!==null;){for(h=_=g;_!==null;){switch(p=_,m=p.child,p.tag){case 0:case 11:case 14:case 15:Ut(4,p,p.return);break;case 1:et(p,p.return);var y=p.stateNode;if(typeof y.componentWillUnmount=="function"){r=p,t=p.return;try{n=r,y.props=n.memoizedProps,y.state=n.memoizedState,y.componentWillUnmount()}catch(v){W(r,t,v)}}break;case 5:et(p,p.return);break;case 22:if(p.memoizedState!==null){Du(h);continue}}m!==null?(m.return=p,_=m):Du(h)}g=g.sibling}e:for(g=null,h=e;;){if(h.tag===5){if(g===null){g=h;try{o=h.stateNode,c?(i=o.style,typeof i.setProperty=="function"?i.setProperty("display","none","important"):i.display="none"):(a=h.stateNode,u=h.memoizedProps.style,l=u!=null&&u.hasOwnProperty("display")?u.display:null,a.style.display=Zu("display",l))}catch(v){W(e,e.return,v)}}}else if(h.tag===6){if(g===null)try{h.stateNode.nodeValue=c?"":h.memoizedProps}catch(v){W(e,e.return,v)}}else if((h.tag!==22&&h.tag!==23||h.memoizedState===null||h===e)&&h.child!==null){h.child.return=h,h=h.child;continue}if(h===e)break e;for(;h.sibling===null;){if(h.return===null||h.return===e)break e;g===h&&(g=null),h=h.return}g===h&&(g=null),h.sibling.return=h.return,h=h.sibling}}break;case 19:Oe(n,e),Ue(e),r&4&&Mu(e);break;case 21:break;default:Oe(n,e),Ue(e)}}function Ue(e){var n=e.flags;if(n&2){try{e:{for(var t=e.return;t!==null;){if(Cc(t)){var r=t;break e}t=t.return}throw Error(x(160))}switch(r.tag){case 5:var o=r.stateNode;r.flags&32&&($t(o,""),r.flags&=-33);var i=Lu(e);al(e,i,o);break;case 3:case 4:var l=r.stateNode.containerInfo,a=Lu(e);ll(e,a,l);break;default:throw Error(x(161))}}catch(u){W(e,e.return,u)}e.flags&=-3}n&4096&&(e.flags&=-4097)}function lp(e,n,t){_=e,Nc(e,n,t)}function Nc(e,n,t){for(var r=(e.mode&1)!==0;_!==null;){var o=_,i=o.child;if(o.tag===22&&r){var l=o.memoizedState!==null||Fr;if(!l){var a=o.alternate,u=a!==null&&a.memoizedState!==null||oe;a=Fr;var c=oe;if(Fr=l,(oe=u)&&!c)for(_=o;_!==null;)l=_,u=l.child,l.tag===22&&l.memoizedState!==null?Fu(o):u!==null?(u.return=l,_=u):Fu(o);for(;i!==null;)_=i,Nc(i,n,t),i=i.sibling;_=o,Fr=a,oe=c}Iu(e,n,t)}else o.subtreeFlags&8772&&i!==null?(i.return=o,_=i):Iu(e,n,t)}}function Iu(e){for(;_!==null;){var n=_;if(n.flags&8772){var t=n.alternate;try{if(n.flags&8772)switch(n.tag){case 0:case 11:case 15:oe||zo(5,n);break;case 1:var r=n.stateNode;if(n.flags&4&&!oe)if(t===null)r.componentDidMount();else{var o=n.elementType===n.type?t.memoizedProps:Pe(n.type,t.memoizedProps);r.componentDidUpdate(o,t.memoizedState,r.__reactInternalSnapshotBeforeUpdate)}var i=n.updateQueue;i!==null&&yu(n,i,r);break;case 3:var l=n.updateQueue;if(l!==null){if(t=null,n.child!==null)switch(n.child.tag){case 5:t=n.child.stateNode;break;case 1:t=n.child.stateNode}yu(n,l,t)}break;case 5:var a=n.stateNode;if(t===null&&n.flags&4){t=a;var u=n.memoizedProps;switch(n.type){case"button":case"input":case"select":case"textarea":u.autoFocus&&t.focus();break;case"img":u.src&&(t.src=u.src)}}break;case 6:break;case 4:break;case 12:break;case 13:if(n.memoizedState===null){var c=n.alternate;if(c!==null){var g=c.memoizedState;if(g!==null){var h=g.dehydrated;h!==null&&qt(h)}}}break;case 19:case 17:case 21:case 22:case 23:case 25:break;default:throw Error(x(163))}oe||n.flags&512&&il(n)}catch(p){W(n,n.return,p)}}if(n===e){_=null;break}if(t=n.sibling,t!==null){t.return=n.return,_=t;break}_=n.return}}function Du(e){for(;_!==null;){var n=_;if(n===e){_=null;break}var t=n.sibling;if(t!==null){t.return=n.return,_=t;break}_=n.return}}function Fu(e){for(;_!==null;){var n=_;try{switch(n.tag){case 0:case 11:case 15:var t=n.return;try{zo(4,n)}catch(u){W(n,t,u)}break;case 1:var r=n.stateNode;if(typeof r.componentDidMount=="function"){var o=n.return;try{r.componentDidMount()}catch(u){W(n,o,u)}}var i=n.return;try{il(n)}catch(u){W(n,i,u)}break;case 5:var l=n.return;try{il(n)}catch(u){W(n,l,u)}}}catch(u){W(n,n.return,u)}if(n===e){_=null;break}var a=n.sibling;if(a!==null){a.return=n.return,_=a;break}_=n.return}}var ap=Math.ceil,mo=be.ReactCurrentDispatcher,Hl=be.ReactCurrentOwner,Ne=be.ReactCurrentBatchConfig,P=0,X=null,K=null,b=0,he=0,nt=kn(0),Y=0,or=null,Fn=0,To=0,Kl=0,Vt=null,ce=null,ql=0,mt=1/0,We=null,ho=!1,ul=null,hn=null,Ar=!1,sn=null,go=0,Bt=0,sl=null,Hr=-1,Kr=0;function ue(){return P&6?H():Hr!==-1?Hr:Hr=H()}function gn(e){return e.mode&1?P&2&&b!==0?b&-b:Wf.transition!==null?(Kr===0&&(Kr=cs()),Kr):(e=M,e!==0||(e=window.event,e=e===void 0?16:vs(e.type)),e):1}function De(e,n,t,r){if(50<Bt)throw Bt=0,sl=null,Error(x(185));ir(e,t,r),(!(P&2)||e!==X)&&(e===X&&(!(P&2)&&(To|=t),Y===4&&an(e,b)),me(e,r),t===1&&P===0&&!(n.mode&1)&&(mt=H()+500,Eo&&Sn()))}function me(e,n){var t=e.callbackNode;Hd(e,n);var r=Jr(e,e===X?b:0);if(r===0)t!==null&&Wa(t),e.callbackNode=null,e.callbackPriority=0;else if(n=r&-r,e.callbackPriority!==n){if(t!=null&&Wa(t),n===1)e.tag===0?$f(Au.bind(null,e)):Fs(Au.bind(null,e)),Uf(function(){!(P&6)&&Sn()}),t=null;else{switch(ds(r)){case 1:t=wl;break;case 4:t=us;break;case 16:t=Zr;break;case 536870912:t=ss;break;default:t=Zr}t=Ic(t,zc.bind(null,e))}e.callbackPriority=n,e.callbackNode=t}}function zc(e,n){if(Hr=-1,Kr=0,P&6)throw Error(x(327));var t=e.callbackNode;if(at()&&e.callbackNode!==t)return null;var r=Jr(e,e===X?b:0);if(r===0)return null;if(r&30||r&e.expiredLanes||n)n=vo(e,r);else{n=r;var o=P;P|=2;var i=Rc();(X!==e||b!==n)&&(We=null,mt=H()+500,Pn(e,n));do try{cp();break}catch(a){Tc(e,a)}while(!0);Ll(),mo.current=i,P=o,K!==null?n=0:(X=null,b=0,n=Y)}if(n!==0){if(n===2&&(o=Fi(e),o!==0&&(r=o,n=cl(e,o))),n===1)throw t=or,Pn(e,0),an(e,r),me(e,H()),t;if(n===6)an(e,r);else{if(o=e.current.alternate,!(r&30)&&!up(o)&&(n=vo(e,r),n===2&&(i=Fi(e),i!==0&&(r=i,n=cl(e,i))),n===1))throw t=or,Pn(e,0),an(e,r),me(e,H()),t;switch(e.finishedWork=o,e.finishedLanes=r,n){case 0:case 1:throw Error(x(345));case 2:zn(e,ce,We);break;case 3:if(an(e,r),(r&130023424)===r&&(n=ql+500-H(),10<n)){if(Jr(e,0)!==0)break;if(o=e.suspendedLanes,(o&r)!==r){ue(),e.pingedLanes|=e.suspendedLanes&o;break}e.timeoutHandle=Wi(zn.bind(null,e,ce,We),n);break}zn(e,ce,We);break;case 4:if(an(e,r),(r&4194240)===r)break;for(n=e.eventTimes,o=-1;0<r;){var l=31-Ie(r);i=1<<l,l=n[l],l>o&&(o=l),r&=~i}if(r=o,r=H()-r,r=(120>r?120:480>r?480:1080>r?1080:1920>r?1920:3e3>r?3e3:4320>r?4320:1960*ap(r/1960))-r,10<r){e.timeoutHandle=Wi(zn.bind(null,e,ce,We),r);break}zn(e,ce,We);break;case 5:zn(e,ce,We);break;default:throw Error(x(329))}}}return me(e,H()),e.callbackNode===t?zc.bind(null,e):null}function cl(e,n){var t=Vt;return e.current.memoizedState.isDehydrated&&(Pn(e,n).flags|=256),e=vo(e,n),e!==2&&(n=ce,ce=t,n!==null&&dl(n)),e}function dl(e){ce===null?ce=e:ce.push.apply(ce,e)}function up(e){for(var n=e;;){if(n.flags&16384){var t=n.updateQueue;if(t!==null&&(t=t.stores,t!==null))for(var r=0;r<t.length;r++){var o=t[r],i=o.getSnapshot;o=o.value;try{if(!Fe(i(),o))return!1}catch{return!1}}}if(t=n.child,n.subtreeFlags&16384&&t!==null)t.return=n,n=t;else{if(n===e)break;for(;n.sibling===null;){if(n.return===null||n.return===e)return!0;n=n.return}n.sibling.return=n.return,n=n.sibling}}return!0}function an(e,n){for(n&=~Kl,n&=~To,e.suspendedLanes|=n,e.pingedLanes&=~n,e=e.expirationTimes;0<n;){var t=31-Ie(n),r=1<<t;e[t]=-1,n&=~r}}function Au(e){if(P&6)throw Error(x(327));at();var n=Jr(e,0);if(!(n&1))return me(e,H()),null;var t=vo(e,n);if(e.tag!==0&&t===2){var r=Fi(e);r!==0&&(n=r,t=cl(e,r))}if(t===1)throw t=or,Pn(e,0),an(e,n),me(e,H()),t;if(t===6)throw Error(x(345));return e.finishedWork=e.current.alternate,e.finishedLanes=n,zn(e,ce,We),me(e,H()),null}function Yl(e,n){var t=P;P|=1;try{return e(n)}finally{P=t,P===0&&(mt=H()+500,Eo&&Sn())}}function An(e){sn!==null&&sn.tag===0&&!(P&6)&&at();var n=P;P|=1;var t=Ne.transition,r=M;try{if(Ne.transition=null,M=1,e)return e()}finally{M=r,Ne.transition=t,P=n,!(P&6)&&Sn()}}function Gl(){he=nt.current,j(nt)}function Pn(e,n){e.finishedWork=null,e.finishedLanes=0;var t=e.timeoutHandle;if(t!==-1&&(e.timeoutHandle=-1,jf(t)),K!==null)for(t=K.return;t!==null;){var r=t;switch(Rl(r),r.tag){case 1:r=r.type.childContextTypes,r!=null&&ro();break;case 3:ft(),j(fe),j(ie),jl();break;case 5:Al(r);break;case 4:ft();break;case 13:j(V);break;case 19:j(V);break;case 10:Ml(r.type._context);break;case 22:case 23:Gl()}t=t.return}if(X=e,K=e=vn(e.current,null),b=he=n,Y=0,or=null,Kl=To=Fn=0,ce=Vt=null,Rn!==null){for(n=0;n<Rn.length;n++)if(t=Rn[n],r=t.interleaved,r!==null){t.interleaved=null;var o=r.next,i=t.pending;if(i!==null){var l=i.next;i.next=o,r.next=l}t.pending=r}Rn=null}return e}function Tc(e,n){do{var t=K;try{if(Ll(),Qr.current=po,fo){for(var r=B.memoizedState;r!==null;){var o=r.queue;o!==null&&(o.pending=null),r=r.next}fo=!1}if(Dn=0,G=q=B=null,jt=!1,nr=0,Hl.current=null,t===null||t.return===null){Y=1,or=n,K=null;break}e:{var i=e,l=t.return,a=t,u=n;if(n=b,a.flags|=32768,u!==null&&typeof u=="object"&&typeof u.then=="function"){var c=u,g=a,h=g.tag;if(!(g.mode&1)&&(h===0||h===11||h===15)){var p=g.alternate;p?(g.updateQueue=p.updateQueue,g.memoizedState=p.memoizedState,g.lanes=p.lanes):(g.updateQueue=null,g.memoizedState=null)}var m=Eu(l);if(m!==null){m.flags&=-257,_u(m,l,a,i,n),m.mode&1&&Cu(i,c,n),n=m,u=c;var y=n.updateQueue;if(y===null){var v=new Set;v.add(u),n.updateQueue=v}else y.add(u);break e}else{if(!(n&1)){Cu(i,c,n),Xl();break e}u=Error(x(426))}}else if(U&&a.mode&1){var T=Eu(l);if(T!==null){!(T.flags&65536)&&(T.flags|=256),_u(T,l,a,i,n),Ol(pt(u,a));break e}}i=u=pt(u,a),Y!==4&&(Y=2),Vt===null?Vt=[i]:Vt.push(i),i=l;do{switch(i.tag){case 3:i.flags|=65536,n&=-n,i.lanes|=n;var d=dc(i,u,n);vu(i,d);break e;case 1:a=u;var s=i.type,f=i.stateNode;if(!(i.flags&128)&&(typeof s.getDerivedStateFromError=="function"||f!==null&&typeof f.componentDidCatch=="function"&&(hn===null||!hn.has(f)))){i.flags|=65536,n&=-n,i.lanes|=n;var w=fc(i,a,n);vu(i,w);break e}}i=i.return}while(i!==null)}Pc(t)}catch(k){n=k,K===t&&t!==null&&(K=t=t.return);continue}break}while(!0)}function Rc(){var e=mo.current;return mo.current=po,e===null?po:e}function Xl(){(Y===0||Y===3||Y===2)&&(Y=4),X===null||!(Fn&268435455)&&!(To&268435455)||an(X,b)}function vo(e,n){var t=P;P|=2;var r=Rc();(X!==e||b!==n)&&(We=null,Pn(e,n));do try{sp();break}catch(o){Tc(e,o)}while(!0);if(Ll(),P=t,mo.current=r,K!==null)throw Error(x(261));return X=null,b=0,Y}function sp(){for(;K!==null;)Oc(K)}function cp(){for(;K!==null&&!Fd();)Oc(K)}function Oc(e){var n=Mc(e.alternate,e,he);e.memoizedProps=e.pendingProps,n===null?Pc(e):K=n,Hl.current=null}function Pc(e){var n=e;do{var t=n.alternate;if(e=n.return,n.flags&32768){if(t=rp(t,n),t!==null){t.flags&=32767,K=t;return}if(e!==null)e.flags|=32768,e.subtreeFlags=0,e.deletions=null;else{Y=6,K=null;return}}else if(t=tp(t,n,he),t!==null){K=t;return}if(n=n.sibling,n!==null){K=n;return}K=n=e}while(n!==null);Y===0&&(Y=5)}function zn(e,n,t){var r=M,o=Ne.transition;try{Ne.transition=null,M=1,dp(e,n,t,r)}finally{Ne.transition=o,M=r}return null}function dp(e,n,t,r){do at();while(sn!==null);if(P&6)throw Error(x(327));t=e.finishedWork;var o=e.finishedLanes;if(t===null)return null;if(e.finishedWork=null,e.finishedLanes=0,t===e.current)throw Error(x(177));e.callbackNode=null,e.callbackPriority=0;var i=t.lanes|t.childLanes;if(Kd(e,i),e===X&&(K=X=null,b=0),!(t.subtreeFlags&2064)&&!(t.flags&2064)||Ar||(Ar=!0,Ic(Zr,function(){return at(),null})),i=(t.flags&15990)!==0,t.subtreeFlags&15990||i){i=Ne.transition,Ne.transition=null;var l=M;M=1;var a=P;P|=4,Hl.current=null,ip(e,t),_c(t,e),Mf(Qi),br=!!Bi,Qi=Bi=null,e.current=t,lp(t,e,o),Ad(),P=a,M=l,Ne.transition=i}else e.current=t;if(Ar&&(Ar=!1,sn=e,go=o),i=e.pendingLanes,i===0&&(hn=null),Vd(t.stateNode,r),me(e,H()),n!==null)for(r=e.onRecoverableError,t=0;t<n.length;t++)o=n[t],r(o.value,{componentStack:o.stack,digest:o.digest});if(ho)throw ho=!1,e=ul,ul=null,e;return go&1&&e.tag!==0&&at(),i=e.pendingLanes,i&1?e===sl?Bt++:(Bt=0,sl=e):Bt=0,Sn(),null}function at(){if(sn!==null){var e=ds(go),n=Ne.transition,t=M;try{if(Ne.transition=null,M=16>e?16:e,sn===null)var r=!1;else{if(e=sn,sn=null,go=0,P&6)throw Error(x(331));var o=P;for(P|=4,_=e.current;_!==null;){var i=_,l=i.child;if(_.flags&16){var a=i.deletions;if(a!==null){for(var u=0;u<a.length;u++){var c=a[u];for(_=c;_!==null;){var g=_;switch(g.tag){case 0:case 11:case 15:Ut(8,g,i)}var h=g.child;if(h!==null)h.return=g,_=h;else for(;_!==null;){g=_;var p=g.sibling,m=g.return;if(Sc(g),g===c){_=null;break}if(p!==null){p.return=m,_=p;break}_=m}}}var y=i.alternate;if(y!==null){var v=y.child;if(v!==null){y.child=null;do{var T=v.sibling;v.sibling=null,v=T}while(v!==null)}}_=i}}if(i.subtreeFlags&2064&&l!==null)l.return=i,_=l;else e:for(;_!==null;){if(i=_,i.flags&2048)switch(i.tag){case 0:case 11:case 15:Ut(9,i,i.return)}var d=i.sibling;if(d!==null){d.return=i.return,_=d;break e}_=i.return}}var s=e.current;for(_=s;_!==null;){l=_;var f=l.child;if(l.subtreeFlags&2064&&f!==null)f.return=l,_=f;else e:for(l=s;_!==null;){if(a=_,a.flags&2048)try{switch(a.tag){case 0:case 11:case 15:zo(9,a)}}catch(k){W(a,a.return,k)}if(a===l){_=null;break e}var w=a.sibling;if(w!==null){w.return=a.return,_=w;break e}_=a.return}}if(P=o,Sn(),Qe&&typeof Qe.onPostCommitFiberRoot=="function")try{Qe.onPostCommitFiberRoot(wo,e)}catch{}r=!0}return r}finally{M=t,Ne.transition=n}}return!1}function ju(e,n,t){n=pt(t,n),n=dc(e,n,1),e=mn(e,n,1),n=ue(),e!==null&&(ir(e,1,n),me(e,n))}function W(e,n,t){if(e.tag===3)ju(e,e,t);else for(;n!==null;){if(n.tag===3){ju(n,e,t);break}else if(n.tag===1){var r=n.stateNode;if(typeof n.type.getDerivedStateFromError=="function"||typeof r.componentDidCatch=="function"&&(hn===null||!hn.has(r))){e=pt(t,e),e=fc(n,e,1),n=mn(n,e,1),e=ue(),n!==null&&(ir(n,1,e),me(n,e));break}}n=n.return}}function fp(e,n,t){var r=e.pingCache;r!==null&&r.delete(n),n=ue(),e.pingedLanes|=e.suspendedLanes&t,X===e&&(b&t)===t&&(Y===4||Y===3&&(b&130023424)===b&&500>H()-ql?Pn(e,0):Kl|=t),me(e,n)}function Lc(e,n){n===0&&(e.mode&1?(n=Cr,Cr<<=1,!(Cr&130023424)&&(Cr=4194304)):n=1);var t=ue();e=Ze(e,n),e!==null&&(ir(e,n,t),me(e,t))}function pp(e){var n=e.memoizedState,t=0;n!==null&&(t=n.retryLane),Lc(e,t)}function mp(e,n){var t=0;switch(e.tag){case 13:var r=e.stateNode,o=e.memoizedState;o!==null&&(t=o.retryLane);break;case 19:r=e.stateNode;break;default:throw Error(x(314))}r!==null&&r.delete(n),Lc(e,t)}var Mc;Mc=function(e,n,t){if(e!==null)if(e.memoizedProps!==n.pendingProps||fe.current)de=!0;else{if(!(e.lanes&t)&&!(n.flags&128))return de=!1,np(e,n,t);de=!!(e.flags&131072)}else de=!1,U&&n.flags&1048576&&As(n,lo,n.index);switch(n.lanes=0,n.tag){case 2:var r=n.type;Wr(e,n),e=n.pendingProps;var o=st(n,ie.current);lt(n,t),o=Vl(null,n,r,e,o,t);var i=Bl();return n.flags|=1,typeof o=="object"&&o!==null&&typeof o.render=="function"&&o.$$typeof===void 0?(n.tag=1,n.memoizedState=null,n.updateQueue=null,pe(r)?(i=!0,oo(n)):i=!1,n.memoizedState=o.state!==null&&o.state!==void 0?o.state:null,Dl(n),o.updater=No,n.stateNode=o,o._reactInternals=n,Zi(n,r,e,t),n=el(null,n,r,!0,i,t)):(n.tag=0,U&&i&&Tl(n),ae(null,n,o,t),n=n.child),n;case 16:r=n.elementType;e:{switch(Wr(e,n),e=n.pendingProps,o=r._init,r=o(r._payload),n.type=r,o=n.tag=gp(r),e=Pe(r,e),o){case 0:n=bi(null,n,r,e,t);break e;case 1:n=Tu(null,n,r,e,t);break e;case 11:n=Nu(null,n,r,e,t);break e;case 14:n=zu(null,n,r,Pe(r.type,e),t);break e}throw Error(x(306,r,""))}return n;case 0:return r=n.type,o=n.pendingProps,o=n.elementType===r?o:Pe(r,o),bi(e,n,r,o,t);case 1:return r=n.type,o=n.pendingProps,o=n.elementType===r?o:Pe(r,o),Tu(e,n,r,o,t);case 3:e:{if(gc(n),e===null)throw Error(x(387));r=n.pendingProps,i=n.memoizedState,o=i.element,$s(e,n),so(n,r,null,t);var l=n.memoizedState;if(r=l.element,i.isDehydrated)if(i={element:r,isDehydrated:!1,cache:l.cache,pendingSuspenseBoundaries:l.pendingSuspenseBoundaries,transitions:l.transitions},n.updateQueue.baseState=i,n.memoizedState=i,n.flags&256){o=pt(Error(x(423)),n),n=Ru(e,n,r,t,o);break e}else if(r!==o){o=pt(Error(x(424)),n),n=Ru(e,n,r,t,o);break e}else for(ge=pn(n.stateNode.containerInfo.firstChild),ve=n,U=!0,Me=null,t=Bs(n,null,r,t),n.child=t;t;)t.flags=t.flags&-3|4096,t=t.sibling;else{if(ct(),r===o){n=Je(e,n,t);break e}ae(e,n,r,t)}n=n.child}return n;case 5:return Ws(n),e===null&&Yi(n),r=n.type,o=n.pendingProps,i=e!==null?e.memoizedProps:null,l=o.children,$i(r,o)?l=null:i!==null&&$i(r,i)&&(n.flags|=32),hc(e,n),ae(e,n,l,t),n.child;case 6:return e===null&&Yi(n),null;case 13:return vc(e,n,t);case 4:return Fl(n,n.stateNode.containerInfo),r=n.pendingProps,e===null?n.child=dt(n,null,r,t):ae(e,n,r,t),n.child;case 11:return r=n.type,o=n.pendingProps,o=n.elementType===r?o:Pe(r,o),Nu(e,n,r,o,t);case 7:return ae(e,n,n.pendingProps,t),n.child;case 8:return ae(e,n,n.pendingProps.children,t),n.child;case 12:return ae(e,n,n.pendingProps.children,t),n.child;case 10:e:{if(r=n.type._context,o=n.pendingProps,i=n.memoizedProps,l=o.value,F(ao,r._currentValue),r._currentValue=l,i!==null)if(Fe(i.value,l)){if(i.children===o.children&&!fe.current){n=Je(e,n,t);break e}}else for(i=n.child,i!==null&&(i.return=n);i!==null;){var a=i.dependencies;if(a!==null){l=i.child;for(var u=a.firstContext;u!==null;){if(u.context===r){if(i.tag===1){u=Ye(-1,t&-t),u.tag=2;var c=i.updateQueue;if(c!==null){c=c.shared;var g=c.pending;g===null?u.next=u:(u.next=g.next,g.next=u),c.pending=u}}i.lanes|=t,u=i.alternate,u!==null&&(u.lanes|=t),Gi(i.return,t,n),a.lanes|=t;break}u=u.next}}else if(i.tag===10)l=i.type===n.type?null:i.child;else if(i.tag===18){if(l=i.return,l===null)throw Error(x(341));l.lanes|=t,a=l.alternate,a!==null&&(a.lanes|=t),Gi(l,t,n),l=i.sibling}else l=i.child;if(l!==null)l.return=i;else for(l=i;l!==null;){if(l===n){l=null;break}if(i=l.sibling,i!==null){i.return=l.return,l=i;break}l=l.return}i=l}ae(e,n,o.children,t),n=n.child}return n;case 9:return o=n.type,r=n.pendingProps.children,lt(n,t),o=ze(o),r=r(o),n.flags|=1,ae(e,n,r,t),n.child;case 14:return r=n.type,o=Pe(r,n.pendingProps),o=Pe(r.type,o),zu(e,n,r,o,t);case 15:return pc(e,n,n.type,n.pendingProps,t);case 17:return r=n.type,o=n.pendingProps,o=n.elementType===r?o:Pe(r,o),Wr(e,n),n.tag=1,pe(r)?(e=!0,oo(n)):e=!1,lt(n,t),cc(n,r,o),Zi(n,r,o,t),el(null,n,r,!0,e,t);case 19:return yc(e,n,t);case 22:return mc(e,n,t)}throw Error(x(156,n.tag))};function Ic(e,n){return as(e,n)}function hp(e,n,t,r){this.tag=e,this.key=t,this.sibling=this.child=this.return=this.stateNode=this.type=this.elementType=null,this.index=0,this.ref=null,this.pendingProps=n,this.dependencies=this.memoizedState=this.updateQueue=this.memoizedProps=null,this.mode=r,this.subtreeFlags=this.flags=0,this.deletions=null,this.childLanes=this.lanes=0,this.alternate=null}function _e(e,n,t,r){return new hp(e,n,t,r)}function Zl(e){return e=e.prototype,!(!e||!e.isReactComponent)}function gp(e){if(typeof e=="function")return Zl(e)?1:0;if(e!=null){if(e=e.$$typeof,e===gl)return 11;if(e===vl)return 14}return 2}function vn(e,n){var t=e.alternate;return t===null?(t=_e(e.tag,n,e.key,e.mode),t.elementType=e.elementType,t.type=e.type,t.stateNode=e.stateNode,t.alternate=e,e.alternate=t):(t.pendingProps=n,t.type=e.type,t.flags=0,t.subtreeFlags=0,t.deletions=null),t.flags=e.flags&14680064,t.childLanes=e.childLanes,t.lanes=e.lanes,t.child=e.child,t.memoizedProps=e.memoizedProps,t.memoizedState=e.memoizedState,t.updateQueue=e.updateQueue,n=e.dependencies,t.dependencies=n===null?null:{lanes:n.lanes,firstContext:n.firstContext},t.sibling=e.sibling,t.index=e.index,t.ref=e.ref,t}function qr(e,n,t,r,o,i){var l=2;if(r=e,typeof e=="function")Zl(e)&&(l=1);else if(typeof e=="string")l=5;else e:switch(e){case Hn:return Ln(t.children,o,i,n);case hl:l=8,o|=8;break;case ki:return e=_e(12,t,n,o|2),e.elementType=ki,e.lanes=i,e;case Si:return e=_e(13,t,n,o),e.elementType=Si,e.lanes=i,e;case Ci:return e=_e(19,t,n,o),e.elementType=Ci,e.lanes=i,e;case Wu:return Ro(t,o,i,n);default:if(typeof e=="object"&&e!==null)switch(e.$$typeof){case Qu:l=10;break e;case $u:l=9;break e;case gl:l=11;break e;case vl:l=14;break e;case rn:l=16,r=null;break e}throw Error(x(130,e==null?e:typeof e,""))}return n=_e(l,t,n,o),n.elementType=e,n.type=r,n.lanes=i,n}function Ln(e,n,t,r){return e=_e(7,e,r,n),e.lanes=t,e}function Ro(e,n,t,r){return e=_e(22,e,r,n),e.elementType=Wu,e.lanes=t,e.stateNode={isHidden:!1},e}function yi(e,n,t){return e=_e(6,e,null,n),e.lanes=t,e}function wi(e,n,t){return n=_e(4,e.children!==null?e.children:[],e.key,n),n.lanes=t,n.stateNode={containerInfo:e.containerInfo,pendingChildren:null,implementation:e.implementation},n}function vp(e,n,t,r,o){this.tag=n,this.containerInfo=e,this.finishedWork=this.pingCache=this.current=this.pendingChildren=null,this.timeoutHandle=-1,this.callbackNode=this.pendingContext=this.context=null,this.callbackPriority=0,this.eventTimes=ti(0),this.expirationTimes=ti(-1),this.entangledLanes=this.finishedLanes=this.mutableReadLanes=this.expiredLanes=this.pingedLanes=this.suspendedLanes=this.pendingLanes=0,this.entanglements=ti(0),this.identifierPrefix=r,this.onRecoverableError=o,this.mutableSourceEagerHydrationData=null}function Jl(e,n,t,r,o,i,l,a,u){return e=new vp(e,n,t,a,u),n===1?(n=1,i===!0&&(n|=8)):n=0,i=_e(3,null,null,n),e.current=i,i.stateNode=e,i.memoizedState={element:r,isDehydrated:t,cache:null,transitions:null,pendingSuspenseBoundaries:null},Dl(i),e}function yp(e,n,t){var r=3<arguments.length&&arguments[3]!==void 0?arguments[3]:null;return{$$typeof:Wn,key:r==null?null:""+r,children:e,containerInfo:n,implementation:t}}function Dc(e){if(!e)return wn;e=e._reactInternals;e:{if(Un(e)!==e||e.tag!==1)throw Error(x(170));var n=e;do{switch(n.tag){case 3:n=n.stateNode.context;break e;case 1:if(pe(n.type)){n=n.stateNode.__reactInternalMemoizedMergedChildContext;break e}}n=n.return}while(n!==null);throw Error(x(171))}if(e.tag===1){var t=e.type;if(pe(t))return Ds(e,t,n)}return n}function Fc(e,n,t,r,o,i,l,a,u){return e=Jl(t,r,!0,e,o,i,l,a,u),e.context=Dc(null),t=e.current,r=ue(),o=gn(t),i=Ye(r,o),i.callback=n??null,mn(t,i,o),e.current.lanes=o,ir(e,o,r),me(e,r),e}function Oo(e,n,t,r){var o=n.current,i=ue(),l=gn(o);return t=Dc(t),n.context===null?n.context=t:n.pendingContext=t,n=Ye(i,l),n.payload={element:e},r=r===void 0?null:r,r!==null&&(n.callback=r),e=mn(o,n,l),e!==null&&(De(e,o,l,i),Br(e,o,l)),l}function yo(e){if(e=e.current,!e.child)return null;switch(e.child.tag){case 5:return e.child.stateNode;default:return e.child.stateNode}}function Uu(e,n){if(e=e.memoizedState,e!==null&&e.dehydrated!==null){var t=e.retryLane;e.retryLane=t!==0&&t<n?t:n}}function bl(e,n){Uu(e,n),(e=e.alternate)&&Uu(e,n)}function wp(){return null}var Ac=typeof reportError=="function"?reportError:function(e){console.error(e)};function ea(e){this._internalRoot=e}Po.prototype.render=ea.prototype.render=function(e){var n=this._internalRoot;if(n===null)throw Error(x(409));Oo(e,n,null,null)};Po.prototype.unmount=ea.prototype.unmount=function(){var e=this._internalRoot;if(e!==null){this._internalRoot=null;var n=e.containerInfo;An(function(){Oo(null,e,null,null)}),n[Xe]=null}};function Po(e){this._internalRoot=e}Po.prototype.unstable_scheduleHydration=function(e){if(e){var n=ms();e={blockedOn:null,target:e,priority:n};for(var t=0;t<ln.length&&n!==0&&n<ln[t].priority;t++);ln.splice(t,0,e),t===0&&gs(e)}};function na(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11)}function Lo(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11&&(e.nodeType!==8||e.nodeValue!==" react-mount-point-unstable "))}function Vu(){}function xp(e,n,t,r,o){if(o){if(typeof r=="function"){var i=r;r=function(){var c=yo(l);i.call(c)}}var l=Fc(n,r,e,0,null,!1,!1,"",Vu);return e._reactRootContainer=l,e[Xe]=l.current,Xt(e.nodeType===8?e.parentNode:e),An(),l}for(;o=e.lastChild;)e.removeChild(o);if(typeof r=="function"){var a=r;r=function(){var c=yo(u);a.call(c)}}var u=Jl(e,0,!1,null,null,!1,!1,"",Vu);return e._reactRootContainer=u,e[Xe]=u.current,Xt(e.nodeType===8?e.parentNode:e),An(function(){Oo(n,u,t,r)}),u}function Mo(e,n,t,r,o){var i=t._reactRootContainer;if(i){var l=i;if(typeof o=="function"){var a=o;o=function(){var u=yo(l);a.call(u)}}Oo(n,l,e,o)}else l=xp(t,n,e,o,r);return yo(l)}fs=function(e){switch(e.tag){case 3:var n=e.stateNode;if(n.current.memoizedState.isDehydrated){var t=Pt(n.pendingLanes);t!==0&&(xl(n,t|1),me(n,H()),!(P&6)&&(mt=H()+500,Sn()))}break;case 13:An(function(){var r=Ze(e,1);if(r!==null){var o=ue();De(r,e,1,o)}}),bl(e,1)}};kl=function(e){if(e.tag===13){var n=Ze(e,134217728);if(n!==null){var t=ue();De(n,e,134217728,t)}bl(e,134217728)}};ps=function(e){if(e.tag===13){var n=gn(e),t=Ze(e,n);if(t!==null){var r=ue();De(t,e,n,r)}bl(e,n)}};ms=function(){return M};hs=function(e,n){var t=M;try{return M=e,n()}finally{M=t}};Mi=function(e,n,t){switch(n){case"input":if(Ni(e,t),n=t.name,t.type==="radio"&&n!=null){for(t=e;t.parentNode;)t=t.parentNode;for(t=t.querySelectorAll("input[name="+JSON.stringify(""+n)+'][type="radio"]'),n=0;n<t.length;n++){var r=t[n];if(r!==e&&r.form===e.form){var o=Co(r);if(!o)throw Error(x(90));Ku(r),Ni(r,o)}}}break;case"textarea":Yu(e,t);break;case"select":n=t.value,n!=null&&tt(e,!!t.multiple,n,!1)}};ns=Yl;ts=An;var kp={usingClientEntryPoint:!1,Events:[ar,Gn,Co,bu,es,Yl]},zt={findFiberByHostInstance:Tn,bundleType:0,version:"18.3.1",rendererPackageName:"react-dom"},Sp={bundleType:zt.bundleType,version:zt.version,rendererPackageName:zt.rendererPackageName,rendererConfig:zt.rendererConfig,overrideHookState:null,overrideHookStateDeletePath:null,overrideHookStateRenamePath:null,overrideProps:null,overridePropsDeletePath:null,overridePropsRenamePath:null,setErrorHandler:null,setSuspenseHandler:null,scheduleUpdate:null,currentDispatcherRef:be.ReactCurrentDispatcher,findHostInstanceByFiber:function(e){return e=is(e),e===null?null:e.stateNode},findFiberByHostInstance:zt.findFiberByHostInstance||wp,findHostInstancesForRefresh:null,scheduleRefresh:null,scheduleRoot:null,setRefreshHandler:null,getCurrentFiber:null,reconcilerVersion:"18.3.1-next-f1338f8080-20240426"};if(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__<"u"&&(Tt=__REACT_DEVTOOLS_GLOBAL_HOOK__,!Tt.isDisabled&&Tt.supportsFiber))try{wo=Tt.inject(Sp),Qe=Tt}catch{}var Tt;xe.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=kp;xe.createPortal=function(e,n){var t=2<arguments.length&&arguments[2]!==void 0?arguments[2]:null;if(!na(n))throw Error(x(200));return yp(e,n,null,t)};xe.createRoot=function(e,n){if(!na(e))throw Error(x(299));var t=!1,r="",o=Ac;return n!=null&&(n.unstable_strictMode===!0&&(t=!0),n.identifierPrefix!==void 0&&(r=n.identifierPrefix),n.onRecoverableError!==void 0&&(o=n.onRecoverableError)),n=Jl(e,1,!1,null,null,t,!1,r,o),e[Xe]=n.current,Xt(e.nodeType===8?e.parentNode:e),new ea(n)};xe.findDOMNode=function(e){if(e==null)return null;if(e.nodeType===1)return e;var n=e._reactInternals;if(n===void 0)throw typeof e.render=="function"?Error(x(188)):(e=Object.keys(e).join(","),Error(x(268,e)));return e=is(n),e=e===null?null:e.stateNode,e};xe.flushSync=function(e){return An(e)};xe.hydrate=function(e,n,t){if(!Lo(n))throw Error(x(200));return Mo(null,e,n,!0,t)};xe.hydrateRoot=function(e,n,t){if(!na(e))throw Error(x(405));var r=t!=null&&t.hydratedSources||null,o=!1,i="",l=Ac;if(t!=null&&(t.unstable_strictMode===!0&&(o=!0),t.identifierPrefix!==void 0&&(i=t.identifierPrefix),t.onRecoverableError!==void 0&&(l=t.onRecoverableError)),n=Fc(n,null,e,1,t??null,o,!1,i,l),e[Xe]=n.current,Xt(e),r)for(e=0;e<r.length;e++)t=r[e],o=t._getVersion,o=o(t._source),n.mutableSourceEagerHydrationData==null?n.mutableSourceEagerHydrationData=[t,o]:n.mutableSourceEagerHydrationData.push(t,o);return new Po(n)};xe.render=function(e,n,t){if(!Lo(n))throw Error(x(200));return Mo(null,e,n,!1,t)};xe.unmountComponentAtNode=function(e){if(!Lo(e))throw Error(x(40));return e._reactRootContainer?(An(function(){Mo(null,null,e,!1,function(){e._reactRootContainer=null,e[Xe]=null})}),!0):!1};xe.unstable_batchedUpdates=Yl;xe.unstable_renderSubtreeIntoContainer=function(e,n,t,r){if(!Lo(t))throw Error(x(200));if(e==null||e._reactInternals===void 0)throw Error(x(38));return Mo(e,n,t,!1,r)};xe.version="18.3.1-next-f1338f8080-20240426"});var Bc=Ae((Yp,Vc)=>{"use strict";function Uc(){if(!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__>"u"||typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE!="function"))try{__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(Uc)}catch(e){console.error(e)}}Uc(),Vc.exports=jc()});var $c=Ae(ta=>{"use strict";var Qc=Bc();ta.createRoot=Qc.createRoot,ta.hydrateRoot=Qc.hydrateRoot;var Gp});var Hc=Ae(Io=>{"use strict";var Cp=pr(),Ep=Symbol.for("react.element"),_p=Symbol.for("react.fragment"),Np=Object.prototype.hasOwnProperty,zp=Cp.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentOwner,Tp={key:!0,ref:!0,__self:!0,__source:!0};function Wc(e,n,t){var r,o={},i=null,l=null;t!==void 0&&(i=""+t),n.key!==void 0&&(i=""+n.key),n.ref!==void 0&&(l=n.ref);for(r in n)Np.call(n,r)&&!Tp.hasOwnProperty(r)&&(o[r]=n[r]);if(e&&e.defaultProps)for(r in n=e.defaultProps,n)o[r]===void 0&&(o[r]=n[r]);return{$$typeof:Ep,type:e,key:i,ref:l,props:o,_owner:zp.current}}Io.Fragment=_p;Io.jsx=Wc;Io.jsxs=Wc});var ra=Ae((Jp,Kc)=>{"use strict";Kc.exports=Hc()});var Bp=Ae(Yc=>{var L=sr(pr()),qc=sr($c()),N=sr(ra());document.documentElement.lang="ja";(function(e){"use strict";let n=new URLSearchParams(e.location.search),t=n.get("psession"),r=e.parent!==e&&n.get("phost")==="1"&&/^[a-f0-9]{32}$/.test(t||""),o=new Set,i=!1,l={hosted:r,started:!r,active:!r,visible:!document.hidden};function a(c){l={...l,...c},o.forEach(g=>g(l))}function u(c,g={}){r&&e.parent.postMessage({channel:"playable-host",version:1,session:t,type:c,...g},e.location.origin)}e.addEventListener("message",c=>{let g=c.data;!r||c.source!==e.parent||c.origin!==e.location.origin||!g||g.channel!=="playable-host"||g.version!==1||g.session!==t||(g.type==="init"&&i&&u("ready",{capabilities:["activity-v1"]}),g.type==="start"&&i&&(l.started||a({started:!0,active:!0}),u("started")),g.type==="activity"&&typeof g.active=="boolean"&&a({active:g.active}))}),document.addEventListener("visibilitychange",()=>a({visible:!document.hidden})),e.addEventListener("pagehide",()=>a({visible:!1})),e.addEventListener("pageshow",()=>a({visible:!document.hidden})),e.FootballHost={getState:()=>l,subscribe(c){return o.add(c),()=>o.delete(c)},ready(){i=!0,u("ready",{capabilities:["activity-v1"]})},startStandalone(){!r&&!l.started&&a({started:!0,active:!0})}}})(window);(function(n,t){let r=t();n&&(n.QuizCore=r)})(typeof globalThis<"u"?globalThis:Yc,function(){function n(h,p){let m=[...h];for(let y=m.length-1;y>0;y-=1){let v=Math.floor(p()*(y+1));[m[y],m[v]]=[m[v],m[y]]}return m}function t(h){if(!Array.isArray(h)||h.length===0)throw new Error("Question pack must contain at least one question.");let p=new Set;h.forEach(m=>{if(!m||typeof m.id!="string"||!m.id.trim())throw new Error("Every question must have a non-empty id.");if(p.has(m.id))throw new Error(`Duplicate question id: ${m.id}`);if(p.add(m.id),!Array.isArray(m.choices)||m.choices.length<2)throw new Error(`\u7B2C ${m.id} must have at least two choices.`);if(!m.choices.includes(m.answer))throw new Error(`\u7B2C ${m.id}: answer must appear in choices.`)})}function r(h,p={}){t(h);let m=p.random||Math.random,y=p.mix||{easy:4,medium:4,hard:2},v=Math.floor(Number(p.count)),T=Math.min(h.length,Number.isFinite(v)&&v>0?v:10),d=new Set(p.previousIds||[]),s=[],f=Object.entries(y).filter(([,S])=>Number.isFinite(S)&&S>0),w=f.reduce((S,[,E])=>S+E,0),k=f.map(([S,E])=>{let R=T*E/w;return{difficulty:S,amount:Math.floor(R),remainder:R%1}}),C=T-k.reduce((S,E)=>S+E.amount,0);if([...k].sort((S,E)=>E.remainder-S.remainder).forEach(S=>{C>0&&(S.amount++,C--)}),k.forEach(({difficulty:S,amount:E})=>{let R=h.filter(Vn=>Vn.difficulty===S),z=Math.min(E,R.length),I=R.filter(Vn=>!d.has(Vn.id)),en=I.length>=z?I:R;s.push(...n(en,m).slice(0,z))}),s.length<T){let S=new Set(s.map(I=>I.id)),E=h.filter(I=>!S.has(I.id)),R=n(E.filter(I=>!d.has(I.id)),m),z=n(E.filter(I=>d.has(I.id)),m);s.push(...[...R,...z].slice(0,T-s.length))}return n(s,m).map(S=>({...S,displayChoices:n(S.choices,m)}))}function o(h,p,m){if(m.low!==void 0){let y=p>0?h/p:0;return y>=.9?m.perfect:y>=.7?m.great:y>=.4?m.good:m.low}return h===p?m.perfect:h>=p*.6?m.great:m.good}function i(h){let p=Math.max(0,Math.ceil(Number(h)||0)),m=Math.max(0,p-1);return{secondsLeft:m,timedOut:m===0}}function l({hasStarted:h,screen:p,locked:m}){let y=p==="playing";return{timerRunning:!!(h&&y&&!m),showStartHint:!!(!h&&y)}}function a(h){let p=Math.max(0,Math.floor(Number(h)||0)),m=["yellow","green","purple"],y=[-.6,.45,-.35,.7,-.45,.3],v=p%2===0;return[{color:m[p%m.length],rotation:y[p%y.length],x:0,y:0},{color:m[(p+1)%m.length],rotation:v?2.4:-2.6,x:v?-9:10,y:v?8:9},{color:m[(p+2)%m.length],rotation:v?-2.8:2.9,x:v?10:-8,y:v?14:15}]}function u(h={},p={},m={}){return{...h,...p,...m}}function c(h={}){let p={};return["tweaks","texts","images","mentions","motions"].forEach(m=>{(h[m]||[]).forEach(y=>{!y||!y.id||Object.prototype.hasOwnProperty.call(y,"default")&&y.value===y.default||(p[y.id]=y.value??y.path)})}),p}function g(h={},p={}){let m={background:"#f4efe5",cardPrimary:"#f4d942",cardSecondary:"#61c98a",cardTertiary:"#c38be8",option:"#fffdf5",text:"#171714",accent:"#3d79cf",correct:"#0b6f3c",incorrect:"#b92f29"},y=T=>typeof T=="string"&&/^#[0-9a-f]{3,4}(?:[0-9a-f]{3,4})?$/i.test(T.trim()),v=(T,d)=>{let s=h[T];if(y(s))return s.trim();let f=p[d];return y(f)?f.trim():m[d]};return{"--desk":v("COLOR_BACKGROUND","background"),"--paper":v("COLOR_CARD_PRIMARY","cardPrimary"),"--paper-green":v("COLOR_CARD_SECONDARY","cardSecondary"),"--paper-purple":v("COLOR_CARD_TERTIARY","cardTertiary"),"--paper-white":v("COLOR_OPTION","option"),"--ink":v("COLOR_TEXT","text"),"--paper-blue":v("COLOR_ACCENT","accent"),"--correct":v("COLOR_CORRECT","correct"),"--incorrect":v("COLOR_INCORRECT","incorrect")}}return{buildRound:r,extractReplacementValues:c,getStickyStack:a,getEvaluation:o,getQuizTimingState:l,mergeTemplateConfig:u,resolveThemeVariables:g,tickQuestionTimer:i}});window.QUIZ_PACK={id:"real-football-fan",config:{GAME_TITLE:"\u30B5\u30C3\u30AB\u30FC\u901A\u30AF\u30A4\u30BA",QUESTION_PROMPT:"",TXT_START_HINT:"\u7B54\u3048\u3092\u30BF\u30C3\u30D7\u3057\u3066\u30B9\u30BF\u30FC\u30C8",TXT_SCORE:"\u30B9\u30B3\u30A2",MSG_CORRECT:"\u6B63\u89E3\uFF01",MSG_INCORRECT:"\u6B63\u89E3\u306F",BTN_PLAY_AGAIN:"\u3082\u3046\u4E00\u5EA6",RESULT_KICKER:"\u8A66\u5408\u7D42\u4E86",EVAL_PERFECT:"\u3055\u3059\u304C\u3001\u30B5\u30C3\u30AB\u30FC\u535A\u58EB\uFF01",EVAL_GREAT:"\u304A\u898B\u4E8B\uFF01\u304B\u306A\u308A\u306E\u30B5\u30C3\u30AB\u30FC\u901A\u3060\u306D\u3002",EVAL_GOOD:"\u30E6\u30CB\u30D5\u30A9\u30FC\u30E0\u306F\u6E80\u70B9\u3002\u7B54\u3048\u306F\u3082\u3046\u4E00\u6B69\uFF01",EVAL_LOW:"\u30B5\u30C3\u30AB\u30FC\u306E\u77E5\u8B58\u3092\u304A\u3055\u3089\u3044\u3057\u3088\u3046\uFF01",ROUND_QUESTIONS:10},theme:{background:"#26974a",cardPrimary:"#ffdc32",cardSecondary:"#ed493b",cardTertiary:"#ffdc32",accent:"#c83228"},mix:{easy:4,medium:4,hard:2},questions:[{id:"players",difficulty:"easy",prompt:"\u8A66\u5408\u958B\u59CB\u6642\u306E\u4EBA\u6570\u306F1\u30C1\u30FC\u30E0\u4F55\u4EBA\uFF1F",answer:"11",choices:["9","10","11","12"]},{id:"half",difficulty:"easy",prompt:"\u524D\u534A\u3068\u5F8C\u534A\u306F\u305D\u308C\u305E\u308C\u4F55\u5206\uFF1F",answer:"45\u5206",choices:["30\u5206","40\u5206","45\u5206","60\u5206"]},{id:"red",difficulty:"easy",prompt:"\u30EC\u30C3\u30C9\u30AB\u30FC\u30C9\u3092\u3082\u3089\u3046\u3068\u3069\u3046\u306A\u308B\uFF1F",answer:"\u9000\u5834",choices:["\u30D5\u30EA\u30FC\u30AD\u30C3\u30AF\u306E\u307F","\u9000\u5834","1\u5206\u9593\u306E\u4F11\u61A9","\u4EA4\u4EE3\u67A0\u304C1\u4EBA\u5897\u3048\u308B"]},{id:"2022",difficulty:"easy",prompt:"2022\u5E74\u306E\u7537\u5B50W\u676F\u512A\u52DD\u56FD\u306F\uFF1F",answer:"\u30A2\u30EB\u30BC\u30F3\u30C1\u30F3",choices:["\u30D5\u30E9\u30F3\u30B9","\u30A2\u30EB\u30BC\u30F3\u30C1\u30F3","\u30D6\u30E9\u30B8\u30EB","\u30AF\u30ED\u30A2\u30C1\u30A2"]},{id:"2018",difficulty:"easy",prompt:"2018\u5E74\u306E\u7537\u5B50W\u676F\u512A\u52DD\u56FD\u306F\uFF1F",answer:"\u30D5\u30E9\u30F3\u30B9",choices:["\u30C9\u30A4\u30C4","\u30D5\u30E9\u30F3\u30B9","\u30D9\u30EB\u30AE\u30FC","\u30AF\u30ED\u30A2\u30C1\u30A2"]},{id:"2010",difficulty:"easy",prompt:"2010\u5E74\u306E\u7537\u5B50W\u676F\u512A\u52DD\u56FD\u306F\uFF1F",answer:"\u30B9\u30DA\u30A4\u30F3",choices:["\u30AA\u30E9\u30F3\u30C0","\u30B9\u30DA\u30A4\u30F3","\u30A4\u30BF\u30EA\u30A2","\u30C9\u30A4\u30C4"]},{id:"1966",difficulty:"easy",prompt:"1966\u5E74\u306E\u7537\u5B50W\u676F\u512A\u52DD\u56FD\u306F\uFF1F",answer:"\u30A4\u30F3\u30B0\u30E9\u30F3\u30C9",choices:["\u30D6\u30E9\u30B8\u30EB","\u30DD\u30EB\u30C8\u30AC\u30EB","\u30A4\u30F3\u30B0\u30E9\u30F3\u30C9","\u897F\u30C9\u30A4\u30C4"]},{id:"1998",difficulty:"easy",prompt:"1998\u5E74\u306E\u7537\u5B50W\u676F\u512A\u52DD\u56FD\u306F\uFF1F",answer:"\u30D5\u30E9\u30F3\u30B9",choices:["\u30D6\u30E9\u30B8\u30EB","\u30D5\u30E9\u30F3\u30B9","\u30A4\u30BF\u30EA\u30A2","\u30AA\u30E9\u30F3\u30C0"]},{id:"2002",difficulty:"medium",prompt:"2002\u5E74\u306E\u7537\u5B50W\u676F\u512A\u52DD\u56FD\u306F\uFF1F",answer:"\u30D6\u30E9\u30B8\u30EB",choices:["\u30C9\u30A4\u30C4","\u30D6\u30E9\u30B8\u30EB","\u30C8\u30EB\u30B3","\u30D5\u30E9\u30F3\u30B9"]},{id:"2006",difficulty:"medium",prompt:"2006\u5E74\u306E\u7537\u5B50W\u676F\u512A\u52DD\u56FD\u306F\uFF1F",answer:"\u30A4\u30BF\u30EA\u30A2",choices:["\u30D5\u30E9\u30F3\u30B9","\u30D6\u30E9\u30B8\u30EB","\u30A4\u30BF\u30EA\u30A2","\u30C9\u30A4\u30C4"]},{id:"2014",difficulty:"medium",prompt:"2014\u5E74\u306E\u7537\u5B50W\u676F\u512A\u52DD\u56FD\u306F\uFF1F",answer:"\u30C9\u30A4\u30C4",choices:["\u30A2\u30EB\u30BC\u30F3\u30C1\u30F3","\u30AA\u30E9\u30F3\u30C0","\u30C9\u30A4\u30C4","\u30D6\u30E9\u30B8\u30EB"]},{id:"1930",difficulty:"medium",prompt:"\u7B2C1\u56DE\u7537\u5B50W\u676F\u306E\u512A\u52DD\u56FD\u306F\uFF1F",answer:"\u30A6\u30EB\u30B0\u30A2\u30A4",choices:["\u30D6\u30E9\u30B8\u30EB","\u30A4\u30BF\u30EA\u30A2","\u30A2\u30EB\u30BC\u30F3\u30C1\u30F3","\u30A6\u30EB\u30B0\u30A2\u30A4"]},{id:"penalty",difficulty:"medium",prompt:"PK\u306E\u4F4D\u7F6E\u306F\u30B4\u30FC\u30EB\u304B\u3089\u4F55\u30E1\u30FC\u30C8\u30EB\uFF1F",answer:"11m",choices:["9m","10m","11m","12m"]},{id:"throw",difficulty:"medium",prompt:"\u30B9\u30ED\u30FC\u30A4\u30F3\u3092\u76F4\u63A5\u53D7\u3051\u3066\u30AA\u30D5\u30B5\u30A4\u30C9\u306B\u306A\u308B\uFF1F",answer:"\u306A\u3089\u306A\u3044",choices:["\u5FC5\u305A\u306A\u308B","\u306A\u3089\u306A\u3044","\u30DA\u30CA\u30EB\u30C6\u30A3\u30FC\u30A8\u30EA\u30A2\u5185\u306E\u307F","\u5F8C\u534A\u306E\u307F"]},{id:"corner",difficulty:"medium",prompt:"CK\u3092\u76F4\u63A5\u53D7\u3051\u3066\u30AA\u30D5\u30B5\u30A4\u30C9\u306B\u306A\u308B\uFF1F",answer:"\u306A\u3089\u306A\u3044",choices:["\u5FC5\u305A\u306A\u308B","\u306A\u3089\u306A\u3044","\u30B4\u30FC\u30EB\u524D\u306E\u307F","\u5EF6\u9577\u6226\u306E\u307F"]},{id:"goal",difficulty:"medium",prompt:"\u30B4\u30FC\u30EB\u30AD\u30C3\u30AF\u3092\u76F4\u63A5\u53D7\u3051\u3066\u30AA\u30D5\u30B5\u30A4\u30C9\u306B\u306A\u308B\uFF1F",answer:"\u306A\u3089\u306A\u3044",choices:["\u5FC5\u305A\u306A\u308B","\u76F8\u624B\u9663\u5185\u306E\u307F","\u306A\u3089\u306A\u3044","\u30DA\u30CA\u30EB\u30C6\u30A3\u30FC\u30A8\u30EA\u30A2\u5185\u306E\u307F"]},{id:"1934",difficulty:"hard",prompt:"1934\u5E74\u306E\u7537\u5B50W\u676F\u512A\u52DD\u56FD\u306F\uFF1F",answer:"\u30A4\u30BF\u30EA\u30A2",choices:["\u30A6\u30EB\u30B0\u30A2\u30A4","\u30A4\u30BF\u30EA\u30A2","\u30C9\u30A4\u30C4","\u30B9\u30DA\u30A4\u30F3"]},{id:"1978",difficulty:"hard",prompt:"1978\u5E74\u306E\u7537\u5B50W\u676F\u512A\u52DD\u56FD\u306F\uFF1F",answer:"\u30A2\u30EB\u30BC\u30F3\u30C1\u30F3",choices:["\u30AA\u30E9\u30F3\u30C0","\u30D6\u30E9\u30B8\u30EB","\u30A2\u30EB\u30BC\u30F3\u30C1\u30F3","\u30A4\u30BF\u30EA\u30A2"]},{id:"width",difficulty:"hard",prompt:"\u516C\u5F0F\u306E\u30B4\u30FC\u30EB\u306E\u5E45\u306F\uFF1F",answer:"7.32m",choices:["6.32m","7.32m","8.32m","9.32m"]},{id:"minimum",difficulty:"hard",prompt:"\u8A66\u5408\u3092\u7D9A\u3051\u308B\u306B\u306F1\u30C1\u30FC\u30E0\u6700\u4F4E\u4F55\u4EBA\u5FC5\u8981\uFF1F",answer:"7",choices:["5","6","7","8"]}]};(()=>{function e(t,r){return Number.isFinite(t)&&Number.isFinite(r)&&r>0&&t/r>=.9}function n(t,r){let o=()=>{};if(!e(t,r)||matchMedia("(prefers-reduced-motion: reduce)").matches||document.hidden)return o;let i=document.createElement("canvas");i.setAttribute("aria-hidden","true"),i.style.cssText="position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:20";let l=i.getContext("2d");if(!l)return o;let a=innerWidth,u=innerHeight,c=Math.min(devicePixelRatio||1,2);i.width=a*c,i.height=u*c,l.scale(c,c);let g=["#ffe25e","#f66b7e","#7fd5ed","#fffbea","#aa8ae7"],h=Array.from({length:64},(d,s)=>{let f=s%2?1:-1;return{x:f<0?-16:a+16,y:u*.65,vx:-f*a*(.3+Math.random()*.32),vy:-u*(.65+Math.random()*.25),delay:Math.random()*.16,size:6+Math.random()*6,spin:(Math.random()-.5)*10,angle:Math.random()*6,color:g[s%g.length]}});document.body.append(i);let p=0,m=!1,y=performance.now();function v(){m||(m=!0,cancelAnimationFrame(p),i.remove(),removeEventListener("resize",v),document.removeEventListener("visibilitychange",v))}function T(d){var w;let s=(d-y)/1e3;if(s>=.66){v();return}l.clearRect(0,0,a,u);let f=(w=document.querySelector(".result-card"))==null?void 0:w.getBoundingClientRect();for(let k of h){let C=s-k.delay;C<0||C>=.5||(l.save(),f&&(l.beginPath(),l.rect(0,0,a,u),l.rect(f.left+18,f.top+18,f.width-36,f.height-36),l.clip("evenodd")),l.translate(k.x+k.vx*C,k.y+k.vy*C+u*.625*C*C),l.rotate(k.angle+k.spin*C),l.scale(1,.3+.7*Math.cos(C*11+k.angle)),l.globalAlpha=Math.min(1,(.5-C)/.22),l.fillStyle=k.color,l.fillRect(-k.size/2,-k.size/4,k.size,k.size/2),l.restore())}p=requestAnimationFrame(T)}return addEventListener("resize",v),document.addEventListener("visibilitychange",v),p=requestAnimationFrame(T),v}window.FootballConfetti={eligible:e,show:n}})();var Rp=`@font-face {
  font-family: "Bangers";
  src: url("./assets/fonts/bangers/Bangers-Regular.woff2") format("woff2");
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
  --font-display: "Bangers", "Chalkboard SE", "Marker Felt", cursive;
  --font-body: "Bangers", "Chalkboard SE", "Marker Felt", cursive;
  --font-options: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --font-hand: "Bangers", "Chalkboard SE", "Marker Felt", cursive;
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
    repeating-linear-gradient(0deg, transparent 0 10%, rgba(255,255,255,.045) 10% 20%);
  background-size: 100% 100%;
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
  animation: peel-note 350ms 470ms cubic-bezier(0.4, 0, 0.2, 1) forwards;
}

.sticky-note--leaving::after {
  animation: peel-corner 350ms 470ms cubic-bezier(0.4, 0, 0.2, 1) forwards;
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

/* Theme surface and approved typography adjustments; component positions preserved. */
/* Local grass photo and subtle hand-drawn tactical markings. */
body {
  background-color: var(--desk);
  background-image: repeating-linear-gradient(0deg, rgba(0,30,10,.36) 0 10%, rgba(0,30,10,.28) 10% 20%), url("./assets/grass.jpg");
  background-size: 100% 100%, 340px 340px;
  background-repeat: repeat;
  background-blend-mode: multiply, luminosity;
}
#root { z-index: 1; }
body::before {
  content: "";
  position: fixed;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  background: url("./assets/strategy.svg?v=inset-2") center / cover no-repeat;
}
.status-bar, .start-hint { color: #fffdf5; }
.status-bar .score-box, .status-bar .timer-box, .status-bar .timer-box--paused, .status-bar .timer-box--urgent { color: #fffdf5; }
.flag-stage .question-copy { grid-row: auto; letter-spacing: 0.035em; }
.sticky-note .feedback { font-size: calc(var(--font-ui-size) * 0.8); }
/* The second palette slot is the red card. Keep feedback high-contrast. */
.sticky-note--green .feedback--incorrect:not(:empty),
.sticky-note--green .feedback--correct:not(:empty) { color: #171714; }

/* Preserve the complete gameplay card in standby; external HUD stays absent. */
.game-screen--idle .choice { cursor: default; }
.game-screen--idle .choice:hover { filter: none; }
.game-screen--idle .sticky-note--leaving,
.game-screen--idle .sticky-note--leaving::after { animation-delay: 1000ms; }
.idle-hand {
  position: absolute;
  z-index: 6;
  width: 50px;
  height: 56px;
  left: calc(75% - 18.5px);
  top: calc(35% - 3.3px);
  transform-origin: 18.5px 3.3px;
  pointer-events: none;
  opacity: 0;
  filter: none;
  animation: idle-point 3100ms cubic-bezier(.25,.7,.3,1) both;
}
.idle-hand svg { display: block; width: 100%; height: 100%; overflow: visible; }
@keyframes idle-point {
  0%, 22% { opacity: 0; transform: translate(30px, 26px) rotate(-10deg); }
  40%, 52% { opacity: 1; transform: translate(0, 0) rotate(-10deg); }
  56% { opacity: 1; transform: translate(0, 2px) rotate(-10deg) scale(.86); }
  61%, 69% { opacity: 1; transform: translate(0, 0) rotate(-10deg); }
  77%, 100% { opacity: 0; transform: translate(10px, 12px) rotate(-10deg); }
}
.game-screen--idle[data-running="false"] *,
.game-screen--idle[data-running="false"] *::before,
.game-screen--idle[data-running="false"] *::after { animation-play-state: paused; }
@media (prefers-reduced-motion: reduce) {
  .idle-hand { animation: none !important; opacity: 1; transform: rotate(-10deg); }
  }
`,Op={FEEDBACK_DELAY_MS:1100,QUESTION_TIME_SECONDS:10,QUESTION_PROMPT:"",TXT_START_HINT:"\u7B54\u3048\u3092\u30BF\u30C3\u30D7\u3057\u3066\u30B9\u30BF\u30FC\u30C8",TXT_SCORE:"\u30B9\u30B3\u30A2",MSG_CORRECT:"\u6B63\u89E3\uFF01",MSG_INCORRECT:"\u6B63\u89E3\u306F",BTN_PLAY_AGAIN:"\u3082\u3046\u4E00\u5EA6",RESULT_KICKER:"\u7D50\u679C",EVAL_PERFECT:"\u5B8C\u74A7\uFF01",EVAL_GREAT:"\u304A\u898B\u4E8B\uFF01",EVAL_GOOD:"\u60DC\u3057\u3044\uFF01",EVAL_LOW:"\u305D\u306E\u8ABF\u5B50\uFF01"},En=null;function Pp(){if(En)return En;let e=window.AudioContext||window.webkitAudioContext;return e?(En=new e,En):null}function Cn(e,n,t,r,o=.045){let i=e.createOscillator(),l=e.createGain();i.type="sine",i.frequency.setValueAtTime(n,t),l.gain.setValueAtTime(1e-4,t),l.gain.exponentialRampToValueAtTime(o,t+.01),l.gain.exponentialRampToValueAtTime(1e-4,t+r),i.connect(l).connect(e.destination),i.start(t),i.stop(t+r+.02)}async function Do(e){try{let n=Pp();if(!n)return;n.state==="suspended"&&await n.resume();let t=n.currentTime;e==="correct"?(Cn(n,523.25,t,.14),Cn(n,659.25,t+.12,.18)):e==="incorrect"?(Cn(n,220,t,.18),Cn(n,164.81,t+.14,.24)):e==="complete"?(Cn(n,523.25,t,.18),Cn(n,659.25,t+.14,.18),Cn(n,783.99,t+.28,.3)):Cn(n,392,t,.08,.025)}catch{}}function oa(e="light"){var n;try{(n=window.tt)!=null&&n.vibrate?window.tt.vibrate({style:e,fail(t){console.warn("[vibrate]",t)}}):navigator.vibrate&&navigator.vibrate(e==="notification_error"?[35,35,55]:25)}catch{}}function Lp(e={}){let n={};return["tweaks","texts","images","mentions","motions"].forEach(t=>{(e[t]||[]).forEach(r=>{!(r!=null&&r.id)||Object.prototype.hasOwnProperty.call(r,"default")&&r.value===r.default||(n[r.id]=r.value??r.path)})}),n}async function Mp(){var e;try{let n=await fetch("./game.config.json",{cache:"no-store"});if(!n.ok)return{};let t=await n.json();return(e=window.QuizCore)!=null&&e.extractReplacementValues?window.QuizCore.extractReplacementValues(t):Lp(t)}catch{return{}}}function Ip(e){var t;let n={...e,COLOR_BACKGROUND:e.COLOR_BACKGROUND,COLOR_CARD_PRIMARY:e.COLOR_CARD_PRIMARY,COLOR_CARD_SECONDARY:e.COLOR_CARD_SECONDARY,COLOR_CARD_TERTIARY:e.COLOR_CARD_TERTIARY,COLOR_OPTION:e.COLOR_OPTION,COLOR_TEXT:e.COLOR_TEXT,COLOR_ACCENT:e.COLOR_ACCENT,COLOR_CORRECT:e.COLOR_CORRECT,COLOR_INCORRECT:e.COLOR_INCORRECT};return window.QuizCore.resolveThemeVariables(n,(t=window.QUIZ_PACK)==null?void 0:t.theme)}function Dp(e=[],n={}){var r;let t=window.QUIZ_PACK||{};return window.QuizCore.buildRound(t.questions||[],{count:Number(n.ROUND_QUESTIONS??((r=t.config)==null?void 0:r.ROUND_QUESTIONS))||10,mix:t.mix||{easy:4,medium:4,hard:2},previousIds:e,random:Math.random})}function Fp({choice:e,question:n,selectedAnswer:t,locked:r,onSelect:o,demoTarget:i=!1,demo:l=!1}){let a=e===n.answer,u=e===t,c=r?a?"correct":u?"incorrect":"muted":"idle",g=r&&a?"\u2713":r&&u?"\u2715":null;return(0,N.jsxs)("button",{type:"button",className:`choice choice--${c}`,disabled:r&&!l,tabIndex:l?-1:void 0,onClick:()=>o(e),children:[(0,N.jsx)("span",{className:"choice__label",children:e}),g&&(0,N.jsx)("span",{className:"choice__mark","aria-hidden":"true",children:g}),i&&(0,N.jsx)("span",{className:"idle-hand","aria-hidden":"true",children:(0,N.jsxs)("svg",{xmlns:"http://www.w3.org/2000/svg",fill:"none",stroke:"#000000",strokeWidth:"1.8",strokeLinecap:"round",strokeLinejoin:"round",viewBox:"0 0 50 56",children:[(0,N.jsx)("circle",{className:"tap-ring",stroke:"#000000",strokeWidth:"1.4",opacity:"0.5",cx:"18.5",cy:"3.3",r:"9"}),(0,N.jsxs)("g",{transform:"translate(-10 -20)",children:[(0,N.jsx)("path",{fill:"#ffffff",d:"M25 66v-6c-4-3-7-7-10-12-2-3 1-6 4-4l6 5V27c0-5 7-5 7 0v14c0-4 6-4 6 0v2c0-4 6-4 6 0v3c0-4 5-4 5 0v5c0 5-2 9-5 12v3Z"}),(0,N.jsx)("path",{className:"hand-detail",strokeWidth:"1.3",d:"M32 41v6m6-4v5m6-2v5M25 61h19m-19-12 3 3"})]})]})})]})}function Ap({config:e,question:n,questionIndex:t,totalQuestions:r,score:o,selectedAnswer:i,locked:l,secondsLeft:a,timedOut:u,showStartHint:c,onSelect:g,demo:h=!1,demoChoice:p=null,running:m=!0}){let y=l&&i===n.answer,v=n.visual||n.flagEmoji||"",T=n.prompt||e.QUESTION_PROMPT||"",d=window.QuizCore.getStickyStack(t),s=f=>({"--note-rotation":`${f.rotation}deg`,"--note-x":`${f.x}px`,"--note-y":`${f.y}px`});return(0,N.jsxs)("main",{className:`game-screen${h?" game-screen--idle":""}`,"aria-live":h?"off":"polite","data-running":m,children:[!h&&(0,N.jsxs)("section",{className:"status-bar",children:[(0,N.jsxs)("div",{className:"score-box",children:[e.TXT_SCORE||"\u30B9\u30B3\u30A2"," ",o]}),(0,N.jsxs)("div",{className:`timer-box${c?" timer-box--paused":a<=3?" timer-box--urgent":""}`,"aria-label":c?`\u6B8B\u308A\u6642\u9593\u3067\u4E00\u6642\u505C\u6B62\u4E2D ${a}\u79D2`:`${a} \u79D2`,children:[a,"\u79D2"]})]}),!h&&c&&(0,N.jsx)("div",{className:"start-hint",children:e.TXT_START_HINT||"\u7B54\u3048\u3092\u30BF\u30C3\u30D7\u3057\u3066\u30B9\u30BF\u30FC\u30C8"}),(0,N.jsxs)("section",{className:"sticky-stage",children:[(0,N.jsx)("div",{className:`sticky-layer sticky-layer--${d[2].color} sticky-layer--far`,style:s(d[2]),"aria-hidden":"true"}),(0,N.jsx)("div",{className:`sticky-layer sticky-layer--${d[1].color} sticky-layer--near`,style:s(d[1]),"aria-hidden":"true"}),(0,N.jsxs)("section",{className:`sticky-note sticky-note--${d[0].color}${l?" sticky-note--leaving":""}`,style:s(d[0]),children:[(0,N.jsxs)("header",{className:"sticky-note__head",children:[(0,N.jsxs)("span",{className:"question-count","aria-label":`\u5168${r}\u554F\u4E2D${t+1}\u554F\u76EE`,children:[t+1," / ",r]}),(0,N.jsx)("h1",{children:e.GAME_TITLE||"\u30B5\u30C3\u30AB\u30FC\u30AF\u30A4\u30BA"})]}),v&&T&&(0,N.jsx)("p",{className:"question-copy",children:T}),(0,N.jsxs)("section",{className:`question-card${c?" question-card--intro":""}`,children:[(0,N.jsx)("div",{className:"flag-stage",children:v?(0,N.jsx)("div",{className:"question-visual",role:"img","aria-label":n.visualLabel||n.answer,children:v}):(0,N.jsx)("p",{className:"question-copy",children:T})}),(0,N.jsx)("div",{className:`feedback feedback--${y&&!u?"correct":"incorrect"}`,children:l&&(u?(0,N.jsxs)(N.Fragment,{children:[(0,N.jsx)("span",{"aria-hidden":"true",children:"\u2715"})," \u6642\u9593\u5207\u308C\u30FB ",e.MSG_INCORRECT," ",n.answer]}):y?(0,N.jsxs)(N.Fragment,{children:[(0,N.jsx)("span",{"aria-hidden":"true",children:"\u2713"})," ",e.MSG_CORRECT]}):(0,N.jsxs)(N.Fragment,{children:[(0,N.jsx)("span",{"aria-hidden":"true",children:"\u2715"})," ",e.MSG_INCORRECT," ",n.answer]}))})]}),(0,N.jsx)("section",{className:"choices","aria-label":"\u9078\u629E\u80A2",children:n.displayChoices.map(f=>(0,N.jsx)(Fp,{choice:f,question:n,selectedAnswer:i,locked:l,onSelect:g,demo:h,demoTarget:h&&f===p},f))})]},n.id)]})]})}function jp({config:e,score:n,totalQuestions:t,onPlayAgain:r}){(0,L.useEffect)(()=>{var i;(i=window.FootballConfetti)==null||i.show(n,t)},[n,t]);let o=window.QuizCore.getEvaluation(n,t,{perfect:e.EVAL_PERFECT||"\u5B8C\u74A7\uFF01",great:e.EVAL_GREAT||"\u304A\u898B\u4E8B\uFF01",good:e.EVAL_GOOD||"\u60DC\u3057\u3044\uFF01",low:e.EVAL_LOW});return(0,N.jsx)("main",{className:"result-screen",children:(0,N.jsxs)("section",{className:"result-card",children:[(0,N.jsx)("div",{className:"result-kicker",children:e.RESULT_KICKER||"\u7D50\u679C"}),(0,N.jsx)("h1",{style:{fontSize:"clamp(22px,7.4vw,32px)",lineHeight:1.22,textWrap:"balance"},children:o==="\u3055\u3059\u304C\u3001\u30B5\u30C3\u30AB\u30FC\u535A\u58EB\uFF01"?(0,N.jsxs)(N.Fragment,{children:["\u3055\u3059\u304C\u3001",(0,N.jsx)("br",{}),"\u30B5\u30C3\u30AB\u30FC\u535A\u58EB\uFF01"]}):o}),(0,N.jsxs)("div",{className:"result-score",children:[n,(0,N.jsxs)("span",{children:[" / ",t]})]}),(0,N.jsx)("button",{type:"button",className:"play-again",onClick:r,children:e.BTN_PLAY_AGAIN||"\u3082\u3046\u4E00\u5EA6"})]})})}function Up(){var aa;let[e,n]=(0,L.useState)(()=>window.FootballHost.getState()),t=e.started&&e.active&&e.visible,[r,o]=(0,L.useState)(null),[i,l]=(0,L.useState)([]),[a,u]=(0,L.useState)(0),[c,g]=(0,L.useState)(0),[h,p]=(0,L.useState)(null),[m,y]=(0,L.useState)(!1),[v,T]=(0,L.useState)("loading"),[d,s]=(0,L.useState)(10),[f,w]=(0,L.useState)(!1),[k,C]=(0,L.useState)(!1),S=(0,L.useRef)([]),E=(0,L.useRef)(null),R=(0,L.useRef)(null),z=(0,L.useRef)(!1),I=(0,L.useCallback)(()=>{E.current&&window.clearTimeout(E.current),R.current&&window.clearInterval(R.current),E.current=null,R.current=null},[]),en=(0,L.useCallback)($=>{I();let Z=Dp(S.current,$);S.current=Z.map(ke=>ke.id),l(Z),u(0),g(0),p(null),z.current=!1,y(!1),s(Number($.QUESTION_TIME_SECONDS)||10),w(!1),C(!1),T("playing")},[I]);(0,L.useEffect)(()=>window.FootballHost.subscribe(n),[]),(0,L.useEffect)(()=>{let $=!0;return Mp().then(Z=>{var ua;if(!$)return;let ke=window.QuizCore.mergeTemplateConfig(Op,(ua=window.QUIZ_PACK)==null?void 0:ua.config,Z),Ao=Ip(ke);Object.entries(Ao).forEach(([Zc,Jc])=>{document.documentElement.style.setProperty(Zc,Jc)}),o(ke),en(ke)}),()=>{var Z,ke;$=!1,I(),(ke=(Z=window.FootballConfetti)==null?void 0:Z.clear)==null||ke.call(Z)}},[I,en]),(0,L.useEffect)(()=>{r&&window.FootballHost.ready()},[r]),(0,L.useEffect)(()=>{var $,Z;t||(I(),(Z=($=window.FootballConfetti)==null?void 0:$.clear)==null||Z.call($),(En==null?void 0:En.state)==="running"&&En.suspend().catch(()=>{}))},[t,I]);let Vn=i.length||Number(r==null?void 0:r.ROUND_QUESTIONS)||10,Fo=((aa=window.QuizCore)==null?void 0:aa.getQuizTimingState({hasStarted:k,screen:v,locked:m}))||{timerRunning:!1,showStartHint:!k&&v==="playing"},ia=(0,L.useCallback)(()=>{if(a>=i.length-1){T("result"),Do("complete");return}u($=>$+1),p(null),z.current=!1,y(!1),s(Number(r.QUESTION_TIME_SECONDS)||10),w(!1)},[r,a,i.length]),Gc=(0,L.useCallback)($=>{if(!t||z.current||m||v!=="playing"||d<=0)return;C(!0),R.current&&window.clearInterval(R.current);let Z=i[a],ke=$===Z.answer;z.current=!0,y(!0),p($),w(!1),ke&&g(Ao=>Ao+1),oa(ke?"notification_success":"notification_error"),Do(ke?"correct":"incorrect")},[t,m,a,i,v,d]);(0,L.useEffect)(()=>{if(!(!t||!r||!Fo.timerRunning))return R.current&&window.clearInterval(R.current),R.current=window.setInterval(()=>{s($=>window.QuizCore.tickQuestionTimer($).secondsLeft)},1e3),()=>{R.current&&window.clearInterval(R.current)}},[t,r,a,Fo.timerRunning]),(0,L.useEffect)(()=>{!t||!r||!k||v!=="playing"||m||d!==0||z.current||(z.current=!0,R.current&&window.clearInterval(R.current),y(!0),p(null),w(!0),oa("notification_error"),Do("incorrect"))},[t,r,k,m,v,d]),(0,L.useEffect)(()=>{if(!(!t||!m||v!=="playing"))return E.current=window.setTimeout(ia,Number(r.FEEDBACK_DELAY_MS)||1100),()=>window.clearTimeout(E.current)},[t,m,v,ia,r]);let Xc=(0,L.useCallback)(()=>{var $,Z;oa("light"),Do("tap"),(Z=($=window.FootballConfetti)==null?void 0:$.clear)==null||Z.call($),en(r)},[r,en]);if(!r||v==="loading")return(0,N.jsx)("div",{className:"loading",children:"\u8AAD\u307F\u8FBC\u307F\u4E2D\u2026"});if(v==="result")return(0,N.jsx)(jp,{config:r,score:c,totalQuestions:Vn,onPlayAgain:Xc});let la=i[a];return la?(0,N.jsx)(Ap,{config:r,question:la,questionIndex:a,totalQuestions:Vn,score:c,selectedAnswer:h,locked:m,secondsLeft:d,timedOut:f,showStartHint:Fo.showStartHint,onSelect:Gc}):(0,N.jsx)("div",{className:"loading",children:"\u8AAD\u307F\u8FBC\u307F\u4E2D\u2026"})}function Vp(){return(0,N.jsxs)(N.Fragment,{children:[(0,N.jsx)("style",{children:Rp}),(0,N.jsx)(Up,{})]})}(0,qc.createRoot)(document.getElementById("root")).render((0,N.jsx)(Vp,{}));{let e=document.createElement("style");e.textContent='@font-face{font-family:FloraJP;src:url("./assets/flora-jp.woff");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}body,button,input,textarea,select,h1,h2,h3{font-family:FloraJP,system-ui,sans-serif}html[lang=ja]{line-break:strict}',document.head.appendChild(e)}document.documentElement.lang="ja"});Bp();})();
