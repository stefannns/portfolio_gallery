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
const sceneStyles = `/* game.css */
@font-face {

  font-family:"22 UI Sans";
  font-style: italic;
  font-weight: 700;
  font-display: swap;
  src: url(./assets/fonts/BarlowCondensed-BoldItalic-vietnamese.woff2) format('woff2');
  unicode-range: U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB;
}

@font-face {

  font-family:"22 UI Sans";
  font-style: italic;
  font-weight: 700;
  font-display: swap;
  src: url(./assets/fonts/BarlowCondensed-BoldItalic-latin-ext.woff2) format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}

@font-face {

  font-family:"22 UI Sans";
  font-style: italic;
  font-weight: 700;
  font-display: swap;
  src: url(./assets/fonts/BarlowCondensed-BoldItalic-latin.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}

:root{
--scene-image:url("./assets/background-user-960.webp");--scene-bg:var(--scene-image);--choice-fill:#111419;--choice-border:#515b68;--choice-ink:#eef3f8;--ui-ink:#eef3f8;--ui-muted:#a9b3c1;--ui-accent:#c4dce9;color-scheme:dark;font-family:"22 UI Sans";font-style:italic;font-weight:700;color:var(--ui-ink);background:#05040b;font-synthesis:none}

*{
box-sizing:border-box}
html,body{
width:100%;height:100%;margin:0;overflow:hidden}
body{
-webkit-tap-highlight-color:transparent;background:var(--scene-bg);background-color:#05040b;background-size:cover;background-position:62% top;background-repeat:no-repeat}
button{
font:inherit;cursor:pointer;color:inherit}
button:disabled{
cursor:default}
button:focus-visible{
outline:2px solid var(--ui-accent);outline-offset:4px}
button:active:not(:disabled){
opacity:.7}
[hidden]{
display:none!important}

#viewport{
position:fixed;inset:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);display:grid;place-items:center;background:transparent}

.stage{
position:absolute;width:390px;height:598px;transform:scale(var(--scale,1));transform-origin:center;isolation:isolate}

.topbar{
position:absolute;left:30px;right:24px;top:24px;height:44px;display:flex;justify-content:space-between;align-items:center;font-family:"22 UI Sans";font-size:18px;font-weight:700;letter-spacing:.06em;line-height:20px;font-variant-numeric:tabular-nums;z-index:3}

.icon-button{
width:44px;height:44px;display:grid;place-items:center;background:transparent;border:0;border-radius:8px;padding:11px}

.icon-button svg{
width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.sound-off{
display:none}
[aria-pressed="true"] .sound-waves{
display:none}
[aria-pressed="true"] .sound-off{
display:block}

.card-zone{
position:absolute;top:78px;left:30px;right:30px;height:297px;display:flex;align-items:center;justify-content:center;perspective:1000px}

.card{
position:relative;width:216px;aspect-ratio:320/440;container-type:inline-size;border-radius:var(--card-radius);overflow:hidden;transform-style:preserve-3d;will-change:transform;touch-action:none;user-select:none;-webkit-user-select:none;filter:drop-shadow(0 7px 9px #0003);cursor:grab;outline:none}

.card.dragging{
cursor:grabbing}
.photo-window{
position:absolute;left:var(--photo-x);top:var(--photo-y);width:var(--photo-w);height:var(--photo-h);border-radius:var(--photo-radius);overflow:hidden;background:#17191d;isolation:isolate}

.photo-window::after{
content:"";position:absolute;inset:0;pointer-events:none;background:linear-gradient(180deg,#0b0d1000 34%,#0b0d100d 48%,#0b0d1066 70%,#0b0d10df 90%,#0b0d10f5 100%)}

.photo-window img{
display:block;width:100%;height:100%;object-fit:cover;pointer-events:none;filter:saturate(.74) contrast(1.02)}
.card canvas{
position:absolute;inset:0;width:100%;height:100%;pointer-events:none}

.tiles{
position:absolute;left:var(--photo-x);top:var(--photo-y);width:var(--photo-w);height:var(--photo-h);border-radius:var(--photo-radius);overflow:hidden;display:grid;grid-template-columns:repeat(4,1fr);grid-template-rows:repeat(4,1fr)}

.tile{
margin:0;padding:0;border:0;background:none;border-radius:0;position:relative;touch-action:none;color:transparent;cursor:pointer}

.tile:focus-visible{
outline:none}
.tile:focus-visible::after{
content:"";position:absolute;inset:5px;border-radius:7px;border:1px solid #fff9;background:linear-gradient(135deg,#ffffff24,#ffffff05);box-shadow:0 0 0 1px #52657522,inset 0 1px 5px #fff3;pointer-events:none}
.tile:disabled{
cursor:grab}

/* A touch-visible opening cue, kept inside the central tile's real hit area.
   Light edge + translucent dark backing remain legible over bright/dark foil. */
.tile.tile-guide::after{
content:"";position:absolute;inset:5px;border:2px solid #fff5e9;border-radius:9px;background:linear-gradient(145deg,#43546b52,#26364d36);box-shadow:0 1px 5px #0b192d40,0 0 0 1px #31435b55,inset 0 0 9px #ffffff3b;pointer-events:none;transform-origin:center;animation:tile-guide-intro 750ms cubic-bezier(.2,.65,.2,1) both}

@keyframes tile-guide-intro{
from{
transform:scale(.84);opacity:.92}
to{
transform:scale(1.06);opacity:1}
}

.stage[data-paused="true"] .tile-guide::after{
animation-play-state:paused}

@media(prefers-reduced-motion:reduce){
.tile.tile-guide::after{
animation:none;transform:scale(1.06);opacity:1}
}

.card-name{
position:absolute;left:10%;right:8%;bottom:8.5%;display:flex;flex-direction:column;gap:2.5cqw;align-items:flex-start;text-align:left;line-height:1;color:#f5f3eb;pointer-events:none;opacity:0;text-shadow:0 2px 12px #0003}

.name-given{
font-size:4.2cqw;font-weight:700;line-height:1.1;letter-spacing:.18em;text-transform:uppercase;color:#e3e0d9}

.name-hero{
display:block;max-width:100%;font-family:"22 UI Sans";font-size:17.5cqw;font-weight:700;line-height:.94;letter-spacing:.025em;text-transform:uppercase}

.card-name[data-compact="true"] .name-hero{
font-size:15cqw}

.card.named .card-name{
opacity:1}


.feedback{
position:absolute;top:380px;left:30px;right:30px;text-align:center;font-size:18px;line-height:24px;min-height:24px}

.stage[data-feedback="correct"] .feedback{
font-family:"22 UI Sans";font-size:20px;font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:.04em;color:#a5e7dc}

.choices{
position:absolute;top:406px;left:30px;right:30px;display:flex;flex-direction:column;gap:5px}

.choice{
position:relative;display:flex;align-items:center;justify-content:flex-start;gap:12px;width:100%;min-height:44px;padding:10px 14px;border:1px solid var(--choice-border);border-radius:6px;background:var(--choice-fill);color:var(--choice-ink);text-align:left;font-family:"22 UI Sans";font-size:20px;font-weight:700;line-height:22px;letter-spacing:.01em;font-kerning:normal;box-shadow:inset 0 1px 0 #ffffff05,0 3px 8px #00000020;transition:background-color 120ms,border-color 120ms,transform 100ms,opacity 120ms}

.choice-icon{
display:flex;align-items:center;justify-content:center;width:18px;flex-shrink:0;line-height:1;order:-1;color:#bcc2cc}

.choice span:first-child{
overflow-wrap:anywhere}

.choice svg{
width:18px;height:18px;flex-shrink:0;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}

.choice:disabled{
opacity:1;background:#0d0e11;border-color:#282a2f;color:#9fa3aa}

.choice:disabled .choice-icon{
color:#777d87}

@media(hover:hover){
.choice.ready:hover{
background:#222428;border-color:#969ba4}
}

.choice:active:not(:disabled){
opacity:1;background:#30343a;border-color:#d3d7dd;transform:scale(.985)}

.choice:focus-visible{
outline:2px solid #e3e6eb;outline-offset:2px}

.stage[data-feedback="correct"] .choice:disabled:not(.correct),.stage[data-feedback="wrong"] .choice:disabled:not(.wrong):not(.correct){
opacity:.5}

.choice.correct:disabled{
background:#112b2b;border-color:#6bcec1;color:#eafff9}

.choice.correct .choice-icon{
color:#c6f1e9}

.choice.wrong:disabled{
background:#2c1924;border-color:#bb718b;color:#fff0f6}

.choice.wrong .choice-icon{
color:#f3c2cf}

@media(prefers-reduced-motion:reduce){
.choice{
transition:none}
}


.welcome{
position:absolute;left:30px;right:30px;bottom:50px;text-align:center}
.welcome p{
font-size:18px;line-height:25px;margin:0 0 24px;font-weight:700}
.primary{
width:100%;height:44px;border:1px solid #f0f2f4;border-radius:6px;background:linear-gradient(180deg,#eff0f2,#caced4);color:#16181c;font-family:"22 UI Sans";font-size:20px;line-height:22px;font-weight:700;letter-spacing:.035em;box-shadow:inset 0 1px 0 #ffffff18}
.primary:hover{
background:linear-gradient(180deg,#fff,#e1e4e9)}

.stage[data-phase="idle"] .card-zone{
top:86px;height:332px}
.stage[data-phase="idle"] .card{
width:241.45px}

.stage[data-phase="idle"] .tiles{
display:none;pointer-events:none}
.stage[data-phase="idle"] .card{
pointer-events:none}
.stage[data-phase="loading"] .card-zone{
visibility:hidden}

/* The game keeps its sound effects and host audio policy; only its own control is hidden. */
#sound{
display:none;pointer-events:none}

.stage[data-phase="end"] #round{
visibility:hidden}

.stage[data-phase="end"] > .card-zone{
display:none}

.result{
position:absolute;left:30px;right:30px;top:0;bottom:0;text-align:center;font-family:"22 UI Sans";pointer-events:none}

.result h1{
position:absolute;top:var(--result-titleTop);left:0;right:0;font-size:24px;font-weight:700;line-height:30px;margin:0;letter-spacing:.015em}

.result-stats{
position:absolute;top:var(--result-statsTop);left:16px;right:16px;display:grid;grid-template-columns:1fr 1fr;gap:20px}

.result-stat{
display:flex;flex-direction:column;align-items:center;gap:8px;margin:0}

.result-stat strong{
font-size:28px;font-weight:700;line-height:34px;letter-spacing:0;font-variant-numeric:tabular-nums}

.result-stat span{
font-size:15px;font-weight:700;line-height:22px;letter-spacing:.025em;color:#a8acb4}

.result .primary{
position:absolute;top:var(--result-replayTop);left:12px;width:calc(100% - 24px);border-radius:6px;pointer-events:auto;font-family:"22 UI Sans";font-weight:700;letter-spacing:.035em}

.collection{
position:absolute;left:30px;right:30px;top:var(--result-cardTop);height:var(--result-cardHeight)}

.fan-viewport{
width:100%;height:100%;overflow-x:auto;overflow-y:hidden;overscroll-behavior-x:contain;touch-action:pan-x;scrollbar-width:thin;scrollbar-color:#ffffff30 transparent}

.fan-track{
position:relative;width:100%;height:100%}

.fan-slot{
position:absolute;left:50%;top:var(--result-cardCenter);width:var(--fan-width);aspect-ratio:320/440;padding:0;border:0;border-radius:12px;background:transparent;touch-action:pan-x;z-index:var(--fan-z);transform:translate(-50%,-50%) translateX(var(--fan-x)) translateY(var(--fan-y)) rotate(var(--fan-angle));animation:fan-open 560ms cubic-bezier(.2,.65,.2,1) var(--fan-delay) both}

.fan-float{
width:100%;height:100%;pointer-events:none;animation:fan-drift 5.6s ease-in-out var(--float-phase) infinite}

@keyframes fan-drift{
0%,100%{
transform:translateY(2.5px)}
50%{
transform:translateY(-2.5px)}
}

.fan-slot .card{
width:100%;pointer-events:none;cursor:inherit}

.fan-slot:focus-visible{
outline:2px solid #d7dbe2;outline-offset:4px;z-index:30}

@media(hover:hover){
.fan-slot:hover{
z-index:30}
}

/* Keep each card in its own lateral lane throughout the entrance. Starting all
   five at x=0 hid every earlier card under the next one's stacking context. */
@keyframes fan-open{
from{
opacity:0;transform:translate(-50%,-50%) translateX(var(--fan-x)) translateY(calc(var(--fan-y) + 14px)) rotate(0deg) scale(.94)}
35%{
opacity:1}
to{
opacity:1;transform:translate(-50%,-50%) translateX(var(--fan-x)) translateY(var(--fan-y)) rotate(var(--fan-angle))}
}

.stage[data-paused="true"] .fan-slot,.stage[data-paused="true"] .fan-float{
animation-play-state:paused}

.card-detail{
position:absolute;inset:0;background:transparent;z-index:20}

/* Continue the same viewport gradient through detail/loading without a second
   gradient restarting at the fixed composition boundary. Existing inert/overlay
   behavior is retained; hidden content cannot show through the clear backdrop. */
.stage:has(> .card-detail:not([hidden])) > :not(.card-detail):not(.pause),.stage:has(> .loading:not([hidden])) > :not(.loading){
visibility:hidden}

.detail-close{
position:absolute;right:24px;top:24px;z-index:2;width:max(44px,calc(44px / var(--scale,1)));height:max(44px,calc(44px / var(--scale,1)))}

.detail-card-zone{
position:absolute;left:30px;right:30px;top:96px;height:376px;display:flex;align-items:center;justify-content:center;perspective:1000px}

.detail-card-zone .card{
width:268px}

.stage[data-phase="end"] .pause{
z-index:40}

@media(prefers-reduced-motion:reduce){
.fan-slot,.fan-float{
animation:none}
}

.loading{
position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:24px;background:transparent;z-index:5;padding:30px;text-align:center;font-size:18px;line-height:26px}
.pause{
position:absolute;inset:0;display:grid;place-items:center;background:#17191de8;z-index:10;font-size:18px;backdrop-filter:blur(8px)}

.sr-only{
position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}

@media(prefers-reduced-motion:reduce){
.card{
will-change:auto}
}

/* New, local-only flat card faces. Existing classic portraits keep their styling. */
.card[data-edition="prism"] .photo-window img{
filter:saturate(.92) contrast(1.025)}

.card[data-edition="prism"] .photo-window::after{
background:linear-gradient(180deg,#050b1000 48%,#080c1444 66%,#080c14d9 83%,#080c14fc 100%)}

.card[data-edition="prism"] .card-name{
bottom:9.2%;gap:2cqw}

.card[data-edition="prism"] .name-given{
color:var(--accent);letter-spacing:.19em}

.card[data-edition="prism"] .name-hero{
font-family:"22 UI Sans";letter-spacing:.018em;color:#f4f2ea}

/* Removed the extra inset frame and shadow; original photo-derived rim retained. */
.stage[data-phase="idle"] .welcome p{
display:none}

.stage[data-phase="idle"] .card-zone{
top:76px;height:332px}

.card.carousel-enter{
animation:carousel-in 700ms cubic-bezier(.22,.6,.25,1) both}

@keyframes carousel-in{
from{
opacity:.18;filter:drop-shadow(0 7px 9px #0003) brightness(.88)}
to{
opacity:1;filter:drop-shadow(0 7px 9px #0003) brightness(1)}
}

@media(prefers-reduced-motion:reduce){
.card.carousel-enter{
animation:none}
}

.card[data-edition="prism"] .photo-window img{
transform:scale(var(--portrait-zoom,1))}

.card[data-edition="prism"] .photo-window::before{
content:"";position:absolute;left:0;right:0;bottom:0;height:34%;z-index:1;pointer-events:none;background:repeating-linear-gradient(118deg,#bfcae40a 0px,#bfcae40a .65px,transparent 1px,transparent 6px);mask-image:linear-gradient(transparent,#0008 30%,#000 80%)}


/* The selected reference is a diagonal flat lay, not a single floating card. */
.flat-table{
position:absolute;left:0;top:0;width:390px;height:598px;overflow:hidden;pointer-events:none;isolation:isolate;background:transparent}

.flat-table::after{
content:"";position:absolute;inset:0;pointer-events:none;background:radial-gradient(ellipse 105px 44px at 50% 86%,#080d142b,transparent 100%)}

.flat-plane{
position:absolute;left:202px;top:229px;width:0;height:0;transform:scaleY(.81) rotate(32deg);transform-origin:0 0}

.flat-rail{
position:absolute;inset:0;will-change:transform}

.flat-slot{
position:absolute;width:195px;height:268.125px;filter:drop-shadow(0 5px 4px #0009);pointer-events:none}

.stage[data-phase="idle"] .flat-slot .card{
width:195px;filter:none;cursor:default;will-change:auto;transform:none!important}

.flat-slot .photo-window,.flat-slot .card-name{
transition:opacity 400ms ease}

.flat-slot[data-loaded="false"] .photo-window,.flat-slot[data-loaded="false"] .card-name{
opacity:0}

.stage[data-phase="idle"] > .card-zone{
display:none}

.stage:not([data-phase="idle"]) .flat-table{
display:none!important}

@media(prefers-reduced-motion:reduce){
.flat-rail{
will-change:auto}
.flat-slot .photo-window,.flat-slot .card-name{
transition:none}
}


@media(min-width:700px){
:root{
--scene-image:url("./assets/background-user-1532.webp")}
}


/* R23: graphite controls, cold-silver edges, narrow sports typography.
   Background, card typography/foil, layout, timing, rules and audio stay R22. */
.topbar{
color:var(--ui-ink);letter-spacing:.035em}

.choice{
font-size:20px;letter-spacing:.012em;border-radius:4px;box-shadow:inset 0 1px 0 #e0ebfa08,0 3px 8px #0003}

.choice-icon{
color:#b7c5d3}

.choice:disabled{
background:#0f1217;border-color:#303640;color:#a4adbb}

.choice:disabled .choice-icon{
color:#798594}

@media(hover:hover){
.choice.ready:hover{
background:#202732;border-color:#9cabbc}
}

.choice:active:not(:disabled){
background:#2a3543;border-color:#d1e6f5}

.choice:focus-visible{
outline-color:#d1e6f5}

.choice.correct:disabled{
background:#182630;border-color:#abcfe3;color:#eff9ff;box-shadow:inset 3px 0 0 #c9e8f8,inset 0 1px 0 #e9f5ff0d}

.choice.correct .choice-icon{
color:#d0edfc}

.choice.wrong:disabled{
background:#231c22;border-color:#b47d89;color:#f4e8ed;box-shadow:inset 3px 0 0 #dca9b5,inset 0 1px 0 #ffe9ed08}

.choice.wrong .choice-icon{
color:#e3acb8}

.stage[data-feedback="correct"] .feedback{
color:#d0edfc;letter-spacing:.025em}

.primary,.result .primary{
font-family:"22 UI Sans";font-size:24px;line-height:24px;font-style:italic;font-weight:700;letter-spacing:.055em;text-transform:uppercase;border-radius:4px;border:1px solid #8f9aa8;color:#f5f8fc;background:linear-gradient(156deg,#38434f 0%,#252d37 28%,#171d25 62%,#232c36 100%);box-shadow:inset 0 1px 0 #dce9f73d,inset 0 -1px 0 #02050b99,0 4px 12px #0005}

.primary:hover{
background:linear-gradient(156deg,#475565,#303b48 40%,#202a35);border-color:#c8d6e6}

.primary:active:not(:disabled){
opacity:1;background:#2b3948;border-color:#deeffc;box-shadow:inset 0 1px 4px #0008;color:#fff}

.primary:focus-visible{
outline-color:#d9ecfa}

.result-stat strong{
color:#eef3f8;font-weight:700}

.result-stat span{
color:var(--ui-muted);font-weight:700;letter-spacing:.03em}

.fan-slot:focus-visible{
outline-color:var(--ui-accent)}

.detail-close{
background:#111820ed;border:1px solid #697787;color:#eef5fb}

.loading,.pause{
font-family:"22 UI Sans";font-weight:700;color:var(--ui-muted)}

.pause{
background:#0a0e16e8;color:var(--ui-ink)}


/* R27: answers use the same Barlow Condensed bold italic face as Play.
   Approved primary buttons and selected graphite surfaces remain unchanged. */
.choice{
font-family:"22 UI Sans";font-style:italic;font-weight:700;font-size:22px;line-height:22px;letter-spacing:.02em;font-synthesis:none}

.choice.correct:disabled,.choice.wrong:disabled{
background:linear-gradient(156deg,#38434f 0%,#252d37 28%,#171d25 62%,#232c36 100%);border-color:#8f9aa8;color:#f5f8fc;box-shadow:inset 0 1px 0 #dce9f73d,inset 0 -1px 0 #02050b99,0 4px 12px #0005}

.choice.correct .choice-icon{
color:#d5e5ef}

.choice.wrong .choice-icon{
color:#e3acb8}


/* R28: all game lettering and numbers use the approved Play face.
   Size, spacing, alignment, casing and all non-typographic styling stay intact. */

/* R34: one blue-black / electric-lime theme, based on the three user references.
   The small ice-to-lilac lettering accent echoes the references; photographs,
   photo-sampled rims and foil keep their own approved colors. Geometry is fixed. */
:root{

  --scene-bg:linear-gradient(142deg,#193b85 0%,#0c1c3b 17%,#07101f 36%,#040910 62%,#02050a 100%);
  --choice-fill:linear-gradient(112deg,#15233b 0%,#0e1729 72%,#17192c 100%);
  --choice-border:#465a7b;--choice-ink:#edf4ff;
  --ui-ink:#edf4ff;--ui-muted:#a1b1cb;--ui-accent:#b4e80b;
  --action-fill:linear-gradient(112deg,#c6ef29 0%,#b4e80b 64%,#aada0b 100%);
  --action-ink:#111b05;--action-border:#d2f16c;
  --ice-lettering:linear-gradient(105deg,#e5f3ff 12%,#dcd4f3 66%,#efbfd9 100%);
  background:#02050a;
}

body{
background-color:#02050a;background-position:center}

.topbar{
color:var(--ui-ink)}

#round,.result-stat strong{
color:#e5f3ff;background-image:var(--ice-lettering);background-clip:text;-webkit-background-clip:text;-webkit-text-fill-color:transparent}

.choice{
background:var(--choice-fill);border-color:var(--choice-border);color:var(--choice-ink);box-shadow:inset 0 1px 0 #c8dbff0d,0 3px 8px #0003}

.choice-icon{
color:var(--ui-accent)}

.choice:disabled{
background:#0c1423;border-color:#354461;color:#a1b1cb}

.choice:disabled .choice-icon{
color:#8295b3}

@media(hover:hover){
.choice.ready:hover{
background:#1b2c43;border-color:#a9cd43}
}

.choice:active:not(:disabled){
background:#21362a;border-color:var(--action-border);color:#f4ffe6}

.choice:focus-visible{
outline-color:var(--ui-accent)}

.choice.correct:disabled{
background:var(--action-fill);border-color:var(--action-border);color:var(--action-ink);box-shadow:inset 0 1px 0 #eeffc77a,0 4px 12px #0004}

.choice.correct .choice-icon{
color:var(--action-ink)}

.choice.wrong:disabled{
background:linear-gradient(112deg,#241e34,#30243c);border-color:#cf9bbd;color:#f3ddeb;box-shadow:inset 0 1px 0 #f4d7ec19,0 4px 12px #0004}

.choice.wrong .choice-icon{
color:#edb8d8}

.primary,.result .primary{
background:var(--action-fill);border-color:var(--action-border);color:var(--action-ink);box-shadow:inset 0 1px 0 #f1ffd18c,0 4px 12px #0005}

.primary:hover{
background:linear-gradient(112deg,#d7f75a,#bff022);border-color:#e2ffa0;color:var(--action-ink)}

.primary:active:not(:disabled){
background:#abd90d;border-color:#d9f78d;color:#111b05;box-shadow:inset 0 2px 4px #51680755}

.primary:focus-visible{
outline-color:var(--ui-accent)}

.stage[data-feedback="correct"] .feedback{
color:#c5f032}

.result-stat strong{
color:var(--ui-ink)}

.result-stat span{
color:var(--ui-muted)}

.tile.tile-guide::after{
border-color:#def59e;background:linear-gradient(145deg,#18333c52,#26364d36);box-shadow:0 1px 5px #0b192d40,0 0 0 1px #8ea24966,inset 0 0 9px #f1ffd12e}

.tile:focus-visible::after{
border-color:#d7f58c}

.detail-close{
background:#101b2d;border-color:#788eaa;color:#eaf3ff}

.detail-close:active:not(:disabled){
background:#253923;color:#d6f667}

.loading{
color:var(--ui-muted)}

.pause{
background:#060e1aeb;color:var(--ui-ink)}


/* R37: shared cyan key / violet-pink fill, on a fine-grain dark surface.
   Scene color is rendered once over the full viewport; controls keep R35. */
:root{
--scene-bg:
 radial-gradient(ellipse 90% 64% at -8% 2%,#08758288 0%,#0856653b 40%,#08566500 76%),
 radial-gradient(ellipse 85% 72% at 108% -4%,#781c666b 0%,#4c17453b 42%,#4c174500 78%),
 radial-gradient(ellipse 70% 57% at 9% 71%,#5834a05c 0%,#3c246b26 48%,#3c246b00 78%),
 radial-gradient(ellipse 61% 34% at 58% 21%,#6975ab19 0%,#6975ab00 80%),
 linear-gradient(165deg,#0b1120 0%,#090b18 44%,#050711 100%);background:#050711}

body{
background-color:#050711;background-position:center}

body::before{
content:"";position:fixed;inset:0;background:url("./assets/scene-grain.svg") repeat;background-size:192px 192px;opacity:.32;mix-blend-mode:soft-light;pointer-events:none;z-index:0}

#viewport{
z-index:1}

.card{
filter:drop-shadow(2px 3px 2px #0008) drop-shadow(9px 16px 12px #01020b85)}

.fan-slot .card{
filter:drop-shadow(1px 2px 1px #0009) drop-shadow(4px 6px 3.5px #01020b66)}

.flat-slot{
filter:drop-shadow(5px 3px 2px #0009) drop-shadow(14px 6px 8px #01030c99)}

.stage[data-phase="idle"] .flat-slot .card{
filter:none}

.round-atmosphere{
position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:0}

/* Keep the existing subtle scene grain visible above the new colour field,
   but below the later #viewport stacking context and every card/UI pixel. */
body::before{
z-index:1}


/* R38: broad violet light spill; no isolated background light point.
   Silver-white specular peaks stay on card surfaces, not behind the UI. */
:root{
--scene-bg:
 radial-gradient(ellipse 280px 265px at calc(50% - 85px) 27%,#8550c9a3 0%,#6334aa73 28%,#50288636 56%,#50288600 88%),
 radial-gradient(ellipse 73% 62% at 74% -3%,#7145b67a 0%,#4c256333 43%,#4c256300 80%),
 radial-gradient(ellipse 56% 48% at 4% 78%,#753bd375 0%,#5e2d9a37 47%,#5e2d9a00 83%),
 radial-gradient(ellipse 42% 51% at 100% 29%,#6527573d 0%,#65275700 80%),
 linear-gradient(160deg,#11101b 0%,#0a0915 44%,#03060c 100%);background:#03060c}

body{
background-color:#03060c}

.card{
filter:drop-shadow(-2px -2px 3px #c0e8ff61) drop-shadow(3px -1px 5px #d8a7f03b) drop-shadow(7px 14px 11px #01020b80)}

.fan-slot .card{
filter:drop-shadow(-1px -1px 2px #c9eaff61) drop-shadow(2px 0 3px #d5a4ef37) drop-shadow(4px 6px 3.5px #01020b66)}

/* All 0–5 cards fit the existing track; allow only their light spill past it. */
.collection .fan-viewport{
overflow:visible}

.flat-slot{
filter:drop-shadow(-2px 0 3px #b8e6ff4f) drop-shadow(2px -1px 3px #dfb5f22b) drop-shadow(12px 6px 7px #01030c94)}

.stage[data-phase="idle"] .flat-slot .card{
filter:none}


/* R39: a luminous, broad studio wash. The bright source is outside the frame;
   the visible reflection has a wide plateau, never an isolated point light. */
:root{
--scene-bg:
 radial-gradient(ellipse 100% 67% at 68% -8%,#c4a8ffdb 0%,#a76be9c7 24%,#7847b876 52%,#59338100 88%),
 radial-gradient(ellipse 92% 58% at -22% 79%,#bf8bffe0 0%,#a158edba 24%,#7845b972 51%,#4f286c00 87%),
 radial-gradient(ellipse 82% 55% at 104% 30%,#82badc42 0%,#6c7bad24 43%,#6c7bad00 80%),
 linear-gradient(155deg,#12121d 0%,#100c1c 40%,#04060b 100%);background:#04060b}

body{
background-color:#04060b}

/* Lift exposure without putting a translucent white sheet over the portrait. */
.photo-window img{
filter:saturate(.86) contrast(1.015) brightness(1.08)}

.card{
filter:drop-shadow(-2px -2px 4px #d8efff80) drop-shadow(3px -1px 7px #cbb5f359) drop-shadow(7px 14px 11px #01020b80)}

.fan-slot .card{
filter:drop-shadow(-1px -1px 2.5px #d7eeff80) drop-shadow(2px 0 4px #d1b3ef4d) drop-shadow(4px 6px 3.5px #01020b66)}

.flat-slot{
filter:drop-shadow(-2px 0 3px #d0e8ff73) drop-shadow(2px -1px 4px #dfbff347) drop-shadow(12px 6px 7px #01030c94)}

.stage[data-phase="idle"] .flat-slot .card{
filter:none}


/* R42: one continuous wide glare field from lower-left through the card
   to upper-right. The other diagonal stays dark. Full-viewport mapping
   preserves the uninterrupted field across screen ratios. */
:root{
--scene-bg:url("./assets/scene-spectrum.svg");background:#050711}

body{
background-color:#050711;background-size:100% 100%;background-position:center}

.card{
filter:drop-shadow(2px -3px 4px #c3f4ff80) drop-shadow(-3px 4px 5px #d7a8d450) drop-shadow(8px 14px 11px #01020b85)}

.fan-slot .card{
filter:drop-shadow(1px -2px 2.5px #c3f4ff73) drop-shadow(-2px 2px 3px #d7a8d448) drop-shadow(4px 6px 3.5px #01020b66)}

.flat-slot{
filter:drop-shadow(2px -2px 3px #c3f4ff6b) drop-shadow(-3px 3px 4px #d7a8d448) drop-shadow(10px 8px 7px #01030c94)}

.stage[data-phase="idle"] .flat-slot .card{
filter:none}

/* Keep the small result labels legible over the continuous illuminated field. */
.result-stat span{
color:#b8c6da}

/* Keep replay directly reachable on narrow/short screens while the visible
   result group remains centered with equal card→stats→button spacing. */
.result .primary{
height:max(44px,calc(44px / var(--scale,1)))}


/* R45 LOCAL EXPERIMENT: reflected light originates on each card, with bounded
   scatter behind it. Geometry, controls, typography and photos remain R44. */
:root{
--scene-bg:#06090e;background:#06090e}

body{
background:#06090e}

body::before{
opacity:.07}

.reflected-air{
position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:0}

.reflection-anchor{
position:absolute;width:0;height:0;pointer-events:none;visibility:hidden}

.card{
filter:drop-shadow(5px 10px 9px #0008)}

.fan-slot .card{
filter:drop-shadow(3px 5px 4px #0007)}

.flat-slot{
filter:drop-shadow(8px 6px 6px #0008)}

.stage[data-phase="idle"] .flat-slot .card{
filter:none}


/* Keep the original animated card table; the native start button is now an invisible, accessible display-area target. */
.stage[data-phase="idle"] #welcome{
inset:0;z-index:4;margin:0;pointer-events:none}

.stage[data-phase="idle"] #welcome p{
display:none}

.stage[data-phase="idle"] #start{
position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;pointer-events:auto;touch-action:pan-y pinch-zoom}

.stage[data-phase="idle"] #start:focus-visible{
opacity:1;background:transparent;color:transparent;outline:2px solid #fff;outline-offset:-4px;border:0;box-shadow:none}


html:lang(ja) .choice{
font-size:16px;font-style:normal;letter-spacing:0}
html:lang(ja) .name-hero{
line-height:1.15;white-space:nowrap}


@font-face{
font-family:FloraJP;src:url("./assets/flora-jp.woff2");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}
body,button,input,textarea,select{
font-family:FloraJP,system-ui,sans-serif}
h1,h2,h3{
font-family:FloraJP,system-ui,sans-serif}
html[lang=ja]{
line-break:strict}
`;
const sceneMarkup = `<main id="viewport" aria-label="このサッカー選手はだれ？">
    <div id="stage" class="stage" data-phase="loading">
      <header class="topbar">
        <span id="round" aria-label="ラウンド"></span>
        <button id="sound" class="icon-button" type="button" aria-label="音を消す" aria-pressed="false">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4 6 8H3v8h3l5 4z"/><path class="sound-waves" d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/><path class="sound-off" d="m15 9 6 6m0-6-6 6"/></svg>
        </button>
      </header>
      <section id="flat-table" class="flat-table" aria-label="選手カード一覧のプレビュー" hidden><div class="flat-plane"><div class="flat-rail"></div></div></section>
      <div class="card-zone">
        <div id="card" class="card" aria-label="ホログラムの選手カード。ドラッグで傾けて、タップでパネルを開こう。">
          <div class="photo-window"><img id="photo" alt="当てる選手" draggable="false" hidden></div>
          <canvas id="foil" width="640" height="880" aria-hidden="true"></canvas>
          <div id="tiles" class="tiles" role="group" aria-label="パネル一覧"></div>
          <div id="card-name" class="card-name"></div>
        </div>
      </div>
      <section id="collection" class="collection" aria-label="正解した選手のカード" hidden>
        <div class="fan-viewport"><div class="fan-track"></div></div>
      </section>
      <div id="feedback" class="feedback" role="status" aria-live="polite"></div>
      <section id="choices" class="choices" aria-label="選手を選ぼう"></section>
      <section id="welcome" class="welcome" hidden>
        <p>パネルを開いて選手を当てよう！</p>
        <button id="start" type="button" class="primary">プレイ</button>
      </section>
      <section id="result" class="result" hidden>
        <h1 id="result-title"></h1>
        <div class="result-stats">
          <p class="result-stat"><strong id="score"></strong><span>点</span></p>
          <p class="result-stat"><strong id="found-count"></strong><span>人正解</span></p>
        </div>
        <button id="replay" type="button" class="primary">もう一度</button>
      </section>
      <section id="card-detail" class="card-detail" role="dialog" aria-modal="true" aria-label="選手カード" hidden>
        <button type="button" class="icon-button detail-close" aria-label="カードを閉じる"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
        <div class="detail-card-zone"><div class="card named">
          <div class="photo-window"><img alt="" draggable="false"></div>
          <canvas aria-hidden="true"></canvas><div class="card-name"></div>
        </div></div>
      </section>
      <div id="loading" class="loading" role="status"><span id="load-status">カードを準備中…</span><button id="retry" class="primary" type="button" hidden>再試行</button></div>
      <div id="pause" class="pause" hidden><span>一時停止中</span></div>
      <p id="announcement" class="sr-only" aria-live="polite"></p>
    </div>
  </main>`;
const labelKeys = {
  "このサッカー選手はだれ？": "GAME_TITLE"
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
    "lang": "ja"
  })) document.documentElement.setAttribute(key, value);
  for (const [key, value] of Object.entries({})) document.body.setAttribute(key, value);
  document.title = textSettings.GAME_TITLE || "このサッカー選手はだれ？";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);

  // gameModules
  await async function startGame() {
    // rules.mjs
    var TILE_COUNT = 16;
    var ROUND_COUNT = 5;
    function shuffled(items, random = Math.random) {
      const out = [...items];
      for (let i = out.length - 1; i > 0; --i) {
        const j = Math.floor(random() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    }
    function newGame(rounds2, random = Math.random) {
      if (rounds2.length !== ROUND_COUNT) throw new Error("Exactly five player cards are required.");
      return {
        phase: "playing",
        round: 0,
        score: 0,
        revealed: [],
        feedback: null,
        selected: null,
        matched: 0,
        fewest: null,
        answers: Array(ROUND_COUNT).fill(null),
        rounds: rounds2.map(r => ({
          ...r,
          options: shuffled(r.options, random)
        }))
      };
    }
    function reveal(state2, tile) {
      if (state2.phase !== "playing" || state2.feedback || !Number.isInteger(tile) || tile < 0 || tile >= TILE_COUNT || state2.revealed.includes(tile)) return state2;
      return {
        ...state2,
        revealed: [...state2.revealed, tile]
      };
    }
    function guess(state2, answer) {
      if (state2.phase !== "playing" || state2.feedback || state2.answers[state2.round] !== null || !state2.revealed.length || !state2.rounds[state2.round].options.includes(answer)) return state2;
      const correct = answer === state2.rounds[state2.round].correct;
      const points = correct ? TILE_COUNT - state2.revealed.length : 0;
      const answers = [...state2.answers];
      answers[state2.round] = {
        answer,
        correct,
        points
      };
      return {
        ...state2,
        selected: answer,
        feedback: correct ? "correct" : "wrong",
        answers,
        score: state2.score + points,
        matched: state2.matched + Number(correct),
        fewest: correct ? Math.min(state2.fewest ?? TILE_COUNT, state2.revealed.length) : state2.fewest
      };
    }
    function settle(state2) {
      if (state2.phase !== "playing" || !state2.feedback) return state2;
      if (state2.round === ROUND_COUNT - 1) {
        return {
          ...state2,
          phase: "end",
          won: state2.matched === ROUND_COUNT,
          feedback: null
        };
      }
      return {
        ...state2,
        round: state2.round + 1,
        revealed: [],
        feedback: null,
        selected: null
      };
    }
    function isTileTap({
      distance,
      elapsed,
      cancelled,
      inside
    }) {
      return !cancelled && inside && distance <= 8 && elapsed <= 600;
    }

    // scene-light.mjs
    function sceneLightAxes() {
      const w = Math.min(innerWidth, innerHeight * 0.75),
        h = Math.min(innerHeight, w * 1.55);
      const cx = innerWidth * 0.5,
        cy = innerHeight * 0.43;
      const length = Math.hypot(w * 0.68, h * 0.7),
        dx = w * 0.68 / length,
        dy = -h * 0.7 / length;
      const nx = -dy,
        ny = dx,
        span2 = w * 1.3,
        reach = h * 0.6;
      return {
        across: [cx - nx * span2 / 2, cy - ny * span2 / 2, cx + nx * span2 / 2, cy + ny * span2 / 2],
        along: [cx + dx * reach, cy + dy * reach, cx - dx * reach, cy - dy * reach]
      };
    }
    function lightGradient(c2, axis, stops) {
      const g = c2.createLinearGradient(...axis);
      for (const [at, color] of stops) g.addColorStop(at, color);
      return g;
    }

    // round-atmosphere.mjs
    var rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
    var definition = (name, ...hex) => ({
      name,
      colors: hex.map(rgb)
    });
    var ROUND_ATMOSPHERES = {
      "original-1": definition("Rose / Amethyst", "#100817", "#080d1a", "#414eac", "#bb4d98", "#7c4ce0"),
      "original-2": definition("Glacier / Teal", "#06151b", "#080b1d", "#197d95", "#49b3bd", "#5b64c6"),
      "original-3": definition("Cobalt / Violet", "#090e22", "#0e081a", "#3f65d1", "#8970de", "#b34cb9"),
      "original-4": definition("Orchid / Sapphire", "#11091e", "#080c20", "#384bb5", "#b74ca4", "#666ae0"),
      "original-5": definition("Jade / Azure", "#061612", "#080e20", "#217d77", "#65ae92", "#387fc5"),
      "haaland-prism": definition("Copper / Iris", "#1b0c12", "#090c1c", "#814666", "#c07866", "#7464c8"),
      "salah-prism": definition("Garnet / Amber", "#1a0814", "#110d19", "#9c325c", "#cd7168", "#ad8852"),
      "kane-prism": definition("Cerulean / Ice", "#061122", "#0b0c20", "#287ebc", "#71b3ce", "#7163ce"),
      "de-bruyne-prism": definition("Petrol / Silver Blue", "#06141c", "#080c1a", "#277c91", "#81a6c4", "#5674cb"),
      "bellingham-prism": definition("Royal Blue / Lavender", "#090d20", "#0f091b", "#405ab5", "#9a80dc", "#bb6baf"),
      "son-prism": definition("Lilac / Aquamarine", "#100c21", "#06151b", "#456db4", "#a67de0", "#4babb9"),
      "lewandowski-prism": definition("Crimson / Champagne", "#1a0a14", "#100d1b", "#a54867", "#c59373", "#8359b7"),
      "benzema-prism": definition("Bronze / Lilac", "#19120b", "#100b1b", "#93724d", "#c8a46e", "#a172c0"),
      "vinicius-prism": definition("Citron / Lagoon", "#0c1716", "#0d1120", "#3a9297", "#b3bc78", "#5484c0"),
      "saka-prism": definition("Emerald / Periwinkle", "#081714", "#090f20", "#369b83", "#88ba91", "#6b7bd2"),
      "griezmann-prism": definition("Arctic Blue / Iris", "#081222", "#100a20", "#397fc3", "#7ca3e1", "#9b64ca"),
      "yamal-prism": definition("Olive Gold / Peacock", "#171509", "#07171c", "#6d946b", "#c6b36d", "#3b99aa")
    };
    var DEFAULT = "son-prism";
    var DURATION = 1e3;
    var instance = null;
    var mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
    var css = (v, a = 1) => `rgba(${v.map(n => Math.round(n)).join(",")},${a})`;
    function atmosphereAirStops() {
      const c2 = instance?.current || ROUND_ATMOSPHERES[DEFAULT].colors;
      return [[0, css(c2[2])], [0.25, css(mix(c2[2], c2[3], 0.28))], [0.47, css(c2[3])], [0.72, css(mix(c2[3], c2[4], 0.55))], [1, css(c2[4])]];
    }
    var RoundAtmosphere = class {
      constructor() {
        this.canvas = document.createElement("canvas");
        this.canvas.className = "round-atmosphere";
        this.canvas.setAttribute("aria-hidden", "true");
        this.canvas.dataset.theme = DEFAULT;
        surface.insertBefore(this.canvas, surface.firstChild);
        this.ctx = this.canvas.getContext("2d", {
          alpha: false
        });
        this.current = ROUND_ATMOSPHERES[DEFAULT].colors.map(x => [...x]);
        this.id = DEFAULT;
        this.frames = 0;
        this.totalMs = 0;
        this.maxMs = 0;
        this.transitions = 0;
        this.raf = null;
        this.reduced = matchMedia("(prefers-reduced-motion: reduce)");
        this.stage = document.getElementById("stage");
        this.resize = () => {
          this.dpr = Math.min(devicePixelRatio || 1, 1.5);
          this.canvas.width = Math.round(innerWidth * this.dpr);
          this.canvas.height = Math.round(innerHeight * this.dpr);
          this.draw();
        };
        this.resize();
        window.addEventListener("resize", this.resize);
        this.observer = new MutationObserver(() => this.sync());
        this.observer.observe(this.stage, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ["data-phase", "data-card-id", "hidden"]
        });
        this.reduced.addEventListener("change", () => {
          if (this.reduced.matches && this.target) {
            this.current = this.target;
            this.target = null;
            cancelAnimationFrame(this.raf);
            this.raf = null;
            this.draw();
          }
        });
        document.addEventListener("visibilitychange", () => {
          if (document.hidden) {
            cancelAnimationFrame(this.raf);
            this.raf = null;
          } else if (this.target) this.wake();
        });
        window.addEventListener("pagehide", () => {
          cancelAnimationFrame(this.raf);
          this.raf = null;
        });
        window.addEventListener("pageshow", () => {
          this.sync();
          if (this.target) this.wake();
        });
        this.sync();
      }
      sync() {
        const phase = this.stage.dataset.phase,
          detail = document.getElementById("card-detail");
        let card2;
        if (!detail.hidden) card2 = detail.querySelector(".card");else if (phase === "end") card2 = document.querySelector(".fan-slot .card") || document.getElementById("card");else if (phase !== "idle") card2 = document.getElementById("card");
        const id = card2?.dataset.cardId || DEFAULT;
        if (id === this.id || !ROUND_ATMOSPHERES[id]) return;
        this.from = this.current.map(x => [...x]);
        this.target = ROUND_ATMOSPHERES[id].colors;
        this.id = id;
        this.start = performance.now();
        this.transitions++;
        this.canvas.dataset.theme = id;
        if (this.reduced.matches) {
          this.current = this.target;
          this.target = null;
          this.draw();
        } else this.wake();
      }
      wake() {
        if (this.raf === null && !document.hidden) this.raf = requestAnimationFrame(t => this.frame(t));
      }
      frame(t) {
        this.raf = null;
        if (!this.target) return;
        const p = Math.min(1, (t - this.start) / DURATION),
          ease = p * p * (3 - 2 * p);
        this.current = this.from.map((c2, i) => mix(c2, this.target[i], ease));
        this.draw();
        if (p < 1) this.wake();else this.target = null;
      }
      draw() {
        const begin = performance.now(),
          c2 = this.ctx,
          w = innerWidth,
          h = innerHeight,
          [dark, shadow, cool, key, edge] = this.current;
        c2.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        c2.globalCompositeOperation = "source-over";
        let g = c2.createLinearGradient(0, 0, w, h);
        g.addColorStop(0, css(dark));
        g.addColorStop(0.55, css(mix(dark, shadow, 0.45)));
        g.addColorStop(1, css(shadow));
        c2.fillStyle = g;
        c2.fillRect(0, 0, w, h);
        const len = Math.hypot(w * 0.74, h * 0.84),
          nx = h * 0.84 / len,
          ny = w * 0.74 / len,
          span2 = w * 1.18,
          cx = w * 0.5,
          cy = h * 0.42;
        g = c2.createLinearGradient(cx - nx * span2 / 2, cy - ny * span2 / 2, cx + nx * span2 / 2, cy + ny * span2 / 2);
        for (const [p, col, a] of [[0, cool, 0.08], [0.16, cool, 0.42], [0.32, cool, 0.78], [0.46, key, 0.76], [0.61, edge, 0.64], [0.78, edge, 0.29], [1, shadow, 0.08]]) g.addColorStop(p, css(col, a));
        c2.fillStyle = g;
        c2.fillRect(0, 0, w, h);
        g = c2.createLinearGradient(w * 0.94, h * 0.04, w * 0.06, h * 0.98);
        g.addColorStop(0, "#0307110d");
        g.addColorStop(0.4, "#03071122");
        g.addColorStop(1, "#0307118a");
        c2.fillStyle = g;
        c2.fillRect(0, 0, w, h);
        const r = this.stage.getBoundingClientRect(),
          negative = mix(dark, shadow, 0.62);
        g = c2.createLinearGradient(r.left, 0, r.right, 0);
        for (const [p, a] of [[0, 0.86], [0.12, 0.5], [0.24, 0.08], [0.35, 0], [0.65, 0], [0.76, 0.08], [0.88, 0.5], [1, 0.86]]) g.addColorStop(p, css(negative, a));
        c2.fillStyle = g;
        c2.fillRect(0, 0, w, h);
        g = c2.createLinearGradient(0, r.top, 0, r.bottom);
        for (const [p, a] of [[0, 0.9], [0.1, 0.38], [0.24, 0], [0.5, 0.03], [0.6, 0.38], [0.68, 0.82], [0.78, 0.97], [1, 0.99]]) g.addColorStop(p, css(negative, a));
        c2.fillStyle = g;
        c2.fillRect(0, 0, w, h);
        const ms = performance.now() - begin;
        this.frames++;
        this.totalMs += ms;
        this.maxMs = Math.max(ms, this.maxMs);
      }
    };
    function ensureRoundAtmosphere() {
      if (!instance) instance = new RoundAtmosphere();
      return instance;
    }

    // reflection-scene.mjs
    var sources = /* @__PURE__ */new Map();
    var textures = /* @__PURE__ */new Map();
    var scene = null;
    var isPaused = stage2 => stage2.dataset.paused === "true" && stage2.dataset.phase !== "idle";
    var metrics = {
      frames: 0,
      totalMs: 0,
      maxMs: 0,
      visibleSources: 0,
      emissions: 0,
      textureBuilds: 0,
      textureBuildMs: 0,
      lightRefreshes: 0
    };
    function hash(text) {
      let h = 2166136261;
      for (const c2 of text) h = Math.imul(h ^ c2.charCodeAt(0), 16777619);
      return h >>> 0;
    }
    function airTexture(id) {
      if (textures.has(id)) return textures.get(id);
      const begin = performance.now(),
        w = 256,
        h = 320,
        canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d"),
        pixels = ctx.createImageData(w, h);
      let state2 = hash(id);
      const random = () => (state2 = Math.imul(state2, 1664525) + 1013904223 >>> 0) / 4294967296;
      const phase = random() * Math.PI * 2,
        spreadPhase = random() * Math.PI * 2,
        cx = 0.32 + random() * 0.36,
        cy = 0.25 + random() * 0.4;
      const cool = [123, 190, 209],
        rose = [203, 153, 174],
        silver = [162, 181, 199];
      const hues = [[110, 175, 229], [187, 154, 216], [221, 149, 181], [122, 188, 163]];
      const luminance = rgb2 => rgb2[0] * 0.2126 + rgb2[1] * 0.7152 + rgb2[2] * 0.0722;
      const oldLight = [luminance(cool), luminance(rose), luminance(silver)],
        hueLight = hues.map(luminance);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const u = -0.85 + (x + 0.5) / w * 2.7,
          v = -0.65 + (y + 0.5) / h * 2.3;
        if (u > 0.06 && u < 0.94 && v > 0.05 && v < 0.95) continue;
        const dx = Math.max(-u, u - 1, 0),
          dy = Math.max(-v, v - 1, 0) * 1.36,
          d = Math.hypot(dx, dy);
        const angle2 = Math.atan2((v - cy) * 1.36, u - cx);
        const spread = 0.32 + 0.09 * Math.cos(angle2 - spreadPhase) + 0.025 * Math.sin(angle2 * 2 + phase);
        const direction = 0.56 + 0.19 * Math.cos(angle2 - phase) + 0.07 * Math.sin(angle2 * 2 + spreadPhase);
        const boundary = Math.min(x / (w * 0.18), (w - 1 - x) / (w * 0.18), y / (h * 0.18), (h - 1 - y) / (h * 0.18), 1);
        const taper = Math.max(0, boundary),
          fade = taper * taper * (3 - 2 * taper);
        const density = Math.exp(-Math.pow(d / spread, 1.35)) * direction * fade;
        const colorMix = 0.5 + 0.38 * Math.sin(angle2 + phase * 0.7) + 0.08 * Math.sin(v * 2.2 + spreadPhase);
        const neutral2 = 0.24 + 0.12 * Math.sin(u * 1.6 + v * 1.3 + phase);
        const noise = random(),
          grain = 0;
        const i = (y * w + x) * 4;
        const position = Math.max(0, Math.min(1, colorMix)) * 3,
          segment = Math.min(2, Math.floor(position));
        const fraction = position - segment,
          mix2 = fraction * fraction * (3 - 2 * fraction);
        const oldL = (oldLight[0] * (1 - colorMix) + oldLight[1] * colorMix) * (1 - neutral2) + oldLight[2] * neutral2;
        const preserveLightness = oldL / (hueLight[segment] * (1 - mix2) + hueLight[segment + 1] * mix2);
        for (let channel = 0; channel < 3; channel++) pixels.data[i + channel] = (hues[segment][channel] * (1 - mix2) + hues[segment + 1][channel] * mix2) * preserveLightness;
        const alpha = Math.max(0, density * (104 + grain) / 255);
        pixels.data[i + 3] = Math.round(Math.min(1, alpha * (0.45 + alpha * 4)) * 255);
      }
      ctx.putImageData(pixels, 0, 0);
      textures.set(id, canvas);
      metrics.textureBuilds++;
      metrics.textureBuildMs += performance.now() - begin;
      return canvas;
    }
    var ReflectionScene = class {
      constructor() {
        ensureRoundAtmosphere();
        this.canvas = document.createElement("canvas");
        this.canvas.className = "reflected-air";
        this.canvas.setAttribute("aria-hidden", "true");
        surface.insertBefore(this.canvas, document.getElementById("viewport"));
        this.ctx = this.canvas.getContext("2d");
        this.reduced = matchMedia("(prefers-reduced-motion: reduce)");
        this.raf = null;
        this.last = -Infinity;
        this.dirty = true;
        this.resize = () => {
          this.viewportRevision = (this.viewportRevision || 0) + 1;
          this.dpr = Math.min(1.5, devicePixelRatio || 1);
          this.canvas.width = Math.round(innerWidth * this.dpr);
          this.canvas.height = Math.round(innerHeight * this.dpr);
          this.dirty = true;
          this.wake();
        };
        window.addEventListener("resize", this.resize);
        this.resize();
        this.observer = new MutationObserver(() => {
          this.dirty = true;
          this.wake();
        });
        this.observer.observe(document.getElementById("stage"), {
          attributes: true,
          attributeFilter: ["data-phase", "data-paused", "hidden"],
          subtree: true,
          childList: true
        });
        this.reduced.addEventListener("change", () => {
          this.dirty = true;
          this.wake();
        });
        document.addEventListener("visibilitychange", () => {
          if (document.hidden) {
            cancelAnimationFrame(this.raf);
            this.raf = null;
          } else {
            this.dirty = true;
            this.wake();
          }
        });
        window.addEventListener("pagehide", () => {
          cancelAnimationFrame(this.raf);
          this.raf = null;
        });
        window.addEventListener("pageshow", () => {
          this.dirty = true;
          this.wake();
        });
      }
      wake() {
        if (this.raf === null && !document.hidden) this.raf = requestAnimationFrame(t => this.frame(t));
      }
      frame(t) {
        this.raf = null;
        if (document.hidden) return;
        const paused2 = isPaused(document.getElementById("stage"));
        if ((this.reduced.matches || paused2) && this.dirty || t - this.last >= 33) {
          this.draw();
          this.last = t;
          this.dirty = this.pendingTextures;
        }
        if (!paused2 && (this.pendingTextures || !this.reduced.matches && metrics.visibleSources > 0)) this.wake();
      }
      draw() {
        const begin = performance.now(),
          stage2 = document.getElementById("stage"),
          phase = stage2.dataset.phase;
        const detail = !document.getElementById("card-detail").hidden,
          loading = !document.getElementById("loading").hidden;
        const list = [];
        for (const [card2, s2] of sources) {
          if (!card2.isConnected) {
            sources.delete(card2);
            continue;
          }
          if (loading || isPaused(stage2)) continue;
          if (detail ? !s2.detail : s2.detail) continue;
          if (!detail && (phase === "idle" ? !s2.table : phase === "end" ? !s2.fan : s2.table || s2.fan)) continue;
          if (s2.table && (s2.slot.hidden || s2.slot.dataset.loaded !== "true")) continue;
          const r = card2.getBoundingClientRect();
          if (!r.width || r.right < 0 || r.left > innerWidth || r.bottom < 0 || r.top > innerHeight) continue;
          const opacity = s2.fan ? Number(getComputedStyle(card2.closest(".fan-slot")).opacity) : 1;
          list.push({
            s: s2,
            r,
            opacity,
            d: Math.hypot(r.x + r.width / 2 - innerWidth / 2, r.y + r.height / 2 - innerHeight * 0.42)
          });
        }
        list.sort((a, b) => a.d - b.d);
        const active = list.slice(0, 8),
          c2 = this.ctx;
        c2.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        c2.clearRect(0, 0, innerWidth, innerHeight);
        c2.globalCompositeOperation = "screen";
        let emissions = 0,
          built = false;
        this.pendingTextures = false;
        for (const {
          s: s2,
          opacity
        } of active) {
          let texture = textures.get(s2.id);
          if (!texture) {
            if (built) {
              this.pendingTextures = true;
              continue;
            }
            texture = airTexture(s2.id);
            built = true;
          }
          const [tl, tr, bl] = s2.markers.map(m => m.getBoundingClientRect());
          const basis = [tl.x, tl.y, tr.x, tr.y, bl.x, bl.y];
          if (s2.viewportRevision !== this.viewportRevision || s2.fan && (!s2.basis || basis.some((v, i) => Math.abs(v - s2.basis[i]) > 1.5))) {
            s2.basis = basis;
            s2.viewportRevision = this.viewportRevision;
            s2.refresh?.();
            metrics.lightRefreshes++;
          }
          const density = s2.fan ? Math.pow(Math.max(1, active.length), -0.48) : 1;
          c2.save();
          c2.transform(tr.x - tl.x, tr.y - tl.y, bl.x - tl.x, bl.y - tl.y, tl.x, tl.y);
          c2.globalAlpha = s2.amount * (s2.table ? 0.42 : 1) * density * opacity;
          c2.drawImage(texture, -0.85, -0.65, 2.7, 2.3);
          emissions++;
          c2.restore();
        }
        const light = sceneLightAxes();
        c2.globalAlpha = 1;
        c2.globalCompositeOperation = "source-in";
        c2.fillStyle = lightGradient(c2, light.across, atmosphereAirStops());
        c2.fillRect(0, 0, innerWidth, innerHeight);
        c2.globalCompositeOperation = "destination-in";
        c2.fillStyle = lightGradient(c2, light.along, [[0, "#ffffffff"], [0.35, "#fffffff5"], [0.75, "#ffffffe3"], [1, "#ffffffd4"]]);
        c2.fillRect(0, 0, innerWidth, innerHeight);
        c2.globalCompositeOperation = "source-over";
        const dt = performance.now() - begin;
        metrics.frames++;
        metrics.totalMs += dt;
        metrics.maxMs = Math.max(metrics.maxMs, dt);
        metrics.visibleSources = active.length;
        metrics.emissions = emissions;
      }
    };
    function syncReflection(card2, x, y, table2, amount, refresh) {
      if (!document.getElementById("stage")) return;
      if (!scene) scene = new ReflectionScene();
      let s2 = sources.get(card2);
      if (!s2) {
        const markers = [[0, 0], [100, 0], [0, 100]].map(([left, top]) => {
          const m = document.createElement("i");
          m.className = "reflection-anchor";
          m.setAttribute("aria-hidden", "true");
          m.style.left = left + "%";
          m.style.top = top + "%";
          card2.append(m);
          return m;
        });
        s2 = {
          markers,
          table: table2,
          slot: card2.closest(".flat-slot"),
          fan: !!card2.closest(".fan-slot"),
          detail: !!card2.closest("#card-detail")
        };
        sources.set(card2, s2);
      }
      s2.id = card2.dataset.cardId || "foil";
      s2.amount = 0.35 + amount * 0.65;
      if (refresh) s2.refresh = refresh;
      scene.dirty = true;
      scene.wake();
    }
    function releaseReflection(card2) {
      const s2 = sources.get(card2);
      s2?.markers.forEach(m => m.remove());
      sources.delete(card2);
      if (scene) {
        scene.dirty = true;
        scene.wake();
      }
    }

    // reveal-motion.mjs
    var REVEAL_DURATION = {
      tile: 720,
      card: 2500
    };
    var clamp = value => Math.max(0, Math.min(1, value));
    var smooth = value => value * value * value * (value * (value * 6 - 15) + 10);
    var neutral = {
      x: -0.12,
      y: 0.05,
      scale: 1,
      lift: 0
    };
    function revealPose(elapsed, kind = "tile", from = neutral) {
      const full = kind === "card",
        p = clamp(elapsed / REVEAL_DURATION[kind]);
      if (p === 1) return {
        ...neutral,
        progress: 1,
        glow: 0,
        done: true
      };
      const keys = full ? [[0, from], [0.24, {
        x: -1.65,
        y: 0.28,
        scale: 1.02,
        lift: -2
      }], [0.67, {
        x: 1.5,
        y: -0.2,
        scale: 1.02,
        lift: -2
      }], [0.93, neutral], [1, neutral]] : [[0, from], [0.24, {
        x: -0.85,
        y: 0.2,
        scale: 1.01,
        lift: -1
      }], [0.62, {
        x: 0.75,
        y: -0.12,
        scale: 1.01,
        lift: -1
      }], [1, neutral]];
      let index = 1;
      while (index < keys.length - 1 && p > keys[index][0]) index++;
      const [start2, a] = keys[index - 1],
        [end, b] = keys[index];
      const t = smooth((p - start2) / (end - start2));
      const pose = Object.fromEntries(["x", "y", "scale", "lift"].map(key => [key, a[key] + (b[key] - a[key]) * t]));
      return {
        ...pose,
        progress: p,
        glow: Math.sin(p * Math.PI) * (full ? 0.16 : 0.08),
        done: p === 1
      };
    }

    // surface-light.mjs
    function reflectionAnchors(x, y, table2 = false) {
      return [{
        u: 0.77 + x * 0.1,
        v: 0.035 + y * 0.045,
        color: "cool",
        power: 0.84 + x * 0.12
      }, {
        u: 0.025 + x * 0.035,
        v: 0.31 - y * 0.12,
        color: "warm",
        power: 0.62 - x * 0.1
      }];
    }
    function lobe(c2, cx, cy, rx, ry, stops) {
      c2.save();
      c2.translate(cx, cy);
      c2.scale(rx, ry);
      const g = c2.createRadialGradient(0, 0, 0, 0, 0, 1);
      for (const [at, color] of stops) g.addColorStop(at, color);
      c2.fillStyle = g;
      c2.fillRect(-1, -1, 2, 2);
      c2.restore();
    }
    function drawRimEnvironment(c2, x, y, W3, H3, table2 = false) {
      for (const p of reflectionAnchors(x, y, table2)) {
        const cool = p.color === "cool";
        lobe(c2, p.u * W3, p.v * H3, W3 * (cool ? 0.36 : 0.2), H3 * (cool ? 0.17 : 0.23), [[0, "#f8ffffe6"], [0.12, cool ? "#e5fcffe0" : "#ffedf2d6"], [0.34, cool ? "#a4e6f6ae" : "#e8b3c99e"], [0.65, cool ? "#91b8cf38" : "#c68ea831"], [1, "#ffffff00"]]);
      }
    }
    function drawFaceEnvironment(c2, x, y, W3, H3, table2 = false) {
      for (const p of reflectionAnchors(x, y, table2)) {
        const cool = p.color === "cool";
        lobe(c2, p.u * W3, p.v * H3, W3 * (cool ? 0.31 : 0.22), H3 * (cool ? 0.18 : 0.24), [[0, cool ? "#edffff91" : "#fff1f47c"], [0.12, cool ? "#dff8ff73" : "#ffe1ec5e"], [0.37, cool ? "#b5e9f63a" : "#eab7ce2d"], [0.7, cool ? "#9bc9de0b" : "#d8a5ba09"], [1, "#ffffff00"]]);
      }
    }
    function environmentBevel(c2, W3, H3) {
      const g = c2.createLinearGradient(0, H3, W3, 0);
      [[0, "#9f9eaa"], [0.25, "#bfadc1"], [0.46, "#8c95a5"], [0.72, "#adcad4"], [0.9, "#e8faff"], [1, "#b7cbd4"]].forEach(([t, color]) => g.addColorStop(t, color));
      return g;
    }

    // face-foil.js
    var FaceFoil = class {
      constructor(width, height, dpr, relief, ink) {
        this.width = width;
        this.height = height;
        this.dpr = dpr;
        this.relief = relief;
        this.ink = ink;
        this.canvas = document.createElement("canvas");
        this.canvas.width = width * dpr;
        this.canvas.height = height * dpr;
        this.ctx = this.canvas.getContext("2d");
        this.etch = document.createElement("canvas");
        this.etch.width = width * dpr;
        this.etch.height = height * dpr;
        this.etchCtx = this.etch.getContext("2d");
      }
      spectrum(c2, x, y) {
        const g = c2.createLinearGradient(-125 + x * 105, -80 + y * 80, 440 + x * 105, 410 + y * 80);
        const colors = ["#4986f8", "#b154e8", "#ee8c9e", "#efd371", "#72d8b3", "#53b5d3", "#787ae0", "#d082bc", "#d7a04a"];
        colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
        return g;
      }
      render(x, y, table2 = false) {
        const c2 = this.ctx,
          W3 = this.width,
          H3 = this.height,
          dpr = this.dpr;
        c2.setTransform(dpr, 0, 0, dpr, 0, 0);
        c2.clearRect(0, 0, W3, H3);
        const tilt = Math.min(1, Math.hypot(x, y) / 1.65);
        c2.fillStyle = this.spectrum(c2, x, y);
        c2.globalAlpha = 6e-3 + tilt * 6e-3;
        c2.fillRect(0, 0, W3, H3);
        const center = 145 + x * 105 + y * 50;
        const band = c2.createLinearGradient(center - 90, 20, center + 95, 125);
        [[0, "#87dfe600"], [0.2, "#23c7d94d"], [0.38, "#606eff66"], [0.51, "#b34de473"], [0.64, "#ed76aa66"], [0.79, "#e9b7584d"], [1, "#e4f2c300"]].forEach(([p, color]) => band.addColorStop(p, color));
        c2.globalAlpha = 0.08 + tilt * 0.18;
        c2.fillStyle = band;
        c2.fillRect(0, 0, W3, H3);
        const e = this.etchCtx;
        e.setTransform(dpr, 0, 0, dpr, 0, 0);
        e.clearRect(0, 0, W3, H3);
        e.globalCompositeOperation = "source-over";
        e.drawImage(this.relief, 0, 0, W3, H3);
        e.globalCompositeOperation = "source-in";
        e.fillStyle = this.spectrum(e, x, y);
        e.fillRect(0, 0, W3, H3);
        e.globalCompositeOperation = "destination-in";
        const etchLight = e.createLinearGradient(center - 100, 20, center + 105, 125);
        [[0, "#ffffff12"], [0.22, "#ffffff35"], [0.5, "#ffffff"], [0.78, "#ffffff35"], [1, "#ffffff12"]].forEach(([p, color]) => etchLight.addColorStop(p, color));
        e.fillStyle = etchLight;
        e.fillRect(0, 0, W3, H3);
        e.globalCompositeOperation = "source-over";
        c2.globalAlpha = 0.025 + tilt * 0.055;
        c2.drawImage(this.etch, 0.25 + x * 0.3, 0.25 + y * 0.3, W3, H3);
        c2.globalAlpha = 9e-3;
        c2.drawImage(this.ink, -0.22 - x * 0.18, -0.22 - y * 0.18, W3, H3);
        const gloss = c2.createLinearGradient(center - 70, 20, center + 75, 102);
        [[0, "#ffffff00"], [0.35, "#ffffff00"], [0.47, "#f6faff0a"], [0.53, "#ffffff38"], [0.59, "#fffaf50a"], [0.7, "#ffffff00"], [1, "#ffffff00"]].forEach(([p, color]) => gloss.addColorStop(p, color));
        c2.globalAlpha = 0.06 + tilt * 0.3;
        c2.fillStyle = gloss;
        c2.fillRect(0, 0, W3, H3);
        c2.globalAlpha = 1;
        drawFaceEnvironment(c2, x, y, W3, H3, table2);
        return this.canvas;
      }
    };

    // photo-palettes.mjs
    var PHOTO_PALETTES = {
      "original-1": {
        "primary": "#ecb4c5",
        "secondary": "#8fd5fe"
      },
      "original-2": {
        "primary": "#87bfc9",
        "secondary": "#03446c"
      },
      "original-3": {
        "primary": "#3e485d",
        "secondary": "#bcdd87"
      },
      "original-4": {
        "primary": "#24357d",
        "secondary": "#9c1040"
      },
      "original-5": {
        "primary": "#0558c0",
        "secondary": "#82b052"
      },
      "haaland-prism": {
        "primary": "#991512",
        "secondary": "#2d3b58"
      },
      "salah-prism": {
        "primary": "#7e131a",
        "secondary": "#cbdb5d"
      },
      "kane-prism": {
        "primary": "#023597",
        "secondary": "#0387be"
      },
      "de-bruyne-prism": {
        "primary": "#1f353f",
        "secondary": "#5f7996"
      },
      "bellingham-prism": {
        "primary": "#2a5092",
        "secondary": "#2c3047"
      },
      "son-prism": {
        "primary": "#cdd2e9",
        "secondary": "#884541"
      },
      "lewandowski-prism": {
        "primary": "#9f030c",
        "secondary": "#e2c404"
      },
      "benzema-prism": {
        "primary": "#b59601",
        "secondary": "#edb068"
      },
      "vinicius-prism": {
        "primary": "#f4ea9e",
        "secondary": "#016e95"
      },
      "saka-prism": {
        "primary": "#cbde70",
        "secondary": "#143155"
      },
      "griezmann-prism": {
        "primary": "#5a96f8",
        "secondary": "#356982"
      },
      "yamal-prism": {
        "primary": "#f9d350",
        "secondary": "#8cad4c"
      }
    };

    // photo-rim.mjs
    var RIM_STUDY = /* @__PURE__ */new Set(["original-1", "original-2", "salah-prism", "benzema-prism", "griezmann-prism"]);
    function hsl(hex) {
      const [r, g, b] = hex.match(/[a-f\d]{2}/gi).map(v => parseInt(v, 16) / 255);
      const max = Math.max(r, g, b),
        min = Math.min(r, g, b),
        d = max - min,
        l = (max + min) / 2;
      let h = 0,
        s2 = 0;
      if (d) {
        s2 = d / (1 - Math.abs(2 * l - 1));
        h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
        h /= 6;
      }
      return [h * 360, s2, l];
    }
    function tone(hex, light, saturation = 1) {
      const [h, s2] = hsl(hex);
      return `hsl(${h} ${Math.min(0.82, Math.max(0.18, s2 * saturation)) * 100}% ${light * 100}%)`;
    }
    function drawPhotoRim(c2, id, x, y, W3, H3, ink, relief) {
      const p = PHOTO_PALETTES[id];
      if (!p) return;
      const center = 145 + x * 135 + y * 65;
      const metal = c2.createLinearGradient(-65 + x * 80, -35 + y * 60, W3 + 75 + x * 80, H3 + 20);
      [[0, tone(p.primary, 0.91, 0.5)], [0.15, tone(p.primary, 0.65)], [0.29, tone(p.primary, 0.42)], [0.43, tone(p.secondary, 0.67, 0.8)], [0.54, tone(p.primary, 0.88, 0.55)], [0.68, tone(p.primary, 0.54)], [0.83, tone(p.primary, 0.72, 0.8)], [1, tone(p.secondary, 0.81, 0.6)]].forEach(([t, color]) => metal.addColorStop(t, color));
      c2.fillStyle = metal;
      c2.fillRect(0, 0, W3, H3);
      c2.globalAlpha = 0.15;
      c2.drawImage(ink, 0, 0, W3, H3);
      c2.globalAlpha = 0.32;
      c2.drawImage(relief, 0.35 + x * 0.35, 0.35 + y * 0.35, W3, H3);
      c2.globalAlpha = 1;
      const reflection = c2.createLinearGradient(center - 130, 10, center + 190, H3);
      [[0, "#ffffff00"], [0.27, "#ffffff00"], [0.42, "#ffffff30"], [0.51, "#fffff8a8"], [0.6, "#f1f9ff28"], [0.77, "#ffffff00"], [1, "#ffffff00"]].forEach(([t, color]) => reflection.addColorStop(t, color));
      c2.fillStyle = reflection;
      c2.fillRect(0, 0, W3, H3);
      const bounce = c2.createRadialGradient(W3 - x * 80, H3 - y * 80, 1, W3 - x * 80, H3 - y * 80, 180);
      bounce.addColorStop(0, "#f6f9ff48");
      bounce.addColorStop(1, "#ffffff00");
      c2.fillStyle = bounce;
      c2.fillRect(0, 0, W3, H3);
    }

    // card-layout.js
    var CARD = Object.freeze({
      width: 320,
      height: 440,
      radius: 24,
      inset: 12
    });
    var WINDOW = Object.freeze({
      x: 12,
      y: 12,
      width: 296,
      height: 416,
      radius: 12
    });
    function applyCardLayout(card2) {
      const percent = (value, size2) => `${value / size2 * 100}%`;
      card2.style.setProperty("--photo-x", percent(WINDOW.x, CARD.width));
      card2.style.setProperty("--photo-y", percent(WINDOW.y, CARD.height));
      card2.style.setProperty("--photo-w", percent(WINDOW.width, CARD.width));
      card2.style.setProperty("--photo-h", percent(WINDOW.height, CARD.height));
      card2.style.setProperty("--photo-radius", `${percent(WINDOW.radius, WINDOW.width)} / ${percent(WINDOW.radius, WINDOW.height)}`);
      card2.style.setProperty("--card-radius", `${percent(CARD.radius, CARD.width)} / ${percent(CARD.radius, CARD.height)}`);
    }
    function setPosterName(element, name) {
      element.replaceChildren();
      element.setAttribute("aria-label", name);
      const split = Math.max(name.indexOf("・"), name.lastIndexOf(" ")),
        compact = name.endsWith(" Jr");
      element.dataset.compact = String(compact);
      if (!name) return;
      if (split > 0 && !compact) {
        const given = document.createElement("span");
        given.className = "name-given";
        given.textContent = name.slice(0, split);
        element.append(given);
      }
      const hero = document.createElement("span");
      hero.className = "name-hero";
      hero.textContent = compact || split < 0 ? name : name.slice(split + 1);
      hero.style.fontSize = Math.min(15, 76 / hero.textContent.length) + "cqw";
      element.append(hero);
    }
    function setPortraitPosition(photo2, index) {
      photo2.style.objectPosition = index === 0 || index === 1 || index === 4 ? "center 20%" : "center";
    }

    // foil.js
    var {
      width: W,
      height: H
    } = CARD;
    var {
      x: PX,
      y: PY,
      width: PW,
      height: PH
    } = WINDOW;
    var clamp2 = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    var outline = new Path2D();
    outline.roundRect(0, 0, W, H, CARD.radius);
    var photoShape = new Path2D();
    photoShape.roundRect(PX, PY, PW, PH, WINDOW.radius);
    var frameShape = new Path2D(outline);
    frameShape.addPath(photoShape);
    var insetRim = new Path2D();
    insetRim.roundRect(0.8, 0.8, W - 1.6, H - 1.6, CARD.radius - 0.8);
    var engravings = /* @__PURE__ */new Map();
    function engraving(scale, light) {
      const key = `${scale}:${light}`;
      if (engravings.has(key)) return engravings.get(key);
      const c2 = document.createElement("canvas");
      c2.width = W * scale;
      c2.height = H * scale;
      const p = c2.getContext("2d");
      p.scale(scale, scale);
      p.strokeStyle = light ? "#fff" : "#34445f";
      p.lineWidth = 0.42;
      for (let row = -1; row < 9; row++) {
        for (let col = -1; col < 7; col++) {
          const phase = Math.sin(row * 17.3 + col * 8.7);
          const cx = col * 62 + (row % 2 ? 31 : 0) + phase * 9;
          const cy = row * 59 + Math.cos(col * 6.1 + row * 2.8) * 8;
          for (let r = 3; r < 43 + phase * 4; r += 2.7) {
            p.beginPath();
            p.ellipse(cx, cy, r, r * 0.98, 0, 0, Math.PI * 2);
            p.stroke();
          }
        }
      }
      engravings.set(key, c2);
      return c2;
    }
    var FoilCard = class {
      constructor(card2, canvas, {
        pixelRatio
      } = {}) {
        applyCardLayout(card2);
        this.card = card2;
        this.canvas = canvas;
        this.ctx = canvas.getContext("2d");
        this.tableLight = !!card2.closest(".flat-slot");
        this.dpr = pixelRatio || Math.min(3, Math.max(2, window.devicePixelRatio || 1));
        canvas.width = W * this.dpr;
        canvas.height = H * this.dpr;
        this.ink = engraving(this.dpr, false);
        this.relief = engraving(this.dpr, true);
        this.faceFoil = new FaceFoil(W, H, this.dpr, this.relief, this.ink);
        this.reduced = matchMedia("(prefers-reduced-motion: reduce)");
        this.values = Array(16).fill(0);
        this.targets = Array(16).fill(0);
        this.x = -0.12;
        this.y = 0.05;
        this.scale = 1;
        this.lift = 0;
        this.target = null;
        this.mode = "idle";
        this.presentation = null;
        this.pose = null;
        this.active = true;
        this.lastTime = 0;
        this.clock = 0;
        this.lastDraw = 0;
        this.dirty = true;
        this.raf = null;
        this.onReduce = () => {
          if (this.reduced.matches) {
            const complete = this.presentation?.complete;
            this.resetPresentation();
            complete?.();
          }
          this.dirty = true;
          this.wake();
        };
        this.reduced.addEventListener("change", this.onReduce);
        this.wake();
      }
      wake() {
        if (this.active && this.raf === null) this.raf = requestAnimationFrame(t => this.frame(t));
      }
      setMode(mode) {
        this.mode = mode;
        this.dirty = true;
        this.wake();
      }
      resetPresentation() {
        this.presentation = null;
        this.pose = null;
        this.scale = 1;
        this.lift = 0;
        this.card.dataset.reveal = "none";
      }
      present(kind, complete) {
        if (this.reduced.matches) {
          complete?.();
          return;
        }
        this.presentation = {
          kind,
          complete,
          elapsed: 0,
          from: {
            x: this.x,
            y: this.y,
            scale: this.scale,
            lift: this.lift
          }
        };
        this.target = null;
        this.lastTime = 0;
        this.dirty = true;
        this.card.dataset.reveal = kind;
        this.wake();
      }
      reveal(indices, instant = false) {
        this.targets = Array.from({
          length: 16
        }, (_, i) => Number(indices.includes(i)));
        if (instant || this.reduced.matches) {
          this.values = [...this.targets];
          this.resetPresentation();
          this.x = -0.12;
          this.y = 0.05;
          this.target = null;
        }
        this.dirty = true;
        this.wake();
      }
      point(x, y) {
        this.target = {
          x: clamp2(x, -1, 1),
          y: clamp2(y, -1, 1)
        };
        this.wake();
      }
      rest() {
        this.target = null;
        this.wake();
      }
      setActive(active) {
        this.active = active;
        this.lastTime = 0;
        if (!active) {
          cancelAnimationFrame(this.raf);
          this.raf = null;
        } else this.wake();
      }
      frame(time) {
        this.raf = null;
        if (!this.active) return;
        const dt = this.lastTime ? Math.min(50, time - this.lastTime) : 0;
        this.lastTime = time;
        this.clock += dt;
        const reduced = this.reduced.matches;
        const wanted = reduced ? {
          x: -0.12,
          y: 0.05
        } : this.target || {
          x: -0.12,
          y: 0.05
        };
        let moving = false;
        if (this.presentation && !reduced) {
          const motion = this.presentation;
          motion.elapsed += dt;
          this.pose = revealPose(motion.elapsed, motion.kind, motion.from);
          Object.assign(this, {
            x: this.pose.x,
            y: this.pose.y,
            scale: this.pose.scale,
            lift: this.pose.lift
          });
          this.card.style.setProperty("--reveal-progress", this.pose.progress.toFixed(4));
          moving = true;
          if (this.pose.done) {
            this.resetPresentation();
            motion.complete?.();
          }
        } else {
          const ease = reduced ? 1 : 1 - Math.exp(-dt / 100);
          this.x += (wanted.x - this.x) * ease;
          this.y += (wanted.y - this.y) * ease;
          moving = Math.abs(wanted.x - this.x) + Math.abs(wanted.y - this.y) > 1e-3;
        }
        let changing = false;
        this.values = this.values.map((v, i) => {
          const delta = this.targets[i] - v;
          if (Math.abs(delta) > 2e-3) changing = true;
          return Math.abs(delta) < 2e-3 || reduced ? this.targets[i] : v + delta * (1 - Math.exp(-dt / 60));
        });
        this.card.style.transform = reduced ? "none" : `translateY(${this.lift}px) rotateX(${-this.y * 8}deg) rotateY(${this.x * 10}deg) rotateZ(${this.x * 0.42}deg) scale(${this.scale})`;
        this.card.style.setProperty("--light-x", `${50 + this.x * 36}%`);
        this.card.style.setProperty("--light-y", `${30 + this.y * 40}%`);
        if (this.dirty || changing || moving && time - this.lastDraw >= 32) {
          this.draw();
          this.lastDraw = time;
          this.dirty = false;
        }
        if (moving || changing) this.wake();
      }
      draw() {
        const c2 = this.ctx,
          x = this.x,
          y = this.y;
        c2.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        c2.clearRect(0, 0, W, H);
        c2.save();
        c2.clip(outline);
        const base = c2.createLinearGradient(-80 + x * 100, y * 50, W + 100 + x * 80, H);
        [[0, "#efdc99"], [0.2, "#bbe5d6"], [0.42, "#b8c4f1"], [0.66, "#e4b4d6"], [0.83, "#edc799"], [1, "#c2e9dd"]].forEach(([a, b]) => base.addColorStop(a, b));
        c2.fillStyle = base;
        c2.fillRect(0, 0, W, H);
        for (const [cx, cy, radius, color] of [[48, 270, 180, "#e5adc64d"], [250, 65, 175, "#a69ce14a"], [220, 255, 170, "#99dfe545"], [95, 400, 140, "#e9dea847"]]) {
          const field = c2.createRadialGradient(cx + x * 24, cy + y * 25, 0, cx + x * 24, cy + y * 25, radius);
          field.addColorStop(0, color);
          field.addColorStop(1, "#ffffff00");
          c2.fillStyle = field;
          c2.fillRect(0, 0, W, H);
        }
        const bloom = c2.createRadialGradient(68 + x * 135, 58 + y * 120, 0, 100 + x * 80, 125, 320);
        bloom.addColorStop(0, "#fff7e073");
        bloom.addColorStop(0.4, "#e0f3f22b");
        bloom.addColorStop(1, "#6c63a514");
        c2.fillStyle = bloom;
        c2.fillRect(0, 0, W, H);
        c2.globalAlpha = 0.28;
        c2.drawImage(this.ink, 0, 0, W, H);
        c2.globalAlpha = 0.38;
        c2.drawImage(this.relief, 0.38 + x * 0.38, 0.4 + y * 0.38, W, H);
        c2.globalAlpha = 1;
        const center = 90 + x * 155 + y * 55;
        const sheen = c2.createLinearGradient(center - 125, 30, center + 225, 220);
        [[0, "#ffffff00"], [0.22, "#ffffff00"], [0.42, "#fffefb35"], [0.52, "#fffdf266"], [0.65, "#eef9ff22"], [1, "#ffffff00"]].forEach(([a, b]) => sheen.addColorStop(a, b));
        c2.fillStyle = sheen;
        c2.fillRect(0, 0, W, H);
        const reflect = c2.createRadialGradient(260 - x * 100, 350 - y * 100, 12, 260 - x * 100, 350 - y * 100, 230);
        reflect.addColorStop(0, "#b3eaf638");
        reflect.addColorStop(0.55, "#dab5f618");
        reflect.addColorStop(1, "#ffffff00");
        c2.fillStyle = reflect;
        c2.fillRect(0, 0, W, H);
        c2.save();
        c2.clip(photoShape);
        c2.strokeStyle = "#ffffff50";
        c2.lineWidth = 0.65;
        for (let i = 1; i < 4; i++) {
          c2.beginPath();
          c2.moveTo(PX + PW / 4 * i, PY);
          c2.lineTo(PX + PW / 4 * i, PY + PH);
          c2.stroke();
          c2.beginPath();
          c2.moveTo(PX, PY + PH / 4 * i);
          c2.lineTo(PX + PW, PY + PH / 4 * i);
          c2.stroke();
        }
        c2.globalCompositeOperation = "destination-out";
        for (let i = 0; i < 16; i++) if (this.values[i]) {
          c2.globalAlpha = this.values[i];
          c2.fillStyle = "#000";
          c2.fillRect(PX + i % 4 * PW / 4, PY + Math.floor(i / 4) * PH / 4, PW / 4 + 0.15, PH / 4 + 0.15);
        }
        c2.restore();
        c2.restore();
        if (this.values.some(value => value > 1e-3)) {
          const film = this.faceFoil.render(x, y, this.tableLight);
          c2.save();
          c2.clip(photoShape);
          for (let i = 0; i < 16; i++) if (this.values[i] > 1e-3) {
            const left = PX + i % 4 * PW / 4,
              top = PY + Math.floor(i / 4) * PH / 4;
            c2.globalAlpha = this.values[i];
            c2.drawImage(film, left * this.dpr, top * this.dpr, PW / 4 * this.dpr, PH / 4 * this.dpr, left, top, PW / 4, PH / 4);
          }
          c2.restore();
        }
        if (this.card.dataset.edition === "prism") {
          c2.save();
          c2.clip(frameShape, "evenodd");
          const accent = this.card.style.getPropertyValue("--accent") || "#abc8e0";
          const metal = c2.createLinearGradient(0, 0, W, H);
          [[0, "#c8d3d8"], [0.15, accent], [0.3, "#1a2734"], [0.52, accent], [0.72, "#e1e0d6"], [1, "#283345"]].forEach(([p, v]) => metal.addColorStop(p, v));
          c2.fillStyle = metal;
          c2.fillRect(0, 0, W, H);
          c2.globalAlpha = 0.2;
          c2.drawImage(this.ink, 0, 0, W, H);
          c2.restore();
        }
        c2.save();
        c2.clip(frameShape, "evenodd");
        c2.fillStyle = "#17203540";
        c2.fillRect(0, 0, W, H);
        c2.restore();
        if (RIM_STUDY.has(this.card.dataset.cardId)) {
          c2.save();
          c2.clip(frameShape, "evenodd");
          drawPhotoRim(c2, this.card.dataset.cardId, x, y, W, H, this.ink, this.relief);
          c2.restore();
        }
        c2.save();
        c2.clip(frameShape, "evenodd");
        drawRimEnvironment(c2, x, y, W, H, this.tableLight);
        c2.restore();
        const rim2 = environmentBevel(c2, W, H, this.tableLight);
        c2.strokeStyle = rim2;
        c2.lineWidth = 1.1;
        c2.stroke(insetRim);
        syncReflection(this.card, x, y, this.tableLight, this.values.reduce((a, b) => a + b, 0) / 16);
      }
      destroy() {
        releaseReflection(this.card);
        this.setActive(false);
        this.reduced.removeEventListener("change", this.onReduce);
      }
    };

    // collection-layout.mjs
    var FAN_STAGGER_MS = 150;
    function fanLayout(count) {
      if (!Number.isInteger(count) || count < 0 || count > 5) throw new RangeError("Invalid collection size");
      const [width, step, angle2] = [null, [224, 0, 0], [174, 138, 3], [140, 90, 3], [120, 66, 1.5], [108, 54, 1]][count] || [0, 0, 0];
      return Array.from({
        length: count
      }, (_, i) => {
        const position = i - (count - 1) / 2;
        return {
          width,
          x: position * step,
          y: Math.abs(position) * 9,
          angle: position * angle2,
          z: 10 + i
        };
      });
    }
    function resultLayout(count, hasTitle, {
      inkTop = 8.4,
      inkBottom = 61.985,
      replayHeight = 44
    } = {}) {
      const cards = fanLayout(count);
      let min = 0,
        max = 0;
      for (const p of cards) {
        const a = p.angle * Math.PI / 180;
        const radius = p.width * 24 / 320;
        const half = (Math.abs(Math.sin(a)) * (p.width - 2 * radius) + Math.cos(a) * (p.width * 440 / 320 - 2 * radius)) / 2 + radius;
        min = Math.min(min, p.y - half);
        max = Math.max(max, p.y + half);
      }
      const outlineHeight = count ? max - min : 0,
        inkHeight = inkBottom - inkTop;
      const gap = 36,
        titleHeight = hasTitle ? 48 : 0;
      const contentHeight = titleHeight + outlineHeight + (count ? gap : 0) + inkHeight + gap + replayHeight;
      const top = (598 - contentHeight) / 2;
      const cardTop = top + titleHeight - 18;
      const statsTop = top + titleHeight + outlineHeight + (count ? gap : 0) - inkTop;
      const replayTop = statsTop + inkBottom + gap;
      return {
        titleTop: top,
        cardTop,
        cardHeight: count ? outlineHeight + 36 : 0,
        cardCenter: 18 - min,
        statsTop,
        replayTop
      };
    }

    // audio.js
    var CardAudio = class {
      constructor() {
        this.context = null;
        this.muted = false;
        this.active = true;
        this.voices = /* @__PURE__ */new Set();
        this.resuming = null;
        this.pendingCue = null;
      }
      unlock() {
        if (this.muted || !this.active) return;
        try {
          this.context ||= new (window.AudioContext || window.webkitAudioContext)();
          if (this.context.state === "suspended" && !this.resuming) {
            this.resuming = this.context.resume();
            void this.resuming.then(() => {
              this.resuming = null;
              const cue = this.pendingCue;
              this.pendingCue = null;
              if (cue && performance.now() <= cue.expires && this.active && !this.muted) this.play(cue.kind, cue.options);
            }).catch(() => {
              this.resuming = null;
              this.pendingCue = null;
            });
          }
        } catch {}
      }
      stop() {
        this.pendingCue = null;
        for (const v of this.voices) {
          try {
            v.stop();
          } catch {}
        }
        this.voices.clear();
      }
      setMuted(muted) {
        this.muted = muted;
        if (muted) this.stop();else this.unlock();
      }
      setActive(active) {
        this.active = active;
        if (!active) {
          this.stop();
          if (this.context?.state === "running") void this.context.suspend().catch(() => {});
        } else if (this.context && !this.muted) void this.context.resume().catch(() => {});
      }
      play(kind, options = {}) {
        const c2 = this.context;
        if (!c2 || this.muted || !this.active) return;
        if (c2.state !== "running") {
          if (this.resuming) this.pendingCue = {
            kind,
            options,
            expires: performance.now() + 220
          };
          return;
        }
        this.pendingCue = null;
        if (kind === "result") {
          this.showcase(c2, options);
          return;
        }
        if (kind === "turn") {
          this.turn(c2);
          return;
        }
        if (kind === "correct" || kind === "wrong") {
          this.feedback(c2, kind);
          return;
        }
        this.tone(c2, {
          frequency: 880,
          at: c2.currentTime,
          duration: 0.09,
          level: 0.055
        });
      }
      tone(c2, {
        frequency,
        at,
        duration,
        level,
        type = "sine",
        endFrequency = null,
        attack = 8e-3,
        cutoff = null
      }) {
        const o = c2.createOscillator(),
          gain = c2.createGain();
        o.type = type;
        o.frequency.setValueAtTime(frequency, at);
        if (endFrequency) o.frequency.exponentialRampToValueAtTime(endFrequency, at + duration);
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(level, at + attack);
        gain.gain.exponentialRampToValueAtTime(1e-4, at + duration);
        const filter = cutoff ? c2.createBiquadFilter() : null;
        if (filter) {
          filter.type = "lowpass";
          filter.frequency.value = cutoff;
          filter.Q.value = 0.55;
          o.connect(filter);
          filter.connect(gain);
        } else o.connect(gain);
        gain.connect(c2.destination);
        this.voices.add(o);
        o.onended = () => {
          o.disconnect();
          filter?.disconnect();
          gain.disconnect();
          this.voices.delete(o);
        };
        o.start(at);
        o.stop(at + duration + 0.02);
      }
      feedback(c2, kind) {
        const at = c2.currentTime;
        if (kind === "correct") {
          this.tone(c2, {
            frequency: 659.25,
            at,
            duration: 0.18,
            level: 0.065
          });
          this.tone(c2, {
            frequency: 1318.5,
            at: at + 6e-3,
            duration: 0.12,
            level: 0.011
          });
          this.tone(c2, {
            frequency: 987.77,
            at: at + 0.085,
            duration: 0.28,
            level: 0.066
          });
          this.tone(c2, {
            frequency: 1975.54,
            at: at + 0.09,
            duration: 0.18,
            level: 9e-3
          });
        } else {
          this.tone(c2, {
            frequency: 196,
            endFrequency: 164.81,
            at,
            duration: 0.12,
            level: 0.052,
            type: "triangle"
          });
          this.tone(c2, {
            frequency: 146.83,
            endFrequency: 130.81,
            at: at + 0.1,
            duration: 0.16,
            level: 0.048,
            type: "triangle"
          });
        }
      }
      showcase(c2, {
        cardCount = 0,
        reducedMotion = false
      } = {}) {
        if (!Number.isInteger(cardCount) || cardCount < 1 || cardCount > 5) return;
        const at = c2.currentTime,
          count = reducedMotion ? 1 : cardCount,
          step = FAN_STAGGER_MS / 1e3;
        for (let i = 0; i < count; i++) this.turn(c2, {
          at: at + i * step,
          duration: 0.24,
          level: 0.075,
          frequency: 850 + i * 70
        });
        const settle2 = at + (count - 1) * step + 0.3;
        this.flourish(c2, settle2);
      }
      flourish(c2, at = c2.currentTime) {
        this.tone(c2, {
          frequency: 659.25,
          at,
          duration: 0.16,
          level: 0.038,
          type: "triangle",
          attack: 0.012,
          cutoff: 2400
        });
        this.tone(c2, {
          frequency: 783.99,
          at: at + 0.115,
          duration: 0.18,
          level: 0.04,
          type: "triangle",
          attack: 0.012,
          cutoff: 2400
        });
        const landing = at + 0.23;
        this.tone(c2, {
          frequency: 1046.5,
          at: landing,
          duration: 0.38,
          level: 0.032,
          type: "triangle",
          attack: 0.014,
          cutoff: 2400
        });
        this.tone(c2, {
          frequency: 523.25,
          at: landing,
          duration: 0.4,
          level: 0.02,
          attack: 0.018
        });
        this.tone(c2, {
          frequency: 659.25,
          at: landing,
          duration: 0.36,
          level: 0.01,
          attack: 0.018
        });
        this.tone(c2, {
          frequency: 783.99,
          at: landing,
          duration: 0.36,
          level: 8e-3,
          attack: 0.018
        });
      }
      turn(c2, {
        at = c2.currentTime,
        duration = 0.38,
        level = 0.022,
        frequency = 1100
      } = {}) {
        const source = c2.createBufferSource(),
          filter = c2.createBiquadFilter(),
          gain = c2.createGain();
        const buffer = c2.createBuffer(1, Math.ceil(c2.sampleRate * duration), c2.sampleRate),
          data = buffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        source.buffer = buffer;
        filter.type = "bandpass";
        filter.frequency.value = frequency;
        filter.Q.value = 0.65;
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(level, at + 0.045);
        gain.gain.exponentialRampToValueAtTime(1e-4, at + duration);
        source.connect(filter);
        filter.connect(gain);
        gain.connect(c2.destination);
        this.voices.add(source);
        source.onended = () => {
          source.disconnect();
          filter.disconnect();
          gain.disconnect();
          this.voices.delete(source);
        };
        source.start(at);
        source.stop(at + duration);
      }
      destroy() {
        this.stop();
        if (this.context) void this.context.close().catch(() => {});
      }
    };

    // result-view.mjs
    function resultSummary(state2) {
      return {
        title: "",
        score: state2.score,
        found: state2.matched,
        total: state2.rounds.length,
        // Correct answers can occur anywhere among the five questions.
        cards: state2.answers.flatMap((answer, index) => answer?.correct ? [{
          ...state2.rounds[index],
          index
        }] : [])
      };
    }

    // card-style.js
    function styleCard(card2, photo2, title, player) {
      card2.dataset.cardId = player.card_id || "";
      card2.dataset.edition = player.edition || "classic";
      card2.style.setProperty("--accent", player.accent || "#b5c5d8");
      photo2.style.objectPosition = player.position || "center";
      photo2.style.setProperty("--portrait-zoom", player.zoom || 1);
      photo2.style.transformOrigin = player.position || "center";
      if (player.legacy_index !== void 0) setPortraitPosition(photo2, player.legacy_index);
      setPosterName(title, player.name || player.correct || "");
      if (player.edition === "prism") {
        title.replaceChildren();
        const small = document.createElement("span");
        small.className = "name-given";
        small.textContent = player.given;
        const large = document.createElement("span");
        large.className = "name-hero";
        large.textContent = player.surname;
        large.style.fontSize = Math.min(15, 76 / player.surname.length) + "cqw";
        title.append(small, large);
      }
    }

    // collection.js
    var allTiles = Array.from({
      length: 16
    }, (_, i) => i);
    var metricContext = document.createElement("canvas").getContext("2d");
    function resultMetrics(stage2) {
      const bounds = [];
      for (const stat of stage2.querySelectorAll(".result-stat")) {
        let offset = 0;
        for (const node of stat.children) {
          const s2 = getComputedStyle(node),
            line = parseFloat(s2.lineHeight);
          metricContext.font = `${s2.fontStyle} ${s2.fontWeight} ${s2.fontSize} ${s2.fontFamily}`;
          const m = metricContext.measureText(node.textContent);
          const baseline = (line - m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2 + m.fontBoundingBoxAscent;
          bounds.push([offset + baseline - m.actualBoundingBoxAscent, offset + baseline + m.actualBoundingBoxDescent]);
          offset += line + parseFloat(getComputedStyle(stat).gap);
        }
      }
      return {
        inkTop: Math.min(...bounds.map(b => b[0])),
        inkBottom: Math.max(...bounds.map(b => b[1])),
        replayHeight: parseFloat(getComputedStyle(stage2.querySelector("#replay")).height)
      };
    }
    function portrait(player) {
      const {
        correct: name,
        image,
        index
      } = player;
      const card2 = document.createElement("div");
      card2.className = "card named";
      const window2 = document.createElement("div");
      window2.className = "photo-window";
      const photo2 = document.createElement("img");
      photo2.src = image;
      photo2.alt = name;
      photo2.draggable = false;
      setPortraitPosition(photo2, index);
      window2.append(photo2);
      const canvas = document.createElement("canvas");
      canvas.setAttribute("aria-hidden", "true");
      const title = document.createElement("div");
      title.className = "card-name";
      setPosterName(title, name);
      card2.append(window2, canvas, title);
      styleCard(card2, photo2, title, player);
      return {
        card: card2,
        canvas
      };
    }
    var CardCollection = class {
      constructor(container, detail) {
        this.container = container;
        this.detail = detail;
        this.stage = detail.parentElement;
        this.track = container.querySelector(".fan-track");
        this.scroller = container.querySelector(".fan-viewport");
        this.detailCard = detail.querySelector(".card");
        this.photo = detail.querySelector("img");
        this.name = detail.querySelector(".card-name");
        this.closeButton = detail.querySelector(".detail-close");
        this.foil = new FoilCard(this.detailCard, detail.querySelector("canvas"));
        this.foil.setActive(false);
        this.items = [];
        this.active = true;
        this.generation = 0;
        this.inertSiblings = [];
        this.pointer = null;
        this.layoutObserver = new ResizeObserver(() => {
          if (this.stage.dataset.phase === "end") this.layout();
        });
        this.layoutObserver.observe(this.stage.querySelector("#replay"));
        void document.fonts.ready.then(() => {
          if (this.stage.dataset.phase === "end") this.layout();
        });
        this.closeButton.addEventListener("click", () => this.close());
        detail.addEventListener("click", e => {
          if (e.target === detail || e.target.classList.contains("detail-card-zone")) this.close();
        });
        detail.addEventListener("keydown", e => {
          if (e.key === "Escape") {
            e.preventDefault();
            this.close();
          }
          if (e.key === "Tab") {
            e.preventDefault();
            this.closeButton.focus();
          }
        });
        const aim2 = e => {
          const r = this.detailCard.getBoundingClientRect();
          this.foil.point((e.clientX - r.left) / r.width * 2 - 1, (e.clientY - r.top) / r.height * 2 - 1);
        };
        this.detailCard.addEventListener("pointerdown", e => {
          if (!this.active || e.button !== 0) return;
          this.pointer = e.pointerId;
          this.detailCard.setPointerCapture(e.pointerId);
          aim2(e);
        });
        this.detailCard.addEventListener("pointermove", e => {
          if (this.active && (this.pointer === e.pointerId || e.pointerType === "mouse")) aim2(e);
        });
        const release = () => {
          this.pointer = null;
          this.foil.rest();
        };
        this.detailCard.addEventListener("pointerup", release);
        this.detailCard.addEventListener("pointercancel", release);
        this.detailCard.addEventListener("lostpointercapture", release);
        this.detailCard.addEventListener("pointerleave", () => {
          if (this.pointer === null) this.foil.rest();
        });
      }
      layout() {
        for (const [key, value] of Object.entries(resultLayout(this.cards?.length || 0, this.hasTitle, resultMetrics(this.stage)))) this.stage.style.setProperty("--result-" + key, value + "px");
      }
      show(cards, hasTitle = false) {
        this.clear();
        this.cards = cards;
        this.hasTitle = hasTitle;
        this.container.dataset.count = cards.length;
        this.stage.dataset.found = cards.length;
        this.container.hidden = !cards.length;
        this.layout();
        const layout = fanLayout(cards.length);
        cards.forEach((player, i) => {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "fan-slot";
          button.setAttribute("aria-label", `カードを見る ${player.correct}`);
          button.dataset.playerIndex = player.index;
          const pose = layout[i];
          for (const [key, value] of Object.entries(pose)) button.style.setProperty("--fan-" + key, key === "z" ? value : key === "angle" ? value + "deg" : value + "px");
          button.style.setProperty("--fan-delay", i * FAN_STAGGER_MS + "ms");
          button.style.setProperty("--float-phase", -i * 1.12 + "s");
          const {
            card: card2,
            canvas
          } = portrait(player);
          const drift = document.createElement("div");
          drift.className = "fan-float";
          drift.append(card2);
          button.append(drift);
          this.track.append(button);
          const foil2 = new FoilCard(card2, canvas);
          foil2.reveal(allTiles, true);
          foil2.setMode("end");
          foil2.setActive(false);
          foil2.draw();
          button.addEventListener("click", () => this.open(i, button));
          this.items.push({
            button,
            foil: foil2
          });
        });
        this.scroller.scrollLeft = Math.max(0, (this.scroller.scrollWidth - this.scroller.clientWidth) / 2);
      }
      async open(index, button) {
        const player = this.cards?.[index];
        if (!player || !this.active) return;
        const generation = ++this.generation;
        this.returnFocus = button;
        this.detail.hidden = false;
        this.detail.setAttribute("aria-label", player.correct);
        this.inertSiblings = [...this.stage.children].filter(n => n !== this.detail).map(n => [n, n.inert]);
        for (const [node] of this.inertSiblings) node.inert = true;
        this.photo.src = player.image;
        this.photo.alt = player.correct;
        styleCard(this.detailCard, this.photo, this.name, player);
        this.closeButton.focus({
          preventScroll: true
        });
        this.foil.reveal(allTiles, true);
        try {
          await this.photo.decode();
        } catch {}
        if (generation !== this.generation || this.detail.hidden) return;
        this.foil.setActive(this.active);
        this.foil.present("card");
      }
      close(restoreFocus = true) {
        ++this.generation;
        this.detail.hidden = true;
        this.pointer = null;
        this.foil.reveal(allTiles, true);
        this.foil.setActive(false);
        for (const [node, wasInert] of this.inertSiblings) node.inert = wasInert;
        this.inertSiblings = [];
        if (restoreFocus && this.returnFocus?.isConnected) this.returnFocus.focus({
          preventScroll: true
        });
      }
      setActive(active) {
        this.active = active;
        this.foil.setActive(active && !this.detail.hidden);
      }
      clear() {
        this.close(false);
        for (const {
          foil: foil2
        } of this.items) {
          foil2.setActive(false);
          foil2.reduced.removeEventListener("change", foil2.onReduce);
        }
        this.items = [];
        this.cards = [];
        this.track.replaceChildren();
        this.container.hidden = true;
        delete this.stage.dataset.found;
      }
    };

    // card-images.mjs
    var CardImages = class {
      constructor(create = () => new Image()) {
        this.create = create;
        this.entries = /* @__PURE__ */new Map();
      }
      has(source) {
        return this.entries.get(source)?.ready === true;
      }
      ensure(source, priority = "high") {
        const known = this.entries.get(source);
        if (known) {
          if (priority === "high") known.image.fetchPriority = "high";
          return known.promise;
        }
        const image = this.create(),
          entry = {
            image,
            ready: false,
            promise: null
          };
        image.decoding = "async";
        image.fetchPriority = priority;
        image.src = source;
        entry.promise = image.decode().then(() => {
          entry.ready = true;
          return image;
        }, error => {
          if (this.entries.get(source) === entry) this.entries.delete(source);
          throw error;
        });
        this.entries.set(source, entry);
        return entry.promise;
      }
      warm(source) {
        if (source) void this.ensure(source, "low").catch(() => {});
      }
    };
    function portraitSource(field, requiredPixels) {
      return field.compact_source === field.path && field.compact_path && field.compact_width >= requiredPixels ? field.compact_path : field.path;
    }

    // card-catalog.mjs
    function validateCatalog(data) {
      if (data.schema_version !== 1 || !Array.isArray(data.cards) || !data.cards.length) throw new Error("Invalid card catalog");
      const ids = /* @__PURE__ */new Set();
      for (const c2 of data.cards) {
        if (!c2.card_id || ids.has(c2.card_id) || !c2.player_id || !c2.name || !c2.image || !c2.compact_image) throw new Error("Invalid card");
        ids.add(c2.card_id);
      }
      return data.cards;
    }
    function shuffle(items, random = Math.random) {
      const result = [...items];
      for (let i = result.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [result[i], result[j]] = [result[j], result[i]];
      }
      return result;
    }
    function sessionCards(cards, random = Math.random) {
      const players = /* @__PURE__ */new Set([cards[0].player_id]);
      const rest = shuffle(cards.slice(1), random).filter(c2 => !players.has(c2.player_id) && players.add(c2.player_id));
      return [cards[0], ...rest.slice(0, 4)].map(c2 => ({
        ...c2,
        correct: c2.name,
        options: shuffle([c2.name, ...shuffle(cards.filter(x => x.player_id !== c2.player_id), random).slice(0, 2).map(x => x.name)], random)
      }));
    }

    // idle-reflection.mjs
    var W2 = CARD.width;
    var H2 = CARD.height;
    var DX = Math.cos(-2.66 * Math.PI / 180);
    var DY = Math.sin(-2.66 * Math.PI / 180);
    var minProjection = Math.min(0, W2 * DX) + Math.min(0, H2 * DY);
    var span = Math.abs(W2 * DX) + Math.abs(H2 * DY);
    var shape = new Path2D();
    shape.roundRect(0, 0, W2, H2, CARD.radius);
    var rim = new Path2D(shape);
    rim.roundRect(WINDOW.x, WINDOW.y, WINDOW.width, WINDOW.height, WINDOW.radius);
    function reflectionState(elapsed, seed, reduced = false) {
      const phase = seed * 0.173;
      const cycle = 7600 + seed % 3 * 350;
      const progress = reduced ? 0.5 : 0.5 - 0.5 * Math.cos((elapsed / cycle + phase) * Math.PI * 2);
      return {
        center: minProjection - 100 + progress * (span + 200),
        strength: reduced ? 0.22 : 1
      };
    }
    var IdleReflection = class {
      constructor(canvas, dpr = 1.25) {
        this.canvas = canvas;
        this.dpr = dpr;
        canvas.width = W2 * dpr;
        canvas.height = H2 * dpr;
        this.ctx = canvas.getContext("2d");
      }
      clear() {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      }
      draw(elapsed, seed, reduced = false) {
        const {
            center,
            strength
          } = reflectionState(elapsed, seed, reduced),
          c2 = this.ctx;
        c2.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        c2.clearRect(0, 0, W2, H2);
        c2.save();
        c2.clip(shape);
        c2.globalAlpha = strength;
        const sheen = c2.createLinearGradient((center - 170) * DX, (center - 170) * DY, (center + 170) * DX, (center + 170) * DY);
        [[0, "#d5e0e800"], [0.16, "#d5e0e801"], [0.34, "#e1e9ef05"], [0.5, "#edf0ed09"], [0.66, "#e9e3e706"], [0.84, "#e9e3e701"], [1, "#e9e3e700"]].forEach(([p, v]) => sheen.addColorStop(p, v));
        c2.fillStyle = sheen;
        c2.fillRect(0, 0, W2, H2);
        c2.clip(rim, "evenodd");
        c2.globalAlpha = strength * 2;
        c2.fillRect(0, 0, W2, H2);
        c2.restore();
      }
    };

    // idle-table-layout.mjs
    var TABLE = {
      width: 195,
      height: 268.125,
      pitchX: 215,
      pitchY: 291,
      angle: 32,
      flatten: 0.81,
      period: 12e3
    };
    var angle = TABLE.angle * Math.PI / 180;
    var c = Math.cos(angle);
    var s = Math.sin(angle);
    function tableGeometry(width = 390, height = 598) {
      const origin = {
        x: width / 2,
        y: Math.min(215, height * 0.36)
      };
      const corners = [[0, 0], [width, 0], [0, height], [width, height]].map(([x, y]) => {
        const dx = x - origin.x,
          dy = (y - origin.y) / TABLE.flatten;
        return {
          u: dx * c + dy * s,
          v: -dx * s + dy * c
        };
      });
      const minU = Math.min(...corners.map(p => p.u)),
        maxU = Math.max(...corners.map(p => p.u));
      const minV = Math.min(...corners.map(p => p.v)),
        maxV = Math.max(...corners.map(p => p.v));
      return {
        width,
        height,
        origin,
        minU,
        maxU,
        minV,
        maxV,
        firstColumn: Math.ceil((minU - TABLE.width / 2) / TABLE.pitchX),
        lastColumn: Math.floor((maxU + TABLE.width / 2) / TABLE.pitchX),
        recycleAt: (minV - TABLE.height / 2) / TABLE.pitchY - 0.1,
        rowCount: Math.ceil((maxV - minV + TABLE.height) / TABLE.pitchY) + 1,
        halfW: (TABLE.width * c + TABLE.height * s) / 2,
        halfH: (TABLE.width * s + TABLE.height * c) * TABLE.flatten / 2
      };
    }
    function tablePosition(column, row, travel = 0, g = tableGeometry()) {
      const x = column * TABLE.pitchX,
        y = (row - travel) * TABLE.pitchY;
      return {
        x: g.origin.x + x * c - y * s,
        y: g.origin.y + (x * s + y * c) * TABLE.flatten
      };
    }
    function tablePlayerIndex(column, row, count) {
      return ((row * 4 + column) % count + count) % count;
    }
    function cardIntersects(p, g, margin = 0) {
      return p.x + g.halfW > -margin && p.x - g.halfW < g.width + margin && p.y + g.halfH > -margin && p.y - g.halfH < g.height + margin;
    }

    // idle-table.mjs
    var ALL = Array.from({
      length: 16
    }, (_, i) => i);
    var IdleCardTable = class {
      constructor(root, images2) {
        this.root = root;
        this.images = images2;
        this.cards = [];
        this.slots = [];
        this.active = true;
        this.running = false;
        this.elapsed = 0;
        this.last = null;
        this.raf = null;
        this.generation = 0;
        this.pending = /* @__PURE__ */new Map();
        this.lastLight = -Infinity;
        this.lastReflection = -Infinity;
        this.reduced = matchMedia("(prefers-reduced-motion: reduce)");
        this.plane = root.querySelector(".flat-plane");
        this.rail = root.querySelector(".flat-rail");
        this.geometry = tableGeometry();
      }
      resize(width, height) {
        const g = tableGeometry(width, height),
          changed = this.geometry.width !== width || this.geometry.height !== height;
        this.geometry = g;
        Object.assign(this.root.style, {
          left: `${(390 - width) / 2}px`,
          top: `${(598 - height) / 2}px`,
          width: `${width}px`,
          height: `${height}px`
        });
        this.plane.style.left = `${g.origin.x}px`;
        this.plane.style.top = `${g.origin.y}px`;
        if (changed && this.running) this.start(this.cards, this.elapsed);
      }
      start(cards, elapsed = 0) {
        this.stop();
        this.cards = cards;
        this.running = true;
        this.root.hidden = false;
        this.elapsed = elapsed;
        this.last = null;
        const g = this.geometry,
          firstRow = Math.ceil(g.recycleAt + elapsed / TABLE.period);
        for (let col = g.firstColumn; col <= g.lastColumn; col++) for (let row = firstRow; row < firstRow + g.rowCount; row++) {
          const holder = document.createElement("div");
          holder.className = "flat-slot";
          const card2 = document.createElement("div");
          card2.className = "card named";
          const window2 = document.createElement("div");
          window2.className = "photo-window";
          const photo2 = new Image();
          photo2.alt = "";
          photo2.draggable = false;
          window2.append(photo2);
          const canvas = document.createElement("canvas");
          canvas.setAttribute("aria-hidden", "true");
          const reflectionCanvas = document.createElement("canvas");
          reflectionCanvas.className = "idle-reflection";
          reflectionCanvas.setAttribute("aria-hidden", "true");
          const name = document.createElement("div");
          name.className = "card-name";
          card2.append(window2, canvas, reflectionCanvas, name);
          holder.append(card2);
          this.rail.append(holder);
          const slot = {
            holder,
            card: card2,
            photo: photo2,
            canvas,
            name,
            col,
            row,
            player: null,
            foil: null,
            reflection: new IdleReflection(reflectionCanvas),
            ready: false,
            failedAt: -Infinity
          };
          this.slots.push(slot);
          this.assign(slot, row);
        }
        this.layout();
        const center = this.slots.find(s2 => s2.col === 0 && s2.row === 0);
        if (center && elapsed === 0) this.showImage(center, cards[0].image);
        this.root.dataset.tableReady = "true";
        const generation = this.generation;
        setTimeout(() => {
          if (generation === this.generation) this.loadNext();
        }, 300);
        this.wake();
      }
      assign(slot, row) {
        slot.row = row;
        slot.player = this.cards[tablePlayerIndex(slot.col, row, this.cards.length)];
        slot.ready = false;
        slot.reflection.clear();
        slot.failedAt = -Infinity;
        slot.photo.hidden = true;
        slot.name.hidden = true;
        slot.holder.dataset.player = slot.player.name;
        slot.holder.dataset.loaded = "false";
        styleCard(slot.card, slot.photo, slot.name, slot.player);
        slot.holder.style.left = `${slot.col * TABLE.pitchX - TABLE.width / 2}px`;
        slot.holder.style.top = `${slot.row * TABLE.pitchY - TABLE.height / 2}px`;
        if (slot.foil) {
          slot.foil.reveal([], true);
          slot.foil.setActive(false);
          slot.foil.draw();
        }
      }
      prepareFoil(slot) {
        if (slot.foil) return;
        slot.foil = new FoilCard(slot.card, slot.canvas, {
          pixelRatio: 1.25
        });
        slot.foil.setActive(false);
        slot.foil.reveal([], true);
        slot.foil.draw();
      }
      showImage(slot, source) {
        this.prepareFoil(slot);
        slot.photo.src = source;
        slot.photo.alt = slot.player.name;
        slot.photo.hidden = false;
        slot.name.hidden = false;
        slot.foil.reveal(ALL, true);
        slot.foil.setActive(false);
        slot.foil.draw();
        slot.ready = true;
        slot.holder.dataset.loaded = "true";
      }
      layout() {
        const travel = this.elapsed / TABLE.period,
          g = this.geometry;
        for (const slot of this.slots) {
          while (slot.row - travel < g.recycleAt) this.assign(slot, slot.row + g.rowCount);
          const p = tablePosition(slot.col, slot.row, travel, g);
          slot.visible = cardIntersects(p, g);
          slot.near = cardIntersects(p, g, 130);
          slot.distance = Math.hypot(p.x - g.origin.x, (p.y - g.origin.y) * 0.85) + (slot.visible ? 0 : 500);
          slot.holder.hidden = !slot.visible;
        }
        this.rail.style.transform = `translate3d(0,${-travel * TABLE.pitchY}px,0)`;
      }
      source(player) {
        if (player.idle_source && player.image !== player.idle_source && player.image !== player.compact_image) return player.image;
        const scale = Number.parseFloat(this.root.parentElement.style.getPropertyValue("--scale")) || 1;
        const density = scale * (window.devicePixelRatio || 1) * (player.zoom || 1);
        const enough = player.idle_width >= TABLE.width * density && player.idle_height >= TABLE.height * density;
        return enough && player.idle_image ? player.idle_image : player.compact_image || player.image;
      }
      loadNext() {
        if (!this.running || !this.active) return;
        const pending = this.pending,
          generation = this.generation;
        while (pending.size < 3) {
          const now = performance.now();
          const slot = this.slots.filter(s2 => s2.near && !s2.ready && now - s2.failedAt > 5e3 && !pending.has(this.source(s2.player))).sort((a, b) => a.distance - b.distance)[0];
          if (!slot) return;
          const source = this.source(slot.player);
          pending.set(source, true);
          this.images.ensure(source, "low").then(() => {
            if (!this.running || generation !== this.generation) return;
            for (const s2 of this.slots) if (!s2.ready && this.source(s2.player) === source) this.showImage(s2, source);
          }).catch(() => {
            if (generation === this.generation) {
              for (const s2 of this.slots) if (this.source(s2.player) === source) s2.failedAt = performance.now();
            }
          }).finally(() => {
            pending.delete(source);
            if (generation === this.generation) this.loadNext();
          });
        }
      }
      setActive(active) {
        this.active = active;
        this.last = null;
        if (!active) {
          cancelAnimationFrame(this.raf);
          this.raf = null;
        } else {
          this.wake();
          this.loadNext();
        }
      }
      wake() {
        if (this.running && this.active && this.raf === null) this.raf = requestAnimationFrame(t => this.frame(t));
      }
      frame(t) {
        this.raf = null;
        if (!this.running || !this.active) return;
        const dt = this.last === null ? 0 : Math.min(60, t - this.last);
        this.last = t;
        if (!this.reduced.matches) this.elapsed += dt;
        this.layout();
        if (t - this.lastLight > 110) {
          this.lastLight = t;
          for (const slot of this.slots.filter(s2 => s2.visible)) {
            this.prepareFoil(slot);
            const phase = this.elapsed / 4200 + slot.col * 0.44 + slot.row * 0.3;
            slot.foil.x = this.reduced.matches ? -0.2 : Math.sin(phase) * 0.68;
            slot.foil.y = this.reduced.matches ? 0.1 : Math.cos(phase * 0.7) * 0.3;
            slot.foil.draw();
          }
          this.loadNext();
        }
        if (t - this.lastReflection >= 32) {
          this.lastReflection = t;
          for (const slot of this.slots) if (slot.visible && slot.ready) {
            const seed = tablePlayerIndex(slot.col, slot.row, this.cards.length);
            slot.reflection.draw(this.elapsed, seed, this.reduced.matches);
          }
        }
        if (!this.reduced.matches) this.wake();
      }
      stop() {
        this.running = false;
        ++this.generation;
        cancelAnimationFrame(this.raf);
        this.raf = null;
        this.last = null;
        this.pending = /* @__PURE__ */new Map();
        for (const s2 of this.slots) s2.foil?.destroy();
        this.slots = [];
        this.rail.replaceChildren();
        this.root.hidden = true;
        delete this.root.dataset.tableReady;
      }
    };

    // game.js
    var $ = id => document.getElementById(id);
    var stage = $("stage");
    var card = $("card");
    var photo = $("photo");
    var audio = new CardAudio();
    var foil = new FoilCard(card, $("foil"));
    var collection = new CardCollection($("collection"), $("card-detail"));
    var params = new URLSearchParams(location.search);
    document.documentElement.dataset.palette = params.get("palette") === "violet" ? "violet" : "blue";
    var session = params.get("psession");
    var hosted = parent !== window && params.get("phost") === "1" && /^[a-f0-9]{32}$/.test(session || "");
    var allTiles2 = Array.from({
      length: 16
    }, (_, i) => i);
    var choiceDot = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/></svg>';
    var check = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m3 10 4 4 10-10"/></svg>';
    var cross = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 5 10 10m0-10L5 15"/></svg>';
    var rounds = [];
    var state = null;
    var ready = false;
    var started = false;
    var hostActive = !hosted;
    var paused = false;
    var pointer = null;
    var roundRendered = -1;
    var feedbackTimer = null;
    var timerDue = 0;
    var timerLeft = null;
    var loadGeneration = 0;
    var retryAction = boot;
    var images = new CardImages();
    var catalog = [];
    audio.setMuted(true);
    var table = new IdleCardTable($("flat-table"), images);
    for (let i = 0; i < 16; i++) {
      const tile = document.createElement("button");
      tile.type = "button";
      tile.className = "tile";
      tile.dataset.tile = i;
      tile.setAttribute("aria-label", `パネルを開く ${i + 1}`);
      tile.disabled = true;
      tile.addEventListener("click", event => {
        if (event.detail === 0) openTile(i);
      });
      $("tiles").append(tile);
    }
    var tileButtons = [...$("tiles").children];
    var guideTile = 5;
    function size() {
      if (!document.querySelector('link[href$="game.css"]')?.sheet?.cssRules.length) return;
      const r = $("viewport").getBoundingClientRect();
      const scale = Math.min(r.width / 390, r.height / 598);
      stage.style.setProperty("--scale", scale);
      table.resize(r.width / scale, r.height / scale);
    }
    document.querySelector('link[href$="game.css"]')?.addEventListener("load", size);
    new ResizeObserver(size).observe($("viewport"));
    size();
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
    function clearFeedback() {
      clearTimeout(feedbackTimer);
      feedbackTimer = null;
      timerLeft = null;
    }
    function scheduleFeedback(ms) {
      timerLeft = ms;
      if (paused) return;
      timerDue = performance.now() + ms;
      feedbackTimer = setTimeout(() => {
        feedbackTimer = null;
        timerLeft = null;
        void advance();
      }, ms);
    }
    async function advance() {
      const previous = state,
        next = settle(state);
      if (next.round !== previous.round) {
        const source = next.rounds[next.round].image;
        if (!images.has(source)) {
          $("loading").hidden = false;
          $("retry").hidden = true;
          $("load-status").textContent = "カードを準備中…";
        }
        try {
          await images.ensure(source);
        } catch {
          if (state !== previous) return;
          $("load-status").textContent = "カードを読み込めませんでした。もう一度お試しください。";
          $("retry").hidden = false;
          retryAction = advance;
          return;
        }
      }
      if (state !== previous) return;
      $("loading").hidden = true;
      retryAction = boot;
      state = next;
      render();
    }
    function warmNext(index) {
      setTimeout(() => {
        if (started) images.warm(rounds[index + 1]?.image);
      }, 150);
    }
    function setActivity() {
      const next = document.hidden || hosted && !hostActive;
      const previewActive = !document.hidden && !started;
      foil.setActive(started && !next);
      collection.setActive(!next);
      audio.setActive(started && !next);
      table.setActive(previewActive);
      if (next === paused) return;
      paused = next;
      stage.dataset.paused = String(paused);
      $("pause").hidden = !paused || !started;
      if (paused) {
        cancelPointer();
        if (feedbackTimer !== null) {
          timerLeft = Math.max(0, timerDue - performance.now());
          clearTimeout(feedbackTimer);
          feedbackTimer = null;
        }
      } else if (state?.feedback && timerLeft !== null) scheduleFeedback(timerLeft);
    }
    async function boot() {
      const generation = ++loadGeneration;
      ready = false;
      retryAction = boot;
      $("loading").hidden = false;
      $("retry").hidden = true;
      $("load-status").textContent = "カードを準備中…";
      try {
        const [response, cardResponse] = await Promise.all([fetch("./game.config.json"), fetch("./assets/card-catalog.json")]);
        if (!response.ok || !cardResponse.ok) throw new Error("config");
        const raw = await response.json(),
          data = await cardResponse.json(),
          cfg = {};
        for (const field of [...(raw.texts || []), ...(raw.tweaks || [])]) cfg[field.id] = field.value;
        const viewport = $("viewport").getBoundingClientRect();
        const neededPixels = 268 * Math.min(viewport.width / 390, viewport.height / 598) * (window.devicePixelRatio || 1);
        for (const field of raw.images || []) cfg[field.id] = portraitSource(field, neededPixels);
        catalog = validateCatalog(data).map(c2 => ({
          ...c2,
          image: c2.legacy_index !== void 0 ? cfg[`IMG_P${c2.legacy_index + 1}`] : neededPixels <= c2.compact_width ? c2.compact_image : c2.image
        }));
        const nextRounds = sessionCards(catalog);
        await images.ensure(nextRounds[0].image);
        if (generation !== loadGeneration) return;
        rounds = nextRounds;
        ready = true;
        stage.dataset.phase = "idle";
        $("loading").hidden = true;
        $("welcome").hidden = hosted;
        $("choices").hidden = true;
        card.setAttribute("aria-label", "選手カードのプレビュー");
        table.start(catalog);
        document.documentElement.dataset.sceneReady = "true";
        post("ready");
        setActivity();
        warmNext(0);
      } catch {
        if (generation !== loadGeneration) return;
        $("load-status").textContent = "カードを読み込めませんでした。もう一度お試しください。";
        $("retry").hidden = false;
      }
    }
    function start(fromHost = false) {
      if (!ready || !fromHost && paused) return;
      if (fromHost && started) {
        post("started");
        return;
      }
      table.stop();
      if (!started) {
        audio.setMuted(false);
        $("sound").setAttribute("aria-pressed", "false");
        $("sound").setAttribute("aria-label", "音を消す");
      } else rounds = sessionCards(catalog);
      card.setAttribute("aria-label", "ホログラムの選手カード。ドラッグで傾けて、タップでパネルを開こう。");
      collection.clear();
      clearFeedback();
      audio.stop();
      if (!fromHost) audio.unlock();
      started = true;
      roundRendered = -1;
      state = newGame(rounds);
      render();
      post("started");
      setActivity();
      if (!fromHost) audio.unlock();
    }
    function openTile(i) {
      if (!state || paused) return;
      const next = reveal(state, i);
      if (next === state) return;
      state = next;
      audio.unlock();
      audio.play("tap");
      render();
      foil.present("tile");
    }
    function choose(answer) {
      if (!state || paused) return;
      const next = guess(state, answer);
      if (next === state) return;
      state = next;
      audio.unlock();
      audio.play(state.feedback);
      render();
      if (state.feedback === "correct") foil.present("card", () => scheduleFeedback(260));else scheduleFeedback(1850);
    }
    function render() {
      const r = state.rounds[state.round],
        end = state.phase === "end",
        correct = state.feedback === "correct";
      const first = roundRendered !== state.round;
      const enteringEnd = end && stage.dataset.phase !== "end";
      stage.dataset.phase = state.phase;
      stage.dataset.feedback = state.feedback || "";
      $("round").textContent = `${state.round + 1} / ${state.rounds.length}`;
      $("round").setAttribute("aria-label", `ラウンド ${state.round + 1} / ${state.rounds.length}`);
      $("welcome").hidden = true;
      $("choices").hidden = end;
      $("result").hidden = !end;
      $("feedback").hidden = end;
      $("feedback").textContent = correct ? `+${16 - state.revealed.length}` : "";
      if (first) {
        photo.src = r.image;
        photo.hidden = false;
        photo.alt = "当てる選手";
        styleCard(card, photo, $("card-name"), r);
        $("choices").replaceChildren();
        for (const option of r.options) {
          const button = document.createElement("button");
          button.className = "choice";
          button.type = "button";
          const text = document.createElement("span");
          text.textContent = option;
          button.append(text);
          const icon = document.createElement("span");
          icon.className = "choice-icon";
          playableReplaceMarkup(icon, choiceDot);
          button.append(icon);
          button.addEventListener("click", () => choose(option));
          $("choices").append(button);
        }
        foil.reveal([], true);
        roundRendered = state.round;
        warmNext(state.round);
      }
      foil.setMode(end ? "end" : correct ? "correct" : "playing");
      foil.reveal(correct || end ? allTiles2 : state.revealed);
      card.classList.toggle("named", correct || end);
      if (correct || end) styleCard(card, photo, $("card-name"), r);else {
        $("card-name").replaceChildren();
        $("card-name").removeAttribute("aria-label");
      }
      photo.alt = correct || end ? r.correct : "当てる選手";
      for (const [i, button] of tileButtons.entries()) {
        button.disabled = end || !!state.feedback || state.revealed.includes(i);
        button.classList.toggle("tile-guide", i === guideTile && state.round === 0 && !end && !state.feedback && !state.revealed.length);
      }
      for (const [i, button] of [...$("choices").children].entries()) {
        const option = r.options[i],
          chosen = state.selected === option;
        button.disabled = !state.revealed.length || !!state.feedback || end;
        const rightAnswer = !!state.feedback && option === r.correct;
        button.className = `choice${rightAnswer ? " correct" : state.feedback === "wrong" && chosen ? " wrong" : !button.disabled ? " ready" : ""}`;
        playableReplaceMarkup(button.querySelector(".choice-icon"), rightAnswer ? check : state.feedback === "wrong" && chosen ? cross : choiceDot);
      }
      if (end) {
        const summary = resultSummary(state);
        $("result-title").textContent = summary.title;
        $("result-title").hidden = !summary.title;
        $("score").textContent = summary.score;
        $("found-count").textContent = `${summary.found} / ${summary.total}`;
        $("found-count").setAttribute("aria-label", `${summary.found} / ${summary.total}`);
        $("announcement").textContent = `${summary.title ? summary.title + ". " : ""}${summary.score}点。${summary.found} / ${summary.total} 人正解。もう一度遊べます。`;
        if (enteringEnd) {
          collection.show(summary.cards, !!summary.title);
          if (summary.cards.length) audio.play("result", {
            cardCount: summary.cards.length,
            reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches
          });
          $("replay").focus({
            preventScroll: true
          });
        }
      } else if (first) {
        $("announcement").textContent = `ラウンド ${state.round + 1}。パネルを開いて選手を選ぼう。開く枚数が少ないほど高得点！`;
        if (state.round === 0) tileButtons[guideTile].focus({
          preventScroll: true
        });
      }
    }
    function aim(event) {
      const r = card.getBoundingClientRect();
      foil.point((event.clientX - r.left) / r.width * 2 - 1, (event.clientY - r.top) / r.height * 2 - 1);
    }
    function cancelPointer() {
      if (pointer && card.hasPointerCapture(pointer.id)) card.releasePointerCapture(pointer.id);
      pointer = null;
      card.classList.remove("dragging");
      foil.rest();
    }
    card.addEventListener("pointerdown", e => {
      if (paused || !ready || !started || e.button !== 0) return;
      if (pointer) {
        cancelPointer();
        return;
      }
      pointer = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        at: performance.now(),
        distance: 0,
        tile: e.target.closest("[data-tile]")?.dataset.tile
      };
      card.setPointerCapture(e.pointerId);
      aim(e);
      audio.unlock();
    });
    card.addEventListener("pointermove", e => {
      if (paused || !ready || !started) return;
      if (pointer) {
        if (e.pointerId !== pointer.id) return;
        pointer.distance = Math.max(pointer.distance, Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y));
        if (pointer.distance > 8) card.classList.add("dragging");
      }
      if (pointer || e.pointerType === "mouse") aim(e);
    });
    card.addEventListener("pointerup", e => {
      if (!pointer || pointer.id !== e.pointerId) return;
      const p = pointer,
        r = card.getBoundingClientRect();
      const tap = isTileTap({
        distance: p.distance,
        elapsed: performance.now() - p.at,
        cancelled: false,
        inside: e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
      });
      cancelPointer();
      if (tap && p.tile !== void 0) openTile(Number(p.tile));
    });
    card.addEventListener("pointercancel", cancelPointer);
    card.addEventListener("lostpointercapture", () => {
      if (pointer) cancelPointer();
    });
    card.addEventListener("pointerleave", () => {
      if (!pointer) foil.rest();
    });
    card.addEventListener("contextmenu", e => e.preventDefault());
    var entryButton = $("start");
    var entryPointer = null;
    var entryMoved = false;
    entryButton.addEventListener("pointerdown", e => {
      if (!e.isPrimary || e.button !== 0) return;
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
    entryButton.addEventListener("click", e => {
      if (e.detail !== 0 && entryMoved) {
        e.preventDefault();
        return;
      }
      entryMoved = false;
      start();
    });
    $("replay").addEventListener("click", () => start());
    $("retry").addEventListener("click", () => retryAction());
    for (const type of ["pointerdown", "keydown"]) document.addEventListener(type, e => {
      if (e.isTrusted && started) audio.unlock();
    }, {
      capture: true
    });
    $("sound").addEventListener("click", () => {
      const muted = !audio.muted;
      audio.setMuted(muted);
      $("sound").setAttribute("aria-pressed", String(muted));
      $("sound").setAttribute("aria-label", muted ? "音を出す" : "音を消す");
    });
    window.addEventListener("message", e => {
      const d = e.data;
      if (!hosted || e.source !== parent || e.origin !== location.origin || d?.channel !== "playable-host" || d.version !== 1 || d.session !== session) return;
      if (d.type === "init" && ready) post("ready");
      if (d.type === "start") start(true);
      if (d.type === "activity") {
        hostActive = !!d.active;
        setActivity();
      }
    });
    document.addEventListener("visibilitychange", setActivity);
    window.addEventListener("pagehide", () => {
      foil.setActive(false);
      collection.setActive(false);
      audio.setActive(false);
      table.setActive(false);
      if (feedbackTimer !== null) {
        timerLeft = Math.max(0, timerDue - performance.now());
        clearTimeout(feedbackTimer);
        feedbackTimer = null;
      }
    });
    window.addEventListener("pageshow", () => {
      setActivity();
      if (!paused && state?.feedback && feedbackTimer === null && timerLeft !== null) scheduleFeedback(timerLeft);
    });
    setActivity();
    void boot();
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
