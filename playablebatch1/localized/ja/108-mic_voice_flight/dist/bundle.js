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

(()=>{{let l=document.createElement("style");l.setAttribute("data-locale-font","ja"),l.textContent='@font-face{font-family:"Arial";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"FlightPixel";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"Playable JP";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"Playful";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"UIBody";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}html,body{font-family:"Playable JP",sans-serif}html:lang(ja) button,html:lang(ja) input{line-height:1.4}',document.head.appendChild(l),document.documentElement.lang="ja"}function Mt(l,K){if(!l)throw new Error("Game mount target is missing");let k=String(K??""),at=M=>M.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(z,y)=>{if(y[0]==="#"){let b=y[1].toLowerCase()==="x",u=parseInt(y.slice(b?2:1),b?16:10);return u>0&&u<=1114111?String.fromCodePoint(u):"\uFFFD"}return{amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0"}[y.toLowerCase()]||z});for(;l.firstChild;)l.removeChild(l.firstChild);let I=[{element:l,tag:"",svg:l.namespaceURI==="http://www.w3.org/2000/svg"}],dt=/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i,U=0;for(;U<k.length;){if(k.startsWith("<!--",U)){let x=k.indexOf("-->",U+4);U=x<0?k.length:x+3;continue}if(k[U]!=="<"){let x=k.indexOf("<",U),W=x<0?k.length:x;I[I.length-1].element.appendChild(document.createTextNode(at(k.slice(U,W)))),U=W;continue}let M=U+1,z="";for(;M<k.length;M++){let x=k[M];if(z)x===z&&(z="");else if(x==='"'||x==="'")z=x;else if(x===">")break}if(M>=k.length)throw new Error("Incomplete game markup");let y=k.slice(U+1,M);if(U=M+1,/^\s*!/.test(y))continue;let b=/^\s*\/\s*([\w:-]+)/.exec(y);if(b){for(let x=I.length-1;x>0;x--)if(I[x].tag.toLowerCase()===b[1].toLowerCase()){I.length=x;break}continue}let u=/^\s*([\w:-]+)/.exec(y);if(!u)throw new Error("Invalid game markup");let $=u[1],d=I[I.length-1],Z=$.toLowerCase()==="svg"||d.svg&&d.tag.toLowerCase()!=="foreignobject",H=Z?document.createElementNS("http://www.w3.org/2000/svg",$):document.createElement($),O=y.slice(u[0].length).replace(/\/\s*$/,""),X=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,T;for(;T=X.exec(O);){let x=T[1],W=at(T[2]??T[3]??T[4]??"");H.setAttribute(x,W)}d.element.appendChild(H),!dt.test($)&&!/\/\s*$/.test(y)&&I.push({element:H,tag:$,svg:Z})}return k}document.documentElement.lang="ja";(()=>{"use strict";let l=document.getElementById("root"),K=(t,e,o)=>Math.max(e,Math.min(o,t)),k=(t,e)=>t+Math.random()*(e-t),at=t=>t[Math.floor(Math.random()*t.length)],I=t=>t[t.length-1],dt=t=>{for(let e=t.length-1;e>0;e--){let o=Math.floor(Math.random()*(e+1));[t[e],t[o]]=[t[o],t[e]]}return t},U=[],M=[],z=!0,y=!1,b;function u(t,e,o,r){t.addEventListener(e,o,r),U.push(()=>t.removeEventListener(e,o,r))}function $(t,e,o="#faf8f1"){let r=document.createElement("style");r.textContent="@font-face{font-family:Playful;src:url('./assets/playful.woff2')}*{box-sizing:border-box}html,body,#root{width:100%;height:100%;margin:0;overflow:hidden}body{font-family:Arial,sans-serif;color:#24252a;-webkit-tap-highlight-color:transparent}button{font:inherit;border:0;cursor:pointer;touch-action:manipulation;min-height:42px;color:inherit}button:disabled{opacity:.4;cursor:default}button:focus-visible{outline:3px solid #5ca1d5;outline-offset:4px}.fit{position:absolute;width:390px;height:598px;transform-origin:0 0;overflow:hidden}canvas.stage{display:block;width:390px;height:598px;touch-action:none}.hud{position:absolute;left:30px;right:30px;top:28px;display:flex;justify-content:space-between;align-items:center;z-index:6;font-size:28px;font-weight:700;pointer-events:none}.hud.center{justify-content:center}.guide{position:absolute;z-index:9;top:185px;left:30px;right:30px;text-align:center;font-size:18px;font-weight:700;line-height:1.4;pointer-events:none;animation:breathe 2.2s ease-in-out infinite;transition:opacity .22s}.guide.gone{opacity:0;visibility:hidden}.pill{padding:11px 22px;background:#26262a;color:#fff;border-radius:26px;font-size:15px;font-weight:700}.quiet{background:transparent;color:inherit;border:1px solid #24252a40}.bottom{position:absolute;left:30px;right:30px;bottom:32px;display:flex;gap:10px;justify-content:center;align-items:center;z-index:8}.capability{font-size:13px;padding:9px 17px;border:1px solid #25252a25;border-radius:24px;background:#ffffffcf;min-height:40px}.status{position:absolute;left:30px;right:30px;bottom:82px;z-index:8;text-align:center;font-size:12px;color:#777;pointer-events:none}.modal{position:absolute;inset:0;z-index:30;background:#22242c33;display:grid;place-items:center;padding:30px}.modal[hidden]{display:none}.result{width:100%;max-width:320px;border-radius:22px;padding:32px 22px;background:#fffcf3;text-align:center;box-shadow:0 12px 50px #0002}.result h2{font-size:24px;line-height:1.2;margin:0 0 13px}.result .value{font-size:48px;font-weight:800;margin:12px 0}.result p{font-size:15px;line-height:1.5}.result button{margin-top:14px}.smallcaps{font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase}.flash{position:absolute;inset:0;z-index:25;background:white;pointer-events:none;opacity:0}.flash.fire{animation:flash .35s ease-out}@keyframes flash{from{opacity:.95}to{opacity:0}}@keyframes breathe{50%{opacity:.66;transform:scale(.975)}}@media(prefers-reduced-motion:reduce){.guide{animation:none}}"+t,document.head.append(r),l.style.background=o,Mt(l,'<div class="fit">'+e+"</div>");let i=l.querySelector(".fit");function n(){let a=l.getBoundingClientRect(),s=Math.min(a.width/390,a.height/598);i.style.transform=`translate(${(a.width-390*s)/2}px,${(a.height-598*s)/2}px) scale(${s})`,l.dataset.layout=`${Math.round(a.width)}x${Math.round(a.height)}`}n(),u(window,"resize",n)}function d(t){return l.querySelector(t)}function Z(){var t;(t=d(".guide"))==null||t.classList.add("gone")}function H(t){l.dataset.phase=t}function O(){X(),Z()}function X(){try{b||(b=new(window.AudioContext||window.webkitAudioContext)),b.state==="suspended"&&b.resume().catch(()=>{})}catch{}}function T(t=450,e=.08,o=.18,r="sine",i=0){if(!(!b||!z))try{let n=b.createOscillator(),a=b.createGain(),s=b.currentTime;n.type=r,n.frequency.setValueAtTime(t,s),i&&n.frequency.exponentialRampToValueAtTime(Math.max(30,i),s+e),a.gain.setValueAtTime(.001,s),a.gain.exponentialRampToValueAtTime(o,s+.006),a.gain.exponentialRampToValueAtTime(.001,s+e),n.connect(a),a.connect(b.destination),n.start(s),n.stop(s+e+.02),n.onended=()=>{n.disconnect(),a.disconnect()}}catch{}}function x(){T(523,.12,.18),setTimeout(()=>T(784,.17,.16),100)}function W(){T(180,.22,.18,"triangle",65)}function zt(t){let e=0;function o(r){if(y)return;let i=Math.min(.035,(r-(e||r))/1e3);e=r,document.hidden||t(z?i:0,r/1e3),requestAnimationFrame(o)}requestAnimationFrame(o)}function Wt(){let t=d("canvas.stage"),e=t.getContext("2d"),o=Math.min(2,window.devicePixelRatio||1);return t.width=390*o,t.height=598*o,e.scale(o,o),{canvas:t,ctx:e}}function Vt(t,e=d("canvas.stage")){let o=e.getBoundingClientRect();return{x:(t.clientX-o.left)*390/o.width,y:(t.clientY-o.top)*598/o.height}}function At(t,e,o,r,i,n){n=Math.min(Math.abs(r)/2,Math.abs(i)/2,n),t.moveTo(e+n,o),t.lineTo(e+r-n,o),t.quadraticCurveTo(e+r,o,e+r,o+n),t.lineTo(e+r,o+i-n),t.quadraticCurveTo(e+r,o+i,e+r-n,o+i),t.lineTo(e+n,o+i),t.quadraticCurveTo(e,o+i,e,o+i-n),t.lineTo(e,o+n),t.quadraticCurveTo(e,o,e+n,o),t.closePath()}function Yt(t,e,o,r,i,n,a,s){t.beginPath(),At(t,e,o,r,i,n),a&&(t.fillStyle=a,t.fill()),s&&(t.strokeStyle=s,t.stroke())}function Gt(t,e,o,r,i,n){t.beginPath(),t.arc(e,o,Math.max(.01,r),0,Math.PI*2),i&&(t.fillStyle=i,t.fill()),n&&(t.strokeStyle=n,t.stroke())}function Xt(t,e,o,r,i,n,a=2){t.beginPath(),t.moveTo(e,o),t.lineTo(r,i),t.strokeStyle=n,t.lineWidth=a,t.stroke()}function _t(t,e,o,r,i=18,n="#25252a",a="UIBody",s="center"){t.font=`700 ${i}px ${a}`,t.fillStyle=n,t.textAlign=s,t.textBaseline="middle",t.fillText(e,o,r)}let ft=[];function st(t){let e=t.split("/").pop().replace(/\.[^.]+$/,"").replace(/[^a-zA-Z0-9]/g,"_").toUpperCase();return String(ht(e,t))}function Q(t){let e=new Image;return e.onerror=()=>{l.dataset.assetIssue="image"},e.src=st(t),ft.push({im:e,path:t}),e}function Pt(t,e,o,r,i,n){if(!e||!e.width)return;let a=e.videoWidth||e.width,s=e.videoHeight||e.height;if(!a||!s)return;let c=Math.max(i/a,n/s);t.save(),t.beginPath(),t.rect(o,r,i,n),t.clip(),t.drawImage(e,o+(i-a*c)/2,r+(n-s*c)/2,a*c,s*c),t.restore()}function Jt(t,e,o,r,i){t.save(),t.beginPath(),t.arc(o,r,i,0,Math.PI*2),t.clip(),Pt(t,e,o-i,r-i,i*2,i*2),t.restore()}function Et(t,e,o,r){let i=d(".modal");if(!i)return;i.hidden=!1,i.querySelector("h2").textContent=t,i.querySelector(".value").textContent=e,i.querySelector("p").textContent=o;let n=i.querySelector("button");n.onclick=()=>{i.hidden=!0,O(),r()},H("result")}function St(t="\u3082\u3046\u4E00\u5EA6\u904A\u3076"){return`<div class="modal" hidden><section class="result"><h2></h2><div class="value"></div><p></p><button class="pill">${t}</button></section></div>`}function Nt(){let t=d(".flash");t&&(t.classList.remove("fire"),t.offsetWidth,t.classList.add("fire"))}let rt=[];function ut(t){z=t,t||b==null||b.suspend().catch(()=>{});for(let e of rt)e(t)}u(window,"message",t=>{var e;t.source===parent&&((e=t.data)==null?void 0:e.type)==="playable-active"&&ut(t.data.active===!0)}),u(document,"visibilitychange",()=>{ut(!document.hidden)}),u(window,"pagehide",()=>{y=!0,U.splice(0).forEach(t=>t()),M.splice(0).forEach(t=>t()),b==null||b.close().catch(()=>{})});let pt={};function ht(t,e){return pt[t]??e}async function Tt(t=()=>{}){let e=new AbortController,o=setTimeout(()=>e.abort(),1600);try{let r=await fetch("./game.config.json",{signal:e.signal});if(!r.ok)throw Error("\u8A2D\u5B9A\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093");let i=await r.json();for(let n of["texts","tweaks","images"])for(let a of i[n]||[])pt[a.id]=n==="images"?a.path:a.value;for(let n of ft){let a=st(n.path);n.im.getAttribute("src")!==a&&(n.im.src=a)}for(let n of l.querySelectorAll('img[src^="./assets/"]'))n.src=st(n.getAttribute("src"));t(),l.dataset.config="loaded"}catch{l.dataset.config="defaults"}finally{clearTimeout(o)}}let f=null,g=null,q=null,_=null,J=!1,V=!1,B="",gt=()=>{};function R(){f==null||f.getTracks().forEach(t=>t.stop()),f=null,g==null||g.close().catch(()=>{}),g=q=_=null,J=!1}async function mt(){var t;if(!J){J=!0;try{if(!((t=navigator.mediaDevices)!=null&&t.getUserMedia))throw Error("\u30DE\u30A4\u30AF\u3092\u5229\u7528\u3067\u304D\u307E\u305B\u3093");if(f=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:!0,noiseSuppression:!0,autoGainControl:!1}}),y||!z||B==="hold"){R();return}g=new(window.AudioContext||window.webkitAudioContext),await g.resume();let e=g.createMediaStreamSource(f);q=g.createAnalyser(),q.fftSize=1024,e.connect(q),_=new Float32Array(q.fftSize),d(".mic-enable").textContent="\u30DE\u30A4\u30AF\u4F7F\u7528\u4E2D",d(".mic-status").textContent="\u97F3\u58F0\u5165\u529B\u4E2D\u30FB\u9577\u62BC\u3057\u3067\u3082\u904A\u3079\u307E\u3059",l.dataset.microphone="enabled"}catch{J=!1,d(".mic-enable").textContent="\u30DE\u30A4\u30AF\u3092\u30AA\u30F3",d(".mic-status").textContent="\u30DE\u30A4\u30AF\u3092\u4F7F\u3048\u307E\u305B\u3093\u30FB\u9577\u62BC\u3057\u3067\u904A\u3079\u307E\u3059",l.dataset.microphone="unavailable"}}}function Bt(){if(V)return .9;if(!q||!z)return 0;q.getFloatTimeDomainData(_);let t=0;for(let e of _)t+=e*e;return K((Math.sqrt(t/_.length)-.012)*14,0,1)}function It(){u(d(".mic-enable"),"click",()=>{X(),mt()});let t=d(".voice-hold");u(t,"pointerdown",e=>{e.preventDefault(),O(),lt("hold"),V=!0,t.setPointerCapture(e.pointerId)});for(let e of["pointerup","pointercancel","lostpointercapture"])u(t,e,()=>V=!1);u(window,"keydown",e=>{e.code==="Space"&&!e.repeat&&(e.preventDefault(),O(),lt("hold"),V=!0)}),u(window,"keyup",e=>{e.code==="Space"&&(V=!1)}),rt.push(e=>{if(e){if(g==null||g.resume().catch(()=>{}),f)for(let o of f.getTracks())o.enabled=!0}else if(V=!1,g==null||g.suspend().catch(()=>{}),f)for(let o of f.getTracks())o.enabled=!1}),M.push(R),jt()}function qt(t="\u9577\u62BC\u3057\u3067\u904A\u3076"){return`<div class="status mic-status" hidden></div><div class="bottom"><button class="capability mic-enable">\u30DE\u30A4\u30AF\u3092\u30AA\u30F3</button><button class="capability voice-hold">${t}</button></div>`}function lt(t){B=t,t==="hold"&&(f||J)&&R(),gt()}function jt(){let t=d(".mic-enable"),e=d(".voice-hold"),o=t.parentElement,r=d(".mic-status"),i=!0,n=document.createElement("style");n.textContent="#root .bottom.voice-mode-selected{display:flex!important;justify-content:center!important;align-items:center!important}#root .bottom.voice-mode-selected>.capability{flex:0 1 auto!important;width:auto!important;min-width:150px;max-width:260px}#root .bottom>.capability[hidden]{display:none!important}",document.head.append(n);function a(){y||(t.hidden=B==="hold",e.hidden=B==="voice",o.classList.toggle("voice-mode-selected",!!B),l.dataset.voiceControl=B||"choice",B==="hold"&&(r.textContent="",r.hidden=!0))}gt=a,u(t,"click",()=>lt("voice"),{capture:!0});let s=new MutationObserver(()=>{let c=l.dataset.microphone;B==="voice"&&["unavailable","error","off"].includes(c)&&(B=""),B==="hold"&&f&&R(),a()});s.observe(l,{attributes:!0,attributeFilter:["data-microphone"]}),M.push(()=>s.disconnect()),a()}function Rt(){let t=d(".mic-enable"),e=d(".mic-status"),o=new URLSearchParams(location.search).get("lang")||document.documentElement.lang||"en",i=!0?{idle:"\u30DE\u30A4\u30AF\u505C\u6B62\u4E2D",requesting:"\u63A5\u7D9A\u4E2D\u2026",active:"\u30DE\u30A4\u30AF\u4F7F\u7528\u4E2D",paused:"\u30DE\u30A4\u30AF\u4E00\u6642\u505C\u6B62\u4E2D",start:"\u30DE\u30A4\u30AF\u3092\u30AA\u30F3",stop:"\u30DE\u30A4\u30AF\u3092\u30AA\u30D5",listening:"",fallback:"",unavailable:"\u5229\u7528\u3067\u304D\u307E\u305B\u3093\u30FB\u30DC\u30BF\u30F3\u3067\u904A\u3079\u307E\u3059"}:{idle:"\u30DE\u30A4\u30AF\u505C\u6B62\u4E2D",requesting:"\u63A5\u7D9A\u4E2D\u2026",active:"\u30DE\u30A4\u30AF\u4F7F\u7528\u4E2D",paused:"\u30DE\u30A4\u30AF\u4E00\u6642\u505C\u6B62\u4E2D",start:"\u30DE\u30A4\u30AF\u3092\u30AA\u30F3",stop:"\u30DE\u30A4\u30AF\u3092\u30AA\u30D5",listening:"",fallback:"",unavailable:"\u30DE\u30A4\u30AF\u3092\u4F7F\u3048\u307E\u305B\u3093\u30FB\u9577\u62BC\u3057\u3067\u904A\u3079\u307E\u3059"},n=document.createElement("style");n.textContent=".bottom .capability.mic-enable{display:flex;align-items:center;justify-content:center;gap:7px;min-width:0;flex:1 1 174px}.mic-enable .mic-icon{width:18px;height:18px;flex:none}.mic-enable .mic-record-dot{width:10px;height:10px;flex:none;background:currentColor;border-radius:50%}.bottom .capability.mic-enable.is-listening{background:#d94646;border-color:#d94646;color:#fff;box-shadow:0 2px 8px #bd333326}.mic-enable .mic-button-label{white-space:nowrap}",document.head.append(n);let a=!1,s=!1,c="",m=null,v=null;function C(){var A;let h=((A=f==null?void 0:f.getAudioTracks)==null?void 0:A.call(f))||[];return z&&!!q&&(g==null?void 0:g.state)==="running"&&h.some(S=>S.readyState==="live"&&S.enabled&&!S.muted)}function F(){var N;if(y)return;let h=C(),A=!!((N=f==null?void 0:f.getAudioTracks)!=null&&N.call(f).some(L=>L.readyState==="live")),S=a?"requesting":h?"active":A?"paused":s?"unavailable":"idle";if(t.disabled=a,t.setAttribute("aria-pressed",String(h)),t.classList.toggle("is-listening",h),t.setAttribute("aria-label",A?i.stop:i.start),t.dataset.micState=S,l.dataset.microphone=h?"enabled":S==="idle"?"off":S,S!==c){let L=h?'<span class="mic-record-dot" aria-hidden="true"></span>':'<svg class="mic-icon" viewBox="0 0 16 16" fill="currentColor" shape-rendering="crispEdges" aria-hidden="true"><path d="M6 1h4v1h1v7h-1v1H6V9H5V2h1zM3 7h1v3h1v1h6v-1h1V7h1v4h-1v1H9v2h3v1H4v-1h3v-2H4v-1H3z"/></svg>',it=a?i.requesting:h?i.active:A?i.paused:i.idle;Mt(t,L+'<span class="mic-button-label">'+it+"</span>"),e.textContent=h?i.listening:s?i.unavailable:i.fallback,c=S}}function j(){if(f&&m!==f){m=f;for(let h of f.getAudioTracks())u(h,"ended",()=>{R(),s=!1,F()}),u(h,"mute",F),u(h,"unmute",F)}g&&v!==g&&(v=g,u(g,"statechange",F))}u(t,"click",async h=>{if(h.preventDefault(),h.stopImmediatePropagation(),!(a||y)){if(f){R(),s=!1,F();return}if(X(),s=!1,a=!0,F(),await mt(),a=!1,y||!z){R(),F();return}(!f||!g||!q)&&(R(),s=!0),j(),c="",F()}},{capture:!0}),rt.push(()=>{Promise.resolve().then(()=>{j(),F()})}),j(),F()}function Lt(){let t=d("canvas.stage"),e=t.getContext("2d"),o=d(".fit"),r={left:0,top:0,right:390,bottom:598};l.style.position="relative",l.style.isolation="isolate",l.prepend(t),o.style.background="transparent",o.style.zIndex="1",Object.assign(t.style,{position:"absolute",inset:"0",width:"100%",height:"100%",zIndex:"0",pointerEvents:"none"});function i(){let n=l.getBoundingClientRect();if(!n.width||!n.height)return;let a=Math.min(2,window.devicePixelRatio||1),s=Math.min(n.width/390,n.height/598),c=(n.width-390*s)/2,m=(n.height-598*s)/2,v=Math.round(n.width*a),C=Math.round(n.height*a);(t.width!==v||t.height!==C)&&(t.width=v,t.height=C),e.setTransform(a*s,0,0,a*s,a*c,a*m),e.imageSmoothingEnabled=!1,Object.assign(r,{left:-c/s,top:-m/s,right:(n.width-c)/s,bottom:(n.height-m)/s}),o.style.transform=`translate(${c}px,${m}px) scale(${s})`}if(i(),u(window,"resize",i),typeof ResizeObserver<"u"){let n=new ResizeObserver(i);n.observe(l),M.push(()=>n.disconnect())}return{canvas:t,ctx:e,bounds:r}}function $t(t){let e=d(t==="camera"?".cam-status":".mic-status");if(!e)return;let o=!0;e.setAttribute("role","status"),e.setAttribute("aria-live","polite");function r(){var m;let s="";if(t==="camera")["requesting","unavailable"].includes(l.dataset.camera)&&(s=e.textContent);else{let v=((m=d(".mic-enable"))==null?void 0:m.dataset.micState)||l.dataset.microphone;v==="requesting"?s="\u30DE\u30A4\u30AF\u3078\u306E\u30A2\u30AF\u30BB\u30B9\u3092\u8A31\u53EF":["unavailable","error"].includes(v)&&(s="\u30DE\u30A4\u30AF\u3092\u5229\u7528\u3067\u304D\u307E\u305B\u3093")}e.textContent!==s&&(e.textContent=s);let c=!s.trim();e.hidden!==c&&(e.hidden=c)}let i=new MutationObserver(r);i.observe(e,{childList:!0,characterData:!0,subtree:!0});let n=new MutationObserver(r);n.observe(l,{attributes:!0,attributeFilter:[t==="camera"?"data-camera":"data-microphone"]});let a=d(".mic-enable");a&&n.observe(a,{attributes:!0,attributeFilter:["data-mic-state"]}),r(),M.push(()=>{i.disconnect(),n.disconnect()})}$(".fit{background:#93c7c3}.guide{top:186px;font-family:Playful,Arial;color:#fff;text-shadow:0 2px #36776c80}.hud{color:#fff;font-family:Playful,Arial;text-shadow:0 3px #36776c80}.result{background:#fff0c8}.result h2{font-family:Playful,Arial}.result .value{color:#b46c38}.pill{background:#bc783e}.capability{color:#325b52;border-color:#59998d55}",`<canvas class="stage" aria-label="\u58F0\u3067\u30D5\u30E9\u30A4\u30C8"></canvas><div class="hud center"><span class="score">0</span></div><div class="guide">\u58F0\u3067\u4E0A\u6607\u30FB\u9759\u304B\u306B\u3059\u308B\u3068\u4E0B\u964D</div>${qt("\u9577\u62BC\u3057\u3067\u4E0A\u6607")}${St()}`,"#93c7c3"),$t("microphone");let{canvas:tt,ctx:w,bounds:p}=Lt(),Y="ready",P={y:300,v:0},G=[],ct=0,et=0,nt=0,bt=0,D={sky:Q("./assets/pixel-v2/sky-hills.webp"),ground:Q("./assets/pixel-v2/grass-ground.webp"),bird:Q("./assets/pixel-v2/bird-flap.webp"),pipe:Q("./assets/pixel-v2/garden-pipe.webp")},E={groundOpaqueY:9,groundBodyY:26,groundFill:"#c28b46",birdPanelWidth:110,birdBodyDiameter:42,birdFrames:[{eyeBox:[60,47,71,60],yellowBox:[35,38,74,76],anchorX:55.5,anchorY:58.5,bodyDiameter:42},{eyeBox:[61,47,72,60],yellowBox:[36,38,75,76],anchorX:56.5,anchorY:58.5,bodyDiameter:42}],pipeCap:{x:0,y:0,w:52,h:23},pipeBody:{x:7,y:28,w:39,h:16}},xt=0,yt="",wt=null,vt=null;Object.values(D).forEach(t=>u(t,"load",()=>{xt++}));let ot=t=>t.complete&&t.naturalWidth>0;function Ht(){let t=[tt.width,tt.height,p.left,p.top,p.right,p.bottom,xt].join("/");if(t===yt)return;yt=t;let e=w.getTransform(),o=()=>{let s=document.createElement("canvas");s.width=tt.width,s.height=tt.height;let c=s.getContext("2d");return c.setTransform(e.a,e.b,e.c,e.d,e.e,e.f),c.imageSmoothingEnabled=!1,{im:s,brush:c}},r=o(),i=o();wt=r.im,vt=i.im;let n=p.right-p.left;if(r.brush.fillStyle="#39c5e7",r.brush.fillRect(p.left,p.top,n,p.bottom-p.top),ot(D.sky)){let s=D.sky,c=498-p.top,m=Math.max(n/s.naturalWidth,c/s.naturalHeight),v=s.naturalWidth*m,C=s.naturalHeight*m;r.brush.drawImage(s,(p.left+p.right-v)/2,498-C,v,C)}let a=i.brush;if(a.fillStyle=E.groundFill,a.fillRect(p.left,498,n,Math.max(0,p.bottom-498)),ot(D.ground)){let s=D.ground,c=256,m=c/s.naturalWidth,v=E.groundOpaqueY,C=E.groundBodyY,F=498-v*m,j=C*m,h=F+j;a.save(),a.beginPath(),a.rect(p.left,495,n,Math.max(0,p.bottom-495)),a.clip();for(let A=Math.floor(p.left/c)*c;A<p.right;A+=c){a.drawImage(s,0,0,s.naturalWidth,C,A,F,c,j);let S=s.naturalHeight-C,N=S*m;for(let L=h;L<p.bottom;L+=N){let it=Math.min(N,p.bottom-L);a.drawImage(s,0,C,s.naturalWidth,it/m,A,L,c,it)}}a.restore()}}function Ft(t){w.save(),w.setTransform(1,0,0,1,0,0),w.drawImage(t,0,0),w.restore()}function kt(t,e,o,r=!1){let i=D.pipe;if(!ot(i)||o<=0)return;let n=E.pipeCap,a=E.pipeBody;if(!n.w||!a.w)return;let s=62,c=54,m=n.h*s/n.w,v=c/a.w,C=Math.max(0,m-2),F=Math.max(0,o-C);w.save(),r?(w.translate(t+27,e+o),w.scale(1,-1),w.translate(-27,0)):w.translate(t,e);let j=a.h*v;for(let h=0;h<F;h+=j){let A=Math.min(j,F-h);w.drawImage(i,a.x,a.y,a.w,A/v,0,C+h,c,A)}w.drawImage(i,n.x,n.y,n.w,n.h,-4,0,s,m),w.restore()}function Dt(){var c;let t=D.bird;if(!ot(t)||!E.birdBodyDiameter)return;let e=E.birdPanelWidth||t.naturalWidth/2,o=Math.sin(bt)>=0?0:1,r=(c=E.birdFrames)==null?void 0:c[o],n=36/((r==null?void 0:r.bodyDiameter)||E.birdBodyDiameter),a=(r==null?void 0:r.anchorX)??E.birdAnchorX,s=(r==null?void 0:r.anchorY)??E.birdAnchorY;w.save(),w.translate(100,Math.round(P.y)),w.drawImage(t,o*e,0,e,t.naturalHeight,-a*n,-s*n,e*n,t.naturalHeight*n),w.restore()}function Ot(){Ht(),Ft(wt);for(let t of G)kt(t.x,p.top,t.gap-82-p.top,!0),kt(t.x,t.gap+82,500-t.gap-82);Ft(vt),Dt()}function Ct(){Y="ready",P={y:300,v:0},G=[{x:390,gap:270,passed:!1}],et=1.8,ct=0,nt=0,d(".score").textContent="0",H("ready")}function Ut(){Y==="playing"&&(Y="result",W(),Et("\u30B2\u30FC\u30E0\u30AA\u30FC\u30D0\u30FC",nt,"\u901A\u904E\u3057\u305F\u571F\u7BA1",Ct))}It(),Rt(),Ct(),zt((t,e)=>{let o=Bt();if(o>.12&&Y==="ready"&&(Y="playing",O(),H("playing")),Y==="playing"){ct+=t,bt+=t*(o>.1?20:5),P.v+=(o>.1?-600*o:450)*t,P.v=K(P.v,-210,280),P.y+=P.v*t,et-=t,et<=0&&(G.push({x:430,gap:k(205,335),passed:!1}),et=1.65);let r=Math.min(170,110+ct*1.3);for(let i of G)i.x-=r*t,!i.passed&&i.x+54<100&&(i.passed=!0,nt++,d(".score").textContent=nt,T(760,.07,.12)),i.x<118&&i.x+54>82&&(P.y-13<i.gap-82||P.y+13>i.gap+82)&&Ut();G=G.filter(i=>i.x>-70),(P.y<70||P.y>484)&&Ut()}Ot()}),Tt(()=>{d(".guide")&&(d(".guide").textContent=String(ht("GUIDE","\u58F0\u3067\u4E0A\u6607\u30FB\u9759\u304B\u306B\u3059\u308B\u3068\u4E0B\u964D")))})})();(()=>{let l=document.createElement("style");l.dataset.batch3Ui="20261116",l.textContent=`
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

.fit{font-family:UIBody,system-ui,sans-serif}
.guide{font-family:Playful,UIBody,sans-serif;font-weight:600}
.capability,.pill{font-family:UIBody,system-ui,sans-serif}
.hud{font-family:Playful,UIBody,sans-serif;font-size:28px}.mic-status{color:#284f49}.capability{color:#284f49;background:#fffaf0}`,document.head.append(l)})();(()=>{let l=document.createElement("style");l.textContent=`
 @font-face{font-family:FlightPixel;src:url('./assets/ui/Silkscreen-Regular.ttf') format('truetype');font-weight:400;font-style:normal;font-display:swap}
 html,body,#root,.fit,.guide,.hud,.mic-status,.capability,.pill,.result,.result h2,.result p,.result .value,button{font-family:FlightPixel,monospace!important;font-weight:400!important}
 canvas{image-rendering:pixelated}
 .hud{font-size:28px;line-height:1.25;color:#fff;text-shadow:-2px -2px #172c38,2px -2px #172c38,-2px 2px #172c38,2px 2px #172c38,0 3px #172c38}
 .guide{font-size:18px;line-height:1.45;color:#fff!important;text-shadow:-2px 0 #172c38,2px 0 #172c38,0 -2px #172c38,0 2px #172c38,-2px -2px #172c38,2px -2px #172c38,-2px 2px #172c38,2px 2px #172c38}
 .mic-status{font-size:12px;line-height:1.5;color:#fff!important;text-shadow:-1px 0 #172c38,1px 0 #172c38,0 -1px #172c38,0 1px #172c38,-1px -1px #172c38,1px -1px #172c38,-1px 1px #172c38,1px 1px #172c38}
 .bottom{gap:8px;align-items:stretch}
 .bottom .capability,.pill{font-size:14px!important;line-height:1.4;min-height:44px;border:3px solid #183b3d;border-radius:0;background:#fff1c9;color:#183b3d;box-shadow:3px 3px 0 #183b3d;padding:9px 10px}
 .bottom .capability:active,.pill:active{transform:translate(2px,2px);box-shadow:1px 1px 0 #183b3d}
 .bottom .capability.mic-enable{flex:1 1 174px;gap:6px}
 .bottom .capability.mic-enable.is-listening{background:#d94646;border-color:#183b3d;color:#fff;box-shadow:3px 3px 0 #183b3d}
 .mic-enable .mic-icon{width:16px;height:16px;shape-rendering:crispEdges}
 .mic-enable .mic-record-dot{width:8px;height:8px;border-radius:0;clip-path:polygon(25% 0,75% 0,75% 25%,100% 25%,100% 75%,75% 75%,75% 100%,25% 100%,25% 75%,0 75%,0 25%,25% 25%)}
 .result{background:#fff1c9;border:4px solid #183b3d;border-radius:0;box-shadow:6px 6px 0 #183b3d;color:#183b3d}
 .result h2{font-size:24px;line-height:1.35}.result p{font-size:13px;line-height:1.7}
 .result .value{font-size:48px;color:#3b7d42;text-shadow:2px 2px #b3d483}
 .result .pill{font-size:14px!important;background:#b5e27c;color:#183b3d}
 button:focus-visible{outline:3px solid #fff;outline-offset:4px}
 `,document.head.append(l)})();})();
