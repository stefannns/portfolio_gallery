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

(()=>{function K(c){let q={amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0",times:"\xD7",ndash:"\u2013",mdash:"\u2014",hellip:"\u2026",copy:"\xA9",reg:"\xAE",bull:"\u2022",middot:"\xB7",rarr:"\u2192",larr:"\u2190",uarr:"\u2191",darr:"\u2193",hearts:"\u2665",star:"\u2606",check:"\u2713"};return String(c).replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]+);/gi,(h,A)=>{var C;if(A[0]==="#"){let m=((C=A[1])==null?void 0:C.toLowerCase())==="x"?parseInt(A.slice(2),16):parseInt(A.slice(1),10);return m>0&&m<=1114111?String.fromCodePoint(m):"\uFFFD"}return q[A]??h})}function fe(c,q){let h=String(q??""),A=c.ownerDocument||document,C="http://www.w3.org/1999/xhtml",m="http://www.w3.org/2000/svg",w="http://www.w3.org/1998/Math/MathML",f=[c],v=new Set(["area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"]),e=0,i=k=>{k&&f[f.length-1].appendChild(A.createTextNode(K(k)))};for(;e<h.length;){let k=h.indexOf("<",e);if(k<0){i(h.slice(e));break}if(i(h.slice(e,k)),h.startsWith("<!--",k)){let n=h.indexOf("-->",k+4);e=n<0?h.length:n+3;continue}let R=k+1,p="";for(;R<h.length;R++){let n=h[R];if(p)n===p&&(p="");else if(n==='"'||n==="'")p=n;else if(n===">")break}if(R>=h.length){i(h.slice(k));break}let M=h.slice(k+1,R);if(e=R+1,/^\s*[!?]/.test(M))continue;let S=M.match(/^\s*\/\s*([\w:-]+)/);if(S){let n=S[1].toLowerCase();for(let d=f.length-1;d>0;d--)if(f[d].localName.toLowerCase()===n){f.length=d;break}continue}let P=M.match(/^\s*([A-Za-z][\w:-]*)/);if(!P){i(h.slice(k,R+1));continue}let t=P[1],o=t.toLowerCase(),u=f[f.length-1],x=u.namespaceURI||C;u.localName==="foreignObject"&&(x=C),o==="svg"?x=m:o==="math"&&(x=w);let l=x===C?A.createElement(o):A.createElementNS(x,t),s=M.slice(P[0].length).replace(/\/\s*$/,""),g=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,y;for(;y=g.exec(s);){let n=y[1],d=K(y[2]??y[3]??y[4]??"");n.startsWith("xlink:")?l.setAttributeNS("http://www.w3.org/1999/xlink",n,d):l.setAttribute(n,d)}if(u.appendChild(l),o==="style"||o==="script"||o==="textarea"){let n=h.toLowerCase().indexOf("</"+o,e);if(n>=0){l.textContent=o==="textarea"?K(h.slice(e,n)):h.slice(e,n);let d=h.indexOf(">",n);e=d<0?h.length:d+1;continue}}!v.has(o)&&!/\/\s*$/.test(M)&&f.push(l)}return c}function V(c,q){return c.replaceChildren(),fe(c,q),q}var ge={AUTO_ADVANCE_MS:1450,REPLAY_FONT_SIZE:20,GAME_TITLE:"\u3053\u306E\u7D75\u306E\u4EBA\u306F\u3060\u308C\uFF1F",PLAY_AGAIN:"\u3082\u3046\u4E00\u5EA6\u904A\u3076",TRY_AGAIN:"\u3082\u3046\u4E00\u5EA6",PORTRAITS:"./assets/portraits.webp",PORTRAITS_A:"./assets/portraits-extra-a.jpg",PORTRAITS_B:"./assets/portraits-extra-b.jpg",TEAPOT_PORTRAIT:"./assets/teapot-fan-distinct.jpg",CLUE_DIVIDER:"./assets/clue-divider.svg"},he=`html,body{margin:0;width:100%;height:100%;background:#faf7ed}#stage{visibility:hidden}html[data-scene-ready="true"] #stage{visibility:visible}#scene-loading{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:30px;text-align:center;color:#5d5548;font:700 18px/25px "Portrait Hand",cursive}#scene-loading[hidden]{display:none}#load-retry{width:min(260px,100%);height:44px}#scene-loading p{margin:0}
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
<p id="load-label">\u6E96\u5099\u4E2D\u2026</p>
<button type="button" id="load-retry" class="primary" hidden>\u3082\u3046\u4E00\u5EA6</button>
</section>
<main id="stage" aria-label="\u3053\u306E\u7D75\u306E\u4EBA\u306F\u3060\u308C\uFF1F">
<header>
<h1>\u3053\u306E\u7D75\u306E\u4EBA\u306F\u3060\u308C\uFF1F</h1>
<div id="progress" aria-label="\u30B2\u30FC\u30E0\u306E\u9032\u307F\u5177\u5408" hidden>
</div>
</header>
<section id="gallery" class="gallery" aria-label="\u8096\u50CF\u753B\u306E\u4E00\u89A7">
</section>
<section id="lower">
<div id="intro">
<p>\u30D2\u30F3\u30C8\u3092\u8AAD\u3093\u3067<br>\u5F53\u3066\u306F\u307E\u308B\u4EBA\u3092\u9078\u307C\u3046\u3002<br>2\u56DE\u9593\u9055\u3048\u308B\u3068\u30B2\u30FC\u30E0\u7D42\u4E86\uFF01</p>
<button id="start" class="primary" disabled>\u8AAD\u307F\u8FBC\u307F\u4E2D\u2026</button>
</div>
<div id="playing" hidden>
<div id="clues" aria-label="\u30D2\u30F3\u30C8">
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
<button id="confirm" class="primary" disabled>\u7D75\u3092\u9078\u307C\u3046</button>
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
<h2 id="result-title">\u304A\u898B\u4E8B\uFF01</h2>
<p id="result-copy">\u51683\u30B9\u30C6\u30FC\u30B8\u30AF\u30EA\u30A2\uFF01</p>
<button id="replay" class="primary">\u3082\u3046\u4E00\u5EA6\u904A\u3076</button>
</section>
</main>`,xe=document.getElementById("root"),oe=document.createElement("style");oe.textContent=he;document.head.appendChild(oe);V(xe,me);function ye(){let c=window.SFX;if(!c)return{play(){},reset(){},setActive(){}};window.SFX.register({gallery_open:{path:"./assets/sfx_gallery_open.mp3",gain:.32},frame_select:{path:"./assets/sfx_frame_select.mp3",gain:.32},answer_correct:{path:"./assets/sfx_answer_correct.mp3",gain:.32},answer_wrong:{path:"./assets/sfx_answer_wrong.mp3",gain:.32},next_gallery:{path:"./assets/sfx_next_gallery.mp3",gain:.32},gallery_complete:{path:"./assets/sfx_gallery_complete.mp3",gain:.32},gallery_failed:{path:"./assets/sfx_gallery_failed.mp3",gain:.32}});let q=!0,h=!1,A=0,C=0,m=new Map,w=new Map,f=document.documentElement;function v(){for(let[p,M]of Object.entries(c.activeByKey)){delete c.activeByKey[p];try{let S=c.ctx.currentTime,P=M.gainNode.gain;P.cancelScheduledValues(S),P.setValueAtTime(Math.max(1e-4,P.value),S),P.linearRampToValueAtTime(1e-4,S+.015),M.src.stop(S+.02)}catch{try{M.src.stop()}catch{}}}}function e(){A++,C++,v()}function i(){let p=!q||document.hidden||!!window.PlayablePreviewAudioGate&&f.dataset.previewAudio!=="on";p&&!h&&e(),h=p}let k=c.setMuted.bind(c);c.setMuted=p=>{p&&e(),k(p)},new MutationObserver(i).observe(f,{attributes:!0,attributeFilter:["data-preview-audio"]}),document.addEventListener("visibilitychange",i),window.addEventListener("pagehide",()=>{q=!1,i()});function R(p,M=!1){var x;if(i(),h||c.muted)return;let S=performance.now();if(S-(w.get(p)??-1/0)<110)return;w.set(p,S);let P=A,t=++C,o=()=>{var l;return P===A&&t===C&&!h&&!c.muted&&!document.hidden&&((l=c.ctx)==null?void 0:l.state)==="running"},u=()=>{o()&&(v(),M?window.SFX.playOnce(p):window.SFX.play(p))};if(((x=c.ctx)==null?void 0:x.state)==="running"&&(c.buffers[p]||c.fallbackKeys[p])){u();return}Promise.resolve(c.unlock()).then(l=>{if(!(!l||!o()))return m.has(p)||m.set(p,c.load(p)),m.get(p).then(()=>{i(),u()})}).catch(()=>{})}return i(),Object.freeze({play:R,reset(){e(),c.reset(),w.clear()},setActive(p){q=!!p,i()}})}var W=!1;async function ie(){if(W)return;W=!0;let c=document.getElementById("load-retry");c.hidden=!0;let q=new AbortController,h=setTimeout(()=>q.abort(),15e3);try{let A=await fetch("./game.config.json",{cache:"no-store",signal:q.signal});if(!A.ok)throw Error("\u8A2D\u5B9A\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093\u3067\u3057\u305F\u3002");let C=await A.json(),m={...ge};for(let w of["tweaks","texts","images"])for(let f of C[w]||[])f&&typeof f.id=="string"&&(m[f.id]=f.value??f.path??f.default);window.PortraitConfig=Object.freeze({locale:C.playable.content_locale,autoAdvanceMs:Number(m.AUTO_ADVANCE_MS),replayFontSizePx:Number(m.REPLAY_FONT_SIZE)}),document.documentElement.lang=C.playable.content_locale,document.title=String(m.GAME_TITLE),document.querySelector("h1").textContent=m.GAME_TITLE,document.getElementById("stage").setAttribute("aria-label",m.GAME_TITLE),document.documentElement.style.setProperty("--replay-font-size",m.REPLAY_FONT_SIZE+"px"),document.documentElement.style.setProperty("--portrait-atlas",`url("${m.PORTRAITS}")`),document.documentElement.style.setProperty("--clue-divider",`url("${m.CLUE_DIVIDER}")`),window.PortraitSound=ye(),(()=>{"use strict";let w=[{id:"ruby",sheet:0,x:8.08,y:4.6,glasses:!1,pattern:"dots",frame:"square",hat:"red",holding:"none",description:"\u30C8\u30DE\u30C8\u306E\u30D9\u30EC\u30FC\u5E3D\u3001\u9EC4\u8272\u3044\u6C34\u7389\u306E\u30D6\u30E9\u30A6\u30B9\u3001\u9ED2\u3044\u30DC\u30D6\u3001\u773C\u93E1\u306A\u3057"},{id:"milo",sheet:0,x:49.75,y:4.6,glasses:!0,pattern:"stripes",frame:"oval",hat:"purple",holding:"book",description:"\u6708\u306E\u5E3D\u5B50\u3001\u4E38\u773C\u93E1\u3001\u9752\u3044\u3057\u307E\u6A21\u69D8\u3001\u958B\u3044\u305F\u672C"},{id:"flora",sheet:0,x:92,y:4.6,glasses:!1,pattern:"stripes",frame:"square",hat:"yellow",holding:"flower",description:"\u82B1\u306E\u5E3D\u5B50\u3001\u30AA\u30EC\u30F3\u30B8\u306E\u5DFB\u304D\u9AEA\u3001\u7D2B\u306E\u3057\u307E\u6A21\u69D8\u3001\u30C1\u30E5\u30FC\u30EA\u30C3\u30D7\u3001\u773C\u93E1\u306A\u3057"},{id:"otto",sheet:0,x:8.08,y:96.5,glasses:!0,pattern:"stripes",frame:"oval",hat:"blue",holding:"none",description:"\u96F2\u306E\u5E3D\u5B50\u3001\u4E38\u773C\u93E1\u3001\u767D\u9AEA\u3001\u8D64\u3044\u30DC\u30FC\u30C0\u30FC\u306E\u30B7\u30E3\u30C4"},{id:"bea",sheet:0,x:49.75,y:96.5,glasses:!0,pattern:"dots",frame:"square",hat:"green",holding:"net",description:"\u30AC\u306E\u98FE\u308A\u304C\u3042\u308B\u7DD1\u306E\u5E3D\u5B50\u3001\u4E38\u773C\u93E1\u3001\u8D64\u3044\u6C34\u7389\u306E\u30D6\u30E9\u30A6\u30B9\u3001\u866B\u53D6\u308A\u7DB2"},{id:"jude",sheet:0,x:92,y:96.5,glasses:!1,pattern:"dots",frame:"oval",hat:"yellow",holding:"trumpet",description:"\u661F\u306E\u5E3D\u5B50\u3001\u9752\u3044\u5DFB\u304D\u9AEA\u3001\u7DD1\u306E\u6C34\u7389\u30B8\u30E3\u30B1\u30C3\u30C8\u3001\u30C8\u30E9\u30F3\u30DA\u30C3\u30C8\u3001\u773C\u93E1\u306A\u3057"},{id:"pear_cup",sheet:1,x:8.08,y:4.6,glasses:!0,pattern:"stripes",frame:"square",hat:"yellow",holding:"cup",description:"\u6D0B\u68A8\u306E\u5E3D\u5B50\u3001\u4E38\u773C\u93E1\u3001\u9752\u3044\u3057\u307E\u6A21\u69D8\u306E\u30D6\u30E9\u30A6\u30B9\u3001\u8D64\u3044\u30AB\u30C3\u30D7"},{id:"fish_book",sheet:1,x:49.75,y:4.6,glasses:!1,pattern:"dots",frame:"oval",hat:"blue",holding:"book",description:"\u9B5A\u306E\u5E3D\u5B50\u3001\u8D64\u3044\u5DFB\u304D\u9AEA\u3001\u9EC4\u8272\u3044\u6C34\u7389\u306E\u30B7\u30E3\u30C4\u3001\u7D2B\u306E\u672C\u3001\u773C\u93E1\u306A\u3057"},{id:"mushroom_key",sheet:1,x:92,y:4.6,glasses:!0,pattern:"dots",frame:"square",hat:"red",holding:"key",description:"\u30AD\u30CE\u30B3\u306E\u5E3D\u5B50\u3001\u6C34\u8272\u306E\u30DC\u30D6\u3001\u4E38\u773C\u93E1\u3001\u7D2B\u306E\u6C34\u7389\u306E\u30D6\u30E9\u30A6\u30B9\u3001\u9375"},{id:"teapot_fan",sheet:1,x:8.08,y:96.5,glasses:!1,pattern:"stripes",frame:"oval",hat:"purple",holding:"fan",description:"\u7D2B\u306E\u30C6\u30A3\u30FC\u30DD\u30C3\u30C8\u306E\u5E3D\u5B50\u3001\u9577\u3044\u9ED2\u3044\u4E09\u3064\u7DE8\u307F\u3001\u9752\u7DD1\u306E\u3057\u307E\u6A21\u69D8\u3001\u9752\u3044\u6247\u5B50\u3001\u773C\u93E1\u306A\u3057",art:m.TEAPOT_PORTRAIT},{id:"leaf_flower",sheet:1,x:49.75,y:96.5,glasses:!0,pattern:"plain",frame:"square",hat:"green",holding:"flower",description:"\u8449\u3063\u3071\u306E\u5E3D\u5B50\u3001\u4E38\u773C\u93E1\u3001\u9EC4\u8272\u3044\u7121\u5730\u306E\u30B7\u30E3\u30C4\u3001\u8D64\u3044\u82B1"},{id:"party_lens",sheet:1,x:92,y:96.5,glasses:!1,pattern:"plain",frame:"oval",hat:"red",holding:"lens",description:"\u3057\u307E\u6A21\u69D8\u306E\u4E09\u89D2\u5E3D\u3001\u9ED2\u3044\u53E3\u3072\u3052\u3001\u9752\u3044\u7121\u5730\u306E\u30B7\u30E3\u30C4\u3001\u866B\u773C\u93E1\u3001\u773C\u93E1\u306A\u3057"},{id:"mushroom_cup",sheet:2,x:8.08,y:4.6,glasses:!1,pattern:"stripes",frame:"square",hat:"red",holding:"cup",description:"\u30AD\u30CE\u30B3\u306E\u5E3D\u5B50\u3001\u9752\u3044\u5DFB\u304D\u9AEA\u3001\u9EC4\u8272\u3044\u3057\u307E\u6A21\u69D8\u3001\u9752\u3044\u30AB\u30C3\u30D7\u3001\u773C\u93E1\u306A\u3057"},{id:"pear_fan",sheet:2,x:49.75,y:4.6,glasses:!0,pattern:"dots",frame:"oval",hat:"yellow",holding:"fan",description:"\u6D0B\u68A8\u306E\u5E3D\u5B50\u3001\u767D\u3044\u3072\u3052\u3001\u4E38\u773C\u93E1\u3001\u8D64\u3044\u6C34\u7389\u306E\u30B7\u30E3\u30C4\u3001\u7D2B\u306E\u6247\u5B50"},{id:"fish_key",sheet:2,x:92,y:4.6,glasses:!0,pattern:"stripes",frame:"square",hat:"blue",holding:"key",description:"\u9B5A\u306E\u5E3D\u5B50\u3001\u9ED2\u3044\u4E09\u3064\u7DE8\u307F\u3001\u4E38\u773C\u93E1\u3001\u7D2B\u306E\u3057\u307E\u6A21\u69D8\u3001\u9375"},{id:"teapot_flower",sheet:2,x:8.08,y:96.5,glasses:!1,pattern:"dots",frame:"oval",hat:"purple",holding:"flower",description:"\u30C6\u30A3\u30FC\u30DD\u30C3\u30C8\u306E\u5E3D\u5B50\u3001\u30AA\u30EC\u30F3\u30B8\u306E\u307E\u3068\u3081\u9AEA\u3001\u9752\u3044\u6C34\u7389\u306E\u30D6\u30E9\u30A6\u30B9\u3001\u9EC4\u8272\u3044\u82B1\u3001\u773C\u93E1\u306A\u3057"},{id:"leaf_book",sheet:2,x:49.75,y:96.5,glasses:!1,pattern:"dots",frame:"square",hat:"green",holding:"book",description:"\u8449\u3063\u3071\u306E\u5E3D\u5B50\u3001\u767D\u3044\u53E3\u3072\u3052\u3001\u7D2B\u306E\u6C34\u7389\u306E\u30B7\u30E3\u30C4\u3001\u8D64\u3044\u672C\u3001\u773C\u93E1\u306A\u3057"},{id:"party_spoon",sheet:2,x:92,y:96.5,glasses:!0,pattern:"plain",frame:"oval",hat:"red",holding:"spoon",description:"\u3057\u307E\u6A21\u69D8\u306E\u4E09\u89D2\u5E3D\u3001\u77ED\u3044\u9ED2\u9AEA\u3001\u4E38\u773C\u93E1\u3001\u8D64\u3044\u7121\u5730\u306E\u30D6\u30E9\u30A6\u30B9\u3001\u9280\u306E\u30B9\u30D7\u30FC\u30F3"}],f=t=>{let o=[...t];for(let u=o.length-1;u>0;u--){let x=Math.floor(Math.random()*(u+1));[o[u],o[x]]=[o[x],o[u]]}return o},v=(t,o,u,x)=>({id:t,text:o,test:l=>l[u]===x}),e=[v("glasses","\u773C\u93E1\u3092\u304B\u3051\u3066\u3044\u307E\u3059\u3002","glasses",!0),v("no-glasses","\u773C\u93E1\u306F\u304B\u3051\u3066\u3044\u307E\u305B\u3093\u3002","glasses",!1),v("spots","\u670D\u306F\u6C34\u7389\u6A21\u69D8\u3067\u3059\u3002","pattern","dots"),v("stripes","\u670D\u306F\u3057\u307E\u6A21\u69D8\u3067\u3059\u3002","pattern","stripes"),v("plain","\u670D\u306F\u7121\u5730\u3067\u3059\u3002","pattern","plain"),v("oval","\u984D\u306F\u3060\u5186\u5F62\u3067\u3059\u3002","frame","oval"),v("corners","\u984D\u306F\u9577\u65B9\u5F62\u3067\u3059\u3002","frame","square"),...["red","yellow","blue","green","purple"].map(t=>v("hat-"+t,`\u5E3D\u5B50\u306E\u8272\u306F${{red:"\u8D64",yellow:"\u9EC4\u8272",blue:"\u9752",green:"\u7DD1",purple:"\u7D2B"}[t]}\u3067\u3059\u3002`,"hat",t)),...Object.entries({book:"\u672C",flower:"\u82B1",cup:"\u30C6\u30A3\u30FC\u30AB\u30C3\u30D7",fan:"\u6247\u5B50",key:"\u9375",lens:"\u866B\u773C\u93E1",spoon:"\u30B9\u30D7\u30FC\u30F3",net:"\u866B\u53D6\u308A\u7DB2",trumpet:"\u30C8\u30E9\u30F3\u30DA\u30C3\u30C8"}).map(([t,o])=>v("holding-"+t,`${o}\u3092\u6301\u3063\u3066\u3044\u307E\u3059\u3002`,"holding",t))],i=[{id:"xor-glasses-stripes",text:"\u773C\u93E1\u304B\u3057\u307E\u6A21\u69D8\u306E\u670D\u306E\u3069\u3061\u3089\u304B\u4E00\u65B9\u3060\u3051\u3067\u3059\u3002",test:t=>t.glasses!==(t.pattern==="stripes"),reasoning:!0},{id:"xor-oval-spots",text:"\u3060\u5186\u306E\u984D\u304B\u6C34\u7389\u306E\u670D\u306E\u3069\u3061\u3089\u304B\u4E00\u65B9\u3060\u3051\u3067\u3059\u3002",test:t=>t.frame==="oval"!=(t.pattern==="dots"),reasoning:!0},{id:"xor-glasses-oval",text:"\u773C\u93E1\u304B\u3060\u5186\u306E\u984D\u306E\u3069\u3061\u3089\u304B\u4E00\u65B9\u3060\u3051\u3067\u3059\u3002",test:t=>t.glasses!==(t.frame==="oval"),reasoning:!0},{id:"neither-book-flower",text:"\u672C\u3082\u82B1\u3082\u6301\u3063\u3066\u3044\u307E\u305B\u3093\u3002",test:t=>!["book","flower"].includes(t.holding),reasoning:!0},{id:"neither-red-blue",text:"\u5E3D\u5B50\u306F\u8D64\u3067\u3082\u9752\u3067\u3082\u3042\u308A\u307E\u305B\u3093\u3002",test:t=>!["red","blue"].includes(t.hat),reasoning:!0},{id:"xor-glasses-spots",text:"\u773C\u93E1\u304B\u6C34\u7389\u306E\u670D\u306E\u3069\u3061\u3089\u304B\u4E00\u65B9\u3060\u3051\u3067\u3059\u3002",test:t=>t.glasses!==(t.pattern==="dots"),reasoning:!0},{id:"xor-oval-stripes",text:"\u3060\u5186\u306E\u984D\u304B\u3057\u307E\u6A21\u69D8\u306E\u670D\u306E\u3069\u3061\u3089\u304B\u4E00\u65B9\u3060\u3051\u3067\u3059\u3002",test:t=>t.frame==="oval"!=(t.pattern==="stripes"),reasoning:!0},{id:"neither-yellow-purple",text:"\u5E3D\u5B50\u306F\u9EC4\u8272\u3067\u3082\u7D2B\u3067\u3082\u3042\u308A\u307E\u305B\u3093\u3002",test:t=>!["yellow","purple"].includes(t.hat),reasoning:!0},{id:"neither-cup-fan",text:"\u30AB\u30C3\u30D7\u3082\u6247\u5B50\u3082\u6301\u3063\u3066\u3044\u307E\u305B\u3093\u3002",test:t=>!["cup","fan"].includes(t.holding),reasoning:!0},{id:"neither-key-book",text:"\u9375\u3082\u672C\u3082\u6301\u3063\u3066\u3044\u307E\u305B\u3093\u3002",test:t=>!["key","book"].includes(t.holding),reasoning:!0}],k=(t,o)=>o.every(u=>u.test(t));function R(t,o,u){let x=[],l=[];if(u===1)for(let s=0;s<e.length;s++)for(let g=s+1;g<e.length;g++)for(let y=g+1;y<e.length;y++)l.push([e[s],e[g],e[y]]);else for(let s=0;s<i.length;s++)for(let g=s+1;g<i.length;g++)for(let y=g+1;y<i.length;y++){let n=[i[s],i[g],i[y]],d=n.filter(_=>_.id.startsWith("xor-")).length;(u===2&&d===1||u===3&&d===2)&&l.push(n)}for(let s of l){let g=t.filter(y=>k(y,s));for(let y of g){let n=t.filter(_=>_===y||!k(_,s));if(n.length<o)continue;let d=s.map((_,T)=>n.filter(L=>L!==y&&s.every((z,N)=>N===T||z.test(L))&&!s[T].test(L)));d.some(_=>!_.length)||x.push({answer:y.id,clues:s,allowed:n,witnesses:d})}}return x}function p(t,o,u){let x=[w.find(s=>s.id===t.answer)];for(let s of t.witnesses)x.push(f(s)[0]);let l=[...new Map(x.map(s=>[s.id,s])).values()];return l.push(...f(t.allowed.filter(s=>!l.includes(s))).slice(0,o-l.length)),{level:u,answer:t.answer,clues:t.clues,candidates:f(l)}}let M=R(w,6,3),S="";function P(){for(let t of f(M)){let o=p(t,6,3),u=w.filter(l=>!o.candidates.includes(l)),x=f(R(u,6,2));for(let l of x.slice(0,30)){let s=p(l,6,2),g=u.filter(T=>!s.candidates.includes(T)),y=f(R(g,6,1));if(!y.length)continue;let d=[p(y[0],6,1),s,o],_=d.map(T=>T.answer).join(":");if(_!==S){for(let T of d){if(T.candidates.filter(L=>k(L,T.clues)).length!==1)throw Error("Ambiguous portrait clues");if(T.clues.some((L,z)=>T.candidates.filter(N=>T.clues.every((j,G)=>G===z||j.test(N))).length<2))throw Error("Redundant clue")}return S=_,d}}}throw Error("No valid three-level portrait set")}window.PortraitRules=Object.freeze({people:w,shuffle:f,makeDeck:P,allMatch:k,simple:e,reasoning:i})})(),(()=>{"use strict";let w=window.PortraitSound,f=2,v={counter:"\u30DF\u30B9",win:"\u304A\u898B\u4E8B\uFF01",lose:"\u60DC\u3057\u304B\u3063\u305F\uFF01",winCopy:"\u51683\u30B9\u30C6\u30FC\u30B8\u30AF\u30EA\u30A2\uFF01",loseCopy:"\u30DF\u30B9\u306F2\u56DE\u3002\u6700\u521D\u304B\u3089\u3084\u308A\u76F4\u305D\u3046\uFF01",again:"\u3082\u3046\u4E00\u5EA6\u904A\u3076",restart:"\u3082\u3046\u4E00\u5EA6",intro:"\u30D2\u30F3\u30C8\u3092\u8AAD\u3093\u3067<br>\u5F53\u3066\u306F\u307E\u308B\u4EBA\u3092\u9078\u307C\u3046\u3002<br>2\u56DE\u9593\u9055\u3048\u308B\u3068\u30B2\u30FC\u30E0\u7D42\u4E86\uFF01"};v.again=m.PLAY_AGAIN,v.restart=m.TRY_AGAIN;let e=a=>document.getElementById(a),i=e("stage"),{people:k,shuffle:R,makeDeck:p}=window.PortraitRules,M=[m.PORTRAITS,m.PORTRAITS_A,m.PORTRAITS_B,m.TEAPOT_PORTRAIT],S=new URLSearchParams(location.search),P=S.get("psession"),t=parent!==window&&S.get("phost")==="1"&&/^[a-f0-9]{32}$/.test(P||"");document.documentElement.dataset.hosted=String(t);let o=!0,u=!0,x=!1,l=!1,s="intro",g=!t,y=!1,n=0,d=null,_=!1,T=0,L=[],z=R(k).slice(0,6),N=0,j="",G=0,O=null,B=0,Q=0,Z=!1,D=a=>{t&&parent.postMessage({channel:"playable-host",version:1,type:a,session:P,...a==="ready"?{capabilities:["activity-v1"]}:{}},location.origin)};function J(){let a=getComputedStyle(document.body),r=parseFloat(a.paddingTop)||0,b=parseFloat(a.paddingBottom)||0,E=parseFloat(a.paddingLeft)||0,F=parseFloat(a.paddingRight)||0,$=Math.min((innerWidth-E-F)/390,(innerHeight-r-b)/598,1.5);document.documentElement.style.setProperty("--stage-scale",$);let ue=r+(innerHeight-r-b-598*$)/2;i.querySelector("header").style.top=Math.max(30,(40+r-ue)/$)+"px",i.style.left=`${E+(innerWidth-E-F)/2}px`,i.style.top=`${r+(innerHeight-r-b)/2}px`}function Y(){clearTimeout(O),O=null,Z=!1,B=0,e("celebration").setAttribute("hidden","")}function le(){let a=g&&u&&o&&!document.hidden&&s==="playing"&&_;O!==null&&!a&&(B=Math.max(0,B-(performance.now()-Q)),clearTimeout(O),O=null),Z&&a&&O===null&&(Q=performance.now(),O=setTimeout(()=>{O=null,B=0,!(!g||document.hidden)&&(Z=!1,n===L.length-1?re():(n++,ae(),w.play("next_gallery")))},B))}function I(){w.setActive(g&&u&&o&&!document.hidden);let a=l&&o&&u&&!document.hidden&&(s==="intro"||g);i.className="is-"+s+(a?"":" is-paused"),i.dataset.state=s,i.dataset.outcome=j,i.dataset.round=String(n+1),i.dataset.solved=String(_),i.dataset.selection=d||"",i.dataset.mistakes=String(T),i.dataset.transition=Z?"pending":"idle",le()}function ee(){e("gallery").dataset.count=String(z.length),V(e("gallery"),z.map((a,r)=>`<button class="portrait" type="button" data-person="${a.id}" aria-label="\u3053\u306E\u7D75\u3092\u9078\u3076\u3000${a.description}" aria-pressed="false" style="--i:${r}" ${s==="intro"?"disabled":""}><span class="portrait-art" style="--px:${a.x}%;--py:${a.y}%;background-image:url('${a.art||M[a.sheet]}')${a.art?";background-size:100% 100%;background-position:center;clip-path:ellipse(47.5% 48.4% at 50% 50%)":""}" role="img" aria-label="${a.description}"></span><span class="check" aria-hidden="true">\u2713</span></button>`).join(""))}function te(){V(e("progress"),L.map((a,r)=>`<span class="progress-dot ${r<n||r===n&&_?"done":r===n?"current":""}" aria-label="\u30B9\u30C6\u30FC\u30B8 ${r+1}${r<n||r===n&&_?" \u30AF\u30EA\u30A2":r===n?" \u6311\u6226\u4E2D":""}"></span>`).join("")),e("progress").setAttribute("aria-label",`\u30B9\u30C6\u30FC\u30B8 ${n+1} / ${L.length}`)}function ae(){Y(),s="playing",d=null,_=!1,z=R(L[n].candidates),ee(),I(),te(),e("gallery").classList.remove("solved"),e("intro").hidden=!0,e("playing").hidden=!1,e("result").hidden=!0,e("progress").hidden=!1,V(e("clues"),L[n].clues.map(a=>`<p class="clue"><span class="clue-mark" aria-hidden="true"></span>${a.text}</p>`).join("")),e("feedback").textContent="",e("feedback").className="",e("confirm").hidden=!1,e("confirm").disabled=!0,e("confirm").textContent="\u7D75\u3092\u9078\u307C\u3046"}function X(){if(l){if(y){D("started");return}y=!0,N++,g=!0,s==="playing"&&L.length?I():H(),w.play("gallery_open"),D("started")}}function H(){w.reset(),Y(),n=0,T=0,j="",e("result-party").setAttribute("hidden",""),L=p(),ae()}function de(a){if(!(s!=="playing"||_||!g||document.hidden)){d!==a&&w.play("frame_select"),d=a,I(),e("feedback").textContent="",e("feedback").className="";for(let r of e("gallery").children)r.setAttribute("aria-pressed",String(r.dataset.person===a)),r.classList.remove("wrong");e("confirm").disabled=!1,e("confirm").textContent="\u6C7A\u5B9A"}}function ce(){if(s!=="playing"||!g||document.hidden||_||!d)return;let a=L[n],r=k.find(E=>E.id===d),b=e("gallery").querySelector(`[data-person="${d}"]`);if(a.answer!==d){if(T++,T>=f){re(!1,r);return}w.play("answer_wrong"),b.classList.remove("wrong"),b.offsetWidth,b.classList.add("wrong");let E=a.clues.findIndex(F=>!F.test(r));e("feedback").textContent=`\u30D2\u30F3\u30C8 ${E+1} \u3068\u4E00\u81F4\u3057\u307E\u305B\u3093\u3002`,e("feedback").className="warning",d=null,b.setAttribute("aria-pressed","false"),e("confirm").disabled=!0,e("confirm").textContent="\u5225\u306E\u7D75\u3092\u9078\u307C\u3046",I();return}w.play("answer_correct"),_=!0,b.classList.add("correct"),e("gallery").classList.add("solved");for(let E of e("gallery").children)E.disabled=!0;for(let E of e("clues").children)E.classList.add("matched");e("feedback").className="good",e("feedback").textContent="\u6B63\u89E3\uFF01",e("confirm").disabled=!0,e("confirm").hidden=!0,e("celebration").removeAttribute("hidden"),B=window.PortraitConfig.autoAdvanceMs,Z=!0,I(),te()}function re(a=!0,r=null){if(s==="result")return;Y(),s="result",d=null,j=a?"success":"failed",G=performance.now()+450,e("confirm").disabled=!0;for(let E of e("gallery").children)E.disabled=!0;e("result").dataset.outcome=j,e("result-title").textContent=a?v.win:v.lose,e("result-copy").textContent=a?v.winCopy:v.loseCopy,e("replay").textContent=a?v.again:v.restart;let b=e("result-art");b.removeAttribute("style"),!a&&r&&(b.style.backgroundImage=`url('${r.art||M[r.sheet]}')`,b.style.backgroundPosition=r.art?"center":`${r.x}% ${r.y}%`,b.style.backgroundSize=r.art?"100% 100%":"426.66667% 213.33333%",b.style.clipPath=r.frame==="oval"?"ellipse(49% 49% at 50% 50%)":"none"),a?e("result-party").removeAttribute("hidden"):e("result-party").setAttribute("hidden",""),I(),e("result").hidden=!1,w.play(a?"gallery_complete":"gallery_failed",!0),e("replay").focus({preventScroll:!0})}e("gallery").addEventListener("click",a=>{let r=a.target.closest("[data-person]");r&&de(r.dataset.person)}),e("confirm").addEventListener("click",ce),e("start").addEventListener("click",X),e("replay").addEventListener("click",()=>{s==="result"&&g&&!document.hidden&&performance.now()>=G&&(H(),w.play("gallery_open"))}),window.addEventListener("resize",J),document.addEventListener("visibilitychange",I),window.addEventListener("pagehide",()=>{u=!1,I()}),window.addEventListener("pageshow",()=>{u=!0,t||(g=!0),I()}),"IntersectionObserver"in window&&new IntersectionObserver(a=>{o=a[0].isIntersecting,I()}).observe(i),window.addEventListener("message",a=>{let r=a.data;!t||a.source!==parent||a.origin!==location.origin||(r==null?void 0:r.channel)!=="playable-host"||r.version!==1||r.session!==P||(r.type==="init"&&l&&D("ready"),r.type==="start"&&(g=!0,X(),I()),r.type==="activity"&&(g=!!r.active,I()))}),window.PortraitGame=Object.freeze({get state(){return{mode:s,ready:l,round:n,selection:d,solved:_,mistakes:T,active:g,startCount:N}}}),J(),I();let U={loading:"\u6E96\u5099\u4E2D\u2026",slow:"\u7D75\u3092\u8AAD\u307F\u8FBC\u3093\u3067\u3044\u307E\u3059\u2026",error:"\u7D75\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093\u3067\u3057\u305F\u3002",enter:"\u30B9\u30BF\u30FC\u30C8"};function se(a,r){return new Promise((b,E)=>{let F=setTimeout(()=>E(Error("Artwork loading timed out")),r);a.then($=>{clearTimeout(F),b($)},$=>{clearTimeout(F),E($)})})}async function pe(a){for(let r=0;r<2;r++)try{let b=new Image;if(b.decoding="async",b.src=a,await se(b.decode(),15e3),!b.naturalWidth)throw Error("Empty artwork");return}catch(b){if(r===1)throw b;await new Promise(E=>setTimeout(E,350))}}async function ne(){if(x||l)return;x=!0,e("load-retry").hidden=!0,e("load-label").textContent=U.loading,document.documentElement.dataset.sceneReady="false";let a=setTimeout(()=>{e("load-label").textContent=U.slow},8e3);try{await Promise.all([...M.map(pe),se(document.fonts.load('700 18px "Portrait Hand"'),15e3)]),ee(),await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))),l=!0,document.documentElement.dataset.sceneReady="true",e("scene-loading").hidden=!0,e("start").disabled=!1,e("start").textContent=U.enter,t?(H(),I(),D("ready")):X()}catch(r){e("load-label").textContent=U.error,e("load-retry").hidden=!1,document.documentElement.dataset.sceneReady="error",console.error(r)}finally{clearTimeout(a),x=!1}}e("load-retry").addEventListener("click",()=>{!x&&!l&&(w.play("gallery_open"),ne())}),ne()})()}catch(A){document.getElementById("load-label").textContent="\u7D75\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093\u3067\u3057\u305F\u3002",c.hidden=!1,console.error(A)}finally{clearTimeout(h),W=!1}}document.getElementById("load-retry").addEventListener("click",()=>{window.PortraitGame||ie()});ie();{let c=document.createElement("style");c.textContent='@font-face{font-family:FloraJP;src:url("./assets/flora-jp.woff");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}body,button,input,textarea,select,h1,h2,h3{font-family:FloraJP,system-ui,sans-serif}html[lang=ja]{line-break:strict}',document.head.appendChild(c)}document.documentElement.lang="ja";})();
