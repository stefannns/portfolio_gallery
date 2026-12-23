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

document.documentElement.lang = 'ja';
import React, { useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';

// 06A Keychain DIY. Approved R33 artwork/geometry/light; R43 staggered optical sparkles on hardware and glossy surfaces; approved R41 motion preserved.
// All business logic, styles and scene metadata are readable source in this file.
const DEFAULT_ASSETS = {
  "ring": "./assets/ring.webp",
  "candy-courage": "./assets/candy-courage.webp",
  "crystal-star-strand": "./assets/crystal-star-strand.webp",
  "glass-pink-star": "./assets/glass-pink-star.webp",
  "decor-black-pony": "./assets/decor-black-pony.webp",
  "glass-glove": "./assets/glass-glove.webp",
  "kpop-pegasus": "./assets/kpop-pegasus.webp",
  "candy-sd": "./assets/candy-sd.webp",
  "fur-sanitizer": "./assets/fur-sanitizer.webp",
  "refined-lipstick": "./assets/refined-lipstick.webp",
  "liquid-campus": "./assets/liquid-campus.webp",
  "handle-comb": "./assets/handle-comb.webp",
  "hardware-jump": "./assets/hardware-jump.webp",
  "hardware-chain": "./assets/hardware-chain.webp",
  "hardware-pink": "./assets/hardware-pink.webp",
  "hardware-clasp": "./assets/hardware-clasp.webp"
};
const DEFAULT_TEXT = {
  "FULL": "チャームは6個まで",
  "LOAD_ERROR": "読み込めません。タップして再試行してください。",
  "SAVE_ERROR": "保存できません。もう一度お試しください。",
  "ALBUM_SAVED": "アルバムに保存しました。",
  "ALBUM_ERROR": "アルバムに保存できません。もう一度お試しください。",
  "UNDO": "元に戻す",
  "REMOVE": "選んだチャームを外す",
  "CLEAR": "チャームを全部外す",
  "SAVE": "画像を保存",
  "LOAD_COLLECTION": "チャームを読み込めません",
  "RELOAD": "再読み込み",
  "CHARM_COURAGE": "勇気",
  "CHARM_STAR_STRAND": "クリスタルの星飾り",
  "CHARM_PINK_STAR": "2027年のガラスの星",
  "CHARM_PONY": "星柄の黒いポニー",
  "CHARM_GLOVE": "パールピンクのグローブ",
  "CHARM_PEGASUS": "虹色のペガサス",
  "CHARM_SD": "水色のメモリーカード",
  "CHARM_SANITIZER": "ライラック色の猫型スプレーケース",
  "CHARM_LIPSTICK": "ピンクのリップクリーム",
  "CHARM_CAMPUS": "バックステージパス",
  "CHARM_COMB": "パールのヘアブラシ",
  "PREPARING_IMAGE": "画像を準備中…",
  "DOWNLOAD_STARTED": "ダウンロード開始"
};
const SCENE_METADATA = {
  "bounds": {
    "ring": {
      "left": 0.030303030303030304,
      "top": 0.03189792663476874,
      "right": 0.9720893141945773,
      "bottom": 0.9688995215311005,
      "width": 0.9417862838915471,
      "height": 0.9370015948963317
    },
    "decor-black-pony": {
      "left": 0.015,
      "top": 0.055,
      "right": 0.98,
      "bottom": 0.935,
      "width": 0.965,
      "height": 0.88
    },
    "kpop-pegasus": {
      "left": 0.050239234449760764,
      "top": 0.09888357256778309,
      "right": 0.9521531100478469,
      "bottom": 0.9074960127591707,
      "width": 0.9019138755980861,
      "height": 0.8086124401913876
    },
    "liquid-campus": {
      "left": 0.06618819776714513,
      "top": 0.028708133971291867,
      "right": 0.916267942583732,
      "bottom": 0.9457735247208932,
      "width": 0.8500797448165869,
      "height": 0.9170653907496013
    },
    "glass-pink-star": {
      "left": 0.2314453125,
      "top": 0.006510416666666667,
      "right": 0.767578125,
      "bottom": 0.98828125,
      "width": 0.5361328125,
      "height": 0.9817708333333334
    },
    "glass-glove": {
      "left": 0.094896331738437,
      "top": 0.06698564593301436,
      "right": 0.8779904306220095,
      "bottom": 0.9473684210526315,
      "width": 0.7830940988835725,
      "height": 0.8803827751196172
    },
    "refined-lipstick": {
      "left": 0.2762119503945885,
      "top": 0.044532130777903044,
      "right": 0.7226606538895152,
      "bottom": 0.9611048478015783,
      "width": 0.44644870349492666,
      "height": 0.9165727170236753
    },
    "candy-courage": {
      "left": 0.08536585365853659,
      "top": 0.0015641293013555788,
      "right": 0.8304878048780487,
      "bottom": 0.959332638164755,
      "width": 0.7451219512195122,
      "height": 0.9577685088633994
    },
    "candy-sd": {
      "left": 0.13101604278074866,
      "top": 0.06419400855920114,
      "right": 0.8698752228163993,
      "bottom": 0.9151212553495007,
      "width": 0.7388591800356507,
      "height": 0.8509272467902996
    },
    "fur-sanitizer": {
      "left": 0.0126953125,
      "top": 0.008463541666666666,
      "right": 0.9716796875,
      "bottom": 0.9986979166666666,
      "width": 0.958984375,
      "height": 0.990234375
    },
    "crystal-star-strand": {
      "left": 0.324585635359116,
      "top": 0.007366482504604052,
      "right": 0.6767955801104972,
      "bottom": 0.9917127071823204,
      "width": 0.35220994475138123,
      "height": 0.9843462246777164
    },
    "handle-comb": {
      "left": 0.3689075630252101,
      "top": 0.007564296520423601,
      "right": 0.6554621848739496,
      "bottom": 0.9841149773071104,
      "width": 0.2865546218487395,
      "height": 0.9765506807866868
    }
  },
  "anchors": {
    "decor-black-pony": [0.567, 0.455],
    "kpop-pegasus": [0.474, 0.18],
    "liquid-campus": [0.483, 0.09],
    "glass-pink-star": [0.503, 0.042],
    "glass-glove": [0.49, 0.132],
    "refined-lipstick": [0.5, 0.095],
    "candy-courage": [0.495, 0.05],
    "candy-sd": [0.492, 0.116],
    "fur-sanitizer": [0.489, 0.067],
    "crystal-star-strand": [0.4972375690607735, 0.029005524861878452],
    "handle-comb": [0.49627959508778435, 0.035702417388322305]
  },
  "physical": {
    "decor-black-pony": {
      "body": [0.015, 0.055, 0.98, 0.935],
      "axis": "width",
      "mm": 88,
      "eyeRadius": 0.016,
      "eyeHalfRim": 0.6
    },
    "kpop-pegasus": {
      "body": [0.05, 0.16, 0.94, 0.9],
      "axis": "width",
      "mm": 66,
      "eyeRadius": 0.034,
      "eyeHalfRim": 0.75
    },
    "liquid-campus": {
      "body": [0.065, 0.285, 0.9, 0.945],
      "axis": "width",
      "mm": 94,
      "eyeRadius": 0.025,
      "eyeHalfRim": 0.75
    },
    "glass-pink-star": {
      "body": [0.231, 0.068, 0.768, 0.989],
      "axis": "height",
      "mm": 132,
      "eyeRadius": 0.032,
      "eyeHalfRim": 0.75
    },
    "glass-glove": {
      "body": [0.1, 0.25, 0.88, 0.947],
      "axis": "height",
      "mm": 78,
      "eyeRadius": 0.033,
      "eyeHalfRim": 0.75
    },
    "refined-lipstick": {
      "body": [0.276, 0.147, 0.723, 0.962],
      "axis": "height",
      "mm": 116,
      "eyeRadius": 0.069,
      "eyeHalfRim": 0.75
    },
    "candy-courage": {
      "body": [0.085, 0.102, 0.831, 0.959],
      "axis": "height",
      "mm": 113.5,
      "eyeRadius": 0.064,
      "eyeHalfRim": 0.75
    },
    "candy-sd": {
      "body": [0.131, 0.158, 0.87, 0.916],
      "axis": "height",
      "mm": 62,
      "eyeRadius": 0.029,
      "eyeHalfRim": 0.75
    },
    "fur-sanitizer": {
      "body": [0.013, 0.09, 0.972, 0.999],
      "axis": "height",
      "mm": 116,
      "eyeRadius": 0.047,
      "eyeHalfRim": 0.75
    },
    "crystal-star-strand": {
      "body": [0.3, 0.073, 0.69, 0.996],
      "axis": "height",
      "mm": 128,
      "eyeRadius": 0.03,
      "eyeHalfRim": 0.75
    },
    "handle-comb": {
      "body": [0.3689075630252101, 0.060514372163388806, 0.6554621848739496, 0.9841149773071104],
      "axis": "height",
      "mm": 128,
      "eyeRadius": 0.0115,
      "eyeHalfRim": 0.8
    }
  }
};
const GAME_STYLE = ":root{font-family:\"Helvetica Neue\",Arial,\"PingFang SC\",sans-serif;color:#303952;font-synthesis:none;color-scheme:light;--accent:#c7b1e9;--accent-ink:#493166;--accent-strong:#76549b;--scale:1;--stage-height:598px;--touch:44px;--tool-outset:4px;--tool-gap:4px;--tools-top:26px;--tools-right:26px;--name-left:78px;--name-width:78px;--tray-width:330px;--tray-height:60px;--ui-edge:30px}\n*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}\nhtml,body{margin:0;width:100%;height:100%;overflow:hidden;overscroll-behavior:none;background:#085cab}\nbody{background:linear-gradient(180deg,#085cab 0%,#3886c2 30%,#a1c7e1 65%,#f4f8fc 100%);user-select:none;-webkit-user-select:none;touch-action:manipulation;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}\nbutton{font:inherit;color:inherit;border:0;cursor:pointer;touch-action:manipulation;padding:0}\nbutton:focus-visible,a:focus-visible{outline:2px solid var(--accent-strong);outline-offset:3px}\nbutton:disabled{opacity:.32;cursor:default}\n#studioBackdrop{position:fixed;inset:0;width:100%;height:100%;pointer-events:none}\n#stage,#opening{position:absolute;width:390px;height:var(--stage-height);left:calc(50% + var(--offset-x,0px));top:calc(50% + var(--offset-y,0px));transform:translate(-50%,-50%) scale(var(--scale));transform-origin:center;z-index:1}\n#stage{opacity:0}#stage.ready{opacity:1}#stage[inert]{pointer-events:none}\n#scene,#openingScene{position:absolute;inset:0;width:390px;height:var(--stage-height);touch-action:none}\n#opening{pointer-events:none}#opening[hidden]{display:none}#openingScene{transform-origin:50% 40%}\n.tools{position:absolute;left:0;right:var(--tools-right);top:var(--tools-top);height:var(--touch);z-index:10;pointer-events:none}\n.right-tools{display:flex;gap:var(--tool-gap);position:absolute;right:0;top:0}\n.round{position:relative;flex:none;width:var(--touch);height:var(--touch);display:grid;place-items:center;background:transparent;border-radius:50%;pointer-events:auto}\n.round:before{content:\"\";position:absolute;inset:var(--tool-outset);border-radius:50%;background:#f7f7fcda;border:1px solid #ffffffaa;box-shadow:0 1px 2px #273b5810;transition:background .14s}\n.round svg{position:relative;width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;pointer-events:none;transition:transform .14s}\n.round:hover:before{background:#ffffff}.round:active svg{transform:scale(.91)}\n.round.primary{color:var(--accent-ink)}.round.primary:before{background:var(--accent);border-color:#e9dcfa}.round.primary:hover:before{background:#d9c8f2}\n.round:focus-visible{outline:0}.round:focus-visible:before{outline:2px solid var(--accent-strong);outline-offset:2px}\n.signature{position:absolute;left:30px;top:var(--tool-outset);height:36px;pointer-events:none;display:flex;align-items:center;color:#f7f8ff}\n#avatar{width:36px;height:36px;border-radius:50%;background:#f3f4fae0;border:1px solid #ffffffe0;overflow:hidden;display:grid;place-items:center;color:#71809a;flex:none}\n#avatar svg{width:30px;height:30px;fill:none;stroke:currentColor;stroke-width:1.35}#avatar img{width:100%;height:100%;object-fit:cover}\n#nickname{position:absolute;left:calc(var(--name-left) - 30px);width:var(--name-width);font-size:20px;font-weight:700;line-height:1.2;letter-spacing:-.35px;overflow:hidden;text-overflow:clip;white-space:nowrap}\n.closet{position:absolute;left:calc((390px - var(--tray-width))/2);width:var(--tray-width);height:var(--tray-height);bottom:var(--ui-edge);z-index:10}\n#catalogue{height:100%;display:flex;gap:0;padding:0;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;scroll-snap-type:x mandatory;overscroll-behavior-x:contain;touch-action:pan-x}\n#catalogue::-webkit-scrollbar{display:none}\n.tile{position:relative;flex:0 0 var(--tray-height);width:var(--tray-height);height:var(--tray-height);scroll-snap-align:start;display:flex;align-items:center;justify-content:center;border-radius:12px;background:transparent;touch-action:pan-x;padding:2px;transition:background .14s}\n.tile canvas{flex:none;width:56px;height:56px;pointer-events:none}.tile:hover{background:#ffffff80}.tile.on{background:#c7b1e92b}.tile.on:after{content:\"\";position:absolute;bottom:0;width:4px;height:4px;border-radius:50%;background:var(--accent-strong)}\n.tile[aria-busy=true]:before{content:\"\";position:absolute;right:2px;top:1px;width:10px;height:10px;border:1.5px solid #e4d7f4;border-top-color:var(--accent-strong);border-radius:50%;animation:loading .8s linear infinite}\n#hitTargets{position:absolute;inset:0;pointer-events:none;z-index:1}.charm-hit{position:absolute;background:none;border-radius:14px;pointer-events:auto;touch-action:none;cursor:grab;opacity:0;min-width:var(--touch);min-height:var(--touch)}.charm-hit:active{cursor:grabbing}.charm-hit:focus-visible{opacity:1;background:#c7b1e90d}\n#dragPreview{position:absolute;width:70px;height:70px;transform:translate(-50%,-50%);z-index:20;pointer-events:none;filter:drop-shadow(0 3px 4px #26385844)}#dragPreview canvas{width:100%;height:100%}\n#toast{position:absolute;top:76px;left:50%;width:max-content;max-width:300px;transform:translateX(-50%);padding:9px 16px;border:1px solid #ffffffb3;border-radius:22px;background:#f0e8faf5;box-shadow:0 3px 12px #253e5f12;text-align:center;font-family:-apple-system,BlinkMacSystemFont,\"Helvetica Neue\",Arial,sans-serif;font-size:13px;font-weight:600;line-height:18px;letter-spacing:.15px;color:var(--accent-ink);opacity:0;transition:opacity .18s ease;pointer-events:none;z-index:12}#toast.show{opacity:1}\n#palette{display:none}\n#loading{position:fixed;inset:0;display:grid;place-items:center;z-index:20;color:#faf8ff}#loading span{width:36px;height:36px;border:3px solid #e7edf47a;border-top-color:var(--accent);border-radius:50%;animation:loading .9s linear infinite}\n#loading.failed{display:flex;flex-direction:column;gap:12px;font-size:16px}#loading.failed button{border-radius:24px;padding:12px 24px;background:#eee5f9;color:var(--accent-ink)}\n@keyframes loading{to{transform:rotate(360deg)}}\n@media(prefers-reduced-motion:reduce){*,*:before,*:after{transition:none!important;animation:none!important}}\n\n#nickname[hidden]{display:none!important}#avatar img{width:100%;height:100%;object-fit:cover}html,body,#root{background:linear-gradient(180deg,#085cab 0%,#3886c2 30%,#a1c7e1 65%,#f4f8fc 100%)}\n\n";
const GAME_MARKUP = "\n  <canvas id=\"studioBackdrop\" aria-hidden=\"true\"></canvas>\n  <div id=\"loading\" role=\"status\" aria-label=\"キーホルダーを読み込み中\"><span></span></div>\n  <section id=\"opening\" aria-label=\"キーホルダーのプレビュー\" hidden>\n    <canvas id=\"openingScene\" width=\"780\" height=\"1196\" aria-label=\"デコレーションしたキーホルダー\"></canvas>\n  </section>\n  <main id=\"stage\" aria-label=\"キーホルダーを飾ろう\" inert>\n    <canvas id=\"scene\" width=\"780\" height=\"1196\" aria-label=\"チャームを左右にドラッグして位置を変えよう。\"></canvas>\n    <div class=\"tools\" aria-label=\"デコレーションツール\">\n    <div class=\"signature\"><div id=\"avatar\" aria-hidden=\"true\"><svg viewBox=\"0 0 32 32\"><circle cx=\"16\" cy=\"11\" r=\"4\"/><path d=\"M8 26v-3a8 8 0 0 1 16 0v3\"/></svg></div><span id=\"nickname\" hidden></span></div>\n      <div class=\"right-tools\">\n        <button id=\"undo\" class=\"round\" aria-label=\"元に戻す\" title=\"元に戻す\" disabled><svg viewBox=\"0 0 24 24\"><path d=\"M9 6 4 11l5 5M5 11h9a5 5 0 0 1 0 10\" transform=\"translate(0 -3)\"/></svg></button>\n        <button id=\"remove\" class=\"round\" aria-label=\"選んだチャームを外す\" title=\"選んだチャームを外す\" disabled><svg viewBox=\"0 0 24 24\"><path d=\"m7 7 10 10M7 17 17 7\"/></svg></button>\n        <button id=\"clear\" class=\"round\" aria-label=\"チャームを全部外す\" title=\"全消去\"><svg viewBox=\"0 0 24 24\"><path d=\"M7 8h10l-1 12H8L7 8Zm-2 0h14M9 8V5h6v3M10 11v6m4-6v6\"/></svg></button>\n        <button id=\"save\" class=\"round primary\" aria-label=\"画像を保存\" title=\"画像を保存\"><svg viewBox=\"0 0 24 24\"><path d=\"M12 4v11m-4-4 4 4 4-4M5 15v5h14v-5\"/></svg></button>\n      </div>\n    </div>\n    <div id=\"hitTargets\" aria-label=\"取り付けたチャーム\"></div>\n    <div id=\"toast\" role=\"status\" aria-live=\"polite\"></div>\n    <div id=\"palette\" aria-label=\"文字の仕上げ\" hidden></div>\n    <div id=\"dragPreview\" aria-hidden=\"true\" hidden><canvas width=\"128\" height=\"128\"></canvas></div>\n    <section class=\"closet\" aria-label=\"タップで追加、上にドラッグして取り付け。横にスワイプしてほかのチャームを見る\">\n      <div id=\"catalogue\" aria-label=\"選べるチャーム\"></div>\n    </section>\n  </main>\n  ";
function createKeychain(config) {
  const textOverrides = Object.fromEntries((config.texts || []).filter(v => v && typeof v.id === 'string').map(v => [v.id, v.value ?? v.default]));
  const imageOverrides = Object.fromEntries((config.images || []).filter(v => v && typeof v.id === 'string').map(v => [v.id, v.value ?? v.path]));
  const T = id => String(textOverrides[id] ?? DEFAULT_TEXT[id] ?? id);
  const assetURL = id => {
    const candidate = imageOverrides[id.replace(/[^A-Za-z0-9]+/g, '_').toUpperCase()];
    return typeof candidate === 'string' && candidate.startsWith('./assets/') && !candidate.split('/').includes('..') ? candidate : DEFAULT_ASSETS[id];
  };
  const Tube = (() => {
    /** Orthographic round-wire renderer. A centreline is swept with a circular
     * section; pixels resolve depth before lighting, so crossed links interlock.
     * No stretched image rows, repeated chain tiles or outline-stroke highlights. */
    const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
    const bell = (x, c, w) => Math.exp(-(((x - c) / w) ** 2));
    function shade(nx, ny, nz, material, z) {
      const light = clamp(-nx * .38 - ny * .48 + nz * .79);
      if (material === 'pink' || material === 'blue') {
        const base = material === 'pink' ? [238, 115, 166] : [79, 109, 146];
        const diffuse = .66 + .36 * light,
          soft = Math.pow(clamp(-nx * .27 - ny * .34 + nz * .90), 14) * .38;
        const sheen = Math.pow(clamp(-nx * .38 - ny * .52 + nz * .77), 60) * .28;
        return base.map((c, i) => clamp(c * diffuse + ([255, 238, 245][i] - c * .25) * soft + 255 * sheen, 0, 255));
      }
      // A broad grey studio reflection, a narrow white card and a dark falloff.
      // Reflection uses the surface normal in world coordinates, not a painted
      // highlight that rotates with the chain's tangent.
      const rx = 2 * nx * nz,
        ry = 2 * ny * nz,
        rz = 2 * nz * nz - 1;
      const band = rx * .78 + ry * .62;
      const reflection = 72 + 74 * (rz * .5 + .5) + 116 * bell(band, -.40, .21) + 138 * bell(band, -.72, .065) - 100 * bell(band, .26, .15) + 78 * bell(band, .68, .19);
      const edge = .78 + .22 * Math.sqrt(Math.max(0, nz));
      return [reflection * edge * .98, reflection * edge, reflection * edge * 1.025 + 2].map(v => clamp(v, 0, 255));
    }
    function tubeRaster(paths, {
      scale = 3,
      rotation = 0
    } = {}) {
      const all = paths.flatMap(p => p.points.map(q => ({
        ...q,
        r: p.diameter / 2
      })));
      if (!all.length) return null;
      const left = Math.floor(Math.min(...all.map(p => p.x - p.r)) - 1),
        top = Math.floor(Math.min(...all.map(p => p.y - p.r)) - 1);
      const right = Math.ceil(Math.max(...all.map(p => p.x + p.r)) + 1),
        bottom = Math.ceil(Math.max(...all.map(p => p.y + p.r)) + 1);
      const w = Math.max(1, right - left),
        h = Math.max(1, bottom - top),
        sampleScale = scale * 2,
        W = Math.ceil(w * sampleScale),
        H = Math.ceil(h * sampleScale);
      const samples = document.createElement('canvas');
      samples.width = W;
      samples.height = H;
      const g = samples.getContext('2d'),
        out = g.createImageData(W, H),
        depth = new Float32Array(W * H).fill(-1e9);
      const normalsX = new Float32Array(W * H),
        normalsY = new Float32Array(W * H),
        materials = new Uint8Array(W * H);
      const sin = Math.sin(rotation),
        cos = Math.cos(rotation);
      for (const path of paths) {
        const r = path.diameter / 2,
          material = path.material === 'pink' ? 1 : path.material === 'blue' ? 2 : 0;
        for (let n = 1; n < path.points.length; n++) {
          const a = path.points[n - 1],
            b = path.points[n],
            vx = b.x - a.x,
            vy = b.y - a.y,
            L = vx * vx + vy * vy,
            len = Math.sqrt(L) || 1;
          const x0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - r - left) * sampleScale)),
            x1 = Math.min(W - 1, Math.ceil((Math.max(a.x, b.x) + r - left) * sampleScale));
          const y0 = Math.max(0, Math.floor((Math.min(a.y, b.y) - r - top) * sampleScale)),
            y1 = Math.min(H - 1, Math.ceil((Math.max(a.y, b.y) + r - top) * sampleScale));
          for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
            const x = left + (px + .5) / sampleScale,
              y = top + (py + .5) / sampleScale,
              t = L ? clamp(((x - a.x) * vx + (y - a.y) * vy) / L) : 0;
            const dx = x - a.x - vx * t,
              dy = y - a.y - vy * t,
              d = Math.hypot(dx, dy);
            if (d > r) continue;
            const zz = Math.sqrt(Math.max(0, r * r - d * d)),
              z = (a.z || 0) * (1 - t) + (b.z || 0) * t + zz,
              idx = py * W + px;
            if (z < depth[idx] - .0001) continue;
            depth[idx] = z;
            // Lighting follows the swept section, not the end cap of each tiny
            // line segment. Using cap normals made dotted highlights along a cord.
            const signed = (-vy * dx + vx * dy) / len,
              q = clamp(signed / r, -1, 1);
            normalsX[idx] = -vy / len * q;
            normalsY[idx] = vx / len * q;
            materials[idx] = material;
          }
        }
      }
      // Only real covered subsamples participate in depth. The old translucent
      // fringe wrote depth and erased opaque neighbours on an inside bend.
      // Shade once after resolving visibility, then filter coverage and colour
      // together. This also preserves the front/back crossing of metal links.
      for (let idx = 0; idx < W * H; idx++) {
        if (depth[idx] === -1e9) continue;
        const nx = normalsX[idx],
          ny = normalsY[idx],
          nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
        const rgb = shade(nx * cos - ny * sin, nx * sin + ny * cos, nz, materials[idx] === 1 ? 'pink' : materials[idx] === 2 ? 'blue' : 'metal', depth[idx]),
          k = idx * 4;
        out.data[k] = rgb[0];
        out.data[k + 1] = rgb[1];
        out.data[k + 2] = rgb[2];
        out.data[k + 3] = 255;
      }
      g.putImageData(out, 0, 0);
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(w * scale);
      canvas.height = Math.ceil(h * scale);
      const resolved = canvas.getContext('2d');
      resolved.imageSmoothingEnabled = true;
      resolved.imageSmoothingQuality = 'high';
      resolved.drawImage(samples, 0, 0, canvas.width, canvas.height);
      const shadow = document.createElement('canvas');
      shadow.width = canvas.width;
      shadow.height = canvas.height;
      const sg = shadow.getContext('2d');
      sg.drawImage(canvas, 0, 0);
      sg.globalCompositeOperation = 'source-in';
      sg.fillStyle = 'rgba(23,27,37,.32)';
      sg.fillRect(0, 0, shadow.width, shadow.height);
      return {
        image: canvas,
        shadow,
        x: left,
        y: top,
        w,
        h
      };
    }
    function ellipseTube({
      x = 0,
      y = 0,
      rx,
      ry,
      wire,
      turn = 0,
      z = 0,
      material = 'metal',
      start = 0,
      end = Math.PI * 2,
      steps = 100
    }) {
      const points = [];
      for (let i = 0; i <= steps; i++) {
        const a = start + (end - start) * i / steps;
        points.push({
          x: x + Math.sin(a) * rx * Math.cos(turn),
          y: y - Math.cos(a) * ry,
          z: z + Math.sin(a) * rx * Math.sin(turn)
        });
      }
      return {
        diameter: wire,
        material,
        points
      };
    }
    return {
      tubeRaster,
      ellipseTube
    };
  })();
  const Hardware = (() => {
    /** Round-wire hardware for the playable scene; approved clasp stays a raster.
     * Await initHardware(). Prepare each connection once per pose, then render:
     * main ring → per item, back to front: MainBack masked by the main ring's
     * alpha → MainFront → Body → TerminalBack → charm image → TerminalFront.
     * The same longitudinal rail stays behind at every angle.
     */
    const {
      tubeRaster,
      ellipseTube
    } = Tube;
    const TAU = Math.PI * 2,
      assets = {};
    let initPromise,
      ready = false,
      rasterScale = 3;
    const chainCache = new Map(),
      pinkCache = new Map(),
      bundleCache = new Map(),
      cordTextures = new Map(),
      wireCache = new Map();
    const stats = {
      chainBuilds: 0,
      pinkBuilds: 0,
      chainHits: 0,
      pinkHits: 0,
      bundleBuilds: 0,
      bundleHits: 0
    };
    const HARDWARE_DEFAULTS = Object.freeze({
      ringRadius: 56,
      ringHalfRim: 5.5,
      jumpWidth: 12,
      jumpHeight: 23,
      jumpOffset: .75,
      chainWidth: 6,
      pinkWidth: 12,
      pinkInsideReach: 11.5,
      terminalWidth: 7,
      terminalHeight: 12,
      eyeRadius: 3.5,
      eyeHalfRim: 1.1,
      bundleStrands: 2,
      bundleWidth: 2.4,
      bundleSpread: 2.2,
      claspHeight: 26,
      cordFilter: 'none',
      contactShadow: true,
      rasterScale: 3,
      maxChainCache: 96,
      maxPinkCache: 32,
      maxBundleCache: 32
    });
    const HARDWARE_GEOMETRY = HARDWARE_DEFAULTS;
    // Measured metal bearing points in the approved 128x320 clasp raster. These are
    // metal centreline contacts, deliberately not the transparent aperture centres.
    const CLASP_CONTACTS = Object.freeze({
      width: 128,
      height: 320,
      top: {
        x: 53.98780487804878,
        y: 9.895678092399404
      },
      bottom: {
        x: 60.170731707317074,
        y: 306.40834575260806
      },
      topCut: 83
    });
    const finitePoint = p => p && Number.isFinite(p.x) && Number.isFinite(p.y);
    const finite = (n, fallback) => Number.isFinite(n) ? n : fallback;
    const positive = (n, fallback) => Math.max(.01, finite(n, fallback));
    const quant = n => Math.round(n * 32) / 32;
    const newCanvas = (w, h) => {
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.ceil(w));
      c.height = Math.max(1, Math.ceil(h));
      return c;
    };
    const cleanState = g => {
      g.shadowColor = 'transparent';
      g.shadowBlur = 0;
      g.shadowOffsetX = 0;
      g.shadowOffsetY = 0;
      g.filter = 'none';
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'high';
    };
    function alphaShadow(image) {
      const c = newCanvas(image.width, image.height),
        g = c.getContext('2d');
      g.drawImage(image, 0, 0);
      g.globalCompositeOperation = 'source-in';
      g.fillStyle = 'rgba(9,20,30,.3)';
      g.fillRect(0, 0, c.width, c.height);
      return c;
    }

    /** Memoized loading: partial completion is never exposed as ready. Paths may be
     * overridden for bundling, but all default source assets stay local. */
    function initHardware(options = {}) {
      if (initPromise) return initPromise;
      rasterScale = Math.max(1, Math.min(4, finite(options.rasterScale, 3)));
      initPromise = Promise.all(['jump', 'chain', 'pink', 'clasp'].map(async key => {
        const image = new Image();
        image.decoding = 'async';
        image.fetchPriority = 'high';
        image.src = assetURL('hardware-' + key);
        await image.decode();
        // Pre-cropped textures include the original alpha cleanup. Logical sampling
        // below stays in original crop units, independently of encoded dimensions.
        assets[key] = image;
      })).then(() => {
        assets.jumpShadow = alphaShadow(assets.jump);
        assets.claspShadow = alphaShadow(assets.clasp);
        ready = true;
        return HARDWARE_DEFAULTS;
      }).catch(error => {
        initPromise = undefined;
        throw error;
      });
      return initPromise;
    }
    function requireReady() {
      if (!ready) throw new Error('Await initHardware() before drawing keychain hardware.');
    }
    const isHardwareReady = () => ready;
    const clearHardwareCache = () => {
      chainCache.clear();
      pinkCache.clear();
      bundleCache.clear();
      cordTextures.clear();
      wireCache.clear();
    };
    const getHardwareStats = () => ({
      ...stats,
      chainEntries: chainCache.size,
      pinkEntries: pinkCache.size,
      bundleEntries: bundleCache.size,
      cordTextures: cordTextures.size,
      wireEntries: wireCache.size,
      rasterScale
    });
    function cached(cache, key, build, max, kind) {
      if (cache.has(key)) {
        const value = cache.get(key);
        cache.delete(key);
        cache.set(key, value);
        stats[kind + 'Hits']++;
        return value;
      }
      const value = build();
      cache.set(key, value);
      stats[kind + 'Builds']++;
      if (cache.size > max) cache.delete(cache.keys().next().value);
      return value;
    }
    function optionsFor(options = {}) {
      return {
        ...HARDWARE_DEFAULTS,
        ...options,
        ringRadius: positive(options.ringRadius ?? options.mainRadius, 56),
        ringHalfRim: positive(options.ringHalfRim ?? options.mainHalfRim, 5.5),
        jumpWidth: positive(options.jumpWidth, 12),
        jumpHeight: positive(options.jumpHeight, 23),
        jumpOffset: finite(options.jumpOffset, .75),
        eyeRadius: positive(options.eyeRadius, 3.5),
        eyeHalfRim: positive(options.eyeHalfRim, 1.1),
        terminalWidth: positive(options.terminalWidth, 7),
        terminalHeight: positive(options.terminalHeight, 12),
        chainWidth: positive(options.chainWidth, 6),
        pinkWidth: positive(options.pinkWidth, 12),
        pinkInsideReach: positive(options.pinkInsideReach, 11.5),
        bundleStrands: Math.max(2, Math.min(3, Math.round(finite(options.bundleStrands, 2)))),
        bundleWidth: positive(options.bundleWidth, 2.4),
        bundleSpread: positive(options.bundleSpread, 2.2),
        claspHeight: positive(options.claspHeight, 26),
        cordFilter: typeof options.cordFilter === 'string' ? options.cordFilter : 'none'
      };
    }
    function cordTexture(filter = 'none') {
      if (!filter || filter === 'none') return assets.pink;
      if (cordTextures.has(filter)) return cordTextures.get(filter);
      const c = newCanvas(assets.pink.width, assets.pink.height),
        g = c.getContext('2d');
      g.filter = filter;
      g.drawImage(assets.pink, 0, 0);
      if (cordTextures.size >= 8) cordTextures.delete(cordTextures.keys().next().value);
      cordTextures.set(filter, c);
      return c;
    }
    function frame(g, a, theta, offset = 0) {
      const nx = Math.cos(theta),
        ny = Math.sin(theta);
      g.transform(ny, -nx, nx, ny, a.x + nx * offset, a.y + ny * offset);
    }
    function annulus(g, center, r, half) {
      g.beginPath();
      g.arc(center.x, center.y, r + half, 0, TAU);
      g.arc(center.x, center.y, Math.max(.001, r - half), 0, TAU, true);
      g.clip('evenodd');
    }
    function jumpRaw(g, anchor, theta, front, {
      width,
      height,
      offset = 0,
      wireThickness
    }, shadow = false) {
      const wire = wireThickness ?? Math.min(width * .255, height * .14);
      const key = [width, height, wire, Math.round(theta * 32), front].join(',');
      let s = wireCache.get(key);
      if (s) {
        wireCache.delete(key);
        wireCache.set(key, s);
      }
      if (!s) {
        const path = ellipseTube({
          rx: width * .375,
          ry: height * .434,
          wire,
          turn: .25,
          start: front ? Math.PI : 0,
          end: front ? TAU : Math.PI,
          steps: 72
        });
        s = tubeRaster([path], {
          scale: rasterScale,
          rotation: theta - Math.PI / 2
        });
        wireCache.set(key, s);
        if (wireCache.size > 160) wireCache.delete(wireCache.keys().next().value);
      }
      g.save();
      cleanState(g);
      frame(g, anchor, theta, offset);
      stamp(g, s, shadow);
      g.restore();
    }
    function contact(g, center, r, half, paint) {
      g.save();
      cleanState(g);
      annulus(g, center, r, half);
      g.translate(.4, .55);
      paint();
      g.restore();
    }
    function mainCenter(anchor, theta, o) {
      return finitePoint(o.ringCenter) ? o.ringCenter : {
        x: anchor.x - Math.cos(theta) * o.ringRadius,
        y: anchor.y - Math.sin(theta) * o.ringRadius
      };
    }
    function jumpDimensions(o) {
      return {
        width: o.jumpWidth,
        height: o.jumpHeight,
        offset: o.jumpOffset
      };
    }
    function drawAttachmentBack(g, anchor, theta, options = {}) {
      requireReady();
      if (!finitePoint(anchor) || !Number.isFinite(theta)) return;
      const o = optionsFor(options);
      jumpRaw(g, anchor, theta, false, jumpDimensions(o));
    }
    function drawAttachmentFront(g, anchor, theta, options = {}) {
      requireReady();
      if (!finitePoint(anchor) || !Number.isFinite(theta)) return;
      const o = optionsFor(options),
        dims = jumpDimensions(o);
      if (o.contactShadow) contact(g, mainCenter(anchor, theta, o), o.ringRadius, o.ringHalfRim, () => jumpRaw(g, anchor, theta, true, dims, true));
      jumpRaw(g, anchor, theta, true, dims);
    }
    /** Outward metal centreline at the jump ring's return, not its outer alpha edge. */
    function chainStart(anchor, theta, options = {}) {
      const o = optionsFor(options),
        d = o.jumpOffset + o.jumpHeight * .434;
      return {
        x: anchor.x + Math.cos(theta) * d,
        y: anchor.y + Math.sin(theta) * d
      };
    }

    /** The terminal small loop wraps the NEAR metal rail of the charm's eye.
     * `from` is a world point on the incoming chain, never the eye's own centre.
     * A numeric angle is accepted for callers that already know the incoming angle.
     */
    function terminalGeometry(eye, from, options = {}) {
      const o = optionsFor(options),
        angle = typeof from === 'number' ? from : Math.atan2(from.y - eye.y, from.x - eye.x),
        u = {
          x: Math.cos(angle),
          y: Math.sin(angle)
        };
      // A tiny charm eye must not receive a loop so tall that its lower U crosses
      // the eye's opposite rail. Scale both dimensions together only when needed.
      const halfRim = Math.min(o.eyeHalfRim, o.eyeRadius * .7),
        maxHeight = Math.max(.5, 4 * o.eyeRadius - 2 * halfRim - .3),
        scale = Math.min(1, maxHeight / o.terminalHeight),
        height = o.terminalHeight * scale,
        width = o.terminalWidth * scale;
      const contactPoint = {
        x: eye.x + u.x * o.eyeRadius,
        y: eye.y + u.y * o.eyeRadius
      };
      const chainContact = {
        x: contactPoint.x + u.x * height * .434,
        y: contactPoint.y + u.y * height * .434
      };
      return {
        eye: {
          ...eye
        },
        theta: angle,
        u,
        contact: contactPoint,
        chainContact,
        radius: o.eyeRadius,
        halfRim,
        width,
        height
      };
    }
    function cordTerminalGeometry(eye, from, o) {
      const angle = Math.atan2(from.y - eye.y, from.x - eye.x),
        u = {
          x: Math.cos(angle),
          y: Math.sin(angle)
        };
      const room = Math.max(.7, o.eyeRadius - o.eyeHalfRim),
        width = Math.min(11, Math.max(7, room * 3.2)),
        height = width * 1.7;
      const wire = Math.min(width * .255, height * .14, room * 1.4),
        inside = Math.max(.1, room - wire / 2 - .3);
      // Keep the lower return inside the real aperture; raise the oval rather
      // than shrinking it concentrically into the charm's existing eyelet.
      const contactPoint = {
        x: eye.x + u.x * (height * .434 - inside),
        y: eye.y + u.y * (height * .434 - inside)
      };
      const chainContact = {
        x: contactPoint.x + u.x * height * .434,
        y: contactPoint.y + u.y * height * .434
      };
      return {
        eye: {
          ...eye
        },
        theta: angle,
        u,
        contact: contactPoint,
        chainContact,
        radius: o.eyeRadius,
        halfRim: o.eyeHalfRim,
        width,
        height,
        wireThickness: wire
      };
    }
    function terminalRaw(g, t, front, shadow = false) {
      jumpRaw(g, t.contact, t.theta, front, t, shadow);
    }
    // The top of the transition ring interlaces the cord. Its lower half passes
    // through the charm's real alpha hole; do not repaint its top over the cord.
    function ropeTerminal(g, t, front, upper = false, shadow = false) {
      g.save();
      const transform = g.getTransform();
      frame(g, t.contact, t.theta);
      g.beginPath();
      const cut = t.height * .20;
      g.rect(-t.width * 2, upper ? cut : -t.height * 2, t.width * 4, upper ? t.height * 2 : t.height * 2 + cut);
      g.clip();
      // Restore world coordinates inside the local clip.
      g.setTransform(transform);
      terminalRaw(g, t, front, shadow);
      g.restore();
    }
    function drawTerminalBack(g, eye, from, options = {}) {
      requireReady();
      if (!finitePoint(eye) || !finitePoint(from) && !Number.isFinite(from)) return;
      terminalRaw(g, terminalGeometry(eye, from, options), false);
    }
    function drawTerminalFront(g, eye, from, options = {}) {
      requireReady();
      if (!finitePoint(eye) || !finitePoint(from) && !Number.isFinite(from)) return;
      const o = optionsFor(options),
        t = terminalGeometry(eye, from, o);
      if (o.contactShadow) contact(g, eye, t.radius, t.halfRim, () => terminalRaw(g, t, true, true));
      terminalRaw(g, t, true);
    }
    function raster(bounds, paint, makeShadow = true) {
      const x = Math.floor(bounds.left - 2),
        y = Math.floor(bounds.top - 2),
        w = Math.ceil(bounds.right - x + 2),
        h = Math.ceil(bounds.bottom - y + 2),
        c = newCanvas(w * rasterScale, h * rasterScale),
        g = c.getContext('2d');
      g.setTransform(rasterScale, 0, 0, rasterScale, -x * rasterScale, -y * rasterScale);
      cleanState(g);
      paint(g);
      return {
        image: c,
        shadow: makeShadow ? alphaShadow(c) : null,
        x,
        y,
        w,
        h
      };
    }
    function stamp(g, s, shadow = false) {
      g.drawImage(shadow ? s.shadow : s.image, s.x, s.y, s.w, s.h);
    }
    function quadratic(c, t) {
      const q = 1 - t;
      return {
        x: 2 * q * t * c.x,
        y: 2 * q * t * c.y + t * t * c.length,
        dx: 2 * (1 - 2 * t) * c.x,
        dy: 2 * q * c.y + 2 * t * (c.length - c.y)
      };
    }
    function chainRaster(length, width, bend, along, theta) {
      const key = [quant(length), quant(width), quant(bend), quant(along), Math.round(theta * 32)].join(',');
      return cached(chainCache, key, () => {
        const L = quant(length),
          W = quant(width),
          c = {
            length: L,
            x: quant(bend),
            y: quant(along)
          };
        const count = Math.max(1, Math.round(L / (W * .94))),
          ry = L / (2 * (1 + (count - 1) * .72));
        const wire = Math.min(W * .23, ry * .39),
          rx = Math.min(W * .40, ry * .69),
          paths = [];
        for (let i = 0; i < count; i++) {
          const cy = ry + i * ry * 1.44,
            t = cy / L,
            p = quadratic(c, t),
            angle = Math.atan2(p.dy, p.dx) - Math.PI / 2;
          const link = ellipseTube({
            rx,
            ry,
            wire,
            turn: i % 2 ? -1.08 + Math.sin(i * 2.2) * .07 : .25 + Math.sin(i * 1.7) * .13,
            steps: 80
          });
          link.points = link.points.map(q => ({
            x: p.x + q.x * Math.cos(angle) - q.y * Math.sin(angle),
            y: p.y + q.x * Math.sin(angle) + q.y * Math.cos(angle),
            z: q.z
          }));
          paths.push(link);
        }
        return tubeRaster(paths, {
          scale: rasterScale,
          rotation: theta - Math.PI / 2
        });
      }, HARDWARE_DEFAULTS.maxChainCache, 'chain');
    }
    function preparedChain(from, to, options = {}) {
      const dx = to.x - from.x,
        dy = to.y - from.y,
        length = Math.hypot(dx, dy);
      if (length < .1) return null;
      const theta = Math.atan2(dy, dx),
        nx = dx / length,
        ny = dy / length;
      const control = options.control ?? {
        x: (from.x + to.x) / 2,
        y: (from.y + to.y) / 2 + Math.min(3, length * .025)
      };
      const cx = control.x - from.x,
        cy = control.y - from.y,
        bend = cx * ny - cy * nx,
        along = cx * nx + cy * ny;
      return {
        from: {
          ...from
        },
        theta,
        raster: chainRaster(length, Math.max(5.8, positive(options.width ?? options.chainWidth, 6)), bend, along, theta)
      };
    }
    function renderChain(g, c, shadow = false) {
      if (!c) return;
      g.save();
      cleanState(g);
      frame(g, c.from, c.theta);
      stamp(g, c.raster, shadow);
      g.restore();
    }
    function drawChain(g, from, to, options = {}) {
      requireReady();
      if (!finitePoint(from) || !finitePoint(to)) return;
      renderChain(g, preparedChain(from, to, options));
    }
    function cubic(points, t) {
      const q = 1 - t,
        [a, b, c, d] = points;
      return {
        x: q * q * q * a.x + 3 * q * q * t * b.x + 3 * q * t * t * c.x + t * t * t * d.x,
        y: q * q * q * a.y + 3 * q * q * t * b.y + 3 * q * t * t * c.y + t * t * t * d.y,
        dx: 3 * q * q * (b.x - a.x) + 6 * q * t * (c.x - b.x) + 3 * t * t * (d.x - c.x),
        dy: 3 * q * q * (b.y - a.y) + 6 * q * t * (c.y - b.y) + 3 * t * t * (d.y - c.y)
      };
    }
    const smooth = t => {
      const v = Math.max(0, Math.min(1, t));
      return v * v * (3 - 2 * v);
    };
    function softCurve(points, t) {
      const q = 1 - t,
        weights = [q ** 5, 5 * q ** 4 * t, 10 * q ** 3 * t * t, 10 * q * q * t ** 3, 5 * q * t ** 4, t ** 5];
      return {
        x: points.reduce((v, p, i) => v + p.x * weights[i], 0),
        y: points.reduce((v, p, i) => v + p.y * weights[i], 0)
      };
    }
    function curveJet(points, t) {
      const value = ps => {
        let row = ps;
        while (row.length > 1) row = row.slice(1).map((p, i) => ({
          x: row[i].x * (1 - t) + p.x * t,
          y: row[i].y * (1 - t) + p.y * t
        }));
        return row[0];
      };
      const derivative = points.slice(1).map((p, i) => ({
        x: 5 * (p.x - points[i].x),
        y: 5 * (p.y - points[i].y)
      }));
      const acceleration = derivative.slice(1).map((p, i) => ({
        x: 4 * (p.x - derivative[i].x),
        y: 4 * (p.y - derivative[i].y)
      }));
      const p = value(points),
        d = value(derivative),
        a = value(acceleration),
        speed = Math.hypot(d.x, d.y) || 1;
      return {
        p,
        u: {
          x: d.x / speed,
          y: d.y / speed
        },
        k: (d.x * a.y - d.y * a.x) / speed ** 3
      };
    }
    function roundJoin(a, b) {
      // Match both tangent and curvature across the short cap/strand transition.
      // A tangent-only join left a visible shoulder beside the main metal ring.
      const length = Math.hypot(b.p.x - a.p.x, b.p.y - a.p.y) * 1.06,
        h = length / 5;
      return [a.p, {
        x: a.p.x + a.u.x * h,
        y: a.p.y + a.u.y * h
      }, {
        x: a.p.x + 2 * a.u.x * h - a.u.y * a.k * length * length / 20,
        y: a.p.y + 2 * a.u.y * h + a.u.x * a.k * length * length / 20
      }, {
        x: b.p.x - 2 * b.u.x * h - b.u.y * b.k * length * length / 20,
        y: b.p.y - 2 * b.u.y * h + b.u.x * b.k * length * length / 20
      }, {
        x: b.p.x - b.u.x * h,
        y: b.p.y - b.u.y * h
      }, b.p];
    }
    function localPink(eye, o) {
      const length = Math.hypot(eye.x, eye.y) || 1,
        u = {
          x: -eye.x / length,
          y: -eye.y / length
        };
      // Stop the U inside the near rail, safely before the opposite eye rail.
      // Its tip remains inside the hole: distance < (eye radius - eye half rim).
      const innerRoom = Math.max(.15, o.eyeRadius - o.eyeHalfRim),
        insideEye = Math.max(.025, Math.min(innerRoom * .4, innerRoom - .025));
      const tip = {
        x: eye.x - u.x * insideEye,
        y: eye.y - u.y * insideEye
      };
      const top = {
          x: 0,
          y: -Math.max(o.pinkInsideReach, o.ringHalfRim + 4)
        },
        span = Math.hypot(tip.x - top.x, tip.y - top.y),
        handle = Math.min(Math.max(12, span * .32), 38);
      const points = [top, {
        x: 0,
        y: top.y + handle
      }, {
        x: tip.x + u.x * handle,
        y: tip.y + u.y * handle
      }, tip];
      const endWidth = Math.min(o.pinkWidth, positive(o.pinkEndWidth, o.pinkWidth), Math.max(.1, 2 * (innerRoom - insideEye - .04)));
      return {
        points,
        eye,
        u,
        tip,
        contact: {
          x: eye.x + u.x * o.eyeRadius,
          y: eye.y + u.y * o.eyeRadius
        },
        insideEye,
        innerRoom,
        endWidth
      };
    }
    function pinkRaster(eye, o, theta) {
      const drop = 2.5;
      const key = [quant(eye.x), quant(eye.y), quant(o.pinkWidth), o.cordDiameter || 3.5, o.pinkInsideReach, o.ringRadius, o.ringHalfRim, o.cordFilter, drop, Math.round(theta * 32)].join(',');
      return cached(pinkCache, key, () => {
        const wire = o.cordDiameter || 3.5,
          rt = 4.2,
          rb = 3.2;
        // Lower each cord's bight in scene space; the charm-end attachment stays put.
        const top = {
            x: -Math.cos(theta) * drop,
            y: -Math.max(o.pinkInsideReach, o.ringHalfRim + 4) + rt + Math.sin(theta) * drop
          },
          E = {
            x: quant(eye.x),
            y: quant(eye.y)
          };
        const L = Math.hypot(E.x - top.x, E.y - top.y) || 1,
          v = {
            x: (E.x - top.x) / L,
            y: (E.y - top.y) / L
          },
          n = {
            x: v.y,
            y: -v.x
          };
        const tr = {
            x: top.x + n.x * rt,
            y: top.y + n.y * rt
          },
          tl = {
            x: top.x - n.x * rt,
            y: top.y - n.y * rt
          },
          br = {
            x: E.x + n.x * rb,
            y: E.y + n.y * rb
          },
          bl = {
            x: E.x - n.x * rb,
            y: E.y - n.y * rb
          };
        const samples = [],
          push = (p, z) => samples.push({
            ...p,
            z
          });
        // Rounded bights, never a pair of tapered rails meeting at a point.
        const reach = L * .17,
          spread = Math.max(5.5, Math.min(8, o.pinkWidth * .36)),
          slack = smooth((L - 45) / 30);
        // A short loop stays as taut as the long cord looks: a fixed sideways
        // bow was exaggerated on SD-sized straps, despite the uniform diameter.
        const at = (t, side) => {
          const width = (rt + (rb - rt) * t) * (1 - slack) + spread * slack;
          return {
            x: top.x + (E.x - top.x) * t + n.x * width * side,
            y: top.y + (E.y - top.y) * t + n.y * width * side
          };
        };
        // Six control points retain round-end tangents while allowing the two
        // soft strands to bow gently under gravity instead of forming a rigid U.
        const right = [tr, {
          x: tr.x + v.x * reach,
          y: tr.y + v.y * reach
        }, at(.38, 1), at(.68, 1), {
          x: br.x - v.x * reach,
          y: br.y - v.y * reach
        }, br];
        const left = [bl, {
          x: bl.x - v.x * reach,
          y: bl.y - v.y * reach
        }, at(.68, -1 - .08 * slack), at(.38, -1 - .08 * slack), {
          x: tl.x + v.x * reach,
          y: tl.y + v.y * reach
        }, tl];
        const steps = Math.max(32, Math.ceil(L * 2));
        const capTrim = .65,
          legTrim = Math.min(.2, 3 / (5 * reach));
        // The bight follows the hanging strands, not the radial angle of the ring.
        // Otherwise its exit points sideways and immediately hooks back inward.
        const capJet = a => ({
          p: {
            x: top.x - rt * (n.x * Math.cos(a) + v.x * Math.sin(a)),
            y: top.y - rt * (n.y * Math.cos(a) + v.y * Math.sin(a))
          },
          u: {
            x: n.x * Math.sin(a) - v.x * Math.cos(a),
            y: n.y * Math.sin(a) - v.y * Math.cos(a)
          },
          k: 1 / rt
        });
        const rightZ = t => -1.4 - 5.1 * (1 - smooth(t / .34)),
          leftZ = t => 1.4 + 5.1 * smooth((t - .66) / .34);
        const join = (a, b, za, zb) => {
          const controls = roundJoin(a, b);
          for (let i = 1; i <= 24; i++) {
            const t = i / 24;
            push(softCurve(controls, t), za + (zb - za) * t);
          }
        };
        for (let i = 0; i <= 30; i++) {
          const a = capTrim + (Math.PI - 2 * capTrim) * i / 30;
          push(capJet(a).p, Math.cos(a) * 6.5);
        }
        join(capJet(Math.PI - capTrim), curveJet(right, legTrim), -Math.cos(capTrim) * 6.5, rightZ(legTrim));
        for (let i = 1; i <= steps; i++) {
          const t = legTrim + (1 - legTrim) * i / steps;
          push(softCurve(right, t), rightZ(t));
        }
        for (let i = 1; i <= 30; i++) {
          const a = Math.PI * i / 30;
          push({
            x: E.x + n.x * rb * Math.cos(a) + v.x * rb * Math.sin(a),
            y: E.y + n.y * rb * Math.cos(a) + v.y * rb * Math.sin(a)
          }, -1.4 * Math.cos(a));
        }
        for (let i = 1; i <= steps; i++) {
          const t = (1 - legTrim) * i / steps;
          push(softCurve(left, t), leftZ(t));
        }
        join(curveJet(left, 1 - legTrim), capJet(capTrim), leftZ(1 - legTrim), Math.cos(capTrim) * 6.5);
        const material = o.cordFilter === 'none' ? 'pink' : 'blue',
          groups = {
            main: {
              back: [],
              front: []
            },
            body: {
              back: [],
              front: []
            },
            terminal: {
              back: [],
              front: []
            }
          };
        for (let i = 1; i < samples.length; i++) {
          const a = samples[i - 1],
            b = samples[i],
            x = (a.x + b.x) / 2,
            y = (a.y + b.y) / 2;
          const main = Math.hypot(x, y + o.ringRadius) < o.ringRadius + o.ringHalfRim + wire;
          const phase = main ? 'main' : 'body',
            side = a.z + b.z < 0 ? 'back' : 'front';
          groups[phase][side].push({
            points: [a, b],
            diameter: wire,
            material
          });
        }
        const parts = {};
        for (const phase of ['main', 'body', 'terminal']) {
          parts[phase] = {};
          for (const side of ['back', 'front']) parts[phase][side] = tubeRaster(groups[phase][side], {
            scale: rasterScale,
            rotation: theta - Math.PI / 2
          });
        }
        return {
          parts,
          geometry: {
            wire,
            top,
            end: E,
            topRadius: rt,
            bottomRadius: rb
          }
        };
      }, HARDWARE_DEFAULTS.maxPinkCache, 'pink');
    }
    function preparedPink(anchor, theta, eye, o) {
      const nx = Math.cos(theta),
        ny = Math.sin(theta),
        dx = eye.x - anchor.x,
        dy = eye.y - anchor.y;
      return {
        anchor: {
          ...anchor
        },
        theta,
        eye: {
          ...eye
        },
        raster: pinkRaster({
          x: dx * ny - dy * nx,
          y: dx * nx + dy * ny
        }, o, theta)
      };
    }
    function renderPink(g, p, front, shadow = false, part = 'all') {
      g.save();
      cleanState(g);
      frame(g, p.anchor, p.theta);
      for (const name of part === 'all' ? ['main', 'body', 'terminal'] : [part]) {
        const s = p.raster.parts[name]?.[front ? 'front' : 'back'];
        if (s) stamp(g, s, shadow);
      }
      g.restore();
    }
    function pinkFront(g, p, o, part = 'all') {
      if (o.contactShadow) {
        if (part === 'main' || part === 'all') contact(g, mainCenter(p.anchor, p.theta, o), o.ringRadius, o.ringHalfRim, () => renderPink(g, p, true, true, 'main'));
        if (part === 'terminal' || part === 'all') contact(g, p.eye, o.eyeRadius, o.eyeHalfRim, () => renderPink(g, p, true, true, 'terminal'));
      }
      renderPink(g, p, true, false, part);
    }
    function drawPinkLoopBack(g, anchor, theta, eye, options = {}) {
      requireReady();
      if (!finitePoint(anchor) || !finitePoint(eye) || !Number.isFinite(theta)) return;
      const o = optionsFor(options);
      renderPink(g, preparedPink(anchor, theta, eye, o), false, false, options.part ?? 'all');
    }
    function drawPinkLoopFront(g, anchor, theta, eye, options = {}) {
      requireReady();
      if (!finitePoint(anchor) || !finitePoint(eye) || !Number.isFinite(theta)) return;
      const o = optionsFor(options);
      pinkFront(g, preparedPink(anchor, theta, eye, o), o, options.part ?? 'all');
    }
    const add = (a, b, s = 1) => ({
      x: a.x + b.x * s,
      y: a.y + b.y * s
    });
    const localPoint = (p, origin, theta) => {
      const x = p.x - origin.x,
        y = p.y - origin.y;
      return {
        x: x * Math.sin(theta) - y * Math.cos(theta),
        y: x * Math.cos(theta) + y * Math.sin(theta)
      };
    };
    const worldPoint = (p, origin, theta) => ({
      x: origin.x + p.x * Math.sin(theta) + p.y * Math.cos(theta),
      y: origin.y - p.x * Math.cos(theta) + p.y * Math.sin(theta)
    });
    function ellipseContact(center, n, width, height, q, maxSpread) {
      const t = {
          x: n.y,
          y: -n.x
        },
        bx = width * .395,
        by = height * .434,
        x = q * Math.min(maxSpread, bx * .22),
        y = by * Math.sqrt(Math.max(0, 1 - (x / bx) ** 2));
      return {
        point: add(add(center, t, x), n, y),
        center,
        n,
        t,
        bx,
        by,
        x,
        y
      };
    }
    function cordWrap(rail, width, height, strandWidth) {
      const {
          point: p,
          n,
          t
        } = rail,
        d = height * .066 + strandWidth / 2 + .18,
        b = Math.min(1.45, Math.max(.9, strandWidth * .56), width * .2);
      // A continuous oval around the metal rail. Both visible strands join the
      // same outward point; separate free tails made the short connection read
      // like a tiny rectangular safety pin instead of a soft cord fastening.
      const inside = add(p, n, -d),
        front = add(p, n, d),
        back = front,
        k = b * 4 / 3;
      return {
        rail,
        inside,
        back,
        front,
        backCurve: [back, add(back, t, k), add(inside, t, k), inside],
        frontCurve: [inside, add(inside, t, -k), add(front, t, -k), front]
      };
    }
    function paintCordCurve(g, points, width, texture) {
      let length = 0;
      for (let i = 1; i < 4; i++) length += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
      const steps = Math.max(4, Math.ceil(length / .55)),
        sw = texture.width * .328125;
      // Use the rounded, highlighted left rail of the generated loop. Each strand
      // retains that material's cross-section; no solid-colour line substitutes.
      for (let i = 0; i < steps; i++) {
        const t = (i + .5) / steps,
          p = cubic(points, t),
          sy = (.3 + t * .3) * texture.height,
          sh = Math.max(1, texture.height * .3 / steps),
          h = Math.max(.06, Math.hypot(p.dx, p.dy) / steps * 1.2);
        g.save();
        g.translate(p.x, p.y);
        g.rotate(Math.atan2(p.dy, p.dx) - Math.PI / 2);
        g.drawImage(texture, 0, sy, sw, sh, -width / 2, -h / 2, width, h);
        g.restore();
      }
    }
    function cordRaster(curves, width, filter) {
      const points = curves.flat(),
        bounds = {
          left: Math.min(...points.map(p => p.x)) - width,
          top: Math.min(...points.map(p => p.y)) - width,
          right: Math.max(...points.map(p => p.x)) + width,
          bottom: Math.max(...points.map(p => p.y)) + width
        };
      const texture = cordTexture(filter);
      return raster(bounds, g => {
        for (const curve of curves) paintCordCurve(g, curve, width, texture);
      }, false);
    }
    function preparedBundle(anchor, theta, eye, o, terminal) {
      const center = {
          x: 0,
          y: o.jumpOffset
        },
        n = {
          x: 0,
          y: 1
        },
        endCenter = localPoint(terminal.contact, anchor, theta),
        endN = {
          x: terminal.u.x * Math.sin(theta) - terminal.u.y * Math.cos(theta),
          y: terminal.u.x * Math.cos(theta) + terminal.u.y * Math.sin(theta)
        };
      const geometry = [];
      for (let i = 0; i < o.bundleStrands; i++) {
        const q = i / (o.bundleStrands - 1) * 2 - 1,
          upper = cordWrap(ellipseContact(center, n, o.jumpWidth, o.jumpHeight, q, 1.6), o.jumpWidth, o.jumpHeight, o.bundleWidth),
          lower = cordWrap(ellipseContact(endCenter, endN, terminal.width, terminal.height, q, .6), terminal.width, terminal.height, o.bundleWidth);
        const start = upper.front,
          end = lower.front,
          dx = end.x - start.x,
          dy = end.y - start.y,
          L = Math.hypot(dx, dy) || 1,
          reach = Math.min(8, L * .28),
          sag = Math.min(3, L * .08),
          spread = q * o.bundleSpread;
        const offset = {
          x: -dy / L * spread - Math.cos(theta) * sag,
          y: dx / L * spread + Math.sin(theta) * sag
        };
        const body = [start, add(add(start, n, reach), offset), add(add(end, endN, reach), offset), end];
        geometry.push({
          upper,
          lower,
          body
        });
      }
      const key = [o.bundleWidth, o.cordFilter, ...geometry.flatMap(s => [...s.upper.backCurve, ...s.upper.frontCurve, ...s.body, ...s.lower.backCurve, ...s.lower.frontCurve].flatMap(p => [quant(p.x), quant(p.y)]))].join(',');
      const parts = cached(bundleCache, key, () => {
        const make = select => cordRaster(geometry.map(select), o.bundleWidth, o.cordFilter);
        return {
          mainBack: make(s => s.upper.backCurve),
          mainFront: make(s => s.upper.frontCurve),
          body: make(s => s.body),
          terminalBack: make(s => s.lower.backCurve),
          terminalFront: make(s => s.lower.frontCurve)
        };
      }, HARDWARE_DEFAULTS.maxBundleCache, 'bundle');
      return {
        anchor: {
          ...anchor
        },
        theta,
        geometry,
        parts
      };
    }
    function renderBundle(g, b, part) {
      g.save();
      cleanState(g);
      frame(g, b.anchor, b.theta);
      stamp(g, b.parts[part]);
      g.restore();
    }
    function preparedClasp(start, eye, o) {
      const dx = start.x - eye.x,
        dy = start.y - eye.y,
        L = Math.hypot(dx, dy) || 1,
        u = {
          x: dx / L,
          y: dy / L
        };
      const bottom = add(eye, u, o.eyeRadius),
        distance = Math.hypot(start.x - bottom.x, start.y - bottom.y),
        a = CLASP_CONTACTS.top,
        b = CLASP_CONTACTS.bottom,
        sourceSpan = Math.hypot(b.x - a.x, b.y - a.y);
      const preferredScale = o.claspHeight / CLASP_CONTACTS.height,
        contactSlack = o.jumpHeight * .066 + preferredScale * 12;
      // Absorb a sub-wire gap by uniform scale. A 0.1px transition still overlaps
      // the jump, so switching its whole upper eye to the foreground would pop.
      const scale = distance <= sourceSpan * preferredScale + contactSlack ? Math.max(.01, distance) / sourceSpan : preferredScale,
        span = sourceSpan * scale,
        top = add(bottom, u, span);
      const rotation = Math.atan2(-u.y, -u.x) - Math.atan2(b.y - a.y, b.x - a.x),
        transition = Math.max(0, distance - span);
      // bottom is already on the near eye rim; split only around that rim, not another full hole radius above it.
      const terminalCut = Math.max(CLASP_CONTACTS.height * .58, b.y - (o.eyeHalfRim + 2) / scale);
      return {
        start: {
          ...start
        },
        eye: {
          ...eye
        },
        top,
        bottom,
        u,
        scale,
        rotation,
        span,
        transition,
        direct: transition < .05,
        terminalCut,
        contactSlack,
        chain: transition > .05 ? preparedChain(start, top, {
          chainWidth: Math.min(o.chainWidth, 4.6)
        }) : null
      };
    }
    function claspCrop(g, c, x, y, w, h, shadow = false) {
      if (w <= 0 || h <= 0) return;
      const im = shadow ? assets.claspShadow : assets.clasp,
        b = CLASP_CONTACTS.bottom;
      g.save();
      cleanState(g);
      g.translate(c.bottom.x, c.bottom.y);
      g.rotate(c.rotation);
      g.scale(c.scale, c.scale);
      g.drawImage(im, x / 128 * im.width, y / 320 * im.height, w / 128 * im.width, h / 320 * im.height, x - b.x, y - b.y, w, h);
      g.restore();
    }
    function claspPart(g, c, part, front = false, shadow = false) {
      const split = part === 'main' ? CLASP_CONTACTS.top.x : CLASP_CONTACTS.bottom.x,
        y = part === 'main' ? 0 : c.terminalCut,
        h = part === 'main' ? CLASP_CONTACTS.topCut : 320 - y;
      claspCrop(g, c, front ? 0 : split, y, front ? split : 128 - split, h, shadow);
    }
    function claspBody(g, c) {
      renderChain(g, c.chain);
      const y = c.direct ? CLASP_CONTACTS.topCut : 0;
      claspCrop(g, c, 0, y, 128, c.terminalCut - y);
    }

    /** Preferred scene API. Keep the returned object for all passes in this frame.
     * `kind`: 'metal' (unchanged default), 'pink'/'rope' (direct folded cord),
     * 'bundle' (jump + 2/3 textured strands + terminal ring), or 'clasp'.
     * Cord options: pinkWidth, pinkEndWidth, cordFilter; bundleWidth/Strands/Spread.
     * claspHeight is the preferred uniform size; short gaps scale it down. Gaps
     * within the two metal rails' thickness are absorbed by slight uniform scale;
     * longer gaps get only the remaining chain. `eye` is the hole centre.
     * Reprepare when anchor/eye/angle/options changes, not between render passes.
     */
    function prepareConnection(anchor, theta, eye, options = {}) {
      requireReady();
      if (!finitePoint(anchor) || !finitePoint(eye) || !Number.isFinite(theta)) return null;
      const o = optionsFor(options),
        kind = ['pink', 'rope', 'bundle', 'clasp'].includes(options.kind) ? options.kind : 'metal',
        connection = {
          kind,
          anchor: {
            ...anchor
          },
          theta,
          eye: {
            ...eye
          },
          options: o
        };
      if (isRope(connection)) {
        connection.terminal = cordTerminalGeometry(eye, anchor, o);
        connection.pink = preparedPink(anchor, theta, connection.terminal.chainContact, o);
        return connection;
      }
      connection.start = chainStart(anchor, theta, o);
      connection.terminal = terminalGeometry(eye, connection.start, o);
      connection.end = connection.terminal.chainContact;
      if (kind === 'bundle') {
        connection.bundle = preparedBundle(anchor, theta, eye, o, connection.terminal);
        return connection;
      }
      if (kind === 'clasp') {
        connection.clasp = preparedClasp(connection.start, eye, o);
        return connection;
      }
      connection.chain = preparedChain(connection.start, connection.end, {
        chainWidth: o.chainWidth,
        control: options.normalToRing ? {
          x: (connection.start.x + connection.end.x) / 2,
          y: (connection.start.y + connection.end.y) / 2
        } : options.control
      });
      return connection;
    }
    const isRope = c => c.kind === 'pink' || c.kind === 'rope';
    function drawConnectionMainBack(g, c) {
      if (!c) return;
      if (isRope(c)) {
        renderPink(g, c.pink, false, false, 'main');
        return;
      }
      if (c.kind === 'bundle') renderBundle(g, c.bundle, 'mainBack');
      if (c.kind === 'clasp' && c.clasp.direct) claspPart(g, c.clasp, 'main', false);
      jumpRaw(g, c.anchor, c.theta, false, jumpDimensions(c.options));
    }
    function drawConnectionMainFront(g, c) {
      if (!c) return;
      if (isRope(c)) {
        pinkFront(g, c.pink, c.options, 'main');
        return;
      }
      const o = c.options,
        dims = jumpDimensions(o);
      if (o.contactShadow) contact(g, mainCenter(c.anchor, c.theta, o), o.ringRadius, o.ringHalfRim, () => jumpRaw(g, c.anchor, c.theta, true, dims, true));
      jumpRaw(g, c.anchor, c.theta, true, dims);
      if (c.kind === 'bundle') renderBundle(g, c.bundle, 'mainFront');
      if (c.kind === 'clasp' && c.clasp.direct) claspPart(g, c.clasp, 'main', true);
    }
    function drawConnectionBody(g, c) {
      if (!c) return;
      if (c.kind === 'metal') renderChain(g, c.chain);else if (c.kind === 'bundle') renderBundle(g, c.bundle, 'body');else if (c.kind === 'clasp') claspBody(g, c.clasp);else {
        renderPink(g, c.pink, false, false, 'body');
        ropeTerminal(g, c.terminal, false, true);
        ropeTerminal(g, c.terminal, true, true);
        renderPink(g, c.pink, true, false, 'body');
      }
    }
    function drawConnectionTerminalBack(g, c) {
      if (!c) return;
      if (isRope(c)) {
        ropeTerminal(g, c.terminal, false);
        return;
      }
      if (c.kind === 'clasp') {
        claspPart(g, c.clasp, 'terminal', false);
        return;
      }
      if (c.kind === 'bundle') renderBundle(g, c.bundle, 'terminalBack');
      terminalRaw(g, c.terminal, false);
    }
    function drawConnectionTerminalFront(g, c) {
      if (!c) return;
      if (isRope(c)) {
        if (c.options.contactShadow) contact(g, c.eye, c.options.eyeRadius, c.options.eyeHalfRim, () => ropeTerminal(g, c.terminal, true, false, true));
        ropeTerminal(g, c.terminal, true);
        return;
      }
      if (c.kind === 'clasp') {
        if (c.options.contactShadow) contact(g, c.eye, c.options.eyeRadius, c.options.eyeHalfRim, () => claspPart(g, c.clasp, 'terminal', true, true));
        claspPart(g, c.clasp, 'terminal', true);
        return;
      }
      const o = c.options,
        t = c.terminal;
      if (o.contactShadow) contact(g, c.eye, t.radius, t.halfRim, () => terminalRaw(g, t, true, true));
      terminalRaw(g, t, true);
      if (c.kind === 'bundle') renderBundle(g, c.bundle, 'terminalFront');
    }
    // Convenience names retain explicit selectors. Never render all terminal fronts
    // last when charms overlap: use the five-pass methods above instead.
    function drawConnectionBack(g, c, {
      part = 'all'
    } = {}) {
      if (part === 'all' || part === 'main') drawConnectionMainBack(g, c);
      if (part === 'all' || part === 'terminal') drawConnectionTerminalBack(g, c);
    }
    function drawConnectionFront(g, c, {
      part = 'all',
      mainOnly = false,
      endOnly = false
    } = {}) {
      if (mainOnly) part = 'main';
      if (endOnly) part = 'terminal';
      if (part === 'all' || part === 'main') drawConnectionMainFront(g, c);
      if (part === 'all' || part === 'terminal') drawConnectionTerminalFront(g, c);
    }
    return {
      HARDWARE_DEFAULTS,
      HARDWARE_GEOMETRY,
      CLASP_CONTACTS,
      initHardware,
      isHardwareReady,
      clearHardwareCache,
      getHardwareStats,
      drawAttachmentBack,
      drawAttachmentFront,
      chainStart,
      terminalGeometry,
      drawTerminalBack,
      drawTerminalFront,
      drawChain,
      drawPinkLoopBack,
      drawPinkLoopFront,
      prepareConnection,
      drawConnectionMainBack,
      drawConnectionMainFront,
      drawConnectionBody,
      drawConnectionTerminalBack,
      drawConnectionTerminalFront,
      drawConnectionBack,
      drawConnectionFront
    };
  })();
  const Layout = (() => {
    const {
      chainStart
    } = Hardware;
    // All dimensions share one scale. The final view transform moves/scales the whole
    // assembled keychain, never an individual eye or connector.
    const PX_PER_MM = 1.4;
    const RING = {
      x: 195,
      y: 145,
      radius: 65,
      halfRim: 5.5
    };
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const rad = d => d * Math.PI / 180;
    // The chain leaves along the ring normal. Keep anchors on the lower arc so
    // radial links open the silhouette gently instead of splaying sideways.
    const slots = {
      1: [90],
      2: [110, 70],
      3: [118, 94, 62],
      4: [122, 104, 82, 60],
      5: [124, 109, 93, 77, 58],
      6: [126, 112, 98, 84, 70, 56],
      7: [126, 114, 102, 90, 78, 66, 54]
    };
    function slot(index, count) {
      return rad(slots[count]?.[index] ?? 128 - index / (count - 1) * 76);
    }
    function anchor(item) {
      return {
        x: RING.x + Math.cos(item.theta) * RING.radius,
        y: RING.y + Math.sin(item.theta) * RING.radius
      };
    }
    // Campus card always stays behind every other charm, including during drag.
    // SD sits just in front of the cat spray, below the remaining charms.
    // Pony stays readable as the outer silhouette; a dragged charm still lifts above it.
    function backToFront(items, liftedId = null) {
      return items.slice().sort((a, b) => {
        if (a === b) return 0;
        if (a.id === 'campus' && b.id !== 'campus') return -1;
        if (b.id === 'campus' && a.id !== 'campus') return 1;
        if (a.id === liftedId) return 1;
        if (b.id === liftedId) return -1;
        if (a.id === 'sanitizer' && b.id !== 'sanitizer') return -1;
        if (b.id === 'sanitizer' && a.id !== 'sanitizer') return 1;
        if (a.id === 'sd' && b.id !== 'sd') return -1;
        if (b.id === 'sd' && a.id !== 'sd') return 1;
        if (a.id === 'pony' && b.id !== 'pony') return 1;
        if (b.id === 'pony' && a.id !== 'pony') return -1;
        const depth = anchor(a).y - anchor(b).y;
        return Math.abs(depth) > 1e-7 ? depth : b.theta - a.theta;
      });
    }
    function imageRect(p, b, im, physical) {
      const body = physical?.body || [b.left, b.top, b.right, b.bottom],
        axis = physical?.axis || p.axis || 'height';
      const fraction = axis === 'width' ? body[2] - body[0] : body[3] - body[1];
      const rawSize = axis === 'width' ? im.naturalWidth : im.naturalHeight;
      const scale = (physical?.mm || p.mm) * PX_PER_MM / (fraction * rawSize);
      const w = im.naturalWidth * scale,
        h = im.naturalHeight * scale;
      return {
        x: -p.eye[0] * w,
        y: -p.eye[1] * h,
        w,
        h,
        b,
        eyeRadius: physical ? physical.eyeRadius * w + (physical.eyeHalfRim || .8) : p.eyeRadius || 2.5
      };
    }
    function pose(item, p, r, exporting = false) {
      const a = anchor(item),
        bearing = chainStart(a, item.theta, {
          jumpHeight: 23,
          ...p.hardware
        });
      // Resting attachments follow the approved ring normal. While moving,
      // the chain pivots at its bearing and carries the eyelet on a fixed-length arc.
      const chainAngle = item.theta + (exporting ? 0 : item.chainSwing || 0);
      const normal = {
        x: Math.cos(chainAngle),
        y: Math.sin(chainAngle)
      };
      const eye = {
        x: bearing.x + normal.x * (p.chain + 4),
        y: bearing.y + normal.y * (p.chain + 4)
      };
      // Body rotation is independent of chain rotation, producing a delayed
      // weighted follow-through. Resting lean and export composition are unchanged.
      const sway = exporting ? 0 : item.swing;
      const angle = clamp((item.theta - Math.PI / 2) * .45, rad(-18), rad(18)) + sway;
      const b = r.b,
        c = Math.cos(angle),
        sn = Math.sin(angle);
      const corners = [[b.left, b.top], [b.right, b.top], [b.right, b.bottom], [b.left, b.bottom]].map(([u, v]) => {
        const x = r.x + u * r.w,
          y = r.y + v * r.h;
        return {
          x: eye.x + x * c - y * sn,
          y: eye.y + x * sn + y * c
        };
      });
      return {
        a,
        eye,
        r,
        angle,
        chainAngle,
        corners,
        phase: exporting ? 1 : Math.min(item.arrival, 1)
      };
    }
    function fitScene(poses, bottom = 378, topEdge = 88) {
      const points = [{
        x: RING.x - RING.radius - 8,
        y: RING.y - RING.radius - 8
      }, {
        x: RING.x + RING.radius + 10,
        y: RING.y + RING.radius + 10
      }, ...poses.flatMap(p => p.corners)];
      const left = Math.min(...points.map(p => p.x)) - 5,
        right = Math.max(...points.map(p => p.x)) + 8,
        top = Math.min(...points.map(p => p.y)) - 4,
        low = Math.max(...points.map(p => p.y)) + 9;
      // Anchor the ring itself to the canvas midline. An asymmetric charm such as
      // the pony must not pull the entire assembly sideways when its bounds change.
      // Fit the furthest side into the same 30px inset on either side of this axis.
      const halfWidth = Math.max(RING.x - left, right - RING.x);
      const s = Math.min(poses.length ? 1.3 : 1, 165 / halfWidth, (bottom - topEdge) / (low - top));
      const x = RING.x * (1 - s),
        y = (topEdge + bottom) / 2 - (top + low) / 2 * s;
      return {
        s,
        x,
        y,
        bounds: {
          left: x + left * s,
          right: x + right * s,
          top: y + top * s,
          bottom: y + low * s,
          centerX: x + (left + right) / 2 * s,
          centerY: (topEdge + bottom) / 2,
          ringCenterX: RING.x
        }
      };
    }
    return {
      PX_PER_MM,
      RING,
      clamp,
      rad,
      slot,
      anchor,
      backToFront,
      imageRect,
      pose,
      fitScene
    };
  })();
  const Studio = (() => {
    // The viewport and exported PNG use exactly the same backdrop painter.
    // Reference: neutral-white flash on metal; restrained shadows for suspended hardware.
    function drawStudioBackground(g, w, h, theme, denim) {
      g.save();
      g.clearRect(0, 0, w, h);
      if (theme === 'denim') {
        const s = Math.max(w / denim.naturalWidth, h / denim.naturalHeight);
        g.drawImage(denim, (w - denim.naturalWidth * s) / 2, (h - denim.naturalHeight * s) / 2, denim.naturalWidth * s, denim.naturalHeight * s);
      } else {
        // R21: blue field, white lower light; same stops as the loading CSS.
        const base = g.createLinearGradient(0, 0, 0, h);
        base.addColorStop(0, '#085cab');
        base.addColorStop(.30, '#3886c2');
        base.addColorStop(.65, '#a1c7e1');
        base.addColorStop(1, '#f4f8fc');
        g.fillStyle = base;
        g.fillRect(0, 0, w, h);
      }
      g.restore();
    }
    function drawFlashGlint(g, x, y, size, intensity = 1, rotation = -.35) {
      g.save();
      g.translate(x, y);
      const opacity = g.globalAlpha * intensity;
      g.globalAlpha = opacity;
      g.shadowColor = 'transparent';
      g.filter = 'none';
      const bloom = g.createRadialGradient(0, 0, 0, 0, 0, size * 2.1);
      bloom.addColorStop(0, '#ffffffff');
      bloom.addColorStop(.07, '#fffffffa');
      bloom.addColorStop(.20, '#f8ffffb0');
      bloom.addColorStop(.43, '#ddf5ff38');
      bloom.addColorStop(1, '#ccecff00');
      g.fillStyle = bloom;
      g.fillRect(-size * 2.1, -size * 2.1, size * 4.2, size * 4.2);
      g.rotate(rotation);
      const rays = g.createRadialGradient(0, 0, 0, 0, 0, size * 2.15);
      rays.addColorStop(0, '#ffffffff');
      rays.addColorStop(.25, '#fffffff2');
      rays.addColorStop(.7, '#f4ffff80');
      rays.addColorStop(1, '#d8f7ff00');
      g.fillStyle = rays;
      g.beginPath();
      g.moveTo(-size, 0);
      g.bezierCurveTo(-size * .12, -.18, -.4, -size * .12, 0, -size * 1.9);
      g.bezierCurveTo(.4, -size * .12, size * .12, -.18, size, 0);
      g.bezierCurveTo(size * .12, .18, .4, size * .12, 0, size * 1.9);
      g.bezierCurveTo(-.4, size * .12, -size * .12, .18, -size, 0);
      g.fill();
      g.globalAlpha = opacity * .32;
      g.rotate(.78);
      g.beginPath();
      g.moveTo(-size * .65, 0);
      g.lineTo(-.4, -.4);
      g.lineTo(0, -size * .88);
      g.lineTo(.4, -.4);
      g.lineTo(size * .65, 0);
      g.lineTo(.4, .4);
      g.lineTo(0, size * .88);
      g.lineTo(-.4, .4);
      g.closePath();
      g.fill();
      g.globalAlpha = opacity;
      g.fillStyle = '#ffffff';
      g.beginPath();
      g.arc(0, 0, 1.05, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }

    // Canvas shadow dimensions ignore the current transform. Normalize them so
    // viewport DPR, composed scale and 3x retain the same physical light.
    function applyStudioShadow(g, x, y, blur, color) {
      const t = g.getTransform(),
        s = Math.hypot(t.a, t.b);
      g.shadowColor = color;
      g.shadowBlur = blur * s;
      g.shadowOffsetX = x * s;
      g.shadowOffsetY = y * s;
    }
    return {
      drawStudioBackground,
      drawFlashGlint,
      applyStudioShadow
    };
  })();
  const Reflection = (() => {
    // Keep the original silver shading and use optical stars as the light accent.
    // Their small built-in bloom follows the star; no extra white surface is painted.
    const {
      drawFlashGlint
    } = Studio;
    const TAU = Math.PI * 2;

    // Bright, brief optical glints anchored to measured specular pixels.
    // A scene-wide schedule permits one ring, one charm and one connector glint.
    const SPARKLE_POINTS = {
      "courage": [[0.14024, 0.75235]],
      "pink-star": [[0.27539, 0.54753], [0.40039, 0.17969]],
      "star-strand": [[0.50414, 0.12937], [0.50414, 0.75829]],
      "sd": [[0.26025, 0.21969], [0.77718, 0.79886]],
      "glove": [[0.2201, 0.48086], [0.60048, 0.65072]],
      "pegasus": [[0.72169, 0.27831], [0.33493, 0.61324]],
      "comb": [[0.52353, 0.20499], [0.46134, 0.69818]],
      "sanitizer": [[0.35254, 0.47201], [0.65137, 0.83984]]
    };
    const SPARKLE_SIZE = {
      courage: 7.6,
      'pink-star': 7.0,
      'star-strand': 5.4,
      sd: 5.9,
      glove: 6.0,
      pegasus: 6.3,
      comb: 5.6,
      sanitizer: 5.3
    };
    function smoothLight(a, b, x) {
      const u = Math.max(0, Math.min(1, (x - a) / (b - a)));
      return u * u * (3 - 2 * u);
    }
    function sparklePulse(time, offset, period, life) {
      const phase = ((time - offset) % period + period) % period;
      if (phase >= life) return 0;
      return smoothLight(0, .24, phase) * (1 - smoothLight(.58, life, phase));
    }
    function sparklePlan(ids, seconds) {
      const time = Math.max(0, seconds),
        all = [...ids].sort(),
        reflective = all.filter(id => Object.hasOwn(SPARKLE_POINTS, id));
      // About 20% fewer automatic flashes. Keep each flash's own fade and peak
      // unchanged; the extra time is a quiet gap, not a longer white glow.
      const cadence = 1.25,
        bodyPeriod = 1.9 * cadence,
        ringPeriod = 5.4 * cadence,
        hardwarePeriod = 4.7 * cadence;
      const slot = Math.floor(time / bodyPeriod),
        body = {};
      if (reflective.length) {
        const id = reflective[slot % reflective.length],
          points = SPARKLE_POINTS[id];
        body[id] = {
          pulse: sparklePulse(time, 0, bodyPeriod, 1.55),
          point: points[Math.floor(slot / reflective.length) % points.length]
        };
      }
      const cycle = Math.floor(time / hardwarePeriod);
      return {
        ringMain: sparklePulse(time, 0, ringPeriod, 1.75),
        ringSecond: sparklePulse(time, ringPeriod / 2, ringPeriod, 1.40),
        body,
        hardware: all.length ? {
          id: all[cycle % all.length],
          pulse: sparklePulse(time, 1.65 * cadence, hardwarePeriod, 1.15),
          terminal: cycle % 2 === 0
        } : null
      };
    }
    function drawOpticalSparkle(g, x, y, size, pulse, rotation) {
      if (pulse < .012) return;
      g.save();
      g.globalCompositeOperation = 'screen';
      drawFlashGlint(g, x, y, size * (.76 + .24 * pulse), pulse, rotation);
      // Thin, legible diffraction rays emerge only during the flash. They are
      // longer than the bright core, so the effect reads at phone size.
      g.translate(x, y);
      g.rotate(rotation);
      g.globalAlpha *= pulse;
      g.lineWidth = .7;
      g.lineCap = 'round';
      for (const length of [size * 1.12, size * 1.58]) {
        const ray = g.createLinearGradient(-length, 0, length, 0);
        ray.addColorStop(0, '#ffffff00');
        ray.addColorStop(.22, '#f5ffff9c');
        ray.addColorStop(.44, '#ffffffff');
        ray.addColorStop(.56, '#ffffffff');
        ray.addColorStop(.78, '#f5ffff9c');
        ray.addColorStop(1, '#ffffff00');
        g.strokeStyle = ray;
        g.beginPath();
        g.moveTo(-length, 0);
        g.lineTo(length, 0);
        g.stroke();
        g.rotate(Math.PI / 2);
      }
      g.restore();
    }
    // A brief, non-repeating welcome glint for newly attached charms. Its clock
    // is the existing attachment animation, so undo/clear/export cannot retain it.
    function isArriving(item) {
      return Number.isFinite(item.attachAge) && item.attachAge >= 0 && item.attachAge < 1.14;
    }
    function arrivalSparkles(key, age) {
      if (!Number.isFinite(age) || age < 0 || age >= 1.14) return [];
      const points = SPARKLE_POINTS[key] || [],
        base = SPARKLE_SIZE[key] || 5.6;
      const flashes = [{
        kind: 'anchor',
        delay: 0,
        size: 5.5
      }, points[0] ? {
        kind: 'surface',
        point: points[0],
        delay: .14,
        size: base * .96
      } : {
        kind: 'eye',
        delay: .14,
        size: 4.8
      }, points[1] ? {
        kind: 'surface',
        point: points[1],
        delay: .34,
        size: base * .78
      } : points[0] ? {
        kind: 'eye',
        delay: .34,
        size: 4.8
      } : {
        kind: 'chain',
        delay: .34,
        size: 4.0
      }];
      return flashes.map(f => {
        const t = age - f.delay;
        const pulse = t < 0 || t >= .78 ? 0 : smoothLight(0, .12, t) * (1 - smoothLight(.24, .78, t));
        return {
          ...f,
          pulse
        };
      });
    }
    function drawArrivalTwinkle(g, item, d) {
      for (const flash of arrivalSparkles(item.id, item.attachAge)) {
        if (flash.pulse < .012) continue;
        let point;
        if (flash.kind === 'surface') {
          const [u, v] = flash.point,
            x = d.r.x + u * d.r.w,
            y = d.r.y + v * d.r.h,
            co = Math.cos(d.angle),
            si = Math.sin(d.angle);
          point = {
            x: d.eye.x + x * co - y * si,
            y: d.eye.y + x * si + y * co
          };
        } else if (flash.kind === 'anchor') point = d.a;else if (flash.kind === 'eye') point = {
          x: d.eye.x - d.r.eyeRadius * .65,
          y: d.eye.y - d.r.eyeRadius * .65
        };else point = {
          x: d.a.x + (d.eye.x - d.a.x) * .52,
          y: d.a.y + (d.eye.y - d.a.y) * .52
        };
        drawOpticalSparkle(g, point.x, point.y, flash.size, flash.pulse, -.30);
      }
    }
    function drawGestureTwinkle(g, item, d, age, power, kind) {
      const points = SPARKLE_POINTS[item.id] || [];
      const flashes = [{
        kind: kind === 'release' ? 'eye' : 'anchor',
        delay: 0,
        size: 5.6
      }, points[0] ? {
        kind: 'surface',
        point: points[0],
        delay: .14,
        size: (SPARKLE_SIZE[item.id] || 5.6) * .92
      } : {
        kind: 'eye',
        delay: .14,
        size: 4.8
      }];
      for (const flash of flashes) {
        const t = age - flash.delay,
          pulse = t < 0 || t >= .60 ? 0 : smoothLight(0, .08, t) * (1 - smoothLight(.20, .60, t)) * power;
        if (pulse < .012) continue;
        let point;
        if (flash.kind === 'surface') {
          const [u, v] = flash.point,
            x = d.r.x + u * d.r.w,
            y = d.r.y + v * d.r.h,
            co = Math.cos(d.angle),
            si = Math.sin(d.angle);
          point = {
            x: d.eye.x + x * co - y * si,
            y: d.eye.y + x * si + y * co
          };
        } else point = flash.kind === 'anchor' ? d.a : {
          x: d.eye.x - d.r.eyeRadius * .65,
          y: d.eye.y - d.r.eyeRadius * .65
        };
        drawOpticalSparkle(g, point.x, point.y, flash.size, pulse, -.3);
      }
    }
    function drawMaterialTwinkle(g, key, rect, angle, light) {
      const flash = light.sparkles?.body[key];
      if (!flash) return;
      const [u, v] = flash.point;
      drawOpticalSparkle(g, rect.x + u * rect.w, rect.y + v * rect.h, SPARKLE_SIZE[key], flash.pulse, -.35 - angle);
    }
    function drawHardwareTwinkle(g, item, d, light, connection) {
      const flash = light.sparkles?.hardware;
      if (!flash || flash.id !== item.id) return;
      const p = flash.terminal && connection?.kind === 'metal' ? {
        x: d.eye.x - d.r.eyeRadius * .65,
        y: d.eye.y - d.r.eyeRadius * .65
      } : d.a;
      drawOpticalSparkle(g, p.x, p.y, 4.5, flash.pulse * .88, -.30);
    }
    function studioLight(seconds = 2.4) {
      const phase = seconds * TAU / 6.6;
      return {
        seconds,
        azimuth: -2.42 + Math.sin(phase) * .66,
        sweep: 245 + Math.sin(phase - .7) * 170,
        strength: .98 + .10 * Math.sin(phase + .4),
        glint: Math.pow(Math.max(0, Math.cos(phase - .6)), 4)
      };
    }

    // Play keeps the star locations calm; local stars and their small bloom fade
    // together while the approved charm sway supplies the natural movement.
    function calmStudioLight(seconds = 0) {
      const breath = Math.sin(seconds * TAU / 18);
      return {
        seconds: .8,
        azimuth: -2.15,
        sweep: 255,
        strength: 1.01 + .025 * breath,
        glint: .82 + .06 * breath
      };
    }

    // Each optical star already includes its own small, synchronized bloom.
    // Preserve the chrome image underneath instead of washing out an arc of metal.
    function ringHighlights(light) {
      return [{
        angle: light.azimuth,
        pulse: light.sparkles?.ringMain ?? light.glint,
        size: 10.8,
        edge: .9,
        rotation: -.35
      }, {
        angle: .62,
        pulse: light.sparkles?.ringSecond || 0,
        size: 7.6,
        edge: .2,
        rotation: -.22
      }];
    }
    function drawRingTwinkle(g, cx, cy, radius, halfRim, light) {
      for (const flash of ringHighlights(light)) {
        const edge = radius + halfRim * flash.edge;
        drawOpticalSparkle(g, cx + Math.cos(flash.angle) * edge, cy + Math.sin(flash.angle) * edge, flash.size, flash.pulse, flash.rotation);
      }
    }
    return {
      studioLight,
      calmStudioLight,
      drawRingTwinkle,
      ringHighlights,
      sparklePlan,
      drawMaterialTwinkle,
      drawHardwareTwinkle,
      isArriving,
      arrivalSparkles,
      drawArrivalTwinkle,
      drawGestureTwinkle
    };
  })();
  const Interaction = (() => {
    const MAX_SWAY = .115,
      ATTACH_MAX_SWAY = .135,
      DRAG_MAX_SWAY = .17,
      CYCLE = 19.6;
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const smooth = (a, b, t) => {
      const u = clamp((t - a) / (b - a), 0, 1);
      return u * u * u * (u * (u * 6 - 15) + 10);
    };
    // Effective chain length, body centre of mass, rotational inertia and drag.
    // Shape changes the period; furry / broad bodies dissipate energy sooner.
    const shapes = {
      courage: [56, 81, .25, 1.8],
      'star-strand': [18, 88, .35, 2.05],
      'pink-star': [16, 68, .4, 2.2],
      pony: [68, 24, .65, 2.2],
      glove: [24, 47, .5, 2],
      pegasus: [30, 28, .55, 1.9],
      sd: [60, 39, .35, 1.85],
      sanitizer: [32, 74, .4, 2.25],
      lipstick: [28, 72, .24, 1.95],
      campus: [36, 57, .45, 2.2],
      comb: [54, 88, .3, 1.8]
    };
    const traits = new Map();
    function trait(id) {
      if (!traits.has(id)) {
        let hash = 0;
        for (const c of id) hash = (hash * 31 + c.charCodeAt(0)) % 997;
        const [chain, body, inertia, damping] = shapes[id] || [36, 60, .35, 2];
        traits.set(id, {
          chain,
          body,
          inertia,
          damping,
          seed: hash / 997,
          amplitude: .006
        });
      }
      return traits.get(id);
    }
    function wake(item) {
      item.quietUntil = (item.motionAge || 0) + 5.8;
    }
    function attach(item) {
      const p = trait(item.id),
        side = item.theta < Math.PI / 2 ? -1 : 1;
      // A slightly larger release arc carries more weight into the first downswing.
      // The body lags behind the connector; keep the same natural damping and rest.
      item.attachAge = 0;
      item.chainSwing = side * (.088 + p.seed * .014);
      item.swing = item.chainSwing * .76;
      item.chainVelocity = -side * .032;
      item.velocity = 0;
      wake(item);
    }
    function nudge(item, speed) {
      item.chainVelocity = (item.chainVelocity || 0) + clamp(speed, -.19, .19);
      item.velocity = (item.velocity || 0) + clamp(speed * .25, -.05, .05);
      wake(item);
    }
    function pull(item, speed) {
      item.dragLean = clamp(speed * .00026, -.11, .11);
      wake(item);
    }
    function followAnchor(item, delta, held) {
      if (!held && !(item.dragSettle > 0)) return;
      // Retain orientation as the upper attachment moves. A rightward drag
      // leaves the weight to the left; the body follows later than the chain.
      item.chainSwing = clamp((item.chainSwing || 0) - delta * .72, -DRAG_MAX_SWAY, DRAG_MAX_SWAY);
      item.swing = clamp(item.swing - delta * .28, -DRAG_MAX_SWAY, DRAG_MAX_SWAY);
    }
    function release(item, speed) {
      item.dragSettle = 1.6;
      nudge(item, -speed * .00013);
      item.dragLean = 0;
    }
    function ambient(item, clock) {
      const p = trait(item.id),
        elapsed = Math.max(0, clock - 8),
        cycle = Math.floor(elapsed / CYCLE);
      const t = clock < 8 ? -1 : elapsed % CYCLE - p.seed * .7;
      const envelope = smooth(0, 2.2, t) * (1 - smooth(2.5, 6.5, t));
      const age = item.motionAge || 0,
        gate = smooth(5.8, 7, age) * smooth(item.quietUntil || 0, (item.quietUntil || 0) + 1.2, age);
      const strength = .82 + .18 * ((cycle * 37 + Math.floor(p.seed * 41)) % 53) / 53;
      return {
        target: p.amplitude * strength * (cycle % 2 ? -1 : 1) * envelope * gate,
        envelope: envelope * gate
      };
    }
    function step(item, seconds, held = false, clock = 0) {
      const p = trait(item.id),
        count = Math.max(1, Math.ceil(seconds * 180)),
        dt = seconds / count;
      item.chainSwing = item.chainSwing || 0;
      item.chainVelocity = item.chainVelocity || 0;
      item.motionAge = item.motionAge || 0;
      item.hangMix = item.hangMix || 0;
      for (let i = 0; i < count; i++) {
        item.motionAge += dt;
        if (Number.isFinite(item.attachAge)) {
          item.attachAge += dt;
          if (item.attachAge >= 3.6) delete item.attachAge;
        }
        if (held) wake(item);
        item.dragLean = (item.dragLean || 0) * Math.exp(-dt * 5);
        item.hangMix += (Number(held) - item.hangMix) * (1 - Math.exp(-dt * (held ? 9 : 3.2)));
        item.dragSettle = Math.max(0, (item.dragSettle || 0) - dt);
        const idle = ambient(item, clock - seconds + (i + 1) * dt);
        const down = clamp((Math.PI / 2 - item.theta) * .22, -.10, .10) * item.hangMix;
        const goal = (held ? item.dragLean : idle.target) + down;
        item.ambientEnvelope = held ? 0 : idle.envelope;
        // Two coupled pendulums. The connector keeps a constant length; the body
        // has its own inertia about the eyelet. No scale/stretch/bounce animation.
        const q = item.chainSwing,
          a = item.swing,
          v = item.chainVelocity,
          w = item.velocity;
        const l = p.chain,
          b = p.body,
          m = 1.16,
          g = 1450,
          delta = q - a;
        const A = m * l * l,
          B = l * b * Math.cos(delta),
          C = b * b * (1 + p.inertia),
          det = A * C - B * B;
        const F = -l * b * Math.sin(delta) * w * w - m * g * l * Math.sin(q - goal);
        const G = l * b * Math.sin(delta) * v * v - g * b * Math.sin(a - goal);
        const damping = held ? 2.5 : p.damping;
        item.chainVelocity += ((C * F - B * G) / det - damping * v) * dt;
        item.velocity += ((A * G - B * F) / det - damping * w) * dt;
        item.chainSwing += item.chainVelocity * dt;
        item.swing += item.velocity * dt;
        // Soft safety stops affect only extreme gestures, never normal settling.
        const limit = Math.max(Number.isFinite(item.attachAge) ? ATTACH_MAX_SWAY : MAX_SWAY, MAX_SWAY + (DRAG_MAX_SWAY - MAX_SWAY) * Math.max(item.hangMix, Math.min(1, item.dragSettle)));
        if (Math.abs(item.chainSwing) > limit) {
          item.chainSwing = clamp(item.chainSwing, -limit, limit);
          item.chainVelocity *= .15;
        }
        if (Math.abs(item.swing) > limit) {
          item.swing = clamp(item.swing, -limit, limit);
          item.velocity *= .15;
        }
      }
      if (!held && item.ambientEnvelope < .001 && Math.max(Math.abs(item.swing), Math.abs(item.chainSwing)) < .00012 && Math.max(Math.abs(item.velocity), Math.abs(item.chainVelocity)) < .0006) {
        item.swing = 0;
        item.velocity = 0;
        item.chainSwing = 0;
        item.chainVelocity = 0;
      }
    }
    return {
      step,
      attach,
      wake,
      nudge,
      pull,
      followAnchor,
      release,
      ambient,
      MAX_SWAY,
      ATTACH_MAX_SWAY,
      DRAG_MAX_SWAY,
      CYCLE
    };
  })();
  const Host = (() => {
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
        started = false;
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
          send('ready');
          return;
        }
        if (data.type === 'activity') {
          onActivity(data.active === true);
          return;
        }
        if (data.type !== 'start') return;
        if (started) {
          send('started');
          return;
        }
        if (requested) return;
        requested = true;
        onActivity(true);
        onStart();
      }
      if (active) {
        win.addEventListener('message', receive);
        send('ready');
      }
      return Object.freeze({
        active,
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
    return {
      installHostStart
    };
  })();
  const {
    drawStudioBackground,
    applyStudioShadow
  } = Studio;
  const {
    studioLight,
    calmStudioLight,
    drawRingTwinkle
  } = Reflection;
  const {
    initHardware,
    prepareConnection,
    drawConnectionMainBack,
    drawConnectionMainFront,
    drawConnectionBody,
    drawConnectionTerminalBack,
    drawConnectionTerminalFront
  } = Hardware;
  const {
    RING,
    rad,
    clamp,
    slot,
    anchor,
    imageRect: layoutRect,
    pose: layoutPose,
    fitScene,
    backToFront
  } = Layout;
  const {
    installHostStart
  } = Host;
  const $ = s => document.querySelector(s),
    canvas = $('#scene'),
    ctx = canvas.getContext('2d');
  for (const [id, key] of [['undo', 'UNDO'], ['remove', 'REMOVE'], ['clear', 'CLEAR'], ['save', 'SAVE']]) {
    $('#' + id).setAttribute('aria-label', T(key));
    $('#' + id).title = T(key);
  }
  const W = 390,
    CX = RING.x,
    CY = RING.y,
    R = RING.radius,
    MIN = rad(48),
    MAX = rad(132);
  const MAX_CHARMS = 6;
  let H = 598,
    artTop = 90;
  const sceneDpr = Math.min(3, Math.max(2, window.devicePixelRatio || 1));
  canvas.width = W * sceneDpr;
  canvas.height = H * sceneDpr;
  const STORAGE = 'playable-06-v4-real-keyring-r57-local';
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pieces = [{
    id: "courage",
    file: 'candy-courage',
    name: T('CHARM_COURAGE'),
    category: 'words',
    eye: [0.495, 0.05],
    axis: 'height',
    mm: 113.5,
    chain: 52,
    base: 90,
    tilt: -3,
    fan: 0.12,
    rotationRange: [-12, 12],
    hardware: {
      jumpWidth: 12,
      jumpHeight: 20,
      chainWidth: 5.2,
      terminalWidth: 6
    }
  }, {
    id: 'star-strand',
    file: 'crystal-star-strand',
    name: T('CHARM_STAR_STRAND'),
    category: 'decor',
    eye: [0.517, 0.03],
    axis: 'height',
    mm: 128,
    chain: 14,
    base: 106,
    tilt: 2,
    fan: .16,
    rotationRange: [-16, 16],
    hardware: {
      jumpWidth: 12,
      jumpHeight: 20,
      chainWidth: 5.2,
      terminalWidth: 6
    }
  }, {
    id: 'pink-star',
    file: 'glass-pink-star',
    name: T('CHARM_PINK_STAR'),
    category: 'decor',
    eye: [0.503, 0.042],
    axis: 'height',
    mm: 132,
    chain: 12,
    base: 140,
    tilt: -4,
    fan: 0.12,
    rotationRange: [-12, 12],
    hardware: {
      jumpWidth: 12,
      jumpHeight: 20,
      chainWidth: 5.2,
      terminalWidth: 6
    }
  }, {
    id: 'pony',
    file: 'decor-black-pony',
    name: T('CHARM_PONY'),
    category: 'decor',
    eye: [.567, .455],
    axis: 'width',
    mm: 88,
    chain: 64,
    gravityHang: true,
    base: 48,
    tilt: 0,
    fan: 0,
    rotationRange: [-15, 18],
    eyeRadius: 2.8,
    hardware: {
      jumpWidth: 14,
      jumpHeight: 22,
      chainWidth: 5.8,
      terminalWidth: 6.2
    }
  }, {
    id: 'glove',
    file: 'glass-glove',
    name: T('CHARM_GLOVE'),
    category: 'decor',
    eye: [0.49, 0.132],
    axis: 'height',
    mm: 78,
    chain: 20,
    base: 142,
    tilt: 10,
    fan: 0.16,
    rotationRange: [-16, 16],
    hardware: {
      jumpWidth: 12,
      jumpHeight: 20,
      chainWidth: 5.2,
      terminalWidth: 6
    }
  }, {
    id: 'pegasus',
    file: 'kpop-pegasus',
    name: T('CHARM_PEGASUS'),
    category: 'decor',
    eye: [0.474, 0.18],
    axis: 'width',
    mm: 66,
    chain: 26,
    base: 30,
    tilt: -7,
    fan: .18,
    rotationRange: [-16, 16],
    hardware: {
      jumpWidth: 12,
      jumpHeight: 20,
      chainWidth: 5.2,
      terminalWidth: 6
    }
  }, {
    id: 'sd',
    file: 'candy-sd',
    name: T('CHARM_SD'),
    category: 'practical',
    eye: [0.492, 0.116],
    axis: 'height',
    mm: 62,
    chain: 56,
    gravityHang: true,
    base: 119,
    tilt: 0,
    fan: 0,
    rotationRange: [-22, 22],
    hardware: {
      jumpWidth: 12,
      jumpHeight: 20,
      chainWidth: 5.2,
      terminalWidth: 6
    }
  }, {
    id: 'sanitizer',
    file: 'fur-sanitizer',
    name: T('CHARM_SANITIZER'),
    category: 'practical',
    eye: [0.489, 0.067],
    axis: 'height',
    mm: 116,
    chain: 28,
    base: 168,
    tilt: 13,
    fan: 0.18,
    rotationRange: [-16, 16],
    hardware: {
      jumpWidth: 12,
      jumpHeight: 20,
      chainWidth: 5.2,
      terminalWidth: 6
    }
  }, {
    id: 'lipstick',
    file: 'refined-lipstick',
    name: T('CHARM_LIPSTICK'),
    category: 'practical',
    eye: [0.5, 0.095],
    axis: 'height',
    mm: 116,
    chain: 24,
    base: 92,
    tilt: -7,
    fan: 0.16,
    rotationRange: [-16, 16],
    hardware: {
      jumpWidth: 12,
      jumpHeight: 20,
      chainWidth: 5.2,
      terminalWidth: 6
    }
  }, {
    id: 'campus',
    file: 'liquid-campus',
    name: T('CHARM_CAMPUS'),
    category: 'practical',
    eye: [0.483, 0.09],
    axis: 'width',
    mm: 94,
    chain: 32,
    base: 115,
    tilt: 3,
    fan: .16,
    rotationRange: [-16, 16],
    hardware: {
      jumpWidth: 12,
      jumpHeight: 20,
      chainWidth: 5.2,
      terminalWidth: 6
    }
  }, {
    id: 'comb',
    file: 'handle-comb',
    name: T('CHARM_COMB'),
    category: 'practical',
    eye: [0.492, 0.045],
    axis: 'height',
    mm: 128,
    chain: 50,
    base: 90,
    tilt: -4,
    fan: 0.16,
    rotationRange: [-16, 16],
    hardware: {
      jumpWidth: 12,
      jumpHeight: 20,
      chainWidth: 5.2,
      terminalWidth: 6
    }
  }];
  const lookup = Object.fromEntries(pieces.map(p => [p.id, p])),
    images = {},
    bounds = {},
    physical = {},
    alpha = {},
    tinted = {};
  const imageRequests = new Map(),
    pendingAdds = new Map(),
    dragWaiters = new Set();
  let prefetchRevision = 0;
  function loadImage(file, priority = 'auto') {
    if (images[file]) return Promise.resolve(images[file]);
    if (imageRequests.has(file)) return imageRequests.get(file);
    const request = (async () => {
      const im = new Image();
      im.decoding = 'async';
      im.fetchPriority = priority;
      im.src = assetURL(file);
      await im.decode();
      images[file] = im;
      return im;
    })().catch(error => {
      imageRequests.delete(file);
      throw error;
    });
    imageRequests.set(file, request);
    return request;
  }
  async function ensurePiece(id, priority = 'high') {
    const file = lookup[id].file,
      im = await loadImage(file, priority);
    if (alpha[file]) return;
    const c = document.createElement('canvas');
    c.width = im.naturalWidth;
    c.height = im.naturalHeight;
    const g = c.getContext('2d', {
      willReadFrequently: true
    });
    g.drawImage(im, 0, 0);
    const rgba = g.getImageData(0, 0, c.width, c.height).data,
      pixels = new Uint8Array(c.width * c.height);
    for (let i = 0; i < pixels.length; i++) pixels[i] = rgba[i * 4 + 3];
    alpha[file] = {
      width: c.width,
      height: c.height,
      pixels
    };
  }
  function releaseDragWaiters() {
    for (const resolve of dragWaiters) resolve();
    dragWaiters.clear();
  }
  function cancelPendingAdds() {
    for (const request of pendingAdds.values()) request.cancelled = true;
    pendingAdds.clear();
    releaseDragWaiters();
  }
  function prefetchVisible() {
    const revision = ++prefetchRevision;
    if (navigator.connection?.saveData || /^(slow-)?2g$/.test(navigator.connection?.effectiveType || '')) return;
    const run = () => {
      if (revision !== prefetchRevision) return;
      const queue = pieces.slice(0, 6).filter(p => !images[p.file]);
      const worker = async () => {
        while (queue.length && revision === prefetchRevision) {
          const p = queue.shift();
          try {
            await loadImage(p.file, 'low');
          } catch {}
        }
      };
      void worker();
      void worker();
    };
    // Only warm the visible shelf after the first complete frame; never gate entry.
    if ('requestIdleCallback' in window) requestIdleCallback(run, {
      timeout: 1000
    });else setTimeout(run, 0);
  }
  const colors = [{
    id: 'rose',
    name: "シルバー",
    hex: '#c6c9cc',
    filter: 'none'
  }];
  let trayColor = 'rose',
    artBottom = 378,
    view = {
      s: 1,
      x: 0,
      y: 0
    };
  let items = [],
    category = 'all',
    selected = null,
    drag = null,
    history = [],
    ready = false,
    timer = null,
    lastTime = 0,
    saved = false,
    currentColor = 'rose';
  let profile = {
      displayName: '',
      avatar: null,
      avatarUrl: ''
    },
    profileRequest = 0;
  let profileReady = Promise.resolve(profile);
  const avatarPlaceholder = playableMarkupOf($('#avatar'));
  // The opening is a separate presentation, never a saved or undoable selection.
  // Curated acid-material opening, left to right around the main ring.
  // These are the same real assets and attachment slots used during gameplay.
  const openingSelection = ['lipstick', "courage", 'pink-star', 'sanitizer', 'pony'];
  const openingItems = Object.freeze(openingSelection.map((id, i) => Object.freeze({
    id,
    theta: slot(i, openingSelection.length),
    target: slot(i, openingSelection.length),
    swing: 0,
    velocity: 0,
    color: 'rose',
    arrival: 1
  })));
  const opening = $('#opening'),
    openingCanvas = $('#openingScene'),
    openingCtx = openingCanvas.getContext('2d');
  openingCanvas.width = W * sceneDpr;
  openingCanvas.height = H * sceneDpr;
  let screen = 'loading',
    frame = 0,
    openingElapsed = 0,
    openingLastTime = null,
    lightTime = 0;
  const OPENING_DURATION = 2000;
  // Cleaned CC0 continuous recordings of real keyring contacts use the platform SFX runtime. No continuous loop,
  // microphone, sensor, or remote audio service is used.
  let hostVisible = true,
    lastRattle = -1e9,
    lastDragFlash = -1e9,
    rattleVariant = 0,
    contactFlash = null;
  const soundConfig = Object.fromEntries((config.sounds || []).filter(v => v && typeof v.id === 'string').map(v => [v.id, v]));
  function soundPath(id, fallback) {
    const p = soundConfig[id]?.path;
    return typeof p === 'string' && p.startsWith('./assets/') && !p.split('/').includes('..') ? p : fallback;
  }
  function soundGain(id, fallback) {
    const value = soundConfig[id]?.gain;
    return typeof value === 'number' && Number.isFinite(value) ? clamp(value, .1, 1) : fallback;
  }
  const SOUND_VARIATIONS = Object.freeze({
    "pickup": [{
      "id": "pickup",
      "path": "./assets/sfx_pickup.wav",
      "gain": 0.2,
      "tone": 0
    }, {
      "id": "pickup_2",
      "path": "./assets/sfx_pickup_2.wav",
      "gain": 0.2,
      "tone": 1
    }, {
      "id": "pickup_3",
      "path": "./assets/sfx_pickup_3.wav",
      "gain": 0.2,
      "tone": 2
    }],
    "attach": [{
      "id": "attach",
      "path": "./assets/sfx_attach.wav",
      "gain": 0.3,
      "tone": 0
    }, {
      "id": "attach_2",
      "path": "./assets/sfx_attach_2.wav",
      "gain": 0.3,
      "tone": 1
    }, {
      "id": "attach_3",
      "path": "./assets/sfx_attach_3.wav",
      "gain": 0.3,
      "tone": 2
    }],
    "soft_attach": [{
      "id": "soft_attach",
      "path": "./assets/sfx_soft_attach.wav",
      "gain": 0.244444,
      "tone": 0
    }, {
      "id": "soft_attach_2",
      "path": "./assets/sfx_soft_attach_2.wav",
      "gain": 0.244444,
      "tone": 1
    }, {
      "id": "soft_attach_3",
      "path": "./assets/sfx_soft_attach_3.wav",
      "gain": 0.244444,
      "tone": 2
    }],
    "rattle_a": [{
      "id": "rattle_a",
      "path": "./assets/sfx_rattle_a.wav",
      "gain": 0.144444,
      "tone": 0
    }, {
      "id": "rattle_a_2",
      "path": "./assets/sfx_rattle_a_2.wav",
      "gain": 0.144444,
      "tone": 1
    }, {
      "id": "rattle_a_3",
      "path": "./assets/sfx_rattle_a_3.wav",
      "gain": 0.144444,
      "tone": 2
    }],
    "rattle_b": [{
      "id": "rattle_b",
      "path": "./assets/sfx_rattle_b.wav",
      "gain": 0.144444,
      "tone": 0
    }, {
      "id": "rattle_b_2",
      "path": "./assets/sfx_rattle_b_2.wav",
      "gain": 0.144444,
      "tone": 1
    }, {
      "id": "rattle_b_3",
      "path": "./assets/sfx_rattle_b_3.wav",
      "gain": 0.144444,
      "tone": 2
    }],
    "release": [{
      "id": "release",
      "path": "./assets/sfx_release.wav",
      "gain": 0.233333,
      "tone": 0
    }, {
      "id": "release_2",
      "path": "./assets/sfx_release_2.wav",
      "gain": 0.233333,
      "tone": 1
    }, {
      "id": "release_3",
      "path": "./assets/sfx_release_3.wav",
      "gain": 0.233333,
      "tone": 2
    }]
  });
  let previousFoleyId = '',
    previousFoleyTone = -1,
    lastFoleyAt = -1e9;
  function chooseFoley(key) {
    const pool = SOUND_VARIATIONS[key] || SOUND_VARIATIONS.pickup;
    const choices = pool.filter(v => v.id !== previousFoleyId && v.tone !== previousFoleyTone);
    const candidates = choices.length ? choices : pool.filter(v => v.id !== previousFoleyId);
    const take = candidates[Math.floor(Math.random() * candidates.length)] || pool[0];
    previousFoleyId = take.id;
    previousFoleyTone = take.tone;
    return take;
  }
  if (window.SFX) window.SFX.register(Object.fromEntries(Object.values(SOUND_VARIATIONS).flat().map(v => [v.id, {
    path: soundPath(v.id, v.path),
    gain: soundGain(v.id, v.gain)
  }])));
  function syncSound() {
    const muted = document.hidden || !hostVisible;
    window.SFX?.setMuted(muted);
    $('#stage').dataset.soundState = muted ? 'muted' : 'enabled';
  }
  function playFoley(key, energy = 1) {
    if (document.hidden || !hostVisible) return;
    const now = performance.now();
    // Let one brief contact cluster settle before the next action starts a new take.
    // Dragging keeps its existing 320 ms action gate.
    if (now - lastFoleyAt < 280) return;
    lastFoleyAt = now;
    const take = chooseFoley(key),
      rate = .985 + Math.random() * .03;
    window.SFX?.play(take.id, {
      minGapMs: 280,
      rate
    });
    $('#stage').dataset.soundLastCue = key;
    $('#stage').dataset.soundLastVariant = take.id;
    $('#stage').dataset.soundLastTone = String(take.tone);
  }
  function flashAt(item, kind, power = 1) {
    if (!item || reducedMotion) return;
    const now = performance.now();
    if (kind === 'drag') {
      if (now - lastDragFlash < 720) return;
      lastDragFlash = now;
    }
    contactFlash = {
      id: item.id,
      kind,
      age: 0,
      duration: kind === 'pickup' ? .52 : .76,
      power
    };
    item.shimmer = 1;
  }
  function feedback(item, kind, energy = 1) {
    const soft = ['sanitizer', 'pony', 'lipstick'].includes(item.id);
    playFoley(kind === 'attach' ? soft ? 'soft_attach' : 'attach' : kind === 'pickup' ? 'pickup' : 'release', energy);
    flashAt(item, kind, kind === 'pickup' ? .42 : .88);
  }
  function dragRattle(item, speed, force = false) {
    const now = performance.now();
    if (now - lastRattle < 320 || !force && Math.abs(speed) < 85) return;
    lastRattle = now;
    playFoley(rattleVariant++ % 2 ? 'rattle_b' : 'rattle_a', Math.min(1, Math.abs(speed) / 550));
  }
  function drawContactFlash(g, data) {
    if (!contactFlash || contactFlash.kind === 'attach') return;
    const pair = data.find(v => v.item.id === contactFlash.id);
    if (!pair) return;
    if (contactFlash.kind === 'drag' || contactFlash.kind === 'release') {
      Reflection.drawGestureTwinkle(g, pair.item, pair.d, contactFlash.age, contactFlash.power, contactFlash.kind);
      return;
    }
    const t = contactFlash.age / contactFlash.duration;
    const pulse = Math.pow(Math.sin(Math.PI * Math.min(1, t)), 1.8) * contactFlash.power;
    const d = pair.d,
      point = contactFlash.kind === 'release' ? d.eye : d.a;
    const size = 4.2 + 2.3 * contactFlash.power;
    Studio.drawFlashGlint(g, point.x, point.y, size, pulse * .88, -.28 + t * .25);
  }
  function refreshActivity() {
    syncSound();
    openingLastTime = null;
    lastTime = performance.now();
    const waiting = hostStart.active && (!hostStart.requested || !hostVisible);
    $('#stage').inert = waiting;
    if (document.hidden || waiting) {
      cancelAnimationFrame(frame);
      frame = 0;
      contactFlash = null;
      return;
    }
    if (!frame && screen === 'play') frame = requestAnimationFrame(loop);
  }
  syncSound();

  // Ready means the message listener is installed, even while artwork is loading.
  // An early start is retained by the adapter until init can paint the empty scene.
  const hostStart = installHostStart({
    onStart: () => {
      if (screen === 'opening') startGame();else if (screen === 'play') {
        refreshActivity();
        hostStart.complete();
      }
    },
    onActivity: value => {
      hostVisible = value;
      refreshActivity();
    },
    phase: () => screen
  });
  const attachmentBacks = new Map();
  function imageRect(p) {
    return layoutRect(p, bounds[p.file], images[p.file], physical[p.file]);
  }
  function pose(item, exporting = false) {
    const p = lookup[item.id];
    return layoutPose(item, p, imageRect(p), exporting);
  }
  function artwork(p, color = 'rose') {
    if (p.materialFilter) {
      const key = p.file + '-acid';
      if (!tinted[key]) {
        const im = images[p.file],
          c = document.createElement('canvas');
        c.width = im.naturalWidth;
        c.height = im.naturalHeight;
        const g = c.getContext('2d');
        g.filter = p.materialFilter;
        g.drawImage(im, 0, 0);
        tinted[key] = c;
      }
      return tinted[key];
    }
    if (p.category !== 'words' || color === 'rose') return images[p.file];
    const key = p.file + color;
    if (tinted[key]) return tinted[key];
    const c = document.createElement('canvas'),
      im = images[p.file];
    c.width = im.naturalWidth;
    c.height = im.naturalHeight;
    const g = c.getContext('2d');
    g.filter = colors.find(c => c.id === color)?.filter || 'none';
    g.drawImage(im, 0, 0);
    return tinted[key] = c;
  }
  function snapshot() {
    return {
      items: items.map(({
        id,
        target,
        color
      }) => ({
        id,
        theta: target,
        color
      })),
      currentColor
    };
  }
  function remember(state = snapshot()) {
    history.push(state);
    if (history.length > 30) history.shift();
  }
  function persist() {
    try {
      localStorage.setItem(STORAGE, JSON.stringify(snapshot()));
    } catch {}
  }
  function restore(state) {
    items = (state.items || []).filter(i => i && Object.hasOwn(lookup, i.id)).slice(0, MAX_CHARMS).map(i => ({
      id: i.id,
      theta: clamp(+i.theta || Math.PI / 2, MIN, MAX),
      target: clamp(+i.theta || Math.PI / 2, MIN, MAX),
      swing: 0,
      velocity: 0,
      color: colors.some(c => c.id === i.color) ? i.color : 'rose',
      arrival: 1
    }));
    items = items.filter((item, index) => items.findIndex(i => i.id === item.id) === index);
    currentColor = colors.some(c => c.id === state.currentColor) ? state.currentColor : 'rose';
    selected = null;
    drag = null;
    sync();
    persist();
  }
  function showToast(text) {
    clearTimeout(timer);
    $('#toast').textContent = text;
    $('#toast').classList.add('show');
    timer = setTimeout(() => $('#toast').classList.remove('show'), 2200);
  }
  function distribute() {
    items.sort((a, b) => b.target - a.target);
    items.forEach((item, i) => item.target = slot(i, items.length));
  }
  async function add(id) {
    if (!ready) return;
    const existing = items.find(i => i.id === id);
    if (existing) {
      selected = id;
      Interaction.wake(existing);
      if (!reducedMotion) Interaction.nudge(existing, .085);
      feedback(existing, 'pickup', .45);
      if (lookup[id].category === 'words') currentColor = existing.color;
      sync();
      return;
    }
    if (pendingAdds.has(id)) return;
    if (items.length + pendingAdds.size >= MAX_CHARMS) {
      showToast(T('FULL'));
      return;
    }
    const request = {
      cancelled: false,
      color: currentColor
    };
    pendingAdds.set(id, request);
    sync();
    try {
      await ensurePiece(id);
      if (drag && !request.cancelled) await new Promise(resolve => dragWaiters.add(resolve));
    } catch {
      if (!request.cancelled) showToast(T('LOAD_ERROR'));
      return;
    } finally {
      if (pendingAdds.get(id) === request) pendingAdds.delete(id);
      sync();
    }
    if (request.cancelled || items.some(i => i.id === id)) return;
    if (items.length >= MAX_CHARMS) {
      showToast(T('FULL'));
      return;
    }
    remember();
    const p = lookup[id];
    let theta = rad(p.base);
    if (items.some(i => Math.abs(i.target - theta) < .22)) {
      const gaps = [MAX + .1, ...items.map(i => i.target).sort((a, b) => b - a), MIN - .1];
      let gap = 0;
      for (let i = 1; i < gaps.length; i++) {
        if (gaps[i - 1] - gaps[i] > gap) {
          gap = gaps[i - 1] - gaps[i];
          theta = (gaps[i - 1] + gaps[i]) / 2;
        }
      }
    }
    items.push({
      id,
      theta,
      target: theta,
      swing: reducedMotion ? 0 : -.034,
      velocity: reducedMotion ? 0 : .025,
      color: request.color,
      arrival: reducedMotion ? 1 : 0
    });
    if (!reducedMotion) Interaction.attach(items[items.length - 1]);
    feedback(items[items.length - 1], 'attach');
    distribute();
    selected = id;
    if (p.category === 'words') currentColor = request.color;
    sync();
    persist();
  }
  function paintThumbnail(p, c) {
    const im = images[p.file];
    if (!im) {
      void loadImage(p.file).then(() => {
        if (c.isConnected) paintThumbnail(p, c);
      }).catch(() => {
        c.setAttribute('aria-label', "読み込み失敗： " + p.name);
      });
      return;
    }
    const g = c.getContext('2d'),
      b = bounds[p.file],
      sw = (b.right - b.left) * im.naturalWidth,
      sh = (b.bottom - b.top) * im.naturalHeight,
      size = c.width,
      fit = size * 116 / 128,
      s = Math.min(fit / sw, fit / sh);
    g.clearRect(0, 0, size, size);
    g.filter = 'drop-shadow(1px 2px 1px #183a5428)';
    g.drawImage(artwork(p, currentColor), b.left * im.naturalWidth, b.top * im.naturalHeight, sw, sh, (size - sw * s) / 2, (size - sh * s) / 2, sw * s, sh * s);
    g.filter = 'none';
  }
  function sync() {
    if (!drag) releaseDragWaiters();
    if (category === 'words' && trayColor !== currentColor) {
      document.querySelectorAll('.tile').forEach(t => paintThumbnail(lookup[t.dataset.id], t.querySelector('canvas')));
      trayColor = currentColor;
    }
    $('#save').disabled = saved || pendingAdds.size > 0;
    $('#remove').disabled = !selected || !items.some(i => i.id === selected);
    $('#clear').disabled = !items.length && !pendingAdds.size;
    $('#undo').disabled = !history.length;
    $('#palette').hidden = true;
    document.querySelectorAll('[data-color]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.color === currentColor)));
    document.querySelectorAll('.tile').forEach(t => {
      const on = items.some(i => i.id === t.dataset.id);
      t.classList.toggle('on', on);
      t.setAttribute('aria-pressed', String(on));
      t.setAttribute('aria-busy', String(pendingAdds.has(t.dataset.id)));
    });
    const container = $('#hitTargets');
    for (const child of [...container.children]) if (!items.some(p => p.id === child.dataset.id)) child.remove();
    for (const item of items) {
      if (container.querySelector(`[data-id="${item.id}"]`)) continue;
      const b = document.createElement('button');
      b.className = 'charm-hit';
      b.dataset.id = item.id;
      b.setAttribute('aria-label', `${lookup[item.id].name}を移動`);
      b.title = lookup[item.id].name;
      b.addEventListener('pointerdown', e => beginDrag(e, item.id));
      b.addEventListener('pointermove', moveDrag);
      b.addEventListener('pointerup', endDrag);
      b.addEventListener('pointercancel', cancelDrag);
      b.addEventListener('lostpointercapture', e => {
        if (drag?.pointer === e.pointerId) endDrag(e);
      });
      b.addEventListener('keydown', e => {
        if (e.key === "Delete" || e.key === 'Backspace') {
          e.preventDefault();
          selected = item.id;
          remove();
        }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          const ordered = items.slice().sort((a, b) => b.target - a.target),
            index = ordered.findIndex(p => p.id === item.id),
            other = clamp(index + (e.key === 'ArrowLeft' ? -1 : 1), 0, items.length - 1);
          if (index === other) return;
          remember();
          const first = ordered[index],
            second = ordered[other];
          [first.target, second.target] = [second.target, first.target];
          selected = item.id;
          sync();
          persist();
        }
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          selected = item.id;
          if (lookup[item.id].category === 'words') currentColor = items.find(i => i.id === item.id).color;
          sync();
        }
      });
      container.append(b);
    }
    fit();
  }
  let shelfGesture = null;
  function installShelfDrag(button, p) {
    let suppressGestureClick = false;
    button.addEventListener('click', e => {
      if (suppressGestureClick && e.detail !== 0) {
        suppressGestureClick = false;
        return;
      }
      void add(p.id);
    });
    button.addEventListener('pointerdown', e => {
      if (!ready || e.pointerType === 'mouse' && e.button !== 0) return;
      suppressGestureClick = false;
      shelfGesture = {
        id: p.id,
        pointer: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        vertical: false,
        horizontal: false,
        scroll: $('#catalogue').scrollLeft,
        type: e.pointerType
      };
      button.setPointerCapture(e.pointerId);
    });
    button.addEventListener('pointermove', e => {
      const q = shelfGesture;
      if (!q || q.pointer !== e.pointerId) return;
      const dx = e.clientX - q.x,
        dy = e.clientY - q.y;
      if (!q.vertical && (q.horizontal || Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy))) {
        q.horizontal = true;
        suppressGestureClick = true;
        if (q.type === 'mouse') {
          $('#catalogue').style.scrollSnapType = 'none';
          $('#catalogue').scrollLeft = q.scroll - dx;
        }
        return;
      }
      if (!q.vertical && dy < -10 && Math.abs(dy) > Math.abs(dx) * 1.25) {
        q.vertical = true;
        button.setPointerCapture(e.pointerId);
        const ghost = $('#dragPreview');
        paintThumbnail(p, ghost.querySelector('canvas'));
        ghost.hidden = false;
      }
      if (q.vertical) {
        e.preventDefault();
        const rect = $('#stage').getBoundingClientRect(),
          s = rect.width / W;
        $('#dragPreview').style.left = (e.clientX - rect.left) / s + 'px';
        $('#dragPreview').style.top = (e.clientY - rect.top) / s + 'px';
      }
    });
    const finish = (e, cancelled = false) => {
      const q = shelfGesture;
      if (!q || q.pointer !== e.pointerId) return;
      shelfGesture = null;
      $('#dragPreview').hidden = true;
      if (q.horizontal) {
        const tray = $('#catalogue');
        tray.style.scrollSnapType = '';
        if (q.type === 'mouse') {
          const step = tray.querySelector('.tile').offsetWidth;
          tray.scrollLeft = Math.round(tray.scrollLeft / step) * step;
        }
        return;
      }
      if (q.vertical) {
        suppressGestureClick = true;
        const r = canvas.getBoundingClientRect(),
          s = r.width / W,
          y = (e.clientY - r.top) / s;
        if (!cancelled && e.clientX >= r.left + 20 * s && e.clientX <= r.right - 20 * s && y >= artTop && y <= artBottom) void add(p.id);
      }
    };
    button.addEventListener('pointerup', e => finish(e));
    button.addEventListener('pointercancel', e => finish(e, true));
    button.addEventListener('lostpointercapture', e => finish(e, true));
  }
  function catalogue() {
    const tray = $('#catalogue');
    tray.replaceChildren();
    const order = ['sanitizer', "courage", 'star-strand', 'pony', 'pink-star', 'glove', 'pegasus', 'sd', 'lipstick', 'campus', 'comb'];
    for (const id of order) {
      const p = lookup[id];
      const button = document.createElement('button');
      button.className = 'tile';
      button.dataset.id = p.id;
      button.setAttribute('aria-label', `${p.name}を追加`);
      button.title = p.name;
      const c = document.createElement('canvas');
      c.width = 192;
      c.height = 192;
      paintThumbnail(p, c);
      button.append(c);
      installShelfDrag(button, p);
      tray.append(button);
    }
    trayColor = currentColor;
    sync();
  }
  function coordinates(e) {
    const rect = canvas.getBoundingClientRect(),
      v = drag?.view || view;
    return {
      x: ((e.clientX - rect.left) * W / rect.width - v.x) / v.s,
      y: ((e.clientY - rect.top) * H / rect.height - v.y) / v.s
    };
  }
  function orderedItems(exporting = false) {
    return backToFront(items, !exporting && drag?.moved ? drag.id : null);
  }
  function pickPiece(pos) {
    for (const item of orderedItems().reverse()) {
      const p = lookup[item.id],
        {
          eye,
          r,
          angle
        } = pose(item),
        dx = pos.x - eye.x,
        dy = pos.y - eye.y,
        x = dx * Math.cos(-angle) - dy * Math.sin(-angle),
        y = dx * Math.sin(-angle) + dy * Math.cos(-angle),
        data = alpha[p.file];
      const u = Math.floor((x - r.x) / r.w * data.width),
        v = Math.floor((y - r.y) / r.h * data.height);
      if (u >= 0 && v >= 0 && u < data.width && v < data.height && data.pixels[v * data.width + u] > 24) return item.id;
    }
    return null;
  }
  function beginDrag(e, id) {
    if (drag || e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    const pos = coordinates(e);
    id = pickPiece(pos) || id;
    const item = items.find(i => i.id === id);
    selected = id;
    if (lookup[id].category === 'words') currentColor = item.color;
    Interaction.wake(item);
    drag = {
      pointer: e.pointerId,
      id,
      startX: pos.x,
      lastX: pos.x,
      lastStamp: performance.now(),
      speed: 0,
      travel: 0,
      index: items.indexOf(item),
      theta: item.theta,
      view: {
        ...view
      },
      moved: false,
      before: snapshot()
    };
    feedback(item, 'pickup', .4);
    e.currentTarget.setPointerCapture(e.pointerId);
    sync();
  }
  function moveDrag(e) {
    if (!drag || e.pointerId !== drag.pointer) return;
    e.preventDefault();
    const pos = coordinates(e),
      p = items.find(p => p.id === drag.id);
    if (!p) return;
    if (Math.abs(pos.x - drag.startX) > 3) drag.moved = true;
    if (!drag.moved) return;
    p.target = clamp(drag.theta - (pos.x - drag.startX) / 88, MIN, MAX);
    const others = items.filter(i => i !== p).sort((a, b) => b.target - a.target);
    const index = Array.from({
      length: items.length - 1
    }, (_, i) => (slot(i, items.length) + slot(i + 1, items.length)) / 2).filter(t => p.target < t).length;
    others.splice(index, 0, p);
    items = others;
    others.forEach((item, i) => {
      if (item !== p) item.target = slot(i, items.length);
    });
    const now = performance.now(),
      elapsed = Math.max(.008, (now - drag.lastStamp) / 1000),
      dx = pos.x - drag.lastX;
    drag.speed = drag.speed * .35 + clamp(dx / elapsed, -1100, 1100) * .65;
    drag.travel += Math.abs(dx);
    if (!reducedMotion) Interaction.pull(p, drag.speed);
    if (drag.travel > 8) flashAt(p, 'drag', .78);
    const crossed = index !== drag.index;
    if (crossed && !reducedMotion) {
      const neighbor = others[index + (index > drag.index ? -1 : 1)];
      if (neighbor) Interaction.nudge(neighbor, -Math.sign(dx) * .055);
    }
    if (crossed || drag.travel > 26) {
      dragRattle(p, drag.speed, crossed);
      drag.travel = 0;
    }
    drag.index = index;
    drag.lastX = pos.x;
    drag.lastStamp = now;
  }
  function endDrag(e) {
    if (!drag || e.pointerId !== drag.pointer) return;
    if (!items.some(i => i.id === drag.id)) {
      drag = null;
      sync();
      return;
    }
    if (drag.moved) {
      const p = items.find(item => item.id === drag.id);
      if (p) {
        Interaction.wake(p);
        if (!reducedMotion) Interaction.release(p, drag.speed * Math.exp(-(performance.now() - drag.lastStamp) / 140));
        feedback(p, 'release', Math.min(1, Math.abs(drag.speed) / 400));
      }
      remember(drag.before);
      items.forEach((item, i) => item.target = slot(i, items.length));
    }
    drag = null;
    sync();
    persist();
  }
  function cancelDrag(e) {
    if (!drag || e.pointerId !== drag.pointer) return;
    const prior = drag.before;
    drag = null;
    contactFlash = null;
    window.SFX?.stopAll();
    restore(prior);
  }
  function remove() {
    if (!selected) return;
    playFoley('pickup', .3);
    contactFlash = null;
    remember();
    if (drag?.id === selected) drag = null;
    items = items.filter(i => i.id !== selected);
    selected = null;
    distribute();
    sync();
    persist();
  }
  function drawPiece(g, item, d, exporting = false, light = studioLight()) {
    const p = lookup[item.id],
      {
        eye,
        r,
        angle,
        phase
      } = d;
    g.save();
    g.globalAlpha = Math.min(1, phase * 4);
    g.translate(eye.x, eye.y);
    g.rotate(angle);
    applyStudioShadow(g, 1.2, 2.0, 2.8, '#193b533b');
    g.filter = p.id === 'pony' ? 'contrast(1.02)' : p.id === 'glove' ? 'none' : p.id === 'sd' ? 'contrast(.98) saturate(.89)' : 'contrast(1.02) saturate(.97)';
    g.drawImage(artwork(p, item.color), r.x, r.y, r.w, r.h);
    g.filter = 'none';
    g.shadowColor = 'transparent';
    if (exporting || !Reflection.isArriving(item) && contactFlash?.id !== item.id) Reflection.drawMaterialTwinkle(g, p.id, r, angle, light);
    g.restore();
    if (!exporting) {
      const box = $(`#hitTargets [data-id="${item.id}"]`);
      if (box) {
        const b = r.b,
          x = (r.x + b.left * r.w) * view.s,
          y = (r.y + b.top * r.h) * view.s,
          w = (b.right - b.left) * r.w * view.s,
          h = (b.bottom - b.top) * r.h * view.s;
        const ex = view.x + eye.x * view.s,
          ey = view.y + eye.y * view.s;
        box.style.left = `${ex + x}px`;
        box.style.top = `${ey + y}px`;
        box.style.width = `${w}px`;
        box.style.height = `${h}px`;
        box.style.transformOrigin = `${-x}px ${-y}px`;
        box.style.transform = `rotate(${angle}rad)`;
        box.dataset.anchorX = d.a.x.toFixed(4);
        box.dataset.anchorY = d.a.y.toFixed(4);
        box.dataset.theta = item.theta.toFixed(7);
        box.dataset.bodyAngle = angle.toFixed(7);
        box.dataset.chainAngle = d.chainAngle.toFixed(7);
        box.dataset.color = item.color;
        box.dataset.eyeX = eye.x.toFixed(3);
        box.dataset.eyeY = eye.y.toFixed(3);
        box.dataset.eyeRadius = r.eyeRadius.toFixed(3);
        box.dataset.visibleWidth = w.toFixed(2);
        box.dataset.visibleHeight = h.toFixed(2);
        box.setAttribute('aria-pressed', String(selected === item.id));
      }
    }
  }
  function drawScene(g, exporting = false, presentation = null) {
    const light = presentation ? studioLight(reducedMotion ? 2.4 : lightTime) : calmStudioLight(reducedMotion || exporting ? 0 : lightTime);
    if (!exporting || presentation) {
      const lightCanvas = presentation ? openingCanvas : canvas;
      lightCanvas.dataset.lightState = JSON.stringify({
        mode: presentation ? 'standby' : 'play',
        azimuth: light.azimuth,
        sweep: light.sweep,
        strength: light.strength,
        glint: light.glint
      });
    }
    if (!exporting && contactFlash) light.glint *= 1 - .55 * Math.sin(Math.PI * Math.min(1, contactFlash.age / contactFlash.duration));
    if (!exporting) canvas.dataset.lightPhase = lightTime.toFixed(2);
    if (presentation) openingCanvas.dataset.lightPhase = lightTime.toFixed(2);
    const ordered = presentation ? backToFront(presentation) : orderedItems(exporting),
      data = ordered.map(item => ({
        item,
        d: pose(item, exporting)
      }));
    light.sparkles = Reflection.sparklePlan(data.map(({
      item
    }) => item.id), reducedMotion || exporting && !presentation ? 0.62 : lightTime);
    if (!exporting || presentation) (presentation ? openingCanvas : canvas).dataset.sparkles = JSON.stringify(light.sparkles);
    if (!exporting) canvas.dataset.drawOrder = ordered.map(item => item.id).join(',');
    // Keep the existing framing while enlarging the brush, so other charms retain their size.
    const fitPoses = data.map(({
      item,
      d
    }) => {
      const p = lookup[item.id];
      if (!p.fitMm) return layoutPose(item, p, d.r, true);
      const r = layoutRect(p, bounds[p.file], images[p.file], {
        ...physical[p.file],
        mm: p.fitMm
      });
      return layoutPose(item, p, r, true);
    });
    const targetView = fitScene(fitPoses, presentation ? H - 90 : exporting ? 414 : artBottom, presentation ? 90 : exporting ? 88 : artTop);
    if (!exporting) canvas.dataset.composition = JSON.stringify(targetView.bounds);
    const v = exporting ? targetView : view;
    if (presentation) {
      openingCanvas.dataset.composition = JSON.stringify(targetView.bounds);
      const ringCenter = {
        x: v.x + CX * v.s,
        y: v.y + CY * v.s
      };
      openingCanvas.dataset.ringCenter = JSON.stringify(ringCenter);
      // The existing gentle idle rotation pivots at the ring center, so its axis
      // stays centered throughout the opening and standby animation.
      openingCanvas.style.transformOrigin = `${ringCenter.x}px ${ringCenter.y}px`;
    }
    if (!exporting) {
      view = targetView;
      v.s = view.s;
      v.x = view.x;
      v.y = view.y;
      canvas.dataset.sceneScale = view.s.toFixed(4);
      canvas.dataset.ring = JSON.stringify(RING);
      canvas.dataset.ringCenter = JSON.stringify({
        x: v.x + CX * v.s,
        y: v.y + CY * v.s
      });
      canvas.dataset.playArea = JSON.stringify({
        top: artTop,
        bottom: artBottom
      });
    }
    const connections = data.map(({
      item,
      d
    }) => prepareConnection(d.a, item.theta, d.eye, {
      normalToRing: true,
      kind: lookup[item.id].cord || 'metal',
      ringRadius: R,
      ringHalfRim: RING.halfRim,
      ringCenter: {
        x: CX,
        y: CY
      },
      eyeRadius: d.r.eyeRadius,
      eyeHalfRim: physical[lookup[item.id].file]?.eyeHalfRim || .7,
      jumpWidth: 16,
      jumpHeight: 23,
      chainWidth: 8,
      terminalWidth: 8.5,
      pinkWidth: 10,
      ...lookup[item.id].hardware
    }));
    g.save();
    g.translate(v.x, v.y);
    g.scale(v.s, v.s);
    g.save();
    applyStudioShadow(g, 1.5, 2.4, 3.2, '#183a4f40');
    g.filter = 'contrast(1.06) saturate(.92)';
    const b = bounds.ring,
      im = images.ring,
      size = R * 2 + RING.halfRim * 2;
    g.drawImage(im, b.left * im.naturalWidth, b.top * im.naturalHeight, (b.right - b.left) * im.naturalWidth, (b.bottom - b.top) * im.naturalHeight, CX - size / 2, CY - size / 2, size, size);
    g.restore();
    drawRingTwinkle(g, CX, CY, R, RING.halfRim, light);
    for (const [index, {
      item,
      d
    }] of data.entries()) {
      // Both sides of the attachment belong to this charm's depth group. Only
      // the main ring's actual opaque pixels can hide its back side.
      g.save();
      g.globalAlpha = Math.min(1, d.phase * 4);
      drawExposedAttachmentBack(g, connections[index]);
      drawConnectionMainFront(g, connections[index]);
      drawConnectionBody(g, connections[index]);
      drawConnectionTerminalBack(g, connections[index]);
      drawPiece(g, item, d, exporting, light);
      drawConnectionTerminalFront(g, connections[index]);
      if (exporting || !Reflection.isArriving(item) && contactFlash?.id !== item.id) Reflection.drawHardwareTwinkle(g, item, d, light, connections[index]);
      if (!exporting && !reducedMotion) Reflection.drawArrivalTwinkle(g, item, d);
      g.restore();
      if (!exporting) {
        const hit = $(`#hitTargets [data-id="${item.id}"]`);
        if (hit) hit.style.zIndex = String(index + 1);
      }
    }
    if (!exporting) drawContactFlash(g, data);
    g.restore();
  }
  function drawExposedAttachmentBack(g, c) {
    // A metal jump ring stays fixed while its chain pivots. Reuse its mask;
    // dynamic eye coordinates must not allocate a new canvas on every frame.
    const key = JSON.stringify([c.kind, c.anchor, c.theta, c.kind === 'metal' ? null : c.eye, c.options]);
    let layer = attachmentBacks.get(key);
    if (!layer) {
      // Bounds include both endpoints and the full connector size, including a
      // direct clasp's upper eye. Work at export resolution, not viewport scale.
      const margin = Math.max(24, c.options.jumpWidth, c.options.jumpHeight, c.options.claspHeight, c.options.pinkInsideReach + 8);
      const x = Math.floor(Math.min(c.anchor.x, c.eye.x) - margin),
        y = Math.floor(Math.min(c.anchor.y, c.eye.y) - margin);
      const w = Math.ceil(Math.max(c.anchor.x, c.eye.x) + margin - x),
        h = Math.ceil(Math.max(c.anchor.y, c.eye.y) + margin - y);
      const image = document.createElement('canvas');
      image.width = w * 3;
      image.height = h * 3;
      const back = image.getContext('2d');
      back.setTransform(3, 0, 0, 3, -x * 3, -y * 3);
      drawConnectionMainBack(back, c);
      back.globalCompositeOperation = 'destination-out';
      const b = bounds.ring,
        im = images.ring,
        size = R * 2 + RING.halfRim * 2;
      back.drawImage(im, b.left * im.naturalWidth, b.top * im.naturalHeight, (b.right - b.left) * im.naturalWidth, (b.bottom - b.top) * im.naturalHeight, CX - size / 2, CY - size / 2, size, size);
      layer = {
        image,
        x,
        y,
        w,
        h
      };
      attachmentBacks.set(key, layer);
      if (attachmentBacks.size > 48) attachmentBacks.delete(attachmentBacks.keys().next().value);
    }
    g.drawImage(layer.image, layer.x, layer.y, layer.w, layer.h);
  }
  function loop(time) {
    if (screen !== 'play') return;
    const seconds = Math.min(Math.max(0, (time - lastTime) / 1000), .04),
      dt = seconds * 60;
    lastTime = time;
    if (!reducedMotion && !document.hidden) lightTime += seconds;
    if (contactFlash) {
      contactFlash.age += seconds;
      if (contactFlash.age >= contactFlash.duration) contactFlash = null;
    }
    for (const item of items) {
      const held = drag?.id === item.id,
        turn = (item.target - item.theta) * (reducedMotion ? 1 : 1 - Math.exp(-(held ? 26 : 12) * seconds));
      item.theta += turn;
      if (!reducedMotion) Interaction.followAnchor(item, turn, held);
      item.arrival = Math.min(1, item.arrival + dt / 40);
      item.shimmer = Math.max(0, (item.shimmer || 0) - seconds / .58);
      if (reducedMotion) {
        item.swing = 0;
        item.velocity = 0;
        item.chainSwing = 0;
        item.chainVelocity = 0;
        continue;
      }
      Interaction.step(item, seconds, drag?.id === item.id, lightTime);
    }
    canvas.dataset.motion = JSON.stringify(items.map(i => ({
      id: i.id,
      swing: +i.swing.toFixed(4),
      chainSwing: +(i.chainSwing || 0).toFixed(4),
      chainVelocity: +(i.chainVelocity || 0).toFixed(4),
      velocity: +i.velocity.toFixed(4),
      ambient: +(i.ambientEnvelope || 0).toFixed(3),
      hangMix: +(i.hangMix || 0).toFixed(3)
    })));
    canvas.dataset.contactFlash = contactFlash ? JSON.stringify({
      id: contactFlash.id,
      kind: contactFlash.kind,
      age: +contactFlash.age.toFixed(3),
      power: contactFlash.power
    }) : '';
    canvas.dataset.drag = drag ? JSON.stringify({
      id: drag.id,
      moved: drag.moved,
      speed: +drag.speed.toFixed(2)
    }) : '';
    canvas.dataset.attachmentSparkles = JSON.stringify(items.filter(Reflection.isArriving).map(item => ({
      id: item.id,
      age: +item.attachAge.toFixed(3),
      stars: Reflection.arrivalSparkles(item.id, item.attachAge).map(f => ({
        kind: f.kind,
        pulse: +f.pulse.toFixed(3)
      }))
    })));
    $('#stage').dataset.soundContext = window.SFX?.ctx?.state || 'unavailable';
    $('#stage').dataset.soundLoadedClips = String(Object.keys(window.SFX?.buffers || {}).length);
    $('#stage').dataset.soundVoices = String(Object.keys(window.SFX?.activeByKey || {}).length);
    ctx.setTransform(sceneDpr, 0, 0, sceneDpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    drawScene(ctx);
    frame = requestAnimationFrame(loop);
  }
  async function startGame() {
    if (screen !== 'opening') return;
    screen = 'starting';
    cancelAnimationFrame(frame);
    cancelPendingAdds();
    clearTimeout(timer);
    lightTime = 0;
    contactFlash = null;
    window.SFX?.reset();
    syncSound();
    // Each new game begins empty. The decorated opening is presentation only.
    // Earlier revisions and their saved drafts remain untouched.
    items = [];
    history = [];
    selected = null;
    drag = null;
    currentColor = 'rose';
    category = 'all';
    saved = false;
    $('#toast').classList.remove('show');
    $('#toast').textContent = '';
    document.querySelectorAll('[data-category]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.category === category)));
    catalogue();
    $('#catalogue').scrollLeft = 0;
    // Paint the empty game before changing visibility: no charm-removal transition.
    ctx.setTransform(sceneDpr, 0, 0, sceneDpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    drawScene(ctx);
    screen = 'play';
    ready = true;
    opening.hidden = true;
    $('#stage').inert = false;
    $('#stage').classList.add('ready');
    persist();
    lastTime = performance.now();
    frame = 0;
    refreshActivity();
    prefetchVisible();
    hostStart.complete();
  }
  // Batch 2 opens directly on the real empty keychain. No attract animation.
  function startReadyScene() {
    cancelAnimationFrame(frame);
    frame = 0;
    screen = 'opening';
    opening.hidden = true;
    openingCanvas.style.transform = 'none';
    startGame();
  }
  function fit() {
    const css = getComputedStyle(document.body),
      l = parseFloat(css.paddingLeft) || 0,
      r = parseFloat(css.paddingRight) || 0,
      t = parseFloat(css.paddingTop) || 0,
      b = parseFloat(css.paddingBottom) || 0;
    const s = Math.min((innerWidth - l - r) / W, (innerHeight - t - b) / 598, 1.3),
      style = document.documentElement.style;
    H = (innerHeight - t - b) / s;
    const touch = Math.ceil(Math.max(44, 44.1 / s) * 64) / 64,
      size = 36,
      step = Math.max(48, touch),
      saveX = 342,
      firstX = saveX - 3 * step,
      nameLeft = 66 + Math.max(12, touch - size),
      nameWidth = Math.max(0, firstX - 18 - 24 - nameLeft);
    const edge = 30,
      trayHeight = Math.max(60, touch),
      trayWidth = trayHeight * 5.5;
    const oldOffset = $('#catalogue').scrollLeft / (parseFloat(style.getPropertyValue('--tray-height')) || 60);
    style.setProperty('--scale', s);
    style.setProperty('--touch-scale', Math.min(s, 1));
    style.setProperty('--stage-height', H + 'px');
    style.setProperty('--touch', touch + 'px');
    style.setProperty('--tool-outset', (touch - size) / 2 + 'px');
    style.setProperty('--tool-gap', step - touch + 'px');
    style.setProperty('--tools-right', Math.max(48 - touch / 2, 25 / s) + 'px');
    style.setProperty('--tools-top', Math.max(edge + size / 2 - touch / 2, 40 / s) + 'px');
    style.setProperty('--name-left', nameLeft + 'px');
    style.setProperty('--name-width', nameWidth + 'px');
    style.setProperty('--ui-edge', edge + 'px');
    style.setProperty('--tray-height', trayHeight + 'px');
    style.setProperty('--tray-width', trayWidth + 'px');
    style.setProperty('--offset-x', `${(l - r) / 2}px`);
    style.setProperty('--offset-y', `${(t - b) / 2}px`);
    $('#catalogue').scrollLeft = oldOffset * trayHeight;
    // Equal scene insets preserve the composition center while clearing the larger shelf.
    const artInset = Math.max(90, edge + trayHeight + 14);
    artTop = artInset;
    artBottom = H - artInset;
    for (const c of [canvas, openingCanvas]) {
      if (c.height !== Math.round(H * sceneDpr)) c.height = Math.round(H * sceneDpr);
    }
    updateProfileVisibility();
    paintBackdrop();
    if (screen === 'opening') {
      openingCtx.setTransform(sceneDpr, 0, 0, sceneDpr, 0, 0);
      openingCtx.clearRect(0, 0, W, H);
      drawScene(openingCtx, true, openingItems);
    }
  }
  function drawBackground(g, w, h) {
    drawStudioBackground(g, w, h, 'blue', images.denim);
  }
  function paintBackdrop() {
    const c = $('#studioBackdrop');
    if (!c) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    c.width = Math.round(innerWidth * dpr);
    c.height = Math.round(innerHeight * dpr);
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawBackground(g, innerWidth, innerHeight);
  }
  function drawSignature(g, y, owner) {
    g.save();
    g.fillStyle = '#102b55';
    g.font = '750 24px "Helvetica Neue", Arial, sans-serif';
    g.textBaseline = 'middle';
    // The fixed export has its own width. Never truncate a real nickname.
    if (owner.displayName && g.measureText(owner.displayName).width <= 288) g.fillText(owner.displayName, 72, y + 16);
    g.beginPath();
    g.arc(46, y + 16, 16, 0, Math.PI * 2);
    g.fillStyle = '#edf6fa5c';
    g.fill();
    g.strokeStyle = '#102b55';
    g.lineWidth = 1.2;
    g.beginPath();
    g.arc(46, y + 11, 4, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.arc(46, y + 25, 7, Math.PI, 0);
    g.stroke();
    g.restore();
  }
  let albumTimer = null,
    cancelAlbum = null,
    saveRevision = 0;
  function saveToAlbum(dataURL) {
    return new Promise(resolve => {
      let done = false;
      const finish = ok => {
        if (done) return;
        done = true;
        clearTimeout(albumTimer);
        cancelAlbum = null;
        resolve(ok);
      };
      cancelAlbum = () => finish(false);
      albumTimer = setTimeout(() => finish(false), 12000);
      try {
        window.tt.saveDataURL({
          dataURL,
          filename: 'My-Keychain-06A',
          extension: 'png',
          saveToAlbum: 'image',
          success: () => finish(true),
          fail: () => finish(false),
          complete() {}
        });
      } catch {
        finish(false);
      }
    });
  }
  function cancelSave() {
    saveRevision++;
    cancelAlbum?.();
    saved = false;
    const button = $('#save');
    if (button) {
      button.removeAttribute('aria-busy');
      button.disabled = pendingAdds.size > 0;
    }
  }
  async function saveImage() {
    if (!ready || saved || pendingAdds.size) return;
    saved = true;
    const revision = ++saveRevision;
    $('#save').disabled = true;
    $('#save').setAttribute('aria-busy', 'true');
    $('#stage').dataset.saveState = 'preparing';
    try {
      // Capture the selected keychain at the click, then finish its owner signature.
      const out = document.createElement('canvas');
      out.width = 1170;
      out.height = 1536;
      const g = out.getContext('2d');
      g.scale(3, 3);
      drawBackground(g, 390, 512);
      g.save();
      g.translate(0, 18);
      drawScene(g, true);
      g.restore();
      if ($('#stage').dataset.profileState === 'loading') showToast(T('PREPARING_IMAGE'));
      const owner = await profileReady;
      if (revision !== saveRevision) return;
      drawSignature(g, 449, owner);
      const native = typeof window.tt?.saveDataURL === 'function';
      $('#stage').dataset.exportIdentity = 'placeholder-avatar-and-name';
      if (native) {
        $('#stage').dataset.saveState = 'saving';
        const ok = await saveToAlbum(out.toDataURL('image/png'));
        if (revision !== saveRevision) return;
        $('#stage').dataset.saveState = ok ? 'saved' : 'error';
        showToast(T(ok ? 'ALBUM_SAVED' : 'ALBUM_ERROR'));
      } else {
        const link = document.createElement('a');
        link.download = 'my-keychain.png';
        link.href = out.toDataURL('image/png');
        document.body.appendChild(link);
        try {
          link.click();
        } finally {
          link.remove();
        }
        $('#stage').dataset.saveState = 'downloaded';
        showToast(T('DOWNLOAD_STARTED'));
      }
    } catch {
      if (revision === saveRevision) {
        $('#stage').dataset.saveState = 'error';
        showToast(T('SAVE_ERROR'));
      }
    } finally {
      if (revision === saveRevision) {
        saved = false;
        $('#save').removeAttribute('aria-busy');
        sync();
      }
    }
  }

  // Current-user bridge: session memory only; no profile URLs or names in storage.
  function updateProfileVisibility() {
    const name = $('#nickname'),
      s = parseFloat(document.documentElement.style.getPropertyValue('--scale')) || 1;
    const available = parseFloat(document.documentElement.style.getPropertyValue('--name-width')) || 0;
    name.hidden = false;
    const completeWidth = name.scrollWidth;
    name.hidden = !profile.displayName || innerWidth < 350 || s < .85 || completeWidth > available + .5;
  }
  function setProfile(value = {}) {
    const request = ++profileRequest;
    const owner = {
      displayName: typeof value.displayName === 'string' ? value.displayName.trim() : '',
      avatar: null,
      avatarUrl: typeof value.avatarUrl === 'string' ? value.avatarUrl : ''
    };
    profile = owner;
    $('#nickname').textContent = owner.displayName;
    updateProfileVisibility();
    // Approved temporary export behavior: placeholder avatar, real nickname.
    $('#stage').dataset.avatarExport = 'placeholder';
    const holder = $('#avatar');
    holder.replaceChildren();
    if (!owner.avatarUrl) {
      playableReplaceMarkup(holder, avatarPlaceholder);
      return owner;
    }
    const im = document.createElement('img');
    im.alt = '';
    im.draggable = false;
    im.onerror = () => {
      if (request === profileRequest) playableReplaceMarkup(holder, avatarPlaceholder);
    };
    // The game UI continues to show the real avatar directly from getUserInfo.
    holder.append(im);
    im.src = owner.avatarUrl;
    return owner;
  }
  let userInfoTimer = null,
    userInfoGeneration = 0,
    resolveProfile = null;
  function loadCurrentUser() {
    const generation = ++userInfoGeneration;
    clearTimeout(userInfoTimer);
    resolveProfile?.(profile);
    profileReady = new Promise(resolve => {
      resolveProfile = resolve;
    });
    const finish = owner => {
      resolveProfile?.(owner);
      resolveProfile = null;
    };
    if (typeof window.tt?.getUserInfo !== 'function') {
      $('#stage').dataset.profileState = 'unavailable';
      finish(profile);
      return profileReady;
    }
    function attempt(number) {
      if (generation !== userInfoGeneration) return;
      let settled = false;
      const fail = () => {
        if (settled || generation !== userInfoGeneration) return;
        settled = true;
        clearTimeout(userInfoTimer);
        if (number < 3) {
          userInfoTimer = setTimeout(() => attempt(number + 1), 300 * (number + 1));
          return;
        }
        $('#stage').dataset.profileState = 'fallback';
        finish(setProfile({}));
        console.warn('[current_user] Profile unavailable; using the avatar placeholder.');
      };
      userInfoTimer = setTimeout(fail, 2500);
      try {
        window.tt.getUserInfo({
          success(data) {
            if (settled || generation !== userInfoGeneration) return;
            settled = true;
            clearTimeout(userInfoTimer);
            const user = data?.user || {};
            const owner = setProfile({
              displayName: user.nickname,
              avatarUrl: user.avatar
            });
            $('#stage').dataset.profileState = 'loaded';
            finish(owner);
          },
          fail,
          complete() {}
        });
      } catch {
        fail();
      }
    }
    $('#stage').dataset.profileState = 'loading';
    attempt(0);
    return profileReady;
  }
  window.KeychainHost = Object.freeze({
    setProfile(value) {
      const owner = setProfile(value);
      profileReady = Promise.resolve(owner);
    }
  });
  document.fonts?.ready.then(updateProfileVisibility);
  loadCurrentUser();
  $('#undo').addEventListener('click', () => {
    cancelPendingAdds();
    contactFlash = null;
    playFoley('pickup', .3);
    if (history.length) {
      restore(history.pop());
      if (category === 'words') catalogue();
    } else sync();
  });
  $('#clear').addEventListener('click', () => {
    cancelPendingAdds();
    contactFlash = null;
    playFoley('release', .4);
    if (items.length) remember();
    items = [];
    selected = null;
    drag = null;
    sync();
    persist();
  });
  $('#remove').addEventListener('click', remove);
  $('#save').addEventListener('click', saveImage);
  canvas.addEventListener('pointerdown', () => {
    selected = null;
    sync();
  });
  for (const color of colors) {
    const b = document.createElement('button');
    b.dataset.color = color.id;
    b.style.setProperty('--color', color.hex);
    b.setAttribute('aria-label', color.name);
    b.title = color.name;
    b.addEventListener('click', () => {
      const selectedItem = items.find(i => i.id === selected);
      if (selectedItem && lookup[selected].category === 'words' && selectedItem.color !== color.id) {
        remember();
        selectedItem.color = color.id;
      }
      currentColor = color.id;
      catalogue();
      persist();
    });
    $('#palette').append(b);
  }
  document.querySelectorAll('[data-category]').forEach(button => button.addEventListener('click', () => {
    category = button.dataset.category;
    document.querySelectorAll('[data-category]').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
    catalogue();
    prefetchVisible();
    try {
      localStorage.setItem(STORAGE + '-tab', category);
    } catch {}
  }));
  window.addEventListener('resize', fit);
  fit();
  window.addEventListener('blur', () => {
    if (drag) {
      const old = drag.before;
      drag = null;
      restore(old);
    }
  });
  document.addEventListener('visibilitychange', refreshActivity);
  window.addEventListener('pagehide', () => {
    window.SFX?.stopAll();
    cancelAnimationFrame(frame);
    frame = 0;
    cancelPendingAdds();
    clearTimeout(userInfoTimer);
    cancelSave();
    resolveProfile?.(profile);
    resolveProfile = null;
    userInfoGeneration++;
  });
  window.addEventListener('pageshow', event => {
    if (!event.persisted || screen === 'loading') return;
    loadCurrentUser();
    syncSound();
    if (!hostStart.active) {
      startReadyScene();
      return;
    }
    // Host sessions survive back/forward and Feed returns without clearing a game.
    cancelAnimationFrame(frame);
    openingLastTime = null;
    lastTime = performance.now();
    frame = 0;
    refreshActivity();
  });
  async function init() {
    try {
      const scene = SCENE_METADATA;
      Object.assign(bounds, scene.bounds);
      Object.assign(physical, scene.physical);
      for (const p of pieces) if (scene.anchors[p.file]) p.eye = scene.anchors[p.file];
      await Promise.all([initHardware(), loadImage('ring', 'high'), ...openingItems.map(item => ensurePiece(item.id))]);
      document.querySelectorAll('[data-category]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.category === category)));
      catalogue();
      ctx.setTransform(sceneDpr, 0, 0, sceneDpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      drawScene(ctx);
      paintBackdrop();
      $('#loading').remove();
      startReadyScene();
      if (hostStart.requested) startGame();
    } catch (error) {
      console.error(error);
      const loader = $('#loading');
      loader.className = 'failed';
      loader.replaceChildren();
      const label = document.createElement('span');
      label.textContent = T('LOAD_COLLECTION');
      label.style.cssText = 'width:auto;height:auto;border:0;animation:none';
      const retry = document.createElement('button');
      retry.textContent = T('RELOAD');
      retry.onclick = () => location.reload();
      loader.append(label, retry);
    }
  }
  init();
  return () => {
    window.SFX?.stopAll();
    cancelAnimationFrame(frame);
    cancelPendingAdds();
    clearTimeout(timer);
    clearTimeout(userInfoTimer);
    cancelSave();
    resolveProfile?.(profile);
    resolveProfile = null;
    userInfoGeneration++;
  };
}
function App() {
  const mount = useRef(null);
  useEffect(() => {
    playableReplaceMarkup(mount.current, GAME_MARKUP);
    let alive = true,
      dispose;
    async function start() {
      let config = {};
      try {
        const response = await fetch('./game.config.json', {
          cache: 'no-store'
        });
        if (response.ok) config = await response.json();
      } catch {
        console.warn('Using bundled configuration defaults.');
      }
      if (alive) dispose = createKeychain(config);
    }
    void start();
    return () => {
      alive = false;
      dispose?.();
    };
  }, []);
  return <><style>{GAME_STYLE}</style><div ref={mount} /></>;
}
createRoot(document.getElementById('root')).render(<App />);

// Original runtime assets and Config slots retained for static platform pruning.
const EXTRA_ASSET_REFS = {
  "paths": ["./assets/candy-courage.webp", "./assets/candy-sd.webp", "./assets/crystal-star-strand.webp", "./assets/decor-black-pony.webp", "./assets/fur-sanitizer.webp", "./assets/glass-glove.webp", "./assets/glass-pink-star.webp", "./assets/handle-comb.webp", "./assets/hardware-chain.webp", "./assets/hardware-clasp.webp", "./assets/hardware-jump.webp", "./assets/hardware-pink.webp", "./assets/kpop-pegasus.webp", "./assets/liquid-campus.webp", "./assets/refined-lipstick.webp", "./assets/ring.webp", "./assets/sfx_attach.wav", "./assets/sfx_attach_2.wav", "./assets/sfx_attach_3.wav", "./assets/sfx_pickup.wav", "./assets/sfx_pickup_2.wav", "./assets/sfx_pickup_3.wav", "./assets/sfx_rattle_a.wav", "./assets/sfx_rattle_a_2.wav", "./assets/sfx_rattle_a_3.wav", "./assets/sfx_rattle_b.wav", "./assets/sfx_rattle_b_2.wav", "./assets/sfx_rattle_b_3.wav", "./assets/sfx_release.wav", "./assets/sfx_release_2.wav", "./assets/sfx_release_3.wav", "./assets/sfx_soft_attach.wav", "./assets/sfx_soft_attach_2.wav", "./assets/sfx_soft_attach_3.wav"],
  "image_ids": ["RING", "CANDY_COURAGE", "CRYSTAL_STAR_STRAND", "GLASS_PINK_STAR", "DECOR_BLACK_PONY", "GLASS_GLOVE", "KPOP_PEGASUS", "CANDY_SD", "FUR_SANITIZER", "REFINED_LIPSTICK", "LIQUID_CAMPUS", "HANDLE_COMB", "HARDWARE_JUMP", "HARDWARE_CHAIN", "HARDWARE_PINK", "HARDWARE_CLASP"]
};
void EXTRA_ASSET_REFS;

// Bundled Japanese glyph fallback is part of editable game source.
{
  const css = document.createElement("style");
  css.textContent = "@font-face{font-family:FloraJP;src:url(\"./assets/flora-jp.woff\");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}body,button,input,textarea,select,h1,h2,h3{font-family:FloraJP,system-ui,sans-serif}html[lang=ja]{line-break:strict}";
  document.head.appendChild(css);
}
document.documentElement.lang = "ja";
