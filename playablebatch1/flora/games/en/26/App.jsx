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
color-scheme:light;--paper:#fbfaf6;--ink:#171817;--muted:#73756e;--line:#252623;font-family:"Helvetica Neue",Arial,"PingFang SC","Microsoft YaHei",sans-serif;color:var(--ink);background:var(--paper)}

*{
box-sizing:border-box}
html,body{
margin:0;width:100%;height:100%;background:var(--paper)}
body{
min-height:240px;display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr);place-items:center;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);-webkit-tap-highlight-color:transparent}
button,input,textarea{
font:inherit}
button{
cursor:pointer;touch-action:manipulation;color:inherit}
button:focus-visible,input:focus-visible,textarea:focus-visible{
outline:3px solid #5d7967;outline-offset:4px}
button:disabled{
cursor:default}
button:active:not(:disabled){
transform:scale(.97)}
[hidden]{
display:none!important}

.stage{
position:relative;width:390px;height:598px;flex-shrink:0;transform:scale(var(--scale,1));transform-origin:center;user-select:none}

.header{
position:absolute;top:30px;left:30px;right:30px;height:44px;display:flex;align-items:center;justify-content:center}

h1{
margin:0;font-size:24px;font-weight:400;letter-spacing:-.25px;line-height:1.2}

.icon-button{
background:transparent;border:0;width:44px;height:44px;padding:9px;display:grid;place-items:center;border-radius:50%;transition:background .15s}

.icon-button:hover{
background:#efeee7}
.icon-button svg{
width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}

.sound{
position:absolute;right:0;border:1px solid var(--line);width:34px;height:34px;padding:5px;margin:5px}
.sound:before{
content:"";position:absolute;inset:-5px}
.sound .speaker{
fill:currentColor;stroke-width:.7}
.sound-slash{
display:none}
.sound[aria-pressed=true] .sound-waves{
display:none}
.sound[aria-pressed=true] .sound-slash{
display:block}
.back{
position:absolute;left:-5px}

.wheel-wrap{
position:absolute;left:30px;top:110px;width:330px;height:330px}

.pointer{
position:absolute;z-index:4;top:-13px;left:155px;width:20px;height:22px;fill:var(--ink);transform-origin:center 3px}

.pointer.tick{
animation:tick .1s ease-out}
@keyframes tick{
from{
transform:rotate(-16deg)}
to{
transform:rotate(0)}
}

.rotor{
position:absolute;inset:0;--angle:0deg;--counter:0deg;transform:rotate(var(--angle));will-change:transform}

#segments{
position:absolute;inset:0;display:block;width:330px;height:330px}

.food-token{
position:absolute;transform:translate(-50%,-50%) rotate(var(--counter));pointer-events:none}

.food-art{
width:100%;height:100%;flex-shrink:0}
.food-art svg{
display:block;width:100%;height:100%;overflow:hidden}

.hub{
position:absolute;left:147px;top:147px;width:36px;height:36px;background:var(--paper);border:1px solid #a5ab9e;border-radius:50%;display:grid;place-items:center;z-index:2}
.hub i{
display:block;background:var(--ink);width:6px;height:6px;border-radius:50%}

.actions{
position:absolute;top:456px;left:30px;right:30px;display:flex;align-items:center;flex-direction:column;gap:12px}

.primary,.secondary{
display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:500;line-height:20px;border-radius:999px;transition:background .15s,transform .12s;border:1px solid var(--ink);text-align:center}

.primary{
min-height:48px;width:252px;padding:12px 16px;color:#fff;background:var(--ink)}
.primary:hover{
background:#343632}
.primary:disabled{
background:#777972;border-color:#777972;color:#fff}

.secondary{
min-height:34px;min-width:174px;padding:6px 18px;background:transparent}
.secondary:hover{
background:#f0efe7}
.secondary:disabled{
color:#8b8c86;border-color:#b7b8af;background:transparent}

.result-art{
position:absolute;left:55px;top:112px;width:280px;height:280px;border-radius:50%;background:var(--result-color,#fff2b2);display:grid;place-items:center}

.result-food{
position:relative;width:234px;height:234px;z-index:1}

#result-name{
position:absolute;top:408px;left:30px;right:30px;margin:0;text-align:center;font-family:Georgia,"Songti SC","Times New Roman",serif;font-size:32px;font-weight:400;line-height:38px;letter-spacing:-.35px;overflow-wrap:anywhere}

#edit{
min-height:36px;min-width:116px;padding:6px 18px;border-color:transparent;font-size:14px;font-weight:400;letter-spacing:.2px;color:#596052;background:transparent}

#edit:hover:not(:disabled){
opacity:.72;background:transparent}

#edit:disabled{
color:#90958b;background:transparent}

#result-view .actions{
top:468px}

.art-button{
position:relative;font-weight:400;letter-spacing:.1px}

.art-button.primary{
width:224px;min-height:44px;padding:10px 16px;background:#30362f;border-color:#30362f}

.art-button.primary:hover:not(:disabled){
background:#41493d;border-color:#41493d}

.art-button.primary:disabled{
background:#93988e;border-color:#93988e}

.sr-only{
position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden;white-space:nowrap}

.host-start{
position:absolute;left:69px;top:460px;z-index:6}
.stage[data-host-wait=true] #spin{
visibility:hidden}
.stage[data-host-wait=true] #edit{
visibility:hidden}

.stage[data-paused=true] .pointer{
animation-play-state:paused}

dialog{
width:min(350px,calc(100vw - 40px));height:min(650px,calc(100dvh - 40px));max-height:calc(100dvh - 40px);padding:20px;background:var(--paper);border:1px solid #d8d8ce;border-radius:20px;color:var(--ink);box-shadow:0 18px 80px #2222;overflow:hidden}

#menu-form{
height:100%;display:flex;flex-direction:column}
#menu-rows{
min-height:0;flex:1;overflow:auto;padding:0 3px;scrollbar-width:thin;scrollbar-color:#b8bbaf transparent;overscroll-behavior:contain}
.dialog-heading,.menu-help,.menu-toolbar,#menu-error,.menu-actions{
flex-shrink:0}

dialog::backdrop{
background:#24282255;backdrop-filter:blur(3px)}

.dialog-heading{
display:flex;align-items:center;justify-content:space-between;gap:12px}
.dialog-heading h2{
font-size:24px;font-weight:500;letter-spacing:-.6px;margin:0}
.dialog-heading .icon-button{
margin:-8px -8px -8px 0}

.menu-help{
font-size:16px;line-height:22px;color:#62665e;margin:10px 0 12px}

.menu-toolbar{
display:flex;justify-content:space-between;align-items:center;gap:10px;padding:0 0 10px;border-bottom:1px solid #dedfd5}

#menu-count{
font-size:13px;line-height:22px;color:#426147;font-weight:500}
#menu-count[data-full=true]{
color:#252623}

#clear-picks{
border:0;background:transparent;padding:7px 0 7px 8px;min-height:36px;font-size:13px;text-decoration:underline;text-underline-offset:3px}

#menu-rows h3{
font-size:12px;font-weight:500;letter-spacing:1.1px;text-transform:uppercase;color:#76796f;margin:17px 0 9px}

.menu-row{
display:grid;grid-template-columns:32px 38px 1fr;align-items:center;gap:7px;padding:3px;border-bottom:1px solid #e7e8df;min-height:50px;border-radius:6px}

.menu-row[data-selected=true]{
background:#e8eee3}
.menu-pick{
display:grid;place-items:center;width:32px;min-height:44px;cursor:pointer}

.menu-row input[type=checkbox]{
width:19px;height:19px;accent-color:#3b573d;cursor:pointer;margin:0}
.menu-row .food-art{
width:38px;height:38px}

.menu-row textarea{
width:100%;min-width:0;min-height:38px;resize:none;overflow:hidden;font-size:15px;line-height:22px;padding:7px 2px;border:1px solid transparent;background:transparent;border-radius:5px;color:var(--ink)}
.menu-row textarea:hover{
border-color:#c7cbbc}

#menu-error{
font-size:14px;line-height:18px;color:#923f35;min-height:18px;margin:8px 0}
.menu-actions{
display:flex;gap:10px;align-items:center}
.menu-actions button{
width:50%;min-width:0;min-height:42px;padding:8px;font-size:14px}

@media(prefers-reduced-motion:reduce){
*{
animation:none!important;transition:none!important}
}


/* Standby-only revision: no hidden gameplay targets beneath the host CTA. */
.stage[data-loading=true] .actions,.stage[data-demo=true] .actions,.stage[data-feed=true] .actions{
display:none!important;pointer-events:none!important}

.stage[data-demo=true] #back,.stage[data-demo=true][data-hosted=true] #host-start{
display:none!important}


/* Approved result sequence: image stamp, then an unchanged-size name rolling down. */
.result-food{
transform-origin:50% 78%}

.result-name-mask{
position:absolute;top:402px;left:30px;right:30px;overflow:hidden;pointer-events:none}

#result-name{
position:relative;inset:auto}


/* Standby shows the game demonstration; the sound control returns on entry. */
.stage[data-loading=true] #sound,
.stage[data-demo=true] #sound,
.stage[data-feed=true] #sound{
display:none!important;pointer-events:none!important}


/* type.css */
@font-face{
font-family:Food Hand;src:url('./assets/fonts/AmaticSC-Bold.ttf') format('truetype');font-style:normal;font-weight:700;font-display:swap}

:root{
font-family:Food Hand,"Kaiti SC",STKaiti,cursive;font-weight:700;font-synthesis:none}

h1{
font-family:inherit;font-size:34px;font-weight:700;line-height:40px;letter-spacing:1.15px}

#result-name{
font-family:inherit;font-size:40px;font-weight:700;line-height:44px;letter-spacing:.6px;color:#242821;text-wrap:balance}

.primary,.secondary{
font-family:inherit;font-weight:700;font-size:28px;line-height:30px;letter-spacing:.65px}

.art-button.primary{
height:44px;padding:6px 16px}

:is(#edit,#result-edit){
font-size:22px;line-height:26px;font-weight:700;letter-spacing:.5px;padding:8px 18px;min-height:44px;height:44px}

.dialog-heading h2{
font-size:32px;font-weight:700;line-height:38px;letter-spacing:.8px}

.menu-help{
font-size:24px;line-height:28px;letter-spacing:.4px;margin:8px 0 10px}

#menu-count,#clear-picks{
font-size:22px;line-height:26px;font-weight:700;letter-spacing:.4px}

#menu-rows h3{
font-size:23px;font-weight:700;line-height:28px;letter-spacing:.6px;text-transform:none;margin:15px 0 7px}

.menu-row textarea{
font-size:25px;font-weight:700;line-height:29px;letter-spacing:.4px;padding:6px 2px;min-height:42px}

#menu-error{
font-size:22px;line-height:25px;letter-spacing:.3px;min-height:25px;margin:6px 0}

.menu-actions button{
font-size:25px;line-height:28px;letter-spacing:.5px;padding:6px 8px}


/* Visible bounds at 1x: sound bottom 69; pointer top = wheel top - 10.125;
   rim bottom = wheel top + 329.4 (including stroke). Equal gaps: 19.74px.
   Main and secondary targets end at y=548, retaining the 50px bottom margin. */
#wheel-view .wheel-wrap{
top:98.8625px}

#wheel-view .actions{
top:448px}

/* Keep native click targets >=44 CSS pixels after the fixed stage scales. */
.actions>.art-button::after{
content:"";position:absolute;left:0;right:0;top:50%;height:max(100%,calc(44px / var(--scale,1)));transform:translateY(-50%)}

`;
const sceneMarkup = `<main class="stage" id="stage" data-state="ready" data-paused="false" data-loading="true">
    <header class="header">
      <button class="icon-button back" id="back" type="button" aria-label="Back to Wheel" hidden>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 6-6 6 6 6M8 12h12"/></svg>
      </button>
      <h1>Food Wheel</h1>
      <button class="icon-button sound" id="sound" type="button" hidden aria-label="Mute Sound" aria-pressed="false">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path class="speaker" d="M11 5 6 9H3v6h3l5 4Z"/><g class="sound-waves"><path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/></g><path class="sound-slash" d="m15 9 6 6m0-6-6 6"/></svg>
      </button>
    </header>

    <section id="wheel-view" aria-label="Food choices">
      <div class="wheel-wrap">
        <svg class="pointer" id="pointer" viewBox="0 0 32 30" aria-hidden="true"><path d="M3 2h26q2 0 1 3L18 28q-2 3-4 0L2 5q-1-3 1-3Z"/></svg>
        <div class="rotor" id="rotor">
          <svg id="segments" viewBox="0 0 330 330" aria-hidden="true"></svg>
          <div id="foods"></div>
        </div>
        <div class="hub" aria-hidden="true"><i></i></div>
      </div>
      <div class="actions">
        <button class="primary art-button" id="spin" type="button" disabled>Spin the Wheel</button>
        <button class="secondary art-button" id="edit" type="button" disabled>Edit Menu</button>
      </div>
    </section>

    <section id="result-view" aria-labelledby="result-name" hidden>
      <div class="result-art" id="result-art"><div class="food-art result-food" id="result-food" role="img"></div></div>
      <div class="result-name-mask"><h2 id="result-name"></h2></div>
      <div class="actions">
        <button class="primary art-button" id="again" type="button">Spin Again</button>
      </div>
    </section>
    <p class="sr-only" id="announcement" role="status" aria-live="polite"></p>
    <button class="host-start primary" id="host-start" type="button" hidden>Tap to Play</button>
  </main>

  <dialog id="menu-dialog" aria-labelledby="menu-title">
    <form id="menu-form" novalidate>
      <div class="dialog-heading"><h2 id="menu-title">Edit Menu</h2><button class="icon-button" id="cancel" type="button" aria-label="Close Menu"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></div>
      <p class="menu-help">Choose 2–8 dishes for the wheel.</p>
      <div class="menu-toolbar"><span id="menu-count" role="status"></span><button id="clear-picks" type="button">Clear Picks</button></div>
      <div id="menu-rows"></div>
      <p id="menu-error" role="alert"></p>
      <div class="menu-actions"><button class="secondary" id="restore" type="button">Reset Menu</button><button class="primary" type="submit">Save Menu</button></div>
    </form>
  </dialog>`;
const labelKeys = {
  "Spin the Wheel": "LABEL_1",
  "Mute Sound": "LABEL_2",
  "Back to Wheel": "LABEL_3",
  "Food choices": "LABEL_4",
  "Close Menu": "LABEL_5",
  "Edit Menu": "LABEL_6",
  "Spin Again": "LABEL_7",
  "Tap to Play": "LABEL_8",
  "Choose 2–8 dishes for the wheel.": "LABEL_9",
  "Clear Picks": "LABEL_10",
  "Reset Menu": "LABEL_11",
  "Save Menu": "LABEL_12",
  "Food Wheel": "GAME_TITLE"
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
  document.title = textSettings.GAME_TITLE || "Food Wheel";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);

  // ./type-config.js
  (function install_type_config_js() {
    document.documentElement.dataset.type = 'hand';
  })();

  // gameModules
  await async function startGame() {
    // motion.mjs
    var ResultStamp = class {
      constructor(image, name, impact) {
        this.image = image;
        this.name = name;
        this.impact = impact;
        this.imageAnimation = null;
        this.nameAnimation = null;
        this.raf = 0;
        this.hit = false;
      }
      play(reduced = false) {
        this.cancel();
        this.hit = false;
        this.threshold = reduced ? 0 : 220;
        const imageFrames = reduced ? [{
          opacity: 0
        }, {
          opacity: 1
        }] : [{
          offset: 0,
          easing: "cubic-bezier(.28,.05,.7,1)",
          opacity: 0,
          transform: "translateY(-14px) scale(1.035) rotate(-1deg)"
        }, {
          offset: 0.44,
          easing: "ease-out",
          opacity: 1,
          transform: "translateY(2px) scale(1, .965) rotate(.25deg)"
        }, {
          offset: 0.72,
          easing: "ease-out",
          opacity: 1,
          transform: "translateY(-1px) scale(.998, 1.006) rotate(-.08deg)"
        }, {
          offset: 1,
          opacity: 1,
          transform: "none"
        }];
        this.imageAnimation = this.image.animate(imageFrames, {
          duration: reduced ? 120 : 500,
          easing: "linear",
          fill: "none"
        });
        this.image.dataset.motion = reduced ? "fade" : "stamp";
        this.imageAnimation.onfinish = () => {
          if (!this.hit) {
            this.hit = true;
            this.impact();
          }
          this.image.dataset.motion = "settled";
          cancelAnimationFrame(this.raf);
        };
        const nameFrames = reduced ? [{
          opacity: 0
        }, {
          opacity: 1
        }] : [{
          opacity: 0,
          transform: "translateY(-105%)"
        }, {
          opacity: 1,
          transform: "translateY(0)"
        }];
        this.nameAnimation = this.name.animate(nameFrames, {
          delay: reduced ? 160 : 560,
          duration: reduced ? 160 : 360,
          easing: "cubic-bezier(.2,.65,.25,1)",
          fill: "backwards"
        });
        this.name.dataset.motion = reduced ? "fade-after-image" : "roll-after-image";
        this.nameAnimation.onfinish = () => {
          this.name.dataset.motion = "revealed";
        };
        this.watch();
      }
      watch() {
        if (!this.imageAnimation || this.imageAnimation.playState !== "running") return;
        if (!this.hit && Number(this.imageAnimation.currentTime) >= this.threshold) {
          this.hit = true;
          this.impact();
        }
        this.raf = requestAnimationFrame(() => this.watch());
      }
      pause() {
        cancelAnimationFrame(this.raf);
        for (const animation of [this.imageAnimation, this.nameAnimation]) if (animation?.playState === "running") animation.pause();
      }
      resume() {
        for (const animation of [this.imageAnimation, this.nameAnimation]) if (animation?.playState === "paused") animation.play();
        cancelAnimationFrame(this.raf);
        this.watch();
      }
      cancel() {
        cancelAnimationFrame(this.raf);
        for (const animation of [this.imageAnimation, this.nameAnimation]) if (animation) {
          animation.onfinish = null;
          animation.cancel();
        }
        this.imageAnimation = null;
        this.nameAnimation = null;
        this.image.dataset.motion = "settled";
        this.name.dataset.motion = "revealed";
      }
    };

    // core.mjs
    var MIN_PICKS = 2;
    var MAX_PICKS = 8;
    var MAX_NAME = 28;
    var CLASSICS = [{
      id: "pizza",
      name: "Pizza",
      art: 0,
      color: "#fff1b3",
      note: "A little slice of happiness."
    }, {
      id: "pasta",
      name: "Pasta",
      art: 1,
      color: "#ceeada",
      note: "Twirl into something good."
    }, {
      id: "sushi",
      name: "Sushi",
      art: 2,
      color: "#f6c2b8",
      note: "A small, delicious decision."
    }, {
      id: "tacos",
      name: "Tacos",
      art: 3,
      color: "#fff1b3",
      note: "A little crunch, a lot to love."
    }, {
      id: "salad",
      name: "Salad",
      art: 4,
      color: "#e1d4f3",
      note: "Something fresh for today."
    }, {
      id: "burger",
      name: "Burger",
      art: 5,
      color: "#ceeada",
      note: "Good things, all stacked up."
    }, {
      id: "ramen",
      name: "Ramen",
      art: 6,
      color: "#f6c2b8",
      note: "A bowl of comfort."
    }, {
      id: "dumplings",
      name: "Dumplings",
      art: 7,
      color: "#e1d4f3",
      note: "Little pockets of happiness."
    }].map(food => ({
      ...food,
      atlas: "classic",
      group: "classic",
      enabled: true
    }));
    var ITALIAN = [["lasagna", "Lasagna", "Layers of comfort."], ["risotto", "Risotto", "Creamy, slow-cooked comfort."], ["gnocchi", "Gnocchi", "Little pillows, big comfort."], ["ravioli", "Ravioli", "Something lovely inside."], ["carbonara", "Spaghetti Carbonara", "A rich Roman favorite."], ["pesto", "Pesto Pasta", "Basil makes it better."], ["bruschetta", "Bruschetta", "Fresh tomatoes, crisp toast."], ["caprese", "Caprese", "A fresh Italian classic."], ["arancini", "Arancini", "Golden outside, soft inside."], ["focaccia", "Focaccia", "A little rosemary and olive oil."], ["tiramisu", "Tiramisu", "A sweet little pick-me-up."], ["gelato", "Gelato", "A scoop of something good."]].map(([id, name, note], art2) => ({
      id,
      name,
      note,
      art: art2,
      atlas: "italian",
      group: "italian",
      enabled: false,
      color: ["#fff1b3", "#ceeada", "#f6c2b8", "#e1d4f3"][art2 % 4]
    }));
    var DEFAULT_MENU = [...CLASSICS, ...ITALIAN].map(Object.freeze);
    var freshMenu = () => DEFAULT_MENU.map(food => ({
      ...food
    }));
    var mod = (n, m) => (n % m + m) % m;
    function validateMenu(menu2) {
      if (!Array.isArray(menu2) || menu2.length !== DEFAULT_MENU.length) return "The menu could not be loaded.";
      const seen = /* @__PURE__ */new Set();
      for (let i = 0; i < DEFAULT_MENU.length; i++) {
        const food = menu2[i];
        if (food?.id !== DEFAULT_MENU[i].id || typeof food.enabled !== "boolean") return "The menu could not be loaded.";
        if (typeof food.name !== "string" || !food.name.trim()) return "Give every food a name.";
        if ([...food.name.trim()].length > MAX_NAME) return "Keep names to 28 characters.";
        if (/[\u0000-\u001f\u007f]/.test(food.name)) return "Use ordinary letters and spaces.";
        const key = food.name.trim().toLocaleLowerCase();
        if (seen.has(key)) return "Use a different name for each food.";
        seen.add(key);
      }
      const count = menu2.filter(f => f.enabled).length;
      if (count < MIN_PICKS) return "Choose at least 2 foods.";
      if (count > MAX_PICKS) return "Choose up to 8 foods.";
      return "";
    }
    function readMenu(raw) {
      try {
        const saved = JSON.parse(raw);
        if (!Array.isArray(saved) || ![8, DEFAULT_MENU.length].includes(saved.length)) return freshMenu();
        const entries = new Map(saved.map(food => [food.id, food]));
        if (entries.size !== saved.length) return freshMenu();
        if (saved.some(food => !DEFAULT_MENU.some(base => base.id === food.id))) return freshMenu();
        const menu2 = DEFAULT_MENU.map(food => {
          const item = entries.get(food.id);
          if (!item) {
            if (food.group === "classic") throw new Error("Missing classic");
            return {
              ...food
            };
          }
          return {
            ...food,
            name: item.name,
            enabled: item.enabled
          };
        });
        return validateMenu(menu2) ? freshMenu() : menu2;
      } catch {
        return freshMenu();
      }
    }
    function chooseFood(active2, lastId2, randomIndex) {
      const pool = active2.filter(f => f.id !== lastId2);
      if (!pool.length) throw new Error("At least two foods are required.");
      const index = randomIndex(pool.length);
      if (!Number.isInteger(index) || index < 0 || index >= pool.length) throw new Error("Invalid random index.");
      return pool[index];
    }
    function landingAngle(index, count, current, turns = 5) {
      if (count < 2 || index < 0 || index >= count) throw new Error("Invalid wheel target.");
      const target = mod(-index * 360 / count, 360);
      return current + turns * 360 + mod(target - mod(current, 360), 360);
    }
    function foodAtPointer(angle2, count) {
      return mod(Math.round(-angle2 / (360 / count)), count);
    }
    function secureIndex(max) {
      const numbers = new Uint32Array(1),
        limit = 2 ** 32 - 2 ** 32 % max;
      do {
        crypto.getRandomValues(numbers);
      } while (numbers[0] >= limit);
      return numbers[0] % max;
    }

    // app.mjs
    var spriteLayout = await fetch("./assets/sprite-layout-fine-r5.json").then(response => response.json());
    var svgNS = "http://www.w3.org/2000/svg";
    var foodTints = {
      "#fff1b3": "#f4e8ba",
      "#ceeada": "#dce7d8",
      "#f6c2b8": "#f0d9cf",
      "#e1d4f3": "#e4dff0"
    };
    var foodTint = food => foodTints[food.color] || food.color;
    var $ = id => document.getElementById(id);
    var artNumber = 0;
    var STORE = "playable:26:type-r9";
    var menu = freshMenu();
    var muted = false;
    try {
      menu = readMenu(localStorage.getItem(STORE + ":menu"));
      muted = localStorage.getItem(STORE + ":muted") === "true";
    } catch {}
    var phase = "ready";
    var angle = 0;
    var lastId = null;
    var winner = null;
    var spin = null;
    var raf = 0;
    var lastFrame = 0;
    var hostActive = true;
    var spins = 0;
    var draft = [];
    var params = new URLSearchParams(location.search);
    var hosted = parent !== window && params.get("phost") === "1" && /^[a-f0-9]{32}$/.test(params.get("psession") || "");
    var session = params.get("psession");
    var started = false;
    $("stage").dataset.hosted = String(hosted);
    var active = () => menu.filter(f => f.enabled);
    var demo = null;
    var demoRAF = 0;
    var demoLast = 0;
    var demoVisible = true;
    var demoAllowed = () => !started && !document.hidden && demoVisible;
    var reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
    var isPaused = () => document.hidden || !hostActive || !started;
    var announce = text => {
      $("announcement").textContent = text;
    };
    var persist = () => {
      try {
        localStorage.setItem(STORE + ":menu", JSON.stringify(menu.map(({
          id,
          name,
          enabled
        }) => ({
          id,
          name,
          enabled
        }))));
      } catch {
        announce("Your changes work for this visit. Storage is unavailable.");
      }
    };
    var samples = Promise.all(["tick", "settle"].map(async name => [name, await (await fetch("./assets/" + name + ".wav")).arrayBuffer()])).catch(() => []);
    var Sound = class {
      context = null;
      buffers = {};
      voices = /* @__PURE__ */new Set();
      pending = null;
      unlock() {
        if (muted || !navigator.userActivation?.hasBeenActive) return;
        try {
          if (!this.context) {
            this.context = new (window.AudioContext || window.webkitAudioContext)();
            this.context.onstatechange = syncAudioState;
            this.pending = samples.then(async entries => {
              for (const [name, bytes] of entries) this.buffers[name] = await this.context.decodeAudioData(bytes.slice(0));
            }).catch(() => {});
          }
          this.context.resume().catch(() => {});
        } catch {}
      }
      play(name, {
        preview = false
      } = {}) {
        if (muted || (preview ? !demoAllowed() : isPaused()) || !this.context || this.context.state !== "running" || !this.buffers[name]) return;
        const source = this.context.createBufferSource(),
          gain = this.context.createGain();
        source.buffer = this.buffers[name];
        gain.gain.value = preview ? 0.25 : 1;
        source.connect(gain);
        gain.connect(this.context.destination);
        this.voices.add(source);
        source.onended = () => {
          this.voices.delete(source);
          source.disconnect();
          gain.disconnect();
        };
        source.start();
        $("stage").dataset.soundEvents = String(Number($("stage").dataset.soundEvents || 0) + 1);
        $("stage").dataset.lastSound = name;
      }
      stop() {
        for (const source of this.voices) {
          try {
            source.stop();
          } catch {}
        }
        this.voices.clear();
      }
      pause() {
        this.stop();
        this.context?.suspend().catch(() => {});
      }
    };
    var sound = new Sound();
    var stamp = new ResultStamp($("result-food"), $("result-name"), () => sound.play("settle", {
      preview: Boolean(demo)
    }));
    function syncAudioState() {
      $("stage").dataset.audioState = sound.context?.state || "locked";
    }
    for (const eventName of ["pointerdown", "keydown"]) document.addEventListener(eventName, () => {
      if (demo && demoAllowed() && !muted) sound.unlock();
    }, {
      capture: true
    });
    function art(el, food) {
      const atlas = spriteLayout[food.atlas],
        sprite = atlas.sprites[food.art];
      const svg = document.createElementNS(svgNS, "svg");
      svg.setAttribute("viewBox", sprite.viewBox.join(" "));
      svg.setAttribute("aria-hidden", "true");
      const defs = document.createElementNS(svgNS, "defs"),
        clip = document.createElementNS(svgNS, "clipPath"),
        rect = document.createElementNS(svgNS, "rect");
      const id = "food-crop-" + ++artNumber;
      clip.id = id;
      ["x", "y", "width", "height"].forEach((key, index) => rect.setAttribute(key, sprite.cell[index]));
      clip.append(rect);
      defs.append(clip);
      const image = document.createElementNS(svgNS, "image");
      image.setAttribute("href", "./assets/" + atlas.file);
      image.setAttribute("width", atlas.width);
      image.setAttribute("height", atlas.height);
      image.setAttribute("clip-path", "url(#" + id + ")");
      svg.append(defs, image);
      el.replaceChildren(svg);
      el.dataset.foodId = food.id;
    }
    function syncSound() {
      $("sound").setAttribute("aria-pressed", String(muted));
      $("sound").setAttribute("aria-label", muted ? "Unmute Sound" : "Mute Sound");
    }
    function renderWheel() {
      const foods = active(),
        step = 360 / foods.length;
      const artRadius = foods.length > 6 ? 114 : foods.length > 4 ? 106 : 97;
      const artSize = foods.length > 6 ? 68 : foods.length > 4 ? 80 : 90;
      $("segments").replaceChildren();
      $("foods").replaceChildren();
      const point = deg => {
        const rad = deg * Math.PI / 180;
        return [165 + 158 * Math.cos(rad), 165 + 158 * Math.sin(rad)];
      };
      foods.forEach((food, i) => {
        const start2 = point(-90 + i * step - step / 2),
          end = point(-90 + i * step + step / 2);
        const wedge = document.createElementNS(svgNS, "path");
        wedge.setAttribute("d", "M165 165L" + start2.join(" ") + "A158 158 0 " + (step > 180 ? 1 : 0) + " 1 " + end.join(" ") + "Z");
        wedge.setAttribute("fill", foodTint(food));
        wedge.setAttribute("stroke", "#fbfaf6");
        wedge.setAttribute("stroke-width", "2");
        wedge.setAttribute("stroke-linejoin", "round");
        $("segments").append(wedge);
        const token = document.createElement("div");
        token.className = "food-token";
        token.dataset.foodId = food.id;
        const rad = (-90 + i * step) * Math.PI / 180;
        token.style.left = 165 + artRadius * Math.cos(rad) + "px";
        token.style.top = 165 + artRadius * Math.sin(rad) + "px";
        token.style.width = artSize + "px";
        token.style.height = artSize + "px";
        const icon = document.createElement("div");
        icon.className = "food-art";
        icon.setAttribute("aria-hidden", "true");
        art(icon, food);
        token.append(icon);
        $("foods").append(token);
      });
      const rim = document.createElementNS(svgNS, "circle");
      rim.setAttribute("cx", "165");
      rim.setAttribute("cy", "165");
      rim.setAttribute("r", "164");
      rim.setAttribute("fill", "none");
      rim.setAttribute("stroke", "#a5ab9e");
      rim.setAttribute("stroke-width", ".8");
      $("segments").append(rim);
      setAngle(angle);
      $("wheel-view").setAttribute("aria-label", "Food choices: " + foods.map(f => f.name).join(", "));
    }
    function setAngle(value) {
      angle = value;
      $("rotor").style.setProperty("--angle", value + "deg");
      $("rotor").style.setProperty("--counter", -value + "deg");
    }
    function ready(focus = false) {
      stamp.cancel();
      phase = "ready";
      $("stage").dataset.state = phase;
      $("wheel-view").hidden = false;
      $("result-view").hidden = true;
      $("back").hidden = true;
      $("spin").disabled = false;
      $("edit").disabled = false;
      $("spin").textContent = "Spin the Wheel";
      $("spin").removeAttribute("aria-busy");
      if (focus) $("spin").focus({
        preventScroll: true
      });
    }
    function beginSpin() {
      if (phase === "spinning" || !started || isPaused()) return;
      stamp.cancel();
      sound.stop();
      sound.unlock();
      const foods = active();
      winner = chooseFood(foods, lastId, secureIndex);
      const end = landingAngle(foods.indexOf(winner), foods.length, angle, 5 + secureIndex(2));
      const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
      spin = {
        from: angle,
        to: end,
        elapsed: 0,
        duration: reduced ? 600 : 4200 + secureIndex(501),
        reduced,
        boundary: 0
      };
      phase = "spinning";
      spins++;
      $("stage").dataset.state = phase;
      $("stage").dataset.spins = String(spins);
      $("result-view").hidden = true;
      $("wheel-view").hidden = false;
      $("back").hidden = true;
      $("spin").disabled = true;
      $("edit").disabled = true;
      $("spin").textContent = "Spinning…";
      $("spin").setAttribute("aria-busy", "true");
      announce("Spinning the wheel.");
      lastFrame = performance.now();
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(frame);
    }
    function frame(now) {
      if (phase !== "spinning" || isPaused()) return;
      spin.elapsed += Math.max(0, now - lastFrame);
      lastFrame = now;
      const p = Math.min(1, spin.elapsed / spin.duration),
        eased = 1 - (1 - p) ** 4;
      setAngle(spin.reduced ? p === 1 ? spin.to : spin.from : spin.from + (spin.to - spin.from) * eased);
      const boundary = Math.floor((angle + 180 / active().length) / (360 / active().length));
      if (boundary !== spin.boundary && p < 0.999 && !spin.reduced) {
        spin.boundary = boundary;
        sound.play("tick");
        $("pointer").classList.remove("tick");
        void $("pointer").getBoundingClientRect();
        $("pointer").classList.add("tick");
      }
      if (spin.elapsed >= spin.duration + 400) {
        showResult();
        return;
      }
      raf = requestAnimationFrame(frame);
    }
    function showResult({
      focus = true
    } = {}) {
      winner = active()[foodAtPointer(angle, active().length)];
      lastId = winner.id;
      phase = "result";
      spin = null;
      setAngle(mod(angle, 360));
      $("stage").dataset.state = phase;
      $("stage").dataset.winner = winner.id;
      $("wheel-view").hidden = true;
      $("result-view").hidden = false;
      $("back").hidden = false;
      $("result-name").textContent = winner.name;
      $("result-name").style.fontSize = "";
      $("result-name").style.lineHeight = "";
      for (let size = 38; $("result-name").offsetHeight > 56 && size >= 22; size -= 2) {
        $("result-name").style.fontSize = size + "px";
        $("result-name").style.lineHeight = size + 4 + "px";
      }
      $("result-art").style.setProperty("--result-color", foodTint(winner));
      art($("result-food"), winner);
      $("result-food").setAttribute("aria-label", winner.name);
      stamp.play(reducedMotion());
      announce(winner.name + " was selected.");
      if (focus) $("again").focus({
        preventScroll: true
      });
    }
    function sizeMenuNames() {
      document.querySelectorAll(".menu-row textarea").forEach(input => {
        input.style.height = "0px";
        input.style.height = Math.max(38, input.scrollHeight + 2) + "px";
      });
    }
    function syncMenuCount() {
      const count = draft.filter(food => food.enabled).length;
      $("menu-count").textContent = count + " / " + MAX_PICKS + " Selected";
      $("menu-count").dataset.full = String(count === MAX_PICKS);
      document.querySelectorAll(".menu-row").forEach(row => row.dataset.selected = String(draft.find(food => food.id === row.dataset.foodId).enabled));
    }
    function drawMenu() {
      $("menu-rows").replaceChildren();
      for (const [group, title] of [["italian", "Italian Favorites"], ["classic", "Everyday Choices"]]) {
        const section = document.createElement("section"),
          heading = document.createElement("h3");
        heading.textContent = title;
        section.append(heading);
        draft.forEach((food, i) => {
          if (food.group !== group) return;
          const row = document.createElement("div");
          row.className = "menu-row";
          row.dataset.foodId = food.id;
          const pick = document.createElement("label");
          pick.className = "menu-pick";
          const checkbox = document.createElement("input");
          checkbox.type = "checkbox";
          checkbox.checked = food.enabled;
          checkbox.setAttribute("aria-label", "Include " + food.name);
          checkbox.addEventListener("change", () => {
            if (checkbox.checked && draft.filter(item => item.enabled).length === MAX_PICKS) {
              checkbox.checked = false;
              $("menu-error").textContent = "Up to 8 foods. Uncheck one to add another.";
              return;
            }
            draft[i].enabled = checkbox.checked;
            $("menu-error").textContent = "";
            syncMenuCount();
          });
          pick.append(checkbox);
          const icon = document.createElement("div");
          icon.className = "food-art";
          art(icon, food);
          icon.setAttribute("aria-hidden", "true");
          const input = document.createElement("textarea");
          input.rows = 1;
          input.value = food.name;
          input.maxLength = MAX_NAME;
          input.setAttribute("aria-label", "Name for " + freshMenu()[i].name);
          input.autocomplete = "off";
          input.spellcheck = false;
          input.addEventListener("input", () => {
            draft[i].name = input.value;
            checkbox.setAttribute("aria-label", "Include " + input.value);
            $("menu-error").textContent = "";
            sizeMenuNames();
          });
          row.append(pick, icon, input);
          section.append(row);
        });
        $("menu-rows").append(section);
      }
      syncMenuCount();
      if ($("menu-dialog").open) sizeMenuNames();
      $("menu-rows").scrollTop = 0;
    }
    $("spin").addEventListener("click", beginSpin);
    $("again").addEventListener("click", beginSpin);
    $("back").addEventListener("click", () => {
      sound.stop();
      ready(true);
    });
    $("edit").addEventListener("click", () => {
      if (phase === "spinning") return;
      draft = menu.map(f => ({
        ...f
      }));
      drawMenu();
      $("menu-error").textContent = "";
      $("menu-dialog").showModal();
      sizeMenuNames();
    });
    $("cancel").addEventListener("click", () => $("menu-dialog").close());
    $("clear-picks").addEventListener("click", () => {
      draft = draft.map(food => ({
        ...food,
        enabled: false
      }));
      drawMenu();
      $("menu-error").textContent = "";
    });
    $("restore").addEventListener("click", () => {
      draft = freshMenu();
      drawMenu();
      $("menu-error").textContent = "";
    });
    $("menu-form").addEventListener("submit", event => {
      event.preventDefault();
      const error = validateMenu(draft);
      if (error) {
        $("menu-error").textContent = error;
        return;
      }
      menu = draft.map(f => ({
        ...f,
        name: f.name.trim()
      }));
      persist();
      angle = 0;
      lastId = null;
      renderWheel();
      ready();
      $("menu-dialog").close();
      announce("Menu saved.");
    });
    $("sound").addEventListener("click", () => {
      muted = !muted;
      syncSound();
      try {
        localStorage.setItem(STORE + ":muted", String(muted));
      } catch {}
      if (muted) sound.pause();else sound.unlock();
    });
    function renderDemoResult(food) {
      $("wheel-view").hidden = true;
      $("result-view").hidden = false;
      $("result-name").textContent = food.name;
      $("result-name").style.fontSize = "";
      $("result-name").style.lineHeight = "";
      for (let size = 38; $("result-name").offsetHeight > 56 && size >= 22; size -= 2) {
        $("result-name").style.fontSize = size + "px";
        $("result-name").style.lineHeight = size + 4 + "px";
      }
      $("result-art").style.setProperty("--result-color", foodTint(food));
      art($("result-food"), food);
      $("result-food").setAttribute("aria-label", food.name);
    }
    function demoFrame(now) {
      if (!demoAllowed()) return;
      demo.elapsed += Math.min(80, Math.max(0, now - demoLast));
      demoLast = now;
      const t = demo.elapsed,
        foods = active();
      if (t < 3800) {
        const p = Math.min(1, t / 3400),
          ease = 1 - (1 - p) ** 3;
        const a = demo.from + (demo.to - demo.from) * ease;
        setAngle(reducedMotion() ? p === 1 ? demo.to : demo.from : a);
        const boundary = Math.floor((a + 180 / foods.length) / (360 / foods.length));
        if (boundary !== demo.boundary && p < 1 && !reducedMotion()) {
          demo.boundary = boundary;
          sound.play("tick", {
            preview: true
          });
          $("pointer").classList.remove("tick");
          void $("pointer").getBoundingClientRect();
          $("pointer").classList.add("tick");
        }
      } else if (!demo.revealed) {
        demo.revealed = true;
        renderDemoResult(foods[foodAtPointer(demo.to, foods.length)]);
        stamp.play(reducedMotion());
      }
      if (t > 6500) {
        stamp.cancel();
        demo.index = (demo.index + 1) % foods.length;
        demo.from = mod(demo.to, 360);
        demo.to = landingAngle(demo.index, foods.length, demo.from, 2);
        demo.elapsed = 0;
        demo.revealed = false;
        demo.boundary = Math.floor((demo.from + 180 / foods.length) / (360 / foods.length));
        $("wheel-view").hidden = false;
        $("result-view").hidden = true;
      }
      demoRAF = requestAnimationFrame(demoFrame);
    }
    function startDemo() {
      const foods = active();
      demo = {
        elapsed: 0,
        index: 0,
        from: angle,
        to: landingAngle(0, foods.length, angle, 2),
        boundary: 0,
        revealed: false
      };
      $("stage").dataset.demo = "true";
      document.querySelectorAll(".actions").forEach(el => el.inert = true);
      demoLast = performance.now();
      demoRAF = requestAnimationFrame(demoFrame);
    }
    function stopDemo() {
      cancelAnimationFrame(demoRAF);
      stamp.cancel();
      sound.stop();
      demo = null;
      $("stage").dataset.demo = "false";
      document.querySelectorAll(".actions").forEach(el => el.inert = false);
      setAngle(0);
      ready();
    }
    function refreshActivity() {
      const inFeed = hosted && !hostActive;
      $("stage").dataset.feed = String(inFeed);
      document.querySelectorAll(".actions").forEach(el => el.inert = !started || inFeed);
      const paused = isPaused();
      $("stage").dataset.paused = String(demo ? !demoAllowed() : paused);
      cancelAnimationFrame(raf);
      cancelAnimationFrame(demoRAF);
      if (demo) {
        if (demoAllowed()) {
          stamp.resume();
          demoLast = performance.now();
          demoRAF = requestAnimationFrame(demoFrame);
          if (!muted && sound.context) sound.context.resume().catch(() => {});
        } else {
          stamp.pause();
          sound.pause();
        }
        return;
      }
      if (paused) {
        stamp.pause();
        sound.pause();
      } else {
        stamp.resume();
        if (!muted && sound.context) sound.context.resume().catch(() => {});
        if (phase === "spinning") {
          lastFrame = performance.now();
          raf = requestAnimationFrame(frame);
        }
      }
    }
    function post(type) {
      if (hosted) parent.postMessage({
        channel: "playable-host",
        version: 1,
        type,
        session,
        ...(type === "ready" ? {
          capabilities: ["activity-v1"]
        } : {})
      }, location.origin);
    }
    function start() {
      if (demo) stopDemo();
      started = true;
      sound.unlock();
      $("stage").dataset.hostWait = "false";
      $("host-start").hidden = true;
      post("started");
      refreshActivity();
    }
    if (!started) {
      hostActive = !hosted;
      $("stage").dataset.hostWait = "true";
      $("host-start").hidden = false;
      post("ready");
    }
    $("host-start").addEventListener("click", () => {
      hostActive = true;
      start();
    });
    new IntersectionObserver(entries => {
      demoVisible = entries[0].isIntersecting;
      refreshActivity();
    }).observe($("stage"));
    window.addEventListener("message", event => {
      const d = event.data;
      if (!hosted || event.source !== parent || event.origin !== location.origin || d?.channel !== "playable-host" || d.version !== 1 || d.session !== session) return;
      if (d.type === "init") post("ready");
      if (d.type === "start") {
        hostActive = true;
        start();
      }
      if (d.type === "activity") {
        hostActive = Boolean(d.active);
        refreshActivity();
      }
    });
    document.addEventListener("visibilitychange", refreshActivity);
    window.addEventListener("pagehide", () => {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(demoRAF);
      stamp.pause();
      sound.pause();
    });
    window.addEventListener("pageshow", refreshActivity);
    function resize() {
      const s = getComputedStyle(document.body),
        w = document.documentElement.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight),
        h = document.documentElement.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom);
      $("stage").style.setProperty("--scale", Math.min(1, w / 390, h / 598));
      if ($("menu-dialog").open) sizeMenuNames();
    }
    await document.fonts.ready;
    addEventListener("resize", resize);
    resize();
    syncSound();
    syncAudioState();
    renderWheel();
    ready();
    $("stage").dataset.loading = "false";
    if (!started) startDemo();
    refreshActivity();
    var sample = params.get("sample");
    if (!hosted && ["tacos", "long"].includes(sample)) {
      start();
      menu = freshMenu();
      if (sample === "long") {
        menu.find(f => f.id === "dumplings").enabled = false;
        const food = menu.find(f => f.id === "carbonara");
        food.enabled = true;
        food.name = "Spaghetti alla Carbonara";
      }
      renderWheel();
      const target = sample === "long" ? "carbonara" : "tacos";
      angle = landingAngle(active().findIndex(f => f.id === target), active().length, 0, 0);
      showResult({
        focus: false
      });
    }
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
