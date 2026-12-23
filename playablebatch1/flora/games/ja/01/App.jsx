import * as Library0 from "react";
import * as Library1 from "react-dom/client";
import * as Library2 from "framer-motion";
import * as Library3 from "tone";
import * as Library4 from "matter-js";
// Author module: shout-haptics.mjs
const ShoutHapticsModule = (() => {
  // Short pulses follow live input, independently of word removal or visual decay.
  // No vibration timer: the existing input loop supplies monotonic timestamps.
  const SHOUT_PULSE_MS = 18;
  const SHOUT_PULSE_INTERVAL_MS = 360;
  const HOST_HAPTICS = {
    available: () => typeof globalThis.tt?.vibrate === 'function',
    pulse(duration) {
      if (duration > 0) globalThis.tt.vibrate({
        style: 'light',
        duration
      });
      return true;
    }
  };
  function createShoutHaptics({
    hostHaptics = HOST_HAPTICS,
    navigatorObject = globalThis.navigator,
    documentObject = globalThis.document,
    windowObject = globalThis.window,
    clock = () => performance.now()
  } = {}) {
    let attached = false;
    let active = false;
    let unlocked = false;
    let pagePresent = true;
    let focused = true;
    let lastPulse = -Infinity;
    let available = hostHaptics.available() || typeof navigatorObject?.vibrate === 'function';
    const vibrate = duration => {
      if (!available) return false;
      try {
        // Acceptance is only an API result, not proof that hardware vibrated.
        if (hostHaptics.available()) return hostHaptics.pulse(duration);
        return navigatorObject.vibrate(duration) === true;
      } catch (_) {
        available = false;
        return false;
      }
    };
    const cancel = () => {
      if (active) vibrate(0);
      active = false;
      // Keep lastPulse across noisy threshold crossings to avoid repeated bursts.
    };
    const visibility = () => {
      if (documentObject?.hidden) cancel();
    };
    const pagehide = () => {
      pagePresent = false;
      cancel();
    };
    const pageshow = () => {
      pagePresent = true;
    };
    const blur = () => {
      focused = false;
      cancel();
    };
    const focus = () => {
      focused = true;
    };
    const detach = () => {
      cancel();
      attached = false;
      documentObject?.removeEventListener('visibilitychange', visibility);
      windowObject?.removeEventListener('pagehide', pagehide);
      windowObject?.removeEventListener('pageshow', pageshow);
      windowObject?.removeEventListener('blur', blur);
      windowObject?.removeEventListener('focus', focus);
    };
    const attach = () => {
      if (attached) return detach;
      attached = true;
      pagePresent = true;
      focused = typeof documentObject?.hasFocus === 'function' ? documentObject.hasFocus() : true;
      documentObject?.addEventListener('visibilitychange', visibility);
      windowObject?.addEventListener('pagehide', pagehide);
      windowObject?.addEventListener('pageshow', pageshow);
      windowObject?.addEventListener('blur', blur);
      windowObject?.addEventListener('focus', focus);
      return detach;
    };

    // Call synchronously from the original pointer/key event handler. Synthetic
    // events and autoplay cannot unlock haptics. A zero-duration request creates
    // no pulse; rejection stays locked until another real user gesture retries.
    const unlock = event => {
      if (event?.isTrusted !== true || !attached || documentObject?.hidden || !pagePresent || !focused || !available) return false;
      if (unlocked) return true;
      unlocked = vibrate(0);
      return unlocked;
    };
    const update = (shouting, time = clock()) => {
      if (!unlocked || !attached || documentObject?.hidden || !pagePresent || !focused || !shouting) {
        cancel();
        return;
      }
      active = true;
      if (!available || !Number.isFinite(time) || time - lastPulse < SHOUT_PULSE_INTERVAL_MS) return;
      lastPulse = time;
      vibrate(SHOUT_PULSE_MS);
    };
    const reset = () => {
      cancel();
      lastPulse = -Infinity;
    };
    return {
      attach,
      unlock,
      update,
      cancel,
      reset
    };
  }
  return {
    SHOUT_PULSE_MS,
    SHOUT_PULSE_INTERVAL_MS,
    createShoutHaptics
  };
})();

// Author module: voice-gate.mjs
const VoiceGateModule = (() => {
  // This gate accepts measured RMS only. Demonstration energy, permission state,
  // and pointer gestures must never be fed into it as microphone samples.
  const VOICE_ONSET_MS = 40;
  const VOICE_RELEASE_MS = 120;
  const VOICE_RELEASE_HOLD_MS = 80;
  const VOICE_RELEASE_RATIO = 0.7;
  const VOICE_MAX_FRAME_MS = 32;
  const DEFAULT_MIC_THRESHOLD = 0.05;
  const quiet = () => ({
    active: false,
    energy: 0,
    justStarted: false,
    justStopped: false
  });
  function createVoiceGate() {
    let active = false;
    let onsetMs = 0;
    let releaseMs = 0;
    let measuredEnergy = 0;
    let previousThreshold = null;
    function reset() {
      active = false;
      onsetMs = 0;
      releaseMs = 0;
      measuredEnergy = 0;
      previousThreshold = null;
      return quiet();
    }
    function update(rms, threshold = DEFAULT_MIC_THRESHOLD, dtMs = 0) {
      const wasActive = active;
      const limit = Number.isFinite(threshold) && threshold > 0 ? Math.min(1, threshold) : DEFAULT_MIC_THRESHOLD;
      // An old threshold's accumulated dwell cannot authorize the new setting.
      if (previousThreshold !== null && previousThreshold !== limit) {
        active = false;
        onsetMs = 0;
        releaseMs = 0;
        measuredEnergy = 0;
      }
      previousThreshold = limit;

      // Missing/invalid analyser data fails closed immediately. Ordinary measured
      // silence uses the short release window below to reject threshold chatter.
      if (!Number.isFinite(rms) || rms < 0) {
        reset();
        return {
          ...quiet(),
          justStopped: wasActive
        };
      }
      const volume = Math.min(1, rms);
      const elapsed = Number.isFinite(dtMs) ? Math.max(0, dtMs) : 0;
      if (active) {
        releaseMs = volume <= limit * VOICE_RELEASE_RATIO ? releaseMs + Math.min(VOICE_RELEASE_MS, elapsed) : 0;
        if (releaseMs >= VOICE_RELEASE_MS) {
          active = false;
          onsetMs = 0;
          releaseMs = 0;
          measuredEnergy = 0;
        }
      } else {
        // A stalled/background frame is not evidence of a long continuous shout.
        onsetMs = volume > limit ? onsetMs + Math.min(VOICE_MAX_FRAME_MS, elapsed) : 0;
        if (onsetMs >= VOICE_ONSET_MS) {
          active = true;
          onsetMs = 0;
          releaseMs = 0;
        }
      }

      // Preserve a syllable's measured energy through short speech gaps, then
      // release over the last 40 ms. This envelope never starts a shout on its own.
      // Permission/track loss must call reset(), bypassing this acoustic release.
      if (active && volume > limit * VOICE_RELEASE_RATIO) {
        measuredEnergy = Math.min(1, 0.28 + (volume - limit) / (limit * 1.5) * 0.72);
      }
      const releaseGain = 1 - Math.max(0, releaseMs - VOICE_RELEASE_HOLD_MS) / (VOICE_RELEASE_MS - VOICE_RELEASE_HOLD_MS);
      const energy = active ? measuredEnergy * Math.max(0, releaseGain) : 0;
      return {
        active,
        energy,
        justStarted: active && !wasActive,
        justStopped: !active && wasActive
      };
    }
    return {
      update,
      reset
    };
  }
  return {
    VOICE_ONSET_MS,
    VOICE_RELEASE_MS,
    VOICE_RELEASE_HOLD_MS,
    VOICE_RELEASE_RATIO,
    VOICE_MAX_FRAME_MS,
    DEFAULT_MIC_THRESHOLD,
    createVoiceGate
  };
})();

// Author module: face-layout.mjs
const FaceLayoutModule = (() => {
  const FEATURE_IDS = ['leftEye', 'rightEye', 'nose', 'mouth'];
  const FEATURE_NAMES = {
    leftEye: '左眼',
    rightEye: '右眼',
    nose: '鼻子',
    mouth: '嘴'
  };
  const PARAM_LIMITS = {
    x: [-42, 42],
    y: [-65, 65],
    scale: [.35, 3],
    scaleX: [.35, 3],
    scaleY: [.35, 3],
    rotation: [-90, 90]
  };
  function defaultFaceSettings() {
    return {
      schema: 1,
      features: Object.fromEntries(FEATURE_IDS.map(id => [id, {
        x: 0,
        y: 0,
        scale: 1,
        scaleX: 1,
        scaleY: 1,
        rotation: 0
      }]))
    };
  }
  function normalizeFaceSettings(raw) {
    const out = defaultFaceSettings();
    for (const id of FEATURE_IDS) for (const [key, [min, max]] of Object.entries(PARAM_LIMITS)) {
      const n = raw?.features?.[id]?.[key];
      if (typeof n === 'number' && Number.isFinite(n)) out.features[id][key] = Math.max(min, Math.min(max, n));
    }
    return out;
  }
  function featurePoint(part, setting, x, y) {
    const a = setting.rotation * Math.PI / 180,
      dx = x * setting.scale * setting.scaleX,
      dy = y * setting.scale * setting.scaleY;
    return [part.cx + setting.x + dx * Math.cos(a) - dy * Math.sin(a), part.cy + setting.y + dx * Math.sin(a) + dy * Math.cos(a)];
  }
  const smooth = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const caches = new Map();
  const canvas = (w, h) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  };
  const image = src => new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(Error('人物素材未加载'));
    im.src = src;
  });
  function loadFaceKit(originalUrl, simpleUrl) {
    const key = originalUrl + '|' + simpleUrl;
    if (!caches.has(key)) caches.set(key, buildKit(originalUrl, simpleUrl));
    return caches.get(key);
  }
  async function buildKit(originalUrl, simpleUrl) {
    const [original, simple] = await Promise.all([image(originalUrl), image(simpleUrl)]),
      w = 1536,
      h = 1024;
    const merged = canvas(w, h),
      ctx = merged.getContext('2d', {
        willReadFrequently: true
      });
    ctx.drawImage(original, 0, 0, w, h);
    const source = canvas(w, h),
      sctx = source.getContext('2d', {
        willReadFrequently: true
      });
    sctx.drawImage(simple, 0, 0, w, h);
    const src = sctx.getImageData(0, 0, w, h),
      dst = ctx.getImageData(0, 0, w, h);
    // Recreate R11's local face patch over the approved original C, leaving every other pixel alone.
    for (let y = 381; y < 511; y++) for (let x = 1033; x < 1127; x++) {
      const u = (x - 768) / 768,
        v = y / 1024,
        m = smooth(.347, .354, u) * (1 - smooth(.458, .465, u)) * smooth(.373, .382, v) * (1 - smooth(.488, .498, v)),
        i = (y * w + x) * 4;
      for (let c = 0; c < 4; c++) dst.data[i + c] = Math.round(dst.data[i + c] * (1 - m) + src.data[i + c] * m);
    }
    const dark = i => src.data[i * 4] < 160 && src.data[i * 4 + 1] < 110 && src.data[i * 4 + 3] > 200;
    const components = [],
      seen = new Set();
    for (let y = 401; y < 489; y++) for (let x = 1042; x < 1120; x++) {
      const k = y * w + x;
      if (seen.has(k) || !dark(k)) continue;
      let stack = [k],
        pixels = [],
        box = [x, y, x, y];
      seen.add(k);
      while (stack.length) {
        const n = stack.pop(),
          px = n % w,
          py = Math.floor(n / w);
        pixels.push(n);
        box = [Math.min(box[0], px), Math.min(box[1], py), Math.max(box[2], px), Math.max(box[3], py)];
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = px + dx,
            ny = py + dy,
            j = ny * w + nx;
          if (nx < 1042 || nx >= 1120 || ny < 401 || ny >= 489 || seen.has(j) || !dark(j)) continue;
          seen.add(j);
          stack.push(j);
        }
      }
      if (pixels.length > 20) components.push({
        pixels,
        box,
        cx: (box[0] + box[2]) / 2,
        cy: (box[1] + box[3]) / 2
      });
    }
    const centers = {
        leftEye: [1059, 411],
        rightEye: [1102, 410],
        nose: [1073, 432],
        mouth: [1074, 470]
      },
      parts = {},
      erase = new Set();
    for (const id of FEATURE_IDS) {
      const [x, y] = centers[id],
        part = components.reduce((a, b) => Math.hypot(a.cx - x, a.cy - y) < Math.hypot(b.cx - x, b.cy - y) ? a : b);
      if (Math.hypot(part.cx - x, part.cy - y) > 8) throw Error('五官分离失败');
      const mask = new Set();
      for (const n of part.pixels) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const i = n + dy * w + dx;
        mask.add(i);
        erase.add(i);
      }
      parts[id] = {
        ...part,
        mask
      };
    }
    // Remove only the four original ink marks. Skin is interpolated from surrounding unmarked pixels.
    const clean = new Uint8ClampedArray(dst.data);
    for (const n of erase) {
      for (let c = 0; c < 3; c++) clean[n * 4 + c] = [248, 230, 215][c];
      clean[n * 4 + 3] = 255;
    }
    for (let pass = 0; pass < 90; pass++) for (const n of erase) for (let c = 0; c < 3; c++) clean[n * 4 + c] = Math.round((clean[(n - 1) * 4 + c] + clean[(n + 1) * 4 + c] + clean[(n - w) * 4 + c] + clean[(n + w) * 4 + c]) / 4);
    const blank = canvas(w, h);
    blank.getContext('2d').putImageData(new ImageData(clean, w, h), 0, 0);
    for (const id of FEATURE_IDS) {
      const part = parts[id],
        [x0, y0, x1, y1] = part.box,
        px = x0 - 3,
        py = y0 - 3,
        pw = x1 - x0 + 7,
        ph = y1 - y0 + 7,
        patch = canvas(pw, ph),
        pixels = new ImageData(pw, ph);
      for (const n of part.mask) {
        const x = n % w,
          y = Math.floor(n / w),
          j = ((y - py) * pw + x - px) * 4;
        if (j < 0 || j >= pixels.data.length) continue;
        const i = n * 4;
        let a = 0;
        for (let c = 0; c < 3; c++) a = Math.max(a, 1 - src.data[i + c] / Math.max(1, clean[i + c]));
        a = Math.max(0, Math.min(1, a));
        if (a < .035) continue;
        for (let c = 0; c < 3; c++) pixels.data[j + c] = Math.max(0, Math.min(255, (src.data[i + c] - (1 - a) * clean[i + c]) / a));
        pixels.data[j + 3] = Math.round(a * 255);
      }
      patch.getContext('2d').putImageData(pixels, 0, 0);
      parts[id] = {
        cx: part.cx + .5,
        cy: part.cy + .5,
        width: pw,
        height: ph,
        image: patch
      };
    }
    return {
      blank,
      parts,
      width: w,
      height: h
    };
  }
  function renderFaceSheet(kit, raw, target) {
    const settings = normalizeFaceSettings(raw),
      out = target || canvas(kit.width, kit.height),
      ctx = out.getContext('2d');
    ctx.clearRect(0, 0, out.width, out.height);
    ctx.drawImage(kit.blank, 0, 0);
    for (const id of FEATURE_IDS) {
      const p = kit.parts[id],
        s = settings.features[id];
      ctx.save();
      ctx.translate(p.cx + s.x, p.cy + s.y);
      ctx.rotate(s.rotation * Math.PI / 180);
      ctx.scale(s.scale * s.scaleX, s.scale * s.scaleY);
      ctx.drawImage(p.image, -p.width / 2, -p.height / 2);
      ctx.restore();
    }
    return out;
  }
  return {
    FEATURE_IDS,
    FEATURE_NAMES,
    PARAM_LIMITS,
    defaultFaceSettings,
    normalizeFaceSettings,
    featurePoint,
    loadFaceKit,
    renderFaceSheet
  };
})();

// Author module: body-motion.mjs
const BodyMotionModule = (() => {
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const smooth = n => {
    const t = clamp(n, 0, 1);
    return t * t * (3 - 2 * t);
  };
  const band = (y, a, b, c, d) => smooth((y - a) / (b - a)) * (1 - smooth((y - c) / (d - c)));

  // A planted, straining shout. One continuous displacement field keeps the ink joined.
  // The entire face receives one translation: the user's arrangement is never re-drawn.
  function shoutBodyOffset(x, y, {
    rise = 0,
    phase = 0,
    pose = 0,
    reduced = false,
    bodyMotion = true
  } = {}) {
    if (!pose || reduced || !bodyMotion) return [0, 0];
    const power = clamp(Number.isFinite(rise) ? rise : 0, -.1, 1.08);
    const t = Number.isFinite(phase) ? phase : 0;
    const brace = smooth((.985 - y) / .465);
    const strain = (Math.sin(t * 1.7) + .28 * Math.sin(t * 5.1)) / .93;
    const pulse = Math.sin(t * 3.4 + .45);
    let dx = .043 * strain * brace;
    let dy = (.018 + .012 * pulse) * brace;

    // Counter-bend at the waist, without tilting or squashing the face.
    const waist = band(y, .53, .68, .79, .96);
    dx += .019 * Math.sin(t * 1.7 + 1.8) * waist;

    // Outward elbows and short shoulder jolts; both arms push with the same effort.
    const side = x < .41 ? -1 : 1;
    const arm = smooth((Math.abs(x - .41) - .085) / .135) * band(y, .365, .41, .56, .67);
    dx += side * .028 * (.65 + .35 * pulse) * arm;
    dy -= .020 * Math.sin(t * 3.4 + side * .3) * arm;

    // Knees take the load while the shoes stay on their original ground line.
    const knee = smooth((Math.abs(x - .41) - .035) / .12) * band(y, .72, .80, .87, .965);
    dx += side * .022 * (.6 - .4 * pulse) * knee;
    dy += .006 * (1 - pulse) * knee;
    return [dx * power, dy * power];
  }
  return {
    shoutBodyOffset
  };
})();

// Author module: hair-motion.mjs
const HairMotionModule = (() => {
  const shoutBodyOffset = BodyMotionModule.shoutBodyOffset;
  // Visual-only motion. Voice gating, scoring and capture remain in the game.
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const value = n => Number.isFinite(n) ? n : 0;
  const smooth = n => {
    const t = clamp(n, 0, 1);
    return t * t * (3 - 2 * t);
  };
  const SHOUT_PHASE_SPEED = 3.1;
  const SHOUT_MAX_SCALE = 1.18;
  function createHairMotion() {
    let rise = 0,
      velocity = 0,
      phase = 0,
      pose = 0,
      hold = 0,
      growth = 0;
    return {
      update({
        energy = 0,
        intensity = 0,
        reduced = false
      } = {}, dtMs = 16.667) {
        energy = clamp(value(energy), 0, 1);
        intensity = clamp(value(intensity), 0, 1);
        const dt = clamp(value(dtMs), 0, 50) / 1000;
        // Keep the approved first-level motion. Sustained effort changes size only.
        const target = energy > 0 ? .38 + Math.sqrt(energy) * .28 : 0;
        const growthTarget = energy > 0 ? intensity : 0;
        growth += (growthTarget - growth) * (1 - Math.exp(-dt / (growthTarget > growth ? .4 : .32)));
        if (growthTarget === 0 && growth < .0001) growth = 0;
        let left = dt;
        while (left > 0) {
          const h = Math.min(left, 1 / 240);
          velocity += ((target - rise) * 155 - velocity * 13) * h;
          rise += velocity * h;
          left -= h;
        }
        if (target === 0 && Math.abs(rise) < .0005 && Math.abs(velocity) < .008) {
          rise = 0;
          velocity = 0;
        }
        rise = clamp(rise, -.10, 1.08);
        if (energy > 0) {
          hold += dt;
          if (hold >= .045) pose = 1;
        } else {
          hold = 0;
          if (rise < .10) pose = 0;
        }
        if (rise !== 0) phase += dt * SHOUT_PHASE_SPEED;
        return {
          rise,
          phase,
          pose,
          reduced,
          scale: 1 + (SHOUT_MAX_SCALE - 1) * growth,
          settled: rise === 0 && velocity === 0 && growth === 0
        };
      },
      reset() {
        rise = 0;
        velocity = 0;
        phase = 0;
        pose = 0;
        hold = 0;
        growth = 0;
      }
    };
  }
  function deformHairPoint(x, y, {
    rise = 0,
    phase = 0,
    pose = 0,
    reduced = false,
    bodyMotion = true,
    scale = 1
  } = {}) {
    rise = clamp(value(rise), -.10, 1.08);
    phase = value(phase);
    pose = pose ? 1 : 0;
    // Align the two approved drawings at the face and shoes; never crossfade two faces.
    const alignedX = x + (pose ? .10 : -.10);
    if (reduced) return [alignedX, y];
    const hair = smooth((.37 - y) / .37),
      upper = smooth((.96 - y) / .46);
    const tip = Math.sin(phase - hair * 3.2) * .105 + Math.sin(phase * 1.8 - hair * 5.1) * .022;
    const body = upper * Math.sin(phase * .78) * .012 * rise;
    const curl = pose ? .68 + .29 * clamp(rise, 0, 1.08) : 1 + rise * .08;
    const hairY = y < .37 ? .37 + (y - .37) * curl : y;
    const [dx, dy] = shoutBodyOffset(x, y, {
      rise,
      phase,
      pose,
      reduced,
      bodyMotion
    });
    const px = alignedX + body + tip * hair * rise + dx,
      py = hairY + Math.sin(phase * 1.6) * .008 * rise * upper * (1 - hair) + dy;
    const size = clamp(Number.isFinite(scale) ? scale : 1, 1, SHOUT_MAX_SCALE);
    if (size === 1) return [px, py];
    // Uniform growth around the planted ground line preserves face proportions.
    return [.5 + (px - .5) * size, 1 + (py - 1) * size];
  }
  function makeHairMesh(columns = 28, rows = 64) {
    const uv = new Float32Array((columns + 1) * (rows + 1) * 2),
      indices = [];
    for (let y = 0; y <= rows; y++) for (let x = 0; x <= columns; x++) {
      const i = (y * (columns + 1) + x) * 2;
      uv[i] = x / columns;
      uv[i + 1] = y / rows;
    }
    for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
      const a = y * (columns + 1) + x,
        b = a + 1,
        c = a + columns + 1,
        d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
    return {
      uv,
      indices: new Uint16Array(indices)
    };
  }
  return {
    SHOUT_PHASE_SPEED,
    SHOUT_MAX_SCALE,
    createHairMotion,
    deformHairPoint,
    makeHairMesh
  };
})();

// Author module: hair-renderer.mjs
const HairRendererModule = (() => {
  const loadFaceKit = FaceLayoutModule.loadFaceKit;
  const renderFaceSheet = FaceLayoutModule.renderFaceSheet;
  const defaultFaceSettings = FaceLayoutModule.defaultFaceSettings;
  const createHairMotion = HairMotionModule.createHairMotion;
  const deformHairPoint = HairMotionModule.deformHairPoint;
  const makeHairMesh = HairMotionModule.makeHairMesh;
  const APPROVED_FACE_SETTINGS = {
    "schema": 1,
    "features": {
      "leftEye": {
        "x": 4.7915906993496264,
        "y": -20.26321822863389,
        "scale": 0.9619094642237801,
        "scaleX": 1,
        "scaleY": 1,
        "rotation": 41
      },
      "rightEye": {
        "x": -3.1339500754043,
        "y": -16.917092871503655,
        "scale": 1,
        "scaleX": 1,
        "scaleY": 1,
        "rotation": -26
      },
      "nose": {
        "x": 2.1793954126994777,
        "y": -13.767697788437772,
        "scale": 0.54,
        "scaleX": 1,
        "scaleY": 1,
        "rotation": 0
      },
      "mouth": {
        "x": 1.837261124991528,
        "y": -7.208881520933971,
        "scale": 2.3462612807870906,
        "scaleX": 1,
        "scaleY": 1,
        "rotation": 0
      }
    }
  };
  // Keep the approved C body and hair, and compose the four editable ink marks into its shouting face.
  // Two ink poses switch as animation cels; continuous mesh motion carries the hair.
  function createHairRenderer(canvas, root, {
    quiet,
    shout,
    anger,
    faceKit = null,
    faceSettings = null,
    bodyMotion = true
  }) {
    const gl = canvas.getContext('webgl', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      depth: false,
      stencil: false
    });
    if (!gl) {
      root.dataset.hairRenderer = 'image-fallback';
      let dead = false;
      const update = sheet => {
        if (dead) return;
        const img = root.querySelector('.editorial-shout img');
        if (img) img.src = sheet.toDataURL('image/png');
      };
      Promise.all([faceKit ? Promise.resolve(faceKit) : loadFaceKit(quiet, anger), Promise.resolve(faceSettings || APPROVED_FACE_SETTINGS)]).then(([kit, settings]) => update(renderFaceSheet(kit, settings))).catch(() => {});
      return {
        input() {},
        setFaceCanvas: update,
        setPreviewState() {},
        dispose() {
          dead = true;
        }
      };
    }
    const shader = (type, source) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const vs = shader(gl.VERTEX_SHADER, 'attribute vec2 a_position;attribute vec2 a_uv;varying vec2 v_uv;void main(){v_uv=a_uv;gl_Position=vec4(a_position,0.,1.);}');
    const fs = shader(gl.FRAGMENT_SHADER, 'precision mediump float;varying vec2 v_uv;uniform sampler2D u_quiet;uniform sampler2D u_shout;uniform sampler2D u_anger;uniform float u_mouth;void main(){vec4 a=texture2D(u_quiet,vec2(v_uv.x*.5,v_uv.y));vec4 b=texture2D(u_shout,vec2(.5+v_uv.x*.5,v_uv.y));vec4 c=texture2D(u_anger,vec2(.5+v_uv.x*.5,v_uv.y));float face=smoothstep(.347,.354,v_uv.x)*(1.-smoothstep(.458,.465,v_uv.x))*smoothstep(.373,.382,v_uv.y)*(1.-smoothstep(.488,.498,v_uv.y));gl_FragColor=u_mouth>.5?c:a;}');
    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const {
        uv,
        indices
      } = makeHairMesh(),
      positions = new Float32Array(uv.length),
      buffers = [];
    const attribute = (name, data, dynamic) => {
      const b = gl.createBuffer();
      buffers.push(b);
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
      const a = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(a);
      gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
      return b;
    };
    const positionBuffer = attribute('a_position', positions, true);
    attribute('a_uv', uv, false);
    const ib = gl.createBuffer();
    buffers.push(ib);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    const mouthUniform = gl.getUniformLocation(program, 'u_mouth'),
      textures = [],
      images = [];
    let ready = 0,
      disposed = false,
      lost = false,
      raf = 0,
      last = 0,
      rendered = 0,
      frozen = null,
      pendingFace = null;
    const motion = createHairMotion(),
      target = {
        energy: 0,
        intensity: 0,
        mouth: 0,
        reduced: window.matchMedia('(prefers-reduced-motion: reduce)').matches
      };
    const draw = state => {
      if (disposed || lost || ready !== 3) return;
      // The canvas has room around the original cell for elastic overshoot.
      const deformation = {
        ...state,
        bodyMotion
      };
      for (let i = 0; i < uv.length; i += 2) {
        const [x, y] = deformHairPoint(uv[i], uv[i + 1], deformation);
        positions[i] = (x + .45) / 1.9 * 2 - 1;
        positions[i + 1] = 1 - (y + .26) / 1.34 * 2;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, positions);
      gl.uniform1f(mouthUniform, state.pose);
      gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
      root.dataset.hairRenderer = 'mesh';
      root.dataset.hairRise = state.rise.toFixed(4);
      root.dataset.hairPhase = state.phase.toFixed(4);
      root.dataset.hairPose = String(state.pose);
      root.dataset.hairFrames = String(++rendered);
      root.dataset.visualScale = (state.scale || 1).toFixed(5);
      root.classList.add('hair-ready');
    };
    const frame = now => {
      raf = 0;
      if (disposed || lost || document.hidden) return;
      const state = frozen || motion.update(target, last ? now - last : 16.667);
      last = now;
      draw(state);
      if (!frozen && (target.energy > 0 || !state.settled)) raf = requestAnimationFrame(frame);
    };
    const wake = () => {
      if (!raf && !disposed && !lost && !document.hidden) {
        last = 0;
        raf = requestAnimationFrame(frame);
      }
    };
    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1),
        w = Math.max(1, Math.round(canvas.clientWidth * dpr)),
        h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      wake();
    };
    const upload = (index, source) => {
      if (disposed || lost) return;
      gl.activeTexture(gl.TEXTURE0 + index);
      gl.bindTexture(gl.TEXTURE_2D, textures[index]);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.uniform1i(gl.getUniformLocation(program, ['u_quiet', 'u_shout', 'u_anger'][index]), index);
    };
    for (let index = 0; index < 3; index++) textures.push(gl.createTexture());
    [quiet, shout].forEach((src, index) => {
      const img = new Image();
      images.push(img);
      img.onload = () => {
        upload(index, img);
        ready++;
        resize();
      };
      img.onerror = () => {
        root.dataset.hairRenderer = 'image-fallback';
      };
      img.src = src;
    });
    Promise.all([faceKit ? Promise.resolve(faceKit) : loadFaceKit(quiet, anger), Promise.resolve(faceSettings || APPROVED_FACE_SETTINGS)]).then(([kit, settings]) => {
      if (disposed) return;
      const sheet = pendingFace || renderFaceSheet(kit, settings);
      upload(2, sheet);
      ready++;
      root.dataset.faceEditable = 'true';
      resize();
    }).catch(() => {
      const img = new Image();
      images.push(img);
      img.onload = () => {
        upload(2, img);
        ready++;
        resize();
      };
      img.src = anger;
    });
    const observer = new ResizeObserver(resize);
    observer.observe(root);
    const visible = () => {
      if (document.hidden) {
        cancelAnimationFrame(raf);
        raf = 0;
        last = 0;
      } else wake();
    };
    const contextLost = e => {
      e.preventDefault();
      lost = true;
      cancelAnimationFrame(raf);
      raf = 0;
      root.classList.remove('hair-ready');
      root.dataset.hairRenderer = 'image-fallback';
    };
    canvas.addEventListener('webglcontextlost', contextLost);
    document.addEventListener('visibilitychange', visible);
    resize();
    return {
      setFaceCanvas(sheet) {
        pendingFace = sheet;
        if (ready === 3) {
          upload(2, sheet);
          wake();
        }
      },
      setPreviewState(state) {
        frozen = state;
        wake();
      },
      input(values) {
        let changed = false;
        const set = (key, value) => {
          if (target[key] !== value) {
            target[key] = value;
            changed = true;
          }
        };
        if ('--energy' in values) set('energy', Number(values['--energy']));
        if ('--mouth' in values) set('mouth', Number(values['--mouth']));
        if ('--swell' in values) set('intensity', Math.max(0, Math.min(1, (Number(values['--swell']) - 1) / .13)));
        const phase = root.closest('.game-shell')?.dataset.phase;
        if (phase === 'paused' || phase === 'game_over') {
          motion.reset();
          target.energy = 0;
          target.intensity = 0;
          target.mouth = 0;
          changed = true;
        }
        if (changed) wake();
      },
      dispose() {
        disposed = true;
        cancelAnimationFrame(raf);
        observer.disconnect();
        document.removeEventListener('visibilitychange', visible);
        canvas.removeEventListener('webglcontextlost', contextLost);
        for (const img of images) {
          img.onload = null;
          img.onerror = null;
        }
        for (const b of buffers) gl.deleteBuffer(b);
        for (const t of textures) gl.deleteTexture(t);
        gl.deleteProgram(program);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        root.classList.remove('hair-ready');
      }
    };
  }
  return {
    createHairRenderer
  };
})();

// Author module: character-rig.jsx
const CharacterRigModule = (() => {
  const React = Library0.default;
  const useRef = Library0.useRef;
  const useEffect = Library0.useEffect;
  const useCallback = Library0.useCallback;
  const createHairRenderer = HairRendererModule.createHairRenderer;
  const hairControllers = new WeakMap();

  // Both editable image slots contain a transparent two-column state sheet.
  const Pose = ({
    src,
    shout = false
  }) => <div className={`editorial-pose ${shout ? 'editorial-shout' : 'editorial-rest'}`}><img src={src} alt="" draggable="false" /></div>;
  const Character = ({
    cfg,
    faceRef,
    noodle = true
  }) => {
    const root = useRef(null),
      canvas = useRef(null);
    const bind = useCallback(node => {
      root.current = node;
      if (faceRef) faceRef.current = node;
    }, [faceRef]);
    useEffect(() => {
      if (!noodle || !root.current || !canvas.current) return;
      const node = root.current;
      let controller;
      try {
        controller = createHairRenderer(canvas.current, node, {
          quiet: cfg.CHAR_FACE,
          shout: cfg.CHAR_FACE,
          anger: cfg.CHAR_SHOUT
        });
        hairControllers.set(node, controller);
      } catch {
        node.dataset.hairRenderer = 'image-fallback';
      }
      return () => {
        controller?.dispose();
        hairControllers.delete(node);
      };
    }, [noodle, cfg.CHAR_FACE, cfg.CHAR_SHOUT]);
    return <div ref={bind} className={`shout-character editorial-character${noodle ? ' frizz-character' : ''}`} role="img" aria-label={cfg.ARIA_RESTING} data-state="quiet"><div className="rig-motion"><Pose src={cfg.CHAR_FACE} /><Pose src={cfg.CHAR_SHOUT} shout />{noodle && <canvas className="hair-canvas" ref={canvas} aria-hidden="true" />}</div></div>;
  };
  const RIG_RESET = {
    '--energy': 0,
    '--head-x': 1,
    '--head-y': 1,
    '--lift': 0,
    '--body-x': 1,
    '--body-y': 1,
    '--arm-open': 0,
    '--mouth': 0,
    '--shadow-x': 1,
    '--head-tilt': 0
  };
  function applyRig(node, values) {
    if (!node) return;
    for (const [k, v] of Object.entries(values)) node.style.setProperty(k, String(v));
    hairControllers.get(node)?.input(values);
  }
  function rigPose(energy, elapsed, time, reduced = false) {
    const e = Math.max(0, Math.min(1, energy));
    const stretch = Math.max(0, Math.min(1, (elapsed - 85) / 130));
    const held = Math.sin(Math.min(1, elapsed / 100) * Math.PI);
    const spring = stretch === 1 ? Math.sin((elapsed - 215) * .024) * Math.exp(-(elapsed - 215) / 210) : 0;
    const amount = reduced ? .48 : 1;
    return {
      '--energy': e,
      '--head-x': 1 + (held * .045 - stretch * .32) * amount,
      '--head-y': 1 + (-held * .10 + stretch * .48 + spring * .045) * amount,
      '--lift': (-stretch * 5 + held * 2) * e * amount,
      '--body-x': 1 + (held * .045 - stretch * .025) * amount,
      '--body-y': 1 + (-held * .065 + stretch * .035) * amount,
      '--arm-open': stretch * e * amount,
      '--mouth': Math.min(1, stretch * 2),
      '--shadow-x': 1 - stretch * .14 * e * amount,
      '--head-tilt': reduced ? 0 : Math.sin(time * .026) * e * .65 * stretch
    };
  }
  return {
    Character,
    RIG_RESET,
    applyRig,
    rigPose
  };
})();

// Author module: word-rain-physics.mjs
const WordRainPhysicsModule = (() => {
  const WORD_RAIN_LIMIT = 36;
  const WORD_RAIN_STEP_MS = 1000 / 60;
  const FONT_SIZES = [26, 22, 29, 24, 32, 25, 28, 23];
  const EDGE = 5;
  const MAX_ANGLE = .18;
  let worldSerial = 0;

  // Matter is supplied by the rendering adapter so Node tests exercise the same
  // installed engine without requiring a browser or a second dependency copy.
  function createWordRainWorld({
    Matter,
    width = 330,
    height = 350,
    maxWords = WORD_RAIN_LIMIT,
    measureText = size => size * 3.4
  } = {}) {
    const {
      Engine,
      Bodies,
      Body,
      Composite,
      Events,
      Sleeping
    } = Matter;
    const engine = Engine.create({
      enableSleeping: true,
      positionIterations: 10,
      velocityIterations: 8
    });
    engine.gravity.y = 1.05;
    const identity = ++worldSerial;
    const entries = [];
    const limit = Math.max(1, Math.min(WORD_RAIN_LIMIT, Math.floor(maxWords) || WORD_RAIN_LIMIT));
    let w = Math.max(80, width),
      h = Math.max(100, height),
      nextId = 0;
    let walls = [],
      accumulator = 0,
      collisions = 0,
      disposed = false;
    const floorY = () => h - EDGE;
    const fontScale = () => Math.min(1, w / 330, h / 240);
    const fontSize = base => Math.max(14, base * fontScale());
    const boundsOf = body => Matter.Bounds.create(body.vertices);
    // Reserve the lower third as soon as a word physically reaches the pile.
    // Waiting for sleeping words lets a busy pile fill the whole arena; removing
    // floor words at emission time instead empties it before new rain arrives.
    // Gaps, slight angles and uneven rectangle sizes need spare packing space.
    const areaBudget = () => (w - EDGE * 2) * h * .34 * .50;
    const wordArea = entry => entry.width * entry.height;
    const occupiedArea = () => entries.reduce((total, entry) => total + (entry.landed ? wordArea(entry) : 0), 0);
    const remove = entry => {
      // Wake the column above this word, including sleepers whose Matter contact
      // pairs are inactive. Looking only at active pairs leaves floating sleepers.
      // Unrelated words below or beside this column retain their rest state.
      const unsupported = new Set([entry.body]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const other of entries) {
          if (unsupported.has(other.body)) continue;
          const upper = other.bounds;
          for (const lowerBody of unsupported) {
            const lower = boundsOf(lowerBody);
            if (other.body.position.y < lowerBody.position.y && upper.max.x >= lower.min.x - 2 && upper.min.x <= lower.max.x + 2) {
              unsupported.add(other.body);
              changed = true;
              break;
            }
          }
        }
      }
      Composite.remove(engine.world, entry.body);
      const index = entries.indexOf(entry);
      if (index >= 0) entries.splice(index, 1);
      for (const other of entries) if (unsupported.has(other.body)) {
        Sleeping.set(other.body, false);
        other.restFrames = 0;
        other.state = 'falling';
      }
    };
    const buildWalls = () => {
      for (const wall of walls) Composite.remove(engine.world, wall);
      const options = {
        isStatic: true,
        friction: .65,
        frictionStatic: .85,
        restitution: .25
      };
      walls = [Bodies.rectangle(w / 2, floorY() + 40, w + 160, 80, {
        ...options,
        label: 'word-rain-floor'
      }), Bodies.rectangle(EDGE - 40, h / 2 - 80, 80, h + 480, {
        ...options,
        label: 'word-rain-left-wall'
      }), Bodies.rectangle(w - EDGE + 40, h / 2 - 80, 80, h + 480, {
        ...options,
        label: 'word-rain-right-wall'
      })];
      Composite.add(engine.world, walls);
    };
    buildWalls();
    const onCollision = event => {
      collisions += event.pairs.filter(pair => !pair.bodyA.isStatic || !pair.bodyB.isStatic).length;
    };
    Events.on(engine, 'collisionStart', onCollision);
    function emit({
      serial
    } = {}) {
      if (disposed) return null;
      while (entries.length >= limit) remove(entries[0]);
      const index = nextId++;
      const baseSize = FONT_SIZES[index % FONT_SIZES.length];
      const size = fontSize(baseSize);
      const bodyWidth = Math.min(w - EDGE * 2 - 2, measureText(size) + 6);
      const bodyHeight = size * 1.22 + 5;
      // A low-discrepancy sequence spreads real impacts across the floor, instead
      // of creating a central column. The whole glyph starts above the clip edge.
      const lane = (index + 1) * .61803398875 % 1;
      const room = Math.max(0, w - EDGE * 2 - bodyWidth - bodyHeight * .2);
      const x = w / 2 + (lane - .5) * room;
      const angle = Math.sin(index * 2.17) * .065;
      const body = Bodies.rectangle(x, -bodyHeight / 2 - 7, bodyWidth, bodyHeight, {
        label: 'word-rain-word',
        angle,
        restitution: .25,
        friction: .65,
        frictionStatic: .85,
        frictionAir: .012,
        density: .001,
        sleepThreshold: 20,
        slop: .02
      });
      Body.setInertia(body, body.inertia * 12);
      Body.setVelocity(body, {
        x: Math.sin(index * 1.71) * .35,
        y: 1.2
      });
      Body.setAngularVelocity(body, Math.sin(index * .87) * .0015);
      const entry = {
        id: `rain-${identity}-${index}`,
        serial: serial ?? index,
        index,
        baseSize,
        size,
        width: bodyWidth,
        height: bodyHeight,
        body,
        landed: false,
        restFrames: 0,
        state: 'falling'
      };
      Object.defineProperty(entry, 'bounds', {
        get: () => boundsOf(body)
      });
      entries.push(entry);
      Composite.add(engine.world, body);
      return entry;
    }

    // Boundary correction is a resize/solver safety net; ordinary movement and
    // support come from Matter's rectangle contacts, gravity and friction.
    function keepInside(entry, resizing = false) {
      const body = entry.body;
      const bounds = boundsOf(body);
      let dx = 0,
        dy = 0;
      if (bounds.min.x < EDGE - .25) dx = EDGE - bounds.min.x;else if (bounds.max.x > w - EDGE + .25) dx = w - EDGE - bounds.max.x;
      if (bounds.max.y > floorY() + .25) dy = floorY() - bounds.max.y;
      if (dx || dy) {
        Body.translate(body, {
          x: dx,
          y: dy
        });
        Body.setVelocity(body, {
          x: dx ? 0 : body.velocity.x,
          y: dy && body.velocity.y > 0 ? 0 : body.velocity.y
        });
      }
      if (resizing) Sleeping.set(body, false);
    }
    function trimTallPile() {
      // Follow actual contacts from the floor through the pile, including words
      // that are still bouncing. A midair collision by itself is not a landing.
      const byBody = new Map(entries.map(entry => [entry.body, entry]));
      let changed = true;
      while (changed) {
        changed = false;
        for (const pair of engine.pairs.list) {
          if (!pair.isActive) continue;
          const a = byBody.get(pair.bodyA),
            b = byBody.get(pair.bodyB);
          const aSupports = a?.landed || pair.bodyA.label === 'word-rain-floor';
          const bSupports = b?.landed || pair.bodyB.label === 'word-rain-floor';
          if (a && !a.landed && bSupports) {
            a.landed = true;
            changed = true;
          }
          if (b && !b.landed && aSupports) {
            b.landed = true;
            changed = true;
          }
        }
      }
      while (entries.filter(entry => entry.landed).length > 1 && occupiedArea() > areaBudget()) {
        remove(entries.find(entry => entry.landed));
      }
      const settled = entries.filter(entry => entry.state === 'settled');
      if (settled.length < 3) return;
      const top = Math.min(...settled.map(entry => entry.bounds.min.y));
      if (top < h * .66) remove(settled[0]);
    }
    function step(deltaMs = WORD_RAIN_STEP_MS) {
      if (disposed) return;
      accumulator += Number.isFinite(deltaMs) ? Math.max(0, Math.min(50, deltaMs)) : 0;
      while (accumulator + 1e-7 >= WORD_RAIN_STEP_MS) {
        accumulator -= WORD_RAIN_STEP_MS;
        for (const {
          body
        } of entries) {
          if (body.velocity.y > 9) Body.setVelocity(body, {
            x: body.velocity.x,
            y: 9
          });
          if (Math.abs(body.angularVelocity) > .012) Body.setAngularVelocity(body, Math.sign(body.angularVelocity) * .012);
          if (Math.abs(body.angle) > MAX_ANGLE) {
            Body.setAngle(body, Math.sign(body.angle) * MAX_ANGLE);
            Body.setAngularVelocity(body, -body.angularVelocity * .15);
          }
        }
        Engine.update(engine, WORD_RAIN_STEP_MS);
        for (const entry of entries) {
          keepInside(entry);
          const body = entry.body;
          const slow = Body.getSpeed(body) < .13 && Body.getAngularSpeed(body) < .004;
          const supported = engine.pairs.list.some(pair => pair.isActive && (pair.bodyA === body && pair.bodyB.position.y > body.position.y || pair.bodyB === body && pair.bodyA.position.y > body.position.y));
          entry.restFrames = slow && supported ? entry.restFrames + 1 : 0;
          entry.state = body.isSleeping || entry.restFrames >= 18 ? 'settled' : 'falling';
        }
        trimTallPile();
      }
    }
    function resize(width, height) {
      if (disposed || !(width > 0) || !(height > 0)) return;
      const oldW = w,
        oldH = h;
      w = Math.max(80, width);
      h = Math.max(100, height);
      buildWalls();
      for (const entry of entries) {
        const nextSize = fontSize(entry.baseSize),
          scale = nextSize / entry.size;
        Body.scale(entry.body, scale, scale);
        entry.width *= scale;
        entry.height *= scale;
        entry.size = nextSize;
        Body.setInertia(entry.body, entry.body.inertia * 12);
        Body.setPosition(entry.body, {
          x: entry.body.position.x * w / oldW,
          y: entry.body.position.y * h / oldH
        });
        Body.setVelocity(entry.body, {
          x: 0,
          y: 0
        });
        Body.setAngularVelocity(entry.body, 0);
        entry.restFrames = 0;
        entry.state = 'falling';
        keepInside(entry, true);
      }
      while (entries.filter(entry => entry.landed).length > 1 && occupiedArea() > areaBudget()) {
        remove(entries.find(entry => entry.landed));
      }
    }
    function clear() {
      for (const entry of [...entries]) remove(entry);
      Engine.clear(engine);
      accumulator = 0;
      collisions = 0;
    }
    function dispose() {
      if (disposed) return;
      clear();
      Events.off(engine, 'collisionStart', onCollision);
      Composite.clear(engine.world, false);
      Engine.clear(engine);
      disposed = true;
    }
    return {
      emit,
      step,
      resize,
      clear,
      dispose,
      engine,
      getEntries: () => entries,
      getState: () => ({
        width: w,
        height: h,
        floorY: floorY(),
        count: entries.length,
        collisions,
        maxWords: limit,
        areaBudget: areaBudget(),
        occupiedArea: occupiedArea()
      })
    };
  }
  return {
    WORD_RAIN_LIMIT,
    WORD_RAIN_STEP_MS,
    createWordRainWorld
  };
})();

// Author module: word-rain.jsx
const WordRainModule = (() => {
  const React = Library0.default;
  const forwardRef = Library0.forwardRef;
  const useImperativeHandle = Library0.useImperativeHandle;
  const useLayoutEffect = Library0.useLayoutEffect;
  const useRef = Library0.useRef;
  const Matter = Library4.default;
  const createWordRainWorld = WordRainPhysicsModule.createWordRainWorld;
  const WORD_RAIN_LIMIT = WordRainPhysicsModule.WORD_RAIN_LIMIT;
  // Art direction: retain the scene's rounded DynaPuff lettering, dark plum ink and
  // coral shadow. The invisible rectangular bodies supply weight; no box artwork.
  // Parent owns microphone state, emission cadence and clearing on leave/replay.
  const WordRain = forwardRef(function WordRain({
    maxWords = WORD_RAIN_LIMIT,
    className = '',
    style
  }, ref) {
    const hostRef = useRef(null),
      worldRef = useRef(null),
      paintRef = useRef(() => {});
    useImperativeHandle(ref, () => ({
      emit(options = {}) {
        const entry = worldRef.current?.emit(options);
        paintRef.current();
        return entry?.id || null;
      },
      clear() {
        worldRef.current?.clear();
        paintRef.current();
      }
    }), []);
    useLayoutEffect(() => {
      const host = hostRef.current;
      if (!host) return;
      const documentObject = host.ownerDocument;
      const canvas = documentObject.createElement('canvas'),
        context = canvas.getContext('2d');
      const measureText = size => {
        if (!context) return size * 3.4;
        context.font = `600 ${size}px DynaPuff`;
        return context.measureText("うわーっ！").width;
      };
      const bounds = host.getBoundingClientRect();
      const world = createWordRainWorld({
        Matter,
        width: bounds.width || 330,
        height: bounds.height || 350,
        maxWords,
        measureText
      });
      worldRef.current = world;
      const nodes = new Map();
      const paint = () => {
        const entries = world.getEntries(),
          ids = new Set(entries.map(entry => entry.id));
        for (const [id, node] of nodes) if (!ids.has(id)) {
          node.remove();
          nodes.delete(id);
        }
        for (const entry of entries) {
          let node = nodes.get(entry.id);
          if (!node) {
            node = documentObject.createElement('div');
            node.className = 'rage-word';
            node.dataset.source = 'live';
            node.dataset.wordId = entry.id;
            node.textContent = "うわーっ！";
            Object.assign(node.style, {
              position: 'absolute',
              left: '0px',
              top: '0px',
              pointerEvents: 'none',
              margin: '0',
              padding: '0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxSizing: 'border-box',
              background: 'transparent',
              border: '0',
              color: 'var(--ink)',
              fontFamily: "DynaPuff, 'PingFang SC', system-ui, sans-serif",
              fontWeight: '600',
              lineHeight: '1.15',
              whiteSpace: 'nowrap',
              textShadow: '1px 2px 0 var(--accent),2px 3px 0 var(--accent-deep)',
              transformOrigin: '50% 50%',
              willChange: 'transform'
            });
            host.appendChild(node);
            nodes.set(entry.id, node);
          }
          const {
            body
          } = entry;
          node.style.width = `${entry.width}px`;
          node.style.height = `${entry.height}px`;
          node.style.fontSize = `${entry.size}px`;
          node.style.transform = `translate3d(${body.position.x - entry.width / 2}px,${body.position.y - entry.height / 2}px,0) rotate(${body.angle}rad)`;
          node.style.zIndex = '0'; // State never promotes a word above the character.
          const data = node.dataset;
          data.state = entry.state;
          data.x = body.position.x.toFixed(3);
          data.y = body.position.y.toFixed(3);
          data.vx = body.velocity.x.toFixed(4);
          data.vy = body.velocity.y.toFixed(4);
          data.angle = body.angle.toFixed(5);
          data.bodyWidth = entry.width.toFixed(3);
          data.bodyHeight = entry.height.toFixed(3);
          data.left = entry.bounds.min.x.toFixed(3);
          data.right = entry.bounds.max.x.toFixed(3);
          data.top = entry.bounds.min.y.toFixed(3);
          data.bottom = entry.bounds.max.y.toFixed(3);
        }
        const state = world.getState();
        host.dataset.wordCount = String(state.count);
        host.dataset.collisions = String(state.collisions);
        host.dataset.floorY = String(state.floorY);
        host.dataset.worldWidth = String(state.width);
        host.dataset.worldHeight = String(state.height);
        host.dataset.areaBudget = state.areaBudget.toFixed(3);
        host.dataset.occupiedArea = state.occupiedArea.toFixed(3);
      };
      paintRef.current = paint;
      const resize = (width, height) => {
        if (width > 0 && height > 0) {
          world.resize(width, height);
          paint();
        }
      };
      const observer = new ResizeObserver(([entry]) => resize(entry.contentRect.width, entry.contentRect.height));
      observer.observe(host);
      let raf,
        previous = performance.now(),
        disposed = false;
      const frame = now => {
        if (disposed) return;
        const elapsed = now - previous;
        previous = now;
        if (!documentObject.hidden) world.step(elapsed);
        paint();
        raf = requestAnimationFrame(frame);
      };
      paint();
      raf = requestAnimationFrame(frame);
      return () => {
        disposed = true;
        cancelAnimationFrame(raf);
        observer.disconnect();
        world.dispose();
        for (const node of nodes.values()) node.remove();
        nodes.clear();
        if (worldRef.current === world) worldRef.current = null;
        paintRef.current = () => {};
      };
    }, [maxWords]);
    return <div ref={hostRef} className={`word-rain ${className}`.trim()} aria-hidden="true" style={{
      ...style,
      position: 'absolute',
      inset: 0,
      overflow: 'hidden',
      pointerEvents: 'none',
      zIndex: 1,
      isolation: 'isolate'
    }} />;
  });
  const DefaultExport = WordRain;
  return {
    WordRain,
    default: DefaultExport
  };
})();

// Author module: sustained-intensity.mjs
const SustainedIntensityModule = (() => {
  // A visual envelope for an already-confirmed live voice. It does not detect
  // speech, start rounds, score, request permissions, or synthesize microphone RMS.
  const SUSTAINED_ONSET_MS = 700;
  const SUSTAINED_FULL_MS = 2000;
  const SUSTAINED_RELEASE_MS = 500;
  const SUSTAINED_RELEASE_HOLD_MS = 80;
  const SUSTAINED_RMS_FLOOR = 0.06;
  const SUSTAINED_THRESHOLD_MULTIPLIER = 4;
  const SUSTAINED_MAX_FRAME_MS = 50;
  const SUSTAINED_RMS_SMOOTH_MS = 45;
  const SUSTAINED_AMOUNT_SMOOTH_MS = 60;
  const SUSTAINED_HYSTERESIS_RATIO = 0.9;
  const SUSTAINED_VOLUME_SATURATION = 1.8;
  const clamp01 = value => Math.max(0, Math.min(1, value));
  const smoothstep = value => {
    const t = clamp01(value);
    return t * t * (3 - 2 * t);
  };
  function createSustainedIntensity() {
    let amount = 0;
    let highMs = 0;
    let lowMs = 0;
    let releaseFrom = 0;
    let releasing = false;
    let previousThreshold = null;
    let smoothedRms = 0;
    let highLatch = false;
    let qualified = false;
    function state(high = false, highThreshold = SUSTAINED_RMS_FLOOR) {
      return {
        amount,
        highMs,
        high,
        highThreshold,
        releasing,
        smoothedRms
      };
    }
    function reset() {
      amount = 0;
      highMs = 0;
      lowMs = 0;
      releaseFrom = 0;
      releasing = false;
      previousThreshold = null;
      smoothedRms = 0;
      highLatch = false;
      qualified = false;
      return state();
    }
    function update(rms, threshold, dtMs, {
      usable = false,
      voiceActive = false
    } = {}) {
      // Lost permission/context/track visibility bypasses the cosmetic release.
      // Missing or invalid samples cannot keep a previous animation alive.
      if (usable !== true || !Number.isFinite(rms) || rms < 0) return reset();
      const voiceThreshold = Number.isFinite(threshold) && threshold > 0 ? threshold : 0.012;
      const highThreshold = Math.max(SUSTAINED_RMS_FLOOR, voiceThreshold * SUSTAINED_THRESHOLD_MULTIPLIER);
      if (previousThreshold !== null && previousThreshold !== highThreshold) reset();
      previousThreshold = highThreshold;
      const elapsed = Number.isFinite(dtMs) ? Math.max(0, dtMs) : 0;
      const observedMs = Math.min(SUSTAINED_MAX_FRAME_MS, elapsed);
      const volume = Math.min(1, rms);
      smoothedRms += (volume - smoothedRms) * (1 - Math.exp(-observedMs / SUSTAINED_RMS_SMOOTH_MS));
      const lowerThreshold = highThreshold * SUSTAINED_HYSTERESIS_RATIO;
      // Narrow hysteresis preserves a sustained voice through small volume dips.
      // A truly low raw sample breaks initial qualification immediately, so an
      // impact's filter tail cannot finish the required continuous dwell.
      const high = voiceActive === true && volume > lowerThreshold && (smoothedRms > highThreshold || highLatch && smoothedRms > lowerThreshold);
      highLatch = high;
      if (high) {
        // One late RAF cannot count as seconds of observed sustained sound.
        highMs = Math.min(SUSTAINED_FULL_MS, highMs + observedMs);
        qualified ||= highMs >= SUSTAINED_ONSET_MS;
        releasing = false;
        lowMs = 0;
        releaseFrom = 0;
        const durationAmount = smoothstep((highMs - SUSTAINED_ONSET_MS) / (SUSTAINED_FULL_MS - SUSTAINED_ONSET_MS));
        // Moderate volume saturation: louder input earns neither a larger visual
        // cap nor faster qualification. A 60ms approach prevents recovery jumps.
        const volumeAmount = clamp01(smoothedRms / (highThreshold * SUSTAINED_VOLUME_SATURATION));
        const target = durationAmount * volumeAmount;
        amount += (target - amount) * (1 - Math.exp(-observedMs / SUSTAINED_AMOUNT_SMOOTH_MS));
        if (Math.abs(target - amount) < 1e-7) amount = target;
      } else {
        if (!qualified) {
          // Disconnected short bursts never add up to the initial 700ms dwell.
          highMs = 0;
          amount = 0;
        } else {
          if (lowMs === 0) releaseFrom = amount;
          lowMs = Math.min(SUSTAINED_RELEASE_HOLD_MS + SUSTAINED_RELEASE_MS, lowMs + elapsed);
          const releaseMs = Math.max(0, lowMs - SUSTAINED_RELEASE_HOLD_MS);
          releasing = releaseMs > 0 && amount > 0;
          amount = releaseFrom * (1 - smoothstep(releaseMs / SUSTAINED_RELEASE_MS));
          if (releaseMs >= SUSTAINED_RELEASE_MS) {
            amount = 0;
            highMs = 0;
            lowMs = 0;
            releasing = false;
            releaseFrom = 0;
            qualified = false;
          }
        }
      }
      return state(high, highThreshold);
    }
    return {
      update,
      reset
    };
  }
  return {
    SUSTAINED_ONSET_MS,
    SUSTAINED_FULL_MS,
    SUSTAINED_RELEASE_MS,
    SUSTAINED_RELEASE_HOLD_MS,
    SUSTAINED_RMS_FLOOR,
    SUSTAINED_THRESHOLD_MULTIPLIER,
    SUSTAINED_MAX_FRAME_MS,
    SUSTAINED_RMS_SMOOTH_MS,
    SUSTAINED_AMOUNT_SMOOTH_MS,
    SUSTAINED_HYSTERESIS_RATIO,
    SUSTAINED_VOLUME_SATURATION,
    createSustainedIntensity
  };
})();

// Author module: intro-audio.mjs
const IntroAudioModule = (() => {
  // A small, dry cartoon voice. No recordings, reverb, background loop or microphone input.
  const INTRO_TIMING = Object.freeze({
    demoMs: 2200,
    yourTurnVisibleMs: 1450,
    handoffMs: 1700,
    quietBeforeCaptureMs: 350,
    voiceWindows: [[100, 880], [1070, 1890]],
    wordCues: [280, 1250]
  });
  function createIntroAudio(context) {
    const voices = new Set();
    let active = false,
      muted = false,
      captureBlocked = false,
      previousMs = -1;
    let playedWindows = new Set(),
      lastAudibleEnd = -Infinity,
      reason = 'idle';
    let starts = 0;
    function cancelVoices() {
      const now = context.currentTime;
      if (voices.size) lastAudibleEnd = Math.min(lastAudibleEnd, now);
      for (const voice of [...voices]) {
        voice.output.gain.cancelScheduledValues(now);
        voice.output.gain.setValueAtTime(0, now);
        for (const source of voice.sources) {
          try {
            source.stop(now);
          } catch {}
        }
        voice.clean();
      }
    }
    function makeVoice(kind, duration, variant = 0) {
      if (!active || muted || captureBlocked || context.state !== 'running' || duration < .08) return false;
      const at = context.currentTime,
        end = at + duration;
      const output = context.createGain(),
        filter = context.createBiquadFilter();
      output.gain.setValueAtTime(0, at);
      output.gain.linearRampToValueAtTime(kind === 'voice' ? .20 : .18, at + .014);
      output.gain.setValueAtTime(kind === 'voice' ? .20 : .18, Math.max(at + .015, end - .065));
      output.gain.linearRampToValueAtTime(0, end);
      filter.type = 'lowpass';
      filter.frequency.value = kind === 'voice' ? 2400 : 1500;
      filter.Q.value = .55;
      filter.connect(output);
      output.connect(context.destination);
      const sources = [],
        nodes = [filter, output];
      const oscillator = context.createOscillator();
      sources.push(oscillator);
      nodes.push(oscillator);
      if (kind === 'voice') {
        // Low, elastic vowel with a rounded attack; formants provide the "aa" quality.
        oscillator.type = 'sawtooth';
        const pitch = variant ? 166 : 148;
        oscillator.frequency.setValueAtTime(pitch, at);
        oscillator.frequency.exponentialRampToValueAtTime(pitch * 1.22, at + duration * .32);
        oscillator.frequency.exponentialRampToValueAtTime(pitch * .90, end);
        for (const [frequency, weight, q] of [[710, .8, 4], [1120, .42, 4.5], [2200, .10, 3]]) {
          const formant = context.createBiquadFilter(),
            gain = context.createGain();
          formant.type = 'bandpass';
          formant.frequency.value = frequency;
          formant.Q.value = q;
          gain.gain.value = weight;
          oscillator.connect(formant);
          formant.connect(gain);
          gain.connect(filter);
          nodes.push(formant, gain);
        }
        const wobble = context.createOscillator(),
          depth = context.createGain();
        wobble.frequency.value = 11;
        depth.gain.value = 6;
        wobble.connect(depth);
        depth.connect(oscillator.frequency);
        sources.push(wobble);
        nodes.push(wobble, depth);
      } else {
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(430 + variant * 35, at);
        oscillator.frequency.exponentialRampToValueAtTime(190, end);
        oscillator.connect(filter);
      }
      const voice = {
        sources,
        output,
        clean() {
          for (const node of nodes) {
            try {
              node.disconnect();
            } catch {}
          }
          voices.delete(voice);
        }
      };
      voices.add(voice);
      oscillator.onended = voice.clean;
      for (const source of sources) {
        source.start(at);
        source.stop(end);
      }
      starts++;
      lastAudibleEnd = Math.max(lastAudibleEnd, end);
      reason = 'playing';
      return true;
    }
    function begin() {
      cancelVoices();
      active = true;
      captureBlocked = false;
      previousMs = -1;
      playedWindows = new Set();
      reason = muted ? 'muted' : 'ready';
    }
    function update(elapsedMs) {
      if (!active) return;
      // Only the current visual instant can make sound. A late gesture never replays missed cues.
      for (let i = 0; i < INTRO_TIMING.voiceWindows.length; i++) {
        const [start, end] = INTRO_TIMING.voiceWindows[i];
        if (elapsedMs >= start && elapsedMs < end && !playedWindows.has(i)) {
          if (makeVoice('voice', (end - elapsedMs) / 1000, i)) playedWindows.add(i);
        }
      }
      INTRO_TIMING.wordCues.forEach((cue, index) => {
        if (previousMs < cue && elapsedMs >= cue && elapsedMs - cue < 80) makeVoice('pop', .095, index);
      });
      previousMs = elapsedMs;
      if (elapsedMs >= INTRO_TIMING.demoMs) stop('finished');
    }
    function stop(nextReason = 'stopped') {
      active = false;
      cancelVoices();
      reason = nextReason;
    }
    function setMuted(value) {
      muted = value;
      if (muted) {
        cancelVoices();
        reason = 'muted';
      }
    }
    function beforeCapture() {
      captureBlocked = true;
      stop('capture');
      // A user mic tap cuts the loop immediately. Keep >=300 ms of silence,
      // with 50 ms headroom for the browser output buffer, before capture.
      return Math.max(0, Math.ceil((lastAudibleEnd - context.currentTime) * 1000 + INTRO_TIMING.quietBeforeCaptureMs));
    }
    function snapshot() {
      return {
        active,
        muted,
        captureBlocked,
        voices: voices.size,
        starts,
        reason,
        context: context.state
      };
    }
    return {
      begin,
      update,
      stop,
      setMuted,
      beforeCapture,
      snapshot
    };
  }
  return {
    INTRO_TIMING,
    createIntroAudio
  };
})();

// Author module: host-start.mjs
const HostStartModule = (() => {
  // Optional game-only adapter. No host UI and no permissions/audio activation.
  const HOST_CHANNEL = 'playable-host';
  const HOST_VERSION = 1;
  function readHostSession(root) {
    try {
      if (root.parent === root || !/^https?:$/.test(root.location.protocol)) return null;
      const params = new URLSearchParams(root.location.search),
        session = params.get('psession');
      if (params.get('phost') !== '1' || !/^[a-f0-9]{32}$/.test(session || '')) return null;
      if (new URL(root.document.referrer).origin !== root.location.origin) return null;
      return {
        session,
        origin: root.location.origin
      };
    } catch {
      return null;
    }
  }
  function installHostStart({
    root,
    config,
    onStart,
    onActivity,
    getPhase = () => 'loading'
  }) {
    if (!config) return () => {};
    let started = false,
      disposed = false;
    const send = type => root.parent.postMessage({
      channel: HOST_CHANNEL,
      version: HOST_VERSION,
      type,
      session: config.session,
      phase: getPhase(),
      ...(onActivity ? {
        capabilities: ['activity-v1']
      } : {})
    }, config.origin);
    const receive = event => {
      const data = event.data;
      if (disposed || event.source !== root.parent || event.origin !== config.origin || !data || typeof data !== 'object' || data.channel !== HOST_CHANNEL || data.version !== HOST_VERSION || data.session !== config.session) return;
      if (data.type === 'init') {
        send('ready');
        return;
      }
      if (data.type === 'activity' && typeof data.active === 'boolean') {
        if (started || !data.active) onActivity?.(data.active);
        return;
      }
      if (data.type !== 'start' || !['tap-to-play', 'original-view'].includes(data.reason)) return;
      if (!started) {
        started = true;
        onStart();
      }
      send('started');
    };
    root.addEventListener('message', receive);
    send('ready');
    return () => {
      disposed = true;
      root.removeEventListener('message', receive);
    };
  }
  return {
    HOST_CHANNEL,
    HOST_VERSION,
    readHostSession,
    installHostStart
  };
})();

// Author module: mic-input.mjs
const MicInputModule = (() => {
  const MIC_RESUME_TIMEOUT_MS = 1500;
  const AUDIO_CONSTRAINTS = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true
  };

  // Dependency injection is for signal/lifecycle tests; the default instance below
  // uses the real browser only when the player handoff or a retry calls startMic.
  function createMicInput({
    navigatorObject = globalThis.navigator,
    documentObject = globalThis.document,
    AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext,
    setTimer = globalThis.setTimeout,
    clearTimer = globalThis.clearTimeout,
    resumeTimeoutMs = MIC_RESUME_TIMEOUT_MS
  } = {}) {
    let generation = 0;
    let current = null;
    let rms = 0;
    let peak = 0;
    let error = null;
    const clearMetrics = () => {
      rms = 0;
      peak = 0;
    };
    const message = value => value?.name && value?.message ? `${value.name}: ${value.message}` : String(value?.message || value || "マイクが使えません");
    const tracks = stream => stream?.getAudioTracks?.() || stream?.getTracks?.() || [];
    const stopTracks = stream => {
      for (const track of stream?.getTracks?.() || []) {
        try {
          track.stop();
        } catch {}
      }
    };
    const isCurrent = session => current === session && !session.disposed && session.generation === generation;
    const trackInfo = session => {
      const audioTracks = tracks(session?.stream);
      const track = audioTracks.find(item => item.readyState === 'live') || audioTracks[0];
      return {
        streamActive: Boolean(session?.stream && session.stream.active !== false && track?.readyState === 'live'),
        trackState: track?.readyState || 'none',
        muted: Boolean(track?.muted)
      };
    };
    function stopMic() {
      generation++;
      const session = current;
      current = null;
      clearMetrics();
      error = null;
      if (!session) return;
      session.disposed = true;
      session.resolveCancelled();
      for (const cancel of [...session.cancellers]) cancel();
      for (const cleanup of session.cleanups) cleanup();
      try {
        session.source?.disconnect();
      } catch {}
      try {
        session.analyser?.disconnect();
      } catch {}
      stopTracks(session.stream);
      try {
        Promise.resolve(session.context?.close()).catch(() => {});
      } catch {}
    }
    function visibleCurrent(session) {
      if (!isCurrent(session)) return false;
      if (documentObject?.hidden) {
        stopMic();
        return false;
      }
      return true;
    }
    function listen(session, target, type, listener) {
      target?.addEventListener?.(type, listener);
      session.cleanups.push(() => target?.removeEventListener?.(type, listener));
    }

    // Invoke resume synchronously, including on a second explicit gesture while an
    // earlier resume is pending. A timeout does not discard an authorized stream.
    function beginResume(session) {
      const context = session.context;
      if (session.resumeWait) {
        const wait = session.resumeWait;
        try {
          Promise.resolve(context.resume()).then(() => wait.check(), reason => {
            if (isCurrent(session) && session.resumeWait === wait && context.state !== 'running') error = message(reason);
          });
        } catch (reason) {
          if (isCurrent(session)) error = message(reason);
        }
        return wait.promise;
      }
      let resolve;
      let done = false;
      let timer;
      const promise = new Promise(complete => {
        resolve = complete;
      });
      const finish = (running, reason) => {
        if (done) return;
        done = true;
        if (timer !== undefined) clearTimer(timer);
        context.removeEventListener?.('statechange', check);
        session.cancellers.delete(cancel);
        if (session.resumeWait?.promise === promise) session.resumeWait = null;
        if (isCurrent(session) && reason) error = reason;
        resolve(Boolean(running && isCurrent(session)));
      };
      const check = () => {
        if (!isCurrent(session)) finish(false);else if (context.state === 'running') finish(true);else if (context.state === 'closed') finish(false, 'AudioContext closed');
      };
      const cancel = () => finish(false);
      session.resumeWait = {
        promise,
        check
      };
      session.cancellers.add(cancel);
      context.addEventListener?.('statechange', check);
      timer = setTimer(() => finish(false, 'AudioContext resume timed out'), resumeTimeoutMs);
      try {
        // This call must remain before the first await in startMic/resumeMic.
        const resumed = context.resume();
        check();
        Promise.resolve(resumed).then(() => {
          if (context.state === 'running') finish(true);else finish(false, `AudioContext ${context.state || 'suspended'}`);
        }, reason => finish(false, message(reason)));
      } catch (reason) {
        finish(false, message(reason));
      }
      return promise;
    }
    function attachStream(session, stream) {
      session.stream = stream;
      const ended = () => {
        if (!isCurrent(session)) return;
        clearMetrics();
        if (!trackInfo(session).streamActive) error = 'Microphone track ended';
      };
      const muted = () => {
        if (!isCurrent(session)) return;
        clearMetrics();
      };
      for (const track of tracks(stream)) {
        listen(session, track, 'ended', ended);
        listen(session, track, 'mute', muted);
        listen(session, track, 'unmute', muted);
      }
      session.source = session.context.createMediaStreamSource(stream);
      session.analyser = session.context.createAnalyser();
      session.analyser.fftSize = 1024;
      session.buffer = new Float32Array(session.analyser.fftSize);
      // Analysis only: microphone audio is never connected to an output speaker.
      session.source.connect(session.analyser);
    }
    async function completeStart(session, mediaOutcome, resumePromise) {
      const outcome = await Promise.race([mediaOutcome, session.cancelled.then(() => ({
        kind: 'cancelled'
      }))]);
      if (!visibleCurrent(session) || outcome.kind === 'cancelled') return 'cancelled';
      if (outcome.kind === 'error') {
        const reason = message(outcome.error);
        stopMic();
        error = reason;
        return 'denied';
      }
      try {
        attachStream(session, outcome.stream);
      } catch (reason) {
        const failure = message(reason);
        stopMic();
        error = failure;
        return 'denied';
      }
      await resumePromise;
      if (!visibleCurrent(session)) return 'cancelled';
      if (!trackInfo(session).streamActive) {
        stopMic();
        error = 'Microphone track ended';
        return 'cancelled';
      }
      if (session.context.state === 'running') {
        error = null;
        return 'granted';
      }
      clearMetrics();
      error ||= `AudioContext ${session.context.state || 'suspended'}`;
      return 'suspended';
    }
    function startMic() {
      if (documentObject?.hidden) {
        stopMic();
        return Promise.resolve('cancelled');
      }
      if (current?.startPromise) return current.startPromise;
      if (current && trackInfo(current).streamActive && current.context.state !== 'closed') {
        return resumeMic().then(status => status === 'pending' ? 'cancelled' : status);
      }
      stopMic();
      let context;
      try {
        if (typeof AudioContextClass !== 'function') throw new Error('AudioContext unavailable');
        context = new AudioContextClass();
      } catch (reason) {
        error = message(reason);
        return Promise.resolve('denied');
      }
      let resolveCancelled;
      const session = {
        generation,
        context,
        disposed: false,
        stream: null,
        source: null,
        analyser: null,
        buffer: null,
        cleanups: [],
        cancellers: new Set(),
        resumeWait: null,
        startPromise: null,
        cancelled: new Promise(resolve => {
          resolveCancelled = resolve;
        }),
        resolveCancelled: () => resolveCancelled()
      };
      current = session;
      listen(session, documentObject, 'visibilitychange', () => {
        if (documentObject?.hidden && isCurrent(session)) stopMic();
      });
      listen(session, context, 'statechange', () => {
        if (isCurrent(session) && context.state !== 'running') clearMetrics();
      });
      const resumePromise = beginResume(session);
      let request;
      try {
        if (typeof navigatorObject?.mediaDevices?.getUserMedia !== 'function') throw new Error('getUserMedia unavailable');
        // Keep the production W3C call statically visible to the platform capability scanner.
        request = navigatorObject === globalThis.navigator ? globalThis.navigator.mediaDevices.getUserMedia({
          audio: {
            ...AUDIO_CONSTRAINTS
          }
        }) : navigatorObject.mediaDevices.getUserMedia({
          audio: {
            ...AUDIO_CONSTRAINTS
          }
        });
      } catch (reason) {
        request = Promise.reject(reason);
      }
      // This continuation owns any late stream, even after the public call already
      // returned cancelled. It may stop that old stream but never a newer session.
      const mediaOutcome = Promise.resolve(request).then(stream => {
        if (!visibleCurrent(session)) {
          stopTracks(stream);
          return {
            kind: 'cancelled'
          };
        }
        // Own the stream immediately, before completeStart's next microtask, so
        // stopMic cannot miss an authorized stream awaiting graph attachment.
        session.stream = stream;
        return {
          kind: 'stream',
          stream
        };
      }, reason => ({
        kind: 'error',
        error: reason
      }));
      const operation = completeStart(session, mediaOutcome, resumePromise);
      session.startPromise = operation;
      operation.then(() => {
        if (session.startPromise === operation) session.startPromise = null;
      });
      return operation;
    }
    function resumeMic() {
      const session = current;
      if (!session || !visibleCurrent(session) || !trackInfo(session).streamActive) return Promise.resolve('pending');
      if (session.context.state === 'running') {
        return Promise.resolve().then(() => {
          if (!visibleCurrent(session) || !trackInfo(session).streamActive) return 'pending';
          if (session.context.state !== 'running') return 'suspended';
          error = null;
          return 'granted';
        });
      }
      if (session.context.state === 'closed') return Promise.resolve('pending');
      const resumed = beginResume(session);
      return resumed.then(() => {
        if (!visibleCurrent(session) || !trackInfo(session).streamActive) return 'pending';
        if (session.context.state === 'running') {
          error = null;
          return 'granted';
        }
        clearMetrics();
        return 'suspended';
      });
    }
    function getMicVolume() {
      const session = current;
      const info = trackInfo(session);
      if (!session || documentObject?.hidden || session.context.state !== 'running' || !info.streamActive || info.muted || !session.analyser) {
        clearMetrics();
        return 0;
      }
      try {
        session.analyser.getFloatTimeDomainData(session.buffer);
        let sum = 0;
        let maximum = 0;
        for (const sample of session.buffer) {
          if (!Number.isFinite(sample)) throw new Error('Invalid microphone samples');
          sum += sample * sample;
          maximum = Math.max(maximum, Math.abs(sample));
        }
        rms = Math.sqrt(sum / session.buffer.length);
        peak = maximum;
        return rms;
      } catch (reason) {
        error = message(reason);
        clearMetrics();
        return 0;
      }
    }
    function getMicState() {
      const info = trackInfo(current);
      const context = current?.context?.state || 'none';
      if (context !== 'running' || !info.streamActive || info.muted || documentObject?.hidden) clearMetrics();
      return {
        context,
        ...info,
        rms,
        peak,
        error
      };
    }
    async function readMicPermission() {
      try {
        if (typeof navigatorObject?.permissions?.query !== 'function') return 'unknown';
        const permission = await navigatorObject.permissions.query({
          name: 'microphone'
        });
        return ['granted', 'denied', 'prompt'].includes(permission?.state) ? permission.state : 'unknown';
      } catch {
        return 'unknown';
      }
    }
    return {
      startMic,
      stopMic,
      getMicVolume,
      getMicState,
      resumeMic,
      readMicPermission
    };
  }
  const defaultInput = createMicInput();
  const startMic = defaultInput.startMic;
  const stopMic = defaultInput.stopMic;
  const getMicVolume = defaultInput.getMicVolume;
  const getMicState = defaultInput.getMicState;
  const resumeMic = defaultInput.resumeMic;
  const readMicPermission = defaultInput.readMicPermission;
  return {
    MIC_RESUME_TIMEOUT_MS,
    createMicInput,
    startMic,
    stopMic,
    getMicVolume,
    getMicState,
    resumeMic,
    readMicPermission
  };
})();

// Author module: App.jsx
const AppModule = (() => {
  const React = Library0.default;
  const useState = Library0.useState;
  const useEffect = Library0.useEffect;
  const useRef = Library0.useRef;
  const createRoot = Library1.createRoot;
  const motion = Library2.motion;
  const Tone = Library3;
  const createShoutHaptics = ShoutHapticsModule.createShoutHaptics;
  const createVoiceGate = VoiceGateModule.createVoiceGate;
  const Character = CharacterRigModule.Character;
  const applyRig = CharacterRigModule.applyRig;
  const rigPose = CharacterRigModule.rigPose;
  const RIG_RESET = CharacterRigModule.RIG_RESET;
  const WordRain = WordRainModule.WordRain;
  const createSustainedIntensity = SustainedIntensityModule.createSustainedIntensity;
  const createIntroAudio = IntroAudioModule.createIntroAudio;
  const INTRO_TIMING = IntroAudioModule.INTRO_TIMING;
  const readHostSession = HostStartModule.readHostSession;
  const installHostStart = HostStartModule.installHostStart;
  const startMic = MicInputModule.startMic;
  const stopMic = MicInputModule.stopMic;
  const getMicVolume = MicInputModule.getMicVolume;
  const getMicState = MicInputModule.getMicState;
  const resumeMic = MicInputModule.resumeMic;
  const readMicPermission = MicInputModule.readMicPermission;
  /*! Bundled font: Poppins
  Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins)
  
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
  /*! Bundled font: PatrickHandSC
  Copyright 2012 The Patrick Hand Authors (mail@patrickwagesreiter.at)
  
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
  // V4: the short character demonstration has its own timeline, never microphone data.

  const DEFAULT_TEXTS = {
    "GAME_TITLE": "叫んでスッキリ！",
    "BTN_RESTART": "もう一度",
    "TXT_SCORE": "発散した怒り：",
    "LVL_1": "穏やか",
    "LVL_2": "怒り",
    "LVL_3": "怒り爆発",
    "TXT_RATING": "あなたの怒りレベル",
    "TXT_YOUR_TURN": "次はあなたの番！",
    "BTN_RETRY": "再試行",
    "BTN_RESUME": "再開",
    "BTN_FALLBACK": "長押しで叫ぶ",
    "TXT_MIC_UNAVAILABLE": "マイクが使えません",
    "TXT_MIC_PAUSED": "マイクを一時停止中",
    "ARIA_WAIT_MIC": "マイクの許可を待っています",
    "ARIA_OFF_MIC": "マイクをオフにする",
    "ARIA_RETRY_MIC": "マイクの接続を再試行",
    "ARIA_RESUME_MIC": "マイクを再開",
    "ARIA_USE_MIC": "マイクを使う",
    "ARIA_DEMO_VOLUME": "デモ中はマイク入力を一時停止します",
    "ARIA_MIC_VOLUME": "マイクの音量",
    "ARIA_MIC_INACTIVE": "マイクはオフです",
    "ARIA_START": "ゲームを始める",
    "ARIA_SCENE": "叫ぶ場面",
    "ARIA_RESTING": "落ち着いた表情",
    "ARIA_SHOUTING": "叫んでいる表情"
  };
  const DEFAULT_ASSETS = {
    "CHAR_FACE": "./assets/frizz-two-states.png",
    "CHAR_SHOUT": "./assets/frizz-simple-shout.png"
  };
  const ART_STYLES = "@font-face{font-family:PosterHand;src:url('./assets/fonts/PatrickHandSC-Regular.ttf') format('truetype');font-weight:400 700;font-display:block}\n@font-face{font-family:DynaPuff;src:url('./assets/fonts/PatrickHandSC-Regular.ttf') format('truetype');font-weight:600;font-display:block}\n:root{--scene:#bedccc;--paper:#fcf4df;--ink:#581623;--accent:#e6b444;--accent-deep:#cdb3d7;--label:#e6b444}\nhtml,body,html[data-embedded],html[data-embedded] body{background:var(--scene)!important}\nbutton:focus-visible{outline:2px solid var(--ink);outline-offset:4px}\n.game-shell{isolation:isolate}\n.game-header{padding-bottom:3px}\n.game-title{font:700 24px/1.2 PosterHand,'PingFang SC',system-ui,sans-serif;letter-spacing:.5px;background:var(--paper);border:1.5px solid var(--ink);border-radius:2px 0 3px 1px;padding:4px 13px;margin:0;transform:rotate(-1.2deg);box-shadow:2px 2px 0 var(--ink)}\n.score,.score span,.timer,.your-turn,.mic-button:not([aria-pressed=true]){color:var(--ink)}\n.score,.score span,.timer{font-family:PosterHand,'PingFang SC',system-ui,sans-serif}\n.score span,.timer{font-weight:700;letter-spacing:.4px}\n.score{font-size:18px}.score span,.timer{font-size:28px}\n.your-turn{font:700 24px/1.2 PosterHand,'PingFang SC',system-ui,sans-serif;top:0;z-index:7}\n.volume-track{height:9px;background:var(--paper);border:1.5px solid var(--ink);border-radius:2px;transform:rotate(-.7deg)}\n.volume-fill{background:var(--ink);border-radius:0}\n.mic-button{font-family:PosterHand,'PingFang SC',system-ui,sans-serif}\n.mic-controls{position:relative;background:var(--label);padding:0 16px 0 10px;border:1.5px solid var(--ink);border-radius:3px 1px 5px 2px;box-shadow:2px 2px 0 var(--ink);height:48px;transform:rotate(.5deg)}\n.mic-button,.mic-button[aria-pressed=true]{color:var(--ink)}\n.game-footer{padding-top:24px}\n.editorial-character{width:calc(var(--rig-size,280px)*1.03);aspect-ratio:3/4;bottom:2%}\n.editorial-pose{position:absolute;inset:0;overflow:hidden}\n.editorial-pose img{display:block;position:absolute;width:200%;height:100%;left:0;top:0;max-width:none;pointer-events:none}\n.editorial-shout img{left:-100%}\n.editorial-rest{opacity:calc(1 - var(--mouth));transform:translateX(-10%)}\n.editorial-shout{opacity:var(--mouth);transform:translateX(10%)}\n.frizz-character .rig-motion{transform:none;will-change:auto}\n.hair-canvas{position:absolute;display:block;left:-45%;top:-26%;width:190%;height:134%;opacity:0;pointer-events:none}\n.hair-ready .hair-canvas{opacity:1}.hair-ready .editorial-pose{visibility:hidden}\n.arena .frizz-character{max-width:78%}\n.rage-word{font-family:PosterHand,DynaPuff,sans-serif!important}\n.result{min-height:0}\n.result h2{font:700 24px/1.2 PosterHand,'PingFang SC',system-ui,sans-serif}\n.result-rating{font:700 28px/1.2 PosterHand,'PingFang SC',system-ui,sans-serif;margin:12px 0 0}\n.result-character{height:clamp(120px,calc(100dvh - 330px),245px);flex:none}\n.result-character .frizz-character{width:clamp(90px,calc((100dvh - 330px)*.75),175px)}\n.result-score{font:700 28px/1.2 PosterHand,'PingFang SC',system-ui,sans-serif;margin:12px 0 20px}\n.result .replay{flex:none;background:var(--ink);color:var(--paper);border:1.5px solid var(--ink);border-radius:3px 1px 4px 0;box-shadow:2px 3px 0 #58162340;padding:10px 22px;font:700 26px/30.8px PosterHand,'PingFang SC',system-ui,sans-serif;transform:rotate(-.5deg)}\n\n.game-footer{padding-bottom:calc(54px + env(safe-area-inset-bottom,0px))}.result{padding-bottom:54px}\n\n/* Keep the approved composition stable across demo and live play. */\n.game-shell[data-phase=demo] .game-footer{visibility:hidden;pointer-events:none}\n\n.fallback-button{display:block;margin:12px auto 0;min-height:44px;padding:8px 18px;background:var(--ink);color:var(--paper);border:0;border-radius:3px;font:700 18px/1.2 PosterHand,system-ui;touch-action:none;cursor:pointer}.fallback-button:active{transform:translateY(1px)}\n.game-title{max-width:100%;overflow-wrap:anywhere}.title-row{min-height:44px;height:auto}.arena[role=button]{cursor:pointer}\n";
  // --- 配置拍平工具 ---
  function flattenConfig(raw) {
    const c = {
      ...DEFAULT_TEXTS,
      ...DEFAULT_ASSETS,
      LANGUAGE: raw.playable?.content_locale || 'en'
    };
    (raw.tweaks || []).forEach(t => {
      c[t.id] = t.value;
    });
    (raw.texts || []).forEach(t => {
      c[t.id] = t.value;
    });
    (raw.images || []).forEach(im => {
      c[im.id] = im.path;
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
  const safeTime = audioObj => {
    const now = Tone.now();
    const last = audioObj.lastTime || 0;
    const t = now > last ? now : last + 0.001;
    audioObj.lastTime = t;
    return t;
  };

  // --- 样式注入 ---
  const GlobalStyle = () => <style>{`
@font-face{font-family:Poppins;src:url('./assets/fonts/poppins/Poppins-Regular.woff2') format('woff2');font-weight:400;font-display:block}
@font-face{font-family:Poppins;src:url('./assets/fonts/poppins/Poppins-Bold.woff2') format('woff2');font-weight:700;font-display:block}
@font-face{font-family:DynaPuff;src:url('./assets/fonts/PatrickHandSC-Regular.ttf') format('truetype');font-weight:600;font-display:block}
:root{--font-display:Poppins,'PingFang SC',system-ui,sans-serif;--font-body:var(--font-display);--ink:#17141e;--accent:#ff6863}
*{box-sizing:border-box}html,body,#root{width:100%;height:100%;margin:0;overflow:hidden;color:var(--ink);font-family:var(--font-body);user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
html{background:#7993ff}body{background:#7993ff}#root{background:transparent}html[data-embedded],html[data-embedded] body{background:transparent}
button{color:inherit}button:focus-visible{outline:2px solid #17141e;outline-offset:3px}
.game-shell{width:min(100%,480px);height:100%;margin:auto;display:flex;flex-direction:column;position:relative}
.game-header{flex:none;padding:calc(30px + env(safe-area-inset-top,0px)) 30px 8px}
.title-row{height:44px;position:relative;display:flex;justify-content:center;align-items:center}
.game-title{font-size:24px;line-height:1.2;font-weight:700;margin:0;text-align:center}
.hud{height:44px;display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:8px}
.hud[aria-hidden=true]{visibility:hidden}
.score{font-size:18px;white-space:nowrap;font-weight:400;color:#17141e}.score span,.timer{font-size:28px;line-height:1.2;font-variant-numeric:tabular-nums;color:#17141e}
.icon-button{display:grid;place-items:center;width:44px;height:44px;flex:none;border:0;background:transparent;cursor:pointer;border-radius:50%;padding:10px;touch-action:manipulation}
.arena{flex:1;min-height:0;position:relative;isolation:isolate;margin:0 30px;touch-action:manipulation}
.shout-character{position:absolute;left:50%;bottom:0%;width:var(--rig-size,280px);aspect-ratio:1/1.32;transform:translateX(-50%);z-index:4;pointer-events:none;--energy:0;--head-x:1;--head-y:1;--head-tilt:0;--lift:0;--body-x:1;--body-y:1;--arm-open:0;--mouth:0;--shadow-x:1;--swell:1;--shake-x:0;--shake-y:0;--shake-tilt:0}
.rig-motion{position:absolute;inset:0;transform-origin:50% 97%;transform:translate(calc(var(--shake-x)*1px),calc(var(--shake-y)*1px)) rotate(calc(var(--shake-tilt)*1deg)) scale(var(--swell));z-index:1;will-change:transform}
.rig-torso{position:absolute;inset:0;transform-origin:50% 97%;transform:translateY(calc(var(--lift)*.75px)) scale(var(--body-x),var(--body-y));z-index:2}
.sprite-window{position:absolute;inset:0;overflow:hidden}.sprite-window img{position:absolute;display:block;max-width:none;pointer-events:none}
.rig-head{position:absolute;width:68%;height:46%;left:16%;bottom:31%;z-index:5;transform-origin:50% 100%;transform:translateY(calc(var(--lift)*1px)) rotate(calc(var(--head-tilt)*1deg)) scale(var(--head-x),var(--head-y));will-change:transform}
.face-rest{opacity:calc(1 - var(--mouth))}.face-shout{opacity:var(--mouth)}
.rig-body{position:absolute;left:24%;bottom:3%;width:52%;height:35%;z-index:2}
.rig-arm{position:absolute;z-index:3;will-change:transform}
.rig-arm-left{left:6%;top:61%;width:36%;height:23%;transform-origin:94% 10%;transform:rotate(calc(-8deg - var(--arm-open)*7deg));z-index:3}
.rig-arm-right{left:58.68%;top:49.6%;width:29%;height:26%;transform-origin:8% 90%;transform:rotate(calc(20deg - var(--arm-open)*25deg));z-index:1}

.rig-shadow{position:absolute;left:16%;bottom:1%;width:68%;height:8%;border-radius:50%;background:#26386520;transform:scaleX(var(--shadow-x));z-index:0;opacity:calc(1 - var(--energy)*.18)}
.game-footer{flex:none;padding:12px 30px calc(50px + env(safe-area-inset-bottom,0px))}
.mic-controls{height:66px;display:flex;align-items:center;justify-content:center;gap:10px;margin:0 auto;width:max-content;max-width:100%}
.mic-button{display:flex;align-items:center;justify-content:center;gap:8px;width:auto;min-width:44px;height:44px;padding:10px;border-radius:10px;font:18px/24px var(--font-body);color:var(--ink);background:transparent}
.mic-button svg{width:22px;height:22px;flex:none}.mic-button[aria-pressed=true]{color:var(--ink);background:transparent}.mic-button:not([aria-pressed=true]){color:#292342}.mic-button:disabled{cursor:default;opacity:.55}.mic-button[aria-busy=true] svg{animation:waiting 1.2s ease-in-out infinite}
.mic-button:active:not(:disabled){transform:translateY(1px)}
.volume-track{width:128px;flex:0 1 128px;height:6px;border:0;border-radius:4px;overflow:hidden;background:#17141e24}
.volume-fill{height:100%;width:0;background:var(--accent);border-radius:4px;transition:width 50ms linear}
.replay{min-height:48px;width:100%;padding:12px 22px;font:18px var(--font-display);background:#17141e;color:#fff;border:0;border-radius:30px;cursor:pointer;touch-action:manipulation;box-shadow:inset 0 1px 0 #ffffff26,0 3px 0 #17141e}
.mic-error{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}
@keyframes waiting{50%{opacity:.35}}
.your-turn{position:absolute;left:0;right:0;top:6%;margin:0;text-align:center;font-size:24px;color:#17141e;z-index:7;pointer-events:none}
.word-layer{position:absolute;inset:0;pointer-events:none;z-index:1;isolation:isolate}.word-layer[data-mode=demo]{z-index:1}.word-layer[data-mode=handoff]{visibility:hidden}
.rage-word{position:absolute;left:50%;top:50%;z-index:6;pointer-events:none}
.result{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:30px 30px 50px}.result h2{font-size:24px;font-weight:400;text-align:center;margin:0}.result-rating{font-size:28px;margin:16px 0}.result-score{font-size:28px;margin:16px 0 32px}.result-character{position:relative;width:230px;height:245px}.result-character .shout-character{--rig-size:210px;bottom:0}
@media(prefers-reduced-motion:reduce){.game-shell .mic-button{animation:none!important}}
`}</style>;

  // Demonstration-only mouth cue. Real shouted words use the separate physical rain.
  const Word = ({
    word
  }) => <div className="rage-word" data-source="demo">
  <motion.div initial={{
      x: word.startX,
      y: word.startY,
      opacity: 0,
      scale: .3,
      rotate: word.angle
    }} animate={{
      x: word.dx,
      y: word.dy,
      opacity: 1,
      scale: 1,
      rotate: word.angle
    }} transition={{
      duration: .32,
      ease: [.16, .72, .24, 1]
    }} style={{
      color: 'var(--ink)',
      fontFamily: 'DynaPuff',
      fontSize: word.size,
      fontWeight: 600,
      lineHeight: 1.15,
      whiteSpace: 'nowrap',
      width: word.width,
      textAlign: 'center',
      textShadow: '1px 2px 0 var(--accent),2px 3px 0 var(--accent-deep)'
    }}>うわーっ！</motion.div>
</div>;
  const MicIcon = ({
    active = false,
    waiting = false
  }) => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3" fill={active ? 'currentColor' : 'none'} /><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8" />{!active && !waiting && <path d="M4 4l16 16" />}</svg>;
  const App = () => {
    const [cfg, setCfg] = useState(null),
      [phase, setPhase] = useState('demo');
    // Visibility/pagehide handlers live for the mount; read the current locale config.
    const cfgRef = useRef(cfg);
    cfgRef.current = cfg;
    const phaseRef = useRef(phase);
    phaseRef.current = phase;
    const hostConfig = useRef(readHostSession(window)).current;
    const hostStartPending = useRef(false),
      beginPlayerRef = useRef(null),
      cfgReady = useRef(false);
    const hostActive = useRef(!hostConfig),
      activityRef = useRef(null);
    cfgReady.current = !!cfg;
    useEffect(() => installHostStart({
      root: window,
      config: hostConfig,
      getPhase: () => cfgReady.current ? phaseRef.current : 'loading',
      onStart: () => {
        hostActive.current = true;
        hostStartPending.current = true;
        beginPlayerRef.current?.();
      },
      onActivity: active => activityRef.current?.(active)
    }), []);
    useEffect(() => {
      if (cfg && hostStartPending.current) beginPlayerRef.current?.();
    }, [cfg]);
    const [micStatus, setMicStatus] = useState('pending'),
      [starting, setStarting] = useState(false),
      [micPermission, setMicPermission] = useState('unknown');
    const micStatusRef = useRef(micStatus);
    micStatusRef.current = micStatus;
    const [score, setScore] = useState(0),
      [timeLeft, setTimeLeft] = useState(20);
    const remaining = useRef(20000),
      roundStarted = useRef(false);
    const [demoWords, setDemoWords] = useState([]),
      [blastRings, setBlastRings] = useState([]),
      [handoffVisible, setHandoffVisible] = useState(true);
    const sequence = useRef(0),
      wordSerial = useRef(0),
      lastLiveBurst = useRef(-Infinity);
    const hapticsRef = useRef(null),
      gateRef = useRef(null),
      intensityRef = useRef(null);
    if (!hapticsRef.current) hapticsRef.current = createShoutHaptics();
    if (!gateRef.current) gateRef.current = createVoiceGate();
    if (!intensityRef.current) intensityRef.current = createSustainedIntensity();
    useEffect(() => hapticsRef.current.attach(), []);
    const shellRef = useRef(null),
      arenaRef = useRef(null),
      faceRef = useRef(null),
      volBarRef = useRef(null),
      rainRef = useRef(null);
    const arenaSize = useRef({
      width: 330,
      height: 350
    });
    const hasUserGesture = useRef(false),
      manualInput = useRef(false);
    const reaction = useRef(0),
      startTicket = useRef(0),
      poseTime = useRef(0),
      micBusy = useRef(false);
    const reducedMotion = useRef(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const introAudioRef = useRef(null);
    const introAudio = () => introAudioRef.current;
    const audioReadyRef = useRef(false),
      audioPromiseRef = useRef(null),
      synthRef = useRef(null),
      polyRef = useRef(null);
    const setStage = next => {
      phaseRef.current = next;
      setPhase(next);
    };
    useEffect(() => {
      if (!cfg || phase === 'game_over' || !arenaRef.current) return;
      const ro = new ResizeObserver(([entry]) => {
        arenaSize.current = {
          width: entry.contentRect.width,
          height: entry.contentRect.height
        };
        if (faceRef.current) faceRef.current.style.setProperty('--rig-size', `${Math.min(entry.contentRect.width * .97, entry.contentRect.height * .80 / 1.32, 330)}px`);
      });
      ro.observe(arenaRef.current);
      return () => ro.disconnect();
    }, [cfg, phase === 'game_over']);
    useEffect(() => {
      void readMicPermission().then(setMicPermission);
    }, []);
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
        } catch {}
        const config = flattenConfig(raw);
        document.documentElement.lang = config.LANGUAGE;
        document.title = config.GAME_TITLE;
        const images = [config.CHAR_FACE, config.CHAR_SHOUT, config.CHAR_BODY, config.CHAR_MIC_ARM, config.CHAR_FREE_ARM].filter(Boolean).map(src => new Promise(resolve => {
          const im = new Image();
          im.onload = im.onerror = resolve;
          im.src = src;
          if (im.complete) resolve();
        }));
        await Promise.all([...images, document.fonts.load('24px Poppins').catch(() => {}), document.fonts.load('700 24px Poppins').catch(() => {}), document.fonts.load('20px DynaPuff').catch(() => {})]);
        if (!alive) return;
        remaining.current = (config.GAME_DURATION || 20) * 1000;
        setTimeLeft(config.GAME_DURATION || 20);
        setCfg(config);
      })();
      return () => {
        alive = false;
      };
    }, []);
    const unlockAudio = () => {
      if (audioReadyRef.current) return Tone.start().catch(() => {});
      if (audioPromiseRef.current) {
        void Tone.start().catch(() => {});
        return audioPromiseRef.current;
      }
      audioPromiseRef.current = (async () => {
        try {
          await Tone.start();
          Tone.Destination.mute = false;
          introAudioRef.current = createIntroAudio(Tone.getContext().rawContext);
          if (phaseRef.current === 'demo') introAudioRef.current.begin();
          synthRef.current = new Tone.MembraneSynth({
            envelope: {
              attack: .005,
              decay: .07,
              sustain: 0,
              release: .035
            }
          }).toDestination();
          synthRef.current.volume.value = -10;
          synthRef.current.lastTime = 0;
          polyRef.current = new Tone.PolySynth(Tone.Synth).toDestination();
          polyRef.current.volume.value = -8;
          polyRef.current.lastTime = 0;
          audioReadyRef.current = true;
        } catch {} finally {
          audioPromiseRef.current = null;
        }
      })();
      return audioPromiseRef.current;
    };
    const unlockGesture = event => {
      const native = event.nativeEvent || event;
      if (!native.isTrusted) return;
      hasUserGesture.current = true;
      hapticsRef.current.unlock(native);
      void unlockAudio();
      if (!native.target?.closest?.('.mic-button') && getMicState().streamActive) {
        const ticket = startTicket.current;
        void resumeMic().then(status => {
          const input = getMicState();
          if (status === 'granted' && ticket === startTicket.current && !document.hidden && phaseRef.current !== 'game_over' && input.streamActive && input.context === 'running') {
            setMicStatus(status);
            micStatusRef.current = status;
          }
        });
      }
    };
    const feedbackSound = () => {
      // Do not queue old demo audio across the handoff / microphone boundary.
      if (audioReadyRef.current && synthRef.current && !document.hidden && phaseRef.current === 'playing') {
        try {
          synthRef.current.volume.value = -10;
          synthRef.current.triggerAttackRelease('C2', '16n', safeTime(synthRef.current));
        } catch {}
      }
    };
    const paintIntensity = (state, time) => {
      if (!faceRef.current) return;
      const amount = state.amount,
        limited = reducedMotion.current;
      const swell = 1 + amount * (limited ? .035 : .13);
      const shake = limited ? 0 : amount * 3.5;
      const sx = Math.sin(time * Math.PI * 16 / 1000) * shake;
      const sy = Math.sin(time * Math.PI * 16 / 1000 + .9) * shake * .58;
      const tilt = limited ? 0 : Math.sin(time * Math.PI * 13 / 1000) * amount * .5;
      applyRig(faceRef.current, {
        '--swell': swell,
        '--shake-x': sx,
        '--shake-y': sy,
        '--shake-tilt': tilt
      });
      Object.assign(faceRef.current.dataset, {
        intensity: amount.toFixed(5),
        highMs: String(state.highMs),
        swell: swell.toFixed(5),
        shakeX: sx.toFixed(4),
        shakeY: sy.toFixed(4)
      });
    };
    const resetVisual = (resetIntensity = true) => {
      if (resetIntensity) paintIntensity(intensityRef.current.reset(), 0);
      reaction.current = 0;
      poseTime.current = 0;
      hapticsRef.current.cancel();
      if (synthRef.current) {
        try {
          synthRef.current.volume.value = -Infinity;
          synthRef.current.triggerRelease();
        } catch {}
      }
      if (faceRef.current) {
        applyRig(faceRef.current, RIG_RESET);
        faceRef.current.dataset.state = 'quiet';
        faceRef.current.dataset.poseMs = '0';
        faceRef.current.setAttribute('aria-label', cfgRef.current?.ARIA_RESTING || DEFAULT_TEXTS.ARIA_RESTING);
      }
      if (volBarRef.current) volBarRef.current.style.width = '0%';
    };
    const animateCharacter = (energy, time, dt, mode) => {
      if (energy <= 0) {
        resetVisual();
        return;
      }
      poseTime.current += dt;
      // The gate already observes a voice onset; short real syllables must visibly
      // open the mouth instead of restarting an 85ms preparatory pose every time.
      if (mode === 'live') poseTime.current = Math.max(poseTime.current, 215);
      reaction.current += (energy - reaction.current) * (1 - Math.exp(-dt / 35));
      const v = reaction.current;
      if (faceRef.current) {
        applyRig(faceRef.current, rigPose(v, poseTime.current, time, reducedMotion.current));
        faceRef.current.dataset.state = 'shouting';
        faceRef.current.dataset.poseMs = String(poseTime.current);
        faceRef.current.setAttribute('aria-label', cfg.ARIA_SHOUTING);
      }
    };
    const makeWord = () => {
      const {
        width,
        height
      } = arenaSize.current;
      const rig = Math.min(width * .97, height * .80 / 1.32, 330),
        size = Math.min(46, rig * .16),
        wordWidth = size * 3.7;
      const headTop = height - rig * 1.32 * .991 - 12;
      return {
        id: `demo-${wordSerial.current++}`,
        size,
        width: wordWidth,
        angle: -9,
        startX: -wordWidth / 2,
        startY: height * .50 - rig * .59,
        dx: -wordWidth / 2,
        dy: Math.max(-height / 2 + 4, headTop - height / 2 - size * 1.4 - 8)
      };
    };
    const liveBurst = () => {
      rainRef.current?.emit({
        serial: sequence.current++
      });
      setScore(s => s + 1);
      feedbackSound();
    };

    // 1. Loop the independent 2.2s choreography until an explicit start.
    // A muted/policy-blocked loop is still visual; it never asks for a microphone.
    useEffect(() => {
      if (!cfg || phase !== 'demo') return;
      introAudio()?.begin();
      resetVisual();
      gateRef.current.reset();
      setDemoWords([]);
      rainRef.current?.clear();
      setBlastRings([]);
      let raf,
        last = performance.now(),
        elapsed = 0,
        nextWord = 0,
        cycle = 0;
      const cues = INTRO_TIMING.wordCues;
      const frame = now => {
        const dt = Math.min(50, now - last);
        last = now;
        if (document.hidden) {
          raf = requestAnimationFrame(frame);
          return;
        }
        elapsed += dt;
        if (elapsed >= INTRO_TIMING.demoMs) {
          if (!hostConfig && hasUserGesture.current || hostStartPending.current) {
            beginPlayerRef.current?.();
            return;
          }
          elapsed %= INTRO_TIMING.demoMs;
          cycle++;
          nextWord = 0;
          setDemoWords([]);
          resetVisual();
          introAudio()?.begin();
        }
        if (shellRef.current) shellRef.current.dataset.demoCycle = String(cycle);
        const yelling = elapsed >= 100 && elapsed < 880 || elapsed >= 1070 && elapsed < 1890;
        animateCharacter(yelling ? .92 : 0, now, dt, 'demo');
        introAudio()?.update(elapsed);
        if (shellRef.current) {
          const sound = introAudio()?.snapshot();
          if (sound) Object.assign(shellRef.current.dataset, {
            introVoices: String(sound.voices),
            introSound: sound.reason,
            introContext: sound.context
          });
        }
        if (nextWord < cues.length && elapsed >= cues[nextWord]) {
          const index = nextWord++;
          setDemoWords([makeWord(index, 'demo')]);
        }
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
      return () => {
        cancelAnimationFrame(raf);
        introAudio()?.stop('transition');
        resetVisual();
      };
    }, [cfg, phase]);

    // 2. Your turn requests capture automatically. The browser owns permission;
    // the full cue and quiet guard still precede any live scoring.
    useEffect(() => {
      if (phase !== 'handoff') return;
      introAudio()?.stop('handoff');
      if (shellRef.current) shellRef.current.dataset.introVoices = '0';
      resetVisual();
      gateRef.current.reset();
      setDemoWords([]);
      rainRef.current?.clear();
      setBlastRings([]);
      void startCapture();
      let raf,
        last = performance.now(),
        elapsed = 0,
        cleared = false;
      const frame = now => {
        const dt = Math.min(50, now - last);
        last = now;
        if (!document.hidden) elapsed += dt;
        if (elapsed >= INTRO_TIMING.yourTurnVisibleMs && !cleared) {
          cleared = true;
          setDemoWords([]);
          setHandoffVisible(false);
          resetVisual();
        }
        if (elapsed >= INTRO_TIMING.handoffMs) {
          if (phaseRef.current === 'handoff') setStage('listening');
          return;
        }
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
      return () => cancelAnimationFrame(raf);
    }, [phase]);

    // 3. Formal play is microphone-only. Permission, ordinary touches and the
    //    choreography never enter this pipeline. Quiet microphone grants stay still.
    const isLive = phase === 'listening' || phase === 'playing';
    useEffect(() => {
      if (!cfg || !isLive) return;
      gateRef.current.reset();
      resetVisual();
      let raf,
        last = performance.now(),
        wasReacting = false;
      const threshold = cfg.MIC_THRESHOLD || .012,
        cooldown = cfg.COOLDOWN || 200;
      const frame = now => {
        const dt = Math.min(50, now - last);
        last = now;
        const input = getMicState();
        if (micStatusRef.current === 'granted' && (!input.streamActive || input.context !== 'running' || input.muted)) {
          const status = input.streamActive ? 'suspended' : 'denied';
          setMicStatus(status);
          micStatusRef.current = status;
        }
        // A permission response or browser gesture may resume the existing graph
        // after startMic's bounded wait. Observe the real state without re-requesting.
        if (micStatusRef.current === 'suspended' && input.streamActive && input.context === 'running' && !input.muted) {
          setMicStatus('granted');
          micStatusRef.current = 'granted';
        }
        const manualActive = manualInput.current && micStatusRef.current === 'denied';
        const rms = document.hidden ? 0 : manualActive ? .18 / Math.SQRT2 : micStatusRef.current === 'granted' ? getMicVolume() : 0;
        if (shellRef.current) {
          const data = shellRef.current.dataset;
          const current = getMicState();
          data.inputRms = rms.toFixed(5);
          data.inputPeak = String(current.peak || 0);
          data.micContext = current.context;
          data.trackState = current.trackState;
          data.trackMuted = String(current.muted);
          data.inputThreshold = String(threshold);
          data.micError = current.error || '';
        }
        const inputUsable = !document.hidden && (manualActive || micStatusRef.current === 'granted' && input.streamActive && input.context === 'running' && !input.muted && input.trackState === 'live');
        const voice = inputUsable ? gateRef.current.update(rms, threshold, dt) : gateRef.current.reset();
        const reacting = voice.active && voice.energy > 0;
        if (reacting) animateCharacter(voice.energy, now, dt, 'live');else if (wasReacting || reaction.current) {
          resetVisual(false);
          setBlastRings([]);
        }
        paintIntensity(intensityRef.current.update(rms, threshold, dt, {
          usable: inputUsable,
          voiceActive: reacting
        }), now);
        wasReacting = reacting;
        hapticsRef.current.update(reacting, now);
        if (volBarRef.current) volBarRef.current.style.width = `${Math.min(100, rms / threshold * 45)}%`;
        if (reacting && rms > threshold && now - lastLiveBurst.current >= cooldown) {
          if (!roundStarted.current) {
            roundStarted.current = true;
            setStage('playing');
          }
          lastLiveBurst.current = now;
          liveBurst();
        }
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
      return () => {
        cancelAnimationFrame(raf);
        gateRef.current.reset();
        resetVisual();
      };
    }, [cfg, isLive]);
    useEffect(() => {
      if (phase !== 'playing') return;
      let last = performance.now();
      const timer = setInterval(() => {
        const now = performance.now(),
          delta = now - last;
        last = now;
        if (document.hidden) return;
        remaining.current = Math.max(0, remaining.current - delta);
        setTimeLeft(Math.ceil(remaining.current / 1000));
        if (remaining.current <= 0) {
          manualInput.current = false;
          setStage('game_over');
          startTicket.current++;
          stopMic();
          micBusy.current = false;
          setStarting(false);
          setMicStatus('pending');
          resetVisual();
          rainRef.current?.clear();
          setBlastRings([]);
          if (polyRef.current) {
            try {
              polyRef.current.volume.value = -8;
              polyRef.current.triggerAttackRelease(['C4', 'E4', 'G4'], '8n', safeTime(polyRef.current));
            } catch {}
          }
          clearInterval(timer);
        }
      }, 100);
      return () => clearInterval(timer);
    }, [phase]);
    useEffect(() => {
      const leave = () => pauseCapture();
      let resumeOnVisible = false;
      const visibility = () => {
        if (document.hidden) {
          resumeOnVisible = micBusy.current || ['granted', 'suspended'].includes(micStatusRef.current);
          leave();
        } else if (resumeOnVisible && hostActive.current && phaseRef.current === 'paused') {
          resumeOnVisible = false;
          setHandoffVisible(true);
          setStage('handoff');
        }
      };
      document.addEventListener('visibilitychange', visibility);
      window.addEventListener('pagehide', leave);
      return () => {
        document.removeEventListener('visibilitychange', visibility);
        window.removeEventListener('pagehide', leave);
        startTicket.current++;
        introAudio()?.stop('unmount');
        stopMic();
        synthRef.current?.dispose();
        polyRef.current?.dispose();
      };
    }, []);
    const releaseManual = () => {
      manualInput.current = false;
    };
    useEffect(() => {
      window.addEventListener('blur', releaseManual);
      document.addEventListener('visibilitychange', releaseManual);
      return () => {
        window.removeEventListener('blur', releaseManual);
        document.removeEventListener('visibilitychange', releaseManual);
      };
    }, []);
    const pauseCapture = () => {
      releaseManual();
      introAudio()?.stop('hidden');
      startTicket.current++;
      stopMic();
      micBusy.current = false;
      setStarting(false);
      setMicStatus('pending');
      micStatusRef.current = 'pending';
      gateRef.current.reset();
      resetVisual();
      rainRef.current?.clear();
      setBlastRings([]);
      if (['playing', 'listening', 'handoff'].includes(phaseRef.current)) {
        roundStarted.current = false;
        setStage('paused');
      }
      try {
        synthRef.current?.triggerRelease();
        if (polyRef.current) {
          polyRef.current.volume.value = -Infinity;
          polyRef.current.releaseAll();
        }
        Tone.getContext().rawContext.suspend();
      } catch {}
    };
    activityRef.current = active => {
      const wasActive = hostActive.current;
      hostActive.current = active;
      hostStartPending.current = active;
      if (!active) {
        pauseCapture();
        return;
      }
      if (!wasActive && phaseRef.current === 'paused') {
        setHandoffVisible(true);
        setStage('handoff');
      } else if (!wasActive) beginPlayerRef.current?.();
    };
    const beginPlayer = () => {
      if (!cfgReady.current || !hostActive.current || phaseRef.current !== 'demo') return false;
      introAudio()?.stop('start');
      resetVisual();
      setDemoWords([]);
      setHandoffVisible(true);
      setStage('handoff');
      return true;
    };
    beginPlayerRef.current = beginPlayer;
    const startCapture = async () => {
      if (micBusy.current || !hostActive.current || document.hidden || !['handoff', 'listening', 'playing'].includes(phaseRef.current)) return;
      const ticket = ++startTicket.current;
      micBusy.current = true;
      setStarting(true);
      manualInput.current = false;
      const quietMs = introAudio()?.beforeCapture() || 0;
      if (quietMs > 0) await new Promise(resolve => setTimeout(resolve, quietMs));
      if (ticket !== startTicket.current || document.hidden || !hostActive.current) return;
      let status = await startMic();
      if (ticket !== startTicket.current) return;
      if (status === 'cancelled') status = 'pending';
      micBusy.current = false;
      setStarting(false);
      setMicStatus(status);
      micStatusRef.current = status;
      gateRef.current.reset();
      void readMicPermission().then(setMicPermission);
      // Permission alone never changes score; player scoring begins after the cue.
    };
    const requestMic = event => {
      const native = event?.nativeEvent || event;
      if (!native?.isTrusted || document.hidden || !hostActive.current || hostConfig && phaseRef.current === 'demo') return;
      unlockGesture(event);
      if (micBusy.current) return;
      if (phaseRef.current === 'demo') {
        beginPlayer();
        return;
      }
      if (phaseRef.current === 'paused') {
        setHandoffVisible(true);
        setStage('handoff');
        return;
      }
      if (micStatusRef.current === 'granted') {
        startTicket.current++;
        stopMic();
        setMicStatus('pending');
        micStatusRef.current = 'pending';
        gateRef.current.reset();
        resetVisual();
        rainRef.current?.clear();
        setBlastRings([]);
        return;
      }
      void startCapture();
    };
    const handleRestart = event => {
      releaseManual();
      unlockGesture(event);
      introAudio()?.stop('replay');
      startTicket.current++;
      stopMic();
      resetVisual();
      gateRef.current.reset();
      hapticsRef.current.reset();
      micBusy.current = false;
      setStarting(false);
      setMicStatus('pending');
      micStatusRef.current = 'pending';
      if (polyRef.current) {
        try {
          polyRef.current.volume.value = -Infinity;
          polyRef.current.releaseAll();
        } catch {}
      }
      setScore(0);
      roundStarted.current = false;
      remaining.current = (cfg.GAME_DURATION || 20) * 1000;
      setTimeLeft(cfg.GAME_DURATION || 20);
      sequence.current = 0;
      lastLiveBurst.current = -Infinity;
      setDemoWords([]);
      rainRef.current?.clear();
      setBlastRings([]);
      setHandoffVisible(true);
      setStage('demo');
    };
    return <><GlobalStyle /><style>{ART_STYLES}</style>{cfg && <div ref={shellRef} className="game-shell" data-mic-permission={micPermission} data-phase={phase} data-host-mode={hostConfig ? 'host' : 'standalone'} data-microphone={starting ? 'waiting' : micStatus} onPointerDownCapture={unlockGesture} onPointerUpCapture={unlockGesture} onKeyDownCapture={e => {
        if (e.key === 'Enter' || e.key === ' ') unlockGesture(e);
      }}>
    {phase !== 'game_over' ? <>
      <header className="game-header"><div className="title-row"><h1 className="game-title">{cfg.GAME_TITLE}</h1></div><div className="hud" aria-hidden={phase !== 'playing'}><div className="score">{cfg.TXT_SCORE} <span>{score}</span></div><div className="timer">{timeLeft}s</div></div></header>
      <div ref={arenaRef} className="arena" role={!hostConfig && phase === 'demo' ? 'button' : undefined} tabIndex={!hostConfig && phase === 'demo' ? 0 : undefined} aria-label={!hostConfig && phase === 'demo' ? cfg.ARIA_START : cfg.ARIA_SCENE} onClick={e => {
            if (!hostConfig && phaseRef.current === 'demo') {
              unlockGesture(e);
              beginPlayer();
            }
          }} onKeyDown={e => {
            if (!hostConfig && phaseRef.current === 'demo' && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              unlockGesture(e);
              beginPlayer();
            }
          }}>
        <Character cfg={cfg} faceRef={faceRef} />
        <div className="word-layer" data-mode={phase === 'handoff' ? 'handoff' : 'demo'}>{demoWords.map(w => <Word key={w.id} word={w} mode="demo" />)}</div>
        <WordRain ref={rainRef} />
        {phase === 'handoff' && handoffVisible && <motion.p className="your-turn" role="status" initial={{
              opacity: 0,
              y: 5
            }} animate={{
              opacity: 1,
              y: 0
            }} transition={{
              duration: .18
            }}>{cfg.TXT_YOUR_TURN}</motion.p>}
      </div>
      <footer className="game-footer" aria-hidden={phase === 'demo'}>
        <div className="mic-controls">
          <button className="icon-button mic-button" aria-label={starting ? cfg.ARIA_WAIT_MIC : micStatus === 'granted' ? cfg.ARIA_OFF_MIC : micStatus === 'denied' ? cfg.ARIA_RETRY_MIC : micStatus === 'suspended' ? cfg.ARIA_RESUME_MIC : cfg.ARIA_USE_MIC} title={starting ? cfg.ARIA_WAIT_MIC : micStatus === 'granted' ? cfg.ARIA_OFF_MIC : micStatus === 'denied' ? cfg.ARIA_RETRY_MIC : micStatus === 'suspended' ? cfg.ARIA_RESUME_MIC : cfg.ARIA_USE_MIC} aria-pressed={micStatus === 'granted'} aria-busy={starting} disabled={starting || phase === 'demo'} onClick={requestMic}><MicIcon active={micStatus === 'granted'} waiting={starting} />{!starting && ['denied', 'suspended'].includes(micStatus) && <span>{micStatus === 'denied' ? cfg.BTN_RETRY : cfg.BTN_RESUME}</span>}</button>
          <div className="volume-track" role="img" aria-label={!isLive ? cfg.ARIA_DEMO_VOLUME : micStatus === 'granted' ? cfg.ARIA_MIC_VOLUME : cfg.ARIA_MIC_INACTIVE}><div ref={volBarRef} className="volume-fill" /></div>
        </div>
        {micStatus === 'denied' && <button className="fallback-button" onPointerDown={e => {
              if (!isLive) return;
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              unlockGesture(e);
              manualInput.current = true;
            }} onPointerUp={releaseManual} onPointerCancel={releaseManual} onLostPointerCapture={releaseManual} onBlur={releaseManual} onKeyDown={e => {
              if (isLive && (e.key === ' ' || e.key === 'Enter') && !e.repeat) {
                e.preventDefault();
                unlockGesture(e);
                manualInput.current = true;
              }
            }} onKeyUp={releaseManual}>{cfg.BTN_FALLBACK}</button>}
        {['denied', 'suspended'].includes(micStatus) && <div className="mic-error" role="status">{micStatus === 'suspended' ? cfg.TXT_MIC_PAUSED : cfg.TXT_MIC_UNAVAILABLE}</div>}
      </footer>
    </> : <div className="result"><h2>{cfg.TXT_RATING}</h2><div className="result-rating">{score < (cfg.LVL_1_THRESH || 10) ? cfg.LVL_1 : score < (cfg.LVL_2_THRESH || 30) ? cfg.LVL_2 : cfg.LVL_3}</div><div className="result-character"><Character cfg={cfg} /></div><div className="result-score">{cfg.TXT_SCORE} {score}</div><button className="replay" onClick={handleRestart}>{cfg.BTN_RESTART}</button></div>}
  </div>}</>;
  };
  createRoot(document.getElementById('root')).render(<App />);
  return {};
})();

// Bundled Japanese glyph fallback is part of editable game source.
{
  const css = document.createElement("style");
  css.textContent = "@font-face{font-family:FloraJP;src:url(\"./assets/flora-jp.woff\");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}body,button,input,textarea,select,h1,h2,h3{font-family:FloraJP,system-ui,sans-serif}html[lang=ja]{line-break:strict}";
  document.head.appendChild(css);
}
document.documentElement.lang = "ja";
