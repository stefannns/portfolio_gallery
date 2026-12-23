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
font-family:Pop;src:url('assets/DynaPuff-SemiBold.woff2') format('woff2');font-weight:600;font-display:swap}

@font-face{
font-family:Kitchen;src:url('assets/Poppins-Regular.woff2') format('woff2');font-weight:400;font-display:swap}

:root{
color-scheme:light;--green:#19743f;--cream:#fff4cd;--red:#e73d29;--yellow:#ffdb57;--ink:#194c32;--safe-top:env(safe-area-inset-top,0px);--safe-bottom:env(safe-area-inset-bottom,0px);--safe-left:env(safe-area-inset-left,0px);--safe-right:env(safe-area-inset-right,0px)}

*{
box-sizing:border-box}
html,body{
margin:0;width:100%;height:100%;overflow:hidden;overscroll-behavior:none;background:var(--green);color:var(--cream)}
body{
font-family:Kitchen,Arial,sans-serif;-webkit-tap-highlight-color:transparent}
#stage{
position:absolute;left:50%;top:50%;width:390px;height:598px;transform:translate(-50%,-50%);transform-origin:center;isolation:isolate;--scale:1}
#pizza{
position:absolute;inset:0;width:390px;height:598px;touch-action:none;outline:none}
button{
font:inherit;border:0;color:inherit;background:none;cursor:pointer;-webkit-user-select:none;user-select:none;touch-action:manipulation}
button:focus-visible,#pizza:focus-visible{
outline:3px solid var(--yellow);outline-offset:4px}
button:disabled{
opacity:.38;cursor:default}
button:active:not(:disabled){
transform:translateY(2px)}
[hidden]{
display:none!important}
h1,h2,p{
margin:0}
h1,h2,.pill,#score strong{
font-family:Pop,'Arial Rounded MT Bold',Arial,sans-serif;font-weight:600}
h2{
font-size:24px;line-height:1.15}
.pill{
border-radius:28px;background:var(--red);box-shadow:none;color:var(--cream);height:48px;padding:0 25px;font-size:18px;display:flex;align-items:center;justify-content:center;gap:14px;line-height:1;white-space:nowrap;flex-wrap:nowrap}
.pill span{
font-family:Arial;font-size:25px;flex-shrink:0}
#welcome{
position:absolute;inset:0;pointer-events:none}
#welcome h1{
position:absolute;left:30px;right:30px;top:30px;text-align:center;line-height:.9;font-size:54px;letter-spacing:-2.3px;white-space:nowrap;transform:rotate(-5deg);text-shadow:none}
#welcome h1>span{
display:inline-block}
#welcome h1>span+span{
margin-left:10px}
#welcome .bang{
color:var(--yellow);display:inline-block;transform:rotate(12deg)}
#welcome p{
position:absolute;top:98px;left:30px;right:30px;text-align:center;font-size:16px}
#start{
position:absolute;top:491px;left:72px;width:246px;pointer-events:auto;background:var(--yellow);color:var(--ink)}

#editing-actions{
position:absolute;left:30px;right:30px;top:30px;display:flex;align-items:center;gap:7px}
.icon{
width:44px;height:44px;display:grid;place-items:center;border-radius:50%;background:#fff4cd16}
.icon svg{
width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;overflow:visible}
#bake{
margin-left:auto;width:118px;padding:0 18px;background:var(--yellow);color:var(--ink)}
#bake svg{
width:19px;height:25px;fill:currentColor}
#editing-heading{
position:absolute;top:94px;left:30px;right:30px;text-align:center}
#editing-heading h2{
display:none}
#tool-hint{
font-size:18px;margin-top:0;color:#fff4cde0}
#ingredients{
position:absolute;top:473px;left:30px;width:330px}
#palette-label{
display:flex;justify-content:space-between;align-items:center;line-height:20px;margin:0 4px 7px}
#ingredient-name{
font-size:13px}
#swipe-hint{
font-size:11px;color:#fff4cdc9;display:none}
#toppings{
display:flex;flex-wrap:nowrap;align-items:center;height:55px;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;touch-action:pan-x;overscroll-behavior-x:contain;border-radius:12px;background:#fff4cd;box-shadow:none;padding:3px 1px;gap:0}
#toppings::-webkit-scrollbar{
display:none}
.ingredient{
position:relative;flex:0 0 41px;height:49px;display:grid;place-items:center;touch-action:pan-x;color:var(--ink);border-radius:10px;padding:0}
.ingredient canvas{
width:34px;height:34px;pointer-events:none;transition:transform .16s}
.ingredient[aria-pressed=true] canvas{
transform:translateY(-3px) scale(1.13)}
.ingredient[aria-pressed=true]:after{
content:'';position:absolute;bottom:3px;width:4px;height:4px;border-radius:50%;background:var(--green)}

#baking{
position:absolute;inset:0;pointer-events:none;text-align:center}
#baking .eyebrow{
position:absolute;top:38px;left:30px;right:30px}
#bake-title{
position:absolute;top:67px;left:30px;right:30px;font-size:28px}
#bake-caption{
position:absolute;top:108px;left:30px;right:30px;font-size:15px}
.eyebrow{
font-size:10px;letter-spacing:1.8px;line-height:1.4}
#bake-progress{
position:absolute;left:75px;right:75px;top:485px;height:6px;border-radius:4px;background:#fff4cd38;overflow:hidden}
#bake-progress i{
display:block;height:100%;width:0;background:var(--yellow)}
#bake-steps{
position:absolute;top:503px;left:75px;right:75px;display:flex;justify-content:space-between;margin:0;padding:0;list-style:none;font-size:13px;color:#fff4cd70}
#bake-steps li.current{
color:var(--cream)}

#result{
position:absolute;inset:0;text-align:center;pointer-events:none}
#result .eyebrow{
position:absolute;top:32px;left:30px;right:30px}
#result-title{
position:absolute;top:57px;left:30px;right:30px;font-size:25px}
#score{
position:absolute;top:96px;left:30px;right:30px;display:flex;gap:9px;align-items:center;justify-content:center;color:var(--yellow)}
#score strong{
font-size:40px;line-height:1}
#score span{
font-size:9px;text-align:left;letter-spacing:1px;line-height:1.45}
#result-note{
position:absolute;top:451px;left:30px;right:30px;font-size:14px;line-height:1.35}
#result .just-fun{
position:absolute;top:478px;left:30px;right:30px;font-size:10px;color:#fff4cdbb}
#new{
position:absolute;top:492px;left:163px;width:64px;height:64px;padding:0;border-radius:50%;pointer-events:auto}
#new svg{
width:31px;height:31px;fill:none;stroke:var(--cream);stroke-width:2.7;stroke-linecap:round;stroke-linejoin:round}

#toast{
position:absolute;top:150px;left:40px;right:40px;padding:10px;border-radius:16px;font-size:14px;background:var(--cream);color:var(--ink);text-align:center;pointer-events:none}
#paused{
position:absolute;inset:0;background:#195b35ed;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:20px;z-index:5}
#paused p{
font-family:Pop;font-size:24px}
.sr-only{
position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
#stage:not([data-phase=standby]) #welcome,#stage:not([data-phase=editing]) #editing-actions,#stage:not([data-phase=editing]) #ingredients,#stage:not([data-phase=editing]) #editing-heading{
display:none}
#stage:not([data-phase=editing]) #pizza{
cursor:default}
#stage[data-active=false]>:not(#paused){
pointer-events:none!important}

@media(max-width:360px),(max-height:500px){
.icon{
width:calc(44px / var(--scale));height:calc(44px / var(--scale));flex-shrink:0}
.pill{
height:calc(44px / var(--scale));min-height:48px}
.ingredient{
flex-basis:calc(44px / var(--scale));height:calc(44px / var(--scale));min-height:49px}
#toppings{
height:calc(46px / var(--scale));min-height:55px}
#swipe-hint{
display:block}
}

@media(prefers-reduced-motion:reduce){
.ingredient canvas{
transition:none}
button:active:not(:disabled){
transform:none}
}


/* R3: bespoke flat brush lettering and tactile visual feedback. */
#welcome h1{
top:27px;height:70px;line-height:1;transform:rotate(-3deg)}
.painted-title{
display:block;width:100%;height:100%;object-fit:contain;pointer-events:none}
#result-title{
top:53px;left:117px;right:117px;height:35px}
#bake{
gap:0}

button{
transition:transform .16s cubic-bezier(.2,.8,.2,1);transform-origin:center}
button:active:not(:disabled),button[data-pressed=true]:not(:disabled){
transform:translateY(2px) scale(.94,.90);transition-duration:.08s}
#toppings button:active:not(:disabled),#toppings button[data-pressed=true]:not(:disabled){
transform:translateY(1px) scale(.92)}

@media(prefers-reduced-motion:reduce){
button{
transition:none}
button:active:not(:disabled),button[data-pressed=true]:not(:disabled){
transform:scale(.96)}
}


/* R4: the host owns the start CTA. Compact Bake, flat hand-cut uppercase title. */
#start{
display:none}
#bake{
width:auto;min-width:76px;height:44px;padding:0 15px;border-radius:22px;flex:0 0 auto;gap:0}
#editing-actions{
gap:8px}

#welcome h1{
top:30px;left:30px;right:30px;height:86px;transform:rotate(-2deg)}

#result-title{
top:34px;left:106px;right:106px;height:43px}

@media(max-width:360px),(max-height:500px){
#bake{
height:calc(44px / var(--scale));min-width:calc(72px / var(--scale));padding:0 12px}
}


/* R6: approved Food Wheel handwriting, including bold Bake; preserve Pizza Pop artwork. */
@font-face{
font-family:FoodHand;src:url('assets/AmaticSC-Bold.ttf') format('truetype');font-style:normal;font-weight:700;font-display:swap}

body,h2,.pill,#score strong,#paused p{
font-family:FoodHand,'Kaiti SC',cursive;font-weight:700;font-synthesis:none}

#bake{
font-family:FoodHand,'Kaiti SC',cursive;font-weight:700;font-size:28px;line-height:1}

#tool-hint{
font-size:26px;line-height:30px;letter-spacing:.25px}

#ingredient-name{
font-size:22px;line-height:22px;letter-spacing:.2px}
#swipe-hint{
font-size:18px}

#bake-title{
font-size:34px;line-height:38px}
#score strong{
font-size:56px;line-height:1}

#score span{
font-size:16px;letter-spacing:.6px;line-height:1.06}
#score{
gap:10px;top:92px}

#paused p{
font-size:30px}
#resume{
font-size:28px}
#toast{
font-size:24px;line-height:28px}


/* R8: one shared fire rhythm drives the readable Baking label. */
#bake-title{
transform-origin:50% 50%}


/* R9: preserve the word's baseline and font; only individual letters hop. */
#bake-title>span{
display:inline-block;transform-origin:50% 100%}


/* R13: larger food icons and hit areas, in the existing single-row tray. */
#toppings{
height:max(60px,calc(52px / var(--scale)));padding:3px 1px}

.ingredient{
height:max(54px,calc(48px / var(--scale)))}

.ingredient canvas{
width:40px;height:40px}


/* R15: spacious swipe rail; keep the existing tray height, label and pizza geometry. */
#toppings{
gap:6px;padding-inline:8px;scroll-padding-inline:8px;cursor:grab}

.ingredient{
flex:0 0 max(54px,calc(48px / var(--scale)))}

.ingredient canvas{
width:44px;height:44px}

#swipe-hint{
display:block}

#toppings[data-scrolling=true]{
cursor:grabbing}

#toppings[data-scrolling=true] button{
transform:none!important}

`;
const sceneMarkup = `<main id="stage" aria-label="Pizza Pop! Kitchen" data-phase="standby" data-active="true" data-ready="true">
<canvas id="pizza" width="780" height="1196" tabindex="0" role="application" aria-label="Choose a topping, then tap or drag on the dough." aria-describedby="keyboard-help"></canvas>
<section id="welcome"><h1 aria-label="Pizza Pop!"><img class="painted-title" src="assets/pizza-pop-painted.svg" alt="" aria-hidden="true"></h1></section>
<header id="editing-actions" aria-label="Pizza actions">
<button id="back" class="icon" aria-label="Back to title" title="Back to title"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 5-7 7 7 7M7 12h14"/></svg></button>
<button id="undo" class="icon" aria-label="Undo last action" title="Undo" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 4-5 5 5 5M3 9h10a7 7 0 0 1 0 14"/></svg></button>
<button id="clear" class="icon" aria-label="Clear pizza" title="Clear" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14l-1 15H6ZM3 7h18M9 7V3h6v4m-5 4v7m4-7v7"/></svg></button>
<button id="bake" class="pill" disabled>Bake</button>
</header>
<div id="editing-heading"><h2>Make It Yours.</h2><p id="tool-hint">Drag</p></div>
<section id="ingredients" aria-label="Choose from twelve toppings"><div id="palette-label"><span id="ingredient-name">Tomato Sauce</span><span id="swipe-hint">Swipe for more →</span></div><div id="toppings" role="group" aria-label="Twelve ingredients, swipe horizontally">
<button class="ingredient" data-tool="sauce" aria-label="Tomato sauce: spread on dough" aria-pressed="true"><canvas width="100" height="100"></canvas></button>
<button class="ingredient" data-tool="cheese" aria-label="Mozzarella: hold to sprinkle" aria-pressed="false"><canvas width="100" height="100"></canvas></button>
<button class="ingredient" data-tool="mushroom" aria-label="Mushroom: place or move" aria-pressed="false"><canvas width="100" height="100"></canvas></button>
<button class="ingredient" data-tool="pepperoni" aria-label="Pepperoni: place or move" aria-pressed="false"><canvas width="100" height="100"></canvas></button>
<button class="ingredient" data-tool="basil" aria-label="Basil: place or move" aria-pressed="false"><canvas width="100" height="100"></canvas></button>
<button class="ingredient" data-tool="olives" aria-label="Olives: place or move" aria-pressed="false"><canvas width="100" height="100"></canvas></button>
<button class="ingredient" data-tool="tomato" aria-label="Tomato: place or move" aria-pressed="false"><canvas width="100" height="100"></canvas></button>
<button class="ingredient" data-tool="onion" aria-label="Onion: place or move" aria-pressed="false"><canvas width="100" height="100"></canvas></button>
<button class="ingredient" data-tool="pepper" aria-label="Pepper: place or move" aria-pressed="false"><canvas width="100" height="100"></canvas></button>
<button class="ingredient" data-tool="corn" aria-label="Corn: hold to sprinkle" aria-pressed="false"><canvas width="100" height="100"></canvas></button>
<button class="ingredient" data-tool="shrimp" aria-label="Shrimp: place or move" aria-pressed="false"><canvas width="100" height="100"></canvas></button>
<button class="ingredient" data-tool="pineapple" aria-label="Pineapple: place or move" aria-pressed="false"><canvas width="100" height="100"></canvas></button>
</div></section>
<section id="baking" aria-live="polite" hidden><h2 id="bake-title" aria-label="Baking"><span aria-hidden="true">B</span><span aria-hidden="true">a</span><span aria-hidden="true">k</span><span aria-hidden="true">i</span><span aria-hidden="true">n</span><span aria-hidden="true">g</span></h2><div id="bake-progress" role="progressbar" aria-label="Baking progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i></i></div></section>
<section id="result" hidden><h2 id="result-title" aria-label="Pizza Pop!"><img class="painted-title" src="assets/pizza-pop-painted.svg" alt="" aria-hidden="true"></h2><p id="score"><strong>94</strong><span>/100<br>YUM POINTS</span></p><button id="new" class="pill" aria-label="Make another pizza"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M7 10a11 11 0 1 1-2 10M7 3v8h8"/></svg></button></section>
<div id="paused" hidden><p>Kitchen Paused</p><button id="resume" class="pill">Keep Cooking</button></div>
<p id="toast" role="status" hidden></p><p id="keyboard-help" class="sr-only">Use Tab to select a topping. Move with the arrow keys and press Space or Enter to place it. Hold Space to sprinkle mozzarella or corn. Undo with Ctrl+Z or Command+Z. Select Bake when ready.</p><output id="summary" class="sr-only" aria-live="polite"></output>
</main>`;
const labelKeys = {
  "Tomato Sauce": "LABEL_1",
  "Pizza Pop! Kitchen": "LABEL_2",
  "Choose a topping, then tap or drag on the dough.": "LABEL_3",
  "Pizza actions": "LABEL_4",
  "Back to title": "LABEL_5",
  "Undo last action": "LABEL_6",
  "Clear pizza": "LABEL_7",
  "Choose from twelve toppings": "LABEL_8",
  "Twelve ingredients, swipe horizontally": "LABEL_9",
  "Tomato sauce: spread on dough": "LABEL_10",
  "Mozzarella: hold to sprinkle": "LABEL_11",
  "Mushroom: place or move": "LABEL_12",
  "Pepperoni: place or move": "LABEL_13",
  "Basil: place or move": "LABEL_14",
  "Olives: place or move": "LABEL_15",
  "Tomato: place or move": "LABEL_16",
  "Onion: place or move": "LABEL_17",
  "Pepper: place or move": "LABEL_18",
  "Corn: hold to sprinkle": "LABEL_19",
  "Shrimp: place or move": "LABEL_20",
  "Pineapple: place or move": "LABEL_21",
  "Baking": "LABEL_22",
  "Baking progress": "LABEL_23",
  "Make another pizza": "LABEL_24",
  "Pizza Pop!": "GAME_TITLE"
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
  document.title = textSettings.GAME_TITLE || "Pizza Pop!";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);

  // model.js
  (function install_model_js() {
    /* Playable 24 · free DIY. Coordinates use the pizza's outer radius as one unit. */
    (function (root) {
      'use strict';

      const TOOLS = ['sauce', 'cheese', 'mushroom', 'pepperoni', 'basil', 'olives', 'tomato', 'onion', 'pepper', 'corn', 'shrimp', 'pineapple'];
      const SCATTER = ['cheese', 'corn'];
      const INNER = .875,
        SAUCE_RADIUS = .37,
        MAX_PIECES = 1000,
        MAX_STAMPS = 1200;
      const sizes = {
        mushroom: .28,
        pepperoni: .27,
        basil: .26,
        olives: .14,
        tomato: .30,
        onion: .31,
        pepper: .27,
        shrimp: .30,
        pineapple: .23
      };
      const clone = value => JSON.parse(JSON.stringify(value));
      const finite = n => typeof n === 'number' && Number.isFinite(n);
      const inside = (p, margin = 0) => p && finite(p.x) && finite(p.y) && Math.hypot(p.x, p.y) <= INNER - margin;
      const empty = () => ({
        sauce: [],
        pieces: [],
        fullSauce: false
      });
      class Pizza {
        constructor(random = Math.random) {
          this.random = random;
          this.art = empty();
          this.history = [];
          this.before = null;
          this.nextId = 1;
        }
        begin() {
          if (!this.before) this.before = clone(this.art);
        }
        commit() {
          if (!this.before) return false;
          if (this.art.sauce.length !== this.before.sauce.length && !this.art.fullSauce && this.coverage() >= .97) this.art.fullSauce = true;
          const changed = JSON.stringify(this.before) !== JSON.stringify(this.art);
          if (changed) {
            this.history.push(this.before);
            if (this.history.length > 32) this.history.shift();
          }
          this.before = null;
          return changed;
        }
        rollback() {
          if (this.before) this.art = this.before;
          this.before = null;
        }
        undo() {
          this.rollback();
          if (!this.history.length) return false;
          this.art = this.history.pop();
          return true;
        }
        clear() {
          this.begin();
          this.art = empty();
          return this.commit();
        }
        get hasContent() {
          return this.art.fullSauce || this.art.sauce.length > 0 || this.art.pieces.length > 0;
        }
        coverage() {
          if (this.art.fullSauce) return 1;
          let total = 0,
            filled = 0;
          for (let y = -INNER; y <= INNER; y += .065) for (let x = -INNER; x <= INNER; x += .065) {
            if (Math.hypot(x, y) > INNER) continue;
            total++;
            if (this.art.sauce.some(p => Math.hypot(x - p.x, y - p.y) < SAUCE_RADIUS)) filled++;
          }
          return filled / total;
        }
        sauceAt(p) {
          if (!inside(p) || this.art.fullSauce || this.art.sauce.length >= MAX_STAMPS) return false;
          const last = this.art.sauce[this.art.sauce.length - 1];
          if (last && Math.hypot(p.x - last.x, p.y - last.y) < .055) return false;
          this.art.sauce.push({
            x: p.x,
            y: p.y
          });
          if (this.art.sauce.length % 7 === 0 && this.coverage() >= .97) this.art.fullSauce = true;
          return true;
        }
        sauceBetween(a, b) {
          if (!inside(b)) return 0;
          if (!a || !inside(a)) return +this.sauceAt(b);
          const n = Math.max(1, Math.ceil(Math.hypot(a.x - b.x, a.y - b.y) / .06));
          let count = 0;
          for (let i = 1; i <= n; i++) count += +this.sauceAt({
            x: a.x + (b.x - a.x) * i / n,
            y: a.y + (b.y - a.y) * i / n
          });
          return count;
        }
        sprinkle(p, born = 0, count = 3, kind = 'cheese') {
          if (!SCATTER.includes(kind) || !inside(p) || this.art.pieces.length >= MAX_PIECES) return [];
          const added = [];
          for (let i = 0; i < count && this.art.pieces.length < MAX_PIECES; i++) {
            const a = this.random() * Math.PI * 2,
              radius = Math.sqrt(this.random()) * .235;
            let x = p.x + Math.cos(a) * radius,
              y = p.y + Math.sin(a) * radius;
            const length = Math.hypot(x, y),
              limit = INNER - .085;
            if (length > limit) {
              x *= limit / length;
              y *= limit / length;
            }
            const piece = {
              id: this.nextId++,
              kind,
              x,
              y,
              angle: this.random() * Math.PI * 2,
              size: kind === 'corn' ? .065 + this.random() * .035 : .10 + this.random() * .07,
              born: born + i * .012,
              flip: this.random() > .5
            };
            this.art.pieces.push(piece);
            added.push(piece);
          }
          return added;
        }
        place(kind, p, born = 0) {
          if (!sizes[kind] || !inside(p, sizes[kind] / 2) || this.art.pieces.length >= MAX_PIECES) return null;
          const piece = {
            id: this.nextId++,
            kind,
            x: p.x,
            y: p.y,
            angle: (this.random() - .5) * 1.7,
            size: sizes[kind] * (.9 + this.random() * .15),
            born,
            flip: this.random() > .5
          };
          this.art.pieces.push(piece);
          return piece;
        }
        hit(p, kind) {
          return this.art.pieces.slice().reverse().find(q => q.kind === kind && Math.hypot(p.x - q.x, p.y - q.y) < q.size * .5) || null;
        }
        move(id, p) {
          const q = this.art.pieces.find(piece => piece.id === id);
          if (!q || !inside(p, q.size / 2)) return false;
          q.x = p.x;
          q.y = p.y;
          return true;
        }
        serialize() {
          return {
            schema: 1,
            art: clone(this.art)
          };
        }
        restore(value) {
          if (!value || value.schema !== 1 || !value.art || !Array.isArray(value.art.sauce) || !Array.isArray(value.art.pieces)) return false;
          const {
            sauce,
            pieces
          } = value.art;
          if (sauce.length > MAX_STAMPS || pieces.length > MAX_PIECES || typeof value.art.fullSauce !== 'boolean') return false;
          if (sauce.some(p => !inside(p))) return false;
          if (pieces.some(p => !TOOLS.includes(p.kind) || p.kind === 'sauce' || !inside(p) || !finite(p.angle) || !finite(p.size) || p.size < .02 || p.size > .4)) return false;
          this.art = clone(value.art);
          this.art.pieces.forEach(p => {
            p.id = this.nextId++;
            p.born = -10;
          });
          this.history = [];
          this.before = null;
          return true;
        }
      }
      root.PizzaDIYModel = Object.freeze({
        Pizza,
        TOOLS,
        SCATTER,
        INNER,
        SAUCE_RADIUS,
        MAX_PIECES,
        inside,
        sizes
      });
    })(globalThis);
  })();

  // audio.js
  (function install_audio_js() {
    /* Original synthesized material sounds. No borrowed samples or background music. */
    (function (root) {
      'use strict';

      class Feedback {
        constructor() {
          this.context = null;
          this.bus = null;
          this.voices = new Set();
          this.enabled = true;
          this.active = false;
          this.lastSound = {};
          this.counts = {};
          this.stroke = null;
          this.strokeTimer = 0;
        }
        async unlock() {
          try {
            if (!this.context) {
              const Audio = root.AudioContext || root.webkitAudioContext;
              if (!Audio) return;
              this.context = new Audio();
              this.bus = this.context.createGain();
              this.bus.gain.value = .82;
              const limiter = this.context.createDynamicsCompressor();
              limiter.threshold.value = -8;
              limiter.knee.value = 10;
              limiter.ratio.value = 4;
              limiter.attack.value = .004;
              limiter.release.value = .12;
              this.bus.connect(limiter);
              limiter.connect(this.context.destination);
              this.noise = this.context.createBuffer(1, this.context.sampleRate, this.context.sampleRate);
              const d = this.noise.getChannelData(0);
              let seed = 7424;
              for (let i = 0; i < d.length; i++) {
                seed = seed * 1664525 + 1013904223 >>> 0;
                d[i] = seed / 2147483648 - 1;
              }
            }
            if (this.context.state === 'suspended') await this.context.resume();
          } catch (_) {/* Silent play remains usable. */}
        }
        track(source, nodes) {
          this.voices.add(source);
          source.onended = () => {
            this.voices.delete(source);
            source.disconnect();
            for (const n of nodes) n.disconnect();
          };
        }
        tone(t, frequency, end, duration, volume, shape = 'sine') {
          const c = this.context,
            o = c.createOscillator(),
            g = c.createGain();
          o.type = shape;
          o.frequency.setValueAtTime(frequency, t);
          o.frequency.exponentialRampToValueAtTime(end, t + duration);
          g.gain.setValueAtTime(.0001, t);
          g.gain.exponentialRampToValueAtTime(volume, t + .006);
          g.gain.exponentialRampToValueAtTime(.0001, t + duration);
          o.connect(g);
          g.connect(this.bus);
          this.track(o, [g]);
          o.start(t);
          o.stop(t + duration + .015);
        }
        grain(t, duration, volume, frequency, type = 'bandpass', q = .8) {
          const c = this.context,
            o = c.createBufferSource(),
            f = c.createBiquadFilter(),
            g = c.createGain();
          o.buffer = this.noise;
          f.type = type;
          f.frequency.value = frequency;
          f.Q.value = q;
          g.gain.setValueAtTime(.0001, t);
          g.gain.exponentialRampToValueAtTime(volume, t + .008);
          g.gain.exponentialRampToValueAtTime(.0001, t + duration);
          o.connect(f);
          f.connect(g);
          g.connect(this.bus);
          this.track(o, [f, g]);
          o.start(t, Math.random() * .5);
          o.stop(t + duration + .02);
        }
        play(kind, force = false) {
          const c = this.context;
          if (!this.enabled || !this.active || !c || c.state !== 'running') return false;
          const t = c.currentTime,
            gap = kind === 'sauce' ? .12 : ['cheese', 'corn'].includes(kind) ? .085 : .04;
          if (!force && t - (this.lastSound[kind] ?? -100) < gap) return false;
          this.lastSound[kind] = t;
          this.counts[kind] = (this.counts[kind] || 0) + 1;
          if (kind === 'sauce') {
            // low, wet friction and small liquid compression
            this.grain(t, .15, .16, 680, 'lowpass');
            this.tone(t, 170, 67, .13, .065);
            this.tone(t + .035, 320, 110, .06, .018);
          } else if (kind === 'cheese') {
            // loose dry sprinkles; separated tiny contacts
            for (let i = 0; i < 3; i++) this.grain(t + i * .018, .035, .048, 2400 + i * 700, 'highpass');
          } else if (kind === 'mushroom') {
            this.tone(t, 145, 62, .095, .11);
            this.grain(t + .01, .06, .07, 900, 'lowpass');
          } else if (kind === 'pepperoni') {
            this.grain(t, .07, .13, 1200, 'lowpass');
            this.tone(t, 110, 70, .065, .08);
          } else if (kind === 'basil') {
            this.grain(t, .11, .09, 1800, 'highpass');
            this.grain(t + .04, .055, .03, 2800);
          } else if (kind === 'olives') {
            this.tone(t, 360, 145, .065, .065);
            this.grain(t, .045, .04, 1300);
          } else if (kind === 'corn') {
            [0, .025, .05].forEach((d, i) => {
              this.tone(t + d, 520 - i * 70, 220, .035, .027);
              this.grain(t + d, .028, .025, 1700);
            });
          } else if (kind === 'tomato') {
            this.grain(t, .10, .11, 580, 'lowpass');
            this.tone(t, 175, 65, .09, .065);
          } else if (kind === 'onion') {
            this.grain(t, .065, .09, 2600, 'highpass');
            this.tone(t, 300, 170, .04, .025);
          } else if (kind === 'pepper') {
            this.grain(t, .075, .10, 2100, 'bandpass', 1.3);
            this.tone(t, 240, 110, .05, .03);
          } else if (kind === 'shrimp') {
            this.tone(t, 190, 75, .10, .085);
            this.grain(t, .055, .05, 1000, 'lowpass');
          } else if (kind === 'pineapple') {
            this.grain(t, .07, .08, 1400, 'lowpass');
            this.tone(t, 260, 120, .065, .05);
          } else if (kind === 'oven-in') {
            this.grain(t, .24, .065, 600, 'lowpass');
            this.tone(t + .08, 180, 80, .14, .045);
          } else if (kind === 'sizzle') {
            this.grain(t, .28, .035, 2500, 'highpass');
          } else if (kind === 'done') {
            [523.25, 659.25, 783.99].forEach((f, i) => this.tone(t + i * .075, f, f * .996, .24, .045));
          } else if (kind === 'clear') {
            this.grain(t, .15, .06, 1100, 'highpass');
          } else {
            this.tone(t, 420, 300, .045, .028);
          }
          return true;
        }
        sauceStroke(speed = .35) {
          const c = this.context;
          if (!this.enabled || !this.active || !c || c.state !== 'running') return;
          if (!this.stroke) {
            const source = c.createBufferSource(),
              body = c.createBiquadFilter(),
              detail = c.createBiquadFilter(),
              low = c.createBiquadFilter(),
              gain = c.createGain();
            source.buffer = this.noise;
            source.loop = true;
            body.type = 'lowpass';
            body.frequency.value = 1800;
            body.Q.value = .5;
            detail.type = 'peaking';
            detail.frequency.value = 1050;
            detail.Q.value = .6;
            detail.gain.value = 5;
            low.type = 'highpass';
            low.frequency.value = 160;
            gain.gain.value = .0001;
            source.connect(body);
            body.connect(detail);
            detail.connect(low);
            low.connect(gain);
            gain.connect(this.bus);
            this.track(source, [body, detail, low, gain]);
            source.start();
            this.stroke = {
              source,
              gain,
              body
            };
            this.counts.sauce = (this.counts.sauce || 0) + 1;
          }
          const t = c.currentTime;
          this.stroke.body.frequency.setTargetAtTime(1100 + speed * 1000, t, .025);
          this.stroke.gain.gain.cancelScheduledValues(t);
          this.stroke.gain.gain.setTargetAtTime(.34 + speed * .20, t, .025);
          clearTimeout(this.strokeTimer);
          this.strokeTimer = setTimeout(() => this.stopStroke(), 160);
        }
        stopStroke(immediate = false) {
          clearTimeout(this.strokeTimer);
          const stroke = this.stroke;
          this.stroke = null;
          if (!stroke) return;
          const t = this.context.currentTime;
          stroke.gain.gain.cancelScheduledValues(t);
          stroke.gain.gain.setTargetAtTime(.0001, t, immediate ? .004 : .018);
          try {
            stroke.source.stop(t + (immediate ? .02 : .09));
          } catch (_) {}
        }
        stop() {
          this.stopStroke(true);
          for (const n of this.voices) {
            try {
              n.stop();
            } catch (_) {}
          }
          this.voices.clear();
        }
        status() {
          return {
            context: this.context?.state || 'uninitialized',
            enabled: this.enabled,
            active: this.active,
            voices: this.voices.size,
            stroke: !!this.stroke,
            masterGain: this.bus?.gain.value || 0,
            counts: {
              ...this.counts
            }
          };
        }
      }
      root.PizzaDIYFeedback = Feedback;
    })(globalThis);
  })();

  // art.js
  (function install_art_js() {
    /* Pizza Pop: original canvas food illustration. Reference-inspired palette, no reference pixels reused. */
    (function (root) {
      'use strict';

      const TAU = Math.PI * 2,
        clamp = (n, a, b) => Math.max(a, Math.min(b, n));
      function mix(a, b, t) {
        a = a.slice(1);
        b = b.slice(1);
        return '#' + [0, 2, 4].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');
      }
      const ellipse = (g, x, y, rx, ry, fill, angle = 0) => {
        g.beginPath();
        g.ellipse(x, y, rx, ry, angle, 0, TAU);
        g.fillStyle = fill;
        g.fill();
      };
      function blob(g, x, y, r, fill, seed = 1, squash = 1) {
        g.beginPath();
        for (let i = 0; i <= 64; i++) {
          let a = i / 64 * TAU,
            rr = r * (1 + .025 * Math.sin(a * 7 + seed) + .018 * Math.cos(a * 11 + seed));
          let px = x + Math.cos(a) * rr,
            py = y + Math.sin(a) * rr * squash;
          i ? g.lineTo(px, py) : g.moveTo(px, py);
        }
        g.closePath();
        g.fillStyle = fill;
        g.fill();
      }
      class Art {
        constructor() {
          this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
          this.sauceDirty = true;
        }
        async load() {
          return this;
        }
        food(g, kind, size, seed = 1, baked = 0) {
          g.save();
          g.scale(size, size);
          if (kind === 'sauce') {
            ellipse(g, 0, 0, .43, .38, '#8e2e20');
            ellipse(g, 0, -.02, .34, .29, '#bd3e28');
            g.strokeStyle = '#df7b42';
            g.lineWidth = .025;
            g.beginPath();
            g.arc(0, 0, .23, 3.4, 5.4);
            g.stroke();
          }
          if (kind === 'cheese') {
            // R4: real silhouette morph. Shreds relax into wide, joined ivory puddles.
            const heat = clamp((baked - .06) / .86, 0, 1),
              u = heat * heat * (3 - 2 * heat);
            g.beginPath();
            for (let i = 0; i <= 64; i++) {
              const a = i / 64 * TAU,
                c = Math.cos(a),
                s = Math.sin(a);
              const rawX = Math.sign(c) * Math.pow(Math.abs(c), .48) * .44;
              const rawY = Math.sign(s) * Math.pow(Math.abs(s), .48) * .115;
              const edge = 1 + .075 * Math.sin(a * 3 + seed) + .04 * Math.cos(a * 5 + seed * .7);
              const x = rawX * (1 - u) + c * .64 * edge * u,
                y = rawY * (1 - u) + s * .47 * edge * u;
              i ? g.lineTo(x, y) : g.moveTo(x, y);
            }
            g.closePath();
            g.fillStyle = mix('#f8e4b4', '#f4d990', u);
            g.fill();
            if (u < .85) {
              g.globalAlpha *= 1 - u;
              g.strokeStyle = '#e7d8b9';
              g.lineWidth = .015;
              g.stroke();
              g.strokeStyle = '#fffdf3';
              g.lineWidth = .035;
              g.lineCap = 'round';
              g.beginPath();
              g.moveTo(-.28, -.035);
              g.quadraticCurveTo(0, -.06, .27, -.03);
              g.stroke();
            }
          }
          if (kind === 'mushroom') {
            g.fillStyle = '#f7dba3';
            g.beginPath();
            g.moveTo(-.13, -.05);
            g.lineTo(-.18, .39);
            g.quadraticCurveTo(0, .48, .17, .36);
            g.lineTo(.12, -.06);
            g.fill();
            ellipse(g, 0, .06, .4, .15, '#b47743');
            g.fillStyle = baked > .5 ? '#b77b42' : '#d6a365';
            g.beginPath();
            g.moveTo(-.46, .03);
            g.bezierCurveTo(-.39, -.55, .34, -.6, .46, .03);
            g.quadraticCurveTo(0, -.06, -.46, .03);
            g.fill();
            ellipse(g, -.14, -.24, .14, .07, '#efd5a6', -.4);
            g.strokeStyle = '#956236';
            g.lineWidth = .02;
            for (let i = -2; i <= 2; i++) {
              g.beginPath();
              g.moveTo(i * .09, .08);
              g.lineTo(i * .13, .13);
              g.stroke();
            }
          }
          if (kind === 'pepperoni') {
            blob(g, 0, 0, .45, mix('#852b32', '#64272a', baked), seed);
            g.strokeStyle = '#db7962';
            g.lineWidth = .028;
            g.beginPath();
            g.arc(0, 0, .39, 0, TAU);
            g.stroke();
            for (let i = 0; i < 9; i++) {
              let a = i * 2.4 + seed;
              ellipse(g, Math.cos(a) * (.17 + i % 2 * .10), Math.sin(a) * (.17 + i % 2 * .10), .039, .027, i % 3 ? '#efac84' : '#5b2024', a);
            }
          }
          if (kind === 'basil') {
            g.fillStyle = mix('#39a332', '#4d7230', baked);
            g.beginPath();
            g.moveTo(-.35, .42);
            g.bezierCurveTo(-.6, -.13, -.06, -.56, .34, -.43);
            g.bezierCurveTo(.53, .06, .1, .46, -.35, .42);
            g.fill();
            g.strokeStyle = '#176c31';
            g.lineWidth = .035;
            g.lineCap = 'round';
            g.beginPath();
            g.moveTo(-.39, .49);
            g.lineTo(.24, -.35);
            g.stroke();
            for (let i = 0; i < 4; i++) {
              let y = .25 - i * .14,
                x = -y * .72;
              g.beginPath();
              g.moveTo(x - .21, y - .12);
              g.lineTo(x, y);
              g.lineTo(x + .17, y + .02);
              g.stroke();
            }
          }
          if (kind === 'olives') {
            g.strokeStyle = '#254c2c';
            g.lineWidth = .23;
            g.beginPath();
            g.ellipse(0, 0, .26, .32, -.35, 0, TAU);
            g.stroke();
            g.strokeStyle = '#587a34';
            g.lineWidth = .035;
            g.beginPath();
            g.ellipse(0, 0, .29, .34, -.35, 3.3, 5.8);
            g.stroke();
          }
          if (kind === 'tomato') {
            blob(g, 0, 0, .44, mix('#ff714e', '#ec593b', baked), seed);
            ellipse(g, 0, 0, .33, .32, '#ffa372');
            g.strokeStyle = '#e54d34';
            g.lineWidth = .035;
            for (let i = 0; i < 5; i++) {
              let a = i / 5 * TAU;
              g.beginPath();
              g.moveTo(0, 0);
              g.lineTo(Math.cos(a) * .35, Math.sin(a) * .35);
              g.stroke();
              ellipse(g, Math.cos(a + .5) * .22, Math.sin(a + .5) * .22, .025, .055, '#fff0b3', a);
            }
          }
          // Original V4 silhouettes, adapted to the approved V5 flat drawing style.
          if (kind === 'onion') {
            blob(g, 0, 0, .44, '#b65b83', seed, .92);
            ellipse(g, 0, 0, .37, .34, '#f6dfd3');
            g.strokeStyle = '#d78eaa';
            g.lineWidth = .025;
            for (const r of [.19, .28, .35]) {
              g.beginPath();
              g.ellipse(0, 0, r, r * .91, .12, 0, TAU);
              g.stroke();
            }
            ellipse(g, 0, 0, .13, .12, '#fff0d8');
          }
          if (kind === 'pepper') {
            // A lobed bell-pepper cross section, rather than a letter-like curved strip.
            const inner = () => {
              g.moveTo(-.07, -.27);
              g.bezierCurveTo(.04, -.36, .11, -.25, .14, -.17);
              g.bezierCurveTo(.30, -.24, .34, -.10, .23, .01);
              g.bezierCurveTo(.33, .15, .20, .32, .06, .22);
              g.bezierCurveTo(-.05, .33, -.26, .24, -.20, .09);
              g.bezierCurveTo(-.34, -.01, -.30, -.15, -.15, -.15);
              g.bezierCurveTo(-.18, -.25, -.14, -.29, -.07, -.27);
              g.closePath();
            };
            g.fillStyle = mix('#348e3c', '#507638', baked);
            g.beginPath();
            g.moveTo(-.11, -.40);
            g.bezierCurveTo(0, -.52, .17, -.44, .21, -.33);
            g.bezierCurveTo(.43, -.39, .54, -.15, .36, .02);
            g.bezierCurveTo(.49, .23, .26, .49, .08, .36);
            g.bezierCurveTo(-.09, .51, -.39, .35, -.32, .15);
            g.bezierCurveTo(-.51, .02, -.45, -.28, -.24, -.27);
            g.bezierCurveTo(-.26, -.36, -.19, -.42, -.11, -.40);
            g.closePath();
            inner();
            g.fill('evenodd');
            g.strokeStyle = mix('#b1d66f', '#a4be69', baked);
            g.lineWidth = .052;
            g.lineJoin = 'round';
            g.beginPath();
            inner();
            g.stroke();
            g.strokeStyle = '#74b84e';
            g.lineWidth = .024;
            g.lineCap = 'round';
            g.beginPath();
            g.moveTo(-.12, -.35);
            g.quadraticCurveTo(.02, -.43, .12, -.33);
            g.moveTo(-.34, -.12);
            g.quadraticCurveTo(-.4, 0, -.29, .1);
            g.moveTo(.31, .13);
            g.quadraticCurveTo(.3, .29, .16, .29);
            g.stroke();
          }
          if (kind === 'shrimp') {
            // A tapered curled body, broad edible segments and a distinct split tail.
            g.fillStyle = mix('#f6aa7f', '#ed966c', baked);
            g.strokeStyle = '#dc794f';
            g.lineWidth = .023;
            g.lineJoin = 'round';
            g.beginPath();
            g.moveTo(.16, -.25);
            g.bezierCurveTo(-.03, -.48, -.36, -.38, -.43, -.1);
            g.bezierCurveTo(-.52, .2, -.24, .47, .06, .4);
            g.bezierCurveTo(.25, .37, .34, .2, .24, .12);
            g.bezierCurveTo(.16, .04, .08, .19, -.04, .18);
            g.bezierCurveTo(-.23, .18, -.27, -.04, -.14, -.15);
            g.quadraticCurveTo(-.02, -.24, .1, -.15);
            g.closePath();
            g.fill();
            g.stroke();
            g.fillStyle = '#ffe1b9';
            g.beginPath();
            g.moveTo(-.37, -.04);
            g.quadraticCurveTo(-.33, -.13, -.21, -.12);
            g.lineTo(-.17, -.01);
            g.quadraticCurveTo(-.27, -.05, -.4, .06);
            g.closePath();
            g.fill();
            g.beginPath();
            g.moveTo(-.35, .15);
            g.quadraticCurveTo(-.26, .05, -.17, .07);
            g.lineTo(-.09, .17);
            g.quadraticCurveTo(-.17, .23, -.19, .33);
            g.quadraticCurveTo(-.3, .29, -.35, .15);
            g.fill();
            g.beginPath();
            g.moveTo(-.08, .35);
            g.quadraticCurveTo(-.08, .25, -.01, .2);
            g.quadraticCurveTo(.06, .2, .11, .16);
            g.quadraticCurveTo(.16, .26, .13, .34);
            g.quadraticCurveTo(.02, .4, -.08, .35);
            g.fill();
            g.strokeStyle = '#e88a60';
            g.lineWidth = .02;
            g.beginPath();
            g.moveTo(-.23, -.3);
            g.quadraticCurveTo(-.15, -.29, -.12, -.19);
            g.stroke();
            g.fillStyle = '#e77950';
            g.beginPath();
            g.moveTo(.09, -.23);
            g.quadraticCurveTo(.13, -.47, .33, -.43);
            g.quadraticCurveTo(.38, -.32, .25, -.24);
            g.quadraticCurveTo(.44, -.33, .47, -.15);
            g.quadraticCurveTo(.27, -.04, .09, -.23);
            g.fill();
            g.strokeStyle = '#ffbb83';
            g.lineWidth = .024;
            g.beginPath();
            g.moveTo(.16, -.23);
            g.lineTo(.27, -.35);
            g.moveTo(.21, -.19);
            g.lineTo(.38, -.18);
            g.stroke();
          }
          if (kind === 'pineapple') {
            // A juicy cut chunk: broad flesh face, golden depth and a few short fibres.
            g.fillStyle = mix('#edb93f', '#e5ad37', baked);
            g.beginPath();
            g.moveTo(-.37, -.19);
            g.lineTo(.09, -.36);
            g.quadraticCurveTo(.15, -.37, .2, -.3);
            g.lineTo(.42, -.03);
            g.lineTo(.27, .29);
            g.quadraticCurveTo(.23, .34, .16, .35);
            g.lineTo(-.24, .38);
            g.quadraticCurveTo(-.32, .38, -.35, .29);
            g.lineTo(-.43, .04);
            g.closePath();
            g.fill();
            g.fillStyle = '#ffdd70';
            g.beginPath();
            g.moveTo(-.37, -.19);
            g.lineTo(.09, -.36);
            g.quadraticCurveTo(.15, -.37, .2, -.3);
            g.lineTo(.42, -.03);
            g.lineTo(.07, .14);
            g.quadraticCurveTo(.01, .17, -.06, .15);
            g.lineTo(-.43, .04);
            g.closePath();
            g.fill();
            g.fillStyle = '#f8ce51';
            g.beginPath();
            g.moveTo(-.43, .04);
            g.lineTo(-.06, .15);
            g.quadraticCurveTo(.01, .17, .07, .14);
            g.lineTo(.02, .35);
            g.lineTo(-.24, .38);
            g.quadraticCurveTo(-.32, .38, -.35, .29);
            g.closePath();
            g.fill();
            g.strokeStyle = '#fff0a2';
            g.lineWidth = .035;
            g.lineCap = 'round';
            g.beginPath();
            g.moveTo(-.27, -.17);
            g.lineTo(-.04, -.25);
            g.moveTo(-.16, -.05);
            g.lineTo(.08, -.14);
            g.stroke();
            g.strokeStyle = '#ecc14b';
            g.lineWidth = .022;
            g.beginPath();
            g.moveTo(.03, .03);
            g.lineTo(.23, -.07);
            g.moveTo(.09, -.24);
            g.lineTo(.17, -.15);
            g.stroke();
            g.strokeStyle = '#e4b43c';
            g.beginPath();
            g.moveTo(-.27, .14);
            g.lineTo(-.24, .27);
            g.moveTo(-.13, .21);
            g.lineTo(-.12, .3);
            g.stroke();
          }
          if (kind === 'corn') {
            blob(g, 0, 0, .42, baked > .5 ? '#f6b921' : '#ffd546', seed, .83);
            ellipse(g, -.12, -.12, .15, .09, '#fff290', -.3);
          }
          g.restore();
        }
        thumbnail(canvas, kind) {
          let g = canvas.getContext('2d');
          g.clearRect(0, 0, 100, 100);
          g.save();
          g.translate(50, 50);
          if (kind === 'corn') {
            [[-19, -14], [17, -17], [-11, 18], [23, 19]].forEach(([x, y], i) => {
              g.save();
              g.translate(x, y);
              this.food(g, kind, 40, i);
              g.restore();
            });
          } else if (kind === 'cheese') {
            g.fillStyle = '#f2dca4';
            g.strokeStyle = '#d7c192';
            g.lineWidth = 1.5;
            g.beginPath();
            g.moveTo(-35, 24);
            g.lineTo(-27, -22);
            g.lineTo(32, 3);
            g.lineTo(32, 27);
            g.closePath();
            g.fill();
            g.stroke();
            g.fillStyle = '#f8e4b4';
            g.beginPath();
            g.moveTo(-27, -22);
            g.lineTo(37, -8);
            g.lineTo(32, 3);
            g.lineTo(-35, 24);
            g.fill();
            ellipse(g, -12, -7, 5, 4, '#d9cbaa');
            ellipse(g, 15, -4, 4, 3, '#d9cbaa');
            ellipse(g, 9, 14, 4, 5, '#d9cbaa');
          } else this.food(g, kind, 87);
          g.restore();
        }
        piece(g, p, cx, cy, r, t, still = false, ghost = false, baked = 0) {
          let u = still || this.reducedMotion ? 1 : clamp((t - p.born) / .27, 0, 1),
            fall = (1 - u) ** 2;
          g.save();
          g.translate(cx + p.x * r, cy + p.y * r - 15 * fall);
          g.rotate(p.angle);
          if (p.flip) g.scale(-1, 1);
          g.globalAlpha = ghost ? .65 : 1;
          let size = p.size * r * (p.kind === 'cheese' ? 1.7 : 1);
          this.food(g, p.kind, size, p.id, baked);
          g.restore();
        }
        pizza(g, art, cx, cy, r, time, opts = {}) {
          let baked = opts.baked || 0;
          g.save();
          ellipse(g, cx, cy + 8, r * .98, r * .99, '#0d4a2860');
          blob(g, cx, cy, r, mix('#ead5a0', '#bc702c', baked), 2);
          blob(g, cx, cy - 1, r * .93, mix('#f7e5b8', '#e7a33f', baked), 3);
          blob(g, cx, cy, r * .86, mix('#f9ebca', '#edc571', baked), 4);
          for (let i = 0; i < 32; i++) {
            let a = i / 32 * TAU,
              rr = r * (.90 + .022 * Math.sin(i * 4));
            ellipse(g, cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, r * (.009 + i % 3 * .006 + baked * .018), r * (.007 + baked * .012), mix('#e0c68c', '#733f20', baked), a);
          }
          g.save();
          g.beginPath();
          g.arc(cx, cy, r * .868, 0, TAU);
          g.clip();
          if (art.fullSauce) blob(g, cx, cy, r * .86, mix('#bd3e28', '#9d3020', baked), 5);else for (const p of art.sauce) blob(g, cx + p.x * r, cy + p.y * r, r * .37, mix('#bd3e28', '#9d3020', baked), 5);
          if (art.fullSauce || art.sauce.length) {
            g.save();
            g.globalCompositeOperation = 'source-atop';
            for (let i = 0; i < 30; i++) {
              let a = i * 2.4,
                rr = Math.sqrt((i + .5) / 30) * r * .78;
              if (!art.fullSauce && !art.sauce.some(p => Math.hypot(Math.cos(a) * rr / r - p.x, Math.sin(a) * rr / r - p.y) < .34)) continue;
              ellipse(g, cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, 1.1, 1.5, '#ae2b2038', a);
            }
            g.restore();
          }
          g.restore();
          // Cheese is one continuous layer while heating; equal fills merge without dark seams.
          const pieces = baked > 0 ? [...art.pieces.filter(p => p.kind === 'cheese'), ...art.pieces.filter(p => p.kind !== 'cheese')] : art.pieces;
          g.save();
          g.beginPath();
          g.arc(cx, cy, r * .868, 0, TAU);
          g.clip();
          for (const p of pieces) if (p.id !== opts.skipId) this.piece(g, p, cx, cy, r, time, opts.still, false, baked);
          g.restore();
          g.restore();
        }
        heatPulse(time, offset = 3) {
          return this.reducedMotion ? 0 : Math.sin(time * 7 + offset);
        }
        oven(g, time, door = 1) {
          g.save();
          g.translate(195, 297); /* Soft shadow and solid enamel dome */
          ellipse(g, 0, 91, 153, 12, '#104c2a');
          g.fillStyle = '#ec4c2d';
          g.beginPath();
          g.moveTo(-151, 85);
          g.lineTo(-151, -12);
          g.bezierCurveTo(-151, -170, 151, -170, 151, -12);
          g.lineTo(151, 85);
          g.closePath();
          g.fill();
          g.strokeStyle = '#ff9660';
          g.lineWidth = 4;
          g.beginPath();
          g.moveTo(-132, -8);
          g.bezierCurveTo(-126, -137, 126, -137, 132, -8);
          g.stroke();
          g.fillStyle = '#ffd36a';
          g.fillRect(-155, 73, 310, 16);
          g.fillStyle = '#562f25';
          g.beginPath();
          g.moveTo(-109, 72);
          g.lineTo(-109, -9);
          g.bezierCurveTo(-109, -112, 109, -112, 109, -9);
          g.lineTo(109, 72);
          g.fill();
          g.fillStyle = '#341e19';
          g.fillRect(-99, 45, 198, 26);
          for (let i = 0; i < 7; i++) {
            let x = -86 + i * 28,
              h = 54 + this.heatPulse(time, i) * 9;
            g.fillStyle = i % 2 ? '#ff9b36' : '#f2662a';
            g.beginPath();
            g.moveTo(x - 11, 45);
            g.quadraticCurveTo(x - 14, 20, x, 45 - h);
            g.quadraticCurveTo(x + 14, 23, x + 11, 45);
            g.fill();
          }
          if (door < 1) {
            g.fillStyle = '#a83222';
            g.fillRect(-111, 73 - 147 * (1 - door), 222, 147 * (1 - door));
            g.strokeStyle = '#ffbc6a';
            g.lineWidth = 6;
            g.beginPath();
            g.moveTo(-46, 77 - 147 * (1 - door));
            g.lineTo(46, 77 - 147 * (1 - door));
            g.stroke();
          }
          g.restore();
        }
        steamSides(g, cx, cy, r, time, flat = 1, alpha = 1) {
          // The same four side wisps follow the pizza throughout exit and result.
          // A slightly longer rise and 18px vertical travel stay below the score.
          const scale = r / 144,
            origins = [[-133, -38], [-112, -52], [112, -52], [133, -38]];
          g.save();
          g.globalAlpha *= alpha;
          g.strokeStyle = '#fff4cd9a';
          g.lineWidth = 2.3 * scale;
          g.lineCap = 'round';
          for (let i = 0; i < origins.length; i++) {
            const [dx, dy] = origins[i],
              wave = this.reducedMotion ? 0 : Math.sin(time * 2 + i) * 9;
            const x = cx + dx * scale,
              y = cy + dy * scale * flat - (wave + 24) * scale;
            g.beginPath();
            g.moveTo(x, y);
            g.bezierCurveTo(x - 13 * scale, y - 17 * scale, x + 13 * scale, y - 31 * scale, x, y - 48 * scale);
            g.stroke();
          }
          g.restore();
        }
      }
      root.PizzaDIYArt = Art;
    })(globalThis);
  })();

  // idle-demo.js
  (function install_idle_demo_js() {
    /* R12: loose handfuls once, then keep the finished pizza gently bubbling and steaming. */
    (function (root) {
      'use strict';

      const TAU = Math.PI * 2,
        clamp = n => Math.max(0, Math.min(1, n));
      const smooth = n => {
        n = clamp(n);
        return n * n * (3 - 2 * n);
      };
      const piece = (kind, x, y, size, angle = 0, id = 1) => ({
        kind,
        x,
        y,
        size,
        angle,
        id,
        born: -10,
        flip: false
      });
      class IdleDemo {
        constructor() {
          this.reset();
        }
        reset(reduced = false) {
          this.reduced = reduced;
          this.time = 0;
          this.cycles = 0;
          this.firstFrame = true;
          // Overlapping ivory pools, with a thin tomato-red border and open red pockets.
          const cheese = [piece('cheese', -.04, .015, .21, .2)];
          for (const [count, r, size, offset] of [[7, .24, .18, .23], [13, .47, .18, .1], [17, .66, .155, .18]]) {
            for (let i = 0; i < count; i++) {
              const a = i / count * TAU + offset;
              cheese.push(piece('cheese', Math.cos(a) * r, Math.sin(a) * r, size + (i % 3 - 1) * .008, a * .7, cheese.length + 1));
            }
          }
          const fixed = [];
          let id = 100;
          const add = (kind, size, rows) => rows.forEach(([x, y, a = 0]) => fixed.push(piece(kind, x, y, size, a, id++)));
          // Red accents form an off-centre diagonal; leaves and mushrooms fill the gaps.
          add('pepperoni', .34, [[-.37, -.35, -.2], [.28, -.43, .3], [.44, .20, -.3], [-.22, .43, .15], [-.47, .10, .5]]);
          add('tomato', .36, [[.02, -.06, .12], [-.04, -.65, .35], [.64, -.09, -.5], [.22, .63, .2], [-.59, .41, -.4]]);
          add('mushroom', .30, [[-.60, -.17, -.4], [.12, .30, .35], [.51, -.45, -.1], [-.08, .67, .35]]);
          add('basil', .30, [[-.12, -.40, .6], [.51, .43, -.4], [-.43, .58, .1], [-.56, -.45, -.6]]);
          add('olives', .14, [[-.30, -.66, .3], [.08, -.50, -.4], [.62, .39, .7], [-.48, -.05, -.3], [-.36, .33, .2], [.05, .55, -.2]]);
          add('corn', .072, [[-.65, .12, .2], [-.59, .17, -.3], [-.64, .22, .4], [.33, .02, .5], [.38, -.03, -.2], [.41, .04, .6], [-.11, .25, .3], [-.05, .29, -.5], [-.07, .18, .4]]);
          // Scatter small, uneven handfuls across the whole pizza, never around the layout rings.
          // A private seeded shuffle makes the motion reproducible without touching player randomness.
          let seed = 24012;
          const random = () => {
            seed = Math.imul(seed, 1664525) + 1013904223 >>> 0;
            return seed / 4294967296;
          };
          const order = cheese.map((_, i) => i),
            arrivals = [];
          for (let i = order.length - 1; i > 0; i--) {
            const j = Math.floor(random() * (i + 1));
            [order[i], order[j]] = [order[j], order[i]];
          }
          let cursor = 0;
          for (const [at, count] of [[0, 5], [.18, 6], [.43, 4], [.72, 6], [1.02, 5], [1.31, 7], [1.57, 5]]) {
            for (let i = 0; i < count; i++) {
              const index = order[cursor++];
              arrivals[index] = {
                at: cursor === 1 ? 0 : at + random() * .16,
                fall: .35 + random() * .20,
                drift: (random() - .5) * 46,
                lift: 28 + random() * 24,
                spin: (random() - .5) * 1.2
              };
            }
          }
          this.base = {
            sauce: [],
            fullSauce: true,
            pieces: []
          };
          this.cheese = cheese.map((p, i) => ({
            ...p,
            ...arrivals[i]
          }));
          this.fixed = fixed.map((p, i) => ({
            ...p,
            at: 1.35 + i * 13 % fixed.length * .062
          }));
          // Keep the approved finished layout; each ingredient now arrives during the opening pass.
          this.garnish = [piece('basil', .30, -.15, .34, -.4, 200), piece('basil', -.26, .01, .29, .7, 201), piece('olives', -.11, -.22, .14, .3, 202), piece('olives', .34, .48, .15, -.1, 203), piece('olives', -.68, -.35, .14, .6, 204), piece('olives', .23, -.69, .14, -.4, 205), piece('corn', -.34, -.51, .075, .4, 206), piece('corn', -.29, -.56, .078, -.3, 207), piece('corn', .57, .04, .072, .8, 208), piece('corn', .58, .10, .076, -.1, 209), piece('corn', -.12, .48, .077, .4, 210), piece('corn', -.18, .51, .073, -.2, 211)].map((p, i) => ({
            ...p,
            at: 3.45 + i * .075
          }));
          this.herbs = Array.from({
            length: 30
          }, (_, i) => {
            const a = i * 2.39996,
              r = .17 + Math.sqrt(i / 30) * .57;
            return {
              x: Math.cos(a) * r,
              y: Math.sin(a) * r,
              angle: a,
              size: i % 3 === 0 ? 1.9 : 1.2,
              at: 3.9 + i * .02
            };
          });
          // Kept for read-only QA compatibility; this is entirely separate from the player's Pizza.
          this.pizza = {
            art: {
              ...this.base,
              pieces: [...cheese, ...fixed, ...this.garnish]
            }
          };
        }
        tick(dt) {
          // A fresh document starts at frame zero; the completed pizza never fades or reassembles.
          if (this.firstFrame) {
            this.firstFrame = false;
            return [];
          }
          this.time += Math.min(.05, Math.max(0, Number.isFinite(dt) ? dt : 0));
          return [];
        }
        get opacity() {
          return 1;
        }
        get step() {
          return this.time < 4.8 ? 'sprinkle' : this.time < 5.3 ? 'finished' : 'bubble';
        }
        get visibleCount() {
          return [...this.cheese, ...this.fixed, ...this.garnish].filter(p => this.time > p.at).length;
        }
        render(g, art, cx, cy, r) {
          const t = this.time,
            fade = this.opacity;
          art.pizza(g, this.base, cx, cy, r, t, {
            still: true,
            baked: .72
          });
          const draw = (p, cheese = false) => {
            const u = clamp((t - p.at) / (cheese ? p.fall : .52));
            if (u <= 0 || fade <= 0) return;
            const lift = this.reduced ? 0 : (1 - u) ** 2 * Math.min(cheese ? p.lift : 46, Math.max(18, cy + p.y * r - 176));
            const drift = this.reduced || !cheese ? 0 : p.drift * (1 - u);
            const settle = this.reduced ? 1 : 1 + .045 * Math.sin(u * Math.PI * 2) * (1 - u);
            const melt = cheese ? .72 * smooth((t - p.at - .30) / .85) : p.kind === 'pepperoni' ? .12 : 0;
            g.save();
            g.globalAlpha = fade * smooth(u / .16);
            g.translate(cx + p.x * r + drift, cy + p.y * r - lift);
            g.rotate(p.angle + (this.reduced ? 0 : (1 - u) * (cheese ? p.spin : .22)));
            art.food(g, p.kind, p.size * r * (cheese ? 1.7 : 1) * settle, p.id, melt);
            g.restore();
          };
          g.save();
          g.beginPath();
          g.arc(cx, cy, r * .868, 0, TAU);
          g.clip();
          this.cheese.forEach(p => draw(p, true));
          // Cream-coloured bubbles sit on the cheese, below toppings, and start only after assembly.
          if (t >= 5.3 && !this.reduced) {
            const spots = [[-.17, -.63], [.09, -.28], [-.30, .18], [.30, .30], [-.31, -.14], [.0, .44], [.45, -.20], [.02, .12], [-.46, .28]];
            for (let i = 0; i < spots.length; i++) {
              const elapsed = t - 5.3 - i * .21;
              if (elapsed < 0) continue;
              const u = elapsed % 2.6 / 2.6;
              if (u > .64) continue;
              const [x, y] = spots[i],
                pop = clamp((u - .48) / .16),
                radius = (2 + 4.3 * smooth(u / .48)) * (1 + pop * .2);
              g.save();
              g.globalAlpha = fade * (1 - pop) * .66;
              g.translate(cx + x * r, cy + y * r);
              g.fillStyle = '#fff0b7';
              g.strokeStyle = '#e0c275';
              g.lineWidth = .85;
              g.beginPath();
              g.ellipse(0, 0, radius, radius * .78, 0, 0, TAU);
              if (!pop) g.fill();
              g.stroke();
              if (!pop) {
                g.strokeStyle = '#fff8d8';
                g.beginPath();
                g.arc(-radius * .12, -radius * .1, radius * .52, 3.5, 5.2);
                g.stroke();
              }
              g.restore();
            }
          }
          this.fixed.forEach(p => draw(p));
          this.garnish.forEach(p => draw(p));
          for (let i = 0; i < this.herbs.length; i++) {
            const h = this.herbs[i],
              u = clamp((t - h.at) / .35);
            if (u <= 0) continue;
            g.save();
            g.globalAlpha = fade * smooth(u / .18);
            g.translate(cx + h.x * r, cy + h.y * r - (this.reduced ? 0 : (1 - u) ** 2 * 24));
            g.rotate(h.angle);
            g.fillStyle = i % 5 === 0 ? '#bc5233' : '#42763a';
            g.beginPath();
            g.ellipse(0, 0, h.size * .48, h.size, 0, 0, TAU);
            g.fill();
            g.restore();
          }
          g.restore();
          // Approved lateral wisps join the completed pizza, away from the title.
          const heat = smooth((t - 4.8) / .65) * fade;
          for (let i = 0; i < 2; i++) {
            const u = this.reduced ? .45 : (((t - 4.8) / 3.2 + i * .5) % 1 + 1) % 1,
              alpha = (this.reduced ? .2 : Math.sin(Math.PI * u) * .32) * heat;
            const x = cx + (i ? 1 : -1) * r * .83,
              y = cy - r * .32 - u * 35;
            g.save();
            g.globalAlpha = alpha;
            g.strokeStyle = '#fff4cd';
            g.lineWidth = 2;
            g.lineCap = 'round';
            g.beginPath();
            g.moveTo(x, y);
            g.bezierCurveTo(x - 10, y - 13, x + 10, y - 27, x, y - 41);
            g.stroke();
            g.restore();
          }
        }
      }
      root.PizzaDIYIdleDemo = IdleDemo;
    })(globalThis);
  })();

  // controls.js
  (function install_controls_js() {
    /* Visual press feedback, not hardware pressure sensing. */
    (() => {
      'use strict';

      const buttons = [...document.querySelectorAll('button')],
        clear = () => buttons.forEach(b => delete b.dataset.pressed);
      for (const b of buttons) {
        b.addEventListener('pointerdown', e => {
          if (!b.disabled && e.isPrimary !== false && e.button === 0) b.dataset.pressed = 'true';
        });
        for (const event of ['pointerup', 'pointercancel', 'lostpointercapture', 'pointerleave', 'blur']) b.addEventListener(event, () => delete b.dataset.pressed);
        b.addEventListener('keydown', e => {
          if (!b.disabled && [' ', 'Enter'].includes(e.key)) b.dataset.pressed = 'true';
        });
        b.addEventListener('keyup', () => delete b.dataset.pressed);
      }
      for (const event of ['pointerup', 'pointercancel', 'blur', 'pagehide']) window.addEventListener(event, clear, true);
      document.addEventListener('visibilitychange', clear);
    })();
  })();

  // scoring.js
  (function install_scoring_js() {
    /* Scores the finished arrangement, never elapsed time, click count or random luck. */
    (function (root) {
      'use strict';

      const clamp = n => Math.max(0, Math.min(1, n)),
        TAU = Math.PI * 2,
        R = .85;
      function evaluate(art) {
        const pieces = art.pieces || [],
          sauce = art.sauce || [];
        if (!pieces.length && !sauce.length && !art.fullSauce) return {
          score: 0,
          sauceCoverage: 0,
          foodCoverage: 0,
          cheeseCoverage: 0,
          distribution: 0,
          crowding: 0
        };
        // Sample the final food footprint on the edible disc; coincident pieces do not
        // create extra coverage. Cheese uses the same cooked ellipse proportions as art.js.
        const foods = pieces.map(p => ({
          x: p.x,
          y: p.y,
          kind: p.kind,
          c: Math.cos(p.angle),
          s: Math.sin(p.angle),
          rx: p.size * (p.kind === 'cheese' ? 1.7 * .64 : .46),
          ry: p.size * (p.kind === 'cheese' ? 1.7 * .47 : .46)
        }));
        let total = 0,
          sauced = 0,
          covered = 0,
          cheesy = 0,
          hotspots = 0;
        const sectors = new Set(),
          types = new Set(pieces.map(p => p.kind));
        for (let y = -R; y <= R; y += .045) for (let x = -R; x <= R; x += .045) {
          if (x * x + y * y > R * R) continue;
          total++;
          if (art.fullSauce || sauce.some(p => (x - p.x) ** 2 + (y - p.y) ** 2 < .37 ** 2)) sauced++;
          let count = 0,
            cheese = false;
          for (const p of foods) {
            const dx = x - p.x,
              dy = y - p.y,
              a = (dx * p.c + dy * p.s) / p.rx,
              b = (-dx * p.s + dy * p.c) / p.ry;
            if (a * a + b * b <= 1) {
              count++;
              if (p.kind === 'cheese') cheese = true;
            }
          }
          if (count) {
            covered++;
            if (Math.hypot(x, y) > .28) sectors.add(Math.floor((Math.atan2(y, x) + Math.PI) / TAU * 8) % 8);
          }
          if (cheese) cheesy++;
          if (count > 6) hotspots++;
        }
        const sauceCoverage = sauced / total,
          foodCoverage = covered / total,
          cheeseCoverage = cheesy / total;
        const developed = clamp(foodCoverage / .25),
          distribution = sectors.size / 8;
        const density = foods.reduce((n, p) => n + Math.PI * p.rx * p.ry, 0) / (Math.PI * R * R);
        const crowding = clamp((density - 2.5) / 3.5),
          hotspotPenalty = 20 * clamp(hotspots / total / .45);
        const foundation = 14 * sauceCoverage + 12 * clamp(cheeseCoverage / .45);
        const coverage = 30 * clamp(foodCoverage / .5);
        const layout = 24 * distribution * developed;
        const pairing = 10 * clamp(types.size / 3) * developed;
        const finish = 10 * developed * (1 - crowding);
        const score = Math.round(Math.max(0, Math.min(100, foundation + coverage + layout + pairing + finish - 45 * crowding - hotspotPenalty)));
        return {
          score,
          sauceCoverage,
          foodCoverage,
          cheeseCoverage,
          distribution,
          crowding,
          foundation,
          coverage,
          layout,
          pairing,
          finish,
          hotspotPenalty
        };
      }
      root.PizzaDIYScore = Object.freeze({
        evaluate
      });
    })(globalThis);
  })();

  // haptics.js
  (function install_haptics_js() {
    /* Optional, short hardware vibration; independent of sound. No permission prompts. */
    (function (root) {
      'use strict';

      const lengths = {
        select: 10,
        sauce: 8,
        cheese: 8,
        corn: 8,
        mushroom: 12,
        pepperoni: 12,
        basil: 12,
        olives: 12,
        tomato: 12,
        onion: 12,
        pepper: 12,
        shrimp: 12,
        pineapple: 12,
        undo: 10,
        clear: 10,
        bake: 18,
        done: 20,
        restart: 10
      };
      const continuous = new Set(['sauce', 'cheese', 'corn']);
      class Haptics {
        constructor({
          navigator = root.navigator,
          document = root.document,
          now = () => root.performance.now(),
          allowed = () => true
        } = {}) {
          this.nav = navigator;
          this.doc = document;
          this.now = now;
          this.allowed = allowed;
          this.available = typeof navigator?.vibrate === 'function';
          this.blocked = false;
          this.last = -Infinity;
          this.texture = -Infinity;
          this.canCancel = false;
          this.requests = 0;
          this.accepted = 0;
          this.cancels = 0;
          this.counts = {};
          this.reason = this.available ? 'idle' : 'unsupported';
        }
        pulse(kind) {
          const ms = lengths[kind];
          if (!ms) return false;
          if (!this.available || this.blocked) return false;
          if (!this.allowed() || this.doc?.hidden || this.doc?.hasFocus?.() === false) {
            this.reason = 'inactive';
            return false;
          }
          if (this.nav.userActivation && this.nav.userActivation.hasBeenActive !== true) {
            this.reason = 'needs-user-activation';
            return false;
          }
          const t = this.now(),
            texture = continuous.has(kind);
          if (t - this.last < 80 || texture && t - this.texture < 400) {
            this.reason = 'throttled';
            return false;
          }
          this.last = t;
          if (texture) this.texture = t;
          this.requests++;
          this.counts[kind] = (this.counts[kind] || 0) + 1;
          try {
            // A true return only means the browser accepted the request, not physical vibration.
            const ok = this.nav.vibrate(ms) === true;
            this.reason = ok ? 'accepted' : 'declined';
            if (ok) {
              this.accepted++;
              this.canCancel = true;
            } else this.blocked = true;
            return ok;
          } catch (_) {
            this.blocked = true;
            this.reason = 'unavailable';
            return false;
          }
        }
        stop() {
          if (!this.canCancel) return;
          this.canCancel = false;
          try {
            this.nav.vibrate(0);
            this.cancels++;
          } catch (_) {}
        }
        status() {
          return {
            apiAvailable: this.available,
            blocked: this.blocked,
            reason: this.reason,
            requests: this.requests,
            acceptedRequests: this.accepted,
            cancelRequests: this.cancels,
            counts: {
              ...this.counts
            }
          };
        }
      }
      root.PizzaDIYHaptics = Haptics;
    })(globalThis);
  })();

  // palette.js
  (function install_palette_js() {
    /* Lock each pointer to a tap, a horizontal scroll, or an upward food drag. */
    (function (root) {
      'use strict';

      class Palette {
        static direction(dx, dy) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) <= 10) return 'pending';
          if (Math.abs(dx) > Math.abs(dy)) return 'scroll';
          if (-dy > Math.abs(dx) * 1.2) return 'drag';
          if (dy > Math.abs(dx) * 1.2) return 'cancel';
          return 'pending';
        }
        constructor(tray, {
          canEdit,
          select,
          drag
        }) {
          this.tray = tray;
          this.pointer = null;
          this.suppressClick = false;
          for (const button of tray.querySelectorAll('.ingredient')) {
            button.addEventListener('click', e => {
              if (this.suppressClick && e.detail !== 0) {
                e.preventDefault();
                return;
              }
              select(button.dataset.tool);
            });
            button.addEventListener('pointerdown', e => {
              if (!canEdit() || this.pointer || e.isPrimary === false || e.button !== 0) return;
              this.suppressClick = false;
              this.pointer = {
                id: e.pointerId,
                x: e.clientX,
                y: e.clientY,
                left: tray.scrollLeft,
                mode: 'pending',
                button
              };
              button.setPointerCapture(e.pointerId);
            });
            button.addEventListener('pointermove', e => {
              const p = this.pointer;
              if (!p || p.id !== e.pointerId) return;
              const dx = e.clientX - p.x,
                dy = e.clientY - p.y;
              if (p.mode === 'pending') p.mode = Palette.direction(dx, dy);
              if (p.mode === 'pending') return;
              this.suppressClick = true;
              button.dataset.pressed = 'false';
              if (p.mode === 'scroll') {
                tray.dataset.scrolling = 'true';
                // Touch keeps browser inertia. Mouse/pen also support dragging the rail.
                if (e.pointerType !== 'touch') {
                  e.preventDefault();
                  tray.scrollLeft = p.left - dx;
                }
              } else if (p.mode === 'drag') {
                e.preventDefault();
                this.pointer = null;
                drag(e, button);
              }
            });
            button.addEventListener('pointerup', e => {
              const p = this.pointer;
              if (!p || p.id !== e.pointerId) return;
              if (Palette.direction(e.clientX - p.x, e.clientY - p.y) !== 'pending') this.suppressClick = true;
              this.pointer = null;
              delete tray.dataset.scrolling;
            });
            for (const type of ['pointercancel', 'lostpointercapture']) button.addEventListener(type, e => {
              if (this.pointer?.id === e.pointerId) {
                this.suppressClick = true;
                this.pointer = null;
                delete tray.dataset.scrolling;
              }
            });
          }
        }
        reset() {
          const p = this.pointer;
          this.pointer = null;
          this.suppressClick = true;
          delete this.tray.dataset.scrolling;
          if (p?.button.hasPointerCapture?.(p.id)) p.button.releasePointerCapture(p.id);
        }
      }
      root.PizzaDIYPalette = Palette;
    })(globalThis);
  })();

  // game.js
  (function install_game_js() {
    (function () {
      'use strict';

      const $ = s => document.querySelector(s),
        stage = $('#stage'),
        canvas = $('#pizza'),
        ctx = canvas.getContext('2d'),
        bakeTitle = $('#bake-title'),
        bakeLetters = Array.from(bakeTitle.children);
      const {
        Pizza,
        TOOLS,
        SCATTER,
        inside,
        sizes
      } = window.PizzaDIYModel;
      let pizza = new Pizza();
      const art = new window.PizzaDIYArt(),
        demo = new window.PizzaDIYIdleDemo(),
        feedback = new window.PizzaDIYFeedback(),
        motion = matchMedia('(prefers-reduced-motion: reduce)');
      const haptics = new window.PizzaDIYHaptics({
        allowed: () => active && phase !== 'standby'
      });
      const BOARD = {
        x: 195,
        y: 300,
        r: 164
      };
      // Keep the approved entrance and reveal pace; use a two-second oven hold for a five-second total.
      const BAKE_TIMING = Object.freeze({
        enter: 1.3,
        hold: 2,
        exit: 1.7
      });
      const EXIT_START = BAKE_TIMING.enter + BAKE_TIMING.hold,
        DURATION = EXIT_START + BAKE_TIMING.exit;
      const names = {
        sauce: 'Tomato Sauce',
        cheese: 'Mozzarella',
        mushroom: 'Mushroom',
        pepperoni: 'Pepperoni',
        basil: 'Basil',
        olives: 'Olives',
        tomato: 'Tomato',
        onion: 'Onion',
        pepper: 'Pepper',
        shrimp: 'Shrimp',
        pineapple: 'Pineapple',
        corn: 'Sweet Corn'
      };
      let paletteExplored = false;
      let guideDismissed = false;
      function markAction() {
        guideDismissed = true;
        $('#tool-hint').hidden = true;
      }
      let phase = 'standby',
        selected = 'sauce',
        active = true,
        time = 0,
        last = 0,
        gesture = null,
        nextSprinkle = 0,
        keyPoint = {
          x: 0,
          y: 0
        },
        keyboard = false,
        host = null,
        bakeTime = 0,
        bakeCount = 0,
        completionCount = 0,
        nextSizzle = 0,
        hasStarted = false,
        toastTimer = 0;
      try {
        const q = new URLSearchParams(location.search),
          ref = new URL(document.referrer);
        if (parent !== window && /^https?:$/.test(location.protocol) && q.getAll('phost').length === 1 && q.get('phost') === '1' && q.getAll('psession').length === 1 && /^[a-f0-9]{32}$/.test(q.get('psession') || '') && ref.origin === location.origin) {
          host = {
            origin: ref.origin,
            session: q.get('psession')
          };
        }
      } catch (_) {}
      function send(type, detail = {}) {
        if (host) parent.postMessage({
          channel: 'playable-host',
          version: 1,
          type,
          session: host.session,
          ...detail
        }, host.origin);
      }
      function notify(text) {
        clearTimeout(toastTimer);
        $('#toast').textContent = text;
        $('#toast').hidden = false;
        toastTimer = setTimeout(() => $('#toast').hidden = true, 1800);
      }
      function isBaking() {
        return ['entering', 'baking', 'exiting'].includes(phase);
      }
      function canEdit() {
        return active && phase === 'editing' && !document.hidden;
      }
      function status() {
        stage.dataset.phase = phase;
        stage.dataset.active = String(active);
        stage.dataset.selected = selected;
        stage.dataset.pieces = String(pizza.art.pieces.length);
        stage.dataset.sauceStamps = String(pizza.art.sauce.length);
        stage.dataset.fullSauce = String(pizza.art.fullSauce);
        stage.dataset.undoCount = String(pizza.history.length);
        stage.dataset.gesture = gesture ? gesture.kind : 'none';
        stage.dataset.bakeTime = bakeTime.toFixed(3);
        stage.dataset.bakeCount = String(bakeCount);
        stage.dataset.completionCount = String(completionCount);
        stage.dataset.audio = JSON.stringify(feedback.status());
        stage.dataset.haptics = JSON.stringify(haptics.status());
        $('#undo').disabled = !pizza.history.length || !canEdit();
        $('#clear').disabled = !pizza.hasContent || !canEdit();
        $('#bake').disabled = !pizza.hasContent || !canEdit();
        $('#baking').hidden = !isBaking();
        $('#result').hidden = phase !== 'finished';
        $('#paused').hidden = active || !!host;
        for (const b of document.querySelectorAll('.ingredient')) b.setAttribute('aria-pressed', String(b.dataset.tool === selected));
        $('#ingredient-name').textContent = names[selected];
        $('#tool-hint').hidden = guideDismissed;
        $('#swipe-hint').hidden = paletteExplored || guideDismissed;
        $('#tool-hint').textContent = 'Tap / Hold & Drag';
        stage.dataset.guideDismissed = String(guideDismissed);
        $('#summary').textContent = `${{
          standby: 'Ready',
          editing: 'Adding toppings',
          entering: 'Going into the oven',
          baking: 'Baking',
          exiting: 'Coming out of the oven',
          finished: 'Pizza ready'
        }[phase]}. ${pizza.hasContent ? 'Your pizza has toppings.' : 'Empty dough.'} ${pizza.art.pieces.length} pieces.`;
      }
      function effect(kind) {
        feedback.play(kind);
        if (kind !== 'select') haptics.pulse(kind);
      }
      function checkpoint() {
        pizza.commit();
        status();
      }
      function point(e) {
        const r = canvas.getBoundingClientRect();
        return {
          x: ((e.clientX - r.left) * 390 / r.width - BOARD.x) / BOARD.r,
          y: ((e.clientY - r.top) * 598 / r.height - BOARD.y) / BOARD.r
        };
      }
      function applyContinuous(g) {
        if (!g || !inside(g.point) || !canEdit()) {
          if (g) g.lastPoint = null;
          return;
        }
        if (g.kind === 'sauce') {
          const distance = g.lastPoint ? Math.hypot(g.point.x - g.lastPoint.x, g.point.y - g.lastPoint.y) : .035;
          const changed = pizza.sauceBetween(g.lastPoint, g.point);
          if (changed || distance > .008) {
            markAction('sauce');
            feedback.sauceStroke(Math.min(1, distance / .10));
            haptics.pulse('sauce');
          }
          g.lastPoint = {
            ...g.point
          };
        } else if (SCATTER.includes(g.kind) && time >= nextSprinkle) {
          if (pizza.sprinkle(g.point, time, g.kind === 'cheese' ? 2 : 3, g.kind).length) {
            markAction(g.kind);
            effect(g.kind);
          }
          nextSprinkle = time + (g.kind === 'corn' ? .13 : .12);
        }
      }
      function select(kind) {
        if (!TOOLS.includes(kind) || !canEdit()) return;
        selected = kind;
        haptics.pulse('select');
        feedback.unlock().then(() => {
          if (canEdit()) effect('select');
        });
        status();
      }
      function start(e) {
        if (!canEdit() || gesture || e.isPrimary === false || e.button !== undefined && e.button !== 0) return;
        e.preventDefault();
        feedback.unlock();
        keyboard = false;
        const p = point(e);
        if (!inside(p)) return;
        markAction(selected);
        const hit = sizes[selected] ? pizza.hit(p, selected) : null;
        pizza.begin();
        nextSprinkle = 0;
        gesture = {
          id: e.pointerId,
          target: canvas,
          kind: selected,
          point: p,
          lastPoint: null,
          movingId: hit?.id,
          offset: hit ? {
            x: hit.x - p.x,
            y: hit.y - p.y
          } : {
            x: 0,
            y: 0
          }
        };
        canvas.setPointerCapture(e.pointerId);
        if (!hit) applyContinuous(gesture);
        status();
      }
      function move(e) {
        if (!gesture || gesture.id !== e.pointerId) return;
        e.preventDefault();
        gesture.point = point(e);
        if (!gesture.movingId) applyContinuous(gesture);
        if (!inside(gesture.point)) {
          gesture.lastPoint = null;
          feedback.stop();
          haptics.stop();
        }
      }
      function end(cancelled = false) {
        if (!gesture) return;
        const g = gesture;
        gesture = null;
        haptics.stop();
        feedback.stopStroke();
        if (cancelled) {
          pizza.rollback();
          feedback.stop();
          haptics.stop();
        } else {
          if (g.movingId) {
            if (!pizza.move(g.movingId, {
              x: g.point.x + g.offset.x,
              y: g.point.y + g.offset.y
            })) pizza.rollback();else {
              markAction(g.kind);
              effect(g.kind);
            }
          } else if (sizes[g.kind] && canEdit()) {
            if (pizza.place(g.kind, g.point, time)) {
              markAction(g.kind);
              effect(g.kind);
            }
          }
          checkpoint();
        }
        if (g.target?.hasPointerCapture?.(g.id)) try {
          g.target.releasePointerCapture(g.id);
        } catch (_) {}
        status();
      }
      canvas.addEventListener('pointerdown', start);
      canvas.addEventListener('pointermove', move);
      canvas.addEventListener('pointerup', e => {
        if (gesture?.id === e.pointerId) {
          gesture.point = point(e);
          end();
        }
      });
      canvas.addEventListener('pointercancel', e => {
        if (gesture?.id === e.pointerId) end(true);
      });
      canvas.addEventListener('lostpointercapture', e => {
        if (gesture?.id === e.pointerId) end(true);
      });
      $('#toppings').addEventListener('scroll', () => {
        if ($('#toppings').scrollLeft > 1) {
          paletteExplored = true;
          $('#swipe-hint').hidden = true;
        }
      });
      // Native touch scrolling and upward food dragging share a locked gesture decision.
      const palette = new window.PizzaDIYPalette($('#toppings'), {
        canEdit: () => canEdit() && !gesture,
        select,
        drag: (e, b) => {
          select(b.dataset.tool);
          pizza.begin();
          nextSprinkle = 0;
          gesture = {
            id: e.pointerId,
            target: b,
            kind: selected,
            point: point(e),
            lastPoint: null,
            fromPalette: true,
            offset: {
              x: 0,
              y: 0
            }
          };
          markAction(selected);
          applyContinuous(gesture);
          status();
        }
      });
      stage.addEventListener('pointermove', e => {
        if (gesture?.target !== canvas) move(e);
      });
      stage.addEventListener('pointerup', e => {
        if (gesture?.target !== canvas && gesture?.id === e.pointerId) {
          gesture.point = point(e);
          end();
        }
      });
      stage.addEventListener('pointercancel', e => {
        if (gesture?.id === e.pointerId) end(true);
      });
      stage.addEventListener('lostpointercapture', e => {
        if (gesture?.id === e.pointerId) end(true);
      });
      canvas.addEventListener('keydown', e => {
        if (!canEdit()) return;
        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
          e.preventDefault();
          keyboard = true;
          const n = e.shiftKey ? .12 : .055,
            p = {
              ...keyPoint
            };
          p.x += e.key === 'ArrowRight' ? n : e.key === 'ArrowLeft' ? -n : 0;
          p.y += e.key === 'ArrowDown' ? n : e.key === 'ArrowUp' ? -n : 0;
          if (inside(p, .16)) keyPoint = p;
          if (gesture?.id === 'keyboard') {
            gesture.point = {
              ...keyPoint
            };
            applyContinuous(gesture);
          }
        } else if ([' ', 'Enter'].includes(e.key)) {
          e.preventDefault();
          if (e.repeat || gesture) return;
          feedback.unlock();
          keyboard = true;
          markAction(selected);
          pizza.begin();
          nextSprinkle = 0;
          gesture = {
            id: 'keyboard',
            kind: selected,
            point: {
              ...keyPoint
            },
            lastPoint: null
          };
          applyContinuous(gesture);
          status();
        } else if (e.key === 'Escape') {
          end(true);
          keyboard = false;
        }
      });
      canvas.addEventListener('keyup', e => {
        if ([' ', 'Enter'].includes(e.key) && gesture?.id === 'keyboard') {
          e.preventDefault();
          end();
        }
      });
      canvas.addEventListener('blur', () => {
        if (gesture?.id === 'keyboard') end(true);
        keyboard = false;
      });
      function undo() {
        if (!canEdit()) return;
        end(true);
        feedback.stop();
        haptics.stop();
        if (pizza.undo()) effect('undo');
        status();
      }
      window.addEventListener('keydown', e => {
        if (canEdit() && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
          e.preventDefault();
          undo();
        }
      });
      $('#undo').addEventListener('click', undo);
      $('#clear').addEventListener('click', () => {
        if (!canEdit()) return;
        end(true);
        feedback.stop();
        haptics.stop();
        if (pizza.clear()) effect('clear');
        status();
      });
      function begin() {
        if (phase !== 'standby') return;
        end(true);
        palette.reset();
        nextSprinkle = 0;
        keyboard = false;
        last = performance.now();
        phase = 'editing';
        hasStarted = true;
        active = true;
        feedback.active = !document.hidden;
        feedback.unlock().then(() => {
          if (canEdit()) effect('select');
        });
        status();
        send('started');
      }
      // Local cover has no platform CTA. Tap the artwork or use the external host start message.
      stage.addEventListener('click', e => {
        if (phase === 'standby' && !host && e.target === canvas) begin();
      });
      canvas.addEventListener('keydown', e => {
        if (phase === 'standby' && !host && ['Enter', ' '].includes(e.key)) {
          e.preventDefault();
          begin();
        }
      });
      $('#back').addEventListener('click', () => {
        if (!canEdit()) return;
        end(true);
        palette.reset();
        nextSprinkle = 0;
        feedback.stop();
        haptics.stop();
        feedback.active = false;
        phase = 'standby';
        keyboard = false;
        status();
        send('paused');
      });
      $('#bake').addEventListener('click', () => {
        if (!canEdit() || !pizza.hasContent) return;
        end();
        if (!pizza.hasContent) return;
        phase = 'entering';
        bakeTime = 0;
        nextSizzle = BAKE_TIMING.enter + .3;
        bakeCount++;
        keyboard = false;
        feedback.stop();
        haptics.stop();
        haptics.pulse('bake');
        feedback.unlock().then(() => {
          if (active && phase === 'entering') effect('oven-in');
        });
        status();
      });
      function finish() {
        if (!isBaking()) return;
        phase = 'finished';
        completionCount++;
        const assessment = window.PizzaDIYScore.evaluate(pizza.art),
          score = assessment.score;
        stage.dataset.score = String(score);
        stage.dataset.scoreBreakdown = JSON.stringify(assessment);
        $('#score strong').textContent = score;
        effect('done');
        status();
        send('completed', {
          success: true,
          score,
          pieces: pizza.art.pieces.length
        });
      }
      $('#new').addEventListener('click', () => {
        if (phase !== 'finished' || !active) return;
        feedback.stop();
        haptics.stop();
        end(true);
        pizza = new Pizza();
        delete stage.dataset.score;
        delete stage.dataset.scoreBreakdown;
        guideDismissed = false;
        paletteExplored = false;
        phase = 'editing';
        haptics.pulse('restart');
        selected = 'sauce';
        bakeTime = 0;
        nextSprinkle = 0;
        nextSizzle = 0;
        keyPoint = {
          x: 0,
          y: 0
        };
        keyboard = false;
        palette.reset();
        $('#toast').hidden = true;
        clearTimeout(toastTimer);
        status();
        $('#toppings').scrollLeft = 0;
        send('restarted');
      });
      function lifecycle(value) {
        end(true);
        palette.reset();
        nextSprinkle = 0;
        active = value;
        feedback.stop();
        haptics.stop();
        feedback.active = value && phase !== 'standby' && !document.hidden;
        last = performance.now();
        status();
      }
      $('#resume').addEventListener('click', () => {
        lifecycle(true);
        feedback.unlock();
      });
      // After the first start, the host reopens this document with activity/resume, not start.
      // Only a previously started standby re-enters editing; ordinary resumes retain their phase.
      window.addEventListener('message', e => {
        const d = e.data;
        if (!host || e.source !== parent || e.origin !== host.origin || d?.channel !== 'playable-host' || d.version !== 1 || d.session !== host.session) return;
        if (d.type === 'init') send('ready', {
          capabilities: ['activity-v1']
        });else if (d.type === 'start') {
          if (phase === 'standby') begin();else lifecycle(true);
        } else if (d.type === 'pause' || d.type === 'activity' && d.active === false) {
          lifecycle(false);
          send('paused');
        } else if (d.type === 'resume' || d.type === 'activity' && d.active === true) {
          if (phase === 'standby' && hasStarted) begin();else lifecycle(true);
          send('resumed');
        }
      });
      document.addEventListener('visibilitychange', () => {
        palette.reset();
        end(true);
        feedback.stop();
        haptics.stop();
        feedback.active = !document.hidden && active && phase !== 'standby';
        last = performance.now();
      });
      window.addEventListener('blur', () => {
        palette.reset();
        end(true);
        feedback.stop();
        haptics.stop();
      });
      window.addEventListener('pagehide', () => {
        palette.reset();
        end(true);
        feedback.stop();
        haptics.stop();
        feedback.active = false;
      });
      function resize() {
        palette.reset();
        end(true);
        const css = getComputedStyle(document.documentElement),
          inset = k => parseFloat(css.getPropertyValue('--safe-' + k)) || 0,
          left = inset('left'),
          right = inset('right'),
          top = inset('top'),
          bottom = inset('bottom'),
          w = document.documentElement.clientWidth - left - right,
          h = document.documentElement.clientHeight - top - bottom,
          s = Math.min(w / 390, h / 598, 1.55);
        stage.style.left = left + w / 2 + 'px';
        stage.style.top = top + h / 2 + 'px';
        stage.style.transform = `translate(-50%,-50%) scale(${s})`;
        stage.style.setProperty('--scale', s);
        const dpr = Math.min(devicePixelRatio || 1, 3);
        canvas.width = Math.round(390 * dpr);
        canvas.height = Math.round(598 * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      const ease = u => {
        u = Math.max(0, Math.min(1, u));
        return u * u * (3 - 2 * u);
      };
      function draw() {
        // Six staggered hops make one loading wave per two fire cycles, on the game clock.
        for (let i = 0; i < bakeLetters.length; i++) {
          const letterTime = bakeTime - i * Math.PI / 10.5;
          const hop = isBaking() && !motion.matches && letterTime > 0 ? Math.pow(Math.max(0, Math.sin(letterTime * 3.5)), 3) : 0;
          bakeLetters[i].style.transform = hop ? `translateY(${(-4 * hop).toFixed(3)}px)` : 'none';
        }
        ctx.clearRect(0, 0, 390, 598);
        if (phase === 'standby') {
          demo.render(ctx, art, 195, 307, 164);
          return;
        }
        if (isBaking()) {
          const t = bakeTime,
            baked = Math.max(0, Math.min(1, (t - (BAKE_TIMING.enter - .1)) / BAKE_TIMING.hold));
          let x = 195,
            y = 340,
            r = 98,
            flat = .48;
          if (phase === 'entering') {
            let u = motion.matches ? 1 : ease(t / BAKE_TIMING.enter);
            y = 390 - 50 * u;
            r = 150 - 52 * u;
            flat = 1 - .52 * u;
          } else if (phase === 'exiting') {
            let u = motion.matches ? 1 : ease((t - EXIT_START) / BAKE_TIMING.exit);
            y = 340 - 43 * u;
            r = 98 + 46 * u;
            flat = .48 + .52 * u;
            ctx.globalAlpha = 1 - u;
          }
          art.oven(ctx, time);
          ctx.globalAlpha = 1;
          ctx.save();
          ctx.translate(x, y);
          ctx.scale(1, flat);
          art.pizza(ctx, pizza.art, 0, 0, r, time, {
            still: true,
            baked
          });
          ctx.restore();
          if (phase === 'baking') {
            // oven window glow and tiny cheese bubbles; the user's own toppings remain visible
            ctx.save();
            ctx.globalAlpha = .06 + .03 * Math.sin(time * 4);
            ctx.fillStyle = '#fff2d7';
            ctx.beginPath();
            ctx.ellipse(195, 337, 99, 47, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
          if (phase === 'exiting') art.steamSides(ctx, x, y, r, time, flat, ease((t - EXIT_START) / .65));
          return;
        }
        const result = phase === 'finished',
          r = result ? 144 : BOARD.r,
          cy = result ? 297 : BOARD.y;
        art.pizza(ctx, pizza.art, 195, cy, r, time, {
          skipId: gesture?.movingId,
          baked: result ? 1 : 0
        });
        if (result) art.steamSides(ctx, 195, cy, r, time);
        if (gesture && (gesture.movingId || gesture.fromPalette) && sizes[gesture.kind] && inside(gesture.point)) {
          let p = gesture.movingId ? pizza.art.pieces.find(p => p.id === gesture.movingId) : {
            kind: gesture.kind,
            size: sizes[gesture.kind],
            angle: 0,
            id: 0
          };
          if (p) art.piece(ctx, {
            ...p,
            x: gesture.point.x + gesture.offset.x,
            y: gesture.point.y + gesture.offset.y
          }, 195, BOARD.y, r, time, true, true);
        }
        if (keyboard && canEdit()) {
          ctx.beginPath();
          ctx.arc(195 + keyPoint.x * r, cy + keyPoint.y * r, selected === 'sauce' ? 20 : 10, 0, Math.PI * 2);
          ctx.strokeStyle = '#194c32';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([2, 4]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      let lastStatus = 0;
      function frame(ts) {
        const dt = last ? Math.min(Math.max((ts - last) / 1000, 0), .05) : 0;
        last = ts;
        if ((active || phase === 'standby') && !document.hidden) {
          time += dt;
          if (phase === 'standby') demo.tick(dt);
          if (gesture && SCATTER.includes(gesture.kind)) applyContinuous(gesture);
          if (isBaking()) {
            bakeTime = Math.min(DURATION, bakeTime + dt);
            const next = bakeTime < BAKE_TIMING.enter ? 'entering' : bakeTime < EXIT_START ? 'baking' : 'exiting';
            if (next !== phase) {
              phase = next;
              status();
            }
            if (phase === 'baking' && bakeTime >= nextSizzle && bakeTime + .3 <= EXIT_START) {
              effect('sizzle');
              nextSizzle = bakeTime + 1.2;
            }
            let percent = bakeTime / DURATION * 100;
            $('#bake-progress').setAttribute('aria-valuenow', Math.round(percent));
            $('#bake-progress i').style.width = percent + '%';
            if (bakeTime >= DURATION) finish();
          }
        }
        draw();
        if (ts - lastStatus > 180) {
          status();
          lastStatus = ts;
        }
        requestAnimationFrame(frame);
      }
      motion.addEventListener('change', () => {
        art.reducedMotion = motion.matches;
        demo.reduced = motion.matches;
        feedback.stop();
        haptics.stop();
      });
      for (const b of document.querySelectorAll('.ingredient')) art.thumbnail(b.querySelector('canvas'), b.dataset.tool);
      demo.reset(motion.matches);
      window.addEventListener('resize', resize);
      resize();
      status();
      draw();
      send('ready', {
        capabilities: ['activity-v1']
      });
      requestAnimationFrame(frame);
    })();
  })();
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
