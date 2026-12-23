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
const GAME_MARKUP = "\n<svg class=\"crayon-defs\" aria-hidden=\"true\" focusable=\"false\"><defs><filter id=\"crayon-ink\" x=\"-8%\" y=\"-12%\" width=\"116%\" height=\"124%\" color-interpolation-filters=\"sRGB\"><feTurbulence type=\"fractalNoise\" baseFrequency=\".62 .88\" numOctaves=\"2\" seed=\"29\" result=\"paper\"/><feColorMatrix in=\"paper\" type=\"matrix\" values=\"0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 1.9 0 0 0 -.08\" result=\"wax\"/><feComposite in=\"SourceGraphic\" in2=\"wax\" operator=\"in\" result=\"grain\"/><feDisplacementMap in=\"grain\" in2=\"paper\" scale=\".22\" xChannelSelector=\"R\" yChannelSelector=\"G\" result=\"edge\"/><feComponentTransfer in=\"SourceGraphic\" result=\"core\"><feFuncA type=\"linear\" slope=\".84\"/></feComponentTransfer><feMerge><feMergeNode in=\"core\"/><feMergeNode in=\"edge\"/></feMerge></filter><filter id=\"crayon-text\" x=\"-4%\" y=\"-8%\" width=\"108%\" height=\"116%\" color-interpolation-filters=\"sRGB\"><feTurbulence type=\"fractalNoise\" baseFrequency=\".52 .8\" numOctaves=\"1\" seed=\"29\" result=\"paper\"/><feComposite in=\"SourceGraphic\" in2=\"paper\" operator=\"in\" result=\"grain\"/><feComponentTransfer in=\"SourceGraphic\" result=\"core\"><feFuncA type=\"linear\" slope=\".94\"/></feComponentTransfer><feMerge><feMergeNode in=\"core\"/><feMergeNode in=\"grain\"/></feMerge></filter></defs></svg>\n<main data-build=\"29-v1-r42-startup-fix-20261105\" data-view=\"loading\" class=\"game\" aria-label=\"猫のクローゼット\">\n  <header class=\"topbar\" aria-label=\"ツール\">\n<input id=\"petName\" class=\"pet-name\" aria-label=\"猫の名前\" placeholder=\"猫の名前\" inputmode=\"text\" enterkeyhint=\"done\" value=\"\" maxlength=\"24\" autocomplete=\"off\" spellcheck=\"false\">\n    <button class=\"icon-button\" id=\"undo\" aria-label=\"直前の変更を取り消す\" title=\"元に戻す\" disabled><svg class=\"button-outline\" viewBox=\"0 0 40 40\" aria-hidden=\"true\"><path d=\"M20 2C30.8 1.4 38.2 9.6 38 20.2C38.6 30.6 30.2 38 19.7 38C9 38.6 2 30.2 2 19.5C1.7 9 9.6 1.8 20 2Z\"/><path class=\"wax-overdraw\" d=\"M5.1 11.4C2.8 17.4 3.1 24.8 6.5 30.4M24.8 3.7C31.6 5.7 35.6 10.8 36.3 16.1\"/></svg><svg class=\"tool-glyph\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M8.1 5.6C6.4 6.8 4.8 8.3 3.8 9.9C5.3 11.1 6.7 12.7 8 13.8M4 9.9C7.2 9.6 10.4 9.5 13.6 9.7C20.1 9.9 20.6 18.5 14.3 19.5\"/></svg></button>\n    <button class=\"icon-button\" id=\"reset\" aria-label=\"アイテムをすべて外す\" title=\"クリア\"><svg class=\"button-outline\" viewBox=\"0 0 40 40\" aria-hidden=\"true\"><path d=\"M20.3 2C30.9 2.2 38.5 9.8 38 20.4C37.7 30.9 30.7 38.3 19.8 38C9.3 38.4 1.7 30 2 19.8C1.5 9.4 9.8 1.4 20.3 2Z\"/><path class=\"wax-overdraw\" d=\"M5.1 11.4C2.8 17.4 3.1 24.8 6.5 30.4M24.8 3.7C31.6 5.7 35.6 10.8 36.3 16.1\"/></svg><svg class=\"tool-glyph\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M4.8 6.8Q11.5 6.4 19.2 7M9.1 6.6L9.4 3.8Q12 3.5 14.8 3.9L15 6.7M6.6 7L7.4 19.1Q7.5 20.3 9 20.2L15.6 20Q16.7 20 16.8 18.8L17.6 7.1M10.2 10.2L10.6 16.9M13.8 10.1L13.6 17.1\"/></svg></button>\n    <button class=\"icon-button\" id=\"shuffle\" aria-label=\"ランダムに着せ替える\" title=\"おまかせ\"><svg class=\"button-outline\" viewBox=\"0 0 40 40\" aria-hidden=\"true\"><path d=\"M20 2C30.8 1.4 38.2 9.6 38 20.2C38.6 30.6 30.2 38 19.7 38C9 38.6 2 30.2 2 19.5C1.7 9 9.6 1.8 20 2Z\"/><path class=\"wax-overdraw\" d=\"M5.1 11.4C2.8 17.4 3.1 24.8 6.5 30.4M24.8 3.7C31.6 5.7 35.6 10.8 36.3 16.1\"/></svg><svg class=\"tool-glyph\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M3.1 6.6C5.8 6.1 7.2 7.1 9.1 9.6L14.3 16.2Q16.2 18.3 20.7 17.6M17.5 14.5L20.9 17.6L17.6 20.8M3.2 17.8Q6.6 18.2 9 14.6M14 9Q16.7 6 20.7 6.5M17.5 3.4L20.9 6.5L17.4 9.5\"/></svg></button>\n    <button class=\"icon-button primary\" id=\"save\" aria-label=\"コーデを保存\" title=\"保存\"><svg class=\"button-outline\" viewBox=\"0 0 40 40\" aria-hidden=\"true\"><path d=\"M20.3 2C30.9 2.2 38.5 9.8 38 20.4C37.7 30.9 30.7 38.3 19.8 38C9.3 38.4 1.7 30 2 19.8C1.5 9.4 9.8 1.4 20.3 2Z\"/><path class=\"wax-overdraw\" d=\"M5.1 11.4C2.8 17.4 3.1 24.8 6.5 30.4M24.8 3.7C31.6 5.7 35.6 10.8 36.3 16.1\"/></svg><svg class=\"tool-glyph\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M12 3.2Q11.6 8.7 12.1 14.5M8.1 11.1L12 15L16 10.8M5 15.2L5.2 20Q11.7 20.6 18.9 20L19.1 15.1\"/></svg><span class=\"sr-only\">{{UI_TEXT_1}}</span></button>\n  </header>\n\n  <section class=\"stage-area\" aria-label=\"猫を着せ替えよう\">\n    <div id=\"celebration\" aria-hidden=\"true\"></div>\n    <div class=\"stage\" id=\"stage\">\n      <canvas id=\"ground\" width=\"1145\" height=\"1374\" class=\"ground\" aria-hidden=\"true\"></canvas>\n      <div id=\"character\" class=\"character\">\n      <img id=\"coco\" width=\"1145\" height=\"1374\" class=\"coco\"  alt=\"床に柔らかな影を落とす猫\" draggable=\"false\">\n      <div id=\"outfit\" aria-label=\"今のコーデ\"></div>\n      </div>\n    </div>\n  </section>\n\n  <section class=\"wardrobe\" aria-label=\"クローゼット\">\n    <div id=\"coats\" class=\"coats\" role=\"group\" aria-label=\"毛色\"></div>\n    <div class=\"pieces\" id=\"pieces\" role=\"group\" aria-label=\"アクセサリー\"></div>\n\n  </section>\n  <div id=\"toast\" class=\"sr-only\" role=\"status\" aria-live=\"polite\"></div>\n  <div id=\"loadError\" class=\"load-error\" role=\"alert\" hidden>{{UI_TEXT_2}}<button id=\"retry\">{{UI_TEXT_3}}</button></div>\n</main>\n\n\n";
const GAME_STYLES = "*{box-sizing:border-box} :root{font-family:Arial,Helvetica,sans-serif;color:#272624;background:#f3f2f0;font-synthesis:none;-webkit-tap-highlight-color:transparent} body{margin:0;min-height:100%;display:grid;place-items:center} button,a{font:inherit} button{cursor:pointer;color:inherit;border:0} button:disabled{opacity:.27;cursor:default} button:focus-visible,a:focus-visible{outline:3px solid #b86838;outline-offset:4px} svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.65;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0} .game{position:relative;width:min(100%,460px);height:min(100%,900px);min-height:570px;background:#fff;display:flex;flex-direction:column;overflow:hidden;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)} .topbar{height:64px;padding:13px 24px 0;display:flex;align-items:center;justify-content:space-between;flex:none;z-index:3}.wordmark{font-weight:750;letter-spacing:-1.5px;font-size:25px;line-height:1;display:flex;align-items:center;gap:7px}.brand-dot{width:9px;height:9px;background:#e9a166;border-radius:50%;margin-top:4px}.subtitle{font-size:10px;font-weight:400;letter-spacing:.45px;margin-left:3px;color:#97928d;max-width:45px;line-height:1.3}.tools{display:flex;gap:0}.icon-button{width:42px;height:42px;display:inline-grid;place-items:center;border-radius:50%;background:transparent}.icon-button:hover{background:#f5f3f0}.icon-button:active{transform:scale(.94)} .stage-area{flex:1;min-height:0;position:relative;display:flex;justify-content:center;align-items:center;padding-bottom:25px}.stage{position:relative;height:100%;max-width:100%;aspect-ratio:1145/1374;isolation:isolate;user-select:none;flex:none}.coco{width:100%;height:100%;display:block;position:absolute;inset:0;object-fit:contain;pointer-events:none}.outfit-piece{position:absolute;pointer-events:none;aspect-ratio:1;object-fit:contain;max-width:none}.outfit-piece.entering{animation:put-on .28s cubic-bezier(.2,.7,.2,1)} @keyframes put-on{from{opacity:.15;filter:brightness(1.08);transform:translateY(-7px)}to{opacity:1;filter:none;transform:translateY(0)}}.stage-hint{position:absolute;bottom:4px;margin:0;color:#9c9690;font-size:10.5px;letter-spacing:.13px;line-height:18px}.drop-hint{position:absolute;inset:12% 12% 10%;border:2px dashed #cba882;border-radius:36%;display:grid;place-items:center;opacity:0;font-size:13px;color:#795b41;background:#fff7ea55;transition:opacity .15s;z-index:8;pointer-events:none}.drag-over .drop-hint{opacity:1}.wardrobe{padding:10px 24px 20px;flex:none;z-index:5;background:white}.wardrobe-heading{display:flex;justify-content:space-between;align-items:center;font-size:12px;font-weight:600;padding:0 1px;margin-bottom:10px}.piece-count{font-size:10px;font-weight:400;color:#a39d97}.tabs{display:flex;gap:8px;border-bottom:1px solid #f0eeeb;margin-bottom:13px}.tabs button{position:relative;flex:1;height:44px;background:white;font-size:11px;display:flex;align-items:center;justify-content:center;gap:5px;color:#a09b95;border-radius:9px 9px 0 0}.tabs svg{width:20px;height:20px}.tabs [aria-selected=true]{color:#302c28;background:#f8f5f0}.tabs [aria-selected=true]:after{content:\"\";position:absolute;height:2px;background:#302c28;bottom:-1px;left:25%;right:25%;border-radius:2px}.pieces{display:flex;overflow-x:auto;overflow-y:hidden;gap:9px;padding:3px 3px 9px;margin:0 -3px;scrollbar-width:none;scroll-snap-type:x proximity;touch-action:pan-x}.pieces::-webkit-scrollbar{display:none}.piece{position:relative;width:83px;flex:0 0 83px;padding:0;background:transparent;touch-action:pan-x;scroll-snap-align:start;user-select:none;-webkit-user-select:none}.thumb{height:82px;width:83px;background:#f8f6f3;border:1.5px solid transparent;border-radius:18px;position:relative;overflow:hidden;display:grid;place-items:center}.piece img{position:absolute;max-width:none;pointer-events:none;user-select:none}.piece[aria-pressed=true] .thumb{border-color:#33302c;background:#f1e9de}.piece[aria-pressed=true] .thumb:after{content:\"\";position:absolute;right:7px;top:7px;width:6px;height:6px;border-radius:50%;background:#38332e}.piece-label{display:block;font-size:9px;color:#7a746d;line-height:13px;margin-top:6px;white-space:nowrap}.piece:hover .thumb{background:#f0eae2}.piece.none .thumb{color:#bcb4aa}.piece.none .thumb svg{width:27px;height:27px;stroke-width:1}.bottom-actions{display:flex;gap:11px;align-items:center;margin-top:6px}.shuffle{background:#f5f2ee;width:49px;height:49px;flex:none}.shuffle svg{width:20px;height:20px}.save-button{min-height:49px;border:0;display:flex;align-items:center;justify-content:center;gap:10px;background:#2b2927;color:#fff;font-size:12px;font-weight:500;letter-spacing:.5px;text-decoration:none;border-radius:30px;flex:1;cursor:pointer}.save-button:hover{background:#45403a}.save-button:active{transform:scale(.99)}.save-button svg{width:17px;height:17px}.toast{position:absolute;top:71px;left:50%;transform:translate(-50%,-8px);background:#35302ae8;color:#fff;border-radius:20px;padding:9px 16px;font-size:11px;z-index:20;pointer-events:none;opacity:0;transition:opacity .18s,transform .18s;white-space:nowrap}.toast.visible{opacity:1;transform:translate(-50%,0)}.load-error{position:absolute;top:65px;left:15px;right:15px;background:#fff3e4;padding:12px;border-radius:12px;font-size:12px;z-index:25;text-align:center}.load-error button{background:transparent;text-decoration:underline}.drag-ghost{position:fixed;width:80px;height:80px;z-index:100;pointer-events:none;object-fit:contain;filter:drop-shadow(0 8px 12px #0002)}dialog{border:0;border-radius:24px;width:min(410px,calc(100% - 28px));max-height:95svh;padding:24px 24px 18px;box-shadow:0 24px 100px #0002;text-align:center;overflow:auto;background:white;color:#292522}dialog::backdrop{background:#3e342c55;backdrop-filter:blur(5px)}.dialog-close{position:absolute;top:8px;right:8px;width:36px;height:36px}.result-copy{margin-top:2px}.eyebrow{font-size:9px;font-weight:500;letter-spacing:2.5px;color:#b69b81;margin:0 0 7px}.result-copy h1{font-size:22px;font-weight:500;letter-spacing:-.7px;margin:0}.result-copy+img{display:block;width:100%;height:min(52svh,490px);object-fit:contain}.export-status{font-size:11px;min-height:16px;color:#9c8c7a;margin:0 0 8px}.text-button{font-size:11px;background:transparent;color:#847d76;padding:14px 20px 2px}.result-copy+img:not([src]){visibility:hidden}.accessory-inventory{display:none}@media(min-width:600px){.game{box-shadow:0 12px 80px #36231408}}@media(max-height:740px){.topbar{height:55px;padding-top:8px}.wardrobe{padding-top:6px;padding-bottom:12px}.wardrobe-heading{margin-bottom:4px}.tabs{margin-bottom:8px}.tabs button{height:39px}.thumb{height:70px}.bottom-actions{margin-top:1px}.piece img{transform:scale(.85);transform-origin:50% 40%}.piece-label{margin-top:4px}.save-button{min-height:45px}.shuffle{height:45px;width:45px}.stage-area{padding-bottom:20px}.stage-hint{bottom:0;font-size:9px}}@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}\n\n\n#lookName{font-size:11px;color:#9c8e7d;margin:8px 0 0}.result-art{position:relative;height:min(46svh,420px);isolation:isolate;overflow:hidden}.result-art>img{display:block;width:100%;height:100%;object-fit:contain}.another-button{display:block;width:100%;border:1px solid #ece7e0;background:#f8f5f0;border-radius:30px;min-height:42px;font-size:11px;margin-top:9px}.another-button:hover{background:#f0e8dd}#celebration{position:absolute;inset:0;pointer-events:none;overflow:hidden}.particle{position:absolute;left:50%;top:40%;width:7px;height:11px;background:var(--tone);opacity:0;animation:confetti 1.9s var(--delay) ease-out both;z-index:2}[data-effect=starlight] .particle{width:12px;height:12px;clip-path:polygon(50% 0,62% 38%,100% 50%,62% 62%,50% 100%,38% 62%,0 50%,38% 38%);animation-name:starlight}[data-effect=bubbles] .particle{width:8px;height:8px;border-radius:50%;background:transparent;border:1px solid var(--tone);animation-name:bubbles}@keyframes confetti{0%{opacity:0;transform:translate(0,0) rotate(0)}12%{opacity:.85}80%{opacity:.6}100%{opacity:0;transform:translate(var(--x),calc(var(--y) + 130px)) rotate(var(--turn))}}@keyframes starlight{0%{opacity:0;transform:translate(var(--x),var(--y)) scale(.2)}35%{opacity:.9;transform:translate(var(--x),var(--y)) scale(1.2)}100%{opacity:0;transform:translate(var(--x),calc(var(--y) - 25px)) scale(.2)}}@keyframes bubbles{0%{opacity:0;transform:translate(var(--x),100px) scale(.4)}25%{opacity:.7}100%{opacity:0;transform:translate(var(--x),calc(var(--y) - 65px)) scale(1.3)}}\n\n.icon-button{min-width:44px;min-height:44px}.tabs button{min-height:44px}.game{min-height:560px}\n\n.pieces{justify-content:flex-start}.wardrobe-heading{padding-inline:1px}\n\n.hat-composite{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:4}\n\n/* v5: remove decorative titles, keep compact functional controls. */\n.topbar{height:54px;padding-top:7px;justify-content:flex-end}.stage-area{padding-bottom:0}\n.wardrobe-controls{display:flex;align-items:flex-start;gap:8px}.wardrobe-controls .tabs{flex:1;min-width:0}.piece-nav{display:flex}.piece-nav .icon-button{height:44px;width:44px}\n.stage.is-loading::after{content:\"\";position:absolute;right:18px;top:18px;width:18px;height:18px;border:2px solid #e6dfd6;border-top-color:#7e6955;border-radius:50%;animation:loading-spin .7s linear infinite;z-index:9}\n@keyframes loading-spin{to{transform:rotate(360deg)}}\n@media(prefers-reduced-motion:reduce){.stage.is-loading::after{animation:none}.pieces{scroll-behavior:auto}}\n\n.coco{object-fit:fill} /* Render every fixed-pose state in the common coordinate space. */\n.body-composite{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}\n.toast{top:14px;left:20px;max-width:calc(100% - 140px);padding:8px 10px;white-space:normal;transform:translateY(-8px)}.toast.visible{transform:translateY(0)}\n\n.wardrobe-controls .tabs{gap:2px}.wardrobe-controls .tabs button{font-size:10px;gap:4px}\n@media(max-width:420px){.wardrobe-controls .tabs svg{display:none}.wardrobe-controls{gap:4px}.piece-nav .icon-button{width:44px}.wardrobe{padding-inline:18px}}\n\n/* v10: fixed pose, entire prepared frame fades gently; expression is foreground. */\n.character{position:absolute;inset:0;transform:none}\n.ground{position:absolute;inset:0;width:100%;height:100%;object-fit:fill;pointer-events:none}\n.face-composite{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:5}\n.transition-cover{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:10;will-change:opacity}\n.stage[data-ready=true].is-loading::after{display:none}\n\n/* v10 UI: actual 06b r20 header / circular selectors / unboxed asset tray.\n   White canvas follows Flora's supplied current screenshot. Extra Undo retains\n   the existing cat operation; the 06b project is read-only. */\n:root{font-family:\"Helvetica Neue\",Arial,\"PingFang SC\",sans-serif;color:#343a38;background:#fff}\nbody{background:#fff}.game{width:min(100%,460px);height:100%;max-height:960px;min-height:0;box-shadow:none;padding-bottom:env(safe-area-inset-bottom)}\n.topbar{height:82px;padding:22px 22px 12px;display:grid;grid-template-columns:36px minmax(36px,1fr) repeat(4,44px);gap:4px;align-items:center;flex:none}\n.profile-avatar{width:36px;height:36px;border:1px solid #dce2de;border-radius:50%;display:grid;place-items:center;color:#34483d}.profile-avatar svg{width:23px;height:23px;stroke-width:1.4}\n.profile-name{font-size:21px;font-weight:700;letter-spacing:-.5px;padding-left:6px}\n.topbar .icon-button{position:relative;width:44px;height:44px;padding:0;background:transparent;color:#59625d;min-width:44px;min-height:44px}\n.topbar .icon-button::before{content:\"\";position:absolute;inset:4px;border:1px solid #dce2de;border-radius:50%;background:#fff;pointer-events:none}\n.topbar .icon-button svg{position:relative;width:18px;height:18px;stroke-width:1.6}.topbar .primary{color:white}.topbar .primary::before{background:#34483d;border-color:#34483d}.topbar .icon-button:hover::before{background:#f2f5f2}.topbar .primary:hover::before{background:#445d4e}\n.stage-area{padding:0;flex:1;min-height:0}.stage{overflow:visible}\n.wardrobe{padding:10px 22px 24px;flex:none;background:#fff}\n.wardrobe-controls{display:flex;align-items:center;justify-content:center;gap:8px;margin-bottom:12px}\n.wardrobe-controls .tabs{display:flex;gap:10px;flex:0 1 auto;border:0;margin:0;justify-content:center}\n.wardrobe-controls .tabs button{position:relative;width:56px;flex:none;height:62px;min-height:44px;background:transparent;border-radius:0;display:flex;flex-direction:column;gap:5px;justify-content:flex-start;padding:8px 0 0;color:#68766b;font-size:10px}\n.wardrobe-controls .tabs button::before{content:\"\";position:absolute;top:2px;left:8px;width:40px;height:40px;border:1px solid #dbe1dc;border-radius:50%;background:#fafbf9;z-index:0}\n.wardrobe-controls .tabs [aria-selected=true]::before{outline:1.5px solid #34483d;outline-offset:3px;background:#f5f3ed}\n.wardrobe-controls .tabs [aria-selected=true]{color:#34483d}.wardrobe-controls .tabs [aria-selected=true]::after{display:none}\n.wardrobe-controls .tabs svg{display:block;position:relative;width:22px;height:22px;margin:3px 0 5px}.wardrobe-controls .tabs span{position:relative;line-height:13px}\n.piece-arrow{background:transparent;color:#8e9b93;flex:none;width:44px;height:44px;align-self:flex-start;margin-top:0}.piece-arrow svg{width:16px;height:16px}\n.pieces{display:flex;gap:8px;margin:0 -3px;padding:3px 3px 8px;min-height:70px;scrollbar-width:thin;scrollbar-color:#b7c0b9 transparent;scroll-snap-type:x proximity}\n.piece{width:58px;flex:0 0 58px;padding:0;scroll-snap-align:start}.thumb{width:58px;height:58px;border:1px solid transparent;border-radius:14px;background:transparent;overflow:hidden}\n.piece[aria-pressed=true] .thumb{border-color:#ccd8ce;background:#f4f7f3}.piece[aria-pressed=true] .thumb::after{width:4px;height:4px;right:4px;top:4px;background:#34483d}.piece:hover .thumb{background:#f4f7f3}\n.piece img{transform:none!important}.piece-label{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}.piece.none .thumb{color:#b7beb8}.piece.none .thumb svg{width:24px;height:24px}\n.toast{top:82px;left:50%;transform:translate(-50%,-5px);max-width:calc(100% - 50px);font-size:10px;background:#34483deb}.toast.visible{transform:translate(-50%,0)}\n.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}\n@media(max-width:350px){.topbar{padding-inline:14px;grid-template-columns:32px minmax(28px,1fr) repeat(4,44px);gap:1px}.profile-avatar{width:32px;height:32px}.profile-name{font-size:18px;padding-left:3px}.wardrobe{padding-inline:14px}.wardrobe-controls{gap:2px}.wardrobe-controls .tabs{gap:8px}}\n@media(max-height:660px){.topbar{height:66px;padding-top:12px;padding-bottom:8px}.wardrobe{padding-top:6px;padding-bottom:14px}.wardrobe-controls{margin-bottom:6px}.toast{top:65px}}\n\n.glasses-composite{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:6}\n\n.hat-composite.occludes-face{z-index:6}.glasses-composite{z-index:7}\n\n/* v11: selections use colour and scale, without rings, dots or captions. */\n.wardrobe-controls .tabs button{height:48px;padding-top:7px;justify-content:center;color:#a3aca5}\n.wardrobe-controls .tabs button::before,.wardrobe-controls .tabs button::after{display:none!important}\n.wardrobe-controls .tabs button span,.piece-label{display:none}\n.wardrobe-controls .tabs svg{width:25px;height:25px;margin:0;transition:transform .16s,color .16s}\n.wardrobe-controls .tabs [aria-selected=true]{color:#344f3d;background:transparent}\n.wardrobe-controls .tabs [aria-selected=true] svg{transform:scale(1.18)}\n.thumb{border:0;transition:transform .16s,background .16s}\n.piece[aria-pressed=true] .thumb{border:0;background:#eaf1e8;transform:scale(var(--selection-scale,1.08))}\n.piece[aria-pressed=true] .thumb::after{display:none}\n.pieces{padding-top:6px;padding-bottom:9px;min-height:75px;gap:9px}\n\n/* V12: quiet controls; horizontal shelf remains swipe/scroll/keyboard accessible. */\n.profile-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.profile-avatar{overflow:hidden}.profile-avatar img{width:100%;height:100%;object-fit:cover}.drop-hint,.piece-arrow{display:none!important}\n\n/* Same result-card particles, now in the main stage above Coco. */\n.stage-area>#celebration{position:absolute;inset:0 0 auto;height:54%;pointer-events:none;overflow:hidden;z-index:10}\n.stage-area #celebration .particle{top:12%}\n.stage-area #celebration[data-effect=starlight] .particle{animation-name:main-stars}\n@keyframes main-stars{0%{opacity:0;transform:translate(var(--x),70px) scale(.3)}25%{opacity:.9;transform:translate(var(--x),25px) scale(1.05)}100%{opacity:0;transform:translate(var(--x),-95px) scale(.35)}}\n@media(prefers-reduced-motion:reduce){#celebration{display:none!important}}\n\n/* V13 unified accessory shelf: no category row, shared alignment and focus. */\n.wardrobe{padding-top:8px;padding-bottom:24px}\n.pieces{gap:12px;padding:7px 5px 10px;margin:0 -5px;min-height:78px}\n.piece{min-height:58px}\n@media(max-height:660px){.wardrobe{padding-top:4px;padding-bottom:12px}.topbar{height:62px}}\n@media(max-height:420px){.topbar{height:54px;padding-top:5px;padding-bottom:5px}.wardrobe{padding-block:4px}.pieces{min-height:69px;padding-block:5px}}\n\n/* Feed-only layout. Active editor geometry remains the approved V14 layout. */\n.game[data-view=loading]{visibility:hidden}\n.game[data-view=standby]{padding-top:68px;padding-bottom:90px}\n.game[data-view=standby] .topbar{display:none}\n.game[data-view=standby] .wardrobe{padding:10px 30px 12px;pointer-events:none}\n.game[data-view=standby] .pieces{scrollbar-width:none}\n.game[data-view=standby] .stage-area{min-height:0}\n@media(max-height:480px){.game[data-view=standby]{padding-top:44px;padding-bottom:66px}.game[data-view=standby] .wardrobe{padding-block:3px}}\n\n.game:not([data-ready=true]) .stage-area,.game:not([data-ready=true]) .wardrobe,.game:not([data-ready=true]) .topbar{visibility:hidden}\n\n/* A clipped garment thumbnail, never the fitted full-character sprite. */\n.garment-thumbnail{display:block;width:58px;height:58px;pointer-events:none}\n\n\n/* Local review: measured rug / controls share the same edge gap. */\n.game,.game[data-view=standby]{--selection-scale:1.08;--composition-gap:max(24px,env(safe-area-inset-top),env(safe-area-inset-bottom));padding:0;padding-top:var(--composition-gap)}\n.topbar{position:absolute;top:calc(var(--composition-gap) - 4px);left:0;right:0;height:44px;padding:0 22px;z-index:8}\n.stage-area{position:absolute;inset:0;display:block;padding:0}\n.stage{position:absolute;margin:0}\n.wardrobe,.game[data-view=standby] .wardrobe{position:absolute;left:0;right:0;bottom:var(--composition-gap);padding:0 22px}\n.pieces{height:72px;min-height:72px;padding:7px 5px;margin:0 -5px;align-items:center;scrollbar-width:none}\n.pieces::-webkit-scrollbar{display:none}\n.thumb{transition:background .16s}\n.character{mix-blend-mode:multiply}\n@media(max-height:660px){.game,.game[data-view=standby]{--composition-gap:max(18px,env(safe-area-inset-top),env(safe-area-inset-bottom))}}\n@media(max-height:420px){.game,.game[data-view=standby]{--composition-gap:max(12px,env(safe-area-inset-top),env(safe-area-inset-bottom))}}\n@media(max-width:350px){.topbar{padding-inline:14px}.wardrobe,.game[data-view=standby] .wardrobe{padding-inline:14px}}\n\n/* Feed-only cached art; no effect on play or export. */\n.standby-frame{position:absolute;inset:0;width:100%;height:100%;object-fit:fill;pointer-events:none;z-index:6}\n.cached-standby>.ground,.cached-standby>.character{visibility:hidden}\n\n/* R6: current 06b R34 visual hierarchy, pet name, two quiet shelves. */\n.game{--composition-gap:max(24px,env(safe-area-inset-top),env(safe-area-inset-bottom));max-height:960px}\n.topbar{padding:0 26px;grid-template-columns:minmax(60px,1fr) repeat(4,44px);gap:4px}\n.pet-name{font:700 24px/1.2 \"Helvetica Neue\",Arial,\"PingFang SC\",sans-serif;color:#343a38;letter-spacing:-.6px;min-width:0;width:100%;background:none;border:0;padding:0 6px 0 4px;border-radius:6px;outline-offset:3px;text-overflow:ellipsis}\n.pet-name:focus{outline:1px solid #b6c4b9;background:#f5f8f4}\n.pet-name{cursor:text}\n.wardrobe,.game[data-view=standby] .wardrobe{padding:0 30px;display:flex;flex-direction:column;gap:10px}\n.coats{display:flex;justify-content:space-between;height:44px;gap:1px;flex:none}\n.coat-choice{width:44px;height:44px;flex:0 1 44px;min-width:0;padding:2px;border:0;background:transparent;border-radius:12px;display:grid;place-items:center}\n.coat-choice img{width:36px;height:36px;object-fit:contain;pointer-events:none;transition:transform .15s}\n.coat-choice[aria-pressed=true]{background:#eaf1e8}.coat-choice[aria-pressed=true] img{transform:scale(1.08)}\n.pieces{height:54px;min-height:54px;padding:5px 3px;margin:0 -3px;gap:8px;scrollbar-width:none}\n.piece{width:47px;flex:0 0 47px;min-height:44px;height:44px;display:grid;place-items:center}.thumb{height:44px;width:44px;border-radius:10px}\n.piece img{width:44px!important;height:44px!important}.garment-thumbnail{width:44px;height:44px}\n.game[data-view=standby] .coats{pointer-events:none}\n@media(max-width:350px){.topbar{padding-inline:14px;gap:0}.pet-name{font-size:21px}.wardrobe,.game[data-view=standby] .wardrobe{padding-inline:18px}}\n@media(max-height:480px){.game{--composition-gap:12px}.wardrobe,.game[data-view=standby] .wardrobe{gap:4px}.pet-name{font-size:20px}}\n.coat-choice img{border-radius:50%}\n/* Leave the FYP host's right action rail clear while the editor is inactive. */\n.game[data-view=standby] .wardrobe{padding-left:30px;padding-right:54px}\n.game[data-view=standby] .pieces{gap:6px}\n.game[data-view=standby] .piece{width:44px;flex-basis:44px}\n\n/* R8: six complete accessory slots, measured optical spacing. */\n.game{--row-gap:14px;--shelf-inset:24px;--tile-gap:4px;--selection-scale:1.045}\n.wardrobe,.game[data-view=standby] .wardrobe{padding-inline:var(--shelf-inset);gap:var(--row-gap)}\n.coats{height:44px}\n.pieces,.game[data-view=standby] .pieces{margin:0;padding:2px 0;gap:var(--tile-gap);height:var(--piece-row-height,56px);min-height:0;align-items:center;overflow-x:auto;overflow-y:hidden}\n.piece,.game[data-view=standby] .piece{width:calc((100% - 5 * var(--tile-gap)) / 6);flex:0 0 calc((100% - 5 * var(--tile-gap)) / 6);height:var(--tile-size,52px);min-height:0}\n.thumb{width:calc(var(--tile-size,52px) - 3px);height:calc(var(--tile-size,52px) - 3px);border-radius:12px}\n.piece img{width:100%!important;height:100%!important}.garment-thumbnail{width:100%;height:100%}\n@media(max-width:350px){.game{--shelf-inset:12px;--row-gap:12px;--tile-gap:2px}}\n@media(max-height:480px){.game{--row-gap:10px}}\n/* Center both shelves in the complete frame and keep the FYP rail clear. */\n.game[data-view=standby] .wardrobe{padding-inline:54px}\n.game[data-view=standby] .coat-choice img{width:min(36px,100%);height:auto;aspect-ratio:1;min-width:0}\n\n/* R12: keep the tools fixed, reserve breathing room after the name field. */\n.pet-name{width:calc(100% - 12px);max-width:180px;height:36px;padding:5px 8px;font-size:22px;letter-spacing:-.4px}\n.pet-name::placeholder{font-size:12px;line-height:1.2;font-weight:400;letter-spacing:0;color:#829087;opacity:1}\n@media(max-width:350px){.pet-name{font-size:20px;padding-inline:6px}}\n\n/* R13: placeholder and input share one baseline; prevent the small hint\n   from sitting on the larger entered-name baseline. Keep the R12 tool gap. */\n.pet-name{padding:0 3px;line-height:36px}\n.pet-name:placeholder-shown{font-family:Arial,\"Helvetica Neue\",\"PingFang SC\",sans-serif;font-size:16px;font-weight:500;letter-spacing:-.25px}\n.pet-name::placeholder{font:inherit;line-height:inherit;letter-spacing:inherit;color:#748279;opacity:1}\n@media(max-width:350px){.pet-name{padding-inline:3px}.pet-name:placeholder-shown{font-size:14px}}\n\n/* R14: editable pet name and hint share a rounded handwritten font. */\n@font-face{font-family:'Kitten Preview E';src:url('./assets/fonts/candidate-E.woff2') format('woff2');font-weight:400;font-style:normal;font-display:swap}\n.pet-name,.pet-name:placeholder-shown{font-family:'Kitten Preview E','PingFang SC',cursive;font-weight:400;letter-spacing:0}\n\n.pet-name:placeholder-shown{font-size:18px}\n@media(max-width:350px){.pet-name:placeholder-shown{font-size:16px}}\n\n/* R17: borderless name, common 44 px hit area and aligned tool centers. */\n.topbar{padding-inline:24px;column-gap:4px}\n.pet-name{height:44px;line-height:44px;padding:0;border:0;border-radius:0;align-self:center}\n.pet-name:focus{outline:0;background:none}\n.pet-name:focus-visible{outline:1px solid #b6c4b9;outline-offset:2px;border-radius:4px}\n@media(max-width:350px){.topbar{padding-inline:14px;column-gap:0}.pet-name{padding:0}}\n\n/* Foil uses the original landscape art; its tray preview has an independent scale. */\n.piece[data-item=\"foil\"] img{width:88%!important;height:88%!important;left:6%!important;top:6%!important;object-fit:contain}\n\n/* 144px fur samples at 36 CSS px: high-density detail, native smooth circular clipping. */\n.coat-swatch{display:block;width:min(36px,100%);height:auto;aspect-ratio:1;border-radius:50%;overflow:hidden;fill:none;stroke:none;pointer-events:none;transition:transform .15s}\n.coat-choice[aria-pressed=true] .coat-swatch{transform:scale(1.08)}\n\n.coat-choice .coat-swatch{width:min(36px,100%);height:auto;object-fit:cover;image-rendering:auto;border-radius:50%}\n\n/* R23: softly hand-drawn toolbar, legible handwritten pet name, 6.5-item shelf. */\n.topbar .icon-button::before{display:none}\n.topbar .icon-button .button-outline{position:absolute;inset:2px;width:40px;height:40px;fill:#fff;stroke:#b7c4bb;stroke-width:1.1;pointer-events:none}\n.topbar .icon-button .tool-glyph{position:relative;width:21px;height:21px;stroke-width:1.85;stroke-linecap:round;stroke-linejoin:round}\n.topbar .icon-button{color:#586e60}\n.topbar .primary{color:#fff}\n.topbar .primary .button-outline{fill:#344f3e;stroke:#344f3e;stroke-width:1.2}\n.topbar .icon-button:hover .button-outline{fill:#f1f5ee}\n.topbar .primary:hover .button-outline{fill:#42634d}\n.pet-name,.pet-name:placeholder-shown{font-family:'Kitten Preview E','PingFang SC',cursive;font-weight:400;font-synthesis:none;letter-spacing:0;line-height:44px}\n.pet-name{font-size:22px}.pet-name:placeholder-shown{font-size:18px}\n.pet-name::placeholder{color:#627968;opacity:1}\n.piece,.game[data-view=standby] .piece{width:var(--tile-size);flex:0 0 var(--tile-size)}\n@media(max-width:350px){.game{--tile-gap:1.5px}.pet-name{font-size:19px}.pet-name:placeholder-shown{font-size:15px}}\n\n/* R23 revision 2: visible wax pigment, paper grain and overlapping crayon strokes. */\n.crayon-defs{position:absolute;width:0;height:0;overflow:hidden;pointer-events:none}\n.topbar .icon-button .button-outline,.topbar .icon-button .tool-glyph,.pet-name{filter:url(#crayon-ink)}\n.topbar .icon-button .button-outline{stroke:#839b88;stroke-width:1.9;fill:#fcfdf8}\n.topbar .icon-button .tool-glyph{width:22px;height:22px;stroke-width:2.65}\n.topbar .icon-button{color:#3f614a}\n.topbar .primary{color:#fff}\n.topbar .primary .button-outline{fill:#375e41;stroke:#375e41;stroke-width:2}\n.button-outline .wax-overdraw{fill:none;stroke-width:1.25;opacity:.6}\n.topbar .primary .wax-overdraw{stroke:#a5bd99;opacity:.42}\n.pet-name,.pet-name::placeholder{color:#476b4d;-webkit-text-stroke:.28px currentColor}\n.topbar .icon-button:disabled{opacity:.38}\n\n/* R24: readable ink cores; texture stays on wax borders and gentle fill variation. */\n.pet-name,.pet-name::placeholder{color:#304d38;-webkit-text-stroke:0;letter-spacing:0}\n.pet-name{filter:url(#crayon-text)}\n.topbar .icon-button .tool-glyph{filter:none;width:23px;height:23px;stroke-width:2.25}\n.topbar .icon-button{color:#304d38}\n.topbar .primary{color:#fff}\n.topbar .icon-button .button-outline{stroke:#7c9382;stroke-width:1.8}\n.topbar .primary .button-outline{fill:#345a3f;stroke:#345a3f}\n.topbar .icon-button:disabled{opacity:.45}\n\n/* User-selected font E; same native family/weight in UI and exported card. */\n.pet-name,.pet-name:placeholder-shown{font-family:'Kitten Preview E',Arial,sans-serif;font-weight:400;font-synthesis:none}\n\n.pet-name:placeholder-shown{font-size:18px}@media(max-width:350px){.pet-name:placeholder-shown{font-size:15px}}\n\n/* R38 art direction: one continuous, bright backdrop with readable crayon UI. */\n:root{--scene:#626c45;--ink:#fff4d9;--line:#dad7b4;--button:#f9f1de;--glyph:#4b5137;--accent:#a3553e;--accent-hover:#904632;--select:#dacb9e;--selection-line:#4b5137;--wax:#f4cfac}\n:root[data-palette=gradient]{--scene:linear-gradient(165deg,#626c45 0%,#6b7650 48%,#849066 100%)}\n:root[data-palette=cream]{--scene:#faf5ed;--ink:#634c3c;--line:#b99b78;--button:#fffcf5;--glyph:#70533e;--accent:#a35d40;--select:#eddbc4}\n:root[data-palette=dark]{--scene:#282a2d}\n:root[data-palette=lemon]{--scene:linear-gradient(180deg,#fff 0%,#fffcf3 25%,#fff5d9 63%,#ffedb5 100%);--ink:#655247;--line:#a28c78;--button:#fffefa;--glyph:#655247;--accent:#ffda66;--accent-hover:#ffd552;--select:#fff5d6;--selection-line:#ecc241;--wax:#ffeeb8;--primary-glyph:#58472d;--primary-line:#f2ce5f}\n:root[data-palette=blush]{--scene:linear-gradient(180deg,#fff 0%,#fff9fb 25%,#ffeaf0 63%,#ffd8e5 100%);--ink:#655247;--line:#a28c78;--button:#fffefa;--glyph:#655247;--accent:#f1caa6;--accent-hover:#e8b98e;--select:rgba(255,255,255,.62);--selection-line:#ac8c70;--wax:#fff0de;--primary-glyph:#604638;--primary-line:#af8c69}\n/* Paint the viewport once. Transparent descendants cannot restart a gradient. */\nhtml:root{min-height:100%;background:var(--scene);background-attachment:fixed;background-repeat:no-repeat;background-size:100% 100%}\nbody,.game,.stage-area,.wardrobe,.topbar{background:transparent}\n.character{mix-blend-mode:normal}\n.pet-name,.pet-name::placeholder{color:var(--ink)}\n.pet-name:focus-visible{outline-color:var(--line)}\n.topbar .icon-button{color:var(--glyph)}\n.topbar .icon-button .button-outline{fill:var(--button);stroke:var(--line)}\n.topbar .primary{color:var(--primary-glyph,#fff)}\n.topbar .primary .button-outline{fill:var(--accent);stroke:var(--primary-line,var(--accent))}\n.topbar .primary .wax-overdraw{stroke:var(--wax)}\n.topbar .icon-button:hover{background:transparent}\n.topbar .icon-button:hover .button-outline{fill:var(--select)}\n.topbar .primary:hover .button-outline{fill:var(--accent-hover)}\n.topbar .icon-button:disabled{opacity:.48}\n.piece:hover .thumb,.piece[aria-pressed=true] .thumb,.coat-choice[aria-pressed=true]{background:var(--select)}\n:root:is([data-palette=lemon],[data-palette=blush]) .coat-choice[aria-pressed=true]{outline:1px solid var(--selection-line);outline-offset:-1px}\n:root:is([data-palette=lemon],[data-palette=blush]) .piece[aria-pressed=true] .thumb{box-shadow:inset 0 0 0 1px var(--selection-line)}\n.piece[aria-pressed=true] .thumb::after{background:var(--selection-line)}\n.toast{background:var(--ink);color:#fff}\n\n/* R38: move the existing random-outfit celebration down with the stage. */\n.stage-area>#celebration{top:clamp(24px,8%,40px)}\n\n/* R40: only the star celebration moves another 30px down. */\n.stage-area>#celebration[data-effect=starlight]{top:calc(clamp(24px,8%,40px) + 30px)}\n.character{transform-origin:50% 86%}\n#ground{transform-origin:50% 86%}\n\n/* Local art candidate: same-hue warm yellow fill, warm ink and a calm moving demo shelf. */\n:root[data-palette=lemon] .topbar .primary .button-outline{filter:none}\n:root[data-palette=lemon] .pet-name:focus-visible{outline-color:var(--selection-line)}\n.game[data-view=standby] .pieces{scroll-snap-type:none}\n.piece .thumb,.coat-choice{transition:background-color .22s ease,box-shadow .22s ease,transform .15s ease}\n@media(prefers-reduced-motion:reduce){.piece .thumb,.coat-choice{transition:none}}\n\n/* Platform safe area; artwork and gesture geometry remain proportional. */\n.game{--composition-gap:25px;min-height:0;height:100%;width:100%;max-width:none}.topbar{top:calc(40px + env(safe-area-inset-top,0px));padding-inline:25px}.wardrobe{padding-inline:25px}.coats,.pieces{margin-left:0;margin-right:0}\n";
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
    "ai-reference/black-ai.webp": "IMG_AI_REFERENCE_BLACK_AI_WEBP",
    "ai-reference/calico-ai.webp": "IMG_AI_REFERENCE_CALICO_AI_WEBP",
    "ai-reference/cow-ai.webp": "IMG_AI_REFERENCE_COW_AI_WEBP",
    "ai-reference/shorthair-classic-r6.webp": "IMG_AI_REFERENCE_SHORTHAIR_CLASSIC_R6_WEBP",
    "ai-reference/siamese-ai.webp": "IMG_AI_REFERENCE_SIAMESE_AI_WEBP",
    "ai-reference/tabby-mackerel-r6.webp": "IMG_AI_REFERENCE_TABBY_MACKEREL_R6_WEBP",
    "assets/alien-repair-v11.webp": "IMG_ALIEN_REPAIR_V11_WEBP",
    "assets/antlers-repair-v11.webp": "IMG_ANTLERS_REPAIR_V11_WEBP",
    "assets/bee-fitted-v10.webp": "IMG_BEE_FITTED_V10_WEBP",
    "assets/bunny-ears-v12.webp": "IMG_BUNNY_EARS_V12_WEBP",
    "cache/coat-swatch-black.webp": "IMG_CACHE_COAT_SWATCH_BLACK_WEBP",
    "cache/coat-swatch-calico.webp": "IMG_CACHE_COAT_SWATCH_CALICO_WEBP",
    "cache/coat-swatch-cow.webp": "IMG_CACHE_COAT_SWATCH_COW_WEBP",
    "cache/coat-swatch-original.webp": "IMG_CACHE_COAT_SWATCH_ORIGINAL_WEBP",
    "cache/coat-swatch-shorthair.webp": "IMG_CACHE_COAT_SWATCH_SHORTHAIR_WEBP",
    "cache/coat-swatch-siamese.webp": "IMG_CACHE_COAT_SWATCH_SIAMESE_WEBP",
    "cache/coat-swatch-tabby.webp": "IMG_CACHE_COAT_SWATCH_TABBY_WEBP",
    "cache/thumb-alien.webp": "IMG_CACHE_THUMB_ALIEN_WEBP",
    "cache/thumb-antlers.webp": "IMG_CACHE_THUMB_ANTLERS_WEBP",
    "cache/thumb-bee.webp": "IMG_CACHE_THUMB_BEE_WEBP",
    "cache/thumb-bunny.webp": "IMG_CACHE_THUMB_BUNNY_WEBP",
    "cache/thumb-christmas.webp": "IMG_CACHE_THUMB_CHRISTMAS_WEBP",
    "cache/thumb-denim.webp": "IMG_CACHE_THUMB_DENIM_WEBP",
    "cache/thumb-holiday.webp": "IMG_CACHE_THUMB_HOLIDAY_WEBP",
    "cache/thumb-paper.webp": "IMG_CACHE_THUMB_PAPER_WEBP",
    "cache/thumb-pumpkin.webp": "IMG_CACHE_THUMB_PUMPKIN_WEBP",
    "cache/thumb-raincoat.webp": "IMG_CACHE_THUMB_RAINCOAT_WEBP",
    "cache/thumb-sheet.webp": "IMG_CACHE_THUMB_SHEET_WEBP",
    "cache/thumb-tree.webp": "IMG_CACHE_THUMB_TREE_WEBP",
    "cache/thumb-witch.webp": "IMG_CACHE_THUMB_WITCH_WEBP",
    "assets/christmas-hood-v13.webp": "IMG_CHRISTMAS_HOOD_V13_WEBP",
    "assets/coco-approved.webp": "IMG_COCO_APPROVED_WEBP",
    "assets/coco-face-closed-v12.webp": "IMG_COCO_FACE_CLOSED_V12_WEBP",
    "assets/coco-fitted-denim.webp": "IMG_COCO_FITTED_DENIM_WEBP",
    "assets/coco-fitted-raincoat-v4.webp": "IMG_COCO_FITTED_RAINCOAT_V4_WEBP",
    "assets/coco-left-wink-v14.webp": "IMG_COCO_LEFT_WINK_V14_WEBP",
    "assets/denim-repair-v11.webp": "IMG_DENIM_REPAIR_V11_WEBP",
    "assets/foil-hat-original.webp": "IMG_FOIL_HAT_ORIGINAL_WEBP",
    "assets/holiday-repair-v11.webp": "IMG_HOLIDAY_REPAIR_V11_WEBP",
    "assets/ivory-rug-r1.webp": "IMG_IVORY_RUG_R1_WEBP",
    "assets/material-bare.webp": "IMG_MATERIAL_BARE_WEBP",
    "assets/material-bee.webp": "IMG_MATERIAL_BEE_WEBP",
    "assets/material-christmas.webp": "IMG_MATERIAL_CHRISTMAS_WEBP",
    "assets/material-denim.webp": "IMG_MATERIAL_DENIM_WEBP",
    "assets/material-holiday.webp": "IMG_MATERIAL_HOLIDAY_WEBP",
    "assets/material-raincoat.webp": "IMG_MATERIAL_RAINCOAT_WEBP",
    "assets/orange-ai-transparent-q92.webp": "IMG_ORANGE_AI_TRANSPARENT_Q92_WEBP",
    "assets/paper-overlay-r10.webp": "IMG_PAPER_OVERLAY_R10_WEBP",
    "assets/pumpkin-repair-v11.webp": "IMG_PUMPKIN_REPAIR_V11_WEBP",
    "assets/sheet-overlay-r9.webp": "IMG_SHEET_OVERLAY_R9_WEBP",
    "assets/tree-rim-v10.webp": "IMG_TREE_RIM_V10_WEBP",
    "assets/witch_hat-v10.webp": "IMG_WITCH_HAT_V10_WEBP"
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
  playableReplaceMarkup(container, markup);
  const style = document.createElement('style');
  style.textContent = GAME_STYLES;
  document.head.append(style);
  document.documentElement.lang = 'ja';
  document.getElementById('petName').placeholder = cfg.PET_NAME;
  let stopCachedFade, clearCachedStandby, preparePlayAssets, warmStandby, validReaction, nextReaction, validate, visibleThumbRects, measureThumbnail, fitStage, prepareRug, paintRug, notify, persist, baseSource, commit, equip, freezeFade, snapshotFrame, fadeToFrame, renderOutfit, eyeContour, prepareEyeContours, paintFace, paintGarment, paintAccessory, restoreFaceOpening, paintFittedHead, hatTransform, earPath, forelockPath, paintContactShade, fittedFoilLayer, paintHat, prepareAccessoryHit, hitBody, hitWornPiece, stagePoint, canRemoveWorn, paintChristmasThumbnail, christmasThumbnail, card, renderPieces, nextLook, surprise, celebrate, dragPreviewSource, beginDrag, finishDrag, loadImage, preload, paintProfileHeader, applyProfile, setProfile, prepareExportFont, drawExportProfile, exportSceneBounds, makeLookCard, exportLook, stopPreviewShelf, scrollPreviewShelf, stopStandby, syncStandby, drawPreview, drawPreviewOriginal, switchView, bootCoco, backdropMatte, liftWhiteBackdrop, paintSceneBackground, createSuccessSamples, prepareFaceColorFieldsBefore, faceRatioBefore, makeProtectionBefore, recolorBefore, prepareFaceColorFields, faceRatio, makeProtection, recolor, makeMask, legacyRefineCoatProtection, hoodCoverage, denimCollarBand, refineDenimCollarMatte, compositeDenimNeckFur, raincoatCollarBand, refineRaincoatCollarMatte, compositeRaincoatNeckFur, compositeCostumeNeckFur, compositeNoseJunction, clothingMatte, eyeNoseGuard, refineCoatProtection, whiskerZone, whiskerMatte, restoreWhiskerHighlights, cacheRugOcclusion, remember, prepareColorField, prepareMaterialMask, prepareColorAssets, rawCat, composeCat, makeCoatSwatch, renderCoats, savePetName, resetPetName, cleanPaperEdge, paperOverlay, transparentBody, transparentGarment, extendTransparentFurColor, cleanTransparentFurColor;
  // Original authored section: fitting.js

  /* One fixed-pose fitting registry. New pieces stay out of the wardrobe until
     their coverage, foreground occlusion, contact shadow and export are reviewed. */
  'use strict';
  const COCO_FIT = {
    coordinateSpace: [1145, 1374],
    bodyAnchors: {
      neck: [565, 745],
      shoulders: [[345, 790], [770, 790]],
      frontCuffs: [[480, 1135], [650, 1135]],
      hindPawTops: [[350, 1145], [780, 1145]],
      groundY: 1225
    },
    protected: ['face', 'ears', 'four-white-paws', 'upright-tail', 'ground-shadow'],
    // Only clothing may vary inside this envelope; the base cat never moves.
    garmentEnvelope: [120, 600, 980, 1175],
    garments: {
      denim: {
        patchBounds: [140, 600, 970, 1175]
      },
      glam: {
        patchBounds: [120, 610, 980, 1030]
      },
      holiday: {
        patchBounds: [120, 610, 980, 1030]
      },
      sailor_collar: {
        patchBounds: [200, 620, 900, 1080]
      }
    },
    body: {
      denim: {
        anchorSpace: 'full-character',
        coverage: 'continuous shoulder sides and cuffs; approved base plus bounded V11 patch',
        foreground: ['chin-over-collar', 'paws-below-cuffs'],
        contact: 'baked collar, sleeve and cuff shading',
        status: 'V11 local screenshot checks complete; Flora visual acceptance pending'
      },
      glam: {
        anchorSpace: 'garment-over-immutable-cat',
        coverage: 'short shoulder cape over neck and upper chest only; lower torso, front legs and folded hind haunches intentionally exposed',
        foreground: ['chin-over-collar', 'cape-on-upper-chest', 'original-front-legs-before-hind-haunches'],
        contact: 'baked neck, overlapping petals and soft upper-chest shade',
        status: 'local-review'
      },
      holiday: {
        anchorSpace: 'garment-over-immutable-cat',
        coverage: 'short knitted shoulder cape; all hems end on upper torso, entirely clear of lower legs and paws',
        foreground: ['chin-over-collar', 'cape-on-upper-chest', 'original-front-legs-before-hind-haunches'],
        contact: 'baked chin/neck contact and soft cape shade on upper chest',
        status: 'local-review'
      },
      sailor_collar: {
        anchorSpace: 'full-character',
        coverage: 'neck and upper chest only; bare torso intentional',
        foreground: ['chin-over-neck-ring'],
        contact: 'baked fur-to-collar and scarf shadows',
        status: 'local-review'
      },
      chef_scarf: {
        anchorSpace: 'full-character',
        coverage: 'neck and upper chest only; bare torso intentional',
        foreground: ['chin-over-neck-band'],
        contact: 'baked knot and cloth-to-fur shadows',
        status: 'local-review'
      },
      raincoat: {
        anchorSpace: 'full-character',
        coverage: 'continuous shoulders, chest, sleeves, flanks and hem to white hind paws; no body-fur fringe at side edges',
        foreground: ['chin-over-collar', 'paws-below-cuffs', 'tail-outside-coat'],
        contact: 'baked collar, sleeve roots, cuffs and wrapped side hem',
        status: 'local-review'
      }
    },
    // Visible hat pixels must stay inside the central [435,695] corridor.
    hatCorridor: [435, 695],
    hats: {
      beret: {
        anchor: [256, 176],
        seat: [565, 319],
        size: 430,
        angle: 0,
        shadow: [571, 326, 105, 16, .24],
        contactShadow: [565, 319, 92, 7, .34],
        forelock: {
          baseY: 317,
          curve: .0004
        },
        coverage: 'central crown; ears clear',
        foreground: ['forelock'],
        contact: 'narrow brim occlusion plus soft lower-right cast shade'
      },
      sailor: {
        anchor: [256, 196],
        seat: [565, 298],
        size: 350,
        angle: 0,
        shadow: [571, 312, 106, 19, .28],
        contactShadow: [565, 303, 92, 8, .40],
        coverage: 'central crown; ears clear',
        foreground: ['forelock'],
        contact: 'band seats into fur with ambient and cast shade'
      },
      chef: {
        anchor: [255, 264],
        seat: [565, 298],
        size: 400,
        angle: 0,
        shadow: [570, 307, 68, 16, .28],
        contactShadow: [565, 298, 60, 7, .40],
        coverage: 'chef crown between ears',
        foreground: ['forelock', 'head-in-front-of-rear-opening'],
        contact: 'rear opening hidden; pleated front band lit from upper left',
        forelock: {
          fromX: 480,
          toX: 650,
          baseY: 295,
          curve: .0009
        },
        rearOpeningSourceY: 264
      },
      tree: {
        anchor: [256, 427],
        seat: [565, 318],
        size: 300,
        angle: 0,
        shadow: [571, 324, 96, 14, .24],
        contactShadow: [565, 318, 86, 6, .34],
        forelock: {
          baseY: 316,
          curve: .0003
        },
        coverage: 'narrow upright festive hat between ears',
        foreground: ['forelock'],
        contact: 'knitted lower rim behind crown fur; open underside hidden'
      }
    },
    // Original-character pixels are restored only within these foreground paths.
    earPaths: [[['M', 324, 255], ['C', 355, 268, 392, 297, 427, 324], ['L', 384, 363], ['L', 307, 367]], [['M', 819, 301], ['C', 790, 313, 754, 331, 720, 346], ['L', 772, 385], ['L', 819, 381]]],
    forelock: {
      fromX: 436,
      toX: 690,
      centerX: 565,
      baseY: 297,
      curve: .0013,
      step: 3,
      feather: 1.1
    }
  };

  // Original authored section: host-start.js

  // Optional playable-host v1 adapter. A standalone document never waits for a host.
  const installHostStart = function installHostStart({
    win = window,
    doc = document,
    onStart,
    onActivity = () => {},
    phase = () => ''
  }) {
    let entry = new URL(win.location.href);
    // The same-origin public shell can install the fetched HTML as srcdoc. Its
    // base URL must exactly match the parent frame's registered session URL.
    if (entry.href === 'about:srcdoc' && win.parent !== win) {
      try {
        const base = new URL(doc.baseURI),
          frameURL = new URL(win.frameElement.getAttribute('src'), doc.referrer);
        if (base.href === frameURL.href && base.origin === new URL(doc.referrer).origin) entry = base;
      } catch {}
    }
    const params = entry.searchParams,
      session = params.get('psession');
    let active = false,
      requested = false,
      started = false,
      visualReady = false;
    try {
      active = win.parent !== win && /^https?:$/.test(entry.protocol) && new URL(doc.referrer).origin === entry.origin && params.getAll('phost').length === 1 && params.get('phost') === '1' && params.getAll('psession').length === 1 && /^[a-f0-9]{32}$/.test(session || '');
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
    }, entry.origin);
    function receive(event) {
      const data = event.data;
      if (event.source !== win.parent || event.origin !== entry.origin || !data || typeof data !== 'object' || data.channel !== 'playable-host' || data.version !== 1 || data.session !== session) return;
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
  };

  // Original authored section: standby-cache.js
  stopCachedFade = function stopCachedFade() {
    if (standbyFade) {
      standbyFade.animation.cancel();
      standbyFade.previous.remove();
      standbyFade = null;
    }
  };
  clearCachedStandby = function clearCachedStandby() {
    ++standbyTicket;
    stopCachedFade();
    standbyFrame?.remove();
    standbyFrame = null;
    stage.classList.remove('cached-standby');
  };
  preparePlayAssets = function preparePlayAssets() {
    if (!playAssetsPending) playAssetsPending = Promise.all([prepareRug(), loadImage(ASSET + 'orange-ai-transparent-q92.webp')]).catch(e => {
      playAssetsPending = null;
      throw e;
    });
    return playAssetsPending;
  };
  warmStandby = function warmStandby() {
    preparePlayAssets().catch(() => {});
  };
  // R33 Feed uses the same live compositor as play and export.
  let standbyFrame = null,
    standbyFade = null,
    standbyTicket = 0,
    playAssetsPending = null;

  // Original authored section: app.js
  validReaction = function validReaction(value) {
    return {
      expression: ['neutral', 'soft-smile', 'wink-left', 'wink-right', 'smile'].includes(value?.expression) ? value.expression : 'neutral',
      tilt: 0
    };
  };
  nextReaction = function nextReaction() {
    if (!reactionDeck.length) {
      reactionDeck = reactionOptions.map(x => ({
        ...x
      }));
      for (let i = reactionDeck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [reactionDeck[i], reactionDeck[j]] = [reactionDeck[j], reactionDeck[i]];
      }
      if (reactionDeck.at(-1).expression === lastExpression) reactionDeck.unshift(reactionDeck.pop());
    }
    const next = reactionDeck.pop();
    lastExpression = next.expression;
    return next;
  };
  validate = function validate(value) {
    const next = blank();
    if (value?.body === 'ghost') value = {
      ...value,
      body: null,
      outer: 'sheet'
    };
    if (value && typeof value === 'object') for (const c of Object.keys(next)) if (byId.get(value[c])?.category === c) next[c] = value[c];
    if (next.outer === 'sheet') next.body = null;
    if (next.outer === 'paper' && byId.get(next.body)?.blocksHat) next.body = null;
    if (next.outer || byId.get(next.body)?.blocksHat) next.hat = null;
    return next;
  };
  visibleThumbRects = function visibleThumbRects() {
    const row = pieces.getBoundingClientRect();
    return [...pieces.querySelectorAll('.thumb')].map(thumb => {
      const r = thumb.getBoundingClientRect(),
        selected = thumb.parentElement.getAttribute('aria-pressed') === 'true';
      const b = selected ? [0, 0, 58, 58] : thumbnailEdges.get(thumb.parentElement.dataset.item) || [0, 0, 58, 58];
      return {
        left: r.left + b[0] * r.width / 58,
        top: r.top + b[1] * r.height / 58,
        right: r.left + b[2] * r.width / 58,
        bottom: r.top + b[3] * r.height / 58
      };
    }).filter(r => r.right > row.left && r.left < row.right);
  };
  measureThumbnail = function measureThumbnail(button) {
    const item = button.dataset.item,
      thumb = button.querySelector('.thumb'),
      source = thumb.querySelector('img,canvas');
    if (!source) return;
    if (source instanceof HTMLImageElement && !source.complete) {
      source.addEventListener('load', () => measureThumbnail(button), {
        once: true
      });
      return;
    }
    if (source instanceof HTMLImageElement && !source.naturalWidth) return;
    const c = document.createElement('canvas');
    c.width = c.height = 174;
    const ctx = c.getContext('2d');
    ctx.scale(3, 3);
    if (source instanceof HTMLImageElement) ctx.drawImage(source, parseFloat(source.style.left) || 0, parseFloat(source.style.top) || 0, parseFloat(source.style.width), parseFloat(source.style.height));else ctx.drawImage(source, 0, 0, 58, 58);
    const p = ctx.getImageData(0, 0, 174, 174).data;
    let l = 174,
      t = 174,
      r = 0,
      b = 0;
    for (let y = 0; y < 174; y++) for (let x = 0; x < 174; x++) if (p[(y * 174 + x) * 4 + 3] >= 32) {
      l = Math.min(l, x);
      t = Math.min(t, y);
      r = Math.max(r, x + 1);
      b = Math.max(b, y + 1);
    }
    if (r > l && b > t) {
      thumbnailEdges.set(item, [l / 3, t / 3, r / 3, b / 3]);
      requestAnimationFrame(fitStage);
    }
  };
  fitStage = function fitStage() {
    const game = $('.game'),
      shelf = $('.wardrobe'),
      frame = game.getBoundingClientRect(),
      css = getComputedStyle(game),
      edge = parseFloat(css.getPropertyValue('--composition-gap')) || 24;
    const standby = game.dataset.view === 'standby',
      shelfCSS = getComputedStyle(shelf),
      inside = frame.width - parseFloat(shelfCSS.paddingLeft) - parseFloat(shelfCSS.paddingRight),
      tileGap = parseFloat(css.getPropertyValue('--tile-gap')) || 4,
      tile = (inside - 6 * tileGap) / 6.5;
    const rowHeight = tile + 4,
      selectionScale = parseFloat(css.getPropertyValue('--selection-scale')) || 1.045,
      envelope = (tile - 3) * selectionScale,
      inset = (rowHeight - envelope) / 2;
    game.style.setProperty('--tile-size', tile + 'px');
    game.style.setProperty('--piece-row-height', rowHeight + 'px');
    // Reserve the selected thumbnail envelope on every frame, including bare cat.
    // No selected state, image alpha, expression or scroll offset affects row anchors.
    const bottomGap = 44 + (parseFloat(css.paddingBottom) || 0);
    shelf.style.bottom = bottomGap - inset + 'px';
    const coatRect = $('#coats').getBoundingClientRect(),
      pieceRect = pieces.getBoundingClientRect();
    const coatTop = coatRect.top - frame.top,
      coatBottom = coatRect.bottom - frame.top,
      pieceTop = pieceRect.top - frame.top + inset;
    const rowGap = pieceTop - coatBottom,
      topLimit = standby ? edge : $('.topbar').getBoundingClientRect().bottom - frame.top + edge;
    const originalRugBottom = coatTop - rowGap;
    const scale = .94 * Math.min(Math.max(1, frame.width - 50) / W * (standby ? .84 : 1), Math.max(.04, (originalRugBottom - topLimit) / (rugBounds.bottom - 65)));
    const oldTop = originalRugBottom - rugBounds.bottom * scale,
      safeTop = standby ? edge : $('.topbar').getBoundingClientRect().bottom - frame.top + 12;
    const lift = Math.max(0, Math.min(16, oldTop + 15 * scale - safeTop)),
      rugBottom = originalRugBottom - lift;
    Object.assign(stage.style, {
      width: W * scale + 'px',
      height: H * scale + 'px',
      left: (frame.width - W * scale) / 2 + 'px',
      top: rugBottom - rugBounds.bottom * scale + 'px'
    });
    game.dataset.spacing = JSON.stringify({
      edge,
      rowGap,
      lift,
      rugBottom,
      coatTop,
      coatBottom,
      pieceTop,
      shelfBottom: frame.height - bottomGap,
      standby,
      completeSlots: 6,
      partialSlot: .5,
      tile,
      anchor: 'fixed-selection-envelope'
    });
  };
  prepareRug = async function prepareRug() {
    const image = await loadImage(ASSET + 'ivory-rug-r1.webp');
    const c = $('#ground'),
      ctx = c.getContext('2d');
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, 1374);
    ctx.lineTo(1145, 1374);
    ctx.lineTo(1145, 1190);
    ctx.bezierCurveTo(1120, 1130, 820, 1095, 570, 1101);
    ctx.bezierCurveTo(290, 1100, 70, 1140, 0, 1190);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(image, 12, 270, 1958, 400, 68, 1080, 1009, 206);
    ctx.restore();
    const pixels = ctx.getImageData(0, 0, W, H).data;
    let left = W,
      top = H,
      right = 0,
      bottom = 0;
    for (let y = 1000; y < H; y++) for (let x = 0; x < W; x++) if (pixels[(y * W + x) * 4 + 3] >= 32) {
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x + 1);
      bottom = Math.max(bottom, y + 1);
    }
    rugBounds = {
      left,
      top,
      right,
      bottom
    };
    c.dataset.visibleBounds = JSON.stringify(rugBounds);
    rugSource = document.createElement('canvas');
    rugSource.width = W;
    rugSource.height = H;
    rugSource.getContext('2d').drawImage(c, 0, 0);
  };
  paintRug = function paintRug(body) {
    const key = body || 'bare';
    if (!rugSource) return;
    const occlusion = rugOcclusion.get(key);
    if (!rugFrames.has(key) && occlusion) {
      const c = newCanvas(),
        g = c.getContext('2d');
      g.drawImage(rugSource, 0, 0);
      g.globalCompositeOperation = 'destination-out';
      g.drawImage(occlusion, 0, 0);
      rugFrames.set(key, c);
    }
    const g = $('#ground').getContext('2d');
    g.clearRect(0, 0, W, H);
    g.drawImage(rugFrames.get(key) || rugSource, 0, 0);
  };
  notify = function notify(message) {
    $('#toast').textContent = message;
  };
  persist = function persist() {
    try {
      localStorage.setItem(KEY, JSON.stringify({
        ...outfit,
        reaction,
        coat
      }));
    } catch {}
  };
  baseSource = function baseSource(state) {
    return ASSET + (byId.get(state.body)?.sprite || 'coco-approved.webp');
  };
  commit = function commit(next, message, nextCoat = coat, audioFeedback = 'auto') {
    next = validate(next);
    if (viewMode !== 'play' || exporting) return;
    if (JSON.stringify(next) === JSON.stringify(outfit) && nextCoat === coat) return;
    history.push({
      outfit: {
        ...outfit
      },
      reaction: {
        ...reaction
      },
      coat
    });
    if (history.length > 40) history.shift();
    if (audioFeedback === 'auto') {
      if (JSON.stringify(next) !== JSON.stringify(outfit)) KittenSound.dress();else if (nextCoat !== coat) KittenSound.coat(nextCoat);
    }
    outfit = next;
    coat = nextCoat;
    renderCoats();
    reaction = Object.values(outfit).some(Boolean) ? nextReaction() : {
      expression: 'neutral',
      tilt: 0
    };
    persist();
    renderPending = renderOutfit(true);
    renderPieces();
    if (message) notify(message);
    return renderPending;
  };
  equip = function equip(id) {
    const item = byId.get(id);
    if (!item || exporting) return;
    const remove = outfit[item.category] === id;
    const next = {
      ...outfit,
      [item.category]: remove ? null : id
    };
    if (!remove && item.blocksHat) {
      next.hat = null;
      next.outer = null;
    }
    if (!remove && item.category === 'body' && next.outer === 'sheet') next.outer = null;
    if (!remove && item.category === 'hat') next.outer = null;
    if (!remove && item.category === 'hat' && byId.get(next.body)?.blocksHat) next.body = null;
    commit(next, remove ? "アイテムを外しました" : item.name + "を着けました！");
  };
  freezeFade = function freezeFade() {
    if (!activeFade) return;
    const entry = activeFade;
    activeFade = null;
    stage.dataset.interruptions = String(Number(stage.dataset.interruptions || 0) + 1);
    const opacity = getComputedStyle(entry.cover).opacity;
    entry.animation.cancel();
    entry.cover.style.opacity = opacity;
    entry.resolve(false);
  };
  snapshotFrame = function snapshotFrame() {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.drawImage($('#coco'), 0, 0, W, H);
    const layers = [...$('#outfit').children].sort((a, b) => (parseInt(getComputedStyle(a).zIndex) || 0) - (parseInt(getComputedStyle(b).zIndex) || 0));
    for (const layer of layers) ctx.drawImage(layer, 0, 0, W, H);
    if (transitionCover) {
      ctx.globalAlpha = Number(getComputedStyle(transitionCover).opacity);
      ctx.drawImage(transitionCover, 0, 0, W, H);
    }
    return canvas;
  };
  fadeToFrame = function fadeToFrame(apply, ticket) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || !stage.dataset.ready) {
      transitionCover?.remove();
      transitionCover = null;
      apply();
      return Promise.resolve(true);
    }
    // Keep a complete opaque previous frame over the fully prepared next one.
    // Only its opacity changes: no moving, scaling, rotating, blur or white flash.
    const cover = snapshotFrame();
    cover.className = 'transition-cover';
    cover.setAttribute('aria-hidden', 'true');
    transitionCover?.remove();
    transitionCover = cover;
    apply();
    character.append(cover);
    stage.dataset.motion = 'fading';
    stage.dataset.phase = 'blending';
    stage.dataset.transitions = String(Number(stage.dataset.transitions || 0) + 1);
    const animation = cover.animate([{
      opacity: 1
    }, {
      opacity: 0
    }], {
      duration: 180,
      easing: 'ease-out',
      fill: 'forwards'
    });
    return new Promise(resolve => {
      const entry = {
        cover,
        animation,
        resolve
      };
      activeFade = entry;
      animation.finished.then(() => {
        if (activeFade !== entry || ticket !== hatRenderTicket) return;
        activeFade = null;
        cover.remove();
        transitionCover = null;
        stage.dataset.motion = 'idle';
        stage.dataset.phase = 'settled';
        resolve(true);
      }).catch(() => {});
    });
  };
  renderOutfit = async function renderOutfit(animate = false, preview = null) {
    const current = validate(preview?.outfit || outfit),
      currentReaction = validReaction(preview?.reaction || reaction),
      currentCoat = preview?.coat || coat,
      ticket = ++hatRenderTicket;
    freezeFade();
    $('#undo').disabled = history.length === 0;
    $('#reset').disabled = !Object.values(outfit).some(Boolean);
    stage.classList.add('is-loading');
    stage.setAttribute('aria-busy', 'true');
    try {
      const frame = await composeCat(current, currentReaction, currentCoat, () => ticket === hatRenderTicket);
      if (ticket !== hatRenderTicket) return false;
      const apply = () => {
        if (ticket !== hatRenderTicket) return;
        if (viewMode === 'play' && stage.classList.contains('cached-standby')) clearCachedStandby();
        const shown = document.createElement('canvas');
        shown.width = W;
        shown.height = H;
        shown.getContext('2d').drawImage(frame, 0, 0);
        shown.id = 'coco';
        shown.className = 'coco';
        shown.dataset.body = current.body || 'original';
        $('#coco').replaceWith(shown);
        $('#outfit').replaceChildren();
        paintRug(current.body);
        displayedOutfit = {
          ...current
        };
        stage.setAttribute('aria-label', (petName || "あなたの猫") + ' · ' + COAT_BY_ID.get(currentCoat).name + ' · ' + Object.values(current).filter(Boolean).map(id => byId.get(id).name).join(', '));
        stage.dataset.coat = currentCoat;
        stage.dataset.outfit = JSON.stringify(current);
        stage.dataset.expression = currentReaction.expression;
        stage.dataset.tilt = '0';
        stage.dataset.ready = 'true';
        $('#loadError').hidden = true;
      };
      if (animate) await fadeToFrame(apply, ticket);else {
        transitionCover?.remove();
        transitionCover = null;
        apply();
        stage.dataset.motion = 'idle';
        stage.dataset.phase = 'settled';
      }
      return true;
    } catch (e) {
      console.error(e);
      if (ticket === hatRenderTicket) $('#loadError').hidden = false;
      return false;
    } finally {
      if (ticket === hatRenderTicket) {
        stage.classList.remove('is-loading');
        stage.setAttribute('aria-busy', 'false');
        stage.dataset.motion = 'idle';
        stage.dataset.phase = 'settled';
      }
    }
  };
  eyeContour = function eyeContour(reference, side) {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    ctx.drawImage(reference, 0, 0, W, H);
    const d = ctx.getImageData(0, 0, W, H).data;
    const [l, t, r, b] = side === 'left' ? [400, 367, 532, 468] : [594, 384, 728, 482],
      points = [];
    const white = new Set();
    for (let y = t; y < b; y++) for (let x = l; x < r; x++) {
      const n = (y * W + x) * 4;
      if (d[n] > 150 && d[n + 1] > d[n] * .82 && d[n + 2] > d[n] * .65) white.add(y * W + x);
    }
    const seed = side === 'left' ? [440, 410] : [681, 432],
      queue = [seed[1] * W + seed[0]],
      seen = new Set();
    while (queue.length) {
      const at = queue.pop();
      if (seen.has(at) || !white.has(at)) continue;
      seen.add(at);
      const x = at % W,
        y = Math.floor(at / W);
      points.push([x, y]);
      for (const n of [at - 1, at + 1, at - W, at + W]) if (white.has(n) && !seen.has(n)) queue.push(n);
    }
    // Inner iris corners belong to the same eye silhouette, though they are dark.
    points.push(...(side === 'left' ? [[528, 457], [527, 462]] : [[598, 462], [602, 473]]));
    points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const half = pts => {
      const h = [];
      for (const p of pts) {
        while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop();
        h.push(p);
      }
      return h;
    };
    const a = half(points),
      bhalf = half([...points].reverse());
    a.pop();
    bhalf.pop();
    const hull = [...a, ...bhalf],
      path = new Path2D();
    hull.forEach(([x, y], i) => i ? path.lineTo(x, y) : path.moveTo(x, y));
    path.closePath();
    return path;
  };
  prepareEyeContours = function prepareEyeContours(reference) {
    if (eyeContours.size) return;
    for (const side of ['left', 'right']) eyeContours.set(side, eyeContour(reference, side));
  };
  paintFace = function paintFace(ctx, pose, image, body, leftImage) {
    if (pose.expression === 'neutral') return;
    if (!faceLayers.has(pose.expression)) {
      const layer = document.createElement('canvas');
      layer.width = W;
      layer.height = H;
      const lc = layer.getContext('2d');
      const eyes = [];
      if (pose.expression === 'wink-left' || pose.expression === 'smile') eyes.push(['left', leftImage]);
      if (pose.expression === 'wink-right' || pose.expression === 'smile') eyes.push(['right', image]);
      for (const [side, source] of eyes) {
        const patch = document.createElement('canvas');
        patch.width = W;
        patch.height = H;
        const pc = patch.getContext('2d');
        // Original open-eye silhouette + 8 source px, then 2px feather.
        // Both eyes share this rule; neither can reach surrounding hood seams.
        pc.filter = 'blur(2px)';
        pc.fill(eyeContours.get(side));
        pc.lineWidth = 16;
        pc.lineJoin = 'round';
        pc.stroke(eyeContours.get(side));
        pc.filter = 'none';
        pc.globalCompositeOperation = 'source-in';
        pc.drawImage(source, 0, 0, W, H);
        lc.drawImage(patch, 0, 0);
      }
      const mouth = document.createElement('canvas');
      mouth.width = W;
      mouth.height = H;
      const mc = mouth.getContext('2d');
      mc.save();
      mc.translate(564, 527);
      mc.scale(99, 30);
      const g = mc.createRadialGradient(0, 0, 0, 0, 0, 1);
      g.addColorStop(0, 'white');
      g.addColorStop(.84, 'white');
      g.addColorStop(1, 'transparent');
      mc.fillStyle = g;
      mc.beginPath();
      mc.arc(0, 0, 1, 0, Math.PI * 2);
      mc.fill();
      mc.restore();
      mc.globalCompositeOperation = 'source-in';
      mc.drawImage(image, 0, 0, W, H);
      lc.drawImage(mouth, 0, 0);
      faceLayers.set(pose.expression, layer);
    }
    ctx.save();
    if (body?.id === 'ghost') {
      ctx.beginPath();
      ctx.moveTo(565, 328);
      ctx.bezierCurveTo(459, 329, 371, 407, 340, 506);
      ctx.bezierCurveTo(329, 582, 399, 649, 523, 667);
      ctx.bezierCurveTo(655, 685, 758, 632, 780, 548);
      ctx.bezierCurveTo(799, 464, 728, 353, 620, 334);
      ctx.closePath();
      ctx.clip();
    }
    ctx.drawImage(faceLayers.get(pose.expression), 0, 0);
    ctx.restore();
  };
  paintGarment = function paintGarment(ctx, body, base, garment, chinReference) {
    if (!fittedGarments.has(body.id)) {
      const layer = document.createElement('canvas');
      layer.width = W;
      layer.height = H;
      const lc = layer.getContext('2d');
      lc.drawImage(garment, 0, 0, W, H);
      const pixels = lc.getImageData(0, 0, W, H),
        d = pixels.data;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        let a = 0;
        const [left, top, right, bottom] = body.patchBounds;
        // Feather the outer repair envelope, not individual garment pixels.
        // The cloth/fur junction and its contact shade stay intact in the source.
        a = Math.max(0, Math.min(1, (x - left) / 18, (right - x) / 18, (y - top) / 18, (bottom - y) / 18));
        d[i + 3] = Math.round(d[i + 3] * a);
      }
      lc.putImageData(pixels, 0, 0);
      fittedGarments.set(body.id, layer);
    }
    ctx.save();
    ctx.drawImage(fittedGarments.get(body.id), 0, 0);
    ctx.restore();
  };
  paintAccessory = function paintAccessory(ctx, item, image, shadow = true) {
    ctx.save();
    if (item.category === 'glasses') {
      ctx.translate(565, 440);
      ctx.rotate(3.5 * Math.PI / 180);
      ctx.translate(-565, -440);
    }
    if (shadow) {
      ctx.shadowColor = 'rgba(42,28,19,.20)';
      ctx.shadowBlur = item.category === 'glasses' ? 5 : 7;
      ctx.shadowOffsetY = item.category === 'glasses' ? 4 : 5;
    }
    if (item.crop) ctx.drawImage(image, ...item.crop, ...item.placement);else ctx.drawImage(image, ...item.placement);
    ctx.restore();
  };
  restoreFaceOpening = function restoreFaceOpening(ctx, base) {
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(565, 494, 260, 190, 0, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(base, 0, 0, W, H);
    ctx.restore();
  };
  paintFittedHead = function paintFittedHead(ctx, image, base) {
    // V11: transparent hood only. No source-cat pixels, face replacement,
    // elliptical face restoration, or neck/body patch.
    ctx.save();
    ctx.shadowColor = 'rgba(55,33,22,.13)';
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 3;
    // Fit the soft ring and ears as two rigid accessory components.
    ctx.drawImage(image, 0, 0, 1145, 430, 80, 0, 984.7, 320);
    ctx.drawImage(image, 0, 350, 1145, 1024, 80, 240, 984.7, 727.04);
    ctx.restore();
  };
  hatTransform = function hatTransform(hat) {
    const scale = hat.size / 512;
    return {
      scale,
      x: hat.seat[0] - hat.anchor[0] * scale,
      y: hat.seat[1] - hat.anchor[1] * scale
    };
  };
  earPath = function earPath(ctx) {
    for (const path of COCO_FIT.earPaths) {
      for (const [op, ...p] of path) {
        if (op === 'M') ctx.moveTo(...p);else if (op === 'C') ctx.bezierCurveTo(...p);else ctx.lineTo(...p);
      }
      ctx.closePath();
    }
  };
  forelockPath = function forelockPath(ctx, hat) {
    const f = {
      ...COCO_FIT.forelock,
      ...hat.forelock
    };
    for (let x = f.fromX; x <= f.toX; x += f.step) {
      const y = f.baseY + f.curve * (x - f.centerX) ** 2 + Math.sin(x * 1.7) * 1.4 + Math.sin(x * .63) * 1.2;
      if (x === f.fromX) ctx.moveTo(x, y);else ctx.lineTo(x, y);
    }
    ctx.lineTo(f.toX, 360);
    ctx.lineTo(f.fromX, 360);
    ctx.closePath();
  };
  paintContactShade = function paintContactShade(ctx, values) {
    const [cx, cy, rx, ry, opacity] = values;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(rx, ry);
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    gradient.addColorStop(0, 'rgba(54,32,18,' + opacity + ')');
    gradient.addColorStop(.45, 'rgba(54,32,18,' + opacity * .58 + ')');
    gradient.addColorStop(1, 'rgba(54,32,18,0)');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  fittedFoilLayer = function fittedFoilLayer(item, image) {
    if (fittedFoilLayers.has(image)) return fittedFoilLayers.get(image);
    const c = newCanvas(),
      g = c.getContext('2d');
    paintAccessory(g, item, image, false);
    const pixels = g.getImageData(0, 0, W, H),
      d = pixels.data;
    for (let i = 3; i < d.length; i += 4) d[i] = Math.round(255 * smooth(100, 225, d[i]));
    g.putImageData(pixels, 0, 0);
    // Preserve the exact pointed-rim shape identified in the user's screenshot.
    const fitted = newCanvas(),
      f = fitted.getContext('2d'),
      seam = 290;
    f.drawImage(c, 0, 0, W, seam, 0, 0, W, seam);
    for (let x = 250; x < 890; x++) {
      let bottom = 0;
      for (let y = 460; y >= seam; y--) if (d[(y * W + x) * 4 + 3] > 180) {
        bottom = y + 1;
        break;
      }
      if (!bottom) continue;
      const q = (x - 570) / 280,
        target = 355 + 82 * q * q + 3 * q;
      const end = bottom + Math.max(-45, Math.min(20, target - bottom));
      f.drawImage(c, x, seam, 1, bottom - seam, x, seam, 1, end - seam);
    }
    // Only rigid registration changes after the approved silhouette: clockwise
    // solved from both lower corners to the dense left/right cheek contours.
    const seated = newCanvas(),
      seat = seated.getContext('2d');
    seat.translate(546.0991, 366.8001);
    seat.rotate(2.73205 * Math.PI / 180);
    seat.scale(1.0473736, 1.0473736);
    seat.translate(-565, -360);
    seat.drawImage(fitted, 0, 0);
    fittedFoilLayers.set(image, seated);
    return seated;
  };
  paintHat = function paintHat(ctx, hat, base, image) {
    if (hat.coversEars) {
      // The approved cat remains immutable. Clear only its two outer ear tips
      // beneath this full-width hat; every new render starts from the original.
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath();
      ctx.moveTo(290, 215);
      ctx.lineTo(450, 215);
      ctx.lineTo(450, 300);
      ctx.quadraticCurveTo(385, 306, 288, 370);
      ctx.closePath();
      ctx.moveTo(700, 215);
      ctx.lineTo(855, 215);
      ctx.lineTo(855, 405);
      ctx.quadraticCurveTo(805, 355, 700, 315);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      ctx.save();
      ctx.shadowColor = 'rgba(25,23,22,.26)';
      ctx.shadowBlur = 5;
      ctx.shadowOffsetY = 3;
      ctx.drawImage(fittedFoilLayer(hat, image), 0, 0);
      ctx.restore();
      return;
    }
    if (hat.fittedHead) {
      paintFittedHead(ctx, image, base);
      return;
    }
    if (hat.placement) {
      ctx.save();
      if (hat.clipBounds) {
        const [l, t, r, b] = hat.clipBounds;
        ctx.beginPath();
        ctx.rect(l, t, r - l, b - t);
        ctx.clip();
      }
      paintAccessory(ctx, hat, image);
      ctx.restore();
      if (hat.faceOpening) restoreFaceOpening(ctx, base);
      if (hat.restoreEars) {
        ctx.save();
        ctx.beginPath();
        earPath(ctx);
        ctx.clip();
        ctx.drawImage(base, 0, 0, W, H);
        ctx.restore();
      }
      if (hat.id === 'antlers' || hat.id === 'bunny') {
        ctx.save();
        ctx.beginPath();
        forelockPath(ctx, {
          forelock: {
            fromX: 420,
            toX: 720,
            baseY: 282,
            curve: .0014
          }
        });
        ctx.clip();
        ctx.drawImage(base, 0, 0, W, H);
        paintContactShade(ctx, [475, 294, 37, 5, .18]);
        paintContactShade(ctx, [656, 295, 37, 5, .18]);
        ctx.restore();
      } else if (hat.crown) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(420, 316, 300, 45);
        ctx.clip();
        ctx.drawImage(base, 0, 0, W, H);
        paintContactShade(ctx, [565, 320, 110, 6, .22]);
        ctx.restore();
      }
      return;
    }
    const [left, right] = COCO_FIT.hatCorridor;
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, 0, right - left, 405);
    ctx.clip();
    const {
      x,
      y
    } = hatTransform(hat);
    // A transparent head-only layer lets us shade the hat underside without tinting the cat.
    const hatLayer = document.createElement('canvas');
    hatLayer.width = W;
    hatLayer.height = 405;
    const hc = hatLayer.getContext('2d');
    hc.save();
    hc.translate(...hat.seat);
    hc.rotate(hat.angle * Math.PI / 180);
    hc.drawImage(image, x - hat.seat[0], y - hat.seat[1], hat.size, hat.size);
    hc.restore();
    hc.globalCompositeOperation = 'source-atop';
    const shade = hc.createLinearGradient(0, hat.seat[1] - 55, 0, hat.seat[1] + 12);
    shade.addColorStop(0, 'rgba(65,39,22,0)');
    shade.addColorStop(.7, 'rgba(65,39,22,.07)');
    shade.addColorStop(1, 'rgba(65,39,22,.18)');
    hc.fillStyle = shade;
    hc.fillRect(left, hat.seat[1] - 55, right - left, 80);
    ctx.drawImage(hatLayer, 0, 0);
    const foreground = document.createElement('canvas');
    foreground.width = W;
    foreground.height = 405;
    const front = foreground.getContext('2d');
    front.filter = 'blur(' + COCO_FIT.forelock.feather + 'px)';
    front.beginPath();
    if (hat.foreground.includes('ears')) earPath(front);
    forelockPath(front, hat);
    front.fill();
    front.filter = 'none';
    front.globalCompositeOperation = 'source-in';
    front.drawImage(base, 0, 0, W, H);
    front.globalCompositeOperation = 'source-atop';
    // Broad directional cast shade + narrow contact occlusion, both resting on crown fur.
    paintContactShade(front, hat.shadow);
    paintContactShade(front, hat.contactShadow);
    ctx.drawImage(foreground, 0, 0);
    ctx.restore();
  };
  prepareAccessoryHit = function prepareAccessoryHit(item, image) {
    if (accessoryHits.has(item.id)) return;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    if (item.placement) {
      ctx.save();
      if (item.clipBounds) {
        const [l, t, r, b] = item.clipBounds;
        ctx.beginPath();
        ctx.rect(l, t, r - l, b - t);
        ctx.clip();
      }
      if (item.coversEars) ctx.drawImage(fittedFoilLayer(item, image), 0, 0);else paintAccessory(ctx, item, image, false);
      ctx.restore();
      if (item.category === 'hat') {
        ctx.globalCompositeOperation = 'destination-out';
        ctx.beginPath();
        if (item.id === 'bunny' || item.id === 'antlers') forelockPath(ctx, {
          forelock: {
            fromX: 420,
            toX: 720,
            baseY: 282,
            curve: .0014
          }
        });else if (item.crown) ctx.rect(420, 316, 300, 45);
        ctx.fill();
      }
    } else {
      const [left, right] = COCO_FIT.hatCorridor,
        {
          x,
          y
        } = hatTransform(item);
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, 0, right - left, 405);
      ctx.clip();
      ctx.translate(...item.seat);
      ctx.rotate(item.angle * Math.PI / 180);
      ctx.drawImage(image, x - item.seat[0], y - item.seat[1], item.size, item.size);
      ctx.restore();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath();
      forelockPath(ctx, item);
      if (item.foreground.includes('ears')) earPath(ctx);
      ctx.fill();
    }
    const rgba = ctx.getImageData(0, 0, W, H).data,
      alpha = new Uint8Array(W * H);
    for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3];
    accessoryHits.set(item.id, alpha);
  };
  hitBody = function hitBody(id, x, y) {
    if (!garmentContours[id]) return false;
    if (!bodyHitPaths.has(id)) bodyHitPaths.set(id, new Path2D(garmentContours[id]));
    return hitContext.isPointInPath(bodyHitPaths.get(id), x, y) && !bodyOpenings[id]?.some(path => hitContext.isPointInPath(path, x, y));
  };
  hitWornPiece = function hitWornPiece(x, y, state = displayedOutfit) {
    if (x < 0 || y < 0 || x >= W || y >= H) return null;
    for (const slot of ['glasses', 'hat', 'outer']) {
      const id = state[slot],
        a = accessoryHits.get(id);
      if (id && a && a[Math.floor(y) * W + Math.floor(x)] > 96) return {
        slot,
        id
      };
    }
    if (state.body && hitBody(state.body, x, y)) return {
      slot: 'body',
      id: state.body
    };
    return null;
  };
  stagePoint = function stagePoint(event) {
    const r = stage.getBoundingClientRect();
    return [(event.clientX - r.left) * W / r.width, (event.clientY - r.top) * H / r.height];
  };
  canRemoveWorn = function canRemoveWorn() {
    return viewMode === 'play' && !exporting && !drag && stage.getAttribute('aria-busy') === 'false' && stage.dataset.phase === 'settled';
  };
  paintChristmasThumbnail = function paintChristmasThumbnail(canvas, image) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.scale(3, 3);
    const scale = 46 / 960;
    ctx.translate((58 - 780 * scale) / 2 - 175 * scale, (58 - 960 * scale) / 2 - 10 * scale);
    ctx.scale(scale, scale);
    const cloth = new Path2D('M584 17 C605 12 618 35 627 49 L661 55 Q686 62 666 89 L646 111 L650 142 C672 173 687 216 705 248 C748 277 776 328 802 402 C839 462 877 514 871 579 Q880 645 796 690 L837 784 Q877 795 889 827 Q899 851 876 868 Q908 906 932 935 Q934 964 899 970 C764 970 656 844 552 725 C443 856 328 983 213 957 Q178 951 185 931 L226 863 Q207 847 229 823 L260 801 L281 776 Q248 768 252 742 Q258 712 296 703 L311 678 C247 656 223 607 238 558 C253 501 281 450 299 401 C328 360 364 329 407 285 L454 234 Q433 221 447 193 Q461 164 489 176 L519 143 L530 113 L519 80 Q508 59 532 55 L566 51 Z M554 326 C450 316 349 382 304 477 C270 541 269 595 315 626 C413 696 691 711 798 637 Q841 607 825 543 C793 427 675 314 554 326 Z');
    ctx.clip(cloth, 'evenodd');
    ctx.drawImage(image, 0, 0, W, H);
    ctx.restore();
    canvas.dataset.ready = 'true';
    if (canvas.closest('.piece')) measureThumbnail(canvas.closest('.piece'));
  };
  christmasThumbnail = function christmasThumbnail() {
    const canvas = document.createElement('canvas');
    canvas.width = 174;
    canvas.height = 174;
    canvas.className = 'garment-thumbnail';
    canvas.setAttribute('aria-hidden', 'true');
    if (christmasThumbImage) paintChristmasThumbnail(canvas, christmasThumbImage);else {
      christmasThumbs.add(canvas);
      loadImage(ASSET + 'christmas-hood-v13.webp').then(image => {
        christmasThumbImage = image;
        for (const c of christmasThumbs) paintChristmasThumbnail(c, image);
        christmasThumbs.clear();
      }).catch(() => {});
    }
    return canvas;
  };
  card = function card(item) {
    const button = document.createElement('button');
    button.className = 'piece' + (!item ? ' none' : '');
    button.type = 'button';
    button.dataset.item = item?.id || 'none';
    button.setAttribute('aria-label', item.name);
    button.setAttribute('aria-pressed', String(outfit[item.category] === item.id));
    const thumb = document.createElement('span');
    thumb.className = 'thumb';
    const img = document.createElement('img');
    img.src = assetPath(thumbnailSources[item.id]);
    img.alt = '';
    img.draggable = false;
    Object.assign(img.style, {
      width: '58px',
      height: '58px',
      left: '0px',
      top: '0px'
    });
    thumb.append(img);
    const label = document.createElement('span');
    label.className = 'piece-label';
    label.textContent = item ? item.name : "なし";
    button.append(thumb, label);
    button.addEventListener('click', () => {
      if (suppressClick) {
        suppressClick = false;
        return;
      }
      equip(item.id);
    });
    if (item) button.addEventListener('pointerdown', e => beginDrag(e, item));
    return button;
  };
  renderPieces = function renderPieces() {
    const oldScroll = pieces.scrollLeft;
    const order = {
      bee: -3,
      sheet: -2,
      christmas: -1
    };
    const selection = [...items].sort((a, b) => (order[a.id] ?? 0) - (order[b.id] ?? 0));
    const paper = selection.splice(selection.findIndex(item => item.id === 'paper'), 1)[0];
    selection.splice(selection.findIndex(item => item.id === 'bunny'), 0, paper);
    const foil = selection.splice(selection.findIndex(item => item.id === 'foil'), 1)[0];
    selection.splice(selection.findIndex(item => item.id === 'witch') + 1, 0, foil);
    pieces.replaceChildren(...selection.map(card));
    pieces.scrollLeft = oldScroll;
    for (const button of pieces.children) measureThumbnail(button);
    requestAnimationFrame(fitStage);
  };
  nextLook = function nextLook() {
    if (!lookDeck.length) {
      lookDeck = [...looks];
      for (let i = lookDeck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [lookDeck[i], lookDeck[j]] = [lookDeck[j], lookDeck[i]];
      }
      if (lookDeck.at(-1)?.id === lastLook) lookDeck.unshift(lookDeck.pop());
    }
    const look = lookDeck.pop();
    lastLook = look.id;
    return look;
  };
  surprise = async function surprise() {
    if (exporting || viewMode !== 'play') return;
    KittenSound.stop();
    const request = ++celebrationRequest,
      look = nextLook();
    const pending = commit(validate({
        body: look.body,
        hat: look.hat,
        glasses: look.glasses || null,
        outer: look.outer || null
      }), null, coat, 'silent'),
      ticket = hatRenderTicket;
    const rendered = await pending;
    if (rendered !== false && request === celebrationRequest && ticket === hatRenderTicket && viewMode === 'play') {
      celebrate(look);
      KittenSound.success();
    }
  };
  celebrate = function celebrate(look) {
    const layer = $('#celebration');
    clearTimeout(celebrationTimer);
    layer.replaceChildren();
    layer.dataset.effect = look?.effect === 'confetti' ? 'confetti' : 'starlight';
    for (let i = 0; i < 22; i++) {
      const particle = document.createElement('span'),
        angle = i * 2.399;
      particle.className = 'particle';
      particle.style.setProperty('--x', Math.cos(angle) * (65 + i * 3) + 'px');
      particle.style.setProperty('--y', Math.sin(angle) * (35 + i * 2) + 'px');
      particle.style.setProperty('--delay', i * .028 + 's');
      particle.style.setProperty('--turn', i * 37 + 'deg');
      particle.style.setProperty('--tone', ['#d8ad65', '#b3b1cc', '#e7c5ad', '#c8cdb4'][i % 4]);
      layer.append(particle);
    }
    celebrationTimer = setTimeout(() => layer.replaceChildren(), 2600);
  };
  dragPreviewSource = function dragPreviewSource(item) {
    if (item.id === 'christmas') {
      const thumbnail = pieces.querySelector('[data-item="' + item.id + '"] .garment-thumbnail');
      return thumbnail ? thumbnail.toDataURL() : document.createElement('canvas').toDataURL();
    }
    return thumbnailSources[item.id] || accessorySource(item);
  };
  beginDrag = function beginDrag(e, item) {
    if (e.button !== 0 || exporting) return;
    drag = {
      id: item.id,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
      pointerId: e.pointerId,
      pointerType: e.pointerType
    };
  };
  finishDrag = function finishDrag(cancel = false) {
    if (!drag) return;
    const current = drag;
    drag = null;
    current.ghost?.remove();
    stage.classList.remove('drag-over');
    if (current.active) {
      suppressClick = true;
      setTimeout(() => suppressClick = false, 150);
      if (current.inside && !cancel) equip(current.id);
    }
  };
  loadImage = function loadImage(src) {
    src = assetPath(src);
    if (cache.has(src)) return cache.get(src);
    const promise = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        if (img.decode) img.decode().then(() => resolve(img), () => resolve(img));else resolve(img);
      };
      img.onerror = () => {
        cache.delete(src);
        reject(new Error('Missing image ' + src));
      };
      img.src = src;
    });
    cache.set(src, promise);
    return promise;
  };
  preload = async function preload() {
    try {
      await Promise.all([loadImage(ASSET + 'coco-approved.webp'), loadImage(baseSource(outfit)), ...items.filter(i => i.category === 'hat' || i.category === 'glasses' || i.category === 'outer').map(i => loadImage(accessorySource(i)))]);
      $('#loadError').hidden = true;
    } catch {
      $('#loadError').hidden = false;
    }
  };
  paintProfileHeader = function paintProfileHeader() {/* Host identity is independent of the editable pet name. */};
  applyProfile = async function applyProfile(value = {}) {
    const request = ++profileRequest;
    profile = {
      displayName: typeof value.displayName === 'string' && value.displayName.trim() ? value.displayName.trim() : "名前",
      avatar: null
    };
    paintProfileHeader();
    if (!value.avatarUrl) return;
    try {
      const u = new URL(value.avatarUrl, location.href);
      if (!['http:', 'https:', 'data:'].includes(u.protocol)) return;
      const im = new Image();
      im.crossOrigin = 'anonymous';
      im.src = u.href;
      await im.decode();
      const test = document.createElement('canvas');
      test.width = test.height = 1;
      test.getContext('2d').drawImage(im, 0, 0, 1, 1);
      test.toDataURL();
      if (request !== profileRequest) return;
      profile.avatar = im;
      paintProfileHeader();
    } catch {/* Match the platform fallback; never substitute an invented identity. */}
  };
  setProfile = function setProfile(value) {
    profilePending = applyProfile(value);
    return profilePending;
  };
  prepareExportFont = function prepareExportFont() {
    if (!exportFontPending) exportFontPending = (async () => {
      const face = new FontFace('Kitten Preview E', 'url(./assets/fonts/candidate-E.woff2)', {
        weight: '400'
      });
      await face.load();
      document.fonts.add(face);
    })().catch(e => {
      exportFontPending = null;
      throw e;
    });
    return exportFontPending;
  };
  drawExportProfile = function drawExportProfile(ctx, {
    name = petName,
    family = 'Arial',
    weight = 650,
    size = 46,
    syntheticBold = 0,
    top = 80,
    ink = '#343a38'
  } = {}) {
    const text = name.trim().slice(0, 24);
    if (!text) return {
      source: 'pet-name',
      empty: true
    };
    ctx.save();
    ctx.fillStyle = ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    let metrics, stroke;
    do {
      stroke = syntheticBold * size / 94;
      ctx.font = weight + ' ' + size + 'px ' + family;
      metrics = ctx.measureText(text);
      if (metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight + stroke <= W - 160 && metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent + stroke <= 100) break;
      size--;
    } while (size > 18);
    const left = (metrics.actualBoundingBoxLeft || 0) + stroke / 2,
      right = (metrics.actualBoundingBoxRight || metrics.width) + stroke / 2,
      ascent = (metrics.actualBoundingBoxAscent || size * .8) + stroke / 2,
      descent = (metrics.actualBoundingBoxDescent || size * .2) + stroke / 2;
    const x = (W - left - right) / 2 + left,
      y = top + ascent;
    if (stroke) {
      ctx.strokeStyle = ctx.fillStyle;
      ctx.lineWidth = stroke;
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      ctx.strokeText(text, x, y);
    }
    ctx.fillText(text, x, y);
    ctx.restore();
    return {
      source: 'pet-name',
      text,
      fontSize: size,
      family,
      fontWeight: weight,
      syntheticBold: !!stroke,
      strokeWidth: stroke,
      inkLeft: x - left,
      inkRight: x + right,
      inkTop: top,
      inkBottom: y + descent,
      center: W / 2
    };
  };
  exportSceneBounds = function exportSceneBounds(scene) {
    const d = scene.getContext('2d').getImageData(0, 0, W, H).data;
    let left = rugBounds.left,
      right = rugBounds.right,
      top = H;
    // Ignore near-white background texture; keep all substantive artwork and the rug.
    // This only positions the full scene. It never erases or crops source pixels.
    for (let y = 0; y < rugBounds.bottom; y++) {
      let count = 0,
        rowLeft = W,
        rowRight = 0;
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        if (d[i + 3] > 32 && Math.min(d[i], d[i + 1], d[i + 2]) < 232) {
          count++;
          rowLeft = Math.min(rowLeft, x);
          rowRight = x + 1;
        }
      }
      if (count >= 8) {
        top = Math.min(top, y);
        left = Math.min(left, rowLeft);
        right = Math.max(right, rowRight);
      }
    }
    return {
      left,
      right,
      top: Math.min(top, rugBounds.top),
      bottom: rugBounds.bottom
    };
  };
  makeLookCard = async function makeLookCard({
    state = outfit,
    pose = reaction,
    color = coat,
    name = petName,
    family = 'Arial',
    weight = 650,
    size = 46,
    syntheticBold = 0,
    palette = document.documentElement.dataset.palette
  } = {}) {
    const layer = await composeCat(state, pose, color),
      scene = document.createElement('canvas');
    scene.width = W;
    scene.height = H;
    const sg = scene.getContext('2d');
    paintRug(state.body);
    sg.drawImage($('#ground'), 0, 0);
    sg.globalCompositeOperation = 'source-over';
    sg.drawImage(layer, 0, 0);
    sg.globalCompositeOperation = 'source-over';
    const bounds = exportSceneBounds(scene),
      margin = 80,
      gap = 64,
      probe = document.createElement('canvas');
    probe.width = W;
    probe.height = 200;
    const options = {
        name,
        family,
        weight,
        size,
        syntheticBold,
        top: margin,
        ink: sceneInk[palette] || sceneInk.lemon
      },
      measured = drawExportProfile(probe.getContext('2d'), options),
      hasName = !measured.empty;
    const titleHeight = hasName ? measured.inkBottom - measured.inkTop : 0,
      scale = Math.min(1, (W - 2 * margin) / (bounds.right - bounds.left));
    const sceneTop = margin + (hasName ? titleHeight + gap : 0),
      height = Math.ceil(sceneTop + (bounds.bottom - bounds.top) * scale + margin);
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    paintSceneBackground(ctx, W, height, palette);
    const x = (W - (bounds.right - bounds.left) * scale) / 2 - bounds.left * scale,
      y = sceneTop - bounds.top * scale;
    ctx.drawImage(scene, x, y, W * scale, H * scale);
    const metrics = drawExportProfile(ctx, options),
      rugBottom = y + bounds.bottom * scale;
    return {
      canvas,
      metrics: {
        ...metrics,
        layout: {
          mode: hasName ? 'named' : 'unnamed',
          canvasWidth: W,
          canvasHeight: height,
          topGap: hasName ? metrics.inkTop : sceneTop,
          bottomGap: height - rugBottom,
          nameToArtworkGap: hasName ? gap : null,
          artworkTop: sceneTop,
          rugBottom,
          scale,
          sourceBounds: bounds,
          marginError: Math.abs((hasName ? metrics.inkTop : sceneTop) - (height - rugBottom))
        }
      }
    };
  };
  exportLook = async function exportLook() {
    if (exporting) return;
    savePetName();
    exporting = true;
    const current = {
        ...outfit
      },
      currentReaction = {
        ...reaction
      },
      currentCoat = coat;
    $('#save').disabled = true;
    $('#shuffle').disabled = true;
    $('#petName').disabled = true;
    $('#save').dataset.downloadState = 'preparing';
    try {
      await Promise.all([renderPending, profilePending, prepareExportFont()]);
      const {
        canvas,
        metrics
      } = await makeLookCard({
        state: current,
        pose: currentReaction,
        color: currentCoat,
        family: '"Kitten Preview E", Arial',
        weight: 400,
        size: 94,
        syntheticBold: 0
      });
      $('#save').dataset.profileGroup = JSON.stringify(metrics);
      $('#save').dataset.exportSize = canvas.width + 'x' + canvas.height;
      $('#save').dataset.profileSource = 'pet-name';
      const dataURL = canvas.toDataURL('image/png');
      if (typeof window.tt?.saveDataURL !== 'function') {
        const link = document.createElement('a');
        link.download = 'kitten-my-look.png';
        link.href = dataURL;
        document.body.appendChild(link);
        try {
          link.click();
        } finally {
          link.remove();
        }
        $('#save').dataset.downloadState = 'downloaded';
        $('#toast').textContent = 'ダウンロードを開始しました。';
      } else await new Promise(resolve => {
        let settled = false;
        const finish = state => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          $('#save').dataset.downloadState = state;
          $('#toast').textContent = state === 'saved' ? cfg.SAVE_SUCCESS : cfg.SAVE_ERROR;
          resolve();
        };
        const timer = setTimeout(() => finish('failed'), 8000);
        try {
          window.tt.saveDataURL({
            dataURL,
            filename: 'kitten-my-look',
            extension: 'png',
            saveToAlbum: 'image',
            success() {
              finish('saved');
            },
            fail(error) {
              console.warn('[saveDataURL]', error);
              finish('failed');
            },
            complete() {}
          });
        } catch (error) {
          console.warn('[saveDataURL]', error);
          finish('failed');
        }
      });
    } catch {
      $('#save').dataset.downloadState = 'failed';
      $('#loadError').hidden = false;
    } finally {
      exporting = false;
      $('#save').disabled = false;
      $('#shuffle').disabled = false;
      $('#petName').disabled = false;
    }
  };
  stopPreviewShelf = function stopPreviewShelf() {
    pieces.scrollTo({
      left: pieces.scrollLeft,
      behavior: 'instant'
    });
  };
  scrollPreviewShelf = function scrollPreviewShelf(preview, animate) {
    const id = preview.hat || preview.outer || preview.body || preview.glasses;
    const button = [...pieces.children].find(b => b.dataset.item === id);
    if (!button) return;
    const row = pieces.getBoundingClientRect(),
      tile = button.getBoundingClientRect();
    const target = Math.max(0, Math.min(pieces.scrollWidth - pieces.clientWidth, pieces.scrollLeft + tile.left - row.left + (tile.width - row.width) / 2));
    pieces.dataset.previewFocus = id;
    pieces.dataset.previewScroll = target.toFixed(1);
    pieces.scrollTo({
      left: target,
      behavior: animate && !reducedMotion.matches ? 'smooth' : 'instant'
    });
  };
  stopStandby = function stopStandby() {
    clearTimeout(previewTimer);
    previewTimer = null;
  };
  syncStandby = function syncStandby() {
    stopStandby();
  };
  drawPreview = async function drawPreview(animate) {
    await preparePlayAssets();
    return drawPreviewOriginal(animate);
  };
  drawPreviewOriginal = async function drawPreviewOriginal(animate) {
    const preset = previewLooks[previewIndex],
      preview = {
        coat: COAT_VARIANTS[previewIndex % 7].id,
        outfit: validate(preset),
        reaction: {
          expression: reactionOptions[previewIndex % reactionOptions.length].expression,
          tilt: 0
        }
      };
    const ok = await renderOutfit(animate, preview);
    if (ok && viewMode === 'standby') {
      game.dataset.previewIndex = String(previewIndex);
      renderCoats(preview.coat);
      for (const button of pieces.querySelectorAll('button')) button.setAttribute('aria-pressed', String(Object.values(preview.outfit).includes(button.dataset.item)));
      fitStage();
      scrollPreviewShelf(preview.outfit, animate);
    }
    return ok;
  };
  switchView = async function switchView() {
    if (!booted) return;
    stopStandby();
    stopPreviewShelf();
    const waiting = host.active && (!hostStarted || !hostVisible);
    game.inert = waiting;
    game.dataset.view = 'play';
    game.dataset.hostWait = String(waiting);
    $('.topbar').inert = waiting;
    pieces.inert = waiting;
    $('#coats').inert = waiting;
    if (waiting) {
      KittenSound.stop();
      stagePress = null;
      finishDrag(true);
      freezeFade();
    } else {
      host.complete();
      preload();
    }
  };
  bootCoco = async function bootCoco() {
    try {
      await preparePlayAssets();
    } catch {
      $('#loadError').hidden = false;
      return;
    }
    renderCoats();
    renderPieces();
    viewMode = 'play';
    game.dataset.view = viewMode;
    $('.topbar').inert = host.active;
    pieces.inert = host.active;
    fitStage();
    const ok = await (renderPending = renderOutfit(false));
    if (!ok) return;
    // Decode and layout are separate readiness requirements. Refit immediately
    // before revealing the first frame, after the shelf and body have settled.
    await Promise.all([...pieces.querySelectorAll('img')].map(im => im.decode().catch(() => {})));
    for (const button of pieces.children) measureThumbnail(button);
    await new Promise(resolve => {
      const timer = setTimeout(resolve, 80);
      requestAnimationFrame(() => {
        clearTimeout(timer);
        resolve();
      });
    });
    fitStage();
    if (stage.clientWidth <= 0 || stage.clientHeight <= 0) return;
    renderCoats(coat);
    $('#coats').inert = host.active;
    persist();
    booted = true;
    game.dataset.ready = 'true';
    host.ready();
    switchView();
  };
  /* Fitted-v14: fixed-pose 2D wardrobe. Body states are clearly documented AI
     try-on derivatives of the approved cat and Figma designs, not 3D rigs.
     Existing Figma sources are preserved; new/reshaped assets are documented derivatives. See provenance.json. */
  'use strict';
  const W = 1145,
    H = 1374,
    ASSET = 'assets/',
    KEY = "playable:29:v1:wardrobe";
  const items = [{
    id: 'denim',
    name: cfg.LABEL_001,
    category: 'body',
    kind: 'coat',
    file: '06_Denim_01_DenimJacket',
    sprite: 'coco-fitted-denim.webp',
    patch: 'denim-repair-v11.webp',
    patchBounds: [140, 600, 970, 1175],
    box: [31, 82, 449, 346]
  }, {
    id: 'raincoat',
    name: cfg.LABEL_002,
    category: 'body',
    kind: 'coat',
    file: '04_Raincoat_01_Raincoat',
    sprite: 'coco-fitted-raincoat-v4.webp',
    box: [64, 49, 386, 416]
  }, {
    id: 'holiday',
    name: cfg.LABEL_003,
    category: 'body',
    kind: 'cape',
    file: '03_Christmas_02_Cape',
    garment: 'holiday-repair-v11.webp',
    patchBounds: [120, 610, 980, 1030],
    box: [58, 302, 393, 206]
  }, {
    id: 'christmas',
    name: cfg.LABEL_004,
    category: 'body',
    kind: 'costume',
    file: 'christmas-hood-v13',
    sprite: 'christmas-hood-v13.webp',
    box: [180, 15, 770, 960],
    dimensions: [1145, 1374],
    blocksHat: true
  }, {
    id: 'bee',
    name: cfg.LABEL_005,
    category: 'body',
    kind: 'costume',
    file: 'bee_outfit-v10',
    sprite: 'bee-fitted-v10.webp',
    box: [32, 30, 1080, 1220],
    dimensions: [1145, 1374],
    blocksHat: true
  }, {
    id: 'tree',
    name: cfg.LABEL_006,
    category: 'hat',
    file: '03_Christmas_01_TreeHat',
    renderFile: 'tree-rim-v10.webp',
    thumbBox: [55, 24, 393, 404],
    box: [133, 5, 254, 290],
    ...COCO_FIT.hats.tree
  }, {
    id: 'bunny',
    name: cfg.LABEL_007,
    category: 'hat',
    file: 'bunny-ears-v12',
    box: [0, 0, 1774, 887],
    dimensions: [1774, 887],
    crop: [0, 0, 1774, 887],
    placement: [335, 72, 460, 230],
    crown: true
  }, {
    id: 'antlers',
    name: cfg.LABEL_008,
    category: 'hat',
    file: 'antlers-repair-v11',
    box: [45, 120, 1450, 800],
    dimensions: [1536, 1024],
    crop: [45, 120, 1450, 800],
    placement: [345, 75, 435, 250],
    crown: true
  }, {
    id: 'witch',
    name: cfg.LABEL_009,
    category: 'hat',
    file: 'witch_hat-v10',
    box: [65, 120, 1250, 860],
    dimensions: [1374, 1145],
    crop: [65, 120, 1250, 860],
    placement: [425, 100, 280, 220],
    crown: true
  }, {
    id: 'alien',
    name: cfg.LABEL_010,
    category: 'glasses',
    file: 'alien-repair-v11',
    box: [28, 250, 1480, 545],
    dimensions: [1536, 1024],
    crop: [28, 250, 1480, 545],
    placement: [337, 345, 456, 200]
  }, {
    id: 'pumpkin',
    name: cfg.LABEL_011,
    category: 'glasses',
    file: 'pumpkin-repair-v11',
    box: [20, 350, 1220, 530],
    dimensions: [1254, 1254],
    crop: [20, 350, 1220, 530],
    placement: [330, 335, 470, 205]
  }];
  items.push({
    id: 'sheet',
    name: cfg.LABEL_012,
    category: 'outer',
    file: 'sheet-overlay',
    renderFile: 'sheet-overlay-r9.webp'
  }, {
    id: 'paper',
    name: cfg.LABEL_013,
    category: 'outer',
    file: 'paper-overlay',
    renderFile: 'paper-overlay-r10.webp'
  });
  items.push({
    id: 'foil',
    name: cfg.LABEL_014,
    category: 'hat',
    file: 'foil-hat-original',
    dimensions: [1536, 1024],
    crop: [49, 61, 1441, 895],
    placement: [260, 52, 620, 620 * 895 / 1441],
    coversEars: true
  });
  const looks = [{
    id: 'denim',
    title: cfg.LABEL_015,
    name: cfg.LABEL_016,
    effect: 'starlight',
    body: 'denim',
    hat: null
  }, {
    id: 'rain',
    title: cfg.LABEL_017,
    name: cfg.LABEL_018,
    effect: 'bubbles',
    body: 'raincoat',
    hat: null
  }, {
    id: 'holiday',
    title: cfg.LABEL_019,
    name: cfg.LABEL_020,
    effect: 'confetti',
    body: 'christmas',
    hat: null
  }, {
    id: 'bee',
    title: cfg.LABEL_021,
    name: cfg.LABEL_022,
    effect: 'bubbles',
    body: 'bee',
    hat: null
  }, {
    id: 'bunny',
    title: cfg.LABEL_023,
    name: cfg.LABEL_024,
    effect: 'bubbles',
    body: 'denim',
    hat: 'bunny'
  }, {
    id: 'witch',
    title: cfg.LABEL_025,
    name: cfg.LABEL_026,
    effect: 'starlight',
    body: 'raincoat',
    hat: 'witch',
    glasses: 'pumpkin'
  }, {
    id: 'alien',
    title: '',
    name: cfg.LABEL_027,
    effect: 'starlight',
    body: 'denim',
    hat: null,
    glasses: 'alien'
  }, {
    id: 'tiny-tree',
    title: '',
    name: cfg.LABEL_028,
    effect: 'confetti',
    body: 'holiday',
    hat: 'tree'
  }, {
    id: 'antlers',
    title: cfg.LABEL_019,
    name: cfg.LABEL_029,
    effect: 'confetti',
    body: 'holiday',
    hat: 'antlers'
  }];
  looks.push({
    id: 'foil',
    name: cfg.LABEL_014,
    body: 'denim',
    hat: 'foil',
    effect: 'starlight'
  });
  looks.push({
    id: 'paper',
    name: cfg.LABEL_030,
    body: 'denim',
    outer: 'paper',
    effect: 'starlight'
  }, {
    id: 'sheet',
    name: cfg.LABEL_031,
    outer: 'sheet',
    effect: 'starlight'
  });
  const $ = s => document.querySelector(s),
    byId = new Map(items.map(i => [i.id, i]));
  const stage = $('#stage'),
    character = $('#character'),
    pieces = $('#pieces'),
    cache = new Map();
  const accessorySource = item => ASSET + (item.renderFile || item.file + '.webp');
  const blank = () => ({
    body: null,
    hat: null,
    glasses: null,
    outer: null
  });
  let coat = 'original',
    petName = '';
  let outfit = blank(),
    history = [];
  let hatRenderTicket = 0,
    activeFade = null,
    transitionCover = null,
    renderPending = Promise.resolve();
  const FACE = 'coco-face-closed-v12.webp',
    LEFT_FACE = 'coco-left-wink-v14.webp';
  const reactionOptions = ['soft-smile', 'neutral', 'wink-left', 'wink-right', 'smile'].map(expression => ({
    expression,
    tilt: 0
  }));
  let reaction = {
      expression: 'neutral',
      tilt: 0
    },
    reactionDeck = [],
    lastExpression = 'neutral';
  const faceLayers = new Map();
  let exporting = false,
    lookDeck = [],
    lastLook = null,
    drag = null,
    suppressClick = false;
  const fittedGarments = new Map();

  // New visits begin undressed and unnamed; only coat is restored.
  // Feed/activity changes keep the current in-memory outfit within this visit.
  try {
    const ownSaved = localStorage.getItem(KEY),
      saved = JSON.parse(ownSaved || localStorage.getItem('playable:29:name-font-r13') || localStorage.getItem('playable:29:name-rug-r12') || localStorage.getItem('playable:29:fixed-ui-r11') || localStorage.getItem('playable:29:local-hair-r2') || localStorage.getItem('playable:29:local-hair-r1') || localStorage.getItem('coco-little-wardrobe-face-v13') || localStorage.getItem('coco-little-wardrobe-face-v12') || localStorage.getItem('coco-little-wardrobe-fitting-v11') || localStorage.getItem('coco-little-wardrobe-natural-v10') || localStorage.getItem('coco-little-wardrobe-fitted-v2'));
    coat = ['original', 'black', 'cow', 'shorthair', 'tabby', 'calico', 'siamese'].includes(saved?.coat) ? saved.coat : 'original';
  } catch {}
  let rugBounds = {
      "left": 84,
      "top": 1105,
      "right": 1059,
      "bottom": 1273
    },
    rugSource = null;
  const rugFrames = new Map();
  // Measure visible artwork rather than the transparent 58px thumbnail box.
  const thumbnailEdges = new Map();
  new ResizeObserver(fitStage).observe($('.stage-area'));
  pieces.addEventListener('scroll', fitStage, {
    passive: true
  });
  const eyeContours = new Map();

  // Cape patches stay within the upper torso; the holiday patch includes
  // adjacent fur/contact shading. Their transform never resizes the base cat. Both stage and PNG export use this same compositing function.

  // The same registration, shadow and foreground occlusion are used on screen
  // and in exported PNGs. Figma originals remain preserved alongside derivatives.

  const fittedFoilLayers = new WeakMap();

  // Hit tests use accessory alpha (without cast shadows or restored cat pixels),
  // and traced garment boundaries for full-cat costume images. Never the image rectangle.
  const accessoryHits = new Map(),
    bodyHitPaths = new Map();
  let displayedOutfit = blank(),
    stagePress = null;
  const garmentContours = {
    denim: 'M282 700 C365 727 450 750 560 783 C651 756 748 731 827 705 C843 760 870 846 862 918 C848 944 824 961 799 978 L736 1133 Q729 1150 719 1150 Q660 1104 594 1132 L554 1132 Q485 1106 414 1150 L337 985 C285 960 249 923 254 861 Z',
    raincoat: 'M261 682 C287 724 446 745 562 761 C692 750 794 714 838 690 C858 723 828 766 805 785 C844 861 882 992 899 1095 Q872 1124 743 1146 L728 1160 Q682 1116 596 1136 L552 1136 Q470 1116 423 1163 L408 1150 Q274 1138 214 1090 C223 978 272 846 312 788 C255 784 244 726 261 682 Z',
    holiday: 'M285 674 Q414 716 560 734 Q720 725 829 685 Q863 725 864 749 Q905 773 912 827 Q910 855 862 864 Q854 907 787 916 Q759 953 695 959 Q641 971 571 942 Q507 968 460 950 Q374 949 346 901 Q265 909 243 865 Q181 846 180 803 Q189 775 217 770 Q243 711 285 674 Z',
    bee: 'M277 681 Q562 758 829 682 L853 746 Q903 889 920 1039 Q928 1127 880 1164 L753 1170 L723 1191 Q677 1148 602 1152 L553 1152 Q470 1147 406 1191 L383 1159 L252 1156 Q205 1118 207 1022 Q211 891 279 751 Z M570 223 C416 219 296 355 251 459 C221 535 239 623 282 659 C369 746 754 746 835 655 C913 582 861 452 810 365 C754 273 684 218 570 223 Z M565 303 C435 301 335 391 288 477 C259 533 275 602 317 636 C432 708 719 707 803 631 C871 569 825 466 774 395 C708 323 648 301 565 303 Z M469 251 L436 262 Q420 196 370 155 Q299 167 309 106 Q315 59 365 62 Q415 58 415 124 Q451 159 475 239 Z M688 260 L714 272 Q747 211 790 177 Q856 183 863 133 Q860 79 810 82 Q758 76 760 135 Q716 178 688 260 Z M275 678 C185 651 89 597 57 539 C23 451 194 528 245 569 Z M264 737 C172 728 85 784 79 829 C63 900 194 872 231 843 Z M837 676 C918 607 1038 608 1018 687 C1002 755 906 781 855 774 Z M865 801 C945 804 1001 872 979 906 C934 941 883 887 868 864 Z',
    ghost: 'M334 251 Q370 257 428 294 Q547 241 697 298 L815 287 Q846 435 887 643 C931 803 988 950 1063 1047 Q1070 1065 1031 1074 L1043 1121 Q1007 1155 910 1150 L892 1126 Q824 1154 767 1147 Q704 1164 665 1142 Q593 1158 537 1144 Q460 1160 419 1138 Q365 1113 331 1125 L324 1145 Q224 1157 134 1123 L148 1080 Q79 1071 47 1032 C160 875 209 659 267 474 Z M565 328 C459 329 371 407 340 506 C329 582 399 649 523 667 C655 685 758 632 780 548 C799 464 728 353 620 334 Z M335 259 L317 371 Q373 350 408 313 Z M745 324 Q779 312 813 302 L792 390 Z',
    christmas: 'M571 29 L598 59 L657 70 L618 104 L631 140 L600 135 L689 256 L721 314 L829 418 Q849 481 866 547 Q886 616 812 666 L796 690 L844 770 L921 928 Q928 945 906 954 Q853 965 814 943 Q675 857 558 736 Q464 829 299 943 Q240 961 190 943 L194 925 L311 691 L313 664 Q225 622 241 548 L305 389 L414 310 L448 263 L499 169 L547 139 L543 107 L525 77 L559 66 Z M567 325 C437 320 342 410 290 504 C265 560 294 613 330 640 C457 705 728 697 800 636 C866 577 817 479 770 410 C708 345 631 326 567 325 Z'
  };
  const bodyOpenings = {
    bee: [new Path2D('M565 303 C435 301 335 391 288 477 C259 533 275 602 317 636 C432 708 719 707 803 631 C871 569 825 466 774 395 C708 323 648 301 565 303 Z')],
    ghost: [new Path2D('M565 328 C459 329 371 407 340 506 C329 582 399 649 523 667 C655 685 758 632 780 548 C799 464 728 353 620 334 Z'), new Path2D('M335 259 L317 371 Q373 350 408 313 Z M745 324 Q779 312 813 302 L792 390 Z')],
    christmas: [new Path2D('M567 325 C437 320 342 410 290 504 C265 560 294 613 330 640 C457 705 728 697 800 636 C866 577 817 479 770 410 C708 345 631 326 567 325 Z')]
  };
  const hitContext = document.createElement('canvas').getContext('2d');
  stage.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !canRemoveWorn()) return;
    const hit = hitWornPiece(...stagePoint(e));
    stagePress = hit ? {
      ...hit,
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      ticket: hatRenderTicket
    } : null;
  });
  window.addEventListener('pointermove', e => {
    if (stagePress && e.pointerId === stagePress.pointerId && Math.hypot(e.clientX - stagePress.x, e.clientY - stagePress.y) > 8) stagePress = null;
  });
  window.addEventListener('pointerup', e => {
    const start = stagePress;
    stagePress = null;
    if (!start || e.pointerId !== start.pointerId || !canRemoveWorn() || start.ticket !== hatRenderTicket || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) return;
    const hit = hitWornPiece(...stagePoint(e));
    if (hit?.id !== start.id || outfit[start.slot] !== start.id) return;
    commit({
      ...outfit,
      [start.slot]: null
    }, "アイテムを外しました");
  });
  window.addEventListener('pointercancel', () => stagePress = null);
  window.addEventListener('blur', () => stagePress = null);

  // The fitted sprite includes a cat. The shelf shows only its garment, in the
  // original coordinates, with an empty face opening and no body/tail/paws.
  const christmasThumbs = new Set();
  let christmasThumbImage = null;
  const thumbnailSources = {
    "foil": "assets/foil-hat-original.webp",
    "sheet": "cache/thumb-sheet.webp",
    "paper": "cache/thumb-paper.webp",
    "denim": "cache/thumb-denim.webp",
    "raincoat": "cache/thumb-raincoat.webp",
    "holiday": "cache/thumb-holiday.webp",
    "christmas": "cache/thumb-christmas.webp",
    "bee": "cache/thumb-bee.webp",
    "ghost": "cache/thumb-ghost.webp",
    "tree": "cache/thumb-tree.webp",
    "bunny": "cache/thumb-bunny.webp",
    "antlers": "cache/thumb-antlers.webp",
    "witch": "cache/thumb-witch.webp",
    "alien": "cache/thumb-alien.webp",
    "pumpkin": "cache/thumb-pumpkin.webp"
  };
  pieces.addEventListener('keydown', e => {
    const buttons = [...pieces.querySelectorAll('button')],
      index = buttons.indexOf(document.activeElement);
    if (index < 0) return;
    let target = index;
    if (e.key === 'ArrowRight') target = (index + 1) % buttons.length;else if (e.key === 'ArrowLeft') target = (index + buttons.length - 1) % buttons.length;else if (e.key === 'Home') target = 0;else if (e.key === 'End') target = buttons.length - 1;else return;
    e.preventDefault();
    buttons[target].focus();
    buttons[target].scrollIntoView({
      block: 'nearest',
      inline: 'nearest'
    });
  });
  $('#undo').addEventListener('click', () => {
    if (exporting || !history.length) return;
    const previous = history.pop();
    if (JSON.stringify(previous.outfit) !== JSON.stringify(outfit)) KittenSound.dress();else if ((previous.coat || 'original') !== coat) KittenSound.coat(previous.coat || 'original');
    outfit = previous.outfit;
    reaction = previous.reaction;
    coat = previous.coat || 'original';
    renderCoats();
    persist();
    renderPending = renderOutfit(true);
    renderPieces();
    notify("直前の変更を取り消しました");
  });
  $('#reset').addEventListener('click', () => commit(blank(), "アイテムをすべて外しました"));
  let celebrationTimer = 0,
    celebrationRequest = 0;
  $('#shuffle').addEventListener('click', surprise);
  window.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const dx = e.clientX - drag.startX,
      dy = e.clientY - drag.startY;
    if (!drag.active) {
      if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) && drag.pointerType === 'touch') {
        drag = null;
        return;
      }
      if (Math.abs(dy) < 12 && Math.abs(dx) < 12) return;
      drag.active = true;
      const ghost = document.createElement('img');
      ghost.className = 'drag-ghost';
      ghost.src = assetPath(dragPreviewSource(byId.get(drag.id)));
      ghost.alt = '';
      document.body.append(ghost);
      drag.ghost = ghost;
    }
    drag.ghost.style.left = e.clientX - 40 + 'px';
    drag.ghost.style.top = e.clientY - 40 + 'px';
    const r = stage.getBoundingClientRect();
    drag.inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    stage.classList.toggle('drag-over', drag.inside);
  });
  window.addEventListener('pointerup', () => finishDrag());
  window.addEventListener('pointercancel', () => finishDrag(true));
  window.addEventListener('blur', () => finishDrag(true));
  $('#retry').addEventListener('click', () => {
    if (!booted) bootCoco();else if (game.dataset.transitionError === 'true') {
      viewMode = 'loading';
      switchView();
    } else {
      preload();
      renderPending = renderOutfit(false);
    }
  });
  // Same authorized identity contract used by the existing 06b project.
  let profile = {
      displayName: "名前",
      avatar: null
    },
    profileRequest = 0,
    profilePending = Promise.resolve();
  window.KeychainHost = window.CocoHost = Object.freeze({
    setProfile
  });
  setProfile(window.KEYCHAIN_PROFILE || {});
  let exportFontPending = null;
  $('#save').addEventListener('click', exportLook);

  // Feed examples are render-only: they never change outfit, history or storage.
  let viewMode = 'loading',
    hostVisible = false,
    hostStarted = false,
    viewGeneration = 0,
    previewTimer = null,
    previewIndex = 0,
    booted = false;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)'),
    game = $('.game');
  const previewLooks = [looks.find(x => x.id === 'bunny'), looks.find(x => x.id === 'bee'), looks.find(x => x.id === 'tiny-tree'), looks.find(x => x.id === 'witch'), looks.find(x => x.id === 'antlers'), looks.find(x => x.id === 'sheet'), looks.find(x => x.id === 'paper')];
  const host = installHostStart({
    onStart: () => {
      hostStarted = true;
      hostVisible = true;
      switchView();
    },
    onActivity: active => {
      hostVisible = active;
      if (hostStarted) switchView();
    },
    phase: () => viewMode
  });
  // The demo shelf follows the item being worn; a player's shelf position is separate.
  let playShelfScroll = 0;

  // Batch 2: no timed outfit or shelf preview.

  for (const type of ['pointerdown', 'click', 'keydown']) game.addEventListener(type, e => {
    if (viewMode !== 'play') {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopPreviewShelf();
      stagePress = null;
      finishDrag(true);
      if (viewMode === 'standby') ++viewGeneration;
      freezeFade();
    }
    syncStandby();
  });
  window.addEventListener('pagehide', () => {
    stopPreviewShelf();
    resetPetName();
    if (viewMode === 'standby') ++viewGeneration;
    stopStandby();
    stagePress = null;
    finishDrag(true);
    freezeFade();
  });
  window.addEventListener('pageshow', () => {
    resetPetName();
    syncStandby();
  });
  reducedMotion.addEventListener('change', () => {
    stopPreviewShelf();
    syncStandby();
  });
  readyCallbacks.push(bootCoco);

  // Original authored section: palette.js
  backdropMatte = function backdropMatte(raw, protect, key) {
    if (backdropMattes.has(key)) return backdropMattes.get(key);
    const canvas = newCanvas(),
      ctx = canvas.getContext('2d');
    ctx.drawImage(raw, 0, 0, W, H);
    const pixels = ctx.getImageData(0, 0, W, H).data,
      n = W * H;
    const depth = new Uint8Array(n),
      outside = new Uint8Array(n),
      queue = new Int32Array(n);
    // Erode only the trimap's protection, not the visible image. This lets near-
    // white spill at the edge enter the unknown band while protecting white fur.
    for (let i = 0; i < n; i++) depth[i] = protect && protect[i * 4] > 80 ? 12 : 0;
    function distance(a) {
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (a[i]) a[i] = Math.min(a[i], x ? a[i - 1] + 1 : 1, y ? a[i - W] + 1 : 1);
      }
      for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
        const i = y * W + x;
        if (a[i]) a[i] = Math.min(a[i], x < W - 1 ? a[i + 1] + 1 : 1, y < H - 1 ? a[i + W] + 1 : 1);
      }
    }
    distance(depth);
    let head = 0,
      tail = 0;
    function add(i) {
      if (i < 0 || i >= n || outside[i] || depth[i] > 4) return;
      const j = i * 4,
        lo = Math.min(pixels[j], pixels[j + 1], pixels[j + 2]),
        hi = Math.max(pixels[j], pixels[j + 1], pixels[j + 2]);
      if (pixels[j + 3] < 8 || lo >= 220 && hi - lo < 18) {
        outside[i] = 1;
        queue[tail++] = i;
      }
    }
    for (let x = 0; x < W; x++) {
      add(x);
      add((H - 1) * W + x);
    }
    for (let y = 1; y < H - 1; y++) {
      add(y * W);
      add(y * W + W - 1);
    }
    // The reference/material masks identify this enclosed body-tail gap. Seed
    // background pixels only; no blanket rectangle is erased from the cat.
    for (let y = 680; y < 980; y++) for (let x = 805; x < 910; x++) {
      const i = y * W + x;
      if (!protect || Math.max(protect[i * 4], protect[i * 4 + 1]) < 8) add(i);
    }
    while (head < tail) {
      const i = queue[head++],
        x = i % W;
      if (x) add(i - 1);
      if (x < W - 1) add(i + 1);
      add(i - W);
      add(i + W);
    }
    for (let i = 0; i < n; i++) depth[i] = outside[i] ? 0 : 20;
    distance(depth);
    const near = new Int32Array(n),
      reach = new Uint8Array(n);
    near.fill(-1);
    reach.fill(255);
    for (let i = 0; i < n; i++) if (depth[i] >= 12) {
      near[i] = i;
      reach[i] = 0;
    }
    function inherit(i, j) {
      if (j >= 0 && j < n && near[j] >= 0 && reach[j] + 1 < reach[i]) {
        reach[i] = reach[j] + 1;
        near[i] = near[j];
      }
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (x) inherit(i, i - 1);
      if (y) inherit(i, i - W);
    }
    for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
      const i = y * W + x;
      if (x < W - 1) inherit(i, i + 1);
      if (y < H - 1) inherit(i, i + W);
    }
    const alpha = new Uint8Array(n),
      edges = [],
      refs = [],
      gains = [];
    let holePixels = 0;
    for (let i = 0; i < n; i++) {
      if (outside[i]) {
        if (i % W > 805 && i % W < 910 && i / W > 680 && i / W < 980) holePixels++;
        continue;
      }
      alpha[i] = 255;
      if (depth[i] >= 12 || near[i] < 0) continue;
      const p = i * 4,
        f = near[i] * 4;
      let dot = 0,
        norm = 0;
      for (let k = 0; k < 3; k++) {
        const delta = 255 - pixels[f + k];
        dot += (255 - pixels[p + k]) * delta;
        norm += delta * delta;
      }
      // Solve C = alpha*F + (1-alpha)*white in the narrow boundary band.
      const a = norm > 36 ? Math.max(0, Math.min(1, dot / norm)) : Math.min(1, depth[i] / 3);
      alpha[i] = Math.round(a * 255);
      edges.push(i);
      refs.push(near[i]);
      const rawLum = (pixels[p] + pixels[p + 1] + pixels[p + 2]) / 3,
        refLum = (pixels[f] + pixels[f + 1] + pixels[f + 2]) / 3;
      gains.push(Math.max(.6, Math.min(1.4, (rawLum - 255 * (1 - a)) / Math.max(.04, a) / Math.max(1, refLum))));
    }
    const result = {
      alpha,
      edges,
      refs,
      gains,
      holePixels
    };
    backdropMattes.set(key, result);
    while (backdropMattes.size > 3) backdropMattes.delete(backdropMattes.keys().next().value);
    return result;
  };
  liftWhiteBackdrop = function liftWhiteBackdrop(source, protect = null, raw = source, key = 'bare') {
    const matte = backdropMatte(raw, protect, key),
      c = newCanvas(),
      g = c.getContext('2d');
    g.drawImage(source, 0, 0, W, H);
    const im = g.getImageData(0, 0, W, H),
      d = im.data,
      original = new Uint8ClampedArray(d);
    const r = newCanvas(),
      rg = r.getContext('2d');
    rg.drawImage(raw, 0, 0, W, H);
    const rawPixels = rg.getImageData(0, 0, W, H).data;
    for (let i = 0; i < matte.alpha.length; i++) d[i * 4 + 3] = Math.round(d[i * 4 + 3] * matte.alpha[i] / 255);
    for (let e = 0; e < matte.edges.length; e++) {
      const i = matte.edges[e],
        p = i * 4,
        a = matte.alpha[i] / 255;
      if (a < .035) {
        d[p + 3] = 0;
        continue;
      }
      const changed = Math.max(Math.abs(original[p] - rawPixels[p]), Math.abs(original[p + 1] - rawPixels[p + 1]), Math.abs(original[p + 2] - rawPixels[p + 2])) > 3,
        ref = matte.refs[e] * 4;
      for (let k = 0; k < 3; k++) {
        const clear = Math.max(0, Math.min(255, (original[p + k] - 255 * (1 - a)) / a));
        // Recolor masks were feathered for white. Carry the nearby foreground tint
        // into only changed fur-edge pixels; original garment colors stay intact.
        const tint = original[ref + k] * matte.gains[e];
        d[p + k] = changed && protect && protect[p] > 32 ? clear * .2 + tint * .8 : clear;
      }
    }
    g.putImageData(im, 0, 0);
    return c;
  };
  paintSceneBackground = function paintSceneBackground(ctx, w, h, palette) {
    let fill = {
      solid: '#626c45',
      cream: '#faf5ed',
      dark: '#282a2d'
    }[palette];
    if (!fill) {
      const stops = brightSceneStops[palette] || [[0, '#626c45'], [.48, '#6b7650'], [1, '#849066']];
      fill = ctx.createLinearGradient(0, 0, palette === 'gradient' ? w * .268 : 0, h);
      for (const [at, color] of stops) fill.addColorStop(at, color);
    }
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, w, h);
  };
  const paletteNames = ['lemon'];
  const paletteParam = new URLSearchParams(location.search).get('palette') || (() => {
    try {
      return parent.location.origin === location.origin ? new URLSearchParams(parent.location.search).get('palette') : null;
    } catch {
      return null;
    }
  })();
  document.documentElement.dataset.palette = paletteNames.includes(paletteParam) ? paletteParam : 'lemon';
  // R31: geometry/alpha comes from the original orange raster, never a recolored
  // frame. The material mask is a trimap hint, not an opaque protection border.
  const backdropMattes = new Map();
  window.addEventListener('message', e => {
    if (e.origin !== location.origin || e.source !== parent || e.data?.channel !== 'cat-art-review') return;
    if (paletteNames.includes(e.data.palette)) document.documentElement.dataset.palette = e.data.palette;
    if (typeof e.data.sound === 'boolean') KittenSound.setEnabled(e.data.sound);
    if (e.data.preview === 'meow') KittenSound.preview(e.data.meowId);
    if (e.data.preview === 'dress') KittenSound.dress();
  });

  // Shared palette painting for the exported card; character pixels remain unchanged.
  const brightSceneStops = {
    lemon: [[0, '#ffffff'], [.25, '#fffcf3'], [.63, '#fff5d9'], [1, '#ffedb5']],
    blush: [[0, '#ffffff'], [.25, '#fff9fb'], [.63, '#ffeaf0'], [1, '#ffd8e5']]
  };
  const sceneInk = {
    lemon: '#655247',
    blush: '#655247',
    cream: '#634c3c',
    solid: '#fff4d9',
    gradient: '#fff4d9',
    dark: '#fff4d9'
  };

  // Original authored section: sound.js
  createSuccessSamples = function createSuccessSamples(sampleRate, style = 'wood') {
    const presets = {
      wood: {
        notes: [72, 76, 79, 84, 79, 84],
        starts: [0, .065, .13, .195, .27, .355],
        decay: .079,
        partial: .12,
        ratio: 2.756
      },
      crystal: {
        notes: [74, 78, 81, 86, 81, 86],
        starts: [0, .065, .13, .195, .27, .355],
        decay: .108,
        partial: .10,
        ratio: 2.01
      },
      bubble: {
        notes: [72, 76, 79, 84, 79, 84],
        starts: [0, .065, .13, .195, .27, .355],
        decay: .067,
        partial: .06,
        ratio: 2
      }
    };
    const p = presets[style] || presets.wood,
      data = new Float32Array(Math.ceil(sampleRate * .78));
    for (let n = 0; n < p.notes.length; n++) {
      const frequency = 440 * Math.pow(2, (p.notes[n] - 69) / 12),
        duration = n === 5 ? .36 : .25;
      const start = Math.round(p.starts[n] * sampleRate),
        length = Math.round(duration * sampleRate);
      for (let i = 0; i < length && start + i < data.length; i++) {
        const t = i / sampleRate,
          attack = 1 - Math.exp(-t / .0018),
          tail = Math.min(1, (duration - t) / .025);
        const envelope = attack * tail * Math.exp(-t / (p.decay * (n === 5 ? 1.45 : 1)));
        const glide = style === 'bubble' ? .24 : .007;
        const phase = 2 * Math.PI * frequency * (t + glide * .012 * (1 - Math.exp(-t / .012)));
        const tone = Math.sin(phase) + p.partial * Math.sin(phase * p.ratio) * Math.exp(-t / .023) + .035 * Math.sin(phase * 4) * Math.exp(-t / .012);
        data[start + i] += tone * envelope * (n === 5 ? 1 : .87);
      }
    }
    // A quiet, short reflection joins the notes without a long ringing tail.
    const dry = data.slice(),
      offset = Math.round(sampleRate * .028);
    for (let i = offset; i < data.length; i++) data[i] += .055 * dry[i - offset];
    let peak = 0;
    for (const sample of data) peak = Math.max(peak, Math.abs(sample));
    const gain = .34 / Math.max(peak, .001);
    for (let i = 0; i < data.length; i++) data[i] *= gain;
    return data;
  };
  // Original compact major arpeggios, rendered as one cancellable buffer.
  // Lower notes and gentler overtones replace the previous high, sharp phrase.

  /* R42: dedicated success phrase for random outfits; seven coat voices retained. */
  const KittenSound = (() => {
    const clips = [{
      id: 'original',
      file: 'meow.m4a'
    }, {
      id: 'black',
      file: 'meow-black.m4a'
    }, {
      id: 'cow',
      file: 'meow-cow.m4a'
    }, {
      id: 'shorthair',
      file: 'meow-answer.m4a'
    }, {
      id: 'tabby',
      file: 'meow-tabby.m4a'
    }, {
      id: 'calico',
      file: 'meow-small.m4a'
    }, {
      id: 'siamese',
      file: 'meow-siamese.m4a'
    }];
    let context = null,
      enabled = true,
      pending = null,
      requestPending = false,
      epoch = 0,
      lastDress = -10000,
      nextMeow = 0,
      meowVoice = null,
      lastId = null,
      successBuffer = null,
      successVoice = null;
    const buffers = new Map(),
      voices = new Set(),
      played = {
        meow: 0,
        dress: 0,
        success: 0
      },
      history = [],
      failures = new Set();
    const status = () => {
      document.documentElement.dataset.soundState = JSON.stringify({
        enabled,
        context: context?.state || 'locked',
        loaded: buffers.size,
        available: [...buffers.keys()],
        voices: voices.size,
        meowPlaying: !!meowVoice,
        successPlaying: !!successVoice,
        played,
        lastId,
        history: history.slice(-12),
        cooldownMs: Math.max(0, Math.round(nextMeow - performance.now())),
        failed: [...failures]
      });
    };
    function stop() {
      epoch++;
      requestPending = false;
      for (const v of voices) {
        try {
          v.stop();
        } catch {}
      }
      voices.clear();
      meowVoice = null;
      successVoice = null;
      status();
    }
    function unlock() {
      if (!enabled) return Promise.resolve();
      try {
        context ||= new (window.AudioContext || window.webkitAudioContext)();
        if (!pending) pending = Promise.all(clips.map(async clip => {
          if (buffers.has(clip.id)) return;
          try {
            const response = await fetch('./assets/audio/' + clip.file);
            if (!response.ok) throw Error('meow load');
            const decoded = await context.decodeAudioData(await response.arrayBuffer());
            buffers.set(clip.id, decoded);
            failures.delete(clip.id);
          } catch {
            failures.add(clip.id);
          }
          status();
        })).finally(() => {
          pending = null;
          status();
        });
        return Promise.all([context.resume(), pending]).catch(() => {});
      } catch {
        document.documentElement.dataset.soundError = 'audio-unavailable';
        return Promise.resolve();
      }
    }
    function voice(node, gain) {
      const vol = context.createGain();
      vol.gain.value = gain;
      node.connect(vol).connect(context.destination);
      voices.add(node);
      node.onended = () => {
        voices.delete(node);
        if (meowVoice === node) meowVoice = null;
        if (successVoice === node) successVoice = null;
        node.disconnect();
        vol.disconnect();
        status();
      };
      return vol;
    }
    function active() {
      return enabled && context?.state === 'running' && !document.hidden && document.querySelector('.game')?.dataset.view === 'play';
    }
    const currentCoat = () => document.querySelector('#stage')?.dataset.coat || 'original';
    async function meow(requested = null, replace = false) {
      if (!enabled || document.hidden || document.querySelector('.game')?.dataset.view !== 'play' || !replace && (requestPending || meowVoice || performance.now() < nextMeow)) return false;
      stop();
      requestPending = true;
      const ticket = epoch;
      await unlock();
      if (ticket !== epoch) return false;
      requestPending = false;
      if (!active() || !buffers.size || !replace && (meowVoice || performance.now() < nextMeow)) return false;
      const wanted = requested || currentCoat(),
        id = buffers.has(wanted) ? wanted : buffers.has('original') ? 'original' : buffers.keys().next().value,
        buffer = buffers.get(id);
      if (!buffer) return false;
      const s = context.createBufferSource();
      s.buffer = buffer;
      voice(s, .23);
      meowVoice = s;
      lastId = id;
      nextMeow = performance.now() + Math.max(2400, buffer.duration * 1000 + 1000);
      s.start();
      played.meow++;
      history.push({
        id,
        at: Math.round(performance.now())
      });
      if (history.length > 12) history.shift();
      status();
      return true;
    }
    async function dress() {
      if (!enabled || document.hidden || document.querySelector('.game')?.dataset.view !== 'play' || performance.now() - lastDress < 200) return false;
      lastDress = performance.now();
      stop();
      const ticket = epoch;
      await unlock();
      if (ticket !== epoch || !active()) return false;
      const t = context.currentTime,
        b = context.createBuffer(1, Math.ceil(context.sampleRate * .17), context.sampleRate),
        d = b.getChannelData(0);
      let low = 0,
        seed = 71;
      for (let i = 0; i < d.length; i++) {
        seed = Math.imul(seed, 1664525) + 1013904223 | 0;
        const white = seed / 2147483648;
        low = .74 * low + .26 * white;
        d[i] = (white - low) * Math.sin(Math.PI * i / d.length) ** 2 * .18;
      }
      const s = context.createBufferSource();
      s.buffer = b;
      const filter = context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 2200;
      s.connect(filter);
      const v = context.createGain();
      v.gain.value = .23;
      filter.connect(v).connect(context.destination);
      voices.add(s);
      s.onended = () => {
        voices.delete(s);
        s.disconnect();
        filter.disconnect();
        v.disconnect();
        status();
      };
      s.start(t);
      const o = context.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(540, t + .065);
      o.frequency.exponentialRampToValueAtTime(330, t + .13);
      const g = voice(o, 0);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(.18, t + .072);
      g.gain.exponentialRampToValueAtTime(.0001, t + .155);
      o.start(t + .06);
      o.stop(t + .17);
      played.dress++;
      status();
      return true;
    }
    async function success() {
      if (!enabled || document.hidden || document.querySelector('.game')?.dataset.view !== 'play') return false;
      stop();
      const ticket = epoch;
      await unlock();
      if (ticket !== epoch || !active()) return false;
      if (!successBuffer) {
        const samples = createSuccessSamples(context.sampleRate);
        successBuffer = context.createBuffer(1, samples.length, context.sampleRate);
        successBuffer.getChannelData(0).set(samples);
      }
      const s = context.createBufferSource();
      s.buffer = successBuffer;
      voice(s, .23);
      successVoice = s;
      s.start();
      played.success++;
      status();
      return true;
    }
    document.addEventListener('pointerdown', () => {
      if (document.querySelector('.game')?.dataset.view === 'play') unlock();
    }, {
      capture: true
    });
    document.addEventListener('keydown', () => {
      if (document.querySelector('.game')?.dataset.view === 'play') unlock();
    }, {
      capture: true
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        stop();
        context?.suspend();
      } else if (enabled && document.querySelector('.game')?.dataset.view === 'play') context?.resume();
    });
    window.addEventListener('pagehide', stop);
    return {
      unlock,
      success,
      meow,
      coat: id => meow(id, true),
      preview: id => meow(id, true),
      dress,
      stop,
      setEnabled(v) {
        enabled = v;
        if (!v) {
          stop();
          context?.suspend();
        }
        status();
      }
    };
  })();
  readyCallbacks.push(() => {
    const s = document.querySelector('#stage');
    let press = null;
    s.addEventListener('pointerdown', e => {
      press = {
        x: e.clientX,
        y: e.clientY
      };
    });
    s.addEventListener('pointerup', e => {
      const p = press;
      press = null;
      if (!p || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 6) return;
      const [x, y] = stagePoint(e);
      if (y > 150 && y < 650 && x > 200 && x < 930 && !hitWornPiece(x, y)) KittenSound.meow();
    });
    s.addEventListener('pointercancel', () => press = null);
  });

  // Original authored section: breed-registry.js

  /* Coat colors share the approved original geometry; these are not new breeds' anatomy. */
  const COAT_VARIANTS = [{
    id: 'shorthair',
    name: cfg.LABEL_032,
    source: 'shorthair-classic-r6.webp',
    featureMatte: 'precise'
  }, {
    id: 'tabby',
    name: cfg.LABEL_033,
    source: 'tabby-mackerel-r6.webp',
    featureMatte: 'precise'
  }, {
    id: 'calico',
    name: cfg.LABEL_034,
    source: 'calico-ai.webp',
    featureMatte: 'precise'
  }, {
    id: 'siamese',
    name: cfg.LABEL_035,
    source: 'siamese-ai.webp',
    featureMatte: 'precise'
  }, {
    id: 'original',
    name: cfg.LABEL_036,
    source: null
  }, {
    id: 'black',
    name: cfg.LABEL_037,
    source: 'black-ai.webp',
    featureMatte: 'precise'
  }, {
    id: 'cow',
    name: cfg.LABEL_038,
    source: 'cow-ai.webp',
    featureMatte: 'r3'
  }];
  const materialFields = {};
  const COAT_BY_ID = new Map(COAT_VARIANTS.map(v => [v.id, v]));

  // Original authored section: color-before.js
  prepareFaceColorFieldsBefore = function prepareFaceColorFieldsBefore() {
    const {
      x: x0,
      y: y0,
      step,
      w,
      h
    } = faceColorStateBefore.grid;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.strokeStyle = 'white';
    ctx.lineWidth = 34;
    ctx.lineJoin = 'round';
    for (const path of Object.values(colorEyePathsBefore)) {
      ctx.fill(path);
      ctx.stroke(path);
    }
    ctx.lineWidth = 18;
    ctx.fill(colorNosePathBefore);
    ctx.stroke(colorNosePathBefore);
    const excluded = ctx.getImageData(0, 0, W, H).data,
      invalid = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) invalid[y * w + x] = excluded[((y0 + y * step) * W + x0 + x * step) * 4 + 3] > 0;
    for (const kind of ['black', 'cow']) {
      const field = new Float32Array(w * h * 3),
        original = materialFields.original,
        target = materialFields[kind];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const n = y * w + x,
          i = ((y0 + y * step) * W + x0 + x * step) * 4,
          light = original[i] * .55 + original[i + 1] * .3 + original[i + 2] * .15;
        for (let k = 0; k < 3; k++) field[n * 3 + k] = Math.min(2, target[i + k] / Math.max(12, light));
      }
      // Fill only the color ratios inside eye/nose regions. The rendered cat's
      // geometry, eyelid detail, pupils and nose pixels are never sampled elsewhere.
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (invalid[y * w + x]) for (let k = 0; k < 3; k++) field[(y * w + x) * 3 + k] = kind === 'black' ? .17 : .3;
      for (let pass = 0; pass < 440; pass++) for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const n = y * w + x;
        if (!invalid[n]) continue;
        for (let k = 0; k < 3; k++) field[n * 3 + k] = (field[(n - 1) * 3 + k] + field[(n + 1) * 3 + k] + field[(n - w) * 3 + k] + field[(n + w) * 3 + k]) * .25;
      }
      faceColorStateBefore.fields[kind] = field;
    }
  };
  faceRatioBefore = function faceRatioBefore(kind, x, y, k) {
    const g = faceColorStateBefore.grid,
      fx = (x - g.x) / g.step,
      fy = (y - g.y) / g.step;
    if (fx < 0 || fy < 0 || fx >= g.w - 1 || fy >= g.h - 1) return null;
    const ix = Math.floor(fx),
      iy = Math.floor(fy),
      u = fx - ix,
      v = fy - iy,
      a = (iy * g.w + ix) * 3 + k,
      f = faceColorStateBefore.fields[kind];
    return (f[a] * (1 - u) + f[a + 3] * u) * (1 - v) + (f[a + g.w * 3] * (1 - u) + f[a + g.w * 3 + 3] * u) * v;
  };
  makeProtectionBefore = function makeProtectionBefore(current, expression, source) {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    ctx.fillStyle = 'white';
    if (current.body && garmentContours[current.body]) {
      ctx.fill(new Path2D(garmentContours[current.body]), 'evenodd');
      ctx.globalCompositeOperation = 'destination-out';
      for (const path of bodyOpenings[current.body] || []) ctx.fill(path);
      ctx.globalCompositeOperation = 'source-over';
    }
    const src = source.getContext('2d').getImageData(0, 0, W, H).data;
    const features = document.createElement('canvas');
    features.width = W;
    features.height = H;
    const fc = features.getContext('2d');
    for (const side of ['left', 'right']) if (expression !== 'smile' && expression !== 'wink-' + side) {
      fc.clearRect(0, 0, W, H);
      fc.filter = 'blur(.65px)';
      fc.fill(colorEyePathsBefore[side]);
      fc.filter = 'none';
      const pixels = fc.getImageData(0, 0, W, H),
        d = pixels.data;
      const iris = side === 'left' ? [501, 441, 32, 33] : [628, 453, 31, 34];
      for (let y = 355; y < 495; y++) for (let x = 390; x < 738; x++) {
        const i = (y * W + x) * 4;
        if (!d[i + 3]) continue;
        const r = src[i],
          g = src[i + 1];
        const cream = smoothBefore(.74, .845, g / Math.max(1, r)),
          radius = ((x - iris[0]) / iris[2]) ** 2 + ((y - iris[1]) / iris[3]) ** 2,
          irisWeight = 1 - smoothBefore(.92, 1.08, radius);
        d[i + 3] = Math.round(d[i + 3] * Math.max(cream, irisWeight));
      }
      fc.putImageData(pixels, 0, 0);
      ctx.drawImage(features, 0, 0);
    }
    fc.clearRect(0, 0, W, H);
    fc.filter = 'blur(.65px)';
    fc.fill(colorNosePathBefore);
    fc.filter = 'none';
    const nose = fc.getImageData(0, 0, W, H);
    for (let y = 442; y < 496; y++) for (let x = 532; x < 598; x++) {
      const i = (y * W + x) * 4,
        r = src[i],
        g = src[i + 1],
        b = src[i + 2];
      if (!nose.data[i + 3]) continue;
      const pink = smoothBefore(.67, .86, b / Math.max(1, g)) * smoothBefore(1.06, 1.25, r / Math.max(1, g)) * smoothBefore(10, 30, r - b);
      nose.data[i + 3] = Math.round(nose.data[i + 3] * pink);
    }
    fc.putImageData(nose, 0, 0);
    ctx.drawImage(features, 0, 0);
    for (const slot of ['hat', 'glasses']) {
      const alpha = accessoryHits.get(current[slot]);
      if (!alpha) continue;
      const tmp = ctx.getImageData(0, 0, W, H);
      for (let i = 0; i < alpha.length; i++) if (alpha[i] > 2) tmp.data[i * 4 + 3] = 255;
      ctx.putImageData(tmp, 0, 0);
    }
    return ctx.getImageData(0, 0, W, H).data;
  };
  recolorBefore = function recolorBefore(source, protection, kind) {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    ctx.drawImage(source, 0, 0);
    const input = ctx.getImageData(0, 0, W, H),
      out = new ImageData(new Uint8ClampedArray(input.data), W, H),
      a = input.data,
      d = out.data;
    const locked = originalMaterialMasks.get(source.dataset.materialKey);
    const original = materialFields.original,
      target = materialFields[kind];
    let changed = 0,
      protectedChanged = 0,
      alphaChanged = 0;
    for (let y = 240; y < 1240; y++) for (let x = 120; x < W; x++) {
      const i = (y * W + x) * 4,
        r = a[i],
        g = a[i + 1],
        b = a[i + 2],
        protect = protection[i + 3] / 255;
      if (protect === 1 || a[i + 3] === 0) continue;
      const rg = r - g,
        gb = g - b,
        rb = r - b,
        ratio = rg / Math.max(1, gb),
        warm = locked ? locked[i] / 255 : gb >= 0 && ratio <= 3.6 && ratio >= .35 ? smoothBefore(7, 22, rb) * smoothBefore(0, 4, rg) : 0;
      // In the actual face interior, white and shadowed fur also need recoloring.
      // A chroma gate alone leaves white wedges beneath the eyes and beside the nose.
      const radius = ((x - 561) / 283) ** 2 + ((y - 492) / 218) ** 2,
        face = 1 - smoothBefore(.62, 1, radius),
        strength = (warm * (1 - face) + face) * (1 - protect);
      if (strength <= 0) continue;
      const localLight = r * .55 + g * .3 + b * .15,
        refLight = original[i] * .55 + original[i + 1] * .3 + original[i + 2] * .15;
      for (let k = 0; k < 3; k++) {
        const fieldRatio = faceRatioBefore(kind, x, y, k),
          ratioValue = fieldRatio === null ? target[i + k] / Math.max(12, refLight) : fieldRatio;
        const value = Math.min(255, localLight * ratioValue);
        d[i + k] = Math.round(a[i + k] * (1 - strength) + value * strength);
      }
    }
    for (let i = 0; i < d.length; i += 4) {
      if (!samePixelBefore(a, d, i)) changed++;
      if (protection[i + 3] === 255 && !samePixelBefore(a, d, i)) protectedChanged++;
      if (a[i + 3] !== d[i + 3]) alphaChanged++;
    }
    ctx.putImageData(out, 0, 0);
    return {
      canvas: c,
      metrics: {
        changedPixels: changed,
        protectedChangedPixels: protectedChanged,
        alphaChangedPixels: alphaChanged,
        coordinateDisplacement: 0,
        originalPixelCoordinatesUnchanged: true
      }
    };
  };
  /* Fur recoloring only. Orange compositor is unchanged. Face features use a
     continuous matte; a feature-free color field is shared by every expression. */
  const smoothBefore = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const samePixelBefore = (a, b, i) => a[i] === b[i] && a[i + 1] === b[i + 1] && a[i + 2] === b[i + 2] && a[i + 3] === b[i + 3];
  const faceColorStateBefore = {
    fields: {},
    grid: {
      x: 330,
      y: 300,
      step: 3,
      w: 160,
      h: 117
    }
  };
  const colorEyePathsBefore = {
    left: new Path2D('M403 453 C399 434 409 407 427 389 C441 375 460 368 477 375 C505 384 523 411 530 439 Q534 450 527 463 C495 472 447 474 407 459 Q403 457 403 453Z'),
    right: new Path2D('M597 461 C596 440 611 412 632 399 C652 386 676 388 695 404 C713 421 727 450 724 477 C686 484 642 489 610 475 Q600 471 597 461Z')
  };
  const colorNosePathBefore = new Path2D('M539 458 C539 451 550 450 562 453 C574 451 586 454 587 461 C589 467 579 470 573 479 Q568 487 565 488 Q557 481 551 474 C546 472 537 468 539 458Z');

  // Original authored section: color-functions.js
  prepareFaceColorFields = function prepareFaceColorFields(kinds = COAT_VARIANTS.filter(v => v.id !== 'original').map(v => v.id)) {
    kinds = kinds.filter(kind => !faceColorState.fields[kind]);
    if (!kinds.length) return;
    const {
      x: x0,
      y: y0,
      step,
      w,
      h
    } = faceColorState.grid;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.strokeStyle = 'white';
    ctx.lineWidth = 34;
    ctx.lineJoin = 'round';
    for (const path of Object.values(colorEyePaths)) {
      ctx.fill(path);
      ctx.stroke(path);
    }
    ctx.lineWidth = 18;
    ctx.fill(colorNosePath);
    ctx.stroke(colorNosePath);
    const excluded = ctx.getImageData(0, 0, W, H).data,
      invalid = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) invalid[y * w + x] = excluded[((y0 + y * step) * W + x0 + x * step) * 4 + 3] > 0;
    const active = [];
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const n = y * w + x;
      if (invalid[n]) active.push(n);
    }
    for (const kind of kinds) {
      const field = new Float32Array(w * h * 3),
        original = materialFields.original,
        target = materialFields[kind];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const n = y * w + x,
          i = ((y0 + y * step) * W + x0 + x * step) * 4,
          light = original[i] * .55 + original[i + 1] * .3 + original[i + 2] * .15;
        for (let k = 0; k < 3; k++) field[n * 3 + k] = Math.min(2, target[i + k] / Math.max(12, light));
      }
      // Fill only the color ratios inside eye/nose regions. The rendered cat's
      // geometry, eyelid detail, pupils and nose pixels are never sampled elsewhere.
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (invalid[y * w + x]) for (let k = 0; k < 3; k++) field[(y * w + x) * 3 + k] = kind === 'black' ? .17 : .3;
      for (let pass = 0; pass < 440; pass++) for (const n of active) {
        for (let k = 0; k < 3; k++) field[n * 3 + k] = (field[(n - 1) * 3 + k] + field[(n + 1) * 3 + k] + field[(n - w) * 3 + k] + field[(n + w) * 3 + k]) * .25;
      }
      faceColorState.fields[kind] = field;
    }
  };
  faceRatio = function faceRatio(kind, x, y, k) {
    const g = faceColorState.grid,
      fx = (x - g.x) / g.step,
      fy = (y - g.y) / g.step;
    if (fx < 0 || fy < 0 || fx >= g.w - 1 || fy >= g.h - 1) return null;
    const ix = Math.floor(fx),
      iy = Math.floor(fy),
      u = fx - ix,
      v = fy - iy,
      a = (iy * g.w + ix) * 3 + k,
      f = faceColorState.fields[kind];
    return (f[a] * (1 - u) + f[a + 3] * u) * (1 - v) + (f[a + g.w * 3] * (1 - u) + f[a + g.w * 3 + 3] * u) * v;
  };
  makeProtection = function makeProtection(current, expression, source) {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    ctx.fillStyle = 'white';
    if (current.body && garmentContours[current.body]) {
      ctx.fill(new Path2D(garmentContours[current.body]), 'evenodd');
      ctx.globalCompositeOperation = 'destination-out';
      for (const path of bodyOpenings[current.body] || []) ctx.fill(path);
      ctx.globalCompositeOperation = 'source-over';
    }
    const src = source.getContext('2d').getImageData(0, 0, W, H).data,
      spill = new Uint8ClampedArray(src.length);
    const features = document.createElement('canvas');
    features.width = W;
    features.height = H;
    const fc = features.getContext('2d');
    for (const side of ['left', 'right']) if (expression !== 'smile' && expression !== 'wink-' + side) {
      fc.clearRect(0, 0, W, H);
      fc.filter = 'blur(.65px)';
      fc.fill(colorEyePaths[side]);
      fc.filter = 'none';
      const pixels = fc.getImageData(0, 0, W, H),
        d = pixels.data;
      const iris = side === 'left' ? [501, 441, 32, 33] : [628, 453, 31, 34];
      const lowerPoints = side === 'left' ? [[400, 450], [410, 454.5], [430, 461], [450, 464.5], [470, 466], [480, 466], [490, 465], [500, 463.5], [510, 460.5], [520, 458], [527, 450.5], [534, 440]] : [[594, 458], [600, 464], [610, 468], [620, 472], [630, 476.5], [640, 478], [650, 478.5], [670, 478], [690, 477], [710, 474.5], [720, 470], [727, 459], [738, 450]];
      const edgeAt = x => {
        for (let n = 1; n < lowerPoints.length; n++) if (x <= lowerPoints[n][0]) {
          const a = lowerPoints[n - 1],
            b = lowerPoints[n],
            t = Math.max(0, Math.min(1, (x - a[0]) / (b[0] - a[0])));
          return a[1] * (1 - t) + b[1] * t;
        }
        return lowerPoints.at(-1)[1];
      };
      // Trace the original fur/eye contact line. A generic iris ellipse includes
      // white muzzle hairs and can also erase sclera beside the curved pupil.
      for (let y = 355; y < 495; y++) for (let x = 390; x < 738; x++) {
        const i = (y * W + x) * 4;
        if (!d[i + 3]) continue;
        const r = src[i],
          g = src[i + 1],
          cream = smooth(.74, .845, g / Math.max(1, r)),
          radius = ((x - iris[0]) / iris[2]) ** 2 + ((y - iris[1]) / iris[3]) ** 2,
          irisWeight = 1 - smooth(.92, 1.08, radius),
          edge = 1 - smooth(edgeAt(x) - .6, edgeAt(x) + .8, y);
        d[i + 3] = Math.round(d[i + 3] * Math.max(cream, irisWeight) * edge);
      }
      fc.putImageData(pixels, 0, 0);
      ctx.drawImage(features, 0, 0);
    }
    fc.clearRect(0, 0, W, H);
    fc.filter = 'blur(.65px)';
    fc.fill(colorNosePath);
    fc.filter = 'none';
    const nose = fc.getImageData(0, 0, W, H);
    for (let y = 442; y < 496; y++) for (let x = 532; x < 598; x++) {
      const i = (y * W + x) * 4,
        r = src[i],
        g = src[i + 1],
        b = src[i + 2];
      if (!nose.data[i + 3]) continue;
      const pink = smooth(.67, .86, b / Math.max(1, g)) * smooth(1.10, 1.40, r / Math.max(1, g)) * smooth(15, 40, r - b);
      nose.data[i + 3] = Math.round(nose.data[i + 3] * pink);
      if (nose.data[i + 3] > 0 && nose.data[i + 3] < 255) {
        const a = (y * W + 532) * 4,
          z = (y * W + 598) * 4;
        for (let k = 0; k < 3; k++) spill[i + k] = Math.round((src[a + k] + src[z + k]) / 2);
        spill[i + 3] = 255;
      }
    }
    fc.putImageData(nose, 0, 0);
    ctx.drawImage(features, 0, 0);
    for (const slot of ['hat', 'glasses']) {
      const alpha = accessoryHits.get(current[slot]);
      if (!alpha) continue;
      const tmp = ctx.getImageData(0, 0, W, H);
      for (let i = 0; i < alpha.length; i++) if (alpha[i] > 2) tmp.data[i * 4 + 3] = 255;
      ctx.putImageData(tmp, 0, 0);
    }
    const protection = ctx.getImageData(0, 0, W, H).data;
    featureSpillFields.set(protection, spill);
    return protection;
  };
  recolor = function recolor(source, protection, kind) {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    ctx.drawImage(source, 0, 0);
    const input = ctx.getImageData(0, 0, W, H),
      out = new ImageData(new Uint8ClampedArray(input.data), W, H),
      a = input.data,
      d = out.data;
    const locked = originalMaterialMasks.get(source.dataset.materialKey),
      isDenim = source.dataset.collarBody === 'denim';
    const original = materialFields.original,
      target = materialFields[kind],
      spill = featureSpillFields.get(protection),
      ghostEars = ghostFurOverrides.get(protection);
    let changed = 0,
      protectedChanged = 0,
      alphaChanged = 0;
    for (let y = 240; y < 1240; y++) for (let x = 120; x < W; x++) {
      const i = (y * W + x) * 4,
        r = a[i],
        g = a[i + 1],
        b = a[i + 2],
        protect = protection[i + 3] / 255;
      if (protect === 1 || a[i + 3] === 0) continue;
      const rg = r - g,
        gb = g - b,
        rb = r - b,
        ratio = rg / Math.max(1, gb),
        warm = locked ? locked[i] / 255 : gb >= 0 && ratio <= 3.6 && ratio >= .35 ? smooth(7, 22, rb) * smooth(0, 4, rg) : 0;
      // In the actual face interior, white and shadowed fur also need recoloring.
      // A chroma gate alone leaves white wedges beneath the eyes and beside the nose.
      const radius = ((x - 561) / 283) ** 2 + ((y - 492) / 218) ** 2,
        face = 1 - smooth(.62, 1, radius),
        collar = isDenim ? denimCollarBand(x, y) : 0,
        strength = (Math.max(warm, collar) * (1 - face) + face) * (1 - protect);
      if (strength <= 0) continue;
      const localLight = r * .55 + g * .3 + b * .15,
        refLight = original[i] * .55 + original[i + 1] * .3 + original[i + 2] * .15;
      for (let k = 0; k < 3; k++) {
        const fieldRatio = faceRatio(kind, x, y, k);
        let ratioValue = fieldRatio === null ? target[i + k] / Math.max(12, refLight) : fieldRatio;
        if (ghostEars?.[y * W + x]) {
          const anchor = (430 * W + (x < 560 ? 350 : 780)) * 4,
            light = original[anchor] * .55 + original[anchor + 1] * .3 + original[anchor + 2] * .15,
            w = ghostEars[y * W + x] / 255;
          ratioValue = ratioValue * (1 - w) + target[anchor + k] / Math.max(12, light) * w;
        }
        const value = Math.min(255, localLight * ratioValue),
          basic = a[i + k] * (1 - strength) + value * strength;
        let result = basic;
        if (spill && spill[i + 3] && protect > 0 && protect < 1) {
          const clean = a[i + k] + (1 - protect) * (value - spill[i + k]),
            weight = spill[i + 3] / 255;
          result = basic * (1 - weight) + clean * weight;
        }
        d[i + k] = Math.round(Math.max(0, Math.min(255, result)));
      }
    }
    compositeDenimNeckFur(source, a, d, kind);
    compositeCostumeNeckFur(source, a, d, kind);
    compositeNoseJunction(source, a, d, kind);
    restoreWhiskerHighlights(source, a, d, protection);
    for (let i = 0; i < d.length; i += 4) {
      if (!samePixel(a, d, i)) changed++;
      if (protection[i + 3] === 255 && !samePixel(a, d, i)) protectedChanged++;
      if (a[i + 3] !== d[i + 3]) alphaChanged++;
    }
    ctx.putImageData(out, 0, 0);
    return {
      canvas: c,
      metrics: {
        changedPixels: changed,
        protectedChangedPixels: protectedChanged,
        alphaChangedPixels: alphaChanged,
        coordinateDisplacement: 0,
        originalPixelCoordinatesUnchanged: true
      }
    };
  };
  /* Fur recoloring only. Orange compositor is unchanged. Face features use a
     continuous matte; a feature-free color field is shared by every expression. */
  const smooth = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const samePixel = (a, b, i) => a[i] === b[i] && a[i + 1] === b[i + 1] && a[i + 2] === b[i + 2] && a[i + 3] === b[i + 3];
  const featureSpillFields = new WeakMap();
  const faceColorState = {
    fields: {},
    grid: {
      x: 330,
      y: 300,
      step: 3,
      w: 160,
      h: 117
    }
  };
  const colorEyePaths = {
    left: new Path2D('M403 453 C399 434 409 407 427 389 C441 375 460 368 477 375 C505 384 523 411 530 439 Q534 450 527 463 C495 472 447 474 407 459 Q403 457 403 453Z'),
    right: new Path2D('M597 461 C596 440 611 412 632 399 C652 386 676 388 695 404 C713 421 727 450 724 477 C686 484 642 489 610 475 Q600 471 597 461Z')
  };
  const colorNosePath = new Path2D('M539 458 C539 451 550 450 562 453 C574 451 586 454 587 461 C589 467 579 470 573 479 Q568 487 565 488 Q557 481 551 474 C546 472 537 468 539 458Z');

  // Original authored section: mask-geometry.js
  makeMask = function makeMask(image, kind) {
    const clipped = newCanvas(),
      cc = clipped.getContext('2d');
    cc.fill(outer[kind]);
    cc.globalCompositeOperation = 'source-in';
    cc.drawImage(image, 0, 0, W, H);
    const c = newCanvas(),
      ctx = c.getContext('2d');
    // Fit the costume only around fluffy cheeks. Cat pixels and holes never move.
    for (let y = 0; y < H; y++) {
      const scale = kind === 'paper' ? 1.17 : 1 + .12 * (1 - Math.max(0, Math.min(1, (y - 700) / 350)));
      const dy = kind === 'sheet' ? -36 * (1 - Math.max(0, Math.min(1, (y - 340) / 180))) : 0;
      ctx.drawImage(clipped, 0, y, W, 1, 570 - 570 * scale, kind === 'sheet' && y > 680 ? 680 + (y - 680) * .855 : y + dy, W * scale, 1.22);
    }
    ctx.globalCompositeOperation = 'source-atop';
    ctx.lineWidth = 8;
    ctx.strokeStyle = kind === 'paper' ? 'rgba(71,43,15,.22)' : 'rgba(83,74,64,.15)';
    ctx.filter = 'blur(3px)';
    SHARED_HOLES.forEach(p => ctx.stroke(p));
    ctx.filter = 'none';
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = kind === 'paper' ? 'rgba(100,61,22,.38)' : 'rgba(130,121,108,.35)';
    SHARED_HOLES.forEach(p => ctx.stroke(p));
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 1.8;
    SHARED_HOLES.forEach(p => {
      ctx.fill(p);
      ctx.stroke(p);
    });
    ctx.globalCompositeOperation = 'source-over';
    return c;
  };
  /* Unchanged R4 three-hole geometry and shortened hem. */
  const SHARED_HOLES = [new Path2D('M392 429 C392 384 432 354 465 357 C505 356 531 388 533 423 Q537 457 521 473 Q479 490 432 480 Q391 471 392 429Z'), new Path2D('M594 440 C593 399 629 377 660 378 C706 378 738 412 737 449 Q740 484 704 491 Q656 500 612 480 Q590 468 594 440Z'), new Path2D('M562 452 C590.72 452 614 479.76 614 514 C614 548.24 590.72 576 562 576 C533.28 576 510 548.24 510 514 C510 479.76 533.28 452 562 452Z')];
  const outer = {
    sheet: new Path2D('M329 243 Q340 238 365 259 Q418 300 458 284 Q555 249 619 277 Q735 314 811 286 Q827 285 831 306 L853 449 Q867 513 877 594 Q885 772 924 942 Q966 1081 1093 1146 Q1099 1157 1090 1159 Q1065 1163 1042 1162 Q1033 1164 1027 1172 Q1025 1183 999 1193 Q980 1201 952 1204 L922 1208 Q910 1210 908 1204 Q904 1197 892 1197 Q871 1197 851 1204 Q826 1216 804 1219 Q781 1221 746 1223 Q734 1222 728 1214 Q716 1202 697 1205 Q675 1205 648 1216 Q630 1224 610 1227 Q586 1229 550 1227 Q539 1224 530 1220 Q506 1211 483 1209 Q458 1207 437 1216 Q424 1224 413 1226 Q386 1226 361 1223 Q344 1221 334 1214 Q318 1203 300 1200 Q281 1195 268 1200 Q254 1206 249 1211 Q239 1211 234 1207 Q210 1205 197 1202 Q182 1201 174 1195 Q162 1185 154 1181 Q146 1178 140 1183 Q134 1180 130 1176 Q121 1171 111 1170 Q99 1169 97 1161 Q92 1153 104 1137 Q153 1097 178 992 Q212 824 237 670 Q199 634 201 578 Q207 524 259 438 Q292 389 315 274Z'),
    paper: new Path2D('M271 185 Q392 166 520 161 L720 173 L872 175 L865 349 L881 447 L867 573 L876 726 Q849 744 814 708 Q699 724 611 716 Q443 703 327 685 Q259 704 195 679 L223 590 L231 502 L250 343Z')
  };
  const outerLayers = {},
    holeCanvas = document.createElement('canvas');
  holeCanvas.width = W;
  holeCanvas.height = H;
  const hc = holeCanvas.getContext('2d');
  hc.fillStyle = 'white';
  SHARED_HOLES.forEach(p => hc.fill(p));
  const holePixels = hc.getImageData(0, 0, W, H).data;
  const newCanvas = () => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    return c;
  };

  // Original authored section: compatibility-fixes.js
  legacyRefineCoatProtection = function legacyRefineCoatProtection(body, source, protection) {
    if (body !== 'ghost') return protection;
    const data = source.getContext('2d').getImageData(0, 0, W, H).data,
      ears = new Uint8Array(W * H);
    for (let y = 240; y < 1175; y++) for (let x = 120; x < 920; x++) {
      const i = (y * W + x) * 4,
        r = data[i],
        g = data[i + 1],
        b = data[i + 2],
        rg = r - g,
        gb = g - b;
      const ear = x > 305 && x < 430 && y < 385 || x > 735 && x < 835 && y < 402;
      const feature = Object.values(colorEyePaths).some(path => hitContext.isPointInPath(path, x, y)) || hitContext.isPointInPath(colorNosePath, x, y);
      const rim = y < 710 && !feature || y > 1070;
      if (!rim) continue;
      const orange = smooth(30, 65, r - b) * smooth(10, 24, rg) * smooth(5, 18, gb);
      protection[i + 3] = Math.round(protection[i + 3] * (1 - orange));
      if (ear) {
        // Retain pink skin, recolor only surrounding orange hairs.
        const skin = smooth(1.9, 3.0, rg / Math.max(1, gb));
        protection[i + 3] = Math.max(protection[i + 3], Math.round(255 * skin));
        ears[y * W + x] = Math.round(255 * orange * (1 - skin));
      }
    }
    ghostFurOverrides.set(protection, ears);
    return protection;
  };
  hoodCoverage = function hoodCoverage(body) {
    if (body !== 'bee' && body !== 'christmas') return null;
    if (!hoodCoverageCache.has(body)) {
      const c = newCanvas(),
        g = c.getContext('2d');
      g.fillStyle = 'white';
      g.strokeStyle = 'white';
      g.lineWidth = 58;
      g.lineJoin = 'round';
      for (const p of bodyOpenings[body]) {
        g.fill(p);
        g.stroke(p);
      }
      hoodCoverageCache.set(body, g.getImageData(0, 0, W, H).data);
    }
    return hoodCoverageCache.get(body);
  };
  denimCollarBand = function denimCollarBand(x, y) {
    if (x < 275 || x > 850 || y < 650 || y > 798) return 0;
    let edge = denimNeckEdge.at(-1)[1];
    for (let n = 1; n < denimNeckEdge.length; n++) if (x <= denimNeckEdge[n][0]) {
      const a = denimNeckEdge[n - 1],
        b = denimNeckEdge[n],
        t = (x - a[0]) / (b[0] - a[0]);
      edge = a[1] + t * (b[1] - a[1]);
      break;
    }
    return smooth(275, 284, x) * (1 - smooth(842, 850, x)) * smooth(650, 664, y) * (1 - smooth(edge + 8, edge + 14, y));
  };
  refineDenimCollarMatte = function refineDenimCollarMatte(body, source, matte) {
    if (body !== 'denim') return matte;
    const a = source.getContext('2d').getImageData(0, 0, W, H).data;
    for (let y = 650; y < 798; y++) for (let x = 275; x <= 850; x++) {
      const weight = denimCollarBand(x, y);
      if (!weight) continue;
      const n = y * W + x,
        i = n * 4,
        r = a[i],
        g = a[i + 1],
        b = a[i + 2],
        rg = r - g,
        gb = g - b;
      // Warm neutral fur differs from orange-gold thread; no blue-neighbor
      // override is used at this junction. Pure blue textile stays protected.
      const gold = smooth(1.25, 1.65, rg / Math.max(1, gb)) * smooth(35, 55, rg);
      const cloth = Math.max(1 - smooth(-8, 12, r - b), gold);
      matte[n] = Math.min(matte[n], Math.round(matte[n] * (1 - weight) + 255 * cloth * weight));
    }
    return matte;
  };
  compositeDenimNeckFur = function compositeDenimNeckFur(source, input, output, kind) {
    if (source.dataset.collarBody !== 'denim') return;
    const original = materialFields.original,
      target = materialFields[kind];
    for (let x = 284; x < 842; x++) {
      let edge = denimNeckEdge.at(-1)[1];
      for (let n = 1; n < denimNeckEdge.length; n++) if (x <= denimNeckEdge[n][0]) {
        const p = denimNeckEdge[n - 1],
          q = denimNeckEdge[n],
          t = (x - p[0]) / (q[0] - p[0]);
        edge = p[1] + t * (q[1] - p[1]);
        break;
      }
      const fur = [0, 0, 0],
        cloth = [0, 0, 0];
      let nf = 0,
        nc = 0;
      for (let dx = -4; dx <= 4; dx++) for (let dy = 14; dy <= 24; dy++) {
        const f = (Math.round(edge - dy) * W + x + dx) * 4,
          c = (Math.round(edge + dy) * W + x + dx) * 4;
        if (input[f] > input[f + 2] + 12) {
          for (let k = 0; k < 3; k++) fur[k] += input[f + k];
          nf++;
        }
        if (input[c + 2] > input[c] + 15) {
          for (let k = 0; k < 3; k++) cloth[k] += input[c + k];
          nc++;
        }
      }
      if (!nf || !nc) continue;
      for (let k = 0; k < 3; k++) {
        fur[k] /= nf;
        cloth[k] /= nc;
      }
      const determinant = fur[0] * cloth[2] - fur[2] * cloth[0];
      if (determinant < 500) continue;
      for (let y = Math.floor(edge - 22); y <= Math.ceil(edge + 16); y++) {
        const i = (y * W + x) * 4,
          r = input[i],
          g = input[i + 1],
          b = input[i + 2];
        // Gold seam thread is a separate material, never a fur contribution.
        if (r - g > 35 && (r - g) / Math.max(1, g - b) > 1.4) continue;
        const weight = smooth(284, 294, x) * (1 - smooth(832, 842, x)) * smooth(edge - 22, edge - 10, y) * (1 - smooth(edge + 8, edge + 16, y));
        const alpha = Math.max(0, Math.min(1, (r * cloth[2] - b * cloth[0]) / determinant));
        const light = fur[0] * .55 + fur[1] * .3 + fur[2] * .15,
          ref = original[i] * .55 + original[i + 1] * .3 + original[i + 2] * .15;
        for (let k = 0; k < 3; k++) {
          const changed = Math.max(0, Math.min(255, input[i + k] + alpha * (light * target[i + k] / Math.max(12, ref) - fur[k])));
          output[i + k] = Math.round(output[i + k] * (1 - weight) + changed * weight);
        }
      }
    }
  };
  raincoatCollarBand = function raincoatCollarBand(x, y) {
    const points = costumeNeckEdges.raincoat;
    let edge = points[0][1];
    for (let n = 1; n < points.length; n++) if (x <= points[n][0]) {
      const p = points[n - 1],
        q = points[n],
        t = Math.max(0, (x - p[0]) / (q[0] - p[0]));
      edge = p[1] + t * (q[1] - p[1]);
      break;
    }
    return smooth(258, 270, x) * (1 - smooth(370, 390, x)) * smooth(edge - 30, edge - 18, y) * (1 - smooth(edge + 5, edge + 13, y));
  };
  refineRaincoatCollarMatte = function refineRaincoatCollarMatte(body, source, matte) {
    if (body !== 'raincoat') return matte;
    const a = source.getContext('2d').getImageData(0, 0, W, H).data;
    for (let y = 600; y < 800; y++) for (let x = 240; x < 870; x++) {
      if (x >= 520 && x <= 590 && y >= 752) continue;
      const w = raincoatCollarBand(x, y),
        n = y * W + x,
        i = n * 4;
      const cloth = 1 - smooth(.25, .62, a[i + 2] / Math.max(1, a[i]));
      matte[n] = Math.round(matte[n] * (1 - w) + Math.min(matte[n], 255 * cloth) * w);
    }
    return matte;
  };
  compositeRaincoatNeckFur = function compositeRaincoatNeckFur(source, input, output, kind) {
    const original = materialFields.original,
      target = materialFields[kind],
      matte = clothingMatte('raincoat', source);
    for (let y = 600; y < 800; y++) for (let x = 240; x < 870; x++) {
      if (x >= 520 && x <= 590 && y >= 752) continue;
      const n = y * W + x,
        i = n * 4,
        w = raincoatCollarBand(x, y),
        fur = Math.max(1 - matte[n] / 255, smooth(.25, .62, input[i + 2] / Math.max(1, input[i])));
      if (!w || Math.min(input[i], input[i + 1], input[i + 2]) > 245) continue;
      const light = input[i] * .55 + input[i + 1] * .3 + input[i + 2] * .15,
        ref = original[i] * .55 + original[i + 1] * .3 + original[i + 2] * .15;
      for (let k = 0; k < 3; k++) {
        const changed = input[i + k] * (1 - fur) + Math.min(255, light * target[i + k] / Math.max(12, ref)) * fur;
        output[i + k] = Math.round(output[i + k] * (1 - w) + changed * w);
      }
    }
  };
  compositeCostumeNeckFur = function compositeCostumeNeckFur(source, input, output, kind) {
    const body = source.dataset.collarBody,
      points = costumeNeckEdges[body];
    if (!points || body === 'bee') return;
    const original = materialFields.original,
      target = materialFields[kind],
      left = points[0][0],
      right = points.at(-1)[0];
    const isCloth = (r, g, b) => body === 'holiday' ? g > r + 12 || r > g * 1.8 : body === 'christmas' ? g > r + 12 : g - b > 45 && (r - g) / Math.max(1, g - b) < .85;
    for (let x = left; x <= right; x++) {
      let edge = points.at(-1)[1];
      for (let n = 1; n < points.length; n++) if (x <= points[n][0]) {
        const p = points[n - 1],
          q = points[n],
          t = (x - p[0]) / (q[0] - p[0]);
        edge = p[1] + t * (q[1] - p[1]);
        break;
      }
      const fur = [0, 0, 0],
        cloth = [0, 0, 0];
      let nf = 0,
        nc = 0;
      for (let dx = -3; dx <= 3; dx++) for (let dy = 14; dy <= 24; dy++) {
        const f = (Math.round(edge - dy) * W + x + dx) * 4,
          c = (Math.round(edge + dy) * W + x + dx) * 4;
        if (input[f] > input[f + 2] + 12 && !isCloth(input[f], input[f + 1], input[f + 2])) {
          for (let k = 0; k < 3; k++) fur[k] += input[f + k];
          nf++;
        }
        if (isCloth(input[c], input[c + 1], input[c + 2])) {
          for (let k = 0; k < 3; k++) cloth[k] += input[c + k];
          nc++;
        }
      }
      if (!nf || !nc) continue;
      for (let k = 0; k < 3; k++) {
        fur[k] /= nf;
        cloth[k] /= nc;
      }
      let u = 0,
        v = 1,
        det = 0;
      for (const pair of [[0, 1], [0, 2], [1, 2]]) {
        const d = fur[pair[0]] * cloth[pair[1]] - fur[pair[1]] * cloth[pair[0]];
        if (Math.abs(d) > Math.abs(det)) {
          det = d;
          [u, v] = pair;
        }
      }
      if (Math.abs(det) < 700) continue;
      for (let y = Math.floor(edge - 22); y <= Math.ceil(edge + 16); y++) {
        const i = (y * W + x) * 4,
          weight = smooth(left, left + 10, x) * (1 - smooth(right - 10, right, x)) * smooth(edge - 22, edge - 10, y) * (1 - smooth(edge + 8, edge + 16, y));
        if (body === 'raincoat' && x >= 520 && x <= 590 && y >= 752) continue;
        const alpha = Math.max(0, Math.min(1, (input[i + u] * cloth[v] - input[i + v] * cloth[u]) / det));
        const light = fur[0] * .55 + fur[1] * .3 + fur[2] * .15,
          ref = original[i] * .55 + original[i + 1] * .3 + original[i + 2] * .15;
        for (let k = 0; k < 3; k++) {
          let changed = Math.max(0, Math.min(255, input[i + k] + alpha * (light * target[i + k] / Math.max(12, ref) - fur[k])));
          if (body === 'raincoat') {
            const furWeight = smooth(.25, .62, input[i + 2] / Math.max(1, input[i])),
              sourceLight = input[i] * .55 + input[i + 1] * .3 + input[i + 2] * .15;
            changed = input[i + k] * (1 - furWeight) + Math.min(255, sourceLight * target[i + k] / Math.max(12, ref)) * furWeight;
          }
          output[i + k] = Math.round(output[i + k] * (1 - weight) + changed * weight);
        }
      }
    }
    if (body === 'raincoat') compositeRaincoatNeckFur(source, input, output, kind);
  };
  compositeNoseJunction = function compositeNoseJunction(source, input, output, kind) {
    if (!noseJunctionMasks) {
      const p = new Path2D('M539 459 C548 450 565 451 578 456 C584 458 587 462 587 467 C586 470 580 471 576 471 C572 474 568 480 562 484 C557 482 553 477 551 472 C543 472 538 470 538 466 C537 463 538 461 539 459Z');
      const c = newCanvas(),
        g = c.getContext('2d');
      g.fillStyle = g.strokeStyle = 'white';
      g.lineJoin = 'round';
      g.filter = 'blur(1px)';
      g.lineWidth = 8;
      g.fill(p);
      g.stroke(p);
      g.filter = 'none';
      const outer = g.getImageData(0, 0, W, H).data;
      g.clearRect(0, 0, W, H);
      g.fill(p);
      g.globalCompositeOperation = 'destination-out';
      g.lineWidth = 3;
      g.stroke(p);
      noseJunctionMasks = {
        outer,
        core: g.getImageData(0, 0, W, H).data
      };
    }
    const {
        outer,
        core
      } = noseJunctionMasks,
      pink = (460 * W + 562) * 4;
    let field = noseFurFields.get(source);
    const fw = 72,
      fh = 58,
      x0 = 529,
      y0 = 438;
    if (!field) {
      field = new Float32Array(fw * fh * 3);
      const invalid = new Uint8Array(fw * fh);
      for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
        const n = y * fw + x,
          i = ((y0 + y) * W + x0 + x) * 4;
        invalid[n] = outer[i + 3] > 1;
        for (let k = 0; k < 3; k++) field[n * 3 + k] = invalid[n] ? input[(445 * W + 562) * 4 + k] : input[i + k];
      }
      for (let pass = 0; pass < 300; pass++) for (let y = 1; y < fh - 1; y++) for (let x = 1; x < fw - 1; x++) {
        const n = y * fw + x;
        if (invalid[n]) for (let k = 0; k < 3; k++) field[n * 3 + k] = (field[(n - 1) * 3 + k] + field[(n + 1) * 3 + k] + field[(n - fw) * 3 + k] + field[(n + fw) * 3 + k]) * .25;
      }
      noseFurFields.set(source, field);
    }
    for (let y = 444; y < 493; y++) for (let x = 532; x < 598; x++) {
      const i = (y * W + x) * 4,
        w = outer[i + 3] / 255;
      if (!w) continue;
      const n = ((y - y0) * fw + x - x0) * 3,
        fur = [field[n], field[n + 1], field[n + 2]],
        frg = fur[0] - fur[1];
      const skin = Math.max(core[i + 3] / 255, Math.max(0, Math.min(1, (input[i] - input[i + 1] - frg) / Math.max(20, input[pink] - input[pink + 1] - frg))));
      const light = fur[0] * .55 + fur[1] * .3 + fur[2] * .15;
      for (let k = 0; k < 3; k++) {
        const ratio = faceRatio(kind, x, y, k),
          changed = Math.max(0, Math.min(255, input[i + k] + (1 - skin) * (light * ratio - fur[k])));
        output[i + k] = Math.round(output[i + k] * (1 - w) + changed * w);
      }
    }
  };
  clothingMatte = function clothingMatte(body, source) {
    const locked = originalMaterialMasks.get(source.dataset.materialKey);
    if (locked && body) return refineRaincoatCollarMatte(body, source, refineDenimCollarMatte(body, source, Uint8Array.from({
      length: W * H
    }, (_, n) => locked[n * 4 + 1])));
    if (!body || !garmentContours[body]) return null;
    if (clothingMatteCache.has(body)) return clothingMatteCache.get(body);
    const c = newCanvas(),
      ctx = c.getContext('2d'),
      path = new Path2D(garmentContours[body]);
    ctx.fillStyle = 'white';
    ctx.fill(path, 'evenodd');
    ctx.globalCompositeOperation = 'destination-out';
    for (const opening of bodyOpenings[body] || []) ctx.fill(opening);
    const original = ctx.getImageData(0, 0, W, H).data,
      hoodPixels = hoodCoverage(body);
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = 'white';
    ctx.lineWidth = 76;
    ctx.lineJoin = 'round';
    ctx.stroke(path);
    for (const opening of bodyOpenings[body] || []) ctx.stroke(opening);
    const expanded = ctx.getImageData(0, 0, W, H).data;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.stroke(path);
    for (const opening of bodyOpenings[body] || []) ctx.stroke(opening);
    const core = ctx.getImageData(0, 0, W, H).data,
      src = source.getContext('2d').getImageData(0, 0, W, H).data,
      m = new Uint8Array(W * H);
    for (let n = 0; n < m.length; n++) {
      const i = n * 4,
        x = n % W,
        y = Math.floor(n / W),
        hood = hoodPixels && hoodPixels[i + 3] > 0;
      if (!expanded[i + 3] && !hood) continue;
      if (!hood && core[i + 3] === 255 && !(body === 'bee' && Math.floor(n / W) > 1110)) {
        m[n] = 255;
        continue;
      }
      const r = src[i],
        g = src[i + 1],
        b = src[i + 2],
        rg = r - g,
        gb = g - b,
        rb = r - b,
        ratio = rg / Math.max(1, gb);
      let cloth;
      if (body === 'raincoat') cloth = 1 - smooth(.90, 1.10, ratio);else if (body === 'denim') {
        cloth = 1 - smooth(4, 17, rb);
        if (x > 540 && x < 615 && y > 782 && y < 1130) cloth = 1;
        // Gold stitches embedded in blue cloth must retain their material too.
        if (cloth < 1) for (let delta = 2; delta <= 6; delta += 2) {
          const blue = p => src[p + 2] - src[p] > 5 && src[p + 1] > src[p];
          if (blue(i - delta * 4) && blue(i + delta * 4) || blue(i - delta * W * 4) && blue(i + delta * W * 4)) {
            cloth = 1;
            break;
          }
        }
      } else if (body === 'holiday' || body === 'christmas') {
        const green = 1 - smooth(-18, -5, rg),
          yellow = (1 - smooth(.86, 1.07, ratio)) * smooth(28, 55, rb),
          red = smooth(1.8, 2.5, r / Math.max(1, g)) * smooth(.5, .72, b / Math.max(1, g));
        const near = (cx, cy, radius) => (x - cx) ** 2 + (y - cy) ** 2 < radius ** 2;
        const goldArea = body === 'holiday' ? y > 750 : y < 160 || near(472, 201, 45) || near(280, 748, 44) || near(861, 804, 44);
        const redArea = body === 'holiday' ? y > 700 : near(480, 276, 44) || near(251, 848, 44) || near(809, 724, 40);
        cloth = Math.max(green, goldArea ? yellow : 0, redArea ? red : 0);
      } else if (body === 'bee') {
        const yellow = (1 - smooth(.65, .88, ratio)) * smooth(20, 45, rb) * (1 - smooth(.5, .68, b / Math.max(1, r))),
          neutral = (1 - smooth(35, 65, r)) * (1 - smooth(14, 30, rb));
        cloth = Math.max(yellow, neutral);
        const wing = x < 300 && y > 470 && y < 900 || x > 815 && y > 595 && y < 935;
        if (wing) cloth = Math.max(cloth, smooth(.48, .66, b / Math.max(1, r)));
        const lace = x > 250 && x < 850 && y > 695 - .00055 * (x - 560) ** 2 && y < 835;
        if (lace) cloth = 1;
      } else {
        // The full-face ghost has cream fur touching cream fabric. Keep its
        // accepted face opening, but preserve the actual white outer cloth edge.
        cloth = original[i + 3] / 255;
        if (Math.floor(n / W) > 690) cloth = Math.max(cloth, 1 - smooth(27, 52, rb));
      }
      // Hood openings have fine hairs and contact shade far inside the old hit path.
      // Classify the complete source-material junction, never its polygon boundary.
      if (hood) {
        if (body === 'bee') cloth = (1 - smooth(.65, .90, ratio)) * smooth(20, 45, rb) * (1 - smooth(.5, .68, b / Math.max(1, r)));else cloth = 1 - smooth(-18, -5, rg);
      }
      m[n] = Math.round(255 * cloth * (hood ? 1 : expanded[i + 3] / 255));
    }
    refineDenimCollarMatte(body, source, m);
    clothingMatteCache.set(body, m);
    return m;
  };
  eyeNoseGuard = function eyeNoseGuard() {
    if (!featureGuard) {
      const c = newCanvas(),
        g = c.getContext('2d');
      g.fillStyle = 'white';
      g.strokeStyle = 'white';
      g.lineWidth = 4;
      for (const p of [...Object.values(colorEyePaths), colorNosePath]) {
        g.fill(p);
        g.stroke(p);
      }
      featureGuard = g.getImageData(0, 0, W, H).data;
    }
    return featureGuard;
  };
  refineCoatProtection = function refineCoatProtection(body, source, protection) {
    if (!body) return protection;
    const matte = clothingMatte(body, source);
    if (!matte) return protection;
    // Replace only clothing coverage; keep the expression-specific eye/nose
    // protection and its spill map object unchanged.
    const c = newCanvas(),
      ctx = c.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.strokeStyle = 'white';
    ctx.lineWidth = 78;
    ctx.lineJoin = 'round';
    const path = new Path2D(garmentContours[body]);
    ctx.fill(path, 'evenodd');
    ctx.stroke(path);
    for (const opening of bodyOpenings[body] || []) ctx.stroke(opening);
    const area = ctx.getImageData(0, 0, W, H).data,
      hoodPixels = hoodCoverage(body),
      guard = eyeNoseGuard();
    for (let n = 0; n < matte.length; n++) {
      const i = n * 4;
      if ((area[i + 3] || hoodPixels && hoodPixels[i + 3] > 0) && !guard[i + 3]) protection[i + 3] = matte[n];
    }
    return legacyRefineCoatProtection(body, source, protection);
  };
  /* Exposed fur around the legacy ghost's cloth differs from its hit contour. */
  const ghostFurOverrides = new WeakMap();

  /* Rendering mattes are independent of coarse pointer hit contours. Only the
     transition band uses source-material segmentation, so cloth highlights,
     stitching and contact shadows remain original pixels at every coat color. */
  const clothingMatteCache = new Map(),
    hoodCoverageCache = new Map();

  // Only the original denim neck junction is refined. The broad gold-thread
  // neighborhood rule is inappropriate here: it also protects isolated fur hairs.
  const denimNeckEdge = [[275, 688], [300, 692], [340, 705], [380, 718], [420, 728], [460, 738], [500, 746], [530, 750], [545, 754], [565, 772], [585, 780], [605, 769], [625, 754], [650, 750], [700, 740], [750, 725], [800, 708], [835, 692], [850, 690]];

  // Resolve mixed fur/textile pixels, rather than tinting an opaque jagged cutout.
  // Both color bases are sampled from the same original collar column. The blue
  // fabric contribution stays in place; only its cream-fur contribution changes.

  const costumeNeckEdges = {
    raincoat: [[280, 678], [310, 692], [350, 705], [400, 716], [450, 732], [500, 749], [550, 756], [585, 758], [625, 748], [650, 739], [700, 726], [750, 712], [800, 700], [839, 685]],
    holiday: [[270, 666], [300, 679], [350, 696], [400, 710], [450, 721], [485, 725], [520, 738], [550, 740], [568, 743], [600, 733], [640, 724], [690, 719], [740, 708], [790, 699], [834, 686]],
    christmas: [[295, 608], [325, 633], [350, 646], [400, 663], [450, 674], [500, 682], [550, 686], [600, 687], [650, 685], [700, 681], [750, 670], [800, 649], [826, 627]],
    bee: [[295, 605], [325, 628], [350, 642], [400, 660], [450, 674], [500, 684], [550, 691], [600, 692], [650, 689], [700, 682], [750, 670], [800, 643], [827, 622]]
  };
  let noseJunctionMasks = null;
  const noseFurFields = new WeakMap();
  let featureGuard = null;

  // Original authored section: detail-compositing.js
  whiskerZone = function whiskerZone() {
    if (whiskerCorridor) return whiskerCorridor;
    const c = newCanvas(),
      g = c.getContext('2d');
    g.strokeStyle = 'white';
    g.lineWidth = 23;
    g.lineCap = 'round';
    for (const p of ['M168 526 C250 478 348 480 480 500', 'M175 560 C275 512 374 494 490 512', 'M200 626 C280 551 368 530 480 525', 'M245 660 C314 574 390 548 470 532', 'M626 513 C736 500 825 533 929 578', 'M638 528 C736 524 820 553 936 617', 'M644 542 C719 561 794 601 867 674', 'M646 551 C719 597 772 647 808 703']) g.stroke(new Path2D(p));
    whiskerCorridor = g.getImageData(0, 0, W, H).data;
    return whiskerCorridor;
  };
  whiskerMatte = function whiskerMatte(source, pixels) {
    if (whiskerMattes.has(source)) return whiskerMattes.get(source);
    const zone = whiskerZone(),
      matte = new Float32Array(W * H);
    for (let y = 476; y < 710; y++) for (let x = 165; x < 952; x++) {
      const n = y * W + x,
        i = n * 4;
      if (!zone[i + 3]) continue;
      // White whiskers are narrow bright ridges in the original orange sprite.
      // Sample across the ridge, not along it, to separate them from broad fur light.
      const lo = i - 4 * W * 3,
        hi = i + 4 * W * 3;
      const br = (pixels[lo] + pixels[hi]) / 2,
        bg = (pixels[lo + 1] + pixels[hi + 1]) / 2,
        bb = (pixels[lo + 2] + pixels[hi + 2]) / 2;
      const dr = pixels[i] - br,
        dg = pixels[i + 1] - bg,
        db = pixels[i + 2] - bb;
      const contrast = Math.min(dg, db),
        lum = dr * .3 + dg * .5 + db * .2;
      const alpha = Math.max(0, Math.min(.94, (db / Math.max(24, 240 - bb) + dg / Math.max(24, 243 - bg)) / 2));
      matte[n] = alpha * smooth(3, 10, contrast) * smooth(3, 10, lum) * zone[i + 3] / 255;
    }
    // Follow only the six continuous source whiskers. A broad high-pass mask
    // also picks up short fur highlights and produces white speckles on black fur.
    const routes = [[[168, 526], [250, 478], [348, 480], [480, 500]], [[175, 560], [275, 512], [374, 494], [490, 512]], [[200, 626], [280, 551], [368, 530], [480, 525]], [[626, 513], [736, 500], [825, 533], [929, 578]], [[638, 528], [736, 524], [820, 553], [936, 617]], [[644, 542], [719, 561], [794, 601], [867, 674]]];
    const result = new Uint8Array(W * H);
    for (const points of routes) {
      const sampled = [];
      for (let t = 0; t <= 1.0001; t += 1 / 800) {
        const u = 1 - t;
        sampled.push([0, 1].map(k => u * u * u * points[0][k] + 3 * u * u * t * points[1][k] + 3 * u * t * t * points[2][k] + t * t * t * points[3][k]));
      }
      const start = Math.ceil(points[0][0]),
        end = Math.floor(points[3][0]),
        length = end - start + 1,
        radius = 16,
        width = radius * 2 + 1,
        expected = [];
      let at = 0;
      for (let x = start; x <= end; x++) {
        while (at < sampled.length - 2 && sampled[at + 1][0] < x) at++;
        const a = sampled[at],
          b = sampled[at + 1],
          u = (x - a[0]) / (b[0] - a[0]);
        expected.push(a[1] + u * (b[1] - a[1]));
      }
      const parents = new Int16Array(length * width),
        scores = new Float64Array(width);
      scores.fill(-1e9);
      scores[radius] = 0;
      let previous = scores;
      for (let j = 0; j < length; j++) {
        const next = new Float64Array(width);
        next.fill(-1e9);
        const center = Math.round(expected[j]);
        for (let k = 0; k < width; k++) {
          const y = center + k - radius,
            x = start + j,
            a = matte[y * W + x] || 0;
          let best = -1e9,
            from = radius;
          for (let delta = -2; delta <= 2; delta++) {
            const pk = k + delta + (j ? center - Math.round(expected[j - 1]) : 0);
            if (pk < 0 || pk >= width) continue;
            const cost = previous[pk] - .55 * delta * delta;
            if (cost > best) {
              best = cost;
              from = pk;
            }
          }
          next[k] = best + a * 7 - .006 * (k - radius) ** 2;
          parents[j * width + k] = from;
        }
        previous = next;
      }
      let best = 0;
      for (let k = 1; k < width; k++) if (previous[k] > previous[best]) best = k;
      const trace = [];
      for (let j = length - 1; j >= 0; j--) {
        trace[j] = Math.round(expected[j]) + best - radius;
        best = parents[j * width + best];
      }
      // Estimate a subpixel center from the same source strand, then smooth its
      // alpha along that strand. Independent thresholded pixels formed broken,
      // stair-stepped highlights after the underlying fur became black.
      const centers = new Float64Array(length),
        areas = new Float64Array(length);
      for (let j = 0; j < length; j++) {
        const x = start + j,
          y0 = trace[j];
        let sum = 0,
          weighted = 0;
        for (let y = y0 - 2; y <= y0 + 2; y++) {
          const a = matte[y * W + x];
          sum += a;
          weighted += a * y;
        }
        centers[j] = sum > .03 ? weighted / sum : y0;
        areas[j] = sum;
      }
      for (let j = 0; j < length; j++) {
        const x = start + j,
          left = points[0][0] < 500;
        let sum = 0,
          center = 0,
          area = 0;
        for (let dj = -3; dj <= 3; dj++) {
          const k = Math.max(0, Math.min(length - 1, j + dj)),
            weight = Math.exp(-dj * dj / 4.5);
          sum += weight;
          center += centers[k] * weight;
          area += areas[k] * weight;
        }
        // Stay registered to the extracted strand, including the unchanged section
        // across a hood. Limit smoothing to half a source pixel vertically.
        const y0 = Math.max(centers[j] - .5, Math.min(centers[j] + .5, center / sum));
        const endFade = smooth(left ? 0 : 45, left ? 12 : 82, j) * (1 - smooth(length - (left ? 65 : 16), length - 1, j));
        const coverage = Math.min(1.65, area / sum * 1.35) * endFade;
        if (coverage < .01) continue;
        const sigma = .58;
        for (let y = Math.floor(y0 - 3); y <= Math.ceil(y0 + 3); y++) {
          const distance = Math.abs(y - y0),
            a = Math.min(.92, coverage * Math.exp(-distance * distance / (2 * sigma * sigma)) / (sigma * 2.506628));
          const n = y * W + x;
          result[n] = Math.max(result[n], Math.round(255 * a));
        }
      }
    }
    whiskerMattes.set(source, result);
    return result;
  };
  restoreWhiskerHighlights = function restoreWhiskerHighlights(source, original, result, protection) {
    const m = whiskerMatte(source, original),
      snapshot = new Uint8ClampedArray(result);
    for (let y = 476; y < 710; y++) for (let x = 165; x < 952; x++) {
      const n = y * W + x,
        i = n * 4,
        a = m[n] / 255;
      if (a < .015 || protection[i + 3] === 255 || samePixel(original, result, i)) continue;
      const lo = i - 4 * W * 3,
        hi = i + 4 * W * 3;
      for (let k = 0; k < 3; k++) {
        const back = (snapshot[lo + k] + snapshot[hi + k]) / 2,
          ivory = [246, 243, 236][k];
        result[i + k] = Math.max(result[i + k], Math.round(back * (1 - a) + ivory * a));
      }
    }
  };
  cacheRugOcclusion = function cacheRugOcclusion(body, source) {
    const key = body || 'bare';
    if (rugOcclusion.has(key)) return;
    const d = source.getContext('2d').getImageData(0, 0, W, H).data,
      c = newCanvas(),
      g = c.getContext('2d'),
      out = g.createImageData(W, H);
    for (let y = 1060; y < 1240; y++) for (let x = 170; x < 985; x++) {
      const i = (y * W + x) * 4,
        r = d[i],
        b = d[i + 2],
        green = d[i + 1],
        chroma = Math.max(r, green, b) - Math.min(r, green, b),
        light = (r + green + b) / 3;
      // Warm fur / saturated cloth survives; neutral white backdrop is excluded.
      // The original fixed polygon erased visible rug beside the outer hind paws.
      const alpha = Math.max(smooth(15, 28, chroma), 1 - smooth(95, 155, light));
      out.data[i + 3] = Math.round(255 * alpha * (1 - smooth(1230, 1237, y)));
    }
    // The warm-colour gate also catches partially transparent fur fringes.
    // Reserve a narrow inner core, letting the rug continue beneath those hairs.
    // Interior pale-fur islands must remain opaque; erosion applies only to the
    // external fringe, otherwise rug texture can show through the paw itself.
    const outside = new Uint8Array(W * H),
      queue = new Int32Array(W * H);
    let head = 0,
      tail = 0;
    const visit = (x, y) => {
      if (x < 170 || x >= 985 || y < 1060 || y >= 1240) return;
      const n = y * W + x;
      if (outside[n] || out.data[n * 4 + 3] >= 180) return;
      outside[n] = 1;
      queue[tail++] = n;
    };
    for (let x = 170; x < 985; x++) {
      visit(x, 1060);
      visit(x, 1239);
    }
    for (let y = 1060; y < 1240; y++) {
      visit(170, y);
      visit(984, y);
    }
    while (head < tail) {
      const n = queue[head++],
        x = n % W,
        y = Math.floor(n / W);
      visit(x - 1, y);
      visit(x + 1, y);
      visit(x, y - 1);
      visit(x, y + 1);
    }
    for (let y = 1060; y < 1240; y++) for (let x = 170; x < 985; x++) {
      const n = y * W + x;
      if (!outside[n]) out.data[n * 4 + 3] = 255;
    }
    const radius = 4,
      horizontal = new Uint8ClampedArray(W * H),
      inner = g.createImageData(W, H);
    for (let y = 1060; y < 1240; y++) for (let x = 170; x < 985; x++) {
      let a = 255;
      for (let dx = -radius; dx <= radius; dx++) a = Math.min(a, out.data[(y * W + x + dx) * 4 + 3]);
      horizontal[y * W + x] = a;
    }
    for (let y = 1064; y < 1236; y++) for (let x = 174; x < 981; x++) {
      let a = 255;
      for (let dy = -radius; dy <= radius; dy++) a = Math.min(a, horizontal[(y + dy) * W + x]);
      inner.data[(y * W + x) * 4 + 3] = a;
    }
    g.putImageData(inner, 0, 0);
    const soft = newCanvas(),
      sg = soft.getContext('2d');
    sg.filter = 'blur(1px)';
    sg.drawImage(c, 0, 0);
    rugOcclusion.set(key, soft);
  };
  /* R11: source-registered whisker highlights and garment-specific rug occlusion.
     R17 keeps source-registered strand positions and regularizes subpixel coverage.
     Original sources and fully protected hood pixels remain unchanged. */
  const whiskerMattes = new WeakMap(),
    rugOcclusion = new Map();
  let whiskerCorridor = null;

  // Original authored section: game-colors.js
  remember = function remember(map, key, value, limit = 8) {
    map.delete(key);
    map.set(key, value);
    while (map.size > limit) map.delete(map.keys().next().value);
    return value;
  };
  prepareColorField = function prepareColorField(kind) {
    if (materialFields[kind]) return Promise.resolve();
    if (colorFieldJobs.has(kind)) return colorFieldJobs.get(kind);
    const job = (async () => {
      const variant = COAT_BY_ID.get(kind),
        im = await loadImage(kind === 'original' ? ASSET + 'coco-approved.webp' : 'ai-reference/' + variant.source);
      if (kind === 'original') prepareEyeContours(im);
      const c = newCanvas(),
        ctx = c.getContext('2d');
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, W, H);
      ctx.filter = 'blur(5px)';
      ctx.drawImage(im, 0, 0);
      materialFields[kind] = ctx.getImageData(0, 0, W, H).data;
    })().catch(error => {
      colorFieldJobs.delete(kind);
      throw error;
    });
    colorFieldJobs.set(kind, job);
    return job;
  };
  prepareMaterialMask = function prepareMaterialMask(key) {
    if (originalMaterialMasks.has(key)) return Promise.resolve();
    if (materialMaskJobs.has(key)) return materialMaskJobs.get(key);
    const job = loadImage(ASSET + 'material-' + key + '.webp').then(im => {
      const c = newCanvas(),
        g = c.getContext('2d');
      g.drawImage(im, 0, 0);
      originalMaterialMasks.set(key, g.getImageData(0, 0, W, H).data);
    }).catch(error => {
      materialMaskJobs.delete(key);
      throw error;
    });
    materialMaskJobs.set(key, job);
    return job;
  };
  prepareColorAssets = async function prepareColorAssets(kind, body) {
    await Promise.all([prepareColorField('original'), prepareColorField(kind), prepareMaterialMask(body || 'bare')]);
    prepareFaceColorFields([kind]);
  };
  rawCat = async function rawCat(current, pose) {
    const key = (current.body || 'bare') + '|' + pose.expression;
    if (rawFrames.has(key)) return rawFrames.get(key);
    const job = (async () => {
      const body = byId.get(current.body),
        base = await loadImage(baseSource(current)),
        c = newCanvas(),
        ctx = c.getContext('2d');
      ctx.drawImage(base, 0, 0, W, H);
      if (body?.garment || body?.patch) paintGarment(ctx, body, base, await loadImage(ASSET + (body.garment || body.patch)), body.garment ? await loadImage(ASSET + 'coco-fitted-denim.webp') : null);
      c.dataset.collarBody = current.body || 'bare';
      cacheRugOcclusion(current.body, c);
      if (pose.expression !== 'neutral') {
        prepareEyeContours(await loadImage(ASSET + 'coco-approved.webp'));
        paintFace(ctx, pose, await loadImage(ASSET + FACE), body, await loadImage(ASSET + LEFT_FACE));
      }
      c.dataset.materialKey = current.body || 'bare';
      return c;
    })();
    remember(rawFrames, key, job, 5);
    return job;
  };
  composeCat = async function composeCat(current, pose, currentCoat, isCurrent = () => true) {
    current = validate(current);
    const raw = await rawCat(current, pose);
    if (!isCurrent()) return null;
    let colored = raw;
    if (currentCoat !== 'original') {
      await prepareColorAssets(currentCoat, current.body);
      if (!isCurrent()) return null;
      const key = (current.body || 'bare') + '|' + pose.expression + '|' + currentCoat;
      if (coatFrames.has(key)) colored = remember(coatFrames, key, coatFrames.get(key));else {
        const naked = {
          body: current.body,
          hat: null,
          glasses: null
        };
        const p = COAT_BY_ID.get(currentCoat).featureMatte === 'r3' ? makeProtectionBefore(naked, pose.expression, raw) : makeProtection(naked, pose.expression, raw);
        const protection = refineCoatProtection(current.body, raw, p);
        colored = remember(coatFrames, key, recolor(raw, protection, currentCoat).canvas);
      }
    }
    await prepareMaterialMask(current.body || 'bare');
    const foreground = liftWhiteBackdrop(colored, originalMaterialMasks.get(current.body || 'bare'), raw, current.body || 'bare');
    const c = newCanvas(),
      ctx = c.getContext('2d');
    if (current.outer === 'sheet') {
      // Full-cover sheet: reveal only the original face through its apertures,
      // the tail corridor and the lower paws. Covered cheek whiskers must not
      // protrude beyond the newly straightened left fabric silhouette.
      ctx.save();
      ctx.beginPath();
      ctx.rect(380, 340, 380, 260);
      ctx.rect(885, 450, 260, H - 450);
      ctx.rect(0, 900, W, H - 900);
      ctx.clip();
      ctx.drawImage(foreground, 0, 0);
      ctx.restore();
    } else ctx.drawImage(foreground, 0, 0);
    if (current.outer) {
      const overlay = await loadImage(ASSET + (current.outer === 'sheet' ? 'sheet-overlay-r9.webp' : 'paper-overlay-r10.webp'));
      if (current.outer === 'sheet') {
        // A narrow contact shadow belongs on the paws beneath the hem, not on the floor.
        ctx.save();
        ctx.beginPath();
        ctx.rect(250, 1035, 650, 185);
        ctx.clip();
        ctx.shadowColor = 'rgba(58,46,38,.18)';
        ctx.shadowBlur = 7;
        ctx.shadowOffsetY = 4;
        ctx.drawImage(overlay, 0, 0);
        ctx.restore();
      }
      ctx.drawImage(overlay, 0, 0);
      if (!accessoryHits.has(current.outer)) {
        const a = newCanvas(),
          ac = a.getContext('2d');
        ac.drawImage(overlay, 0, 0);
        const pixels = ac.getImageData(0, 0, W, H).data;
        accessoryHits.set(current.outer, Uint8Array.from({
          length: W * H
        }, (_, n) => pixels[n * 4 + 3]));
      }
    }
    const hat = byId.get(current.hat);
    if (hat) {
      const im = await loadImage(accessorySource(hat));
      paintHat(ctx, hat, foreground, im);
      prepareAccessoryHit(hat, im);
    }
    const glasses = byId.get(current.glasses);
    if (glasses) {
      const im = await loadImage(accessorySource(glasses));
      paintAccessory(ctx, glasses, im);
      prepareAccessoryHit(glasses, im);
    }
    return c;
  };
  makeCoatSwatch = function makeCoatSwatch(id) {
    const im = new Image();
    im.className = 'coat-swatch';
    im.src = assetPath('cache/coat-swatch-' + id + '.webp');
    im.alt = '';
    im.draggable = false;
    im.decoding = 'async';
    return im;
  };
  renderCoats = function renderCoats(selected = coat) {
    const root = $('#coats');
    if (!root.children.length) for (const id of coatOrder) {
      const v = COAT_BY_ID.get(id),
        b = document.createElement('button');
      b.type = 'button';
      b.className = 'coat-choice';
      b.dataset.coat = id;
      b.setAttribute('aria-label', v.name);
      b.title = v.name;
      b.append(makeCoatSwatch(id));
      b.onclick = () => {
        if (!exporting) commit({
          ...outfit
        }, null, id);
      };
      root.append(b);
    }
    for (const b of root.children) b.setAttribute('aria-pressed', String(b.dataset.coat === selected));
  };
  savePetName = function savePetName(finalize = true) {
    petName = petField.value.trim().slice(0, 24);
    if (finalize) petField.value = petName;
    petField.title = petName;
    const parts = (stage.getAttribute('aria-label') || '').split(' · ');
    if (parts.length > 1) {
      parts[0] = petName || "あなたの猫";
      stage.setAttribute('aria-label', parts.join(' · '));
    }
  };
  resetPetName = function resetPetName() {
    petField.value = '';
    nameBeforeEdit = '';
    savePetName();
  };
  const originalMaterialMasks = new Map();
  /* R6 integrates the accepted R5 coat compositor. No generated reference replaces geometry. */
  const coatFrames = new Map(),
    rawFrames = new Map();

  // Load only the selected material; parallel requests share in-flight work.
  const colorFieldJobs = new Map(),
    materialMaskJobs = new Map();
  const coatOrder = ['original', 'black', 'cow', 'shorthair', 'tabby', 'calico', 'siamese'];
  // Independently AI-generated fur textures; no cat-body crops or anatomy.

  const petField = $('#petName');
  petField.value = petName;
  let nameBeforeEdit = petName;

  // A name belongs to this play session, never to a saved wardrobe.

  petField.addEventListener('focus', () => {
    nameBeforeEdit = petField.value;
  });
  petField.addEventListener('input', e => {
    if (!e.isComposing) savePetName(false);
  });
  petField.addEventListener('compositionend', () => savePetName(false));
  petField.addEventListener('change', () => savePetName());
  petField.addEventListener('blur', () => savePetName());
  petField.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      savePetName();
      petField.blur();
    }
    if (e.key === 'Escape') {
      petField.value = nameBeforeEdit;
      savePetName();
      petField.blur();
    }
  });

  // Original authored section: transparent-cat.js
  cleanPaperEdge = function cleanPaperEdge(image) {
    const c = newCanvas(),
      g = c.getContext('2d');
    g.drawImage(image, 0, 0);
    const im = g.getImageData(0, 0, W, H),
      d = im.data,
      raw = new Uint8ClampedArray(d),
      n = W * H;
    const depth = new Uint8Array(n),
      near = new Int32Array(n),
      reach = new Uint16Array(n);
    near.fill(-1);
    reach.fill(65535);
    for (let p = 0; p < n; p++) depth[p] = raw[p * 4 + 3] < 8 ? 0 : 32;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = y * W + x;
      if (depth[p]) depth[p] = Math.min(depth[p], x ? depth[p - 1] + 1 : 1, y ? depth[p - W] + 1 : 1);
    }
    for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
      const p = y * W + x;
      if (depth[p]) depth[p] = Math.min(depth[p], x < W - 1 ? depth[p + 1] + 1 : 1, y < H - 1 ? depth[p + W] + 1 : 1);
    }
    for (let p = 0; p < n; p++) {
      const i = p * 4;
      if (depth[p] >= 18 && raw[i + 3] > 248 && raw[i] - raw[i + 2] > 38) {
        near[p] = p;
        reach[p] = 0;
      }
    }
    const inherit = (p, q) => {
      if (near[q] >= 0 && reach[q] + 1 < reach[p]) {
        near[p] = near[q];
        reach[p] = reach[q] + 1;
      }
    };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = y * W + x;
      if (x) inherit(p, p - 1);
      if (y) inherit(p, p - W);
    }
    for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
      const p = y * W + x;
      if (x < W - 1) inherit(p, p + 1);
      if (y < H - 1) inherit(p, p + W);
    }
    for (let p = 0; p < n; p++) {
      const i = p * 4,
        ref = near[p] * 4;
      if (!raw[i + 3] || depth[p] >= 18 || ref < 0) continue;
      let dot = 0,
        norm = 0;
      for (let k = 0; k < 3; k++) {
        const delta = 255 - raw[ref + k];
        dot += (255 - raw[i + k]) * delta;
        norm += delta * delta;
      }
      const a = norm > 25 ? Math.max(0, Math.min(1, dot / norm)) : 1;
      // Only white-contaminated boundary pixels need matte removal.
      if (a > .985) continue;
      d[i + 3] = Math.round(raw[i + 3] * a);
      if (a < .025) {
        d[i + 3] = 0;
        continue;
      }
      // The source folds vary in color. Project the recovered luminance onto
      // nearby real paper color instead of amplifying channel noise into orange
      // specks in very transparent pixels.
      const light = (raw[i] + raw[i + 1] + raw[i + 2]) / 3,
        refLight = (raw[ref] + raw[ref + 1] + raw[ref + 2]) / 3;
      const gain = Math.max(.9, Math.min(1.1, (light - 255 * (1 - a)) / a / Math.max(1, refLight)));
      for (let k = 0; k < 3; k++) d[i + k] = Math.round(raw[ref + k] * gain);
    }
    g.putImageData(im, 0, 0);
    return c;
  };
  paperOverlay = function paperOverlay() {
    return paperOverlayPending ||= loadImage(ASSET + 'paper-overlay-r10.webp').then(cleanPaperEdge).catch(e => {
      paperOverlayPending = null;
      throw e;
    });
  };
  transparentBody = async function transparentBody(kind, expression) {
    const key = kind + '|' + expression;
    if (transparentBodies.has(key)) return remember(transparentBodies, key, transparentBodies.get(key), 8);
    const job = (async () => {
      const image = await loadImage(ASSET + 'orange-ai-transparent-q92.webp'),
        c = newCanvas(),
        g = c.getContext('2d'),
        t = transparentCatRegistration;
      g.drawImage(image, t.x, t.y, image.naturalWidth * t.scale, image.naturalHeight * t.scale);
      c.dataset.materialKey = 'transparent';
      if (expression !== 'neutral') {
        prepareEyeContours(await loadImage(ASSET + 'coco-approved.webp'));
        paintFace(g, {
          expression
        }, await loadImage(ASSET + FACE), null, await loadImage(ASSET + LEFT_FACE));
      }
      if (kind === 'original') return c;
      await prepareColorAssets(kind, null);
      const protection = COAT_BY_ID.get(kind).featureMatte === 'r3' ? makeProtectionBefore({}, expression, c) : makeProtection({}, expression, c);
      const colored = recolor(c, protection, kind).canvas;
      extendTransparentFurColor(c, colored, kind, protection);
      cleanTransparentFurColor(c, colored, protection);
      return colored;
    })().catch(error => {
      transparentBodies.delete(key);
      throw error;
    });
    return remember(transparentBodies, key, job, 8);
  };
  transparentGarment = async function transparentGarment(id) {
    if (transparentGarments.has(id)) return transparentGarments.get(id);
    const job = (async () => {
      await prepareMaterialMask(id);
      const state = {
          body: id,
          hat: null,
          glasses: null,
          outer: null
        },
        raw = await rawCat(state, {
          expression: 'neutral'
        });
      const foreground = liftWhiteBackdrop(raw, originalMaterialMasks.get(id), raw, id);
      const matte = clothingMatte(id, raw),
        c = newCanvas(),
        g = c.getContext('2d');
      g.drawImage(foreground, 0, 0);
      // The stored cape trimap has tiny gaps at red yarn boundaries. Recover
      // saturated red fabric only within two pixels of already accepted cloth;
      // use the original RGB, without expanding into orange fur or repainting it.
      if (id === 'holiday') {
        const rgb = raw.getContext('2d').getImageData(0, 0, W, H).data,
          prior = new Uint8Array(matte);
        for (let y = 690; y < 980; y++) for (let x = 160; x < 930; x++) {
          const p = y * W + x,
            i = p * 4,
            r = rgb[i],
            green = rgb[i + 1],
            blue = rgb[i + 2];
          if (prior[p] >= 255 || r < 60 || r < 3 * green || r < 3 * blue) continue;
          let adjacent = false;
          for (let dy = -2; dy <= 2 && !adjacent; dy++) for (let dx = -2; dx <= 2; dx++) if (prior[p + dy * W + dx] > 248) {
            adjacent = true;
            break;
          }
          if (adjacent) matte[p] = 255;
        }
        // Close sub-five-pixel trimap seams between adjacent knitted pieces.
        // This preserves the source contact shadow instead of revealing new fur.
        const wide = new Uint8Array(matte);
        for (let y = 688; y < 982; y++) for (let x = 158; x < 932; x++) {
          const p = y * W + x;
          let a = 0;
          for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) a = Math.max(a, matte[p + dy * W + dx]);
          wide[p] = a;
        }
        for (let y = 690; y < 980; y++) for (let x = 160; x < 930; x++) {
          const p = y * W + x;
          let a = 255;
          for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) a = Math.min(a, wide[p + dy * W + dx]);
          matte[p] = Math.max(matte[p], a);
        }
      }
      const envelope = newCanvas(),
        eg = envelope.getContext('2d'),
        path = new Path2D(garmentContours[id]);
      eg.fillStyle = eg.strokeStyle = 'white';
      eg.lineWidth = 96;
      eg.lineJoin = 'round';
      eg.fill(path, 'evenodd');
      eg.stroke(path);
      const bounds = eg.getImageData(0, 0, W, H).data;
      const pixels = g.getImageData(0, 0, W, H),
        source = new Uint8ClampedArray(pixels.data),
        visibility = newCanvas(),
        vg = visibility.getContext('2d'),
        mask = vg.createImageData(W, H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const n = y * W + x,
          i = n * 4;
        pixels.data[i + 3] = Math.round(source[i + 3] * matte[n] * bounds[i + 3] / 65025);
        if (id === 'bee' && x > 976 && y > 540 && y < 710) {
          const wingEdge = 610 + (x - 985) * .9;
          const exposedTail = smooth(976, 986, x) * (1 - smooth(wingEdge - 2, wingEdge + 2, y));
          pixels.data[i + 3] = Math.round(pixels.data[i + 3] * (1 - exposedTail));
        }
        // The fitted hood's actual silhouette is the occluding envelope. Its
        // face opening and visible ears stay in the mask, so the selected cat's
        // face remains intact while covered cheek hairs no longer protrude.
        const hood = id === 'bee' || id === 'christmas';
        const head = hood ? (1 - smooth(690, 730, y)) * (1 - smooth(865, 895, x)) : 0;
        const torso = smooth(680, 720, y) * (1 - smooth(1115, 1160, y)) * (1 - smooth(850, 890, x));
        const weight = Math.max(head, torso);
        mask.data[i + 3] = Math.round(255 * (1 - weight) + source[i + 3] * weight);
      }
      g.putImageData(pixels, 0, 0);
      vg.putImageData(mask, 0, 0);
      return {
        layer: c,
        visibility
      };
    })().catch(error => {
      transparentGarments.delete(id);
      throw error;
    });
    transparentGarments.set(id, job);
    return job;
  };
  extendTransparentFurColor = function extendTransparentFurColor(source, colored, kind, protection) {
    const matte = originalMaterialMasks.get('bare');
    if (!transparentFurReferences) {
      const near = new Int32Array(W * H),
        reach = new Uint16Array(W * H);
      near.fill(-1);
      reach.fill(65535);
      for (let n = 0; n < near.length; n++) if (matte[n * 4] > 240) {
        near[n] = n;
        reach[n] = 0;
      }
      const inherit = (i, j) => {
        if (near[j] >= 0 && reach[j] + 1 < reach[i]) {
          reach[i] = reach[j] + 1;
          near[i] = near[j];
        }
      };
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const n = y * W + x;
        if (x) inherit(n, n - 1);
        if (y) inherit(n, n - W);
      }
      for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
        const n = y * W + x;
        if (x < W - 1) inherit(n, n + 1);
        if (y < H - 1) inherit(n, n + W);
      }
      transparentFurReferences = near;
    }
    const raw = source.getContext('2d').getImageData(0, 0, W, H).data,
      g = colored.getContext('2d'),
      out = g.getImageData(0, 0, W, H),
      d = out.data,
      original = materialFields.original,
      target = materialFields[kind];
    // The new tail tip extends slightly below the former white-backed tail.
    // Extend its existing color field into this newly visible fur; do not let
    // the old reference's white background become a cream streak on black fur.
    for (let y = 400; y < 1260; y++) for (let x = 120; x < W; x++) {
      if (x > 330 && x < 800 && y < 1130) continue;
      const n = y * W + x,
        i = n * 4,
        r = transparentFurReferences[n] * 4;
      if (!raw[i + 3] || r < 0 || matte[i] >= 240) continue;
      const weight = (1 - smooth(80, 240, matte[i])) * (1 - protection[i + 3] / 255),
        light = raw[i] * .55 + raw[i + 1] * .3 + raw[i + 2] * .15,
        ref = original[r] * .55 + original[r + 1] * .3 + original[r + 2] * .15;
      for (let k = 0; k < 3; k++) d[i + k] = Math.round(d[i + k] * (1 - weight) + Math.min(255, light * target[r + k] / Math.max(12, ref)) * weight);
    }
    g.putImageData(out, 0, 0);
  };
  cleanTransparentFurColor = function cleanTransparentFurColor(source, colored, protection) {
    const input = source.getContext('2d').getImageData(0, 0, W, H).data;
    if (!transparentEdgeGeometry) {
      const count = W * H,
        depth = new Uint8Array(count),
        referenceDepth = new Uint8Array(count),
        matte = originalMaterialMasks.get('bare');
      for (let p = 0; p < count; p++) {
        depth[p] = input[p * 4 + 3] > 224 ? 64 : 0;
        referenceDepth[p] = matte[p * 4] > 240 ? 64 : 0;
      }
      function distance(a) {
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const p = y * W + x;
          if (a[p]) a[p] = Math.min(a[p], x ? a[p - 1] + 1 : 1, y ? a[p - W] + 1 : 1);
        }
        for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
          const p = y * W + x;
          if (a[p]) a[p] = Math.min(a[p], x < W - 1 ? a[p + 1] + 1 : 1, y < H - 1 ? a[p + W] + 1 : 1);
        }
      }
      distance(depth);
      distance(referenceDepth);
      const near = new Int32Array(count),
        reach = new Uint16Array(count);
      near.fill(-1);
      reach.fill(65535);
      for (let p = 0; p < count; p++) if (depth[p] >= 24 && referenceDepth[p] >= 24) {
        near[p] = p;
        reach[p] = 0;
      }
      const inherit = (p, q) => {
        if (near[q] >= 0 && reach[q] + 1 < reach[p]) {
          near[p] = near[q];
          reach[p] = reach[q] + 1;
        }
      };
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const p = y * W + x;
        if (x) inherit(p, p - 1);
        if (y) inherit(p, p - W);
      }
      for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
        const p = y * W + x;
        if (x < W - 1) inherit(p, p + 1);
        if (y < H - 1) inherit(p, p + W);
      }
      transparentEdgeGeometry = {
        depth,
        near,
        reach
      };
    }
    const {
        depth,
        near,
        reach
      } = transparentEdgeGeometry,
      g = colored.getContext('2d'),
      im = g.getImageData(0, 0, W, H),
      d = im.data,
      prior = new Uint8ClampedArray(d);
    for (let y = 200; y < 1280; y++) for (let x = 100; x < W; x++) {
      const p = y * W + x,
        i = p * 4,
        ref = near[p] * 4;
      if (!input[i + 3] || depth[p] >= 24 || ref < 0 || protection[i + 3] > 248) continue;
      // Isolated long whiskers keep their original strand color and alpha.
      if (y > 390 && y < 680 && reach[p] > 42) continue;
      const light = input[i] * .55 + input[i + 1] * .3 + input[i + 2] * .15;
      const referenceLight = input[ref] * .55 + input[ref + 1] * .3 + input[ref + 2] * .15;
      const weight = (1 - smooth(4, 24, depth[p])) * (1 - protection[i + 3] / 255);
      for (let k = 0; k < 3; k++) {
        const clean = Math.min(255, light * prior[ref + k] / Math.max(12, referenceLight));
        d[i + k] = Math.round(prior[i + k] * (1 - weight) + clean * weight);
      }
    }
    g.putImageData(im, 0, 0);
  };
  /* R33: the user-selected R32 transparent sprite, kept at its measured uniform
     registration. Clothes retain their source colors and receive a separate
     body-visibility mask. No source sprite is repainted or locally warped. */
  const transparentCatRegistration = {
    scale: 0.9440814489791046,
    x: 85.87243390182482,
    y: 0.869937230894891
  };
  const transparentBodies = new Map(),
    transparentGarments = new Map();
  const legacyComposeCat = composeCat;
  let paperOverlayPending = null;
  // Remove the white source backdrop still baked into the paper's outer rim.
  // Work only within a narrow alpha-boundary band; paper texture and folds in
  // the interior are unchanged. This also covers the three cutout boundaries.

  composeCat = async function (current, pose, currentCoat, isCurrent = () => true) {
    current = validate(current);
    const [body, garment] = await Promise.all([transparentBody(currentCoat, pose.expression), current.body ? transparentGarment(current.body) : null]);
    if (!isCurrent()) return null;
    const foreground = newCanvas(),
      fg = foreground.getContext('2d');
    fg.drawImage(body, 0, 0);
    if (garment) {
      fg.globalCompositeOperation = 'destination-in';
      fg.drawImage(garment.visibility, 0, 0);
      fg.globalCompositeOperation = 'source-over';
      fg.drawImage(garment.layer, 0, 0);
    }
    const c = newCanvas(),
      g = c.getContext('2d');
    if (current.outer === 'sheet') {
      g.save();
      g.beginPath();
      g.rect(380, 340, 380, 260);
      g.rect(885, 450, 260, H - 450);
      g.rect(0, 900, W, H - 900);
      g.clip();
      g.drawImage(foreground, 0, 0);
      g.restore();
    } else g.drawImage(foreground, 0, 0);
    if (current.outer) {
      const overlay = current.outer === 'paper' ? await paperOverlay() : await loadImage(ASSET + 'sheet-overlay-r9.webp');
      if (current.outer === 'sheet') {
        g.save();
        g.beginPath();
        g.rect(250, 1035, 650, 185);
        g.clip();
        g.shadowColor = 'rgba(58,46,38,.18)';
        g.shadowBlur = 7;
        g.shadowOffsetY = 4;
        g.drawImage(overlay, 0, 0);
        g.restore();
      }
      g.drawImage(overlay, 0, 0);
      if (!accessoryHits.has(current.outer)) {
        const a = newCanvas(),
          ag = a.getContext('2d');
        ag.drawImage(overlay, 0, 0);
        const pixels = ag.getImageData(0, 0, W, H).data;
        accessoryHits.set(current.outer, Uint8Array.from({
          length: W * H
        }, (_, n) => pixels[n * 4 + 3]));
      }
    }
    const hat = byId.get(current.hat);
    if (hat) {
      const im = await loadImage(accessorySource(hat));
      paintHat(g, hat, foreground, im);
      prepareAccessoryHit(hat, im);
    }
    const glasses = byId.get(current.glasses);
    if (glasses) {
      const im = await loadImage(accessorySource(glasses));
      paintAccessory(g, glasses, im);
      prepareAccessoryHit(glasses, im);
    }
    return isCurrent() ? c : null;
  };
  // The transparent sprite naturally occludes the separate rug. Removing rug
  // pixels with the former white-background cat silhouette leaves small holes.
  paintRug = function () {
    if (!rugSource) return;
    const g = $('#ground').getContext('2d');
    g.clearRect(0, 0, W, H);
    g.drawImage(rugSource, 0, 0);
  };
  // Live Feed examples already share composeCat; do not warm obsolete cat PNGs.
  warmStandby = function () {
    preparePlayAssets().catch(() => {});
  };

  // Preserve the selected sprite's own strand luminance under recoloring.
  // The old source's traced highlights do not match the new whisker geometry.
  const legacyRestoreWhiskers = restoreWhiskerHighlights;
  restoreWhiskerHighlights = function (source, original, result, protection) {
    if (source.dataset.materialKey !== 'transparent') legacyRestoreWhiskers(source, original, result, protection);
  };
  let transparentFurReferences = null;
  let transparentEdgeGeometry = null;
  KittenSound.setEnabled(cfg.SOUND_ENABLED);
  for (const ready of readyCallbacks) ready();
  return () => {
    stopStandby();
    KittenSound.stop();
    finishDrag(true);
    freezeFade();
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
  "paths": ["./assets/ai-reference/black-ai.webp", "./assets/ai-reference/calico-ai.webp", "./assets/ai-reference/cow-ai.webp", "./assets/ai-reference/shorthair-classic-r6.webp", "./assets/ai-reference/siamese-ai.webp", "./assets/ai-reference/tabby-mackerel-r6.webp", "./assets/alien-repair-v11.webp", "./assets/antlers-repair-v11.webp", "./assets/audio/meow-answer.m4a", "./assets/audio/meow-black.m4a", "./assets/audio/meow-cow.m4a", "./assets/audio/meow-siamese.m4a", "./assets/audio/meow-small.m4a", "./assets/audio/meow-tabby.m4a", "./assets/audio/meow.m4a", "./assets/bee-fitted-v10.webp", "./assets/bunny-ears-v12.webp", "./assets/cache/coat-swatch-black.webp", "./assets/cache/coat-swatch-calico.webp", "./assets/cache/coat-swatch-cow.webp", "./assets/cache/coat-swatch-original.webp", "./assets/cache/coat-swatch-shorthair.webp", "./assets/cache/coat-swatch-siamese.webp", "./assets/cache/coat-swatch-tabby.webp", "./assets/cache/thumb-alien.webp", "./assets/cache/thumb-antlers.webp", "./assets/cache/thumb-bee.webp", "./assets/cache/thumb-bunny.webp", "./assets/cache/thumb-christmas.webp", "./assets/cache/thumb-denim.webp", "./assets/cache/thumb-holiday.webp", "./assets/cache/thumb-paper.webp", "./assets/cache/thumb-pumpkin.webp", "./assets/cache/thumb-raincoat.webp", "./assets/cache/thumb-sheet.webp", "./assets/cache/thumb-tree.webp", "./assets/cache/thumb-witch.webp", "./assets/christmas-hood-v13.webp", "./assets/coco-approved.webp", "./assets/coco-face-closed-v12.webp", "./assets/coco-fitted-denim.webp", "./assets/coco-fitted-raincoat-v4.webp", "./assets/coco-left-wink-v14.webp", "./assets/denim-repair-v11.webp", "./assets/foil-hat-original.webp", "./assets/fonts/candidate-E.woff2", "./assets/holiday-repair-v11.webp", "./assets/ivory-rug-r1.webp", "./assets/material-bare.webp", "./assets/material-bee.webp", "./assets/material-christmas.webp", "./assets/material-denim.webp", "./assets/material-holiday.webp", "./assets/material-raincoat.webp", "./assets/orange-ai-transparent-q92.webp", "./assets/paper-overlay-r10.webp", "./assets/pumpkin-repair-v11.webp", "./assets/sheet-overlay-r9.webp", "./assets/tree-rim-v10.webp", "./assets/witch_hat-v10.webp"],
  "image_ids": ["IMG_AI_REFERENCE_BLACK_AI_WEBP", "IMG_AI_REFERENCE_CALICO_AI_WEBP", "IMG_AI_REFERENCE_COW_AI_WEBP", "IMG_AI_REFERENCE_SHORTHAIR_CLASSIC_R6_WEBP", "IMG_AI_REFERENCE_SIAMESE_AI_WEBP", "IMG_AI_REFERENCE_TABBY_MACKEREL_R6_WEBP", "IMG_ALIEN_REPAIR_V11_WEBP", "IMG_ANTLERS_REPAIR_V11_WEBP", "IMG_BEE_FITTED_V10_WEBP", "IMG_BUNNY_EARS_V12_WEBP", "IMG_CACHE_COAT_SWATCH_BLACK_WEBP", "IMG_CACHE_COAT_SWATCH_CALICO_WEBP", "IMG_CACHE_COAT_SWATCH_COW_WEBP", "IMG_CACHE_COAT_SWATCH_ORIGINAL_WEBP", "IMG_CACHE_COAT_SWATCH_SHORTHAIR_WEBP", "IMG_CACHE_COAT_SWATCH_SIAMESE_WEBP", "IMG_CACHE_COAT_SWATCH_TABBY_WEBP", "IMG_CACHE_THUMB_ALIEN_WEBP", "IMG_CACHE_THUMB_ANTLERS_WEBP", "IMG_CACHE_THUMB_BEE_WEBP", "IMG_CACHE_THUMB_BUNNY_WEBP", "IMG_CACHE_THUMB_CHRISTMAS_WEBP", "IMG_CACHE_THUMB_DENIM_WEBP", "IMG_CACHE_THUMB_HOLIDAY_WEBP", "IMG_CACHE_THUMB_PAPER_WEBP", "IMG_CACHE_THUMB_PUMPKIN_WEBP", "IMG_CACHE_THUMB_RAINCOAT_WEBP", "IMG_CACHE_THUMB_SHEET_WEBP", "IMG_CACHE_THUMB_TREE_WEBP", "IMG_CACHE_THUMB_WITCH_WEBP", "IMG_CHRISTMAS_HOOD_V13_WEBP", "IMG_COCO_APPROVED_WEBP", "IMG_COCO_FACE_CLOSED_V12_WEBP", "IMG_COCO_FITTED_DENIM_WEBP", "IMG_COCO_FITTED_RAINCOAT_V4_WEBP", "IMG_COCO_LEFT_WINK_V14_WEBP", "IMG_DENIM_REPAIR_V11_WEBP", "IMG_FOIL_HAT_ORIGINAL_WEBP", "IMG_HOLIDAY_REPAIR_V11_WEBP", "IMG_IVORY_RUG_R1_WEBP", "IMG_MATERIAL_BARE_WEBP", "IMG_MATERIAL_BEE_WEBP", "IMG_MATERIAL_CHRISTMAS_WEBP", "IMG_MATERIAL_DENIM_WEBP", "IMG_MATERIAL_HOLIDAY_WEBP", "IMG_MATERIAL_RAINCOAT_WEBP", "IMG_ORANGE_AI_TRANSPARENT_Q92_WEBP", "IMG_PAPER_OVERLAY_R10_WEBP", "IMG_PUMPKIN_REPAIR_V11_WEBP", "IMG_SHEET_OVERLAY_R9_WEBP", "IMG_TREE_RIM_V10_WEBP", "IMG_WITCH_HAT_V10_WEBP"]
};
void EXTRA_ASSET_REFS;

// Bundled Japanese glyph fallback is part of editable game source.
{
  const css = document.createElement("style");
  css.textContent = "@font-face{font-family:FloraJP;src:url(\"./assets/flora-jp.woff\");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}body,button,input,textarea,select,h1,h2,h3{font-family:FloraJP,system-ui,sans-serif}html[lang=ja]{line-break:strict}";
  document.head.appendChild(css);
}
document.documentElement.lang = "ja";
