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

(()=>{{let l=document.createElement("style");l.setAttribute("data-locale-font","ja"),l.textContent='@font-face{font-family:"Arial";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"Playable JP";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"Playful";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"UIBody";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}html,body{font-family:"Playable JP",sans-serif}html:lang(ja) button,html:lang(ja) input{line-height:1.4}',document.head.appendChild(l),document.documentElement.lang="ja"}function we(l,Q){if(!l)throw new Error("Game mount target is missing");let w=String(Q??""),ee=F=>F.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(C,m)=>{if(m[0]==="#"){let u=m[1].toLowerCase()==="x",p=parseInt(m.slice(u?2:1),u?16:10);return p>0&&p<=1114111?String.fromCodePoint(p):"\uFFFD"}return{amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0"}[m.toLowerCase()]||C});for(;l.firstChild;)l.removeChild(l.firstChild);let z=[{element:l,tag:"",svg:l.namespaceURI==="http://www.w3.org/2000/svg"}],ce=/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i,x=0;for(;x<w.length;){if(w.startsWith("<!--",x)){let g=w.indexOf("-->",x+4);x=g<0?w.length:g+3;continue}if(w[x]!=="<"){let g=w.indexOf("<",x),V=g<0?w.length:g;z[z.length-1].element.appendChild(document.createTextNode(ee(w.slice(x,V)))),x=V;continue}let F=x+1,C="";for(;F<w.length;F++){let g=w[F];if(C)g===C&&(C="");else if(g==='"'||g==="'")C=g;else if(g===">")break}if(F>=w.length)throw new Error("Incomplete game markup");let m=w.slice(x+1,F);if(x=F+1,/^\s*!/.test(m))continue;let u=/^\s*\/\s*([\w:-]+)/.exec(m);if(u){for(let g=z.length-1;g>0;g--)if(z[g].tag.toLowerCase()===u[1].toLowerCase()){z.length=g;break}continue}let p=/^\s*([\w:-]+)/.exec(m);if(!p)throw new Error("Invalid game markup");let B=p[1],c=z[z.length-1],Z=B.toLowerCase()==="svg"||c.svg&&c.tag.toLowerCase()!=="foreignobject",A=Z?document.createElementNS("http://www.w3.org/2000/svg",B):document.createElement(B),D=m.slice(p[0].length).replace(/\/\s*$/,""),N=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,S;for(;S=N.exec(D);){let g=S[1],V=ee(S[2]??S[3]??S[4]??"");A.setAttribute(g,V)}c.element.appendChild(A),!ce.test(B)&&!/\/\s*$/.test(m)&&z.push({element:A,tag:B,svg:Z})}return w}document.documentElement.lang="ja";(()=>{"use strict";let l=document.getElementById("root"),Q=(e,t,o)=>Math.max(t,Math.min(o,e)),w=(e,t)=>e+Math.random()*(t-e),ee=e=>e[Math.floor(Math.random()*e.length)],z=e=>e[e.length-1],ce=e=>{for(let t=e.length-1;t>0;t--){let o=Math.floor(Math.random()*(t+1));[e[t],e[o]]=[e[o],e[t]]}return e},x=[],F=[],C=!0,m=!1,u;function p(e,t,o,a){e.addEventListener(t,o,a),x.push(()=>e.removeEventListener(t,o,a))}function B(e,t,o="#faf8f1"){let a=document.createElement("style");a.textContent="@font-face{font-family:Playful;src:url('./assets/playful.woff2')}*{box-sizing:border-box}html,body,#root{width:100%;height:100%;margin:0;overflow:hidden}body{font-family:Arial,sans-serif;color:#24252a;-webkit-tap-highlight-color:transparent}button{font:inherit;border:0;cursor:pointer;touch-action:manipulation;min-height:42px;color:inherit}button:disabled{opacity:.4;cursor:default}button:focus-visible{outline:3px solid #5ca1d5;outline-offset:4px}.fit{position:absolute;width:390px;height:598px;transform-origin:0 0;overflow:hidden}canvas.stage{display:block;width:390px;height:598px;touch-action:none}.hud{position:absolute;left:30px;right:30px;top:28px;display:flex;justify-content:space-between;align-items:center;z-index:6;font-size:28px;font-weight:700;pointer-events:none}.hud.center{justify-content:center}.guide{position:absolute;z-index:9;top:185px;left:30px;right:30px;text-align:center;font-size:18px;font-weight:700;line-height:1.4;pointer-events:none;animation:breathe 2.2s ease-in-out infinite;transition:opacity .22s}.guide.gone{opacity:0;visibility:hidden}.pill{padding:11px 22px;background:#26262a;color:#fff;border-radius:26px;font-size:15px;font-weight:700}.quiet{background:transparent;color:inherit;border:1px solid #24252a40}.bottom{position:absolute;left:30px;right:30px;bottom:32px;display:flex;gap:10px;justify-content:center;align-items:center;z-index:8}.capability{font-size:13px;padding:9px 17px;border:1px solid #25252a25;border-radius:24px;background:#ffffffcf;min-height:40px}.status{position:absolute;left:30px;right:30px;bottom:82px;z-index:8;text-align:center;font-size:12px;color:#777;pointer-events:none}.modal{position:absolute;inset:0;z-index:30;background:#22242c33;display:grid;place-items:center;padding:30px}.modal[hidden]{display:none}.result{width:100%;max-width:320px;border-radius:22px;padding:32px 22px;background:#fffcf3;text-align:center;box-shadow:0 12px 50px #0002}.result h2{font-size:24px;line-height:1.2;margin:0 0 13px}.result .value{font-size:48px;font-weight:800;margin:12px 0}.result p{font-size:15px;line-height:1.5}.result button{margin-top:14px}.smallcaps{font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase}.flash{position:absolute;inset:0;z-index:25;background:white;pointer-events:none;opacity:0}.flash.fire{animation:flash .35s ease-out}@keyframes flash{from{opacity:.95}to{opacity:0}}@keyframes breathe{50%{opacity:.66;transform:scale(.975)}}@media(prefers-reduced-motion:reduce){.guide{animation:none}}"+e,document.head.append(a),l.style.background=o,we(l,'<div class="fit">'+t+"</div>");let n=l.querySelector(".fit");function i(){let s=l.getBoundingClientRect(),r=Math.min(s.width/390,s.height/598);n.style.transform=`translate(${(s.width-390*r)/2}px,${(s.height-598*r)/2}px) scale(${r})`,l.dataset.layout=`${Math.round(s.width)}x${Math.round(s.height)}`}i(),p(window,"resize",i)}function c(e){return l.querySelector(e)}function Z(){var e;(e=c(".guide"))==null||e.classList.add("gone")}function A(e){l.dataset.phase=e}function D(){N(),Z()}function N(){try{u||(u=new(window.AudioContext||window.webkitAudioContext)),u.state==="suspended"&&u.resume().catch(()=>{})}catch{}}function S(e=450,t=.08,o=.18,a="sine",n=0){if(!(!u||!C))try{let i=u.createOscillator(),s=u.createGain(),r=u.currentTime;i.type=a,i.frequency.setValueAtTime(e,r),n&&i.frequency.exponentialRampToValueAtTime(Math.max(30,n),r+t),s.gain.setValueAtTime(.001,r),s.gain.exponentialRampToValueAtTime(o,r+.006),s.gain.exponentialRampToValueAtTime(.001,r+t),i.connect(s),s.connect(u.destination),i.start(r),i.stop(r+t+.02),i.onended=()=>{i.disconnect(),s.disconnect()}}catch{}}function g(){S(523,.12,.18),setTimeout(()=>S(784,.17,.16),100)}function V(){S(180,.22,.18,"triangle",65)}function ye(e){let t=0;function o(a){if(m)return;let n=Math.min(.035,(a-(t||a))/1e3);t=a,document.hidden||e(C?n:0,a/1e3),requestAnimationFrame(o)}requestAnimationFrame(o)}function Oe(){let e=c("canvas.stage"),t=e.getContext("2d"),o=Math.min(2,window.devicePixelRatio||1);return e.width=390*o,e.height=598*o,t.scale(o,o),{canvas:e,ctx:t}}function De(e,t=c("canvas.stage")){let o=t.getBoundingClientRect();return{x:(e.clientX-o.left)*390/o.width,y:(e.clientY-o.top)*598/o.height}}function ve(e,t,o,a,n,i){i=Math.min(Math.abs(a)/2,Math.abs(n)/2,i),e.moveTo(t+i,o),e.lineTo(t+a-i,o),e.quadraticCurveTo(t+a,o,t+a,o+i),e.lineTo(t+a,o+n-i),e.quadraticCurveTo(t+a,o+n,t+a-i,o+n),e.lineTo(t+i,o+n),e.quadraticCurveTo(t,o+n,t,o+n-i),e.lineTo(t,o+i),e.quadraticCurveTo(t,o,t+i,o),e.closePath()}function R(e,t,o,a,n,i,s,r){e.beginPath(),ve(e,t,o,a,n,i),s&&(e.fillStyle=s,e.fill()),r&&(e.strokeStyle=r,e.stroke())}function Ve(e,t,o,a,n,i){e.beginPath(),e.arc(t,o,Math.max(.01,a),0,Math.PI*2),n&&(e.fillStyle=n,e.fill()),i&&(e.strokeStyle=i,e.stroke())}function xe(e,t,o,a,n,i,s=2){e.beginPath(),e.moveTo(t,o),e.lineTo(a,n),e.strokeStyle=i,e.lineWidth=s,e.stroke()}function Fe(e,t,o,a,n=18,i="#25252a",s="UIBody",r="center"){e.font=`700 ${n}px ${s}`,e.fillStyle=i,e.textAlign=r,e.textBaseline="middle",e.fillText(t,o,a)}let fe=[];function te(e){let t=e.split("/").pop().replace(/\.[^.]+$/,"").replace(/[^a-zA-Z0-9]/g,"_").toUpperCase();return String(pe(t,e))}function ne(e){let t=new Image;return t.onerror=()=>{l.dataset.assetIssue="image"},t.src=te(e),fe.push({im:t,path:e}),t}function Ce(e,t,o,a,n,i){if(!t||!t.width)return;let s=t.videoWidth||t.width,r=t.videoHeight||t.height;if(!s||!r)return;let b=Math.max(n/s,i/r);e.save(),e.beginPath(),e.rect(o,a,n,i),e.clip(),e.drawImage(t,o+(n-s*b)/2,a+(i-r*b)/2,s*b,r*b),e.restore()}function Ge(e,t,o,a,n){e.save(),e.beginPath(),e.arc(o,a,n,0,Math.PI*2),e.clip(),Ce(e,t,o-n,a-n,n*2,n*2),e.restore()}function ke(e,t,o,a){let n=c(".modal");if(!n)return;n.hidden=!1,n.querySelector("h2").textContent=e,n.querySelector(".value").textContent=t,n.querySelector("p").textContent=o;let i=n.querySelector("button");i.onclick=()=>{n.hidden=!0,D(),a()},A("result")}function Me(e="\u3082\u3046\u4E00\u5EA6\u904A\u3076"){return`<div class="modal" hidden><section class="result"><h2></h2><div class="value"></div><p></p><button class="pill">${e}</button></section></div>`}function _e(){let e=c(".flash");e&&(e.classList.remove("fire"),e.offsetWidth,e.classList.add("fire"))}let oe=[];function ue(e){C=e,e||u==null||u.suspend().catch(()=>{});for(let t of oe)t(e)}p(window,"message",e=>{var t;e.source===parent&&((t=e.data)==null?void 0:t.type)==="playable-active"&&ue(e.data.active===!0)}),p(document,"visibilitychange",()=>{ue(!document.hidden)}),p(window,"pagehide",()=>{m=!0,x.splice(0).forEach(e=>e()),F.splice(0).forEach(e=>e()),u==null||u.close().catch(()=>{})});let de={};function pe(e,t){return de[e]??t}async function Ue(e=()=>{}){let t=new AbortController,o=setTimeout(()=>t.abort(),1600);try{let a=await fetch("./game.config.json",{signal:t.signal});if(!a.ok)throw Error("\u8A2D\u5B9A\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093");let n=await a.json();for(let i of["texts","tweaks","images"])for(let s of n[i]||[])de[s.id]=i==="images"?s.path:s.value;for(let i of fe){let s=te(i.path);i.im.getAttribute("src")!==s&&(i.im.src=s)}for(let i of l.querySelectorAll('img[src^="./assets/"]'))i.src=te(i.getAttribute("src"));e(),l.dataset.config="loaded"}catch{l.dataset.config="defaults"}finally{clearTimeout(o)}}let f=null,h=null,T=null,J=null,H=!1,G=!1,k="",he=()=>{};function E(){f==null||f.getTracks().forEach(e=>e.stop()),f=null,h==null||h.close().catch(()=>{}),h=T=J=null,H=!1}async function ge(){var e;if(!H){H=!0;try{if(!((e=navigator.mediaDevices)!=null&&e.getUserMedia))throw Error("\u30DE\u30A4\u30AF\u3092\u5229\u7528\u3067\u304D\u307E\u305B\u3093");if(f=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:!0,noiseSuppression:!0,autoGainControl:!1}}),m||!C||k==="hold"){E();return}h=new(window.AudioContext||window.webkitAudioContext),await h.resume();let t=h.createMediaStreamSource(f);T=h.createAnalyser(),T.fftSize=1024,t.connect(T),J=new Float32Array(T.fftSize),c(".mic-enable").textContent="\u30DE\u30A4\u30AF\u4F7F\u7528\u4E2D",c(".mic-status").textContent="\u97F3\u58F0\u5165\u529B\u4E2D\u30FB\u9577\u62BC\u3057\u3067\u3082\u904A\u3079\u307E\u3059",l.dataset.microphone="enabled"}catch{H=!1,c(".mic-enable").textContent="\u30DE\u30A4\u30AF\u3092\u30AA\u30F3",c(".mic-status").textContent="\u30DE\u30A4\u30AF\u3092\u4F7F\u3048\u307E\u305B\u3093\u30FB\u9577\u62BC\u3057\u3067\u904A\u3079\u307E\u3059",l.dataset.microphone="unavailable"}}}function ze(){if(G)return .9;if(!T||!C)return 0;T.getFloatTimeDomainData(J);let e=0;for(let t of J)e+=t*t;return Q((Math.sqrt(e/J.length)-.012)*14,0,1)}function Ae(){p(c(".mic-enable"),"click",()=>{N(),ge()});let e=c(".voice-hold");p(e,"pointerdown",t=>{t.preventDefault(),D(),ie("hold"),G=!0,e.setPointerCapture(t.pointerId)});for(let t of["pointerup","pointercancel","lostpointercapture"])p(e,t,()=>G=!1);p(window,"keydown",t=>{t.code==="Space"&&!t.repeat&&(t.preventDefault(),D(),ie("hold"),G=!0)}),p(window,"keyup",t=>{t.code==="Space"&&(G=!1)}),oe.push(t=>{if(t){if(h==null||h.resume().catch(()=>{}),f)for(let o of f.getTracks())o.enabled=!0}else if(G=!1,h==null||h.suspend().catch(()=>{}),f)for(let o of f.getTracks())o.enabled=!1}),F.push(E),Te()}function Se(e="\u9577\u62BC\u3057\u3067\u904A\u3076"){return`<div class="status mic-status" hidden></div><div class="bottom"><button class="capability mic-enable">\u30DE\u30A4\u30AF\u3092\u30AA\u30F3</button><button class="capability voice-hold">${e}</button></div>`}function ie(e){k=e,e==="hold"&&(f||H)&&E(),he()}function Te(){let e=c(".mic-enable"),t=c(".voice-hold"),o=e.parentElement,a=c(".mic-status"),n=!0,i=document.createElement("style");i.textContent="#root .bottom.voice-mode-selected{display:flex!important;justify-content:center!important;align-items:center!important}#root .bottom.voice-mode-selected>.capability{flex:0 1 auto!important;width:auto!important;min-width:150px;max-width:260px}#root .bottom>.capability[hidden]{display:none!important}",document.head.append(i);function s(){m||(e.hidden=k==="hold",t.hidden=k==="voice",o.classList.toggle("voice-mode-selected",!!k),l.dataset.voiceControl=k||"choice",k==="hold"&&(a.textContent="",a.hidden=!0))}he=s,p(e,"click",()=>ie("voice"),{capture:!0});let r=new MutationObserver(()=>{let b=l.dataset.microphone;k==="voice"&&["unavailable","error","off"].includes(b)&&(k=""),k==="hold"&&f&&E(),s()});r.observe(l,{attributes:!0,attributeFilter:["data-microphone"]}),F.push(()=>r.disconnect()),s()}function Ie(){let e=c(".mic-enable"),t=c(".mic-status"),o=new URLSearchParams(location.search).get("lang")||document.documentElement.lang||"en",n=!0?{idle:"\u30DE\u30A4\u30AF\u3092\u30AA\u30F3",requesting:"\u63A5\u7D9A\u4E2D\u2026",active:"\u30DE\u30A4\u30AF\u4F7F\u7528\u4E2D",paused:"\u30DE\u30A4\u30AF\u4E00\u6642\u505C\u6B62\u4E2D",start:"\u30DE\u30A4\u30AF\u3092\u30AA\u30F3",stop:"\u30DE\u30A4\u30AF\u3092\u30AA\u30D5",listening:"",fallback:"",unavailable:"\u5229\u7528\u3067\u304D\u307E\u305B\u3093\u30FB\u30DC\u30BF\u30F3\u3067\u904A\u3079\u307E\u3059"}:{idle:"\u30DE\u30A4\u30AF\u3092\u30AA\u30F3",requesting:"\u63A5\u7D9A\u4E2D\u2026",active:"\u30DE\u30A4\u30AF\u4F7F\u7528\u4E2D",paused:"\u30DE\u30A4\u30AF\u4E00\u6642\u505C\u6B62\u4E2D",start:"\u30DE\u30A4\u30AF\u3092\u30AA\u30F3",stop:"\u30DE\u30A4\u30AF\u3092\u30AA\u30D5",listening:"",fallback:"",unavailable:"\u30DE\u30A4\u30AF\u3092\u4F7F\u3048\u307E\u305B\u3093\u30FB\u9577\u62BC\u3057\u3067\u904A\u3079\u307E\u3059"},i=document.createElement("style");i.textContent=".bottom .capability.mic-enable{display:flex;align-items:center;justify-content:center;gap:7px;min-width:0;flex:1 1 174px}.mic-enable .mic-icon{width:18px;height:18px;flex:none}.mic-enable .mic-record-dot{width:10px;height:10px;flex:none;background:currentColor;border-radius:50%}.bottom .capability.mic-enable.is-listening{background:#d94646;border-color:#d94646;color:#fff;box-shadow:0 2px 8px #bd333326}.mic-enable .mic-button-label{white-space:nowrap}",document.head.append(i);let s=!1,r=!1,b="",M=null,j=null;function K(){var W;let v=((W=f==null?void 0:f.getAudioTracks)==null?void 0:W.call(f))||[];return C&&!!T&&(h==null?void 0:h.state)==="running"&&v.some(P=>P.readyState==="live"&&P.enabled&&!P.muted)}function U(){var be;if(m)return;let v=K(),W=!!((be=f==null?void 0:f.getAudioTracks)!=null&&be.call(f).some(le=>le.readyState==="live")),P=s?"requesting":v?"active":W?"paused":r?"unavailable":"idle";if(e.disabled=s,e.setAttribute("aria-pressed",String(v)),e.classList.toggle("is-listening",v),e.setAttribute("aria-label",W?n.stop:n.start),e.dataset.micState=P,l.dataset.microphone=v?"enabled":P==="idle"?"off":P,P!==b){let le=v?'<span class="mic-record-dot" aria-hidden="true"></span>':'<svg class="mic-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="8" y="3" width="8" height="12" rx="4"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/></svg>',Le=s?n.requesting:v?n.active:W?n.paused:n.idle;we(e,le+'<span class="mic-button-label">'+Le+"</span>"),t.textContent=v?n.listening:r?n.unavailable:n.fallback,b=P}}function re(){if(f&&M!==f){M=f;for(let v of f.getAudioTracks())p(v,"ended",()=>{E(),r=!1,U()}),p(v,"mute",U),p(v,"unmute",U)}h&&j!==h&&(j=h,p(h,"statechange",U))}p(e,"click",async v=>{if(v.preventDefault(),v.stopImmediatePropagation(),!(s||m)){if(f){E(),r=!1,U();return}if(N(),r=!1,s=!0,U(),await ge(),s=!1,m||!C){E(),U();return}(!f||!h||!T)&&(E(),r=!0),re(),b="",U()}},{capture:!0}),oe.push(()=>{Promise.resolve().then(()=>{re(),U()})}),re(),U()}function Pe(){let e=c("canvas.stage"),t=e.getContext("2d"),o=c(".fit"),a={left:0,top:0,right:390,bottom:598};l.style.position="relative",l.style.isolation="isolate",l.prepend(e),o.style.background="transparent",o.style.zIndex="1",Object.assign(e.style,{position:"absolute",inset:"0",width:"100%",height:"100%",zIndex:"0",pointerEvents:"none"});function n(){let i=l.getBoundingClientRect();if(!i.width||!i.height)return;let s=Math.min(2,window.devicePixelRatio||1),r=Math.min(i.width/390,i.height/598),b=(i.width-390*r)/2,M=(i.height-598*r)/2,j=Math.round(i.width*s),K=Math.round(i.height*s);(e.width!==j||e.height!==K)&&(e.width=j,e.height=K),t.setTransform(s*r,0,0,s*r,s*b,s*M),Object.assign(a,{left:-b/r,top:-M/r,right:(i.width-b)/r,bottom:(i.height-M)/r}),o.style.transform=`translate(${b}px,${M}px) scale(${r})`}if(n(),p(window,"resize",n),typeof ResizeObserver<"u"){let i=new ResizeObserver(n);i.observe(l),F.push(()=>i.disconnect())}return{canvas:e,ctx:t,bounds:a}}function Ee(e){let t=c(e==="camera"?".cam-status":".mic-status");if(!t)return;let o=!0;t.setAttribute("role","status"),t.setAttribute("aria-live","polite");function a(){var M;let r="";if(e==="camera")["requesting","unavailable"].includes(l.dataset.camera)&&(r=t.textContent);else{let j=((M=c(".mic-enable"))==null?void 0:M.dataset.micState)||l.dataset.microphone;j==="requesting"?r="\u30DE\u30A4\u30AF\u3078\u306E\u30A2\u30AF\u30BB\u30B9\u3092\u8A31\u53EF":["unavailable","error"].includes(j)&&(r="\u30DE\u30A4\u30AF\u3092\u5229\u7528\u3067\u304D\u307E\u305B\u3093")}t.textContent!==r&&(t.textContent=r);let b=!r.trim();t.hidden!==b&&(t.hidden=b)}let n=new MutationObserver(a);n.observe(t,{childList:!0,characterData:!0,subtree:!0});let i=new MutationObserver(a);i.observe(l,{attributes:!0,attributeFilter:[e==="camera"?"data-camera":"data-microphone"]});let s=c(".mic-enable");s&&i.observe(s,{attributes:!0,attributeFilter:["data-mic-state"]}),a(),F.push(()=>{n.disconnect(),i.disconnect()})}B(".fit{background:#e9e2c8}.guide{top:106px;font:17px Playful,Arial;color:#565c3d}.hud{font-size:17px;color:#5e5a3d;font-family:Playful,Arial}.capability{border-color:#8f733c55;background:#fff6da}.mic-status{color:#72583f}.result{background:#fff3d5}.result h2{font-family:Playful,Arial}.pill{background:#847443}",`<canvas class="stage" aria-label="\u7A7A\u624B\u306E\u30BF\u30A4\u30DF\u30F3\u30B0\u30C1\u30E3\u30EC\u30F3\u30B8"></canvas><div class="hud center"><span class="round-label">\u677F1\u679A</span></div><div class="guide">\u30BF\u30A4\u30DF\u30F3\u30B0\u3088\u304F\u58F0\u3092\u51FA\u305D\u3046</div>${Se("\u9577\u62BC\u3057\u3067\u58F0\u3092\u51FA\u3059")}${Me()}`,"#e9e2c8"),Ee("microphone");let{ctx:d,bounds:y}=Pe(),qe=ne("./assets/karate-ready.webp"),je=ne("./assets/karate-chop.webp"),$=ne("./assets/dojo-interior-v1.webp");function Be(){if(d.fillStyle="#e9e2c8",d.fillRect(y.left,y.top,y.right-y.left,y.bottom-y.top),!$.width){d.fillStyle="#d0a367",d.fillRect(y.left,435,y.right-y.left,Math.max(0,y.bottom-435));return}let e=$.height*.755,t=Math.max((y.right-y.left)/$.width,(435-y.top)/e,(y.bottom-435)/($.height-e)),o=$.width*t,a=$.height*t;d.drawImage($,(y.left+y.right-o)/2,435-e*t,o,a)}let I=1,ae=0,L=0,se=0,O="ready",q=0,X=!0,Y=0,_=[];function me(){I=1,ae=0,L=0,se=0,O="ready",q=0,X=!0,_=[],Y=0,c(".round-label").textContent="\u677F1\u679A",A("ready")}function Re(){if(!u)return;let e=u.createBufferSource(),t=u.createGain(),o=u.createBuffer(1,u.sampleRate*.13,u.sampleRate),a=o.getChannelData(0);for(let n=0;n<a.length;n++)a[n]=(Math.random()*2-1)*Math.exp(-n/a.length*15);e.buffer=o,t.gain.value=.28,e.connect(t),t.connect(u.destination),e.start(),e.onended=()=>{e.disconnect(),t.disconnect()}}function $e(){if(!X||O==="result"||q>0)return;D(),X=!1,Y=.43,O="playing";let e=Math.min(.92,.69+I*.025);if(L>=e){Re(),ae+=I,q=1.05;for(let t=0;t<I*5;t++)_.push({x:275,y:360-I*8,vx:w(-160,160),vy:w(-180,-70),r:w(0,6)});A("hit")}else q=.8,O="failed",V(),A("miss")}Ae(),Ie(),me(),ye(e=>{let t=ze();se+=e,L=(Math.sin(se*(2.4+I*.13))+1)/2,t<.1&&(X=!0),t>.3&&X&&$e(),Y=Math.max(0,Y-e),q>0&&(q-=e,q<=0&&(O==="failed"?(O="result",ke("\u30BF\u30A4\u30DF\u30F3\u30B0\u3092\u5408\u308F\u305B\u3088\u3046",ae,"\u5272\u3063\u305F\u677F",me)):(I++,c(".round-label").textContent=I+" tavole",A("playing"))));for(let n of _)n.x+=n.vx*e,n.y+=n.vy*e,n.vy+=600*e,n.r+=e*3;_=_.filter(n=>n.y<560),Be(),R(d,48,160,294,17,8,"#acb98c","#786b43");let o=d.createLinearGradient(48,0,342,0);o.addColorStop(0,"#b7d59d"),o.addColorStop(.8,"#e8ce84"),o.addColorStop(1,"#dd8a54"),R(d,50,162,290*L,13,6,o),d.fillStyle="#5e5534",d.beginPath(),d.moveTo(48+L*294,151),d.lineTo(43+L*294,144),d.lineTo(53+L*294,144),d.fill(),Fe(d,"\u4ECA",329,195,12,"#8b6a38"),R(d,235,375,12,90,2,"#6b4b2f","#44311e"),R(d,321,375,12,90,2,"#6b4b2f","#44311e"),R(d,222,367,124,14,2,"#b27b46","#765533");for(let n=0;n<I&&n<12;n++)q>0&&O!=="failed"||(R(d,223,359-n*7,124,6,1,"#e1b37a","#946637"),xe(d,232,361-n*7,333,361-n*7,"#f6d7a155",1));let a=Y>0?je:qe;a.width&&d.drawImage(a,22,258,218,218);for(let n of _)d.save(),d.translate(n.x,n.y),d.rotate(n.r),R(d,-12,-3,24,6,1,"#d6a56d","#916332"),d.restore()}),Ue(()=>{c(".guide")&&(c(".guide").textContent=String(pe("GUIDE","\u30BF\u30A4\u30DF\u30F3\u30B0\u3088\u304F\u58F0\u3092\u51FA\u305D\u3046")))})})();(()=>{let l=document.createElement("style");l.dataset.batch3Ui="20261116",l.textContent=`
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
.hud{font-family:Playful,UIBody,sans-serif;font-size:28px}.guide{font-size:18px;top:100px}.mic-status{color:#5c402a}`,document.head.append(l)})();})();
