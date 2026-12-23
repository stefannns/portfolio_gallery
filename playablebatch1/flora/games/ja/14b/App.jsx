import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
const IMAGES = {
  ROOM: './assets/meeting-room.webp',
  LECTERN: './assets/lectern.webp',
  CART: './assets/cart.webp',
  CAT_INNOCENT: './assets/cat-innocent.webp',
  CAT_WINDUP: './assets/cat-windup.webp',
  CAT_PUNCH: './assets/cat-punch.webp',
  CAT_CAUGHT: './assets/cat-caught.webp',
  CAT_EVIL: './assets/cat-evil.webp',
  CAT_DEFEATED: './assets/cat-defeated.webp',
  BOSS_POINT: './assets/boss-point.webp',
  BOSS_TALK: './assets/boss-talk.webp',
  BOSS_GLANCE: './assets/boss-glance.webp',
  BOSS_WATCH: './assets/boss-watch.webp',
  BOSS_FURIOUS: './assets/boss-furious.webp',
  BOSS_HAPPY: './assets/boss-happy.webp'
};
const SOUNDS = {
  punch: './assets/sfx_thump.mp3',
  keycap: './assets/sfx_keycap.mp3',
  glass: './assets/sfx_glass.mp3',
  warning: './assets/sfx_pause.mp3',
  caught: './assets/sfx_caught.mp3',
  win: './assets/sfx_win.mp3'
};
const COPY = {
  TITLE: 'メールで済む会議',
  FIRST: '長押しでパンチ！',
  HOW: '上司が見たら指を離そう',
  CAUGHT: 'バレた！',
  CAUGHT_DETAIL: '上司に全部見られた。',
  TIMEUP: '会議終了',
  TIMEUP_DETAIL: 'パソコンは無事だった。',
  WIN: 'パソコンを破壊！',
  WIN_DETAIL: '会議は中止になった。',
  NOSIGNAL: '信号なし',
  RETRY: '再挑戦',
  REPLAY: 'もう一度遊ぶ',
  PUNCH: 'パンチ',
  SLIDE_A: '相乗効果の二乗',
  SLIDE_B: '認識の完全一致',
  SLIDE_C: '超成長戦略',
  SLIDE_D: 'また改めて',
  SLIDE_E: 'すぐ出せる成果',
  SLIDE_F: '成果につなげる',
  SLIDE_G: '徹底的に深掘り',
  SLIDE_H: 'パラダイムシフト',
  SLIDE_I: 'すべてを10倍に',
  SLIDE_J: '本日のまとめ',
  SLIDE_K: '最後にもう一点',
  LAST: 'ご質問は？'
};
// Hits needed per stage: keycaps off -> screen cracked -> power dead. The laptop itself is the progress bar.
const TARGETS = [6, 8, 10];
// The deck: one entry per page, [config text id, drawing]. Pages turn on meeting time alone, never on punches.
// The final page is LAST ("ご質問は？"): reaching it with the laptop still alive loses the round.
const PAGES = [['SLIDE_A', 'bars'], ['SLIDE_B', 'venn'], ['SLIDE_C', 'rocket'], ['SLIDE_D', 'loop'], ['SLIDE_E', 'pie'], ['SLIDE_F', 'gauge'], ['SLIDE_G', 'dive'], ['SLIDE_H', 'steps'], ['SLIDE_I', 'big'], ['SLIDE_J', 'bullets'], ['SLIDE_K', 'target']];
const DECK = PAGES.length + 1;
const STROKE = 320; // one full wind-up + slam
const IMPACT = 118; // ms into the stroke when the paw lands (pose swap, thump and damage share this frame)
const REACTION = 180; // default ms after the "!" appears in which a punch already under way (or a press just landing) is forgiven
const INK = '#111112'; // everything drawn or written is black, white or grey: no accent colours
const PAPER = '#f6f4ee';
const FONT = "'Anton','Impact','Haettenschweiler','Arial Narrow Bold',sans-serif"; // the game's own voice: classic meme caption
const DECK_FONT = "'Comic Relief','Comic Sans MS','Chalkboard SE',cursive,sans-serif"; // the boss's slides: a different voice on purpose
function newRound() {
  return {
    mode: 'ready',
    gaze: 'talk',
    time: 0,
    total: 22000,
    left: 1650,
    held: false,
    strike: 0,
    impact: false,
    hits: 0,
    damage: 0,
    beat: 0,
    burst: 0,
    turns: 0,
    warnAge: 0,
    endAge: 0,
    frozenPose: 'CAT_PUNCH',
    lastDamage: -1000
  };
}
function stateView(g) {
  const losing = g.mode === 'caught',
    winning = g.mode === 'won',
    late = g.mode === 'late';
  // Each ending has its own face: busted, evil grin, or slumped through the whole meeting.
  const cat = losing ? g.endAge < 430 ? g.frozenPose : 'CAT_CAUGHT' : winning ? g.endAge < 370 ? 'CAT_PUNCH' : 'CAT_EVIL' : late ? 'CAT_DEFEATED' : g.held ? g.impact ? 'CAT_PUNCH' : 'CAT_WINDUP' : 'CAT_INNOCENT';
  // The lean-in stare is reserved for actually being caught. A normal turn is just the side glance, then back to the slide.
  const boss = losing ? 'BOSS_WATCH' : winning ? g.endAge >= 520 ? 'BOSS_FURIOUS' : 'BOSS_POINT' : late ? 'BOSS_HAPPY' : g.gaze !== 'talk' ? 'BOSS_GLANCE' : Math.floor(g.time / 520) % 2 ? 'BOSS_TALK' : 'BOSS_POINT';
  const page = late ? DECK : Math.min(DECK - 1, Math.floor((DECK - 1) * g.time / g.total) + 1);
  return {
    mode: g.mode,
    gaze: g.gaze,
    cat,
    boss,
    held: g.held,
    damage: g.damage,
    hits: g.hits,
    beat: g.beat,
    burst: g.burst,
    page,
    lastSlide: late,
    dead: winning,
    // the how-to is only an opening cue: there on the first screen and through the boss's first glance, then gone for the round
    hint: g.mode === 'ready' || g.mode === 'playing' && g.turns === 0,
    fresh: g.time - g.lastDamage < 470,
    dark: winning && g.endAge >= 1100,
    settled: losing && g.endAge >= 430 || winning && g.endAge >= 1100 || late && g.endAge >= 600
  };
}
function play(key, once = false) {
  if (once) window.SFX?.playOnce(key);else window.SFX?.play(key);
}
function caught(g) {
  g.frozenPose = g.held && !g.impact ? 'CAT_WINDUP' : 'CAT_PUNCH';
  g.mode = 'caught';
  g.gaze = 'watch';
  g.held = false;
  g.endAge = 0;
  play('caught', true);
}
function step(g, dt, warningMs, pace, meetingMs, reactMs) {
  g.total = meetingMs;
  if (g.mode === 'ready') return;
  if (g.mode !== 'playing') {
    g.endAge += dt;
    return;
  }
  g.time += dt;
  g.left -= dt;
  if (g.left <= 0) {
    if (g.gaze === 'talk') {
      g.gaze = 'warning';
      g.warnAge = 0;
      g.left = warningMs;
      play('warning');
    } else if (g.gaze === 'warning') {
      // warning over: still punching = caught. Otherwise his eyes stay on the cat for one short beat
      // (same glance pose, a press in it is also caught) and he turns back.
      g.gaze = 'watch';
      g.left = 320 + Math.random() * 120;
      if (g.held) {
        caught(g);
        return;
      }
    } else {
      g.gaze = 'talk';
      g.turns++;
      g.left = ([2060, 1640, 1180][g.damage] + Math.random() * 360) * pace;
    }
  }
  if (g.gaze === 'warning') g.warnAge += dt;
  if (g.held) {
    g.strike += dt;
    if (!g.impact && g.strike >= IMPACT) {
      // once the "!" has been up longer than the reaction time, a paw that lands is seen: caught mid-punch
      if (g.gaze === 'warning' && g.warnAge >= reactMs) {
        g.impact = true;
        caught(g);
        return;
      }
      g.impact = true;
      g.hits++;
      g.beat++;
      g.burst = g.damage;
      if (g.hits === TARGETS[g.damage]) {
        g.damage++;
        g.hits = 0;
        g.lastDamage = g.time;
        play(['keycap', 'glass', 'win'][g.damage - 1], g.damage === 3);
        if (g.damage === 3) {
          g.mode = 'won';
          g.endAge = 0;
          g.held = false;
          return;
        }
      } else play('punch');
    }
    if (g.strike >= STROKE) {
      g.strike -= STROKE;
      g.impact = false;
    }
  }
  // the deck runs on meeting time alone. Reaching the last slide with the laptop still alive loses the round.
  if (g.time >= g.total) {
    g.mode = 'late';
    g.held = false;
    g.endAge = 0;
    play('caught', true);
  }
}
function sceneAsset(id, cfg) {
  return cfg[id] || IMAGES[id];
}

// flat, mono slide drawings; one idea per page, nothing to read
const LIGHT = '#d9d6ce',
  MID = '#8d8d92';
function SlideArt({
  kind
}) {
  const line = {
    fill: 'none',
    stroke: INK,
    strokeWidth: 6,
    strokeLinecap: 'round',
    strokeLinejoin: 'round'
  };
  switch (kind) {
    case 'bars':
      return <g transform="translate(0 -6) scale(1 .94)" style={{
        transformOrigin: '0 123px'
      }}>
      <path fill={LIGHT} d="M40 118v-8h16v8zm25 0V99h16v19zm26 0V92h16v26zm27 0V85h16v33zm26 0V68h17v50zm27 0V58h17v60z" />
      <path d="M35 123h172" stroke={INK} strokeWidth="1.8" />
      <path fill={INK} d="M43 103Q72 103 93 88L112 93Q149 74 181 48l-7-1 24-12-7 25-3-8Q148 88 112 101l-19-5q-25 15-49 15z" /></g>;
    case 'venn':
      return <g><circle cx="98" cy="86" r="31" fill={LIGHT} /><circle cx="142" cy="86" r="31" fill={MID} opacity=".55" />
      <circle cx="98" cy="86" r="31" fill="none" stroke={INK} strokeWidth="2.5" /><circle cx="142" cy="86" r="31" fill="none" stroke={INK} strokeWidth="2.5" />
      <path d="M120 64a31 31 0 0 1 0 44a31 31 0 0 1 0-44z" fill={INK} /></g>;
    case 'rocket':
      return <g><path fill={LIGHT} d="M40 118v-6h18v6zm28 0v-12h18v12zm28 0V96h18v22z" /><path d="M35 119h172" stroke={INK} strokeWidth="1.8" />
      <path {...line} strokeWidth="8" d="M46 108Q120 104 182 58" /><path fill={INK} d="M168 48l40-8-14 38z" /></g>;
    case 'loop':
      return <g><path {...line} d="M42 106C84 112 110 104 114 84C118 62 86 58 84 80C82 104 134 100 188 66" /><path fill={INK} d="M176 52l34 2-18 29z" /></g>;
    case 'pie':
      return <g><circle cx="84" cy="86" r="33" fill={LIGHT} stroke={INK} strokeWidth="2.5" /><path d="M84 86V53A33 33 0 0 1 113 102Z" fill={INK} />
      <path d="M136 68h66M136 86h48M136 104h58" stroke={LIGHT} strokeWidth="8" strokeLinecap="round" /></g>;
    case 'gauge':
      return <g><path d="M64 114A61 61 0 0 1 186 114" fill="none" stroke={LIGHT} strokeWidth="13" strokeLinecap="round" />
      <path d="M125 114L171 70" stroke={INK} strokeWidth="6" strokeLinecap="round" /><circle cx="125" cy="114" r="8" fill={INK} /></g>;
    case 'dive':
      return <g><path d="M35 62h172" stroke={LIGHT} strokeWidth="3" strokeDasharray="5 6" /><path {...line} d="M42 58L78 64L104 112L132 98L156 104L190 60" /><path fill={INK} d="M178 50l30-4-9 31z" /></g>;
    case 'steps':
      return <g><path fill={LIGHT} d="M40 120V102H80V84H120V66H160V54H204V120Z" /><path {...line} strokeWidth="5" d="M40 102H80V84H120V66H160V54H190" /><path fill={INK} d="M186 42l24 12-24 12z" /></g>;
    case 'big':
      return <g fontFamily={DECK_FONT}><text x="34" y="106" fill={INK} fontSize="46" fontWeight="700" letterSpacing="-1">1000%</text><path d="M36 117h150" stroke={LIGHT} strokeWidth="7" strokeLinecap="round" /></g>;
    case 'bullets':
      return <g>{[62, 84, 106].map((y, i) => <g key={y}><circle cx="43" cy={y} r="5" fill={INK} /><path d={'M58 ' + y + 'h' + [132, 96, 118][i]} stroke={LIGHT} strokeWidth="9" strokeLinecap="round" /></g>)}</g>;
    case 'target':
      return <g><circle cx="112" cy="86" r="34" fill={LIGHT} /><circle cx="112" cy="86" r="22" fill={PAPER} /><circle cx="112" cy="86" r="10" fill={INK} />
      <path d="M116 82L176 56" stroke={INK} strokeWidth="5" strokeLinecap="round" /><path d="M168 48l26 2-14 20z" fill={INK} /></g>;
    default:
      return null;
  }
}
function Projector({
  v,
  copy
}) {
  const last = v.lastSlide,
    entry = PAGES[Math.min(v.page, PAGES.length) - 1];
  const heading = String(last ? copy.LAST : copy[entry[0]]);
  // pager: one cell per page. It is the round's clock and has nothing to do with how many punches landed.
  const X0 = 36,
    X1 = 184,
    GAP = 2.4,
    CELL = (X1 - X0 - GAP * (DECK - 1)) / DECK;
  const lit = !v.dark && !v.dead;
  return <g aria-label={v.dark ? 'プロジェクター停止中' : v.dead ? copy.NOSIGNAL : heading} data-page={v.page} data-pages={DECK}>
    <defs><clipPath id="proj-clip"><path d="M24 16H231V141H24Z" /></clipPath></defs>
    {/* stand: the pole runs down behind the laptop to the floor */}
    <path d="M127 143V338" stroke={INK} strokeWidth="4" strokeLinecap="round" />
    <path d="M127 150l-3 12h6z" fill={INK} />
    <rect x="27" y="19" width="208" height="128" fill="#1b1a17" opacity=".2" filter="url(#soft)" />
    <path d="M23 15H232V142H23Z" fill={lit ? PAPER : '#2b2b30'} stroke={INK} strokeWidth="1.4" />
    <path d="M20 14H235M22 143H233" stroke={INK} strokeWidth="5" strokeLinecap="round" />
    {lit && v.damage === 2 && v.beat > 0 && <path key={'blink' + v.beat} className="blink" d="M24 16H231V141H24Z" fill="#111112" />}
    {/* laptop dead = the feed is gone mid-deck. This is the win, so it must not look like the talk finishing. */}
    {v.dead && !v.dark && <g className="nosignal" fontFamily="Arial,Helvetica,sans-serif"><rect x="92" y="68" width="70" height="20" rx="3" fill="#111112" />
      <text x="127" y="82" textAnchor="middle" fill="#f6f4ee" fontSize="10" fontWeight="700">{String(copy.NOSIGNAL).toLowerCase()}</text></g>}
    {lit && <g clipPath="url(#proj-clip)">
      {/* a new key per page remounts the slide, so every page turn replays the flip */}
      <g key={last ? 'last' : 'page' + v.page} className={last || v.page > 1 ? 'page-turn' : undefined} fontFamily={DECK_FONT} data-part="slide">
        {last ? <text x="127" y="86" textAnchor="middle" fill={INK} fontSize="21" fontWeight="700" textLength={heading.length > 17 ? 176 : undefined} lengthAdjust="spacingAndGlyphs">{heading}</text> : <><text x="35" y="40" fill={INK} fontSize={heading.length > 13 ? 14.5 : 18} fontWeight="700" textLength={heading.length > 20 ? 176 : undefined} lengthAdjust="spacingAndGlyphs">{heading}</text>
          <SlideArt kind={entry[1]} /></>}
      </g>
      <g role="progressbar" aria-label="スライド" aria-valuemin={1} aria-valuemax={DECK} aria-valuenow={v.page} fontFamily={DECK_FONT}>
        {Array.from({
          length: DECK
        }, (_, i) => <rect key={i} x={X0 + i * (CELL + GAP)} y="129.5" width={CELL} height="5" rx="1.5" fill={i < v.page ? INK : LIGHT} className={i === v.page - 1 && v.page >= DECK - 3 && !last ? 'hurry' : undefined} />)}
        <text x="222" y="135.5" textAnchor="end" fill={INK} fontSize="9" fontWeight="700">{v.page}/{DECK}</text>
      </g>
    </g>}
  </g>;
}
const bossBox = {
  BOSS_POINT: [176, -2, 194, 161],
  BOSS_TALK: [191, -2, 180, 161],
  BOSS_GLANCE: [232, -1, 136, 162],
  BOSS_WATCH: [202, 10, 171, 159],
  BOSS_FURIOUS: [206, 2, 168, 161],
  BOSS_HAPPY: [156, 12, 222, 150]
};
const catBox = {
  CAT_INNOCENT: [160, 142, 188, 216],
  CAT_WINDUP: [174, 139, 183, 217],
  CAT_PUNCH: [126, 160, 230, 178],
  CAT_CAUGHT: [158, 142, 193, 216],
  CAT_EVIL: [168, 142, 173, 216],
  CAT_DEFEATED: [158, 152, 187, 206]
};
// Every pose stays mounted and decoded; only visibility flips, so a pose swap can never show an empty frame.
function Actor({
  id,
  cfg,
  boss = false
}) {
  const boxes = boss ? bossBox : catBox;
  return <g data-actor={boss ? 'boss' : 'cat'} data-pose={id}>{Object.keys(boxes).map(pose => {
      const [x, y, w, h] = boxes[pose];
      return <image key={pose} href={sceneAsset(pose, cfg)} x={x} y={y} width={w} height={h} preserveAspectRatio="xMidYMax meet" visibility={pose === id ? 'visible' : 'hidden'} aria-hidden={pose !== id} />;
    })}</g>;
}

/* ---- laptop: hand-drawn, base and desk never move; all progress is drawn here ---- */
const KEY_MATRIX = 'matrix(1 -.017 .69 .58 51 311)';
// keycaps leave nearest-the-paw first
const KEY_ORDER = (() => {
  const all = [];
  for (let r = 0; r < 3; r++) for (let k = 0; k < 9; k++) all.push({
    id: r + '-' + k,
    d: Math.hypot(k * 11.2 + 4.5 - 81, r * 8.8 + 3 - 26)
  });
  return all.sort((a, b) => a.d - b.d).map(o => o.id);
})();
const KEYS_GONE = [0, 4, 9, 14, 19, 23, 27];
const LANDED = [[150, 353, -14], [124, 357, 9], [176, 358, -6], [98, 354, 16], [196, 353, -20], [72, 358, -8], [214, 357, 12], [48, 354, 20], [110, 350, -30], [164, 351, 24], [84, 352, 6], [204, 349, -10]];
const SHARDS = [[60, 353, 10], [92, 359, -25], [136, 352, 40], [182, 355, -12], [30, 357, 30], [118, 360, -50]];
const CRACKS = ['M106 268l8-12-2-14', 'M106 268l14 4 12-6 14 3', 'M106 268l-10 9 3 12-7 10', 'M106 268l-16-5-12 4-14-6', 'M114 256l12-6 6-8', 'M96 277l-18 3-10 10-12 2', 'M120 272l6 12-3 10 8 6', 'M90 263l-6-10-12-6-4-6'];
const HOLES = [[3, 'M99 259l13-6 10 9-5 14-15 3-7-9z'], [5, 'M66 248l14 2 2 13-12 5-8-9z'], [7, 'M126 279l13-6 9 11-8 12-13-3z']];
const PUFFS = [[150, 292, 9], [161, 274, 12], [146, 256, 15], [163, 236, 18], [149, 214, 21]];
const SCREEN = 'M38 240l110 1 13 61-115-2z';
// Destruction is meant to be loud: keys spray, the lid buckles off its hinge a little more with every hit, glass
// drops out, springs pop, smoke builds, and the dead laptop is a wreck. Only the base footprint and the desk stay put.
function Laptop({
  v
}) {
  const off = v.damage === 3;
  const hit = v.mode === 'playing' && v.cat === 'CAT_PUNCH';
  const keysGone = v.damage > 0 ? 27 : KEYS_GONE[Math.min(v.hits, 6)];
  const gone = new Set(KEY_ORDER.slice(0, keysGone));
  const cracks = v.damage >= 2 ? CRACKS.length : v.damage === 1 ? Math.min(v.hits, CRACKS.length) : 0;
  const dying = v.damage === 2 ? v.hits : 0;
  const landed = v.damage > 0 ? LANDED.length : [0, 2, 4, 6, 8, 10][Math.min(v.hits, 5)];
  const shards = v.damage >= 2 ? SHARDS.length : v.damage === 1 ? Math.min(SHARDS.length, Math.floor(v.hits * .8)) : 0;
  const puffs = off ? PUFFS.length : Math.min(PUFFS.length, Math.floor(dying / 2));
  // lid: pops off the left hinge and leans further back as the damage piles up; a small jolt on every landed punch
  const lean = off ? 27 : v.damage === 2 ? 7.2 + 1.3 * v.hits : v.damage === 1 ? .9 * v.hits : 0;
  const skew = off ? -20 : v.damage === 2 ? -9.6 - .8 * v.hits : v.damage === 1 ? -1.2 * v.hits : 0;
  const jolt = hit ? v.beat % 2 ? 1.4 : -1.4 : 0;
  const lid = 'translate(' + (off ? 6 : 0) + ' ' + (off ? 9 : 0) + ') translate(150 308) rotate(' + (lean + jolt) + ') skewX(' + skew + ') translate(-150 -308)';
  return <g stroke={INK} strokeLinejoin="round" strokeLinecap="round" data-part="laptop" data-keys-left={27 - keysGone} data-cracks={cracks} data-off={off} data-lean={Math.round(lean)}>
    <defs><clipPath id="lap-screen"><path d={SCREEN} /></clipPath></defs>
    <path d="M47 340c-8 1-15 3-20 8-16 19 4 36 14 11s-26-37-24-64 32-21 31-44 56-42 106-44 83-13 100-43" fill="none" stroke={INK} strokeWidth="2.4" />
    {puffs > 0 && <g stroke="none" data-part="smoke">{PUFFS.slice(0, puffs).map(([x, y, r], i) => <circle key={i} className={'puff p' + i % 3} cx={x} cy={y} r={off ? r * 1.25 : r} fill={off ? '#4a4a50' : '#7c7c82'} opacity={off ? .8 : .6} />)}</g>}
    <g transform={lid} data-part="lid">
      <path d="M32 237q0-4 5-4l112 1q4 0 5 5l15 71-122-2z" fill="#3a3a40" strokeWidth="3.4" />
      <path d={SCREEN} fill={off ? '#17171a' : '#eef3f8'} strokeWidth="1.5" />
      {!off && <g stroke="none" transform={cracks ? 'translate(' + (cracks % 2 ? 2 : -2) + ' ' + (cracks > 4 ? 3 : 0) + ') skewX(' + -cracks * 1.5 + ')' : undefined} style={{
        transformOrigin: '100px 270px'
      }}><path d="M50 253h41v4H50z M51 261h24v2H51z" fill="#b4bcc6" /><path d="M65 287l20-9 13 3 27-21-1-5 13-3-4 14-4-3-28 25-15-3-19 9z" fill="#2b2b30" /></g>}
      {dying > 0 && <g clipPath="url(#lap-screen)" stroke="none" data-part="glitch" className="dying">
        {Array.from({
          length: dying + 2
        }, (_, i) => <path key={i} d={'M30 ' + (243 + i * 37 % 56) + 'h140v' + (3.5 + i % 3 * 2.4) + 'h-140z'} fill={['#111112', '#ffffff', '#8d8d92'][i % 3]} opacity=".9" transform={'translate(' + (i * 13 % 13 - 6) + ' 0)'} />)}
        <path d={SCREEN} fill="#0c0c10" opacity={Math.min(.7, .15 + dying * .065)} />
      </g>}
      {cracks > 0 && <g fill="none" stroke={off ? '#b9b9be' : INK} strokeWidth="2.3" data-part="cracks">
        {CRACKS.slice(0, cracks).map((d, i) => <path key={i} d={d} />)}
        {HOLES.filter(([n]) => cracks >= n).map(([n, d]) => <path key={n} d={d} fill={off ? '#000' : '#17171a'} stroke={off ? '#8d8d92' : '#ffffff'} strokeWidth="1.6" />)}
        {cracks >= 6 && <path d="M92 292l10-14 8 15z" fill={off ? '#3a3a40' : '#ffffff'} strokeWidth="1.4" />}
      </g>}
      {v.burst >= 1 && v.beat > 0 && !off && <path key={'flash' + v.beat} className="flash" d={SCREEN} fill="#ffffff" stroke="none" />}
    </g>
    <path d="M46 307l122 1 48 32-151 8-30-7z" fill="#e6e3dc" strokeWidth="2.8" />
    <path d="M35 339l31 5 150-7-1 7-150 8-30-8z" fill="#a7a39b" strokeWidth="2" />
    <g transform={KEY_MATRIX} strokeWidth="1">
      {Array.from({
        length: 3
      }, (_, r) => Array.from({
        length: 9
      }, (_, k) => gone.has(r + '-' + k) ? <rect key={r + '-' + k} x={k * 11.2 + 1.6} y={r * 8.8 + 1.4} width="5.8" height="3.3" rx=".8" fill="#9d9990" stroke="none" /> : <rect key={r + '-' + k} x={k * 11.2} y={r * 8.8} width="9" height="6.1" rx="1" fill="#2b2b30" />))}
      <rect x="98" y="10" width="25" height="17" rx="2" fill="#9d9990" />
      {v.damage === 0 && <g data-part="keycap"><rect x="97" y="6" width="26" height="18" rx="2.5" fill="#2b2b30" strokeWidth="2" /><path d="M102 15h14l-3-3m3 3-3 3" fill="none" stroke="#f6f4ee" strokeWidth="2" /></g>}
      <rect x="24" y="29" width="39" height="10" rx="2" fill="#cfcbc3" />
    </g>
    {/* the deck itself gives way: dents, then cracks, then it splits */}
    {v.damage >= 1 && <g fill="none" strokeWidth="1.8" data-part="deck-damage">
      <path d="M96 316l8 6-5 6M152 318l-7 5 6 6" />
      {(v.damage >= 2 || v.hits >= 4) && <path d="M70 312l14 8-6 7 16 6-4 9M186 322l-10 6 8 7-6 7" />}
      {dying >= 5 && <path d="M118 309l8 8-7 7 11 8-6 9" strokeWidth="2.6" />}
      {off && <path d="M112 308l10 9-8 7 12 8-6 10 8 4 6-11-10-8 8-8-11-9 4-9z" fill="#17171a" strokeWidth="1.6" />}
    </g>}
    {/* springs pop out once the keys are gone */}
    {v.damage >= 1 && <path className="spring" d="M126 322c-9-3 9-6 0-9s9-6 0-9s9-6 0-9s9-6 0-9" fill="none" strokeWidth="2.2" />}
    {v.damage >= 2 && <path className="spring" d="M84 326c-8-3 8-5 0-8s8-5 0-8s8-5 0-8" fill="none" strokeWidth="2.2" />}
    <path d="M61 307l24 .2m42 0h23" strokeWidth="3.2" />
    <circle cx="203" cy="342" r="1.8" fill={off ? '#3a3a40' : '#ffffff'} stroke="none" className={dying > 0 ? 'led-dying' : undefined} />
    <path d="M40 340l9-2" strokeWidth="5" />
    {/* knocked-off keycaps and broken glass pile up on the cart */}
    <g strokeWidth="1.1" data-part="landed">{LANDED.slice(0, landed).map(([x, y, r], i) => <path key={i} transform={'translate(' + x + ' ' + y + ') rotate(' + r + ')'} d="M0 0l8-1.6 3.2 3-1.4 2.6-8.4 1.2-2.6-2.4z" fill="#2b2b30" />)}
      {SHARDS.slice(0, shards).map(([x, y, r], i) => <path key={'s' + i} transform={'translate(' + x + ' ' + y + ') rotate(' + r + ')'} d="M0 0l9-3 3 6-7 3z" fill="#eef3f8" />)}</g>
    {/* comic impact burst where the paw lands; it grows with the damage */}
    {hit && <path key={'pow' + v.beat} className="pow" transform={'translate(146 326) scale(' + [1, 1.3, 1.6][Math.min(2, v.damage)] + ')'} d="M0.0 -13.0 L2.1 -5.6 L8.4 -10.0 L5.2 -3.0 L12.8 -2.3 L5.9 1.0 L11.3 6.5 L3.9 4.6 L4.4 12.2 L0.0 6.0 L-4.4 12.2 L-3.9 4.6 L-11.3 6.5 L-5.9 1.0 L-12.8 -2.3 L-5.2 -3.0 L-8.4 -10.0 L-2.1 -5.6Z" fill="#ffffff" strokeWidth="1.6" />}
  </g>;
}
function LooseKey({
  v
}) {
  if (!v.damage) return null;
  return <g className={v.fresh && v.damage === 1 ? 'key fly-key' : 'key'} transform="translate(156 352)">
    <path d="M0 0l12-3 5 5-2 4-13 2-4-4z" fill="#2b2b30" stroke={INK} strokeWidth="1.4" />
    <path d="M2 1l9-2" stroke="#8d8d92" strokeWidth="1.5" />
  </g>;
}
// one burst per landed punch, restarted by key: caps, glass or sparks depending on what is being broken
function Burst({
  v
}) {
  if (!v.beat) return null;
  const s = v.burst;
  return <g key={'burst' + v.beat} data-part="burst" stroke={INK} strokeWidth="1" strokeLinejoin="round">
    {s === 0 && [1, 2, 3, 4, 5].map(i => <path key={i} className={'bit b' + i} d="M0 0l8-1.6 3.2 3-1.4 2.6-8.4 1.2-2.6-2.4z" fill="#2b2b30" />)}
    {s === 1 && [1, 2, 3, 4, 5].map(i => <path key={i} className={'bit g' + i} d="M0 0l9-4 3 8z" fill="#ffffff" />)}
    {s === 2 && [1, 2, 3, 4].map(i => <path key={i} className={'bit s' + i} d="M0 0l4-12 3 8 8-4-7 11z" fill="#ffffff" strokeWidth=".9" />)}
  </g>;
}
// The room is registered to the same scale as the people in it (about 190 scene units per metre at the back wall):
// its skirting board lands at y=338, just behind the cart top, so the lectern and the boss stand on the floor
// instead of floating. A second copy, clipped to carpet only, keeps the floor going under the button.
const ROOM = {
  x: -34,
  y: -286,
  w: 590,
  h: 786,
  floor: 338
};
function Room({
  cfg
}) {
  const href = sceneAsset('ROOM', cfg);
  return <g data-part="room">
    <defs><clipPath id="more-carpet"><rect x="-400" y={ROOM.y + ROOM.h - 2} width="1200" height="170" /></clipPath>
      <filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="7" /></filter></defs>
    <image href={href} x={ROOM.x} y={ROOM.y} width={ROOM.w} height={ROOM.h} preserveAspectRatio="none" />
    <image href={href} x={ROOM.x} y={ROOM.y + 152} width={ROOM.w} height={ROOM.h} preserveAspectRatio="none" clipPath="url(#more-carpet)" />
    {/* soft wall shadows seat the presenter and the lectern against the wall */}
    <g filter="url(#soft)" fill="#1b1a17" opacity=".2"><ellipse cx="318" cy="96" rx="58" ry="84" /><rect x="262" y="140" width="138" height="200" rx="10" /></g>
  </g>;
}
function Scene({
  v,
  cfg,
  copy,
  width,
  height,
  left,
  top
}) {
  return <svg className="scene" viewBox="0 0 400 449" width={width} height={height} style={{
    left: left + 'px',
    top: top + 'px'
  }} aria-label="会議室で発表する上司とパソコンの横にいる猫">
    <Room cfg={cfg} /><Projector v={v} copy={copy} /><Actor id={v.boss} cfg={cfg} boss /><image href={sceneAsset('LECTERN', cfg)} x="233" y="123" width="147" height="212" />
    <image href={sceneAsset('CART', cfg)} x="4" y="317" width="385" height="236" preserveAspectRatio="xMidYMin meet" /><ellipse cx="249" cy="351" rx="81" ry="8" fill="#000" opacity=".2" />
    <Laptop v={v} /><LooseKey v={v} /><Actor id={v.cat} cfg={cfg} /><Burst v={v} />
    {/* warning: a "!" pops beside the boss for exactly as long as his eyes are off the slide */}
    {v.mode === 'playing' && v.gaze !== 'talk' && <text className="alert" data-part="alert" x="356" y="54" textAnchor="middle" fontFamily={FONT} fontSize="60" fill="#fff" stroke="#000" strokeWidth="7" strokeLinejoin="round" style={{
      paintOrder: 'stroke'
    }}>!</text>}
  </svg>;
}
const CSS = `
@font-face{font-family:'Anton';src:url('./assets/font-anton.woff') format('woff');font-display:block}
@font-face{font-family:'Comic Relief';font-weight:700;src:url('./assets/font-comic-relief-bold.woff') format('woff');font-display:block}
*{box-sizing:border-box}html,body,#root{width:100%;height:100%;margin:0;overflow:hidden}body{background:#0b0b0c;color:#0b0b0c;font-family:Arial,Helvetica,sans-serif}
#root{display:grid;place-items:center;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
.game{width:100%;height:100%;max-width:min(100%,max(480px,78vh));position:relative;isolation:isolate;background:linear-gradient(#a69f92 0 60%,#605e59 60%);overflow:hidden;touch-action:none;-webkit-tap-highlight-color:transparent}
/* Classic image macro: the picture fills the frame, TOP TEXT and BOTTOM TEXT sit on it in white caps with a black outline. */
.art{position:absolute;inset:0;overflow:hidden;pointer-events:none}
.scene{position:absolute;display:block;overflow:visible}
.top,.foot{position:absolute;z-index:2;left:calc(var(--edge) + env(safe-area-inset-left,0px));right:calc(var(--edge) + env(safe-area-inset-right,0px))}
.top{top:0;padding-top:calc(40px + env(safe-area-inset-top,0px));pointer-events:none}
.foot{bottom:0;padding-bottom:calc(47px + env(safe-area-inset-bottom,0px));display:flex;flex-direction:column;gap:8px}
.cap{position:relative;z-index:0;margin:0;font-family:${FONT};font-weight:400;text-transform:uppercase;text-align:center;color:#fff;letter-spacing:.012em;overflow-wrap:anywhere;pointer-events:none}
.cap:before{content:attr(data-text);position:absolute;left:0;top:0;width:100%;z-index:-1;color:#000;-webkit-text-stroke:.2em #000;text-shadow:0 .05em 0 #000}
h1.cap{font-size:var(--title);line-height:1.1;min-height:calc(var(--title)*1.1)}
p.cap{font-size:var(--sub);line-height:1.14;min-height:calc(var(--sub)*1.14)}
.lines{display:flex;flex-direction:column;pointer-events:none}
.pop{animation:pop .16s steps(2,end) both}@keyframes pop{0%{transform:scale(1.16)}100%{transform:scale(1)}}
.btn{display:flex;align-items:center;justify-content:center;width:100%;min-height:var(--btnh);margin:0;padding:6px 18px;border:4px solid #000;border-radius:14px;
  background:#fff;color:#000;box-shadow:0 5px 0 #000;font:400 var(--btn)/1.05 ${FONT};letter-spacing:.05em;text-transform:uppercase;text-align:center;overflow-wrap:anywhere;
  cursor:pointer;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;appearance:none;-webkit-appearance:none}
.punch.down{transform:translateY(4px);box-shadow:0 1px 0 #000;background:#d8d8d8}
.punch:disabled{opacity:.5;cursor:default}
.retry{touch-action:manipulation}
.btn:focus-visible{outline:3px solid #fff;outline-offset:3px}
.hurry{animation:hurry .5s steps(1,end) infinite}@keyframes hurry{0%{opacity:1}50%{opacity:.45}}
.game:focus{outline:none}.fly-key{animation:fly .45s ease-out both}
@keyframes fly{0%{transform:translate(168px,321px) rotate(-30deg)}45%{transform:translate(147px,294px) rotate(-100deg)}100%{transform:translate(156px,352px)}}
.bit{animation:.5s ease-out both}
.b1{animation-name:b1}.b2{animation-name:b2}.b3{animation-name:b3}.b4{animation-name:b4}.b5{animation-name:b5}.g1{animation-name:g1}.g2{animation-name:g2}.g3{animation-name:g3}.g4{animation-name:g4}.g5{animation-name:g5}.s1{animation-name:s1}.s2{animation-name:s2}.s3{animation-name:s3}.s4{animation-name:s4}
@keyframes b1{0%{transform:translate(146px,322px)}45%{transform:translate(104px,250px) rotate(-200deg)}100%{transform:translate(70px,345px) rotate(-420deg);opacity:0}}
@keyframes b2{0%{transform:translate(150px,320px)}45%{transform:translate(176px,236px) rotate(180deg)}100%{transform:translate(214px,346px) rotate(380deg);opacity:0}}
@keyframes b3{0%{transform:translate(142px,324px)}45%{transform:translate(132px,262px) rotate(120deg)}100%{transform:translate(110px,350px) rotate(260deg);opacity:0}}
@keyframes b4{0%{transform:translate(148px,322px)}45%{transform:translate(68px,274px) rotate(-150deg)}100%{transform:translate(24px,350px) rotate(-300deg);opacity:0}}
@keyframes b5{0%{transform:translate(152px,322px)}45%{transform:translate(150px,224px) rotate(90deg)}100%{transform:translate(158px,300px) rotate(200deg);opacity:0}}
@keyframes g1{0%{transform:translate(106px,266px)}100%{transform:translate(52px,212px) rotate(-140deg);opacity:0}}
@keyframes g2{0%{transform:translate(108px,268px)}100%{transform:translate(170px,222px) rotate(160deg);opacity:0}}
@keyframes g3{0%{transform:translate(104px,270px)}100%{transform:translate(86px,340px) rotate(90deg);opacity:0}}
@keyframes g4{0%{transform:translate(110px,262px)}100%{transform:translate(120px,196px) rotate(-80deg);opacity:0}}
@keyframes g5{0%{transform:translate(100px,270px)}100%{transform:translate(20px,300px) rotate(200deg);opacity:0}}
@keyframes s1{0%{transform:translate(150px,318px) scale(.6)}100%{transform:translate(112px,268px) scale(1.5) rotate(-40deg);opacity:0}}
@keyframes s2{0%{transform:translate(156px,320px) scale(.6)}100%{transform:translate(196px,274px) scale(1.5) rotate(50deg);opacity:0}}
@keyframes s3{0%{transform:translate(152px,314px) scale(.6)}100%{transform:translate(154px,250px) scale(1.4);opacity:0}}
@keyframes s4{0%{transform:translate(120px,300px) scale(.6)}100%{transform:translate(80px,268px) scale(1.4) rotate(-90deg);opacity:0}}
.flash{animation:flash .16s steps(2,end) both}@keyframes flash{0%{opacity:.75}100%{opacity:0}}
.led-dying{animation:led .28s steps(1,end) infinite}@keyframes led{0%{opacity:1}50%{opacity:.15}}
.alert{transform-box:fill-box;transform-origin:50% 100%;animation:alert .18s steps(3,end) both}@keyframes alert{0%{transform:scale(.3)}60%{transform:scale(1.25)}100%{transform:scale(1)}}
.nosignal{animation:hurry .5s steps(1,end) 2}
.puff{animation:puff 1.3s ease-in-out infinite alternate}.p1{animation-delay:-.4s}.p2{animation-delay:-.8s}@keyframes puff{from{transform:translate(-2px,2px)}to{transform:translate(3px,-5px)}}
.pow{animation:pow .2s steps(2,end) both}@keyframes pow{0%{opacity:1}100%{opacity:0}}
.blink{animation:blink .16s steps(2,end) both}@keyframes blink{0%{opacity:.45}100%{opacity:0}}
.dying{animation:dying .22s steps(1,end) infinite}@keyframes dying{0%{opacity:1}50%{opacity:.7}}
.spring{animation:spring .5s ease-in-out infinite alternate;transform-box:fill-box;transform-origin:50% 100%}@keyframes spring{from{transform:scaleY(.92)}to{transform:scaleY(1.06)}}
.page-turn{animation:turn .22s cubic-bezier(.2,.8,.2,1) both}@keyframes turn{0%{transform:translateX(46px);opacity:0}100%{transform:none;opacity:1}}
@media (prefers-reduced-motion:reduce){.puff,.led-dying,.pop,.hurry,.dying,.spring{animation:none}}
`;
function useController(cfg) {
  const model = useRef(newRound()),
    owner = useRef(null);
  const reactMs = Math.min(600, Math.max(150, Number(cfg.REACTION) || REACTION));
  const [v, setView] = useState(() => stateView(model.current));
  const publish = () => {
    const next = stateView(model.current);
    setView(old => Object.keys(next).every(k => old[k] === next[k]) ? old : next);
  };
  function release(id) {
    if (id !== undefined && owner.current !== id) return;
    owner.current = null;
    model.current.held = false;
    model.current.strike = 0;
    model.current.impact = false;
    publish();
  }
  function press(id) {
    const g = model.current;
    if (owner.current !== null || !['ready', 'playing'].includes(g.mode)) return;
    window.SFX?.unlock();
    owner.current = id;
    if (g.mode === 'ready') g.mode = 'playing';
    // While the "!" is up, punching is being caught in the act: a new press at once, a hold on its next landed paw
    // (see step). Only the reaction time right after the "!" appears is forgiven.
    if (g.gaze === 'watch' || g.gaze === 'warning' && g.warnAge >= reactMs) {
      g.held = true;
      g.impact = false;
      caught(g);
      publish();
      return;
    }
    g.held = true;
    g.strike = 0;
    g.impact = false;
    publish();
  }
  function reset() {
    window.SFX?.stopAll();
    window.SFX?.reset();
    owner.current = null;
    model.current = newRound();
    publish();
  }
  useEffect(() => {
    let handle,
      last = null,
      paused = document.hidden;
    const frame = now => {
      // schedule first: whatever happens inside one frame (a sound call throwing, say), the round must keep running
      handle = window.requestAnimationFrame(frame);
      if (paused && !document.hidden) {
        paused = false;
        last = null;
      } // frames are being drawn, so the page is back: never stay frozen on a missed event
      try {
        if (!paused && last !== null) step(model.current, Math.min(64, now - last), Math.min(1700, Math.max(850, Number(cfg.WARNING) || 1000)), Math.max(.8, Math.min(1.4, Number(cfg.PACE) || 1)), 1000 * Math.min(40, Math.max(14, Number(cfg.MEETING) || 22)), reactMs);
      } finally {
        if (!paused && model.current.mode !== 'ready') publish();
        last = now;
      }
    };
    const pause = () => {
      paused = true;
      last = null;
      release();
      window.SFX?.stopAll();
    };
    // losing focus while still on screen (host chrome, another frame) only drops the hold; the clock stops for real backgrounding
    const drop = () => {
      release();
      window.SFX?.stopAll();
    };
    const resume = () => {
      paused = document.hidden;
      last = null;
    };
    const visibility = () => {
      if (document.hidden) pause();else resume();
    };
    const end = e => release(e.pointerId);
    window.addEventListener('blur', drop);
    window.addEventListener('pagehide', pause);
    window.addEventListener('pageshow', resume);
    document.addEventListener('visibilitychange', visibility);
    document.addEventListener('freeze', pause);
    document.addEventListener('resume', resume);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    handle = window.requestAnimationFrame(frame);
    return () => {
      window.cancelAnimationFrame(handle);
      window.removeEventListener('blur', drop);
      window.removeEventListener('pagehide', pause);
      window.removeEventListener('pageshow', resume);
      document.removeEventListener('visibilitychange', visibility);
      document.removeEventListener('freeze', pause);
      document.removeEventListener('resume', resume);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
  }, [cfg]);
  return {
    v,
    press,
    release,
    reset
  };
}
const SLOP = 28; // px the thumb may drift off the button before the hold is dropped
const CUT = 364; // scene units that must stay clear of the bottom text: boss head down to the cat's paws and the laptop base
// Anton averages about .46em per character. Long lines shrink (down to 62%) before they are allowed to wrap.
const fitPx = (text, base, avail) => Math.max(base * .62, Math.min(base, avail / (1.10 * Math.max(6, String(text).length))));
function Game({
  cfg
}) {
  const {
    v,
    press,
    release,
    reset
  } = useController(cfg);
  const host = useRef(null),
    top = useRef(null),
    foot = useRef(null);
  const [size, setSize] = useState({
    w: 350,
    h: 580,
    top: 92,
    foot: 150
  });
  useLayoutEffect(() => {
    const fit = () => {
      if (!host.current) return;
      const next = {
        w: host.current.clientWidth,
        h: host.current.clientHeight,
        top: top.current.offsetHeight,
        foot: foot.current.offsetHeight
      };
      setSize(old => Object.keys(next).every(k => old[k] === next[k]) ? old : next);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(host.current);
    observer.observe(top.current);
    observer.observe(foot.current);
    return () => observer.disconnect();
  }, []);
  const copy = {
    ...COPY,
    ...cfg
  };
  const ended = v.mode === 'caught' || v.mode === 'won' || v.mode === 'late';
  // Top text is status only: empty while playing, the verdict when the round ends.
  // Bottom text is the how-to, shown at the start and then dropped; in an ending it carries the verdict's second line.
  // The warning is not text at all: it is the boss's glance plus a "!" beside his head (see Scene).
  const tone = ended ? v.mode : 'play';
  const status = tone === 'caught' ? copy.CAUGHT : tone === 'late' ? copy.TIMEUP : tone === 'won' ? copy.WIN : '';
  const lines = tone === 'late' ? ['', copy.TIMEUP_DETAIL] : tone === 'won' ? ['', copy.WIN_DETAIL] : tone === 'caught' ? ['', copy.CAUGHT_DETAIL] : v.hint ? [copy.FIRST, copy.HOW] : ['', ''];
  const margin = Math.max(26, Math.round(size.w * .07));
  // Fit: the width cap keeps the projector frame 25px clear of the edge; the height cap keeps boss-to-paws between
  // the two captions. The picture itself always fills the frame; the cart simply carries on under the bottom text.
  const room = Math.max(140, size.h - size.top - size.foot - 10);
  const scale = Math.min((size.w - 51) / 363, room / CUT);
  const sceneTop = size.top + 6 + Math.max(0, room - CUT * scale) * .5;
  const avail = size.w - margin * 2 - 14;
  const titleBase = Math.min(56, Math.max(28, Math.min(size.w * .108, size.h * .066))),
    subBase = Math.max(20, Math.min(34, Math.min(size.w * .068, size.h * .045)));
  const styles = {
    '--edge': margin + 'px',
    '--title': titleBase + 'px',
    '--sub': subBase + 'px',
    '--btn': Math.max(24, Math.min(36, size.w * .08)) + 'px',
    '--btnh': (size.h < 600 ? 54 : 62) + 'px'
  };
  const holdDown = e => {
    if (ended || !e.isPrimary || e.button !== 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    press(e.pointerId);
  };
  const holdMove = e => {
    if (!v.held) return;
    const b = e.currentTarget.getBoundingClientRect();
    if (e.clientX < b.left - SLOP || e.clientY < b.top - SLOP || e.clientX > b.right + SLOP || e.clientY > b.bottom + SLOP) release(e.pointerId);
  };
  return <main ref={host} className="game" style={styles} tabIndex={0} aria-label={copy.TITLE} data-mode={v.mode} data-gaze={v.gaze} data-held={v.held} data-damage={v.damage} data-hits={v.hits} data-page={v.page} data-dark={v.dark} data-cat={v.cat} data-boss={v.boss} onContextMenu={e => e.preventDefault()} onKeyDown={e => {
    if (e.code === 'Space' && !e.target.closest?.('.retry')) {
      e.preventDefault();
      if (!e.repeat) press('space');
    }
  }} onKeyUp={e => {
    if (e.code === 'Space') release('space');
  }}>
    <div className="art"><Scene v={v} cfg={cfg} copy={copy} width={400 * scale} height={449 * scale} left={(size.w - 400 * scale) / 2} top={sceneTop} /></div>
    <header ref={top} className="top" aria-live="polite">
      <h1 key={tone} className={'cap' + (ended ? ' pop' : '')} data-text={status} style={{
        fontSize: fitPx(status, titleBase, avail) + 'px'
      }}>{status}</h1>
    </header>
    <div ref={foot} className="foot">
      <div className="lines" data-hint={!ended && v.hint}>{lines.map((t, i) => <p key={i} className="cap" data-text={t} style={{
          fontSize: fitPx(t, subBase, avail) + 'px'
        }}>{t}</p>)}</div>
      {/* Separate keys on purpose: without them React reuses one DOM node for both buttons, and lifting the thumb
          after an ending (press began on PUNCH, release lands on the same node, now RETRY) counts as a click and
          restarts the round before the result can be read. */}
      {ended && v.settled ? <button key="retry" type="button" className="btn retry" onClick={reset}>{v.mode === 'won' ? copy.REPLAY : copy.RETRY}</button> : <button key="punch" type="button" className={'btn punch' + (v.held ? ' down' : '')} aria-pressed={v.held} disabled={ended} onPointerDown={holdDown} onPointerMove={holdMove} onLostPointerCapture={e => release(e.pointerId)} onKeyDown={e => {
        if (e.code === 'Enter') e.preventDefault();
      }} onClick={e => e.preventDefault()}>
            {copy.PUNCH}</button>}
    </div>
  </main>;
}
function App() {
  const [cfg, setCfg] = useState(null);
  useEffect(() => {
    let alive = true;
    async function load() {
      let values = {};
      try {
        const raw = await (await fetch('./game.config.json')).json();
        for (const item of [...(raw.texts || []), ...(raw.tweaks || [])]) values[item.id] = item.value ?? item.default;
        for (const item of raw.images || []) values[item.id] = item.path;
      } catch {
        values = {};
      }
      await Promise.all(Object.keys(IMAGES).map(id => {
        const img = new window.Image();
        img.src = sceneAsset(id, values);
        return img.decode().catch(() => {});
      }));
      if (!alive) return;
      document.documentElement.lang = 'ja';
      document.title = values.TITLE || COPY.TITLE;
      window.SFX?.register(SOUNDS);
      setCfg(values);
    }
    load();
    return () => {
      alive = false;
      window.SFX?.stopAll();
    };
  }, []);
  return <><style>{CSS}</style>{cfg && <Game cfg={cfg} />}</>;
}
createRoot(document.getElementById('root')).render(<App />);

// Bundled Japanese glyph fallback is part of editable game source.
{
  const css = document.createElement("style");
  css.textContent = "@font-face{font-family:FloraJP;src:url(\"./assets/flora-jp.woff\");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}body,button,input,textarea,select,h1,h2,h3{font-family:FloraJP,system-ui,sans-serif}html[lang=ja]{line-break:strict}";
  document.head.appendChild(css);
}
document.documentElement.lang = "ja";
