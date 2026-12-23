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
const sceneStyles = `
html,body{
margin:0;width:100%;height:100%;overflow:hidden;background:#dfaa7b}
html:not([data-boot="ready"]) #game{
visibility:hidden;pointer-events:none}
#boot-screen{
position:fixed;inset:0;z-index:100;background:#dfaa7b;overflow:hidden}
#boot-screen[hidden]{
display:none}
#boot-poster{
position:absolute;inset:0;width:100%;height:100%;object-fit:fill}
#boot-status{
position:absolute;top:36.12%;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:8px;white-space:nowrap;border-radius:30px;background:#f6dfb8ed;color:#674633;padding:9px 13px;font:550 12px/1.2 system-ui,sans-serif;box-shadow:0 1px 0 #b68c60}
#boot-spinner{
width:12px;height:12px;border:2px solid #b68c6055;border-top-color:#674633;border-radius:50%;animation:boot-spin .9s linear infinite}
#boot-retry{
color:inherit;font:inherit;background:none;border:0;border-left:1px solid #b68c60;padding:0 0 0 8px;cursor:pointer}
html[data-boot="error"] #boot-spinner{
display:none}
@keyframes boot-spin{
to{
transform:rotate(360deg)}
}
@media(prefers-reduced-motion:reduce){
#boot-spinner{
animation:none}
}


/* game.css */
/* R2 HUD revision: stars left, distance centered, red lives and sound right. */
canvas{
display:block;width:100%;height:100%;touch-action:none;outline:none}

#ui-plane{
position:absolute;left:var(--ui-left,0px);top:var(--ui-top,0px);width:390px;height:598px;transform:scale(var(--ui-scale,1));transform-origin:top left;pointer-events:none;container-type:inline-size}

#ui-plane button{
pointer-events:auto}

.overlay{
position:absolute;inset:0;z-index:20;pointer-events:none}
.overlay[hidden]{
display:none!important}

#ui-plane .hud{
position:absolute;top:30px;left:30px;right:30px;height:44px;display:flex;align-items:center;z-index:10;pointer-events:none;font-variant-numeric:tabular-nums}

.score{
display:flex;align-items:center;gap:5px;padding:5px 11px;background:var(--cream);border:1.5px solid var(--edge);border-radius:24px;color:var(--ink);box-shadow:0 2px 0 #987044}
.score svg{
width:25px;height:25px;color:var(--gold);fill:none;stroke:currentColor;stroke-width:1.9}
.score b{
font-size:28px;line-height:30px;font-weight:650}

.travel{
position:absolute;left:50%;transform:translateX(-50%);width:88px;display:flex;align-items:baseline;justify-content:center;gap:3px;white-space:nowrap;color:#503929;text-shadow:0 1px #fff9}
.travel b{
font-size:var(--distance-size,28px);line-height:38px;font-weight:650;letter-spacing:-.5px}
.travel span{
font-size:14px;font-weight:550}

#ui-plane .score{
max-width:106px;gap:4px;padding:5px 8px}
.score b{
font-size:var(--score-size,28px)}

#ui-plane .lives{
position:absolute;right:56px;display:flex;align-items:center;gap:3px;height:44px;pointer-events:none}

.lives svg{
width:16px;height:20px;fill:#d74743;stroke:#a82e32;stroke-width:1.2;overflow:visible;filter:drop-shadow(0 1px 0 #fff4)}
.lives svg.lost{
fill:#f2d4b9;stroke:#b57c71;opacity:.55}

#ui-plane .sound{
top:30px;right:30px;width:44px;height:44px}

#game[data-status="ready"] .hud,#game[data-status="ready"] #sound,body.host-idle #sound,body.host-idle .hud{
visibility:hidden}

#steer-hint{
position:absolute;top:100px;left:30px;right:30px;text-align:center;padding:0;border:0;border-radius:0;background:transparent;box-shadow:none;color:#62432f;text-shadow:0 1px 2px #fff6de,0 0 6px #fff6deb0;font-size:18px;line-height:24px;font-weight:550;z-index:10;pointer-events:none;opacity:var(--hint-opacity,1)}

#steer-hint span{
display:block}
#steer-hint[hidden],body.host-idle #steer-hint{
display:none!important}

body[data-hosted="true"][data-state="welcome"] #overlay,body.host-idle #pause-overlay,body.host-idle #result{
visibility:hidden}

#ui-plane .result-card{
position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:280px;padding:22px 24px 24px;background:#f6dfb8f7;border:1.5px solid var(--edge);border-radius:22px;color:var(--ink);box-shadow:0 7px 24px #4d33292b;pointer-events:auto;text-align:center}

.result-card h1{
font-size:24px;line-height:30px;margin:0 0 16px;font-weight:650}

#ui-plane .result-metrics{
position:static;transform:none;display:flex;align-items:center;justify-content:center;gap:24px;width:auto;height:38px;margin:0 0 20px;padding:0;border:0;background:none;box-shadow:none;border-radius:0}

#ui-plane .metric{
display:flex;align-items:center;gap:6px;font-size:28px;line-height:34px;font-weight:650}
#ui-plane .metric svg{
width:26px;height:26px}
#ui-plane .metric small{
font-size:16px;margin:0;font-weight:550}

.text-action{
display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:46px;padding:10px 12px;border:1px solid #7f4b32;border-radius:24px;background:#925337;color:#fff2d9;box-shadow:0 2px #633d2b;font:650 18px/24px var(--font);cursor:pointer}
.text-action svg{
width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
.text-action:active{
transform:translateY(1px);box-shadow:0 1px #633d2b}
.text-action:focus-visible,.quiet-action:focus-visible{
outline:3px solid #a16e42;outline-offset:3px}

.quiet-action{
margin-top:10px;background:none;border:0;padding:6px 14px;color:var(--ink);font:550 16px/24px var(--font);cursor:pointer}


/* ui-v5.css */
@font-face{
font-family:GameSans;src:url('assets/ui/fonts/TikTokSans-variable.ttf');font-weight:100 900;font-display:block}

:root{
--cream:#f6dfb8;--ink:#674633;--edge:#b68c60;--gold:#c58b30;--font:GameSans,system-ui,sans-serif}

*{
box-sizing:border-box}
html,body{
margin:0;width:100%;height:100%;overflow:hidden;background:#dfaa7b;font-family:var(--font);font-weight:650}
button{
font:inherit;-webkit-tap-highlight-color:transparent}
.svg-defs{
position:absolute;width:0;height:0;overflow:hidden}
.screen{
position:relative;container-type:inline-size;width:100%;height:100%;overflow:hidden}
.scene{
position:absolute;inset:0;width:100%;height:100%;object-fit:fill}
.round-button{
position:absolute;display:grid;place-items:center;padding:0;background:var(--cream);border:1.5px solid var(--edge);color:var(--ink);border-radius:50%;box-shadow:0 2px 0 #987044;cursor:default}
.round-button svg{
width:53%;height:53%;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
.sound{
width:10.77%;aspect-ratio:1;right:5.13%}
.sound{
top:3.34%}
.main-action{
left:50%;top:36.12%;width:19.49%;aspect-ratio:1;transform:translateX(-50%);border-width:2px;box-shadow:0 3px 0 #987044}
.main-action svg{
width:46%;height:46%;stroke-width:2.15}
body[data-state="welcome"] .main-action svg{
transform:translateX(-1px)}

.result-metrics{
position:absolute;top:24.25%;left:50%;transform:translateX(-50%);height:10.03%;width:65.13%;display:flex;align-items:center;justify-content:center;gap:5.5%;background:var(--cream);border:1.5px solid var(--edge);border-radius:100px;box-shadow:0 2px 0 #987044;color:var(--ink);font-variant-numeric:tabular-nums}
.result-metrics[hidden]{
display:none}
.metric{
display:flex;align-items:center;gap:7px;font-size:7.18cqw;line-height:1;font-weight:650;letter-spacing:-.3px}
.metric svg{
width:6.67cqw;height:6.67cqw;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;flex:none}
.stars svg{
color:var(--gold);width:7.18cqw;height:7.18cqw}
.metric small{
font-size:3.59cqw;font-weight:550;margin-left:3px;letter-spacing:0}
.distance{
font-size:6.15cqw}
.distance svg{
width:5.64cqw;height:5.64cqw;color:#927354}
.metric-separator{
height:28%;width:1px;background:#b48e624f}
.round-button[hidden]{
display:none}

@media(prefers-reduced-motion:reduce){
*{
animation:none!important}
}


/* Live integration only. */
.round-button{
cursor:pointer}
.round-button:focus-visible{
outline:3px solid #fff8df;outline-offset:3px}
.round-button:active{
box-shadow:0 1px 0 #987044}
.round-button:disabled{
cursor:wait;opacity:.6}
.metric b{
font-weight:inherit}

#sound{
z-index:30}
#pause{
position:static;width:34px;height:34px;flex:none;aspect-ratio:1;pointer-events:auto}
.pause-restart{
width:10.77%;aspect-ratio:1;left:5.13%;bottom:3.34%}

#game:not([data-status="running"])>.hud,#game:not([data-status="running"])>#stage-label,#game:not([data-status="running"])>#hearts,#game:not([data-status="running"])>.bottom-ui,#game:not([data-status="running"])>#feedback{
visibility:hidden}

#game-status{
position:absolute;z-index:40;left:8%;right:8%;bottom:15%;text-align:center;background:#f6dfb8f5;border:1.5px solid var(--edge);border-radius:12px;color:var(--ink);padding:10px 12px;font-size:12px;font-weight:550;line-height:1.4;pointer-events:none;box-shadow:0 2px 0 #987044}


#overlay>#start{
position:absolute;inset:0;width:100%;height:100%;margin:0;border-radius:0;opacity:0;transform:none;aspect-ratio:auto;pointer-events:auto;touch-action:pan-y pinch-zoom}
#overlay>#start:focus-visible{
opacity:1;background:transparent;outline:2px solid #fff;outline-offset:-4px;border:0;box-shadow:none}
#overlay>#start:focus-visible svg{
visibility:hidden}
`;
const sceneMarkup = `<svg class="svg-defs" xmlns="http://www.w3.org/2000/svg"><defs>
<symbol id="icon-play" viewBox="0 0 24 24"><path d="M8 5.5c0-.8.9-1.3 1.6-.9l10 6.1a1.5 1.5 0 0 1 0 2.6l-10 6.1c-.7.4-1.6-.1-1.6-.9z" fill="currentColor" stroke="none"/></symbol>
<symbol id="icon-retry" viewBox="0 0 24 24"><path d="M5.1 8a8 8 0 1 1-.9 6.3M4.4 3.9V8h4.1"/></symbol>
<symbol id="icon-muted" viewBox="0 0 24 24"><path d="M10.8 5.2 6.5 8.5H3.8v7h2.7l4.3 3.3V5.2Zm5.3 4.1 4.3 5.4m0-5.4-4.3 5.4"/></symbol>
<symbol id="icon-star" viewBox="0 0 24 24"><path d="m12 2.5 2.9 6.1 6.6 1-4.8 4.7 1.2 6.7-5.9-3.1L6.1 21l1.1-6.7-4.7-4.7 6.6-1z" fill="currentColor" stroke="none"/></symbol>
<symbol id="icon-distance" viewBox="0 0 24 24"><circle cx="5" cy="18" r="2.2"/><circle cx="19" cy="6" r="2.2"/><path d="M7.2 18h5.1a3 3 0 0 0 0-6h-.6a3 3 0 0 1 0-6h5.1"/></symbol>
<symbol id="icon-sound" viewBox="0 0 24 24"><path d="M10.8 5.2 6.5 8.5H3.8v7h2.7l4.3 3.3V5.2Zm4.3 3.2a5 5 0 0 1 0 7.2m3-10.1a9 9 0 0 1 0 13.4"/></symbol><symbol id="icon-pause" viewBox="0 0 24 24"><path d="M8 6v12M16 6v12" stroke-width="3"/></symbol></defs></svg>
<section id="boot-screen" aria-label="Loading Minecart Adventure"><img id="boot-poster" width="390" height="598" alt="Two girls seated together in a minecart in the canyon" src="data:image/webp;base64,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"><div id="boot-status" role="status"><span id="boot-spinner" aria-hidden="true"></span><span id="boot-message">Loading…</span><button id="boot-retry" type="button" hidden>Retry</button></div></section><main inert aria-hidden="true" id="game" class="screen" data-status="ready" aria-label="Minecart Adventure game">
 <canvas id="scene" width="780" height="1196" aria-label="Two riders moving through a canyon. Tap or press Space to jump low hurdles. Drag or use arrow keys to dodge tall barricades." tabindex="0"></canvas>
 <div id="ui-plane">
 <div class="hud" aria-label="Ride statistics"><div class="score"><svg aria-hidden="true"><use href="#icon-star"/></svg><b id="score">0</b></div><div class="travel"><b id="distance">0</b><span>m</span></div><div id="lives" class="lives" role="img" aria-label="3 lives remaining" data-lives="3"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21 3.3 12.5C-2 7.2 5.1.1 10.4 5.4L12 7l1.6-1.6C18.9.1 26 7.2 20.7 12.5Z"/></svg><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21 3.3 12.5C-2 7.2 5.1.1 10.4 5.4L12 7l1.6-1.6C18.9.1 26 7.2 20.7 12.5Z"/></svg><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21 3.3 12.5C-2 7.2 5.1.1 10.4 5.4L12 7l1.6-1.6C18.9.1 26 7.2 20.7 12.5Z"/></svg></div></div>
 <section id="overlay" class="overlay" aria-label="Start game"><button id="start" class="round-button main-action" type="button" aria-label="Start" title="Start" disabled><svg><use href="#icon-play"/></svg></button></section>
 <div id="steer-hint" hidden><span>Tap to jump</span><span>Drag left or right</span></div>
 <section id="pause-overlay" class="overlay" aria-label="Game paused" hidden><div class="result-card"><h1>Ride paused</h1><button id="resume" class="text-action" type="button">Continue</button><button id="restart-paused" class="quiet-action" type="button">Restart</button></div></section>
 <section id="result" class="overlay" role="dialog" aria-modal="true" aria-labelledby="result-title" hidden><div class="result-card"><h1 id="result-title">Ride over</h1><div class="result-metrics" aria-label="Ride statistics"><div class="metric stars"><svg><use href="#icon-star"/></svg><span id="final-score">0</span></div><div class="metric distance"><span id="final-distance">0</span><small>m</small></div></div><button id="restart" class="text-action" type="button"><svg><use href="#icon-retry"/></svg>Play Again</button></div></section>
 <button id="sound" class="round-button sound" type="button" aria-label="Enable sound" aria-pressed="false" title="Sound off"><svg><use href="#icon-muted"/></svg></button>
 <div id="game-status" role="status" aria-live="polite" hidden></div>
</div></main>`;
const labelKeys = {
  "Loading Minecart Adventure": "LABEL_1",
  "Minecart Adventure game": "LABEL_2",
  "Ride statistics": "LABEL_3",
  "3 lives remaining": "LABEL_4",
  "Start game": "LABEL_5",
  "Start": "LABEL_6",
  "Game paused": "LABEL_7",
  "Enable sound": "LABEL_8",
  "Loading…": "LABEL_9",
  "Retry": "LABEL_10",
  "Tap to jump": "LABEL_11",
  "Drag left or right": "LABEL_12",
  "Ride paused": "LABEL_13",
  "Continue": "LABEL_14",
  "Restart": "LABEL_15",
  "Ride over": "LABEL_16",
  "Play Again": "LABEL_17",
  "Minecart Adventure": "GAME_TITLE"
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
    "data-state": "welcome"
  })) document.body.setAttribute(key, value);
  document.title = textSettings.GAME_TITLE || "Minecart Adventure";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);

  // boot.js
  (function install_boot_js() {
    // A complete, inline first-frame poster stays visible until the live scene is ready.
    // This also covers module-download time: no canvas, controls or fallback font leak.
    (() => {
      const state = {
        phase: 'loading',
        posterDecoded: false,
        fonts: 'pending',
        firstFrame: false,
        startedAt: performance.now(),
        revealedAt: null,
        error: null
      };
      const root = document.documentElement,
        poster = document.querySelector('#boot-poster');
      const message = document.querySelector('#boot-message'),
        retry = document.querySelector('#boot-retry');
      retry.onclick = () => location.reload();
      poster.decode().then(() => {
        state.posterDecoded = true;
      }).catch(() => {});
      const slow = setTimeout(() => {
        if (state.phase !== 'loading') return;
        message.textContent = 'Still loading…';
        retry.hidden = false;
      }, 12000);
      window.MinecartBoot = {
        snapshot: () => ({
          ...state
        }),
        async fontsReady() {
          try {
            const faces = await document.fonts.load('650 16px GameSans', '0123456789 Normal Slow Fast');
            if (!faces.length) throw new Error('Font unavailable');
            await document.fonts.ready;
            state.fonts = 'loaded';
          } catch (_) {
            // Pin the fallback before reveal so a failed font can never swap later.
            root.style.setProperty('--font', 'system-ui,sans-serif');
            state.fonts = 'fallback';
          }
        },
        reveal() {
          clearTimeout(slow);
          state.firstFrame = true;
          state.phase = 'ready';
          state.revealedAt = performance.now();
          document.querySelector('#game').inert = false;
          document.querySelector('#game').removeAttribute('aria-hidden');
          root.dataset.boot = 'ready';
          document.querySelector('#boot-screen').hidden = true;
          document.dispatchEvent(new Event('minecart-view-ready'));
        },
        fail(error) {
          clearTimeout(slow);
          state.phase = 'error';
          state.error = String(error?.message || error);
          root.dataset.boot = 'error';
          message.textContent = 'Couldn’t load the ride';
          retry.hidden = false;
        }
      };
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
          phase: handlers.phase(),
          capabilities: ['activity-v1']
        }, win.location.origin);
      }
      function receive(event) {
        const message = event.data;
        if (event.source !== win.parent || event.origin !== win.location.origin || !message || typeof message !== 'object' || Array.isArray(message) || message.channel !== 'playable-host' || message.version !== 1 || message.session !== session) return;
        if (message.type === 'activity' && typeof message.active === 'boolean') handlers.activity?.(message.active, requested);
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
    // character-sprite.js
    var image = new Image();
    image.decoding = "async";
    var status = {
      ready: false,
      error: null
    };
    var CHARACTER_LAYOUT = Object.freeze({
      source: "assets/characters/riders-v4.webp",
      alphaBounds: {
        x: 73,
        y: 112,
        width: 1385,
        height: 835
      },
      width: 196,
      bottom: -78,
      scale: 196 / 1385
    });
    var characterReady = new Promise((resolve, reject) => {
      image.onload = async () => {
        try {
          await image.decode();
          status.ready = true;
          resolve(image);
        } catch (e) {
          status.error = "Rider image failed to decode.";
          reject(e);
        }
      };
      image.onerror = () => {
        status.error = "Rider image failed to load.";
        reject(new Error(status.error));
      };
      image.src = new URL(CHARACTER_LAYOUT.source, document.baseURI).href;
    });
    function characterStatus() {
      return {
        ...status,
        width: image.naturalWidth,
        height: image.naturalHeight,
        asset: "riders-v4.webp"
      };
    }
    function drawAiRiders(ctx) {
      if (!status.ready) return;
      const {
        alphaBounds: b,
        scale,
        bottom
      } = CHARACTER_LAYOUT;
      const x = -b.width * scale / 2 - b.x * scale,
        y = bottom - (b.y + b.height) * scale;
      ctx.save();
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
      ctx.filter = "none";
      ctx.shadowBlur = 0;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.strokeStyle = "#37352f";
      ctx.lineWidth = 3.5;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x + 710 * scale, y + 554 * scale);
      ctx.lineTo(-46, -125);
      ctx.moveTo(x + 1440 * scale, y + 650 * scale);
      ctx.lineTo(79, -106);
      ctx.stroke();
      ctx.drawImage(image, x, y, image.naturalWidth * scale, image.naturalHeight * scale);
      ctx.restore();
    }

    // geometry.js
    var STEER_LIMIT = 1.45;
    var STAR_SIDE_X = 1;
    var STAR_PICKUP_RADIUS = 0.52;
    var CART_SCALE = 0.68;
    var CART_HALF_WIDTH = 0.85;
    var CART_MAX_LEAN = 0.045;
    var clampInput = value => Math.max(-1, Math.min(1, value));

    // route.js
    var SECTION_LENGTH = 240;
    var ROUTE_LENGTH = 1440;
    var STAGES = [{
      name: "Canyon Park",
      label: "01 / CANYON PARK",
      sky: "#8fb8cc",
      far: "#aaa1ac",
      light: "#efc995",
      rock: "#c18058",
      deep: "#9d593f",
      floor: "#d49b73",
      water: "#7dbccc",
      green: "#647856",
      kind: "canyon"
    }, {
      name: "Waterfall Pass",
      label: "02 / WATERFALL PASS",
      sky: "#a0c8d1",
      far: "#86a6a9",
      light: "#bbcba2",
      rock: "#72988a",
      deep: "#496e67",
      floor: "#83b5a7",
      water: "#62b9cc",
      green: "#4e7d64",
      kind: "river"
    }, {
      name: "Pine Highlands",
      label: "03 / PINE HIGHLANDS",
      sky: "#b0c7ce",
      far: "#70968f",
      light: "#a7b389",
      rock: "#75866a",
      deep: "#3f6257",
      floor: "#789674",
      water: "#86b8b6",
      green: "#3f725a",
      kind: "forest"
    }, {
      name: "Amber Mine",
      label: "04 / AMBER MINE",
      sky: "#3e352e",
      far: "#5a4135",
      light: "#ca9b60",
      rock: "#79563b",
      deep: "#493b31",
      floor: "#70543e",
      water: "#ae8753",
      green: "#7c8b60",
      kind: "mine"
    }, {
      name: "Crystal Gorge",
      label: "05 / CRYSTAL GORGE",
      sky: "#b3c6d7",
      far: "#999cba",
      light: "#e1dfe4",
      rock: "#aaa5bc",
      deep: "#7b799b",
      floor: "#bac4d6",
      water: "#8dbed5",
      green: "#688b8a",
      kind: "crystal"
    }, {
      name: "Sunset Arches",
      label: "06 / SUNSET ARCHES",
      sky: "#e8b596",
      far: "#bc8c91",
      light: "#f2ca95",
      rock: "#cf8861",
      deep: "#a65c49",
      floor: "#dcab7d",
      water: "#bf916f",
      green: "#80805e",
      kind: "arches"
    }].map((s, i) => ({
      ...s,
      index: i,
      from: i * SECTION_LENGTH,
      to: (i + 1) * SECTION_LENGTH
    }));
    var smooth = t => {
      t = Math.max(0, Math.min(1, t));
      return t * t * (3 - 2 * t);
    };
    function stageAt(d) {
      return STAGES[Math.floor(Math.max(0, d) / SECTION_LENGTH) % STAGES.length];
    }
    function speedAt(d) {
      return 7.5 + 6 * (1 - Math.exp(-Math.max(0, d) / 650));
    }
    function blendColor(a, b, t) {
      const av = a.slice(1).match(/../g).map(x => parseInt(x, 16)),
        bv = b.slice(1).match(/../g).map(x => parseInt(x, 16));
      return "#" + av.map((v, i) => Math.round(v + (bv[i] - v) * t).toString(16).padStart(2, "0")).join("");
    }
    function paletteAt(d) {
      const current = stageAt(d),
        prev = STAGES[(current.index + 5) % 6],
        t = smooth(d % SECTION_LENGTH / 42);
      if (d < SECTION_LENGTH || t >= 1) return current;
      const palette = {
        ...current
      };
      for (const key of ["sky", "far", "light", "rock", "deep", "floor", "water", "green"]) palette[key] = blendColor(prev[key], current[key], t);
      return palette;
    }

    // obstacles.js
    var OBSTACLES = Object.freeze({
      "low-barrier": Object.freeze({
        height: 0.65,
        radius: 0.5,
        halfDepth: 0.16
      }),
      "tall-barricade": Object.freeze({
        height: 2.6,
        radius: 0.5,
        halfDepth: 0.32
      })
    });
    var CART_HALF_DEPTH = 0.4;
    var WHEEL_CLEARANCE = 0.18;
    var obstacleSpec = type => OBSTACLES[type];
    function obstacleProjection(r, item) {
      const spec = obstacleSpec(item.type),
        z = item.z - r.distance,
        depth = z + 4;
      if (depth <= 0) return {
        visible: false,
        bounds: null,
        p: null
      };
      const s = 330 / depth,
        p = {
          x: 195 + (item.x + r.curve(z)) * s - r.x * 5 * Math.min(1, Math.max(0, z / 20)),
          y: 166 + 3.95 * s,
          s
        };
      const bounds = {
        left: p.x - (spec.radius + 0.1) * s,
        right: p.x + (spec.radius + 0.1) * s,
        top: p.y - (spec.height + 0.06) * s,
        bottom: p.y + 0.11 * s
      };
      const visible = z <= 75 && bounds.right >= -r.ox && bounds.left <= 390 + r.ox && bounds.bottom >= -r.oy && bounds.top <= 598 + r.oy;
      return {
        visible,
        bounds,
        p
      };
    }

    // simulation.js
    var sides = [0.78, -0.78, 0, 0.78, 0, -0.78, 0.78, 0, -0.78, 0, 0.78, -0.78, 0, 0.78, -0.78, 0, 0.78, -0.78, 0];
    var JUMP_DURATION = 0.9;
    var JUMP_HEIGHT = 1.65;
    var jumpHeightAt = t => t < 0 || t >= JUMP_DURATION ? 0 : 4 * JUMP_HEIGHT * (t / JUMP_DURATION) * (1 - t / JUMP_DURATION);
    function contact(item, oldD, newD, oldX, newX, oldJump, dt) {
      const spec = obstacleSpec(item.type),
        span = spec.halfDepth + CART_HALF_DEPTH,
        travel = newD - oldD;
      let enter = Math.max(0, (item.z - span - oldD) / travel),
        leave = Math.min(1, (item.z + span - oldD) / travel);
      const width = spec.radius + CART_HALF_WIDTH,
        dx = newX - oldX;
      if (Math.abs(dx) < 1e-9) {
        if (Math.abs(item.x - oldX) >= width) return null;
      } else {
        const a = (item.x - width - oldX) / dx,
          b = (item.x + width - oldX) / dx;
        enter = Math.max(enter, Math.min(a, b));
        leave = Math.min(leave, Math.max(a, b));
      }
      if (enter > leave || leave < 0 || enter > 1) return null;
      const height = Math.min(jumpHeightAt(oldJump < 0 ? -1 : oldJump + dt * enter), jumpHeightAt(oldJump < 0 ? -1 : oldJump + dt * leave));
      return {
        height,
        cleared: height >= spec.height + WHEEL_CLEARANCE,
        enter,
        leave
      };
    }
    function encounterSpacing(d) {
      return Math.max(26 - 4 * (1 - Math.exp(-d / 650)), speedAt(d) * 1.8);
    }
    var Simulation = class {
      constructor() {
        this.reset(false);
      }
      reset(start2 = true) {
        Object.assign(this, {
          status: start2 ? "running" : "ready",
          distance: 0,
          elapsed: 0,
          playerX: 0,
          targetX: 0,
          lean: 0,
          score: 0,
          missed: 0,
          hits: 0,
          dodged: 0,
          combo: 0,
          shake: 0,
          flash: 0,
          jumpTime: -1,
          jumpHeight: 0,
          jumpCount: 0,
          jumpCooldown: 0,
          events: [],
          lastEncounter: null,
          items: [],
          nextObstacle: 48,
          encounter: 0
        });
        this.extendRoute();
      }
      jump() {
        if (this.status !== "running" || this.jumpTime >= 0 || this.jumpCooldown > 0) return false;
        this.jumpTime = 0;
        this.jumpCount++;
        this.events.push({
          type: "jump"
        });
        return true;
      }
      clearFeedback() {
        this.shake = 0;
        this.flash = 0;
      }
      extendRoute() {
        this.items = this.items.filter(i => i.z > this.distance - 5);
        while (this.nextObstacle < this.distance + 180) {
          const n = this.encounter++,
            z = this.nextObstacle;
          const x = n === 0 ? 0 : sides[(n + Math.floor(n / 19) * 3) % sides.length],
            type = n % 2 ? "tall-barricade" : "low-barrier";
          this.items.push({
            id: n * 4 + 3,
            z,
            x,
            type,
            ...obstacleSpec(type),
            done: false
          });
          const safe = x === 0 ? n % 2 ? 1 : -1 : -Math.sign(x);
          const starX = (type === "low-barrier" ? Math.sign(x) : safe) * STAR_SIDE_X;
          for (let j = 0; j < 3; j++) this.items.push({
            id: n * 4 + j,
            z: z - 14 + j * 5,
            x: starX,
            type: "star",
            radius: STAR_PICKUP_RADIUS,
            done: false
          });
          this.nextObstacle += encounterSpacing(z);
        }
        this.items.sort((a, b) => a.z - b.z);
      }
      update(dt, input2) {
        if (!(dt > 0)) return;
        this.shake = Math.max(0, this.shake - dt);
        this.flash = Math.max(0, this.flash - dt);
        if (this.status !== "running") return;
        const oldX = this.playerX,
          oldJump = this.jumpTime;
        this.elapsed += dt;
        this.targetX = clampInput(input2) * STEER_LIMIT;
        this.jumpCooldown = Math.max(0, this.jumpCooldown - dt);
        if (this.jumpTime >= 0) {
          this.jumpTime += dt;
          this.jumpHeight = jumpHeightAt(this.jumpTime);
          if (this.jumpTime >= JUMP_DURATION) {
            this.jumpTime = -1;
            this.jumpHeight = 0;
            this.jumpCooldown = 0.1;
            this.events.push({
              type: "land"
            });
          }
        }
        this.playerX += (this.targetX - this.playerX) * (1 - Math.exp(-dt * 10));
        this.lean += (this.playerX / STEER_LIMIT * CART_MAX_LEAN - this.lean) * (1 - Math.exp(-dt * 9));
        const old = this.distance;
        this.distance += speedAt(this.distance) * dt;
        for (const item of this.items) {
          if (item.done) continue;
          if (item.type === "star") {
            if (item.z > this.distance || item.z < old) continue;
            const fraction = (item.z - old) / (this.distance - old);
            const crossingX = oldX + (this.playerX - oldX) * fraction;
            item.done = true;
            const match = Math.abs(item.x - crossingX) < item.radius;
            if (match) {
              this.score++;
              this.combo++;
              this.events.push({
                type: "collect",
                x: item.x,
                combo: this.combo
              });
              this.flash = 0.28;
            } else {
              this.missed++;
              this.combo = 0;
              this.events.push({
                type: "miss",
                x: item.x
              });
            }
          } else {
            const spec = obstacleSpec(item.type),
              span = spec.halfDepth + CART_HALF_DEPTH;
            if (item.z - span > this.distance) continue;
            const crossing = contact(item, old, this.distance, oldX, this.playerX, oldJump, dt),
              hit = !!crossing && !crossing.cleared;
            if (crossing?.cleared) item.jumpCleared = true;
            if (!hit && this.distance <= item.z + span) continue;
            item.done = true;
            this.lastEncounter = {
              id: item.id,
              type: item.type,
              obstacleX: item.x,
              playerX: this.playerX,
              clearance: Math.abs(item.x - this.playerX) - spec.radius - CART_HALF_WIDTH,
              jumpHeight: crossing?.height ?? this.jumpHeight,
              jumpCleared: !hit && !!item.jumpCleared,
              requiredHeight: spec.height + WHEEL_CLEARANCE,
              hit
            };
            if (hit) {
              this.hits++;
              this.combo = 0;
              this.shake = 0.65;
              this.events.push({
                type: "bump",
                x: item.x
              });
              if (this.hits >= 3) {
                this.status = "finished";
                this.events.push({
                  type: "end"
                });
                break;
              }
            } else {
              this.dodged++;
              this.events.push({
                type: "dodge",
                x: item.x
              });
            }
          }
        }
        this.extendRoute();
      }
      snapshot() {
        return {
          steerLimit: STEER_LIMIT,
          cartHalfWidth: CART_HALF_WIDTH,
          lastEncounter: this.lastEncounter,
          status: this.status,
          distance: Math.round(this.distance * 100) / 100,
          elapsed: this.elapsed,
          playerX: this.playerX,
          lean: this.lean,
          jumpHeight: this.jumpHeight,
          jumpCount: this.jumpCount,
          airborne: this.jumpTime >= 0,
          speed: speedAt(this.distance),
          speedMultiplier: speedAt(this.distance) / 7.5,
          score: this.score,
          missed: this.missed,
          hits: this.hits,
          dodged: this.dodged,
          stage: stageAt(this.distance).name,
          loop: Math.floor(this.distance / ROUTE_LENGTH) + 1,
          activeItemCount: this.items.length,
          nextItems: this.items.filter(i => !i.done && (i.type === "star" ? i.z > this.distance : i.z + obstacleSpec(i.type).halfDepth + CART_HALF_DEPTH > this.distance)).slice(0, 16).map(i => ({
            ...i,
            ahead: i.z - this.distance
          }))
        };
      }
    };

    // standby.js
    function standbyPose(time, reducedMotion = false) {
      const t = reducedMotion ? 0 : time;
      return {
        time: t,
        railPhase: t * 0.72,
        x: 0,
        z: 0.4,
        scale: 0.85,
        bob: Math.sin(t * 2.1) * 1.35,
        lean: Math.sin(t * 0.95) * 0.012,
        ridersBob: Math.sin(t * 1.55 + 0.6) * 0.8,
        ridersLean: Math.sin(t * 0.95 + 0.3) * 6e-3,
        wheelAngle: t * 1.8
      };
    }

    // environment-art.js
    var noise = n => {
      const x = Math.sin(n * 127.1 + 31.7) * 43758.5453;
      return x - Math.floor(x);
    };
    function cloud(r, x, y, s, warm = 0, variant = 0) {
      const c = r.ctx;
      c.save();
      c.translate(x, y);
      c.scale(s * (variant % 2 ? -1 : 1) * (1 + variant % 3 * 0.09), s * (1 - variant % 3 * 0.08));
      r.path("M-78 10 C-91 4-83-14-63-13 C-65-31-44-39-28-25 C-18-53 18-52 30-26 C49-33 67-21 65-7 C88-8 96 14 76 22 C47 29 25 22 2 26 C-23 29-59 24-78 10Z", blendColor("#f3eee0", "#f8e4ca", warm));
      r.path("M-76 10 C-45 19-33 8-14 14 C8 23 26 12 43 16 C58 21 74 15 84 12 C83 25 55 26 36 23 C11 29-4 23-21 26 C-44 28-68 21-76 10Z", blendColor("#d6e0db", "#e9c8af", warm));
      r.path("M-60-11 C-57-26-42-29-31-19 C-14-39 8-41 24-24 C7-29-7-27-15-15 C-31-21-43-9-60-11Z", blendColor("#fff9ea", "#fff0d8", warm));
      c.restore();
    }
    function ridge(r, y, amplitude, seed, color, sharp = false) {
      const left = -r.ox - 100,
        right = 390 + r.ox + 100,
        pts = [];
      for (let x = left; x <= right + 40; x += 32) {
        const h = amplitude * (0.46 + 0.25 * Math.sin(x / 71 + seed) + 0.17 * Math.sin(x / 29 + seed * 2) + 0.1 * Math.sin(x / 15));
        pts.push([x, y - h]);
      }
      const c = r.ctx;
      c.beginPath();
      c.moveTo(left, 270);
      c.lineTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1],
          b = pts[i];
        if (sharp) c.lineTo(...b);else c.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      }
      c.lineTo(right + 60, 270);
      c.closePath();
      c.fillStyle = color;
      c.fill();
    }
    function distantLandscape(r, pal, kind, shift) {
      const c = r.ctx;
      c.save();
      c.translate(shift, 0);
      const far = blendColor(pal.sky, pal.far, 0.64),
        near = blendColor(pal.far, pal.deep, 0.2);
      if (kind === "mine") {
        c.restore();
        return;
      }
      if (kind === "arches") {
        r.ellipse(297, 122, 29, 29, "#ffe2a1");
        r.ellipse(297, 122, 23, 23, "#ffe8b1");
      }
      ridge(r, 208, kind === "forest" ? 112 : kind === "river" ? 128 : 90, 1.8, far);
      ridge(r, 225, kind === "forest" ? 100 : kind === "river" ? 94 : 70, 4.2, near);
      if (kind === "forest") {
        for (let x = -r.ox - 100; x < 490 + r.ox; x += 11) {
          const h = 20 + noise(x) * 29;
          c.save();
          c.translate(x, 220);
          c.scale(h / 2.3, h / 2.3);
          pineShape(r, blendColor(pal.far, pal.green, 0.45), blendColor(pal.far, pal.deep, 0.4), false);
          c.restore();
        }
      } else if (kind === "river") {
        for (let k = -1; k < 3; k++) {
          const x = k * 210 + 35;
          r.path(`M${x - 58} 222 L${x - 55} 154 Q${x - 38} 126 ${x - 17} 139 Q${x + 1} 110 ${x + 31} 129 Q${x + 57} 133 ${x + 61} 220Z`, "#6d9991");
          r.path(`M${x + 1} 143 Q${x + 8} 137 ${x + 17} 143 L${x + 20} 216 L${x - 3} 216Z`, "#b3d9d8");
          r.path(`M${x + 8} 143 Q${x + 5} 178 ${x + 8} 216 L${x + 13} 216 L${x + 13} 143Z`, "#d6ebe0");
          for (let j = 0; j < 5; j++) r.ellipse(x - 47 + j * 22, 144 + Math.sin(j * 2) * 9, 17, 10, blendColor("#527d6b", pal.far, 0.35));
        }
      } else if (kind === "crystal") {
        for (let x = -r.ox - 80; x < 470 + r.ox; x += 37) {
          const h = 28 + noise(x + 8) * 53;
          r.poly([[x - 15, 227], [x - 13, 227 - h * 0.65], [x, 227 - h], [x + 11, 227 - h * 0.78], [x + 18, 227]], "#a1a6c1");
          r.poly([[x, 227 - h], [x + 11, 227 - h * 0.78], [x + 18, 227], [x + 3, 227]], "#888dac");
        }
      } else if (kind === "arches") {
        for (let k = -1; k < 3; k++) {
          const x = k * 240 + 60;
          r.path(`M${x - 42} 232 L${x - 34} 173 Q${x - 28} 148 ${x + 7} 151 Q${x + 41} 151 ${x + 48} 184 L${x + 52} 232 L${x + 30} 232 L${x + 26} 192 Q${x + 20} 174 ${x + 4} 178 Q${x - 14} 181 ${x - 16} 199 L${x - 19} 232Z`, "#bd9291");
        }
      } else {
        for (let k = -1; k < 4; k++) {
          const x = k * 150 + 20;
          r.path(`M${x - 43} 226 L${x - 36} 181 L${x - 25} 181 L${x - 21} 157 Q${x + 3} 150 ${x + 22} 161 L${x + 25} 186 L${x + 40} 192 L${x + 49} 226Z`, "#b79b96");
          r.path(`M${x - 21} 157 Q${x + 3} 150 ${x + 22} 161 L${x + 16} 167 L${x - 23} 165Z`, "#cdb7a4");
        }
      }
      c.restore();
    }
    function pineShape(r, light, dark, detail = true) {
      r.path("M-.05 0 Q-.035-.8-.026-1.96 L.028-1.96 Q.035-.8.065 0Z", "#705b43");
      r.path("M-.035 0 L-.012-1.85 L.01-1.85 L.008 0Z", "#aa8b60");
      for (let j = 0; j < 7; j++) {
        const y = -0.35 - j * 0.265,
          w = 0.74 - j * 0.092,
          tip = y - 0.62;
        const fill = blendColor(light, dark, j % 2 ? 0.22 : 0.05);
        r.path(`M0 ${tip} Q${-w * 0.12} ${y - 0.39} ${-w * 0.4} ${y - 0.26} Q${-w * 0.57} ${y - 0.25} ${-w * 0.7} ${y - 0.13} L${-w * 0.68} ${y - 0.18} Q${-w * 0.83} ${y - 0.13} ${-w} ${y - 0.02} Q${-w * 0.85} ${y + 0.03} ${-w * 0.73} ${y - 0.01} L${-w * 0.79} ${y + 0.055} Q${-w * 0.57} ${y + 0.035} ${-w * 0.46} ${y - 5e-3} L${-w * 0.52} ${y + 0.065} Q${-w * 0.28} ${y + 0.07} ${-w * 0.1} ${y + 0.015} Q${w * 0.13} ${y + 0.09} ${w * 0.28} ${y + 0.025} Q${w * 0.51} ${y + 0.075} ${w * 0.59} ${y + 0.015} L${w * 0.56} ${y - 0.025} Q${w * 0.77} ${y + 0.015} ${w * 0.91} ${y - 0.055} Q${w * 0.65} ${y - 0.16} ${w * 0.52} ${y - 0.27} Q${w * 0.25} ${y - 0.32} 0 ${tip}Z`, fill);
        r.path(`M.015 ${tip + 0.12} Q${w * 0.25} ${y - 0.32} ${w * 0.52} ${y - 0.27} Q${w * 0.65} ${y - 0.16} ${w * 0.91} ${y - 0.055} Q${w * 0.7} ${y + 0.035} ${w * 0.55} ${y - 0.025} Q${w * 0.34} ${y + 0.055} ${w * 0.15} ${y + 0.035} Q${w * 0.24} ${y - 0.15} .015 ${tip + 0.12}Z`, dark);
        if (detail) {
          r.path(`M${-w * 0.58} ${y - 0.135} Q${-w * 0.39} ${y - 0.25} ${-w * 0.24} ${y - 0.35} Q${-w * 0.29} ${y - 0.18} ${-w * 0.07} ${y - 0.1} Q${-w * 0.31} ${y - 0.15} ${-w * 0.58} ${y - 0.135}Z`, blendColor(light, "#a4b58c", 0.24));
          for (let k = 0; k < 3; k++) {
            const xx = -w * 0.58 + k * w * 0.2;
            r.line([[xx, y - 0.1 - k * 0.025], [xx + w * 0.09, y - 0.15 - k * 0.025]], blendColor(light, "#b2ba8b", 0.32), 9e-3);
          }
        }
      }
    }
    function pine(r, x, z, h, size, pal) {
      const p = r.p(x, z - r.distance, h),
        s = p.s * size * (0.88 + noise(z + x) * 0.23),
        c = r.ctx;
      c.save();
      c.translate(p.x, p.y);
      c.scale(s * (noise(z) > 0.5 ? 1 : -1), s);
      pineShape(r, blendColor(pal.green, pal.light, noise(z) * 0.13), blendColor(pal.green, pal.deep, 0.6), s > 14);
      c.restore();
    }
    function broadleaf(r, x, z, h, size, pal) {
      const p = r.p(x, z - r.distance, h),
        s = p.s * size,
        c = r.ctx;
      c.save();
      c.translate(p.x, p.y);
      c.scale(s, s);
      r.path("M-.05 0 L.06 0 L.07-.75 L.38-1.11 L.32-1.15 L0-.85 L-.18-1.16 L-.24-1.12 L-.04-.74Z", "#755b3e");
      r.path("M-.62-.81 C-.95-1.07-.64-1.37-.42-1.32 C-.47-1.63.01-1.77.18-1.50 C.45-1.66.71-1.38.60-1.18 C.97-.99.66-.64.39-.73 C.14-.56-.14-.67-.32-.74Z", pal.green);
      r.path("M-.66-1.11 C-.59-1.37-.38-1.27-.24-1.31 C-.17-1.62.09-1.55.23-1.34 C.43-1.46.60-1.29.57-1.17 C.29-1.27.14-1.08-.02-1.18 C-.23-1.03-.38-1.18-.66-1.11Z", blendColor(pal.green, "#bbc28b", 0.46));
      r.path("M-.39-.85 Q-.10-.66.13-.85 Q.49-.68.66-.94 Q.67-.68.37-.72 Q.09-.55-.39-.85Z", pal.deep);
      c.restore();
    }
    function boulder(r, x, z, h, size, pal, moss = false) {
      const p = r.p(x, z - r.distance, h),
        s = p.s * size,
        c = r.ctx;
      c.save();
      c.translate(p.x, p.y);
      c.scale(s, s);
      r.path("M-.69 0 Q-.82-.20-.64-.48 L-.39-.70 Q-.18-.83.05-.76 L.38-.62 Q.63-.45.67-.16 L.56.015Z", pal.rock);
      r.path("M-.64-.48 L-.39-.70 Q-.18-.83.05-.76 L.38-.62 L.19-.40 L-.10-.34Z", blendColor(pal.light, pal.rock, 0.24));
      r.path("M.38-.62 Q.63-.45.67-.16 L.56.015 L.12 0 L.19-.40Z", pal.deep);
      if (moss) {
        r.path("M-.54-.52 L-.35-.68 Q-.15-.76.04-.70 L.24-.61 Q.12-.53.14-.45 Q-.01-.45-.07-.38 L-.22-.41 Q-.35-.49-.54-.52Z", blendColor(pal.green, pal.light, 0.17));
        r.path("M-.35-.65 Q-.19-.72-.03-.68 L.13-.62 Q-.05-.61-.15-.53 Q-.25-.58-.35-.65Z", blendColor(pal.green, pal.light, 0.32));
      }
      c.restore();
    }
    function fern(r, x, z, h, size, pal) {
      const p = r.p(x, z - r.distance, h),
        s = p.s * size,
        c = r.ctx;
      c.save();
      c.translate(p.x, p.y);
      c.scale(s, s);
      for (const side of [-1, 1]) for (let j = 0; j < 3; j++) {
        const a = 0.25 + j * 0.21,
          b = 0.32 + j * 0.1;
        r.path(`M0 0 Q${side * 0.1} ${-b} ${side * a} ${-b} Q${side * 0.22} ${-b * 0.45} 0 0Z`, j % 2 ? pal.green : blendColor(pal.green, pal.light, 0.25));
      }
      c.restore();
    }
    function agave(r, x, z, h, size, pal) {
      const p = r.p(x, z - r.distance, h),
        s = p.s * size,
        c = r.ctx;
      c.save();
      c.translate(p.x, p.y);
      c.scale(s, s);
      for (const [a, b] of [[-0.6, -0.32], [-0.38, -0.62], [0, -0.85], [0.4, -0.64], [0.65, -0.25]]) r.path(`M-.045 0 Q${a * 0.8} ${b * 0.25} ${a} ${b} Q${a * 0.3} ${b * 0.6} .045 0Z`, a < 0 ? "#899576" : "#60745e");
      c.restore();
    }
    function crystalCluster(r, x, z, h, size, pal) {
      const p = r.p(x, z - r.distance, h),
        s = p.s * size,
        c = r.ctx;
      c.save();
      c.translate(p.x, p.y);
      c.scale(s, s);
      c.scale(noise(z + x) > 0.5 ? -1 : 1, 0.82 + noise(z) * 0.3);
      const amber = pal.kind === "mine";
      for (const [x2, y, w, hh] of [[-0.44, 0, 0.21, 0.78], [0.31, 0, 0.28, 1.1], [0, 0, 0.34, 1.72], [0.49, 0.015, 0.17, 0.58]]) {
        r.poly([[x2 - w, y], [x2 - w * 0.87, y - hh * 0.77], [x2, y - hh], [x2 + w * 0.76, y - hh * 0.81], [x2 + w, y]], amber ? "#cc9a54" : "#b7cbdc");
        r.poly([[x2, y - hh], [x2 + w * 0.76, y - hh * 0.81], [x2 + w, y], [x2 + 0.04, y]], amber ? "#9c6a38" : "#7d97bf");
        r.poly([[x2 - w * 0.87, y - hh * 0.77], [x2, y - hh], [x2 - 0.06, y - hh * 0.12], [x2 - w, y]], amber ? "#e4bc73" : "#dce7e9");
        r.line([[x2 - 0.04, y - hh * 0.86], [x2 - 0.12, y - hh * 0.29]], amber ? "#f8dd9d" : "#f3f4ec", 0.018);
      }
      c.restore();
    }
    function stoneArch(r, x, z, h, size, pal) {
      const p = r.p(x, z - r.distance, h),
        s = p.s * size,
        c = r.ctx;
      c.save();
      c.translate(p.x, p.y);
      c.scale(s, s);
      c.scale(0.86 + noise(z) * 0.22, 0.88 + noise(z + 3) * 0.2);
      r.path("M-1.85 0 Q-1.73-.67-1.69-1.49 Q-1.70-2.67-.84-3.17 Q.15-3.80 1.11-2.99 Q1.78-2.39 1.79-1.12 L1.88 0 L1.12 0 Q1.17-1.02.93-1.93 Q.65-2.69-.04-2.65 Q-.91-2.58-.96-1.62 L-1.07 0Z", pal.rock);
      r.path("M-1.69-1.49 Q-1.70-2.67-.84-3.17 Q.15-3.80 1.11-2.99 L1.37-2.63 Q.37-3.12-.41-2.86 Q-1.19-2.66-1.26-1.41 L-1.42 0 L-1.85 0Z", pal.light);
      r.path("M.93-1.93 Q1.17-1.02 1.12 0 L1.88 0 L1.67-.31 L1.45-1.96 Q1.25-2.66.57-2.82 Q.86-2.50.93-1.93Z", pal.deep);
      c.restore();
    }
    function worldPolygon(r, vertices, color) {
      const near = r.distance - 2.5,
        out = [];
      for (let i = 0; i < vertices.length; i++) {
        const a = vertices[i],
          b = vertices[(i + 1) % vertices.length],
          ai = a[1] >= near,
          bi = b[1] >= near;
        if (ai) out.push(a);
        if (ai !== bi) {
          const t = (near - a[1]) / (b[1] - a[1]);
          out.push([a[0] + (b[0] - a[0]) * t, near, a[2] + (b[2] - a[2]) * t]);
        }
      }
      if (out.length < 3) return;
      r.poly(out.map(([x, z, h]) => {
        const p = r.p(x, z - r.distance, h);
        return [p.x, p.y];
      }), color);
    }
    function cascade(r, z, side, edgeAt, heightAt, profileAt, pal, bandNear, bandFar) {
      const clip = (input2, bound, keepGreater) => {
        const out = [];
        for (let i = 0; i < input2.length; i++) {
          const a = input2[i],
            b = input2[(i + 1) % input2.length],
            ai = keepGreater ? a[1] >= bound : a[1] <= bound,
            bi = keepGreater ? b[1] >= bound : b[1] <= bound;
          if (ai) out.push(a);
          if (ai !== bi) {
            const t = (bound - a[1]) / (b[1] - a[1]);
            out.push([a[0] + (b[0] - a[0]) * t, bound, a[2] + (b[2] - a[2]) * t]);
          }
        }
        return out;
      };
      const poly = (v, col) => {
        const a = clip(clip(v, bandNear, true), bandFar, false);
        if (a.length >= 3) worldPolygon(r, a, col);
      };
      const ground = (x, zz, offset = 0.045) => [side * (edgeAt(zz) + x), zz, heightAt(zz) + offset];
      const width = 3.1;
      const pond = [];
      for (let k = 0; k < 32; k++) {
        const t = k * Math.PI / 16,
          zz = z + 2 + Math.sin(t) * 4.9;
        pond.push(ground(8.1 + Math.cos(t) * (3.9 + 0.3 * Math.sin(t * 3)), zz));
      }
      poly(pond, "#78b3b6");
      const source = (t, offset) => {
        const x = 10.4 * (1 - t),
          zz = z + Math.sin((1 - t) * Math.PI) * 2.3 + offset * (0.9 + 1.9 * t);
        return ground(x, zz, 0.065);
      };
      for (let j = 0; j < 20; j++) {
        const t = j / 20,
          u = (j + 1) / 20;
        poly([source(t, -1), source(t, 1), source(u, 1), source(u, -1)], "#91c9ca");
        poly([source(t, -0.58), source(t, -0.14), source(u, -0.14), source(u, -0.58)], "#b7dcd5");
      }
      const fall = (q, t, lift = 0) => {
        const zz = z + q * width * (1 + 0.12 * t),
          pr2 = profileAt(zz),
          h = heightAt(zz) + 0.065;
        return [side * (edgeAt(zz) - pr2.slope * t - 0.055 - 0.18 * Math.sin(Math.PI * t)), zz, h * (1 - t) + (-pr2.depth + 0.1) * t + lift];
      };
      for (let j = 0; j < 16; j++) {
        const q = -1 + j / 8,
          u = q + 1 / 8;
        for (let k = 0; k < 12; k++) {
          const t = k / 12,
            v = (k + 1) / 12;
          poly([fall(q, t), fall(u, t), fall(u, v), fall(q, v)], j < 5 ? "#c0e1dd" : j < 12 ? "#9bd0d1" : "#84bfc6");
        }
      }
      for (const [q0, q1] of [[-0.76, -0.51], [0.24, 0.37]]) for (let k = 0; k < 16; k++) {
        const t = k / 16,
          u = (k + 1) / 16,
          wave = Math.sin(t * 13 - r.time * 2.8) * 0.035;
        poly([fall(q0 + wave, t, 0.012), fall(q1 + wave, t, 0.012), fall(q1 + wave, u, 0.012), fall(q0 + wave, u, 0.012)], "#dbede5");
      }
      for (let j = 0; j < 20; j++) {
        const q = -1 + j * 0.1;
        poly([fall(q, 0, 0.025), fall(q + 0.1, 0, 0.025), fall(q + 0.1, 0.035, 0.025), fall(q, 0.035, 0.025)], "#e0ede3");
      }
      const pr = profileAt(z),
        bed = -pr.depth + 0.11;
      for (const [reach, alpha] of [[1.4, "#c5e4df88"], [0.64, "#dcebe0dd"]]) {
        const v = [];
        for (let k = 0; k < 40; k++) {
          const t = k * Math.PI / 20,
            zz = z + Math.sin(t) * (width + 0.7),
            x = edgeAt(zz) - pr.slope - 0.25 - reach * (0.55 + 0.45 * Math.cos(t)) * (0.94 + 0.06 * Math.sin(t * 7 + r.time * 0.6));
          v.push([side * x, zz, bed + 0.025 * Math.sin(t * 3 + r.time)]);
        }
        poly(v, alpha);
      }
    }
    function caveRoof(r, shift) {
      const c = r.ctx,
        l = -r.ox - 80,
        rr = 470 + r.ox,
        mid = 195 + shift;
      r.path(`M${l} ${-r.oy} L${rr} ${-r.oy} L${rr} 191 C${rr - 110} 166 ${mid + 150} 68 ${mid + 30} 62 C${mid - 73} 48 ${l + 140} 142 ${l} 176Z`, "#5c4939");
      r.path(`M${l} 126 C${l + 158} 110 ${mid - 76} 17 ${mid + 30} 35 C${mid + 155} 35 ${rr - 113} 116 ${rr} 140 L${rr} 191 C${rr - 110} 166 ${mid + 150} 68 ${mid + 30} 62 C${mid - 73} 48 ${l + 140} 142 ${l} 176Z`, "#70583f");
      r.path(`M${l} 144 C${l + 146} 128 ${mid - 89} 43 ${mid + 28} 49 C${mid + 151} 51 ${rr - 121} 139 ${rr} 164 L${rr} 191 C${rr - 110} 166 ${mid + 150} 68 ${mid + 30} 62 C${mid - 73} 48 ${l + 140} 142 ${l} 176Z`, "#856447");
    }

    // world.js
    var roadX = s => 16 * (1 - Math.cos(s / 65)) + 3 * (1 - Math.cos(s / 22));
    var roadSlope = s => 16 / 65 * Math.sin(s / 65) + 3 / 22 * Math.sin(s / 22);
    var profiles = [{
      w: 5.3,
      h: 2.2,
      depth: 8.2,
      slope: 0.15,
      water: 4.3
    }, {
      w: 5.8,
      h: 1.2,
      depth: 5.2,
      slope: 0.28,
      water: 6.5
    }, {
      w: 2.9,
      h: 0.45,
      depth: 1.2,
      slope: 1.6,
      water: 0.65
    }, {
      w: 3.8,
      h: 1.7,
      depth: 0.35,
      slope: 0.15,
      water: 0.15
    }, {
      w: 5,
      h: 1,
      depth: 5.2,
      slope: 1.1,
      water: 4.5
    }, {
      w: 6.2,
      h: 1.1,
      depth: 3.8,
      slope: 0.7,
      water: 0.35
    }];
    function landProfile(z) {
      const d = Math.max(0, z),
        index = stageAt(d).index,
        a = profiles[(index + 5) % 6],
        b = profiles[index],
        t = d < 240 ? 1 : smooth(d % 240 / 42);
      return Object.fromEntries(Object.keys(b).map(k => [k, a[k] + (b[k] - a[k]) * t]));
    }
    var riverRelief = z => {
      const local = (z % ROUTE_LENGTH + ROUTE_LENGTH) % ROUTE_LENGTH;
      return 1.85 * Math.exp(-Math.pow((local - 330) / 23, 2)) + 1.45 * Math.exp(-Math.pow((local - 438) / 21, 2));
    };
    var bankEdge = z => landProfile(z).w + 0.75 * Math.sin(z / 39) + riverRelief(z) * 0.36;
    var terrainHeight = z => landProfile(z).h + 0.4 * Math.sin(z / 27) + 0.2 * Math.sin(z / 11) + riverRelief(z);
    var pair = p => [p.x, p.y];
    function strip(r, x1, x2, z1, z2, h, color) {
      r.poly([r.p(x1, z1, h), r.p(x2, z1, h), r.p(x2, z2, h), r.p(x1, z2, h)].map(pair), color);
    }
    function caveAmount(d) {
      const local = d % ROUTE_LENGTH;
      return local >= 720 && local < 1002 ? smooth((local - 720) / 42) * (1 - smooth((local - 960) / 42)) : 0;
    }
    function terrace(r, side, z1, z2) {
      const d = r.distance,
        w1 = d + z1,
        w2 = d + z2,
        pal = paletteAt((w1 + w2) / 2),
        e1 = side * bankEdge(w1),
        e2 = side * bankEdge(w2),
        h1 = terrainHeight(w1),
        h2 = terrainHeight(w2),
        pr1 = landProfile(w1),
        pr2 = landProfile(w2);
      const a = r.p(e1, z1, h1),
        b = r.p(e2, z2, h2),
        base1 = r.p(e1 - side * pr1.slope, z1, -pr1.depth),
        base2 = r.p(e2 - side * pr2.slope, z2, -pr2.depth);
      const outer = side * 1200;
      r.poly([a, r.p(outer, z1, h1), r.p(outer, z2, h2), b].map(pair), pal.light, pal.light, 0.6);
      const grassy = pal.kind === "forest";
      const wall = pal.kind === "river" ? side < 0 ? "#879b8f" : "#6e877f" : grassy ? blendColor(pal.green, pal.rock, 0.6) : side < 0 ? pal.rock : pal.deep;
      r.poly([a, b, base2, base1].map(pair), wall, wall, 0.6);
      if (pal.kind === "river") {
        const cap1 = r.p(e1, z1, h1 - 0.24),
          cap2 = r.p(e2, z2, h2 - 0.24);
        r.poly([a, b, cap2, cap1].map(pair), blendColor(pal.light, pal.green, 0.48));
        const foot1 = r.p(e1 - side * pr1.slope * 0.6, z1, -pr1.depth + 1),
          foot2 = r.p(e2 - side * pr2.slope * 0.6, z2, -pr2.depth + 1);
        r.poly([foot1, foot2, base2, base1].map(pair), side < 0 ? "#708d82" : "#5d7d75", side < 0 ? "#708d82" : "#5d7d75", 0.6);
      }
      if (grassy) {
        const m1 = r.p(e1 - side * pr1.slope * 0.44, z1, h1 - (h1 + pr1.depth) * 0.45),
          m2 = r.p(e2 - side * pr2.slope * 0.44, z2, h2 - (h2 + pr2.depth) * 0.45);
        const grass = blendColor(pal.light, pal.green, 0.42);
        r.poly([a, b, m2, m1].map(pair), grass, grass, 0.6);
        r.line([pair(a), pair(b)], blendColor(pal.green, pal.light, 0.55), Math.max(0.6, a.s * 0.06));
      } else if (pal.kind !== "river") {
        for (const f of [0.24, 0.48, 0.72]) {
          const band1 = r.p(e1 - side * pr1.slope * f, z1, h1 - (h1 + pr1.depth) * f),
            band2 = r.p(e2 - side * pr2.slope * f, z2, h2 - (h2 + pr2.depth) * f);
          r.line([pair(band1), pair(band2)], blendColor(pal.rock, pal.light, f === 0.48 ? 0.34 : 0.15), Math.max(0.4, a.s * 0.025));
        }
      }
    }
    function outcrop(r, z, side) {
      const base = terrainHeight(z),
        x = side * (bankEdge(z) + 2.6),
        w = 1.8,
        h = 2.8 + Math.floor(z / 18) % 3 * 0.9,
        depth = 7,
        pal = paletteAt(z);
      const p = (xx, zz, hh) => r.p(xx, zz - r.distance, hh);
      const a = p(x - w, z, base + h),
        b = p(x - w * 0.3, z, base + h + 0.35),
        e = p(x + w * 0.7, z, base + h - 0.15),
        f = p(x + w, z + 1.3, base + h - 0.45),
        g = p(x + w * 0.8, z + depth, base + h - 0.25),
        j = p(x - w * 0.9, z + depth, base + h);
      const lowL = p(x - w, z, base),
        lowR = p(x + w * 0.82, z, base),
        lowFar = p(x + w * 0.9, z + depth, terrainHeight(z + depth));
      const ledge1 = p(x + w * 0.7, z + 0.1, base + h - 1.3),
        ledge2 = p(x + w, z + 0.1, base + h - 1.7),
        ledge3 = p(x + w * 0.6, z, base + 0.5);
      r.poly([a, b, e, f, ledge1, ledge2, ledge3, lowR, lowL].map(pair), pal.rock);
      r.poly([f, g, lowFar, lowR, ledge3, ledge2, ledge1].map(pair), pal.deep);
      r.poly([a, b, e, f, g, j].map(pair), pal.light);
      const n = p(x - 0.35, z + 0.02, base + h + 0.1),
        m = p(x + 0.2, z + 0.01, base + h - 1.3),
        v = p(x - 0.5, z + 0.01, base + 0.5);
      r.poly([a, n, m, v, lowL].map(pair), pal.light);
      r.poly([m, p(x + w * 0.55, z + 0.01, base + h - 1.4), ledge2, p(x + 0.05, z + 0.01, base + h - 1.8)].map(pair), pal.light);
    }
    function lamp(r, z) {
      const side = Math.floor(z / 12) % 2 ? 1 : -1,
        x = side * 1.5,
        p = r.p(x, z - r.distance, 0),
        top = r.p(x, z - r.distance, 1.25);
      r.quad(x - 0.12, x + 0.12, z - r.distance - 0.1, z - r.distance + 0.1, 0.015, "#73543e");
      r.line([pair(p), pair(top)], "#8e704d", Math.max(0.7, p.s * 0.055));
      r.ellipse(top.x, top.y, p.s * 0.09, p.s * 0.11, "#f4d795");
    }
    function park(r, z) {
      const ground = terrainHeight(z),
        p = r.p(-13, z - r.distance, ground + 5.75),
        s = p.s;
      r.ferris(p.x, p.y, s * 4.6);
      const base = r.p(-13, z - r.distance, ground);
      r.line([[base.x - s * 4, base.y], [base.x + s * 4, base.y]], "#94734b", s * 0.13);
      const q = r.p(-7, z + 6 - r.distance, terrainHeight(z + 6)),
        c = r.ctx;
      c.save();
      c.translate(q.x, q.y);
      c.scale(q.s, q.s);
      r.poly([[-1.4, 0], [1.4, 0], [1.4, -2.1], [-1.4, -2.1]], "#cca279");
      r.poly([[-1.8, -2.1], [0, -3.5], [1.8, -2.1]], "#ba6348");
      c.restore();
    }
    function worldBackground(r) {
      const c = r.ctx,
        d = r.distance,
        pal = paletteAt(d),
        stage = stageAt(d);
      const sky = c.createLinearGradient(0, -r.oy, 0, 245);
      sky.addColorStop(0, pal.sky);
      sky.addColorStop(1, blendColor(pal.sky, pal.light, 0.25));
      c.fillStyle = sky;
      c.fillRect(-r.ox, -r.oy, r.vw, r.vh);
      const shift = -roadSlope(d) * 35 - Math.sin(d / 450) * 15;
      const blend = d < 240 ? 1 : smooth(d % 240 / 42),
        warm = stage.kind === "arches" ? blend : stageAt(Math.max(0, d - 240)).kind === "arches" ? 1 - blend : 0;
      for (let k = Math.floor((-r.ox - 180) / 260); k < (570 + r.ox) / 260; k++) cloud(r, k * 260 + 85 + Math.sin(r.time * 0.035 + k) * 10, 68 + k % 2 * 20, 0.72 + k % 3 * 0.12, warm, Math.abs(k));
      if (blend < 1) {
        c.save();
        c.globalAlpha = 1 - blend;
        const prev = stageAt(Math.max(0, d - 240));
        distantLandscape(r, prev, prev.kind, shift);
        c.restore();
      }
      c.save();
      c.globalAlpha = blend;
      distantLandscape(r, pal, stage.kind, shift);
      c.restore();
      c.fillStyle = pal.floor;
      c.fillRect(-r.ox, 217, r.vw, 598 + r.oy);
      for (let z = 174; z > -3; z -= 3) {
        const absolute = d + Math.max(z, 0),
          col = paletteAt(absolute),
          pr = landProfile(absolute),
          bed = -pr.depth - 0.02;
        const pr2 = landProfile(d + Math.max(z - 3, 0)),
          bed2 = -pr2.depth - 0.02;
        r.poly([r.p(-1200, z, bed), r.p(1200, z, bed), r.p(1200, z - 3, bed2), r.p(-1200, z - 3, bed2)].map(pair), col.floor);
        r.poly([r.p(-pr.water, z, bed + 0.08), r.p(pr.water, z, bed + 0.08), r.p(pr2.water, z - 3, bed2 + 0.08), r.p(-pr2.water, z - 3, bed2 + 0.08)].map(pair), col.water);
      }
      for (let i = Math.floor(d / 5); i < (d + 110) / 5; i++) {
        const absolute = i * 5,
          z = absolute - d,
          pr = landProfile(absolute),
          kind = stageAt(absolute).kind;
        if (z < -0.5 || ["mine", "arches"].includes(kind)) continue;
        for (const side of [-1, 1]) {
          const x = side * (pr.water * 0.6 + Math.sin(i * 1.7 + r.time * 0.4) * pr.water * 0.1),
            a = r.p(x, z, -pr.depth + 0.08),
            b = r.p(x + side * pr.water * 0.19, z + 0.25, -pr.depth + 0.08);
          r.line([pair(a), pair(b)], blendColor(pal.water, "#e3eee1", 0.63), Math.max(0.5, a.s * 0.018));
        }
      }
      const cave = caveAmount(d);
      if (cave > 0) {
        const main = r.ctx,
          layer = r.caveLayer,
          ratio = r.ratio || 1,
          lh = 214 + r.oy;
        let roof = main;
        if (layer) {
          const w = Math.ceil(r.vw * ratio),
            h = Math.ceil(lh * ratio);
          if (layer.width !== w || layer.height !== h) {
            layer.width = w;
            layer.height = h;
          }
          roof = layer.getContext("2d");
          roof.setTransform(ratio, 0, 0, ratio, r.ox * ratio, r.oy * ratio);
          r.ctx = roof;
        }
        roof.save();
        roof.globalAlpha = layer ? 1 : cave;
        roof.fillStyle = "#453b32";
        roof.fillRect(-r.ox, -r.oy, r.vw, lh);
        caveRoof(r, shift);
        roof.restore();
        r.ctx = main;
        main.save();
        main.globalAlpha = cave;
        if (layer) main.drawImage(layer, -r.ox, -r.oy, r.vw, lh);
        for (let z = 100; z > -3; z -= 3) strip(r, -1200, 1200, z, z - 3, -0.35, pal.floor);
        main.restore();
      }
    }
    function worldScenery(r) {
      const d = r.distance,
        c = r.ctx;
      const first = Math.floor((d - 3) / 3),
        last2 = Math.ceil((d + 180) / 3);
      for (let i = last2; i >= first; i--) {
        const z = i * 3,
          z1 = z - d,
          near = Math.max(-2.5, z1),
          far = z1 + 3;
        if (far <= -2.5) continue;
        const pal = paletteAt(z),
          kind = stageAt(z).kind;
        for (const side of [-1, 1]) terrace(r, side, near, far);
        if (kind === "river") for (const [offset, side] of [[330, -1], [438, 1]]) {
          const center = Math.floor(z / ROUTE_LENGTH) * ROUTE_LENGTH + offset;
          if (z + 3 > center - 12 && z < center + 12) cascade(r, center, side, bankEdge, terrainHeight, landProfile, pal, z, z + 3);
        }
        const gallery = caveAmount(d);
        if (gallery > 0) {
          c.save();
          c.globalAlpha = gallery;
          strip(r, -2.8, 2.8, near, far, -0.35, "#79583d");
          c.restore();
        }
        r.trackSection(near, far, r.idlePose ? r.idlePose.railPhase : d, -landProfile(z).depth - 0.1);
        if (z > 0 && z1 > -2.6 && z1 < 135) {
          if (i % 4 === 0) lamp(r, z);
          for (const side of [-1, 1]) {
            const edge = bankEdge(z),
              x = side * (edge + 0.8),
              h = terrainHeight(z);
            if (kind === "canyon") {
              if (i % 8 === 0) outcrop(r, z + 3, side);
              if (i % 5 === 0) agave(r, x, z, h, 1.2, pal);
              if (i % 9 === 0) boulder(r, side * (edge + 1.7), z, h, 1.5, pal);
            } else if (kind === "river") {
              const fallCenter = Math.floor(z / ROUTE_LENGTH) * ROUTE_LENGTH + (side < 0 ? 330 : 438),
                nearWater = Math.abs(z - fallCenter) < 10;
              if (Math.abs(z - fallCenter) === 9) boulder(r, side * (edge + 2.1), z, h, 2.45, pal, true);
              if (!nearWater) {
                if (i % 4 === 0) broadleaf(r, side * (edge + 2.4), z, h, 2, pal);
                if (i % 6 === 0) boulder(r, side * (edge + 1.45), z, h, 1.35, pal, true);
                if (i % 4 === 1) fern(r, x, z, h, 1.4, pal);
              }
            } else if (kind === "forest") {
              if (i % 3 === 0) {
                pine(r, side * (edge + 4.5), z + 2, terrainHeight(z + 2), 2.2, pal);
                pine(r, side * (edge + 2.2), z + 1, terrainHeight(z + 1), 2.9, pal);
                pine(r, x, z, h, 2.35 + i % 5 / 5, pal);
              }
              if (i % 4 === 0) boulder(r, x, z, h, 0.9, pal, true);
              if (i % 3 === 1) {
                fern(r, side * (edge + 0.25), z, h, 1.5, pal);
                fern(r, side * (edge + 0.9), z + 0.5, terrainHeight(z + 0.5), 0.85, pal);
              }
            } else if (kind === "crystal") {
              if (i % 5 === 0) {
                const size = 2.2 + i % 3 * 0.5;
                crystalCluster(r, side * (edge + size * 0.8 + 0.45), z, h, size, pal);
              }
              if (i % 7 === 2) boulder(r, side * (edge + 1.75), z, h, 1.7, pal);
            } else if (kind === "mine") {
              if (i % 5 === 0) crystalCluster(r, side * (edge + 1.55), z, h, 1.35, pal);
            } else if (kind === "arches") {
              if (i % 12 === (side < 0 ? 1 : 7)) stoneArch(r, side * (edge + 4.15), z, h, 1.7, pal);
              if (i % 7 === 0) boulder(r, side * (edge + 1.3), z, h, 1.2, pal);
              if (i % 6 === 0) agave(r, x, z, h, 1, pal);
            }
          }
          if (z % ROUTE_LENGTH === 36) park(r, z);
        }
      }
      const cave = caveAmount(d);
      if (cave > 0) {
        c.save();
        c.globalAlpha = cave;
        for (let i = Math.ceil((d + 85) / 9); i >= Math.floor((d - 3) / 9); i--) {
          const ahead = i * 9 - d;
          if (ahead < -2.6) continue;
          const a = r.p(-2.5, ahead, -0.35),
            b = r.p(2.5, ahead, -0.35),
            ta = r.p(-2.5, ahead, 6.8),
            tb = r.p(2.5, ahead, 6.8),
            s = a.s;
          for (const side of [-1, 1]) r.quad(side * 2.5 - 0.18, side * 2.5 + 0.18, ahead - 0.16, ahead + 0.16, -0.34, "#594332");
          r.line([pair(a), pair(ta), pair(tb), pair(b)], "#a87d50", s * 0.24);
          r.line([pair(a), pair(ta), pair(tb)], "#d1aa74", s * 0.065);
          for (const p of [ta, tb]) {
            r.ellipse(p.x, p.y, s * 0.13, s * 0.13, "#554b3c");
            r.ellipse(p.x, p.y, s * 0.045, s * 0.045, "#bcab8b");
          }
          for (const side of [-1, 1]) {
            r.line([pair(r.p(side * 2.5, ahead, 5.3)), pair(r.p(side * 1.1, ahead, 6.8))], "#8d6948", s * 0.16);
            const p = r.p(side * 2.35, ahead, 4.2);
            r.line([[p.x, p.y - s * 0.5], [p.x, p.y]], "#302d28", s * 0.05);
            r.poly([[p.x - s * 0.13, p.y], [p.x + s * 0.13, p.y], [p.x + s * 0.13, p.y + s * 0.32], [p.x - s * 0.13, p.y + s * 0.32]], "#f5d28a");
          }
        }
        c.restore();
      }
    }
    function worldDiagnostics(r) {
      const d = r.distance;
      return {
        cameraDistance: d,
        heading: roadSlope(d),
        theme: stageAt(d).name,
        caveAmount: caveAmount(d),
        viewport: {
          width: r.vw,
          height: r.vh
        },
        terrainSegments: Math.ceil(153 / 3) * 2,
        anchors: Array.from({
          length: 8
        }, (_, i) => {
          const z = (Math.floor(d / 12) + i + 1) * 12;
          return {
            z,
            treeRootHeight: terrainHeight(z),
            surfaceHeight: terrainHeight(z),
            lampX: 1.5,
            lampHeight: 0,
            sleeperEdge: 1.6
          };
        })
      };
    }

    // renderer.js
    var C = {
      sky: "#8fb8cc",
      cloud: "#f7e4bc",
      cream: "#f1d6a5",
      sand: "#dfb681",
      peach: "#df9871",
      brick: "#bd6144",
      rust: "#a34e35",
      dark: "#6a4532",
      deep: "#47382b",
      river: "#75b8c9",
      pine: "#657656",
      pineDark: "#435e49",
      rail: "#d1c9b5"
    };
    var Renderer = class {
      constructor(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext("2d", {
          alpha: false
        });
        this.w = 390;
        this.h = 598;
        this.fx = [];
        this.paths = /* @__PURE__ */new Map();
        this.time = 0;
        this.distance = 0;
        this.x = 0;
        this.standbyOnly = false;
        this.idlePose = null;
        this.reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
        this.caveLayer = document.createElement("canvas");
        this.texture = document.createElement("canvas");
        this.texture.width = 390;
        this.texture.height = 598;
        let t = this.texture.getContext("2d");
        let seed = 1829;
        for (let i = 0; i < 1e4; i++) {
          seed = seed * 16807 % 2147483647;
          let x = seed % 390;
          seed = seed * 16807 % 2147483647;
          let y = seed % 598;
          t.fillStyle = i % 2 ? "#fff" : "#583c25";
          t.globalAlpha = 0.035;
          t.fillRect(x, y, 1, 1);
        }
        this.resize();
      }
      resize() {
        const rect = this.canvas.getBoundingClientRect(),
          ratio = Math.min(window.devicePixelRatio || 1, 2);
        this.scale = Math.min(rect.width / 390, rect.height / 598);
        this.vw = rect.width / this.scale;
        this.vh = rect.height / this.scale;
        this.ox = (this.vw - 390) / 2;
        this.oy = (this.vh - 598) / 2;
        this.canvas.width = Math.round(rect.width * ratio);
        this.canvas.height = Math.round(rect.height * ratio);
        this.ratio = ratio * this.scale;
        document.getElementById("game").style.setProperty("--ui-scale", this.scale);
        document.getElementById("game").style.setProperty("--ui-left", `${rect.width / 2 - 195 * this.scale}px`);
        document.getElementById("game").style.setProperty("--ui-top", `${rect.height / 2 - 299 * this.scale}px`);
      }
      poly(points, fill, stroke, width = 1) {
        const c = this.ctx;
        c.beginPath();
        points.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y));
        c.closePath();
        if (fill) {
          c.fillStyle = fill;
          c.fill();
        }
        if (stroke) {
          c.strokeStyle = stroke;
          c.lineWidth = width;
          c.stroke();
        }
      }
      line(points, color, width = 1) {
        let c = this.ctx;
        c.beginPath();
        points.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y));
        c.strokeStyle = color;
        c.lineWidth = width;
        c.lineCap = "round";
        c.lineJoin = "round";
        c.stroke();
      }
      ellipse(x, y, rx, ry, fill) {
        let c = this.ctx;
        c.beginPath();
        c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
        c.fillStyle = fill;
        c.fill();
      }
      path(d, fill, stroke, width = 1) {
        let p = this.paths.get(d);
        if (!p) {
          p = new Path2D(d);
          if (this.paths.size > 512) this.paths.clear();
          this.paths.set(d, p);
        }
        let c = this.ctx;
        if (fill) {
          c.fillStyle = fill;
          c.fill(p);
        }
        if (stroke) {
          c.strokeStyle = stroke;
          c.lineWidth = width;
          c.stroke(p);
        }
      }
      curve(z) {
        return roadX(this.distance + z) - roadX(this.distance) - roadSlope(this.distance) * z;
      }
      p(x, z, height = 0) {
        const scale = 330 / (Math.max(z, -2.6) + 4);
        return {
          x: 195 + (x + this.curve(z)) * scale - this.x * 5 * Math.min(1, Math.max(0, z / 20)),
          y: 166 + (3.95 - height) * scale,
          s: scale
        };
      }
      quad(x1, x2, z1, z2, height, fill) {
        const pts = [this.p(x1, z1, height), this.p(x2, z1, height), this.p(x2, z2, height), this.p(x1, z2, height)];
        this.poly(pts.map(p => [p.x, p.y]), fill);
      }
      star(x, y, r, angle = 0) {
        const pts = [];
        for (let i = 0; i < 10; i++) {
          let a = -Math.PI / 2 + i * Math.PI / 5 + angle;
          let rad = i % 2 ? r * 0.47 : r;
          pts.push([x + Math.cos(a) * rad, y + Math.sin(a) * rad]);
        }
        this.poly(pts, "#f8d869", "#e3ab46", Math.max(0.5, r * 0.045));
        this.poly([[x - r * 0.1, y - r * 0.6], [x - r * 0.3, y + r * 0.08], [x + r * 0.38, y - r * 0.06], [x, y + r * 0.22]], "#ffefac");
      }
      tree(x, y, s, shade = 0) {
        const c = this.ctx;
        c.save();
        c.translate(x, y);
        c.scale(s, s);
        this.poly([[-2, 0], [2, 0], [1, -41], [-1, -41]], "#775239");
        this.poly([[-18, -4], [0, -66], [20, -4]], shade ? C.pineDark : C.pine);
        this.poly([[0, -66], [2, -4], [20, -4]], shade ? "#374f40" : "#4f674d");
        this.poly([[-14, -28], [0, -80], [15, -28]], shade ? "#53684b" : "#73815a");
        this.poly([[0, -80], [0, -28], [15, -28]], shade ? "#405a44" : "#526b4e");
        c.restore();
      }
      ferris(x, y, r) {
        const c = this.ctx;
        c.save();
        c.translate(x, y);
        this.poly([[-r * 0.5, r * 1.25], [0, -7], [r * 0.52, r * 1.25], [r * 0.42, r * 1.25], [0, 10], [-r * 0.38, r * 1.25]], "#b56c42");
        this.line([[-r * 0.6, r * 1.23], [r * 0.6, r * 1.23]], "#875c3d", 3);
        c.beginPath();
        c.arc(0, 0, r, 0, Math.PI * 2);
        c.lineWidth = 4;
        c.strokeStyle = "#d49e61";
        c.stroke();
        c.beginPath();
        c.arc(0, 0, r - 3, 0, Math.PI * 2);
        c.lineWidth = 1;
        c.strokeStyle = "#fae5b9";
        c.stroke();
        for (let i = 0; i < 12; i++) {
          let a = i * Math.PI / 6 + this.time * 0.06;
          let px = Math.cos(a) * r,
            py = Math.sin(a) * r;
          this.line([[0, 0], [px, py]], i % 2 ? "#f1d3a1" : "#cd8d52", 1.5);
          this.line([[px, py], [px, py + 7]], "#b27849", 1);
          this.poly([[px - 5, py + 5], [px + 5, py + 5], [px + 4, py + 13], [px - 4, py + 13]], i % 3 === 0 ? "#c26741" : "#e2b67a");
          this.poly([[px - 5, py + 5], [px + 5, py + 5], [px + 4, py + 7], [px - 4, py + 7]], "#f7dfb0");
        }
        this.ellipse(0, 0, 5, 5, "#f6d6a1");
        this.ellipse(0, 0, 2.5, 2.5, "#ba7345");
        c.restore();
      }
      background() {
        worldBackground(this);
      }
      rock(x, y, s, variant = 0) {
        let c = this.ctx;
        c.save();
        c.translate(x, y);
        c.scale(s, s);
        this.poly([[-21, 0], [-18, -27], [-7, -39], [12, -38], [24, -13], [18, 2]], variant ? "#c58059" : "#d29c72");
        this.poly([[-18, -27], [-7, -39], [12, -38], [6, -21], [-1, -1], [-21, 0]], variant ? "#e5ac74" : "#e8c295");
        this.poly([[6, -21], [12, -38], [24, -13], [18, 2], [-1, -1]], variant ? "#a35f43" : "#b57c58");
        c.restore();
      }
      scenery() {
        worldScenery(this);
      }
      diagnostics() {
        return {
          ...worldDiagnostics(this),
          visibleObstacles: this.visibleObstacles || [],
          standby: this.idlePose ? {
            ...this.idlePose,
            riders: 2,
            cartCount: 1
          } : null
        };
      }
      setStandby(value) {
        this.standbyOnly = Boolean(value);
      }
      trackSection(near, far, phase, bed) {
        const worldNear = this.distance + near,
          worldFar = this.distance + far;
        for (let n = Math.ceil((phase + near) / 6); n * 6 < phase + far; n++) {
          const z = n * 6 - phase;
          if (z < -2.5) continue;
          const a = this.p(-1.42, z, -0.16),
            b = this.p(1.42, z, -0.16),
            al = this.p(-1.42, z, bed),
            bl = this.p(1.42, z, bed),
            w = Math.max(0.5, a.s * 0.085);
          this.line([[a.x, a.y], [al.x, al.y]], "#896544", w);
          this.line([[b.x, b.y], [bl.x, bl.y]], "#684d36", w);
          this.line([[a.x, a.y], [bl.x, bl.y]], "#a17a50", Math.max(0.5, a.s * 0.055));
        }
        this.quad(-1.57, 1.57, near, far, -0.12, "#795139");
        for (let n = Math.floor((phase + near) / 1.65); n * 1.65 < phase + far; n++) {
          const z = n * 1.65 - phase,
            a = Math.max(near, z),
            b = Math.min(far, z + 0.2);
          if (b > a) {
            this.quad(-1.6, 1.6, a, b, 0, "#bc895a");
            this.quad(-1.6, 1.6, a, Math.min(b, a + 0.04), 0.012, "#dda573");
          }
        }
        for (let z = far; z > near; z -= 0.6) {
          const end = Math.max(near, z - 0.6);
          for (const x of [-1.18, 1.18]) {
            this.quad(x - 0.065, x + 0.065, end, z, 0.08, "#51473a");
            this.quad(x - 0.07, x + 0.03, end, z, 0.14, C.rail);
            this.quad(x - 0.055, x - 0.025, end, z, 0.15, "#f8e5bc");
          }
        }
      }
      pickup(item, sim2) {
        const z = item.z - sim2.distance;
        if (item.type === "star") {
          if (item.done || z < -1 || z > 75) return;
          const p2 = this.p(item.x, z, 0.95),
            radius = Math.min(20, p2.s * 0.22);
          this.ellipse(p2.x, p2.y + radius * 0.9, radius * 0.4, radius * 0.13, "#7b59352c");
          this.star(p2.x, p2.y + Math.sin(this.time * 3 + item.id) * radius * 0.12, radius, Math.sin(this.time * 2 + item.id) * 0.12);
          return;
        }
        const draw = obstacleProjection(this, item);
        if (!draw.visible) return;
        this.visibleObstacles.push({
          id: item.id,
          type: item.type,
          ahead: z,
          done: item.done,
          bounds: draw.bounds
        });
        const p = draw.p;
        this.ellipse(p.x, p.y + 0.025 * p.s, p.s * 0.55, p.s * 0.075, "#4a382947");
        this.obstacle(item, p);
      }
      obstacle(item, p) {
        const c = this.ctx,
          spec = obstacleSpec(item.type),
          w = spec.radius,
          h = spec.height;
        c.save();
        c.translate(p.x, p.y);
        c.scale(p.s, p.s);
        if (item.type === "low-barrier") {
          for (const x of [-0.35, 0.35]) {
            this.poly([[x - 0.11, 0], [x + 0.12, 0], [x + 0.09, -0.055], [x - 0.08, -0.055]], "#5d5345");
            this.poly([[x - 0.045, -0.05], [x + 0.045, -0.05], [x + 0.045, -h + 0.08], [x - 0.045, -h + 0.08]], "#8f6746");
            this.poly([[x - 0.045, -0.05], [x - 0.014, -0.05], [x - 0.014, -h + 0.08], [x - 0.045, -h + 0.08]], "#bc9464");
            this.poly([[x - 0.06, -0.06], [x + 0.055, -0.06], [x + 0.055, -0.15], [x - 0.06, -0.15]], "#655b4a");
          }
          this.poly([[-w, -h + 0.035], [-w + 0.04, -h], [w - 0.035, -h], [w, -h + 0.035], [w, -h + 0.3], [w - 0.035, -h + 0.335], [-w + 0.035, -h + 0.335], [-w, -h + 0.3]], "#946640");
          this.poly([[-w, -h + 0.035], [-w + 0.04, -h], [w - 0.035, -h], [w, -h + 0.035], [w - 0.035, -h + 0.064], [-w + 0.04, -h + 0.064]], "#e5be7f");
          this.poly([[-w + 0.035, -h + 0.064], [w - 0.035, -h + 0.064], [w - 0.035, -h + 0.285], [-w + 0.035, -h + 0.285]], "#edcf91");
          c.save();
          c.beginPath();
          c.rect(-w + 0.07, -h + 0.075, w * 2 - 0.14, 0.195);
          c.clip();
          for (let x = -w - 0.12; x < w; x += 0.3) this.poly([[x, -h + 0.075], [x + 0.105, -h + 0.075], [x + 0.235, -h + 0.27], [x + 0.13, -h + 0.27]], "#ad6142");
          c.restore();
          this.line([[-w + 0.04, -h + 0.3], [w - 0.04, -h + 0.3]], "#bc8b54", 0.022);
          for (const x of [-w + 0.055, w - 0.055]) {
            this.poly([[x - 0.027, -h + 0.065], [x + 0.027, -h + 0.065], [x + 0.027, -h + 0.285], [x - 0.027, -h + 0.285]], "#6b6050");
            if (p.s > 24) for (const y of [-h + 0.1, -h + 0.25]) {
              this.ellipse(x, y, 0.012, 0.012, "#d0c4a7");
              this.ellipse(x + 3e-3, y + 4e-3, 5e-3, 5e-3, "#6b6050");
            }
          }
        } else {
          for (const x of [-0.42, 0.42]) {
            this.poly([[x - 0.065, 0], [x + 0.065, 0], [x + 0.065, -h], [x - 0.065, -h]], "#655a46");
            this.poly([[x - 0.065, -0.04], [x - 0.035, -0.04], [x - 0.035, -h + 0.02], [x - 0.065, -h + 0.02]], "#a89b78");
            this.poly([[x - 0.08, 0], [x + 0.08, 0], [x + 0.07, -0.105], [x - 0.07, -0.105]], "#594f40");
          }
          const top = -h + 0.12,
            bottom = -0.22;
          this.poly([[-w, top + 0.04], [-w + 0.035, top], [w - 0.035, top], [w, top + 0.04], [w, bottom - 0.035], [w - 0.035, bottom], [-w + 0.035, bottom], [-w, bottom - 0.035]], "#977046");
          for (let j = 0; j < 7; j++) {
            const y = top + 0.055 + j * (bottom - top - 0.11) / 7,
              hh = (bottom - top - 0.11) / 7 - 0.014;
            this.poly([[-w + 0.035, y], [w - 0.035, y], [w - 0.035, y + hh], [-w + 0.035, y + hh]], j % 2 ? "#d4b478" : "#ddbf85");
            if (p.s > 30) this.line([[-w + 0.1, y + hh * 0.65], [-0.16, y + hh * 0.68], [0.06, y + hh * 0.62]], "#bc995f", 9e-3);
          }
          c.save();
          c.beginPath();
          c.rect(-w + 0.075, top + 0.075, w * 2 - 0.15, bottom - top - 0.15);
          c.clip();
          for (let x = -1.5; x < 1.5; x += 0.59) this.poly([[x, top], [x + 0.19, top], [x + 1.01, bottom], [x + 0.82, bottom]], "#a85d42");
          c.restore();
          for (const y of [top + 0.035, bottom - 0.05]) {
            this.line([[-w + 0.025, y], [w - 0.025, y]], "#e9cb91", 0.045);
            for (const x of [-w + 0.075, w - 0.075]) {
              this.poly([[x - 0.035, y - 0.035], [x + 0.035, y - 0.035], [x + 0.035, y + 0.035], [x - 0.035, y + 0.035]], "#74664b");
              this.ellipse(x, y, 0.013, 0.013, "#d7cbb2");
            }
          }
        }
        c.restore();
      }
      cart(sim2) {
        const c = this.ctx,
          idle = this.idlePose;
        const pos = this.p(idle ? idle.x : sim2.playerX, idle ? idle.z : 0, idle ? 0 : sim2.jumpHeight);
        const bob = idle ? idle.bob : sim2.status === "running" ? Math.sin(sim2.distance * 6) * 0.8 : 0;
        const bump = !idle && sim2.shake > 0 ? Math.sin(this.time * 43) * sim2.shake * 5 : 0;
        if (!idle) {
          const ground = this.p(sim2.playerX, 0);
          this.ellipse(ground.x, ground.y + 18, 68 - sim2.jumpHeight * 10, 8 - sim2.jumpHeight * 1.8, "#382b2338");
        }
        c.save();
        c.translate(pos.x + bump, pos.y + bob);
        c.rotate(idle ? idle.lean : sim2.lean);
        c.scale(idle ? idle.scale : CART_SCALE, idle ? idle.scale : CART_SCALE);
        if (idle) this.ellipse(0, 26, 101, 12, "#382b2340");
        this.poly([[-82, -17], [84, -17], [91, 19], [-90, 19]], "#493b2f");
        for (let x of [-91, 80]) {
          this.path(`M${x} -12 q-9 0 -10 12 v16 q1 10 10 10 h8 v-37z`, "#493d35");
          this.path(`M${x + 1} -7 v30`, "", "#796350", 4);
        }
        if (idle) {
          for (const x of [-94, 85]) {
            c.save();
            c.translate(x, 8);
            c.scale(0.55, 1);
            this.ellipse(0, 0, 10, 14, "#786454");
            for (let j = 0; j < 3; j++) {
              const a = idle.wheelAngle + j * Math.PI / 3;
              this.line([[Math.cos(a) * -8, Math.sin(a) * -12], [Math.cos(a) * 8, Math.sin(a) * 12]], "#c0a680", 2);
            }
            this.ellipse(0, 0, 2.2, 2.6, "#493d35");
            c.restore();
          }
        }
        this.poly([[-85, -83], [-65, -128], [63, -128], [88, -82], [77, 3], [-76, 3]], "#853a27");
        this.poly([[-73, -88], [-58, -117], [57, -117], [75, -87], [62, -37], [-63, -37]], "#3d372c");
        this.poly([[-85, -83], [-65, -128], [-57, -125], [-70, -80], [-76, -8], [-86, -13]], "#cb6546");
        this.poly([[76, -83], [63, -128], [72, -125], [89, -82], [85, -7], [75, 0]], "#dd7c51");
        c.save();
        if (idle) {
          c.translate(0, idle.ridersBob);
          c.rotate(idle.ridersLean);
        }
        drawAiRiders(c);
        c.restore();
        this.line([[-69, -92], [73, -92]], "#282f2b", 6);
        this.poly([[-86, -81], [89, -81], [76, 10], [-77, 10]], "#aa4932");
        this.poly([[-86, -81], [89, -81], [83, -71], [-82, -71]], "#cf6443");
        this.poly([[-82, -47], [84, -47], [80, -17], [-79, -17]], "#dec5a0");
        this.poly([[-81, -43], [83, -43], [82, -38], [-80, -38]], "#ebd5b2");
        this.poly([[-86, -81], [-72, -80], [-64, 12], [-77, 10]], "#65483b");
        this.poly([[63, -81], [77, -81], [68, 11], [54, 12]], "#60483b");
        for (let [x, y] of [[-77, -67], [-70, -6], [69, -67], [62, -6]]) this.ellipse(x, y, 2.8, 3.1, "#947d65");
        this.line([[-77, 11], [75, 11]], "#6e3426", 3);
        c.restore();
      }
      burst(x, type) {
        const p = this.p(x, 0, 0.95);
        for (let i = 0; i < (type === "collect" ? 12 : 6); i++) {
          const a = i * 2.4;
          this.fx.push({
            x: p.x,
            y: p.y,
            vx: Math.cos(a) * 45,
            vy: -35 - Math.sin(a) * 35,
            life: 1,
            type
          });
        }
      }
      render(sim2, dt) {
        this.visibleObstacles = [];
        this.time += dt;
        this.idlePose = sim2.status === "ready" || this.standbyOnly ? standbyPose(this.time, this.reducedMotion.matches) : null;
        this.distance = this.idlePose ? 0 : sim2.distance;
        this.x = this.idlePose ? 0 : sim2.playerX;
        const c = this.ctx;
        c.setTransform(this.ratio, 0, 0, this.ratio, this.ox * this.ratio, this.oy * this.ratio);
        this.background();
        this.scenery();
        if (!this.idlePose) {
          for (let i = sim2.items.length - 1; i >= 0; i--) if (sim2.items[i].z >= sim2.distance) this.pickup(sim2.items[i], sim2);
        }
        this.cart(sim2);
        if (!this.idlePose) {
          for (let i = sim2.items.length - 1; i >= 0; i--) if (sim2.items[i].z < sim2.distance) this.pickup(sim2.items[i], sim2);
        }
        for (const f of this.fx) {
          f.life -= dt * 1.8;
          f.x += f.vx * dt;
          f.y += f.vy * dt;
          f.vy += 60 * dt;
          if (f.life > 0 && !this.idlePose) {
            c.globalAlpha = f.life;
            if (f.type === "collect") this.star(f.x, f.y, 3 * f.life);else this.ellipse(f.x, f.y, 3, 3, "#d5ab7a");
          }
        }
        this.fx = this.fx.filter(f => f.life > 0);
        c.globalAlpha = 1;
        c.drawImage(this.texture, -this.ox, -this.oy, this.vw, this.vh);
      }
    };

    // input.js
    var Input = class {
      constructor(canvas, onAction) {
        Object.assign(this, {
          canvas,
          onAction,
          keys: /* @__PURE__ */new Set(),
          dragX: 0,
          pointer: null,
          manual: false
        });
        for (const type of ["keydown", "keyup"]) window.addEventListener(type, e => {
          if (e.target?.closest?.("button,input,select,textarea")) return;
          if (["ArrowLeft", "ArrowRight", "ArrowUp", "a", "d", "A", "D", " ", "r", "R", "p", "P", "Escape"].includes(e.key)) {
            e.preventDefault();
            this.key(type, e.key, e.repeat);
          }
        });
        canvas.addEventListener("pointerdown", e => {
          if (this.pointer !== null || e.button !== void 0 && e.button !== 0) return;
          const current = this.value();
          this.pointer = e.pointerId;
          this.manual = true;
          this.startX = e.clientX;
          this.startY = e.clientY ?? 0;
          this.startValue = current;
          this.dragX = current;
          this.tapAt = performance.now();
          this.tapMoved = false;
          canvas.setPointerCapture(e.pointerId);
          canvas.focus({
            preventScroll: true
          });
        });
        canvas.addEventListener("pointermove", e => {
          if (e.pointerId !== this.pointer) return;
          const dx = e.clientX - this.startX,
            dy = (e.clientY ?? 0) - this.startY;
          if (Math.hypot(dx, dy) > 10) this.tapMoved = true;
          if (this.tapMoved) this.dragX = clampInput(this.startValue + dx / canvas.getBoundingClientRect().width * 4);
        });
        const release = e => {
          if (e.pointerId !== this.pointer) return;
          this.pointer = null;
          if (e.type === "pointerup" && !this.tapMoved && performance.now() - this.tapAt < 400) this.onAction("jump");
        };
        for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) canvas.addEventListener(event, release);
        window.addEventListener("blur", () => this.clear());
        document.addEventListener("visibilitychange", () => {
          if (document.hidden) this.clear();
        });
      }
      key(type, key, repeat = false) {
        const k = key.toLowerCase();
        if (type === "keydown") {
          if (["arrowleft", "arrowright", "a", "d"].includes(k)) {
            this.manual = false;
            this.dragX = 0;
          }
          if (!repeat && !this.keys.has(k)) {
            if ([" ", "arrowup"].includes(k)) this.onAction("jump");else if (["p", "escape"].includes(k)) this.onAction("pause");else if (k === "r") this.onAction(k);
          }
          this.keys.add(k);
        } else this.keys.delete(k);
      }
      value() {
        if (this.pointer !== null || this.manual) return this.dragX;
        const left = this.keys.has("arrowleft") || this.keys.has("a"),
          right = this.keys.has("arrowright") || this.keys.has("d");
        if (left || right) return Number(right) - Number(left);
        return 0;
      }
      clear() {
        this.keys.clear();
        this.pointer = null;
        this.manual = false;
        this.dragX = 0;
      }
      reset() {
        this.clear();
      }
    };

    // audio.js
    var Sound = class {
      constructor() {
        this.enabled = false;
        this.ctx = null;
      }
      async toggle() {
        if (!this.ctx) {
          const Audio = window.AudioContext || window.webkitAudioContext;
          if (!Audio) return false;
          this.ctx = new Audio();
        }
        this.enabled = !this.enabled;
        if (this.enabled) await this.ctx.resume();else await this.ctx.suspend();
        return this.enabled;
      }
      tone(freq, duration = 0.16, volume = 0.045) {
        if (!this.enabled || !this.ctx || this.ctx.state !== "running") return;
        const o = this.ctx.createOscillator(),
          g = this.ctx.createGain();
        o.type = "sine";
        o.frequency.value = freq;
        g.gain.setValueAtTime(0, this.ctx.currentTime);
        g.gain.linearRampToValueAtTime(volume, this.ctx.currentTime + 0.015);
        g.gain.exponentialRampToValueAtTime(1e-3, this.ctx.currentTime + duration);
        o.connect(g);
        g.connect(this.ctx.destination);
        o.start();
        o.stop(this.ctx.currentTime + duration + 0.02);
      }
      collect(combo) {
        this.tone([523, 659, 784, 1046][(combo - 1) % 4]);
      }
      bump() {
        this.tone(125, 0.25, 0.06);
      }
      pause() {
        if (this.ctx?.state === "running") this.ctx.suspend();
      }
      resume() {
        if (this.enabled && this.ctx?.state === "suspended") this.ctx.resume();
      }
    };

    // game.js
    var $ = s => document.querySelector(s);
    var sim = new Simulation();
    var renderer = new Renderer($("#scene"));
    var sound = new Sound();
    var lifeIcons = [...document.querySelectorAll("#lives svg")];
    var audioChosen = false;
    var started = false;
    var last = 0;
    var sceneActive = true;
    var statusTimer;
    var viewReady = false;
    var icon = (button, id) => $(button + " use").setAttribute("href", "#icon-" + id);
    function hud() {
      $("#game").dataset.status = sim.status;
      document.body.dataset.state = sim.status === "ready" ? "welcome" : sim.status === "finished" ? "result" : sim.status;
      const showHint = sim.status === "running" && sim.elapsed < 4.5;
      $("#steer-hint").hidden = !showHint;
      if (showHint) $("#steer-hint").style.setProperty("--hint-opacity", Math.min(1, (4.5 - sim.elapsed) / 0.7));
      $("#score").textContent = sim.score;
      $("#distance").textContent = Math.floor(sim.distance);
      const lives = Math.max(0, 3 - sim.hits);
      if ($("#lives").dataset.lives !== String(lives)) {
        $("#lives").dataset.lives = lives;
        $("#lives").setAttribute("aria-label", `${lives} lives remaining`);
        lifeIcons.forEach((heart, i) => heart.classList.toggle("lost", i >= lives));
      }
      $("#score").style.setProperty("--score-size", `${Math.min(28, 60 / Math.max(1, String(sim.score).length) * 1.7)}px`);
      $("#distance").style.setProperty("--distance-size", `${Math.min(28, 70 / Math.max(1, String(Math.floor(sim.distance)).length) * 1.7)}px`);
    }
    function hideStatus() {
      clearTimeout(statusTimer);
      $("#game-status").hidden = true;
    }
    function announce(text) {
      clearTimeout(statusTimer);
      $("#game-status").textContent = text;
      $("#game-status").hidden = false;
      statusTimer = setTimeout(hideStatus, 4e3);
    }
    function syncSound() {
      icon("#sound", sound.enabled ? "sound" : "muted");
      $("#sound").setAttribute("aria-label", sound.enabled ? "Mute sound" : "Enable sound");
      $("#sound").setAttribute("aria-pressed", String(sound.enabled));
      $("#sound").title = sound.enabled ? "Sound on" : "Sound off";
    }
    async function enableAudio() {
      if (sound.enabled) return;
      try {
        await sound.toggle();
        syncSound();
        if (sound.enabled) sound.tone(659, 0.18, 0.035);
      } catch {
        announce("Sound unavailable");
      }
    }
    function start() {
      if (characterStatus().error) {
        location.reload();
        return;
      }
      if (!viewReady || !characterStatus().ready) return;
      sim.reset(true);
      input.reset();
      renderer.fx = [];
      hideStatus();
      started = true;
      $("#overlay").hidden = true;
      $("#result").hidden = true;
      $("#pause-overlay").hidden = true;
      if (!audioChosen) {
        audioChosen = true;
        enableAudio();
      }
      $("#scene").focus({
        preventScroll: true
      });
      sound.resume();
      hud();
    }
    function pause(force) {
      if (!started || sim.status === "finished") return;
      const shouldPause = force === void 0 ? sim.status === "running" : force;
      if (shouldPause) {
        sim.status = "paused";
        sim.clearFeedback();
        renderer.fx = [];
        input.clear();
        $("#pause-overlay").hidden = false;
        sound.pause();
      } else if (sceneActive) {
        sim.status = "running";
        $("#pause-overlay").hidden = true;
        sound.resume();
        $("#scene").focus({
          preventScroll: true
        });
      }
      hud();
    }
    function finish() {
      sim.clearFeedback();
      renderer.fx = [];
      sound.pause();
      input.clear();
      hideStatus();
      $("#result").hidden = false;
      $("#pause-overlay").hidden = true;
      $("#final-score").textContent = sim.score;
      $("#final-distance").textContent = Math.floor(sim.distance);
      $(".result-metrics").setAttribute("aria-label", `${sim.score} stars collected, ${Math.floor(sim.distance)} meters travelled`);
      $("#restart").focus({
        preventScroll: true
      });
    }
    var input = new Input($("#scene"), key => {
      if (key === "r") start();else if (key === "pause") pause();else if (key === "jump") sim.jump();
    });
    var entryButton = $("#start");
    var entryPointer = null;
    var entryMoved = false;
    entryButton.addEventListener("pointerdown", e => {
      if (e.isPrimary === false || e.button !== 0) return;
      entryMoved = false;
      entryPointer = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY
      };
    });
    entryButton.addEventListener("pointermove", e => {
      if (entryPointer?.id === e.pointerId && Math.hypot(e.clientX - entryPointer.x, e.clientY - entryPointer.y) > 8) entryMoved = true;
    });
    entryButton.addEventListener("pointercancel", () => {
      entryMoved = true;
      entryPointer = null;
    });
    entryButton.addEventListener("pointerup", e => {
      if (entryPointer?.id !== e.pointerId) return;
      const r = entryButton.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) entryMoved = true;
      entryPointer = null;
    });
    entryButton.onclick = e => {
      if (e.detail !== 0 && entryMoved) {
        e.preventDefault();
        return;
      }
      entryMoved = false;
      start();
    };
    $("#restart").onclick = start;
    $("#restart-paused").onclick = start;
    $("#resume").onclick = () => pause(false);
    $("#sound").onclick = async () => {
      audioChosen = true;
      try {
        await sound.toggle();
        syncSound();
        if (sound.enabled) sound.tone(659, 0.18, 0.035);
        if (sim.status === "paused" || sim.status === "finished") sound.pause();
      } catch {
        announce("Sound unavailable");
      }
    };
    window.addEventListener("message", e => {
      if (e.origin !== location.origin || e.source !== parent || e.data?.source !== "minecart-shell") return;
      const {
        type,
        value
      } = e.data;
      if (type === "key") input.key(value.type, value.key);
      if (type === "pause") pause(value);
      if (type === "scene") {
        sceneActive = value === "play";
        if (!sceneActive) pause(true);
      }
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) pause(true);
    });
    window.addEventListener("resize", () => renderer.resize());
    window.MinecartDebug = {
      snapshot: () => ({
        ...sim.snapshot(),
        input: input.value(),
        soundEnabled: sound.enabled,
        audioState: sound.ctx?.state || null,
        fxCount: renderer.fx.length,
        character: characterStatus(),
        world: renderer.diagnostics(),
        loading: window.MinecartBoot.snapshot()
      }),
      version: "28-local-endless-r7-rail"
    };
    window.render_game_to_text = () => JSON.stringify(window.MinecartDebug.snapshot());
    function loop(now) {
      const dt = Math.min((now - last) / 1e3 || 0, 0.1);
      last = now;
      if (sceneActive) {
        let remaining = dt;
        while (remaining > 0) {
          const step = Math.min(remaining, 1 / 60);
          sim.update(step, input.value());
          remaining -= step;
        }
      }
      for (const event of sim.events) {
        if (event.type === "collect") {
          sound.collect(event.combo);
          renderer.burst(event.x, "collect");
        }
        if (event.type === "bump") {
          sound.bump();
          renderer.burst(event.x, "bump");
        }
        if (event.type === "jump") sound.tone(392, 0.14, 0.025);
        if (event.type === "end") finish();
      }
      sim.events = [];
      renderer.render(sim, dt);
      hud();
      requestAnimationFrame(loop);
    }
    $("#start").setAttribute("aria-label", "Loading riders");
    $("#start").setAttribute("aria-busy", "true");
    hud();
    var hostPaused = false;
    function connectReadyHost() {
      const host = window.PlayableHostV1(window, {
        phase: () => sim.status,
        start: () => start(),
        activity: active => {
          document.body.classList.toggle("host-idle", !active);
          renderer.setStandby(!active);
          if (!active && sim.status === "running") {
            hostPaused = true;
            pause(true);
          } else if (active && hostPaused) {
            hostPaused = false;
            pause(false);
          }
        }
      });
      if (host.enabled) document.body.dataset.hosted = "true";
    }
    Promise.all([characterReady, window.MinecartBoot.fontsReady()]).then(() => {
      requestAnimationFrame(now => {
        renderer.render(sim, 0);
        hud();
        viewReady = true;
        $("#start").disabled = false;
        $("#start").setAttribute("aria-label", "Start");
        $("#start").removeAttribute("aria-busy");
        connectReadyHost();
        window.MinecartBoot.reveal();
        last = now;
        requestAnimationFrame(loop);
      });
    }).catch(error => window.MinecartBoot.fail(error));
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
