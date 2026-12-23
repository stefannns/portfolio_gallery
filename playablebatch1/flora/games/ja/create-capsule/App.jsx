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
@font-face{
font-family:'Special Elite';src:url(assets/fonts/SpecialElite-Regular.ttf) format('truetype');font-display:swap}

@font-face{
font-family:'Gochi Hand';src:url(assets/fonts/GochiHand-Regular.ttf) format('truetype');font-display:swap}

@font-face{
font-family:'Amatic SC';font-weight:700;src:url(assets/fonts/AmaticSC-Bold.ttf) format('truetype');font-display:swap}

html,body{
height:100%}

body{
margin:0;transition:background .4s;background:#F3F1EA;overflow:hidden;touch-action:none;-webkit-tap-highlight-color:transparent}

#paper{
position:fixed;inset:0;width:100%;height:100%;pointer-events:none;mix-blend-mode:multiply;opacity:.2}

#fit{
position:absolute;left:50%;top:50%;width:390px;height:598px;transform-origin:0 0}

body.paused *{
animation-play-state:paused!important}

.if,.for{
display:contents}
.if[hidden]{
display:none}


button{
font:inherit;color:inherit;border:0;padding:0;background:none;cursor:pointer}

@keyframes myg-pulse{
0%{
transform:scale(.86);opacity:.95}
70%,100%{
transform:scale(1.5);opacity:0}
}

@keyframes myg-nudge{
0%,100%{
transform:translate(0,0) scale(.94);opacity:.7}
50%{
transform:translate(0,5px) scale(1.06);opacity:1}
}

@keyframes myg-point{
0%,100%{
transform:translate(0,0)}
50%{
transform:translate(-5px,11px)}
}

@keyframes myg-upload{
from{
width:8%}
to{
width:100%}
}

@keyframes myg-breathe{
0%,100%{
transform:scale(.96);opacity:.78}
50%{
transform:scale(1.07);opacity:1}
}

@keyframes myg-swipe{
0%{
transform:translateX(0);opacity:0}
15%{
opacity:1}
75%{
transform:translateX(104px);opacity:1}
100%{
transform:translateX(104px);opacity:0}
}

@keyframes myg-x0{
to{
transform:translateX(-7px)}
}
@keyframes myg-y0{
0%{
transform:translateY(0) rotate(0deg) scale(.4);opacity:0;animation-timing-function:cubic-bezier(.15,.7,.4,1)}
9%{
opacity:1}
36%{
transform:translateY(-59px) rotate(-109deg) scale(1);animation-timing-function:cubic-bezier(.5,0,.9,.7)}
80%{
opacity:1}
100%{
transform:translateY(83px) rotate(-271deg) scale(1);opacity:0}
}
@keyframes myg-x1{
to{
transform:translateX(9px)}
}
@keyframes myg-y1{
0%{
transform:translateY(0) rotate(0deg) scale(.4);opacity:0;animation-timing-function:cubic-bezier(.15,.7,.4,1)}
9%{
opacity:1}
36%{
transform:translateY(-33px) rotate(-75deg) scale(1);animation-timing-function:cubic-bezier(.5,0,.9,.7)}
80%{
opacity:1}
100%{
transform:translateY(63px) rotate(-189deg) scale(1);opacity:0}
}
@keyframes myg-x2{
to{
transform:translateX(-38px)}
}
@keyframes myg-y2{
0%{
transform:translateY(0) rotate(0deg) scale(.4);opacity:0;animation-timing-function:cubic-bezier(.15,.7,.4,1)}
9%{
opacity:1}
36%{
transform:translateY(-40px) rotate(59deg) scale(1);animation-timing-function:cubic-bezier(.5,0,.9,.7)}
80%{
opacity:1}
100%{
transform:translateY(90px) rotate(149deg) scale(1);opacity:0}
}
@keyframes myg-x3{
to{
transform:translateX(-15px)}
}
@keyframes myg-y3{
0%{
transform:translateY(0) rotate(0deg) scale(.4);opacity:0;animation-timing-function:cubic-bezier(.15,.7,.4,1)}
9%{
opacity:1}
36%{
transform:translateY(-34px) rotate(-63deg) scale(1);animation-timing-function:cubic-bezier(.5,0,.9,.7)}
80%{
opacity:1}
100%{
transform:translateY(93px) rotate(-158deg) scale(1);opacity:0}
}
@keyframes myg-x4{
to{
transform:translateX(-33px)}
}
@keyframes myg-y4{
0%{
transform:translateY(0) rotate(0deg) scale(.4);opacity:0;animation-timing-function:cubic-bezier(.15,.7,.4,1)}
9%{
opacity:1}
36%{
transform:translateY(-68px) rotate(-61deg) scale(1);animation-timing-function:cubic-bezier(.5,0,.9,.7)}
80%{
opacity:1}
100%{
transform:translateY(67px) rotate(-153deg) scale(1);opacity:0}
}
@keyframes myg-x5{
to{
transform:translateX(-22px)}
}
@keyframes myg-y5{
0%{
transform:translateY(0) rotate(0deg) scale(.4);opacity:0;animation-timing-function:cubic-bezier(.15,.7,.4,1)}
9%{
opacity:1}
36%{
transform:translateY(-43px) rotate(-67deg) scale(1);animation-timing-function:cubic-bezier(.5,0,.9,.7)}
80%{
opacity:1}
100%{
transform:translateY(45px) rotate(-167deg) scale(1);opacity:0}
}
@keyframes myg-x6{
to{
transform:translateX(-55px)}
}
@keyframes myg-y6{
0%{
transform:translateY(0) rotate(0deg) scale(.4);opacity:0;animation-timing-function:cubic-bezier(.15,.7,.4,1)}
9%{
opacity:1}
36%{
transform:translateY(-56px) rotate(74deg) scale(1);animation-timing-function:cubic-bezier(.5,0,.9,.7)}
80%{
opacity:1}
100%{
transform:translateY(55px) rotate(184deg) scale(1);opacity:0}
}
@keyframes myg-x7{
to{
transform:translateX(-13px)}
}
@keyframes myg-y7{
0%{
transform:translateY(0) rotate(0deg) scale(.4);opacity:0;animation-timing-function:cubic-bezier(.15,.7,.4,1)}
9%{
opacity:1}
36%{
transform:translateY(-58px) rotate(-116deg) scale(1);animation-timing-function:cubic-bezier(.5,0,.9,.7)}
80%{
opacity:1}
100%{
transform:translateY(38px) rotate(-291deg) scale(1);opacity:0}
}
@keyframes myg-x8{
to{
transform:translateX(6px)}
}
@keyframes myg-y8{
0%{
transform:translateY(0) rotate(0deg) scale(.4);opacity:0;animation-timing-function:cubic-bezier(.15,.7,.4,1)}
9%{
opacity:1}
36%{
transform:translateY(-43px) rotate(-81deg) scale(1);animation-timing-function:cubic-bezier(.5,0,.9,.7)}
80%{
opacity:1}
100%{
transform:translateY(70px) rotate(-202deg) scale(1);opacity:0}
}
@keyframes myg-x9{
to{
transform:translateX(-32px)}
}
@keyframes myg-y9{
0%{
transform:translateY(0) rotate(0deg) scale(.4);opacity:0;animation-timing-function:cubic-bezier(.15,.7,.4,1)}
9%{
opacity:1}
36%{
transform:translateY(-38px) rotate(73deg) scale(1);animation-timing-function:cubic-bezier(.5,0,.9,.7)}
80%{
opacity:1}
100%{
transform:translateY(84px) rotate(182deg) scale(1);opacity:0}
}

@keyframes myg-caret{
50%{
opacity:0}
}

@keyframes myg-stamp{
0%{
transform:rotate(-7deg) scale(1.7);opacity:0}
45%{
transform:rotate(-7deg) scale(.94);opacity:1}
100%{
transform:rotate(-7deg) scale(1);opacity:1}
}

@keyframes myg-bump{
0%,100%{
transform:translate(0,0)}
35%{
transform:translate(-3px,1px)}
70%{
transform:translate(3px,-1px)}
}

.myg-bumping{
animation:myg-bump .18s}

@keyframes myg-ring{
0%,100%{
transform:scale(1)}
50%{
transform:scale(1.14)}
}

@media(prefers-reduced-motion:reduce){
.myg-anim{
animation:none!important}
.myg-swipe{
opacity:1!important;transform:translateX(104px)!important}
.myg-device,.myg-screen{
transition:none!important}
}



@font-face{
font-family:FloraJP;src:url("assets/flora-jp.woff");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}
body,button,input,textarea,select{
font-family:FloraJP,system-ui,sans-serif}
h1,h2,h3{
font-family:FloraJP,system-ui,sans-serif}
html[lang=ja]{
line-break:strict}

[data-for="0"]{
font-size:40px!important}
[data-for="1"]{
font-size:49px!important}
[data-for="2"]{
font-size:66px!important}
[data-for="3"],[data-for="4"]{
font-size:42px!important}


.ja-preview,.ja-tools,.ja-post,.ja-tilt{
pointer-events:none;box-sizing:border-box}

.ja-preview{
position:absolute;overflow:hidden;background:#235fd9;color:#fff7dc;font-weight:700}

.ja-preview img{
position:absolute;inset:0;width:100%;height:100%;clip-path:inset(13% 0 25% 0)}

.ja-preview .top,.ja-preview .bottom{
position:absolute;left:0;right:0;display:flex;align-items:center;justify-content:space-between;line-height:1.22}

.ja-preview .top{
top:0;height:13%;padding:0 8%;font-size:.81em}

.ja-preview .bottom{
bottom:0;height:25%;text-align:center;justify-content:center}

.ja-tools{
position:absolute;left:15px;top:354px;width:142px;display:flex;justify-content:space-between;color:#a4a6aa;font-size:8px;padding-top:23px}

.ja-tools span{
width:24%;text-align:center}

.ja-tools img{
position:absolute;top:0;left:0;width:142px;height:31px;opacity:.55;clip-path:inset(0 0 34% 0)}

.ja-tilt{
display:inline-flex;gap:3px;align-items:center;border-radius:12px;background:#3c3b3d;padding:1px 7px 1px 3px;font-size:12px}

.ja-tilt i{
width:20px;height:21px;background:url('assets/tilt.png') no-repeat left center/61px 23px;border-radius:12px}

.ja-post{
display:flex;gap:5px;align-items:center;justify-content:center;border-radius:17px;background:#fff;width:115px;height:34px;color:#111;font-size:13px;font-weight:700}

.ja-post i{
background:#111;color:#fff;border-radius:50%;font:700 13px/15px sans-serif;text-align:center;width:15px;height:15px}

`;
const sceneMarkup = `<svg id="paper" aria-hidden="true"><filter id="pg" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="2"></feTurbulence><feColorMatrix type="matrix" values="0 0 0 0 0.35  0 0 0 0 0.3  0 0 0 0 0.22  1.3 0 0 0 -0.5"></feColorMatrix></filter><rect width="100%" height="100%" filter="url(#pg)"></rect></svg>
<div id="fit">
<div id="game-root" style="width: 390px; height: 598px; position: absolute; left: 0; top: 0; overflow: hidden; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; user-select: none; -webkit-user-select: none">

<svg aria-hidden="true" width="0" height="0" style="position: absolute">
<defs>
<filter id="myg-rough" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.03" numOctaves="1" seed="7" result="n"></feTurbulence><feDisplacementMap in="SourceGraphic" in2="n" scale="3" xChannelSelector="R" yChannelSelector="G"></feDisplacementMap></filter>
<filter id="myg-grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="1" seed="11"></feTurbulence><feColorMatrix type="matrix" values="0 0 0 0 0.16  0 0 0 0 0.12  0 0 0 0 0.08  1.4 0 0 0 -0.62"></feColorMatrix></filter>
<filter id="myg-wob" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.034" numOctaves="1" seed="5" result="n"></feTurbulence><feDisplacementMap in="SourceGraphic" in2="n" scale="4" xChannelSelector="R" yChannelSelector="G"></feDisplacementMap></filter>
<filter id="myg-crayon" x="-20%" y="-20%" width="140%" height="140%"><feTurbulence type="fractalNoise" baseFrequency="0.75" numOctaves="2" seed="4" result="n"></feTurbulence><feDisplacementMap in="SourceGraphic" in2="n" scale="2.4" xChannelSelector="R" yChannelSelector="G" result="d"></feDisplacementMap><feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -2.4 1.95" result="h"></feColorMatrix><feComposite in="d" in2="h" operator="in"></feComposite></filter>
<filter id="myg-hand" x="-4%" y="-3%" width="108%" height="106%"><feTurbulence type="fractalNoise" baseFrequency="0.018" numOctaves="2" seed="9" result="n"></feTurbulence><feDisplacementMap in="SourceGraphic" in2="n" scale="3.5" xChannelSelector="R" yChannelSelector="G"></feDisplacementMap></filter>
</defs>
</svg>


<div class="myg-device" style="position: absolute; left: 0; top: 0; width: 390px; height: 694px; transform-origin: 0 0; transition: transform .75s cubic-bezier(.65,0,.2,1); transform: {{ zoomT }}">
<div aria-hidden="true" style="position: absolute; left: 52px; top: 39px; width: 286px; height: 582px; box-sizing: border-box; border: 2px solid {{ shellLine }}; border-radius: 44px 41px 45px 42px / 42px 45px 41px 44px; background: {{ shellBg }}; transition: background .2s, border-color .2s; filter: url(#myg-hand)"></div>
<div style="position: absolute; left: 53px; top: 40px; width: 284px; height: 580px; box-sizing: border-box; border: 0; border-radius: 42px; padding: 6.5px">
<div class="myg-screen" style="position: relative; width: 271px; height: 567px; border-radius: {{ scrR }}; transition: border-radius .75s; overflow: hidden; background: #111214; color: #FFFFFF">


<span class="if" data-if="s1">
<div style="position: absolute; inset: 0; background: #2461DE">
<div role="img" aria-label="自分だけのゲームを作ろう" style="position: absolute; left: 0; right: 0; top: 76px; text-align: center; font-family: 'Gochi Hand', 'Comic Sans MS', cursive; line-height: .98">
<div style="font-size: 80px; color: #E1F04B; text-shadow: 4px 5px 0 #0F1A55; white-space: nowrap"><span class="for" data-for="0"></span></div>
<div style="font-size: 58px; color: #FF69AC; text-shadow: 4px 5px 0 #0F1A55; white-space: nowrap"><span class="for" data-for="1"></span></div>
<div style="font-size: 92px; color: #E1F04B; text-shadow: 4px 5px 0 #0F1A55; white-space: nowrap"><span class="for" data-for="2"></span></div>
</div>
<div aria-hidden="true" style="position: absolute; left: 0; top: 379px; width: 271px; height: 112px; background: linear-gradient(rgba(0,0,0,0), rgba(0,0,0,.5))"></div>
<svg class="myg-anim" aria-hidden="true" width="120" height="150" viewBox="0 0 120 150" fill="none" stroke="#FF69AC" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" style="position: absolute; left: 96px; top: 330px; overflow: visible; filter: drop-shadow(3px 4px 0 #0F1A55); animation: myg-point 1.3s ease-in-out infinite"><path d="M92 6 C 112 52, 96 96, 48 132"></path><path d="M44 100 L44 136 L80 128"></path></svg>
<div style="position: absolute; left: 0; right: 0; bottom: 0; height: 76px; display: flex; align-items: center; justify-content: space-between; padding: 0 22px; box-sizing: border-box; background: #000000">
<div aria-hidden="true" style="width: 11px; height: 11px; border-radius: 50%; background: rgba(255,255,255,.22)"></div>
<div aria-hidden="true" style="width: 11px; height: 11px; border-radius: 50%; background: rgba(255,255,255,.22)"></div>
<div style="position: relative; width: 76px; height: 56px">
<div class="myg-anim" aria-hidden="true" style="position: absolute; inset: 3px 1px; border-radius: 18px; border: 1.5px solid #FFFFFF; animation: myg-pulse 1.6s ease-out infinite"></div>
<button aria-label="＋をタップして作成" data-on-click="goCamera" style="position: absolute; inset: 0; display: block">
<span aria-hidden="true" style="position: absolute; left: 5px; top: 8px; width: 58px; height: 40px; border-radius: 12px; background: #25F4EE"></span>
<span aria-hidden="true" style="position: absolute; left: 13px; top: 8px; width: 58px; height: 40px; border-radius: 12px; background: #FE2C55"></span>
<span aria-hidden="true" style="position: absolute; left: 9px; top: 8px; width: 58px; height: 40px; border-radius: 12px; background: #FFFFFF; display: flex; align-items: center; justify-content: center"><svg width="24" height="24" viewBox="0 0 20 20" fill="none" stroke="#000000" stroke-width="2.8" stroke-linecap="round"><path d="M10 3.5v13M3.5 10h13"></path></svg></span>
</button>
</div>
<div aria-hidden="true" style="width: 11px; height: 11px; border-radius: 50%; background: rgba(255,255,255,.22)"></div>
<div aria-hidden="true" style="width: 11px; height: 11px; border-radius: 50%; background: rgba(255,255,255,.22)"></div>
</div>
<svg aria-hidden="true" width="271" height="567" style="position: absolute; left: 0; top: 0; pointer-events: none; mix-blend-mode: multiply"><rect width="271" height="567" filter="url(#myg-grain)" opacity=".1"></rect></svg>
</div>
</span>


<span class="if" data-if="s2">
<div data-on-pointerdown="swipeDown" data-on-pointerup="swipeUp" style="position: absolute; inset: 0; background: #1B1D21; touch-action: none">
<div aria-hidden="true" style="position: absolute; left: 22px; top: 54px; width: 227px; height: 300px">
<div style="position: absolute; left: 0; top: 0; width: 18px; height: 18px; border-left: 1.5px solid rgba(255,255,255,.28); border-top: 1.5px solid rgba(255,255,255,.28); border-top-left-radius: 6px"></div>
<div style="position: absolute; right: 0; top: 0; width: 18px; height: 18px; border-right: 1.5px solid rgba(255,255,255,.28); border-top: 1.5px solid rgba(255,255,255,.28); border-top-right-radius: 6px"></div>
<div style="position: absolute; left: 0; bottom: 0; width: 18px; height: 18px; border-left: 1.5px solid rgba(255,255,255,.28); border-bottom: 1.5px solid rgba(255,255,255,.28); border-bottom-left-radius: 6px"></div>
<div style="position: absolute; right: 0; bottom: 0; width: 18px; height: 18px; border-right: 1.5px solid rgba(255,255,255,.28); border-bottom: 1.5px solid rgba(255,255,255,.28); border-bottom-right-radius: 6px"></div>
</div>
<div aria-hidden="true" style="position: absolute; left: 106px; bottom: 104px; width: 56px; height: 56px; border-radius: 50%; border: 2px solid rgba(255,255,255,.35); box-sizing: border-box"></div>
<div role="img" aria-label="スワイプでゲームへ" style="position: absolute; left: 0; right: 0; top: 138px; text-align: center; font-family: 'Gochi Hand', 'Comic Sans MS', cursive; line-height: 1; pointer-events: none">
<div style="font-size: 52px; color: #E1F04B; text-shadow: 3px 3px 0 #2461DE; white-space: nowrap"><span class="for" data-for="3"></span></div>
<div style="font-size: 58px; color: #FF69AC; text-shadow: 3px 3px 0 #2461DE; white-space: nowrap"><span class="for" data-for="4"></span></div>
</div>
<div aria-hidden="true" style="position: absolute; left: 34px; bottom: 60px; width: 140px; height: 26px; pointer-events: none">
<div style="position: absolute; left: 10px; right: 14px; top: 11px; height: 0; border-top: 3.5px dashed #FF69AC"></div>
<svg width="16" height="24" viewBox="0 0 16 24" fill="none" stroke="#FF69AC" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" style="position: absolute; right: -4px; top: 1px"><path d="M3 3l10 9-10 9"></path></svg>
<div class="myg-anim myg-swipe" style="position: absolute; left: 0; top: 0; width: 26px; height: 26px; box-sizing: border-box; border-radius: 50%; background: #E1F04B; border: 3px solid #2461DE; animation: myg-swipe 1.7s ease-in-out infinite"></div>
</div>
<div style="position: absolute; left: 0; bottom: 14px; width: 252px; height: 44px; display: flex; transition: transform .36s cubic-bezier(.3,.7,.2,1); transform: {{ stripShift }}">
<button aria-label="ゲーム作成に切り替える" data-on-click="goIdeas" style="width: 84px; height: 44px; font-size: 11px; font-weight: 600; letter-spacing: .08em; color: #FFFFFF">ゲーム</button>
<div aria-hidden="true" style="width: 84px; height: 44px; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 600; letter-spacing: .08em; color: {{ postColor }}">投稿</div>
<div aria-hidden="true" style="width: 84px; height: 44px; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 600; letter-spacing: .08em; color: rgba(255,255,255,.3)">作成</div>
</div>
<div aria-hidden="true" style="position: absolute; left: 133px; bottom: 12px; width: 5px; height: 5px; border-radius: 50%; background: #FFFFFF"></div>
</div>
</span>


<span class="if" data-if="composer">
<div style="position: absolute; inset: 0; background: #111214">
<div style="position: absolute; left: 0; right: 0; top: 18px; text-align: center; font-size: 11px; font-weight: 600; letter-spacing: .12em; color: rgba(255,255,255,.85)">ゲーム</div>
<div style="position: absolute; left: 11px; top: 46px; width: 249px; height: 250px; box-sizing: border-box; border-radius: 20px; background: #1B1B1B; padding: 16px 16px 0">
<span class="if" data-if="s3">
<div style="font-size: 14px; font-weight: 500; color: #8E929B"><span class="myg-anim" style="display: inline-block; width: 1.5px; height: 15px; background: #B9C4FF; vertical-align: -2px; margin-right: 3px; animation: myg-caret 1s steps(2,end) infinite"></span>アイデアを入力</div>
</span>
<span class="if" data-if="s4">
<div style="font-size: 13.5px; line-height: 1.52; font-weight: 600; color: #F6F6F8">{{ promptA }}<span class="if" data-if="hasChip"><span class="ja-tilt"><i aria-hidden="true"></i>傾き操作</span></span>{{ promptB }}<span class="if" data-if="typing"><span class="myg-anim" style="display: inline-block; width: 1.5px; height: 14px; background: #B9C4FF; vertical-align: -2px; margin-left: 2px; animation: myg-caret 1s steps(2,end) infinite"></span></span></div>
</span>

<div style="position: absolute; left: 10px; bottom: 10px; width: 44px; height: 44px">
<span class="if" data-if="s3"><div class="myg-anim" aria-hidden="true" style="position: absolute; inset: 2px; border-radius: 50%; border: 2px solid #E1F04B; animation: myg-pulse 1.6s ease-out infinite"></div></span>
<button aria-label="アイデアをタップ" data-on-click="goType" style="position: absolute; inset: 0; border-radius: 50%; display: flex; align-items: center; justify-content: center">
<span class="if" data-if="s3"><img src="assets/bulb_off.png" alt="" style="display: block; width: 30px; height: 35px"></span><span class="if" data-if="s4"><img src="assets/bulb_on.png" alt="" style="display: block; width: 28px; height: 36px"></span>
</button>
</div>

<div style="position: absolute; right: 10px; bottom: 10px; width: 60px; height: 44px">
<span class="if" data-if="starReady"><div class="myg-anim" aria-hidden="true" style="position: absolute; inset: 3px 0; border-radius: 20px; border: 2px solid #FF69AC; animation: myg-pulse 1.6s ease-out infinite"></div></span>
<button aria-label="傾き迷路を作る" data-on-click="goMaze" style="position: absolute; inset: 0; display: flex; align-items: center; justify-content: center">
<img src="assets/star.png" alt="" style="display: block; width: 54px; height: 33px; border-radius: 17px; transition: filter .25s, opacity .25s; filter: {{ starFilter }}; opacity: {{ starOpacity }}">
</button>
<img src="assets/at.png" alt="" aria-hidden="true" style="position: absolute; right: 70px; top: 10px; width: 23px; height: 24px; opacity: .9">
</div>

<span class="if" data-if="s3">
<div style="position: absolute; left: 18px; bottom: 62px; display: flex; flex-direction: column; align-items: flex-start; gap: 4px; pointer-events: none">
<div class="myg-anim" role="img" aria-label="アイデアをタップ" style="font-family: 'Gochi Hand', 'Comic Sans MS', cursive; font-size: 23px; line-height: 1; color: #E1F04B; text-shadow: 1.5px 1.5px 0 #2461DE; white-space: nowrap; animation: myg-breathe 2.2s ease-in-out infinite;"><span class="for" data-for="5"></span></div>
<svg class="myg-anim" aria-hidden="true" width="16" height="24" viewBox="0 0 16 24" fill="none" stroke="#E1F04B" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" style="margin-left: 6px; animation: myg-nudge 2.2s ease-in-out infinite"><path d="M8 1v20M2 15l6 7 6-7"></path></svg>
</div>
</span>
<span class="if" data-if="starReady">
<div style="position: absolute; right: 22px; bottom: 62px; display: flex; flex-direction: column; align-items: flex-end; gap: 4px; pointer-events: none">
<div class="myg-anim" role="img" aria-label="タップして作成" style="font-family: 'Gochi Hand', 'Comic Sans MS', cursive; font-size: 23px; line-height: 1; color: #FF69AC; text-shadow: 1.5px 1.5px 0 #2461DE; white-space: nowrap; animation: myg-breathe 2.2s ease-in-out infinite;"><span class="for" data-for="6"></span></div>
<svg class="myg-anim" aria-hidden="true" width="16" height="24" viewBox="0 0 16 24" fill="none" stroke="#FF69AC" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" style="margin-right: 10px; animation: myg-nudge 2.2s ease-in-out infinite"><path d="M8 1v20M2 15l6 7 6-7"></path></svg>
</div>
</span>
</div>

<span class="if" data-if="s3">
<div aria-hidden="true" style="position: absolute; left: 11px; top: 312px; width: 249px; display: flex; flex-direction: column; gap: 16px">
<div style="display: flex; justify-content: space-around; font-size: 12px; font-weight: 600">
<div style="color: #8E929B">画像</div>
<div style="color: #FFFFFF">仕掛け</div>
<div style="color: #8E929B">テンプレート</div>
</div>
<div style="display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px">
<div style="height: 56px; border-radius: 12px; background: #1B1B1B"></div>
<div style="height: 56px; border-radius: 12px; background: #1B1B1B"></div>
<div style="height: 56px; border-radius: 12px; background: #1B1B1B"></div>
<div style="height: 56px; border-radius: 12px; background: #1B1B1B"></div>
</div>
</div>
</span>
<span class="if" data-if="s4">
<div aria-hidden="true" style="position: absolute; left: 0; right: 0; top: 304px; height: 263px; box-sizing: border-box; background: #191B1F; padding: 12px 8px 0; display: flex; flex-direction: column; gap: 9px; align-items: center">
<div style="display: grid; grid-template-columns: repeat(10, minmax(0, 1fr)); gap: 5px; width: 255px">
<span class="for" data-for="7"></span>
</div>
<div style="display: grid; grid-template-columns: repeat(9, minmax(0, 1fr)); gap: 5px; width: 229px">
<span class="for" data-for="8"></span>
</div>
<div style="display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 5px; width: 177px">
<span class="for" data-for="9"></span>
</div>
</div>
</span>
</div>
</span>



<span class="if" data-if="e1">
<div style="position: absolute; inset: 0; background: #111214">
<svg aria-hidden="true" width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="rgba(255,255,255,.45)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="position: absolute; left: 14px; top: 15px"><path d="M11 3L5 9l6 6"></path></svg>
<div style="position: absolute; left: 0; right: 0; top: 18px; text-align: center; font-size: 11px; font-weight: 600; letter-spacing: .12em; color: rgba(255,255,255,.85)">ゲーム</div>
<div class="ja-preview" role="img" aria-label="作成した迷路ゲーム" style="position: absolute; left: 54px; top: 42px; width: 163px; height: 250px; border-radius: 16px; display: block;font-size:11px"><img src="assets/maze.jpg" alt=""><div class="top"><span>レベル 1</span><span>スコア 0</span></div><div class="bottom">傾けるかスワイプして<br>輪の中へ</div></div>
<div aria-hidden="true" style="position: absolute; left: 14px; top: 304px; width: 182px; height: 30px; box-sizing: border-box; border-radius: 15px; background: #1B1B1B; color: #6E727B; font-size: 10.5px; display: flex; align-items: center; padding: 0 13px">アイデアを入力…</div>
<div class="ja-tools" aria-hidden="true"><img src="assets/toolbar.png" alt=""><span>編集</span><span>文字</span><span>画像</span><span>音楽</span></div>
<div style="position: absolute; right: 10px; top: 346px; width: 44px; height: 44px">
<div class="myg-anim" aria-hidden="true" style="position: absolute; inset: 1px; border-radius: 50%; border: 2px solid #E1F04B; animation: myg-pulse 1.6s ease-out infinite"></div>
<button aria-label="次へ" data-on-click="goConfirm" style="position: absolute; inset: 0; display: flex; align-items: center; justify-content: center"><img src="assets/next.png" alt="" style="display: block; width: 34px; height: 34px"></button>
</div>
<div style="position: absolute; right: 16px; top: 284px; display: flex; flex-direction: column; align-items: flex-end; gap: 4px; pointer-events: none">
<div class="myg-anim" role="img" aria-label="「次へ」をタップ" style="font-family: 'Gochi Hand', 'Comic Sans MS', cursive; font-size: 23px; line-height: 1; color: #E1F04B; text-shadow: 1.5px 1.5px 0 #2461DE; white-space: nowrap; animation: myg-breathe 2.2s ease-in-out infinite;"><span class="for" data-for="10"></span></div>
<div style="margin-right: 8px"><svg class="myg-anim" aria-hidden="true" width="16" height="24" viewBox="0 0 16 24" fill="none" stroke="#E1F04B" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" style="display: block; animation: myg-nudge 2.2s ease-in-out infinite"><path d="M8 1v20M2 15l6 7 6-7"></path></svg></div>
</div>
</div>
</span>


<span class="if" data-if="e2">
<div style="position: absolute; inset: 0; background: #111214">
<svg aria-hidden="true" width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="rgba(255,255,255,.45)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="position: absolute; left: 14px; top: 15px"><path d="M11 3L5 9l6 6"></path></svg>
<div style="position: absolute; left: 0; right: 0; top: 17px; text-align: center; font-size: 12px; font-weight: 600; color: rgba(255,255,255,.9)">新しいゲーム</div>
<div class="ja-preview" role="img" aria-label="あなたのゲーム" style="position: absolute; left: 97px; top: 42px; width: 77px; height: 118px; border-radius: 10px; display: block;font-size:5.2px"><img src="assets/maze.jpg" alt=""><div class="top"><span>レベル 1</span><span>スコア 0</span></div><div class="bottom">傾けるかスワイプして<br>輪の中へ</div></div>
<div aria-hidden="true" style="position: absolute; left: 14px; top: 172px; width: 243px; height: 32px; box-sizing: border-box; border-radius: 16px; background: #1B1B1B; color: #6E727B; font-size: 11px; display: flex; align-items: center; padding: 0 13px"><span class="myg-anim" style="display: inline-block; width: 1.5px; height: 14px; background: #B9C4FF; margin-right: 3px; animation: myg-caret 1s steps(2,end) infinite"></span>説明を追加</div>
<div aria-hidden="true" style="position: absolute; left: 14px; top: 214px; width: 118px; height: 34px; box-sizing: border-box; border-radius: 17px; background: #1F2023; color: rgba(255,255,255,.4); font-size: 11.5px; font-weight: 600; display: flex; align-items: center; justify-content: center">送信</div>
<div style="position: absolute; left: 135px; top: 209px; width: 126px; height: 44px">
<div class="myg-anim" aria-hidden="true" style="position: absolute; inset: 2px 0; border-radius: 22px; border: 2px solid #FF69AC; animation: myg-pulse 1.6s ease-out infinite"></div>
<button aria-label="投稿" data-on-click="goPost" style="position: absolute; inset: 0; display: flex; align-items: center; justify-content: center"><span class="ja-post"><i aria-hidden="true">↑</i>投稿</span></button>
</div>
<div aria-hidden="true" style="position: absolute; left: 0; right: 0; top: 262px; height: 305px; box-sizing: border-box; background: #191B1F; padding: 12px 8px 0; display: flex; flex-direction: column; gap: 8px; opacity: .55">
<div style="display: grid; grid-template-columns: repeat(10, minmax(0, 1fr)); gap: 5px"><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div></div>
<div style="display: grid; grid-template-columns: repeat(9, minmax(0, 1fr)); gap: 5px; padding: 0 13px"><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div></div>
<div style="display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 5px; padding: 0 38px"><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div><div style="height: 27px; border-radius: 6px; background: #2A2D33"></div></div>
</div>
<div style="position: absolute; right: 22px; top: 258px; display: flex; flex-direction: column; align-items: flex-end; gap: 4px; pointer-events: none">
<div style="margin-right: 42px; transform: rotate(180deg)"><svg class="myg-anim" aria-hidden="true" width="16" height="24" viewBox="0 0 16 24" fill="none" stroke="#FF69AC" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" style="display: block; animation: myg-nudge 2.2s ease-in-out infinite"><path d="M8 1v20M2 15l6 7 6-7"></path></svg></div>
<div class="myg-anim" role="img" aria-label="「投稿」をタップ" style="font-family: 'Gochi Hand', 'Comic Sans MS', cursive; font-size: 23px; line-height: 1; color: #FF69AC; text-shadow: 1.5px 1.5px 0 #2461DE; white-space: nowrap; animation: myg-breathe 2.2s ease-in-out infinite;"><span class="for" data-for="11"></span></div>
</div>
</div>
</span>

<span class="if" data-if="s5">
<div style="position: absolute; inset: 0; background: {{ g.bg }}; color: {{ g.fg }}; font-family: 'Special Elite', 'Courier New', monospace; transition: background .4s">
<div style="position: absolute; left: 22px; right: 22px; top: 22px; display: flex; align-items: baseline; justify-content: space-between; font-size: 13px; letter-spacing: .14em">
<div>レベル {{ levelNo }}</div>
<div>スコア {{ score }}</div>
</div>
<div class="{{ boardClass }}" role="application" aria-label="スワイプ、端末の傾き、矢印キーで白いボールを輪の中まで転がそう。" tabindex="0" data-on-keydown="keyDown" data-on-pointerdown="dragDown" data-on-pointermove="dragMove" data-on-pointerup="dragUp" data-on-pointercancel="dragUp" style="position: absolute; left: 12px; top: 56px; width: 247px; height: 247px; box-sizing: border-box; background: {{ g.paper }}; border: 2px solid #1E1B16; border-radius: 13px 16px 12px 17px / 16px 12px 17px 13px; box-shadow: 2px 3px 0 #1E1B16; touch-action: none; cursor: grab; outline-offset: 4px">
<div style="position: absolute; left: 12.5px; top: 12.5px; width: 218px; height: 218px">
<div style="position: absolute; inset: 0; filter: url(#myg-rough)">
<span class="for" data-for="12"></span>
<span class="for" data-for="13"></span>
</div>
<span class="for" data-for="14"></span>
<div class="myg-anim" aria-hidden="true" style="position: absolute; box-sizing: border-box; border-radius: 50%; border: 3.5px solid {{ g.ring }}; outline: 2px solid #1E1B16; background: {{ g.paper }}; animation: myg-ring 1.5s ease-in-out infinite; {{ exitPos }}"></div>
<div aria-hidden="true" style="position: absolute; box-sizing: border-box; border-radius: 50%; background: #FFFFFF; border: 2.5px solid #1E1B16; transition: left .11s ease-out, top .11s ease-out; {{ ballPos }}"></div>
</div>
<span class="if" data-if="stamp">
<div class="myg-anim" style="position: absolute; left: 85px; top: 85px; width: 74px; height: 74px; box-sizing: border-box; display: flex; align-items: center; justify-content: center; background: {{ g.sticker }}; color: #1E1B16; border: 2px solid #1E1B16; border-radius: 50%; transform: rotate(-7deg); animation: myg-stamp .38s ease-out both; font-family: 'Amatic SC', cursive; font-weight: 700; font-size: 44px; line-height: 1">+1</div>
</span>
</div>
<div aria-live="polite" style="position: absolute; left: 20px; right: 20px; top: 316px; text-align: center; font-family: 'Amatic SC', 'Special Elite', cursive; font-weight: 700; font-size: 18px; line-height: 1.28; letter-spacing: 0">{{ hint }}</div>
<span class="if" data-if="done">
<button data-on-click="replay" style="position: absolute; left: 62px; top: 360px; width: 147px; height: 46px; background: {{ g.paper }}; color: #1E1B16; border: 2px solid #1E1B16; border-radius: 12px 15px 11px 16px / 15px 11px 15px 12px; box-shadow: 2px 3px 0 #1E1B16; font-family: 'Special Elite', monospace; font-size: 14px; letter-spacing: .1em; padding-top: 3px">最初から</button>
</span>
<svg aria-hidden="true" width="271" height="567" style="position: absolute; left: 0; top: 0; pointer-events: none; mix-blend-mode: multiply">
<rect width="271" height="567" filter="url(#myg-grain)" opacity=".3"></rect>
</svg>
</div>
</span>

</div>
</div>

</div>
</div>
</div>`;
const labelKeys = {
  "「投稿」をタップ": "LABEL_1",
  "「次へ」をタップ": "LABEL_2",
  "タップして作成": "LABEL_3",
  "アイデアをタップ": "LABEL_4",
  "スワイプでゲームへ": "LABEL_5",
  "最初から": "LABEL_6",
  "スワイプ、端末の傾き、矢印キーで白いボールを輪の中まで転がそう。": "LABEL_7",
  "投稿": "LABEL_8",
  "送信": "LABEL_9",
  "説明を追加": "LABEL_10",
  "あなたのゲーム": "LABEL_11",
  "新しいゲーム": "LABEL_12",
  "次へ": "LABEL_13",
  "アイデアを入力…": "LABEL_14",
  "作成した迷路ゲーム": "LABEL_15",
  "ゲーム": "LABEL_16",
  "テンプレート": "LABEL_17",
  "仕掛け": "LABEL_18",
  "画像": "LABEL_19",
  "傾き迷路を作る": "LABEL_20",
  "傾き操作": "LABEL_21",
  "アイデアを入力": "LABEL_22",
  "作成": "LABEL_23",
  "ゲーム作成に切り替える": "LABEL_24",
  "自分だけのゲームを作ろう": "GAME_TITLE"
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
  document.title = textSettings.GAME_TITLE || "自分だけのゲームを作ろう";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);

  // scene
  (function install_scene() {
    const PROMPT = "傾き操作で遊べる迷路を作って。分かれ道や行き止まりを避けてボールをゴールまで運ぶと1点獲得。クリアするたびに難しくしてね。";
    const TAG = PROMPT.indexOf('傾き操作');
    const MAPS = [['1111111', '1000001', '1011101', '1000101', '1110101', '1000001', '1111111'], ['111111111', '100010001', '101010101', '101000101', '101110101', '100010101', '111010101', '100000101', '111111111'], ['11111111111', '10000010001', '10111010101', '10100000101', '10101111101', '10100010001', '10111010111', '10001010001', '11101011101', '10000000001', '11111111111']];
    const LOOKS = [{
      bg: '#2461DE',
      fg: '#FFF7DC',
      paper: '#FFF7DC',
      path: '#F7E835',
      ring: '#EC58A6',
      sticker: '#38D2A0',
      btn: '#FF6E83',
      mis: '#EC58A6'
    }, {
      bg: '#F65B0A',
      fg: '#1E1B16',
      paper: '#F7F2DF',
      path: '#6D92F1',
      ring: '#FFF22B',
      sticker: '#F7E835',
      btn: '#F7F2DF',
      mis: '#FFF22B'
    }, {
      bg: '#AD79D9',
      fg: '#1E1B16',
      paper: '#FFF4D5',
      path: '#E1F04B',
      ring: '#FF69AC',
      sticker: '#FF69AC',
      btn: '#E1F04B',
      mis: '#E1F04B'
    }];
    const BOARD = 218;
    class Game {
      constructor() {
        this.props = {
          startStep: new URLSearchParams(location.search).get("step") || 1
        };
        this.state = {};
      }
      setState(p) {
        Object.assign(this.state, p);
        window.__update && window.__update();
      }
      S() {
        const start = Number(this.props.startStep ?? 1) || 1;
        const base = {
          step: start === 41 || start === 42 ? start : Math.min(start, 5),
          level: start === 6 ? 1 : start === 7 || start === 8 ? 2 : 0,
          typed: start === 4 || start >= 41 ? PROMPT.length : 0,
          sliding: false,
          posted: false,
          col: 1,
          row: 1,
          trail: [],
          score: start === 6 ? 1 : start === 7 ? 2 : start === 8 ? 3 : 0,
          phase: start === 8 ? 'done' : 'play',
          zoomed: start >= 3,
          bump: false,
          tiltOn: false,
          tiltFail: false
        };
        if (start === 8) {
          base.col = 9;
          base.row = 9;
        }
        return Object.assign(base, this.state || {});
      }
      componentWillUnmount() {
        clearInterval(this._type);
        clearTimeout(this._t1);
        clearTimeout(this._t2);
        clearTimeout(this._t3);
        clearTimeout(this._tz);
        clearTimeout(this._tp1);
        clearTimeout(this._tp2);
        this.stopTilt();
      }
      tone(hz) {
        try {
          this._ac = this._ac || new (window.AudioContext || window.webkitAudioContext)();
          const a = this._ac,
            o = a.createOscillator(),
            g = a.createGain();
          o.frequency.value = hz;
          g.gain.setValueAtTime(.04, a.currentTime);
          g.gain.exponentialRampToValueAtTime(.001, a.currentTime + .13);
          o.connect(g).connect(a.destination);
          o.start();
          o.stop(a.currentTime + .14);
        } catch (e) {}
      }
      goIdeas() {
        if (this.S().sliding) return;
        this.setState({
          sliding: true
        });
        this._t1 = setTimeout(() => {
          const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          this.setState({
            step: 3,
            sliding: false,
            zoomed: reduce
          });
          if (!reduce) this._tz = setTimeout(() => this.setState({
            zoomed: true
          }), 550);
        }, 400);
      }
      goType() {
        if (this.S().step !== 3) return;
        this.tone(440);
        const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        this.setState({
          step: 4,
          typed: reduce ? PROMPT.length : 0
        });
        if (reduce) return;
        this._type = setInterval(() => {
          const n = Math.min(PROMPT.length, this.S().typed + 2);
          this.setState({
            typed: n
          });
          if (n >= PROMPT.length) clearInterval(this._type);
        }, 16);
      }
      move(dx, dy) {
        const s = this.S();
        if (s.step !== 5 || s.phase !== 'play') return;
        const map = MAPS[s.level],
          n = map.length;
        if (!map[s.row + dy] || map[s.row + dy][s.col + dx] !== '0') {
          this.tone(130);
          this.setState({
            bump: true
          });
          this._t3 = setTimeout(() => this.setState({
            bump: false
          }), 180);
          return;
        }
        const col = s.col + dx,
          row = s.row + dy;
        const trail = s.trail.concat([[s.col, s.row]]).slice(-120);
        if (col !== n - 2 || row !== n - 2) {
          this.tone(330);
          this.setState({
            col,
            row,
            trail
          });
          return;
        }
        this.tone(680);
        this.setState({
          col,
          row,
          trail,
          score: s.score + 1,
          phase: 'stamp'
        });
        this._t2 = setTimeout(() => {
          const cur = this.S();
          if (cur.level < MAPS.length - 1) this.setState({
            level: cur.level + 1,
            col: 1,
            row: 1,
            trail: [],
            phase: 'play'
          });else { this.stopTilt(); this.setState({ phase:'done', tiltOn:false }); }
        }, 1150);
      }
      stopTilt() {
        const listener = this._tilt;
        this._tilt = null;
        this._tiltAsked = false;
        if (!listener) return;
        try { window.tt?.offGyroscopeChange?.(listener); } catch {}
        try { window.tt?.stopGyroscope?.(); } catch {}
      }
      enableTilt() {
        if (this._tilt || this.S().step !== 5) return;
        if (!window.tt?.onGyroscopeChange || !window.tt?.startGyroscope) {
          this.setState({ tiltFail: true, tiltOn: false });
          return;
        }
        let initialRoll, initialPitch, last = 0;
        const onTilt = sample => {
          if (this._tilt !== onTilt || document.hidden || this._p || !sample || sample.result === -1) return;
          const { roll, pitch } = sample;
          if (!Number.isFinite(roll) || !Number.isFinite(pitch)) return;
          if (initialRoll === undefined) {
            initialRoll = roll;
            initialPitch = pitch;
            this.setState({ tiltOn: true, tiltFail: false });
            return;
          }
          const x = roll - initialRoll, y = pitch - initialPitch;
          if (Math.max(Math.abs(x), Math.abs(y)) < Math.PI / 20 || performance.now() - last < 235) return;
          last = performance.now();
          if (Math.abs(x) > Math.abs(y)) this.move(Math.sign(x), 0);
          else this.move(0, Math.sign(y));
        };
        this._tilt = onTilt;
        const fallback = () => {
          if (this._tilt !== onTilt) return;
          this.stopTilt();
          this.setState({ tiltOn: false, tiltFail: true });
        };
        try {
          window.tt.onGyroscopeChange(onTilt);
          window.tt.startGyroscope({ interval: 50, fail: fallback });
        } catch { fallback(); }
      }
      renderVals() {
        const s = this.S();
        const map = MAPS[s.level],
          n = map.length,
          u = BOARD / n,
          g = LOOKS[s.level];
        const cells = [];
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (map[y][x] === '0') {
          const l = x * u,
            t = y * u;
          cells.push({
            ink: 'left:' + (l - 2.6).toFixed(1) + 'px;top:' + (t - 2.6).toFixed(1) + 'px;width:' + (u + 5.2).toFixed(1) + 'px;height:' + (u + 5.2).toFixed(1) + 'px;border-radius:5px',
            fill: 'left:' + (l - 1).toFixed(1) + 'px;top:' + (t - 1).toFixed(1) + 'px;width:' + (u + 2).toFixed(1) + 'px;height:' + (u + 2).toFixed(1) + 'px'
          });
        }
        const at = (cx, cy, d) => 'left:' + ((cx + .5) * u - d / 2).toFixed(1) + 'px;top:' + ((cy + .5) * u - d / 2).toFixed(1) + 'px;width:' + d.toFixed(1) + 'px;height:' + d.toFixed(1) + 'px';
        const seen = {};
        const dots = s.trail.filter(([x, y]) => {
          const k = x + '_' + y;
          if (seen[k]) return false;
          seen[k] = 1;
          return true;
        }).map(([x, y]) => ({
          pos: 'left:' + ((x + .5) * u - 2).toFixed(1) + 'px;top:' + ((y + .5) * u - 2).toFixed(1) + 'px'
        }));
        const playing = s.step === 5 && s.phase === 'play';
        const labels = ["＋をタップ", "スワイプでゲームへ", "アイデアをタップ", "星をタップ", "迷路で遊ぼう"];
        const typed = s.typed;
        const wobBig = t => t.split('').map((ch, i) => ({
          ch: ch === ' ' ? '\u00a0' : ch,
          st: 'transform: translateY(' + (Math.sin(i * 2.3 + t.length) * 1.5).toFixed(1) + 'px) rotate(' + (Math.sin(i * 4.1 + t.length) * 6).toFixed(1) + 'deg)'
        }));
        const wob = t => t.split('').map((ch, i) => ({
          ch: ch === ' ' ? '\u00a0' : ch,
          st: 'transform: translateY(' + (Math.sin(i * 2.3 + t.length) * 2.2).toFixed(1) + 'px) rotate(' + (Math.sin(i * 4.1 + 1) * 9).toFixed(1) + 'deg) scale(1,' + (1 + Math.cos(i * 3.1) * .1).toFixed(2) + ')'
        }));
        return {
          s1: s.step === 1,
          s2: s.step === 2,
          s3: s.step === 3,
          s4: s.step === 4,
          s5: s.step === 5,
          composer: s.step === 3 || s.step === 4,
          goCamera: () => this.setState({
            step: 2
          }),
          shellBg: s.zoomed && s.step >= 3 ? s.step === 5 ? g.bg : '#111214' : '#FFFFFF',
          shellLine: s.zoomed && s.step >= 3 ? s.step === 5 ? g.bg : '#111214' : '#17181A',
          pageBg: s.step === 5 ? g.bg : s.zoomed && s.step >= 3 ? '#111214' : '#F3F1EA',
          zoomT: s.zoomed && s.step >= 3 ? 'translate(-86.2px, -67.5px) scale(1.4435)' : 'translate(15.6px, -4.6px) scale(.92)',
          scrR: s.zoomed && s.step >= 3 ? '0px' : '36px',
          cA: wobBig("自分だけの"),
          cB: wobBig("ゲームを"),
          cC: wobBig("作ろう"),
          wA: wobBig("スワイプで"),
          wB: wobBig("ゲームへ"),
          goIdeas: () => this.goIdeas(),
          swipeDown: e => {
            this._sw = {
              x: e.clientX,
              y: e.clientY
            };
          },
          swipeUp: e => {
            const p = this._sw;
            this._sw = null;
            if (!p) return;
            const dx = e.clientX - p.x,
              dy = e.clientY - p.y;
            if (Math.abs(dx) > 22 && Math.abs(dx) > Math.abs(dy) * 1.2) this.goIdeas();
          },
          stripShift: s.sliding ? 'translateX(93.5px)' : 'translateX(9.5px)',
          postColor: s.sliding ? 'rgba(255,255,255,.3)' : 'rgba(255,255,255,.55)',
          goType: () => this.goType(),
          bulbSrc: s.step === 3 ? '/_blob/f6d37c7d5a8bc75e5435b9bfb4f52264' : '/_blob/0f8522b0c36ee8afb3b56356048f2547',
          gTap: wob("タップして作成"),
          gSwipe: wob("スワイプでゲームへ"),
          gIdeas: wob("アイデアをタップ"),
          gCreate: wob("タップして作成"),
          promptA: PROMPT.slice(0, Math.min(typed, TAG)),
          hasChip: typed > TAG,
          promptChip: PROMPT.slice(TAG, Math.min(typed, TAG + 4)),
          promptB: typed > TAG + 4 ? PROMPT.slice(TAG + 4, typed) : '',
          typing: s.step === 4 && typed < PROMPT.length,
          starReady: s.step === 4 && typed >= PROMPT.length,
          starFilter: s.step === 4 && typed >= PROMPT.length ? 'none' : 'grayscale(1)',
          starOpacity: s.step === 4 && typed >= PROMPT.length ? '1' : '.4',
          goMaze: () => {
            const c = this.S();
            if (c.step !== 4 || c.typed < PROMPT.length) return;
            this.tone(550);
            this.setState({
              step: 41
            });
          },
          goConfirm: () => {
            if (this.S().step !== 41) return;
            this.tone(550);
            this.setState({
              step: 42
            });
          },
          goPost: () => {
            if (this.S().step !== 42) return;
            this.tone(660);
            this.setState({
              step: 5,
              level: 0,
              col: 1,
              row: 1,
              trail: [],
              score: 0,
              phase: 'play'
            });
          },
          e1: s.step === 41,
          e2: s.step === 42,
          gNext: wob("「次へ」をタップ"),
          gPost: wob("「投稿」をタップ"),
          keys10: Array(10).fill(0),
          keys9: Array(9).fill(0),
          keys7: Array(7).fill(0),
          g,
          levelNo: s.level + 1,
          score: s.score,
          scoreLabel: "スコア " + s.score,
          cells,
          dots,
          exitPos: at(n - 2, n - 2, u * .64),
          ballPos: at(s.col, s.row, u * .6),
          boardClass: s.bump ? 'myg-anim myg-bumping' : '',
          stamp: s.step === 5 && s.phase === 'stamp',
          done: s.step === 5 && s.phase === 'done',
          hint: s.phase === 'done' ? "やったね！" : s.phase === 'stamp' ? "次は分かれ道が増えるよ" : "傾けるかスワイプして輪の中へ",
          dragDown: e => {
            if (!playing || this._p) return;
            if (!this._tiltAsked) {
              this._tiltAsked = true;
              this.enableTilt();
            }
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch (err) {}
            this._p = {
              id: e.pointerId,
              x: e.clientX,
              y: e.clientY
            };
          },
          dragMove: e => {
            const p = this._p;
            if (!p || p.id !== e.pointerId) return;
            const dx = e.clientX - p.x,
              dy = e.clientY - p.y;
            if (Math.max(Math.abs(dx), Math.abs(dy)) < u * .6) return;
            p.x = e.clientX;
            p.y = e.clientY;
            Math.abs(dx) > Math.abs(dy) ? this.move(Math.sign(dx), 0) : this.move(0, Math.sign(dy));
          },
          keyDown: e => {
            const k = {
              ArrowUp: [0, -1],
              ArrowDown: [0, 1],
              ArrowLeft: [-1, 0],
              ArrowRight: [1, 0]
            }[e.key];
            if (k) {
              e.preventDefault();
              this.move(k[0], k[1]);
            }
          },
          dragUp: () => {
            this._p = null;
          },
          mvU: () => this.move(0, -1),
          mvD: () => this.move(0, 1),
          mvL: () => this.move(-1, 0),
          mvR: () => this.move(1, 0),
          pad: s.phase !== 'done',
          enableTilt: () => this.enableTilt(),
          tiltLabel: s.tiltOn ? "傾き操作オン" : s.tiltFail ? "スワイプで操作" : "傾き操作を有効に",
          replay: () => {
            this.stopTilt();
            clearInterval(this._type);
            clearTimeout(this._tp1);
            clearTimeout(this._tp2);
            this.setState({
              posted: false,
              step: 1,
              zoomed: false,
              sliding: false,
              typed: 0,
              level: 0,
              col: 1,
              row: 1,
              trail: [],
              score: 0,
              phase: 'play'
            });
          },
          stepLabel: s.step + ' / 5 · ' + labels[s.step - 1],
          pips: [1, 2, 3, 4, 5].map(i => ({
            style: 'width:' + (i === s.step ? 18 : 5) + 'px;background:' + (i === s.step ? '#17181A' : i < s.step ? '#8C8F94' : '#CFCDC5')
          }))
        };
      }
    }
    const TPLS = [["cA", "l", "<span aria-hidden=\"true\" style=\"display: inline-block; {{ l.st }}\">{{ l.ch }}</span>"], ["cB", "l", "<span aria-hidden=\"true\" style=\"display: inline-block; {{ l.st }}\">{{ l.ch }}</span>"], ["cC", "l", "<span aria-hidden=\"true\" style=\"display: inline-block; {{ l.st }}\">{{ l.ch }}</span>"], ["wA", "l", "<span aria-hidden=\"true\" style=\"display: inline-block; {{ l.st }}\">{{ l.ch }}</span>"], ["wB", "l", "<span aria-hidden=\"true\" style=\"display: inline-block; {{ l.st }}\">{{ l.ch }}</span>"], ["gIdeas", "l", "<span aria-hidden=\"true\" style=\"display: inline-block; {{ l.st }}\">{{ l.ch }}</span>"], ["gCreate", "l", "<span aria-hidden=\"true\" style=\"display: inline-block; {{ l.st }}\">{{ l.ch }}</span>"], ["keys10", "k", "<div style=\"height: 27px; border-radius: 6px; background: #2A2D33\"></div>"], ["keys9", "k", "<div style=\"height: 27px; border-radius: 6px; background: #2A2D33\"></div>"], ["keys7", "k", "<div style=\"height: 27px; border-radius: 6px; background: #2A2D33\"></div>"], ["gNext", "l", "<span aria-hidden=\"true\" style=\"display: inline-block; {{ l.st }}\">{{ l.ch }}</span>"], ["gPost", "l", "<span aria-hidden=\"true\" style=\"display: inline-block; {{ l.st }}\">{{ l.ch }}</span>"], ["cells", "c", "<div style=\"position: absolute; background: #1E1B16; {{ c.ink }}\"></div>"], ["cells", "c", "<div style=\"position: absolute; background: {{ g.path }}; {{ c.fill }}\"></div>"], ["dots", "d", "<div aria-hidden=\"true\" style=\"position: absolute; width: 4px; height: 4px; border-radius: 50%; background: #1E1B16; opacity: .4; {{ d.pos }}\"></div>"]];
    const game = new Game();
    const look = (scope, path) => path.split('.').reduce((o, k) => o == null ? o : o[k], scope);
    const fill = (tpl, scope) => tpl.replace(/\{\{\s*([\w.$]+)\s*\}\}/g, (_, p) => {
      const v = look(scope, p);
      return v == null ? '' : String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    });
    const fillText = (tpl, scope) => tpl.replace(/\{\{\s*([\w.$]+)\s*\}\}/g, (_, p) => {
      const v = look(scope, p);
      return v == null ? '' : String(v);
    });
    const binds = [];
    let handlers = {};
    (function scan() {
      const root = document.getElementById('fit');
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      let n;
      while (n = walker.nextNode()) {
        if (n.nodeType === 3) {
          if (n.nodeValue.includes('{{')) binds.push({
            node: n,
            tpl: n.nodeValue,
            last: null
          });
          continue;
        }
        for (const a of Array.from(n.attributes)) {
          if (a.name.startsWith('data-on-')) {
            const ev = a.name.slice(8),
              fn = a.value;
            n.addEventListener(ev, e => handlers[fn] && handlers[fn](e));
          } else if (a.value.includes('{{')) binds.push({
            el: n,
            attr: a.name,
            tpl: a.value,
            last: null
          });
        }
      }
    })();
    const ifs = Array.from(document.querySelectorAll('[data-if]')),
      fors = Array.from(document.querySelectorAll('[data-for]')).map(el => ({
        el,
        t: TPLS[+el.dataset.for],
        last: null
      }));
    window.__update = function () {
      const v = game.renderVals();
      handlers = v;
      document.body.style.background = v.pageBg;
      for (const el of ifs) el.hidden = !v[el.dataset.if];
      for (const f of fors) {
        const list = look(v, f.t[0]) || [];
        const h = list.map((it, i) => fill(f.t[2], Object.assign({}, v, {
          [f.t[1]]: it,
          $index: i
        }))).join('');
        if (h !== f.last) {
          playableReplaceMarkup(f.el, h);
          f.last = h;
        }
      }
      for (const b of binds) {
        const s = fillText(b.tpl, v);
        if (s === b.last) continue;
        b.last = s;
        if (b.node) b.node.nodeValue = s;else b.el.setAttribute(b.attr, s);
      }
    };
    window.__update();
    function fit() {
      let sx = innerWidth / 390,
        sy = innerHeight / 598;
      if (Math.abs(sx / sy - 1) > .06) sx = sy = Math.min(sx, sy);
      const f = document.getElementById('fit');
      f.style.transform = 'translate(' + -195 * sx + 'px,' + -299 * sy + 'px) scale(' + sx + ',' + sy + ')';
    }
    addEventListener('resize', fit);
    fit();
    document.addEventListener('keydown', e => {
      const k = {
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0]
      }[e.key];
      if (k && !e.defaultPrevented && game.S().step === 5) {
        e.preventDefault();
        game.move(k[0], k[1]);
      }
    });
    window.game = game;
    window.addEventListener('pagehide', () => game.stopTilt());
    document.addEventListener('visibilitychange', () => { if(document.hidden)game.stopTilt(); });
    // Host contract used by the Playable library's startup previews.
    window.PlayableStartup = {
      getState: () => ({
        ready: true,
        phase: game.S().step === 5 ? 'playing' : 'idle',
        paused: document.body.classList.contains('paused')
      }),
      pause() {
        game.stopTilt();
        document.body.classList.add('paused');
      },
      resume() {
        document.body.classList.remove('paused');
      },
      reset() {
        game.componentWillUnmount();
        game.state = {};
        game._p = null;
        game._tiltAsked = false;
        window.__update();
      }
    };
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
