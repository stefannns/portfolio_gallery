import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';

const fallback = {
  ROUND_SECONDS: 50,
  PATROL_INTERVAL: 12,
  HIDE_SECONDS: 3,
  COVERAGE_GOAL: 0.55,
  REWARD: 150,
  GUIDE: 'Drag to spray · hide from the cops',
  HIDE: 'HIDE',
  HIDING: 'HIDING',
  WARNING: 'COPS NEARBY!',
  SPOTTED: 'Caught!',
  RESULT: 'NICE WORK!',
  ACCURACY: 'COMPLETE',
  EARNED: 'WALLS TAGGED',
  BONUS: 'CLEAN ESCAPES',
  AGAIN: 'PLAY AGAIN',
  NEXT: 'NEW MURAL!',
  UNLOCK_COLORS: 'NEW COLORS + OUTFIT!',
  UNLOCK_STYLE: 'NEW PAINT STYLE!',
  ALLEY: './assets/alley.webp',
  ARTIST: './assets/artist.png',
  POLICE_CAR: './assets/police_car.png',
  HIDE_BOX: './assets/hide_box.svg',
};

const PALETTES = [
  ['#ff4c84', '#ffcb3f', '#38ded0'],
  ['#e97dff', '#ff8a3f', '#83ed76'],
  ['#ff5e6c', '#ffe465', '#5fa9ff'],
];

const LOCATION_THEMES = [
  { name: 'SUNSET ALLEY', tint: 'none', wallBg: '#463348', brickStroke: '#352438' },
  { name: 'NEON BACKLOT', tint: 'brightness(0.95) contrast(1.08)', wallBg: '#342c4c', brickStroke: '#241e38' },
  { name: 'DOWNTOWN ROOF', tint: 'brightness(1.04) saturate(1.12)', wallBg: '#3e3832', brickStroke: '#2b2622' },
];

const getColors = (cash) => PALETTES[cash >= 400 ? 2 : cash >= 180 ? 1 : 0];
const getStyleTier = (cash) => (cash >= 400 ? 2 : cash >= 180 ? 1 : 0);

// 3-letter Street Graffiti Word Art Stencils ("GTA", "TAG", "ART")
// Connected on a shared 3D graffiti drop-block base so it reads as ONE bold multi-color street piece
const LETTER_PATHS = [
  // Level 0: "G - T - A" Street Bubble Block Letters
  [
    // 'G' (x: 24..108, y: 20..108)
    [[106, 20], [24, 20], [24, 108], [106, 108], [106, 56], [62, 56], [62, 76], [82, 76], [82, 86], [48, 86], [48, 42], [106, 42]],
    // 'T' (x: 132..222, y: 20..108)
    [[132, 20], [222, 20], [222, 46], [192, 46], [192, 108], [162, 108], [162, 46], [132, 46]],
    // 'A' (x: 236..308, y: 20..108)
    [[252, 20], [292, 20], [308, 108], [282, 108], [278, 84], [266, 84], [262, 108], [236, 108]],
  ],
  // Level 1: "T - A - G" Street Bubble Block Letters
  [
    // 'T' (x: 22..108, y: 20..108)
    [[22, 20], [108, 20], [108, 46], [79, 46], [79, 108], [51, 108], [51, 46], [22, 46]],
    // 'A' (x: 134..220, y: 20..108)
    [[154, 20], [200, 20], [220, 108], [190, 108], [185, 84], [169, 84], [164, 108], [134, 108]],
    // 'G' (x: 234..308, y: 20..108)
    [[308, 20], [234, 20], [234, 108], [308, 108], [308, 56], [268, 56], [268, 76], [286, 76], [286, 86], [256, 86], [256, 42], [308, 42]],
  ],
  // Level 2: "A - R - T" Street Bubble Block Letters
  [
    // 'A' (x: 22..108, y: 20..108)
    [[42, 20], [88, 20], [108, 108], [80, 108], [75, 84], [55, 84], [50, 108], [22, 108]],
    // 'R' (x: 134..220, y: 20..108)
    [[134, 20], [214, 20], [218, 62], [196, 72], [220, 108], [188, 108], [172, 78], [162, 78], [162, 108], [134, 108]],
    // 'T' (x: 234..308, y: 20..108)
    [[234, 20], [308, 20], [308, 46], [285, 46], [285, 108], [257, 108], [257, 46], [234, 46]],
  ],
];

const ZONE_SETS = LETTER_PATHS;

const ZONE_CENTERS = [
  { x: 65, y: 64 },
  { x: 177, y: 60 },
  { x: 272, y: 64 },
];

const SHAPE_SETS = ZONE_SETS.map((set) =>
  set.map((points) => {
    const p = new Path2D();
    points.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
    p.closePath();
    return p;
  })
);

const shapesFor = (level) => SHAPE_SETS[Math.min(level, SHAPE_SETS.length - 1)];
const zonesFor = (level) => ZONE_SETS[Math.min(level, ZONE_SETS.length - 1)];

// Use the supplied clips without depending on an injected host audio library.
const clipPaths = {
  select: './assets/sfx_select.mp3', hide: './assets/sfx_hide.mp3',
  cash: './assets/sfx_cash.mp3', result: './assets/sfx_win.mp3',
};
const clipPool = new Map();
let soundEnabled = false;
let synth = null;
let sprayVoice = null;
const lastSound = new Map();
function unlockAudio() {
  soundEnabled = true;
  try {
    const Native = window.AudioContext || window.webkitAudioContext;
    if (Native && !synth) synth = new Native();
    synth?.resume().catch(() => {});
  } catch (_) {}
}
function stopSpray() {
  if (!sprayVoice) return;
  try { sprayVoice.source.stop(); } catch (_) {}
  sprayVoice = null;
}
function spraySound() {
  if (!soundEnabled || !synth || synth.state !== 'running' || sprayVoice) return;
  const buffer = synth.createBuffer(1, synth.sampleRate, synth.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const source = synth.createBufferSource();
  source.buffer = buffer; source.loop = true;
  const filter = synth.createBiquadFilter(); filter.type = 'bandpass'; filter.frequency.value = 2100;
  const volume = synth.createGain(); volume.gain.value = .045;
  source.connect(filter); filter.connect(volume); volume.connect(synth.destination);
  source.start(); sprayVoice = { source };
}
function sound(key) {
  if (!soundEnabled) return;
  const now = performance.now();
  if (now - (lastSound.get(key) || -10000) < 180) return;
  lastSound.set(key, now);
  try {
    if (clipPaths[key]) {
      if (!clipPool.has(key)) clipPool.set(key, new Audio(clipPaths[key]));
      const clip = clipPool.get(key); clip.volume = key === 'result' ? .35 : .5;
      clip.currentTime = 0; clip.play().catch(() => {}); return;
    }
    if (!synth || synth.state !== 'running') return;
    const oscillator = synth.createOscillator(), gain = synth.createGain(), t = synth.currentTime;
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(key === 'warning' ? 650 : key === 'spotted' ? 180 : 480, t);
    oscillator.frequency.exponentialRampToValueAtTime(key === 'warning' ? 900 : key === 'spotted' ? 90 : 720, t + .16);
    gain.gain.setValueAtTime(0, t); gain.gain.linearRampToValueAtTime(.09, t + .01);
    gain.gain.exponentialRampToValueAtTime(.001, t + .18);
    oscillator.connect(gain); gain.connect(synth.destination); oscillator.start(t); oscillator.stop(t + .2);
  } catch (_) {}
}

function makeGame() {
  return {
    started: false,
    ended: false,
    won: false,
    paused: false,
    start: 0,
    pausedAt: 0,
    clockAt: 0,
    pointerId: null,
    penalty: 0,
    hiddenUntil: 0,
    warning: false,
    warnSince: 0,
    caughtThisWarn: false,
    approaching: false,
    det: 0,
    spotted: 0,
    level: 0,
    cash: 0,
    hits: 0,
    total: 0,
    simHistory: [],
    covered: new Set(),
    zoneDone: [false, false, false],
    readyToFinish: false,
    marks: [],
    drips: [],
    mist: [],
    paintLayer: null,
    painting: false,
    point: null,
    lastSpray: 0,
    hideCount: 0,
    beamCenter: 170,
    previewPhase: 0,
  };
}

export default function App() {
  const [cfg, setCfg] = useState(null);
  const [selected, setSelected] = useState(0);
  const [floatingTag, setFloatingTag] = useState(null);
  const [ui, setUi] = useState({
    started: false,
    ended: false,
    won: false,
    time: 50,
    cash: 0,
    warning: false,
    approaching: false,
    hidden: false,
    det: 0,
    level: 0,
    accuracy: 0,
    notice: '',
    progress: 0,
    zonePcts: [0, 0, 0],
    bonus: 0,
    painting: false,
    readyToFinish: false,
  });

  const game = useRef(makeGame());
  const canvas = useRef(null);
  const color = useRef(0);
  const timer = useRef(null);
  const rafRef = useRef(null);
  const noticeTimer = useRef(null);
  const finishTimer = useRef(null);
  const floatTimer = useRef(null);
  const cfgRef = useRef(fallback);
  const grid = useRef(null);
  const hitContext = useRef(null);
  const previewHost = useRef(window.parent !== window && new URLSearchParams(location.search).get('feedReview') === '1');
  const hostPlaying = useRef(!previewHost.current);
  const reducedMotion = useRef(matchMedia('(prefers-reduced-motion: reduce)').matches);

  useEffect(() => {
    let alive = true;
    fetch('./game.config.json')
      .then((r) => {
        if (!r.ok) throw Error('config');
        return r.json();
      })
      .then((data) => {
        const c = { ...fallback };
        for (const x of [...(data.tweaks || []), ...(data.texts || []), ...(data.images || [])]) {
          c[x.id] = x.path ?? x.value;
        }
        if (alive) {
          cfgRef.current = c;
          setCfg(c);
          setUi((u) => ({ ...u, time: c.ROUND_SECONDS }));
        }
      })
      .catch(() => {
        if (alive) setCfg(fallback);
      });
    return () => {
      alive = false;
    };
  }, []);

  function initGrid() {
    if (grid.current) return;
    const ctx = document.createElement('canvas').getContext('2d');
    hitContext.current = ctx;
    const shapes = shapesFor(game.current.level);
    const g = [];
    for (let y = 20; y < 114; y += 8) {
      for (let x = 20; x < 315; x += 8) {
        let z = -1;
        for (let i = shapes.length - 1; i >= 0; i--) {
          if (ctx.isPointInPath(shapes[i], x, y) && !isCounter(game.current.level, i, x, y)) {
            z = i;
            break;
          }
        }
        if (z >= 0) g.push({ x, y, z, id: `${x}-${y}` });
      }
    }
    grid.current = g;
  }

  function isCounter(level, zone, x, y) {
    const set = level % 3;
    const aZone = set === 0 ? 2 : set === 1 ? 1 : 0;
    const cx = set === 0 ? 272 : set === 1 ? 177 : 65;
    if (zone === aZone && y >= 42 && y <= 66 && Math.abs(x - cx) <= (y - 42) / 3) return true;
    return set === 2 && zone === 1 && x >= 162 && x <= 188 && y >= 38 && y <= 56;
  }

  function completion() {
    const zones = computeZonePcts();
    return { zones, pct: Math.floor(zones.reduce((a, b) => a + b, 0) / 3), ready: zones.every(p => p >= 100) };
  }

  function computeZonePcts() {
    if (!grid.current || !grid.current.length) return [0, 0, 0];
    const g = game.current;
    return [0, 1, 2].map((z) => {
      const cells = grid.current.filter((q) => q.z === z);
      if (!cells.length) return 0;
      const hitCount = cells.filter((q) => g.covered.has(q.id)).length;
      return Math.min(100, Math.floor((hitCount / (cells.length * cfgRef.current.COVERAGE_GOAL)) * 100));
    });
  }

  function showFloat(text, x, y, tone = '#fff68f') {
    clearTimeout(floatTimer.current);
    setFloatingTag({ text, x, y, tone, id: Date.now() + Math.random() });
    floatTimer.current = setTimeout(() => setFloatingTag(null), 850);
  }

  function draw() {
    const el = canvas.current;
    if (!el) return;
    const ctx = el.getContext('2d');
    const g = game.current;
    const theme = LOCATION_THEMES[Math.min(g.level, LOCATION_THEMES.length - 1)];
    const shapes = shapesFor(g.level);
    const colors = getColors(g.cash);
    const activeColor = color.current;

    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, 360, 150);

    // 1. Base drop shadow & brick wall surface frame
    ctx.save();
    ctx.fillStyle = 'rgba(14, 9, 24, 0.42)';
    ctx.beginPath();
    ctx.roundRect(8, 9, 346, 136, 14);
    ctx.fill();

    const wallGrad = ctx.createLinearGradient(0, 4, 0, 144);
    wallGrad.addColorStop(0, theme.wallBg);
    wallGrad.addColorStop(1, '#24192b');
    ctx.fillStyle = wallGrad;
    ctx.beginPath();
    ctx.roundRect(6, 5, 346, 135, 12);
    ctx.fill();

    // Subtle mortar brick lines
    ctx.strokeStyle = theme.brickStroke;
    ctx.lineWidth = 1;
    for (let by = 22; by < 135; by += 18) {
      ctx.beginPath();
      ctx.moveTo(10, by);
      ctx.lineTo(348, by);
      ctx.stroke();
      const offset = (Math.floor(by / 18) % 2) * 22;
      for (let bx = 24 + offset; bx < 342; bx += 44) {
        ctx.beginPath();
        ctx.moveTo(bx, by - 18);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
    }

    // Wall top specular rim & outer border
    ctx.strokeStyle = 'rgba(255, 236, 200, 0.28)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(7, 6, 344, 133, 11);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.translate(18, 17);

    // Unified 3D street graffiti backing plate & crown accent connecting the 3 letters into one mural piece
    ctx.save();
    ctx.fillStyle = 'rgba(18, 11, 30, 0.78)';
    ctx.strokeStyle = '#ffdf6b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(14, 12, 304, 104, 16);
    ctx.fill();
    ctx.stroke();

    // Small street crown icon above the center letter
    ctx.fillStyle = '#ffdf6b';
    ctx.beginPath();
    ctx.moveTo(158, 14);
    ctx.lineTo(164, 4);
    ctx.lineTo(172, 10);
    ctx.lineTo(177, 2);
    ctx.lineTo(182, 10);
    ctx.lineTo(190, 4);
    ctx.lineTo(196, 14);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // 2. Stencil letter shapes with 3D graffiti extrusion & crisp color guides
    zonesFor(g.level).forEach((pts, i) => {
      const isSelected = i === activeColor;
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      // Layer 1: 3D Graffiti Block Extrusion Shadow
      ctx.save();
      ctx.translate(4, 5);
      ctx.fillStyle = '#140d22';
      ctx.fill(shapes[i]);
      ctx.strokeStyle = '#140d22';
      ctx.lineWidth = 8;
      ctx.stroke(shapes[i]);
      ctx.restore();

      // Layer 2: Base letter interior tint (clearly shows target color per letter)
      ctx.fillStyle = colors[i] + (isSelected ? '58' : '32');
      ctx.fill(shapes[i]);

      // Layer 3: Inner bevel contour
      ctx.strokeStyle = '#241c35';
      ctx.lineWidth = 6;
      ctx.stroke(shapes[i]);

      // Layer 4 & 5: Highlight stencil dashed rim (pulses when selected)
      ctx.strokeStyle = isSelected ? '#ffffff' : colors[i];
      ctx.setLineDash(isSelected ? [6, 4] : [4, 4]);
      ctx.lineWidth = isSelected ? 2.8 : 2;
      ctx.stroke(shapes[i]);
      ctx.restore();
    });

    // 2.5 Letter counter-holes ('A' & 'R' inner triangular cutouts) for authentic letter recognition
    const drawLetterCounters = (alpha = 0.85) => {
      ctx.save();
      ctx.fillStyle = `rgba(26, 17, 38, ${alpha})`;
      ctx.strokeStyle = 'rgba(255, 247, 220, 0.55)';
      ctx.lineWidth = 1.6;
      const lv = g.level % SHAPE_SETS.length;
      const hole = new Path2D();
      if (lv === 0) {
        // 'A' counter at right (Zone 2)
        hole.moveTo(272, 42);
        hole.lineTo(280, 66);
        hole.lineTo(264, 66);
        hole.closePath();
      } else if (lv === 1) {
        // 'A' counter at center (Zone 1)
        hole.moveTo(177, 42);
        hole.lineTo(185, 66);
        hole.lineTo(169, 66);
        hole.closePath();
      } else {
        // 'A' counter at left (Zone 0) + 'R' counter at center (Zone 1)
        hole.moveTo(65, 42);
        hole.lineTo(73, 66);
        hole.lineTo(57, 66);
        hole.closePath();
        hole.moveTo(162, 38);
        hole.lineTo(188, 38);
        hole.lineTo(188, 56);
        hole.lineTo(162, 56);
        hole.closePath();
      }
      ctx.fill(hole);
      ctx.stroke(hole);
      ctx.restore();
    };
    drawLetterCounters(0.85);

    // 3. Persistent paint layer + active marks clipped strictly inside letter stencils so letters stay crisp & paint never disappears
    ctx.save();
    const allLettersClip = new Path2D();
    shapes.forEach((s) => allLettersClip.addPath(s));
    ctx.clip(allLettersClip);

    if (g.paintLayer) {
      ctx.drawImage(g.paintLayer, 0, 0);
    }

    for (const m of g.marks) {
      ctx.save();
      ctx.fillStyle = m.c;
      ctx.globalAlpha = m.a;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
      ctx.fill();
      if (m.shine) {
        ctx.fillStyle = '#ffffff';
        ctx.globalAlpha = m.a * 0.45;
        ctx.beginPath();
        ctx.arc(m.x - m.r * 0.28, m.y - m.r * 0.28, Math.max(0.8, m.r * 0.3), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 4. Gravity paint drips
    for (const d of g.drips) {
      ctx.save();
      ctx.strokeStyle = d.c;
      ctx.lineWidth = d.w;
      ctx.lineCap = 'round';
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.moveTo(d.x, d.y0);
      ctx.lineTo(d.x, d.y);
      ctx.stroke();
      ctx.fillStyle = d.c;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.w * 0.68, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();

    // 5. Re-draw crisp stencil dashed guide on top so letter boundaries remain crystal clear
    drawLetterCounters(0.92);
    zonesFor(g.level).forEach((pts, i) => {
      const isSelected = i === activeColor;
      ctx.save();
      ctx.strokeStyle = isSelected ? '#fff9d6' : colors[i] + 'aa';
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = isSelected ? 2.4 : 1.5;
      ctx.stroke(shapes[i]);
      ctx.restore();
    });

    // 6. Active spray nozzle mist particles
    for (const p of g.mist) {
      ctx.save();
      ctx.fillStyle = p.c;
      ctx.globalAlpha = p.a;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 7. Police searchlight cone sweep on wall during warning
    if (g.warning && !g.ended) {
      ctx.save();
      const grad = ctx.createRadialGradient(g.beamCenter, 58, 6, g.beamCenter, 58, 68);
      grad.addColorStop(0, 'rgba(255, 248, 175, 0.48)');
      grad.addColorStop(0.65, 'rgba(255, 95, 110, 0.22)');
      grad.addColorStop(1, 'rgba(255, 95, 110, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(g.beamCenter, 58, 68, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 8. Pre-interaction silent demo reticule on Zone 1
    if (!g.started && !g.ended) {
      const t = g.previewPhase;
      const px = 65 + Math.cos(t * 2.2) * 18;
      const py = 62 + Math.sin(t * 3.1) * 14;
      ctx.save();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px, py, 12 + Math.sin(t * 5) * 2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = colors[0] + '99';
      ctx.beginPath();
      ctx.arc(px, py, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 9. Active nozzle ring when spraying
    if (g.painting && g.point && !g.hiddenUntil && !g.paused) {
      ctx.save();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(g.point.x, g.point.y, 18, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = colors[activeColor];
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(g.point.x, g.point.y, 15, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  useEffect(() => {


  if (!cfg) return;
    initGrid();
    draw();
    let active = true, lastFrame = performance.now();
    const animate = (frameTime) => {
      if (!active) return;
      const g = game.current;
      const frameScale = Math.min(2, Math.max(0, frameTime - lastFrame) / (1000 / 60));
      lastFrame = frameTime;
      if (document.hidden || g.ended || (g.paused && g.started)) {
        rafRef.current = requestAnimationFrame(animate); return;
      }
      if (g.painting && g.point && !g.hiddenUntil && !g.paused && frameTime - g.lastSpray >= 32) {
        paint(g.point.x, g.point.y); g.lastSpray = frameTime;
      }
      let dirty = false;

      if (!g.started && !g.ended && !reducedMotion.current) {
        g.previewPhase += 0.024 * frameScale;
        dirty = true;
      }

      if (g.drips.length) {
        for (let i = g.drips.length - 1; i >= 0; i--) {
          const d = g.drips[i];
          if (d.y < d.maxY) {
            d.y = Math.min(d.maxY, d.y + d.speed * frameScale);
            dirty = true;
          }
        }
      }

      if (g.mist.length) {
        for (let i = g.mist.length - 1; i >= 0; i--) {
          const p = g.mist[i];
          p.x += p.vx * frameScale;
          p.y += p.vy * frameScale;
          p.a -= 0.06 * frameScale;
          if (p.a <= 0) g.mist.splice(i, 1);
        }
        dirty = true;
      }

      if (g.warning && !g.ended) {
        g.beamCenter = 162 + Math.sin(Date.now() / 340) * 115;
        dirty = true;
      }

      if (dirty) draw();
      rafRef.current = requestAnimationFrame(animate);
    };
    rafRef.current = requestAnimationFrame(animate);
    return () => {
      active = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [cfg]);

  function sync(extra = {}) {
    const g = game.current;
    const current = completion();
    const n = Date.now();
    setUi(u => ({ ...u, started: g.started, ended: g.ended,
      cash: g.cash, warning: g.warning, approaching: g.approaching,
      hidden: n < g.hiddenUntil, hideSeconds: Math.max(0, Math.ceil((g.hiddenUntil - n) / 1000)),
      det: Math.round(g.det), caughtIn: Math.ceil(Math.max(0, (100 - g.det) / 50) * 10) / 10,
      level: g.level, accuracy: current.pct, progress: current.pct,
      zonePcts: current.zones, painting: g.painting, readyToFinish: current.ready,
      ...extra,
    }));
  }

  function notice(text) {
    clearTimeout(noticeTimer.current);
    sync({ notice: text });
    noticeTimer.current = setTimeout(() => sync({ notice: '' }), 1600);
  }

  function start() {
    const g = game.current;
    if (g.paused || g.ended) return;
    if (!g.started) {
      g.started = true;
      g.start = Date.now();
      g.clockAt = g.start;
      sync();
    }
  }

  function end(won = false, reason = 'time') {
    const g = game.current;
    if (g.ended) return;
    g.ended = true;
    g.won = won;
    stopPainting();
    g.hiddenUntil = 0;
    g.warning = false;
    g.approaching = false;
    clearInterval(timer.current);
    const bonus = g.spotted === 0 && g.level > 0 ? 100 : 0;
    g.cash += bonus;
    sync({ bonus, time: 0, notice: '', won, endReason: won ? 'win' : reason });
    sound(won ? 'result' : 'spotted');
  }

  function runTick() {
    const g = game.current;
    if (!g.started || g.ended || g.paused) return;
    const now = Date.now();
    const delta = Math.min(.5, Math.max(0, now - g.clockAt) / 1000);
    g.clockAt = now;
    const elapsed = (now - g.start) / 1000;
    const remain = Math.max(0, Math.ceil(cfgRef.current.ROUND_SECONDS - elapsed - g.penalty));
    if (!remain) {
      end();
      return;
    }

    const interval = Math.max(7, cfgRef.current.PATROL_INTERVAL);
    const phase = elapsed % interval;
    const approaching = phase > interval - 6.2 && phase <= interval - 5;
    const warn = phase > interval - 5;

    const warningStarted = warn && !g.warning;
    if (warningStarted) {
      sound('warning');
      g.warnSince = now;
      g.det = 0;
      g.caughtThisWarn = false;
    }
    if (!warn) {
      g.warnSince = 0;
      g.caughtThisWarn = false;
    }
    g.approaching = approaching;
    g.warning = warn;

    if (g.hiddenUntil && now >= g.hiddenUntil) {
      g.hiddenUntil = 0;
      if (warn && !g.caughtThisWarn) notice('Stay low — patrol passing');
    }

    if (warn && !g.hiddenUntil && !g.caughtThisWarn) {
      g.det = Math.min(100, g.det + (warningStarted ? 0 : delta * 50));
      if (g.det >= 100) {
        g.caughtThisWarn = true;
        g.spotted++;
        end(false, 'caught');
        return;
      }
    } else if (!warn || g.hiddenUntil) {
      g.det = Math.max(0, g.det - delta * 100);
    }

    sync({ time: Math.max(0, Math.ceil(cfgRef.current.ROUND_SECONDS - elapsed - g.penalty)) });
  }

  useEffect(() => {
    if (!cfg) return;
    timer.current = setInterval(runTick, 200);
    return () => {
      clearInterval(timer.current);
      clearTimeout(noticeTimer.current);
      clearTimeout(finishTimer.current);
      clearTimeout(floatTimer.current);
      stopSpray();
    };
  }, [cfg]);

  function paint(x, y) {
    const g = game.current;
    if (g.ended || g.paused || g.hiddenUntil) return;
    initGrid();
    const c = color.current;
    const colors = getColors(g.cash);
    const tier = getStyleTier(g.cash);
    const shapes = shapesFor(g.level);
    const ctx = hitContext.current;
    let region = -1;
    for (let i = shapes.length - 1; i >= 0; i--) {
      if (ctx.isPointInPath(shapes[i], x, y) && !isCounter(g.level, i, x, y)) {
        region = i;
        break;
      }
    }

    g.total++;
    const isHit = region === c;
    if (isHit) {
      g.hits++;
    } else if (region >= 0 && region !== c && g.total % 6 === 0) {
      showFloat(`USE CAN #${region + 1}!`, x, y, colors[region]);
    }

    const sprayRadius = tier === 2 ? 22 : tier === 1 ? 20.5 : 19;
    for (const q of grid.current) {
      if (q.z === c && (q.x - x) ** 2 + (q.y - y) ** 2 < sprayRadius ** 2) {
        g.covered.add(q.id);
      }
    }

    const splatCount = tier === 2 ? 15 : 12;
    if (!g.paintLayer) {
      const lc = document.createElement('canvas');
      lc.width = 360;
      lc.height = 150;
      g.paintLayer = lc;
    }
    const lctx = g.paintLayer.getContext('2d');
    // Each can paints its matching letter, so a wrong color cannot cover the target.
    lctx.save(); lctx.clip(shapes[c]);
    for (let i = 0; i < splatCount; i++) {
      const angle = Math.random() * 6.28;
      const rad = Math.random() * sprayRadius;
      const mx = x + Math.cos(angle) * rad;
      const my = y + Math.sin(angle) * rad;
      const mr = 1.2 + Math.random() * (tier === 2 ? 5.2 : 3.8);
      const ma = 0.5 + Math.random() * 0.48;
      const mshine = i < 2 && isHit;
      // Persist permanently onto offscreen paint layer so old paint NEVER disappears
      lctx.save();
      lctx.fillStyle = colors[c];
      lctx.globalAlpha = ma;
      lctx.beginPath();
      lctx.arc(mx, my, mr, 0, Math.PI * 2);
      lctx.fill();
      if (mshine) {
        lctx.fillStyle = '#ffffff';
        lctx.globalAlpha = ma * 0.45;
        lctx.beginPath();
        lctx.arc(mx - mr * 0.28, my - mr * 0.28, Math.max(0.8, mr * 0.3), 0, Math.PI * 2);
        lctx.fill();
      }
      lctx.restore();
    }

    lctx.restore();

    // Spawn airborne spray mist
    for (let i = 0; i < 4; i++) {
      const a = Math.random() * 6.28;
      g.mist.push({
        x: x + Math.cos(a) * 6,
        y: y + Math.sin(a) * 6,
        vx: Math.cos(a) * (1.2 + Math.random() * 1.6),
        vy: Math.sin(a) * (1.2 + Math.random() * 1.6) - 0.5,
        r: 2 + Math.random() * 2.5,
        c: isHit ? colors[c] : '#ff6b7b',
        a: 0.78,
      });
      if (g.mist.length > 160) g.mist.shift();
    }

    // Occasional gravity paint drip on rich hits
    if (isHit && Math.random() < 0.24 && g.drips.length < 28) {
      g.drips.push({
        x: x + (Math.random() - 0.5) * 14,
        y0: y,
        y: y + 2,
        maxY: Math.min(112, y + 12 + Math.random() * 18),
        w: 1.8 + Math.random() * 1.6,
        speed: 0.35 + Math.random() * 0.35,
        c: colors[c],
      });
    }

    // Check individual stencil zone completion milestone
    const zonePcts = computeZonePcts();
    if (zonePcts[c] >= 100 && !g.zoneDone[c]) {
      g.zoneDone[c] = true;
      showFloat('LAYER MATCHED!', ZONE_CENTERS[c].x, ZONE_CENTERS[c].y - 16, '#a6f16b');
    }

    draw();

    const state = completion();
    if (state.ready && !g.readyToFinish) {
      g.readyToFinish = true;
      sound('select'); notice('Mural ready! Tap Done');
    }
    sync();
  }

  function finishMural() {
    const g = game.current;
    if (g.ended || g.paused || !g.started || g.hiddenUntil || !completion().ready) return;
    if (Date.now() - g.start >= (cfgRef.current.ROUND_SECONDS - g.penalty) * 1000) { end(); return; }
    g.cash += cfgRef.current.REWARD;
    g.simHistory.push(100);
    g.level++;
    if (g.level >= 3) { stopPainting(); sound('cash'); end(true); return; }
    g.covered.clear(); g.hits = 0; g.total = 0; g.zoneDone = [false, false, false];
    g.readyToFinish = false; g.marks = []; g.drips = []; g.mist = []; g.paintLayer = null;
    stopPainting(); color.current = 0; setSelected(0);
    grid.current = null; initGrid(); draw(); sound('cash');
    notice(`+$${cfgRef.current.REWARD} · ${cfgRef.current.NEXT}`);
    sync();
  }

  function stopPainting() {
    const g = game.current;
    g.painting = false; g.point = null; g.pointerId = null;
    stopSpray();
  }

  function pointerPoint(e) {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * 360 - 18,
      y: ((e.clientY - r.top) / r.height) * 150 - 17 };
  }

  function down(e) {
    const g = game.current;
    if (e.isPrimary === false || e.button > 0 || g.ended || g.paused || g.hiddenUntil || g.pointerId !== null) return;
    e.preventDefault(); unlockAudio(); start();
    g.painting = true; g.point = pointerPoint(e); g.pointerId = e.pointerId;
    g.lastSpray = performance.now();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    paint(g.point.x, g.point.y); spraySound();
  }

  function move(e) {
    const g = game.current;
    if (!g.painting || g.pointerId !== e.pointerId || g.hiddenUntil || g.paused || g.ended) return;
    const next = pointerPoint(e), previous = g.point;
    const distance = Math.hypot(next.x - previous.x, next.y - previous.y);
    const steps = Math.max(1, Math.min(48, Math.ceil(distance / 5)));
    for (let i = 1; i <= steps; i++) {
      paint(previous.x + (next.x - previous.x) * i / steps, previous.y + (next.y - previous.y) * i / steps);
    }
    g.point = next; g.lastSpray = performance.now();
  }

  function up(e) {
    if (e && e.pointerId !== game.current.pointerId) return;
    stopPainting(); sync(); draw();
  }

  function hide() {
    const g = game.current;
    if (!g.started || g.ended || g.hiddenUntil || g.paused) return;
    unlockAudio(); stopPainting();
    g.hiddenUntil = Date.now() + cfgRef.current.HIDE_SECONDS * 1000;
    g.det = 0; g.hideCount++; sound('hide'); sync(); draw();
  }

  function pick(i) {
    if (color.current === i) return;
    if (game.current.ended || game.current.paused) return;
    unlockAudio();
    color.current = i;
    setSelected(i);
    draw();
    sound('select');
  }

  function restart() {
    clearInterval(timer.current);
    clearTimeout(noticeTimer.current);
    clearTimeout(finishTimer.current);
    clearTimeout(floatTimer.current);
    stopPainting();
    unlockAudio();
    game.current = makeGame();
    game.current.paused = !hostPlaying.current || document.hidden;
    game.current.pausedAt = game.current.paused ? Date.now() : 0;
    color.current = 0;
    grid.current = null;
    initGrid();
    setSelected(0);
    setFloatingTag(null);
    setUi({
      started: false,
      ended: false,
      won: false,
      time: cfgRef.current.ROUND_SECONDS,
      cash: 0,
      warning: false,
      approaching: false,
      hidden: false,
      det: 0,
      level: 0,
      accuracy: 0,
      notice: '',
      progress: 0,
      zonePcts: [0, 0, 0],
      bonus: 0,
      painting: false,
      readyToFinish: false,
    });
    draw();
    sound('select');
    timer.current = setInterval(runTick, 200);
  }

  useEffect(() => {
    function setPaused() {
      const g = game.current;
      const paused = document.hidden || !hostPlaying.current;
      if (paused === g.paused) return;
      const now = Date.now();
      if (paused) { g.pausedAt = now; stopPainting(); }
      else {
        const duration = now - g.pausedAt;
        if (g.started) g.start += duration;
        if (g.hiddenUntil) g.hiddenUntil += duration;
        g.clockAt = now; g.pausedAt = 0;
      }
      g.paused = paused;
      for (const clip of clipPool.values()) clip.pause();
      if (paused) synth?.suspend().catch(() => {});
      else if (soundEnabled) synth?.resume().catch(() => {});
      sync();
    }
    function message(e) {
      if (!previewHost.current || e.source !== parent || e.origin !== location.origin || e.data?.type !== 'playable-active') return;
      hostPlaying.current = e.data.active === true; setPaused();
    }
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const motion = () => { reducedMotion.current = media.matches; draw(); };
    media.addEventListener?.('change', motion);
    document.addEventListener('visibilitychange', setPaused);
    window.addEventListener('message', message);
    const blur = () => { stopPainting(); sync(); };
    window.addEventListener('blur', blur);
    setPaused();
    return () => {
      document.removeEventListener('visibilitychange', setPaused);
      window.removeEventListener('message', message); window.removeEventListener('blur', blur);
      media.removeEventListener?.('change', motion); stopSpray();
    };
  }, []);

  if (!cfg) return <div className="root" />;

  const theme = LOCATION_THEMES[Math.min(ui.level, LOCATION_THEMES.length - 1)];
  const palette = getColors(ui.cash);
  const styleTier = getStyleTier(ui.cash);

  return (
    <div className={"root " + (!ui.started ? "is-preview " : "") + (ui.ended ? "is-ended" : "")}>
      <style>{`@font-face{font-family:Bangers;src:url('./assets/fonts/bangers/Bangers-Regular.woff2') format('woff2');font-weight:400;font-display:swap}
:root{--font-display:Bangers,'Arial Narrow',sans-serif;--font-body:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;--ink:#231630;--paper:#fff4db}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body,#root{width:100%;height:100%;margin:0;overflow:hidden}
body{background:#1a1024}
button{font:inherit;touch-action:manipulation;cursor:pointer}
button:focus-visible{outline:3px solid white;outline-offset:4px}
.root{position:relative;width:min(100%,520px);height:100%;margin-inline:auto;overflow:hidden;isolation:isolate;color:var(--paper);background:var(--ink);font-family:var(--font-body);user-select:none;-webkit-user-select:none}
.bg,.shade{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.bg{object-fit:cover;transition:filter .6s}
.shade{background:linear-gradient(180deg,#1b0e2970,transparent 34%,#1c10283d 62%,#120a1ce8)}
.hud{position:absolute;top:22px;left:20px;right:20px;display:flex;align-items:center;justify-content:space-between;gap:10px;z-index:10;font-family:var(--font-display);font-size:26px;letter-spacing:.5px;font-variant-numeric:tabular-nums}
.huditem{background:#221834ec;border:2px solid #fff2cc;border-radius:12px;padding:5px 10px;line-height:1.05;white-space:nowrap;box-shadow:0 3px #140c1f}
.cash{color:#a6f16b}.cash span{font-size:18px}
.meter-wrap{display:flex;align-items:flex-end;gap:4px;flex-direction:column}
.meter-tag{font-family:var(--font-body);font-size:10px;line-height:1.2;font-weight:750;letter-spacing:.2px;color:var(--paper)}
.meter{width:66px;height:10px;border:1.5px solid var(--paper);border-radius:10px;overflow:hidden;background:#2b1d38}
.meter i{display:block;height:100%;background:#ff657b;transition:width .18s linear}
.status-strip{position:absolute;top:73px;left:22px;right:22px;display:flex;justify-content:space-between;z-index:9;font:16px var(--font-display);text-shadow:0 2px 3px var(--ink)}
.cash-total{color:#a6f16b;font-variant-numeric:tabular-nums}
.intro{position:absolute;top:22%;left:25px;right:25px;text-align:center;font:20px/1.3 var(--font-display);letter-spacing:.4px;color:#fff9e6;text-shadow:0 2px 5px #140c20;z-index:12;pointer-events:none;animation:guideBreathe 2.6s ease-in-out infinite;transition:opacity .25s}
.intro.hidden-guide{opacity:0;animation:none}
@keyframes guideBreathe{0%,100%{opacity:1}50%{opacity:.7}}
.wall{position:absolute;left:3%;width:94%;top:31%;aspect-ratio:360/150;touch-action:none;filter:drop-shadow(0 5px 5px #120a1c80);cursor:crosshair;z-index:5}
.wall canvas{display:block;width:100%;height:100%}
.float-tag{position:absolute;transform:translate(-50%,-100%);font:14px/1.2 var(--font-display);padding:4px 8px;border-radius:7px;background:#191026ef;border:1.5px solid #fff3cf;pointer-events:none;white-space:nowrap;z-index:14;animation:floatUp .8s ease-out forwards}
@keyframes floatUp{0%{opacity:0;transform:translate(-50%,-60%)}20%{opacity:1}100%{opacity:0;transform:translate(-50%,-160%)}}
.artist{position:absolute;left:3%;bottom:122px;width:35%;height:23%;max-height:180px;object-fit:contain;object-position:bottom;z-index:7;pointer-events:none;animation:artistIdle 2.2s ease-in-out infinite alternate;transition:opacity .25s,transform .25s}
@keyframes artistIdle{from{transform:translateY(0)}to{transform:translateY(-3px)}}
.artist.spraying{animation:artistSpray .2s ease-in-out infinite alternate}
@keyframes artistSpray{from{transform:translate(-1px,-1px) rotate(-1deg)}to{transform:translate(1px,1px) rotate(1deg)}}
.artist.hidden{opacity:0;transform:translateY(18px);animation:none}
.hide-box{position:absolute;left:3%;bottom:118px;width:35%;height:24%;max-height:174px;object-fit:contain;object-position:bottom;pointer-events:none;z-index:8;opacity:0;transform:translateY(8px);transition:opacity .2s,transform .2s}
.hide-box.active-cover{opacity:1;transform:translateY(0)}
.actions{position:absolute;right:22px;bottom:127px;display:flex;align-items:center;gap:14px;z-index:11}
.done-btn,.hide{width:68px;height:68px;border-radius:50%;border:2.5px solid var(--paper);box-shadow:0 4px #141626;color:var(--paper);font:16px/1.1 var(--font-display);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;transition:transform .14s,background .2s}
.done-btn{background:#346452;color:#e4f4e8}
.done-btn:disabled{background:#353240;color:#bcb6c5;border-color:#c2b9ca;cursor:default}
.done-btn.ready-glow{background:#ffcb3f;color:#231630;box-shadow:0 4px #835822,0 0 18px #ffcb3f55;animation:readyPulse 1.1s ease-in-out infinite alternate}
.done-btn svg,.hide svg{width:23px;height:23px}
.hide{background:#343954}
.hide:disabled:not(.active){opacity:.6;cursor:default}
.hide.warn-pulse{background:#c53954;animation:readyPulse .7s ease-in-out infinite alternate}
.hide.active{background:#237e72;border-color:#d5fff3;font-size:13px}
.done-btn:not(:disabled):active,.hide:not(:disabled):active{transform:translateY(2px);box-shadow:0 2px #141626}
@keyframes readyPulse{from{filter:brightness(1)}to{filter:brightness(1.2)}}
.controls{position:absolute;bottom:27px;left:20px;right:20px;display:flex;justify-content:center;align-items:center;gap:22px;z-index:11}
.swatch{position:relative;width:61px;height:69px;border:2.5px solid var(--paper);border-radius:15px;box-shadow:0 4px #1e1429;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;transition:transform .15s}
.swatch.active{transform:translateY(-5px);outline:2px solid white;outline-offset:3px}
.swatch svg{width:23px;height:29px;filter:drop-shadow(0 1px #0003)}
.swatch-pct{font:13px/1.1 var(--font-display);color:#201527;background:#fff4dbef;padding:2px 6px;border-radius:6px;min-width:31px;text-align:center}
.warning,.approaching-banner,.notice{position:absolute;left:50%;transform:translateX(-50%);max-width:calc(100% - 34px);text-align:center;z-index:14;pointer-events:none;font-family:var(--font-display)}
.warning{top:18%;padding:7px 15px;background:#c53954;color:#fff4db;border:2px solid #ffdf93;border-radius:10px;font-size:23px;box-shadow:0 3px #591c2f}
.capture-countdown{display:block;font:700 15px/1.45 var(--font-body);letter-spacing:0;font-variant-numeric:tabular-nums;margin-top:3px}
.approaching-banner{top:18%;padding:6px 12px;background:#ffd37c;color:#231630;border-radius:8px;font-size:19px}
.notice{top:23.5%;padding:5px 12px;border-radius:9px;background:#20142df2;border:1.5px solid #ffe999;color:#ffed94;font-size:17px;white-space:normal;width:max-content}
.siren-overlay{position:absolute;inset:0;pointer-events:none;z-index:8;background:linear-gradient(90deg,#ef426a32,transparent 30%,transparent 70%,#398cff32);animation:sirenPulse 1.2s ease-in-out infinite alternate}
@keyframes sirenPulse{from{opacity:.3}to{opacity:1}}
.beam{position:absolute;top:26%;left:8%;width:80%;height:35%;background:linear-gradient(160deg,#fff6af35,transparent);clip-path:polygon(100% 0,78% 0,0 100%,72% 100%);pointer-events:none;z-index:4;animation:sweep 3.2s ease-in-out infinite alternate}
@keyframes sweep{from{transform:translateX(-15%)}to{transform:translateX(15%)}}
.result{position:absolute;inset:0;background:#140e24d9;display:flex;align-items:center;justify-content:center;padding:24px;z-index:25}
.resultbox{width:min(100%,340px);text-align:center;padding:28px 22px;background:#30243e;border:3px solid #f7dfb8;border-radius:23px;box-shadow:0 8px #151022}
.result h1{font:38px/1 var(--font-display);color:#ffdf65;letter-spacing:1px;margin:0 0 22px;text-shadow:0 3px #1c132b}
.row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid #ffffff22;font-size:14px;text-align:left}
.row b{font:28px var(--font-display);color:#fff4db;font-variant-numeric:tabular-nums}
.bonus-note{font-size:12px;line-height:1.4;color:#b5e8ba;margin:12px 0 0}
.again{margin-top:22px;width:100%;border:2px solid #fff6d6;border-radius:12px;background:#ffcb3f;color:#261d36;padding:12px 18px;font:23px var(--font-display);box-shadow:0 4px #9e631c}
.is-ended .artist{animation:none}
@media(max-height:560px){.hud{top:14px;font-size:23px}.status-strip{top:59px}.intro{top:20%;font-size:18px}.wall{top:29%}.artist{bottom:98px;height:20%}.hide-box{bottom:98px}.actions{bottom:105px}.done-btn,.hide{width:60px;height:60px}.controls{bottom:18px}.swatch{width:55px;height:59px}.warning,.approaching-banner{top:17%}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
`}</style>

      <img className="bg" style={{ filter: theme.tint }} src={cfg.ALLEY} alt="" />
      <div className="shade" />
      {ui.warning && !ui.ended && <div className="siren-overlay" />}

      {!ui.ended && (
        <div className="hud">
          <div className="huditem" data-testid="timer">
            {ui.time}s
          </div>
          <div className="huditem cash" data-testid="accuracy-hud">
            {ui.progress}% <span>complete</span>
          </div>
          <div className="meter-wrap">
            <span className="meter-tag">{ui.hidden ? 'Hidden' : ui.warning ? 'Hide now!' : 'Police'}</span>
            <div className="meter" role="progressbar" aria-label="Police detection" aria-valuemin="0" aria-valuemax="100" aria-valuenow={ui.det}>
              <i style={{ width: ui.det + '%' }} />
            </div>
          </div>
        </div>
      )}

      {!ui.ended && <div className="status-strip"><span className="loc-badge">Wall {Math.min(ui.level + 1, 3)} / 3</span><span className="cash-total">${ui.cash}</span></div>}
      {ui.approaching && !ui.warning && !ui.ended && <div className="approaching-banner">Patrol approaching</div>}
      <div className={'intro ' + (ui.started ? 'hidden-guide' : '')}>{cfg.GUIDE}</div>

      {ui.warning && !ui.ended && (
        <>
          <div className="beam" />
          <div className="warning">
            {cfg.WARNING}
            <span className="capture-countdown" data-testid="capture-countdown">
              {ui.hidden ? 'Hidden — stay low' : `Caught in ${(ui.caughtIn ?? 2).toFixed(1)}s`}
            </span>
          </div>
        </>
      )}

      {ui.notice && !ui.warning && !ui.ended && <div className="notice">{ui.notice}</div>}

      <div
        className="wall"
        data-testid="wall"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onLostPointerCapture={up}
      >
        <canvas ref={canvas} width="720" height="300" aria-label="Paint the three stencil letters with their matching spray cans" />
        {floatingTag && <span className="float-tag" key={floatingTag.id} style={{left: ((floatingTag.x + 18) / 360 * 100) + '%',top: ((floatingTag.y + 17) / 150 * 100) + '%',color:floatingTag.tone}}>{floatingTag.text}</span>}
      </div>

      <img className={'hide-box ' + (ui.hidden ? 'active-cover' : '')} src={cfg.HIDE_BOX} alt="" />
      <img
        className={'artist ' + (ui.hidden ? 'hidden ' : '') + (ui.painting && !ui.hidden ? 'spraying' : '')}
        style={{
          filter:
            styleTier === 2
              ? 'drop-shadow(0 0 8px #ffd84d) drop-shadow(0 6px 4px #24142caa)'
              : styleTier === 1
              ? 'drop-shadow(0 0 7px #47f0d2) drop-shadow(0 6px 4px #24142caa)'
              : 'drop-shadow(0 6px 4px #24142caa)',
        }}
        src={cfg.ARTIST}
        alt=""
      />

      {!ui.ended && (
        <>
          <div className="actions">
          <button
            className={'done-btn ' + (ui.readyToFinish ? 'ready-glow' : '')}
            onClick={finishMural}
            aria-label="Finish mural"
            disabled={!ui.readyToFinish || ui.hidden}
            data-testid="done"
          >
            <svg
              viewBox="0 0 32 32"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M6 17l7 7 13-15" />
            </svg>
            DONE
          </button>

          <button
            className={'hide ' + (ui.hidden ? 'active ' : '') + (ui.warning && !ui.hidden ? 'warn-pulse' : '')}
            onClick={hide}
            aria-label={cfg.HIDE}
            data-testid="hide"
            disabled={!ui.started || ui.hidden}
          >
            <svg
              viewBox="0 0 32 32"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M4 10l12-6 12 6-12 6-12-6zm0 0v13l12 6 12-6V10M16 16v13M10 7l12 6" />
            </svg>
            {ui.hidden ? `${cfg.HIDING} ${ui.hideSeconds || 1}s` : cfg.HIDE}
          </button>

          </div>
          <div className="controls" aria-label="Spray colors">
            {palette.map((c, i) => (
              <button
                key={c}
                className={'swatch ' + (selected === i ? 'active' : '')}
                style={{ background: c }}
                onClick={() => pick(i)}
                aria-label={'Color ' + (i + 1)}
                aria-pressed={selected === i}
                data-testid={'color-' + i}
              >
                <svg viewBox="0 0 24 32" fill="none">
                  <rect x="5" y="8" width="14" height="21" rx="3" fill="#fff8e8" stroke="#33293c" strokeWidth="2" />
                  <path d="M8 8V5h8v3M10 5V2h4v3" stroke="#33293c" strokeWidth="2" />
                  <path d="M7 16h10v7H7z" fill={c} />
                </svg>
                <span className="swatch-pct">{ui.zonePcts[i] >= 100 ? '✓' : `${ui.zonePcts[i]}%`}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {ui.ended && (
        <div className="result">
          <div className="resultbox" role="dialog" aria-modal="true" aria-labelledby="result-title">
            <h1 id="result-title">{ui.won ? "All tagged!" : ui.endReason === 'caught' ? cfg.SPOTTED : "Time’s up!"}</h1>
            {!ui.won && (!ui.level || ui.progress > 0) && <div className="row">
              <span>Final mural</span>
              <b data-testid="accuracy">{ui.accuracy}%</b>
            </div>}
            <div className="row">
              <span>Walls tagged</span>
              <b>{ui.level} / 3</b>
            </div>
            <div className="row"><span>Cash earned</span><b>${ui.cash}</b></div>
            {ui.bonus > 0 && <p className="bonus-note">Includes +${ui.bonus} clean escape bonus</p>}
            <button className="again" onClick={restart}>
              {cfg.AGAIN}
            </button>
          </div>
        </div>
      )}

      <span data-testid="cash" style={{ display: 'none' }}>
        ${ui.cash}
      </span>
      <span data-testid="progress" style={{ display: 'none' }}>
        {ui.progress}
      </span>
    </div>
  );
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(<App />);
}
