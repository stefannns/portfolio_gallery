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

(()=>{var ef=Object.create;var su=Object.defineProperty;var nf=Object.getOwnPropertyDescriptor;var tf=Object.getOwnPropertyNames;var rf=Object.getPrototypeOf,of=Object.prototype.hasOwnProperty;var Fe=(e,n)=>()=>(n||e((n={exports:{}}).exports,n),n.exports);var lf=(e,n,t,r)=>{if(n&&typeof n=="object"||typeof n=="function")for(let i of tf(n))!of.call(e,i)&&i!==t&&su(e,i,{get:()=>n[i],enumerable:!(r=nf(n,i))||r.enumerable});return e};var ar=(e,n,t)=>(t=e!=null?ef(rf(e)):{},lf(n||!e||!e.__esModule?su(t,"default",{value:e,enumerable:!0}):t,e));var ku=Fe(R=>{"use strict";var gt=Symbol.for("react.element"),uf=Symbol.for("react.portal"),af=Symbol.for("react.fragment"),sf=Symbol.for("react.strict_mode"),cf=Symbol.for("react.profiler"),ff=Symbol.for("react.provider"),df=Symbol.for("react.context"),pf=Symbol.for("react.forward_ref"),mf=Symbol.for("react.suspense"),hf=Symbol.for("react.memo"),gf=Symbol.for("react.lazy"),cu=Symbol.iterator;function vf(e){return e===null||typeof e!="object"?null:(e=cu&&e[cu]||e["@@iterator"],typeof e=="function"?e:null)}var pu={isMounted:function(){return!1},enqueueForceUpdate:function(){},enqueueReplaceState:function(){},enqueueSetState:function(){}},mu=Object.assign,hu={};function Un(e,n,t){this.props=e,this.context=n,this.refs=hu,this.updater=t||pu}Un.prototype.isReactComponent={};Un.prototype.setState=function(e,n){if(typeof e!="object"&&typeof e!="function"&&e!=null)throw Error("setState(...): takes an object of state variables to update or a function which returns an object of state variables.");this.updater.enqueueSetState(this,e,n,"setState")};Un.prototype.forceUpdate=function(e){this.updater.enqueueForceUpdate(this,e,"forceUpdate")};function gu(){}gu.prototype=Un.prototype;function Fi(e,n,t){this.props=e,this.context=n,this.refs=hu,this.updater=t||pu}var ji=Fi.prototype=new gu;ji.constructor=Fi;mu(ji,Un.prototype);ji.isPureReactComponent=!0;var fu=Array.isArray,vu=Object.prototype.hasOwnProperty,Ui={current:null},yu={key:!0,ref:!0,__self:!0,__source:!0};function xu(e,n,t){var r,i={},o=null,l=null;if(n!=null)for(r in n.ref!==void 0&&(l=n.ref),n.key!==void 0&&(o=""+n.key),n)vu.call(n,r)&&!yu.hasOwnProperty(r)&&(i[r]=n[r]);var u=arguments.length-2;if(u===1)i.children=t;else if(1<u){for(var a=Array(u),c=0;c<u;c++)a[c]=arguments[c+2];i.children=a}if(e&&e.defaultProps)for(r in u=e.defaultProps,u)i[r]===void 0&&(i[r]=u[r]);return{$$typeof:gt,type:e,key:o,ref:l,props:i,_owner:Ui.current}}function yf(e,n){return{$$typeof:gt,type:e.type,key:n,ref:e.ref,props:e.props,_owner:e._owner}}function Vi(e){return typeof e=="object"&&e!==null&&e.$$typeof===gt}function xf(e){var n={"=":"=0",":":"=2"};return"$"+e.replace(/[=:]/g,function(t){return n[t]})}var du=/\/+/g;function Ai(e,n){return typeof e=="object"&&e!==null&&e.key!=null?xf(""+e.key):n.toString(36)}function cr(e,n,t,r,i){var o=typeof e;(o==="undefined"||o==="boolean")&&(e=null);var l=!1;if(e===null)l=!0;else switch(o){case"string":case"number":l=!0;break;case"object":switch(e.$$typeof){case gt:case uf:l=!0}}if(l)return l=e,i=i(l),e=r===""?"."+Ai(l,0):r,fu(i)?(t="",e!=null&&(t=e.replace(du,"$&/")+"/"),cr(i,n,t,"",function(c){return c})):i!=null&&(Vi(i)&&(i=yf(i,t+(!i.key||l&&l.key===i.key?"":(""+i.key).replace(du,"$&/")+"/")+e)),n.push(i)),1;if(l=0,r=r===""?".":r+":",fu(e))for(var u=0;u<e.length;u++){o=e[u];var a=r+Ai(o,u);l+=cr(o,n,t,a,i)}else if(a=vf(e),typeof a=="function")for(e=a.call(e),u=0;!(o=e.next()).done;)o=o.value,a=r+Ai(o,u++),l+=cr(o,n,t,a,i);else if(o==="object")throw n=String(e),Error("Objects are not valid as a React child (found: "+(n==="[object Object]"?"object with keys {"+Object.keys(e).join(", ")+"}":n)+"). If you meant to render a collection of children, use an array instead.");return l}function sr(e,n,t){if(e==null)return e;var r=[],i=0;return cr(e,r,"","",function(o){return n.call(t,o,i++)}),r}function wf(e){if(e._status===-1){var n=e._result;n=n(),n.then(function(t){(e._status===0||e._status===-1)&&(e._status=1,e._result=t)},function(t){(e._status===0||e._status===-1)&&(e._status=2,e._result=t)}),e._status===-1&&(e._status=0,e._result=n)}if(e._status===1)return e._result.default;throw e._result}var oe={current:null},fr={transition:null},kf={ReactCurrentDispatcher:oe,ReactCurrentBatchConfig:fr,ReactCurrentOwner:Ui};function wu(){throw Error("act(...) is not supported in production builds of React.")}R.Children={map:sr,forEach:function(e,n,t){sr(e,function(){n.apply(this,arguments)},t)},count:function(e){var n=0;return sr(e,function(){n++}),n},toArray:function(e){return sr(e,function(n){return n})||[]},only:function(e){if(!Vi(e))throw Error("React.Children.only expected to receive a single React element child.");return e}};R.Component=Un;R.Fragment=af;R.Profiler=cf;R.PureComponent=Fi;R.StrictMode=sf;R.Suspense=mf;R.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=kf;R.act=wu;R.cloneElement=function(e,n,t){if(e==null)throw Error("React.cloneElement(...): The argument must be a React element, but you passed "+e+".");var r=mu({},e.props),i=e.key,o=e.ref,l=e._owner;if(n!=null){if(n.ref!==void 0&&(o=n.ref,l=Ui.current),n.key!==void 0&&(i=""+n.key),e.type&&e.type.defaultProps)var u=e.type.defaultProps;for(a in n)vu.call(n,a)&&!yu.hasOwnProperty(a)&&(r[a]=n[a]===void 0&&u!==void 0?u[a]:n[a])}var a=arguments.length-2;if(a===1)r.children=t;else if(1<a){u=Array(a);for(var c=0;c<a;c++)u[c]=arguments[c+2];r.children=u}return{$$typeof:gt,type:e.type,key:i,ref:o,props:r,_owner:l}};R.createContext=function(e){return e={$$typeof:df,_currentValue:e,_currentValue2:e,_threadCount:0,Provider:null,Consumer:null,_defaultValue:null,_globalName:null},e.Provider={$$typeof:ff,_context:e},e.Consumer=e};R.createElement=xu;R.createFactory=function(e){var n=xu.bind(null,e);return n.type=e,n};R.createRef=function(){return{current:null}};R.forwardRef=function(e){return{$$typeof:pf,render:e}};R.isValidElement=Vi;R.lazy=function(e){return{$$typeof:gf,_payload:{_status:-1,_result:e},_init:wf}};R.memo=function(e,n){return{$$typeof:hf,type:e,compare:n===void 0?null:n}};R.startTransition=function(e){var n=fr.transition;fr.transition={};try{e()}finally{fr.transition=n}};R.unstable_act=wu;R.useCallback=function(e,n){return oe.current.useCallback(e,n)};R.useContext=function(e){return oe.current.useContext(e)};R.useDebugValue=function(){};R.useDeferredValue=function(e){return oe.current.useDeferredValue(e)};R.useEffect=function(e,n){return oe.current.useEffect(e,n)};R.useId=function(){return oe.current.useId()};R.useImperativeHandle=function(e,n,t){return oe.current.useImperativeHandle(e,n,t)};R.useInsertionEffect=function(e,n){return oe.current.useInsertionEffect(e,n)};R.useLayoutEffect=function(e,n){return oe.current.useLayoutEffect(e,n)};R.useMemo=function(e,n){return oe.current.useMemo(e,n)};R.useReducer=function(e,n,t){return oe.current.useReducer(e,n,t)};R.useRef=function(e){return oe.current.useRef(e)};R.useState=function(e){return oe.current.useState(e)};R.useSyncExternalStore=function(e,n,t){return oe.current.useSyncExternalStore(e,n,t)};R.useTransition=function(){return oe.current.useTransition()};R.version="18.3.1"});var dr=Fe((Yp,Su)=>{"use strict";Su.exports=ku()});var Lu=Fe(I=>{"use strict";function Hi(e,n){var t=e.length;e.push(n);e:for(;0<t;){var r=t-1>>>1,i=e[r];if(0<pr(i,n))e[r]=n,e[t]=i,t=r;else break e}}function Re(e){return e.length===0?null:e[0]}function hr(e){if(e.length===0)return null;var n=e[0],t=e.pop();if(t!==n){e[0]=t;e:for(var r=0,i=e.length,o=i>>>1;r<o;){var l=2*(r+1)-1,u=e[l],a=l+1,c=e[a];if(0>pr(u,t))a<i&&0>pr(c,u)?(e[r]=c,e[a]=t,r=a):(e[r]=u,e[l]=t,r=l);else if(a<i&&0>pr(c,t))e[r]=c,e[a]=t,r=a;else break e}}return n}function pr(e,n){var t=e.sortIndex-n.sortIndex;return t!==0?t:e.id-n.id}typeof performance=="object"&&typeof performance.now=="function"?(Cu=performance,I.unstable_now=function(){return Cu.now()}):(Qi=Date,Eu=Qi.now(),I.unstable_now=function(){return Qi.now()-Eu});var Cu,Qi,Eu,je=[],nn=[],Sf=1,Se=null,ee=3,gr=!1,En=!1,yt=!1,zu=typeof setTimeout=="function"?setTimeout:null,Tu=typeof clearTimeout=="function"?clearTimeout:null,_u=typeof setImmediate<"u"?setImmediate:null;typeof navigator<"u"&&navigator.scheduling!==void 0&&navigator.scheduling.isInputPending!==void 0&&navigator.scheduling.isInputPending.bind(navigator.scheduling);function Wi(e){for(var n=Re(nn);n!==null;){if(n.callback===null)hr(nn);else if(n.startTime<=e)hr(nn),n.sortIndex=n.expirationTime,Hi(je,n);else break;n=Re(nn)}}function qi(e){if(yt=!1,Wi(e),!En)if(Re(je)!==null)En=!0,Ki(Yi);else{var n=Re(nn);n!==null&&Gi(qi,n.startTime-e)}}function Yi(e,n){En=!1,yt&&(yt=!1,Tu(xt),xt=-1),gr=!0;var t=ee;try{for(Wi(n),Se=Re(je);Se!==null&&(!(Se.expirationTime>n)||e&&!Pu());){var r=Se.callback;if(typeof r=="function"){Se.callback=null,ee=Se.priorityLevel;var i=r(Se.expirationTime<=n);n=I.unstable_now(),typeof i=="function"?Se.callback=i:Se===Re(je)&&hr(je),Wi(n)}else hr(je);Se=Re(je)}if(Se!==null)var o=!0;else{var l=Re(nn);l!==null&&Gi(qi,l.startTime-n),o=!1}return o}finally{Se=null,ee=t,gr=!1}}var vr=!1,mr=null,xt=-1,Ru=5,Ou=-1;function Pu(){return!(I.unstable_now()-Ou<Ru)}function Bi(){if(mr!==null){var e=I.unstable_now();Ou=e;var n=!0;try{n=mr(!0,e)}finally{n?vt():(vr=!1,mr=null)}}else vr=!1}var vt;typeof _u=="function"?vt=function(){_u(Bi)}:typeof MessageChannel<"u"?($i=new MessageChannel,Nu=$i.port2,$i.port1.onmessage=Bi,vt=function(){Nu.postMessage(null)}):vt=function(){zu(Bi,0)};var $i,Nu;function Ki(e){mr=e,vr||(vr=!0,vt())}function Gi(e,n){xt=zu(function(){e(I.unstable_now())},n)}I.unstable_IdlePriority=5;I.unstable_ImmediatePriority=1;I.unstable_LowPriority=4;I.unstable_NormalPriority=3;I.unstable_Profiling=null;I.unstable_UserBlockingPriority=2;I.unstable_cancelCallback=function(e){e.callback=null};I.unstable_continueExecution=function(){En||gr||(En=!0,Ki(Yi))};I.unstable_forceFrameRate=function(e){0>e||125<e?console.error("forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported"):Ru=0<e?Math.floor(1e3/e):5};I.unstable_getCurrentPriorityLevel=function(){return ee};I.unstable_getFirstCallbackNode=function(){return Re(je)};I.unstable_next=function(e){switch(ee){case 1:case 2:case 3:var n=3;break;default:n=ee}var t=ee;ee=n;try{return e()}finally{ee=t}};I.unstable_pauseExecution=function(){};I.unstable_requestPaint=function(){};I.unstable_runWithPriority=function(e,n){switch(e){case 1:case 2:case 3:case 4:case 5:break;default:e=3}var t=ee;ee=e;try{return n()}finally{ee=t}};I.unstable_scheduleCallback=function(e,n,t){var r=I.unstable_now();switch(typeof t=="object"&&t!==null?(t=t.delay,t=typeof t=="number"&&0<t?r+t:r):t=r,e){case 1:var i=-1;break;case 2:i=250;break;case 5:i=1073741823;break;case 4:i=1e4;break;default:i=5e3}return i=t+i,e={id:Sf++,callback:n,priorityLevel:e,startTime:t,expirationTime:i,sortIndex:-1},t>r?(e.sortIndex=t,Hi(nn,e),Re(je)===null&&e===Re(nn)&&(yt?(Tu(xt),xt=-1):yt=!0,Gi(qi,t-r))):(e.sortIndex=i,Hi(je,e),En||gr||(En=!0,Ki(Yi))),e};I.unstable_shouldYield=Pu;I.unstable_wrapCallback=function(e){var n=ee;return function(){var t=ee;ee=n;try{return e.apply(this,arguments)}finally{ee=t}}}});var Iu=Fe((Gp,Mu)=>{"use strict";Mu.exports=Lu()});var jc=Fe(we=>{"use strict";var Cf=dr(),ye=Iu();function w(e){for(var n="https://reactjs.org/docs/error-decoder.html?invariant="+e,t=1;t<arguments.length;t++)n+="&args[]="+encodeURIComponent(arguments[t]);return"Minified React error #"+e+"; visit "+n+" for the full message or use the non-minified dev environment for full errors and additional helpful warnings."}var Qa=new Set,Qt={};function Fn(e,n){lt(e,n),lt(e+"Capture",n)}function lt(e,n){for(Qt[e]=n,e=0;e<n.length;e++)Qa.add(n[e])}var Ge=!(typeof window>"u"||typeof window.document>"u"||typeof window.document.createElement>"u"),xo=Object.prototype.hasOwnProperty,Ef=/^[:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD][:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\-.0-9\u00B7\u0300-\u036F\u203F-\u2040]*$/,Du={},Au={};function _f(e){return xo.call(Au,e)?!0:xo.call(Du,e)?!1:Ef.test(e)?Au[e]=!0:(Du[e]=!0,!1)}function Nf(e,n,t,r){if(t!==null&&t.type===0)return!1;switch(typeof n){case"function":case"symbol":return!0;case"boolean":return r?!1:t!==null?!t.acceptsBooleans:(e=e.toLowerCase().slice(0,5),e!=="data-"&&e!=="aria-");default:return!1}}function zf(e,n,t,r){if(n===null||typeof n>"u"||Nf(e,n,t,r))return!0;if(r)return!1;if(t!==null)switch(t.type){case 3:return!n;case 4:return n===!1;case 5:return isNaN(n);case 6:return isNaN(n)||1>n}return!1}function ae(e,n,t,r,i,o,l){this.acceptsBooleans=n===2||n===3||n===4,this.attributeName=r,this.attributeNamespace=i,this.mustUseProperty=t,this.propertyName=e,this.type=n,this.sanitizeURL=o,this.removeEmptyString=l}var b={};"children dangerouslySetInnerHTML defaultValue defaultChecked innerHTML suppressContentEditableWarning suppressHydrationWarning style".split(" ").forEach(function(e){b[e]=new ae(e,0,!1,e,null,!1,!1)});[["acceptCharset","accept-charset"],["className","class"],["htmlFor","for"],["httpEquiv","http-equiv"]].forEach(function(e){var n=e[0];b[n]=new ae(n,1,!1,e[1],null,!1,!1)});["contentEditable","draggable","spellCheck","value"].forEach(function(e){b[e]=new ae(e,2,!1,e.toLowerCase(),null,!1,!1)});["autoReverse","externalResourcesRequired","focusable","preserveAlpha"].forEach(function(e){b[e]=new ae(e,2,!1,e,null,!1,!1)});"allowFullScreen async autoFocus autoPlay controls default defer disabled disablePictureInPicture disableRemotePlayback formNoValidate hidden loop noModule noValidate open playsInline readOnly required reversed scoped seamless itemScope".split(" ").forEach(function(e){b[e]=new ae(e,3,!1,e.toLowerCase(),null,!1,!1)});["checked","multiple","muted","selected"].forEach(function(e){b[e]=new ae(e,3,!0,e,null,!1,!1)});["capture","download"].forEach(function(e){b[e]=new ae(e,4,!1,e,null,!1,!1)});["cols","rows","size","span"].forEach(function(e){b[e]=new ae(e,6,!1,e,null,!1,!1)});["rowSpan","start"].forEach(function(e){b[e]=new ae(e,5,!1,e.toLowerCase(),null,!1,!1)});var fl=/[\-:]([a-z])/g;function dl(e){return e[1].toUpperCase()}"accent-height alignment-baseline arabic-form baseline-shift cap-height clip-path clip-rule color-interpolation color-interpolation-filters color-profile color-rendering dominant-baseline enable-background fill-opacity fill-rule flood-color flood-opacity font-family font-size font-size-adjust font-stretch font-style font-variant font-weight glyph-name glyph-orientation-horizontal glyph-orientation-vertical horiz-adv-x horiz-origin-x image-rendering letter-spacing lighting-color marker-end marker-mid marker-start overline-position overline-thickness paint-order panose-1 pointer-events rendering-intent shape-rendering stop-color stop-opacity strikethrough-position strikethrough-thickness stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width text-anchor text-decoration text-rendering underline-position underline-thickness unicode-bidi unicode-range units-per-em v-alphabetic v-hanging v-ideographic v-mathematical vector-effect vert-adv-y vert-origin-x vert-origin-y word-spacing writing-mode xmlns:xlink x-height".split(" ").forEach(function(e){var n=e.replace(fl,dl);b[n]=new ae(n,1,!1,e,null,!1,!1)});"xlink:actuate xlink:arcrole xlink:role xlink:show xlink:title xlink:type".split(" ").forEach(function(e){var n=e.replace(fl,dl);b[n]=new ae(n,1,!1,e,"http://www.w3.org/1999/xlink",!1,!1)});["xml:base","xml:lang","xml:space"].forEach(function(e){var n=e.replace(fl,dl);b[n]=new ae(n,1,!1,e,"http://www.w3.org/XML/1998/namespace",!1,!1)});["tabIndex","crossOrigin"].forEach(function(e){b[e]=new ae(e,1,!1,e.toLowerCase(),null,!1,!1)});b.xlinkHref=new ae("xlinkHref",1,!1,"xlink:href","http://www.w3.org/1999/xlink",!0,!1);["src","href","action","formAction"].forEach(function(e){b[e]=new ae(e,1,!1,e.toLowerCase(),null,!0,!0)});function pl(e,n,t,r){var i=b.hasOwnProperty(n)?b[n]:null;(i!==null?i.type!==0:r||!(2<n.length)||n[0]!=="o"&&n[0]!=="O"||n[1]!=="n"&&n[1]!=="N")&&(zf(n,t,i,r)&&(t=null),r||i===null?_f(n)&&(t===null?e.removeAttribute(n):e.setAttribute(n,""+t)):i.mustUseProperty?e[i.propertyName]=t===null?i.type===3?!1:"":t:(n=i.attributeName,r=i.attributeNamespace,t===null?e.removeAttribute(n):(i=i.type,t=i===3||i===4&&t===!0?"":""+t,r?e.setAttributeNS(r,n,t):e.setAttribute(n,t))))}var be=Cf.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED,yr=Symbol.for("react.element"),Bn=Symbol.for("react.portal"),$n=Symbol.for("react.fragment"),ml=Symbol.for("react.strict_mode"),wo=Symbol.for("react.profiler"),Ba=Symbol.for("react.provider"),$a=Symbol.for("react.context"),hl=Symbol.for("react.forward_ref"),ko=Symbol.for("react.suspense"),So=Symbol.for("react.suspense_list"),gl=Symbol.for("react.memo"),rn=Symbol.for("react.lazy");Symbol.for("react.scope");Symbol.for("react.debug_trace_mode");var Ha=Symbol.for("react.offscreen");Symbol.for("react.legacy_hidden");Symbol.for("react.cache");Symbol.for("react.tracing_marker");var Fu=Symbol.iterator;function wt(e){return e===null||typeof e!="object"?null:(e=Fu&&e[Fu]||e["@@iterator"],typeof e=="function"?e:null)}var B=Object.assign,Xi;function Tt(e){if(Xi===void 0)try{throw Error()}catch(t){var n=t.stack.trim().match(/\n( *(at )?)/);Xi=n&&n[1]||""}return`
`+Xi+e}var Zi=!1;function Ji(e,n){if(!e||Zi)return"";Zi=!0;var t=Error.prepareStackTrace;Error.prepareStackTrace=void 0;try{if(n)if(n=function(){throw Error()},Object.defineProperty(n.prototype,"props",{set:function(){throw Error()}}),typeof Reflect=="object"&&Reflect.construct){try{Reflect.construct(n,[])}catch(c){var r=c}Reflect.construct(e,[],n)}else{try{n.call()}catch(c){r=c}e.call(n.prototype)}else{try{throw Error()}catch(c){r=c}e()}}catch(c){if(c&&r&&typeof c.stack=="string"){for(var i=c.stack.split(`
`),o=r.stack.split(`
`),l=i.length-1,u=o.length-1;1<=l&&0<=u&&i[l]!==o[u];)u--;for(;1<=l&&0<=u;l--,u--)if(i[l]!==o[u]){if(l!==1||u!==1)do if(l--,u--,0>u||i[l]!==o[u]){var a=`
`+i[l].replace(" at new "," at ");return e.displayName&&a.includes("<anonymous>")&&(a=a.replace("<anonymous>",e.displayName)),a}while(1<=l&&0<=u);break}}}finally{Zi=!1,Error.prepareStackTrace=t}return(e=e?e.displayName||e.name:"")?Tt(e):""}function Tf(e){switch(e.tag){case 5:return Tt(e.type);case 16:return Tt("Lazy");case 13:return Tt("Suspense");case 19:return Tt("SuspenseList");case 0:case 2:case 15:return e=Ji(e.type,!1),e;case 11:return e=Ji(e.type.render,!1),e;case 1:return e=Ji(e.type,!0),e;default:return""}}function Co(e){if(e==null)return null;if(typeof e=="function")return e.displayName||e.name||null;if(typeof e=="string")return e;switch(e){case $n:return"Fragment";case Bn:return"Portal";case wo:return"Profiler";case ml:return"StrictMode";case ko:return"Suspense";case So:return"SuspenseList"}if(typeof e=="object")switch(e.$$typeof){case $a:return(e.displayName||"Context")+".Consumer";case Ba:return(e._context.displayName||"Context")+".Provider";case hl:var n=e.render;return e=e.displayName,e||(e=n.displayName||n.name||"",e=e!==""?"ForwardRef("+e+")":"ForwardRef"),e;case gl:return n=e.displayName||null,n!==null?n:Co(e.type)||"Memo";case rn:n=e._payload,e=e._init;try{return Co(e(n))}catch{}}return null}function Rf(e){var n=e.type;switch(e.tag){case 24:return"Cache";case 9:return(n.displayName||"Context")+".Consumer";case 10:return(n._context.displayName||"Context")+".Provider";case 18:return"DehydratedFragment";case 11:return e=n.render,e=e.displayName||e.name||"",n.displayName||(e!==""?"ForwardRef("+e+")":"ForwardRef");case 7:return"Fragment";case 5:return n;case 4:return"Portal";case 3:return"Root";case 6:return"Text";case 16:return Co(n);case 8:return n===ml?"StrictMode":"Mode";case 22:return"Offscreen";case 12:return"Profiler";case 21:return"Scope";case 13:return"Suspense";case 19:return"SuspenseList";case 25:return"TracingMarker";case 1:case 0:case 17:case 2:case 14:case 15:if(typeof n=="function")return n.displayName||n.name||null;if(typeof n=="string")return n}return null}function yn(e){switch(typeof e){case"boolean":case"number":case"string":case"undefined":return e;case"object":return e;default:return""}}function Wa(e){var n=e.type;return(e=e.nodeName)&&e.toLowerCase()==="input"&&(n==="checkbox"||n==="radio")}function Of(e){var n=Wa(e)?"checked":"value",t=Object.getOwnPropertyDescriptor(e.constructor.prototype,n),r=""+e[n];if(!e.hasOwnProperty(n)&&typeof t<"u"&&typeof t.get=="function"&&typeof t.set=="function"){var i=t.get,o=t.set;return Object.defineProperty(e,n,{configurable:!0,get:function(){return i.call(this)},set:function(l){r=""+l,o.call(this,l)}}),Object.defineProperty(e,n,{enumerable:t.enumerable}),{getValue:function(){return r},setValue:function(l){r=""+l},stopTracking:function(){e._valueTracker=null,delete e[n]}}}}function xr(e){e._valueTracker||(e._valueTracker=Of(e))}function qa(e){if(!e)return!1;var n=e._valueTracker;if(!n)return!0;var t=n.getValue(),r="";return e&&(r=Wa(e)?e.checked?"true":"false":e.value),e=r,e!==t?(n.setValue(e),!0):!1}function Yr(e){if(e=e||(typeof document<"u"?document:void 0),typeof e>"u")return null;try{return e.activeElement||e.body}catch{return e.body}}function Eo(e,n){var t=n.checked;return B({},n,{defaultChecked:void 0,defaultValue:void 0,value:void 0,checked:t??e._wrapperState.initialChecked})}function ju(e,n){var t=n.defaultValue==null?"":n.defaultValue,r=n.checked!=null?n.checked:n.defaultChecked;t=yn(n.value!=null?n.value:t),e._wrapperState={initialChecked:r,initialValue:t,controlled:n.type==="checkbox"||n.type==="radio"?n.checked!=null:n.value!=null}}function Ya(e,n){n=n.checked,n!=null&&pl(e,"checked",n,!1)}function _o(e,n){Ya(e,n);var t=yn(n.value),r=n.type;if(t!=null)r==="number"?(t===0&&e.value===""||e.value!=t)&&(e.value=""+t):e.value!==""+t&&(e.value=""+t);else if(r==="submit"||r==="reset"){e.removeAttribute("value");return}n.hasOwnProperty("value")?No(e,n.type,t):n.hasOwnProperty("defaultValue")&&No(e,n.type,yn(n.defaultValue)),n.checked==null&&n.defaultChecked!=null&&(e.defaultChecked=!!n.defaultChecked)}function Uu(e,n,t){if(n.hasOwnProperty("value")||n.hasOwnProperty("defaultValue")){var r=n.type;if(!(r!=="submit"&&r!=="reset"||n.value!==void 0&&n.value!==null))return;n=""+e._wrapperState.initialValue,t||n===e.value||(e.value=n),e.defaultValue=n}t=e.name,t!==""&&(e.name=""),e.defaultChecked=!!e._wrapperState.initialChecked,t!==""&&(e.name=t)}function No(e,n,t){(n!=="number"||Yr(e.ownerDocument)!==e)&&(t==null?e.defaultValue=""+e._wrapperState.initialValue:e.defaultValue!==""+t&&(e.defaultValue=""+t))}var Rt=Array.isArray;function et(e,n,t,r){if(e=e.options,n){n={};for(var i=0;i<t.length;i++)n["$"+t[i]]=!0;for(t=0;t<e.length;t++)i=n.hasOwnProperty("$"+e[t].value),e[t].selected!==i&&(e[t].selected=i),i&&r&&(e[t].defaultSelected=!0)}else{for(t=""+yn(t),n=null,i=0;i<e.length;i++){if(e[i].value===t){e[i].selected=!0,r&&(e[i].defaultSelected=!0);return}n!==null||e[i].disabled||(n=e[i])}n!==null&&(n.selected=!0)}}function zo(e,n){if(n.dangerouslySetInnerHTML!=null)throw Error(w(91));return B({},n,{value:void 0,defaultValue:void 0,children:""+e._wrapperState.initialValue})}function Vu(e,n){var t=n.value;if(t==null){if(t=n.children,n=n.defaultValue,t!=null){if(n!=null)throw Error(w(92));if(Rt(t)){if(1<t.length)throw Error(w(93));t=t[0]}n=t}n==null&&(n=""),t=n}e._wrapperState={initialValue:yn(t)}}function Ka(e,n){var t=yn(n.value),r=yn(n.defaultValue);t!=null&&(t=""+t,t!==e.value&&(e.value=t),n.defaultValue==null&&e.defaultValue!==t&&(e.defaultValue=t)),r!=null&&(e.defaultValue=""+r)}function Qu(e){var n=e.textContent;n===e._wrapperState.initialValue&&n!==""&&n!==null&&(e.value=n)}function Ga(e){switch(e){case"svg":return"http://www.w3.org/2000/svg";case"math":return"http://www.w3.org/1998/Math/MathML";default:return"http://www.w3.org/1999/xhtml"}}function To(e,n){return e==null||e==="http://www.w3.org/1999/xhtml"?Ga(n):e==="http://www.w3.org/2000/svg"&&n==="foreignObject"?"http://www.w3.org/1999/xhtml":e}var wr,Xa=function(e){return typeof MSApp<"u"&&MSApp.execUnsafeLocalFunction?function(n,t,r,i){MSApp.execUnsafeLocalFunction(function(){return e(n,t,r,i)})}:e}(function(e,n){if(e.namespaceURI!=="http://www.w3.org/2000/svg"||"innerHTML"in e)e.innerHTML=n;else{for(wr=wr||document.createElement("div"),wr.innerHTML="<svg>"+n.valueOf().toString()+"</svg>",n=wr.firstChild;e.firstChild;)e.removeChild(e.firstChild);for(;n.firstChild;)e.appendChild(n.firstChild)}});function Bt(e,n){if(n){var t=e.firstChild;if(t&&t===e.lastChild&&t.nodeType===3){t.nodeValue=n;return}}e.textContent=n}var Lt={animationIterationCount:!0,aspectRatio:!0,borderImageOutset:!0,borderImageSlice:!0,borderImageWidth:!0,boxFlex:!0,boxFlexGroup:!0,boxOrdinalGroup:!0,columnCount:!0,columns:!0,flex:!0,flexGrow:!0,flexPositive:!0,flexShrink:!0,flexNegative:!0,flexOrder:!0,gridArea:!0,gridRow:!0,gridRowEnd:!0,gridRowSpan:!0,gridRowStart:!0,gridColumn:!0,gridColumnEnd:!0,gridColumnSpan:!0,gridColumnStart:!0,fontWeight:!0,lineClamp:!0,lineHeight:!0,opacity:!0,order:!0,orphans:!0,tabSize:!0,widows:!0,zIndex:!0,zoom:!0,fillOpacity:!0,floodOpacity:!0,stopOpacity:!0,strokeDasharray:!0,strokeDashoffset:!0,strokeMiterlimit:!0,strokeOpacity:!0,strokeWidth:!0},Pf=["Webkit","ms","Moz","O"];Object.keys(Lt).forEach(function(e){Pf.forEach(function(n){n=n+e.charAt(0).toUpperCase()+e.substring(1),Lt[n]=Lt[e]})});function Za(e,n,t){return n==null||typeof n=="boolean"||n===""?"":t||typeof n!="number"||n===0||Lt.hasOwnProperty(e)&&Lt[e]?(""+n).trim():n+"px"}function Ja(e,n){e=e.style;for(var t in n)if(n.hasOwnProperty(t)){var r=t.indexOf("--")===0,i=Za(t,n[t],r);t==="float"&&(t="cssFloat"),r?e.setProperty(t,i):e[t]=i}}var Lf=B({menuitem:!0},{area:!0,base:!0,br:!0,col:!0,embed:!0,hr:!0,img:!0,input:!0,keygen:!0,link:!0,meta:!0,param:!0,source:!0,track:!0,wbr:!0});function Ro(e,n){if(n){if(Lf[e]&&(n.children!=null||n.dangerouslySetInnerHTML!=null))throw Error(w(137,e));if(n.dangerouslySetInnerHTML!=null){if(n.children!=null)throw Error(w(60));if(typeof n.dangerouslySetInnerHTML!="object"||!("__html"in n.dangerouslySetInnerHTML))throw Error(w(61))}if(n.style!=null&&typeof n.style!="object")throw Error(w(62))}}function Oo(e,n){if(e.indexOf("-")===-1)return typeof n.is=="string";switch(e){case"annotation-xml":case"color-profile":case"font-face":case"font-face-src":case"font-face-uri":case"font-face-format":case"font-face-name":case"missing-glyph":return!1;default:return!0}}var Po=null;function vl(e){return e=e.target||e.srcElement||window,e.correspondingUseElement&&(e=e.correspondingUseElement),e.nodeType===3?e.parentNode:e}var Lo=null,nt=null,tt=null;function Bu(e){if(e=lr(e)){if(typeof Lo!="function")throw Error(w(280));var n=e.stateNode;n&&(n=ki(n),Lo(e.stateNode,e.type,n))}}function ba(e){nt?tt?tt.push(e):tt=[e]:nt=e}function es(){if(nt){var e=nt,n=tt;if(tt=nt=null,Bu(e),n)for(e=0;e<n.length;e++)Bu(n[e])}}function ns(e,n){return e(n)}function ts(){}var bi=!1;function rs(e,n,t){if(bi)return e(n,t);bi=!0;try{return ns(e,n,t)}finally{bi=!1,(nt!==null||tt!==null)&&(ts(),es())}}function $t(e,n){var t=e.stateNode;if(t===null)return null;var r=ki(t);if(r===null)return null;t=r[n];e:switch(n){case"onClick":case"onClickCapture":case"onDoubleClick":case"onDoubleClickCapture":case"onMouseDown":case"onMouseDownCapture":case"onMouseMove":case"onMouseMoveCapture":case"onMouseUp":case"onMouseUpCapture":case"onMouseEnter":(r=!r.disabled)||(e=e.type,r=!(e==="button"||e==="input"||e==="select"||e==="textarea")),e=!r;break e;default:e=!1}if(e)return null;if(t&&typeof t!="function")throw Error(w(231,n,typeof t));return t}var Mo=!1;if(Ge)try{Vn={},Object.defineProperty(Vn,"passive",{get:function(){Mo=!0}}),window.addEventListener("test",Vn,Vn),window.removeEventListener("test",Vn,Vn)}catch{Mo=!1}var Vn;function Mf(e,n,t,r,i,o,l,u,a){var c=Array.prototype.slice.call(arguments,3);try{n.apply(t,c)}catch(g){this.onError(g)}}var Mt=!1,Kr=null,Gr=!1,Io=null,If={onError:function(e){Mt=!0,Kr=e}};function Df(e,n,t,r,i,o,l,u,a){Mt=!1,Kr=null,Mf.apply(If,arguments)}function Af(e,n,t,r,i,o,l,u,a){if(Df.apply(this,arguments),Mt){if(Mt){var c=Kr;Mt=!1,Kr=null}else throw Error(w(198));Gr||(Gr=!0,Io=c)}}function jn(e){var n=e,t=e;if(e.alternate)for(;n.return;)n=n.return;else{e=n;do n=e,n.flags&4098&&(t=n.return),e=n.return;while(e)}return n.tag===3?t:null}function is(e){if(e.tag===13){var n=e.memoizedState;if(n===null&&(e=e.alternate,e!==null&&(n=e.memoizedState)),n!==null)return n.dehydrated}return null}function $u(e){if(jn(e)!==e)throw Error(w(188))}function Ff(e){var n=e.alternate;if(!n){if(n=jn(e),n===null)throw Error(w(188));return n!==e?null:e}for(var t=e,r=n;;){var i=t.return;if(i===null)break;var o=i.alternate;if(o===null){if(r=i.return,r!==null){t=r;continue}break}if(i.child===o.child){for(o=i.child;o;){if(o===t)return $u(i),e;if(o===r)return $u(i),n;o=o.sibling}throw Error(w(188))}if(t.return!==r.return)t=i,r=o;else{for(var l=!1,u=i.child;u;){if(u===t){l=!0,t=i,r=o;break}if(u===r){l=!0,r=i,t=o;break}u=u.sibling}if(!l){for(u=o.child;u;){if(u===t){l=!0,t=o,r=i;break}if(u===r){l=!0,r=o,t=i;break}u=u.sibling}if(!l)throw Error(w(189))}}if(t.alternate!==r)throw Error(w(190))}if(t.tag!==3)throw Error(w(188));return t.stateNode.current===t?e:n}function os(e){return e=Ff(e),e!==null?ls(e):null}function ls(e){if(e.tag===5||e.tag===6)return e;for(e=e.child;e!==null;){var n=ls(e);if(n!==null)return n;e=e.sibling}return null}var us=ye.unstable_scheduleCallback,Hu=ye.unstable_cancelCallback,jf=ye.unstable_shouldYield,Uf=ye.unstable_requestPaint,H=ye.unstable_now,Vf=ye.unstable_getCurrentPriorityLevel,yl=ye.unstable_ImmediatePriority,as=ye.unstable_UserBlockingPriority,Xr=ye.unstable_NormalPriority,Qf=ye.unstable_LowPriority,ss=ye.unstable_IdlePriority,vi=null,Be=null;function Bf(e){if(Be&&typeof Be.onCommitFiberRoot=="function")try{Be.onCommitFiberRoot(vi,e,void 0,(e.current.flags&128)===128)}catch{}}var Ie=Math.clz32?Math.clz32:Wf,$f=Math.log,Hf=Math.LN2;function Wf(e){return e>>>=0,e===0?32:31-($f(e)/Hf|0)|0}var kr=64,Sr=4194304;function Ot(e){switch(e&-e){case 1:return 1;case 2:return 2;case 4:return 4;case 8:return 8;case 16:return 16;case 32:return 32;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return e&4194240;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return e&130023424;case 134217728:return 134217728;case 268435456:return 268435456;case 536870912:return 536870912;case 1073741824:return 1073741824;default:return e}}function Zr(e,n){var t=e.pendingLanes;if(t===0)return 0;var r=0,i=e.suspendedLanes,o=e.pingedLanes,l=t&268435455;if(l!==0){var u=l&~i;u!==0?r=Ot(u):(o&=l,o!==0&&(r=Ot(o)))}else l=t&~i,l!==0?r=Ot(l):o!==0&&(r=Ot(o));if(r===0)return 0;if(n!==0&&n!==r&&!(n&i)&&(i=r&-r,o=n&-n,i>=o||i===16&&(o&4194240)!==0))return n;if(r&4&&(r|=t&16),n=e.entangledLanes,n!==0)for(e=e.entanglements,n&=r;0<n;)t=31-Ie(n),i=1<<t,r|=e[t],n&=~i;return r}function qf(e,n){switch(e){case 1:case 2:case 4:return n+250;case 8:case 16:case 32:case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:return n+5e3;case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:return-1;case 134217728:case 268435456:case 536870912:case 1073741824:return-1;default:return-1}}function Yf(e,n){for(var t=e.suspendedLanes,r=e.pingedLanes,i=e.expirationTimes,o=e.pendingLanes;0<o;){var l=31-Ie(o),u=1<<l,a=i[l];a===-1?(!(u&t)||u&r)&&(i[l]=qf(u,n)):a<=n&&(e.expiredLanes|=u),o&=~u}}function Do(e){return e=e.pendingLanes&-1073741825,e!==0?e:e&1073741824?1073741824:0}function cs(){var e=kr;return kr<<=1,!(kr&4194240)&&(kr=64),e}function eo(e){for(var n=[],t=0;31>t;t++)n.push(e);return n}function ir(e,n,t){e.pendingLanes|=n,n!==536870912&&(e.suspendedLanes=0,e.pingedLanes=0),e=e.eventTimes,n=31-Ie(n),e[n]=t}function Kf(e,n){var t=e.pendingLanes&~n;e.pendingLanes=n,e.suspendedLanes=0,e.pingedLanes=0,e.expiredLanes&=n,e.mutableReadLanes&=n,e.entangledLanes&=n,n=e.entanglements;var r=e.eventTimes;for(e=e.expirationTimes;0<t;){var i=31-Ie(t),o=1<<i;n[i]=0,r[i]=-1,e[i]=-1,t&=~o}}function xl(e,n){var t=e.entangledLanes|=n;for(e=e.entanglements;t;){var r=31-Ie(t),i=1<<r;i&n|e[r]&n&&(e[r]|=n),t&=~i}}var L=0;function fs(e){return e&=-e,1<e?4<e?e&268435455?16:536870912:4:1}var ds,wl,ps,ms,hs,Ao=!1,Cr=[],cn=null,fn=null,dn=null,Ht=new Map,Wt=new Map,ln=[],Gf="mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset submit".split(" ");function Wu(e,n){switch(e){case"focusin":case"focusout":cn=null;break;case"dragenter":case"dragleave":fn=null;break;case"mouseover":case"mouseout":dn=null;break;case"pointerover":case"pointerout":Ht.delete(n.pointerId);break;case"gotpointercapture":case"lostpointercapture":Wt.delete(n.pointerId)}}function kt(e,n,t,r,i,o){return e===null||e.nativeEvent!==o?(e={blockedOn:n,domEventName:t,eventSystemFlags:r,nativeEvent:o,targetContainers:[i]},n!==null&&(n=lr(n),n!==null&&wl(n)),e):(e.eventSystemFlags|=r,n=e.targetContainers,i!==null&&n.indexOf(i)===-1&&n.push(i),e)}function Xf(e,n,t,r,i){switch(n){case"focusin":return cn=kt(cn,e,n,t,r,i),!0;case"dragenter":return fn=kt(fn,e,n,t,r,i),!0;case"mouseover":return dn=kt(dn,e,n,t,r,i),!0;case"pointerover":var o=i.pointerId;return Ht.set(o,kt(Ht.get(o)||null,e,n,t,r,i)),!0;case"gotpointercapture":return o=i.pointerId,Wt.set(o,kt(Wt.get(o)||null,e,n,t,r,i)),!0}return!1}function gs(e){var n=zn(e.target);if(n!==null){var t=jn(n);if(t!==null){if(n=t.tag,n===13){if(n=is(t),n!==null){e.blockedOn=n,hs(e.priority,function(){ps(t)});return}}else if(n===3&&t.stateNode.current.memoizedState.isDehydrated){e.blockedOn=t.tag===3?t.stateNode.containerInfo:null;return}}}e.blockedOn=null}function Fr(e){if(e.blockedOn!==null)return!1;for(var n=e.targetContainers;0<n.length;){var t=Fo(e.domEventName,e.eventSystemFlags,n[0],e.nativeEvent);if(t===null){t=e.nativeEvent;var r=new t.constructor(t.type,t);Po=r,t.target.dispatchEvent(r),Po=null}else return n=lr(t),n!==null&&wl(n),e.blockedOn=t,!1;n.shift()}return!0}function qu(e,n,t){Fr(e)&&t.delete(n)}function Zf(){Ao=!1,cn!==null&&Fr(cn)&&(cn=null),fn!==null&&Fr(fn)&&(fn=null),dn!==null&&Fr(dn)&&(dn=null),Ht.forEach(qu),Wt.forEach(qu)}function St(e,n){e.blockedOn===n&&(e.blockedOn=null,Ao||(Ao=!0,ye.unstable_scheduleCallback(ye.unstable_NormalPriority,Zf)))}function qt(e){function n(i){return St(i,e)}if(0<Cr.length){St(Cr[0],e);for(var t=1;t<Cr.length;t++){var r=Cr[t];r.blockedOn===e&&(r.blockedOn=null)}}for(cn!==null&&St(cn,e),fn!==null&&St(fn,e),dn!==null&&St(dn,e),Ht.forEach(n),Wt.forEach(n),t=0;t<ln.length;t++)r=ln[t],r.blockedOn===e&&(r.blockedOn=null);for(;0<ln.length&&(t=ln[0],t.blockedOn===null);)gs(t),t.blockedOn===null&&ln.shift()}var rt=be.ReactCurrentBatchConfig,Jr=!0;function Jf(e,n,t,r){var i=L,o=rt.transition;rt.transition=null;try{L=1,kl(e,n,t,r)}finally{L=i,rt.transition=o}}function bf(e,n,t,r){var i=L,o=rt.transition;rt.transition=null;try{L=4,kl(e,n,t,r)}finally{L=i,rt.transition=o}}function kl(e,n,t,r){if(Jr){var i=Fo(e,n,t,r);if(i===null)uo(e,n,r,br,t),Wu(e,r);else if(Xf(i,e,n,t,r))r.stopPropagation();else if(Wu(e,r),n&4&&-1<Gf.indexOf(e)){for(;i!==null;){var o=lr(i);if(o!==null&&ds(o),o=Fo(e,n,t,r),o===null&&uo(e,n,r,br,t),o===i)break;i=o}i!==null&&r.stopPropagation()}else uo(e,n,r,null,t)}}var br=null;function Fo(e,n,t,r){if(br=null,e=vl(r),e=zn(e),e!==null)if(n=jn(e),n===null)e=null;else if(t=n.tag,t===13){if(e=is(n),e!==null)return e;e=null}else if(t===3){if(n.stateNode.current.memoizedState.isDehydrated)return n.tag===3?n.stateNode.containerInfo:null;e=null}else n!==e&&(e=null);return br=e,null}function vs(e){switch(e){case"cancel":case"click":case"close":case"contextmenu":case"copy":case"cut":case"auxclick":case"dblclick":case"dragend":case"dragstart":case"drop":case"focusin":case"focusout":case"input":case"invalid":case"keydown":case"keypress":case"keyup":case"mousedown":case"mouseup":case"paste":case"pause":case"play":case"pointercancel":case"pointerdown":case"pointerup":case"ratechange":case"reset":case"resize":case"seeked":case"submit":case"touchcancel":case"touchend":case"touchstart":case"volumechange":case"change":case"selectionchange":case"textInput":case"compositionstart":case"compositionend":case"compositionupdate":case"beforeblur":case"afterblur":case"beforeinput":case"blur":case"fullscreenchange":case"focus":case"hashchange":case"popstate":case"select":case"selectstart":return 1;case"drag":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"mousemove":case"mouseout":case"mouseover":case"pointermove":case"pointerout":case"pointerover":case"scroll":case"toggle":case"touchmove":case"wheel":case"mouseenter":case"mouseleave":case"pointerenter":case"pointerleave":return 4;case"message":switch(Vf()){case yl:return 1;case as:return 4;case Xr:case Qf:return 16;case ss:return 536870912;default:return 16}default:return 16}}var an=null,Sl=null,jr=null;function ys(){if(jr)return jr;var e,n=Sl,t=n.length,r,i="value"in an?an.value:an.textContent,o=i.length;for(e=0;e<t&&n[e]===i[e];e++);var l=t-e;for(r=1;r<=l&&n[t-r]===i[o-r];r++);return jr=i.slice(e,1<r?1-r:void 0)}function Ur(e){var n=e.keyCode;return"charCode"in e?(e=e.charCode,e===0&&n===13&&(e=13)):e=n,e===10&&(e=13),32<=e||e===13?e:0}function Er(){return!0}function Yu(){return!1}function xe(e){function n(t,r,i,o,l){this._reactName=t,this._targetInst=i,this.type=r,this.nativeEvent=o,this.target=l,this.currentTarget=null;for(var u in e)e.hasOwnProperty(u)&&(t=e[u],this[u]=t?t(o):o[u]);return this.isDefaultPrevented=(o.defaultPrevented!=null?o.defaultPrevented:o.returnValue===!1)?Er:Yu,this.isPropagationStopped=Yu,this}return B(n.prototype,{preventDefault:function(){this.defaultPrevented=!0;var t=this.nativeEvent;t&&(t.preventDefault?t.preventDefault():typeof t.returnValue!="unknown"&&(t.returnValue=!1),this.isDefaultPrevented=Er)},stopPropagation:function(){var t=this.nativeEvent;t&&(t.stopPropagation?t.stopPropagation():typeof t.cancelBubble!="unknown"&&(t.cancelBubble=!0),this.isPropagationStopped=Er)},persist:function(){},isPersistent:Er}),n}var pt={eventPhase:0,bubbles:0,cancelable:0,timeStamp:function(e){return e.timeStamp||Date.now()},defaultPrevented:0,isTrusted:0},Cl=xe(pt),or=B({},pt,{view:0,detail:0}),ed=xe(or),no,to,Ct,yi=B({},or,{screenX:0,screenY:0,clientX:0,clientY:0,pageX:0,pageY:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,getModifierState:El,button:0,buttons:0,relatedTarget:function(e){return e.relatedTarget===void 0?e.fromElement===e.srcElement?e.toElement:e.fromElement:e.relatedTarget},movementX:function(e){return"movementX"in e?e.movementX:(e!==Ct&&(Ct&&e.type==="mousemove"?(no=e.screenX-Ct.screenX,to=e.screenY-Ct.screenY):to=no=0,Ct=e),no)},movementY:function(e){return"movementY"in e?e.movementY:to}}),Ku=xe(yi),nd=B({},yi,{dataTransfer:0}),td=xe(nd),rd=B({},or,{relatedTarget:0}),ro=xe(rd),id=B({},pt,{animationName:0,elapsedTime:0,pseudoElement:0}),od=xe(id),ld=B({},pt,{clipboardData:function(e){return"clipboardData"in e?e.clipboardData:window.clipboardData}}),ud=xe(ld),ad=B({},pt,{data:0}),Gu=xe(ad),sd={Esc:"Escape",Spacebar:" ",Left:"ArrowLeft",Up:"ArrowUp",Right:"ArrowRight",Down:"ArrowDown",Del:"Delete",Win:"OS",Menu:"ContextMenu",Apps:"ContextMenu",Scroll:"ScrollLock",MozPrintableKey:"Unidentified"},cd={8:"Backspace",9:"Tab",12:"Clear",13:"Enter",16:"Shift",17:"Control",18:"Alt",19:"Pause",20:"CapsLock",27:"Escape",32:" ",33:"PageUp",34:"PageDown",35:"End",36:"Home",37:"ArrowLeft",38:"ArrowUp",39:"ArrowRight",40:"ArrowDown",45:"Insert",46:"Delete",112:"F1",113:"F2",114:"F3",115:"F4",116:"F5",117:"F6",118:"F7",119:"F8",120:"F9",121:"F10",122:"F11",123:"F12",144:"NumLock",145:"ScrollLock",224:"Meta"},fd={Alt:"altKey",Control:"ctrlKey",Meta:"metaKey",Shift:"shiftKey"};function dd(e){var n=this.nativeEvent;return n.getModifierState?n.getModifierState(e):(e=fd[e])?!!n[e]:!1}function El(){return dd}var pd=B({},or,{key:function(e){if(e.key){var n=sd[e.key]||e.key;if(n!=="Unidentified")return n}return e.type==="keypress"?(e=Ur(e),e===13?"Enter":String.fromCharCode(e)):e.type==="keydown"||e.type==="keyup"?cd[e.keyCode]||"Unidentified":""},code:0,location:0,ctrlKey:0,shiftKey:0,altKey:0,metaKey:0,repeat:0,locale:0,getModifierState:El,charCode:function(e){return e.type==="keypress"?Ur(e):0},keyCode:function(e){return e.type==="keydown"||e.type==="keyup"?e.keyCode:0},which:function(e){return e.type==="keypress"?Ur(e):e.type==="keydown"||e.type==="keyup"?e.keyCode:0}}),md=xe(pd),hd=B({},yi,{pointerId:0,width:0,height:0,pressure:0,tangentialPressure:0,tiltX:0,tiltY:0,twist:0,pointerType:0,isPrimary:0}),Xu=xe(hd),gd=B({},or,{touches:0,targetTouches:0,changedTouches:0,altKey:0,metaKey:0,ctrlKey:0,shiftKey:0,getModifierState:El}),vd=xe(gd),yd=B({},pt,{propertyName:0,elapsedTime:0,pseudoElement:0}),xd=xe(yd),wd=B({},yi,{deltaX:function(e){return"deltaX"in e?e.deltaX:"wheelDeltaX"in e?-e.wheelDeltaX:0},deltaY:function(e){return"deltaY"in e?e.deltaY:"wheelDeltaY"in e?-e.wheelDeltaY:"wheelDelta"in e?-e.wheelDelta:0},deltaZ:0,deltaMode:0}),kd=xe(wd),Sd=[9,13,27,32],_l=Ge&&"CompositionEvent"in window,It=null;Ge&&"documentMode"in document&&(It=document.documentMode);var Cd=Ge&&"TextEvent"in window&&!It,xs=Ge&&(!_l||It&&8<It&&11>=It),Zu=" ",Ju=!1;function ws(e,n){switch(e){case"keyup":return Sd.indexOf(n.keyCode)!==-1;case"keydown":return n.keyCode!==229;case"keypress":case"mousedown":case"focusout":return!0;default:return!1}}function ks(e){return e=e.detail,typeof e=="object"&&"data"in e?e.data:null}var Hn=!1;function Ed(e,n){switch(e){case"compositionend":return ks(n);case"keypress":return n.which!==32?null:(Ju=!0,Zu);case"textInput":return e=n.data,e===Zu&&Ju?null:e;default:return null}}function _d(e,n){if(Hn)return e==="compositionend"||!_l&&ws(e,n)?(e=ys(),jr=Sl=an=null,Hn=!1,e):null;switch(e){case"paste":return null;case"keypress":if(!(n.ctrlKey||n.altKey||n.metaKey)||n.ctrlKey&&n.altKey){if(n.char&&1<n.char.length)return n.char;if(n.which)return String.fromCharCode(n.which)}return null;case"compositionend":return xs&&n.locale!=="ko"?null:n.data;default:return null}}var Nd={color:!0,date:!0,datetime:!0,"datetime-local":!0,email:!0,month:!0,number:!0,password:!0,range:!0,search:!0,tel:!0,text:!0,time:!0,url:!0,week:!0};function bu(e){var n=e&&e.nodeName&&e.nodeName.toLowerCase();return n==="input"?!!Nd[e.type]:n==="textarea"}function Ss(e,n,t,r){ba(r),n=ei(n,"onChange"),0<n.length&&(t=new Cl("onChange","change",null,t,r),e.push({event:t,listeners:n}))}var Dt=null,Yt=null;function zd(e){Ms(e,0)}function xi(e){var n=Yn(e);if(qa(n))return e}function Td(e,n){if(e==="change")return n}var Cs=!1;Ge&&(Ge?(Nr="oninput"in document,Nr||(io=document.createElement("div"),io.setAttribute("oninput","return;"),Nr=typeof io.oninput=="function"),_r=Nr):_r=!1,Cs=_r&&(!document.documentMode||9<document.documentMode));var _r,Nr,io;function ea(){Dt&&(Dt.detachEvent("onpropertychange",Es),Yt=Dt=null)}function Es(e){if(e.propertyName==="value"&&xi(Yt)){var n=[];Ss(n,Yt,e,vl(e)),rs(zd,n)}}function Rd(e,n,t){e==="focusin"?(ea(),Dt=n,Yt=t,Dt.attachEvent("onpropertychange",Es)):e==="focusout"&&ea()}function Od(e){if(e==="selectionchange"||e==="keyup"||e==="keydown")return xi(Yt)}function Pd(e,n){if(e==="click")return xi(n)}function Ld(e,n){if(e==="input"||e==="change")return xi(n)}function Md(e,n){return e===n&&(e!==0||1/e===1/n)||e!==e&&n!==n}var Ae=typeof Object.is=="function"?Object.is:Md;function Kt(e,n){if(Ae(e,n))return!0;if(typeof e!="object"||e===null||typeof n!="object"||n===null)return!1;var t=Object.keys(e),r=Object.keys(n);if(t.length!==r.length)return!1;for(r=0;r<t.length;r++){var i=t[r];if(!xo.call(n,i)||!Ae(e[i],n[i]))return!1}return!0}function na(e){for(;e&&e.firstChild;)e=e.firstChild;return e}function ta(e,n){var t=na(e);e=0;for(var r;t;){if(t.nodeType===3){if(r=e+t.textContent.length,e<=n&&r>=n)return{node:t,offset:n-e};e=r}e:{for(;t;){if(t.nextSibling){t=t.nextSibling;break e}t=t.parentNode}t=void 0}t=na(t)}}function _s(e,n){return e&&n?e===n?!0:e&&e.nodeType===3?!1:n&&n.nodeType===3?_s(e,n.parentNode):"contains"in e?e.contains(n):e.compareDocumentPosition?!!(e.compareDocumentPosition(n)&16):!1:!1}function Ns(){for(var e=window,n=Yr();n instanceof e.HTMLIFrameElement;){try{var t=typeof n.contentWindow.location.href=="string"}catch{t=!1}if(t)e=n.contentWindow;else break;n=Yr(e.document)}return n}function Nl(e){var n=e&&e.nodeName&&e.nodeName.toLowerCase();return n&&(n==="input"&&(e.type==="text"||e.type==="search"||e.type==="tel"||e.type==="url"||e.type==="password")||n==="textarea"||e.contentEditable==="true")}function Id(e){var n=Ns(),t=e.focusedElem,r=e.selectionRange;if(n!==t&&t&&t.ownerDocument&&_s(t.ownerDocument.documentElement,t)){if(r!==null&&Nl(t)){if(n=r.start,e=r.end,e===void 0&&(e=n),"selectionStart"in t)t.selectionStart=n,t.selectionEnd=Math.min(e,t.value.length);else if(e=(n=t.ownerDocument||document)&&n.defaultView||window,e.getSelection){e=e.getSelection();var i=t.textContent.length,o=Math.min(r.start,i);r=r.end===void 0?o:Math.min(r.end,i),!e.extend&&o>r&&(i=r,r=o,o=i),i=ta(t,o);var l=ta(t,r);i&&l&&(e.rangeCount!==1||e.anchorNode!==i.node||e.anchorOffset!==i.offset||e.focusNode!==l.node||e.focusOffset!==l.offset)&&(n=n.createRange(),n.setStart(i.node,i.offset),e.removeAllRanges(),o>r?(e.addRange(n),e.extend(l.node,l.offset)):(n.setEnd(l.node,l.offset),e.addRange(n)))}}for(n=[],e=t;e=e.parentNode;)e.nodeType===1&&n.push({element:e,left:e.scrollLeft,top:e.scrollTop});for(typeof t.focus=="function"&&t.focus(),t=0;t<n.length;t++)e=n[t],e.element.scrollLeft=e.left,e.element.scrollTop=e.top}}var Dd=Ge&&"documentMode"in document&&11>=document.documentMode,Wn=null,jo=null,At=null,Uo=!1;function ra(e,n,t){var r=t.window===t?t.document:t.nodeType===9?t:t.ownerDocument;Uo||Wn==null||Wn!==Yr(r)||(r=Wn,"selectionStart"in r&&Nl(r)?r={start:r.selectionStart,end:r.selectionEnd}:(r=(r.ownerDocument&&r.ownerDocument.defaultView||window).getSelection(),r={anchorNode:r.anchorNode,anchorOffset:r.anchorOffset,focusNode:r.focusNode,focusOffset:r.focusOffset}),At&&Kt(At,r)||(At=r,r=ei(jo,"onSelect"),0<r.length&&(n=new Cl("onSelect","select",null,n,t),e.push({event:n,listeners:r}),n.target=Wn)))}function zr(e,n){var t={};return t[e.toLowerCase()]=n.toLowerCase(),t["Webkit"+e]="webkit"+n,t["Moz"+e]="moz"+n,t}var qn={animationend:zr("Animation","AnimationEnd"),animationiteration:zr("Animation","AnimationIteration"),animationstart:zr("Animation","AnimationStart"),transitionend:zr("Transition","TransitionEnd")},oo={},zs={};Ge&&(zs=document.createElement("div").style,"AnimationEvent"in window||(delete qn.animationend.animation,delete qn.animationiteration.animation,delete qn.animationstart.animation),"TransitionEvent"in window||delete qn.transitionend.transition);function wi(e){if(oo[e])return oo[e];if(!qn[e])return e;var n=qn[e],t;for(t in n)if(n.hasOwnProperty(t)&&t in zs)return oo[e]=n[t];return e}var Ts=wi("animationend"),Rs=wi("animationiteration"),Os=wi("animationstart"),Ps=wi("transitionend"),Ls=new Map,ia="abort auxClick cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll toggle touchMove waiting wheel".split(" ");function wn(e,n){Ls.set(e,n),Fn(n,[e])}for(Tr=0;Tr<ia.length;Tr++)Rr=ia[Tr],oa=Rr.toLowerCase(),la=Rr[0].toUpperCase()+Rr.slice(1),wn(oa,"on"+la);var Rr,oa,la,Tr;wn(Ts,"onAnimationEnd");wn(Rs,"onAnimationIteration");wn(Os,"onAnimationStart");wn("dblclick","onDoubleClick");wn("focusin","onFocus");wn("focusout","onBlur");wn(Ps,"onTransitionEnd");lt("onMouseEnter",["mouseout","mouseover"]);lt("onMouseLeave",["mouseout","mouseover"]);lt("onPointerEnter",["pointerout","pointerover"]);lt("onPointerLeave",["pointerout","pointerover"]);Fn("onChange","change click focusin focusout input keydown keyup selectionchange".split(" "));Fn("onSelect","focusout contextmenu dragend focusin keydown keyup mousedown mouseup selectionchange".split(" "));Fn("onBeforeInput",["compositionend","keypress","textInput","paste"]);Fn("onCompositionEnd","compositionend focusout keydown keypress keyup mousedown".split(" "));Fn("onCompositionStart","compositionstart focusout keydown keypress keyup mousedown".split(" "));Fn("onCompositionUpdate","compositionupdate focusout keydown keypress keyup mousedown".split(" "));var Pt="abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting".split(" "),Ad=new Set("cancel close invalid load scroll toggle".split(" ").concat(Pt));function ua(e,n,t){var r=e.type||"unknown-event";e.currentTarget=t,Af(r,n,void 0,e),e.currentTarget=null}function Ms(e,n){n=(n&4)!==0;for(var t=0;t<e.length;t++){var r=e[t],i=r.event;r=r.listeners;e:{var o=void 0;if(n)for(var l=r.length-1;0<=l;l--){var u=r[l],a=u.instance,c=u.currentTarget;if(u=u.listener,a!==o&&i.isPropagationStopped())break e;ua(i,u,c),o=a}else for(l=0;l<r.length;l++){if(u=r[l],a=u.instance,c=u.currentTarget,u=u.listener,a!==o&&i.isPropagationStopped())break e;ua(i,u,c),o=a}}}if(Gr)throw e=Io,Gr=!1,Io=null,e}function A(e,n){var t=n[Ho];t===void 0&&(t=n[Ho]=new Set);var r=e+"__bubble";t.has(r)||(Is(n,e,2,!1),t.add(r))}function lo(e,n,t){var r=0;n&&(r|=4),Is(t,e,r,n)}var Or="_reactListening"+Math.random().toString(36).slice(2);function Gt(e){if(!e[Or]){e[Or]=!0,Qa.forEach(function(t){t!=="selectionchange"&&(Ad.has(t)||lo(t,!1,e),lo(t,!0,e))});var n=e.nodeType===9?e:e.ownerDocument;n===null||n[Or]||(n[Or]=!0,lo("selectionchange",!1,n))}}function Is(e,n,t,r){switch(vs(n)){case 1:var i=Jf;break;case 4:i=bf;break;default:i=kl}t=i.bind(null,n,t,e),i=void 0,!Mo||n!=="touchstart"&&n!=="touchmove"&&n!=="wheel"||(i=!0),r?i!==void 0?e.addEventListener(n,t,{capture:!0,passive:i}):e.addEventListener(n,t,!0):i!==void 0?e.addEventListener(n,t,{passive:i}):e.addEventListener(n,t,!1)}function uo(e,n,t,r,i){var o=r;if(!(n&1)&&!(n&2)&&r!==null)e:for(;;){if(r===null)return;var l=r.tag;if(l===3||l===4){var u=r.stateNode.containerInfo;if(u===i||u.nodeType===8&&u.parentNode===i)break;if(l===4)for(l=r.return;l!==null;){var a=l.tag;if((a===3||a===4)&&(a=l.stateNode.containerInfo,a===i||a.nodeType===8&&a.parentNode===i))return;l=l.return}for(;u!==null;){if(l=zn(u),l===null)return;if(a=l.tag,a===5||a===6){r=o=l;continue e}u=u.parentNode}}r=r.return}rs(function(){var c=o,g=vl(t),m=[];e:{var p=Ls.get(e);if(p!==void 0){var h=Cl,v=e;switch(e){case"keypress":if(Ur(t)===0)break e;case"keydown":case"keyup":h=md;break;case"focusin":v="focus",h=ro;break;case"focusout":v="blur",h=ro;break;case"beforeblur":case"afterblur":h=ro;break;case"click":if(t.button===2)break e;case"auxclick":case"dblclick":case"mousedown":case"mousemove":case"mouseup":case"mouseout":case"mouseover":case"contextmenu":h=Ku;break;case"drag":case"dragend":case"dragenter":case"dragexit":case"dragleave":case"dragover":case"dragstart":case"drop":h=td;break;case"touchcancel":case"touchend":case"touchmove":case"touchstart":h=vd;break;case Ts:case Rs:case Os:h=od;break;case Ps:h=xd;break;case"scroll":h=ed;break;case"wheel":h=kd;break;case"copy":case"cut":case"paste":h=ud;break;case"gotpointercapture":case"lostpointercapture":case"pointercancel":case"pointerdown":case"pointermove":case"pointerout":case"pointerover":case"pointerup":h=Xu}var y=(n&4)!==0,z=!y&&e==="scroll",f=y?p!==null?p+"Capture":null:p;y=[];for(var s=c,d;s!==null;){d=s;var x=d.stateNode;if(d.tag===5&&x!==null&&(d=x,f!==null&&(x=$t(s,f),x!=null&&y.push(Xt(s,x,d)))),z)break;s=s.return}0<y.length&&(p=new h(p,v,null,t,g),m.push({event:p,listeners:y}))}}if(!(n&7)){e:{if(p=e==="mouseover"||e==="pointerover",h=e==="mouseout"||e==="pointerout",p&&t!==Po&&(v=t.relatedTarget||t.fromElement)&&(zn(v)||v[Xe]))break e;if((h||p)&&(p=g.window===g?g:(p=g.ownerDocument)?p.defaultView||p.parentWindow:window,h?(v=t.relatedTarget||t.toElement,h=c,v=v?zn(v):null,v!==null&&(z=jn(v),v!==z||v.tag!==5&&v.tag!==6)&&(v=null)):(h=null,v=c),h!==v)){if(y=Ku,x="onMouseLeave",f="onMouseEnter",s="mouse",(e==="pointerout"||e==="pointerover")&&(y=Xu,x="onPointerLeave",f="onPointerEnter",s="pointer"),z=h==null?p:Yn(h),d=v==null?p:Yn(v),p=new y(x,s+"leave",h,t,g),p.target=z,p.relatedTarget=d,x=null,zn(g)===c&&(y=new y(f,s+"enter",v,t,g),y.target=d,y.relatedTarget=z,x=y),z=x,h&&v)n:{for(y=h,f=v,s=0,d=y;d;d=Qn(d))s++;for(d=0,x=f;x;x=Qn(x))d++;for(;0<s-d;)y=Qn(y),s--;for(;0<d-s;)f=Qn(f),d--;for(;s--;){if(y===f||f!==null&&y===f.alternate)break n;y=Qn(y),f=Qn(f)}y=null}else y=null;h!==null&&aa(m,p,h,y,!1),v!==null&&z!==null&&aa(m,z,v,y,!0)}}e:{if(p=c?Yn(c):window,h=p.nodeName&&p.nodeName.toLowerCase(),h==="select"||h==="input"&&p.type==="file")var k=Td;else if(bu(p))if(Cs)k=Ld;else{k=Od;var C=Rd}else(h=p.nodeName)&&h.toLowerCase()==="input"&&(p.type==="checkbox"||p.type==="radio")&&(k=Pd);if(k&&(k=k(e,c))){Ss(m,k,t,g);break e}C&&C(e,p,c),e==="focusout"&&(C=p._wrapperState)&&C.controlled&&p.type==="number"&&No(p,"number",p.value)}switch(C=c?Yn(c):window,e){case"focusin":(bu(C)||C.contentEditable==="true")&&(Wn=C,jo=c,At=null);break;case"focusout":At=jo=Wn=null;break;case"mousedown":Uo=!0;break;case"contextmenu":case"mouseup":case"dragend":Uo=!1,ra(m,t,g);break;case"selectionchange":if(Dd)break;case"keydown":case"keyup":ra(m,t,g)}var S;if(_l)e:{switch(e){case"compositionstart":var _="onCompositionStart";break e;case"compositionend":_="onCompositionEnd";break e;case"compositionupdate":_="onCompositionUpdate";break e}_=void 0}else Hn?ws(e,t)&&(_="onCompositionEnd"):e==="keydown"&&t.keyCode===229&&(_="onCompositionStart");_&&(xs&&t.locale!=="ko"&&(Hn||_!=="onCompositionStart"?_==="onCompositionEnd"&&Hn&&(S=ys()):(an=g,Sl="value"in an?an.value:an.textContent,Hn=!0)),C=ei(c,_),0<C.length&&(_=new Gu(_,e,null,t,g),m.push({event:_,listeners:C}),S?_.data=S:(S=ks(t),S!==null&&(_.data=S)))),(S=Cd?Ed(e,t):_d(e,t))&&(c=ei(c,"onBeforeInput"),0<c.length&&(g=new Gu("onBeforeInput","beforeinput",null,t,g),m.push({event:g,listeners:c}),g.data=S))}Ms(m,n)})}function Xt(e,n,t){return{instance:e,listener:n,currentTarget:t}}function ei(e,n){for(var t=n+"Capture",r=[];e!==null;){var i=e,o=i.stateNode;i.tag===5&&o!==null&&(i=o,o=$t(e,t),o!=null&&r.unshift(Xt(e,o,i)),o=$t(e,n),o!=null&&r.push(Xt(e,o,i))),e=e.return}return r}function Qn(e){if(e===null)return null;do e=e.return;while(e&&e.tag!==5);return e||null}function aa(e,n,t,r,i){for(var o=n._reactName,l=[];t!==null&&t!==r;){var u=t,a=u.alternate,c=u.stateNode;if(a!==null&&a===r)break;u.tag===5&&c!==null&&(u=c,i?(a=$t(t,o),a!=null&&l.unshift(Xt(t,a,u))):i||(a=$t(t,o),a!=null&&l.push(Xt(t,a,u)))),t=t.return}l.length!==0&&e.push({event:n,listeners:l})}var Fd=/\r\n?/g,jd=/\u0000|\uFFFD/g;function sa(e){return(typeof e=="string"?e:""+e).replace(Fd,`
`).replace(jd,"")}function Pr(e,n,t){if(n=sa(n),sa(e)!==n&&t)throw Error(w(425))}function ni(){}var Vo=null,Qo=null;function Bo(e,n){return e==="textarea"||e==="noscript"||typeof n.children=="string"||typeof n.children=="number"||typeof n.dangerouslySetInnerHTML=="object"&&n.dangerouslySetInnerHTML!==null&&n.dangerouslySetInnerHTML.__html!=null}var $o=typeof setTimeout=="function"?setTimeout:void 0,Ud=typeof clearTimeout=="function"?clearTimeout:void 0,ca=typeof Promise=="function"?Promise:void 0,Vd=typeof queueMicrotask=="function"?queueMicrotask:typeof ca<"u"?function(e){return ca.resolve(null).then(e).catch(Qd)}:$o;function Qd(e){setTimeout(function(){throw e})}function ao(e,n){var t=n,r=0;do{var i=t.nextSibling;if(e.removeChild(t),i&&i.nodeType===8)if(t=i.data,t==="/$"){if(r===0){e.removeChild(i),qt(n);return}r--}else t!=="$"&&t!=="$?"&&t!=="$!"||r++;t=i}while(t);qt(n)}function pn(e){for(;e!=null;e=e.nextSibling){var n=e.nodeType;if(n===1||n===3)break;if(n===8){if(n=e.data,n==="$"||n==="$!"||n==="$?")break;if(n==="/$")return null}}return e}function fa(e){e=e.previousSibling;for(var n=0;e;){if(e.nodeType===8){var t=e.data;if(t==="$"||t==="$!"||t==="$?"){if(n===0)return e;n--}else t==="/$"&&n++}e=e.previousSibling}return null}var mt=Math.random().toString(36).slice(2),Qe="__reactFiber$"+mt,Zt="__reactProps$"+mt,Xe="__reactContainer$"+mt,Ho="__reactEvents$"+mt,Bd="__reactListeners$"+mt,$d="__reactHandles$"+mt;function zn(e){var n=e[Qe];if(n)return n;for(var t=e.parentNode;t;){if(n=t[Xe]||t[Qe]){if(t=n.alternate,n.child!==null||t!==null&&t.child!==null)for(e=fa(e);e!==null;){if(t=e[Qe])return t;e=fa(e)}return n}e=t,t=e.parentNode}return null}function lr(e){return e=e[Qe]||e[Xe],!e||e.tag!==5&&e.tag!==6&&e.tag!==13&&e.tag!==3?null:e}function Yn(e){if(e.tag===5||e.tag===6)return e.stateNode;throw Error(w(33))}function ki(e){return e[Zt]||null}var Wo=[],Kn=-1;function kn(e){return{current:e}}function F(e){0>Kn||(e.current=Wo[Kn],Wo[Kn]=null,Kn--)}function D(e,n){Kn++,Wo[Kn]=e.current,e.current=n}var xn={},ie=kn(xn),de=kn(!1),Ln=xn;function ut(e,n){var t=e.type.contextTypes;if(!t)return xn;var r=e.stateNode;if(r&&r.__reactInternalMemoizedUnmaskedChildContext===n)return r.__reactInternalMemoizedMaskedChildContext;var i={},o;for(o in t)i[o]=n[o];return r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=n,e.__reactInternalMemoizedMaskedChildContext=i),i}function pe(e){return e=e.childContextTypes,e!=null}function ti(){F(de),F(ie)}function da(e,n,t){if(ie.current!==xn)throw Error(w(168));D(ie,n),D(de,t)}function Ds(e,n,t){var r=e.stateNode;if(n=n.childContextTypes,typeof r.getChildContext!="function")return t;r=r.getChildContext();for(var i in r)if(!(i in n))throw Error(w(108,Rf(e)||"Unknown",i));return B({},t,r)}function ri(e){return e=(e=e.stateNode)&&e.__reactInternalMemoizedMergedChildContext||xn,Ln=ie.current,D(ie,e),D(de,de.current),!0}function pa(e,n,t){var r=e.stateNode;if(!r)throw Error(w(169));t?(e=Ds(e,n,Ln),r.__reactInternalMemoizedMergedChildContext=e,F(de),F(ie),D(ie,e)):F(de),D(de,t)}var We=null,Si=!1,so=!1;function As(e){We===null?We=[e]:We.push(e)}function Hd(e){Si=!0,As(e)}function Sn(){if(!so&&We!==null){so=!0;var e=0,n=L;try{var t=We;for(L=1;e<t.length;e++){var r=t[e];do r=r(!0);while(r!==null)}We=null,Si=!1}catch(i){throw We!==null&&(We=We.slice(e+1)),us(yl,Sn),i}finally{L=n,so=!1}}return null}var Gn=[],Xn=0,ii=null,oi=0,Ce=[],Ee=0,Mn=null,qe=1,Ye="";function _n(e,n){Gn[Xn++]=oi,Gn[Xn++]=ii,ii=e,oi=n}function Fs(e,n,t){Ce[Ee++]=qe,Ce[Ee++]=Ye,Ce[Ee++]=Mn,Mn=e;var r=qe;e=Ye;var i=32-Ie(r)-1;r&=~(1<<i),t+=1;var o=32-Ie(n)+i;if(30<o){var l=i-i%5;o=(r&(1<<l)-1).toString(32),r>>=l,i-=l,qe=1<<32-Ie(n)+i|t<<i|r,Ye=o+e}else qe=1<<o|t<<i|r,Ye=e}function zl(e){e.return!==null&&(_n(e,1),Fs(e,1,0))}function Tl(e){for(;e===ii;)ii=Gn[--Xn],Gn[Xn]=null,oi=Gn[--Xn],Gn[Xn]=null;for(;e===Mn;)Mn=Ce[--Ee],Ce[Ee]=null,Ye=Ce[--Ee],Ce[Ee]=null,qe=Ce[--Ee],Ce[Ee]=null}var ve=null,ge=null,j=!1,Me=null;function js(e,n){var t=_e(5,null,null,0);t.elementType="DELETED",t.stateNode=n,t.return=e,n=e.deletions,n===null?(e.deletions=[t],e.flags|=16):n.push(t)}function ma(e,n){switch(e.tag){case 5:var t=e.type;return n=n.nodeType!==1||t.toLowerCase()!==n.nodeName.toLowerCase()?null:n,n!==null?(e.stateNode=n,ve=e,ge=pn(n.firstChild),!0):!1;case 6:return n=e.pendingProps===""||n.nodeType!==3?null:n,n!==null?(e.stateNode=n,ve=e,ge=null,!0):!1;case 13:return n=n.nodeType!==8?null:n,n!==null?(t=Mn!==null?{id:qe,overflow:Ye}:null,e.memoizedState={dehydrated:n,treeContext:t,retryLane:1073741824},t=_e(18,null,null,0),t.stateNode=n,t.return=e,e.child=t,ve=e,ge=null,!0):!1;default:return!1}}function qo(e){return(e.mode&1)!==0&&(e.flags&128)===0}function Yo(e){if(j){var n=ge;if(n){var t=n;if(!ma(e,n)){if(qo(e))throw Error(w(418));n=pn(t.nextSibling);var r=ve;n&&ma(e,n)?js(r,t):(e.flags=e.flags&-4097|2,j=!1,ve=e)}}else{if(qo(e))throw Error(w(418));e.flags=e.flags&-4097|2,j=!1,ve=e}}}function ha(e){for(e=e.return;e!==null&&e.tag!==5&&e.tag!==3&&e.tag!==13;)e=e.return;ve=e}function Lr(e){if(e!==ve)return!1;if(!j)return ha(e),j=!0,!1;var n;if((n=e.tag!==3)&&!(n=e.tag!==5)&&(n=e.type,n=n!=="head"&&n!=="body"&&!Bo(e.type,e.memoizedProps)),n&&(n=ge)){if(qo(e))throw Us(),Error(w(418));for(;n;)js(e,n),n=pn(n.nextSibling)}if(ha(e),e.tag===13){if(e=e.memoizedState,e=e!==null?e.dehydrated:null,!e)throw Error(w(317));e:{for(e=e.nextSibling,n=0;e;){if(e.nodeType===8){var t=e.data;if(t==="/$"){if(n===0){ge=pn(e.nextSibling);break e}n--}else t!=="$"&&t!=="$!"&&t!=="$?"||n++}e=e.nextSibling}ge=null}}else ge=ve?pn(e.stateNode.nextSibling):null;return!0}function Us(){for(var e=ge;e;)e=pn(e.nextSibling)}function at(){ge=ve=null,j=!1}function Rl(e){Me===null?Me=[e]:Me.push(e)}var Wd=be.ReactCurrentBatchConfig;function Et(e,n,t){if(e=t.ref,e!==null&&typeof e!="function"&&typeof e!="object"){if(t._owner){if(t=t._owner,t){if(t.tag!==1)throw Error(w(309));var r=t.stateNode}if(!r)throw Error(w(147,e));var i=r,o=""+e;return n!==null&&n.ref!==null&&typeof n.ref=="function"&&n.ref._stringRef===o?n.ref:(n=function(l){var u=i.refs;l===null?delete u[o]:u[o]=l},n._stringRef=o,n)}if(typeof e!="string")throw Error(w(284));if(!t._owner)throw Error(w(290,e))}return e}function Mr(e,n){throw e=Object.prototype.toString.call(n),Error(w(31,e==="[object Object]"?"object with keys {"+Object.keys(n).join(", ")+"}":e))}function ga(e){var n=e._init;return n(e._payload)}function Vs(e){function n(f,s){if(e){var d=f.deletions;d===null?(f.deletions=[s],f.flags|=16):d.push(s)}}function t(f,s){if(!e)return null;for(;s!==null;)n(f,s),s=s.sibling;return null}function r(f,s){for(f=new Map;s!==null;)s.key!==null?f.set(s.key,s):f.set(s.index,s),s=s.sibling;return f}function i(f,s){return f=vn(f,s),f.index=0,f.sibling=null,f}function o(f,s,d){return f.index=d,e?(d=f.alternate,d!==null?(d=d.index,d<s?(f.flags|=2,s):d):(f.flags|=2,s)):(f.flags|=1048576,s)}function l(f){return e&&f.alternate===null&&(f.flags|=2),f}function u(f,s,d,x){return s===null||s.tag!==6?(s=vo(d,f.mode,x),s.return=f,s):(s=i(s,d),s.return=f,s)}function a(f,s,d,x){var k=d.type;return k===$n?g(f,s,d.props.children,x,d.key):s!==null&&(s.elementType===k||typeof k=="object"&&k!==null&&k.$$typeof===rn&&ga(k)===s.type)?(x=i(s,d.props),x.ref=Et(f,s,d),x.return=f,x):(x=qr(d.type,d.key,d.props,null,f.mode,x),x.ref=Et(f,s,d),x.return=f,x)}function c(f,s,d,x){return s===null||s.tag!==4||s.stateNode.containerInfo!==d.containerInfo||s.stateNode.implementation!==d.implementation?(s=yo(d,f.mode,x),s.return=f,s):(s=i(s,d.children||[]),s.return=f,s)}function g(f,s,d,x,k){return s===null||s.tag!==7?(s=Pn(d,f.mode,x,k),s.return=f,s):(s=i(s,d),s.return=f,s)}function m(f,s,d){if(typeof s=="string"&&s!==""||typeof s=="number")return s=vo(""+s,f.mode,d),s.return=f,s;if(typeof s=="object"&&s!==null){switch(s.$$typeof){case yr:return d=qr(s.type,s.key,s.props,null,f.mode,d),d.ref=Et(f,null,s),d.return=f,d;case Bn:return s=yo(s,f.mode,d),s.return=f,s;case rn:var x=s._init;return m(f,x(s._payload),d)}if(Rt(s)||wt(s))return s=Pn(s,f.mode,d,null),s.return=f,s;Mr(f,s)}return null}function p(f,s,d,x){var k=s!==null?s.key:null;if(typeof d=="string"&&d!==""||typeof d=="number")return k!==null?null:u(f,s,""+d,x);if(typeof d=="object"&&d!==null){switch(d.$$typeof){case yr:return d.key===k?a(f,s,d,x):null;case Bn:return d.key===k?c(f,s,d,x):null;case rn:return k=d._init,p(f,s,k(d._payload),x)}if(Rt(d)||wt(d))return k!==null?null:g(f,s,d,x,null);Mr(f,d)}return null}function h(f,s,d,x,k){if(typeof x=="string"&&x!==""||typeof x=="number")return f=f.get(d)||null,u(s,f,""+x,k);if(typeof x=="object"&&x!==null){switch(x.$$typeof){case yr:return f=f.get(x.key===null?d:x.key)||null,a(s,f,x,k);case Bn:return f=f.get(x.key===null?d:x.key)||null,c(s,f,x,k);case rn:var C=x._init;return h(f,s,d,C(x._payload),k)}if(Rt(x)||wt(x))return f=f.get(d)||null,g(s,f,x,k,null);Mr(s,x)}return null}function v(f,s,d,x){for(var k=null,C=null,S=s,_=s=0,P=null;S!==null&&_<d.length;_++){S.index>_?(P=S,S=null):P=S.sibling;var T=p(f,S,d[_],x);if(T===null){S===null&&(S=P);break}e&&S&&T.alternate===null&&n(f,S),s=o(T,s,_),C===null?k=T:C.sibling=T,C=T,S=P}if(_===d.length)return t(f,S),j&&_n(f,_),k;if(S===null){for(;_<d.length;_++)S=m(f,d[_],x),S!==null&&(s=o(S,s,_),C===null?k=S:C.sibling=S,C=S);return j&&_n(f,_),k}for(S=r(f,S);_<d.length;_++)P=h(S,f,_,d[_],x),P!==null&&(e&&P.alternate!==null&&S.delete(P.key===null?_:P.key),s=o(P,s,_),C===null?k=P:C.sibling=P,C=P);return e&&S.forEach(function(U){return n(f,U)}),j&&_n(f,_),k}function y(f,s,d,x){var k=wt(d);if(typeof k!="function")throw Error(w(150));if(d=k.call(d),d==null)throw Error(w(151));for(var C=k=null,S=s,_=s=0,P=null,T=d.next();S!==null&&!T.done;_++,T=d.next()){S.index>_?(P=S,S=null):P=S.sibling;var U=p(f,S,T.value,x);if(U===null){S===null&&(S=P);break}e&&S&&U.alternate===null&&n(f,S),s=o(U,s,_),C===null?k=U:C.sibling=U,C=U,S=P}if(T.done)return t(f,S),j&&_n(f,_),k;if(S===null){for(;!T.done;_++,T=d.next())T=m(f,T.value,x),T!==null&&(s=o(T,s,_),C===null?k=T:C.sibling=T,C=T);return j&&_n(f,_),k}for(S=r(f,S);!T.done;_++,T=d.next())T=h(S,f,_,T.value,x),T!==null&&(e&&T.alternate!==null&&S.delete(T.key===null?_:T.key),s=o(T,s,_),C===null?k=T:C.sibling=T,C=T);return e&&S.forEach(function(en){return n(f,en)}),j&&_n(f,_),k}function z(f,s,d,x){if(typeof d=="object"&&d!==null&&d.type===$n&&d.key===null&&(d=d.props.children),typeof d=="object"&&d!==null){switch(d.$$typeof){case yr:e:{for(var k=d.key,C=s;C!==null;){if(C.key===k){if(k=d.type,k===$n){if(C.tag===7){t(f,C.sibling),s=i(C,d.props.children),s.return=f,f=s;break e}}else if(C.elementType===k||typeof k=="object"&&k!==null&&k.$$typeof===rn&&ga(k)===C.type){t(f,C.sibling),s=i(C,d.props),s.ref=Et(f,C,d),s.return=f,f=s;break e}t(f,C);break}else n(f,C);C=C.sibling}d.type===$n?(s=Pn(d.props.children,f.mode,x,d.key),s.return=f,f=s):(x=qr(d.type,d.key,d.props,null,f.mode,x),x.ref=Et(f,s,d),x.return=f,f=x)}return l(f);case Bn:e:{for(C=d.key;s!==null;){if(s.key===C)if(s.tag===4&&s.stateNode.containerInfo===d.containerInfo&&s.stateNode.implementation===d.implementation){t(f,s.sibling),s=i(s,d.children||[]),s.return=f,f=s;break e}else{t(f,s);break}else n(f,s);s=s.sibling}s=yo(d,f.mode,x),s.return=f,f=s}return l(f);case rn:return C=d._init,z(f,s,C(d._payload),x)}if(Rt(d))return v(f,s,d,x);if(wt(d))return y(f,s,d,x);Mr(f,d)}return typeof d=="string"&&d!==""||typeof d=="number"?(d=""+d,s!==null&&s.tag===6?(t(f,s.sibling),s=i(s,d),s.return=f,f=s):(t(f,s),s=vo(d,f.mode,x),s.return=f,f=s),l(f)):t(f,s)}return z}var st=Vs(!0),Qs=Vs(!1),li=kn(null),ui=null,Zn=null,Ol=null;function Pl(){Ol=Zn=ui=null}function Ll(e){var n=li.current;F(li),e._currentValue=n}function Ko(e,n,t){for(;e!==null;){var r=e.alternate;if((e.childLanes&n)!==n?(e.childLanes|=n,r!==null&&(r.childLanes|=n)):r!==null&&(r.childLanes&n)!==n&&(r.childLanes|=n),e===t)break;e=e.return}}function it(e,n){ui=e,Ol=Zn=null,e=e.dependencies,e!==null&&e.firstContext!==null&&(e.lanes&n&&(fe=!0),e.firstContext=null)}function ze(e){var n=e._currentValue;if(Ol!==e)if(e={context:e,memoizedValue:n,next:null},Zn===null){if(ui===null)throw Error(w(308));Zn=e,ui.dependencies={lanes:0,firstContext:e}}else Zn=Zn.next=e;return n}var Tn=null;function Ml(e){Tn===null?Tn=[e]:Tn.push(e)}function Bs(e,n,t,r){var i=n.interleaved;return i===null?(t.next=t,Ml(n)):(t.next=i.next,i.next=t),n.interleaved=t,Ze(e,r)}function Ze(e,n){e.lanes|=n;var t=e.alternate;for(t!==null&&(t.lanes|=n),t=e,e=e.return;e!==null;)e.childLanes|=n,t=e.alternate,t!==null&&(t.childLanes|=n),t=e,e=e.return;return t.tag===3?t.stateNode:null}var on=!1;function Il(e){e.updateQueue={baseState:e.memoizedState,firstBaseUpdate:null,lastBaseUpdate:null,shared:{pending:null,interleaved:null,lanes:0},effects:null}}function $s(e,n){e=e.updateQueue,n.updateQueue===e&&(n.updateQueue={baseState:e.baseState,firstBaseUpdate:e.firstBaseUpdate,lastBaseUpdate:e.lastBaseUpdate,shared:e.shared,effects:e.effects})}function Ke(e,n){return{eventTime:e,lane:n,tag:0,payload:null,callback:null,next:null}}function mn(e,n,t){var r=e.updateQueue;if(r===null)return null;if(r=r.shared,O&2){var i=r.pending;return i===null?n.next=n:(n.next=i.next,i.next=n),r.pending=n,Ze(e,t)}return i=r.interleaved,i===null?(n.next=n,Ml(r)):(n.next=i.next,i.next=n),r.interleaved=n,Ze(e,t)}function Vr(e,n,t){if(n=n.updateQueue,n!==null&&(n=n.shared,(t&4194240)!==0)){var r=n.lanes;r&=e.pendingLanes,t|=r,n.lanes=t,xl(e,t)}}function va(e,n){var t=e.updateQueue,r=e.alternate;if(r!==null&&(r=r.updateQueue,t===r)){var i=null,o=null;if(t=t.firstBaseUpdate,t!==null){do{var l={eventTime:t.eventTime,lane:t.lane,tag:t.tag,payload:t.payload,callback:t.callback,next:null};o===null?i=o=l:o=o.next=l,t=t.next}while(t!==null);o===null?i=o=n:o=o.next=n}else i=o=n;t={baseState:r.baseState,firstBaseUpdate:i,lastBaseUpdate:o,shared:r.shared,effects:r.effects},e.updateQueue=t;return}e=t.lastBaseUpdate,e===null?t.firstBaseUpdate=n:e.next=n,t.lastBaseUpdate=n}function ai(e,n,t,r){var i=e.updateQueue;on=!1;var o=i.firstBaseUpdate,l=i.lastBaseUpdate,u=i.shared.pending;if(u!==null){i.shared.pending=null;var a=u,c=a.next;a.next=null,l===null?o=c:l.next=c,l=a;var g=e.alternate;g!==null&&(g=g.updateQueue,u=g.lastBaseUpdate,u!==l&&(u===null?g.firstBaseUpdate=c:u.next=c,g.lastBaseUpdate=a))}if(o!==null){var m=i.baseState;l=0,g=c=a=null,u=o;do{var p=u.lane,h=u.eventTime;if((r&p)===p){g!==null&&(g=g.next={eventTime:h,lane:0,tag:u.tag,payload:u.payload,callback:u.callback,next:null});e:{var v=e,y=u;switch(p=n,h=t,y.tag){case 1:if(v=y.payload,typeof v=="function"){m=v.call(h,m,p);break e}m=v;break e;case 3:v.flags=v.flags&-65537|128;case 0:if(v=y.payload,p=typeof v=="function"?v.call(h,m,p):v,p==null)break e;m=B({},m,p);break e;case 2:on=!0}}u.callback!==null&&u.lane!==0&&(e.flags|=64,p=i.effects,p===null?i.effects=[u]:p.push(u))}else h={eventTime:h,lane:p,tag:u.tag,payload:u.payload,callback:u.callback,next:null},g===null?(c=g=h,a=m):g=g.next=h,l|=p;if(u=u.next,u===null){if(u=i.shared.pending,u===null)break;p=u,u=p.next,p.next=null,i.lastBaseUpdate=p,i.shared.pending=null}}while(!0);if(g===null&&(a=m),i.baseState=a,i.firstBaseUpdate=c,i.lastBaseUpdate=g,n=i.shared.interleaved,n!==null){i=n;do l|=i.lane,i=i.next;while(i!==n)}else o===null&&(i.shared.lanes=0);Dn|=l,e.lanes=l,e.memoizedState=m}}function ya(e,n,t){if(e=n.effects,n.effects=null,e!==null)for(n=0;n<e.length;n++){var r=e[n],i=r.callback;if(i!==null){if(r.callback=null,r=t,typeof i!="function")throw Error(w(191,i));i.call(r)}}}var ur={},$e=kn(ur),Jt=kn(ur),bt=kn(ur);function Rn(e){if(e===ur)throw Error(w(174));return e}function Dl(e,n){switch(D(bt,n),D(Jt,e),D($e,ur),e=n.nodeType,e){case 9:case 11:n=(n=n.documentElement)?n.namespaceURI:To(null,"");break;default:e=e===8?n.parentNode:n,n=e.namespaceURI||null,e=e.tagName,n=To(n,e)}F($e),D($e,n)}function ct(){F($e),F(Jt),F(bt)}function Hs(e){Rn(bt.current);var n=Rn($e.current),t=To(n,e.type);n!==t&&(D(Jt,e),D($e,t))}function Al(e){Jt.current===e&&(F($e),F(Jt))}var V=kn(0);function si(e){for(var n=e;n!==null;){if(n.tag===13){var t=n.memoizedState;if(t!==null&&(t=t.dehydrated,t===null||t.data==="$?"||t.data==="$!"))return n}else if(n.tag===19&&n.memoizedProps.revealOrder!==void 0){if(n.flags&128)return n}else if(n.child!==null){n.child.return=n,n=n.child;continue}if(n===e)break;for(;n.sibling===null;){if(n.return===null||n.return===e)return null;n=n.return}n.sibling.return=n.return,n=n.sibling}return null}var co=[];function Fl(){for(var e=0;e<co.length;e++)co[e]._workInProgressVersionPrimary=null;co.length=0}var Qr=be.ReactCurrentDispatcher,fo=be.ReactCurrentBatchConfig,In=0,Q=null,q=null,K=null,ci=!1,Ft=!1,er=0,qd=0;function ne(){throw Error(w(321))}function jl(e,n){if(n===null)return!1;for(var t=0;t<n.length&&t<e.length;t++)if(!Ae(e[t],n[t]))return!1;return!0}function Ul(e,n,t,r,i,o){if(In=o,Q=n,n.memoizedState=null,n.updateQueue=null,n.lanes=0,Qr.current=e===null||e.memoizedState===null?Xd:Zd,e=t(r,i),Ft){o=0;do{if(Ft=!1,er=0,25<=o)throw Error(w(301));o+=1,K=q=null,n.updateQueue=null,Qr.current=Jd,e=t(r,i)}while(Ft)}if(Qr.current=fi,n=q!==null&&q.next!==null,In=0,K=q=Q=null,ci=!1,n)throw Error(w(300));return e}function Vl(){var e=er!==0;return er=0,e}function Ve(){var e={memoizedState:null,baseState:null,baseQueue:null,queue:null,next:null};return K===null?Q.memoizedState=K=e:K=K.next=e,K}function Te(){if(q===null){var e=Q.alternate;e=e!==null?e.memoizedState:null}else e=q.next;var n=K===null?Q.memoizedState:K.next;if(n!==null)K=n,q=e;else{if(e===null)throw Error(w(310));q=e,e={memoizedState:q.memoizedState,baseState:q.baseState,baseQueue:q.baseQueue,queue:q.queue,next:null},K===null?Q.memoizedState=K=e:K=K.next=e}return K}function nr(e,n){return typeof n=="function"?n(e):n}function po(e){var n=Te(),t=n.queue;if(t===null)throw Error(w(311));t.lastRenderedReducer=e;var r=q,i=r.baseQueue,o=t.pending;if(o!==null){if(i!==null){var l=i.next;i.next=o.next,o.next=l}r.baseQueue=i=o,t.pending=null}if(i!==null){o=i.next,r=r.baseState;var u=l=null,a=null,c=o;do{var g=c.lane;if((In&g)===g)a!==null&&(a=a.next={lane:0,action:c.action,hasEagerState:c.hasEagerState,eagerState:c.eagerState,next:null}),r=c.hasEagerState?c.eagerState:e(r,c.action);else{var m={lane:g,action:c.action,hasEagerState:c.hasEagerState,eagerState:c.eagerState,next:null};a===null?(u=a=m,l=r):a=a.next=m,Q.lanes|=g,Dn|=g}c=c.next}while(c!==null&&c!==o);a===null?l=r:a.next=u,Ae(r,n.memoizedState)||(fe=!0),n.memoizedState=r,n.baseState=l,n.baseQueue=a,t.lastRenderedState=r}if(e=t.interleaved,e!==null){i=e;do o=i.lane,Q.lanes|=o,Dn|=o,i=i.next;while(i!==e)}else i===null&&(t.lanes=0);return[n.memoizedState,t.dispatch]}function mo(e){var n=Te(),t=n.queue;if(t===null)throw Error(w(311));t.lastRenderedReducer=e;var r=t.dispatch,i=t.pending,o=n.memoizedState;if(i!==null){t.pending=null;var l=i=i.next;do o=e(o,l.action),l=l.next;while(l!==i);Ae(o,n.memoizedState)||(fe=!0),n.memoizedState=o,n.baseQueue===null&&(n.baseState=o),t.lastRenderedState=o}return[o,r]}function Ws(){}function qs(e,n){var t=Q,r=Te(),i=n(),o=!Ae(r.memoizedState,i);if(o&&(r.memoizedState=i,fe=!0),r=r.queue,Ql(Gs.bind(null,t,r,e),[e]),r.getSnapshot!==n||o||K!==null&&K.memoizedState.tag&1){if(t.flags|=2048,tr(9,Ks.bind(null,t,r,i,n),void 0,null),G===null)throw Error(w(349));In&30||Ys(t,n,i)}return i}function Ys(e,n,t){e.flags|=16384,e={getSnapshot:n,value:t},n=Q.updateQueue,n===null?(n={lastEffect:null,stores:null},Q.updateQueue=n,n.stores=[e]):(t=n.stores,t===null?n.stores=[e]:t.push(e))}function Ks(e,n,t,r){n.value=t,n.getSnapshot=r,Xs(n)&&Zs(e)}function Gs(e,n,t){return t(function(){Xs(n)&&Zs(e)})}function Xs(e){var n=e.getSnapshot;e=e.value;try{var t=n();return!Ae(e,t)}catch{return!0}}function Zs(e){var n=Ze(e,1);n!==null&&De(n,e,1,-1)}function xa(e){var n=Ve();return typeof e=="function"&&(e=e()),n.memoizedState=n.baseState=e,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:nr,lastRenderedState:e},n.queue=e,e=e.dispatch=Gd.bind(null,Q,e),[n.memoizedState,e]}function tr(e,n,t,r){return e={tag:e,create:n,destroy:t,deps:r,next:null},n=Q.updateQueue,n===null?(n={lastEffect:null,stores:null},Q.updateQueue=n,n.lastEffect=e.next=e):(t=n.lastEffect,t===null?n.lastEffect=e.next=e:(r=t.next,t.next=e,e.next=r,n.lastEffect=e)),e}function Js(){return Te().memoizedState}function Br(e,n,t,r){var i=Ve();Q.flags|=e,i.memoizedState=tr(1|n,t,void 0,r===void 0?null:r)}function Ci(e,n,t,r){var i=Te();r=r===void 0?null:r;var o=void 0;if(q!==null){var l=q.memoizedState;if(o=l.destroy,r!==null&&jl(r,l.deps)){i.memoizedState=tr(n,t,o,r);return}}Q.flags|=e,i.memoizedState=tr(1|n,t,o,r)}function wa(e,n){return Br(8390656,8,e,n)}function Ql(e,n){return Ci(2048,8,e,n)}function bs(e,n){return Ci(4,2,e,n)}function ec(e,n){return Ci(4,4,e,n)}function nc(e,n){if(typeof n=="function")return e=e(),n(e),function(){n(null)};if(n!=null)return e=e(),n.current=e,function(){n.current=null}}function tc(e,n,t){return t=t!=null?t.concat([e]):null,Ci(4,4,nc.bind(null,n,e),t)}function Bl(){}function rc(e,n){var t=Te();n=n===void 0?null:n;var r=t.memoizedState;return r!==null&&n!==null&&jl(n,r[1])?r[0]:(t.memoizedState=[e,n],e)}function ic(e,n){var t=Te();n=n===void 0?null:n;var r=t.memoizedState;return r!==null&&n!==null&&jl(n,r[1])?r[0]:(e=e(),t.memoizedState=[e,n],e)}function oc(e,n,t){return In&21?(Ae(t,n)||(t=cs(),Q.lanes|=t,Dn|=t,e.baseState=!0),n):(e.baseState&&(e.baseState=!1,fe=!0),e.memoizedState=t)}function Yd(e,n){var t=L;L=t!==0&&4>t?t:4,e(!0);var r=fo.transition;fo.transition={};try{e(!1),n()}finally{L=t,fo.transition=r}}function lc(){return Te().memoizedState}function Kd(e,n,t){var r=gn(e);if(t={lane:r,action:t,hasEagerState:!1,eagerState:null,next:null},uc(e))ac(n,t);else if(t=Bs(e,n,t,r),t!==null){var i=ue();De(t,e,r,i),sc(t,n,r)}}function Gd(e,n,t){var r=gn(e),i={lane:r,action:t,hasEagerState:!1,eagerState:null,next:null};if(uc(e))ac(n,i);else{var o=e.alternate;if(e.lanes===0&&(o===null||o.lanes===0)&&(o=n.lastRenderedReducer,o!==null))try{var l=n.lastRenderedState,u=o(l,t);if(i.hasEagerState=!0,i.eagerState=u,Ae(u,l)){var a=n.interleaved;a===null?(i.next=i,Ml(n)):(i.next=a.next,a.next=i),n.interleaved=i;return}}catch{}finally{}t=Bs(e,n,i,r),t!==null&&(i=ue(),De(t,e,r,i),sc(t,n,r))}}function uc(e){var n=e.alternate;return e===Q||n!==null&&n===Q}function ac(e,n){Ft=ci=!0;var t=e.pending;t===null?n.next=n:(n.next=t.next,t.next=n),e.pending=n}function sc(e,n,t){if(t&4194240){var r=n.lanes;r&=e.pendingLanes,t|=r,n.lanes=t,xl(e,t)}}var fi={readContext:ze,useCallback:ne,useContext:ne,useEffect:ne,useImperativeHandle:ne,useInsertionEffect:ne,useLayoutEffect:ne,useMemo:ne,useReducer:ne,useRef:ne,useState:ne,useDebugValue:ne,useDeferredValue:ne,useTransition:ne,useMutableSource:ne,useSyncExternalStore:ne,useId:ne,unstable_isNewReconciler:!1},Xd={readContext:ze,useCallback:function(e,n){return Ve().memoizedState=[e,n===void 0?null:n],e},useContext:ze,useEffect:wa,useImperativeHandle:function(e,n,t){return t=t!=null?t.concat([e]):null,Br(4194308,4,nc.bind(null,n,e),t)},useLayoutEffect:function(e,n){return Br(4194308,4,e,n)},useInsertionEffect:function(e,n){return Br(4,2,e,n)},useMemo:function(e,n){var t=Ve();return n=n===void 0?null:n,e=e(),t.memoizedState=[e,n],e},useReducer:function(e,n,t){var r=Ve();return n=t!==void 0?t(n):n,r.memoizedState=r.baseState=n,e={pending:null,interleaved:null,lanes:0,dispatch:null,lastRenderedReducer:e,lastRenderedState:n},r.queue=e,e=e.dispatch=Kd.bind(null,Q,e),[r.memoizedState,e]},useRef:function(e){var n=Ve();return e={current:e},n.memoizedState=e},useState:xa,useDebugValue:Bl,useDeferredValue:function(e){return Ve().memoizedState=e},useTransition:function(){var e=xa(!1),n=e[0];return e=Yd.bind(null,e[1]),Ve().memoizedState=e,[n,e]},useMutableSource:function(){},useSyncExternalStore:function(e,n,t){var r=Q,i=Ve();if(j){if(t===void 0)throw Error(w(407));t=t()}else{if(t=n(),G===null)throw Error(w(349));In&30||Ys(r,n,t)}i.memoizedState=t;var o={value:t,getSnapshot:n};return i.queue=o,wa(Gs.bind(null,r,o,e),[e]),r.flags|=2048,tr(9,Ks.bind(null,r,o,t,n),void 0,null),t},useId:function(){var e=Ve(),n=G.identifierPrefix;if(j){var t=Ye,r=qe;t=(r&~(1<<32-Ie(r)-1)).toString(32)+t,n=":"+n+"R"+t,t=er++,0<t&&(n+="H"+t.toString(32)),n+=":"}else t=qd++,n=":"+n+"r"+t.toString(32)+":";return e.memoizedState=n},unstable_isNewReconciler:!1},Zd={readContext:ze,useCallback:rc,useContext:ze,useEffect:Ql,useImperativeHandle:tc,useInsertionEffect:bs,useLayoutEffect:ec,useMemo:ic,useReducer:po,useRef:Js,useState:function(){return po(nr)},useDebugValue:Bl,useDeferredValue:function(e){var n=Te();return oc(n,q.memoizedState,e)},useTransition:function(){var e=po(nr)[0],n=Te().memoizedState;return[e,n]},useMutableSource:Ws,useSyncExternalStore:qs,useId:lc,unstable_isNewReconciler:!1},Jd={readContext:ze,useCallback:rc,useContext:ze,useEffect:Ql,useImperativeHandle:tc,useInsertionEffect:bs,useLayoutEffect:ec,useMemo:ic,useReducer:mo,useRef:Js,useState:function(){return mo(nr)},useDebugValue:Bl,useDeferredValue:function(e){var n=Te();return q===null?n.memoizedState=e:oc(n,q.memoizedState,e)},useTransition:function(){var e=mo(nr)[0],n=Te().memoizedState;return[e,n]},useMutableSource:Ws,useSyncExternalStore:qs,useId:lc,unstable_isNewReconciler:!1};function Pe(e,n){if(e&&e.defaultProps){n=B({},n),e=e.defaultProps;for(var t in e)n[t]===void 0&&(n[t]=e[t]);return n}return n}function Go(e,n,t,r){n=e.memoizedState,t=t(r,n),t=t==null?n:B({},n,t),e.memoizedState=t,e.lanes===0&&(e.updateQueue.baseState=t)}var Ei={isMounted:function(e){return(e=e._reactInternals)?jn(e)===e:!1},enqueueSetState:function(e,n,t){e=e._reactInternals;var r=ue(),i=gn(e),o=Ke(r,i);o.payload=n,t!=null&&(o.callback=t),n=mn(e,o,i),n!==null&&(De(n,e,i,r),Vr(n,e,i))},enqueueReplaceState:function(e,n,t){e=e._reactInternals;var r=ue(),i=gn(e),o=Ke(r,i);o.tag=1,o.payload=n,t!=null&&(o.callback=t),n=mn(e,o,i),n!==null&&(De(n,e,i,r),Vr(n,e,i))},enqueueForceUpdate:function(e,n){e=e._reactInternals;var t=ue(),r=gn(e),i=Ke(t,r);i.tag=2,n!=null&&(i.callback=n),n=mn(e,i,r),n!==null&&(De(n,e,r,t),Vr(n,e,r))}};function ka(e,n,t,r,i,o,l){return e=e.stateNode,typeof e.shouldComponentUpdate=="function"?e.shouldComponentUpdate(r,o,l):n.prototype&&n.prototype.isPureReactComponent?!Kt(t,r)||!Kt(i,o):!0}function cc(e,n,t){var r=!1,i=xn,o=n.contextType;return typeof o=="object"&&o!==null?o=ze(o):(i=pe(n)?Ln:ie.current,r=n.contextTypes,o=(r=r!=null)?ut(e,i):xn),n=new n(t,o),e.memoizedState=n.state!==null&&n.state!==void 0?n.state:null,n.updater=Ei,e.stateNode=n,n._reactInternals=e,r&&(e=e.stateNode,e.__reactInternalMemoizedUnmaskedChildContext=i,e.__reactInternalMemoizedMaskedChildContext=o),n}function Sa(e,n,t,r){e=n.state,typeof n.componentWillReceiveProps=="function"&&n.componentWillReceiveProps(t,r),typeof n.UNSAFE_componentWillReceiveProps=="function"&&n.UNSAFE_componentWillReceiveProps(t,r),n.state!==e&&Ei.enqueueReplaceState(n,n.state,null)}function Xo(e,n,t,r){var i=e.stateNode;i.props=t,i.state=e.memoizedState,i.refs={},Il(e);var o=n.contextType;typeof o=="object"&&o!==null?i.context=ze(o):(o=pe(n)?Ln:ie.current,i.context=ut(e,o)),i.state=e.memoizedState,o=n.getDerivedStateFromProps,typeof o=="function"&&(Go(e,n,o,t),i.state=e.memoizedState),typeof n.getDerivedStateFromProps=="function"||typeof i.getSnapshotBeforeUpdate=="function"||typeof i.UNSAFE_componentWillMount!="function"&&typeof i.componentWillMount!="function"||(n=i.state,typeof i.componentWillMount=="function"&&i.componentWillMount(),typeof i.UNSAFE_componentWillMount=="function"&&i.UNSAFE_componentWillMount(),n!==i.state&&Ei.enqueueReplaceState(i,i.state,null),ai(e,t,i,r),i.state=e.memoizedState),typeof i.componentDidMount=="function"&&(e.flags|=4194308)}function ft(e,n){try{var t="",r=n;do t+=Tf(r),r=r.return;while(r);var i=t}catch(o){i=`
Error generating stack: `+o.message+`
`+o.stack}return{value:e,source:n,stack:i,digest:null}}function ho(e,n,t){return{value:e,source:null,stack:t??null,digest:n??null}}function Zo(e,n){try{console.error(n.value)}catch(t){setTimeout(function(){throw t})}}var bd=typeof WeakMap=="function"?WeakMap:Map;function fc(e,n,t){t=Ke(-1,t),t.tag=3,t.payload={element:null};var r=n.value;return t.callback=function(){pi||(pi=!0,ul=r),Zo(e,n)},t}function dc(e,n,t){t=Ke(-1,t),t.tag=3;var r=e.type.getDerivedStateFromError;if(typeof r=="function"){var i=n.value;t.payload=function(){return r(i)},t.callback=function(){Zo(e,n)}}var o=e.stateNode;return o!==null&&typeof o.componentDidCatch=="function"&&(t.callback=function(){Zo(e,n),typeof r!="function"&&(hn===null?hn=new Set([this]):hn.add(this));var l=n.stack;this.componentDidCatch(n.value,{componentStack:l!==null?l:""})}),t}function Ca(e,n,t){var r=e.pingCache;if(r===null){r=e.pingCache=new bd;var i=new Set;r.set(n,i)}else i=r.get(n),i===void 0&&(i=new Set,r.set(n,i));i.has(t)||(i.add(t),e=pp.bind(null,e,n,t),n.then(e,e))}function Ea(e){do{var n;if((n=e.tag===13)&&(n=e.memoizedState,n=n!==null?n.dehydrated!==null:!0),n)return e;e=e.return}while(e!==null);return null}function _a(e,n,t,r,i){return e.mode&1?(e.flags|=65536,e.lanes=i,e):(e===n?e.flags|=65536:(e.flags|=128,t.flags|=131072,t.flags&=-52805,t.tag===1&&(t.alternate===null?t.tag=17:(n=Ke(-1,1),n.tag=2,mn(t,n,1))),t.lanes|=1),e)}var ep=be.ReactCurrentOwner,fe=!1;function le(e,n,t,r){n.child=e===null?Qs(n,null,t,r):st(n,e.child,t,r)}function Na(e,n,t,r,i){t=t.render;var o=n.ref;return it(n,i),r=Ul(e,n,t,r,o,i),t=Vl(),e!==null&&!fe?(n.updateQueue=e.updateQueue,n.flags&=-2053,e.lanes&=~i,Je(e,n,i)):(j&&t&&zl(n),n.flags|=1,le(e,n,r,i),n.child)}function za(e,n,t,r,i){if(e===null){var o=t.type;return typeof o=="function"&&!Xl(o)&&o.defaultProps===void 0&&t.compare===null&&t.defaultProps===void 0?(n.tag=15,n.type=o,pc(e,n,o,r,i)):(e=qr(t.type,null,r,n,n.mode,i),e.ref=n.ref,e.return=n,n.child=e)}if(o=e.child,!(e.lanes&i)){var l=o.memoizedProps;if(t=t.compare,t=t!==null?t:Kt,t(l,r)&&e.ref===n.ref)return Je(e,n,i)}return n.flags|=1,e=vn(o,r),e.ref=n.ref,e.return=n,n.child=e}function pc(e,n,t,r,i){if(e!==null){var o=e.memoizedProps;if(Kt(o,r)&&e.ref===n.ref)if(fe=!1,n.pendingProps=r=o,(e.lanes&i)!==0)e.flags&131072&&(fe=!0);else return n.lanes=e.lanes,Je(e,n,i)}return Jo(e,n,t,r,i)}function mc(e,n,t){var r=n.pendingProps,i=r.children,o=e!==null?e.memoizedState:null;if(r.mode==="hidden")if(!(n.mode&1))n.memoizedState={baseLanes:0,cachePool:null,transitions:null},D(bn,he),he|=t;else{if(!(t&1073741824))return e=o!==null?o.baseLanes|t:t,n.lanes=n.childLanes=1073741824,n.memoizedState={baseLanes:e,cachePool:null,transitions:null},n.updateQueue=null,D(bn,he),he|=e,null;n.memoizedState={baseLanes:0,cachePool:null,transitions:null},r=o!==null?o.baseLanes:t,D(bn,he),he|=r}else o!==null?(r=o.baseLanes|t,n.memoizedState=null):r=t,D(bn,he),he|=r;return le(e,n,i,t),n.child}function hc(e,n){var t=n.ref;(e===null&&t!==null||e!==null&&e.ref!==t)&&(n.flags|=512,n.flags|=2097152)}function Jo(e,n,t,r,i){var o=pe(t)?Ln:ie.current;return o=ut(n,o),it(n,i),t=Ul(e,n,t,r,o,i),r=Vl(),e!==null&&!fe?(n.updateQueue=e.updateQueue,n.flags&=-2053,e.lanes&=~i,Je(e,n,i)):(j&&r&&zl(n),n.flags|=1,le(e,n,t,i),n.child)}function Ta(e,n,t,r,i){if(pe(t)){var o=!0;ri(n)}else o=!1;if(it(n,i),n.stateNode===null)$r(e,n),cc(n,t,r),Xo(n,t,r,i),r=!0;else if(e===null){var l=n.stateNode,u=n.memoizedProps;l.props=u;var a=l.context,c=t.contextType;typeof c=="object"&&c!==null?c=ze(c):(c=pe(t)?Ln:ie.current,c=ut(n,c));var g=t.getDerivedStateFromProps,m=typeof g=="function"||typeof l.getSnapshotBeforeUpdate=="function";m||typeof l.UNSAFE_componentWillReceiveProps!="function"&&typeof l.componentWillReceiveProps!="function"||(u!==r||a!==c)&&Sa(n,l,r,c),on=!1;var p=n.memoizedState;l.state=p,ai(n,r,l,i),a=n.memoizedState,u!==r||p!==a||de.current||on?(typeof g=="function"&&(Go(n,t,g,r),a=n.memoizedState),(u=on||ka(n,t,u,r,p,a,c))?(m||typeof l.UNSAFE_componentWillMount!="function"&&typeof l.componentWillMount!="function"||(typeof l.componentWillMount=="function"&&l.componentWillMount(),typeof l.UNSAFE_componentWillMount=="function"&&l.UNSAFE_componentWillMount()),typeof l.componentDidMount=="function"&&(n.flags|=4194308)):(typeof l.componentDidMount=="function"&&(n.flags|=4194308),n.memoizedProps=r,n.memoizedState=a),l.props=r,l.state=a,l.context=c,r=u):(typeof l.componentDidMount=="function"&&(n.flags|=4194308),r=!1)}else{l=n.stateNode,$s(e,n),u=n.memoizedProps,c=n.type===n.elementType?u:Pe(n.type,u),l.props=c,m=n.pendingProps,p=l.context,a=t.contextType,typeof a=="object"&&a!==null?a=ze(a):(a=pe(t)?Ln:ie.current,a=ut(n,a));var h=t.getDerivedStateFromProps;(g=typeof h=="function"||typeof l.getSnapshotBeforeUpdate=="function")||typeof l.UNSAFE_componentWillReceiveProps!="function"&&typeof l.componentWillReceiveProps!="function"||(u!==m||p!==a)&&Sa(n,l,r,a),on=!1,p=n.memoizedState,l.state=p,ai(n,r,l,i);var v=n.memoizedState;u!==m||p!==v||de.current||on?(typeof h=="function"&&(Go(n,t,h,r),v=n.memoizedState),(c=on||ka(n,t,c,r,p,v,a)||!1)?(g||typeof l.UNSAFE_componentWillUpdate!="function"&&typeof l.componentWillUpdate!="function"||(typeof l.componentWillUpdate=="function"&&l.componentWillUpdate(r,v,a),typeof l.UNSAFE_componentWillUpdate=="function"&&l.UNSAFE_componentWillUpdate(r,v,a)),typeof l.componentDidUpdate=="function"&&(n.flags|=4),typeof l.getSnapshotBeforeUpdate=="function"&&(n.flags|=1024)):(typeof l.componentDidUpdate!="function"||u===e.memoizedProps&&p===e.memoizedState||(n.flags|=4),typeof l.getSnapshotBeforeUpdate!="function"||u===e.memoizedProps&&p===e.memoizedState||(n.flags|=1024),n.memoizedProps=r,n.memoizedState=v),l.props=r,l.state=v,l.context=a,r=c):(typeof l.componentDidUpdate!="function"||u===e.memoizedProps&&p===e.memoizedState||(n.flags|=4),typeof l.getSnapshotBeforeUpdate!="function"||u===e.memoizedProps&&p===e.memoizedState||(n.flags|=1024),r=!1)}return bo(e,n,t,r,o,i)}function bo(e,n,t,r,i,o){hc(e,n);var l=(n.flags&128)!==0;if(!r&&!l)return i&&pa(n,t,!1),Je(e,n,o);r=n.stateNode,ep.current=n;var u=l&&typeof t.getDerivedStateFromError!="function"?null:r.render();return n.flags|=1,e!==null&&l?(n.child=st(n,e.child,null,o),n.child=st(n,null,u,o)):le(e,n,u,o),n.memoizedState=r.state,i&&pa(n,t,!0),n.child}function gc(e){var n=e.stateNode;n.pendingContext?da(e,n.pendingContext,n.pendingContext!==n.context):n.context&&da(e,n.context,!1),Dl(e,n.containerInfo)}function Ra(e,n,t,r,i){return at(),Rl(i),n.flags|=256,le(e,n,t,r),n.child}var el={dehydrated:null,treeContext:null,retryLane:0};function nl(e){return{baseLanes:e,cachePool:null,transitions:null}}function vc(e,n,t){var r=n.pendingProps,i=V.current,o=!1,l=(n.flags&128)!==0,u;if((u=l)||(u=e!==null&&e.memoizedState===null?!1:(i&2)!==0),u?(o=!0,n.flags&=-129):(e===null||e.memoizedState!==null)&&(i|=1),D(V,i&1),e===null)return Yo(n),e=n.memoizedState,e!==null&&(e=e.dehydrated,e!==null)?(n.mode&1?e.data==="$!"?n.lanes=8:n.lanes=1073741824:n.lanes=1,null):(l=r.children,e=r.fallback,o?(r=n.mode,o=n.child,l={mode:"hidden",children:l},!(r&1)&&o!==null?(o.childLanes=0,o.pendingProps=l):o=zi(l,r,0,null),e=Pn(e,r,t,null),o.return=n,e.return=n,o.sibling=e,n.child=o,n.child.memoizedState=nl(t),n.memoizedState=el,e):$l(n,l));if(i=e.memoizedState,i!==null&&(u=i.dehydrated,u!==null))return np(e,n,l,r,u,i,t);if(o){o=r.fallback,l=n.mode,i=e.child,u=i.sibling;var a={mode:"hidden",children:r.children};return!(l&1)&&n.child!==i?(r=n.child,r.childLanes=0,r.pendingProps=a,n.deletions=null):(r=vn(i,a),r.subtreeFlags=i.subtreeFlags&14680064),u!==null?o=vn(u,o):(o=Pn(o,l,t,null),o.flags|=2),o.return=n,r.return=n,r.sibling=o,n.child=r,r=o,o=n.child,l=e.child.memoizedState,l=l===null?nl(t):{baseLanes:l.baseLanes|t,cachePool:null,transitions:l.transitions},o.memoizedState=l,o.childLanes=e.childLanes&~t,n.memoizedState=el,r}return o=e.child,e=o.sibling,r=vn(o,{mode:"visible",children:r.children}),!(n.mode&1)&&(r.lanes=t),r.return=n,r.sibling=null,e!==null&&(t=n.deletions,t===null?(n.deletions=[e],n.flags|=16):t.push(e)),n.child=r,n.memoizedState=null,r}function $l(e,n){return n=zi({mode:"visible",children:n},e.mode,0,null),n.return=e,e.child=n}function Ir(e,n,t,r){return r!==null&&Rl(r),st(n,e.child,null,t),e=$l(n,n.pendingProps.children),e.flags|=2,n.memoizedState=null,e}function np(e,n,t,r,i,o,l){if(t)return n.flags&256?(n.flags&=-257,r=ho(Error(w(422))),Ir(e,n,l,r)):n.memoizedState!==null?(n.child=e.child,n.flags|=128,null):(o=r.fallback,i=n.mode,r=zi({mode:"visible",children:r.children},i,0,null),o=Pn(o,i,l,null),o.flags|=2,r.return=n,o.return=n,r.sibling=o,n.child=r,n.mode&1&&st(n,e.child,null,l),n.child.memoizedState=nl(l),n.memoizedState=el,o);if(!(n.mode&1))return Ir(e,n,l,null);if(i.data==="$!"){if(r=i.nextSibling&&i.nextSibling.dataset,r)var u=r.dgst;return r=u,o=Error(w(419)),r=ho(o,r,void 0),Ir(e,n,l,r)}if(u=(l&e.childLanes)!==0,fe||u){if(r=G,r!==null){switch(l&-l){case 4:i=2;break;case 16:i=8;break;case 64:case 128:case 256:case 512:case 1024:case 2048:case 4096:case 8192:case 16384:case 32768:case 65536:case 131072:case 262144:case 524288:case 1048576:case 2097152:case 4194304:case 8388608:case 16777216:case 33554432:case 67108864:i=32;break;case 536870912:i=268435456;break;default:i=0}i=i&(r.suspendedLanes|l)?0:i,i!==0&&i!==o.retryLane&&(o.retryLane=i,Ze(e,i),De(r,e,i,-1))}return Gl(),r=ho(Error(w(421))),Ir(e,n,l,r)}return i.data==="$?"?(n.flags|=128,n.child=e.child,n=mp.bind(null,e),i._reactRetry=n,null):(e=o.treeContext,ge=pn(i.nextSibling),ve=n,j=!0,Me=null,e!==null&&(Ce[Ee++]=qe,Ce[Ee++]=Ye,Ce[Ee++]=Mn,qe=e.id,Ye=e.overflow,Mn=n),n=$l(n,r.children),n.flags|=4096,n)}function Oa(e,n,t){e.lanes|=n;var r=e.alternate;r!==null&&(r.lanes|=n),Ko(e.return,n,t)}function go(e,n,t,r,i){var o=e.memoizedState;o===null?e.memoizedState={isBackwards:n,rendering:null,renderingStartTime:0,last:r,tail:t,tailMode:i}:(o.isBackwards=n,o.rendering=null,o.renderingStartTime=0,o.last=r,o.tail=t,o.tailMode=i)}function yc(e,n,t){var r=n.pendingProps,i=r.revealOrder,o=r.tail;if(le(e,n,r.children,t),r=V.current,r&2)r=r&1|2,n.flags|=128;else{if(e!==null&&e.flags&128)e:for(e=n.child;e!==null;){if(e.tag===13)e.memoizedState!==null&&Oa(e,t,n);else if(e.tag===19)Oa(e,t,n);else if(e.child!==null){e.child.return=e,e=e.child;continue}if(e===n)break e;for(;e.sibling===null;){if(e.return===null||e.return===n)break e;e=e.return}e.sibling.return=e.return,e=e.sibling}r&=1}if(D(V,r),!(n.mode&1))n.memoizedState=null;else switch(i){case"forwards":for(t=n.child,i=null;t!==null;)e=t.alternate,e!==null&&si(e)===null&&(i=t),t=t.sibling;t=i,t===null?(i=n.child,n.child=null):(i=t.sibling,t.sibling=null),go(n,!1,i,t,o);break;case"backwards":for(t=null,i=n.child,n.child=null;i!==null;){if(e=i.alternate,e!==null&&si(e)===null){n.child=i;break}e=i.sibling,i.sibling=t,t=i,i=e}go(n,!0,t,null,o);break;case"together":go(n,!1,null,null,void 0);break;default:n.memoizedState=null}return n.child}function $r(e,n){!(n.mode&1)&&e!==null&&(e.alternate=null,n.alternate=null,n.flags|=2)}function Je(e,n,t){if(e!==null&&(n.dependencies=e.dependencies),Dn|=n.lanes,!(t&n.childLanes))return null;if(e!==null&&n.child!==e.child)throw Error(w(153));if(n.child!==null){for(e=n.child,t=vn(e,e.pendingProps),n.child=t,t.return=n;e.sibling!==null;)e=e.sibling,t=t.sibling=vn(e,e.pendingProps),t.return=n;t.sibling=null}return n.child}function tp(e,n,t){switch(n.tag){case 3:gc(n),at();break;case 5:Hs(n);break;case 1:pe(n.type)&&ri(n);break;case 4:Dl(n,n.stateNode.containerInfo);break;case 10:var r=n.type._context,i=n.memoizedProps.value;D(li,r._currentValue),r._currentValue=i;break;case 13:if(r=n.memoizedState,r!==null)return r.dehydrated!==null?(D(V,V.current&1),n.flags|=128,null):t&n.child.childLanes?vc(e,n,t):(D(V,V.current&1),e=Je(e,n,t),e!==null?e.sibling:null);D(V,V.current&1);break;case 19:if(r=(t&n.childLanes)!==0,e.flags&128){if(r)return yc(e,n,t);n.flags|=128}if(i=n.memoizedState,i!==null&&(i.rendering=null,i.tail=null,i.lastEffect=null),D(V,V.current),r)break;return null;case 22:case 23:return n.lanes=0,mc(e,n,t)}return Je(e,n,t)}var xc,tl,wc,kc;xc=function(e,n){for(var t=n.child;t!==null;){if(t.tag===5||t.tag===6)e.appendChild(t.stateNode);else if(t.tag!==4&&t.child!==null){t.child.return=t,t=t.child;continue}if(t===n)break;for(;t.sibling===null;){if(t.return===null||t.return===n)return;t=t.return}t.sibling.return=t.return,t=t.sibling}};tl=function(){};wc=function(e,n,t,r){var i=e.memoizedProps;if(i!==r){e=n.stateNode,Rn($e.current);var o=null;switch(t){case"input":i=Eo(e,i),r=Eo(e,r),o=[];break;case"select":i=B({},i,{value:void 0}),r=B({},r,{value:void 0}),o=[];break;case"textarea":i=zo(e,i),r=zo(e,r),o=[];break;default:typeof i.onClick!="function"&&typeof r.onClick=="function"&&(e.onclick=ni)}Ro(t,r);var l;t=null;for(c in i)if(!r.hasOwnProperty(c)&&i.hasOwnProperty(c)&&i[c]!=null)if(c==="style"){var u=i[c];for(l in u)u.hasOwnProperty(l)&&(t||(t={}),t[l]="")}else c!=="dangerouslySetInnerHTML"&&c!=="children"&&c!=="suppressContentEditableWarning"&&c!=="suppressHydrationWarning"&&c!=="autoFocus"&&(Qt.hasOwnProperty(c)?o||(o=[]):(o=o||[]).push(c,null));for(c in r){var a=r[c];if(u=i!=null?i[c]:void 0,r.hasOwnProperty(c)&&a!==u&&(a!=null||u!=null))if(c==="style")if(u){for(l in u)!u.hasOwnProperty(l)||a&&a.hasOwnProperty(l)||(t||(t={}),t[l]="");for(l in a)a.hasOwnProperty(l)&&u[l]!==a[l]&&(t||(t={}),t[l]=a[l])}else t||(o||(o=[]),o.push(c,t)),t=a;else c==="dangerouslySetInnerHTML"?(a=a?a.__html:void 0,u=u?u.__html:void 0,a!=null&&u!==a&&(o=o||[]).push(c,a)):c==="children"?typeof a!="string"&&typeof a!="number"||(o=o||[]).push(c,""+a):c!=="suppressContentEditableWarning"&&c!=="suppressHydrationWarning"&&(Qt.hasOwnProperty(c)?(a!=null&&c==="onScroll"&&A("scroll",e),o||u===a||(o=[])):(o=o||[]).push(c,a))}t&&(o=o||[]).push("style",t);var c=o;(n.updateQueue=c)&&(n.flags|=4)}};kc=function(e,n,t,r){t!==r&&(n.flags|=4)};function _t(e,n){if(!j)switch(e.tailMode){case"hidden":n=e.tail;for(var t=null;n!==null;)n.alternate!==null&&(t=n),n=n.sibling;t===null?e.tail=null:t.sibling=null;break;case"collapsed":t=e.tail;for(var r=null;t!==null;)t.alternate!==null&&(r=t),t=t.sibling;r===null?n||e.tail===null?e.tail=null:e.tail.sibling=null:r.sibling=null}}function te(e){var n=e.alternate!==null&&e.alternate.child===e.child,t=0,r=0;if(n)for(var i=e.child;i!==null;)t|=i.lanes|i.childLanes,r|=i.subtreeFlags&14680064,r|=i.flags&14680064,i.return=e,i=i.sibling;else for(i=e.child;i!==null;)t|=i.lanes|i.childLanes,r|=i.subtreeFlags,r|=i.flags,i.return=e,i=i.sibling;return e.subtreeFlags|=r,e.childLanes=t,n}function rp(e,n,t){var r=n.pendingProps;switch(Tl(n),n.tag){case 2:case 16:case 15:case 0:case 11:case 7:case 8:case 12:case 9:case 14:return te(n),null;case 1:return pe(n.type)&&ti(),te(n),null;case 3:return r=n.stateNode,ct(),F(de),F(ie),Fl(),r.pendingContext&&(r.context=r.pendingContext,r.pendingContext=null),(e===null||e.child===null)&&(Lr(n)?n.flags|=4:e===null||e.memoizedState.isDehydrated&&!(n.flags&256)||(n.flags|=1024,Me!==null&&(cl(Me),Me=null))),tl(e,n),te(n),null;case 5:Al(n);var i=Rn(bt.current);if(t=n.type,e!==null&&n.stateNode!=null)wc(e,n,t,r,i),e.ref!==n.ref&&(n.flags|=512,n.flags|=2097152);else{if(!r){if(n.stateNode===null)throw Error(w(166));return te(n),null}if(e=Rn($e.current),Lr(n)){r=n.stateNode,t=n.type;var o=n.memoizedProps;switch(r[Qe]=n,r[Zt]=o,e=(n.mode&1)!==0,t){case"dialog":A("cancel",r),A("close",r);break;case"iframe":case"object":case"embed":A("load",r);break;case"video":case"audio":for(i=0;i<Pt.length;i++)A(Pt[i],r);break;case"source":A("error",r);break;case"img":case"image":case"link":A("error",r),A("load",r);break;case"details":A("toggle",r);break;case"input":ju(r,o),A("invalid",r);break;case"select":r._wrapperState={wasMultiple:!!o.multiple},A("invalid",r);break;case"textarea":Vu(r,o),A("invalid",r)}Ro(t,o),i=null;for(var l in o)if(o.hasOwnProperty(l)){var u=o[l];l==="children"?typeof u=="string"?r.textContent!==u&&(o.suppressHydrationWarning!==!0&&Pr(r.textContent,u,e),i=["children",u]):typeof u=="number"&&r.textContent!==""+u&&(o.suppressHydrationWarning!==!0&&Pr(r.textContent,u,e),i=["children",""+u]):Qt.hasOwnProperty(l)&&u!=null&&l==="onScroll"&&A("scroll",r)}switch(t){case"input":xr(r),Uu(r,o,!0);break;case"textarea":xr(r),Qu(r);break;case"select":case"option":break;default:typeof o.onClick=="function"&&(r.onclick=ni)}r=i,n.updateQueue=r,r!==null&&(n.flags|=4)}else{l=i.nodeType===9?i:i.ownerDocument,e==="http://www.w3.org/1999/xhtml"&&(e=Ga(t)),e==="http://www.w3.org/1999/xhtml"?t==="script"?(e=l.createElement("div"),e.innerHTML="<script><\/script>",e=e.removeChild(e.firstChild)):typeof r.is=="string"?e=l.createElement(t,{is:r.is}):(e=l.createElement(t),t==="select"&&(l=e,r.multiple?l.multiple=!0:r.size&&(l.size=r.size))):e=l.createElementNS(e,t),e[Qe]=n,e[Zt]=r,xc(e,n,!1,!1),n.stateNode=e;e:{switch(l=Oo(t,r),t){case"dialog":A("cancel",e),A("close",e),i=r;break;case"iframe":case"object":case"embed":A("load",e),i=r;break;case"video":case"audio":for(i=0;i<Pt.length;i++)A(Pt[i],e);i=r;break;case"source":A("error",e),i=r;break;case"img":case"image":case"link":A("error",e),A("load",e),i=r;break;case"details":A("toggle",e),i=r;break;case"input":ju(e,r),i=Eo(e,r),A("invalid",e);break;case"option":i=r;break;case"select":e._wrapperState={wasMultiple:!!r.multiple},i=B({},r,{value:void 0}),A("invalid",e);break;case"textarea":Vu(e,r),i=zo(e,r),A("invalid",e);break;default:i=r}Ro(t,i),u=i;for(o in u)if(u.hasOwnProperty(o)){var a=u[o];o==="style"?Ja(e,a):o==="dangerouslySetInnerHTML"?(a=a?a.__html:void 0,a!=null&&Xa(e,a)):o==="children"?typeof a=="string"?(t!=="textarea"||a!=="")&&Bt(e,a):typeof a=="number"&&Bt(e,""+a):o!=="suppressContentEditableWarning"&&o!=="suppressHydrationWarning"&&o!=="autoFocus"&&(Qt.hasOwnProperty(o)?a!=null&&o==="onScroll"&&A("scroll",e):a!=null&&pl(e,o,a,l))}switch(t){case"input":xr(e),Uu(e,r,!1);break;case"textarea":xr(e),Qu(e);break;case"option":r.value!=null&&e.setAttribute("value",""+yn(r.value));break;case"select":e.multiple=!!r.multiple,o=r.value,o!=null?et(e,!!r.multiple,o,!1):r.defaultValue!=null&&et(e,!!r.multiple,r.defaultValue,!0);break;default:typeof i.onClick=="function"&&(e.onclick=ni)}switch(t){case"button":case"input":case"select":case"textarea":r=!!r.autoFocus;break e;case"img":r=!0;break e;default:r=!1}}r&&(n.flags|=4)}n.ref!==null&&(n.flags|=512,n.flags|=2097152)}return te(n),null;case 6:if(e&&n.stateNode!=null)kc(e,n,e.memoizedProps,r);else{if(typeof r!="string"&&n.stateNode===null)throw Error(w(166));if(t=Rn(bt.current),Rn($e.current),Lr(n)){if(r=n.stateNode,t=n.memoizedProps,r[Qe]=n,(o=r.nodeValue!==t)&&(e=ve,e!==null))switch(e.tag){case 3:Pr(r.nodeValue,t,(e.mode&1)!==0);break;case 5:e.memoizedProps.suppressHydrationWarning!==!0&&Pr(r.nodeValue,t,(e.mode&1)!==0)}o&&(n.flags|=4)}else r=(t.nodeType===9?t:t.ownerDocument).createTextNode(r),r[Qe]=n,n.stateNode=r}return te(n),null;case 13:if(F(V),r=n.memoizedState,e===null||e.memoizedState!==null&&e.memoizedState.dehydrated!==null){if(j&&ge!==null&&n.mode&1&&!(n.flags&128))Us(),at(),n.flags|=98560,o=!1;else if(o=Lr(n),r!==null&&r.dehydrated!==null){if(e===null){if(!o)throw Error(w(318));if(o=n.memoizedState,o=o!==null?o.dehydrated:null,!o)throw Error(w(317));o[Qe]=n}else at(),!(n.flags&128)&&(n.memoizedState=null),n.flags|=4;te(n),o=!1}else Me!==null&&(cl(Me),Me=null),o=!0;if(!o)return n.flags&65536?n:null}return n.flags&128?(n.lanes=t,n):(r=r!==null,r!==(e!==null&&e.memoizedState!==null)&&r&&(n.child.flags|=8192,n.mode&1&&(e===null||V.current&1?Y===0&&(Y=3):Gl())),n.updateQueue!==null&&(n.flags|=4),te(n),null);case 4:return ct(),tl(e,n),e===null&&Gt(n.stateNode.containerInfo),te(n),null;case 10:return Ll(n.type._context),te(n),null;case 17:return pe(n.type)&&ti(),te(n),null;case 19:if(F(V),o=n.memoizedState,o===null)return te(n),null;if(r=(n.flags&128)!==0,l=o.rendering,l===null)if(r)_t(o,!1);else{if(Y!==0||e!==null&&e.flags&128)for(e=n.child;e!==null;){if(l=si(e),l!==null){for(n.flags|=128,_t(o,!1),r=l.updateQueue,r!==null&&(n.updateQueue=r,n.flags|=4),n.subtreeFlags=0,r=t,t=n.child;t!==null;)o=t,e=r,o.flags&=14680066,l=o.alternate,l===null?(o.childLanes=0,o.lanes=e,o.child=null,o.subtreeFlags=0,o.memoizedProps=null,o.memoizedState=null,o.updateQueue=null,o.dependencies=null,o.stateNode=null):(o.childLanes=l.childLanes,o.lanes=l.lanes,o.child=l.child,o.subtreeFlags=0,o.deletions=null,o.memoizedProps=l.memoizedProps,o.memoizedState=l.memoizedState,o.updateQueue=l.updateQueue,o.type=l.type,e=l.dependencies,o.dependencies=e===null?null:{lanes:e.lanes,firstContext:e.firstContext}),t=t.sibling;return D(V,V.current&1|2),n.child}e=e.sibling}o.tail!==null&&H()>dt&&(n.flags|=128,r=!0,_t(o,!1),n.lanes=4194304)}else{if(!r)if(e=si(l),e!==null){if(n.flags|=128,r=!0,t=e.updateQueue,t!==null&&(n.updateQueue=t,n.flags|=4),_t(o,!0),o.tail===null&&o.tailMode==="hidden"&&!l.alternate&&!j)return te(n),null}else 2*H()-o.renderingStartTime>dt&&t!==1073741824&&(n.flags|=128,r=!0,_t(o,!1),n.lanes=4194304);o.isBackwards?(l.sibling=n.child,n.child=l):(t=o.last,t!==null?t.sibling=l:n.child=l,o.last=l)}return o.tail!==null?(n=o.tail,o.rendering=n,o.tail=n.sibling,o.renderingStartTime=H(),n.sibling=null,t=V.current,D(V,r?t&1|2:t&1),n):(te(n),null);case 22:case 23:return Kl(),r=n.memoizedState!==null,e!==null&&e.memoizedState!==null!==r&&(n.flags|=8192),r&&n.mode&1?he&1073741824&&(te(n),n.subtreeFlags&6&&(n.flags|=8192)):te(n),null;case 24:return null;case 25:return null}throw Error(w(156,n.tag))}function ip(e,n){switch(Tl(n),n.tag){case 1:return pe(n.type)&&ti(),e=n.flags,e&65536?(n.flags=e&-65537|128,n):null;case 3:return ct(),F(de),F(ie),Fl(),e=n.flags,e&65536&&!(e&128)?(n.flags=e&-65537|128,n):null;case 5:return Al(n),null;case 13:if(F(V),e=n.memoizedState,e!==null&&e.dehydrated!==null){if(n.alternate===null)throw Error(w(340));at()}return e=n.flags,e&65536?(n.flags=e&-65537|128,n):null;case 19:return F(V),null;case 4:return ct(),null;case 10:return Ll(n.type._context),null;case 22:case 23:return Kl(),null;case 24:return null;default:return null}}var Dr=!1,re=!1,op=typeof WeakSet=="function"?WeakSet:Set,E=null;function Jn(e,n){var t=e.ref;if(t!==null)if(typeof t=="function")try{t(null)}catch(r){$(e,n,r)}else t.current=null}function rl(e,n,t){try{t()}catch(r){$(e,n,r)}}var Pa=!1;function lp(e,n){if(Vo=Jr,e=Ns(),Nl(e)){if("selectionStart"in e)var t={start:e.selectionStart,end:e.selectionEnd};else e:{t=(t=e.ownerDocument)&&t.defaultView||window;var r=t.getSelection&&t.getSelection();if(r&&r.rangeCount!==0){t=r.anchorNode;var i=r.anchorOffset,o=r.focusNode;r=r.focusOffset;try{t.nodeType,o.nodeType}catch{t=null;break e}var l=0,u=-1,a=-1,c=0,g=0,m=e,p=null;n:for(;;){for(var h;m!==t||i!==0&&m.nodeType!==3||(u=l+i),m!==o||r!==0&&m.nodeType!==3||(a=l+r),m.nodeType===3&&(l+=m.nodeValue.length),(h=m.firstChild)!==null;)p=m,m=h;for(;;){if(m===e)break n;if(p===t&&++c===i&&(u=l),p===o&&++g===r&&(a=l),(h=m.nextSibling)!==null)break;m=p,p=m.parentNode}m=h}t=u===-1||a===-1?null:{start:u,end:a}}else t=null}t=t||{start:0,end:0}}else t=null;for(Qo={focusedElem:e,selectionRange:t},Jr=!1,E=n;E!==null;)if(n=E,e=n.child,(n.subtreeFlags&1028)!==0&&e!==null)e.return=n,E=e;else for(;E!==null;){n=E;try{var v=n.alternate;if(n.flags&1024)switch(n.tag){case 0:case 11:case 15:break;case 1:if(v!==null){var y=v.memoizedProps,z=v.memoizedState,f=n.stateNode,s=f.getSnapshotBeforeUpdate(n.elementType===n.type?y:Pe(n.type,y),z);f.__reactInternalSnapshotBeforeUpdate=s}break;case 3:var d=n.stateNode.containerInfo;d.nodeType===1?d.textContent="":d.nodeType===9&&d.documentElement&&d.removeChild(d.documentElement);break;case 5:case 6:case 4:case 17:break;default:throw Error(w(163))}}catch(x){$(n,n.return,x)}if(e=n.sibling,e!==null){e.return=n.return,E=e;break}E=n.return}return v=Pa,Pa=!1,v}function jt(e,n,t){var r=n.updateQueue;if(r=r!==null?r.lastEffect:null,r!==null){var i=r=r.next;do{if((i.tag&e)===e){var o=i.destroy;i.destroy=void 0,o!==void 0&&rl(n,t,o)}i=i.next}while(i!==r)}}function _i(e,n){if(n=n.updateQueue,n=n!==null?n.lastEffect:null,n!==null){var t=n=n.next;do{if((t.tag&e)===e){var r=t.create;t.destroy=r()}t=t.next}while(t!==n)}}function il(e){var n=e.ref;if(n!==null){var t=e.stateNode;switch(e.tag){case 5:e=t;break;default:e=t}typeof n=="function"?n(e):n.current=e}}function Sc(e){var n=e.alternate;n!==null&&(e.alternate=null,Sc(n)),e.child=null,e.deletions=null,e.sibling=null,e.tag===5&&(n=e.stateNode,n!==null&&(delete n[Qe],delete n[Zt],delete n[Ho],delete n[Bd],delete n[$d])),e.stateNode=null,e.return=null,e.dependencies=null,e.memoizedProps=null,e.memoizedState=null,e.pendingProps=null,e.stateNode=null,e.updateQueue=null}function Cc(e){return e.tag===5||e.tag===3||e.tag===4}function La(e){e:for(;;){for(;e.sibling===null;){if(e.return===null||Cc(e.return))return null;e=e.return}for(e.sibling.return=e.return,e=e.sibling;e.tag!==5&&e.tag!==6&&e.tag!==18;){if(e.flags&2||e.child===null||e.tag===4)continue e;e.child.return=e,e=e.child}if(!(e.flags&2))return e.stateNode}}function ol(e,n,t){var r=e.tag;if(r===5||r===6)e=e.stateNode,n?t.nodeType===8?t.parentNode.insertBefore(e,n):t.insertBefore(e,n):(t.nodeType===8?(n=t.parentNode,n.insertBefore(e,t)):(n=t,n.appendChild(e)),t=t._reactRootContainer,t!=null||n.onclick!==null||(n.onclick=ni));else if(r!==4&&(e=e.child,e!==null))for(ol(e,n,t),e=e.sibling;e!==null;)ol(e,n,t),e=e.sibling}function ll(e,n,t){var r=e.tag;if(r===5||r===6)e=e.stateNode,n?t.insertBefore(e,n):t.appendChild(e);else if(r!==4&&(e=e.child,e!==null))for(ll(e,n,t),e=e.sibling;e!==null;)ll(e,n,t),e=e.sibling}var Z=null,Le=!1;function tn(e,n,t){for(t=t.child;t!==null;)Ec(e,n,t),t=t.sibling}function Ec(e,n,t){if(Be&&typeof Be.onCommitFiberUnmount=="function")try{Be.onCommitFiberUnmount(vi,t)}catch{}switch(t.tag){case 5:re||Jn(t,n);case 6:var r=Z,i=Le;Z=null,tn(e,n,t),Z=r,Le=i,Z!==null&&(Le?(e=Z,t=t.stateNode,e.nodeType===8?e.parentNode.removeChild(t):e.removeChild(t)):Z.removeChild(t.stateNode));break;case 18:Z!==null&&(Le?(e=Z,t=t.stateNode,e.nodeType===8?ao(e.parentNode,t):e.nodeType===1&&ao(e,t),qt(e)):ao(Z,t.stateNode));break;case 4:r=Z,i=Le,Z=t.stateNode.containerInfo,Le=!0,tn(e,n,t),Z=r,Le=i;break;case 0:case 11:case 14:case 15:if(!re&&(r=t.updateQueue,r!==null&&(r=r.lastEffect,r!==null))){i=r=r.next;do{var o=i,l=o.destroy;o=o.tag,l!==void 0&&(o&2||o&4)&&rl(t,n,l),i=i.next}while(i!==r)}tn(e,n,t);break;case 1:if(!re&&(Jn(t,n),r=t.stateNode,typeof r.componentWillUnmount=="function"))try{r.props=t.memoizedProps,r.state=t.memoizedState,r.componentWillUnmount()}catch(u){$(t,n,u)}tn(e,n,t);break;case 21:tn(e,n,t);break;case 22:t.mode&1?(re=(r=re)||t.memoizedState!==null,tn(e,n,t),re=r):tn(e,n,t);break;default:tn(e,n,t)}}function Ma(e){var n=e.updateQueue;if(n!==null){e.updateQueue=null;var t=e.stateNode;t===null&&(t=e.stateNode=new op),n.forEach(function(r){var i=hp.bind(null,e,r);t.has(r)||(t.add(r),r.then(i,i))})}}function Oe(e,n){var t=n.deletions;if(t!==null)for(var r=0;r<t.length;r++){var i=t[r];try{var o=e,l=n,u=l;e:for(;u!==null;){switch(u.tag){case 5:Z=u.stateNode,Le=!1;break e;case 3:Z=u.stateNode.containerInfo,Le=!0;break e;case 4:Z=u.stateNode.containerInfo,Le=!0;break e}u=u.return}if(Z===null)throw Error(w(160));Ec(o,l,i),Z=null,Le=!1;var a=i.alternate;a!==null&&(a.return=null),i.return=null}catch(c){$(i,n,c)}}if(n.subtreeFlags&12854)for(n=n.child;n!==null;)_c(n,e),n=n.sibling}function _c(e,n){var t=e.alternate,r=e.flags;switch(e.tag){case 0:case 11:case 14:case 15:if(Oe(n,e),Ue(e),r&4){try{jt(3,e,e.return),_i(3,e)}catch(y){$(e,e.return,y)}try{jt(5,e,e.return)}catch(y){$(e,e.return,y)}}break;case 1:Oe(n,e),Ue(e),r&512&&t!==null&&Jn(t,t.return);break;case 5:if(Oe(n,e),Ue(e),r&512&&t!==null&&Jn(t,t.return),e.flags&32){var i=e.stateNode;try{Bt(i,"")}catch(y){$(e,e.return,y)}}if(r&4&&(i=e.stateNode,i!=null)){var o=e.memoizedProps,l=t!==null?t.memoizedProps:o,u=e.type,a=e.updateQueue;if(e.updateQueue=null,a!==null)try{u==="input"&&o.type==="radio"&&o.name!=null&&Ya(i,o),Oo(u,l);var c=Oo(u,o);for(l=0;l<a.length;l+=2){var g=a[l],m=a[l+1];g==="style"?Ja(i,m):g==="dangerouslySetInnerHTML"?Xa(i,m):g==="children"?Bt(i,m):pl(i,g,m,c)}switch(u){case"input":_o(i,o);break;case"textarea":Ka(i,o);break;case"select":var p=i._wrapperState.wasMultiple;i._wrapperState.wasMultiple=!!o.multiple;var h=o.value;h!=null?et(i,!!o.multiple,h,!1):p!==!!o.multiple&&(o.defaultValue!=null?et(i,!!o.multiple,o.defaultValue,!0):et(i,!!o.multiple,o.multiple?[]:"",!1))}i[Zt]=o}catch(y){$(e,e.return,y)}}break;case 6:if(Oe(n,e),Ue(e),r&4){if(e.stateNode===null)throw Error(w(162));i=e.stateNode,o=e.memoizedProps;try{i.nodeValue=o}catch(y){$(e,e.return,y)}}break;case 3:if(Oe(n,e),Ue(e),r&4&&t!==null&&t.memoizedState.isDehydrated)try{qt(n.containerInfo)}catch(y){$(e,e.return,y)}break;case 4:Oe(n,e),Ue(e);break;case 13:Oe(n,e),Ue(e),i=e.child,i.flags&8192&&(o=i.memoizedState!==null,i.stateNode.isHidden=o,!o||i.alternate!==null&&i.alternate.memoizedState!==null||(ql=H())),r&4&&Ma(e);break;case 22:if(g=t!==null&&t.memoizedState!==null,e.mode&1?(re=(c=re)||g,Oe(n,e),re=c):Oe(n,e),Ue(e),r&8192){if(c=e.memoizedState!==null,(e.stateNode.isHidden=c)&&!g&&e.mode&1)for(E=e,g=e.child;g!==null;){for(m=E=g;E!==null;){switch(p=E,h=p.child,p.tag){case 0:case 11:case 14:case 15:jt(4,p,p.return);break;case 1:Jn(p,p.return);var v=p.stateNode;if(typeof v.componentWillUnmount=="function"){r=p,t=p.return;try{n=r,v.props=n.memoizedProps,v.state=n.memoizedState,v.componentWillUnmount()}catch(y){$(r,t,y)}}break;case 5:Jn(p,p.return);break;case 22:if(p.memoizedState!==null){Da(m);continue}}h!==null?(h.return=p,E=h):Da(m)}g=g.sibling}e:for(g=null,m=e;;){if(m.tag===5){if(g===null){g=m;try{i=m.stateNode,c?(o=i.style,typeof o.setProperty=="function"?o.setProperty("display","none","important"):o.display="none"):(u=m.stateNode,a=m.memoizedProps.style,l=a!=null&&a.hasOwnProperty("display")?a.display:null,u.style.display=Za("display",l))}catch(y){$(e,e.return,y)}}}else if(m.tag===6){if(g===null)try{m.stateNode.nodeValue=c?"":m.memoizedProps}catch(y){$(e,e.return,y)}}else if((m.tag!==22&&m.tag!==23||m.memoizedState===null||m===e)&&m.child!==null){m.child.return=m,m=m.child;continue}if(m===e)break e;for(;m.sibling===null;){if(m.return===null||m.return===e)break e;g===m&&(g=null),m=m.return}g===m&&(g=null),m.sibling.return=m.return,m=m.sibling}}break;case 19:Oe(n,e),Ue(e),r&4&&Ma(e);break;case 21:break;default:Oe(n,e),Ue(e)}}function Ue(e){var n=e.flags;if(n&2){try{e:{for(var t=e.return;t!==null;){if(Cc(t)){var r=t;break e}t=t.return}throw Error(w(160))}switch(r.tag){case 5:var i=r.stateNode;r.flags&32&&(Bt(i,""),r.flags&=-33);var o=La(e);ll(e,o,i);break;case 3:case 4:var l=r.stateNode.containerInfo,u=La(e);ol(e,u,l);break;default:throw Error(w(161))}}catch(a){$(e,e.return,a)}e.flags&=-3}n&4096&&(e.flags&=-4097)}function up(e,n,t){E=e,Nc(e,n,t)}function Nc(e,n,t){for(var r=(e.mode&1)!==0;E!==null;){var i=E,o=i.child;if(i.tag===22&&r){var l=i.memoizedState!==null||Dr;if(!l){var u=i.alternate,a=u!==null&&u.memoizedState!==null||re;u=Dr;var c=re;if(Dr=l,(re=a)&&!c)for(E=i;E!==null;)l=E,a=l.child,l.tag===22&&l.memoizedState!==null?Aa(i):a!==null?(a.return=l,E=a):Aa(i);for(;o!==null;)E=o,Nc(o,n,t),o=o.sibling;E=i,Dr=u,re=c}Ia(e,n,t)}else i.subtreeFlags&8772&&o!==null?(o.return=i,E=o):Ia(e,n,t)}}function Ia(e){for(;E!==null;){var n=E;if(n.flags&8772){var t=n.alternate;try{if(n.flags&8772)switch(n.tag){case 0:case 11:case 15:re||_i(5,n);break;case 1:var r=n.stateNode;if(n.flags&4&&!re)if(t===null)r.componentDidMount();else{var i=n.elementType===n.type?t.memoizedProps:Pe(n.type,t.memoizedProps);r.componentDidUpdate(i,t.memoizedState,r.__reactInternalSnapshotBeforeUpdate)}var o=n.updateQueue;o!==null&&ya(n,o,r);break;case 3:var l=n.updateQueue;if(l!==null){if(t=null,n.child!==null)switch(n.child.tag){case 5:t=n.child.stateNode;break;case 1:t=n.child.stateNode}ya(n,l,t)}break;case 5:var u=n.stateNode;if(t===null&&n.flags&4){t=u;var a=n.memoizedProps;switch(n.type){case"button":case"input":case"select":case"textarea":a.autoFocus&&t.focus();break;case"img":a.src&&(t.src=a.src)}}break;case 6:break;case 4:break;case 12:break;case 13:if(n.memoizedState===null){var c=n.alternate;if(c!==null){var g=c.memoizedState;if(g!==null){var m=g.dehydrated;m!==null&&qt(m)}}}break;case 19:case 17:case 21:case 22:case 23:case 25:break;default:throw Error(w(163))}re||n.flags&512&&il(n)}catch(p){$(n,n.return,p)}}if(n===e){E=null;break}if(t=n.sibling,t!==null){t.return=n.return,E=t;break}E=n.return}}function Da(e){for(;E!==null;){var n=E;if(n===e){E=null;break}var t=n.sibling;if(t!==null){t.return=n.return,E=t;break}E=n.return}}function Aa(e){for(;E!==null;){var n=E;try{switch(n.tag){case 0:case 11:case 15:var t=n.return;try{_i(4,n)}catch(a){$(n,t,a)}break;case 1:var r=n.stateNode;if(typeof r.componentDidMount=="function"){var i=n.return;try{r.componentDidMount()}catch(a){$(n,i,a)}}var o=n.return;try{il(n)}catch(a){$(n,o,a)}break;case 5:var l=n.return;try{il(n)}catch(a){$(n,l,a)}}}catch(a){$(n,n.return,a)}if(n===e){E=null;break}var u=n.sibling;if(u!==null){u.return=n.return,E=u;break}E=n.return}}var ap=Math.ceil,di=be.ReactCurrentDispatcher,Hl=be.ReactCurrentOwner,Ne=be.ReactCurrentBatchConfig,O=0,G=null,W=null,J=0,he=0,bn=kn(0),Y=0,rr=null,Dn=0,Ni=0,Wl=0,Ut=null,ce=null,ql=0,dt=1/0,He=null,pi=!1,ul=null,hn=null,Ar=!1,sn=null,mi=0,Vt=0,al=null,Hr=-1,Wr=0;function ue(){return O&6?H():Hr!==-1?Hr:Hr=H()}function gn(e){return e.mode&1?O&2&&J!==0?J&-J:Wd.transition!==null?(Wr===0&&(Wr=cs()),Wr):(e=L,e!==0||(e=window.event,e=e===void 0?16:vs(e.type)),e):1}function De(e,n,t,r){if(50<Vt)throw Vt=0,al=null,Error(w(185));ir(e,t,r),(!(O&2)||e!==G)&&(e===G&&(!(O&2)&&(Ni|=t),Y===4&&un(e,J)),me(e,r),t===1&&O===0&&!(n.mode&1)&&(dt=H()+500,Si&&Sn()))}function me(e,n){var t=e.callbackNode;Yf(e,n);var r=Zr(e,e===G?J:0);if(r===0)t!==null&&Hu(t),e.callbackNode=null,e.callbackPriority=0;else if(n=r&-r,e.callbackPriority!==n){if(t!=null&&Hu(t),n===1)e.tag===0?Hd(Fa.bind(null,e)):As(Fa.bind(null,e)),Vd(function(){!(O&6)&&Sn()}),t=null;else{switch(fs(r)){case 1:t=yl;break;case 4:t=as;break;case 16:t=Xr;break;case 536870912:t=ss;break;default:t=Xr}t=Ic(t,zc.bind(null,e))}e.callbackPriority=n,e.callbackNode=t}}function zc(e,n){if(Hr=-1,Wr=0,O&6)throw Error(w(327));var t=e.callbackNode;if(ot()&&e.callbackNode!==t)return null;var r=Zr(e,e===G?J:0);if(r===0)return null;if(r&30||r&e.expiredLanes||n)n=hi(e,r);else{n=r;var i=O;O|=2;var o=Rc();(G!==e||J!==n)&&(He=null,dt=H()+500,On(e,n));do try{fp();break}catch(u){Tc(e,u)}while(!0);Pl(),di.current=o,O=i,W!==null?n=0:(G=null,J=0,n=Y)}if(n!==0){if(n===2&&(i=Do(e),i!==0&&(r=i,n=sl(e,i))),n===1)throw t=rr,On(e,0),un(e,r),me(e,H()),t;if(n===6)un(e,r);else{if(i=e.current.alternate,!(r&30)&&!sp(i)&&(n=hi(e,r),n===2&&(o=Do(e),o!==0&&(r=o,n=sl(e,o))),n===1))throw t=rr,On(e,0),un(e,r),me(e,H()),t;switch(e.finishedWork=i,e.finishedLanes=r,n){case 0:case 1:throw Error(w(345));case 2:Nn(e,ce,He);break;case 3:if(un(e,r),(r&130023424)===r&&(n=ql+500-H(),10<n)){if(Zr(e,0)!==0)break;if(i=e.suspendedLanes,(i&r)!==r){ue(),e.pingedLanes|=e.suspendedLanes&i;break}e.timeoutHandle=$o(Nn.bind(null,e,ce,He),n);break}Nn(e,ce,He);break;case 4:if(un(e,r),(r&4194240)===r)break;for(n=e.eventTimes,i=-1;0<r;){var l=31-Ie(r);o=1<<l,l=n[l],l>i&&(i=l),r&=~o}if(r=i,r=H()-r,r=(120>r?120:480>r?480:1080>r?1080:1920>r?1920:3e3>r?3e3:4320>r?4320:1960*ap(r/1960))-r,10<r){e.timeoutHandle=$o(Nn.bind(null,e,ce,He),r);break}Nn(e,ce,He);break;case 5:Nn(e,ce,He);break;default:throw Error(w(329))}}}return me(e,H()),e.callbackNode===t?zc.bind(null,e):null}function sl(e,n){var t=Ut;return e.current.memoizedState.isDehydrated&&(On(e,n).flags|=256),e=hi(e,n),e!==2&&(n=ce,ce=t,n!==null&&cl(n)),e}function cl(e){ce===null?ce=e:ce.push.apply(ce,e)}function sp(e){for(var n=e;;){if(n.flags&16384){var t=n.updateQueue;if(t!==null&&(t=t.stores,t!==null))for(var r=0;r<t.length;r++){var i=t[r],o=i.getSnapshot;i=i.value;try{if(!Ae(o(),i))return!1}catch{return!1}}}if(t=n.child,n.subtreeFlags&16384&&t!==null)t.return=n,n=t;else{if(n===e)break;for(;n.sibling===null;){if(n.return===null||n.return===e)return!0;n=n.return}n.sibling.return=n.return,n=n.sibling}}return!0}function un(e,n){for(n&=~Wl,n&=~Ni,e.suspendedLanes|=n,e.pingedLanes&=~n,e=e.expirationTimes;0<n;){var t=31-Ie(n),r=1<<t;e[t]=-1,n&=~r}}function Fa(e){if(O&6)throw Error(w(327));ot();var n=Zr(e,0);if(!(n&1))return me(e,H()),null;var t=hi(e,n);if(e.tag!==0&&t===2){var r=Do(e);r!==0&&(n=r,t=sl(e,r))}if(t===1)throw t=rr,On(e,0),un(e,n),me(e,H()),t;if(t===6)throw Error(w(345));return e.finishedWork=e.current.alternate,e.finishedLanes=n,Nn(e,ce,He),me(e,H()),null}function Yl(e,n){var t=O;O|=1;try{return e(n)}finally{O=t,O===0&&(dt=H()+500,Si&&Sn())}}function An(e){sn!==null&&sn.tag===0&&!(O&6)&&ot();var n=O;O|=1;var t=Ne.transition,r=L;try{if(Ne.transition=null,L=1,e)return e()}finally{L=r,Ne.transition=t,O=n,!(O&6)&&Sn()}}function Kl(){he=bn.current,F(bn)}function On(e,n){e.finishedWork=null,e.finishedLanes=0;var t=e.timeoutHandle;if(t!==-1&&(e.timeoutHandle=-1,Ud(t)),W!==null)for(t=W.return;t!==null;){var r=t;switch(Tl(r),r.tag){case 1:r=r.type.childContextTypes,r!=null&&ti();break;case 3:ct(),F(de),F(ie),Fl();break;case 5:Al(r);break;case 4:ct();break;case 13:F(V);break;case 19:F(V);break;case 10:Ll(r.type._context);break;case 22:case 23:Kl()}t=t.return}if(G=e,W=e=vn(e.current,null),J=he=n,Y=0,rr=null,Wl=Ni=Dn=0,ce=Ut=null,Tn!==null){for(n=0;n<Tn.length;n++)if(t=Tn[n],r=t.interleaved,r!==null){t.interleaved=null;var i=r.next,o=t.pending;if(o!==null){var l=o.next;o.next=i,r.next=l}t.pending=r}Tn=null}return e}function Tc(e,n){do{var t=W;try{if(Pl(),Qr.current=fi,ci){for(var r=Q.memoizedState;r!==null;){var i=r.queue;i!==null&&(i.pending=null),r=r.next}ci=!1}if(In=0,K=q=Q=null,Ft=!1,er=0,Hl.current=null,t===null||t.return===null){Y=1,rr=n,W=null;break}e:{var o=e,l=t.return,u=t,a=n;if(n=J,u.flags|=32768,a!==null&&typeof a=="object"&&typeof a.then=="function"){var c=a,g=u,m=g.tag;if(!(g.mode&1)&&(m===0||m===11||m===15)){var p=g.alternate;p?(g.updateQueue=p.updateQueue,g.memoizedState=p.memoizedState,g.lanes=p.lanes):(g.updateQueue=null,g.memoizedState=null)}var h=Ea(l);if(h!==null){h.flags&=-257,_a(h,l,u,o,n),h.mode&1&&Ca(o,c,n),n=h,a=c;var v=n.updateQueue;if(v===null){var y=new Set;y.add(a),n.updateQueue=y}else v.add(a);break e}else{if(!(n&1)){Ca(o,c,n),Gl();break e}a=Error(w(426))}}else if(j&&u.mode&1){var z=Ea(l);if(z!==null){!(z.flags&65536)&&(z.flags|=256),_a(z,l,u,o,n),Rl(ft(a,u));break e}}o=a=ft(a,u),Y!==4&&(Y=2),Ut===null?Ut=[o]:Ut.push(o),o=l;do{switch(o.tag){case 3:o.flags|=65536,n&=-n,o.lanes|=n;var f=fc(o,a,n);va(o,f);break e;case 1:u=a;var s=o.type,d=o.stateNode;if(!(o.flags&128)&&(typeof s.getDerivedStateFromError=="function"||d!==null&&typeof d.componentDidCatch=="function"&&(hn===null||!hn.has(d)))){o.flags|=65536,n&=-n,o.lanes|=n;var x=dc(o,u,n);va(o,x);break e}}o=o.return}while(o!==null)}Pc(t)}catch(k){n=k,W===t&&t!==null&&(W=t=t.return);continue}break}while(!0)}function Rc(){var e=di.current;return di.current=fi,e===null?fi:e}function Gl(){(Y===0||Y===3||Y===2)&&(Y=4),G===null||!(Dn&268435455)&&!(Ni&268435455)||un(G,J)}function hi(e,n){var t=O;O|=2;var r=Rc();(G!==e||J!==n)&&(He=null,On(e,n));do try{cp();break}catch(i){Tc(e,i)}while(!0);if(Pl(),O=t,di.current=r,W!==null)throw Error(w(261));return G=null,J=0,Y}function cp(){for(;W!==null;)Oc(W)}function fp(){for(;W!==null&&!jf();)Oc(W)}function Oc(e){var n=Mc(e.alternate,e,he);e.memoizedProps=e.pendingProps,n===null?Pc(e):W=n,Hl.current=null}function Pc(e){var n=e;do{var t=n.alternate;if(e=n.return,n.flags&32768){if(t=ip(t,n),t!==null){t.flags&=32767,W=t;return}if(e!==null)e.flags|=32768,e.subtreeFlags=0,e.deletions=null;else{Y=6,W=null;return}}else if(t=rp(t,n,he),t!==null){W=t;return}if(n=n.sibling,n!==null){W=n;return}W=n=e}while(n!==null);Y===0&&(Y=5)}function Nn(e,n,t){var r=L,i=Ne.transition;try{Ne.transition=null,L=1,dp(e,n,t,r)}finally{Ne.transition=i,L=r}return null}function dp(e,n,t,r){do ot();while(sn!==null);if(O&6)throw Error(w(327));t=e.finishedWork;var i=e.finishedLanes;if(t===null)return null;if(e.finishedWork=null,e.finishedLanes=0,t===e.current)throw Error(w(177));e.callbackNode=null,e.callbackPriority=0;var o=t.lanes|t.childLanes;if(Kf(e,o),e===G&&(W=G=null,J=0),!(t.subtreeFlags&2064)&&!(t.flags&2064)||Ar||(Ar=!0,Ic(Xr,function(){return ot(),null})),o=(t.flags&15990)!==0,t.subtreeFlags&15990||o){o=Ne.transition,Ne.transition=null;var l=L;L=1;var u=O;O|=4,Hl.current=null,lp(e,t),_c(t,e),Id(Qo),Jr=!!Vo,Qo=Vo=null,e.current=t,up(t,e,i),Uf(),O=u,L=l,Ne.transition=o}else e.current=t;if(Ar&&(Ar=!1,sn=e,mi=i),o=e.pendingLanes,o===0&&(hn=null),Bf(t.stateNode,r),me(e,H()),n!==null)for(r=e.onRecoverableError,t=0;t<n.length;t++)i=n[t],r(i.value,{componentStack:i.stack,digest:i.digest});if(pi)throw pi=!1,e=ul,ul=null,e;return mi&1&&e.tag!==0&&ot(),o=e.pendingLanes,o&1?e===al?Vt++:(Vt=0,al=e):Vt=0,Sn(),null}function ot(){if(sn!==null){var e=fs(mi),n=Ne.transition,t=L;try{if(Ne.transition=null,L=16>e?16:e,sn===null)var r=!1;else{if(e=sn,sn=null,mi=0,O&6)throw Error(w(331));var i=O;for(O|=4,E=e.current;E!==null;){var o=E,l=o.child;if(E.flags&16){var u=o.deletions;if(u!==null){for(var a=0;a<u.length;a++){var c=u[a];for(E=c;E!==null;){var g=E;switch(g.tag){case 0:case 11:case 15:jt(8,g,o)}var m=g.child;if(m!==null)m.return=g,E=m;else for(;E!==null;){g=E;var p=g.sibling,h=g.return;if(Sc(g),g===c){E=null;break}if(p!==null){p.return=h,E=p;break}E=h}}}var v=o.alternate;if(v!==null){var y=v.child;if(y!==null){v.child=null;do{var z=y.sibling;y.sibling=null,y=z}while(y!==null)}}E=o}}if(o.subtreeFlags&2064&&l!==null)l.return=o,E=l;else e:for(;E!==null;){if(o=E,o.flags&2048)switch(o.tag){case 0:case 11:case 15:jt(9,o,o.return)}var f=o.sibling;if(f!==null){f.return=o.return,E=f;break e}E=o.return}}var s=e.current;for(E=s;E!==null;){l=E;var d=l.child;if(l.subtreeFlags&2064&&d!==null)d.return=l,E=d;else e:for(l=s;E!==null;){if(u=E,u.flags&2048)try{switch(u.tag){case 0:case 11:case 15:_i(9,u)}}catch(k){$(u,u.return,k)}if(u===l){E=null;break e}var x=u.sibling;if(x!==null){x.return=u.return,E=x;break e}E=u.return}}if(O=i,Sn(),Be&&typeof Be.onPostCommitFiberRoot=="function")try{Be.onPostCommitFiberRoot(vi,e)}catch{}r=!0}return r}finally{L=t,Ne.transition=n}}return!1}function ja(e,n,t){n=ft(t,n),n=fc(e,n,1),e=mn(e,n,1),n=ue(),e!==null&&(ir(e,1,n),me(e,n))}function $(e,n,t){if(e.tag===3)ja(e,e,t);else for(;n!==null;){if(n.tag===3){ja(n,e,t);break}else if(n.tag===1){var r=n.stateNode;if(typeof n.type.getDerivedStateFromError=="function"||typeof r.componentDidCatch=="function"&&(hn===null||!hn.has(r))){e=ft(t,e),e=dc(n,e,1),n=mn(n,e,1),e=ue(),n!==null&&(ir(n,1,e),me(n,e));break}}n=n.return}}function pp(e,n,t){var r=e.pingCache;r!==null&&r.delete(n),n=ue(),e.pingedLanes|=e.suspendedLanes&t,G===e&&(J&t)===t&&(Y===4||Y===3&&(J&130023424)===J&&500>H()-ql?On(e,0):Wl|=t),me(e,n)}function Lc(e,n){n===0&&(e.mode&1?(n=Sr,Sr<<=1,!(Sr&130023424)&&(Sr=4194304)):n=1);var t=ue();e=Ze(e,n),e!==null&&(ir(e,n,t),me(e,t))}function mp(e){var n=e.memoizedState,t=0;n!==null&&(t=n.retryLane),Lc(e,t)}function hp(e,n){var t=0;switch(e.tag){case 13:var r=e.stateNode,i=e.memoizedState;i!==null&&(t=i.retryLane);break;case 19:r=e.stateNode;break;default:throw Error(w(314))}r!==null&&r.delete(n),Lc(e,t)}var Mc;Mc=function(e,n,t){if(e!==null)if(e.memoizedProps!==n.pendingProps||de.current)fe=!0;else{if(!(e.lanes&t)&&!(n.flags&128))return fe=!1,tp(e,n,t);fe=!!(e.flags&131072)}else fe=!1,j&&n.flags&1048576&&Fs(n,oi,n.index);switch(n.lanes=0,n.tag){case 2:var r=n.type;$r(e,n),e=n.pendingProps;var i=ut(n,ie.current);it(n,t),i=Ul(null,n,r,e,i,t);var o=Vl();return n.flags|=1,typeof i=="object"&&i!==null&&typeof i.render=="function"&&i.$$typeof===void 0?(n.tag=1,n.memoizedState=null,n.updateQueue=null,pe(r)?(o=!0,ri(n)):o=!1,n.memoizedState=i.state!==null&&i.state!==void 0?i.state:null,Il(n),i.updater=Ei,n.stateNode=i,i._reactInternals=n,Xo(n,r,e,t),n=bo(null,n,r,!0,o,t)):(n.tag=0,j&&o&&zl(n),le(null,n,i,t),n=n.child),n;case 16:r=n.elementType;e:{switch($r(e,n),e=n.pendingProps,i=r._init,r=i(r._payload),n.type=r,i=n.tag=vp(r),e=Pe(r,e),i){case 0:n=Jo(null,n,r,e,t);break e;case 1:n=Ta(null,n,r,e,t);break e;case 11:n=Na(null,n,r,e,t);break e;case 14:n=za(null,n,r,Pe(r.type,e),t);break e}throw Error(w(306,r,""))}return n;case 0:return r=n.type,i=n.pendingProps,i=n.elementType===r?i:Pe(r,i),Jo(e,n,r,i,t);case 1:return r=n.type,i=n.pendingProps,i=n.elementType===r?i:Pe(r,i),Ta(e,n,r,i,t);case 3:e:{if(gc(n),e===null)throw Error(w(387));r=n.pendingProps,o=n.memoizedState,i=o.element,$s(e,n),ai(n,r,null,t);var l=n.memoizedState;if(r=l.element,o.isDehydrated)if(o={element:r,isDehydrated:!1,cache:l.cache,pendingSuspenseBoundaries:l.pendingSuspenseBoundaries,transitions:l.transitions},n.updateQueue.baseState=o,n.memoizedState=o,n.flags&256){i=ft(Error(w(423)),n),n=Ra(e,n,r,t,i);break e}else if(r!==i){i=ft(Error(w(424)),n),n=Ra(e,n,r,t,i);break e}else for(ge=pn(n.stateNode.containerInfo.firstChild),ve=n,j=!0,Me=null,t=Qs(n,null,r,t),n.child=t;t;)t.flags=t.flags&-3|4096,t=t.sibling;else{if(at(),r===i){n=Je(e,n,t);break e}le(e,n,r,t)}n=n.child}return n;case 5:return Hs(n),e===null&&Yo(n),r=n.type,i=n.pendingProps,o=e!==null?e.memoizedProps:null,l=i.children,Bo(r,i)?l=null:o!==null&&Bo(r,o)&&(n.flags|=32),hc(e,n),le(e,n,l,t),n.child;case 6:return e===null&&Yo(n),null;case 13:return vc(e,n,t);case 4:return Dl(n,n.stateNode.containerInfo),r=n.pendingProps,e===null?n.child=st(n,null,r,t):le(e,n,r,t),n.child;case 11:return r=n.type,i=n.pendingProps,i=n.elementType===r?i:Pe(r,i),Na(e,n,r,i,t);case 7:return le(e,n,n.pendingProps,t),n.child;case 8:return le(e,n,n.pendingProps.children,t),n.child;case 12:return le(e,n,n.pendingProps.children,t),n.child;case 10:e:{if(r=n.type._context,i=n.pendingProps,o=n.memoizedProps,l=i.value,D(li,r._currentValue),r._currentValue=l,o!==null)if(Ae(o.value,l)){if(o.children===i.children&&!de.current){n=Je(e,n,t);break e}}else for(o=n.child,o!==null&&(o.return=n);o!==null;){var u=o.dependencies;if(u!==null){l=o.child;for(var a=u.firstContext;a!==null;){if(a.context===r){if(o.tag===1){a=Ke(-1,t&-t),a.tag=2;var c=o.updateQueue;if(c!==null){c=c.shared;var g=c.pending;g===null?a.next=a:(a.next=g.next,g.next=a),c.pending=a}}o.lanes|=t,a=o.alternate,a!==null&&(a.lanes|=t),Ko(o.return,t,n),u.lanes|=t;break}a=a.next}}else if(o.tag===10)l=o.type===n.type?null:o.child;else if(o.tag===18){if(l=o.return,l===null)throw Error(w(341));l.lanes|=t,u=l.alternate,u!==null&&(u.lanes|=t),Ko(l,t,n),l=o.sibling}else l=o.child;if(l!==null)l.return=o;else for(l=o;l!==null;){if(l===n){l=null;break}if(o=l.sibling,o!==null){o.return=l.return,l=o;break}l=l.return}o=l}le(e,n,i.children,t),n=n.child}return n;case 9:return i=n.type,r=n.pendingProps.children,it(n,t),i=ze(i),r=r(i),n.flags|=1,le(e,n,r,t),n.child;case 14:return r=n.type,i=Pe(r,n.pendingProps),i=Pe(r.type,i),za(e,n,r,i,t);case 15:return pc(e,n,n.type,n.pendingProps,t);case 17:return r=n.type,i=n.pendingProps,i=n.elementType===r?i:Pe(r,i),$r(e,n),n.tag=1,pe(r)?(e=!0,ri(n)):e=!1,it(n,t),cc(n,r,i),Xo(n,r,i,t),bo(null,n,r,!0,e,t);case 19:return yc(e,n,t);case 22:return mc(e,n,t)}throw Error(w(156,n.tag))};function Ic(e,n){return us(e,n)}function gp(e,n,t,r){this.tag=e,this.key=t,this.sibling=this.child=this.return=this.stateNode=this.type=this.elementType=null,this.index=0,this.ref=null,this.pendingProps=n,this.dependencies=this.memoizedState=this.updateQueue=this.memoizedProps=null,this.mode=r,this.subtreeFlags=this.flags=0,this.deletions=null,this.childLanes=this.lanes=0,this.alternate=null}function _e(e,n,t,r){return new gp(e,n,t,r)}function Xl(e){return e=e.prototype,!(!e||!e.isReactComponent)}function vp(e){if(typeof e=="function")return Xl(e)?1:0;if(e!=null){if(e=e.$$typeof,e===hl)return 11;if(e===gl)return 14}return 2}function vn(e,n){var t=e.alternate;return t===null?(t=_e(e.tag,n,e.key,e.mode),t.elementType=e.elementType,t.type=e.type,t.stateNode=e.stateNode,t.alternate=e,e.alternate=t):(t.pendingProps=n,t.type=e.type,t.flags=0,t.subtreeFlags=0,t.deletions=null),t.flags=e.flags&14680064,t.childLanes=e.childLanes,t.lanes=e.lanes,t.child=e.child,t.memoizedProps=e.memoizedProps,t.memoizedState=e.memoizedState,t.updateQueue=e.updateQueue,n=e.dependencies,t.dependencies=n===null?null:{lanes:n.lanes,firstContext:n.firstContext},t.sibling=e.sibling,t.index=e.index,t.ref=e.ref,t}function qr(e,n,t,r,i,o){var l=2;if(r=e,typeof e=="function")Xl(e)&&(l=1);else if(typeof e=="string")l=5;else e:switch(e){case $n:return Pn(t.children,i,o,n);case ml:l=8,i|=8;break;case wo:return e=_e(12,t,n,i|2),e.elementType=wo,e.lanes=o,e;case ko:return e=_e(13,t,n,i),e.elementType=ko,e.lanes=o,e;case So:return e=_e(19,t,n,i),e.elementType=So,e.lanes=o,e;case Ha:return zi(t,i,o,n);default:if(typeof e=="object"&&e!==null)switch(e.$$typeof){case Ba:l=10;break e;case $a:l=9;break e;case hl:l=11;break e;case gl:l=14;break e;case rn:l=16,r=null;break e}throw Error(w(130,e==null?e:typeof e,""))}return n=_e(l,t,n,i),n.elementType=e,n.type=r,n.lanes=o,n}function Pn(e,n,t,r){return e=_e(7,e,r,n),e.lanes=t,e}function zi(e,n,t,r){return e=_e(22,e,r,n),e.elementType=Ha,e.lanes=t,e.stateNode={isHidden:!1},e}function vo(e,n,t){return e=_e(6,e,null,n),e.lanes=t,e}function yo(e,n,t){return n=_e(4,e.children!==null?e.children:[],e.key,n),n.lanes=t,n.stateNode={containerInfo:e.containerInfo,pendingChildren:null,implementation:e.implementation},n}function yp(e,n,t,r,i){this.tag=n,this.containerInfo=e,this.finishedWork=this.pingCache=this.current=this.pendingChildren=null,this.timeoutHandle=-1,this.callbackNode=this.pendingContext=this.context=null,this.callbackPriority=0,this.eventTimes=eo(0),this.expirationTimes=eo(-1),this.entangledLanes=this.finishedLanes=this.mutableReadLanes=this.expiredLanes=this.pingedLanes=this.suspendedLanes=this.pendingLanes=0,this.entanglements=eo(0),this.identifierPrefix=r,this.onRecoverableError=i,this.mutableSourceEagerHydrationData=null}function Zl(e,n,t,r,i,o,l,u,a){return e=new yp(e,n,t,u,a),n===1?(n=1,o===!0&&(n|=8)):n=0,o=_e(3,null,null,n),e.current=o,o.stateNode=e,o.memoizedState={element:r,isDehydrated:t,cache:null,transitions:null,pendingSuspenseBoundaries:null},Il(o),e}function xp(e,n,t){var r=3<arguments.length&&arguments[3]!==void 0?arguments[3]:null;return{$$typeof:Bn,key:r==null?null:""+r,children:e,containerInfo:n,implementation:t}}function Dc(e){if(!e)return xn;e=e._reactInternals;e:{if(jn(e)!==e||e.tag!==1)throw Error(w(170));var n=e;do{switch(n.tag){case 3:n=n.stateNode.context;break e;case 1:if(pe(n.type)){n=n.stateNode.__reactInternalMemoizedMergedChildContext;break e}}n=n.return}while(n!==null);throw Error(w(171))}if(e.tag===1){var t=e.type;if(pe(t))return Ds(e,t,n)}return n}function Ac(e,n,t,r,i,o,l,u,a){return e=Zl(t,r,!0,e,i,o,l,u,a),e.context=Dc(null),t=e.current,r=ue(),i=gn(t),o=Ke(r,i),o.callback=n??null,mn(t,o,i),e.current.lanes=i,ir(e,i,r),me(e,r),e}function Ti(e,n,t,r){var i=n.current,o=ue(),l=gn(i);return t=Dc(t),n.context===null?n.context=t:n.pendingContext=t,n=Ke(o,l),n.payload={element:e},r=r===void 0?null:r,r!==null&&(n.callback=r),e=mn(i,n,l),e!==null&&(De(e,i,l,o),Vr(e,i,l)),l}function gi(e){if(e=e.current,!e.child)return null;switch(e.child.tag){case 5:return e.child.stateNode;default:return e.child.stateNode}}function Ua(e,n){if(e=e.memoizedState,e!==null&&e.dehydrated!==null){var t=e.retryLane;e.retryLane=t!==0&&t<n?t:n}}function Jl(e,n){Ua(e,n),(e=e.alternate)&&Ua(e,n)}function wp(){return null}var Fc=typeof reportError=="function"?reportError:function(e){console.error(e)};function bl(e){this._internalRoot=e}Ri.prototype.render=bl.prototype.render=function(e){var n=this._internalRoot;if(n===null)throw Error(w(409));Ti(e,n,null,null)};Ri.prototype.unmount=bl.prototype.unmount=function(){var e=this._internalRoot;if(e!==null){this._internalRoot=null;var n=e.containerInfo;An(function(){Ti(null,e,null,null)}),n[Xe]=null}};function Ri(e){this._internalRoot=e}Ri.prototype.unstable_scheduleHydration=function(e){if(e){var n=ms();e={blockedOn:null,target:e,priority:n};for(var t=0;t<ln.length&&n!==0&&n<ln[t].priority;t++);ln.splice(t,0,e),t===0&&gs(e)}};function eu(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11)}function Oi(e){return!(!e||e.nodeType!==1&&e.nodeType!==9&&e.nodeType!==11&&(e.nodeType!==8||e.nodeValue!==" react-mount-point-unstable "))}function Va(){}function kp(e,n,t,r,i){if(i){if(typeof r=="function"){var o=r;r=function(){var c=gi(l);o.call(c)}}var l=Ac(n,r,e,0,null,!1,!1,"",Va);return e._reactRootContainer=l,e[Xe]=l.current,Gt(e.nodeType===8?e.parentNode:e),An(),l}for(;i=e.lastChild;)e.removeChild(i);if(typeof r=="function"){var u=r;r=function(){var c=gi(a);u.call(c)}}var a=Zl(e,0,!1,null,null,!1,!1,"",Va);return e._reactRootContainer=a,e[Xe]=a.current,Gt(e.nodeType===8?e.parentNode:e),An(function(){Ti(n,a,t,r)}),a}function Pi(e,n,t,r,i){var o=t._reactRootContainer;if(o){var l=o;if(typeof i=="function"){var u=i;i=function(){var a=gi(l);u.call(a)}}Ti(n,l,e,i)}else l=kp(t,n,e,i,r);return gi(l)}ds=function(e){switch(e.tag){case 3:var n=e.stateNode;if(n.current.memoizedState.isDehydrated){var t=Ot(n.pendingLanes);t!==0&&(xl(n,t|1),me(n,H()),!(O&6)&&(dt=H()+500,Sn()))}break;case 13:An(function(){var r=Ze(e,1);if(r!==null){var i=ue();De(r,e,1,i)}}),Jl(e,1)}};wl=function(e){if(e.tag===13){var n=Ze(e,134217728);if(n!==null){var t=ue();De(n,e,134217728,t)}Jl(e,134217728)}};ps=function(e){if(e.tag===13){var n=gn(e),t=Ze(e,n);if(t!==null){var r=ue();De(t,e,n,r)}Jl(e,n)}};ms=function(){return L};hs=function(e,n){var t=L;try{return L=e,n()}finally{L=t}};Lo=function(e,n,t){switch(n){case"input":if(_o(e,t),n=t.name,t.type==="radio"&&n!=null){for(t=e;t.parentNode;)t=t.parentNode;for(t=t.querySelectorAll("input[name="+JSON.stringify(""+n)+'][type="radio"]'),n=0;n<t.length;n++){var r=t[n];if(r!==e&&r.form===e.form){var i=ki(r);if(!i)throw Error(w(90));qa(r),_o(r,i)}}}break;case"textarea":Ka(e,t);break;case"select":n=t.value,n!=null&&et(e,!!t.multiple,n,!1)}};ns=Yl;ts=An;var Sp={usingClientEntryPoint:!1,Events:[lr,Yn,ki,ba,es,Yl]},Nt={findFiberByHostInstance:zn,bundleType:0,version:"18.3.1",rendererPackageName:"react-dom"},Cp={bundleType:Nt.bundleType,version:Nt.version,rendererPackageName:Nt.rendererPackageName,rendererConfig:Nt.rendererConfig,overrideHookState:null,overrideHookStateDeletePath:null,overrideHookStateRenamePath:null,overrideProps:null,overridePropsDeletePath:null,overridePropsRenamePath:null,setErrorHandler:null,setSuspenseHandler:null,scheduleUpdate:null,currentDispatcherRef:be.ReactCurrentDispatcher,findHostInstanceByFiber:function(e){return e=os(e),e===null?null:e.stateNode},findFiberByHostInstance:Nt.findFiberByHostInstance||wp,findHostInstancesForRefresh:null,scheduleRefresh:null,scheduleRoot:null,setRefreshHandler:null,getCurrentFiber:null,reconcilerVersion:"18.3.1-next-f1338f8080-20240426"};if(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__<"u"&&(zt=__REACT_DEVTOOLS_GLOBAL_HOOK__,!zt.isDisabled&&zt.supportsFiber))try{vi=zt.inject(Cp),Be=zt}catch{}var zt;we.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=Sp;we.createPortal=function(e,n){var t=2<arguments.length&&arguments[2]!==void 0?arguments[2]:null;if(!eu(n))throw Error(w(200));return xp(e,n,null,t)};we.createRoot=function(e,n){if(!eu(e))throw Error(w(299));var t=!1,r="",i=Fc;return n!=null&&(n.unstable_strictMode===!0&&(t=!0),n.identifierPrefix!==void 0&&(r=n.identifierPrefix),n.onRecoverableError!==void 0&&(i=n.onRecoverableError)),n=Zl(e,1,!1,null,null,t,!1,r,i),e[Xe]=n.current,Gt(e.nodeType===8?e.parentNode:e),new bl(n)};we.findDOMNode=function(e){if(e==null)return null;if(e.nodeType===1)return e;var n=e._reactInternals;if(n===void 0)throw typeof e.render=="function"?Error(w(188)):(e=Object.keys(e).join(","),Error(w(268,e)));return e=os(n),e=e===null?null:e.stateNode,e};we.flushSync=function(e){return An(e)};we.hydrate=function(e,n,t){if(!Oi(n))throw Error(w(200));return Pi(null,e,n,!0,t)};we.hydrateRoot=function(e,n,t){if(!eu(e))throw Error(w(405));var r=t!=null&&t.hydratedSources||null,i=!1,o="",l=Fc;if(t!=null&&(t.unstable_strictMode===!0&&(i=!0),t.identifierPrefix!==void 0&&(o=t.identifierPrefix),t.onRecoverableError!==void 0&&(l=t.onRecoverableError)),n=Ac(n,null,e,1,t??null,i,!1,o,l),e[Xe]=n.current,Gt(e),r)for(e=0;e<r.length;e++)t=r[e],i=t._getVersion,i=i(t._source),n.mutableSourceEagerHydrationData==null?n.mutableSourceEagerHydrationData=[t,i]:n.mutableSourceEagerHydrationData.push(t,i);return new Ri(n)};we.render=function(e,n,t){if(!Oi(n))throw Error(w(200));return Pi(null,e,n,!1,t)};we.unmountComponentAtNode=function(e){if(!Oi(e))throw Error(w(40));return e._reactRootContainer?(An(function(){Pi(null,null,e,!1,function(){e._reactRootContainer=null,e[Xe]=null})}),!0):!1};we.unstable_batchedUpdates=Yl;we.unstable_renderSubtreeIntoContainer=function(e,n,t,r){if(!Oi(t))throw Error(w(200));if(e==null||e._reactInternals===void 0)throw Error(w(38));return Pi(e,n,t,!1,r)};we.version="18.3.1-next-f1338f8080-20240426"});var Qc=Fe((Zp,Vc)=>{"use strict";function Uc(){if(!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__>"u"||typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE!="function"))try{__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(Uc)}catch(e){console.error(e)}}Uc(),Vc.exports=jc()});var $c=Fe(nu=>{"use strict";var Bc=Qc();nu.createRoot=Bc.createRoot,nu.hydrateRoot=Bc.hydrateRoot;var Jp});var Wc=Fe(Li=>{"use strict";var Ep=dr(),_p=Symbol.for("react.element"),Np=Symbol.for("react.fragment"),zp=Object.prototype.hasOwnProperty,Tp=Ep.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentOwner,Rp={key:!0,ref:!0,__self:!0,__source:!0};function Hc(e,n,t){var r,i={},o=null,l=null;t!==void 0&&(o=""+t),n.key!==void 0&&(o=""+n.key),n.ref!==void 0&&(l=n.ref);for(r in n)zp.call(n,r)&&!Rp.hasOwnProperty(r)&&(i[r]=n[r]);if(e&&e.defaultProps)for(r in n=e.defaultProps,n)i[r]===void 0&&(i[r]=n[r]);return{$$typeof:_p,type:e,key:o,ref:l,props:i,_owner:Tp.current}}Li.Fragment=Np;Li.jsx=Hc;Li.jsxs=Hc});var tu=Fe((n0,qc)=>{"use strict";qc.exports=Wc()});var Hp=Fe(Xc=>{var M=ar(dr()),Kc=ar($c()),N=ar(tu()),Op=`@font-face {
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
`,iu=document.createElement("style");iu.dataset.quizBundleStyles="";iu.textContent=Op;document.head.appendChild(iu);var Pp=`
#root .sticky-note__head h1{font:800 clamp(13px,5.1vw,24px)/1.25 system-ui,sans-serif;letter-spacing:0} #root .result-card h1{font-size:clamp(20px,7vw,32px);line-height:1.25}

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
`,ou=document.createElement("style");ou.dataset.quizTextFitStyles="";ou.textContent=Pp;document.head.appendChild(ou);(function(n,t){let r=t();n&&(n.QuizCore=r)})(typeof globalThis<"u"?globalThis:Xc,function(){function n(m,p){let h=[...m];for(let v=h.length-1;v>0;v-=1){let y=Math.floor(p()*(v+1));[h[v],h[y]]=[h[y],h[v]]}return h}function t(m){if(!Array.isArray(m)||m.length===0)throw new Error("Question pack must contain at least one question.");let p=new Set;m.forEach(h=>{if(!h||typeof h.id!="string"||!h.id.trim())throw new Error("Every question must have a non-empty id.");if(p.has(h.id))throw new Error(`Duplicate question id: ${h.id}`);if(p.add(h.id),!Array.isArray(h.choices)||h.choices.length<2)throw new Error(`Question ${h.id} must have at least two choices.`);if(!h.choices.includes(h.answer))throw new Error(`Question ${h.id}: answer must appear in choices.`)})}function r(m,p={}){t(m);let h=p.random||Math.random,v=p.mix||{easy:4,medium:4,hard:2},y=Math.floor(Number(p.count)),z=Math.min(m.length,Number.isFinite(y)&&y>0?y:10),f=new Set(p.previousIds||[]),s=[],d=Object.entries(v).filter(([,S])=>Number.isFinite(S)&&S>0),x=d.reduce((S,[,_])=>S+_,0),k=d.map(([S,_])=>{let P=z*_/x;return{difficulty:S,amount:Math.floor(P),remainder:P%1}}),C=z-k.reduce((S,_)=>S+_.amount,0);if([...k].sort((S,_)=>_.remainder-S.remainder).forEach(S=>{C>0&&(S.amount++,C--)}),k.forEach(({difficulty:S,amount:_})=>{let P=m.filter(ht=>ht.difficulty===S),T=Math.min(_,P.length),U=P.filter(ht=>!f.has(ht.id)),en=U.length>=T?U:P;s.push(...n(en,h).slice(0,T))}),s.length<z){let S=new Set(s.map(U=>U.id)),_=m.filter(U=>!S.has(U.id)),P=n(_.filter(U=>!f.has(U.id)),h),T=n(_.filter(U=>f.has(U.id)),h);s.push(...[...P,...T].slice(0,z-s.length))}return n(s,h).map(S=>({...S,displayChoices:n(S.choices,h)}))}function i(m,p,h){if(h.low!==void 0){let v=p>0?m/p:0;return v>=.9?h.perfect:v>=.7?h.great:v>=.4?h.good:h.low}return m===p?h.perfect:m>=p*.6?h.great:h.good}function o(m){let p=Math.max(0,Math.ceil(Number(m)||0)),h=Math.max(0,p-1);return{secondsLeft:h,timedOut:h===0}}function l({hasStarted:m,screen:p,locked:h}){let v=p==="playing";return{timerRunning:!!(m&&v&&!h),showStartHint:!!(!m&&v)}}function u(m){let p=Math.max(0,Math.floor(Number(m)||0)),h=["yellow","green","purple"],v=[-.6,.45,-.35,.7,-.45,.3],y=p%2===0;return[{color:h[p%h.length],rotation:v[p%v.length],x:0,y:0},{color:h[(p+1)%h.length],rotation:y?2.4:-2.6,x:y?-9:10,y:y?8:9},{color:h[(p+2)%h.length],rotation:y?-2.8:2.9,x:y?10:-8,y:y?14:15}]}function a(m={},p={},h={}){return{...m,...p,...h}}function c(m={}){let p={};return["tweaks","texts","images","mentions","motions"].forEach(h=>{(m[h]||[]).forEach(v=>{!v||!v.id||Object.prototype.hasOwnProperty.call(v,"default")&&v.value===v.default||(p[v.id]=v.value??v.path)})}),p}function g(m={},p={}){let h={background:"#f4efe5",cardPrimary:"#f4d942",cardSecondary:"#61c98a",cardTertiary:"#c38be8",option:"#fffdf5",text:"#171714",accent:"#3d79cf",correct:"#0b6f3c",incorrect:"#b92f29"},v=z=>typeof z=="string"&&/^#[0-9a-f]{3,4}(?:[0-9a-f]{3,4})?$/i.test(z.trim()),y=(z,f)=>{let s=m[z];if(v(s))return s.trim();let d=p[f];return v(d)?d.trim():h[f]};return{"--desk":y("COLOR_BACKGROUND","background"),"--paper":y("COLOR_CARD_PRIMARY","cardPrimary"),"--paper-green":y("COLOR_CARD_SECONDARY","cardSecondary"),"--paper-purple":y("COLOR_CARD_TERTIARY","cardTertiary"),"--paper-white":y("COLOR_OPTION","option"),"--ink":y("COLOR_TEXT","text"),"--paper-blue":y("COLOR_ACCENT","accent"),"--correct":y("COLOR_CORRECT","correct"),"--incorrect":y("COLOR_INCORRECT","incorrect")}}return{buildRound:r,extractReplacementValues:c,getStickyStack:u,getEvaluation:i,getQuizTimingState:l,mergeTemplateConfig:a,resolveThemeVariables:g,tickQuestionTimer:o}});window.QUIZ_PACK={id:"gen-z-emoji-language",config:{GAME_TITLE:"Z\u4E16\u4EE3\u7D75\u6587\u5B57\u30AF\u30A4\u30BA",QUESTION_PROMPT:"",TXT_START_HINT:"\u7B54\u3048\u3092\u30BF\u30C3\u30D7\u3057\u3066\u30B9\u30BF\u30FC\u30C8",TXT_SCORE:"\u30B9\u30B3\u30A2",MSG_CORRECT:"\u6B63\u89E3",MSG_INCORRECT:"\u6B63\u89E3\u306F",BTN_PLAY_AGAIN:"\u3082\u3046\u4E00\u5EA6",EVAL_PERFECT:"Z\u4E16\u4EE3\u8A8D\u5B9A\uFF01",EVAL_GREAT:"\u30CD\u30C3\u30C8\u901A\u3060\u306D\u3002\u5916\u306B\u3082\u51FA\u3088\u3046\u3002",EVAL_GOOD:"\u305D\u306E\u30DF\u30FC\u30E0\u3001\u3061\u3087\u3063\u3068\u53E4\u3044\u304B\u3082\u3002",EVAL_LOW:"\u30CA\u30A4\u30B9\u30C8\u30E9\u30A4\u3001\u5148\u8F29\uFF01",RESULT_KICKER:"\u7D50\u679C",ROUND_QUESTIONS:6},mix:{easy:3,medium:2,hard:1},questions:[{id:"skull",difficulty:"easy",visual:"\u{1F480}",visualLabel:"\u30C9\u30AF\u30ED",answer:"\u7B11\u3044\u3059\u304E\u3066\u7121\u7406",choices:["\u7B11\u3044\u3059\u304E\u3066\u7121\u7406","\u305D\u308C\u306F\u5371\u967A","\u7720\u3044","\u79D8\u5BC6\u306B\u3057\u3066\u306D"]},{id:"nails",difficulty:"easy",visual:"\u{1F485}",visualLabel:"\u30CD\u30A4\u30EB",answer:"\u5B8C\u74A7\u306B\u30AD\u30E1\u305F",choices:["\u5B8C\u74A7\u306B\u30AD\u30E1\u305F","\u624B\u3092\u8CB8\u3057\u3066","\u9045\u308C\u305D\u3046","\u7DCA\u5F35\u3057\u3066\u308B"]},{id:"tea",difficulty:"easy",visual:"\u2615",visualLabel:"\u6E29\u304B\u3044\u98F2\u307F\u7269",answer:"\u30B4\u30B7\u30C3\u30D7\u805E\u304B\u305B\u3066",choices:["\u30B4\u30B7\u30C3\u30D7\u805E\u304B\u305B\u3066","\u663C\u5BDD\u3057\u3088\u3046","\u304A\u306F\u3088\u3046","\u843D\u3061\u7740\u3044\u3066"]},{id:"cry",difficulty:"medium",visual:"\u{1F62D}",visualLabel:"\u6CE3\u304D\u9854",answer:"\u7B11\u3044\u3059\u304E\u3066\u6D99\u304C\u51FA\u308B",choices:["\u7B11\u3044\u3059\u304E\u3066\u6D99\u304C\u51FA\u308B","\u9000\u5C48\u3060\u306A","\u6025\u3044\u3067","\u7D04\u675F\u3060\u3088"]},{id:"melting",difficulty:"medium",visual:"\u{1FAE0}",visualLabel:"\u6EB6\u3051\u308B\u9854",answer:"\u6065\u305A\u304B\u3057\u304F\u3066\u6D88\u3048\u305F\u3044",choices:["\u6065\u305A\u304B\u3057\u304F\u3066\u6D88\u3048\u305F\u3044","\u7121\u6575\u306A\u6C17\u5206","\u5168\u90E8\u89E3\u6C7A","\u3044\u307E\u3044\u3061\u3060\u306A"]},{id:"stare",difficulty:"hard",visual:"\u{1F441}\uFE0F\u{1F444}\u{1F441}\uFE0F",visualLabel:"\u76EE\u30FB\u53E3\u30FB\u76EE",answer:"\u3042\u7136\u3068\u3057\u3066\u308B",choices:["\u3042\u7136\u3068\u3057\u3066\u308B","\u6295\u3052\u30AD\u30C3\u30B9","\u3046\u308C\u3057\u6D99","\u3053\u3063\u305D\u308A\u30A6\u30A4\u30F3\u30AF"]}]};(()=>{function e(t,r){return Number.isFinite(t)&&Number.isFinite(r)&&r>0&&t/r>=.9}function n(t,r){let i=()=>{};if(!e(t,r)||matchMedia("(prefers-reduced-motion: reduce)").matches||document.hidden)return i;let o=document.createElement("canvas");o.setAttribute("aria-hidden","true"),o.style.cssText="position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:20";let l=o.getContext("2d");if(!l)return i;let u=innerWidth,a=innerHeight,c=Math.min(devicePixelRatio||1,2);o.width=u*c,o.height=a*c,l.scale(c,c);let g=["#ffe25e","#f66b7e","#7fd5ed","#fffbea","#aa8ae7"],m=Array.from({length:64},(f,s)=>{let d=s%2?1:-1;return{x:d<0?-16:u+16,y:a*.65,vx:-d*u*(.3+Math.random()*.32),vy:-a*(.65+Math.random()*.25),delay:Math.random()*.16,size:6+Math.random()*6,spin:(Math.random()-.5)*10,angle:Math.random()*6,color:g[s%g.length]}});document.body.append(o);let p=0,h=!1,v=performance.now();function y(){h||(h=!0,cancelAnimationFrame(p),o.remove(),removeEventListener("resize",y),document.removeEventListener("visibilitychange",y))}function z(f){var x;let s=(f-v)/1e3;if(s>=.66){y();return}l.clearRect(0,0,u,a);let d=(x=document.querySelector(".result-card"))==null?void 0:x.getBoundingClientRect();for(let k of m){let C=s-k.delay;C<0||C>=.5||(l.save(),d&&(l.beginPath(),l.rect(0,0,u,a),l.rect(d.left+18,d.top+18,d.width-36,d.height-36),l.clip("evenodd")),l.translate(k.x+k.vx*C,k.y+k.vy*C+a*.625*C*C),l.rotate(k.angle+k.spin*C),l.scale(1,.3+.7*Math.cos(C*11+k.angle)),l.globalAlpha=Math.min(1,(.5-C)/.22),l.fillStyle=k.color,l.fillRect(-k.size/2,-k.size/4,k.size,k.size/2),l.restore())}p=requestAnimationFrame(z)}return addEventListener("resize",y),document.addEventListener("visibilitychange",y),p=requestAnimationFrame(z),y}window.FootballConfetti={eligible:e,show:n}})();var Yc=1100,Lp={QUESTION_TIME_SECONDS:10,QUESTION_PROMPT:"",TXT_QUESTION:"\u554F\u984C",TXT_START_HINT:"\u7B54\u3048\u3092\u30BF\u30C3\u30D7\u3057\u3066\u30B9\u30BF\u30FC\u30C8",TXT_SCORE:"\u30B9\u30B3\u30A2",MSG_CORRECT:"\u6B63\u89E3\uFF01",MSG_INCORRECT:"\u6B63\u89E3\u306F",BTN_PLAY_AGAIN:"\u3082\u3046\u4E00\u5EA6",RESULT_KICKER:"\u7D50\u679C",EVAL_PERFECT:"\u30D1\u30FC\u30D5\u30A7\u30AF\u30C8\uFF01",EVAL_GREAT:"\u3059\u3054\u3044\uFF01",EVAL_GOOD:"\u30CA\u30A4\u30B9\u30C8\u30E9\u30A4\uFF01",EVAL_LOW:"\u305D\u306E\u8ABF\u5B50\uFF01"};function Mp(e){return Array.from(String(e||"")).reduce((n,t)=>{let r=t.codePointAt(0)||0;return/\s/u.test(t)?n+.32:r>=11904&&r<=40959||r>=44032&&r<=55215||r>=63744&&r<=64255||r>=126976&&r<=129791?n+1:/[MW@#%&]/u.test(t)?n+.9:/[A-Z0-9]/u.test(t)?n+.68:/[ilI1.,'`!:;|]/u.test(t)?n+.34:n+.56},0)}function Gc(e,n){let t=Mp(e),r=n==="title",i=r?10:12,o=r?.58:.5,l=r?.72:.58,u=Math.max(o,Math.min(1,Math.pow(i/Math.max(t,i),l))),a=r?{min:28,width:7,height:4.8,max:38}:{min:38,width:10,height:6.6,max:56};return{"--copy-min-size":`${Math.round(a.min*u)}px`,"--copy-fluid-width":`${(a.width*u).toFixed(2)}vw`,"--copy-fluid-height":`${(a.height*u).toFixed(2)}vh`,"--copy-max-size":`${Math.round(a.max*u)}px`}}var Mi=null;function Ip(){if(Mi)return Mi;let e=window.AudioContext||window.webkitAudioContext;return e?(Mi=new e,Mi):null}function Cn(e,n,t,r,i=.045){let o=e.createOscillator(),l=e.createGain();o.type="sine",o.frequency.setValueAtTime(n,t),l.gain.setValueAtTime(1e-4,t),l.gain.exponentialRampToValueAtTime(i,t+.01),l.gain.exponentialRampToValueAtTime(1e-4,t+r),o.connect(l).connect(e.destination),o.start(t),o.stop(t+r+.02)}async function Ii(e){try{let n=Ip();if(!n)return;n.state==="suspended"&&await n.resume();let t=n.currentTime;e==="correct"?(Cn(n,523.25,t,.14),Cn(n,659.25,t+.12,.18)):e==="incorrect"?(Cn(n,220,t,.18),Cn(n,164.81,t+.14,.24)):e==="complete"?(Cn(n,523.25,t,.18),Cn(n,659.25,t+.14,.18),Cn(n,783.99,t+.28,.3)):Cn(n,392,t,.08,.025)}catch{}}function ru(e="light"){var n;try{(n=window.tt)!=null&&n.vibrate?window.tt.vibrate({style:e}):navigator.vibrate&&navigator.vibrate(e==="notification_error"?[35,35,55]:25)}catch{}}function Dp(e={}){let n={};return["tweaks","texts","images","mentions","motions"].forEach(t=>{(e[t]||[]).forEach(r=>{!(r!=null&&r.id)||Object.prototype.hasOwnProperty.call(r,"default")&&r.value===r.default||(n[r.id]=r.value??r.path)})}),n}async function Ap(){var e;try{let n=await fetch("./game.config.json",{cache:"no-store"});if(!n.ok)return{};let t=await n.json();return(e=window.QuizCore)!=null&&e.extractReplacementValues?window.QuizCore.extractReplacementValues(t):Dp(t)}catch{return{}}}function Fp(e){var t;let n={...e,COLOR_BACKGROUND:e.COLOR_BACKGROUND,COLOR_CARD_PRIMARY:e.COLOR_CARD_PRIMARY,COLOR_CARD_SECONDARY:e.COLOR_CARD_SECONDARY,COLOR_CARD_TERTIARY:e.COLOR_CARD_TERTIARY,COLOR_OPTION:e.COLOR_OPTION,COLOR_TEXT:e.COLOR_TEXT,COLOR_ACCENT:e.COLOR_ACCENT,COLOR_CORRECT:e.COLOR_CORRECT,COLOR_INCORRECT:e.COLOR_INCORRECT};return window.QuizCore.resolveThemeVariables(n,(t=window.QUIZ_PACK)==null?void 0:t.theme)}function jp(e=[],n={}){return e.map((t,r)=>{let i=`Q${String(r+1).padStart(2,"0")}`,o=t.choices.map((c,g)=>String(n[`${i}_CHOICE_${g+1}`]??"").trim()||c),l=Math.max(0,t.choices.indexOf(t.answer)),a=String(n[`${i}_VISUAL`]??"").trim()||t.visual;return{...t,visual:a,visualLabel:a,choices:o,answer:o[l]}})}function Up(e=[],n={}){var i;let t=window.QUIZ_PACK||{},r=jp(t.questions||[],n);return window.QuizCore.buildRound(r,{count:Number(n.ROUND_QUESTIONS??((i=t.config)==null?void 0:i.ROUND_QUESTIONS))||6,mix:t.mix||{easy:3,medium:2,hard:1},previousIds:e,random:Math.random})}function Vp({choice:e,question:n,selectedAnswer:t,locked:r,onSelect:i}){let o=e===n.answer,l=e===t,u=r?o?"correct":l?"incorrect":"muted":"idle",a=r&&o?"\u2713":r&&l?"\u2715":null;return(0,N.jsxs)("button",{type:"button",className:`choice choice--${u}`,disabled:r,onClick:()=>i(e),children:[(0,N.jsx)("span",{className:"choice__label",children:e}),a&&(0,N.jsx)("span",{className:"choice__mark","aria-hidden":"true",children:a})]})}function Qp({config:e,question:n,questionIndex:t,totalQuestions:r,score:i,selectedAnswer:o,locked:l,secondsLeft:u,timedOut:a,showStartHint:c,onSelect:g}){let m=l&&o===n.answer,p=n.visual||n.flagEmoji||"",h=n.prompt||e.QUESTION_PROMPT||"",v=window.QuizCore.getStickyStack(t),y=z=>({"--note-rotation":`${z.rotation}deg`,"--note-x":`${z.x}px`,"--note-y":`${z.y}px`});return(0,N.jsxs)("main",{className:"game-screen","aria-live":"polite",children:[(0,N.jsxs)("section",{className:"status-bar",children:[(0,N.jsxs)("div",{className:"score-box",children:[e.TXT_SCORE||"\u30B9\u30B3\u30A2"," ",i]}),(0,N.jsxs)("div",{className:`timer-box${c?" timer-box--paused":u<=3?" timer-box--urgent":""}`,"aria-label":c?`\u6B8B\u308A${u}\u79D2\u3067\u4E00\u6642\u505C\u6B62\u4E2D`:`\u6B8B\u308A${u}\u79D2`,children:[u,"s"]})]}),c&&(0,N.jsx)("div",{className:"start-hint",children:e.TXT_START_HINT||"\u7B54\u3048\u3092\u30BF\u30C3\u30D7\u3057\u3066\u30B9\u30BF\u30FC\u30C8"}),(0,N.jsxs)("section",{className:"sticky-stage",children:[(0,N.jsx)("div",{className:`sticky-layer sticky-layer--${v[2].color} sticky-layer--far`,style:y(v[2]),"aria-hidden":"true"}),(0,N.jsx)("div",{className:`sticky-layer sticky-layer--${v[1].color} sticky-layer--near`,style:y(v[1]),"aria-hidden":"true"}),(0,N.jsxs)("section",{className:`sticky-note sticky-note--${v[0].color}${l?" sticky-note--leaving":""}`,style:y(v[0]),children:[(0,N.jsxs)("header",{className:"sticky-note__head",children:[(0,N.jsxs)("span",{className:"question-count","aria-label":`\u5168${r}\u554F\u4E2D${t+1}\u554F\u76EE`,children:[t+1," / ",r]}),(0,N.jsx)("h1",{style:Gc(e.GAME_TITLE||"\u7D75\u6587\u5B57\u30AF\u30A4\u30BA","title"),children:e.GAME_TITLE||"\u7D75\u6587\u5B57\u30AF\u30A4\u30BA"})]}),p&&h&&(0,N.jsx)("p",{className:"question-copy",children:h}),(0,N.jsxs)("section",{className:`question-card${c?" question-card--intro":""}`,children:[(0,N.jsx)("div",{className:"flag-stage",children:p?(0,N.jsx)("div",{className:"question-visual",role:"img","aria-label":n.visualLabel||n.answer,children:p}):(0,N.jsx)("p",{className:"question-copy",children:h})}),(0,N.jsx)("div",{className:`feedback feedback--${m&&!a?"correct":"incorrect"}`,children:l&&(0,N.jsxs)("span",{className:"feedback__content",children:[(0,N.jsx)("span",{className:"feedback__icon","aria-hidden":"true",children:m&&!a?"\u2713":"\u2715"}),(0,N.jsx)("span",{className:"feedback__text",children:a?(0,N.jsxs)(N.Fragment,{children:["\u6642\u9593\u5207\u308C \xB7 ",e.MSG_INCORRECT," ",n.answer]}):m?e.MSG_CORRECT:(0,N.jsxs)(N.Fragment,{children:[e.MSG_INCORRECT," ",n.answer]})})]})})]}),(0,N.jsx)("section",{className:"choices","aria-label":"\u56DE\u7B54\u306E\u9078\u629E\u80A2",children:n.displayChoices.map(z=>(0,N.jsx)(Vp,{choice:z,question:n,selectedAnswer:o,locked:l,onSelect:g},z))})]},n.id)]})]})}function Bp({config:e,score:n,totalQuestions:t,onPlayAgain:r}){(0,M.useEffect)(()=>{var o;(o=window.FootballConfetti)==null||o.show(n,t)},[n,t]);let i=window.QuizCore.getEvaluation(n,t,{perfect:e.EVAL_PERFECT||"\u30D1\u30FC\u30D5\u30A7\u30AF\u30C8\uFF01",great:e.EVAL_GREAT||"\u3059\u3054\u3044\uFF01",good:e.EVAL_GOOD||"\u30CA\u30A4\u30B9\u30C8\u30E9\u30A4\uFF01",low:e.EVAL_LOW});return(0,N.jsx)("main",{className:"result-screen",children:(0,N.jsxs)("section",{className:"result-card",children:[(0,N.jsx)("div",{className:"result-kicker",children:e.RESULT_KICKER||"\u7D50\u679C"}),(0,N.jsx)("h1",{style:Gc(i,"result"),children:i}),(0,N.jsxs)("div",{className:"result-score",children:[n,(0,N.jsxs)("span",{children:[" / ",t]})]}),(0,N.jsx)("button",{type:"button",className:"play-again",onClick:r,children:e.BTN_PLAY_AGAIN||"\u3082\u3046\u4E00\u5EA6"})]})})}function $p(){var uu;let[e,n]=(0,M.useState)(null),[t,r]=(0,M.useState)([]),[i,o]=(0,M.useState)(0),[l,u]=(0,M.useState)(0),[a,c]=(0,M.useState)(null),[g,m]=(0,M.useState)(!1),[p,h]=(0,M.useState)("loading"),[v,y]=(0,M.useState)(10),[z,f]=(0,M.useState)(!1),[s,d]=(0,M.useState)(!1),x=(0,M.useRef)([]),k=(0,M.useRef)(null),C=(0,M.useRef)(null),S=(0,M.useRef)(!1),_=(0,M.useCallback)(()=>{k.current&&window.clearTimeout(k.current),C.current&&window.clearInterval(C.current),k.current=null,C.current=null},[]),P=(0,M.useCallback)(X=>{_();let se=Up(x.current,X);x.current=se.map(ke=>ke.id),r(se),o(0),u(0),c(null),S.current=!1,m(!1),y(Number(X.QUESTION_TIME_SECONDS)||10),f(!1),d(!1),h("playing")},[_]);(0,M.useEffect)(()=>{let X=!0;return Ap().then(se=>{var au;if(!X)return;let ke=window.QuizCore.mergeTemplateConfig(Lp,(au=window.QUIZ_PACK)==null?void 0:au.config,se),Di=Fp(ke);Object.entries(Di).forEach(([Jc,bc])=>{document.documentElement.style.setProperty(Jc,bc)}),n(ke),P(ke)}),()=>{var se,ke;X=!1,_(),(ke=(se=window.FootballConfetti)==null?void 0:se.clear)==null||ke.call(se)}},[_,P]);let T=t.length||Number(e==null?void 0:e.ROUND_QUESTIONS)||6,U=((uu=window.QuizCore)==null?void 0:uu.getQuizTimingState({hasStarted:s,screen:p,locked:g}))||{timerRunning:!1,showStartHint:!s&&p==="playing"},en=(0,M.useCallback)(()=>{if(i>=t.length-1){h("result"),Ii("complete");return}o(X=>X+1),c(null),S.current=!1,m(!1),y(Number(e.QUESTION_TIME_SECONDS)||10),f(!1)},[e,i,t.length]),ht=(0,M.useCallback)(X=>{if(S.current||g||p!=="playing"||v<=0)return;d(!0),C.current&&window.clearInterval(C.current);let se=t[i],ke=X===se.answer;S.current=!0,m(!0),c(X),f(!1),ke&&u(Di=>Di+1),ru(ke?"notification_success":"notification_error"),Ii(ke?"correct":"incorrect"),k.current=window.setTimeout(en,Yc)},[en,g,i,t,p,v]);(0,M.useEffect)(()=>{if(!(!e||!U.timerRunning))return C.current&&window.clearInterval(C.current),C.current=window.setInterval(()=>{y(X=>window.QuizCore.tickQuestionTimer(X).secondsLeft)},1e3),()=>{C.current&&window.clearInterval(C.current)}},[e,i,U.timerRunning]),(0,M.useEffect)(()=>{!e||!s||p!=="playing"||g||v!==0||S.current||(S.current=!0,C.current&&window.clearInterval(C.current),m(!0),c(null),f(!0),ru("notification_error"),Ii("incorrect"),k.current=window.setTimeout(en,Yc))},[en,e,s,g,p,v]);let Zc=(0,M.useCallback)(()=>{var X,se;ru("light"),Ii("tap"),(se=(X=window.FootballConfetti)==null?void 0:X.clear)==null||se.call(X),P(e)},[e,P]);if(!e||p==="loading")return(0,N.jsx)("div",{className:"loading",children:"\u8AAD\u307F\u8FBC\u307F\u4E2D\u2026"});if(p==="result")return(0,N.jsx)(Bp,{config:e,score:l,totalQuestions:T,onPlayAgain:Zc});let lu=t[i];return lu?(0,N.jsx)(Qp,{config:e,question:lu,questionIndex:i,totalQuestions:T,score:l,selectedAnswer:a,locked:g,secondsLeft:v,timedOut:z,showStartHint:U.showStartHint,onSelect:ht}):(0,N.jsx)("div",{className:"loading",children:"\u8AAD\u307F\u8FBC\u307F\u4E2D\u2026"})}(0,Kc.createRoot)(document.getElementById("root")).render((0,N.jsx)($p,{}))});Hp();})();
