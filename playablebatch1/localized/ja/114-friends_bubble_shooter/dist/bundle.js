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

(()=>{{let r=document.createElement("style");r.setAttribute("data-locale-font","ja"),r.textContent='@font-face{font-family:"Arial";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"Playable JP";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"Playful";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"UIBody";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}html,body{font-family:"Playable JP",sans-serif}html:lang(ja) button,html:lang(ja) input{line-height:1.4}',document.head.appendChild(r),document.documentElement.lang="ja"}function ze(r,J){if(!r)throw new Error("Game mount target is missing");let m=String(J??""),_=F=>F.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(M,v)=>{if(v[0]==="#"){let p=v[1].toLowerCase()==="x",u=parseInt(v.slice(p?2:1),p?16:10);return u>0&&u<=1114111?String.fromCodePoint(u):"\uFFFD"}return{amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0"}[v.toLowerCase()]||M});for(;r.firstChild;)r.removeChild(r.firstChild);let U=[{element:r,tag:"",svg:r.namespaceURI==="http://www.w3.org/2000/svg"}],K=/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i,x=0;for(;x<m.length;){if(m.startsWith("<!--",x)){let c=m.indexOf("-->",x+4);x=c<0?m.length:c+3;continue}if(m[x]!=="<"){let c=m.indexOf("<",x),S=c<0?m.length:c;U[U.length-1].element.appendChild(document.createTextNode(_(m.slice(x,S)))),x=S;continue}let F=x+1,M="";for(;F<m.length;F++){let c=m[F];if(M)c===M&&(M="");else if(c==='"'||c==="'")M=c;else if(c===">")break}if(F>=m.length)throw new Error("Incomplete game markup");let v=m.slice(x+1,F);if(x=F+1,/^\s*!/.test(v))continue;let p=/^\s*\/\s*([\w:-]+)/.exec(v);if(p){for(let c=U.length-1;c>0;c--)if(U[c].tag.toLowerCase()===p[1].toLowerCase()){U.length=c;break}continue}let u=/^\s*([\w:-]+)/.exec(v);if(!u)throw new Error("Invalid game markup");let P=u[1],h=U[U.length-1],L=P.toLowerCase()==="svg"||h.svg&&h.tag.toLowerCase()!=="foreignobject",I=L?document.createElementNS("http://www.w3.org/2000/svg",P):document.createElement(P),q=v.slice(u[0].length).replace(/\/\s*$/,""),N=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,k;for(;k=N.exec(q);){let c=k[1],S=_(k[2]??k[3]??k[4]??"");I.setAttribute(c,S)}h.element.appendChild(I),!K.test(P)&&!/\/\s*$/.test(v)&&U.push({element:I,tag:P,svg:L})}return m}document.documentElement.lang="ja";(()=>{"use strict";let r=document.getElementById("root"),J=(e,t,n)=>Math.max(t,Math.min(n,e)),m=(e,t)=>e+Math.random()*(t-e),_=e=>e[Math.floor(Math.random()*e.length)],U=e=>e[e.length-1],K=e=>{for(let t=e.length-1;t>0;t--){let n=Math.floor(Math.random()*(t+1));[e[t],e[n]]=[e[n],e[t]]}return e},x=[],F=[],M=!0,v=!1,p;function u(e,t,n,i){e.addEventListener(t,n,i),x.push(()=>e.removeEventListener(t,n,i))}function P(e,t,n="#faf8f1"){let i=document.createElement("style");i.textContent="@font-face{font-family:Playful;src:url('./assets/playful.woff2')}*{box-sizing:border-box}html,body,#root{width:100%;height:100%;margin:0;overflow:hidden}body{font-family:Arial,sans-serif;color:#24252a;-webkit-tap-highlight-color:transparent}button{font:inherit;border:0;cursor:pointer;touch-action:manipulation;min-height:42px;color:inherit}button:disabled{opacity:.4;cursor:default}button:focus-visible{outline:3px solid #5ca1d5;outline-offset:4px}.fit{position:absolute;width:390px;height:598px;transform-origin:0 0;overflow:hidden}canvas.stage{display:block;width:390px;height:598px;touch-action:none}.hud{position:absolute;left:30px;right:30px;top:28px;display:flex;justify-content:space-between;align-items:center;z-index:6;font-size:28px;font-weight:700;pointer-events:none}.hud.center{justify-content:center}.guide{position:absolute;z-index:9;top:185px;left:30px;right:30px;text-align:center;font-size:18px;font-weight:700;line-height:1.4;pointer-events:none;animation:breathe 2.2s ease-in-out infinite;transition:opacity .22s}.guide.gone{opacity:0;visibility:hidden}.pill{padding:11px 22px;background:#26262a;color:#fff;border-radius:26px;font-size:15px;font-weight:700}.quiet{background:transparent;color:inherit;border:1px solid #24252a40}.bottom{position:absolute;left:30px;right:30px;bottom:32px;display:flex;gap:10px;justify-content:center;align-items:center;z-index:8}.capability{font-size:13px;padding:9px 17px;border:1px solid #25252a25;border-radius:24px;background:#ffffffcf;min-height:40px}.status{position:absolute;left:30px;right:30px;bottom:82px;z-index:8;text-align:center;font-size:12px;color:#777;pointer-events:none}.modal{position:absolute;inset:0;z-index:30;background:#22242c33;display:grid;place-items:center;padding:30px}.modal[hidden]{display:none}.result{width:100%;max-width:320px;border-radius:22px;padding:32px 22px;background:#fffcf3;text-align:center;box-shadow:0 12px 50px #0002}.result h2{font-size:24px;line-height:1.2;margin:0 0 13px}.result .value{font-size:48px;font-weight:800;margin:12px 0}.result p{font-size:15px;line-height:1.5}.result button{margin-top:14px}.smallcaps{font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase}.flash{position:absolute;inset:0;z-index:25;background:white;pointer-events:none;opacity:0}.flash.fire{animation:flash .35s ease-out}@keyframes flash{from{opacity:.95}to{opacity:0}}@keyframes breathe{50%{opacity:.66;transform:scale(.975)}}@media(prefers-reduced-motion:reduce){.guide{animation:none}}"+e,document.head.append(i),r.style.background=n,ze(r,'<div class="fit">'+t+"</div>");let a=r.querySelector(".fit");function s(){let o=r.getBoundingClientRect(),l=Math.min(o.width/390,o.height/598);a.style.transform=`translate(${(o.width-390*l)/2}px,${(o.height-598*l)/2}px) scale(${l})`,r.dataset.layout=`${Math.round(o.width)}x${Math.round(o.height)}`}s(),u(window,"resize",s)}function h(e){return r.querySelector(e)}function L(){var e;(e=h(".guide"))==null||e.classList.add("gone")}function I(e){r.dataset.phase=e}function q(){N(),L()}function N(){try{p||(p=new(window.AudioContext||window.webkitAudioContext)),p.state==="suspended"&&p.resume().catch(()=>{})}catch{}}function k(e=450,t=.08,n=.18,i="sine",a=0){if(!(!p||!M))try{let s=p.createOscillator(),o=p.createGain(),l=p.currentTime;s.type=i,s.frequency.setValueAtTime(e,l),a&&s.frequency.exponentialRampToValueAtTime(Math.max(30,a),l+t),o.gain.setValueAtTime(.001,l),o.gain.exponentialRampToValueAtTime(n,l+.006),o.gain.exponentialRampToValueAtTime(.001,l+t),s.connect(o),o.connect(p.destination),s.start(l),s.stop(l+t+.02),s.onended=()=>{s.disconnect(),o.disconnect()}}catch{}}function c(){k(523,.12,.18),setTimeout(()=>k(784,.17,.16),100)}function S(){k(180,.22,.18,"triangle",65)}function le(e){let t=0;function n(i){if(v)return;let a=Math.min(.035,(i-(t||i))/1e3);t=i,document.hidden||e(M?a:0,i/1e3),requestAnimationFrame(n)}requestAnimationFrame(n)}function fe(){let e=h("canvas.stage"),t=e.getContext("2d"),n=Math.min(2,window.devicePixelRatio||1);return e.width=390*n,e.height=598*n,t.scale(n,n),{canvas:e,ctx:t}}function H(e,t=h("canvas.stage")){let n=t.getBoundingClientRect();return{x:(e.clientX-n.left)*390/n.width,y:(e.clientY-n.top)*598/n.height}}function pe(e,t,n,i,a,s){s=Math.min(Math.abs(i)/2,Math.abs(a)/2,s),e.moveTo(t+s,n),e.lineTo(t+i-s,n),e.quadraticCurveTo(t+i,n,t+i,n+s),e.lineTo(t+i,n+a-s),e.quadraticCurveTo(t+i,n+a,t+i-s,n+a),e.lineTo(t+s,n+a),e.quadraticCurveTo(t,n+a,t,n+a-s),e.lineTo(t,n+s),e.quadraticCurveTo(t,n,t+s,n),e.closePath()}function ce(e,t,n,i,a,s,o,l){e.beginPath(),pe(e,t,n,i,a,s),o&&(e.fillStyle=o,e.fill()),l&&(e.strokeStyle=l,e.stroke())}function Z(e,t,n,i,a,s){e.beginPath(),e.arc(t,n,Math.max(.01,i),0,Math.PI*2),a&&(e.fillStyle=a,e.fill()),s&&(e.strokeStyle=s,e.stroke())}function Q(e,t,n,i,a,s,o=2){e.beginPath(),e.moveTo(t,n),e.lineTo(i,a),e.strokeStyle=s,e.lineWidth=o,e.stroke()}function ee(e,t,n,i,a=18,s="#25252a",o="UIBody",l="center"){e.font=`700 ${a}px ${o}`,e.fillStyle=s,e.textAlign=l,e.textBaseline="middle",e.fillText(t,n,i)}let te=[];function W(e){let t=e.split("/").pop().replace(/\.[^.]+$/,"").replace(/[^a-zA-Z0-9]/g,"_").toUpperCase();return String(G(t,e))}function Ae(e){let t=new Image;return t.onerror=()=>{r.dataset.assetIssue="image"},t.src=W(e),te.push({im:t,path:e}),t}function de(e,t,n,i,a,s){if(!t||!t.width)return;let o=t.videoWidth||t.width,l=t.videoHeight||t.height;if(!o||!l)return;let y=Math.max(a/o,s/l);e.save(),e.beginPath(),e.rect(n,i,a,s),e.clip(),e.drawImage(t,n+(a-o*y)/2,i+(s-l*y)/2,o*y,l*y),e.restore()}function ue(e,t,n,i,a){e.save(),e.beginPath(),e.arc(n,i,a,0,Math.PI*2),e.clip(),de(e,t,n-a,i-a,a*2,a*2),e.restore()}function he(e,t,n,i){let a=h(".modal");if(!a)return;a.hidden=!1,a.querySelector("h2").textContent=e,a.querySelector(".value").textContent=t,a.querySelector("p").textContent=n;let s=a.querySelector("button");s.onclick=()=>{a.hidden=!0,q(),i()},I("result")}function ge(e="\u3082\u3046\u4E00\u5EA6\u904A\u3076"){return`<div class="modal" hidden><section class="result"><h2></h2><div class="value"></div><p></p><button class="pill">${e}</button></section></div>`}function Pe(){let e=h(".flash");e&&(e.classList.remove("fire"),e.offsetWidth,e.classList.add("fire"))}let me=[];function ne(e){M=e,e||p==null||p.suspend().catch(()=>{});for(let t of me)t(e)}u(window,"message",e=>{var t;e.source===parent&&((t=e.data)==null?void 0:t.type)==="playable-active"&&ne(e.data.active===!0)}),u(document,"visibilitychange",()=>{ne(!document.hidden)}),u(window,"pagehide",()=>{v=!0,x.splice(0).forEach(e=>e()),F.splice(0).forEach(e=>e()),p==null||p.close().catch(()=>{})});let oe={};function G(e,t){return oe[e]??t}async function ye(e=()=>{}){let t=new AbortController,n=setTimeout(()=>t.abort(),1600);try{let i=await fetch("./game.config.json",{signal:t.signal});if(!i.ok)throw Error("\u8A2D\u5B9A\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093");let a=await i.json();for(let s of["texts","tweaks","images"])for(let o of a[s]||[])oe[o.id]=s==="images"?o.path:o.value;for(let s of te){let o=W(s.path);s.im.getAttribute("src")!==o&&(s.im.src=o)}for(let s of r.querySelectorAll('img[src^="./assets/"]'))s.src=W(s.getAttribute("src"));e(),r.dataset.config="loaded"}catch{r.dataset.config="defaults"}finally{clearTimeout(n)}}let w=[{nickname:"Bean",avatar:"./assets/friend-bean.webp"},{nickname:"Kitty",avatar:"./assets/friend-kitty.webp"},{nickname:"Cloudy",avatar:"./assets/friend-cloudy.webp"},{nickname:"Starry",avatar:"./assets/friend-starry.webp"}],ie=()=>{};function be(){var t;function e(n){w=n.slice(0,24).map(i=>({nickname:String(i.nickname||"\u53CB\u3060\u3061"),avatar:i.avatar,image:null}));for(let i of w){let a;try{a=new Image,a.onload=()=>{i.image=a,ie()},a.onerror=()=>{i.image=null},a.src=i.avatar}catch{i.image=null}}ie()}e(w),r.dataset.friends="sample",typeof((t=window.tt)==null?void 0:t.getFriendsInfo)=="function"&&window.tt.getFriendsInfo({success(n){let i=Array.isArray(n==null?void 0:n.friends)?n.friends.filter(a=>a&&typeof a.avatar=="string"):[];i.length&&(e(i),r.dataset.friends="host")},fail(){r.dataset.friends="sample"}})}function O(e,t,n,i,a,s="#fff"){let o=w[(t%w.length+w.length)%w.length];e.save(),e.shadowColor="#25212d20",e.shadowBlur=6,Z(e,n,i,a,s),e.shadowBlur=0,o!=null&&o.image?ue(e,o.image,n,i,Math.max(1,a-2)):(Z(e,n,i,Math.max(1,a-2),["#efb5a9","#b3d6ce","#e3cb8f","#c6b8df"][t%4]),ee(e,Array.from((o==null?void 0:o.nickname)||"?")[0],n,i,a*.7,"#fff")),e.restore()}function xe(e){var t;return((t=w[(e%w.length+w.length)%w.length])==null?void 0:t.nickname)||"\u53CB\u3060\u3061"}function Ie(e,t,n,i,a=13){ee(e,Array.from(xe(t)).slice(0,15).join(""),n,i,a)}be();function we(){let e=h(".fit"),t=h(".modal"),n="#e1ebef";r.classList.add("printed-paper"),r.style.position="relative",r.style.isolation="isolate",document.body.style.backgroundColor=n,r.style.backgroundColor=n,e.style.background="transparent",e.style.zIndex="1",t&&r.append(t);let i=document.createElement("style");i.textContent=`#root.printed-paper{color:#282723}
 #root.printed-paper .fit{background:transparent}
 #root.printed-paper .guide,#root.printed-paper .hud,#root.printed-paper .count,#root.printed-paper .question,#root.printed-paper .next,#root.printed-paper .round{color:#282723}
 #root.printed-paper .pill,#root.printed-paper .tilt-enable{background:#fffbee;color:#282723;border:2px solid #282723;border-radius:10px;box-shadow:2px 3px 0 #28272326}
 #root.printed-paper .bottom .reset{background:#fffbee;color:#282723;border:2px solid #282723;box-shadow:2px 3px 0 #28272326}
 #root.printed-paper>.modal{z-index:30;background:#28272345}
 #root.printed-paper>.modal>.result{width:320px;max-width:320px;max-height:var(--paper-result-height);transform:scale(var(--paper-scale));background:#fffbee;color:#282723;border:2px solid #282723;border-radius:12px;box-shadow:4px 5px 0 #28272333}
 #root.printed-paper .result h2,#root.printed-paper .result .value{color:#282723}
 #root.printed-paper .answers button{background:#fffbee;color:#282723;border:2px solid #282723;border-radius:10px;box-shadow:2px 3px 0 #28272326}
 #root.printed-paper .card{border:2px solid #282723;box-shadow:3px 4px 0 #28272326}
 #root.printed-paper .award-label,#root.printed-paper .award-title,#root.printed-paper .award-sub{color:#51463c}`,document.head.append(i),F.push(()=>i.remove());function a(){let s=r.getBoundingClientRect();if(!s.width||!s.height)return;let o=Math.min(s.width/390,s.height/598),l=(s.width-390*o)/2,y=(s.height-598*o)/2;e.style.transform=`translate(${l}px,${y}px) scale(${o})`;let A=String(G("PAPER_BACKDROP","./assets/paper-print-v1.svg"));r.style.backgroundImage=`url("${A.replace(/"/g,"%22")}")`,r.style.backgroundRepeat="repeat",r.style.backgroundSize=`${256*o}px ${256*o}px`,r.style.setProperty("--paper-scale",String(o)),r.style.setProperty("--paper-result-height",`${Math.max(220,s.height/o-80)}px`),t&&(t.style.padding=`${30*o}px ${30*o}px ${50*o}px`)}if(a(),u(window,"resize",a),typeof ResizeObserver<"u"){let s=new ResizeObserver(a);s.observe(r),F.push(()=>s.disconnect())}return a}P(".fit{background:transparent}.guide{top:76px;font-size:16px;color:#768899}.hud{top:27px;color:#64768d;font-family:Playful,Arial}.result{background:#fff4fa}.pill{background:#8c83b8}.bottom{bottom:20px}",`<canvas class="stage" aria-label="\u53CB\u3060\u3061\u306E\u30D0\u30D6\u30EB\u30B7\u30E5\u30FC\u30BF\u30FC"></canvas><div class="hud center"><span class="score">0</span></div><div class="guide">\u72D9\u3063\u3066\u96E2\u3057\u30013\u3064\u305D\u308D\u3048\u3088\u3046</div><div class="bottom"><button class="capability reset" aria-label="\u30EA\u30BB\u30C3\u30C8">\u21BB</button></div>${ge()}`,"#e1ebef");let ve=we(),{canvas:j,ctx:g}=fe(),d=[],f=null,E={x:195,y:200},T=!1,D=0,V=0,B=0,R="ready",$=[],z=20,Fe=39,ae=138,se=43,ke=37;function C(e,t){return{x:Fe+t*se+e%2*se/2,y:ae+e*ke}}function Ce(e,t){return d.find(n=>n.r===e&&n.c===t)}function re(e){return d.filter(t=>t!==e&&Math.hypot(C(t.r,t.c).x-C(e.r,e.c).x,C(t.r,t.c).y-C(e.r,e.c).y)<45)}function X(){d=[];for(let e=0;e<4;e++)for(let t=0;t<(e%2?7:8);t++)d.push({r:e,c:t,type:Math.floor(Math.random()*Math.min(4,w.length))});f=null,D=0,V=0,B=0,R="ready",$=[],h(".score").textContent="0",I("ready")}function Me(){let e=[];for(let o=0;o<10;o++)for(let l=0;l<(o%2?7:8);l++){if(Ce(o,l))continue;let y=C(o,l);(o===0||d.some(A=>Math.hypot(C(A.r,A.c).x-y.x,C(A.r,A.c).y-y.y)<45))&&e.push({r:o,c:l,d:Math.hypot(y.x-f.x,y.y-f.y)})}e.sort((o,l)=>o.d-l.d);let t=e[0];if(!t){Y(!1);return}let n={r:t.r,c:t.c,type:f.type};d.push(n),f=null;let i=[],a=[n],s=new Set;for(;a.length;){let o=a.pop();s.has(o)||(s.add(o),i.push(o),a.push(...re(o).filter(l=>l.type===n.type)))}if(i.length>=3){let o=new Set(i);d=d.filter(b=>!o.has(b));let l=new Set,y=d.filter(b=>b.r===0);for(;y.length;){let b=y.pop();l.has(b)||(l.add(b),y.push(...re(b)))}let A=d.filter(b=>!l.has(b));d=d.filter(b=>l.has(b));for(let b of[...i,...A]){let Ue=C(b.r,b.c);$.push({...Ue,type:b.type,vy:m(40,100),life:.5})}V+=(i.length+A.length)*10,h(".score").textContent=V,B=0,k(700,.1,.15)}else B++;if(B>=5){for(let o of d)o.r++;for(let o=0;o<8;o++)d.push({r:0,c:o,type:Math.floor(Math.random()*Math.min(4,w.length))});B=0}D=Math.floor(Math.random()*Math.min(4,w.length)),r.dataset.bubbles=d.length,d.length?d.some(o=>C(o.r,o.c).y>450)&&Y(!1):Y(!0)}function Y(e){R="result",e?c():S(),he(e?"\u5168\u30AF\u30EA\u30A2\uFF01":"\u60DC\u3057\u3044\uFF01",V,e?"\u53CB\u3060\u3061\u306E\u30D0\u30D6\u30EB\u3092\u5168\u90E8\u6D88\u305B\u305F\uFF01":"\u30D0\u30D6\u30EB\u304C\u7DDA\u3092\u8D8A\u3048\u306A\u3044\u3088\u3046\u306B\u3057\u3088\u3046\u3002",X)}u(j,"pointerdown",e=>{if(f||R==="result")return;let t=H(e);t.y>535||t.y<102||(T=!0,E=t,j.setPointerCapture(e.pointerId))}),u(j,"pointermove",e=>{T&&(E=H(e))}),u(j,"pointerup",()=>{if(!T)return;T=!1,q();let e=E.x-195,t=Math.min(-50,E.y-506),n=Math.hypot(e,t);f={x:195,y:506,vx:e/n*450,vy:t/n*450,type:D},R="playing",I("playing"),k(300,.06,.13,"sine",450)}),u(j,"pointercancel",()=>T=!1),u(h(".reset"),"click",()=>{q(),X()}),X(),le(e=>{if(f&&R!=="result")for(let n=0;n<4&&f;n++)f.x+=f.vx*e/4,f.y+=f.vy*e/4,f.x<z+21&&(f.x=z+21,f.vx=Math.abs(f.vx)),f.x>369-z&&(f.x=369-z,f.vx=-Math.abs(f.vx)),(f.y<=ae||d.some(i=>{let a=C(i.r,i.c);return Math.hypot(f.x-a.x,f.y-a.y)<z*2-2}))&&Me();for(let t of $)t.life-=e,t.y+=t.vy*e,t.vy+=500*e;$=$.filter(t=>t.life>0),g.clearRect(0,0,390,598),g.save(),g.setLineDash([3,5]),Q(g,30,461,360,461,"#b1bdc9",1),g.restore();for(let t of d){let n=C(t.r,t.c);O(g,t.type,n.x,n.y,z,"#fcfcff")}for(let t of $)g.globalAlpha=t.life*2,O(g,t.type,t.x,t.y,z),g.globalAlpha=1;if(O(g,D,195,506,z,"#fff"),f&&O(g,f.type,f.x,f.y,z),T){let t=E.x-195,n=Math.min(-50,E.y-506),i=Math.hypot(t,n);g.save(),g.setLineDash([2,8]),Q(g,195,481,195+t/i*120,506+n/i*120,"#8395ad",3),g.restore()}ce(g,148,525,94,5,3,"#a4bdd0")}),ye(()=>{ve(),h(".guide")&&(h(".guide").textContent=String(G("GUIDE","\u72D9\u3063\u3066\u96E2\u3057\u3001\u53CB\u3060\u3061\u30923\u3064\u305D\u308D\u3048\u3088\u3046")))})})();(()=>{let r=document.createElement("style");r.dataset.batch3Ui="20261116",r.textContent=`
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

.guide{top:76px;font-size:18px;color:#53677f}
.bottom{top:30px;bottom:auto;justify-content:flex-end;pointer-events:none}
.bottom .reset{pointer-events:auto;width:44px;height:44px;padding:0;border-radius:50%;font-size:24px;background:#fff;color:#64768d;border:1px solid #7d94b666}
`,document.head.append(r)})();})();
