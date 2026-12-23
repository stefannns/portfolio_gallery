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

import React, { useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
const GAME_MARKUP = "\n  <svg width=\"0\" height=\"0\" aria-hidden=\"true\" style=\"position:absolute\"><filter id=\"print-edges\"><feTurbulence type=\"fractalNoise\" baseFrequency=\".035\" numOctaves=\"3\" seed=\"9\" result=\"grain\"/><feDisplacementMap in=\"SourceGraphic\" in2=\"grain\" scale=\"1.1\" xChannelSelector=\"R\" yChannelSelector=\"G\"/></filter></svg>\n  <main id=\"stage\" class=\"stage\" data-state=\"loading\" aria-label=\"週末ルーレット\">\n    <h1 class=\"sr-only\">{{UI_TEXT_1}}</h1>\n    <canvas id=\"scene\" width=\"1014\" height=\"1551\" aria-hidden=\"true\"></canvas>\n    <svg id=\"interface-type\" viewBox=\"0 0 1014 1551\" aria-hidden=\"true\"><defs><path id=\"title-arc\" d=\"M187 343 A466 466 0 0 1 827 343\"/></defs><text text-anchor=\"middle\"><textPath href=\"#title-arc\" startOffset=\"50%\">{{UI_TEXT_2}}</textPath></text></svg>\n<svg xmlns=\"http://www.w3.org/2000/svg\" id=\"activity-type\" viewBox=\"0 0 1014 1551\" aria-hidden=\"true\"><defs><path id=\"label-path-art-0\" d=\"M376.621 392.916A326 326 0 0 1 620.828 388.653\" /><path id=\"label-path-art-1\" d=\"M376.622 392.915A326 326 0 0 1 620.828 388.653\" /><path id=\"label-path-coffee-0\" d=\"M671.902 413.563A326 326 0 0 1 827.570 653.271\" /><path id=\"label-path-movie-0\" d=\"M829.553 710.062A326 326 0 0 1 726.331 931.422\" /><path id=\"label-path-theme-0\" d=\"M681.552 966.407A326 326 0 0 1 321.703 963.266\" /><path id=\"label-path-camping-0\" d=\"M277.542 927.505A326 326 0 0 1 178.199 681.623\" /><path id=\"label-path-shopping-0\" d=\"M185.124 625.220A326 326 0 0 1 326.448 419.593\" /></defs><g id=\"wheel-type\"><text font-size=\"60\" fill=\"#202022\" text-anchor=\"middle\" class=\"script-arc\" data-copy=\"Art Exhibition\"><textPath href=\"#label-path-art-0\" startOffset=\"50%\">{{UI_TEXT_3}}</textPath></text><text font-size=\"60\" fill=\"#202022\" text-anchor=\"middle\" class=\"script-arc\" data-copy=\"Coffee\"><textPath href=\"#label-path-coffee-0\" startOffset=\"50%\">{{UI_TEXT_4}}</textPath></text><text font-size=\"60\" fill=\"#202022\" text-anchor=\"middle\" class=\"script-arc\" data-copy=\"Movie\"><textPath href=\"#label-path-movie-0\" startOffset=\"50%\">{{UI_TEXT_5}}</textPath></text><text font-size=\"60\" fill=\"#202022\" text-anchor=\"middle\" class=\"script-arc\" data-copy=\"Theme Park\"><textPath href=\"#label-path-theme-0\" startOffset=\"50%\">{{UI_TEXT_6}}</textPath></text><text font-size=\"60\" fill=\"#202022\" text-anchor=\"middle\" class=\"script-arc\" data-copy=\"Camping\"><textPath href=\"#label-path-camping-0\" startOffset=\"50%\">{{UI_TEXT_7}}</textPath></text><text font-size=\"60\" fill=\"#202022\" text-anchor=\"middle\" class=\"script-arc\" data-copy=\"Shopping\"><textPath href=\"#label-path-shopping-0\" startOffset=\"50%\">{{UI_TEXT_8}}</textPath></text></g></svg>\n    <button id=\"wheel\" class=\"art-hit wheel-hit\" type=\"button\" aria-label=\"週末ルーレットを回す\" disabled></button>\n    <button id=\"spin\" class=\"art-hit primary-hit\" type=\"button\" disabled>{{UI_TEXT_9}}</button>\n    <button id=\"edit\" class=\"art-hit edit-hit\" type=\"button\" disabled>{{UI_TEXT_10}}</button>\n    <section id=\"result\" class=\"result\" aria-labelledby=\"result-name\" hidden>\n      <header class=\"result-header\">\n        <button id=\"back\" class=\"icon-button back\" type=\"button\" aria-label=\"ルーレットに戻る\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"m14 6-6 6 6 6M8 12h12\"/></svg></button>\n        <p class=\"result-title\">{{UI_TEXT_11}}</p>\n      </header>\n      <div class=\"result-art\"><img id=\"result-object\" alt=\"\"></div>\n      <div class=\"result-name-mask\"><h2 id=\"result-name\"><span id=\"result-label\"></span></h2></div>\n      <div class=\"result-actions\"><button id=\"again\" type=\"button\">{{UI_TEXT_12}}</button></div>\n    </section>\n    <p id=\"announcement\" class=\"sr-only\" role=\"status\" aria-live=\"polite\"></p>\n    <section id=\"loading\" class=\"loading\" role=\"status\"><span>{{UI_TEXT_13}}</span><button id=\"retry\" type=\"button\" hidden>{{UI_TEXT_14}}</button></section>\n  </main>\n  <dialog id=\"options\" aria-labelledby=\"options-title\">\n    <form id=\"options-form\">\n      <header class=\"dialog-heading\"><h2 id=\"options-title\">{{UI_TEXT_15}}</h2><button id=\"cancel\" type=\"button\" class=\"close\" aria-label=\"候補を閉じる\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"m6 6 12 12M18 6 6 18\"/></svg></button></header>\n      <p class=\"help\">{{UI_TEXT_16}}</p>\n      <div id=\"option-list\" class=\"option-list\"></div>\n      <p id=\"menu-error\" class=\"menu-error\" role=\"alert\"></p>\n      <footer class=\"dialog-actions\"><button id=\"reset\" type=\"button\" class=\"secondary\">{{UI_TEXT_17}}</button><button type=\"submit\" class=\"primary\">{{UI_TEXT_18}}</button></footer>\n    </form>\n  </dialog>\n  \n";
const GAME_STYLES = "\n@font-face{font-family:'Activity Hand';src:url('./assets/fonts/AmaticSC-Bold.ttf') format('truetype');font-weight:700;font-style:normal;font-display:swap}\n:root{--paper:#fff;--ink:#000;--cream:#fff;color:var(--ink);background:var(--paper);font-family:'Activity Hand',sans-serif;font-weight:700;font-synthesis:none;color-scheme:light}\n*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;min-height:200px}body{display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr);place-items:center;overflow:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);background:var(--paper);-webkit-tap-highlight-color:transparent}\nbutton,input{font:inherit}button{cursor:pointer;touch-action:manipulation;color:inherit}button:disabled{cursor:default}button:focus-visible,input:focus-visible{outline:3px solid var(--ink);outline-offset:5px}button:active:not(:disabled){filter:brightness(.9)}[hidden]{display:none!important}\n.stage{position:relative;width:390px;height:598px;transform:scale(var(--scale,1));transform-origin:center;user-select:none;isolation:isolate}\n#scene,#activity-type,#interface-type{position:absolute;inset:0;width:100%;height:100%;display:block}\n#activity-type,#interface-type{pointer-events:none;z-index:1;font-family:inherit;font-weight:700;font-synthesis:none;letter-spacing:1px}\n#interface-type{font-size:110px;letter-spacing:2px}\n.art-hit{position:absolute;border:0;padding:0;z-index:2;touch-action:manipulation;background:transparent}.art-hit:focus-visible{outline-offset:-3px}\n.wheel-hit{left:30px;top:102px;width:330px;height:330px;border-radius:50%}\n.primary-hit{left:21.5%;top:455.57px;width:57%;height:48px;border-radius:999px;min-height:44px;background:var(--ink);color:var(--cream);font-size:30px;letter-spacing:.5px;filter:url(#print-edges)}\n.edit-hit{left:26%;top:511.19px;width:48%;height:46px;min-height:44px;border-radius:10px;font-size:23px;letter-spacing:.4px}\n.stage[data-state=spinning] .primary-hit,.stage[data-state=revealing] .primary-hit{opacity:.55}.stage[data-state=spinning] .wheel-hit{cursor:wait}.stage[data-state=result] #scene,.stage[data-state=result] #activity-type,.stage[data-state=result] #interface-type{visibility:hidden}\n.result{position:absolute;inset:0;z-index:3;color:var(--ink);background:var(--paper)}\n.result-header{position:absolute;top:30px;left:30px;right:30px;height:44px;display:flex;align-items:center;justify-content:center}\n.result-title{margin:0;font-size:33px;line-height:1;letter-spacing:1px}\n.icon-button{position:relative;background:transparent;border:0;width:44px;height:44px;padding:9px;display:grid;place-items:center;border-radius:50%}.icon-button:hover{background:#0000000c}.icon-button svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}.back{position:absolute;left:-5px}\n.result-art{position:absolute;left:55px;top:112px;width:280px;height:280px;border-radius:50%;display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr);place-items:center;background:var(--result-color)}\n#result-object{position:relative;object-fit:contain;transform-origin:50% 78%;z-index:1}\n.result-name-mask{position:absolute;top:430px;left:30px;right:30px;transform:translateY(-50%);overflow:hidden;pointer-events:none}\n#result-name{position:relative;margin:0;display:flex;justify-content:center;align-items:center;padding:0;font-size:30px;line-height:1.2;font-weight:700;letter-spacing:1px}\n.result-actions{position:absolute;top:min(494px,calc(504px - max(0px,90px / var(--scale,1) - 90px)));left:30px;right:30px;display:flex;align-items:center;flex-direction:column;gap:2px}\n#again{position:relative;width:224px;height:44px;padding:0 16px;display:flex;align-items:center;justify-content:center;border:0;border-radius:999px;background:var(--ink);color:var(--cream);font-size:30px;letter-spacing:.5px;filter:url(#print-edges)}\n.icon-button:after{content:\"\";position:absolute;left:0;right:0;top:50%;height:max(100%,calc(44px / var(--scale,1)));transform:translateY(-50%)}\n.loading{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:20px;background:var(--paper);z-index:10;text-align:center;font-size:24px}.loading button{border:0;border-radius:30px;padding:12px 24px;background:var(--ink);color:var(--cream);min-height:44px}\n.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}\ndialog{width:min(354px,calc(100vw - 32px));height:min(630px,calc(100% - 32px));max-height:calc(100% - 32px);padding:18px 22px;border:1px solid var(--ink);border-radius:24px;background:var(--paper);color:var(--ink);overflow:hidden;box-shadow:0 16px 70px #00000024}dialog::backdrop{background:#00000047;backdrop-filter:blur(3px)}\n#options-form{height:100%;display:flex;flex-direction:column;min-height:0}.dialog-heading{display:flex;justify-content:space-between;align-items:center;gap:8px}.dialog-heading h2{font-size:31px;font-weight:700;letter-spacing:.8px;line-height:1;margin:0}.close{background:transparent;border:0;width:44px;height:44px;margin-right:-8px;color:inherit;display:grid;place-items:center}.close svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round}\n.help{font-size:21px;line-height:1.2;margin:8px 0 12px}.option-list{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding-right:12px;scrollbar-gutter:stable}.option-row{display:flex;align-items:center;gap:12px;min-height:44px;border-bottom:1px solid #e5e5e5;cursor:pointer;font-size:24px;letter-spacing:.2px}.swatch{width:17px;height:17px;border-radius:50%;flex:none}.option-row input{width:20px;height:20px;accent-color:var(--ink);margin-left:auto;cursor:pointer}\n.selection-note{font-size:19px;line-height:1.2;color:var(--ink);opacity:.7;margin:9px 0 8px}.sound-setting{display:flex;justify-content:space-between;align-items:center;min-height:44px;font-size:22px}.sound-setting input{width:20px;height:20px;accent-color:var(--ink)}.menu-error{color:#a1346c;font-size:20px;line-height:1.2;min-height:24px;margin:6px 0}\n.dialog-actions{display:flex;gap:12px}.dialog-actions button{min-height:44px;border-radius:24px;padding:8px 14px;font-size:23px;font-weight:700;letter-spacing:.4px}.primary{background:var(--ink);border:1px solid var(--ink);color:var(--cream);flex:1}.secondary{background:transparent;border:1px solid var(--ink);color:var(--ink)}.dialog-heading,.help,.selection-note,.sound-setting,.menu-error,.dialog-actions{flex-shrink:0}\n@media(prefers-reduced-motion:reduce){*,*:before,*:after{animation:none!important;transition:none!important}}\n\n.option-row{min-height:48px}.menu-error{min-height:0;margin:8px 0}.menu-error:empty{display:none}.dialog-actions{padding-top:12px}.option-list{scrollbar-color:#b9b9b9 transparent;scrollbar-width:thin}\n\n.stage[data-host-wait=true] .art-hit{visibility:hidden;pointer-events:none}\n\n/* Keep the opaque canvas out of the first paint until its white base is drawn. */\n.stage[data-state=loading] #scene{visibility:hidden}\n.stage[data-state=revealing] .art-hit{pointer-events:none}\n\n/* Idle and play share the original disk position; title and host CTA stay fixed. */\n#scene,#activity-type,.wheel-hit{transform:translateY(0)}\n\n/* Preserve the intrinsic circle aspect ratio, matching SVG meet alignment. */\n#scene{object-fit:contain}\n\n/* R30 optical alignment: artwork dimensions stay unchanged. */\n.result[data-option=coffee] #result-object{width:173.84px;height:176.53px;left:-3.00px;top:-14.00px}\n.result[data-option=movie] #result-object{width:136.78px;height:161.22px;left:0.00px;top:0.00px}\n\n.result[data-option=market] #result-object{width:247.43px;height:185.57px;left:3.59px;top:-4.25px}\n.result[data-option=camping] #result-object{width:299.31px;height:224.48px;left:-2.36px;top:-5.34px}\n.result[data-option=theme] #result-object{width:328.18px;height:246.14px;left:-0.26px;top:-3.59px}\n.result[data-option=art] #result-object{width:263.71px;height:197.78px;left:2.09px;top:-9.82px}\n.result[data-option=picnic] #result-object{width:322.44px;height:241.83px;left:0.76px;top:-11.79px}\n.result[data-option=brunch] #result-object{width:218.90px;height:164.17px;left:-1.24px;top:-11.08px}\n.result[data-option=shopping] #result-object{width:230.32px;height:210.52px;left:-0.90px;top:-11.10px}\n.result[data-option=museum] #result-object{width:236.96px;height:157.73px;left:0.59px;top:-9.81px}\n\n/* R32 recolored images: preserve the original visible size and optical anchor. */\n.result[data-option=market] #result-object{width:246.9718px;height:185.2289px;left:3.4682px;top:-4.3292px}\n.result[data-option=picnic] #result-object{width:322.0312px;height:241.5234px;left:0.7297px;top:-11.7806px}\n.result[data-option=shopping] #result-object{width:230.5391px;height:210.6832px;left:-1.1468px;top:-10.8120px}\n\n/* R33: align each edited image to the R32 visible bounds and opacity centroid. */\n.result[data-option=market] #result-object{width:246.0071px;height:184.5053px;left:3.4190px;top:-4.1605px}\n.result[data-option=picnic] #result-object{width:320.6589px;height:240.4942px;left:0.8094px;top:-11.2724px}\n.result[data-option=shopping] #result-object{width:229.2500px;height:209.5051px;left:-1.0886px;top:-10.5596px}\n.result[data-option=museum] #result-object{width:236.4139px;height:157.2506px;left:0.4603px;top:-9.6643px}\n\n/* R34: grey side, blue hanging tag; preserve visible scale and optical anchor. */\n.result[data-option=shopping] #result-object{width:229.2500px;height:209.5051px;left:-1.0176px;top:-10.5123px}\n\n/* R35: blue star on yellow front; preserve visible scale and optical anchor. */\n.result[data-option=shopping] #result-object{width:229.0074px;height:209.2834px;left:-0.9679px;top:-10.6303px}\n\n/* R37: center the coffee cup and saucer visually; handle is secondary. */\n.result[data-option=coffee] #result-object{left:1.00px}\n";
async function loadConfiguration() {
  const response = await fetch('./game.config.json', {
    cache: 'no-store'
  });
  if (!response.ok) throw new Error("設定を読み込めません");
  const raw = await response.json(),
    cfg = {};
  for (const item of [...(raw.tweaks || []), ...(raw.texts || [])]) cfg[item.id] = item.value ?? item.default;
  for (const item of raw.images || []) cfg[item.id] = item.path;
  return cfg;
}
function mountGame(container, cfg) {
  const readyCallbacks = [];
  const ASSET_IDS = {
    "assets/center-pointer.svg": "IMG_CENTER_POINTER_SVG",
    "assets/r33-market.webp": "IMG_R33_MARKET_WEBP",
    "assets/r33-museum.webp": "IMG_R33_MUSEUM_WEBP",
    "assets/r33-picnic.webp": "IMG_R33_PICNIC_WEBP",
    "assets/r35-shopping.webp": "IMG_R35_SHOPPING_WEBP",
    "assets/result-art.png": "IMG_RESULT_ART_PNG",
    "assets/result-brunch.png": "IMG_RESULT_BRUNCH_PNG",
    "assets/result-camping.png": "IMG_RESULT_CAMPING_PNG",
    "assets/result-coffee.png": "IMG_RESULT_COFFEE_PNG",
    "assets/result-movie.png": "IMG_RESULT_MOVIE_PNG",
    "assets/result-theme.png": "IMG_RESULT_THEME_PNG",
    "assets/wheel-art.png": "IMG_WHEEL_ART_PNG",
    "assets/wheel-brunch.png": "IMG_WHEEL_BRUNCH_PNG",
    "assets/wheel-camping.png": "IMG_WHEEL_CAMPING_PNG",
    "assets/wheel-coffee.png": "IMG_WHEEL_COFFEE_PNG",
    "assets/wheel-movie.png": "IMG_WHEEL_MOVIE_PNG",
    "assets/wheel-texture.svg": "IMG_WHEEL_TEXTURE_SVG",
    "assets/wheel-theme.png": "IMG_WHEEL_THEME_PNG"
  };
  function assetPath(value) {
    const raw = String(value),
      key = ASSET_IDS[raw.replace(/^\.\//, '').split('?')[0]];
    return key ? cfg[key] : raw;
  }
  const markup = GAME_MARKUP.replace(/\{\{([A-Z0-9_]+)\}\}/g, (_, key) => String(cfg[key] ?? '').replace(/[&<>"]/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;'
  })[c]));
  container.style.display = 'grid';
  container.style.gridTemplateColumns = 'minmax(0,1fr)';
  container.style.gridTemplateRows = 'minmax(0,1fr)';
  container.style.placeItems = 'center';
  playableReplaceMarkup(container, markup);
  const style = document.createElement('style');
  style.textContent = GAME_STYLES;
  document.head.append(style);
  document.documentElement.lang = 'ja';
  // Authored color-plan.mjs
  const COLOR_SCHEME = "reference";
  const COLOR_PLAN = Object.freeze({
    "movie": "#BBA5D5",
    "theme": "#FFF56A",
    "shopping": "#F9AE5E",
    "picnic": "#82CA9C",
    "market": "#F49AC2",
    "coffee": "#8DD7F8",
    "art": "#91CBA9",
    "camping": "#8BCB9F",
    "museum": "#F4B36B",
    "brunch": "#B99CCB"
  });
  const PALETTES = Object.freeze({
    a: COLOR_PLAN
  });

  // Authored hand-ink.mjs
  // Fixed pen irregularity: rebuilt only when the option set changes, never randomized per frame.
  const GEOMETRY = Object.freeze({
    width: 1014,
    height: 1551,
    cx: 507,
    cy: 693,
    radius: 405,
    outerRadius: 425,
    outerWidth: 4.4,
    labelSize: 50,
    labelRadius: 334
  });
  function wobble(t, seed) {
    return .58 * Math.sin(17 * t + seed) + .29 * Math.sin(41 * t + seed * .7) + .17 * Math.cos(67 * t - seed);
  }
  function inkRing(ctx, cx, cy, radius, width, seed = 2) {
    ctx.save();
    ctx.strokeStyle = '#171717';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const gaps = [.37, 1.52, 2.76, 3.93, 5.18],
      breakSize = .006;
    let start = 0;
    for (const end of [...gaps, Math.PI * 2]) {
      ctx.beginPath();
      const count = Math.max(2, Math.ceil((end - start) * 90));
      for (let j = 0; j <= count; j++) {
        const a = start + (end - start) * j / count,
          r = radius + wobble(a, seed),
          x = cx + Math.cos(a) * r,
          y = cy + Math.sin(a) * r;
        j ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.lineWidth = width * (.94 + .07 * Math.sin(start * 3 + seed));
      ctx.stroke();
      start = end + breakSize;
    }
    ctx.restore();
  }
  function inkSpoke(ctx, cx, cy, radius, angle, seed) {
    ctx.save();
    ctx.strokeStyle = '#171717';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [start, end] of [[.028, .39], [.398, .73], [.737, 1]]) {
      ctx.beginPath();
      for (let j = 0; j <= 36; j++) {
        const t = start + (end - start) * j / 36,
          r = t * radius,
          drift = (.74 * Math.sin(t * 10 + seed) + .3 * Math.sin(t * 27 + seed)) * Math.sin(Math.PI * t),
          x = cx + Math.cos(angle) * r - Math.sin(angle) * drift,
          y = cy + Math.sin(angle) * r + Math.cos(angle) * drift;
        j ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.lineWidth = 3.05 * (.94 + .08 * Math.sin(start * 12 + seed));
      ctx.stroke();
    }
    ctx.restore();
  }

  // Authored poses.mjs
  const POSES = {
    "art": {
      "x": -71.0,
      "y": -309.0,
      "width": 142.0,
      "height": 170.0
    },
    "coffee": {
      "x": -87.0,
      "y": -299.0,
      "width": 174.0,
      "height": 150.0
    },
    "movie": {
      "x": -70.0,
      "y": -311.0,
      "width": 140.0,
      "height": 174.0
    },
    "theme": {
      "x": -103.0,
      "y": -298.0,
      "width": 180,
      "height": 188
    },
    "camping": {
      "x": -84.0,
      "y": -301.0,
      "width": 168.0,
      "height": 154.0
    },
    "shopping": {
      "x": -72.0,
      "y": -309.0,
      "width": 144.0,
      "height": 170.0
    },
    "museum": {
      "x": -79.0,
      "y": -306.0,
      "width": 172,
      "height": 164
    },
    "brunch": {
      "x": -87.0,
      "y": -301.0,
      "width": 174,
      "height": 154
    },
    "picnic": {
      "x": -79.0,
      "y": -306.0,
      "width": 158,
      "height": 164
    },
    "market": {
      "x": -79.0,
      "y": -306.0,
      "width": 176.96,
      "height": 183.68
    }
  };

  // Wheel-only optical balance; result artwork retains the approved framing.
  const WHEEL_BALANCE = Object.freeze({
    theme: {
      scale: .82,
      anchorX: .50,
      anchorY: .51
    },
    picnic: {
      scale: .90,
      anchorX: .49,
      anchorY: .53
    },
    market: {
      scale: .84,
      anchorX: .44,
      anchorY: .50
    }
  });

  // Authored art-bounds.mjs
  const ART_BOUNDS = {
    "camping": {
      "x": 0.1375,
      "y": 0.22916666666666666,
      "width": 0.7125,
      "height": 0.5625
    },
    "shopping": {
      "x": 0.10518292682926829,
      "y": 0.04670558798999166,
      "width": 0.7202743902439024,
      "height": 0.8940783986655546
    },
    "art": {
      "x": 0.26875,
      "y": 0.058333333333333334,
      "width": 0.440625,
      "height": 0.8875
    },
    "theme": {
      "x": 0.225,
      "y": 0.09166666666666666,
      "width": 0.553125,
      "height": 0.8416666666666667
    },
    "market": {
      "x": 0.19129834254143646,
      "y": 0.052486187845303865,
      "width": 0.6595303867403315,
      "height": 0.9429097605893186
    },
    "museum": {
      "x": 0.1469440832249675,
      "y": 0.10948191593352884,
      "width": 0.6859557867360208,
      "height": 0.8367546432062561
    },
    "brunch": {
      "x": 0.065625,
      "y": 0.12083333333333333,
      "width": 0.834375,
      "height": 0.7958333333333333
    },
    "picnic": {
      "x": 0.255524861878453,
      "y": 0.1998158379373849,
      "width": 0.4861878453038674,
      "height": 0.6464088397790055
    }
  };

  // Authored core.mjs
  // Equal-size sectors and independent uniform draws, adapted from Food Wheel V3.
  const SLOTS = Object.freeze([{
    id: 'art',
    name: cfg.LABEL_001,
    start: -30,
    end: 30,
    color: '#F49AC2'
  }, {
    id: 'coffee',
    name: cfg.LABEL_002,
    start: 30,
    end: 90,
    color: '#8DD7F8'
  }, {
    id: 'movie',
    name: cfg.LABEL_003,
    start: 90,
    end: 150,
    color: '#FBAF5D'
  }, {
    id: 'theme',
    name: cfg.LABEL_004,
    start: 150,
    end: 210,
    color: '#FFF56A'
  }, {
    id: 'camping',
    name: cfg.LABEL_005,
    start: 210,
    end: 270,
    color: '#82CA9C'
  }, {
    id: 'shopping',
    name: cfg.LABEL_006,
    start: 270,
    end: 330,
    color: '#BF91C2'
  }].map(Object.freeze));
  const LEGACY_IDS = SLOTS.map(s => s.id);
  const PREVIOUS_DEFAULT_IDS = Object.freeze(['coffee', 'movie', 'theme', 'museum', 'picnic', 'market']);
  const PREVIOUS_DEFAULT_COLORS = Object.freeze({
    coffee: '#8DD7F8',
    movie: '#F49AC2',
    theme: '#FBAF5D',
    museum: '#FFF56A',
    picnic: '#BF91C2',
    market: '#82CA9C'
  });
  const R25_DEFAULT_IDS = Object.freeze(['coffee', 'movie', 'theme', 'museum', 'picnic', 'camping']);
  const R25_DEFAULT_COLORS = Object.freeze({
    coffee: '#8DD7F8',
    movie: '#F49AC2',
    theme: '#FBAF5D',
    museum: '#FFF56A',
    picnic: '#BF91C2',
    camping: '#82CA9C'
  });
  const DEFAULT_IDS = Object.freeze(["movie", "theme", "shopping", "picnic", "market", "coffee"]);
  const DEFAULT_COLORS = Object.freeze({
    "movie": "#FBAF5D",
    "theme": "#FFF56A",
    "shopping": "#BF91C2",
    "picnic": "#8DD7F8",
    "market": "#82CA9C",
    "coffee": "#F49AC2"
  });
  const OPTIONS = Object.freeze([...SLOTS.map(s => ({
    ...s,
    art: s.id
  })), {
    id: 'museum',
    name: cfg.LABEL_007,
    art: 'museum',
    slot: 'art',
    color: '#F49AC2'
  }, {
    id: 'brunch',
    name: cfg.LABEL_008,
    art: 'brunch',
    slot: 'coffee',
    color: '#8DD7F8'
  }, {
    id: 'picnic',
    name: cfg.LABEL_009,
    art: 'picnic',
    slot: 'camping',
    color: '#82CA9C'
  }, {
    id: 'market',
    name: cfg.LABEL_010,
    art: 'market',
    slot: 'shopping',
    color: '#BF91C2'
  }].map(o => Object.freeze({
    ...o,
    color: COLOR_PLAN[o.id]
  })));
  // Screenshot-selected defaults: Movie, Theme Park, Shopping, Picnic, Market, Coffee.
  // R31 candidate palettes follow each activity consistently across all selections.
  const isDefaultSelection = ids => ids.length === DEFAULT_IDS.length && DEFAULT_IDS.every(id => ids.includes(id));
  function resolveSlots(ids) {
    const active = isDefaultSelection(ids) ? DEFAULT_IDS.map(id => OPTIONS.find(o => o.id === id)) : OPTIONS.filter(o => ids.includes(o.id)),
      step = 360 / active.length;
    return active.map((o, i) => ({
      ...o,
      slotId: o.id,
      enabled: true,
      start: -step / 2 + i * step,
      end: -step / 2 + (i + 1) * step,
      color: COLOR_PLAN[o.id]
    }));
  }
  const mod = (n, m = 360) => (n % m + m) % m;
  // Angles start at twelve o'clock. The fixed pointer is anchored at the center and points up toward twelve o’clock.
  const POINTER_ANGLE = 0;
  function secureIndex(max) {
    if (!Number.isInteger(max) || max < 1) throw Error('Invalid random range');
    const n = new Uint32Array(1),
      limit = 2 ** 32 - 2 ** 32 % max;
    do {
      crypto.getRandomValues(n);
    } while (n[0] >= limit);
    return n[0] % max;
  }
  function validateSelection(ids) {
    return Array.isArray(ids) && ids.length >= 2 && ids.length <= 10 && new Set(ids).size === ids.length && ids.every(id => OPTIONS.some(o => o.id === id));
  }
  function readSelection(raw) {
    try {
      const ids = JSON.parse(raw);
      return validateSelection(ids) ? ids : DEFAULT_IDS;
    } catch {
      return DEFAULT_IDS;
    }
  }
  function chooseOption(ids, _previousId, random = secureIndex) {
    if (!validateSelection(ids)) throw Error("2つ以上選んでください");
    const pool = OPTIONS.filter(o => ids.includes(o.id));
    const i = random(pool.length);
    if (!Number.isInteger(i) || i < 0 || i >= pool.length) throw Error('Invalid random index');
    return pool[i];
  }
  function landingAngle(option, current, turns = 5, jitter = 0) {
    const middle = (option.start + option.end) / 2;
    const safeJitter = Math.max(-1, Math.min(1, jitter)) * (option.end - option.start) * .2;
    const target = mod(POINTER_ANGLE - middle - safeJitter);
    return current + turns * 360 + mod(target - mod(current));
  }
  function optionAtPointer(angle, slots = resolveSlots(DEFAULT_IDS)) {
    const first = slots[0].start,
      theta = mod(POINTER_ANGLE - angle - first) + first;
    return slots.find(o => theta >= o.start && theta < o.end) || slots[0];
  }

  // Authored motion.mjs
  // Two distinct beats: the food lands, then its unchanged lettering rolls into view.
  class ResultStamp {
    constructor(image, name, impact, panel) {
      this.image = image;
      this.name = name;
      this.impact = impact;
      this.panel = panel;
      this.panelAnimation = null;
      this.imageAnimation = null;
      this.nameAnimation = null;
      this.raf = 0;
      this.hit = false;
    }
    play(reduced = false, onRevealed = () => {}) {
      this.cancel();
      this.hit = false;
      this.threshold = reduced ? 0 : 220;
      this.panelAnimation = this.panel.animate([{
        opacity: 0
      }, {
        opacity: 1
      }], {
        duration: reduced ? 120 : 340,
        easing: 'ease-out',
        fill: 'backwards'
      });
      this.panelAnimation.onfinish = onRevealed;
      const imageFrames = reduced ? [{
        opacity: 0
      }, {
        opacity: 1
      }] : [{
        offset: 0,
        easing: 'cubic-bezier(.28,.05,.7,1)',
        opacity: 0,
        transform: 'translateY(-14px) scale(1.035) rotate(-1deg)'
      }, {
        offset: .44,
        easing: 'ease-out',
        opacity: 1,
        transform: 'translateY(2px) scale(1, .965) rotate(.25deg)'
      }, {
        offset: .72,
        easing: 'ease-out',
        opacity: 1,
        transform: 'translateY(-1px) scale(.998, 1.006) rotate(-.08deg)'
      }, {
        offset: 1,
        opacity: 1,
        transform: 'none'
      }];
      this.imageAnimation = this.image.animate(imageFrames, {
        duration: reduced ? 120 : 500,
        easing: 'linear',
        fill: 'none'
      });
      this.image.dataset.motion = reduced ? 'fade' : 'stamp';
      this.imageAnimation.onfinish = () => {
        if (!this.hit) {
          this.hit = true;
          this.impact();
        }
        this.image.dataset.motion = 'settled';
        cancelAnimationFrame(this.raf);
      };
      // Backwards fill hides the name for the complete image beat plus a short pause.
      const nameFrames = reduced ? [{
        opacity: 0
      }, {
        opacity: 1
      }] : [{
        opacity: 0,
        transform: 'translateY(-105%)'
      }, {
        opacity: 1,
        transform: 'translateY(0)'
      }];
      this.nameAnimation = this.name.animate(nameFrames, {
        delay: reduced ? 160 : 560,
        duration: reduced ? 160 : 360,
        easing: 'cubic-bezier(.2,.65,.25,1)',
        fill: 'backwards'
      });
      this.name.dataset.motion = reduced ? 'fade-after-image' : 'roll-after-image';
      this.nameAnimation.onfinish = () => {
        this.name.dataset.motion = 'revealed';
      };
      this.watch();
    }
    watch() {
      if (!this.imageAnimation || this.imageAnimation.playState !== 'running') return;
      if (!this.hit && Number(this.imageAnimation.currentTime) >= this.threshold) {
        this.hit = true;
        this.impact();
      }
      this.raf = requestAnimationFrame(() => this.watch());
    }
    pause() {
      cancelAnimationFrame(this.raf);
      for (const animation of [this.panelAnimation, this.imageAnimation, this.nameAnimation]) if (animation?.playState === 'running') animation.pause();
    }
    resume() {
      for (const animation of [this.panelAnimation, this.imageAnimation, this.nameAnimation]) if (animation?.playState === 'paused') animation.play();
      cancelAnimationFrame(this.raf);
      this.watch();
    }
    cancel() {
      cancelAnimationFrame(this.raf);
      for (const animation of [this.panelAnimation, this.imageAnimation, this.nameAnimation]) if (animation) {
        animation.onfinish = null;
        animation.cancel();
      }
      this.panelAnimation = null;
      this.imageAnimation = null;
      this.nameAnimation = null;
      this.image.dataset.motion = 'settled';
      this.name.dataset.motion = 'revealed';
    }
  }

  // Authored host-start.mjs
  // Optional playable-host v1 adapter. A standalone document never waits for a host.
  function installHostStart({
    win = window,
    doc = document,
    onStart,
    onActivity = () => {},
    phase = () => ''
  }) {
    const params = new URLSearchParams(win.location.search),
      session = params.get('psession');
    let active = false,
      requested = false,
      started = false,
      visualReady = false;
    try {
      active = win.parent !== win && /^https?:$/.test(win.location.protocol) && new URL(doc.referrer).origin === win.location.origin && params.getAll('phost').length === 1 && params.get('phost') === '1' && params.getAll('psession').length === 1 && /^[a-f0-9]{32}$/.test(session || '');
    } catch {/* Missing or invalid referrer leaves the document standalone. */}
    const send = type => win.parent.postMessage({
      channel: 'playable-host',
      version: 1,
      type,
      session,
      phase: phase(),
      ...(type === 'ready' ? {
        capabilities: ['activity-v1']
      } : {})
    }, win.location.origin);
    function receive(event) {
      const data = event.data;
      if (event.source !== win.parent || event.origin !== win.location.origin || !data || typeof data !== 'object' || data.channel !== 'playable-host' || data.version !== 1 || data.session !== session) return;
      if (data.type === 'init') {
        if (visualReady) send('ready');
        return;
      }
      if (data.type === 'activity' && typeof data.active === 'boolean') {
        onActivity(data.active);
        return;
      }
      if (data.type !== 'start') return;
      if (started) {
        send('started');
        return;
      }
      if (requested) return;
      requested = true;
      onStart();
    }
    if (active) win.addEventListener('message', receive);
    return Object.freeze({
      active,
      ready() {
        visualReady = true;
        if (active) send('ready');
      },
      get requested() {
        return requested;
      },
      get started() {
        return started;
      },
      complete() {
        if (active && requested && !started) {
          started = true;
          send('started');
        }
      }
    });
  }

  // Authored app.mjs
  const $ = id => document.getElementById(id);
  const recolored = new Set(['market', 'shopping', 'picnic', 'museum']);
  const imagePath = (id, kind = 'result') => assetPath(id === 'shopping' ? './assets/r35-shopping.webp' : recolored.has(id) ? './assets/r33-' + id + '.webp' : './assets/' + kind + '-' + id + '.png');
  const config = {
    defaultSelection: cfg.DEFAULT_SELECTION.split(','),
    soundEnabled: cfg.SOUND_ENABLED,
    extraTurns: cfg.EXTRA_TURNS,
    spinDurationMs: cfg.SPIN_DURATION_MS
  };
  const STORE = 'playable:30:v1:en';
  const selectionStore = STORE + ':options:' + config.defaultSelection.join(',');
  const palette = 'flat';
  $('stage').dataset.palette = COLOR_SCHEME;
  $('stage').dataset.geometry = JSON.stringify(GEOMETRY);
  const uiTheme = 'black';
  $('stage').dataset.ui = uiTheme;
  document.documentElement.style.setProperty('--ink', uiTheme === 'blue' ? '#397BF5' : '#000000');
  const {
      width: W,
      height: H,
      cx: CX,
      cy: CY,
      radius: RX
    } = GEOMETRY,
    RY = RX;
  const ctx = $('scene').getContext('2d', {
    alpha: false
  });
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);
  const base = document.createElement('canvas'),
    rotor = document.createElement('canvas');
  base.width = rotor.width = W;
  base.height = rotor.height = H;
  const baseCtx = base.getContext('2d'),
    rotorCtx = rotor.getContext('2d');
  let phase = 'loading',
    angle = 0,
    lastId = null,
    winner = null,
    spin = null,
    raf = 0,
    lastFrame = 0,
    spins = 0;
  let selected = validateSelection(config.defaultSelection) ? [...config.defaultSelection] : [...DEFAULT_IDS],
    muted = config.soundEnabled === false,
    art = null,
    textureArt = null,
    fixedArt = null,
    draft = [];
  let resultImageReady = Promise.resolve(),
    resultPending = false;
  let optionLoadToken = 0,
    optionsBusy = false,
    prefetchToken = 0;
  const imageLoads = new Map();
  try {
    selected = readSelection(localStorage.getItem(selectionStore) || JSON.stringify(selected));
  } catch {}
  let slots = resolveSlots(selected);
  const wheelImages = {};
  const atPointer = () => optionAtPointer(angle, slots);
  const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const announce = message => {
    $('announcement').textContent = message;
  };
  function persist() {
    try {
      localStorage.setItem(selectionStore, JSON.stringify(selected));
    } catch {
      announce("選択内容はこの画面を閉じるまで保存されます。");
    }
  }

  // Same two material-specific audio samples as Food Wheel V3. Nothing plays before a gesture.
  const samples = Promise.all(['tick', 'settle'].map(async name => {
    const response = await fetch('./assets/' + name + '.wav');
    if (!response.ok) throw Error('Audio unavailable');
    return [name, await response.arrayBuffer()];
  })).catch(() => []);
  class Sound {
    context = null;
    buffers = {};
    voices = new Set();
    lastTick = 0;
    unlock() {
      if (muted) return;
      try {
        if (!this.context) {
          this.context = new (window.AudioContext || window.webkitAudioContext)();
          this.context.onstatechange = () => {
            $('stage').dataset.audioState = this.context.state;
          };
          samples.then(async entries => {
            for (const [name, bytes] of entries) this.buffers[name] = await this.context.decodeAudioData(bytes.slice(0));
            $('stage').dataset.audioDecoded = String(Object.keys(this.buffers).length);
          }).catch(() => {});
        }
        this.context.resume().catch(() => {});
      } catch {
        $('stage').dataset.audioState = 'unavailable';
      }
    }
    play(name) {
      if (muted || isPaused() || !this.context || this.context.state !== 'running' || !this.buffers[name]) return;
      const now = performance.now();
      if (name === 'tick' && now - this.lastTick < 75) return;
      if (name === 'tick') this.lastTick = now;
      const source = this.context.createBufferSource(),
        gain = this.context.createGain();
      source.buffer = this.buffers[name];
      gain.gain.value = name === 'tick' ? .55 : .62;
      source.connect(gain);
      gain.connect(this.context.destination);
      this.voices.add(source);
      source.onended = () => {
        this.voices.delete(source);
        source.disconnect();
        gain.disconnect();
      };
      source.start();
      $('stage').dataset.soundEvents = String(Number($('stage').dataset.soundEvents || 0) + 1);
      $('stage').dataset.lastSound = name;
    }
    stop() {
      for (const v of this.voices) {
        try {
          v.stop();
        } catch {}
      }
      this.voices.clear();
    }
    pause() {
      this.stop();
      this.context?.suspend().catch(() => {});
    }
  }
  const sound = new Sound();
  let visualReady = false,
    hostActive = true,
    started = true,
    demoVisible = true,
    demoRAF = 0,
    demoTime = 0;
  const host = installHostStart({
    onStart() {
      started = true;
      hostActive = true;
      cancelAnimationFrame(demoRAF);
      $('stage').dataset.hostWait = 'false';
      lastId = null;
      ready();
      refreshActivity();
      requestAnimationFrame(() => host.complete());
    },
    onActivity(active) {
      hostActive = active;
      refreshActivity();
    },
    phase: () => phase
  });
  started = !host.active;
  hostActive = !host.active;
  $('stage').dataset.hostWait = String(host.active);
  const isPaused = () => document.hidden || !hostActive || !started;
  // Batch 2 keeps the actual wheel stationary until the player spins.

  const resultStamp = new ResultStamp($('result-object'), $('result-name'), () => sound.play('settle'), $('result'));
  function updateMute() {
    $('stage').dataset.muted = String(muted);
  }
  $('back').addEventListener('click', () => ready({
    focus: true
  }));
  document.addEventListener('pointerdown', event => {
    $('stage').dataset.lastPointerType = event.pointerType;
  }, {
    passive: true
  });
  function sectorPath(target, option, radius = 405) {
    const start = (option.start - 90) * Math.PI / 180,
      end = (option.end - 90) * Math.PI / 180;
    target.beginPath();
    target.moveTo(CX, CY);
    target.arc(CX, CY, radius, start, end);
    target.closePath();
  }
  function ellipse(target, extra = 0) {
    target.beginPath();
    target.ellipse(CX, CY, RX + extra, RY + extra, 0, 0, Math.PI * 2);
  }
  function mutedSectors(target) {
    target.save();
    target.globalCompositeOperation = 'source-atop';
    for (const option of OPTIONS) {
      if (selected.includes(option.id)) continue;
      sectorPath(target, option, 416);
      target.fillStyle = 'rgba(255,255,255,.79)';
      target.fill();
    }
    target.restore();
  }
  function rebuildLabels() {
    const ns = 'http://www.w3.org/2000/svg',
      svg = $('activity-type'),
      defs = svg.querySelector('defs'),
      group = $('wheel-type');
    defs.replaceChildren();
    group.replaceChildren();
    const point = (angle, r) => [CX + Math.sin(angle * Math.PI / 180) * r, CY - Math.cos(angle * Math.PI / 180) * r];
    for (const [i, slot] of slots.entries()) {
      const step = slot.end - slot.start,
        pad = Math.min(6, step * .12),
        span = step - 2 * pad;
      rotorCtx.font = '700 50px "Activity Hand"';
      let lines = [slot.name];
      const words = slot.name.split(' ');
      if (words.length > 1 && rotorCtx.measureText(slot.name).width > 334 * span * Math.PI / 180) {
        const middle = Math.ceil(words.length / 2);
        lines = [words.slice(0, middle).join(' '), words.slice(middle).join(' ')];
      }
      for (const [lineIndex, line] of lines.entries()) {
        const radius = lines.length === 1 ? 334 : lineIndex === 0 ? 334 : 290;
        const [x1, y1] = point(slot.start + pad, radius),
          [x2, y2] = point(slot.end - pad, radius);
        const path = document.createElementNS(ns, 'path'),
          text = document.createElementNS(ns, 'text'),
          textPath = document.createElementNS(ns, 'textPath');
        path.id = 'label-' + i + '-' + lineIndex;
        path.setAttribute('d', `M${x1} ${y1} A${radius} ${radius} 0 0 1 ${x2} ${y2}`);
        defs.append(path);
        const available = radius * span * Math.PI / 180,
          width = rotorCtx.measureText(line).width,
          font = Math.min(50, 50 * (available - Math.max(0, line.length - 1)) / Math.max(1, width));
        text.setAttribute('font-size', font);
        text.setAttribute('fill', '#202022');
        text.setAttribute('text-anchor', 'middle');
        text.classList.add('script-arc');
        text.dataset.option = slot.id;
        textPath.setAttribute('href', '#' + path.id);
        textPath.setAttribute('startOffset', '50%');
        textPath.textContent = line;
        text.append(textPath);
        group.append(text);
      }
    }
  }
  function buildRotor() {
    slots = resolveSlots(selected);
    rotorCtx.clearRect(0, 0, W, H);
    for (const slot of slots) {
      sectorPath(rotorCtx, slot, RX);
      rotorCtx.fillStyle = slot.color;
      rotorCtx.fill();
    }
    for (const [i, slot] of slots.entries()) inkSpoke(rotorCtx, CX, CY, RX, (slot.start - 90) * Math.PI / 180, i + 2);
    inkRing(rotorCtx, CX, CY, RX, 3.3, 8);
    const stickerLayout = [];
    for (const slot of slots) {
      const pose = POSES[slot.art],
        image = wheelImages[slot.art],
        b = ART_BOUNDS[slot.art] || {
          x: 0,
          y: 0,
          width: 1,
          height: 1
        };
      const balance = WHEEL_BALANCE[slot.art] || {},
        anchorX = balance.anchorX ?? .5,
        anchorY = balance.anchorY ?? .5;
      const sx = b.x * image.width,
        sy = b.y * image.height,
        sw = b.width * image.width,
        sh = b.height * image.height,
        fit = Math.min(pose.width / sw, pose.height / sh) * (balance.scale ?? 1);
      const w = sw * fit,
        h = sh * fit,
        c = slots.length >= 7 ? 190 : 225,
        tan = Math.tan(Math.min(89, (slot.end - slot.start) / 2) * Math.PI / 180);
      // Fit the visible art around its optical anchor, including narrow custom sectors.
      const shrink = Math.min(1, tan * (c - 10) / (Math.max(anchorX, 1 - anchorX) * w + tan * (1 - anchorY) * h)),
        width = w * shrink,
        height = h * shrink;
      rotorCtx.save();
      rotorCtx.translate(CX, CY);
      rotorCtx.rotate((slot.start + slot.end) / 2 * Math.PI / 180);
      rotorCtx.drawImage(image, sx, sy, sw, sh, -anchorX * width, -c - anchorY * height, width, height);
      rotorCtx.restore();
      stickerLayout.push({
        id: slot.id,
        width,
        height,
        radius: c,
        middle: (slot.start + slot.end) / 2,
        anchorX,
        anchorY
      });
    }
    $('stage').dataset.stickerLayout = JSON.stringify(stickerLayout);
    rebuildLabels();
    $('stage').dataset.sectorCount = String(slots.length);
    $('stage').dataset.sectorAngles = JSON.stringify(slots.map(s => ({
      id: s.id,
      start: s.start,
      end: s.end,
      color: s.color
    })));
  }
  function draw() {
    if (!art) return;
    ctx.drawImage(base, 0, 0);
    ctx.save();
    ctx.translate(CX, CY);
    ctx.rotate(angle * Math.PI / 180);
    ctx.translate(-CX, -CY);
    ctx.drawImage(rotor, 0, 0);
    ctx.restore();
    ctx.drawImage(fixedArt, 0, 0, W, H);
    $('wheel-type').setAttribute('transform', 'rotate(' + angle + ' ' + CX + ' ' + CY + ')');
    $('stage').dataset.angle = angle.toFixed(4);
    $('stage').dataset.pointer = atPointer().id;
  }
  function setPhase(value) {
    phase = value;
    $('stage').dataset.state = value;
    document.body.dataset.state = value;
  }
  function ready({
    reset = false,
    focus = false
  } = {}) {
    cancelAnimationFrame(raf);
    resultStamp.cancel();
    spin = null;
    resultPending = false;
    sound.stop();
    if (reset) angle = 0;
    setPhase('ready');
    $('result').hidden = true;
    $('spin').hidden = false;
    $('wheel').hidden = false;
    $('edit').hidden = false;
    $('again').disabled = false;
    $('back').disabled = false;
    $('spin').disabled = false;
    $('wheel').disabled = false;
    $('edit').disabled = false;
    $('spin').removeAttribute('aria-busy');
    $('spin').setAttribute('aria-label', "回してみる");
    draw();
    if (focus) $('spin').focus({
      preventScroll: true
    });
  }
  function beginSpin() {
    if (!['ready', 'result'].includes(phase) || isPaused() || $('options').open) return;
    resultStamp.cancel();
    sound.stop();
    sound.unlock();
    const chosen = chooseOption(selected, lastId);
    winner = slots.find(s => s.id === chosen.id);
    const end = landingAngle(winner, angle, Math.max(3, Math.min(8, Number(config.extraTurns) || 5)) + secureIndex(2), secureIndex(1001) / 500 - 1);
    spin = {
      from: angle,
      to: end,
      elapsed: 0,
      duration: reducedMotion() ? 550 : Math.max(1000, Math.min(8000, Number(config.spinDurationMs) || 4200)) + secureIndex(401),
      lastTick: atPointer().id,
      reduced: reducedMotion()
    };
    setPhase('spinning');
    spins++;
    $('stage').dataset.spins = String(spins);
    $('result').hidden = true;
    $('spin').hidden = false;
    $('wheel').hidden = false;
    $('edit').hidden = false;
    $('spin').disabled = true;
    $('wheel').disabled = true;
    $('edit').disabled = true;
    $('spin').setAttribute('aria-busy', 'true');
    $('spin').setAttribute('aria-label', "回転中");
    resultImageReady = prepareResultImage(winner).then(() => true, () => false);
    announce("ルーレットが回っています。");
    lastFrame = performance.now();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(frame);
  }
  function frame(now) {
    if (phase !== 'spinning' || isPaused()) return;
    spin.elapsed += Math.max(0, now - lastFrame);
    lastFrame = now;
    const p = Math.min(1, spin.elapsed / spin.duration),
      ease = 1 - (1 - p) ** 4;
    angle = spin.reduced ? p === 1 ? spin.to : spin.from : spin.from + (spin.to - spin.from) * ease;
    const at = atPointer().id;
    if (at !== spin.lastTick && p < 1 && !spin.reduced) {
      sound.play('tick');
      spin.lastTick = at;
    }
    draw();
    if (spin.elapsed >= spin.duration + 480) {
      showResult();
      return;
    }
    raf = requestAnimationFrame(frame);
  }
  async function showResult() {
    if (resultPending || !spin) return;
    resultPending = true;
    const finishedSpin = spin;
    // Preserve the exact stopped pose; do not redraw a normalized angle at the reveal.
    angle = spin.to;
    winner = atPointer();
    lastId = winner.id;
    draw();
    const imageReady = await resultImageReady;
    if (spin !== finishedSpin) return;
    resultPending = false;
    if (isPaused()) return;
    if (!imageReady) {
      ready();
      showImageError();
      return;
    }
    spin = null;
    presentResult(winner, true);
  }
  async function prepareResultImage(option) {
    const image = $('result-object');
    delete $('stage').dataset.resultArtworkFallback;
    try {
      await loadInto(image, imagePath(option.art));
    } catch {
      // The already-decoded wheel sticker is a safe offline fallback, never an empty result.
      await loadInto(image, imagePath(option.art, 'wheel'));
      $('stage').dataset.resultArtworkFallback = 'wheel';
    }
  }
  function presentResult(option, interactive = false) {
    winner = option;
    lastId = option.id;
    setPhase(interactive ? 'revealing' : 'result');
    $('stage').dataset.winner = option.id;
    $('result-label').textContent = option.name;
    $('result-object').alt = option.name + "の手描きイラスト";
    $('result').dataset.option = option.art;
    $('result').style.setProperty('--result-color', option.color);
    updateMute();
    $('result').hidden = false;
    $('spin').hidden = !interactive;
    $('wheel').hidden = !interactive;
    $('edit').hidden = !interactive;
    if (interactive) {
      $('again').disabled = true;
      $('back').disabled = true;
      resultStamp.play(reducedMotion(), () => {
        if (phase === 'revealing') {
          setPhase('result');
          for (const id of ['spin', 'wheel', 'edit']) $(id).hidden = true;
          $('again').disabled = false;
          $('back').disabled = false;
          $('again').focus({
            preventScroll: true
          });
        }
      });
      announce(option.name + "に決まりました！");
    }
  }
  function openOptions() {
    if (!['ready', 'result'].includes(phase) || isPaused()) return;
    draft = [...selected];
    $('menu-error').textContent = '';
    $('option-list').replaceChildren();
    for (const option of OPTIONS) {
      const row = document.createElement('label');
      row.className = 'option-row';
      const swatch = document.createElement('span');
      swatch.className = 'swatch';
      swatch.style.background = option.color;
      swatch.setAttribute('aria-hidden', 'true');
      const name = document.createElement('span');
      name.textContent = option.name;
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = draft.includes(option.id);
      checkbox.value = option.id;
      checkbox.setAttribute('aria-label', "候補に追加：" + option.name);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked && draft.length >= 10) {
          checkbox.checked = false;
          $('menu-error').textContent = "10個まで選べます。ほかの候補を外してから追加してください。";
          return;
        }
        draft = checkbox.checked ? [...draft, option.id] : draft.filter(id => id !== option.id);
        $('menu-error').textContent = '';
        updateOptionColors();
      });
      row.dataset.option = option.id;
      row.append(swatch, name, checkbox);
      $('option-list').append(row);
    }
    updateOptionColors();
    $('options').showModal();
  }
  function updateOptionColors() {
    const current = resolveSlots(draft);
    document.querySelectorAll('.option-row').forEach(row => {
      const id = row.dataset.option;
      row.querySelector('.swatch').style.background = current.find(s => s.enabled && s.id === id)?.color || OPTIONS.find(o => o.id === id).color;
    });
  }
  $('spin').addEventListener('click', beginSpin);
  $('wheel').addEventListener('click', beginSpin);
  $('again').addEventListener('click', beginSpin);
  $('edit').addEventListener('click', openOptions);
  $('cancel').addEventListener('click', () => $('options').close());
  $('options').addEventListener('close', () => {
    optionLoadToken++;
    setOptionsBusy(false);
    $('edit').focus({
      preventScroll: true
    });
  });
  $('reset').addEventListener('click', () => {
    draft = [...DEFAULT_IDS];
    $('option-list').querySelectorAll('input').forEach(input => input.checked = draft.includes(input.value));
    updateOptionColors();
    $('menu-error').textContent = '';
  });
  function setOptionsBusy(value) {
    optionsBusy = value;
    $('options-form').setAttribute('aria-busy', String(value));
    $('options-form').querySelectorAll('input,#reset,button[type=submit]').forEach(control => control.disabled = value);
  }
  $('options-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (optionsBusy) return;
    if (!validateSelection(draft)) {
      $('menu-error').textContent = "2つ以上選んでください。";
      return;
    }
    const next = OPTIONS.filter(o => draft.includes(o.id)).map(o => o.id),
      token = ++optionLoadToken;
    setOptionsBusy(true);
    $('menu-error').textContent = "候補を読み込み中…";
    try {
      await ensureBoard(next);
      if (token !== optionLoadToken || !$('options').open) return;
      selected = next;
      if (muted) sound.pause();else sound.unlock();
      persist();
      lastId = null;
      buildRotor();
      ready({
        reset: true
      });
      $('options').close();
      $('stage').dataset.selected = selected.join(',');
      $('stage').dataset.muted = String(muted);
      announce("候補を保存しました。");
      scheduleResults();
    } catch {
      if (token === optionLoadToken) $('menu-error').textContent = "候補を読み込めませんでした。もう一度お試しください。";
    } finally {
      if (token === optionLoadToken) setOptionsBusy(false);
    }
  });
  function refreshActivity() {
    cancelAnimationFrame(raf);
    cancelAnimationFrame(demoRAF);
    $('stage').dataset.paused = String(isPaused());
    // No pre-start animation is scheduled.
    if (isPaused()) {
      sound.pause();
      resultStamp.pause();
      return;
    }
    resultStamp.resume();
    if (!muted && sound.context) sound.context.resume().catch(() => {});
    if (phase === 'spinning') {
      lastFrame = performance.now();
      raf = requestAnimationFrame(frame);
    }
  }
  new IntersectionObserver(entries => {
    demoVisible = entries[0].isIntersecting;
    refreshActivity();
  }).observe($('stage'));
  document.addEventListener('visibilitychange', refreshActivity);
  window.addEventListener('pagehide', () => {
    cancelAnimationFrame(demoRAF);
    cancelAnimationFrame(raf);
    sound.pause();
    resultStamp.pause();
  });
  window.addEventListener('pageshow', refreshActivity);
  function resize() {
    const width = container.clientWidth,
      height = container.clientHeight;
    const scale = Math.min(1, width / 390, height / 598);
    $('stage').style.setProperty('--scale', scale);
    // Transparent hit areas grow in logical units to retain 44 screen-pixel touch targets.
    for (const id of ['spin', 'edit', 'again']) $(id).style.minHeight = 45 / scale + 'px';
  }
  const layoutObserver = new ResizeObserver(resize);
  layoutObserver.observe(container);
  resize();
  function showImageError() {
    $('loading').hidden = false;
    $('loading').querySelector('span').textContent = "画像を読み込めませんでした。もう一度お試しください。";
    $('retry').hidden = false;
  }
  // Some embedded Chromium versions leave decode() pending after a complete request.
  // Observe the real load and error events, including memory-cache hits.
  function loadInto(image, src) {
    return new Promise((resolve, reject) => {
      let timer;
      const finish = () => {
        clearTimeout(timer);
        image.removeEventListener('load', finish);
        image.removeEventListener('error', finish);
        if (image.complete && image.naturalWidth > 0) resolve(image);
        else reject(new Error('Unable to load wheel artwork'));
      };
      timer = setTimeout(finish, 6500);
      image.addEventListener('load', finish);
      image.addEventListener('error', finish);
      image.src = src;
      if (image.complete) finish();
    });
  }
  function loadImage(url, priority = 'high') {
    if (imageLoads.has(url)) {
      const cached = imageLoads.get(url);
      if (priority === 'high') cached.image.fetchPriority = 'high';
      return cached.promise;
    }
    const image = new Image();
    image.decoding = 'async';
    image.fetchPriority = priority;
    const promise = loadInto(image, assetPath(url)).catch(error => {
      imageLoads.delete(url);
      throw error;
    });
    imageLoads.set(url, {
      image,
      promise
    });
    return promise;
  }
  async function ensureBoard(ids) {
    const arts = [...new Set(resolveSlots(ids).map(slot => slot.art))];
    const texture = loadImage('./assets/wheel-texture.svg').then(image => {
      textureArt = image;
    });
    await Promise.all([texture, ...arts.map(async id => {
      wheelImages[id] = await loadImage(imagePath(id, 'wheel'));
    })]);
  }
  function scheduleResults() {
    const token = ++prefetchToken,
      queue = [...new Set(slots.filter(slot => slot.enabled).map(slot => slot.art))];
    // Two low-priority requests at a time, only after the first complete frame is ready.
    setTimeout(() => {
      async function worker() {
        while (token === prefetchToken && queue.length) {
          const id = queue.shift();
          try {
            await loadImage(imagePath(id), 'low');
          } catch {/* Optional prefetch must never block the game. */}
        }
      }
      worker();
      worker();
    }, 250);
  }
  async function load() {
    try {
      await Promise.all([ensureBoard(selected), loadImage('./assets/center-pointer.svg?v=weekend-30-v1-r37-20261105').then(image => {
        fixedArt = image;
      }), document.fonts.load('700 60px "Activity Hand"')]);
      art = base;
      baseCtx.fillStyle = '#FFFFFF';
      baseCtx.fillRect(0, 0, W, H);
      baseCtx.beginPath();
      baseCtx.arc(CX, CY, GEOMETRY.outerRadius, 0, Math.PI * 2);
      baseCtx.fillStyle = '#FFFFFF';
      baseCtx.fill();
      inkRing(baseCtx, CX, CY, GEOMETRY.outerRadius, GEOMETRY.outerWidth, 3);
      $('stage').dataset.wheelFrame = 'fine-hand-ink-white-rim';
      document.documentElement.style.setProperty('--paper', '#FFFFFF');
      $('stage').dataset.artVersion = 'weekend-30-v1-r37-20261105';
      buildRotor();
      await document.fonts.ready;
      ready();
      $('loading').hidden = true;
      $('stage').dataset.selected = selected.join(',');
      $('stage').dataset.muted = String(muted);
      $('stage').dataset.audioState = 'locked';
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      visualReady = true;
      $('stage').dataset.visualReady = 'true';
      host.ready();
      refreshActivity();
      scheduleResults();
    } catch (error) {
      showImageError();
      console.error(error);
    }
  }
  $('retry').addEventListener('click', () => location.reload());
  load();
  return () => {
    layoutObserver.disconnect();
    cancelAnimationFrame(raf);
    sound.pause();
    resultStamp.cancel();
    style.remove();
  };
}
function App() {
  const ref = useRef(null);
  useEffect(() => {
    let cancelled = false,
      dispose;
    loadConfiguration().then(cfg => {
      if (!cancelled) dispose = mountGame(ref.current, cfg);
    }).catch(error => {
      console.error('[configuration]', error);
      if (!cancelled) ref.current.textContent = "読み込めませんでした。ゲームを開き直してください。";
    });
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, []);
  return <div ref={ref} style={{
    width: '100%',
    height: '100%',
    overflow: 'clip'
  }} />;
}
createRoot(document.getElementById('root')).render(<App />);

// Original runtime assets and Config slots retained for static platform pruning.
const EXTRA_ASSET_REFS = {
  "paths": ["./assets/center-pointer.svg", "./assets/fonts/AmaticSC-Bold.ttf", "./assets/r33-market.webp", "./assets/r33-museum.webp", "./assets/r33-picnic.webp", "./assets/r35-shopping.webp", "./assets/result-art.png", "./assets/result-brunch.png", "./assets/result-camping.png", "./assets/result-coffee.png", "./assets/result-movie.png", "./assets/result-theme.png", "./assets/settle.wav", "./assets/tick.wav", "./assets/wheel-art.png", "./assets/wheel-brunch.png", "./assets/wheel-camping.png", "./assets/wheel-coffee.png", "./assets/wheel-movie.png", "./assets/wheel-texture.svg", "./assets/wheel-theme.png"],
  "image_ids": ["IMG_CENTER_POINTER_SVG", "IMG_R33_MARKET_WEBP", "IMG_R33_MUSEUM_WEBP", "IMG_R33_PICNIC_WEBP", "IMG_R35_SHOPPING_WEBP", "IMG_RESULT_ART_PNG", "IMG_RESULT_BRUNCH_PNG", "IMG_RESULT_CAMPING_PNG", "IMG_RESULT_COFFEE_PNG", "IMG_RESULT_MOVIE_PNG", "IMG_RESULT_THEME_PNG", "IMG_WHEEL_ART_PNG", "IMG_WHEEL_BRUNCH_PNG", "IMG_WHEEL_CAMPING_PNG", "IMG_WHEEL_COFFEE_PNG", "IMG_WHEEL_MOVIE_PNG", "IMG_WHEEL_TEXTURE_SVG", "IMG_WHEEL_THEME_PNG"]
};
void EXTRA_ASSET_REFS;

// Bundled Japanese glyph fallback is part of editable game source.
{
  const css = document.createElement("style");
  css.textContent = "@font-face{font-family:FloraJP;src:url(\"./assets/flora-jp.woff\");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}body,button,input,textarea,select,h1,h2,h3{font-family:FloraJP,system-ui,sans-serif}html[lang=ja]{line-break:strict}";
  document.head.appendChild(css);
}
document.documentElement.lang = "ja";
