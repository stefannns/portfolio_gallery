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
color-scheme:light;--paper:#7ea9b9;--ink:#10364e;--muted:#315b6d;--accent:#f7d56b;--body:Fredoka,-apple-system,BlinkMacSystemFont,"Helvetica Neue","PingFang SC","Microsoft YaHei",sans-serif}

*{
box-sizing:border-box}
html,body{
margin:0;min-width:280px;width:100%;height:100%;background:var(--paper)}
body{
font-family:var(--body);color:var(--ink);-webkit-tap-highlight-color:transparent}
button{
font:inherit;cursor:pointer;touch-action:manipulation;user-select:none;transition:transform .13s,box-shadow .13s,background .13s}
button:disabled{
cursor:default;opacity:.46}
button:focus-visible{
outline:3px solid #ffefb5;outline-offset:5px}
#app{
height:100svh;height:100dvh;display:flex;align-items:center;justify-content:center;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);opacity:0;transition:opacity .18s}
#app.ready{
opacity:1}
.screen{
width:100%;max-width:390px;height:100%;max-height:720px;min-height:0;padding:30px 40px 50px;display:grid;justify-items:center;gap:12px;position:relative}
.screen h1{
font-size:26px;line-height:1.2;font-weight:600;letter-spacing:-.35px;margin:0;text-align:center;max-width:290px}
.home{
grid-template-rows:auto minmax(0,1fr) auto}
.hero{
width:100%;height:100%;min-height:0;display:flex;align-items:center;justify-content:center}
.hearing-mark{
position:relative;width:154px;height:166px;flex:none;transform-origin:44% 55%}
.ear-art{
position:absolute;width:104px;height:166px;left:4px;top:0;overflow:visible}
.sound-waves{
position:absolute;width:52px;height:94px;right:0;top:40px;overflow:visible;stroke:#fff0bd;stroke-width:8;stroke-linecap:round}
.sound-waves path{
transform-origin:left center}
.home .wave-outer{
animation:home-wave 3.6s ease-in-out infinite}
.home-footer{
width:100%;display:grid;gap:13px}
.instruction{
font-size:13px;line-height:18px;text-align:center;color:var(--muted);margin:0}
.primary,.secondary{
min-height:56px;width:100%;border-radius:24px;font-weight:600;font-size:20px;line-height:1.2;border:0;display:flex;align-items:center;justify-content:center;gap:10px;padding:14px 12px;flex-shrink:0}
.primary{
color:var(--ink);background:var(--accent);box-shadow:0 5px 0 #d4ab43}
.primary:hover:not(:disabled){
background:#ffdd73}
.primary:active:not(:disabled){
transform:translateY(4px);box-shadow:0 1px 0 #d4ab43}
.secondary{
color:var(--ink);background:#a8c8d1;box-shadow:0 4px 0 #6393a5}
.secondary:active:not(:disabled){
transform:translateY(3px);box-shadow:0 1px 0 #6393a5}
.icon-button{
width:40px;height:40px;display:grid;place-items:center;background:transparent;border:0;color:var(--ink);border-radius:50%;padding:8px}
.icon-button:hover{
background:#ffffff16}
.icon-button:active{
transform:scale(.9)}
.icon-button svg,.primary svg{
width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round}
.screen-header{
display:flex;justify-content:space-between;width:calc(100% + 20px);height:40px}
.playing{
grid-template-rows:40px minmax(0,1fr) auto;gap:0}
.listen-scene{
min-height:0;width:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:24px;padding:6px 0}
.listen-scene .hero{
height:auto;flex:0 1 166px}
.playing:not(.paused) .ear-art{
animation:ear-listen var(--pulse-duration,2.4s) ease-in-out infinite}
.playing:not(.paused) .wave-inner{
animation:listen-wave var(--pulse-duration,2.4s) ease-in-out infinite}
.playing:not(.paused) .wave-outer{
animation:listen-wave var(--pulse-duration,2.4s) ease-in-out .35s infinite}
.playing.paused .sound-waves{
opacity:.2}
.playing.paused .ear-art{
opacity:.7;filter:saturate(.6)}
.playing.paused .readout{
opacity:.66}
.readout{
display:flex;align-items:baseline;justify-content:center;gap:7px;max-width:100%;font-size:60px;font-weight:600;line-height:1.1;letter-spacing:-1px;font-variant-numeric:tabular-nums;white-space:nowrap}
.readout small{
font-size:27px;font-weight:500;letter-spacing:0}
.play-footer{
width:100%}
.state-message{
font-size:14px;line-height:18px;text-align:center;color:var(--ink);margin:0 0 12px}
.state-message:empty{
display:none}
.actions{
display:grid;gap:12px;width:100%}
.playing.at-limit .listen-scene{
gap:16px}
.playing.at-limit .hearing-mark{
transform:scale(.9)}
.playing.at-limit .hero{
flex-basis:145px}
.avatar{
width:34px;height:34px;flex:none;display:grid;place-items:center;overflow:hidden;border-radius:50%;background:#f7d56b;color:var(--ink)}
.avatar img{
width:100%;height:100%;object-fit:cover}
.avatar svg{
width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.result{
grid-template-rows:auto minmax(0,1fr) auto auto;gap:18px;animation:result-in .28s ease-out both}
.result-profile{
display:flex;align-items:center;justify-content:center;gap:10px;max-width:100%;min-height:34px}
.profile-name{
font-size:15px;line-height:1.35;font-weight:400;white-space:pre-wrap;overflow-wrap:anywhere;min-width:0}
.result-measure{
width:100%;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}
.result h1.eyebrow{
font-size:15px;color:var(--muted);font-weight:400;letter-spacing:0;line-height:1.4}
.score{
display:flex;align-items:baseline;justify-content:center;gap:8px;font-size:112px;line-height:1.05;font-weight:600;letter-spacing:-3px;font-variant-numeric:tabular-nums;margin:18px 0}
.score small{
font-size:23px;font-weight:400;letter-spacing:0}
.result-frequency{
font-size:15px;line-height:1.4;color:var(--muted);margin:0}
.result-frequency span{
margin:0 3px}
.result-detail{
width:100%;display:flex;align-items:center;flex-direction:column;padding:0 0 8px}
.result-kind{
font-size:20px;line-height:1.3;font-weight:500;letter-spacing:0;max-width:100%;margin:0 0 8px;text-align:center}
.result-note{
font-size:12px;color:var(--muted);line-height:1.4;margin:0}
.result .actions{
grid-template-columns:1fr 1fr;gap:12px}
.result .primary,.result .secondary{
font-size:16px;padding:13px 8px;min-height:52px;border-radius:20px}
.result .primary svg{
width:18px;height:18px}
#toast{
position:fixed;bottom:max(18px,env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);width:max-content;max-width:calc(100vw - 40px);border:0;border-radius:16px;background:#29272bee;color:#fff;font:500 14px/1.35 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;letter-spacing:0;text-align:center;padding:8px 14px;box-shadow:0 3px 12px #0002;z-index:20;pointer-events:none;opacity:0;transition:opacity .2s;filter:none}
#toast.visible{
opacity:1}
[hidden]{
display:none!important}
@keyframes home-wave{
0%,100%{
opacity:.5}
50%{
opacity:1}
}
@keyframes ear-listen{
0%,100%{
transform:rotate(-1deg)}
50%{
transform:rotate(1deg)}
}
@keyframes listen-wave{
0%,100%{
opacity:.32;transform:translateX(-1px)}
50%{
opacity:1;transform:translateX(2px)}
}
@keyframes result-in{
from{
opacity:0;transform:translateY(8px)}
to{
opacity:1;transform:translateY(0)}
}
@media(max-width:350px){
.screen{
padding-left:30px;padding-right:30px}
.screen h1{
font-size:24px}
.readout{
font-size:54px}
.readout small{
font-size:23px}
.score{
font-size:102px}
.result-kind{
font-size:18px}
.result .primary,.result .secondary{
font-size:15px}
}
@media(max-height:560px){
.screen{
padding-top:24px;padding-bottom:34px;gap:10px}
.playing{
gap:0}
.listen-scene{
gap:16px}
.hearing-mark{
transform:scale(.9)}
.listen-scene .hero{
flex-basis:150px}
.result{
gap:12px}
.score{
font-size:98px;margin:12px 0}
.result-detail{
padding-bottom:3px}
}
@media(max-height:480px){
.screen{
padding-top:16px;padding-bottom:25px;gap:8px}
.screen h1{
font-size:24px;max-width:100%;line-height:1.2}
.home-footer{
gap:10px}
.primary,.secondary{
min-height:48px;padding-top:11px;padding-bottom:11px;font-size:18px;border-radius:20px}
.playing{
grid-template-rows:36px minmax(0,1fr) auto;gap:0}
.screen-header,.icon-button{
height:36px}
.icon-button{
width:36px;padding:7px}
.readout{
font-size:50px;line-height:1.1}
.readout small{
font-size:23px}
.listen-scene{
gap:10px;padding:0}
.listen-scene .hero{
flex-basis:138px}
.hearing-mark{
transform:scale(.8)}
.state-message{
font-size:13px;line-height:17px;margin:0 0 8px}
.actions{
gap:10px}
.playing.at-limit .listen-scene{
gap:4px}
.playing.at-limit .hero{
flex-basis:110px}
.playing.at-limit .hearing-mark{
transform:scale(.62)}
.result{
gap:9px}
.score{
font-size:86px;margin:9px 0}
.result h1.eyebrow,.result-frequency{
font-size:14px}
.result-kind{
font-size:18px;margin-bottom:5px}
.profile-name{
font-size:14px}
.result .primary,.result .secondary{
font-size:15px;min-height:48px}
}
@media(max-height:380px){
.screen{
padding-top:12px;padding-bottom:20px;gap:6px}
.home .hearing-mark{
transform:scale(.65)}
.listen-scene{
gap:0}
.listen-scene .hero{
flex-basis:105px}
.hearing-mark{
transform:scale(.62)}
.playing.at-limit .hero{
flex-basis:66px}
.playing.at-limit .hearing-mark{
transform:scale(.45)}
.readout{
font-size:44px}
.result .score{
font-size:72px;margin:6px 0}
.result-profile{
min-height:28px}
.avatar{
width:28px;height:28px}
.result-kind{
font-size:16px}
}
@media(prefers-reduced-motion:reduce){
*,*::before,*::after{
animation:none!important;transition:none!important}
}

/* Host names keep their complete source value and export text; the game header uses two lines. */
.profile-name{
display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;max-height:2.7em}


/* Standby is visual only. Audio still needs Start Listening / Resume. */
.feed-demo{
display:none;position:fixed;inset:0;background:var(--paper);pointer-events:none}

#app.host-feed{
visibility:hidden}

#app.host-feed~.feed-demo{
display:block}

.feed-demo h1{
position:absolute;top:16%;left:30px;right:60px;margin:0;text-align:center;font-size:26px;font-weight:600;line-height:1.2}

.feed-demo .hero{
position:absolute;left:30px;right:70px;top:32%;width:auto;height:35%}

.feed-demo .ear-art{
animation:standby-ear 3.4s ease-in-out infinite}

.feed-demo .wave-inner{
animation:listen-wave 3.4s ease-in-out infinite}

.feed-demo .wave-outer{
animation:listen-wave 3.4s ease-in-out .4s infinite}

@keyframes standby-ear{
0%,100%{
transform:rotate(-2deg) translateY(2px)}
50%{
transform:rotate(2deg) translateY(-2px)}
}

@media(prefers-reduced-motion:reduce){
.feed-demo *{
animation:none!important}
}


/* collage.css */
/* 08b V4-r5 collage: presentation only; main/audio/profile/host state stay intact. */
:root{
--paper:#b7a5e3;--ink:#202020;--muted:#3f354e;--accent:#badcee;--body:"Helvetica Neue",Arial,"PingFang SC","Microsoft YaHei",sans-serif}

html,body{
background:var(--paper)}

/* R14: the background paper carries the common print screen, behind all UI.
   One diagonal ink lattice; no rotated CMYK overlays or full-screen filter. */
body::before,.feed-demo::before{
content:"";position:fixed;inset:0;pointer-events:none;background-image:radial-gradient(circle at 1.5px 1.5px,rgba(86,63,120,.22) .48px,rgba(86,63,120,.1) .62px,transparent .8px),radial-gradient(circle at 4.5px 4.5px,rgba(86,63,120,.22) .48px,rgba(86,63,120,.1) .62px,transparent .8px),url("assets/paper-grain.svg");background-size:6px 6px,6px 6px,280px 280px;background-repeat:repeat;opacity:.5;z-index:0}

#app{
position:relative;z-index:1}

.screen{
padding:34px 36px 50px;max-height:720px;gap:16px;grid-template-columns:minmax(0,1fr)}

.hero,.listen-scene,.home-footer,.play-footer{
min-width:0}

.screen h1,.feed-demo h1{
font-family:var(--body);font-size:24px;line-height:1.18;font-weight:700;letter-spacing:-.7px;background:#fffdf7;padding:12px 15px;box-shadow:1px 2px 0 #30203d24;transform:rotate(-3deg);max-width:100%}

.home h1{
margin-top:8px;width:max-content;max-width:100%}

.home{
grid-template-rows:auto minmax(0,1fr) auto;gap:18px}

.hero{
position:relative;isolation:isolate}

.hearing-mark{
width:280px;height:270px;transform-origin:center;max-width:100%}

.hearing-mark::before{
content:"";position:absolute;width:150px;height:208px;left:54px;top:30px;background:#f6bed1;transform:rotate(11deg);clip-path:polygon(1% 1%,28% 0,54% 1%,77% 0,99% 1%,100% 24%,99% 49%,100% 75%,99% 100%,75% 99%,49% 100%,24% 99%,0 100%,1% 70%,0 40%);box-shadow:2px 2px 0 #28202b15}

.ear-art{
width:270px;height:270px;left:-12px;top:0;background:url("assets/ear-collage.webp") center/contain no-repeat;filter:drop-shadow(1px 2px 0 #30203d28)}

.ear-art image{
visibility:hidden}

.sound-waves{
width:58px;height:96px;right:5px;top:82px;stroke:#202020;stroke-width:4.7;filter:drop-shadow(2px 1px 0 #fffdf7)}

.home-footer{
gap:19px;justify-items:center}

.instruction{
background:#fffdf7;color:var(--ink);font-size:18px;line-height:24px;padding:5px 12px;transform:rotate(2deg);box-shadow:1px 2px 0 #30203d1a}

.primary,.secondary{
border-radius:1px;border:1px solid #25212a;min-height:56px;font-size:18px;line-height:1.25;font-weight:700;letter-spacing:-.25px;padding:14px 12px;box-shadow:3px 3px 0 #24202a;transform:rotate(-1deg);position:relative}

.primary{
background:var(--accent);color:var(--ink)}

.primary:hover:not(:disabled){
background:#c9e7f5}

.secondary{
background:#fffdf7;color:var(--ink);transform:rotate(1deg)}

.secondary:hover:not(:disabled){
background:#fff}

.primary:active:not(:disabled),.secondary:active:not(:disabled){
transform:translate(2px,2px);box-shadow:1px 1px 0 #24202a}

button:focus-visible{
outline:3px solid #fffdf7;outline-offset:5px}

button:disabled{
opacity:.5}

.primary svg,.icon-button svg{
stroke-width:2}

.playing{
grid-template-rows:44px minmax(0,1fr) auto;gap:0}

.screen-header{
width:100%;height:44px;position:relative;z-index:2}

.icon-button{
width:44px;height:44px;border-radius:0;background:#fffdf7;border:1px solid #25212a;box-shadow:2px 2px 0 #24202a;padding:10px;transform:rotate(-3deg)}

.icon-button:last-child{
transform:rotate(3deg);background:#badcee}

.icon-button:hover{
background:#e3edf3}
.icon-button:active{
transform:translate(1px,1px);box-shadow:1px 1px 0 #24202a}

.listen-scene{
gap:12px;padding:12px 0 20px}

.listen-scene .hero{
flex:0 1 232px;width:100%;min-height:0}

.listen-scene .hearing-mark{
transform:scale(.84)}

.readout{
font-size:52px;font-weight:700;line-height:1.12;letter-spacing:-2px;gap:7px;background:#badcee;border:1px solid #25212a;padding:8px 14px;box-shadow:2px 2px 0 #30203d38;transform:rotate(-2deg)}

.readout small{
font-size:22px;font-weight:500;letter-spacing:-.2px}

.play-footer{
position:relative;z-index:2}

.state-message{
font-size:16px;line-height:21px;background:#fffdf7;width:fit-content;max-width:100%;margin:0 auto 14px;padding:5px 11px;transform:rotate(1.5deg);color:var(--ink)}

.actions{
gap:14px}

.playing.paused .ear-art{
filter:grayscale(1) drop-shadow(1px 2px 0 #30203d28);opacity:.7}

.playing.at-limit .listen-scene{
gap:8px;padding:5px 0 16px}

.playing.at-limit .hero{
flex-basis:162px}

.playing.at-limit .hearing-mark{
transform:scale(.63)}

.playing.at-limit .readout{
font-size:46px;padding:6px 14px}

.result{
gap:18px;grid-template-rows:auto minmax(0,1fr) auto auto}

.result-profile{
background:#fffdf7;padding:7px 14px 7px 8px;border:1px solid #25212a;transform:rotate(-2deg);gap:10px;max-width:100%;box-shadow:2px 2px 0 #30203d22}

.avatar{
background:#f6bed1;width:34px;height:34px}

.profile-name{
font-size:16px;font-weight:500;line-height:1.3;max-height:2.6em}

.result-measure{
position:relative;isolation:isolate;padding:12px 0}

.result-measure::before{
content:"";position:absolute;z-index:-1;inset:2% 8% 0;background:url("assets/ear-collage.webp") left center/auto 100% no-repeat;opacity:1;transform:rotate(-12deg)}

.result h1.eyebrow{
font-size:18px;font-weight:600;color:var(--ink);padding:8px 16px;letter-spacing:-.3px;transform:rotate(2deg);margin:0 0 2px;line-height:1.25}

.score{
font-size:90px;line-height:1;letter-spacing:-5px;font-weight:700;margin:13px 0 18px;gap:0;transform:rotate(-3deg);align-items:center}

.score>span{
background:#badcee;border:1px solid #25212a;padding:7px 16px 8px 10px;box-shadow:2px 2px 0 #30203d3b}

.score small{
font-size:22px;line-height:1;letter-spacing:-.5px;background:#fffdf7;padding:8px;margin:36px 0 0 -3px;transform:rotate(7deg);border:1px solid #25212a}

.result-frequency{
font-size:16px;color:var(--ink);line-height:1.4;background:#fffdf7;padding:8px 12px;transform:rotate(1deg);max-width:100%}

.result-detail{
padding:0;gap:10px}

.result-kind{
font-size:18px;line-height:1.3;font-weight:700;background:#f6bed1;border:1px solid #25212a;padding:10px 12px;transform:rotate(-1.5deg);margin:0;width:100%;box-shadow:2px 2px 0 #30203d28}

.result-note{
font-size:14px;line-height:1.4;color:var(--ink);background:#fffdf7;padding:3px 10px;transform:rotate(1deg)}

.result .actions{
gap:14px}

.result .primary,.result .secondary{
border-radius:0;min-height:52px;font-size:16px;padding:12px 7px}


.feed-demo{
z-index:2;isolation:isolate}

.feed-demo h1{
top:16%;left:35px;right:60px;text-align:center;font-size:24px;transform:rotate(-3deg);z-index:1}

.feed-demo .hero{
left:30px;right:60px;top:32%;height:35%;z-index:1}

.feed-demo .hearing-mark{
transform:scale(.88)}

@media(max-width:350px){
.screen{
padding-left:30px;padding-right:30px}
.screen h1,.feed-demo h1{
font-size:24px}
.home .hearing-mark{
transform:scale(.88)}
.readout{
font-size:46px}
.result .score{
font-size:82px}
.result-kind{
font-size:18px}
.result .primary,.result .secondary{
font-size:15px}
.result-frequency{
font-size:15px}
}

@media(max-height:560px){
.screen{
padding-top:30px;padding-bottom:40px;gap:12px}
.home-footer{
gap:14px}
.home .hearing-mark{
transform:scale(.78)}
.playing{
gap:0}
.listen-scene{
gap:8px;padding:4px 0 14px}
.listen-scene .hero{
flex-basis:174px}
.listen-scene .hearing-mark{
transform:scale(.65)}
.readout{
font-size:46px}
.playing.at-limit .hero{
flex-basis:124px}
.playing.at-limit .hearing-mark{
transform:scale(.48)}
.playing.at-limit .readout{
font-size:40px}
.result .score{
font-size:78px;margin:8px 0 12px}
.result{
gap:12px}
.result-measure{
padding:6px 0}
.result-detail{
gap:8px}
.result h1.eyebrow{
font-size:17px}
.result-kind{
padding:8px 10px}
}

@media(max-height:480px){
.screen{
padding-top:22px;padding-bottom:34px;gap:10px}
.home h1{
margin-top:0}
.home-footer{
gap:12px}
.home .hearing-mark{
transform:scale(.62)}
.primary,.secondary{
min-height:48px;padding:10px 12px;font-size:17px}
.instruction{
font-size:16px;line-height:21px;padding:4px 10px}
.playing{
grid-template-rows:44px minmax(0,1fr) auto;gap:0}
.listen-scene{
gap:4px;padding:4px 0 12px}
.listen-scene .hero{
flex-basis:135px}
.listen-scene .hearing-mark{
transform:scale(.5)}
.readout{
font-size:40px;padding:5px 12px}
.readout small{
font-size:20px}
.state-message{
font-size:14px;line-height:18px;margin-bottom:10px;padding:3px 9px}
.actions{
gap:12px}
.playing.at-limit .hero{
flex-basis:80px}
.playing.at-limit .hearing-mark{
transform:scale(.3)}
.playing.at-limit .readout{
font-size:36px;padding:4px 12px}
.playing.at-limit .listen-scene{
gap:4px;padding:4px 0 10px}
.result{
gap:10px}
.result-profile{
padding-top:4px;padding-bottom:4px}
.result .score{
font-size:64px;margin:5px 0 9px}
.score small{
font-size:18px;margin-top:28px;padding:6px}
.result h1.eyebrow{
font-size:16px;padding:6px 12px}
.result-frequency{
font-size:14px;padding:5px 9px}
.result-kind{
font-size:16px;padding:6px 8px}
.result-note{
font-size:12px;padding:2px 8px}
.result .primary,.result .secondary{
min-height:48px;font-size:15px}
.result-detail{
gap:6px}
.result-measure{
padding:2px 0}
}

@media(prefers-reduced-motion:reduce){
*,*::before,*::after{
animation:none!important;transition:none!important}
}


/* fax.css */
/* R6: scanned fax-paper typography. Presentation only. */
@font-face{
font-family:Fax;src:url("assets/fonts/SpecialElite-Regular.woff2") format("woff2"),url("assets/fonts/SpecialElite-Regular.ttf") format("truetype");font-style:normal;font-weight:400;font-display:swap}

:root{
--body:Fax,"Courier New","PingFang SC","Microsoft YaHei",monospace;--ink:#232126}

body,button{
font-family:var(--body);font-weight:400;font-synthesis:none}

/* Real scanned strip, with the generated alpha used to retain its cut edge. */
:is(.home h1,.feed-demo h1,.instruction,.primary,.secondary,.icon-button,.readout,.state-message,.result-profile,.eyebrow,.score>span,.score small,.result-frequency,.result-kind,.result-note){
position:relative;isolation:isolate;background:none;border:0;box-shadow:none;filter:drop-shadow(1px 2px 1px #382b4535)}

:is(.home h1,.feed-demo h1,.instruction,.primary,.secondary,.icon-button,.readout,.state-message,.result-profile,.eyebrow,.score>span,.score small,.result-frequency,.result-kind,.result-note)::before{
content:"";position:absolute;inset:-2px -4px;z-index:-1;pointer-events:none;background:var(--slip,#fffdf8) url("assets/fax-paper-strip.webp") center/100% 145% no-repeat;background-blend-mode:multiply;mask:url("assets/fax-paper-strip.webp") center/100% 145% no-repeat;-webkit-mask:url("assets/fax-paper-strip.webp") center/100% 145% no-repeat}

.home h1,.feed-demo h1{
font-family:var(--body);font-size:24px;font-weight:400;letter-spacing:-.65px;line-height:1.14;max-width:258px;text-wrap:balance;padding:11px 12px 13px;transform:rotate(-4deg);--slip:#fbf5d7}

.home h1{
width:258px;margin-top:3px}

.home{
gap:14px}

.home-footer{
gap:20px}

.instruction{
font-size:18px;line-height:24px;padding:9px 16px 7px;letter-spacing:.1px;transform:rotate(2.3deg)}

.primary,.secondary{
font-family:var(--body);font-weight:400;font-size:19px;letter-spacing:.1px;min-height:56px;padding:16px 16px 12px;--slip:#c7e0ed;transform:rotate(-1.5deg);transition:transform .12s ease,filter .12s ease}

.secondary{
--slip:#fffdf8;transform:rotate(1.2deg)}

.primary:hover:not(:disabled),.secondary:hover:not(:disabled),.icon-button:hover{
background:none;filter:drop-shadow(1px 3px 2px #382b4540)}

.primary:active:not(:disabled),.secondary:active:not(:disabled),.icon-button:active{
background:none;box-shadow:none;transform:translateY(2px) rotate(-.3deg);filter:drop-shadow(0 1px 0 #382b4530)}

.primary svg{
width:21px;height:21px;stroke-width:1.7}

.icon-button{
--slip:#fffdf8;padding:11px;transform:rotate(-4deg)}

.icon-button:last-child{
--slip:#c7e0ed;background:none}

.icon-button::before{
inset:-1px -1px}

.hearing-mark::before{
background:#f6bed1 url("assets/fax-paper-strip.webp") center/100% 145%;background-blend-mode:multiply;clip-path:none;mask:url("assets/fax-paper-strip.webp") center/100% 145% no-repeat;-webkit-mask:url("assets/fax-paper-strip.webp") center/100% 145% no-repeat;width:157px;height:202px;transform:rotate(11deg)}

.readout{
--slip:#c7e0ed;font-family:var(--body);font-weight:400;font-size:50px;letter-spacing:-2px;padding:12px 18px 6px;line-height:1.1}

.readout small{
font-family:var(--body);font-size:21px;font-weight:400;letter-spacing:0}

.state-message{
font-size:16px;letter-spacing:0;padding:8px 15px 6px}

.result-profile{
padding:8px 16px 6px 10px;transform:rotate(-2deg)}

.profile-name{
font-family:var(--body);font-size:16px;font-weight:400;letter-spacing:0}

.result h1.eyebrow{
font-family:var(--body);font-size:18px;font-weight:400;letter-spacing:0;padding:10px 17px 7px;line-height:1.2}

.score{
font-family:var(--body);font-weight:400;font-size:86px;letter-spacing:-5px;gap:0;margin:13px 0 18px}

.score>span{
--slip:#c7e0ed;padding:15px 18px 1px 12px}

.score small{
font-family:var(--body);font-weight:400;font-size:22px;letter-spacing:0;padding:11px 11px 7px;margin-top:36px;transform:rotate(7deg)}

.result-frequency{
font-family:var(--body);font-size:16px;line-height:1.4;padding:10px 14px 6px;letter-spacing:-.4px}

.result-kind{
--slip:#f6bed1;font-family:var(--body);font-size:18px;font-weight:400;line-height:1.3;letter-spacing:-.25px;padding:13px 14px 9px}

.result-note{
font-size:14px;padding:6px 12px 3px}

.result .primary,.result .secondary{
font-size:16px;font-weight:400;padding:15px 9px 11px;min-height:52px;letter-spacing:-.3px}


.feed-demo h1{
position:absolute;max-width:none;left:40px;right:65px;top:15%;font-size:24px;padding:12px 20px}

@media(max-width:350px){
.home h1{
width:240px;max-width:100%}
.result-kind{
font-size:17px}
.result-frequency{
font-size:14px}
.result .primary,.result .secondary{
font-size:15px}
.readout{
font-size:44px}
.result .score{
font-size:78px}
}

@media(max-height:560px){
.home-footer{
gap:16px}
.result .score{
font-size:74px;margin:8px 0 12px}
.readout{
font-size:44px}
.result-kind{
padding-top:10px;padding-bottom:7px}
}

@media(max-height:480px){
.home h1{
font-size:24px;line-height:1.1;padding:9px 15px 10px}
.home-footer{
gap:13px}
.primary,.secondary{
min-height:48px;font-size:17px;padding:13px 13px 9px}
.instruction{
font-size:16px;line-height:21px;padding:7px 12px 5px}
.readout{
font-size:38px;padding:9px 15px 5px}
.state-message{
font-size:14px;padding:6px 10px 4px}
.result .score{
font-size:62px;margin:4px 0 8px}
.score>span{
padding:10px 14px 0 10px}
.score small{
font-size:18px;padding:9px 9px 5px;margin-top:26px}
.result h1.eyebrow{
font-size:16px;padding:8px 13px 5px}
.result-frequency{
font-size:14px;padding:7px 11px 4px}
.result-kind{
font-size:16px;padding:9px 12px 6px}
.result-note{
font-size:12px;padding:5px 10px 2px}
.result .primary,.result .secondary{
min-height:48px;font-size:15px;padding:13px 8px 9px}
}

/* One main result sheet: no image behind the score, no nested label boxes. */
.result{
gap:22px}

.result-profile{
align-self:start;padding:7px 18px 7px 10px}

.result-measure{
position:relative;isolation:isolate;max-width:292px;height:100%;max-height:280px;align-self:center;justify-self:center;padding:23px 14px 20px;transform:rotate(-1.4deg);filter:drop-shadow(1px 3px 1px #382b4530)}

.result-measure::before{
content:"";position:absolute;inset:-2px -2px;background:#fffdf8 url("assets/fax-paper-strip.webp") center/100% 145% no-repeat;background-blend-mode:multiply;mask:url("assets/fax-paper-strip.webp") center/100% 145% no-repeat;-webkit-mask:url("assets/fax-paper-strip.webp") center/100% 145% no-repeat;transform:none;opacity:1;z-index:-1}

.result :is(.eyebrow,.score>span,.score small,.result-frequency,.result-note){
background:none;border:0;box-shadow:none;filter:none;transform:none}

.result :is(.eyebrow,.score>span,.score small,.result-frequency,.result-note)::before{
display:none}

.result h1.eyebrow{
font-size:18px;line-height:1.25;padding:0;letter-spacing:.1px;margin:0}

.result .score{
font-family:var(--body);font-weight:400;font-size:88px;line-height:1;letter-spacing:-5px;margin:29px 0 20px;transform:none;gap:9px;align-items:baseline}

.result .score>span{
padding:0}

.result .score small{
font-size:22px;line-height:1;letter-spacing:0;margin:0;padding:0}

.result-frequency{
padding:15px 0 0;font-size:16px;letter-spacing:-.4px;line-height:1.3;width:100%;border-top:1px dashed #51475765!important}

.result-detail{
gap:16px;max-width:100%;justify-self:center}

.result-kind{
width:100%;padding:12px 12px 9px;transform:rotate(1.2deg);font-size:18px}

.result-note{
font-size:14px;line-height:1.4;padding:0;color:#342c40}

.result .actions{
gap:16px}

@media(max-width:350px){
.result .score{
font-size:80px}
.result-kind{
font-size:17px}
.result-frequency{
font-size:14px}
.result h1.eyebrow{
font-size:17px}
}

@media(max-height:560px){
.result{
gap:17px}
.result-measure{
padding:18px 12px 16px;max-height:248px}
.result .score{
font-size:78px;margin:22px 0 15px}
.result-detail{
gap:13px}
.result-frequency{
padding-top:12px}
}

@media(max-height:480px){
.result{
gap:13px}
.result-profile{
padding:4px 15px 4px 8px}
.result-measure{
padding:12px 10px 10px;max-height:200px}
.result h1.eyebrow{
font-size:16px}
.result .score{
font-size:62px;margin:15px 0 9px}
.result .score small{
font-size:19px}
.result-frequency{
font-size:14px;padding-top:9px}
.result-detail{
gap:9px}
.result-kind{
font-size:16px;padding:9px 9px 6px}
.result-note{
font-size:12px}
}





/* Final title refinement: retain the approved material, compress the printed line. */
.home h1,.feed-demo h1{
font-family:var(--body);font-size:24px;font-weight:400;letter-spacing:-1.05px;word-spacing:-2px;-webkit-text-stroke:.42px currentColor;paint-order:stroke fill;line-height:1.12;padding:10px 12px 11px}

.home h1{
width:242px;max-width:100%}

.feed-demo h1{
left:46px;right:71px}

@media(max-width:350px){
.home h1{
width:236px}
}


/* Authorized headline + ear composition refinement; result and controls retained. */
.home h1.printed-title,.feed-demo h1.printed-title{
color:transparent;-webkit-text-stroke:0;text-shadow:none;background:url("assets/title-print-collage.webp") center/contain no-repeat;filter:none;transform:rotate(-2deg);padding:0;width:274px;max-width:100%;height:102px;font-size:24px;line-height:1.15;overflow:hidden}

.home h1.printed-title::before,.feed-demo h1.printed-title::before{
display:none}

.home h1.printed-title{
margin:0;align-self:center}

.feed-demo h1.printed-title{
position:absolute;left:30px;right:auto;width:calc(100% - 90px);top:12%;height:20%}

.hearing-mark::before{
display:none}

.ear-art{
background-image:url("assets/ear-collage.webp");width:280px;height:280px;left:0;top:-5px;filter:drop-shadow(1px 2px 0 #30203d18)}

.sound-waves{
visibility:hidden}

.home .hearing-mark{
transform:scale(.94)}

/* Preserve the animation instance and reserve the pause-message line. */
.screen.playing .ear-art{
animation:ear-listen var(--pulse-duration,2.4s) ease-in-out infinite}

.screen.playing.paused .ear-art{
animation-play-state:paused}

.state-message{
min-height:35px}

.state-message:empty{
display:block;visibility:hidden}

@media(max-width:350px){
.home h1.printed-title{
width:250px;height:94px}
.home .hearing-mark{
transform:scale(.86)}
}

@media(max-height:560px){
.home .hearing-mark{
transform:scale(.77)}
.home h1.printed-title{
height:90px;width:258px}
}

@media(max-height:480px){
.home .hearing-mark{
transform:scale(.58)}
.home h1.printed-title{
height:80px;width:238px}
.state-message{
min-height:28px}
}

@media(prefers-reduced-motion:reduce){
.screen.playing .ear-art{
animation:none!important}
}


/* R11: user-requested removals and the original instruction's ivory paper. */
.primary,.secondary,.screen .icon-button{
--slip:#fffdf8}

.result-profile{
background:none;box-shadow:none;filter:none}

.result-profile::before{
display:none}

/* Preserve the accepted ear/title/button positions after removing the caption. */
.home-footer{
padding-top:60px}

@media(max-height:560px){
.home-footer{
padding-top:56px}
}

@media(max-height:480px){
.home-footer{
padding-top:46px}
}


/* R14: a lighter impression on actual paper surfaces, under the unchanged
   text. Existing alpha masks preserve the torn edges. The raster headline
   already contains printed ink/paper; never overlay its black lettering. */
:is(.primary,.secondary,.icon-button,.readout,.state-message,.result-measure)::before,

/* R15: restore only Save Card to its pre-R11 paper tint. */
.result .primary[data-action="save"]{
--slip:#c7e0ed}


/* motion.css */
/* R20: same160ms clock; still / prepare / listen / rebound / rest. No tweening. */
.motion-collage{
width:300px;height:280px;max-width:none}

.motion-collage .collage-backplate{
position:absolute;inset:0 auto auto 0;width:280px;height:280px;pointer-events:none;user-select:none}

.motion-collage .ear-art{
width:252px;height:252px;left:-12px;top:31px;background-image:url("assets/ear-collage.webp");transform-origin:50% 55%;filter:drop-shadow(1px 2px 0 #30203d18);opacity:1}

.motion-collage .sound-waves{
display:none}

.motion-collage .collage-wave{
position:absolute;left:190px;top:132px;width:112px;height:96px;overflow:visible;pointer-events:none;filter:drop-shadow(.3px .6px 0 #55364a20)}

.home .motion-collage{
transform:translateY(-4px)}

.home .motion-collage .ear-art{
width:260px;height:260px;left:-16px;top:24px}

.feed-demo .motion-collage{
transform:scale(1)}

.feed-demo .hero{
top:36%;height:37%}

.screen.playing .listen-scene{
display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr) auto;align-items:center;justify-items:center;gap:28px;padding:12px 0 8px}

.screen.playing .listen-scene .hero{
height:100%;min-height:0}

.screen.playing .listen-scene .motion-collage{
transform:scale(.88)}

.screen.playing.at-limit .listen-scene{
gap:24px;padding:10px 0 8px}

.screen.playing.at-limit .listen-scene .motion-collage{
transform:scale(.63)}

/* The existing status line occupies the same box before and during pause. */
.screen.playing .state-message{
min-height:35px}

.screen.playing .state-message:empty{
display:block;visibility:hidden}

@media(max-width:350px){

 .home .motion-collage{
transform:translateY(-4px) scale(.87)}

 .feed-demo .motion-collage{
transform:scale(.84)}

 .screen.playing .listen-scene .motion-collage{
transform:scale(.81)}

 .screen.playing.at-limit .listen-scene .motion-collage{
transform:scale(.6)}

}

@media(max-height:560px){

 .home .motion-collage{
transform:translateY(-3px) scale(.82)}

 .feed-demo .motion-collage{
transform:scale(.82)}

 .screen.playing .listen-scene{
gap:24px;padding:8px 0}

 .screen.playing .listen-scene .motion-collage{
transform:scale(.67)}

 .screen.playing.at-limit .listen-scene{
gap:20px;padding:6px 0}

 .screen.playing.at-limit .listen-scene .motion-collage{
transform:scale(.48)}

}

@media(max-height:480px){

 .home .motion-collage{
transform:translateY(-3px) scale(.63)}

 .feed-demo .motion-collage{
transform:scale(.67)}

 .screen.playing .listen-scene{
gap:22px;padding:6px 0 8px}

 .screen.playing .listen-scene .motion-collage{
transform:scale(.58)}

 .screen.playing.at-limit .listen-scene{
gap:18px;padding:6px 0}

 .screen.playing.at-limit .listen-scene .motion-collage{
transform:scale(.4)}

 .screen.playing .state-message{
min-height:28px}

}

@media(max-height:420px){

 .home .motion-collage{
transform:translateY(-3px) scale(.52)}

 .screen.playing .listen-scene{
gap:18px;padding:5px 0}

 .screen.playing .listen-scene .motion-collage{
transform:scale(.42)}

 .screen.playing.at-limit .listen-scene{
gap:12px;padding:5px 0}

 .screen.playing.at-limit .listen-scene .motion-collage{
transform:scale(.27)}

}

/* R14: the ear keeps its original photographic print grain; no extra
   thresholded dot skin. Color paper gets only a faint screen, like the field. */
.motion-collage .ear-art,.motion-collage .collage-backplate,.motion-collage .collage-wave{
transition:none}

.motion-collage .collage-backplate>img{
display:block;width:100%;height:100%;object-fit:contain}

.motion-collage .collage-backplate::after{

 content:"";position:absolute;inset:0;pointer-events:none;
 background-image:radial-gradient(circle at 1.5px 1.5px,#564078 .45px,transparent .7px),radial-gradient(circle at 4.5px 4.5px,#564078 .45px,transparent .7px);
 background-size:6px 6px;
 mask-image:url("assets/ear-backplate.webp");mask-position:center;mask-size:contain;mask-repeat:no-repeat;
 -webkit-mask-image:url("assets/ear-backplate.webp");-webkit-mask-position:center;-webkit-mask-size:contain;-webkit-mask-repeat:no-repeat;
 opacity:.07;
}

.motion-collage .collage-backplate{
transform-origin:50% 50%}

/* Disable inherited sticker timelines, including the hidden legacy wave SVG. */
.motion-collage :is(.ear-art,.collage-backplate,.collage-wave,.wave-frame,.sound-waves,.sound-waves *){
animation:none!important;transition:none!important}

.motion-collage .ear-art{
transform:rotate(var(--ear-idle,0deg))}

.screen.playing .motion-collage .ear-art{
transform:scale(var(--ear-scale,1))}

.motion-collage .collage-backplate{
transform:rotate(var(--plate-angle,-.25deg)) scale(var(--plate-scale,1))}

.collage-wave .wave-frame{
opacity:0}

.motion-collage[data-collage-frame="0"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="0"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="1"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="1"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="2"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="2"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="3"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="3"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="4"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="4"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="5"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="5"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="6"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="6"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="7"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="7"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="8"]{
--ear-idle:-2.5deg;--ear-scale:0.99;--plate-angle:-.25deg;--plate-scale:0.97}

.motion-collage[data-collage-frame="8"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="9"]{
--ear-idle:6.5deg;--ear-scale:1.055;--plate-angle:-.25deg;--plate-scale:1.06}

.motion-collage[data-collage-frame="9"] .wave-frame[data-frame="1"]{
opacity:1}

.motion-collage[data-collage-frame="10"]{
--ear-idle:6.5deg;--ear-scale:1.055;--plate-angle:-.25deg;--plate-scale:1.025}

.motion-collage[data-collage-frame="10"] .wave-frame[data-frame="2"]{
opacity:1}

.motion-collage[data-collage-frame="11"]{
--ear-idle:6.5deg;--ear-scale:1.055;--plate-angle:-.25deg;--plate-scale:1.025}

.motion-collage[data-collage-frame="11"] .wave-frame[data-frame="1"]{
opacity:1}

.motion-collage[data-collage-frame="12"]{
--ear-idle:-1.25deg;--ear-scale:0.995;--plate-angle:-.25deg;--plate-scale:0.99}

.motion-collage[data-collage-frame="12"] .wave-frame[data-frame="2"]{
opacity:1}

.motion-collage[data-collage-frame="13"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="13"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="14"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="14"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="15"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="15"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="16"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="16"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="17"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="17"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="18"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="18"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="19"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="19"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="20"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="20"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="21"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="21"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="22"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="22"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="23"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="23"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="24"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="24"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="25"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="25"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="26"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="26"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="27"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="27"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="28"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="28"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="29"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="29"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="30"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="30"] .wave-frame[data-frame="0"]{
opacity:1}

.motion-collage[data-collage-frame="31"]{
--ear-idle:0deg;--ear-scale:1;--plate-angle:-.25deg;--plate-scale:1}

.motion-collage[data-collage-frame="31"] .wave-frame[data-frame="0"]{
opacity:1}

/* Keep the hidden Feed scene mounted; its shared pose/remainder is saved. */
.feed-demo{
display:block;visibility:hidden}

#app.host-feed~.feed-demo{
visibility:visible}

@media(prefers-reduced-motion:reduce){

 .motion-collage .ear-art,.screen.playing .motion-collage .ear-art,.motion-collage .collage-backplate{
transform:none}

 .motion-collage .wave-frame{
opacity:0!important}

 .motion-collage .wave-frame[data-frame="0"]{
opacity:1!important}

}


/* center.css */
/* R9: center the visible ear, without moving the approved paper decorations.
   Opaque bounds in the unchanged 1254px asset: x284..973, y25..1217.
   Center = (629,621.5), or (50.16%,49.56%) of the raster, not its faint fringe.
   Explicit border-box avoids using the legacy SVG viewBox as the pivot box. */
.motion-collage .ear-art{

  left:calc(50% - 126.4px);
  transform-box:border-box;
  transform-origin:50.16% 49.56%;
  z-index:1;
}

.home .motion-collage .ear-art{
left:calc(50% - 130.4px)}

/* The existing wave keeps its coordinates behind the paper ear at the overlap,
   so centering does not put the pink ribbon back inside the visible ear canal. */

/* R16: the removed caption must not keep a hidden footer row.
   The existing flexible hero now shares the free space above/below the whole
   collage; title/button anchors and the held sticker transforms stay intact. */
.home-footer{
padding-top:0}

/* Optical centering of the alpha-trimmed paper shapes across the held poses. */
.home>.hero{
top:-1.5px}


/* R17: only the silent Feed scene uses this asymmetric legacy hero box.
   Match its two gutters so the entire collage shares the host's center axis.
   Do not alter the title, game scenes, sticker pivots or held poses. */
.feed-demo .hero{
right:30px}


/* standby.css */
/* Feed/home rotate two paper poses; listening uses two centered scale poses. */
:is(.feed-demo,.home,.playing) .motion-collage[data-standby-ear="0"]{
--standby-angle:-1.6deg;--standby-ear-scale:1}

:is(.feed-demo,.home,.playing) .motion-collage[data-standby-ear="1"]{
--standby-angle:1.6deg;--standby-ear-scale:1.045}

:is(.feed-demo,.home,.playing) .motion-collage[data-standby-plate="0"]{
--standby-scale:1}

:is(.feed-demo,.home,.playing) .motion-collage[data-standby-plate="1"]{
--standby-scale:1.045}

:is(.feed-demo,.home,.playing) .motion-collage .ear-art{
transform:rotate(var(--standby-angle,0deg))}

:is(.feed-demo,.home,.playing) .motion-collage .collage-backplate{
transform:rotate(-.25deg) scale(var(--standby-scale,1))}

:is(.feed-demo,.home,.playing) .motion-collage .wave-frame{
opacity:0!important}

:is(.feed-demo,.home,.playing) .motion-collage[data-standby-wave="0"] .wave-frame[data-frame="0"],
:is(.feed-demo,.home,.playing) .motion-collage[data-standby-wave="1"] .wave-frame[data-frame="1"],
:is(.feed-demo,.home,.playing) .motion-collage[data-standby-wave="2"] .wave-frame[data-frame="2"]{
opacity:1!important}

.screen.playing .motion-collage .ear-art{
transform:scale(var(--standby-ear-scale,1))}

@media(prefers-reduced-motion:reduce){

 .screen.playing .motion-collage .ear-art,:is(.feed-demo,.home,.playing) .motion-collage .ear-art,:is(.feed-demo,.home,.playing) .motion-collage .collage-backplate{
transform:none}

 :is(.feed-demo,.home,.playing) .motion-collage[data-standby-wave] .wave-frame[data-frame]{
opacity:0!important}

 :is(.feed-demo,.home,.playing) .motion-collage[data-standby-wave] .wave-frame[data-frame="0"]{
opacity:1!important}

}


/* Do not expose fallback text or half-loaded paper layers during startup. */
html:not([data-visual-state="ready"]) #app,
html:not([data-visual-state="ready"]) #app.host-feed~.feed-demo{
visibility:hidden}


/* print-screen.css */
/* R28: lift the paper ground without weakening the shared 18% ink lattice.
   Neutral grain uses soft light; only blank paper surfaces receive exposure. */
/* R25: one small ink tile, shared with the PNG exporter. No page-specific
   strengths and no animated texture; original paper scans remain underneath. */
:root{
--paper:#c1b0eb;--print-paper-brightness:1.025;--print-screen:url("assets/print-screen.svg");--print-pitch:6px 6px}

body,.feed-demo{
background-image:var(--print-screen);background-size:var(--print-pitch);background-repeat:repeat;background-blend-mode:multiply}

/* Preserve the existing grain at its original opacity, independently of ink. */
body::before,.feed-demo::before{
background-image:url("assets/paper-grain.svg");background-size:280px 280px;opacity:.5;mix-blend-mode:soft-light}

:root :is(.primary,.secondary,.icon-button,.readout,.state-message,.result-measure)::before{

 background-image:var(--print-screen),url("assets/fax-paper-strip.webp");
 background-size:var(--print-pitch),100% 145%;background-position:0 0,center;
 background-repeat:repeat,no-repeat;background-blend-mode:multiply;
 filter:brightness(var(--print-paper-brightness));
}

.motion-collage .collage-backplate::after{
background-image:var(--print-screen);background-size:var(--print-pitch);opacity:1;mix-blend-mode:multiply}

/* Mask to each existing cutout so its clear margins stay clear. Black title
   ink stays dark; the paper and light photographic areas carry the screen. */
.motion-collage .ear-art::after,.printed-title::after{

 content:"";position:absolute;inset:0;pointer-events:none;
 background-image:var(--print-screen);background-size:var(--print-pitch);
 mix-blend-mode:multiply;
 mask-position:center;mask-size:contain;mask-repeat:no-repeat;
 -webkit-mask-position:center;-webkit-mask-size:contain;-webkit-mask-repeat:no-repeat;
}

.motion-collage .ear-art::after{
mask-image:url("assets/ear-collage.webp");-webkit-mask-image:url("assets/ear-collage.webp")}

.printed-title::after{
mask-image:url("assets/title-print-collage.webp");-webkit-mask-image:url("assets/title-print-collage.webp")}

`;
const sceneMarkup = `<main id="app" aria-live="off"></main><noscript>This game needs JavaScript.</noscript>

<div id="toast" role="status"></div>`;
const labelKeys = {
  "How Old Are My Ears?": "GAME_TITLE"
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
    "data-visual-state": "pending",
    "lang": "en"
  })) document.documentElement.setAttribute(key, value);
  for (const [key, value] of Object.entries({})) document.body.setAttribute(key, value);
  document.title = textSettings.GAME_TITLE || "How Old Are My Ears?";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);

  // ./history-storage.js
  (function install_history_storage_js() {
    const unusedExports = {};
    /* Snapshot entry adapter. Load before the unchanged game bundle. */
    (function () {
      'use strict';

      function createNamespacedStorage(storage, namespace) {
        const native = {
          getItem: storage.getItem.bind(storage),
          setItem: storage.setItem.bind(storage),
          removeItem: storage.removeItem.bind(storage),
          key: storage.key.bind(storage)
        };
        const keys = () => {
          const result = [];
          for (let i = 0; i < storage.length; i++) {
            const key = native.key(i);
            if (key !== null && key.startsWith(namespace)) result.push(key.slice(namespace.length));
          }
          return result;
        };
        const requireArgs = (name, count, actual) => {
          if (actual < count) throw new TypeError(name + ' requires ' + count + ' argument(s)');
        };
        const methods = {
          getItem(key) {
            requireArgs('getItem', 1, arguments.length);
            return native.getItem(namespace + String(key));
          },
          setItem(key, value) {
            requireArgs('setItem', 2, arguments.length);
            native.setItem(namespace + String(key), String(value));
          },
          removeItem(key) {
            requireArgs('removeItem', 1, arguments.length);
            native.removeItem(namespace + String(key));
          },
          clear() {
            // Snapshot the keys first: deletion changes the native index order.
            for (const key of keys()) native.removeItem(namespace + key);
          },
          key(index) {
            requireArgs('key', 1, arguments.length);
            const number = Number(index);
            const position = Number.isFinite(number) ? Math.trunc(number) >>> 0 : 0;
            return keys()[position] ?? null;
          }
        };
        // A virtual target keeps unrelated physical keys out of own-key enumeration.
        const target = Object.create(Object.getPrototypeOf(storage));
        return new Proxy(target, {
          get(object, property, receiver) {
            if (property === Symbol.toStringTag) return 'Storage';
            if (property === 'length') return keys().length;
            if (Object.prototype.hasOwnProperty.call(methods, property)) return methods[property];
            if (typeof property === 'string') {
              const value = methods.getItem(property);
              if (value !== null) return value;
            }
            return Reflect.get(object, property, receiver);
          },
          set(_object, property, value) {
            if (typeof property !== 'string') return false;
            methods.setItem(property, value);
            return true;
          },
          deleteProperty(_object, property) {
            if (typeof property === 'string') methods.removeItem(property);
            return true;
          },
          has(object, property) {
            return property === 'length' || Object.prototype.hasOwnProperty.call(methods, property) || typeof property === 'string' && methods.getItem(property) !== null || Reflect.has(object, property);
          },
          ownKeys: keys,
          getOwnPropertyDescriptor(_object, property) {
            if (typeof property !== 'string') return undefined;
            const value = methods.getItem(property);
            return value === null ? undefined : {
              value,
              writable: true,
              enumerable: true,
              configurable: true
            };
          },
          defineProperty(_object, property, descriptor) {
            if (typeof property !== 'string' || !('value' in descriptor) || descriptor.configurable === false) return false;
            methods.setItem(property, descriptor.value);
            return true;
          },
          // Virtual storage entries cannot truthfully become non-configurable.
          preventExtensions() {
            return false;
          }
        });
      }
      function install(root, namespace) {
        if (typeof namespace !== 'string' || !namespace || !namespace.endsWith(':')) {
          throw new TypeError('A fixed snapshot storage namespace ending in : is required');
        }
        if (root.__PLAYABLE_HISTORY_STORAGE__ !== undefined) {
          if (root.__PLAYABLE_HISTORY_STORAGE__ === namespace) return;
          throw new Error('This window already uses another snapshot storage namespace');
        }
        const adapters = ['localStorage', 'sessionStorage'].map(name => {
          let owner = root;
          while (owner && !Object.prototype.hasOwnProperty.call(owner, name)) owner = Object.getPrototypeOf(owner);
          const descriptor = owner && Object.getOwnPropertyDescriptor(owner, name);
          if (!descriptor || owner === root && descriptor.configurable === false) {
            throw new Error('Cannot isolate ' + name);
          }
          let previous, wrapped;
          const read = descriptor.get ? () => descriptor.get.call(root) : () => descriptor.value;
          return {
            name,
            descriptor: {
              configurable: true,
              enumerable: descriptor.enumerable,
              get() {
                // Read on every access so native SecurityError is never hidden.
                const storage = read();
                if (storage !== previous) {
                  wrapped = createNamespacedStorage(storage, namespace);
                  previous = storage;
                }
                return wrapped;
              }
            }
          };
        });
        for (const adapter of adapters) Object.defineProperty(root, adapter.name, adapter.descriptor);
        Object.defineProperty(root, '__PLAYABLE_HISTORY_STORAGE__', {
          value: namespace
        });
      }
      if ('undefined' === 'object' && unusedExports.value) unusedExports.value = {
        createNamespacedStorage,
        install
      };
      if (typeof window !== 'undefined' && window.document) {
        install(window, "playable-history:08b:v4-r28-print-light-local:");
      }
    })();
  })();

  // current-user.js
  (function install_current_user_js() {
    /* current_user contract: social_ugc_service c4092400, capabilities/h5_skills/code/current_user/SKILL.md.
     * Callback-only tt API; no account data is persisted, logged or uploaded. */
    (function (win) {
      'use strict';

      const DEFAULT_AVATAR = new URL('./assets/img_user_avatar_default_3x.png', document.baseURI).href;
      const abortError = () => new DOMException('Session ended', 'AbortError');
      function nickname(value, fallback) {
        return (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu, '').trim() : '') || fallback;
      }
      function safeUrl(value) {
        if (typeof value !== 'string' || value.length > 2000000 || !value.trim()) return '';
        if (/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(value)) return value;
        try {
          const u = new URL(value, document.baseURI);
          if (!u.username && !u.password && (u.protocol === 'https:' || u.protocol === 'http:' && u.origin === location.origin)) return u.href;
        } catch (_) {}
        return '';
      }
      function delay(ms, signal) {
        return new Promise((resolve, reject) => {
          if (signal?.aborted) return reject(abortError());
          const cancel = () => {
            clearTimeout(timer);
            reject(abortError());
          };
          const timer = setTimeout(() => {
            signal?.removeEventListener('abort', cancel);
            resolve();
          }, ms);
          signal?.addEventListener('abort', cancel, {
            once: true
          });
        });
      }
      // The package's extra iframe is same-origin. Never bridge across an unknown origin.
      function sdk() {
        let frame = win;
        for (let depth = 0; depth < 8; depth++) {
          try {
            if (frame.location.origin !== win.location.origin) return null;
            if (frame.tt && typeof frame.tt.getUserInfo === 'function') return frame.tt;
            if (frame.parent === frame) return null;
            frame = frame.parent;
          } catch (_) {
            return null;
          }
        }
        return null;
      }
      function request(signal) {
        return new Promise((resolve, reject) => {
          if (signal.aborted) return reject(abortError());
          let settled = false;
          const finish = value => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal.removeEventListener('abort', cancel);
            resolve(value);
          };
          const cancel = () => {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              reject(abortError());
            }
          };
          const timer = setTimeout(() => finish({
            ok: false
          }), 6000);
          signal.addEventListener('abort', cancel, {
            once: true
          });
          const api = sdk();
          if (!api) {
            finish({
              ok: false
            });
            return;
          }
          try {
            api.getUserInfo({
              success(data) {
                finish({
                  ok: true,
                  user: data && typeof data.user === 'object' && data.user || {}
                });
              },
              fail() {
                finish({
                  ok: false
                });
              },
              complete() {/* Completion is not a success signal. */}
            });
          } catch (_) {
            finish({
              ok: false
            });
          }
        });
      }
      function imageOnce(src, signal) {
        return new Promise((resolve, reject) => {
          if (signal?.aborted) return reject(abortError());
          const img = new Image();
          let settled = false;
          const finish = (value, error) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            img.onload = img.onerror = null;
            signal?.removeEventListener('abort', cancel);
            if (error) {
              img.removeAttribute('src');
              reject(error);
            } else resolve(value);
          };
          const cancel = () => finish(null, abortError());
          const timer = setTimeout(() => finish(null, Error('Avatar timeout')), 6000);
          signal?.addEventListener('abort', cancel, {
            once: true
          });
          img.crossOrigin = 'anonymous';
          img.referrerPolicy = 'no-referrer';
          img.onload = () => {
            try {
              if (!img.naturalWidth || !img.naturalHeight) throw Error('Empty avatar');
              const canvas = document.createElement('canvas');
              canvas.width = canvas.height = 256;
              const context = canvas.getContext('2d'),
                side = Math.min(img.naturalWidth, img.naturalHeight);
              context.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 256, 256);
              // Verify canvas exportability before putting the avatar into a saved card.
              finish({
                avatarUrl: src === DEFAULT_AVATAR ? DEFAULT_AVATAR : canvas.toDataURL('image/png'),
                image: img
              });
            } catch (error) {
              finish(null, error);
            }
          };
          img.onerror = () => finish(null, Error('Avatar failed'));
          img.src = src;
        });
      }
      async function avatar(value, signal) {
        const source = safeUrl(value) || DEFAULT_AVATAR;
        for (let attempt = 0; attempt < 4; attempt++) {
          try {
            return await imageOnce(source, signal);
          } catch (error) {
            if (error.name === 'AbortError') throw error;
            if (attempt < 3) await delay(300 * (attempt + 1), signal);
          }
        }
        console.warn('[current_user] avatar unavailable; using bundled default');
        if (source !== DEFAULT_AVATAR) {
          try {
            return await imageOnce(DEFAULT_AVATAR, signal);
          } catch (error) {
            if (error.name === 'AbortError') throw error;
          }
        }
        return {
          avatarUrl: DEFAULT_AVATAR,
          image: null
        };
      }
      async function resolveProfile(value, fallback, signal) {
        const input = value && typeof value === 'object' ? value : {};
        const name = nickname(input.nickname, fallback);
        return {
          nickname: name,
          ...(await avatar(input.avatarUrl, signal))
        };
      }
      function connect(onChange, {
        defaultName = 'Me'
      } = {}) {
        let controller = null,
          pending = Promise.resolve(),
          disposed = false,
          active = true;
        let hostActive = true,
          pageActive = true;
        const params = new URLSearchParams(location.search),
          session = params.get('psession');
        try {
          if (win.parent !== win && params.get('phost') === '1' && /^[a-f0-9]{32}$/.test(session || '') && new URL(document.referrer).origin === location.origin) hostActive = false;
        } catch (_) {}
        const placeholder = () => ({
          nickname: defaultName,
          avatarUrl: DEFAULT_AVATAR,
          image: null
        });
        function clear() {
          controller?.abort();
          controller = null;
          pending = Promise.resolve();
          onChange(placeholder());
        }
        function refresh() {
          if (disposed || !active) return pending;
          clear();
          const current = controller = new AbortController(),
            signal = current.signal;
          pending = (async () => {
            for (let attempt = 0; attempt < 4; attempt++) {
              const response = await request(signal);
              if (response.ok) {
                const user = response.user;
                // Deliberately do not copy uid/secUid, or keep the signed URL after rasterization.
                const profile = await resolveProfile({
                  nickname: user.nickname,
                  avatarUrl: user.avatar
                }, defaultName, signal);
                if (!signal.aborted) onChange(profile);
                return;
              }
              if (attempt < 3) {
                console.warn('[current_user] getUserInfo unavailable; retry', attempt + 1);
                await delay(300 * (attempt + 1), signal);
              }
            }
            console.warn('[current_user] getUserInfo unavailable after retries; using defaults');
            const profile = await resolveProfile(null, defaultName, signal);
            if (!signal.aborted) onChange(profile);
          })().catch(error => {
            if (error.name !== 'AbortError') console.warn('[current_user] profile unavailable');
          });
          return pending;
        }
        function update() {
          const next = hostActive && pageActive && !document.hidden;
          if (next === active) return;
          active = next;
          if (active) refresh();else clear();
        }
        const hide = () => {
          pageActive = false;
          update();
        };
        const show = () => {
          pageActive = true;
          update();
        };
        const message = event => {
          const data = event.data;
          if (params.get('phost') !== '1' || !/^[a-f0-9]{32}$/.test(session || '') || event.source !== win.parent || event.origin !== location.origin || event.origin === 'null' || data?.channel !== 'playable-host' || data.version !== 1 || data.session !== session) return;
          if (data.type === 'activity' && typeof data.active === 'boolean') {
            hostActive = data.active;
            update();
          }
        };
        document.addEventListener('visibilitychange', update);
        win.addEventListener('pagehide', hide);
        win.addEventListener('pageshow', show);
        win.addEventListener('message', message);
        active = hostActive && !document.hidden;
        if (active) refresh();else onChange(placeholder());
        return Object.freeze({
          refresh,
          async ready() {
            let current;
            do {
              current = pending;
              await current;
            } while (current !== pending);
          },
          dispose() {
            disposed = true;
            controller?.abort();
            controller = null;
            document.removeEventListener('visibilitychange', update);
            win.removeEventListener('pagehide', hide);
            win.removeEventListener('pageshow', show);
            win.removeEventListener('message', message);
          }
        });
      }
      win.PlayableCurrentUser = Object.freeze({
        connect,
        resolveProfile,
        avatar,
        DEFAULT_AVATAR
      });
    })(window);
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

  // gameModules
  await async function startGame() {
    var __defProp = Object.defineProperty;
    var __getOwnPropNames = Object.getOwnPropertyNames;
    var __esm = (fn, res) => function __init() {
      return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
    };
    var __export = (target, all) => {
      for (var name in all) __defProp(target, name, {
        get: all[name],
        enumerable: true
      });
    };

    // export.js
    var export_exports = {};
    __export(export_exports, {
      createResultBlob: () => createResultBlob,
      printScreen: () => printScreen
    });
    function printSetting(name, fallback) {
      return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
    }
    function graphemes(text) {
      return graphemeSegmenter ? Array.from(graphemeSegmenter.segment(text), item => item.segment) : Array.from(text);
    }
    function plainText(value, fallback = "") {
      return String(value ?? "").replace(/[\u0000-\u001f\u007f]/gu, " ").replace(/\s+/gu, " ").trim() || fallback;
    }
    function font(size, weight = 400) {
      return `400 ${size}px ${BODY}`;
    }
    function displayFont(size, weight = 600) {
      return font(size, weight);
    }
    function titleFont(size) {
      return font(size);
    }
    function wrapText(ctx, text, maxWidth) {
      const characters = graphemes(text);
      const lines = [];
      let start = 0;
      while (start < characters.length) {
        let end = start;
        let space = -1;
        let line = "";
        while (end < characters.length) {
          const candidate = line + characters[end];
          if (ctx.measureText(candidate).width > maxWidth && end > start) break;
          line = candidate;
          if (/\s/u.test(characters[end])) space = end;
          end += 1;
        }
        if (end < characters.length && space > start) end = space;
        lines.push(characters.slice(start, end).join("").trim());
        start = end;
        while (start < characters.length && /\s/u.test(characters[start])) start += 1;
      }
      return lines.length ? lines : [""];
    }
    async function loadImage(source, timeoutMs = 5e3) {
      const image2 = new Image();
      image2.decoding = "async";
      await new Promise((resolve, reject) => {
        let settled = false;
        let timeout2;
        const finish = error => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout2);
          image2.onload = null;
          image2.onerror = null;
          if (error) {
            image2.removeAttribute("src");
            reject(error);
          } else resolve();
        };
        image2.onload = () => finish();
        image2.onerror = () => finish(new Error("The result card image could not be loaded."));
        timeout2 = setTimeout(() => finish(new Error("The result card image took too long to load.")), timeoutMs);
        image2.src = source;
      });
      if (!image2.naturalWidth || !image2.naturalHeight) throw new Error("The result card image is empty.");
      return image2;
    }
    async function localAvatar(source) {
      if (typeof source !== "string" || !/^data:image\/png;base64,/i.test(source)) return null;
      try {
        return await loadImage(source, 2500);
      } catch {
        return null;
      }
    }
    function drawAvatar(ctx, image2, x, y, radius) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = ACCENT;
      ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
      if (image2) {
        const crop = Math.min(image2.naturalWidth, image2.naturalHeight);
        ctx.drawImage(image2, (image2.naturalWidth - crop) / 2, (image2.naturalHeight - crop) / 2, crop, crop, x - radius, y - radius, radius * 2, radius * 2);
      } else {
        ctx.translate(x - 12, y - 12);
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1.5;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        ctx.arc(12, 8, 3.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(5, 21);
        ctx.lineTo(5, 19);
        ctx.arc(12, 19, 7, Math.PI, 0);
        ctx.lineTo(19, 21);
        ctx.stroke();
      }
      ctx.restore();
    }
    function printScreen(ctx, width, height, tile, unit = 1) {
      ctx.save();
      const t = ctx.getTransform();
      const density = Math.max(1, Math.ceil(Math.max(Math.hypot(t.a, t.b), Math.hypot(t.c, t.d)) * unit));
      let rasters = printRasters.get(tile);
      if (!rasters) {
        rasters = /* @__PURE__ */new Map();
        printRasters.set(tile, rasters);
      }
      let raster = rasters.get(density);
      if (!raster) {
        raster = document.createElement("canvas");
        raster.width = tile.naturalWidth * density;
        raster.height = tile.naturalHeight * density;
        raster.getContext("2d").drawImage(tile, 0, 0, raster.width, raster.height);
        rasters.set(density, raster);
      }
      const pattern = ctx.createPattern(raster, "repeat");
      pattern.setTransform(new DOMMatrix().scale(unit / density));
      ctx.globalCompositeOperation = "multiply";
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }
    function printedImage(ctx, image2, tile, x, y, w, h) {
      const layer = document.createElement("canvas");
      layer.width = Math.ceil(w * SCALE);
      layer.height = Math.ceil(h * SCALE);
      const ink = layer.getContext("2d");
      ink.drawImage(image2, 0, 0, layer.width, layer.height);
      printScreen(ink, layer.width, layer.height, tile, SCALE);
      ink.globalCompositeOperation = "destination-in";
      ink.drawImage(image2, 0, 0, layer.width, layer.height);
      ctx.drawImage(layer, x, y, w, h);
    }
    function paperSlip(ctx, paper, tile, x, y, w, h, color = "#fffdf8", angle = 0, border = false) {
      const strip = document.createElement("canvas");
      strip.width = Math.ceil(w * SCALE);
      strip.height = Math.ceil(h * SCALE);
      const ink = strip.getContext("2d");
      ink.drawImage(paper, 0, paper.naturalHeight * 0.14, paper.naturalWidth, paper.naturalHeight * 0.73, 0, 0, strip.width, strip.height);
      ink.globalCompositeOperation = "multiply";
      ink.fillStyle = color;
      ink.fillRect(0, 0, strip.width, strip.height);
      printScreen(ink, strip.width, strip.height, tile, SCALE);
      ink.globalCompositeOperation = "destination-in";
      ink.drawImage(paper, 0, paper.naturalHeight * 0.14, paper.naturalWidth, paper.naturalHeight * 0.73, 0, 0, strip.width, strip.height);
      ctx.save();
      ctx.translate(x + w / 2, y + h / 2);
      ctx.rotate(angle);
      ctx.filter = `brightness(${printSetting("--print-paper-brightness", "1.025")})`;
      ctx.shadowColor = "#382b4535";
      ctx.shadowBlur = 2;
      ctx.shadowOffsetX = 1;
      ctx.shadowOffsetY = 2;
      ctx.drawImage(strip, -w / 2, -h / 2, w, h);
      ctx.restore();
    }
    async function createResultBlob({
      nickname,
      avatar,
      frequency,
      stillAudible,
      age,
      kind: kind2,
      title = "How old are my ears"
    } = {}) {
      const rawName = typeof nickname === "string" ? nickname.replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu, "").trim() : "";
      const name = rawName || "Player";
      const rawHeading = plainText(title, "How old are my ears");
      const heading = /[?？]$/.test(rawHeading) ? rawHeading : `${rawHeading}?`;
      const fontReady = document.fonts ? document.fonts.ready.then(() => Promise.allSettled([document.fonts.load(titleFont(24), heading), document.fonts.load(font(16, 600), name), document.fonts.load(displayFont(92, 700)), document.fonts.load(font(22))])) : Promise.resolve();
      const [photo,, paper, headline, tile] = await Promise.all([localAvatar(avatar), fontReady, loadImage(new URL("./assets/fax-paper-strip.webp", document.baseURI).href), heading === "How old is my ear?" ? loadImage(new URL("./assets/title-print-collage.webp", document.baseURI).href) : Promise.resolve(null), loadImage(new URL("./assets/print-screen.svg", document.baseURI).href)]);
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Your browser could not create the result image.");
      ctx.font = titleFont(24);
      ctx.letterSpacing = "-1.05px";
      ctx.wordSpacing = "-2px";
      const titleLines = wrapText(ctx, heading, 330);
      ctx.letterSpacing = "0px";
      ctx.wordSpacing = "0px";
      ctx.font = font(16, 600);
      const nameLines = wrapText(ctx, name, 276);
      const nameWidth = Math.max(...nameLines.map(line => ctx.measureText(line).width));
      const profileY = (headline ? 132 : 90) + (titleLines.length - 1) * 30;
      const profileHeight = Math.max(42, nameLines.length * 22);
      const labelY = profileY + profileHeight + 67;
      const scoreY = labelY + 112;
      const frequencyY = scoreY + 42;
      const footerY = frequencyY + 70;
      const canvasHeight = Math.max(HEIGHT, footerY + 52);
      canvas.width = WIDTH * SCALE;
      canvas.height = Math.ceil(canvasHeight * SCALE);
      ctx.scale(SCALE, SCALE);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = printSetting("--paper", PAPER);
      ctx.fillRect(0, 0, WIDTH, canvasHeight);
      printScreen(ctx, WIDTH, canvasHeight, tile);
      if (headline) printedImage(ctx, headline, tile, 62, 20, 266, 100);else paperSlip(ctx, paper, tile, 48, 28, 294, titleLines.length * 30 + 10, "#fbf5d7", -0.035);
      paperSlip(ctx, paper, tile, 40, labelY - 31, 310, frequencyY - labelY + 55, "#fffdf8", -0.024);
      ctx.save();
      ctx.strokeStyle = "#51475765";
      ctx.lineWidth = 0.7;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(63, frequencyY - 25);
      ctx.lineTo(327, frequencyY - 25);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = INK;
      ctx.textAlign = "center";
      ctx.font = titleFont(24);
      ctx.letterSpacing = "-1.05px";
      ctx.wordSpacing = "-2px";
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.42;
      ctx.globalAlpha = headline ? 0 : 1;
      titleLines.forEach((line, index) => ctx.strokeText(line, WIDTH / 2, 54 + index * 30));
      titleLines.forEach((line, index) => ctx.fillText(line, WIDTH / 2, 54 + index * 30));
      ctx.globalAlpha = 1;
      ctx.letterSpacing = "0px";
      ctx.wordSpacing = "0px";
      const profileX = (WIDTH - 54 - nameWidth) / 2;
      drawAvatar(ctx, photo, profileX + 21, profileY + profileHeight / 2, 21);
      ctx.fillStyle = INK;
      ctx.textAlign = "left";
      ctx.font = font(16, 600);
      const nameY = profileY + (profileHeight - nameLines.length * 22) / 2 + 16;
      nameLines.forEach((line, index) => ctx.fillText(line, profileX + 54, nameY + index * 22));
      ctx.textAlign = "center";
      ctx.fillStyle = MUTED;
      ctx.font = font(14, 500);
      ctx.fillText("Sound-Age Score", WIDTH / 2, labelY);
      const ageText = plainText(age, "—");
      ctx.font = displayFont(92, 700);
      const ageWidth = ctx.measureText(ageText).width;
      ctx.font = font(22);
      const yearsWidth = ctx.measureText("years").width;
      const scoreX = (WIDTH - ageWidth - 10 - yearsWidth) / 2;
      ctx.textAlign = "left";
      ctx.fillStyle = INK;
      ctx.font = displayFont(92, 700);
      ctx.fillText(ageText, scoreX, scoreY);
      ctx.fillStyle = MUTED;
      ctx.font = font(22);
      ctx.fillText("years", scoreX + ageWidth + 10, scoreY);
      const numericFrequency = Number(frequency);
      const recordedFrequency = Number.isFinite(numericFrequency) && numericFrequency > 0 ? new Intl.NumberFormat("en-US", {
        maximumFractionDigits: 0
      }).format(numericFrequency) : "—";
      ctx.textAlign = "center";
      ctx.font = font(15);
      ctx.fillText(`${stillAudible ? "At least" : "Your cutoff"} · ${recordedFrequency} Hz`, WIDTH / 2, frequencyY);
      ctx.fillStyle = MUTED;
      ctx.textAlign = "center";
      ctx.font = font(11);
      ctx.fillText("For fun only.", WIDTH / 2, footerY);
      return new Promise((resolve, reject) => {
        canvas.toBlob(blob => {
          if (blob) resolve(blob);else reject(new Error("Your browser could not save the result image."));
        }, "image/png");
      });
    }
    var WIDTH, HEIGHT, SCALE, PAPER, INK, MUTED, ACCENT, BODY, graphemeSegmenter, printRasters;
    var init_export = __esm({
      "sound-card-export.js"() {
        WIDTH = 390;
        HEIGHT = 550;
        SCALE = 2;
        PAPER = "#C1B0EB";
        INK = "#202020";
        MUTED = "#3F354E";
        ACCENT = "#F6BED1";
        BODY = 'Fax, "Courier New", "PingFang SC", "Microsoft YaHei", "Apple Color Emoji", "Segoe UI Emoji", monospace';
        graphemeSegmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(void 0, {
          granularity: "grapheme"
        }) : null;
        printRasters = /* @__PURE__ */new WeakMap();
      }
    });

    // title-art.js
    var canonicalTitle = "How old is my ear?";
    var image = new Image();
    image.src = new URL("./assets/title-print-collage.webp", document.baseURI).href;
    var titleReady = image.decode().then(() => {
      const update = () => {
        for (const heading of document.querySelectorAll(".home h1, .feed-demo h1")) {
          heading.classList.toggle("printed-title", heading.textContent === canonicalTitle);
        }
      };
      update();
      new MutationObserver(update).observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true
      });
      return true;
    }).catch(() => false);

    // wave-frames.js
    var printTileURL = new URL("./assets/print-screen.svg", document.baseURI).href;
    var lifted = [[6, 48], [19, 29], [32, 33], [43, 63], [56, 67], [68, 30], [80, 32], [93, 61], [105, 55], [110, 48]];
    var folded = [[6, 48], [19, 58], [31, 66], [43, 32], [55, 28], [68, 61], [80, 64], [93, 33], [105, 39], [110, 48]];
    var curve = (points, t) => {
      const u = t * (points.length - 1),
        i = Math.min(points.length - 2, Math.floor(u)),
        s = u - i;
      const a = points[Math.max(0, i - 1)],
        b = points[i],
        c = points[i + 1],
        d = points[Math.min(points.length - 1, i + 2)];
      return [0, 1].map(k => 0.5 * (2 * b[k] + (-a[k] + c[k]) * s + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * s * s + (-a[k] + 3 * b[k] - 3 * c[k] + d[k]) * s * s * s));
    };
    var frames = [null, lifted, folded].map((points, frame) => {
      const top = [],
        bottom = [];
      for (let i = 0; i <= 80; i++) {
        const t = i / 80;
        const [x, y] = points ? curve(points, t) : [6 + 104 * t, 48 + 25 * Math.sin(Math.PI * t) ** 0.8 * Math.sin(t * 3.8 * Math.PI)];
        const half = 4.5 * Math.sin(Math.PI * t) ** 0.55;
        top.push([x, y - half]);
        bottom.push([x, y + half]);
      }
      const d = "M" + top.concat(bottom.reverse()).map(([x, y]) => x.toFixed(2) + "," + y.toFixed(2)).join(" L") + " Z";
      return `<g class="wave-frame" data-frame="${frame}"><path id="r7-wave-pose-${frame}" d="${d}"/><use href="#r7-wave-pose-${frame}" fill="url(#r7-wave-dots)" style="mix-blend-mode:multiply"/></g>`;
    }).join("");
    var waveMarkup = '<svg class="collage-wave" viewBox="0 0 116 96" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg">\n<defs>\n <linearGradient id="r7-wave-ink" x1="0" y1="0" x2="1" y2=".3"><stop stop-color="#f4a5c7"/><stop offset=".5" stop-color="#ce99d6"/><stop offset="1" stop-color="#f3a0bf"/></linearGradient>\n <pattern id="r7-wave-dots" width="6" height="6" patternUnits="userSpaceOnUse">\n  <image href="' + printTileURL + '" width="6" height="6"/>\n </pattern>\n</defs>\n<g fill="url(#r7-wave-ink)">' + frames + "</g></svg>";

    // collage-motion.js
    var backplateURL = new URL("./assets/ear-backplate.webp", document.baseURI).href;
    var sequence = 0;
    var decorate = () => {
      for (const mark of document.querySelectorAll(".hearing-mark:not([data-collage-decorated])")) {
        const backplate = document.createElement("div");
        backplate.className = "collage-backplate";
        backplate.setAttribute("aria-hidden", "true");
        const art2 = document.createElement("img");
        art2.crossOrigin = "anonymous";
        art2.src = backplateURL;
        art2.alt = "";
        art2.draggable = false;
        backplate.append(art2);
        const template = document.createElement("template");
        playableReplaceMarkup(template.content, waveMarkup.replaceAll("r7-wave-", `r7-wave-${sequence++}-`));
        mark.prepend(backplate);
        mark.append(template.content);
        mark.dataset.collageFrame = "0";
        mark.classList.add("motion-collage");
        mark.dataset.collageDecorated = "true";
      }
    };
    new MutationObserver(decorate).observe(document.body, {
      childList: true,
      subtree: true
    });
    decorate();

    // standby-motion.js
    var STANDBY_TRACKS = Object.freeze({
      ear: [[0, 700], [1, 700]],
      plate: [[0, 420], [1, 420]],
      wave: [[0, 180], [1, 180], [2, 180], [1, 180]]
    });
    var LISTENING_TRACKS = Object.freeze({
      ear: [[0, 1200], [1, 1200]],
      wave: STANDBY_TRACKS.wave
    });
    function createStandbyClock({
      onPose,
      patterns = STANDBY_TRACKS,
      now = () => performance.now(),
      schedule = (fn, ms) => setTimeout(fn, ms),
      cancel = id => clearTimeout(id)
    }) {
      const tracks = Object.entries(patterns).map(([name, steps]) => ({
        name,
        steps,
        cycle: steps.reduce((n, s) => n + s[1], 0),
        slot: 0,
        remaining: steps[0][1],
        deadline: 0
      }));
      let timer2 = null,
        running = false,
        generation = 0;
      const pose = () => Object.fromEntries(tracks.map(t => [t.name, t.steps[t.slot][0]]));
      const arm = () => {
        const token = generation;
        timer2 = schedule(() => {
          if (!running || generation !== token) return;
          timer2 = null;
          const time = now();
          let changed = false;
          for (const t of tracks) if (time >= t.deadline) {
            const before = t.steps[t.slot][0];
            t.deadline += Math.floor((time - t.deadline) / t.cycle) * t.cycle;
            do {
              t.slot = (t.slot + 1) % t.steps.length;
              t.deadline += t.steps[t.slot][1];
            } while (time >= t.deadline);
            changed ||= before !== t.steps[t.slot][0];
          }
          if (changed) onPose(pose());
          arm();
        }, Math.max(0, Math.min(...tracks.map(t => t.deadline)) - now()));
      };
      const pause = () => {
        if (!running) return;
        const time = now();
        for (const t of tracks) t.remaining = Math.max(0, t.deadline - time);
        running = false;
        generation++;
        if (timer2 !== null) cancel(timer2);
        timer2 = null;
      };
      return {
        resume() {
          if (running) return;
          const time = now();
          for (const t of tracks) t.deadline = time + t.remaining;
          running = true;
          generation++;
          arm();
        },
        pause,
        snapshot() {
          const time = now();
          return tracks.map(t => ({
            name: t.name,
            slot: t.slot,
            remaining: running ? Math.max(0, t.deadline - time) : t.remaining
          }));
        },
        restore(saved) {
          pause();
          for (const t of tracks) {
            const s = saved?.find(s2 => s2.name === t.name);
            t.slot = s?.slot ?? 0;
            t.remaining = s?.remaining ?? t.steps[0][1];
          }
          onPose(pose());
        }
      };
    }
    var reduced = matchMedia("(prefers-reduced-motion: reduce)");
    var savedListening = /* @__PURE__ */new WeakMap();
    var active = null;
    var kind = null;
    var pageHidden = false;
    var paint = (scene, pose) => {
      if (!active || kind !== scene) return;
      if (scene === "listening") pose = {
        ...pose,
        plate: 0
      };
      for (const [name, value] of Object.entries(pose)) {
        const key = "standby" + name[0].toUpperCase() + name.slice(1);
        if (active.dataset[key] !== String(value)) active.dataset[key] = String(value);
      }
    };
    var clocks = {
      idle: createStandbyClock({
        onPose: pose => paint("idle", pose)
      }),
      listening: createStandbyClock({
        patterns: LISTENING_TRACKS,
        onPose: pose => paint("listening", pose)
      })
    };
    function sync() {
      const app2 = document.getElementById("app");
      const next = app2?.classList.contains("host-feed") ? document.querySelector(".feed-demo .motion-collage") : app2?.querySelector(".home .motion-collage,.playing .motion-collage");
      if (next !== active) {
        if (kind) {
          clocks[kind].pause();
          if (kind === "listening" && active) savedListening.set(active, clocks[kind].snapshot());
        }
        active = next || null;
        kind = active ? active.closest(".playing") ? "listening" : "idle" : null;
        if (kind) clocks[kind].restore(kind === "idle" ? clocks.idle.snapshot() : savedListening.get(active));
      }
      if (!kind) return;
      if (document.hidden || pageHidden || reduced.matches || active.closest(".playing.paused")) clocks[kind].pause();else clocks[kind].resume();
    }
    new MutationObserver(sync).observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class"]
    });
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("pagehide", () => {
      pageHidden = true;
      sync();
    });
    window.addEventListener("pageshow", () => {
      pageHidden = false;
      sync();
    });
    reduced.addEventListener("change", sync);
    sync();

    // first-scene.js
    var art = [["ear-collage.webp"], ["ear-backplate.webp", "anonymous"], ["fax-paper-strip.webp"], ["paper-grain.svg"], ["print-screen.svg"]];
    var decoded = art.map(([file, crossOrigin]) => {
      const image2 = new Image();
      if (crossOrigin) image2.crossOrigin = crossOrigin;
      image2.src = new URL("./assets/" + file, document.baseURI).href;
      return image2.decode();
    });
    var timer;
    var timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("First scene timed out")), 12e3);
    });
    var loading = Promise.all([...decoded, document.fonts.load("400 19px Fax"), titleReady.then(ready => {
      if (!ready) throw new Error("Title unavailable");
    })]);
    var firstSceneReady = Promise.race([loading, timeout]).then(() => ({
      ok: true
    }), error => ({
      ok: false,
      error
    })).finally(() => clearTimeout(timer));
    async function renderedSceneReady() {
      await Promise.resolve();
      let deadline;
      try {
        await Promise.race([Promise.all([...document.querySelectorAll(".collage-backplate img")].map(image2 => image2.decode())), new Promise((_, reject) => {
          deadline = setTimeout(() => reject(new Error("Rendered scene timed out")), 12e3);
        })]);
        return true;
      } catch {
        showFirstSceneError();
        return false;
      } finally {
        clearTimeout(deadline);
      }
    }
    function showFirstSceneError() {
      const italian = document.documentElement.lang === "it";
      const panel = document.createElement("div");
      panel.setAttribute("role", "alert");
      panel.style.cssText = "position:fixed;inset:0;display:grid;place-content:center;gap:18px;padding:30px;text-align:center;z-index:10";
      const message = document.createElement("p");
      message.textContent = italian ? "Couldn’t load the scene." : "Could not load the scene.";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "primary";
      retry.textContent = italian ? "Try again" : "Retry";
      retry.addEventListener("click", () => location.reload());
      panel.append(message, retry);
      surface.append(panel);
      document.documentElement.dataset.visualState = "error";
    }

    // audio.js
    var LEVEL = 10 ** (-24 / 20);
    var FADE_IN = 0.15;
    var FADE_OUT = 0.1;
    var SweepAudio = class {
      constructor({
        startFrequency = 500,
        endFrequency = 2e4,
        duration = 30,
        onUpdate,
        onState,
        onError
      } = {}) {
        if (![startFrequency, endFrequency, duration].every(Number.isFinite) || startFrequency <= 0 || endFrequency < startFrequency || duration <= 0) {
          throw new TypeError("Invalid sweep frequency or duration.");
        }
        this.startFrequency = startFrequency;
        this.endFrequency = endFrequency;
        this.duration = duration;
        this.onUpdate = onUpdate;
        this.onState = onState;
        this.onError = onError;
        this._state = "idle";
        this._limit = endFrequency;
        this._elapsed = 0;
        this._startedAt = 0;
        this._context = null;
        this._voice = null;
        this._retiring = /* @__PURE__ */new Set();
        this._frame = null;
        this._operation = 0;
        this._pending = null;
        this._startingFrom = "idle";
        this._destroyed = false;
        this._document = globalThis.document;
        this._window = globalThis.window;
        this._onVisibility = () => {
          if (this._document?.hidden) this.pause();
        };
        this._onPageHide = () => {
          this.pause();
          this._stopVoice(0);
          for (const voice of this._retiring) this._disposeVoice(voice);
        };
        this._onContextState = () => {
          if (this._state === "playing" && this._context?.state !== "running") {
            this.pause();
          }
        };
        this._document?.addEventListener("visibilitychange", this._onVisibility);
        this._window?.addEventListener("pagehide", this._onPageHide);
      }
      get state() {
        return this._state;
      }
      get atLimit() {
        return this._elapsedNow() >= this.duration;
      }
      get frequency() {
        return Math.round(this._frequencyAt(this._elapsedNow()));
      }
      get maxFrequency() {
        return Math.round(this._limit);
      }
      async start() {
        if (this._destroyed) return false;
        if (this._state === "starting") return this._pending;
        if (this._state === "playing") return true;
        if (this._state === "paused") return this.resume();
        if (this._state !== "idle" || this._document?.hidden) return false;
        return this._begin("idle");
      }
      pause() {
        if (this._state === "starting") {
          this._operation += 1;
          this._pending = null;
          this._setState(this._startingFrom);
          return;
        }
        if (this._state !== "playing") return;
        this._elapsed = this._elapsedNow();
        this._cancelFrame();
        this._holdFrequency();
        if (this._voice) this._fade(this._voice, 0, FADE_OUT);
        this._setState("paused");
        this._emitUpdate();
      }
      async resume() {
        if (this._destroyed) return false;
        if (this._state === "starting") return this._pending;
        if (this._state === "playing") return true;
        if (this._state !== "paused" || this._document?.hidden) return false;
        return this._begin("paused");
      }
      finish(stillAudible = false) {
        if (this._state !== "playing") return null;
        this._elapsed = this._elapsedNow();
        const atLimit = this._elapsed >= this.duration;
        const result2 = {
          frequency: Math.round(this._frequencyAt(this._elapsed)),
          stillAudible: atLimit && stillAudible === true,
          atLimit
        };
        this._operation += 1;
        this._cancelFrame();
        this._holdFrequency();
        this._stopVoice(FADE_OUT);
        this._setState("result");
        this._emitUpdate();
        return result2;
      }
      reset() {
        this._operation += 1;
        this._pending = null;
        this._cancelFrame();
        this._stopVoice(FADE_OUT);
        this._elapsed = 0;
        this._startedAt = 0;
        this._setState("idle");
        this._emitUpdate();
      }
      destroy() {
        if (this._destroyed) return;
        this._destroyed = true;
        this.reset();
        this._document?.removeEventListener("visibilitychange", this._onVisibility);
        this._window?.removeEventListener("pagehide", this._onPageHide);
        for (const voice of this._retiring) this._disposeVoice(voice);
        if (this._context) {
          this._context.removeEventListener("statechange", this._onContextState);
          try {
            this._context.close().catch(() => {});
          } catch {}
          this._context = null;
        }
      }
      _begin(from) {
        const operation = ++this._operation;
        this._startingFrom = from;
        this._setState("starting");
        const pending = this._activate(operation, from);
        this._pending = pending;
        return pending;
      }
      async _activate(operation, from) {
        try {
          if (!this._context || this._context.state === "closed") {
            this._stopVoice(0);
            this._context?.removeEventListener("statechange", this._onContextState);
            const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
            if (!AudioContextClass) throw new Error("This browser does not support audio playback.");
            this._context = new AudioContextClass();
            this._context.addEventListener("statechange", this._onContextState);
          }
          const context = this._context;
          if (context.state !== "running") await context.resume();
          if (operation !== this._operation || this._destroyed) return false;
          if (this._document?.hidden) {
            this._setState(from);
            return false;
          }
          if (context.state !== "running") throw new Error("Audio could not start. Please try again.");
          this._limit = Math.min(this.endFrequency, context.sampleRate * 0.48);
          if (this._limit < this.startFrequency) throw new Error("This device cannot play the frequency range.");
          const now = context.currentTime;
          if (!this._voice) this._voice = this._createVoice(context, now);
          const voice = this._voice;
          voice.oscillator.frequency.cancelScheduledValues(now);
          voice.oscillator.frequency.setValueAtTime(this._frequencyAt(this._elapsed), now);
          const remaining = Math.max(0, this.duration - this._elapsed);
          if (remaining > 0) voice.oscillator.frequency.linearRampToValueAtTime(this._limit, now + remaining);
          this._fade(voice, LEVEL, FADE_IN);
          this._startedAt = now;
          this._setState("playing");
          this._emitUpdate();
          this._tick();
          return true;
        } catch (error) {
          if (operation === this._operation && !this._destroyed) {
            this._stopVoice(0);
            this._setState(from);
            this._notify(this.onError, error instanceof Error ? error : new Error(String(error)));
          }
          return false;
        } finally {
          if (operation === this._operation) this._pending = null;
        }
      }
      _createVoice(context, now) {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const voice = {
          oscillator,
          gain,
          envelope: {
            from: 0,
            to: 0,
            time: now,
            duration: 0
          },
          stopped: false
        };
        try {
          oscillator.type = "sine";
          gain.gain.setValueAtTime(0, now);
          oscillator.connect(gain);
          gain.connect(context.destination);
          oscillator.onended = () => this._disposeVoice(voice);
          oscillator.start(now);
          return voice;
        } catch (error) {
          this._disposeVoice(voice);
          throw error;
        }
      }
      _elapsedNow() {
        const time = this._state === "playing" && this._context ? this._elapsed + Math.max(0, this._context.currentTime - this._startedAt) : this._elapsed;
        return Math.min(this.duration, time);
      }
      _frequencyAt(elapsed) {
        return this.startFrequency + (this._limit - this.startFrequency) * (elapsed / this.duration);
      }
      _holdFrequency() {
        if (!this._voice || !this._context) return;
        const now = this._context.currentTime;
        this._voice.oscillator.frequency.cancelScheduledValues(now);
        this._voice.oscillator.frequency.setValueAtTime(this._frequencyAt(this._elapsed), now);
      }
      _fade(voice, target, duration) {
        const now = this._context.currentTime;
        const envelope = voice.envelope;
        const progress = envelope.duration ? Math.min(1, Math.max(0, (now - envelope.time) / envelope.duration)) : 1;
        const current = envelope.from + (envelope.to - envelope.from) * progress;
        voice.gain.gain.cancelScheduledValues(now);
        voice.gain.gain.setValueAtTime(current, now);
        voice.gain.gain.linearRampToValueAtTime(target, now + duration);
        voice.envelope = {
          from: current,
          to: target,
          time: now,
          duration
        };
      }
      _stopVoice(fade) {
        const voice = this._voice;
        if (!voice) return;
        this._voice = null;
        if (fade > 0 && this._context?.state === "running") {
          this._fade(voice, 0, fade);
          this._retiring.add(voice);
          voice.oscillator.stop(this._context.currentTime + fade);
          voice.stopped = true;
        } else {
          this._disposeVoice(voice);
        }
      }
      _disposeVoice(voice) {
        if (!voice.stopped) {
          try {
            voice.oscillator.stop();
          } catch {}
          voice.stopped = true;
        }
        voice.oscillator.onended = null;
        voice.oscillator.disconnect();
        voice.gain.disconnect();
        this._retiring.delete(voice);
      }
      _tick() {
        this._cancelFrame();
        if (this._state !== "playing") return;
        const atLimit = this.atLimit;
        this._emitUpdate();
        if (!atLimit) this._frame = requestAnimationFrame(() => this._tick());
      }
      _cancelFrame() {
        if (this._frame !== null) cancelAnimationFrame(this._frame);
        this._frame = null;
      }
      _emitUpdate() {
        const elapsed = this._elapsedNow();
        this._notify(this.onUpdate, {
          frequency: Math.round(this._frequencyAt(elapsed)),
          progress: elapsed / this.duration,
          atLimit: elapsed >= this.duration
        });
      }
      _setState(state) {
        if (this._state === state) return;
        this._state = state;
        this._notify(this.onState, state);
      }
      _notify(callback, value) {
        if (typeof callback !== "function") return;
        try {
          callback(value);
        } catch (error) {
          console.error("SweepAudio callback failed:", error);
        }
      }
    };

    // profile.js
    var DEFAULT_NAME = "Player";
    function connectHostProfile(onChange) {
      const bridge = window.PlayableCurrentUser;
      let generation = 0,
        pending = Promise.resolve(),
        request = null;
      let identity = {
        nickname: DEFAULT_NAME,
        avatarUrl: bridge.DEFAULT_AVATAR
      };
      const getProfile = () => ({
        ...identity
      });
      function apply(value) {
        identity = {
          nickname: value.nickname,
          avatarUrl: value.avatarUrl
        };
        onChange({
          nickname: value.nickname,
          avatar: value.avatarUrl
        });
      }
      function setProfile(value) {
        const current = ++generation;
        request?.abort();
        request = new AbortController();
        pending = bridge.resolveProfile(value, DEFAULT_NAME, request.signal).then(p => {
          if (current === generation) apply(p);
        }).catch(() => {});
        return getProfile();
      }
      const native = bridge.connect(p => {
        generation++;
        request?.abort();
        apply(p);
      }, {
        defaultName: DEFAULT_NAME
      });
      window.PlayableProfile = Object.freeze({
        setProfile,
        getProfile,
        refresh: native.refresh
      });
      window.addEventListener("message", event => {
        if (window.parent === window || event.source !== window.parent || event.origin !== location.origin || event.origin === "null") return;
        if (event.data?.type === "playable:profile" && event.data.version === 1) setProfile(event.data.profile);
      });
      if (window.__PLAYABLE_PROFILE__) setProfile(window.__PLAYABLE_PROFILE__);
      if (window.parent !== window && location.origin !== "null") window.parent.postMessage({
        type: "playable:profile-ready",
        version: 1,
        gameId: "08b"
      }, location.origin);
      return Object.freeze({
        refresh: native.refresh,
        async ready() {
          await native.ready();
          let current;
          do {
            current = pending;
            await current;
          } while (current !== pending);
        }
      });
    }

    // main.js
    var app = document.querySelector("#app");
    var userIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/></svg>';
    var playIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 11 7-11 7Z"/></svg>';
    var backIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 6-6 6 6 6"/></svg>';
    var downloadIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/></svg>';
    var escapeHTML = text => String(text).replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[char]);
    var profile = {
      nickname: "",
      avatar: ""
    };
    var result = null;
    var exporting = false;
    var lastTransition = -Infinity;
    var toastTimer;
    var engine;
    var host;
    var defaults = {
      FREQ_START: 500,
      FREQ_END: 2e4,
      SWEEP_DURATION: 30,
      GAME_TITLE: "How old are my ears",
      RES_YOUNG: "High-frequency explorer",
      RES_MID: "Mid-frequency explorer",
      RES_OLD: "Low-frequency explorer"
    };
    var cfg = {
      ...defaults
    };
    var number = value => Math.round(value).toLocaleString("en-US");
    function toast(text) {
      const el = document.querySelector("#toast");
      el.textContent = text;
      el.classList.add("visible");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.classList.remove("visible"), 3200);
    }
    function avatarHTML(p) {
      return p.avatar ? `<img src="${escapeHTML(p.avatar)}" alt="">` : userIcon;
    }
    function dial() {
      return '<div class="hero" aria-hidden="true"><div class="hearing-mark motion-collage"><div class="ear-art"></div><svg class="sound-waves" viewBox="0 0 58 104" fill="none"><path class="wave-inner" d="M9 33q23 24 0 49"/><path class="wave-outer" d="M29 10q43 47 0 93"/></svg></div></div>';
    }
    function renderHome() {
      playableReplaceMarkup(app, `<section class="screen home"><h1>${escapeHTML(cfg.GAME_TITLE)}?</h1>${dial()}<div class="home-footer"><button class="primary" data-action="start">Start Listening ${playIcon}</button></div></section>`);
      window.scrollTo(0, 0);
    }
    function renderPlaying() {
      playableReplaceMarkup(app, `<section class="screen playing"><header class="screen-header"><button class="icon-button" data-action="back" aria-label="Back to start">${backIcon}</button></header><div class="listen-scene">${dial()}<div class="readout"><span id="frequency">${number(cfg.FREQ_START)}</span><small>Hz</small></div></div><div class="play-footer"><p class="state-message" id="listening-instruction" role="status"></p><div class="actions"><button class="primary" data-action="finish">I Can’t Hear It</button><button class="secondary" data-action="limit" hidden>Still Audible · Finish</button></div></div></section>`);
      updateSweep({
        frequency: engine.frequency,
        progress: 0,
        atLimit: engine.atLimit
      });
      window.scrollTo(0, 0);
    }
    function resultData() {
      return {
        ...profile,
        ...result,
        age: Math.round(Math.max(16, Math.min(80, 80 - (result.frequency - 500) / 19500 * 64))),
        kind: result.frequency >= 14e3 ? cfg.RES_YOUNG : result.frequency >= 1e4 ? cfg.RES_MID : cfg.RES_OLD,
        title: cfg.GAME_TITLE
      };
    }
    function renderResult() {
      const r = resultData();
      playableReplaceMarkup(app, `<section class="screen result"><div class="result-profile"><span class="avatar">${avatarHTML(profile)}</span><span class="profile-name" title="${escapeHTML(profile.nickname || "Player")}">${escapeHTML(profile.nickname || "Player")}</span></div><div class="result-measure"><h1 class="eyebrow">Sound-Age Score</h1><div class="score"><span>${r.age}</span><small>years</small></div><p class="result-frequency">${r.stillAudible ? "At least" : "Your cutoff"} <span aria-hidden="true">·</span> ${number(r.frequency)} Hz</p></div><div class="result-detail"><p class="result-note">For fun only.</p></div><div class="actions"><button class="secondary" data-action="replay">Play Again</button><button class="primary" data-action="save">${downloadIcon} Save Card</button></div></section>`);
      window.scrollTo(0, 0);
    }
    function updateSweep({
      frequency,
      progress,
      atLimit
    }) {
      const f = app.querySelector("#frequency");
      if (!f) return;
      f.textContent = number(frequency);
      app.querySelector(".playing").classList.toggle("at-limit", atLimit);
      app.querySelector(".playing").style.setProperty("--pulse-duration", `${2.4 - Math.max(0, Math.min(1, progress || 0)) * 0.8}s`);
      app.querySelector('[data-action="limit"]').hidden = !atLimit;
      if (atLimit && engine.state === "playing") app.querySelector("#listening-instruction").textContent = "Can you still hear it?";
    }
    function onAudioState(state) {
      app.dataset.audioState = state;
      if (state === "starting") {
        const b = app.querySelector('[data-action="start"],[data-action="resume"]');
        if (b) {
          b.disabled = true;
          b.textContent = "Starting…";
        }
      } else if (state === "playing") {
        if (!app.querySelector(".playing")) renderPlaying();
        app.querySelector(".playing").classList.remove("paused");
        app.querySelector("#listening-instruction").textContent = engine.atLimit ? "Can you still hear it?" : "";
        const b = app.querySelector(".playing .primary");
        b.dataset.action = "finish";
        b.disabled = false;
        b.textContent = "I Can’t Hear It";
        app.querySelector('[data-action="limit"]').disabled = false;
      } else if (state === "paused") {
        app.querySelector(".playing")?.classList.add("paused");
        const b = app.querySelector(".playing .primary");
        if (b) {
          app.querySelector("#listening-instruction").textContent = "Sound paused";
          b.dataset.action = "resume";
          b.disabled = false;
          playableReplaceMarkup(b, `Start Listening ${playIcon}`);
          app.querySelector('[data-action="limit"]').disabled = true;
        }
      } else if (state === "idle") renderHome();
    }
    var profileView = connectHostProfile(next => {
      profile = next;
      if (result && !exporting) renderResult();
    });
    document.addEventListener("click", async event => {
      const button = event.target.closest("[data-action]");
      if (!button || button.disabled) return;
      const action = button.dataset.action;
      if (performance.now() - lastTransition < 500 || event.detail > 1) return;
      lastTransition = performance.now();
      if (action === "start") await engine.start();
      if (action === "resume") await engine.resume();
      if (action === "finish" || action === "limit") {
        const r = engine.finish(action === "limit");
        if (r) {
          result = r;
          renderResult();
        }
      }
      if ((action === "back" || action === "replay") && !exporting) {
        result = null;
        profileView.refresh();
        engine.reset();
      }
      if (action === "save" && !exporting && result) {
        exporting = true;
        button.disabled = true;
        button.textContent = "Preparing…";
        app.querySelector('[data-action="replay"]').disabled = true;
        try {
          const {
            createResultBlob: createResultBlob2
          } = await Promise.resolve().then(() => (init_export(), export_exports));
          await profileView.ready();
          const blob = await createResultBlob2(resultData());
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = "my-sound-card-v4.png";
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 6e4);
          toast("Card saved.");
        } catch {
          toast("Could not create the card. Please try again.");
        } finally {
          exporting = false;
          renderResult();
        }
      }
    });
    async function init() {
      try {
        const response = await fetch("./game.config.json");
        if (!response.ok) throw Error("config");
        const config = await response.json();
        for (const item of [...(config.tweaks || []), ...(config.texts || [])]) if (item.id in cfg) cfg[item.id] = item.value;
        if (!Number.isFinite(cfg.FREQ_START) || !Number.isFinite(cfg.FREQ_END) || !Number.isFinite(cfg.SWEEP_DURATION) || cfg.FREQ_START <= 0 || cfg.FREQ_END <= cfg.FREQ_START || cfg.SWEEP_DURATION <= 0) throw Error("config");
      } catch {
        Object.assign(cfg, defaults);
        toast("Using the default sound settings.");
      }
      engine = new SweepAudio({
        startFrequency: cfg.FREQ_START,
        endFrequency: cfg.FREQ_END,
        duration: cfg.SWEEP_DURATION,
        onUpdate: updateSweep,
        onState: onAudioState,
        onError: () => toast("Sound unavailable. Check your browser audio, then try again.")
      });
      const visual = await firstSceneReady;
      if (!visual.ok) {
        showFirstSceneError();
        return;
      }
      renderHome();
      app.dataset.audioState = engine.state;
      host = window.PlayableHostV1?.(window, {
        phase: () => engine.state,
        start() {
          app.classList.remove("host-feed");
        },
        activity(active2) {
          app.classList.toggle("host-feed", !active2);
          if (!active2) engine.pause();
        }
      });
      if (host?.enabled) {
        app.classList.add("host-feed");
        const demo = document.createElement("section");
        demo.className = "feed-demo";
        demo.setAttribute("aria-label", "Silent ear and sound wave demonstration");
        playableReplaceMarkup(demo, `<h1>${escapeHTML(cfg.GAME_TITLE)}?</h1>${dial()}`);
        surface.append(demo);
      }
      if (!(await renderedSceneReady())) return;
      document.documentElement.dataset.visualState = "ready";
      app.classList.add("ready");
    }
    init();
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
