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
font-family:DynaPuff;src:url('assets/DynaPuff-SemiBold.ttf') format('truetype');font-weight:600;font-display:swap}

:root{
font-family:DynaPuff,'Arial Rounded MT Bold',Arial,sans-serif;font-weight:600;color:#2c2927;background:#fff;font-synthesis:none}
*{
box-sizing:border-box}
html,body{
margin:0;min-height:100%;background:#fff}
body{
min-height:100svh;display:grid;place-items:center;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)}
button{
font:inherit;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
button:focus-visible{
outline:3px solid #7058c9;outline-offset:3px}
button:disabled{
opacity:.38;cursor:default}
button svg{
width:21px;height:21px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0}
.game{
width:min(390px,100%);height:min(598px,calc(100svh - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px)));min-height:min(540px,calc(100svh - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px)));padding:30px 30px 50px;display:grid;grid-template-rows:30px minmax(160px,1fr) 22px 48px 45px 62px;gap:6px;position:relative;background:white}
h1{
font-size:24px;line-height:30px;text-align:center;font-weight:600;margin:0;letter-spacing:-.6px}
.stage{
display:grid;place-items:center;min-height:0;container-type:size}
.board{
width:min(282px,100cqw,100cqh);aspect-ratio:1;position:relative;touch-action:none;isolation:isolate}
.face{
position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.pieces{
position:absolute;inset:0;pointer-events:none}
.piece{
position:absolute;border:0;background:none;padding:0;transform:translate(-50%,-50%);touch-action:none;pointer-events:auto;cursor:grab}
.piece img{
display:block;width:100%;height:100%;pointer-events:none}
.piece.selected:after{
content:'';position:absolute;inset:calc(-1 * var(--selection-padding));border:1.5px dashed #8d7b59;border-radius:8px;pointer-events:none}
.piece:active{
cursor:grabbing}
.delete{
position:absolute;z-index:10;transform:translate(-50%,-50%);border:0;background:#2c2927;color:white;width:44px;height:44px;border:5px solid #fff;border-radius:50%;padding:5px;display:grid;place-items:center;box-shadow:0 1px 3px #00000012}
.delete svg{
width:20px;height:20px}
.delete[hidden]{
display:none}
.hint{
font-size:13px;line-height:22px;white-space:nowrap;text-align:center;margin:0;color:#8b8378}
.actions{
display:grid;grid-template-columns:1fr 1.12fr 1fr;gap:8px}
.actions button{
display:flex;align-items:center;justify-content:center;gap:6px;padding:0 7px;height:48px;border:0;border-radius:16px;background:#f3f2ee;font-size:13px}
.actions .save{
background:#ffdb61}
.actions button:not(:disabled):active,.start:active,.choice:active{
transform:scale(.96)}
.tabs{
display:grid;grid-template-columns:repeat(4,1fr);gap:2px;border-bottom:1px solid #edeae5}
.tab{
min-height:44px;padding:0;background:none;border:0;position:relative;min-width:44px;font-size:13px;color:#958b7f}
.tab[aria-selected=true]{
color:#2c2927}
.tab[aria-selected=true]:after{
content:'';position:absolute;bottom:-1px;height:3px;border-radius:3px;background:#2c2927;left:20%;right:20%}
.tray{
display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:7px;padding-top:8px}
.choice{
height:54px;border:1.5px solid transparent;border-radius:13px;background:#f5f4f0;display:grid;place-items:center;padding:5px;min-width:0}
.choice img{
width:100%;height:40px;object-fit:contain;pointer-events:none}
.choice[aria-pressed=true]{
border-color:#deb23a;background:#fff0ae}
.idle-actions{
display:none}
.game[data-mode=idle]{
grid-template-rows:30px minmax(190px,1fr) 26px 100px;gap:12px}
.game[data-mode=idle] .board{
width:min(300px,100cqw,100cqh)}
.game[data-mode=idle] .hint{
font-size:18px;line-height:26px;color:#85796b}
.game[data-mode=idle] .actions,.game[data-mode=idle] .tabs,.game[data-mode=idle] .tray{
display:none}
.game[data-mode=idle] .piece{
pointer-events:none}
.game[data-mode=idle] .idle-actions{
display:flex;align-items:center;justify-content:space-between;flex-direction:column;padding-top:6px}
.start{
display:flex;align-items:center;justify-content:center;gap:15px;width:100%;height:52px;border:0;border-radius:18px;background:#ffdb61;font-size:16px}
.dots{
display:flex;gap:7px;height:10px}
.dot{
width:6px;height:6px;border-radius:50%;background:#e5dfd4}
.dot.active{
background:#b79a4d;transform:scale(1.2)}
.toast{
position:absolute;left:30px;right:30px;top:72px;padding:11px 12px;border-radius:14px;background:#2c2927;color:white;text-align:center;z-index:20;font-size:14px;line-height:1.35;margin:0;pointer-events:none}
.game[data-hosted=true] .start{
visibility:hidden}
.game[data-hosted=true][data-mode=idle] .idle-actions{
justify-content:flex-start;gap:20px}
@media(max-height:539px){
body{
display:block}
.game{
margin:0 auto}
}
@media(prefers-reduced-motion:reduce){
*,*:before,*:after{
animation:none!important;transition:none!important}
}


/* Alpha-window layout of original AI PNGs. No drawn sticker shapes. */
.sprite{
display:block;position:relative;width:100%;height:100%;overflow:hidden;pointer-events:none}

.sprite img{
position:absolute;max-width:none;pointer-events:none}

.face{
inset:8%;width:84%;height:84%}

.choice .sprite{
width:min(100%,calc(40px * var(--ratio)));height:auto;aspect-ratio:var(--ratio)}


/* 1022: fit the 320px viewport instead of the 320.71875px min-content width. */
.game{
min-width:0}


/* Keep the yellow base at its original board size; use the removed hint row
   for headroom instead of shrinking the emoji when an accessory is selected. */
.game[data-mode=edit]{
grid-template-rows:30px minmax(160px,1fr) 48px 45px 62px}

.game[data-mode=edit] .hint{
display:none}

.game[data-mode=edit] .board{
width:min(282px,100cqw,calc(100cqh - 28px))}

.stage{
align-items:end}


/* 1023: remove the idle slogan and carousel indicators; preserve face and Start geometry. */
.game[data-mode=idle] .hint{
visibility:hidden}

.game[data-mode=idle] .idle-actions{
justify-content:flex-end}


/* r20: only the idle title and stage move; editor geometry and motion are unchanged. */
.game[data-mode=idle] h1,.game[data-mode=idle] .stage{
transform:translateY(10px)}


/* r21: compact tool icons; selection reveals size controls without shrinking the board. */
.actions{
display:flex;align-items:center;justify-content:flex-end;gap:6px}

.actions button{
width:48px;min-width:44px;height:48px;flex:0 0 48px;border-radius:15px;padding:0}

.sr-only{
position:absolute!important;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}

.idle-picker{
display:none}

.game[data-mode=idle]{
grid-template-rows:30px minmax(190px,1fr) 95px 52px;gap:5px}

.game[data-mode=idle] .stage{
align-items:end;transform:translateY(17px)}

.game[data-mode=idle] .hint{
display:none}

.game[data-mode=idle] .idle-picker{
display:grid;grid-template-rows:36px 54px;gap:5px;min-width:0}

.game[data-hosted=true][data-mode=idle] .idle-picker{
padding-right:26px}

.game[data-mode=idle] .idle-actions{
padding-top:0}

.preview-tray{
display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:7px;min-width:0}

.preview-tray .choice{
width:100%;height:54px}

.preview-selected{
border-color:#dec269;background:#fff4ce}


/* r22: standby keeps only the five examples; the host owns Tap to Play.
   Preserve the scene and tray coordinates while removing visible extra controls. */
.game[data-mode=idle] .idle-picker{
display:flex;align-items:flex-end}

.game[data-mode=idle] .preview-tray{
width:100%}

.game[data-mode=idle][data-hosted=false] .board{
cursor:pointer}

.game[data-mode=idle] .board:focus-visible{
outline:3px solid #7058c9;outline-offset:5px;border-radius:50%}


/* One shared inset for the selection outline and its delete corner. */
.board{
--selection-padding:5px}

`;
const sceneMarkup = `<main id="game" class="game" data-mode="idle" aria-label="Emoji Maker">
<h1>Emoji Maker</h1><div class="stage"><div class="board" aria-label="Emoji canvas"><div class="face" role="img" aria-label="Blank yellow face"></div><div class="pieces"></div><button class="delete" hidden aria-label="Delete selected element" title="Delete selected element"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg></button></div></div>
<div class="idle-picker" aria-label="Emoji sticker examples"><div class="preview-tray" aria-hidden="true"></div></div>
<p class="hint" id="hint" aria-hidden="true"></p>

<div class="actions" aria-label="Emoji tools"><button data-action="clear" aria-label="Start over" title="Start Over"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5a7 7 0 1 1-7 7M2 15l3-3 3 3"/></svg></button><button data-action="random" aria-label="Random emoji" title="Random"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h3c4 0 6 12 10 12h3m-4-4 4 4-4 4M4 18h3c2 0 3-3 4-6m2-3c1-2 2-3 4-3h3m-4-4 4 4-4 4"/></svg></button><button data-action="save" class="save" aria-label="Save emoji as PNG" title="Save PNG"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/></svg></button></div><output class="sr-only" id="size-status" aria-live="polite"></output>
<nav class="tabs" aria-label="Element categories"></nav><div class="tray" aria-label="Elements"></div><p class="toast" role="status" aria-live="polite" hidden></p>
</main>`;
const labelKeys = {
  "Emoji Maker": "GAME_TITLE"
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
  document.title = textSettings.GAME_TITLE || "Emoji Maker";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);

  // config-reader.js
  (function install_config_reader_js() {
    const gameRules = {
      "id": "04",
      "canvas": [390, 598],
      "categories": ["Eyes", "Mouth", "Hair", "Hands"],
      "parts": [{
        "index": 0,
        "category": 0,
        "name": "Pink Peepers",
        "url": "assets/part-0.webp",
        "w": 1124,
        "h": 804,
        "x": 0.5,
        "y": 0.43,
        "width": 0.5,
        "crop": [167, 129, 1124, 804],
        "iw": 1457,
        "ih": 1080
      }, {
        "index": 1,
        "category": 0,
        "name": "Wonky Eyes",
        "url": "assets/part-1.webp",
        "w": 1097,
        "h": 488,
        "x": 0.5,
        "y": 0.43,
        "width": 0.55,
        "crop": [344, 219, 1097, 488],
        "iw": 1774,
        "ih": 887
      }, {
        "index": 2,
        "category": 0,
        "name": "Eye Roll",
        "url": "assets/part-2.webp",
        "w": 1368,
        "h": 580,
        "x": 0.5,
        "y": 0.43,
        "width": 0.56,
        "crop": [203, 158, 1368, 580],
        "iw": 1774,
        "ih": 887
      }, {
        "index": 3,
        "category": 0,
        "name": "Happy Eyes",
        "url": "assets/part-3.webp",
        "w": 1224,
        "h": 269,
        "x": 0.5,
        "y": 0.43,
        "width": 0.48,
        "crop": [309, 298, 1224, 269],
        "iw": 1842,
        "ih": 854
      }, {
        "index": 4,
        "category": 0,
        "name": "Lashes",
        "url": "assets/part-4.webp",
        "w": 2106,
        "h": 403,
        "x": 0.5,
        "y": 0.45,
        "width": 0.54,
        "crop": [33, 190, 2106, 403],
        "iw": 2172,
        "ih": 724
      }, {
        "index": 5,
        "category": 1,
        "name": "Glossy Lips",
        "url": "assets/part-5.webp",
        "w": 1500,
        "h": 786,
        "x": 0.5,
        "y": 0.65,
        "width": 0.29,
        "crop": [-78, 174, 1500, 786],
        "iw": 1342,
        "ih": 1172
      }, {
        "index": 6,
        "category": 1,
        "name": "Deadpan",
        "url": "assets/part-6.webp",
        "w": 871,
        "h": 158,
        "x": 0.5,
        "y": 0.65,
        "width": 0.27,
        "crop": [358, 446, 871, 158],
        "iw": 1588,
        "ih": 991
      }, {
        "index": 7,
        "category": 1,
        "name": "Little Smile",
        "url": "assets/part-7.webp",
        "w": 1101,
        "h": 367,
        "x": 0.5,
        "y": 0.65,
        "width": 0.3,
        "crop": [336, 314, 1101, 367],
        "iw": 1774,
        "ih": 887
      }, {
        "index": 8,
        "category": 1,
        "name": "Side Smirk",
        "url": "assets/part-8.webp",
        "w": 1719,
        "h": 463,
        "x": 0.5,
        "y": 0.65,
        "width": 0.34,
        "crop": [232, 129, 1719, 463],
        "iw": 2172,
        "ih": 724
      }, {
        "index": 9,
        "category": 1,
        "name": "Kiss",
        "url": "assets/part-9.webp",
        "w": 383,
        "h": 547,
        "x": 0.5,
        "y": 0.65,
        "width": 0.115,
        "crop": [507, 352, 383, 547],
        "iw": 1312,
        "ih": 1199
      }, {
        "index": 10,
        "category": 2,
        "name": "Foil Hat",
        "url": "assets/part-10.webp",
        "w": 1441,
        "h": 895,
        "x": 0.5,
        "y": 0.11,
        "width": 0.78,
        "crop": [49, 61, 1441, 895],
        "iw": 1536,
        "ih": 1024
      }, {
        "index": 11,
        "category": 2,
        "name": "Side Sweep",
        "url": "assets/part-11.webp",
        "w": 1091,
        "h": 973,
        "x": 0.5,
        "y": 0.35,
        "width": 0.88,
        "crop": [156, 88, 1091, 973],
        "iw": 1374,
        "ih": 1145
      }, {
        "index": 12,
        "category": 2,
        "name": "Choppy Fringe",
        "url": "assets/part-12.webp",
        "w": 1150,
        "h": 994,
        "x": 0.5,
        "y": 0.34,
        "width": 0.88,
        "crop": [118, 70, 1150, 994],
        "iw": 1391,
        "ih": 1131
      }, {
        "index": 13,
        "category": 2,
        "name": "Pink Bow",
        "url": "assets/part-13.webp",
        "w": 1375,
        "h": 940,
        "x": 0.76,
        "y": 0.2,
        "width": 0.25,
        "crop": [79, 42, 1375, 940],
        "iw": 1536,
        "ih": 1024
      }, {
        "index": 14,
        "category": 2,
        "name": "Kiss Marks",
        "url": "assets/part-14.webp",
        "w": 1254,
        "h": 1254,
        "x": 0.5,
        "y": 0.5,
        "width": 0.84,
        "crop": [0, 0, 1254, 1254],
        "iw": 1254,
        "ih": 1254
      }, {
        "index": 15,
        "category": 3,
        "name": "You Gesture",
        "url": "assets/part-15.webp",
        "w": 982,
        "h": 1008,
        "x": 0.19,
        "y": 0.7,
        "width": 0.32,
        "crop": [165, 99, 982, 1008],
        "iw": 1312,
        "ih": 1199
      }, {
        "index": 16,
        "category": 3,
        "name": "Calling Hands",
        "url": "assets/part-16.webp",
        "w": 1788,
        "h": 1058,
        "x": 0.5,
        "y": 0.7,
        "width": 0.9,
        "crop": [-245, 91, 1788, 1058],
        "iw": 1297,
        "ih": 1212
      }, {
        "index": 17,
        "category": 3,
        "name": "Open Hand Back",
        "url": "assets/part-17.webp",
        "w": 1123,
        "h": 1116,
        "x": 0.38,
        "y": 0.33,
        "width": 0.46,
        "crop": [140, 69, 1123, 1116],
        "iw": 1306,
        "ih": 1205
      }, {
        "index": 18,
        "category": 3,
        "name": "V Fingers",
        "url": "assets/part-18.webp",
        "w": 715,
        "h": 1026,
        "x": 0.53,
        "y": 0.7,
        "width": 0.32,
        "crop": [324, 89, 715, 1026],
        "iw": 1312,
        "ih": 1199
      }, {
        "index": 19,
        "category": 3,
        "name": "Fancy Nails",
        "url": "assets/part-19.webp",
        "w": 1536,
        "h": 737,
        "x": 0.5,
        "y": 0.715,
        "width": 0.94,
        "crop": [0, 152, 1536, 737],
        "iw": 1536,
        "ih": 1024
      }],
      "exportSize": 1024,
      "silent": true,
      "collection": false,
      "face": {
        "x": 0.5,
        "y": 0.5,
        "width": 0.84,
        "url": "assets/face.webp",
        "crop": [58, 79, 1133, 1115],
        "iw": 1254,
        "ih": 1254,
        "w": 1133,
        "h": 1115
      },
      "exportPolicy": "fixed-base-resolution-with-transparent-overflow"
    };
    gameRules.categories = gameRules.categories.map((s, i) => textSettings['CATEGORY_' + i] || s);
    [...gameRules.parts, gameRules.face].forEach((p, i) => {
      const a = config.images?.find(x => x.id === 'PART_' + i);
      if (a?.path) p.url = a.path.replace(/^\.\//, '');
    });
    // One editable configuration source. No embedded gameplay-value fallback.
    window.PlayableConfigPromise = (async () => {
      const url = "./game.config.json";
      function validate(config) {
        if (!config || typeof config !== 'object' || Array.isArray(config)) throw Error('Configuration must be an object');
        const positive = (x, n) => {
          if (!Number.isFinite(x) || x <= 0) throw Error('Invalid ' + n);
        };
        const integer = (x, n) => {
          positive(x, n);
          if (!Number.isInteger(x)) throw Error('Invalid ' + n);
        };
        if (!Array.isArray(config.categories) || config.categories.length !== 4 || config.categories.some(s => typeof s !== 'string' || !s.trim())) throw Error('Four category labels are required');
        if (!Array.isArray(config.parts) || config.parts.length !== 20) throw Error('Keep the 20 existing part slots');
        const raster = (p, n) => {
          if (!p || typeof p !== 'object') throw Error('Invalid ' + n);
          for (const k of ['w', 'h', 'iw', 'ih', 'width']) positive(p[k], n + '.' + k);
          for (const k of ['x', 'y']) if (!Number.isFinite(p[k])) throw Error('Invalid ' + n + '.' + k);
          if (typeof p.url !== 'string' || !/^assets\/[A-Za-z0-9_./-]+$/.test(p.url) || p.url.split('/').includes('..')) throw Error('Use a package-local asset');
          if (!Array.isArray(p.crop) || p.crop.length !== 4 || p.crop.some(v => !Number.isFinite(v)) || p.crop[2] <= 0 || p.crop[3] <= 0) throw Error('Invalid crop');
        };
        config.parts.forEach((p, i) => {
          raster(p, 'parts[' + i + ']');
          if (p.index !== i || p.category !== Math.floor(i / 5) || typeof p.name !== 'string') throw Error('Keep existing slot indices and categories');
        });
        raster(config.face, 'face');
        integer(config.exportSize, 'exportSize');
        return config;
      }
      for (;;) {
        try {
          const response = await fetch(url, {
            cache: 'no-store'
          });
          if (!response.ok) throw Error('Configuration HTTP ' + response.status);
          const value = validate(gameRules);
          document.documentElement.dataset.configurationState = 'ready';
          return value;
        } catch (error) {
          document.documentElement.dataset.configurationState = 'error';
          await new Promise(resolve => {
            const box = document.createElement('div');
            box.setAttribute('role', 'alert');
            box.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:grid;place-content:center;gap:16px;padding:28px;background:#fff;color:#222;font:16px/1.5 system-ui;text-align:center';
            const text = document.createElement('p');
            text.textContent = "The game settings could not load.";
            const button = document.createElement('button');
            button.textContent = "Retry";
            button.style.cssText = 'min-height:48px;padding:10px 20px;font:inherit';
            button.onclick = () => {
              box.remove();
              resolve();
            };
            box.append(text, button);
            (document.body || document.documentElement).append(box);
          });
        }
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
    // parts.js
    var config = await window.PlayableConfigPromise;
    var parts = config.parts;
    var face = config.face;
    var categories = config.categories;
    var exportSize = config.exportSize;

    // composition.js
    function viewFor(items2) {
      return {
        x: 0,
        y: 0,
        size: 1
      };
    }
    function placement(s, view) {
      const width = s.width / view.size,
        height = width * s.h / s.w;
      return {
        x: (s.x - view.x) / view.size,
        y: (s.y - view.y) / view.size,
        width,
        height
      };
    }
    function facePlacement(view) {
      const left = Math.round((face.x - face.width / 2) * 1e12) / 1e12,
        top = Math.round((face.y - face.width / 2) * 1e12) / 1e12;
      return {
        x: (left - view.x) / view.size,
        y: (top - view.y) / view.size,
        width: face.width / view.size,
        height: face.width / view.size
      };
    }
    function scaleLimits(s, boardWidth) {
      const edge = 7 / boardWidth,
        top = s.index === 10 ? -0.16 : [11, 12].includes(s.index) ? -0.08 : 0,
        right = s.index === 15 ? 1.11 : 1;
      const base = s.baseWidth || s.width;
      return {
        min: 0.5,
        max: Math.min(2, (right - 2 * edge) / base, (1 - top - 2 * edge) / (base * s.h / s.w))
      };
    }
    function constrain(s, view, boardWidth) {
      if (s.baseWidth) {
        const range = scaleLimits(s, boardWidth);
        s.scale = Math.max(range.min, Math.min(range.max, s.scale));
        s.width = s.baseWidth * s.scale;
      }
      const edge = 7 / boardWidth * view.size,
        rx = s.width / 2,
        ry = s.width * s.h / s.w / 2;
      const top = s.index === 10 ? -0.16 : [11, 12].includes(s.index) ? -0.08 : 0;
      const right = s.index === 15 ? 1.11 : 1;
      s.x = Math.max(rx + edge, Math.min(right - rx - edge, s.x));
      s.y = Math.max(top + ry + edge, Math.min(1 - ry - edge, s.y));
    }
    function exportFrame(items2, unit = exportSize) {
      let left = 0,
        top = 0,
        right = 1,
        bottom = 1;
      for (const s of items2) {
        const h = s.width * s.h / s.w;
        left = Math.min(left, s.x - s.width / 2);
        top = Math.min(top, s.y - h / 2);
        right = Math.max(right, s.x + s.width / 2);
        bottom = Math.max(bottom, s.y + h / 2);
      }
      const x = left < 0 ? Math.floor(left * unit) - 2 : 0,
        y = top < 0 ? Math.floor(top * unit) - 2 : 0;
      return {
        x,
        y,
        width: (right > 1 ? Math.ceil(right * unit) + 2 : unit) - x,
        height: (bottom > 1 ? Math.ceil(bottom * unit) + 2 : unit) - y,
        unit
      };
    }

    // app.js
    var game = document.querySelector("#game");
    var board = game.querySelector(".board");
    var pieces = game.querySelector(".pieces");
    var del = game.querySelector(".delete");
    var standbyURL = p => p.url.replace("assets/", "assets/standby/").replace(".png", ".webp");
    function sprite(p, url = p.url) {
      const [x, y, w, h] = p.crop;
      return `<span class="sprite" style="--ratio:${w / h}"><img alt="" draggable="false" src="${url}" style="left:${-x / w * 100}%;top:${-y / h * 100}%;width:${p.iw / w * 100}%;height:${p.ih / h * 100}%"></span>`;
    }
    playableReplaceMarkup(game.querySelector(".face"), sprite(face, standbyURL(face)));
    function drawRaster(ctx, img, p, x, y, w, h) {
      ctx.drawImage(img, ...p.crop, x, y, w, h);
    }
    var idle = true;
    var category = 0;
    var items = [];
    var selected = null;
    var drag = null;
    var timer = null;
    var toastTimer = null;
    var saving = false;
    var serial = 0;
    var demoIndex = 0;
    var demoItems = [];
    var examples = [[1, 8, 10, 16], [2, 6, 12, 15], [4, 5, 13, 19], [3, 8, 11, 18], [0, 9, 14, 17]];
    var make = index => ({
      ...parts[index],
      baseWidth: parts[index].width,
      scale: 1,
      id: ++serial
    });
    var host = window.PlayableHostV1(window, {
      start,
      phase: () => idle ? "idle" : "edit"
    });
    game.dataset.hosted = String(host.enabled);
    if (!host.enabled) {
      board.tabIndex = 0;
      board.setAttribute("role", "button");
      board.setAttribute("aria-label", "Start making an emoji");
    }
    playableReplaceMarkup(game.querySelector(".tabs"), categories.map((name, i) => `<button class="tab" role="tab" data-category="${i}" aria-selected="${i === 0}" aria-controls="element-tray">${name}</button>`).join(""));
    game.querySelector(".tabs").setAttribute("role", "tablist");
    game.querySelector(".tray").id = "element-tray";
    game.querySelector(".tray").setAttribute("role", "tabpanel");
    function start() {
      if (!idle) return;
      idle = false;
      clearTimeout(timer);
      pieces.getAnimations().forEach(a => a.cancel());
      items = [];
      selected = null;
      game.dataset.mode = "edit";
      board.removeAttribute("tabindex");
      board.removeAttribute("role");
      board.setAttribute("aria-label", "Emoji canvas");
      game.dataset.startCount = "1";
      game.querySelector(".hint").textContent = "";
      warmGame();
      sync();
    }
    function notify(text) {
      const el = game.querySelector(".toast");
      clearTimeout(toastTimer);
      el.textContent = text;
      el.hidden = false;
      toastTimer = setTimeout(() => el.hidden = true, 2400);
    }
    function selectedItem() {
      return items.find(x => x.id === selected);
    }
    function positionDelete() {
      const item = selectedItem(),
        active = !!item && !idle;
      del.hidden = !active;
      if (!active) return;
      const p = placement(item, viewFor(items));
      del.style.left = `calc(${(p.x + p.width / 2) * 100}% + var(--selection-padding))`;
      del.style.top = `calc(${(p.y - p.height / 2) * 100}% - var(--selection-padding))`;
    }
    function setScale(item, value) {
      const range = scaleLimits(item, board.clientWidth);
      item.scale = Math.max(range.min, Math.min(range.max, value));
      item.width = item.baseWidth * item.scale;
      bound(item);
      sync();
    }
    function announceSize() {
      const item = selectedItem();
      game.querySelector("#size-status").textContent = item ? `${item.name}, ${Math.round(item.scale * 100)} percent` : "";
    }
    function stepScale(direction) {
      const item = selectedItem();
      if (!item) return;
      setScale(item, Math.round((item.scale + direction * 0.1) * 100) / 100);
      announceSize();
    }
    function sync() {
      if (!idle) items.forEach(bound);
      const list = idle ? demoItems : items,
        wanted = new Set(list.map(x => String(x.id)));
      const view = viewFor(list),
        f = facePlacement(view);
      board.dataset.view = JSON.stringify(view);
      game.querySelector(".face").style.cssText = `inset:auto;left:${f.x * 100}%;top:${f.y * 100}%;width:${f.width * 100}%;height:${f.height * 100}%`;
      for (const node of [...pieces.children]) if (!wanted.has(node.dataset.id)) node.remove();
      for (const s of list) {
        let node = pieces.querySelector(`[data-id="${s.id}"]`);
        if (!node) {
          node = document.createElement("button");
          node.className = "piece";
          node.dataset.id = s.id;
          playableReplaceMarkup(node, sprite(s, idle ? standbyURL(s) : s.url));
          pieces.append(node);
        }
        node.dataset.index = s.index;
        node.dataset.category = s.category;
        node.dataset.scale = s.scale;
        node.dataset.placement = JSON.stringify({
          x: s.x,
          y: s.y,
          width: s.width,
          scale: s.scale
        });
        node.setAttribute("aria-label", s.name + ", placed element");
        node.tabIndex = idle ? -1 : 0;
        const p = placement(s, view);
        node.style.cssText = `left:${p.x * 100}%;top:${p.y * 100}%;width:${p.width * 100}%;aspect-ratio:${s.w}/${s.h};z-index:${s.category + 1}`;
        node.classList.toggle("selected", selected === s.id);
      }
      positionDelete();
      syncTray();
      game.querySelector("[data-action=clear]").disabled = !items.length;
      game.querySelector("[data-action=save]").disabled = saving;
    }
    function syncTray() {
      if (idle) return;
      for (const tab of game.querySelectorAll("[data-category]")) if (tab.classList.contains("tab")) tab.setAttribute("aria-selected", String(Number(tab.dataset.category) === category));
      const tray = game.querySelector(".tray");
      if (tray.dataset.category !== String(category)) {
        tray.dataset.category = category;
        tray.setAttribute("aria-label", categories[category] + ", five options");
        playableReplaceMarkup(tray, parts.filter(p => p.category === category).map(p => `<button class="choice" data-add="${p.index}" aria-label="Choose ${p.name}" title="${p.name}" aria-pressed="false">${sprite(p)}</button>`).join(""));
      }
      for (const b of tray.children) b.setAttribute("aria-pressed", String(items.some(s => s.index === Number(b.dataset.add))));
    }
    function selectPart(index) {
      const p = make(index);
      items = items.filter(s => s.category !== p.category);
      items.push(p);
      selected = p.id;
      sync();
      animate(p.id);
      game.querySelector(".hint").textContent = "";
    }
    function animate(id) {
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      pieces.querySelector(`[data-id="${id}"] .sprite`)?.animate([{
        transform: "scale(.88)",
        opacity: 0.6
      }, {
        transform: "scale(1)",
        opacity: 1
      }], {
        duration: 180,
        easing: "ease-out"
      });
    }
    function remove() {
      const s = selectedItem();
      if (!s) return;
      items = items.filter(x => x.id !== s.id);
      selected = null;
      sync();
      game.querySelector(".hint").textContent = items.length ? "" : "";
    }
    function random() {
      const before = items.slice().sort((a, b) => a.category - b.category).map(s => s.index).join(",");
      let indices = categories.map((_, i) => i * 5 + Math.floor(Math.random() * 5));
      if (indices.join(",") === before) indices[0] = (indices[0] + 1) % 5;
      items = indices.map(make);
      selected = null;
      sync();
      items.forEach(s => animate(s.id));
      game.querySelector(".hint").textContent = "";
    }
    var imageCache = /* @__PURE__ */new Map();
    function load(url) {
      if (!imageCache.has(url)) {
        imageCache.set(url, new Promise((resolve, reject) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = () => {
            imageCache.delete(url);
            reject(new Error("Could not load an emoji part. Try again."));
          };
          im.src = url;
        }));
      }
      return imageCache.get(url);
    }
    async function createExportCanvas(snapshot = items.map(x => ({
      ...x
    }))) {
      const images = await Promise.all([face.url, ...snapshot.map(s => s.url)].map(load));
      const canvas = document.createElement("canvas"),
        frame = exportFrame(snapshot);
      canvas.width = frame.width;
      canvas.height = frame.height;
      const ctx = canvas.getContext("2d"),
        view = viewFor(snapshot),
        f = facePlacement(view);
      drawRaster(ctx, images[0], face, exportSize * f.x - frame.x, exportSize * f.y - frame.y, exportSize * f.width, exportSize * f.height);
      snapshot.map((s, i) => ({
        s,
        img: images[i + 1]
      })).sort((a, b) => a.s.category - b.s.category).forEach(({
        s,
        img
      }) => {
        const p = placement(s, view),
          w = p.width * exportSize,
          h = p.height * exportSize;
        drawRaster(ctx, img, s, p.x * exportSize - w / 2 - frame.x, p.y * exportSize - h / 2 - frame.y, w, h);
      });
      return canvas;
    }
    async function save() {
      if (saving) return;
      saving = true;
      selected = null;
      sync();
      const snapshot = items.map(x => ({
        ...x
      }));
      try {
        const canvas = await createExportCanvas(snapshot);
        const blob = await new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error("Please try saving again.")), "image/png"));
        const url = URL.createObjectURL(blob),
          a = document.createElement("a");
        a.href = url;
        a.download = "my-emoji-" + (/* @__PURE__ */new Date()).toISOString().replace(/[:.]/g, "-") + ".png";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 6e4);
        notify("PNG ready. Keep creating!");
      } catch (error) {
        notify(error.message || "Could not save. Please try again.");
      } finally {
        saving = false;
        sync();
      }
    }
    game.addEventListener("click", event => {
      const button = event.target.closest("button");
      if (idle) {
        if (!host.enabled && event.target.closest(".board,.idle-picker")) start();
        return;
      }
      if (button?.classList.contains("delete")) {
        remove();
        return;
      }
      if (button?.dataset.add !== void 0) {
        selectPart(Number(button.dataset.add));
        return;
      }
      if (button?.classList.contains("tab")) {
        category = Number(button.dataset.category);
        selected = null;
        sync();
        return;
      }
      if (button?.dataset.action === "clear") {
        items = [];
        selected = null;
        sync();
        game.querySelector(".hint").textContent = "";
        return;
      }
      if (button?.dataset.action === "random") {
        random();
        return;
      }
      if (button?.dataset.action === "save") {
        save();
        return;
      }
      if (button?.classList.contains("piece") && event.detail === 0) {
        selected = Number(button.dataset.id);
        sync();
      }
    });
    function bound(s) {
      const view = viewFor(items);
      constrain(s, view, board.clientWidth);
      if (s.id !== selected) return;
      const r = board.getBoundingClientRect(),
        padding = parseFloat(getComputedStyle(board).getPropertyValue("--selection-padding")) || 0;
      const reach = parseFloat(getComputedStyle(del).width) / 2 + padding + 2;
      s.x = Math.min(s.x, view.x + (document.documentElement.clientWidth - r.left - reach) / r.width * view.size - s.width / 2);
      s.y = Math.max(s.y, view.y + (reach - r.top) / r.height * view.size + s.width * s.h / s.w / 2);
    }
    var hitMaps = /* @__PURE__ */new Map();
    function hit(s, e) {
      const img = pieces.querySelector(`[data-id="${s.id}"] img`);
      if (!img?.complete || !img.naturalWidth) return false;
      if (!hitMaps.has(s.index)) {
        const c = document.createElement("canvas");
        c.width = 256;
        c.height = Math.max(1, Math.round(256 * s.h / s.w));
        const ctx = c.getContext("2d", {
          willReadFrequently: true
        });
        drawRaster(ctx, img, s, 0, 0, c.width, c.height);
        hitMaps.set(s.index, {
          data: ctx.getImageData(0, 0, c.width, c.height).data,
          w: c.width,
          h: c.height
        });
      }
      const r = board.getBoundingClientRect(),
        p = placement(s, viewFor(items)),
        w = p.width * r.width,
        h = p.height * r.height;
      const x = (e.clientX - r.left - p.x * r.width + w / 2) / w,
        y = (e.clientY - r.top - p.y * r.height + h / 2) / h;
      const map = hitMaps.get(s.index);
      return x >= 0 && y >= 0 && x < 1 && y < 1 && map.data[(Math.floor(y * map.h) * map.w + Math.floor(x * map.w)) * 4 + 3] > 24;
    }
    var pointers = /* @__PURE__ */new Map();
    function pointerPosition(e) {
      return {
        x: e.clientX,
        y: e.clientY
      };
    }
    function distance(a, b) {
      return Math.hypot(a.x - b.x, a.y - b.y);
    }
    board.addEventListener("pointerdown", e => {
      if (idle || e.button !== 0 || e.target.closest(".delete")) return;
      const current = selectedItem();
      if (drag && current && e.pointerType === "touch" && pointers.size === 1) {
        e.preventDefault();
        pointers.set(e.pointerId, pointerPosition(e));
        board.setPointerCapture(e.pointerId);
        const pair = [...pointers.values()];
        drag = {
          kind: "pinch",
          id: current.id,
          pointerId: e.pointerId,
          startDistance: Math.max(1, distance(...pair)),
          startScale: current.scale,
          startX: current.x,
          startY: current.y
        };
        return;
      }
      if (drag) return;
      const item = [...items].sort((a, b) => b.category - a.category).find(s => hit(s, e));
      if (!item) {
        selected = null;
        sync();
        return;
      }
      e.preventDefault();
      selected = item.id;
      const rect = board.getBoundingClientRect();
      pointers.set(e.pointerId, pointerPosition(e));
      drag = {
        kind: "move",
        id: item.id,
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        startX: item.x,
        startY: item.y,
        startScale: item.scale,
        rect
      };
      board.setPointerCapture(e.pointerId);
      sync();
    });
    board.addEventListener("pointermove", e => {
      if (!drag || !pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, pointerPosition(e));
      const item = selectedItem();
      if (!item) return;
      if (drag.kind === "pinch") {
        const pair = [...pointers.values()];
        if (pair.length === 2) setScale(item, drag.startScale * distance(...pair) / drag.startDistance);
        return;
      }
      if (drag.pointerId !== e.pointerId) return;
      const view = viewFor(items);
      item.x = drag.startX + (e.clientX - drag.x) / drag.rect.width * view.size;
      item.y = drag.startY + (e.clientY - drag.y) / drag.rect.height * view.size;
      bound(item);
      const n = pieces.querySelector(`[data-id="${item.id}"]`),
        p = placement(item, view);
      n.style.left = p.x * 100 + "%";
      n.style.top = p.y * 100 + "%";
      positionDelete();
    });
    function finish(e, cancel = false) {
      if (!drag || !pointers.has(e.pointerId)) return;
      const item = selectedItem();
      if (cancel && item) {
        item.x = drag.startX;
        item.y = drag.startY;
        item.scale = drag.startScale;
        item.width = item.baseWidth * item.scale;
      }
      const ids = [...pointers.keys()];
      drag = null;
      pointers.clear();
      for (const id of ids) if (board.hasPointerCapture(id)) board.releasePointerCapture(id);
      sync();
      announceSize();
    }
    board.addEventListener("pointerup", e => finish(e));
    board.addEventListener("pointercancel", e => finish(e, true));
    board.addEventListener("lostpointercapture", e => finish(e, true));
    game.addEventListener("keydown", e => {
      if (idle) {
        if (!host.enabled && e.target === board && ["Enter", " "].includes(e.key)) {
          e.preventDefault();
          start();
        }
        return;
      }
      if (e.key === "Escape") {
        selected = null;
        sync();
        return;
      }
      const node = e.target.closest(".piece");
      if (node) selected = Number(node.dataset.id);
      const s = selectedItem();
      if (!s) return;
      if (["+", "=", "-", "_"].includes(e.key)) {
        e.preventDefault();
        stepScale(e.key === "+" || e.key === "=" ? 1 : -1);
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        remove();
      } else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key) && node) {
        e.preventDefault();
        s.x += e.key === "ArrowLeft" ? -0.015 : e.key === "ArrowRight" ? 0.015 : 0;
        s.y += e.key === "ArrowUp" ? -0.015 : e.key === "ArrowDown" ? 0.015 : 0;
        bound(s);
        sync();
      }
    });
    function syncIdlePicker() {
      const tray = game.querySelector(".preview-tray");
      if (!tray.children.length) playableReplaceMarkup(tray, parts.filter(p => p.category === 0).map(p => `<span class="choice" data-preview-index="${p.index}">${sprite(p, standbyURL(p))}</span>`).join(""));
      const eye = demoItems.find(s => s.category === 0);
      for (const node of tray.children) node.classList.toggle("preview-selected", Number(node.dataset.previewIndex) === eye?.index);
    }
    var standbyGroups = /* @__PURE__ */new Map();
    function prepareDemo(index) {
      if (!standbyGroups.has(index)) standbyGroups.set(index, Promise.all([face, ...examples[index].map(i => parts[i])].map(async p => {
        const im = await load(standbyURL(p));
        await im.decode();
      })).catch(error => {
        standbyGroups.delete(index);
        throw error;
      }));
      return standbyGroups.get(index);
    }
    function demo() {
      demoItems = examples[demoIndex].map(make);
      game.dataset.demoIndex = demoIndex;
      sync();
      syncIdlePicker();
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches) pieces.animate([{
        opacity: 0.85
      }, {
        opacity: 1
      }], {
        duration: 90,
        easing: "ease-out"
      });
    }
    async function tick() {
      if (!idle) return;
      if (!document.hidden && !game.inert && !document.body.inert) {
        const next = (demoIndex + 1) % examples.length;
        try {
          await prepareDemo(next);
          if (!idle) return;
          demoIndex = next;
          demo();
        } catch {
          game.dataset.standbyLoad = "retry";
        }
      }
      if (idle) timer = setTimeout(tick, 1500);
    }
    var gameWarmup;
    function warmGame() {
      if (!gameWarmup) gameWarmup = Promise.all([face.url, ...parts.map(p => p.url)].map(load)).then(() => {
        game.dataset.assets = "ready";
      }).catch(() => {
        gameWarmup = null;
        if (!idle) notify("Some parts are still loading. Please reload.");
      });
      if (!idle) load(face.url).then(async im => {
        await im.decode();
        game.querySelector(".face img").src = face.url;
      }).catch(() => {});
      return gameWarmup;
    }
    async function bootStandby() {
      try {
        await prepareDemo(0);
        if (!idle) return;
        demo();
        game.dataset.standbyLoad = "first-ready";
        timer = setTimeout(tick, 1500);
        for (let i = 1; i < examples.length && idle; i++) await prepareDemo(i);
        if (idle) {
          game.dataset.standbyLoad = "ready";
          warmGame();
        }
      } catch {
        if (idle) {
          game.dataset.standbyLoad = "retry";
          if (game.dataset.demoIndex === void 0) timer = setTimeout(bootStandby, 1500);
        }
      }
    }
    new ResizeObserver(() => {
      items.forEach(bound);
      sync();
    }).observe(board);
    bootStandby();
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && drag) finish({
        pointerId: drag.pointerId
      }, true);
    });
    window.addEventListener("playable-resource-retry", () => {
      if (idle) bootStandby();else warmGame();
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
