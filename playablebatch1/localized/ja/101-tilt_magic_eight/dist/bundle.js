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

(()=>{{let a=document.createElement("style");a.setAttribute("data-locale-font","ja"),a.textContent='@font-face{font-family:"Arial";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"Playable JP";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"Playful";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"UIBody";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}html,body{font-family:"Playable JP",sans-serif}html:lang(ja) button,html:lang(ja) input{line-height:1.4}',document.head.appendChild(a),document.documentElement.lang="ja"}function ce(a,K){if(!a)throw new Error("Game mount target is missing");let h=String(K??""),N=B=>B.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(m,A)=>{if(A[0]==="#"){let P=A[1].toLowerCase()==="x",q=parseInt(A.slice(P?2:1),P?16:10);return q>0&&q<=1114111?String.fromCodePoint(q):"\uFFFD"}return{amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0"}[A.toLowerCase()]||m});for(;a.firstChild;)a.removeChild(a.firstChild);let S=[{element:a,tag:"",svg:a.namespaceURI==="http://www.w3.org/2000/svg"}],z=/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i,k=0;for(;k<h.length;){if(h.startsWith("<!--",k)){let x=h.indexOf("-->",k+4);k=x<0?h.length:x+3;continue}if(h[k]!=="<"){let x=h.indexOf("<",k),U=x<0?h.length:x;S[S.length-1].element.appendChild(document.createTextNode(N(h.slice(k,U)))),k=U;continue}let B=k+1,m="";for(;B<h.length;B++){let x=h[B];if(m)x===m&&(m="");else if(x==='"'||x==="'")m=x;else if(x===">")break}if(B>=h.length)throw new Error("Incomplete game markup");let A=h.slice(k+1,B);if(k=B+1,/^\s*!/.test(A))continue;let P=/^\s*\/\s*([\w:-]+)/.exec(A);if(P){for(let x=S.length-1;x>0;x--)if(S[x].tag.toLowerCase()===P[1].toLowerCase()){S.length=x;break}continue}let q=/^\s*([\w:-]+)/.exec(A);if(!q)throw new Error("Invalid game markup");let O=q[1],D=S[S.length-1],H=O.toLowerCase()==="svg"||D.svg&&D.tag.toLowerCase()!=="foreignobject",_=H?document.createElementNS("http://www.w3.org/2000/svg",O):document.createElement(O),ee=A.slice(q[0].length).replace(/\/\s*$/,""),J=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,G;for(;G=J.exec(ee);){let x=G[1],U=N(G[2]??G[3]??G[4]??"");_.setAttribute(x,U)}D.element.appendChild(_),!z.test(O)&&!/\/\s*$/.test(A)&&S.push({element:_,tag:O,svg:H})}return h}document.documentElement.lang="ja";(()=>{"use strict";var ae;let a=document.getElementById("root"),K=(n,t,i)=>Math.max(t,Math.min(i,n)),h=!0,N=!1,S=[];function z(n,t,i,s){n.addEventListener(t,i,s),S.push(()=>n.removeEventListener(t,i,s))}function k(n){let t=document.createElement("style");t.textContent="*{box-sizing:border-box}html,body,#root{margin:0;width:100%;height:100%;overflow:hidden;-webkit-tap-highlight-color:transparent}body{font-family:Arial,sans-serif}button{font:inherit;cursor:pointer;touch-action:manipulation}button:focus-visible{outline:3px solid #8ec5ff;outline-offset:4px}.guide{position:absolute;z-index:8;left:25px;right:25px;top:33%;text-align:center;font-size:18px;font-weight:700;line-height:1.35;pointer-events:none;animation:guide-breathe 2s ease-in-out infinite;transition:opacity .25s}.guide.gone{opacity:0;visibility:hidden}@keyframes guide-breathe{50%{opacity:.65;transform:scale(.975)}}.sensor{position:absolute;z-index:10;bottom:25px;left:50%;transform:translateX(-50%);border:1px solid currentColor;border-radius:24px;background:#ffffff10;color:inherit;padding:10px 19px;font-size:13px;white-space:nowrap;min-height:40px}.sensor[hidden]{display:none}@media(prefers-reduced-motion:reduce){.guide{animation:none!important}}"+n,document.head.append(t)}function B(){var n;(n=a.querySelector(".guide"))==null||n.classList.add("gone")}let m;function A(){try{m||(m=new(window.AudioContext||window.webkitAudioContext)),m.state==="suspended"&&m.resume().catch(()=>{})}catch{}}function P(n=400,t=.1,i=.15,s="sine",e=0){if(!(!m||!h))try{let c=m.currentTime,o=m.createOscillator(),y=m.createGain();o.type=s,o.frequency.setValueAtTime(n,c),e&&o.frequency.exponentialRampToValueAtTime(Math.max(20,e),c+t),y.gain.setValueAtTime(1e-4,c),y.gain.exponentialRampToValueAtTime(i,c+.008),y.gain.exponentialRampToValueAtTime(1e-4,c+t),o.connect(y),y.connect(m.destination),o.start(c),o.stop(c+t+.02),o.onended=()=>{o.disconnect(),y.disconnect()}}catch{}}function q({gyro:n=!1,shake:t=!1,onTilt:i=()=>{},onShake:s=()=>{}}={}){let e=window.tt,c=!1,o=!1,y=!1,l=null,f=null,g=0,u=0,j=-2e3,L=-2e3,w={x:0,y:0,yaw:0,pitch:0,roll:0,received:!1},M=(r,p)=>Math.atan2(Math.sin(r-p),Math.cos(r-p));function d(r){if(!h||!r||r.result===-1)return;let p=Number(r.pitch??r.x)||0,b=Number(r.yaw??r.y)||0,v=Number(r.roll??r.z)||0;l||(l={pitch:p,yaw:b,roll:v}),w.pitch=p,w.yaw=b,w.roll=v,w.x=K(M(v,l.roll)/.42,-1,1),w.y=K(M(p,l.pitch)/.42,-1,1),Math.abs(w.x)<.025&&(w.x=0),Math.abs(w.y)<.025&&(w.y=0),w.received=!0,i(w)}function E(r){if(!h||!r)return;let p={x:Number(r.x)||0,y:Number(r.y)||0,z:Number(r.z)||0};f||(f={...p});let b=Math.max(.1,Math.hypot(f.x,f.y,f.z)),v=Math.hypot(p.x-f.x,p.y-f.y,p.z-f.z)/b;for(let V of["x","y","z"])f[V]=f[V]*.82+p[V]*.18;if(g++<5)return;let I=performance.now();I-L<1300||(I-j>1400&&(u=0),v>.55&&I-j>200&&(j=I,u++,u>=2&&(u=0,L=I,s())))}function F(r,p=!1){let b=a.querySelector(".sensor");b&&(b.textContent=r,b.hidden=p)}function $(){if(!(c||!h)){if(c=!0,l=null,f=null,g=0,n&&(e!=null&&e.startGyroscope)&&(e!=null&&e.onGyroscopeChange)&&(o=!0,e.onGyroscopeChange(d),e.startGyroscope({interval:50,fail:()=>{o=!1,c=!1,F("\u50BE\u304D\u64CD\u4F5C\u3092\u30AA\u30F3")}})),t&&(e!=null&&e.startAccelerometer)&&(e!=null&&e.onAccelerometerChange)&&e.startAccelerometer({success:()=>{y=!0,e.onAccelerometerChange(E)},fail:()=>{c=!1,F("\u50BE\u304D\u64CD\u4F5C\u3092\u30AA\u30F3")}}),n&&!o||!n&&t&&!(e!=null&&e.startAccelerometer)){c=!1,F("\u50BE\u304D\u64CD\u4F5C\u3092\u5229\u7528\u3067\u304D\u307E\u305B\u3093");return}F("\u50BE\u304D\u64CD\u4F5C\u30AA\u30F3",!0)}}function T(){var r,p,b,v;c=!1,o&&((r=e==null?void 0:e.offGyroscopeChange)==null||r.call(e,d),(p=e==null?void 0:e.stopGyroscope)==null||p.call(e,{}),o=!1),y&&((b=e==null?void 0:e.offAccelerometerChange)==null||b.call(e,E),(v=e==null?void 0:e.stopAccelerometer)==null||v.call(e),y=!1),w.x=0,w.y=0,l=null,f=null}let Y=a.querySelector(".sensor");return Y&&z(Y,"click",r=>{r.stopPropagation(),A(),$()}),z(window,"pagehide",T),z(document,"visibilitychange",()=>{document.hidden&&T()}),z(window,"message",r=>{var p;r.source!==parent||((p=r.data)==null?void 0:p.type)!=="playable-active"||(h=r.data.active===!0,h||(T(),m==null||m.suspend().catch(()=>{})))}),{state:w,start:$,stop:T,recenter(){l=null}}}function O(n){let t=390,i=598,s=n.getContext("2d");function e(){let c=n.getBoundingClientRect();t=Math.max(1,c.width),i=Math.max(1,c.height);let o=Math.min(2,window.devicePixelRatio||1);n.width=Math.round(t*o),n.height=Math.round(i*o),s.setTransform(o,0,0,o,0,0)}return e(),z(window,"resize",e),{ctx:s,get W(){return t},get H(){return i}}}function D(n){let t=0;function i(s){if(N)return;let e=Math.min(.034,(s-(t||s))/1e3);t=s,document.hidden||n(h?e:0,s/1e3),requestAnimationFrame(i)}requestAnimationFrame(i)}z(window,"pagehide",()=>{N=!0,S.splice(0).forEach(n=>n()),m==null||m.close().catch(()=>{})});let H={};function _(n,t){return H[n]??t}async function ee(n=()=>{}){let t,i=new AbortController;try{t=setTimeout(()=>i.abort(),1800);let s=await fetch("./game.config.json",{signal:i.signal});if(!s.ok)throw new Error("\u8A2D\u5B9A\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093");let e=await s.json();for(let c of["texts","tweaks","images"])for(let o of Array.isArray(e[c])?e[c]:[])o&&typeof o.id=="string"&&(H[o.id]=c==="images"?o.path:o.value);n(),a.dataset.config="loaded"}catch{a.dataset.config="defaults"}finally{clearTimeout(t)}}k("body{color:#c9cce2;background:#080d1d}.magic{width:100%;height:100%;position:relative;overflow:hidden;background:radial-gradient(ellipse at 50% 42%,#1a2144 0,#10142c 37%,#080c17 80%)}.stars{position:absolute;inset:0;background-image:radial-gradient(#a9b8e54d .8px,transparent .9px);background-size:91px 83px;opacity:.35}.orb{position:absolute;top:42%;left:50%;width:87%;max-width:440px;aspect-ratio:1;transform:translate(-50%,-50%);border-radius:50%;border:0;background:radial-gradient(ellipse at 48% 7%,#4e5653 0,transparent 27%),radial-gradient(ellipse at 50% 30%,#1e2527,#080e11 65%,#1a2225 85%,#05080a 100%);box-shadow:inset 3px 1px 4px #afbfbe5c,inset -2px -1px 4px #d1efff3b,0 12px 24px #0009}.orb:before{content:'';position:absolute;inset:2%;border-radius:50%;background:radial-gradient(ellipse at 50% -8%,#edf6e4d9 0,transparent 24%);clip-path:polygon(21% 0,80% 0,72% 11%,28% 11%);filter:blur(1px)}.orb:after{content:'';position:absolute;inset:0;border-radius:50%;box-shadow:inset 7px -1px 7px -5px #399aff,inset -7px -1px 7px -5px #6091ff;pointer-events:none}.seam{position:absolute;top:49%;left:0;right:0;height:2px;background:linear-gradient(90deg,#707c7766,transparent 25%,transparent 75%,#707c7766);box-shadow:0 2px 2px #000}.rim{position:absolute;width:64%;height:64%;left:18%;top:19%;border-radius:50%;padding:8px;background:conic-gradient(from 20deg,#5e696e,#b6c6d2,#596b74,#dce5e9,#4f626b,#d9e8ea,#697578);box-shadow:0 0 0 3px #373f43,0 4px 9px #0008}.window{display:block;height:100%;width:100%;position:relative;border-radius:50%;background:radial-gradient(ellipse at 50% 55%,#111e3d,#080e18 74%);box-shadow:inset 0 3px 10px #000;overflow:hidden}.triangle{position:absolute;left:14%;top:24%;width:72%;height:64%;clip-path:polygon(0 0,100% 0,50% 100%);background:linear-gradient(150deg,#86aaff,#557af5 35%,#263bba);filter:drop-shadow(0 0 3px #527aff);transition:opacity .4s,transform .7s}.triangle:before{content:'';position:absolute;inset:2px;clip-path:polygon(0 0,100% 0,50% 100%);background:linear-gradient(150deg,#7297ff,#4564e0 45%,#253091)}.answer{position:absolute;top:9%;left:13%;width:74%;color:#edf6ff;text-align:center;font:800 clamp(9px,2.8vw,14px)/1.35 Arial,sans-serif;letter-spacing:.5px;text-shadow:0 1px 4px #b3d7ff}.answer.initial{font-size:30px}.magic.thinking .triangle{opacity:.08;transform:translateY(15px) rotate(-20deg)}.magic.thinking .orb{animation:orb-shake .55s ease-in-out 2}.magic .guide{top:75%;font-weight:500;font-size:15px}.magic .sensor{bottom:35px;color:#b3b8d4}.status{position:absolute;top:76%;left:30px;right:30px;text-align:center;font-size:14px;color:#8994b5;pointer-events:none}@keyframes orb-shake{25%{transform:translate(-53%,-52%) rotate(-5deg)}75%{transform:translate(-47%,-48%) rotate(5deg)}}"),ce(a,'<div class="magic"><div class="stars"></div><button class="orb" aria-label="\u9B54\u6CD5\u306E\u30DC\u30FC\u30EB\u3092\u632F\u308D\u3046"><span class="seam"></span><span class="rim"><span class="window"><span class="triangle"><span class="answer initial">?</span></span></span></span></button><div class="guide">\u632F\u308B\u304B\u30BF\u30C3\u30D7\u3057\u3066\u7B54\u3048\u3092\u805E\u3053\u3046</div><div class="status" aria-live="polite"></div><button class="sensor">\u30B7\u30A7\u30A4\u30AF\u3092\u30AA\u30F3</button></div>');let J=["\u304D\u3063\u3068\u305D\u3046\u306A\u308B","\u9593\u9055\u3044\u306A\u3044","\u3082\u3061\u308D\u3093\u3001\u30A4\u30A8\u30B9","\u4FE1\u3058\u3066\u5927\u4E08\u592B","\u305F\u3076\u3093\u3001\u30A4\u30A8\u30B9","\u305D\u306E\u53EF\u80FD\u6027\u306F\u9AD8\u3044","\u826F\u3044\u4E88\u611F","\u30A4\u30A8\u30B9","\u7B54\u3048\u306F\u30A4\u30A8\u30B9\u306E\u3088\u3046\u3060","\u3042\u3068\u3067\u805E\u3044\u3066\u307F\u3066","\u4ECA\u306F\u79D8\u5BC6\u306B\u3057\u3066\u304A\u3053\u3046","\u4ECA\u306F\u307E\u3060\u898B\u3048\u306A\u3044","\u96C6\u4E2D\u3057\u3066\u3001\u3082\u3046\u4E00\u5EA6","\u671F\u5F85\u3057\u3059\u304E\u306A\u3044\u3067","\u7B54\u3048\u306F\u30CE\u30FC","\u3069\u3046\u3084\u3089\u30CE\u30FC\u306E\u3088\u3046\u3060","\u96F2\u884C\u304D\u304C\u602A\u3057\u3044","\u3061\u3087\u3063\u3068\u96E3\u3057\u305D\u3046","\u3088\u304F\u898B\u3048\u306A\u3044\u3001\u3082\u3046\u4E00\u5EA6","\u305D\u306E\u901A\u308A\u306B\u306A\u308B"],G=a.querySelector(".orb"),x=a.querySelector(".magic"),U=a.querySelector(".answer"),oe=a.querySelector(".status");function re(n,t,i,s){let e=String(n).trim().split(/\s+/),c=Math.max(4,t*.028),o=Math.max(3,i*.065),y=null;for(let l=Math.floor(Math.min(t*.66,i*.72));l>=8;l--){let f=s("\xC1\xC9\xCC\xD4\xD9gj",l),g=f.ascent,u=f.descent,j=l*1.12,L=new Map,w=(d,E)=>{let F=d+":"+E;return L.has(F)||L.set(F,s(e.slice(d,E).join(" "),l).width),L.get(F)},M=null;for(let d=1;d<=Math.min(6,e.length);d++){let E=function($,T){let Y=o+g+T*j,r=Y+u+1,p=t*(1-r/i)-c*2,b=null;for(let v=$+1;v<=e.length-(d-T-1);v++){let I=w($,v);if(I>p)break;let V={text:e.slice($,v).join(" "),x:t/2,y:Y,width:I,available:p};if(T===d-1){if(v!==e.length)continue;let W={lines:[V],score:I/Math.max(1,p)};(!b||W.score>b.score)&&(b=W)}else{let W=E(v,T+1);if(!W)continue;let se={lines:[V,...W.lines],score:I/Math.max(1,p)+W.score};(!b||se.score>b.score)&&(b=se)}}return b};if(o+g+u+(d-1)*j>i*.88)continue;let F=E(0,0);F&&(!M||F.score/F.lines.length>M.score/M.lines.length)&&(M=F)}if(M){let d={size:l,ascent:g,descent:u,lines:M.lines};if(l>=12)return d;y||(y=d)}}for(let l=Math.floor(Math.min(t*.35,i*.5));l>=8;l--){let f=s("\xC1\xC9\xCC\xD4\xD9gj",l),g=[],u=String(n).trim(),j=0;for(;u&&j<10;){let L=o+f.ascent+j*l*1.12,w=L+f.descent+1;if(w>i*.88)break;let M=t*(1-w/i)-c*2,d=0;for(;d<u.length&&s(u.slice(0,d+1),l).width<=M;)d++;if(!d)break;let E=u.lastIndexOf(" ",d);d<u.length&&E>=Math.floor(d*.65)&&(d=E);let F=u.slice(0,d).trimEnd();g.push({text:F,x:t/2,y:L,width:s(F,l).width,available:M}),u=u.slice(d).trimStart(),j++}if(!u)return{size:l,ascent:f.ascent,descent:f.descent,lines:g}}return y||{size:8,ascent:8,descent:2,lines:[{text:String(n),x:t/2,y:o+8,width:s(String(n),8).width}]}}let Q="?",te=document.createElement("canvas").getContext("2d");function X(n=Q){Q=String(n);let t=U.parentElement,i=t.clientWidth,s=t.clientHeight;if(!i||!s||!te)return;let e=getComputedStyle(U).fontFamily;function c(f,g){te.font=`700 ${g}px ${e}`;let u=te.measureText(f);return{width:Math.max(u.width,(u.actualBoundingBoxLeft||0)+(u.actualBoundingBoxRight||0)),ascent:u.actualBoundingBoxAscent||g*.85,descent:Math.max(1,u.actualBoundingBoxDescent||g*.2)}}let o=re(Q,i,s,c),y="http://www.w3.org/2000/svg",l=document.createElementNS(y,"svg");l.setAttribute("viewBox",`0 0 ${i} ${s}`),l.setAttribute("aria-hidden","true");for(let f of o.lines){let g=document.createElementNS(y,"text");g.setAttribute("x",String(f.x)),g.setAttribute("y",String(f.y)),g.setAttribute("text-anchor","middle"),g.setAttribute("font-size",String(o.size)),g.setAttribute("font-family",e),g.setAttribute("font-weight","700"),g.textContent=f.text,l.append(g)}U.replaceChildren(l),U.setAttribute("aria-label",Q),U.dataset.fontSize=String(o.size),U.dataset.lines=String(o.lines.length)}k("#root .triangle .answer{inset:0;width:100%;height:100%;font-family:UIBody,Arial,sans-serif;font-weight:700;letter-spacing:0;line-height:1;text-wrap:initial;pointer-events:none}#root .triangle .answer svg{display:block;width:100%;height:100%;overflow:visible;fill:currentColor}"),X(),z(window,"resize",()=>X());let R=typeof ResizeObserver=="function"?new ResizeObserver(()=>X()):null;R==null||R.observe(U.parentElement),z(window,"pagehide",()=>R==null?void 0:R.disconnect()),(ae=document.fonts)==null||ae.ready.then(()=>{N||X()});let C="ready",Z=0,ie=-1,le=q({shake:!0,onShake:ne});function ne(){C==="thinking"||C==="settling"||!h||(A(),le.start(),B(),C="thinking",Z=0,x.classList.add("thinking"),oe.textContent="",a.dataset.phase=C,P(140,.35,.09,"sine",70))}z(G,"click",ne),z(window,"keydown",n=>{n.code==="Space"&&(n.preventDefault(),ne())}),D(n=>{if(!(C==="ready"||C==="answered")){if(Z+=n,C==="thinking"&&Z>1.15){let t=Math.floor(Math.random()*J.length);t===ie&&(t=(t+1)%J.length),ie=t,U.classList.remove("initial"),X(J[t]),x.classList.remove("thinking"),C="settling",a.dataset.phase=C,P(520,.4,.08,"sine",780)}C==="settling"&&Z>2.1&&(C="answered",a.dataset.phase=C,oe.textContent="\u3082\u3046\u4E00\u5EA6\u632F\u308B")}}),ee(()=>{a.querySelector(".guide").textContent=String(_("GUIDE","\u632F\u308B\u304B\u30BF\u30C3\u30D7\u3057\u3066\u7B54\u3048\u3092\u805E\u3053\u3046"))})})();(()=>{let a=document.createElement("style");a.dataset.batch3Ui="20261116",a.textContent=`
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

.magic .guide{font:700 18px/1.4 UIBody,system-ui,sans-serif;top:75%;color:#d7e0ff}
.magic .sensor{bottom:50px;min-height:44px;padding:10px 20px;font-size:14px;background:#ffffff0e;border-color:#9cafd566}
.magic .status{top:80%;bottom:auto;font-size:14px;line-height:1.4;color:#aebadd}
.answer{font-family:UIBody,system-ui,sans-serif;font-size:clamp(12px,3vw,14px);line-height:1.3;letter-spacing:0;left:8%;width:84%;text-wrap:balance}
.answer.initial{font-size:28px}
`,document.head.append(a)})();})();
