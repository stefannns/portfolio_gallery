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

(()=>{{let l=document.createElement("style");l.setAttribute("data-locale-font","ja"),l.textContent='@font-face{font-family:"Arial";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"Playable JP";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"Playful";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"UIBody";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}html,body{font-family:"Playable JP",sans-serif}html:lang(ja) button,html:lang(ja) input{line-height:1.4}',document.head.appendChild(l),document.documentElement.lang="ja"}function Tt(l,K){if(!l)throw new Error("Game mount target is missing");let g=String(K??""),V=x=>x.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(y,m)=>{if(m[0]==="#"){let p=m[1].toLowerCase()==="x",f=parseInt(m.slice(p?2:1),p?16:10);return f>0&&f<=1114111?String.fromCodePoint(f):"\uFFFD"}return{amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0"}[m.toLowerCase()]||y});for(;l.firstChild;)l.removeChild(l.firstChild);let k=[{element:l,tag:"",svg:l.namespaceURI==="http://www.w3.org/2000/svg"}],X=/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i,b=0;for(;b<g.length;){if(g.startsWith("<!--",b)){let u=g.indexOf("-->",b+4);b=u<0?g.length:u+3;continue}if(g[b]!=="<"){let u=g.indexOf("<",b),B=u<0?g.length:u;k[k.length-1].element.appendChild(document.createTextNode(V(g.slice(b,B)))),b=B;continue}let x=b+1,y="";for(;x<g.length;x++){let u=g[x];if(y)u===y&&(y="");else if(u==='"'||u==="'")y=u;else if(u===">")break}if(x>=g.length)throw new Error("Incomplete game markup");let m=g.slice(b+1,x);if(b=x+1,/^\s*!/.test(m))continue;let p=/^\s*\/\s*([\w:-]+)/.exec(m);if(p){for(let u=k.length-1;u>0;u--)if(k[u].tag.toLowerCase()===p[1].toLowerCase()){k.length=u;break}continue}let f=/^\s*([\w:-]+)/.exec(m);if(!f)throw new Error("Invalid game markup");let S=f[1],r=k[k.length-1],L=S.toLowerCase()==="svg"||r.svg&&r.tag.toLowerCase()!=="foreignobject",w=L?document.createElementNS("http://www.w3.org/2000/svg",S):document.createElement(S),$=m.slice(f[0].length).replace(/\/\s*$/,""),O=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,F;for(;F=O.exec($);){let u=F[1],B=V(F[2]??F[3]??F[4]??"");w.setAttribute(u,B)}r.element.appendChild(w),!X.test(S)&&!/\/\s*$/.test(m)&&k.push({element:w,tag:S,svg:L})}return g}document.documentElement.lang="ja";(()=>{"use strict";let l=document.getElementById("root"),K=(t,e,o)=>Math.max(e,Math.min(o,t)),g=(t,e)=>t+Math.random()*(e-t),V=t=>t[Math.floor(Math.random()*t.length)],k=t=>t[t.length-1],X=t=>{for(let e=t.length-1;e>0;e--){let o=Math.floor(Math.random()*(e+1));[t[e],t[o]]=[t[o],t[e]]}return t},b=[],x=[],y=!0,m=!1,p;function f(t,e,o,n){t.addEventListener(e,o,n),b.push(()=>t.removeEventListener(e,o,n))}function S(t,e,o="#faf8f1"){let n=document.createElement("style");n.textContent="@font-face{font-family:Playful;src:url('./assets/playful.woff2')}*{box-sizing:border-box}html,body,#root{width:100%;height:100%;margin:0;overflow:hidden}body{font-family:Arial,sans-serif;color:#24252a;-webkit-tap-highlight-color:transparent}button{font:inherit;border:0;cursor:pointer;touch-action:manipulation;min-height:42px;color:inherit}button:disabled{opacity:.4;cursor:default}button:focus-visible{outline:3px solid #5ca1d5;outline-offset:4px}.fit{position:absolute;width:390px;height:598px;transform-origin:0 0;overflow:hidden}canvas.stage{display:block;width:390px;height:598px;touch-action:none}.hud{position:absolute;left:30px;right:30px;top:28px;display:flex;justify-content:space-between;align-items:center;z-index:6;font-size:28px;font-weight:700;pointer-events:none}.hud.center{justify-content:center}.guide{position:absolute;z-index:9;top:185px;left:30px;right:30px;text-align:center;font-size:18px;font-weight:700;line-height:1.4;pointer-events:none;animation:breathe 2.2s ease-in-out infinite;transition:opacity .22s}.guide.gone{opacity:0;visibility:hidden}.pill{padding:11px 22px;background:#26262a;color:#fff;border-radius:26px;font-size:15px;font-weight:700}.quiet{background:transparent;color:inherit;border:1px solid #24252a40}.bottom{position:absolute;left:30px;right:30px;bottom:32px;display:flex;gap:10px;justify-content:center;align-items:center;z-index:8}.capability{font-size:13px;padding:9px 17px;border:1px solid #25252a25;border-radius:24px;background:#ffffffcf;min-height:40px}.status{position:absolute;left:30px;right:30px;bottom:82px;z-index:8;text-align:center;font-size:12px;color:#777;pointer-events:none}.modal{position:absolute;inset:0;z-index:30;background:#22242c33;display:grid;place-items:center;padding:30px}.modal[hidden]{display:none}.result{width:100%;max-width:320px;border-radius:22px;padding:32px 22px;background:#fffcf3;text-align:center;box-shadow:0 12px 50px #0002}.result h2{font-size:24px;line-height:1.2;margin:0 0 13px}.result .value{font-size:48px;font-weight:800;margin:12px 0}.result p{font-size:15px;line-height:1.5}.result button{margin-top:14px}.smallcaps{font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase}.flash{position:absolute;inset:0;z-index:25;background:white;pointer-events:none;opacity:0}.flash.fire{animation:flash .35s ease-out}@keyframes flash{from{opacity:.95}to{opacity:0}}@keyframes breathe{50%{opacity:.66;transform:scale(.975)}}@media(prefers-reduced-motion:reduce){.guide{animation:none}}"+t,document.head.append(n),l.style.background=o,Tt(l,'<div class="fit">'+e+"</div>");let i=l.querySelector(".fit");function a(){let s=l.getBoundingClientRect(),c=Math.min(s.width/390,s.height/598);i.style.transform=`translate(${(s.width-390*c)/2}px,${(s.height-598*c)/2}px) scale(${c})`,l.dataset.layout=`${Math.round(s.width)}x${Math.round(s.height)}`}a(),f(window,"resize",a)}function r(t){return l.querySelector(t)}function L(){var t;(t=r(".guide"))==null||t.classList.add("gone")}function w(t){l.dataset.phase=t}function $(){O(),L()}function O(){try{p||(p=new(window.AudioContext||window.webkitAudioContext)),p.state==="suspended"&&p.resume().catch(()=>{})}catch{}}function F(t=450,e=.08,o=.18,n="sine",i=0){if(!(!p||!y))try{let a=p.createOscillator(),s=p.createGain(),c=p.currentTime;a.type=n,a.frequency.setValueAtTime(t,c),i&&a.frequency.exponentialRampToValueAtTime(Math.max(30,i),c+e),s.gain.setValueAtTime(.001,c),s.gain.exponentialRampToValueAtTime(o,c+.006),s.gain.exponentialRampToValueAtTime(.001,c+e),a.connect(s),s.connect(p.destination),a.start(c),a.stop(c+e+.02),a.onended=()=>{a.disconnect(),s.disconnect()}}catch{}}function u(){F(523,.12,.18),setTimeout(()=>F(784,.17,.16),100)}function B(){F(180,.22,.18,"triangle",65)}function gt(t){let e=0;function o(n){if(m)return;let i=Math.min(.035,(n-(e||n))/1e3);e=n,document.hidden||t(y?i:0,n/1e3),requestAnimationFrame(o)}requestAnimationFrame(o)}function Mt(){let t=r("canvas.stage"),e=t.getContext("2d"),o=Math.min(2,window.devicePixelRatio||1);return t.width=390*o,t.height=598*o,e.scale(o,o),{canvas:t,ctx:e}}function Et(t,e=r("canvas.stage")){let o=e.getBoundingClientRect();return{x:(t.clientX-o.left)*390/o.width,y:(t.clientY-o.top)*598/o.height}}function Y(t,e,o,n,i,a){a=Math.min(Math.abs(n)/2,Math.abs(i)/2,a),t.moveTo(e+a,o),t.lineTo(e+n-a,o),t.quadraticCurveTo(e+n,o,e+n,o+a),t.lineTo(e+n,o+i-a),t.quadraticCurveTo(e+n,o+i,e+n-a,o+i),t.lineTo(e+a,o+i),t.quadraticCurveTo(e,o+i,e,o+i-a),t.lineTo(e,o+a),t.quadraticCurveTo(e,o,e+a,o),t.closePath()}function Pt(t,e,o,n,i,a,s,c){t.beginPath(),Y(t,e,o,n,i,a),s&&(t.fillStyle=s,t.fill()),c&&(t.strokeStyle=c,t.stroke())}function zt(t,e,o,n,i,a){t.beginPath(),t.arc(e,o,Math.max(.01,n),0,Math.PI*2),i&&(t.fillStyle=i,t.fill()),a&&(t.strokeStyle=a,t.stroke())}function At(t,e,o,n,i,a,s=2){t.beginPath(),t.moveTo(e,o),t.lineTo(n,i),t.strokeStyle=a,t.lineWidth=s,t.stroke()}function tt(t,e,o,n,i=18,a="#25252a",s="UIBody",c="center"){t.font=`700 ${i}px ${s}`,t.fillStyle=a,t.textAlign=c,t.textBaseline="middle",t.fillText(e,o,n)}let et=[];function W(t){let e=t.split("/").pop().replace(/\.[^.]+$/,"").replace(/[^a-zA-Z0-9]/g,"_").toUpperCase();return String(_(e,t))}function It(t){let e=new Image;return e.onerror=()=>{l.dataset.assetIssue="image"},e.src=W(t),et.push({im:e,path:t}),e}function H(t,e,o,n,i,a){if(!e)return!1;let s=e.videoWidth||e.naturalWidth||e.width,c=e.videoHeight||e.naturalHeight||e.height;if(!s||!c)return!1;let h=Math.max(i/s,a/c);return t.save(),t.beginPath(),t.rect(o,n,i,a),t.clip(),t.drawImage(e,o+(i-s*h)/2,n+(a-c*h)/2,s*h,c*h),t.restore(),!0}function $t(t,e,o,n,i){t.save(),t.beginPath(),t.arc(o,n,i,0,Math.PI*2),t.clip(),H(t,e,o-i,n-i,i*2,i*2),t.restore()}function Bt(t,e,o,n){let i=r(".modal");if(!i)return;i.hidden=!1,i.querySelector("h2").textContent=t,i.querySelector(".value").textContent=e,i.querySelector("p").textContent=o;let a=i.querySelector("button");a.onclick=()=>{i.hidden=!0,$(),n()},w("result")}function qt(t="\u3082\u3046\u4E00\u5EA6\u904A\u3076"){return`<div class="modal" hidden><section class="result"><h2></h2><div class="value"></div><p></p><button class="pill">${t}</button></section></div>`}function bt(){let t=r(".flash");t&&(t.classList.remove("fire"),t.offsetWidth,t.classList.add("fire"))}let ot=[];function nt(t){y=t,t||p==null||p.suspend().catch(()=>{});for(let e of ot)e(t)}f(window,"message",t=>{var e;t.source===parent&&((e=t.data)==null?void 0:e.type)==="playable-active"&&nt(t.data.active===!0)}),f(document,"visibilitychange",()=>{nt(!document.hidden)}),f(window,"pagehide",()=>{m=!0,b.splice(0).forEach(t=>t()),x.splice(0).forEach(t=>t()),p==null||p.close().catch(()=>{})});let it={};function _(t,e){return it[t]??e}async function xt(t=()=>{}){let e=new AbortController,o=setTimeout(()=>e.abort(),1600);try{let n=await fetch("./game.config.json",{signal:e.signal});if(!n.ok)throw Error("\u8A2D\u5B9A\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093");let i=await n.json();for(let a of["texts","tweaks","images"])for(let s of i[a]||[])it[s.id]=a==="images"?s.path:s.value;for(let a of et){let s=W(a.path);a.im.getAttribute("src")!==s&&(a.im.src=s)}for(let a of l.querySelectorAll('img[src^="./assets/"]'))a.src=W(a.getAttribute("src"));t(),l.dataset.config="loaded"}catch{l.dataset.config="defaults"}finally{clearTimeout(o)}}let C=null,q="user",E=!1,j=0,G=!1,vt=!0,d=(t,e)=>vt?e:t;function P(){let t=r("video.preview");return G&&(C!=null&&C.getVideoTracks().some(e=>e.readyState==="live"&&e.enabled))&&(t==null?void 0:t.readyState)>=2&&t.videoWidth>0&&t.videoHeight>0?t:null}function z(t,e){l.dataset.camera=t;let o=r(".cam-status"),n=r(".cam-enable");o&&(o.textContent=e),n&&(n.disabled=!1,n.setAttribute("aria-pressed",String(t==="enabled")),n.textContent=E?d("\u63A5\u7D9A\u4E2D\u2026\u30FB\u30AD\u30E3\u30F3\u30BB\u30EB","\u63A5\u7D9A\u4E2D\u2026\u30FB\u30AD\u30E3\u30F3\u30BB\u30EB"):t==="enabled"?d("\u30AB\u30E1\u30E9\u4F7F\u7528\u4E2D\u30FB\u505C\u6B62","\u30AB\u30E1\u30E9\u4F7F\u7528\u4E2D\u30FB\u505C\u6B62"):d("\u30AB\u30E1\u30E9\u3092\u30AA\u30F3","\u30AB\u30E1\u30E9\u3092\u30AA\u30F3"));for(let i of l.querySelectorAll(".shutter,.cam-capture"))i.disabled=!P()}function T(){j++,G=!1,E=!1;let t=C;C=null,t==null||t.getTracks().forEach(o=>o.stop());let e=r("video.preview");e&&(e.pause(),e.srcObject=null),z("idle",d("\u30AB\u30E1\u30E9\u3092\u30AA\u30F3\u306B\u3057\u3066\u5199\u771F\u3092\u64AE\u308D\u3046","\u30AB\u30E1\u30E9\u3092\u30AA\u30F3\u306B\u3057\u3066\u5199\u771F\u3092\u64AE\u308D\u3046"))}async function at(){var o;if(E)return;T();let t=++j;E=!0,z("requesting",d("\u30AB\u30E1\u30E9\u3092\u5F85\u3063\u3066\u3044\u307E\u3059\u2026","\u30AB\u30E1\u30E9\u3092\u5F85\u3063\u3066\u3044\u307E\u3059\u2026"));let e;try{if(!((o=navigator.mediaDevices)!=null&&o.getUserMedia))throw Error("\u30AB\u30E1\u30E9\u3092\u5229\u7528\u3067\u304D\u307E\u305B\u3093");if(e=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:q}},audio:!1}),m||!y||t!==j){e.getTracks().forEach(a=>a.stop());return}C=e;let n=r("video.preview");n.muted=!0,n.playsInline=!0,n.srcObject=e;let i;try{await Promise.race([n.play(),new Promise((a,s)=>{i=setTimeout(()=>s(Error("\u30AB\u30E1\u30E9\u3092\u8D77\u52D5\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F")),7e3)})])}finally{clearTimeout(i)}if(await new Promise((a,s)=>{let c,h=()=>{clearTimeout(c),n.removeEventListener("loadeddata",v),n.removeEventListener("canplay",v)},v=()=>{n.readyState>=2&&n.videoWidth>0&&n.videoHeight>0&&(h(),a())};n.addEventListener("loadeddata",v),n.addEventListener("canplay",v),c=setTimeout(()=>{h(),s(Error("\u30AB\u30E1\u30E9\u306E\u6620\u50CF\u3092\u53D6\u5F97\u3067\u304D\u307E\u305B\u3093"))},7e3),v()}),m||!y||t!==j){e.getTracks().forEach(a=>a.stop());return}G=!0,E=!1;for(let a of e.getVideoTracks())f(a,"ended",()=>{C===e&&(T(),z("unavailable",d("\u30AB\u30E1\u30E9\u304C\u5207\u65AD\u3055\u308C\u307E\u3057\u305F\u30FB\u3082\u3046\u4E00\u5EA6","\u30AB\u30E1\u30E9\u304C\u5207\u65AD\u3055\u308C\u307E\u3057\u305F\u30FB\u3082\u3046\u4E00\u5EA6")))});z("enabled",d("\u6E96\u5099\u3067\u304D\u307E\u3057\u305F\u30FB\u5199\u771F\u3092\u64AE\u308D\u3046","\u6E96\u5099\u3067\u304D\u307E\u3057\u305F\u30FB\u5199\u771F\u3092\u64AE\u308D\u3046"))}catch(n){if(e==null||e.getTracks().forEach(a=>a.stop()),t!==j)return;T();let i=(n==null?void 0:n.name)==="NotAllowedError"||(n==null?void 0:n.name)==="SecurityError";z("unavailable",i?d("\u30AB\u30E1\u30E9\u3092\u8A31\u53EF\u3057\u3066\u3001\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044","\u30AB\u30E1\u30E9\u3092\u8A31\u53EF\u3057\u3066\u3001\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044"):d("\u6620\u50CF\u3092\u53D6\u5F97\u3067\u304D\u307E\u305B\u3093\u30FB\u3082\u3046\u4E00\u5EA6","\u6620\u50CF\u3092\u53D6\u5F97\u3067\u304D\u307E\u305B\u3093\u30FB\u3082\u3046\u4E00\u5EA6"))}}function yt(t=600,e=800,o=!0){let n=P();if(!n)return null;let i=document.createElement("canvas");i.width=t,i.height=e;let a=i.getContext("2d");return o&&q==="user"&&(a.translate(t,0),a.scale(-1,1)),H(a,n,0,0,t,e)?i:null}function wt(t,e="#f0ede5"){let o=t.getContext("2d"),n=t.width,i=t.height;o.fillStyle=e,o.fillRect(0,0,n,i);let a=P();if(a){o.save(),q==="user"&&(o.translate(n,0),o.scale(-1,1)),H(o,a,0,0,n,i),o.restore();return}o.save(),o.translate(n/2,i/2-8);let s=Math.min(n,i)/160;o.scale(s,s),o.strokeStyle="#767268",o.lineWidth=3,o.lineJoin="round",o.beginPath(),Y(o,-29,-19,58,38,6),o.stroke(),o.beginPath(),o.arc(0,0,10,0,Math.PI*2),o.stroke(),o.beginPath(),o.moveTo(-17,-19),o.lineTo(-12,-27),o.lineTo(12,-27),o.lineTo(17,-19),o.stroke(),o.restore()}function Ft(){var e;(e=r("video.preview"))==null||e.setAttribute("aria-hidden","true");let t=document.createElement("style");t.textContent='.preview{display:block!important;position:absolute!important;width:1px!important;height:1px!important;left:0;bottom:0;opacity:.001;pointer-events:none}.cam-enable[aria-pressed="true"]{border-color:#47754b;background:#edf5e9;color:#315b35}',document.head.append(t),f(r(".cam-enable"),"click",()=>{O(),C||E?T():at()}),r(".cam-flip")&&f(r(".cam-flip"),"click",()=>{q=q==="user"?"environment":"user",T(),at()}),ot.push(o=>{o||T()}),x.push(T),z("idle",d("\u30AB\u30E1\u30E9\u3092\u30AA\u30F3\u306B\u3057\u3066\u5199\u771F\u3092\u64AE\u308D\u3046","\u30AB\u30E1\u30E9\u3092\u30AA\u30F3\u306B\u3057\u3066\u5199\u771F\u3092\u64AE\u308D\u3046"))}function st(){let t=String(_("PAPER_BACKDROP","./assets/paper-print-v1.svg"));l.style.backgroundColor="#efd77b",l.style.backgroundImage="url("+JSON.stringify(t)+")",l.style.backgroundSize="256px 256px",l.style.backgroundRepeat="repeat"}function kt(){st();let t=document.createElement("style");t.textContent=`#root{position:relative;isolation:isolate;color:#282723}
 #root .fit{background:transparent!important}
 #root .paper-overlay{position:absolute;inset:0;z-index:40;background:transparent;pointer-events:auto;isolation:isolate}
 #root .paper-overlay[hidden]{display:none!important}
 #root .paper-result-fit{position:absolute;width:390px;height:598px;transform-origin:0 0;font-family:UIBody,system-ui,sans-serif;pointer-events:auto}
 #root .paper-result-fit .modal{background:transparent}
 #root .result,#root .comparison{background:#fff4c7;color:#282723;border:2px solid #282723;border-radius:12px;box-shadow:4px 5px 0 #28272322}
 #root .pill{background:#282723;color:#fff9e9;border:2px solid #282723;box-shadow:0 3px 0 #28272325}
 #root .capability,#root .stop-sugar{color:#282723;background:#fff4c7;border:2px solid #282723;box-shadow:0 2px 0 #2827231c}
 #root .capability:disabled,#root .pill:disabled{box-shadow:none}
 #root .shutter{border-color:#282723;background:#fff4c7}
 #root .eyebrow,#root .booth-label,#root .guide{color:#282723}
 #root .cam-status,#root .mic-status,#root .target-label{color:#625c4b}
 #root .live-booth{border-color:#282723;border-radius:10px;box-shadow:4px 5px 0 #28272325}#root .doodles{opacity:.72}#root .shutter{box-shadow:inset 0 0 0 5px #fff4c7,inset 0 0 0 7px #282723}#root .strip-view{padding:0}#root .strip-view canvas{filter:drop-shadow(2px 3px 0 #28272328)}`,document.head.append(t);let e=l.querySelector(".fit"),o=e.querySelector(".comparison,.strip-view,.modal");if(!o)return;let n=document.createElement("div"),i=document.createElement("div");n.className="paper-overlay",i.className="paper-result-fit",n.hidden=o.hidden,i.append(o),n.append(i),l.append(n),o.setAttribute("role","dialog"),o.setAttribute("aria-modal","true");function a(){n.hidden=o.hidden,e.inert=!o.hidden,e.style.visibility=o.hidden?"visible":"hidden"}let s=new MutationObserver(a);s.observe(o,{attributes:!0,attributeFilter:["hidden"]});function c(){let v=l.getBoundingClientRect(),I=Math.min(v.width/390,v.height/598),mt=`translate(${(v.width-390*I)/2}px,${(v.height-598*I)/2}px) scale(${I})`;i.style.transform=mt,e.style.transform=mt}a(),c(),f(window,"resize",c);let h=typeof ResizeObserver=="function"?new ResizeObserver(c):null;h==null||h.observe(l),x.push(()=>{s.disconnect(),h==null||h.disconnect()})}let rt="M-7 0C-2-10 10-10 15-1C12 9-2 9-7 0ZM-7 0-15-7-14 7ZM-1-7 2-12 6-8",lt="M0-13C17-14 18 13 1 14C-17 15-18-12 0-13ZM-7 4Q0 13 7 3";function ct(t,e,o=1){return`<g transform="translate(${t} ${e}) scale(${o})"><path d="${rt}"/><circle cx="9" cy="-2" r="1.2" fill="#282723" stroke="none"/></g>`}function dt(t,e,o=1){return`<g transform="translate(${t} ${e}) scale(${o})"><path d="${lt}"/><g fill="#282723" stroke="none"><circle cx="-5" cy="-3" r="1.25"/><circle cx="5" cy="-3" r="1.25"/></g></g>`}function pt(t,e,o=1){return`<g transform="translate(${t} ${e}) scale(${o})"><path d="M-3-6C-12-19 4-22 3-8C15-20 23-4 8-2C24 4 10 19 4 6C2 23-15 18-7 4C-23 5-24-12-9-8Q-6-8-3-6Z"/><path d="M3 5q-2 10 1 17m-1-5q10-7 11-2-4 7-11 2"/><circle r="3.7"/></g>`}function ut(t,e,o=1){return`<g transform="translate(${t} ${e}) scale(${o})"><path d="M-10 13Q-20-5 9-15Q21 4-10 13ZM-11 16 6-10M-7 9-11 0M-3 3 7 2"/></g>`}function ft(t,e,o,n,i=1){t.save(),t.translate(o,n),t.scale(i,i),t.strokeStyle="#282723",t.fillStyle="#282723",t.lineWidth=1.8,t.lineCap="round",t.lineJoin="round",t.stroke(new Path2D(e==="fish"?rt:lt));for(let[a,s]of e==="fish"?[[9,-2]]:[[-5,-3],[5,-3]])t.beginPath(),t.arc(a,s,1.25,0,Math.PI*2),t.fill();t.restore()}function Ct(t){let e=r(t==="camera"?".cam-status":".mic-status");if(!e)return;let o=!0;e.setAttribute("role","status"),e.setAttribute("aria-live","polite");function n(){var v;let c="";if(t==="camera")["requesting","unavailable"].includes(l.dataset.camera)&&(c=e.textContent);else{let I=((v=r(".mic-enable"))==null?void 0:v.dataset.micState)||l.dataset.microphone;I==="requesting"?c="\u30DE\u30A4\u30AF\u3078\u306E\u30A2\u30AF\u30BB\u30B9\u3092\u8A31\u53EF":["unavailable","error"].includes(I)&&(c="\u30DE\u30A4\u30AF\u3092\u5229\u7528\u3067\u304D\u307E\u305B\u3093")}e.textContent!==c&&(e.textContent=c);let h=!c.trim();e.hidden!==h&&(e.hidden=h)}let i=new MutationObserver(n);i.observe(e,{childList:!0,characterData:!0,subtree:!0});let a=new MutationObserver(n);a.observe(l,{attributes:!0,attributeFilter:[t==="camera"?"data-camera":"data-microphone"]});let s=r(".mic-enable");s&&a.observe(s,{attributes:!0,attributeFilter:["data-mic-state"]}),n(),x.push(()=>{i.disconnect(),a.disconnect()})}S(`#root .booth-label{position:absolute;left:30px;right:30px;top:30px;text-align:center;font:24px/1.3 Playful,UIBody,sans-serif;transform:none}
#root .doodles{position:absolute;inset:0;width:100%;height:100%;z-index:10;pointer-events:none;opacity:.75}
#root .live-booth{position:absolute;left:39px;top:118px;width:312px;height:293px;background:#eee9dd;border:4px solid #282723;transform:none;border-radius:10px;overflow:hidden;box-shadow:4px 5px 0 #28272325}
#root .live-booth canvas{display:block;width:100%;height:100%;filter:grayscale(1)}
#root .guide{top:432px;left:30px;right:30px;margin:0;font:400 18px/1.35 UIBody,system-ui,sans-serif}
#root .countdown{position:absolute;left:39px;top:118px;width:312px;height:293px;display:grid;place-items:center;pointer-events:none;text-align:center;font:70px/1 Playful,UIBody,sans-serif;color:#fff;text-shadow:2px 2px #28272388}
#root .cam-status{top:77px;bottom:auto;left:30px;right:30px;font:400 12px/1.4 UIBody,system-ui,sans-serif;color:#625c4b;margin:0}
#root .bottom{left:30px;right:30px;bottom:50px;display:grid;grid-template-columns:minmax(0,1fr);gap:0;align-items:center;justify-items:center;min-height:58px}
#root .bottom .capability{grid-area:1/1;width:230px;max-width:100%;min-width:0;min-height:48px;padding:8px 14px;font-size:14px;line-height:1.3}
#root .bottom .shutter{position:relative;grid-area:1/1;left:auto;bottom:auto;display:flex;align-items:center;justify-content:center;gap:10px;width:230px;max-width:100%;height:58px;min-height:58px;padding:8px 14px;border:2px solid #282723;border-radius:24px;background:#fff4c7;color:#282723;box-shadow:0 2px 0 #28272325;font:700 16px/1.3 UIBody,system-ui,sans-serif}#root .shutter svg{width:23px;height:23px;flex:none;pointer-events:none}
#root .strip-view{position:absolute;inset:30px 30px 50px;z-index:15;display:grid;grid-template-rows:minmax(0,1fr) auto minmax(18px,auto);gap:12px;align-items:center;justify-items:center;background:transparent;border:0;border-radius:0;padding:0;box-shadow:none}
#root .strip-view[hidden]{display:none}
#root .strip-view .strip{position:relative;z-index:1;align-self:center;height:100%;max-height:100%;width:auto;max-width:100%;min-height:0;min-width:0;object-fit:contain;filter:drop-shadow(2px 3px 0 #28272328)}
#root .strip-actions{position:relative;z-index:1;display:grid;grid-template-columns:1.15fr 1fr;gap:12px;width:100%}
#root .strip-actions .pill{position:static;min-width:0;min-height:48px;margin:0;padding:10px 8px;font:700 14px/1.3 UIBody,system-ui,sans-serif}
#root .save-status{position:relative;z-index:1;min-height:18px;margin:0;width:100%;color:#625c4b;text-align:center;font:400 12px/1.4 UIBody,system-ui,sans-serif;overflow-wrap:anywhere}
#root .strip-doodles{position:absolute;inset:0;width:100%;height:100%;z-index:2;opacity:.7;pointer-events:none}
.preview{display:none}`,`<div class="booth-label">\u3089\u304F\u304C\u304D\u30D5\u30A9\u30C8</div><svg class="doodles" viewBox="0 0 390 598" fill="none" stroke="#282723" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ct(18,215)}${dt(20,342)}${pt(371,199,.65)}${ut(373,341,.68)}<path d="M4 94q10-2 11-13 2 11 12 14-11 1-13 12-1-11-10-13ZM366 94q9-2 11-13 0 12 10 14-11 1-13 12-1-10-8-13ZM24 467q8-1 9-9 2 8 9 10-8 1-10 9-1-8-8-10ZM358 464l5-8 1 10 10 3-10 3-2 8-2-9-8-4Z"/></svg><div class="live-booth"><canvas width="640" height="600" aria-label="\u30AB\u30E1\u30E9\u306E\u30D7\u30EC\u30D3\u30E5\u30FC"></canvas></div><video class="preview" playsinline autoplay muted></video><div class="guide">\u30DD\u30FC\u30BA\u3092\u6C7A\u3081\u30663\u679A\u64AE\u308D\u3046</div><div class="countdown" aria-live="polite"></div><div class="status cam-status" hidden></div><div class="bottom"><button class="capability cam-enable">\u30AB\u30E1\u30E9\u3092\u30AA\u30F3</button><button class="shutter" aria-label="3\u679A\u64AE\u5F71" hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 7.5 7 7l1.6-3h6.7L17 7l3.4.4.2 12-17.2.2Z"/><path d="M16.6 12.7c.2 6.1-9.4 6.1-9.2.1-.1-6 9.3-6.2 9.2-.1Z"/></svg><span class="shutter-label">\u5199\u771F\u3092\u64AE\u308B</span></button></div><div class="strip-view" hidden aria-label="\u3042\u306A\u305F\u306E\u30D5\u30A9\u30C8\u30B9\u30C8\u30EA\u30C3\u30D7"><svg class="strip-doodles" viewBox="0 0 330 518" fill="none" stroke="#282723" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ct(43,128,1.35)}${dt(285,318,1.3)}${pt(283,142,.8)}${ut(44,331,.95)}<path d="M23 224q9-1 10-12 2 10 12 13-11 1-13 12-1-10-9-13ZM286 232l5-9 2 10 10 3-10 3-2 10-2-10-9-4Z"/></svg><canvas class="strip" width="720" height="2100" role="img" aria-label="3\u679A\u306E\u30D5\u30A9\u30C8\u30B9\u30C8\u30EA\u30C3\u30D7"></canvas><div class="strip-actions"><button class="pill save-strip">\u753B\u50CF\u3092\u4FDD\u5B58</button><button class="pill retake">\u64AE\u308A\u76F4\u3059</button></div><p class="save-status" role="status" aria-live="polite"></p></div><div class="flash"></div>`,"#efd77b"),Ct("camera"),kt();let U="ready",A=0,M=[],R=!1,Z=0,D;function J(t,e=""){let o=r(".save-strip");R=t==="saving",o.disabled=R,o.setAttribute("aria-busy",String(R)),o.textContent=R?d("\u4FDD\u5B58\u4E2D\u2026","\u4FDD\u5B58\u4E2D\u2026"):d("\u753B\u50CF\u3092\u4FDD\u5B58","\u753B\u50CF\u3092\u4FDD\u5B58"),r(".save-status").textContent=e,l.dataset.save=t}function N(){Z++,clearTimeout(D),J("ready")}function Ut(){var n;if(R||U!=="result"||M.length!==3)return;let t=++Z,e=!1;function o(i,a){e||t!==Z||m||(e=!0,clearTimeout(D),J(i,a))}J("saving",d("\u5199\u771F\u3092\u4FDD\u5B58\u3057\u3066\u3044\u307E\u3059\u2026","\u5199\u771F\u3092\u4FDD\u5B58\u3057\u3066\u3044\u307E\u3059\u2026"));try{let i=r(".strip").toDataURL("image/png");if(!i.startsWith("data:image/"))throw Error("\u4FDD\u5B58\u3059\u308B\u5199\u771F\u304C\u3042\u308A\u307E\u305B\u3093");let a="doodle-booth-"+Date.now();if(typeof((n=window.tt)==null?void 0:n.saveDataURL)=="function")D=setTimeout(()=>o("error",d("\u4FDD\u5B58\u3092\u78BA\u8A8D\u3067\u304D\u307E\u305B\u3093\u3002\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002","\u4FDD\u5B58\u3092\u78BA\u8A8D\u3067\u304D\u307E\u305B\u3093\u3002\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002")),15e3),window.tt.saveDataURL({dataURL:i,filename:a,extension:"png",saveToAlbum:"image",success(){o("saved",d("\u5199\u771F\u306B\u4FDD\u5B58\u3057\u307E\u3057\u305F\u3002","\u5199\u771F\u306B\u4FDD\u5B58\u3057\u307E\u3057\u305F\u3002"))},fail(s){console.warn("[photo-booth] Save failed:",(s==null?void 0:s.message)||"\u5229\u7528\u3067\u304D\u307E\u305B\u3093"),o("error",d("\u5199\u771F\u3078\u306E\u30A2\u30AF\u30BB\u30B9\u3092\u78BA\u8A8D\u3057\u3066\u3001\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002","\u5199\u771F\u3078\u306E\u30A2\u30AF\u30BB\u30B9\u3092\u78BA\u8A8D\u3057\u3066\u3001\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002"))},complete(){e||o("error",d("\u4FDD\u5B58\u3092\u78BA\u8A8D\u3067\u304D\u307E\u305B\u3093\u3002\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002","\u4FDD\u5B58\u3092\u78BA\u8A8D\u3067\u304D\u307E\u305B\u3093\u3002\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002"))}});else{let s=document.createElement("a");s.href=i,s.download=a+".png",s.hidden=!0,document.body.append(s),s.click(),s.remove(),o("downloaded",d("\u30C0\u30A6\u30F3\u30ED\u30FC\u30C9\u3092\u958B\u59CB\u3057\u307E\u3057\u305F\u3002","\u30C0\u30A6\u30F3\u30ED\u30FC\u30C9\u3092\u958B\u59CB\u3057\u307E\u3057\u305F\u3002"))}}catch(i){console.warn("[photo-booth] Export failed:",(i==null?void 0:i.message)||"\u5229\u7528\u3067\u304D\u307E\u305B\u3093"),o("error",d("\u753B\u50CF\u3092\u4FDD\u5B58\u3067\u304D\u307E\u305B\u3093\u3002\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002","\u753B\u50CF\u3092\u4FDD\u5B58\u3067\u304D\u307E\u305B\u3093\u3002\u3082\u3046\u4E00\u5EA6\u304A\u8A66\u3057\u304F\u3060\u3055\u3044\u3002"))}}f(r(".save-strip"),"click",Ut),x.push(()=>{Z++,clearTimeout(D)}),r(".retake").textContent=d("\u64AE\u308A\u76F4\u3059","\u64AE\u308A\u76F4\u3059"),r(".strip-view").setAttribute("aria-label",d("\u3042\u306A\u305F\u306E\u30D5\u30A9\u30C8\u30B9\u30C8\u30EA\u30C3\u30D7","\u3042\u306A\u305F\u306E\u30D5\u30A9\u30C8\u30B9\u30C8\u30EA\u30C3\u30D7")),r(".shutter").setAttribute("aria-label",d("3\u679A\u64AE\u5F71","3\u679A\u64AE\u5F71")),N();let ht="";function Q(){let t=!!P(),e=U==="shooting",o=String(t)+":"+String(e);if(ht===o)return;ht=o;let n=r(".cam-enable"),i=r(".shutter");n.hidden=t,i.hidden=!t,i.disabled=!t||e,i.setAttribute("aria-busy",String(e)),r(".shutter-label").textContent=e?d("\u64AE\u5F71\u4E2D\u2026","\u64AE\u5F71\u4E2D\u2026"):d("\u5199\u771F\u3092\u64AE\u308B","\u5199\u771F\u3092\u64AE\u308B")}Ft(),Q(),r(".guide").textContent=d("\u30DD\u30FC\u30BA\u3092\u6C7A\u3081\u30663\u679A\u64AE\u308D\u3046","\u30DD\u30FC\u30BA\u3092\u6C7A\u3081\u30663\u679A\u64AE\u308D\u3046"),f(r(".shutter"),"click",()=>{U!=="ready"||!P()||($(),M=[],A=3,U="shooting",Q(),w("shooting"))}),f(r(".retake"),"click",()=>{N(),$(),r(".strip-view").hidden=!0,U="ready",w("ready")});function St(){let t=r(".strip"),e=t.getContext("2d");e.setTransform(2,0,0,2,0,0),e.fillStyle="#fffdf3",e.fillRect(0,0,360,1050),M.forEach((o,n)=>{e.save(),e.filter="grayscale(1) contrast(1.1)",e.drawImage(o,20,20+n*316,320,300),e.restore()}),e.strokeStyle="#262323",e.lineWidth=2,e.strokeRect(9,9,342,1032),tt(e,"\u5C0F\u3055\u306A\u5E78\u305B\u306E\u8A18\u9332",180,989,14,"#292724","UIBody"),tt(e,new Date().toLocaleDateString("ja-JP",{month:"short",day:"numeric",year:"numeric"}),180,1015,11,"#666","UIBody"),ft(e,"fish",42,991,1.2),ft(e,"face",321,996,1.05),N(),r(".strip-view").hidden=!1,U="result",w("result"),u()}gt(t=>{if(Q(),wt(r(".live-booth canvas"),"#eee9dd"),U==="shooting"){if(!P()){U="ready",M=[],r(".countdown").textContent="",w("ready");return}if(A-=t,r(".countdown").textContent=A>0?Math.ceil(A):"",A<=0){let e=yt(640,600);if(!e)return;M.push(e),bt(),F(100,.08,.18,"triangle",60),l.dataset.shots=M.length,M.length===3?St():A=2.2}}}),w("ready"),xt(()=>{if(st(),r(".guide")){let t=String(_("GUIDE","\u30DD\u30FC\u30BA\u3092\u6C7A\u3081\u30663\u679A\u64AE\u308D\u3046"));r(".guide").textContent=t==="\u30DD\u30FC\u30BA\u3092\u6C7A\u3081\u30663\u679A\u64AE\u308D\u3046"?d(t,"\u30DD\u30FC\u30BA\u3092\u6C7A\u3081\u30663\u679A\u64AE\u308D\u3046"):t}})})();(()=>{let l=document.createElement("style");l.dataset.batch3Ui="20261116",l.textContent=`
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

.booth-label{top:30px;font-size:24px;line-height:1.3}
.guide{top:414px;font:400 18px/1.4 UIBody,system-ui,sans-serif}
.shutter{bottom:100px;min-height:52px}
.cam-status{top:78px;bottom:auto;font-size:12px;color:#655e50}
.strip-view{inset:30px 30px 50px;flex-direction:column;gap:14px}
.strip-view canvas{max-height:calc(100% - 68px);height:auto;max-width:100%;width:auto}
.retake{position:static;min-height:44px;flex:none;margin:0}
`,document.head.append(l)})();})();
