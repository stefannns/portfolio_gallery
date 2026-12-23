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

// Room Organizer V4 / R49 local candidate. Based on local R48; preserves the approved save contract.
// Preserve approved furniture art, palette, plant rules, audio and host lifecycle.
// Full editable business source; build with the platform h5_build/build.js.
const DEFAULT_CONFIG = {
  "GAME_TITLE": "ROOM MAKEOVER",
  "ROTATE": "Rotate",
  "NEXT": "Next",
  "WALK": "Check",
  "DONE": "Done",
  "PLAY_AGAIN": "Play Again",
  "ROOM_COMPLETE": "Room complete!",
  "ALL_COMPLETE": "All rooms complete!",
  "PLANT_HINT": "Place on the floor or table.",
  "WALK_STEP_MS": 280,
  "DEMO_SPEED": 1,
  "INK_GRAIN": "./assets/ink-grain.svg"
};
function readConfig(document) {
  const cfg = {
    ...DEFAULT_CONFIG
  };
  for (const group of ['tweaks', 'texts', 'images']) {
    for (const item of document[group] || []) {
      if (Object.prototype.hasOwnProperty.call(cfg, item.id)) {
        cfg[item.id] = item.value ?? item.path ?? item.default ?? cfg[item.id];
      }
    }
  }
  cfg.WALK_STEP_MS = Math.max(280, Math.min(700, Number(cfg.WALK_STEP_MS) || 280));
  cfg.DEMO_SPEED = Math.max(.5, Math.min(2, Number(cfg.DEMO_SPEED) || 1));
  return cfg;
}
const escapeText = value => String(value).replace(/[&<>"']/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
})[c]);
const ROOM_STYLES = "@font-face{font-family:Room Letter;src:url('./assets/fonts/gaegu/Gaegu-Regular.ttf') format('truetype');font-style:normal;font-weight:400;font-display:swap}\n:root{font-family:Room Letter,Arial,sans-serif;font-weight:400;color:#262724;background:#fffef8;font-synthesis:none;-webkit-tap-highlight-color:transparent}\n*{box-sizing:border-box}[hidden]{display:none!important}\nhtml,body{margin:0;width:100%;height:100%;overflow:hidden}\nbody{padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);background:#fffef8;overscroll-behavior:none}\nbody::after{content:\"\";position:fixed;inset:0;z-index:20;background:var(--room-grain) repeat;background-size:160px 160px;opacity:.11;mix-blend-mode:multiply;pointer-events:none}\n#game{--tool-gap:clamp(10px,calc(312px - var(--hit,44px)*5),22px);width:390px;height:598px;position:fixed;left:var(--center-x,50%);top:var(--center-y,50%);transform:translate(-50%,-50%) scale(var(--scale,1));transform-origin:center;user-select:none;touch-action:none;text-transform:uppercase}\n#idle-title{position:absolute;top:43px;left:30px;right:30px;height:44px;margin:0;display:grid;place-items:center;text-align:center;font:400 24px/30px Room Letter,Arial,sans-serif;letter-spacing:1.3px;-webkit-text-stroke:.3px currentColor;z-index:1;pointer-events:none}\nheader{position:absolute;top:30px;left:30px;right:30px;height:var(--hit,44px);display:flex;align-items:center;justify-content:space-between;gap:14px}\n#count{font-size:24px;line-height:1.2;font-variant-numeric:tabular-nums;-webkit-text-stroke:.3px currentColor;white-space:nowrap}\n#notice{position:absolute;top:calc(33px + var(--hit,44px));left:30px;right:30px;height:24px;display:flex;align-items:center;justify-content:center;text-align:center;font-size:18px;line-height:18px;letter-spacing:.1px;white-space:nowrap;pointer-events:none;-webkit-text-stroke:.1px currentColor}\n#notice:empty{opacity:0}\n#board{position:absolute;left:30px;top:calc(56px + var(--hit,44px));width:330px;height:373.636px;overflow:visible;touch-action:none;outline:none}\n#board [data-item]{cursor:grab;outline:none}#board [data-item]:focus-visible{filter:drop-shadow(0 0 3px #598d85)}#board.dragging{cursor:grabbing}#board [data-cell]{cursor:pointer}\n#game[data-demo=\"true\"] #board{top:81px;pointer-events:none}\nbutton{font:inherit;text-transform:inherit;border:0;padding:0;color:inherit;cursor:pointer;touch-action:none;display:inline-grid;place-items:center;transition:background .15s,transform .15s,opacity .15s}\nbutton:active{transform:scale(.93)}button:focus-visible{outline:2px solid #262724;outline-offset:3px}button:disabled{opacity:.28;cursor:default;transform:none}\nbutton svg{width:23px;height:23px;pointer-events:none}\n.quiet{width:var(--hit,44px);height:var(--hit,44px);border:1.5px solid #262724;border-radius:3px;background:#fffef8;color:#262724;flex:none}\n.primary{display:flex;justify-content:center;gap:2px;font-size:18px;width:62px;height:var(--hit,44px);border:1.6px solid #262724;border-radius:3px;background:#ffe77c;color:#262724;box-shadow:2px 3px 0 #262724;letter-spacing:.3px;flex:none}\n.primary:active{box-shadow:none;transform:translateY(2px)}\n#controls{display:flex;align-items:center;justify-content:flex-end;gap:8px}\n#room-tools{--divider-height:calc(var(--hit,44px) - 16px);position:absolute;right:30px;top:var(--shelf-top,508px);height:60px;display:flex;align-items:center;gap:8px}\n#room-tools::before{content:\"\";position:absolute;left:calc(var(--tool-gap)/-2);top:8px;height:var(--divider-height);border-left:1px solid #c9c5b7;pointer-events:none}\n#room-tools button{position:relative;width:var(--hit,44px);height:var(--hit,44px);display:grid;place-items:center;border:1.6px solid #262724;border-radius:11px 9px 10px 11px;box-shadow:none}\n#room-tools #rotate{align-self:flex-start}\n#rotate{background:#d4e7d9}#rotate:disabled{opacity:.38}#walk{background:#ffe77c}\n#room-tools button svg{width:30px;height:32px;stroke-width:2.2}\n#room-tools #walk{position:absolute;right:0;top:calc(-1 * var(--hit,44px) - 12px);width:var(--hit,44px);height:var(--hit,44px);display:grid;place-items:center;padding:0}\n#room-tools #walk svg{width:27px;height:30px;stroke-width:2.6}\n#game[data-state=\"walking\"] #room-tools::before,#game[data-state=\"success\"] #room-tools::before{display:none}\n#game[data-state=\"success\"]:not([data-final=\"true\"]) #finished{top:var(--shelf-top,508px);left:30px;right:30px;height:60px;display:flex;align-items:center;justify-content:center;text-align:center}\n#game[data-state=\"success\"]:not([data-final=\"true\"]) #finished p{margin:0;white-space:nowrap}\n#coach{position:absolute;top:calc(33px + var(--hit,44px));left:30px;right:30px;height:24px;display:flex;align-items:center;justify-content:center;gap:5px;font-size:18px;line-height:18px;white-space:nowrap;pointer-events:none}\n#coach svg{width:21px;height:22px;stroke-width:2.1;flex:none}\n#coach-hand{position:absolute;top:calc(var(--shelf-top,508px) - 33px);right:calc(30px + var(--hit,44px)/2 - 15px);width:28px;height:34px;pointer-events:none;z-index:4;animation:coach-tap 1.3s ease-in-out 3}\n#coach-hand[data-target=\"walk\"]{top:calc(var(--shelf-top,508px) - var(--hit,44px) - 40px);right:calc(30px + var(--hit,44px)/2 - 15px)}\n#game[data-paused=\"true\"] #coach-hand{animation-play-state:paused}\n@keyframes coach-tap{0%,100%{transform:translateY(-3px)}55%,70%{transform:translateY(3px)}}\n#controls button svg,#walk svg{stroke-width:2.6}#controls button span{-webkit-text-stroke:.2px currentColor}\n#hint{position:relative;font-size:26px;background:#fff8e6;line-height:1}\n#hint>span:first-child{transform:translateY(-5px)}\n#hint .hint-count{position:absolute;left:0;right:0;bottom:2px;font-size:14px;line-height:14px;text-align:center}\n#hint:disabled{background:#eee8db}#undo.replay{background:#ffe77c}\n#shelf{position:absolute;top:var(--shelf-top,508px);left:30px;right:calc(30px + var(--hit,44px) + var(--tool-gap));height:60px;display:flex;align-items:center}\n#shelf::before,#shelf::after{content:\"\";position:absolute;top:0;bottom:0;width:8px;z-index:1;pointer-events:none;opacity:0}\n#shelf::before{left:0;background:linear-gradient(to right,#fffef8,transparent)}#shelf::after{right:0;background:linear-gradient(to left,#fffef8,transparent)}\n#shelf[data-scroll-left=\"true\"]::before,#shelf[data-scroll-right=\"true\"]::after{opacity:1}\n#tray{display:flex;flex:1;min-width:0;align-items:center;gap:6px;height:60px;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;overscroll-behavior-x:contain;touch-action:none;cursor:grab}\n#tray[data-layout=\"fit\"]{cursor:default}#tray[data-layout=\"fit\"] .piece{min-width:0;width:calc((100% - 18px)/4);flex:0 0 calc((100% - 18px)/4)}\n#tray::-webkit-scrollbar{display:none}#tray[data-scrolling=\"true\"]{cursor:grabbing}#tray[data-scrolling=\"true\"] .piece{cursor:grabbing}\n.piece{height:60px;min-width:0;width:calc((100% - 18px)/4);flex:0 0 calc((100% - 18px)/4);background:transparent;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px}\n.piece-art{width:54px;max-width:100%;height:43px;display:grid;place-items:center;border:1.5px solid transparent;border-radius:3px;pointer-events:none;flex:none}\n.piece svg{width:54px;max-width:96%;height:39px;overflow:visible}.piece.active .piece-art{border-color:#262724;background:#ffe77c}\n.piece-size{font-size:14px;line-height:14px;height:14px;letter-spacing:.3px;pointer-events:none;white-space:nowrap;-webkit-text-stroke:.1px currentColor}\n#finished{position:absolute;top:var(--shelf-top,508px);left:30px;right:30px;height:60px;display:flex;align-items:center;justify-content:center;text-align:center}#finished p{font-size:24px;line-height:28px;margin:4px 0;letter-spacing:.3px}\n#demo-tray{position:absolute;left:97.5px;top:var(--demo-shelf-top,496px);width:195px;height:50px;display:flex;align-items:center;justify-content:center;pointer-events:none}.demo-slot{width:65px;height:54px;display:grid;place-items:center}.demo-slot svg{width:52px;height:46px;overflow:visible}\n.standby-start{position:absolute;inset:0;width:100%;height:100%;z-index:5;border:0;background:transparent;box-shadow:none;cursor:pointer}.standby-start:active{transform:none}\n.profile-image{display:block;width:52px;height:52px;border-radius:50%;object-fit:cover;background:#eee8db;pointer-events:none}\n.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}\n@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}\n\n#replay{position:relative;width:152px;height:var(--hit,44px);display:flex;align-items:center;justify-content:center;gap:8px;flex:none;background:#ffe77c;color:#262724;border:1.6px solid #262724;border-radius:12px 10px 12px 11px;box-shadow:2px 3px 0 #262724;font-size:20px;line-height:1;white-space:nowrap}#replay svg{width:20px;height:20px;stroke-width:2.4}#replay:active{box-shadow:none;transform:translateY(2px)}#celebration{position:absolute;inset:0;width:390px;height:598px;z-index:3;overflow:hidden;pointer-events:none}\n\n#game[data-final=\"true\"] #finished{top:var(--finish-top,498px);height:auto;display:flex;flex-direction:column;align-items:center;gap:var(--finish-gap,8px)}\n#game[data-final=\"true\"] #finished p{margin:0;font-size:var(--finish-font,22px);line-height:calc(var(--finish-font,22px) + 4px);white-space:nowrap}\n\n#completion-action{display:block;flex:none;width:var(--hit,44px);height:var(--hit,44px);margin-left:0}\n#finished #walk{position:relative;display:grid;place-items:center;width:var(--hit,44px);height:var(--hit,44px);padding:0;border:1.6px solid #262724;border-radius:11px 9px 10px 11px;box-shadow:none}\n#finished #walk svg{width:27px;height:30px;stroke-width:2.6}\n#game[data-state=\"success\"]:not([data-final=\"true\"]) #completion-action{margin-left:14px;animation:complete-action .8s cubic-bezier(.2,.7,.25,1) both}\n#game[data-state=\"success\"]:not([data-final=\"true\"]) #finished-text{animation:complete-caption .8s ease-out both}\n@keyframes complete-caption{0%{opacity:0;transform:translateY(4px)}25%,100%{opacity:1;transform:translateY(0)}}\n@keyframes complete-action{0%,30%{width:0;margin-left:0;opacity:0;visibility:hidden;pointer-events:none}45%{opacity:0;pointer-events:none}99%{pointer-events:none}100%{width:var(--hit,44px);margin-left:14px;opacity:1;visibility:visible;pointer-events:auto}}\n#game[data-paused=\"true\"] #finished-text,#game[data-paused=\"true\"] #completion-action{animation-play-state:paused}\n\n#game[data-state=\"walking\"] #walk:disabled{opacity:1;cursor:default}\n";
const ROOM_MARKUP = "<main id=\"game\" data-demo=\"true\" data-candidate=\"r49\" aria-label=\"Room Makeover Puzzle\">\n<h1 id=\"idle-title\">ROOM MAKEOVER</h1>\n<header hidden><output id=\"count\" aria-label=\"Level 1 of 3\">1/3</output><nav id=\"controls\" hidden aria-label=\"Room controls\"><button id=\"undo\" class=\"quiet\" aria-label=\"Undo\"></button><button id=\"remove\" class=\"quiet\" aria-label=\"Remove selected item\" disabled></button><button id=\"hint\" class=\"quiet\" aria-label=\"3 hints left\"><span>?</span><span class=\"hint-count\">3/3</span></button></nav></header>\n<div id=\"notice\" role=\"status\" aria-live=\"polite\"></div>\n<svg id=\"board\" inert aria-hidden=\"true\" viewBox=\"58 40 484 548\" aria-label=\"A six-by-six room. Select an item, then drag it or use the arrow keys.\" role=\"group\"></svg>\n<nav id=\"room-tools\" hidden aria-label=\"Furniture controls\"><button id=\"rotate\" class=\"quiet\" hidden disabled aria-label=\"Rotate selected item\"></button>\n<button id=\"walk\" class=\"primary\" hidden aria-label=\"Check for a clear path\"></button>\n</nav>\n<div id=\"coach\" hidden aria-live=\"polite\"></div>\n<svg id=\"coach-hand\" hidden viewBox=\"0 0 48 56\" aria-hidden=\"true\"><path d=\"M0 0V-17Q0-23 5-23Q10-23 10-17V-5Q13-10 17-6Q22-10 25-4Q31-6 33 1V15Q32 27 20 27H10Q3 24-2 17L-10 7Q-12 3-9 0Q-6-3-2 1L0 4Z\" transform=\"translate(34 29) rotate(180)\" fill=\"#fffef8\" stroke=\"#262724\" stroke-width=\"2.6\" stroke-linejoin=\"round\"/></svg>\n\n<svg id=\"celebration\" viewBox=\"0 0 390 598\" aria-hidden=\"true\" hidden></svg>\n<div id=\"demo-tray\" aria-hidden=\"true\"></div>\n<section id=\"shelf\" hidden aria-label=\"Furniture to place\"><div id=\"tray\"></div></section>\n<section id=\"finished\" hidden><p id=\"finished-text\">Room complete!</p><span id=\"completion-action\" hidden></span><button id=\"replay\" hidden aria-label=\"Restart from the first level\"></button></section>\n<button id=\"start\" class=\"standby-start\" aria-label=\"Start decorating\"></button>\n\n<div id=\"keyboard\" hidden class=\"sr-only\">Use Tab and Enter to choose furniture. Arrow keys move it one square. Select Rotate, tap the item again or press R to turn it. Delete returns it to the shelf. Esc cancels. Select ? for a hint. You have three hints for all rooms combined.</div>\n</main>";

// RD 70976e35 current_user contract: callback API; signed avatar stays in memory only.
function requestCurrentUser(onAvatar, onStatus, bridge = globalThis.tt, env = globalThis) {
  let cancelled = false,
    retryTimer = 0,
    deadline = 0;
  const tt = bridge;
  if (!tt || typeof tt.getUserInfo !== 'function') {
    onStatus('unavailable');
    onAvatar('', "Me");
    return () => {};
  }
  function attempt(retry = 0) {
    if (cancelled) return;
    let settled = false;
    onStatus('loading');
    function failure(reason) {
      if (cancelled || settled) return;
      settled = true;
      env.clearTimeout(deadline);
      console.warn('[current_user] Profile request failed; using bounded retry.');
      if (retry < 3) retryTimer = env.setTimeout(() => attempt(retry + 1), 300 * (retry + 1));else {
        onStatus(reason);
        onAvatar('', "Me");
      }
    }
    deadline = env.setTimeout(() => failure('timeout'), 2500);
    try {
      tt.getUserInfo({
        success(data) {
          if (cancelled || settled) return;
          settled = true;
          env.clearTimeout(deadline);
          const user = data && data.user ? data.user : {};
          const avatar = typeof user.avatar === 'string' ? user.avatar : '';
          onStatus(avatar ? 'received' : 'empty');
          onAvatar(avatar, typeof user.nickname === 'string' && user.nickname ? user.nickname : "Me");
        },
        fail() {
          failure('failed');
        },
        complete() {/* A completed request is not necessarily a successful profile. */}
      });
    } catch {
      failure('failed');
    }
  }
  attempt();
  return () => {
    cancelled = true;
    env.clearTimeout(retryTimer);
    env.clearTimeout(deadline);
  };
}
function mountRoom(container, cfg) {
  const style = document.createElement('style');
  style.textContent = ROOM_STYLES;
  document.head.appendChild(style);
  document.documentElement.lang = 'en';
  document.title = cfg.GAME_TITLE;
  document.body.style.setProperty('--room-grain', `url(${JSON.stringify(cfg.INK_GRAIN)})`);
  playableReplaceMarkup(container, ROOM_MARKUP);
  document.getElementById('idle-title').textContent = cfg.GAME_TITLE;

  // model. Preserve independent names for straightforward source editing.
  const Rules = (() => {
    const ROOM = {
      cols: 6,
      rows: 6,
      entry: [2, 5]
    };
    // Each access group is a required function; one reachable option within each group suffices.
    // Independent doors/drawers have separate groups. Coordinates rotate with the object.
    const ITEMS = {
      bed: {
        name: "Bed",
        w: 2,
        h: 4,
        access: [[[2, 1], [2, 2], [-1, 1], [-1, 2]]],
        hint: "Leave one side of the bed clear.",
        color: '#79a5a0'
      },
      wardrobe: {
        name: "Wardrobe",
        w: 2,
        h: 1,
        access: [[[0, 1]], [[1, 1]]],
        hint: "Leave space in front of both doors.",
        color: '#668396'
      },
      bookcase: {
        name: "Bookcase",
        w: 2,
        h: 1,
        access: [[[0, 1], [1, 1]]],
        hint: "Keep the front of the bookcase clear.",
        color: '#bd7950'
      },
      desk: {
        name: "Desk",
        w: 2,
        h: 2,
        access: [[[-1, 0], [-1, 1], [0, -1], [1, -1], [2, 0], [2, 1], [0, 2], [1, 2]]],
        hint: "Leave one side of the desk clear.",
        color: '#d98958'
      },
      chair: {
        name: "Chair",
        w: 1,
        h: 1,
        access: [[[-1, 0], [0, -1], [0, 1]]],
        hint: "Leave the front or one side clear.",
        color: '#83aaa3'
      },
      boxes: {
        name: "Boxes",
        w: 2,
        h: 1,
        access: [[[0, 1]], [[1, 1]]],
        hint: "Leave space in front of both boxes.",
        color: '#e6c896'
      },
      suitcase: {
        name: "Suitcase",
        w: 1,
        h: 1,
        access: [[[1, 0], [0, 1], [-1, 0], [0, -1]]],
        hint: "Keep at least one side clear.",
        color: '#c87550'
      },
      plant: {
        name: "Plant",
        w: 1,
        h: 1,
        access: [],
        hint: cfg.PLANT_HINT,
        color: '#71988b'
      },
      lowcabinet: {
        name: "Cabinet",
        w: 2,
        h: 1,
        access: [[[0, 1], [1, 1]]],
        hint: "Keep the sliding door accessible.",
        color: '#d1b17e'
      },
      sofa: {
        name: "Sofa",
        w: 2,
        h: 2,
        access: [[[0, 2], [1, 2]]],
        hint: "Leave room to sit down.",
        color: '#a8a68d'
      },
      rug: {
        name: "Rug",
        w: 2,
        h: 3,
        access: [],
        hint: "You can walk on the rug.",
        color: '#b6c0a2'
      }
    };
    // Original eight-item rules remain the default for historical fixtures.
    const IDS = ['bed', 'wardrobe', 'bookcase', 'desk', 'chair', 'boxes', 'suitcase', 'plant'];
    const SURFACES = {
      desk: 1.15
    };
    const INITIAL = [{
      id: 'bed',
      x: 0,
      y: 0,
      rot: 0
    }, {
      id: 'wardrobe',
      x: 2,
      y: 0,
      rot: 0
    }, {
      id: 'bookcase',
      x: 4,
      y: 0,
      rot: 0
    }];
    const SOLUTION = [...INITIAL, {
      id: 'desk',
      x: 4,
      y: 2,
      rot: 0
    }, {
      id: 'chair',
      x: 4,
      y: 4,
      rot: 0
    }, {
      id: 'boxes',
      x: 0,
      y: 4,
      rot: 0
    }, {
      id: 'suitcase',
      x: 3,
      y: 5,
      rot: 0
    }, {
      id: 'plant',
      x: 5,
      y: 2,
      rot: 0,
      on: 'desk'
    }];
    const key = c => c.join(',');
    const inside = ([x, y]) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < ROOM.cols && y < ROOM.rows;
    const size = p => p.rot % 2 ? [ITEMS[p.id].h, ITEMS[p.id].w] : [ITEMS[p.id].w, ITEMS[p.id].h];
    function localCell(p, [u, v]) {
      const {
        w,
        h
      } = ITEMS[p.id];
      return [[u, v], [h - 1 - v, u], [w - 1 - u, h - 1 - v], [v, w - 1 - u]][p.rot];
    }
    function accessGroups(p) {
      return ITEMS[p.id].access.map(group => group.map(c => {
        const [x, y] = localCell(p, c);
        return [p.x + x, p.y + y];
      }));
    }
    function accessStatus(placed, p, reachable = flood(placed)) {
      const occupied = occupancy(placed);
      return accessGroups(p).map((options, index) => {
        const cells = options.map(cell => ({
          cell,
          reason: !inside(cell) ? 'outside' : occupied.has(key(cell)) ? 'occupied' : reachable.has(key(cell)) ? 'clear' : 'disconnected',
          blockingId: occupied.get(key(cell)) || null
        }));
        return {
          index,
          ok: cells.some(c => c.reason === 'clear'),
          cells
        };
      });
    }
    function footprint(p) {
      const [w, h] = size(p);
      return Array.from({
        length: w * h
      }, (_, i) => [p.x + i % w, p.y + Math.floor(i / w)]);
    }
    function cells(p) {
      return p.id === 'rug' || p.id === 'plant' && p.on ? [] : footprint(p);
    }
    function surfaceCandidate(placed, p) {
      const next = {
        ...p
      };
      delete next.on;
      if (p.id === 'plant') {
        const support = placed.find(a => SURFACES[a.id] && footprint(a).some(c => c[0] === p.x && c[1] === p.y));
        if (support) next.on = support.id;
      }
      return next;
    }
    function withPiece(placed, p) {
      const next = surfaceCandidate(placed, p),
        old = placed.find(a => a.id === p.id),
        plant = placed.find(a => a.on === p.id);
      let result = placed.filter(a => a.id !== p.id).map(a => ({
        ...a
      }));
      if (old && plant) {
        let x = plant.x - old.x,
          y = plant.y - old.y,
          [w, h] = size(old);
        const turns = (p.rot - old.rot + 4) % 4;
        for (let i = 0; i < turns; i++) {
          [x, y] = [h - 1 - y, x];
          [w, h] = [h, w];
        }
        result = result.map(a => a.id === plant.id ? {
          ...a,
          x: p.x + x,
          y: p.y + y,
          rot: (a.rot + turns) % 4
        } : a);
      }
      return [...result, next];
    }
    function withoutPiece(placed, id) {
      return placed.filter(p => p.id !== id && p.on !== id);
    }
    function placementError(placed, p) {
      if (!ITEMS[p.id] || ![p.x, p.y, p.rot].every(Number.isInteger) || p.rot < 0 || p.rot > 3) return "Invalid item.";
      if (footprint(p).some(c => !inside(c))) return "Keep it inside the room.";
      if (p.id === 'plant') {
        const support = placed.find(a => a.id === 'desk');
        if (p.on && (p.on !== 'desk' || !support || !footprint(support).some(c => c[0] === p.x && c[1] === p.y))) return "Place it on the floor or table.";
        if (!p.on && placed.some(a => a.id !== p.id && cells(a).some(c => c[0] === p.x && c[1] === p.y))) return "Place it on the floor or table.";
      } else if (p.on) return "Only plants can go on the table.";
      const occupied = new Set(placed.filter(a => a.id !== p.id).flatMap(cells).map(key));
      return cells(p).some(c => occupied.has(key(c))) ? "These items overlap." : null;
    }
    function turnPlacement(placed, piece) {
      const turned = {
          ...piece,
          rot: (piece.rot + 1) % 4
        },
        [bw, bh] = size(piece),
        [w, h] = size(turned);
      if (w > ROOM.cols || h > ROOM.rows) return null;
      const ideal = {
          x: piece.x + (bw - w) / 2,
          y: piece.y + (bh - h) / 2
        },
        seen = new Set(),
        anchors = [];
      const clamp = (v, max) => Math.max(0, Math.min(max, v));
      const add = (list, x, y) => {
        const key = x + ',' + y;
        if (seen.has(key)) return;
        seen.add(key);
        list.push({
          ...turned,
          x,
          y
        });
      };
      for (const x of [Math.floor(ideal.x), Math.ceil(ideal.x)]) for (const y of [Math.floor(ideal.y), Math.ceil(ideal.y)]) add(anchors, clamp(x, ROOM.cols - w), clamp(y, ROOM.rows - h));
      const distance = (p, o) => (p.x - o.x) ** 2 + (p.y - o.y) ** 2;
      const rank = (a, b) => distance(a, ideal) - distance(b, ideal) || distance(a, piece) - distance(b, piece) || a.y - b.y || a.x - b.x;
      // Validate the carried plant too, and preserve the floor/table relationship.
      const fits = p => {
        const next = withPiece(placed, p),
          candidate = next.find(a => a.id === p.id);
        return (candidate.on || null) === (piece.on || null) && next.every(a => !placementError(next, a));
      };
      anchors.sort(rank);
      let pose = anchors.find(fits);
      if (pose) return pose;
      const nearby = [];
      for (const a of anchors) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x = a.x + dx,
          y = a.y + dy;
        if (x >= 0 && y >= 0 && x + w <= ROOM.cols && y + h <= ROOM.rows) add(nearby, x, y);
      }
      return nearby.sort(rank).find(fits) || null;
    }
    function validState(placed, inventory = IDS) {
      return Array.isArray(placed) && placed.length <= inventory.length && placed.every(p => p && inventory.includes(p.id) && ITEMS[p.id] && [p.x, p.y, p.rot].every(Number.isInteger) && p.rot >= 0 && p.rot < 4) && new Set(placed.map(p => p.id)).size === placed.length && placed.every(p => !placementError(placed, p));
    }
    function occupancy(placed) {
      return new Map(placed.flatMap(p => cells(p).map(c => [key(c), p.id])));
    }
    function flood(placed, start = ROOM.entry) {
      const occupied = occupancy(placed),
        parents = new Map();
      if (!inside(start) || occupied.has(key(start))) return parents;
      const queue = [start];
      parents.set(key(start), null);
      for (let i = 0; i < queue.length; i++) {
        const [x, y] = queue[i];
        for (const next of [[x, y - 1], [x + 1, y], [x, y + 1], [x - 1, y]]) {
          if (inside(next) && !occupied.has(key(next)) && !parents.has(key(next))) {
            parents.set(key(next), queue[i]);
            queue.push(next);
          }
        }
      }
      return parents;
    }
    function route(placed, from, to) {
      const parents = flood(placed, from);
      if (!parents.has(key(to))) return null;
      const path = [];
      for (let c = to; c; c = parents.get(key(c))) path.unshift(c);
      return path;
    }
    function inspect(placed, inventory = IDS) {
      if (!validState(placed, inventory)) return {
        ok: false,
        reason: 'invalid',
        missing: inventory,
        unreachable: [],
        reachable: [],
        access: [],
        issues: []
      };
      const reachable = flood(placed),
        missing = inventory.filter(id => !placed.some(p => p.id === id));
      const access = placed.map(p => ({
        id: p.id,
        groups: accessStatus(placed, p, reachable)
      }));
      const issues = access.flatMap(a => a.groups.filter(g => !g.ok).map(g => ({
        id: a.id,
        ...g
      })));
      const unreachable = [...new Set(issues.map(g => g.id))];
      return {
        ok: !missing.length && !unreachable.length && reachable.has(key(ROOM.entry)),
        reason: !reachable.has(key(ROOM.entry)) ? 'entry' : unreachable.length ? 'access' : missing.length ? 'missing' : 'clear',
        missing,
        unreachable,
        access,
        issues,
        reachable: [...reachable.keys()].map(k => k.split(',').map(Number))
      };
    }
    function tour(placed, inventory = IDS) {
      const result = inspect(placed, inventory);
      if (!result.ok) return [];
      let at = ROOM.entry;
      const steps = [{
        cell: at
      }];
      const remaining = result.access.flatMap(a => a.groups.map(group => ({
        id: a.id,
        group: group.index,
        options: group.cells.filter(c => c.reason === 'clear').map(c => c.cell)
      })));
      while (remaining.length) {
        const candidates = remaining.flatMap((g, index) => g.options.map(cell => ({
          g,
          index,
          path: route(placed, at, cell),
          cell
        }))).sort((a, b) => a.path.length - b.path.length);
        const {
          g,
          index,
          path,
          cell
        } = candidates[0];
        steps.push(...path.slice(1).map(cell => ({
          cell
        })));
        steps.push({
          cell,
          visit: g.id,
          group: g.group
        });
        at = cell;
        remaining.splice(index, 1);
      }
      steps.push(...route(placed, at, ROOM.entry).slice(1).map(cell => ({
        cell
      })));
      return steps;
    }
    return {
      ROOM,
      ITEMS,
      IDS,
      SURFACES,
      INITIAL,
      SOLUTION,
      key,
      inside,
      size,
      localCell,
      accessGroups,
      accessStatus,
      footprint,
      cells,
      surfaceCandidate,
      withPiece,
      withoutPiece,
      placementError,
      turnPlacement,
      validState,
      occupancy,
      flood,
      route,
      inspect,
      tour
    };
  })();

  // levels. Preserve independent names for straightforward source editing.
  const Rooms = (() => {
    const {
      SOLUTION,
      inspect,
      validState,
      footprint,
      inside,
      key
    } = Rules;
    const copy = placed => placed.map(p => ({
      ...p
    }));
    const fromSolution = ids => copy(SOLUTION.filter(p => ids.includes(p.id)));
    // Progression: 17 → 23 → 26 occupied floor cells, with increasingly constrained access fronts.
    const finalSolution = [{
      "id": "bed",
      "x": 0,
      "y": 0,
      "rot": 0
    }, {
      "id": "wardrobe",
      "x": 2,
      "y": 0,
      "rot": 0
    }, {
      "id": "desk",
      "x": 4,
      "y": 0,
      "rot": 0
    }, {
      "id": "sofa",
      "x": 0,
      "y": 4,
      "rot": 3
    }, {
      "id": "boxes",
      "x": 4,
      "y": 5,
      "rot": 2
    }, {
      "id": "bookcase",
      "x": 5,
      "y": 2,
      "rot": 1
    }, {
      "id": "lowcabinet",
      "x": 3,
      "y": 4,
      "rot": 3
    }, {
      "id": "chair",
      "x": 2,
      "y": 2,
      "rot": 2
    }, {
      "id": "suitcase",
      "x": 4,
      "y": 2,
      "rot": 2
    }, {
      "id": "plant",
      "x": 5,
      "y": 0,
      "rot": 0,
      "on": "desk"
    }, {
      "id": "rug",
      "x": 2,
      "y": 2,
      "rot": 0
    }];
    const LEVELS = [{
      id: 'first-room',
      inventory: ['bed', 'wardrobe', 'desk', 'chair', 'boxes', 'plant'],
      initial: fromSolution(['bed', 'wardrobe']),
      solution: fromSolution(['bed', 'wardrobe', 'desk', 'chair', 'boxes', 'plant'])
    }, {
      id: 'moving-in',
      inventory: ['bed', 'wardrobe', 'bookcase', 'desk', 'chair', 'boxes', 'plant', 'sofa'],
      initial: copy(finalSolution.filter(p => ['bed', 'wardrobe', 'bookcase'].includes(p.id))),
      solution: copy(finalSolution.filter(p => !['suitcase', 'lowcabinet', 'rug'].includes(p.id)))
    }, {
      id: 'everything-fits',
      inventory: ['bed', 'wardrobe', 'bookcase', 'desk', 'chair', 'boxes', 'suitcase', 'plant', 'lowcabinet', 'sofa', 'rug'],
      initial: copy(finalSolution.filter(p => ['bed', 'wardrobe', 'bookcase'].includes(p.id))),
      solution: copy(finalSolution)
    }];
    const HINT_LIMIT = 3;
    const safeHints = value => Number.isInteger(value) ? Math.max(0, Math.min(HINT_LIMIT, value)) : 0;
    function freshRun(levelIndex = 0, hintsUsed = 0) {
      return {
        version: 4,
        levelIndex,
        placed: copy(LEVELS[levelIndex].initial),
        won: false,
        hintsUsed: safeHints(hintsUsed)
      };
    }
    // Floor and table plants are valid. Only legacy version-2 cabinet plants
    // return to the tray; preserve all other valid placements and progress.
    function restoreRun(saved) {
      if (!saved || ![2, 3, 4].includes(saved.version) || !Number.isInteger(saved.levelIndex) || saved.levelIndex < 0 || saved.levelIndex >= LEVELS.length || !Array.isArray(saved.placed)) return freshRun();
      const level = LEVELS[saved.levelIndex];
      let placed = copy(saved.placed);
      if (placed.some(p => !level.inventory.includes(p.id) || ![p.x, p.y, p.rot].every(Number.isInteger) || p.rot < 0 || p.rot > 3) || new Set(placed.map(p => p.id)).size !== placed.length) return freshRun();
      if (saved.version === 2) {
        const plant = placed.find(p => p.id === 'plant'),
          others = placed.filter(p => p.id !== 'plant');
        const shape = plant && [plant.x, plant.y, plant.rot].every(Number.isInteger) && plant.rot >= 0 && plant.rot < 4 && footprint(plant).every(inside);
        const unique = placed.filter(p => p.id === 'plant').length === 1;
        const oldCabinet = plant?.on === 'lowcabinet' && others.some(p => p.id === 'lowcabinet' && footprint(p).some(c => key(c) === key([plant.x, plant.y])));
        if (shape && unique && validState(others, level.inventory) && oldCabinet) placed = others;
      }
      if (!validState(placed, level.inventory)) return freshRun();
      return {
        version: 4,
        levelIndex: saved.levelIndex,
        placed,
        won: saved.won === true && inspect(placed, level.inventory).ok,
        hintsUsed: safeHints(saved.hintsUsed)
      };
    }
    function advanceRun(run) {
      const current = restoreRun(run);
      if (!current.won || current.levelIndex === LEVELS.length - 1) return null;
      return freshRun(current.levelIndex + 1, current.hintsUsed);
    }
    return {
      LEVELS,
      HINT_LIMIT,
      freshRun,
      restoreRun,
      advanceRun
    };
  })();

  // ink-style. Preserve independent names for straightforward source editing.
  const Ink = (() => {
    // Palette sampled from the user’s earlier room screenshot; R19 drawing geometry retained.
    // Geometry stays parallel to the room axes; edge variation is sub-pixel on a phone.
    const C = {
      ink: '#262724',
      paper: '#fffef8',
      yellow: '#ffe77c',
      pink: '#e99ab8',
      blue: '#a6cfda',
      orange: '#f8ba7b',
      green: '#83cabb',
      purple: '#c1a0d1',
      red: '#ef9a72',
      gray: '#eee8db',
      floor: '#fffdf6',
      floorAlt: '#fff8e6',
      grid: '#c8bfaa'
    };
    const n = v => Math.round(v * 100) / 100;
    const vary = (a, b) => Math.sin(a * 1.37 + b * 2.61) * 1.5;
    function rect(x, y, w, h, fill, r = 2, sw = 2.2) {
      const R = Math.min(r * .7, 5, w / 4, h / 4),
        q = vary(x + w, y + h),
        k = vary(w, h);
      const d = `M${n(x + R)} ${y} Q${n(x + w * .47)} ${n(y + q)} ${n(x + w - R)} ${y} Q${x + w} ${y} ${x + w} ${n(y + R)} Q${n(x + w + k)} ${n(y + h * .53)} ${x + w} ${n(y + h - R)} Q${x + w} ${y + h} ${n(x + w - R)} ${y + h} Q${n(x + w * .48)} ${n(y + h - q)} ${n(x + R)} ${y + h} Q${x} ${y + h} ${x} ${n(y + h - R)} Q${n(x - k)} ${n(y + h * .43)} ${x} ${n(y + R)} Q${x} ${y} ${n(x + R)} ${y}Z`;
      return path(d, fill, sw + q * .12);
    }
    function bent(d) {
      const tokens = d.match(/[a-zA-Z]|-?(?:\d*\.)?\d+/g) || [],
        out = [];
      let i = 0,
        x = 0,
        y = 0;
      const counts = {
        M: 2,
        L: 2,
        H: 1,
        V: 1,
        Q: 4,
        C: 6
      };
      while (i < tokens.length) {
        const cmd = tokens[i++],
          count = counts[cmd];
        if (!count) return d;
        const p = tokens.slice(i, i + count).map(Number);
        i += count;
        if (cmd === 'M') {
          [x, y] = p;
          out.push(`M${x} ${y}`);
          continue;
        }
        if (cmd === 'Q' || cmd === 'C') {
          out.push(cmd + p.join(' '));
          [x, y] = p.slice(-2);
          continue;
        }
        const [a, b] = cmd === 'H' ? [p[0], y] : cmd === 'V' ? [x, p[0]] : p,
          dx = a - x,
          dy = b - y,
          len = Math.hypot(dx, dy) || 1,
          v = vary(a + x, b + y) * Math.min(1, len / 20);
        out.push(`Q${n((x + a) / 2 - dy / len * v)} ${n((y + b) / 2 + dx / len * v)} ${a} ${b}`);
        x = a;
        y = b;
      }
      return out.join(' ');
    }
    const line = (d, w = 1.7, color = C.ink) => `<path d="${bent(d)}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
    const path = (d, fill, w = 2) => `<path d="${d}" fill="${fill}" stroke="${C.ink}" stroke-width="${n(w)}" stroke-linecap="round" stroke-linejoin="round"/>`;
    function oval(x, y, rx, ry, fill, w = 2) {
      return path(`M${x} ${y - ry} C${n(x + rx * .58)} ${y - ry} ${x + rx} ${n(y - ry * .55)} ${x + rx} ${y} C${x + rx} ${n(y + ry * .6)} ${n(x + rx * .51)} ${y + ry} ${x} ${y + ry} C${n(x - rx * .58)} ${y + ry} ${x - rx} ${n(y + ry * .52)} ${x - rx} ${y} C${x - rx} ${n(y - ry * .58)} ${n(x - rx * .54)} ${y - ry} ${x} ${y - ry}Z`, fill, w);
    }
    return {
      C,
      rect,
      line,
      path,
      oval
    };
  })();

  // art-upright. Preserve independent names for straightforward source editing.
  const Furniture = (() => {
    // Furniture symbols follow the room axes. Depth is a thin parallel band,
    // never an oblique side or a sheared tabletop. Quarter turns preserve the plan.
    const {
      C,
      rect,
      line,
      path,
      oval
    } = Ink;
    const {
      ink,
      paper
    } = C;
    const feet = (x1, x2, y, w = 8, h = 6) => rect(x1, y, w, h, ink, 1, 1) + rect(x2, y, w, h, ink, 1, 1);
    const palette = [C.blue, C.pink, C.yellow, C.green, C.purple];
    function uprightDrawing(id) {
      let a = '';
      if (id === 'bed') {
        a = rect(9, 9, 138, 296, '#eab66b', 4);
        a += rect(15, 26, 126, 272, paper, 3);
        a += rect(9, 9, 138, 17, '#eab66b', 3) + line('M18 16H138', 1.2);
        a += rect(28, 41, 100, 45, paper, 8) + line('M36 49Q78 45 120 49M37 77Q78 81 119 77', 1.3);
        a += rect(16, 99, 124, 194, C.green, 2);
        a += rect(16, 99, 124, 23, C.yellow, 2, 1.8);
        a += path('M130 123H140V293H130Z', ink, 1.3);
        a += line('M29 152Q24 167 28 180M114 259Q119 271 116 283', 1.5);
        a += rect(10, 298, 136, 8, ink, 1, 1.7);
      }
      if (id === 'wardrobe') {
        a = feet(16, 132, 67, 8, 6) + rect(8, 9, 140, 59, C.purple, 2);
        // A very narrow cap is the only depth cue; all four outer edges stay axial.
        a += rect(8, 8, 140, 8, ink, 2, 1.8);
        a += rect(16, 22, 58, 40, '#d7bde1', 2, 1.5) + rect(82, 22, 58, 40, '#d7bde1', 2, 1.5);
        a += line('M65 36V49M91 36V49', 3) + line('M78 17V66', 1.5);
        a += rect(22, 28, 10, 7, C.yellow, 1, 1.1);
      }
      if (id === 'bookcase') {
        a = feet(16, 132, 67, 8, 6) + rect(8, 8, 140, 61, C.orange, 2);
        a += rect(8, 8, 140, 7, C.yellow, 1, 1.8);
        a += rect(15, 19, 126, 20, ink, 1, 1.4) + rect(15, 45, 126, 17, ink, 1, 1.4);
        for (let i = 0; i < 8; i++) {
          const x = 20 + i * 14,
            h = 13 + i % 3;
          a += rect(x, 37 - h, 10, h, palette[i % 5], .5, 1.1);
          if (i % 2 === 0) a += line(`M${x + 3} ${39 - h}V34`, .8);
        }
        for (let i = 0; i < 4; i++) a += rect(20 + i * 13, 48, 9, 12, palette[(i + 2) % 5], .5, 1.1);
        a += rect(88, 49, 40, 11, paper, 1, 1.1) + line('M100 54H115', 1.6);
        a += line('M13 42H143', 2.2);
      }
      if (id === 'desk') {
        // A plain tabletop and visible legs identify the table without a paper/clipboard motif.
        // All edges remain aligned to the floor plan; dark bands use the approved ink style.
        a = rect(31, 94, 8, 38, ink, 1, 1.6) + rect(117, 94, 8, 38, ink, 1, 1.6);
        a += rect(16, 101, 12, 47, ink, 1.5, 1.8) + rect(128, 101, 12, 47, ink, 1.5, 1.8);
        a += rect(17, 122, 4, 24, C.orange, .5, 1) + rect(129, 122, 4, 24, C.orange, .5, 1);
        a += rect(9, 22, 138, 100, ink, 2.5);
        a += rect(9, 13, 138, 101, C.orange, 2.5);
        a += line('M18 22H138', 1.2);
        a += path('M139 23H147V114H139Z', ink, 1);
        a += rect(15, 114, 126, 8, C.orange, 1, 1.8);
        // A folded cloth: soft lower hem and a single corner fold, no writing.
        a += path('M27 40H68V78Q58 81 48 79Q37 81 27 78Z', paper, 1.6);
        a += path('M55 40H68V53Z', C.gray, 1.2);
        a += line('M33 73Q48 75 62 73', .9);
      }
      if (id === 'chair') {
        // Upright arched back, two arms and a separate cushion; only thin axial depth.
        // The art adapter maps this front-down drawing to the model's front-left rot 0.
        a = feet(17, 53, 66, 8, 7) + rect(12, 32, 54, 37, ink, 6);
        a += path('M17 37V24Q17 6 39 6Q61 6 61 24V37Z', C.orange, 2.2);
        a += path('M23 35V24Q23 14 39 14Q55 14 55 24V35Z', '#b9e0ce', 1.5);
        a += rect(21, 36, 36, 26, '#b9e0ce', 5, 1.8);
        a += rect(17, 61, 44, 8, C.orange, 4, 1.8);
        a += rect(11, 32, 10, 33, C.orange, 4, 2.2) + rect(57, 32, 10, 33, C.orange, 4, 2.2);
        a += path('M64 36H67V62Q67 65 64 65Z', ink, 1);
      }
      if (id === 'lowcabinet') {
        a = feet(17, 131, 67, 8, 6) + rect(8, 22, 140, 47, ink, 2);
        a += rect(8, 9, 140, 25, C.yellow, 2);
        a += rect(15, 36, 126, 27, C.yellow, 1.5, 1.4);
        a += rect(21, 41, 114, 17, '#fff0ad', 1, 1.1);
        a += line('M66 49H90', 2.7) + line('M16 65H140', 1.4);
      }
      if (id === 'sofa') {
        a = feet(20, 128, 140, 8, 7) + rect(9, 13, 138, 129, ink, 8);
        a += rect(17, 10, 122, 29, '#f5b3ca', 7) + line('M27 18Q77 15 129 18', 1.2);
        a += rect(25, 40, 51, 82, '#f7c2d3', 5) + rect(81, 40, 50, 82, '#f7c2d3', 5);
        a += rect(8, 37, 17, 96, C.pink, 5) + rect(131, 37, 17, 96, ink, 5);
        a += rect(131, 37, 10, 91, C.pink, 4, 1.6);
        a += rect(25, 126, 106, 10, ink, 2, 1.8);
        a += rect(36, 50, 29, 29, C.yellow, 5, 1.7) + line('M42 56Q50 54 59 56', 1.1);
      }
      if (id === 'rug') {
        a = rect(8, 9, 140, 216, C.blue, 2) + rect(16, 29, 124, 176, '#d3e7e9', 1, 1.4);
        a += line('M22 39H134M22 194H134', 3.5, '#619bac');
        for (let x = 18; x < 145; x += 10) a += line(`M${x} 4V9M${x} 225V230`, 1.3);
        a += `<path d="M78 30V204M17 78H139M17 156H139" fill="none" stroke="#3b7b91" stroke-width="1.2" stroke-dasharray="3 5"/>`;
      }
      if (id === 'boxes') {
        for (const x of [6, 84]) {
          a += rect(x, 18, 66, 51, ink, 2) + rect(x, 10, 66, 48, '#f6d594', 2);
          a += rect(x + 27, 10, 12, 48, '#fff0bd', 0, 1.2) + line(`M${x + 14} 36H${x + 52}`, 1.1);
          a += line(`M${x + 24} 64H${x + 42}`, 2.2);
        }
      }
      if (id === 'suitcase') {
        a = feet(17, 53, 66, 7, 7);
        a += path('M27 15V7H51V15H45V12H33V15Z', ink, 1.3);
        a += rect(12, 16, 54, 50, ink, 5) + rect(12, 16, 54, 44, C.red, 5);
        a += line('M24 22V54M54 22V54', 1.7) + rect(31, 32, 16, 12, C.yellow, 1, 1.5);
        a += line('M18 22V52', 1.1, paper);
      }
      if (id === 'plant') {
        a = path('M24 48H54L50 70H29Z', '#f2a57a', 1.8) + oval(39, 48, 16, 5, C.orange, 1.7) + oval(39, 48, 11, 3, ink, 1.2);
        a += line('M39 48V21M38 42L23 28M41 39L56 23', 2);
        a += path('M37 39Q13 35 13 13Q34 15 37 39Z', C.green, 1.8);
        a += path('M41 35Q43 10 65 11Q64 31 41 35Z', C.green, 1.8) + path('M43 33Q56 27 65 11Q64 31 43 33Z', ink, 1);
        a += path('M39 27Q27 12 40 4Q52 15 39 27Z', C.green, 1.8);
        a += path('M46 53H53L50 70H45Z', ink, 1.1);
        a += line('M32 56L34 64', 1.1);
      }
      return a;
    }
    return {
      uprightDrawing
    };
  })();

  // art-plan. Preserve independent names for straightforward source editing.
  const Drawing = (() => {
    const {
      uprightDrawing
    } = Furniture;
    const {
      ITEMS,
      size
    } = Rules;
    const {
      C,
      rect,
      oval,
      line: inkLine,
      path: inkPath
    } = Ink;
    // R14: R13 projection retained; reference-driven print colours and hand ink.
    const S = 78,
      OX = 66,
      OY = 54,
      ink = C.ink,
      paper = C.paper;
    // R26: entry and walk button share a 44px-minimum footer. The cream
    // threshold bridges the room wall; the standing pad starts below it.
    // R27: the entry extends the pale floor; yellow is reserved for the walk action.
    const ENTRY = {
      x: 223,
      y: 532,
      width: 76,
      height: 66
    };
    // R30: center within the full entrance tile, from the thin grid line at
    // 522 to the inside bottom wall, including the threshold above ENTRY.y.
    const entryActor = () => [2, ((522 + ENTRY.y + ENTRY.height - 3.5) / 2 - OY) / S - .5];
    const defaultRotation = id => id === 'chair' ? 3 : 0;
    const n = v => Math.round(v * 1000) / 1000;
    const project = (x, y, z = 0) => [OX + x * S, OY + y * S];
    const unproject = (x, y) => [(x - OX) / S, (y - OY) / S];
    const line = (d, c = ink, w = 2.2, extra = '') => inkLine(d, w, c).replace('/>', ` ${extra}/>`);
    const shape = (d, fill, w = 2.5) => inkPath(d, fill, w);
    const ellipse = oval;
    const box = (x, y, w, h, fill, r = 4) => rect(x, y, w, h, fill, r);
    function furniture(p, scene = []) {
      const item = ITEMS[p.id],
        [w, h] = size(p),
        [x, y] = project(p.x, p.y),
        W = item.w * S,
        H = item.h * S;
      // Compress the plant's tabletop depth so both logical rows sit above the front rim.
      const support = p.id === 'plant' && p.on === 'desk' && scene.find(a => a.id === 'desk');
      if (support) {
        const py = OY + support.y * S + 14 + (p.y - support.y) * 36,
          px = x + 5.85;
        return {
          markup: `<g transform="translate(${n(px)} ${n(py)}) scale(.85)">${uprightDrawing(p.id)}</g>`,
          bounds: [px, py, px + S * .85, py + S * .85]
        };
      }
      const turns = ['translate(0 0)', `translate(${H} 0) rotate(90)`, `translate(${W} ${H}) rotate(180)`, `translate(0 ${W}) rotate(270)`];
      return {
        markup: `<g transform="translate(${n(x)} ${n(y)})"><g transform="${turns[['plant', 'suitcase', 'desk'].includes(p.id) ? 0 : p.id === 'chair' ? (p.rot + 1) % 4 : p.rot]}">${uprightDrawing(p.id)}</g></g>`,
        bounds: [x + 2, y + 2, x + w * S - 2, y + h * S - 2]
      };
    }
    function tile(x, y, fill, extra = '') {
      const [a, b] = project(x, y);
      return `<rect x="${n(a + 1)}" y="${n(b + 1)}" width="76" height="76" fill="${fill}" ${extra}/>`;
    }
    function ground(withTitle = false) {
      // The open-bottom caption panel shares the room's top border as its divider.
      let a = withTitle ? shape('M59 47V-33Q300-34 541-33V47', paper, 2.2).replace('<path', '<path data-title-frame="true"') : '';
      a += box(59, 47, 482, 482, paper, 2).replace('<path', '<path data-room-frame="true"');
      // Two quiet cream tiles restore the screenshot palette with continuous grout backing.
      a += `<rect x="66" y="54" width="468" height="468" fill="${C.floor}"/>`;
      for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) a += tile(x, y, (x + y) % 2 ? C.floorAlt : C.floor, `data-cell="${x},${y}"`);
      for (let i = 1; i < 6; i++) {
        const [x, y] = project(i, i);
        a += line(`M${x} 54V522M66 ${y}H534`, C.grid, 1.2);
      }
      a += line('M66 522V54H534V522', ink, 3);
      // R29: continue the room's two wall contours around the entrance. Keep
      // their 7-unit separation, white floor and the avatar's existing center.
      const end = ENTRY.y + ENTRY.height,
        innerBottom = end - 3.5,
        outerBottom = end + 3.5;
      a += `<rect x="215" y="522" width="92" height="${outerBottom - 522}" fill="${paper}"/>`;
      a += `<rect x="${ENTRY.x}" y="522" width="${ENTRY.width}" height="${ENTRY.y - 522}" fill="${C.floor}"/>`;
      a += `<rect data-entry-pad x="${ENTRY.x}" y="${ENTRY.y}" width="${ENTRY.width}" height="${innerBottom - ENTRY.y}" fill="${C.floor}"/>`;
      a += line(`M215 529V${outerBottom}H307V529`, ink, 2.2, 'data-entry-outer="true"');
      a += line(`M66 522H222V${innerBottom}H300V522H534`, ink, 3, 'data-entry-inner="true"');
      // Complete the bottom grid cell across the doorway without closing the wall.
      a += line('M222 522H300', C.grid, 1.2, 'data-entry-grid="true"');
      return a;
    }
    const frontWall = () => '';
    const shadow = () => '';
    function pawn(x, y, bounce = 0) {
      const [a, b] = project(x + .5, y + .5);
      return `<g data-pawn-slot transform="translate(${n(a)} ${n(b - bounce)})" pointer-events="none">${ellipse(0, 0, 29, 29, paper, 2)}</g>`;
    }
    function marker(c, color = '#5b9882') {
      const [x, y] = project(c[0] + .5, c[1] + .5);
      return `<circle cx="${x}" cy="${y}" r="5" fill="${color}" pointer-events="none"/>`;
    }
    function accessMarker(c, clear) {
      const [x, y] = project(c[0] + .5, c[1] + .5),
        color = clear ? '#38745e' : '#b94e49';
      return `<g transform="translate(${x} ${y})" pointer-events="none"><circle r="13" fill="${paper}" stroke="${color}" stroke-width="2"/>${line(clear ? 'M-5 0-1 4 6-4' : 'M-4-4 4 4M-4 4 4-4', color, 2.5)}</g>`;
    }
    function thumb(id, rot = defaultRotation(id)) {
      const a = furniture({
          id,
          x: 0,
          y: 0,
          rot
        }),
        [x0, y0, x1, y1] = a.bounds;
      return `<svg viewBox="${x0 - 4} ${y0 - 4} ${x1 - x0 + 8} ${y1 - y0 + 8}" aria-hidden="true">${a.markup}</svg>`;
    }
    function icon(name) {
      if (name === 'rotateFurniture') return '<svg viewBox="0 0 32 34" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 16.5 17 17 16.7 29 4.7 28.6Z" fill="#fffef8"/><path d="M8 9C17 2 28 9 27 20M22 16l5 5 4-5"/></svg>';
      const paths = {
        undo: 'M9 5 3 11l6 6M4 11h10a6 6 0 0 1 0 12',
        rotate: 'M19 9a8 8 0 1 0 0 7M19 4v5h-5',
        remove: 'M4 7h16M9 7V4h6v3M6 7l1 15h10l1-15M10 11v7M14 11v7',
        next: 'M5 13h14M13 7l6 6-6 6',
        sound: 'M4 9h4l5-4v14l-5-4H4zM17 8q5 4 0 8',
        muted: 'M4 9h4l5-4v14l-5-4H4zM17 9l5 6M22 9l-5 6',
        walk: 'M12 4h.01M10 9l-3 5M10 9l5 3 4 1M12 10l-2 7-3 5M11 16l5 6',
        check: 'M5 12l4 4L19 6'
      };
      return `<svg viewBox="0 0 24 26" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/>${name === 'walk' ? '<circle cx="12" cy="4" r="2.1" fill="currentColor" stroke="none"/>' : ''}</svg>`;
    }
    return {
      ENTRY,
      entryActor,
      defaultRotation,
      project,
      unproject,
      furniture,
      tile,
      ground,
      frontWall,
      shadow,
      pawn,
      marker,
      accessMarker,
      thumb,
      icon
    };
  })();

  // demo. Preserve independent names for straightforward source editing.
  const Demonstration = (() => {
    const {
      defaultRotation,
      entryActor
    } = Drawing;
    const {
      LEVELS
    } = Rooms;
    // A presentation-only scene. Nothing here reads or writes the player's run.
    // Keep R19's arrangement and omission of the bookcase and low cabinet.
    const order = ['rug', 'bed', 'desk', 'chair', 'wardrobe', 'sofa', 'boxes', 'suitcase', 'plant'];
    const DEMO_ROOM = order.map(id => ({
      ...LEVELS[2].solution.find(p => p.id === id),
      ...(id === 'chair' ? {
        rot: defaultRotation(id)
      } : {})
    }));
    const DEMO_LENGTH = 18;
    const DEMO_CUES = [];
    const DEMO_MOVES = [{
      id: 'desk',
      at: 1.2,
      drop: 3.4,
      slot: 0
    }, {
      id: 'chair',
      at: 4.6,
      drop: 6.8,
      slot: 1
    }, {
      id: 'plant',
      at: 8,
      drop: 10.2,
      slot: 2
    }];
    const ease = t => t * t * (3 - 2 * t);
    function demoScene(seconds, reduced = false) {
      const t = (seconds % DEMO_LENGTH + DEMO_LENGTH) % DEMO_LENGTH;
      if (reduced) return {
        placed: DEMO_ROOM.map(p => ({
          ...p
        })),
        actor: entryActor(),
        moving: null,
        remaining: [],
        fade: 1
      };
      const resetting = t >= 16,
        fade = t < 15 ? 1 : Math.max(0, 16 - t);
      const placed = DEMO_ROOM.filter(p => !DEMO_MOVES.some(m => m.id === p.id) || !resetting && DEMO_MOVES.find(m => m.id === p.id).drop <= t).map(p => ({
        ...p
      }));
      const current = !resetting && DEMO_MOVES.find(m => t >= m.at && t < m.drop);
      const moving = current ? {
        ...current,
        piece: {
          ...DEMO_ROOM.find(p => p.id === current.id)
        },
        progress: ease((t - current.at) / (current.drop - current.at))
      } : null;
      const remaining = DEMO_MOVES.filter(m => resetting || t < m.at).map(m => m.id);
      const start = entryActor(),
        travel = start[1] - 4;
      let actor = start;
      if (t >= 11 && t < 12.8) actor = [2, start[1] - ease((t - 11) / 1.8) * travel];else if (t >= 12.8 && t < 13.4) actor = [2, 4];else if (t >= 13.4 && t < 15) actor = [2, 4 + ease((t - 13.4) / 1.6) * travel];
      return {
        placed,
        actor,
        moving,
        remaining,
        fade
      };
    }
    return {
      DEMO_ROOM,
      DEMO_LENGTH,
      DEMO_CUES,
      DEMO_MOVES,
      demoScene
    };
  })();

  // audio. Preserve independent names for straightforward source editing.
  const ContactAudio = (() => {
    // R32: short synthesized tactile contacts. No sampled/recorded material claims.
    // Keep the approved success notes and their oscillator envelope unchanged.
    function cueNotes(kind, id) {
      if (kind === 'success') return [1, 1.25, 1.5].map((ratio, i) => ({
        hz: 520 * ratio,
        end: 500 * ratio,
        gain: .22,
        duration: .18,
        wave: 'sine',
        at: i * .10
      }));
      return [];
    }
    const contactCache = new WeakMap();
    function contactType(kind, id) {
      if (kind === 'step' || kind === 'error') return kind;
      if (['bed', 'sofa', 'rug', 'suitcase'].includes(id)) return 'fabric';
      if (id === 'plant') return 'ceramic';
      if (id === 'boxes') return 'paper';
      return 'wood';
    }
    function contactSamples(type, rate) {
      // Small damped resonances and filtered texture, with no pitch slides.
      const specs = {
          wood: {
            length: .085,
            attack: .004,
            decay: .022,
            cutoff: 1200,
            grain: .22,
            modes: [[320, .6, .020], [710, .25, .013], [1230, .09, .008]]
          },
          fabric: {
            length: .105,
            attack: .009,
            decay: .027,
            cutoff: 500,
            grain: .9,
            modes: [[230, .13, .018]]
          },
          paper: {
            length: .075,
            attack: .005,
            decay: .017,
            cutoff: 1500,
            grain: .7,
            modes: [[360, .15, .012], [820, .06, .007]]
          },
          ceramic: {
            length: .105,
            attack: .0045,
            decay: .028,
            cutoff: 1300,
            grain: .08,
            modes: [[540, .65, .023], [1180, .14, .014], [1730, .035, .009]]
          },
          error: {
            length: .135,
            attack: .006,
            decay: .019,
            cutoff: 850,
            grain: .22,
            modes: [[280, .55, .018], [610, .12, .009]]
          }
        },
        p = specs[type] || specs.wood,
        data = new Float32Array(Math.ceil(rate * p.length));
      let seed = 1937;
      for (const c of type) seed = seed * 31 + c.charCodeAt(0) >>> 0;
      let low = 0,
        low2 = 0,
        low3 = 0,
        dc = 0,
        peak = 0;
      const lp = 1 - Math.exp(-2 * Math.PI * p.cutoff / rate),
        hp = 1 - Math.exp(-2 * Math.PI * 100 / rate);
      function hit(t) {
        if (t < 0) return 0;
        const attack = Math.sin(Math.PI * .5 * Math.min(1, t / p.attack)) ** 2;
        return attack * Math.exp(-t / p.decay);
      }
      for (let i = 0; i < data.length; i++) {
        const t = i / rate;
        seed = 1664525 * seed + 1013904223 >>> 0;
        low += lp * (seed / 2147483648 - 1 - low);
        low2 += lp * (low - low2);
        low3 += lp * (low2 - low3);
        dc += hp * (low3 - dc);
        let value = (low3 - dc) * p.grain;
        for (const [hz, weight, decay] of p.modes) value += Math.sin(2 * Math.PI * hz * t) * weight * Math.exp(-t / decay);
        // Error is a soft two-part contact, not an alarm or descending buzz.
        const envelope = hit(t) + (type === 'error' ? .68 * hit(t - .057) : 0);
        const release = Math.min(1, Math.max(0, (p.length - t) / .014));
        data[i] = value * envelope * release * release;
        peak = Math.max(peak, Math.abs(data[i]));
      }
      // 0.18 peak, shorter energy and no bright sliding tail. Success is untouched.
      if (peak) for (let i = 0; i < data.length; i++) data[i] *= .18 / peak;
      data[0] = 0;
      data[data.length - 1] = 0;
      return data;
    }
    function scheduleCue(ctx, kind, id, start = ctx.currentTime, track = () => {}) {
      if (kind === 'step') return; // Footsteps use the selected B samples through the RD SFX runtime.
      if (kind !== 'success') {
        const type = contactType(kind, id);
        let cache = contactCache.get(ctx);
        if (!cache) {
          cache = new Map();
          contactCache.set(ctx, cache);
        }
        let buffer = cache.get(type);
        if (!buffer) {
          const data = contactSamples(type, ctx.sampleRate);
          buffer = ctx.createBuffer(1, data.length, ctx.sampleRate);
          buffer.getChannelData(0).set(data);
          cache.set(type, buffer);
        }
        const o = ctx.createBufferSource(),
          g = ctx.createGain();
        o.buffer = buffer;
        g.gain.setValueAtTime(1, start);
        o.connect(g);
        g.connect(ctx.destination);
        track(o, g);
        o.start(start);
        o.stop(start + buffer.duration + .005);
        return;
      }
      for (const n of cueNotes(kind, id)) {
        const o = ctx.createOscillator(),
          g = ctx.createGain(),
          t = start + n.at;
        o.type = n.wave;
        o.frequency.setValueAtTime(n.hz, t);
        o.frequency.exponentialRampToValueAtTime(n.end, t + n.duration);
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(n.gain, t + .006);
        g.gain.exponentialRampToValueAtTime(.0001, t + n.duration);
        o.connect(g);
        g.connect(ctx.destination);
        track(o, g);
        o.start(t);
        o.stop(t + n.duration + .015);
      }
    }
    // R38: one consistent B foley clip for both feet; no changing timbre on visits.
    // Preserve the selected audition level after the runtime's normalization.
    const STEP_KEYS = ['room_step'];
    function registerSteps(runtime) {
      if (!runtime?.register) return;
      runtime.register({
        room_step: {
          path: './assets/sfx_step.mp3',
          gain: 1 / 2.8
        }
      });
    }
    class Sound {
      constructor(storage, {
        contextFactory = () => globalThis.SFX?.ctx || new (window.AudioContext || window.webkitAudioContext)(),
        store = globalThis.localStorage,
        onState = () => {},
        onCue = () => {},
        onSamples = () => {}
      } = {}) {
        this.storage = storage;
        this.factory = contextFactory;
        this.store = store;
        this.onState = onState;
        this.onCue = onCue;
        this.ctx = null;
        this.nodes = new Set();
        this.muted = false;
        this.stepAudio = globalThis.SFX;
        this.stepIndex = 0;
        this.lastStepAt = -Infinity;
        try {
          this.muted = store.getItem(storage + '-muted') === '1';
        } catch {}
        if (this.stepAudio?.register) {
          registerSteps(this.stepAudio);
          this.stepAudio.setMuted(this.muted);
          Promise.all(STEP_KEYS.map(key => this.stepAudio.load(key))).then(() => onSamples(STEP_KEYS.every(key => this.stepAudio.buffers[key]) ? 'ready' : 'unavailable')).catch(() => onSamples('unavailable'));
        } else onSamples('unavailable');
        this.report();
      }
      report() {
        this.onState(this.muted ? 'muted' : this.ctx?.state === 'running' ? 'ready' : 'locked');
      }
      unlock(event) {
        if (!event?.isTrusted || !['pointerdown', 'keydown', 'click'].includes(event.type) || this.muted) return Promise.resolve(false);
        try {
          this.ctx ??= this.factory();
          this.ctx.onstatechange = () => this.report();
          if (this.ctx.state === 'running') {
            this.report();
            return Promise.resolve(true);
          }
          return this.ctx.resume().then(() => {
            this.report();
            return this.ctx.state === 'running';
          }).catch(() => {
            this.report();
            return false;
          });
        } catch {
          return false;
        }
      }
      play(kind, id) {
        if (this.muted || this.ctx?.state !== 'running') return false;
        try {
          if (kind === 'step') {
            const key = STEP_KEYS[this.stepIndex % STEP_KEYS.length];
            // Do not substitute the rejected buzzer or queue stale footsteps while loading.
            if (!this.stepAudio?.buffers[key] || this.ctx.currentTime - this.lastStepAt < .1) return false;
            this.lastStepAt = this.ctx.currentTime;
            this.stepIndex++;
            // This iframe uses SFX only for these footsteps. Each completed grid move is
            // an intentional action; reset the runtime's six-cue burst cap for that move.
            this.stepAudio.reset();
            this.stepAudio.play(key, {
              rate: 1,
              minGapMs: 100
            });
            this.onCue({
              kind,
              id,
              source: key,
              at: this.ctx.currentTime
            });
            return true;
          }
          scheduleCue(this.ctx, kind, id, this.ctx.currentTime, (o, g) => {
            this.nodes.add(o);
            o.onended = () => {
              this.nodes.delete(o);
              o.disconnect();
              g.disconnect();
            };
          });
          this.onCue({
            kind,
            id
          });
          return true;
        } catch {
          return false;
        }
      }
      stop() {
        this.stepAudio?.stopAll();
        this.lastStepAt = -Infinity;
        for (const o of this.nodes) {
          try {
            o.stop();
            o.disconnect();
          } catch {}
        }
        this.nodes.clear();
      }
      toggle(event) {
        this.muted = !this.muted;
        this.stop();
        this.stepAudio?.setMuted(this.muted);
        try {
          this.store.setItem(this.storage + '-muted', this.muted ? '1' : '0');
        } catch {}
        this.report();
        if (!this.muted) this.unlock(event);
        return this.muted;
      }
    }
    return {
      cueNotes,
      contactSamples,
      scheduleCue,
      Sound,
      registerSteps,
      STEP_KEYS
    };
  })();

  // lifecycle. Preserve independent names for straightforward source editing.
  const Lifecycle = (() => {
    // Local animation clock: pause without advancing a walking step or replaying cues.
    function animationClock(env = window) {
      let paused = false,
        pauseAt = 0,
        offset = 0,
        serial = 0;
      const frames = new Map();
      const now = () => env.performance.now() - offset - (paused ? env.performance.now() - pauseAt : 0);
      function schedule(id, entry) {
        entry.native = env.requestAnimationFrame(() => {
          if (paused || !frames.has(id)) return;
          frames.delete(id);
          entry.fn(now());
        });
      }
      return {
        get paused() {
          return paused;
        },
        now,
        request(fn) {
          const id = ++serial,
            entry = {
              fn
            };
          frames.set(id, entry);
          if (!paused) schedule(id, entry);
          return id;
        },
        cancel(id) {
          const entry = frames.get(id);
          if (entry) {
            env.cancelAnimationFrame(entry.native);
            frames.delete(id);
          }
        },
        pause(next) {
          if (next === paused) return;
          if (next) {
            pauseAt = env.performance.now();
            paused = true;
            for (const entry of frames.values()) env.cancelAnimationFrame(entry.native);
          } else {
            offset += env.performance.now() - pauseAt;
            paused = false;
            for (const [id, entry] of frames) schedule(id, entry);
          }
        }
      };
    }
    function gameLifecycle({
      onStart,
      onPause,
      onState
    }, env = window) {
      const params = new URLSearchParams(env.location.search),
        session = params.get('psession');
      const hosted = env.parent !== env && params.get('phost') === '1' && /^[a-f0-9]{32}$/.test(session || '');
      const clock = animationClock(env);
      let ready = false,
        started = false,
        startCount = 0,
        hostActive = !hosted,
        pageAway = false;
      const state = () => ({
        hosted,
        started,
        startCount,
        paused: clock.paused
      });
      const post = type => {
        if (hosted) env.parent.postMessage({
          channel: 'playable-host',
          version: 1,
          type,
          session,
          ...(type === 'ready' ? {
            capabilities: ['activity-v1']
          } : {})
        }, env.location.origin);
      };
      function sync() {
        const paused = pageAway || env.document.hidden || hosted && !started || started && !hostActive;
        if (paused !== clock.paused) {
          clock.pause(paused);
          if (paused) onPause();
        }
        onState(state());
      }
      function start() {
        if (!ready) return;
        if (started) {
          post('started');
          return;
        }
        started = true;
        startCount++;
        hostActive = true;
        sync();
        onStart();
        post('started');
      }
      function message(event) {
        const d = event.data;
        if (!hosted || event.source !== env.parent || event.origin !== env.location.origin || d?.channel !== 'playable-host' || d.version !== 1 || d.session !== session) return;
        if (d.type === 'init' && ready) post('ready');
        if (d.type === 'start') start();
        if (d.type === 'activity' && typeof d.active === 'boolean') {
          hostActive = d.active;
          sync();
        }
      }
      return {
        hosted,
        clock,
        get paused() {
          return clock.paused;
        },
        localStart() {
          if (!hosted) start();
        },
        ready() {
          ready = true;
          env.addEventListener('message', message);
          env.document.addEventListener('visibilitychange', sync);
          env.addEventListener('pagehide', () => {
            pageAway = true;
            sync();
          });
          env.addEventListener('pageshow', () => {
            pageAway = false;
            sync();
          });
          sync();
          post('ready');
        }
      };
    }
    return {
      animationClock,
      gameLifecycle
    };
  })();
  const {
    Sound
  } = ContactAudio;
  const {
    gameLifecycle
  } = Lifecycle;
  const {
    demoScene,
    DEMO_CUES,
    DEMO_LENGTH,
    DEMO_MOVES
  } = Demonstration;
  const {
    LEVELS,
    HINT_LIMIT,
    freshRun,
    advanceRun
  } = Rooms;
  const {
    ITEMS,
    ROOM,
    SURFACES,
    size,
    footprint,
    surfaceCandidate,
    withPiece,
    withoutPiece,
    accessStatus,
    placementError,
    turnPlacement,
    inspect,
    tour
  } = Rules;
  const {
    ENTRY,
    entryActor,
    project,
    unproject,
    furniture,
    ground,
    frontWall,
    shadow,
    pawn,
    marker,
    accessMarker,
    tile,
    thumb,
    icon,
    defaultRotation
  } = Drawing;
  const $ = id => document.getElementById(id),
    root = $('game'),
    board = $('board'),
    tray = $('tray');
  const params = new URLSearchParams(location.search);
  const STORAGE = 'playable-25-candidate-r22-run-v4',
    clone = a => a.map(p => ({
      ...p
    }));
  // Independent candidate namespace. Never read/write/replace the released V4 run.
  // A fresh visit still starts room one, as in the approved game.
  let restartBackupPending = true;
  const run = freshRun();
  let hintsUsed = run.hintsUsed,
    hintGuide = null,
    trayGlide = 0;
  let guidePlaced = false,
    guideTurned = false,
    guideWalked = false,
    guideRotateId = null;
  let levelIndex = run.levelIndex,
    placed = clone(run.placed),
    history = [],
    selected = null,
    pendingRot = 0,
    ghost = null,
    gesture = null,
    walking = false,
    won = run.won,
    failed = null,
    visits = [],
    actor = null,
    trail = [],
    frame = 0,
    walkToken = 0,
    noticeTimer = 0;
  const level = () => LEVELS[levelIndex];
  // Batch 2 has no demonstration phase.
  let demo = false,
    demoView = null,
    demoFrameId = 0,
    demoStarted = 0,
    demoLast = 0;
  const sound = new Sound(STORAGE, {
    onState: value => root.dataset.audio = value,
    onSamples: value => root.dataset.stepAssets = value,
    onCue: cue => {
      root.dataset.lastSound = cue.kind;
      root.dataset.soundCount = String(Number(root.dataset.soundCount || 0) + 1);
      if (cue.kind === 'step') {
        root.dataset.stepCount = String(Number(root.dataset.stepCount || 0) + 1);
        root.dataset.stepSource = cue.source;
        root.dataset.stepCell = cue.id || '';
        if (params.get('qa') === '1') root.dataset.stepTimes = [...(root.dataset.stepTimes || '').split(',').filter(Boolean), cue.at.toFixed(4)].slice(-120).join(',');
      }
    }
  });
  const profileNode = document.createElementNS('http://www.w3.org/2000/svg', 'foreignObject');
  profileNode.setAttribute('x', '-26');
  profileNode.setAttribute('y', '-26');
  profileNode.setAttribute('width', '52');
  profileNode.setAttribute('height', '52');
  const profileImage = document.createElement('img');
  profileImage.className = 'profile-image';
  profileImage.alt = "Me";
  profileImage.draggable = false;
  const DEFAULT_AVATAR = './assets/user-placeholder.svg';
  profileImage.src = DEFAULT_AVATAR;
  profileNode.appendChild(profileImage);
  let profileCancel = () => {},
    avatarFromProfile = '',
    usingDefault = true;
  profileImage.onerror = () => {
    if (usingDefault) return;
    usingDefault = true;
    root.dataset.profile = 'image-error';
    profileImage.src = DEFAULT_AVATAR;
  };
  profileImage.onload = () => {
    if (!usingDefault) root.dataset.profile = 'ready';
  };
  function loadProfile() {
    profileCancel();
    avatarFromProfile = '';
    usingDefault = true;
    profileImage.src = DEFAULT_AVATAR;
    profileCancel = requestCurrentUser((avatar, nickname) => {
      avatarFromProfile = avatar;
      usingDefault = !avatar;
      profileImage.alt = nickname;
      profileImage.src = avatar || DEFAULT_AVATAR;
    }, state => root.dataset.profile = state);
  }
  loadProfile();
  addEventListener('pagehide', () => profileCancel());
  addEventListener('pageshow', e => {
    if (e.persisted) loadProfile();
  });
  const lifecycle = gameLifecycle({
    onStart() {
      save();
      const url = new URL(location.href);
      if (url.searchParams.has('start')) {
        url.searchParams.delete('start');
        window.history.replaceState(null, '', url);
      }
      demo = false;
      lifecycle.clock.cancel(demoFrameId);
      sound.stop();
      say('');
      render();
    },
    onPause() {
      pointerCancel();
      sound.stop();
      root.dataset.activeVoices = String(sound.nodes.size + Object.keys(sound.stepAudio?.activeByKey || {}).length);
    },
    onState(state) {
      root.inert = state.paused;
      root.dataset.paused = String(state.paused);
      root.dataset.hosted = String(state.hosted);
      root.dataset.startCount = String(state.startCount);
    }
  });
  function fit() {
    const b = getComputedStyle(document.body),
      l = parseFloat(b.paddingLeft),
      r = parseFloat(b.paddingRight),
      t = parseFloat(b.paddingTop),
      bottom = parseFloat(b.paddingBottom);
    const s = Math.min((innerWidth - l - r) / 390, (innerHeight - t - bottom) / 598, 1.4),
      hit = Math.max(44, 44 / s),
      boardScale = 330 / 484;
    root.style.setProperty('--tray-slot', `${Math.max(hit, hit > 47 ? 72 : 58)}px`);
    root.style.setProperty('--scale', s);
    root.style.setProperty('--hit', `${hit}px`);
    const stageTop = t + (innerHeight - t - bottom - 598 * s) / 2;
    root.querySelector('header').style.top = Math.max(30, (40 + t - stageTop) / s) + 'px';
    root.style.setProperty('--center-x', `${(innerWidth + l - r) / 2}px`);
    root.style.setProperty('--center-y', `${(innerHeight + t - bottom) / 2}px`);
    const entryHeight = Math.max(45, hit),
      entryTop = 56 + hit + (ENTRY.y - 40) * boardScale;
    ENTRY.height = entryHeight / boardScale;
    root.style.setProperty('--entry-top', `${entryTop}px`);
    root.style.setProperty('--entry-height', `${entryHeight}px`);
    root.style.setProperty('--shelf-top', `${Math.max(508, entryTop + entryHeight + 28)}px`);
    // Keep the final message and replay together below the entry, including short safe-area views.
    const finishFont = Math.max(18, 22 - (hit - 44) * .3),
      finishGap = Math.max(2, 8 - (hit - 44) * .45);
    const finishHeight = finishFont + 4 + finishGap + hit + 3,
      entryBottom = entryTop + entryHeight;
    root.style.setProperty('--finish-font', `${finishFont}px`);
    root.style.setProperty('--finish-gap', `${finishGap}px`);
    root.style.setProperty('--finish-top', `${entryBottom + Math.max(0, (598 - entryBottom - finishHeight) / 2)}px`);
    root.style.setProperty('--demo-shelf-top', `${Math.max(496, 81 + (ENTRY.y - 40) * boardScale + entryHeight + 28)}px`);
    if (demo) demoView = demoScene(demoLast, matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (board.childElementCount) {
      renderBoard();
      renderTray();
      renderCoach();
    }
  }
  addEventListener('resize', fit);
  fit();
  let celebrationFrame = 0;
  function stopCelebration() {
    lifecycle.clock.cancel(celebrationFrame);
    celebrationFrame = 0;
    $('celebration').replaceChildren();
    $('celebration').setAttribute('hidden', '');
    root.dataset.celebrating = 'false';
  }
  function launchCelebration() {
    stopCelebration();
    const layer = $('celebration'),
      palette = ['#ffe77c', '#83cabb', '#e9b0c8', '#c8b2d4', '#f8ba7b'],
      reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const papers = Array.from({
      length: 34
    }, (_, i) => ({
      side: i % 2 ? 1 : -1,
      delay: i % 6 * .025,
      vx: 20 + i * 17 % 56,
      vy: 190 + i * 29 % 105,
      spin: (i % 2 ? 1 : -1) * (70 + i % 7 * 12)
    }));
    playableReplaceMarkup(layer, papers.map((p, i) => `<g data-paper="${i}" fill="${palette[i % palette.length]}" stroke="#262724" stroke-width=".9" stroke-linecap="round" stroke-linejoin="round">${i % 7 === 0 ? '<path d="M-3-7Q4-5 0-1T3 6" fill="none" stroke-width="1.5"/>' : i % 5 === 0 ? '<path d="M0-5 1.8-1.5 5 0 1.5 1.5 0 5-1.8 1.5-5 0-1.5-1.8Z"/>' : '<path d="M-3-4 3.6-3.4 3 4-3.5 3.3Z"/>'}</g>`).join(''));
    const nodes = [...layer.children],
      start = lifecycle.clock.now();
    layer.removeAttribute('hidden');
    root.dataset.celebrating = 'true';
    function draw(now) {
      const elapsed = (now - start) / 1000;
      if (elapsed > 2.8) {
        stopCelebration();
        return;
      }
      layer.dataset.phase = elapsed < .7 ? 'launch' : elapsed < 1.8 ? 'burst' : 'fall';
      papers.forEach((p, i) => {
        const t = reduced ? 1.05 : Math.max(0, elapsed - p.delay),
          x = (p.side < 0 ? 34 : 356) - p.side * p.vx * t + Math.sin(t * 4 + i) * 5,
          y = 468 - p.vy * t + 92 * t * t;
        nodes[i].setAttribute('transform', `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${(i * 31 + p.spin * t).toFixed(1)})`);
        nodes[i].setAttribute('opacity', elapsed < p.delay ? '0' : String(Math.min(1, (2.8 - elapsed) / .55)));
      });
      celebrationFrame = lifecycle.clock.request(draw);
    }
    draw(start);
  }
  function save() {
    try {
      if (restartBackupPending) {
        const previous = localStorage.getItem(STORAGE);
        if (previous !== null) localStorage.setItem(STORAGE + '-before-restart', previous);
        restartBackupPending = false;
      }
      localStorage.setItem(STORAGE, JSON.stringify({
        version: 4,
        levelIndex,
        placed,
        won,
        hintsUsed
      }));
    } catch {}
  }
  function renderCoach() {
    const remaining = level().inventory.filter(id => !placed.some(p => p.id === id));
    const stage = demo || levelIndex !== 0 || walking || won || gesture || ghost || $('notice').textContent ? 'off' : guideRotateId === selected && selected && !guideTurned && placed.some(p => p.id === selected) ? 'rotate' : !remaining.length && !guideWalked ? 'walk' : !guidePlaced && !selected ? 'place' : 'off';
    root.dataset.coach = stage;
    $('coach').hidden = stage === 'off';
    playableReplaceMarkup($('coach'), stage === 'rotate' ? `Tap ${icon('rotateFurniture')} to rotate.` : stage === 'walk' ? `Tap ${icon('walk')} to check the room.` : stage === 'place' ? "Drag the furniture." : '');
    const hand = $('coach-hand'),
      target = stage === 'rotate' || stage === 'walk' ? stage : '';
    if (target) hand.removeAttribute('hidden');else hand.setAttribute('hidden', '');
    if (hand.dataset.target !== target) {
      hand.dataset.target = target;
      hand.style.animation = 'none';
      void hand.getBoundingClientRect();
      hand.style.animation = '';
    }
  }
  function say(text, sticky = false) {
    clearTimeout(noticeTimer);
    $('notice').textContent = text;
    renderCoach();
    if (!sticky) noticeTimer = setTimeout(() => {
      $('notice').textContent = '';
      renderCoach();
    }, 3500);
  }
  function cancelWalk() {
    walkToken++;
    lifecycle.clock.cancel(frame);
    walking = false;
    actor = null;
    trail = [];
    visits = [];
    root.dataset.walkPhase = 'idle';
  }
  function commit(next) {
    hintGuide = null;
    history.push(clone(placed));
    if (history.length > 60) history.shift();
    placed = clone(next);
    won = false;
    failed = null;
    cancelWalk();
    save();
    render();
  }
  function insert(p) {
    const next = withPiece(placed, p),
      candidate = next.find(a => a.id === p.id),
      error = placementError(next, candidate);
    if (error) {
      say(error);
      sound.play('error');
      return false;
    }
    if (!guidePlaced && !guideTurned) guideRotateId = p.id;
    guidePlaced = true;
    commit(next);
    selected = p.id;
    pendingRot = p.rot;
    sound.play('place', p.id);
    say('');
    render();
    return true;
  }
  function select(id) {
    if (walking) return;
    if (guideRotateId && guideRotateId !== id) guideRotateId = null;
    const same = selected === id;
    selected = id;
    pendingRot = placed.find(p => p.id === id)?.rot ?? (same ? pendingRot : defaultRotation(id));
    failed = null;
    ghost = null;
    won = false;
    say(levelIndex === 0 && !guideTurned && !guidePlaced ? id === 'plant' ? ITEMS[id].hint : '' : ['plant', 'desk', 'suitcase'].includes(id) ? ITEMS[id].hint : '');
    render();
  }
  function turn() {
    if (!selected || walking || gesture) return;
    const p = placed.find(p => p.id === selected);
    if (p) {
      const pose = turnPlacement(placed, p);
      if (!pose) {
        say("Leave more room to rotate.");
        sound.play('error');
        return;
      }
      guideRotateId = null;
      if (insert(pose)) guideTurned = true;
    } else {
      pendingRot = (pendingRot + 1) % 4;
      if (ghost) ghost = {
        ...ghost,
        rot: pendingRot
      };
      guideTurned = true;
      sound.play('place', selected);
      render();
    }
    renderCoach();
  }
  function remove() {
    if (!selected || walking) return;
    const id = selected;
    if (placed.some(p => p.id === id)) {
      commit(withoutPiece(placed, id));
      selected = id;
      pendingRot = defaultRotation(id);
      render();
      sound.play('place', id);
    }
  }
  function advanceLevel() {
    const next = advanceRun({
      version: 4,
      levelIndex,
      placed,
      won,
      hintsUsed
    });
    if (!next) return;
    stopCelebration();
    cancelWalk();
    sound.stop();
    levelIndex = next.levelIndex;
    placed = clone(next.placed);
    hintsUsed = next.hintsUsed;
    hintGuide = null;
    resetTrayScroll();
    history = [];
    selected = null;
    ghost = null;
    gesture = null;
    pendingRot = 0;
    won = false;
    failed = null;
    save();
    say('');
    render();
  }
  function finishWalk() {
    if (!walking) return;
    // A walk only exists after inspect/tour succeeds. Cancel its pending frame
    // before completing so a late callback cannot finish a new room.
    cancelWalk();
    won = true;
    failed = null;
    sound.stop();
    actor = [...ROOM.entry];
    sound.play('success');
    save();
    render();
    launchCelebration();
  }
  function playAgain() {
    if (!won || walking) return;
    stopCelebration();
    cancelWalk();
    sound.stop();
    const next = freshRun();
    levelIndex = next.levelIndex;
    placed = clone(next.placed);
    hintsUsed = 0;
    hintGuide = null;
    resetTrayScroll();
    loadProfile();
    won = false;
    history = [];
    selected = null;
    pendingRot = 0;
    ghost = null;
    gesture = null;
    failed = null;
    // Tutorial progress is kept for this loaded session, including replay.
    restartBackupPending = true;
    save();
    say('');
    render();
  }
  function undo() {
    if (!history.length) return;
    guideRotateId = null;
    hintGuide = null;
    cancelWalk();
    sound.stop();
    placed = history.pop();
    won = false;
    selected = null;
    ghost = null;
    failed = null;
    save();
    say('');
    render();
  }
  function roomPoint(e, id = null) {
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(board.getScreenCTM().inverse());
    if (id === 'plant') {
      for (const p of placed.filter(p => SURFACES[p.id])) {
        const xy = unproject(pt.x, pt.y),
          [w, h] = size(p);
        if (xy[0] >= p.x && xy[0] < p.x + w && xy[1] >= p.y && xy[1] < p.y + h) return xy;
      }
    }
    return unproject(pt.x, pt.y);
  }
  function cellPoint(e) {
    return roomPoint(e, selected).map(Math.floor);
  }
  // Horizontal shelf gestures browse; vertical gestures lift a piece into the room.
  // Keep the gesture on the stable root because selecting a piece redraws the tray.
  function updateTrayEdges() {
    $('shelf').dataset.scrollLeft = String(tray.scrollLeft > 1);
    $('shelf').dataset.scrollRight = String(tray.scrollLeft < tray.scrollWidth - tray.clientWidth - 1);
  }
  function stopTrayGlide() {
    lifecycle.clock.cancel(trayGlide);
    trayGlide = 0;
  }
  function resetTrayScroll() {
    stopTrayGlide();
    tray.scrollLeft = 0;
    updateTrayEdges();
  }
  function glideTray(velocity) {
    stopTrayGlide();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let last = lifecycle.clock.now(),
      v = Math.max(-1.4, Math.min(1.4, velocity));
    function tick(now) {
      const dt = Math.min(32, now - last);
      last = now;
      const before = tray.scrollLeft;
      tray.scrollLeft += v * dt;
      v *= Math.exp(-dt / 130);
      updateTrayEdges();
      if (Math.abs(v) > .04 && Math.abs(tray.scrollLeft - before) > .1 && !walking && !won) trayGlide = lifecycle.clock.request(tick);else trayGlide = 0;
    }
    if (Math.abs(v) > .08) trayGlide = lifecycle.clock.request(tick);
  }
  tray.addEventListener('scroll', updateTrayEdges, {
    passive: true
  });
  tray.addEventListener('wheel', e => {
    if (demo || lifecycle.paused || walking || won || gesture || tray.scrollWidth <= tray.clientWidth) return;
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (!delta) return;
    e.preventDefault();
    stopTrayGlide();
    const unit = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? tray.clientWidth : 1;
    tray.scrollLeft += delta * unit;
    updateTrayEdges();
  }, {
    passive: false
  });
  function pointerDown(e) {
    if (demo || lifecycle.paused || e.button !== 0 || e.isPrimary === false || gesture || walking || e.target.closest('nav,header,#start,#walk,#rotate,#replay')) return;
    const item = e.target.closest('[data-item],[data-tray]');
    if (e.target.closest('#tray')) {
      stopTrayGlide();
      gesture = {
        id: item?.dataset.tray || null,
        trayPending: true,
        wasSelected: selected === item?.dataset.tray,
        screen: [e.clientX, e.clientY],
        scrollStart: tray.scrollLeft,
        scale: tray.getBoundingClientRect().width / tray.clientWidth,
        lastX: e.clientX,
        lastAt: lifecycle.clock.now(),
        velocity: 0,
        pointerId: e.pointerId,
        moved: false
      };
      root.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    // A rug is a draggable piece even when another item is selected. Only a
    // floor tap places that selection. A plant may still tap onto a support;
    // dragging the support itself must move the support, never place the plant.
    if (selected === 'plant' && SURFACES[item?.dataset.item]) {
      const id = item.dataset.item;
      gesture = {
        id: selected,
        tap: true,
        dragTarget: id,
        start: roomPoint(e, id),
        screen: [e.clientX, e.clientY],
        pointerId: e.pointerId
      };
    } else if (item) {
      const id = item.dataset.item || item.dataset.tray,
        wasSelected = selected === id;
      select(id);
      const original = placed.find(p => p.id === id);
      gesture = {
        id,
        wasSelected,
        original: original ? {
          ...original
        } : null,
        start: roomPoint(e, id),
        screen: [e.clientX, e.clientY],
        moved: false,
        pointerId: e.pointerId
      };
    } else if (e.target.closest('#board') && selected) {
      gesture = {
        id: selected,
        tap: true,
        tapOnly: true,
        screen: [e.clientX, e.clientY],
        pointerId: e.pointerId
      };
    } else if (e.target.closest('#board')) {
      selected = null;
      failed = null;
      ghost = null;
      render();
    }
    if (gesture) {
      root.setPointerCapture(e.pointerId);
      e.preventDefault();
      renderCoach();
    }
  }
  function pointerMove(e) {
    if (!gesture || e.pointerId !== gesture.pointerId) return;
    if (gesture.trayPending) {
      const dx = e.clientX - gesture.screen[0],
        dy = e.clientY - gesture.screen[1];
      if (!gesture.moved && Math.hypot(dx, dy) < 7) return;
      if (!gesture.moved) {
        gesture.moved = true;
        if (Math.abs(dx) > Math.abs(dy) * 1.1 || !gesture.id) {
          gesture.scrolling = true;
          tray.dataset.scrolling = 'true';
        } else {
          const id = gesture.id;
          select(id);
          gesture.trayPending = false;
          gesture.original = null;
        }
      }
      if (gesture.scrolling) {
        const now = lifecycle.clock.now(),
          dt = now - gesture.lastAt;
        if (dt > 0) gesture.velocity = (gesture.lastX - e.clientX) / (gesture.scale * dt);
        gesture.lastX = e.clientX;
        gesture.lastAt = now;
        tray.scrollLeft = gesture.scrollStart - dx / gesture.scale;
        updateTrayEdges();
        return;
      }
    }
    const distance = Math.hypot(e.clientX - gesture.screen[0], e.clientY - gesture.screen[1]);
    if (distance < 5 && !gesture.moved) return;
    if (gesture.tapOnly) {
      gesture.moved = true;
      return;
    }
    if (gesture.dragTarget) {
      const id = gesture.dragTarget;
      select(id);
      gesture = {
        ...gesture,
        id,
        original: {
          ...placed.find(p => p.id === id)
        },
        tap: false,
        dragTarget: null
      };
    }
    guideRotateId = null;
    gesture.moved = true;
    renderCoach();
    const [x, y] = roomPoint(e, gesture.id),
      p = gesture.original,
      [w, h] = size({
        id: gesture.id,
        rot: pendingRot
      });
    ghost = p ? {
      ...p,
      x: Math.round(p.x + x - gesture.start[0]),
      y: Math.round(p.y + y - gesture.start[1])
    } : {
      id: gesture.id,
      x: Math.floor(x - w / 2 + .5),
      y: Math.floor(y - h / 2 + .5),
      rot: pendingRot
    };
    ghost = surfaceCandidate(placed, ghost);
    renderBoard();
    board.classList.add('dragging');
  }
  function pointerUp(e) {
    if (!gesture || e.pointerId !== gesture.pointerId) return;
    const g = gesture;
    gesture = null;
    if (root.hasPointerCapture(e.pointerId)) root.releasePointerCapture(e.pointerId);
    board.classList.remove('dragging');
    if (g.trayPending) {
      tray.dataset.scrolling = 'false';
      if (g.scrolling) {
        if (lifecycle.clock.now() - g.lastAt < 100) glideTray(g.velocity);
        return;
      }
      if (g.id) {
        select(g.id);
        if (g.wasSelected) turn();
      }
      return;
    }
    if (g.moved && ghost && !g.tapOnly) {
      const candidate = {
        ...ghost
      };
      ghost = null;
      insert(candidate);
    } else if (!g.moved && g.tap) {
      const [x, y] = cellPoint(e);
      insert({
        id: g.id,
        x,
        y,
        rot: pendingRot
      });
    } else if (!g.moved && g.wasSelected && selected === g.id) {
      turn();
    }
    ghost = null;
    render();
  }
  function pointerCancel(e) {
    stopTrayGlide();
    tray.dataset.scrolling = 'false';
    if (e?.pointerId !== undefined && gesture && e.pointerId !== gesture.pointerId) return;
    const pointerId = gesture?.pointerId;
    gesture = null;
    ghost = null;
    if (pointerId !== undefined && root.hasPointerCapture(pointerId)) root.releasePointerCapture(pointerId);
    board.classList.remove('dragging');
    render();
  }
  root.addEventListener('pointerdown', pointerDown);
  root.addEventListener('pointermove', pointerMove);
  root.addEventListener('pointerup', pointerUp);
  root.addEventListener('pointercancel', pointerCancel);
  root.addEventListener('lostpointercapture', e => {
    if (gesture) pointerCancel(e);
  });
  // Delegated keyboard controls preserve focus when a new SVG frame replaces a piece.
  root.addEventListener('keydown', e => {
    if (demo || lifecycle.paused) return;
    const item = e.target.closest('[data-item],[data-tray]');
    if ((e.key === 'Enter' || e.key === ' ') && item) {
      e.preventDefault();
      select(item.dataset.item || item.dataset.tray);
      board.focus();
      return;
    }
    if (e.key === 'Escape') {
      pointerCancel();
      selected = null;
      cancelWalk();
      say('');
      render();
      return;
    }
    if (walking) return;
    if (e.key.toLowerCase() === 'r' && selected) {
      e.preventDefault();
      turn();
      return;
    }
    if ((e.key === "Delete" || e.key === 'Backspace') && selected) {
      e.preventDefault();
      remove();
      return;
    }
    if (selected && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const p = placed.find(p => p.id === selected) || ghost || {
        id: selected,
        x: 2,
        y: 2,
        rot: pendingRot
      };
      const d = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1]
      }[e.key];
      const next = {
        ...p,
        x: p.x + d[0],
        y: p.y + d[1]
      };
      if (placed.some(a => a.id === selected)) insert(next);else {
        ghost = surfaceCandidate(placed, next);
        renderBoard();
        renderCoach();
      }
      return;
    }
    if (e.key === 'Enter' && ghost) {
      e.preventDefault();
      if (insert(ghost)) ghost = null;
      render();
    }
  });
  board.setAttribute('tabindex', '0');
  board.setAttribute('aria-describedby', 'keyboard');
  $('hint').onclick = useHint;
  $('rotate').onclick = () => {
    if (demo || lifecycle.paused || won) return;
    turn();
  };
  $('replay').onclick = () => {
    if (!lifecycle.paused && won && levelIndex === LEVELS.length - 1) {
      playAgain();
      sound.play('place', 'bed');
    }
  };
  $('undo').onclick = () => won ? playAgain() : undo();
  $('remove').onclick = remove;
  root.addEventListener('pointerdown', e => {
    if (!lifecycle.paused) sound.unlock(e);
  }, {
    capture: true
  });
  root.addEventListener('keydown', e => {
    if (!lifecycle.paused) sound.unlock(e);
  }, {
    capture: true
  });
  // Transparent start target preserves click/keyboard entry without visible copy.
  // A dragged or cancelled standby gesture must not start a game.
  let standbyPress = null;
  $('start').onpointerdown = e => {
    standbyPress = e.isPrimary && e.button === 0 ? {
      x: e.clientX,
      y: e.clientY,
      moved: false
    } : null;
  };
  $('start').onpointermove = e => {
    if (standbyPress && Math.hypot(e.clientX - standbyPress.x, e.clientY - standbyPress.y) > 8) standbyPress.moved = true;
  };
  $('start').onpointercancel = () => {
    standbyPress = {
      moved: true
    };
  };
  $('start').onclick = e => {
    const cancelled = e.detail !== 0 && standbyPress?.moved;
    standbyPress = null;
    if (cancelled || !demo) return;
    sound.unlock(e);
    lifecycle.localStart();
  };
  $('walk').onclick = () => {
    if (demo || lifecycle.paused || walking) return;
    if (won) advanceLevel();else check();
  };
  // A hint changes only its budget and an overlay. It never commits a furniture move.
  function nextHint(scene, inventory, variation = 0) {
    const result = inspect(scene, inventory);
    if (result.reason === 'entry') return {
      text: "Clear the doorway.",
      cells: [ROOM.entry]
    };
    if (result.unreachable.length) {
      const id = result.unreachable[0],
        p = scene.find(a => a.id === id),
        issue = result.issues.find(a => a.id === id);
      const outside = issue.cells.every(c => c.reason === 'outside');
      return {
        text: outside ? `Turn ${ITEMS[id].name} inward.` : issue.cells.some(c => c.reason === 'occupied') ? "Clear the highlighted area." : `Clear a path to ${ITEMS[id].name}.`,
        piece: p,
        cells: issue.cells.filter(c => Rules.inside(c.cell)).map(c => c.cell)
      };
    }
    if (!result.missing.length) return {
      text: "Path clear! Check the room."
    };
    const priority = ['bed', 'sofa', 'desk', 'wardrobe', 'boxes', 'bookcase', 'lowcabinet', 'chair', 'suitcase', 'rug', 'plant'];
    const id = priority.find(id => result.missing.includes(id));
    function options(base) {
      const found = [];
      for (let rot = 0; rot < 4; rot++) for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) {
        const candidate = surfaceCandidate(base, {
            id,
            x,
            y,
            rot
          }),
          next = withPiece(base, candidate);
        if (placementError(next, candidate)) continue;
        const state = inspect(next, inventory);
        if (state.reason !== 'entry' && !state.unreachable.length) found.push(candidate);
      }
      return found;
    }
    const possible = options(scene);
    if (possible.length) {
      // Prefer the verified arrangement only when it is compatible with the player's current room.
      const canonical = level().solution.find(p => p.id === id);
      possible.sort((a, b) => {
        const score = p => (p.x === canonical.x && p.y === canonical.y && p.rot === canonical.rot ? 100 : 0) + (id === 'plant' && p.on ? 10 : 0);
        return score(b) - score(a);
      });
      const piece = possible[variation % Math.min(3, possible.length)];
      return {
        text: id === 'plant' && piece.on ? "Place the plant on the table." : `${ITEMS[id].name}: try this spot.`,
        piece
      };
    }
    for (const p of [...scene].reverse()) if (options(withoutPiece(scene, p.id)).length) return {
      text: `Move ${ITEMS[p.id].name} to make room.`,
      piece: p
    };
    return {
      text: `Make room for ${ITEMS[id].name}.`
    };
  }
  function useHint() {
    if (demo || lifecycle.paused || walking || won || hintsUsed >= HINT_LIMIT) return;
    hintGuide = nextHint(placed, level().inventory, hintsUsed);
    hintsUsed++;
    selected = null;
    ghost = null;
    failed = null;
    save();
    say(hintGuide.text, true);
    render();
  }
  function check() {
    stopTrayGlide();
    guideWalked = true;
    hintGuide = null;
    selected = null;
    ghost = null;
    failed = null;
    const result = inspect(placed, level().inventory);
    if (result.reason === 'entry') {
      failed = 'entry';
      say("Keep the doorway clear.");
      sound.play('error');
      render();
      return;
    }
    if (result.unreachable.length) {
      failed = result.unreachable[0];
      const issue = result.issues.find(g => g.id === failed);
      say(issue.cells.every(c => c.reason === 'outside') ? `Turn ${ITEMS[failed].name} inward.` : ITEMS[failed].hint);
      sound.play('error');
      render();
      return;
    }
    if (result.missing.length) {
      say(`Place the remaining ${result.missing.length} ${result.missing.length === 1 ? "item" : "items"}.`);
      sound.play('error');
      render();
      return;
    }
    const steps = tour(placed, level().inventory);
    if (!steps.length) return;
    walking = true;
    visits = [];
    trail = [];
    const token = ++walkToken;
    let index = 0,
      started = 0,
      footPhase = 0,
      from = entryActor();
    actor = from;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    say('');
    renderControls();
    renderTray();
    function advance(now) {
      if (token !== walkToken) return;
      started ||= now;
      const step = steps[index],
        moving = !step.visit && index > 0,
        duration = step.visit ? 100 : index === 0 ? 120 : cfg.WALK_STEP_MS,
        t = Math.min(1, (now - started) / duration);
      root.dataset.walkPhase = step.visit ? 'visit' : moving ? 'moving' : 'entrance';
      root.dataset.walkCell = String(index);
      actor = step.visit ? step.cell : reduced ? t < .5 ? from : step.cell : from.map((v, i) => v + (step.cell[i] - v) * t);
      renderBoard();
      const phase = moving ? t >= .65 ? 2 : t >= .15 ? 1 : 0 : 0;
      // Follow the paused animation clock, never a free-running timer. Skip stale
      // footfalls after a long frame rather than releasing two sounds together.
      if (phase > footPhase) {
        footPhase = phase;
        sound.play('step', `${index}:${phase === 1 ? 'left' : 'right'}`);
      }
      if (t >= 1) {
        if (step.visit) {
          visits.push(step.visit);
        } else {
          trail.push(step.cell);
        }
        from = step.cell;
        index++;
        started = now;
        footPhase = 0;
        if (index === steps.length) {
          finishWalk();
          return;
        }
      }
      frame = lifecycle.clock.request(advance);
    }
    frame = lifecycle.clock.request(advance);
  }
  function renderBoard() {
    const scene = demo ? demoView.placed : placed,
      person = demo ? demoView.actor : actor;
    let svg = ground(false);
    const active = !demo && placed.find(p => p.id === selected);
    // The rug is painted below the pawn, so its projected bounds cannot hide it.
    // Keep foreground furniture fading and the separate dragged-original dimming.
    const markup = (p, dim = false) => {
      const a = furniture(p, scene),
        screenActor = person && project(person[0] + .5, person[1] + .5),
        occludes = p.id !== 'rug' && screenActor && person[1] < p.y && screenActor[0] > a.bounds[0] && screenActor[0] < a.bounds[2] && screenActor[1] > a.bounds[1] && screenActor[1] - 35 < a.bounds[3];
      return shadow(p) + `<g data-item="${p.id}" tabindex="${demo ? -1 : 0}" role="button" aria-label="${ITEMS[p.id].name}, column ${p.x + 1}, row ${p.y + 1}${p.on ? ", on " + ITEMS[p.on].name : ''}" aria-pressed="${!demo && p.id === selected}" opacity="${dim ? .3 : demo && DEMO_MOVES.some(m => m.id === p.id) ? demoView.fade : occludes ? .38 : 1}" ${!demo && failed === p.id ? 'filter="url(#error)"' : ''}><rect data-hit-box x="${a.bounds[0]}" y="${a.bounds[1]}" width="${a.bounds[2] - a.bounds[0]}" height="${a.bounds[3] - a.bounds[1]}" fill="transparent" pointer-events="all"/>${a.markup}</g>`;
    };
    if (failed && !demo) svg += '<filter id="error"><feDropShadow dx="0" dy="0" stdDeviation="4" flood-color="#c65f43" flood-opacity=".9"/></filter>';
    for (const p of scene.filter(p => p.id === 'rug')) svg += markup(p, ghost?.id === p.id);
    if (active && !active.on && !gesture?.moved) {
      for (const [x, y] of footprint(active)) svg += tile(x, y, '#a5b6a0', 'opacity=".35" pointer-events="none"');
    }
    if (failed === 'entry' && !demo) svg += tile(...ROOM.entry, '#d98264', 'opacity=".65" pointer-events="none"');
    if (!demo) for (const c of trail.slice(-5)) svg += marker(c);
    if (ghost && !ghost.on) {
      const error = placementError(placed, ghost);
      for (const [x, y] of footprint(ghost)) if (x >= 0 && x < 6 && y >= 0 && y < 6) svg += tile(x, y, error ? '#d99274' : '#a8bd9a', 'opacity=".7" pointer-events="none"');
    }
    const layers = scene.filter(p => p.id !== 'rug' && !p.on).map(p => ({
      p,
      depth: p.y + size(p)[1] - .1
    }));
    if (person) layers.push({
      actor: person,
      depth: person[1] + .7
    });
    layers.sort((a, b) => a.depth - b.depth);
    for (const layer of layers) {
      if (layer.actor) {
        svg += pawn(...layer.actor);
        continue;
      }
      const p = layer.p;
      svg += markup(p, ghost?.id === p.id);
      for (const child of scene.filter(c => c.on === p.id)) svg += markup(child, ghost && (ghost.id === p.id || ghost.id === child.id));
    }
    if (ghost && !placementError(placed, ghost)) {
      const preview = withPiece(placed, ghost);
      svg += `<g opacity=".7" pointer-events="none">${furniture(ghost, preview).markup}${preview.filter(p => p.on === ghost.id).map(p => furniture(p, preview).markup).join('')}</g>`;
    }
    svg += frontWall();
    if (!person) svg += pawn(...entryActor());
    const accessPiece = !demo && (placed.find(p => p.id === failed) || (active && !gesture?.moved ? active : null));
    if (accessPiece && !walking) {
      for (const group of accessStatus(placed, accessPiece)) {
        if (failed && group.ok) continue;
        for (const c of group.cells) {
          if (group.ok && c.reason !== 'clear') continue;
          svg += accessMarker(c.cell, c.reason === 'clear');
        }
      }
    }
    if (demo) svg += demoMotion();
    if (!demo && hintGuide) {
      if (hintGuide.piece) {
        const p = hintGuide.piece,
          [w, h] = size(p),
          [x, y] = project(p.x, p.y);
        svg += `<rect data-hint-outline x="${x + 3}" y="${y + 3}" width="${w * 78 - 6}" height="${h * 78 - 6}" fill="none" stroke="#38745e" stroke-width="4" stroke-dasharray="8 6" pointer-events="none"/>`;
      }
      for (const cell of hintGuide.cells || []) svg += accessMarker(cell, false);
    }
    playableReplaceMarkup(board, svg);
    board.querySelector('[data-pawn-slot]')?.appendChild(profileNode);
  }
  function demoMotion() {
    const moving = demoView.moving;
    const slots = DEMO_MOVES.map(m => `<span class="demo-slot" data-demo-slot="${m.id}" style="opacity:${demoView.remaining.includes(m.id) ? 1 : .12}">${thumb(m.id)}</span>`).join('');
    if (playableMarkupOf($('demo-tray')) !== slots) playableReplaceMarkup($('demo-tray'), slots);
    if (!moving) return '';
    const p = moving.piece,
      q = moving.progress,
      a = furniture(p, DEMO_ROOM_FOR_ART()),
      [x0, y0, x1, y1] = a.bounds;
    const end = [(x0 + x1) / 2, (y0 + y1) / 2],
      start = [58 + (130 + 65 * moving.slot - 30) / (330 / 484), 40 + (parseFloat(root.style.getPropertyValue('--demo-shelf-top')) + 25 - 81) / (330 / 484)];
    const center = start.map((v, i) => v + (end[i] - v) * q),
      scale = (p.id === 'desk' ? .38 : .68) + (p.id === 'desk' ? .62 : .32) * q;
    const [w, h] = size(p),
      target = project(p.x, p.y);
    const targetMark = `<rect x="${target[0] + 3}" y="${target[1] + 3}" width="${w * 78 - 6}" height="${h * 78 - 6}" rx="4" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="6 7" opacity=".4"/>`;
    // Reuse the exact live-game furniture drawing; the hand is only a drag cue.
    return `<g data-demo-motion="${p.id}" pointer-events="none">${targetMark}<g transform="translate(${center[0]} ${center[1]}) scale(${scale}) translate(${-end[0]} ${-end[1]})">${a.markup}</g><g transform="translate(${center[0] + 17} ${center[1] + 22})"><path d="M0 0V-17Q0-23 5-23Q10-23 10-17V-5Q13-10 17-6Q22-10 25-4Q31-6 33 1V15Q32 27 20 27H10Q3 24-2 17L-10 7Q-12 3-9 0Q-6-3-2 1L0 4Z" fill="#fffef8" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/></g></g>`;
  }
  function DEMO_ROOM_FOR_ART() {
    return [...demoView.placed, ...(demoView.moving ? [demoView.moving.piece] : [])];
  }
  function renderTray() {
    const remaining = level().inventory.filter(id => !placed.some(p => p.id === id)),
      scroll = tray.scrollLeft;
    $('shelf').hidden = demo || won || !remaining.length;
    $('finished').hidden = demo || !won;
    $('finished-text').hidden = !won;
    $('finished-text').textContent = levelIndex === LEVELS.length - 1 ? cfg.ALL_COMPLETE : cfg.ROOM_COMPLETE;
    const fits = remaining.length <= 4;
    tray.dataset.layout = fits ? 'fit' : 'scroll';
    $('shelf').setAttribute('aria-label', fits ? "Drag an item into the room." : "Swipe left or right to see more furniture.");
    playableReplaceMarkup(tray, remaining.map(id => `<button class="piece ${selected === id ? 'active' : ''}" data-tray="${id}" data-size="${size({
      id,
      rot: selected === id ? pendingRot : defaultRotation(id)
    }).join(' × ')}" aria-label="Place ${ITEMS[id].name}" aria-pressed="${selected === id}" ${walking ? 'disabled' : ''}><span class="piece-art">${thumb(id, selected === id ? pendingRot : defaultRotation(id))}</span><span class="piece-size" aria-hidden="true">${size({
      id,
      rot: selected === id ? pendingRot : defaultRotation(id)
    }).join(' × ')}</span></button>`).join(''));
    tray.scrollLeft = scroll;
    updateTrayEdges();
  }
  function renderControls() {
    const finalWon = won && levelIndex === LEVELS.length - 1;
    root.dataset.final = String(finalWon);
    $('room-tools').hidden = demo || walking || won;
    const footerAction = won && !finalWon,
      actionHost = footerAction ? $('completion-action') : $('room-tools');
    if ($('walk').parentElement !== actionHost) actionHost.appendChild($('walk'));
    $('completion-action').hidden = demo || !footerAction;
    $('replay').hidden = demo || !finalWon;
    playableReplaceMarkup($('replay'), icon('rotate') + `<span>${escapeText(cfg.PLAY_AGAIN)}</span>`);
    root.dataset.demo = String(demo);
    $('demo-tray').hidden = !demo;
    $('idle-title').hidden = !demo;
    root.querySelector('header').hidden = demo;
    $('controls').hidden = demo;
    $('walk').hidden = demo || walking || finalWon;
    $('rotate').hidden = demo || walking || won;
    $('start').hidden = !demo || lifecycle.hosted;
    $('keyboard').hidden = demo;
    board.toggleAttribute('inert', demo);
    board.setAttribute('tabindex', demo ? '-1' : '0');
    board.setAttribute('aria-hidden', String(demo));
    $('count').textContent = `${levelIndex + 1}/${LEVELS.length}`;
    $('count').setAttribute('aria-label', `Level ${levelIndex + 1} of ${LEVELS.length}`);
    const next = won && levelIndex < LEVELS.length - 1;
    for (const [id, name] of [['undo', 'undo'], ['remove', 'remove'], ['walk', next ? 'next' : won ? 'check' : 'walk']]) playableReplaceMarkup($(id), icon(name));
    $('undo').classList.toggle('replay', won && !finalWon);
    $('undo').setAttribute('aria-label', won ? "Restart from the first level" : "Undo");
    if (won) playableReplaceMarkup($('undo'), icon('undo'));
    $('undo').title = won ? cfg.PLAY_AGAIN : "Undo";
    $('undo').disabled = walking || finalWon || !won && !history.length;
    $('remove').disabled = !placed.some(p => p.id === selected) || walking;
    $('walk').disabled = walking || finalWon;
    $('walk').setAttribute('aria-busy', String(walking));
    playableReplaceMarkup($('rotate'), icon('rotateFurniture'));
    $('rotate').title = cfg.ROTATE;
    $('walk').title = next ? cfg.NEXT : cfg.WALK;
    $('rotate').disabled = demo || walking || won || !selected;
    $('walk').setAttribute('aria-label', walking ? "Checking the path through the room" : next ? "Next level" : won ? "All levels complete" : "Check for a clear path");
    $('hint').disabled = demo || walking || won || hintsUsed >= HINT_LIMIT;
    $('hint').querySelector('.hint-count').textContent = `${HINT_LIMIT - hintsUsed}/${HINT_LIMIT}`;
    $('hint').title = "Three hints across all three rooms";
    $('hint').setAttribute('aria-label', `Hints left: ${HINT_LIMIT - hintsUsed} across all three rooms`);
    root.dataset.hintsRemaining = String(HINT_LIMIT - hintsUsed);
    renderCoach();
    root.dataset.state = walking ? 'walking' : won ? 'success' : failed ? 'blocked' : 'placing';
    root.dataset.placed = String(placed.length);
    root.dataset.level = String(levelIndex + 1);
  }
  function render() {
    renderBoard();
    renderTray();
    renderControls();
  }
  render();
  say('');
  lifecycle.ready();
  lifecycle.localStart();
}
function App() {
  const host = useRef(null);
  const mounted = useRef(false);
  useEffect(() => {
    let cancelled = false;
    fetch('./game.config.json', {
      cache: 'no-store'
    }).then(response => {
      if (!response.ok) throw new Error('Game configuration unavailable');
      return response.json();
    }).then(doc => {
      if (!cancelled && !mounted.current) {
        mounted.current = true;
        mountRoom(host.current, readConfig(doc));
      }
    }).catch(error => {
      if (!cancelled) {
        host.current.textContent = "Room failed to load. Reload the game.";
        console.error(error);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return <div ref={host} id="room-host" />;
}
createRoot(document.getElementById('root')).render(<App />);

// Original runtime assets and Config slots retained for static platform pruning.
const EXTRA_ASSET_REFS = {
  "paths": ["./assets/fonts/gaegu/Gaegu-Regular.ttf", "./assets/ink-grain.svg", "./assets/sfx_step.mp3", "./assets/user-placeholder.svg"],
  "image_ids": ["INK_GRAIN"]
};
void EXTRA_ASSET_REFS;
document.documentElement.lang = "en";
