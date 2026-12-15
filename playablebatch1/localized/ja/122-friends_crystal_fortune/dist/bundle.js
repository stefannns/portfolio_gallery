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

(()=>{{let r=document.createElement("style");r.setAttribute("data-locale-font","ja"),r.textContent='@font-face{font-family:"Arial";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"Playable JP";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"Playful";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"UIBody";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}html,body{font-family:"Playable JP",sans-serif}html:lang(ja) button,html:lang(ja) input{line-height:1.4}',document.head.appendChild(r),document.documentElement.lang="ja"}function Pe(r,O){if(!r)throw new Error("Game mount target is missing");let g=String(O??""),R=b=>b.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(v,y)=>{if(y[0]==="#"){let d=y[1].toLowerCase()==="x",h=parseInt(y.slice(d?2:1),d?16:10);return h>0&&h<=1114111?String.fromCodePoint(h):"\uFFFD"}return{amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0"}[y.toLowerCase()]||v});for(;r.firstChild;)r.removeChild(r.firstChild);let k=[{element:r,tag:"",svg:r.namespaceURI==="http://www.w3.org/2000/svg"}],Q=/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i,m=0;for(;m<g.length;){if(g.startsWith("<!--",m)){let p=g.indexOf("-->",m+4);m=p<0?g.length:p+3;continue}if(g[m]!=="<"){let p=g.indexOf("<",m),T=p<0?g.length:p;k[k.length-1].element.appendChild(document.createTextNode(R(g.slice(m,T)))),m=T;continue}let b=m+1,v="";for(;b<g.length;b++){let p=g[b];if(v)p===v&&(v="");else if(p==='"'||p==="'")v=p;else if(p===">")break}if(b>=g.length)throw new Error("Incomplete game markup");let y=g.slice(m+1,b);if(m=b+1,/^\s*!/.test(y))continue;let d=/^\s*\/\s*([\w:-]+)/.exec(y);if(d){for(let p=k.length-1;p>0;p--)if(k[p].tag.toLowerCase()===d[1].toLowerCase()){k.length=p;break}continue}let h=/^\s*([\w:-]+)/.exec(y);if(!h)throw new Error("Invalid game markup");let I=h[1],c=k[k.length-1],L=I.toLowerCase()==="svg"||c.svg&&c.tag.toLowerCase()!=="foreignobject",S=L?document.createElementNS("http://www.w3.org/2000/svg",I):document.createElement(I),B=y.slice(h[0].length).replace(/\/\s*$/,""),V=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,F;for(;F=V.exec(B);){let p=F[1],T=R(F[2]??F[3]??F[4]??"");S.setAttribute(p,T)}c.element.appendChild(S),!Q.test(I)&&!/\/\s*$/.test(y)&&k.push({element:S,tag:I,svg:L})}return g}document.documentElement.lang="ja";(()=>{"use strict";let r=document.getElementById("root"),O=(e,t,n)=>Math.max(t,Math.min(n,e)),g=(e,t)=>e+Math.random()*(t-e),R=e=>e[Math.floor(Math.random()*e.length)],k=e=>e[e.length-1],Q=e=>{for(let t=e.length-1;t>0;t--){let n=Math.floor(Math.random()*(t+1));[e[t],e[n]]=[e[n],e[t]]}return e},m=[],b=[],v=!0,y=!1,d;function h(e,t,n,i){e.addEventListener(t,n,i),m.push(()=>e.removeEventListener(t,n,i))}function I(e,t,n="#faf8f1"){let i=document.createElement("style");i.textContent="@font-face{font-family:Playful;src:url('./assets/playful.woff2')}*{box-sizing:border-box}html,body,#root{width:100%;height:100%;margin:0;overflow:hidden}body{font-family:Arial,sans-serif;color:#24252a;-webkit-tap-highlight-color:transparent}button{font:inherit;border:0;cursor:pointer;touch-action:manipulation;min-height:42px;color:inherit}button:disabled{opacity:.4;cursor:default}button:focus-visible{outline:3px solid #5ca1d5;outline-offset:4px}.fit{position:absolute;width:390px;height:598px;transform-origin:0 0;overflow:hidden}canvas.stage{display:block;width:390px;height:598px;touch-action:none}.hud{position:absolute;left:30px;right:30px;top:28px;display:flex;justify-content:space-between;align-items:center;z-index:6;font-size:28px;font-weight:700;pointer-events:none}.hud.center{justify-content:center}.guide{position:absolute;z-index:9;top:185px;left:30px;right:30px;text-align:center;font-size:18px;font-weight:700;line-height:1.4;pointer-events:none;animation:breathe 2.2s ease-in-out infinite;transition:opacity .22s}.guide.gone{opacity:0;visibility:hidden}.pill{padding:11px 22px;background:#26262a;color:#fff;border-radius:26px;font-size:15px;font-weight:700}.quiet{background:transparent;color:inherit;border:1px solid #24252a40}.bottom{position:absolute;left:30px;right:30px;bottom:32px;display:flex;gap:10px;justify-content:center;align-items:center;z-index:8}.capability{font-size:13px;padding:9px 17px;border:1px solid #25252a25;border-radius:24px;background:#ffffffcf;min-height:40px}.status{position:absolute;left:30px;right:30px;bottom:82px;z-index:8;text-align:center;font-size:12px;color:#777;pointer-events:none}.modal{position:absolute;inset:0;z-index:30;background:#22242c33;display:grid;place-items:center;padding:30px}.modal[hidden]{display:none}.result{width:100%;max-width:320px;border-radius:22px;padding:32px 22px;background:#fffcf3;text-align:center;box-shadow:0 12px 50px #0002}.result h2{font-size:24px;line-height:1.2;margin:0 0 13px}.result .value{font-size:48px;font-weight:800;margin:12px 0}.result p{font-size:15px;line-height:1.5}.result button{margin-top:14px}.smallcaps{font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase}.flash{position:absolute;inset:0;z-index:25;background:white;pointer-events:none;opacity:0}.flash.fire{animation:flash .35s ease-out}@keyframes flash{from{opacity:.95}to{opacity:0}}@keyframes breathe{50%{opacity:.66;transform:scale(.975)}}@media(prefers-reduced-motion:reduce){.guide{animation:none}}"+e,document.head.append(i),r.style.background=n,Pe(r,'<div class="fit">'+t+"</div>");let o=r.querySelector(".fit");function a(){let s=r.getBoundingClientRect(),f=Math.min(s.width/390,s.height/598);o.style.transform=`translate(${(s.width-390*f)/2}px,${(s.height-598*f)/2}px) scale(${f})`,r.dataset.layout=`${Math.round(s.width)}x${Math.round(s.height)}`}a(),h(window,"resize",a)}function c(e){return r.querySelector(e)}function L(){var e;(e=c(".guide"))==null||e.classList.add("gone")}function S(e){r.dataset.phase=e}function B(){V(),L()}function V(){try{d||(d=new(window.AudioContext||window.webkitAudioContext)),d.state==="suspended"&&d.resume().catch(()=>{})}catch{}}function F(e=450,t=.08,n=.18,i="sine",o=0){if(!(!d||!v))try{let a=d.createOscillator(),s=d.createGain(),f=d.currentTime;a.type=i,a.frequency.setValueAtTime(e,f),o&&a.frequency.exponentialRampToValueAtTime(Math.max(30,o),f+t),s.gain.setValueAtTime(.001,f),s.gain.exponentialRampToValueAtTime(n,f+.006),s.gain.exponentialRampToValueAtTime(.001,f+t),a.connect(s),s.connect(d.destination),a.start(f),a.stop(f+t+.02),a.onended=()=>{a.disconnect(),s.disconnect()}}catch{}}function p(){F(523,.12,.18),setTimeout(()=>F(784,.17,.16),100)}function T(){F(180,.22,.18,"triangle",65)}function he(e){let t=0;function n(i){if(y)return;let o=Math.min(.035,(i-(t||i))/1e3);t=i,document.hidden||e(v?o:0,i/1e3),requestAnimationFrame(n)}requestAnimationFrame(n)}function ge(){let e=c("canvas.stage"),t=e.getContext("2d"),n=Math.min(2,window.devicePixelRatio||1);return e.width=390*n,e.height=598*n,t.scale(n,n),{canvas:e,ctx:t}}function Me(e,t=c("canvas.stage")){let n=t.getBoundingClientRect();return{x:(e.clientX-n.left)*390/n.width,y:(e.clientY-n.top)*598/n.height}}function me(e,t,n,i,o,a){a=Math.min(Math.abs(i)/2,Math.abs(o)/2,a),e.moveTo(t+a,n),e.lineTo(t+i-a,n),e.quadraticCurveTo(t+i,n,t+i,n+a),e.lineTo(t+i,n+o-a),e.quadraticCurveTo(t+i,n+o,t+i-a,n+o),e.lineTo(t+a,n+o),e.quadraticCurveTo(t,n+o,t,n+o-a),e.lineTo(t,n+a),e.quadraticCurveTo(t,n,t+a,n),e.closePath()}function Be(e,t,n,i,o,a,s,f){e.beginPath(),me(e,t,n,i,o,a),s&&(e.fillStyle=s,e.fill()),f&&(e.strokeStyle=f,e.stroke())}function $(e,t,n,i,o,a){e.beginPath(),e.arc(t,n,Math.max(.01,i),0,Math.PI*2),o&&(e.fillStyle=o,e.fill()),a&&(e.strokeStyle=a,e.stroke())}function Te(e,t,n,i,o,a,s=2){e.beginPath(),e.moveTo(t,n),e.lineTo(i,o),e.strokeStyle=a,e.lineWidth=s,e.stroke()}function D(e,t,n,i,o=18,a="#25252a",s="UIBody",f="center"){e.font=`700 ${o}px ${s}`,e.fillStyle=a,e.textAlign=f,e.textBaseline="middle",e.fillText(t,n,i)}let ee=[];function W(e){let t=e.split("/").pop().replace(/\.[^.]+$/,"").replace(/[^a-zA-Z0-9]/g,"_").toUpperCase();return String(ae(t,e))}function qe(e){let t=new Image;return t.onerror=()=>{r.dataset.assetIssue="image"},t.src=W(e),ee.push({im:t,path:e}),t}function xe(e,t,n,i,o,a){if(!t||!t.width)return;let s=t.videoWidth||t.width,f=t.videoHeight||t.height;if(!s||!f)return;let z=Math.max(o/s,a/f);e.save(),e.beginPath(),e.rect(n,i,o,a),e.clip(),e.drawImage(t,n+(o-s*z)/2,i+(a-f*z)/2,s*z,f*z),e.restore()}function te(e,t,n,i,o){e.save(),e.beginPath(),e.arc(n,i,o,0,Math.PI*2),e.clip(),xe(e,t,n-o,i-o,o*2,o*2),e.restore()}function ye(e,t,n,i){let o=c(".modal");if(!o)return;o.hidden=!1,o.querySelector("h2").textContent=e,o.querySelector(".value").textContent=t,o.querySelector("p").textContent=n;let a=o.querySelector("button");a.onclick=()=>{o.hidden=!0,B(),i()},S("result")}function we(e="\u3082\u3046\u4E00\u5EA6\u904A\u3076"){return`<div class="modal" hidden><section class="result"><h2></h2><div class="value"></div><p></p><button class="pill">${e}</button></section></div>`}function je(){let e=c(".flash");e&&(e.classList.remove("fire"),e.offsetWidth,e.classList.add("fire"))}let ne=[];function oe(e){v=e,e||d==null||d.suspend().catch(()=>{});for(let t of ne)t(e)}h(window,"message",e=>{var t;e.source===parent&&((t=e.data)==null?void 0:t.type)==="playable-active"&&oe(e.data.active===!0)}),h(document,"visibilitychange",()=>{oe(!document.hidden)}),h(window,"pagehide",()=>{y=!0,m.splice(0).forEach(e=>e()),b.splice(0).forEach(e=>e()),d==null||d.close().catch(()=>{})});let ie={};function ae(e,t){return ie[e]??t}async function be(e=()=>{}){let t=new AbortController,n=setTimeout(()=>t.abort(),1600);try{let i=await fetch("./game.config.json",{signal:t.signal});if(!i.ok)throw Error("\u8A2D\u5B9A\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093");let o=await i.json();for(let a of["texts","tweaks","images"])for(let s of o[a]||[])ie[s.id]=a==="images"?s.path:s.value;for(let a of ee){let s=W(a.path);a.im.getAttribute("src")!==s&&(a.im.src=s)}for(let a of r.querySelectorAll('img[src^="./assets/"]'))a.src=W(a.getAttribute("src"));e(),r.dataset.config="loaded"}catch{r.dataset.config="defaults"}finally{clearTimeout(n)}}let w=[{nickname:"Bean",avatar:"./assets/friend-bean.webp"},{nickname:"Kitty",avatar:"./assets/friend-kitty.webp"},{nickname:"Cloudy",avatar:"./assets/friend-cloudy.webp"},{nickname:"Starry",avatar:"./assets/friend-starry.webp"}],se=()=>{};function ve(){var t;function e(n){w=n.slice(0,24).map(i=>({nickname:String(i.nickname||"\u53CB\u3060\u3061"),avatar:i.avatar,image:null}));for(let i of w){let o;try{o=new Image,o.onload=()=>{i.image=o,se()},o.onerror=()=>{i.image=null},o.src=i.avatar}catch{i.image=null}}se()}e(w),r.dataset.friends="sample",typeof((t=window.tt)==null?void 0:t.getFriendsInfo)=="function"&&window.tt.getFriendsInfo({success(n){let i=Array.isArray(n==null?void 0:n.friends)?n.friends.filter(o=>o&&typeof o.avatar=="string"):[];i.length&&(e(i),r.dataset.friends="host")},fail(){r.dataset.friends="sample"}})}function Fe(e,t,n,i,o,a="#fff"){let s=w[(t%w.length+w.length)%w.length];e.save(),e.shadowColor="#25212d20",e.shadowBlur=6,$(e,n,i,o,a),e.shadowBlur=0,s!=null&&s.image?te(e,s.image,n,i,Math.max(1,o-2)):($(e,n,i,Math.max(1,o-2),["#efb5a9","#b3d6ce","#e3cb8f","#c6b8df"][t%4]),D(e,Array.from((s==null?void 0:s.nickname)||"?")[0],n,i,o*.7,"#fff")),e.restore()}function Ce(e){var t;return((t=w[(e%w.length+w.length)%w.length])==null?void 0:t.nickname)||"\u53CB\u3060\u3061"}function ke(e,t,n,i,o=13){D(e,Array.from(Ce(t)).slice(0,15).join(""),n,i,o)}ve(),I(".fit{background:#fff}canvas.stage{position:absolute;z-index:3;pointer-events:none}.vision-copy{position:absolute;left:30px;right:30px;top:90px;z-index:6;display:flex;flex-direction:column;align-items:center;gap:24px;text-align:center;pointer-events:none}.question{position:static;margin:0;font-size:20px;line-height:1.4;font-weight:700;color:#55465c}.guide{top:160px;font-size:15px;font-weight:500;color:#aaa0ac}.orb{position:absolute;left:65px;top:218px;width:260px;height:260px;object-fit:contain;pointer-events:none}.fog{position:absolute;left:65px;top:218px;width:260px;height:260px;touch-action:none;z-index:5;opacity:1;transition:opacity .5s ease-out}.fog.revealed{opacity:0;pointer-events:none}.prediction{position:static;margin:0;font-size:14px;line-height:1.4;color:#5d4969;overflow-wrap:anywhere}.prediction:empty{display:none}.next-vision{position:absolute;left:50%;transform:translateX(-50%);bottom:24px;white-space:nowrap;background:#4b4355}.count{position:absolute;right:30px;top:33px;color:#8e8696;font-size:14px}.result{background:#faf7ff}.result .value{font-size:28px}.result p{white-space:pre-line}",`<canvas class="stage" aria-label="\u6C34\u6676\u7389\u306E\u5360\u3044"></canvas><div class="count">1 / 3</div><div class="vision-copy"><div class="question">\u4ECA\u65E5\u3001\u5E78\u904B\u304C\u8A2A\u308C\u308B\u306E\u306F\uFF1F</div><div class="prediction" aria-live="polite"></div></div><div class="guide">\u3053\u3059\u3063\u3066\u53CB\u3060\u3061\u3092\u898B\u3064\u3051\u3088\u3046</div><img class="orb" src="./assets/crystal.webp" alt="\u6C34\u6676\u7389"><canvas class="fog" width="436" height="436" aria-label="\u9727\u3092\u62ED\u304D\u53D6\u308D\u3046"></canvas><button class="pill next-vision" disabled>\u6B21\u306E\u672A\u6765</button>${we()}`,"#fff");function Ue(){let e=c(".modal"),t=c(".result"),n=document.createElement("div");n.className="fortune-result-fit",n.append(t),e.append(n),e.classList.add("fortune-overlay"),r.append(e),r.style.position="relative";let i=document.createElement("style");i.textContent="#root>.modal.fortune-overlay{position:absolute;inset:0;width:100%;height:100%;padding:0;overflow:hidden}#root .fortune-result-fit{width:390px;height:598px;display:grid;place-items:center;padding:30px 30px 50px;transform:scale(var(--fortune-result-scale,1));transform-origin:center;pointer-events:auto}",document.head.append(i);function o(){let a=r.getBoundingClientRect();r.style.setProperty("--fortune-result-scale",String(Math.min(a.width/390,a.height/598)))}if(o(),h(window,"resize",o),typeof ResizeObserver<"u"){let a=new ResizeObserver(o);a.observe(r),b.push(()=>a.disconnect())}}Ue();let{ctx:_}=ge(),x=c(".fog"),l=x.getContext("2d"),u=x.width,A=0,q=0,X="",E=!1,P=!1,C=null,H=[],G=0,j=!1,J=-1,U={cx:317.54,cy:254.28,radius:238,feather:4,artSize:640};function Y(e){let t=u/U.artSize;e.beginPath(),e.arc(U.cx*t,U.cy*t,U.radius*t,0,Math.PI*2),e.closePath()}let Z=document.createElement("canvas");Z.width=Z.height=u;let N=Z.getContext("2d");Y(N),N.fillStyle="#fff",N.fill();let K=N.getImageData(0,0,u,u).data,M=[];for(let e=3;e<K.length;e+=4)K[e]>=128&&M.push(e);let re=new Uint8Array(M.length);function ze(){l.globalCompositeOperation="source-over",l.clearRect(0,0,u,u),l.save(),Y(l),l.clip();let e=u/U.artSize,t=U.cx*e,n=U.cy*e,i=U.radius*e,o=l.createRadialGradient(t-i*.35,n-i*.4,i*.05,t,n,i*1.12);o.addColorStop(0,"#eee8f0"),o.addColorStop(.6,"#d8d0e3"),o.addColorStop(1,"#b5a8c9"),l.fillStyle=o,l.fillRect(0,0,u,u);let a=l.createRadialGradient(t,n,i-U.feather*e,t,n,i);a.addColorStop(0,"#fff"),a.addColorStop(1,"#fff0"),l.globalCompositeOperation="destination-in",l.fillStyle=a,l.fillRect(0,0,u,u),l.restore();let s=l.getImageData(0,0,u,u).data;M.forEach((f,z)=>{re[z]=s[f]}),G=0,j=!1,J=-1,r.dataset.mistCoverage="0.0000"}function le(e){let t=x.getBoundingClientRect();return{x:(e.clientX-t.left)*u/t.width,y:(e.clientY-t.top)*u/t.height}}function fe(e){let t=Math.floor(e.x),n=Math.floor(e.y);return t>=0&&t<u&&n>=0&&n<u&&K[(n*u+t)*4+3]>=128}function Se(){E||(E=!0,P=!1,C=null,x.classList.add("revealed"),x.setAttribute("aria-hidden","true"),c(".prediction").textContent=X,c(".next-vision").disabled=!1,H.push({friend:w[q],prediction:X,index:q}),F(640,.3,.1,"sine",900),S("revealed"))}function ce(){if(!j||E)return;j=!1;let e=l.getImageData(0,0,u,u).data,t=0;for(let n=0;n<M.length;n++){let i=re[n];i&&(t+=O(1-e[M[n]]/i,0,1))}G=t/M.length,r.dataset.mistCoverage=G.toFixed(4),G>=.6&&Se()}function de(e){let t=le(e);if(!fe(t)){C=null;return}l.save(),Y(l),l.clip(),l.globalCompositeOperation="destination-out",l.strokeStyle="#000",l.fillStyle="#000",l.lineCap="round",l.lineWidth=58,C?(l.beginPath(),l.moveTo(C.x,C.y),l.lineTo(t.x,t.y),l.stroke()):(l.beginPath(),l.arc(t.x,t.y,29,0,Math.PI*2),l.fill()),l.restore(),C=t,j=!0}let Ie=["\u4ECA\u65E5\u3001\u5E78\u904B\u304C\u8A2A\u308C\u308B\u306E\u306F\uFF1F","\u3046\u308C\u3057\u3044\u30B5\u30D7\u30E9\u30A4\u30BA\u304C\u5C4A\u304F\u306E\u306F\uFF1F","\u65B0\u3057\u3044\u5192\u967A\u3092\u59CB\u3081\u308B\u306E\u306F\uFF1F"],Ae=["\u5C0F\u3055\u306A\u3046\u308C\u3057\u3044\u5076\u7136\u304C\u8FD1\u3065\u3044\u3066\u3044\u307E\u3059\u3002","\u601D\u3044\u304C\u3051\u306A\u3044\u30E1\u30C3\u30BB\u30FC\u30B8\u3067\u7B11\u9854\u306B\u306A\u308A\u305D\u3046\u3002","\u9858\u3063\u3066\u3044\u305F\u3053\u3068\u304C\u3001\u5C11\u3057\u73FE\u5B9F\u306B\u8FD1\u3065\u304D\u307E\u3059\u3002","\u3074\u3063\u305F\u308A\u306E\u6642\u306B\u3001\u826F\u3044\u30A2\u30A4\u30C7\u30A2\u304C\u6D6E\u304B\u3073\u305D\u3046\u3002","\u306A\u3058\u307F\u306E\u8AB0\u304B\u304C\u3001\u3046\u308C\u3057\u3044\u77E5\u3089\u305B\u3092\u5C4A\u3051\u3066\u304F\u308C\u307E\u3059\u3002"];function pe(){q=Math.floor(Math.random()*w.length),X=R(Ae),E=!1,P=!1,C=null,x.style.transition="none",x.classList.remove("revealed"),x.removeAttribute("aria-hidden"),c(".count").textContent=A+1+" / 3",c(".question").textContent=Ie[A],c(".prediction").textContent="",c(".next-vision").disabled=!0,c(".next-vision").textContent=A===2?"\u672A\u6765\u3092\u898B\u308B":"\u6B21\u306E\u672A\u6765",ze(),x.offsetWidth,x.style.removeProperty("transition"),S("ready")}function ue(){A=0,H=[],pe()}h(x,"pointerdown",e=>{E||!fe(le(e))||(B(),S("wiping"),P=!0,C=null,x.setPointerCapture(e.pointerId),de(e))}),h(x,"pointermove",e=>{P&&!E&&de(e)});for(let e of["pointerup","pointercancel","lostpointercapture"])h(x,e,()=>{ce(),P=!1,C=null});ne.push(e=>{e||(P=!1,C=null)});function Ee(){ye("\u3042\u306A\u305F\u306B\u898B\u3048\u305F\u672A\u6765","","",ue);let e=c(".result");e.classList.add("fortune-summary");let t=e.querySelector(".fortune-list");t||(t=document.createElement("ol"),t.className="fortune-list",e.querySelector("button").before(t)),t.replaceChildren();for(let n of H){let i=document.createElement("li");i.className="fortune-row";let o=document.createElement("canvas");o.className="fortune-avatar",o.width=96,o.height=96,o.setAttribute("role","img"),o.setAttribute("aria-label",n.friend.nickname);let a=o.getContext("2d");$(a,48,48,47,"#e5daed"),n.friend.image?te(a,n.friend.image,48,48,44):($(a,48,48,44,["#efb5a9","#b3d6ce","#e3cb8f","#c6b8df"][n.index%4]),D(a,Array.from(n.friend.nickname||"?")[0],48,48,32,"#fff"));let s=document.createElement("div");s.className="fortune-copy";let f=document.createElement("strong");f.className="fortune-name",f.textContent=n.friend.nickname;let z=document.createElement("p");z.textContent=n.prediction,s.append(f,z),i.append(o,s),t.append(i)}}h(c(".next-vision"),"click",()=>{B(),A===2?(Ee(),p()):(A++,pe())}),ue(),he((e,t)=>{j&&t-J>=.05&&(J=t,ce()),_.clearRect(0,0,390,598),Fe(_,q,195,304,30,"#fff"),ke(_,q,195,351,14)}),be(()=>{c(".guide")&&(c(".guide").textContent=String(ae("GUIDE","\u3053\u3059\u3063\u3066\u53CB\u3060\u3061\u3092\u898B\u3064\u3051\u3088\u3046")))})})();(()=>{let r=document.createElement("style");r.dataset.batch3Ui="20261116",r.textContent=`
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

.count{top:30px;left:30px;right:30px;text-align:center;font:600 28px/1.2 Playful,UIBody,sans-serif;color:#6e5c7c}
.question{position:static;font:700 20px/1.4 UIBody,system-ui,sans-serif;color:#55465c}
.guide{top:157px;font:400 18px/1.4 UIBody,system-ui,sans-serif;color:#746778}
.orb{left:65px;top:218px;width:260px;height:260px}
.fog{left:65px;top:218px;width:260px;height:260px}
.prediction{position:static;font-size:14px;line-height:1.4;color:#5d4969}
.next-vision{bottom:50px;min-height:44px;font-size:16px}
`,document.head.append(r)})();(()=>{let r=document.createElement("style");r.textContent=`
/* A readable three-row keepsake instead of the generic numeric result. */
.result.fortune-summary{display:flex;flex-direction:column;gap:18px;width:330px;max-width:100%;max-height:100%;padding:24px 20px;background:#faf7ff;border:2px solid #65566d;border-radius:18px;box-shadow:4px 5px 0 #65566d22;text-align:left;overflow-y:auto}
.result.fortune-summary h2{margin:0;font:700 24px/1.25 Playful,UIBody,sans-serif;text-align:center;overflow-wrap:anywhere;text-wrap:balance}
.result.fortune-summary>.value,.result.fortune-summary>p{display:none}
.fortune-list{display:flex;flex-direction:column;gap:0;margin:0;padding:0;list-style:none}
.fortune-row{display:grid;grid-template-columns:48px minmax(0,1fr);gap:12px;align-items:start;padding:14px 0;border-bottom:1px solid #65566d26}
.fortune-row:first-child{padding-top:0}.fortune-row:last-child{padding-bottom:0;border-bottom:0}
.fortune-avatar{display:block;width:48px;height:48px;margin-top:2px}
.fortune-copy{min-width:0}.fortune-name{display:block;margin:0 0 4px;font:700 16px/1.3 UIBody,sans-serif;color:#45364e;overflow-wrap:anywhere}
.result.fortune-summary .fortune-row p{margin:0;font:400 14px/1.5 UIBody,sans-serif;color:#65566d;white-space:normal;overflow-wrap:anywhere}
.result.fortune-summary>.pill{align-self:center;margin:2px 0 0;min-height:44px;max-width:100%;padding:11px 28px;background:#4b4355;color:#fff;border-radius:10px;font:700 16px/1.3 Playful,UIBody,sans-serif;white-space:normal}
#root[data-phase="result"] .count,#root[data-phase="result"] .vision-copy,#root[data-phase="result"] .guide,#root[data-phase="result"] .next-vision{visibility:hidden}
`,document.head.append(r)})();})();
