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

(()=>{function St(l,Z){if(!l)throw new Error("Game mount target is missing");let k=String(Z??""),at=S=>S.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(A,y)=>{if(y[0]==="#"){let b=y[1].toLowerCase()==="x",f=parseInt(y.slice(b?2:1),b?16:10);return f>0&&f<=1114111?String.fromCodePoint(f):"\uFFFD"}return{amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\xA0"}[y.toLowerCase()]||A});for(;l.firstChild;)l.removeChild(l.firstChild);let L=[{element:l,tag:"",svg:l.namespaceURI==="http://www.w3.org/2000/svg"}],dt=/^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i,z=0;for(;z<k.length;){if(k.startsWith("<!--",z)){let x=k.indexOf("-->",z+4);z=x<0?k.length:x+3;continue}if(k[z]!=="<"){let x=k.indexOf("<",z),j=x<0?k.length:x;L[L.length-1].element.appendChild(document.createTextNode(at(k.slice(z,j)))),z=j;continue}let S=z+1,A="";for(;S<k.length;S++){let x=k[S];if(A)x===A&&(A="");else if(x==='"'||x==="'")A=x;else if(x===">")break}if(S>=k.length)throw new Error("Incomplete game markup");let y=k.slice(z+1,S);if(z=S+1,/^\s*!/.test(y))continue;let b=/^\s*\/\s*([\w:-]+)/.exec(y);if(b){for(let x=L.length-1;x>0;x--)if(L[x].tag.toLowerCase()===b[1].toLowerCase()){L.length=x;break}continue}let f=/^\s*([\w:-]+)/.exec(y);if(!f)throw new Error("Invalid game markup");let $=f[1],d=L[L.length-1],J=$.toLowerCase()==="svg"||d.svg&&d.tag.toLowerCase()!=="foreignobject",D=J?document.createElementNS("http://www.w3.org/2000/svg",$):document.createElement($),F=y.slice(f[0].length).replace(/\/\s*$/,""),X=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,q;for(;q=X.exec(F);){let x=q[1],j=at(q[2]??q[3]??q[4]??"");D.setAttribute(x,j)}d.element.appendChild(D),!dt.test($)&&!/\/\s*$/.test(y)&&L.push({element:D,tag:$,svg:J})}return k}(()=>{"use strict";let l=document.getElementById("root"),Z=(t,e,o)=>Math.max(e,Math.min(o,t)),k=(t,e)=>t+Math.random()*(e-t),at=t=>t[Math.floor(Math.random()*t.length)],L=t=>t[t.length-1],dt=t=>{for(let e=t.length-1;e>0;e--){let o=Math.floor(Math.random()*(e+1));[t[e],t[o]]=[t[o],t[e]]}return t},z=[],S=[],A=!0,y=!1,b;function f(t,e,o,r){t.addEventListener(e,o,r),z.push(()=>t.removeEventListener(e,o,r))}function $(t,e,o="#faf8f1"){let r=document.createElement("style");r.textContent="@font-face{font-family:Playful;src:url('./assets/playful.woff2')}*{box-sizing:border-box}html,body,#root{width:100%;height:100%;margin:0;overflow:hidden}body{font-family:Arial,sans-serif;color:#24252a;-webkit-tap-highlight-color:transparent}button{font:inherit;border:0;cursor:pointer;touch-action:manipulation;min-height:42px;color:inherit}button:disabled{opacity:.4;cursor:default}button:focus-visible{outline:3px solid #5ca1d5;outline-offset:4px}.fit{position:absolute;width:390px;height:598px;transform-origin:0 0;overflow:hidden}canvas.stage{display:block;width:390px;height:598px;touch-action:none}.hud{position:absolute;left:30px;right:30px;top:28px;display:flex;justify-content:space-between;align-items:center;z-index:6;font-size:28px;font-weight:700;pointer-events:none}.hud.center{justify-content:center}.guide{position:absolute;z-index:9;top:185px;left:30px;right:30px;text-align:center;font-size:18px;font-weight:700;line-height:1.4;pointer-events:none;animation:breathe 2.2s ease-in-out infinite;transition:opacity .22s}.guide.gone{opacity:0;visibility:hidden}.pill{padding:11px 22px;background:#26262a;color:#fff;border-radius:26px;font-size:15px;font-weight:700}.quiet{background:transparent;color:inherit;border:1px solid #24252a40}.bottom{position:absolute;left:30px;right:30px;bottom:32px;display:flex;gap:10px;justify-content:center;align-items:center;z-index:8}.capability{font-size:13px;padding:9px 17px;border:1px solid #25252a25;border-radius:24px;background:#ffffffcf;min-height:40px}.status{position:absolute;left:30px;right:30px;bottom:82px;z-index:8;text-align:center;font-size:12px;color:#777;pointer-events:none}.modal{position:absolute;inset:0;z-index:30;background:#22242c33;display:grid;place-items:center;padding:30px}.modal[hidden]{display:none}.result{width:100%;max-width:320px;border-radius:22px;padding:32px 22px;background:#fffcf3;text-align:center;box-shadow:0 12px 50px #0002}.result h2{font-size:24px;line-height:1.2;margin:0 0 13px}.result .value{font-size:48px;font-weight:800;margin:12px 0}.result p{font-size:15px;line-height:1.5}.result button{margin-top:14px}.smallcaps{font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase}.flash{position:absolute;inset:0;z-index:25;background:white;pointer-events:none;opacity:0}.flash.fire{animation:flash .35s ease-out}@keyframes flash{from{opacity:.95}to{opacity:0}}@keyframes breathe{50%{opacity:.66;transform:scale(.975)}}@media(prefers-reduced-motion:reduce){.guide{animation:none}}"+t,document.head.append(r),l.style.background=o,St(l,'<div class="fit">'+e+"</div>");let i=l.querySelector(".fit");function n(){let a=l.getBoundingClientRect(),s=Math.min(a.width/390,a.height/598);i.style.transform=`translate(${(a.width-390*s)/2}px,${(a.height-598*s)/2}px) scale(${s})`,l.dataset.layout=`${Math.round(a.width)}x${Math.round(a.height)}`}n(),f(window,"resize",n)}function d(t){return l.querySelector(t)}function J(){var t;(t=d(".guide"))==null||t.classList.add("gone")}function D(t){l.dataset.phase=t}function F(){X(),J()}function X(){try{b||(b=new(window.AudioContext||window.webkitAudioContext)),b.state==="suspended"&&b.resume().catch(()=>{})}catch{}}function q(t=450,e=.08,o=.18,r="sine",i=0){if(!(!b||!A))try{let n=b.createOscillator(),a=b.createGain(),s=b.currentTime;n.type=r,n.frequency.setValueAtTime(t,s),i&&n.frequency.exponentialRampToValueAtTime(Math.max(30,i),s+e),a.gain.setValueAtTime(.001,s),a.gain.exponentialRampToValueAtTime(o,s+.006),a.gain.exponentialRampToValueAtTime(.001,s+e),n.connect(a),a.connect(b.destination),n.start(s),n.stop(s+e+.02),n.onended=()=>{n.disconnect(),a.disconnect()}}catch{}}function x(){q(523,.12,.18),setTimeout(()=>q(784,.17,.16),100)}function j(){q(180,.22,.18,"triangle",65)}function At(t){let e=0;function o(r){if(y)return;let i=Math.min(.035,(r-(e||r))/1e3);e=r,document.hidden||t(A?i:0,r/1e3),requestAnimationFrame(o)}requestAnimationFrame(o)}function jt(){let t=d("canvas.stage"),e=t.getContext("2d"),o=Math.min(2,window.devicePixelRatio||1);return t.width=390*o,t.height=598*o,e.scale(o,o),{canvas:t,ctx:e}}function Vt(t,e=d("canvas.stage")){let o=e.getBoundingClientRect();return{x:(t.clientX-o.left)*390/o.width,y:(t.clientY-o.top)*598/o.height}}function Pt(t,e,o,r,i,n){n=Math.min(Math.abs(r)/2,Math.abs(i)/2,n),t.moveTo(e+n,o),t.lineTo(e+r-n,o),t.quadraticCurveTo(e+r,o,e+r,o+n),t.lineTo(e+r,o+i-n),t.quadraticCurveTo(e+r,o+i,e+r-n,o+i),t.lineTo(e+n,o+i),t.quadraticCurveTo(e,o+i,e,o+i-n),t.lineTo(e,o+n),t.quadraticCurveTo(e,o,e+n,o),t.closePath()}function Yt(t,e,o,r,i,n,a,s){t.beginPath(),Pt(t,e,o,r,i,n),a&&(t.fillStyle=a,t.fill()),s&&(t.strokeStyle=s,t.stroke())}function Gt(t,e,o,r,i,n){t.beginPath(),t.arc(e,o,Math.max(.01,r),0,Math.PI*2),i&&(t.fillStyle=i,t.fill()),n&&(t.strokeStyle=n,t.stroke())}function Xt(t,e,o,r,i,n,a=2){t.beginPath(),t.moveTo(e,o),t.lineTo(r,i),t.strokeStyle=n,t.lineWidth=a,t.stroke()}function _t(t,e,o,r,i=18,n="#25252a",a="UIBody",s="center"){t.font=`700 ${i}px ${a}`,t.fillStyle=n,t.textAlign=s,t.textBaseline="middle",t.fillText(e,o,r)}let ut=[];function st(t){let e=t.split("/").pop().replace(/\.[^.]+$/,"").replace(/[^a-zA-Z0-9]/g,"_").toUpperCase();return String(ht(e,t))}function Q(t){let e=new Image;return e.onerror=()=>{l.dataset.assetIssue="image"},e.src=st(t),ut.push({im:e,path:t}),e}function Tt(t,e,o,r,i,n){if(!e||!e.width)return;let a=e.videoWidth||e.width,s=e.videoHeight||e.height;if(!a||!s)return;let c=Math.max(i/a,n/s);t.save(),t.beginPath(),t.rect(o,r,i,n),t.clip(),t.drawImage(e,o+(i-a*c)/2,r+(n-s*c)/2,a*c,s*c),t.restore()}function Nt(t,e,o,r,i){t.save(),t.beginPath(),t.arc(o,r,i,0,Math.PI*2),t.clip(),Tt(t,e,o-i,r-i,i*2,i*2),t.restore()}function Bt(t,e,o,r){let i=d(".modal");if(!i)return;i.hidden=!1,i.querySelector("h2").textContent=t,i.querySelector(".value").textContent=e,i.querySelector("p").textContent=o;let n=i.querySelector("button");n.onclick=()=>{i.hidden=!0,F(),r()},D("result")}function It(t="Play again"){return`<div class="modal" hidden><section class="result"><h2></h2><div class="value"></div><p></p><button class="pill">${t}</button></section></div>`}function Kt(){let t=d(".flash");t&&(t.classList.remove("fire"),t.offsetWidth,t.classList.add("fire"))}let rt=[];function ft(t){A=t,t||b==null||b.suspend().catch(()=>{});for(let e of rt)e(t)}f(window,"message",t=>{var e;t.source===parent&&((e=t.data)==null?void 0:e.type)==="playable-active"&&ft(t.data.active===!0)}),f(document,"visibilitychange",()=>{ft(!document.hidden)}),f(window,"pagehide",()=>{y=!0,z.splice(0).forEach(t=>t()),S.splice(0).forEach(t=>t()),b==null||b.close().catch(()=>{})});let pt={};function ht(t,e){return pt[t]??e}async function qt(t=()=>{}){let e=new AbortController,o=setTimeout(()=>e.abort(),1600);try{let r=await fetch("./game.config.json",{signal:e.signal});if(!r.ok)throw Error("Config unavailable");let i=await r.json();for(let n of["texts","tweaks","images"])for(let a of i[n]||[])pt[a.id]=n==="images"?a.path:a.value;for(let n of ut){let a=st(n.path);n.im.getAttribute("src")!==a&&(n.im.src=a)}for(let n of l.querySelectorAll('img[src^="./assets/"]'))n.src=st(n.getAttribute("src"));t(),l.dataset.config="loaded"}catch{l.dataset.config="defaults"}finally{clearTimeout(o)}}let u=null,g=null,R=null,_=null,N=!1,V=!1,E="",gt=()=>{};function U(){u==null||u.getTracks().forEach(t=>t.stop()),u=null,g==null||g.close().catch(()=>{}),g=R=_=null,N=!1}async function mt(){var t;if(!N){N=!0;try{if(!((t=navigator.mediaDevices)!=null&&t.getUserMedia))throw Error("No microphone");if(u=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:!0,noiseSuppression:!0,autoGainControl:!1}}),y||!A||E==="hold"){U();return}g=new(window.AudioContext||window.webkitAudioContext),await g.resume();let e=g.createMediaStreamSource(u);R=g.createAnalyser(),R.fftSize=1024,e.connect(R),_=new Float32Array(R.fftSize),d(".mic-enable").textContent="Mic on",d(".mic-status").textContent="Listening \xB7 Space or hold also works",l.dataset.microphone="enabled"}catch{N=!1,d(".mic-enable").textContent="Enable microphone",d(".mic-status").textContent="Mic unavailable \xB7 hold the button to play",l.dataset.microphone="unavailable"}}}function Et(){if(V)return .9;if(!R||!A)return 0;R.getFloatTimeDomainData(_);let t=0;for(let e of _)t+=e*e;return Z((Math.sqrt(t/_.length)-.012)*14,0,1)}function Lt(){f(d(".mic-enable"),"click",()=>{X(),mt()});let t=d(".voice-hold");f(t,"pointerdown",e=>{e.preventDefault(),F(),lt("hold"),V=!0,t.setPointerCapture(e.pointerId)});for(let e of["pointerup","pointercancel","lostpointercapture"])f(t,e,()=>V=!1);f(window,"keydown",e=>{e.code==="Space"&&!e.repeat&&(e.preventDefault(),F(),lt("hold"),V=!0)}),f(window,"keyup",e=>{e.code==="Space"&&(V=!1)}),rt.push(e=>{if(e){if(g==null||g.resume().catch(()=>{}),u)for(let o of u.getTracks())o.enabled=!0}else if(V=!1,g==null||g.suspend().catch(()=>{}),u)for(let o of u.getTracks())o.enabled=!1}),S.push(U),Ht()}function Rt(t="Hold to try"){return`<div class="status mic-status" hidden></div><div class="bottom"><button class="capability mic-enable">Enable microphone</button><button class="capability voice-hold">${t}</button></div>`}function lt(t){E=t,t==="hold"&&(u||N)&&U(),gt()}function Ht(){let t=d(".mic-enable"),e=d(".voice-hold"),o=t.parentElement,r=d(".mic-status"),i=(new URLSearchParams(location.search).get("lang")||document.documentElement.lang||"en").toLowerCase().startsWith("it"),n=document.createElement("style");n.textContent="#root .bottom.voice-mode-selected{display:flex!important;justify-content:center!important;align-items:center!important}#root .bottom.voice-mode-selected>.capability{flex:0 1 auto!important;width:auto!important;min-width:150px;max-width:260px}#root .bottom>.capability[hidden]{display:none!important}",document.head.append(n);function a(){y||(t.hidden=E==="hold",e.hidden=E==="voice",o.classList.toggle("voice-mode-selected",!!E),l.dataset.voiceControl=E||"choice",E==="hold"&&(r.textContent="",r.hidden=!0))}gt=a,f(t,"click",()=>lt("voice"),{capture:!0});let s=new MutationObserver(()=>{let c=l.dataset.microphone;E==="voice"&&["unavailable","error","off"].includes(c)&&(E=""),E==="hold"&&u&&U(),a()});s.observe(l,{attributes:!0,attributeFilter:["data-microphone"]}),S.push(()=>s.disconnect()),a()}function Ut(){let t=d(".mic-enable"),e=d(".mic-status"),i=(new URLSearchParams(location.search).get("lang")||document.documentElement.lang||"en").toLowerCase().startsWith("it")?{idle:"Mic spento",requesting:"Connessione\u2026",active:"Mic attivo",paused:"Mic in pausa",start:"Attiva microfono",stop:"Disattiva microfono",listening:"",fallback:"",unavailable:"Non disponibile \xB7 usa il pulsante"}:{idle:"Mic off",requesting:"Connecting\u2026",active:"Mic on",paused:"Mic paused",start:"Start microphone",stop:"Stop microphone",listening:"",fallback:"",unavailable:"Mic unavailable \xB7 hold the button to play"},n=document.createElement("style");n.textContent=".bottom .capability.mic-enable{display:flex;align-items:center;justify-content:center;gap:7px;min-width:0;flex:1 1 174px}.mic-enable .mic-icon{width:18px;height:18px;flex:none}.mic-enable .mic-record-dot{width:10px;height:10px;flex:none;background:currentColor;border-radius:50%}.bottom .capability.mic-enable.is-listening{background:#d94646;border-color:#d94646;color:#fff;box-shadow:0 2px 8px #bd333326}.mic-enable .mic-button-label{white-space:nowrap}",document.head.append(n);let a=!1,s=!1,c="",m=null,v=null;function M(){var P;let h=((P=u==null?void 0:u.getAudioTracks)==null?void 0:P.call(u))||[];return A&&!!R&&(g==null?void 0:g.state)==="running"&&h.some(I=>I.readyState==="live"&&I.enabled&&!I.muted)}function C(){var K;if(y)return;let h=M(),P=!!((K=u==null?void 0:u.getAudioTracks)!=null&&K.call(u).some(W=>W.readyState==="live")),I=a?"requesting":h?"active":P?"paused":s?"unavailable":"idle";if(t.disabled=a,t.setAttribute("aria-pressed",String(h)),t.classList.toggle("is-listening",h),t.setAttribute("aria-label",P?i.stop:i.start),t.dataset.micState=I,l.dataset.microphone=h?"enabled":I==="idle"?"off":I,I!==c){let W=h?'<span class="mic-record-dot" aria-hidden="true"></span>':'<svg class="mic-icon" viewBox="0 0 16 16" fill="currentColor" shape-rendering="crispEdges" aria-hidden="true"><path d="M6 1h4v1h1v7h-1v1H6V9H5V2h1zM3 7h1v3h1v1h6v-1h1V7h1v4h-1v1H9v2h3v1H4v-1h3v-2H4v-1H3z"/></svg>',it=a?i.requesting:h?i.active:P?i.paused:i.idle;St(t,W+'<span class="mic-button-label">'+it+"</span>"),e.textContent=h?i.listening:s?i.unavailable:i.fallback,c=I}}function H(){if(u&&m!==u){m=u;for(let h of u.getAudioTracks())f(h,"ended",()=>{U(),s=!1,C()}),f(h,"mute",C),f(h,"unmute",C)}g&&v!==g&&(v=g,f(g,"statechange",C))}f(t,"click",async h=>{if(h.preventDefault(),h.stopImmediatePropagation(),!(a||y)){if(u){U(),s=!1,C();return}if(X(),s=!1,a=!0,C(),await mt(),a=!1,y||!A){U(),C();return}(!u||!g||!R)&&(U(),s=!0),H(),c="",C()}},{capture:!0}),rt.push(()=>{Promise.resolve().then(()=>{H(),C()})}),H(),C()}function Wt(){let t=d("canvas.stage"),e=t.getContext("2d"),o=d(".fit"),r={left:0,top:0,right:390,bottom:598};l.style.position="relative",l.style.isolation="isolate",l.prepend(t),o.style.background="transparent",o.style.zIndex="1",Object.assign(t.style,{position:"absolute",inset:"0",width:"100%",height:"100%",zIndex:"0",pointerEvents:"none"});function i(){let n=l.getBoundingClientRect();if(!n.width||!n.height)return;let a=Math.min(2,window.devicePixelRatio||1),s=Math.min(n.width/390,n.height/598),c=(n.width-390*s)/2,m=(n.height-598*s)/2,v=Math.round(n.width*a),M=Math.round(n.height*a);(t.width!==v||t.height!==M)&&(t.width=v,t.height=M),e.setTransform(a*s,0,0,a*s,a*c,a*m),e.imageSmoothingEnabled=!1,Object.assign(r,{left:-c/s,top:-m/s,right:(n.width-c)/s,bottom:(n.height-m)/s}),o.style.transform=`translate(${c}px,${m}px) scale(${s})`}if(i(),f(window,"resize",i),typeof ResizeObserver<"u"){let n=new ResizeObserver(i);n.observe(l),S.push(()=>n.disconnect())}return{canvas:t,ctx:e,bounds:r}}function $t(t){let e=d(t==="camera"?".cam-status":".mic-status");if(!e)return;let o=(new URLSearchParams(location.search).get("lang")||document.documentElement.lang||"en").toLowerCase().startsWith("it");e.setAttribute("role","status"),e.setAttribute("aria-live","polite");function r(){var m;let s="";if(t==="camera")["requesting","unavailable"].includes(l.dataset.camera)&&(s=e.textContent);else{let v=((m=d(".mic-enable"))==null?void 0:m.dataset.micState)||l.dataset.microphone;v==="requesting"?s=o?"Consenti l\u2019accesso al microfono":"Allow microphone access":["unavailable","error"].includes(v)&&(s=o?"Microfono non disponibile":"Microphone unavailable")}e.textContent!==s&&(e.textContent=s);let c=!s.trim();e.hidden!==c&&(e.hidden=c)}let i=new MutationObserver(r);i.observe(e,{childList:!0,characterData:!0,subtree:!0});let n=new MutationObserver(r);n.observe(l,{attributes:!0,attributeFilter:[t==="camera"?"data-camera":"data-microphone"]});let a=d(".mic-enable");a&&n.observe(a,{attributes:!0,attributeFilter:["data-mic-state"]}),r(),S.push(()=>{i.disconnect(),n.disconnect()})}$(".fit{background:#93c7c3}.guide{top:186px;font-family:Playful,Arial;color:#fff;text-shadow:0 2px #36776c80}.hud{color:#fff;font-family:Playful,Arial;text-shadow:0 3px #36776c80}.result{background:#fff0c8}.result h2{font-family:Playful,Arial}.result .value{color:#b46c38}.pill{background:#bc783e}.capability{color:#325b52;border-color:#59998d55}",`<canvas class="stage" aria-label="Voice flight"></canvas><div class="hud center"><span class="score">0</span></div><div class="guide">Make a sound to fly \xB7 quiet to fall</div>${Rt("Hold to fly")}${It()}`,"#93c7c3"),$t("microphone");let{canvas:tt,ctx:w,bounds:p}=Wt(),Y="ready",T={y:300,v:0},G=[],ct=0,et=0,nt=0,bt=0,O={sky:Q("./assets/pixel-v2/sky-hills.webp"),ground:Q("./assets/pixel-v2/grass-ground.webp"),bird:Q("./assets/pixel-v2/bird-flap.webp"),pipe:Q("./assets/pixel-v2/garden-pipe.webp")},B={groundOpaqueY:9,groundBodyY:26,groundFill:"#c28b46",birdPanelWidth:110,birdBodyDiameter:42,birdFrames:[{eyeBox:[60,47,71,60],yellowBox:[35,38,74,76],anchorX:55.5,anchorY:58.5,bodyDiameter:42},{eyeBox:[61,47,72,60],yellowBox:[36,38,75,76],anchorX:56.5,anchorY:58.5,bodyDiameter:42}],pipeCap:{x:0,y:0,w:52,h:23},pipeBody:{x:7,y:28,w:39,h:16}},xt=0,yt="",wt=null,vt=null;Object.values(O).forEach(t=>f(t,"load",()=>{xt++}));let ot=t=>t.complete&&t.naturalWidth>0;function Dt(){let t=[tt.width,tt.height,p.left,p.top,p.right,p.bottom,xt].join("/");if(t===yt)return;yt=t;let e=w.getTransform(),o=()=>{let s=document.createElement("canvas");s.width=tt.width,s.height=tt.height;let c=s.getContext("2d");return c.setTransform(e.a,e.b,e.c,e.d,e.e,e.f),c.imageSmoothingEnabled=!1,{im:s,brush:c}},r=o(),i=o();wt=r.im,vt=i.im;let n=p.right-p.left;if(r.brush.fillStyle="#39c5e7",r.brush.fillRect(p.left,p.top,n,p.bottom-p.top),ot(O.sky)){let s=O.sky,c=498-p.top,m=Math.max(n/s.naturalWidth,c/s.naturalHeight),v=s.naturalWidth*m,M=s.naturalHeight*m;r.brush.drawImage(s,(p.left+p.right-v)/2,498-M,v,M)}let a=i.brush;if(a.fillStyle=B.groundFill,a.fillRect(p.left,498,n,Math.max(0,p.bottom-498)),ot(O.ground)){let s=O.ground,c=256,m=c/s.naturalWidth,v=B.groundOpaqueY,M=B.groundBodyY,C=498-v*m,H=M*m,h=C+H;a.save(),a.beginPath(),a.rect(p.left,495,n,Math.max(0,p.bottom-495)),a.clip();for(let P=Math.floor(p.left/c)*c;P<p.right;P+=c){a.drawImage(s,0,0,s.naturalWidth,M,P,C,c,H);let I=s.naturalHeight-M,K=I*m;for(let W=h;W<p.bottom;W+=K){let it=Math.min(K,p.bottom-W);a.drawImage(s,0,M,s.naturalWidth,it/m,P,W,c,it)}}a.restore()}}function Ct(t){w.save(),w.setTransform(1,0,0,1,0,0),w.drawImage(t,0,0),w.restore()}function kt(t,e,o,r=!1){let i=O.pipe;if(!ot(i)||o<=0)return;let n=B.pipeCap,a=B.pipeBody;if(!n.w||!a.w)return;let s=62,c=54,m=n.h*s/n.w,v=c/a.w,M=Math.max(0,m-2),C=Math.max(0,o-M);w.save(),r?(w.translate(t+27,e+o),w.scale(1,-1),w.translate(-27,0)):w.translate(t,e);let H=a.h*v;for(let h=0;h<C;h+=H){let P=Math.min(H,C-h);w.drawImage(i,a.x,a.y,a.w,P/v,0,M+h,c,P)}w.drawImage(i,n.x,n.y,n.w,n.h,-4,0,s,m),w.restore()}function Ot(){var c;let t=O.bird;if(!ot(t)||!B.birdBodyDiameter)return;let e=B.birdPanelWidth||t.naturalWidth/2,o=Math.sin(bt)>=0?0:1,r=(c=B.birdFrames)==null?void 0:c[o],n=36/((r==null?void 0:r.bodyDiameter)||B.birdBodyDiameter),a=(r==null?void 0:r.anchorX)??B.birdAnchorX,s=(r==null?void 0:r.anchorY)??B.birdAnchorY;w.save(),w.translate(100,Math.round(T.y)),w.drawImage(t,o*e,0,e,t.naturalHeight,-a*n,-s*n,e*n,t.naturalHeight*n),w.restore()}function Ft(){Dt(),Ct(wt);for(let t of G)kt(t.x,p.top,t.gap-82-p.top,!0),kt(t.x,t.gap+82,500-t.gap-82);Ct(vt),Ot()}function Mt(){Y="ready",T={y:300,v:0},G=[{x:390,gap:270,passed:!1}],et=1.8,ct=0,nt=0,d(".score").textContent="0",D("ready")}function zt(){Y==="playing"&&(Y="result",j(),Bt("Game over",nt,"Pipes passed",Mt))}Lt(),Ut(),Mt(),At((t,e)=>{let o=Et();if(o>.12&&Y==="ready"&&(Y="playing",F(),D("playing")),Y==="playing"){ct+=t,bt+=t*(o>.1?20:5),T.v+=(o>.1?-600*o:450)*t,T.v=Z(T.v,-210,280),T.y+=T.v*t,et-=t,et<=0&&(G.push({x:430,gap:k(205,335),passed:!1}),et=1.65);let r=Math.min(170,110+ct*1.3);for(let i of G)i.x-=r*t,!i.passed&&i.x+54<100&&(i.passed=!0,nt++,d(".score").textContent=nt,q(760,.07,.12)),i.x<118&&i.x+54>82&&(T.y-13<i.gap-82||T.y+13>i.gap+82)&&zt();G=G.filter(i=>i.x>-70),(T.y<70||T.y>484)&&zt()}Ft()}),qt(()=>{d(".guide")&&(d(".guide").textContent=String(ht("GUIDE","Make a sound to fly \xB7 quiet to fall")))})})();(()=>{let l=document.createElement("style");l.dataset.batch3Ui="20261116",l.textContent=`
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
