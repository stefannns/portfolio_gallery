import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createRoot } from 'react-dom/client';
import * as Tone from 'tone';

// Game 14 / On the Sly. Approved R9b presentation, original game rules.
// Complete foreground exposures are flipped in place. No joint cutouts.
// Game-owned markup builder for hosts that disable HTML-string DOM setters.
// Uses explicit DOM APIs for static scenes and dynamic gameplay fragments.
function playableDecodeText(text) {
  const entities = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: '\u00a0',
    times: '×',
    ndash: '–',
    mdash: '—',
    hellip: '…',
    copy: '©',
    reg: '®',
    bull: '•',
    middot: '·',
    rarr: '→',
    larr: '←',
    uarr: '↑',
    darr: '↓',
    hearts: '♥',
    star: '☆',
    check: '✓'
  };
  return String(text).replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]+);/gi, (whole, key) => {
    if (key[0] === '#') {
      const value = key[1]?.toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10);
      return value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : '\ufffd';
    }
    return entities[key] ?? whole;
  });
}
function playableMarkupOf(element) {
  return Array.from(element.childNodes, node => node.nodeType === 1 ? node.outerHTML : node.nodeType === 8 ? '<!--' + node.data + '-->' : String(node.textContent).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')).join('');
}
function playableAppendMarkup(target, value) {
  const source = String(value ?? ''),
    doc = target.ownerDocument || document;
  const htmlNS = 'http://www.w3.org/1999/xhtml',
    svgNS = 'http://www.w3.org/2000/svg',
    mathNS = 'http://www.w3.org/1998/Math/MathML';
  const stack = [target],
    voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
  let cursor = 0;
  const text = data => {
    if (data) stack[stack.length - 1].appendChild(doc.createTextNode(playableDecodeText(data)));
  };
  while (cursor < source.length) {
    const start = source.indexOf('<', cursor);
    if (start < 0) {
      text(source.slice(cursor));
      break;
    }
    text(source.slice(cursor, start));
    if (source.startsWith('<!--', start)) {
      const end = source.indexOf('-->', start + 4);
      cursor = end < 0 ? source.length : end + 3;
      continue;
    }
    let end = start + 1,
      quote = '';
    for (; end < source.length; end++) {
      const c = source[end];
      if (quote) {
        if (c === quote) quote = '';
      } else if (c === '"' || c === "'") quote = c;else if (c === '>') break;
    }
    if (end >= source.length) {
      text(source.slice(start));
      break;
    }
    const token = source.slice(start + 1, end);
    cursor = end + 1;
    if (/^\s*[!?]/.test(token)) continue;
    const close = token.match(/^\s*\/\s*([\w:-]+)/);
    if (close) {
      const name = close[1].toLowerCase();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].localName.toLowerCase() === name) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const open = token.match(/^\s*([A-Za-z][\w:-]*)/);
    if (!open) {
      text(source.slice(start, end + 1));
      continue;
    }
    const rawName = open[1],
      name = rawName.toLowerCase(),
      parent = stack[stack.length - 1];
    let ns = parent.namespaceURI || htmlNS;
    if (parent.localName === 'foreignObject') ns = htmlNS;
    if (name === 'svg') ns = svgNS;else if (name === 'math') ns = mathNS;
    const element = ns === htmlNS ? doc.createElement(name) : doc.createElementNS(ns, rawName);
    const attrs = token.slice(open[0].length).replace(/\/\s*$/, '');
    const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
    let attr;
    while (attr = re.exec(attrs)) {
      const key = attr[1],
        val = playableDecodeText(attr[2] ?? attr[3] ?? attr[4] ?? '');
      if (key.startsWith('xlink:')) element.setAttributeNS('http://www.w3.org/1999/xlink', key, val);else element.setAttribute(key, val);
    }
    parent.appendChild(element);
    if (name === 'style' || name === 'script' || name === 'textarea') {
      const stop = source.toLowerCase().indexOf('</' + name, cursor);
      if (stop >= 0) {
        element.textContent = name === 'textarea' ? playableDecodeText(source.slice(cursor, stop)) : source.slice(cursor, stop);
        const finish = source.indexOf('>', stop);
        cursor = finish < 0 ? source.length : finish + 1;
        continue;
      }
    }
    if (!voidTags.has(name) && !/\/\s*$/.test(token)) stack.push(element);
  }
  return target;
}
function playableReplaceMarkup(target, value) {
  target.replaceChildren();
  playableAppendMarkup(target, value);
  return value;
}
function PlayableMarkupNode({
  as = 'div',
  markup,
  ...attributes
}) {
  const mount = React.useRef(null);
  React.useLayoutEffect(() => {
    if (mount.current) playableReplaceMarkup(mount.current, markup);
  }, [markup]);
  return React.createElement(as, {
    ...attributes,
    ref: mount
  });
}
const DEFAULT_ASSETS = {
  "CLASSROOM_IDLE_0": "./assets/classroom-idle-0.webp",
  "CLASSROOM_IDLE_1": "./assets/classroom-idle-1.webp",
  "CLASSROOM_IDLE_2": "./assets/classroom-idle-2.webp",
  "CLASSROOM_IDLE_3": "./assets/classroom-idle-3.webp",
  "CLASSROOM_EAT_0": "./assets/classroom-eat-0.webp",
  "CLASSROOM_EAT_1": "./assets/classroom-eat-1.webp",
  "CLASSROOM_EAT_2": "./assets/classroom-eat-2.webp",
  "CLASSROOM_EAT_3": "./assets/classroom-eat-3.webp",
  "CLASSROOM_DRINK_0": "./assets/classroom-drink-0.webp",
  "CLASSROOM_DRINK_1": "./assets/classroom-drink-1.webp",
  "CLASSROOM_DRINK_2": "./assets/classroom-drink-2.webp",
  "CLASSROOM_DRINK_3": "./assets/classroom-drink-3.webp",
  "CLASSROOM_OBSERVER_ATLAS": "./assets/classroom-observer-atlas.webp",
  "OFFICE_IDLE_0": "./assets/office-idle-0.webp",
  "OFFICE_IDLE_1": "./assets/office-idle-1.webp",
  "OFFICE_IDLE_2": "./assets/office-idle-2.webp",
  "OFFICE_IDLE_3": "./assets/office-idle-3.webp",
  "OFFICE_EAT_0": "./assets/office-eat-0.webp",
  "OFFICE_EAT_1": "./assets/office-eat-1.webp",
  "OFFICE_EAT_2": "./assets/office-eat-2.webp",
  "OFFICE_EAT_3": "./assets/office-eat-3.webp",
  "OFFICE_DRINK_0": "./assets/office-drink-0.webp",
  "OFFICE_DRINK_1": "./assets/office-drink-1.webp",
  "OFFICE_DRINK_2": "./assets/office-drink-2.webp",
  "OFFICE_DRINK_3": "./assets/office-drink-3.webp",
  "OFFICE_OBSERVER_ATLAS": "./assets/office-observer-atlas.webp",
  "GULL_IDLE_0": "./assets/gull-idle-0.webp",
  "GULL_IDLE_1": "./assets/gull-idle-1.webp",
  "GULL_IDLE_2": "./assets/gull-idle-2.webp",
  "GULL_IDLE_3": "./assets/gull-idle-3.webp",
  "GULL_EAT_0": "./assets/gull-eat-0.webp",
  "GULL_EAT_1": "./assets/gull-eat-1.webp",
  "GULL_EAT_2": "./assets/gull-eat-2.webp",
  "GULL_EAT_3": "./assets/gull-eat-3.webp",
  "GULL_DRINK_0": "./assets/gull-drink-0.webp",
  "GULL_DRINK_1": "./assets/gull-drink-1.webp",
  "GULL_DRINK_2": "./assets/gull-drink-2.webp",
  "GULL_DRINK_3": "./assets/gull-drink-3.webp",
  "GULL_OBSERVER_ATLAS": "./assets/gull-observer-atlas.webp"
};
const FRAME_SLOTS = {
  "classroom": {
    "idle": ["CLASSROOM_IDLE_0", "CLASSROOM_IDLE_1", "CLASSROOM_IDLE_2", "CLASSROOM_IDLE_3"],
    "eat": ["CLASSROOM_EAT_0", "CLASSROOM_EAT_1", "CLASSROOM_EAT_2", "CLASSROOM_EAT_3"],
    "drink": ["CLASSROOM_DRINK_0", "CLASSROOM_DRINK_1", "CLASSROOM_DRINK_2", "CLASSROOM_DRINK_3"]
  },
  "office": {
    "idle": ["OFFICE_IDLE_0", "OFFICE_IDLE_1", "OFFICE_IDLE_2", "OFFICE_IDLE_3"],
    "eat": ["OFFICE_EAT_0", "OFFICE_EAT_1", "OFFICE_EAT_2", "OFFICE_EAT_3"],
    "drink": ["OFFICE_DRINK_0", "OFFICE_DRINK_1", "OFFICE_DRINK_2", "OFFICE_DRINK_3"]
  },
  "gull": {
    "idle": ["GULL_IDLE_0", "GULL_IDLE_1", "GULL_IDLE_2", "GULL_IDLE_3"],
    "eat": ["GULL_EAT_0", "GULL_EAT_1", "GULL_EAT_2", "GULL_EAT_3"],
    "drink": ["GULL_DRINK_0", "GULL_DRINK_1", "GULL_DRINK_2", "GULL_DRINK_3"]
  }
};
const OBSERVER_SLOTS = {
  "classroom": "CLASSROOM_OBSERVER_ATLAS",
  "office": "OFFICE_OBSERVER_ATLAS",
  "gull": "GULL_OBSERVER_ATLAS"
};
const DEFAULT_TEXT = {
  "GAME_TITLE": "On the Sly",
  "BTN_RESTART": "Try Again",
  "BTN_REPLAY_ALL": "Play All Again",
  "MSG_WIN": "All three.\nUnnoticed.",
  "NEXT_OFFICE": "Off to work →",
  "NEXT_GULL": "To the seaside →",
  "PAUSED_TITLE": "Paused",
  "BTN_RESUME": "Resume",
  "HOST_RESUME": "Resume from the preview.",
  "CLASSROOM_NAME": "Snack Class",
  "CLASSROOM_ACTIONS_1": "Eat",
  "CLASSROOM_ACTIONS_2": "Drink",
  "CLASSROOM_LABELS_1": "Snack",
  "CLASSROOM_LABELS_2": "Soda",
  "CLASSROOM_SAFE": "Teacher is busy. Go!",
  "CLASSROOM_WARNING": "Turning around. Let go!",
  "CLASSROOM_LOOKING": "Eyes on you. Hands off!",
  "CLASSROOM_WIN": "Lunch accomplished.",
  "CLASSROOM_CAUGHT": "Snack busted.",
  "CLASSROOM_TIMEOUT": "The bell rang.",
  "CLASSROOM_ROLES": "Student and teacher",
  "OFFICE_NAME": "Busy Doing Nothing",
  "OFFICE_ACTIONS_1": "Scroll",
  "OFFICE_ACTIONS_2": "Play",
  "OFFICE_LABELS_1": "Feed",
  "OFFICE_LABELS_2": "Switch",
  "OFFICE_SAFE": "Boss is busy. Go!",
  "OFFICE_WARNING": "Boss is turning. Let go!",
  "OFFICE_LOOKING": "Boss is watching. Hands off!",
  "OFFICE_WIN": "Peak productivity.",
  "OFFICE_CAUGHT": "Busted at work.",
  "OFFICE_TIMEOUT": "Break is over.",
  "OFFICE_ROLES": "Employee and boss",
  "GULL_NAME": "Grand Theft Fries",
  "GULL_ACTIONS_1": "Snatch",
  "GULL_ACTIONS_2": "Sip",
  "GULL_LABELS_1": "Fries",
  "GULL_LABELS_2": "Soda",
  "GULL_SAFE": "They looked away. Go!",
  "GULL_WARNING": "They are turning. Let go!",
  "GULL_LOOKING": "You have been spotted!",
  "GULL_CAUGHT": "Caught beak-handed.",
  "GULL_TIMEOUT": "Lunch got away.",
  "GULL_ROLES": "Seagull and beachgoer"
};
const THEME_TEXT_IDS = {
  "classroom": {
    "name": "CLASSROOM_NAME",
    "actions": ["CLASSROOM_ACTIONS_1", "CLASSROOM_ACTIONS_2"],
    "labels": ["CLASSROOM_LABELS_1", "CLASSROOM_LABELS_2"],
    "safe": "CLASSROOM_SAFE",
    "warning": "CLASSROOM_WARNING",
    "looking": "CLASSROOM_LOOKING",
    "win": "CLASSROOM_WIN",
    "caught": "CLASSROOM_CAUGHT",
    "timeout": "CLASSROOM_TIMEOUT",
    "roles": "CLASSROOM_ROLES"
  },
  "office": {
    "name": "OFFICE_NAME",
    "actions": ["OFFICE_ACTIONS_1", "OFFICE_ACTIONS_2"],
    "labels": ["OFFICE_LABELS_1", "OFFICE_LABELS_2"],
    "safe": "OFFICE_SAFE",
    "warning": "OFFICE_WARNING",
    "looking": "OFFICE_LOOKING",
    "win": "OFFICE_WIN",
    "caught": "OFFICE_CAUGHT",
    "timeout": "OFFICE_TIMEOUT",
    "roles": "OFFICE_ROLES"
  },
  "gull": {
    "name": "GULL_NAME",
    "actions": ["GULL_ACTIONS_1", "GULL_ACTIONS_2"],
    "labels": ["GULL_LABELS_1", "GULL_LABELS_2"],
    "safe": "GULL_SAFE",
    "warning": "GULL_WARNING",
    "looking": "GULL_LOOKING",
    "caught": "GULL_CAUGHT",
    "timeout": "GULL_TIMEOUT",
    "roles": "GULL_ROLES"
  }
};
let printConfig = {};
const textValue = id => String(printConfig[id] ?? DEFAULT_TEXT[id]);
const assetURL = id => String(printConfig[id] ?? DEFAULT_ASSETS[id]);
const PRINT_STYLE = "@font-face{font-family:PrintSans;src:url(./assets/TikTokSans-variable.ttf) format('truetype');font-weight:100 900;font-display:swap}\n:root{--paper:#e7f15d;--ink:#151515;--white:#fff;--accent:#ff5c3c}\n*{box-sizing:border-box}html,body,#root{margin:0;width:100%;height:100%;overflow:hidden}body{background:var(--paper);color:var(--ink);font-family:PrintSans,Arial,sans-serif;-webkit-tap-highlight-color:transparent;overscroll-behavior:none}button{font:inherit;color:inherit;cursor:pointer;touch-action:none;user-select:none;-webkit-user-select:none}button:focus-visible{outline:3px solid #fff;outline-offset:3px;box-shadow:0 0 0 6px #151515}.viewport{position:fixed;inset:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);display:grid;place-items:center}.sheet{width:390px;height:598px;position:absolute;transform:scale(var(--scale,1));transform-origin:center;user-select:none;-webkit-user-select:none}\n.sr-only{position:absolute!important;width:1px!important;height:1px!important;padding:0!important;margin:-1px!important;overflow:hidden!important;clip:rect(0,0,0,0)!important;white-space:nowrap!important;border:0!important}\n.timer{position:absolute;top:30px;left:30px;font-size:28px;line-height:34px;font-weight:850;font-variant-numeric:tabular-nums;letter-spacing:-1px}.timer small{font-size:14px;font-weight:650;letter-spacing:0;margin-left:3px}.mute{position:absolute;right:30px;top:28px;width:40px;height:40px;display:grid;place-items:center;background:transparent;border:0;padding:8px;z-index:3}.mute svg{width:24px;height:24px}\n.scene{position:absolute;left:30px;top:72px;width:330px;height:400px}.scene svg{display:block;width:100%;height:100%;overflow:visible}.sheet:not([data-state=playing]) .scene{top:34px}.sheet:not([data-state=playing]) .mute{top:500px}.instructions{position:absolute;left:30px;right:30px;top:453px;margin:0;font-size:18px;line-height:25px;text-align:center;font-weight:550}\n.action-area{position:absolute;left:30px;right:30px;top:488px;display:grid;grid-template-columns:1fr 1fr;gap:12px}.hold{height:60px;position:relative;overflow:hidden;border:2px solid var(--ink);background:var(--white);font-size:18px;line-height:20px;font-weight:850;display:flex;align-items:center;justify-content:center;transition:background 70ms}.action-name{display:flex;align-items:center;gap:7px}.action-name svg{width:20px;height:20px;display:block}.hold[aria-pressed=true]{background:var(--ink);color:var(--white)}.progress{position:absolute;bottom:0;left:0;right:0;height:5px;background:color-mix(in srgb,var(--ink) 12%,transparent)}.progress i{display:block;height:100%;background:var(--ink)}.hold[aria-pressed=true] .progress i{background:var(--white)}\n.primary{position:absolute;left:30px;right:88px;bottom:50px;height:60px;border:2px solid var(--ink);background:var(--ink);color:var(--white);font-size:18px;font-weight:850}.primary:active{transform:translateY(2px)}.primary:disabled{opacity:.45;cursor:wait}.result{position:absolute;left:30px;right:30px;top:448px;text-align:center}.result h2{font-size:24px;line-height:28px;font-weight:900;letter-spacing:-.6px;margin:0;text-transform:uppercase}.paused{position:absolute;inset:0;background:var(--paper);z-index:20;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:30px;text-align:center}.paused h2{font-size:24px}.paused p{font-size:18px}.paused button{width:100%;height:60px;border:0;background:var(--ink);color:#fff;font-size:18px;font-weight:800;margin-top:24px}\n.motion-action{transform-box:fill-box;transform-origin:center;animation:action .23s ease-in-out infinite alternate}.eye-look{transition:transform .15s ease-out}.observer-face{transform-origin:center;transform-box:fill-box}.turning{animation:turn .6s ease-out both}.watch-rays{stroke-dasharray:7 7;animation:ray .6s linear infinite}.warning-mark{transform-origin:center;transform-box:fill-box;animation:notice .3s ease-in-out infinite alternate}.scene-won .player{animation:happy .5s ease-in-out infinite alternate;transform-origin:center;transform-box:fill-box}.scene-lost .player-head{transform-origin:center;transform-box:fill-box;transform:rotate(-5deg)}@keyframes action{to{transform:translateY(-4px) rotate(-3deg)}}@keyframes turn{from{transform:rotateY(40deg)}to{transform:rotateY(0deg)}}@keyframes ray{to{stroke-dashoffset:-14}}@keyframes notice{to{transform:scale(1.12)}}@keyframes happy{to{transform:translateY(-4px) rotate(2deg)}}@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}\n/* R3 composition: separate paper planes, intact silhouettes and deliberate stepped motion. */\n.level-mark{position:absolute;top:39px;left:143px;height:16px;display:flex;align-items:center;gap:5px;font-size:13px;font-weight:750;line-height:16px}.level-mark i{width:11px;height:11px;border:1.5px solid var(--ink);background:transparent}.level-mark i.current{background:var(--ink);transform:rotate(-9deg)}.level-mark i.done{background:var(--level-color)}.level-mark span{margin-left:4px}\n.scene{left:20px;top:74px;width:350px;height:400px}.scene svg{width:100%;height:100%;display:block}.sheet:not([data-state=playing]) .scene{top:46px;transform:scale(.94);transform-origin:50% 0}.sheet:not([data-state=playing]) .level-mark{left:30px;top:25px}.intro{position:absolute;left:30px;right:30px;top:429px;text-align:center}.intro h1{font-size:25px;line-height:28px;font-weight:900;letter-spacing:-.8px;margin:0;text-transform:uppercase}.intro p{font-size:16px;line-height:21px;margin:4px 0 0}.collage{position:relative;width:100%;height:100%;isolation:isolate}.paper{position:absolute;z-index:0;pointer-events:none}.board{width:155px;height:102px;right:5px;top:12px;transform:rotate(6deg);background:var(--ink);border:7px solid white;box-shadow:4px 4px 0 var(--ink);clip-path:polygon(0 1%,100% 0,98% 100%,2% 98%)}.board svg{fill:none;stroke:white;stroke-width:3;stroke-linecap:round;width:115px;height:80px;margin:1px 5px}.ruled{left:5px;top:255px;width:178px;height:120px;transform:rotate(-8deg);background:repeating-linear-gradient(0deg,transparent 0px 20px,#15151520 20px 21px),#fff;clip-path:polygon(3% 0,97% 2%,100% 93%,94% 96%,89% 93%,83% 98%,76% 95%,68% 98%,59% 95%,50% 99%,41% 95%,30% 99%,21% 95%,12% 98%,0 94%)}.floor-strip{position:absolute;left:4px;top:386px;width:334px;height:5px;background:var(--ink);transform:rotate(-2deg);clip-path:polygon(0 25%,100% 0,98% 100%,2% 75%);z-index:1}.office-window{width:150px;height:116px;right:8px;top:12px;background:white;transform:rotate(6deg);border:3px solid var(--ink);box-shadow:5px 5px 0 var(--ink);display:flex;gap:8px;align-items:end;padding:12px}.office-window i{display:block;flex:1;background:var(--ink);height:30%}.office-window i:nth-child(2){height:55%}.office-window i:nth-child(3){height:82%}.clock{width:65px;height:65px;right:9px;top:81px;transform:rotate(-10deg);background:var(--paper);border-radius:50%}.clock svg{stroke:var(--ink);stroke-width:4;fill:none}.sea{width:180px;height:90px;right:1px;top:52px;transform:rotate(6deg);background:var(--ink);clip-path:polygon(0 7%,98% 0,100% 100%,1% 93%)}.sea svg{stroke:white;stroke-width:3;fill:none}.sun{width:68px;height:68px;border-radius:50%;right:28px;top:8px;background:#fff;box-shadow:4px 4px 0 var(--ink)}.sand{left:3px;top:269px;width:238px;height:113px;background:#fff;transform:rotate(-6deg);clip-path:polygon(0 20%,8% 12%,18% 18%,29% 6%,42% 13%,55% 3%,68% 8%,83% 0,100% 7%,96% 100%,0 94%)}\n.cutout{position:absolute;aspect-ratio:1;pointer-events:none;filter:drop-shadow(3px 4px 0 #151515);transform-origin:50% 95%}.sprite{width:100%;height:100%;background-image:var(--atlas);background-size:300% 200%;background-repeat:no-repeat}.observer{width:270px;left:-40px;top:0;z-index:2;transform:rotate(-3deg)}.player{width:286px;left:66px;top:108px;z-index:4;transform:rotate(2deg)}.gaze-cut{position:absolute;left:91px;top:69px;width:200px;height:150px;background:#fff;opacity:.57;clip-path:polygon(0 0,100% 55%,80% 100%);z-index:1;transform:rotate(8deg)}.notice{position:absolute;left:139px;top:27px;width:39px;height:45px;background:white;color:var(--ink);border:2px solid var(--ink);font-size:36px;line-height:41px;font-weight:900;text-align:center;transform:rotate(9deg);z-index:6;box-shadow:3px 3px 0 var(--ink)}.notice.warning{animation:paper-notice .3s steps(2,end) infinite alternate}.notice.danger{color:white;background:var(--ink);border-color:white;transform:rotate(-7deg) scale(1.12)}.observer.turning{animation:paper-turn .6s steps(3,end) both}.performing{animation:paper-act .32s steps(2,end) infinite alternate}.scene-won .player{animation:paper-win .5s steps(3,end) infinite alternate}.scene-lost .player{transform:rotate(-4deg) translate(2px,2px)}.celebrate{position:absolute;left:254px;top:96px;font-size:66px;line-height:1;color:var(--ink);z-index:5;animation:paper-notice .4s steps(2,end) infinite alternate}\n@keyframes paper-act{0%{transform:rotate(1deg) translate(0,0)}100%{transform:rotate(3deg) translate(-2px,-3px)}}@keyframes paper-turn{0%{transform:rotate(-5deg) translateX(-3px)}100%{transform:rotate(0) translateX(2px)}}@keyframes paper-notice{to{transform:rotate(-5deg) translateY(-3px)}}@keyframes paper-win{to{transform:rotate(-2deg) translateY(-6px)}}\n@media(prefers-reduced-motion:reduce){.cutout,.notice,.celebrate{animation:none!important;transition:none!important}}\n.scene .sprite{overflow:hidden!important;display:block;width:100%;height:100%;background:none}.observer{left:-20px}\n\n/* R4: flat ink planes, no sticker edging or faux paper shadows. */\n:root{--ink:#232b2d;--white:#f1f0e9}.cutout{filter:none}.observer{transform:none;left:-24px}.player{transform:none;top:108px}.board{border:0;box-shadow:none;clip-path:none;transform:rotate(-4deg);height:100px;right:5px;top:12px}.board svg{margin:10px 17px}.ruled{background:transparent;transform:none;clip-path:none;border-top:2px solid var(--ink);border-bottom:2px solid var(--ink);height:26px;top:325px;left:7px;width:89px}.floor-strip{height:2px;top:387px;transform:none;clip-path:none}.office-window{box-shadow:none;background:transparent;border:0;transform:rotate(-3deg)}.office-window i{background:var(--ink)}.clock{background:var(--paper);right:5px;top:92px}.sun{box-shadow:none;background:var(--white)}.sea{transform:rotate(-3deg)}.sand{background:transparent;clip-path:none;border-top:2px solid var(--ink);border-bottom:2px solid var(--ink);height:15px;top:347px;width:100px;transform:none}.notice{box-shadow:none;border:0;background:var(--white)}.notice.danger{border:0}.gaze-cut{background:var(--white);opacity:.5}.scene-lost .player{transform:rotate(-2deg)}\n\n.sheet[data-theme=gull] .player{top:128px}\n/* R5: closer framing and joint-based held animation, without moving the desk. */\n.level-mark,.sheet:not([data-state=playing]) .level-mark{left:30px;top:37px}.timer{left:auto;right:30px;top:29px;text-align:right}.primary{right:30px}.player-close{left:-20px;top:146px;width:392px;aspect-ratio:512/328;height:auto}.sheet:not([data-state=playing]) .player-close{top:146px}.cutout,.performing,.observer.turning,.scene-won .player,.scene-lost .player{animation:none!important;transform:none!important;filter:none}.ruled{display:none}.joint{transform-box:view-box;animation-timing-function:steps(1,end);animation-iteration-count:infinite}.joint-head{animation-name:held-nod;animation-duration:1.04s}.joint-gesture{animation-name:held-gesture;animation-duration:.88s}.joint-peck{animation-name:held-peck;animation-duration:1.02s}.notice.warning{animation:held-alert .6s steps(1,end) infinite}.scene .sprite{overflow:hidden!important}\n@keyframes held-nod{0%,24%,76%,100%{transform:translate(0,0) rotate(0)}32%,55%{transform:translate(0,1px) rotate(.55deg)}63%{transform:translate(0,0) rotate(-.3deg)}}\n@keyframes held-gesture{0%,24%,88%,100%{transform:translate(0,0) rotate(0)}32%,53%{transform:translate(0,-2.5px) rotate(-1.2deg)}64%,76%{transform:translate(1px,-1px) rotate(.5deg)}}\n@keyframes held-peck{0%,20%,88%,100%{transform:translate(0,0) rotate(0)}30%,51%{transform:translate(1px,2px) rotate(1.1deg)}63%,76%{transform:translate(-1px,-1.5px) rotate(-.6deg)}}\n@keyframes held-alert{0%,70%,100%{transform:rotate(9deg)}80%{transform:rotate(3deg)}}\n@media(prefers-reduced-motion:reduce){.joint,.notice{animation:none!important;transform:none!important}}\n.sheet[data-theme=office] .observer{left:-54px}\n/* R7: visible water motion, automatic chapter cards and a three-color finale. */\n.sea svg{overflow:hidden}.wave-line{transform-box:view-box;animation:wave-travel 2.4s steps(12,end) infinite}.wave-front{animation-duration:3.2s;animation-direction:reverse;animation-delay:-.8s}@keyframes wave-travel{from{transform:translateX(0)}to{transform:translateX(-60px)}}\n.sheet[data-layout=chapter] .scene{top:135px;transform:scale(.82);transform-origin:50% 0}.chapter-result h1{position:absolute;top:63px;left:25px;right:25px;margin:0;text-align:center;text-transform:uppercase;font-size:32px;line-height:30px;letter-spacing:-.9px;font-weight:900}.chapter-result h1 span{display:block}.next-caption{position:absolute;left:30px;right:30px;top:489px;margin:0;text-align:center;font-size:14px;font-weight:750;letter-spacing:.2px}.chapter-wait{position:absolute;top:525px;width:90px;height:3px;left:150px;background:#232b2d24;overflow:hidden}.chapter-wait i{display:block;height:100%;background:var(--ink);transform-origin:left;animation:chapter-wait 2s linear both}@keyframes chapter-wait{from{transform:scaleX(0)}to{transform:scaleX(1)}}.sheet[data-paused=true] .chapter-wait i,.sheet[data-paused=true] .wave-line{animation-play-state:paused}\n.final-title{position:absolute;top:25px;left:30px;right:30px;margin:0;font-size:34px;line-height:31px;letter-spacing:-1px;font-weight:900;text-transform:uppercase;text-align:center}.final-art{position:absolute;left:30px;right:30px;top:108px;height:360px}.final-gallery{display:grid;gap:9px}.final-row{height:114px;position:relative;isolation:isolate;background:var(--chapter);overflow:hidden}.final-row:nth-child(1){transform:rotate(-1deg)}.final-row:nth-child(2){transform:rotate(.8deg)}.final-row:nth-child(3){transform:rotate(-.6deg)}.final-number{position:absolute;left:10px;top:9px;font-size:12px;letter-spacing:1px;font-weight:850;z-index:8}.final-scene{position:absolute;inset:0;width:330px;height:114px}.final-scene .sprite{overflow:hidden!important;display:block;width:100%;height:100%}.sheet[data-layout=final] .final-scene .observer{width:112px;left:24px;top:2px}.sheet[data-layout=final] .final-scene .player-close{width:196px;height:auto;aspect-ratio:512/328;left:118px;top:-4px}.sheet[data-layout=final] .final-row[data-chapter=gull] .player{width:128px;height:128px;left:176px;top:-10px}.final-scene .board,.final-scene .office-window,.final-scene .clock,.final-scene .ruled,.final-scene .sand,.final-scene .floor-strip,.final-scene .notice,.final-scene .gaze-cut{display:none}.final-scene .sea{left:151px;right:auto;top:14px;width:174px;height:66px;transform:rotate(-3deg)}.final-scene .sun{width:34px;height:34px;right:12px;top:4px}.sheet[data-layout=final] .primary{bottom:50px}.sheet[data-layout=final] .paused{background:#f1f0e9}\n@media(prefers-reduced-motion:reduce){.wave-line,.chapter-wait i{animation:none!important}.chapter-wait i{transform:scaleX(1)}}\n\n/* R8: registered, complete foreground exposures. Only the visible image changes. */\n.full-frame-player,.sheet:not([data-state=playing]) .full-frame-player.player-close{width:286px;height:286px;aspect-ratio:1;left:80px;top:122px;overflow:hidden;}\n.sheet[data-theme=office] .full-frame-player{width:312px;height:312px;left:47px;top:98px;}\n.sheet[data-theme=gull] .full-frame-player{width:286px;height:286px;left:66px;top:128px;}\n.motion-frame{position:absolute;inset:0;display:block;width:100%;height:100%;visibility:hidden;pointer-events:none;transform:none!important;filter:none!important;animation:none!important;transition:none!important;}\n[data-frame=\"0\"]>.motion-frame[data-frame-index=\"0\"],[data-frame=\"1\"]>.motion-frame[data-frame-index=\"1\"],[data-frame=\"2\"]>.motion-frame[data-frame-index=\"2\"],[data-frame=\"3\"]>.motion-frame[data-frame-index=\"3\"]{visibility:visible;}\n.sheet[data-layout=final] .final-scene .full-frame-player.player-close{width:139px;height:139px;left:164px;top:-14px;}\n.sheet[data-layout=final] .final-row[data-chapter=gull] .full-frame-player{width:128px;height:128px;left:176px;top:-10px;}\n.sheet[data-paused=true] .notice{animation-play-state:paused;}\n\n/* R9: the feed has one classroom vignette and one shared title. */\n.sheet[data-layout=standby] .scene{top:42px;transform:none;}\n.sheet[data-layout=standby] .intro{top:439px;}\n.sheet[data-layout=standby] .intro h1{font-size:34px;line-height:38px;letter-spacing:-1.1px;}\n.sheet[data-preview=true] .chapter-wait{display:none;}\n";
const printStyle = document.createElement("style");
printStyle.textContent = PRINT_STYLE;
document.head.append(printStyle);

/* Additive V2 presentation adapter. The original gameplay bundle and assets are immutable.
   Loaded before the bundle. Only reviewed native entry controls are invoked, once. */
(() => {
  'use strict';

  const id = '14',
    params = new URLSearchParams(location.search);
  const hosted = parent !== window && params.get('phost') === '1' && /^[a-f0-9]{32}$/.test(params.get('psession') || '');
  const session = params.get('psession'),
    channel = 'playable-host',
    native = {
      timeout: window.setTimeout.bind(window),
      clear: window.clearTimeout.bind(window),
      raf: window.requestAnimationFrame.bind(window),
      caf: window.cancelAnimationFrame.bind(window),
      now: performance.now.bind(performance),
      date: Date.now.bind(Date)
    };
  let startGame = null;
  let started = false,
    hostActive = !hosted,
    paused = false,
    pauseAt = 0,
    pausedMS = 0,
    ready = false,
    overlay,
    cfg = {},
    startCount = 0,
    replayPending = false;
  const contexts = new Map(),
    media = new Set(),
    streams = new Set(),
    timers = new Map(),
    frames = new Map();
  let serial = 1000000;
  const clock = () => native.now() - pausedMS - (paused ? native.now() - pauseAt : 0);
  Object.defineProperty(performance, 'now', {
    configurable: true,
    value: clock
  });
  // 01 uses a wall-clock deadline; 23 accumulates elapsed wall time. These two
  // have no photo-storage/export timestamps. Other packages retain real dates.

  function schedule(t) {
    t.native = native.timeout(() => {
      if (!timers.has(t.id)) return;
      if (paused) {
        t.left = 0;
        return;
      }
      if (!t.repeat) timers.delete(t.id);else {
        t.left = t.delay;
        schedule(t);
      }
      if (typeof t.fn === 'function') t.fn(...t.args);
    }, t.left);
    t.due = native.now() + t.left;
  }
  function timer(fn, delay, repeat, args) {
    const t = {
      id: ++serial,
      fn,
      args,
      delay: Math.max(repeat ? 1 : 0, Number(delay) || 0),
      repeat
    };
    t.left = t.delay;
    timers.set(t.id, t);
    if (!paused) schedule(t);
    return t.id;
  }
  window.setTimeout = (fn, delay, ...args) => timer(fn, delay, false, args);
  window.setInterval = (fn, delay, ...args) => timer(fn, delay, true, args);
  window.clearTimeout = window.clearInterval = id => {
    const t = timers.get(id);
    if (t) {
      native.clear(t.native);
      timers.delete(id);
    } else native.clear(id);
  };
  function scheduleFrame(f) {
    f.native = native.raf(() => {
      if (paused) return;
      frames.delete(f.id);
      f.fn(clock());
    });
  }
  window.requestAnimationFrame = fn => {
    const f = {
      id: ++serial,
      fn
    };
    frames.set(f.id, f);
    if (!paused) scheduleFrame(f);
    return f.id;
  };
  window.cancelAnimationFrame = id => {
    const f = frames.get(id);
    if (f) {
      native.caf(f.native);
      frames.delete(id);
    } else native.caf(id);
  };
  const AudioCtor = window.AudioContext || window.webkitAudioContext;
  if (AudioCtor) {
    const resume = AudioCtor.prototype.resume;
    AudioCtor.prototype.resume = function () {
      if (!started || paused) return Promise.resolve();
      return resume.call(this);
    };
    const Wrapped = new Proxy(AudioCtor, {
      construct(target, args) {
        const c = new target(...args);
        contexts.set(c, false);
        if (!started || paused) c.suspend().catch(() => {});
        return c;
      }
    });
    if (window.AudioContext) window.AudioContext = Wrapped;
    if (window.webkitAudioContext) window.webkitAudioContext = Wrapped;
  }
  const mediaPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    media.add(this);
    if (!started || paused) return Promise.resolve();
    return mediaPlay.call(this);
  };
  function pause(next) {
    if (next === paused) return;
    if (next) {
      pauseAt = native.now();
      paused = true;
      for (const t of timers.values()) {
        native.clear(t.native);
        t.left = Math.max(0, t.due - native.now());
      }
      for (const f of frames.values()) native.caf(f.native);
      for (const [c] of contexts) {
        contexts.set(c, c.state === 'running');
        if (c.state === 'running') c.suspend().catch(() => {});
      }
      for (const m of media) {
        m.dataset.v2Resume = String(!m.paused);
        m.pause();
      }
      for (const s of streams) s.getTracks().forEach(t => {
        t.__v2Enabled = t.enabled;
        t.enabled = false;
      });
    } else {
      pausedMS += native.now() - pauseAt;
      paused = false;
      for (const t of timers.values()) schedule(t);
      for (const f of frames.values()) scheduleFrame(f);
      for (const [c, resume] of contexts) if (resume) c.resume().catch(() => {});
      for (const m of media) if (m.dataset.v2Resume === 'true') m.play().catch(() => {});
      for (const s of streams) s.getTracks().forEach(t => t.enabled = t.__v2Enabled !== false);
    }
    showIdle(next);
    document.documentElement.dataset.v2Activity = next ? 'paused' : 'active';
  }
  function post(type) {
    if (hosted) parent.postMessage({
      channel,
      version: 1,
      type,
      session,
      ...(type === 'ready' ? {
        capabilities: ['activity-v1']
      } : {})
    }, location.origin);
  }
  function showIdle(show) {
    window.dispatchEvent(new CustomEvent('print-activity', {
      detail: {
        paused: show && started
      }
    }));
  }
  function start() {
    if (!ready) return;
    if (started) {
      post('started');
      return;
    }
    started = true;
    startCount++;
    document.documentElement.dataset.v2Started = 'true';
    showIdle(false);
    startGame?.();
    post('started');
    if (!hostActive) pause(true);
  }
  window.addEventListener('message', event => {
    const d = event.data;
    if (!hosted || event.source !== parent || event.origin !== location.origin || d?.channel !== channel || d.version !== 1 || d.session !== session) return;
    if (d.type === 'init' && ready) post('ready');
    if (d.type === 'start') {
      hostActive = true;
      start();
    }
    if (d.type === 'activity') {
      hostActive = !!d.active;
      if (started) pause(!hostActive || document.hidden);
    }
  });
  document.addEventListener('visibilitychange', () => pause(document.hidden || started && !hostActive));
  window.addEventListener('pointerdown', () => {
    if (started && !paused) for (const [c] of contexts) if (c.state === 'suspended') c.resume().catch(() => {});
  }, {
    passive: true
  });
  window.addEventListener('pagehide', () => {
    for (const s of streams) s.getTracks().forEach(t => t.stop());
    for (const [c] of contexts) c.suspend().catch(() => {});
  });
  window.PlayableV2Idle = {
    start,
    hosted,
    visual: {
      timeout: native.timeout,
      clear: native.clear,
      raf: native.raf,
      caf: native.caf,
      now: native.now
    },
    registerStart(fn) {
      startGame = fn;
      return () => {
        if (startGame === fn) startGame = null;
      };
    },
    resume: () => {
      if (!hosted) {
        hostActive = true;
        pause(false);
      }
    },
    get state() {
      return {
        id,
        ready,
        started,
        paused,
        startCount
      };
    }
  };
  document.addEventListener('DOMContentLoaded', () => {
    const check = () => {
      if (!startGame || !document.querySelector('#root .sheet') || !window.PrintMotion?.ready) {
        native.timeout(check, 80);
        return;
      }
      ready = true;
      document.documentElement.dataset.v2Ready = 'true';
      post('ready');
      window.dispatchEvent(new CustomEvent('print-ready'));
      if (!hosted && !params.has('result') && params.get('standby') !== '1') start();
    };
    check();
  });
})();

/* R8: full-frame animation; restrained print silhouettes; costume, props and gestures carry character identity. */
window.PrintThemes = {
  classroom: {
    name: 'Snack Class',
    paper: '#efdc7b',
    accent: '#f44c35',
    actions: ['Eat', 'Drink'],
    labels: ['Snack', 'Soda'],
    safe: 'Teacher is busy. Go!',
    warning: 'Turning around. Let go!',
    looking: 'Eyes on you. Hands off!',
    win: 'Lunch accomplished.',
    caught: 'Snack busted.',
    timeout: 'The bell rang.',
    roles: 'Student and teacher'
  },
  office: {
    name: 'Busy Doing Nothing',
    paper: '#78b6d2',
    accent: '#f34f38',
    actions: ['Scroll', 'Play'],
    labels: ['Feed', 'Switch'],
    safe: 'Boss is busy. Go!',
    warning: 'Boss is turning. Let go!',
    looking: 'Boss is watching. Hands off!',
    win: 'Peak productivity.',
    caught: 'Busted at work.',
    timeout: 'Break is over.',
    roles: 'Employee and boss'
  },
  gull: {
    name: 'Grand Theft Fries',
    paper: '#ef7b64',
    accent: '#151515',
    actions: ['Snatch', 'Sip'],
    labels: ['Fries', 'Soda'],
    safe: 'They looked away. Go!',
    warning: 'They are turning. Let go!',
    looking: 'You have been spotted!',
    win: 'Seaside heist complete.',
    caught: 'Caught beak-handed.',
    timeout: 'Lunch got away.',
    roles: 'Seagull and beachgoer'
  }
};
(function () {
  const scenery = {
    classroom: `<div class="paper board"><svg viewBox="0 0 160 100" data-board-text="2+2=5"><title>2+2=5</title><path d="M8 37Q10 25 23 28Q39 31 25 44L8 64H35M51 34V60M40 47H62M70 37Q72 25 85 28Q101 31 87 44L70 64H97M104 41H123M104 54H123M154 28H133L131 44Q150 38 154 49Q160 67 132 65"/></svg></div><div class="paper ruled"></div>`,
    office: `<div class="paper office-window"><i></i><i></i><i></i></div><div class="paper clock"><svg viewBox="0 0 80 80"><circle cx="40" cy="40" r="32"/><path d="M40 17V40L56 48M38 8H42M38 72H42M8 38V42M72 38V42"/></svg></div><div class="paper ruled"></div>`,
    gull: `<div class="paper sea"><svg viewBox="0 0 180 80"><path class="wave-line wave-back" d="M-60 30Q-45 15-30 30T0 30T30 30T60 30T90 30T120 30T150 30T180 30T210 30T240 30"/><path class="wave-line wave-front" d="M-60 57Q-45 42-30 57T0 57T30 57T60 57T90 57T120 57T150 57T180 57T210 57T240 57"/></svg></div><div class="paper sun"></div><div class="paper sand"></div>`
  };
  const rect = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}"/>`;
  const png = (theme, col, y = 0, extra = '') => `<image href="${assetURL(OBSERVER_SLOTS[theme])}" x="${-col * 512}" y="${-y}" width="1536" height="1024" ${extra}/>`;
  const sprite = (theme, who, row, col) => {
    const crop = theme === 'gull' ? [465, 559] : [512, 512],
      id = 'clip-' + theme + '-' + who;
    return `<div class="cutout ${who}" data-entity="${who}" data-pose="${col}"><svg class="sprite" viewBox="0 0 512 ${crop[1]}" aria-hidden="true"><defs><clipPath id="${id}">${rect(0, 0, 512, crop[1])}</clipPath></defs><g clip-path="url(#${id})">${png(theme, col, crop[0])}</g></svg></div>`;
  };
  // Every frame is one complete AI-drawn foreground, including desk or feet.
  // No joints, local masks, filters, deformation or separate tabletop layer.
  function player(theme, pose, frame) {
    const mode = ['idle', 'eat', 'drink'][pose];
    return `<div class="cutout player full-frame-player ${theme === 'gull' ? '' : 'player-close'} ${pose ? 'performing' : ''}" data-entity="player" data-pose="${pose}" data-theme="${theme}" data-mode="${mode}" data-frame="0" ${Number.isInteger(frame) ? `data-preview-frame="${frame}"` : ''}>${[0, 1, 2, 3].map(i => `<img class="motion-frame" src="${assetURL(FRAME_SLOTS[theme][mode][i])}" width="384" height="384" data-frame-index="${i}" draggable="false" alt="" aria-hidden="true"/>`).join('')}</div>`;
  }
  window.PrintArt = function (theme, p) {
    const warn = p.watch === 'warning',
      look = p.watch === 'looking',
      active = p.state === 'playing';
    const pose = p.state === 'won' ? theme === 'office' ? 2 : 1 : p.drinking ? 2 : p.eating ? 1 : 0,
      observer = p.state === 'won' ? 0 : look ? 2 : warn ? 1 : 0;
    return `<div class="collage">${scenery[theme]}${theme === 'gull' ? '<div class="floor-strip"></div>' : ''}${look ? '<div class="gaze-cut"></div>' : ''}${sprite(theme, 'observer', 1, observer)}${player(theme, pose, p.frame)}${(look || warn) && active ? `<div class="notice ${look ? 'danger' : 'warning'}" aria-hidden="true">!</div>` : ''}</div>`;
  };
  window.PrintFinale = function () {
    return `<div class="final-gallery">${['classroom', 'office', 'gull'].map((theme, i) => `<div class="final-row" data-chapter="${theme}" style="--chapter:${window.PrintThemes[theme].paper}" role="img" aria-label="${window.PrintThemes[theme].roles}: level ${i + 1} complete"><span class="final-number" aria-hidden="true">0${i + 1}</span><div class="final-scene">${window.PrintArt(theme, {
      state: 'won',
      watch: 'idle',
      eating: false,
      drinking: false
    })}</div></div>`).join('')}</div>`;
  };
  window.PrintIcon = function (name) {
    const paths = {
      check: 'M4 12L9 17L20 6',
      arrow: 'M4 12H20M14 6L20 12L14 18',
      sound: 'M3 9H7L12 5V19L7 15H3ZM16 8Q21 12 16 16',
      mute: 'M3 9H7L12 5V19L7 15H3ZM17 9L22 15M22 9L17 15',
      burger: 'M3 10Q4 3 12 3Q20 3 21 10ZM3 14H21M4 18H20',
      cup: 'M5 8H19L17 21H7ZM12 8V2H18',
      mug: 'M3 7H16V17Q16 21 10 21Q3 21 3 17ZM17 9H20Q24 9 22 14Q21 16 17 15M6 2V4M12 2V4',
      phone: 'M6 2H18V22H6ZM10 18H14M9 6H15M9 10H15',
      fries: 'M4 9L6 21H18L20 9ZM7 10V2M11 10V1M15 10V3M19 10V5'
    };
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name] || paths.arrow}"/></svg>`;
  };
})();
function applyPrintConfig(config) {
  printConfig = config;
  for (const [theme, fields] of Object.entries(THEME_TEXT_IDS)) {
    for (const [field, ids] of Object.entries(fields)) window.PrintThemes[theme][field] = Array.isArray(ids) ? ids.map(textValue) : textValue(ids);
  }
}

/* Complete-frame stop motion. Runtime supplies a pause-aware performance clock. */
(() => {
  'use strict';

  const themes = ['classroom', 'office', 'gull'],
    modes = ['idle', 'eat', 'drink'];
  const images = [],
    clocks = new Map(),
    reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const durations = {
    idle: [2000, 240, 120, 420],
    eat: [180, 180, 240, 220],
    drink: [200, 220, 260, 200]
  };
  let nodes = [],
    ready = false,
    error = null,
    raf = 0;
  const visual = window.PlayableV2Idle.visual;
  const clock = () => document.querySelector('.sheet')?.dataset.layout === 'standby' ? visual.now() : performance.now();
  const keyFor = n => n.closest('.sheet')?.dataset.layout + ':' + n.dataset.theme + ':' + n.dataset.mode;
  function sync() {
    const now = clock(),
      previous = new Set(nodes.map(keyFor));
    nodes = [...document.querySelectorAll('.full-frame-player')];
    const current = new Set();
    nodes.forEach(n => {
      const key = keyFor(n);
      current.add(key);
      if (!previous.has(key) || !clocks.has(key)) clocks.set(key, now);
    });
    for (const key of clocks.keys()) if (!current.has(key)) clocks.delete(key);
    draw(now);
  }
  function draw(now) {
    for (const n of nodes) {
      if (!n.isConnected) continue;
      const key = keyFor(n),
        ds = durations[n.dataset.mode];
      let frame = 0;
      if (reduced.matches) frame = n.dataset.mode === 'idle' ? 0 : 2;else {
        let t = (now - (clocks.get(key) || now)) % ds.reduce((a, b) => a + b, 0);
        while (frame < 3 && t >= ds[frame]) {
          t -= ds[frame++];
        }
      }
      // The review page can freeze exposures; the game never sets this attribute.
      if (n.dataset.previewFrame !== undefined) frame = Number(n.dataset.previewFrame);
      if (n.dataset.frame !== String(frame)) n.dataset.frame = String(frame);
    }
  }
  function tick() {
    draw(clock());
    raf = visual.raf(tick);
  }
  function load() {
    return Promise.all(Object.keys(DEFAULT_ASSETS).map(id => {
      const img = new Image();
      images.push(img);
      img.src = assetURL(id);
      return img.decode();
    })).then(() => document.fonts.load('900 34px PrintSans')).then(() => {
      ready = true;
      sync();
    }).catch(e => {
      error = e.message;
      throw e;
    });
  }
  window.PrintMotion = {
    sync,
    load,
    durations,
    get ready() {
      return ready;
    },
    get error() {
      return error;
    }
  };
  document.addEventListener('DOMContentLoaded', () => {
    sync();
    raf = visual.raf(tick);
  });
  window.addEventListener('pagehide', () => visual.caf(raf));
  window.addEventListener('pageshow', e => {
    if (e.persisted) raf = visual.raf(tick);
  });
})();

/* R9: one host entry, classroom standby, direct chapter play and shared result previews. */
function PrintGameView(engine) {
  const R = engine.React,
    h = R.createElement,
    params = new URLSearchParams(location.search);
  const [preview, setPreview] = R.useState(() => {
    const kind = params.get('result');
    return ['won', 'caught', 'timeout'].includes(kind) ? {
      state: kind === 'won' ? 'won' : 'lost',
      reason: kind
    } : null;
  });
  const p = preview ? {
    ...engine,
    state: preview.state,
    reason: preview.reason,
    watch: preview.state === 'lost' ? 'looking' : 'idle',
    eating: false,
    drinking: false
  } : engine;
  const levels = ['classroom', 'office', 'gull'];
  const [level, setLevel] = R.useState(() => Math.max(0, levels.indexOf(params.get('theme'))));
  const [scale, setScale] = R.useState(1),
    [ready, setReady] = R.useState(!!window.PlayableV2Idle?.state.ready),
    [paused, setPaused] = R.useState(false);
  const idle = p.state === 'idle' || paused && window.PlayableV2Idle.hosted && !preview;
  const active = !idle && p.state === 'playing',
    won = !idle && p.state === 'won',
    chapterWon = won && level < 2,
    finalWon = won && level === 2;
  const gameChapterWon = p.state === 'won' && level < 2;
  const standby = idle && (window.PlayableV2Idle.hosted || params.get('standby') === '1');
  const theme = standby ? 'classroom' : levels[level],
    t = window.PrintThemes[theme];
  const [demoStep, setDemoStep] = R.useState(0);
  // One short opening: the first look still lands at 1.12 s.
  // Then repeat steps 6–9: two seconds of eating, a quick turn, hands down.
  // These timings belong only to the feed demonstration.
  const demo = [{
    watch: 'idle',
    eating: false,
    ms: 100
  }, {
    watch: 'idle',
    eating: true,
    ms: 720
  }, {
    watch: 'warning',
    eating: true,
    frame: 3,
    ms: 180
  }, {
    watch: 'warning',
    eating: false,
    ms: 120
  }, {
    watch: 'looking',
    eating: false,
    ms: 1300
  }, {
    watch: 'idle',
    eating: false,
    ms: 400
  }, {
    watch: 'idle',
    eating: true,
    ms: 2000
  }, {
    watch: 'warning',
    eating: true,
    frame: 3,
    ms: 120
  }, {
    watch: 'looking',
    eating: false,
    ms: 1300
  }, {
    watch: 'idle',
    eating: false,
    ms: 400
  }][demoStep];
  const vp = R.useRef(null),
    release = R.useRef(null),
    restart = R.useRef(p.start);
  restart.current = p.start;
  release.current = () => {
    p.up('eat')({});
    p.up('drink')({});
  };
  R.useLayoutEffect(() => {
    const resize = () => {
      if (vp.current) {
        const box = vp.current.getBoundingClientRect();
        setScale(Math.min(box.width / 390, box.height / 598));
      }
    };
    const observer = new ResizeObserver(resize);
    observer.observe(vp.current);
    resize();
    return () => observer.disconnect();
  }, []);
  R.useLayoutEffect(() => {
    document.documentElement.style.setProperty('--paper', finalWon ? '#f1f0e9' : t.paper);
    document.documentElement.style.setProperty('--accent', t.accent);
    document.title = (standby ? textValue("GAME_TITLE") : finalWon ? 'All three. Unnoticed.' : t.name) + ' · Game 14';
  }, [theme, finalWon, standby]);
  R.useLayoutEffect(() => window.PlayableV2Idle.registerStart(() => {
    release.current();
    if (window.PlayableV2Idle.hosted) setLevel(0);
    restart.current();
  }), []);
  R.useEffect(() => {
    if (!standby || !ready) return;
    // Standby has its own visual clock. Returning to feed freezes the real game,
    // while this little scene keeps playing without touching scores or timers.
    const clock = window.PlayableV2Idle.visual;
    let timer;
    const advance = () => {
      if (document.hidden) {
        timer = clock.timeout(advance, 1000);
        return;
      }
      setDemoStep(step => step === 9 ? 6 : step + 1);
    };
    timer = clock.timeout(advance, demo.ms);
    return () => clock.clear(timer);
  }, [standby, ready, demoStep]);
  R.useEffect(() => {
    if (!gameChapterWon || preview) return;
    // The current runtime wraps setTimeout, preserving remaining time on pause.
    const timer = window.setTimeout(() => {
      release.current();
      setLevel(level + 1);
      restart.current();
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [gameChapterWon, level]);
  R.useEffect(() => {
    const onReady = () => setReady(true),
      onPause = e => {
        setPaused(e.detail.paused);
        if (e.detail.paused) release.current();
      },
      blur = () => release.current();
    const vis = () => {
      if (document.hidden) release.current();
    };
    window.addEventListener('print-ready', onReady);
    window.addEventListener('print-activity', onPause);
    window.addEventListener('blur', blur);
    document.addEventListener('visibilitychange', vis);
    return () => {
      window.removeEventListener('print-ready', onReady);
      window.removeEventListener('print-activity', onPause);
      window.removeEventListener('blur', blur);
      document.removeEventListener('visibilitychange', vis);
    };
  }, []);
  const icon = n => h(PlayableMarkupNode, {
    className: 'icon',
    as: 'span',
    markup: window.PrintIcon(n)
  });
  const start = () => {
    if (preview) setPreview(null);
    release.current();
    if (finalWon) setLevel(0);
    if (window.PlayableV2Idle.state.started) p.start();else window.PlayableV2Idle.start();
  };
  const artwork = R.useMemo(() => ({
    __html: finalWon ? window.PrintFinale() : window.PrintArt(theme, standby ? {
      state: 'idle',
      watch: demo.watch,
      eating: demo.eating,
      drinking: false,
      frame: demo.frame
    } : p)
  }), [theme, p.state, p.watch, p.eating, p.drinking, finalWon, standby, demoStep]);
  R.useLayoutEffect(() => {
    window.PrintMotion?.sync();
  }, [artwork]);
  const action = (kind, index, value, max, pressed) => h('button', {
    key: kind,
    type: 'button',
    className: 'hold',
    'data-action': kind,
    'aria-label': 'Hold to ' + t.actions[index].toLowerCase(),
    'aria-pressed': pressed,
    onPointerDown: p.down(kind),
    onPointerUp: p.up(kind),
    onPointerCancel: p.up(kind),
    onLostPointerCapture: p.up(kind),
    onBlur: p.up(kind),
    onKeyDown: e => {
      if (['Enter', ' '].includes(e.key)) {
        e.preventDefault();
        if (!e.repeat) p.down(kind)({
          preventDefault() {},
          currentTarget: {}
        });
      }
    },
    onKeyUp: e => {
      if (['Enter', ' '].includes(e.key)) {
        e.preventDefault();
        p.up(kind)(e);
      }
    }
  }, h('span', {
    className: 'action-name'
  }, value >= max ? icon('check') : null, t.actions[index]), h('span', {
    className: 'sr-only',
    'data-progress': kind
  }, Math.floor(value / max * 100) + '%'), h('span', {
    className: 'progress',
    role: 'progressbar',
    'aria-label': t.labels[index],
    'aria-valuenow': Math.floor(value / max * 100),
    'aria-valuemin': 0,
    'aria-valuemax': 100
  }, h('i', {
    style: {
      width: value / max * 100 + '%'
    }
  })));
  const watch = standby ? demo.watch : p.watch;
  const status = watch === 'looking' ? t.looking : watch === 'warning' ? t.warning : t.safe;
  return h('div', {
    className: 'viewport',
    ref: vp
  }, h('main', {
    className: 'sheet',
    'data-state': idle ? 'idle' : p.state,
    'data-watch': watch,
    'data-theme': theme,
    'data-level': level + 1,
    'data-layout': standby ? 'standby' : finalWon ? 'final' : chapterWon ? 'chapter' : 'game',
    'data-demo-step': standby ? demoStep : undefined,
    'data-preview': !!preview,
    'data-paused': paused,
    style: {
      '--scale': scale
    },
    'aria-label': standby ? textValue("GAME_TITLE") : finalWon ? 'All three levels complete' : t.name
  }, !finalWon && !idle ? h('div', {
    className: 'level-mark',
    'aria-label': 'Level ' + (level + 1) + ' of 3'
  }, levels.map((name, i) => h('i', {
    key: name,
    className: i === level ? 'current' : i < level ? 'done' : '',
    'aria-hidden': 'true',
    style: {
      '--level-color': window.PrintThemes[name].paper
    }
  })), h('span', null, level + 1 + '/3')) : null, active ? h('span', {
    className: 'timer',
    'aria-label': p.time + ' seconds left'
  }, p.time, h('small', null, 's')) : null, finalWon ? h(R.Fragment, null, h('h1', {
    className: 'final-title',
    role: 'status'
  }, textValue('MSG_WIN').split('\n').map((line, i) => h(R.Fragment, {
    key: i
  }, i ? h('br') : null, line))), h(PlayableMarkupNode, {
    className: 'final-art',
    as: 'div',
    markup: artwork.__html
  })) : h(PlayableMarkupNode, {
    className: 'scene scene-' + p.state,
    role: 'img',
    'aria-label': t.roles + '. ' + status,
    as: 'div',
    markup: artwork.__html
  }), standby ? h('div', {
    className: 'intro'
  }, h('h1', null, textValue("GAME_TITLE"))) : null, active ? h(R.Fragment, null, h('span', {
    className: 'sr-only',
    role: 'status',
    'aria-live': 'polite'
  }, status), h('div', {
    className: 'action-area'
  }, action('eat', 0, p.food, p.cfg.FOOD_MAX, p.eating), action('drink', 1, p.drink, p.cfg.DRINK_MAX, p.drinking))) : null, chapterWon ? h('section', {
    className: 'chapter-result',
    role: 'status'
  }, h('h1', null, t.win.split(' ').map((word, i) => h('span', {
    key: i
  }, word))), h('p', {
    className: 'next-caption'
  }, level === 0 ? textValue("NEXT_OFFICE") : textValue("NEXT_GULL")), h('span', {
    className: 'chapter-wait',
    'aria-hidden': 'true'
  }, h('i'))) : null, !active && !idle && !won ? h('div', {
    className: 'result',
    role: 'status'
  }, h('h2', null, p.reason === 'timeout' ? t.timeout : t.caught)) : null, !active && !chapterWon && !idle ? h('button', {
    className: 'primary',
    type: 'button',
    disabled: !ready,
    onClick: start
  }, finalWon ? textValue("BTN_REPLAY_ALL") : textValue("BTN_RESTART")) : null, paused && !idle ? h('div', {
    className: 'paused',
    role: 'dialog',
    'aria-label': 'Game paused'
  }, h('h2', null, textValue("PAUSED_TITLE")), parent === window ? h('button', {
    onClick: () => window.PlayableV2Idle.resume()
  }, textValue("BTN_RESUME")) : h('p', null, textValue("HOST_RESUME"))) : null));
}
;

// --- 配置扁平化 ---
function flattenConfig(raw) {
  const c = {
    ...DEFAULT_TEXT,
    ...DEFAULT_ASSETS
  };
  (raw.tweaks || []).forEach(t => {
    c[t.id] = t.value ?? t.default;
  });
  (raw.texts || []).forEach(t => {
    c[t.id] = t.value ?? t.default;
  });
  (raw.images || []).forEach(im => {
    c[im.id] = im.value ?? im.path;
  });
  (raw.mentions || []).forEach(m => {
    c[m.id] = m.path != null && m.path !== '' ? m.path : m.value;
  });
  (raw.motions || []).forEach(m => {
    if (!m || !m.id) return;
    if (m.base_path != null && m.base_path !== '') {
      c[m.id] = m.base_path;
      c[m.id + '_BASE'] = m.base_path;
    }
    if (m.frame_count != null) c[m.id + '_COUNT'] = m.frame_count;
  });
  return c;
}

// --- 主组件 ---
const App = () => {
  const [cfg, setCfg] = useState(null);
  const [muted, setMuted] = useState(false);
  useEffect(() => {
    Tone.Destination.mute = muted;
  }, [muted]);
  useEffect(() => () => {
    Object.values(audioRef.current).forEach(x => x?.dispose?.());
  }, []);

  // 状态机
  const [gameState, setGameState] = useState('idle'); // 'idle', 'playing', 'won', 'lost'
  const [loseReason, setLoseReason] = useState(null); // 'caught', 'timeout'

  // 游戏数值
  const [food, setFood] = useState(0);
  const [drink, setDrink] = useState(0);
  const [timeLeft, setTimeLeft] = useState(45);
  const [teacherState, setTeacherState] = useState('idle'); // 'idle', 'warning', 'looking'

  // 交互状态
  const [isEating, setIsEating] = useState(false);
  const [isDrinking, setIsDrinking] = useState(false);

  // Refs 避免闭包陷阱
  const audioRef = useRef({
    ready: false,
    synths: {}
  });
  const gameRefs = useRef({
    state: 'idle',
    food: 0,
    drink: 0,
    isEating: false,
    isDrinking: false,
    teacherState: 'idle',
    lastTime: 0,
    timerOffset: 0
  });

  // 加载配置
  useEffect(() => {
    let alive = true;
    (async () => {
      let raw = {
        tweaks: [],
        texts: [],
        images: []
      };
      try {
        const r = await fetch('./game.config.json', {
          cache: 'no-store'
        });
        if (r.ok) raw = await r.json();
      } catch (_) {}
      if (alive) {
        const config = flattenConfig(raw);
        applyPrintConfig(config);
        await window.PrintMotion.load();
        if (alive) setCfg(config);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // 音频初始化与播放
  const ensureAudio = async () => {
    if (audioRef.current.ready) return;
    await Tone.start();
    const bgm = new Tone.PolySynth(Tone.Synth).toDestination();
    bgm.volume.value = -12;
    const sfx = new Tone.MembraneSynth().toDestination();
    sfx.volume.value = -8;
    const warning = new Tone.Synth().toDestination();
    warning.volume.value = -10;
    audioRef.current = {
      ready: true,
      bgm,
      sfx,
      warning,
      lastTime: {}
    };
  };
  const playSfx = type => {
    if (!audioRef.current.ready) return;
    const now = Tone.now();
    const {
      bgm,
      sfx,
      warning
    } = audioRef.current;
    if (type === 'warn') {
      warning.triggerAttackRelease("E5", "16n", now);
      warning.triggerAttackRelease("E5", "16n", now + 0.15);
    } else if (type === 'caught') {
      sfx.triggerAttackRelease("C2", "4n", now);
    } else if (type === 'win') {
      bgm.triggerAttackRelease(["C4", "E4", "G4", "C5"], "2n", now);
    }
  };

  // Game over handler (moved before use sites to fix no-use-before-define)
  const handleGameOver = useCallback((result, reason = null) => {
    if (gameRefs.current.state !== 'playing') return;
    Object.assign(gameRefs.current, {
      state: result,
      isEating: false,
      isDrinking: false
    });
    setGameState(result);
    setLoseReason(reason);
    setIsEating(false);
    setIsDrinking(false);
    playSfx(result === 'won' ? 'win' : 'caught');

    // 震动反馈
    try {
      if (typeof window.tt !== 'undefined' && window.tt.vibrate) {
        window.tt.vibrate({
          style: result === 'won' ? 'notification_success' : 'notification_error'
        });
      }
    } catch (e) {}
  }, []);

  // 同步 ref
  useEffect(() => {
    gameRefs.current.state = gameState;
    gameRefs.current.food = food;
    gameRefs.current.drink = drink;
    gameRefs.current.isEating = isEating;
    gameRefs.current.isDrinking = isDrinking;
    gameRefs.current.teacherState = teacherState;
  }, [gameState, food, drink, isEating, isDrinking, teacherState]);

  // 游戏主循环 (消耗逻辑与判定)
  useEffect(() => {
    if (gameState !== 'playing') return;
    let rafId;
    let lastTime = performance.now();
    const loop = time => {
      const dt = Math.min(50, time - lastTime);
      lastTime = time;
      const refs = gameRefs.current;
      if (refs.state === 'playing') {
        // 抓包判定
        if (refs.teacherState === 'looking' && (refs.isEating || refs.isDrinking)) {
          handleGameOver('lost', 'caught');
          return;
        }

        // 进度增加 (基于毫秒)
        let changed = false;
        if (refs.isEating && refs.food < cfg.FOOD_MAX) {
          refs.food += dt / cfg.EAT_SPEED_MS;
          if (refs.food >= cfg.FOOD_MAX) refs.food = cfg.FOOD_MAX;
          changed = true;
        }
        if (refs.isDrinking && refs.drink < cfg.DRINK_MAX) {
          refs.drink += dt / cfg.DRINK_SPEED_MS;
          if (refs.drink >= cfg.DRINK_MAX) refs.drink = cfg.DRINK_MAX;
          changed = true;
        }
        if (changed) {
          setFood(Math.min(refs.food, cfg.FOOD_MAX));
          setDrink(Math.min(refs.drink, cfg.DRINK_MAX));
          if (refs.food >= cfg.FOOD_MAX && refs.drink >= cfg.DRINK_MAX) {
            handleGameOver('won');
          }
        }
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [gameState, cfg, handleGameOver]);

  // 倒计时器
  useEffect(() => {
    if (gameState !== 'playing') return;
    const timer = setInterval(() => {
      setTimeLeft(t => {
        if (t <= 1) {
          handleGameOver('lost', 'timeout');
          return 0;
        }
        return t - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [gameState, handleGameOver]);

  // 老师行为 AI
  useEffect(() => {
    if (gameState !== 'playing') return;
    let timeoutId;
    let alive = true;
    const scheduleNext = () => {
      if (!alive || gameRefs.current.state !== 'playing') return;
      const waitTime = cfg.TEACHER_MIN_WAIT + Math.random() * (cfg.TEACHER_MAX_WAIT - cfg.TEACHER_MIN_WAIT);
      timeoutId = setTimeout(() => {
        if (!alive) return;
        gameRefs.current.teacherState = 'warning';
        setTeacherState('warning');
        playSfx('warn');
        timeoutId = setTimeout(() => {
          if (!alive) return;
          gameRefs.current.teacherState = 'looking';
          setTeacherState('looking');
          const lookTime = cfg.TEACHER_MIN_LOOK + Math.random() * (cfg.TEACHER_MAX_LOOK - cfg.TEACHER_MIN_LOOK);
          timeoutId = setTimeout(() => {
            if (!alive) return;
            gameRefs.current.teacherState = 'idle';
            setTeacherState('idle');
            scheduleNext();
          }, lookTime);
        }, cfg.WARNING_MS);
      }, waitTime);
    };
    scheduleNext();
    return () => {
      alive = false;
      clearTimeout(timeoutId);
    };
  }, [gameState, cfg]);
  const startGame = async () => {
    ensureAudio().catch(() => {});
    Object.assign(gameRefs.current, {
      state: 'playing',
      food: 0,
      drink: 0,
      isEating: false,
      isDrinking: false,
      teacherState: 'idle'
    });
    setIsEating(false);
    setIsDrinking(false);
    setFood(0);
    setDrink(0);
    setTimeLeft(cfg.TIME_LIMIT);
    gameRefs.current.teacherState = 'idle';
    setTeacherState('idle');
    setLoseReason(null);
    setGameState('playing');
  };

  // Pointer 事件管理
  const onPointerDown = type => e => {
    if (gameRefs.current.state !== 'playing') return;
    e.preventDefault();
    if (gameRefs.current.teacherState === 'looking') {
      handleGameOver('lost', 'caught');
      return;
    }
    e.currentTarget.setPointerCapture?.(e.pointerId);
    if (type === 'eat') {
      gameRefs.current.isEating = true;
      setIsEating(true);
    }
    if (type === 'drink') {
      gameRefs.current.isDrinking = true;
      setIsDrinking(true);
    }
  };
  const onPointerUp = type => e => {
    if (type === 'eat') {
      gameRefs.current.isEating = false;
      setIsEating(false);
    }
    if (type === 'drink') {
      gameRefs.current.isDrinking = false;
      setIsDrinking(false);
    }
  };
  return cfg ? <PrintGameView React={React} cfg={cfg} state={gameState} reason={loseReason} food={food} drink={drink} time={timeLeft} watch={teacherState} eating={isEating} drinking={isDrinking} muted={muted} setMuted={setMuted} start={startGame} down={onPointerDown} up={onPointerUp} /> : null;
};
createRoot(document.getElementById('root')).render(<App />);
document.documentElement.lang = "en";
