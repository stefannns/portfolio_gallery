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

(()=>{{let s=document.createElement("style");s.setAttribute("data-locale-font","ja"),s.textContent='@font-face{font-family:"Arial";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"Georgia";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"Playable JP";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"Playful";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"UIBody";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}html,body{font-family:"Playable JP",sans-serif}html:lang(ja) button,html:lang(ja) input{line-height:1.4}',document.head.appendChild(s),document.documentElement.lang="ja"}function je(s,b){if(!s)throw new Error("Game mount target is missing");let u=String(b??""),J=P=>P.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(g,U)=>{if(U[0]==="#"){let G=U[1].toLowerCase()==="x",T=parseInt(U.slice(G?2:1),G?16:10);return T>0&&T<=1114111?String.fromCodePoint(T):"\uFFFD"}return{amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0"}[U.toLowerCase()]||g});for(;s.firstChild;)s.removeChild(s.firstChild);let E=[{element:s,tag:"",svg:s.namespaceURI==="http://www.w3.org/2000/svg"}],k=/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i,z=0;for(;z<u.length;){if(u.startsWith("<!--",z)){let m=u.indexOf("-->",z+4);z=m<0?u.length:m+3;continue}if(u[z]!=="<"){let m=u.indexOf("<",z),L=m<0?u.length:m;E[E.length-1].element.appendChild(document.createTextNode(J(u.slice(z,L)))),z=L;continue}let P=z+1,g="";for(;P<u.length;P++){let m=u[P];if(g)m===g&&(g="");else if(m==='"'||m==="'")g=m;else if(m===">")break}if(P>=u.length)throw new Error("Incomplete game markup");let U=u.slice(z+1,P);if(z=P+1,/^\s*!/.test(U))continue;let G=/^\s*\/\s*([\w:-]+)/.exec(U);if(G){for(let m=E.length-1;m>0;m--)if(E[m].tag.toLowerCase()===G[1].toLowerCase()){E.length=m;break}continue}let T=/^\s*([\w:-]+)/.exec(U);if(!T)throw new Error("Invalid game markup");let _=T[1],Z=E[E.length-1],Q=_.toLowerCase()==="svg"||Z.svg&&Z.tag.toLowerCase()!=="foreignobject",q=Q?document.createElementNS("http://www.w3.org/2000/svg",_):document.createElement(_),de=U.slice(T[0].length).replace(/\/\s*$/,""),$=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,w;for(;w=$.exec(de);){let m=w[1],L=J(w[2]??w[3]??w[4]??"");q.setAttribute(m,L)}Z.element.appendChild(q),!k.test(_)&&!/\/\s*$/.test(U)&&E.push({element:q,tag:_,svg:Q})}return u}document.documentElement.lang="ja";(()=>{"use strict";let s=document.getElementById("root"),b=(e,o,f)=>Math.max(o,Math.min(f,e)),u=!0,J=!1,E=[];function k(e,o,f,t){e.addEventListener(o,f,t),E.push(()=>e.removeEventListener(o,f,t))}function z(e){let o=document.createElement("style");o.textContent="*{box-sizing:border-box}html,body,#root{margin:0;width:100%;height:100%;overflow:hidden;-webkit-tap-highlight-color:transparent}body{font-family:Arial,sans-serif}button{font:inherit;cursor:pointer;touch-action:manipulation}button:focus-visible{outline:3px solid #8ec5ff;outline-offset:4px}.guide{position:absolute;z-index:8;left:25px;right:25px;top:33%;text-align:center;font-size:18px;font-weight:700;line-height:1.35;pointer-events:none;animation:guide-breathe 2s ease-in-out infinite;transition:opacity .25s}.guide.gone{opacity:0;visibility:hidden}@keyframes guide-breathe{50%{opacity:.65;transform:scale(.975)}}.sensor{position:absolute;z-index:10;bottom:25px;left:50%;transform:translateX(-50%);border:1px solid currentColor;border-radius:24px;background:#ffffff10;color:inherit;padding:10px 19px;font-size:13px;white-space:nowrap;min-height:40px}.sensor[hidden]{display:none}@media(prefers-reduced-motion:reduce){.guide{animation:none!important}}"+e,document.head.append(o)}function P(){var e;(e=s.querySelector(".guide"))==null||e.classList.add("gone")}let g;function U(){try{g||(g=new(window.AudioContext||window.webkitAudioContext)),g.state==="suspended"&&g.resume().catch(()=>{})}catch{}}function G(e=400,o=.1,f=.15,t="sine",n=0){if(!(!g||!u))try{let l=g.currentTime,r=g.createOscillator(),h=g.createGain();r.type=t,r.frequency.setValueAtTime(e,l),n&&r.frequency.exponentialRampToValueAtTime(Math.max(20,n),l+o),h.gain.setValueAtTime(1e-4,l),h.gain.exponentialRampToValueAtTime(f,l+.008),h.gain.exponentialRampToValueAtTime(1e-4,l+o),r.connect(h),h.connect(g.destination),r.start(l),r.stop(l+o+.02),r.onended=()=>{r.disconnect(),h.disconnect()}}catch{}}function T({gyro:e=!1,shake:o=!1,onTilt:f=()=>{},onShake:t=()=>{}}={}){let n=window.tt,l=!1,r=!1,h=!1,x=null,F=null,X=0,I=0,Y=-2e3,j=-2e3,y={x:0,y:0,yaw:0,pitch:0,roll:0,received:!1},N=(p,d)=>Math.atan2(Math.sin(p-d),Math.cos(p-d));function O(p){if(!u||!p||p.result===-1)return;let d=Number(p.pitch??p.x)||0,M=Number(p.yaw??p.y)||0,c=Number(p.roll??p.z)||0;x||(x={pitch:d,yaw:M,roll:c}),y.pitch=d,y.yaw=M,y.roll=c,y.x=b(N(c,x.roll)/.42,-1,1),y.y=b(N(d,x.pitch)/.42,-1,1),Math.abs(y.x)<.025&&(y.x=0),Math.abs(y.y)<.025&&(y.y=0),y.received=!0,f(y)}function R(p){if(!u||!p)return;let d={x:Number(p.x)||0,y:Number(p.y)||0,z:Number(p.z)||0};F||(F={...d});let M=Math.max(.1,Math.hypot(F.x,F.y,F.z)),c=Math.hypot(d.x-F.x,d.y-F.y,d.z-F.z)/M;for(let A of["x","y","z"])F[A]=F[A]*.82+d[A]*.18;if(X++<5)return;let v=performance.now();v-j<1300||(v-Y>1400&&(I=0),c>.55&&v-Y>200&&(Y=v,I++,I>=2&&(I=0,j=v,t())))}function D(p,d=!1){let M=s.querySelector(".sensor");M&&(M.textContent=p,M.hidden=d)}function le(){if(!(l||!u)){if(l=!0,x=null,F=null,X=0,e&&(n!=null&&n.startGyroscope)&&(n!=null&&n.onGyroscopeChange)&&(r=!0,n.onGyroscopeChange(O),n.startGyroscope({interval:50,fail:()=>{r=!1,l=!1,D("\u50BE\u304D\u64CD\u4F5C\u3092\u30AA\u30F3")}})),o&&(n!=null&&n.startAccelerometer)&&(n!=null&&n.onAccelerometerChange)&&n.startAccelerometer({success:()=>{h=!0,n.onAccelerometerChange(R)},fail:()=>{l=!1,D("\u50BE\u304D\u64CD\u4F5C\u3092\u30AA\u30F3")}}),e&&!r||!e&&o&&!(n!=null&&n.startAccelerometer)){l=!1,D("\u50BE\u304D\u64CD\u4F5C\u3092\u5229\u7528\u3067\u304D\u307E\u305B\u3093");return}D("\u50BE\u304D\u64CD\u4F5C\u30AA\u30F3",!0)}}function H(){var p,d,M,c;l=!1,r&&((p=n==null?void 0:n.offGyroscopeChange)==null||p.call(n,O),(d=n==null?void 0:n.stopGyroscope)==null||d.call(n,{}),r=!1),h&&((M=n==null?void 0:n.offAccelerometerChange)==null||M.call(n,R),(c=n==null?void 0:n.stopAccelerometer)==null||c.call(n),h=!1),y.x=0,y.y=0,x=null,F=null}let ce=s.querySelector(".sensor");return ce&&k(ce,"click",p=>{p.stopPropagation(),U(),le()}),k(window,"pagehide",H),k(document,"visibilitychange",()=>{document.hidden&&H()}),k(window,"message",p=>{var d;p.source!==parent||((d=p.data)==null?void 0:d.type)!=="playable-active"||(u=p.data.active===!0,u||(H(),g==null||g.suspend().catch(()=>{})))}),{state:y,start:le,stop:H,recenter(){x=null}}}function _(e){let o=390,f=598,t=e.getContext("2d");function n(){let l=e.getBoundingClientRect();o=Math.max(1,l.width),f=Math.max(1,l.height);let r=Math.min(2,window.devicePixelRatio||1);e.width=Math.round(o*r),e.height=Math.round(f*r),t.setTransform(r,0,0,r,0,0)}return n(),k(window,"resize",n),{ctx:t,get W(){return o},get H(){return f}}}function Z(e){let o=0;function f(t){if(J)return;let n=Math.min(.034,(t-(o||t))/1e3);o=t,document.hidden||e(u?n:0,t/1e3),requestAnimationFrame(f)}requestAnimationFrame(f)}k(window,"pagehide",()=>{J=!0,E.splice(0).forEach(e=>e()),g==null||g.close().catch(()=>{})});let Q={};function q(e,o){return Q[e]??o}async function de(e=()=>{}){let o,f=new AbortController;try{o=setTimeout(()=>f.abort(),1800);let t=await fetch("./game.config.json",{signal:f.signal});if(!t.ok)throw new Error("\u8A2D\u5B9A\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093");let n=await t.json();for(let l of["texts","tweaks","images"])for(let r of Array.isArray(n[l])?n[l]:[])r&&typeof r.id=="string"&&(Q[r.id]=l==="images"?r.path:r.value);e(),s.dataset.config="loaded"}catch{s.dataset.config="defaults"}finally{clearTimeout(o)}}z(`
body{background:#170b08;color:#efddac;font-family:Georgia,serif}
.fortune{height:100%;width:100%;position:relative;overflow:hidden;touch-action:none;background:linear-gradient(#16070520,#13060245),url('./assets/shrine.webp') center/cover}
.object{position:absolute;left:50%;top:49%;height:47.6%;width:15.967vh;max-width:35.7%;transform:translate(-50%,-50%);transform-origin:50% 95%;filter:drop-shadow(6px 11px 9px #0009);touch-action:none}
.tube{position:absolute;inset:0;width:100%;height:100%;object-fit:fill;z-index:1;pointer-events:none;user-select:none;-webkit-user-drag:none}
.tube-front{z-index:4;clip-path:polygon(0 4.8%,7% 4.8%,15% 7%,30% 9%,50% 9.6%,70% 9%,85% 7%,94% 4.8%,100% 4.8%,100% 100%,0 100%)}
.sticks{position:absolute;inset:0;z-index:2;pointer-events:none}
.stick{position:absolute;display:block;max-width:none;transform-origin:50% 100%;pointer-events:none;user-select:none;-webkit-user-drag:none;will-change:transform}
.stick.chosen{z-index:6;transform-origin:50% 50%}
.fortune .guide{top:78%;color:#eed9ac;text-shadow:0 2px 4px #000;font-weight:400;font-family:Georgia,serif;font-size:18px}
.fortune .sensor{bottom:50px;background:#2e140ebb;border-color:#947345;color:#ebd9b0}
.result{position:absolute;inset:0;z-index:20;display:grid;place-items:center;background:#0c06045e}.result[hidden]{display:none}
.paper{position:relative;width:calc(100% - 60px);max-width:330px;min-height:280px;border:2px solid #d5b76d;outline:1px solid #594620;outline-offset:-10px;padding:38px 25px 28px;text-align:center;color:#553917;background:radial-gradient(ellipse at 50% 25%,#faedbd,#d5b66e);box-shadow:0 15px 40px #0008}
.seal{position:absolute;top:-18px;left:calc(50% - 17px);width:34px;height:34px;border-radius:50%;background:#791b24;border:2px solid #b99a5e;color:#f1d291;display:grid;place-items:center;font-size:18px}
.eyebrow{font:12px UIBody,Arial,sans-serif;letter-spacing:2px}.paper h1{font:24px Georgia,serif;margin:25px 0 12px}.paper p{font:16px/1.6 Georgia,serif;margin:0 0 24px}
.paper button{background:#7a1822;color:#f1deb2;border:1px solid #b58b52;padding:11px 22px;box-shadow:0 3px 6px #523a2140;font:16px Georgia,serif;min-height:44px}
.meter{position:absolute;left:calc(50% - 42px);bottom:100px;width:84px;height:2px;background:#dfbd6333;overflow:hidden}.meter i{display:block;height:100%;width:0;background:#d8b66f}
`),je(s,`<div class="fortune">
 <div class="object" role="img" aria-label="\u7B52\u3092\u632F\u3063\u3066\u304A\u307F\u304F\u3058\u3092\u5F15\u3053\u3046">
  <img class="tube" src="./assets/physical-v2/cylinder.webp" alt="">
  <div class="sticks"></div>
  <img class="tube tube-front" src="./assets/physical-v2/cylinder.webp" alt="" aria-hidden="true">
 </div>
 <div class="guide">\u632F\u3063\u3066\u904B\u52E2\u3092\u5360\u304A\u3046</div><div class="meter"><i></i></div><button class="sensor">\u50BE\u304D\u64CD\u4F5C\u3092\u30AA\u30F3</button>
 <div class="result" hidden><div class="paper"><span class="seal">\u2726</span><div class="eyebrow">\u3042\u306A\u305F\u306E\u304A\u307F\u304F\u3058</div><h1></h1><p></p><button>\u3082\u3046\u4E00\u5EA6\u5F15\u304F</button></div></div>
</div>`);let $=[["\u9577\u304F\u7D9A\u304F\u5E78\u904B","\u81EA\u5206\u306E\u30DA\u30FC\u30B9\u3092\u5927\u5207\u306B\u3002\u4ECA\u306E\u7A4D\u307F\u91CD\u306D\u306F\u3001\u9577\u304F\u3042\u306A\u305F\u3092\u652F\u3048\u307E\u3059\u3002"],["\u65B0\u3057\u3044\u59CB\u307E\u308A","\u4ECA\u65E5\u306E\u5C0F\u3055\u306A\u4E00\u6B69\u304C\u3001\u660E\u65E5\u306E\u6249\u3092\u958B\u304D\u307E\u3059\u3002"],["\u7D20\u6575\u306A\u4EF2\u9593","\u5FC3\u306E\u901A\u3058\u308B\u4EBA\u306F\u3001\u601D\u3046\u3088\u308A\u3059\u3050\u305D\u3070\u306B\u3044\u307E\u3059\u3002"],["\u9759\u304B\u306A\u5E78\u904B","\u5FC3\u306B\u3086\u3068\u308A\u304C\u751F\u307E\u308C\u308B\u3068\u3001\u7B54\u3048\u3082\u898B\u3048\u3066\u304D\u307E\u3059\u3002"],["\u660E\u308B\u3044\u672A\u6765","\u8F9B\u62B1\u5F37\u304F\u7D9A\u3051\u305F\u3053\u3068\u304C\u3001\u3082\u3046\u3059\u3050\u5B9F\u3092\u7D50\u3073\u307E\u3059\u3002"],["\u3046\u308C\u3057\u3044\u9A5A\u304D","\u601D\u3044\u304C\u3051\u306A\u3044\u51FA\u6765\u4E8B\u3092\u697D\u3057\u3080\u4F59\u88D5\u3092\u6301\u3063\u3066\u3002"],["\u81EA\u5206\u306E\u9053\u3092\u4FE1\u3058\u3066","\u3042\u306A\u305F\u306B\u306F\u3001\u601D\u3063\u3066\u3044\u308B\u4EE5\u4E0A\u306E\u52C7\u6C17\u304C\u3042\u308A\u307E\u3059\u3002"],["\u305D\u306E\u6642\u304C\u6765\u305F\u3089","\u30C1\u30E3\u30F3\u30B9\u304C\u6765\u305F\u3089\u3001\u4E00\u6B69\u3092\u8E0F\u307F\u51FA\u3057\u3066\u307F\u307E\u3057\u3087\u3046\u3002"]],w=s.querySelector(".object"),m=s.querySelector(".sticks"),L=s.querySelector(".result"),ve=s.querySelector(".meter i"),Me=[1,2,3].map(e=>"./assets/physical-v2/stick"+e+".webp"),ae=[32/850,35/850,42/850],B=[],a={angle:0,av:0,x:0,vx:0,targetX:0,frameX:0,frameY:0,thrustY:0,zoom:1},V=0,S="ready",C=0,he=!1,ee=null,ue=0,ke=0,Ue=0,Se=-1,ie=1,i=null,ge=0,me=-1/0,W=0,se=0,xe=0,re=0,ye=0,Pe=2.8,Xe=-.28,te=e=>(e=b(e,0,1),e*e*(3-2*e));for(let e=0;e<3;e++)for(let o=0;o<7;o++){let f=e*7+o,t=(o+e)%3,n=document.createElement("img");n.className="stick",n.src=Me[t],n.alt="",n.setAttribute("aria-hidden","true"),n.draggable=!1,n.style.zIndex=String(e+1),n.style.filter="brightness("+(.87+e*.065)+")";let l=.3+o*.066+(Math.random()-.5)*.012,r=.74+e*.018,h=.21+o*.095+(Math.random()-.5)*.012,x=Math.atan((h-l)*(369/1100)/(r-.065)),F={el:n,variant:t,row:e,col:o,rootX:l,rootY:r,length:.95+Math.random()*.11,rest:x,angle:x,av:0,bob:0,bv:0,lift:0};B.push(F),m.append(n),n.onload=()=>{n.naturalHeight&&(ae[t]=n.naturalWidth/n.naturalHeight)}}s.dataset.stickCount=String(B.length);let Ce=T({shake:!0,onShake:()=>{ie*=-1,be(.48,ie)}});function be(e,o=1){if(!u||S!=="ready")return;if(!i){let l=B.filter(r=>r.col===6);i=l[Math.floor(Math.random()*l.length)],i.el.dataset.emerging="true"}let f=b(Number(q("SHAKE_EFFORT",2.45)),1,6);U(),P(),V=b(V+e/f,0,1);let t=Math.min(1,e*5);a.av=b(a.av+o*(20+t*80),-180,180);for(let l of B)l.av-=o*t*(.9+Math.random()*1.2),l.bv-=t*(.06+Math.random()*.12);let n=performance.now();me=n,n-Ue>140&&(G(460+Math.random()*250,.05,.08,"triangle",210),Ue=n)}k(w,"pointerdown",e=>{!u||S!=="ready"||ee!==null||e.isPrimary===!1||(U(),Ce.start(),w.setPointerCapture(e.pointerId),ee=e.pointerId,he=!0,ke=ue=e.clientX)}),k(w,"pointermove",e=>{if(!he||e.pointerId!==ee||S!=="ready")return;let o=e.clientX-ue;ue=e.clientX,a.targetX=b((e.clientX-ke)*.3,-22,22),Math.abs(o)>1&&be(Math.abs(o)/180,Math.sign(o))});function ne(){let e=ee;he=!1,ee=null,a.targetX=0,e!==null&&w.hasPointerCapture(e)&&w.releasePointerCapture(e)}for(let e of["pointerup","pointercancel","lostpointercapture"])k(w,e,ne);k(window,"keydown",e=>{e.code==="Space"&&!e.repeat&&(e.preventDefault(),Ce.start(),ie*=-1,be(.37,ie))}),k(document,"visibilitychange",()=>{document.hidden&&ne()}),k(window,"message",e=>{var o;e.source===parent&&((o=e.data)==null?void 0:o.type)==="playable-active"&&!e.data.active&&ne()});function ze(){ne(),i!=null&&i.outside&&m.append(i.el),S="ready",V=0,C=0,i=null,ge=0,me=-1/0,W=0,se=0,xe=0,re=0,ye=0,L.hidden=!0,ve.style.width="0%",Object.assign(a,{angle:0,av:0,x:0,vx:0,targetX:0,frameX:0,frameY:0,thrustY:0,zoom:1});for(let e of B)e.angle=e.rest,e.av=0,e.bob=0,e.bv=0,e.lift=0,e.outside=!1,e.freePose=null,e.outsideStart=null,e.outsideProgress=0,e.el.style.visibility="visible",e.el.style.zIndex=String(e.row+1),delete e.el.dataset.emerging;Ee(0,w.clientWidth,w.clientHeight),Ie(w.clientWidth,w.clientHeight),s.dataset.phase=S}k(s.querySelector(".paper button"),"click",ze);function Ye(){let e=Math.floor(Math.random()*$.length);e===Se&&(e=(e+1)%$.length),Se=e,s.querySelector(".paper h1").textContent=$[e][0],s.querySelector(".paper p").textContent=$[e][1],L.hidden=!1,S="revealed",s.dataset.phase=S,G(660,.5,.07,"sine",880)}function Ae(e,o){e.pose=o,e.el.style.left=o.x-o.width/2+"px",e.el.style.top=o.y-o.length+"px",e.el.style.width=o.width+"px",e.el.style.height=o.length+"px",e.el.style.transform="rotate("+o.angle*180/Math.PI+"deg)"}function Ee(e,o,f){for(let t of B){if(t===i&&t.freePose){let j=t.length*f,y=b(j*ae[t.variant],7,16);t.angle=t.freePose.angle,Ae(t,{x:t.freePose.x*o,y:t.freePose.y*f,length:j,width:y,angle:t.angle});continue}let n=t===i,l=Math.max(.01,t.rootY-.03),r=n?b(t.lift/l,0,1):0,h=n?t.rest*(1-r)+Xe*r:t.rest,x=n?58:38+t.row*5+t.col%3*3;t.av+=(-(t.angle-h)*x-t.av*(n?10:6.5)-a.av*Math.PI/180*.11)*e,t.angle+=t.av*e,t.bv+=(-t.bob*86-t.bv*8)*e,t.bob=b(t.bob+t.bv*e,-.065,.012);let F=(t.rootY+t.bob-t.lift)*f,X=t.rootX*o;if(F>f*.065){let j=Math.max(2,F-f*.065),y=b(t.length*f*ae[t.variant],7,16)/2,N=Math.atan((o*.13+y-X)/j),O=Math.atan((o*.87-y-X)/j);t.angle<N&&(t.angle=N,t.av=n?Math.max(0,t.av):Math.abs(t.av)*.3,n||(t.bv-=.01)),t.angle>O&&(t.angle=O,t.av=n?Math.min(0,t.av):-Math.abs(t.av)*.3,n||(t.bv-=.01))}let I=t.length*f,Y=b(I*ae[t.variant],7,16);Ae(t,{x:X,y:F,length:I,width:Y,angle:t.angle})}}function Ie(e,o,f=0){if(a.frameX=0,a.frameY=0,a.zoom=1,i){let t=a.angle*Math.PI/180,n=Math.cos(t),l=Math.sin(t),r=e*.5,h=o*.95,x=s.clientWidth*.5-e*.5+a.x,F=s.clientHeight*.49-o*.5+a.thrustY,X=(c,v,A=a.zoom)=>({x:x+r+A*((c-r)*n-(v-h)*l),y:F+h+A*((c-r)*l+(v-h)*n)}),I=[{x:0,y:0},{x:e,y:0},{x:e,y:o},{x:0,y:o}];for(let c of B){let v=c.pose;if(!v)continue;let A=Math.cos(v.angle),fe=Math.sin(v.angle),pe=v.width/2;for(let K of[0,v.length])for(let oe of[-1,1])I.push({x:v.x+fe*K+oe*A*pe,y:v.y-A*K+oe*fe*pe})}let Y=I.map(c=>X(c.x,c.y,1)),j=Math.max(...Y.map(c=>c.x))-Math.min(...Y.map(c=>c.x)),y=Math.max(...Y.map(c=>c.y))-Math.min(...Y.map(c=>c.y)),N=i.outside?1-i.outsideProgress:b((i.lift-.1)/(i.rootY+.045-.1),0,1),O=1-.18*te(N);a.zoom=Math.min(O,Math.max(1,s.clientWidth-60)/Math.max(1,j),Math.max(1,s.clientHeight-150)/Math.max(1,y));let R=I.map(c=>X(c.x,c.y)),D=Math.min(...R.map(c=>c.x)),le=Math.max(...R.map(c=>c.x)),H=Math.min(...R.map(c=>c.y)),ce=Math.max(...R.map(c=>c.y)),p=(c,v,A,fe=30,pe=30)=>{let K=fe-c,oe=A-pe-v;if(K<=oe+.01)return b(0,K,Math.max(K,oe));let we=8-c,Fe=A-8-v;return we<=Fe?b(0,we,Fe):(we+Fe)/2};a.frameX=p(D,le,s.clientWidth),a.frameY=p(H,ce,s.clientHeight,30,120);let d=i.pose,M=X(d.x+Math.sin(d.angle)*d.length/2,d.y-Math.cos(d.angle)*d.length/2);M.x+=a.frameX,M.y+=a.frameY,i.worldCenter&&f>0&&(i.velocity={x:(M.x-i.worldCenter.x)/f,y:(M.y-i.worldCenter.y)/f}),i.worldCenter=M}w.style.transform=`translate(-50%,-50%) translate(${a.x+a.frameX}px,${a.frameY+a.thrustY}px) rotate(${a.angle}deg) scale(${a.zoom})`}Z(e=>{let o=w.clientHeight,f=w.clientWidth;if(a.av+=(-a.angle*70-a.av*10)*e,a.angle=b(a.angle+a.av*e,-11,11),a.vx+=((a.targetX-a.x)*80-a.vx*10)*e,a.x+=a.vx*e,S==="ready"&&(V=Math.max(0,V-e*.025),i)){performance.now()-me<650&&(ge+=e),W=Math.min(V,b(ge/Pe,0,1));let t=(i.rootY-.03)*.18*W;i.lift+=(t-i.lift)*Math.min(1,e*3.5),W>=.999&&(S="picking",C=0,se=i.lift,xe=a.angle,re=a.angle,ye=a.thrustY,ne(),s.dataset.phase=S)}if(S==="picking"){C+=e;let t=b(C/.4,0,1),n=1-te(t),l=Math.sin(t*Math.PI*4)*Math.sin(t*Math.PI)*(1-.3*t);a.angle=xe*n+6*l,a.thrustY=ye*n+3*l,e>0&&(a.av=(a.angle-re)/e),re=a.angle;let r=i.rootY+.045;if(C<1.35)i.lift=se+(r-se)*te((C-.25)/1.1);else if(C<1.85)i.lift=r+.008*Math.sin((C-1.35)/.5*Math.PI);else if(!i.outsideStart)i.lift=r;else if(C<2.45){let h=te((C-1.85)/.6),x=i.outsideStart;i.freePose={x:x.x+(-.8-x.x)*h,y:x.y+(-.055-x.y)*h,angle:x.angle+(.08-x.angle)*h}}else{let h=te((C-2.45)/1);i.freePose={x:-.8,y:-.055+.995*h,angle:.08},i.outsideProgress=h}}if(Ee(e,f,o),Ie(f,o,e),ve.style.width=W*100+"%",s.dataset.shakeProgress=W.toFixed(3),S==="picking"&&C>=1.35&&!i.outside){let t=i.pose;t.y+Math.abs(Math.sin(t.angle))*t.width/2<=o*.035&&(w.append(i.el),i.el.style.zIndex="6",i.outside=!0,i.outsideProgress=0)}if(S==="picking"&&C>=1.85&&i.outside&&!i.outsideStart){let t=i.pose;i.outsideStart={x:t.x/f,y:t.y/o,angle:t.angle}}S==="picking"&&C>=3.55&&(a.thrustY=0,a.angle=0,Ye())}),ze(),de(()=>{s.querySelector(".guide").textContent=String(q("GUIDE","\u632F\u3063\u3066\u904B\u52E2\u3092\u5360\u304A\u3046")),s.querySelector(".fortune").style.backgroundImage="linear-gradient(#16070520,#13060245),url("+JSON.stringify(String(q("BACKGROUND","./assets/shrine.webp")))+")",s.querySelectorAll(".tube").forEach(e=>{e.src=String(q("TUBE","./assets/physical-v2/cylinder.webp"))});for(let e of B)e.el.src=String(q("STICK_"+(e.variant+1),Me[e.variant]))})})();(()=>{let s=document.createElement("style");s.dataset.batch3Ui="20261116",s.textContent=`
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

.fortune .guide{font:400 18px/1.4 Georgia,serif;top:78%;left:30px;right:30px}
.fortune .sensor{bottom:50px;min-height:44px;font:700 14px/1.3 UIBody,system-ui,sans-serif}
.fortune .result{padding:30px 30px 50px;overflow:auto;display:grid}
.paper{width:100%;max-width:330px;padding:36px 25px 28px}
.paper h1{font-size:24px;line-height:1.3}.paper p{font-size:16px;line-height:1.6}
.paper button{font-size:16px;min-height:44px}.eyebrow{font:400 12px/1.4 UIBody,system-ui,sans-serif;letter-spacing:2px}
.fortune .meter{bottom:100px}
`,document.head.append(s)})();})();
