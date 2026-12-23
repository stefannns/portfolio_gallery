// BEGIN LOCALIZED JAPANESE FONT
/* Japanese glyph subset of Noto Sans JP. Copyright 2014-2021 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
https://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded, 
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
 */
{const localizedFontStyle=document.createElement("style");localizedFontStyle.setAttribute("data-locale-font","ja");localizedFontStyle.textContent="@font-face{font-family:\"Playable JP\";src:url(\"assets/fonts/japanese-ui.woff\") format(\"woff\");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:\"Playful\";src:url(\"assets/fonts/japanese-ui.woff\") format(\"woff\");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:\"UIBody\";src:url(\"assets/fonts/japanese-ui.woff\") format(\"woff\");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}html,body{font-family:\"Playable JP\",sans-serif}html:lang(ja) button,html:lang(ja) input{line-height:1.4}";document.head.appendChild(localizedFontStyle);document.documentElement.lang="ja";}
// END LOCALIZED JAPANESE FONT
// Mount game-owned markup with DOM nodes. Native hosts do not all implement
// HTML-string setters; keep mounting synchronous for the gameplay code below.
function mountPlayableMarkup(target, markup) {
  if (!target) throw new Error('Game mount target is missing');
  const source = String(markup ?? '');
  const decode = value => value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (match, entity) => {
    if (entity[0] === '#') {
      const hex = entity[1].toLowerCase() === 'x';
      const code = parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
    }
    return ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:'\u00a0'})[entity.toLowerCase()] || match;
  });
  while (target.firstChild) target.removeChild(target.firstChild);
  const stack = [{element:target, tag:'', svg:target.namespaceURI === 'http://www.w3.org/2000/svg'}];
  const voidTags = /^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i;
  let position = 0;
  while (position < source.length) {
    if (source.startsWith('<!--', position)) {
      const end = source.indexOf('-->', position + 4);
      position = end < 0 ? source.length : end + 3;
      continue;
    }
    if (source[position] !== '<') {
      const next = source.indexOf('<', position);
      const end = next < 0 ? source.length : next;
      stack[stack.length - 1].element.appendChild(document.createTextNode(decode(source.slice(position, end))));
      position = end;
      continue;
    }
    let end = position + 1, quote = '';
    for (; end < source.length; end++) {
      const c = source[end];
      if (quote) { if (c === quote) quote = ''; }
      else if (c === '"' || c === "'") quote = c;
      else if (c === '>') break;
    }
    if (end >= source.length) throw new Error('Incomplete game markup');
    const token = source.slice(position + 1, end);
    position = end + 1;
    if (/^\s*!/.test(token)) continue;
    const close = /^\s*\/\s*([\w:-]+)/.exec(token);
    if (close) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag.toLowerCase() === close[1].toLowerCase()) { stack.length = i; break; }
      }
      continue;
    }
    const opening = /^\s*([\w:-]+)/.exec(token);
    if (!opening) throw new Error('Invalid game markup');
    const tag = opening[1], parent = stack[stack.length - 1];
    const svg = tag.toLowerCase() === 'svg' || (parent.svg && parent.tag.toLowerCase() !== 'foreignobject');
    const element = svg ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
    const attributes = token.slice(opening[0].length).replace(/\/\s*$/, '');
    const attribute = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
    let match;
    while ((match = attribute.exec(attributes))) {
      const name = match[1], value = decode(match[2] ?? match[3] ?? match[4] ?? '');
      element.setAttribute(name, value);
    }
    parent.element.appendChild(element);
    if (!voidTags.test(tag) && !/\/\s*$/.test(token)) stack.push({element, tag, svg});
  }
  return source;
}

document.documentElement.lang = 'ja';

async function loadPlayableConfig() {
  let timer;
  try {
    const timeout = new Promise(resolve => {timer = setTimeout(() => resolve(null), 2400);});
    const read = fetch('./game.config.json').then(response => response.ok ? response.json() : null);
    const config = await Promise.race([read, timeout]);
    return Array.isArray(config?.texts) ? config.texts : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
loadPlayableConfig().then(entries => {
  const copy = Object.fromEntries(entries.filter(entry => typeof entry?.value === 'string').map(entry => [entry.id,entry.value]));
  const text = (id, fallback) => copy[id] ?? fallback;
  const escapeCopy = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  document.title = text("TITLE", "ヘアサロン");
(() => {
  'use strict';
  const root=document.getElementById('root');
  const style=document.createElement('style');
  style.textContent=`*{box-sizing:border-box}html,body,#root{height:100%;width:100%;margin:0;overflow:hidden;background:#09090b;color:white;font-family:system-ui,sans-serif}button{font:700 13px system-ui;color:white;background:#111;border:2px solid #eee;border-radius:30px;padding:8px 11px;touch-action:manipulation}.scene{height:100%;position:relative;overflow:hidden}canvas{position:absolute;width:100%;height:100%;touch-action:none}.guide{position:absolute;top:15%;width:100%;text-align:center;font-weight:800;font-size:19px;pointer-events:none}.top{position:absolute;top:3%;left:4%;right:4%;display:flex;justify-content:space-between;gap:5px}.reset{border-color:#ff5559;color:#ff6a6c}.tools{position:absolute;bottom:4%;left:3%;right:3%;display:flex;justify-content:center;flex-wrap:wrap;gap:5px}.tools button.active{background:#fff;color:#111}.hold-tool{position:relative;display:flex}.drop{position:absolute;bottom:calc(100% + 7px);left:50%;transform:translateX(-50%);z-index:3;min-height:36px;white-space:nowrap}.palette{position:absolute;z-index:5;top:11%;left:5%;width:min(245px,65%);background:#101010;border:2px solid #eee;border-radius:10px;padding:12px;box-shadow:0 4px 20px #0008}.palette-head{display:flex;align-items:center;justify-content:space-between;font-size:14px;font-weight:700}.palette .done{font-size:12px;padding:4px 9px}.color-wheel{width:145px;height:145px;max-width:90%;aspect-ratio:1;border-radius:50%;margin:14px auto;touch-action:none;background:radial-gradient(circle,white,transparent 70%),conic-gradient(red,#ff0,lime,cyan,blue,magenta,red);border:2px solid white}.brightness-label{display:flex;justify-content:space-between;font-size:11px;color:#ddd}.brightness{width:100%;accent-color:white;margin:7px 0}.color-preview{height:25px;border:2px solid white;border-radius:5px}.hidden{display:none}`;
  document.head.append(style);
  mountPlayableMarkup(root, `<div class="scene"><canvas aria-label="${escapeCopy(text("AREA", "ヘアスタイリングエリア"))}"></canvas><div class="guide">${escapeCopy(text("GUIDE", "道具を選んでスタイリング"))}</div><div class="top"><button class="reset">${escapeCopy(text("RESET", "リセット"))}</button><button class="brush">${escapeCopy(text("BRUSH_START", "ブラシ：S"))}</button><button class="pause">${escapeCopy(text("PAUSE", "一時停止"))}</button></div><div class="palette hidden"></div><div class="tools"></div></div>`);
  const canvas=root.querySelector('canvas'),ctx=canvas.getContext('2d'),guide=root.querySelector('.guide'),palette=root.querySelector('.palette');
  style.textContent+=`#root .top{top:30px;left:30px;right:30px;gap:12px;align-items:center}
#root .top button{min-height:44px;padding:0 4px;border:0;border-radius:0;background:transparent;box-shadow:none;font:700 14px/1.3 UIBody,system-ui,sans-serif;color:#d3d3d9}
#root .top .reset{color:#ff777b}#root .top button:active{opacity:.65}
#root .guide{top:18%;left:30px;right:30px;width:auto;font:700 18px/1.4 UIBody,system-ui,sans-serif}
#root .tools{left:30px;right:30px;bottom:calc(50px + env(safe-area-inset-bottom,0px));display:block;overflow:visible}
#root .tool-scroll{width:100%;padding:4px;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;touch-action:pan-x;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;user-select:none;-webkit-user-select:none}
#root .tool-scroll::-webkit-scrollbar{display:none}
#root .tool-scroll,#root .tool-scroll button{cursor:grab}#root .tool-scroll.is-dragging,#root .tool-scroll.is-dragging button{cursor:grabbing}
#root .tool-row{display:flex;flex-wrap:nowrap;align-items:center;justify-content:flex-start;width:max-content;min-width:100%;gap:8px}
#root .tool-row button{flex:none;min-height:44px;padding:9px 12px;font:700 14px/1.3 UIBody,system-ui,sans-serif;white-space:nowrap;touch-action:pan-x}
#root .hold-tool{flex:none;display:flex}
#root .tool-hint{position:absolute;right:4px;bottom:calc(100% + 9px);display:flex;align-items:center;gap:7px;max-width:170px;color:#d0d0d7;font:400 13px/1.4 UIBody,system-ui,sans-serif;white-space:nowrap;pointer-events:none}
#root .tool-hint svg{width:20px;height:14px;flex:none}
#root .tool-hint[hidden]{display:none!important}
#root .tools>.drop{position:absolute;bottom:calc(100% + 7px);z-index:4;min-height:44px;padding:9px 12px;font:700 14px/1.3 UIBody,system-ui,sans-serif}
`;
  const toolNames={Hand:text("HAND", "ハンド"),Hold:text("HOLD", "ホールド"),Scissors:text("SCISSORS", "はさみ"),Regrow:text("REGROW", "伸ばす"),Colors:text("COLORS", "カラー"),Wash:text("WASH", "洗う"),Blow:text("BLOW", "乾かす")};
  const toolRows=[['Hand','Hold','Scissors','Regrow'],['Colors','Wash','Blow']];let tool='Hand',color='#fafafa',brush=0,paused=false,drag=false,last=null,active=new URLSearchParams(location.search).get('feedReview')!=='1',strands=[],held=[],fragments=[],particles=[],activePointer=null;
  mountPlayableMarkup(palette, "<div class=\"palette-head\"><span>"+escapeCopy(text("PICKER", "色を選ぶ"))+"</span><button class=\"done\">"+escapeCopy(text("DONE", "完了"))+"</button></div><div class=\"color-wheel\" role=\"slider\" aria-label=\"髪の色を選ぶ\" tabindex=\"0\"></div><div class=\"brightness-label\"><span>"+escapeCopy(text("DARK", "暗く"))+"</span><span>"+escapeCopy(text("LIGHT", "明るく"))+"</span></div><input class=\"brightness\" aria-label=\"色の明るさ\" type=\"range\" min=\"0\" max=\"100\" value=\"100\"><div class=\"color-preview\"></div>");
  let hue=50,saturation=1,brightness=1;const wheel=palette.querySelector('.color-wheel'),brightnessSlider=palette.querySelector('.brightness'),colorPreview=palette.querySelector('.color-preview');
  function updateColor(){const c=brightness*saturation,x=c*(1-Math.abs((hue/60)%2-1)),m=brightness-c;const rgb=hue<60?[c,x,0]:hue<120?[x,c,0]:hue<180?[0,c,x]:hue<240?[0,x,c]:hue<300?[x,0,c]:[c,0,x];color=`rgb(${rgb.map(v=>Math.round((v+m)*255)).join(',')})`;colorPreview.style.background=color;}
  function chooseColor(e){const r=wheel.getBoundingClientRect(),x=(e.clientX-r.left-r.width/2)/(r.width/2),y=(e.clientY-r.top-r.height/2)/(r.height/2);hue=(Math.atan2(x,-y)*180/Math.PI+360)%360;saturation=Math.min(1,Math.hypot(x,y));updateColor();}
  wheel.addEventListener('pointerdown',e=>{wheel.setPointerCapture(e.pointerId);chooseColor(e)});wheel.addEventListener('pointermove',e=>{if(wheel.hasPointerCapture(e.pointerId))chooseColor(e)});brightnessSlider.addEventListener('input',()=>{brightness=Number(brightnessSlider.value)/100;updateColor()});palette.querySelector('.done').onclick=()=>palette.classList.add('hidden');updateColor();
  mountPlayableMarkup(root.querySelector('.tools'), "<div class=\"tool-scroll\" role=\"toolbar\" aria-label=\"ヘアツール\"><div class=\"tool-row\">"+toolRows.flat().map(t=>{
    const button=`<button data-tool="${t}" class="${t===tool?'active':''}">${escapeCopy(toolNames[t])}</button>`;
    return t==='Hold'?`<span class="hold-tool">${button}<button class="drop hidden" data-action="drop">${escapeCopy(text("DROP", "離す"))}</button></span>`:button;
  }).join('')+'</div></div>');
  const dropButton=root.querySelector('.drop');
  const tools=root.querySelector('.tools'),toolScroll=root.querySelector('.tool-scroll');
  toolScroll.setAttribute('aria-orientation','horizontal');
  // Fingers keep native pan-x; mouse/pen press-and-drag use the same horizontal row.
  // Capture starts only after a drag, so an ordinary tap/keyboard click still picks a tool.
  let toolSwipe=null,swipedTool=false;
  function trackToolSwipe(e){
    if(!toolSwipe||e.pointerId!==toolSwipe.id)return;
    const dx=e.clientX-toolSwipe.x,dy=e.clientY-toolSwipe.y;
    if(Math.hypot(dx,dy)>=8||Math.abs(toolScroll.scrollLeft-toolSwipe.left)>2)toolSwipe.moved=true;
    if(toolSwipe.desktop&&(toolSwipe.dragging||(Math.abs(dx)>=8&&Math.abs(dx)>=Math.abs(dy)))){
      toolSwipe.dragging=true;toolScroll.classList.add('is-dragging');
      if(!toolScroll.hasPointerCapture(e.pointerId))try{toolScroll.setPointerCapture(e.pointerId);}catch(_){/* Native panning remains available. */}
      toolScroll.scrollLeft=toolSwipe.left-dx;e.preventDefault();
    }
  }
  toolScroll.addEventListener('pointerdown',e=>{
    if(e.button!==0||e.isPrimary===false)return;
    swipedTool=false;toolSwipe={id:e.pointerId,x:e.clientX,y:e.clientY,left:toolScroll.scrollLeft,moved:false,desktop:e.pointerType==='mouse'||e.pointerType==='pen',dragging:false};
  },{passive:true});
  toolScroll.addEventListener('pointermove',trackToolSwipe,{passive:false});
  function finishToolSwipe(e,cancelled=false){
    if(!toolSwipe||e.pointerId!==toolSwipe.id)return;
    if(!cancelled)trackToolSwipe(e);
    swipedTool=cancelled||toolSwipe.moved;toolSwipe=null;toolScroll.classList.remove('is-dragging');
  }
  window.addEventListener('pointerup',e=>finishToolSwipe(e),{passive:false});
  window.addEventListener('pointercancel',e=>finishToolSwipe(e,true),{passive:true});
  toolScroll.addEventListener('lostpointercapture',e=>finishToolSwipe(e,true),{passive:true});
  toolScroll.addEventListener('scroll',()=>{
    if(toolSwipe&&Math.abs(toolScroll.scrollLeft-toolSwipe.left)>2)toolSwipe.moved=true;
  },{passive:true});
  toolScroll.addEventListener('click',e=>{
    if(swipedTool&&e.detail!==0){swipedTool=false;e.preventDefault();e.stopPropagation();}
  },true);
  tools.append(dropButton);
  const toolHint=document.createElement('span'),hintItalian=(new URLSearchParams(location.search).get('lang')||document.documentElement.lang||'en').toLowerCase().startsWith('it');
  toolHint.className='tool-hint';toolHint.setAttribute('aria-label',hintItalian?text("SWIPE_BROWSE", "スワイプで道具を選べます"):text("SWIPE_TOOLS", "左右にスワイプして道具を選ぶ"));
  mountPlayableMarkup(toolHint, '<span>'+(hintItalian?escapeCopy(text("SWIPE_HINT", "スワイプで道具を選ぶ")):escapeCopy(text("SWIPE_HINT", "スワイプで道具を選ぶ")))+'</span><svg viewBox="0 0 24 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 8h20M6 3 2 8l4 5M18 3l4 5-4 5"/></svg>');
  tools.append(toolHint);
  function updateToolScrollHint(){
    toolHint.hidden=toolScroll.scrollWidth<=toolScroll.clientWidth+1;
    if(!toolHint.hidden&&!dropButton.classList.contains('hidden')){
      const hint=toolHint.getBoundingClientRect(),drop=dropButton.getBoundingClientRect();
      if(hint.left<drop.right+8&&hint.right>drop.left-8&&hint.top<drop.bottom+4&&hint.bottom>drop.top-4)toolHint.hidden=true;
    }
  }
  requestAnimationFrame(updateToolScrollHint);document.fonts?.ready?.then(updateToolScrollHint);
  function positionDropButton(){
    const bounds=tools.getBoundingClientRect(),hold=root.querySelector('[data-tool="Hold"]').getBoundingClientRect(),half=(dropButton.offsetWidth||64)/2;
    dropButton.style.left=Math.max(half+4,Math.min(bounds.width-half-4,hold.left+hold.width/2-bounds.left))+'px';
    updateToolScrollHint();
  }
  toolScroll.addEventListener('scroll',positionDropButton,{passive:true});
  window.addEventListener('resize',positionDropButton);

  function anchor(s,w,h){const r=Math.min(w*.22,h*.16);s.x=.5+s.u*r/w;s.top=.40-Math.sqrt(Math.max(0,1-s.u*s.u))*r/h;}
  function init(){
    const w=canvas.clientWidth||390,h=canvas.clientHeight||598;
    fragments=[];particles=[];dropButton.classList.add('hidden');
    strands=Array.from({length:170},(_,i)=>{
      const s={u:2*i/169-1,dx:0,dy:0,v:0,vy:0,held:false,curveSpan:1,dye:[],growRemaining:0,wet:0};
      anchor(s,w,h);s.len=.65-s.top+Math.random()*.015;return s;
    });
  }
  function size(){let d=Math.min(devicePixelRatio||1,2),w=canvas.clientWidth,h=canvas.clientHeight;if(canvas.width!==w*d||canvas.height!==h*d){canvas.width=w*d;canvas.height=h*d;}ctx.setTransform(d,0,0,d,0,0);return [w,h];}
  const bend=t=>3*(1-t)*(1-t)*t*.1+3*(1-t)*t*t*.65+t*t*t;
  function strandBend(s,t){const span=s.curveSpan||1;return bend(t*span)/bend(span);}
  function strandPoint(s,t,w,h){const k=strandBend(s,t);return [(s.x+s.dx*k)*w,(s.top+s.len*t+s.dy*k)*h];}
  function traceStrand(s,from,to,w,h){
    const steps=Math.max(2,Math.ceil((to-from)*48));
    ctx.beginPath();
    for(let i=0;i<=steps;i++){const q=strandPoint(s,from+(to-from)*i/steps,w,h);if(i)ctx.lineTo(...q);else ctx.moveTo(...q);}
    ctx.stroke();
  }
  function shadeAt(s,distance){const band=s.dye.find(b=>distance>=b.from&&distance<=b.to);return band?band.color:'#fafafa';}
  // Color belongs to a material interval, not a fixed percentage of the hair.
  // Growth inserts white material before every interval without resampling it.
  function paintBand(s,from,to,shade){
    from=Math.max(0,from);to=Math.min(s.len,to);if(to<=from)return;
    const bands=[];
    for(const band of s.dye){
      if(band.to<=from||band.from>=to)bands.push(band);
      else{
        if(band.from<from)bands.push({...band,to:from});
        if(band.to>to)bands.push({...band,from:to});
      }
    }
    bands.push({from,to,color:shade});bands.sort((a,b)=>a.from-b.from);
    s.dye=[];
    for(const band of bands){const previous=s.dye[s.dye.length-1];if(previous&&previous.color===band.color&&band.from<=previous.to+.00001)previous.to=Math.max(previous.to,band.to);else s.dye.push(band);}
  }
  function growStrand(s,amount){
    if(amount<=0)return;
    s.len+=amount;
    for(const band of s.dye){band.from+=amount;band.to+=amount;}
  }
  function growAll(amount=.14){for(const s of strands)s.growRemaining+=amount;}
  function draw(){
    const [w,h]=size();ctx.clearRect(0,0,w,h);ctx.strokeStyle='#f8f8f8';ctx.lineWidth=Math.max(2,w*.006);ctx.lineCap='round';ctx.lineJoin='round';ctx.beginPath();ctx.arc(w*.5,h*.40,Math.min(w*.22,h*.16),0,Math.PI*2);ctx.stroke();ctx.beginPath();ctx.moveTo(w*.16,h*.71);ctx.lineTo(w*.5,h*.62);ctx.lineTo(w*.84,h*.71);ctx.stroke();
    for(const f of fragments){
      ctx.save();ctx.translate((f.cx+f.x)*w,(f.cy+f.y)*h);ctx.rotate(f.angle);ctx.globalAlpha=Math.min(1,Math.max(0,(2.5-f.age)*2));ctx.lineWidth=Math.max(2.7,w*.0061);
      for(let i=1;i<f.points.length;i++){const a=f.points[i-1],b=f.points[i];ctx.strokeStyle=b.color;ctx.beginPath();ctx.moveTo((a.x-f.cx)*w,(a.y-f.cy)*h);ctx.lineTo((b.x-f.cx)*w,(b.y-f.cy)*h);ctx.stroke();}ctx.restore();
    }
    for(const s of strands){
      anchor(s,w,h);ctx.lineWidth=Math.max(2.9,w*.0065);ctx.strokeStyle='#fafafa';traceStrand(s,0,1,w,h);
      for(const band of s.dye){ctx.strokeStyle=band.color;traceStrand(s,band.from/s.len,Math.min(1,band.to/s.len),w,h);}
      if(s.wet>.01){ctx.save();ctx.globalAlpha=s.wet*.32;ctx.strokeStyle='#70c8f0';traceStrand(s,0,1,w,h);ctx.restore();}
    }
    for(const p of particles){
      ctx.save();ctx.globalAlpha=Math.max(0,1-p.age/p.life);ctx.lineWidth=1.4;ctx.strokeStyle=p.kind==='air'?'#f7ebd4':'#b4eaff';
      if(p.kind==='drop'){ctx.beginPath();ctx.moveTo(p.x*w,p.y*h);ctx.lineTo((p.x-p.vx*.035)*w,(p.y-p.vy*.035)*h);ctx.stroke();}
      else if(p.kind==='bubble'){ctx.fillStyle='#dff6ff';ctx.globalAlpha*=.75;ctx.beginPath();ctx.arc(p.x*w,p.y*h,p.r*w,0,Math.PI*2);ctx.fill();ctx.globalAlpha*=1.2;ctx.stroke();}
      else{ctx.beginPath();ctx.moveTo(p.x*w,p.y*h);ctx.quadraticCurveTo((p.x+.025)*w,(p.y+.003)*h,(p.x+.06)*w,(p.y+.015)*h);ctx.stroke();}ctx.restore();
    }
    if(drag&&last&&(tool==='Wash'||tool==='Blow'))drawTool(last,w,h);
  }
  // The tool follows the brush point; the water / air reaches the strands there.
  function drawTool(p,w,h){
    ctx.save();ctx.translate(p.x*w,p.y*h);ctx.lineCap='round';ctx.lineJoin='round';
    if(tool==='Wash'){
      ctx.translate(23,-52);ctx.rotate(.35);ctx.lineWidth=7;ctx.strokeStyle='#a8b9c6';ctx.beginPath();ctx.moveTo(0,-24);ctx.lineTo(0,-3);ctx.stroke();
      ctx.fillStyle='#e6f3ff';ctx.strokeStyle='#7fa9c3';ctx.lineWidth=2;ctx.beginPath();ctx.roundRect(-18,-7,36,13,6);ctx.fill();ctx.stroke();ctx.fillStyle='#4d7b9a';for(let i=-12;i<=12;i+=6)ctx.fillRect(i-1,2,2,2);
    }else{
      ctx.translate(43,19);ctx.rotate(.35);ctx.fillStyle='#ffd59a';ctx.strokeStyle='#f5f2ec';ctx.lineWidth=2;ctx.beginPath();ctx.roundRect(-12,-14,42,28,12);ctx.fill();ctx.stroke();ctx.fillStyle='#eeeeee';ctx.fillRect(-26,-9,17,18);ctx.fillStyle='#efab77';ctx.beginPath();ctx.roundRect(8,7,12,29,5);ctx.fill();ctx.stroke();ctx.strokeStyle='#8e633e';for(let x=14;x<=24;x+=4){ctx.beginPath();ctx.moveTo(x,-7);ctx.lineTo(x,7);ctx.stroke();}
    }ctx.restore();
  }
  let effectBudget=0;
  function applyCareTool(p,dt){
    const w=canvas.clientWidth||390,h=canvas.clientHeight||598,radius=([.055,.085,.12][brush]+(tool==='Blow'?.035:0))*w,step=dt*60;
    let touching=false;
    for(const s of strands){
      const hit=nearestPoint(s,p,w,h);if(hit.closest>radius)continue;touching=true;
      const strength=1-hit.closest/radius;
      if(tool==='Wash'){
        s.wet=Math.min(1,s.wet+dt*1.8*(.3+strength));
        if(!s.held){s.v*=Math.pow(.94,step);s.vy+=.00010*strength*step;}
      }else{
        s.wet=Math.max(0,s.wet-dt*1.6*(.3+strength));
        if(!s.held){s.v=Math.max(-.016,s.v-.0016*strength*step);s.vy=Math.max(-.012,s.vy-.0005*strength*step);}
      }
    }
    effectBudget+=dt*(tool==='Wash'?65:25);
    while(effectBudget>=1){
      effectBudget-=1;
      if(tool==='Wash'){
        particles.push({kind:'drop',x:p.x+.055+(Math.random()-.5)*.06,y:p.y-.08,vx:-.06+(Math.random()-.5)*.08,vy:.38+Math.random()*.20,age:0,life:.55+Math.random()*.2});
        if(touching&&Math.random()<.34)particles.push({kind:'bubble',x:p.x+(Math.random()-.5)*radius*2/w,y:p.y+(Math.random()-.5)*radius/h,vx:(Math.random()-.5)*.014,vy:-.025,age:0,life:.8+Math.random()*.7,r:.003+Math.random()*.006});
      }else particles.push({kind:'air',x:p.x+.03,y:p.y+(Math.random()-.5)*.09,vx:-.45,vy:-.04,age:0,life:.32+Math.random()*.12});
    }
    if(particles.length>200)particles.splice(0,particles.length-200);
  }
  // One quiet, continuous texture per gesture, rather than a sound per strand.
  let audioContext=null,careAudio=null,noiseBuffer=null;

  let scissorSnip=null,snipNoise=null,snipPlayedThisStroke=false;
  function stopScissorSnip(){
    const sound=scissorSnip;if(!sound)return;scissorSnip=null;
    try{sound.source.stop();}catch(_){}
    sound.source.disconnect();sound.filter.disconnect();sound.gain.disconnect();
  }
  function playScissorSnip(){
    if(snipPlayedThisStroke||!drag||tool!=='Scissors'||!active||paused||document.hidden||!audioContext||audioContext.state==='closed')return;
    snipPlayedThisStroke=true;
    try{
      stopScissorSnip();
      if(!snipNoise){snipNoise=audioContext.createBuffer(1,Math.floor(audioContext.sampleRate*.095),audioContext.sampleRate);const samples=snipNoise.getChannelData(0);for(let i=0;i<samples.length;i++)samples[i]=Math.random()*2-1;}
      const source=audioContext.createBufferSource(),filter=audioContext.createBiquadFilter(),gain=audioContext.createGain(),t=audioContext.currentTime;
      source.buffer=snipNoise;filter.type='bandpass';filter.frequency.value=2400;filter.Q.value=.8;
      gain.gain.setValueAtTime(.001,t);gain.gain.linearRampToValueAtTime(.10,t+.003);gain.gain.exponentialRampToValueAtTime(.001,t+.027);gain.gain.linearRampToValueAtTime(.075,t+.037);gain.gain.exponentialRampToValueAtTime(.001,t+.085);
      source.connect(filter).connect(gain).connect(audioContext.destination);scissorSnip={source,filter,gain};
      source.onended=()=>{if(scissorSnip?.source===source)scissorSnip=null;source.disconnect();filter.disconnect();gain.disconnect();};
      source.start(t);source.stop(t+.09);
    }catch(_){stopScissorSnip();}
  }

  function startCareAudio(){
    if(tool==='Scissors'){try{audioContext??=new (window.AudioContext||window.webkitAudioContext)();audioContext.resume().catch(stopScissorSnip);}catch(_){}return;}
    if(tool!=='Wash'&&tool!=='Blow')return;
    try{
      audioContext??=new (window.AudioContext||window.webkitAudioContext)();audioContext.resume().catch(()=>{});
      if(!noiseBuffer){noiseBuffer=audioContext.createBuffer(1,audioContext.sampleRate*2,audioContext.sampleRate);const samples=noiseBuffer.getChannelData(0);for(let i=0;i<samples.length;i++)samples[i]=Math.random()*2-1;}
      stopCareAudio();const source=audioContext.createBufferSource(),filter=audioContext.createBiquadFilter(),gain=audioContext.createGain();source.buffer=noiseBuffer;source.loop=true;filter.type=tool==='Wash'?'bandpass':'lowpass';filter.frequency.value=tool==='Wash'?2800:680;filter.Q.value=.6;gain.gain.setValueAtTime(0,audioContext.currentTime);gain.gain.linearRampToValueAtTime(tool==='Wash'?.055:.075,audioContext.currentTime+.12);source.connect(filter).connect(gain).connect(audioContext.destination);source.start();careAudio={source,gain};
    }catch{/* The visual tools remain usable when audio is unavailable. */}
  }
  function stopCareAudio(){if(!careAudio||!audioContext)return;const {source,gain}=careAudio;careAudio=null;gain.gain.cancelScheduledValues(audioContext.currentTime);gain.gain.setTargetAtTime(0,audioContext.currentTime,.025);try{source.stop(audioContext.currentTime+.15);}catch{}}
  let lastTick=0;
  function tick(now){
    const dt=Math.min(.034,Math.max(0,(now-(lastTick||now))/1000));lastTick=now;
    if(active&&!paused&&!document.hidden){
      const step=dt*60;
      if(drag&&last&&(tool==='Wash'||tool==='Blow'))applyCareTool(last,dt);
      for(const s of strands){
        // A click regrows every strand; holding the selected tool continues growth.
        if(drag&&tool==='Regrow')s.growRemaining=Math.max(s.growRemaining,.02);
        if(s.growRemaining>0){const added=Math.min(s.growRemaining,.14*dt);growStrand(s,added);s.growRemaining-=added;}
        s.wet=Math.max(0,s.wet-dt*.008);
        if(s.held)continue;
        s.v+=-s.dx*.018*step;s.v*=Math.pow(.91,step);s.dx+=s.v*step;
        s.vy+=-s.dy*.018*step;s.vy*=Math.pow(.91,step);s.dy+=s.vy*step;
      }
      for(const f of fragments){f.age+=dt;f.vy+=.9*dt;f.x+=f.vx*dt;f.y+=f.vy*dt;f.angle+=f.spin*dt;}
      fragments=fragments.filter(f=>f.age<2.5&&f.cy+f.y<1.7);
      for(const p of particles){p.age+=dt;if(p.kind==='drop')p.vy+=.6*dt;p.x+=p.vx*dt;p.y+=p.vy*dt;}
      particles=particles.filter(p=>p.age<p.life);
      draw();
    }
    requestAnimationFrame(tick);
  }
  function point(e){const r=canvas.getBoundingClientRect();return {x:(e.clientX-r.left)/r.width,y:(e.clientY-r.top)/r.height};}
  function nearestPoint(s,p,w,h){
    let closest=Infinity,hitT=0,a=strandPoint(s,0,w,h);
    for(let i=1;i<=48;i++){
      const b=strandPoint(s,i/48,w,h),dx=b[0]-a[0],dy=b[1]-a[1];
      const fraction=Math.max(0,Math.min(1,((p.x*w-a[0])*dx+(p.y*h-a[1])*dy)/(dx*dx+dy*dy||1)));
      const distance=Math.hypot(a[0]+dx*fraction-p.x*w,a[1]+dy*fraction-p.y*h);
      if(distance<closest){closest=distance;hitT=(i-1+fraction)/48;}a=b;
    }
    return {closest,t:hitT};
  }
  function cutStrand(s,t,w,h){
    const oldLength=s.len,newLength=Math.max(.012,oldLength*t);
    if(oldLength-newLength<.003)return;
    const cutT=newLength/oldLength,points=[];
    for(let i=0;i<=20;i++){const sample=cutT+(1-cutT)*i/20,q=strandPoint(s,sample,w,h);points.push({x:q[0]/w,y:q[1]/h,color:shadeAt(s,oldLength*sample)});}
    const cx=points.reduce((n,p)=>n+p.x,0)/points.length,cy=points.reduce((n,p)=>n+p.y,0)/points.length;
    fragments.push({points,cx,cy,x:0,y:0,vx:(Math.random()-.5)*.055,vy:.025,angle:0,spin:(Math.random()-.5)*.8,age:0});
    if(fragments.length>420)fragments.splice(0,fragments.length-420);
    // Keep the entire attached curve in its exact pose, including held strands.
    const k=strandBend(s,cutT);s.dx*=k;s.dy*=k;s.curveSpan=(s.curveSpan||1)*cutT;s.len=newLength;
    s.dye=s.dye.filter(b=>b.from<newLength).map(b=>({...b,to:Math.min(b.to,newLength)}));
    s.v=0;s.vy=0;s.growRemaining=0;
    playScissorSnip();
  }
  function apply(p,prev){
    if(tool==='Regrow'||tool==='Wash'||tool==='Blow')return;
    const w=canvas.clientWidth||390,h=canvas.clientHeight||598,radius=[.045,.075,.115][brush]*w;
    for(const s of strands){
      anchor(s,w,h);const hit=nearestPoint(s,p,w,h);if(hit.closest>radius)continue;
      if(tool==='Scissors')cutStrand(s,hit.t,w,h);
      else if(tool==='Colors'){
        let from=null;
        for(let i=0;i<=96;i++){
          const q=strandPoint(s,i/96,w,h),inside=Math.hypot(q[0]-p.x*w,q[1]-p.y*h)<=radius;
          if(inside&&from===null)from=Math.max(0,(i-.5)/96*s.len);
          if(from!==null&&(!inside||i===96)){paintBand(s,from,Math.min(s.len,(i+.5)/96*s.len),color);from=null;}
        }
      }else if(tool==='Hand'){
        s.held=false;const delta=(p.x-(prev?.x??p.x))*1.4;s.v+=Math.max(-.025,Math.min(.025,delta))*(1-hit.closest/radius);
      }
    }
  }
  // Hold a point of the visible curve. Releasing the pointer keeps this pose pinned.
  function beginHold(p){
    held=[];const w=canvas.clientWidth||390,h=canvas.clientHeight||598,radius=[.045,.075,.115][brush]*w;
    for(const s of strands){
      anchor(s,w,h);const hit=nearestPoint(s,p,w,h);
      if(hit.closest<=radius){const k=Math.max(.08,strandBend(s,hit.t));s.held=true;s.v=0;s.vy=0;held.push({strand:s,dx:s.dx,dy:s.dy,k});}
    }
    if(held.length){dropButton.classList.remove('hidden');positionDropButton();}
  }
  function moveHold(p){if(!holdStart)return;for(const item of held){item.strand.dx=item.dx+(p.x-holdStart.x)/item.k;item.strand.dy=item.dy+(p.y-holdStart.y)/item.k;}}
  let holdStart=null;
  function endDrag(){drag=false;activePointer=null;holdStart=null;effectBudget=0;stopCareAudio();for(const item of held){item.strand.v=0;item.strand.vy=0;}held=[];}
  canvas.addEventListener('pointerdown',e=>{
    if(!active||paused||drag||e.isPrimary===false)return;
    drag=true;activePointer=e.pointerId;canvas.setPointerCapture(e.pointerId);last=point(e);guide.classList.add('hidden');
    snipPlayedThisStroke=false;startCareAudio();
    if(tool==='Hold'){holdStart=last;beginHold(last);}else apply(last,last);
  });
  canvas.addEventListener('pointermove',e=>{
    if(!drag||e.pointerId!==activePointer)return;const p=point(e);
    if(tool==='Hold')moveHold(p);
    else{const steps=Math.max(1,Math.ceil(Math.hypot(p.x-last.x,p.y-last.y)/.012));for(let i=1;i<=steps;i++)apply({x:last.x+(p.x-last.x)*i/steps,y:last.y+(p.y-last.y)*i/steps},last);}last=p;
  });
  canvas.addEventListener('pointerup',e=>{if(e.pointerId===activePointer)endDrag()});
  canvas.addEventListener('pointercancel',e=>{if(e.pointerId===activePointer)endDrag()});
  canvas.addEventListener('lostpointercapture',e=>{if(e.pointerId===activePointer)endDrag()});
  root.querySelector('.tools').addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b)return;endDrag();
    if(b.dataset.action==='drop'){
      for(const s of strands){s.held=false;s.v=0;s.vy=0;}
      dropButton.classList.add('hidden');draw();return;
    }
    tool=b.dataset.tool;
    dropButton.classList.toggle('hidden',tool!=='Hold'&&!strands.some(s=>s.held));
    root.querySelectorAll('[data-tool]').forEach(x=>x.classList.toggle('active',x===b));palette.classList.toggle('hidden',tool!=='Colors');guide.classList.add('hidden');
    if(tool==='Regrow')growAll();
    positionDropButton();
  });
  root.querySelector('.reset').onclick=()=>{endDrag();init();palette.classList.add('hidden');draw()};root.querySelector('.brush').onclick=e=>{brush=(brush+1)%3;e.currentTarget.textContent=text("BRUSH", "ブラシ：")+['S','M','L'][brush]};root.querySelector('.pause').onclick=e=>{paused=!paused;if(paused){endDrag();stopScissorSnip();}e.currentTarget.textContent=paused?text("RESUME", "再開"):text("PAUSE", "一時停止")};
  document.addEventListener('visibilitychange',()=>{if(document.hidden){endDrag();stopScissorSnip();}});window.addEventListener('pagehide',endDrag);window.addEventListener('pagehide',()=>{stopScissorSnip();audioContext?.close().catch(()=>{});});
  window.addEventListener('message',e=>{if(e.source===parent&&e.data?.type==='playable-active'){active=!!e.data.active;if(!active){endDrag();stopScissorSnip();}draw()}});init();draw();requestAnimationFrame(tick);
})();

// Batch 3 UI refinement — 2026-11-16
// Local fonts and explicit per-game layout rules; no gameplay or host mutations.
(() => {
  const uiStyle=document.createElement('style');
  uiStyle.dataset.batch3Ui='20261116';
  uiStyle.textContent="\n@font-face{font-family:UIBody;src:url('./assets/ui/Poppins-Regular.woff2') format('woff2');font-weight:400;font-style:normal;font-display:swap}\n@font-face{font-family:UIBody;src:url('./assets/ui/Poppins-Bold.woff2') format('woff2');font-weight:600 900;font-style:normal;font-display:swap}\nhtml,body,#root{font-family:UIBody,system-ui,sans-serif;-webkit-text-size-adjust:100%}\nbutton{font-family:UIBody,system-ui,sans-serif;font-size:16px;font-weight:700;line-height:1.3;min-height:44px}\nbutton:focus-visible{outline:3px solid currentColor;outline-offset:4px}\nbutton:disabled{opacity:.55}\n[hidden]{display:none!important}\n.guide{font-size:18px;line-height:1.4;text-wrap:balance}\n.hud{top:30px;left:30px;right:30px;font-size:28px;line-height:1.2;font-variant-numeric:tabular-nums}\n.hud.center{justify-content:center}\n.bottom{bottom:50px;left:30px;right:30px;gap:10px}\n.bottom .capability{min-height:44px;padding:10px 14px;font-size:14px;line-height:1.25;white-space:normal}\n.status{font-size:13px;line-height:1.4;bottom:108px;text-wrap:balance}\n.pill{font-size:16px;line-height:1.3;min-height:44px;padding:11px 22px}\n.modal{padding:30px 30px 50px}\n.result{max-height:100%;overflow-y:auto;padding:28px 22px}\n.result h2{font-family:Playful,UIBody,sans-serif;font-size:24px;line-height:1.25;text-wrap:balance;overflow-wrap:anywhere}\n.result p{font-size:15px;line-height:1.6;overflow-wrap:anywhere}\n.result .value{line-height:1.2;overflow-wrap:anywhere}\n.smallcaps{font-size:12px;letter-spacing:1.4px;line-height:1.4}\n\n.top{top:30px;left:30px;right:30px;gap:8px}\n.top button{min-height:44px;padding:9px 13px;font:700 14px/1.3 UIBody,system-ui,sans-serif}\n.guide{top:24%;left:30px;right:30px;width:auto;font:700 18px/1.4 UIBody,system-ui,sans-serif}\n.tools button{font:700 14px/1.3 UIBody,system-ui,sans-serif;min-height:44px;padding:9px 11px}\n.tool-row{gap:6px}\n.palette{top:90px;left:30px;width:min(245px,calc(100% - 60px));font-family:UIBody,system-ui,sans-serif}\n.palette-head{font-size:16px}.palette .done{font-size:14px;min-height:40px}\n.brightness-label{font-size:13px}.drop{min-height:44px!important}\n@media(max-width:350px){.tools{left:25px;right:25px}.tools button{padding:9px 8px}.top button{padding:9px 10px}}\n";
  document.head.append(uiStyle);
})();

});
