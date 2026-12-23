document.documentElement.lang = 'ja';
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

// All authoring logic, material rendering, input, styles and default copy live here.
// The only runtime data request is the platform's editable configuration.
const DEFAULTS = {
  TITLE: "ジンジャーブレッド",
  HINT: "端を長押ししてドラッグしよう。",
  UNDO: "元に戻す",
  RESET: "消す",
  DONE: "完成",
  RESULT: "世界にひとつの作品！",
  CONTINUE: "続きを作る",
  NEW: "最初から",
  DOWNLOAD: "作品を保存",
  SAVE_ERROR: "保存できませんでした。もう一度お試しください。",
  SAVED: "写真に保存しました",
  DOWNLOADING: "ダウンロードを開始しました",
  CANVAS_LABEL: "柔らかな生地を長押しして、ドラッグで形を作ろう。",
  LOADING: "準備中…",
  ERROR: "生地を読み込めませんでした。ゲームを開き直してください。",
  BRUSH_RADIUS: 43,
  SOFTNESS: 0.94,
  REBOUND: 0.035,
  COCOA: false,
  SOUND: true
};
const SOUND_BANK = {
  squish: ['squish', 'squish_2', 'squish_3', 'squish_4'],
  stretch: ['stretch', 'stretch_2', 'stretch_3', 'stretch_4'],
  release: ['release', 'release_2', 'release_3', 'release_4'],
  win: ['win']
};
const COUNT = 112;
const LIMIT_X = 135,
  LIMIT_Y = 150;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mix = (a, b, t) => a + (b - a) * t;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const clone = v => JSON.parse(JSON.stringify(v));
function makeDough() {
  const initialScale = 1.5;
  const boundary = Array.from({
    length: COUNT
  }, (_, i) => {
    const a = i / COUNT * Math.PI * 2;
    const wobble = 1 + 0.025 * Math.sin(a * 3 + 1) + 0.015 * Math.cos(a * 5);
    return {
      x: Math.cos(a) * 66 * initialScale * wobble * (1 + Math.sin(a) * 0.08),
      y: Math.sin(a) * 86 * initialScale * wobble
    };
  });
  return {
    boundary,
    face: {
      x: -2 * initialScale,
      y: -32 * initialScale
    },
    buttons: [{
      x: 2 * initialScale,
      y: 13 * initialScale
    }, {
      x: initialScale,
      y: 42 * initialScale
    }],
    impressions: []
  };
}
function polygonInfo(p, points) {
  let inside = false,
    distance = Infinity;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[j],
      b = points[i];
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    distance = Math.min(distance, Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t));
    if (a.y > p.y !== b.y > p.y && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return {
    inside,
    distance
  };
}
function signedArea(points) {
  return points.reduce((a, p, i) => {
    const q = points[(i + 1) % points.length];
    return a + p.x * q.y - q.x * p.y;
  }, 0) / 2;
}
function cross(a, b, c) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}
function validDough(dough) {
  const points = dough.boundary;
  if (signedArea(points) < 4500) return false;
  for (let i = 0; i < COUNT; i++) {
    const a = points[i],
      b = points[(i + 1) % COUNT];
    if (!Number.isFinite(a.x + a.y) || Math.abs(a.x) > LIMIT_X || Math.abs(a.y) > LIMIT_Y) return false;
    for (let j = i + 2; j < COUNT; j++) {
      if (i === 0 && j === COUNT - 1) continue;
      const c = points[j],
        e = points[(j + 1) % COUNT];
      if (cross(a, b, c) * cross(a, b, e) < 0 && cross(c, e, a) * cross(c, e, b) < 0) return false;
      // Distant pieces cannot crush a bridge to zero thickness or pass through.
      const separation = Math.min(j - i, COUNT - (j - i));
      if (separation > 9 && dist(a, c) < 20) return false;
    }
  }
  const face = polygonInfo(dough.face, points);
  if (!face.inside || face.distance < 22) return false;
  if (dist(dough.buttons[0], dough.buttons[1]) < 17 || dough.buttons.some(p => dist(p, dough.face) < 34)) return false;
  return dough.buttons.every(p => {
    const q = polygonInfo(p, points);
    return q.inside && q.distance > 9;
  });
}
function resample(points) {
  const lengths = [0];
  for (let i = 0; i < points.length; i++) lengths.push(lengths[i] + dist(points[i], points[(i + 1) % points.length]));
  let edge = 0;
  return Array.from({
    length: COUNT
  }, (_, i) => {
    const d = lengths[COUNT] * i / COUNT;
    while (edge < COUNT - 1 && lengths[edge + 1] < d) edge++;
    const t = (d - lengths[edge]) / (lengths[edge + 1] - lengths[edge] || 1);
    const a = points[edge],
      b = points[(edge + 1) % COUNT];
    return {
      x: mix(a.x, b.x, t),
      y: mix(a.y, b.y, t)
    };
  });
}
function resampleLocal(points, active) {
  const anchor = active.findIndex(value => !value);
  if (anchor < 0) return resample(points);
  const output = points.map(p => ({
    ...p
  }));
  let offset = 1;
  while (offset < COUNT) {
    if (!active[(anchor + offset) % COUNT]) {
      offset++;
      continue;
    }
    const first = offset - 1;
    while (offset < COUNT && active[(anchor + offset) % COUNT]) offset++;
    const indices = Array.from({
      length: offset - first + 1
    }, (_, i) => (anchor + first + i) % COUNT);
    const lengths = [0];
    for (let i = 1; i < indices.length; i++) lengths.push(lengths[i - 1] + dist(points[indices[i - 1]], points[indices[i]]));
    let edge = 0;
    for (let i = 1; i < indices.length - 1; i++) {
      const target = lengths[lengths.length - 1] * i / (indices.length - 1);
      while (edge < indices.length - 2 && lengths[edge + 1] < target) edge++;
      const t = (target - lengths[edge]) / (lengths[edge + 1] - lengths[edge] || 1),
        a = points[indices[edge]],
        b = points[indices[edge + 1]];
      output[indices[i]] = {
        x: mix(a.x, b.x, t),
        y: mix(a.y, b.y, t)
      };
    }
  }
  return output;
}
function roundContour(points, active = null) {
  let current = points;
  // Repair only tight corners. Curvature is a local shaping force, never a global
  // veto: a tight cap on one arm must not lock the rest of the sculpture.
  for (let pass = 0; pass < 8; pass++) {
    const pressure = current.map((p, i) => {
      const a = current[(i + COUNT - 1) % COUNT],
        b = current[(i + 1) % COUNT];
      const v = {
          x: p.x - a.x,
          y: p.y - a.y
        },
        w = {
          x: b.x - p.x,
          y: b.y - p.y
        };
      const bend = v.x * w.y - v.y * w.x,
        turn = Math.abs(Math.atan2(bend, v.x * w.x + v.y * w.y));
      const radius = dist(a, p) * dist(p, b) * dist(a, b) / Math.max(2 * Math.abs(bend), .0001);
      const target = bend > 0 ? 13 : 9;
      return clamp(Math.max((target - radius) / target, (turn - .48) / .65), 0, .65);
    });
    if (!pressure.some(v => v > .01)) break;
    current = current.map((p, i) => {
      if (active && !active[i]) return p;
      const j = (i + COUNT - 1) % COUNT,
        k = (i + 1) % COUNT,
        a = current[j],
        b = current[k];
      const la = dist(a, p),
        lb = dist(p, b),
        sum = la + lb || 1;
      const weight = clamp(pressure[i] * .55 + (pressure[j] + pressure[k]) * .09, 0, .45);
      return {
        x: mix(p.x, (a.x * lb + b.x * la) / sum, weight),
        y: mix(p.y, (a.y * lb + b.y * la) / sum, weight)
      };
    });
  }
  return current;
}
function roundedEnough(points) {
  return points.every((p, i) => {
    const a = points[(i + COUNT - 1) % COUNT],
      b = points[(i + 1) % COUNT];
    const v = {
        x: p.x - a.x,
        y: p.y - a.y
      },
      w = {
        x: b.x - p.x,
        y: b.y - p.y
      };
    const bend = v.x * w.y - v.y * w.x,
      turn = Math.atan2(bend, v.x * w.x + v.y * w.y);
    const radius = dist(a, p) * dist(p, b) * dist(a, b) / Math.max(2 * Math.abs(bend), .0001);
    return turn < .64 && turn > -.8 && radius > (bend > 0 ? 10.5 : 7.5);
  });
}
function applyMaterialStep(dough, from, delta, radius, softness) {
  // Back off the local displacement gradually at a genuine topology/contact limit.
  // A rejected outward pull does not carry any force into the next inward gesture.
  const active = dough.boundary.map(p => dist(p, from) < radius * 1.6 + 10);
  for (let attempt = 0; attempt < 5; attempt++) {
    const strength = softness * Math.pow(.5, attempt);
    const candidate = moveMaterial(dough, from, delta, radius, strength);
    // Redistribute only the touched arc. Global resampling used to slowly erode
    // untouched edges and changed their vertex correspondence during rebound.
    const rounded = {
      ...candidate,
      boundary: roundContour(resampleLocal(candidate.boundary, active), active)
    };
    if (validDough(rounded) && roundedEnough(rounded.boundary)) return rounded;
    if (validDough(candidate) && roundedEnough(candidate.boundary)) return candidate;
  }
  return dough;
}
// A small smooth displacement field is applied to EVERY material landmark.
// Substeps keep its Jacobian positive. Geometry checks reject thin/overlapping folds.
function moveMaterial(dough, from, delta, radius, softness) {
  const warp = p => {
    const r = dist(p, from) / radius;
    const t = clamp((r - .48) / 1.12, 0, 1);
    const w = 1 - t * t * (3 - 2 * t);
    return {
      x: p.x + delta.x * w * softness,
      y: p.y + delta.y * w * softness
    };
  };
  return {
    boundary: dough.boundary.map(warp),
    face: warp(dough.face),
    buttons: dough.buttons.map(warp),
    impressions: dough.impressions.map(p => ({
      ...warp(p),
      strength: p.strength
    }))
  };
}
// Original brush lettering: real configurable text with hand-drawn Latin glyphs.
// Unsupported scripts use the packaged font; no title/button text is baked into an image.
const INK = {
  A: 'M3 29Q6 12 12 5Q16 3 18 12L23 29M7 21Q14 19 20 20',
  B: 'M5 29L4 6Q23 1 21 12Q19 17 6 17M8 17Q24 14 23 23Q21 31 5 29',
  C: 'M22 7Q11 0 5 12Q0 24 12 29Q19 31 23 25',
  D: 'M5 29L4 6Q18 2 23 13Q29 31 5 29',
  E: 'M23 5Q14 4 5 6L4 29Q14 28 23 28M6 17L19 16',
  F: 'M5 30L4 6Q14 4 23 5M6 18L19 16',
  G: 'M22 7Q11 0 5 11Q-1 23 10 29Q22 34 23 19L15 19',
  H: 'M5 5L4 29M22 5L21 30M5 18Q12 16 21 16',
  I: 'M6 5Q5 18 5 29',
  J: 'M20 5L19 23Q18 32 10 29Q5 28 4 23',
  K: 'M5 5L4 30M22 5L6 18Q15 21 23 30',
  L: 'M5 5L4 29Q13 30 23 28',
  M: 'M4 30L5 6Q6 3 8 8L15 19L23 5L26 29',
  N: 'M4 30L5 5Q14 16 22 29L22 5',
  O: 'M12 5Q0 6 4 23Q7 33 18 28Q28 24 23 10Q21 3 12 5',
  P: 'M5 30L4 6Q21 0 23 10Q25 21 6 18',
  Q: 'M12 5Q0 6 4 23Q7 33 18 28Q28 24 23 10Q21 3 12 5M16 24L25 32',
  R: 'M5 30L4 6Q21 1 22 10Q25 20 6 18M12 18L23 29',
  S: 'M22 6Q12 1 6 9Q0 15 14 18Q29 21 20 28Q11 33 4 27',
  T: 'M3 6Q15 3 26 5M15 6L13 30',
  U: 'M5 5L4 21Q4 33 16 29Q23 27 23 17L22 5',
  V: 'M4 5Q7 20 13 30Q19 20 23 5',
  W: 'M3 5L8 30L16 17L23 30L29 5',
  X: 'M4 5Q12 17 24 29M23 5L4 30',
  Y: 'M3 5L13 18L24 5M13 18L12 30',
  Z: 'M4 6Q14 4 23 5L4 29Q14 28 24 28',
  '0': 'M12 5Q0 6 4 23Q7 33 18 28Q28 24 23 10Q21 3 12 5',
  '1': 'M5 10L13 5L12 29M5 29L20 29',
  '2': 'M4 10Q10 0 20 6Q26 12 15 19L4 29L23 28',
  '3': 'M4 7Q20 0 22 10Q23 17 10 18Q25 15 23 24Q21 33 4 28',
  '4': 'M18 30L20 5L4 22L25 21',
  '5': 'M23 5L6 6L5 17Q22 12 23 23Q22 32 5 28',
  '6': 'M22 5Q6 0 4 19Q2 31 16 29Q27 25 20 18Q14 13 5 20',
  '7': 'M4 6L24 5Q17 17 11 30',
  '8': 'M13 5Q0 5 7 15Q22 22 23 25Q20 34 6 28Q0 23 14 16Q29 7 17 5Z',
  '9': 'M22 17Q4 24 4 11Q7 1 18 6Q29 10 18 29',
  '.': 'M5 29L5.4 29.2',
  ',': 'M7 28L5 33',
  ':': 'M5 12L5.3 12.1M5 27L5.3 27.1',
  '!': 'M6 5L5 21M5 29L5.4 29.2',
  '?': 'M4 10Q8 0 18 6Q24 11 15 17L11 21M11 29L11.3 29.1',
  "'": 'M5 5L4 12',
  '’': 'M5 5L4 12',
  '-': 'M3 18L16 17',
  '…': 'M4 29L4.2 29M13 29L13.2 29M22 29L22.2 29'
};
// Paint a filled ribbon around each pen movement. Width responds to pressure,
// with soft blunt ends and small dry-brush edge changes, rather than a uniform stroke.
function brushShape(source, seed) {
  const tokens = source.match(/[MQLZ]|-?\d*\.?\d+/g),
    strokes = [];
  let at = 0,
    current = {
      x: 0,
      y: 0
    },
    stroke = [];
  const point = () => ({
    x: Number(tokens[at++]),
    y: Number(tokens[at++])
  });
  const add = p => {
    stroke.push({
      x: p.x,
      y: (p.y - 3) * 1.18 + 4
    });
    current = p;
  };
  while (at < tokens.length) {
    const command = tokens[at++];
    if (command === 'M') {
      if (stroke.length) strokes.push(stroke);
      stroke = [];
      add(point());
    } else if (command === 'L' || command === 'Z') {
      const end = command === 'Z' ? {
          x: stroke[0].x,
          y: (stroke[0].y - 4) / 1.18 + 3
        } : point(),
        from = {
          ...current
        };
      const steps = Math.max(2, Math.ceil(dist(from, end) * 1.4));
      for (let k = 1; k <= steps; k++) add({
        x: mix(from.x, end.x, k / steps),
        y: mix(from.y, end.y, k / steps)
      });
    } else if (command === 'Q') {
      const control = point(),
        end = point(),
        from = {
          ...current
        };
      const steps = Math.max(5, Math.ceil((dist(from, control) + dist(control, end)) * 1.4));
      for (let k = 1; k <= steps; k++) {
        const t = k / steps,
          u = 1 - t;
        add({
          x: u * u * from.x + 2 * u * t * control.x + t * t * end.x,
          y: u * u * from.y + 2 * u * t * control.y + t * t * end.y
        });
      }
    }
  }
  if (stroke.length) strokes.push(stroke);
  return strokes.map((points, si) => {
    if (points.length < 2) return '';
    const left = [],
      right = [],
      radii = [],
      angles = [];
    for (let k = 0; k < points.length; k++) {
      const p = points[k],
        before = points[Math.max(0, k - 2)],
        after = points[Math.min(points.length - 1, k + 2)];
      const angle = Math.atan2(after.y - before.y, after.x - before.x),
        t = k / (points.length - 1);
      const radius = (2.95 + Math.sin(seed * 2.13 + si) * .2) * (1 + .12 * Math.sin(t * 5.5 + seed) + .055 * Math.sin(t * 17 + si));
      const tooth = .10 * Math.sin(k * 2.31 + seed) + .045 * Math.sin(k * 5.1);
      left.push({
        x: p.x - Math.sin(angle) * (radius + tooth),
        y: p.y + Math.cos(angle) * (radius + tooth)
      });
      right.push({
        x: p.x + Math.sin(angle) * (radius - tooth),
        y: p.y - Math.cos(angle) * (radius - tooth)
      });
      radii.push(radius);
      angles.push(angle);
    }
    const outline = [...left],
      last = points.length - 1;
    for (let i = 1; i <= 10; i++) {
      const a = angles[last] + Math.PI / 2 - i * Math.PI / 10;
      outline.push({
        x: points[last].x + Math.cos(a) * radii[last],
        y: points[last].y + Math.sin(a) * radii[last]
      });
    }
    outline.push(...right.reverse());
    for (let i = 1; i <= 10; i++) {
      const a = angles[0] - Math.PI / 2 - i * Math.PI / 10;
      outline.push({
        x: points[0].x + Math.cos(a) * radii[0],
        y: points[0].y + Math.sin(a) * radii[0]
      });
    }
    return outline.map((p, i) => (i ? 'L' : 'M') + p.x.toFixed(2) + ' ' + p.y.toFixed(2)).join('') + 'Z';
  }).join('');
}
const PAINTED_INK = Object.fromEntries(Object.entries(INK).map(([c, path]) => [c, Array.from({
  length: 3
}, (_, i) => brushShape(path, c.charCodeAt(0) + i * 13))]));
function InkText({
  children,
  className = '',
  expressive = false
}) {
  const value = String(children || '');
  return <span className={'ink-text ' + className} aria-label={value}><span className="sr-only">{value}</span><span aria-hidden="true" className="ink-visible">
    {value.split(/\s+/).map((word, wi) => <React.Fragment key={wi}>{wi > 0 ? ' ' : null}<span className="ink-word">
      {Array.from(word.toUpperCase()).map((c, i) => {
            if (!INK[c]) return <span key={i}>{c}</span>;
            const w = 'I.!:,\'’'.includes(c) ? 12 : c === 'M' ? 30 : c === 'W' ? 33 : 28;
            const n = (i + wi * 3) % 11,
              strength = expressive ? 1 : .55;
            const tilt = [-10, 7, -6, 11, -8, 4, -9, 8, -4, 7, -6][n] * strength;
            const lift = [-.025, .06, -.055, .025, -.035, .065, .01, -.045, .055, -.02, .035][n] * strength;
            const scale = 1 + [-.04, .07, -.09, .025, .1, -.06, .045, -.08, .075, -.035, .055][n] * strength;
            const skew = [-3, 2, 4, -2, 1][n % 5] * strength;
            return <svg key={i} className="ink-letter" viewBox={`0 0 ${w} 40`} style={{
              width: w / 40 + 'em',
              transform: `translateY(${lift}em) rotate(${tilt}deg) skewX(${skew}deg) scale(${scale})`
            }}><path d={PAINTED_INK[c][(i + wi) % 3]} fill="currentColor" filter="url(#ink-edge)" /></svg>;
          })}</span></React.Fragment>)}
  </span></span>;
}
function svgIcon(name) {
  const paths = {
    undo: 'M15 7L6 15L15 22M7 15Q28 8 32 22Q34 30 22 33',
    reset: 'M7 13Q10 4 21 5Q33 6 33 20Q32 33 19 33Q10 33 6 26M7 5L6 14L15 13',
    trash: 'M7 11Q20 10 33 11M15 10L16 5L25 5L26 10M10 15L12 33Q20 36 29 33L31 15M17 18L18 29M24 18L24 29',
    edit: 'M7 31L10 22L28 5Q30 3 33 6Q35 8 32 11L15 29L7 31M10 22L17 28M25 8L31 14',
    download: 'M20 5Q19 15 20 24M11 17L20 25L29 17M6 28L6 34Q20 36 34 33L34 28',
    done: 'M7 21L16 29Q24 17 34 8',
    saving: 'M32 12Q26 3 16 6Q5 9 6 22Q7 32 19 34Q29 34 33 25'
  };
  return <svg className={'doodle-icon' + (name === 'saving' ? ' spinning' : '')} viewBox="0 0 40 40" width="38" height="38" aria-hidden="true" focusable="false"><path d={paths[name] || paths.done} fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" filter="url(#ink-edge)" /></svg>;
}
function paperGridPaths(w, h) {
  const paths = [];
  // One shared outward bulge: opposite sides bow away from the center.
  // Slight endpoint / stroke variation keeps the grid hand-drawn, not mechanically wavy.
  const columns = Math.max(5, Math.round(w / 54) | 1),
    rows = Math.max(5, Math.round(h / 57));
  for (let i = 0; i < columns; i++) {
    const n = (i / (columns - 1) - .5) * 1.5,
      x = w / 2 + n * w / 2,
      bow = n * Math.min(w * .085, 44),
      j = Math.sin(i * 2.1) * 1.2;
    paths.push({
      d: `M${x + j} 18 C${x + bow * 1.34} ${h * .28},${x + bow * 1.32 + j} ${h * .72},${x - j} ${h - 18}`,
      weight: 1.35 + i % 3 * .22
    });
  }
  for (let i = 1; i < rows - 1; i++) {
    const n = (i + .5) / rows * 2 - 1,
      y = (i + .5) * h / rows,
      bow = n * Math.min(h * .034, 22),
      j = Math.cos(i * 2.3) * 1.2;
    paths.push({
      d: `M8 ${y + j} C${w * .3} ${y + bow * 1.34},${w * .7} ${y + bow * 1.34 + j},${w - 8} ${y - j}`,
      weight: 1.3 + i % 3 * .23
    });
  }
  return paths;
}
function PaperGrid() {
  const ref = useRef(null),
    [size, setSize] = useState({
      w: 350,
      h: 580
    });
  useEffect(() => {
    const observer = new ResizeObserver(entries => {
      const r = entries[0].contentRect;
      setSize({
        w: r.width,
        h: r.height
      });
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return <svg ref={ref} className="paper-grid" aria-hidden="true">{paperGridPaths(size.w, size.h).map((p, i) => <path key={i} d={p.d} fill="none" stroke="currentColor" strokeWidth={p.weight} strokeLinecap="round" opacity={.78 + i % 3 * .08} />)}</svg>;
}
function contourPath(ctx, points) {
  ctx.beginPath();
  const n = points.length,
    last = points[n - 1];
  ctx.moveTo((last.x + points[0].x) / 2, (last.y + points[0].y) / 2);
  for (let i = 0; i < n; i++) {
    const a = points[i],
      b = points[(i + 1) % n];
    ctx.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
  }
  ctx.closePath();
}
function createMaterialRenderer(canvas) {
  let gl = null;
  try {
    gl = canvas.getContext('webgl', {
      alpha: true,
      antialias: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true
    });
  } catch (e) {
    gl = null;
  }
  if (!gl || gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS) < 240) return null;
  const vertex = `attribute vec2 a; void main(){gl_Position=vec4(a,0.,1.);}`;
  const fragment = `precision highp float;
uniform vec2 uResolution; uniform float uScale; uniform vec2 uCenter;
uniform vec2 uPoints[112]; uniform vec2 uNormals[112]; uniform vec2 uPress; uniform float uPressure;
uniform vec3 uMarks[8]; uniform float uCocoa;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);}
void main(){
 vec2 p=(vec2(gl_FragCoord.x,uResolution.y-gl_FragCoord.y)-uCenter)/uScale;
 float dd=1e9; float signv=1.;vec2 nearest=vec2(0.);vec2 surfaceNormal=vec2(0.);vec2 a=uPoints[111];vec2 na=uNormals[111];
 for(int i=0;i<112;i++){vec2 b=uPoints[i],e=b-a,w=p-a;float t=clamp(dot(w,e)/max(dot(e,e),.001),0.,1.);vec2 v=w-e*t;float d=dot(v,v);if(d<dd){dd=d;nearest=v;surfaceNormal=normalize(mix(na,uNormals[i],t));}if((a.y>p.y)!=(b.y>p.y)){if(p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x)signv=-signv;}a=b;na=uNormals[i];}
 float d=sqrt(dd);float sd=d*signv;
 if(sd>18.){gl_FragColor=vec4(0.);return;}
 if(sd>0.){float sh=0.23*exp(-sd*.23);gl_FragColor=vec4(.07,.055,.04,sh);return;}
 float edge=pow(max(0.,1.-d/32.),4.);vec2 outward=surfaceNormal;
 float grain=noise(p*1.45);float large=noise(p*.055);
 vec2 rough=vec2(noise(p*.32+vec2(.3,0.))-noise(p*.32-vec2(.3,0.)),noise(p*.32+vec2(0.,.3))-noise(p*.32-vec2(0.,.3)))*.08;
 vec2 slope=outward*edge*2.05+rough+vec2(p.x/850.,p.y/1100.);
 float dent=0.;
 for(int m=0;m<8;m++){vec2 q=p-uMarks[m].xy;float g=exp(-dot(q,q)/100.);slope-=q*g*.012*uMarks[m].z;dent+=g*.018*uMarks[m].z;}
 vec2 q=p-uPress;float press=exp(-dot(q,q)/280.)*uPressure;slope-=q*press*.035;
 vec3 normal=normalize(vec3(slope,1.));vec3 light=normalize(vec3(-.55,-.7,1.15));
 float lambert=max(0.,dot(normal,light));
 vec3 base=mix(vec3(.73,.39,.205),vec3(.53,.285,.18),uCocoa);
 float mottled=(large-.5)*.075+(grain-.5)*.025;
 vec3 color=base*(.64+.52*lambert+mottled-dent-press*.08);
 color+=vec3(.12,.075,.04)*pow(lambert,5.);
 color*=1.-.22*exp(-d/2.);
 gl_FragColor=vec4(color,smoothstep(-.6,.6,d));
}`;
  function compile(type, source) {
    const s = gl.createShader(type);
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      gl.deleteShader(s);
      return null;
    }
    return s;
  }
  const vs = compile(gl.VERTEX_SHADER, vertex),
    fs = compile(gl.FRAGMENT_SHADER, fragment);
  if (!vs || !fs) return null;
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(program, 'a');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const uniforms = {};
  ['uResolution', 'uScale', 'uCenter', 'uPoints', 'uNormals', 'uPress', 'uPressure', 'uMarks', 'uCocoa'].forEach(k => {
    uniforms[k] = gl.getUniformLocation(program, k);
  });
  return {
    draw(dough, layout, press, cfg) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(program);
      gl.uniform2f(uniforms.uResolution, canvas.width, canvas.height);
      gl.uniform1f(uniforms.uScale, layout.scale * layout.dpr);
      gl.uniform2f(uniforms.uCenter, layout.cx * layout.dpr, layout.cy * layout.dpr);
      const smooth = dough.boundary.map((p, i) => {
        const a = dough.boundary[(i + COUNT - 1) % COUNT],
          b = dough.boundary[(i + 1) % COUNT];
        return {
          x: p.x * .7 + (a.x + b.x) * .15,
          y: p.y * .7 + (a.y + b.y) * .15
        };
      });
      gl.uniform2fv(uniforms.uPoints, new Float32Array(smooth.flatMap(p => [p.x, p.y])));
      gl.uniform2fv(uniforms.uNormals, new Float32Array(smooth.flatMap((p, i) => {
        const a = smooth[(i + COUNT - 1) % COUNT],
          b = smooth[(i + 1) % COUNT],
          len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        return [(b.y - a.y) / len, -(b.x - a.x) / len];
      })));
      gl.uniform2f(uniforms.uPress, press.x, press.y);
      gl.uniform1f(uniforms.uPressure, press.power);
      const marks = Array.from({
        length: 8
      }, (_, i) => {
        const p = dough.impressions[i];
        return p ? [p.x, p.y, p.strength] : [1000, 1000, 0];
      }).flat();
      gl.uniform3fv(uniforms.uMarks, new Float32Array(marks));
      gl.uniform1f(uniforms.uCocoa, cfg.COCOA ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    },
    dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    }
  };
}
function drawFallback(ctx, dough, cfg) {
  contourPath(ctx, dough.boundary);
  ctx.shadowColor = '#0006';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 4;
  const fill = ctx.createLinearGradient(-70, -100, 85, 120);
  fill.addColorStop(0, cfg.COCOA ? '#bb7952' : '#d89663');
  fill.addColorStop(.45, cfg.COCOA ? '#a05d3f' : '#ba7340');
  fill.addColorStop(1, cfg.COCOA ? '#77442d' : '#854b2d');
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.save();
  ctx.clip();
  ctx.strokeStyle = '#57270933';
  ctx.lineWidth = 12;
  ctx.stroke();
  for (let i = 0; i < 1700; i++) {
    const x = i * 73.281 % 270 - 135,
      y = i * 31.737 % 300 - 150;
    ctx.fillStyle = i % 2 ? '#ffe6ad12' : '#4823060e';
    ctx.fillRect(x, y, .75, .75);
  }
  ctx.restore();
}
function bead(ctx, x, y, r, colors, stretch = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, stretch);
  ctx.beginPath();
  ctx.ellipse(0, 0, r, r * .92, 0, 0, Math.PI * 2);
  ctx.shadowColor = '#4a230b77';
  ctx.shadowOffsetY = 1.8;
  ctx.shadowBlur = 2;
  const g = ctx.createRadialGradient(-r * .3, -r * .35, .1, 0, 0, r);
  g.addColorStop(0, colors[0]);
  g.addColorStop(.65, colors[1]);
  g.addColorStop(1, colors[2]);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
}
function drawDetails(ctx, dough, time, pressed, strain, finished, cfg) {
  const face = dough.face,
    blink = Math.sin(time * .0011) > 0.996 || pressed && strain < 9;
  const surprise = pressed && strain > 26;
  ctx.save();
  ctx.translate(face.x, face.y);
  ctx.rotate(clamp(face.x * .0018, -.16, .16));
  bead(ctx, -13, -4, 3.5, ['#49352a', '#2c241e', '#1a1714'], blink ? .22 : surprise ? 1.25 : 1);
  bead(ctx, 13, -4, 3.4, ['#49352a', '#2c241e', '#1a1714'], blink ? .22 : surprise ? 1.25 : 1);
  bead(ctx, 0, 4, 4.6, ['#ed6947', '#e53713', '#a63222']);
  ctx.strokeStyle = '#59351f';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  if (surprise) {
    ctx.ellipse(0, 15, 4, 5, 0, 0, Math.PI * 2);
  } else {
    ctx.moveTo(-6, 13);
    ctx.quadraticCurveTo(0, finished ? 23 : 21, 7, 12);
  }
  ctx.stroke();
  ctx.restore();
  dough.buttons.forEach(p => bead(ctx, p.x, p.y, 6.5, ['#fff16a', '#f6d721', '#bea20c']));
  if (!pressed && !finished && Math.sin(time * .0006) > .97) {
    ctx.globalAlpha = .15;
    ctx.fillStyle = '#f6d5a6';
    ctx.beginPath();
    ctx.ellipse(face.x - 22, face.y + 7, 4, 2, 0, 0, 6.28);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
}
function createArtworkExporter() {
  const surface = document.createElement('canvas');
  surface.width = 900;
  surface.height = 1100;
  const material = createMaterialRenderer(surface);
  return {
    render(dough, cfg) {
      const output = document.createElement('canvas');
      output.width = 900;
      output.height = 1100;
      const ctx = output.getContext('2d');
      ctx.fillStyle = '#f1e3b3';
      ctx.fillRect(0, 0, 900, 1100);
      ctx.fillStyle = '#896b5509';
      for (let i = 0; i < 7000; i++) ctx.fillRect(i * 73.281 % 900, i * 31.737 % 1100, 1.2, 1.2);
      ctx.save();
      ctx.scale(2, 2);
      ctx.strokeStyle = '#fffbed';
      ctx.lineCap = 'round';
      paperGridPaths(450, 550).forEach((p, i) => {
        ctx.globalAlpha = .78 + i % 3 * .08;
        ctx.lineWidth = p.weight;
        ctx.stroke(new Path2D(p.d));
      });
      ctx.restore();
      const xs = dough.boundary.map(p => p.x),
        ys = dough.boundary.map(p => p.y);
      const left = Math.min(...xs),
        right = Math.max(...xs),
        top = Math.min(...ys),
        bottom = Math.max(...ys);
      const scale = Math.min(720 / (right - left + 40), 880 / (bottom - top + 40));
      const layout = {
        scale,
        cx: 450 - (left + right) * scale / 2,
        cy: 550 - (top + bottom) * scale / 2,
        dpr: 1
      };
      if (material) {
        material.draw(dough, layout, {
          x: 1000,
          y: 1000,
          power: 0
        }, cfg);
        ctx.drawImage(surface, 0, 0);
      }
      ctx.save();
      ctx.translate(layout.cx, layout.cy);
      ctx.scale(scale, scale);
      if (!material) drawFallback(ctx, dough, cfg);
      drawDetails(ctx, dough, 0, false, 0, true, cfg);
      ctx.restore();
      return output.toDataURL('image/png');
    },
    dispose() {
      if (material) material.dispose();
      surface.width = 0;
      surface.height = 0;
    }
  };
}
function App() {
  const [cfg, setCfg] = useState(null),
    [error, setError] = useState(false),
    [phase, setPhase] = useState('idle');
  const [touched, setTouched] = useState(false),
    [historySize, setHistorySize] = useState(0);
  const [saveState, setSaveState] = useState('idle');
  const saveRef = useRef({
    id: 0,
    busy: false,
    timer: 0
  });
  const stageRef = useRef(null),
    surfaceRef = useRef(null),
    detailRef = useRef(null),
    engineRef = useRef(null);
  const modeRef = useRef({
    phase: 'idle',
    touched: false
  });
  modeRef.current = {
    phase,
    touched
  };
  useEffect(() => {
    let alive = true;
    fetch('./game.config.json', {
      cache: 'no-store'
    }).then(r => {
      if (!r.ok) throw new Error('config');
      return r.json();
    }).then(data => {
      if (data.config_version !== '2.0' || !Array.isArray(data.texts) || !Array.isArray(data.tweaks)) throw new Error('schema');
      const next = {
        ...DEFAULTS
      };
      for (const row of [...data.tweaks, ...data.texts]) if (Object.hasOwnProperty.call(DEFAULTS, row.id) && typeof row.value === typeof DEFAULTS[row.id]) next[row.id] = row.value;
      next.BRUSH_RADIUS = clamp(next.BRUSH_RADIUS, 30, 58);
      next.SOFTNESS = clamp(next.SOFTNESS, .45, 1);
      next.REBOUND = clamp(next.REBOUND, 0, .12);
      if (alive) setCfg(next);
    }).catch(() => {
      if (alive) setError(true);
    });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!cfg) return undefined;
    const stage = stageRef.current,
      canvas = surfaceRef.current,
      details = detailRef.current,
      ctx = details.getContext('2d');
    let renderer = createMaterialRenderer(canvas),
      exporter = null,
      frame = 0,
      disposed = false,
      lastDraw = 0;
    const e = {
      dough: makeDough(),
      history: [],
      drag: null,
      pending: null,
      rebound: null,
      celebrate: 0,
      dirty: true,
      pressure: {
        x: 1000,
        y: 1000,
        power: 0
      },
      layout: {
        scale: 1,
        cx: 0,
        cy: 0,
        dpr: 1
      },
      renderer: renderer ? 'webgl' : 'canvas2d'
    };
    engineRef.current = e;
    if (window.SFX) {
      window.SFX.register({
        squish: {
          url: './assets/sfx_squish.mp3',
          gain: .32
        },
        squish_2: {
          url: './assets/sfx_squish_2.mp3',
          gain: .30
        },
        squish_3: {
          url: './assets/sfx_squish_3.mp3',
          gain: .33
        },
        squish_4: {
          url: './assets/sfx_squish_4.mp3',
          gain: .31
        },
        stretch: {
          url: './assets/sfx_stretch.mp3',
          gain: .26
        },
        stretch_2: {
          url: './assets/sfx_stretch_2.mp3',
          gain: .25
        },
        stretch_3: {
          url: './assets/sfx_stretch_3.mp3',
          gain: .26
        },
        stretch_4: {
          url: './assets/sfx_stretch_4.mp3',
          gain: .24
        },
        release: {
          url: './assets/sfx_release.mp3',
          gain: .26
        },
        release_2: {
          url: './assets/sfx_release_2.mp3',
          gain: .24
        },
        release_3: {
          url: './assets/sfx_release_3.mp3',
          gain: .25
        },
        release_4: {
          url: './assets/sfx_release_4.mp3',
          gain: .24
        },
        win: {
          url: './assets/sfx_win.mp3',
          gain: .38
        }
      });
      window.SFX.setMuted(!cfg.SOUND);
    }
    // Optional existing website audio gate; native packages have no such attribute.
    function syncHostAudio() {
      const state = document.documentElement.dataset.previewAudio;
      if (state !== 'on' && state !== 'off') return;
      const hostMuted = state !== 'on';
      if (window.SFX) {
        window.SFX.setMuted(!cfg.SOUND || hostMuted);
        if (!hostMuted && cfg.SOUND && !document.hidden) window.SFX.unlock();
      }
    }
    const audioObserver = new MutationObserver(syncHostAudio);
    audioObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-preview-audio']
    });
    syncHostAudio();
    const soundBags = {},
      recentSounds = {};
    function nextSound(kind, sfx) {
      const available = SOUND_BANK[kind].filter(key => sfx.buffers[key]);
      if (!available.length) return null;
      let bag = (soundBags[kind] || []).filter(key => available.includes(key));
      if (!bag.length) {
        bag = available.slice();
        for (let i = bag.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [bag[i], bag[j]] = [bag[j], bag[i]];
        }
      }
      // Draw every available variant before refilling. At the boundary, avoid
      // the last two when possible, and always avoid an immediate repeat.
      const recent = recentSounds[kind] || [];
      let index = bag.findIndex(key => !recent.includes(key));
      if (index < 0) index = bag.findIndex(key => key !== recent[recent.length - 1]);
      const key = bag.splice(Math.max(0, index), 1)[0];
      soundBags[kind] = bag;
      recentSounds[kind] = [...recent.slice(-1), key];
      return key;
    }
    let lastSoundAt = -1000;
    function sound(kind, once = false) {
      const sfx = window.SFX,
        now = performance.now();
      // Only play decoded clips: failed audio stays silent, never a buzzer.
      if (!sfx || sfx.muted) return false;
      // Let these short natural tails finish. A global gap prevents fast strokes
      // from stacking attacks; the platform fades same-key retriggers itself.
      if (!once && now - lastSoundAt < 180) return false;
      const key = nextSound(kind, sfx);
      if (!key) return false;
      lastSoundAt = now;
      if (once) sfx.playOnce(key);else sfx.play(key, {
        minGapMs: 180,
        rate: .97 + Math.random() * .06
      });
      return true;
    }
    function snapshot() {
      return clone(e.dough);
    }
    function metrics() {
      // Read-only DOM evidence uses the same contour that is actually drawn.
      stage.dataset.contour = JSON.stringify(e.dough.boundary.map(p => [+p.x.toFixed(2), +p.y.toFixed(2)]));
      stage.dataset.landmarks = JSON.stringify({
        face: e.dough.face,
        buttons: e.dough.buttons
      });
      stage.dataset.dragging = String(!!e.drag);
      stage.dataset.history = String(e.history.length);
      stage.dataset.renderer = e.renderer;
      stage.dataset.layout = JSON.stringify(e.layout);
    }
    function finish(cancelled = false) {
      if (e.pending) {
        const id = e.pending.id;
        e.pending = null;
        if (stage.hasPointerCapture(id)) stage.releasePointerCapture(id);
      }
      if (!e.drag) return;
      const drag = e.drag;
      e.drag = null;
      if (stage.hasPointerCapture(drag.id)) stage.releasePointerCapture(drag.id);
      if (cancelled) {
        e.dough = drag.before;
      } else {
        if (drag.distance > 1.5) {
          e.history.push(drag.before);
          if (e.history.length > 35) e.history.shift();
          const target = clone(e.dough);
          target.boundary = target.boundary.map((p, i) => ({
            x: mix(p.x, drag.base.boundary[i].x, cfg.REBOUND),
            y: mix(p.y, drag.base.boundary[i].y, cfg.REBOUND)
          }));
          target.face = {
            x: mix(target.face.x, drag.base.face.x, cfg.REBOUND),
            y: mix(target.face.y, drag.base.face.y, cfg.REBOUND)
          };
          target.buttons = target.buttons.map((p, i) => ({
            x: mix(p.x, drag.base.buttons[i].x, cfg.REBOUND),
            y: mix(p.y, drag.base.buttons[i].y, cfg.REBOUND)
          }));
          const active = target.boundary.map((p, i) => dist(p, drag.base.boundary[i]) > .0001);
          target.boundary = roundContour(resampleLocal(target.boundary, active), active);
          if (validDough(target) && roundedEnough(target.boundary)) e.rebound = {
            from: snapshot(),
            to: target,
            at: performance.now()
          };
        }
        if (polygonInfo(drag.last, e.dough.boundary).inside && drag.distance > 1.5) {
          e.dough.impressions.unshift({
            ...drag.last,
            strength: .7
          });
          e.dough.impressions = e.dough.impressions.slice(0, 8);
          if (e.rebound) e.rebound.to.impressions = clone(e.dough.impressions);
        }
      }
      if (!cancelled) sound('release');
      e.pressure.power = 0;
      e.dirty = true;
      setHistorySize(e.history.length);
      metrics();
    }
    function settle() {
      if (e.rebound) {
        e.dough = e.rebound.to;
        e.rebound = null;
      }
    }
    function local(event) {
      const r = stage.getBoundingClientRect();
      return {
        x: (event.clientX - r.left - e.layout.cx) / e.layout.scale,
        y: (event.clientY - r.top - e.layout.cy) / e.layout.scale
      };
    }
    function begin(id, p) {
      e.pending = null;
      settle();
      const before = snapshot();
      stage.setPointerCapture(id);
      e.drag = {
        id,
        before,
        base: snapshot(),
        last: p,
        start: p,
        distance: 0,
        stretchSound: false
      };
      e.pressure = {
        ...p,
        power: 1
      };
      e.dirty = true;
      setTouched(true);
      setPhase('sculpt');
      sound('squish');
      metrics();
    }
    function down(event) {
      if (event.button !== 0 || e.drag || e.pending || modeRef.current.phase === 'done') return;
      const p = local(event),
        hit = polygonInfo(p, e.dough.boundary);
      event.preventDefault();
      if (!hit.inside && hit.distance > 16) {
        // A finger may approach from the paper: engage when it actually contacts clay.
        e.pending = {
          id: event.pointerId,
          last: p
        };
        stage.setPointerCapture(event.pointerId);
        return;
      }
      begin(event.pointerId, p);
    }
    function move(event) {
      const raw = local(event);
      if (e.pending && event.pointerId === e.pending.id) {
        const before = e.pending.last,
          length = dist(before, raw),
          steps = Math.min(200, Math.max(1, Math.ceil(length / 3)));
        for (let i = 1; i <= steps; i++) {
          const contact = {
              x: mix(before.x, raw.x, i / steps),
              y: mix(before.y, raw.y, i / steps)
            },
            hit = polygonInfo(contact, e.dough.boundary);
          if (hit.inside || hit.distance < 6) {
            begin(event.pointerId, contact);
            break;
          }
        }
        if (e.pending) {
          e.pending.last = raw;
          return;
        }
      }
      if (!e.drag || event.pointerId !== e.drag.id) return;
      event.preventDefault();
      const p = {
        x: clamp(raw.x, -LIMIT_X - 8, LIMIT_X + 8),
        y: clamp(raw.y, -LIMIT_Y - 8, LIMIT_Y + 8)
      };
      const drag = e.drag,
        dx = p.x - drag.last.x,
        dy = p.y - drag.last.y,
        len = Math.hypot(dx, dy),
        steps = Math.min(90, Math.max(1, Math.ceil(len / 2.5)));
      const delta = {
        x: dx / steps,
        y: dy / steps
      };
      let from = {
        ...drag.last
      };
      for (let i = 0; i < steps; i++) {
        e.dough = applyMaterialStep(e.dough, from, delta, cfg.BRUSH_RADIUS, cfg.SOFTNESS);
        from = {
          x: from.x + delta.x,
          y: from.y + delta.y
        };
      }
      drag.distance += len;
      drag.last = p;
      e.pressure = {
        ...p,
        power: 1
      };
      e.dirty = true;
      if (!drag.stretchSound && dist(drag.start, p) > 30) drag.stretchSound = sound('stretch');
      metrics();
    }
    function up(event) {
      if (e.drag && event.pointerId === e.drag.id || e.pending && event.pointerId === e.pending.id) finish(false);
    }
    function cancel() {
      finish(true);
      if (window.SFX) window.SFX.stopAll();
    }
    function lostCapture(event) {
      if (e.drag && event.pointerId === e.drag.id || e.pending && event.pointerId === e.pending.id) cancel();
    }
    function visibility() {
      if (document.hidden) cancel();
    }
    function resize() {
      finish(true);
      const r = stage.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      // The sculpture has one uniform scale. Container aspect changes add space.
      e.layout = {
        scale: Math.max(.1, Math.min((r.width - 20) / 290, (r.height - 16) / 320)),
        cx: r.width / 2,
        cy: r.height / 2,
        dpr
      };
      for (const c of [canvas, details]) {
        c.width = Math.round(r.width * dpr);
        c.height = Math.round(r.height * dpr);
      }
      e.dirty = true;
      metrics();
    }
    function lostContext(event) {
      event.preventDefault();
      renderer = null;
      e.renderer = 'canvas2d';
      e.dirty = true;
    }
    function draw(now) {
      if (disposed) return;
      frame = requestAnimationFrame(draw);
      if (document.hidden || now - lastDraw < (e.drag || e.rebound ? 15 : 32)) return;
      lastDraw = now;
      if (e.rebound) {
        const r = e.rebound,
          t = clamp((now - r.at) / 360, 0, 1),
          k = 1 - Math.exp(-t * 6) * Math.cos(t * 7);
        e.dough.boundary = r.from.boundary.map((p, i) => ({
          x: mix(p.x, r.to.boundary[i].x, k),
          y: mix(p.y, r.to.boundary[i].y, k)
        }));
        e.dough.face = {
          x: mix(r.from.face.x, r.to.face.x, k),
          y: mix(r.from.face.y, r.to.face.y, k)
        };
        e.dough.buttons = r.from.buttons.map((p, i) => ({
          x: mix(p.x, r.to.buttons[i].x, k),
          y: mix(p.y, r.to.buttons[i].y, k)
        }));
        if (t === 1) {
          e.dough = r.to;
          e.rebound = null;
          metrics();
        }
        e.dirty = true;
      }
      const lay = e.layout,
        done = modeRef.current.phase === 'done';
      const celebration = e.celebrate ? clamp((now - e.celebrate) / 650, 0, 1) : 1;
      const lift = celebration < 1 ? Math.sin(celebration * Math.PI) * -4 : 0;
      const top = Math.min(...e.dough.boundary.map(p => p.y));
      const resultLift = done ? Math.min(14 * lay.scale, Math.max(0, lay.cy + (top - 22) * lay.scale - 6)) : 0;
      const shown = {
        ...lay,
        cy: lay.cy + lift * lay.scale - resultLift
      };
      if (e.dirty || celebration < 1) {
        if (renderer) renderer.draw(e.dough, shown, e.pressure, cfg);
        e.dirty = false;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, details.width, details.height);
      ctx.setTransform(lay.dpr * lay.scale, 0, 0, lay.dpr * lay.scale, shown.cx * lay.dpr, shown.cy * lay.dpr);
      if (!renderer) drawFallback(ctx, e.dough, cfg);
      drawDetails(ctx, e.dough, now, !!e.drag, e.drag ? dist(e.drag.start, e.drag.last) : 0, done, cfg);
      if (!modeRef.current.touched && !done) {
        const f = now % 2400 / 2400,
          alpha = Math.sin(f * Math.PI) * .65;
        const edge = Math.max(...e.dough.boundary.map(p => p.x)) - 10;
        const x = edge + f * 32,
          y = 18 - f * 9;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = '#c93d28';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([3, 4]);
        ctx.beginPath();
        ctx.moveTo(edge + 3, 16);
        ctx.lineTo(edge + 35, 7);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(x, y, 7, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#e5371322';
        ctx.fill();
        ctx.restore();
      }
    }
    e.finish = finish;
    e.settle = settle;
    e.sound = sound;
    e.metrics = metrics;
    e.exportArtwork = () => {
      settle();
      if (!exporter) exporter = createArtworkExporter();
      return exporter.render(e.dough, cfg);
    };
    e.reset = () => {
      finish(true);
      e.dough = makeDough();
      e.history = [];
      e.rebound = null;
      e.pressure.power = 0;
      e.dirty = true;
      if (window.SFX) window.SFX.reset();
      setHistorySize(0);
      setTouched(false);
      setPhase('idle');
      sound('squish');
      metrics();
    };
    stage.addEventListener('pointerdown', down);
    stage.addEventListener('pointermove', move);
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', cancel);
    stage.addEventListener('lostpointercapture', lostCapture);
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', visibility);
    canvas.addEventListener('webglcontextlost', lostContext);
    const observer = new ResizeObserver(resize);
    observer.observe(stage);
    resize();
    frame = requestAnimationFrame(draw);
    return () => {
      disposed = true;
      audioObserver.disconnect();
      cancelAnimationFrame(frame);
      observer.disconnect();
      finish(true);
      if (renderer) renderer.dispose();
      if (exporter) exporter.dispose();
      clearTimeout(saveRef.current.timer);
      saveRef.current.id++;
      saveRef.current.busy = false;
      stage.removeEventListener('pointerdown', down);
      stage.removeEventListener('pointermove', move);
      stage.removeEventListener('pointerup', up);
      stage.removeEventListener('pointercancel', cancel);
      stage.removeEventListener('lostpointercapture', lostCapture);
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', visibility);
      canvas.removeEventListener('webglcontextlost', lostContext);
      if (window.SFX) window.SFX.stopAll();
    };
  }, [cfg]);
  function undo() {
    const e = engineRef.current;
    if (!e || !e.history.length) return;
    e.finish(true);
    e.rebound = null;
    e.dough = e.history.pop();
    e.dirty = true;
    e.metrics();
    setHistorySize(e.history.length);
    e.sound('release');
  }
  function done() {
    const e = engineRef.current;
    if (!e) return;
    e.finish(false);
    e.settle();
    e.celebrate = performance.now();
    e.dirty = true;
    e.metrics();
    setPhase('done');
    e.sound('win', true);
  }
  function clearSave() {
    clearTimeout(saveRef.current.timer);
    saveRef.current.id++;
    saveRef.current.busy = false;
    setSaveState('idle');
  }
  function keep() {
    clearSave();
    const e = engineRef.current;
    setPhase('sculpt');
    if (e) {
      e.dirty = true;
      if (window.SFX) window.SFX.reset();
      e.sound('squish');
    }
  }
  function reset() {
    clearSave();
    engineRef.current?.reset();
  }
  function download() {
    const e = engineRef.current;
    if (!e || phase !== 'done' || saveRef.current.busy) return;
    const state = saveRef.current,
      id = ++state.id;
    state.busy = true;
    setSaveState('saving');
    const finishSave = status => {
      if (state.id !== id) return;
      clearTimeout(state.timer);
      state.busy = false;
      setSaveState(status);
    };
    try {
      const dataURL = e.exportArtwork(),
        filename = 'gingerbread-' + Date.now();
      if (typeof window.tt?.saveDataURL === 'function') {
        state.timer = setTimeout(() => finishSave('error'), 10000);
        window.tt.saveDataURL({
          dataURL,
          filename,
          extension: 'png',
          saveToAlbum: 'image',
          success() {
            finishSave('saved');
          },
          fail() {
            finishSave('error');
          }
        });
      } else {
        const link = document.createElement('a');
        link.download = filename + '.png';
        link.href = dataURL;
        document.body.appendChild(link);
        try {
          link.click();
        } finally {
          link.remove();
        }
        finishSave('downloaded');
      }
    } catch (err) {
      finishSave('error');
    }
  }
  const text = cfg || DEFAULTS;
  const title = phase === 'done' ? text.RESULT : text.TITLE;
  const titleWords = title.trim().split(/\s+/);
  const stacked = phase !== 'done' && titleWords.length === 2 && titleWords[0].length <= 12 && titleWords[1].length <= 8;
  return <main className="gingerbread-app" data-phase={phase} data-ready={!!cfg} data-save-state={saveState}>
    <style>{`
      @font-face{font-family:Dough;src:url('./assets/fonts/poppins/Poppins-Regular.woff2') format('woff2');font-weight:400;font-display:swap}
      *{box-sizing:border-box}html,body,#root{margin:0;width:100%;height:100%;overflow:hidden;background:#f1e3b3}
      button{font:inherit;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
      .gingerbread-app{--paper:#f1e3b3;--ink:#e53713;--line:#896b553d;width:100%;height:100%;container-type:size;position:relative;isolation:isolate;overflow:hidden;color:var(--ink);background:var(--paper);font-family:Dough,Arial,sans-serif;user-select:none;-webkit-user-select:none;display:flex;flex-direction:column;padding:calc(40px + env(safe-area-inset-top)) calc(25px + env(safe-area-inset-right)) calc(40px + env(safe-area-inset-bottom)) calc(25px + env(safe-area-inset-left));}
      .gingerbread-app::before{content:'';position:absolute;inset:0;z-index:-1;pointer-events:none;opacity:.18;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='170' height='170'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.72' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Cpath fill='%23b6a68c' filter='url(%23n)' opacity='.42' d='M0 0h170v170H0z'/%3E%3C/svg%3E");}
      .paper-grid{position:absolute;inset:0;width:100%;height:100%;color:#fffbed;z-index:-1;pointer-events:none;}
      .ink-defs{position:absolute;width:0;height:0;pointer-events:none;overflow:hidden}
      .sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;}
      .ink-text{font-weight:400;letter-spacing:0;line-height:1.25}.ink-visible{white-space:normal;overflow-wrap:anywhere}.ink-word{display:inline-block;white-space:normal;max-width:100%;vertical-align:middle}.ink-letter{display:inline-block;vertical-align:middle;height:1em;overflow:visible;margin-left:.02em;}
      .top{flex:0 0 auto;position:relative;padding:7px 10px 0;max-width:480px;width:100%;margin:0 auto;}
      h1{font-size:clamp(24px,10.9cqw,43px);line-height:1.04;font-weight:400;margin:0;letter-spacing:0;text-align:center;}
      h1>.ink-text{display:block;padding:8px 6px 7px}h1.title-stack>.ink-text{text-align:center}h1.title-stack .ink-visible{display:block;width:100%;text-align:center}h1.title-stack .ink-word:last-child:not(:first-child){display:block;width:max-content;font-size:1.7em;margin:-.015em auto 0;transform:rotate(-3deg);}
      h1.title-stack .ink-word:first-child{transform:rotate(1.2deg)}h1:not(.title-stack){line-height:1.28;font-size:clamp(18px,8.5cqw,35px)}
      .sculpt-area{flex:1 1 auto;min-height:0;position:relative;touch-action:none;cursor:grab;outline:none;}
      .sculpt-area:active{cursor:grabbing}.sculpt-area canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;}
      .hint{flex:0 0 auto;min-height:20px;margin:0 13px;text-align:center;font-size:12px;line-height:1.35;transition:opacity .15s;transform:rotate(-1deg);}
      .hint.hidden{opacity:0}.controls{display:flex;gap:14px;align-items:center;justify-content:space-between;width:100%;max-width:286px;margin:0 auto clamp(8px,3cqh,18px);flex:0 0 auto;padding:6px 6px 4px;}
      .btn{position:relative;border:0;background:transparent;color:var(--ink);min-width:44px;min-height:64px;padding:8px 4px;display:flex;align-items:center;justify-content:center;cursor:pointer;transition:transform .12s,opacity .12s;flex:0 1 72px;}
      .btn::after{content:'';position:absolute;left:13%;right:13%;bottom:6px;border-bottom:2px solid currentColor;border-radius:50%;transform:rotate(-3deg);opacity:.85;pointer-events:none;}
      .btn:active{transform:scale(.94) rotate(-2deg)}.btn:disabled{opacity:.3;cursor:default}.btn.primary{flex:0 1 72px;}
      .btn.primary::after{inset:7px 4px;border:2px solid currentColor;border-radius:46% 54% 47% 53% / 48% 45% 55% 52%;transform:rotate(-2.5deg);}
      .btn:hover:not(:disabled){color:#b52d19}.btn .doodle-icon{flex-shrink:0;width:38px;height:38px;transform:rotate(-4deg)}.btn:focus-visible{outline:2px dashed var(--ink);outline-offset:3px}
      .btn .spinning{animation:save-spin 1s linear infinite}@keyframes save-spin{to{transform:rotate(356deg)}}
      .save-error{position:absolute;left:25px;right:25px;bottom:calc(113px + env(safe-area-inset-bottom));margin:0;text-align:center;font-size:12px;line-height:1.3;background:var(--paper);border-radius:8px;padding:6px;z-index:2;pointer-events:none}
      
      .gingerbread-app[data-phase="done"] h1{text-align:center;font-size:clamp(24px,10cqw,42px)}
      .gingerbread-app[data-phase="done"] h1 .ink-word:last-child{font-size:1.3em;margin-left:0;display:inline-block;}
      
      
      
      .loading{position:absolute;inset:0;display:grid;place-items:center;background:var(--paper);color:var(--ink);padding:40px;font-size:22px;z-index:5;text-align:center;}
      @container (min-height:481px) and (max-height:600px){h1.title-stack{font-size:clamp(24px,9.5cqw,36px)}h1.title-stack .ink-word:last-child:not(:first-child){font-size:1.5em}}
      @container (max-height:480px){.top{padding-top:3px}h1{font-size:clamp(23px,9cqw,34px)}h1.title-stack .ink-word:last-child:not(:first-child){font-size:1.4em}.hint{margin-bottom:3px;min-height:20px;font-size:12px}.btn{min-height:50px;padding:4px 3px}.btn .doodle-icon{width:34px;height:34px}.controls{padding-top:2px}}
      @container (max-height:370px){.top{max-width:none;text-align:center}h1{font-size:27px;text-align:center}h1.title-stack .ink-word:last-child:not(:first-child){display:inline-block;margin:0 0 0 .1em;font-size:1em;}.hint{font-size:11px;margin-bottom:0;min-height:16px}.btn{min-height:44px;padding:2px}.btn .doodle-icon{width:32px;height:32px}.gingerbread-app[data-phase="done"] h1{font-size:26px}}
      @container (min-width:500px) and (min-height:371px){h1{font-size:43px}}
      @media(prefers-reduced-motion:reduce){.btn,.hint{transition:none}.btn .spinning{animation:none}}
    `}</style>
    <svg className="ink-defs" aria-hidden="true"><defs><filter id="ink-edge" filterUnits="userSpaceOnUse" x="-6" y="-6" width="46" height="48"><feTurbulence type="fractalNoise" baseFrequency=".44 .38" numOctaves="3" seed="8" result="tooth" /><feDisplacementMap in="SourceGraphic" in2="tooth" scale=".85" xChannelSelector="R" yChannelSelector="G" /></filter></defs></svg>
    <PaperGrid />
    <header className="top"><h1 className={stacked ? 'title-stack' : ''} aria-label={title}><InkText expressive>{title}</InkText></h1></header>
    <div className="sculpt-area" ref={stageRef} role="application" aria-label={text.CANVAS_LABEL} data-testid="dough"><canvas ref={surfaceRef} /><canvas ref={detailRef} /></div>
    {phase === 'done' ? <><div className="controls"><button className="btn" aria-label={text.CONTINUE} onClick={keep}>{svgIcon('edit')}</button><button className="btn primary" aria-label={text.DOWNLOAD} disabled={saveState === 'saving'} onClick={download}>{svgIcon(saveState === 'saving' ? 'saving' : saveState === 'saved' ? 'done' : 'download')}</button><button className="btn" aria-label={text.NEW} onClick={reset}>{svgIcon('reset')}</button></div>{saveState === 'error' && <p className="save-error" role="alert">{text.SAVE_ERROR}</p>}<span className="sr-only" role="status">{saveState === 'saved' ? text.SAVED : saveState === 'downloaded' ? text.DOWNLOADING : ''}</span></> : <><p className={'hint' + (touched ? ' hidden' : '')}><InkText>{text.HINT}</InkText></p><nav className="controls" aria-label="形を作る操作"><button className="btn" aria-label={text.UNDO} disabled={!historySize} onClick={undo}>{svgIcon('undo')}</button><button className="btn primary" aria-label={text.DONE} onClick={done}>{svgIcon('done')}</button><button className="btn" aria-label={text.RESET} onClick={reset}>{svgIcon('trash')}</button></nav></>}
    {!cfg && <div className="loading" role="status"><InkText>{error ? text.ERROR : text.LOADING}</InkText></div>}
  </main>;
}
createRoot(document.getElementById('root')).render(<App />);

// Original runtime assets and Config slots retained for static platform pruning.
const EXTRA_ASSET_REFS = {
  "paths": ["./assets/fonts/poppins/Poppins-Regular.woff2", "./assets/sfx_release.mp3", "./assets/sfx_release_2.mp3", "./assets/sfx_release_3.mp3", "./assets/sfx_release_4.mp3", "./assets/sfx_squish.mp3", "./assets/sfx_squish_2.mp3", "./assets/sfx_squish_3.mp3", "./assets/sfx_squish_4.mp3", "./assets/sfx_stretch.mp3", "./assets/sfx_stretch_2.mp3", "./assets/sfx_stretch_3.mp3", "./assets/sfx_stretch_4.mp3", "./assets/sfx_win.mp3"],
  "image_ids": []
};
void EXTRA_ASSET_REFS;

// Bundled Japanese glyph fallback is part of editable game source.
{
  const css = document.createElement("style");
  css.textContent = "@font-face{font-family:FloraJP;src:url(\"./assets/flora-jp.woff\");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}body,button,input,textarea,select,h1,h2,h3{font-family:FloraJP,system-ui,sans-serif}html[lang=ja]{line-break:strict}";
  document.head.appendChild(css);
}
document.documentElement.lang = "ja";
