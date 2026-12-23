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

(()=>{{let k=document.createElement("style");k.setAttribute("data-locale-font","ja"),k.textContent='@font-face{font-family:"Arial";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"Playable JP";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"Playful";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"UIArcade";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"UIBody";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}html,body{font-family:"Playable JP",sans-serif}html:lang(ja) button,html:lang(ja) input{line-height:1.4}',document.head.appendChild(k),document.documentElement.lang="ja"}function Me(k,H){if(!k)throw new Error("Game mount target is missing");let d=String(H??""),y=v=>v.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(e,U)=>{if(U[0]==="#"){let L=U[1].toLowerCase()==="x",C=parseInt(U.slice(L?2:1),L?16:10);return C>0&&C<=1114111?String.fromCodePoint(C):"\uFFFD"}return{amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0"}[U.toLowerCase()]||e});for(;k.firstChild;)k.removeChild(k.firstChild);let l=[{element:k,tag:"",svg:k.namespaceURI==="http://www.w3.org/2000/svg"}],N=/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i,h=0;for(;h<d.length;){if(d.startsWith("<!--",h)){let r=d.indexOf("-->",h+4);h=r<0?d.length:r+3;continue}if(d[h]!=="<"){let r=d.indexOf("<",h),A=r<0?d.length:r;l[l.length-1].element.appendChild(document.createTextNode(y(d.slice(h,A)))),h=A;continue}let v=h+1,e="";for(;v<d.length;v++){let r=d[v];if(e)r===e&&(e="");else if(r==='"'||r==="'")e=r;else if(r===">")break}if(v>=d.length)throw new Error("Incomplete game markup");let U=d.slice(h+1,v);if(h=v+1,/^\s*!/.test(U))continue;let L=/^\s*\/\s*([\w:-]+)/.exec(U);if(L){for(let r=l.length-1;r>0;r--)if(l[r].tag.toLowerCase()===L[1].toLowerCase()){l.length=r;break}continue}let C=/^\s*([\w:-]+)/.exec(U);if(!C)throw new Error("Invalid game markup");let R=C[1],O=l[l.length-1],E=R.toLowerCase()==="svg"||O.svg&&O.tag.toLowerCase()!=="foreignobject",T=E?document.createElementNS("http://www.w3.org/2000/svg",R):document.createElement(R),re=U.slice(C[0].length).replace(/\/\s*$/,""),ee=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,g;for(;g=ee.exec(re);){let r=g[1],A=y(g[2]??g[3]??g[4]??"");T.setAttribute(r,A)}O.element.appendChild(T),!N.test(R)&&!/\/\s*$/.test(U)&&l.push({element:T,tag:R,svg:E})}return d}document.documentElement.lang="ja";async function Be(){let k;try{let H=new Promise(l=>{k=setTimeout(()=>l(null),2400)}),d=fetch("./game.config.json").then(l=>l.ok?l.json():null),y=await Promise.race([d,H]);return Array.isArray(y==null?void 0:y.texts)?y.texts:[]}catch{return[]}finally{clearTimeout(k)}}Be().then(k=>{let H=Object.fromEntries(k.filter(l=>typeof(l==null?void 0:l.value)=="string").map(l=>[l.id,l.value])),d=(l,N)=>H[l]??N,y=l=>String(l).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");document.title=d("TITLE","\u30CD\u30AA\u30F3\u30C0\u30C3\u30B7\u30E5"),(()=>{"use strict";let l=document.getElementById("root"),N=document.createElement("style");N.textContent=`
    *{box-sizing:border-box}html,body,#root{width:100%;height:100%;margin:0;overflow:hidden;background:#090b1b;color:#e8fdff;font-family:Arial,sans-serif;-webkit-tap-highlight-color:transparent}
    button{font:700 16px Arial,sans-serif;touch-action:manipulation;cursor:pointer}
    .dash{position:relative;width:100%;height:100%;overflow:hidden;touch-action:none;user-select:none}
    canvas{display:block;width:100%;height:100%}
    .hud{position:absolute;left:30px;right:30px;top:28px;pointer-events:none}
    .stats{display:flex;justify-content:space-between;align-items:baseline;font-size:13px;letter-spacing:1px;color:#9da7c5}.progress-label{font-size:20px;font-weight:800;color:#75f2ff;letter-spacing:0}
    .track{height:5px;border-radius:5px;background:#292e43;margin-top:8px;overflow:hidden}.fill{height:100%;width:0;background:#75f2ff;box-shadow:0 0 12px #39e1ff;border-radius:5px}
    .levels{position:absolute;top:93px;left:0;right:0;display:flex;justify-content:center;gap:14px}
    .levels button{position:relative;width:40px;height:40px;border:1px solid #394259;color:#bac6db;border-radius:50%;background:#15182b}
    .levels button.selected{background:#75f2ff;color:#071a23;border-color:#75f2ff;box-shadow:0 0 20px #34e9ff35}.levels button:disabled{cursor:default;opacity:.55}
    .lock{display:inline-block;width:10px;height:9px;border-radius:2px;background:#7b879e;position:relative}.lock:before{content:'';position:absolute;left:1px;top:-7px;width:8px;height:9px;border:2px solid #7b879e;border-radius:7px}
    .guide{position:absolute;top:34%;left:30px;right:30px;text-align:center;color:#e5fdff;font-size:20px;font-weight:800;line-height:1.3;text-shadow:0 2px 12px #142b42;pointer-events:none;animation:breathe 1.9s ease-in-out infinite}
    @keyframes breathe{50%{opacity:.65;transform:scale(.97)}}
    .result{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:#06081796;backdrop-filter:blur(4px);z-index:5}
    .card{width:calc(100% - 60px);max-width:320px;text-align:center;border:1px solid #485b7b;background:#0e1426ee;border-radius:20px;padding:30px 24px;box-shadow:0 15px 50px #0006}
    .card h1{margin:0 0 18px;font-size:24px;letter-spacing:-.6px}.card p{margin:0 0 25px;color:#8df5ff;font-size:46px;font-weight:800;font-variant-numeric:tabular-nums}
    .card button{border:0;border-radius:30px;padding:13px 28px;background:#75f2ff;color:#08212d;box-shadow:0 5px 22px #2be4ff24}.hidden{display:none}
    @media(max-height:520px){.hud{top:20px}.levels{top:79px}.levels button{height:34px;width:34px}}
  `,document.head.append(N),Me(l,`<div class="dash"><canvas aria-label="${y(d("AREA","\u30CD\u30AA\u30F3\u30C0\u30C3\u30B7\u30E5\u306E\u30D5\u30A3\u30FC\u30EB\u30C9"))}"></canvas><div class="hud"><div class="stats"><span class="best">${y(d("BEST_START","\u30D9\u30B9\u30C8 0%"))}</span><span class="progress-label">0%</span></div><div class="track"><div class="fill"></div></div></div><div class="levels" aria-label="${y(d("CHOOSE","\u30B9\u30C6\u30FC\u30B8\u3092\u9078\u3076"))}"></div><div class="guide">${y(d("GUIDE","\u30BF\u30C3\u30D7\u3067\u30B8\u30E3\u30F3\u30D7"))}</div><div class="result hidden"><div class="card"><h1>${y(d("RETRY","\u3082\u3046\u4E00\u5EA6"))}</h1><p>0%</p><button>${y(d("RETRY","\u3082\u3046\u4E00\u5EA6"))}</button></div></div></div>`);let h=l.querySelector(".dash"),v=l.querySelector("canvas"),e=v.getContext("2d"),U=l.querySelector(".progress-label"),L=l.querySelector(".best"),C=l.querySelector(".fill"),R=l.querySelector(".guide"),O=l.querySelector(".levels"),E=l.querySelector(".result"),T=[{speed:285,length:8600,spacing:1,loopFrom:8,patterns:["single","double","short-pair","platforms","tall","low-ceiling","saw","double","platforms","high-saw","triple","jump-duck","spike-ledge","saw-platform","duck-jump","short-pair","stairs-up","low-ceiling"]},{speed:320,length:10300,spacing:.97,loopFrom:6,patterns:["double","saw-spike","platforms","triple","duck-jump","spike-ledge","saw-ceiling","stairs-up","high-saw","quad","jump-duck","steps-down","high-ledge","saw-platform","duck-jump","tall","spike-ledge","stairs-up"]},{speed:355,length:12e3,spacing:.94,loopFrom:4,patterns:["triple","spike-ledge","saw-ceiling","quad","jump-duck","stairs-up","duck-jump","high-ledge","saw-spike","steps-down","quad","jump-duck","platforms","saw-platform","high-saw","high-ledge","stairs-up","duck-jump"]}],re={single:{advance:280,objects:[{x:0,w:28,h:40,kind:"spike"}]},double:{advance:300,objects:[{x:0,w:28,h:40,kind:"spike"},{x:29,w:28,h:40,kind:"spike"}]},triple:{advance:330,objects:[{x:0,w:28,h:40,kind:"spike"},{x:29,w:28,h:40,kind:"spike"},{x:58,w:28,h:40,kind:"spike"}]},quad:{advance:360,objects:[{x:0,w:28,h:40,kind:"spike"},{x:29,w:28,h:40,kind:"spike"},{x:58,w:28,h:40,kind:"spike"},{x:87,w:28,h:40,kind:"spike"}]},"short-pair":{advance:280,objects:[{x:0,w:26,h:24,kind:"spike"},{x:68,w:26,h:24,kind:"spike"}]},tall:{advance:300,objects:[{x:0,w:30,h:58,kind:"spike"}]},saw:{advance:315,objects:[{x:0,w:48,r:24,lift:24,kind:"saw"}]},"high-saw":{advance:300,objects:[{x:0,w:48,r:24,lift:78,kind:"saw"}]},platforms:{advance:480,objects:[{x:0,w:90,h:28,kind:"block"},{x:130,w:100,h:52,kind:"block"}]},"stairs-up":{advance:580,objects:[{x:0,w:76,h:24,kind:"block"},{x:112,w:86,h:48,kind:"block"},{x:242,w:96,h:72,kind:"block"}]},"steps-down":{advance:500,objects:[{x:0,w:112,h:60,kind:"block"},{x:160,w:106,h:30,kind:"block"}]},"low-ceiling":{advance:320,objects:[{x:0,w:152,h:76,lift:146,kind:"ceiling"}]},"saw-ceiling":{advance:510,objects:[{x:0,w:48,r:24,lift:24,kind:"saw"},{x:210,w:150,h:76,lift:146,kind:"ceiling"}]},"saw-platform":{advance:440,objects:[{x:0,w:48,r:24,lift:24,kind:"saw"},{x:155,w:112,h:44,kind:"block"}]},"spike-ledge":{advance:430,objects:[{x:0,w:190,h:34,kind:"block"},{x:90,w:26,h:26,kind:"spike",lift:34}]},"high-ledge":{advance:490,objects:[{x:0,w:192,h:52,kind:"block"},{x:86,w:26,h:24,kind:"spike",lift:52}]},"jump-duck":{advance:490,objects:[{x:0,w:28,h:40,kind:"spike"},{x:29,w:28,h:40,kind:"spike"},{x:58,w:28,h:40,kind:"spike"},{x:226,w:138,h:74,lift:140,kind:"ceiling"}]},"duck-jump":{advance:500,objects:[{x:0,w:128,h:78,lift:160,kind:"ceiling"},{x:224,w:28,h:40,kind:"spike"},{x:253,w:28,h:40,kind:"spike"}]},"saw-spike":{advance:390,objects:[{x:0,w:48,r:24,lift:24,kind:"saw"},{x:112,w:28,h:28,kind:"spike"}]}},ee="neon-dash-progress-v1",g={best:T.map(()=>0),unlocked:1};try{let t=JSON.parse(localStorage.getItem(ee)||"null");if(t&&Array.isArray(t.best)){g.best=T.map((i,o)=>Math.max(0,Math.min(100,Number(t.best[o])||0))),g.unlocked=Math.max(1,Math.min(T.length,Math.floor(Number(t.unlocked)||1)));for(let i=0;i<T.length-1;i++)g.best[i]===100&&(g.unlocked=Math.max(g.unlocked,i+2))}}catch{}Fe();let r=390,A=598,f=450,M=0,m="ready",q=!0,S=0,P=0,F=0,V=0,I=!0,$=!1,_=0,te=0,X=0,D=[],G=[],ce=-1,Y=0,de=0,u={x:112,size:29},ne=[],J=9e3,fe=285,pe=1,p=null,x=null,K=null,z=0,ie=0;function be(){return p||(p=new(window.AudioContext||window.webkitAudioContext)),p.state==="suspended"&&p.resume().catch(()=>{}),p}function we(t){try{be();let i=p.currentTime,o=p.createOscillator(),n=p.createGain();o.connect(n),n.connect(p.destination);let a=t==="jump"?410:t==="crash"?160:660,s=t==="jump"?590:t==="crash"?48:990,c=t==="crash"?.19:.1;o.type=t==="crash"?"triangle":"sine",o.frequency.setValueAtTime(a,i),o.frequency.exponentialRampToValueAtTime(s,i+c),n.gain.setValueAtTime(1e-4,i),n.gain.exponentialRampToValueAtTime(t==="jump"?.09:.15,i+.008),n.gain.exponentialRampToValueAtTime(1e-4,i+c),o.start(i),o.stop(i+c+.02),o.onended=()=>{o.disconnect(),n.disconnect()}}catch{}}let ke=60/128,Ee=ke/4,he=t=>440*Math.pow(2,(t-69)/12);function Q(t,i,o,n,a="triangle",s=2200,c=0,w=.006){let b=p.createOscillator(),j=p.createGain(),B=p.createBiquadFilter();b.type=a,b.frequency.setValueAtTime(t,i),c&&b.frequency.exponentialRampToValueAtTime(c,i+o*.8),B.type="lowpass",B.frequency.value=s,B.Q.value=.6,j.gain.setValueAtTime(1e-4,i),j.gain.exponentialRampToValueAtTime(n,i+w),j.gain.exponentialRampToValueAtTime(1e-4,i+o),b.connect(B),B.connect(j),j.connect(x.bus),x.voices.add(b),b.onended=()=>{x.voices.delete(b),b.disconnect(),B.disconnect(),j.disconnect()},b.start(i),b.stop(i+o+.02)}function ye(t,i,o,n){let a=p.createBufferSource(),s=p.createGain(),c=p.createBiquadFilter();a.buffer=x.noise,c.type="highpass",c.frequency.value=n,s.gain.setValueAtTime(1e-4,t),s.gain.exponentialRampToValueAtTime(o,t+.002),s.gain.exponentialRampToValueAtTime(1e-4,t+i),a.connect(c),c.connect(s),s.connect(x.bus),x.voices.add(a),a.onended=()=>{x.voices.delete(a),a.disconnect(),c.disconnect(),s.disconnect()},a.start(t),a.stop(t+i+.01)}function ve(){if(!q||document.hidden||m!=="playing"){W();return}for(;z<p.currentTime+.13;){let t=ie%16,i=Math.floor(ie/16)%4,o=[45,41,48,43][i],n=i===0?[0,3,7,12]:[0,4,7,12];if(t%4===0&&Q(145,z,.19,.36,"sine",1200,44),(t===4||t===12)&&(ye(z,.12,.12,1300),Q(180,z,.085,.075,"triangle",1600,105)),t%2===0&&ye(z,t===14?.1:.037,t%4===2?.047:.029,6500),(t%4===0||t===7||t===14)&&Q(he(o),z,.2,.13,"sawtooth",650),t%2===0){let a=[0,2,1,3,2,1,2,0][t/2];Q(he(o+24+n[a]),z,.18,.09,"sawtooth",2100)}if(t===0)for(let a of n.slice(0,3))Q(he(o+12+a),z,ke*3.8,.018,"triangle",1100,0,.06);ie++,z+=Ee}}function oe(){if(!(!q||document.hidden||m!=="playing"||K))try{if(be(),!x){let i=p.createGain();i.gain.value=0,i.connect(p.destination);let o=p.createBuffer(1,Math.ceil(p.sampleRate*.25),p.sampleRate),n=o.getChannelData(0);for(let a=0;a<n.length;a++)n[a]=Math.random()*2-1;x={bus:i,noise:o,voices:new Set}}let t=p.currentTime;x.bus.gain.cancelScheduledValues(t),x.bus.gain.setValueAtTime(0,t),x.bus.gain.linearRampToValueAtTime(.36,t+.16),ie=0,z=t+.025,K=setInterval(ve,25),ve(),h.dataset.music="playing"}catch{W()}}function W(){if(K&&(clearInterval(K),K=null),x&&p){let t=p.currentTime;x.bus.gain.cancelScheduledValues(t),x.bus.gain.setValueAtTime(x.bus.gain.value,t),x.bus.gain.linearRampToValueAtTime(0,t+.045);for(let i of x.voices)try{i.stop(t+.05)}catch{}}h.dataset.music="stopped"}function Fe(){try{localStorage.setItem(ee,JSON.stringify(g))}catch{}}function ue(){return Math.min(100,Math.floor(S/J*100))}function ae(){let t=ue();t!==ce&&(U.textContent=t+"%",C.style.width=t+"%",ce=t),L.textContent=d("BEST","\u30D9\u30B9\u30C8 ")+(g.best[M]||0)+"%",h.dataset.progress=String(t),h.dataset.phase=m}function se(){Me(O,T.map((t,i)=>`<button aria-label="\u30B9\u30C6\u30FC\u30B8 ${i+1}${i>=g.unlocked?y(d("LOCKED"," \u30ED\u30C3\u30AF\u4E2D")):""}" ${i>=g.unlocked?"disabled":""} class="${i===M?"selected":""}" data-level="${i}">${i<g.unlocked?i+1:'<span class="lock" aria-hidden="true"></span>'}</button>`).join(""))}function ze(){let t=T[M];ne=[],fe=t.speed,J=t.length;let i=600;for(let o=0;i<J-500;o++){let n=t.loopFrom||0,a=o<t.patterns.length?o:n+(o-n)%(t.patterns.length-n),s=re[t.patterns[a]];for(let c of s.objects)ne.push({...c,x:i+c.x});i+=Math.round(s.advance*t.spacing)}h.dataset.level=String(M+1),h.dataset.levelCount=String(T.length)}function me(t=!1){S=0,F=0,P=0,V=0,I=!0,$=!1,_=0,D=[],G=[],te=0,ce=-1,m=t?"playing":"ready",E.classList.add("hidden"),R.classList.toggle("hidden",t),ze(),ae(),t?oe():W(),xe()}function ge(t,i,o,n=18){for(let a=0;a<n;a++){let s=a/n*Math.PI*2,c=65+Math.random()*180;D.push({x:t,y:i,vx:Math.cos(s)*c,vy:Math.sin(s)*c,color:o,life:.55+Math.random()*.25,size:2+Math.random()*5})}}function Te(){I&&(P=-625,I=!1,_=0,we("jump"),ge(u.x,f+F,"#64dce8",5))}function Ae(){!q||m==="crashed"||m==="complete"||(m==="ready"&&(m="playing",R.classList.add("hidden"),ae(),oe()),_=.13,$=!0,I&&Te())}function le(){$=!1}function Z(t){m==="playing"&&(m=t?"complete":"crashed",$=!1,te=t?.2:.45,W(),g.best[M]=Math.max(g.best[M]||0,t?100:ue()),t&&(g.unlocked=Math.max(g.unlocked,Math.min(T.length,M+2))),Fe(),ae(),se(),we(t?"win":"crash"),t||(Y=.2,ge(u.x+u.size/2,f+F-u.size/2,"#75f2ff",28)))}function Ce(){E.classList.remove("hidden"),E.querySelector("h1").textContent=m==="complete"?d("CLEAR","\u30B9\u30C6\u30FC\u30B8\u30AF\u30EA\u30A2"):d("RETRY","\u3082\u3046\u4E00\u5EA6"),E.querySelector("p").textContent=m==="complete"?"100%":ue()+"%",E.querySelector("button").textContent=m==="complete"&&M<T.length-1?d("NEXT","\u6B21\u306E\u30B9\u30C6\u30FC\u30B8"):d("RETRY","\u3082\u3046\u4E00\u5EA6")}function Se(){let t=v.getBoundingClientRect(),i=Math.min(devicePixelRatio||1,2);v.width=Math.max(1,Math.round(t.width*i)),v.height=Math.max(1,Math.round(t.height*i)),A=r*(t.height/Math.max(1,t.width)),f=A*.76,e.setTransform(v.width/r,0,0,v.height/A,0,0),xe()}function Ie(t){let i=u.x+4,o=u.x+u.size-4,n=f+F-u.size+4,a=f+F-3,s=t.x-S,c=f-(t.lift||0);if(o<=s||i>=s+t.w||a<=c-t.h)return!1;let w=Math.max(s+2,Math.min(s+t.w-2,(i+o)/2)),b=c-t.h*(1-Math.abs((w-(s+t.w/2))/(t.w/2)));return a>b&&n<c}function Re(t){if(m==="playing"){let i=F;S+=fe*t,_=Math.max(0,_-t),P+=2e3*t,F+=P*t,I=!1,F>=0&&(P>0&&i<0&&ge(u.x,f,"#75f2ff",5),F=0,P=0,I=!0,V=Math.round(V/(Math.PI/2))*Math.PI/2);for(let o of ne){let n=o.x-S;if(n>r+100||n+o.w<u.x-100)continue;let a=u.x+4,s=u.x+u.size-4,c=F-u.size+4,w=F-3;if(o.kind==="spike")Ie(o)&&Z(!1);else if(o.kind==="saw"){let b=n+o.r,j=-o.lift,B=Math.max(a,Math.min(s,b)),Pe=Math.max(c,Math.min(w,j));Math.hypot(b-B,j-Pe)<o.r-1&&Z(!1)}else o.kind==="ceiling"?s>n+2&&a<n+o.w-2&&w>-o.lift+2&&c<-o.lift+o.h-2&&Z(!1):s>n&&a<n+o.w&&(i<=-o.h+2&&F>=-o.h&&P>=0?(F=-o.h,P=0,I=!0,V=Math.round(V/(Math.PI/2))*Math.PI/2):w>-o.h&&c<0&&Z(!1))}I&&($||_>0)&&m==="playing"&&Te(),I||(V+=t*5.5),de+=t,de>.025&&(de=0,G.push({x:u.x+2,y:f+F-u.size/2,life:.25})),S>=J&&Z(!0),ae()}else(m==="crashed"||m==="complete")&&E.classList.contains("hidden")&&(te-=t,te<=0&&Ce());for(let i of D)i.life-=t,i.x+=i.vx*t,i.y+=i.vy*t,i.vy+=350*t;D=D.filter(i=>i.life>0);for(let i of G)i.life-=t,i.x-=fe*t;G=G.filter(i=>i.life>0),Y=Math.max(0,Y-t)}function Ue(t,i,o,n,a){e.beginPath(),e.roundRect(t,i,o,n,a)}function xe(){let t=e.createLinearGradient(0,0,0,A);t.addColorStop(0,"#0a1226"),t.addColorStop(1,"#17102a"),e.fillStyle=t,e.fillRect(0,0,r,A),e.save(),Y&&e.translate((Math.random()-.5)*Y*22,(Math.random()-.5)*Y*22);let i=40,o=S*.12%i;e.strokeStyle="#4d8aaf",e.lineWidth=1,e.globalAlpha=.27,e.beginPath();for(let n=-o;n<r;n+=i)e.moveTo(n,0),e.lineTo(n,f);for(let n=0;n<f;n+=i)e.moveTo(0,n),e.lineTo(r,n);e.stroke(),e.strokeStyle="#78b2cf",e.globalAlpha=.1,e.beginPath();for(let n=-(S*.12%(i*4));n<r;n+=i*4)e.moveTo(n,0),e.lineTo(n,f);for(let n=0;n<f;n+=i*4)e.moveTo(0,n),e.lineTo(r,n);e.stroke(),e.globalAlpha=1,e.fillStyle="#0b1525",e.fillRect(0,f,r,A-f),e.strokeStyle="#346b83",e.globalAlpha=.35,e.lineWidth=1,e.beginPath();for(let n=-(S%i);n<r;n+=i)e.moveTo(n,f),e.lineTo(n,A);for(let n=f+32;n<A;n+=32)e.moveTo(0,n),e.lineTo(r,n);e.stroke(),e.globalAlpha=1,e.strokeStyle="#75f2ff",e.lineWidth=2,e.shadowColor="#35d8eb",e.shadowBlur=7,e.beginPath(),e.moveTo(0,f),e.lineTo(r,f),e.stroke(),e.shadowBlur=0;for(let n of ne){let a=n.x-S;if(!(a+n.w<-50||a>r+80)){if(e.save(),e.lineWidth=2.5,n.kind==="saw"){e.translate(a+n.r,f-n.lift),e.rotate(S*.018),e.strokeStyle="#ffa766",e.fillStyle="#49253c",e.shadowColor="#f69858",e.shadowBlur=7,e.beginPath();for(let s=0;s<24;s++){let c=s*Math.PI/12,w=s%2?n.r*.72:n.r,b=Math.cos(c)*w,j=Math.sin(c)*w;s?e.lineTo(b,j):e.moveTo(b,j)}e.closePath(),e.fill(),e.stroke(),e.shadowBlur=0,e.beginPath(),e.arc(0,0,7,0,Math.PI*2),e.fillStyle="#111b30",e.fill(),e.stroke()}else if(n.kind==="ceiling"){let s=f-n.lift,c=s+n.h;e.strokeStyle="#ffad79",e.fillStyle="#3d2340",e.shadowColor="#f08b76",e.shadowBlur=6,e.fillRect(a,s,n.w,n.h),e.strokeRect(a,s,n.w,n.h),e.shadowBlur=0,e.strokeStyle="#f6b38b",e.lineWidth=2;for(let w=a+23;w<a+n.w-10;w+=35)e.beginPath(),e.moveTo(w-7,c-20),e.lineTo(w,c-13),e.lineTo(w+7,c-20),e.stroke()}else{if(e.strokeStyle=n.kind==="spike"?"#f478ee":"#6addeb",e.fillStyle=n.kind==="spike"?"#401b4b":"#163644",e.shadowColor=e.strokeStyle,e.shadowBlur=7,e.beginPath(),n.kind==="spike"){let s=f-(n.lift||0);e.moveTo(a,s),e.lineTo(a+n.w/2,s-n.h),e.lineTo(a+n.w,s),e.closePath()}else e.rect(a,f-n.h,n.w,n.h);e.fill(),e.stroke(),e.shadowBlur=0,n.kind==="block"&&(e.strokeStyle="#c2fbff",e.lineWidth=3,e.beginPath(),e.moveTo(a+3,f-n.h),e.lineTo(a+n.w-3,f-n.h),e.stroke())}e.restore()}}if(J-S<r){let n=J-S;e.strokeStyle="#80ffd0",e.setLineDash([7,5]),e.lineWidth=2,e.beginPath(),e.moveTo(n,f-145),e.lineTo(n,f),e.stroke(),e.setLineDash([])}for(let n of G)e.globalAlpha=n.life*1.6,e.fillStyle="#75f2ff",e.fillRect(n.x,n.y,4,4);e.globalAlpha=1,m!=="crashed"&&(e.save(),e.translate(u.x+u.size/2,f+F-u.size/2),e.rotate(V),e.shadowColor="#50f3ff",e.shadowBlur=18,e.fillStyle="#32c6d8",Ue(-u.size/2,-u.size/2,u.size,u.size,5),e.fill(),e.strokeStyle="#9cffff",e.lineWidth=2,e.stroke(),e.shadowBlur=0,e.strokeStyle="#e5ffff",e.lineWidth=2,Ue(-8,-8,16,16,2),e.stroke(),e.fillStyle="#b3ffff",e.fillRect(-3,-3,6,6),e.restore());for(let n of D)e.globalAlpha=Math.min(1,n.life*2),e.fillStyle=n.color,e.fillRect(n.x,n.y,n.size,n.size);e.globalAlpha=1,e.restore()}h.addEventListener("pointerdown",t=>{t.target.closest("button,.result,.levels")||(t.preventDefault(),h.setPointerCapture(t.pointerId),Ae())}),h.addEventListener("pointerup",le),h.addEventListener("pointercancel",le),h.addEventListener("lostpointercapture",le),window.addEventListener("keydown",t=>{(t.code==="Space"||t.code==="ArrowUp")&&(t.preventDefault(),t.repeat||Ae())}),window.addEventListener("keyup",t=>{(t.code==="Space"||t.code==="ArrowUp")&&le()}),O.addEventListener("click",t=>{let i=t.target.closest("[data-level]");!i||i.disabled||(M=Number(i.dataset.level),pe=1,se(),me())}),E.querySelector("button").addEventListener("click",()=>{m==="complete"&&M<T.length-1?(M++,pe=1,se()):pe++,me(!0)}),window.addEventListener("message",t=>{var i;t.source===parent&&((i=t.data)==null?void 0:i.type)==="playable-active"&&(q=!!t.data.active,q?m==="playing"&&p&&oe():($=!1,W()),X=0)}),document.addEventListener("visibilitychange",()=>{X=0,$=!1,document.hidden?W():q&&m==="playing"&&p&&oe()}),window.addEventListener("pagehide",W),window.addEventListener("resize",Se);function je(t){let i=X?Math.min((t-X)/1e3,.035):0;if(X=t,q&&!document.hidden){let o=i;for(;o>0;){let n=Math.min(o,.008333333333333333);Re(n),o-=n}xe()}requestAnimationFrame(je)}se(),me(),Se(),requestAnimationFrame(je)})(),(()=>{let l=document.createElement("style");l.dataset.batch3Ui="20261116",l.textContent=`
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

@font-face{font-family:UIArcade;src:url('./assets/ui/Audiowide-Regular.woff2') format('woff2');font-display:swap}
html,body,#root,button{font-family:UIArcade,UIBody,sans-serif}
.stats{font-family:UIBody,system-ui,sans-serif;font-size:14px;line-height:1.3;letter-spacing:.5px;align-items:center;color:#bec9dd}
.progress-label{font-family:UIArcade,UIBody,sans-serif;font-size:28px}
.levels{top:105px;left:30px;right:30px;display:flex;justify-content:center;gap:16px}.levels button{width:44px;height:44px;min-height:44px}
.guide{font:400 18px/1.4 UIArcade,UIBody,sans-serif}
.card h1{font:400 24px/1.3 UIArcade,UIBody,sans-serif;letter-spacing:0}
.card p{font-family:UIArcade,UIBody,sans-serif;font-size:44px}
.card button{font:700 16px/1.3 UIBody,system-ui,sans-serif;min-height:48px}
`,document.head.append(l)})()});})();
