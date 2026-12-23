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
font-family:FoodHand;src:url('assets/fonts/AmaticSC-Bold.ttf') format('truetype');font-style:normal;font-weight:700;font-display:swap}

*{
box-sizing:border-box}
html,body{
width:100%;height:100%;margin:0;overflow:hidden;background:#f3be32;color:#6d3028;font:700 26px/1.2 FoodHand,'Kaiti SC',cursive;font-synthesis:none;-webkit-user-select:none;user-select:none}
body:after{
content:"";position:fixed;inset:0;pointer-events:none;opacity:.035;background-image:url("data:image/svg+xml,%3Csvg viewBox='0 0 180 180' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.8' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Cpath filter='url(%23n)' opacity='.7' d='M0 0h180v180H0z'/%3E%3C/svg%3E")}
#stage{
width:390px;height:680px;position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) scale(var(--scale,1));transform-origin:center}
canvas{
display:block;width:390px;height:680px;touch-action:none;outline:none}
button{
font:inherit;color:inherit;border:0;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
button:focus-visible{
outline:2px solid #6d3028;outline-offset:5px}
.icon{
width:50px;height:50px;background:transparent;display:grid;place-items:center;border-radius:50%}
.icon svg{
width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.primary{
background:#c9362c;color:#fff5d6;border-radius:50% 47% 49% 46% / 44% 46% 43% 48%;padding:12px 32px;min-width:126px;min-height:52px;font-size:28px;line-height:1;box-shadow:none;transition:transform .12s,background .12s}
.primary:hover{
background:#b62922}
.primary:active{
transform:scale(.96)}
.primary:disabled{
opacity:.35;cursor:wait}
#result{
position:absolute;left:30px;right:30px;top:505px;text-align:center;opacity:0;will-change:opacity,transform}
#result-title{
font-size:34px;font-weight:700;line-height:38px;margin:0 0 12px}
#result-note{
font-size:24px;line-height:28px;color:#915343;margin:0 0 24px}
.actions{
display:flex;align-items:center;justify-content:center;gap:14px}
#overlay{
position:absolute;inset:0;background:#f3be32e8;display:grid;place-items:center}
.pause-menu{
display:flex;flex-direction:column;align-items:center;gap:24px}
.sr-only{
position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
[hidden]{
display:none!important}
body[data-phase="celebrate"] #result-title,body[data-phase="celebrate"] .actions{
display:none}
body[data-phase="celebrate"] #result{
top:505px}
body[data-phase="celebrate"] #result-note{
font-style:normal;font-size:26px;line-height:30px}

.icon{
width:var(--control-size,50px);height:var(--control-size,50px)}
.primary{
min-height:var(--button-height,52px)}


/* Selected concept B button styling; backdrop is drawn below. */
body:after{
display:none}
#result-title{
color:#713529}
.primary{
background:#e33b24;color:#fff4d6}
.primary:hover{
background:#c72d20}
button:focus-visible{
outline-color:#fff4d6}

body:not([data-assets-ready="true"]) #scene{
visibility:hidden}

#result-title,#result-note{
color:#fff3d1}

/* Full-bleed paint behind the unchanged, uniformly fitted game composition. */
html,body{
background-color:#00a66b;background-image:linear-gradient(#f3be32 0 var(--initial-table-y,71.3235vh),transparent var(--initial-table-y,71.3235vh) 100%),url(assets/blue-green-checks-r22.webp);background-position:0 0,center var(--initial-table-y,71.3235vh);background-size:100% 100%,min(100vw,390px) auto;background-repeat:no-repeat,repeat}

#hotdog-backdrop{
position:fixed;inset:0;width:100%;height:100%;z-index:0;pointer-events:none}

#stage{
z-index:1;background:none}

body:not([data-assets-ready="true"]) #stage{
background:transparent}


/* R16: lift the whole composition, preserving shared input and collision coordinates. */
#stage{
top:calc(50% - var(--scene-lift,0px))}


/* Standby reuses the existing successful-order screen without game buttons. */
body[data-idle-success] #result-title,body[data-idle-success] .actions{
display:none}

body[data-idle-success] #result-note{
font-style:normal;font-size:26px;line-height:30px}


#round-progress{
position:absolute;left:0;right:0;top:42px;text-align:center;font:700 26px/1 FoodHand,cursive;pointer-events:none;font-variant-numeric:tabular-nums}

`;
const sceneMarkup = `<main id="stage"><canvas id="scene" tabindex="0" role="img" aria-label="Move the tray to catch the ingredients in order."></canvas><span id="order" class="sr-only"></span><div id="round-progress" aria-live="polite"></div><div id="result" hidden><p id="result-title"></p><p id="result-note" hidden></p><div class="actions"><button id="replay" class="primary" hidden>Play Again</button><button id="retry" class="primary" hidden>Try Again</button></div></div><div id="overlay" hidden><div class="pause-menu"><button id="resume" class="primary">Continue</button><button id="sound" class="icon" aria-label="Mute" aria-pressed="false"></button></div></div></main>`;
const labelKeys = {
  "Move the tray to catch the ingredients in order.": "LABEL_1",
  "Play Again": "LABEL_2",
  "Try Again": "LABEL_3",
  "Continue": "LABEL_4",
  "Mute": "LABEL_5",
  "Little Hot Dog": "GAME_TITLE"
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
  for (const [key, value] of Object.entries({
    "data-preview-revision": "three-rounds-r26"
  })) document.body.setAttribute(key, value);
  document.title = textSettings.GAME_TITLE || "Little Hot Dog";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);

  // scene
  (function install_scene() {
    document.documentElement.style.setProperty('--initial-table-y', innerHeight / 2 + 145 * Math.min(innerWidth / 390, innerHeight / 680) + 'px');
  })();

  // config-reader.js
  (function install_config_reader_js() {
    const gameRules = {
      "id": "19",
      "title": "Little Hot Dog",
      "recipes": [["bun", "sausage", "pickle", "onion", "mustard"], ["bun", "cheese", "sausage", "pickle", "onion", "tomato", "lettuce", "mustard"], ["bun", "cheese", "sausage", "lettuce", "onion", "tomato", "sausage", "pickle", "onion", "cheese", "tomato", "mustard"]],
      "speeds": [280, 450, 680],
      "next_order_seconds": 2,
      "lives_per_order": 3,
      "miss_penalty": 0,
      "tray_visible_fraction": 0.32,
      "opening_instruction": "Drag to catch the first ingredient.",
      "scene_lift_design_px": 28,
      "queue_center_y_design_px": 109,
      "source_rounds": [1, 3, 5],
      "orders": 3
    };
    gameRules.speeds = gameRules.speeds.map((s, i) => config.tweaks.find(t => t.id === 'ROUND_SPEED_' + i)?.value || s);
    // One editable configuration source. No embedded gameplay-value fallback.
    window.PlayableConfigPromise = (async () => {
      const url = "./game.config.json";
      function validate(config) {
        if (!config || typeof config !== 'object' || Array.isArray(config)) throw Error('Configuration must be an object');
        const positive = (x, n) => {
          if (!Number.isFinite(x) || x <= 0) throw Error('Invalid ' + n);
        };
        const integer = (x, n) => {
          positive(x, n);
          if (!Number.isInteger(x)) throw Error('Invalid ' + n);
        };
        if (JSON.stringify(config.source_rounds) !== '[1,3,5]' || config.orders !== 3) throw Error('This version retains source rounds 1, 3, 5 and three orders');
        const allowed = ["bun", "sausage", "pickle", "onion", "cheese", "mustard", "tomato", "lettuce"];
        if (!Array.isArray(config.recipes) || config.recipes.length !== 3) throw Error('Three recipes are required');
        config.recipes.forEach((r, i) => {
          if (!Array.isArray(r) || r.length !== [5, 8, 12][i] || r.some(k => !allowed.includes(k))) throw Error('Keep recipe slot counts and use existing ingredient IDs');
        });
        if (!Array.isArray(config.speeds) || config.speeds.length !== 3) throw Error('Three speeds are required');
        config.speeds.forEach(v => positive(v, 'speed'));
        positive(config.next_order_seconds, 'next_order_seconds');
        integer(config.lives_per_order, 'lives_per_order');
        return config;
      }
      for (;;) {
        try {
          const response = await fetch(url, {
            cache: 'no-store'
          });
          if (!response.ok) throw Error('Configuration HTTP ' + response.status);
          const value = validate(gameRules);
          document.documentElement.dataset.configurationState = 'ready';
          return value;
        } catch (error) {
          document.documentElement.dataset.configurationState = 'error';
          await new Promise(resolve => {
            const box = document.createElement('div');
            box.setAttribute('role', 'alert');
            box.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:grid;place-content:center;gap:16px;padding:28px;background:#fff;color:#222;font:16px/1.5 system-ui;text-align:center';
            const text = document.createElement('p');
            text.textContent = "The game settings could not load.";
            const button = document.createElement('button');
            button.textContent = "Retry";
            button.style.cssText = 'min-height:48px;padding:10px 20px;font:inherit';
            button.onclick = () => {
              box.remove();
              resolve();
            };
            box.append(text, button);
            (document.body || document.documentElement).append(box);
          });
        }
      }
    })();
  })();

  // art.js
  (function install_art_js() {
    /* Approved hand-painted food sprites with code-native brush guides. */
    window.FoodArt = (() => {
      const images = {},
        rects = {},
        paths = new Map(),
        bluePatterns = new WeakMap();
      let loaded = false,
        blueTile = null;
      // R14 keeps the approved B atlas and swaps only three imagegen color variants.
      const colorRects = {
        bun: [0, 0, 944, 418],
        sausage: [539, 112, 489, 148],
        tomato: [102, 342, 345, 277],
        mustard: [400, 37, 455, 1180],
        cheese: [0, 0, 1000, 608]
      };
      const trayVisibleFraction = .32,
        assemblyScale = 390 * trayVisibleFraction / (.64 * 194 * 1.12);
      const ready = Promise.all(['soft-painted-sprites-r11', 'color-separated-sprites-r14', 'coral-mustard-bottle-r14', 'yellow-background-r20', 'blue-green-checks-r22', 'apricot-bun-r22', 'red-panel-tray-r21', 'orange-cheddar-r21'].map(name => new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => {
          images[name] = im;
          resolve();
        };
        im.onerror = reject;
        im.src = 'assets/' + name + '.webp';
      })).concat(fetch('assets/crops-r11.json').then(r => r.json()).then(r => Object.assign(rects, r)))).then(() => {
        loaded = true;
      });
      function shape(c, d, fill, stroke, width = 1) {
        let p = paths.get(d);
        if (!p) {
          p = new Path2D(d);
          paths.set(d, p);
        }
        c.fillStyle = fill;
        c.fill(p);
        if (stroke) {
          c.strokeStyle = stroke;
          c.lineWidth = width;
          c.stroke(p);
        }
      }
      function line(c, d, color, width) {
        let p = paths.get(d);
        if (!p) {
          p = new Path2D(d);
          paths.set(d, p);
        }
        c.strokeStyle = color;
        c.lineWidth = width;
        c.lineCap = 'round';
        c.lineJoin = 'round';
        c.stroke(p);
      }
      function brush(c, points, color, width, closed = false, phase = 0) {
        // A single continuous ink ribbon: modest pressure variation, no frame jitter.
        const side = sign => points.map((p, i) => {
          const before = points[closed ? (i + points.length - 1) % points.length : Math.max(0, i - 1)],
            after = points[closed ? (i + 1) % points.length : Math.min(points.length - 1, i + 1)],
            dx = after[0] - before[0],
            dy = after[1] - before[1],
            length = Math.hypot(dx, dy) || 1,
            t = i / (closed ? points.length : points.length - 1),
            pressure = 1 + .17 * Math.sin(t * Math.PI * 2 + phase) + .09 * Math.sin(t * Math.PI * 6 + .7);
          return [p[0] - sign * dy / length * width * pressure / 2, p[1] + sign * dx / length * width * pressure / 2];
        });
        const a = side(1),
          b = side(-1);
        c.beginPath();
        c.moveTo(...a[0]);
        for (const p of a.slice(1)) c.lineTo(...p);
        if (closed) {
          c.closePath();
          c.moveTo(...b.at(-1));
          for (const p of b.slice(0, -1).reverse()) c.lineTo(...p);
          c.closePath();
        } else {
          c.quadraticCurveTo(...points.at(-1), ...b.at(-1));
          for (const p of b.slice(0, -1).reverse()) c.lineTo(...p);
          c.quadraticCurveTo(...points[0], ...a[0]);
          c.closePath();
        }
        c.fillStyle = color;
        c.fill('evenodd');
      }
      function queuePanel(c, x, y, w) {
        const l = x - w / 2,
          r = x + w / 2,
          t = y - 50,
          b = y + 50;
        c.beginPath();
        c.moveTo(l + 16, t + .4);
        c.lineTo(r - 15, t - .7);
        c.quadraticCurveTo(r + .2, t + .8, r + .1, t + 15);
        c.lineTo(r - .6, b - 13);
        c.quadraticCurveTo(r - .4, b, r - 15, b + .3);
        c.lineTo(l + 15, b - .6);
        c.quadraticCurveTo(l - .8, b - 1, l, b - 15);
        c.lineTo(l + .4, t + 14);
        c.quadraticCurveTo(l, t + 1, l + 16, t + .4);
        c.closePath();
        c.fillStyle = '#fffdf6';
        c.fill();
      }
      // Fixed, low-contrast paper marks: native canvas material, never frame noise.
      const plateGrain = (() => {
        let seed = 2917;
        const random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296,
          marks = [];
        for (let i = 0; i < 300; i++) {
          const x = (random() - .5) * 84,
            y = (random() - .5) * 64;
          if (x * x / (42 * 42) + y * y / (32 * 32) < .94) marks.push({
            x,
            y,
            length: .35 + random() * 1.6,
            angle: random() * Math.PI,
            light: random() > .55
          });
        }
        return marks;
      })();
      function plate(c, x, y, w = 88) {
        c.save();
        c.translate(x, y);
        c.scale(w / 88, w / 88);
        shape(c, 'M-44 0 C-44 -20 -24 -34 0 -34 C25 -34 44 -20 44 0 C44 20 24 34 0 34 C-24 34 -44 20 -44 0Z', '#f4e8d0');
        c.lineWidth = .48;
        c.lineCap = 'round';
        for (const m of plateGrain) {
          c.strokeStyle = m.light ? 'rgba(255,252,237,.24)' : 'rgba(123,93,50,.075)';
          c.beginPath();
          c.moveTo(m.x, m.y);
          c.lineTo(m.x + Math.cos(m.angle) * m.length, m.y + Math.sin(m.angle) * m.length);
          c.stroke();
        }
        const rim = Array.from({
          length: 100
        }, (_, i) => {
          const a = i / 100 * Math.PI * 2;
          return [(36 + .25 * Math.sin(a * 3)) * Math.cos(a), (27 + .2 * Math.cos(a * 4)) * Math.sin(a)];
        });
        brush(c, rim, '#deceb1', 1.1, true, .4);
        c.restore();
      }
      function targetRing(c, x, y) {
        const points = Array.from({
          length: 160
        }, (_, i) => {
          const t = i / 160 * Math.PI * 2,
            r = .38 * Math.sin(3 * t + .4) + .19 * Math.sin(5 * t);
          return [x + (40 + r) * Math.cos(t), y + (39 + r) * Math.sin(t) + .28 * Math.cos(2 * t)];
        });
        brush(c, points, '#9b422c', 2.2, true, .8);
      }
      function moveArrow(c) {
        const points = Array.from({
          length: 65
        }, (_, i) => {
          const t = i / 64;
          return [148 + 94 * t, 610 + .24 * Math.sin(t * Math.PI * 2) - .16 * Math.sin(t * Math.PI)];
        });
        brush(c, points, '#fff2cf', 1.45, false, .2);
        for (const [start, end] of [[[153, 606], [148, 610]], [[148, 610], [153, 614]], [[237, 606], [242, 610]], [[242, 610], [237, 614]]]) {
          const pts = Array.from({
            length: 12
          }, (_, i) => {
            const t = i / 11;
            return [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t + .13 * Math.sin(t * Math.PI)];
          });
          brush(c, pts, '#fff2cf', 1.4, false, 1.3);
        }
      }
      function oval(c, x, y, rx, ry, color, angle = 0) {
        c.beginPath();
        c.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2);
        c.fillStyle = color;
        c.fill();
      }
      function background(c, tableY = 513) {
        if (!loaded) return;
        const y = Math.max(300, Math.min(590, tableY));
        if (c.canvas.id === 'scene' && window.HotdogBackdrop) {
          window.HotdogBackdrop.paint(y);
          return;
        }
        // Approved warm yellow remains identical; tabletop is a separate paper cloth.
        const yellow = images['yellow-background-r20'];
        c.drawImage(yellow, 0, 0, yellow.width, Math.floor(yellow.height * .80), 0, 0, 390, y);
        table(c, y, {
          x: 0,
          y,
          w: 390,
          h: 680 - y
        });
      }
      function table(c, y, area) {
        if (!loaded) return;
        const im = images['blue-green-checks-r22'];
        if (!blueTile) blueTile = im; // Six alternating square cells repeat without doubling edge columns.
        // Continue the same cloth coordinates beyond the fitted game canvas.
        let pattern = bluePatterns.get(c);
        if (!pattern) {
          pattern = c.createPattern(blueTile, 'repeat');
          bluePatterns.set(c, pattern);
        }
        pattern.setTransform(new DOMMatrix().translate(0, y).scale(390 / im.width));
        c.fillStyle = pattern;
        c.fillRect(area.x, area.y, area.w, area.h);
      }
      // Separate from product(): shadows must never enter opaque collision sampling.
      function contactShadow(c, x, y, scale = 1) {
        if (!loaded) return;
        const half = 97 * 1.12 * assemblyScale * scale,
          rect = rects.boat,
          bottom = y + (-27 + 194 * (rect[3] - 2) / rect[2]) * 1.12 * assemblyScale * scale;
        c.save();
        c.translate(x + 2 * scale, bottom + 1.5 * scale);
        c.scale(half * 1.08, 10 * scale);
        const g = c.createRadialGradient(0, 0, .12, 0, 0, 1);
        g.addColorStop(0, 'rgba(0,75,54,.40)');
        g.addColorStop(.58, 'rgba(0,75,54,.27)');
        g.addColorStop(1, 'rgba(0,75,54,0)');
        c.fillStyle = g;
        c.beginPath();
        c.arc(0, 0, 1, 0, Math.PI * 2);
        c.fill();
        c.restore();
      }
      function sprite(c, type, x, y, w, angle = 0) {
        if (!loaded) return;
        const [sx, sy, sw, sh] = colorRects[type] || rects[type],
          h = w * sh / sw,
          atlas = type === 'bun' ? 'apricot-bun-r22' : type === 'cheese' ? 'orange-cheddar-r21' : type === 'mustard' ? 'coral-mustard-bottle-r14' : colorRects[type] ? 'color-separated-sprites-r14' : 'soft-painted-sprites-r11';
        c.save();
        c.translate(x, y);
        c.rotate(angle);
        c.drawImage(images[atlas], sx, sy, sw, sh, -w / 2, -h / 2, w, h);
        c.restore();
      }
      function draw(c, type, x, y, width = 90, angle = 0) {
        const rect = colorRects[type] || rects[type];
        sprite(c, type, x, y, type === 'mustard' ? width * rect[2] / rect[3] : width, angle);
      }
      // Shared tray geometry for gameplay, finished product and collision sampling.
      function boat(c, front = false) {
        if (!loaded) return;
        c.save();
        c.scale(1.12, 1.12);
        if (front) {
          // Trace this atlas's front wall, not the pale interior floor above it.
          // The centre rim begins at source row 85/159, about y=7.5 here.
          c.beginPath();
          c.moveTo(-97, -8);
          c.lineTo(-83, 6.5);
          c.quadraticCurveTo(0, 9, 83, 6.5);
          c.lineTo(97, -8);
          c.lineTo(97, 40);
          c.lineTo(-97, 40);
          c.closePath();
          c.clip();
        }
        const sw = 478,
          sh = 159;
        c.drawImage(images['red-panel-tray-r21'], 0, 0, sw, sh, -97, -27, 194, 194 * sh / sw);
        c.restore();
      }
      function bun(c, front = false) {
        // Both halves use one bun at one position. Complementary masks follow the
        // actual crust/crumb boundary; no second, differently shaped bread sprite.
        c.save();
        c.beginPath();
        c.moveTo(-90, -9);
        c.quadraticCurveTo(-82, -20, -53, -19);
        c.quadraticCurveTo(0, -12, 53, -19);
        c.quadraticCurveTo(82, -20, 90, -9);
        c.lineTo(90, front ? 50 : -100);
        c.lineTo(-90, front ? 50 : -100);
        c.closePath();
        c.clip();
        sprite(c, 'bun', 0, -24, 174);
        c.restore();
      }
      const picklePositions = [[-46, -27, 26, -.15], [0, -29, 25, .14], [45, -27, 26, .2], [-53, -38, 24, -.2], [25, -39, 24, .1], [-18, -40, 25, -.12], [52, -36, 23, .16], [2, -43, 24, -.1], [42, -24, 23, .3]];
      const onionPositions = [[-25, -36, 44, -.1], [28, -36, 42, .18], [2, -43, 38, -.14]];
      function product(c, x, y, ingredients, scale = 1, pop = 0) {
        if (!loaded) return;
        const count = k => ingredients.filter(t => t === k).length;
        c.save();
        c.translate(x, y);
        c.scale(scale * assemblyScale, scale * assemblyScale);
        boat(c);
        c.save();
        c.translate(0, -pop * .25);
        if (count('bun')) {
          oval(c, 0, 8, 86, 8, 'rgba(143,73,28,.16)');
          bun(c);
        }
        for (let i = 0; i < count('cheese'); i++) sprite(c, 'cheese', [-33, 31, 0][i % 3], [-22, -23, -26][i % 3], 67, (i - 1) * .1);
        for (let i = count('sausage') - 1; i >= 0; i--) sprite(c, 'sausage', i ? 1 : 0, i ? -33 : -27, i ? 138 : 148, .02);
        if (count('lettuce')) {
          sprite(c, 'lettuce', -43, -29, 56, -.13);
          sprite(c, 'lettuce', 3, -32, 62, .07);
          sprite(c, 'lettuce', 44, -28, 54, .19);
        }
        for (let i = 0; i < Math.min(9, count('pickle') * 3); i++) sprite(c, 'pickleOne', ...picklePositions[i]);
        for (let i = 0; i < count('tomato'); i++) sprite(c, 'tomato', [-32, 33, 0][i % 3], [-32, -33, -39][i % 3], 50, i % 2 ? .15 : -.12);
        for (let i = 0; i < Math.min(3, count('onion')); i++) sprite(c, 'onionOne', ...onionPositions[i]);
        if (count('mustard')) sprite(c, 'sauce', 0, -30, 114, .025);
        if (count('bun')) bun(c, true);
        c.restore();
        boat(c, true);
        c.restore();
      }
      function coin(c, x, y, r) {
        oval(c, x, y, r, r, '#f4b52c');
      }
      const profileCache = new Map(),
        receiverCache = new Map();
      // Sausage remains the fixed 97-unit reference. A bun encloses it; the bottle
      // has real volume; garnish portions stay smaller, with native aspect ratios.
      const fallingSizes = {
        bun: 101,
        sausage: 97,
        cheese: 73,
        pickle: 58,
        onion: 71,
        mustard: 90,
        tomato: 58,
        lettuce: 82
      };
      function fallWidth(type) {
        return fallingSizes[type] || 97;
      }
      function profile(type, width, angle = 0) {
        const key = type + ':' + width + ':' + angle;
        if (profileCache.has(key)) return profileCache.get(key);
        const cn = document.createElement('canvas');
        cn.width = 220;
        cn.height = 220;
        const c = cn.getContext('2d', {
          willReadFrequently: true
        });
        draw(c, type, 110, 110, width, angle);
        const d = c.getImageData(0, 0, 220, 220).data,
          columns = [];
        for (let x = 0; x < 220; x++) {
          let bottom = null,
            top = null;
          for (let y = 0; y < 220; y++) if (d[(y * 220 + x) * 4 + 3] >= 176) {
            if (top === null) top = y - 110;
            bottom = y - 110;
          }
          if (bottom !== null) columns.push({
            x: x - 110,
            top,
            bottom
          });
        }
        const left = columns[0]?.x ?? 0,
          right = columns.at(-1)?.x ?? 0,
          core = columns.filter(c => c.x >= left + (right - left) * .2 && c.x <= right - (right - left) * .2);
        const out = {
          columns,
          core,
          left,
          right,
          requiredSpan: Math.max(5, Math.min(12, Math.floor(core.length * .7)))
        };
        profileCache.set(key, out);
        return out;
      }
      function receiver(ingredients) {
        const key = ingredients.join(',');
        if (receiverCache.has(key)) return receiverCache.get(key);
        const surface = Array(257).fill(undefined);
        if (!ingredients.length) {
          for (let x = -86; x <= 86; x++) surface[x + 128] = -.5;
        } else {
          const cn = document.createElement('canvas');
          cn.width = 640;
          cn.height = 480;
          const c = cn.getContext('2d', {
            willReadFrequently: true
          });
          product(c, 320, 320, ingredients, 2, 0);
          const d = c.getImageData(0, 0, 640, 480).data;
          for (let x = -118; x <= 118; x++) {
            const px = 320 + x * 2;
            for (let y = 0; y < 400; y++) if (d[(y * 640 + px) * 4 + 3] >= 176) {
              surface[x + 128] = (y - 320) / 2;
              break;
            }
          }
        }
        receiverCache.set(key, surface);
        return surface;
      }
      return {
        ready,
        draw,
        product,
        coin,
        line,
        shape,
        oval,
        background,
        table,
        contactShadow,
        boat,
        sprite,
        profile,
        receiver,
        fallWidth,
        targetRing,
        queuePanel,
        plate,
        moveArrow,
        assemblyScale,
        boatHalfWidth: 97 * 1.12 * assemblyScale
      };
    })();
  })();

  // backdrop.js
  (function install_backdrop_js() {
    /* Extend only the painted background; keep the approved game coordinates intact. */
    window.HotdogBackdrop = (() => {
      const layer = document.createElement('canvas'),
        buffer = document.createElement('canvas');
      layer.id = 'hotdog-backdrop';
      layer.setAttribute('aria-hidden', 'true');
      surface.append(layer);
      const g = layer.getContext('2d'),
        b = buffer.getContext('2d');
      let key = '';
      function paint(tableY) {
        const scene = document.getElementById('scene'),
          r = scene.getBoundingClientRect(),
          ratio = Math.min(3, devicePixelRatio || 1),
          matrix = scene.getContext('2d').getTransform();
        // Successful-order endpoint is exactly half the visible game viewport.
        // Compensate for fractional CSS rounding of the uniformly fitted scene.
        if (Math.abs(tableY - 368) < 1e-6) tableY = (innerHeight / 2 - r.top) * 680 / r.height;
        const next = [innerWidth, innerHeight, r.x, r.y, r.width, r.height, scene.width, scene.height, matrix.a, tableY, ratio].join(':');
        if (next === key) return;
        key = next;
        buffer.width = scene.width;
        buffer.height = scene.height;
        b.setTransform(matrix);
        window.FoodArt.background(b, tableY);
        layer.width = Math.ceil(innerWidth * ratio);
        layer.height = Math.ceil(innerHeight * ratio);
        g.setTransform(ratio, 0, 0, ratio, 0, 0);
        function row(sy, sh, y, h, flipY) {
          const first = Math.floor(-r.left / r.width),
            last = Math.ceil((innerWidth - r.left) / r.width);
          // Outward pixel rounding keeps adjacent mirrored tiles opaque at fractional
          // iframe scales; otherwise their antialiased edges reveal a hairline below.
          const top = Math.floor(y * ratio) / ratio,
            height = Math.ceil((y + h) * ratio) / ratio - top;
          for (let i = first; i < last; i++) {
            const flipX = Math.abs(i) % 2 === 1,
              x = Math.floor((r.left + i * r.width) * ratio) / ratio,
              width = Math.ceil((r.left + (i + 1) * r.width) * ratio) / ratio - x;
            g.save();
            g.translate(x + (flipX ? width : 0), top + (flipY ? height : 0));
            g.scale(flipX ? -1 : 1, flipY ? -1 : 1);
            g.drawImage(buffer, 0, sy, buffer.width, sh, 0, 0, width, height);
            g.restore();
          }
        }
        row(0, buffer.height, r.top, r.height, false);
        const cut = tableY * matrix.a,
          topHeight = r.height * cut / buffer.height,
          bottomHeight = r.height * (buffer.height - cut) / buffer.height;
        for (let i = 0, y = r.top - topHeight; y + topHeight > 0; i++, y -= topHeight) row(0, cut, y, topHeight, i % 2 === 0);
        // A patterned table must continue in world coordinates. Mirroring the fitted
        // scene edge would create a visibly pinched row at the bottom of short screens.
        g.save();
        g.translate(r.left, r.top);
        g.scale(r.width / 390, r.height / 680);
        window.FoodArt.table(g, tableY, {
          x: -r.left * 390 / r.width,
          y: tableY,
          w: innerWidth * 390 / r.width,
          h: (innerHeight - r.top) * 680 / r.height - tableY
        });
        g.restore();
        layer.dataset.tableY = String(r.top + tableY * r.height / 680);
        layer.dataset.ready = 'true';
      }
      return {
        paint
      };
    })();
  })();

  // idle.js
  (function install_idle_js() {
    /* A complete standby order using the real level-four wave and contact rules. */
    window.HotdogIdle = (() => {
      'use strict';

      const RECIPE = ['bun', 'cheese', 'sausage', 'lettuce', 'tomato', 'onion', 'mustard'];
      const LANES = [85, 195, 305];
      // Standby is an authored demonstration: each wave has four distinct foods,
      // varied silhouettes/colours, and only two bottle appearances per whole order.
      // The first two are front-row distractors; the third follows behind.
      // Keep the current and next requested food out of these distractor slots.
      // Actual gameplay keeps its original random ingredient selection in game.js.
      const DISTRACTORS = [['tomato', 'lettuce', 'onion'], ['pickle', 'tomato', 'mustard'], ['onion', 'bun', 'cheese'], ['sausage', 'pickle', 'bun'], ['cheese', 'lettuce', 'sausage'], ['tomato', 'pickle', 'lettuce'], ['bun', 'cheese', 'onion']];
      const TRAY = 513,
        SCALE = .64,
        LAND = TRAY - 36 * SCALE,
        SPAWN = 172,
        DEPTH = 7;
      const motion = matchMedia('(prefers-reduced-motion: reduce)');
      function create(options) {
        const A = window.FoodArt,
          queue = window.HotdogPlateQueue.create();
        let readyFlag = false,
          cfg,
          elapsed = 0,
          cycles = 0,
          step = 0,
          ingredients = [],
          items = [],
          playerX = 195,
          aimX = 195,
          phase = 'catch',
          phaseTime = 0,
          nextSpawn = .15,
          wave = 0,
          id = 0,
          seed = 2319,
          pop = 0,
          wrong = 0,
          missed = 0,
          total = 0,
          caught = [];
        const rand = () => {
          seed = seed * 1664525 + 1013904223 >>> 0;
          return seed / 4294967296;
        };
        const ready = A.ready.then(() => {
          cfg = {
            ...options.level()
          };
          readyFlag = true;
          reset();
        });
        function reset() {
          elapsed = 0;
          step = 0;
          ingredients = [];
          items = [];
          playerX = aimX = 195;
          phase = 'catch';
          phaseTime = 0;
          nextSpawn = .15;
          wave = 0;
          id = 0;
          seed = 1931 + 4 * 97;
          pop = 0;
          wrong = 0;
          missed = 0;
          caught = [];
          queue.reset(RECIPE);
          queue.update(1, true);
        }
        function spawn() {
          if (step >= RECIPE.length) return;
          const need = RECIPE[step],
            serial = ++wave;
          const lane = serial === 1 ? 1 : [2, 0, 2, 1, 0, 2, 0, 1][(serial + 4 - 3) % 8],
            x = LANES[lane],
            others = LANES.filter(p => p !== x);
          const mix = DISTRACTORS[step];
          const add = (kind, x, offset, goal = false) => items.push({
            id: ++id,
            kind,
            x,
            y: SPAWN - offset,
            vy: cfg.speed,
            wave: serial,
            waveStep: step,
            goal,
            angle: Math.round((rand() - .5) * (kind === 'mustard' ? .40 : kind === 'bun' || kind === 'sausage' ? .32 : .56) / .04) * .04
          });
          add(need, x, 0, true);
          for (let i = 0; i < cfg.front - 1; i++) add(mix[i], others[(i + serial) % 2], 0);
          for (let i = 0; i < cfg.tails; i++) add(mix[cfg.front - 1 + i], others[i], 132);
          nextSpawn = (LAND - SPAWN) / cfg.speed + cfg.recovery;
        }
        function simulate(dt) {
          elapsed += dt;
          phaseTime += dt;
          pop = Math.max(0, pop - dt * 3);
          if (phase === 'finish') {
            playerX += (195 - playerX) * Math.min(1, dt * 5);
            if (phaseTime >= options.celebration()) {
              total = elapsed;
              cycles++;
              reset();
            }
            return;
          }
          queue.update(dt, motion.matches);
          const target = items.find(i => i.goal && i.waveStep === step && i.y < LAND);
          // Clear the previous wave's trailing distractor before crossing its lane.
          if (target && !items.some(i => i.wave < target.wave && i.y < LAND + DEPTH + 30)) aimX = target.x;
          const previousX = playerX;
          playerX += (aimX - playerX) * Math.min(1, dt * 22);
          nextSpawn -= dt;
          if (nextSpawn <= 0) spawn();
          for (const item of items) {
            const previousY = item.y;
            item.y += item.vy * dt;
            const contact = window.HotdogContact.sweep({
              item,
              fromY: previousY,
              toY: item.y,
              path: [{
                t: 0,
                x: previousX
              }, {
                t: 1,
                x: playerX
              }],
              dt,
              profile: A.profile(item.kind, A.fallWidth(item.kind), item.angle),
              surface: A.receiver(ingredients),
              scale: SCALE,
              trayY: TRAY,
              innerHalf: 83 * 1.12 * A.assemblyScale * SCALE,
              correct: item.kind === RECIPE[step],
              wrongHalf: A.boatHalfWidth * SCALE * .28,
              depth: DEPTH
            });
            if (contact) {
              item.gone = true;
              if (item.kind !== RECIPE[step]) {
                wrong++;
                continue;
              }
              ingredients.push(item.kind);
              step++;
              pop = 1;
              queue.advance(step);
              caught.push({
                kind: item.kind,
                time: elapsed,
                wave: item.wave,
                x: playerX,
                contactY: contact.centerY
              });
              options.feedback?.('catch', step);
              if (step === RECIPE.length) {
                options.feedback?.('complete', step);
                phase = 'finish';
                phaseTime = 0;
                items = [];
                break;
              }
            } else if (item.y > 735) {
              if (item.goal && item.waveStep === step) missed++;
              item.gone = true;
            }
          }
          items = items.filter(i => !i.gone);
        }
        function update(dt) {
          if (!readyFlag) return;
          if (motion.matches) {
            if (step !== RECIPE.length) {
              step = RECIPE.length;
              ingredients = [...RECIPE];
              phase = 'finish';
              phaseTime = 1;
              playerX = 195;
              items = [];
              queue.advance(step);
              queue.update(1, true);
            }
            return;
          }
          // Bounded substeps keep automatic steering and collisions identical at low FPS.
          const parts = Math.max(1, Math.ceil(dt / (1 / 120)));
          for (let i = 0; i < parts; i++) simulate(dt / parts);
        }
        function snapshot() {
          const ending = phase === 'finish',
            pose = ending ? options.resultPose(phaseTime) : {
              y: TRAY,
              scale: SCALE,
              reveal: 0
            };
          return {
            ready: readyFlag,
            reducedMotion: motion.matches,
            elapsed,
            cycles,
            stage: phase,
            clip: 'level-four-order',
            recipe: [...RECIPE],
            step,
            ingredients: [...ingredients],
            items: items.map(i => ({
              ...i
            })),
            product: {
              x: playerX,
              ...pose
            },
            tableY: pose.y,
            resultPose: pose,
            resultSeconds: phaseTime,
            cycleSeconds: total || 9.2,
            successSeconds: options.celebration(),
            level: cfg ? {
              speed: cfg.speed,
              front: cfg.front,
              tails: cfg.tails,
              recovery: cfg.recovery
            } : null,
            waves: wave,
            wrong,
            missed,
            caught: caught.map(x => ({
              ...x
            }))
          };
        }
        function render(c, A) {
          const s = snapshot();
          if (!s.ready) return;
          A.background(c, s.product.y);
          if (s.stage === 'catch') queue.render(c, A);
          A.contactShadow(c, s.product.x, s.product.y, s.product.scale);
          A.product(c, s.product.x, s.product.y, s.ingredients, s.product.scale, Math.sin(pop * Math.PI) * 2);
          c.save();
          c.beginPath();
          c.rect(0, 180, 390, 410);
          c.clip();
          for (const item of s.items) A.draw(c, item.kind, item.x, item.y, A.fallWidth(item.kind), item.angle);
          c.restore();
        }
        return {
          ready,
          reset,
          update,
          snapshot,
          render,
          queue: () => queue.snapshot()
        };
      }
      return {
        create
      };
    })();
  })();

  // contact.js
  (function install_contact_js() {
    /* Contact geometry only. window.FoodArt remains the source of rotated visible contours. */
    window.HotdogContact = (() => {
      function sweep({
        item,
        fromY,
        toY,
        path,
        dt,
        profile,
        surface,
        scale,
        trayY,
        innerHalf,
        correct,
        wrongHalf,
        depth = 7,
        trace
      }) {
        if (toY <= fromY) return null;
        const supportRequired = Math.ceil(profile.core.length * (correct ? .70 : .85));
        const aperture = innerHalf - (correct ? 0 : 4);
        for (let i = 1; i < path.length; i++) {
          const a = path[i - 1],
            b = path[i],
            duration = Math.max(0, (b.t - a.t) * dt);
          const substeps = Math.max(1, Math.ceil(duration / .002), Math.ceil(Math.abs(b.x - a.x)), Math.ceil((toY - fromY) * (b.t - a.t) / .75));
          for (let j = 0; j <= substeps; j++) {
            const t = a.t + (b.t - a.t) * j / substeps,
              bowlX = a.x + (b.x - a.x) * j / substeps,
              relativeX = item.x - bowlX,
              centerY = fromY + (toY - fromY) * t;
            // Preserve the existing forgiving wrong-food inset. Correct-food support
            // must not make neighbouring distractors easier to catch by accident.
            if (!correct && Math.abs(relativeX) > wrongHalf) {
              if (trace) trace({
                t,
                bowlX,
                centerY,
                relativeX,
                reason: 'wrong-food-safe-inset'
              });
              continue;
            }
            const thresholds = [];
            for (const col of profile.core) {
              const sx = relativeX + col.x;
              if (Math.abs(sx) > aperture) continue;
              const rx = Math.round(sx / scale),
                sy = surface[rx + 128];
              if (sy !== undefined) thresholds.push(trayY + sy * scale - col.bottom);
            }
            let gap = null,
              plane = null,
              reason = 'insufficient-interior-support';
            if (thresholds.length >= supportRequired) {
              thresholds.sort((x, y) => x - y);
              plane = thresholds[profile.requiredSpan - 1];
              gap = centerY - plane;
              reason = gap < 0 ? 'above-visible-surface' : gap > depth ? 'below-contact-band' : 'caught';
            }
            if (trace) trace({
              t,
              bowlX,
              centerY,
              relativeX,
              plane,
              gap,
              reason,
              support: thresholds.length,
              supportRequired,
              aperture
            });
            if (reason === 'caught') return {
              id: item.id,
              t,
              x: relativeX,
              y: gap,
              bowlX,
              centerY,
              surfaceY: plane,
              span: profile.requiredSpan,
              support: thresholds.length,
              supportRequired,
              aperture
            };
          }
        }
        return null;
      }
      return {
        sweep
      };
    })();
  })();

  // sound.js
  (function install_sound_js() {
    /* Kitchen contact pops and a separate order-served bell; no Gelato audio. */
    window.HotdogSound = (() => {
      function create(context, destination = context.destination) {
        const voices = new Set(),
          master = context.createGain();
        master.gain.value = .55;
        master.connect(destination);
        function note(freq, endFreq, at, duration, volume, type = 'sine') {
          const g = context.createGain(),
            o = context.createOscillator();
          o.type = type;
          o.frequency.setValueAtTime(freq, at);
          o.frequency.exponentialRampToValueAtTime(endFreq, at + Math.min(.07, duration));
          g.gain.setValueAtTime(.0001, at);
          g.gain.exponentialRampToValueAtTime(volume, at + .004);
          g.gain.exponentialRampToValueAtTime(.0001, at + duration);
          o.connect(g).connect(master);
          const v = {
            g,
            osc: [o],
            start: at,
            end: at + duration + .01
          };
          voices.add(v);
          o.start(at);
          o.stop(v.end);
          o.onended = () => {
            voices.delete(v);
            o.disconnect();
            g.disconnect();
          };
        }
        function play(kind, step = 1, at = context.currentTime, options = {}) {
          const scale = options.preview ? .60 : 1;
          const n = (freq, endFreq, time, duration, volume, type) => note(freq, endFreq, time, duration, volume * scale, type);
          if (kind === 'catch') {
            const f = 560 + step % 3 * 35;
            n(f, 260, at, .115, .19);
            n(130, 90, at, .075, .065);
          } else if (kind === 'complete') {
            n(880, 880, at + .10, .25, .14);
            n(1320, 1320, at + .22, .38, .12);
            n(660, 660, at + .22, .32, .055);
          } else if (kind === 'victory') {
            n(880, 880, at + .10, .28, .14);
            n(1108.73, 1108.73, at + .25, .32, .12);
            n(1320, 1320, at + .42, .60, .115);
            n(660, 660, at + .42, .48, .05);
          } else if (kind === 'wrong') {
            n(155, 100, at, .14, .11);
          } else if (kind === 'fail') {
            n(246.94, 220, at, .20, .11);
            n(196, 174.61, at + .14, .24, .10);
            n(130.81, 110, at + .31, .33, .085);
          }
        }
        function silence() {
          const at = context.currentTime;
          for (const v of voices) {
            v.g.gain.cancelScheduledValues(at);
            v.g.gain.setValueAtTime(.0001, at);
            for (const o of v.osc) try {
              o.stop(at + .005);
            } catch {}
          }
          voices.clear();
        }
        return {
          play,
          silence,
          voices,
          master
        };
      }
      return {
        create
      };
    })();
  })();

  // plate-queue.js
  (function install_plate_queue_js() {
    /* White-plate visual queue. Gameplay owns timing and the ingredient sequence. */
    window.HotdogPlateQueue = (() => {
      const GAP = 108,
        LEFT = 87,
        Y = 121,
        DURATION = .28,
        FOCUS = .2,
        GROUP_SCALE = 1.25,
        BASE_SCALE = .84;
      const smooth = t => t * t * (3 - 2 * t),
        clamp = t => Math.max(0, Math.min(1, t));
      function create() {
        let recipe = [],
          step = 0,
          from = 0,
          progress = 1,
          reduced = false,
          focusTime = 0;
        function reset(nextRecipe) {
          recipe = [...nextRecipe];
          step = from = 0;
          progress = 1;
          focusTime = 0;
        }
        function advance(nextStep) {
          from = step;
          step = nextStep;
          progress = reduced ? 1 : 0;
          focusTime = 0;
        }
        function update(dt, reducedMotion = false) {
          reduced = reducedMotion;
          progress = reduced ? 1 : clamp(progress + dt / DURATION);
          focusTime = reduced ? FOCUS : Math.min(FOCUS, focusTime + dt);
        }
        function snapshot() {
          const blend = smooth(progress),
            offset = from + (step - from) * blend,
            focus = smooth(progress < 1 ? clamp((progress - .45) / .55) : focusTime / FOCUS);
          return {
            step,
            from,
            progress,
            duration: DURATION,
            reducedMotion: reduced,
            focus,
            baseScale: BASE_SCALE,
            plates: recipe.map((kind, index) => {
              let x = LEFT + (index - offset) * GAP;
              if (progress < 1 && index === from) x = LEFT + (-52 - LEFT) * blend;
              if (progress < 1 && index === step + 2) x = 451 + (LEFT + 2 * GAP - 451) * blend;
              const emphasis = index === step ? focus : progress < 1 && index === from ? 1 : 0,
                groupScale = 1 + (GROUP_SCALE - 1) * emphasis,
                visualScale = BASE_SCALE * groupScale;
              return {
                kind,
                index,
                x,
                y: Y,
                current: index === step,
                groupScale,
                foodScale: groupScale,
                visualScale,
                plateWidth: 88 * visualScale
              };
            }).filter(p => p.index >= (progress < 1 ? from : step) && p.index < step + 3)
          };
        }
        function render(c, A) {
          const s = snapshot();
          c.save();
          c.globalAlpha = 1;
          c.filter = 'none';
          c.beginPath();
          c.rect(0, 72, 390, 108);
          c.clip();
          for (const p of s.plates) {
            A.plate(c, p.x, p.y, p.plateWidth);
            A.draw(c, p.kind, p.x, p.y, (p.kind === 'mustard' ? 54 : 64) * p.visualScale);
          }
          c.restore();
          return s;
        }
        return {
          reset,
          advance,
          update,
          snapshot,
          render
        };
      }
      return {
        create
      };
    })();
  })();

  // game.js
  (function install_game_js() {
    (async () => {
      'use strict';

      // Preserve early host messages while the canonical JSON is loading.
      const earlyHostMessages = [],
        earlyQuery = new URLSearchParams(location.search);
      const bufferHostMessage = e => {
        const m = e.data;
        if (earlyQuery.get('phost') === '1' && e.source === parent && e.origin === location.origin && m && m.channel === 'playable-host' && m.version === 1 && m.session === (earlyQuery.get('psession') || '')) earlyHostMessages.push(e);
      };
      addEventListener('message', bufferHostMessage);
      const config = await window.PlayableConfigPromise;
      const $ = s => document.querySelector(s),
        canvas = $('#scene'),
        c = canvas.getContext('2d'),
        A = window.FoodArt;
      const attract = window.HotdogIdle.create({
        level: () => LEVELS[3],
        resultPose: seconds => resultPose(true, seconds),
        celebration: () => CELEBRATION,
        feedback: previewFeedback
      });
      const plateQueue = window.HotdogPlateQueue.create(),
        queueMotion = matchMedia('(prefers-reduced-motion: reduce)');
      const W = 390,
        H = 680,
        TRAY = 513,
        PLAYER_SCALE = .64,
        LAND = TRAY - 36 * PLAYER_SCALE;
      // Food centers enter the tray. Wrong ingredients have an inset core, so grazing is safe.
      const PLAYER_HALF = A.boatHalfWidth * PLAYER_SCALE,
        CATCH_HALF = PLAYER_HALF * .36,
        WRONG_HALF = PLAYER_HALF * .28,
        MIN_X = Math.ceil(PLAYER_HALF + 4),
        MAX_X = W - MIN_X;
      const CATCH_DEPTH = 7;
      const ALL = ['bun', 'sausage', 'pickle', 'onion', 'cheese', 'mustard', 'tomato', 'lettuce'];
      const LANES = [85, 195, 305],
        SPAWN_Y = 172,
        KEY_SPEED = 420,
        CELEBRATION = config.next_order_seconds;
      const RESULT_Y = 368,
        RESULT_SCALE = Math.min(1.4, (W - 16) / (A.boatHalfWidth * 2)),
        RESULT_TOP = 495,
        SETTLE_TIME = .46;
      const LEVELS = [{
        name: 'EASY',
        speed: 202,
        recovery: .38,
        front: 2,
        tails: 0,
        recipe: ['bun', 'sausage', 'pickle', 'onion', 'mustard']
      }, {
        name: 'STEADY',
        speed: 275,
        recovery: .34,
        front: 2,
        tails: 0,
        recipe: ['bun', 'cheese', 'sausage', 'lettuce', 'onion', 'mustard']
      }, {
        name: 'RUSH',
        speed: 380,
        recovery: .30,
        front: 3,
        tails: 0,
        recipe: ['bun', 'cheese', 'sausage', 'pickle', 'onion', 'tomato', 'lettuce', 'mustard']
      }, {
        name: 'BLAZE',
        speed: 460,
        recovery: .26,
        front: 3,
        tails: 1,
        recipe: ['bun', 'cheese', 'sausage', 'lettuce', 'onion', 'tomato', 'sausage', 'pickle', 'onion', 'mustard']
      }, {
        name: 'HELL',
        speed: 540,
        recovery: .22,
        front: 3,
        tails: 2,
        recipe: ['bun', 'cheese', 'sausage', 'lettuce', 'onion', 'tomato', 'sausage', 'pickle', 'onion', 'cheese', 'tomato', 'mustard']
      }];
      config.source_rounds.forEach((source, i) => {
        LEVELS[source - 1].recipe = config.recipes[i].slice();
        LEVELS[source - 1].speed = config.speeds[i];
      });
      let completedOrders = [],
        campaignTime = 0,
        focused = true,
        coins = [];
      let pointerSamples = [],
        control = 'keyboard',
        lastTrayPath = [],
        lastContact = null;
      const params = new URLSearchParams(location.search),
        hostMode = params.get('phost') === '1',
        session = params.get('psession') || '',
        hostOrigin = location.origin;
      const clamp = (x, a, b) => Math.max(a, Math.min(b, x)),
        ease = x => {
          x = clamp(x, 0, 1);
          return x * x * (3 - 2 * x);
        };
      let phase = 'idle',
        mode = params.get('mode') === 'demo' ? 'demo' : 'play',
        round = 1,
        recipe = [],
        step = 0,
        lives = config.lives_per_order,
        ingredients = [],
        items = [],
        effects = [],
        playerX = 195,
        aimX = 195,
        time = 0,
        phaseTime = 0,
        nextSpawn = .2,
        spawnSerial = 0,
        id = 0,
        paused = false,
        hostActive = true,
        hostBound = false,
        hidden = document.hidden,
        started = false,
        pendingHostStart = false,
        last = 0,
        pointer = null,
        keys = new Set(),
        pop = 0,
        wrongFlash = 0,
        goalFlash = 0,
        totalCaught = 0,
        totalWrong = 0,
        missed = 0,
        muted = false,
        seed = 1931;
      const names = {
        bun: 'bun',
        sausage: 'sausage',
        pickle: 'pickles',
        onion: 'onion',
        cheese: 'cheese',
        mustard: 'mustard',
        tomato: 'tomato',
        lettuce: 'lettuce'
      };
      const icons = {
        pause: '<path d="M8 5v14M16 5v14"/>',
        play: '<path d="m9 5 10 7-10 7Z"/>',
        sound: '<path d="M3 9h4l5-4v14l-5-4H3zM16 8q6 4 0 8M16 11q2 1 0 2"/>',
        mute: '<path d="M3 9h4l5-4v14l-5-4H3zM17 9l5 6m0-6-5 6"/>',
        again: '<path d="M5 8a8 8 0 1 1-1 7M5 3v5h5"/>',
        arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>'
      };
      const svg = k => `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[k]}</svg>`;
      playableReplaceMarkup($('#sound'), svg('sound'));
      $('#resume').textContent = 'Continue';
      function rand() {
        seed = seed * 1664525 + 1013904223 >>> 0;
        return seed / 4294967296;
      }
      const SOURCE_ROUNDS = config.source_rounds,
        TOTAL_ROUNDS = SOURCE_ROUNDS.length;
      function sourceRound() {
        return SOURCE_ROUNDS[round - 1];
      }
      function level() {
        return LEVELS[sourceRound() - 1];
      }
      function makeRecipe() {
        return [...level().recipe];
      }
      function fit() {
        const scale = Math.min(innerWidth / W, innerHeight / H);
        document.documentElement.style.setProperty('--scale', scale);
        document.documentElement.style.setProperty('--initial-table-y', innerHeight / 2 + 145 * scale + 'px');
        document.documentElement.style.setProperty('--scene-lift', 28 * scale + 'px');
        document.documentElement.style.setProperty('--button-height', Math.max(52, 44 / scale) + 'px');
        const d = Math.min(4, Math.max(1, (devicePixelRatio || 1) * scale));
        canvas.width = W * d;
        canvas.height = H * d;
        c.setTransform(d, 0, 0, d, 0, 0);
        render();
      }
      function post(type, extra = {}) {
        if (hostMode && parent !== window) parent.postMessage({
          channel: 'playable-host',
          version: 1,
          session,
          type,
          ...extra
        }, hostOrigin);
      }
      // Standby is a presentation layer; actual order state stays paused underneath.
      function standbyVisible() {
        return phase === 'idle' || hostMode && hostBound && !hostActive;
      }
      function accessible() {
        const viewPhase = standbyVisible() ? 'idle' : phase;
        $('#overlay').hidden = standbyVisible() || !paused;
        delete document.body.dataset.idleSuccess;
        document.body.dataset.phase = viewPhase;
        document.body.dataset.mode = mode;
        const label = viewPhase === 'playing' ? 'Move the tray left or right. Catch ' + names[recipe[step]] + '. ' + step + ' of ' + recipe.length + ' ingredients collected. ' + lives + ' lives left.' : viewPhase === 'celebrate' ? 'Order complete. Next order starts automatically.' : viewPhase === 'complete' ? 'All 3 orders complete. You win!' : viewPhase === 'fail' ? 'Out of lives. Retry this order.' : 'Waiting to start.';
        $('#scene').setAttribute('aria-label', viewPhase === 'idle' ? 'Preview: the tray automatically catches ingredients and builds a hotdog. Waiting for host start.' : label);
        $('#order').textContent = viewPhase === 'idle' ? 'LITTLE HOT DOG' : 'ORDER ' + String(round).padStart(2, '0') + ' / 03';
        $('#round-progress').textContent = String(round) + ' / ' + String(TOTAL_ROUNDS);
        $('#round-progress').hidden = viewPhase === 'idle';
        $('#result').hidden = !['celebrate', 'complete', 'fail'].includes(viewPhase);
        $('#replay').hidden = viewPhase !== 'complete';
        $('#retry').hidden = viewPhase !== 'fail';
        $('#result-title').textContent = viewPhase === 'complete' ? 'All 3 served!' : viewPhase === 'celebrate' ? 'Order up!' : 'Oops!';
        $('#result-note').textContent = viewPhase === 'celebrate' ? 'Next order…' : '';
        $('#result-note').hidden = viewPhase !== 'celebrate';
      }
      function reset(nextRound = round) {
        round = clamp(nextRound, 1, TOTAL_ROUNDS);
        recipe = makeRecipe();
        plateQueue.reset(recipe);
        phase = 'playing';
        step = 0;
        lives = config.lives_per_order;
        ingredients = [];
        items = [];
        effects = [];
        coins = [];
        playerX = 195;
        aimX = 195;
        time = 0;
        phaseTime = 0;
        nextSpawn = .15;
        spawnSerial = 0;
        id = 0;
        seed = 1931 + sourceRound() * 97;
        pointer = null;
        pointerSamples = [];
        control = 'keyboard';
        lastTrayPath = [];
        lastContact = null;
        keys.clear();
        pop = 0;
        goalFlash = 0;
        wrongFlash = 0;
        totalCaught = 0;
        totalWrong = 0;
        missed = 0;
        paused = false;
        $('#overlay').hidden = true;
        silence();
        last = performance.now();
        accessible();
        post('round-started', {
          round,
          totalRounds: TOTAL_ROUNDS,
          recipe: [...recipe],
          speed: level().speed
        });
      }
      function restart() {
        completedOrders = [];
        campaignTime = 0;
        reset(1);
      }
      function start() {
        if (started) return;
        if (document.body.dataset.assetsReady !== 'true') {
          pendingHostStart = true;
          return;
        }
        pendingHostStart = false;
        started = true;
        mode = 'play';
        unlock();
        attract.reset();
        restart();
        post('started', {
          mode
        });
      }
      function stopInput() {
        pointer = null;
        pointerSamples = [];
        keys.clear();
      }
      function pause(v) {
        paused = v;
        stopInput();
        $('#overlay').hidden = !v;
        last = performance.now();
        silence();
        accessible();
      }
      function resultPose(ending = ['celebrate', 'complete', 'fail'].includes(phase), seconds = phaseTime) {
        const progress = ending ? ease(seconds / SETTLE_TIME) : 0;
        const y = TRAY + (RESULT_Y - TRAY) * progress,
          scale = PLAYER_SCALE + (RESULT_SCALE - PLAYER_SCALE) * progress;
        return {
          ending,
          y,
          scale,
          shadowBottom: y + 50 * scale,
          resultTop: RESULT_TOP,
          reveal: ending ? ease((seconds - SETTLE_TIME) / .12) : 0
        };
      }
      function mintCoins() {
        // Separate deterministic variation keeps the food spawning RNG unchanged.
        coins = Array.from({
          length: 16
        }, (_, i) => {
          const angle = -Math.PI / 2 + i * Math.PI / 8,
            variation = (i * 7 + round * 3) % 11;
          return {
            delay: .12 + i % 3 * .018,
            vx: Math.cos(angle) * (215 + variation * 7),
            vy: Math.sin(angle) * (205 + variation * 5) - 105,
            r: 9 + i % 4,
            spin: (i % 2 ? -1 : 1) * (9 + i % 5),
            tilt: i * .71
          };
        });
      }
      function coinFrame(coin) {
        const rewardTime = phase === 'celebrate' ? phaseTime * 1.35 / CELEBRATION : phaseTime;
        const t = rewardTime - coin.delay,
          x = 195 + coin.vx * t,
          y = 346 + coin.vy * t + 220 * t * t;
        const alpha = t < 0 || t > 1.13 ? 0 : clamp(t / .07, 0, 1) * clamp((1.13 - t) / .2, 0, 1) * clamp((y - 200) / 24, 0, 1) * clamp((478 - y) / 28, 0, 1) * clamp((x - 10) / 20, 0, 1) * clamp((380 - x) / 20, 0, 1);
        return {
          x,
          y,
          r: coin.r,
          alpha,
          angle: coin.tilt + t * coin.spin * .4,
          flip: coin.tilt + t * coin.spin
        };
      }
      function end(success) {
        phase = success ? round === TOTAL_ROUNDS ? 'complete' : 'celebrate' : 'fail';
        phaseTime = 0;
        items = [];
        nextSpawn = Infinity;
        stopInput();
        coins = [];
        if (success) mintCoins();
        if (success) completedOrders.push({
          round,
          ingredients: [...ingredients],
          seconds: time,
          mistakes: totalWrong,
          missed
        });
        accessible();
        if (phase === 'celebrate') post('round-complete', {
          round,
          nextRound: round + 1,
          totalRounds: TOTAL_ROUNDS
        });else post('complete', {
          success,
          round,
          totalRounds: TOTAL_ROUNDS,
          completedOrders: completedOrders.length,
          collected: [...ingredients],
          mistakes: totalWrong,
          score: success ? TOTAL_ROUNDS : completedOrders.length
        });
        feedback(success ? round === TOTAL_ROUNDS ? 'victory' : 'complete' : 'fail');
      }
      function correct(item) {
        ingredients.push(item.kind);
        step++;
        plateQueue.advance(step);
        totalCaught++;
        pop = 1;
        goalFlash = 1;
        effects.push({
          x: playerX,
          y: LAND - 23,
          t: 0,
          kind: 'correct'
        });
        item.status = 'gone';
        feedback('catch', step);
        accessible();
        if (step === recipe.length) end(true);
      }
      function wrong(item) {
        lives--;
        totalWrong++;
        wrongFlash = 1;
        goalFlash = 1;
        item.status = 'reject';
        item.vx = (item.x >= playerX ? 1 : -1) * 130;
        item.vy = -135;
        item.age = 0;
        effects.push({
          x: item.x,
          y: LAND - 35,
          t: 0,
          kind: 'wrong'
        });
        if (lives > 0) feedback('wrong');
        accessible();
        if (lives <= 0) end(false);
      }
      function spawn() {
        const cfg = level(),
          wave = ++spawnSerial,
          need = recipe[step],
          next = recipe[step + 1];
        // Every wave has one goal lane. All other food stays outside that lane.
        // The next wave lands after the prior tail plus a full keyboard-width lane change.
        const lane = wave === 1 ? 1 : [2, 0, 2, 1, 0, 2, 0, 1][(wave + sourceRound() - 3) % 8],
          x = LANES[lane];
        const others = LANES.filter(px => px !== x),
          front = round === 1 && step < 2 ? 1 : cfg.front;
        const pool = ALL.filter(k => k !== need && k !== next);
        const add = (kind, px, offset, goal = false) => items.push({
          id: ++id,
          round,
          wave,
          waveStep: step,
          goal,
          kind,
          x: px,
          y: SPAWN_Y - offset,
          vy: cfg.speed,
          vx: 0,
          status: 'fall',
          age: 0,
          angle: Math.round((rand() - .5) * (kind === 'mustard' ? .40 : kind === 'bun' || kind === 'sausage' ? .32 : .56) / .04) * .04
        });
        add(need, x, 0, true);
        for (let i = 0; i < front - 1; i++) add(pool[Math.floor(rand() * pool.length)], others[(i + wave) % 2], 0);
        for (let i = 0; i < cfg.tails; i++) add(pool[Math.floor(rand() * pool.length)], others[i], 132);
        nextSpawn = (LAND - SPAWN_Y) / cfg.speed + cfg.recovery;
      }
      function steerDemo() {
        const target = items.find(i => i.status === 'fall' && i.goal && i.waveStep === step && i.y < LAND);
        if (target) {
          const previousTail = items.some(i => i.status === 'fall' && i.wave < target.wave && i.y < LAND);
          if (!previousTail) aimX = target.x;
        }
      }
      function trayPath(dt, frameStart, frameEnd) {
        const path = [{
          t: 0,
          x: playerX
        }];
        if (mode === 'play' && control === 'pointer') {
          for (const sample of pointerSamples) {
            // Keep the last rendered position as the sweep origin. Touch events can
            // arrive with a timestamp older than the last frame; clamp their time,
            // never erase the movement by overwriting path[0].
            const t = clamp((sample.at - frameStart) / (frameEnd - frameStart || 1), 0, 1),
              prior = path[path.length - 1];
            if (t < prior.t) continue;
            if (t === prior.t && sample.x === prior.x) continue;
            path.push({
              t,
              x: sample.x
            });
          }
          pointerSamples = [];
          playerX = path[path.length - 1].x;
          aimX = playerX;
        } else {
          pointerSamples = [];
          if (keys.has('ArrowLeft')) aimX -= dt * KEY_SPEED;
          if (keys.has('ArrowRight')) aimX += dt * KEY_SPEED;
          aimX = clamp(aimX, MIN_X, MAX_X);
          playerX += (aimX - playerX) * Math.min(1, dt * 22);
        }
        path.push({
          t: 1,
          x: playerX
        });
        return path;
      }
      function sweptContact(item, fromY, toY, path, halfWidth, dt) {
        return window.HotdogContact.sweep({
          item,
          fromY,
          toY,
          path,
          dt,
          profile: A.profile(item.kind, A.fallWidth(item.kind), Math.round(item.angle / .04) * .04),
          surface: A.receiver(ingredients),
          scale: PLAYER_SCALE,
          trayY: TRAY,
          innerHalf: 83 * 1.12 * A.assemblyScale * PLAYER_SCALE,
          correct: item.kind === recipe[step],
          wrongHalf: WRONG_HALF,
          depth: CATCH_DEPTH
        });
      }
      function update(dt, frameStart, frameEnd) {
        if (phase === 'playing') time += dt;
        if (phase === 'playing' || phase === 'celebrate') campaignTime += dt;
        phaseTime += dt;
        if (phase === 'playing') plateQueue.update(dt, queueMotion.matches);
        if (phase === 'celebrate' && phaseTime >= CELEBRATION) {
          reset(round + 1);
          return;
        }
        pop = Math.max(0, pop - dt * 3);
        goalFlash = Math.max(0, goalFlash - dt * 2);
        wrongFlash = Math.max(0, wrongFlash - dt * 2.5);
        effects.forEach(e => e.t += dt);
        effects = effects.filter(e => e.t < .65);
        if (phase === 'playing') {
          if (mode === 'demo') steerDemo();
          lastTrayPath = trayPath(dt, frameStart, frameEnd);
          nextSpawn -= dt;
          if (nextSpawn <= 0) spawn();
        } else if (['celebrate', 'complete', 'fail'].includes(phase)) {
          playerX += (195 - playerX) * Math.min(1, dt * 5);
        }
        for (const item of items) {
          if (item.status === 'fall') {
            if (phase !== 'playing') break;
            const prev = item.y;
            item.y += item.vy * dt;
            item.age += dt;
            const halfWidth = item.kind === recipe[step] ? CATCH_HALF : WRONG_HALF;
            const contact = sweptContact(item, prev, item.y, lastTrayPath, halfWidth, dt);
            if (contact) {
              lastContact = {
                ...contact,
                kind: item.kind,
                correct: item.kind === recipe[step],
                halfWidth,
                depth: CATCH_DEPTH
              };
              if (item.kind === recipe[step]) correct(item);else wrong(item);
            } else if (item.y > H + 55) {
              if (item.goal && item.waveStep === step) {
                missed++;
                goalFlash = .6;
              }
              item.status = 'gone';
            }
          } else if (item.status === 'reject') {
            item.age += dt;
            item.vy += dt * 550;
            item.x += dt * item.vx;
            item.y += dt * item.vy;
            item.angle += dt * (item.vx > 0 ? 1 : -1);
            if (item.age > .85) item.status = 'gone';
          }
        }
        items = items.filter(i => i.status !== 'gone');
      }
      function rr(x, y, w, h, r, fill, stroke) {
        c.beginPath();
        c.roundRect(x, y, w, h, r);
        c.fillStyle = fill;
        c.fill();
        if (stroke) {
          c.strokeStyle = stroke;
          c.lineWidth = 1.5;
          c.stroke();
        }
      }
      function checkmark(x, y, s = 1, color = '#718a69') {
        c.save();
        c.translate(x, y);
        c.scale(s, s);
        A.line(c, 'M-6 0 L-1 5 L8 -6', color, 2.6);
        c.restore();
      }
      function heart(x, y, full) {
        c.save();
        c.translate(x, y);
        c.scale(.72, .72);
        const p = new Path2D('M0 7 C-16 -2 -10 -12 -3 -8 Q0 -6 0 -4 Q1 -8 5 -9 C16 -10 15 0 0 7Z');
        c.fillStyle = full ? '#c48678' : '#c9d6d9';
        c.fill(p);
        c.restore();
      }
      function hand(x, y, alpha = 1) {
        c.save();
        c.translate(x, y);
        c.globalAlpha = alpha;
        A.shape(c, 'M-8 8 L-10 -15 C-10 -22 -2 -22 -2 -15 L-1 -2 Q5 -8 9 -2 Q15 -5 18 2 Q25 2 23 10 L21 23 Q15 31 4 26 L-6 22 L-20 7 Q-23 0 -17 -1 Q-13 0 -8 8Z', '#fffaf0', '#899da5', 1.2);
        c.restore();
      }
      function queue() {
        if (phase !== 'playing') return;
        plateQueue.render(c, A);
      }
      function render() {
        c.clearRect(0, 0, W, H);
        if (standbyVisible()) {
          const demo = attract.snapshot(),
            ending = demo.stage === 'finish',
            pose = demo.resultPose;
          if (ending) document.body.dataset.idleSuccess = 'true';else delete document.body.dataset.idleSuccess;
          $('#result').hidden = !ending;
          $('#result-note').hidden = !ending;
          $('#result-note').textContent = ending ? 'Next order…' : '';
          $('#result').style.opacity = pose.reveal;
          $('#result').style.pointerEvents = 'none';
          $('#result').style.transform = 'translateY(' + (1 - pose.reveal) * 7 + 'px)';
          attract.render(c, A);
          return;
        }
        A.background(c, resultPose().y);
        queue();
        const pose = resultPose();
        $('#result').style.opacity = pose.reveal;
        $('#result').style.pointerEvents = pose.reveal === 1 ? 'auto' : 'none';
        $('#result').style.transform = 'translateY(' + (1 - pose.reveal) * 7 + 'px)';
        A.contactShadow(c, playerX, pose.y, pose.scale);
        c.save();
        if (wrongFlash) c.translate(Math.sin(wrongFlash * 35) * wrongFlash * 3, 0);
        A.product(c, playerX, pose.y, ingredients, pose.scale, Math.sin(pop * Math.PI) * 2);
        c.restore();
        c.save();
        c.beginPath();
        c.rect(0, 180, W, H - 180);
        c.clip();
        for (const item of items) if (item.status === 'fall') {
          c.globalAlpha = phase === 'playing' ? 1 : Math.max(0, 1 - phaseTime * 2);
          A.draw(c, item.kind, item.x, item.y, A.fallWidth(item.kind), item.angle);
          c.globalAlpha = 1;
        }
        c.restore();
        for (const item of items) if (item.status === 'reject') {
          c.globalAlpha = clamp((.85 - item.age) * 3, 0, 1);
          A.draw(c, item.kind, item.x, item.y, A.fallWidth(item.kind), item.angle);
          c.globalAlpha = 1;
        }
        for (const e of effects) if (e.kind === 'wrong') {
          c.globalAlpha = 1 - e.t / .65;
          c.save();
          c.translate(e.x, e.y - e.t * 25);
          A.line(c, 'M-5 -5 L5 5 M5 -5 L-5 5', '#b92f28', 2);
          c.restore();
          c.globalAlpha = 1;
        }
        if (phase === 'playing' && round === 1 && time < 3.2 && step < 1) {
          const alpha = Math.min(1, (3.2 - time) / .3);
          c.save();
          c.globalAlpha = alpha * .65;
          A.moveArrow(c);
          c.globalAlpha = alpha;
          c.font = '700 25px FoodHand';
          c.fillStyle = '#fff1cf';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillText('Drag to catch the first ingredient.', 195, 644);
          c.restore();
        }
      }
      function pos(e) {
        const r = canvas.getBoundingClientRect();
        return {
          x: (e.clientX - r.left) / r.width * W,
          y: (e.clientY - r.top) / r.height * H
        };
      }
      function active() {
        return phase === 'playing' && !paused && hostActive && !hidden && focused;
      }
      function samplePointer(e) {
        const now = performance.now(),
          samples = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
        for (const event of [...samples, e]) {
          const x = clamp(pos(event).x, MIN_X, MAX_X),
            stamp = Number(event.timeStamp),
            at = Number.isFinite(stamp) && Math.abs(stamp - now) < 1000 ? stamp : now,
            prior = pointerSamples[pointerSamples.length - 1];
          if (prior && at < prior.at) continue;
          if (prior && at === prior.at && x === prior.x) continue;
          pointerSamples.push({
            at,
            x
          });
        }
        if (pointerSamples.length > 256) pointerSamples.splice(0, pointerSamples.length - 256);
        control = 'pointer';
        aimX = pointerSamples[pointerSamples.length - 1]?.x ?? aimX;
      }
      canvas.addEventListener('pointerdown', e => {
        if (phase === 'idle' && !hostMode && document.body.dataset.assetsReady === 'true') {
          e.preventDefault();
          unlock();
          start();
          canvas.focus({
            preventScroll: true
          });
          return;
        }
        if (!active() || mode === 'demo') return;
        e.preventDefault();
        unlock();
        pointer = e.pointerId;
        samplePointer(e);
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {}
      });
      canvas.addEventListener('pointermove', e => {
        if (!active() || mode === 'demo' || pointer !== e.pointerId && !(pointer === null && e.pointerType === 'mouse' && e.buttons === 0)) return;
        e.preventDefault();
        samplePointer(e);
      });
      canvas.addEventListener('pointerup', e => {
        if (pointer === e.pointerId) {
          if (active()) samplePointer(e);
          pointer = null;
        }
      });
      canvas.addEventListener('pointercancel', e => {
        if (pointer === e.pointerId) stopInput();
      });
      canvas.addEventListener('lostpointercapture', () => pointer = null);
      canvas.addEventListener('keydown', e => {
        if (phase === 'idle' && !hostMode && ['Enter', ' '].includes(e.key) && document.body.dataset.assetsReady === 'true') {
          e.preventDefault();
          unlock();
          start();
        }
      });
      canvas.addEventListener('keydown', e => {
        if (active() && mode === 'play' && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
          e.preventDefault();
          unlock();
          control = 'keyboard';
          pointerSamples = [];
          keys.add(e.key);
        }
      });
      canvas.addEventListener('keyup', e => keys.delete(e.key));
      $('#resume').onclick = () => {
        unlock();
        pause(false);
      };
      $('#retry').onclick = () => {
        unlock();
        reset(round);
      };
      $('#replay').onclick = () => {
        unlock();
        restart();
      };
      let audio = null,
        sound = null,
        voices = new Set(),
        audioEpoch = 0;
      function prepareAudio() {
        if (audio) return;
        try {
          audio = new (window.AudioContext || window.webkitAudioContext)();
          sound = window.HotdogSound.create(audio);
          voices = sound.voices;
        } catch {
          audio = null;
          sound = null;
        }
      }
      prepareAudio();
      function unlock() {
        if (muted) return;
        prepareAudio();
        audio?.resume().catch(() => {});
      }
      function silence() {
        audioEpoch++;
        if (sound) sound.silence();
      }
      function feedback(kind, step = 1) {
        if (!sound || muted || paused || hidden || !hostActive || audio?.state !== 'running') return;
        sound.play(kind, step);
      }
      function previewFeedback(kind, step = 1) {
        if (!sound || muted || hidden || !focused || !standbyVisible() || !previewInView() || !navigator.userActivation?.hasBeenActive) return;
        const epoch = audioEpoch,
          cycle = attract.snapshot().cycles;
        const play = () => {
          const demo = attract.snapshot();
          if (epoch === audioEpoch && !muted && !hidden && focused && standbyVisible() && previewInView() && audio?.state === 'running' && demo.cycles === cycle && demo.step === step) sound.play(kind, step, audio.currentTime, {
            preview: true
          });
        };
        if (audio?.state === 'running') play();else audio?.resume().then(play).catch(() => {});
      }
      $('#sound').onclick = () => {
        muted = !muted;
        playableReplaceMarkup($('#sound'), svg(muted ? 'mute' : 'sound'));
        $('#sound').setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
        $('#sound').setAttribute('aria-pressed', String(muted));
        if (muted) silence();else unlock();
      };
      const handleHostMessage = e => {
        const d = e.data;
        if (!hostMode || e.source !== parent || e.origin !== hostOrigin || !d || d.channel !== 'playable-host' || d.version !== 1 || d.session !== session) return;
        if (d.type === 'init') {
          hostBound = true;
          if (document.body.dataset.assetsReady === 'true') post('ready', {
            capabilities: ['activity-v1']
          });
        }
        if (d.type === 'start' && hostBound) {
          start();
        }
        if (d.type === 'activity' && hostBound) {
          const nextActive = !!d.active,
            returning = started && hostActive && !nextActive;
          if (nextActive !== hostActive) silence();
          hostActive = nextActive;
          if (hostActive) unlock();
          stopInput();
          last = performance.now();
          if (!hostActive) {
            silence();
            if (returning) attract.reset();
          }
          accessible();
          render();
        }
      };
      removeEventListener('message', bufferHostMessage);
      addEventListener('message', handleHostMessage);
      for (const message of earlyHostMessages) handleHostMessage(message);
      earlyHostMessages.length = 0;
      function visibility() {
        hidden = document.hidden;
        stopInput();
        last = performance.now();
        if (hidden) silence();
      }
      document.addEventListener('visibilitychange', visibility);
      addEventListener('pagehide', () => {
        hidden = true;
        stopInput();
        silence();
      });
      addEventListener('pageshow', visibility);
      addEventListener('resize', fit);
      Object.defineProperty(window, 'hotdogState', {
        get: () => ({
          presentation: standbyVisible() ? 'standby' : 'gameplay',
          demo: attract.snapshot(),
          demoQueue: attract.queue(),
          queue: plateQueue.snapshot(),
          phase,
          mode,
          round,
          sourceRound: sourceRound(),
          totalRounds: TOTAL_ROUNDS,
          step,
          lives,
          recipe: [...recipe],
          required: recipe[step] || null,
          ingredients: [...ingredients],
          items: items.map(i => ({
            ...i
          })),
          playerX,
          aimX,
          time,
          phaseTime,
          paused,
          hidden,
          focused,
          hostActive,
          hostBound,
          started,
          activePointer: pointer !== null,
          keys: [...keys],
          totalCaught,
          totalWrong,
          missed,
          nextSpawn,
          muted,
          voices: voices.size,
          campaignTime,
          completedOrders: completedOrders.map(x => ({
            ...x,
            ingredients: [...x.ingredients]
          })),
          level: {
            ...level(),
            recipe: [...recipe]
          },
          transitionRemaining: phase === 'celebrate' ? Math.max(0, CELEBRATION - phaseTime) : null,
          resultPose: resultPose(),
          coins: coins.map(coinFrame),
          control,
          lastTrayPath: lastTrayPath.map(p => ({
            ...p
          })),
          lastContact: lastContact ? {
            ...lastContact
          } : null,
          catchZone: {
            y: LAND,
            correctHalfWidth: CATCH_HALF,
            wrongHalfWidth: WRONG_HALF,
            depth: CATCH_DEPTH,
            visualHalfWidth: PLAYER_HALF,
            scale: PLAYER_SCALE,
            minX: MIN_X,
            maxX: MAX_X
          }
        })
      });
      function previewInView() {
        if (!hostMode || !window.frameElement) return true;
        const r = window.frameElement.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < parent.innerHeight && r.left < parent.innerWidth;
      }
      function frame(now) {
        const focusNow = (hostMode && parent !== window ? parent.document : document).hasFocus();
        if (focusNow !== focused) {
          focused = focusNow;
          stopInput();
          last = now;
          if (!focused) silence();
        }
        const frameStart = last,
          dt = Math.min((now - last) / 1000, .04) || 0;
        last = now;
        if (!hidden) {
          if (standbyVisible()) {
            if (previewInView()) attract.update(dt);
          } else if (focused && !paused && started && hostActive) update(dt, frameStart, now);
        }
        render();
        requestAnimationFrame(frame);
      }
      recipe = makeRecipe();
      accessible();
      fit();
      canvas.setAttribute('aria-busy', 'true');
      Promise.all([A.ready, attract.ready]).then(() => {
        attract.reset();
        document.body.dataset.assetsReady = 'true';
        performance.mark('hotdog-ready');
        canvas.setAttribute('aria-busy', 'false');
        render();
        if (hostBound) post('ready', {
          capabilities: ['activity-v1']
        });
        if (pendingHostStart) start();
      }).catch(error => {
        canvas.setAttribute('aria-busy', 'false');
        canvas.setAttribute('aria-label', 'Unable to load the game. Reload the page to retry.');
        console.error(error);
      });
      requestAnimationFrame(frame);
    })();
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
