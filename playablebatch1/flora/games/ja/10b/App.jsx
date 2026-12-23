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
const sceneStyles = `/* print.css */
@font-face{
font-family:FaxPrint;src:url('./assets/SpecialElite-Regular.ttf') format('truetype');font-style:normal;font-weight:400;font-display:swap}

@font-face{
font-family:PrintSerif;src:url('./assets/Fraunces.ttf') format('truetype');font-style:normal;font-weight:100 900;font-display:swap}

:root{
--field:#b6ed24;--paper:#fffbe6;--path:#fff22b;--hot:#ff58a7;--ink:#171912;--on-path:var(--ink);--on-hot:var(--ink);--win:#f9d4e8;--grain:.62;--safe-top:env(safe-area-inset-top,0px);--safe-bottom:env(safe-area-inset-bottom,0px);font-family:Arial,"PingFang SC",sans-serif;color:var(--ink);background:var(--field);font-synthesis:none}

:root[data-palette=violet]{
--field:#ad79d9;--paper:#fff8df;--path:#e1f04b;--hot:#ff69ac;--win:#decbf0;--success-action:#3a204d;--success-action-hover:#4c2c62;--success-label:#fff8ef;--ink:#231528}

:root[data-palette=lime]{
--success-action:#153e2c;--success-action-hover:#1c4c37;--progress-track-ink:var(--ink)}

:root[data-palette=cream]{
--field:#fff4d5;--paper:#fffef3;--path:#3451d8;--hot:#ff6e83;--win:#f7d765;--ink:#192448;--on-path:#fffef3;--seal-tick-ink:var(--on-path);--finish-endpoint-ink:var(--on-path);--grain:.35}

*{
box-sizing:border-box;-webkit-tap-highlight-color:transparent}

html,body{
margin:0;min-height:100%;width:100%}

body{
min-height:100svh;display:grid;place-items:center;overscroll-behavior:none;background:var(--field);isolation:isolate}

/* Two stationary print passes: coarse paper fibre and finer toner/paper tooth. */
body::before,body::after{
content:"";position:fixed;inset:0;pointer-events:none;background:url('./assets/print-grain.webp') repeat}

body::before{
z-index:29;background-size:610px 610px;mix-blend-mode:soft-light;filter:contrast(2.25);opacity:var(--grain)}

body::after{
z-index:30;background-size:286px 286px;mix-blend-mode:multiply;filter:contrast(1.75) brightness(1.35);opacity:.23}

.print-filters{
position:absolute;width:0;height:0;overflow:hidden;pointer-events:none}

button{
font:inherit;color:inherit;cursor:pointer;touch-action:manipulation}

[hidden]{
display:none!important}

button:disabled{
cursor:default}

.game{
position:relative;width:min(100%,390px);height:calc(598px + var(--safe-top) + var(--safe-bottom));max-height:100svh;min-height:460px;padding:calc(48px + var(--safe-top)) calc(30px + env(safe-area-inset-right,0px)) calc(50px + var(--safe-bottom)) calc(30px + env(safe-area-inset-left,0px));display:grid;grid-template-rows:60px minmax(0,1fr) 44px;gap:18px;user-select:none;-webkit-user-select:none}

.header{
display:flex;justify-content:center;align-items:flex-start;padding-top:7px}

h1{
font-family:FaxPrint,"Courier New",monospace;font-weight:400;font-size:24px;line-height:1.15;letter-spacing:-1px;margin:0;-webkit-text-stroke:.45px currentColor;text-shadow:.28px .18px 0 currentColor;filter:url(#ink-edge);transform:rotate(-.6deg)}

.sr-only{
position:absolute!important;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}

.board-area{
display:grid;place-items:center;min-width:0;min-height:0;container-type:size}

.board{
width:min(100cqw,100cqh,326px);aspect-ratio:1;position:relative;touch-action:none;transform:translateY(var(--board-balance,0px))}

.tiles,.connections{
position:absolute;inset:0;width:100%;height:100%}

.tiles{
display:grid;grid-template-columns:repeat(5,1fr);grid-template-rows:repeat(5,1fr);gap:5px;z-index:2}

.connections{
pointer-events:none;z-index:1}

.connections polyline{
fill:none;stroke:var(--ink);stroke-width:.9;stroke-linecap:round;stroke-linejoin:round}

.tile{
--tile-fill:var(--paper);--tile-ink:var(--ink);min-width:0;min-height:0;position:relative;display:grid;place-items:center;padding:0;border:0;border-radius:0;background:transparent;box-shadow:none;touch-action:none;outline:none}

.tile>*{
pointer-events:none}

.tile-paint{
position:absolute;inset:0;width:100%;height:100%;overflow:visible}

.tile-paint path{
fill:var(--tile-fill);stroke:var(--ink);stroke-width:1.6;stroke-linejoin:round;stroke-linecap:round;vector-effect:non-scaling-stroke;transition:fill 130ms ease}

.number{
position:relative;display:grid;place-items:center;min-width:34px;min-height:36px;font-family:FaxPrint,"Courier New",monospace;font-size:28px;font-weight:400;line-height:1;letter-spacing:-1.4px;text-shadow:.2px .15px 0 currentColor;font-variant-numeric:lining-nums tabular-nums;color:var(--tile-ink)}

.tile.filled{
--tile-fill:var(--path);--tile-ink:var(--on-path)}

.tile.current{
--tile-fill:var(--hot);--tile-ink:var(--on-hot)}

.tile-paint{
filter:url(#ink-edge)}

.tile-paint .edge{
fill:none!important;stroke-width:.8;opacity:.46}

.tile-paint .current-frame{
display:none;fill:none!important;stroke-width:.85}

.tile.current .current-frame{
display:block}

.tile:nth-child(4n+1) .number{
transform:rotate(-1.2deg) translateY(.4px)}

.tile:nth-child(4n+2) .number{
transform:rotate(.8deg) translateY(-.25px)}

.tile:nth-child(4n+3) .number{
transform:rotate(-.5deg)}

.game[data-state=won] .tile .current-frame{
display:none}

.tile.current .number::after{
content:"";width:4px;height:3px;background:currentColor;position:absolute;bottom:0;border-radius:50%}

.tile.entry-cue:not(.filled){
--tile-fill:var(--paper)}

.tile.entry-cue:not(.filled) .number{
opacity:.48;animation:cue 1.9s ease-in-out infinite}

.tile:focus-visible{
outline:2px dashed var(--ink);outline-offset:3px}

.tile.invalid{
animation:invalid .28s ease}

.tile.invalid .tile-paint path{
fill:#ffb4a9}

.tile.just-filled{
animation:place .19s cubic-bezier(.2,.8,.3,1)}

.feedback{
display:flex;align-items:center;justify-content:center;position:relative;text-align:center}

.connect-progress{
position:absolute;left:50%;top:50%;width:40px;height:40px;margin:-20px 0 0 -20px;pointer-events:none}

.connect-progress svg,.finish-seal svg{
width:100%;height:100%;display:block;overflow:visible}

.progress-disc{
fill:var(--paper);stroke:var(--ink);stroke-width:2.2}

.progress-track,.progress-fill{
fill:none;stroke-width:5}

.progress-track{
stroke:var(--progress-track-ink,var(--success-action,var(--ink)))}

.progress-fill{
stroke:var(--path);stroke-linecap:round;stroke-dasharray:100;stroke-dashoffset:calc(100 - var(--connect-progress,0));transition:stroke-dashoffset 140ms ease-out}

#finish-line,.finish-seal{
display:none}

.game[data-state=won] .tile.filled{
animation:finish-ripple 600ms cubic-bezier(.22,.7,.25,1) both;animation-delay:var(--wave)}

.game[data-state=won] .tile.filled .tile-paint path{
animation:finish-color 240ms ease-out both;animation-delay:var(--wave)}

.game[data-state=won] .tile.filled .number{
animation:finish-number 240ms ease-out both;animation-delay:var(--wave)}

.game[data-state=won] .tile.current{
--finish-fill:var(--path);--finish-number:var(--finish-endpoint-ink,var(--ink))}

.game[data-state=won] .tile.current::after,.game[data-state=won] .tile.current .number::after{
display:none}

.game[data-state=won] #finish-line{
display:block;stroke:var(--hot);stroke-width:1.5;stroke-dasharray:100;animation:finish-route 1050ms ease-out both}

.game[data-state=won] .connect-progress{
animation:progress-handoff 180ms ease-out 660ms both}

.game[data-state=won] .finish-seal{
display:block;width:44px;height:44px;flex:0 0 44px;animation:finish-seal 580ms cubic-bezier(.2,.75,.3,1.1) 660ms both}

.seal-disc{
fill:var(--path);stroke:var(--ink);stroke-width:2.2}

.seal-tick{
fill:none;stroke:var(--seal-tick-ink,var(--ink));stroke-width:5;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:1}

.game[data-state=won] .seal-tick{
animation:finish-tick 280ms ease-out 900ms both}

.primary{
font-family:FaxPrint,"Courier New",monospace;font-weight:400;font-size:18px;line-height:24px;border:1.5px solid var(--ink);border-radius:50px;min-height:44px;padding:8px 24px;background:var(--paper);color:var(--ink);transition:background 130ms,transform 130ms}

.game[data-state=won] .primary{
background:var(--success-action,var(--ink));color:var(--success-label,var(--paper));border-color:var(--ink)}

.primary:hover{
background:var(--path);color:var(--on-path)}

.game[data-state=won] .primary:hover{
background:var(--success-action-hover,var(--ink));color:var(--success-label,var(--paper))}
.primary:active{
transform:translateY(1px)}
.primary:focus-visible{
outline:2px dashed var(--ink);outline-offset:4px}

.game[data-state=won][data-level="3"] .finish-seal{
position:absolute;left:50%;top:50%;margin:-22px 0 0 -22px;pointer-events:none;transition:left 420ms cubic-bezier(.4,0,.2,1)}

.game[data-state=won][data-level="3"]:is([data-finale=shift],[data-finale=reveal],[data-finale=ready]) .finish-seal{
left:22px}

.game[data-state=won][data-level="3"] .primary{
position:absolute;left:60px;right:0;top:0;width:calc(100% - 60px);height:44px}

.game[data-state=won][data-level="3"][data-finale=reveal] .primary{
pointer-events:none;animation:replay-enter 240ms ease-out both}

.formal-area,.demo-area{
grid-area:2 / 1}

.demo-area{
display:none;place-items:center;min-width:0;min-height:0;pointer-events:none}

.demo-board{
width:290px;max-width:100%;max-height:100%;overflow:visible}

.demo-route{
fill:none;stroke:var(--ink);stroke-width:3;stroke-linecap:round;stroke-linejoin:round}

.demo-paint{
fill:var(--paper);stroke:var(--ink);stroke-width:1.4;stroke-linejoin:round;transition:fill 130ms}

.demo-number{
font-family:FaxPrint,"Courier New",monospace;font-weight:400;font-size:28px;letter-spacing:-1.4px;stroke:var(--ink);stroke-width:.2;fill:var(--ink);text-anchor:middle;dominant-baseline:central}

.demo-paint,.demo-route,.progress-disc,.seal-disc,.seal-tick{
filter:url(#ink-edge)}

.demo-dot{
display:none}

.demo-node.filled .demo-paint{
fill:var(--path)}
.demo-node.filled .demo-number{
fill:var(--on-path)}

.demo-node.current .demo-paint{
fill:var(--hot)}
.demo-node.current .demo-number{
fill:var(--on-hot)}

.game[data-scene=feed] .formal-area,.game[data-scene=feed] .feedback{
visibility:hidden;pointer-events:none}

.game[data-scene=feed] .demo-area{
display:grid}

/* Bring the Feed title closer to its demo; the formal layout stays untouched. */
.game[data-scene=feed] .header{
transform:translateY(clamp(24px,calc(60svh - 276px),60px))}

.game[data-scene=feed] .feedback *{
pointer-events:none!important}

@keyframes cue{
0%,100%{
opacity:.35}
50%{
opacity:.65}
}

@keyframes place{
0%{
transform:scale(.96)}
65%{
transform:scale(1.025)}
100%{
transform:scale(1)}
}

@keyframes invalid{
25%{
transform:translateX(-2px)}
65%{
transform:translateX(2px)}
100%{
transform:translateX(0)}
}

@keyframes finish-ripple{
0%,100%{
transform:translateY(0)}
30%{
transform:translateY(-3px)}
60%{
transform:translateY(1px)}
}

@keyframes finish-color{
to{
fill:var(--finish-fill,var(--win))}
}

@keyframes finish-number{
to{
color:var(--finish-number,var(--ink))}
}

@keyframes finish-route{
0%{
stroke-dashoffset:100;opacity:1}
70%{
stroke-dashoffset:0;opacity:1}
100%{
stroke-dashoffset:0;opacity:0}
}

@keyframes progress-handoff{
to{
opacity:0;transform:scale(.86)}
}

@keyframes finish-seal{
0%{
opacity:0;transform:scale(.45) rotate(-12deg)}
55%{
opacity:1;transform:scale(1.08) rotate(3deg)}
100%{
opacity:1;transform:scale(1)}
}

@keyframes finish-tick{
from{
stroke-dashoffset:1}
to{
stroke-dashoffset:0}
}

@keyframes replay-enter{
from{
opacity:0;transform:translateY(4px)}
to{
opacity:1;transform:translateY(0)}
}

@media(max-width:350px){
.tiles{
gap:4px}
}

@media(max-height:520px){
.game{
padding-top:30px;grid-template-rows:42px minmax(0,1fr) 44px;gap:12px}
}

.game[data-motion=reduce] *, .game[data-motion=reduce] *::after{
animation:none!important;transition:none!important}

.game[data-motion=reduce][data-state=won] .connect-progress,.game[data-motion=reduce] #finish-line{
display:none}

.game[data-motion=reduce][data-state=won] .tile-paint path{
fill:var(--finish-fill,var(--win))}

.game[data-motion=reduce][data-state=won] .number{
color:var(--finish-number,var(--ink))}

@media(prefers-reduced-motion:reduce){
*,*::after{
animation:none!important;transition:none!important}
.game[data-state=won] .connect-progress,#finish-line{
display:none!important}
.game[data-state=won] .tile-paint path{
fill:var(--finish-fill,var(--win))}
.game[data-state=won] .number{
color:var(--finish-number,var(--ink))}
}



/* Review-only calipers. Never intercept pointer input or affect game layout. */
.layout-measurements{
position:fixed;inset:0;width:100%;height:100%;z-index:45;pointer-events:none;display:none;overflow:visible}

:root[data-measure=true] .layout-measurements{
display:block}

.layout-measurements .measure-edge{
stroke:#37154b;stroke-width:1;stroke-dasharray:3 3;opacity:.7}

.layout-measurements .measure-bracket{
stroke:#37154b;stroke-width:1.3;fill:none}

.layout-measurements .measure-tag{
fill:#fff8ef;stroke:#37154b;stroke-width:.7}

.layout-measurements text{
font:11px Arial,"PingFang SC",sans-serif;fill:#37154b;text-anchor:middle;dominant-baseline:middle}


/* Cumulative theme highlights; the original success seal remains intact. */
.connect-progress{
width:112px;height:28px;margin:-14px 0 0 -56px;display:flex;align-items:center;justify-content:center;gap:13px}
.level-square{
width:24px;height:24px;flex:0 0 24px;border:2px solid var(--ink);background:#fff;box-sizing:border-box;transform:rotate(-2deg)}
.level-square:nth-child(2){
transform:rotate(1deg)}
.level-square:nth-child(3){
transform:rotate(-1deg)}
.level-square[data-active=true],.level-square[data-complete=true]{
background:var(--current-level-theme)}


/* Keep the board and result controls inside short landscape viewports. */
@media(max-height:459px){
.game{
min-height:0;height:100svh;padding-top:calc(30px + var(--safe-top));padding-bottom:calc(50px + var(--safe-bottom));grid-template-rows:36px minmax(0,1fr) 44px;gap:10px}
.number{
min-width:0;min-height:0;font-size:clamp(18px,6vh,28px)}
}


@font-face{
font-family:FloraJP;src:url("./assets/flora-jp.woff");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}
body,button,input,textarea,select{
font-family:FloraJP,system-ui,sans-serif}
h1,h2,h3{
font-family:FloraJP,system-ui,sans-serif}
html[lang=ja]{
line-break:strict}
`;
const sceneMarkup = `<svg class="print-filters" aria-hidden="true"><defs><filter id="ink-edge" x="-8%" y="-8%" width="116%" height="116%"><feTurbulence type="fractalNoise" baseFrequency=".58 .31" numOctaves="2" seed="17" result="paper"/><feDisplacementMap in="SourceGraphic" in2="paper" scale=".72" xChannelSelector="R" yChannelSelector="G"/></filter></defs></svg>
  <main class="game" id="game" data-state="idle" aria-label="数字つなぎパズル">
    
    <header class="header">
      <h1>数字をつなごう</h1>
    </header>
    <section class="board-area formal-area" aria-label="隣のマスを数字の順につなごう。逆になぞると戻れます。1をタップして最初から。">
      <div class="board" id="board">
        <svg class="connections" viewBox="0 0 100 100" aria-hidden="true"><polyline id="path-line"/><polyline id="finish-line" pathLength="100"/></svg>
        <div class="tiles" id="tiles"></div>
      </div>
    </section>
    <footer class="feedback">
      <div class="connect-progress" role="img" aria-label="ステージ1 / 3"><span class="level-square" data-step="1"></span><span class="level-square" data-step="2"></span><span class="level-square" data-step="3"></span></div>
      <div class="finish-seal" aria-hidden="true"><svg viewBox="0 0 64 64"><path class="seal-disc" d="M33 6C48 5 59 17 57 33S45 60 29 57 5 44 7 28 18 6 33 6Z"/><path class="seal-tick" pathLength="1" d="m19 32 9 10 18-22"/></svg></div>
      <button id="replay" class="primary" type="button" hidden>もう一度</button>
    </footer>
    <p id="message" class="sr-only" role="status" aria-live="polite"></p>
  </main>
  <noscript>JavaScriptを有効にしてください。</noscript>`;
const labelKeys = {
  "隣のマスを数字の順につなごう。逆になぞると戻れます。1をタップして最初から。": "LABEL_1",
  "数字つなぎパズル": "LABEL_2",
  "JavaScriptを有効にしてください。": "LABEL_3",
  "ステージ1 / 3": "LABEL_4",
  "もう一度": "LABEL_5",
  "数字をつなごう": "GAME_TITLE"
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
    "data-palette": "violet",
    "lang": "ja"
  })) document.documentElement.setAttribute(key, value);
  for (const [key, value] of Object.entries({})) document.body.setAttribute(key, value);
  document.title = textSettings.GAME_TITLE || "数字をつなごう";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);
  const themeColor = document.createElement("meta");
  themeColor.name = "theme-color";
  document.head.append(themeColor);

  // scene
  (function install_scene() {
    // Match host-start.js before the title can paint; module loading must not move it.
    (() => {
      let hosted = false;
      try {
        const params = new URLSearchParams(location.search);
        hosted = parent !== window && /^https?:$/.test(location.protocol) && params.getAll('phost').length === 1 && params.get('phost') === '1' && params.getAll('psession').length === 1 && /^[a-f0-9]{32}$/.test(params.get('psession') || '') && new URL(document.referrer).origin === location.origin;
      } catch {}
      document.getElementById("game").dataset.scene = hosted ? 'feed' : 'play';
    })();
  })();

  // ./host-start.js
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

  // ./layout.js
  (function install_layout_js() {
    (() => {
      const game = document.querySelector('.game');
      const title = game.querySelector('h1');
      const board = game.querySelector('.board');
      const footer = game.querySelector('.feedback');
      const progress = game.querySelector('.connect-progress');
      const root = document.documentElement;
      const overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      overlay.classList.add('layout-measurements');
      overlay.setAttribute('aria-hidden', 'true');
      surface.append(overlay);
      root.dataset.measure = String(new URLSearchParams(location.search).get('measure') === '1');
      let pending = 0;
      let shift = 0;
      function measure() {
        pending = 0;
        const upper = title.getBoundingClientRect();
        // The stable result row contains a 44px seal/button; the playing UI is 40px.
        // Ignore their transient scale/reveal animations when balancing the board.
        const lower = (game.dataset.state === 'won' ? footer : progress).getBoundingClientRect();
        let bounds = board.getBoundingClientRect();
        const correction = (upper.bottom + lower.top - bounds.top - bounds.bottom) / 2;
        if (Math.abs(correction) > .005) {
          shift += correction;
          board.style.setProperty('--board-balance', `${shift}px`);
          bounds = board.getBoundingClientRect();
        }
        const top = bounds.top - upper.bottom;
        const bottom = lower.top - bounds.bottom;
        Object.assign(board.dataset, {
          gapTop: top.toFixed(3),
          gapBottom: bottom.toFixed(3)
        });
        overlay.setAttribute('viewBox', `0 0 ${innerWidth} ${innerHeight}`);
        const left = bounds.left;
        const right = bounds.right;
        const bracket = Math.min(innerWidth - 12, right + 15);
        const midX = (left + right) / 2;
        const span = (from, to, label) => {
          const middle = (from + to) / 2;
          return `<path class="measure-edge" d="M${left} ${from}H${bracket}M${left} ${to}H${bracket}"/>` + `<path class="measure-bracket" d="M${bracket - 4} ${from}h8M${bracket} ${from}V${to}M${bracket - 4} ${to}h8"/>` + `<rect class="measure-tag" x="${midX - 47}" y="${middle - 8}" width="94" height="16" rx="3"/>` + `<text x="${midX}" y="${middle + .5}">${label}</text>`;
        };
        playableReplaceMarkup(overlay, span(upper.bottom, bounds.top, `上 ${top.toFixed(1)} px`) + span(bounds.bottom, lower.top, `下 ${bottom.toFixed(1)} px`));
        overlay.style.visibility = game.dataset.scene === 'feed' ? 'hidden' : 'visible';
      }
      function schedule() {
        if (!pending) pending = requestAnimationFrame(measure);
      }
      new ResizeObserver(schedule).observe(game);
      new ResizeObserver(schedule).observe(board);
      new ResizeObserver(schedule).observe(title);
      new ResizeObserver(schedule).observe(footer);
      new MutationObserver(schedule).observe(game, {
        attributes: true,
        attributeFilter: ['data-state', 'data-scene', 'data-level', 'data-finale']
      });
      document.fonts.ready.then(schedule);
      addEventListener('resize', schedule);
      addEventListener('message', event => {
        if (event.source !== parent || event.origin !== location.origin || event.data?.channel !== 'coinnects-local-review' || event.data.type !== 'measure') return;
        root.dataset.measure = String(event.data.value === true);
        schedule();
      });
      schedule();
    })();
  })();

  // gameModules
  await async function startGame() {
    // puzzles.js
    var PUZZLE_POOLS = [[{
      "id": "easy-01",
      "cols": 5,
      "rows": 5,
      "active": [0, 1, 2, 7, 8, 9, 14, 13, 12, 11, 16, 21, 22, 23],
      "start": 0,
      "fixed": {
        "9": 6,
        "11": 10
      }
    }, {
      "id": "easy-02",
      "cols": 5,
      "rows": 5,
      "active": [0, 1, 2, 3, 4, 9, 11, 14, 16, 17, 18, 19, 23, 24],
      "start": 0,
      "fixed": {
        "9": 6,
        "23": 10
      }
    }, {
      "id": "easy-03",
      "cols": 5,
      "rows": 5,
      "active": [0, 1, 5, 6, 10, 15, 17, 18, 19, 20, 21, 22, 23, 24],
      "start": 0,
      "fixed": {
        "15": 6,
        "23": 12
      }
    }, {
      "id": "easy-04",
      "cols": 5,
      "rows": 5,
      "active": [0, 1, 2, 3, 4, 7, 8, 9, 12, 13, 14, 19, 23, 24],
      "start": 0,
      "fixed": {
        "4": 5,
        "13": 10
      }
    }], [{
      "id": "medium-01",
      "cols": 5,
      "rows": 5,
      "active": [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 17, 18, 19, 23, 24],
      "start": 4,
      "fixed": {
        "0": 7,
        "8": 15
      }
    }, {
      "id": "medium-02",
      "cols": 5,
      "rows": 5,
      "active": [0, 1, 2, 3, 4, 5, 7, 8, 9, 10, 13, 14, 15, 18, 19, 20, 21, 22, 23, 24],
      "start": 4,
      "fixed": {
        "14": 7,
        "21": 14
      }
    }, {
      "id": "medium-03",
      "cols": 5,
      "rows": 5,
      "active": [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 18, 19, 20, 21],
      "start": 4,
      "fixed": {
        "3": 8,
        "12": 15
      }
    }, {
      "id": "medium-04",
      "cols": 5,
      "rows": 5,
      "active": [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 20, 21, 22, 23],
      "start": 4,
      "fixed": {
        "11": 14,
        "13": 6
      }
    }], [{
      "id": "hard-01",
      "cols": 5,
      "rows": 5,
      "active": [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24],
      "start": 0,
      "fixed": {
        "9": 14,
        "10": 7,
        "15": 20
      }
    }, {
      "id": "hard-02",
      "cols": 5,
      "rows": 5,
      "active": [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24],
      "start": 0,
      "fixed": {
        "6": 21,
        "9": 8,
        "12": 15
      }
    }, {
      "id": "hard-03",
      "cols": 5,
      "rows": 5,
      "active": [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24],
      "start": 0,
      "fixed": {
        "4": 7,
        "5": 14,
        "23": 20
      }
    }, {
      "id": "hard-04",
      "cols": 5,
      "rows": 5,
      "active": [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24],
      "start": 0,
      "fixed": {
        "5": 20,
        "8": 13,
        "9": 6
      }
    }]];

    // engine.js
    var freezeLevel = level2 => Object.freeze({
      ...level2,
      active: Object.freeze([...level2.active]),
      fixed: Object.freeze({
        ...level2.fixed
      })
    });
    var LEVELS = Object.freeze(PUZZLE_POOLS.map(pool => freezeLevel(pool[0])));
    function orientLevel(level2, orientation) {
      const turn = orientation % 4,
        mirror = orientation >= 4;
      const cell = index => {
        let x = index % level2.cols,
          y = Math.floor(index / level2.cols);
        if (mirror) x = level2.cols - 1 - x;
        for (let i = 0; i < turn; i++) [x, y] = [level2.rows - 1 - y, x];
        return y * level2.cols + x;
      };
      return freezeLevel({
        ...level2,
        orientation,
        active: level2.active.map(cell).sort((a, b) => a - b),
        start: cell(level2.start),
        fixed: Object.fromEntries(Object.entries(level2.fixed).map(([index, value]) => [cell(Number(index)), value]))
      });
    }
    function createRun(previousIds2 = [], random = Math.random) {
      const previous = Array.isArray(previousIds2) ? previousIds2 : [];
      const levels2 = PUZZLE_POOLS.map((pool, tier) => {
        const choices = pool.filter(level2 => level2.id !== previous[tier]);
        const chosen = choices[Math.floor(random() * choices.length)];
        return orientLevel(chosen, Math.floor(random() * 8));
      });
      return Object.freeze({
        levels: Object.freeze(levels2),
        ids: Object.freeze(levels2.map(level2 => level2.id))
      });
    }
    function adjacent(a, b, cols = 5) {
      if (!Number.isInteger(a) || !Number.isInteger(b) || !Number.isInteger(cols) || cols < 1 || a < 0 || b < 0) return false;
      return Math.abs(a % cols - b % cols) + Math.abs(Math.floor(a / cols) - Math.floor(b / cols)) === 1;
    }
    function fixedReason(level2, index, step) {
      if (level2.fixed[index] !== void 0 && level2.fixed[index] !== step) return "fixed-step";
      if (Object.entries(level2.fixed).some(([cell, value]) => value === step && Number(cell) !== index)) return "missed-fixed";
      return null;
    }
    function validPrefix(level2, path2) {
      if (!Array.isArray(path2) || path2.length > level2.active.length || path2.length && path2[0] !== level2.start) return false;
      const seen = /* @__PURE__ */new Set();
      return path2.every((cell, i) => {
        if (!Number.isInteger(cell) || !level2.active.includes(cell) || seen.has(cell) || fixedReason(level2, cell, i + 1)) return false;
        if (i > 0 && !adjacent(path2[i - 1], cell, level2.cols)) return false;
        seen.add(cell);
        return true;
      });
    }
    function validateMove(level2, path2, index) {
      if (!validPrefix(level2, path2)) return {
        kind: "invalid",
        reason: "invalid-path"
      };
      if (!Number.isInteger(index) || !level2.active.includes(index)) return {
        kind: "invalid",
        reason: "inactive"
      };
      if (!path2.length) {
        if (index !== level2.start) return {
          kind: "invalid",
          reason: "start-required"
        };
        return {
          kind: "advance",
          reason: "advance",
          path: [index],
          won: level2.active.length === 1
        };
      }
      const last = path2[path2.length - 1];
      if (index === last) return {
        kind: "same",
        reason: "same"
      };
      if (path2.length > 1 && index === path2[path2.length - 2]) return {
        kind: "undo",
        reason: "undo",
        path: path2.slice(0, -1),
        won: false
      };
      if (path2.includes(index)) return {
        kind: "invalid",
        reason: "visited"
      };
      if (!adjacent(last, index, level2.cols)) return {
        kind: "invalid",
        reason: "not-adjacent"
      };
      const reason = fixedReason(level2, index, path2.length + 1);
      if (reason) return {
        kind: "invalid",
        reason
      };
      const nextPath = [...path2, index];
      const won = nextPath.length === level2.active.length;
      return {
        kind: "advance",
        reason: won ? "complete" : "advance",
        path: nextPath,
        won
      };
    }
    function completePath(level2, prefix) {
      const active = new Set(level2.active);
      const visited = new Set(prefix);
      const trail = [...prefix];
      const neighbors = new Map(level2.active.map(cell => [cell, level2.active.filter(other => adjacent(cell, other, level2.cols))]));
      const failed = /* @__PURE__ */new Set();
      const ordinals = new Map(level2.active.map((cell, i) => [cell, i]));
      const distance = (a, b) => Math.abs(a % level2.cols - b % level2.cols) + Math.abs(Math.floor(a / level2.cols) - Math.floor(b / level2.cols));
      const search = () => {
        if (trail.length === active.size) return [...trail];
        const last = trail[trail.length - 1];
        for (const [cell, step] of Object.entries(level2.fixed)) {
          if (step <= trail.length) continue;
          const remaining = step - trail.length;
          const gap = distance(last, Number(cell));
          if (gap > remaining || (remaining - gap) % 2 !== 0) return null;
        }
        const reachable = /* @__PURE__ */new Set([last]);
        const queue = [last];
        for (let i = 0; i < queue.length; i++) {
          for (const next of neighbors.get(queue[i])) {
            if ((!visited.has(next) || next === last) && !reachable.has(next)) {
              reachable.add(next);
              queue.push(next);
            }
          }
        }
        if (reachable.size !== active.size - trail.length + 1) return null;
        let mask = 0n;
        for (const cell of visited) mask |= 1n << BigInt(ordinals.get(cell));
        const key = `${last}:${mask}`;
        if (failed.has(key)) return null;
        for (const next of neighbors.get(last)) {
          if (visited.has(next) || fixedReason(level2, next, trail.length + 1)) continue;
          trail.push(next);
          visited.add(next);
          const result = search();
          if (result) return result;
          visited.delete(next);
          trail.pop();
        }
        failed.add(key);
        return null;
      };
      return search();
    }
    function getHint(level2, path2) {
      if (!validPrefix(level2, path2) || path2.length === level2.active.length) return null;
      if (!path2.length) return level2.start;
      const solution = completePath(level2, path2);
      return solution ? solution[path2.length] : path2.length > 1 ? path2[path2.length - 2] : null;
    }

    // audio.js
    var MASTER_GAIN = 0.16;
    var MAX_VOICES = 8;
    var ATTACK = 4e-3;
    var PARTIALS = [[1, 0.82], [2.71, 0.12], [4.13, 0.045]];
    var SCALE = [261.6256, 293.6648, 329.6276, 391.9954, 440, 523.2511, 587.3295, 659.2551];
    var WIN_NOTES = [
    // Quick G–C–E pickup → bright C-major fanfare → two high C replies.
    // Eight scheduled voices fit the existing budget; final tail ends at 1.50s.
    [0, 391.9954, 0.12, 0.46], [0.065, 523.2511, 0.14, 0.5], [0.13, 659.2551, 0.16, 0.54], [0.24, 523.2511, 0.48, 0.42], [0.24, 659.2551, 0.48, 0.42], [0.24, 783.9909, 0.52, 0.5], [0.66, 1046.5023, 0.22, 0.66], [0.96, 1046.5023, 0.54, 0.62]];
    var GameAudio = class {
      constructor() {
        this._context = null;
        this._master = null;
        this._muted = false;
        this._voices = /* @__PURE__ */new Set();
        this._unlocking = null;
        this._lastStep = -Infinity;
        this._lastError = -Infinity;
        this._onVisibility = () => {
          if (globalThis.document?.hidden) this.stop();
        };
        globalThis.document?.addEventListener("visibilitychange", this._onVisibility);
        globalThis.addEventListener?.("pagehide", () => this.stop());
      }
      async unlock() {
        if (this._unlocking) return this._unlocking;
        this._unlocking = (async () => {
          try {
            const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
            if (!Context) return false;
            if (!this._context || this._context.state === "closed") {
              this._context = new Context({
                latencyHint: "interactive"
              });
              this._master = this._context.createGain();
              this._master.gain.value = this._muted ? 0 : MASTER_GAIN;
              this._master.connect(this._context.destination);
            }
            if (this._context.state !== "running") await this._context.resume();
            return this._context.state === "running";
          } catch {
            return false;
          }
        })();
        try {
          return await this._unlocking;
        } finally {
          this._unlocking = null;
        }
      }
      get status() {
        return {
          ready: this._context?.state === "running",
          muted: this._muted,
          activeVoices: this._voices.size
        };
      }
      setMuted(muted2) {
        this._muted = Boolean(muted2);
        if (this._muted) this.stop();
        if (this._master) {
          const now = this._context.currentTime;
          this._master.gain.cancelScheduledValues(now);
          this._master.gain.setValueAtTime(this._muted ? 0 : MASTER_GAIN, now);
        }
      }
      _canPlay() {
        return this.status.ready && !this._muted && !globalThis.document?.hidden;
      }
      _endVoice(voice) {
        if (!this._voices.delete(voice)) return;
        for (const oscillator of voice.oscillators) {
          oscillator.onended = null;
          try {
            oscillator.stop();
          } catch {}
          oscillator.disconnect();
        }
        for (const gain of voice.gains) gain.disconnect();
      }
      _note(frequency, duration, strength, delay = 0, partials = PARTIALS) {
        if (!this._canPlay()) return;
        while (this._voices.size >= MAX_VOICES) this._endVoice(this._voices.values().next().value);
        const context = this._context;
        const start = context.currentTime + delay;
        const voice = {
          oscillators: [],
          gains: []
        };
        this._voices.add(voice);
        for (const [ratio, amplitude] of partials) {
          const oscillator = context.createOscillator();
          const gain = context.createGain();
          const peak = Math.max(1e-4, strength * amplitude);
          oscillator.type = "sine";
          oscillator.frequency.setValueAtTime(frequency * ratio * 1.006, start);
          oscillator.frequency.linearRampToValueAtTime(frequency * ratio, start + 0.045);
          gain.gain.setValueAtTime(0, start);
          gain.gain.linearRampToValueAtTime(peak, start + ATTACK);
          gain.gain.exponentialRampToValueAtTime(1e-4, start + duration - 0.012);
          gain.gain.linearRampToValueAtTime(0, start + duration);
          oscillator.connect(gain);
          gain.connect(this._master);
          voice.oscillators.push(oscillator);
          voice.gains.push(gain);
          oscillator.start(start);
          oscillator.stop(start + duration + 2e-3);
        }
        voice.oscillators[0].onended = () => this._endVoice(voice);
      }
      step(n) {
        if (!this._canPlay()) return;
        const now = this._context.currentTime;
        if (now - this._lastStep < 0.028) return;
        this._lastStep = now;
        const index = ((Math.floor(Number(n) || 0) - 1) % SCALE.length + SCALE.length) % SCALE.length;
        this._note(SCALE[index], 0.2, 0.55);
      }
      error() {
        if (!this._canPlay()) return;
        const now = this._context.currentTime;
        if (now - this._lastError < 0.18) return;
        this._lastError = now;
        this._note(196, 0.1, 0.35, 0, [[1, 0.9], [2, 0.05]]);
        this._note(174.6141, 0.12, 0.26, 0.085, [[1, 0.9], [2, 0.05]]);
      }
      win() {
        this.stop();
        if (!this._canPlay()) return;
        for (const [delay, frequency, duration, strength] of WIN_NOTES) this._note(frequency, duration, strength, delay);
      }
      stop() {
        for (const voice of [...this._voices]) this._endVoice(voice);
        this._lastStep = -Infinity;
        this._lastError = -Infinity;
      }
    };

    // auto-advance.js
    var AutoAdvance = class {
      constructor(onAdvance, {
        now = () => globalThis.performance.now(),
        setTimeout: setTimeout2 = (fn, delay) => globalThis.setTimeout(fn, delay),
        clearTimeout: clearTimeout2 = id => globalThis.clearTimeout(id)
      } = {}) {
        if (typeof onAdvance !== "function") throw new TypeError("onAdvance must be a function");
        this._onAdvance = onAdvance;
        this._now = now;
        this._setTimeout = setTimeout2;
        this._clearTimeout = clearTimeout2;
        this._timer = null;
        this._token = 0;
        this._pending = false;
        this._paused = false;
        this._remaining = 0;
        this._deadline = 0;
      }
      // True for both an armed transition and one waiting for the page to resume.
      get pending() {
        return this._pending;
      }
      start(delay, paused = false) {
        if (!Number.isFinite(delay) || delay < 0) throw new RangeError("delay must be a finite nonnegative number");
        this.cancel();
        this._pending = true;
        this._paused = Boolean(paused);
        this._remaining = delay;
        if (!this._paused) this._arm(delay);
      }
      pause() {
        if (!this._pending || this._paused) return;
        this._remaining = Math.max(0, this._deadline - this._now());
        this._paused = true;
        this._clearTimer();
      }
      resume() {
        if (!this._pending || !this._paused) return;
        this._paused = false;
        this._arm(Math.max(300, this._remaining));
      }
      cancel() {
        this._clearTimer();
        this._pending = false;
        this._paused = false;
        this._remaining = 0;
        this._deadline = 0;
      }
      _clearTimer() {
        this._token++;
        if (this._timer !== null) this._clearTimeout(this._timer);
        this._timer = null;
      }
      _arm(delay) {
        const token = ++this._token;
        this._remaining = delay;
        this._deadline = this._now() + delay;
        this._timer = this._setTimeout(() => {
          if (token !== this._token || !this._pending || this._paused) return;
          this.cancel();
          this._onAdvance();
        }, delay);
      }
    };

    // idle-demo.js
    var DEMO_ROUTE = Object.freeze([5, 6, 7, 8, 13, 12, 11, 10, 15, 16, 17, 18]);
    var DEMO_LEVEL = Object.freeze({
      id: "idle-only-12",
      cols: 5,
      rows: 5,
      start: 5,
      active: Object.freeze([...DEMO_ROUTE].sort((a, b) => a - b)),
      fixed: Object.freeze({
        13: 5,
        15: 9
      })
    });
    var IdleDemo = class {
      constructor(frame, {
        setTimeout: setTimeout2 = (fn, ms) => globalThis.setTimeout(fn, ms),
        clearTimeout: clearTimeout2 = id => globalThis.clearTimeout(id)
      } = {}) {
        this.frame = frame;
        this.schedule = setTimeout2;
        this.clear = clearTimeout2;
        this.timer = null;
        this.epoch = 0;
        this.running = false;
        this.step = 1;
      }
      start({
        reduced: reduced2 = false
      } = {}) {
        this.stop();
        this.running = true;
        this.step = reduced2 ? DEMO_ROUTE.length : 1;
        this.frame(DEMO_ROUTE.slice(0, this.step), false);
        if (!reduced2) this.arm(750);
      }
      arm(delay) {
        const epoch = this.epoch;
        this.timer = this.schedule(() => {
          if (!this.running || epoch !== this.epoch) return;
          this.timer = null;
          this.step = this.step === DEMO_ROUTE.length ? 1 : this.step + 1;
          this.frame(DEMO_ROUTE.slice(0, this.step), this.step === DEMO_ROUTE.length);
          this.arm(this.step === DEMO_ROUTE.length ? 2600 : this.step === 1 ? 750 : 390);
        }, delay);
      }
      stop() {
        this.running = false;
        this.epoch++;
        if (this.timer !== null) this.clear(this.timer);
        this.timer = null;
      }
    };

    // feed-demo.js
    var NS = "http://www.w3.org/2000/svg";
    var shapes = ["M4 3 Q30 1 60 4 L61 31 L59 60 Q30 62 3 59 L2 32 Z", "M3 4 Q32 2 60 3 L61 34 L59 61 Q30 59 3 60 Z"];
    function mountFeedDemo(game) {
      const area = document.createElement("div");
      area.className = "demo-area";
      area.setAttribute("aria-hidden", "true");
      area.inert = true;
      const svg = document.createElementNS(NS, "svg");
      svg.classList.add("demo-board");
      svg.setAttribute("viewBox", "0 0 268 200");
      const line = document.createElementNS(NS, "polyline");
      line.classList.add("demo-route");
      svg.append(line);
      const nodes = /* @__PURE__ */new Map(),
        centers = /* @__PURE__ */new Map();
      for (const i of DEMO_LEVEL.active) {
        const x = i % 5 * 68,
          y = (Math.floor(i / 5) - 1) * 68;
        const g = document.createElementNS(NS, "g");
        g.classList.add("demo-node");
        g.dataset.demoIndex = i;
        g.setAttribute("transform", `translate(${x} ${y})`);
        const p = document.createElementNS(NS, "path");
        p.classList.add("demo-paint");
        p.setAttribute("d", shapes[i % 2]);
        const dot = document.createElementNS(NS, "circle");
        dot.classList.add("demo-dot");
        dot.setAttribute("cx", "32");
        dot.setAttribute("cy", "32");
        dot.setAttribute("r", "2");
        const text = document.createElementNS(NS, "text");
        text.classList.add("demo-number");
        text.setAttribute("x", "32");
        text.setAttribute("y", "32");
        g.append(p, dot, text);
        svg.append(g);
        nodes.set(i, {
          g,
          text
        });
        centers.set(i, [x + 32, y + 32]);
      }
      area.append(svg);
      game.append(area);
      return shown => {
        nodes.forEach(({
          g,
          text
        }, i) => {
          const n = shown.indexOf(i),
            fixed = DEMO_LEVEL.fixed[i];
          g.classList.toggle("filled", n >= 0);
          g.classList.toggle("fixed", !!fixed);
          g.classList.toggle("current", i === shown.at(-1));
          text.textContent = n >= 0 ? n + 1 : fixed || "";
        });
        line.setAttribute("points", shown.map(i => centers.get(i).join(",")).join(" "));
        svg.dataset.step = shown.length;
      };
    }

    // palette.js
    var LEVEL_PALETTES = Object.freeze(["violet", "lime", "cream"]);
    var FIELD_COLOURS = Object.freeze({
      violet: "#ad79d9",
      lime: "#b6ed24",
      cream: "#fff4d5"
    });
    var applied = null;
    function publish() {
      if (applied && parent !== window) {
        parent.postMessage({
          channel: "coinnects-local-review",
          type: "palette-applied",
          ...applied
        }, location.origin);
      }
    }
    function applyScenePalette({
      scene,
      level: level2
    }) {
      const palette = scene === "feed" ? "violet" : LEVEL_PALETTES[level2 - 1] || "violet";
      document.documentElement.dataset.palette = palette;
      document.querySelector('meta[name="theme-color"]').content = FIELD_COLOURS[palette];
      if (applied?.scene === scene && applied?.level === level2 && applied?.palette === palette) return;
      applied = {
        scene,
        level: level2,
        palette
      };
      publish();
    }
    addEventListener("message", event => {
      if (event.source !== parent || event.origin !== location.origin || event.data?.channel !== "coinnects-local-review") return;
      if (event.data.type === "palette-status") publish();
      if (event.data.type === "mute" && typeof event.data.value === "boolean") {
        dispatchEvent(new CustomEvent("coinnects-mute", {
          detail: event.data.value
        }));
      }
    });

    // app.js
    var el = Object.fromEntries(["game", "board", "tiles", "path-line", "finish-line", "message", "replay"].map(id => [id, document.getElementById(id)]));
    var STORAGE = "playable-history:10b:v4.3:";
    var read = (key, fallback) => {
      try {
        return JSON.parse(localStorage.getItem(STORAGE + key)) ?? fallback;
      } catch {
        return fallback;
      }
    };
    var save = (key, value) => {
      try {
        localStorage.setItem(STORAGE + key, JSON.stringify(value));
      } catch {}
    };
    var previousIds = read("last-puzzles", []);
    var muted = read("muted", false);
    var levels = null;
    var levelIndex = 0;
    var path = [];
    var demoPath = [];
    var state = "idle";
    var runCount = 0;
    var entryNext = null;
    var guidePending = true;
    var finishPhase = "none";
    var hostActive = false;
    var renderDemo = mountFeedDemo(el.game);
    var formalArea = document.querySelector(".formal-area");
    var footer = document.querySelector(".feedback");
    var pausedAnimations = [];
    var pointerId = null;
    var dragged = false;
    var suppressClickUntil = 0;
    var messageTimer = null;
    var timers = /* @__PURE__ */new Set();
    var tiles = /* @__PURE__ */new Map();
    var audio = new GameAudio();
    var motion = matchMedia("(prefers-reduced-motion: reduce)");
    var reduced = () => motion.matches || new URLSearchParams(location.search).get("motion") === "reduce";
    var level = () => levels ? levels[levelIndex] : DEMO_LEVEL;
    var autoAdvance = new AutoAdvance(() => {
      if (state === "won" && levelIndex < 2) reset(levelIndex + 1);
    });
    var finale = new AutoAdvance(() => {
      if (state !== "won" || levelIndex !== 2) return;
      if (finishPhase === "confirm") {
        finishPhase = "shift";
        draw();
        finale.start(reduced() ? 200 : 420, document.hidden);
      } else if (finishPhase === "shift") {
        finishPhase = "reveal";
        draw();
        finale.start(reduced() ? 0 : 240, document.hidden);
      } else if (finishPhase === "reveal") {
        finishPhase = "ready";
        draw();
      }
    });
    var later = (fn, ms) => {
      const id = setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.add(id);
      return id;
    };
    function clearTimers() {
      timers.forEach(clearTimeout);
      timers.clear();
      messageTimer = null;
    }
    function stopDrag() {
      const id = pointerId;
      pointerId = null;
      dragged = false;
      if (id !== null && el.board.hasPointerCapture(id)) el.board.releasePointerCapture(id);
    }
    function message(text = "", error = false) {
      if (messageTimer) {
        clearTimeout(messageTimer);
        timers.delete(messageTimer);
      }
      el.message.textContent = text;
      if (error) messageTimer = later(() => message(), 1700);
    }
    function buildBoard() {
      tiles.clear();
      el.tiles.replaceChildren();
      const puzzle = level();
      for (let i = 0; i < 25; i++) {
        const active = puzzle.active.includes(i),
          node = document.createElement(active ? "button" : "div");
        node.className = active ? "tile" : "ghost";
        if (active) {
          node.type = "button";
          node.dataset.index = i;
          const contours = ["M4 4 Q23 2 48 4 T96 3 Q98 26 96 49 T97 96 Q73 98 48 96 T3 97 Q1 74 3 49 T4 4Z", "M3 5 Q25 2 50 3 T96 4 Q95 28 97 50 T96 97 Q75 95 50 97 T4 95 Q2 72 4 48 T3 5Z", "M4 3 Q28 5 49 3 T96 4 Q98 25 96 49 T95 97 Q70 98 49 96 T3 96 Q4 70 2 49 T4 3Z", "M3 4 Q26 3 50 5 T97 3 Q96 28 97 51 T96 96 Q72 95 51 98 T4 96 Q2 74 4 51 T3 4Z"];
          playableReplaceMarkup(node, `<svg class="tile-paint" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="${contours[i % 4]}"/><path class="edge" d="M7 5 Q25 3 43 5 M96 12 Q95 32 97 47 M88 96 Q67 94 53 97 M4 84 Q5 68 3 58"/><path class="current-frame" d="M10 10 Q51 9 90 10 L89 49 L90 89 Q51 91 10 89 L11 50 Z"/></svg><span class="number"></span>`);
          tiles.set(i, node);
        } else node.setAttribute("aria-hidden", "true");
        el.tiles.append(node);
      }
    }
    function draw() {
      el.game.dataset.scene = hostActive ? "play" : "feed";
      applyScenePalette({
        scene: el.game.dataset.scene,
        level: levelIndex + 1
      });
      formalArea.inert = !hostActive;
      footer.inert = !hostActive;
      formalArea.setAttribute("aria-hidden", String(!hostActive));
      footer.setAttribute("aria-hidden", String(!hostActive));
      if (!levels) {
        el.game.dataset.state = "idle";
        el.game.dataset.motion = reduced() ? "reduce" : "full";
        return;
      }
      const puzzle = level(),
        shown = state === "idle" ? demoPath : path;
      const progress = el.game.querySelector(".connect-progress");
      progress.style.setProperty("--current-level-theme", ["#e1f04b", "#fff22b", "#3451d8"][levelIndex]);
      progress.setAttribute("aria-label", "ステージ " + (levelIndex + 1) + " / 3");
      for (const square of progress.children) {
        const index = Number(square.dataset.step) - 1,
          complete = index < levelIndex || index === levelIndex && state === "won";
        square.dataset.active = String(index === levelIndex);
        square.dataset.complete = String(complete);
        square.textContent = "";
      }
      el.game.style.setProperty("--connect-progress", String(100 * Math.max(0, shown.length - 1) / Math.max(1, puzzle.active.length - 1)));
      Object.assign(el.game.dataset, {
        state,
        level: state === "idle" ? "0" : String(levelIndex + 1),
        puzzle: puzzle.id,
        formalRunCount: String(runCount),
        finale: finishPhase,
        motion: reduced() ? "reduce" : "full"
      });
      el.replay.hidden = !(state === "won" && levelIndex === 2 && ["reveal", "ready"].includes(finishPhase));
      el.replay.disabled = finishPhase !== "ready";
      el.game.setAttribute("aria-label", state === "idle" ? "数字つなぎの遊び方" : `数字つなぎ、ステージ ${levelIndex + 1} / 3`);
      tiles.forEach((tile, i) => {
        const n = shown.indexOf(i),
          filled = n >= 0,
          fixed = puzzle.fixed[i],
          cue = guidePending && state === "playing" && levelIndex === 0 && path.length === 1 && i === entryNext;
        for (const [name, on] of Object.entries({
          filled,
          empty: !filled && !fixed,
          fixed: !!fixed,
          current: i === shown.at(-1),
          "entry-cue": cue,
          start: i === puzzle.start
        })) tile.classList.toggle(name, on);
        tile.disabled = state !== "playing";
        tile.querySelector(".number").textContent = filled ? n + 1 : fixed || (cue ? "2" : "");
        tile.style.setProperty("--wave", `${Math.max(0, n) * 22}ms`);
        tile.setAttribute("aria-label", `マス ${i + 1}${fixed ? `、必要な数字は ${fixed}` : ""}${filled ? `、つないだ数字は ${n + 1}` : ""}${cue ? "、次のマスで2につなぐ" : ""}${i === puzzle.start ? "、タップでやり直し" : ""}`);
      });
      const points = shown.map(i => {
        const t = tiles.get(i);
        return `${(t.offsetLeft + t.offsetWidth / 2) / el.tiles.clientWidth * 100},${(t.offsetTop + t.offsetHeight / 2) / el.tiles.clientHeight * 100}`;
      }).join(" ");
      el["path-line"].setAttribute("points", points);
      el["finish-line"].setAttribute("points", points);
    }
    function nextRun() {
      const run = createRun(previousIds);
      previousIds = run.ids;
      save("last-puzzles", run.ids);
      levels = run.levels;
      runCount++;
      guidePending = true;
    }
    function reset(index = levelIndex) {
      finale.cancel();
      finishPhase = "none";
      autoAdvance.cancel();
      clearTimers();
      audio.stop();
      stopDrag();
      levelIndex = index;
      state = "playing";
      path = [level().start];
      entryNext = getHint(level(), path);
      buildBoard();
      draw();
      message();
    }
    function pauseFormal() {
      autoAdvance.pause();
      finale.pause();
      stopDrag();
      audio.stop();
      const running = el.game.getAnimations({
        subtree: true
      }).filter(a => a.playState === "running");
      for (const animation of running) {
        animation.pause();
        if (!pausedAnimations.includes(animation)) pausedAnimations.push(animation);
      }
    }
    function resumeFormal() {
      pausedAnimations.forEach(a => {
        try {
          a.play();
        } catch {}
      });
      pausedAnimations = [];
      autoAdvance.resume();
      finale.resume();
    }
    function setHostActive(active) {
      if (hostActive === active) return;
      hostActive = active;
      if (!active) {
        pauseFormal();
        if (!document.hidden) demo.start({
          reduced: reduced()
        });
      } else {
        demo.stop();
        audio.stop();
        if (!document.hidden) resumeFormal();
      }
      draw();
    }
    function startGame() {
      setHostActive(true);
      if (levels) return;
      demo.stop();
      nextRun();
      reset(0);
    }
    function attempt(index) {
      if (!hostActive || state !== "playing") return;
      const puzzle = level();
      if (index === puzzle.start && path.length > 2) {
        reset();
        audio.step(1);
        return;
      }
      const result = validateMove(puzzle, path, index);
      if (result.kind === "same") return;
      if (result.kind === "invalid") {
        const tile2 = tiles.get(index);
        if (!tile2) return;
        tile2.classList.remove("invalid");
        void tile2.offsetWidth;
        tile2.classList.add("invalid");
        later(() => tile2.classList.remove("invalid"), 300);
        audio.error();
        message(result.reason === "visited" ? "1マスずつなぞって戻ろう。" : result.reason === "missed-fixed" ? `順番に ${path.length + 1} までつなごう。` : puzzle.fixed[index] && puzzle.fixed[index] !== path.length + 1 ? `順番に ${puzzle.fixed[index]} までつなごう。` : "隣のマスにつなごう。", true);
        return;
      }
      if (result.kind === "advance") guidePending = false;
      path = result.path;
      draw();
      message(`つないだ数 ${path.length}.`);
      audio.step(path.length);
      const tile = tiles.get(index);
      tile.classList.remove("just-filled");
      void tile.offsetWidth;
      tile.classList.add("just-filled");
      later(() => tile.classList.remove("just-filled"), 200);
      if (result.won) {
        state = "won";
        finishPhase = levelIndex === 2 ? "confirm" : "none";
        stopDrag();
        clearTimers();
        draw();
        message("全部つながった！");
        audio.win();
        if (levelIndex < 2) autoAdvance.start(3400, document.hidden);else finale.start(reduced() ? 1200 : 2100, document.hidden);
      }
    }
    el.replay.addEventListener("click", () => {
      if (hostActive && state === "won" && levelIndex === 2 && finishPhase === "ready") {
        nextRun();
        reset(0);
      }
    });
    el.tiles.addEventListener("click", e => {
      if (!hostActive || performance.now() < suppressClickUntil) return;
      const tile = e.target.closest("[data-index]");
      if (tile) {
        void audio.unlock();
        attempt(Number(tile.dataset.index));
      }
    });
    el.board.addEventListener("pointerdown", e => {
      if (!hostActive || e.isPrimary === false || state !== "playing") return;
      const tile = e.target.closest("[data-index]");
      if (!tile || Number(tile.dataset.index) !== path.at(-1)) return;
      void audio.unlock();
      pointerId = e.pointerId;
      dragged = false;
      el.board.setPointerCapture(e.pointerId);
    });
    el.board.addEventListener("pointermove", e => {
      if (!hostActive || pointerId !== e.pointerId || state !== "playing") return;
      const tile = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-index]");
      if (tile && el.tiles.contains(tile) && Number(tile.dataset.index) !== path.at(-1)) {
        dragged = true;
        attempt(Number(tile.dataset.index));
      }
    });
    function release(e) {
      if (e.pointerId !== pointerId) return;
      if (dragged) suppressClickUntil = performance.now() + 80;
      stopDrag();
    }
    el.board.addEventListener("pointerup", release);
    el.board.addEventListener("pointercancel", release);
    el.board.addEventListener("lostpointercapture", () => {
      pointerId = null;
      dragged = false;
    });
    el.board.addEventListener("contextmenu", e => e.preventDefault());
    var demo = new IdleDemo(shown => {
      if (hostActive) return;
      renderDemo(shown);
      if (shown.length > 1 && !reduced()) audio.step(shown.length);
    });
    var host = window.PlayableHostV1(window, {
      phase: () => hostActive ? state : "idle",
      start: startGame,
      activity: setHostActive
    });
    audio.setMuted(muted);
    window.addEventListener("coinnects-mute", event => {
      muted = Boolean(event.detail);
      save("muted", muted);
      audio.setMuted(muted);
    });
    if (host.enabled) {
      draw();
      demo.start({
        reduced: reduced()
      });
    } else startGame();
    new ResizeObserver(draw).observe(el.board);
    addEventListener("blur", () => {
      stopDrag();
      audio.stop();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        demo.stop();
        pauseFormal();
      } else if (!hostActive) demo.start({
        reduced: reduced()
      });else resumeFormal();
    });
    addEventListener("pagehide", () => {
      demo.stop();
      pauseFormal();
      clearTimers();
    });
    addEventListener("pageshow", event => {
      if (event.persisted && levels) {
        pausedAnimations = [];
        nextRun();
        reset(0);
      }
      if (!document.hidden) {
        if (!hostActive) demo.start({
          reduced: reduced()
        });else resumeFormal();
      }
    });
    motion.addEventListener("change", () => {
      if (!hostActive) demo.start({
        reduced: reduced()
      });
      draw();
    });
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
      surface.current.textContent = "ゲームを読み込めませんでした。";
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
