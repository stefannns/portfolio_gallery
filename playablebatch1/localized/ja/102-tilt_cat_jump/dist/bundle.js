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

(()=>{{let r=document.createElement("style");r.setAttribute("data-locale-font","ja"),r.textContent='@font-face{font-family:"Arial";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"Bangers";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"Playable JP";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"Playful";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"UIBody";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}html,body{font-family:"Playable JP",sans-serif}html:lang(ja) button,html:lang(ja) input{line-height:1.4}',document.head.appendChild(r),document.documentElement.lang="ja"}function Le(r,m){if(!r)throw new Error("Game mount target is missing");let f=String(m??""),$=E=>E.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(d,h)=>{if(h[0]==="#"){let L=h[1].toLowerCase()==="x",R=parseInt(h.slice(L?2:1),L?16:10);return R>0&&R<=1114111?String.fromCodePoint(R):"\uFFFD"}return{amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0"}[h.toLowerCase()]||d});for(;r.firstChild;)r.removeChild(r.firstChild);let U=[{element:r,tag:"",svg:r.namespaceURI==="http://www.w3.org/2000/svg"}],y=/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i,x=0;for(;x<f.length;){if(f.startsWith("<!--",x)){let o=f.indexOf("-->",x+4);x=o<0?f.length:o+3;continue}if(f[x]!=="<"){let o=f.indexOf("<",x),k=o<0?f.length:o;U[U.length-1].element.appendChild(document.createTextNode($(f.slice(x,k)))),x=k;continue}let E=x+1,d="";for(;E<f.length;E++){let o=f[E];if(d)o===d&&(d="");else if(o==='"'||o==="'")d=o;else if(o===">")break}if(E>=f.length)throw new Error("Incomplete game markup");let h=f.slice(x+1,E);if(x=E+1,/^\s*!/.test(h))continue;let L=/^\s*\/\s*([\w:-]+)/.exec(h);if(L){for(let o=U.length-1;o>0;o--)if(U[o].tag.toLowerCase()===L[1].toLowerCase()){U.length=o;break}continue}let R=/^\s*([\w:-]+)/.exec(h);if(!R)throw new Error("Invalid game markup");let D=R[1],J=U[U.length-1],K=D.toLowerCase()==="svg"||J.svg&&J.tag.toLowerCase()!=="foreignobject",P=K?document.createElementNS("http://www.w3.org/2000/svg",D):document.createElement(D),le=h.slice(R[0].length).replace(/\/\s*$/,""),X=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,A;for(;A=X.exec(le);){let o=A[1],k=$(A[2]??A[3]??A[4]??"");P.setAttribute(o,k)}J.element.appendChild(P),!y.test(D)&&!/\/\s*$/.test(h)&&U.push({element:P,tag:D,svg:K})}return f}document.documentElement.lang="ja";(()=>{"use strict";var Fe,ve;let r=document.getElementById("root"),m=(e,n,a)=>Math.max(n,Math.min(a,e)),f=!0,$=!1,U=[];function y(e,n,a,i){e.addEventListener(n,a,i),U.push(()=>e.removeEventListener(n,a,i))}function x(e){let n=document.createElement("style");n.textContent="*{box-sizing:border-box}html,body,#root{margin:0;width:100%;height:100%;overflow:hidden;-webkit-tap-highlight-color:transparent}body{font-family:Arial,sans-serif}button{font:inherit;cursor:pointer;touch-action:manipulation}button:focus-visible{outline:3px solid #8ec5ff;outline-offset:4px}.guide{position:absolute;z-index:8;left:25px;right:25px;top:33%;text-align:center;font-size:18px;font-weight:700;line-height:1.35;pointer-events:none;animation:guide-breathe 2s ease-in-out infinite;transition:opacity .25s}.guide.gone{opacity:0;visibility:hidden}@keyframes guide-breathe{50%{opacity:.65;transform:scale(.975)}}.sensor{position:absolute;z-index:10;bottom:25px;left:50%;transform:translateX(-50%);border:1px solid currentColor;border-radius:24px;background:#ffffff10;color:inherit;padding:10px 19px;font-size:13px;white-space:nowrap;min-height:40px}.sensor[hidden]{display:none}@media(prefers-reduced-motion:reduce){.guide{animation:none!important}}"+e,document.head.append(n)}function E(){var e;(e=r.querySelector(".guide"))==null||e.classList.add("gone")}let d;function h(){try{d||(d=new(window.AudioContext||window.webkitAudioContext)),d.state==="suspended"&&d.resume().catch(()=>{})}catch{}}function L(e=400,n=.1,a=.15,i="sine",t=0){if(!(!d||!f))try{let s=d.currentTime,l=d.createOscillator(),j=d.createGain();l.type=i,l.frequency.setValueAtTime(e,s),t&&l.frequency.exponentialRampToValueAtTime(Math.max(20,t),s+n),j.gain.setValueAtTime(1e-4,s),j.gain.exponentialRampToValueAtTime(a,s+.008),j.gain.exponentialRampToValueAtTime(1e-4,s+n),l.connect(j),j.connect(d.destination),l.start(s),l.stop(s+n+.02),l.onended=()=>{l.disconnect(),j.disconnect()}}catch{}}function R({gyro:e=!1,shake:n=!1,onTilt:a=()=>{},onShake:i=()=>{}}={}){let t=window.tt,s=!1,l=!1,j=!1,V=null,M=null,Ce=0,ie=0,ue=-2e3,Me=-2e3,g={x:0,y:0,yaw:0,pitch:0,roll:0,received:!1},Ue=(c,u)=>Math.atan2(Math.sin(c-u),Math.cos(c-u));function Ae(c){if(!f||!c||c.result===-1)return;let u=Number(c.pitch??c.x)||0,B=Number(c.yaw??c.y)||0,G=Number(c.roll??c.z)||0;V||(V={pitch:u,yaw:B,roll:G}),g.pitch=u,g.yaw=B,g.roll=G,g.x=m(Ue(G,V.roll)/.42,-1,1),g.y=m(Ue(u,V.pitch)/.42,-1,1),Math.abs(g.x)<.025&&(g.x=0),Math.abs(g.y)<.025&&(g.y=0),g.received=!0,a(g)}function ke(c){if(!f||!c)return;let u={x:Number(c.x)||0,y:Number(c.y)||0,z:Number(c.z)||0};M||(M={...u});let B=Math.max(.1,Math.hypot(M.x,M.y,M.z)),G=Math.hypot(u.x-M.x,u.y-M.y,u.z-M.z)/B;for(let he of["x","y","z"])M[he]=M[he]*.82+u[he]*.18;if(Ce++<5)return;let ne=performance.now();ne-Me<1300||(ne-ue>1400&&(ie=0),G>.55&&ne-ue>200&&(ue=ne,ie++,ie>=2&&(ie=0,Me=ne,i())))}function se(c,u=!1){let B=r.querySelector(".sensor");B&&(B.textContent=c,B.hidden=u)}function Ie(){if(!(s||!f)){if(s=!0,V=null,M=null,Ce=0,e&&(t!=null&&t.startGyroscope)&&(t!=null&&t.onGyroscopeChange)&&(l=!0,t.onGyroscopeChange(Ae),t.startGyroscope({interval:50,fail:()=>{l=!1,s=!1,se("\u50BE\u304D\u64CD\u4F5C\u3092\u30AA\u30F3")}})),n&&(t!=null&&t.startAccelerometer)&&(t!=null&&t.onAccelerometerChange)&&t.startAccelerometer({success:()=>{j=!0,t.onAccelerometerChange(ke)},fail:()=>{s=!1,se("\u50BE\u304D\u64CD\u4F5C\u3092\u30AA\u30F3")}}),e&&!l||!e&&n&&!(t!=null&&t.startAccelerometer)){s=!1,se("\u50BE\u304D\u64CD\u4F5C\u3092\u5229\u7528\u3067\u304D\u307E\u305B\u3093");return}se("\u50BE\u304D\u64CD\u4F5C\u30AA\u30F3",!0)}}function re(){var c,u,B,G;s=!1,l&&((c=t==null?void 0:t.offGyroscopeChange)==null||c.call(t,Ae),(u=t==null?void 0:t.stopGyroscope)==null||u.call(t,{}),l=!1),j&&((B=t==null?void 0:t.offAccelerometerChange)==null||B.call(t,ke),(G=t==null?void 0:t.stopAccelerometer)==null||G.call(t),j=!1),g.x=0,g.y=0,V=null,M=null}let Se=r.querySelector(".sensor");return Se&&y(Se,"click",c=>{c.stopPropagation(),h(),Ie()}),y(window,"pagehide",re),y(document,"visibilitychange",()=>{document.hidden&&re()}),y(window,"message",c=>{var u;c.source!==parent||((u=c.data)==null?void 0:u.type)!=="playable-active"||(f=c.data.active===!0,f||(re(),d==null||d.suspend().catch(()=>{})))}),{state:g,start:Ie,stop:re,recenter(){V=null}}}function D(e){let n=390,a=598,i=e.getContext("2d");function t(){let s=e.getBoundingClientRect();n=Math.max(1,s.width),a=Math.max(1,s.height);let l=Math.min(2,window.devicePixelRatio||1);e.width=Math.round(n*l),e.height=Math.round(a*l),i.setTransform(l,0,0,l,0,0)}return t(),y(window,"resize",t),{ctx:i,get W(){return n},get H(){return a}}}function J(e){let n=0;function a(i){if($)return;let t=Math.min(.034,(i-(n||i))/1e3);n=i,document.hidden||e(f?t:0,i/1e3),requestAnimationFrame(a)}requestAnimationFrame(a)}y(window,"pagehide",()=>{$=!0,U.splice(0).forEach(e=>e()),d==null||d.close().catch(()=>{})});let K={};function P(e,n){return K[e]??n}async function le(e=()=>{}){let n,a=new AbortController;try{n=setTimeout(()=>a.abort(),1800);let i=await fetch("./game.config.json",{signal:a.signal});if(!i.ok)throw new Error("\u8A2D\u5B9A\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093");let t=await i.json();for(let s of["texts","tweaks","images"])for(let l of Array.isArray(t[s])?t[s]:[])l&&typeof l.id=="string"&&(K[l.id]=s==="images"?l.path:l.value);e(),r.dataset.config="loaded"}catch{r.dataset.config="defaults"}finally{clearTimeout(n)}}x("@font-face{font-family:Bangers;src:url('./assets/Bangers-Regular.woff2')}body{background:#fbf0ce;color:#56341d}.cat-game{position:relative;width:100%;height:100%;overflow:hidden;touch-action:none}canvas{width:100%;height:100%;display:block}.cat-game .guide{color:#69422b;text-shadow:0 1px #fff;font-family:Bangers,Arial,sans-serif;font-size:23px;top:33%}.hud{position:absolute;top:27px;left:30px;right:30px;display:flex;justify-content:space-between;font:28px Bangers,Arial,sans-serif;pointer-events:none}.cat-game .sensor{background:#fff5dfcf;border-color:#c89a6d;color:#69422b;bottom:24px}.result{position:absolute;inset:0;z-index:15;display:grid;place-items:center;background:#57341e36;backdrop-filter:blur(3px)}.result[hidden]{display:none}.card{width:calc(100% - 60px);max-width:330px;text-align:center;background:#fff4d9;border:2px solid #a16a43;border-radius:18px;padding:28px 22px;box-shadow:0 6px 0 #d8b887,0 18px 45px #44281140}.card h1{font:32px Bangers;margin:0 0 12px}.height{font:58px Bangers;color:#b96932}.card p{font-size:14px}.card button{border:2px solid #8d4d29;border-radius:12px;background:#c78b58;color:#fff5de;font:22px Bangers;padding:10px 25px;box-shadow:0 3px 0 #8b4e2c}"),Le(r,'<div class="cat-game"><canvas aria-label="\u68DA\u3092\u98DB\u3073\u79FB\u308B\u732B"></canvas><div class="hud"><span class="score">0m</span><span class="time">60s</span></div><div class="guide">\u50BE\u3051\u3066\u30EC\u30FC\u30B6\u30FC\u3092\u52D5\u304B\u305D\u3046</div><button class="sensor">\u50BE\u304D\u64CD\u4F5C\u3092\u30AA\u30F3</button><div class="result" hidden><div class="card"><h1>\u898B\u4E8B\u306A\u30B8\u30E3\u30F3\u30D7\uFF01</h1><div class="height">0m</div><p>\u3082\u3063\u3068\u4E0A\u3092\u76EE\u6307\u3057\u3066\u307F\u308B\uFF1F</p><button>\u3082\u3046\u4E00\u5EA6</button></div></div></div>');let X=r.querySelector("canvas"),A=D(X),{ctx:o}=A,k=new Image,I=new Image;k.src="./assets/leaping-tabby.webp",I.src="./assets/idle-tabby-v1.webp";let q=new Image,S=new Image,Q=new Map;q.src="./assets/storybook-v2/cozy-wall.webp",S.src="./assets/storybook-v3/honey-shelf-front.webp",S.onload=()=>Q.clear();let pe=r.querySelector(".score"),ce=r.querySelector(".time"),ge=r.querySelector(".result"),Z=60,b="ready",_=60,F=0,ee=0,v=[],z=195,w=400,W=0,H=0,Y=195,N=260,oe=400,O=0,T=195,p=null,te=-1,ae=new Set;function C(){return A.H*390/A.W}function me(e){let n=(e.step||0)+1,a=n%3===0,i=e.x+e.w/2,t=a?i>=195?-1:1:i>245?-1:i<145?1:Math.random()<.5?-1:1,s=a?165+Math.random()*60:45+Math.random()*75;return{x:m(i+t*s,65,325)-46,y:e.y-(a?48+Math.random()*14:69+Math.random()*12),w:92,step:n}}function ye(){b="ready",te=-1,_=Z,F=0,ee=0,z=195,Y=195,oe=C()-163,w=oe,W=0,H=0,O=0,T=195,v=[{x:148,y:oe+35,w:94,step:0}],p=v[0],r.dataset.grounded="true";for(let e=1;e<60;e++)v.push(me(v[v.length-1]));N=C()*.45,ge.hidden=!0,pe.textContent="0m",ce.textContent=Z+"s",r.dataset.phase=b,r.querySelector(".guide").classList.remove("gone")}let xe=R({gyro:!0,onTilt:e=>{T=m(195+e.x*175,30,360),N=m(C()*.35+e.y*C()*.2,95,C()*.65),b==="ready"&&(Math.abs(e.x)>.08||Math.abs(e.y)>.08)&&de()}});function ze(){return N<w-F-6}function fe(){!p||!ze()||(p=null,W=-540,H=m((T-z)*2.7,-440,440),O=.18,L(480+Math.random()*70,.065,.07,"sine",620))}function de(){b==="ready"&&(h(),E(),b="playing",r.dataset.phase=b,fe())}function Be(){b="finished",r.dataset.phase=b,ge.hidden=!1,r.querySelector(".height").textContent=Math.floor(ee/8)+"m",L(440,.3,.12,"sine",220)}y(r.querySelector(".card button"),"click",ye),y(X,"pointerdown",e=>{h(),xe.start(),X.setPointerCapture(e.pointerId),we(e),de()});function we(e){let n=X.getBoundingClientRect();T=m((e.clientX-n.left)*390/n.width,25,365),N=m((e.clientY-n.top)*390/n.width,70,C()*.8)}y(X,"pointermove",e=>{(e.buttons||e.pointerType==="touch")&&we(e)}),y(window,"keydown",e=>{["ArrowLeft","ArrowRight"].includes(e.key)&&(e.preventDefault(),ae.add(e.key),de(),xe.start())}),y(window,"keyup",e=>ae.delete(e.key));function Ee(e){if(!S.complete||!S.naturalWidth)return null;if(Q.has(e))return Q.get(e);let n=document.createElement("canvas");n.width=Math.ceil(e*2),n.height=26;let a=n.getContext("2d"),i=S.naturalWidth,t=S.naturalHeight,s=i*52/1024,l=Math.min(n.width*.18,s*n.height/t);return a.drawImage(S,0,0,s,t,0,0,l,n.height),a.drawImage(S,s,0,i-s*2,t,l,0,n.width-l*2,n.height),a.drawImage(S,i-s,0,s,t,n.width-l,0,l,n.height),Q.set(e,n),n}function Pe(e){let n=e.y-F,a=Ee(e.w);o.save(),o.shadowColor="#85593833",o.shadowBlur=5,o.shadowOffsetY=4,a?o.drawImage(a,e.x,n-13*(3/67),e.w,13):(o.fillStyle="#c18b5a",o.beginPath(),o.roundRect(e.x,n,e.w,13,4),o.fill()),o.restore()}function qe(){let e=C();if(o.fillStyle="#fcf2d5",o.fillRect(0,0,390,e),q.complete&&q.naturalWidth){let n=Math.max(390/q.naturalWidth,e/q.naturalHeight),a=q.naturalWidth*n,i=q.naturalHeight*n;o.drawImage(q,(390-a)/2,(e-i)/2,a,i)}}ye();function Te(e){_=Math.max(0,_-e),ae.has("ArrowLeft")&&(T=Math.max(25,T-260*e)),ae.has("ArrowRight")&&(T=Math.min(365,T+260*e));let n=m((T-z)*5.5,-420,420);H+=(n-H)*(1-Math.exp(-(p?12:5.5)*e));let a=m(z+H*e,25,365);if((a===25||a===365)&&(H=0),z=a,p&&(z+23<=p.x||z-23>=p.x+p.w?p=null:(w=p.y-35,W=0,fe())),!p){let t=w;if(W+=1120*e,w+=W*e,W>0){for(let s of v)if(t+35<=s.y+2&&w+35>=s.y&&z+23>s.x&&z-23<s.x+s.w){w=s.y-35,W=0,p=s,O=.18,fe();break}}}w-F<C()*.43&&(F=w-C()*.43),ee=Math.max(ee,oe-w);let i=v[v.length-1];i.y>F-250&&v.push(me(i)),v=v.filter(t=>t.y<F+C()+150),pe.textContent=Math.floor(ee/8)+"m",ce.textContent=Math.ceil(_)+"s",r.dataset.grounded=String(!!p),(w-F>C()+90||_<=0)&&Be()}let be={x:293.5/570,y:451.5/454},je=((ve=(Fe=window.matchMedia)==null?void 0:Fe.call(window,"(prefers-reduced-motion: reduce)"))==null?void 0:ve.matches)||!1;function Re(e){if(H>15?te=1:H<-15&&(te=-1),o.save(),p&&I.complete&&I.naturalWidth){let n=b==="playing"&&f&&!je?Math.sin(e*2.5)*.009:0,a=b==="playing"&&O>0?1-.06*(O/.18):1,i=a*(1+n),t=70/I.naturalHeight;o.translate(z,w-F+35),te>0&&o.scale(-1,1),o.scale(1/Math.sqrt(i),i),o.drawImage(I,-I.naturalWidth*be.x*t,-I.naturalHeight*be.y*t,I.naturalWidth*t,I.naturalHeight*t)}else{o.translate(z,w-F),te>0&&o.scale(-1,1);let n=O?.86:1+Math.min(.06,Math.abs(W)/8e3);o.scale(1/n,n),k.complete&&k.naturalWidth&&o.drawImage(k,-47,-35,94,70)}o.restore()}J((e,n)=>{b==="playing"&&Te(e),O=Math.max(0,O-e),Y+=(T-Y)*(1-Math.exp(-14*e)),o.save(),o.scale(A.W/390,A.W/390),qe();for(let a of v)a.y-F>-15&&a.y-F<C()+15&&Pe(a);o.fillStyle="#ed315b22",o.beginPath(),o.arc(Y,N,17,0,Math.PI*2),o.fill(),o.fillStyle="#ff316144",o.beginPath(),o.arc(Y,N,10,0,Math.PI*2),o.fill(),o.fillStyle="#d71e42",o.beginPath(),o.arc(Y,N,5,0,Math.PI*2),o.fill(),o.fillStyle="#fff9",o.beginPath(),o.arc(Y-1,N-1,1.4,0,Math.PI*2),o.fill(),Re(n),o.restore()}),le(()=>{r.querySelector(".guide").textContent=String(P("GUIDE","\u50BE\u3051\u3066\u30EC\u30FC\u30B6\u30FC\u3092\u52D5\u304B\u305D\u3046"));let e=P("CAT","./assets/leaping-tabby.webp");k.getAttribute("src")!==e&&(k.src=e);let n=String(P("CAT_IDLE","./assets/idle-tabby-v1.webp"));I.getAttribute("src")!==n&&(I.src=n);let a=String(P("BACKDROP","./assets/storybook-v2/cozy-wall.webp")),i=String(P("PLATFORM","./assets/storybook-v3/honey-shelf-front.webp"));q.getAttribute("src")!==a&&(q.src=a),S.getAttribute("src")!==i&&(Q.clear(),S.src=i),Z=m(Number(P("ROUND_SECONDS",60))||60,20,120),b==="ready"&&(_=Z,ce.textContent=Z+"s")})})();(()=>{let r=document.createElement("style");r.dataset.batch3Ui="20261116",r.textContent=`
@font-face{font-family:UIBody;src:url('./assets/ui/Poppins-Regular.woff2') format('woff2');font-weight:400;font-style:normal;font-display:swap}
@font-face{font-family:UIBody;src:url('./assets/ui/Poppins-Bold.woff2') format('woff2');font-weight:600 900;font-style:normal;font-display:swap}
html,body,#root{font-family:UIBody,system-ui,sans-serif;-webkit-text-size-adjust:100%}
button{font-family:UIBody,system-ui,sans-serif;font-size:16px;font-weight:700;line-height:1.3;min-height:44px}
button:focus-visible{outline:3px solid currentColor;outline-offset:4px}
button:disabled{opacity:.55}
[hidden]{display:none!important}
.guide{font-size:18px;line-height:1.4;text-wrap:balance}
.hud{top:30px;left:30px;right:30px;font-size:28px;line-height:1.2;font-variant-numeric:tabular-nums}
.hud.center{justify-content:center}
.bottom{bottom:50px;left:30px;right:30px;gap:10px}
.bottom .capability{min-height:44px;padding:10px 14px;font-size:14px;line-height:1.25;white-space:normal}
.status{font-size:13px;line-height:1.4;bottom:108px;text-wrap:balance}
.pill{font-size:16px;line-height:1.3;min-height:44px;padding:11px 22px}
.modal{padding:30px 30px 50px}
.result{max-height:100%;overflow-y:auto;padding:28px 22px}
.result h2{font-family:Playful,UIBody,sans-serif;font-size:24px;line-height:1.25;text-wrap:balance;overflow-wrap:anywhere}
.result p{font-size:15px;line-height:1.6;overflow-wrap:anywhere}
.result .value{line-height:1.2;overflow-wrap:anywhere}
.smallcaps{font-size:12px;letter-spacing:1.4px;line-height:1.4}

.cat-game .hud{top:30px;font-size:28px}
.cat-game .guide{font-family:Bangers,UIBody,sans-serif;font-size:20px;letter-spacing:.5px;line-height:1.3}
.cat-game .sensor{bottom:50px;min-height:44px;font:700 14px/1.3 UIBody,system-ui,sans-serif}
.cat-game .result{padding:30px 30px 50px;display:grid;overflow:auto}
.cat-game .card{width:100%;max-width:330px;padding:28px 22px}
.card h1{font:400 24px/1.3 Bangers,UIBody,sans-serif}
.height{font:400 48px/1.15 Bangers,UIBody,sans-serif}
.card p{font:400 15px/1.6 UIBody,system-ui,sans-serif}
.card button{font:400 20px/1.3 Bangers,UIBody,sans-serif;min-height:44px}
`,document.head.append(r)})();})();
