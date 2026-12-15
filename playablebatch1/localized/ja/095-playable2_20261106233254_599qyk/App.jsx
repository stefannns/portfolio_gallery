// BEGIN LOCALIZED JAPANESE FONT
/* Japanese glyph subset of Noto Sans JP. Copyright 2014-2021 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
https://scripts.sil.org/OFL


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
{const localizedFontStyle=document.createElement("style");localizedFontStyle.setAttribute("data-locale-font","ja");localizedFontStyle.textContent="@font-face{font-family:\"Playable JP\";src:url(\"assets/fonts/japanese-ui.woff\") format(\"woff\");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}@font-face{font-family:\"Poppins\";src:url(\"assets/fonts/japanese-ui.woff\") format(\"woff\");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+2E80-2FFF,U+3000-30FF,U+31F0-31FF,U+3400-9FFF,U+F900-FAFF,U+FF00-FFEF,U+20000-2FFFF;}html,body{font-family:\"Playable JP\",sans-serif}html:lang(ja) button,html:lang(ja) input{line-height:1.4}";document.head.appendChild(localizedFontStyle);document.documentElement.lang="ja";}
// END LOCALIZED JAPANESE FONT
document.documentElement.lang = "ja";
// Editable Batch 2 game. Rebuild using the platform app/h5_build/build.js.
const PACKAGE_CONFIG_FALLBACK = {
  "tweaks": [{
    "id": "FLIGHT_MS",
    "kind": "number",
    "label": "Flight duration (ms)",
    "value": 120,
    "default": 120,
    "min": 80,
    "max": 500,
    "step": 10
  }, {
    "id": "PAUSE_MS",
    "kind": "number",
    "label": "Result pause (ms)",
    "value": 250,
    "default": 250,
    "min": 150,
    "max": 1500,
    "step": 50
  }, {
    "id": "REVERSE_INTERVAL_MS",
    "kind": "number",
    "label": "Direction interval (ms)",
    "value": 3500,
    "default": 3500,
    "min": 1500,
    "max": 10000,
    "step": 100
  }, {
    "id": "REVERSE_FROM_LEVEL",
    "kind": "number",
    "label": "First reversing level",
    "value": 7,
    "default": 7,
    "min": 1,
    "max": 15,
    "step": 1
  }, {
    "id": "LEVEL_1_PINS",
    "kind": "number",
    "label": "Level 1 pins",
    "value": 6,
    "default": 6,
    "min": 1,
    "max": 12,
    "step": 1
  }, {
    "id": "LEVEL_2_PINS",
    "kind": "number",
    "label": "Level 2 pins",
    "value": 6,
    "default": 6,
    "min": 1,
    "max": 12,
    "step": 1
  }, {
    "id": "LEVEL_3_PINS",
    "kind": "number",
    "label": "Level 3 pins",
    "value": 6,
    "default": 6,
    "min": 1,
    "max": 12,
    "step": 1
  }, {
    "id": "LEVEL_4_PINS",
    "kind": "number",
    "label": "Level 4 pins",
    "value": 6,
    "default": 6,
    "min": 1,
    "max": 12,
    "step": 1
  }, {
    "id": "LEVEL_5_PINS",
    "kind": "number",
    "label": "Level 5 pins",
    "value": 7,
    "default": 7,
    "min": 1,
    "max": 12,
    "step": 1
  }, {
    "id": "LEVEL_6_PINS",
    "kind": "number",
    "label": "Level 6 pins",
    "value": 7,
    "default": 7,
    "min": 1,
    "max": 12,
    "step": 1
  }, {
    "id": "LEVEL_7_PINS",
    "kind": "number",
    "label": "Level 7 pins",
    "value": 7,
    "default": 7,
    "min": 1,
    "max": 12,
    "step": 1
  }, {
    "id": "LEVEL_8_PINS",
    "kind": "number",
    "label": "Level 8 pins",
    "value": 7,
    "default": 7,
    "min": 1,
    "max": 12,
    "step": 1
  }, {
    "id": "LEVEL_9_PINS",
    "kind": "number",
    "label": "Level 9 pins",
    "value": 7,
    "default": 7,
    "min": 1,
    "max": 12,
    "step": 1
  }, {
    "id": "LEVEL_10_PINS",
    "kind": "number",
    "label": "Level 10 pins",
    "value": 7,
    "default": 7,
    "min": 1,
    "max": 12,
    "step": 1
  }, {
    "id": "LEVEL_11_PINS",
    "kind": "number",
    "label": "Level 11 pins",
    "value": 7,
    "default": 7,
    "min": 1,
    "max": 12,
    "step": 1
  }, {
    "id": "LEVEL_12_PINS",
    "kind": "number",
    "label": "Level 12 pins",
    "value": 8,
    "default": 8,
    "min": 1,
    "max": 12,
    "step": 1
  }, {
    "id": "LEVEL_13_PINS",
    "kind": "number",
    "label": "Level 13 pins",
    "value": 8,
    "default": 8,
    "min": 1,
    "max": 12,
    "step": 1
  }, {
    "id": "LEVEL_14_PINS",
    "kind": "number",
    "label": "Level 14 pins",
    "value": 8,
    "default": 8,
    "min": 1,
    "max": 12,
    "step": 1
  }, {
    "id": "LEVEL_15_PINS",
    "kind": "number",
    "label": "Level 15 pins",
    "value": 8,
    "default": 8,
    "min": 1,
    "max": 12,
    "step": 1
  }, {
    "id": "LEVEL_1_SPEED",
    "kind": "number",
    "label": "Level 1 speed (degrees/s)",
    "value": 84,
    "default": 84,
    "min": 10,
    "max": 150,
    "step": 1
  }, {
    "id": "LEVEL_2_SPEED",
    "kind": "number",
    "label": "Level 2 speed (degrees/s)",
    "value": 88,
    "default": 88,
    "min": 10,
    "max": 150,
    "step": 1
  }, {
    "id": "LEVEL_3_SPEED",
    "kind": "number",
    "label": "Level 3 speed (degrees/s)",
    "value": 92,
    "default": 92,
    "min": 10,
    "max": 150,
    "step": 1
  }, {
    "id": "LEVEL_4_SPEED",
    "kind": "number",
    "label": "Level 4 speed (degrees/s)",
    "value": 96,
    "default": 96,
    "min": 10,
    "max": 150,
    "step": 1
  }, {
    "id": "LEVEL_5_SPEED",
    "kind": "number",
    "label": "Level 5 speed (degrees/s)",
    "value": 101,
    "default": 101,
    "min": 10,
    "max": 150,
    "step": 1
  }, {
    "id": "LEVEL_6_SPEED",
    "kind": "number",
    "label": "Level 6 speed (degrees/s)",
    "value": 106,
    "default": 106,
    "min": 10,
    "max": 150,
    "step": 1
  }, {
    "id": "LEVEL_7_SPEED",
    "kind": "number",
    "label": "Level 7 speed (degrees/s)",
    "value": 111,
    "default": 111,
    "min": 10,
    "max": 150,
    "step": 1
  }, {
    "id": "LEVEL_8_SPEED",
    "kind": "number",
    "label": "Level 8 speed (degrees/s)",
    "value": 116,
    "default": 116,
    "min": 10,
    "max": 150,
    "step": 1
  }, {
    "id": "LEVEL_9_SPEED",
    "kind": "number",
    "label": "Level 9 speed (degrees/s)",
    "value": 121,
    "default": 121,
    "min": 10,
    "max": 150,
    "step": 1
  }, {
    "id": "LEVEL_10_SPEED",
    "kind": "number",
    "label": "Level 10 speed (degrees/s)",
    "value": 126,
    "default": 126,
    "min": 10,
    "max": 150,
    "step": 1
  }, {
    "id": "LEVEL_11_SPEED",
    "kind": "number",
    "label": "Level 11 speed (degrees/s)",
    "value": 131,
    "default": 131,
    "min": 10,
    "max": 150,
    "step": 1
  }, {
    "id": "LEVEL_12_SPEED",
    "kind": "number",
    "label": "Level 12 speed (degrees/s)",
    "value": 136,
    "default": 136,
    "min": 10,
    "max": 150,
    "step": 1
  }, {
    "id": "LEVEL_13_SPEED",
    "kind": "number",
    "label": "Level 13 speed (degrees/s)",
    "value": 141,
    "default": 141,
    "min": 10,
    "max": 150,
    "step": 1
  }, {
    "id": "LEVEL_14_SPEED",
    "kind": "number",
    "label": "Level 14 speed (degrees/s)",
    "value": 146,
    "default": 146,
    "min": 10,
    "max": 150,
    "step": 1
  }, {
    "id": "LEVEL_15_SPEED",
    "kind": "number",
    "label": "Level 15 speed (degrees/s)",
    "value": 150,
    "default": 150,
    "min": 10,
    "max": 150,
    "step": 1
  }],
  "texts": [{
    "id": "GUIDE",
    "label": "Instruction",
    "value": "タップしてピンを刺そう",
    "default": "タップしてピンを刺そう",
    "max_length": 40
  }, {
    "id": "LEVELS",
    "label": "Level picker",
    "value": "レベル",
    "default": "レベル",
    "max_length": 20
  }],
  "images": [],
  "config_version": "2.0",
  "playable": {
    "post_id": "112333418880417396",
    "version_id": "112333418880400029",
    "runtime_target": "h5",
    "h5_playstyle_type": "general_game",
    "content_locale": "ja",
    "min_capability_level": 1,
    "full_capability_level": 1
  }
};
const PACKAGE_HTML_STYLES = "\n    html, body, #root { width: 100%; height: 100%; margin: 0; padding: 0; overflow: hidden; }\n    body { background: #050510; -webkit-tap-highlight-color: transparent; }\n  ";
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

// Keep startup usable when the host stalls the local config request.
async function loadGameConfig() {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let deadline;
  try {
    const request = fetch('./game.config.json', {
      signal: controller?.signal
    }).then(response => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    });
    const timeout = new Promise((_, reject) => {
      deadline = setTimeout(() => reject(new Error('timed out')), 1200);
    });
    const config = await Promise.race([request, timeout]);
    if (!config || typeof config !== 'object' || Array.isArray(config) || ['tweaks', 'texts', 'images'].some(key => config[key] != null && !Array.isArray(config[key]))) {
      throw new Error('invalid config');
    }
    return config;
  } catch (error) {
    console.warn('[playable] Using packaged defaults:', error.message);
    return null;
  } finally {
    clearTimeout(deadline);
    controller?.abort();
  }
}

// The feed cover can animate without touching the real game state.
let inFeedCover = window.parent !== window && new URLSearchParams(location.search).get('feedReview') === '1';
if (inFeedCover) {
  document.documentElement.dataset.feedCover = 'true';
  window.addEventListener('message', event => {
    if (event.source !== window.parent || event.origin !== location.origin || event.data?.type !== 'playable-active') return;
    inFeedCover = event.data.active !== true;
    document.documentElement.dataset.feedCover = String(inFeedCover);
  });
}
const css = `
@font-face {
  font-family: 'Poppins';
  src: url('./assets/fonts/poppins/Poppins-Regular.woff2') format('woff2');
  font-weight: 400;
  font-style: normal;
  font-display: swap;
}

@font-face {
  font-family: 'Poppins';
  src: url('./assets/fonts/poppins/Poppins-Bold.woff2') format('woff2');
  font-weight: 700;
  font-style: normal;
  font-display: swap;
}

:root {
  --font-display: "Poppins", "PingFang SC", system-ui, sans-serif;
  --font-body:    "Poppins", "PingFang SC", system-ui, sans-serif;
  --font-mono:    ui-monospace, Menlo, monospace;
}
* { box-sizing: border-box; }
html, body, #root { width:100%; height:100%; margin:0; }
.game { width:100%; height:100%; overflow:clip; position:relative; background:#fff; color:#111; font-family:var(--font-body); touch-action:manipulation; user-select:none; }
.stage { position:absolute; inset:0; width:100%; height:100%; touch-action:none; }
.stage svg { width:100%; height:100%; display:block; }
.hint { font-family:var(--font-body); font-size:18px; font-weight:700; fill:#242424; animation:breathe 2.7s ease-in-out infinite; }
@keyframes breathe { 0%,100%{opacity:.72} 50%{opacity:1} }
@media (prefers-reduced-motion: reduce) { .hint {animation:none} }
.level-number { font-family:var(--font-display); font-size:48px; font-weight:700; fill:#fff; text-anchor:middle; dominant-baseline:central; }
.queue-number { font-family:var(--font-display); font-size:12px; font-weight:700; fill:white; text-anchor:middle; dominant-baseline:central; }
.menu-button { position:absolute; top:max(18px, env(safe-area-inset-top, 0px)); right:30px; width:44px; height:44px; border:0; padding:10px; background:transparent; border-radius:50%; color:#111; display:grid; place-items:center; cursor:pointer; }
[data-feed-cover="true"] .menu-button,[data-feed-cover="true"] .level-number,[data-feed-cover="true"] .live-pins{visibility:hidden}
.cover-pins{display:none}
[data-feed-cover="true"] .cover-pins{display:block}
.cover-attached{opacity:0;transform-origin:195px 216px;animation:cover-spin 1.9s linear infinite}
.cover-shot{animation:cover-shot 1.9s linear infinite}
@keyframes cover-spin{0%,27.99%{transform:rotate(0deg);opacity:0}28%{transform:rotate(0deg);opacity:1}92%{transform:rotate(100deg);opacity:1}100%{transform:rotate(112deg);opacity:0}}
@keyframes cover-shot{0%,18%{transform:translateY(0);opacity:1}27.99%{transform:translateY(-77px);opacity:1}28%,100%{transform:translateY(-77px);opacity:0}}
@media(prefers-reduced-motion:reduce){.cover-attached,.cover-shot{animation:none}}
.menu-button:focus-visible,.level-choice:focus-visible,.close:focus-visible { outline:2px solid #666; outline-offset:3px; }
.menu { position:absolute; top:max(65px, env(safe-area-inset-top, 0px)); right:20px; width:min(260px, calc(100% - 40px)); padding:18px; background:#fff; border:1px solid #e5e5e5; box-shadow:0 10px 32px #00000019; border-radius:16px; }
.menu-head { display:flex; justify-content:space-between; align-items:center; font:700 16px var(--font-display); margin-bottom:12px; }
.close { border:0; background:transparent; font:400 24px var(--font-display); line-height:1; cursor:pointer; }
.grid { display:grid; grid-template-columns:repeat(5,1fr); gap:6px; }
.level-choice { width:100%; aspect-ratio:1; border-radius:50%; border:1px solid #e1e1e1; background:#fff; font:700 13px var(--font-display); cursor:pointer; }
.level-choice.current { background:#111; border-color:#111; color:#fff; }
.level-choice:disabled { color:#c5c5c5; border-color:#f1f1f1; cursor:default; }
`;

// Short sounds: launch, attachment, collision, clear, and selection.
if (window.SFX) window.SFX.register({
  launch: './assets/sfx_launch.mp3',
  attach: './assets/sfx_attach.mp3',
  clear: './assets/sfx_clear.mp3',
  collision: './assets/sfx_fail.mp3',
  select: './assets/sfx_select.mp3',
  choose: './assets/sfx_attach_tick.mp3'
});
const play = key => {
  try {
    if (key === 'clear' || key === 'collision') window.SFX?.playOnce(key);else window.SFX?.play(key);
  } catch (_) {}
};
const CX = 195,
  CY = 216,
  R = 59,
  OUT = 121,
  START_Y = 414,
  END_Y = CY + OUT;
const defaults = {
  FLIGHT_MS: 120,
  PAUSE_MS: 250,
  REVERSE_INTERVAL_MS: 3500,
  REVERSE_FROM_LEVEL: 7,
  GUIDE: "タップしてピンを刺そう",
  LEVELS: "レベル"
};
const levelSpeeds = [84, 88, 92, 96, 101, 106, 111, 116, 121, 126, 131, 136, 141, 146, 150];
const levelPinCounts = [6, 6, 6, 6, 7, 7, 7, 7, 7, 7, 7, 8, 8, 8, 8];
function startingPins(level) {
  const count = Math.floor(level / 2);
  const firstAngle = (220 + level * 47) % 360;
  // Keep a large open arc for the shot queue, even on the busiest wheels.
  return Array.from({
    length: count
  }, (_, index) => (firstAngle + index * 22) % 360);
}
function angleDist(a, b) {
  return Math.abs((a - b + 540) % 360 - 180);
}
function pointSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax,
    dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function App() {
  const [cfg, setCfg] = useState(defaults);
  const readyRef = useRef(false),
    pendingLaunch = useRef(false);
  const [view, setView] = useState({
    level: 1,
    pinCount: 6,
    remaining: 6,
    pins: [],
    phase: 'idle',
    angle: 0,
    started: false,
    unlocked: 1,
    menu: false
  });
  const state = useRef({
    ...view,
    angle: 0,
    elapsed: 0,
    flight: 0,
    resultTime: 0,
    launches: 0
  });
  const cfgRef = useRef(defaults),
    wheelRef = useRef(null),
    flyRef = useRef(null),
    frameRef = useRef(0),
    lastRef = useRef(0),
    pressRef = useRef(null);
  const sync = () => {
    const s = state.current;
    setView({
      ...s,
      pins: [...s.pins]
    });
  };
  const setup = (level, preserveStarted = true) => {
    const s = state.current,
      c = cfgRef.current;
    s.level = level;
    s.pinCount = c[`LEVEL_${level}_PINS`] ?? levelPinCounts[level - 1];
    s.remaining = s.pinCount;
    s.pins = startingPins(level);
    s.phase = 'idle';
    s.elapsed = 0;
    s.flight = 0;
    s.resultTime = 0;
    s.menu = false;
    if (!preserveStarted) {
      s.started = false;
      s.angle = 0;
    }
    window.SFX?.reset?.();
    sync();
    console.log('level setup', level, 'pins', s.remaining);
  };
  const launch = () => {
    const s = state.current;
    if (inFeedCover || s.phase !== 'idle' || s.menu) return;
    s.started = true;
    s.phase = 'flying';
    s.flight = 0;
    s.launches++;
    play('launch');
    sync();
    console.log('launch', s.level, s.remaining);
  };
  useEffect(() => {
    let live = true;
    loadGameConfig().then(config => {
      if (!live) return;
      const data = config || {};
      const c = {
        ...defaults
      };
      for (const item of [...(data.tweaks || []), ...(data.texts || [])]) c[item.id] = item.value;
      for (const item of data.images || []) c[item.id] = item.path;
      cfgRef.current = c;
      setCfg(c);
      setup(1, false);
      readyRef.current = true;
      if (pendingLaunch.current) {
        pendingLaunch.current = false;
        launch();
      }
    });
    try {
      state.current.unlocked = Math.max(1, Math.min(15, Number(localStorage.getItem('pin-wheel-unlocked')) || 1));
    } catch (_) {}
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    const tick = t => {
      const s = state.current,
        c = cfgRef.current;
      let dt = lastRef.current ? t - lastRef.current : 0;
      lastRef.current = t;
      if (dt > 100) dt = 16;
      dt = Math.min(dt, 32);
      if (document.hidden || s.menu || inFeedCover) dt = 0;
      s.elapsed += dt;
      // Keep turning through the brief clear or retry feedback.
      const dir = s.level >= c.REVERSE_FROM_LEVEL && Math.floor(s.elapsed / c.REVERSE_INTERVAL_MS) % 2 ? -1 : 1;
      const angularSpeed = dir * (c[`LEVEL_${s.level}_SPEED`] ?? levelSpeeds[s.level - 1]);
      const flightMs = c.FLIGHT_MS || defaults.FLIGHT_MS;
      s.angle = (s.angle + angularSpeed * dt / 1000 + 360) % 360;
      if (wheelRef.current) wheelRef.current.setAttribute('transform', `rotate(${s.angle} ${CX} ${CY})`);
      if (s.phase === 'idle' || s.phase === 'flying') {
        if (s.phase === 'flying') {
          const prev = s.flight;
          s.flight = Math.min(flightMs, s.flight + dt);
          const y = START_Y + (END_Y - START_Y) * s.flight / flightMs;
          if (flyRef.current) flyRef.current.setAttribute('transform', `translate(0 ${y - START_Y})`);
          // Sample every 4ms across the swept segment, including the final landing frame.
          let hit = false,
            impactY = y,
            impactX = CX;
          for (let u = prev; u <= s.flight + 0.01; u += 4) {
            const sampleY = START_Y + (END_Y - START_Y) * Math.min(u, s.flight) / flightMs;
            const sampleAngle = s.angle - angularSpeed * (s.flight - u) / 1000;
            for (const a of s.pins) {
              const rad = (a + sampleAngle) * Math.PI / 180;
              const x = CX + Math.cos(rad) * OUT,
                py = CY + Math.sin(rad) * OUT;
              // Needle ball versus the entire moving vertical shaft, plus the shaft near its root.
              const nearY = Math.max(sampleY - 62, Math.min(sampleY, py));
              if (Math.hypot(x - CX, py - nearY) < 14) {
                hit = true;
                impactY = sampleY;
                impactX = x;
                break;
              }
              const ax = CX + Math.cos(rad) * R,
                ay = CY + Math.sin(rad) * R;
              const bx = CX + Math.cos(rad) * OUT,
                by = CY + Math.sin(rad) * OUT;
              // Also test the moving ball against the stationary shaft, and both shaft endpoints.
              if (pointSegment(CX, sampleY, ax, ay, bx, by) < 13 || pointSegment(ax, ay, CX, sampleY - 62, CX, sampleY) < 2.5 || pointSegment(CX, sampleY - 62, ax, ay, bx, by) < 2.5) {
                hit = true;
                impactY = sampleY;
                impactX = bx;
                break;
              }
              if (Math.abs(bx - ax) > 0.0001) {
                const k = (CX - ax) / (bx - ax),
                  iy = ay + k * (by - ay);
                if (k >= 0 && k <= 1 && iy >= sampleY - 62 && iy <= sampleY) {
                  hit = true;
                  impactY = sampleY;
                  impactX = bx;
                  break;
                }
              }
            }
            if (hit) break;
          }
          // Include the exact landing endpoint even if the sampling step doesn't divide dt.
          if (!hit && s.flight >= flightMs) {
            hit = s.pins.some(a => angleDist((a + s.angle + 360) % 360, 90) < 13);
          }
          if (hit) {
            s.phase = 'collision';
            s.resultTime = 0;
            s.impactY = impactY;
            s.reboundDir = Math.abs(impactX - CX) > 1 ? impactX > CX ? -1 : 1 : angularSpeed > 0 ? 1 : -1;
            if (flyRef.current) flyRef.current.setAttribute('transform', `translate(0 ${impactY - START_Y})`);
            play('collision');
            sync();
            console.log('collision', s.level);
          } else if (s.flight >= flightMs) {
            s.pins.push((90 - s.angle + 360) % 360);
            s.remaining--;
            if (s.remaining === 0) {
              s.phase = 'clear';
              s.resultTime = 0;
              play('clear');
              s.unlocked = Math.max(s.unlocked, Math.min(15, s.level + 1));
              try {
                localStorage.setItem('pin-wheel-unlocked', String(s.unlocked));
              } catch (_) {}
              console.log('level clear', s.level, 'unlocked', s.unlocked);
            } else {
              s.phase = 'idle';
              play('attach');
              console.log('attach', s.level, s.remaining);
            }
            sync();
          }
        }
      } else if (s.phase === 'collision' || s.phase === 'clear') {
        s.resultTime += dt;
        if (s.phase === 'collision' && flyRef.current) {
          // A short recoil gives way to gravity: the failed pin tumbles off the wheel.
          const t = s.resultTime / 1000,
            x = s.reboundDir * (70 * t + 90 * t * t);
          const y = s.impactY + 75 * t + 620 * t * t,
            rotation = s.reboundDir * Math.min(110, 200 * t);
          flyRef.current.setAttribute('transform', `translate(${x} ${y - START_Y}) rotate(${rotation} ${CX} ${START_Y})`);
        }
        const pause = s.phase === 'collision' ? 700 : c.PAUSE_MS ?? defaults.PAUSE_MS;
        if (s.resultTime >= pause) {
          if (s.phase === 'collision') setup(s.level);else setup(s.level < 15 ? s.level + 1 : 15);
        }
      }
      frameRef.current = requestAnimationFrame(tick);
    };
    frameRef.current = requestAnimationFrame(tick);
    const visibility = () => {
      lastRef.current = 0;
    };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      cancelAnimationFrame(frameRef.current);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);
  const down = e => {
    if (inFeedCover || e.isPrimary === false || e.button > 0 || pressRef.current !== null) return;
    pressRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch (_) {}
    if (!readyRef.current) {
      pendingLaunch.current = true;
      return;
    }
    launch();
  };
  const cancel = e => {
    if (pressRef.current === e.pointerId) pressRef.current = null;
  };
  const up = cancel;
  const toggle = () => {
    if (!readyRef.current) return;
    const s = state.current;
    if (s.phase === 'flying' || s.phase === 'clear' || s.phase === 'collision') return;
    s.menu = !s.menu;
    play('select');
    sync();
  };
  const choose = n => {
    if (n > state.current.unlocked) return;
    play('choose');
    setup(n);
  };
  const nextPin = view.pinCount - view.remaining + 1;
  const queueGap = Math.min(27, 124 / Math.max(1, view.pinCount - 1));
  const queueRadius = Math.min(10, queueGap * .43);
  return <div className="game" data-testid="game" data-level={view.level} data-remaining={view.remaining} data-phase={view.phase} data-pins={JSON.stringify(view.pins)} data-launches={view.launches || 0} data-unlocked={view.unlocked}>
    <style>{css}</style>
    <div className="stage" data-testid="stage" onPointerDown={down} onPointerUp={up} onPointerCancel={cancel} onLostPointerCapture={cancel}>
      <svg viewBox="0 0 390 598" preserveAspectRatio="xMidYMid meet" aria-label="回転する輪にピンを刺そう">
        <rect width="390" height="598" fill={view.phase === 'collision' ? '#f9e5e4' : view.phase === 'clear' ? '#e3f5e9' : '#fff'} />
        {!view.started && <text className="hint" x="195" y="72" textAnchor="middle">{cfg.GUIDE}</text>}
        <g className="cover-pins" aria-hidden="true">
          <g className="cover-attached">
            <line x1={CX} x2={CX} y1={CY + R} y2={END_Y} stroke="#101010" strokeWidth="2.4" /><circle cx={CX} cy={END_Y} r="10" fill="#101010" />
          </g>
          <g className="cover-shot"><line x1={CX} x2={CX} y1={START_Y - 62} y2={START_Y} stroke="#101010" strokeWidth="2.4" /><circle cx={CX} cy={START_Y} r="10" fill="#101010" /><text className="queue-number" x={CX} y={START_Y + 1}>1</text></g>
        </g>
        <g className="live-pins" ref={wheelRef} data-testid="wheel" transform={`rotate(${view.angle} ${CX} ${CY})`}>
          {view.pins.map((a, i) => {
            const r = a * Math.PI / 180;
            return <g key={i}><line x1={CX + Math.cos(r) * R} y1={CY + Math.sin(r) * R} x2={CX + Math.cos(r) * OUT} y2={CY + Math.sin(r) * OUT} stroke="#101010" strokeWidth="2.4" /><circle cx={CX + Math.cos(r) * OUT} cy={CY + Math.sin(r) * OUT} r="9" fill="#101010" /></g>;
          })}
        </g>
        <circle cx={CX} cy={CY} r={R} fill="#101010" />
        <text x={CX} y={CY + 1} className="level-number">{view.level}</text>
        {(view.phase === 'flying' || view.phase === 'collision') && <g ref={flyRef} data-testid="flying"><line x1={CX} y1={START_Y - 62} x2={CX} y2={START_Y} stroke="#101010" strokeWidth="2.4" /><circle cx={CX} cy={START_Y} r="12" fill="#101010" /><text className="queue-number" x={CX} y={START_Y + 1}>{nextPin}</text></g>}
        {Array.from({
          length: Math.max(0, view.remaining - (view.phase === 'flying' || view.phase === 'collision' ? 1 : 0))
        }, (_, i) => {
          const index = i + (view.phase === 'flying' || view.phase === 'collision' ? 1 : 0);
          const num = nextPin + index;
          const y = START_Y + index * queueGap;
          return <g className="live-pins" key={num}><line x1={CX} y1={y - Math.min(18, queueGap - queueRadius)} x2={CX} y2={y - queueRadius} stroke="#101010" strokeWidth="2" /><circle cx={CX} cy={y} r={queueRadius} fill="#101010" /><text className="queue-number" style={{
              fontSize: Math.min(12, queueRadius * 1.35)
            }} x={CX} y={y + 1}>{num}</text></g>;
        })}
      </svg>
    </div>
    <button className="menu-button" aria-label={cfg.LEVELS} data-testid="levels-button" onClick={toggle}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 6h2M10 6h10M4 12h2M10 12h10M4 18h2M10 18h10" /></svg></button>
    {view.menu && <div className="menu" data-testid="menu"><div className="menu-head"><span>{cfg.LEVELS}</span><button className="close" aria-label="閉じる" onClick={toggle}>×</button></div><div className="grid">{Array.from({
          length: 15
        }, (_, i) => <button className={`level-choice ${view.level === i + 1 ? 'current' : ''}`} key={i} disabled={i + 1 > view.unlocked} onClick={() => choose(i + 1)}>{i + 1}</button>)}</div></div>}
  </div>;
}
createRoot(document.getElementById('root')).render(<><style>{PACKAGE_HTML_STYLES}</style>{<App />}</>);
