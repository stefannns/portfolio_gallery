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
@font-face{
font-family:Elite;src:url('./assets/fonts/SpecialElite-Regular.ttf') format('truetype');font-weight:400;font-style:normal;font-display:block}

:root{
color-scheme:light;--ink:#24231e;--cream:#fff7dc}
*{
box-sizing:border-box}
html,body{
margin:0;width:100%;height:100%;overflow:hidden}
body{
background:#2461de url('./assets/cobalt-paper.webp') center/800px 800px;color:var(--ink);font-family:Elite;touch-action:none;-webkit-tap-highlight-color:transparent}
button{
font:400 18px Elite;color:var(--ink);border:0;cursor:pointer}
#shell{
position:fixed;inset:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);display:flex;align-items:center;justify-content:center}
#game{
position:relative;flex:none;width:390px;height:598px;transform-origin:center}
canvas{
position:absolute;inset:0;width:390px;height:598px;touch-action:none;outline:0}
header{
position:absolute;z-index:2;left:32px;right:32px;top:29px;height:46px;display:flex;justify-content:space-between;align-items:center;pointer-events:none;color:var(--cream)}
#scorebox{
display:flex;gap:13px;align-items:baseline;transform:rotate(-2deg);text-shadow:none}
#scorebox span{
font:18px Elite}
#score{
font:30px Elite}
#restart{
pointer-events:auto;width:45px;height:44px;background:var(--cream);font:37px Elite;line-height:40px;clip-path:polygon(5% 5%,91% 1%,99% 17%,95% 94%,4% 98%,0 70%);transform:rotate(4deg);box-shadow:none}
#restart:hover{
transform:rotate(-4deg)}
#restart:active{
transform:rotate(-4deg) scale(.93)}
#launcher{
position:absolute;z-index:3;left:228px;top:104px;width:65px;height:47px;background:transparent;touch-action:none;border:0;border-radius:0;outline:0}
#launcher:focus-visible{
outline:2px dashed var(--ink);outline-offset:6px}
#guide{
position:absolute;top:0;left:0;width:52px;z-index:4;color:var(--ink);pointer-events:none;transform:rotate(-3deg)}
#guide[hidden]{
display:none}
#scorebox span,#guide{
font:400 18px/1 Elite;filter:url(#ink-print)}
#score,.result-card output,.result-card span{
filter:url(#ink-print)}
#notice{
position:absolute;top:555px;left:25px;right:25px;text-align:center;color:var(--cream);font:16px Elite;pointer-events:none}
#result{
position:absolute;inset:85px 30px 100px;z-index:6;display:grid;place-items:center;background:transparent}
#result[hidden]{
display:none}
.result-card{
width:278px;padding:30px 24px;background:#f4ee3e;border:3px solid var(--ink);box-shadow:none;transform:rotate(-2deg);text-align:center;border-radius:2px 5px 1px 7px}
.result-card p{
font:400 24px/1.16 Elite;margin:0 0 10px}
.result-card output{
display:block;font:44px Elite}
.result-card span{
display:block;font:18px Elite;margin:4px 0 26px}
.result-card button{
padding:10px 22px;background:var(--cream);border:2px solid var(--ink);border-radius:2px 5px 1px 4px;transform:rotate(1deg)}
.actions{
display:flex;justify-content:center;gap:12px;margin-top:14px}
.actions button{
background:transparent;font:17px Elite;padding:4px 10px}
button:focus-visible{
outline:3px dashed var(--ink);outline-offset:4px}


#restart svg{
display:block;width:31px;height:31px;margin:5px auto;fill:none;stroke:currentColor;stroke-width:2.5;stroke-linecap:round;stroke-linejoin:round}


/* A low-opacity outer paper shadow; the clipped paper shape is a child,
   so the blur is not cropped into the former hard inset edge. */
#restart{
position:relative;isolation:isolate;background:transparent;clip-path:none;box-shadow:none;filter:drop-shadow(0px 1.25px 1.15px rgba(22,36,65,.17))}

#restart::before{
content:"";position:absolute;inset:0;z-index:-1;background:var(--cream);clip-path:polygon(5% 5%,91% 1%,99% 17%,95% 94%,4% 98%,0 70%)}


/* Every visible glyph uses the same local typewriter face as Score. */
body,button{
font-synthesis:none}

.result-card p,.result-card button,#notice{
filter:url(#ink-print)}



/* Thin cut-paper layers, with the original editable ink icon retained. */
#restart{
filter:drop-shadow(.35px 1.45px 1.25px rgba(24,35,59,.16))}

#restart::before{
background:var(--cream) url('./assets/paper-fiber.svg') 7px 11px/82px 82px;box-shadow:inset 0 .65px rgba(255,255,255,.75)}

#restart::after{
content:"";position:absolute;inset:0;z-index:-2;transform:translate(.45px,1px);background:#e3d4af;clip-path:polygon(5% 5%,91% 1%,99% 17%,95% 94%,4% 98%,0 70%)}

#restart svg{
filter:url(#ink-print)}

.result-card{
background:#f4ee3e url('./assets/paper-fiber.svg') center/128px 128px;filter:drop-shadow(.5px 1.5px 1.2px rgba(24,35,59,.13))}

.result-card button{
background-image:url('./assets/paper-fiber.svg');background-size:86px 86px}

#enter{
display:none;position:absolute;z-index:8;left:143px;top:531px;width:104px;height:42px;padding:3px 10px 0;background:var(--cream) url('./assets/paper-fiber.svg') 3px 8px/96px 96px;font:400 22px Elite;letter-spacing:.02em;clip-path:polygon(3% 5%,96% 1%,100% 13%,97% 95%,4% 99%,0 78%);transform:rotate(-2deg);filter:drop-shadow(.5px 1.5px 1.1px rgba(24,35,59,.17))}

#enter:hover{
transform:rotate(1deg)}
#enter:active{
transform:rotate(1deg) scale(.97)}

body[data-mode="attract"] header,body[data-mode="attract"] #guide,body[data-mode="attract"] #launcher,body[data-mode="attract"] #notice,body[data-mode="attract"] #result{
display:none!important}

body[data-mode="attract"] #field{
pointer-events:none}

body[data-mode="attract"][data-ready="true"] #enter{
display:block}


/* A softly cut sticker: broad smooth curves, never per-frame edge jitter. */
.result-card{
position:relative;isolation:isolate;padding:33px 27px;border:0;border-radius:0;background:transparent;transform-origin:50% 35%;filter:drop-shadow(.5px 1.5px 1.2px rgba(24,35,59,.15))}

.result-paper{
position:absolute;inset:0;width:100%;height:100%;z-index:-1;overflow:visible;pointer-events:none}

.result-card button{
position:relative;isolation:isolate;border:0;border-radius:0;background:transparent;padding:12px 24px}

.actions button{
padding:6px 12px}

.button-paper{
position:absolute;inset:0;width:100%;height:100%;z-index:-1;pointer-events:none;fill:var(--cream);stroke:var(--ink);stroke-width:1.65;stroke-linecap:round;stroke-linejoin:round}

.actions .button-paper{
fill:var(--cream)}

#result:not([hidden]) .result-card{
animation:sticker-press 560ms cubic-bezier(.18,.72,.24,1) both}

#result.settling .result-card{
pointer-events:none}

@keyframes sticker-press{

 0%{
opacity:0;transform:translate(2px,-18px) rotate(-5deg) scale(1.04);filter:drop-shadow(1px 8px 6px rgba(24,35,59,.09))}

 20%{
opacity:1}

 62%{
opacity:1;transform:translate(0,1px) rotate(-1.6deg) scale(.996,1.008);filter:drop-shadow(.4px 1px .9px rgba(24,35,59,.16))}

 82%{
transform:translate(0,0) rotate(-2.15deg) scale(1.002,.999)}

 100%{
opacity:1;transform:translate(0,0) rotate(-2deg) scale(1);filter:drop-shadow(.5px 1.5px 1.2px rgba(24,35,59,.15))}

}

@media(prefers-reduced-motion:reduce){
#result:not([hidden]) .result-card{
animation:none;transform:rotate(-2deg)}
}


.header-actions{
display:flex;gap:10px;align-items:center;pointer-events:auto}


/* Reveal the first complete mid-round scene after its font and paper are ready. */
body[data-mode="attract"][data-ready="false"] #field{
visibility:hidden}

body[data-mode="attract"] #enter{
display:block;visibility:hidden}

body[data-mode="attract"][data-ready="true"] #enter{
visibility:visible}


/* Standby instruction occupies the existing gap; it never shifts the scene. */
#attract-instruction{
display:none;position:absolute;z-index:2;top:48px;left:30px;right:30px;margin:0;color:var(--cream);font:400 20px/26px Elite;-webkit-text-stroke:.3px currentColor;text-align:center;pointer-events:none}

body[data-mode="attract"][data-ready="true"] #attract-instruction{
display:block}

`;
const sceneMarkup = `<svg width="0" height="0" aria-hidden="true" style="position:absolute"><defs><filter id="ink-print" x="-5%" y="-10%" width="110%" height="120%"><feTurbulence type="fractalNoise" baseFrequency=".6 .9" numOctaves="1" seed="16" result="grain"/><feColorMatrix in="grain" type="luminanceToAlpha" result="grain-alpha"/><feComponentTransfer in="grain-alpha" result="holes"><feFuncA type="table" tableValues="0 0 0 0 0 0 .25 .9 1"/></feComponentTransfer><feComposite in="SourceGraphic" in2="holes" operator="out"/></filter></defs></svg><main id="shell"><section id="game" aria-label="Soft Launch number game">
<header><div id="scorebox"><span>Score</span><output id="score">0</output></div><div class="header-actions"><button id="restart" aria-label="Restart game"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M24 9C19 2 8 5 6 13C3 23 14 29 22 24C27 21 28 16 26 12M24 4L24 10L18 10"/><path d="M5 17C5 24 13 29 19 26" stroke-width=".65"/></svg></button></div></header>
<canvas id="field" width="780" height="1196" aria-label="Stretch the rightmost color block. Release to launch in the direction you pull. Equal numbers merge." tabindex="-1"></canvas>
<button id="launcher" aria-label="Stretch rightmost block. Arrow keys adjust the pull, Space launches, Escape cancels."></button>
<div id="guide">Drag</div>
<p id="attract-instruction">Drag to launch!</p>
<button id="enter" type="button">Play</button>
<div id="notice" aria-live="polite"></div>
<section id="result" hidden aria-label="Round complete"><div class="result-card"><svg class="result-paper" viewBox="0 0 278 282" preserveAspectRatio="none" aria-hidden="true"><defs><path id="result-cut" d="M7 4 C48 2.8 90 5.5 137 3.5 S225 4.5 270 3.2 Q274 2.9 274.7 8.2 C276 51 273.6 95 275 139.8 S274.4 228 274.7 274 Q275 278 270.5 278.7 C226 277.4 185 280.1 140 278.4 S50 278 8.5 279.1 Q3.7 279.2 3.8 274.2 C5 226 2.7 183 4 140 S3.2 50 3.6 8.5 Q3.6 4.1 7 4Z"/><pattern id="result-fiber" patternUnits="userSpaceOnUse" width="128" height="128"><image href="./assets/paper-fiber.svg" width="128" height="128"/></pattern></defs><use href="#result-cut" fill="#f4ee3e"/><use href="#result-cut" fill="url(#result-fiber)"/><use href="#result-cut" fill="none" stroke="#25241e" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="88 1.2 144 .7 111 .9"/><path d="M16 4.7 C58 3.8 98 5.9 132 4.2 M275.1 26 C275.5 64 274.5 96 275.4 121 M258 279 C217 277.9 179 280.3 147 279 M4.6 253 C4.2 213 3.5 180 4.5 150" fill="none" stroke="#25241e" stroke-opacity=".52" stroke-width=".85" stroke-linecap="round"/><path d="M25 3.9 C41 3.7 54 4.3 68 4.7 M274.7 166 C274.3 183 274.2 195 274.4 207 M239 278.2 C225 278.2 212 278.8 199 279 M3.8 67 C3.7 79 3.8 91 4.1 104" fill="none" stroke="#25241e" stroke-width="2.35" stroke-opacity=".55" stroke-linecap="round"/></svg><p>Full to the brim.</p><output id="final-score">0</output><span>points</span><button id="again"><svg class="button-paper" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><path d="M5 2.5 C28 1.5 57 3.3 94 2.1 Q98 2 97.7 5.5 C97.3 16 98.9 28 97.4 35.8 Q97.1 38.6 93 38 C65 38.8 35 37.5 6 38.3 Q2.3 38.6 2.5 34.6 C3.2 24 1.7 13 2.5 6 Q2.5 2.8 5 2.5Z" vector-effect="non-scaling-stroke"/></svg>Try Again</button><div class="actions"><button id="save"><svg class="button-paper" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><path d="M5 2.5 C28 1.5 57 3.3 94 2.1 Q98 2 97.7 5.5 C97.3 16 98.9 28 97.4 35.8 Q97.1 38.6 93 38 C65 38.8 35 37.5 6 38.3 Q2.3 38.6 2.5 34.6 C3.2 24 1.7 13 2.5 6 Q2.5 2.8 5 2.5Z" vector-effect="non-scaling-stroke"/></svg>Save</button><button id="share"><svg class="button-paper" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><path d="M5 2.5 C28 1.5 57 3.3 94 2.1 Q98 2 97.7 5.5 C97.3 16 98.9 28 97.4 35.8 Q97.1 38.6 93 38 C65 38.8 35 37.5 6 38.3 Q2.3 38.6 2.5 34.6 C3.2 24 1.7 13 2.5 6 Q2.5 2.8 5 2.5Z" vector-effect="non-scaling-stroke"/></svg>Share</button></div></div></section>
</section></main>`;
const labelKeys = {
  "Soft Launch number game": "LABEL_1",
  "Full to the brim.": "LABEL_2",
  "Drag to launch!": "LABEL_3",
  "Round complete": "LABEL_4",
  "Restart game": "LABEL_5",
  "Try Again": "LABEL_6",
  "points": "LABEL_7",
  "Share": "LABEL_8",
  "Score": "LABEL_9",
  "Play": "LABEL_10",
  "Save": "LABEL_11",
  "Drag": "LABEL_12",
  "Slime Launch": "GAME_TITLE"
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
    "lang": "en"
  })) document.documentElement.setAttribute(key, value);
  for (const [key, value] of Object.entries({
    "data-mode": "attract",
    "data-ready": "false"
  })) document.body.setAttribute(key, value);
  document.title = textSettings.GAME_TITLE || "Slime Launch";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);

  // ./standby-host.js
  (function install_standby_host_js() {
    /* Host-only bridge for the approved immutable 16/slime-r7 runtime. */
    (() => {
      'use strict';

      const q = new URLSearchParams(location.search),
        session = q.get('psession');
      let hosted = false;
      try {
        hosted = parent !== window && new URL(document.referrer).origin === location.origin && q.getAll('phost').length === 1 && q.get('phost') === '1' && q.getAll('psession').length === 1 && /^[a-f0-9]{32}$/.test(session || '');
      } catch {}
      if (!hosted || window.__slimeStandbyHostBound) return;
      window.__slimeStandbyHostBound = true;
      const style = document.createElement('style');
      style.textContent = '#enter{display:none!important;pointer-events:none!important}';
      document.head.append(style);
      let ready = false,
        requested = false,
        started = false,
        active = true;
      const nativeRAF = window.requestAnimationFrame.bind(window);
      const nativeCancel = window.cancelAnimationFrame.bind(window);
      const waiting = new Map(),
        nativeIds = new Map();
      let serial = 0;
      // Pause the hosted game after leaving play; the initial silent demo keeps moving.
      window.requestAnimationFrame = callback => {
        const id = ++serial;
        function run(time) {
          nativeIds.delete(id);
          if (started && !active) {
            waiting.set(id, callback);
            return;
          }
          callback(time);
        }
        nativeIds.set(id, nativeRAF(run));
        return id;
      };
      window.cancelAnimationFrame = id => {
        waiting.delete(id);
        if (nativeIds.has(id)) nativeCancel(nativeIds.get(id));
        nativeIds.delete(id);
      };
      const send = type => parent.postMessage({
        channel: 'playable-host',
        version: 1,
        type,
        session,
        ...(type === 'ready' ? {
          capabilities: ['activity-v1']
        } : {})
      }, location.origin);
      function start() {
        if (!ready || !requested) return;
        if (!started) {
          window.__soft16.enter();
          started = true;
        }
        send('started');
      }
      function check() {
        if (ready || document.body?.dataset.ready !== 'true' || !window.__soft16?.enter) return;
        ready = true;
        observer.disconnect();
        send('ready');
        start();
      }
      const observer = new MutationObserver(check);
      observer.observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['data-ready']
      });
      window.addEventListener('message', event => {
        const d = event.data;
        if (event.source !== parent || event.origin !== location.origin || d?.channel !== 'playable-host' || d.version !== 1 || d.session !== session) return;
        if (d.type === 'init') {
          check();
          if (ready) send('ready');
        }
        if (d.type === 'start') {
          requested = true;
          start();
        }
        if (d.type === 'activity' && typeof d.active === 'boolean') {
          active = d.active;
          if (!started) return;
          // Use the runtime's existing pause/resume listeners; no OS focus changes.
          window.dispatchEvent(new Event(active ? 'focus' : 'blur'));
          if (active) for (const [id, callback] of waiting) {
            waiting.delete(id);
            nativeIds.set(id, nativeRAF(time => {
              nativeIds.delete(id);
              if (!active) waiting.set(id, callback);else callback(time);
            }));
          }
        }
      });
      check();
    })();
  })();

  // gameModules
  await async function startGame() {
    // round10-segments.mjs
    var ROUND10_SOURCE_SHA256 = "390d905f667971a87bfedcab31768e635d154184a70b12d97e59d962f8e95063";
    var ROUND10_SEGMENTS = Object.freeze([{
      "id": "round10-1",
      "start": 0,
      "end": 0.794717
    }, {
      "id": "round10-2",
      "start": 2.261293,
      "end": 3.103696
    }, {
      "id": "round10-3",
      "start": 4.515238,
      "end": 6.07322
    }, {
      "id": "round10-4",
      "start": 6.739683,
      "end": 7.177846
    }, {
      "id": "round10-5",
      "start": 9.138571,
      "end": 9.955034
    }].map(Object.freeze));

    // shuffle-pool.mjs
    var ShufflePool = class {
      constructor(ids, random2 = Math.random) {
        if (ids.length < 2 || new Set(ids).size !== ids.length) throw Error("A shuffle pool needs distinct samples");
        this.ids = [...ids];
        this.random = random2;
        this.bag = [];
        this.last = null;
        this.bags = 0;
      }
      next() {
        if (!this.bag.length) {
          this.bag = [...this.ids];
          for (let i = this.bag.length - 1; i > 0; i--) {
            const j = Math.floor(this.random() * (i + 1));
            [this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]];
          }
          if (this.bag[0] === this.last) {
            const j = 1 + Math.floor(this.random() * (this.bag.length - 1));
            [this.bag[0], this.bag[j]] = [this.bag[j], this.bag[0]];
          }
          this.bags++;
        }
        return this.last = this.bag.shift();
      }
    };

    // sound.mjs
    var SAMPLE_FILES = ["round10-original", "water-12s"];
    var segments = new Map(ROUND10_SEGMENTS.map(s => [s.id, s]));
    async function fetchSampleBytes() {
      return new Map(await Promise.all(SAMPLE_FILES.map(async id2 => {
        const r = await fetch(new URL(`./assets/audio/${id2}.${id2 === "round10-original" ? "mp3" : "wav"}`, document.baseURI));
        if (!r.ok) throw Error(`Audio ${id2}: ${r.status}`);
        return [id2, await r.arrayBuffer()];
      })));
    }
    async function decodeSamples(ctx2, bytes) {
      return new Map(await Promise.all([...bytes].map(async ([id2, b]) => [id2, await ctx2.decodeAudioData(b.slice(0))])));
    }
    function createSampleBus(ctx2, destination = ctx2.destination) {
      const input = ctx2.createGain(),
        master = ctx2.createGain();
      master.gain.value = 0.36;
      input.connect(master);
      master.connect(destination);
      return {
        input,
        master
      };
    }
    function scheduleSample(ctx2, bus, buffers, {
      sampleId,
      kind = "land",
      time = ctx2.currentTime,
      intensity = 1
    } = {}) {
      const segment = segments.get(sampleId),
        buffer = buffers.get(segment ? "round10-original" : sampleId);
      if (!buffer) return null;
      const offset = segment?.start || 0,
        duration = segment ? segment.end - segment.start : buffer.duration;
      if (offset < 0 || duration <= 0 || offset + duration > buffer.duration + 1e-3) return null;
      const source = ctx2.createBufferSource(),
        gain = ctx2.createGain();
      source.buffer = buffer;
      source.playbackRate.value = 1;
      source.detune.value = 0;
      gain.gain.value = kind === "end" ? 1 : 0.45 + 0.55 * Math.max(0, Math.min(1, intensity));
      source.connect(gain);
      gain.connect(bus.input);
      source.start(time, offset, duration);
      return {
        source,
        gain,
        sampleId,
        kind,
        rate: 1,
        offset,
        duration,
        start: time,
        end: time + duration,
        disconnect() {
          source.disconnect();
          gain.disconnect();
        }
      };
    }
    var BubbleAudio = class {
      constructor() {
        this.context = null;
        this.bus = null;
        this.unlocked = false;
        this.muted = false;
        this.paused = false;
        this.voices = /* @__PURE__ */new Set();
        this.pool = new ShufflePool(ROUND10_SEGMENTS.map(s => s.id));
        this.last = {
          land: -Infinity,
          merge: -Infinity,
          end: -Infinity
        };
        this.maxVoices = 1;
        this.maxQueueDelay = 1.25;
        this.buffers = null;
        this.decoding = null;
        this.resumePending = null;
        this.automaticAttempted = false;
        this.gestureObserved = false;
        this.hasRun = false;
        this.loadError = null;
        this.readyBytes = this.fetchBytes();
        this.history = [];
        this.stats = {
          createdContexts: 0,
          played: 0,
          touch: 0,
          land: 0,
          merge: 0,
          chain: 0,
          end: 0,
          dropped: 0,
          maxVoices: 0
        };
        this.drops = {};
      }
      fetchBytes() {
        return fetchSampleBytes().then(bytes => {
          this.loadError = null;
          return bytes;
        }).catch(e => {
          this.loadError = String(e);
          return null;
        });
      }
      refreshState() {
        this.unlocked = !!this.buffers && !this.muted && !this.paused && this.context?.state === "running";
        if (this.unlocked) this.hasRun = true;
      }
      async unlock({
        automatic = false,
        gesture = false
      } = {}) {
        this.automaticAttempted ||= automatic;
        this.gestureObserved ||= gesture;
        if (this.muted || this.paused) return false;
        try {
          if (!this.context) {
            const C = window.AudioContext || window.webkitAudioContext;
            if (!C) return false;
            this.context = new C({
              latencyHint: "interactive"
            });
            this.bus = createSampleBus(this.context);
            this.context.addEventListener("statechange", () => this.refreshState());
            this.stats.createdContexts++;
          }
          if (gesture && this.loadError) {
            this.loadError = null;
            this.decoding = null;
            this.readyBytes = this.fetchBytes();
          }
          this.decoding ??= this.readyBytes.then(async bytes => {
            if (bytes) this.buffers = await decodeSamples(this.context, bytes);
            this.refreshState();
          });
          if (this.context.state !== "running" && (gesture || !this.resumePending)) {
            const resumed = this.context.resume();
            this.resumePending = resumed;
            resumed.then(() => {
              if (this.resumePending === resumed) this.resumePending = null;
              this.refreshState();
            }).catch(() => {
              if (this.resumePending === resumed) this.resumePending = null;
              this.refreshState();
            });
          }
          await this.decoding;
          this.refreshState();
          return this.unlocked;
        } catch (e) {
          this.loadError = String(e);
          this.unlocked = false;
          return false;
        }
      }
      drop(reason) {
        this.stats.dropped++;
        this.drops[reason] = (this.drops[reason] || 0) + 1;
        return false;
      }
      cutVoices(now, immediate = false, onlyLand = false) {
        for (const v of this.voices) {
          if (onlyLand && v.kind !== "land" || v.end <= now) continue;
          try {
            const end = immediate || v.start > now ? now : now + 0.012;
            v.gain.gain.cancelScheduledValues(now);
            v.gain.gain.setValueAtTime(v.gain.gain.value, now);
            v.gain.gain.linearRampToValueAtTime(0, end);
            v.source.stop(end);
            v.end = end;
            if (v.entry) {
              v.entry.end = end;
              v.entry.interrupted = true;
              v.entry.cancelledBeforeStart = end <= v.start;
            }
          } catch {}
        }
      }
      play(event) {
        const ctx2 = this.context;
        if (!this.unlocked || !ctx2 || ctx2.state !== "running" || this.muted || this.paused || !this.buffers) return this.drop("not-ready-or-muted");
        const kind = event.kind,
          now = ctx2.currentTime;
        let at = now + 6e-3,
          sampleId;
        const active = [...this.voices].filter(v => v.end > now);
        if (kind === "merge" || kind === "chain") {
          const fusionEnd = Math.max(now, ...active.filter(v => v.kind !== "land").map(v => v.end));
          at = Math.max(at, fusionEnd > now ? fusionEnd + 0.035 : at, active.some(v => v.kind === "land") ? now + 0.018 : at);
          if (at - now > this.maxQueueDelay) return this.drop("fusion-queue-cap");
          const reservedLanding = active.find(v => v.kind === "land" && v.start > now);
          this.cutVoices(now, false, true);
          this.last.merge = now;
          sampleId = reservedLanding?.sampleId || this.pool.next();
        } else if (kind === "land") {
          if (active.length || now - this.last.land < 0.2 || now - this.last.merge < 0.12) return this.drop("landing-busy-or-fusion-priority");
          sampleId = this.pool.next();
          this.last.land = now;
        } else if (kind === "end") {
          if (now - this.last.end < 0.8) return this.drop("end-debounce");
          this.stop();
          at = now + 0.018;
          sampleId = "water-12s";
          this.last.end = now;
        } else return this.drop("ordinary-contact-silent");
        const voice = scheduleSample(ctx2, this.bus, this.buffers, {
          ...event,
          kind,
          sampleId,
          time: at
        });
        if (!voice) return this.drop("invalid-segment");
        this.voices.add(voice);
        voice.source.onended = () => {
          this.voices.delete(voice);
          voice.disconnect();
        };
        const entry = {
          kind,
          sampleId,
          rate: 1,
          detune: 0,
          offset: voice.offset,
          duration: voice.duration,
          reason: event.reason || null,
          bodyId: event.bodyId ?? null,
          mode: event.mode ?? null,
          gameTime: event.gameTime ?? null,
          requestedAt: now,
          time: at,
          end: voice.end,
          queueDelay: at - now
        };
        voice.entry = entry;
        this.lastEvent = entry;
        this.history.push(entry);
        if (this.history.length > 240) this.history.shift();
        this.stats.played++;
        this.stats[kind]++;
        this.stats.maxVoices = Math.max(this.stats.maxVoices, [...this.voices].filter(v => v.start <= at && v.end > at).length);
        return true;
      }
      stop(immediate = false) {
        if (this.context) this.cutVoices(this.context.currentTime, immediate);
        this.last = {
          land: -Infinity,
          merge: -Infinity,
          end: -Infinity
        };
      }
      setMuted(value) {
        this.muted = !!value;
        if (this.muted) {
          this.stop(true);
          this.context?.suspend().catch(() => {});
        } else this.unlock();
        this.refreshState();
      }
      setPaused(value) {
        const changed = this.paused !== !!value;
        this.paused = !!value;
        if (this.paused) {
          this.stop(true);
          this.context?.suspend().catch(() => {});
        } else if (changed && (this.hasRun || this.automaticAttempted) && !this.muted) this.unlock();
        this.refreshState();
      }
      snapshot() {
        const now = this.context?.currentTime || 0;
        return {
          unlocked: this.unlocked,
          muted: this.muted,
          paused: this.paused,
          state: this.context?.state || "not-created",
          loaded: this.buffers?.size || 0,
          loadError: this.loadError,
          automaticAttempted: this.automaticAttempted,
          gestureObserved: this.gestureObserved,
          waitingForGesture: this.automaticAttempted && !this.gestureObserved && !this.paused && this.context?.state === "suspended",
          active: [...this.voices].filter(v => v.start <= now && v.end > now).length,
          queued: [...this.voices].filter(v => v.start > now && v.end > now).length,
          limit: this.maxVoices,
          maxQueueDelay: this.maxQueueDelay,
          poolSize: ROUND10_SEGMENTS.length,
          selection: "shared shuffled bag; no adjacent repeat; no fixed chain stages",
          sourceSHA256: ROUND10_SOURCE_SHA256,
          auditoryReview: false,
          lastEvent: this.lastEvent || null,
          history: this.history.map(e => ({
            ...e
          })),
          drops: {
            ...this.drops
          },
          ...this.stats
        };
      }
    };

    // landing-feedback.mjs
    var LandingFeedback = class {
      constructor() {
        this.reset();
      }
      reset() {
        this.pending = /* @__PURE__ */new Set();
        this.consumed = /* @__PURE__ */new Set();
        this.events = [];
        this.dispatches = [];
        this.counts = {
          launched: 0,
          firstFloor: 0,
          firstBall: 0,
          ordinaryContactSilent: 0,
          nonFallingSilent: 0,
          sideWallSilent: 0,
          merge: 0
        };
      }
      trace(event) {
        this.events.push(event);
        if (this.events.length > 180) this.events.shift();
      }
      launch(body, time) {
        this.pending.add(body.id);
        this.counts.launched++;
        this.trace({
          type: "launch-armed",
          bodyId: body.id,
          time
        });
      }
      accept(body, surface, downSpeed, normalY, approachSpeed, time) {
        this.pending.delete(body.id);
        this.consumed.add(body.id);
        this.counts[surface === "floor" ? "firstFloor" : "firstBall"]++;
        const event = {
          reason: surface === "floor" ? "first-floor-landing" : "first-falling-ball-contact",
          bodyId: body.id,
          downSpeed,
          normalY,
          approachSpeed
        };
        this.trace({
          type: "landing",
          ...event,
          time
        });
        return event;
      }
      ballContact(a, b, {
        nx,
        ny,
        speed,
        time
      }) {
        if (a.value === b.value) return null;
        for (const [body, normalY] of [[a, ny], [b, -ny]]) {
          const downSpeed = body._incomingVY || 0;
          if (this.pending.has(body.id) && normalY >= 0.35 && downSpeed >= 80 && speed >= 55) return this.accept(body, "ball", downSpeed, normalY, speed, time);
        }
        const fresh = this.pending.has(a.id) || this.pending.has(b.id),
          reason = fresh ? "not-a-downward-landing" : "ordinary-contact-after-landing";
        this.counts[fresh ? "nonFallingSilent" : "ordinaryContactSilent"]++;
        this.trace({
          type: "silent-ball-contact",
          reason,
          bodyIds: [a.id, b.id],
          ny,
          speed,
          downSpeeds: [a._incomingVY || 0, b._incomingVY || 0],
          time
        });
        return null;
      }
      floorContact(body, {
        normalY,
        speed,
        time
      }) {
        const downSpeed = body._incomingVY || 0;
        if (normalY < 0.35) {
          this.counts.sideWallSilent++;
          this.trace({
            type: "silent-wall-contact",
            reason: "side-wall",
            bodyId: body.id,
            time
          });
          return null;
        }
        if (!this.pending.has(body.id)) {
          this.counts.ordinaryContactSilent++;
          this.trace({
            type: "silent-wall-contact",
            reason: "already-landed-or-merged",
            bodyId: body.id,
            time
          });
          return null;
        }
        if (downSpeed < 80 || speed < 80) {
          this.counts.nonFallingSilent++;
          return null;
        }
        return this.accept(body, "floor", downSpeed, normalY, speed, time);
      }
      merge(a, b, c, time) {
        this.pending.delete(a.id);
        this.pending.delete(b.id);
        this.pending.delete(c.id);
        this.consumed.delete(a.id);
        this.consumed.delete(b.id);
        this.counts.merge++;
        const event = {
          reason: "fusion",
          bodyId: c.id,
          parentIds: [a.id, b.id]
        };
        this.trace({
          type: "merge",
          ...event,
          time
        });
        return event;
      }
      dispatched(event, played) {
        this.dispatches.push({
          kind: event.kind,
          reason: event.reason || null,
          bodyId: event.bodyId ?? null,
          parentIds: event.parentIds || null,
          gameTime: event.gameTime,
          played
        });
        if (this.dispatches.length > 180) this.dispatches.shift();
      }
      snapshot() {
        return {
          rule: "one downward landing per launched ball; fusion takes priority; other contacts silent",
          counts: {
            ...this.counts
          },
          pending: [...this.pending],
          consumed: [...this.consumed],
          events: this.events.map(e => ({
            ...e
          })),
          dispatches: this.dispatches.map(e => ({
            ...e
          }))
        };
      }
    };

    // game.mjs
    var canvas = document.querySelector("#field");
    var ctx = canvas.getContext("2d");
    var $ = s => document.querySelector(s);
    var TAU = Math.PI * 2;
    var N = 20;
    var DT = 1 / 120;
    var ink = "#25241e";
    var paper = "#fff7dc";
    var palette = ["#f5424d", "#f9e63a", "#b8ec27", "#37d2a0", "#4488ef", "#aa69e6", "#ed58a6", "#ff8c3a", "#d6eb32", "#65ce4b", "#4ce0d3", "#7776f3", "#ed7955"];
    var slots = [125, 165, 207, 257];
    var queueY = 128;
    var bodies = [];
    var queue = [];
    var sparks = [];
    var score = 0;
    var shots = 0;
    var merges = 0;
    var aim = null;
    var phase = "playing";
    var cooldown = 0;
    var clock = 0;
    var id = 0;
    var accum = 0;
    var last = 0;
    var over = 0;
    var seed = 16026;
    var touching = 0;
    var serial = 0;
    var guideVisible = true;
    var pull = {
      dx: 0,
      dy: 0,
      vx: 0,
      vy: 0
    };
    var resistance = 0.5;
    var landingFeedback = new LandingFeedback();
    var bubbleAudio = new BubbleAudio();
    var motionPreference = matchMedia("(prefers-reduced-motion: reduce)");
    var contactTimes = /* @__PURE__ */new Map();
    var pendingSound = [];
    var lastMergeSound = -Infinity;
    var mergeChain = 0;
    var mode = "attract";
    var attract = {
      elapsed: 0,
      tick: 0,
      lastShot: -1,
      cycle: 0,
      fade: 0,
      fadeTime: 0
    };
    var attractBoard = null;
    var paperFiber = null;
    var paperPattern = null;
    var fiberImage = new Image();
    fiberImage.src = "./assets/paper-fiber.svg";
    var materialReady = fiberImage.decode().then(() => {
      paperFiber = document.createElement("canvas");
      paperFiber.width = 128;
      paperFiber.height = 128;
      paperFiber.getContext("2d").drawImage(fiberImage, 0, 0);
      paperPattern = ctx.createPattern(paperFiber, "repeat");
    }).catch(() => {});
    var perf = {
      frames: 0,
      totalMS: 0,
      maxMS: 0,
      steps: 0
    };
    var events = [];
    var random = () => {
      seed = Math.imul(seed, 1664525) + 1013904223 >>> 0;
      return seed / 4294967296;
    };
    var clamp = (v, a, b) => Math.min(b, Math.max(a, v));
    var color = v => palette[Math.min(palette.length - 1, Math.round(Math.log2(v)))];
    var radius = v => Math.min(77, 13 * Math.pow(1.17, Math.log2(v)));
    var log = (type, data = {}) => {
      events.push({
        type,
        t: +clock.toFixed(3),
        ...data
      });
      if (events.length > 180) events.shift();
    };
    function area(ps) {
      let a = 0;
      for (let i = 0; i < N; i++) {
        const p = ps[i],
          q = ps[(i + 1) % N];
        a += p.x * q.y - q.x * p.y;
      }
      return a / 2;
    }
    function bounds(b) {
      let x = 0,
        y = 0,
        minX = 1e9,
        minY = 1e9,
        maxX = -1e9,
        maxY = -1e9;
      for (const p of b.p) {
        x += p.x;
        y += p.y;
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x);
        minY = Math.min(minY, p.y);
        maxY = Math.max(maxY, p.y);
      }
      b.x = x / N;
      b.y = y / N;
      b.box = {
        minX,
        minY,
        maxX,
        maxY
      };
    }
    function makeBody(value, x, y, vx = 0, vy = 0) {
      const r = radius(value),
        p = [],
        phase2 = id * 2.399963 + Math.log2(value) * 0.37,
        shapePhase = phase2 * 0.71 + 0.8;
      for (let i = 0; i < N; i++) {
        const a = i / N * TAU,
          rr = r * (1 + (0.135 + 0.012 * Math.sin(phase2)) * Math.cos(2 * a + phase2) + 0.095 * Math.sin(3 * a + shapePhase));
        p.push({
          x: Math.cos(a) * rr,
          y: Math.sin(a) * rr
        });
      }
      const mx = p.reduce((v, q) => v + q.x / N, 0),
        my = p.reduce((v, q) => v + q.y / N, 0);
      for (const q of p) {
        q.x -= mx;
        q.y -= my;
      }
      const targetArea = N * 0.5 * r * r * Math.sin(TAU / N),
        scale = Math.sqrt(targetArea / area(p));
      for (const q of p) {
        q.rx = q.x * scale;
        q.ry = q.y * scale;
        q.x = x + q.rx;
        q.y = y + q.ry;
        q.ox = q.x - vx * DT;
        q.oy = q.y - vy * DT;
      }
      const b = {
        id: ++id,
        value,
        r,
        p,
        x,
        y,
        age: 0,
        flash: 0,
        overflow: 0,
        inv: 26 / r,
        rest: [],
        bend: [],
        angle: 0,
        restArea: targetArea,
        contactCount: 0
      };
      for (let i = 0; i < N; i++) {
        b.rest.push(Math.hypot(p[i].x - p[(i + 1) % N].x, p[i].y - p[(i + 1) % N].y));
        b.bend.push(Math.hypot(p[i].x - p[(i + 2) % N].x, p[i].y - p[(i + 2) % N].y));
      }
      b.baseRest = b.rest.slice();
      b.baseBend = b.bend.slice();
      b.target = targetArea;
      if (vx || vy) {
        const angle = Math.atan2(vy, vx),
          ca = Math.cos(angle),
          sa = Math.sin(angle);
        for (const q of p) {
          const dx = q.x - x,
            dy = q.y - y,
            along = (dx * ca + dy * sa) * 1.18,
            across = (-dx * sa + dy * ca) / 1.18;
          q.x = x + along * ca - across * sa;
          q.y = y + along * sa + across * ca;
          q.ox = q.x - vx * DT;
          q.oy = q.y - vy * DT;
        }
      }
      walls(b);
      bounds(b);
      return b;
    }
    function nextValue() {
      return [1, 2, 4, 8, 16, 32][Math.floor(random() * 6)];
    }
    function reset() {
      bubbleAudio.stop();
      landingFeedback.reset();
      contactTimes.clear();
      pendingSound = [];
      lastMergeSound = -Infinity;
      mergeChain = 0;
      bodies = [];
      queue = [8, 2, 4, 16].map((v, i) => ({
        value: v,
        x: slots[i],
        target: slots[i]
      }));
      sparks = [];
      score = shots = merges = clock = cooldown = over = 0;
      aim = null;
      pull = {
        dx: 0,
        dy: 0,
        vx: 0,
        vy: 0
      };
      phase = "playing";
      id = 0;
      seed = 16026;
      accum = 0;
      touching = 0;
      events = [];
      serial++;
      perf = {
        frames: 0,
        totalMS: 0,
        maxMS: 0,
        steps: 0
      };
      guideVisible = true;
      $("#score").textContent = "0";
      $("#result").hidden = true;
      $("#result").inert = false;
      $("#result").classList.remove("settling");
      $("#guide").hidden = false;
      $("#notice").textContent = "";
      $("#launcher").disabled = false;
      log("restart");
    }
    function convexHull(points) {
      const sorted = points.slice().sort((a, b) => a.x - b.x || a.y - b.y),
        cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      const lo = [],
        hi = [];
      for (const p of sorted) {
        while (lo.length > 1 && cross(lo.at(-2), lo.at(-1), p) <= 0) lo.pop();
        lo.push(p);
      }
      for (const p of sorted.reverse()) {
        while (hi.length > 1 && cross(hi.at(-2), hi.at(-1), p) <= 0) hi.pop();
        hi.push(p);
      }
      return lo.slice(0, -1).concat(hi.slice(0, -1));
    }
    function polygonArea(ps) {
      let a = 0;
      for (let i = 0; i < ps.length; i++) {
        const p = ps[i],
          q = ps[(i + 1) % ps.length];
        a += p.x * q.y - q.x * p.y;
      }
      return a / 2;
    }
    function orderContour(b) {
      const first = b.p[0],
        cx = b.p.reduce((n, p) => n + p.x / N, 0),
        cy = b.p.reduce((n, p) => n + p.y / N, 0),
        sorted = b.p.slice().sort((a, c) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(c.y - cy, c.x - cx) || Math.hypot(a.x - cx, a.y - cy) - Math.hypot(c.x - cx, c.y - cy)),
        start = sorted.indexOf(first),
        ordered = sorted.slice(start).concat(sorted.slice(0, start));
      if (ordered.some((p, i) => p !== b.p[i])) {
        b.p.splice(0, N, ...ordered);
        b.reorders = (b.reorders || 0) + 1;
      }
    }
    function roundNecks(b) {
      const cr = b.releaseShape ? Math.max(b.r, Math.sqrt(b.target / Math.PI)) : b.r,
        hull = convexHull(b.p),
        outer = new Set(hull),
        cx = b.p.reduce((n, p) => n + p.x / N, 0),
        cy = b.p.reduce((n, p) => n + p.y / N, 0);
      for (const p of b.p) {
        if (!outer.has(p)) {
          let best = Infinity,
            dx2 = 0,
            dy2 = 0;
          for (let i = 0; i < hull.length; i++) {
            const a = hull[i],
              c = hull[(i + 1) % hull.length],
              ex = c.x - a.x,
              ey = c.y - a.y,
              t = clamp(((p.x - a.x) * ex + (p.y - a.y) * ey) / (ex * ex + ey * ey || 1), 0, 1),
              xx = a.x + t * ex - p.x,
              yy = a.y + t * ey - p.y,
              d2 = xx * xx + yy * yy;
            if (d2 < best) {
              best = d2;
              dx2 = xx;
              dy2 = yy;
            }
          }
          const depth = Math.sqrt(best),
            limit2 = cr * (0.035 + (b.releaseShape ? 0.16 * Math.exp(-b.age / 0.16) : 0));
          if (depth > limit2) {
            const f = (depth - limit2) / depth * 0.85;
            p.x += dx2 * f;
            p.y += dy2 * f;
          }
        }
        const dx = p.x - cx,
          dy = p.y - cy,
          d = Math.hypot(dx, dy),
          limit = cr * (1.85 + (b.releaseShape ? 0.6 * Math.exp(-b.age / 0.12) : 0));
        if (d > limit) {
          p.x -= dx * (d - limit) / d * 0.7;
          p.y -= dy * (d - limit) / d * 0.7;
        }
      }
    }
    function adhere(a, b) {
      if (a.age < 0.2 || b.age < 0.2 || a.box.maxX + 4 < b.box.minX || b.box.maxX + 4 < a.box.minX || a.box.maxY + 4 < b.box.minY || b.box.maxY + 4 < a.box.minY) return;
      let best = 20,
        pair = null;
      for (const p2 of a.p) for (const q2 of b.p) {
        const dx2 = q2.x - p2.x,
          dy2 = q2.y - p2.y,
          d = dx2 * dx2 + dy2 * dy2;
        if (d < best) {
          best = d;
          pair = [p2, q2, dx2, dy2];
        }
      }
      if (!pair || best < 0.5) return;
      const [p, q, dx, dy] = pair;
      if (Math.hypot(p.x - p.ox - (q.x - q.ox), p.y - p.oy - (q.y - q.oy)) > 1.7) return;
      const f = Math.min(0.09, 0.18 / Math.sqrt(best));
      p.x += dx * f;
      p.y += dy * f;
      q.x -= dx * f;
      q.y -= dy * f;
    }
    function contactViscosity(a, b) {
      const av = a.p.reduce((v, p) => [v[0] + (p.x - p.ox) / N, v[1] + (p.y - p.oy) / N], [0, 0]),
        bv = b.p.reduce((v, p) => [v[0] + (p.x - p.ox) / N, v[1] + (p.y - p.oy) / N], [0, 0]);
      for (const [body, target] of [[a, bv], [b, av]]) for (const p of body.p) {
        p.ox = p.x - ((p.x - p.ox) * 0.93 + target[0] * 0.07);
        p.oy = p.y - ((p.y - p.oy) * 0.93 + target[1] * 0.07);
      }
    }
    function dismissGuide() {
      guideVisible = false;
      $("#guide").hidden = true;
    }
    var printCache = /* @__PURE__ */new Map();
    function drawPrint(text, x, y, size, color2) {
      const key2 = text + "|" + size + "|" + color2;
      let c = printCache.get(key2);
      if (!c) {
        const scale = 3,
          measure = document.createElement("canvas").getContext("2d");
        measure.font = size + "px Elite";
        c = document.createElement("canvas");
        c.width = Math.ceil((measure.measureText(text).width + 9) * scale);
        c.height = Math.ceil(size * 1.6 * scale);
        const g = c.getContext("2d");
        g.scale(scale, scale);
        g.font = size + "px Elite";
        g.textBaseline = "middle";
        g.fillStyle = color2;
        let cursor = 4,
          seed2 = 69;
        for (let i = 0; i < text.length; i++) {
          const ch = text[i];
          g.save();
          g.translate(cursor, size * 0.8 + (i % 3 - 1) * 0.23);
          g.rotate((i % 3 - 1) * 6e-3);
          g.fillText(ch, 0, 0);
          g.restore();
          cursor += g.measureText(ch).width;
          seed2 = seed2 * 31 + ch.charCodeAt(0) >>> 0;
        }
        g.globalCompositeOperation = "destination-out";
        for (let i = 0; i < cursor * size * 0.2; i++) {
          seed2 = Math.imul(seed2, 1664525) + 1013904223 >>> 0;
          const xx = seed2 / 4294967296 * cursor;
          seed2 = Math.imul(seed2, 1664525) + 1013904223 >>> 0;
          const yy = seed2 / 4294967296 * size * 1.5;
          g.beginPath();
          g.ellipse(xx, yy, 0.25 + i % 4 * 0.11, 0.18 + i % 3 * 0.13, 0, 0, TAU);
          g.fill();
        }
        if (printCache.size > 250) printCache.clear();
        printCache.set(key2, c);
      }
      ctx.drawImage(c, x - c.width / 6, y - c.height / 6, c.width / 3, c.height / 3);
    }
    function sketch(points, {
      seed: seed2 = 1,
      width = 1,
      color: color2 = ink,
      dashed = false
    } = {}) {
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = color2;
      let n = seed2;
      const rand = () => {
        n = Math.imul(n, 1664525) + 1013904223 >>> 0;
        return n / 4294967296;
      };
      let index = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const a = points[i],
          b = points[i + 1],
          distance = Math.hypot(b[0] - a[0], b[1] - a[1]),
          steps = Math.max(1, Math.ceil(distance / 6));
        let px = a[0],
          py = a[1];
        for (let j = 1; j <= steps; j++) {
          const t = j / steps,
            nx = a[0] + (b[0] - a[0]) * t + (rand() - 0.5) * 0.55,
            ny = a[1] + (b[1] - a[1]) * t + (rand() - 0.5) * 1.25;
          if (!dashed || index % 3 === 0) {
            ctx.lineWidth = width * (0.68 + rand() * 0.48);
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.quadraticCurveTo((px + nx) / 2 + (rand() - 0.5) * 0.5, (py + ny) / 2 + (rand() - 0.5) * 0.7, nx, ny);
            ctx.stroke();
          }
          px = nx;
          py = ny;
          index++;
        }
      }
      ctx.restore();
    }
    function edgeConstraint(p, q, rest, k) {
      let dx = q.x - p.x,
        dy = q.y - p.y,
        d = Math.hypot(dx, dy) || 1e-3,
        f = (d - rest) / d * k * 0.5;
      dx *= f;
      dy *= f;
      p.x += dx;
      p.y += dy;
      q.x -= dx;
      q.y -= dy;
    }
    function roundCurvature(b) {
      const moves = b.p.map((p, i) => {
        const a = b.p[(i + N - 1) % N],
          c = b.p[(i + 1) % N],
          ux = p.x - a.x,
          uy = p.y - a.y,
          vx = c.x - p.x,
          vy = c.y - p.y,
          turn = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy),
          f = 0.035 + (turn > 0.43 ? Math.min(0.25, (turn - 0.43) * 0.23) : turn < -0.3 ? 0.04 : 0);
        return {
          x: ((a.x + c.x) / 2 - p.x) * f,
          y: ((a.y + c.y) / 2 - p.y) * f
        };
      });
      const mean = moves.reduce((v, m) => ({
        x: v.x + m.x / N,
        y: v.y + m.y / N
      }), {
        x: 0,
        y: 0
      });
      for (let i = 0; i < N; i++) {
        const p = b.p[i],
          dx = moves[i].x - mean.x,
          dy = moves[i].y - mean.y;
        p.x += dx;
        p.y += dy;
        if (b.releaseShape) {
          p.ox += dx * 0.55;
          p.oy += dy * 0.55;
        }
      }
    }
    function organicMemory(b) {
      const cx = b.p.reduce((v, p) => v + p.x / N, 0),
        cy = b.p.reduce((v, p) => v + p.y / N, 0);
      let dot = 0,
        cross = 0;
      for (const p of b.p) {
        const x = p.x - cx,
          y = p.y - cy;
        dot += p.rx * x + p.ry * y;
        cross += p.rx * y - p.ry * x;
      }
      const angle = Math.atan2(cross, dot),
        ca = Math.cos(angle),
        sa = Math.sin(angle),
        scale = Math.sqrt(b.target / b.restArea),
        release = b.releaseShape ? clamp(b.age / 0.65, 0, 1) ** 2 : 1,
        k = (b.contactCount > 0.5 ? 6e-3 : 0.028) * release;
      for (const p of b.p) {
        const tx = cx + (p.rx * ca - p.ry * sa) * scale,
          ty = cy + (p.rx * sa + p.ry * ca) * scale;
        p.x += (tx - p.x) * k;
        p.y += (ty - p.y) * k;
      }
    }
    function shape(b) {
      const cx = b.p.reduce((v, p2) => v + p2.x / N, 0),
        cy = b.p.reduce((v, p2) => v + p2.y / N, 0);
      orderContour(b);
      const p = b.p;
      for (let i = 0; i < N; i++) {
        edgeConstraint(p[i], p[(i + 1) % N], b.rest[i], 0.45);
        edgeConstraint(p[i], p[(i + 2) % N], b.bend[i], 0.035);
      }
      roundNecks(b);
      roundCurvature(b);
      organicMemory(b);
      let a = area(p),
        sum = 0;
      const g = [];
      for (let i = 0; i < N; i++) {
        const a2 = p[(i + N - 1) % N],
          c = p[(i + 1) % N],
          gx = (c.y - a2.y) / 2,
          gy = (a2.x - c.x) / 2;
        g.push([gx, gy]);
        sum += gx * gx + gy * gy;
      }
      const pressure = clamp((b.target - a) / (sum || 1), -0.45, 0.45) * 0.94;
      for (let i = 0; i < N; i++) {
        p[i].x += g[i][0] * pressure;
        p[i].y += g[i][1] * pressure;
      }
      const mx = cx - p.reduce((v, q) => v + q.x / N, 0),
        my = cy - p.reduce((v, q) => v + q.y / N, 0);
      for (const q of p) {
        q.x += mx;
        q.y += my;
      }
    }
    function walls(b, rebound = false) {
      for (const p of b.p) {
        if (rebound) {
          const vx = p.x - p.ox,
            vy = p.y - p.oy;
          if (p.x < 38 && vx < 0) p.ox = 38 + vx * 0.1;
          if (p.x > 352 && vx > 0) p.ox = 352 + vx * 0.1;
          if (p.y < 96 && vy < 0) p.oy = 96 + vy * 0.1;
          if (p.y > 483 && vy > 0) p.oy = 483 + vy * 0.015;
        }
        p.x = clamp(p.x, 38, 352);
        p.y = clamp(p.y, 96, 483);
        if (p.y > 452) {
          const s = (p.y - 452) * 0.72;
          p.x = clamp(p.x, 38 + s, 352 - s);
        }
      }
    }
    function inside(x, y, ps) {
      let c = false;
      for (let i = 0, j = N - 1; i < N; j = i++) {
        const p = ps[i],
          q = ps[j];
        if (p.y > y !== q.y > y && x < (q.x - p.x) * (y - p.y) / (q.y - p.y) + p.x) c = !c;
      }
      return c;
    }
    function contacts(a, b) {
      const ah = convexHull(a.p),
        bh = convexHull(b.p);
      let depth = Infinity,
        nx = 0,
        ny = 0,
        aMax = 0,
        bMin = 0;
      for (const h of [ah, bh]) for (let i = 0; i < h.length; i++) {
        const p = h[i],
          q = h[(i + 1) % h.length],
          ex = q.x - p.x,
          ey = q.y - p.y,
          len = Math.hypot(ex, ey) || 1;
        let ax = -ey / len,
          ay = ex / len;
        if (ax * (b.x - a.x) + ay * (b.y - a.y) < 0) {
          ax = -ax;
          ay = -ay;
        }
        let amin = Infinity,
          amax = -Infinity,
          bmin = Infinity,
          bmax = -Infinity;
        for (const p2 of ah) {
          const d = p2.x * ax + p2.y * ay;
          amin = Math.min(amin, d);
          amax = Math.max(amax, d);
        }
        for (const p2 of bh) {
          const d = p2.x * ax + p2.y * ay;
          bmin = Math.min(bmin, d);
          bmax = Math.max(bmax, d);
        }
        if (amax <= bmin || bmax <= amin) return false;
        const overlap = amax - bmin;
        if (overlap < depth) {
          depth = overlap;
          nx = ax;
          ny = ay;
          aMax = amax;
          bMin = bmin;
        }
      }
      if (!Number.isFinite(depth)) return false;
      const wa = a.inv / (a.inv + b.inv),
        wb = 1 - wa;
      const limitA = aMax - depth * wa,
        limitB = bMin + depth * wb;
      for (const p of a.p) {
        p.x -= nx * depth * wa * 0.38;
        p.y -= ny * depth * wa * 0.38;
        const excess = p.x * nx + p.y * ny - limitA;
        if (excess > 0) {
          p.x -= nx * excess * 0.94;
          p.y -= ny * excess * 0.94;
        }
      }
      for (const p of b.p) {
        p.x += nx * depth * wb * 0.38;
        p.y += ny * depth * wb * 0.38;
        const excess = limitB - (p.x * nx + p.y * ny);
        if (excess > 0) {
          p.x += nx * excess * 0.94;
          p.y += ny * excess * 0.94;
        }
      }
      return true;
    }
    function merge(a, b) {
      const value = a.value * 2,
        x = (a.x + b.x) / 2,
        y = (a.y + b.y) / 2;
      let vx = 0,
        vy = 0;
      for (const p of [...a.p, ...b.p]) {
        vx += (p.x - p.ox) / DT;
        vy += (p.y - p.oy) / DT;
      }
      const c = makeBody(value, x, y, clamp(vx / (N * 2), -180, 180), clamp(vy / (N * 2), -100, 180));
      c.flash = 0.36;
      c.age = 0.1;
      bodies = bodies.filter(v => v !== a && v !== b);
      bodies.push(c);
      score += value;
      merges++;
      $("#score").textContent = score;
      for (let i = 0; i < 8; i++) sparks.push({
        x,
        y,
        vx: (random() - 0.5) * 150,
        vy: (random() - 0.7) * 150,
        life: 0.4,
        max: 0.4,
        color: color(value)
      });
      sparks.push({
        x,
        y: y - radius(value) - 5,
        text: "+" + value,
        life: 0.9,
        max: 0.9
      });
      log("merge", {
        from: a.value,
        to: value,
        score
      });
      mergeFeedback(a, b, c);
    }
    function simulate() {
      clock += DT;
      cooldown = Math.max(0, cooldown - DT);
      for (const q of queue) q.x += (q.target - q.x) * 0.17;
      for (const b of bodies) {
        if (b.releaseShape) {
          const t = clamp((b.age + DT) / 0.65, 0, 1),
            ease = t * t * (3 - 2 * t),
            a = clamp((b.age + DT) / 0.55, 0, 1),
            areaEase = a * a * (3 - 2 * a);
          b.target = b.releaseArea + (b.finalTarget - b.releaseArea) * areaEase;
          for (let i = 0; i < N; i++) {
            b.rest[i] = b.releaseRest[i] + (b.baseRest[i] - b.releaseRest[i]) * ease;
            b.bend[i] = b.releaseBend[i] + (b.baseBend[i] - b.releaseBend[i]) * ease;
          }
          if (t === 1) b.releaseShape = false;
        }
        if (b.underLoad && b.age > 0.5) {
          b.baseRest ??= b.rest.slice();
          b.baseBend ??= b.bend.slice();
          for (let i = 0; i < N; i++) {
            const p = b.p[i],
              q = b.p[(i + 1) % N],
              r = b.p[(i + 2) % N];
            b.rest[i] = clamp(b.rest[i] + (Math.hypot(p.x - q.x, p.y - q.y) - b.rest[i]) * 6e-3, b.baseRest[i] * 0.68, b.baseRest[i] * 1.45);
            b.bend[i] = clamp(b.bend[i] + (Math.hypot(p.x - r.x, p.y - r.y) - b.bend[i]) * 4e-3, b.baseBend[i] * 0.7, b.baseBend[i] * 1.45);
          }
        }
        b.age += DT;
        b.flash = Math.max(0, b.flash - DT);
        const mean = b.p.reduce((v, p) => [v[0] + (p.x - p.ox) / N, v[1] + (p.y - p.oy) / N], [0, 0]);
        b._incomingVX = mean[0] / DT;
        b._incomingVY = mean[1] / DT;
        for (const p of b.p) {
          let vx = clamp(mean[0] * Math.pow(1 - resistance / 100, 120 * DT) + (p.x - p.ox - mean[0]) * 0.91, -5, 5),
            vy = clamp(mean[1] * Math.pow(1 - resistance / 100, 120 * DT) + (p.y - p.oy - mean[1]) * 0.91, -5, 5);
          p.ox = p.x;
          p.oy = p.y;
          p.x += vx;
          p.y += vy + 650 * DT * DT;
        }
        const damping = Math.pow(1 - resistance / 100, 120 * DT),
          tx = b.x + clamp(mean[0] * damping, -5, 5),
          ty = b.y + clamp(mean[1] * damping, -5, 5) + 650 * DT * DT,
          fixX = tx - b.p.reduce((v, p) => v + p.x / N, 0),
          fixY = ty - b.p.reduce((v, p) => v + p.y / N, 0);
        for (const p of b.p) {
          p.x += fixX;
          p.y += fixY;
        }
        wallFeedback(b);
        walls(b, true);
        bounds(b);
      }
      for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) adhere(bodies[i], bodies[j]);
      const pairs = /* @__PURE__ */new Map();
      for (let it = 0; it < 12; it++) {
        for (const b of bodies) {
          shape(b);
          walls(b);
          bounds(b);
        }
        for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
          const a = bodies[i],
            b = bodies[j];
          if (a.box.maxX < b.box.minX || b.box.maxX < a.box.minX || a.box.maxY < b.box.minY || b.box.maxY < a.box.minY) continue;
          const hit = contacts(a, b);
          bounds(a);
          bounds(b);
          if (hit) pairs.set(a.id + ":" + b.id, [a, b]);
        }
        for (const b of bodies) {
          walls(b);
          orderContour(b);
        }
        if (it >= 5 && bodies.every(b => area(b.p) >= b.target * 0.93)) break;
      }
      collisionFeedback(pairs);
      touching = pairs.size;
      for (const b of bodies) {
        b.underLoad = b.box.maxY > 481;
        b.contactCount = 0;
      }
      for (const [a, b] of pairs.values()) {
        a.underLoad = b.underLoad = true;
        a.contactCount++;
        b.contactCount++;
        contactViscosity(a, b);
      }
      const used = /* @__PURE__ */new Set();
      for (const [a, b] of pairs.values()) if (a.value === b.value && !used.has(a.id) && !used.has(b.id)) {
        used.add(a.id);
        used.add(b.id);
        merge(a, b);
      }
      for (const b of bodies) {
        bounds(b);
        if (!Number.isFinite(b.x) || Math.abs(b.x) > 1e4) {
          reset();
          log("stability-reset");
          return;
        }
        b.angle = Math.atan2(b.p[0].y - b.y, b.p[0].x - b.x);
        if (b.age > 4 && b.box.minY < 193 && b.y < 242) b.overflow += DT;else b.overflow = Math.max(0, b.overflow - DT * 2);
      }
      over = Math.max(0, ...bodies.map(b => b.overflow));
      if (over > 2.6 || bodies.length >= 65) finish();
      for (const s of sparks) {
        s.life -= DT;
        if (!s.text) {
          s.x += s.vx * DT;
          s.y += s.vy * DT;
          s.vy += 180 * DT;
        } else s.y -= 18 * DT;
      }
      sparks = sparks.filter(s => s.life > 0);
      perf.steps++;
    }
    function pulse(body, nx, ny, strength) {
      if (mode !== "play" || motionPreference.matches) return;
      body._pulse = {
        time: clock,
        nx,
        ny,
        strength
      };
    }
    function queueSound(kind, x, intensity, chain = 0, detail = {}) {
      if (!document.hidden) pendingSound.push({
        kind,
        x,
        intensity,
        chain,
        mode,
        gameTime: clock,
        ...detail
      });
    }
    function collisionFeedback(pairs) {
      for (const [key2, [a, b]] of pairs) {
        const lastHit = contactTimes.get(key2) ?? -Infinity;
        contactTimes.set(key2, clock);
        if (clock - lastHit < 0.12) continue;
        const dx = b.x - a.x,
          dy = b.y - a.y,
          d = Math.hypot(dx, dy) || 1,
          nx = dx / d,
          ny = dy / d,
          speed = ((a._incomingVX || 0) - (b._incomingVX || 0)) * nx + ((a._incomingVY || 0) - (b._incomingVY || 0)) * ny;
        if (speed < 55) continue;
        const strength = clamp(speed / 430, 0.15, 1);
        pulse(a, nx, ny, 0.03 * strength);
        pulse(b, nx, ny, 0.03 * strength);
        if (a.value !== b.value) {
          const landing = landingFeedback.ballContact(a, b, {
            nx,
            ny,
            speed,
            time: clock
          });
          if (landing) queueSound("land", (a.x + b.x) / 2, strength, 0, landing);
        }
      }
      for (const [key2, time] of contactTimes) if (clock - time > 1) contactTimes.delete(key2);
    }
    function wallFeedback(b) {
      if (clock - (b._wallAt ?? -Infinity) < 0.22) return;
      let nx = 0,
        ny = 0;
      for (const p of b.p) {
        if (p.y > 483) {
          ny = 1;
          break;
        }
        if (p.x < 38) nx = -1;else if (p.x > 352) nx = 1;else if (p.y > 452) {
          const edge = (p.y - 452) * 0.72;
          if (p.x < 38 + edge) {
            nx = -0.8;
            ny = 0.6;
          } else if (p.x > 352 - edge) {
            nx = 0.8;
            ny = 0.6;
          }
        }
      }
      const speed = (b._incomingVX || 0) * nx + (b._incomingVY || 0) * ny;
      if (speed < 80) return;
      b._wallAt = clock;
      const strength = clamp(speed / 550, 0.12, 0.65);
      pulse(b, nx, ny, 0.022 * strength);
      const landing = landingFeedback.floorContact(b, {
        normalY: ny,
        speed,
        time: clock
      });
      if (landing) queueSound("land", b.x, strength * 0.7, 0, landing);
    }
    function mergeFeedback(a, b, c) {
      mergeChain = clock - lastMergeSound < 1.1 ? Math.min(mergeChain + 1, 3) : 0;
      lastMergeSound = clock;
      const dx = b.x - a.x,
        dy = b.y - a.y,
        d = Math.hypot(dx, dy) || 1;
      pulse(c, dx / d, dy / d, 0.038);
      queueSound(mergeChain ? "chain" : "merge", c.x, 0.68 + Math.min(Math.log2(c.value), 9) * 0.025, mergeChain, landingFeedback.merge(a, b, c, clock));
    }
    function flushFeedback() {
      if (!pendingSound.length) return;
      const merges2 = pendingSound.filter(e => e.kind === "merge" || e.kind === "chain");
      const selected = merges2.length ? merges2 : [pendingSound.reduce((a, b) => a.intensity > b.intensity ? a : b)];
      for (const event of selected) {
        const played = bubbleAudio.play(event);
        landingFeedback.dispatched(event, played);
      }
      pendingSound = [];
    }
    function softRenderPoints(b) {
      const pulse2 = b._pulse;
      if (!pulse2 || motionPreference.matches) return b.p;
      const age = clock - pulse2.time;
      if (age < 0 || age > 0.24) return b.p;
      const w = Math.sin(age / 0.24 * Math.PI * 2) * Math.exp(-age * 10) * pulse2.strength,
        along = 1 - w,
        across = 1 / along,
        nx = pulse2.nx,
        ny = pulse2.ny;
      return b.p.map(p => {
        const dx = p.x - b.x,
          dy = p.y - b.y,
          u = (dx * nx + dy * ny) * along,
          v = (-dx * ny + dy * nx) * across,
          y = clamp(b.y + u * ny + v * nx, 96, 483),
          edge = y > 452 ? (y - 452) * 0.72 : 0;
        return {
          x: clamp(b.x + u * nx - v * ny, 38 + edge, 352 - edge),
          y
        };
      });
    }
    function finish() {
      if (phase === "over") return;
      phase = "over";
      aim = null;
      if (mode === "attract") {
        dismissGuide();
        return;
      }
      pendingSound = [];
      bubbleAudio.play({
        kind: "end",
        x: 195,
        intensity: 0.7,
        gameTime: clock
      });
      const result = $("#result"),
        animate = !matchMedia("(prefers-reduced-motion: reduce)").matches;
      result.inert = animate;
      result.classList.toggle("settling", animate);
      $("#final-score").textContent = score;
      result.hidden = false;
      dismissGuide();
      $("#launcher").disabled = true;
      log("overflow", {
        score,
        shots,
        bodies: bodies.length
      });
    }
    for (const event of ["animationend", "animationcancel"]) $("#result").addEventListener(event, e => {
      if (e.animationName === "sticker-press") {
        $("#result").inert = false;
        $("#result").classList.remove("settling");
      }
    });
    function blobPath(points) {
      const n = points.length,
        first = points[0],
        before = points[n - 1],
        next = points[1];
      ctx.beginPath();
      ctx.moveTo((before.x + 4 * first.x + next.x) / 6, (before.y + 4 * first.y + next.y) / 6);
      for (let i = 0; i < n; i++) {
        const p = points[i],
          q = points[(i + 1) % n],
          r = points[(i + 2) % n];
        ctx.bezierCurveTo((2 * p.x + q.x) / 3, (2 * p.y + q.y) / 3, (p.x + 2 * q.x) / 3, (p.y + 2 * q.y) / 3, (p.x + 4 * q.x + r.x) / 6, (p.y + 4 * q.y + r.y) / 6);
      }
      ctx.closePath();
    }
    function fillBlob(points, value, selected = false, flash = 0, rotation = 0, x = null, y = null) {
      const alpha = ctx.globalAlpha,
        minX = Math.min(...points.map(p => p.x)),
        minY = Math.min(...points.map(p => p.y)),
        maxX = Math.max(...points.map(p => p.x)),
        maxY = Math.max(...points.map(p => p.y));
      ctx.save();
      blobPath(points);
      ctx.shadowColor = "rgba(28,35,54,.16)";
      ctx.shadowBlur = 2.4;
      ctx.shadowOffsetX = 0.55;
      ctx.shadowOffsetY = 1.35;
      ctx.fillStyle = "#f3e7c7";
      ctx.fill();
      ctx.strokeStyle = "#f3e7c7";
      ctx.lineWidth = 2.15;
      ctx.stroke();
      ctx.restore();
      blobPath(points);
      ctx.fillStyle = color(value);
      ctx.fill();
      if (paperPattern) {
        ctx.save();
        ctx.clip();
        ctx.translate(minX + value % 13, minY + value % 7);
        ctx.fillStyle = paperPattern;
        ctx.fillRect(-16, -16, maxX - minX + 32, maxY - minY + 32);
        ctx.restore();
      }
      if (flash > 0) {
        ctx.globalAlpha = alpha * flash / 0.36 * 0.54;
        ctx.fillStyle = paper;
        ctx.fill();
        ctx.globalAlpha = alpha;
      }
      ctx.save();
      ctx.clip();
      ctx.translate(-0.45, -0.65);
      ctx.strokeStyle = "rgba(255,251,224,.62)";
      ctx.lineWidth = 1.15;
      ctx.stroke();
      ctx.restore();
      blobPath(points);
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1.25;
      ctx.stroke();
      ctx.save();
      ctx.strokeStyle = "rgba(37,36,30,.26)";
      ctx.lineWidth = 0.45;
      ctx.translate(0.55, -0.35);
      ctx.setLineDash([8, 5, 2, 7]);
      ctx.stroke();
      ctx.restore();
      if (x === null) {
        x = points.reduce((s, p) => s + p.x, 0) / points.length;
        y = points.reduce((s, p) => s + p.y, 0) / points.length;
      }
      ctx.save();
      ctx.translate(x, y + 1);
      ctx.rotate(rotation * 0.45);
      drawPrint(String(value), 0, 0, value >= 1024 ? 20 : value >= 128 ? 21 : 18, ink);
      ctx.restore();
    }
    function queueShape(x, y, v, i) {
      const rx = i === 3 ? 30 : 18 + Math.log2(v) * 0.65,
        ry = i === 3 ? 17 : 16;
      return Array.from({
        length: 16
      }, (_, j) => {
        let a = j / 16 * TAU,
          w = 1 + 0.045 * Math.sin(j * 2.3 + i);
        return {
          x: x + Math.cos(a) * rx * w,
          y: y + Math.sin(a) * ry * w
        };
      });
    }
    function bowl() {
      ctx.beginPath();
      ctx.moveTo(35, 88);
      ctx.lineTo(123, 86.5);
      ctx.lineTo(229, 88.5);
      ctx.lineTo(356, 86);
      ctx.lineTo(357.5, 223);
      ctx.lineTo(354.5, 449);
      ctx.quadraticCurveTo(348, 468, 328, 487);
      ctx.lineTo(209, 489);
      ctx.lineTo(63, 487);
      ctx.quadraticCurveTo(45, 470, 34, 450);
      ctx.lineTo(32.8, 305);
      ctx.closePath();
    }
    var noiseCanvas;
    function paperNoise() {
      noiseCanvas = document.createElement("canvas");
      noiseCanvas.width = 390;
      noiseCanvas.height = 598;
      const c = noiseCanvas.getContext("2d");
      let n = 27;
      for (let i = 0; i < 11e3; i++) {
        n = Math.imul(n, 1664525) + 1013904223 >>> 0;
        const x = n % 390;
        n = Math.imul(n, 1664525) + 1013904223 >>> 0;
        const y = n % 598;
        c.fillStyle = i % 3 ? "rgba(100,73,27,.028)" : "rgba(255,255,255,.15)";
        c.fillRect(x, y, 1, i % 9 ? 1 : 2);
      }
    }
    paperNoise();
    function pullShape(dx = pull.dx, dy = pull.dy) {
      const length = Math.hypot(dx, dy),
        ux = length ? dx / length : 1,
        uy = length ? dy / length : 0;
      const points = Array.from({
        length: N
      }, (_, i) => {
        const a = i / N * TAU,
          w = 1 + 0.016 * Math.sin(a * 3 + 0.8) + 8e-3 * Math.sin(a * 5 + 0.5);
        return {
          x: Math.cos(a) * 30 * w,
          y: Math.sin(a) * 17 * w
        };
      });
      const originalArea = area(points),
        extent = Math.sqrt((30 * ux) ** 2 + (17 * uy) ** 2);
      for (const p of points) {
        const along = p.x * ux + p.y * uy,
          across = -p.x * uy + p.y * ux,
          t = clamp((along / extent + 1) / 2, 0, 1),
          weight = t * t * (3 - 2 * t),
          amount = Math.min(1, length / 42),
          neck = 1 - amount * 0.66 * Math.exp(-(((t - 0.46) / 0.18) ** 2)) + amount * 1.05 * Math.exp(-(((t - 0.82) / 0.18) ** 2));
        const nextAlong = along + length * weight,
          nextAcross = across * neck;
        p.x = nextAlong * ux - nextAcross * uy;
        p.y = nextAlong * uy + nextAcross * ux;
      }
      const scale = originalArea / area(points);
      for (const p of points) {
        const along = p.x * ux + p.y * uy,
          across = (-p.x * uy + p.y * ux) * scale;
        p.x = slots[3] + along * ux - across * uy;
        p.y = queueY + along * uy + across * ux;
      }
      return points;
    }
    function boundedPull(dx, dy) {
      const mag = Math.hypot(dx, dy),
        max = 64;
      let scale = mag > max ? max / mag : 1;
      for (let i = 0; i < 12; i++) {
        const points = pullShape(dx * scale, dy * scale);
        if (points.every(p => p.x >= 39 && p.x <= 351 && p.y >= 97 && p.y <= 482)) break;
        scale *= 0.82;
      }
      return {
        dx: dx * scale,
        dy: dy * scale
      };
    }
    function updatePull(dt) {
      const target = aim ? boundedPull(aim.dx, aim.dy) : {
        dx: 0,
        dy: 0
      };
      const step = Math.min(dt, 0.04),
        n = Math.max(1, Math.ceil(step / 8e-3));
      for (let i = 0; i < n; i++) {
        const h = step / n;
        pull.vx += ((target.dx - pull.dx) * 540 - pull.vx * 42) * h;
        pull.vy += ((target.dy - pull.dy) * 540 - pull.vy * 42) * h;
        pull.dx += pull.vx * h;
        pull.dy += pull.vy * h;
      }
      if (!aim && Math.hypot(pull.dx, pull.dy) < 0.06 && Math.hypot(pull.vx, pull.vy) < 0.8) pull = {
        dx: 0,
        dy: 0,
        vx: 0,
        vy: 0
      };
    }
    function pullCenter(points) {
      return points.reduce((c, p) => ({
        x: c.x + p.x / N,
        y: c.y + p.y / N
      }), {
        x: 0,
        y: 0
      });
    }
    function dragDemo() {
      const t = clock % 4.4,
        ease = x => {
          x = clamp(x, 0, 1);
          return x * x * (3 - 2 * x);
        };
      const amount = t < 0.45 ? 0 : t < 1.35 ? ease((t - 0.45) / 0.9) : t < 1.8 ? 1 : t < 2.65 ? 1 - ease((t - 1.8) / 0.85) : 0;
      const dx = 10 * amount,
        dy = 56 * amount,
        points = pullShape(dx, dy),
        c = pullCenter(points),
        shift = 0.38 * Math.min(1, Math.hypot(dx, dy) / 32);
      const box = {
        minX: Math.min(...points.map(p => p.x)),
        maxX: Math.max(...points.map(p => p.x)),
        minY: Math.min(...points.map(p => p.y)),
        maxY: Math.max(...points.map(p => p.y))
      };
      return {
        dx,
        dy,
        amount,
        opacity: 1 - 0.54 * amount,
        points,
        number: {
          x: c.x + dx * shift,
          y: c.y + dy * shift
        },
        label: {
          x: Math.min(298, box.maxX + 9),
          y: c.y + dy * shift - 9
        },
        box
      };
    }
    function resetAttract() {
      const cycle = attract.cycle + 1,
        carry = accum;
      reset();
      accum = carry;
      dismissGuide();
      if (!attractBoard) {
        const layout = [[128, 302, 439], [64, 304, 367], [32, 300, 307], [16, 296, 255], [64, 83, 443], [32, 151, 450], [16, 207, 452], [8, 251, 453], [8, 100, 388], [4, 147, 405], [2, 188, 417], [4, 228, 418]];
        bodies = layout.map(([value, x, y]) => {
          const b = makeBody(value, x, y);
          b.age = 5;
          return b;
        });
        for (let i = 0; i < 180; i++) simulate();
        attractBoard = structuredClone(bodies);
      }
      bodies = structuredClone(attractBoard);
      id = Math.max(...bodies.map(b => b.id));
      landingFeedback.reset();
      for (const b of bodies) b.overflow = 0;
      queue = [16, 8, 4, 16].map((value, i) => ({
        value,
        x: slots[i],
        target: slots[i]
      }));
      sparks = [];
      score = shots = merges = clock = cooldown = over = 0;
      events = [];
      pendingSound = [];
      contactTimes.clear();
      lastMergeSound = -Infinity;
      mergeChain = 0;
      phase = "playing";
      attract = {
        elapsed: 0,
        tick: 0,
        lastShot: -1,
        cycle,
        fade: 0,
        fadeTime: 0
      };
      $("#launcher").disabled = true;
      canvas.tabIndex = -1;
      canvas.setAttribute("aria-label", "Slime gameplay preview");
    }
    function updateAttract(dt) {
      if (mode !== "attract") return;
      if (attract.fade) {
        attract.fadeTime += dt;
        if (attract.fade === 1 && attract.fadeTime >= 0.24) {
          const cycle = attract.cycle;
          resetAttract();
          attract.cycle = cycle + 1;
          attract.fade = 2;
          attract.fadeTime = 0;
        } else if (attract.fade === 2 && attract.fadeTime >= 0.3) {
          attract.fade = 0;
          attract.fadeTime = 0;
        }
        return false;
      }
      const period = 240,
        tick = attract.tick++,
        shot = Math.floor(tick / period),
        part = tick % period,
        directions = [[10, 150], [-25, 100], [-90, 115], [-150, 80]];
      attract.elapsed = attract.tick * DT;
      if (phase === "over" || tick >= period * 4 + 180) {
        aim = null;
        attract.fade = 1;
        attract.fadeTime = 0;
        return false;
      }
      if (shot >= directions.length || shot === attract.lastShot) return;
      const d = directions[shot];
      if (part < 90) {
        const z = clamp(part * DT / 0.62, 0, 1),
          ease = z * z * (3 - 2 * z);
        aim = {
          dx: d[0] * ease,
          dy: d[1] * ease,
          moved: ease > 0.16,
          keyboard: true,
          autoplay: true
        };
      } else {
        if (!aim) aim = {
          dx: d[0],
          dy: d[1],
          moved: true,
          keyboard: true,
          autoplay: true
        };
        aim.dx = d[0];
        aim.dy = d[1];
        aim.moved = true;
        if (launch()) attract.lastShot = shot;
      }
    }
    function enterGame() {
      if (mode !== "attract") return;
      reset();
      mode = "play";
      attract = {
        elapsed: 0,
        tick: 0,
        lastShot: -1,
        cycle: 0,
        fade: 0,
        fadeTime: 0
      };
      canvas.tabIndex = 0;
      canvas.setAttribute("aria-label", "Stretch the rightmost color block. Release to launch in the direction you pull. Equal numbers merge.");
      render();
      document.body.dataset.mode = "play";
    }
    $("#enter").addEventListener("click", enterGame);
    function render() {
      ctx.clearRect(0, 0, 390, 598);
      ctx.save();
      ctx.translate(0.8, 1.5);
      bowl();
      ctx.fillStyle = "#e6d8b6";
      ctx.shadowColor = "rgba(19,32,62,.15)";
      ctx.shadowBlur = 3;
      ctx.shadowOffsetY = 1.2;
      ctx.fill();
      ctx.restore();
      bowl();
      ctx.fillStyle = paper;
      ctx.fill();
      ctx.strokeStyle = ink;
      ctx.lineWidth = 2.1;
      ctx.stroke();
      ctx.save();
      ctx.translate(1.9, 1.4);
      ctx.strokeStyle = "rgba(37,36,30,.65)";
      ctx.lineWidth = 0.85;
      ctx.setLineDash([22, 3, 12, 1]);
      bowl();
      ctx.stroke();
      ctx.restore();
      ctx.save();
      bowl();
      ctx.clip();
      ctx.drawImage(noiseCanvas, 0, 0);
      if (paperPattern) {
        ctx.save();
        ctx.globalAlpha = 0.65;
        ctx.fillStyle = paperPattern;
        ctx.fillRect(33, 87, 324, 402);
        ctx.restore();
      }
      if (mode === "play") {
        sketch([[57, 128], [66, 127.6], [77, 128.3]], {
          seed: 3,
          width: 1.3,
          color: ink
        });
        sketch([[72, 124], [77, 128.3], [72, 132]], {
          seed: 4,
          width: 1.2,
          color: ink
        });
        ctx.save();
        ctx.globalAlpha = over > 0 ? 0.8 : 0.42;
        sketch([[41, 193], [117, 194.1], [195, 192.6], [269, 193.9], [349, 193]], {
          seed: 57,
          width: 1.05,
          color: over > 0 ? "#d14546" : "#a89a75",
          dashed: true
        });
        ctx.restore();
      }
      const sceneAlpha = mode === "attract" ? attract.fade === 1 ? 1 - clamp(attract.fadeTime / 0.24, 0, 1) : attract.fade === 2 ? clamp(attract.fadeTime / 0.3, 0, 1) : 1 : 1;
      ctx.save();
      ctx.globalAlpha = sceneAlpha;
      for (const b of bodies) fillBlob(softRenderPoints(b), b.value, false, b.flash, b.angle, b.x, b.y);
      const demo = mode === "play" && guideVisible && !aim ? dragDemo() : null;
      if (demo) $("#guide").style.transform = `translate3d(${demo.label.x}px,${demo.label.y}px,0) rotate(-3deg)`;
      for (let i = 0; i < queue.length; i++) {
        const q = queue[i];
        const y = queueY + (cooldown > 0 ? Math.sin((0.28 - cooldown) / 0.28 * Math.PI) * 3 : 0);
        if (i === 3 && demo) {
          ctx.save();
          ctx.globalAlpha = demo.opacity;
          fillBlob(demo.points, q.value, false, 0, 0, demo.number.x, demo.number.y);
          ctx.restore();
        } else if (i === 3 && (aim || Math.hypot(pull.dx, pull.dy) > 0.05)) {
          const points = pullShape(),
            c = pullCenter(points);
          const shift = 0.38 * Math.min(1, Math.hypot(pull.dx, pull.dy) / 32);
          fillBlob(points, q.value, false, 0, 0, c.x + pull.dx * shift, c.y + pull.dy * shift);
        } else if (i === 3 && cooldown === 0) fillBlob(pullShape(0, 0), q.value, false, 0, 0, q.x, y);else fillBlob(queueShape(q.x, y, q.value, i), q.value, false, 0, 0, q.x, y);
      }
      ctx.restore();
      if (mode === "play") for (const s of sparks) {
        ctx.globalAlpha = clamp(s.life / s.max, 0, 1);
        ctx.fillStyle = ink;
        if (s.text) {
          drawPrint(s.text, s.x, s.y, 19, ink);
        } else {
          ctx.fillStyle = s.color;
          ctx.beginPath();
          ctx.arc(s.x, s.y, 2.5, 0, TAU);
          ctx.fill();
          ctx.strokeStyle = ink;
          ctx.lineWidth = 0.5;
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      ctx.restore();
    }
    function point(e) {
      const r = canvas.getBoundingClientRect();
      return {
        x: (e.clientX - r.x) * 390 / r.width,
        y: (e.clientY - r.y) * 598 / r.height
      };
    }
    function cancel(reason = "cancel") {
      if (aim) {
        const active = aim;
        aim = null;
        log("cancel", {
          reason
        });
        try {
          if (active.target?.hasPointerCapture(active.id)) active.target.releasePointerCapture(active.id);
        } catch {}
      }
    }
    function down(e) {
      if (mode !== "play") return;
      if (phase !== "playing" || cooldown > 0 || aim || Math.hypot(pull.dx, pull.dy) > 1 || !e.isPrimary || e.button > 0) return;
      const p = point(e),
        demo = guideVisible ? dragDemo() : null,
        slotHit = Math.abs(p.x - slots[3]) <= 39 && Math.abs(p.y - queueY) <= 29,
        demoHit = demo && inside(p.x, p.y, demo.points);
      if (!slotHit && !demoHit) {
        if (guideVisible) dismissGuide();
        return;
      }
      e.preventDefault();
      canvas.focus({
        preventScroll: true
      });
      const inherit = !slotHit && demoHit ? {
        dx: demo.dx,
        dy: demo.dy
      } : null;
      if (inherit) pull = {
        ...inherit,
        vx: 0,
        vy: 0
      };
      aim = {
        id: e.pointerId,
        x: p.x - (inherit?.dx || 0),
        y: p.y - (inherit?.dy || 0),
        dx: inherit?.dx || 0,
        dy: inherit?.dy || 0,
        moved: false,
        keyboard: false,
        target: e.currentTarget,
        guideGrab: inherit ? {
          x: p.x,
          y: p.y,
          dx: inherit.dx,
          dy: inherit.dy
        } : null
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      dismissGuide();
      log("pull-start", {
        value: queue[3].value,
        fromDemo: !!inherit
      });
    }
    function outside(p) {
      return p.x < 35 || p.x > 357 || p.y < 89 || p.y > 488;
    }
    function move(e) {
      if (!aim || aim.id !== e.pointerId) return;
      const p = point(e);
      if (outside(p)) {
        cancel("out-of-bounds");
        return;
      }
      aim.dx = p.x - aim.x;
      aim.dy = p.y - aim.y;
      aim.moved = aim.guideGrab ? Math.hypot(p.x - aim.guideGrab.x, p.y - aim.guideGrab.y) >= 12 : Math.hypot(aim.dx, aim.dy) >= 12;
      e.preventDefault();
    }
    function launch() {
      if (!aim || !aim.moved || phase !== "playing" || cooldown > 0) return false;
      const {
          dx,
          dy
        } = aim.guideGrab ? {
          dx: aim.dx - aim.guideGrab.dx,
          dy: aim.dy - aim.guideGrab.dy
        } : aim,
        mag = Math.hypot(dx, dy),
        v = queue[3].value,
        points = pullShape(),
        c = pullCenter(points),
        speed = clamp(270 + mag * 1.5, 300, 560),
        vx = dx / mag * speed,
        vy = dy / mag * speed,
        b = makeBody(v, c.x, c.y, vx, vy);
      for (let i = 0; i < N; i++) {
        const p = b.p[i],
          q = points[i];
        p.x = q.x;
        p.y = q.y;
        p.ox = q.x - vx * DT;
        p.oy = q.y - vy * DT;
      }
      bounds(b);
      b.releaseShape = true;
      for (let i = 0; i < N; i++) {
        const p = b.p[i],
          q = b.p[(i + 1) % N],
          r = b.p[(i + 2) % N];
        b.rest[i] = Math.hypot(p.x - q.x, p.y - q.y);
        b.bend[i] = Math.hypot(p.x - r.x, p.y - r.y);
      }
      b.releaseRest = b.rest.slice();
      b.releaseBend = b.bend.slice();
      b.releaseArea = area(points);
      b.finalTarget = b.target;
      b.target = b.releaseArea;
      bodies.push(b);
      landingFeedback.launch(b, clock);
      queue.pop();
      queue.unshift({
        value: nextValue(),
        x: 54,
        target: slots[0]
      });
      queue.forEach((q, i) => q.target = slots[i]);
      shots++;
      cooldown = 0.28;
      aim = null;
      pull = {
        dx: 0,
        dy: 0,
        vx: 0,
        vy: 0
      };
      dismissGuide();
      log("launch", {
        value: v,
        dx: +dx.toFixed(2),
        dy: +dy.toFixed(2),
        speed,
        x: c.x,
        y: c.y,
        contour: points.map(p => ({
          ...p
        }))
      });
      return true;
    }
    function up(e) {
      if (!aim || aim.id !== e.pointerId) return;
      const p = point(e);
      if (outside(p)) {
        cancel("out-of-bounds");
        return;
      }
      move(e);
      if (!aim) return;
      if (!aim.moved) cancel("short-drag");else launch();
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {}
    }
    for (const el of [canvas, $("#launcher")]) {
      el.addEventListener("pointerdown", down);
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", () => cancel("pointercancel"));
      el.addEventListener("lostpointercapture", () => cancel("lostcapture"));
    }
    window.addEventListener("blur", () => cancel("blur"));
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        cancel("hidden");
        accum = 0;
        last = 0;
      }
    });
    function key(e) {
      if (mode !== "play") return;
      if (phase !== "playing") return;
      if (e.key === "Escape") {
        cancel("escape");
        return;
      }
      if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", " ", "Enter"].includes(e.key)) {
        e.preventDefault();
        if (cooldown > 0 || !aim && Math.hypot(pull.dx, pull.dy) > 1) return;
        dismissGuide();
        if (!aim) aim = {
          dx: 0,
          dy: 60,
          moved: true,
          keyboard: true
        };
        if (e.key.startsWith("Arrow")) {
          let angle = Math.atan2(aim.dy, aim.dx) + (e.key === "ArrowLeft" ? 0.12 : e.key === "ArrowRight" ? -0.12 : 0);
          let len = clamp(Math.hypot(aim.dx, aim.dy) + (e.key === "ArrowUp" ? 10 : e.key === "ArrowDown" ? -10 : 0), 20, 110);
          aim.dx = Math.cos(angle) * len;
          aim.dy = Math.sin(angle) * len;
          aim.moved = true;
        } else launch();
      }
    }
    canvas.addEventListener("keydown", key);
    $("#launcher").addEventListener("keydown", key);
    $("#restart").addEventListener("click", reset);
    $("#again").addEventListener("click", reset);
    async function artwork() {
      await document.fonts.ready;
      const c = document.createElement("canvas");
      c.width = 780;
      c.height = 1196;
      const g = c.getContext("2d"),
        im = new Image();
      im.src = "./assets/cobalt-paper.webp";
      await im.decode();
      g.drawImage(im, 0, 0, c.width, c.height);
      g.drawImage(canvas, 0, 0, 780, 1196);
      g.scale(2, 2);
      const style = e => getComputedStyle(e),
        font = e => {
          const s = style(e);
          g.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
          g.fillStyle = s.color;
          return s;
        };
      function transform(e) {
        g.translate(e.offsetLeft, e.offsetTop);
        const s = style(e),
          o = s.transformOrigin.split(" ").map(parseFloat);
        if (s.transform !== "none") {
          const m = new DOMMatrix(s.transform);
          g.translate(o[0], o[1]);
          g.transform(m.a, m.b, m.c, m.d, m.e, m.f);
          g.translate(-o[0], -o[1]);
        }
      }
      function text(e) {
        if (!e) return;
        g.save();
        transform(e);
        const s = font(e),
          line = parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.2,
          words = e.textContent.trim().split(/\s+/),
          lines = [];
        let str = "";
        const width = e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
        for (const word of words) {
          const next = str ? str + " " + word : word;
          if (str && g.measureText(next).width > width) {
            lines.push(str);
            str = word;
          } else str = next;
        }
        if (str) lines.push(str);
        g.textAlign = "center";
        g.textBaseline = "middle";
        lines.forEach((v, i) => g.fillText(v, e.clientWidth / 2, e.clientHeight / 2 + (i - (lines.length - 1) / 2) * line));
        g.restore();
      }
      let fiberImage2;
      async function svg(e) {
        const s = style(e),
          width = parseFloat(s.width) || e.clientWidth,
          height = parseFloat(s.height) || e.clientHeight,
          view = e.viewBox.baseVal,
          sx = width / view.width,
          sy = height / view.height;
        g.save();
        g.scale(sx, sy);
        g.translate(-view.x, -view.y);
        for (const item of e.children) {
          if (!["path", "use"].includes(item.tagName.toLowerCase())) continue;
          const target = item.tagName.toLowerCase() === "use" ? e.querySelector(item.getAttribute("href")) : item;
          if (!target) continue;
          const outline = new Path2D(target.getAttribute("d")),
            fill = item.getAttribute("fill") || s.fill,
            stroke = item.getAttribute("stroke") || s.stroke;
          g.save();
          if (fill && fill !== "none") {
            if (fill.startsWith("url(")) {
              if (!fiberImage2) {
                const image = new Image();
                image.src = "./assets/paper-fiber.svg";
                await image.decode();
                fiberImage2 = document.createElement("canvas");
                fiberImage2.width = 128;
                fiberImage2.height = 128;
                fiberImage2.getContext("2d").drawImage(image, 0, 0);
              }
              g.fillStyle = g.createPattern(fiberImage2, "repeat");
            } else g.fillStyle = fill;
            g.fill(outline);
          }
          if (stroke && stroke !== "none") {
            g.strokeStyle = stroke;
            g.lineWidth = parseFloat(item.getAttribute("stroke-width") || s.strokeWidth) || 1;
            g.globalAlpha = Number(item.getAttribute("stroke-opacity") || 1);
            g.lineCap = item.getAttribute("stroke-linecap") || s.strokeLinecap || "round";
            g.lineJoin = item.getAttribute("stroke-linejoin") || s.strokeLinejoin || "round";
            if (item.getAttribute("vector-effect") === "non-scaling-stroke") g.lineWidth /= Math.sqrt(sx * sy);
            const dash = item.getAttribute("stroke-dasharray");
            if (dash) g.setLineDash(dash.split(/[ ,]+/).map(Number));
            g.stroke(outline);
          }
          g.restore();
        }
        g.restore();
      }
      g.save();
      transform(document.querySelector("header"));
      g.save();
      transform($("#scorebox"));
      text($("#scorebox span"));
      text($("#score"));
      g.restore();
      g.save();
      transform($("#restart"));
      g.fillStyle = paper;
      g.fillRect(0, 0, $("#restart").clientWidth, $("#restart").clientHeight);
      await svg($("#restart svg"));
      g.restore();
      g.restore();
      if (!$("#result").hidden) {
        g.save();
        transform($("#result"));
        const card = $(".result-card");
        transform(card);
        await svg($(".result-paper"));
        text(card.querySelector("p"));
        text($("#final-score"));
        text(card.querySelector("span"));
        for (const button of [$("#again"), $("#save"), $("#share")]) {
          g.save();
          transform(button);
          await svg(button.querySelector("svg"));
          font(button);
          g.textAlign = "center";
          g.textBaseline = "middle";
          g.fillText(button.textContent.trim(), button.clientWidth / 2, button.clientHeight / 2);
          g.restore();
        }
        g.restore();
      }
      return new Promise((resolve, reject) => c.toBlob(blob => blob ? resolve(blob) : reject(Error("Image unavailable")), "image/png"));
    }
    $("#save").addEventListener("click", async () => {
      if ($("#save").disabled) return;
      $("#save").disabled = true;
      $("#notice").textContent = "";
      try {
        const blob = await artwork(),
          a = document.createElement("a"),
          u = URL.createObjectURL(blob);
        a.href = u;
        a.download = "soft-launch.png";
        surface.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(u), 3e4);
      } catch {
        $("#notice").textContent = "Unable to save. Please try again.";
      } finally {
        $("#save").disabled = false;
      }
    });
    $("#share").addEventListener("click", async () => {
      if ($("#share").disabled) return;
      $("#share").disabled = true;
      $("#notice").textContent = "";
      try {
        const file = new File([await artwork()], "soft-launch.png", {
          type: "image/png"
        });
        if (navigator.canShare?.({
          files: [file]
        })) await navigator.share({
          files: [file],
          title: "Soft Launch"
        });else $("#notice").textContent = "Sharing unavailable. Use Save instead.";
      } catch (e) {
        if (e.name !== "AbortError") $("#notice").textContent = "Sharing unavailable. Use Save instead.";
      } finally {
        $("#share").disabled = false;
      }
    });
    function fit() {
      const shell = $("#shell"),
        scale = Math.min(shell.clientWidth / 390, shell.clientHeight / 598, 1.45);
      $("#game").style.transform = `scale(${scale})`;
      const dpr = Math.min(devicePixelRatio || 1, 2);
      canvas.width = Math.round(390 * dpr);
      canvas.height = Math.round(598 * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    new ResizeObserver(fit).observe($("#shell"));
    fit();
    function frame(now) {
      if (!last) last = now;
      const dt = Math.min((now - last) / 1e3, 0.08);
      last = now;
      const t = performance.now();
      if ((phase === "playing" || mode === "attract") && !document.hidden) {
        accum += dt;
        let count = 0;
        while (accum >= DT && count < 10) {
          const advance = mode !== "attract" || updateAttract(DT) !== false;
          if (phase === "playing" && advance) simulate();
          if (mode === "attract") updatePull(DT);
          accum -= DT;
          count++;
        }
      }
      if (mode !== "attract") updatePull(dt);
      flushFeedback();
      render();
      const ms = performance.now() - t;
      perf.frames++;
      perf.totalMS += ms;
      perf.maxMS = Math.max(perf.maxMS, ms);
      requestAnimationFrame(frame);
    }
    window.__soft16 = {
      snapshot: () => ({
        build: "16-slime-attract-r18c",
        sound: bubbleAudio.snapshot(),
        audioRules: landingFeedback.snapshot(),
        motionReduced: motionPreference.matches,
        mode,
        attract: {
          ...attract
        },
        materialReady: !!paperPattern,
        resistance,
        velocityRetentionPerSecond: Math.pow(1 - resistance / 100, 120),
        gravity: 650,
        launchSpeedRule: "legacy 270+distance*1.5, clamped 300–560",
        guideDemo: guideVisible ? dragDemo() : null,
        guideVisible,
        phase,
        score,
        shots,
        merges,
        clock,
        arrow: null,
        pull: {
          dx: pull.dx,
          dy: pull.dy,
          vx: pull.vx,
          vy: pull.vy,
          points: pullShape(),
          recoiling: !aim && Math.hypot(pull.dx, pull.dy) > 0.06
        },
        aim: aim ? {
          dx: aim.dx,
          dy: aim.dy,
          moved: aim.moved,
          keyboard: aim.keyboard
        } : null,
        cooldown,
        queue: queue.map(q => ({
          ...q
        })),
        bodyCount: bodies.length,
        over,
        serial,
        touching,
        values: bodies.map(b => b.value),
        bodies: bodies.map(b => ({
          id: b.id,
          value: b.value,
          x: b.x,
          y: b.y,
          area: area(b.p),
          target: b.target,
          box: {
            ...b.box
          },
          radius: b.r,
          vx: b.p.reduce((v, p) => v + (p.x - p.ox) / N / DT, 0),
          vy: b.p.reduce((v, p) => v + (p.y - p.oy) / N / DT, 0),
          releaseShape: !!b.releaseShape,
          contourReorders: b.reorders || 0,
          convexity: area(b.p) / polygonArea(convexHull(b.p)),
          stretch: Math.max(...b.p.map(p => Math.hypot(p.x - b.x, p.y - b.y))) / b.r,
          points: b.p.map(p => ({
            x: p.x,
            y: p.y
          }))
        })),
        perf: {
          ...perf,
          avgMS: perf.totalMS / perf.frames
        },
        events: [...events]
      }),
      render,
      enter: enterGame
    };
    function wakeSound(e) {
      if (!e.isTrusted || document.hidden) return;
      bubbleAudio.setPaused(false);
      bubbleAudio.unlock({
        gesture: true
      });
    }
    for (const event of ["pointerdown", "pointerup", "click", "keydown", "touchend"]) document.addEventListener(event, wakeSound, {
      capture: true,
      passive: true
    });
    document.addEventListener("visibilitychange", () => {
      bubbleAudio.setPaused(document.hidden);
      pendingSound = [];
    });
    window.addEventListener("blur", () => {
      bubbleAudio.setPaused(true);
      pendingSound = [];
    });
    window.addEventListener("focus", () => bubbleAudio.setPaused(document.hidden));
    render();
    await Promise.all([document.fonts.load("18px Elite"), document.fonts.load("22px Elite"), materialReady]);
    resetAttract();
    document.body.dataset.ready = "true";
    render();
    bubbleAudio.setPaused(document.hidden);
    bubbleAudio.unlock({
      automatic: true
    });
    requestAnimationFrame(frame);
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
