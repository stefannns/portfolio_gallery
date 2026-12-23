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
font-family:Fredoka;src:url('assets/fonts/Fredoka.ttf') format('truetype');font-weight:300 700;font-display:swap}

:root{
font-family:Fredoka,"Arial Rounded MT Bold",Arial,"PingFang SC",sans-serif;color:#071337;background:#FDF6E6;font-synthesis:none}

*{
box-sizing:border-box}
html,body{
margin:0;width:100%;height:100%;overscroll-behavior:none}

button{
font:500 18px/1.2 Fredoka,"Arial Rounded MT Bold",Arial,sans-serif;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation}

button:focus-visible{
outline:3px solid #3988FF;outline-offset:5px}
button:active{
transform:translateY(2px)}
[hidden]{
display:none!important}

#game{
position:relative;isolation:isolate;width:100%;height:100%;min-height:300px;overflow:hidden;background:#FDF6E6;--target:#38D66B;--ink:#071337;--cream:#FDF6E6;--match:#4DB923}

.camera{
position:absolute;inset:0;width:100%;height:100%;object-fit:cover}

.shade{
position:absolute;inset:0;background:linear-gradient(#0000000d,transparent 24%,transparent 80%,#0000000a);pointer-events:none}

.layout{
position:absolute;inset:0;margin:auto;width:min(100%,390px);padding:calc(30px + env(safe-area-inset-top)) 30px calc(50px + env(safe-area-inset-bottom));display:flex;flex-direction:column;align-items:stretch;pointer-events:none}

.view{
position:absolute;inset:0;background:#FDF6E6;color:var(--ink)}
.view .layout{
pointer-events:auto}

.target{
align-self:flex-start;display:flex;align-items:center;gap:14px;padding:10px 13px 10px 20px;max-width:calc(100% - 94px);height:50px;border:0;border-radius:20px;background:#fff9e9f5;color:var(--ink)}

.target-name{
font-size:24px;font-weight:600;line-height:1.1;letter-spacing:-.4px;text-transform:none;white-space:nowrap}

.swatch{
display:block;width:30px;height:30px;flex-shrink:0;border-radius:50%;background:var(--target);box-shadow:inset 0 0 0 1.4px #07133760}

.hud-controls{
position:absolute;right:30px;top:calc(30px + env(safe-area-inset-top));display:flex;flex-direction:column;align-items:flex-end;gap:10px}

.timer{
display:flex;align-items:baseline;gap:1px;background:#171719bd;color:#fff;border:0;border-radius:16px;padding:7px 13px;font-variant-numeric:tabular-nums;line-height:1;min-height:44px;align-items:center;backdrop-filter:blur(6px)}

.timer strong{
font-size:28px;font-weight:500;letter-spacing:-.5px}
.timer span{
font-size:18px;font-weight:500}

.icon-button{
pointer-events:auto;border:0;border-radius:50%;width:44px;height:44px;display:grid;place-items:center;background:#171719bd;color:#fff;padding:11px;backdrop-filter:blur(6px)}

.icon-button svg{
width:22px;height:22px;stroke:currentColor;stroke-width:2.5;fill:none;stroke-linecap:round;stroke-linejoin:round}

.reticle{
position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:156px;height:156px;pointer-events:none;color:#fff}

.reticle svg{
width:100%;height:100%;overflow:visible}
.track-ring,.crosshair{
display:none}

.sample-ring{
fill:none;stroke:#fff;stroke-width:1.2;filter:drop-shadow(0 1px 2px #0003)}

.progress-ring{
stroke:var(--match);stroke-width:8;fill:none;stroke-linecap:round;transform:rotate(-90deg) scale(.25);transform-origin:78px 78px;stroke-dasharray:452.39;stroke-dashoffset:452.39}

.hint{
position:absolute;top:calc(50% + 38px);left:30px;right:30px;text-align:center;font-size:18px;line-height:1.3;color:#fff;text-shadow:0 1px 5px #0007}

.bottom,.result-stats{
position:absolute;left:30px;right:30px;bottom:calc(50px + env(safe-area-inset-bottom));display:flex;align-items:center;gap:8px}

.stat,.result-stats>span{
display:flex;align-items:baseline;gap:5px;padding:8px 12px;border-radius:14px;background:#171719b8;border:0;font-size:12px;font-weight:500;color:#fff;backdrop-filter:blur(6px)}

.stat b,.result-stats b{
font-size:18px;font-weight:500;color:#fff;font-variant-numeric:tabular-nums}

.primary{
border:0;background:#FEC71A;color:#071337;border-radius:22px;min-height:56px;width:100%;font-weight:600;display:flex;justify-content:center;align-items:center;gap:12px;box-shadow:0 6px 0 #D78C02;transition:transform .12s}

.primary svg{
width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2}
.primary:active{
transform:translateY(3px);box-shadow:0 3px 0 #D78C02}
.primary:disabled{
cursor:wait;opacity:.6}

.secondary{
border:0;background:none;color:inherit;min-height:44px;margin:0;font-size:14px;font-weight:500}

.permission-center{
flex:1;display:flex;flex-direction:column;justify-content:center;text-align:center;align-items:center;padding-bottom:16px}

.permission-title{
font-size:24px;line-height:1.15;font-weight:600;letter-spacing:-.4px;margin:0 0 16px}

.permission-copy{
font-size:18px;line-height:1.45;max-width:280px;margin:0;color:#071337a6}

.camera-symbol{
width:76px;height:76px;margin-bottom:26px;background:#FEC71A;border-radius:24px;display:grid;place-items:center;box-shadow:0 5px 0 #D78C02}

.camera-symbol svg{
width:32px;height:32px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linejoin:round;stroke-linecap:round}

.permission .retry-camera{
margin-bottom:6px}

/* Success is a live-camera celebration, visually separate from the play HUD. */
.result{
background:#FDF6E6;animation:result-reveal .16s ease-out}

.result:not(.failure){
background:transparent;animation:none}

.result:not(.failure)::before{
content:"";position:absolute;inset:0;background:#07133738;opacity:var(--success-veil-opacity,1)}

.result-top{
display:flex;align-items:center;justify-content:space-between;color:var(--ink)}

.result-color{
display:flex;align-items:center;gap:8px;font-size:18px;font-weight:600;line-height:1.1}

.result-color::after{
content:"";width:18px;height:18px;border-radius:50%;background:var(--target);box-shadow:inset 0 0 0 1.4px #07133760}

.result-top .replay{
position:absolute;right:30px;top:calc(30px + env(safe-area-inset-top));background:#0713370c;color:var(--ink)}

.result-center{
position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:30px;pointer-events:none}

.result:not(.failure) .result-center{
opacity:var(--success-opacity,1);transform:translateY(var(--success-y,-10px)) scale(var(--success-scale,1))}

.color-art{
position:relative;flex:none;order:1;width:112px;height:112px;margin:0 0 34px;background:var(--cream);border-radius:50%;box-shadow:0 7px 0 #07133715,0 12px 32px #07133720;animation:medal-enter .62s cubic-bezier(.2,.7,.25,1) both}

.success-badge{
position:absolute;inset:8px;display:grid;place-items:center;border-radius:50%;background:var(--match)}

.success-countdown{
position:absolute;inset:-8px;width:128px;height:128px;overflow:visible;transform:rotate(-90deg);filter:drop-shadow(0 1px 2px #07133755)}

.success-countdown circle{
fill:none;stroke-width:6}
.countdown-track{
stroke:#FDF6E680}
.countdown-progress{
stroke:#FEC71A;stroke-linecap:round;stroke-dasharray:1 1}

.success-badge svg{
width:60px;height:60px;fill:none;stroke:white;stroke-width:4.2;stroke-linecap:round;stroke-linejoin:round}

.success-badge path{
stroke-dasharray:70;animation:check-draw .36s ease-out .16s both}

.success-rays{
position:absolute;inset:0;pointer-events:none}

.success-rays i{
position:absolute;inset:0;transform:rotate(var(--ray-angle))}

.success-rays i::after{
content:"";position:absolute;left:calc(50% - 3px);top:calc(50% - 7px);width:6px;height:14px;border-radius:4px;background:#FEC71A;opacity:0;animation:ray-out .7s ease-out .08s both}

.result-title{
order:0;font-size:24px;font-weight:600;line-height:1.2;letter-spacing:-.3px;margin:0 0 36px;color:var(--cream);text-shadow:0 2px 8px #07133790;animation:reward-title-in .42s ease-out .18s both}

.earned{
order:2;display:flex;align-items:baseline;justify-content:center;gap:5px;margin:0;min-width:132px;padding:14px 22px;border-radius:22px;background:#FEC71A;color:var(--ink);box-shadow:0 5px 0 #D78C02;font-size:28px;font-weight:600;line-height:1;font-variant-numeric:tabular-nums;animation:reward-points-in .54s cubic-bezier(.2,.7,.25,1) .12s both}

.earned small{
font-size:18px;font-weight:500}

.result-stats{
margin:0;padding:0;border:0}
.seal{
display:none}

.result .next{
position:absolute;left:30px;right:30px;bottom:calc(56px + env(safe-area-inset-bottom));width:auto}

.failure .color-art{
display:none}

.failure .result-center{
padding:30px 30px 100px}

.failure .seal{
display:grid;place-items:center;width:64px;height:64px;margin:0 0 20px;border-radius:50%;background:#FEC71A;box-shadow:0 4px 0 #D78C02}

.seal svg{
width:30px;height:30px;fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}

.failure .result-title{
order:initial;margin:0 0 12px;color:var(--ink);text-shadow:none;animation:none}

.failure .earned{
order:initial;min-width:0;padding:0;background:transparent;margin:0;box-shadow:none;animation:none}

.failure .earned small{
font-size:14px}

.failure .result-stats{
bottom:calc(136px + env(safe-area-inset-bottom));justify-content:center}
.failure .result-stats>span{
background:#0713370b;color:#071337a6}
.failure .result-stats b{
color:var(--ink)}

.urgent{
color:#FFB7B7}
@keyframes result-reveal{
from{
opacity:0}
to{
opacity:1}
}

@keyframes medal-enter{
0%{
transform:scale(.35) rotate(-14deg);opacity:0}
58%{
transform:scale(1.15) rotate(3deg);opacity:1}
82%{
transform:scale(.97) rotate(-1deg);opacity:1}
100%{
transform:scale(1) rotate(0);opacity:1}
}

@keyframes check-draw{
from{
stroke-dashoffset:70}
to{
stroke-dashoffset:0}
}

@keyframes ray-out{
0%{
transform:translateY(-34px) scale(.3);opacity:0}
20%{
opacity:1}
65%{
opacity:1}
100%{
transform:translateY(-86px) scale(.4);opacity:0}
}

@keyframes reward-title-in{
from{
opacity:0;transform:translateY(8px)}
to{
opacity:1;transform:translateY(0)}
}

@keyframes reward-points-in{
0%{
transform:translateY(14px) scale(.75);opacity:0}
65%{
transform:translateY(-3px) scale(1.1);opacity:1}
100%{
transform:translateY(0) scale(1);opacity:1}
}

@media(max-width:350px){
.target{
gap:10px;padding-left:14px;padding-right:10px;max-width:calc(100% - 82px)}
.target-name{
font-size:24px}
.target .swatch{
width:24px;height:24px}
.timer{
padding-left:10px;padding-right:10px}
.reticle{
width:144px;height:144px}
}

@media(max-height:510px){
.layout{
padding-top:20px;padding-bottom:30px}
.target{
height:44px}
.hud-controls{
top:20px}
.bottom,.result-stats{
bottom:30px}
.result .next{
bottom:36px}
.failure .result-stats{
bottom:116px}
.failure .result-center{
padding-bottom:95px}
.failure .seal{
width:50px;height:50px;margin-bottom:14px}
.failure .result-top .replay{
top:20px}
.result:not(.failure) .result-title{
margin-bottom:26px}
.color-art{
margin-bottom:26px}
}

.result.resuming .color-art,.result.resuming .success-badge,.result.resuming .success-badge path,.result.resuming .success-rays i::after,.result.resuming .result-title,.result.resuming .earned{
animation:none}

@media(prefers-reduced-motion:reduce){
*,*::before,*::after{
animation:none!important;transition:none!important}
}


/* entry.css */
/* The approved Satisgame opening: one 1.5 second, camera-free demonstration. */
.intro{
background:linear-gradient(160deg,#fffaf0,#FDF6E6 55%,#fff3d7)}

.intro::before{
content:"";position:absolute;left:-20%;right:-20%;top:59%;bottom:-2px;border-radius:50% 50% 0 0 / 8% 8% 0 0;background:linear-gradient(135deg,#f8d18c,#f9d998);pointer-events:none}

.intro-head{
position:absolute;left:30px;right:30px;top:14.5%;text-align:center}

.intro-colors{
display:flex;justify-content:center;gap:10px;margin-bottom:18px}
.intro-colors i{
width:28px;height:28px;flex:none;border-radius:50%;animation:dot-pop .3s both;animation-delay:calc(var(--i)*.04s)}

.wordmark{
font-size:24px;font-weight:600;line-height:1.15;letter-spacing:0;margin:0}

.entry-demo{
position:absolute;left:30px;right:30px;top:42%;height:34%;max-height:220px;isolation:isolate}

.intro-objects{
position:absolute;inset:0;width:100%;height:100%;object-fit:contain;display:block}

.demo-target{
position:absolute;left:calc(50% - 19px);top:-35px;width:38px;height:38px;background:#fff;border:1.5px solid #73747a;border-radius:50%;z-index:1;animation:demo-target .2s .05s both}

.demo-reticle{
position:absolute;left:calc(50% - 18px);top:calc(53% - 18px);width:36px;height:36px;border:1.4px solid white;border-radius:50%;z-index:2;filter:drop-shadow(0 1px 2px #07133740);animation:demo-find 1.4s .1s both;pointer-events:none}

.demo-match{
position:absolute;left:calc(50% + 9px);top:calc(53% - 32px);width:28px;height:28px;display:grid;place-items:center;border-radius:50%;border:2px solid white;background:#4DB923;z-index:3;animation:demo-match .2s 1.3s both;pointer-events:none}

.demo-match svg{
display:block;width:19px;height:19px;fill:none;stroke:white;stroke-width:4;stroke-linecap:round;stroke-linejoin:round}

.intro .start-camera{
position:absolute;left:30px;right:30px;bottom:calc(56px + env(safe-area-inset-bottom));width:auto}

.permission .back{
position:absolute;left:30px;top:calc(30px + env(safe-area-inset-top));padding:0;text-align:left}

@keyframes dot-pop{
from{
opacity:0;transform:translateY(6px) scale(.8)}
to{
opacity:1;transform:none}
}

@keyframes demo-target{
from{
opacity:0;transform:scale(.65)}
to{
opacity:1;transform:none}
}

@keyframes demo-find{
0%,12%{
opacity:0;transform:translateX(85px)}
22%{
opacity:1;transform:translateX(85px)}
48%{
transform:translateX(-85px)}
75%,100%{
opacity:1;transform:translateX(0)}
}

@keyframes demo-match{
from{
opacity:0;transform:scale(.4)}
to{
opacity:1;transform:none}
}

@media(max-height:510px){
.intro-head{
top:12%}
.entry-demo{
top:39%;height:34%}
.demo-target{
top:-30px;width:32px;height:32px;left:calc(50% - 16px)}
.intro .start-camera{
bottom:calc(36px + env(safe-area-inset-bottom))}
.permission .back{
top:20px}
}

@media(prefers-reduced-motion:reduce){
.intro-colors i,.demo-target,.demo-reticle,.demo-match{
animation:none}
.demo-reticle{
transform:none}
}


/* Feed reserves the rail (x >= 330) and CTA (y >= 490). */
#game.host-feed .intro{
display:block!important}

#game.host-feed .hud,#game.host-feed .permission,#game.host-feed .result{
visibility:hidden}

#game.host-feed .start-camera{
display:none!important}

#game.host-feed .intro-head{
top:16%;left:30px;right:30px}

#game.host-feed .entry-demo{
left:60px;right:60px;top:38%;height:31%;max-height:190px}

#game.host-feed .intro::before{
top:58%}

#game.host-feed .demo-reticle{
animation:standby-find 4s ease-in-out infinite}

#game.host-feed .demo-match{
animation:standby-match 4s ease-in-out infinite}

@keyframes standby-find{
0%,10%{
opacity:0;transform:translateX(68px)}
20%{
opacity:1;transform:translateX(68px)}
45%{
transform:translateX(-68px)}
70%,92%{
opacity:1;transform:none}
100%{
opacity:0;transform:none}
}

@keyframes standby-match{
0%,65%,100%{
opacity:0;transform:scale(.5)}
74%,92%{
opacity:1;transform:scale(1)}
}

@media(prefers-reduced-motion:reduce){
#game.host-feed .demo-reticle,#game.host-feed .demo-match{
animation:none}
}

`;
const sceneMarkup = `<main id="game"></main>`;
const labelKeys = {
  "Color Hunt": "GAME_TITLE"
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
  document.title = textSettings.GAME_TITLE || "Color Hunt";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);

  // gameModules
  await async function startGame() {
    // color.js
    var COLORS = [{
      id: "green",
      name: "Green",
      hex: "#38D66B",
      ranges: [[79, 169]],
      saturation: 22
    }, {
      id: "blue",
      name: "Blue",
      hex: "#3988FF",
      ranges: [[191, 264]],
      saturation: 25
    }, {
      id: "red",
      name: "Red",
      hex: "#FF4D57",
      ranges: [[0, 24], [336, 360]],
      saturation: 25
    }, {
      id: "yellow",
      name: "Yellow",
      hex: "#F5D43E",
      ranges: [[34, 78]],
      saturation: 25
    }, {
      id: "purple",
      name: "Purple",
      hex: "#B779EC",
      ranges: [[265, 330]],
      saturation: 22
    }];
    function hsv(r, g, b) {
      r /= 255;
      g /= 255;
      b /= 255;
      const hi = Math.max(r, g, b),
        lo = Math.min(r, g, b),
        d = hi - lo;
      let h = 0;
      if (d) {
        if (hi === r) h = ((g - b) / d + 6) % 6;else if (hi === g) h = (b - r) / d + 2;else h = (r - g) / d + 4;
        h *= 60;
      }
      return [h, hi ? d / hi * 100 : 0, hi * 100];
    }
    function matches(rgb, target) {
      const [h, s, v] = hsv(...rgb);
      if (target.black) {
        const y = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2],
          hi = Math.max(...rgb),
          chroma = hi - Math.min(...rgb);
        return y <= 52 && hi <= 62 && chroma <= Math.max(5, 0.25 * hi);
      }
      if (target.neutral) return s <= target.saturationMax && v >= target.valueMin && v <= target.valueMax;
      return v >= (target.valueMin ?? 16) && s >= target.saturation && s <= (target.saturationMax ?? 100) && target.ranges.some(([a, b]) => h >= a && h <= b);
    }
    function samplePixels(data, target, circleWidth = 0) {
      let hit = 0,
        total = 0,
        light = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (circleWidth) {
          const p = i / 4,
            x = p % circleWidth + 0.5 - circleWidth / 2,
            y = Math.floor(p / circleWidth) + 0.5 - circleWidth / 2;
          if (x * x + y * y > circleWidth * circleWidth / 4) continue;
        }
        const rgb = [data[i], data[i + 1], data[i + 2]];
        total++;
        if (Math.max(...rgb) >= 41) light++;
        if (matches(rgb, target)) hit++;
      }
      return {
        coverage: total ? hit / total : 0,
        lit: total ? light / total : 0
      };
    }
    var StableMatch = class {
      constructor(duration = 380) {
        this.duration = duration;
        this.coverage = 0.48;
        this.strict = false;
        this.reset();
      }
      reset() {
        this.held = 0;
        this.gap = 0;
      }
      update(coverage, dt) {
        if (this.strict && dt > 180) {
          this.reset();
          return 0;
        }
        dt = Math.min(dt, 80);
        if (coverage >= this.coverage) {
          this.held += dt;
          this.gap = 0;
        } else if (this.strict) {
          this.reset();
        } else {
          this.gap += dt;
          if (this.gap > 160) this.held = Math.max(0, this.held - dt * 2);
        }
        return Math.min(1, this.held / this.duration);
      }
    };
    function sampleRect(videoWidth, videoHeight, viewWidth, viewHeight, diameter) {
      const scale = Math.max(viewWidth / videoWidth, viewHeight / videoHeight);
      const size = diameter / scale;
      return {
        x: (videoWidth - size) / 2,
        y: (videoHeight - size) / 2,
        size
      };
    }

    // first-color.js
    function visibleRect(vw, vh, w, h) {
      const scale = Math.max(w / vw, h / vh);
      return {
        x: (vw - w / scale) / 2,
        y: (vh - h / scale) / 2,
        width: w / scale,
        height: h / scale
      };
    }

    // starter-color.js
    var STARTER_COLORS = [{
      id: "black",
      name: "Black",
      hex: "#242424",
      labelHex: "#D8DDD5",
      ink: "#fff",
      black: true,
      matchCoverage: 0.72,
      matchDuration: 750
    }, {
      id: "white",
      name: "White",
      hex: "#F4F3EA",
      labelHex: "#F4F3EA",
      ink: "#203027",
      neutral: true,
      saturationMax: 32,
      valueMin: 55,
      valueMax: 100
    }];
    function chooseStarterColor(data, w, h, {
      sampleSize = 6,
      top = 0,
      bottom = 0,
      random = Math.random
    } = {}) {
      const fallback = () => ({
        target: STARTER_COLORS[random() < 0.5 ? 0 : 1],
        source: "default",
        coverage: 0
      });
      if (!data || w < 1 || h < 1 || data.length < w * h * 4) return fallback();
      const y0 = Math.max(0, Math.ceil(top)),
        y1 = Math.min(h, Math.floor(h - bottom));
      if (y1 <= y0) return fallback();
      const radius = Math.max(2, sampleSize / 2),
        stride = Math.max(1, Math.floor(radius));
      const candidates = STARTER_COLORS.map(target => {
        const mask = new Uint8Array(w * h);
        let hits = 0,
          best = 0;
        for (let y = y0; y < y1; y++) for (let x = 0; x < w; x++) {
          const i = y * w + x,
            j = i * 4;
          mask[i] = matches([data[j], data[j + 1], data[j + 2]], target) ? 1 : 0;
          hits += mask[i];
        }
        for (let cy = y0 + radius; cy < y1 - radius; cy += stride) for (let cx = radius; cx < w - radius; cx += stride) {
          let match = 0,
            total = 0;
          for (let y = Math.floor(cy - radius); y <= Math.ceil(cy + radius); y++) for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x++) {
            if (x < 0 || x >= w || y < y0 || y >= y1 || (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 > radius ** 2) continue;
            total++;
            match += mask[y * w + x];
          }
          if (total) best = Math.max(best, match / total);
        }
        return {
          target,
          hits,
          best,
          coverage: hits / (w * (y1 - y0))
        };
      });
      const reachable = candidates.filter(c => c.best >= (c.target.matchCoverage ?? 0.48)).sort((a, b) => b.hits - a.hits);
      if (!reachable.length) return fallback();
      const chosen = reachable.length > 1 && reachable[0].hits === reachable[1].hits ? reachable[random() < 0.5 ? 0 : 1] : reachable[0];
      return {
        target: chosen.target,
        source: "visible-region",
        coverage: chosen.coverage
      };
    }

    // camera-stability.js
    function exposureSignature(pixels) {
      const histogram = new Uint32Array(256);
      let sum = 0,
        total = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const y = Math.round(0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2]);
        histogram[y]++;
        sum += y;
        total++;
      }
      let count = 0,
        p90 = 0;
      for (; p90 < 255; p90++) {
        count += histogram[p90];
        if (count >= total * 0.9) break;
      }
      return {
        mean: total ? sum / total : 0,
        p90
      };
    }
    var CameraStability = class {
      constructor({
        minimum = 1e3,
        stableFor = 300,
        maximum = 2500,
        minimumFrames = 10
      } = {}) {
        Object.assign(this, {
          minimum,
          stableFor,
          maximum,
          minimumFrames
        });
        this.reset();
      }
      reset() {
        this.firstAt = null;
        this.lastAt = null;
        this.frames = 0;
        this.samples = [];
        this.reason = null;
      }
      update(now, pixels) {
        if (this.lastAt !== null && now - this.lastAt > 250) this.reset();
        if (this.firstAt === null) this.firstAt = now;
        this.lastAt = now;
        this.frames++;
        this.samples.push({
          at: now,
          ...exposureSignature(pixels)
        });
        while (this.samples.length > 1 && this.samples[1].at <= now - this.stableFor) this.samples.shift();
        const elapsed = now - this.firstAt;
        if (elapsed < this.minimum || this.frames < this.minimumFrames) return false;
        const means = this.samples.map(s => s.mean),
          highs = this.samples.map(s => s.p90);
        const stable = this.samples.length >= 3 && now - this.samples[0].at >= this.stableFor && Math.max(...means) - Math.min(...means) <= 10 && Math.max(...highs) - Math.min(...highs) <= 14;
        if (stable || elapsed >= this.maximum) {
          this.reason = stable ? "stable" : "bounded";
          return true;
        }
        return false;
      }
    };

    // audio.js
    function createGameAudio() {
      let context = null,
        master = null,
        disposed = false,
        generation = 0;
      const groups = /* @__PURE__ */new Set();
      function disconnect(group) {
        clearTimeout(group.cleanup);
        groups.delete(group);
        for (const oscillator of group.voices) {
          try {
            oscillator.stop();
          } catch {}
        }
        for (const node of group.nodes) node.disconnect();
      }
      function retire(group, fade = 0) {
        if (!fade || context.state !== "running") {
          disconnect(group);
          return;
        }
        if (group.retired) return;
        group.retired = true;
        const at = context.currentTime;
        group.output.gain.cancelScheduledValues(at);
        group.output.gain.setValueAtTime(group.output.gain.value, at);
        group.output.gain.linearRampToValueAtTime(0, at + fade);
        clearTimeout(group.cleanup);
        group.cleanup = setTimeout(() => disconnect(group), fade * 1e3 + 30);
      }
      function tone(group, frequency, start, duration, level, {
        attack = 0.016,
        harmonics = true
      } = {}) {
        const partials = harmonics ? [[1, 1], [2, 0.1], [3, 0.015]] : [[1, 1]];
        for (const [multiple, strength] of partials) {
          const oscillator = context.createOscillator(),
            gain = context.createGain();
          group.voices.push(oscillator);
          group.nodes.push(oscillator, gain);
          const length = multiple === 1 ? duration : duration * 0.68,
            peak = level * strength;
          oscillator.type = "sine";
          oscillator.frequency.setValueAtTime(frequency * multiple, start);
          gain.gain.setValueAtTime(0, start);
          gain.gain.linearRampToValueAtTime(peak, start + attack);
          gain.gain.linearRampToValueAtTime(peak * 0.82, start + Math.max(attack + 0.012, length * 0.13));
          gain.gain.exponentialRampToValueAtTime(peak * 0.17, start + Math.min(length * 0.64, 0.25));
          gain.gain.exponentialRampToValueAtTime(1e-5, start + length);
          oscillator.connect(gain);
          gain.connect(group.filter);
          oscillator.start(start);
          oscillator.stop(start + length + 0.025);
          group.end = Math.max(group.end, start + length + 0.025);
        }
      }
      function sound(cue) {
        for (const group2 of groups) retire(group2, 0.03);
        while (groups.size > 1) disconnect(groups.values().next().value);
        const filter = context.createBiquadFilter(),
          output = context.createGain(),
          delay = context.createDelay(0.2),
          wet = context.createGain();
        filter.type = "lowpass";
        filter.frequency.value = 2800;
        filter.Q.value = 0.5;
        delay.delayTime.value = cue === "success" ? 0.115 : 0.08;
        wet.gain.value = cue === "success" ? 0.12 : 0.07;
        filter.connect(output);
        filter.connect(delay);
        delay.connect(wet);
        wet.connect(output);
        output.connect(master);
        const group = {
          filter,
          output,
          voices: [],
          nodes: [filter, output, delay, wet],
          end: context.currentTime,
          cleanup: 0,
          retired: false
        };
        groups.add(group);
        const at = context.currentTime + 8e-3;
        if (cue === "success") {
          for (const [frequency, offset, length, level] of [[523.2511, 0, 0.4, 0.23], [659.2551, 0.14, 0.43, 0.2], [783.9909, 0.28, 0.48, 0.21], [1046.5023, 0.46, 0.84, 0.24]]) tone(group, frequency, at + offset, length, level);
          for (const note of [261.6256, 391.9954]) tone(group, note, at + 0.23, 0.82, 0.036, {
            attack: 0.055,
            harmonics: false
          });
        } else if (cue === "fail") {
          tone(group, 391.9954, at, 0.25, 0.17, {
            attack: 0.024
          });
          tone(group, 261.6256, at + 0.13, 0.44, 0.19, {
            attack: 0.024
          });
        } else tone(group, 523.2511, at, 0.2, 0.17, {
          attack: 0.014
        });
        group.cleanup = setTimeout(() => disconnect(group), (group.end - context.currentTime + delay.delayTime.value + 0.07) * 1e3);
      }
      function ensure(cue, fromGesture) {
        if (disposed || document.hidden) return Promise.resolve(false);
        const mine = ++generation,
          requestedAt = performance.now();
        try {
          if (!context || context.state === "closed") {
            if (!fromGesture) return Promise.resolve(false);
            const Audio = window.AudioContext || window.webkitAudioContext;
            if (!Audio) return Promise.resolve(false);
            context = new Audio();
            master = context.createGain();
            master.gain.value = 0.8;
            const limiter = context.createDynamicsCompressor();
            limiter.threshold.value = -10;
            limiter.knee.value = 6;
            limiter.ratio.value = 12;
            limiter.attack.value = 3e-3;
            limiter.release.value = 0.16;
            master.connect(limiter);
            limiter.connect(context.destination);
          }
          const ready = () => {
            if (disposed || mine !== generation || document.hidden || context.state !== "running" || performance.now() - requestedAt > 350) return false;
            if (cue) sound(cue);
            return true;
          };
          if (context.state === "running") return Promise.resolve(ready());
          return context.resume().then(ready, () => false).catch(() => false);
        } catch {
          return Promise.resolve(false);
        }
      }
      function stop() {
        ++generation;
        for (const group of groups) disconnect(group);
      }
      return {
        unlock(cue = "click") {
          return ensure(cue, true);
        },
        play(cue) {
          return ensure(cue, false);
        },
        stop,
        suspend() {
          stop();
          if (context && context.state !== "closed") context.suspend().catch(() => {});
        },
        destroy() {
          if (disposed) return;
          disposed = true;
          stop();
          if (context && context.state !== "closed") context.close().catch(() => {});
        }
      };
    }

    // app.js
    var icons = {
      pause: '<path d="M8 5v14M16 5v14"/>',
      arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
      replay: '<path d="M5 9a8 8 0 1 1-1 7M5 4v5h5"/>',
      check: '<path d="m6 20 9 9L34 10"/>',
      camera: '<path d="M4 8h5l2-3h6l2 3h5v14H4z"/><circle cx="14" cy="15" r="4"/>'
    };
    var svg = (name, viewBox = "0 0 24 24") => `<svg viewBox="${viewBox}" aria-hidden="true">${icons[name]}</svg>`;
    var SUCCESS_DURATION = 3e3;
    function mountGame(root, {
      getMedia = () => navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: {
            ideal: "environment"
          },
          width: {
            ideal: 640
          },
          height: {
            ideal: 480
          },
          frameRate: {
            ideal: 30,
            max: 30
          }
        },
        audio: false
      }),
      config: config2 = {}
    } = {}) {
      let state = "intro",
        started = false,
        resumeResult = false,
        stream = null,
        requesting = false,
        destroyed = false,
        token = 0,
        raf = 0,
        lastTick = 0,
        lastFrameAt = 0,
        frameSerial = 0,
        seenFrame = -1,
        frameHandle = null,
        permissionTimer,
        pointsRaf = 0;
      let target = COLORS[0],
        remaining = config2.TIME_LIMIT || 10,
        round = 1,
        score = 0,
        streak = 0,
        earned = 0,
        lastCoverage = 0,
        pauseOrigin = "playing",
        manualPause = false;
      let pendingTarget = null,
        advanceFrame = 0,
        advanceStarted = 0,
        advanceRemaining = SUCCESS_DURATION,
        advanceGeneration = 0;
      let firstSelected = false,
        firstPickedAt = null,
        firstSelectionStartedAt = 0,
        streamSettled = false;
      const settling = new CameraStability(),
        audio = createGameAudio();
      const sceneCanvas = document.createElement("canvas"),
        sceneCtx = sceneCanvas.getContext("2d", {
          willReadFrequently: true
        });
      const chooseNext = () => {
        const pool = COLORS.filter(c => c.name !== target.name);
        return pool[Math.floor(Math.random() * pool.length)];
      };
      const tracker = new StableMatch(config2.MATCH_DURATION || 380),
        frameCanvas = document.createElement("canvas");
      frameCanvas.width = frameCanvas.height = 24;
      const ctx = frameCanvas.getContext("2d", {
        willReadFrequently: true
      });
      playableReplaceMarkup(root, `<video class="camera" playsinline autoplay muted aria-label="Camera view"></video><div class="shade"></div><section class="layout hud" hidden><div class="target" aria-label="Target color"><strong class="target-name">GREEN</strong><i class="swatch" aria-hidden="true"></i></div><div class="hud-controls"><div class="timer" aria-label="Time remaining"><strong>10.0</strong><span>s</span></div><button class="icon-button pause" aria-label="Pause">${svg("pause")}</button></div><div class="reticle" aria-label="Color match progress"><svg viewBox="0 0 156 156"><circle class="track-ring" cx="78" cy="78" r="72"/><circle class="progress-ring" cx="78" cy="78" r="72"/><circle class="sample-ring" cx="78" cy="78" r="18"/><path class="crosshair" d="M73 78h10M78 73v10"/></svg></div><div class="hint" hidden></div><div class="bottom"><div class="stat">Score <b class="score">0</b></div><div class="stat">Streak <b class="streak">0</b></div></div></section><section class="view intro"><div class="layout intro-layout"><div class="intro-head"><div class="intro-colors">${COLORS.map((c, i) => `<i style="background:${c.hex};--i:${i}"></i>`).join("")}</div><h1 class="wordmark">Color Hunt</h1></div><div class="entry-demo" role="img" aria-label="Find white on the cup"><i class="demo-target" aria-hidden="true"></i><img class="intro-objects" src="assets/intro-objects.png" alt="" width="1609" height="977" fetchpriority="high"><i class="demo-reticle" aria-hidden="true"></i><span class="demo-match" aria-hidden="true">${svg("check", "0 0 40 40")}</span></div><button class="primary start-camera">Open Camera</button></div></section><section class="view permission" hidden><div class="layout"><button class="secondary back" aria-label="Back to Start">Back to Start</button><div class="permission-center"><div class="camera-symbol">${svg("camera", "0 0 28 28")}</div><h2 class="permission-title"></h2><p class="permission-copy"></p></div><button class="primary retry-camera">Try Camera Again</button></div></section><section class="view result" hidden><div class="layout"><div class="result-top"><span class="result-color"><span class="result-color-name">Green</span></span><button class="icon-button replay" aria-label="Play Again">${svg("replay")}</button></div><div class="result-center"><div class="color-art" aria-hidden="true"><svg class="success-countdown" viewBox="0 0 128 128"><circle class="countdown-track" cx="64" cy="64" r="60"/><circle class="countdown-progress" cx="64" cy="64" r="60" pathLength="1"/></svg><span class="success-rays">${Array.from({
        length: 8
      }, (_, i) => `<i style="--ray-angle:${i * 45}deg"></i>`).join("")}</span><span class="success-badge">${svg("check", "0 0 40 40")}</span></div><div class="seal">${svg("check", "0 0 40 40")}</div><h2 class="result-title">Color found.</h2><p class="earned">+0 <small>pts</small></p><div class="result-stats"><span>Score <b class="result-score">0</b></span><span>Streak <b class="result-streak">0</b></span></div></div><button class="primary next" hidden>Play Again ${svg("arrow")}</button></div></section>`);
      const $ = s => root.querySelector(s),
        video = $("video"),
        hud = $(".hud"),
        intro = $(".intro"),
        permission = $(".permission"),
        result = $(".result");
      video.muted = true;
      const emit = () => {
        root.dataset.state = state;
        root.dataset.target = firstSelected || round > 1 ? target.id : "";
        root.dataset.firstSelected = String(firstSelected);
        root.dataset.pickDelayMs = firstPickedAt == null ? "" : String(Math.round(firstPickedAt - firstSelectionStartedAt));
        root.dataset.score = score;
        root.dataset.streak = streak;
        root.dataset.round = round;
        root.dataset.timed = String(started && firstSelected && streamSettled);
        root.dataset.cameraSettled = String(streamSettled);
        root.dataset.settleFrames = String(settling.frames);
        root.dataset.settleReason = settling.reason || "";
        root.dataset.remaining = started ? remaining.toFixed(2) : "";
        root.dataset.coverage = lastCoverage.toFixed(3);
        root.dispatchEvent(new CustomEvent("colorhuntstate", {
          detail: {
            state,
            target: firstSelected || round > 1 ? target.id : null,
            firstSelected,
            firstPickedAt,
            score,
            streak,
            round,
            timed: started && firstSelected && streamSettled,
            remaining: started ? remaining : null
          }
        }));
      };
      function paintAdvance(left) {
        const circle = $(".countdown-progress");
        if (!circle) return;
        const fraction = Math.max(0, Math.min(1, left / SUCCESS_DURATION)),
          elapsed = Math.max(0, SUCCESS_DURATION - left);
        circle.setAttribute("stroke-dashoffset", String(-(1 - fraction)));
        const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches,
          fade = Math.min(1, left / 220);
        result.style.setProperty("--success-opacity", fade);
        result.style.setProperty("--success-veil-opacity", fade * (result.classList.contains("resuming") || reduce ? 1 : Math.min(1, elapsed / 200)));
        result.style.setProperty("--success-y", -10 - (reduce ? 0 : 6 * (1 - fade)) + "px");
        result.style.setProperty("--success-scale", String(reduce ? 1 : 0.96 + 0.04 * fade));
      }
      function pauseAdvance() {
        ++advanceGeneration;
        if (advanceFrame) {
          cancelAnimationFrame(advanceFrame);
          advanceRemaining = Math.max(0, advanceRemaining - (performance.now() - advanceStarted));
          advanceFrame = 0;
          paintAdvance(advanceRemaining);
        }
      }
      function cancelAdvance() {
        pauseAdvance();
        advanceRemaining = SUCCESS_DURATION;
        pendingTarget = null;
      }
      function scheduleAdvance() {
        if (state !== "success" || destroyed || document.hidden || manualPause || advanceFrame) return;
        const generation = ++advanceGeneration;
        advanceStarted = performance.now();
        paintAdvance(advanceRemaining);
        const advance = now => {
          if (generation !== advanceGeneration || destroyed || state !== "success") return;
          advanceFrame = 0;
          const left = Math.min(advanceRemaining, Math.max(0, advanceRemaining - (now - advanceStarted)));
          paintAdvance(left);
          if (document.hidden || manualPause) {
            advanceRemaining = left;
            return;
          }
          if (left <= 0) {
            nextRound(false);
            return;
          }
          advanceFrame = requestAnimationFrame(advance);
        };
        advanceFrame = requestAnimationFrame(advance);
      }
      function showState(next) {
        state = next;
        hud.hidden = !["playing", "settling"].includes(next);
        $(".target").hidden = next === "settling" && !firstSelected;
        $(".timer").hidden = next === "settling";
        permission.hidden = !["waiting", "permission", "paused"].includes(next);
        result.hidden = !["success", "timeout"].includes(next);
        intro.hidden = next !== "intro";
        emit();
      }
      function setTarget(c) {
        target = c;
        tracker.duration = c.matchDuration || config2.MATCH_DURATION || 380;
        tracker.coverage = c.matchCoverage ?? 0.48;
        tracker.strict = !!c.black;
        tracker.reset();
        root.style.setProperty("--target", c.hex);
        root.style.setProperty("--target-label", c.labelHex || c.hex);
        root.style.setProperty("--target-ink", c.ink || "#fff");
        $(".target-name").textContent = c.name;
        $(".target").setAttribute("aria-label", `Find ${c.name}`);
        $(".result-color-name").textContent = c.name;
        result.style.setProperty("--result-target", c.hex);
        emit();
      }
      function resetFirstColor() {
        firstSelected = false;
        firstPickedAt = null;
        firstSelectionStartedAt = performance.now();
        emit();
      }
      function readScene() {
        const bounds = root.getBoundingClientRect();
        if (bounds.width < 1 || bounds.height < 1 || !video.videoWidth || !video.videoHeight) return null;
        const scale = 64 / bounds.width;
        sceneCanvas.width = 64;
        sceneCanvas.height = Math.round(bounds.height * scale);
        const crop = visibleRect(video.videoWidth, video.videoHeight, bounds.width, bounds.height);
        sceneCtx.drawImage(video, crop.x, crop.y, crop.width, crop.height, 0, 0, sceneCanvas.width, sceneCanvas.height);
        return {
          pixels: sceneCtx.getImageData(0, 0, sceneCanvas.width, sceneCanvas.height).data,
          w: sceneCanvas.width,
          h: sceneCanvas.height,
          scale,
          bounds
        };
      }
      function selectStarterColor(now) {
        if (firstSelected || round !== 1) return;
        let selection = chooseStarterColor(null, 0, 0);
        try {
          const scene = readScene();
          if (scene) {
            const diameter = scene.bounds.width <= 350 ? 144 : 156;
            selection = chooseStarterColor(scene.pixels, scene.w, scene.h, {
              sampleSize: diameter * 0.23 * scene.scale,
              top: 110 * scene.scale,
              bottom: 85 * scene.scale
            });
          }
        } catch {}
        firstSelected = true;
        firstPickedAt = now;
        root.dataset.starterSource = selection.source;
        setTarget(selection.target);
        tracker.reset();
      }
      function updateHud() {
        $(".timer").hidden = state === "settling";
        $(".timer strong").textContent = remaining.toFixed(1);
        $(".timer").classList.toggle("urgent", remaining <= 3);
        $(".score").textContent = score;
        $(".streak").textContent = streak;
        $(".progress-ring").style.strokeDashoffset = 452.39 * (1 - Math.min(1, tracker.held / tracker.duration));
        $(".reticle").setAttribute("aria-valuenow", Math.round(100 * tracker.held / tracker.duration));
        emit();
      }
      function stopCamera() {
        streamSettled = false;
        settling.reset();
        ++token;
        requesting = false;
        clearTimeout(permissionTimer);
        if (frameHandle !== null && video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(frameHandle);
        frameHandle = null;
        cancelAnimationFrame(raf);
        raf = 0;
        const old = stream;
        stream = null;
        if (old) old.getTracks().forEach(t => t.stop());
        video.pause();
        video.srcObject = null;
      }
      function notice(title, copy, button = "Try Camera Again", next = "permission", disabled = false) {
        if (next !== "waiting") audio.stop();
        $(".permission-title").textContent = title;
        $(".permission-copy").textContent = copy;
        $(".retry-camera").textContent = button;
        $(".retry-camera").disabled = disabled;
        showState(next);
      }
      function loopFrames() {
        if (!stream || destroyed || !video.requestVideoFrameCallback) return;
        frameHandle = video.requestVideoFrameCallback(() => {
          frameSerial++;
          lastFrameAt = performance.now();
          loopFrames();
        });
      }
      function readyToPlay() {
        if (destroyed || document.hidden || manualPause || !started || !stream || video.readyState < 2 || !video.videoWidth) return;
        if (!streamSettled) {
          settling.reset();
          root.dataset.settleElapsedMs = "";
          $(".hint").hidden = true;
          tracker.reset();
          lastCoverage = 0;
          lastTick = performance.now();
          lastFrameAt = lastTick;
          seenFrame = video.requestVideoFrameCallback ? frameSerial : video.currentTime;
          showState("settling");
          updateHud();
          cancelAnimationFrame(raf);
          raf = requestAnimationFrame(tick);
          return;
        }
        if (resumeResult) {
          resumeResult = false;
          result.classList.add("resuming");
          cancelAnimationFrame(pointsRaf);
          $(".points-value").textContent = "+" + earned;
          showState("success");
          scheduleAdvance();
          return;
        }
        selectStarterColor(performance.now());
        tracker.reset();
        lastCoverage = 0;
        lastTick = performance.now();
        lastFrameAt = lastTick;
        seenFrame = video.requestVideoFrameCallback ? frameSerial : video.currentTime;
        showState("playing");
        updateHud();
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(tick);
      }
      async function requestCamera() {
        if (!started || requesting || destroyed || document.hidden) return;
        if (stream?.getVideoTracks().some(t => t.readyState === "live") && video.readyState >= 2 && !video.paused) {
          readyToPlay();
          return;
        }
        stopCamera();
        requesting = true;
        const mine = token;
        if (started) notice("Camera opening", "Allow camera access in your browser.", "Waiting for Camera", "waiting", true);
        permissionTimer = setTimeout(() => {
          if (mine === token && requesting && started) notice("Camera permission needed", "Allow camera access in your browser, then try again.");
        }, 15e3);
        let readyTimeout;
        try {
          if (!navigator.mediaDevices && !config2.TEST_MEDIA) throw new DOMException("Camera unavailable", "NotSupportedError");
          const acquired = await getMedia();
          if (mine !== token || destroyed || document.hidden) {
            acquired.getTracks().forEach(t => t.stop());
            return;
          }
          clearTimeout(permissionTimer);
          stream = acquired;
          video.srcObject = stream;
          stream.getVideoTracks().forEach(track => {
            track.addEventListener("ended", () => {
              if (stream === acquired) {
                if (state === "success") {
                  resumeResult = true;
                  pauseAdvance();
                }
                stopCamera();
                tracker.reset();
                cameraError = {
                  title: "Camera disconnected",
                  copy: "Reconnect your camera, then try again."
                };
                if (started) notice(cameraError.title, cameraError.copy);
              }
            });
            track.addEventListener("mute", () => {
              lastFrameAt = performance.now() - 1600;
            });
          });
          await Promise.race([(async () => {
            await video.play();
            if (video.readyState >= 2 && video.videoWidth) return;
            await new Promise(resolve => video.addEventListener("loadeddata", resolve, {
              once: true
            }));
          })(), new Promise((_, reject) => {
            readyTimeout = setTimeout(() => reject(new DOMException("No frames", "NotReadableError")), 7e3);
          })]);
          clearTimeout(readyTimeout);
          if (mine !== token || destroyed || document.hidden) return;
          requesting = false;
          loopFrames();
          readyToPlay();
        } catch (error) {
          clearTimeout(readyTimeout);
          if (mine !== token || destroyed) return;
          stopCamera();
          const denied = ["NotAllowedError", "SecurityError"].includes(error.name);
          const missing = ["NotFoundError", "NotSupportedError"].includes(error.name);
          const title = denied ? "Camera is blocked" : missing ? "Camera unavailable" : "Camera not ready";
          const copy = denied ? "Allow camera access in browser settings, then try again." : missing ? "Open this game on a device with a camera." : "Check that another app is not using your camera, then try again.";
          cameraError = {
            title,
            copy
          };
          if (started) notice(title, copy);
        }
      }
      let cameraError = null;
      function tick(now) {
        if (!["playing", "settling"].includes(state) || document.hidden || !stream || destroyed) return;
        if (video.readyState < 2 || video.paused || !video.videoWidth) {
          tracker.reset();
          if (state === "settling") settling.reset();
          if (now - lastFrameAt > 1800) {
            stopCamera();
            notice("Camera paused", "Check your camera, then try again.");
            return;
          }
          lastTick = now;
          raf = requestAnimationFrame(tick);
          return;
        }
        const fresh = video.requestVideoFrameCallback ? frameSerial !== seenFrame : video.currentTime !== seenFrame;
        if (!fresh) {
          if (now - lastFrameAt > 1800) {
            stopCamera();
            tracker.reset();
            notice("Camera paused", "Check your camera, then try again.");
            return;
          }
          raf = requestAnimationFrame(tick);
          return;
        }
        seenFrame = video.requestVideoFrameCallback ? frameSerial : video.currentTime;
        if (!video.requestVideoFrameCallback) {
          lastFrameAt = now;
        }
        if (state === "settling") {
          try {
            const scene = readScene();
            tracker.reset();
            lastCoverage = 0;
            if (scene && settling.update(now, scene.pixels)) {
              streamSettled = true;
              root.dataset.settleElapsedMs = String(Math.round(now - settling.firstAt));
              readyToPlay();
              return;
            }
          } catch {
            stopCamera();
            notice("Camera not ready", "Check your camera, then try again.");
            return;
          }
          updateHud();
          raf = requestAnimationFrame(tick);
          return;
        }
        const dt = Math.max(0, now - lastTick);
        lastTick = now;
        const bounds = root.getBoundingClientRect(),
          diameter = $(".reticle").getBoundingClientRect().width * 0.23;
        const r = sampleRect(video.videoWidth, video.videoHeight, bounds.width, bounds.height, diameter);
        try {
          ctx.drawImage(video, r.x, r.y, r.size, r.size, 0, 0, 24, 24);
          const stats = samplePixels(ctx.getImageData(0, 0, 24, 24).data, target, 24);
          lastCoverage = stats.coverage;
          const progress = tracker.update(lastCoverage, dt);
          remaining = Math.max(0, remaining - dt / 1e3);
          $(".hint").hidden = target.black || stats.lit > 0.25 || stats.coverage >= tracker.coverage;
          $(".hint").textContent = "More light";
          updateHud();
          if (remaining <= 0) {
            finish(false);
            return;
          }
          if (progress >= 1) {
            finish(true);
            return;
          }
        } catch {
          stopCamera();
          notice("Camera not ready", "Check your camera, then try again.");
          return;
        }
        raf = requestAnimationFrame(tick);
      }
      function finish(won) {
        cancelAnimationFrame(raf);
        raf = 0;
        if (!won) stopCamera();
        cancelAdvance();
        if (won) {
          earned = Math.ceil(remaining * 10);
          score += earned;
          streak++;
          pendingTarget = chooseNext();
        } else {
          earned = 0;
          streak = 0;
        }
        result.classList.remove("resuming");
        result.classList.toggle("failure", !won);
        $(".result-title").textContent = won ? "Color Found!" : "Time’s up.";
        $(".result-top").hidden = won;
        $(".result-stats").hidden = won;
        $(".result-color-name").textContent = target.name;
        result.style.setProperty("--result-target", target.hex);
        playableReplaceMarkup($(".earned"), won ? `<span class="points-value">+0</span> <small>pts</small>` : `${score} <small>pts</small>`);
        $(".result-score").textContent = score;
        $(".result-streak").textContent = streak;
        $(".next").hidden = won;
        playableReplaceMarkup($(".seal"), won ? svg("check", "0 0 40 40") : svg("replay"));
        showState(won ? "success" : "timeout");
        audio.play(won ? "success" : "fail");
        if (won) {
          const start = performance.now();
          const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
          const count = now => {
            if (state !== "success" || destroyed) return;
            const t = reduce ? 1 : Math.min(1, (now - start) / 620);
            $(".points-value").textContent = "+" + Math.round(earned * (1 - Math.pow(1 - t, 3)));
            if (t < 1) pointsRaf = requestAnimationFrame(count);
          };
          pointsRaf = requestAnimationFrame(count);
          if (navigator.userActivation?.hasBeenActive && navigator.vibrate) navigator.vibrate([25, 40, 45]);
          scheduleAdvance();
        }
      }
      function nextRound(reset = false) {
        if (!started || requesting || destroyed) return;
        if (!reset) audio.play("click");
        const next = reset ? COLORS[0] : pendingTarget || chooseNext();
        cancelAdvance();
        cancelAnimationFrame(pointsRaf);
        cameraError = null;
        manualPause = false;
        resumeResult = false;
        if (reset) {
          score = 0;
          streak = 0;
          round = 1;
        } else round++;
        remaining = config2.TIME_LIMIT || 10;
        tracker.reset();
        setTarget(next);
        if (reset) resetFirstColor();
        updateHud();
        requestCamera();
      }
      const replay = () => {
        audio.unlock();
        nextRound(true);
      };
      $(".next").addEventListener("click", replay);
      $(".replay").addEventListener("click", replay);
      $(".pause").addEventListener("click", () => {
        audio.suspend();
        manualPause = true;
        pauseOrigin = "playing";
        stopCamera();
        tracker.reset();
        notice("Paused", "Your color will be here.", "Resume", "paused");
      });
      $(".retry-camera").addEventListener("click", () => {
        audio.unlock();
        manualPause = false;
        cameraError = null;
        if (requesting) stopCamera();
        requestCamera();
      });
      function backToStart() {
        audio.suspend();
        started = false;
        manualPause = false;
        resumeResult = false;
        cameraError = null;
        cancelAdvance();
        cancelAnimationFrame(pointsRaf);
        stopCamera();
        score = 0;
        streak = 0;
        round = 1;
        remaining = config2.TIME_LIMIT || 10;
        lastCoverage = 0;
        tracker.reset();
        setTarget(COLORS[0]);
        resetFirstColor();
        updateHud();
        showState("intro");
      }
      function startCamera() {
        if (started || destroyed) return;
        audio.unlock();
        started = true;
        manualPause = false;
        cameraError = null;
        resetFirstColor();
        requestCamera();
      }
      $(".start-camera").addEventListener("click", startCamera);
      root.querySelectorAll(".back").forEach(button => button.addEventListener("click", backToStart));
      function suspendSession() {
        if (!started || destroyed) return;
        audio.suspend();
        if (["playing", "waiting", "settling", "success"].includes(state)) {
          pauseOrigin = state;
          if (state === "success") resumeResult = true;
          pauseAdvance();
          stopCamera();
          tracker.reset();
          manualPause = true;
          notice("Paused", "Your color will be here.", "Resume", "paused");
        } else stopCamera();
      }
      function onVisibility() {
        if (document.hidden) suspendSession();
      }
      function onPageHide() {
        suspendSession();
      }
      document.addEventListener("visibilitychange", onVisibility);
      window.addEventListener("pagehide", onPageHide);
      setTarget(COLORS[0]);
      resetFirstColor();
      showState("intro");
      const host = window.PlayableHostV1?.(window, {
        phase: () => state,
        start: startCamera,
        activity(active) {
          root.classList.toggle("host-feed", !active);
          if (!active) suspendSession();
        }
      });
      if (host?.enabled) root.classList.add("host-feed");
      return {
        snapshot: () => ({
          pickDelayMs: firstPickedAt == null ? null : Math.round(firstPickedAt - firstSelectionStartedAt),
          state,
          target: firstSelected || round > 1 ? target.id : null,
          firstSelected,
          firstPickedAt,
          score,
          streak,
          round,
          timed: started && firstSelected && streamSettled,
          remaining: started ? remaining : null,
          coverage: lastCoverage,
          held: tracker.held,
          streamLive: !!stream?.getVideoTracks().some(t => t.readyState === "live"),
          requesting
        }),
        destroy() {
          destroyed = true;
          audio.destroy();
          cancelAdvance();
          cancelAnimationFrame(pointsRaf);
          stopCamera();
          document.removeEventListener("visibilitychange", onVisibility);
          window.removeEventListener("pagehide", onPageHide);
          playableReplaceMarkup(root, "");
        }
      };
    }

    // entry.js
    var raw = await fetch("./game.config.json").then(r => r.json()).catch(() => ({}));
    var config = Object.fromEntries((raw.tweaks || []).map(t => [t.id, t.value]));
    mountGame(document.querySelector("#game"), {
      config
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
