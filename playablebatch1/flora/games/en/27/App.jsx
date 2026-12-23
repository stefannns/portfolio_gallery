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
// Editable game logic recovered from the current application; third-party library code is imported, not embedded.

window.GuardianCoverConfig = {
  enabled: !0,
  layout: {
    contentOffsetY: -12
  },
  input: {
    dragThreshold: 8
  },
  appearance: {
    light: "#20204b",
    mid: "#111333",
    dark: "#080a1d",
    textureOpacity: 0.19
  },
  title: {
    intro: "Discover Your",
    lines: ["Guardian", "animaL"],
    breathSeconds: 4.5
  },
  startLabel: "Tap to Start",
  seal: {
    src: "assets/cover-pangolin-v3.webp",
    imageBox: {
      x: 330,
      y: 146,
      width: 565,
      height: 1060
    },
    viewBox: "330 146 565 1060",
    opacity: 0.3,
    breathSeconds: 3.8,
    follow: {
      enabled: !0,
      radius: 175,
      opacity: 0.46
    }
  },
  particles: {
    count: 16,
    interactive: !0
  },
  opening: {
    duration: 1500,
    strips: 12,
    dustCount: 18
  },
  styles: String.raw`.cover:before{content:'';position:absolute;inset:0;pointer-events:none;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='200' height='200'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.65' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='.28'/%3E%3C/svg%3E");mix-blend-mode:multiply;opacity:.4;border-radius:inherit}
.cover{position:absolute;inset:0;z-index:4;display:flex;flex-direction:column;align-items:center;justify-content:center;width:100%;padding:40px 27px 36px 37px;color:#c7a168;background:linear-gradient(90deg,#150c0899,#8c573933 5%,#140c0b77 8%,transparent 13%,#a76e4222 49%,#13090655),radial-gradient(ellipse at 30% 20%,#67432d,#45291c 50%,#301b13);border:1px solid #25140d;border-radius:4px 9px 9px 4px;box-shadow:inset 0 0 2px 2px #b8854733,inset 6px 0 10px #0b0709bb,inset -3px 0 6px #180b0799,4px 2px 5px #0006;transform-origin:0 50%;backface-visibility:hidden;transform:rotateY(0);transition:transform 1.15s cubic-bezier(.4,.05,.2,1),filter 1.15s;user-select:none}
.cover:after{content:'';position:absolute;inset:18px 17px 18px 27px;border:1px solid #ac804655;outline:1px solid #ac804629;outline-offset:-6px;border-radius:1px;pointer-events:none;box-shadow:0 1px 0 #0b0606aa,inset 0 1px 0 #120906}
.corner{position:absolute;color:#b58b54;font-size:33px;font-weight:400;opacity:.8;text-shadow:0 2px 1px #170b08}
.tl{top:21px;left:31px}
.tr{top:21px;right:23px;transform:rotate(90deg)}
.bl{bottom:21px;left:31px;transform:rotate(-90deg)}
.br{bottom:21px;right:23px;transform:rotate(180deg)}
.cover-kicker{font-size:10px;letter-spacing:.28em;text-transform:uppercase;margin:15px 0 28px;text-shadow:0 1px 1px #130704}
.cover-title{margin:0;font-size:clamp(33px,8.2vw,43px);font-weight:400;letter-spacing:.025em;line-height:1.14;text-align:center;text-shadow:0 2px 1px #160a05,0 -1px 0 #f2ce9026}
.cover-title span{display:block;font-size:20px;font-style:italic;letter-spacing:0;margin:5px 0 7px;color:#ab8656}
.seal{width:145px;height:145px;margin:28px 0 24px;color:#b68c50;filter:drop-shadow(0 2px 1px #1e1009)}
.cover-subtitle{font-size:13px;font-style:italic;color:#b3976e;margin:0 0 34px;line-height:1.5}
.open-hint{font-size:10px;text-transform:uppercase;letter-spacing:.2em;color:#c3a87c;border-top:1px solid #aa804c55;padding-top:18px}
.book[data-state=opening] .cover,.book[data-state=question] .cover,.book[data-state=turning] .cover,.book[data-state=sample] .cover{transform:rotateY(-160deg);filter:brightness(.5);pointer-events:none}
@media(max-height:690px){.seal{width:110px;height:110px;margin:20px 0}
.cover-kicker{margin-bottom:20px}
.cover-subtitle{margin-bottom:22px}
}
.cover{border:0;border-radius:0;box-shadow:inset 9px 0 20px #000a;gap:0;padding:calc(54px + env(safe-area-inset-top)) calc(30px + env(safe-area-inset-right)) calc(50px + env(safe-area-inset-bottom)) calc(30px + env(safe-area-inset-left));color:#c9cbd0;background:linear-gradient(90deg,#000a,#34477a15 4%,#0009 7%,transparent 12%,#0000 65%,#0006),radial-gradient(ellipse at 35% 20%,var(--cover-light),var(--cover-mid) 56%,var(--cover-dark))}
.cover:before{opacity:.48;mix-blend-mode:soft-light;background-size:180px 180px;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180' viewBox='0 0 180 180'%3E%3Cfilter id='leather' x='0' y='0' width='100%25' height='100%25'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.19 .25' numOctaves='3' seed='17' stitchTiles='stitch' result='grain'/%3E%3CfeDiffuseLighting in='grain' surfaceScale='2.8' diffuseConstant='1.05' lighting-color='%23ffffff' result='relief'%3E%3CfeDistantLight azimuth='225' elevation='42'/%3E%3C/feDiffuseLighting%3E%3CfeComponentTransfer in='relief'%3E%3CfeFuncR type='gamma' amplitude='1' exponent='1.5' offset='-.09'/%3E%3CfeFuncG type='gamma' amplitude='1' exponent='1.5' offset='-.09'/%3E%3CfeFuncB type='gamma' amplitude='1' exponent='1.5' offset='-.09'/%3E%3C/feComponentTransfer%3E%3C/filter%3E%3Crect width='180' height='180' filter='url(%23leather)'/%3E%3C/svg%3E")}
.cover:before{opacity:var(--leather-opacity);background-size:125px 125px}
.cover:after{inset:18px;border-color:#a6a9af38;outline-color:#a6a9af20;outline-offset:-5px;box-shadow:0 1px 0 #000,inset 0 1px 0 #000}
.corner{display:none}
.cover-title{font-family:Baskerville,'Palatino Linotype',Palatino,Georgia,serif;font-size:clamp(43px,11vw,76px);font-weight:400;line-height:1.08;max-width:640px;letter-spacing:.005em;color:#d4d6db;text-shadow:0 2px 2px #000,0 -1px 0 #ffffff55}
.cover-title span{font-family:inherit;font-size:.49em;font-style:italic;color:#bfc2c9;margin:0 0 20px;letter-spacing:.035em}
.seal{width:clamp(155px,45vw,225px);height:clamp(155px,45vw,225px);margin:30px 0 0;flex-shrink:0;filter:drop-shadow(0 2px 1px #000);color:#9fa4ae}
.open-hint{position:absolute;bottom:calc(100px + env(safe-area-inset-bottom));font-size:11px;padding-top:16px;letter-spacing:.18em;color:#bfc3ca;border-top-color:#a2a7b03d}
@media(max-height:650px){.cover-title{font-size:42px}
.seal{width:120px;height:120px;margin-top:20px}
.open-hint{bottom:60px}
}
.cover-leaf{position:absolute;inset:0;z-index:5;transform-style:preserve-3d;transform-origin:0 50%;transition:transform 1.5s cubic-bezier(.42,.02,.18,1);pointer-events:none}
.cover-leaf .cover{pointer-events:auto;transform:translateZ(3px)!important;filter:none!important;transition:none;backface-visibility:hidden}
.cover-lining{position:absolute;inset:0;transform:rotateY(180deg) translateZ(3px);backface-visibility:hidden;background:linear-gradient(90deg,#342b2077,transparent 12%,#fff3 70%,#39281855),repeating-linear-gradient(35deg,#b6a4870c 0 1px,transparent 1px 5px),#cbbb9c;box-shadow:inset 0 0 0 12px #1b1b1c,inset 0 0 0 14px #5c5549,inset 0 0 65px #55432680}
.cover-edge{position:absolute;top:0;bottom:0;right:-3px;width:6px;transform:rotateY(90deg);background:linear-gradient(90deg,#111,#787570 45%,#282727);backface-visibility:visible}
.book:not([data-state=closed]) .cover-leaf{transform:rotateY(-168deg)}
.book:not([data-state=closed]) .cover-leaf .cover{pointer-events:none}
.opening-shadow{position:absolute;inset:0;z-index:4;background:linear-gradient(90deg,#0009,#0006 45%,transparent 100%);pointer-events:none;opacity:0;transform-origin:left center}
.book[data-state=opening] .opening-shadow{animation:coverShadow 1.5s ease-out both}
.magic-dust{position:absolute;inset:0;z-index:7;overflow:hidden;pointer-events:none}
.magic-dust i{position:absolute;width:3px;height:3px;left:var(--x);top:var(--y);border-radius:50%;background:#e9e2c9;box-shadow:0 0 6px #efe2b6a0;opacity:0;pointer-events:none}
.book[data-state=opening] .magic-dust i{animation:bookDust 1.05s var(--delay) ease-out both}
@keyframes coverShadow{0%{opacity:1;transform:scaleX(1)}35%{opacity:.8;transform:scaleX(.7)}75%{opacity:.35;transform:scaleX(.12)}100%{opacity:0;transform:scaleX(.03)}}
@keyframes bookDust{0%{opacity:0;transform:translate(0,15px) scale(.5)}23%{opacity:.62}100%{opacity:0;transform:translate(var(--dx),var(--dy)) scale(.15)}}
@media(prefers-reduced-motion:reduce){.cover-leaf{transition:none}
.opening-shadow,.magic-dust{display:none}
}
.binding-art{position:absolute;inset:0;width:100%;height:100%;color:#a8acb4;opacity:.37;stroke-width:.8;pointer-events:none;filter:drop-shadow(0 1px 0 #000)}
.soft-cover{position:absolute;inset:0;z-index:6;transform-style:preserve-3d;pointer-events:none}
.soft-joint{position:absolute;top:0;height:100%;transform-origin:left center;transform-style:preserve-3d}
.soft-face{position:absolute;inset:0;overflow:hidden;backface-visibility:hidden;transform:translateZ(.5px)}
.soft-face .cover{transform:none!important;filter:none!important;pointer-events:none}
.soft-back{position:absolute;inset:0;backface-visibility:hidden;transform:rotateY(180deg);background:linear-gradient(90deg,#a99676,#c7b898 55%,#bcaa87);border-block:10px solid #1c1d1f}
.book[data-state=opening]:has(.soft-cover) .cover-leaf{visibility:hidden}
@media(prefers-reduced-motion:reduce){.soft-cover{display:none}
}
.cover-title{width:100%;max-width:44rem;font-family:Didot,'Bodoni 72','Bodoni MT',Baskerville,serif;font-size:clamp(2.5rem,12vw,6rem);font-weight:400;line-height:.94;letter-spacing:-.045em;text-transform:uppercase;color:#d9dadd;text-shadow:0 1px 1px #000,0 -1px 0 #fff5;font-kerning:normal}
.cover-title span{font-family:Baskerville,Georgia,serif;font-size:.23em;font-style:normal;letter-spacing:.22em;color:#b9bcc2;margin:0 0 1.65rem}
.cover-title .title-line{display:block;font:inherit;font-family:'Guardian Cinzel',Georgia,serif;line-height:.8;letter-spacing:inherit;color:inherit;margin:0;text-transform:none}
.cover-title .title-line:last-child{font-size:1.19em;margin-top:-.06em;letter-spacing:-.025em}
.cover-title .initial{display:inline;font:inherit;margin:0;color:inherit;letter-spacing:inherit;transform:none}
.seal{margin-top:2.25rem}
.binding-art{opacity:.48;stroke-width:.65}
.open-hint{font-family:'Guardian Cinzel',Georgia,serif;font-size:1rem;letter-spacing:.16em;border:0;padding:1rem 1.8rem;text-transform:lowercase}
.open-hint:before,.open-hint:after{content:'✦';position:absolute;top:50%;transform:translateY(-50%);font-size:.65rem;color:#898c94}
.open-hint:before{left:0}
.open-hint:after{right:0}
@media(max-height:650px){.cover-title{font-size:clamp(2.4rem,10vw,4rem)}
.cover-title span{margin-bottom:1.1rem}
.seal{margin-top:1.5rem}
}
.cover-title>span:first-child{font-family:'Snell Roundhand','Apple Chancery','URW Chancery L',cursive;font-size:.79em;font-weight:400;font-style:italic;text-transform:none;letter-spacing:-.025em;line-height:1.14;margin:0 0 .18em;color:#d2d4db}
.title-wrap{position:relative;width:100%;max-width:44rem;flex-shrink:0}
.cover>.title-wrap,.cover>.seal,.cover>.open-hint{translate:0 var(--cover-content-offset-y,-12px)}
.cover>.title-wrap{translate:0 calc(var(--cover-content-offset-y,-12px) - 16px);scale:1.21}
.cover>.open-hint{translate:0 calc(var(--cover-content-offset-y,-12px) - 18px)}
.cover>.seal{translate:0 var(--cover-content-offset-y,-12px)}
.medieval-knot{transform-box:fill-box;transform-origin:center;transform:scale(1.1)}
.title-wrap.trace-ready>.cover-title{opacity:0}
.title-trace{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none}
.title-trace .trace-base{fill:#d9dadd;stroke:none}
.title-trace .trace-light{fill:none;stroke:#cceeff;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:13 247;opacity:.9;filter:drop-shadow(0 0 2px #96d7ff) drop-shadow(0 0 6px #63afffc0)}
.title-trace .trace-light{display:none}
.book[data-state=closed] .title-trace{animation:titleColdBreath var(--title-period,4.5s) ease-in-out infinite}
@keyframes titleColdBreath{0%,100%{filter:drop-shadow(0 0 2px #a2d5ff20) drop-shadow(0 0 8px #72b7ff10)}50%{filter:drop-shadow(0 0 4px #c6eaff90) drop-shadow(0 0 12px #82bfff65)}}
@keyframes edgeTrace{from{stroke-dashoffset:0}to{stroke-dashoffset:-260}}
@keyframes foilGlimmer{0%,100%{opacity:.68}50%{opacity:1}}
@media(prefers-reduced-motion:reduce){.title-trace .trace-light{display:none}
.book[data-state=closed] .title-trace{animation:none;filter:drop-shadow(0 0 3px #a2d5ff30)}
}
.cover-motes{position:absolute;inset:0;z-index:8;overflow:hidden;pointer-events:none;opacity:0;transition:opacity .45s ease}
.book[data-state=closed] .seal{animation:pangolinBreath var(--seal-period,5.6s) ease-in-out infinite}
.seal{touch-action:none;pointer-events:all;scale:1.25;transform-origin:center}
.seal-follow{opacity:0;pointer-events:none;transition:opacity .4s ease}
.book[data-state=closed] .seal.is-lit .seal-follow{opacity:var(--follow-opacity,.85)}
@keyframes pangolinBreath{0%,100%{filter:brightness(1) drop-shadow(0 0 2px #8acbff08) drop-shadow(0 0 8px #63adff00)}50%{filter:brightness(1.18) drop-shadow(0 0 6px #8acbffbb) drop-shadow(0 0 16px #63adff70)}}
@media(prefers-reduced-motion:reduce){.book[data-state=closed] .seal{animation:none}
}
.book[data-state=closed]>.cover-motes{opacity:1}
.cover-motes i{position:absolute;left:var(--x);top:var(--y);width:var(--size);height:var(--size);animation:moteDrift var(--duration) ease-in-out infinite alternate;animation-delay:var(--delay);pointer-events:none}
.cover-motes i:before{content:'';display:block;width:100%;height:100%;border-radius:50%;background:#c3eaff;box-shadow:0 0 5px 1px #86caffb0,0 0 13px 3px #539dff38;animation:moteBreath var(--breath) ease-in-out infinite;animation-delay:var(--delay)}
.book:not([data-state=closed])>.cover-motes i,.book:not([data-state=closed])>.cover-motes i:before{animation-play-state:paused}
@keyframes moteDrift{from{transform:translate3d(0,8px,0)}to{transform:translate3d(var(--drift),-26px,0)}}
@keyframes moteBreath{0%,100%{opacity:.14;transform:scale(.7)}50%{opacity:.8;transform:scale(1.15)}}
@media(prefers-reduced-motion:reduce){.cover-motes i,.cover-motes i:before{animation:none}
.cover-motes i:before{opacity:.3}
.cover-motes{transition:none}
}
`,
  markup: String.raw`<div class="cover-leaf"><div class="cover-lining" aria-hidden="true"></div><div class="cover-edge" aria-hidden="true"></div><button class="cover" id="cover" aria-label="Find your guardian animal"><h1 class="cover-title" aria-label="Discover Your Guardian Animal"><span>Discover Your</span><span class="title-line"><span class="initial">G</span>uardian</span><span class="title-line">animaL</span></h1>
<svg class="seal" viewBox="330 146 565 1060" aria-hidden="true" style="filter:drop-shadow(0 0 4px #8acbff70) drop-shadow(0 0 12px #63adff38);overflow:hidden"><defs><mask id="seal-alpha" maskUnits="userSpaceOnUse" x="330" y="146" width="565" height="1060" style="mask-type:alpha"><image href="assets/cover-pangolin-v3.webp" x="330" y="146" width="565" height="1060"/></mask><radialGradient id="seal-glow"><stop offset="0" stop-color="#c6e5ff" stop-opacity=".58"/><stop offset=".12" stop-color="#bddfff" stop-opacity=".49"/><stop offset=".3" stop-color="#b6dcff" stop-opacity=".30"/><stop offset=".5" stop-color="#afd8ff" stop-opacity=".14"/><stop offset=".7" stop-color="#a5d2ff" stop-opacity=".045"/><stop offset=".88" stop-color="#9bcaff" stop-opacity=".008"/><stop offset="1" stop-color="#9bcaff" stop-opacity="0"/></radialGradient></defs><image href="assets/cover-pangolin-v3.webp" x="330" y="146" width="565" height="1060" opacity=".3"/><g mask="url(#seal-alpha)" class="seal-follow"><circle cx="610" cy="620" r="170" fill="url(#seal-glow)"/></g></svg>
<svg class="binding-art" viewBox="0 0 400 700" preserveAspectRatio="none" aria-hidden="true" fill="none" stroke="currentColor"><path d="M32 110V32h66M302 32h66v78M32 590v78h66M302 668h66v-78"/><g class="medieval-knot" stroke-width="1.15" stroke-linejoin="round"><circle cx="200" cy="73" r="16" opacity=".5"/><path d="M200 49C185 63 185 81 200 84C215 81 215 63 200 49Z"/><path d="M200 49C185 63 185 81 200 84C215 81 215 63 200 49Z" transform="rotate(120 200 73)"/><path d="M200 49C185 63 185 81 200 84C215 81 215 63 200 49Z" transform="rotate(240 200 73)"/><circle cx="200" cy="73" r="2" fill="currentColor" stroke="none"/></g><path d="M51 44l1.8 8 7.2 2-7.2 2-1.8 8-1.8-8-7.2-2 7.2-2ZM349 44l1.8 8 7.2 2-7.2 2-1.8 8-1.8-8-7.2-2 7.2-2Z" fill="currentColor" stroke="none"/><g transform="translate(0 700) scale(1 -1)"><path d="M51 44l1.8 8 7.2 2-7.2 2-1.8 8-1.8-8-7.2-2 7.2-2ZM349 44l1.8 8 7.2 2-7.2 2-1.8 8-1.8-8-7.2-2 7.2-2Z" fill="currentColor" stroke="none"/></g><g class="bottom-knot" transform="translate(200 653)" stroke-width="1.05" stroke-linecap="round" stroke-linejoin="round"><path d="M-6 0L0-6L6 0L0 6Z"/><path d="M-10 0C-17-11-30-11-30-3C-30 3-22 4-21-1C-20-5-27-5-30-3C-35 0-38 2-44 0M-10 0C-17 8-25 9-30 6"/><path d="M-10 0C-17-11-30-11-30-3C-30 3-22 4-21-1C-20-5-27-5-30-3C-35 0-38 2-44 0M-10 0C-17 8-25 9-30 6" transform="scale(-1 1)"/><circle cx="0" cy="0" r="1.2" fill="currentColor" stroke="none"/></g><circle cx="200" cy="104" r="2"/></svg>
<span class="open-hint">Tap to Start</span></button></div>
<div class="opening-shadow" aria-hidden="true"></div><div class="magic-dust" id="dust" aria-hidden="true"></div>
<div class="cover-motes" id="cover-motes" aria-hidden="true"></div>
`
};
(function (e) {
  "use strict";

  function t(r, o, i) {
    if (r <= 0) return 0;
    if (r >= 1) return o === 0 ? -168 : 0;
    if (o === 0) {
      let s = Math.max(0, (r - 0.13) / 0.87);
      return -168 * (s * s * (3 - 2 * s));
    }
    let l = 0.2 * (1 - o / (i - 1));
    let a = Math.max(0, (r - l) / (1 - l));
    return -7 * Math.sin(Math.PI * a) ** 1.5;
  }
  function n({
    host: r,
    config: o,
    onState: i = () => {},
    onStart: l = () => {},
    onReady: a = () => {}
  }) {
    let s = () => {};
    let d = !1;
    function p() {
      var nn;
      if (s(), s = () => {}, d) return;
      if (!o || o.enabled === !1) {
        i("question");
        a();
        return;
      }
      let m = "closed";
      let h = !1;
      let w = 0;
      let k = [];
      let E = [];
      let D = new Set();
      let f = new AbortController();
      let u = matchMedia("(prefers-reduced-motion: reduce)").matches;
      function c(y, P, j) {
        y.addEventListener(P, j, {
          signal: f.signal
        });
      }
      function g(y) {
        let P = e.requestAnimationFrame(j => {
          D.delete(P);
          h || y(j);
        });
        D.add(P);
        return P;
      }
      let S = document.createElement("style");
      S.dataset.coverOwned = "style";
      S.textContent = o.styles.replaceAll("1.5s", o.opening.duration + "ms");
      document.head.append(S);
      k.push(S);
      let _ = document.createElement("template");
      playableReplaceMarkup(_.content, o.markup);
      Array.from(_.content.children).forEach(y => {
        y.dataset.coverOwned = "true";
        k.push(y);
        r.append(y);
      });
      let x = r.querySelector("#cover");
      if (!x) throw new Error("Cover markup must contain #cover");
      let M = null;
      let N = !1;
      x.style.touchAction = "none";
      c(x, "pointerdown", y => {
        y.isPrimary !== !1 && (N = !1, M = {
          id: y.pointerId,
          x: y.clientX,
          y: y.clientY
        }, y.pointerType !== "mouse" && !y.target.closest(".seal") && x.setPointerCapture(y.pointerId));
      });
      c(x, "pointermove", y => {
        var P;
        !M || M.id !== y.pointerId || Math.hypot(y.clientX - M.x, y.clientY - M.y) > (((P = o.input) == null ? void 0 : P.dragThreshold) ?? 8) && (N = !0);
      });
      c(x, "pointerup", y => {
        (M == null ? void 0 : M.id) === y.pointerId && (M = null);
      });
      c(x, "pointercancel", () => {
        M = null;
        N = !0;
      });
      c(x, "lostpointercapture", () => {
        M = null;
      });
      x.style.setProperty("--cover-light", o.appearance.light);
      x.style.setProperty("--cover-mid", o.appearance.mid);
      x.style.setProperty("--cover-dark", o.appearance.dark);
      x.style.setProperty("--leather-opacity", o.appearance.textureOpacity);
      x.style.setProperty("--title-period", o.title.breathSeconds + "s");
      x.style.setProperty("--cover-content-offset-y", (((nn = o.layout) == null ? void 0 : nn.contentOffsetY) ?? -12) + "px");
      x.style.setProperty("--seal-period", o.seal.breathSeconds + "s");
      x.style.setProperty("--follow-opacity", o.seal.follow.opacity);
      let le = x.querySelectorAll(".cover-title > span");
      le[0].textContent = o.title.intro;
      let re = o.title.lines[0].toLowerCase();
      let Ut = o.title.lines[1].toLowerCase();
      le[1].textContent = re.slice(0, -1) + re.slice(-1).toUpperCase();
      le[2].textContent = Ut.slice(0, 1).toUpperCase() + Ut.slice(1);
      x.querySelector(".open-hint").textContent = o.startLabel;
      x.setAttribute("aria-label", o.title.intro + " " + o.title.lines.join(" "));
      x.querySelectorAll(".seal image").forEach(y => {
        y.setAttribute("href", o.seal.src);
        o.seal.imageBox && Object.entries(o.seal.imageBox).forEach(([P, j]) => y.setAttribute(P, j));
      });
      x.querySelector(".seal > image").setAttribute("opacity", o.seal.opacity);
      x.querySelector(".seal-follow circle").setAttribute("r", o.seal.follow.radius);
      x.querySelector(".seal").setAttribute("viewBox", o.seal.viewBox);
      i("closed");
      let In = x.querySelector(".cover-title");
      let We = document.createElement("div");
      We.className = "title-wrap";
      In.before(We);
      We.append(In);
      let Dn = "http://www.w3.org/2000/svg";
      let be = document.createElementNS(Dn, "svg");
      be.classList.add("title-trace");
      be.setAttribute("aria-hidden", "true");
      We.append(be);
      function T() {
        let y = We.getBoundingClientRect();
        if (!y.width) return;
        be.setAttribute("viewBox", `0 0 ${y.width} ${y.height}`);
        be.replaceChildren();
        let P = document.createTreeWalker(In, NodeFilter.SHOW_TEXT);
        let j = document.createElement("canvas").getContext("2d");
        let Y;
        let ke = 0;
        for (; Y = P.nextNode();) {
          if (!Y.textContent.trim()) continue;
          let X = getComputedStyle(Y.parentElement);
          let B = document.createRange();
          B.selectNodeContents(Y);
          let F = B.getBoundingClientRect();
          let Se = X.textTransform === "uppercase" ? Y.textContent.toUpperCase() : Y.textContent;
          j.font = `${X.fontStyle} ${X.fontWeight} ${X.fontSize} ${X.fontFamily}`;
          let L = j.measureText(Se);
          let Ne = parseFloat(X.fontSize);
          let He = L.fontBoundingBoxAscent || Ne * 0.8;
          let ce = L.fontBoundingBoxDescent || Ne * 0.2;
          let Z = document.createElementNS(Dn, "text");
          Z.textContent = Se;
          Z.setAttribute("x", F.left - y.left);
          Z.setAttribute("y", F.top - y.top + (F.height - He - ce) / 2 + He);
          Z.setAttribute("textLength", F.width);
          Z.setAttribute("lengthAdjust", "spacingAndGlyphs");
          Z.style.fontFamily = X.fontFamily;
          Z.style.fontSize = X.fontSize;
          Z.style.fontWeight = X.fontWeight;
          Z.style.fontStyle = X.fontStyle;
          Z.style.letterSpacing = X.letterSpacing;
          Z.style.setProperty("--trace-delay", `${-ke++ * 1.3}s`);
          Z.classList.add("trace-base");
          be.append(Z);
          let Fn = Z.cloneNode(!0);
          Fn.setAttribute("class", "trace-light");
          be.append(Fn);
        }
        We.classList.add("trace-ready");
      }
      let U = new ResizeObserver(T);
      U.observe(We);
      E.push(() => U.disconnect());
      document.fonts.ready.then(() => {
        h || T();
      });
      let O = x.querySelector(".seal");
      let De = O.querySelector(".seal-follow circle");
      function xe(y) {
        if (m !== "closed" || y.isPrimary === !1 || !o.seal.follow.enabled) return;
        let P = O.getScreenCTM();
        if (!P) return;
        let j = new DOMPoint(y.clientX, y.clientY).matrixTransform(P.inverse());
        De.setAttribute("cx", j.x);
        De.setAttribute("cy", j.y);
        O.classList.add("is-lit");
      }
      c(O, "pointermove", xe);
      c(O, "pointerdown", y => {
        xe(y);
        y.pointerType !== "mouse" && O.setPointerCapture(y.pointerId);
      });
      for (let y of ["pointerleave", "pointercancel", "lostpointercapture"]) c(O, y, () => O.classList.remove("is-lit"));
      c(O, "pointerup", y => {
        y.pointerType !== "mouse" && O.classList.remove("is-lit");
      });
      let lt = document.getElementById("cover-motes");
      for (let y = 0; y < o.particles.count; y++) {
        let P = document.createElement("i");
        P.style.cssText = `--x:${8 + y * 37 % 84}%;--y:${9 + y * 29 % 80}%;--size:${1.5 + y % 4 * 0.5}px;--duration:${9 + y % 5 * 1.7}s;--breath:${4.8 + y % 4 * 0.9}s;--delay:${-y * 1.37}s;--drift:${(y % 2 ? 1 : -1) * (9 + y % 5 * 3)}px`;
        lt.append(P);
      }
      if (!u && o.particles.interactive) {
        let X = function (B) {
          j = 0;
          let F = ke ? Math.min(40, B - ke) / 1000 : 0.016;
          ke = B;
          let Se = !1;
          for (let L of y) {
            let Ne = Math.exp(-1.2 * F);
            L.vx = (L.vx - L.x * 0.38 * F) * Ne;
            L.vy = (L.vy - L.y * 0.38 * F) * Ne;
            L.x += L.vx * F;
            L.y += L.vy * F;
            Math.abs(L.x) + Math.abs(L.y) + Math.abs(L.vx) + Math.abs(L.vy) > 0.2 ? Se = !0 : L.x = L.y = L.vx = L.vy = 0;
            L.el.style.translate = `${L.x.toFixed(2)}px ${L.y.toFixed(2)}px`;
          }
          Se ? j = g(X) : ke = 0;
        };
        let y = Array.from(lt.children, (B, F) => ({
          el: B,
          x: 0,
          y: 0,
          vx: 0,
          vy: 0,
          spin: F % 2 ? 1 : -1,
          phase: F * 2.399
        }));
        let P = null;
        let j = 0;
        let Y = 0;
        let ke = 0;
        c(r, "pointermove", B => {
          if (B.isPrimary === !1 || m !== "closed") return;
          let F = {
            x: B.clientX,
            y: B.clientY
          };
          let Se = performance.now();
          if (!P || Se - Y > 180) {
            P = F;
            Y = Se;
            return;
          }
          let L = F.x - P.x;
          let Ne = F.y - P.y;
          let He = Math.hypot(L, Ne);
          if (Y = Se, !(He < 0.1)) {
            for (let ce of y) {
              let Z = ce.el.getBoundingClientRect();
              let Fn = Z.left + Z.width / 2;
              let Ca = Z.top + Z.height / 2;
              let _a = Math.max(0, Math.min(1, ((Fn - P.x) * L + (Ca - P.y) * Ne) / (He * He)));
              let za = Fn - P.x - L * _a;
              let Pa = Ca - P.y - Ne * _a;
              let jn = Math.hypot(za, Pa);
              let vd = Math.pow(Math.max(0, 1 - jn / 210), 1.5);
              let Na = Math.min(He, 45) * vd;
              let Ta = jn > 1 ? za / jn : Math.cos(ce.phase);
              let La = jn > 1 ? Pa / jn : Math.sin(ce.phase);
              ce.vx += Na * (L / He * 2.4 + Ta * 2.2 - La * ce.spin * 3.8);
              ce.vy += Na * (Ne / He * 2.4 + La * 2.2 + Ta * ce.spin * 3.8);
              let ri = Math.hypot(ce.vx, ce.vy);
              ri > 240 && (ce.vx *= 240 / ri, ce.vy *= 240 / ri);
            }
            P = F;
            j || (j = g(X));
          }
        });
        c(r, "pointerleave", () => {
          P = null;
        });
        c(r, "pointerdown", B => {
          B.isPrimary !== !1 && (P = {
            x: B.clientX,
            y: B.clientY
          }, Y = performance.now());
        });
        for (let B of ["pointerup", "pointercancel", "lostpointercapture"]) c(r, B, () => {
          P = null;
          Y = 0;
        });
      }
      if (!u) {
        let y = document.getElementById("dust");
        for (let P = 0; P < o.opening.dustCount; P++) {
          let j = document.createElement("i");
          j.style.cssText = `--x:${20 + P * 17 % 68}%;--y:${32 + P * 13 % 46}%;--dx:${P * 19 % 65 - 32}px;--dy:${-30 - P * 11 % 70}px;--delay:${0.12 + P % 5 * 0.06}s`;
          y.appendChild(j);
        }
      }
      function Lr() {
        var X;
        if (u) return;
        let y = o.opening.strips;
        let P = r.getBoundingClientRect();
        let j = P.width / y;
        let Y = document.createElement("div");
        Y.className = "soft-cover";
        Y.setAttribute("aria-hidden", "true");
        Y.inert = !0;
        let ke = Y;
        for (let B = 0; B < y; B++) {
          let F = document.createElement("div");
          F.className = "soft-joint";
          F.style.width = j + "px";
          F.style.left = (B ? j : 0) + "px";
          let Se = document.createElement("div");
          Se.className = "soft-face";
          Se.style.width = j + 0.6 + "px";
          let L = x.cloneNode(!0);
          L.removeAttribute("id");
          L.removeAttribute("aria-label");
          L.tabIndex = -1;
          L.inert = !0;
          L.querySelectorAll("[id]").forEach(ce => ce.removeAttribute("id"));
          L.style.cssText = x.style.cssText + `;width:${P.width}px;height:${P.height}px;left:${-B * j}px;right:auto;`;
          (X = L.querySelector(".seal")) == null || X.classList.remove("is-lit");
          Se.appendChild(L);
          F.appendChild(Se);
          let Ne = document.createElement("div");
          Ne.className = "soft-back";
          F.appendChild(Ne);
          ke.appendChild(F);
          ke = F;
          let He = Array.from({
            length: 41
          }, (ce, Z) => ({
            offset: Z / 40,
            transform: `rotateY(${t(Z / 40, B, y)}deg)`
          }));
          F.animate(He, {
            duration: o.opening.duration,
            fill: "forwards",
            easing: "linear"
          });
        }
        r.appendChild(Y);
        k.push(Y);
        return Y;
      }
      c(x, "click", y => {
        if (m !== "closed") return;
        if (N && y.detail !== 0) {
          N = !1;
          return;
        }
        l();
        let P = Lr();
        m = "opening";
        i(m);
        x.inert = !0;
        w = setTimeout(() => {
          h || (s(), m = "question", i(m), a());
        }, u ? 0 : o.opening.duration);
      });
      s = () => {
        if (!h) {
          h = !0;
          f.abort();
          clearTimeout(w);
          for (let y of D) e.cancelAnimationFrame(y);
          D.clear();
          E.forEach(y => y());
          k.forEach(y => {
            var P;
            (P = y.getAnimations) == null || P.call(y, {
              subtree: !0
            }).forEach(j => j.cancel());
            y.remove();
          });
        }
      };
    }
    p();
    return {
      reset: p,
      replace(m) {
        o = m;
        p();
      },
      destroy() {
        d = !0;
        s();
        s = () => {};
      }
    };
  }
  e.GuardianCover = {
    mount: n
  };
})(window);
(function () {
  let e = window.SoulColorData = {
    DIMENSIONS: ["S", "D", "P", "R", "E"],
    questionBank: [],
    results: Array.from({
      length: 8
    }, () => ({}))
  };
  let t = [["Which trait defines you most?", ["Courage", "Wisdom", "Loyalty", "Freedom"]], ["How do you face a challenge?", ["Dive straight in.", "Think it through, then act.", "Face it with friends.", "Trust my instincts."]], ["What makes you happiest?", ["Overcoming a big challenge.", "Relaxing with friends.", "Getting lost in something I love.", "Exploring something new."]], ["What do you bring to a relationship?", ["Loyalty and a deep bond.", "Protection and practical support.", "Love and understanding.", "Fun and room to be yourself."]], ["What helps you reach your goals?", ["Patience, focus and intuition.", "Courage and determination.", "Empathy and bringing people together.", "Adaptability and curiosity."]], ["What would you give the world?", ["Protection for those I care about.", "Courage to break new ground.", "More love and understanding.", "Joy and a fresh perspective."]]];
  let n = [[[1, -1, -1, 1, 2], [-2, -2, 0, -1, -2], [1, 2, 0, -1, 1], [-1, 0, 2, 2, -1]], [[1, -1, -1, 2, 2], [-2, -2, -1, -2, -2], [2, 2, 0, -1, 1], [-1, 1, 2, 1, -1]], [[1, -1, -1, 1, 2], [2, 1, 0, 1, 2], [-2, 0, 1, -1, -2], [0, 0, 2, 2, 0]], [[0, 2, 0, -1, 1], [1, 1, -1, -1, 1], [-1, 2, 1, -1, 0], [1, 0, 1, 2, 1]], [[-2, 0, 2, -2, -2], [1, -1, -1, 1, 2], [2, 2, 0, -1, 1], [0, 0, 2, 2, 0]], [[0, 2, 0, -1, 1], [1, -1, 1, 2, 2], [-1, 2, 1, -1, 0], [2, 1, 2, 1, 2]]];
  let r = t.map(([l, a], s) => ({
    id: "guardian-simple-" + s,
    tag: "guardian-simple-" + s,
    pair: "SDPRE",
    text: l,
    options: a.map((d, p) => ({
      id: `guardian-simple-${s}-${p}`,
      label: d,
      effect: Object.fromEntries(e.DIMENSIONS.map((m, h) => [m, n[s][p][h]]))
    }))
  }));
  e.questionBank.splice(0, e.questionBank.length, ...r);
  e.generateSession = () => r.map(l => ({
    ...l,
    options: l.options.map(a => ({
      ...a,
      effect: {
        ...a.effect
      }
    }))
  }));
  let o = [["raven", "Raven", "The Seeker of Possibility", ["Intuitive", "Imaginative", "Curious"], "You follow the question no one else thought to ask. Raven guards your imagination and your instinct for unexpected paths. Keep exploring, but give your best ideas a place to land.", "You see what could be"], ["deer", "Deer", "The Gentle Heart", ["Empathetic", "Patient", "Kind"], "You notice how people feel before they find the words. Deer guards your gentleness and the calm you offer others. Your kindness matters, and your own needs do too.", "Gentleness is your quiet power"], ["unicorn", "Unicorn", "The Keeper of Hope", ["Hopeful", "Warm", "Encouraging"], "You bring warmth to a room and help people believe good things are still possible. Unicorn guards that hopeful spark. You can lift others up without having to shine every day.", "You keep hope alive"], ["owl", "Owl", "The Clear Thinker", ["Observant", "Thoughtful", "Independent"], "You look closely, ask why, and think before choosing. Owl guards your clear judgment and love of understanding. Trust what you have learned, even when you cannot know everything.", "You find clarity in the details"], ["snake", "Snake", "The Patient Strategist", ["Perceptive", "Patient", "Deliberate"], "You read the situation and wait for the right moment to act. Snake guards your focus and your ability to change course without losing yourself. Patience is your strength, not a reason to wait forever.", "You know when to make your move"], ["wolf", "Wolf", "The Loyal Companion", ["Loyal", "Dependable", "Protective"], "You build deep bonds and show up when it matters. Wolf guards your loyalty and the people you call your own. Let others stand beside you, too; you do not have to carry the pack alone.", "Your loyalty runs deep"], ["lion", "Lion", "The Courageous Heart", ["Brave", "Decisive", "Determined"], "You step forward when a challenge needs someone to act. Lion guards your courage and determination to make a difference. Being brave can mean asking for help as well as leading the way.", "You turn courage into action"], ["pangolin", "Pangolin", "The Quiet Resilience", ["Resourceful", "Adaptable", "Self-aware"], "You find practical ways through change while protecting what matters. Pangolin guards your resilience and healthy boundaries. You can keep your gentle side safe without closing yourself off to the world.", "Soft heart. Strong boundaries."]];
  e.results.forEach((l, a) => {
    let [s, d, p, m, h, w] = o[a];
    Object.assign(l, {
      animal: s,
      name: d,
      archetype: p,
      traits: m,
      desc: h,
      colorText: w,
      primary: "#a7deea",
      secondary: "#e1f6fc"
    });
  });
  let i = [[["lion", "wolf", "pangolin"], ["owl", "snake", "raven"], ["wolf", "deer", "unicorn"], ["raven", "snake", "pangolin"]], [["lion", "pangolin", "wolf"], ["owl", "snake", "pangolin"], ["wolf", "unicorn", "deer"], ["raven", "snake", "pangolin"]], [["lion", "snake", "wolf"], ["unicorn", "wolf", "deer"], ["owl", "snake", "deer"], ["raven", "pangolin", "snake"]], [["wolf", "snake", "deer"], ["pangolin", "lion", "wolf"], ["deer", "unicorn", "wolf"], ["unicorn", "raven", "pangolin"]], [["snake", "owl", "raven"], ["lion", "wolf", "pangolin"], ["deer", "unicorn", "wolf"], ["pangolin", "raven", "snake"]], [["wolf", "pangolin", "lion"], ["lion", "raven", "snake"], ["deer", "unicorn", "owl"], ["unicorn", "raven", "pangolin"]]];
  r.forEach((l, a) => l.options.forEach((s, d) => {
    s.guardianPoints = Object.fromEntries(i[a][d].map((p, m) => [p, 3 - m]));
  }));
  e.matchAnswers = l => {
    if (!Array.isArray(l) || l.length !== r.length || Array.from(l).some(p => !Number.isInteger(p) || p < 0 || p > 3)) throw new Error("Six valid answers required");
    let a = Object.fromEntries(o.map(p => [p[0], 0]));
    l.forEach((p, m) => Object.entries(r[m].options[p].guardianPoints).forEach(([h, w]) => {
      a[h] += w;
    }));
    let s = [0, 4, 5, 3, 1, 2];
    let d = [...e.results].sort((p, m) => {
      let h = a[m.animal] - a[p.animal];
      if (h) return h;
      for (let w of s) {
        let k = r[w].options[l[w]].guardianPoints;
        if (h = (k[m.animal] || 0) - (k[p.animal] || 0), h) return h;
      }
      return p.animal.localeCompare(m.animal);
    });
    return {
      primary: d[0],
      secondary: d[1],
      scores: a
    };
  };
  e.validate = () => {
    let l = [];
    e.questionBank.length !== 6 && l.push("Expected six questions");
    for (let a of e.DIMENSIONS) e.questionBank.filter(s => s.pair.includes(a)).length < 2 && l.push("Under-sampled dimension");
    for (let a of e.questionBank) {
      a.options.length !== 4 && l.push("Expected four answers");
      for (let s of a.options) Object.keys(s.effect).sort().join("") !== a.pair.split("").sort().join("") && l.push("Invalid dimensions"), Object.values(s.effect).some(d => ![-2, -1, 0, 1, 2].includes(d)) && l.push("Invalid weight");
    }
    return l;
  };
})();
var guardianBookStyles = String.raw`*{box-sizing:border-box}
html,body{margin:0;min-height:100%;background:#211c17;color:#382e20}
body{font-family:Georgia,'Times New Roman',serif;background:radial-gradient(ellipse at 48% 26%,#5b4c3866,transparent 65%),repeating-linear-gradient(93deg,#ffffff02 0 1px,transparent 2px 93px),#211c17}
button{font:inherit;cursor:pointer}
button:focus-visible{outline:2px solid #c99e56;outline-offset:5px}
[hidden]{display:none!important}
.stage{min-height:100svh;display:grid;place-items:center;padding:calc(46px + env(safe-area-inset-top)) 32px calc(54px + env(safe-area-inset-bottom));overflow:hidden;perspective:1800px}
.book{width:min(390px,100%);height:min(650px,calc(100svh - 110px));min-height:530px;position:relative;isolation:isolate;filter:drop-shadow(18px 24px 22px #0008);transform:rotate(-2deg);transition:transform 1s ease}
.book:not([data-state=closed]){transform:rotate(0deg)}
.book:before{content:'';position:absolute;inset:7px -9px -9px 0;background:#392114;border:2px solid #28140c;border-radius:4px 12px 12px 4px;z-index:-2;box-shadow:0 2px 0 #92714b,0 5px 5px #0006}
.book:after{content:'';position:absolute;inset:10px -5px -3px 5px;background:repeating-linear-gradient(0deg,#d1be94 0 1px,#897454 1px 2px,#dbcda7 2px 4px);border-radius:2px 8px 8px 2px;z-index:-1}
.paper{position:absolute;inset:0;border-radius:3px 9px 9px 3px;padding:35px 29px 25px 34px;background:linear-gradient(90deg,#6e4c2440,transparent 7%,#fff4d414 65%,#86632a24),radial-gradient(ellipse at 60% 35%,#f4e6c5,#e4d0a2 77%,#b9985e);box-shadow:inset 1px 0 12px #76512544,inset 0 0 48px #85622730;display:flex;flex-direction:column;overflow:auto;scrollbar-width:none}
.paper:before{content:'';position:absolute;inset:0;pointer-events:none;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='200' height='200'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.65' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='.28'/%3E%3C/svg%3E");mix-blend-mode:multiply;opacity:.4;border-radius:inherit}
.running{display:flex;justify-content:space-between;gap:10px;font-size:9px;letter-spacing:.17em;text-transform:uppercase;border-bottom:1px solid #795e4055;padding-bottom:14px;color:#6e593b}
.chapter{font-style:italic;font-size:12px;letter-spacing:.04em;margin:25px 0 12px;color:#78603d}
.question{font-size:clamp(24px,5.9vw,30px);font-weight:400;line-height:1.22;margin:0 0 21px}
.question:first-letter{font-size:1.25em;color:#743323}
.answers{display:grid;gap:0;margin-top:4px}
.answer{display:flex;align-items:center;gap:13px;padding:15px 0;text-align:left;background:none;border:0;border-top:1px solid #97774b4d;color:#3f3222;font-size:15px;line-height:1.4;transition:color .2s,background .2s}
.answer:last-child{border-bottom:1px solid #97774b4d}
.letter{flex:none;display:grid;place-items:center;width:25px;height:25px;border:1px solid #9d8057;border-radius:50%;font-size:12px;color:#785e36}
.answer:hover,.answer.selected{color:#772d20;background:#94702c13}
.answer.selected .letter{background:#773c2d;color:#eedcb5;border-color:#773c2d}
.answer:disabled{cursor:default}
.folio{margin-top:auto;padding-top:22px;display:flex;align-items:center;justify-content:center;gap:17px;color:#7c6647;font-size:11px;letter-spacing:.15em}
.folio:before,.folio:after{content:'';height:1px;width:45px;background:#93764e55}
.page-turn{z-index:3;transform-origin:left center;backface-visibility:hidden;pointer-events:none;background:linear-gradient(90deg,#92734455,#efdfb7 9%,#e5d0a0 85%,#c4a36d);box-shadow:inset -20px 0 24px #8460262b}
.book[data-state=turning] .page-turn{animation:turnPage .9s cubic-bezier(.32,.12,.3,1) forwards}
.turn-copy{margin:18px 0;line-height:1.5;font-size:25px;color:#6f5434}
.sample-page{justify-content:center;text-align:center}
.sample-page h2{font-size:31px;font-weight:400;line-height:1.2;margin:18px 0}
.sample-page p{font-size:16px;line-height:1.7;color:#6d5739}
.ornament{font-size:36px;color:#8e6537}
.again{background:none;border:1px solid #86643c;color:#574023;padding:12px 20px;margin:24px auto 0;border-radius:2px}
.outside-note{position:fixed;bottom:15px;left:25px;right:25px;text-align:center;font-size:10px;letter-spacing:.12em;color:#a48e73;pointer-events:none}
@keyframes turnPage{0%{transform:rotateY(0)}55%{filter:brightness(.8)}100%{transform:rotateY(-155deg);filter:brightness(.55)}}
@media(max-height:690px){.stage{padding-top:30px;padding-bottom:40px}
.book{height:540px;min-height:540px}
.paper{padding:24px 24px 22px 30px}
.chapter{margin-top:20px}
.question{font-size:25px;margin-bottom:14px}
.answer{padding:12px 0}
.outside-note{position:static;margin:0 0 14px}
}
@media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}
}
html,body{height:100%;overflow:hidden;background:#45291c}
.stage{height:100svh;min-height:0;padding:0;display:block}
.book,.book:not([data-state=closed]){width:100%;height:100%;min-height:0;filter:none;transform:none}
.book:before,.book:after{display:none}
.paper{border-radius:0;padding:calc(44px + env(safe-area-inset-top)) max(30px,calc((100vw - 560px)/2)) calc(40px + env(safe-area-inset-bottom));}
.chapter{margin-top:clamp(28px,8vh,80px)}
.question{margin-bottom:28px}
.answer{padding:18px 0;font-size:17px}
@media(max-height:650px){.chapter{margin-top:22px}
.question{font-size:25px;margin-bottom:18px}
.answer{padding:12px 0;font-size:15px}
}
.book{perspective:1700px;perspective-origin:15% 48%}
.sound-toggle{position:absolute;z-index:20;top:calc(22px + env(safe-area-inset-top));right:calc(24px + env(safe-area-inset-right));width:44px;height:44px;display:grid;place-items:center;background:#11172555;border:1px solid #c4cbd240;border-radius:50%;color:#c5cdd8;padding:10px;touch-action:manipulation}
.sound-toggle svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.sound-toggle .muted-mark{display:none}
.sound-toggle[aria-pressed=true] .muted-mark{display:block}
.sound-toggle[aria-pressed=true] .sound-waves{display:none}
.book:not([data-state=closed]):not([data-state=opening]) .sound-toggle{color:#645743;border-color:#8c7a5b55;background:#f6f2e999}


.paper{background:linear-gradient(90deg,#78695518,transparent 7%,#fff8 65%,#8c7b6010),radial-gradient(ellipse at 60% 35%,#faf7ef,#eee8da 80%,#d8cdb7);box-shadow:inset 1px 0 12px #76512518,inset 0 0 48px #85622712}
.paper:before{opacity:.18}
.chapter,.running{display:none}
.question{margin-top:clamp(45px,12vh,100px)}
.question-nav{display:flex;align-items:center;justify-content:center;margin-top:auto;padding-top:2rem;min-height:4rem}
.result-badge{position:relative;display:block;width:min(76%,280px);height:clamp(156px,26svh,252px);margin:0 auto 8px;flex-shrink:0}
.result-portrait{display:block;width:100%;height:100%;object-fit:contain}
.badge-sheen{position:absolute;inset:0;pointer-events:none;overflow:hidden;mask-image:var(--badge-image);mask-size:contain;mask-repeat:no-repeat;mask-position:center}
.badge-sheen:before{content:'';position:absolute;top:-20%;left:-80%;width:65%;height:140%;background:linear-gradient(105deg,transparent 20%,#fffbe433 42%,#fff9df99 50%,#eff8ff33 58%,transparent 80%);transform:translateX(0);opacity:0;animation:badgeSweep 6s ease-in-out 1.1s infinite}
@keyframes badgeSweep{0%,15%{transform:translateX(0);opacity:0}25%{opacity:.65}65%{transform:translateX(300%);opacity:.65}75%,100%{transform:translateX(300%);opacity:0}}
.result-particles{position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:2}
.result-particles i{position:absolute;left:50%;top:30%;width:var(--size);height:var(--size);border-radius:50%;background:radial-gradient(circle,#e7c37d 0%,#bd8d3c 38%,#bd8d3c00 75%);box-shadow:0 0 3px #ceaa6650;opacity:0;animation:resultDust var(--duration) var(--delay) linear both}
@keyframes resultDust{0%{opacity:0;transform:translate(var(--sx),var(--sy))}18%{opacity:var(--alpha)}42%{opacity:var(--alpha);transform:translate(var(--mx),var(--my))}68%{opacity:calc(var(--alpha)*.65);transform:translate(var(--nx),var(--ny))}100%{opacity:0;transform:translate(var(--dx),var(--dy))}}
@media(prefers-reduced-motion:reduce){.badge-sheen,.result-particles{display:none}
}
.sample-page.has-portrait{justify-content:flex-start}
.result-content{display:flex;flex-direction:column;flex-shrink:0;width:100%;margin-block:auto}
.sample-page>.folio{margin-top:0;flex-shrink:0}
.sample-page.has-portrait .ornament{display:none}
.sample-page.has-portrait h2{margin:16px 0 8px}
.sample-page.has-portrait p{margin:8px 0}
.sample-page.has-portrait .again{margin-top:8px;flex-shrink:0}
@media(max-height:598px){
 .sample-page.has-portrait h2{margin:8px 0}
 .sample-page.has-portrait p{line-height:1.5;margin:6px 0}
 .result-badge{height:clamp(100px,24svh,156px)}
 .sample-page>.folio{padding-top:16px}
}
.question-nav .folio{margin:0;padding:0}
.back-question{position:absolute;top:calc(22px + env(safe-area-inset-top));left:max(30px,calc((100vw - 560px)/2));height:44px;display:flex;align-items:center;background:none;border:0;padding:0;color:#645743;font-size:1rem;text-align:left}
.back-question[hidden]{display:block!important;visibility:hidden}
.back-question:disabled{opacity:.4}
.ink-out .question,.ink-out .answers,.ink-out h2,.ink-out p{animation:inkDissolve .55s ease-in forwards;pointer-events:none}
.ink-in .question,.ink-in .answers,.ink-in h2,.ink-in p{animation:inkGather .65s ease-out both}
@keyframes inkDissolve{0%{opacity:1;filter:blur(0);text-shadow:0 0 0 #58422f00}45%{opacity:.65;filter:blur(1px);text-shadow:1px 2px 5px #58422f55}100%{opacity:0;filter:blur(8px);text-shadow:2px 5px 12px #58422f00}}
@keyframes inkGather{from{opacity:0;filter:blur(7px)}to{opacity:1;filter:blur(0)}}
@media(prefers-reduced-motion:reduce){.ink-out *,.ink-in *{animation:none!important}
}


/* Safe-area controls and localization-friendly content. */
.sound-toggle{top:calc(40px + env(safe-area-inset-top));right:calc(25px + env(safe-area-inset-right))}
.back-question{top:calc(40px + env(safe-area-inset-top))}
.sample-page h2,.sample-page p,.question,.answer span:last-child{overflow-wrap:anywhere}
.answer span:last-child{min-width:0}
.stage{background:#080f25}
.book{max-width:560px;margin-inline:auto}
@font-face{font-family:'Guardian Cinzel';src:url('assets/fonts/Evangel_CinzelDecorative-Regular.ttf') format('truetype');font-weight:400;font-style:normal;font-display:swap}
@font-face{font-family:'Guardian Telegraph';src:url('assets/fonts/Telegraph_SpecialElite-Regular.ttf') format('truetype');font-weight:400;font-style:normal;font-display:swap}
body{font-family:'Guardian Telegraph',Georgia,serif}
.question,.sample-page h2{font-family:'Guardian Cinzel',Georgia,serif}
`;
var guardianBookMarkup = String.raw`<main class="stage"><div class="book" id="book" data-state="closed">
<section class="paper sample-page" id="sample" hidden aria-label="Your guardian animal"><div class="result-content"><div class="ornament" aria-hidden="true">❦</div><h2>Your Guardian</h2><div class="result-badge" id="result-badge" hidden><img class="result-portrait" id="result-portrait" alt=""><span class="badge-sheen" aria-hidden="true"></span></div><p>The next chapter awaits.</p><p style="font-size:12px"></p><button class="again" id="again">Start Over</button></div><div class="folio">II</div><div class="result-particles" id="result-particles" aria-hidden="true"></div></section>
<section class="paper" id="question" inert aria-label="Question one"><h2 class="question">Which trait defines you most?</h2><div class="answers">
<button class="answer"><span class="letter">A</span><span>Call out and guide them to safety.</span></button>
<button class="answer"><span class="letter">B</span><span>Leave a lantern on their path.</span></button>
<button class="answer"><span class="letter">C</span><span>Check the safest route before approaching.</span></button>
<button class="answer"><span class="letter">D</span><span>Invite them to walk with your group.</span></button>
</div><nav class="question-nav"><button class="back-question" id="previous" hidden>← Previous question</button><footer class="folio" id="progress">1 / 6</footer></nav></section>

<button class="sound-toggle" id="sound-toggle" aria-label="Mute all sound" aria-pressed="false" title="Mute all sound"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4Z"/><g class="sound-waves"><path d="M16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14"/></g><path class="muted-mark" d="m17 9 5 6m0-6-5 6"/></svg></button>
</div></main>`;
async function initializeGuardianBook() {
  let e = {};
  try {
    let T = await fetch("./game.config.json");
    T.ok && (e = await T.json());
  } catch {}
  let t = (T, U) => {
    var O;
    var De;
    return ((De = (O = e.texts) == null ? void 0 : O.find(xe => xe.id === T)) == null ? void 0 : De.value) ?? U;
  };
  let n = (T, U) => {
    var O;
    var De;
    return ((De = (O = e.images) == null ? void 0 : O.find(xe => xe.id === T)) == null ? void 0 : De.path) ?? U;
  };
  if (window.GuardianCoverConfig) {
    window.GuardianCoverConfig.startLabel = t("BTN_START", window.GuardianCoverConfig.startLabel);
    window.GuardianCoverConfig.title.intro = t("INTRO_DESC", window.GuardianCoverConfig.title.intro);
    let T = t("TITLE", "Guardian Animal").trim().split(/\s+/);
    window.GuardianCoverConfig.title.lines = [T.shift() || "Guardian", T.join(" ") || "Animal"];
    window.GuardianCoverConfig.seal.src = n("IMG_SILHOUETTE", window.GuardianCoverConfig.seal.src);
  }
  let r = document.getElementById("book");
  let o = document.getElementById("question");
  let i = document.getElementById("sample");
  let l = "closed";
  let a = null;
  let s = null;
  let d = matchMedia("(prefers-reduced-motion: reduce)").matches;
  s = new Audio("assets/magic-twinkle.mp3");
  s.preload = "auto";
  s.volume = 0.85;
  let p = new Audio("assets/celestial-melody.m4a");
  p.preload = "auto";
  p.loop = !0;
  p.volume = 0.12;
  p.id = "background-music";
  p.hidden = !0;
  r.append(p);
  let m = new Audio("assets/result-wind-chimes.m4a");
  m.preload = "auto";
  m.loop = !1;
  m.volume = 0.55;
  m.id = "result-sound";
  m.hidden = !0;
  r.append(m);
  let h = !1;
  let w = 0;
  let k = 0;
  function E() {
    h && w < 2 && !c && !document.hidden && (!window.GuardianHost || window.GuardianHost.active) && m.play().catch(() => {});
  }
  m.addEventListener("ended", () => {
    !h || w >= 2 || (w++, w < 2 ? (m.currentTime = 0, E()) : (D(), m.pause(), p.pause()));
  });
  function D() {
    cancelAnimationFrame(k);
    k = 0;
    h && (p.pause(), p.volume = 0, m.volume = 0.55);
  }
  function f() {
    if (s.pause(), cancelAnimationFrame(k), h = !0, w = 0, m.currentTime = 0, m.volume = 0, c || document.hidden || window.GuardianHost && !window.GuardianHost.active) {
      D();
      return;
    }
    m.play().catch(() => {});
    let T = performance.now();
    let U = p.volume;
    function O(De) {
      let xe = Math.min(1, (De - T) / 1400);
      let lt = xe * xe * (3 - 2 * xe);
      p.volume = U * (1 - lt);
      m.volume = 0.55 * lt;
      xe < 1 ? k = requestAnimationFrame(O) : D();
    }
    k = requestAnimationFrame(O);
  }
  function u() {
    cancelAnimationFrame(k);
    k = 0;
    h = !1;
    w = 0;
    m.pause();
    m.currentTime = 0;
    m.volume = 0.55;
  }
  let c = !1;
  let g = !1;
  let S = document.getElementById("sound-toggle");
  function _() {
    if (window.GuardianHost && !window.GuardianHost.active) return;
    g = !0;
    !h && (p.volume = 0.12, !c && !document.hidden && p.play().catch(() => {}));
  }
  function z(T = 0.4) {
    if (window.GuardianHost && !window.GuardianHost.active) return;
    s.pause();
    s.currentTime = 0;
    s.volume = T;
    c || s.play().catch(() => {});
  }
  S.addEventListener("click", () => {
    c = !c;
    s.muted = p.muted = m.muted = c;
    S.setAttribute("aria-pressed", String(c));
    S.setAttribute("aria-label", c ? "Unmute all sound" : "Mute all sound");
    S.title = c ? "Unmute all sound" : "Mute all sound";
    c ? (D(), s.pause(), p.pause(), m.pause()) : (g && _(), E());
  });
  document.addEventListener("visibilitychange", () => {
    document.hidden ? (D(), s.pause(), p.pause(), m.pause()) : c || (g && _(), E());
  });
  window.addEventListener("pagehide", () => {
    u();
    s.pause();
    p.pause();
  });
  document.getElementById("again").textContent = t("BTN_RETAKE", "Start Over");
  let x = window.SoulColorData.questionBank;
  let M = new Array(x.length).fill(null);
  let N = Array.from(o.querySelectorAll(".answer"));
  let le = document.getElementById("previous");
  let re = 0;
  function Ut() {
    let T = x[re];
    o.setAttribute("aria-label", `Question ${re + 1}`);
    o.querySelector(".question").textContent = T.text;
    N.forEach((U, O) => {
      U.lastElementChild.textContent = T.options[O].label;
      U.classList.toggle("selected", M[re] === O);
      U.setAttribute("aria-pressed", String(M[re] === O));
      U.disabled = !1;
    });
    le.hidden = re === 0;
    le.disabled = !1;
    document.getElementById("progress").textContent = `${re + 1} / ${x.length}`;
  }
  function In() {
    f();
    let T = window.SoulColorData.matchAnswers(M).primary;
    let U = document.getElementById("result-portrait");
    let O = document.getElementById("result-badge");
    let De = {
      pangolin: "result-pangolin-v2.webp",
      lion: "result-lion.webp",
      unicorn: "result-unicorn.webp",
      owl: "result-owl.webp",
      wolf: "result-wolf.webp",
      snake: "result-snake.webp",
      deer: "result-deer.webp",
      raven: "result-raven.webp"
    };
    let xe = De[T.animal];
    let lt = !!xe;
    if (i.classList.toggle("has-portrait", lt), O.hidden = !lt, lt) {
      let y = n("RESULT_" + T.animal.toUpperCase(), `assets/${xe}`);
      U.src = y;
      U.alt = `${T.name} guardian emblem`;
      O.style.setProperty("--badge-image", `url("${y}")`);
    } else U.removeAttribute("src"), U.alt = "", O.style.removeProperty("--badge-image");
    let Lr = document.getElementById("result-particles");
    if (Lr.replaceChildren(), !d) for (let y = 0; y < 58; y++) {
      let P = document.createElement("i");
      let j = y * 2.399;
      let Y = 30 + y * 31 % 110;
      let ke = Math.cos(j) * Y;
      let X = Math.sin(j) * Y * 0.8;
      let B = (y % 2 ? 1 : -1) * (10 + y % 19);
      let F = 28 + y * 7 % 42;
      P.style.cssText = `--sx:${ke}px;--sy:${X}px;--mx:${ke + B * 0.7}px;--my:${X - F * 0.36}px;--nx:${ke + B * 0.45 + Math.sin(y) * 6}px;--ny:${X - F * 0.65}px;--dx:${ke + B}px;--dy:${X - F}px;--size:${2 + y % 5 * 0.5}px;--alpha:${0.55 + y % 4 * 0.12};--duration:${4.2 + y % 7 * 0.27}s;--delay:${0.7 + y % 11 * 0.08}s`;
      Lr.append(P);
    }
    i.setAttribute("aria-label", "Your guardian animal");
    i.querySelector(".ornament").textContent = "✧";
    i.querySelector("h2").textContent = T.name;
    let nn = i.querySelectorAll("p");
    nn[0].textContent = T.archetype;
    nn[1].textContent = T.desc;
    nn[1].style.fontSize = "1rem";
    i.querySelector(".folio").textContent = "Your Guardian Animal";
    i.hidden = !1;
    o.hidden = !0;
    l = "sample";
    r.dataset.state = l;
  }
  function We(T, U = !1) {
    l === "question" && (l = "turning", r.dataset.state = l, o.inert = !0, le.disabled = !0, N.forEach(O => O.disabled = !0), o.classList.add("ink-out"), a = setTimeout(() => {
      o.classList.remove("ink-out");
      T();
      let O = U ? i : o;
      O.classList.add("ink-in");
      a = setTimeout(() => {
        O.classList.remove("ink-in");
        U ? document.getElementById("again").focus({
          preventScroll: !0
        }) : (l = "question", r.dataset.state = l, o.inert = !1, N[M[re] ?? 0].focus({
          preventScroll: !0
        }));
      }, d ? 0 : 650);
    }, d ? 0 : 550));
  }
  N.forEach((T, U) => T.addEventListener("click", () => {
    l === "question" && (M[re] = U, T.classList.add("selected"), re === x.length - 1 ? We(In, !0) : (z(), We(() => {
      re++;
      Ut();
    })));
  }));
  le.addEventListener("click", () => {
    re > 0 && We(() => {
      re--;
      Ut();
    });
  });
  Ut();
  let Dn = window.GuardianCover.mount({
    host: r,
    config: window.GuardianCoverConfig,
    onState(T) {
      l = T;
      r.dataset.state = T;
      o.inert = T !== "question";
    },
    onStart() {
      _();
      z(0.85);
    },
    onReady() {
      o.inert = !1;
      N[0].focus({
        preventScroll: !0
      });
    }
  });
  await window.GuardianFirstPaint.ready(window.GuardianCoverConfig.seal.src);
  window.GuardianHost?.connect({
    start() {
      document.getElementById("cover").click();
    },
    activity(active) {
      if (!active) {
        D();
        s.pause();
        p.pause();
        m.pause();
      } else if (!c) {
        g && _();
        E();
      }
    }
  });
  function be(T) {
    var U;
    var O;
    (O = (U = T.target).closest) != null && O.call(U, "#sound-toggle") || c || h || p.paused && _();
  }
  r.addEventListener("pointerdown", be, {
    capture: !0
  });
  r.addEventListener("keydown", be, {
    capture: !0
  });
  _();
  window.addEventListener("pagehide", () => {
    clearTimeout(a);
    Dn.destroy();
  }, {
    once: !0
  });
  window.addEventListener("pageshow", T => {
    T.persisted && location.reload();
  });
  document.getElementById("again").addEventListener("click", () => {
    clearTimeout(a);
    u();
    s.pause();
    s.currentTime = 0;
    M.fill(null);
    re = 0;
    Ut();
    i.hidden = !0;
    o.hidden = !1;
    o.classList.remove("ink-in", "ink-out");
    i.classList.remove("ink-in", "ink-out");
    Dn.reset();
    window.GuardianHost?.restart();
  });
  document.getElementById("again").addEventListener("click", () => {
    g && _();
  });
}
function App() {
  React.useEffect(() => {
    initializeGuardianBook().catch(e => console.error("[guardian] init failed", e));
  }, []);
  return <React.Fragment>{<style>{guardianBookStyles}</style>}{<div style={{
      display: "contents"
    }} ref={node => {
      if (node && !node.firstChild) playableAppendMarkup(node, guardianBookMarkup);
    }} />}</React.Fragment>;
}

// The scene and its styles belong to this editable game module.
const sceneStyles = `/* bundle.css */
/* Native auto-focus targets: no extra rectangle or replacement text marker.
   Keep answer selection colors, separators and the restart button's own border. */
.answer:focus,
.answer:focus-visible,
.again:focus,
.again:focus-visible {
 outline: none; }



    html, body, #game-root {
 width: 100%; height: 100%; margin: 0; padding: 0; overflow: hidden; }

    body {
 background: #050510; -webkit-tap-highlight-color: transparent; }

  html[data-guardian-hosted="true"] .open-hint {
 visibility: hidden; }

  html:not([data-guardian-ready="true"]) #game-root {
 opacity: 0; pointer-events: none; }

  
.cover .open-hint{
visibility:hidden!important}
`;
const sceneMarkup = `<div id="game-root"></div>`;
const labelKeys = {
  "Guardian Animal": "GAME_TITLE"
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
  document.title = textSettings.GAME_TITLE || "Guardian Animal";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);

  // ./first-paint.js
  (function install_first_paint_js() {
    /* Keep the pre-cover question DOM offscreen until the actual cover is ready. */
    (() => {
      const nextPaint = () => new Promise(resolve => requestAnimationFrame(resolve));
      window.GuardianFirstPaint = {
        async ready(coverSource) {
          const image = new Image();
          image.src = coverSource;
          await Promise.all([image.decode().catch(() => {}), document.fonts.load('24px "Guardian Cinzel"'), document.fonts.load('18px "Guardian Telegraph"')]);
          await document.fonts.ready;
          // Let native cover title traces finish measuring the resolved fonts.
          await nextPaint();
          await nextPaint();
          document.documentElement.dataset.guardianReady = 'true';
        }
      };
    })();
  })();

  // ./host-start.js
  (function install_host_start_js() {
    /* Game 27: native cover start and replay, scoped host lifecycle. */
    (() => {
      'use strict';

      const params = new URLSearchParams(location.search),
        session = params.get('psession');
      if (parent === window || params.get('phost') !== '1' || !/^[a-f0-9]{32}$/.test(session || '')) return;
      document.documentElement.dataset.guardianHosted = 'true';
      let game = null,
        started = false,
        active = false;
      function post(type) {
        parent.postMessage({
          channel: 'playable-host',
          version: 1,
          type,
          session,
          ...(type === 'ready' ? {
            capabilities: ['activity-v1']
          } : {})
        }, location.origin);
      }
      window.GuardianHost = {
        get active() {
          return active;
        },
        connect(api) {
          game = api;
          post('ready');
        },
        restart() {
          if (started && active) game.start();
        }
      };
      addEventListener('message', event => {
        const d = event.data;
        if (event.source !== parent || event.origin !== location.origin || !d || d.channel !== 'playable-host' || d.version !== 1 || d.session !== session) return;
        if (d.type === 'init' && game) post('ready');
        if (d.type === 'start' && game) {
          if (!started) {
            started = true;
            active = true;
            game.start();
          }
          post('started');
        }
        if (d.type === 'activity' && game) {
          active = Boolean(d.active);
          game.activity(active);
          if (active && started && document.getElementById('book').dataset.state === 'closed') game.start();
        }
      });
    })();
  })();
  ReactDOM.createRoot(document.getElementById("game-root")).render(<App />);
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
