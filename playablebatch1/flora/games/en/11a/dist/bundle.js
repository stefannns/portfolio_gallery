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

(()=>{function H(u){let O={amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0",times:"\xD7",ndash:"\u2013",mdash:"\u2014",hellip:"\u2026",copy:"\xA9",reg:"\xAE",bull:"\u2022",middot:"\xB7",rarr:"\u2192",larr:"\u2190",uarr:"\u2191",darr:"\u2193",hearts:"\u2665",star:"\u2606",check:"\u2713"};return String(u).replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]+);/gi,(h,A)=>{var C;if(A[0]==="#"){let m=((C=A[1])==null?void 0:C.toLowerCase())==="x"?parseInt(A.slice(2),16):parseInt(A.slice(1),10);return m>0&&m<=1114111?String.fromCodePoint(m):"\uFFFD"}return O[A]??h})}function ge(u,O){let h=String(O??""),A=u.ownerDocument||document,C="http://www.w3.org/1999/xhtml",m="http://www.w3.org/2000/svg",w="http://www.w3.org/1998/Math/MathML",g=[u],v=new Set(["area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"]),e=0,i=k=>{k&&g[g.length-1].appendChild(A.createTextNode(H(k)))};for(;e<h.length;){let k=h.indexOf("<",e);if(k<0){i(h.slice(e));break}if(i(h.slice(e,k)),h.startsWith("<!--",k)){let o=h.indexOf("-->",k+4);e=o<0?h.length:o+3;continue}let I=k+1,p="";for(;I<h.length;I++){let o=h[I];if(p)o===p&&(p="");else if(o==='"'||o==="'")p=o;else if(o===">")break}if(I>=h.length){i(h.slice(k));break}let M=h.slice(k+1,I);if(e=I+1,/^\s*[!?]/.test(M))continue;let P=M.match(/^\s*\/\s*([\w:-]+)/);if(P){let o=P[1].toLowerCase();for(let d=g.length-1;d>0;d--)if(g[d].localName.toLowerCase()===o){g.length=d;break}continue}let S=M.match(/^\s*([A-Za-z][\w:-]*)/);if(!S){i(h.slice(k,I+1));continue}let t=S[1],n=t.toLowerCase(),c=g[g.length-1],y=c.namespaceURI||C;c.localName==="foreignObject"&&(y=C),n==="svg"?y=m:n==="math"&&(y=w);let l=y===C?A.createElement(n):A.createElementNS(y,t),s=M.slice(S[0].length).replace(/\/\s*$/,""),f=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,x;for(;x=f.exec(s);){let o=x[1],d=H(x[2]??x[3]??x[4]??"");o.startsWith("xlink:")?l.setAttributeNS("http://www.w3.org/1999/xlink",o,d):l.setAttribute(o,d)}if(c.appendChild(l),n==="style"||n==="script"||n==="textarea"){let o=h.toLowerCase().indexOf("</"+n,e);if(o>=0){l.textContent=n==="textarea"?H(h.slice(e,o)):h.slice(e,o);let d=h.indexOf(">",o);e=d<0?h.length:d+1;continue}}!v.has(n)&&!/\/\s*$/.test(M)&&g.push(l)}return u}function V(u,O){return u.replaceChildren(),ge(u,O),O}var fe={AUTO_ADVANCE_MS:1450,REPLAY_FONT_SIZE:20,GAME_TITLE:"Who\u2019s in the Portrait?",PLAY_AGAIN:"Play Again",TRY_AGAIN:"Try Again",PORTRAITS:"./assets/portraits.webp",PORTRAITS_A:"./assets/portraits-extra-a.jpg",PORTRAITS_B:"./assets/portraits-extra-b.jpg",TEAPOT_PORTRAIT:"./assets/teapot-fan-distinct.jpg",CLUE_DIVIDER:"./assets/clue-divider.svg"},he=`html,body{margin:0;width:100%;height:100%;background:#faf7ed}#stage{visibility:hidden}html[data-scene-ready="true"] #stage{visibility:visible}#scene-loading{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:30px;text-align:center;color:#5d5548;font:700 18px/25px "Portrait Hand",cursive}#scene-loading[hidden]{display:none}#load-retry{width:min(260px,100%);height:44px}#scene-loading p{margin:0}
@font-face{font-family:"Portrait Hand";src:url("./assets/fonts/amatic_sc/AmaticSC-Bold.ttf") format("truetype");font-style:normal;font-weight:700;font-display:swap}
:root{color-scheme:light;--paper:#faf7ed;--ink:#292b27;--accent:#5d5548;--red:#ad4f3b;--muted:#6c6c61;--stage-scale:1}
*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden;background:var(--paper)}body{color:var(--ink);font-family:'Portrait Hand','Kaiti SC',STKaiti,cursive;font-weight:700;font-synthesis:none;-webkit-tap-highlight-color:transparent;background-image:radial-gradient(#796e4920 .55px,transparent .65px);background-size:5px 5px}body::before{content:'';position:fixed;inset:0;pointer-events:none;opacity:.35;background:linear-gradient(95deg,#e4d6b311,transparent 35%,#fff8)}button{font:inherit;color:inherit;touch-action:manipulation;cursor:pointer}button:focus-visible{outline:3px solid var(--accent);outline-offset:3px}button:disabled{cursor:default}[hidden]{display:none!important}#stage{position:absolute;left:50%;top:50%;width:390px;height:598px;transform:translate(-50%,-50%) scale(var(--stage-scale));transform-origin:center}header{position:absolute;left:30px;right:30px;top:30px;text-align:center}h1{font-size:24px;line-height:29px;letter-spacing:.5px;font-weight:700;margin:0}#subtitle{font-size:14px;font-style:normal;line-height:20px;margin:4px 0 0;color:var(--muted)}#progress{display:flex;justify-content:center;gap:7px;margin-top:10px;height:10px}.progress-dot{width:7px;height:7px;border:1px solid var(--ink);border-radius:50%}.progress-dot.current{background:#c5a85c}.progress-dot.done{background:var(--accent);border-color:var(--accent)}
.gallery{position:absolute;top:88px;left:30px;width:330px;display:grid;grid-template-columns:repeat(3,1fr);gap:25px 6px}.portrait{position:relative;border:0;background:transparent;padding:0 4px 2px;min-width:0;display:flex;align-items:center;flex-direction:column;transition:transform .18s ease,opacity .2s ease;isolation:auto}.portrait:disabled{opacity:1}.portrait-art{display:block;flex:none;width:93px;height:124px;background-image:var(--portrait-atlas);background-size:426.66667% 213.33333%;background-position:var(--px) var(--py);mix-blend-mode:multiply}.portrait::after{position:absolute;content:'';inset:-2px 1px -1px;border:1.5px solid transparent;border-radius:48% 49% 3px 3px/5px 6px 4px 5px;z-index:0}.portrait[aria-pressed=true]::after{border-color:var(--accent);background:#e6ddc245}.portrait[aria-pressed=true]{transform:translateY(-2px)}.portrait .check{position:absolute;right:4px;bottom:-1px;width:20px;height:20px;background:#e5d7b1;border:1px solid var(--ink);border-radius:50%;color:var(--ink);font:14px/18px Georgia;opacity:0;transform:scale(.2);transition:all .2s}.portrait.correct .check{opacity:1;transform:scale(1)}.portrait.wrong{animation:shake .35s}.portrait.wrong::after{border-color:var(--red)}.gallery.solved .portrait:not(.correct){opacity:.43}.gallery.solved .portrait.correct{transform:translateY(-3px) rotate(-2deg)}
#lower{position:absolute;left:30px;right:30px;top:391px;height:157px}#intro{text-align:center;height:100%}#intro p{font-size:18px;line-height:25px;margin:14px 0 24px}.primary{height:44px;width:100%;border:1.5px solid var(--ink);border-radius:45% 46% 42% 44%/5px 6px 5px 6px;background:#e9e4d7;color:var(--ink);font-size:17px;line-height:22px;letter-spacing:.2px;box-shadow:2px 3px 0 #514a3c20;transition:transform .15s,background .15s}.primary:hover:not(:disabled){background:#ddd5c4}.primary:active:not(:disabled){transform:translateY(2px);box-shadow:0 1px 0 #514a3c20}.primary:disabled{background:#eeeae0;color:#8a8579;border-color:#b8b1a5;box-shadow:none}#playing{height:100%;position:relative}#clues{position:relative;padding:9px 3px 0;display:grid;gap:2px}.clue{font-size:18px;line-height:22px;margin:0;display:flex;gap:10px;align-items:center}.clue-mark{display:inline-block;flex-shrink:0;width:5px;height:5px;border-radius:50%;border:1px solid #827969}.clue.matched{color:var(--accent)}.clue.matched .clue-mark{background:var(--accent);border-color:var(--accent)}#feedback{font-size:13px;line-height:18px;text-align:center;margin:5px 0 0;color:var(--red);min-height:18px}#feedback.good{color:var(--accent)}#confirm{position:absolute;bottom:0;left:0}.is-playing #subtitle{display:none}.is-playing .gallery{top:88px}.is-intro .portrait{animation:none}.is-intro .portrait:nth-child(even){animation-direction:reverse}.is-intro .portrait:after{display:none}.is-paused *{animation-play-state:paused!important}html[data-hosted=true] #start{visibility:hidden}html[data-hosted=true] #intro p{margin-top:22px}
#result{position:absolute;inset:80px 30px 50px;text-align:center}.result-art{position:absolute;left:50%;top:32px;transform:translateX(-50%) rotate(-3deg);width:180px;height:240px;background:var(--portrait-atlas);background-size:426.66667% 213.33333%;background-position:92% 96.5%;mix-blend-mode:multiply}#result h2{font-weight:700;font-size:28px;line-height:34px;margin:297px 0 9px}#result p{font-size:18px;line-height:24px;margin:0}#replay{position:absolute;bottom:0;left:0;font-size:var(--replay-font-size,20px);line-height:26px}.is-result #subtitle{display:none}.is-result header h1{font-size:24px}.is-result #gallery,.is-result #lower,.is-result #progress{display:none!important}
.result-art{clip-path:ellipse(49% 49% at 50% 50%)}body{padding-top:env(safe-area-inset-top);padding-right:env(safe-area-inset-right);padding-bottom:env(safe-area-inset-bottom);padding-left:env(safe-area-inset-left)}
@keyframes portrait-float{0%,100%{transform:translate3d(-.65px,2.4px,0) rotate(-.6deg)}50%{transform:translate3d(.65px,-2.4px,0) rotate(.6deg)}}@keyframes shake{0%,100%{transform:translateX(0)}25%{transform:translateX(-4px)}75%{transform:translateX(4px)}}@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}

.portrait-art{position:relative;z-index:1}.portrait .check{z-index:2}

/* Six portraits in every level; difficulty comes from the clues. */
#feedback.good{position:absolute;left:0;right:0;bottom:9px;margin:0;font-size:24px;line-height:29px;color:var(--ink)}
#celebration{position:absolute;left:0;bottom:0;width:330px;height:90px;pointer-events:none;overflow:visible}
#celebration:not([hidden]) .popper{transform-origin:118px 70px;animation:paper-pop .65s ease-out both}
#celebration:not([hidden]) .confetti{transform-box:fill-box;transform-origin:center;animation:paper-spark 1.35s cubic-bezier(.16,.64,.32,1) both}
@keyframes paper-pop{0%{transform:rotate(-16deg) scale(.6);opacity:0}24%{transform:rotate(5deg) scale(1.06);opacity:1}55%,100%{transform:none;opacity:1}}
@keyframes paper-spark{0%{opacity:0;transform:translate(calc(var(--dx)*-.5),18px) rotate(0deg) scale(.6)}16%{opacity:1}70%{opacity:1}100%{opacity:0;transform:translate(var(--dx),var(--dy)) rotate(var(--turn)) scale(.85)}}
@media(prefers-reduced-motion:reduce){#celebration .popper,#celebration .confetti{animation:none!important;opacity:1}}

#clues::before{content:"";position:absolute;left:0;right:0;top:-3px;height:9px;background:var(--clue-divider) center/100% 100% no-repeat;pointer-events:none}

/* R14: one paper-confetti burst around the portrait; never over text/face. */
#result-party{position:absolute;top:0;left:0;width:330px;height:290px;pointer-events:none;overflow:visible}
#result-party:not([hidden]) .result-popper{transform-origin:44px 254px;animation:paper-pop .65s ease-out both}
#result-party:not([hidden]) .result-spark{transform-box:fill-box;transform-origin:center;animation:result-spray 1.45s cubic-bezier(.16,.64,.32,1) both;animation-delay:var(--delay)}
@keyframes result-spray{0%{opacity:0;transform:translate(calc(var(--dx)*-1),22px) rotate(calc(var(--turn)*-1)) scale(.35)}18%{opacity:1}68%{transform:translate(var(--dx),var(--dy)) rotate(var(--turn)) scale(1.05)}100%{opacity:.92;transform:none}}
#feedback:not(.good){font-size:14px;line-height:18px;color:var(--muted)}
#feedback.warning{color:var(--red)}
#result[data-outcome=failed] h2{color:#9c594a}
#result-copy{max-width:310px;margin:0 auto}
@media(prefers-reduced-motion:reduce){#result-party .result-popper,#result-party .result-spark{animation:none!important;opacity:1}}

/* No idle counter row: confirmation follows the clues, feedback takes space only when shown. */
#feedback:empty{display:none}
#confirm{position:static;display:block;margin-top:10px}
#feedback:empty ~ #confirm{margin-top:20px}
`,me=`<section id="scene-loading" role="status" aria-live="polite">
<p id="load-label">Opening the gallery\u2026</p>
<button type="button" id="load-retry" class="primary" hidden>Try Again</button>
</section>
<main id="stage" aria-label="Who\u2019s in the Portrait?">
<header>
<h1>Who\u2019s in the Portrait?</h1>
<div id="progress" aria-label="Game progress" hidden>
</div>
</header>
<section id="gallery" class="gallery" aria-label="Portrait gallery">
</section>
<section id="lower">
<div id="intro">
<p>Read the clues.<br>Pick the matching portrait.<br>Two mistakes end the game.</p>
<button id="start" class="primary" disabled>Loading portraits\u2026</button>
</div>
<div id="playing" hidden>
<div id="clues" aria-label="Clues">
</div>
<p id="feedback" role="status" aria-live="polite">
</p>
<svg id="celebration" viewBox="0 0 330 90" aria-hidden="true" hidden>
<g fill="none" stroke="#5d5548" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">
<g class="popper">
<path d="M111 77 L116 55 L131 68 Z" fill="#d9aa8a"/>
<path d="M114 70 L122 73 M116 63 L127 69"/>
<path d="M116 55 Q124 55 131 68" fill="#e9d790"/>
</g>
<g class="confetti" style="--dx:-13px;--dy:-22px;--turn:-26deg">
<path d="M122 45 q-7 -6 -5 -12 q5 -6 8 -1 q2 6 -6 9" stroke="#8a9dad"/>
</g>
<g class="confetti" style="--dx:10px;--dy:-31px;--turn:32deg">
<path d="M146 39 l2 -6 3 5 6 1 -5 3 1 6 -5 -3 -4 2 1 -5 -4 -3 Z" fill="#dfc66e"/>
</g>
<g class="confetti" style="--dx:19px;--dy:-20px;--turn:-34deg">
<path d="M170 40 l4 -2 4 7 -4 2 Z" fill="#bd7f75"/>
</g>
<g class="confetti" style="--dx:32px;--dy:-11px;--turn:44deg">
<path d="M222 44 q6 -7 10 -3 q4 5 -2 7 q-4 2 -1 8" stroke="#b88973"/>
</g>
<g class="confetti" style="--dx:29px;--dy:3px;--turn:-20deg">
<path d="M243 61 l5 -4 4 5 -5 3 Z" fill="#91a6b5"/>
</g>
<g class="confetti" style="--dx:-20px;--dy:-5px;--turn:18deg">
<path d="M101 56 l4 -3 3 5 -4 2 Z" fill="#dfc66e"/>
</g>
<g class="confetti" style="--dx:8px;--dy:-13px;--turn:30deg">
<path d="M204 28 l1 -4 2 4 4 1 -4 2 -1 4 -2 -4 -4 -1 Z" fill="#d3b5c4"/>
</g>
</g>
</svg>
<button id="confirm" class="primary" disabled>Pick a portrait</button>
</div>
</section>
<section id="result" hidden aria-labelledby="result-title">
<div id="result-art" class="result-art" aria-hidden="true">
</div>
<svg id="result-party" viewBox="0 0 330 290" aria-hidden="true" hidden>
<g fill="none" stroke="#655747" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">
<g class="result-popper">
<path d="M29 271 L41 240 L61 256 Z" fill="#d9aa8a"/>
<path d="M33 262 L42 266 M36 253 L51 261 M39 245 L57 257"/>
<path d="M41 240 Q54 240 61 256 Q47 252 41 240" fill="#e9d790"/>
</g>
<g class="result-spark" style="--dx:-12px;--dy:-10px;--turn:-17deg;--delay:0ms">
<path d="M49 66 l3 -9 5 7 9 1 -7 6 1 9 -8 -5 -8 4 2 -8 -6 -6 Z" fill="#dfc66e"/>
</g>
<g class="result-spark" style="--dx:8px;--dy:-15px;--turn:20deg;--delay:70ms">
<path d="M157 16 l3 -9 5 7 9 1 -7 6 1 9 -8 -5 -8 4 2 -8 -6 -6 Z" fill="#dfc66e"/>
</g>
<g class="result-spark" style="--dx:14px;--dy:-10px;--turn:24deg;--delay:130ms">
<path d="M278 91 l3 -8 4 7 8 1 -6 5 1 8 -7 -4 -7 3 2 -7 -6 -5 Z" fill="#dfc66e"/>
</g>
<g class="result-spark" style="--dx:-8px;--dy:-18px;--turn:-15deg;--delay:60ms">
<path d="M88 23 q-9 -11 -15 -5 q-6 7 3 11 q9 3 10 -4" stroke="#91a6b5"/>
</g>
<g class="result-spark" style="--dx:12px;--dy:-14px;--turn:16deg;--delay:180ms">
<path d="M234 35 q12 -10 17 -3 q5 8 -5 10 q-8 0 -4 9" stroke="#bd7f75"/>
</g>
<g class="result-spark" style="--dx:-14px;--dy:-5px;--turn:-20deg;--delay:100ms">
<path d="M38 123 q-11 -7 -13 1 q-2 9 7 6 q8 -3 5 7 q-2 6 -7 9" stroke="#b88973"/>
</g>
<g class="result-spark" style="--dx:16px;--dy:-3px;--turn:26deg;--delay:90ms">
<path d="M284 158 q13 -6 16 3 q1 6 -6 7 q-9 -1 -5 9" stroke="#91a6b5"/>
</g>
<g class="result-spark" style="--dx:-12px;--dy:9px;--turn:-24deg;--delay:160ms">
<path d="M42 187 l7 -3 4 10 -6 3 Z" fill="#91a6b5"/>
</g>
<g class="result-spark" style="--dx:11px;--dy:12px;--turn:22deg;--delay:140ms">
<path d="M273 224 l7 -3 4 9 -7 3 Z" fill="#bd7f75"/>
</g>
<g class="result-spark" style="--dx:-9px;--dy:-13px;--turn:-23deg;--delay:120ms">
<path d="M111 8 l6 -2 3 8 -6 2 Z" fill="#bd7f75"/>
</g>
<g class="result-spark" style="--dx:14px;--dy:-9px;--turn:32deg;--delay:40ms">
<path d="M292 48 l6 -3 4 7 -6 3 Z" fill="#91a6b5"/>
</g>
<g class="result-spark" style="--dx:9px;--dy:14px;--turn:15deg;--delay:210ms">
<path d="M231 273 l2 -7 4 5 7 1 -5 4 1 7 -6 -4 -6 3 2 -6 -5 -4 Z" fill="#e1c978"/>
</g>
<g class="result-spark" style="--dx:-8px;--dy:10px;--turn:-18deg;--delay:190ms">
<path d="M83 267 q-6 -5 -11 -1 q-3 5 3 7" stroke="#91a6b5"/>
</g>
</g>
</svg>
<h2 id="result-title">Sharp eyes!</h2>
<p id="result-copy">You cleared all three levels!</p>
<button id="replay" class="primary">Play Again</button>
</section>
</main>`,ye=document.getElementById("root"),ne=document.createElement("style");ne.textContent=he;document.head.appendChild(ne);V(ye,me);function xe(){let u=window.SFX;if(!u)return{play(){},reset(){},setActive(){}};window.SFX.register({gallery_open:{path:"./assets/sfx_gallery_open.mp3",gain:.32},frame_select:{path:"./assets/sfx_frame_select.mp3",gain:.32},answer_correct:{path:"./assets/sfx_answer_correct.mp3",gain:.32},answer_wrong:{path:"./assets/sfx_answer_wrong.mp3",gain:.32},next_gallery:{path:"./assets/sfx_next_gallery.mp3",gain:.32},gallery_complete:{path:"./assets/sfx_gallery_complete.mp3",gain:.32},gallery_failed:{path:"./assets/sfx_gallery_failed.mp3",gain:.32}});let O=!0,h=!1,A=0,C=0,m=new Map,w=new Map,g=document.documentElement;function v(){for(let[p,M]of Object.entries(u.activeByKey)){delete u.activeByKey[p];try{let P=u.ctx.currentTime,S=M.gainNode.gain;S.cancelScheduledValues(P),S.setValueAtTime(Math.max(1e-4,S.value),P),S.linearRampToValueAtTime(1e-4,P+.015),M.src.stop(P+.02)}catch{try{M.src.stop()}catch{}}}}function e(){A++,C++,v()}function i(){let p=!O||document.hidden||!!window.PlayablePreviewAudioGate&&g.dataset.previewAudio!=="on";p&&!h&&e(),h=p}let k=u.setMuted.bind(u);u.setMuted=p=>{p&&e(),k(p)},new MutationObserver(i).observe(g,{attributes:!0,attributeFilter:["data-preview-audio"]}),document.addEventListener("visibilitychange",i),window.addEventListener("pagehide",()=>{O=!1,i()});function I(p,M=!1){var y;if(i(),h||u.muted)return;let P=performance.now();if(P-(w.get(p)??-1/0)<110)return;w.set(p,P);let S=A,t=++C,n=()=>{var l;return S===A&&t===C&&!h&&!u.muted&&!document.hidden&&((l=u.ctx)==null?void 0:l.state)==="running"},c=()=>{n()&&(v(),M?window.SFX.playOnce(p):window.SFX.play(p))};if(((y=u.ctx)==null?void 0:y.state)==="running"&&(u.buffers[p]||u.fallbackKeys[p])){c();return}Promise.resolve(u.unlock()).then(l=>{if(!(!l||!n()))return m.has(p)||m.set(p,u.load(p)),m.get(p).then(()=>{i(),c()})}).catch(()=>{})}return i(),Object.freeze({play:I,reset(){e(),u.reset(),w.clear()},setActive(p){O=!!p,i()}})}var K=!1;async function ie(){if(K)return;K=!0;let u=document.getElementById("load-retry");u.hidden=!0;let O=new AbortController,h=setTimeout(()=>O.abort(),15e3);try{let A=await fetch("./game.config.json",{cache:"no-store",signal:O.signal});if(!A.ok)throw Error("Unable to load configuration");let C=await A.json(),m={...fe};for(let w of["tweaks","texts","images"])for(let g of C[w]||[])g&&typeof g.id=="string"&&(m[g.id]=g.value??g.path??g.default);window.PortraitConfig=Object.freeze({locale:C.playable.content_locale,autoAdvanceMs:Number(m.AUTO_ADVANCE_MS),replayFontSizePx:Number(m.REPLAY_FONT_SIZE)}),document.documentElement.lang=C.playable.content_locale,document.title=String(m.GAME_TITLE),document.querySelector("h1").textContent=m.GAME_TITLE,document.getElementById("stage").setAttribute("aria-label",m.GAME_TITLE),document.documentElement.style.setProperty("--replay-font-size",m.REPLAY_FONT_SIZE+"px"),document.documentElement.style.setProperty("--portrait-atlas",`url("${m.PORTRAITS}")`),document.documentElement.style.setProperty("--clue-divider",`url("${m.CLUE_DIVIDER}")`),window.PortraitSound=xe(),(()=>{"use strict";let w=[{id:"ruby",sheet:0,x:8.08,y:4.6,glasses:!1,pattern:"dots",frame:"square",hat:"red",holding:"none",description:"Tomato beret, yellow polka-dot blouse, black bob, no glasses"},{id:"milo",sheet:0,x:49.75,y:4.6,glasses:!0,pattern:"stripes",frame:"oval",hat:"purple",holding:"book",description:"Moon hat, round glasses, blue stripes, open book"},{id:"flora",sheet:0,x:92,y:4.6,glasses:!1,pattern:"stripes",frame:"square",hat:"yellow",holding:"flower",description:"Flower hat, orange curls, purple stripes, tulip, no glasses"},{id:"otto",sheet:0,x:8.08,y:96.5,glasses:!0,pattern:"stripes",frame:"oval",hat:"blue",holding:"none",description:"Cloud hat, round glasses, white hair, red striped sailor shirt"},{id:"bea",sheet:0,x:49.75,y:96.5,glasses:!0,pattern:"dots",frame:"square",hat:"green",holding:"net",description:"Green hat with a moth, round glasses, red polka-dot blouse, net"},{id:"jude",sheet:0,x:92,y:96.5,glasses:!1,pattern:"dots",frame:"oval",hat:"yellow",holding:"trumpet",description:"Star hat, blue curls, green polka-dot jacket, trumpet, no glasses"},{id:"pear_cup",sheet:1,x:8.08,y:4.6,glasses:!0,pattern:"stripes",frame:"square",hat:"yellow",holding:"cup",description:"Pear hat, round glasses, blue striped blouse, red cup"},{id:"fish_book",sheet:1,x:49.75,y:4.6,glasses:!1,pattern:"dots",frame:"oval",hat:"blue",holding:"book",description:"Fish hat, red curls, yellow polka-dot shirt, purple book, no glasses"},{id:"mushroom_key",sheet:1,x:92,y:4.6,glasses:!0,pattern:"dots",frame:"square",hat:"red",holding:"key",description:"Mushroom hat, turquoise bob, round glasses, purple polka-dot blouse, key"},{id:"teapot_fan",sheet:1,x:8.08,y:96.5,glasses:!1,pattern:"stripes",frame:"oval",hat:"purple",holding:"fan",description:"Purple teapot hat, long black braid, teal striped blouse, blue fan, no glasses",art:m.TEAPOT_PORTRAIT},{id:"leaf_flower",sheet:1,x:49.75,y:96.5,glasses:!0,pattern:"plain",frame:"square",hat:"green",holding:"flower",description:"Leaf hat, round glasses, plain yellow shirt, red flower"},{id:"party_lens",sheet:1,x:92,y:96.5,glasses:!1,pattern:"plain",frame:"oval",hat:"red",holding:"lens",description:"Striped party hat, black mustache, plain blue shirt, magnifying glass, no glasses"},{id:"mushroom_cup",sheet:2,x:8.08,y:4.6,glasses:!1,pattern:"stripes",frame:"square",hat:"red",holding:"cup",description:"Mushroom hat, blue curls, yellow striped blouse, blue cup, no glasses"},{id:"pear_fan",sheet:2,x:49.75,y:4.6,glasses:!0,pattern:"dots",frame:"oval",hat:"yellow",holding:"fan",description:"Pear hat, white beard, round glasses, red polka-dot shirt, purple fan"},{id:"fish_key",sheet:2,x:92,y:4.6,glasses:!0,pattern:"stripes",frame:"square",hat:"blue",holding:"key",description:"Fish hat, black braids, round glasses, purple striped blouse, key"},{id:"teapot_flower",sheet:2,x:8.08,y:96.5,glasses:!1,pattern:"dots",frame:"oval",hat:"purple",holding:"flower",description:"Teapot hat, orange hair tied up, blue polka-dot blouse, yellow flower, no glasses"},{id:"leaf_book",sheet:2,x:49.75,y:96.5,glasses:!1,pattern:"dots",frame:"square",hat:"green",holding:"book",description:"Leaf hat, white mustache, purple polka-dot shirt, red book, no glasses"},{id:"party_spoon",sheet:2,x:92,y:96.5,glasses:!0,pattern:"plain",frame:"oval",hat:"red",holding:"spoon",description:"Striped party hat, short black hair, round glasses, plain red blouse, silver spoon"}],g=t=>{let n=[...t];for(let c=n.length-1;c>0;c--){let y=Math.floor(Math.random()*(c+1));[n[c],n[y]]=[n[y],n[c]]}return n},v=(t,n,c,y)=>({id:t,text:n,test:l=>l[c]===y}),e=[v("glasses","I wear glasses.","glasses",!0),v("no-glasses","I don\u2019t wear glasses.","glasses",!1),v("spots","I\u2019m wearing polka dots.","pattern","dots"),v("stripes","I\u2019m wearing stripes.","pattern","stripes"),v("plain","My clothes are plain.","pattern","plain"),v("oval","My frame is oval.","frame","oval"),v("corners","My frame is rectangular.","frame","square"),...["red","yellow","blue","green","purple"].map(t=>v("hat-"+t,`My hat is ${{red:"red",yellow:"yellow",blue:"blue",green:"green",purple:"purple"}[t]}.`,"hat",t)),...Object.entries({book:"a book",flower:"a flower",cup:"a teacup",fan:"a fan",key:"a key",lens:"a magnifying glass",spoon:"a spoon",net:"a net",trumpet:"a trumpet"}).map(([t,n])=>v("holding-"+t,`I\u2019m holding ${n}.`,"holding",t))],i=[{id:"xor-glasses-stripes",text:"I wear glasses or stripes, but not both.",test:t=>t.glasses!==(t.pattern==="stripes"),reasoning:!0},{id:"xor-oval-spots",text:"Oval frame or polka dots, but not both.",test:t=>t.frame==="oval"!=(t.pattern==="dots"),reasoning:!0},{id:"xor-glasses-oval",text:"Glasses or an oval frame, but not both.",test:t=>t.glasses!==(t.frame==="oval"),reasoning:!0},{id:"neither-book-flower",text:"I hold neither a book nor a flower.",test:t=>!["book","flower"].includes(t.holding),reasoning:!0},{id:"neither-red-blue",text:"My hat is neither red nor blue.",test:t=>!["red","blue"].includes(t.hat),reasoning:!0},{id:"xor-glasses-spots",text:"Glasses or polka dots, but not both.",test:t=>t.glasses!==(t.pattern==="dots"),reasoning:!0},{id:"xor-oval-stripes",text:"Oval frame or stripes, but not both.",test:t=>t.frame==="oval"!=(t.pattern==="stripes"),reasoning:!0},{id:"neither-yellow-purple",text:"My hat is neither yellow nor purple.",test:t=>!["yellow","purple"].includes(t.hat),reasoning:!0},{id:"neither-cup-fan",text:"I hold neither a cup nor a fan.",test:t=>!["cup","fan"].includes(t.holding),reasoning:!0},{id:"neither-key-book",text:"I hold neither a key nor a book.",test:t=>!["key","book"].includes(t.holding),reasoning:!0}],k=(t,n)=>n.every(c=>c.test(t));function I(t,n,c){let y=[],l=[];if(c===1)for(let s=0;s<e.length;s++)for(let f=s+1;f<e.length;f++)for(let x=f+1;x<e.length;x++)l.push([e[s],e[f],e[x]]);else for(let s=0;s<i.length;s++)for(let f=s+1;f<i.length;f++)for(let x=f+1;x<i.length;x++){let o=[i[s],i[f],i[x]],d=o.filter(_=>_.id.startsWith("xor-")).length;(c===2&&d===1||c===3&&d===2)&&l.push(o)}for(let s of l){let f=t.filter(x=>k(x,s));for(let x of f){let o=t.filter(_=>_===x||!k(_,s));if(o.length<n)continue;let d=s.map((_,T)=>o.filter(L=>L!==x&&s.every((z,j)=>j===T||z.test(L))&&!s[T].test(L)));d.some(_=>!_.length)||y.push({answer:x.id,clues:s,allowed:o,witnesses:d})}}return y}function p(t,n,c){let y=[w.find(s=>s.id===t.answer)];for(let s of t.witnesses)y.push(g(s)[0]);let l=[...new Map(y.map(s=>[s.id,s])).values()];return l.push(...g(t.allowed.filter(s=>!l.includes(s))).slice(0,n-l.length)),{level:c,answer:t.answer,clues:t.clues,candidates:g(l)}}let M=I(w,6,3),P="";function S(){for(let t of g(M)){let n=p(t,6,3),c=w.filter(l=>!n.candidates.includes(l)),y=g(I(c,6,2));for(let l of y.slice(0,30)){let s=p(l,6,2),f=c.filter(T=>!s.candidates.includes(T)),x=g(I(f,6,1));if(!x.length)continue;let d=[p(x[0],6,1),s,n],_=d.map(T=>T.answer).join(":");if(_!==P){for(let T of d){if(T.candidates.filter(L=>k(L,T.clues)).length!==1)throw Error("Ambiguous portrait clues");if(T.clues.some((L,z)=>T.candidates.filter(j=>T.clues.every((F,Z)=>Z===z||F.test(j))).length<2))throw Error("Redundant clue")}return P=_,d}}}throw Error("No valid three-level portrait set")}window.PortraitRules=Object.freeze({people:w,shuffle:g,makeDeck:S,allMatch:k,simple:e,reasoning:i})})(),(()=>{"use strict";let w=window.PortraitSound,g=2,v={counter:"Mistakes",win:"Sharp eyes!",lose:"Not quite!",winCopy:"You cleared all three levels!",loseCopy:"Two mistakes. Start again at level one.",again:"Play Again",restart:"Try Again",intro:"Read the clues.<br>Pick the matching portrait.<br>Two mistakes end the game."};v.again=m.PLAY_AGAIN,v.restart=m.TRY_AGAIN;let e=a=>document.getElementById(a),i=e("stage"),{people:k,shuffle:I,makeDeck:p}=window.PortraitRules,M=[m.PORTRAITS,m.PORTRAITS_A,m.PORTRAITS_B,m.TEAPOT_PORTRAIT],P=new URLSearchParams(location.search),S=P.get("psession"),t=parent!==window&&P.get("phost")==="1"&&/^[a-f0-9]{32}$/.test(S||"");document.documentElement.dataset.hosted=String(t);let n=!0,c=!0,y=!1,l=!1,s="intro",f=!t,x=!1,o=0,d=null,_=!1,T=0,L=[],z=I(k).slice(0,6),j=0,F="",Z=0,q=null,B=0,Q=0,G=!1,Y=a=>{t&&parent.postMessage({channel:"playable-host",version:1,type:a,session:S,...a==="ready"?{capabilities:["activity-v1"]}:{}},location.origin)};function J(){let a=getComputedStyle(document.body),r=parseFloat(a.paddingTop)||0,b=parseFloat(a.paddingBottom)||0,E=parseFloat(a.paddingLeft)||0,N=parseFloat(a.paddingRight)||0,$=Math.min((innerWidth-E-N)/390,(innerHeight-r-b)/598,1.5);document.documentElement.style.setProperty("--stage-scale",$);let ue=r+(innerHeight-r-b-598*$)/2;i.querySelector("header").style.top=Math.max(30,(40+r-ue)/$)+"px",i.style.left=`${E+(innerWidth-E-N)/2}px`,i.style.top=`${r+(innerHeight-r-b)/2}px`}function W(){clearTimeout(q),q=null,G=!1,B=0,e("celebration").setAttribute("hidden","")}function le(){let a=f&&c&&n&&!document.hidden&&s==="playing"&&_;q!==null&&!a&&(B=Math.max(0,B-(performance.now()-Q)),clearTimeout(q),q=null),G&&a&&q===null&&(Q=performance.now(),q=setTimeout(()=>{q=null,B=0,!(!f||document.hidden)&&(G=!1,o===L.length-1?re():(o++,ae(),w.play("next_gallery")))},B))}function R(){w.setActive(f&&c&&n&&!document.hidden);let a=l&&n&&c&&!document.hidden&&(s==="intro"||f);i.className="is-"+s+(a?"":" is-paused"),i.dataset.state=s,i.dataset.outcome=F,i.dataset.round=String(o+1),i.dataset.solved=String(_),i.dataset.selection=d||"",i.dataset.mistakes=String(T),i.dataset.transition=G?"pending":"idle",le()}function ee(){e("gallery").dataset.count=String(z.length),V(e("gallery"),z.map((a,r)=>`<button class="portrait" type="button" data-person="${a.id}" aria-label="Choose portrait: ${a.description}" aria-pressed="false" style="--i:${r}" ${s==="intro"?"disabled":""}><span class="portrait-art" style="--px:${a.x}%;--py:${a.y}%;background-image:url('${a.art||M[a.sheet]}')${a.art?";background-size:100% 100%;background-position:center;clip-path:ellipse(47.5% 48.4% at 50% 50%)":""}" role="img" aria-label="${a.description}"></span><span class="check" aria-hidden="true">\u2713</span></button>`).join(""))}function te(){V(e("progress"),L.map((a,r)=>`<span class="progress-dot ${r<o||r===o&&_?"done":r===o?"current":""}" aria-label="Level ${r+1}${r<o||r===o&&_?" complete":r===o?" in progress":""}"></span>`).join("")),e("progress").setAttribute("aria-label",`Level ${o+1} of ${L.length}`)}function ae(){W(),s="playing",d=null,_=!1,z=I(L[o].candidates),ee(),R(),te(),e("gallery").classList.remove("solved"),e("intro").hidden=!0,e("playing").hidden=!1,e("result").hidden=!0,e("progress").hidden=!1,V(e("clues"),L[o].clues.map(a=>`<p class="clue"><span class="clue-mark" aria-hidden="true"></span>${a.text}</p>`).join("")),e("feedback").textContent="",e("feedback").className="",e("confirm").hidden=!1,e("confirm").disabled=!0,e("confirm").textContent="Pick a portrait"}function X(){if(l){if(x){Y("started");return}x=!0,j++,f=!0,s==="playing"&&L.length?R():U(),w.play("gallery_open"),Y("started")}}function U(){w.reset(),W(),o=0,T=0,F="",e("result-party").setAttribute("hidden",""),L=p(),ae()}function de(a){if(!(s!=="playing"||_||!f||document.hidden)){d!==a&&w.play("frame_select"),d=a,R(),e("feedback").textContent="",e("feedback").className="";for(let r of e("gallery").children)r.setAttribute("aria-pressed",String(r.dataset.person===a)),r.classList.remove("wrong");e("confirm").disabled=!1,e("confirm").textContent="Confirm"}}function pe(){if(s!=="playing"||!f||document.hidden||_||!d)return;let a=L[o],r=k.find(E=>E.id===d),b=e("gallery").querySelector(`[data-person="${d}"]`);if(a.answer!==d){if(T++,T>=g){re(!1,r);return}w.play("answer_wrong"),b.classList.remove("wrong"),b.offsetWidth,b.classList.add("wrong");let E=a.clues.findIndex(N=>!N.test(r));e("feedback").textContent=`Clue ${E+1} doesn\u2019t match.`,e("feedback").className="warning",d=null,b.setAttribute("aria-pressed","false"),e("confirm").disabled=!0,e("confirm").textContent="Pick another portrait",R();return}w.play("answer_correct"),_=!0,b.classList.add("correct"),e("gallery").classList.add("solved");for(let E of e("gallery").children)E.disabled=!0;for(let E of e("clues").children)E.classList.add("matched");e("feedback").className="good",e("feedback").textContent="Correct!",e("confirm").disabled=!0,e("confirm").hidden=!0,e("celebration").removeAttribute("hidden"),B=window.PortraitConfig.autoAdvanceMs,G=!0,R(),te()}function re(a=!0,r=null){if(s==="result")return;W(),s="result",d=null,F=a?"success":"failed",Z=performance.now()+450,e("confirm").disabled=!0;for(let E of e("gallery").children)E.disabled=!0;e("result").dataset.outcome=F,e("result-title").textContent=a?v.win:v.lose,e("result-copy").textContent=a?v.winCopy:v.loseCopy,e("replay").textContent=a?v.again:v.restart;let b=e("result-art");b.removeAttribute("style"),!a&&r&&(b.style.backgroundImage=`url('${r.art||M[r.sheet]}')`,b.style.backgroundPosition=r.art?"center":`${r.x}% ${r.y}%`,b.style.backgroundSize=r.art?"100% 100%":"426.66667% 213.33333%",b.style.clipPath=r.frame==="oval"?"ellipse(49% 49% at 50% 50%)":"none"),a?e("result-party").removeAttribute("hidden"):e("result-party").setAttribute("hidden",""),R(),e("result").hidden=!1,w.play(a?"gallery_complete":"gallery_failed",!0),e("replay").focus({preventScroll:!0})}e("gallery").addEventListener("click",a=>{let r=a.target.closest("[data-person]");r&&de(r.dataset.person)}),e("confirm").addEventListener("click",pe),e("start").addEventListener("click",X),e("replay").addEventListener("click",()=>{s==="result"&&f&&!document.hidden&&performance.now()>=Z&&(U(),w.play("gallery_open"))}),window.addEventListener("resize",J),document.addEventListener("visibilitychange",R),window.addEventListener("pagehide",()=>{c=!1,R()}),window.addEventListener("pageshow",()=>{c=!0,t||(f=!0),R()}),"IntersectionObserver"in window&&new IntersectionObserver(a=>{n=a[0].isIntersecting,R()}).observe(i),window.addEventListener("message",a=>{let r=a.data;!t||a.source!==parent||a.origin!==location.origin||(r==null?void 0:r.channel)!=="playable-host"||r.version!==1||r.session!==S||(r.type==="init"&&l&&Y("ready"),r.type==="start"&&(f=!0,X(),R()),r.type==="activity"&&(f=!!r.active,R()))}),window.PortraitGame=Object.freeze({get state(){return{mode:s,ready:l,round:o,selection:d,solved:_,mistakes:T,active:f,startCount:j}}}),J(),R();let D={loading:"Opening the gallery\u2026",slow:"Loading the gallery\u2026",error:"Couldn\u2019t load the gallery.",enter:"Enter the gallery"};function se(a,r){return new Promise((b,E)=>{let N=setTimeout(()=>E(Error("Artwork loading timed out")),r);a.then($=>{clearTimeout(N),b($)},$=>{clearTimeout(N),E($)})})}async function ce(a){for(let r=0;r<2;r++)try{let b=new Image;if(b.decoding="async",b.src=a,await se(b.decode(),15e3),!b.naturalWidth)throw Error("Empty artwork");return}catch(b){if(r===1)throw b;await new Promise(E=>setTimeout(E,350))}}async function oe(){if(y||l)return;y=!0,e("load-retry").hidden=!0,e("load-label").textContent=D.loading,document.documentElement.dataset.sceneReady="false";let a=setTimeout(()=>{e("load-label").textContent=D.slow},8e3);try{await Promise.all([...M.map(ce),se(document.fonts.load('700 18px "Portrait Hand"'),15e3)]),ee(),await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))),l=!0,document.documentElement.dataset.sceneReady="true",e("scene-loading").hidden=!0,e("start").disabled=!1,e("start").textContent=D.enter,t?(U(),R(),Y("ready")):X()}catch(r){e("load-label").textContent=D.error,e("load-retry").hidden=!1,document.documentElement.dataset.sceneReady="error",console.error(r)}finally{clearTimeout(a),y=!1}}e("load-retry").addEventListener("click",()=>{!y&&!l&&(w.play("gallery_open"),oe())}),oe()})()}catch(A){document.getElementById("load-label").textContent="Couldn\u2019t load the gallery.",u.hidden=!1,console.error(A)}finally{clearTimeout(h),K=!1}}document.getElementById("load-retry").addEventListener("click",()=>{window.PortraitGame||ie()});ie();document.documentElement.lang="en";})();
