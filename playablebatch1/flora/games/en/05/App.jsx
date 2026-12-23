// Game-owned markup builder for hosts that disable HTML-string DOM setters.
// Uses explicit DOM APIs for static scenes and dynamic gameplay fragments.
function playableDecodeText(text) {
  const entities = {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:'\u00a0',times:'×',ndash:'–',mdash:'—',hellip:'…',copy:'©',reg:'®',bull:'•',middot:'·',rarr:'→',larr:'←',uarr:'↑',darr:'↓',hearts:'♥',star:'☆',check:'✓'};
  return String(text).replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]+);/gi, (whole,key) => {
    if(key[0]==='#') {const value=key[1]?.toLowerCase()==='x'?parseInt(key.slice(2),16):parseInt(key.slice(1),10);return value>0&&value<=0x10ffff?String.fromCodePoint(value):'\ufffd';}
    return entities[key] ?? whole;
  });
}
function playableMarkupOf(element) {
  return Array.from(element.childNodes, node => node.nodeType === 1 ? node.outerHTML : node.nodeType === 8 ? '<!--'+node.data+'-->' : String(node.textContent).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')).join('');
}
function playableAppendMarkup(target, value) {
  const source=String(value??''),doc=target.ownerDocument||document;
  const htmlNS='http://www.w3.org/1999/xhtml',svgNS='http://www.w3.org/2000/svg',mathNS='http://www.w3.org/1998/Math/MathML';
  const stack=[target],voidTags=new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);
  let cursor=0;
  const text = data => {if(data)stack[stack.length-1].appendChild(doc.createTextNode(playableDecodeText(data)));};
  while(cursor<source.length) {
    const start=source.indexOf('<',cursor);
    if(start<0){text(source.slice(cursor));break;}
    text(source.slice(cursor,start));
    if(source.startsWith('<!--',start)){const end=source.indexOf('-->',start+4);cursor=end<0?source.length:end+3;continue;}
    let end=start+1,quote='';
    for(;end<source.length;end++){const c=source[end];if(quote){if(c===quote)quote='';}else if(c==='"'||c==="'")quote=c;else if(c==='>')break;}
    if(end>=source.length){text(source.slice(start));break;}
    const token=source.slice(start+1,end);cursor=end+1;
    if(/^\s*[!?]/.test(token))continue;
    const close=token.match(/^\s*\/\s*([\w:-]+)/);
    if(close){const name=close[1].toLowerCase();for(let i=stack.length-1;i>0;i--){if(stack[i].localName.toLowerCase()===name){stack.length=i;break;}}continue;}
    const open=token.match(/^\s*([A-Za-z][\w:-]*)/);
    if(!open){text(source.slice(start,end+1));continue;}
    const rawName=open[1],name=rawName.toLowerCase(),parent=stack[stack.length-1];
    let ns=parent.namespaceURI||htmlNS;
    if(parent.localName==='foreignObject')ns=htmlNS;
    if(name==='svg')ns=svgNS;else if(name==='math')ns=mathNS;
    const element=ns===htmlNS?doc.createElement(name):doc.createElementNS(ns,rawName);
    const attrs=token.slice(open[0].length).replace(/\/\s*$/,'');
    const re=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
    let attr;
    while((attr=re.exec(attrs))){const key=attr[1],val=playableDecodeText(attr[2]??attr[3]??attr[4]??'');if(key.startsWith('xlink:'))element.setAttributeNS('http://www.w3.org/1999/xlink',key,val);else element.setAttribute(key,val);}
    parent.appendChild(element);
    if(name==='style'||name==='script'||name==='textarea'){
      const stop=source.toLowerCase().indexOf('</'+name,cursor);
      if(stop>=0){element.textContent=name==='textarea'?playableDecodeText(source.slice(cursor,stop)):source.slice(cursor,stop);const finish=source.indexOf('>',stop);cursor=finish<0?source.length:finish+1;continue;}
    }
    if(!voidTags.has(name)&&!/\/\s*$/.test(token))stack.push(element);
  }
  return target;
}
function playableReplaceMarkup(target, value) {target.replaceChildren();playableAppendMarkup(target,value);return value;}

import * as React from "react";
import * as ReactDOM from "react-dom/client";

// The scene and its styles belong to this editable game module.
const sceneStyles = `/* style.css */
:root{
color-scheme:dark;--paper:#eef0f2;--ink:var(--field-background,#0a0000);--line:#ffffff24;--ui:#15171ded;--type:-apple-system,BlinkMacSystemFont,"Helvetica Neue",Arial,sans-serif;font-family:var(--type);color:var(--paper);background:var(--ink)}

*{
box-sizing:border-box}
html,body{
margin:0;width:100%;height:100%;overflow:hidden}
body{
--available-height:calc(100dvh - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px));height:100dvh;display:grid;place-items:center;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px);overscroll-behavior:none;background:var(--ink)}
#app{
position:relative;isolation:isolate;width:min(390px,100%,calc(var(--available-height) * 390 / 598));height:auto;aspect-ratio:390/598;background:var(--ink);overflow:hidden}
#field{
width:100%;height:100%;display:block;touch-action:none;cursor:crosshair}

button{
font:inherit;color:inherit;border:0;cursor:pointer;-webkit-tap-highlight-color:transparent;transition:background .18s,transform .18s,opacity .18s}
button:active{
transform:scale(.95)}
button:disabled{
opacity:.35;cursor:default}
button:focus-visible,canvas:focus-visible{
outline:2px solid #d2baff;outline-offset:4px}
header{
position:absolute;top:30px;left:30px;right:30px;display:flex;align-items:center;justify-content:space-between;gap:8px;pointer-events:none}
h1{
font-size:24px;line-height:1.2;font-weight:500;letter-spacing:-.65px;margin:0;text-shadow:0 1px 5px #000,0 0 15px #000,0 0 24px #000}
header .actions{
display:flex;gap:8px;pointer-events:auto}
.round{
display:grid;place-items:center;width:44px;height:44px;flex:0 0 44px;aspect-ratio:1;border-radius:50%;background:var(--ui);border:1px solid var(--line);box-shadow:inset 0 1px 0 #ffffff08,0 2px 12px #0004;backdrop-filter:blur(16px)}
.round:hover{
background:#2d2b37}
.round[aria-pressed=true]{
background:#788797;border-color:#e6f0ff80;box-shadow:0 0 17px #a8c2dd30}
svg{
width:21px;height:21px;display:block;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
#rotate{
position:absolute;top:30px;right:30px}
#hint{
position:absolute;left:30px;right:30px;text-align:center;bottom:50px;margin:0;font-size:18px;line-height:1.4;font-weight:400;color:#a6a8b1;pointer-events:none;transition:opacity .6s}
#hint.gone{
opacity:0}
#tools{
position:absolute;bottom:50px;left:50%;transform:translateX(-50%)}
#panel{
position:absolute;bottom:110px;left:50%;transform:translateX(-50%);width:min(300px,calc(100% - 60px));border-radius:22px;background:#161820f5;backdrop-filter:blur(22px);border:1px solid #ffffff25;padding:8px;box-shadow:0 15px 70px #0008;display:flex;gap:4px}
#panel[hidden]{
display:none}
#panel button{
font-size:14px;font-weight:500;line-height:20px;background:transparent;flex:1;border-radius:15px;min-height:44px}
#panel button:hover{
background:#ffffff14}
#toast{
position:absolute;top:150px;left:50%;transform:translateX(-50%);max-width:calc(100% - 60px);white-space:nowrap;background:#e0e7ee;color:#17212c;border-radius:22px;padding:10px 18px;font-size:14px;opacity:0;pointer-events:none;transition:opacity .2s}
#toast.show{
opacity:1}

dialog{
border:1px solid #ffffff2c;padding:12px;border-radius:24px;background:#15171e;max-width:min(330px,calc(100vw - 60px));max-height:min(518px,calc(var(--available-height) - 60px));box-shadow:0 30px 140px #000b}
dialog::backdrop{
background:#020305c9;backdrop-filter:blur(12px)}
#captured{
display:block;max-width:100%;max-height:min(400px,calc(var(--available-height) - 190px));border-radius:16px;object-fit:contain;margin:auto}
.result-actions{
display:flex;justify-content:center;gap:8px;padding:14px 2px 2px}
.result-actions button{
border-radius:24px;min-height:44px;padding:0 16px;background:#ffffff10;font-size:14px;font-weight:500;white-space:nowrap}
.result-actions .primary{
background:#e0e7ee;color:#17212c}

@media(max-width:355px){
h1{
max-width:calc(100% - 52px);font-size:24px;letter-spacing:-1px}
header .actions{
gap:4px}
}
@media(prefers-reduced-motion:reduce){
*{
transition:none!important}
}

#panel{
display:block}
.panel-actions{
display:flex;gap:4px}
#haptics-row{
display:flex;align-items:center;justify-content:space-between;border-top:1px solid #ffffff18;padding:3px 14px 0;margin-top:4px;font-size:14px}
#haptics-row[hidden]{
display:none}
#panel #haptics{
position:relative;flex:0 0 48px;width:48px;height:44px;min-height:44px;border-radius:22px;padding:10px 3px;background:transparent}
#haptics::before{
content:"";position:absolute;inset:10px 3px;border-radius:18px;background:#3f424f}
#haptics[aria-checked=true]::before{
background:#798a9c}
#haptics span{
position:relative;display:block;width:18px;height:18px;border-radius:50%;background:#f1e9f5;transition:transform .15s;margin-top:3px}
#haptics[aria-checked=true] span{
transform:translateX(21px)}


#camera{
position:absolute;top:86px;right:30px}
#mode-label{
position:absolute;left:30px;top:86px;font-size:12px;letter-spacing:.04em;color:#c3d0df;text-shadow:0 2px 10px #000}
#mode-label[hidden]{
display:none}
#camera-status{
position:absolute;top:50%;left:30px;right:30px;transform:translateY(-50%);display:block;margin:0;text-align:center;font-size:14px;line-height:1.5;color:#d0dbe8;pointer-events:none;text-shadow:0 1px 4px #000,0 0 12px #000}
#camera-status[hidden]{
display:none}



/* Narrow embeds and phone viewports render additional rows at native cell size. */
@media(max-width:600px){
#app{
width:100%;height:var(--available-height);aspect-ratio:auto}
}


/* A disposable silent demo sits behind the unchanged game controls. */
#idle-field{
position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;z-index:-1}

#app[data-demo-active="true"] #field{
visibility:hidden}

#hint[hidden]{
display:none}

#app[data-demo-active="true"] button:disabled{
opacity:1}


/* Standby shows only the playable artwork; controls return after entry. */
#app[data-demo-active="true"]>header,#app[data-demo-active="true"]>#rotate,#app[data-demo-active="true"]>#camera{
visibility:hidden;pointer-events:none}

`;
const sceneMarkup = `<main id="app">
<canvas id="field" aria-label="Living character kaleidoscope. Drag to warm the evolving particles." tabindex="0"></canvas>
<header><h1>Kaleidoscope</h1></header>
<button id="rotate" class="round" aria-label="Change colors"></button>
<button id="camera" class="round" aria-label="Open camera" aria-pressed="false"></button><span id="mode-label" hidden>Camera · Live</span>
<p id="hint" hidden>Draw to start</p>
<output id="toast" aria-live="polite"></output>
<output id="camera-status" role="status" aria-live="polite" hidden></output></main>`;
const labelKeys = {
  "Open camera": "LABEL_1",
  "Draw to start": "LABEL_2",
  "Camera · Live": "LABEL_3",
  "Change colors": "LABEL_4",
  "Kaleidoscope": "LABEL_5",
  "Living character kaleidoscope. Drag to warm the evolving particles.": "LABEL_6",
  "ASCII Kaleidoscope": "GAME_TITLE"
};
function applyGameLabels(surface, textSettings) {
  const lookup = value => textSettings[labelKeys[value]] ?? value;
  for (const item of surface.querySelectorAll('*')) {
    for (const attr of ['aria-label', 'alt', 'title', 'placeholder']) {
      if (item.hasAttribute(attr)) item.setAttribute(attr, lookup(item.getAttribute(attr)));
    }
    for (const child of item.childNodes) {
      if (child.nodeType === Node.TEXT_NODE && labelKeys[child.data.trim()]) child.data = lookup(child.data.trim());
    }
  }
}
async function mountGameScene(surface, config) {
  const textSettings = Object.fromEntries((config.texts || []).map(item => [item.id, item.value]));
  for (const [key, value] of Object.entries({
    "data-build": "05-v4-r2-smooth-idle-20261014",
    "lang": "en"
  })) document.documentElement.setAttribute(key, value);
  for (const [key, value] of Object.entries({})) document.body.setAttribute(key, value);
  document.title = textSettings.GAME_TITLE || "ASCII Kaleidoscope";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);

  // scene
  (function install_scene() {
    const unusedExports = {};

    /* Snapshot entry adapter. Load before the unchanged game bundle. */
    (function () {
      'use strict';

      function createNamespacedStorage(storage, namespace) {
        const native = {
          getItem: storage.getItem.bind(storage),
          setItem: storage.setItem.bind(storage),
          removeItem: storage.removeItem.bind(storage),
          key: storage.key.bind(storage)
        };
        const keys = () => {
          const result = [];
          for (let i = 0; i < storage.length; i++) {
            const key = native.key(i);
            if (key !== null && key.startsWith(namespace)) result.push(key.slice(namespace.length));
          }
          return result;
        };
        const requireArgs = (name, count, actual) => {
          if (actual < count) throw new TypeError(name + ' requires ' + count + ' argument(s)');
        };
        const methods = {
          getItem(key) {
            requireArgs('getItem', 1, arguments.length);
            return native.getItem(namespace + String(key));
          },
          setItem(key, value) {
            requireArgs('setItem', 2, arguments.length);
            native.setItem(namespace + String(key), String(value));
          },
          removeItem(key) {
            requireArgs('removeItem', 1, arguments.length);
            native.removeItem(namespace + String(key));
          },
          clear() {
            // Snapshot the keys first: deletion changes the native index order.
            for (const key of keys()) native.removeItem(namespace + key);
          },
          key(index) {
            requireArgs('key', 1, arguments.length);
            const number = Number(index);
            const position = Number.isFinite(number) ? Math.trunc(number) >>> 0 : 0;
            return keys()[position] ?? null;
          }
        };
        // A virtual target keeps unrelated physical keys out of own-key enumeration.
        const target = Object.create(Object.getPrototypeOf(storage));
        return new Proxy(target, {
          get(object, property, receiver) {
            if (property === Symbol.toStringTag) return 'Storage';
            if (property === 'length') return keys().length;
            if (Object.prototype.hasOwnProperty.call(methods, property)) return methods[property];
            if (typeof property === 'string') {
              const value = methods.getItem(property);
              if (value !== null) return value;
            }
            return Reflect.get(object, property, receiver);
          },
          set(_object, property, value) {
            if (typeof property !== 'string') return false;
            methods.setItem(property, value);
            return true;
          },
          deleteProperty(_object, property) {
            if (typeof property === 'string') methods.removeItem(property);
            return true;
          },
          has(object, property) {
            return property === 'length' || Object.prototype.hasOwnProperty.call(methods, property) || typeof property === 'string' && methods.getItem(property) !== null || Reflect.has(object, property);
          },
          ownKeys: keys,
          getOwnPropertyDescriptor(_object, property) {
            if (typeof property !== 'string') return undefined;
            const value = methods.getItem(property);
            return value === null ? undefined : {
              value,
              writable: true,
              enumerable: true,
              configurable: true
            };
          },
          defineProperty(_object, property, descriptor) {
            if (typeof property !== 'string' || !('value' in descriptor) || descriptor.configurable === false) return false;
            methods.setItem(property, descriptor.value);
            return true;
          },
          // Virtual storage entries cannot truthfully become non-configurable.
          preventExtensions() {
            return false;
          }
        });
      }
      function install(root, namespace) {
        if (typeof namespace !== 'string' || !namespace || !namespace.endsWith(':')) {
          throw new TypeError('A fixed snapshot storage namespace ending in : is required');
        }
        if (root.__PLAYABLE_HISTORY_STORAGE__ !== undefined) {
          if (root.__PLAYABLE_HISTORY_STORAGE__ === namespace) return;
          throw new Error('This window already uses another snapshot storage namespace');
        }
        const adapters = ['localStorage', 'sessionStorage'].map(name => {
          let owner = root;
          while (owner && !Object.prototype.hasOwnProperty.call(owner, name)) owner = Object.getPrototypeOf(owner);
          const descriptor = owner && Object.getOwnPropertyDescriptor(owner, name);
          if (!descriptor || owner === root && descriptor.configurable === false) {
            throw new Error('Cannot isolate ' + name);
          }
          let previous, wrapped;
          const read = descriptor.get ? () => descriptor.get.call(root) : () => descriptor.value;
          return {
            name,
            descriptor: {
              configurable: true,
              enumerable: descriptor.enumerable,
              get() {
                // Read on every access so native SecurityError is never hidden.
                const storage = read();
                if (storage !== previous) {
                  wrapped = createNamespacedStorage(storage, namespace);
                  previous = storage;
                }
                return wrapped;
              }
            }
          };
        });
        for (const adapter of adapters) Object.defineProperty(root, adapter.name, adapter.descriptor);
        Object.defineProperty(root, '__PLAYABLE_HISTORY_STORAGE__', {
          value: namespace
        });
      }
      if ('undefined' === 'object' && unusedExports.value) unusedExports.value = {
        createNamespacedStorage,
        install
      };
      if (typeof window !== 'undefined' && window.document) {
        install(window, "playable-history:05:v4:");
      }
    })();
  })();

  // host-start.js
  (function install_host_start_js() {
    const unusedExports = {};
    (function (root, factory) {
      if ('undefined' === 'object' && unusedExports.value) unusedExports.value = factory;else root.PlayableHostV1 = factory;
    })(typeof window === 'object' ? window : globalThis, function connectHost(win, handlers) {
      'use strict';

      let enabled = false,
        session = '',
        requested = false;
      try {
        const params = new URLSearchParams(win.location.search);
        session = params.get('psession') || '';
        enabled = win.parent !== win && /^https?:$/.test(win.location.protocol) && params.getAll('phost').length === 1 && params.get('phost') === '1' && params.getAll('psession').length === 1 && /^[a-f0-9]{32}$/.test(session) && new URL(win.document.referrer).origin === win.location.origin;
      } catch (_) {
        enabled = false;
      }
      function reply(type) {
        win.parent.postMessage({
          channel: 'playable-host',
          version: 1,
          type,
          session,
          phase: handlers.phase()
        }, win.location.origin);
      }
      function receive(event) {
        const message = event.data;
        if (event.source !== win.parent || event.origin !== win.location.origin || !message || typeof message !== 'object' || Array.isArray(message) || message.channel !== 'playable-host' || message.version !== 1 || message.session !== session) return;
        if (message.type === 'init') reply('ready');else if (message.type === 'start' && ['tap-to-play', 'original-view'].includes(message.reason)) {
          if (!requested) {
            // Latch before entering game code: duplicate/reentrant starts never reset a round.
            requested = true;
            handlers.start();
          }
          reply('started');
        }
      }
      if (enabled) {
        win.addEventListener('message', receive);
        reply('ready');
      }
      return Object.freeze({
        enabled,
        get requested() {
          return requested;
        }
      });
    });
  })();

  // gameModules
  await async function startGame() {
    // startup.js
    var at = Object.defineProperty;
    var o = (t, e) => at(t, "name", {
      value: e,
      configurable: true
    });
    var me = (t, e) => () => (t && (e = t(t = 0)), e);
    function nt(t, e) {
      let a = Math.pow(Math.pow(Math.abs((t - 0.5) * 2), 4) + Math.pow(Math.abs((e - 0.5) * 2), 4), 0.25),
        n = K((1 - a) / 0.15);
      return n * n * (3 - 2 * n);
    }
    function rt(t, e, a, n, c = 0.05) {
      let r = new Float32Array(e * a),
        i = new Float32Array(e * a),
        g = [],
        y = 0;
      for (let T = 0; T < a; T++) for (let D = 0; D < e; D++) {
        let u = T * e + D;
        r[u] = (t[u * 4] * 0.2126 + t[u * 4 + 1] * 0.7152 + t[u * 4 + 2] * 0.0722) / 255, (D < 3 || D > e - 4 || T < 3 || T > a - 4) && g.push(r[u]), n && (y += r[u] - n.lum[u]);
      }
      g.sort((T, D) => T - D);
      let s = g[Math.floor(g.length / 2)] || 0;
      y /= e * a;
      let l = 0,
        m = 0,
        S = 0,
        q = 0,
        L = 0,
        M = 0,
        U = 0;
      for (let T = 1; T < a - 1; T++) for (let D = 1; D < e - 1; D++) {
        let u = T * e + D,
          v = Math.abs(r[u + 1] - r[u - 1]) + Math.abs(r[u + e] - r[u - e]),
          b = Math.abs(r[u] - s),
          p = K((b - 0.025) * 3.1 + v * 1.8),
          x = p * (0.42 + 0.58 * Math.sqrt(r[u]));
        i[u] = x;
        let R = p > 0.12 ? p : 0,
          w = D / (e - 1),
          B = T / (a - 1);
        if (l += R, m += w * R, S += B * R, q += w * w * R, (w < 0.35 || w > 0.65) && B < 0.55 && (L += R), n) {
          let W = Math.max(p, n.mask[u]) > 0.12 ? 1 : 0;
          M += Math.max(0, Math.abs(r[u] - n.lum[u] - y) - 5e-3) * W, U += W;
        }
      }
      let F = K(l / (e * a) * 3),
        I = l ? m / l : 0.5,
        z = l ? S / l : 0.5,
        P = l ? K(Math.sqrt(Math.max(0, q / l - I * I)) * 4) : 0,
        O = n ? K(M / Math.max(1, U) * 38 * (0.05 / K(c, 0.025, 0.15))) : 0;
      return {
        lum: r,
        mask: i,
        rawMotion: O,
        presence: F,
        x: I,
        y: z,
        spread: P,
        lift: K(L / Math.max(1, l) * 5)
      };
    }
    var K;
    var Me;
    var Oe = me(() => {
      K = o((t, e = 0, a = 1) => Math.max(e, Math.min(a, t)), "clamp");
      o(nt, "cameraEdgeFade");
      o(rt, "analyzeCameraPixels");
      Me = class {
        static {
          o(this, "CameraCharacterInput");
        }
        constructor() {
          this.canvas = document.createElement("canvas"), this.ctx = this.canvas.getContext("2d", {
            willReadFrequently: true
          }), this.reset();
        }
        reset() {
          this.previous = null, this.motion = 0, this.lastMs = 0, this.lastFrame = -1, this.cached = null, this.signals = {
            energy: 0,
            presence: 0,
            x: 0.5,
            y: 0.5,
            spread: 0,
            lift: 0,
            impulse: 0
          }, this.ctx?.clearRect(0, 0, this.canvas.width, this.canvas.height);
        }
        read(e, a, n) {
          if (e.readyState < 2 || !e.videoWidth) return null;
          let c = performance.now(),
            r = e.getVideoPlaybackQuality?.().totalVideoFrames ?? Math.floor(e.currentTime * 30);
          if (this.cached && (c - this.lastMs < 42 || r === this.lastFrame)) return this.cached;
          let i = this.lastMs ? (c - this.lastMs) / 1e3 : 0.05;
          this.lastMs = c, this.lastFrame = r;
          let g = this.canvas,
            y = this.ctx,
            s = 156,
            l = 240;
          g.width !== s && (g.width = s, g.height = l);
          let m = Math.max(s / e.videoWidth, l / e.videoHeight);
          y.setTransform(-1, 0, 0, 1, s, 0), y.drawImage(e, (s - e.videoWidth * m) / 2, (l - e.videoHeight * m) / 2, e.videoWidth * m, e.videoHeight * m), y.setTransform(1, 0, 0, 1, 0, 0);
          let S = rt(y.getImageData(0, 0, s, l).data, s, l, this.previous, i);
          this.previous = S;
          let q = this.motion,
            L = 1 - Math.exp(-i / (S.rawMotion > this.motion ? 0.11 : 0.38));
          this.motion += L * (S.rawMotion - this.motion);
          let M = 1 - Math.exp(-i / 0.22);
          for (let x of ["presence", "x", "y", "spread", "lift"]) this.signals[x] += M * (S[x] - this.signals[x]);
          this.signals.energy = this.motion, this.signals.impulse = K((this.motion - q) * 5);
          let {
              cols: U,
              rows: F,
              width: I,
              height: z,
              cellSize: P
            } = a,
            O = new Float32Array(U * F),
            T = I * 0.64,
            D = T * l / s,
            u = z * 0.51,
            v = o((x, R) => x < 0 || x > 1 || R < 0 || R > 1 ? 0 : S.mask[Math.round(R * (l - 1)) * s + Math.round(x * (s - 1))] * nt(x, R), "sample"),
            b = n * 0.1,
            p = 0.52 + 0.12 * this.motion;
          for (let x = 0; x < F; x++) for (let R = 0; R < U; R++) {
            let w = R * P,
              B = x * P,
              W = w - I / 2,
              d = B - u,
              h = v(W / T + 0.5, d / D + 0.5),
              f = 0;
            for (let k = 0; k < 6; k++) {
              let G = k * Math.PI / 3 + b,
                H = Math.cos(G) * I * 0.47,
                ee = Math.sin(G) * z * 0.32,
                ne = W - H,
                re = d - ee,
                te = G + Math.PI / 2,
                ce = Math.cos(te),
                he = Math.sin(te),
                Y = (ne * ce + re * he) / (T * p) * (k % 2 ? -1 : 1) + 0.5,
                V = (-ne * he + re * ce) / (D * p) + 0.5;
              f = Math.max(f, v(Y, V) * (0.35 + 0.25 * this.motion));
            }
            let C = Math.hypot(W / (T * 0.24), d / (D * 0.38)),
              E = K((C - 1) / 0.55),
              j = E * E * (3 - 2 * E);
            O[x * U + R] = Math.max(h * 1.22, f * K(j));
          }
          return this.cached = {
            heat: O,
            motion: this.motion,
            signals: {
              ...this.signals
            },
            rawMotion: S.rawMotion,
            frame: r
          }, this.cached;
        }
      };
    });
    function it() {
      let t = document.createElement("canvas");
      t.width = 256, t.height = 1;
      let e = t.getContext("2d"),
        a = e.createLinearGradient(0, 0, 256, 0);
      a.addColorStop(0, "#000000"), a.addColorStop(0.3, "#636b75"), a.addColorStop(0.62, "#b0bbc7"), a.addColorStop(1, "#f4f7fa"), e.fillStyle = a, e.fillRect(0, 0, 256, 1);
      let n = e.getImageData(0, 0, 256, 1).data;
      return Array.from({
        length: 256
      }, (c, r) => `rgb(${n[r * 4]},${n[r * 4 + 1]},${n[r * 4 + 2]})`);
    }
    var He;
    var Ae;
    var fe;
    var Te = me(() => {
      Oe();
      He = [" ", ".", ":", "-", "=", "+", "*", "#", "%", "8", "@"], Ae = o(t => {
        let e = document.createElement("canvas");
        e.width = 256, e.height = 1;
        let a = e.getContext("2d"),
          n = a.createLinearGradient(0, 0, 256, 0);
        t === 0 ? (n.addColorStop(0, "#0a0000"), n.addColorStop(0.15, "#8b0000"), n.addColorStop(0.3, "#ff4500"), n.addColorStop(0.45, "#ffff00"), n.addColorStop(0.6, "#00ff00"), n.addColorStop(0.8, "#00ffff"), n.addColorStop(1, "#8a2be2")) : t === 1 ? (n.addColorStop(0, "#00001a"), n.addColorStop(0.3, "#ff007f"), n.addColorStop(0.7, "#00ffff"), n.addColorStop(1, "#ffffff")) : (n.addColorStop(0, "#000000"), n.addColorStop(0.5, "#4169e1"), n.addColorStop(1, "#e0ffff")), a.fillStyle = n, a.fillRect(0, 0, 256, 1);
        let c = a.getImageData(0, 0, 256, 1).data,
          r = [];
        for (let i = 0; i < 256; i++) r.push(`rgb(${c[i * 4]},${c[i * 4 + 1]},${c[i * 4 + 2]})`);
        return r;
      }, "generatePalette");
      o(it, "silverPalette");
      fe = class {
        static {
          o(this, "OriginalCharacterField");
        }
        constructor(e, {
          audio: a = null,
          animate: n = true,
          theme: c = 0
        } = {}) {
          let r = {
              current: e
            },
            i = {
              current: e
            },
            g = {
              current: a
            },
            y = {
              current: null
            },
            s = {
              current: {
                grid1: null,
                grid2: null,
                width: 0,
                height: 0,
                cols: 0,
                rows: 0,
                cellSize: 15,
                currentBuffer: 1,
                pointers: /* @__PURE__ */new Map(),
                lastVibrate: 0
              }
            },
            l = {
              current: {
                energy: 0,
                radius: 0.3,
                last: 0
              }
            },
            m = {
              density: 1,
              mirror: true,
              theme: c,
              audio: true
            },
            S = {
              DECAY_RATE: 0.93,
              DIFFUSION_RATE: 0.25,
              HEAT_RADIUS: 3.5
            },
            q = "playing",
            L = [Ae(0), Ae(1), Ae(2), it()],
            M = false,
            U = 0,
            F = null,
            I = 0,
            z = null,
            P = null,
            O = new Me(),
            T = o(() => {}, "playBlip"),
            D = o(() => {}, "vibrate"),
            u = o(d => {
              if (!F) return null;
              let h = O.read(F, d, performance.now() * 25e-5);
              return I = h?.motion || 0, P = h?.signals || null, h?.heat || null;
            }, "readCameraHeat"),
            v = o(() => {
              if (!r.current || !i.current) return;
              let {
                  clientWidth: d,
                  clientHeight: h
                } = r.current,
                f = window.devicePixelRatio || 1,
                C = i.current;
              C.width = d * f, C.height = h * f;
              let E = C.getContext("2d", {
                alpha: false
              });
              E.scale(f, f);
              let k = [10, 7, 5][m.density],
                G = Math.ceil(d / k),
                H = Math.ceil(h / k);
              s.current = {
                ...s.current,
                width: d,
                height: h,
                cols: G,
                rows: H,
                cellSize: k,
                grid1: new Float32Array(G * H),
                grid2: new Float32Array(G * H),
                currentBuffer: 1
              }, document.documentElement.style.setProperty("--field-background", L[m.theme][0]), E.fillStyle = L[m.theme][0], E.fillRect(0, 0, d, h);
            }, "initGrid");
          v();
          let b = e,
            p = b.getContext("2d"),
            x = S.DECAY_RATE || 0.92,
            R = S.DIFFUSION_RATE || 0.2,
            w = o(() => {
              let d = s.current;
              if (!d.grid1) return;
              if (M || document.hidden) {
                y.current = requestAnimationFrame(w);
                return;
              }
              let h = u(d),
                {
                  cols: f,
                  rows: C,
                  cellSize: E,
                  grid1: j,
                  grid2: k,
                  currentBuffer: G
                } = d,
                H = G === 1 ? j : k,
                ee = G === 1 ? k : j,
                ne = 0,
                re = g.current?.phase(),
                te = re == null ? performance.now() * 25e-5 : re * 0.09;
              p.fillStyle = L[m.theme][0], p.fillRect(0, 0, d.width, d.height), p.font = `${E * 0.9}px monospace`, p.textAlign = "center", p.textBaseline = "middle";
              for (let Y = 0; Y < C; Y++) for (let V = 0; V < f; V++) {
                let $ = Y * f + V,
                  le = H[$],
                  de = 0,
                  ue = 0;
                V > 0 && (de += H[$ - 1], ue++), V < f - 1 && (de += H[$ + 1], ue++), Y > 0 && (de += H[$ - f], ue++), Y < C - 1 && (de += H[$ + f], ue++);
                let ie = le + R * (de / ue - le);
                ie *= x, d.pointers.forEach(oe => {
                  let ve = V - oe.gx,
                    pe = Y - oe.gy,
                    ge = ve * ve + pe * pe;
                  if (ge < oe.radiusSq) {
                    let Ee = (1 - ge / oe.radiusSq) * oe.intensity;
                    ie = Math.min(1.5, ie + Ee);
                  }
                }), h && (ie = h[$] * 0.9 + ie * 0.1), ee[$] = Math.max(0, ie), ne += ie;
                {
                  let oe = Math.hypot(V - f / 2, Y - C / 2),
                    ve = Math.atan2(Y - C / 2, V - f / 2),
                    pe = 0.17 + 0.12 * Math.pow(Math.sin(ve * 4 + te + oe * 0.055), 6) + 0.025 * Math.cos(oe * 0.2 - te * 2),
                    ge = Math.min(1, Math.max(h ? pe * 0.18 : pe, ie)),
                    Ee = Math.floor(ge * 255),
                    tt = Math.floor(ge * (He.length - 1));
                  p.fillStyle = L[m.theme][Ee];
                  let be = 0.025 * Math.sin(te * 2 + Math.hypot(V - f / 2, Y - C / 2) * 0.02),
                    Ue = (V - f / 2) * E,
                    ze = (Y - C / 2) * E;
                  p.fillText(He[tt], d.width / 2 + Ue * Math.cos(be) - ze * Math.sin(be), d.height / 2 + Ue * Math.sin(be) + ze * Math.cos(be));
                }
              }
              d.currentBuffer = G === 1 ? 2 : 1, d.pointers.clear(), l.current.energy *= 0.986;
              let ce = ne / (f * C),
                he = Math.min(1, ce * 15 + l.current.energy * 0.75);
              h ? g.current?.update({
                mode: "camera",
                ...P,
                energy: I,
                theme: m.theme % 3
              }) : g.current?.update({
                mode: "draw",
                energy: he,
                theme: m.theme % 3,
                radius: l.current.radius
              }), U++, Object.assign(b.dataset, {
                engine: "original-camera-r9",
                mode: F ? "camera" : "draw",
                frame: String(U),
                cellSize: String(E),
                theme: String(m.theme),
                paused: String(M),
                motion: I.toFixed(3)
              }), y.current = requestAnimationFrame(w);
            }, "renderFrame"),
            B = o((d, h) => {
              if (q !== "playing") return;
              let f = s.current;
              if (!f.cols) return;
              let C = i.current.getBoundingClientRect(),
                E = d.clientX - C.left,
                j = d.clientY - C.top,
                k = E / f.cellSize,
                G = j / f.cellSize,
                H = h ? 0.8 : (Math.abs(d.movementX || 0) + Math.abs(d.movementY || 0)) * 0.05 + 0.2;
              l.current.energy = Math.min(1, l.current.energy + 0.16 + Math.min(0.4, Math.hypot(d.movementX || 0, d.movementY || 0) * 0.012)), l.current.radius = Math.min(1, Math.hypot(E - f.width / 2, j - f.height / 2) / (f.width * 0.6));
              let ee = (S.HEAT_RADIUS || 3) * (S.HEAT_RADIUS || 3),
                ne = f.cols / 2,
                re = f.rows / 2,
                te = k - ne,
                ce = G - re,
                he = performance.now() * 15e-5;
              for (let V = 0; V < 8; V++) for (let $ of [-1, 1]) {
                let le = V * Math.PI / 4 + he,
                  de = te * Math.cos(le) - $ * ce * Math.sin(le),
                  ue = te * Math.sin(le) + $ * ce * Math.cos(le);
                f.pointers.set(d.pointerId + "_" + V + "_" + $, {
                  gx: ne + de,
                  gy: re + ue,
                  intensity: Math.min(1, H),
                  radiusSq: h ? ee * 3 : ee
                });
              }
              h && T(["C4", "E4", "G4", "A4"][Math.floor(Math.abs(k)) % 4]);
              let Y = Date.now();
              Y - f.lastVibrate > 80 && H > 0.4 && (D("light"), f.lastVibrate = Y);
            }, "handlePointer");
          this.pointer = (d, h) => {
            !M && !F && B(d, h);
          }, this.endPointer = () => {}, this.changeColors = () => {
            m.theme = (m.theme + 1) % 4, v();
          }, this.setPaused = d => {
            M = !!d, e.dataset.paused = String(M);
          }, this.setCamera = d => {
            let h = s.current;
            d && !F && (z = {
              cols: h.cols,
              rows: h.rows,
              grid1: h.grid1.slice(),
              grid2: h.grid2.slice(),
              currentBuffer: h.currentBuffer
            }), F = d, O.reset(), I = 0, P = null, !d && z && (z.cols === h.cols && z.rows === h.rows && (h.grid1.set(z.grid1), h.grid2.set(z.grid2), h.currentBuffer = z.currentBuffer), z = null), h.pointers.clear(), e.dataset.mode = d ? "camera" : "draw";
          }, this.capture = () => {
            let d = document.createElement("canvas");
            d.width = e.width, d.height = e.height;
            let h = d.getContext("2d");
            h.drawImage(e, 0, 0);
            let f = p.getImageData(0, 0, e.width, e.height).data,
              C = h.getImageData(0, 0, d.width, d.height).data,
              E = 0,
              j = 2166136261;
            for (let k = 0; k < f.length; k++) f[k] !== C[k] && E++, j = Math.imul(j ^ f[k], 16777619);
            return Object.assign(e.dataset, {
              capturePixelMismatch: String(E),
              captureFrame: String(U),
              captureMode: F ? "camera" : "draw",
              captureHash: (j >>> 0).toString(16),
              captureSize: d.width + "x" + d.height
            }), d.toDataURL("image/png");
          }, this.status = () => ({
            mode: F ? "camera" : "draw",
            paused: M,
            frame: U,
            theme: m.theme,
            cell: s.current.cellSize,
            motion: I,
            signals: P
          });
          let W = new ResizeObserver(v);
          W.observe(e), n && (y.current = requestAnimationFrame(w)), this.dispose = () => {
            cancelAnimationFrame(y.current), W.disconnect(), F = null, O.reset();
          };
        }
      };
    });
    function Ge(t, e, a) {
      let n = {
        ...se
      };
      for (let c of ["energy", "presence", "x", "y", "spread", "lift", "impulse"]) {
        let r = t?.[c] ?? se[c],
          i = X(e[c] ?? se[c]),
          g = c === "energy" ? i > r ? 0.12 : 0.42 : c === "impulse" ? 0.07 : 0.18;
        n[c] = r + (i - r) * (1 - Math.exp(-Math.max(0, a) / g));
      }
      return n.theme = 0, n;
    }
    function Re(t) {
      let e = t.createGain(),
        a = t.createBiquadFilter(),
        n = t.createDynamicsCompressor(),
        c = t.createAnalyser();
      e.gain.value = 0.65, a.type = "lowpass", a.frequency.value = 3e3, n.threshold.value = -10, n.knee.value = 16, n.ratio.value = 5, n.attack.value = 6e-3, n.release.value = 0.2, e.connect(a).connect(n).connect(c).connect(t.destination), c.fftSize = 256;
      let r = t.createDelay(1),
        i = t.createGain(),
        g = t.createGain();
      r.delayTime.value = 0.28, i.gain.value = 0.24, g.gain.value = 0.19, e.connect(r), r.connect(i).connect(r), r.connect(g).connect(a);
      let y = /* @__PURE__ */new Set(),
        s = {
          mode: "draw",
          steps: 0,
          events: 0,
          notes: 0,
          hats: 0,
          lastMidi: null,
          minMidi: null,
          maxMidi: null,
          midiSum: 0,
          targetBpm: 76,
          energy: 0,
          density: 2
        },
        l = [],
        m = "draw",
        S = "note",
        q = -100,
        L = o(u => {
          s.events++, l.push(Object.freeze({
            ...u,
            mode: m
          })), l.length > 2048 && l.shift();
        }, "record");
      function M(u, v, b, p, x = "sine", R = 0.012) {
        let w = t.createOscillator(),
          B = t.createGain();
        w.type = x, w.frequency.value = ot(u), B.gain.setValueAtTime(0, v), B.gain.linearRampToValueAtTime(p, v + R), B.gain.exponentialRampToValueAtTime(1e-4, v + b), w.connect(B).connect(e), w.start(v), w.stop(v + b + 0.02), y.add(w), w.onended = () => {
          y.delete(w), w.disconnect(), B.disconnect();
        }, s.notes++, s.lastMidi = u, s.midiSum += u, s.minMidi = s.minMidi == null ? u : Math.min(s.minMidi, u), s.maxMidi = s.maxMidi == null ? u : Math.max(s.maxMidi, u), L({
          kind: "tone",
          role: S,
          midi: u,
          time: v,
          duration: b,
          volume: p,
          type: x
        });
      }
      o(M, "tone");
      let U = t.createBuffer(1, t.sampleRate * 0.08, t.sampleRate),
        F = U.getChannelData(0),
        I = 4;
      for (let u = 0; u < F.length; u++) I = I * 1664525 + 1013904223 >>> 0, F[u] = (I / 4294967296 * 2 - 1) * Math.exp(-u / t.sampleRate * 70);
      function z(u, v) {
        let b = t.createBufferSource(),
          p = t.createGain(),
          x = t.createBiquadFilter();
        b.buffer = U, x.type = "highpass", x.frequency.value = 6500, p.gain.value = v, b.connect(x).connect(p).connect(e), b.start(u), y.add(b), b.onended = () => {
          y.delete(b), b.disconnect(), p.disconnect(), x.disconnect();
        }, s.hats++, L({
          kind: "hat",
          time: u,
          volume: v
        });
      }
      o(z, "hat");
      function P(u, v, b) {
        let p = Math.max(0, Math.min(1, b.energy || 0)),
          x = b.theme || 0,
          R = Math.floor(u / 16),
          w = u % 16,
          B = Ve[x][R % 4],
          W = ke[x];
        a.frequency.setTargetAtTime(1900 + p * 4800, v, 0.15), w % 4 === 0 && (M(B - 12, v, 0.4, 0.24, "sine"), M(B - 24, v, 0.15, 0.1, "sine")), w === 0 && [0, 7, 14].forEach((f, C) => M(B + f, v + C * 0.035, 1.7, 0.065, "triangle"));
        let d = [0, 2, 1, 3, 2, 4, 3, 1],
          h = p > 0.55 ? 1 : 2;
        if (w % h === 0) {
          let f = Math.floor((b.radius || 0.3) * 3),
            C = d[(Math.floor(w / h) + R) % 8] + f,
            E = B + 12 + W[C % 5] + 12 * Math.floor(C / 5);
          M(E, v, 0.46 + p * 0.15, 0.15, "sine"), M(E + 12, v, 0.23, 0.035, "sine");
        }
        (w % 2 === 0 || p > 0.62) && z(v, w % 4 === 2 ? 0.095 : 0.045), (w === 4 || w === 12) && (M(B + 7, v, 0.12, 0.05, "triangle"), z(v, 0.09)), s.targetBpm = 76 + p * 48, s.density = h;
      }
      o(P, "drawStep");
      function O(u, v, b) {
        let p = X(b.energy),
          x = X(b.presence),
          R = X(b.x ?? 0.5),
          w = X(b.y ?? 0.5),
          B = X(b.lift),
          W = X(b.spread),
          d = u % 16,
          h = Math.floor(u / 16),
          f = p < 0.12 ? 8 : p < 0.34 ? 4 : p < 0.64 ? 2 : 1;
        if (s.targetBpm = we(b), s.density = f, a.frequency.setTargetAtTime(1050 + p * 2900 + W * 650, v, 0.2), x < 0.025) return;
        let C = Ve[0][h % 4],
          E = 0.35 + 0.65 * X(x * 2),
          j = p >= 0.12;
        if (S = "bass", d % (p > 0.35 ? 4 : 8) === 0 && M(C - 12, v, 0.6, 0.15 * E, "sine", 0.022), S = "chord", d === 0 && [0, 7, 14].forEach((k, G) => M(C + k, v + G * 0.04, 2.1, 0.042 * E, "triangle", 0.065)), S = "gesture", d % f === 0) {
          let k = [0, 1, 2, 1, 3, 2, 4, 2],
            H = Math.round(R * 4 + B * 5 + (1 - w) * 2) + (j ? k[(Math.floor(d / f) + h) % 8] : 0),
            ee = Math.min(88, C + 12 + ke[0][H % 5] + 12 * Math.floor(H / 5));
          M(ee, v, j ? 0.35 + 0.15 * (1 - p) : 1.1, (j ? 0.11 : 0.055) * E, "sine", 0.028), p > 0.38 && M(ee, v, 0.21, 0.018 * p * E, "triangle", 0.023);
        }
        if (S = "pulse", p > 0.24 && d % 2 === 1 && M(C + 12, v, 0.085, 0.027 * p * E, "triangle", 0.014), S = "accent", p > 0.22 && X(b.impulse) > 0.28 && u - q >= 3) {
          q = u;
          let k = Math.round(B * 4);
          M(C + 24 + ke[0][k], v, 0.32, 0.055 * X(b.impulse) * E, "sine", 0.025);
        }
      }
      o(O, "cameraStep");
      function T(u, v, b) {
        m = b.mode === "camera" ? "camera" : "draw", S = "note", s.mode = m, s.energy = X(b.energy), s.steps++, m === "camera" ? O(u, v, b) : P(u, v, b);
      }
      return o(T, "step"), {
        step: T,
        analyser: c,
        master: e,
        stats: o(() => Object.freeze({
          ...s,
          eventCount: s.events,
          noteCount: s.notes,
          meanMidi: s.notes ? s.midiSum / s.notes : null,
          activeVoices: y.size
        }), "stats"),
        events: o(() => Object.freeze(l.slice()), "events"),
        stop() {
          y.forEach(u => {
            try {
              u.stop();
            } catch {}
          }), y.clear(), e.gain.cancelScheduledValues(t.currentTime), e.gain.setTargetAtTime(0, t.currentTime, 0.015), i.gain.setValueAtTime(0, t.currentTime);
        },
        resume() {
          e.gain.setTargetAtTime(0.65, t.currentTime, 0.025), i.gain.value = 0.24;
        }
      };
    }
    function _e(t = () => {}) {
      let e,
        a,
        n,
        c = 0,
        r = 0,
        i = 78,
        g = false,
        y = false,
        s = 0,
        l = {
          ...je
        },
        m = {
          ...se
        },
        S = 0,
        q = 0,
        L = new Float32Array(256),
        M = o(P => ({
          ...a?.stats(),
          mode: l.mode,
          targetBpm: l.mode === "camera" ? we(m) : 76 + l.energy * 48,
          cameraSignals: l.mode === "camera" ? Object.freeze({
            ...m,
            targetEnergy: l.energy
          }) : null,
          ...P
        }), "info");
      async function U() {
        let P = ++s;
        if (!y) try {
          if (e || (e = new (window.AudioContext || window.webkitAudioContext)(), a = Re(e)), e.state !== "running" && (await e.resume()), y || P !== s || g) return;
          g = true, a.resume(), c = e.currentTime + 0.03, q = e.currentTime, clearInterval(n), n = setInterval(F, 25), F();
        } catch {
          t(M({
            state: "blocked",
            bpm: 0,
            energy: 0,
            peak: 0
          }));
        }
      }
      o(U, "start");
      function F() {
        if (!g || y || e.state !== "running") return;
        let P = Math.min(0.1, Math.max(1e-3, e.currentTime - q));
        q = e.currentTime;
        let O = l;
        if (l.mode === "camera") m = Ge(m, l, P), O = m, i += (we(O) - i) * (1 - Math.exp(-P / 0.32));else {
          let T = 76 + l.energy * 48;
          i += (T - i) * 0.06;
        }
        for (; c < e.currentTime + 0.12;) a.step(r++, c, O), c += 60 / i / 2;
        if (e.currentTime - S > 0.15) {
          S = e.currentTime, a.analyser.getFloatTimeDomainData(L);
          let T = 0;
          for (let D of L) T = Math.max(T, Math.abs(D));
          t(M({
            state: "playing",
            bpm: Math.round(i),
            energy: O.energy,
            peak: T
          }));
        }
      }
      o(F, "tick");
      function I() {
        s++, g = false, clearInterval(n), a?.stop(), t(M({
          state: "paused",
          bpm: Math.round(i),
          energy: 0,
          peak: 0
        }));
      }
      o(I, "stop");
      let z = o(() => {
        document.hidden && I();
      }, "hidden");
      return document.addEventListener("visibilitychange", z), {
        get context() {
          return e;
        },
        get analyser() {
          return a?.analyser;
        },
        start: U,
        stop: I,
        update(P) {
          let O = P.mode === "camera";
          O && l.mode !== "camera" && (m = {
            ...se
          }), l = O ? {
            ...se,
            ...P,
            mode: "camera"
          } : {
            ...je,
            ...P,
            mode: "draw"
          };
        },
        stats() {
          return Object.freeze(M({
            state: g ? "playing" : "paused",
            bpm: i,
            energy: l.mode === "camera" ? m.energy : l.energy
          }));
        },
        phase() {
          return e && g ? r + (e.currentTime - c) / (60 / i / 2) : null;
        },
        dispose() {
          y = true, I(), document.removeEventListener("visibilitychange", z), e?.close();
        }
      };
    }
    async function yt() {
      let t = new OfflineAudioContext(2, 864e3, 48e3),
        e = Re(t),
        a = 0.1,
        n = 0;
      for (; a < 16;) {
        let c = a < 8 ? 0.1 : 0.85;
        e.step(n++, a, {
          energy: c,
          theme: 0,
          radius: a < 8 ? 0.2 : 0.8
        }), a += 60 / (76 + c * 48) / 2;
      }
      return t.startRendering();
    }
    async function vt(t, {
      duration: e = 8,
      sampleRate: a = 48e3
    } = {}) {
      let n = new OfflineAudioContext(2, Math.ceil(a * (e + 2.4)), a),
        c = Re(n),
        r = [],
        i = {
          ...se
        },
        g = 78,
        y = 0.03,
        s = 0;
      for (let q = 0; q < e; q += 0.025) for (i = Ge(i, {
        ...se,
        ...t(q)
      }, 0.025), g += (we(i) - g) * (1 - Math.exp(-0.025 / 0.32)); y < Math.min(e, q + 0.12);) c.step(s++, y, i), r.push({
        time: y,
        bpm: g,
        energy: i.energy,
        x: i.x,
        y: i.y,
        lift: i.lift,
        density: c.stats().density
      }), y += 60 / g / 2;
      let l = c.stats(),
        m = c.events();
      return {
        buffer: await n.startRendering(),
        stats: l,
        events: m,
        history: r
      };
    }
    function bt(t, e) {
      let a = t.length,
        n = t.numberOfChannels,
        c = new ArrayBuffer(44 + a * n * 2),
        r = new DataView(c),
        i = o((s, l) => {
          for (let m = 0; m < l.length; m++) r.setUint8(s + m, l.charCodeAt(m));
        }, "str");
      i(0, "RIFF"), r.setUint32(4, c.byteLength - 8, true), i(8, "WAVE"), i(12, "fmt "), r.setUint32(16, 16, true), r.setUint16(20, 1, true), r.setUint16(22, n, true), r.setUint32(24, t.sampleRate, true), r.setUint32(28, t.sampleRate * n * 2, true), r.setUint16(32, n * 2, true), r.setUint16(34, 16, true), i(36, "data"), r.setUint32(40, c.byteLength - 44, true);
      for (let s = 0; s < a; s++) for (let l = 0; l < n; l++) r.setInt16(44 + (s * n + l) * 2, Math.max(-1, Math.min(1, t.getChannelData(l)[s])) * 32767, true);
      let g = URL.createObjectURL(new Blob([c], {
          type: "audio/wav"
        })),
        y = document.createElement("a");
      y.href = g, y.download = e, y.click(), setTimeout(() => URL.revokeObjectURL(g), 1e3);
    }
    var ke;
    var Ve;
    var ot;
    var X;
    var se;
    var je;
    var we;
    var Ye = me(() => {
      ke = [[0, 2, 4, 7, 9], [0, 3, 5, 7, 10], [0, 2, 5, 7, 9]], Ve = [[48, 45, 53, 55], [45, 41, 48, 43], [50, 47, 55, 57]], ot = o(t => 440 * 2 ** ((t - 69) / 12), "hz"), X = o((t, e = 0, a = 1) => Math.max(e, Math.min(a, Number.isFinite(t) ? t : e)), "clamp"), se = {
        mode: "camera",
        energy: 0,
        presence: 0,
        x: 0.5,
        y: 0.5,
        spread: 0.3,
        lift: 0,
        impulse: 0,
        theme: 0
      }, je = {
        mode: "draw",
        energy: 0,
        theme: 0,
        radius: 0.3
      }, we = o(t => 72 + X(t.energy) * 52, "cameraTargetBpm");
      o(Ge, "smoothCameraParams");
      o(Re, "makeMusicGraph");
      o(_e, "createGenerativeMusic");
      o(yt, "renderMusicSample");
      o(vt, "renderCameraSample");
      o(bt, "saveWav");
    });
    var xe;
    var We = me(() => {
      xe = class {
        static {
          o(this, "LocalCamera");
        }
        constructor({
          getStream: e,
          video: a,
          onState: n = o(() => {}, "onState")
        } = {}) {
          this.getStream = e || (c => navigator.mediaDevices?.getUserMedia ? navigator.mediaDevices.getUserMedia(c) : Promise.reject(Object.assign(new Error(), {
            name: "UnsupportedError"
          }))), this.video = a || document.createElement("video"), this.video.muted = true, this.video.playsInline = true, this.onState = n, this.stream = null, this.state = "off", this.epoch = 0;
        }
        emit(e, a = "") {
          this.state = e, this.onState({
            state: e,
            error: a
          });
        }
        async start() {
          if (this.state === "requesting" || this.state === "on") return false;
          let e = ++this.epoch;
          this.emit("requesting");
          let a;
          try {
            return a = await this.getStream({
              audio: false,
              video: {
                facingMode: "user",
                width: {
                  ideal: 640
                },
                height: {
                  ideal: 960
                },
                frameRate: {
                  ideal: 24,
                  max: 30
                }
              }
            }), e !== this.epoch ? (a.getTracks().forEach(n => n.stop()), false) : (this.stream = a, this.video.srcObject = a, await this.video.play(), e !== this.epoch ? (a.getTracks().forEach(n => n.stop()), false) : (a.getVideoTracks().forEach(n => n.addEventListener("ended", () => {
              this.stream === a && this.stop("Camera disconnected");
            })), this.emit("on"), true));
          } catch (n) {
            if (a?.getTracks().forEach(r => r.stop()), e !== this.epoch) return false;
            this.stream = null, this.video.srcObject = null;
            let c = {
              NotAllowedError: "Camera access declined",
              NotFoundError: "No camera found",
              NotReadableError: "Camera is busy",
              UnsupportedError: "Camera unavailable here",
              OverconstrainedError: "Camera unavailable"
            };
            return this.emit("error", c[n.name] || "Camera could not start"), false;
          }
        }
        stop(e = "") {
          ++this.epoch;
          let a = this.stream;
          this.stream = null, a?.getTracks().forEach(n => n.stop()), this.video.pause(), this.video.srcObject = null, this.emit("off", e);
        }
      };
    });
    var Se;
    var Xe = me(() => {
      Se = class {
        static {
          o(this, "DrawingHaptics");
        }
        constructor({
          vibrate: e = typeof navigator.vibrate == "function" ? navigator.vibrate.bind(navigator) : null,
          now: a = o(() => performance.now(), "now"),
          enabled: n = true
        } = {}) {
          this.vibrate = e, this.now = a, this.available = typeof e == "function", this.enabled = n, this.active = false, this.last = -1 / 0, this.distance = 0;
        }
        start(e) {
          this.active = this.available && this.enabled && (e === "touch" || e === "pen"), this.distance = 0, this.active && this.pulse(7);
        }
        pulse(e) {
          if (!this.active || !this.enabled || !this.available) return false;
          let a = this.now();
          if (a - this.last < 180) return false;
          this.last = a;
          try {
            return this.vibrate(e) !== false;
          } catch {
            return this.available = false, this.active = false, false;
          }
        }
        move(e, a) {
          this.active && (this.distance += Math.max(0, e), !(this.distance < 14 || a < 0.03) && this.pulse(Math.round(5 + Math.min(1, Math.max(0, a)) * 4)) && (this.distance = 0));
        }
        stop() {
          if (this.active = false, this.distance = 0, this.available) try {
            this.vibrate(0);
          } catch {
            this.available = false;
          }
        }
        setEnabled(e) {
          this.enabled = !!e, this.enabled || this.stop();
        }
      };
    });
    function Ne({
      container: t,
      canvas: e
    }) {
      let a = document.createElement("canvas");
      a.id = "idle-field", a.setAttribute("aria-hidden", "true"), a.dataset.demo = "mirrored-drawing", t.insertBefore(a, e);
      let n = new fe(a),
        c = matchMedia("(prefers-reduced-motion: reduce)"),
        r = 0,
        i = false,
        g = null,
        y = 0,
        s = 0;
      function l(S) {
        if (r = 0, i || document.hidden) {
          g = null;
          return;
        }
        let q = g === null ? 16 : Math.min(32, S - g);
        g = S, y += q;
        let L = a.getBoundingClientRect(),
          M = y * 55e-5,
          U = Math.min(L.width, L.height) * (0.21 + 0.065 * Math.sin(M * 1.7)),
          F = L.left + L.width / 2 + Math.cos(M) * U,
          I = L.top + L.height / 2 + Math.sin(M) * U;
        if (n.pointer({
          clientX: F,
          clientY: I,
          pointerId: "standby-demo",
          movementX: 2,
          movementY: 1
        }, false), a.dataset.motion = c.matches ? "static" : "mirrored-drawing", a.dataset.demoTime = String(Math.round(y)), c.matches && ++s > 20) {
          n.setPaused(true);
          return;
        }
        r = requestAnimationFrame(l);
      }
      o(l, "animate");
      function m() {
        cancelAnimationFrame(r), r = 0, g = null, s = 0, n.setPaused(document.hidden), !i && !document.hidden && (r = requestAnimationFrame(l));
      }
      return o(m, "sync"), c.addEventListener("change", m), document.addEventListener("visibilitychange", m), m(), () => {
        i || (i = true, cancelAnimationFrame(r), n.dispose(), c.removeEventListener("change", m), document.removeEventListener("visibilitychange", m), a.remove());
      };
    }
    var $e = me(() => {
      Te();
      o(Ne, "createIdleDemo");
    });
    var dt = {};
    function Pe() {
      let t = A("audio-monitor");
      t && (t.textContent = JSON.stringify({
        ...Qe,
        art: J.status(),
        camera: Z.state
      }));
    }
    function Ke() {
      A("hint").classList.add("gone"), A("hint").setAttribute("aria-hidden", "true");
    }
    function De() {
      A("app").dataset.phase = _, A("app").dataset.demoActive = String(_ === "standby"), A("hint").hidden = _ === "standby";
      for (let t of ["rotate", "camera"]) A(t).disabled = _ === "standby" || t === "camera" && Z?.state === "requesting";
    }
    function Be() {
      _ === "standby" && (Le(), _ = "ready", J.setPaused(false), De());
    }
    async function qe() {
      document.hidden || _ === "standby" || (Ie = true, await N.start());
    }
    function ye() {
      Fe.stop();
      let t = Q?.id;
      Q = null, t !== void 0 && ae.hasPointerCapture(t) && ae.releasePointerCapture(t);
    }
    function Ze() {
      ye(), N.stop(), Z.stop(), Ce();
    }
    var A;
    var ae;
    var Qe;
    var Ie;
    var Q;
    var Ce;
    var _;
    var Le;
    var N;
    var J;
    var Fe;
    var st;
    var Je;
    var ct;
    var Z;
    var lt;
    var et = me(async () => {
      Te();
      Ye();
      We();
      Xe();
      $e();
      A = o(t => document.getElementById(t), "$"), ae = A("field"), Qe = {
        state: "idle",
        bpm: 0,
        energy: 0,
        peak: 0
      }, Ie = false, Q = null, Ce = o(() => {}, "stopProof"), _ = "standby", Le = o(() => {}, "stopDemo"), N = _e(t => {
        Qe = t, Pe();
      }), J = new fe(ae, {
        audio: N
      }), Fe = new Se({
        enabled: true
      }), st = new URLSearchParams(location.search), Je = false, ct = {
        capture: '<path d="M8 5l1-2h6l1 2h4v15H4V5z"/><circle cx="12" cy="12" r="4"/>',
        palette: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 0 0 16c-4-5 4-11 0-16z"/>',
        camera: '<path d="M8 6h8v12H3V6zM16 10l5-3v10l-5-3"/>'
      };
      for (let [t, e] of [["rotate", "palette"], ["camera", "camera"]]) playableReplaceMarkup(A(t), `<svg viewBox="0 0 24 24" aria-hidden="true">${ct[e]}</svg>`);
      o(Pe, "updateMonitor");
      o(Ke, "hideHint");
      o(De, "syncPhase");
      o(Be, "beginGame");
      o(qe, "startMusic");
      o(ye, "endPointer"), ae.addEventListener("pointerdown", t => {
        _ === "standby" || J.status().paused || J.status().mode === "camera" || Q || t.pointerType === "mouse" && t.button !== 0 || (t.preventDefault(), ae.setPointerCapture(t.pointerId), Q = {
          id: t.pointerId,
          x: t.clientX,
          y: t.clientY,
          t: performance.now()
        }, J.pointer(t, true), _ = "drawing", De(), Ke(), Fe.start(t.pointerType));
      }), ae.addEventListener("pointermove", t => {
        if (!Q || Q.id !== t.pointerId) return;
        t.preventDefault();
        let e = performance.now(),
          a = Math.hypot(t.clientX - Q.x, t.clientY - Q.y);
        Fe.move(a, Math.min(1, a / Math.max(8, e - Q.t))), J.pointer(t, false), Q = {
          id: t.pointerId,
          x: t.clientX,
          y: t.clientY,
          t: e
        };
      });
      for (let t of ["pointerup", "pointercancel", "lostpointercapture"]) ae.addEventListener(t, e => {
        Q?.id === e.pointerId && ye();
      });
      A("rotate").onclick = () => {
        _ !== "standby" && J.changeColors();
      }, document.addEventListener("pointerdown", t => {
        t.isTrusted && qe();
      }, {
        capture: true
      });
      let cameraStatusTimer;
      function showCameraStatus(state, error) {
        clearTimeout(cameraStatusTimer);
        const node = A("camera-status");
        node.textContent = error || {
          off: "",
          requesting: "Waiting for camera permission…",
          on: "",
          error: "Camera could not start"
        }[state];
        node.hidden = !node.textContent;
        if (state === "error" && node.textContent) cameraStatusTimer = setTimeout(() => {
          node.hidden = true;
          node.textContent = "";
        }, 3e3);
      }
      Z = new xe({
        onState: o(({
          state: t,
          error: e
        }) => {
          A("camera").setAttribute("aria-pressed", String(t === "on")), A("camera").setAttribute("aria-label", t === "on" ? "Close camera" : t === "error" ? "Retry camera" : "Open camera"), A("camera").setAttribute("aria-busy", String(t === "requesting")), A("camera").disabled = _ === "standby" || t === "requesting", showCameraStatus(t, e), t === "requesting" && !Je && Ce(), t === "on" ? (ye(), J.setCamera(Z.video), A("mode-label").hidden = false, Ke()) : (t === "off" || t === "error") && (J.setCamera(null), A("mode-label").hidden = true);
          let a = A("record-proof");
          a && (a.disabled = t === "on" && !Je), Pe();
        }, "onState")
      });
      A("camera").onclick = () => {
        if (_ === "standby" || Z.state === "requesting") return;
        if (Z.state === "on") {
          Z.stop();
          return;
        }
        ye();
        Z.start();
        qe().catch(() => {});
      };
      o(Ze, "leave"), document.addEventListener("visibilitychange", () => {
        document.hidden ? Ze() : Ie && N.start();
      }), window.addEventListener("blur", () => {
        ye(), N.stop(), Z.state === "on" && Z.stop();
      }), window.addEventListener("focus", () => {
        Ie && !document.hidden && N.start();
      }), window.addEventListener("pagehide", () => {
        Le(), Ze(), N.dispose(), J.dispose();
      }), window.addEventListener("pageshow", t => {
        t.persisted && location.reload();
      });
      lt = window.PlayableHostV1(window, {
        start: Be,
        phase: o(() => _, "phase")
      });
      if (J.setPaused(true), Le = Ne({
        container: A("app"),
        canvas: ae
      }), De(), !lt.enabled) {
        let t = null,
          e = A("app");
        e.setAttribute("role", "button"), e.tabIndex = 0, e.setAttribute("aria-label", document.documentElement.lang === "it" ? "Tap to play" : "Tap to play"), e.addEventListener("pointerdown", a => {
          _ === "standby" && a.button <= 0 && !a.target.closest("button,header") && (t = {
            id: a.pointerId,
            x: a.clientX,
            y: a.clientY,
            moved: false
          });
        }), e.addEventListener("pointermove", a => {
          t && t.id === a.pointerId && Math.hypot(a.clientX - t.x, a.clientY - t.y) > 10 && (t.moved = true);
        }), e.addEventListener("pointercancel", () => {
          t = null;
        }), e.addEventListener("click", a => {
          if (_ !== "standby") return;
          let n = a.detail === 0 || t && !t.moved;
          t = null, n && (a.preventDefault(), a.stopPropagation(), Be(), e.removeAttribute("role"), e.removeAttribute("tabindex"));
        }), e.addEventListener("keydown", a => {
          _ === "standby" && ["Enter", " "].includes(a.key) && (a.preventDefault(), Be(), e.removeAttribute("role"), e.removeAttribute("tabindex"));
        });
      }
      if (st.has("audio-test")) {
        let t = document.createElement("output");
        t.id = "audio-monitor", t.style.cssText = "position:fixed;bottom:4px;left:8px;color:#acb1bf;font:10px monospace;pointer-events:none;z-index:100", surface.append(t), Pe();
        let e = document.createElement("button");
        e.id = "record-proof", e.textContent = "Start recording", e.style.cssText = "position:fixed;right:5px;bottom:30px;font:11px monospace;padding:5px;z-index:101;background:#272736;color:#eee", surface.append(e);
        let a,
          n,
          c,
          r = [];
        Ce = o(() => {
          a?.state === "recording" && (a.stop(), e.textContent = "Start recording");
        }, "stopProof"), e.onclick = async () => {
          if (a?.state === "recording") {
            Ce();
            return;
          }
          await qe(), !(!N.context || !N.analyser) && (c = N.context.createMediaStreamDestination(), N.analyser.connect(c), n = ae.captureStream(30), c.stream.getAudioTracks().forEach(i => n.addTrack(i)), r = [], a = new MediaRecorder(n, {
            mimeType: "video/webm;codecs=vp8,opus"
          }), a.ondataavailable = i => {
            i.data.size && r.push(i.data);
          }, a.onstop = () => {
            let i = document.createElement("a");
            i.href = URL.createObjectURL(new Blob(r, {
              type: "video/webm"
            })), i.download = "05-original-camera-r9.webm", i.click(), n.getTracks().forEach(g => g.stop()), N.analyser.disconnect(c), setTimeout(() => URL.revokeObjectURL(i.href), 2e3);
          }, a.start(), e.textContent = "Stop recording");
        };
      }
    });
    window.__PLAYABLE_HISTORY_STORAGE__ === "playable-history:05:v4:" ? await et().then(() => dt) : document.getElementById("app").textContent = "Please reload.";
  }();
}
function GameScene() {
  const surface = React.useRef(null);
  React.useLayoutEffect(() => {
    let active = true;
    fetch('./game.config.json', {
      cache: 'no-store'
    }).then(response => response.json()).then(config => {
      if (active) return mountGameScene(surface.current, config);
    }).catch(error => {
      if (!active) return;
      console.error(error);
      surface.current.textContent = "Could not load the game.";
    });
    return () => {
      active = false;
    };
  }, []);
  return <div className="game-scene-root" ref={surface} style={{
    display: "contents"
  }} />;
}
ReactDOM.createRoot(document.getElementById('root')).render(<GameScene />);
