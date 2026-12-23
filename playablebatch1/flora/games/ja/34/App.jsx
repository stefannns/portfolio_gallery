/*
Bundled font license (kept in source for single-file editing):
Copyright 2015 The Amatic SC Project Authors (https://github.com/googlefonts/AmaticSC)

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded, 
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.

*/
/*
 * Pasta Trio. All business logic, state, components and styles live in this file.
 * States: start -> playing -> clearing -> stage/reveal -> won; playing -> lost/paused.
 * A seeded board has a verified release-order solution. Course 3 interleaves
 * unfinished sets and swaps independent layer pairs to foil blind top picking.
 * Its one hidden prize unlocks only after
 * all normal triples are gone, then a final pick serves the secret pizza.
 * Transparent-pixel hit testing uses the SAME sprite, transform and bounds as draw.
 * Replay invalidates pending animation callbacks, stops voices and resets the timer.
 */
import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { createRoot } from 'react-dom/client';
const KINDS = ['FARFALLE', 'RIGATONI', 'SHELL', 'RAVIOLI', 'WHEEL', 'FUSILLI', 'MACARONI', 'TOMATO', 'MUSHROOM', 'BASIL', 'SECRET'];
const MATCH_MS = 300;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const finite = (v, fallback) => Number.isFinite(Number(v)) ? Number(v) : fallback;
function flattenConfig(raw) {
  const cfg = {};
  for (const group of ['tweaks', 'texts', 'images', 'mentions']) {
    for (const item of Array.isArray(raw?.[group]) ? raw[group] : []) cfg[item.id] = item.path ?? item.value;
  }
  return cfg;
}
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a += 0x6D2B79F5;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t ^= t + Math.imul(t ^ t >>> 7, 61 | t);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
export function makeBoard(level, triples, seed, capacity = 7) {
  const rng = random(seed),
    count = triples * 3,
    kinds = [3, 5, 10][level];
  const groups = Array.from({
    length: triples
  }, (_, i) => i % kinds);
  for (let i = groups.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [groups[i], groups[j]] = [groups[j], groups[i]];
  }
  // First lesson starts with three farfalle, on top and visibly separated.
  if (level === 0) {
    const first = groups.indexOf(0);
    [groups[first], groups[groups.length - 1]] = [groups[groups.length - 1], groups[first]];
  }
  let order = groups.flatMap(kind => [kind, kind, kind]);
  if (level === 2) {
    // Construct the hardest course from a legal removal sequence, then reverse
    // it into z order. Five unfinished kinds may compete for the default tray.
    // With only one free slot, a third-of-a-kind must be next. The construction
    // adapts to the actual configured tray capacity, including capacities 6/8.
    // Starting with complete triple inventories also guarantees the tail closes.
    const remaining = Array(kinds).fill(0),
      held = Array(kinds).fill(0),
      route = [];
    const maxHeld = clamp(Math.round(finite(capacity, 7)), 6, 8) - 1;
    groups.forEach(kind => {
      remaining[kind] += 3;
    });
    while (route.length < count) {
      const occupied = held.reduce((sum, n) => sum + n, 0);
      const openKinds = held.filter(Boolean).length;
      const choices = remaining.map((n, kind) => {
        if (!n || held[kind] !== 2 && (occupied >= maxHeld || !held[kind] && openKinds >= maxHeld - 1)) return null;
        const weight = held[kind] === 2 ? occupied >= maxHeld ? 6 : .04 : held[kind] === 1 ? 1.2 : 2.8;
        return {
          kind,
          weight
        };
      }).filter(Boolean);
      let roll = rng() * choices.reduce((sum, item) => sum + item.weight, 0);
      let chosen = choices[choices.length - 1].kind;
      for (const item of choices) {
        roll -= item.weight;
        if (roll <= 0) {
          chosen = item.kind;
          break;
        }
      }
      route.push(chosen);
      remaining[chosen]--;
      held[chosen] = (held[chosen] + 1) % 3;
    }
    order = route.reverse();
  }
  const board = Array.from({
    length: count
  }, (_, i) => {
    // Courses 2/3 are tossed heaps: no grid, rings or repeated layer positions.
    // The third course's constructive route deliberately mixes unfinished sets.
    const x = clamp((rng() + rng() - 1) * 1.65, -1, 1);
    const y = clamp((rng() + rng() - 1) * 1.65, -1, 1);
    return {
      id: `${seed}-${i}`,
      kind: KINDS[order[i]],
      z: i,
      releaseOrder: i,
      x,
      y,
      angle: (rng() - .5) * (level === 0 ? .4 : Math.PI * 2),
      scale: level === 0 ? 1 : .78 + rng() * .42,
      lesson: level === 0,
      lessonCount: count,
      removed: false
    };
  });
  if (level === 2) {
    // Break the trivial "always tap the highest item" strategy without hiding
    // the legal route. Each adjacent swapped pair is placed on opposite sides:
    // at supported mobile widths their full rotated bounds cannot overlap.
    // Earlier route items still cover later ones normally. These independent
    // pairs offer real choices when the tray has just one free slot.
    const route = [...board].reverse(),
      held = {},
      limit = clamp(Math.round(finite(capacity, 7)), 6, 8) - 1;
    let lastSwap = -10;
    for (let step = 0; step < route.length; step++) {
      const a = route[step],
        b = route[step + 1];
      const occupied = Object.values(held).reduce((sum, n) => sum + n, 0);
      if (b && occupied === limit && held[a.kind] === 2 && (held[b.kind] || 0) < 2 && step - lastSwap >= 10) {
        const flip = rng() < .5 ? -1 : 1;
        a.x = flip * (.94 + rng() * .06);
        b.x = -flip * (.94 + rng() * .06);
        a.y = (rng() - .5) * 1.6;
        b.y = (rng() - .5) * 1.6;
        a.scale = .72 + rng() * .06;
        b.scale = .72 + rng() * .06;
        const ia = count - 1 - step,
          ib = ia - 1;
        [board[ia], board[ib]] = [board[ib], board[ia]];
        lastSwap = step;
      }
      held[a.kind] = ((held[a.kind] || 0) + 1) % 3;
    }
    board.forEach((item, i) => {
      item.z = i;
    });
  }
  // A unique treasure is not part of the triple inventory. It occupies the
  // lowest z layer and is unavailable until all ordinary ingredients clear.
  if (level === 2) board.unshift({
    id: `${seed}-secret`,
    kind: 'SECRET',
    z: -1,
    releaseOrder: -1,
    x: 0,
    y: 0,
    angle: 0,
    scale: 1,
    secret: true,
    removed: false
  });
  return board;
}
export function collect(board, tray, id, capacity) {
  const item = board.find(p => p.id === id && !p.removed);
  if (!item) return null;
  if (item.secret && (tray.length || board.some(p => !p.removed && !p.secret))) return null;
  const nextBoard = board.map(p => p.id === id ? {
    ...p,
    removed: true
  } : p);
  if (item.secret) return {
    board: nextBoard,
    tray: [],
    resolvedTray: [],
    item,
    index: 0,
    match: false,
    lost: false,
    secret: true
  };
  const nextTray = [...tray];
  const last = nextTray.map(p => p.kind).lastIndexOf(item.kind);
  const index = last < 0 ? nextTray.length : last + 1;
  nextTray.splice(index, 0, item);
  const match = nextTray.filter(p => p.kind === item.kind).length === 3;
  return {
    board: nextBoard,
    tray: nextTray,
    item,
    index,
    match,
    lost: !match && nextTray.length >= capacity,
    resolvedTray: match ? nextTray.filter(p => p.kind !== item.kind) : nextTray
  };
}
function placement(item, width, height) {
  if (item.secret) return {
    x: width / 2,
    y: height / 2,
    size: Math.min(width, height) * .82
  };
  // The first course is a visible, non-overlapping lesson. Cell geometry is
  // shared by drawing, alpha hit testing, keyboard access and the tutorial hand.
  if (item.lesson) {
    const cols = item.lessonCount <= 12 ? 3 : 4;
    const rows = Math.ceil(item.lessonCount / cols);
    const areaW = width * .78;
    const areaH = Math.min(height * .76, areaW * rows / cols);
    const stepX = areaW / cols;
    const stepY = areaH / rows;
    const order = item.lessonCount - 1 - item.z;
    const size = Math.min(92, stepX * .92, stepY * .95);
    return {
      x: width / 2 + (order % cols - (cols - 1) / 2) * stepX,
      y: height / 2 + (Math.floor(order / cols) - (rows - 1) / 2) * stepY,
      size
    };
  }
  const diameter = Math.min(width, height);
  const wide = height < width * .72;
  const size = Math.min(98, Math.max(wide ? 70 : 48, diameter * .38)) * (item.scale || 1);
  // Reserve the rotated square's diagonal, so even the most tilted piece stays
  // inside the visible canvas. Rendering and alpha picking use these same bounds.
  const edge = size * Math.SQRT1_2 + 5;
  const spreadX = Math.max(0, width / 2 - edge);
  const spreadY = Math.max(0, Math.min(height, width * 1.15) / 2 - edge);
  return {
    x: width / 2 + item.x * spreadX,
    y: height / 2 + item.y * spreadY,
    size
  };
}
function localPoint(item, point, width, height) {
  const p = placement(item, width, height),
    dx = point.x - p.x,
    dy = point.y - p.y;
  return {
    x: (dx * Math.cos(item.angle) + dy * Math.sin(item.angle)) / p.size + .5,
    y: (-dx * Math.sin(item.angle) + dy * Math.cos(item.angle)) / p.size + .5
  };
}
function alphaHit(item, point, w, h, sprites) {
  const p = localPoint(item, point, w, h);
  if (p.x < 0 || p.x >= 1 || p.y < 0 || p.y >= 1) return false;
  const sprite = sprites[item.kind];
  return sprite?.pixels ? sprite.pixels[(Math.floor(p.y * 96) * 96 + Math.floor(p.x * 96)) * 4 + 3] > 38 : Math.hypot(p.x - .5, p.y - .5) < .38;
}
function hitAt(board, point, w, h, sprites) {
  const secretLocked = board.some(p => !p.removed && !p.secret);
  for (let i = board.length - 1; i >= 0; i--) if (!board[i].removed && (!board[i].secret || !secretLocked) && alphaHit(board[i], point, w, h, sprites)) return board[i];
  return null;
}
// Smooth pressure-sensitive pen ribbons. Paths use real pixels, so the small
// irregularities stay natural when the containing UI resizes.
function smoothLine(points) {
  let d = `M${points[0][0]} ${points[0][1]}`;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[Math.max(0, i - 1)],
      b = points[i];
    const c = points[i + 1],
      e = points[Math.min(points.length - 1, i + 2)];
    d += `C${b[0] + (c[0] - a[0]) / 6} ${b[1] + (c[1] - a[1]) / 6} ${c[0] - (e[0] - b[0]) / 6} ${c[1] - (e[1] - b[1]) / 6} ${c[0]} ${c[1]}`;
  }
  return d;
}
function penRibbon(points, width = 2, seed = 1) {
  const rng = random(seed),
    left = [],
    right = [];
  points.forEach((p, i) => {
    const a = points[Math.max(0, i - 1)],
      b = points[Math.min(points.length - 1, i + 1)];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const pressure = i === 0 || i === points.length - 1 ? .25 : .65 + rng() * .75;
    const dx = -(b[1] - a[1]) / length * width * pressure / 2;
    const dy = (b[0] - a[0]) / length * width * pressure / 2;
    left.push([p[0] + dx, p[1] + dy]);
    right.push([p[0] - dx, p[1] - dy]);
  });
  return smoothLine(left) + smoothLine(right.reverse()).replace(/^M/, 'L') + 'Z';
}
function InkFrame({
  variant = 'box',
  seed = 1
}) {
  const ref = useRef(null),
    [size, setSize] = useState({
      w: 40,
      h: 44
    });
  useLayoutEffect(() => {
    const update = () => {
      const r = ref.current?.getBoundingClientRect();
      if (r?.width && r?.height) setSize({
        w: r.width,
        h: r.height
      });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  const {
      w,
      h
    } = size,
    n = seed % 3 - 1;
  const points = variant === 'underline' ? [[3, h - 7], [w * .22, h - 5], [w * .53, h - 6.5], [w * .8, h - 4.5], [w - 3, h - 7]] : [[5, 3.5], [w * .48, 2.8 + n], [w - 4, 4], [w - 2.5, h * .45], [w - 4, h - 3.8], [w * .52, h - 2.5 - n], [3.2, h - 4], [2.4, h * .49], [4.2, 3], [w * .21, 3.5]];
  return <svg ref={ref} className={`ink-frame ink-${variant}`} viewBox={`0 0 ${w} ${h}`} aria-hidden="true"><path d={penRibbon(points, variant === 'underline' ? 2.1 : 1.25, seed)} fill="currentColor" /></svg>;
}
function Icon({
  name
}) {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === 'pause' ? <path d="M7.8 4.8Q7 12 8.2 19.2M16 5.3Q17 12 15.7 19" /> : name === 'sound' || name === 'mute' ? <><path d="M4 9.2L8.1 8.8Q10.6 7.2 13.1 5.1L12.7 19Q10.2 16.3 7.9 15L3.8 15.3Z" />{name === 'sound' ? <path d="M17 7.8Q22 12.3 17.3 16.1M16.2 10.6Q18.1 12.1 16.2 13.3" /> : <path d="M17 9.2Q20.1 12.6 22 15M22 9Q20 11.3 17.1 15" />}</> : name === 'arrow' ? <path d="M3 12.5Q10 10.7 20 11.9M14.3 6.7Q16.4 9.1 20.3 11.8Q17.5 13 14.8 17.3" /> : null}
  </svg>;
}
function PastaImage({
  kind,
  cfg,
  className = '',
  style
}) {
  const [bad, setBad] = useState(false);
  const src = cfg[`${kind}_IMG`];
  useEffect(() => setBad(false), [src]);
  return bad || !src ? <span className={`fallback-pasta ${className}`} style={style}>{cfg[`${kind}_NAME`]?.slice(0, 1) || kind[0]}</span> : <img className={className} src={src} alt={cfg[`${kind}_NAME`] || kind} draggable="false" onError={() => setBad(true)} style={{
    width: '100%',
    height: '100%',
    objectFit: 'contain',
    ...style
  }} />;
}
function ServedDish({
  game,
  cfg,
  width,
  height
}) {
  const [plateMissing, setPlateMissing] = useState(false);
  const plateSrc = cfg.PLATE_IMG || './assets/serving-plate.webp';
  useEffect(() => setPlateMissing(false), [plateSrc]);
  // Use the actual course ingredients, including every kind present. Three of
  // each kind make a plated tasting portion; replacements use the same paths.
  const counts = {},
    secret = game.phase === 'won' && game.board.find(item => item.secret && item.removed);
  const ingredients = game.board.filter(item => {
    if (secret || item.secret) return false;
    counts[item.kind] = (counts[item.kind] || 0) + 1;
    return counts[item.kind] <= 3;
  });
  const diameter = Math.max(60, Math.min(width - 4, height - 6, 360));
  return <div className="serving-scene" data-qa="served-dish" role="img" aria-label={secret ? cfg.SECRET_FOUND : game.phase === 'won' ? cfg.WIN_TITLE : cfg.STAGE_TITLE}>
    <div className="serving-plate" style={{
      width: diameter,
      height: diameter
    }}>
      {plateMissing ? <svg className="plate-base" viewBox="0 0 300 300" aria-hidden="true"><path d="M148 9C228 6 292 72 290 151C294 228 224 292 148 290C68 293 8 229 10 149C6 69 72 7 148 9Z" fill="#fbf7e8" stroke="#172f9c" strokeWidth="3" /><path d="M151 40C212 37 263 89 260 153C262 213 210 262 149 260C85 263 38 212 40 149C37 88 87 37 151 40Z" fill="#f7eacb" stroke="#172f9c" strokeWidth="1.5" /></svg> : <img className="plate-base" src={plateSrc} alt="" onError={() => setPlateMissing(true)} />}
      {secret && <div className="plated-secret" data-qa="served-secret"><PastaImage kind="SECRET" cfg={cfg} /></div>}
      {ingredients.map((item, i) => {
        const angle = i * 2.39996 + game.level * .5;
        const radius = Math.sqrt((i + .5) / ingredients.length) * 23;
        const size = ingredients.length <= 9 ? 31 : ingredients.length <= 15 ? 27 : 24;
        return <div className="plated-pasta" data-kind={item.kind} key={item.id} style={{
          width: `${size}%`,
          height: `${size}%`,
          left: `${50 + Math.cos(angle) * radius}%`,
          top: `${50 + Math.sin(angle) * radius * .88}%`,
          '--plate-angle': `${Math.sin(i * 4.1) * 100 + 20}deg`,
          '--plate-delay': `${180 + i * 23}ms`
        }}><PastaImage kind={item.kind} cfg={cfg} /></div>;
      })}
    </div>
  </div>;
}
const CSS = `
@font-face {
  font-family:FoodHand;
  src:url('./assets/fonts/AmaticSC-Bold.ttf') format('truetype');
  font-style:normal;
  font-weight:700;
  font-display:block;
}
:root {
  --blue:#172f9c;
  --ink:#262c32;
  --cream:#f8f5e8;
  --gold:#d2a24b;
  --font-display:FoodHand,'Arial Narrow',sans-serif;
  --font-body:var(--font-display);
  --font-mono:var(--font-body);
}
* { box-sizing:border-box; }
html,body,#root { width:100%; height:100%; margin:0; padding:0; overflow:hidden; background:#304bad; }
button { font:inherit; color:inherit; cursor:pointer; border:0; }
button:focus-visible,canvas:focus-visible { outline:2px solid var(--blue); outline-offset:3px; }
button:disabled { cursor:default; }
button,canvas { -webkit-tap-highlight-color:transparent; touch-action:manipulation; }
h1,h2,p { margin:0; }
h1,h2 { font:700 52px/1.2 var(--font-display); overflow-wrap:anywhere; color:var(--blue); }
p,button,span { overflow-wrap:anywhere; }
.app { width:100%; height:100%; position:relative; overflow:hidden; color:var(--ink); font:700 22px/1.3 var(--font-body); font-synthesis:none; letter-spacing:.35px; background:#304bad; }
.paper-backdrop { position:absolute; inset:0; width:100%; height:100%; pointer-events:none; }
.safe {
  position:absolute;
  inset:calc(40px + env(safe-area-inset-top,0px)) calc(35px + env(safe-area-inset-right,0px)) calc(44px + env(safe-area-inset-bottom,0px)) calc(35px + env(safe-area-inset-left,0px));
  max-width:480px; margin:auto; display:flex; flex-direction:column; min-height:0; gap:8px;
}
.app[data-font-state="loading"] .safe { visibility:hidden; pointer-events:none; }
.app[data-font-state="fallback"] { --font-display:'Arial Narrow',sans-serif; --font-body:var(--font-display); --font-mono:var(--font-display); }
.start,.result { display:flex; flex-direction:column; align-items:center; text-align:center; gap:12px; min-height:0; flex:1; }
.heading { flex:0 0 auto; text-align:center; width:100%; padding:14px 0 0; }
.heading h1 { font-size:43px; font-weight:700; line-height:1.2; letter-spacing:1.1px; padding-bottom:4px; filter:url(#letterpress); }

.eyebrow { font:700 12px/1.5 var(--font-body); letter-spacing:2px; color:var(--blue); margin-bottom:5px; }
.hero-space { flex:1; min-height:38px; position:relative; width:100%; display:flex; justify-content:center; align-items:center; }
.cover-art { display:block; width:100%; height:100%; max-height:360px; object-fit:contain; object-position:center top; pointer-events:none; }
.cover-fallback { position:relative; width:100%; aspect-ratio:1; max-height:100%; }
.cover-fallback > img { width:100%; height:100%; object-fit:contain; }
.cover-fallback-pasta { position:absolute; inset:28%; }
.idle-entry { background:transparent; padding:16px 0 0; border-radius:0; cursor:pointer; align-items:flex-start; }
.primary {
  width:auto; max-width:100%; min-width:160px; min-height:58px; flex:0 0 auto;
  padding:9px 14px 15px; background:transparent; color:var(--blue);
  display:flex; justify-content:center; align-items:center; gap:13px;
  font:700 32px/1.2 var(--font-display); letter-spacing:.65px; text-align:center; position:relative;
}
.primary:active { transform:translateY(1px); opacity:.65; }
.primary > svg:not(.ink-frame) { flex:0 0 22px; }
.ink-frame { position:absolute; inset:0; width:100%; height:100%; pointer-events:none; overflow:visible; }
.ink-underline { color:var(--gold); }
.hud { display:grid; grid-template-columns:1fr auto 1fr; gap:8px; align-items:center; flex:0 0 auto; min-height:44px; }
.timer { font:700 34px/1.3 var(--font-body); display:flex; align-items:baseline; gap:3px; white-space:nowrap; color:var(--blue); }
.timer small { font:700 20px var(--font-body); }
.timer.urgent { color:#a54635; }
.level-dot { font:700 24px/1.3 var(--font-body); padding:2px 8px; color:var(--blue); }
.tools { display:flex; gap:4px; justify-content:flex-end; }
.icon-button { display:grid; place-items:center; background:transparent; width:34px; height:44px; flex:0 0 34px; color:var(--blue); }
.icon-button:active { background:#eeead5; }
.board-wrap { position:relative; flex:1; min-height:65px; margin:0; }
.board { position:absolute; inset:0; display:block; width:100%; height:100%; z-index:1; touch-action:none; }
.tray-wrap { flex:0 0 auto; display:flex; flex-direction:column; gap:7px; position:relative; }
.tray-title { display:flex; justify-content:space-between; align-items:baseline; gap:12px; font:700 24px/1.2 var(--font-body); color:var(--blue); }
.tray-title > :last-child { flex:0 0 auto; }
.tray { display:grid; gap:2px; padding:0; background:transparent; color:var(--blue); }
.slot { height:46px; min-width:0; background:transparent; display:grid; place-items:center; position:relative; padding:3px; }
.slot .ink-frame { opacity:.68; }
.slot img,.slot .fallback-pasta { animation:collect .23s ease-out; }
.slot.matching { animation:match .3s ease-out; color:#b77f22; }
.slot-empty { width:3px; height:2px; background:#263f9c55; transform:rotate(-20deg); }
.tray.danger { color:#a54635; }
.action-hint { min-height:28px; display:grid; font:700 22px/1.25 var(--font-body); letter-spacing:.4px; text-align:center; color:var(--blue); }
.action-hint > span { grid-area:1/1; }
.hint-measure { visibility:hidden; pointer-events:none; }
.action-hint.match { color:#637044; }
.flight { position:absolute; pointer-events:none; z-index:10; width:48px; height:48px; animation:fly .26s cubic-bezier(.3,.1,.6,1) both; }
.modal { position:absolute; inset:0; z-index:20; background:transparent; display:flex; align-items:stretch; justify-content:center; padding:0; }
.app:is([data-phase="lost"],[data-phase="paused"]) :is(.hud,.board-wrap,.tray-wrap) { visibility:hidden; }
.serving-scene { position:absolute; inset:0; display:grid; place-items:center; z-index:2; pointer-events:none; }
.serving-plate { position:relative; animation:serve-plate .8s cubic-bezier(.2,.65,.25,1) both; }
.plate-base { position:absolute; inset:0; width:100%; height:100%; object-fit:contain; }
.plated-pasta { position:absolute; transform:translate(-50%,-50%) rotate(var(--plate-angle)); animation:serve-pasta .65s cubic-bezier(.2,.7,.25,1) var(--plate-delay) both; }
.plated-pasta > img { object-fit:contain; }
.plated-secret { position:absolute; inset:8%; animation:serve-plate .85s cubic-bezier(.2,.65,.25,1) .15s both; }
.app:is([data-phase="stage"],[data-phase="won"],[data-phase="reveal"]) .timer { opacity:.4; }
.app:is([data-phase="stage"],[data-phase="won"],[data-phase="reveal"]) [data-qa="pause"] { visibility:hidden; }
.app[data-phase="reveal"] :is(.tray-title,.tray) { visibility:hidden; }
.app[data-phase="reveal"] .action-hint { font-size:26px; }
.app:is([data-phase="stage"],[data-phase="won"]) .tray-wrap > :not(.course-footer) { animation:tray-away .4s ease both; pointer-events:none; }
.course-footer { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:0; }
.next-cue { font:700 34px/1.2 var(--font-display); letter-spacing:.5px; color:var(--blue); text-align:center; animation:cue-in .5s ease var(--cue-delay,1.6s) both; }
.course-footer .primary { animation:cue-in .5s ease 1s both; }
.result { gap:32px; justify-content:center; width:100%; padding:12px 4px 35px; }
.result-title { flex:0 0 auto; width:100%; max-width:240px; filter:url(#letterpress); font-size:52px; font-weight:700; line-height:1.2; letter-spacing:.6px; }
.result .primary { margin:0; }
.result.failure { gap:10px; padding:12px 0; }
.failure .result-title { font-size:56px; line-height:1.2; padding-bottom:4px; }
.failure-reason { flex:0 0 auto; width:100%; max-width:260px; color:var(--blue); font:700 25px/1.25 var(--font-body); }
.failure-art { flex:0 1 190px; min-height:44px; align-self:stretch; display:flex; justify-content:center; }
.failure-plate { height:100%; aspect-ratio:1; max-width:100%; position:relative; }
.failure-plate > img { position:absolute; inset:0; width:100%; height:100%; object-fit:contain; }
.failure-leftover { position:absolute; width:31%; height:31%; left:48%; top:31%; transform:rotate(20deg); }
.failure-leftover:last-child { width:24%; height:29%; left:29%; top:53%; transform:rotate(-29deg); }
.fallback-pasta { display:grid; place-items:center; border:1px solid var(--ink); border-radius:50%; background:#f3d57a; color:var(--ink); font-size:13px; }
.loading { position:absolute; inset:0; display:grid; place-items:center; background:var(--cream); color:var(--blue); }
.sr-only { position:absolute; width:1px; height:1px; clip-path:inset(50%); overflow:hidden; white-space:nowrap; }
.item-key:focus-visible { clip-path:none; width:auto; height:auto; background:white; padding:8px; z-index:8; left:10px; top:10px; }
.tap-guide { position:absolute; z-index:3; pointer-events:none; }
.tap-hand { position:absolute; width:28px; height:34px; left:-9px; top:-3px; animation:tap-hand 1.6s ease-in-out infinite; }
.tap-ring { position:absolute; width:28px; height:28px; left:-14px; top:-14px; color:var(--ink); animation:tap-ring 1.6s ease-out infinite; }
.small .safe { gap:5px; }
.small .start { gap:8px; }
.small .heading { padding-top:6px; }
.small .heading h1 { font-size:39px; }
.small .hero-space { min-height:20px; }
.small .idle-entry { padding-top:8px; }
.small .eyebrow { font-size:12px; margin-bottom:3px; }
.small .primary { min-height:52px; padding-top:7px; padding-bottom:13px; font-size:30px; }
.small .result { gap:24px; padding-bottom:20px; }
.small .result-title { font-size:46px; }
.small .failure .result-title { font-size:48px; }
.small .failure { gap:8px; padding:8px 0; }
.small .slot { height:38px; }
.small .icon-button { height:40px; }
.small .hud { min-height:40px; }
.small .timer { font-size:32px; }
@keyframes tap-hand { 0%,100% { transform:translate(4px,6px) rotate(-8deg); } 40%,60% { transform:translate(0,0) rotate(-8deg); } }
@keyframes tap-ring { 0%,35% { transform:scale(.65); opacity:0; } 45% { opacity:.8; } 90%,100% { transform:scale(1.5); opacity:0; } }
@keyframes collect { from { transform:scale(.65); opacity:.25; } to { transform:scale(1); opacity:1; } }
@keyframes match { 50% { transform:translateY(-4px) scale(1.06); } to { transform:scale(.75); opacity:.3; } }
@keyframes fly { from { transform:translate(0,0) rotate(var(--angle)); opacity:1; } to { transform:translate(var(--dx),var(--dy)) rotate(0) scale(.65); opacity:.2; } }
@keyframes serve-plate { from { opacity:0; transform:translateY(12px) scale(.88) rotate(-5deg); } to { opacity:1; transform:none; } }
@keyframes serve-pasta { from { opacity:0; transform:translate(-50%,-10%) rotate(calc(var(--plate-angle) - 20deg)) scale(.6); } to { opacity:1; transform:translate(-50%,-50%) rotate(var(--plate-angle)) scale(1); } }
@keyframes tray-away { to { opacity:0; visibility:hidden; } }
@keyframes cue-in { from { opacity:0; transform:translateY(5px); } to { opacity:1; transform:none; } }
@media(prefers-reduced-motion:reduce) { .tap-hand,.tap-ring,.serving-plate,.plated-pasta,.plated-secret,.next-cue,.course-footer .primary { animation:none!important; } * { transition-duration:.01ms!important; } }

`;
function Board({
  game,
  sprites,
  cfg,
  onPick,
  metricsRef,
  canvasRef
}) {
  const wrap = useRef(null);
  const down = useRef(null);
  const [size, setSize] = useState({
    w: 300,
    h: 250
  });
  useLayoutEffect(() => {
    const update = () => {
      const r = wrap.current?.getBoundingClientRect();
      if (r?.width && r?.height) setSize({
        w: r.width,
        h: r.height
      });
    };
    update();
    const ro = new ResizeObserver(update);
    if (wrap.current) ro.observe(wrap.current);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(size.w * dpr);
    canvas.height = Math.round(size.h * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    for (const item of game.board) {
      if (item.removed) continue;
      // The pizza exists on the bottom layer from the first frame.
      // Ingredient occlusion alone reveals it; collection stays locked in hitAt/collect.
      const p = placement(item, size.w, size.h);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(item.angle);
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 1;
      const sprite = sprites[item.kind];
      if (sprite?.image) ctx.drawImage(sprite.image, -p.size / 2, -p.size / 2, p.size, p.size);else {
        ctx.fillStyle = '#ffd05b';
        ctx.beginPath();
        ctx.arc(0, 0, p.size * .37, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.fillStyle = '#755329';
        ctx.font = '13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(cfg[`${item.kind}_NAME`]?.slice(0, 2) || item.kind[0], 0, 4);
      }
      ctx.restore();
    }
    metricsRef.current = {
      w: size.w,
      h: size.h
    };
  }, [game.board, game.remaining, sprites, size, cfg, canvasRef, metricsRef]);
  const point = e => {
    const r = canvasRef.current.getBoundingClientRect();
    return {
      x: e.clientX - r.left,
      y: e.clientY - r.top
    };
  };
  const tutorialItem = game.phase === 'playing' && game.level === 0 && game.matched === 0 ? [...game.board].reverse().find(item => !item.removed && item.kind === 'FARFALLE') : null;
  const guide = tutorialItem ? placement(tutorialItem, size.w, size.h) : null;
  return <div className="board-wrap" ref={wrap} data-qa="board-wrap">
    <canvas ref={canvasRef} className="board" aria-label={cfg.BOARD_LABEL} role="group" data-qa="board" onPointerDown={e => {
      if (e.isPrimary === false) return;
      down.current = {
        ...point(e),
        id: e.pointerId
      };
    }} onPointerCancel={() => {
      down.current = null;
    }} onPointerLeave={() => {
      down.current = null;
    }} onPointerUp={e => {
      const p = point(e),
        d = down.current;
      down.current = null;
      if (!d || d.id !== e.pointerId || Math.hypot(p.x - d.x, p.y - d.y) > 12) return;
      const item = hitAt(game.board, p, size.w, size.h, sprites);
      if (item) onPick(item.id, {
        x: e.clientX,
        y: e.clientY
      });
    }} />
    {(game.phase === 'stage' || game.phase === 'won') && <ServedDish key={game.run} game={game} cfg={cfg} width={size.w} height={size.h} />}
    {guide && <div className="tap-guide" data-qa="tap-guide" aria-hidden="true" style={{
      left: guide.x,
      top: guide.y
    }}>
      <svg className="tap-ring" viewBox="0 0 28 28" fill="none"><path d="M14 2C21 1 26 7 25 14C27 21 20 26 13 25C5 27 1 20 2 13C1 5 7 1 15 2" stroke="currentColor" strokeWidth="1.2" /></svg>
      <svg className="tap-hand" viewBox="0 0 40 48" fill="none">
        <path d="M12 27V7C12 2 19 2 19 7V21C19 16 25 16 25 21V23C25 19 31 20 31 25V26C32 23 37 25 37 29L36 36Q35 41 31 45H17C14 40 9 37 6 32L3 27C1 23 5 20 8 24L12 27Z" fill="#fbfaef" stroke="#262c32" strokeWidth="1.6" strokeLinejoin="round" />
      </svg>
    </div>}
    {['playing', 'reveal'].includes(game.phase) && game.board.filter(p => !p.removed && (!p.secret || game.phase === 'reveal')).map(p => <button key={p.id} className="sr-only item-key" onClick={() => onPick(p.id)}>{cfg[p.kind + '_NAME']}</button>)}
  </div>;
}
// Responsive label artwork: the scallops are constructed at real pixel spacing,
// so neither tall phones nor wide containers stretch a bitmap frame.
function PaperBackdrop() {
  const ref = useRef(null);
  const [box, setBox] = useState({
    w: 350,
    h: 580
  });
  useLayoutEffect(() => {
    const update = () => {
      const r = ref.current?.getBoundingClientRect();
      if (r?.width && r?.height) setBox({
        w: r.width,
        h: r.height
      });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const {
      w,
      h
    } = box,
    cardW = Math.min(w - 36, 520);
  const x = (w - cardW) / 2,
    y = 21,
    right = x + cardW,
    bottom = h - 21;
  const nx = Math.round(cardW / 29),
    ny = Math.round((bottom - y) / 29);
  const dx = cardW / nx,
    dy = (bottom - y) / ny;
  let edge = `M ${x} ${y}`;
  for (let i = 0; i < nx; i++) edge += ` C ${x + dx * (i + .26)} ${y - 9} ${x + dx * (i + .74)} ${y + 9} ${x + dx * (i + 1)} ${y}`;
  for (let i = 0; i < ny; i++) edge += ` C ${right + 9} ${y + dy * (i + .26)} ${right - 9} ${y + dy * (i + .74)} ${right} ${y + dy * (i + 1)}`;
  for (let i = 0; i < nx; i++) edge += ` C ${right - dx * (i + .26)} ${bottom + 9} ${right - dx * (i + .74)} ${bottom - 9} ${right - dx * (i + 1)} ${bottom}`;
  for (let i = 0; i < ny; i++) edge += ` C ${x - 9} ${bottom - dy * (i + .26)} ${x + 9} ${bottom - dy * (i + .74)} ${x} ${bottom - dy * (i + 1)}`;
  edge += ' Z';
  const left = x + 11,
    top = y + 11,
    r = right - 11,
    b = bottom - 11,
    c = w / 2;
  return <svg ref={ref} className="paper-backdrop" viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
    <defs>
      <pattern id="printed-stripes" width="350" height="40" patternUnits="userSpaceOnUse">
        <image href="./assets/printed-material.webp" width="350" height="579" preserveAspectRatio="xMinYMin meet" />
      </pattern>
      <pattern id="paper-fiber" width="220" height="220" patternUnits="userSpaceOnUse">
        <image href="./assets/printed-material.webp" x="-60" y="-160" width="350" height="579" preserveAspectRatio="xMinYMin meet" />
      </pattern>
      <filter id="letterpress" x="-3%" y="-8%" width="106%" height="116%">
        <feTurbulence type="fractalNoise" baseFrequency=".82" numOctaves="3" seed="7" result="grain" />
        <feColorMatrix in="grain" type="matrix" values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 2 0 0 0 .05" result="printMask" />
        <feComposite in="SourceGraphic" in2="printMask" operator="in" />
      </filter>
      <filter id="gold-ink" x="-5%" y="-8%" width="110%" height="116%">
        <feTurbulence type="fractalNoise" baseFrequency=".18" numOctaves="2" seed="12" result="rough" />
        <feDisplacementMap in="SourceGraphic" in2="rough" scale="1.4" xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </defs>
    <rect width={w} height={h} fill="url(#printed-stripes)" />
    <path d={edge} fill="#f8f5e8" />
    <path d={edge} fill="url(#paper-fiber)" />
    <path d={penRibbon([[c - 22, b - 1], [left + 46, b + .4], [left + 8, b - 2], [left - 1, b - 15], [left + .6, b - (b - top) * .28], [left - 1.5, b - (b - top) * .54], [left + 1.1, top + 53], [left, top + 15], [left + 11, top - 1], [left + (r - left) * .32, top + 1.2], [left + (r - left) * .69, top - .9], [r - 13, top + 1], [r, top + 12], [r - 1.3, top + (b - top) * .26], [r + 1.2, top + (b - top) * .55], [r - .8, b - 48], [r + 1, b - 13], [r - 11, b + .3], [c + 57, b - 1.1], [c + 25, b + 1]], 3.1, 24)} fill="#dfa63f" filter="url(#gold-ink)" />
    <path d={`M${c} ${b}C${c - 30} ${b - 19} ${c - 29} ${b + 1} ${c} ${b}C${c + 30} ${b - 19} ${c + 29} ${b + 1} ${c} ${b}Q${c - 2} ${b + 6} ${c - 14} ${b + 13}M${c} ${b}Q${c + 2} ${b + 7} ${c + 14} ${b + 12}`} fill="none" stroke="#e0a239" strokeWidth="1.8" filter="url(#gold-ink)" strokeLinecap="round" />
  </svg>;
}
function Hero({
  cfg
}) {
  const [missing, setMissing] = useState(false);
  const source = cfg.COVER_IMG || './assets/cover-pasta-plate.webp';
  useEffect(() => setMissing(false), [source]);
  return missing ? <div className="cover-fallback" aria-hidden="true"><img src={cfg.PLATE_IMG || './assets/serving-plate.webp'} alt="" /><div className="cover-fallback-pasta"><PastaImage kind="FARFALLE" cfg={cfg} /></div></div> : <img className="cover-art" data-qa="cover-art" src={source} alt="" draggable="false" onError={() => setMissing(true)} />;
}
function Game({
  cfg
}) {
  const host = useRef(null);
  if (!host.current) {
    const params = new URLSearchParams(window.location.search);
    const session = params.get('psession');
    const enabled = window.parent !== window && params.get('phost') === '1' && /^[a-f0-9]{32}$/.test(session || '');
    host.current = {
      enabled,
      session,
      active: !enabled,
      started: false,
      paused: false
    };
  }
  const root = useRef(null),
    trayRef = useRef(null),
    canvasRef = useRef(null),
    metrics = useRef({
      w: 300,
      h: 250
    });
  const [small, setSmall] = useState(false),
    [fontState, setFontState] = useState('loading'),
    [sprites, setSprites] = useState({}),
    [flights, setFlights] = useState([]);
  const [game, setGame] = useState({
    phase: 'start',
    level: 0,
    board: [],
    tray: [],
    remaining: 0,
    total: 0,
    seconds: 0,
    matched: 0,
    matching: '',
    reason: '',
    run: 0,
    deadline: 0
  });
  const state = useRef(game),
    cfgRef = useRef(cfg),
    epoch = useRef(0),
    jobs = useRef(new Set()),
    seed = useRef((Date.now() ^ 0xa8b7c) >>> 0);
  const capacity = clamp(Math.round(finite(cfg.TRAY_CAPACITY, 7)), 6, 8);
  cfgRef.current = cfg;
  const commit = useCallback(next => {
    state.current = next;
    setGame(next);
  }, []);
  const cancelJobs = useCallback(() => {
    epoch.current++;
    for (const job of jobs.current) clearTimeout(job);
    jobs.current.clear();
    setFlights([]);
  }, []);
  const later = useCallback((fn, delay) => {
    const e = epoch.current;
    const id = setTimeout(() => {
      jobs.current.delete(id);
      if (e === epoch.current) fn();
    }, delay);
    jobs.current.add(id);
  }, []);
  const sound = useCallback((key, once = false) => {
    const s = window.SFX;
    if (!s) return;
    try {
      if (once) s.playOnce(key);else s.play(key);
    } catch (_) {}
  }, []);
  useEffect(() => {
    // Do not paint substitute lettering while the local hand font is loading.
    // A permanent font failure uses a stable fallback instead of blocking play.
    let alive = true;
    const timeout = setTimeout(() => {
      if (alive) setFontState('fallback');
    }, 8000);
    const finish = value => {
      clearTimeout(timeout);
      if (alive) setFontState(current => current === 'loading' ? value : current);
    };
    if (document.fonts?.load) {
      document.fonts.load('700 22px FoodHand', "パスタトリオ").then(faces => finish(faces.length ? 'ready' : 'fallback'), () => finish('fallback'));
    } else finish('fallback');
    return () => {
      alive = false;
      clearTimeout(timeout);
    };
  }, []);
  useEffect(() => {
    window.SFX?.register({
      click: './assets/sfx_click.mp3',
      // Buttons / a short bright confirmation cue.
      collect: './assets/sfx_collect.mp3',
      // Pasta entering the tray / a soft rounded pop.
      match: './assets/sfx_match.mp3',
      // Triple cleared / rounded, tonal cue, distinct from collection.
      win: './assets/sfx_win.mp3',
      // Stage/final success / ascending two-note result.
      fail: './assets/sfx_fail.mp3' // Full tray or timeout / descending result.
    });
    const volume = clamp(finite(cfg.SOUND_VOLUME, .55), .1, 1);
    if (window.SFX) for (const k of ['click', 'collect', 'match', 'win', 'fail']) window.SFX.configGains[k] = volume;
  }, [cfg.SOUND_VOLUME]);
  useEffect(() => {
    window.SFX?.setMuted(!cfg.SOUND_ON);
  }, [cfg.SOUND_ON]);
  useEffect(() => {
    const update = () => setSmall((root.current?.clientHeight || 580) < 550);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(root.current);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    let alive = true;
    Promise.all(KINDS.map(kind => new Promise(resolve => {
      const image = new Image();
      image.onload = () => {
        try {
          const normalized = document.createElement('canvas');
          // Large bottom-layer pizza keeps its original detail on high-DPR screens.
          // The separate 96px alpha mask is for hit testing only, never rendering.
          const edge = kind === 'SECRET' ? Math.min(1536, Math.max(image.naturalWidth, image.naturalHeight)) : 192;
          normalized.width = edge;
          normalized.height = edge;
          const scale = edge / Math.max(image.naturalWidth, image.naturalHeight);
          const dw = image.naturalWidth * scale,
            dh = image.naturalHeight * scale;
          const artwork = normalized.getContext('2d');
          artwork.imageSmoothingQuality = 'high';
          artwork.drawImage(image, (edge - dw) / 2, (edge - dh) / 2, dw, dh);
          const c = document.createElement('canvas');
          c.width = 96;
          c.height = 96;
          const x = c.getContext('2d');
          x.drawImage(normalized, 0, 0, 96, 96);
          resolve([kind, {
            image: normalized,
            pixels: x.getImageData(0, 0, 96, 96).data
          }]);
        } catch (_) {
          resolve([kind, {}]);
        }
      };
      image.onerror = () => resolve([kind, {}]);
      if (cfg[kind + '_IMG']) image.src = cfg[kind + '_IMG'];else resolve([kind, {}]);
    }))).then(entries => {
      if (alive) setSprites(Object.fromEntries(entries));
    });
    return () => {
      alive = false;
    };
  }, [cfg]);
  const start = useCallback((level = 0, automatic = false) => {
    cancelJobs();
    window.SFX?.stopAll();
    window.SFX?.reset();
    if (!automatic) sound('click');
    const n = level + 1,
      triples = clamp(Math.round(finite(cfgRef.current['TRIPLES_' + n], [3, 10, 50][level])), [2, 4, 10][level], [8, 12, 60][level]);
    const seconds = clamp(finite(cfgRef.current['TIME_' + n], [90, 110, 240][level]), 1, 600);
    const trayCapacity = clamp(Math.round(finite(cfgRef.current.TRAY_CAPACITY, 7)), 6, 8);
    const board = makeBoard(level, triples, ++seed.current, trayCapacity);
    commit({
      phase: 'playing',
      level,
      board,
      tray: [],
      remaining: board.length,
      total: board.length,
      seconds,
      matched: 0,
      matching: '',
      reason: '',
      run: state.current.run + 1,
      deadline: Date.now() + seconds * 1000
    });
  }, [cancelJobs, commit, sound]);
  const servingDuration = clamp(finite(cfg.NEXT_DELAY, 3.6), 2, 10) * 1000;
  useEffect(() => {
    const image = new Image();
    image.src = cfg.PLATE_IMG || './assets/serving-plate.webp';
  }, [cfg.PLATE_IMG]);
  useEffect(() => {
    if (game.phase !== 'stage') return;
    const run = game.run,
      level = game.level;
    let elapsed = 0,
      previous = performance.now();
    const advance = setInterval(() => {
      const now = performance.now();
      // Do not advance into a running timer while the player is in another tab.
      if (!document.hidden && host.current.active) elapsed += Math.min(250, now - previous);
      previous = now;
      if (elapsed >= servingDuration && state.current.phase === 'stage' && state.current.run === run) {
        clearInterval(advance);
        start(level + 1, true);
      }
    }, 80);
    return () => clearInterval(advance);
  }, [game.phase, game.run, game.level, servingDuration, start]);
  const fail = useCallback((reason, current) => {
    window.SFX?.stopAll();
    sound('fail', true);
    commit({
      ...current,
      phase: 'lost',
      reason,
      matching: '',
      seconds: reason === 'time' ? 0 : current.seconds
    });
  }, [commit, sound]);
  useEffect(() => {
    const tick = setInterval(() => {
      const s = state.current;
      if (!host.current.active || s.phase !== 'playing' && s.phase !== 'clearing') return;
      // A final valid tap before the deadline has already cleared the board.
      // Its cosmetic match animation must not turn an earned completion into a timeout.
      if (s.phase === 'clearing' && (s.remaining === 0 || s.remaining === 1 && s.board.some(p => p.secret && !p.removed))) return;
      const seconds = Math.max(0, Math.ceil((s.deadline - Date.now()) / 1000));
      if (seconds <= 0) {
        cancelJobs();
        fail('time', s);
      } else if (seconds !== s.seconds) commit({
        ...s,
        seconds
      });
    }, 100);
    const hide = () => {
      const s = state.current;
      if (document.hidden && (s.phase === 'playing' || s.phase === 'clearing')) {
        // Finish an already earned triple before pausing, without losing its reward.
        if (s.phase === 'clearing') return;
        window.SFX?.stopAll();
        commit({
          ...s,
          phase: 'paused',
          seconds: Math.max(0, (s.deadline - Date.now()) / 1000)
        });
      }
    };
    document.addEventListener('visibilitychange', hide);
    return () => {
      clearInterval(tick);
      document.removeEventListener('visibilitychange', hide);
      cancelJobs();
      window.SFX?.stopAll();
    };
  }, [cancelJobs, commit, fail]);
  const pick = useCallback((id, screen) => {
    const s = state.current;
    if (!host.current.active) return;
    if (s.phase !== 'playing' && s.phase !== 'reveal') return;
    if (s.phase === 'playing' && Date.now() >= s.deadline) {
      fail('time', s);
      return;
    }
    const result = collect(s.board, s.tray, id, capacity);
    if (!result) return;
    if (result.secret) {
      cancelJobs();
      window.SFX?.stopAll();
      sound('win', true);
      commit({
        ...s,
        board: result.board,
        tray: [],
        remaining: 0,
        matching: '',
        phase: 'won'
      });
      return;
    }
    const next = {
      ...s,
      board: result.board,
      tray: result.tray,
      remaining: s.remaining - 1,
      matching: result.match ? result.item.kind : '',
      phase: result.match ? 'clearing' : 'playing'
    };
    commit(next);
    if (screen && root.current && trayRef.current) {
      const r = root.current.getBoundingClientRect(),
        slots = trayRef.current.children;
      const t = slots[Math.min(result.index, capacity - 1)]?.getBoundingClientRect();
      if (t) {
        const f = {
          id: result.item.id,
          kind: result.item.kind,
          x: screen.x - r.left - 24,
          y: screen.y - r.top - 24,
          dx: t.left + t.width / 2 - screen.x,
          dy: t.top + t.height / 2 - screen.y,
          angle: result.item.angle
        };
        setFlights(old => [...old, f]);
        later(() => setFlights(old => old.filter(p => p.id !== f.id)), 270);
      }
    }
    if (result.lost) {
      fail('full', next);
      return;
    }
    sound(result.match ? 'match' : 'collect');
    if (result.match) later(() => {
      const current = state.current;
      if (current.phase !== 'clearing') return;
      const empty = current.remaining === 0;
      const reveal = current.remaining === 1 && current.board.some(p => p.secret && !p.removed);
      const phase = empty ? current.level === 2 ? 'won' : 'stage' : reveal ? 'reveal' : document.hidden || !host.current.active ? 'paused' : 'playing';
      commit({
        ...current,
        tray: result.resolvedTray,
        matching: '',
        matched: current.matched + 1,
        phase,
        seconds: phase === 'paused' ? Math.max(0, (current.deadline - Date.now()) / 1000) : current.seconds
      });
      if (empty) {
        window.SFX?.stopAll();
        sound('win', true);
      }
    }, MATCH_MS);
  }, [capacity, cancelJobs, commit, fail, later, sound]);
  const pause = () => {
    const s = state.current;
    if (s.phase !== 'playing') return;
    window.SFX?.stopAll();
    sound('click');
    commit({
      ...s,
      phase: 'paused',
      seconds: Math.max(0, (s.deadline - Date.now()) / 1000)
    });
  };
  const resume = () => {
    const s = state.current;
    if (s.phase !== 'paused') return;
    sound('click');
    commit({
      ...s,
      phase: 'playing',
      deadline: Date.now() + s.seconds * 1000
    });
  };
  useEffect(() => {
    const h = host.current;
    if (!h.enabled || fontState === 'loading' || Object.keys(sprites).length < KINDS.length) return;
    let disposed = false,
      ready = false;
    const post = type => window.parent.postMessage({
      channel: 'playable-host',
      version: 1,
      type,
      session: h.session,
      ...(type === 'ready' ? {
        capabilities: ['activity-v1']
      } : {})
    }, window.location.origin);
    const message = event => {
      const data = event.data;
      if (event.source !== window.parent || event.origin !== window.location.origin || data?.channel !== 'playable-host' || data.version !== 1 || data.session !== h.session) return;
      if (data.type === 'init' && ready) post('ready');
      if (data.type === 'start' && ready) {
        if (!h.started) {
          h.started = true;
          h.active = true;
          start();
        }
        post('started');
      }
      if (data.type === 'activity') {
        h.active = h.started && data.active === true;
        const s = state.current;
        if (!h.active) {
          window.SFX?.stopAll();
          if (s.phase === 'playing' || s.phase === 'clearing') {
            h.paused = true;
            if (s.phase === 'playing') commit({
              ...s,
              phase: 'paused',
              seconds: Math.max(0, (s.deadline - Date.now()) / 1000)
            });
          }
        } else if (h.paused && s.phase === 'paused') {
          h.paused = false;
          commit({
            ...s,
            phase: 'playing',
            deadline: Date.now() + s.seconds * 1000
          });
        }
      }
    };
    window.addEventListener('message', message);
    Promise.all([document.fonts.ready, ...Array.from(root.current?.querySelectorAll('img') || []).map(img => img.decode().catch(() => {}))]).then(() => {
      if (!disposed) {
        ready = true;
        post('ready');
      }
    });
    return () => {
      disposed = true;
      window.removeEventListener('message', message);
    };
  }, [sprites, fontState, start, commit]);
  useEffect(() => {
    // Read-only QA observations. No setters, force-win hooks or hidden game actions.
    const api = {
      snapshot: () => JSON.parse(JSON.stringify(state.current)),
      hit: (x, y) => hitAt(state.current.board, {
        x,
        y
      }, metrics.current.w, metrics.current.h, sprites)?.id || null,
      targets: () => {
        const {
          w,
          h
        } = metrics.current;
        const r = canvasRef.current?.getBoundingClientRect();
        if (!r) return [];
        const board = state.current.board;
        return board.filter(p => !p.removed).map(item => {
          const p = placement(item, w, h);
          let fallback = null;
          const offsets = [0, .08, -.08, .16, -.16, .24, -.24, .32, -.32];
          for (const dy of offsets) for (const dx of offsets) {
            const point = {
              x: Math.round(r.left + p.x + dx * p.size) - r.left,
              y: Math.round(r.top + p.y + dy * p.size) - r.top
            };
            if (hitAt(board, point, w, h, sprites)?.id !== item.id) continue;
            const target = {
              id: item.id,
              kind: item.kind,
              z: item.z,
              x: r.left + point.x,
              y: r.top + point.y
            };
            // Read-only observation: prefer an interior pixel with touch-rounding
            // clearance rather than the first edge pixel of a partly exposed item.
            if ([[2, 0], [-2, 0], [0, 2], [0, -2]].every(([ox, oy]) => hitAt(board, {
              x: point.x + ox,
              y: point.y + oy
            }, w, h, sprites)?.id === item.id)) return target;
            if (!fallback) fallback = target;
          }
          return fallback;
        }).filter(Boolean);
      }
    };
    Object.defineProperty(window, '__PASTA_QA__', {
      configurable: true,
      get: () => api
    });
    return () => {
      delete window.__PASTA_QA__;
    };
  }, [sprites]);
  const isGame = game.phase !== 'start';
  const served = game.phase === 'won' || game.phase === 'stage';
  const result = game.phase === 'lost' || game.phase === 'paused';
  const title = game.phase === 'paused' ? cfg.PAUSE_TITLE : game.reason === 'full' ? cfg.FAIL_FULL_TITLE : cfg.FAIL_TIME_TITLE;
  const copy = game.phase === 'paused' ? cfg.PAUSE_COPY : game.reason === 'full' ? cfg.FAIL_FULL_COPY : cfg.FAIL_TIME_COPY;
  const hint = game.phase === 'reveal' ? cfg.SECRET_HINT : game.level === 0 && game.matched === 0 ? cfg.FIRST_HINT : game.matching ? cfg.MATCH_FEEDBACK : game.tray.length >= capacity - 2 ? cfg.TRAY_WARNING : '\u00a0';
  return <main ref={root} className={`app ${small ? 'small' : ''}`} data-phase={game.phase} data-font-state={fontState}>
    <style>{CSS}</style><PaperBackdrop /><div className="safe" data-qa="safe">
    {!isGame ? <div className="start">
      <header className="heading"><h1>{cfg.TITLE}</h1></header>
      <button className="hero-space idle-entry" data-qa="start" aria-label={cfg.START} onClick={() => start(0)}><Hero cfg={cfg} /></button>
    </div> : <>
      <header className="hud" data-qa="hud"><div className={`timer ${game.seconds <= 15 ? 'urgent' : ''}`} aria-label={`${cfg.TIME_LEFT} ${Math.ceil(game.seconds)}`}><span>{Math.ceil(game.seconds)}</span><small>{cfg.TIME_UNIT}</small></div><div className="level-dot">{game.level + 1} / 3</div><div className="tools"><button className="icon-button" onClick={pause} aria-label={cfg.PAUSE} disabled={game.phase !== 'playing'} data-qa="pause"><Icon name="pause" /></button></div></header>
      <Board game={game} sprites={sprites} cfg={cfg} onPick={pick} metricsRef={metrics} canvasRef={canvasRef} />
      <section className="tray-wrap" data-qa="tray-wrap" aria-label={cfg.TRAY_LABEL}>
        <div className="tray-title"><span>{cfg.TRAY_LABEL}</span><span>{game.tray.length} / {capacity}</span></div>
        <div className={`tray ${game.tray.length >= capacity - 2 ? 'danger' : ''}`} style={{
            gridTemplateColumns: `repeat(${capacity},minmax(0,1fr))`
          }} ref={trayRef} data-qa="tray">{Array.from({
              length: capacity
            }, (_, i) => {
              const item = game.tray[i];
              return <div className={`slot ${item && item.kind === game.matching ? 'matching' : ''}`} key={i}><InkFrame seed={i + 11} />{item ? <PastaImage kind={item.kind} cfg={cfg} /> : <i className="slot-empty" />}</div>;
            })}</div>
        <p className={`action-hint ${game.matching ? 'match' : ''}`} data-qa="action-hint" aria-live="polite">{[cfg.FIRST_HINT, cfg.MATCH_FEEDBACK, cfg.TRAY_WARNING].map((text, i) => <span className="hint-measure" aria-hidden="true" key={i}>{text}</span>)}<span>{hint}</span></p>
        {served && <div className="course-footer" data-qa="course-footer" style={{
            '--cue-delay': `${servingDuration * .44}ms`
          }}>
          {game.phase === 'stage' ? <p className="next-cue" data-qa="next-cue" role="status">{cfg.NEXT}<span aria-hidden="true">…</span></p> : <button className="primary" data-qa="replay" onClick={() => start(0)}><span>{cfg.PLAY_AGAIN}</span><Icon name="arrow" /><InkFrame variant="underline" seed={8} /></button>}
          <p className="sr-only">{game.phase === 'stage' ? cfg.STAGE_COPY : `${cfg.ALL_CLEAR || ''}. ${cfg.WIN_COPY || ''}`}</p>
        </div>}
      </section>
    </>}
    {result && <div className="modal" role="dialog" aria-modal="true" aria-label={title} aria-describedby="result-detail"><div className={`result ${game.phase === 'lost' ? 'failure' : ''}`}>
      <h2 className="result-title">{game.phase === 'lost' ? cfg.FAIL_HEADING || "おっと！" : title}</h2>
      {game.phase === 'lost' && <>
        <div className="failure-art" aria-hidden="true"><div className="failure-plate"><img src={cfg.PLATE_IMG || './assets/serving-plate.webp'} alt="" /><div className="failure-leftover"><PastaImage kind="FARFALLE" cfg={cfg} /></div><div className="failure-leftover"><PastaImage kind="RIGATONI" cfg={cfg} /></div></div></div>
        <p className="failure-reason">{title}</p>
      </>}
      <p id="result-detail" className="sr-only">{game.phase === 'paused' ? cfg.PAUSED_LABEL : cfg['LEVEL_' + (game.level + 1)]}. {copy}</p>
      <button className="primary" data-qa={game.phase === 'paused' ? 'resume' : 'replay'} onClick={() => {
            if (game.phase === 'paused') resume();else start(0);
          }}><span>{game.phase === 'paused' ? cfg.RESUME : cfg.PLAY_AGAIN}</span><Icon name="arrow" /><InkFrame variant="underline" seed={8} /></button>
    </div></div>}
    </div>
    {!result && flights.map(f => <div key={f.id} className="flight" style={{
      left: f.x,
      top: f.y,
      '--dx': f.dx + 'px',
      '--dy': f.dy + 'px',
      '--angle': f.angle + 'rad'
    }}><PastaImage cfg={cfg} kind={f.kind} /></div>)}
  </main>;
}
function App() {
  const [cfg, setCfg] = useState(null);
  useEffect(() => {
    document.documentElement.lang = 'ja';
    let alive = true;
    (async () => {
      let raw = {};
      try {
        const res = await fetch('./game.config.json', {
          cache: 'no-store'
        });
        if (res.ok) raw = await res.json();
      } catch (_) {}
      const parsed = {
        FARFALLE_IMG: "./assets/pasta_farfalle.png",
        RIGATONI_IMG: "./assets/pasta_rigatoni.png",
        SHELL_IMG: "./assets/pasta_shell.png",
        RAVIOLI_IMG: "./assets/pasta_ravioli.png",
        WHEEL_IMG: "./assets/pasta_wheel.png",
        FUSILLI_IMG: "./assets/pasta_fusilli.png",
        MACARONI_IMG: "./assets/pasta_macaroni.png",
        PLATE_IMG: "./assets/serving-plate.webp",
        TOMATO_IMG: "./assets/food_tomato.png",
        MUSHROOM_IMG: "./assets/food_mushroom.png",
        BASIL_IMG: "./assets/food_basil.png",
        SECRET_IMG: "./assets/food_secret_pizza.png",
        COVER_IMG: "./assets/cover-pasta-plate.webp",
        TOMATO_NAME: "トマト",
        MUSHROOM_NAME: "マッシュルーム",
        BASIL_NAME: "バジル",
        SECRET_NAME: "隠しピザ",
        SECRET_HINT: "隠しピザ！タップで出そう。",
        SECRET_FOUND: "隠しピザを見つけた！",
        ...flattenConfig(raw)
      };
      if (!parsed.START) {
        Object.assign(parsed, {
          TITLE: "パスタトリオ",
          START: "料理開始",
          PLAY_AGAIN: "もう一度",
          NEXT: "次の一皿へ",
          RESUME: "続ける",
          RULE_PICK: "上に出ているパスタをタップしてトレイに入れよう。",
          RULE_MATCH: "同じ種類を3つそろえて全部消そう！",
          RULE_LOSE: "満杯か時間切れでゲームオーバー。",
          WIN_TITLE: "できあがり！",
          STAGE_TITLE: "一皿完成！",
          FAIL_FULL_TITLE: "トレイがいっぱい！",
          FAIL_TIME_TITLE: "時間切れ！",
          PAUSE_TITLE: "ちょっとひと休み",
          TIME_UNIT: "秒",
          TRAY_LABEL: "トレイ",
          FIRST_HINT: "リボン型のパスタを3つタップ。",
          MATCH_HINT: "同じ種類を3つそろえよう",
          BOARD_LABEL: "上に出ているパスタをタップ。同じ種類を3つそろえると消えるよ。",
          SOUND_ON: true
        });
      }
      if (alive) {
        document.title = parsed.TITLE || "パスタトリオ";
        setCfg(parsed);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);
  if (!cfg) return <div className="loading" style={{
    width: '100%',
    height: '100%',
    background: '#fbfaef'
  }} />;
  return <Game cfg={cfg} />;
}
createRoot(document.getElementById('root')).render(<App />);

// Bundled Japanese glyph fallback is part of editable game source.
{
  const css = document.createElement("style");
  css.textContent = "@font-face{font-family:FloraJP;src:url(\"./assets/flora-jp.woff\");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}body,button,input,textarea,select,h1,h2,h3{font-family:FloraJP,system-ui,sans-serif}html[lang=ja]{line-break:strict}";
  document.head.appendChild(css);
}
document.documentElement.lang = "ja";
