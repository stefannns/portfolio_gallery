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
font-family:FaxPrint;src:url(assets/fonts/SpecialElite.a776fcb4ceb8.ttf) format('truetype');font-style:normal;font-weight:400;font-display:block}

:root{
color-scheme:light;--ink:#242126;--paper:#f4f0e2;--violet:#ad70d2;--hand:FaxPrint,monospace;--print:FaxPrint,monospace}

*{
box-sizing:border-box}
html,body{
margin:0;min-height:100%;background:var(--paper);color:var(--ink)}
body{
font:400 14px/1.3 var(--print);min-height:100svh;display:flex;align-items:center;justify-content:center}
button{
font:400 14px/1.2 var(--print);cursor:pointer;color:inherit;background:none;border:0;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
button:focus-visible,canvas:focus-visible{
outline:2px dashed var(--ink);outline-offset:4px}

/* Pointer drawing focuses the canvas for shortcuts without a keyboard ring. */
#ink[data-pointer-focus]:focus{
outline:none}
button:disabled{
opacity:.35;cursor:default}
button:active:not(:disabled){
translate:0 2px}
[hidden]{
display:none!important}
.filter-defs{
position:absolute;width:0;height:0;pointer-events:none}

#app{
width:390px;min-height:598px;padding:30px 30px 50px;position:relative;isolation:isolate;background:var(--paper)}
#scene-blocks{
position:absolute;inset:0;width:100%;height:100%;z-index:-1;pointer-events:none}
.field-block{
fill:var(--violet);filter:url(#ui-grain)}
.field-line{
fill:none;stroke:var(--ink);stroke-width:1;opacity:.65}

header{
height:38px;display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;gap:8px;position:relative;z-index:1}
h1,h2{
font:400 24px/1.15 var(--hand);letter-spacing:-.8px;margin:0}
h1{
transform:rotate(-1.7deg);white-space:nowrap}
h2{
font-size:29px;line-height:1.1;letter-spacing:-.5px}
.text-button{
min-height:44px;padding:6px 0;font-size:13px;line-height:1.3;text-decoration:none}
#choose{
width:80px;min-width:80px;min-height:48px;display:flex;align-items:center;justify-content:flex-end;gap:4px;font-size:12px;line-height:1.1;transform:rotate(2deg);padding:0}
#choose span{
max-width:49px;text-align:left}
#choose svg{
width:25px;height:28px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}

.paper{
width:330px;height:330px;position:relative;isolation:isolate;background:var(--paper)}
.paper canvas{
position:absolute;inset:0;width:100%;height:100%}
.paper-mat{
position:absolute;inset:-6px;width:calc(100% + 12px);height:calc(100% + 12px);z-index:-1;pointer-events:none;overflow:visible}
.paper-mat path{
fill:var(--paper);stroke:var(--ink);stroke-width:1.4;stroke-linejoin:round}
.paper-mat .echo{
fill:none;stroke-width:.55;opacity:.65}
#ink{
touch-action:none;cursor:crosshair}
#app[data-phase=feed] #ink,#app[data-phase=result] #ink{
pointer-events:none}
#guide{
position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
#guide path{
fill:none;stroke:var(--ink);stroke-width:2.7;stroke-dasharray:12 14;opacity:.42}
#guide text{
font:400 46px var(--hand);fill:var(--ink)}
#nib{
position:absolute;width:19px;height:33px;transform:translate(-9px,-30px) rotate(27deg);transform-origin:50% 100%;pointer-events:none;display:none}
#keyboard-cursor{
position:absolute;width:8px;height:8px;border:1px solid var(--ink);border-radius:50%;pointer-events:none;transform:translate(-50%,-50%)}
#loading{
position:absolute;inset:0;display:grid;place-items:center;background:var(--paper);font:400 19px var(--print)}

.actions{
padding-top:28px;display:flex;flex-direction:column;gap:5px;align-items:center}
.primary{
position:relative;isolation:isolate;min-height:47px;min-width:190px;padding:7px 23px 4px;font:400 19px/1.2 var(--hand);display:flex;align-items:center;justify-content:center;gap:15px;transform:rotate(-1.2deg)}
.button-shape{
position:absolute;inset:0;width:100%;height:100%;z-index:-1;overflow:visible;pointer-events:none}
.button-shape path{
fill:var(--action-fill);stroke:var(--ink);stroke-width:1.3;vector-effect:non-scaling-stroke;stroke-linejoin:round}
.button-shape .echo{
fill:none;stroke-width:.6;opacity:.75}
.primary:hover .button-shape path:not(.echo){
fill:var(--action-hover)}
.primary span{
font:400 25px/1 var(--hand)}
.compact{
min-width:96px;min-height:44px;font-size:24px;padding:7px 12px 4px;gap:7px}

.palette{
height:66px;display:flex;align-items:center;justify-content:space-between;padding-top:5px}
#colors{
display:flex;align-items:center;gap:3px;height:56px}
.swatch{
width:40px;height:52px;padding:0;display:grid;place-items:center;position:relative}
.swatch svg{
height:38px;width:26px;stroke:var(--ink);stroke-width:1.3;stroke-linecap:round;stroke-linejoin:round;transform:rotate(-4deg)}
.swatch:nth-child(even) svg{
transform:rotate(4deg)}
.swatch[aria-pressed=true]::before{
content:"";position:absolute;inset:3px 2px 1px;border:1.2px solid var(--ink);border-radius:45% 52% 39% 48%/50% 41% 55% 46%;transform:rotate(-9deg)}
.width-button{
width:44px;height:44px;display:grid;place-items:center;position:relative}
.width-button::before{
content:"";position:absolute;inset:3px 2px;border:1px solid var(--ink);border-radius:46% 52% 42% 45%;transform:rotate(8deg);background:#ede6d4}
.width-button span{
position:relative;display:block;width:23px;height:4px;background:var(--ink);border-radius:40% 32%;transform:rotate(-28deg)}
.toolbar{
display:flex;align-items:center;justify-content:space-between;gap:5px;padding-top:11px}
.tool{
width:44px;height:44px;display:grid;place-items:center;flex-shrink:0;position:relative}
.tool svg{
width:25px;height:25px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.tool.selected::before{
content:"";position:absolute;inset:1px;z-index:-1;background:var(--violet);border:1.2px solid var(--ink);border-radius:43% 13% 35% 10%/10% 39% 12% 37%;transform:rotate(-7deg)}
#undo{
transform:rotate(3deg)}
#restart{
transform:rotate(-5deg)}
.tool:not(.selected):not(:disabled):hover{
background:#28232a0c;border-radius:40%}
.result-links{
display:flex;justify-content:space-between;width:100%;padding-top:2px}
.result-links .text-button{
font-size:13px}
#status{
position:absolute;left:30px;right:30px;bottom:17px;font:400 12px/16px var(--print);text-align:center;pointer-events:none}

dialog{
background:var(--paper);color:var(--ink);width:350px;max-width:calc(100vw - 30px);max-height:calc(100svh - 50px);padding:23px 20px 20px;border:1.5px solid var(--ink);border-radius:5% 1% 3% 1%/1% 4% 1% 3%;box-shadow:3px 3px 0 #28232a70;overflow-y:auto}
dialog::backdrop{
background:#302733a8}
.picker-header{
display:flex;align-items:flex-start;gap:8px;margin:-23px -20px 23px;padding:22px 18px 16px;background:var(--violet);clip-path:polygon(0 0,100% 0,100% 96%,71% 99%,39% 95%,0 100%)}
.picker-header h2{
flex:1}
.picker-header .tool{
font:400 33px var(--hand);margin:-8px -8px 0 0;width:36px}
#page-grid{
display:grid;grid-template-columns:repeat(3,1fr);gap:15px 12px}
.page-option{
padding:0;text-align:left;position:relative;isolation:isolate}
.page-option img,.page-option canvas{
display:block;width:100%;aspect-ratio:1;object-fit:cover}
.thumb{
position:relative;aspect-ratio:1;background:#fff;border:1.15px solid var(--ink);border-radius:2% 1% 3% 1%;transform:rotate(-1.8deg);overflow:hidden}
.thumb canvas{
width:100%;height:100%}
.page-option:nth-child(even) .thumb{
transform:rotate(1.3deg)}
.page-option span{
display:block;padding-top:10px;font:400 12px/15px var(--print);min-height:41px}
.page-option small{
position:absolute;right:4px;top:4px;padding:0;background:none;border:0;transform:none;font:400 10px/13px var(--print)}
.page-option:hover .thumb{
border-color:#000}

@media(max-width:389px){
#app{
width:100%;min-height:560px;padding:30px 25px 50px}
.paper{
width:100%;height:auto;aspect-ratio:1}
h1{
font-size:25px;letter-spacing:-.7px}
header{
gap:3px}
#choose{
min-width:70px;width:70px;font-size:12px}
#choose svg{
width:21px}
.tool{
width:40px}
.toolbar{
gap:1px}
.compact{
min-width:84px;font-size:23px;padding:7px 9px 4px;gap:4px}
.swatch{
width:36px}
.palette{
height:65px}
#status{
left:25px;right:25px;bottom:14px}
h2{
font-size:27px}
}

@media(max-height:610px) and (min-width:390px){
body{
align-items:flex-start}
}
@media(prefers-reduced-motion:reduce){
*{
transition:none!important}
}


.inline-mark{
width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0}
.text-button .inline-mark{
width:14px;height:14px;vertical-align:-2px;margin-left:3px}
.button-shape path:not(.echo){
filter:url(#ui-grain)}


/* 10b production typography: FaxPrint = SpecialElite-Regular, weight 400. */
:root{
font-synthesis:none}
h1{
font-size:24px;line-height:1.15;letter-spacing:-1px;-webkit-text-stroke:.45px currentColor;text-shadow:.28px .18px 0 currentColor;transform:rotate(-.6deg)}
h2{
font-size:25px;font-weight:400;letter-spacing:-.6px;-webkit-text-stroke:.25px currentColor}
.primary{
font-size:19px;font-weight:400;padding-top:10px}
.compact{
font-size:18px;min-width:94px}
#choose{
width:88px;min-width:88px;font-size:12px}
#choose span{
max-width:59px}
#intro{
pointer-events:none}
#intro{
z-index:2}
#nib{
z-index:3}
.toolbar{
padding-top:29px;gap:4px}
.tool{
width:39px}
#redo{
transform:rotate(-2deg)}
.result-links .text-button{
font-size:12px}
#editor-controls{
min-height:110px}

@media(max-width:389px){
h1{
font-size:21px;letter-spacing:-1.1px}
#choose{
min-width:82px;width:82px;font-size:12px}
.toolbar{
gap:1px}
.tool{
width:36px}
.compact{
min-width:81px;font-size:17px;padding:10px 7px 6px;gap:5px}
h2{
font-size:24px}
.primary{
font-size:19px}
}


#choose{
margin-left:auto}


/* R6: one continuous violet field, source art stays on its original paper. */
html,body,#app{
background:var(--violet)}
.tool.selected::before{
background:var(--paper)}


/* R7: one compact action row, no editor title or decorative text underline. */
#app{
padding-top:20px}
header{
height:44px;margin-bottom:10px;justify-content:flex-end}
#choose{
width:auto;min-width:0;min-height:44px;gap:7px;font-size:12px;transform:rotate(-.7deg)}
#choose span{
max-width:none;white-space:nowrap}
#choose svg{
width:22px;height:26px}
.text-button,.text-button:hover,.text-button:active,.text-button:focus{
text-decoration:none}
#app[data-phase=result] header{
justify-content:flex-start}


/* R8: shorter picker heading and a tighter local violet header. */
.picker-header{
margin-bottom:16px;padding:12px 18px 10px}
.picker-header .tool{
width:32px;height:32px;margin:-2px -5px 0 0}


/* All action accents share the Done palette, including result and tool states. */
:root{
--action-fill:#efd25a;--action-hover:#f3dd7b;--action-pressed:#e2bf42;--action-disabled:#e6d68f}

.primary .button-shape path:not(.echo),#eraser svg{
fill:var(--action-fill)}

.primary:hover .button-shape path:not(.echo),#eraser:hover svg{
fill:var(--action-hover)}

.primary:active:not(:disabled) .button-shape path:not(.echo),#eraser:active:not(:disabled) svg{
fill:var(--action-pressed)}

.primary:disabled .button-shape path:not(.echo),#eraser:disabled svg{
fill:var(--action-disabled)}

#done:disabled{
opacity:1;color:#766b42}


#edit{
display:inline-flex;align-items:center;gap:3px}
#edit .back-mark{
margin-left:0}


/* R14: the same icon-to-label spacing in feed, editor and result actions. */
:root{
--icon-label-gap:8px}

.primary,#choose,#edit,#new-page{
display:inline-flex;align-items:center;justify-content:center;gap:var(--icon-label-gap)}

.primary .button-label,.text-button .button-label{
font:inherit;line-height:inherit;white-space:nowrap}

.text-button .inline-mark{
margin:0;vertical-align:initial}

#edit .back-mark{
margin:0}

.result-links{
gap:12px;flex-wrap:wrap}


/* R16: one title above the paper; one entry below, supplied by the host when embedded. */
#app[data-phase=feed] header{
justify-content:center;height:44px;margin-bottom:12px}

#app[data-phase=feed] #heading{
font-size:25px;line-height:1.15;letter-spacing:-.6px;text-align:center;transform:rotate(-.6deg)}

html[data-hosted=true] #app[data-phase=feed]{
padding-top:54px;min-height:100svh}

@media(max-width:389px){
#app[data-phase=feed] #heading{
font-size:23px}
}


/* R18: move the original warm-yellow action shape, outline and fine echo to the title. */
.title-wash{
display:none;position:absolute;inset:-4px -3px;width:calc(100% + 6px);height:calc(100% + 8px);z-index:-1;pointer-events:none;transform:rotate(-.65deg)}

.title-wash path{
fill:var(--action-fill);stroke:var(--ink);stroke-width:1.3;stroke-linejoin:round;vector-effect:non-scaling-stroke}

.title-wash path:not(.echo){
filter:url(#ui-grain)}

.title-wash .echo{
fill:none;stroke-width:.6;opacity:.75}

#app[data-phase=feed] header{
height:54px;margin-bottom:14px}

#app[data-phase=feed] .title-wash{
display:block}

#app[data-phase=feed] #heading{
cursor:default}

#app[data-phase=feed] #start .button-shape{
display:none}

#app[data-phase=feed] #start{
transform:none;min-height:48px;padding:8px 12px;background:none}

#app[data-phase=feed] #start:hover{
opacity:.8}

/* Feed-only trial: keep animated strokes, hide only the travelling nib overlay. */
#app[data-phase=feed] #nib{
visibility:hidden}


/* R20: navigation reads as a button; the drawing controls receive the space. */
.nav-action{
position:relative;isolation:isolate}

#choose,#edit,#new-page{
font-size:19px;line-height:1.2;min-height:56px;width:240px;max-width:100%;padding:10px 16px;gap:var(--icon-label-gap)}

#choose{
min-width:0;transform:rotate(-.7deg)}

#choose>svg:not(.button-shape),#edit .inline-mark,#new-page .inline-mark{
width:24px;height:24px;flex:0 0 24px;margin:0}

#choose>.button-shape{
inset:0;width:100%;height:100%;flex:none}

.nav-action:hover .button-shape path:not(.echo){
fill:var(--action-hover)}

.nav-action:active .button-shape path:not(.echo){
fill:var(--action-pressed)}

#app[data-phase=edit] header{
height:56px}

.result-links{
flex-direction:column;align-items:center;gap:6px}

#edit,#new-page{
justify-content:center}

#app[data-phase=result] #result-controls{
padding-top:18px}

.toolbar{
display:grid;grid-template-columns:repeat(4,52px) minmax(96px,1fr);gap:6px;padding-top:24px;align-items:center}

.toolbar .tool{
width:52px;height:56px;isolation:isolate;transform:none}

.toolbar #undo,.toolbar #restart{
transform:none}

.toolbar .tool>svg:not(.button-shape){
width:32px;height:32px}

.toolbar .tool>.button-shape{
width:100%;height:100%;inset:0;stroke:none;fill:none}

.toolbar .tool .button-shape path:not(.echo){
fill:var(--paper)}

.toolbar .tool.selected .button-shape path:not(.echo){
fill:var(--action-fill)}

.toolbar .tool:not(:disabled):hover .button-shape path:not(.echo){
fill:var(--action-hover)}

.toolbar .tool:not(:disabled):active .button-shape path:not(.echo){
fill:var(--action-pressed)}

.toolbar .tool.selected::before{
display:none}

.toolbar .tool:not(.selected):not(:disabled):hover{
background:none}

#done{
width:100%;min-width:0;min-height:56px;font-size:21px;line-height:1.2;padding:10px 8px;gap:var(--icon-label-gap);transform:none}

#done .inline-mark{
width:28px;height:28px;flex:0 0 28px}

#editor-controls{
min-height:110px}

@media(max-width:389px){

 .toolbar{
grid-template-columns:repeat(4,minmax(0,1fr));column-gap:8px;row-gap:10px}

 .toolbar .tool{
width:100%}

 #done{
grid-column:1/-1}

 #editor-controls{
min-height:146px}

}


/* R22: single-word result actions, no icons, with a centered Save primary. */
#result-controls{
display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr) minmax(0,1.5fr);gap:12px;align-items:stretch}

#result-controls>button{
display:flex;flex-direction:row;align-items:center;justify-content:center;width:100%;max-width:none;min-width:0;min-height:56px;padding:10px 4px;gap:0;font-size:18px;line-height:1.2;transform:none}

#result-controls .button-label{
display:block;white-space:nowrap;font:inherit;line-height:1.2;text-align:center}

#result-controls #save{
font-size:19px}

#result-controls .nav-action .button-shape path:not(.echo){
fill:var(--paper)}

#result-controls .nav-action:hover .button-shape path:not(.echo){
fill:#fffaf0}

#result-controls .nav-action:active .button-shape path:not(.echo){
fill:#e9dfc9}

@media(max-width:389px){
#result-controls{
gap:8px}
#result-controls>button{
font-size:17px}
#result-controls #save{
font-size:18px}
}


/* R23: equal action geometry, independent of label length. */
#result-controls{
grid-template-columns:repeat(3,minmax(0,1fr))}

@media(max-width:349px){
#result-controls{
width:calc(100% + 20px);margin-left:-10px;gap:10px}
}

/* A restrained print-paper trial, using the unchanged approved 10b fibre asset. */
:root{
--violet:#9c64d0;--feed-accent:#eee45b}

body{
isolation:isolate;position:relative}

body::before,#app::before{
content:"";position:absolute;inset:0;z-index:-1;pointer-events:none;background:url('assets/compiled/print-grain.a51fc5e01be1.webp') repeat;background-size:610px 610px;mix-blend-mode:soft-light;filter:contrast(1.5);opacity:.26}

body::before{
position:fixed;z-index:0}

#app{
z-index:1}

#app::before{
z-index:0}

.field-block{
filter:none}

#app[data-phase=feed] .title-wash path:not(.echo):not(.paper-fibres){
fill:var(--feed-accent)}

.title-wash .paper-fibres{
fill:url(#paper-fibres);stroke:none;filter:none;mix-blend-mode:multiply;opacity:.10}

.paper::after{
content:"";position:absolute;inset:0;z-index:4;pointer-events:none;background:url('assets/compiled/print-grain.a51fc5e01be1.webp') repeat;background-size:610px 610px;mix-blend-mode:multiply;filter:contrast(1.3) brightness(1.18);opacity:.055}


/* cover.css */
/* R25: violet poster title; compact snail paper with a yellow sheet underneath. */
.cover-decoration{
display:none;position:absolute;left:-6px;top:-6px;width:calc(100% + 12px);height:calc(100% + 24px);z-index:-1;pointer-events:none;overflow:visible}

#app[data-phase=feed] .cover-decoration{
display:block}

.cover-yellow{
fill:#eee45b;stroke:#242126;stroke-width:1.1;stroke-linejoin:round;vector-effect:non-scaling-stroke}

.cover-sheet{
fill:#f7f2df;stroke:#242126;stroke-width:1.6;stroke-linejoin:round;vector-effect:non-scaling-stroke}

.cover-fibres{
fill:url(#paper-fibres);stroke:none;mix-blend-mode:multiply;opacity:.08}

.cover-echo{
fill:none;stroke:#242126;stroke-width:.6;opacity:.7;stroke-linecap:round;vector-effect:non-scaling-stroke}

#app[data-phase=feed]{
padding:52px 29px 50px;overflow:hidden;min-height:598px}

#app[data-phase=feed] header{
height:105px;margin:0 0 42px;justify-content:center;align-items:flex-start}

#app[data-phase=feed] .title-wash{
display:none}

#app[data-phase=feed] #heading{
font-size:46px;line-height:1.05;letter-spacing:-1.5px;max-width:260px;text-align:center;white-space:normal;transform:rotate(-1.1deg);-webkit-text-stroke:.35px;text-shadow:none}

/* Keep source coordinates intact: show y=300..950 of the square feed canvases. */
#app[data-phase=feed] .paper{
width:100%;height:auto;aspect-ratio:1000/650;background:transparent;isolation:isolate}

#app[data-phase=feed] .paper canvas{
left:0;right:auto;top:-46.153846%;bottom:auto;width:100%;height:153.846154%;clip-path:inset(30% 0 5% 0)}

#app[data-phase=feed] .paper-mat,#app[data-phase=feed] .paper::after{
display:none}

#app[data-phase=feed] #base,#app[data-phase=feed] #ink{
mix-blend-mode:multiply}

#app[data-phase=feed] #loading{
background:#f7f2df}

#app[data-phase=feed] #feed-controls{
padding-top:32px}

#app[data-phase=feed] #start{
font-size:22px;line-height:1.2;min-height:52px;gap:8px}

#app[data-phase=feed] #start .inline-mark{
width:27px;height:27px}

html[data-hosted=true] #app[data-phase=feed]{
padding-top:68px;min-height:100svh}

@media(max-width:349px){

 #app[data-phase=feed]{
padding:47px 25px 48px;min-height:568px}

 #app[data-phase=feed] header{
height:98px;margin-bottom:46px}

 #app[data-phase=feed] #heading{
font-size:38px;letter-spacing:-1.1px;max-width:220px}

 #app[data-phase=feed] #feed-controls{
padding-top:34px}

}


/* studio.css */
/* R26 local visual system trial. Gameplay and canvas pixel data stay unchanged. */
:root{
--paper:#f7f2df;--paper-bright:#fff9e8;--paper-shade:#e8e0ca}

.studio-backing{
display:none;position:absolute;inset:-6px;width:calc(100% + 12px);height:calc(100% + 12px);pointer-events:none;z-index:-2;overflow:visible}

.studio-backing path{
fill:#eee45b;stroke:var(--ink);stroke-width:1.1;stroke-linejoin:round;vector-effect:non-scaling-stroke}

#app:not([data-phase=feed]) .studio-backing{
display:block}

#app:not([data-phase=feed]) .paper{
background:var(--paper)}

#app:not([data-phase=feed]) #base{
mix-blend-mode:multiply}

#app:not([data-phase=feed]) .paper::after{
filter:grayscale(1) contrast(1.15) brightness(1.25);opacity:.09}

.paper-mat path{
stroke-width:1.55}

.paper-mat .echo{
stroke-width:.6}

.nav-action::after,.primary::after{
content:"";position:absolute;inset:3px 1px;z-index:-1;pointer-events:none;background:url('assets/compiled/print-grain.a51fc5e01be1.webp') repeat;background-size:370px;mix-blend-mode:multiply;filter:grayscale(1) brightness(1.25);opacity:.09;clip-path:polygon(2% 10%,97% 4%,99% 90%,1% 96%)}

#app[data-phase=feed] #start::after{
display:none}

#choose .button-shape path:not(.echo){
fill:var(--paper)}

#choose:hover .button-shape path:not(.echo){
fill:var(--paper-bright)}

#choose:active .button-shape path:not(.echo){
fill:var(--paper-shade)}

.toolbar{
position:relative;isolation:isolate}

.tool-tray{
position:absolute;left:-3px;top:20px;width:calc(100% - 100px);height:64px;z-index:-1;pointer-events:none;overflow:visible}

.tool-tray path{
fill:var(--paper);stroke:var(--ink);stroke-width:1.3;stroke-linejoin:round;vector-effect:non-scaling-stroke}

.tool-tray .echo{
fill:none;stroke-width:.6;opacity:.65}

.toolbar .tool .button-shape path:not(.echo){
fill:none;stroke:none;filter:none}

.toolbar .tool .button-shape .echo{
display:none}

.toolbar .tool.selected .button-shape path:not(.echo){
fill:var(--action-fill);stroke:var(--ink);stroke-width:1.1}

.toolbar .tool:not(:disabled):hover .button-shape path:not(.echo){
fill:var(--action-hover)}

.toolbar .tool:not(:disabled):active .button-shape path:not(.echo){
fill:var(--action-pressed)}

.toolbar .tool:disabled{
opacity:1;color:#a49b95}

.toolbar::after{
content:"";position:absolute;left:0;top:25px;width:calc(100% - 104px);height:54px;z-index:-1;pointer-events:none;background:url('assets/compiled/print-grain.a51fc5e01be1.webp') repeat;background-size:370px;mix-blend-mode:multiply;filter:grayscale(1) brightness(1.25);opacity:.09}

#app[data-phase=result] header{
justify-content:center}

#app[data-phase=result] #heading{
font-size:28px;line-height:1.15;letter-spacing:-.8px;-webkit-text-stroke:.25px;text-shadow:none}

#result-controls .nav-action:hover .button-shape path:not(.echo){
fill:var(--paper-bright)}

#result-controls .nav-action:active .button-shape path:not(.echo){
fill:var(--paper-shade)}

/* The picker is the same paper material, without another colored header panel. */
dialog{
width:364px;max-width:calc(100vw - 26px);padding:22px 18px 18px;border:1.4px solid var(--ink);border-radius:1% 1.4% 1% .7%/.7% 1% .6% 1.1%;box-shadow:7px 8px 0 #eee45b,8px 9px 0 var(--ink);isolation:isolate}

dialog::before{
content:"";position:absolute;inset:0;pointer-events:none;z-index:-1;background:url('assets/compiled/print-grain.a51fc5e01be1.webp') repeat;background-size:610px;mix-blend-mode:multiply;filter:grayscale(1) contrast(1.15) brightness(1.25);opacity:.09}

dialog::backdrop{
background:#332040a6}

.picker-header{
margin:0 0 18px;padding:0;min-height:44px;align-items:center;background:none;clip-path:none}

.picker-header h2{
font-size:28px;line-height:1.1;letter-spacing:-.7px}

.picker-header .tool{
width:44px;height:44px;flex:0 0 44px;margin:-6px -8px -6px 0}

#page-grid{
gap:18px 12px}

.thumb{
background:var(--paper);border-width:1.2px}

.thumb canvas{
mix-blend-mode:multiply}

.thumb::after{
content:"";position:absolute;inset:0;pointer-events:none;background:url('assets/compiled/print-grain.a51fc5e01be1.webp') repeat;background-size:370px;mix-blend-mode:multiply;filter:grayscale(1) brightness(1.25);opacity:.07}

.page-option span{
font-size:13px;line-height:1.2;min-height:38px;padding-top:9px}

.page-option[aria-pressed=true] .thumb{
outline:1px solid var(--ink);outline-offset:2px}

.page-option small{
z-index:1;color:var(--ink)}

@media(max-width:389px){
.tool-tray{
width:calc(100% + 6px)}
.toolbar::after{
width:100%}
}

@media(max-width:349px){
dialog{
padding:20px 16px 16px}
#page-grid{
grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 16px}
.page-option span{
font-size:14px;min-height:34px}
.picker-header h2{
font-size:27px}
}


/* paper-material.css */
/* R28: keep the R26 editor layout and frame; align its paper with the cover. */
#app[data-phase=edit] .paper{
background:#f7f2df}

#app[data-phase=edit] .paper-mat path:not(.echo){
fill:#f7f2df}

#app[data-phase=edit] .paper::after{
background-size:370px 370px;filter:grayscale(1) contrast(1.15) brightness(1.25);opacity:.09;pointer-events:none}


/* stable-layout.css */
/* Stable edit/result positions: same header, paper and reserved action region. */
:root{
--studio-header-height:56px;--studio-footer-height:110px;--result-actions-offset:24px}

#app[data-phase=edit] header,#app[data-phase=result] header{
height:var(--studio-header-height);margin-bottom:10px}

#editor-controls{
min-height:var(--studio-footer-height)}

#app[data-phase=result] #result-controls{
min-height:var(--studio-footer-height);padding-top:var(--result-actions-offset);grid-template-rows:56px;align-content:start;align-items:start}

#app[data-phase=result] #result-controls>button{
height:56px}

#app[data-phase=result] .paper::after{
background-size:370px 370px;filter:grayscale(1) contrast(1.15) brightness(1.25);opacity:.09}

/* Every word shares one size, tracking and baseline; line breaks are explicit. */
#app[data-phase=feed] #heading{
font-size:46px;line-height:1.05;letter-spacing:-.5px;white-space:pre-line;transform:none}

@media(max-width:389px){
:root{
--studio-footer-height:146px;--result-actions-offset:90px}
}

@media(max-width:349px){
#app[data-phase=feed] #heading{
font-size:38px}
}


/* collage.css */
/* Independent cover style study; entering the game keeps the R29 editor. */
#collage-preview{
display:none;position:relative;width:100%;aspect-ratio:1}

#collage-base,#collage-ink{
position:absolute;inset:0;display:block;width:100%;height:100%;pointer-events:none}

#collage-ink path{
fill:none;stroke:#252c26;stroke-width:7.5;stroke-linecap:round;stroke-linejoin:round}

html:has(#app[data-phase=feed]),body:has(#app[data-phase=feed]),#app[data-phase=feed]{
background:#f65b0a}

#app[data-phase=feed] .field-block{
fill:#f65b0a}

#app[data-phase=feed]{
padding:34px 18px 26px;color:#252c26;min-height:598px}

#app[data-phase=feed] #collage-preview{
display:block}

#app[data-phase=feed] .paper{
display:none}

#app[data-phase=feed] header{
height:100px;margin:0 0 16px}

#app[data-phase=feed] #heading{
max-width:290px;font-size:46px;line-height:1.05;letter-spacing:-.5px;transform:none;white-space:pre-line}

#app[data-phase=feed] #feed-controls{
padding-top:16px}

#app[data-phase=feed] #start{
font-size:21px;min-height:52px;min-width:204px;gap:8px;padding:10px 20px 8px}

#app[data-phase=feed] #start .button-shape{
display:block}

#app[data-phase=feed] #start .button-shape path:not(.echo){
fill:#f7f2df}

#app[data-phase=feed] #start:hover .button-shape path:not(.echo){
fill:#fff9e8}

#app[data-phase=feed] #start:active .button-shape path:not(.echo){
fill:#e8e0ca}

html[data-hosted=true] #app[data-phase=feed]{
padding-top:38px;padding-bottom:12px;min-height:100svh}

@media(max-width:349px){
#app[data-phase=feed]{
padding:46px 14px 54px;min-height:560px}
#app[data-phase=feed] header{
height:84px;margin-bottom:12px}
#app[data-phase=feed] #heading{
font-size:38px;max-width:260px}
}


/* print-studio.css */
/* R31: one print-poster palette, original black line drawing and interaction geometry. */
:root{
--ink:#252c26;--poster:#f65b0a;--panel:#6d92f1;--panel-light:#85a5f7;--panel-pressed:#5c7fd3;--paper:#f7f2df;--paper-bright:#fff9e8;--paper-shade:#e8e0ca;--action-fill:var(--paper);--action-hover:var(--paper-bright);--action-pressed:var(--paper-shade);--action-disabled:#e9dfc4}

html,body,#app{
background:var(--poster)}

#scene-blocks .field-block{
fill:var(--poster)}

#collage-portrait{
position:absolute;inset:0;display:block;width:100%;height:100%;pointer-events:none;clip-path:inset(0 0 66.666666% 0)}

#collage-preview:not([data-ready=true]){
visibility:hidden}

#app:not([data-phase=feed]) .studio-backing{
display:none}

#app:not([data-phase=feed]) .paper-mat{
inset:-3%;width:106%;height:106%}

#app:not([data-phase=feed]) .paper-mat path.frame-band{
fill:var(--panel);stroke:var(--ink);stroke-width:1.35;vector-effect:non-scaling-stroke}

#app:not([data-phase=feed]) .paper-mat path.frame-inner{
fill:none;stroke:var(--ink);stroke-width:1.15;vector-effect:non-scaling-stroke}

#app:not([data-phase=feed]) .paper-mat .echo{
fill:none;stroke:var(--ink);stroke-width:.55;opacity:.65;vector-effect:non-scaling-stroke}

#app:not([data-phase=feed]) .paper{
background:var(--paper)}

#choose{
width:224px;font-size:18px;transform:none}

#choose .button-shape path:not(.echo){
fill:var(--panel)}

#choose:hover .button-shape path:not(.echo){
fill:var(--panel-light)}

#choose:active .button-shape path:not(.echo){
fill:var(--panel-pressed)}

.tool-tray{
top:20px;height:64px}

.tool-tray path:not(.echo){
fill:var(--panel);stroke:var(--ink);stroke-width:1.35}

.toolbar .tool.selected .button-shape path:not(.echo){
fill:var(--paper);stroke-width:1.25}

.toolbar .tool:not(:disabled):hover .button-shape path:not(.echo){
fill:var(--paper-bright)}

.toolbar .tool:not(:disabled):active .button-shape path:not(.echo){
fill:var(--paper-shade)}

.toolbar .tool:disabled{
color:#4d5b76;opacity:1}

#eraser>svg:not(.button-shape){
fill:none}

#done:disabled{
color:#756c57;opacity:1}

#done .button-shape path:not(.echo),#save .button-shape path:not(.echo){
fill:var(--paper)}

#done:not(:disabled):hover .button-shape path:not(.echo),#save:hover .button-shape path:not(.echo){
fill:var(--paper-bright)}

#done:not(:disabled):active .button-shape path:not(.echo),#save:active .button-shape path:not(.echo){
fill:var(--paper-shade)}

#result-controls .nav-action .button-shape path:not(.echo){
fill:var(--panel)}

#result-controls .nav-action:hover .button-shape path:not(.echo){
fill:var(--panel-light)}

#result-controls .nav-action:active .button-shape path:not(.echo){
fill:var(--panel-pressed)}

#app[data-phase=result] #heading{
transform:none;letter-spacing:-.5px}

dialog{
background:var(--panel);border-color:var(--ink);box-shadow:none}

dialog::backdrop{
background:#252c268c}

.thumb{
border-radius:0;transform:none;background:var(--paper);border-color:var(--ink)}

.page-option:nth-child(even) .thumb{
transform:none}

.page-option[aria-pressed=true] .thumb{
outline:0;outline-offset:0;transform:scale(1.12)}

.page-option span{
font-size:14px;padding-top:10px}

.page-option small{
background:none;padding:0}

.picker-header .tool:hover{
background:#f7f2df44;border-radius:0}

@media(max-width:349px){
#choose{
width:224px;font-size:18px}
}


/* R38: clearer 12% selection growth; same timing, no bounce or extra outline. */
.page-option .thumb{
transition:transform 160ms cubic-bezier(.22,.61,.36,1);transform-origin:50% 50%}

.page-option[aria-pressed=true] .thumb{
animation:base-select-grow 160ms cubic-bezier(.22,.61,.36,1)}

@keyframes base-select-grow{
from{
transform:scale(1)}
to{
transform:scale(1.12)}
}

@media(prefers-reduced-motion:reduce){
.page-option .thumb{
animation:none!important;transition:none!important}
}


/* editor-refinement.css */
/* R32: the drawing is the focus. Color is reserved for controls, not its frame. */
#app:not([data-phase=feed]) .paper-mat{
inset:-6px;width:calc(100% + 12px);height:calc(100% + 12px)}

#app:not([data-phase=feed]) .paper-mat path:not(.echo){
fill:var(--paper);stroke:var(--ink);stroke-width:1.3;vector-effect:non-scaling-stroke}

#app:not([data-phase=feed]) .paper-mat .echo{
fill:none;stroke:var(--ink);stroke-width:.5;opacity:.5;vector-effect:non-scaling-stroke}

#choose{
width:214px;min-height:52px;height:52px;font-size:18px;line-height:1.2;padding:10px 12px;gap:8px;transform:none}

#choose .button-shape path:not(.echo){
fill:var(--paper);stroke-width:1.15}

#choose .button-shape .echo{
display:none}

#choose:hover .button-shape path:not(.echo){
fill:var(--paper-bright)}

#choose:active .button-shape path:not(.echo){
fill:var(--paper-shade)}

#choose>svg:not(.button-shape){
width:23px;height:25px;flex-basis:23px;stroke-width:1.65}

#choose::after{
opacity:.055}

.toolbar::after{
display:none}

.toolbar .tool{
color:var(--ink);background:none}

.toolbar .tool .button-shape path:not(.echo){
fill:none;stroke:none;filter:none}

.toolbar .tool.selected .button-shape path:not(.echo){
fill:var(--panel);stroke:var(--ink);stroke-width:1.2}

.toolbar .tool:not(.selected):not(:disabled):hover .button-shape path:not(.echo){
fill:var(--paper);stroke:var(--ink);stroke-width:1.1}

.toolbar .tool.selected:not(:disabled):hover .button-shape path:not(.echo){
fill:var(--panel-light)}

.toolbar .tool:not(:disabled):active .button-shape path:not(.echo){
fill:var(--paper-shade);stroke:var(--ink);stroke-width:1.1}

.toolbar .tool>svg:not(.button-shape){
width:32px;height:32px;stroke-width:1.8;fill:none}

.toolbar .tool:disabled{
color:var(--ink);opacity:.4}

#done{
gap:0;padding:10px 12px;font-size:21px}

#done .button-shape path:not(.echo){
stroke-width:1.2}

#done .button-shape .echo{
display:none}

#done::after{
opacity:.055}

@media(max-width:349px){
#choose{
width:214px;font-size:18px}
}

/* Match the curved Undo arrow's optical weight to the taller pen and bin. */
.toolbar #undo>svg:not(.button-shape){
width:36px;height:36px;stroke-width:1.65}


/* detail-refinement.css */
/* R33: these are distinct controls with distinct frame requirements. */
#choose,#choose:hover,#choose:active{
background:none;border:0;box-shadow:none}

#choose::before,#choose::after{
display:none;content:none}

#choose:hover{
opacity:.78}

#choose:active{
opacity:.62}

/* Same unadorned contour, joins, and stroke weight as Done. Preserve colors. */
#result-controls .button-shape .echo{
display:none}

#result-controls .button-shape path:not(.echo){
stroke-width:1.2}


/* host-fit.css */
/* R39: use the actual game viewport; the surrounding system owns its entry. */
html[data-hosted=true] #feed-controls{
display:none!important}

html[data-hosted=true] #app{
min-height:100svh}

html[data-hosted=true] #app[data-phase=feed]{
padding-top:28px;padding-bottom:28px;min-height:100svh}

/* Reserve the same space on both sides of the full viewport. The real 402px
   host rail starts at x=350; a centered 294px grid ends at x=348. */
html[data-hosted=true] #app[data-phase=feed] header,
html[data-hosted=true] #app[data-phase=feed] #collage-preview{
width:min(100%,318px,calc(100vw - 108px));margin-inline:auto}

body{
height:100svh;min-height:100svh;overflow:hidden}

#app{
position:absolute;left:50%;top:50%;flex-shrink:0;transform:translate(-50%,-50%) scale(var(--viewport-scale,1));transform-origin:center}


/* startup.css */
/* Only present while an optional base is still loading or can be retried. */
.thumb .asset-state{
position:absolute;inset:0;display:grid;place-items:center;padding:8px;font:14px/1.2 FaxPrint,monospace;text-align:center;color:var(--ink);pointer-events:none}

.thumb .asset-state[hidden]{
display:none}

.page-option[aria-busy=true] .thumb canvas{
opacity:0}

.page-option[data-load=error] .thumb canvas{
opacity:0}


/* editor-balance.css */
/* Center the visible editor/result group, rather than a tall padded app box. */
#app[data-phase=edit],#app[data-phase=result],
html[data-hosted=true] #app[data-phase=edit],
html[data-hosted=true] #app[data-phase=result]{
min-height:0;height:auto;padding-top:0;padding-bottom:0}

#app[data-phase=edit] header,#app[data-phase=result] header{
height:32.2px;min-height:0;margin-bottom:22px}

#choose{
width:44px;min-width:44px;max-width:44px;height:44px;min-height:44px;padding:0;gap:0;flex-shrink:0;transform:none;align-items:center;justify-content:center}

#choose>svg:not(.button-shape){
width:32.2px;height:32.2px;flex:0 0 32.2px;stroke-width:1.75;stroke-linecap:square;stroke-linejoin:miter}

#editor-controls{
min-height:0}

#app[data-phase=result] #result-controls{
height:80px;min-height:80px;padding-top:26px;grid-template-rows:56px;overflow:visible}

#status{
top:calc(100% + 10px);bottom:auto}

/* Preserve the paper position when the editor tools wrap, while keeping the
   result buttons the same distance from the paper on narrow screens. */
@media(max-width:389px){
#app[data-phase=result] #result-controls{
height:146px;min-height:146px}
}

/* One full-viewport paper grain; shrinking the content must not create a seam. */
#app[data-phase]{
background:transparent}

#app::before{
display:none}

#scene-blocks{
display:none}

/* User review: lower the standby slightly; lift both drawing phases together
   to balance the visual weight of the bottom controls. */
#app[data-phase=feed]>header,
#app[data-phase=feed] #collage-preview,
#app[data-phase=feed] #feed-controls{
transform:translateY(12px)}

#app[data-phase=edit],#app[data-phase=result]{
top:calc(50% - 10px)}

`;
const sceneMarkup = `<svg class="filter-defs" aria-hidden="true"><defs><pattern id="paper-fibres" patternUnits="userSpaceOnUse" width="370" height="370"><image href="assets/compiled/print-grain.a51fc5e01be1.webp" width="370" height="370"/></pattern><filter id="print-edge"><feTurbulence type="fractalNoise" baseFrequency=".07" numOctaves="2" seed="5" result="noise"/><feDisplacementMap in="SourceGraphic" in2="noise" scale=".7" xChannelSelector="R" yChannelSelector="G"/></filter><filter id="print-grain"><feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="3" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/></filter><filter id="ui-grain"><feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="2" seed="9"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope=".07"/></feComponentTransfer><feComposite in2="SourceGraphic" operator="in"/><feBlend in2="SourceGraphic" mode="multiply"/></filter></defs></svg>
<main id="app" data-phase="feed" aria-label="Draw Your Own Meme drawing studio">
  <svg id="scene-blocks" viewBox="0 0 390 598" preserveAspectRatio="none" aria-hidden="true"><path class="field-block" d="M0 0H390V598H0Z"/></svg>

  <header><svg class="title-wash" viewBox="0 0 200 50" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path d="M4 6Q51 2 104 5T196 4L198 43Q149 48 99 45T3 47Q1 24 4 6Z"/><path class="paper-fibres" d="M4 6Q51 2 104 5T196 4L198 43Q149 48 99 45T3 47Q1 24 4 6Z"/><path class="echo" d="M7 48Q49 46 81 48M198 9l1 30M6 2l52 1"/></svg><h1 id="heading">Draw Your
Own Meme</h1><button id="choose" hidden disabled class="text-button nav-action" aria-haspopup="dialog" aria-label="Drawing Gallery"><svg class="gallery-mark" viewBox="0 0 28 28" aria-hidden="true"><path d="M4 4H11V11H4Z M17 4H24V11H17Z M4 17H11V24H4Z M17 17H24V24H17Z"/></svg></button></header>
  <div id="collage-preview" aria-hidden="true"><canvas id="collage-base" width="1254" height="1254"></canvas><img id="collage-portrait" src="assets/compiled/grid-bald.cd5e53797634.webp" alt=""><svg id="collage-ink" viewBox="0 0 1254 1254"></svg></div>
  <div id="paper" class="paper">
    <svg class="cover-decoration" viewBox="0 0 342 230" preserveAspectRatio="none" aria-hidden="true"><path class="cover-yellow" d="M0 21L324 5L342 219L16 230Z"/><path class="cover-sheet" d="M7 5Q171 9 334 2L336 105L333 210Q172 207 4 214L8 106Z"/><path class="cover-fibres" d="M7 5Q171 9 334 2L336 105L333 210Q172 207 4 214L8 106Z"/><path class="cover-echo" d="M12 0Q120 3 202 0M339 109L337 202M14 219Q125 212 220 216"/></svg>
    <svg class="studio-backing" viewBox="0 0 342 342" preserveAspectRatio="none" aria-hidden="true"><path d="M1 13L328 4L341 336L15 343Z"/></svg>
    <svg class="paper-mat" viewBox="0 0 342 342" preserveAspectRatio="none" aria-hidden="true"><path d="M3 5Q82 1 163 4T338 3Q341 89 338 167T340 339Q257 336 174 340T3 338Q5 251 2 169T3 5Z"/><path class="echo" d="M5 0Q76 2 146 0M341 23Q338 91 341 129M337 342Q288 339 243 342M0 222Q3 268 1 320"/></svg>
    <canvas id="base" width="1000" height="1000" aria-hidden="true"></canvas>
    <canvas id="ink" width="1000" height="1000" tabindex="0" role="img" aria-label="Drawing paper. Draw anywhere. P selects pen, E eraser, Command or Control Z undoes. Arrow keys and Space can draw."></canvas>
    <canvas id="intro" width="1000" height="1000" aria-hidden="true"></canvas>
    <svg id="nib" viewBox="0 0 40 68" aria-hidden="true"><path d="M16 3h12l-1 46-6 16-6-16Z" fill="#ffffff" stroke="#22211c" stroke-width="2"/><path d="m16 48 5 16 6-16Z" fill="#22211c"/><path d="M17 7h9v36h-9Z" fill="#ffffff"/></svg>
    <span id="keyboard-cursor" hidden></span>
    <div id="loading" role="status">Mixing the ink…</div>
  </div>
  <section id="feed-controls" class="actions" hidden><button id="start" disabled class="primary"><span class="button-label">Tap to Play</span><svg class="inline-mark" viewBox="0 0 26 26" aria-hidden="true"><path d="M4 22Q12 14 21 5M10 5l11-.5.3 12"/></svg></button></section>
  <section id="editor-controls" hidden>

    <div class="toolbar" role="toolbar" aria-label="Drawing tools">
      <button id="pen" class="tool selected" aria-label="Pen" aria-pressed="true" title="Pen (P)"><svg class="button-shape" viewBox="0 0 52 56" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><path d="M26 4C40 3 49 13 48 27C49 42 39 52 25 51C11 52 3 42 4 28C3 15 12 4 26 4Z"/></svg><svg class="tool-mark" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 16Q10 10 16 4L21 9Q14 15 8 21L3 22Z M13 7L18 12 M4 16L8 21"/></svg></button>
      <button id="eraser" class="tool" aria-label="Eraser" aria-pressed="false" title="Eraser (E)"><svg class="button-shape" viewBox="0 0 52 56" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><path d="M26 4C40 3 49 13 48 27C49 42 39 52 25 51C11 52 3 42 4 28C3 15 12 4 26 4Z"/></svg><svg class="tool-mark" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 13Q9 8 14 4L21 10L11 21H8L3 16Z M7 10L14 17 M11 21L21 21"/></svg></button>
      <button id="undo" class="tool" aria-label="Undo" title="Undo (⌘/Ctrl Z)"><svg class="button-shape" viewBox="0 0 52 56" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><path d="M26 4C40 3 49 13 48 27C49 42 39 52 25 51C11 52 3 42 4 28C3 15 12 4 26 4Z"/></svg><svg class="tool-mark" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5L3 10L8 15 M3 10Q8 9 14 10C22 11 21 21 14 21"/></svg></button>
      <button id="redo" hidden aria-hidden="true" tabindex="-1" class="tool" aria-label="Redo" title="Redo (⌘/Ctrl Shift Z)"><svg viewBox="0 0 24 24"><path d="m16 5 5 5-5 5M21 10H10a6 6 0 0 0 0 12" transform="translate(0 -2)"/></svg></button>
      <button id="restart" class="tool" aria-label="Clear drawing" title="Clear drawing (undoable)"><svg class="button-shape" viewBox="0 0 52 56" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><path d="M26 4C40 3 49 13 48 27C49 42 39 52 25 51C11 52 3 42 4 28C3 15 12 4 26 4Z"/></svg><svg class="tool-mark" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7Q12 6 21 7 M9 6L9 3L16 3L16 6 M6 8L7 21Q12 23 18 21L19 8 M10 11L10.5 18 M15 11L14.5 18"/></svg></button>
      <button id="done" class="primary compact"><span class="button-label">Done</span></button>
    </div>
  </section>
  <section id="result-controls" class="actions" hidden><button id="edit" class="text-button nav-action" aria-label="Continue"><svg class="button-shape" viewBox="0 0 200 50" preserveAspectRatio="none" aria-hidden="true"><path d="M4 6Q51 2 104 5T196 4L198 43Q149 48 99 45T3 47Q1 24 4 6Z"/><path class="echo" d="M7 48Q49 46 81 48M198 9l1 30M6 2l52 1"/></svg><span class="button-label">Continue</span></button><button id="save" class="primary" aria-label="Save"><span class="button-label">Save</span></button><button id="new-page" class="text-button nav-action" aria-label="New"><svg class="button-shape" viewBox="0 0 200 50" preserveAspectRatio="none" aria-hidden="true"><path d="M4 6Q51 2 104 5T196 4L198 43Q149 48 99 45T3 47Q1 24 4 6Z"/><path class="echo" d="M7 48Q49 46 81 48M198 9l1 30M6 2l52 1"/></svg><span class="button-label">New</span></button></section>
  <div id="status" role="status" aria-live="polite"></div>
  <dialog id="picker" aria-labelledby="picker-title"><div class="picker-header"><h2 id="picker-title">Pick a base</h2><button id="close-picker" class="tool" aria-label="Close page picker"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 4 14 16M19 4 5 19"/></svg></button></div><div id="page-grid"></div></dialog>
</main>
<noscript>Please enable JavaScript to draw.</noscript>`;
const labelKeys = {
  "Draw Your\nOwn Meme": "LABEL_1",
  "Please enable JavaScript to draw.": "LABEL_2",
  "Draw Your Own Meme drawing studio": "LABEL_3",
  "Close page picker": "LABEL_4",
  "Mixing the ink…": "LABEL_5",
  "Drawing Gallery": "LABEL_6",
  "Drawing tools": "LABEL_7",
  "Clear drawing": "LABEL_8",
  "Tap to Play": "LABEL_9",
  "Pick a base": "LABEL_10",
  "Continue": "LABEL_11",
  "Eraser": "LABEL_12",
  "Save": "LABEL_13",
  "Done": "LABEL_14",
  "Undo": "LABEL_15",
  "Redo": "LABEL_16",
  "New": "LABEL_17",
  "Pen": "LABEL_18",
  "Draw Your Own Meme": "GAME_TITLE"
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
  document.title = textSettings.GAME_TITLE || "Draw Your Own Meme";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);

  // gameModules
  await async function startGame() {
    // image-export.mjs
    function connectImageExport({
      button,
      enabled,
      capture,
      filename,
      notice: notice2,
      messages
    }) {
      const appleTouch = /iPhone|iPad|iPod/.test(navigator.userAgent) || navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
      let busy = false,
        revision = 0,
        url = null,
        file = null,
        dialog = null;
      const text = messages;
      function blobFromCanvas(canvas) {
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("Image preparation timed out")), 1e4);
          try {
            canvas.toBlob(blob => {
              clearTimeout(timer);
              blob ? resolve(blob) : reject(new Error("Empty image"));
            }, "image/png");
          } catch (error) {
            clearTimeout(timer);
            reject(error);
          }
        });
      }
      function release() {
        if (url) {
          URL.revokeObjectURL(url);
          url = null;
        }
        file = null;
      }
      function reset() {
        revision++;
        busy = false;
        button.disabled = false;
        release();
        dialog?.querySelector("img").removeAttribute("src");
      }
      function mount() {
        if (dialog) return dialog;
        const style = document.createElement("style");
        style.textContent = `
#image-export{position:fixed;inset:0;margin:auto;box-sizing:border-box;width:350px;max-width:calc(100vw - 32px);max-height:calc(100svh - 32px);max-height:calc(100dvh - 32px);overflow:auto;padding:16px;background:var(--paper,#f7f2df);color:var(--ink,#252c26);border:1.5px solid currentColor;border-radius:4px;box-shadow:4px 4px 0 #252c2644}
#image-export::before{display:none}#image-export::backdrop{background:#252c2688}
#image-export .export-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}
#image-export h2{font:24px/1.15 var(--hand,sans-serif);margin:0}
#image-export .export-close{flex:0 0 44px;width:44px;height:44px;border:1px solid currentColor;display:grid;place-items:center;font:24px/1 sans-serif}
#image-export .export-preview{display:block;width:100%;height:auto;aspect-ratio:1;max-height:54svh;max-height:54dvh;object-fit:contain;background:#fff;-webkit-touch-callout:default;user-select:auto}
#image-export p{font:14px/1.4 var(--print,sans-serif);margin:12px 0 0}
#image-export .export-actions{display:flex;gap:12px;margin-top:12px}
#image-export .export-action{flex:1;min-height:44px;border:1px solid currentColor;padding:8px 12px;font:16px/1.2 var(--print,sans-serif);touch-action:manipulation}
#image-export [hidden]{display:none!important}`;
        document.head.append(style);
        dialog = document.createElement("dialog");
        dialog.id = "image-export";
        dialog.setAttribute("aria-labelledby", "image-export-title");
        const heading = document.createElement("div");
        heading.className = "export-heading";
        const title = document.createElement("h2");
        title.id = "image-export-title";
        title.textContent = text.title;
        const close = document.createElement("button");
        close.className = "export-close";
        close.type = "button";
        close.textContent = "×";
        close.setAttribute("aria-label", text.close);
        close.onclick = () => dialog.close();
        heading.append(title, close);
        const img = document.createElement("img");
        img.className = "export-preview";
        img.alt = text.alt;
        img.hidden = true;
        const status = document.createElement("p");
        status.className = "export-status";
        status.setAttribute("role", "status");
        const actions = document.createElement("div");
        actions.className = "export-actions";
        const share = document.createElement("button");
        share.className = "export-action export-share";
        share.type = "button";
        share.textContent = text.share;
        share.hidden = true;
        const retry = document.createElement("button");
        retry.className = "export-action export-retry";
        retry.type = "button";
        retry.textContent = text.retry;
        retry.hidden = true;
        retry.onclick = () => preparePreview();
        share.onclick = async () => {
          if (!file || busy) return;
          const current2 = revision;
          busy = true;
          share.disabled = true;
          try {
            await navigator.share({
              files: [file],
              title: text.title
            });
            if (current2 === revision) status.textContent = text.hint;
          } catch (error) {
            if (current2 === revision) status.textContent = error?.name === "AbortError" ? text.hint : text.shareError;
          } finally {
            if (current2 === revision) {
              busy = false;
              share.disabled = false;
            }
          }
        };
        actions.append(share, retry);
        dialog.append(heading, img, status, actions);
        surface.append(dialog);
        dialog.addEventListener("close", reset);
        return dialog;
      }
      async function preparePreview() {
        const d = mount(),
          current2 = ++revision;
        release();
        busy = true;
        const img = d.querySelector("img"),
          status = d.querySelector(".export-status"),
          share = d.querySelector(".export-share"),
          retry = d.querySelector(".export-retry");
        img.hidden = true;
        img.removeAttribute("src");
        share.hidden = true;
        share.disabled = false;
        retry.hidden = true;
        status.textContent = text.preparing;
        if (!d.open) d.showModal();
        try {
          const blob = await blobFromCanvas(capture());
          if (current2 !== revision || !d.open) return;
          url = URL.createObjectURL(blob);
          file = new File([blob], filename(), {
            type: "image/png"
          });
          img.src = url;
          await img.decode();
          if (current2 !== revision || !d.open) return;
          img.hidden = false;
          try {
            share.hidden = !(typeof navigator.share === "function" && typeof navigator.canShare === "function" && navigator.canShare({
              files: [file]
            }));
          } catch {
            share.hidden = true;
          }
          status.textContent = share.hidden ? text.hold : text.hint;
        } catch {
          if (current2 === revision && d.open) {
            release();
            status.textContent = text.error;
            retry.hidden = false;
          }
        } finally {
          if (current2 === revision) {
            busy = false;
            button.disabled = false;
          }
        }
      }
      button.onclick = async () => {
        if (!enabled() || busy) return;
        if (appleTouch) {
          preparePreview();
          return;
        }
        busy = true;
        button.disabled = true;
        try {
          const blob = await blobFromCanvas(capture()),
            downloadURL = URL.createObjectURL(blob),
            anchor = document.createElement("a");
          anchor.href = downloadURL;
          anchor.download = filename();
          anchor.hidden = true;
          surface.append(anchor);
          anchor.click();
          anchor.remove();
          setTimeout(() => URL.revokeObjectURL(downloadURL), 1e4);
        } catch {
          notice2(text.error);
        } finally {
          busy = false;
          button.disabled = false;
        }
      };
    }

    // guides.mjs
    var guides = {
      snail: {
        label: "A house on its back",
        anchors: [[330, 779], [650, 783]],
        paths: ["M330 779L330 575L488 448L650 575L650 783", "M330 575L650 575", "M450 783L450 680Q480 666 510 680L510 783", "M385 625L420 625L420 661L385 661Z", "M555 625L591 625L591 661L555 661Z", "M550 496L550 455L581 455L581 523"]
      },
      head: {
        label: "A tiny crown",
        anchors: [],
        paths: ["M400 425L387 326L453 369L500 278L552 369L616 326L603 425Q505 441 400 425Z", "M405 401Q500 416 600 401", "M489 369L501 351L514 369L502 385Z"]
      },
      wings: {
        label: "Toast wings",
        anchors: [[465, 397], [466, 653], [535, 397], [535, 653]],
        paths: ["M465 397Q427 355 397 366C407 311 339 293 315 328C260 292 214 350 247 389L244 626Q244 657 276 658L466 653", "M535 397Q574 355 607 366C593 310 662 292 688 328C738 294 789 350 756 389L758 626Q757 656 727 658L535 653", "M441 415Q416 391 382 400C390 347 345 342 325 366Q280 337 275 381L273 625L440 625", "M559 415Q586 391 619 400C610 346 658 342 678 366Q722 337 729 381L728 625L560 625", "M322 462L322 463", "M398 550L398 551", "M605 472L605 473", "M690 561L690 562"]
      },
      legs: {
        label: "Oversized trousers and tiny shoes",
        anchors: [[376, 563], [619, 563]],
        paths: ["M376 563L352 795L455 795L498 657L548 795L646 795L619 563", "M360 795L345 814L317 819Q306 838 334 839L454 838L454 795", "M551 795L551 838L670 838Q698 833 681 818L650 813L638 795", "M498 570L498 623", "M373 769L462 769", "M540 769L641 769"]
      },
      cat: {
        label: "A fish tail",
        anchors: [[500, 504], [500, 651]],
        paths: ["M500 504C604 496 680 512 725 542L839 470L803 576L844 675L725 610C653 650 588 662 500 651", "M725 542Q751 575 725 610", "M753 559L813 501", "M754 589L814 645", "M569 542Q597 563 569 584", "M623 566Q649 588 623 610"]
      },
      lift: {
        label: "A barbell above the cat",
        anchors: [],
        paths: ["M274 482L754 482L754 498L274 498Z", "M226 398L273 398L273 593L226 593Z", "M190 429L226 429L226 562L190 562Z", "M754 398L802 398L802 593L754 593Z", "M802 430L838 430L838 562L802 562Z"]
      },
      cage: {
        label: "A little ghost behind bars",
        anchors: [],
        paths: ["M474 653L476 510C476 447 555 447 555 510L557 653L535 633L515 654L494 634Z", "M498 511L498 520", "M535 511L535 520", "M511 551Q515 540 521 551Q526 565 517 572Q508 564 511 551Z"]
      },
      rooster: {
        label: "A chicken car",
        anchors: [[405, 444], [330, 489]],
        paths: ["M405 444Q490 438 540 504L664 521Q692 539 685 616L648 616", "M559 616L406 616", "M318 616L274 616L278 550L330 489", "M404 617C404 674 319 674 319 617C319 561 404 562 404 617Z", "M648 617C648 674 560 674 560 617C560 560 648 560 648 617Z", "M359 605L369 605L369 627L359 627Z", "M600 605L610 605L610 627L600 627Z", "M424 478L480 478L505 511L422 511Z", "M659 554L686 554"]
      },
      duck: {
        label: "Very long legs and high heels",
        anchors: [[316, 474], [652, 474]],
        paths: ["M316 474C375 531 582 536 652 474", "M429 514Q423 680 428 846", "M542 515Q550 683 543 846", "M417 845L441 845L446 882Q467 899 491 919Q501 931 488 936L442 936Q432 933 426 908L417 886L416 936L405 936L405 869Q405 851 417 845Z", "M532 845L556 845L561 882Q582 899 606 919Q616 931 603 936L557 936Q547 933 541 908L532 886L531 936L520 936L520 869Q520 851 532 845Z"]
      },
      raised: {
        label: "A pleated skirt with small boots",
        anchors: [[332, 584], [661, 582]],
        paths: ["M332 584L279 759Q490 797 711 759L661 582", "M399 595L369 772", "M486 598L484 780", "M575 595L609 775", "M411 784L411 858L382 864Q371 884 402 886L455 886L455 787", "M536 787L536 886L588 886Q619 884 607 864L579 858L579 784"]
      },
      approval: {
        label: "A duck bill and a flower in hand",
        anchors: [[483, 252], [483, 321], [561, 428], [561, 460]],
        paths: ["M483 252Q574 243 674 265Q721 285 674 307L483 321", "M501 283Q584 281 670 285", "M561 428Q585 411 600 428L611 419Q622 421 617 435L606 454Q584 472 561 460", "M597 436Q621 420 646 392", "M645 392C611 405 606 378 629 372C610 346 638 337 649 360C661 335 688 352 670 374C697 388 675 411 657 393Z", "M644 376Q648 368 654 376Q660 385 651 387Q643 384 644 376Z"]
      },
      mirror: {
        label: "A cat face in one mirror shard",
        anchors: [],
        paths: ["M351 265L350 215L393 242Q426 229 452 244L492 216L488 275Q503 333 425 341Q350 339 351 265Z", "M383 280L383 284", "M460 280L460 284", "M413 298L427 305L439 297", "M427 305L427 316Q413 327 404 314", "M427 316Q441 328 452 315", "M368 305L343 300", "M477 305L502 300"]
      },
      tin: {
        label: "A fish inside the can",
        anchors: [],
        paths: ["M349 555C418 463 554 468 620 530L708 481L681 555L708 631L620 582C546 650 417 646 349 555Z", "M414 543C430 542 430 564 414 565C399 564 399 543 414 543Z", "M453 516Q483 555 453 595", "M504 486L552 447L567 498", "M503 625L547 661L567 618", "M623 546L668 555L623 570"]
      }
    };

    // host.mjs
    function connectHost({
      root: root2,
      onStart,
      onActivity
    }) {
      const params = new URLSearchParams(location.search),
        session = params.get("psession");
      let enabled = false;
      try {
        enabled = parent !== window && /^https?:$/.test(location.protocol) && params.getAll("phost").length === 1 && params.get("phost") === "1" && params.getAll("psession").length === 1 && /^[a-f0-9]{32}$/.test(session || "") && new URL(document.referrer).origin === location.origin;
      } catch {}
      if (!enabled) return {
        enabled: false,
        ready() {}
      };
      document.documentElement.dataset.hosted = "true";
      let loaded = false,
        started = false,
        active3 = false;
      function reply(type) {
        parent.postMessage({
          channel: "playable-host",
          version: 1,
          type,
          session,
          capabilities: ["activity-v1"]
        }, location.origin);
      }
      function activity(next) {
        active3 = next;
        root2.inert = !active3;
        root2.dataset.hostActivity = active3 ? "active" : "paused";
        onActivity(active3);
        if (!active3) document.activeElement?.blur();
      }
      for (const type of ["keydown", "pointerdown", "click"]) document.addEventListener(type, event => {
        if (event.target instanceof Element && event.target.closest("#resource-recovery")) return;
        if (loaded && !active3) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      }, true);
      addEventListener("message", event => {
        const m = event.data;
        if (event.source !== parent || event.origin !== location.origin || !m || Array.isArray(m) || m.channel !== "playable-host" || m.version !== 1 || m.session !== session || !loaded) return;
        if (m.type === "init") reply("ready");else if (m.type === "start" && ["tap-to-play", "original-view"].includes(m.reason)) {
          if (!started) {
            started = true;
            activity(true);
            onStart();
          }
          reply("started");
        } else if (m.type === "activity" && typeof m.active === "boolean") activity(started && m.active);
      });
      return {
        enabled: true,
        ready() {
          if (loaded) return;
          loaded = true;
          activity(false);
          reply("ready");
        }
      };
    }

    // line-weight.mjs
    var PEN_WIDTH = 8;

    // art-assets.mjs
    var baseAssets = {
      "duck": "assets/compiled/base-duck.adb98eab754b.png",
      "snail": "assets/compiled/base-snail.097140978de3.webp",
      "head": "assets/compiled/base-head.ec7e7816d76a.webp",
      "wings": "assets/compiled/base-wings.9bcdd177a6a5.webp",
      "legs": "assets/compiled/base-legs.b3ffd934ce45.webp",
      "cat": "assets/compiled/base-cat.33a70b030afa.webp",
      "lift": "assets/compiled/base-lift.c5f2691a3106.webp",
      "cage": "assets/compiled/base-cage.60e36d802ebc.webp",
      "rooster": "assets/compiled/base-rooster.f545f5ffa384.webp",
      "raised": "assets/compiled/base-raised.2cbc2634440a.webp",
      "approval": "assets/compiled/base-approval.1518ff1b6691.webp",
      "mirror": "assets/compiled/base-mirror.822c3da1443d.webp",
      "tin": "assets/compiled/base-tin.3960d71a8f54.webp"
    };
    var decorAssets = {
      "grid-bases": "assets/compiled/grid-bases.b629cdac77ff.webp",
      "grid-bald": "assets/compiled/grid-bald.cd5e53797634.webp",
      "print-grain": "assets/compiled/print-grain.a51fc5e01be1.webp"
    };

    // base-loader.mjs
    function createBaseLoader({
      sources,
      load,
      onChange = () => {}
    }) {
      const cache = /* @__PURE__ */new Map(),
        pending = /* @__PURE__ */new Map(),
        states = new Map(Object.keys(sources).map(id => [id, "idle"]));
      function ensure(id, priority = "high") {
        if (!Object.hasOwn(sources, id)) return Promise.reject(new Error("Unknown drawing"));
        if (cache.has(id)) return Promise.resolve(cache.get(id));
        if (pending.has(id)) return pending.get(id);
        states.set(id, "loading");
        onChange(id);
        const job = Promise.resolve().then(() => load(sources[id], priority)).then(value => {
          cache.set(id, value);
          states.set(id, "ready");
          onChange(id);
          return value;
        }, error => {
          states.set(id, "error");
          onChange(id);
          throw error;
        }).finally(() => pending.delete(id));
        pending.set(id, job);
        return job;
      }
      async function warm(ids, yieldWork) {
        for (const id of ids) {
          await yieldWork();
          if (states.get(id) === "ready" || states.get(id) === "error") continue;
          try {
            await ensure(id, "low");
          } catch {}
        }
      }
      return {
        ensure,
        warm,
        get: id => cache.get(id),
        state: id => states.get(id),
        snapshot: () => Object.fromEntries(states)
      };
    }

    // standby-combinations.mjs
    var combinations = [{
      "id": "toast-wing-butterfly",
      "baseId": "wings",
      "row": 1,
      "col": 0,
      "logical": true,
      "paths": ["M465 397Q427 355 397 366C407 311 339 293 315 328C260 292 214 350 247 389L244 626Q244 657 276 658L466 653", "M535 397Q574 355 607 366C593 310 662 292 688 328C738 294 789 350 756 389L758 626Q757 656 727 658L535 653", "M441 415Q416 391 382 400C390 347 345 342 325 366Q280 337 275 381L273 625L440 625", "M559 415Q586 391 619 400C610 346 658 342 678 366Q722 337 729 381L728 625L560 625", "M322 462L322 463", "M398 550L398 551", "M605 472L605 473", "M690 561L690 562"]
    }, {
      "id": "eight-heel-spider",
      "baseId": "wings",
      "row": 1,
      "col": 1,
      "logical": true,
      "paths": ["M465 420L300 280L200 500", "M188 500L212 500L213 554L203 554L201 525L180 554L138 554L135 545L170 520L188 500Z", "M465 485L330 400L230 620", "M218 620L242 620L243 674L233 674L231 645L210 674L168 674L165 665L200 640L218 620Z", "M465 550L365 520L290 730", "M278 730L302 730L303 784L293 784L291 755L270 784L228 784L225 775L260 750L278 730Z", "M465 615L410 660L375 815", "M363 815L387 815L388 869L378 869L376 840L355 869L313 869L310 860L345 835L363 815Z", "M535 420L700 280L800 500", "M812 500L788 500L787 554L797 554L799 525L820 554L862 554L865 545L830 520L812 500Z", "M535 485L670 400L770 620", "M782 620L758 620L757 674L767 674L769 645L790 674L832 674L835 665L800 640L782 620Z", "M535 550L635 520L710 730", "M722 730L698 730L697 784L707 784L709 755L730 784L772 784L775 775L740 750L722 730Z", "M535 615L590 660L625 815", "M637 815L613 815L612 869L622 869L624 840L645 869L687 869L690 860L655 835L637 815Z"]
    }, {
      "id": "zipper-insect",
      "baseId": "wings",
      "row": 1,
      "col": 2,
      "logical": true,
      "paths": ["M440 687L210 200", "M560 687L790 200", "M417 687L182 200", "M583 687L818 200", "M465 683L427 683L420 778Q500 811 580 778L573 683L535 683", "M238.3 260L268.3 246L281.3 274L251.3 288Z", "M271.4 330L301.4 316L314.4 344L284.4 358Z", "M304.5 400L334.5 386L347.5 414L317.5 428Z", "M337.5 470L367.5 456L380.5 484L350.5 498Z", "M370.6 540L400.6 526L413.6 554L383.6 568Z", "M403.6 610L433.6 596L446.6 624L416.6 638Z", "M761.7 260L731.7 246L718.7 274L748.7 288Z", "M728.6 330L698.6 316L685.6 344L715.6 358Z", "M695.5 400L665.5 386L652.5 414L682.5 428Z", "M662.5 470L632.5 456L619.5 484L649.5 498Z", "M629.4 540L599.4 526L586.4 554L616.4 568Z", "M596.4 610L566.4 596L553.4 624L583.4 638Z", "M475 803L475 888", "M525 803L525 888", "M475 808L510 808L510 820L490 820L490 831L525 831", "M475 835L510 835L510 847L490 847L490 858L525 858", "M475 862L510 862L510 874L490 874L490 885L525 885"]
    }];

    // drafts.mjs
    var DRAFT_VERSION = 5;
    var INK = "#141414";
    function sanitizeDraft(saved, pageIds) {
      if (!saved || ![4, DRAFT_VERSION].includes(saved.version)) return null;
      const books2 = Object.fromEntries(pageIds.map(id => [id, {
        history: [],
        cursor: 0
      }]));
      for (const id of pageIds) {
        const b = saved.books?.[id];
        if (!b || !Array.isArray(b.history) || b.history.length > 600 || !Number.isInteger(b.cursor) || b.cursor < 0 || b.cursor > b.history.length) continue;
        for (const [i, a] of b.history.entries()) {
          if (!a || !["pen", "eraser", "clear"].includes(a.kind)) continue;
          const clean = {
            id: typeof a.id === "string" ? a.id : `legacy-${id}-${i}`,
            kind: a.kind
          };
          if (a.kind !== "clear") {
            if (!Array.isArray(a.points) || a.points.length > 6e3) continue;
            clean.points = a.points.map(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) ? [Math.max(0, Math.min(1e3, p[0])), Math.max(0, Math.min(1e3, p[1])), Number.isFinite(p[2]) ? Math.max(0, Math.min(1, p[2])) : 0.5] : null);
            if (!clean.points.some(Boolean)) continue;
            clean.color = INK;
            clean.width = a.kind === "eraser" ? 45 : PEN_WIDTH;
          }
          books2[id].history.push(clean);
          if (i < b.cursor) books2[id].cursor++;
        }
      }
      return {
        version: DRAFT_VERSION,
        books: books2,
        selected: pageIds.includes(saved.selected) ? saved.selected : pageIds[0],
        seen: Object.fromEntries(pageIds.filter(id => saved.seen?.[id] === true).map(id => [id, true]))
      };
    }

    // demos.mjs
    var FEED_LEAD = 80;
    var REDUCED_SCENE_HOLD = 1800;
    var holes = Array.from({
      length: 9
    }, (_, i) => {
      const a = (-150 + i * 30) * Math.PI / 180,
        x = 480 + 50 * Math.cos(a),
        y = 681 + 50 * Math.sin(a);
      return `M${x} ${y}L${x + 0.1} ${y}`;
    }).join("");
    var examples = [{
      id: "snail-house",
      label: "A house on its back",
      paths: guides.snail.paths
    }, {
      id: "snail-phone",
      label: "A very slow landline",
      paths: ["M280 788Q278 736 315 709L362 590Q376 568 402 568L571 568Q599 570 614 600L650 716Q680 739 680 778", "M338 551C305 545 287 527 296 503L313 459Q326 433 350 436L389 447C433 423 528 422 572 446L611 434Q637 432 651 459L669 503Q678 526 648 544L617 551Q599 553 594 531L584 501C523 478 442 477 404 501L394 533Q389 554 367 552Z", "M550 681C552 721 520 750 481 750C440 750 411 721 412 681C411 641 442 612 481 612C520 613 549 642 550 681Z", "M503 680C504 695 493 707 479 706C465 707 455 695 456 681C455 666 467 657 480 657C495 656 503 667 503 680Z", "M365 552L365 584M610 551L610 593M318 533C277 526 257 552 270 565C289 582 249 583 258 600C278 621 241 619 251 638C271 657 235 658 249 679Q259 693 245 716", holes]
    }, {
      id: "snail-coffee",
      label: "Coffee to go, very slowly",
      paths: ["M350 783Q333 729 330 600M620 600Q618 729 610 788", "M330 600C330 558 620 558 620 600C620 641 330 641 330 600Z", "M620 641C736 600 773 754 615 758", "M619 673C694 650 703 725 617 725", "M395 535C350 500 430 484 393 447", "M536 537C492 501 571 483 537 444"]
    }, {
      id: "snail-sailboat",
      label: "The slowest sailboat",
      paths: ["M280 788L235 690L700 690L650 783", "M480 690L480 350L560 373L480 398", "M463 389L300 650L463 650Z", "M500 441Q615 522 660 650L500 650Z", "M375 739C375 759 345 759 345 739C345 719 375 719 375 739ZM496 742C496 763 465 763 465 742C465 722 496 722 496 742ZM615 736C615 756 585 756 585 736C585 716 615 716 615 736Z"]
    }];
    function buildDemos() {
      return examples.map(example => {
        const strokes = example.paths.map(d => {
          let length = 0;
          const points = [];
          for (const part of d.match(/M[^M]+/g) || []) {
            const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
            path.setAttribute("d", part);
            const size = path.getTotalLength(),
              steps = Math.max(1, Math.ceil(size / 3));
            length += size;
            if (points.length) points.push(null);
            for (let i = 0; i <= steps; i++) {
              const p = path.getPointAtLength(size * i / steps);
              points.push([p.x, p.y, 0.5]);
            }
          }
          return {
            d,
            length,
            points,
            width: PEN_WIDTH,
            color: INK,
            kind: "pen"
          };
        });
        const total = strokes.reduce((n, s) => n + s.length, 0),
          travel = 1600 - strokes.length * 80;
        strokes.forEach((s, i) => {
          s.duration = 80 + travel * s.length / total;
          s.pause = i === strokes.length - 1 ? 0 : 35;
        });
        return {
          id: example.id,
          label: example.label,
          lead: FEED_LEAD,
          hold: 450,
          fade: 160,
          strokes
        };
      });
    }
    function sampleFeed(demos2, elapsed, reduced) {
      elapsed = Math.max(0, elapsed);
      if (reduced) {
        const cycle2 = FEED_LEAD + REDUCED_SCENE_HOLD,
          time2 = elapsed % cycle2;
        return {
          index: Math.floor(elapsed / cycle2) % demos2.length,
          time: time2,
          phase: time2 < FEED_LEAD ? "base" : "static",
          inkOpacity: 1
        };
      }
      let time = elapsed % demos2.reduce((n, d) => n + d.cycle, 0),
        index = 0;
      while (time >= demos2[index].cycle && index < demos2.length - 1) {
        time -= demos2[index].cycle;
        index++;
      }
      const demo = demos2[index],
        fadeAt = demo.finishedAt + demo.hold;
      return {
        index,
        time,
        phase: time < demo.lead ? "base" : time < demo.finishedAt ? "strokes" : time < fadeAt ? "finished" : "fade",
        inkOpacity: time >= fadeAt ? Math.max(0, 1 - (time - fadeAt) / demo.fade) : 1
      };
    }

    // collage-bases.mjs
    var rowViews = {
      wings: {
        scale: 0.5434,
        x: -62.7,
        y: -73
      },
      snail: {
        scale: 0.445,
        x: -13.5,
        y: -84.25
      }
    };
    async function originalBase(id) {
      const image = new Image();
      image.src = baseAssets[id];
      await image.decode();
      return image;
    }
    function whiteCutout(image, id, paper) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1e3;
      const context = canvas.getContext("2d", {
        willReadFrequently: true
      });
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, 1e3, 1e3),
        data = pixels.data,
        count = 1e6;
      const outside = new Uint8Array(count),
        queue = new Int32Array(count);
      let read = 0,
        write = 0;
      const bridge = i => id === "wings" && Math.floor(i / 1e3) === 310 && i % 1e3 >= 490 && i % 1e3 <= 504;
      const enqueue = i => {
        if (!outside[i] && !bridge(i) && data[i * 4] > 128) {
          outside[i] = 1;
          queue[write++] = i;
        }
      };
      for (let i = 0; i < 1e3; i++) {
        enqueue(i);
        enqueue(999e3 + i);
        enqueue(i * 1e3);
        enqueue(i * 1e3 + 999);
      }
      while (read < write) {
        const i = queue[read++],
          x = i % 1e3;
        if (x > 0) enqueue(i - 1);
        if (x < 999) enqueue(i + 1);
        if (i >= 1e3) enqueue(i - 1e3);
        if (i < 999e3) enqueue(i + 1e3);
      }
      for (let i = 0; i < count; i++) {
        const at = i * 4;
        if (outside[i]) {
          data[at + 3] = Math.round(255 * Math.max(0, Math.min(1, (255 - data[at]) / 235)));
          data[at] = 37;
          data[at + 1] = 44;
          data[at + 2] = 38;
        } else if (data[at] > 128) {
          const view = rowViews[id],
            x = Math.floor(i % 1e3 * view.scale) % 55,
            y = Math.floor(Math.floor(i / 1e3) * view.scale) % 45,
            src = (y * 55 + x) * 4;
          const mix = (data[at] - 20) / 235;
          for (let c = 0; c < 3; c++) data[at + c] = Math.round(20 + (paper[src + c] - 20) * mix);
        }
      }
      context.putImageData(pixels, 0, 0);
      return canvas;
    }
    async function drawLibraryRows(canvas) {
      const context = canvas.getContext("2d"),
        images = await Promise.all(["wings", "snail"].map(originalBase));
      const portrait = new Image();
      portrait.src = decorAssets["grid-bald"];
      await portrait.decode();
      const swatch = document.createElement("canvas");
      swatch.width = 55;
      swatch.height = 45;
      const sc = swatch.getContext("2d");
      sc.drawImage(portrait, 180, 125, 55, 45, 0, 0, 55, 45);
      const paper = sc.getImageData(0, 0, 55, 45).data;
      const normalized = document.createElement("canvas");
      normalized.width = normalized.height = 1254;
      const nc = normalized.getContext("2d");
      nc.drawImage(portrait, 0, 0, 1254, 1254);
      const row = nc.getImageData(0, 0, 1254, 418),
        pixels = row.data;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 2] > pixels[i] + 35 && pixels[i + 2] > pixels[i + 1] + 20) {
          pixels[i] = 109;
          pixels[i + 1] = 146;
          pixels[i + 2] = 241;
        }
      }
      nc.putImageData(row, 0, 0);
      const displayedPortrait = document.querySelector("#collage-portrait");
      await displayedPortrait.decode();
      displayedPortrait.src = normalized.toDataURL("image/png");
      await displayedPortrait.decode();
      const layers = images.map((image, i) => whiteCutout(image, ["wings", "snail"][i], paper));
      function paint3() {
        context.fillStyle = "#6d92f1";
        context.fillRect(0, 0, 1254, 1254);
        for (let row2 = 1; row2 <= 2; row2++) for (let col = 0; col < 3; col++) {
          const view = rowViews[row2 === 1 ? "wings" : "snail"];
          context.save();
          context.beginPath();
          context.rect(col * 418, row2 * 418, 418, 418);
          context.clip();
          context.translate(col * 418 + view.x, row2 * 418 + view.y);
          context.scale(view.scale, view.scale);
          context.drawImage(layers[row2 - 1], 0, 0);
          context.restore();
        }
        context.strokeStyle = "#252c26";
        context.lineWidth = 6;
        for (let i = 0; i <= 3; i++) {
          const position = i === 0 ? 3 : i === 3 ? 1251 : i * 418;
          context.beginPath();
          context.moveTo(position, 0);
          context.lineTo(position, 1254);
          context.stroke();
          context.beginPath();
          context.moveTo(0, position);
          context.lineTo(1254, position);
          context.stroke();
        }
      }
      paint3();
      return paint3;
    }

    // collage.mjs
    var root = document.querySelector("#collage-preview");
    var svg = document.querySelector("#collage-ink");
    var base = document.querySelector("#collage-base");
    var app = document.querySelector("#app");
    var NS = "http://www.w3.org/2000/svg";
    var motion = matchMedia("(prefers-reduced-motion:reduce)");
    var cards = [{
      id: "crown",
      row: 0,
      col: 0,
      paths: ["M145 141L135 63L183 98L214 43L245 98L285 66L270 127", "M176 102L181 103", "M246 104L248 105"]
    }, {
      id: "cat-hat",
      row: 0,
      col: 1,
      paths: [
      // The existing scalp arc is the lower edge of the cat's body, like a fitted hat.
      "M130 195C113 183 111 151 119 121C130 81 168 57 208 54Q237 48 260 61L273 29L286 64Q302 66 312 78Q327 92 323 111Q318 131 295 133L270 129",
      // Tail follows the back of the head; it stays outside the ear and face.
      "M111 171C96 207 104 234 93 260Q87 279 73 296C65 308 76 317 86 306Q111 281 116 252C110 223 107 201 124 183",
      // A foreleg drapes beside the temple, the other paw is tucked on the crown.
      "M295 129Q307 149 305 176Q304 187 295 187Q289 187 290 177L290 145", "M296 178L296 184M301 177L301 184", "M240 87Q228 88 230 100Q235 110 248 108L262 107", "M272 46L280 66M295 86Q300 92 306 86", "M312 98Q300 101 302 113Q309 120 318 115", "M322 96L329 102L322 106", "M307 106L329 105M307 112L330 114M306 118L324 123"]
    }, {
      id: "bird",
      row: 0,
      col: 2,
      dy: -22,
      paths: ["M175 87C153 77 151 48 169 39C185 31 202 42 205 60L260 65L279 48Q291 90 249 106C217 116 188 109 175 87Z", "M157 64L139 58L158 53", "M176 52L177 53", "M213 77Q230 98 251 90", "M207 112L200 128", "M229 111L235 128"]
    }, ...combinations, ...examples.slice(0, 3).map((example, col) => ({
      id: example.id,
      baseId: "snail",
      row: 2,
      col,
      logical: true,
      paths: example.paths
    }))];
    var lead = 120;
    var durations = [1800, 2600, 2e3];
    var starts = [120, 2070, 4820];
    var hold = 1e3;
    var fade = 180;
    var finished = 6820;
    var cycle = 8e3;
    var nodes = [];
    var paintBases = () => {};
    var start = 0;
    var phase = "loading";
    var group = -1;
    var paused = true;
    var ready = false;
    var completed = 0;
    var active = 0;
    function make(tag, attrs) {
      const el = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
      return el;
    }
    for (const card of cards) {
      const view = card.logical ? rowViews[card.baseId] : {
        x: 0,
        y: 0,
        scale: 1
      };
      const g = make("g", {
        transform: `translate(${card.col * 418 + view.x} ${card.row * 418 + (card.dy || 0) + view.y}) scale(${view.scale})`,
        "data-card": card.id
      });
      svg.append(g);
      card.nodes = card.paths.flatMap((d, index) => (d.match(/M[^M]+/g) || []).map(d2 => {
        const p = make("path", {
          d: d2,
          opacity: 0
        });
        if (card.logical) p.style.strokeWidth = "12";
        g.append(p);
        const length = p.getTotalLength();
        p.style.strokeDasharray = `${length} ${length}`;
        p.style.strokeDashoffset = String(length);
        return {
          p,
          length
        };
      }));
      const total = card.nodes.reduce((n, s) => n + s.length, 0),
        travel = durations[card.row] - 40 * card.nodes.length - 20 * (card.nodes.length - 1);
      let cursor = 0;
      for (const n of card.nodes) {
        n.start = cursor;
        n.duration = 40 + travel * n.length / total;
        cursor += n.duration + 20;
        nodes.push(n);
      }
    }
    function clear() {
      for (const n of nodes) {
        n.p.style.opacity = "0";
        n.p.style.strokeDashoffset = String(n.length);
      }
      svg.style.opacity = "1";
      completed = active = 0;
      group = -1;
      phase = "base";
      root.dataset.phase = phase;
      root.dataset.group = "-1";
    }
    function paint(elapsed) {
      const t = motion.matches ? elapsed < lead ? elapsed : finished : elapsed % cycle;
      completed = active = 0;
      group = -1;
      phase = t < lead ? "base" : motion.matches ? "static" : t >= finished + hold ? "fade" : t >= finished ? "hold" : "drawing";
      svg.style.opacity = String(t >= finished + hold ? Math.max(0, 1 - (t - finished - hold) / fade) : 1);
      for (const card of cards) {
        const time = t - starts[card.row];
        if (time >= durations[card.row]) completed++;else if (time >= 0) {
          active++;
          group = card.row;
        }
        for (const n of card.nodes) {
          const progress = motion.matches ? time >= 0 ? 1 : 0 : Math.max(0, Math.min(1, (time - n.start) / n.duration));
          n.p.style.opacity = progress ? "1" : "0";
          n.p.style.strokeDashoffset = String(n.length * (1 - progress));
        }
      }
      root.dataset.phase = phase;
      root.dataset.group = String(group);
      root.dataset.completed = String(completed);
      root.dataset.active = String(active);
    }
    function tick(t) {
      const visible = app.dataset.phase === "feed" && !document.hidden;
      if (!visible) {
        paused = true;
      } else {
        if (paused) {
          start = t;
          paused = false;
          clear();
        }
        paint(t - start);
      }
      requestAnimationFrame(tick);
    }
    document.addEventListener("visibilitychange", () => {
      paused = true;
    });
    motion.addEventListener("change", () => {
      paused = true;
    });
    window.__collage = {
      snapshot: () => ({
        ready,
        phase,
        group,
        completed,
        active,
        paused,
        elapsed: performance.now() - start,
        cycle,
        starts,
        durations,
        hold,
        fade,
        reduced: motion.matches,
        paths: nodes.length,
        cards: cards.map(c => ({
          id: c.id,
          baseId: c.baseId || "approved-head",
          row: c.row,
          col: c.col,
          source: c.baseId ? baseAssets[c.baseId] : "approved R39 first row"
        }))
      })
    };
    var coverReady = Promise.all([document.querySelector("#collage-portrait").decode(), drawLibraryRows(base)]).then(([, paint3]) => {
      paintBases = paint3;
      clear();
      ready = true;
      root.dataset.ready = "true";
      requestAnimationFrame(tick);
    });
    coverReady.catch(error => {
      console.error("Standby artwork unavailable", error);
      root.dataset.ready = "error";
    });

    // viewport-fit.mjs
    var app2 = document.querySelector("#app");
    var scheduled = false;
    function fit() {
      scheduled = false;
      const width = document.documentElement.clientWidth,
        height = window.innerHeight;
      const availableHeight = app2.dataset.phase === "feed" ? height : Math.max(1, height - 60);
      const scale = Math.min(1, width / app2.offsetWidth, availableHeight / app2.offsetHeight);
      app2.style.setProperty("--viewport-scale", String(scale));
    }
    function schedule() {
      if (!scheduled) {
        scheduled = true;
        requestAnimationFrame(fit);
      }
    }
    new ResizeObserver(fit).observe(app2);
    new MutationObserver(schedule).observe(app2, {
      attributes: true,
      attributeFilter: ["data-phase"]
    });
    addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("resize", schedule);
    fit();

    // storage.mjs
    var DB = "playable.10a.open-meme.local-r11";
    var LEGACY = "playable.10a.open-meme.local-r9";
    var db;
    async function openStore() {
      return new Promise((resolve, reject) => {
        const r = indexedDB.open(DB, 1);
        r.onupgradeneeded = () => r.result.createObjectStore("state");
        r.onsuccess = () => {
          db = r.result;
          resolve();
        };
        r.onerror = () => reject(r.error);
      });
    }
    var get = source => new Promise((resolve, reject) => {
      const r = source.transaction("state").objectStore("state").get("drawing-book");
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    async function readStore() {
      const saved = await get(db);
      if (saved) return saved;
      if (!indexedDB.databases) return;
      const databases = await indexedDB.databases();
      if (!databases.some(d => d.name === LEGACY)) return;
      return new Promise((resolve, reject) => {
        const r = indexedDB.open(LEGACY);
        r.onupgradeneeded = () => r.transaction.abort();
        r.onerror = () => reject(r.error);
        r.onsuccess = async () => {
          const legacy = r.result;
          try {
            resolve(legacy.objectStoreNames.contains("state") ? await get(legacy) : void 0);
          } catch (e) {
            reject(e);
          } finally {
            legacy.close();
          }
        };
      });
    }
    async function writeStore(value) {
      if (!db) return;
      return new Promise((resolve, reject) => {
        const tx = db.transaction("state", "readwrite");
        tx.objectStore("state").put(value, "drawing-book");
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    }
    var storageScope = DB;

    // app.mjs
    var $ = id => document.getElementById(id);
    var SIZE = 1e3;
    var pages = [{
      id: "snail",
      label: "Carry On",
      title: "Carry on.",
      intro: guides.snail.paths
    }, {
      id: "head",
      label: "Big Thoughts",
      title: "Big thoughts.",
      intro: guides.head.paths
    }, {
      id: "wings",
      label: "Take Flight",
      title: "Take flight.",
      intro: guides.wings.paths
    }, {
      id: "legs",
      label: "Going Places",
      title: "Going places.",
      intro: guides.legs.paths
    }, {
      id: "cat",
      label: "And Then…",
      title: "And then…",
      intro: guides.cat.paths
    }, {
      id: "lift",
      label: "Big Catch",
      title: "Big catch.",
      intro: guides.lift.paths
    }, {
      id: "cage",
      label: "Too Silly",
      intro: guides.cage.paths
    }, {
      id: "rooster",
      label: "What Next?",
      intro: guides.rooster.paths
    }, {
      id: "duck",
      label: "Fancy Feet",
      intro: guides.duck.paths
    }, {
      id: "approval",
      label: "Your Move",
      intro: guides.approval.paths
    }, {
      id: "mirror",
      label: "Looking Good",
      intro: guides.mirror.paths
    }, {
      id: "tin",
      label: "Fresh Contents",
      intro: guides.tin.paths
    },
    // Keep the former base only for existing work. Its strokes must never be
    // restored over the new bird, and undo/redo history must remain accessible.
    {
      id: "raised",
      label: "Hands Up",
      intro: guides.raised.paths,
      legacy: true
    }];
    var makeCanvas = () => {
      const c = document.createElement("canvas");
      c.width = c.height = SIZE;
      return c;
    };
    var base2 = $("base");
    var ink = $("ink");
    var introCanvas = $("intro");
    var bc = base2.getContext("2d");
    var ic = ink.getContext("2d");
    var gc = introCanvas.getContext("2d");
    var lineCache = makeCanvas();
    var lc = lineCache.getContext("2d", {
      willReadFrequently: true
    });
    var readyToDraw = false;
    var books = Object.fromEntries(pages.map(p => [p.id, {
      history: [],
      cursor: 0
    }]));
    var seen = {};
    var selected = "snail";
    var phase2 = "feed";
    var tool = "pen";
    var current = null;
    var pointer = null;
    var keyboard = [500, 500];
    var keyDrawing = false;
    var intro = null;
    var storageTimer;
    var noticeTimer;
    var sequence = 0;
    var storageReady = false;
    var saveRevision = 0;
    var demoIndex = 0;
    var demoStart = performance.now();
    var pausedAt = null;
    var demoCacheKey = "";
    var demoPauses = /* @__PURE__ */new Set();
    var motionPreference = matchMedia("(prefers-reduced-motion:reduce)");
    var demoCache = makeCanvas();
    var dc = demoCache.getContext("2d");
    var demos = buildDemos();
    var metrics = {
      commits: 0
    };
    var demoReduced = motionPreference.matches;
    var book = () => books[selected];
    var active2 = b => b.history.slice(0, b.cursor);
    var visiblePages = () => pages.filter(p => !p.legacy || books[p.id].history.length > 0);
    var assets = createBaseLoader({
      sources: baseAssets,
      onChange: refreshOption,
      load: async (url, priority) => {
        const img = new Image();
        img.fetchPriority = priority;
        img.src = url;
        await img.decode();
        if (img.naturalWidth !== SIZE || img.naturalHeight !== SIZE) throw new Error("Invalid drawing size");
        const c = makeCanvas();
        c.getContext("2d").drawImage(img, 0, 0);
        return c;
      }
    });
    function refreshOption(id) {
      const option = [...$("page-grid").children].find(el => el.dataset.page === id);
      if (!option) return;
      const state = assets.state(id),
        ready2 = state === "ready";
      option.dataset.load = state;
      option.setAttribute("aria-busy", state === "loading");
      const label = option.querySelector(".asset-state");
      label.hidden = ready2;
      label.textContent = state === "error" ? "Tap to retry" : "Loading…";
      if (ready2) option.querySelector("canvas").getContext("2d").drawImage(assets.get(id), 0, 0, 200, 200);
    }
    async function yieldBackground() {
      await new Promise(resolve => setTimeout(resolve, 32));
      while (document.hidden) await new Promise(resolve => document.addEventListener("visibilitychange", resolve, {
        once: true
      }));
    }
    function notice(t) {
      $("status").textContent = t;
      clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => $("status").textContent = "", 3500);
    }
    function persist() {
      if (!storageReady) return;
      writeStore({
        version: DRAFT_VERSION,
        selected,
        seen,
        books
      }).then(() => {
        saveRevision++;
      }).catch(() => notice("Draft storage is full. Keep this page open."));
    }
    function drawStroke(c, s, progress = 1, operation) {
      const n = Math.max(1, Math.ceil(s.points.length * progress));
      c.save();
      c.globalCompositeOperation = operation || (s.kind === "eraser" ? "destination-out" : "source-over");
      c.lineCap = "round";
      c.lineJoin = "round";
      c.strokeStyle = s.color || INK;
      c.fillStyle = s.color || INK;
      let previous = null,
        last = null;
      for (let i = 0; i < n; i++) {
        const p = s.points[i];
        if (!p) {
          previous = null;
          continue;
        }
        last = p;
        c.lineWidth = s.width * (0.8 + (p[2] || 0.5) * 0.4) * (s.kind === "eraser" ? 1 : 1 + 0.09 * Math.sin(i * 0.57));
        if (previous) {
          c.beginPath();
          c.moveTo(previous[0], previous[1]);
          c.lineTo(p[0], p[1]);
          c.stroke();
        } else {
          c.beginPath();
          c.arc(p[0], p[1], c.lineWidth / 2, 0, Math.PI * 2);
          c.fill();
        }
        previous = p;
      }
      c.restore();
      return last;
    }
    function applyAction(a) {
      if (a.kind === "clear") lc.clearRect(0, 0, SIZE, SIZE);else drawStroke(lc, a);
    }
    function rebuild() {
      lc.clearRect(0, 0, SIZE, SIZE);
      for (const a of active2(book())) applyAction(a);
      paint2();
      tools();
    }
    function paint2() {
      ic.clearRect(0, 0, SIZE, SIZE);
      ic.drawImage(lineCache, 0, 0);
      if (current) drawStroke(ic, current);
    }
    function hasInk() {
      const d = lc.getImageData(0, 0, SIZE, SIZE).data;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 80) return true;
      return false;
    }
    function tools() {
      for (const id of ["pen", "eraser"]) {
        $(id).classList.toggle("selected", tool === id);
        $(id).setAttribute("aria-pressed", tool === id);
      }
      $("undo").disabled = !book().cursor;
      $("redo").disabled = book().cursor >= book().history.length;
      $("restart").disabled = !book().cursor;
      $("done").disabled = !hasInk();
      ink.style.cursor = tool === "eraser" ? "cell" : "crosshair";
    }
    function baseDraw(id) {
      const image = assets.get(id);
      if (!image) return;
      bc.clearRect(0, 0, SIZE, SIZE);
      bc.drawImage(image, 0, 0, SIZE, SIZE);
    }
    function render() {
      cancelIntro();
      clearTimeout(noticeTimer);
      $("status").textContent = "";
      $("app").dataset.phase = phase2;
      $("app").dataset.scene = phase2 === "feed" ? "snail" : selected;
      $("heading").hidden = phase2 === "edit";
      $("heading").textContent = phase2 === "feed" ? "Draw Your\nOwn Meme" : phase2 === "result" ? "That’s yours." : "";
      $("editor-controls").inert = !readyToDraw;
      $("feed-controls").hidden = phase2 !== "feed" || host.enabled;
      $("editor-controls").hidden = phase2 !== "edit";
      $("result-controls").hidden = phase2 !== "result";
      $("choose").hidden = phase2 !== "edit";
      $("nib").style.display = "none";
      $("keyboard-cursor").hidden = true;
      ink.tabIndex = phase2 === "edit" ? 0 : -1;
      ink.setAttribute("aria-label", "Drawing paper. Draw anywhere. P pen, E eraser. Command or Control Z undo, Shift Z redo.");
      base2.style.opacity = ink.style.opacity = "1";
      if (phase2 === "feed") {
        baseDraw("snail");
        updateDemo(performance.now());
      } else {
        baseDraw(selected);
        rebuild();
        if (phase2 === "edit" && readyToDraw) beginIntro();
      }
    }
    function commit(a) {
      const b = book();
      if (b.cursor >= 600) {
        notice("This page is full. Undo a mark or start over.");
        return false;
      }
      b.history.splice(b.cursor);
      b.history.push(a);
      b.cursor++;
      metrics.commits++;
      applyAction(a);
      paint2();
      tools();
      persist();
      return true;
    }
    function finish(cancel = false) {
      if (!current) return;
      const a = current;
      current = null;
      pointer = null;
      keyDrawing = false;
      if (cancel) {
        paint2();
        tools();
        return;
      }
      a.id = Date.now().toString(36) + "-" + ++sequence;
      commit(a);
    }
    function point(e) {
      const r = ink.getBoundingClientRect(),
        x = (e.clientX - r.left) * SIZE / r.width,
        y = (e.clientY - r.top) * SIZE / r.height;
      return x >= 0 && x <= SIZE && y >= 0 && y <= SIZE ? [x, y, e.pressure || 0.5] : null;
    }
    function append(p) {
      if (!current || current.points.length >= 6e3) return;
      const last = current.points.at(-1);
      if (p && last && Math.hypot(p[0] - last[0], p[1] - last[1]) < 1) return;
      if (p || last) current.points.push(p);
      paint2();
    }
    function beginStroke(p) {
      cancelIntro();
      current = {
        kind: tool,
        color: INK,
        width: tool === "eraser" ? 45 : PEN_WIDTH,
        points: [p]
      };
      paint2();
    }
    ink.addEventListener("pointerdown", e => {
      if (!readyToDraw || phase2 !== "edit" || current || !e.isPrimary || e.button !== 0) return;
      cancelIntro();
      const p = point(e);
      if (!p) return;
      e.preventDefault();
      ink.dataset.pointerFocus = "true";
      ink.focus({
        preventScroll: true
      });
      pointer = e.pointerId;
      $("keyboard-cursor").hidden = true;
      beginStroke(p);
      ink.setPointerCapture(pointer);
    });
    ink.addEventListener("pointermove", e => {
      if (e.pointerId !== pointer || !current) return;
      e.preventDefault();
      const events = e.getCoalescedEvents?.();
      for (const ev of events?.length ? events : [e]) append(point(ev));
    });
    ink.addEventListener("pointerup", e => {
      if (e.pointerId !== pointer) return;
      append(point(e));
      finish();
    });
    ink.addEventListener("pointercancel", e => {
      if (e.pointerId === pointer) finish(true);
    });
    ink.addEventListener("lostpointercapture", e => {
      if (e.pointerId === pointer) finish(true);
    });
    function selectTool(value) {
      finish();
      cancelIntro();
      tool = value;
      tools();
    }
    function undo() {
      finish(true);
      cancelIntro();
      if (book().cursor) book().cursor--;
      rebuild();
      persist();
    }
    function redo() {
      finish(true);
      cancelIntro();
      if (book().cursor < book().history.length) book().cursor++;
      rebuild();
      persist();
    }
    $("pen").onclick = () => selectTool("pen");
    $("eraser").onclick = () => selectTool("eraser");
    $("undo").onclick = undo;
    $("redo").onclick = redo;
    $("restart").onclick = () => {
      finish();
      cancelIntro();
      if (book().cursor) commit({
        id: Date.now().toString(36) + "-" + ++sequence,
        kind: "clear"
      });
      notice("Fresh paper. Undo brings your drawing back.");
    };
    $("done").onclick = () => {
      finish();
      cancelIntro();
      if (!hasInk()) return;
      phase2 = "result";
      render();
    };
    $("edit").onclick = () => {
      phase2 = "edit";
      render();
    };
    function enterDrawing() {
      if (phase2 !== "feed") return;
      phase2 = "edit";
      render();
      if (readyToDraw) persist();
    }
    $("start").onclick = enterDrawing;
    var pickerChoiceVersion = 0;
    function cancelPickerChoice() {
      pickerChoiceVersion++;
    }
    async function chooseBase(p, button) {
      cancelPickerChoice();
      const version = pickerChoiceVersion;
      const wasSelected = button.getAttribute("aria-pressed") === "true";
      for (const option of $("page-grid").children) option.setAttribute("aria-pressed", option === button);
      try {
        await Promise.all([assets.ensure(p.id, "high"), new Promise(resolve => setTimeout(resolve, motionPreference.matches || wasSelected ? 0 : 160))]);
        if (version !== pickerChoiceVersion || !$("picker").open) return;
        selected = p.id;
        tool = "pen";
        phase2 = "edit";
        $("picker").close();
        render();
        persist();
      } catch {
        if (version !== pickerChoiceVersion || !$("picker").open) return;
        refreshOption(p.id);
        button.focus({
          preventScroll: true
        });
      }
    }
    function openPicker() {
      cancelPickerChoice();
      finish();
      cancelIntro();
      if (phase2 === "feed") pauseDemo("picker");
      $("page-grid").replaceChildren(...visiblePages().map(p => {
        const b = document.createElement("button");
        b.className = "page-option";
        b.dataset.page = p.id;
        b.setAttribute("aria-label", "Choose " + p.label);
        b.setAttribute("aria-pressed", selected === p.id);
        playableReplaceMarkup(b, `<div class="thumb"><canvas width="200" height="200" aria-hidden="true"></canvas><span class="asset-state" role="status"></span></div><span>${p.label}</span>`);
        if (books[p.id].cursor) {
          const badge = document.createElement("small");
          badge.textContent = "Draft";
          b.querySelector(".thumb").append(badge);
        }
        b.onclick = () => chooseBase(p, b);
        return b;
      }));
      for (const p of pages) refreshOption(p.id);
      $("picker").showModal();
    }
    $("picker").addEventListener("close", () => {
      cancelPickerChoice();
      resumeDemo("picker");
    });
    $("picker").addEventListener("cancel", cancelPickerChoice);
    $("choose").onclick = openPicker;
    $("new-page").onclick = openPicker;
    $("close-picker").onclick = () => $("picker").close();
    $("picker").addEventListener("click", e => {
      if (e.target === $("picker")) {
        const r = $("picker").getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) $("picker").close();
      }
    });
    function cancelIntro() {
      intro = null;
      gc.clearRect(0, 0, SIZE, SIZE);
      introCanvas.style.opacity = "1";
      if (phase2 !== "feed") $("nib").style.display = "none";
      $("app").dataset.intro = "off";
      delete $("app").dataset.introPart;
    }
    document.addEventListener("pointerdown", () => {
      if (phase2 === "edit") cancelIntro();
    }, {
      capture: true
    });
    function beginIntro() {
      if (seen[selected] || book().cursor) return;
      seen[selected] = true;
      persist();
      const paths = pages.find(p => p.id === selected).intro;
      const strokes = paths.map(d => {
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", d);
        const length = path.getTotalLength(),
          points = [],
          steps = Math.max(1, Math.ceil(length / 3));
        for (let i = 0; i <= steps; i++) {
          const p = path.getPointAtLength(length * i / steps);
          points.push([p.x, p.y, 0.5]);
        }
        return {
          kind: "pen",
          color: INK,
          width: PEN_WIDTH,
          points,
          length
        };
      });
      const drawing = Math.min(2300, 1600 + strokes.length * 65),
        total = strokes.reduce((n, s) => n + s.length, 0),
        available = drawing - strokes.length * 65;
      let at = 0;
      for (const stroke of strokes) {
        stroke.start = at;
        stroke.duration = 65 + available * stroke.length / total;
        at += stroke.duration;
        stroke.end = at;
      }
      intro = {
        started: performance.now(),
        strokes,
        drawing,
        parts: strokes.length,
        reduced: matchMedia("(prefers-reduced-motion:reduce)").matches
      };
      $("app").dataset.intro = "waiting";
    }
    function updateIntro(now) {
      if (!intro) return;
      const t = now - intro.started,
        lead2 = 180,
        hold2 = 650,
        fade2 = 550,
        fadeAt = intro.reduced ? 550 : lead2 + intro.drawing + hold2,
        duration = fadeAt + fade2;
      if (t >= duration) {
        cancelIntro();
        return;
      }
      gc.clearRect(0, 0, SIZE, SIZE);
      if (!intro.reduced && t < lead2) return;
      const drawTime = intro.reduced ? intro.drawing : Math.max(0, t - lead2);
      let last = null,
        part = 0;
      for (const stroke of intro.strokes) {
        if (drawTime < stroke.start) break;
        part++;
        last = drawStroke(gc, stroke, Math.min(1, (drawTime - stroke.start) / stroke.duration));
      }
      introCanvas.style.opacity = String(0.9 * (t > fadeAt ? Math.max(0, 1 - (t - fadeAt) / fade2) : 1));
      $("app").dataset.intro = t > fadeAt ? "fading" : drawTime >= intro.drawing ? "hold" : "drawing";
      $("app").dataset.introPart = String(part);
      if (!intro.reduced && drawTime < intro.drawing && last) {
        $("nib").style.display = "block";
        $("nib").style.left = last[0] / 10 + "%";
        $("nib").style.top = last[1] / 10 + "%";
      } else $("nib").style.display = "none";
    }
    function pauseDemo(reason) {
      if (!demoPauses.size) pausedAt = performance.now();
      demoPauses.add(reason);
    }
    function resumeDemo(reason) {
      demoPauses.delete(reason);
      if (!demoPauses.size && pausedAt !== null) {
        demoStart += performance.now() - pausedAt;
        pausedAt = null;
      }
    }
    function prepareDemos() {
      for (const demo of demos) {
        const c = makeCanvas(),
          g = c.getContext("2d");
        let clock = demo.lead;
        for (const stroke of demo.strokes) {
          drawStroke(g, stroke);
          stroke.start = clock;
          clock += stroke.duration + stroke.pause;
          stroke.end = clock;
        }
        demo.complete = c;
        demo.finishedAt = clock;
        demo.cycle = clock + demo.hold + demo.fade;
      }
    }
    function updateDemo(now) {
      if (phase2 !== "feed" || pausedAt !== null || !demos[0].complete) return;
      if (demoReduced !== motionPreference.matches) {
        demoReduced = motionPreference.matches;
        demoStart = now;
        demoCacheKey = "";
      }
      const sample = sampleFeed(demos, now - demoStart, demoReduced);
      demoIndex = sample.index;
      const demo = demos[demoIndex];
      ic.clearRect(0, 0, SIZE, SIZE);
      ink.style.opacity = String(sample.inkOpacity);
      $("nib").style.display = "none";
      $("app").dataset.demoStep = "0";
      $("app").dataset.demoPhase = sample.phase;
      if (["static", "finished", "fade"].includes(sample.phase)) {
        ic.drawImage(demo.complete, 0, 0);
        return;
      }
      if (sample.phase === "base") return;
      const index = demo.strokes.findIndex(s => sample.time < s.end);
      if (index < 0) {
        ic.drawImage(demo.complete, 0, 0);
        return;
      }
      const stroke = demo.strokes[index],
        dt = sample.time - stroke.start,
        key = demo.id + ":" + index;
      if (demoCacheKey !== key) {
        dc.clearRect(0, 0, SIZE, SIZE);
        for (let i = 0; i < index; i++) drawStroke(dc, demo.strokes[i]);
        demoCacheKey = key;
      }
      ic.drawImage(demoCache, 0, 0);
      $("app").dataset.demoStep = String(index + 1);
      const progress = Math.max(0, Math.min(1, dt / stroke.duration));
      const last = drawStroke(ic, stroke, progress);
      if (progress < 1) {
        $("app").dataset.demoPhase = "drawing";
        if (last) {
          $("nib").style.display = "block";
          $("nib").style.left = last[0] / 10 + "%";
          $("nib").style.top = last[1] / 10 + "%";
        }
      } else $("app").dataset.demoPhase = "pause";
    }
    function tick2(t) {
      phase2 === "feed" ? updateDemo(t) : updateIntro(t);
      requestAnimationFrame(tick2);
    }
    function composite() {
      const c = makeCanvas(),
        g = c.getContext("2d");
      g.drawImage(base2, 0, 0);
      g.drawImage(ink, 0, 0);
      return c;
    }
    connectImageExport({
      button: $("save"),
      enabled: () => phase2 === "result",
      capture: composite,
      filename: () => "make-it-weird-" + selected + ".png",
      notice,
      messages: {
        "title": "Save Your Drawing",
        "close": "Back to drawing",
        "alt": "Your complete drawing",
        "share": "Save or Share",
        "retry": "Try Again",
        "preparing": "Preparing your image…",
        "hold": "Touch and hold the image to save it.",
        "hint": "Touch and hold the image to save it, or use Save or Share.",
        "error": "Could not prepare the image. Your drawing is still here. Try again.",
        "shareError": "Saving is unavailable here. Touch and hold the image to save it."
      }
    });
    document.addEventListener("keydown", e => {
      delete ink.dataset.pointerFocus;
      if (!readyToDraw || phase2 !== "edit" || $("picker").open) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey && ["p", "e"].includes(e.key.toLowerCase())) selectTool(e.key.toLowerCase() === "p" ? "pen" : "eraser");
    });
    ink.addEventListener("keydown", e => {
      if (!readyToDraw || phase2 !== "edit" || pointer !== null || e.ctrlKey || e.metaKey || e.altKey) return;
      const arrows = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1]
      };
      if (arrows[e.key]) {
        e.preventDefault();
        cancelIntro();
        keyboard = keyboard.map((v, i) => Math.max(0, Math.min(SIZE, v + arrows[e.key][i] * (e.shiftKey ? 3 : 15))));
        if (keyDrawing) append([...keyboard, 0.5]);
        $("keyboard-cursor").hidden = false;
        $("keyboard-cursor").style.left = keyboard[0] / 10 + "%";
        $("keyboard-cursor").style.top = keyboard[1] / 10 + "%";
      } else if (e.code === "Space") {
        e.preventDefault();
        if (e.repeat) return;
        if (keyDrawing) finish();else {
          beginStroke([...keyboard, 0.5]);
          keyDrawing = true;
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        finish();
      } else if (e.key === "Escape") finish(true);
    });
    ink.addEventListener("blur", () => {
      delete ink.dataset.pointerFocus;
      if (keyDrawing) finish();
      $("keyboard-cursor").hidden = true;
    });
    window.addEventListener("blur", () => finish(true));
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        finish(true);
        cancelIntro();
        pauseDemo("hidden");
        persist();
      } else resumeDemo("hidden");
    });
    window.addEventListener("pageshow", () => resumeDemo("pagehide"));
    window.addEventListener("pagehide", () => {
      pauseDemo("pagehide");
      clearTimeout(storageTimer);
      if (storageReady) writeStore({
        version: DRAFT_VERSION,
        selected,
        seen,
        books
      }).catch(() => {});
    });
    var host = connectHost({
      root: $("app"),
      onStart: enterDrawing,
      onActivity() {}
    });
    window.__10a = {
      snapshot: () => ({
        mode: "line-only",
        readyToDraw,
        loadStates: assets.snapshot(),
        hosted: host.enabled,
        hostActivity: $("app").dataset.hostActivity || null,
        phase: phase2,
        selected,
        tool,
        width: tool === "pen" ? PEN_WIDTH : 45,
        cursor: book().cursor,
        historyLength: book().history.length,
        actions: structuredClone(active2(book())),
        counts: Object.fromEntries(pages.map(p => [p.id, books[p.id].cursor])),
        seen: {
          ...seen
        },
        intro: !!intro,
        introInfo: intro ? {
          parts: intro.parts,
          drawing: intro.drawing,
          width: PEN_WIDTH,
          label: guides[selected].label
        } : null,
        metrics: structuredClone(metrics),
        saveRevision,
        storageScope,
        demo: demos[demoIndex].id,
        demoPhase: $("app").dataset.demoPhase,
        demoStep: $("app").dataset.demoStep,
        demoInfo: {
          base: "snail",
          index: demoIndex,
          paused: pausedAt !== null,
          elapsed: (pausedAt ?? performance.now()) - demoStart,
          reduced: motionPreference.matches,
          total: demos.length,
          lead: demos[demoIndex].lead,
          hold: demos[demoIndex].hold,
          fade: demos[demoIndex].fade,
          cycle: demos[demoIndex].cycle,
          scenes: demos.map(d => ({
            id: d.id,
            base: "snail",
            cycle: d.cycle,
            finishedAt: d.finishedAt
          })),
          steps: demos[demoIndex].strokes.map(s => ({
            width: s.width,
            start: s.start,
            end: s.end,
            duration: s.duration
          }))
        }
      }),
      composite
    };
    var buttonShape = '<svg class="button-shape" viewBox="0 0 200 50" preserveAspectRatio="none" aria-hidden="true"><path d="M4 6Q51 2 104 5T196 4L198 43Q149 48 99 45T3 47Q1 24 4 6Z"/><path class="echo" d="M7 48Q49 46 81 48M198 9l1 30M6 2l52 1"/></svg>';
    for (const button of document.querySelectorAll(".primary")) button.insertAdjacentHTML("afterbegin", buttonShape);
    var resultButtonContours = {
      edit: "M4 6Q51 2 104 5T196 4L198 43Q149 48 99 45T3 47Q1 24 4 6Z",
      save: "M3 4Q51 7 102 4T197 5L196 47Q147 44 100 46T4 47Q5 24 3 4Z",
      "new-page": "M4 5Q55 7 103 4T197 6L198 46Q148 44 100 47T3 46Q2 24 4 5Z"
    };
    for (const [id, contour] of Object.entries(resultButtonContours)) $(id).querySelector(".button-shape path:not(.echo)").setAttribute("d", contour);
    async function boot() {
      try {
        const fontReady = document.fonts.load("400 24px FaxPrint");
        fontReady.catch(() => {});
        try {
          await openStore();
          const saved = sanitizeDraft(await readStore(), pages.map(p => p.id));
          if (saved) {
            books = saved.books;
            seen = saved.seen;
            selected = saved.selected;
            if (selected === "raised" && !books.raised.history.length) selected = "duck";
          }
          storageReady = true;
          if (saved) persist();
        } catch {
          notice("Drafts cannot be stored in this browser.");
        }
        await assets.ensure(selected, "high");
        readyToDraw = true;
        prepareDemos();
        demoStart = performance.now();
        if (pausedAt !== null) pausedAt = demoStart;
        render();
        host.ready();
        $("loading").hidden = true;
        $("start").disabled = false;
        $("choose").disabled = false;
        requestAnimationFrame(tick2);
        requestAnimationFrame(() => {
          assets.warm(pages.map(p => p.id), yieldBackground);
        });
      } catch (e) {
        console.error(e);
        $("loading").textContent = "The paper could not load. Reload to try again.";
      }
    }
    host.ready();
    boot();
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
