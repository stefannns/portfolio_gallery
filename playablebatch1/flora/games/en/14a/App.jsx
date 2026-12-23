import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
const ASSETS = {
  bottle: 'assets/bottle.png',
  eggshell: 'assets/eggshell.png',
  slime: 'assets/slime.png',
  chocolate: 'assets/chocolate.png',
  angry: 'assets/angry.webp',
  cake: 'assets/cake.png',
  catch: 'assets/catch.webp',
  flinch: 'assets/flinch.webp',
  look: 'assets/look.webp',
  paper: 'assets/paper.png',
  pose0: 'assets/pose0.webp',
  pose1: 'assets/pose1.webp',
  pose2: 'assets/pose2.webp',
  pose3: 'assets/pose3.webp',
  peel: 'assets/peel.png',
  prone: 'assets/prone.webp',
  shoulder: 'assets/shoulder.webp',
  star: 'assets/star.png',
  stride0: 'assets/stride-0.webp',
  stride1: 'assets/stride-1.webp',
  stride2: 'assets/stride-2.webp',
  stride3: 'assets/stride-3.webp',
  stride4: 'assets/stride-4.webp',
  stride5: 'assets/stride-5.webp',
  stride6: 'assets/stride-6.webp',
  stride7: 'assets/stride-7.webp',
  stumble: 'assets/stumble.webp'
};
const TARGET = 50;
const ITEMS = {
  paper: {
    name: 'paper',
    points: 1,
    unlock: 0,
    color: '#efe4c8'
  },
  bottle: {
    name: 'plastic bottle',
    points: 2,
    unlock: 0,
    color: '#87ddd7'
  },
  eggshell: {
    name: 'eggshell',
    points: 3,
    unlock: 2,
    color: '#ffe5af'
  },
  cake: {
    name: 'bitten cake',
    points: 4,
    unlock: 4,
    color: '#ef9db1'
  },
  peel: {
    name: 'banana peel',
    points: 5,
    unlock: 6,
    color: '#ffd945'
  },
  slime: {
    name: 'green slime',
    points: 6,
    unlock: 8,
    color: '#84ed46'
  },
  chocolate: {
    name: 'odd-shaped chocolate',
    points: 7,
    unlock: 10,
    color: '#a06442'
  }
};
const REMARKS = [["line1", "I made a billion dollars today.", "assets/brag-money.wav", "money"], ["line2", "I just bought a sports car.", "assets/brag-car.wav", "travel"], ["line3", "Which beach house? I have three.", "assets/brag-home.wav", "home"], ["aside", "My yacht feels small lately.", "assets/brag-yacht.wav", "travel"], ["line5", "This watch? Fifty grand.", "assets/brag-05.m4a", "style"], ["line6", "A mortgage? I paid cash.", "assets/brag-06.m4a", "money"], ["line7", "Full hotel? I own it.", "assets/brag-07.m4a", "home"], ["line10", "I tipped the waiter $1,000.", "assets/brag-10.m4a", "service"], ["line13", "That's my island over there.", "assets/brag-13.m4a", "home"], ["line15", "My dog's collar is solid gold.", "assets/brag-15.m4a", "style"], ["line17", "Does anyone actually fly coach?", "assets/brag-17.m4a", "travel"], ["line18", "These are my cheap shoes. Three grand.", "assets/brag-18.m4a", "style"], ["line22", "My wine comes from my own vineyard.", "assets/brag-22.m4a", "home"], ["line23", "Dinner was only five grand.", "assets/brag-23.m4a", "service"], ["line25", "The bigger diamond is mine.", "assets/brag-25.m4a", "style"], ["line27", "My dog has a private chef.", "assets/brag-27.m4a", "service"], ["line28", "I don't buy tickets. I own the team.", "assets/brag-28.m4a", "money"], ["line30", "My nap earned me ten grand.", "assets/brag-30.m4a", "money"], ["line32", "Twelve bedrooms. Just me.", "assets/brag-32.m4a", "home"], ["line35", "My basement has a bowling alley.", "assets/brag-35.m4a", "home"], ["line37", "Fifteen grand for a guitar? Sold.", "assets/brag-37.m4a", "style"], ["line40", "I bought a painting for a million.", "assets/brag-40.m4a", "money"], ["line41", "My closet is bigger than my first house.", "assets/brag-41.m4a", "style"], ["line45", "I flew my chef in from Italy.", "assets/brag-45.m4a", "service"], ["line46", "I just sold my company for millions.", "assets/brag-46.m4a", "money"], ["line50", "Traffic? I'll take my helicopter.", "assets/brag-50.m4a", "travel"], ["line53", "I bought the top floor for my cat.", "assets/brag-53.m4a", "home"], ["line54", "My new watch cost more than my first car.", "assets/brag-54.m4a", "style"], ["line57", "I booked the whole hotel for one night.", "assets/brag-57.m4a", "service"], ["finalAside", "My second private jet cost\u2014", "assets/brag-jet.wav", "travel"]];
const COPY = {
  ...Object.fromEntries(REMARKS.map(([id, text]) => [id, text])),
  firstHint: 'Score 50 points. Stop throwing when you see “!”',
  warning: 'Turning…',
  watching: 'Hold still.',
  win: 'Loot dropped.',
  fail: 'Caught!',
  replay: 'Replay',
  retry: 'Retry'
};
const CSS = `
@font-face{font-family:Loot;src:url('./assets/type.ttf') format('truetype');font-weight:400 700;font-display:swap}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body,#root{height:100%;margin:0;overflow:hidden;background:#27251f}body{font-family:Arial,sans-serif}
.shell{height:100%;display:flex;justify-content:center}.stage{position:relative;isolation:isolate;width:min(100%,76vh);height:100%;overflow:hidden;user-select:none;touch-action:manipulation;color:#fff9e9;background:#9b8776;--side:max(25px,6%);--top:max(40px,7%);--bottom:max(42px,7%);--ink:#29232f}
.stage canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.top,.controls,.ending{position:absolute;left:calc(var(--side) + env(safe-area-inset-left));right:calc(var(--side) + env(safe-area-inset-right));text-align:center;pointer-events:none}
.top{top:calc(var(--top) + env(safe-area-inset-top));display:flex;flex-direction:column;align-items:center;gap:clamp(9px,1.4vh,16px)}
h2,p{margin:0}h2,.counter,.prompt,.action,.hold{font-family:Loot,monospace}

.bubble{position:relative;background:#fffaeaf5;color:#332c30;border:2px solid #3b3039;border-radius:12px;padding:7px 12px;max-width:100%;font:600 clamp(12px,2.1vh,17px)/1.28 Arial,sans-serif;box-shadow:0 2px 0 #45353d}

.counter{display:flex;align-items:center;gap:9px;background:#2f2731ee;border-radius:7px;padding:5px 11px;font-weight:600;letter-spacing:.03em;font-size:clamp(15px,2.7vh,21px)}.pips{display:flex;gap:4px}.pip{width:7px;height:7px;background:#736570}.pip.on{background:#d4ff74}
.hold{color:#fff9e9;background:#382d36;padding:5px 12px;border-radius:4px;font-weight:600;font-size:clamp(14px,2.4vh,20px)}
.controls{bottom:calc(var(--bottom) + env(safe-area-inset-bottom));display:grid;justify-items:center;gap:7px}
.action{pointer-events:auto;cursor:pointer;background:#d9b0ff;border:2px solid var(--ink);color:#2b2232;min-height:45px;padding:8px 18px;font-size:clamp(18px,2.9vh,26px);font-weight:700;line-height:1.05;box-shadow:0 4px 0 var(--ink);border-radius:7px;touch-action:manipulation}
.action:active{transform:translateY(2px);box-shadow:0 2px 0 var(--ink)}
.action:focus-visible{outline:3px solid #fff5d7;outline-offset:4px}
.throw{display:flex;align-items:center;gap:9px;background:#fff1cc}.throw img{width:clamp(33px,5.4vh,50px);height:auto;image-rendering:pixelated}.throw[aria-disabled=true]{background:#d9cebf}
.prompt{font-size:clamp(13px,2.1vh,18px);line-height:1.2;color:white;font-weight:600;background:#342c32e8;border-radius:5px;padding:4px 9px;max-width:100%}
.ending{bottom:calc(var(--bottom) + env(safe-area-inset-bottom));display:flex;align-items:center;flex-direction:column;gap:12px}
h2{color:#fff4d5;-webkit-text-stroke:4px #29232f;paint-order:stroke fill;font-size:clamp(33px,6.3vh,65px);font-weight:700;letter-spacing:-.05em;line-height:1.05;text-shadow:0 3px #29232f}

.meter{width:44px;height:6px;background:#665960}.meter i{height:100%;display:block;background:#caff72}
.tray{display:flex;align-items:center;justify-content:center;gap:4px;max-width:100%;pointer-events:auto;background:#302832e8;padding:4px;border-radius:5px}
.slot{background:#4a4048;border:2px solid transparent;padding:2px;cursor:pointer;width:clamp(32px,8vw,44px);height:clamp(32px,6.3vh,44px);touch-action:manipulation;border-radius:3px}.slot img{width:100%;height:100%;object-fit:contain;image-rendering:pixelated}.slot[aria-pressed=true]{background:#eed8ff;border-color:#bd7be9}
.controls{gap:5px}.throw{min-width:132px;justify-content:center}.prompt{font-size:clamp(12px,2.05vh,17px)}.action{min-height:41px}
.stage .top{top:calc(max(18px,3.9%) + env(safe-area-inset-top));gap:clamp(5px,1vh,9px)}
.bubble{padding:4px 9px;font-size:clamp(13px,2.3vh,18px);max-width:94%}
.slot{position:relative;width:clamp(27px,8vw,43px);height:clamp(36px,7vh,48px);padding:1px 2px 12px}.slot img{display:block}.slot span{position:absolute;bottom:0;left:0;right:0;font:700 12px/12px Loot,monospace;color:#fff3d8}.slot[aria-pressed=true] span{color:#312138}.tray{gap:3px}.throw{text-transform:none}
.counter{gap:7px;padding:4px 10px;background:#302731f5}.score-value,.slot span{font-family:Verdana,Arial,sans-serif;font-variant-numeric:lining-nums tabular-nums;letter-spacing:.01em;text-shadow:none;-webkit-text-stroke:0}.score-value{font-size:clamp(20px,3.45vh,29px);font-weight:700;line-height:1.1}.score-total{font-size:.86em;color:#f5e8d5}.counter .unit{font:600 clamp(12px,2vh,16px)/1 Arial,sans-serif;letter-spacing:0}.slot span{font-weight:700;font-size:13px;line-height:14px}
.bubble{--cream:#fff5dc;--edge:#382b35;isolation:isolate;position:relative;margin:0;box-shadow:none;border:0;border-radius:0;background:transparent;color:#32272c;max-width:96%;padding:7px 15px 8px;font:600 clamp(13px,2.3vh,18px)/1.16 Loot,monospace;filter:drop-shadow(0 2px 0 #33263358)}
.bubble::before,.bubble::after{content:"";position:absolute;pointer-events:none;z-index:-1;
clip-path:polygon(0 9px,3px 9px,3px 5px,6px 5px,6px 2px,10px 2px,10px 0,calc(100% - 10px) 0,calc(100% - 10px) 2px,calc(100% - 6px) 2px,calc(100% - 6px) 5px,calc(100% - 3px) 5px,calc(100% - 3px) 9px,100% 9px,100% calc(100% - 16px),calc(100% - 3px) calc(100% - 16px),calc(100% - 3px) calc(100% - 12px),calc(100% - 7px) calc(100% - 12px),calc(100% - 7px) calc(100% - 9px),calc(var(--tail,56%) + 6px) calc(100% - 9px),var(--tail,56%) calc(100% - 5px),calc(var(--tail,56%) - 4px) calc(100% - 5px),calc(var(--tail,56%) - 4px) calc(100% - 2px),calc(var(--tail,56%) - 11px) 100%,calc(var(--tail,56%) - 11px) calc(100% - 9px),7px calc(100% - 9px),7px calc(100% - 12px),3px calc(100% - 12px),3px calc(100% - 16px),0 calc(100% - 16px))}
.bubble::before{inset:0 0 -9px;background:var(--edge)}.bubble::after{inset:2px 2px -6px;background:var(--cream)}.bubble span{position:relative;z-index:1}
.stage .top.live{top:calc(max(40px,5.2%) + env(safe-area-inset-top));display:grid;grid-template-columns:max-content minmax(0,1fr);column-gap:clamp(10px,3vw,20px);align-items:start;justify-content:initial}
.live .counter{position:relative;grid-column:1;grid-row:1;align-self:start;justify-self:start;display:flex;align-items:baseline;gap:4px;padding:4px 8px 10px;border-radius:4px;background:#312935f2;box-shadow:0 2px 0 #251e2b88}
.live .meter{position:absolute;left:8px;right:8px;bottom:4px;width:auto;height:3px}.live .meter i{display:block;height:100%}
.live .score-value{font-size:clamp(18px,3.15vh,26px)}.live .unit{font-size:clamp(11px,1.65vh,14px)}
.live .bubble,.live .hold{grid-column:2;grid-row:1;justify-self:end;align-self:start;margin-top:clamp(5px,1.15vh,11px)}
.live .bubble{--tail:24%;width:max-content;max-width:min(100%,clamp(143px,36vw,238px));padding:6px 11px 7px;text-align:left;text-wrap:pretty}
.live .enable-voice{pointer-events:auto;cursor:pointer;min-height:40px}.live .hold{margin-top:5px}.stage[data-phase=fall] .counter{padding-bottom:5px}
/* Cut the same small stepped corner into the input, guidance and result controls. */
.stage{--panel:#332b38;--rim:#554858;--paper:#fff3d6;--lavender:#dcb6f0;--cut:polygon(0 5px,3px 5px,3px 2px,6px 2px,6px 0,calc(100% - 6px) 0,calc(100% - 6px) 2px,calc(100% - 3px) 2px,calc(100% - 3px) 5px,100% 5px,100% calc(100% - 5px),calc(100% - 3px) calc(100% - 5px),calc(100% - 3px) calc(100% - 2px),calc(100% - 6px) calc(100% - 2px),calc(100% - 6px) 100%,6px 100%,6px calc(100% - 2px),3px calc(100% - 2px),3px calc(100% - 5px),0 calc(100% - 5px))}
.prompt,.hold,.tray,.action,.live .counter{clip-path:var(--cut);border-radius:0}
.prompt,.hold,.tray,.live .counter{background:var(--panel);border:1px solid #251f29;box-shadow:inset 0 1px #9a8698,inset 0 -2px #1e1a22}
.prompt{color:var(--paper);padding:6px 12px 7px;line-height:1.18;text-wrap:balance}
.hold{color:#ffe2b2;padding:6px 11px 7px}.tray{padding:4px 5px 5px;gap:3px}
.slot{background:#4c414e;border-radius:2px;border:1px solid #69586a;box-shadow:inset 0 -1px #312b34}
.slot[aria-pressed=true]{background:#ebd4f1;border-color:#f7e5fa;box-shadow:inset 0 -2px #bb8ec9}
.action{position:relative;isolation:isolate;border:0;background:#352937;color:#352737;border-radius:0;box-shadow:none;padding:9px 18px 11px;min-height:43px}
.action:before{content:"";position:absolute;z-index:-1;inset:2px 2px 5px;clip-path:var(--cut);background:var(--lavender);box-shadow:inset 0 2px #f7e7ff,inset 0 -2px #b888c9}
.throw:before{background:var(--paper);box-shadow:inset 0 2px #fffcf0,inset 0 -2px #dac19c}.throw[aria-disabled=true]:before{background:#d6cabb}
.action:active{transform:translateY(2px)}.action:focus-visible{outline:0}.action:focus-visible:before{box-shadow:inset 0 0 0 3px #ab68be}
.stage .top.live .counter{display:block;clip-path:none;background:none;border:0;border-radius:0;box-shadow:none;padding:0;color:#fff9e0}
.counter .score-value{--dot:2px;display:flex;align-items:center;gap:0;line-height:1;filter:drop-shadow(0 1px #3b2931)}
.score-value i{display:block;width:calc(9 * var(--dot));height:calc(12 * var(--dot));background-image:url('./assets/score-digits.png');background-size:1100% 100%;background-repeat:no-repeat;image-rendering:pixelated}
.score-value i.score-divider{margin:0 1px}
@media(min-height:740px) and (min-width:410px){.counter .score-value{--dot:3px}}
.stage .result{align-items:center;perspective:600px;gap:clamp(21px,2.8vh,28px)}
.stage[data-phase=won] .result{top:calc(max(30px,5.8%) + env(safe-area-inset-top));bottom:auto}
.stage[data-phase=caught] .result{bottom:calc(max(56px,15%) + env(safe-area-inset-bottom))}
.result h2{position:relative;display:inline-block;max-width:100%;font-size:clamp(33px,6.5vh,68px);line-height:.95;letter-spacing:-.055em;color:#fff2cc;transform:rotateX(4deg) rotateY(-9deg) rotateZ(-2deg) skewX(-5deg);-webkit-text-stroke:1.2px #342939;text-shadow:1px 1px #443448,2px 2px #443448,3px 3px #443448,4px 4px #443448,5px 5px #37283e,6px 6px #2a212d,7px 8px 0 #241d2780}
.result .action{width:min(83%,312px);max-width:100%;min-height:clamp(43px,6.4vh,57px);isolation:isolate;clip-path:none;padding:7px 20px 13px;border:0;color:#33273c;background:transparent;line-height:1.05;font-size:clamp(21px,3.3vh,30px);transform:rotateX(13deg) rotateY(-8deg) rotateZ(-2deg) skewX(-4deg);filter:drop-shadow(3px 5px 0 #211a2780)}
.result .action::after,.result .action::before{content:"";position:absolute;pointer-events:none;clip-path:var(--cut);border-radius:0}
.result .action::after{z-index:-2;inset:0;background:linear-gradient(100deg,#5c4866,#413349 65%,#624970);box-shadow:inset 0 0 0 2px #332638}
.result .action::before{z-index:-1;inset:1px 2px 7px 1px;background:linear-gradient(180deg,#f3e2fa 0 2px,#dfc7ea 2px,#c6a5d3 100%);box-shadow:inset 2px 0 #eddbf4,inset -2px -2px #8a6c98}
.result .action:active{transform:translate(1px,4px) rotateX(13deg) rotateY(-8deg) rotateZ(-2deg) skewX(-4deg);filter:drop-shadow(1px 1px 0 #211a2780)}
.result .action:focus-visible::before{box-shadow:inset 0 0 0 3px #774e90}
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}
@media(max-height:580px){.stage .result{gap:18px}.stage[data-phase=won] .result{top:calc(28px + env(safe-area-inset-top))}.result h2{font-size:32px}.result .action{min-height:40px}.stage{--top:22px;--bottom:24px}.top{gap:9px}.controls{gap:6px}}
`;
const mix = (a, b, t) => a + (b - a) * t;
function makeRound() {
  return {
    phase: 'walk',
    hits: 0,
    elapsed: 0,
    walkBeat: 0,
    age: 0,
    nextTurn: null,
    quietSeconds: 0,
    lineAge: 0,
    line: '',
    deck: [],
    voiceEnabled: false,
    voiceState: 'pending',
    lineSpoken: false,
    score: 0,
    flight: null,
    seenThrow: false,
    drops: [],
    hitItems: [],
    burst: [],
    spark: 0,
    justHit: 'paper',
    selected: 'paper',
    lootTime: 0
  };
}
function prepareRemarks(g, copy, previous) {
  const entries = REMARKS.map(([id, text,, topic]) => ({
    text: (copy[id] || text).trim(),
    topic
  }));
  g.finalRemark = entries.pop().text;
  const unique = new Map();
  for (const entry of entries) {
    if (entry.text && entry.text !== g.finalRemark && !unique.has(entry.text)) unique.set(entry.text, entry);
  }
  g.deck = Array.from(unique.values());
  for (let i = g.deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [g.deck[i], g.deck[j]] = [g.deck[j], g.deck[i]];
  }
  g.recent = previous?.recent.slice() || [];
  const customOpening = copy.line1 && copy.line1 !== REMARKS[0][1];
  const opening = !previous && (customOpening ? unique.get(entries[0].text) : g.deck[0]);
  g.line = drawRemark(g, opening);
}
function drawRemark(g, opening) {
  if (!g.deck.length) return '';
  let chosen = opening;
  if (!chosen) {
    const fresh = g.deck.filter(entry => !g.recent.some(last => last.text === entry.text));
    let pool = fresh.length ? fresh : g.deck;
    for (const last of g.recent.slice(-2).reverse()) {
      const other = pool.filter(entry => entry.topic !== last.topic);
      if (other.length) pool = other;
    }
    // Use fuller topics first so the last few lines don't all sound alike.
    const counts = new Map();
    for (const entry of g.deck) counts.set(entry.topic, (counts.get(entry.topic) || 0) + 1);
    chosen = pool.reduce((best, entry) => counts.get(entry.topic) > counts.get(best.topic) ? entry : best);
  }
  g.deck.splice(g.deck.indexOf(chosen), 1);
  g.recent = [...g.recent.slice(-7), chosen];
  return chosen.text;
}
function scheduleNextRemark(g) {
  g.lineAge = 0;
  g.quietSeconds = 5 + Math.random() * 3;
}
function speakCurrent(g, sound) {
  if (g.voiceEnabled && g.line && !g.lineSpoken) {
    g.lineSpoken = true;
    g.lineAge = 0;
    g.voiceState = 'pending';
    sound.talk(g.line, () => {
      g.voiceState = 'playing';
      g.lineAge = 0;
    }, () => {
      g.voiceState = 'finished';
      scheduleNextRemark(g);
    }, error => {
      g.voiceEnabled = error?.name !== 'NotAllowedError';
      g.lineSpoken = false;
      g.voiceState = error?.name === 'NotAllowedError' ? 'blocked' : 'unavailable';
      if (g.voiceState === 'unavailable') {
        scheduleNextRemark(g);
        g.quietSeconds += 2.5;
      }
    });
  }
}
function nextRemark(g, sound) {
  if (g.score >= TARGET - 7 && g.finalRemark) {
    g.line = g.finalRemark;
    g.finalRemark = '';
  } else {
    g.line = drawRemark(g);
  }
  g.lineAge = 0;
  g.lineSpoken = false;
  speakCurrent(g, sound);
}
function change(g, phase) {
  const previous = g.phase;
  if (previous === 'walk' && phase !== 'walk') g.stillAnchor = Math.round(g.walkBeat);
  g.phase = phase;
  g.elapsed = 0;
  if (phase === 'warn') {
    g.brakeFrom = g.walkBeat;
    g.brakeTo = g.walkBeat + (previous === 'walk' ? .12 : 0);
    g.warnFromWalk = previous === 'walk';
  }
}
function pose(g) {
  if (g.phase === 'caught') return 'angry';
  if (g.phase === 'peek') return 'look';
  if (g.phase === 'warn') return g.warnFromWalk && g.elapsed < .34 ? 'gait' : 'shoulder';
  if (g.phase === 'react') return ['flinch', 'stumble', 'catch'][(g.hits - 1) % 3];
  if (g.phase === 'fall') return g.elapsed < .28 ? 'stumble' : g.elapsed < .76 ? 'catch' : 'prone';
  if (g.phase === 'loot' || g.phase === 'won') return 'prone';
  return 'gait';
}
const LOOT_SPOTS = [[.20, .54], [.81, .54], [.29, .65], [.73, .68], [.13, .72], [.86, .71], [.37, .75]];
function burstItems(hits) {
  const represented = new Set();
  const chosen = [],
    extra = [];
  for (const id of hits) {
    if (represented.has(id)) extra.push(id);else {
      represented.add(id);
      chosen.push(id);
    }
  }
  return chosen.concat(extra.slice(0, Math.max(0, 4 - chosen.length)));
}
function shadow(c, x, y, rx, ry, opacity) {
  c.fillStyle = 'rgba(44,33,34,' + opacity + ')';
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  c.fill();
}
function icon(c, img, x, y, size, angle = 0) {
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  c.imageSmoothingEnabled = false;
  c.drawImage(img, -size / 2, -size / 2, size, size);
  c.restore();
}
// A dropped object stays at one world-space tread until the camera passes it.
function landProp(g, id, missed) {
  const index = g.hits;
  const side = index % 2 === 0 ? -1 : 1;
  const spread = (index * .61803398875 + .31) % 1;
  const tread = Math.ceil(g.walkBeat) + 1 + index % 3;
  g.drops.push({
    id,
    missed,
    side,
    spread,
    tread,
    born: g.age,
    angle: (spread - .5) * .85
  });
}
function propDepth(prop, camera) {
  return 6.89 + prop.tread - Math.round(camera * 16) / 16 + .19 + prop.spread * .14;
}
function drawProps(c, art, w, h, g, airborne) {
  for (const prop of g.drops) {
    const age = g.age - prop.born;
    if (age < .66 !== airborne) continue;
    const depth = propDepth(prop, g.walkBeat);
    if (depth <= 5.45) continue;
    const ground = (-82 + 4552 / depth) * h / 672;
    const sideOffset = prop.side * (.135 + .16 * prop.spread);
    const x = w * (.5 + sideOffset * 8.9 / depth);
    const size = Math.min(w * .109, h * .063) * 8.7 / depth;
    const t = Math.min(1, age / .66),
      turn = 1 - (1 - t) * (1 - t);
    const arc = Math.sin(t * Math.PI) * h * (prop.missed ? .10 : .125);
    const px = mix(w * (prop.missed ? .51 : .48), x, turn);
    const py = mix(h * (prop.missed ? .84 : .30), ground - size * .34, t) - arc;
    shadow(c, px, ground + 1, size * .38, size * .095, (.13 + .09 * t) * Math.min(1, age / .18));
    icon(c, art[prop.id], px, py, size * (.82 + .18 * t), prop.angle + (1 - turn) * prop.side * 2.8);
  }
}
// Four photographed exposures. Camera distance is measured in stair treads.
const EXPOSURES = [{
  start: 0,
  sole: 423,
  plant: 423
}, {
  start: .61,
  sole: 482,
  plant: 423
}, {
  start: 1,
  sole: 418,
  plant: 418
}, {
  start: 1.60,
  sole: 459,
  plant: 418
}];
function exposure(beat) {
  const phase = beat % 2;
  let index = 0;
  for (let i = 1; i < EXPOSURES.length; i++) if (phase >= EXPOSURES[i].start) index = i;
  return {
    index,
    key: EXPOSURES[index],
    distance: beat,
    step: Math.floor(beat)
  };
}
function drawScene(c, art, w, h, g) {
  const name = pose(g),
    shot = exposure(g.walkBeat);
  const frame = (Math.round(shot.distance * 16) % 64 + 64) % 64;
  const sheet = art['stride' + Math.floor(frame / 8)];
  const cellW = sheet.width / 2,
    cellH = sheet.height / 4;
  const crop = Math.min(cellW, w / h * cellH),
    left = (cellW - crop) / 2;
  const cell = frame % 8;
  c.drawImage(sheet, cell % 2 * cellW + left, Math.floor(cell / 2) * cellH, crop, cellH, 0, 0, w, h);
  drawProps(c, art, w, h, g, false);
  // The footprint and camera use the same projective depth as the stairs.
  // Key poses are held intact. No limbs are interpolated or stretched.
  const walking = name === 'gait',
    actor = walking ? art['pose' + shot.index] : art[name];
  const distance = Math.round(shot.distance * 16) / 16;
  const baseSole = walking ? shot.key.plant : 445;
  const capturedSole = walking ? shot.key.sole : 445;
  const anchor = walking ? shot.step : g.stillAnchor ?? Math.round(distance);
  const projectedSole = -82 + 4552 / (4552 / (baseSole + 82) + 1 - distance + anchor);
  const factor = (projectedSole + 82) / (capturedSole + 82);
  const zoom = h / cellH;
  c.save();
  c.translate((254 - left) * zoom, projectedSole * zoom);
  c.scale(zoom * factor, zoom * factor);
  c.drawImage(actor, -254, -capturedSole, 512, 672);
  if (g.phase === 'warn') {
    c.save();
    c.translate(320 - 254, 175 - capturedSole - Math.max(0, 1 - g.elapsed / .14) * 6);
    // Two separate ink contours leave the space between stem and dot open.
    c.fillStyle = '#39283b';
    c.fillRect(-3, -3, 16, 29);
    c.fillRect(-2, 31, 14, 13);
    c.fillStyle = '#ffde64';
    c.fillRect(0, 0, 10, 19);
    c.fillRect(2, 19, 6, 5);
    c.fillRect(1, 34, 8, 7);
    c.fillStyle = '#fff6c7';
    c.fillRect(1, 1, 3, 10);
    c.restore();
  }
  c.restore();
  // The orbit follows the photographed cap, including the stopped camera's
  // depth and portrait crop. The crown is at (245,228) in the prone exposure.
  return {
    x: (254 - left + (245 - 254) * factor) * zoom,
    y: (projectedSole + (228 - capturedSole) * factor) * zoom,
    scale: factor * zoom
  };
}
function dizzyStars(c, art, head, time) {
  const rx = 40 * head.scale,
    ry = 8 * head.scale;
  const cy = head.y - 19 * head.scale;
  const orbit = [0, 1, 2].map(i => time * 2.75 + i * Math.PI * 2 / 3).sort((a, b) => Math.sin(a) - Math.sin(b));
  c.save();
  c.imageSmoothingEnabled = false;
  const pixel = Math.max(1, Math.round(2 * head.scale));
  const size = art.star.width * pixel;
  for (const angle of orbit) {
    const x = Math.round(head.x + rx * Math.cos(angle) - size / 2);
    const y = Math.round(cy + ry * Math.sin(angle) - size / 2);
    c.drawImage(art.star, x, y, size, size);
  }
  c.restore();
}
function paint(c, art, w, h, g) {
  const head = drawScene(c, art, w, h, g);
  drawProps(c, art, w, h, g, true);
  const ax = w * .48;
  const impactY = h * .30;
  const drop = ['loot', 'won'].includes(g.phase);
  const lt = g.lootTime;
  if (drop) g.burst.forEach((id, n) => {
    const [x, y] = LOOT_SPOTS[n],
      t = lt - n * .034;
    if (t < 0) return;
    const travel = Math.min(1, t / .52),
      eased = 1 - (1 - travel) ** 2;
    const px = mix(head.x, w * x, eased),
      base = mix(head.y + head.scale * 85, h * y, eased);
    const jump = t < .52 ? Math.sin(Math.PI * travel) * h * (.10 + .018 * (n % 3)) : t < .82 ? Math.sin(Math.PI * (t - .52) / .30) * h * .026 : 0;
    const size = Math.min(w * .107, h * .058);
    shadow(c, px, base + 1, size * .37, size * .1, .22 * travel);
    icon(c, art[id], px, base - size * .39 - jump, size, (1 - eased) * (n % 2 ? 2 : -2));
  });
  if (drop) dizzyStars(c, art, head, g.age - g.dizzyAt);
  if (g.flight) {
    const t = Math.min(1, g.flight.age / .42);
    const x = mix(w * .51, ax, t) + Math.sin(t * Math.PI) * w * .13;
    const y = mix(h * .868, impactY, t) - Math.sin(t * Math.PI) * h * .22;
    icon(c, art[g.flight.id], x, y, mix(h * .087, h * .039, t), t * {
      paper: 4.8,
      bottle: 6,
      eggshell: 2,
      cake: .9,
      peel: 5.5,
      slime: .5,
      chocolate: 2.2
    }[g.flight.id]);
  }
  if (g.spark > 0) {
    const t = 1 - g.spark / .40,
      x = ax + w * .04,
      y = impactY;
    const id = g.justHit,
      isSlime = id === 'slime',
      isShell = id === 'eggshell';
    for (let i = 0; i < 7; i++) {
      const a = 2 * Math.PI * i / 7,
        size = h * (isSlime ? .015 : .008) * (1 - t * .75);
      c.fillStyle = i % 3 === 0 ? '#fff1bc' : ITEMS[id].color;
      const dx = x + Math.cos(a) * t * h * (isSlime ? .105 : .068),
        dy = y + Math.sin(a) * t * h * .06 + (isSlime || isShell ? t * t * h * .045 : 0);
      c.fillRect(dx, dy, size * (isShell ? 1.7 : 1), size);
      if (isSlime) c.fillRect(dx + size * .25, dy - size * .25, size * .55, size * 1.5);
    }
    c.save();
    c.font = '700 ' + Math.round(h * .045) + 'px Verdana,Arial,sans-serif';
    c.lineWidth = 3;
    c.strokeStyle = '#312332';
    c.fillStyle = '#fff3cf';
    const label = '+' + ITEMS[id].points;
    c.strokeText(label, x + w * .065, y - h * (.018 + .045 * t));
    c.fillText(label, x + w * .065, y - h * (.018 + .045 * t));
    c.restore();
  }
}
function audioKit() {
  const clips = Object.fromEntries(REMARKS.map(([, text, path]) => [text, path + '?take=fd696b61ec6a']));
  let ctx,
    speaking = false,
    sequence = 0;
  const voice = new window.Audio();
  voice.preload = 'auto';
  const synth = window.speechSynthesis;
  if (synth) synth.getVoices();
  const stop = () => {
    sequence++;
    if (speaking && synth) {
      synth.cancel();
      speaking = false;
    }
    if (voice) {
      voice.pause();
      voice.currentTime = 0;
    }
  };
  return {
    unlock() {
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC && !ctx) ctx = new AC();
        if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
      } catch {}
    },
    cue(type) {
      if (!ctx || ctx.state !== 'running') return;
      const notes = {
        throw: [[390, 760, .10]],
        hit: [[425, 190, .105], [710, 570, .065]],
        warn: [[520, 735, .075], [770, 910, .09]],
        caught: [[260, 185, .16], [175, 110, .21]],
        loot: [[390, 470, .09], [590, 675, .10], [790, 1020, .17]],
        land: [[144, 67, .13]]
      }[type] || [];
      notes.forEach(([f, to, length], i) => {
        let start = ctx.currentTime + i * .085;
        let osc = ctx.createOscillator(),
          gain = ctx.createGain();
        osc.type = type === 'land' ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(f, start);
        osc.frequency.exponentialRampToValueAtTime(to, start + length);
        gain.gain.setValueAtTime(.001, start);
        gain.gain.linearRampToValueAtTime(.19, start + .008);
        gain.gain.exponentialRampToValueAtTime(.001, start + length);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + length + .01);
      });
    },
    speaking() {
      return speaking || !voice.paused && !voice.ended;
    },
    prepare(line) {
      if (clips[line]) voice.src = clips[line];
    },
    talk(line, onStart, onEnd, onBlocked) {
      const attempt = ++sequence;
      if (!clips[line] && synth && window.SpeechSynthesisUtterance) {
        const local = synth.getVoices().find(v => v.localService && /^en[-_]/i.test(v.lang));
        if (local) {
          const u = new window.SpeechSynthesisUtterance(line);
          u.voice = local;
          u.rate = 1.06;
          u.volume = 1;
          speaking = true;
          u.onstart = () => {
            if (sequence === attempt) onStart();
          };
          u.onend = () => {
            if (sequence === attempt) {
              speaking = false;
              onEnd();
            }
          };
          u.onerror = e => {
            if (sequence === attempt) {
              speaking = false;
              onBlocked(e);
            }
          };
          synth.speak(u);
          return;
        }
      }
      const path = clips[line];
      if (!path) {
        onBlocked();
        return;
      }
      if (voice.getAttribute('src') !== path) voice.src = path;
      voice.volume = 1;
      voice.onended = () => {
        if (sequence === attempt && voice.ended) onEnd();
      };
      voice.play().then(() => {
        if (sequence === attempt) onStart();
      }, error => {
        if (sequence === attempt) onBlocked(error);
      });
    },
    stop,
    dispose() {
      stop();
      if (ctx) ctx.close().catch(() => {});
    }
  };
}
function advance(g, dt, sound, timing) {
  g.age += dt;
  g.elapsed += dt;
  // Use active game time so hits and dialogue changes cannot reset the next look.
  if (g.nextTurn === null) {
    const roll = Math.random();
    g.nextTurn = g.age + timing.walk * (.55 + 1.35 * roll * roll);
  }
  if (g.phase === 'warn') {
    const t = Math.min(1, g.elapsed / .34);
    g.walkBeat = mix(g.brakeFrom, g.brakeTo, 1 - (1 - t) * (1 - t));
  }
  g.spark = Math.max(0, g.spark - dt);
  if (g.phase === 'walk') g.walkBeat += dt * 1.65;
  if (['walk', 'react', 'warn', 'peek'].includes(g.phase)) {
    g.lineAge += dt;
    const hasRemark = g.line || g.finalRemark && g.score >= TARGET - 7;
    if (hasRemark && (g.voiceState === 'finished' || g.voiceState === 'unavailable') && g.lineAge >= g.quietSeconds && !sound.speaking()) nextRemark(g, sound);
  }
  // At this depth the entire sprite, including its upper edge, is below
  // the viewport even at the largest supported portrait width.
  if (g.drops.some(prop => propDepth(prop, g.walkBeat) <= 5.45)) {
    g.drops = g.drops.filter(prop => propDepth(prop, g.walkBeat) > 5.45);
  }
  if (g.phase === 'warn' && g.seenThrow) {
    if (g.flight) g.flight.age += dt;
    if (g.flight && g.flight.age >= .42) {
      landProp(g, g.flight.id, true);
      g.flight = null;
    }
    if (g.elapsed >= timing.warning) {
      if (g.flight) {
        landProp(g, g.flight.id, true);
        g.flight = null;
      }
      sound.stop();
      change(g, 'caught');
      sound.cue('caught');
    }
    return;
  }
  if (g.flight) {
    g.flight.age += dt;
    if (g.flight.age >= .42) {
      g.justHit = g.flight.id;
      g.hitItems.push(g.justHit);
      landProp(g, g.justHit, false);
      g.flight = null;
      g.hits++;
      g.score = Math.min(TARGET, g.score + ITEMS[g.justHit].points);
      g.spark = .40;
      sound.cue('hit');
      if (g.score >= TARGET) sound.stop();
      change(g, g.score >= TARGET ? 'fall' : 'react');
    }
    return;
  }
  switch (g.phase) {
    case 'react':
      // Show the hit pose before a due turn, even when the player throws repeatedly.
      const poseDuration = g.hits % 3 === 0 ? 1.15 : .92;
      const turnDue = g.age >= g.nextTurn;
      if (g.elapsed < (turnDue ? .60 : poseDuration)) break;
      if (!turnDue) {
        change(g, 'walk');
        break;
      }
    // A turn that became due during a hit starts as soon as the reaction ends.
    case 'walk':
      if (g.age >= g.nextTurn) {
        change(g, 'warn');
        sound.cue('warn');
      }
      break;
    case 'warn':
      if (g.elapsed >= timing.warning) change(g, 'peek');
      break;
    case 'peek':
      if (g.elapsed >= timing.look) {
        g.nextTurn = null;
        change(g, 'walk');
      }
      break;
    case 'fall':
      if (g.elapsed >= .76) {
        change(g, 'loot');
        g.burst = burstItems(g.hitItems);
        g.lootTime = 0;
        g.dizzyAt = g.age;
        sound.cue('land');
      }
      break;
    case 'loot':
      g.lootTime += dt;
      if (g.lootTime >= .15 && !g.chime) {
        g.chime = true;
        sound.cue('loot');
      }
      if (g.lootTime >= 1.25) change(g, 'won');
      break;
    default:
      break;
  }
}
function Score({
  value
}) {
  const text = value + ' / ' + TARGET;
  return <div className="counter" role="status" aria-label={value + ' out of ' + TARGET + ' points'}>
    <span className="score-value" aria-hidden="true">
      {text.replace(/ /g, '').split('').map((char, i) => <i key={i} className={char === '/' ? 'score-divider' : ''} style={{
        backgroundPosition: (char === '/' ? 10 : Number(char)) * 10 + '% 0'
      }} />)}
    </span>
  </div>;
}
function App() {
  const surface = useRef(null),
    game = useRef(makeRound()),
    assets = useRef(null),
    sounds = useRef(null);
  const [cfg, setCfg] = useState(null),
    [ready, setReady] = useState(false),
    [ui, setUi] = useState(''),
    [error, setError] = useState(false);
  const activeCopy = {
    ...COPY,
    ...(cfg?.texts || {})
  };
  const redraw = () => {
    const g = game.current;
    setUi([g.phase, pose(g), g.hits, g.line, g.voiceState, g.selected, g.drops.length, !!g.flight].join('|'));
  };
  useEffect(() => {
    let alive = true,
      raf = 0,
      last = 0;
    const kit = audioKit();
    sounds.current = kit;
    async function load() {
      let config = {};
      try {
        const response = await fetch('./game.config.json', {
          cache: 'no-store'
        });
        if (response.ok) config = await response.json();
      } catch {}
      const txt = Object.fromEntries((config.texts || []).map(x => [x.id, x.value]));
      const paths = {
        ...ASSETS
      };
      for (const img of config.images || []) if (paths[img.id]) paths[img.id] = img.path;
      prepareRemarks(game.current, txt, null);
      kit.prepare(game.current.line);
      const loaded = await Promise.all(Object.entries(paths).map(([k, url]) => new Promise((resolve, reject) => {
        let img = new Image();
        img.onload = () => resolve([k, img]);
        img.onerror = reject;
        img.src = url;
      })));
      if (!alive) return;
      if (!document.hidden) {
        game.current.voiceEnabled = true;
        speakCurrent(game.current, kit);
      }
      assets.current = Object.fromEntries(loaded);
      setCfg({
        texts: txt,
        paths
      });
      setReady(true);
      const lookup = (id, fallback, min, max) => Math.min(max, Math.max(min, Number((config.tweaks || []).find(x => x.id === id)?.value) || fallback));
      const timing = {
        walk: lookup('walk_window', 2, 1.25, 6),
        warning: lookup('turn_warning', .85, .65, 1.6),
        look: lookup('look_length', 1.22, .85, 2.5)
      };
      const cv = surface.current,
        c = cv.getContext('2d');
      let old = '';
      function frame(now) {
        if (!alive) return;
        const dt = last ? Math.min(.05, (now - last) / 1000) : 0;
        last = now;
        const g = game.current;
        if (!document.hidden) advance(g, dt, kit, timing);
        const w = cv.clientWidth,
          h = cv.clientHeight,
          dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (w && h) {
          if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
            cv.width = Math.round(w * dpr);
            cv.height = Math.round(h * dpr);
          }
          c.setTransform(dpr, 0, 0, dpr, 0, 0);
          paint(c, assets.current, w, h, g);
        }
        const tag = [g.phase, pose(g), g.hits, g.line, g.voiceState, g.selected, g.drops.length, !!g.flight].join('|');
        if (tag !== old) {
          setUi(tag);
          old = tag;
        }
        raf = window.requestAnimationFrame(frame);
      }
      raf = window.requestAnimationFrame(frame);
    }
    function visibility() {
      last = 0;
      const g = game.current;
      if (document.hidden) {
        kit.stop();
        if (g.voiceState === 'playing') {
          g.voiceState = 'pending';
          g.lineSpoken = false;
        }
        return;
      }
      if (assets.current && g.voiceState === 'pending' && !['fall', 'loot', 'won', 'caught'].includes(g.phase)) {
        g.voiceEnabled = true;
        g.lineSpoken = false;
        speakCurrent(g, kit);
      }
    }
    document.addEventListener('visibilitychange', visibility);
    load().catch(() => {
      if (alive) setError(true);
    });
    return () => {
      alive = false;
      window.cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', visibility);
      kit.dispose();
    };
  }, []);
  function enableAudio() {
    if (!ready || ['fall', 'loot', 'won', 'caught'].includes(game.current.phase)) return;
    sounds.current.unlock();
    game.current.voiceEnabled = true;
    speakCurrent(game.current, sounds.current);
  }
  function toss() {
    if (!ready) return;
    const g = game.current;
    if (g.seenThrow || g.flight || !['walk', 'warn', 'peek'].includes(g.phase)) return;
    const s = sounds.current;
    if (g.phase === 'peek') {
      landProp(g, g.selected, true);
      s.stop();
      s.cue('caught');
      change(g, 'caught');
    } else {
      g.seenThrow = g.phase === 'warn';
      g.flight = {
        id: g.selected,
        age: 0
      };
      s.cue('throw');
    }
    redraw();
  }
  function replay(e) {
    e.stopPropagation();
    const previous = game.current,
      next = makeRound();
    sounds.current.stop();
    sounds.current.unlock();
    prepareRemarks(next, activeCopy, previous);
    next.voiceEnabled = true;
    game.current = next;
    speakCurrent(next, sounds.current);
    redraw();
  }
  const g = game.current,
    ended = ['won', 'caught'].includes(g.phase);
  const post = ['fall', 'loot', 'won', 'caught'].includes(g.phase),
    item = g.selected;
  const talk = g.voiceState === 'playing' || g.voiceState === 'unavailable' && g.lineAge < 2.5 ? g.line : '';
  const watching = g.phase === 'warn' || g.phase === 'peek';
  return <div className="shell"><style>{CSS}</style><main className="stage" data-phase={g.phase} data-pose={pose(g)} data-hits={g.hits} data-score={g.score} data-drops={g.drops.length} data-ready={ready} aria-label="Talk Loot" onClickCapture={enableAudio} onClick={toss}>
    <canvas ref={surface} aria-label="A swaggering figure on an endless outdoor stairway" />
    {ready && !post && <header className="top live">
      <Score value={g.score} />
      {watching && <p className="sr-only" role="status">{g.phase === 'warn' ? activeCopy.warning : activeCopy.watching}</p>}
      {g.voiceState === 'blocked' ? <button className="bubble enable-voice" onClick={e => e.stopPropagation()}><span>Enable sound</span></button> : talk ? <p className="bubble"><span>{talk}</span></p> : null}
    </header>}
    {g.phase === 'fall' && <header className="top live"><Score value={TARGET} /></header>}
    {ready && !post && <footer className="controls">
      <p className="sr-only">{activeCopy.firstHint}</p>
      <div className="tray" aria-label="Choose a toss item">
        {Object.entries(ITEMS).map(([id, prop]) => g.hits >= prop.unlock ? <button key={id} className="slot" aria-label={'Select ' + prop.name} aria-pressed={item === id} title={prop.name + ' · ' + prop.points + (prop.points === 1 ? ' pt' : ' pts')} onClick={e => {
            e.stopPropagation();
            g.selected = id;
            redraw();
          }}><img src={cfg.paths[id]} alt="" /><span>+{prop.points}</span></button> : null)}
      </div>
      <button className="action throw" aria-label={'Toss ' + ITEMS[item].name} aria-disabled={!!g.seenThrow || !!g.flight || g.phase === 'react'} onClick={e => {
          e.stopPropagation();
          toss();
        }}><span>Toss {ITEMS[item].name}</span></button>
    </footer>}
    {ended && <section className="ending result" role="status"><h2>{g.phase === 'won' ? activeCopy.win : activeCopy.fail}</h2><button className="action" onClick={replay}>{g.phase === 'won' ? activeCopy.replay : activeCopy.retry}</button></section>}
    {error && <div className="ending" role="alert"><p className="prompt">Scene unavailable. Reopen to retry.</p></div>}
  </main></div>;
}
const favicon = document.createElement('link');
favicon.rel = 'icon';
favicon.href = ASSETS.paper;
document.head.appendChild(favicon);
document.documentElement.lang = 'en';
document.title = 'Talk Loot';
createRoot(document.getElementById('root')).render(<App />);
document.documentElement.lang = "en";
