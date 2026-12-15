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

(()=>{{let c=document.createElement("style");c.setAttribute("data-locale-font","ja"),c.textContent='@font-face{font-family:"Arial";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"Playable JP";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"Playful";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:"UIBody";src:url("assets/fonts/japanese-ui.woff") format("woff");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}html,body{font-family:"Playable JP",sans-serif}html:lang(ja) button,html:lang(ja) input{line-height:1.4}',document.head.appendChild(c),document.documentElement.lang="ja"}function le(c,_){if(!c)throw new Error("Game mount target is missing");let b=String(_??""),J=x=>x.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(w,g)=>{if(g[0]==="#"){let p=g[1].toLowerCase()==="x",f=parseInt(g.slice(p?2:1),p?16:10);return f>0&&f<=1114111?String.fromCodePoint(f):"\uFFFD"}return{amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0"}[g.toLowerCase()]||w});for(;c.firstChild;)c.removeChild(c.firstChild);let C=[{element:c,tag:"",svg:c.namespaceURI==="http://www.w3.org/2000/svg"}],Z=/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i,y=0;for(;y<b.length;){if(b.startsWith("<!--",y)){let h=b.indexOf("-->",y+4);y=h<0?b.length:h+3;continue}if(b[y]!=="<"){let h=b.indexOf("<",y),q=h<0?b.length:h;C[C.length-1].element.appendChild(document.createTextNode(J(b.slice(y,q)))),y=q;continue}let x=y+1,w="";for(;x<b.length;x++){let h=b[x];if(w)h===w&&(w="");else if(h==='"'||h==="'")w=h;else if(h===">")break}if(x>=b.length)throw new Error("Incomplete game markup");let g=b.slice(y+1,x);if(y=x+1,/^\s*!/.test(g))continue;let p=/^\s*\/\s*([\w:-]+)/.exec(g);if(p){for(let h=C.length-1;h>0;h--)if(C[h].tag.toLowerCase()===p[1].toLowerCase()){C.length=h;break}continue}let f=/^\s*([\w:-]+)/.exec(g);if(!f)throw new Error("Invalid game markup");let S=f[1],l=C[C.length-1],W=S.toLowerCase()==="svg"||l.svg&&l.tag.toLowerCase()!=="foreignobject",T=W?document.createElementNS("http://www.w3.org/2000/svg",S):document.createElement(S),E=g.slice(f[0].length).replace(/\/\s*$/,""),L=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,U;for(;U=L.exec(E);){let h=U[1],q=J(U[2]??U[3]??U[4]??"");T.setAttribute(h,q)}l.element.appendChild(T),!Z.test(S)&&!/\/\s*$/.test(g)&&C.push({element:T,tag:S,svg:W})}return b}document.documentElement.lang="ja";(()=>{"use strict";let c=document.getElementById("root"),_=(e,t,n)=>Math.max(t,Math.min(n,e)),b=(e,t)=>e+Math.random()*(t-e),J=e=>e[Math.floor(Math.random()*e.length)],C=e=>e[e.length-1],Z=e=>{for(let t=e.length-1;t>0;t--){let n=Math.floor(Math.random()*(t+1));[e[t],e[n]]=[e[n],e[t]]}return e},y=[],x=[],w=!0,g=!1,p;function f(e,t,n,a){e.addEventListener(t,n,a),y.push(()=>e.removeEventListener(t,n,a))}function S(e,t,n="#faf8f1"){let a=document.createElement("style");a.textContent="@font-face{font-family:Playful;src:url('./assets/playful.woff2')}*{box-sizing:border-box}html,body,#root{width:100%;height:100%;margin:0;overflow:hidden}body{font-family:Arial,sans-serif;color:#24252a;-webkit-tap-highlight-color:transparent}button{font:inherit;border:0;cursor:pointer;touch-action:manipulation;min-height:42px;color:inherit}button:disabled{opacity:.4;cursor:default}button:focus-visible{outline:3px solid #5ca1d5;outline-offset:4px}.fit{position:absolute;width:390px;height:598px;transform-origin:0 0;overflow:hidden}canvas.stage{display:block;width:390px;height:598px;touch-action:none}.hud{position:absolute;left:30px;right:30px;top:28px;display:flex;justify-content:space-between;align-items:center;z-index:6;font-size:28px;font-weight:700;pointer-events:none}.hud.center{justify-content:center}.guide{position:absolute;z-index:9;top:185px;left:30px;right:30px;text-align:center;font-size:18px;font-weight:700;line-height:1.4;pointer-events:none;animation:breathe 2.2s ease-in-out infinite;transition:opacity .22s}.guide.gone{opacity:0;visibility:hidden}.pill{padding:11px 22px;background:#26262a;color:#fff;border-radius:26px;font-size:15px;font-weight:700}.quiet{background:transparent;color:inherit;border:1px solid #24252a40}.bottom{position:absolute;left:30px;right:30px;bottom:32px;display:flex;gap:10px;justify-content:center;align-items:center;z-index:8}.capability{font-size:13px;padding:9px 17px;border:1px solid #25252a25;border-radius:24px;background:#ffffffcf;min-height:40px}.status{position:absolute;left:30px;right:30px;bottom:82px;z-index:8;text-align:center;font-size:12px;color:#777;pointer-events:none}.modal{position:absolute;inset:0;z-index:30;background:#22242c33;display:grid;place-items:center;padding:30px}.modal[hidden]{display:none}.result{width:100%;max-width:320px;border-radius:22px;padding:32px 22px;background:#fffcf3;text-align:center;box-shadow:0 12px 50px #0002}.result h2{font-size:24px;line-height:1.2;margin:0 0 13px}.result .value{font-size:48px;font-weight:800;margin:12px 0}.result p{font-size:15px;line-height:1.5}.result button{margin-top:14px}.smallcaps{font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase}.flash{position:absolute;inset:0;z-index:25;background:white;pointer-events:none;opacity:0}.flash.fire{animation:flash .35s ease-out}@keyframes flash{from{opacity:.95}to{opacity:0}}@keyframes breathe{50%{opacity:.66;transform:scale(.975)}}@media(prefers-reduced-motion:reduce){.guide{animation:none}}"+e,document.head.append(a),c.style.background=n,le(c,'<div class="fit">'+t+"</div>");let o=c.querySelector(".fit");function i(){let s=c.getBoundingClientRect(),r=Math.min(s.width/390,s.height/598);o.style.transform=`translate(${(s.width-390*r)/2}px,${(s.height-598*r)/2}px) scale(${r})`,c.dataset.layout=`${Math.round(s.width)}x${Math.round(s.height)}`}i(),f(window,"resize",i)}function l(e){return c.querySelector(e)}function W(){var e;(e=l(".guide"))==null||e.classList.add("gone")}function T(e){c.dataset.phase=e}function E(){L(),W()}function L(){try{p||(p=new(window.AudioContext||window.webkitAudioContext)),p.state==="suspended"&&p.resume().catch(()=>{})}catch{}}function U(e=450,t=.08,n=.18,a="sine",o=0){if(!(!p||!w))try{let i=p.createOscillator(),s=p.createGain(),r=p.currentTime;i.type=a,i.frequency.setValueAtTime(e,r),o&&i.frequency.exponentialRampToValueAtTime(Math.max(30,o),r+t),s.gain.setValueAtTime(.001,r),s.gain.exponentialRampToValueAtTime(n,r+.006),s.gain.exponentialRampToValueAtTime(.001,r+t),i.connect(s),s.connect(p.destination),i.start(r),i.stop(r+t+.02),i.onended=()=>{i.disconnect(),s.disconnect()}}catch{}}function h(){U(523,.12,.18),setTimeout(()=>U(784,.17,.16),100)}function q(){U(180,.22,.18,"triangle",65)}function re(e){let t=0;function n(a){if(g)return;let o=Math.min(.035,(a-(t||a))/1e3);t=a,document.hidden||e(w?o:0,a/1e3),requestAnimationFrame(n)}requestAnimationFrame(n)}function xe(){let e=l("canvas.stage"),t=e.getContext("2d"),n=Math.min(2,window.devicePixelRatio||1);return e.width=390*n,e.height=598*n,t.scale(n,n),{canvas:e,ctx:t}}function ve(e,t=l("canvas.stage")){let n=t.getBoundingClientRect();return{x:(e.clientX-n.left)*390/n.width,y:(e.clientY-n.top)*598/n.height}}function ce(e,t,n,a,o,i){i=Math.min(Math.abs(a)/2,Math.abs(o)/2,i),e.moveTo(t+i,n),e.lineTo(t+a-i,n),e.quadraticCurveTo(t+a,n,t+a,n+i),e.lineTo(t+a,n+o-i),e.quadraticCurveTo(t+a,n+o,t+a-i,n+o),e.lineTo(t+i,n+o),e.quadraticCurveTo(t,n+o,t,n+o-i),e.lineTo(t,n+i),e.quadraticCurveTo(t,n,t+i,n),e.closePath()}function Fe(e,t,n,a,o,i,s,r){e.beginPath(),ce(e,t,n,a,o,i),s&&(e.fillStyle=s,e.fill()),r&&(e.strokeStyle=r,e.stroke())}function ke(e,t,n,a,o,i){e.beginPath(),e.arc(t,n,Math.max(.01,a),0,Math.PI*2),o&&(e.fillStyle=o,e.fill()),i&&(e.strokeStyle=i,e.stroke())}function Ce(e,t,n,a,o,i,s=2){e.beginPath(),e.moveTo(t,n),e.lineTo(a,o),e.strokeStyle=i,e.lineWidth=s,e.stroke()}function Ue(e,t,n,a,o=18,i="#25252a",s="UIBody",r="center"){e.font=`700 ${o}px ${s}`,e.fillStyle=i,e.textAlign=r,e.textBaseline="middle",e.fillText(t,n,a)}let K=[];function $(e){let t=e.split("/").pop().replace(/\.[^.]+$/,"").replace(/[^a-zA-Z0-9]/g,"_").toUpperCase();return String(te(t,e))}function ze(e){let t=new Image;return t.onerror=()=>{c.dataset.assetIssue="image"},t.src=$(e),K.push({im:t,path:e}),t}function ue(e,t,n,a,o,i){if(!t||!t.width)return;let s=t.videoWidth||t.width,r=t.videoHeight||t.height;if(!s||!r)return;let v=Math.max(o/s,i/r);e.save(),e.beginPath(),e.rect(n,a,o,i),e.clip(),e.drawImage(t,n+(o-s*v)/2,a+(i-r*v)/2,s*v,r*v),e.restore()}function Me(e,t,n,a,o){e.save(),e.beginPath(),e.arc(n,a,o,0,Math.PI*2),e.clip(),ue(e,t,n-o,a-o,o*2,o*2),e.restore()}function Ae(e,t,n,a){let o=l(".modal");if(!o)return;o.hidden=!1,o.querySelector("h2").textContent=e,o.querySelector(".value").textContent=t,o.querySelector("p").textContent=n;let i=o.querySelector("button");i.onclick=()=>{o.hidden=!0,E(),a()},T("result")}function Te(e="\u3082\u3046\u4E00\u5EA6\u904A\u3076"){return`<div class="modal" hidden><section class="result"><h2></h2><div class="value"></div><p></p><button class="pill">${e}</button></section></div>`}function Se(){let e=l(".flash");e&&(e.classList.remove("fire"),e.offsetWidth,e.classList.add("fire"))}let N=[];function Q(e){w=e,e||p==null||p.suspend().catch(()=>{});for(let t of N)t(e)}f(window,"message",e=>{var t;e.source===parent&&((t=e.data)==null?void 0:t.type)==="playable-active"&&Q(e.data.active===!0)}),f(document,"visibilitychange",()=>{Q(!document.hidden)}),f(window,"pagehide",()=>{g=!0,y.splice(0).forEach(e=>e()),x.splice(0).forEach(e=>e()),p==null||p.close().catch(()=>{})});let ee={};function te(e,t){return ee[e]??t}async function fe(e=()=>{}){let t=new AbortController,n=setTimeout(()=>t.abort(),1600);try{let a=await fetch("./game.config.json",{signal:t.signal});if(!a.ok)throw Error("\u8A2D\u5B9A\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093");let o=await a.json();for(let i of["texts","tweaks","images"])for(let s of o[i]||[])ee[s.id]=i==="images"?s.path:s.value;for(let i of K){let s=$(i.path);i.im.getAttribute("src")!==s&&(i.im.src=s)}for(let i of c.querySelectorAll('img[src^="./assets/"]'))i.src=$(i.getAttribute("src"));e(),c.dataset.config="loaded"}catch{c.dataset.config="defaults"}finally{clearTimeout(n)}}let u=null,d=null,z=null,R=null,D=!1,P=!1,F="",ne=()=>{};function M(){u==null||u.getTracks().forEach(e=>e.stop()),u=null,d==null||d.close().catch(()=>{}),d=z=R=null,D=!1}async function ie(){var e;if(!D){D=!0;try{if(!((e=navigator.mediaDevices)!=null&&e.getUserMedia))throw Error("\u30DE\u30A4\u30AF\u3092\u5229\u7528\u3067\u304D\u307E\u305B\u3093");if(u=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:!0,noiseSuppression:!0,autoGainControl:!1}}),g||!w||F==="hold"){M();return}d=new(window.AudioContext||window.webkitAudioContext),await d.resume();let t=d.createMediaStreamSource(u);z=d.createAnalyser(),z.fftSize=1024,t.connect(z),R=new Float32Array(z.fftSize),l(".mic-enable").textContent="\u30DE\u30A4\u30AF\u4F7F\u7528\u4E2D",l(".mic-status").textContent="\u97F3\u58F0\u5165\u529B\u4E2D\u30FB\u9577\u62BC\u3057\u3067\u3082\u904A\u3079\u307E\u3059",c.dataset.microphone="enabled"}catch{D=!1,l(".mic-enable").textContent="\u30DE\u30A4\u30AF\u3092\u30AA\u30F3",l(".mic-status").textContent="\u30DE\u30A4\u30AF\u3092\u4F7F\u3048\u307E\u305B\u3093\u30FB\u9577\u62BC\u3057\u3067\u904A\u3079\u307E\u3059",c.dataset.microphone="unavailable"}}}function de(){if(P)return .9;if(!z||!w)return 0;z.getFloatTimeDomainData(R);let e=0;for(let t of R)e+=t*t;return _((Math.sqrt(e/R.length)-.012)*14,0,1)}function pe(){f(l(".mic-enable"),"click",()=>{L(),ie()});let e=l(".voice-hold");f(e,"pointerdown",t=>{t.preventDefault(),E(),H("hold"),P=!0,e.setPointerCapture(t.pointerId)});for(let t of["pointerup","pointercancel","lostpointercapture"])f(e,t,()=>P=!1);f(window,"keydown",t=>{t.code==="Space"&&!t.repeat&&(t.preventDefault(),E(),H("hold"),P=!0)}),f(window,"keyup",t=>{t.code==="Space"&&(P=!1)}),N.push(t=>{if(t){if(d==null||d.resume().catch(()=>{}),u)for(let n of u.getTracks())n.enabled=!0}else if(P=!1,d==null||d.suspend().catch(()=>{}),u)for(let n of u.getTracks())n.enabled=!1}),x.push(M),ge()}function he(e="\u9577\u62BC\u3057\u3067\u904A\u3076"){return`<div class="status mic-status" hidden></div><div class="bottom"><button class="capability mic-enable">\u30DE\u30A4\u30AF\u3092\u30AA\u30F3</button><button class="capability voice-hold">${e}</button></div>`}function H(e){F=e,e==="hold"&&(u||D)&&M(),ne()}function ge(){let e=l(".mic-enable"),t=l(".voice-hold"),n=e.parentElement,a=l(".mic-status"),o=!0,i=document.createElement("style");i.textContent="#root .bottom.voice-mode-selected{display:flex!important;justify-content:center!important;align-items:center!important}#root .bottom.voice-mode-selected>.capability{flex:0 1 auto!important;width:auto!important;min-width:150px;max-width:260px}#root .bottom>.capability[hidden]{display:none!important}",document.head.append(i);function s(){g||(e.hidden=F==="hold",t.hidden=F==="voice",n.classList.toggle("voice-mode-selected",!!F),c.dataset.voiceControl=F||"choice",F==="hold"&&(a.textContent="",a.hidden=!0))}ne=s,f(e,"click",()=>H("voice"),{capture:!0});let r=new MutationObserver(()=>{let v=c.dataset.microphone;F==="voice"&&["unavailable","error","off"].includes(v)&&(F=""),F==="hold"&&u&&M(),s()});r.observe(c,{attributes:!0,attributeFilter:["data-microphone"]}),x.push(()=>r.disconnect()),s()}function me(){let e=l(".mic-enable"),t=l(".mic-status"),n=new URLSearchParams(location.search).get("lang")||document.documentElement.lang||"en",o=!0?{idle:"\u30DE\u30A4\u30AF\u3092\u30AA\u30F3",requesting:"\u63A5\u7D9A\u4E2D\u2026",active:"\u30DE\u30A4\u30AF\u4F7F\u7528\u4E2D",paused:"\u30DE\u30A4\u30AF\u4E00\u6642\u505C\u6B62\u4E2D",start:"\u30DE\u30A4\u30AF\u3092\u30AA\u30F3",stop:"\u30DE\u30A4\u30AF\u3092\u30AA\u30D5",listening:"",fallback:"",unavailable:"\u5229\u7528\u3067\u304D\u307E\u305B\u3093\u30FB\u30DC\u30BF\u30F3\u3067\u904A\u3079\u307E\u3059"}:{idle:"\u30DE\u30A4\u30AF\u3092\u30AA\u30F3",requesting:"\u63A5\u7D9A\u4E2D\u2026",active:"\u30DE\u30A4\u30AF\u4F7F\u7528\u4E2D",paused:"\u30DE\u30A4\u30AF\u4E00\u6642\u505C\u6B62\u4E2D",start:"\u30DE\u30A4\u30AF\u3092\u30AA\u30F3",stop:"\u30DE\u30A4\u30AF\u3092\u30AA\u30D5",listening:"",fallback:"",unavailable:"\u30DE\u30A4\u30AF\u3092\u4F7F\u3048\u307E\u305B\u3093\u30FB\u9577\u62BC\u3057\u3067\u904A\u3079\u307E\u3059"},i=document.createElement("style");i.textContent=".bottom .capability.mic-enable{display:flex;align-items:center;justify-content:center;gap:7px;min-width:0;flex:1 1 174px}.mic-enable .mic-icon{width:18px;height:18px;flex:none}.mic-enable .mic-record-dot{width:10px;height:10px;flex:none;background:currentColor;border-radius:50%}.bottom .capability.mic-enable.is-listening{background:#d94646;border-color:#d94646;color:#fff;box-shadow:0 2px 8px #bd333326}.mic-enable .mic-button-label{white-space:nowrap}",document.head.append(i);let s=!1,r=!1,v="",V=null,G=null;function ye(){var B;let m=((B=u==null?void 0:u.getAudioTracks)==null?void 0:B.call(u))||[];return w&&!!z&&(d==null?void 0:d.state)==="running"&&m.some(A=>A.readyState==="live"&&A.enabled&&!A.muted)}function k(){var se;if(g)return;let m=ye(),B=!!((se=u==null?void 0:u.getAudioTracks)!=null&&se.call(u).some(Y=>Y.readyState==="live")),A=s?"requesting":m?"active":B?"paused":r?"unavailable":"idle";if(e.disabled=s,e.setAttribute("aria-pressed",String(m)),e.classList.toggle("is-listening",m),e.setAttribute("aria-label",B?o.stop:o.start),e.dataset.micState=A,c.dataset.microphone=m?"enabled":A==="idle"?"off":A,A!==v){let Y=m?'<span class="mic-record-dot" aria-hidden="true"></span>':'<svg class="mic-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="8" y="3" width="8" height="12" rx="4"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/></svg>',we=s?o.requesting:m?o.active:B?o.paused:o.idle;le(e,Y+'<span class="mic-button-label">'+we+"</span>"),t.textContent=m?o.listening:r?o.unavailable:o.fallback,v=A}}function X(){if(u&&V!==u){V=u;for(let m of u.getAudioTracks())f(m,"ended",()=>{M(),r=!1,k()}),f(m,"mute",k),f(m,"unmute",k)}d&&G!==d&&(G=d,f(d,"statechange",k))}f(e,"click",async m=>{if(m.preventDefault(),m.stopImmediatePropagation(),!(s||g)){if(u){M(),r=!1,k();return}if(L(),r=!1,s=!0,k(),await ie(),s=!1,g||!w){M(),k();return}(!u||!d||!z)&&(M(),r=!0),X(),v="",k()}},{capture:!0}),N.push(()=>{Promise.resolve().then(()=>{X(),k()})}),X(),k()}function be(e){let t=l(e==="camera"?".cam-status":".mic-status");if(!t)return;let n=!0;t.setAttribute("role","status"),t.setAttribute("aria-live","polite");function a(){var V;let r="";if(e==="camera")["requesting","unavailable"].includes(c.dataset.camera)&&(r=t.textContent);else{let G=((V=l(".mic-enable"))==null?void 0:V.dataset.micState)||c.dataset.microphone;G==="requesting"?r="\u30DE\u30A4\u30AF\u3078\u306E\u30A2\u30AF\u30BB\u30B9\u3092\u8A31\u53EF":["unavailable","error"].includes(G)&&(r="\u30DE\u30A4\u30AF\u3092\u5229\u7528\u3067\u304D\u307E\u305B\u3093")}t.textContent!==r&&(t.textContent=r);let v=!r.trim();t.hidden!==v&&(t.hidden=v)}let o=new MutationObserver(a);o.observe(t,{childList:!0,characterData:!0,subtree:!0});let i=new MutationObserver(a);i.observe(c,{attributes:!0,attributeFilter:[e==="camera"?"data-camera":"data-microphone"]});let s=l(".mic-enable");s&&i.observe(s,{attributes:!0,attributeFilter:["data-mic-state"]}),a(),x.push(()=>{o.disconnect(),i.disconnect()})}S(".fit{background:#fff;color:#755f43}.puppy{position:absolute;left:35px;top:168px;width:320px;height:267px;object-fit:contain;transform-origin:50% 80%}.sleep-z{position:absolute;top:193px;right:81px;font:23px Georgia;color:#a69e8c;transform:rotate(10deg)}.guide{top:112px;font-weight:500;color:#7b725f}.hud{font-size:24px;justify-content:flex-end}.wake-meter{position:absolute;left:55px;right:55px;top:455px;height:9px;border-radius:10px;background:#ece9e2;overflow:hidden}.wake-fill{height:100%;width:0;background:#d0ac65;border-radius:10px}.wake-label{position:absolute;left:55px;top:432px;font-size:10px;letter-spacing:2px}.ending{position:absolute;inset:0;z-index:30;display:flex;flex-direction:column;align-items:center;justify-content:space-between;padding:96px 30px 50px;text-align:center;pointer-events:auto}.ending[hidden]{display:none}.ending h2{font-size:24px;margin:0;max-width:100%;overflow-wrap:anywhere}.ending button{position:static;flex:none;transform:none;background:#9e8154;white-space:nowrap;min-height:44px}.fit.puppy-result>.bottom,.fit.puppy-result>.mic-status,.fit.puppy-result>.guide{visibility:hidden;pointer-events:none}.status{color:#9c907b}.capability{color:#78674a}.bottom{bottom:22px}",`<div class="hud"><span class="time">20s</span></div><div class="guide">\u58F0\u3092\u51FA\u3057\u3066\u5B50\u72AC\u3092\u8D77\u3053\u305D\u3046\uFF01</div><img class="puppy" src="./assets/puppy-sleep.webp" alt="\u7720\u3063\u3066\u3044\u308B\u5B50\u72AC"><div class="sleep-z">z \u1DBB</div><div class="wake-meter"><div class="wake-fill"></div></div>${he("\u9577\u62BC\u3057\u3067\u547C\u3076")}<section class="ending" role="dialog" aria-modal="true" aria-labelledby="puppy-ending-title" hidden><h2 id="puppy-ending-title"></h2><button class="pill">\u3082\u3046\u4E00\u5EA6</button></section>`,"#fff"),be("microphone");let j="ready",I=0,O=20;function oe(){l(".fit").classList.remove("puppy-result"),j="ready",I=0,O=20,l(".time").textContent="20s",l(".puppy").src=$("./assets/puppy-sleep.webp"),l(".sleep-z").hidden=!1,l(".ending").hidden=!0,l(".wake-fill").style.width="0%",T("ready")}function ae(e){j="result",P=!1,M(),l(".fit").classList.add("puppy-result"),T(e?"awake":"failed"),l(".ending").hidden=!1,l(".ending h2").textContent=e?"\u304A\u306F\u3088\u3046\u3001\u5B50\u72AC\u3061\u3083\u3093\uFF01":"\u307E\u3060\u5922\u306E\u4E2D\u2026",l(".sleep-z").hidden=e,e?(l(".puppy").src=$("./assets/puppy-awake.webp"),h()):q(),l(".ending button").focus({preventScroll:!0})}f(l(".ending"),"keydown",e=>e.stopPropagation()),f(l(".ending"),"keyup",e=>e.stopPropagation()),f(l(".ending button"),"click",()=>{E(),oe()}),pe(),me(),re((e,t)=>{let n=de();j==="ready"&&n>.12&&(j="playing",E(),T("playing")),j==="playing"&&(O=Math.max(0,O-e),I=_(I+e*(n>.12?n*.26:-.08),0,1),l(".time").textContent=Math.ceil(O)+"s",l(".wake-fill").style.width=I*100+"%",c.dataset.wake=String(I),I>=1?ae(!0):O<=0&&ae(!1)),l(".puppy").style.transform=j==="result"&&I>=1?"none":`scale(${1+Math.sin(t*2)*.008},${1+Math.sin(t*2)*.013})`}),oe(),fe(()=>{l(".guide")&&(l(".guide").textContent=String(te("GUIDE","\u58F0\u3092\u51FA\u3057\u3066\u5B50\u72AC\u3092\u8D77\u3053\u305D\u3046\uFF01")))})})();(()=>{let c=document.createElement("style");c.dataset.batch3Ui="20261116",c.textContent=`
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

.guide{font:400 18px/1.4 UIBody,system-ui,sans-serif;top:110px;color:#655a48}
.hud{font-family:Playful,UIBody,sans-serif;font-size:28px;justify-content:center}
.wake-label{font-size:12px;letter-spacing:1.4px;color:#6a573a}
.status{color:#72634f}.capability{color:#65523b;background:#fffdf7;border-color:#9f896455}
.ending{padding-top:96px}.ending h2{font:600 24px/1.3 Playful,UIBody,sans-serif}
.ending button{font-size:16px}
`,document.head.append(c)})();})();
