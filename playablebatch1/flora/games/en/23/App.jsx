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
/* Exact font asset/family from 26's Italian Food Wheel. */
@font-face{
font-family:Food Hand;src:url('./assets/AmaticSC-Bold.ttf') format('truetype');font-style:normal;font-weight:700;font-display:swap}

:root{
--butter:#f5e6b8;--brown:#422b26;--paper:#e9dec5;--ink:#30261f;--teal:#287e6c;--card-size:48px;font-family:Food Hand,"Kaiti SC",STKaiti,cursive;font-weight:700;font-synthesis:none;color:var(--ink);background:var(--brown)}

*{
box-sizing:border-box;-webkit-tap-highlight-color:transparent}

body{
margin:0;min-height:100svh;padding:12px;display:grid;place-items:center;background-image:linear-gradient(90deg,#bb976622 .6px,transparent .6px),linear-gradient(#bb976622 .6px,transparent .6px);background-size:8px 8px}

button{
font:inherit;color:inherit;cursor:pointer;touch-action:manipulation}
button:disabled{
cursor:default}
button:focus-visible{
outline:2px solid #77cbb1;outline-offset:4px}
button svg{
pointer-events:none}
svg{
fill:none;stroke:currentColor;stroke-width:1.3;stroke-linecap:round;stroke-linejoin:round}
p{
margin:0}

.game{
position:relative;isolation:isolate;width:min(100%,406px);height:min(calc(100svh - 24px),680px);min-height:500px;padding:18px 18px 38px;display:grid;grid-template-rows:52px minmax(230px,1fr) 104px;gap:18px;background:transparent;border:1px solid transparent;box-shadow:none}

.toolbar{
display:grid;grid-template-columns:1fr 86px 1fr;align-items:center;gap:8px;min-width:0}
.utilities{
display:flex;align-items:center;gap:8px}
.utilities:last-child{
justify-content:flex-end}

.round{
position:relative;display:grid;place-items:center;width:30px;height:30px;flex:0 0 30px;border:1.2px solid #191c15;border-radius:50%;background:#dfa071;padding:6px;box-shadow:-1px 1.5px 0 #1c1a15}

.round::before{
content:'';position:absolute;inset:-6px;border-radius:50%}
.round svg{
width:17px;height:17px}
.round.reset{
background:#e7be57}
.round.help{
background:#b7a0d4;font-size:29px;line-height:1;padding:0 0 2px}
.round:disabled{
opacity:.38}
.round:active:not(:disabled){
transform:translateY(1px);box-shadow:none}

.level{
position:relative;height:37px;padding:3px;border:1.2px solid #151f18;border-radius:24px;background:#287e6c;box-shadow:0 1px 0 #161e17}

.level-face{
height:100%;border:1px solid #232820;border-radius:21px;background:#f2e8cf;display:flex;align-items:center;justify-content:center;gap:7px;padding-bottom:1px}

.level-current{
font-size:30px;line-height:1;letter-spacing:.5px;color:#256e5b;-webkit-text-stroke:.5px #182c23;paint-order:stroke fill;transform:translateY(1px)}

.level-rest{
display:block;color:#256e5b;font-size:23px;line-height:1;letter-spacing:2px;padding-top:3px;-webkit-text-stroke:.25px #182c23;paint-order:stroke fill}

.board-surface{
position:relative;background-color:var(--paper);background-image:radial-gradient(#76694e45 .6px,transparent .8px);background-size:17px 17px;background-position:8px 8px;border:1px solid #20241c;box-shadow:0 1.5px 0 #181c14;overflow:visible}

.board{
display:grid;grid-template-columns:repeat(var(--columns,5),var(--pitch,44px));grid-template-rows:repeat(var(--rows,5),var(--pitch,44px));position:absolute;left:50%;top:50%;transform:translate(-50%,-50%)}

.cell{
min-width:0;min-height:0;margin:2px;position:relative;display:grid;place-items:center;padding:0;border:1px solid var(--ink);border-radius:1px;background:#f5ecd9;color:var(--ink);box-shadow:0 1px 1px #49493445;transition:background 150ms}

.cell .letter{
position:absolute;inset:0;display:grid;place-items:center;font-size:var(--glyph,42px);font-weight:700;line-height:1;letter-spacing:0;padding-bottom:2px}

.cell.empty::after{
content:'';width:3px;height:3px;border-radius:50%;background:#91836465}
.cell.fixed{
background:#cbd0b8;box-shadow:none}
.cell.fixed::after{
content:'';position:absolute;top:4px;right:4px;width:3px;height:3px;border:.8px solid #596852;border-radius:50%}
.cell.filled{
background:var(--tile)}

.cell.current,.cell:focus-visible{
outline:2px solid var(--teal);outline-offset:1px;z-index:1}
.cell.current.empty{
background:#f6d778}
.cell.correct:not(.current){
box-shadow:0 1.5px 0 #54775b}
.cell.error::before{
content:'';position:absolute;bottom:3px;left:50%;width:9px;height:1.5px;transform:translateX(-50%);background:#a13e32}
.cell.enter .letter{
animation:place-letter 180ms cubic-bezier(.2,.8,.2,1)}

@keyframes place-letter{
from{
transform:translateY(-6px);opacity:.3}
to{
transform:translateY(0);opacity:1}
}

.actions{
position:relative;display:grid;place-items:center;min-width:0}

.rack{
display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;width:100%;height:100%;padding:0}

.rack-row{
display:flex;justify-content:center;gap:8px;width:100%}

.pool-slot{
position:relative;width:var(--card-size);height:var(--card-size);flex:0 0 var(--card-size)}

.pool-slot.vacant::after{
content:'';position:absolute;inset:0;border:1px dashed #d2c5a52b;border-radius:1px;pointer-events:none}

.pool-tile{
position:relative;display:block;width:100%;height:100%;padding:0;border:1px solid #25291f;border-radius:1px;background-color:var(--tile);background-image:radial-gradient(#38372114 .45px,transparent .65px);background-size:4px 4px;box-shadow:0 1px 2px #141c1838;outline-offset:3px}

.pool-tile[hidden]{
display:none}

.card-letter{
position:absolute;inset:0;display:grid;place-items:center;padding-bottom:2px;font-size:40px;line-height:1;letter-spacing:.4px;pointer-events:none}

.pool-tile:active:not(:disabled){
translate:0 2px}
.pool-tile:disabled{
opacity:.4}

.paper-button{
min-width:136px;min-height:44px;padding:5px 24px 7px;border:1px solid #22291e;border-radius:24px;box-shadow:0 1.5px 0 #181e1680;background:#e7be57;font-size:29px;line-height:1;letter-spacing:1px}
.paper-button:active{
transform:translateY(1px);box-shadow:none}
.start{
position:absolute}
.again{
background:#a0c8ad}

.outcome{
position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:12px}
.completion{
display:flex;align-items:center;justify-content:center;gap:7px;font-size:26px;line-height:1;color:#d8e5cb;letter-spacing:.8px}
.completion svg{
width:17px;height:17px}

[data-phase=start] .rack,[data-phase=start] .outcome,[data-phase=start] .reset{
visibility:hidden;pointer-events:none}

[data-phase=playing] .start,[data-phase=playing] .outcome,[data-phase=won] .rack,[data-phase=won] .start{
visibility:hidden;pointer-events:none}

[data-phase=won] .level{
background:#70af8c}
[data-phase=won] .cell{
box-shadow:0 1.5px 0 #54775b}
[data-phase=won] .cell .letter{
animation:complete-letter 380ms ease-out both;animation-delay:var(--delay,0ms)}

@keyframes complete-letter{
0%{
transform:translateY(0)}
40%{
transform:translateY(-3px)}
100%{
transform:translateY(0)}
}

[data-hosted=true][data-phase=start] .start,[data-hosted=true][inert] .actions,[data-hosted=true][inert] .reset{
visibility:hidden;pointer-events:none}

dialog{
width:min(calc(100% - 40px),330px);padding:24px;background:#f2e8cf;color:var(--ink);border:1px solid var(--ink);border-radius:3px;box-shadow:2px 3px 0 #181e1650}
dialog::backdrop{
background:#211a12b5}
dialog h2{
font:700 31px/1.1 Food Hand,"Kaiti SC",STKaiti,cursive;margin:0}
dialog p{
font-size:24px;line-height:1.25;margin:18px 0}
.dialog-heading{
display:flex;align-items:center;gap:8px;justify-content:space-between}
.close{
background:none;border:0;font-size:30px;width:32px;height:32px}
.help-dialog .paper-button{
width:100%}
.dialog-actions{
display:flex;gap:12px;align-items:center}
.dialog-actions button{
flex:1;min-width:0;font-size:23px}
.cancel-reset{
background:none;border:0;min-height:44px}
.sr-only{
position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}

@media(max-width:350px){
:root{
--card-size:44px}
.game{
gap:15px;grid-template-rows:48px minmax(220px,1fr) 104px}
.toolbar{
grid-template-columns:1fr 82px 1fr;gap:5px}
.utilities{
gap:6px}
.round{
width:28px;height:28px;flex-basis:28px;padding:5px}
.level{
height:35px}
.level-current{
font-size:30px}
.card-letter{
font-size:37px}
}

@media(max-height:550px){
.game{
min-height:480px;grid-template-rows:46px minmax(210px,1fr) 104px;gap:12px}
}

@media(prefers-reduced-motion:reduce){
*,*::before,*::after{
animation:none!important;transition:none!important}
}

/* R5: add only the remaining-Hint label, without moving the approved toolbar. */
.hint-control{
position:relative}
.hint-count{
position:absolute;top:calc(50% + 20px);right:0;width:30px;text-align:center;font-size:16px;line-height:1;letter-spacing:.3px;color:#eee0c4;white-space:nowrap;pointer-events:none}

[data-phase=start] .hint-count{
visibility:hidden}

@media(max-width:350px){
.hint-count{
width:28px}
}

@media(max-height:550px){
.hint-count{
top:calc(50% + 18px);font-size:14px}
}

/* The standalone demo starts from the board surface, without a Play control. */
[data-phase=start] .board-surface{
pointer-events:none}

/* Word feedback never changes letter colours or board/rack geometry. */
.cell.error::before{
bottom:2px;width:calc(100% - 10px);height:2px;background:none;border-bottom:2px dashed #873e32}

.cell.rejected{
animation:reject-word 340ms ease-out}

.cell.rejected::after,.cell.confirmed::after{
position:absolute;inset:2px 2px auto auto;display:grid;place-items:center;width:12px;height:12px;border-radius:50%;background:#fff4dc;font:600 12px/1 Arial,sans-serif;pointer-events:none}

.cell.rejected::after{
content:'×';color:#873e32}

.cell.confirmed::after{
content:'✓';color:#256e5b}

@keyframes reject-word{
0%,100%{
transform:translateX(0)}
20%,60%{
transform:translateX(-3px)}
40%,80%{
transform:translateX(3px)}
}

.error-message{
position:absolute;inset:0;display:flex;align-items:center;justify-content:center;gap:9px;color:#f2e8cf;font-size:29px;line-height:1;letter-spacing:.5px;pointer-events:none}

.error-message[hidden]{
display:none}
.error-symbol{
display:grid;place-items:center;width:22px;height:22px;border:1px solid #df928b;border-radius:50%;color:#efb5a2;font:400 19px/1 Arial,sans-serif}

[data-full-error=true] .rack{
visibility:hidden;pointer-events:none}


/* Standby only: preserve toolbar geometry for the first real interaction. */
[data-phase=start] .level{
visibility:hidden;pointer-events:none}

.cell.demo-enter .letter{
animation:place-letter 180ms cubic-bezier(.2,.8,.2,1)}


/* Standby shares the exact playing geometry; only controls are hidden. */
[data-phase=start] .hint-control{
visibility:hidden;pointer-events:none}


/* Give the letter cards more breathing room without moving the board. */
[data-phase=playing] .rack{
translate:0 10px}


/* A 5x5 word grid has equal visible padding on every edge, at the approved width. */
.game[data-square=true]{
grid-template-rows:var(--toolbar-row,52px) minmax(max-content,1fr) var(--rack-height,104px)}

.game[data-square=true] .board-surface{
aspect-ratio:1;align-self:start}

.game[data-compact-rack=true] .rack{
flex-direction:row;gap:var(--compact-rack-gap,8px)}

.game[data-compact-rack=true] .rack-row{
display:contents}

@media(max-width:350px){
.game[data-square=true]{
--toolbar-row:48px}
}

@media(max-height:550px){
.game[data-square=true]{
--toolbar-row:46px}
.game[data-square=true][data-compact-rack=true]{
--rack-height:var(--card-size)}
}


/* Selection and Hint protection stay inside the existing cells. */
.cell.moving{
outline:2px dashed var(--teal);outline-offset:1px;box-shadow:inset 0 0 0 2px #287e6c38;z-index:1}

.cell.hint-locked::after{
content:'';position:absolute;top:4px;right:4px;width:3px;height:3px;border:1px solid #285b49;border-radius:50%}


/* R7 palette restoration only. R20 layout, controls and border removal stay intact. */
:root{
--butter:#f3e9b2;--brown:#3b2d20;--paper:#cfcebf;--ink:#25251e;--teal:#3f9982;background:var(--brown)}

body{
background-image:linear-gradient(90deg,#aa8c5f22 .6px,transparent .6px),linear-gradient(#aa8c5f22 .6px,transparent .6px)}

button:focus-visible{
outline-color:#71cbb2}

.round{
background:#c89d7e}
.round.reset{
background:#cbbc78}
.round.help{
background:#b7a8ba}

.level{
background:#3f9982}
.level-face{
background:#d4d7cb}

.level-current{
color:#327d67}
.level-rest{
color:#286c56}

.board-surface{
background-image:radial-gradient(#3d423a52 .6px,transparent .8px)}

.cell{
background:#dedbca}
.cell.fixed{
background:#bfc2af}
.cell.filled{
background:var(--tile)}

.cell.empty::after{
background:#777b6850}
.cell.fixed::after{
border-color:#5e6854}

.cell.current.empty{
background:#eddfa6}

.paper-button{
background:#d8c688}
.again{
background:#bcc6a9}

.completion{
color:#c6d0b3}
[data-phase=won] .level{
background:#86ac90}

dialog{
background:#e5e1ce}
.hint-count{
color:#d5cfbc}

/* Later feedback and movement states inherit the same muted palette. */
.cell.error::before{
border-bottom-color:#9c4a36}

.cell.rejected::after,.cell.confirmed::after{
background:#e5e1ce}

.cell.rejected::after{
color:#9c4a36}
.cell.confirmed::after{
color:#327d67}

.error-message{
color:#e5e1ce}
.error-symbol{
border-color:#d1b3af;color:#d1b3af}

.cell.moving{
box-shadow:inset 0 0 0 2px #3f998238}

.cell.hint-locked::after{
border-color:#327d67}


/* Keep the board, letter pool and controls reachable on short landscape screens. */
@media (min-width:600px) and (max-height:500px) {

 body{
height:100svh;min-height:0;overflow:hidden}

 .game,.game[data-square=true]{
width:min(100%,780px);height:calc(100svh - 24px);min-height:0;padding:12px;gap:12px 24px;grid-template-columns:minmax(0,1fr) minmax(180px,.7fr);grid-template-rows:52px minmax(0,1fr)}

 .toolbar{
grid-column:2;grid-row:1}

 .game .board-surface{
grid-column:1;grid-row:1 / span 2;width:100%;height:100%;min-height:0;aspect-ratio:auto;align-self:stretch}

 .actions{
grid-column:2;grid-row:2;min-height:0}

 .game[data-compact-rack=true] .rack{
flex-direction:column;gap:8px}

 .game[data-compact-rack=true] .rack-row{
display:flex}

 .rack-row{
gap:6px}
.pool-slot{
width:min(var(--card-size),calc((100% - 30px)/6));flex:0 1 min(var(--card-size),calc((100% - 30px)/6));height:auto;aspect-ratio:1}
.card-letter{
font-size:clamp(24px,4vw,40px)}

 [data-phase=playing] .rack{
translate:none}

 .completion{
font-size:24px;text-align:center}

 dialog{
max-height:calc(100svh - 24px);overflow:auto}

}

`;
const sceneMarkup = `<main class="game" data-phase="start" aria-label="Crossword letter pool">
 <header class="toolbar">
  <div class="utilities">
   <button class="round reset" aria-label="Restart puzzle"><svg viewBox="0 0 24 24"><path d="M4 8a8 8 0 1 1 0 8M4 3v5h5"/></svg></button>
  </div>
  <div class="level" aria-label="Puzzle 1 of 3"><div class="level-face"><span class="level-current" aria-hidden="true">1</span><span class="level-rest" aria-hidden="true">/ 3</span></div></div>
  <div class="utilities hint-control">
   <button class="round help" aria-label="Hint" aria-describedby="hint-remaining" title="Hint">?</button>
   <span id="hint-remaining" class="hint-count" aria-live="polite">3 left</span>
  </div>
 </header>
 <section class="board-surface" aria-label="Puzzle board"><div class="board" role="group" aria-label="Letter spaces"></div></section>
 <footer class="actions">
  <div class="rack" role="group" aria-label="Available letter cards"></div>
  <p class="error-message" hidden aria-hidden="true"><span class="error-symbol">×</span><span>Not quite yet</span></p>
  <div class="outcome"><p class="completion"><svg viewBox="0 0 24 24"><path d="m4 12 5 5L20 6"/></svg><span>Complete</span></p><button class="paper-button again">Next Puzzle</button></div>
 </footer>
 <span class="sr-only announcement" aria-live="polite"></span>
</main>
<dialog class="reset-dialog" aria-labelledby="reset-title"><h2 id="reset-title">Restart this puzzle?</h2><div class="dialog-actions"><button class="cancel-reset">Keep Playing</button><button class="confirm-reset paper-button">Restart</button></div></dialog>`;
const labelKeys = {
  "Crossword letter pool": "LABEL_1",
  "Next Puzzle": "LABEL_2",
  "Available letter cards": "LABEL_3",
  "Restart this puzzle?": "LABEL_4",
  "Restart puzzle": "LABEL_5",
  "Not quite yet": "LABEL_6",
  "Puzzle 1 of 3": "LABEL_7",
  "Letter spaces": "LABEL_8",
  "Keep Playing": "LABEL_9",
  "Puzzle board": "LABEL_10",
  "Complete": "LABEL_11",
  "Restart": "LABEL_12",
  "3 left": "LABEL_13",
  "Hint": "LABEL_14",
  "English Crossword": "GAME_TITLE"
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
  for (const [key, value] of Object.entries({})) document.body.setAttribute(key, value);
  document.title = textSettings.GAME_TITLE || "English Crossword";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);

  // host-bridge.js
  (function install_host_bridge_js() {
    /* Optional same-origin local preview lifecycle. No registry/public host changes. */
    (() => {
      const q = new URLSearchParams(location.search),
        session = q.get('psession');
      let enabled = false;
      try {
        enabled = parent !== window && q.getAll('phost').length === 1 && q.get('phost') === '1' && q.getAll('psession').length === 1 && /^[a-f0-9]{32}$/.test(session || '') && new URL(document.referrer).origin === location.origin;
      } catch (_) {}
      if (!enabled) return;
      let active = false,
        started = false,
        ready = false;
      const root = () => document.querySelector('.game');
      function reply(type) {
        parent.postMessage({
          channel: 'playable-host',
          version: 1,
          session,
          type,
          capabilities: ['activity-v1']
        }, location.origin);
      }
      function activity(on) {
        active = on;
        root().inert = !on;
        if (!on) document.activeElement?.blur();
      }
      for (const type of ['keydown', 'pointerdown', 'click']) document.addEventListener(type, e => {
        if (e.target instanceof Element && e.target.closest('#resource-recovery')) return;
        if (!active) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      }, true);
      addEventListener('message', e => {
        const m = e.data;
        if (e.source !== parent || e.origin !== location.origin || !m || m.channel !== 'playable-host' || m.version !== 1 || m.session !== session || !ready) return;
        if (m.type === 'init') reply('ready');else if (m.type === 'start' && ['tap-to-play', 'original-view'].includes(m.reason)) {
          if (!started) {
            started = true;
            activity(true);
            document.dispatchEvent(new Event('playable23-host-start'));
          }
          reply('started');
        } else if (m.type === 'activity' && typeof m.active === 'boolean') activity(started && m.active);
      });
      function loaded() {
        ready = true;
        root().dataset.hosted = 'true';
        activity(false);
        reply('ready');
      }
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', loaded, {
        once: true
      });else loaded();
    })();
  })();

  // gameModules
  await async function startGame() {
    // puzzles.mjs
    var word = (answer, x, y, direction) => ({
      answer,
      x,
      y,
      direction
    });
    var DIFFICULTY_TIERS = ["easy", "medium", "hard"];
    var PUZZLES = [{
      id: "everyday-table",
      difficulty: "easy",
      width: 5,
      height: 5,
      fixed: ["1,0", "1,3", "1,4", "0,1"],
      words: [word("APPLE", 0, 1, "across"), word("SPOON", 1, 0, "down")],
      rack: ["P", "L", "O", "E"]
    }, {
      id: "everyday-home",
      difficulty: "medium",
      width: 6,
      height: 4,
      fixed: ["0,0", "1,0", "4,0", "1,3"],
      words: [word("ORANGE", 0, 0, "across"), word("GATE", 4, 0, "down"), word("CAKE", 1, 3, "across")],
      rack: ["A", "T", "E", "N", "K"]
    }, {
      id: "everyday-around",
      difficulty: "hard",
      width: 6,
      height: 5,
      fixed: ["5,0", "3,2", "2,3", "0,4"],
      words: [word("RAIN", 2, 0, "across"), word("AREA", 3, 0, "down"), word("SOFA", 0, 3, "across"), word("FISH", 0, 1, "down")],
      rack: ["F", "O", "R", "I", "S", "A"]
    }, {
      id: "everyday-04",
      difficulty: "easy",
      width: 5,
      height: 5,
      fixed: ["1,0", "1,3", "1,4", "0,1"],
      words: [word("BREAD", 0, 1, "across"), word("CREAM", 1, 0, "down")],
      rack: ["R", "A", "D", "E"]
    }, {
      id: "everyday-05",
      difficulty: "medium",
      width: 6,
      height: 4,
      fixed: ["0,0", "1,0", "4,0", "1,3"],
      words: [word("BUTTER", 0, 0, "across"), word("EAST", 4, 0, "down"), word("BOAT", 1, 3, "across")],
      rack: ["A", "O", "R", "S", "T"]
    }, {
      id: "everyday-06",
      difficulty: "easy",
      width: 6,
      height: 5,
      fixed: ["3,0", "3,3", "5,0", "0,4", "2,0", "3,1", "0,1", "1,3"],
      words: [word("BLUE", 2, 0, "across"), word("LAKE", 3, 0, "down"), word("KITE", 0, 3, "across"), word("BIKE", 0, 1, "down")],
      rack: ["I", "K", "T", "U"]
    }, {
      id: "everyday-07",
      difficulty: "medium",
      width: 5,
      height: 5,
      fixed: ["1,0", "1,3", "1,4"],
      words: [word("PLANT", 0, 1, "across"), word("FLOOR", 1, 0, "down")],
      rack: ["L", "N", "O", "P", "T", "A"]
    }, {
      id: "everyday-08",
      difficulty: "medium",
      width: 6,
      height: 4,
      fixed: ["0,0", "1,0", "4,0", "1,3"],
      words: [word("LETTER", 0, 0, "across"), word("EYES", 4, 0, "down"), word("CARS", 1, 3, "across")],
      rack: ["R", "S", "T", "Y", "A", "E"]
    }, {
      id: "everyday-09",
      difficulty: "hard",
      width: 6,
      height: 5,
      fixed: ["5,0", "3,2", "2,3", "0,4"],
      words: [word("BOOK", 2, 0, "across"), word("OATS", 3, 0, "down"), word("TOYS", 0, 3, "across"), word("HATS", 0, 1, "down")],
      rack: ["O", "T", "A", "B", "H", "S"]
    }, {
      id: "everyday-10",
      difficulty: "medium",
      width: 5,
      height: 5,
      fixed: ["1,0", "1,3", "1,4"],
      words: [word("CLOUD", 0, 1, "across"), word("SLEEP", 1, 0, "down")],
      rack: ["O", "U", "C", "D", "E", "L"]
    }, {
      id: "everyday-11",
      difficulty: "easy",
      width: 6,
      height: 4,
      fixed: ["0,0", "1,0", "4,0", "1,3", "2,0", "4,1", "2,3"],
      words: [word("BOTTLE", 0, 0, "across"), word("LEAF", 4, 0, "down"), word("ROOF", 1, 3, "across")],
      rack: ["E", "F", "O", "T", "A"]
    }, {
      id: "everyday-12",
      difficulty: "hard",
      width: 6,
      height: 5,
      fixed: ["5,0", "3,2", "2,3", "0,4"],
      words: [word("COOK", 2, 0, "across"), word("OPEN", 3, 0, "down"), word("LION", 0, 3, "across"), word("COLD", 0, 1, "down")],
      rack: ["C", "I", "L", "O", "P", "N"]
    }, {
      id: "everyday-13",
      difficulty: "easy",
      width: 5,
      height: 5,
      fixed: ["1,0", "1,3", "1,4", "0,1"],
      words: [word("GRASS", 0, 1, "across"), word("TRAIN", 1, 0, "down")],
      rack: ["R", "S", "A"]
    }, {
      id: "everyday-14",
      difficulty: "hard",
      width: 6,
      height: 4,
      fixed: ["0,0", "4,0", "1,3"],
      words: [word("MARKET", 0, 0, "across"), word("EAST", 4, 0, "down"), word("SALT", 1, 3, "across")],
      rack: ["L", "R", "S", "T", "A", "K"]
    }, {
      id: "everyday-15",
      difficulty: "medium",
      width: 6,
      height: 5,
      fixed: ["3,0", "3,3", "5,0", "0,4", "3,1"],
      words: [word("DRAW", 2, 0, "across"), word("READ", 3, 0, "down"), word("ROAD", 0, 3, "across"), word("FARM", 0, 1, "down")],
      rack: ["F", "O", "R", "A", "D"]
    }, {
      id: "everyday-16",
      difficulty: "easy",
      width: 5,
      height: 5,
      fixed: ["1,0", "1,3", "1,4", "0,1"],
      words: [word("TABLE", 0, 1, "across"), word("WATER", 1, 0, "down")],
      rack: ["B", "E", "L", "T", "A"]
    }, {
      id: "everyday-17",
      difficulty: "hard",
      width: 6,
      height: 4,
      fixed: ["0,0", "4,0", "1,3"],
      words: [word("PENCIL", 0, 0, "across"), word("IRON", 4, 0, "down"), word("CORN", 1, 3, "across")],
      rack: ["N", "O", "R", "C", "L", "E"]
    }, {
      id: "everyday-18",
      difficulty: "easy",
      width: 6,
      height: 5,
      fixed: ["3,0", "3,3", "5,0", "0,4", "2,0", "3,1", "0,1", "1,3"],
      words: [word("FROG", 2, 0, "across"), word("REST", 3, 0, "down"), word("COAT", 0, 3, "across"), word("FACE", 0, 1, "down")],
      rack: ["A", "C", "O", "S"]
    }, {
      id: "everyday-19",
      difficulty: "medium",
      width: 6,
      height: 4,
      fixed: ["0,0", "1,0", "4,0", "1,3"],
      words: [word("TOMATO", 0, 0, "across"), word("TREE", 4, 0, "down"), word("GAME", 1, 3, "across")],
      rack: ["R", "A", "E", "M", "O"]
    }, {
      id: "everyday-20",
      difficulty: "hard",
      width: 6,
      height: 5,
      fixed: ["5,0", "3,2", "2,3", "0,4"],
      words: [word("GRAY", 2, 0, "across"), word("RING", 3, 0, "down"), word("SING", 0, 3, "across"), word("FAST", 0, 1, "down")],
      rack: ["G", "I", "S", "A", "F", "R"]
    }];
    function blueprint(level) {
      const p = PUZZLES[level];
      if (!p) throw Error("Unknown puzzle");
      const cells2 = /* @__PURE__ */new Map();
      const words = p.words.map((w, index) => ({
        ...w,
        index,
        cells: [...w.answer].map((letter, i) => {
          const x = w.x + (w.direction === "across" ? i : 0),
            y = w.y + (w.direction === "down" ? i : 0),
            id = `${x},${y}`;
          if (x < 0 || y < 0 || x >= p.width || y >= p.height) throw Error("Out of bounds");
          if (cells2.has(id) && cells2.get(id).answer !== letter) throw Error("Inconsistent crossing");
          if (!cells2.has(id)) cells2.set(id, {
            id,
            x,
            y,
            answer: letter,
            fixed: p.fixed.includes(id),
            words: []
          });
          cells2.get(id).words.push(index);
          return id;
        })
      }));
      const ordered = [...cells2.values()].sort((a, b) => a.y - b.y || a.x - b.x);
      const tokens = ordered.filter(c => !c.fixed).map((c, index) => ({
        id: `${p.id}:${index}`,
        letter: c.answer
      }));
      if (new Set(p.rack).size !== p.rack.length || p.rack.length > 6 || tokens.some(t => !p.rack.includes(t.letter)) || p.rack.some(l => !tokens.some(t => t.letter === l))) throw Error("Invalid rack groups");
      return {
        ...p,
        words,
        cells: ordered,
        tokens
      };
    }

    // model.mjs
    var SCHEMA = 3;
    var HINT_LIMIT = 3;
    function createGame(level = 0) {
      const board = blueprint(level);
      return {
        level,
        board,
        placed: {},
        selected: board.cells.find(c => !c.fixed).id,
        word: 0,
        history: [],
        hintsUsed: 0,
        locked: []
      };
    }
    var hintsRemaining = g => Math.max(0, HINT_LIMIT - g.hintsUsed);
    function restartGame(g) {
      const fresh = createGame(g.level);
      fresh.hintsUsed = g.hintsUsed;
      return fresh;
    }
    var cellAt = (g, id) => g.board.cells.find(c => c.id === id);
    var tokenAt = (g, id) => g.board.tokens.find(t => t.id === id);
    var isLocked = (g, id) => !!cellAt(g, id)?.fixed || g.locked.includes(id);
    function valueAt(g, id) {
      const c = cellAt(g, id);
      return c?.fixed ? c.answer : tokenAt(g, g.placed[id])?.letter || "";
    }
    var available = g => g.board.tokens.filter(t => !Object.values(g.placed).includes(t.id));
    function wordState(g, index) {
      const w = g.board.words[index],
        values = w.cells.map(id => valueAt(g, id));
      return values.some(v => !v) ? "open" : values.join("") === w.answer ? "correct" : "wrong";
    }
    var isSolved = g => g.board.words.every((_, i) => wordState(g, i) === "correct");
    var snapshot = g => ({
      placed: {
        ...g.placed
      },
      selected: g.selected,
      word: g.word
    });
    function record(g) {
      g.history.push(snapshot(g));
      if (g.history.length > 40) g.history.shift();
    }
    function select(g, id) {
      const c = cellAt(g, id);
      if (!c || isLocked(g, id) || isSolved(g)) return false;
      g.selected = id;
      if (!c.words.includes(g.word)) g.word = c.words[0];
      return true;
    }
    function place(g, tokenId) {
      const c = cellAt(g, g.selected),
        t = available(g).find(t2 => t2.id === tokenId);
      if (!c || isLocked(g, c.id) || !t || isSolved(g)) return false;
      record(g);
      g.placed[c.id] = t.id;
      return true;
    }
    function remove(g, id = g.selected) {
      const c = cellAt(g, id);
      if (!c || isLocked(g, id) || !g.placed[id] || isSolved(g)) return false;
      record(g);
      delete g.placed[id];
      g.selected = id;
      if (!c.words.includes(g.word)) g.word = c.words[0];
      return true;
    }
    function move(g, from, to) {
      const source = cellAt(g, from),
        target = cellAt(g, to);
      if (!source || !target || from === to || isLocked(g, from) || isLocked(g, to) || !g.placed[from] || isSolved(g)) return false;
      record(g);
      const token = g.placed[from],
        other = g.placed[to];
      if (other) g.placed[from] = other;else delete g.placed[from];
      g.placed[to] = token;
      g.selected = to;
      if (!target.words.includes(g.word)) g.word = target.words[0];
      return {
        from,
        to,
        token,
        other: other || null
      };
    }
    function hint(g) {
      if (!hintsRemaining(g) || isSolved(g)) return null;
      const needsHelp = id2 => {
        const c = cellAt(g, id2);
        return c && !isLocked(g, id2) && valueAt(g, id2) !== c.answer;
      };
      const id = [g.selected, ...g.board.words[g.word].cells, ...g.board.cells.map(c => c.id)].find(needsHelp);
      if (!id) return null;
      const target = cellAt(g, id),
        free = available(g).find(t => t.letter === target.answer);
      const donor = free ? null : g.board.cells.find(c => !isLocked(g, c.id) && c.id !== id && valueAt(g, c.id) === target.answer && c.answer !== target.answer);
      const tokenId = free?.id || donor && g.placed[donor.id];
      if (!tokenId) return null;
      record(g);
      const returnedToken = g.placed[id] || null;
      if (donor) delete g.placed[donor.id];
      g.placed[id] = tokenId;
      g.selected = id;
      if (!target.words.includes(g.word)) g.word = target.words[0];
      g.hintsUsed++;
      g.locked.push(id);
      return {
        cellId: id,
        letter: target.answer,
        reclaimedFrom: donor?.id || null,
        returnedToken
      };
    }
    function advance(g) {
      if (isSolved(g) || wordState(g, g.word) === "wrong") return;
      const ids = g.board.words[g.word].cells,
        start2 = ids.indexOf(g.selected);
      const next = [...ids.slice(start2 + 1), ...ids.slice(0, start2)].find(id => !cellAt(g, id).fixed && !g.placed[id]);
      if (next) {
        g.selected = next;
        return;
      }
      const blank = g.board.cells.find(c => !c.fixed && !g.placed[c.id]);
      if (blank) {
        g.selected = blank.id;
        g.word = blank.words[0];
      }
    }
    function serialize(g) {
      return {
        schema: SCHEMA,
        puzzle: g.board.id,
        level: g.level,
        ...snapshot(g),
        history: g.history,
        hintsUsed: g.hintsUsed,
        locked: [...g.locked]
      };
    }
    function restore(data) {
      if (!data || ![1, 2, SCHEMA].includes(data.schema) || !Number.isInteger(data.level) || !PUZZLES[data.level] || PUZZLES[data.level].id !== data.puzzle) return createGame();
      const g = createGame(data.level);
      g.hintsUsed = data.schema === 1 && data.hintsUsed === void 0 ? 0 : Number.isInteger(data.hintsUsed) && data.hintsUsed >= 0 ? Math.min(HINT_LIMIT, data.hintsUsed) : HINT_LIMIT;
      const valid = s => {
        if (!s || !s.placed || typeof s.placed !== "object" || Array.isArray(s.placed) || !Number.isInteger(s.word) || !g.board.words[s.word]) return null;
        const ids = Object.keys(s.placed),
          tokens = Object.values(s.placed);
        if (new Set(tokens).size !== tokens.length || ids.some(id => !cellAt(g, id) || cellAt(g, id).fixed) || tokens.some(id => !tokenAt(g, id))) return null;
        if (!cellAt(g, s.selected) || cellAt(g, s.selected).fixed || !cellAt(g, s.selected).words.includes(s.word)) return null;
        return {
          placed: {
            ...s.placed
          },
          selected: s.selected,
          word: s.word
        };
      };
      const state = valid(data);
      if (!state) return g;
      const locked = data.schema === SCHEMA ? data.locked : [];
      if (!Array.isArray(locked) || new Set(locked).size !== locked.length || locked.length > g.hintsUsed || locked.some(id => !cellAt(g, id) || cellAt(g, id).fixed || tokenAt(g, state.placed[id])?.letter !== cellAt(g, id).answer)) return g;
      Object.assign(g, state);
      g.locked = [...locked];
      if (Array.isArray(data.history)) g.history = data.history.slice(-40).map(valid).filter(Boolean);
      return g;
    }

    // session.mjs
    var ROUND_SIZE = 3;
    var ROUND_SCHEMA = 2;
    var indexOf = id => PUZZLES.findIndex(p => p.id === id);
    var cleanIds = list => Array.isArray(list) ? [...new Set(list.filter(id => indexOf(id) >= 0))].slice(0, ROUND_SIZE) : [];
    function pickTier(tier, excluded, random) {
      const bank = PUZZLES.filter(p => p.difficulty === tier).map(p => p.id);
      if (!bank.length) throw Error(`No puzzles in ${tier} tier`);
      const fresh = bank.filter(id => !excluded.has(id)),
        pool = fresh.length ? fresh : bank;
      return pool[Math.floor(random() * pool.length)];
    }
    function hintUsage(round2) {
      const used = {};
      for (const id2 of round2.puzzleIds) {
        const n = round2.hintUsage?.[id2];
        used[id2] = n === void 0 ? 0 : Number.isInteger(n) && n >= 0 ? Math.min(HINT_LIMIT, n) : HINT_LIMIT;
      }
      const id = round2.game.board.id;
      used[id] = Math.max(used[id] || 0, round2.game.hintsUsed);
      return used;
    }
    function atPosition(round2, position) {
      const used = hintUsage(round2),
        game2 = createGame(indexOf(round2.puzzleIds[position]));
      game2.hintsUsed = used[game2.board.id];
      return {
        ...round2,
        position,
        game: game2,
        hintUsage: used
      };
    }
    function restartRoundAtFirst(round2) {
      return atPosition(round2, 0);
    }
    function drawPuzzleIds(previous = [], random = Math.random) {
      const excluded = new Set(previous);
      return DIFFICULTY_TIERS.map(tier => pickTier(tier, excluded, random));
    }
    function createRound(previous = [], random = Math.random) {
      const previousPuzzleIds = cleanIds(previous),
        puzzleIds = drawPuzzleIds(previousPuzzleIds, random);
      return {
        puzzleIds,
        position: 0,
        previousPuzzleIds,
        game: createGame(indexOf(puzzleIds[0])),
        hintUsage: {}
      };
    }
    function nextRoundPuzzle(round2, random = Math.random) {
      if (!isSolved(round2.game)) return round2;
      if (round2.position === ROUND_SIZE - 1) return createRound(round2.puzzleIds, random);
      return atPosition(round2, round2.position + 1);
    }
    function serializeRound(round2) {
      return {
        roundSchema: ROUND_SCHEMA,
        puzzleIds: [...round2.puzzleIds],
        position: round2.position,
        previousPuzzleIds: [...round2.previousPuzzleIds],
        hintUsage: hintUsage(round2),
        game: serialize(round2.game)
      };
    }
    function migrateUntiered(data, random) {
      const existing = cleanIds(data.puzzleIds),
        previousPuzzleIds = cleanIds(data.previousPuzzleIds);
      const excluded = /* @__PURE__ */new Set([...existing, ...previousPuzzleIds]);
      const puzzleIds = DIFFICULTY_TIERS.map(tier => existing.find(id => PUZZLES[indexOf(id)].difficulty === tier) || pickTier(tier, excluded, random));
      const used = {};
      for (const id of puzzleIds) {
        const n = data.hintUsage?.[id];
        used[id] = n === void 0 ? 0 : Number.isInteger(n) && n >= 0 ? Math.min(HINT_LIMIT, n) : HINT_LIMIT;
      }
      if (puzzleIds.includes(data.game?.puzzle)) {
        const n = data.game.hintsUsed;
        const count = data.game.schema === 1 && n === void 0 ? 0 : Number.isInteger(n) && n >= 0 ? Math.min(HINT_LIMIT, n) : HINT_LIMIT;
        used[data.game.puzzle] = Math.max(used[data.game.puzzle], count);
      }
      const game2 = createGame(indexOf(puzzleIds[0]));
      game2.hintsUsed = used[game2.board.id];
      return {
        puzzleIds,
        position: 0,
        previousPuzzleIds,
        game: game2,
        hintUsage: used
      };
    }
    function restoreRound(data, random = Math.random) {
      if (!data || ![1, ROUND_SCHEMA].includes(data.roundSchema) || !Array.isArray(data.puzzleIds) || data.puzzleIds.length !== ROUND_SIZE || new Set(data.puzzleIds).size !== ROUND_SIZE || data.puzzleIds.some(id => indexOf(id) < 0) || !Number.isInteger(data.position) || data.position < 0 || data.position >= ROUND_SIZE) return createRound([], random);
      const puzzleId = data.puzzleIds[data.position];
      if (!data.game || ![1, 2, SCHEMA].includes(data.game.schema) || data.game.puzzle !== puzzleId) return createRound([], random);
      if (data.roundSchema === 1 || data.puzzleIds.some((id, i) => PUZZLES[indexOf(id)].difficulty !== DIFFICULTY_TIERS[i])) return migrateUntiered(data, random);
      const game2 = restore({
        ...data.game,
        level: indexOf(puzzleId)
      });
      const round2 = {
        puzzleIds: [...data.puzzleIds],
        position: data.position,
        previousPuzzleIds: cleanIds(data.previousPuzzleIds),
        game: game2,
        hintUsage: data.hintUsage
      };
      round2.hintUsage = hintUsage(round2);
      game2.hintsUsed = round2.hintUsage[game2.board.id];
      return round2;
    }
    function migrateLegacyRound(data, random = Math.random) {
      if (!data || ![1, 2, SCHEMA].includes(data.schema) || indexOf(data.puzzle) < 0) return createRound([], random);
      return migrateUntiered({
        puzzleIds: [data.puzzle],
        game: data
      }, random);
    }

    // audio.mjs
    function scheduleCue(context, kind, when = context.currentTime) {
      const nodes = [],
        notes = kind === "complete" ? [523.25, 659.25, 783.99] : kind === "wrong" ? [294, 220] : [kind === "erase" ? 330 : 560];
      notes.forEach((frequency, i) => {
        const oscillator = context.createOscillator(),
          gain = context.createGain();
        const start2 = when + i * (kind === "wrong" ? 0.08 : 0.095),
          duration = kind === "complete" ? 0.085 : kind === "wrong" ? 0.085 : kind === "erase" ? 0.05 : 0.075,
          peak = kind === "complete" ? 0.035 : kind === "wrong" ? 0.028 : kind === "erase" ? 0.025 : 0.045;
        oscillator.type = "sine";
        oscillator.frequency.setValueAtTime(frequency, start2);
        if (kind !== "complete") oscillator.frequency.exponentialRampToValueAtTime(frequency * 0.84, start2 + duration);
        gain.gain.setValueAtTime(0, start2);
        gain.gain.linearRampToValueAtTime(peak, start2 + 7e-3);
        gain.gain.exponentialRampToValueAtTime(1e-4, start2 + duration - 4e-3);
        gain.gain.linearRampToValueAtTime(0, start2 + duration);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(start2);
        oscillator.stop(start2 + duration + 0.01);
        oscillator.onended = () => {
          oscillator.disconnect();
          gain.disconnect();
        };
        nodes.push(oscillator);
      });
      return nodes;
    }
    function createSound() {
      let context,
        muted = false,
        enabled = false,
        ready,
        generation = 0;
      const active = /* @__PURE__ */new Set();
      try {
        muted = localStorage.getItem("playable-23-sound-muted") === "true";
      } catch (_) {}
      const stop = () => {
        generation++;
        for (const n of active) {
          try {
            n.stop();
          } catch (_) {}
        }
        active.clear();
      };
      return {
        get muted() {
          return muted;
        },
        setActive(value) {
          enabled = value;
          if (!enabled) stop();
        },
        unlock(event) {
          if (!(event?.isTrusted || navigator.userActivation?.isActive) || !enabled || muted || document.hidden) return;
          try {
            const Context = window.AudioContext || window.webkitAudioContext;
            if (!Context) return;
            context ??= new Context();
            ready = context.state === "suspended" ? context.resume().catch(() => {}) : Promise.resolve();
          } catch (_) {}
        },
        play(kind = "letter") {
          if (!enabled || muted || document.hidden || !context) return;
          stop();
          const ticket = generation;
          Promise.resolve(ready).then(() => {
            if (ticket !== generation || !enabled || muted || document.hidden || context.state !== "running") return;
            for (const node of scheduleCue(context, kind)) {
              active.add(node);
              node.addEventListener("ended", () => active.delete(node), {
                once: true
              });
            }
          });
        },
        toggle(event) {
          muted = !muted;
          if (muted) stop();else this.unlock(event);
          try {
            localStorage.setItem("playable-23-sound-muted", String(muted));
          } catch (_) {}
          return muted;
        },
        stop
      };
    }

    // feedback.mjs
    function inspectFeedback(game2) {
      const words = game2.board.words.map((word2, index) => ({
        state: wordState(game2, index),
        value: word2.cells.map(id => valueAt(game2, id)).join("")
      }));
      return {
        words,
        full: game2.board.cells.every(cell => !!valueAt(game2, cell.id))
      };
    }
    function changedFeedback(before, after) {
      const wrong = [],
        correct = [];
      after.words.forEach((word2, index) => {
        const old = before.words[index];
        if (word2.state === "wrong" && (old.state !== "wrong" || old.value !== word2.value)) wrong.push(index);
        if (word2.state === "correct" && old.state !== "correct") correct.push(index);
      });
      const fullWrong = after.full && after.words.some(word2 => word2.state === "wrong");
      return {
        wrong,
        correct,
        fullWrong,
        firstFullWrong: fullWrong && !before.full
      };
    }

    // app.mjs
    var $ = s => document.querySelector(s);
    var ui = {
      game: $(".game"),
      board: $(".board"),
      surface: $(".board-surface"),
      rack: $(".rack"),
      again: $(".again"),
      hint: $(".help"),
      reset: $(".reset-dialog")
    };
    var STORE = "playable:23:letter-pool:r7";
    var LEGACY_STORES = ["playable:23:letter-pool:r6", "playable:23:letter-pool:r5", "playable:23:letter-pool:r4"];
    var sound = createSound();
    var reduced = matchMedia("(prefers-reduced-motion: reduce)");
    var colors = ["#d8bf65", "#c0b1c7", "#a6b3a0", "#d1b3af", "#cf9c77", "#a9b7c3"];
    function loadSavedRound() {
      let loaded;
      try {
        const own = localStorage.getItem(STORE);
        if (own !== null) loaded = restoreRound(JSON.parse(own));else {
          const legacy = LEGACY_STORES.map(k => localStorage.getItem(k)).find(raw => raw !== null);
          loaded = legacy ? migrateLegacyRound(JSON.parse(legacy)) : createRound();
        }
      } catch (_) {
        loaded = createRound();
      }
      loaded = restartRoundAtFirst(loaded);
      try {
        localStorage.setItem(STORE, JSON.stringify(serializeRound(loaded)));
      } catch (_) {}
      return loaded;
    }
    var round = loadSavedRound();
    var game = round.game;
    var phase = "start";
    var demo = createGame(game.level);
    var demoTimer;
    var demoEntryTimer;
    var demoVisible = true;
    var demoDelay = 700;
    var returnFocus;
    var cells = /* @__PURE__ */new Map();
    var keys = /* @__PURE__ */new Map();
    var feedbackTimers = /* @__PURE__ */new Map();
    var movingFrom = null;
    var preferredColor = letter => ({
      H: 1,
      A: 2,
      R: 0,
      Y: 4,
      P: 3,
      T: 2,
      L: 1,
      N: 2,
      M: 4,
      O: 3,
      S: 0
    })[letter] ?? letter.charCodeAt(0) % 5;
    var letterColors = /* @__PURE__ */new Map();
    function assignLetterColors() {
      const used = /* @__PURE__ */new Set();
      letterColors = /* @__PURE__ */new Map();
      for (const letter of game.board.rack) {
        const preferred = preferredColor(letter),
          index = used.has(preferred) ? colors.findIndex((_, i) => !used.has(i)) : preferred;
        used.add(index);
        letterColors.set(letter, colors[index]);
      }
    }
    var color = letter => letterColors.get(letter) ?? colors[preferredColor(letter)];
    function save() {
      round.game = game;
      try {
        localStorage.setItem(STORE, JSON.stringify(serializeRound(round)));
      } catch (_) {
        notify("This browser cannot save progress.");
      }
    }
    function notify(text = "") {
      if (text) announce(text);
    }
    function announce(text) {
      $(".announcement").textContent = text;
    }
    function build() {
      movingFrom = null;
      clearWordFeedback();
      ui.game.dataset.square = String(game.board.width === 5 && game.board.height === 5);
      assignLetterColors();
      ui.board.replaceChildren();
      ui.rack.replaceChildren();
      cells.clear();
      keys.clear();
      ui.board.style.setProperty("--columns", game.board.width);
      ui.board.style.setProperty("--rows", game.board.height);
      for (const c of game.board.cells) {
        const b = document.createElement(c.fixed ? "span" : "button");
        b.className = "cell";
        b.dataset.cell = c.id;
        b.style.gridColumn = c.x + 1;
        b.style.gridRow = c.y + 1;
        b.style.setProperty("--delay", (c.x + c.y) * 30 + "ms");
        const l = document.createElement("span");
        l.className = "letter";
        l.setAttribute("aria-hidden", "true");
        b.append(l);
        if (c.fixed) {
          b.classList.add("fixed");
          b.setAttribute("role", "img");
          b.setAttribute("aria-label", c.answer + ", fixed letter");
        } else {
          b.type = "button";
          b.addEventListener("click", () => tapCell(c.id));
        }
        cells.set(c.id, b);
        ui.board.append(b);
      }
      const tokens = game.board.rack.flatMap(letter => game.board.tokens.filter(t => t.letter === letter)),
        perRow = Math.ceil(tokens.length / 2);
      let row;
      tokens.forEach((token, index) => {
        if (index % perRow === 0) {
          row = document.createElement("div");
          row.className = "rack-row";
          ui.rack.append(row);
        }
        const slot = document.createElement("div");
        slot.className = "pool-slot";
        slot.dataset.slot = token.id;
        const b = document.createElement("button");
        b.type = "button";
        b.className = "pool-tile";
        b.dataset.token = token.id;
        b.dataset.letter = token.letter;
        b.style.setProperty("--tile", color(token.letter));
        const copies = tokens.filter(t => t.letter === token.letter);
        b.setAttribute("aria-label", `${token.letter}, card ${copies.findIndex(t => t.id === token.id) + 1} of ${copies.length}`);
        const glyph = document.createElement("span");
        glyph.className = "card-letter";
        glyph.textContent = token.letter;
        glyph.setAttribute("aria-hidden", "true");
        b.append(glyph);
        b.addEventListener("click", () => put(token.id));
        keys.set(token.id, b);
        slot.append(b);
        row.append(slot);
      });
      fit();
    }
    function fit() {
      const r = ui.surface.getBoundingClientRect(),
        size = parseFloat(getComputedStyle(ui.game).getPropertyValue("--card-size")) || 48,
        count = game.board.tokens.length;
      const compact = ui.game.dataset.square === "true" && innerHeight <= 550 && r.width >= count * size + (count - 1) * 2;
      ui.game.dataset.compactRack = String(compact);
      if (compact) ui.rack.style.setProperty("--compact-rack-gap", Math.min(8, (r.width - count * size) / (count - 1)) + "px");
      const pitch = Math.max(24, Math.floor(Math.min((r.width - 24) / game.board.width, (r.height - 30) / game.board.height, 60)));
      ui.board.style.setProperty("--pitch", pitch + "px");
      ui.board.style.setProperty("--glyph", Math.min(49, Math.round(pitch * 0.93)) + "px");
    }
    function render() {
      ui.game.dataset.phase = phase;
      ui.game.dataset.moving = String(phase === "playing" && !!movingFrom);
      const view = phase === "start" ? demo : game;
      const states = view.board.words.map((_, i) => wordState(view, i));
      $(".level-current").textContent = round.position + 1;
      $(".level-rest").textContent = "/ " + ROUND_SIZE;
      $(".level").setAttribute("aria-label", `Puzzle ${round.position + 1} of ${ROUND_SIZE}`);
      for (const c of view.board.cells) {
        const b = cells.get(c.id),
          v = valueAt(view, c.id);
        b.querySelector(".letter").textContent = v;
        const locked = isLocked(view, c.id),
          moving = phase === "playing" && movingFrom === c.id;
        b.classList.toggle("filled", !c.fixed && !!v);
        b.classList.toggle("empty", !v);
        b.classList.toggle("current", phase !== "won" && !locked && view.selected === c.id);
        b.classList.toggle("moving", moving);
        b.classList.toggle("hint-locked", !c.fixed && locked);
        b.classList.toggle("correct", c.words.some(i => states[i] === "correct"));
        b.classList.toggle("error", !locked && !!v && c.words.some(i => states[i] === "wrong"));
        if (v) b.style.setProperty("--tile", color(v));
        if (!c.fixed) {
          b.disabled = phase !== "playing" || locked;
          b.tabIndex = phase === "playing" && !locked && game.selected === c.id ? 0 : -1;
          b.setAttribute("aria-label", `Row ${c.y + 1}, column ${c.x + 1}: ${v || "empty"}. ${locked ? "Hint letter, locked." : moving ? "Selected to move. Select again to return to the letter pool." : v ? "Select to move or swap." : "Select to place a letter."}`);
          b.setAttribute("aria-pressed", String(moving));
          b.removeAttribute("aria-describedby");
          if (b.classList.contains("error")) b.setAttribute("aria-label", b.getAttribute("aria-label") + " Word needs another try.");
        }
      }
      const fullWrong = phase === "playing" && view.board.cells.every(c => !!valueAt(view, c.id)) && states.includes("wrong");
      ui.game.dataset.fullError = String(fullWrong);
      $(".error-message").hidden = !fullWrong;
      const pool = new Set(available(game).map(t => t.id));
      for (const [tokenId, b] of keys) {
        const present = pool.has(tokenId);
        b.hidden = !present;
        b.disabled = phase !== "playing" || !present;
        b.parentElement.classList.toggle("vacant", !present);
      }
      $(".reset").disabled = phase === "start";
      ui.hint.disabled = phase !== "playing" || !hintsRemaining(game);
      $(".hint-count").textContent = `${hintsRemaining(game)} left`;
      ui.rack.inert = phase !== "playing";
      $(".reset").inert = phase === "start";
      ui.again.inert = phase !== "won";
      if (phase === "start") {
        ui.game.setAttribute("role", "button");
        ui.game.tabIndex = 0;
        ui.game.setAttribute("aria-label", "Start crossword");
      } else {
        ui.game.removeAttribute("role");
        ui.game.removeAttribute("tabindex");
        ui.game.setAttribute("aria-label", "Crossword letter pool");
      }
      ui.again.textContent = round.position === ROUND_SIZE - 1 ? "Play Again" : "Next Puzzle";
    }
    function cancelMove() {
      if (!movingFrom) return;
      movingFrom = null;
      render();
      announce("Move cancelled.");
    }
    function tapCell(id) {
      if (phase !== "playing" || ui.reset.open || ui.game.inert || isLocked(game, id)) return;
      if (movingFrom === id) {
        returnLetter();
        return;
      }
      if (movingFrom) {
        const from = movingFrom,
          before = inspectFeedback(game),
          result = move(game, from, id);
        if (!result) return;
        movingFrom = null;
        finishMove(id, false, before, [from, id]);
        return;
      }
      if (!select(game, id)) return;
      if (game.placed[id]) {
        movingFrom = id;
        announce(`${valueAt(game, id)} selected. Select another space to move or swap, or select this letter again to return it to the pool. Escape cancels.`);
      }
      render();
      save();
    }
    function returnLetter() {
      if (phase !== "playing" || ui.reset.open || ui.game.inert) return;
      const id = movingFrom || game.selected;
      if (!remove(game, id)) return;
      movingFrom = null;
      clearWordFeedback();
      sound.play("erase");
      render();
      save();
      announce("Letter returned to the pool.");
      cells.get(id)?.focus({
        preventScroll: true
      });
    }
    function put(tokenId) {
      if (phase !== "playing" || ui.reset.open) return;
      const token = available(game).find(t => t.id === tokenId);
      if (!token) return;
      const id = game.selected,
        button = keys.get(tokenId),
        keyboardFocus = button === document.activeElement && button.matches(":focus-visible");
      const before = inspectFeedback(game);
      if (!place(game, token.id)) return;
      movingFrom = null;
      finishMove(id, false, before);
      if (keyboardFocus && phase === "playing") {
        const cards = [...keys.values()],
          index = cards.indexOf(button),
          next = [...cards.slice(index + 1), ...cards.slice(0, index)].find(b => !b.hidden && !b.disabled);
        (next || cells.get(game.selected))?.focus({
          preventScroll: true
        });
      }
    }
    function clearWordFeedback() {
      for (const timer of feedbackTimers.values()) clearTimeout(timer);
      feedbackTimers.clear();
      for (const b of cells.values()) b.classList.remove("rejected", "confirmed");
    }
    function showWordFeedback(indices, kind, excluded = /* @__PURE__ */new Set()) {
      const ids = new Set(indices.flatMap(i => game.board.words[i].cells));
      for (const id of ids) {
        const b = cells.get(id);
        if (!b || isLocked(game, id) || excluded.has(id)) continue;
        clearTimeout(feedbackTimers.get(id));
        b.classList.remove("rejected", "confirmed");
        void b.offsetWidth;
        b.classList.add(kind);
        feedbackTimers.set(id, setTimeout(() => {
          b.classList.remove(kind);
          feedbackTimers.delete(id);
        }, 1300));
      }
    }
    function finishMove(id, isHint = false, before, touched = [id]) {
      clearWordFeedback();
      notify();
      const after = inspectFeedback(game),
        feedback = changedFeedback(before, after),
        wrong = touched.some(id2 => cellAt(game, id2).words.some(i => wordState(game, i) === "wrong")),
        letter = valueAt(game, id);
      const reject = !isHint && (feedback.wrong.length > 0 || feedback.firstFullWrong);
      if (isSolved(game)) {
        phase = "won";
        sound.play("complete");
        announce("Puzzle complete.");
        const completedGame = game;
        setTimeout(() => {
          if (phase === "won" && game === completedGame) ui.again.focus({
            preventScroll: true
          });
        }, 360);
      } else {
        sound.play(reject ? "wrong" : "letter");
        if (feedback.fullWrong) announce("Not quite yet. Tap a letter to change it, or use Hint.");else if (wrong && !isHint) announce("This word is not correct. You can swap or return a letter.");else {
          advance(game);
          announce(isHint ? `Hint: ${letter} placed correctly.` : letter + " placed.");
        }
      }
      render();
      save();
      if (phase === "playing") {
        const rejected = feedback.firstFullWrong ? after.words.flatMap((w, i) => w.state === "wrong" ? [i] : []) : feedback.wrong;
        const wrongCells = new Set(after.words.flatMap((w, i) => w.state === "wrong" ? game.board.words[i].cells : []));
        showWordFeedback(feedback.correct, "confirmed", wrongCells);
        if (reject) showWordFeedback(rejected, "rejected");
      }
      for (const changed of new Set(touched)) {
        const b = cells.get(changed);
        b.classList.remove("enter");
        void b.offsetWidth;
        b.classList.add("enter");
        setTimeout(() => b.classList.remove("enter"), 220);
      }
    }
    function soundActivity() {
      sound.setActive(phase !== "start" && !document.hidden && !ui.game.inert);
    }
    function start(event) {
      if (phase !== "start") return;
      stopDemo();
      clearDemoEntry();
      phase = isSolved(game) ? "won" : "playing";
      soundActivity();
      sound.unlock(event);
      notify();
      render();
      if (phase === "playing") cells.get(game.selected)?.focus({
        preventScroll: true
      });
    }
    function stopDemo() {
      clearTimeout(demoTimer);
    }
    function clearDemoEntry() {
      clearTimeout(demoEntryTimer);
      for (const b of cells.values()) b.classList.remove("demo-enter");
    }
    function queueDemo() {
      stopDemo();
      if (phase !== "start" || document.hidden || !demoVisible || reduced.matches) {
        clearDemoEntry();
        return;
      }
      demoTimer = setTimeout(() => {
        if (isSolved(demo)) {
          demo = createGame(game.level);
          demoDelay = 700;
          render();
          queueDemo();
          return;
        }
        const before = demo.board.words.filter((_, i) => wordState(demo, i) === "correct").length;
        const c = cellAt(demo, demo.selected),
          t = available(demo).find(t2 => t2.letter === c.answer);
        if (t) {
          place(demo, t.id);
          advance(demo);
          const after = demo.board.words.filter((_, i) => wordState(demo, i) === "correct").length;
          demoDelay = isSolved(demo) ? 2e3 : after > before ? 1e3 : 520;
          render();
          clearDemoEntry();
          const b = cells.get(c.id);
          b.classList.add("demo-enter");
          demoEntryTimer = setTimeout(() => b.classList.remove("demo-enter"), 220);
        }
        queueDemo();
      }, demoDelay);
    }
    ui.game.addEventListener("click", e => {
      if (phase === "start" && ui.game.dataset.hosted !== "true") start(e);
    });
    ui.game.addEventListener("keydown", e => {
      if (phase === "start" && ui.game.dataset.hosted !== "true" && ["Enter", " "].includes(e.key)) {
        e.preventDefault();
        start(e);
      }
    });
    document.addEventListener("playable23-host-start", e => {
      if (ui.game.dataset.hosted === "true" && !ui.game.inert) start(e);
    });
    ui.again.addEventListener("click", () => {
      if (phase !== "won") return;
      sound.stop();
      round = nextRoundPuzzle(round);
      game = round.game;
      phase = "playing";
      notify();
      build();
      render();
      save();
      cells.get(game.selected).focus({
        preventScroll: true
      });
    });
    ui.hint.addEventListener("click", () => {
      if (phase !== "playing" || ui.reset.open) return;
      movingFrom = null;
      const before = inspectFeedback(game),
        result = hint(game);
      if (result) finishMove(result.cellId, true, before);
    });
    $(".reset").addEventListener("click", () => {
      returnFocus = document.activeElement;
      ui.reset.showModal();
      sound.stop();
    });
    $(".cancel-reset").addEventListener("click", () => ui.reset.close());
    $(".confirm-reset").addEventListener("click", () => {
      game = restartGame(game);
      phase = "playing";
      notify();
      build();
      render();
      save();
      ui.reset.close();
    });
    ui.reset.addEventListener("close", () => {
      returnFocus?.focus({
        preventScroll: true
      });
      queueDemo();
    });
    for (const type of ["pointerdown", "keydown"]) document.addEventListener(type, e => sound.unlock(e), true);
    ui.board.addEventListener("keydown", e => {
      if (phase !== "playing" || ui.reset.open) return;
      if (["Backspace", "Delete"].includes(e.key)) {
        e.preventDefault();
        returnLetter();
        return;
      }
      const delta = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1]
      }[e.key];
      if (!delta) return;
      e.preventDefault();
      const c = cellAt(game, game.selected);
      let x = c.x + delta[0],
        y = c.y + delta[1];
      while (x >= 0 && y >= 0 && x < game.board.width && y < game.board.height) {
        if (select(game, `${x},${y}`)) {
          render();
          cells.get(game.selected).focus({
            preventScroll: true
          });
          save();
          break;
        }
        x += delta[0];
        y += delta[1];
      }
    });
    document.addEventListener("keydown", e => {
      if (e.key === "Escape" && movingFrom && !ui.reset.open) {
        e.preventDefault();
        cancelMove();
      }
    });
    document.addEventListener("pointerdown", e => {
      if (movingFrom && !e.target.closest(".cell,.pool-slot")) cancelMove();
    });
    new MutationObserver(() => {
      soundActivity();
      if (ui.game.inert) cancelMove();
    }).observe(ui.game, {
      attributes: true,
      attributeFilter: ["inert"]
    });
    document.addEventListener("visibilitychange", () => {
      soundActivity();
      if (document.hidden) {
        cancelMove();
        stopDemo();
        clearDemoEntry();
        sound.stop();
      } else queueDemo();
    });
    addEventListener("pagehide", () => {
      cancelMove();
      stopDemo();
      clearDemoEntry();
      sound.setActive(false);
    });
    addEventListener("pageshow", () => {
      soundActivity();
      queueDemo();
    });
    reduced.addEventListener("change", () => {
      demo = createGame(game.level);
      demoDelay = 700;
      clearDemoEntry();
      render();
      queueDemo();
    });
    build();
    render();
    new ResizeObserver(fit).observe(ui.surface);
    addEventListener("resize", fit);
    new IntersectionObserver(([entry]) => {
      demoVisible = entry.isIntersecting;
      queueDemo();
    }).observe(ui.game);
    queueDemo();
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
