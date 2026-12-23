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
const sceneStyles = `html,body{
background:#172a33}
html:not([data-boot="ready"]) #scene,html:not([data-boot="ready"]) #viewport{
opacity:0;pointer-events:none}
#boot-retry{
display:none}
html[data-boot="error"] #boot-retry{
display:block}

/* style.css */
@font-face {
 font-family: "IM Fell English"; src: url("assets/fonts/IMFellEnglish-Regular.woff2") format("woff2"); font-style: normal; font-weight: 400; font-display: block; }

@font-face {
 font-family: "Alegreya"; src: url("assets/fonts/Alegreya-Variable.woff2") format("woff2"); font-style: normal; font-weight: 400 900; font-display: block; }

@font-face {
 font-family: "Cinzel"; src: url("assets/fonts/Cinzel-Variable.woff2") format("woff2"); font-style: normal; font-weight: 400 900; font-display: block; }

:root {

  color-scheme: dark;
  --background: #172a33;
  --ink: #f6e6ca;
  --secondary: #ddc5a1;
  --accent: #d6ad73;
  --accent-ink: #f7dfb6;
  --stroke: #8b7559;
  --paper: #f3ebdd;
  --paper-ink: #362d2b;
  --paper-rule: #cdbea7;
  --wine: #744842;
  --font-display: "IM Fell English", Georgia, "Songti SC", "Noto Serif CJK SC", serif;
  --font-text: "Alegreya", Georgia, "Songti SC", "Noto Serif CJK SC", serif;
  --stage-scale: 1;
}

* {
 box-sizing: border-box; }

html, body {
 margin: 0; width: 100%; height: 100%; overflow: hidden; background: var(--background); }

body, button, input {
 font-family: var(--font-text); }

body {
 color: var(--ink); -webkit-font-smoothing: antialiased; }

button, input {
 -webkit-tap-highlight-color: transparent; }

button {
 touch-action: manipulation; }

button, input {
 font-size: 18px; line-height: 24px; }

button {
 cursor: pointer; }

button:disabled {
 cursor: default; }

[hidden] {
 display: none !important; }

h1, p {
 margin: 0; }

#scene {
 position: fixed; inset: 0; width: 100%; height: 100%; pointer-events: none; }

#viewport {

  position: fixed;
  inset: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  overflow: hidden;
  background: transparent;
}

.stage {

  position: absolute;
  top: 50%; left: 50%;
  width: 390px; height: 598px;
  transform: translate(-50%, -50%) scale(var(--stage-scale));
  transform-origin: center;
  background: transparent;
}

.screen {
 position: absolute; inset: 0; }

.screen-heading {
 position: absolute; top: 30px; left: 30px; right: 30px; text-align: center; }

.label {
 font-size: 18px; line-height: 24px; font-weight: 400; letter-spacing: 2.6px; color: var(--secondary); }

.screen-heading h1 {
 margin-top: 8px; font-family: var(--font-display); font-size: 24px; line-height: 30px; font-weight: 400; letter-spacing: .15px; color: var(--ink); }

.start-screen .screen-heading {
 top: 30px; }

.start-screen .screen-heading .label {
 font-family: "Cinzel", Georgia, serif; font-size: 18px; line-height: 22px; font-weight: 500; letter-spacing: 1.8px; text-transform: uppercase; color: #d9bc84; }

.start-screen .screen-heading h1 {
 margin-top: 0; line-height: 0; }

.title-lettering {
 display: block; width: 284px; height: auto; margin-inline: auto; object-fit: contain; }

.hat {
 position: absolute; top: 190px; left: 75px; width: 240px; height: 200px; pointer-events: none; transform-origin: 50% 82%; }

.intro-caption {
 position: absolute; left: 30px; right: 30px; bottom: 62px; color: var(--ink); font-family: var(--font-text); font-size: 18px; line-height: 24px; font-weight: 600; letter-spacing: .7px; text-align: center; text-shadow: 0 2px 8px rgba(9, 18, 21, .75); pointer-events: none; }

.actions {
 position: absolute; left: 30px; right: 30px; bottom: 50px; display: flex; gap: 12px; }

.action {

  position: relative; isolation: isolate;
  flex: 1; min-width: 0; height: 54px;
  min-height: calc(44px / var(--stage-scale));
  padding: 10px 12px; border: 0; border-radius: 0;
  background: #a77d67; color: #fbf5e9;
  font-weight: 600; letter-spacing: .2px;
  clip-path: polygon(7px 0, calc(100% - 7px) 0, 100% 7px, 100% calc(100% - 7px), calc(100% - 7px) 100%, 7px 100%, 0 calc(100% - 7px), 0 7px);
}

.action::before {
 content: ""; position: absolute; z-index: -1; inset: 1px; background: var(--wine); clip-path: polygon(6px 0, calc(100% - 6px) 0, 100% 6px, 100% calc(100% - 6px), calc(100% - 6px) 100%, 6px 100%, 0 calc(100% - 6px), 0 6px); }

.action.secondary {
 color: var(--paper-ink); background: #cdbea7; }

.action.secondary::before {
 background: var(--paper); }

.action.secondary:focus-visible {
 outline-color: var(--wine); }

.action:active, .back:active {
 opacity: .78; }

button:focus-visible, input:focus-visible {
 outline: 2px solid var(--ink); outline-offset: -4px; }

h1:focus {
 outline: none; }

.back {

  position: absolute; top: 30px; left: 30px;
  display: grid; place-items: center;
  width: max(54px, calc(44px / var(--stage-scale)));
  height: max(54px, calc(44px / var(--stage-scale)));
  margin: 0; padding: 0; border: 1px solid transparent; border-radius: 10px;
  background: transparent; color: var(--ink);
}

.back span {
 position: relative; width: 20px; height: 2px; background: currentColor; }

.back span::before {
 content: ""; position: absolute; left: 0; top: -5px; width: 10px; height: 10px; border-left: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(45deg); }

.name-hat {
 top: 146px; left: 106px; width: 178px; height: 148px; }

.name-field {
 position: absolute; left: 30px; right: 30px; top: 332px; }

.name-field label {
 display: block; margin-bottom: 12px; font-size: 18px; line-height: 24px; font-weight: 400; }

.name-field input {
 display: block; width: 100%; height: 54px; padding: 12px 16px; border: 1px solid #cdbea7; border-radius: 3px; background: var(--paper); color: var(--paper-ink); caret-color: var(--wine); }

.name-field input[aria-invalid="true"] {
 border-color: #efa9a1; }

.error {
 color: #efa9a1; font-size: 18px; line-height: 24px; font-weight: 400; }

.name-field .error {
 margin-top: 10px; }

.progress {
 position: absolute; right: 30px; top: 54px; display: flex; gap: 8px; }

.progress span {
 width: 6px; height: 6px; border-radius: 50%; background: var(--stroke); }

.progress span.done {
 background: var(--secondary); }

.progress span.current {
 background: var(--accent); }

.question-screen::before {
 content: ""; position: absolute; top: 94px; height: calc(134px + var(--answer-count, 4) * 80px); left: 30px; right: 30px; background: var(--paper); border: 1px solid #d2c3ab; border-radius: 3px; box-shadow: 0 10px 24px rgba(9, 18, 21, .16); }

.question-copy {
 position: absolute; top: 116px; left: 50px; right: 50px; height: 88px; padding: 4px 0 16px; border-bottom: 1px solid #cdbea7; color: var(--paper-ink); font-family: var(--font-display); font-size: 24px; line-height: 28px; font-weight: 400; letter-spacing: 0; text-align: left; text-wrap: balance; }

.answers {
 position: absolute; left: 50px; right: 50px; top: 220px; display: grid; grid-template-columns: 1fr; gap: 12px; }

.answer {
 position: relative; isolation: isolate; display: flex; align-items: center; width: calc(100% + 20px); margin-left: -10px; min-height: 68px; padding: 10px 43px 10px 10px; border: 0; border-bottom: 1px solid transparent; border-radius: 3px; color: var(--paper-ink); background: linear-gradient(#d9cdbb, #d9cdbb) center bottom / calc(100% - 20px) 1px no-repeat; font-size: 18px; line-height: 24px; font-weight: 400; letter-spacing: 0; text-align: left; text-wrap: pretty; }

.answer:last-child {
 background-size: 0 0; }

.answer-surface {
 position: absolute; z-index: -1; pointer-events: none; inset: 3px 0; border: 1px solid rgba(158, 126, 77, .46); border-radius: 3px; background: linear-gradient(180deg, rgba(255, 250, 239, .82), rgba(226, 208, 175, .28)); box-shadow: inset 0 1px rgba(255, 255, 255, .65), inset 0 -1px rgba(124, 94, 54, .08); opacity: 0; transition: opacity 160ms ease-out, border-color 180ms ease-out; }

.answer::after {
 content: ""; position: absolute; right: 11px; top: calc(50% - 9px); width: 18px; height: 18px; border: 1px solid #bca78c; border-radius: 50%; transition: background-color 160ms ease-out, border-color 160ms ease-out, box-shadow 200ms ease-out; }

.answer::before {
 content: ""; position: absolute; z-index: 1; right: 17px; top: calc(50% - 6px); width: 6px; height: 10px; border-right: 1.5px solid #fff4dc; border-bottom: 1.5px solid #fff4dc; transform: rotate(45deg); opacity: 0; }

.answer[aria-pressed="true"] {
 color: #47372b; background-size: 0 0; }

.answer[aria-pressed="true"] .answer-surface {
 opacity: 1; border-color: rgba(158, 126, 77, .78); }

.answer[aria-pressed="true"]::after {
 border-color: #9b7744; background-color: #765639; box-shadow: 0 0 0 2px var(--paper), 0 0 0 3px #c9b080; }

.answer[aria-pressed="true"]::before {
 opacity: 1; }

.answer.is-confirming::before {
 animation: answer-check 220ms cubic-bezier(.2, .7, .25, 1) both; }

@keyframes answer-check {
 from {
 opacity: 0; clip-path: inset(0 0 100% 0); }
 35% {
 opacity: 1; }
 to {
 opacity: 1; clip-path: inset(0); }
 }

.answer:focus-visible, .name-field input:focus-visible {
 outline-color: var(--wine); outline-offset: 2px; }

.answer:not(:disabled):active .answer-surface {
 opacity: .8; border-color: rgba(158, 126, 77, .65); }

@media (hover: hover) {
 .answer:not(:disabled):not([aria-pressed="true"]):hover {
 background-size: 0 0; }
 .answer:not(:disabled):not([aria-pressed="true"]):hover .answer-surface {
 opacity: .55; }
 .answer:not(:disabled):hover::after {
 border-color: #a28a64; }
 .action:not(:disabled):hover {
 filter: brightness(1.06); }
 }

.result-card {
 position: absolute; inset: 0; width: 390px; height: 598px; pointer-events: none; }

.export-error {
 position: absolute; top: 338px; left: 30px; right: 30px; padding: 8px; background: #172a33; text-align: center; }

.export-error:empty {
 display: none; }

.sr-only {
 position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }

@media (prefers-reduced-motion: reduce) {
 .hat {
 animation: none; }
 .answer-surface, .answer::after {
 transition: none; }
 .answer.is-confirming::before {
 animation: none; }
 }


/* Reveal the decoded composition as one layer, never a sequence of assets. */
.start-screen .screen-heading h1 {
 font-family: var(--font-text); }

#scene, #viewport {
 transition: opacity 160ms ease-out; }

html:not([data-boot="ready"]) .hat {
 animation-play-state: paused; }

#boot-retry {
 position: fixed; z-index: 5; left: calc(50% - 27px); top: calc(50% - 27px); width: 54px; height: 54px; padding: 12px; border: 1px solid #8b7559; border-radius: 50%; background: #172a33; color: #f6e6ca; }

@media (prefers-reduced-motion: reduce) {
 #scene, #viewport {
 transition: none; }
 }

`;
const sceneMarkup = `<button id="boot-retry" type="button" aria-label="Reload artwork" onclick="location.reload()"><svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 6M20 4v7h-7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
  <canvas id="scene" aria-hidden="true"></canvas>
  <main id="viewport" inert>
    <article id="stage" class="stage" aria-label="The Sorting Hat">
      <section id="start-screen" class="screen start-screen" aria-labelledby="start-title">
        <header class="screen-heading">
          <p class="label">Hogwarts</p>
          <h1 id="start-title" tabindex="-1"><span class="sr-only">The Sorting Hat</span><img class="title-lettering" src="assets/title-lettering-v3.webp" width="852" height="284" alt="" aria-hidden="true" fetchpriority="high"></h1>
        </header>
        <canvas id="start-hat" class="hat" width="460" height="384" role="img" aria-label="An illustrated sorting hat"></canvas>
        <p class="intro-caption">Start Sorting</p>
      </section>

      <section id="question-screen" class="screen question-screen" aria-labelledby="question-title" hidden>
        <button id="question-back" class="back" type="button" aria-label="Previous question"><span aria-hidden="true"></span></button>
        <div id="question-progress" class="progress" role="img"></div>
        <h1 id="question-title" class="question-copy" tabindex="-1"></h1>
        <div id="answers" class="answers"></div>
      </section>

      <section id="result-screen" class="screen result-screen" aria-labelledby="result-house" hidden>
        <canvas id="result-card" class="result-card" width="780" height="1196" aria-hidden="true"></canvas>
        <header class="sr-only">
          <p id="result-name"></p>
          <h1 id="result-house" tabindex="-1"></h1>
          <p id="result-art-description"></p>
          <div id="result-profile" role="group" aria-label="Your character · share of choices"></div>
        </header>
        <p id="export-error" class="error export-error" role="alert"></p>
        <div class="actions">
          <button id="save-button" class="action" type="button">Save Card</button>
          <button id="again-button" class="action secondary" type="button">Try Again</button>
        </div>
      </section>
    </article>
  </main>`;
const labelKeys = {
  "Previous question": "LABEL_1",
  "Try Again": "LABEL_2",
  "Save Card": "LABEL_3",
  "Your character · share of choices": "LABEL_4",
  "Start Sorting": "LABEL_5",
  "An illustrated sorting hat": "LABEL_6",
  "Hogwarts": "LABEL_7",
  "Reload artwork": "LABEL_8",
  "The Sorting Hat": "GAME_TITLE"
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
    "data-boot": "loading",
    "lang": "en"
  })) document.documentElement.setAttribute(key, value);
  for (const [key, value] of Object.entries({})) document.body.setAttribute(key, value);
  document.title = textSettings.GAME_TITLE || "The Sorting Hat";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);

  // scene
  (function install_scene() {
    setTimeout(() => {
      if (!window.SortingGame && document.documentElement.dataset.boot === "loading") document.documentElement.dataset.boot = "error";
    }, 15000);
  })();

  // host-start.js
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
          phase: handlers.phase()
        }, win.location.origin);
      }
      function receive(event) {
        const message = event.data;
        if (event.source !== win.parent || event.origin !== win.location.origin || !message || typeof message !== 'object' || Array.isArray(message) || message.channel !== 'playable-host' || message.version !== 1 || message.session !== session) return;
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

  // data.js
  (function install_data_js() {
    const unusedExports = {};
    // Original fan-made story-choice game. The six question and option IDs match
    // docs/six-question-proposal.json. Names never affect the result.
    (function (root) {
      'use strict';

      const data = {
        "purpose": "An original fan-made story-choice game. Not an official sorting test or a validated personality assessment.",
        "traits": {
          "G": {
            "name": "courage",
            "detail": "You step forward even when the path feels uncertain.",
            "secondary": "You also find courage to take the first step."
          },
          "R": {
            "name": "curiosity",
            "detail": "You look for understanding before choosing your next step.",
            "secondary": "You also like to understand the why."
          },
          "H": {
            "name": "care",
            "detail": "You build trust by making room for others.",
            "secondary": "You also make room for other people."
          },
          "S": {
            "name": "purpose",
            "detail": "You set clear goals and find a practical way forward.",
            "secondary": "You also keep your goals in sight."
          }
        },
        "tieBreak": {
          "id": "tie",
          "question": "A final challenge awaits. Where would you begin?",
          "options": [{
            "id": "tie_G",
            "text": "Take the first careful step.",
            "house": "G",
            "points": 1
          }, {
            "id": "tie_R",
            "text": "Look for a hidden pattern.",
            "house": "R",
            "points": 1
          }, {
            "id": "tie_H",
            "text": "Make sure everyone can take part.",
            "house": "H",
            "points": 1
          }, {
            "id": "tie_S",
            "text": "Choose a clear goal and plan.",
            "house": "S",
            "points": 1
          }]
        },
        "questions": [{
          "id": "q1",
          "question": "A group spell fails. What do you try first?",
          "options": [{
            "id": "q1_1",
            "text": "Study where the pattern broke.",
            "house": "R",
            "points": 1
          }, {
            "id": "q1_2",
            "text": "Bring everyone together for another try.",
            "house": "H",
            "points": 1
          }, {
            "id": "q1_3",
            "text": "Assign roles and build a new plan.",
            "house": "S",
            "points": 1
          }, {
            "id": "q1_4",
            "text": "Volunteer to test the next attempt.",
            "house": "G",
            "points": 1
          }]
        }, {
          "id": "q2",
          "question": "A classmate is blamed unfairly. What do you do?",
          "options": [{
            "id": "q2_1",
            "text": "Speak up, even if I stand alone.",
            "house": "G",
            "points": 1
          }, {
            "id": "q2_2",
            "text": "Find the facts that clear their name.",
            "house": "R",
            "points": 1
          }, {
            "id": "q2_3",
            "text": "Stay with them and help them be heard.",
            "house": "H",
            "points": 1
          }, {
            "id": "q2_4",
            "text": "Persuade someone who can change the decision.",
            "house": "S",
            "points": 1
          }]
        }, {
          "id": "q3",
          "question": "Your team has one evening to prepare. You…",
          "options": [{
            "id": "q3_1",
            "text": "Make sure nobody carries the work alone.",
            "house": "H",
            "points": 1
          }, {
            "id": "q3_2",
            "text": "Set priorities and agree on clear roles.",
            "house": "S",
            "points": 1
          }, {
            "id": "q3_3",
            "text": "Take on a task we have never tried.",
            "house": "G",
            "points": 1
          }, {
            "id": "q3_4",
            "text": "Work out the unfamiliar parts.",
            "house": "R",
            "points": 1
          }]
        }, {
          "id": "q4",
          "question": "You find an unfamiliar enchanted door. You…",
          "options": [{
            "id": "q4_1",
            "text": "Work out how opening it could help our quest.",
            "house": "S",
            "points": 1
          }, {
            "id": "q4_2",
            "text": "Take the first safe step into the unknown.",
            "house": "G",
            "points": 1
          }, {
            "id": "q4_3",
            "text": "Study the markings before touching it.",
            "house": "R",
            "points": 1
          }, {
            "id": "q4_4",
            "text": "Bring a friend and explore together.",
            "house": "H",
            "points": 1
          }]
        }, {
          "id": "q5",
          "question": "Your first attempt at a new charm fails. You…",
          "options": [{
            "id": "q5_1",
            "text": "Change one thing and test it again.",
            "house": "R",
            "points": 1
          }, {
            "id": "q5_2",
            "text": "Try once more, despite feeling unsure.",
            "house": "G",
            "points": 1
          }, {
            "id": "q5_3",
            "text": "Ask someone to practice with me.",
            "house": "H",
            "points": 1
          }, {
            "id": "q5_4",
            "text": "Find a different route to the same goal.",
            "house": "S",
            "points": 1
          }]
        }, {
          "id": "q6",
          "question": "What would make a school year feel meaningful?",
          "options": [{
            "id": "q6_1",
            "text": "Doing something I once feared.",
            "house": "G",
            "points": 1
          }, {
            "id": "q6_2",
            "text": "Building friendships I can rely on.",
            "house": "H",
            "points": 1
          }, {
            "id": "q6_3",
            "text": "Reaching a goal I chose for myself.",
            "house": "S",
            "points": 1
          }, {
            "id": "q6_4",
            "text": "Understanding something that puzzled me.",
            "house": "R",
            "points": 1
          }]
        }],
        "houses": {
          "G": {
            "name": "Gryffindor",
            "image": "assets/gryffindor.webp"
          },
          "R": {
            "name": "Ravenclaw",
            "image": "assets/ravenclaw.webp"
          },
          "H": {
            "name": "Hufflepuff",
            "image": "assets/hufflepuff.webp"
          },
          "S": {
            "name": "Slytherin",
            "image": "assets/slytherin.webp"
          }
        }
      };
      function freeze(value) {
        if (value && typeof value === 'object') {
          Object.values(value).forEach(freeze);
          Object.freeze(value);
        }
        return value;
      }
      freeze(data);
      if ('undefined' === 'object' && unusedExports.value) unusedExports.value = data;else root.SortingData = data;
    })(typeof globalThis !== 'undefined' ? globalThis : this);
  })();

  // core.js
  (function install_core_js() {
    const unusedExports = {};
    (function (root, factory) {
      'use strict';

      const api = factory();
      if ('undefined' === 'object' && unusedExports.value) unusedExports.value = api;else root.SortingCore = api;
    })(typeof globalThis !== 'undefined' ? globalThis : this, function () {
      'use strict';

      const HOUSE_IDS = Object.freeze(['G', 'R', 'H', 'S']);
      const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, {
        granularity: 'grapheme'
      }) : null;
      function graphemes(value) {
        const text = String(value == null ? '' : value);
        if (segmenter) return Array.from(segmenter.segment(text), part => part.segment);
        // Modern browsers use Intl.Segmenter. This fallback also keeps combining
        // marks, emoji modifiers, ZWJ sequences and flag pairs in the same cluster.
        const output = [];
        let joinNext = false;
        let regionalCount = 0;
        for (const char of Array.from(text)) {
          const regional = /[\u{1F1E6}-\u{1F1FF}]/u.test(char);
          const extension = /[\p{Mark}\uFE0E\uFE0F\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]/u.test(char);
          if (output.length && (joinNext || extension || char === '\u200d' || regional && regionalCount % 2 === 1)) output[output.length - 1] += char;else output.push(char);
          joinNext = char === '\u200d';
          regionalCount = regional ? regionalCount + 1 : 0;
        }
        return output;
      }
      function sanitizeNickname(value, trim) {
        const clean = String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, '');
        const name = trim ? clean.trim() : clean;
        return graphemes(name).slice(0, 16).join('');
      }
      function resolveOption(questions, answer) {
        if (!answer || typeof answer.questionId !== 'string' || typeof answer.optionId !== 'string') throw new Error('Invalid answer.');
        const question = questions.find(item => item.id === answer.questionId);
        const option = question && question.options.find(item => item.id === answer.optionId);
        if (!option || !HOUSE_IDS.includes(option.house)) throw new Error('Unknown answer.');
        return option;
      }
      function recordAnswer(questions, answers, questionIndex, optionId) {
        if (!Number.isInteger(questionIndex) || questionIndex < 0 || questionIndex >= questions.length || questionIndex > answers.length) throw new Error('Invalid question index.');
        const answer = {
          questionId: questions[questionIndex].id,
          optionId
        };
        resolveOption(questions, answer);
        // Re-answering a previous question intentionally drops every later answer.
        return answers.slice(0, questionIndex).concat(answer);
      }
      function scoreAnswers(questions, answers) {
        const scores = {
          G: 0,
          R: 0,
          H: 0,
          S: 0
        };
        const seen = new Set();
        for (const answer of answers) {
          if (seen.has(answer.questionId)) throw new Error('Duplicate answer.');
          seen.add(answer.questionId);
          const option = resolveOption(questions, answer);
          scores[option.house] += 1;
        }
        return scores;
      }
      function leadingHouses(questions, answers) {
        const scores = scoreAnswers(questions, answers);
        if (!answers.length) return [];
        const maximum = Math.max(...Object.values(scores));
        return HOUSE_IDS.filter(id => scores[id] === maximum);
      }
      function chooseHouse(questions, answers) {
        const leaders = leadingHouses(questions, answers);
        // A tied round needs the player's additional choice. Neither the most
        // recent answer nor the display order silently decides their house.
        return leaders.length === 1 ? leaders[0] : null;
      }

      // Presentation only: IDs and scoring stay attached to the original option.
      function shuffledOptions(options, random = Math.random) {
        const shuffled = options.slice();
        for (let index = shuffled.length - 1; index > 0; index -= 1) {
          const swap = Math.floor(random() * (index + 1));
          [shuffled[index], shuffled[swap]] = [shuffled[swap], shuffled[index]];
        }
        return shuffled;
      }
      function choiceTraits(questions, answers) {
        const scores = scoreAnswers(questions, answers);
        const recent = {};
        answers.forEach((answer, index) => {
          recent[resolveOption(questions, answer).house] = index;
        });
        const ranked = HOUSE_IDS.filter(id => scores[id] > 0).sort((a, b) => scores[b] - scores[a] || recent[b] - recent[a]);
        if (!ranked.length) return {
          primary: null,
          secondary: null,
          tied: []
        };
        return {
          primary: ranked[0],
          secondary: ranked[1] || null,
          tied: ranked.filter(id => scores[id] === scores[ranked[0]])
        };
      }
      function traitComposition(questions, answers) {
        const scores = scoreAnswers(questions, answers);
        const total = HOUSE_IDS.reduce((sum, house) => sum + scores[house], 0);
        const composition = HOUSE_IDS.map(house => ({
          house,
          count: scores[house],
          total,
          percent: total ? Math.floor(scores[house] * 100 / total) : 0
        }));
        if (!total) return composition;

        // Largest remainders make the displayed integers add to 100 without
        // boosting the selected house. Equal remainders prefer the larger count,
        // then the fixed display order; an unchosen component stays at zero.
        const remaining = 100 - composition.reduce((sum, part) => sum + part.percent, 0);
        const ranked = composition.filter(part => part.count > 0).slice().sort((a, b) => b.count * 100 % total - a.count * 100 % total || b.count - a.count || HOUSE_IDS.indexOf(a.house) - HOUSE_IDS.indexOf(b.house));
        for (let index = 0; index < remaining; index += 1) ranked[index].percent += 1;
        return composition;
      }
      return Object.freeze({
        HOUSE_IDS,
        graphemes,
        sanitizeNickname,
        resolveOption,
        recordAnswer,
        scoreAnswers,
        leadingHouses,
        chooseHouse,
        shuffledOptions,
        choiceTraits,
        traitComposition
      });
    });
  })();

  // profile.js
  (function install_profile_js() {
    (() => {
      'use strict';

      const DEFAULT_NAME = "Player";
      let profile = {
        nickname: DEFAULT_NAME,
        avatarUrl: ''
      };
      let avatar = null;
      let generation = 0;
      let pending = Promise.resolve(null);
      let cancelAvatar = () => {};
      const listeners = new Set();
      function safeAvatarUrl(value) {
        if (typeof value !== 'string' || value.length > 2000000) return '';
        if (/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(value)) return value;
        try {
          const url = new URL(value, location.href);
          if (url.username || url.password || !value.trim()) return '';
          if (url.protocol === 'https:' || url.protocol === 'http:' && url.origin === location.origin) return url.href;
        } catch (_) {}
        return '';
      }
      function loadAvatar(url) {
        return new Promise(resolve => {
          const image = new Image();
          let settled = false;
          const timer = setTimeout(() => finish(null), 6000);
          function finish(result) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            image.onload = image.onerror = null;
            if (!result) image.removeAttribute('src');
            resolve(result);
          }
          cancelAvatar = () => finish(null);
          image.crossOrigin = 'anonymous';
          image.referrerPolicy = 'no-referrer';
          image.decoding = 'async';
          image.onload = () => {
            if (!image.naturalWidth || !image.naturalHeight) return finish(null);
            // Probe before admitting the image to either display or export canvas.
            // A CORS or decode failure keeps the same neutral placeholder on both.
            try {
              const probe = document.createElement('canvas');
              probe.width = probe.height = 1;
              const context = probe.getContext('2d');
              context.drawImage(image, 0, 0, 1, 1);
              context.getImageData(0, 0, 1, 1);
              finish(image);
            } catch (_) {
              finish(null);
            }
          };
          image.onerror = () => finish(null);
          image.src = url;
        });
      }
      function notify() {
        for (const listener of listeners) listener();
      }
      function setProfile(value) {
        cancelAvatar();
        cancelAvatar = () => {};
        const input = value && typeof value === 'object' ? value : {};
        const nickname = typeof input.nickname === 'string' ? input.nickname.replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, '').trim() : '';
        const avatarUrl = safeAvatarUrl(input.avatarUrl);
        profile = {
          nickname: nickname || DEFAULT_NAME,
          avatarUrl
        };
        avatar = null;
        const current = ++generation;
        pending = avatarUrl ? loadAvatar(avatarUrl) : Promise.resolve(null);
        notify();
        pending.then(image => {
          if (current !== generation) return;
          avatar = image;
          notify();
        });
        return getProfile();
      }
      function getProfile() {
        return {
          ...profile
        };
      }
      function snapshot() {
        return {
          ...profile,
          avatar,
          generation
        };
      }
      async function ready() {
        let current;
        do {
          current = generation;
          await pending;
        } while (current !== generation);
        return snapshot();
      }
      window.PlayableProfile = Object.freeze({
        setProfile,
        getProfile
      });
      // Local renderer integration; host callers only need PlayableProfile.
      window.SortingProfileView = Object.freeze({
        snapshot,
        ready,
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        }
      });
      addEventListener('message', event => {
        if (window.parent === window || event.source !== window.parent || event.origin !== location.origin || event.origin === 'null') return;
        const message = event.data;
        if (message && message.type === 'playable:profile' && message.version === 1) setProfile(message.profile);
      });
      setProfile(window.__PLAYABLE_PROFILE__);
      if (window.parent !== window && location.origin !== 'null') {
        window.parent.postMessage({
          type: 'playable:profile-ready',
          version: 1,
          gameId: '07'
        }, location.origin);
      }
    })();
  })();

  // app.js
  (function install_app_js() {
    (() => {
      'use strict';

      const data = window.SortingData;
      const core = window.SortingCore;
      const $ = id => document.getElementById(id);
      const state = {
        screen: 'start',
        nickname: window.PlayableProfile.getProfile().nickname,
        answers: [],
        questionIndex: 0,
        house: null
      };
      let roundQuestions = data.questions;
      const screens = ['start', 'question', 'result'];
      const hatPath = 'assets/hat.webp';
      const titlePath = 'assets/title-lettering-v3.webp';
      const profileView = window.SortingProfileView;
      const imageCache = new Map();
      const artCache = new Map();
      const optionOrders = new Map();
      const CARD = Object.freeze({
        width: 390,
        height: 598,
        outputScale: 2,
        nameY: 38,
        nameLineHeight: 24,
        nameWidth: 302,
        titleGap: 8
      });
      const TRAIT_LABELS = Object.freeze({
        G: 'Courage',
        R: 'Wisdom',
        H: 'Loyalty',
        S: 'Ambition'
      });
      const HOUSE_COLORS = Object.freeze({
        G: '#954b43',
        R: '#496a82',
        H: '#8b642f',
        S: '#366352'
      });
      const fontFamily = '"Alegreya", Georgia, "Songti SC", "Noto Serif CJK SC", serif';
      const displayFamily = '"IM Fell English", Georgia, "Songti SC", "Noto Serif CJK SC", serif';
      const sceneImages = {
        start: null,
        empty: null,
        wideStart: null,
        wideEmpty: null
      };
      let textFontsPromise;
      function textFontsReady() {
        if (!textFontsPromise) textFontsPromise = document.fonts ? withDeadline(document.fonts.load('400 24px "IM Fell English"')).catch(() => {}) : Promise.resolve();
        return textFontsPromise;
      }
      function withDeadline(promise, timeoutMs = 10000) {
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Artwork preparation timed out.')), timeoutMs);
          promise.then(value => {
            clearTimeout(timer);
            resolve(value);
          }, error => {
            clearTimeout(timer);
            reject(error);
          });
        });
      }
      function startFontsReady() {
        return document.fonts ? withDeadline(Promise.all([document.fonts.load('600 18px "Alegreya"'), document.fonts.load('500 18px "Cinzel"')])) : Promise.resolve();
      }
      let bootEpoch = 0;
      let compositionReady = false;
      let warming = false;
      const criticalPaths = new Set([hatPath, titlePath, 'assets/tower-room.webp', 'assets/tower-room-wide-study.webp']);
      let screenEpoch = 0;
      let transitionLocked = false;
      let transitionTimer = 0;
      let saving = false;
      let resultFrame = 0;
      const INTRO_DURATION = 1500;
      let introRun = null;
      let pageActive = true;
      let introSettled = false;
      let hostEntryPending = false;
      const hostSession = window.PlayableHostV1(window, {
        phase: () => !compositionReady ? 'loading' : state.screen === 'start' ? introRun?.idle ? 'idle' : 'intro' : state.screen,
        start() {
          hostEntryPending = true;
          cancelIntro();
          enterFromHost();
        }
      });
      function waitingForHost() {
        return hostSession.enabled && !hostSession.requested;
      }
      function enterFromHost() {
        if (!hostEntryPending || !compositionReady || !pageActive) return;
        hostEntryPending = false;
        startRound();
        warmCharacters();
      }
      function cancelIntro() {
        const previous = introRun;
        introRun = null;
        if (previous) previous.animations.forEach(animation => animation.cancel());
      }
      function syncIntroVisibility() {
        if (!introRun) return;
        for (const animation of introRun.animations) {
          if (document.hidden || !pageActive) animation.pause();else animation.play();
        }
      }
      function beginIntro() {
        cancelIntro();
        if (!compositionReady || state.screen !== 'start' || !pageActive) return;
        if (hostEntryPending) {
          enterFromHost();
          return;
        }
        if (waitingForHost() && introSettled) {
          beginIdle();
          return;
        }
        const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
        const hosted = waitingForHost();
        const run = {
          epoch: screenEpoch,
          animations: [],
          completed: false
        };
        introRun = run;
        // One visual clock owns the handoff. No timeout can later restart a round.
        const hatFrames = reduced ? [{
          opacity: 1
        }, {
          opacity: 1
        }] : [{
          offset: 0,
          transform: 'translateY(0) rotate(0deg)',
          opacity: 1
        }, {
          offset: .3,
          transform: 'translateY(-10px) rotate(-3deg)',
          opacity: 1
        }, {
          offset: .55,
          transform: 'translateY(-6px) rotate(3deg)',
          opacity: 1
        }, {
          offset: .76,
          transform: 'translateY(-10px) rotate(0deg)',
          opacity: 1
        }, {
          offset: .88,
          transform: 'translateY(-10px) rotate(0deg)',
          opacity: 1
        }, {
          offset: 1,
          transform: hosted ? 'translateY(-10px) rotate(0deg)' : 'translateY(-15px) rotate(0deg)',
          opacity: hosted ? 1 : 0
        }];
        const hat = $('start-hat').animate(hatFrames, {
          duration: INTRO_DURATION,
          easing: 'ease-in-out',
          fill: 'both'
        });
        run.animations.push(hat);
        if (!reduced) {
          run.animations.push($('start-screen').querySelector('.screen-heading').animate([{
            offset: 0,
            opacity: 1
          }, {
            offset: .88,
            opacity: 1
          }, {
            offset: 1,
            opacity: hosted ? 1 : 0
          }], {
            duration: INTRO_DURATION,
            fill: 'both'
          }));
          // One soft breath makes the autonomous opening visibly active.
          run.animations.push($('start-screen').querySelector('.intro-caption').animate([{
            offset: 0,
            opacity: hosted ? 1 : .5,
            easing: 'ease-in-out'
          }, {
            offset: .42,
            opacity: hosted ? .5 : 1,
            easing: 'ease-in-out'
          }, {
            offset: .88,
            opacity: hosted ? 1 : .5,
            easing: 'ease-in-out'
          }, {
            offset: 1,
            opacity: hosted ? 1 : 0
          }], {
            duration: INTRO_DURATION,
            fill: 'both'
          }));
        }
        syncIntroVisibility();
        hat.finished.then(() => {
          if (introRun !== run || run.completed || run.epoch !== screenEpoch || state.screen !== 'start' || !pageActive) return;
          run.completed = true;
          introSettled = true;
          if (waitingForHost()) beginIdle();else {
            startRound();
            warmCharacters();
          }
        }).catch(() => {}); // Cancellation is expected when leaving or restarting.
      }
      function beginIdle() {
        cancelIntro();
        if (!waitingForHost() || state.screen !== 'start' || !pageActive) return;
        const run = {
          epoch: screenEpoch,
          animations: [],
          completed: true,
          idle: true
        };
        introRun = run;
        if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
          run.animations.push($('start-hat').animate([{
            transform: 'translateY(-10px) rotate(0deg)'
          }, {
            transform: 'translateY(-14px) rotate(1deg)'
          }, {
            transform: 'translateY(-10px) rotate(0deg)'
          }], {
            duration: 2400,
            iterations: Infinity,
            easing: 'ease-in-out'
          }));
        }
        syncIntroVisibility();
      }
      document.addEventListener('visibilitychange', syncIntroVisibility);
      addEventListener('pagehide', () => {
        pageActive = false;
        cancelIntro();
      });
      addEventListener('pageshow', event => {
        pageActive = true;
        if (event.persisted && state.screen === 'start') beginIntro();
      });
      function resizeStage() {
        const viewport = $('viewport');
        const width = viewport.clientWidth;
        const height = Math.min(viewport.clientHeight, window.visualViewport ? window.visualViewport.height : innerHeight);
        const scale = Math.min(1, width / CARD.width, height / CARD.height);
        $('stage').style.setProperty('--stage-scale', String(scale));
        $('stage').style.left = `${width / 2}px`;
        $('stage').style.top = `${height / 2}px`;
        renderScene();
      }
      function activateScreen(name) {
        state.screen = name;
        screenEpoch += 1;
        for (const id of screens) $(`${id}-screen`).hidden = id !== name;
        resizeStage();
        return screenEpoch;
      }
      function loadScene(kind) {
        const paths = {
          start: 'assets/tower-room.webp',
          empty: 'assets/tower-room-empty.webp',
          wideStart: 'assets/tower-room-wide-study.webp',
          wideEmpty: 'assets/tower-room-wide-empty.webp'
        };
        const path = paths[kind];
        return loadImage(path).then(img => {
          sceneImages[kind] = img;
          return img;
        });
      }

      // Cover the viewport with one uniformly scaled room, anchored at the stool's
      // contact point. The portrait 390 x 598 view remains the original composition.
      // Wider assets use a -13 world-pixel offset to align their stool to that point.
      function drawScene(ctx, img, view) {
        const height = CARD.height;
        const width = img.naturalWidth * height / img.naturalHeight;
        const left = (CARD.width - width) / 2;
        const top = img.naturalWidth > img.naturalHeight ? -13 : 0;
        const anchorX = 195;
        const anchorY = 393;
        const scale = Math.max(1, (anchorX - view.x) / (anchorX - left), (view.x + view.width - anchorX) / (left + width - anchorX), (anchorY - view.y) / (anchorY - top), (view.y + view.height - anchorY) / (top + height - anchorY));
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, anchorX + (left - anchorX) * scale, anchorY + (top - anchorY) * scale, width * scale, height * scale);
        // A soft, localized reading area follows the title's world coordinates,
        // even when the background moon moves behind it at another aspect ratio.
        ctx.save();
        ctx.translate(195, 60);
        ctx.scale(140, 45);
        const readingShade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
        readingShade.addColorStop(0, 'rgba(10, 30, 36, .75)');
        readingShade.addColorStop(.45, 'rgba(10, 30, 36, .65)');
        readingShade.addColorStop(.78, 'rgba(10, 30, 36, .28)');
        readingShade.addColorStop(1, 'rgba(10, 30, 36, 0)');
        ctx.fillStyle = readingShade;
        ctx.fillRect(-1, -1, 2, 2);
        ctx.restore();
      }
      function renderScene() {
        const portraitKind = state.screen === 'start' ? 'start' : 'empty';
        const kind = innerWidth > innerHeight ? portraitKind === 'start' ? 'wideStart' : 'wideEmpty' : portraitKind;
        if (compositionReady && !sceneImages[kind]) loadScene(kind).then(renderScene).catch(() => {});
        // Until a wide asset has finished loading, use the matching portrait room;
        // a result never falls back to a background containing the stool.
        const img = sceneImages[kind] || sceneImages[portraitKind] || sceneImages[portraitKind === 'start' ? 'wideStart' : 'wideEmpty'];
        if (!img) return;
        const canvas = $('scene');
        const dpr = Math.min(devicePixelRatio || 1, 3);
        const width = innerWidth;
        const height = innerHeight;
        const rect = $('stage').getBoundingClientRect();
        const scale = rect.width / CARD.width;
        if (!scale) return;
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * rect.left, dpr * rect.top);
        drawScene(ctx, img, {
          x: -rect.left / scale,
          y: -rect.top / scale,
          width: width / scale,
          height: height / scale
        });
        if (state.screen === 'result') drawIntroBackdrop(ctx, {
          x: -rect.left / scale,
          y: -rect.top / scale,
          width: width / scale,
          height: height / scale
        });
      }
      function drawIntroBackdrop(ctx, view) {
        ctx.fillStyle = 'rgba(12, 21, 32, .42)';
        ctx.fillRect(view.x, view.y, view.width, view.height);
        const glow = ctx.createRadialGradient(204, 178, 24, 204, 202, 232);
        glow.addColorStop(0, 'rgba(234, 201, 139, .17)');
        glow.addColorStop(1, 'rgba(234, 201, 139, 0)');
        ctx.fillStyle = glow;
        ctx.fillRect(view.x, view.y, view.width, view.height);
      }
      function loadImage(path) {
        if (imageCache.has(path)) return imageCache.get(path);
        const pending = (async () => {
          for (let attempt = 0; attempt < 2; attempt += 1) {
            try {
              return await imageAttempt(path);
            } catch (error) {
              if (attempt === 1) throw error;
              await new Promise(resolve => setTimeout(resolve, 150));
            }
          }
        })().catch(error => {
          imageCache.delete(path);
          throw error;
        });
        imageCache.set(path, pending);
        return pending;
      }
      function imageAttempt(path) {
        return new Promise((resolve, reject) => {
          const img = new Image();
          let settled = false;
          const timeout = setTimeout(() => finish(new Error('Artwork loading timed out.')), 10000);
          function finish(error) {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            img.onload = null;
            img.onerror = null;
            if (error) {
              img.removeAttribute('src');
              reject(error);
            } else resolve(img);
          }
          img.decoding = 'async';
          img.fetchPriority = criticalPaths.has(path) ? 'high' : 'low';
          img.onload = async () => {
            try {
              if (img.decode) await img.decode();
            } catch (_) {
              // Some browsers reject decode() after a successful load. Actual
              // available pixels, rather than this optional hint, decide success.
            }
            finish(img.naturalWidth > 0 && img.naturalHeight > 0 ? null : new Error('Artwork has no pixels.'));
          };
          img.onerror = () => finish(new Error('Artwork could not be loaded.'));
          img.src = path;
        });
      }
      function paintHat(canvas) {
        return loadImage(hatPath).then(img => {
          const ctx = canvas.getContext('2d');
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          const bounds = [0, 0, img.naturalWidth, img.naturalHeight];
          const scale = Math.min(canvas.width / bounds[2], canvas.height / bounds[3]);
          const width = bounds[2] * scale;
          const height = bounds[3] * scale;
          ctx.drawImage(img, ...bounds, (canvas.width - width) / 2, canvas.height - height, width, height);
        });
      }

      // Crop only at render time. The approved source PNGs are never rewritten.
      // Tight alpha bounds keep differently sized transparent sources the same
      // visible height, without treating square file dimensions as character size.
      function alphaBounds(img, crop) {
        const source = crop || [0, 0, img.naturalWidth, img.naturalHeight];
        const probe = document.createElement('canvas');
        probe.width = source[2];
        probe.height = source[3];
        const ctx = probe.getContext('2d', {
          willReadFrequently: true
        });
        ctx.drawImage(img, ...source, 0, 0, probe.width, probe.height);
        const pixels = ctx.getImageData(0, 0, probe.width, probe.height).data;
        let left = probe.width,
          top = probe.height,
          right = -1,
          bottom = -1;
        for (let y = 0; y < probe.height; y += 1) {
          for (let x = 0; x < probe.width; x += 1) {
            if (pixels[(y * probe.width + x) * 4 + 3] > 16) {
              left = Math.min(left, x);
              right = Math.max(right, x);
              top = Math.min(top, y);
              bottom = Math.max(bottom, y);
            }
          }
        }
        if (right < left) throw new Error('Empty artwork.');
        // Two source pixels retain the antialiased edge around the visible shape.
        left = Math.max(0, left - 2);
        top = Math.max(0, top - 2);
        right = Math.min(probe.width - 1, right + 2);
        bottom = Math.min(probe.height - 1, bottom + 2);
        return [source[0] + left, source[1] + top, right - left + 1, bottom - top + 1];
      }
      function loadCharacter(house) {
        if (artCache.has(house)) return artCache.get(house);
        const descriptor = data.houses[house];
        const pending = loadImage(descriptor.image).then(img => ({
          img,
          bounds: alphaBounds(img, descriptor.crop)
        })).catch(error => {
          artCache.delete(house);
          throw error;
        });
        artCache.set(house, pending);
        return pending;
      }
      function introEase(progress, delay, duration) {
        const t = Math.max(0, Math.min(1, (progress - delay) / duration));
        return 1 - Math.pow(1 - t, 3);
      }
      function introShape(ctx, x, y, width, height, cut = 6) {
        ctx.beginPath();
        ctx.moveTo(x + cut, y);
        ctx.lineTo(x + width, y);
        ctx.lineTo(x + width, y + height - cut);
        ctx.lineTo(x + width - cut, y + height);
        ctx.lineTo(x, y + height);
        ctx.lineTo(x, y + cut);
        ctx.closePath();
      }
      function drawCard(canvas, profile, house, character, composition, background, progress = 1) {
        const ctx = canvas.getContext('2d');
        ctx.setTransform(CARD.outputScale, 0, 0, CARD.outputScale, 0, 0);
        ctx.clearRect(0, 0, CARD.width, CARD.height);
        if (background) {
          const view = {
            x: 0,
            y: 0,
            width: CARD.width,
            height: CARD.height
          };
          drawScene(ctx, background, view);
          drawIntroBackdrop(ctx, view);
        }
        const accent = HOUSE_COLORS[house];
        const cream = '#f4e4c6';

        // The foreground portrait is intentionally framed at the waist: its lower
        // body disappears behind the show-style identity ribbon, never at an edge.
        const hero = introEase(progress, 0, .62);
        if (character) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(40, 88, 310, 246);
          ctx.clip();
          ctx.globalAlpha = hero;
          const bounds = character.bounds;
          const fit = Math.min(270 / bounds[2], 446 / bounds[3]);
          const width = bounds[2] * fit,
            height = bounds[3] * fit;
          const x = (390 - width) / 2 + 9;
          const y = 90 + (1 - hero) * 16;
          ctx.shadowColor = 'rgba(4, 12, 22, .55)';
          ctx.shadowBlur = 18;
          ctx.shadowOffsetY = 5;
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(character.img, ...bounds, x, y, width, height);
          ctx.restore();
        }
        // Two small four-point stars echo the illustrated magic without extra copy.
        ctx.save();
        ctx.globalAlpha = hero;
        ctx.fillStyle = '#d1a264';
        for (const [x, y, radius] of [[59, 143, 7], [330, 239, 5]]) {
          ctx.beginPath();
          ctx.moveTo(x, y - radius);
          ctx.lineTo(x + 2, y - 2);
          ctx.lineTo(x + radius, y);
          ctx.lineTo(x + 2, y + 2);
          ctx.lineTo(x, y + radius);
          ctx.lineTo(x - 2, y + 2);
          ctx.lineTo(x - radius, y);
          ctx.lineTo(x - 2, y - 2);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
        const ribbon = introEase(progress, .13, .48);
        // The nickname belongs to the portrait's lower third, directly above the
        // house ribbon. No detached label box or decorative badge competes with it.
        ctx.save();
        ctx.globalAlpha = ribbon;
        ctx.translate(0, (1 - ribbon) * 10);
        // A compact avatar and name share the existing lower-third position.
        const avatarX = 64,
          avatarY = 267,
          avatarRadius = 16;
        ctx.fillStyle = '#172a33';
        ctx.beginPath();
        ctx.arc(avatarX, avatarY, avatarRadius, 0, Math.PI * 2);
        ctx.fill();
        ctx.save();
        ctx.beginPath();
        ctx.arc(avatarX, avatarY, avatarRadius - 1, 0, Math.PI * 2);
        ctx.clip();
        if (profile.avatar) {
          const image = profile.avatar;
          const side = Math.min(image.naturalWidth, image.naturalHeight);
          ctx.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 48, 251, 32, 32);
        } else {
          ctx.fillStyle = '#cfb992';
          ctx.beginPath();
          ctx.arc(64, 261, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.beginPath();
          ctx.ellipse(64, 278, 10, 10, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
        ctx.strokeStyle = '#d1a264';
        ctx.lineWidth = .8;
        ctx.beginPath();
        ctx.arc(avatarX, avatarY, avatarRadius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.font = '600 24px ' + fontFamily;
        let label = profile.nickname;
        const graphemes = core.graphemes(label);
        while (ctx.measureText(label).width > 250 && graphemes.length) {
          graphemes.pop();
          label = graphemes.join('') + '…';
        }
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = cream;
        ctx.shadowColor = 'rgba(6, 16, 24, .9)';
        ctx.shadowBlur = 5;
        ctx.shadowOffsetY = 1;
        ctx.strokeStyle = 'rgba(8, 22, 31, .85)';
        ctx.lineWidth = 1.25;
        ctx.lineJoin = 'round';
        ctx.strokeText(label, 90, 276);
        ctx.fillText(label, 90, 276);
        ctx.restore();
        canvas.dataset.nameplate = JSON.stringify({
          kind: 'avatar-lower-third',
          x: 48,
          y: 251,
          width: 292,
          height: 32,
          nickname: profile.nickname,
          label,
          avatar: profile.avatar ? 'ready' : 'placeholder'
        });
        ctx.save();
        ctx.globalAlpha = ribbon;
        ctx.translate(195, 314 + (1 - ribbon) * 10);
        ctx.rotate(-.02);
        ctx.fillStyle = '#111d2a';
        introShape(ctx, -159, -19, 322, 46);
        ctx.fill();
        ctx.fillStyle = accent;
        introShape(ctx, -161, -23, 322, 46);
        ctx.fill();
        ctx.strokeStyle = '#d1a264';
        ctx.lineWidth = .8;
        ctx.stroke();
        ctx.font = `400 24px ${displayFamily}`;
        ctx.fillStyle = cream;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(data.houses[house].name, 0, 0);
        ctx.restore();
        composition.forEach((item, index) => {
          const reveal = introEase(progress, .3 + index * .07, .36);
          const x = 30 + index % 2 * 174;
          const y = 350 + Math.floor(index / 2) * 66;
          const strongest = item.house === house;
          ctx.save();
          ctx.globalAlpha = reveal;
          ctx.translate(0, (1 - reveal) * 9);
          ctx.fillStyle = strongest ? cream : 'rgba(22, 37, 49, .96)';
          introShape(ctx, x, y, 156, 58, 4);
          ctx.fill();
          ctx.textBaseline = 'alphabetic';
          ctx.textAlign = 'left';
          ctx.font = `400 18px ${fontFamily}`;
          ctx.fillStyle = strongest ? '#30282a' : cream;
          ctx.fillText(TRAIT_LABELS[item.house], x + 12, y + 32);
          ctx.textAlign = 'right';
          ctx.font = `500 28px ${fontFamily}`;
          ctx.fillStyle = strongest ? accent : cream;
          ctx.fillText(`${item.percent}%`, x + 144, y + 32);
          ctx.fillStyle = strongest ? '#d6c6ab' : '#43505b';
          ctx.fillRect(x + 12, y + 44, 132, 4);
          ctx.fillStyle = strongest ? accent : '#d1a264';
          ctx.fillRect(x + 12, y + 44, 132 * item.count / Math.max(1, item.total), 4);
          ctx.restore();
        });
        canvas.dataset.composition = JSON.stringify(composition);
        canvas.dataset.reveal = progress >= 1 ? 'complete' : 'running';
        return canvas;
      }
      function revealResult(house, character, composition, epoch) {
        cancelAnimationFrame(resultFrame);
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
          drawCard($('result-card'), profileView.snapshot(), house, character, composition);
          return;
        }
        const started = performance.now();
        function frame(now) {
          if (state.screen !== 'result' || screenEpoch !== epoch) return;
          const progress = Math.min(1, (now - started) / 760);
          drawCard($('result-card'), profileView.snapshot(), house, character, composition, null, progress);
          if (progress < 1) resultFrame = requestAnimationFrame(frame);
        }
        resultFrame = requestAnimationFrame(frame);
      }
      function setQuestionLock(locked) {
        transitionLocked = locked;
        $('question-back').disabled = locked;
        for (const button of $('answers').querySelectorAll('button')) button.disabled = locked;
      }
      function resetRound() {
        cancelIntro();
        introSettled = false;
        cancelAnimationFrame(resultFrame);
        clearTimeout(transitionTimer);
        transitionTimer = 0;
        roundQuestions = data.questions;
        state.answers = [];
        state.questionIndex = 0;
        state.house = null;
        optionOrders.clear();
        setQuestionLock(false);
        $('export-error').textContent = '';
        $('result-name').textContent = '';
        $('result-house').textContent = '';
        $('result-art-description').textContent = '';
        $('result-profile').textContent = '';
        const canvas = $('result-card');
        canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
      }
      function showStart() {
        resetRound();
        activateScreen('start');
        $('start-title').focus({
          preventScroll: true
        });
        beginIntro();
      }
      function startRound() {
        resetRound();
        showQuestion();
      }
      function showQuestion() {
        const question = roundQuestions[state.questionIndex];
        activateScreen('question');
        $('question-screen').style.setProperty('--answer-count', String(question.options.length));
        $('question-title').textContent = question.question;
        $('question-back').hidden = state.questionIndex === 0;
        $('question-back').setAttribute('aria-label', 'Previous question');
        const progress = $('question-progress');
        progress.replaceChildren();
        progress.setAttribute('aria-label', `Question ${state.questionIndex + 1} of ${roundQuestions.length}`);
        roundQuestions.forEach((_, index) => {
          const dot = document.createElement('span');
          dot.className = index < state.questionIndex ? 'done' : index === state.questionIndex ? 'current' : '';
          progress.append(dot);
        });
        const answers = $('answers');
        answers.replaceChildren();
        const previous = state.answers[state.questionIndex];
        const cachedOrder = optionOrders.get(question.id);
        // Going back keeps the same order unless a changed answer produces a
        // different set of tied leaders and therefore different final options.
        if (!cachedOrder || cachedOrder.length !== question.options.length || cachedOrder.some(option => !question.options.some(current => current.id === option.id))) {
          optionOrders.set(question.id, core.shuffledOptions(question.options));
        }
        for (const option of optionOrders.get(question.id)) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'answer';
          button.dataset.optionId = option.id;
          button.textContent = option.text;
          const surface = document.createElement('span');
          surface.className = 'answer-surface';
          surface.setAttribute('aria-hidden', 'true');
          button.append(surface);
          button.setAttribute('aria-pressed', String(Boolean(previous && previous.optionId === option.id)));
          button.addEventListener('click', event => selectAnswer(option.id, event));
          answers.append(button);
        }
        setQuestionLock(transitionLocked);
        $('question-title').focus({
          preventScroll: true
        });
      }
      function selectAnswer(optionId, event) {
        if (state.screen !== 'question' || transitionLocked || event && event.detail > 1) return;
        const question = roundQuestions[state.questionIndex];
        // A detached button from a previous screen must never submit into a new
        // question. Option IDs are stable and unique across the whole round.
        if (!question.options.some(option => option.id === optionId)) return;
        const epoch = screenEpoch;
        const questionIndex = state.questionIndex;
        setQuestionLock(true);
        for (const button of $('answers').querySelectorAll('button')) {
          const selected = button.dataset.optionId === optionId;
          button.setAttribute('aria-pressed', String(selected));
          button.classList.toggle('is-confirming', selected);
        }
        state.answers = core.recordAnswer(roundQuestions, state.answers, state.questionIndex, optionId);
        if (state.questionIndex < data.questions.length) {
          roundQuestions = data.questions;
          if (state.answers.length === data.questions.length) {
            const leaders = core.leadingHouses(data.questions, state.answers);
            if (leaders.length > 1) roundQuestions = data.questions.concat({
              ...data.tieBreak,
              options: data.tieBreak.options.filter(option => leaders.includes(option.house))
            });
          }
        }
        // Let the chosen seal finish before changing the page. Keep the same
        // confirmation without motion when the user prefers reduced animation.
        const confirmationMs = matchMedia('(prefers-reduced-motion: reduce)').matches ? 280 : 420;
        clearTimeout(transitionTimer);
        transitionTimer = setTimeout(() => {
          if (state.screen !== 'question' || screenEpoch !== epoch || state.questionIndex !== questionIndex) return;
          transitionTimer = 0;
          setQuestionLock(false);
          if (state.questionIndex === roundQuestions.length - 1) {
            showResult();
          } else {
            state.questionIndex += 1;
            showQuestion();
          }
        }, confirmationMs);
      }
      function showResult() {
        state.house = core.chooseHouse(roundQuestions, state.answers);
        if (!state.house || state.answers.length !== roundQuestions.length) {
          state.house = null;
          // Keep an unresolved round on its outstanding question. A result is
          // shown only when one house has a strictly higher raw score.
          state.questionIndex = Math.min(state.answers.length, roundQuestions.length - 1);
          showQuestion();
          return;
        }
        const epoch = activateScreen('result');
        const house = state.house;
        const composition = core.traitComposition(roundQuestions, state.answers);
        $('result-name').textContent = state.nickname;
        $('result-house').textContent = data.houses[house].name;
        $('result-art-description').textContent = 'An original illustrated wizard-school student.';
        $('result-profile').replaceChildren();
        for (const item of composition) {
          const component = document.createElement('div');
          component.setAttribute('role', 'progressbar');
          component.setAttribute('aria-label', TRAIT_LABELS[item.house]);
          component.setAttribute('aria-valuemin', '0');
          component.setAttribute('aria-valuemax', '100');
          component.setAttribute('aria-valuenow', String(item.percent));
          component.setAttribute('aria-valuetext', `${item.percent} percent, ${item.count} of ${item.total} choices`);
          $('result-profile').append(component);
        }
        $('export-error').textContent = '';
        $('result-card').setAttribute('aria-busy', 'true');
        $('result-card').dataset.portrait = 'loading';
        $('result-house').focus({
          preventScroll: true
        });
        Promise.all([loadCharacter(house), textFontsReady()]).then(([character]) => {
          if (state.screen !== 'result' || screenEpoch !== epoch) return;
          $('result-card').removeAttribute('aria-busy');
          $('result-card').dataset.portrait = 'ready';
          revealResult(house, character, composition, epoch);
        }).catch(() => {
          if (state.screen !== 'result' || screenEpoch !== epoch) return;
          $('result-card').removeAttribute('aria-busy');
          $('result-card').dataset.portrait = 'error';
          // Never present a finished result with its portrait silently missing.
          // Failed promises are evicted, so Save Card can retry the exact artwork.
          $('export-error').textContent = 'Portrait could not load. Tap Save Card to retry.';
        });
      }
      async function createCardBlob() {
        if (state.screen !== 'result' || !state.house) throw new Error('No result to export.');
        const house = state.house;
        const composition = core.traitComposition(roundQuestions, state.answers);
        const epoch = screenEpoch;
        const [character, background] = await Promise.all([loadCharacter(house), loadScene('empty'), textFontsReady()]);
        const profile = await profileView.ready();
        // A successful save retry also restores an on-screen portrait whose first
        // load failed. The epoch guard prevents an old round from repainting a new one.
        if (state.screen === 'result' && screenEpoch === epoch) {
          cancelAnimationFrame(resultFrame);
          renderScene();
          $('result-card').removeAttribute('aria-busy');
          $('result-card').dataset.portrait = 'ready';
          $('export-error').textContent = '';
          drawCard($('result-card'), profileView.snapshot(), house, character, composition);
        }
        const canvas = document.createElement('canvas');
        canvas.width = CARD.width * CARD.outputScale;
        canvas.height = CARD.height * CARD.outputScale;
        drawCard(canvas, profile, house, character, composition, background);
        return new Promise((resolve, reject) => {
          canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Card export failed.')), 'image/png');
        });
      }
      async function saveCard() {
        if (saving || state.screen !== 'result') return;
        const epoch = screenEpoch;
        const houseName = data.houses[state.house].name;
        saving = true;
        $('save-button').disabled = true;
        $('save-button').setAttribute('aria-busy', 'true');
        $('export-error').textContent = '';
        try {
          const blob = await createCardBlob();
          if (state.screen !== 'result' || epoch !== screenEpoch) return;
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = `${houseName.toLowerCase()}-sorting-card.png`;
          surface.append(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 30000);
        } catch (_) {
          if (state.screen === 'result' && epoch === screenEpoch) $('export-error').textContent = 'Could not save. Please try again.';
        } finally {
          saving = false;
          $('save-button').disabled = false;
          $('save-button').removeAttribute('aria-busy');
        }
      }
      $('question-back').addEventListener('click', () => {
        if (transitionLocked || state.questionIndex === 0) return;
        {
          if (state.questionIndex === data.questions.length) {
            roundQuestions = data.questions;
            state.answers = state.answers.slice(0, data.questions.length);
          }
          state.questionIndex -= 1;
          showQuestion();
        }
      });
      $('again-button').addEventListener('click', showStart);
      $('save-button').addEventListener('click', saveCard);
      document.addEventListener('keydown', event => {
        if (event.repeat && (event.key === 'Enter' || event.key === ' ') && event.target.closest('button')) event.preventDefault();
      });
      addEventListener('resize', resizeStage);
      if (window.visualViewport) window.visualViewport.addEventListener('resize', resizeStage);
      if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resizeStage).observe($('viewport'));
      function nextFrame() {
        return new Promise(resolve => requestAnimationFrame(resolve));
      }
      async function prepareComposition() {
        const epoch = ++bootEpoch;
        cancelIntro();
        compositionReady = false;
        document.documentElement.dataset.boot = 'loading';
        $('viewport').inert = true;
        $('boot-retry').disabled = true;
        try {
          // Decode both start/question rooms and all visible fonts before revealing
          // the 1.5-second opening, including the other orientation for resizing.
          await Promise.all([...['start', 'empty', 'wideStart', 'wideEmpty'].map(loadScene), paintHat($('start-hat')), loadImage(titlePath), startFontsReady(), document.fonts ? withDeadline(document.fonts.load('400 24px "IM Fell English"')) : Promise.resolve()]);
          if (epoch !== bootEpoch) return;
          const lettering = $('start-title').querySelector('img');
          // A failed HTML image can remain broken after the cached Image retry.
          if (!lettering.naturalWidth) lettering.src = titlePath;
          if (lettering.decode) await withDeadline(lettering.decode());
          resizeStage();
          await nextFrame();
          if (epoch !== bootEpoch) return;
          compositionReady = true;
          document.documentElement.dataset.boot = 'ready';
          $('viewport').inert = false;
          beginIntro();
        } catch (_) {
          if (epoch !== bootEpoch) return;
          document.documentElement.dataset.boot = 'error';
          $('boot-retry').disabled = false;
        }
      }
      async function warmCharacters() {
        if (warming) return;
        warming = true;
        for (const house of Object.keys(data.houses)) {
          await loadCharacter(house).catch(() => {});
        }
        warming = false;
      }
      profileView.subscribe(() => {
        state.nickname = profileView.snapshot().nickname;
        $('result-name').textContent = state.nickname;
        if (state.screen !== 'result' || !state.house) return;
        const epoch = screenEpoch;
        const house = state.house;
        loadCharacter(house).then(character => {
          if (state.screen !== 'result' || screenEpoch !== epoch) return;
          // Profile updates do not replay the show entrance or alter answers.
          cancelAnimationFrame(resultFrame);
          drawCard($('result-card'), profileView.snapshot(), house, character, core.traitComposition(roundQuestions, state.answers));
        }).catch(() => {});
      });

      // A full reload also retries browser FontFace objects in the failed state.
      resizeStage();
      prepareComposition();

      // Read-only game inspection and PNG creation. Profile injection is separate;
      // no profile is persisted and it never participates in scoring.
      window.SortingGame = Object.freeze({
        getState: () => ({
          ...state,
          answers: state.answers.map(answer => ({
            ...answer
          })),
          scores: core.scoreAnswers(roundQuestions, state.answers),
          questionCount: roundQuestions.length,
          tiedLeaders: core.leadingHouses(roundQuestions, state.answers)
        }),
        createCardBlob
      });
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
