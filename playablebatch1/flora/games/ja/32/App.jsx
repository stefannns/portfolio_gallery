import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

// Batch 1: complete editable business source; literal media paths are retained by the asset pruner.
const MEDIA = {
  paper: './assets/paper.svg',
  'shades-snowman': './assets/charm-shades-snowman.webp',
  'santa-hat': './assets/charm-santa-hat.webp',
  'new-candy-cane': './assets/charm-new-candy-cane.webp',
  'new-glitter-tree': './assets/charm-new-glitter-tree.webp',
  'new-red-apple': './assets/charm-new-red-apple.webp',
  'new-cream-puppy': './assets/charm-new-cream-puppy.webp',
  'new-blue-bird': './assets/charm-new-blue-bird.webp',
  'new-round-bee': './assets/charm-new-round-bee.webp',
  'new-sunflower': './assets/charm-new-sunflower.webp',
  'new-pink-sun': './assets/charm-new-pink-sun.webp',
  'new-pineapple': './assets/charm-new-pineapple.webp'
};
const ITEMS = [{
  id: "shades-snowman",
  name: "サングラスの雪だるま",
  size: 75,
  angle: 0
}, {
  id: "santa-hat",
  name: "サンタ帽",
  size: 75,
  angle: 0
}, {
  id: 'new-candy-cane',
  name: "キャンディケイン",
  size: 72,
  angle: 0
}, {
  id: 'new-glitter-tree',
  name: "きらきらツリー",
  size: 72,
  angle: 0
}, {
  id: 'new-red-apple',
  name: "赤いリンゴ",
  size: 72,
  angle: 0
}, {
  id: 'new-cream-puppy',
  name: "クリーム色の子犬",
  size: 72,
  angle: 0
}, {
  id: 'new-blue-bird',
  name: "青い鳥",
  size: 72,
  angle: 0
}, {
  id: 'new-round-bee',
  name: "みつばち",
  size: 72,
  angle: 0
}, {
  id: 'new-sunflower',
  name: "ひまわり",
  size: 72,
  angle: 0
}, {
  id: 'new-pink-sun',
  name: "ピンクの太陽",
  size: 72,
  angle: 0
}, {
  id: 'new-pineapple',
  name: "パイナップル",
  size: 72,
  angle: 0
}];
const JOURNAL_PALETTE = {
  background: '#ffffff',
  rule: '#b6af9a',
  ruleOpacity: 0,
  ink: '#202820',
  button: '#e9c564'
};
// Shared by live editing, idle preview, hit testing and export. Sticker sizes stay unchanged.
const TREE_AREA = {
  x: 12,
  y: 77,
  w: 366,
  h: 430
};
// The printed grid is a guide. Its surrounding paper also accepts ink.
const PAINT = {
  x: -30,
  y: 73,
  w: 450,
  h: 443,
  fadeX: 16,
  fadeY: 7
};
const CARD_ART = {
  scale: .85,
  x: 29.25,
  y: 35
};
const inTree = p => p.x >= TREE_AREA.x && p.x <= TREE_AREA.x + TREE_AREA.w && p.y >= TREE_AREA.y && p.y <= TREE_AREA.y + TREE_AREA.h;
function HandText({
  children,
  poster = false,
  strength = 0
}) {
  const text = String(children),
    tilt = poster ? 1 : strength;
  let count = 0;
  return <span aria-label={text}>{text.split(/(\s+)/).map((word, i) => /\s+/.test(word) ? word : <span className="ink-word" aria-hidden="true" key={i}>{[...word].map((letter, j) => {
        const n = count++;
        return <span className="ink-letter" key={j} style={{
          transform: `translateY(${tilt * [0, 3, -2, 2, -3, 1, 3, -1][n % 8]}px) rotate(${tilt * [-12, 9, -6, 13, -9, 5, 11, -8][n % 8]}deg)`
        }}>{letter}</span>;
      })}</span>)}</span>;
}
const GRID_LINES = [[18, 0, 17.4, 172, 19.1, 359, 18.3, 598], [90, 0, 91.1, 176, 88.9, 387, 90.5, 598], [162, 0, 161.1, 180, 163.4, 350, 162.3, 598], [234, 0, 235.2, 190, 233.3, 371, 234.8, 598], [306, 0, 305.3, 169, 307.2, 355, 306.3, 598], [378, 0, 379.1, 195, 377.3, 389, 378.2, 598], [0, 20, 108, 19.5, 254, 20.8, 390, 20.2], [0, 92, 108, 92.6, 252, 91.4, 390, 92.3], [0, 164, 122, 163.5, 261, 165.1, 390, 164.4], [0, 236, 121, 236.7, 273, 235.1, 390, 236.3], [0, 308, 117, 307.4, 249, 309.2, 390, 308.4], [0, 380, 130, 381.1, 250, 379.3, 390, 380.1], [0, 452, 116, 451.3, 260, 453.1, 390, 452.4]];
function JournalRules() {
  return <svg className="journal-rules" viewBox="0 0 390 598" aria-hidden="true">{GRID_LINES.map((p, i) => <path key={i} d={`M${p[0]} ${p[1]} C${p.slice(2).join(' ')}`} />)}</svg>;
}

// Soft pencil ruling sits beneath the paint, in the same coordinates as the drawing surface.
function PaperGrid() {
  const paths = [];
  const gridWidth = TREE_AREA.w + 60;
  for (const vertical of [true, false]) {
    const across = vertical ? gridWidth : TREE_AREA.h;
    const length = vertical ? TREE_AREA.h : gridWidth;
    for (let row = 0, base = 14; base < across; base += 30, row++) {
      const offset = base + Math.sin(row * 2.3) * 1.0;
      const points = [];
      for (let along = 0; along < length + 8; along += 8) {
        const t = Math.min(length, along);
        const wobble = .68 * Math.sin(t / 34 + row * 1.7) + .31 * Math.sin(t / 13 - row * .83) + .14 * Math.sin(t / 5 + row);
        points.push(vertical ? [offset + wobble, t] : [t, offset + wobble]);
      }
      paths.push(<polyline key={String(vertical) + row} points={points.map(p => p.join(',')).join(' ')} strokeWidth={.76 + row % 3 * .08} opacity={.69 + row % 4 * .09} />);
    }
  }
  return <svg className="paper-grid" style={{
    left: -30,
    width: TREE_AREA.w + 60
  }} viewBox={`0 0 ${TREE_AREA.w + 60} ${TREE_AREA.h}`} aria-hidden="true">{paths}</svg>;
}
function Icon({
  name
}) {
  // Native editable pen paths: uneven bends and overshoots, with generous hit areas around them.
  const paths = {
    undo: 'M9 4.5 3.5 9 8 14M4 9.5c7-3 14 0 14 6.5-.2 3.8-3.7 6-8 5.5',
    rotate: 'M5 8C10-2 24 5 21 15c-1 5-6 7-11 5M4.5 3.5 5 9l5-.3',
    remove: 'M5 7.5 19 7M9 7l.3-3 6 .3.1 3M7 8l1 13 9-.5L18 8M11 11l.3 6M15 11l-.2 6',
    sound: 'M3 10 7 9.7 12 5l.4 14L7 15H3ZM16 8q4.4 4.3.2 8M20 5q6.5 7.1-.2 14',
    muted: 'M3 10 7 9.7 12 5l.4 14L7 15H3ZM16 9l5 6M21 9l-5 6',
    check: 'M6 13l2.2 2.5 2.2 1.4L15 11.6 20 6.5M6.3 13.7l3.9 4',
    edit: 'M4.2 16.5 16.5 3.7l3.8 4.4L8 20.3l-4.8 1ZM14.7 6l3.4 3.6',
    save: 'M12.5 3.8 12 16M7 11l5.2 5.3 5-5.8M4 17l.3 5 16-.5-.4-4.5',
    close: 'M6 5.5 18 18M18.5 6 5.5 18.5',
    restart: 'M5.5 8C10-1 24 5 21 15c-1 6-8 8-13 4M5 3.5l.4 5.2 5.3-.5'
  };
  const stamp = ['check', 'save', 'edit'].includes(name);
  return <svg viewBox={stamp ? '0 0 32 34' : '0 0 24 26'} aria-hidden="true">{stamp && <path className="stamp-paper" d="M2.5 3.2 10.2 2.8 18.4 3.4 28.7 2.1 29.1 12.2 28.7 21.3 29.5 30.3 20.2 30 10.5 31.1 2.6 31.6 2.9 21.2 2.2 12.7Z" fill={name === 'edit' ? '#fffaf2' : JOURNAL_PALETTE.button} stroke={JOURNAL_PALETTE.ink} strokeWidth="1.3" />}<path transform={stamp ? 'translate(4 4)' : undefined} d={paths[name] || paths.undo} /></svg>;
}
function shuffled(values) {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
function makeSoundEngine() {
  const sfx = window.SFX;
  let closed = false,
    brushTimer = null,
    brushVoice = null,
    brushKey = null,
    brushBaseGain = 0,
    brushRate = 1,
    lastBrush = -1,
    lastPeel = -1,
    lastSettle = -1;
  const brushKeys = ['brush_swish_a', 'brush_swish_b', 'brush_swish_c'];
  const peelKeys = ['sticker_peel_a', 'sticker_peel_b'],
    settleKeys = ['sticker_settle_a', 'sticker_settle_b'];
  let revealBag = [],
    lastRevealRate = null;
  // Real soft paintbrush on paper; one continuous runtime-owned voice per moving stroke.
  sfx?.register({
    brush_swish_a: {
      path: './assets/sfx_brush_swish_a.wav',
      gain: .30
    },
    brush_swish_b: {
      path: './assets/sfx_brush_swish_b.wav',
      gain: .30
    },
    brush_swish_c: {
      path: './assets/sfx_brush_swish_c.wav',
      gain: .30
    },
    sticker_peel_a: {
      path: './assets/sfx_sticker_peel_a.wav',
      gain: .28
    },
    sticker_peel_b: {
      path: './assets/sfx_sticker_peel_b.wav',
      gain: .28
    },
    sticker_settle_a: {
      path: './assets/sfx_sticker_settle_a.wav',
      gain: .32
    },
    sticker_settle_b: {
      path: './assets/sfx_sticker_settle_b.wav',
      gain: .32
    },
    paper_pull: {
      path: './assets/sfx_paper_pull.wav',
      gain: .32
    },
    sticker_press: {
      path: './assets/sfx_sticker_press.wav',
      gain: .36
    },
    reveal_chime: {
      path: './assets/sfx_reveal_chime.wav',
      gain: .27
    },
    finish_chime: {
      path: './assets/sfx_finish_chime.wav',
      gain: .30
    }
  });
  function audible(enabled) {
    return enabled && !closed && !document.hidden && sfx && !sfx.muted && sfx.ctx?.state === 'running';
  }
  function differentIndex(length, last) {
    return last < 0 ? Math.floor(Math.random() * length) : (last + 1 + Math.floor(Math.random() * (length - 1))) % length;
  }
  function stopBrush() {
    clearTimeout(brushTimer);
    brushTimer = null;
    brushVoice = null;
    brushKey = null;
    // Fade the runtime-owned voices; no custom playback context or normalization.
    for (const key of brushKeys) {
      const voice = sfx?.activeByKey[key];
      if (!voice) continue;
      try {
        const now = sfx.ctx.currentTime,
          g = voice.gainNode.gain;
        g.cancelScheduledValues(now);
        g.setValueAtTime(g.value, now);
        g.linearRampToValueAtTime(.0001, now + .03);
        voice.src.stop(now + .035);
      } catch {}
    }
  }
  function brush(speed, erase, enabled) {
    if (!audible(enabled)) {
      stopBrush();
      return;
    }
    clearTimeout(brushTimer);
    brushTimer = setTimeout(stopBrush, 120);
    const now = sfx.ctx.currentTime,
      motion = Math.min(1, Math.max(0, speed) / 1.15);
    // A host mute/stop invalidates the old voice. Never restart it from a timer.
    if (!brushVoice || sfx.activeByKey[brushKey] !== brushVoice) {
      lastBrush = differentIndex(brushKeys.length, lastBrush);
      const key = brushKeys[lastBrush];
      if (!sfx.buffers[key]) return;
      brushRate = .94 + Math.random() * .06;
      sfx.play(key, {
        rate: brushRate,
        minGapMs: 60
      });
      brushVoice = sfx.activeByKey[key];
      if (!brushVoice) return;
      brushKey = key;
      brushBaseGain = brushVoice.gainNode.gain.value;
      // The authored clips have seamless joins. SFX still owns cleanup and host mute.
      brushVoice.src.loop = true;
      brushVoice.gainNode.gain.setValueAtTime(.0001, now);
    }
    const g = brushVoice.gainNode.gain,
      rate = brushVoice.src.playbackRate;
    const level = brushBaseGain * ((erase ? .38 : .52) + motion * (erase ? .22 : .62));
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.setTargetAtTime(level, now, .025);
    rate.cancelScheduledValues(now);
    rate.setValueAtTime(rate.value, now);
    rate.setTargetAtTime(brushRate * (erase ? .85 : 1) + motion * .18, now, .045);
  }
  function stop() {
    stopBrush();
    sfx?.stopAll();
  }
  function nextRevealRate() {
    if (!revealBag.length) {
      // C6, D6, E6 and G6 share the finish phrase's major palette.
      // Shuffle each four-note bag; never repeat across its boundary.
      revealBag = [2 ** (-4 / 12), 2 ** (-2 / 12), 1, 2 ** (3 / 12)];
      for (let i = revealBag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [revealBag[i], revealBag[j]] = [revealBag[j], revealBag[i]];
      }
      if (revealBag[0] === lastRevealRate) [revealBag[0], revealBag[1]] = [revealBag[1], revealBag[0]];
    }
    lastRevealRate = revealBag.shift();
    return lastRevealRate;
  }
  function play(kind, enabled, idle = false) {
    if (!enabled || closed || document.hidden || !sfx) return;
    if (idle && (sfx.ctx?.state !== 'running' || sfx.muted)) return;
    if (kind === 'lift' || kind === 'place') {
      if (!audible(enabled)) return;
      let key;
      if (kind === 'lift') {
        lastPeel = differentIndex(peelKeys.length, lastPeel);
        key = peelKeys[lastPeel];
      } else {
        lastSettle = differentIndex(settleKeys.length, lastSettle);
        key = settleKeys[lastSettle];
      }
      if (sfx.buffers[key]) sfx.play(key, {
        rate: .93 + Math.random() * .14,
        minGapMs: 80
      });
      return;
    }
    const key = kind === 'open' ? 'paper_pull' : kind === 'finish' ? 'finish_chime' : kind === 'reveal' ? 'reveal_chime' : 'sticker_press';
    // No electronic fallback or late queued playback when the user has already moved on.
    if (!sfx.buffers[key]) return;
    if (kind === 'finish') sfx.playOnce('finish_chime');else if (kind === 'reveal') sfx.play('reveal_chime', {
      rate: nextRevealRate()
    });else sfx.play(key);
  }
  return {
    play,
    brush,
    stopBrush,
    stop,
    reset() {
      stop();
      sfx?.reset();
      revealBag = [];
    },
    close() {
      closed = true;
      stop();
    }
  };
}
function loadImage(path) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Media unavailable'));
    image.src = path;
  });
}
function cleanMessage(text) {
  let breaks = 0;
  return [...text.replace(/\r\n?/g, '\n')].slice(0, 80).join('').replace(/\n/g, () => ++breaks < 4 ? '\n' : ' ');
}
function messageLayout(text, width, height) {
  const context = document.createElement('canvas').getContext('2d');
  let fontSize = 20,
    lines = [];
  for (; fontSize >= 9; fontSize--) {
    context.font = `770 ${fontSize}px FirSans, PaperSans, Arial, sans-serif`;
    lines = [];
    for (const paragraph of text.split('\n')) {
      let line = '';
      for (const letter of [...paragraph]) {
        if (line && context.measureText(line + letter).width > width) {
          const space = line.lastIndexOf(' ');
          if (space > 0) {
            lines.push(line.slice(0, space));
            line = line.slice(space + 1) + letter;
          } else {
            lines.push(line);
            line = letter;
          }
        } else line += letter;
      }
      lines.push(line);
    }
    if (lines.length * fontSize * 1.35 <= height) break;
  }
  return {
    fontSize,
    lines,
    lineHeight: fontSize * 1.35
  };
}
const wishSegments = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, {
  granularity: 'grapheme'
}) : null;
function paintWish(ctx, text, ink) {
  const layout = messageLayout(text, 342, 70);
  ctx.save();
  ctx.fillStyle = ink;
  ctx.font = `770 ${layout.fontSize}px FirSans, PaperSans, Arial, sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  let index = 0;
  layout.lines.forEach((line, row) => {
    const start = (342 - ctx.measureText(line).width) / 2;
    let prefix = '';
    for (const letter of wishSegments ? Array.from(wishSegments.segment(line), s => s.segment) : Array.from(line)) {
      const x = start + ctx.measureText(prefix).width;
      prefix += letter;
      if (!letter.trim()) continue;
      const i = index++ % 8;
      ctx.save();
      ctx.translate(x + ctx.measureText(letter).width / 2, layout.fontSize * .62 + row * layout.lineHeight + .7 * [0, 3, -2, 2, -3, 1, 3, -1][i]);
      ctx.rotate(.7 * [-12, 9, -6, 13, -9, 5, 11, -8][i] * Math.PI / 180);
      ctx.fillText(letter, -ctx.measureText(letter).width / 2, 0);
      ctx.restore();
    }
  });
  ctx.restore();
  return layout;
}
function WishFieldArt({
  text,
  ink,
  inputRef
}) {
  const ref = useRef(null);
  useEffect(() => {
    let active = true;
    function draw() {
      if (!active) return;
      const ctx = ref.current.getContext('2d');
      ctx.setTransform(3, 0, 0, 3, 0, 0);
      ctx.clearRect(0, 0, 342, 70);
      const layout = paintWish(ctx, text, ink);
      if (inputRef.current) {
        inputRef.current.style.fontSize = layout.fontSize + 'px';
        inputRef.current.style.lineHeight = layout.lineHeight + 'px';
      }
    }
    draw();
    document.fonts.ready.then(draw);
    return () => {
      active = false;
    };
  }, [text, ink, inputRef]);
  return <canvas className="wish-art" aria-hidden="true" ref={ref} width={1026} height={210} />;
}
// Four uneven pen drawings, loosely grouped; only three larger flakes.
// Stable composition keeps the downloaded postcard consistent with this tree.
const SNOW_SHAPES = ['M-.3-4.5.3 4.2M-3.8-2.3 3.5 2M-3.5 2.5 3.8-2.1M-.2-3.1-1.3-3.7M.1 2.8 1.4 3.4M-2.5-1.6-2.7-2.8M2.4 1.4 2.5 2.7M-2.4 1.7-3.6 1.1M2.4-1.3 3.6-.7', 'M.4-4.8Q-.5-.8-.1 4.1M-4.2-1.5Q-.7.2 3.5 2.5M-3.1 3.3Q-.2.4 3.8-2.6M.2-3.3 1.5-3.8M-.1 2.5-1.4 3.3M-2.8-1-3.1-2.3M2.3 1.7 3.5 1.3M-2 2.1-3.2 1.9M2.4-1.6 2.2-3', 'M-.7-3.9Q.2-.8.5 4.5M-3.4-2.6Q-.5-.2 4 1.7M-4 2.1Q-.2.6 3.1-3M-.4-2.5-1.5-2.8M.3 3.1 1.2 3.5M-2.1-1.7-2.2-3M2.6 1.1 2.8 2.3M-2.6 1.5-3.3.8M2-1.9 3.2-1.9', 'M.1-4.4Q-.3.2-.6 3.8M-4.1-2Q-.4.1 3.2 2.9M-3.5 3Q.2-.1 4.3-1.8M0-2.7 1-3.4M-.4 2.5-1.6 2.9M-2.7-1.3-2.8-2.6M2 1.8 3.4 1.5M-2.2 1.9-3.5 1.6M2.8-1.2 2.8-2.4'];
const SNOW = [[62, 119, .73, 32, 2], [114, 97, .55, -27, 0], [260, 112, .66, 51, 3], [329, 157, 1.35, -18, 1], [82, 183, .56, 11, 3], [291, 206, .62, 65, 2], [171, 146, .7, -46, 1], [220, 186, .82, 19, 0], [46, 247, .58, 38, 2], [120, 234, .96, -16, 3], [340, 262, .55, 5, 1], [268, 287, .72, -52, 0], [75, 308, 1.25, 33, 1], [187, 264, .57, 66, 2], [306, 329, .85, -23, 3], [142, 354, .62, 17, 1], [52, 376, .55, -34, 0], [224, 369, .66, 27, 2], [330, 398, 1.3, -49, 0], [98, 409, .72, 21, 3], [185, 425, .55, -11, 1], [280, 422, .6, 38, 2], [245, 135, .58, 40, 0]].map(([x, y, size, angle, shape], i) => {
  const varied = n => {
    const value = Math.sin((i + 1) * n) * 8191.71;
    return value - Math.floor(value);
  };
  return {
    x,
    y,
    size,
    angle,
    path: SNOW_SHAPES[shape],
    delay: -varied(12.7) * 16,
    duration: 7.2 + varied(5.3) * 5.4,
    travel: 75 + varied(7.1) * 65,
    sway: 3 + varied(19.3) * 8,
    tilt: 4 + varied(3.7) * 9,
    swayDuration: 3.1 + varied(11.9) * 3.7,
    swayDelay: -varied(2.3) * 8,
    alpha: .76 + varied(17.1) * .22
  };
});
const DOT_INKS = ['#d93b33', '#edac22', '#128053'];
function Snowfall({
  moving,
  tint
}) {
  const dots = tint !== '#232426';
  return <div className={`snowfall ${moving ? 'moving' : ''}`} aria-hidden="true">{SNOW.map((s, i) => <span key={i} className="snow-speck" style={{
      left: s.x - 9,
      top: s.y - 9,
      '--snow-delay': `${s.delay}s`,
      '--snow-duration': `${s.duration}s`,
      '--snow-top': `${-s.travel / 2}px`,
      '--snow-bottom': `${s.travel / 2}px`,
      '--snow-left': `${-s.sway}px`,
      '--snow-right': `${s.sway}px`,
      '--snow-tilt-left': `${-s.tilt}deg`,
      '--snow-tilt-right': `${s.tilt}deg`,
      '--snow-sway-duration': `${s.swayDuration}s`,
      '--snow-sway-delay': `${s.swayDelay}s`,
      '--snow-alpha': s.alpha
    }}><svg viewBox="-9 -9 18 18">{dots ? <circle r={3.5 * s.size} fill={DOT_INKS[i % 3]} /> : <path d={s.path} transform={`rotate(${s.angle}) scale(${s.size})`} fill="none" stroke="#fffcf4" strokeWidth=".9" strokeLinecap="round" strokeLinejoin="round" />}</svg></span>)}</div>;
}
function paintSnow(c, tint) {
  SNOW.forEach((s, i) => {
    c.save();
    c.globalAlpha = s.alpha;
    c.translate(s.x, s.y);
    c.scale(s.size, s.size);
    if (tint === '#232426') {
      c.rotate(s.angle * Math.PI / 180);
      c.strokeStyle = '#fffcf4';
      c.lineWidth = .9;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.stroke(new Path2D(s.path));
    } else {
      c.fillStyle = DOT_INKS[i % 3];
      c.beginPath();
      c.arc(0, 0, 3.5, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
  });
}
const CSS = `
@font-face{font-family:JournalHand;src:url('./assets/fonts/TreeJournalInk-Regular.ttf') format('truetype');font-weight:400;font-display:block}
@font-face{font-family:PaperSans;src:url('./assets/fonts/poppins/Poppins-Regular.woff2') format('woff2');font-weight:400;font-display:block}
*{box-sizing:border-box}html,body,#root{background:${JOURNAL_PALETTE.background}!important;color:${JOURNAL_PALETTE.ink}}button{font:inherit;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}button:disabled{opacity:.28;cursor:default}button:focus-visible{outline:1.5px dashed ${JOURNAL_PALETTE.ink};outline-offset:3px}button,img{-webkit-user-select:none;user-select:none}img{-webkit-user-drag:none}.app{position:fixed;inset:0;overflow:hidden;touch-action:none;background:${JOURNAL_PALETTE.background};font-family:JournalHand,PaperSans,Arial,sans-serif}.surface{position:absolute;inset:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}.stage{position:absolute;width:390px;height:598px;left:50%;top:50%;transform-origin:center}.ink-word{display:inline-block;white-space:nowrap}.ink-letter{display:inline-block;transform-origin:50% 70%}.topbar{position:absolute;left:25px;right:25px;top:23px;height:44px;display:flex;align-items:center;z-index:12;gap:4px}.spacer{flex:1}.icon{background:transparent;border:0;padding:11px;width:44px;height:44px;display:inline-flex;align-items:center;justify-content:center}.icon svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.85;stroke-linecap:round;stroke-linejoin:round}.icon:active{transform:scale(.94)}.finish{width:46px;height:46px;padding:3px;transform:rotate(3deg)}.finish svg{width:38px;height:40px}.stamp-paper{stroke-width:1.15}.hint{position:absolute;left:45px;width:300px;text-align:center;font-size:16px;line-height:1.4;letter-spacing:.015em;margin:0;pointer-events:none}.box-title{position:absolute;left:45px;top:51px;width:300px;margin:0;text-align:center;font-size:29px;font-weight:400;-webkit-text-stroke:.5px currentColor;line-height:1.18;pointer-events:none}.journal-rules{position:absolute;inset:0;pointer-events:none;width:390px;height:598px;mask-image:linear-gradient(transparent,#000 100px,#000 430px,transparent 498px)}.journal-rules path{fill:none;stroke:${JOURNAL_PALETTE.rule};stroke-opacity:${JOURNAL_PALETTE.ruleOpacity};stroke-width:.6}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.loading{position:absolute;inset:0;display:grid;place-items:center}.notice{position:absolute;top:70px;left:40px;width:310px;text-align:center;font-size:15px;z-index:40;pointer-events:none}.new-box{width:auto;max-width:290px;padding:0 7px 0 0;gap:3px;justify-content:flex-start;font-size:18px;white-space:nowrap}.new-box svg{width:44px;height:44px;padding:11px;flex-shrink:0}.intro-entry{position:absolute;inset:0;z-index:100;border:0;background:transparent;padding:0;touch-action:manipulation}.intro-entry:focus-visible{outline:2px solid ${JOURNAL_PALETTE.ink};outline-offset:-14px}
.artboard{position:absolute;left:${TREE_AREA.x}px;top:${TREE_AREA.y}px;width:${TREE_AREA.w}px;height:${TREE_AREA.h}px;outline:none;touch-action:none}.tree{width:100%;height:100%;pointer-events:none}.sticker{position:absolute;border:0;background:transparent;padding:0;touch-action:none;transform-origin:center;filter:drop-shadow(.6px 1px .6px #44392829);z-index:4}.sticker img{width:100%;height:100%;object-fit:contain;pointer-events:none}.sticker.selected{z-index:6}.sticker.dragging{z-index:30;filter:drop-shadow(1.5px 4px 2px #44392830);pointer-events:none}.sticker-close{position:absolute;z-index:36;width:32px;height:32px;padding:5px;border:0;background:transparent;touch-action:none}.sticker-close svg{width:22px;height:22px;display:block}.selection-frame{position:absolute;border:1px dashed #704b3e80;border-radius:1px;pointer-events:none;z-index:35}.tray{position:absolute;left:16px;top:515px;width:358px;height:72px;display:flex;align-items:center;gap:10px;overflow-x:auto;overflow-y:hidden;overscroll-behavior:contain;scrollbar-width:none;touch-action:none;cursor:grab;padding:0 4px;mask-image:linear-gradient(to right,transparent,#000 8px,#000 calc(100% - 8px),transparent)}.tray::-webkit-scrollbar{display:none}.tray-item{display:flex;flex:0 0 56px;height:68px;align-items:center;justify-content:center;background:transparent;border:0;padding:4px 1px;position:relative;touch-action:none;cursor:grab}.tray-item img{width:52px;height:56px;object-fit:contain;pointer-events:none;filter:drop-shadow(.5px 1px .5px #4439281c)}.tray-item.used img{opacity:.22;filter:grayscale(1)}.tray-item.chosen img{transform:translateY(-2px)}.tray-item.chosen:after{content:'';height:3px;width:3px;position:absolute;bottom:2px;background:${JOURNAL_PALETTE.ink};border-radius:50%}.result-actions{position:absolute;left:30px;top:536px;width:330px;display:flex;justify-content:center;gap:36px}.result-actions .icon{width:48px;height:48px;padding:2px;transform:rotate(-4deg)}.result-actions .icon svg{width:42px;height:44px}.result-actions .save{transform:rotate(3deg)}.postcard-message{position:absolute;left:42px;top:484px;width:306px;z-index:15;cursor:text}.postcard-message textarea{display:block;width:100%;height:20px;border:0;background:transparent;resize:none;padding:0 6px;font:18px/20px JournalHand,PaperSans,Arial,sans-serif;text-align:center;color:${JOURNAL_PALETTE.ink};outline:none;-webkit-user-select:text;user-select:text;touch-action:manipulation;border-radius:0}.postcard-message textarea::placeholder{color:${JOURNAL_PALETTE.ink};opacity:1}
.snowfall{position:absolute;inset:${TREE_AREA.y}px ${TREE_AREA.x}px ${598 - TREE_AREA.y - TREE_AREA.h}px;z-index:3;pointer-events:none;overflow:hidden}.snow-speck{position:absolute;width:18px;height:18px;margin-left:${-TREE_AREA.x}px;margin-top:${-TREE_AREA.y}px;opacity:var(--snow-alpha,.9)}.snow-speck svg{display:block;width:100%;height:100%;overflow:visible}.snowfall.moving .snow-speck{animation:snow-fall var(--snow-duration) linear var(--snow-delay) infinite}.snowfall.moving .snow-speck svg{animation:snow-wander var(--snow-sway-duration) ease-in-out var(--snow-sway-delay) infinite alternate}@keyframes snow-fall{0%{transform:translate3d(0,var(--snow-top),0);opacity:0}18%,79%{opacity:var(--snow-alpha)}100%{transform:translate3d(0,var(--snow-bottom),0);opacity:0}}@keyframes snow-wander{from{transform:translate3d(var(--snow-left),0,0) rotate(var(--snow-tilt-left))}to{transform:translate3d(var(--snow-right),0,0) rotate(var(--snow-tilt-right))}}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
`;
// Pigment marks, not parallel bristles. All variation is seeded so editing,
// undo and the 3x postcard export reproduce the same paint.
const BRUSH_CACHE = new Map();
function pigmentHash(x, y, seed) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 144269);
  n = Math.imul(n ^ n >>> 13, 1274126177);
  return ((n ^ n >>> 16) >>> 0) / 4294967295;
}
// Cached, seeded ink clouds keep the live canvas and the exported postcard in register.
const INKS = {
  pine: {
    label: "モミの木の緑",
    base: '#005d36',
    fleck: '#087941',
    mist: '0,95,52'
  },
  rose: {
    label: "桜色",
    base: '#eba8be',
    fleck: '#ffdee6',
    mist: '243,187,202'
  },
  silver: {
    label: "霜の銀色",
    base: '#989fa9',
    fleck: '#eef4fb',
    mist: '173,181,190'
  }
};
function sprayStamp(variant, color = 'pine') {
  const pigment = INKS[color] || INKS.pine,
    key = color + '-' + variant;
  if (BRUSH_CACHE.has(key)) return BRUSH_CACHE.get(key);
  const size = 128,
    canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const haze = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  haze.addColorStop(0, 'rgba(' + pigment.mist + ',' + (color === 'pine' ? .49 : .15) + ')');
  haze.addColorStop(.54, 'rgba(' + pigment.mist + ',' + (color === 'pine' ? .22 : .055) + ')');
  haze.addColorStop(1, 'rgba(' + pigment.mist + ',0)');
  ctx.fillStyle = haze;
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 1600; i++) {
    const radius = 64 * Math.sqrt(pigmentHash(i, variant, 11)),
      angle = 2 * Math.PI * pigmentHash(i, variant, 67);
    const density = Math.pow(1 - radius / 64, 1.55);
    if (pigmentHash(i, variant, 19) > density) continue;
    const speck = .52 + 1.65 * pigmentHash(i, variant, 31);
    ctx.globalAlpha = .38 + .55 * pigmentHash(i, variant, 53);
    ctx.fillStyle = i % 4 === 0 ? pigment.fleck : pigment.base;
    if (color === 'silver') {
      const band = radius * (Math.cos(angle) * .78 + Math.sin(angle) * .62) / 64;
      if (band > -.45 && band < -.19) ctx.fillStyle = i % 4 ? '#dbe2eb' : '#f9fcff';else if (band > .18 && band < .44) ctx.fillStyle = i % 3 ? '#848c97' : '#b3bac4';
    }
    ctx.beginPath();
    ctx.arc(64 + radius * Math.cos(angle), 64 + radius * Math.sin(angle), speck, 0, 2 * Math.PI);
    ctx.fill();
  }
  BRUSH_CACHE.set(key, canvas);
  return canvas;
}
function paintSegment(ctx, stroke, a, b, index) {
  ctx.save();
  if (stroke.erase) {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.lineWidth = stroke.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x + .01, b.y + .01);
    ctx.stroke();
  } else {
    const span = Math.hypot(b.x - a.x, b.y - a.y),
      width = stroke.width * 1.42,
      spacing = stroke.width * .115;
    const from = a.distance || 0,
      to = from + span;
    for (let k = index === 0 ? 0 : Math.floor(from / spacing) + 1; k <= Math.floor(to / spacing); k++) {
      const t = span ? (k * spacing - from) / span : 0;
      const x = a.x + (b.x - a.x) * t,
        y = a.y + (b.y - a.y) * t;
      const variant = Math.floor(pigmentHash(k, stroke.seed, 5) * 16) % 16;
      ctx.drawImage(sprayStamp(variant, stroke.color), x - width / 2, y - width / 2, width, width);
    }
  }
  ctx.restore();
}
function paintStrokes(c, strokes) {
  for (const s of strokes) {
    for (let i = 0; i < s.points.length; i++) paintSegment(c, s, s.points[Math.max(0, i - 1)], s.points[i], i);
  }
}
const lightRGB = {
  gold: '255,184,39',
  red: '224,57,38'
};
function paintLamp(ctx, x, y, color) {
  const radius = color === 'red' ? 23 : 15;
  const rgb = lightRGB[color],
    glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
  glow.addColorStop(0, '#fff1aa');
  glow.addColorStop(.17, 'rgb(' + rgb + ')');
  glow.addColorStop(.36, 'rgba(' + rgb + ',.91)');
  glow.addColorStop(.65, 'rgba(' + rgb + ',.38)');
  glow.addColorStop(1, 'rgba(' + rgb + ',0)');
  ctx.fillStyle = glow;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}
function freshDraft() {
  return {
    phase: 'decorate',
    strokes: [],
    placed: [],
    lights: [],
    message: '',
    messageEdited: false,
    paperColor: '#ffffff'
  };
}
function cardInk(tint) {
  return tint === '#232426' ? '#f8f6f0' : '#171d17';
}
function paintCardTitle(ctx, title, tint) {
  ctx.save();
  ctx.fillStyle = cardInk(tint);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = '840 32px FirSans, Arial, sans-serif';
  const words = title.trim().split(/\s+/);
  const first = words.shift() || '',
    last = words.join(' ');
  function printLine(line, x, y, maxWidth, phase) {
    ctx.save();
    ctx.translate(x, y);
    const width = ctx.measureText(line).width;
    ctx.scale(Math.min(1, maxWidth / Math.max(1, width)), 1);
    for (const [i, ch] of [...line].entries()) {
      const n = (i + phase) % 6;
      ctx.save();
      ctx.translate(0, [0, 2, -1, 1.5, -1.8, 1][n]);
      ctx.rotate([-.065, .04, -.03, .065, -.025, .025][n]);
      ctx.fillText(ch, 0, 0);
      ctx.restore();
      ctx.translate(ctx.measureText(ch).width, 0);
    }
    ctx.restore();
  }
  printLine(first, 25, 49, 245, 0);
  if (last) printLine(last, 30, 79, 265, 2);
  ctx.restore();
}
const PAPER_COLORS = [["チョーク", '#ffffff'], ["木炭", '#232426']];
// Fixed hand-cut outline in the postcard's 390 × 560 drawing coordinates.
const PAPER_EDGE = new Path2D(['M2.6 2.8 C58 2.1 92 3.5 146 2.7 S239 2.4 289 2.9 S355 2.1 387.2 2.5', 'C387.9 82 386.9 137 387.4 204 S387.9 329 387.2 398 S387.8 509 387.3 557.2', 'C330 558 286 556.8 224 557.4 S119 557.3 76 557.2 S26 558 2.8 557.5', 'C2.1 486 3.3 427 2.7 357 S2.1 232 2.9 166 S2.1 59 2.6 2.8 Z'].join(' '));
let paperGrain;
function paintPaper(ctx, tint) {
  ctx.save();
  ctx.clip(PAPER_EDGE);
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, 390, 560);
  if (!paperGrain) {
    paperGrain = document.createElement('canvas');
    paperGrain.width = paperGrain.height = 192;
    const g = paperGrain.getContext('2d');
    let seed = 973;
    const sample = () => {
      seed = Math.imul(seed, 1664525) + 1013904223 >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 4100; i++) {
      const x = sample() * 192,
        y = sample() * 192;
      g.fillStyle = 'rgba(55,58,62,' + (.04 + .22 * sample()) + ')';
      g.fillRect(x, y, .6 + sample() * 1.7, .55 + sample());
    }
    g.lineWidth = .7;
    g.strokeStyle = 'rgba(80,84,88,.18)';
    for (let i = 0; i < 125; i++) {
      const x = sample() * 192,
        y = sample() * 192;
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + 1.7, y + .6, x + 2 + sample() * 4, y + sample() * 2 - 1);
      g.stroke();
    }
  }
  ctx.globalAlpha = tint === '#ffffff' ? .32 : .7;
  ctx.scale(.42, .42);
  ctx.fillStyle = ctx.createPattern(paperGrain, 'repeat');
  ctx.fillRect(0, 0, 390 / .42, 560 / .42);
  ctx.restore();
}
function CardStock({
  title,
  tint
}) {
  const canvas = useRef(null);
  useEffect(() => {
    let live = true;
    document.fonts.ready.then(() => {
      if (!live) return;
      const c = canvas.current.getContext('2d');
      c.setTransform(3, 0, 0, 3, 0, 0);
      c.clearRect(0, 0, 390, 560);
      paintPaper(c, tint);
      paintCardTitle(c, title, tint);
    });
    return () => {
      live = false;
    };
  }, [title, tint]);
  return <div className="card-stock"><canvas ref={canvas} width={1170} height={1680} aria-label={title} /></div>;
}
async function exportTree(media, placed, scale, message, title, strokes, lights, tint) {
  const canvas = document.createElement('canvas');
  canvas.width = 1170;
  canvas.height = 1680;
  const c = canvas.getContext('2d');
  c.scale(3, 3);
  c.clip(PAPER_EDGE);
  paintPaper(c, tint);
  await document.fonts.ready;
  paintCardTitle(c, title, tint);
  c.save();
  c.translate(CARD_ART.x, CARD_ART.y);
  c.scale(CARD_ART.scale, CARD_ART.scale);
  const painting = document.createElement('canvas');
  painting.width = PAINT.w * 3;
  painting.height = PAINT.h * 3;
  const brushContext = painting.getContext('2d');
  brushContext.setTransform(3, 0, 0, 3, -3 * PAINT.x, -3 * PAINT.y);
  paintStrokes(brushContext, strokes);
  brushContext.globalCompositeOperation = 'destination-in';
  for (const horizontal of [true, false]) {
    const gradient = brushContext.createLinearGradient(PAINT.x, PAINT.y, PAINT.x + (horizontal ? PAINT.w : 0), PAINT.y + (horizontal ? 0 : PAINT.h));
    const stop = horizontal ? PAINT.fadeX / PAINT.w : PAINT.fadeY / PAINT.h;
    for (const [offset, color] of [[0, 'transparent'], [stop, 'black'], [1 - stop, 'black'], [1, 'transparent']]) gradient.addColorStop(offset, color);
    brushContext.fillStyle = gradient;
    brushContext.fillRect(PAINT.x, PAINT.y, PAINT.w, PAINT.h);
  }
  c.drawImage(painting, PAINT.x, PAINT.y, PAINT.w, PAINT.h);
  for (const light of lights) paintLamp(c, light.x, light.y, light.color);
  for (const p of placed) {
    const item = ITEMS.find(i => i.id === p.id),
      img = await loadImage(media[p.id]),
      size = item.size * scale * (p.zoom || 1);
    c.save();
    c.translate(p.x, p.y);
    c.rotate(p.angle * Math.PI / 180);
    c.shadowColor = '#44392829';
    c.shadowBlur = 1.2;
    c.shadowOffsetX = .6;
    c.shadowOffsetY = 1;
    c.drawImage(img, -size / 2, -size / 2, size, size);
    c.restore();
  }
  paintSnow(c, tint);
  c.restore();
  c.save();
  c.translate(24, 488);
  paintWish(c, message, cardInk(tint));
  c.restore();
  return canvas.toDataURL('image/png');
}
const WORDS = {
  title: "ツリーを描こう",
  decorateHint: "シールをドラッグ",
  tapHint: "紙をタップして貼ろう",
  finish: "カードにする",
  edit: "続きを作る",
  save: "カードを保存",
  newCard: "新しいカード",
  undo: "元に戻す",
  remove: "シールをはがす",
  postcardTitle: "クリスマスカード",
  messageHint: "タップして書く",
  saveFailed: "もう一度保存してみてください。",
  loading: '…',
  emptyHint: "まずはツリーを描こう。",
  draw: "ツリー",
  stickers: "シール",
  erase: "消しゴム",
  paint: "緑のブラシ",
  clear: "絵を消す"
};
const DEFAULT_TWEAKS = {
  sticker_scale: 1,
  rotation_step: 15,
  sound_enabled: true,
  brush_width: 48
};
const POSTCARD_CSS = `
.work-title{position:absolute;top:33px;left:78px;width:234px;font-size:19px;font-weight:400;text-align:center;line-height:1.25;margin:0}.hint-line{display:block;white-space:nowrap}.paint-canvas{display:block;width:100%;height:100%;touch-action:none;cursor:crosshair}.mode-tabs{position:absolute;left:95px;right:95px;top:475px;display:flex;align-items:center;justify-content:center;gap:28px;height:30px}.mode-tab{position:relative;background:transparent;border:0;font:18px JournalHand,Arial;padding:4px 2px;opacity:.5}.mode-tab.active{opacity:1}.mode-tab.active:after{position:absolute;bottom:0;left:0;right:0;height:2px;content:'';background:${JOURNAL_PALETTE.ink};clip-path:polygon(0 25%,35% 0,100% 35%,98% 100%,0 85%)}.brush-tools{position:absolute;top:519px;left:60px;right:60px;display:flex;gap:20px;align-items:center;justify-content:center}.brush-tool{border:0;background:transparent;color:${JOURNAL_PALETTE.ink};width:48px;height:48px;padding:0;display:flex;align-items:center;justify-content:center;position:relative;cursor:pointer}.brush-tool svg{width:46px;height:46px;overflow:visible;pointer-events:none}.brush-tool .tool-paper{fill:#fff8ee;stroke:currentColor;stroke-width:1.5;stroke-linejoin:round}.brush-tool.active .tool-paper{fill:${JOURNAL_PALETTE.button}}.brush-tool:disabled{opacity:.32;cursor:default}.brush-tool:focus-visible{outline:2px solid ${JOURNAL_PALETTE.ink};outline-offset:3px;border-radius:3px}.brush-tool:active:not(:disabled){transform:translateY(1px)}.paint-mode .sticker{pointer-events:none}.paint-mode .artboard{z-index:1}.drawing{position:relative;width:100%;height:100%}
`;
function DrawingToolIcon({
  name
}) {
  return <svg viewBox="0 0 48 48" aria-hidden="true"><path className="tool-paper" d="M4 4.2 17 3.6 29.6 4.7 43 3.4 42.5 17 43.4 30.8 42.6 44 29.1 43.1 16 44 4.5 43.2 5 30 3.6 17Z" />
 <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
 {name === 'brush' ? <><path d="M22 25.5 31.4 11.7Q33 9.6 35 11.1q2.1 1.3.5 3.6L25.8 28.4Z" /><path d="m20.4 27.8 2.3-3.5 4.1 2.8-2.4 3.3Z" fill="#e2ae3d" /><path d="M21 28.4c-5.6-.3-4.7 7.6-8.9 8.7 5.3 1.9 11.6-.1 12.3-6.7Z" fill="#116b48" /><path d="m16 35.1 3.8-2.9" stroke="#fff8ee" strokeWidth="1" /></> : name === 'eraser' ? <><path d="m12.2 29.5 14-18 11.2 8.7-14 17.6-6.5-1Z" /><path d="m18.1 22.1 11 8.5M17 37.8l19-.6" /></> : <><path d="m13.5 17.2 21.2-.7M19.2 16.8l.5-5 9.2.5.2 4.2M16 18.2l1.3 19.2 15-.8 1.1-18.9M21 22.5l.6 10.1M28.5 22l-.5 10.2" /></>}
 </g></svg>;
}
const THEME = `
.paper-grid{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;fill:none;stroke:#67765a;opacity:.31;mask-image:linear-gradient(to bottom,transparent,#000 5%,#000 95%,transparent),linear-gradient(to right,transparent,#000 4%,#000 96%,transparent);mask-composite:intersect}
.paint-canvas{position:relative}

@font-face{font-family:FirSans;src:url('./assets/fonts/FirSans.ttf') format('truetype');font-weight:100 900;font-display:swap}

.app.journal,.stage,.stage.decorate,.stage.result{background:#fff}
.app .surface{inset:calc(env(safe-area-inset-top) + 40px) calc(env(safe-area-inset-right) + 25px) calc(env(safe-area-inset-bottom) + 40px) calc(env(safe-area-inset-left) + 25px)}
.artboard{outline:1px solid #706f5340;outline-offset:1px;border-radius:3px}
.work-title,.mode-tab,.lamp-palette button{font-family:FirSans,PaperSans,sans-serif;font-weight:730}
.work-title{font-size:21px}.mode-tabs{left:32px;right:32px;gap:23px}.mode-tab{font-size:17px;min-height:44px}
.lamp[data-lamp=red]{width:46px;height:46px}.lamp{transform:translate(-50%,-50%);position:absolute;pointer-events:none;z-index:3;width:30px;height:30px;background:radial-gradient(circle closest-side,#fff1aa,rgb(var(--rgb)) 17%,rgba(var(--rgb),.91) 36%,rgba(var(--rgb),.38) 65%,rgba(var(--rgb),0))}
.ink-palette{position:absolute;right:12px;top:521px;display:flex;gap:1px}
.ink-palette button{border:1px solid transparent;background:transparent;padding:8px;border-radius:50%;width:44px;height:44px;display:grid;place-items:center}
.ink-palette button[aria-pressed=true]{border-color:#273e30}
.ink-palette i{width:23px;height:23px;border-radius:50%;box-shadow:inset 0 0 0 1px #172a2417}
.lamp-palette{position:absolute;top:517px;width:100%;display:flex;justify-content:center;gap:18px}.lamp-palette button{background:transparent;border:1px solid transparent;border-radius:50%;padding:5px;width:48px;height:48px}.lamp-palette button[aria-pressed=true]{border-color:#31382e}.lamp-palette i{display:block;width:100%;height:100%;border-radius:50%;background:radial-gradient(circle,#fff3b1,rgb(var(--rgb)) 35%,rgba(var(--rgb),.45) 60%,transparent 74%)}
.app.journal,.app .stage button,.app .stage textarea,.app .stage .notice,.app .stage .work-title{font-family:FirSans,PaperSans,sans-serif}.app .mode-tab,.app .work-title{letter-spacing:-.025em}.app .stage textarea{font-weight:550}

.app.journal:has(.stage.decorate),.app.journal:has(.stage.result){background:#ffffff url('./assets/workshop-ink.webp') center / 100% 100% no-repeat}
.app.journal .stage.decorate{background:transparent}
.stage.decorate .artboard{outline:none;border-radius:0;background:linear-gradient(#545d4b66,#545d4b66) 0 100%/12px 1px no-repeat,linear-gradient(#545d4b66,#545d4b66) 0 100%/1px 12px no-repeat,linear-gradient(#545d4b66,#545d4b66) 100% 100%/12px 1px no-repeat,linear-gradient(#545d4b66,#545d4b66) 100% 100%/1px 12px no-repeat}
.app .stage.decorate .work-title{top:0;left:14px;width:248px;text-align:left;font-weight:810;font-size:36px;line-height:1;letter-spacing:-.035em;color:#161c18;pointer-events:none}
.stage.decorate .tree-title .ink-word:first-child{display:block}
.stage.decorate .tree-title .ink-word:nth-child(2){margin-left:8px}
.stage.decorate .topbar{left:auto;right:8px;top:17px;gap:5px}.stage.decorate .topbar .spacer{display:none}
.stage.decorate .topbar .icon{background:#ffffff;border-radius:50%;width:42px;height:42px;padding:10px;border:1px solid #34413955;color:#15201b}
.stage.decorate .topbar .icon:disabled{opacity:1;color:#7a8375;background:#f7f8f7}.stage.decorate .topbar .finish{transform:none}
.stage.decorate .topbar .finish .stamp-paper{stroke:none;fill:transparent}.stage.decorate .topbar .finish svg{width:28px;height:28px}
.stage.decorate .mode-tabs{left:14px;right:14px;gap:21px;justify-content:flex-start;top:477px}
.app .stage.decorate .mode-tab{font-weight:790;font-size:21px;letter-spacing:-.04em;color:#3f483f;opacity:1}
.app .stage.decorate .mode-tab.active{color:#121b15;transform:rotate(-3deg)}
.stage.decorate .mode-tab.active:after{background:#006b41;height:4px}
.stage.decorate .brush-tools{left:14px;right:auto;justify-content:flex-start;gap:13px}
.stage.decorate .brush-tool{border-radius:50%;background:#ffffff;border:1px solid #616b5766}
.stage.decorate .brush-tool.active{background:#fed368;border-color:#343a2d}.stage.decorate .brush-tool .tool-paper{display:none}
.stage.decorate .brush-tool:disabled{opacity:.55}.stage.decorate .lamp-palette{left:14px;width:auto}

.art-layer{position:absolute;inset:0;pointer-events:none}.art-layer .artboard,.art-layer .sticker{pointer-events:auto}
.stage .paint-canvas{position:absolute;left:${PAINT.x - TREE_AREA.x}px;top:${PAINT.y - TREE_AREA.y}px;width:${PAINT.w}px;height:${PAINT.h}px;mask-image:linear-gradient(to right,transparent,#000 ${PAINT.fadeX}px,#000 calc(100% - ${PAINT.fadeX}px),transparent),linear-gradient(to bottom,transparent,#000 ${PAINT.fadeY}px,#000 calc(100% - ${PAINT.fadeY}px),transparent);mask-composite:intersect}
.stage:not(.paint-mode) .paint-canvas{pointer-events:none}
.stage.result .art-layer{transform-origin:0 0;transform:translate(${CARD_ART.x}px,${CARD_ART.y}px) scale(${CARD_ART.scale})}
.app .stage.decorate .work-title{top:18px;transform:translateY(-50%);margin:0;z-index:5}
.stage.decorate .topbar{top:-4px}.stage.decorate .mode-tabs{top:520px}
.stage.decorate .brush-tools,.stage.decorate .ink-palette{top:570px}.stage.decorate .tray{top:568px;height:51px}.stage.decorate .tray-item{height:51px}.stage.decorate .tray-item img{height:50px}
.stage.result{background:transparent}
.card-stock{position:absolute;left:0;top:0;width:390px;height:560px;background:#fff;box-shadow:0 2px 9px #34382820;pointer-events:none}
.card-stock canvas{position:absolute;left:0;top:0;width:390px;height:72px}
.stage.result .snowfall{z-index:8}.stage.result .snow-speck svg{filter:drop-shadow(0 .45px .55px #45645c6b)}
.stage.result .artboard{outline:0;background:transparent}
.stage.result .postcard-message{left:24px;top:488px;width:342px}
.stage.result .postcard-message textarea{border:none;outline:none;padding:0;text-align:left;font:550 18px/21px FirSans,sans-serif;color:#202820;min-height:44px}
.stage.result .postcard-message textarea::placeholder{color:#53664d;opacity:.87}
.stage.result .topbar{top:560px;left:auto;right:5px;height:38px}
.stage.result .new-box{width:38px;height:38px;padding:0;justify-content:center;border:1px solid #67736480;border-radius:50%;background:#ffffff}
.stage.result .new-box>span{display:none}.stage.result .new-box svg{width:28px;height:28px;padding:5px}
.stage.result .result-actions{top:560px;left:6px;width:auto;gap:8px;justify-content:flex-start}
.stage.result .result-actions .icon{height:38px;width:auto;padding:0 16px;border-radius:22px;border:1px solid #67736480;transform:none;background:#ffffff;font-weight:700;font-size:16px}
.stage.result .result-actions .save{background:#18271d;color:#fff;border-color:#18271d}
.stage.result .card-stock{left:16px;transform:scale(.918);transform-origin:0 0;background:transparent;border:0;box-shadow:none;filter:drop-shadow(0 1px 1px #25332948) drop-shadow(0 2px 4px #2533291c)}
.stage.result .card-stock canvas{height:560px}
.stage.result .art-layer{left:16px;transform:scale(.918) translate(${CARD_ART.x}px,${CARD_ART.y}px) scale(${CARD_ART.scale})}
.stage.result .postcard-message{left:38px;top:448px;transform:scale(.918);transform-origin:0 0}
.stage.result .postcard-message textarea{position:relative;height:70px;text-align:center;font:770 20px/27px FirSans,PaperSans,Arial,sans-serif;color:transparent;caret-color:var(--card-ink);background:transparent}
.wish-art{position:absolute;inset:0;width:342px;height:70px;pointer-events:none}
.postcard-message:focus-within textarea:placeholder-shown+.wish-art{visibility:hidden}
.stock-picker{position:absolute;top:528px;left:16px;right:16px;display:flex;align-items:center;gap:4px;height:40px}
.stock-picker span{margin-right:8px;color:#38453d;font:650 16px FirSans,sans-serif}
.stock-picker button{display:grid;place-items:center;width:38px;height:38px;padding:0;border:0;background:transparent}
.stock-picker i{width:22px;height:22px;border:1px solid #273a3040;border-radius:50%}
.stock-picker button[aria-pressed=true] i{outline:1.5px solid #244a37;outline-offset:3px}
.stage.result .result-actions,.stage.result .topbar{top:580px}
.stage.result .result-actions{left:16px;gap:10px}.stage.result .topbar{right:16px}

`;
function App() {
  const [ink, setInk] = useState('pine');
  const [lamp, setLamp] = useState('gold');
  const [lampEraser, setLampEraser] = useState(false);
  function clearLights() {
    if (!draft.lights.length) return;
    remember();
    setDraft(d => ({
      ...d,
      lights: []
    }));
    setLampEraser(false);
    tone('press');
  }
  function applyLightTool(p) {
    if (lampEraser) {
      let nearest = -1,
        distance = 24;
      draft.lights.forEach((light, index) => {
        const gap = Math.hypot(p.x - light.x, p.y - light.y);
        if (gap <= distance) {
          nearest = index;
          distance = gap;
        }
      });
      if (nearest < 0) return;
      remember();
      setDraft(d => ({
        ...d,
        lights: d.lights.filter((_, index) => index !== nearest)
      }));
      tone('press');
      return;
    }
    remember();
    setDraft(d => ({
      ...d,
      lights: [...d.lights, {
        ...p,
        color: lamp
      }]
    }));
    tone('press');
  }
  const [config, setConfig] = useState(null),
    [draft, setDraft] = useState(freshDraft),
    [selected, setSelected] = useState(null),
    [history, setHistory] = useState([]),
    [ghost, setGhost] = useState(null),
    [scale, setScale] = useState(1),
    [keyboardLift, setKeyboardLift] = useState(0),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    [tool, setTool] = useState('draw'),
    [brush, setBrush] = useState(48),
    [eraser, setEraser] = useState(false),
    [drawing, setDrawing] = useState(false),
    [pageVisible, setPageVisible] = useState(!document.hidden),
    [motionOK, setMotionOK] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const trayRef = useRef(null),
    trayScrollRef = useRef(0),
    trayMotionRef = useRef(0),
    canvasRef = useRef(null),
    paintRef = useRef(null),
    keyboardLiftRef = useRef(0),
    messageRef = useRef(null),
    stageRef = useRef(null),
    surfaceRef = useRef(null),
    dragRef = useRef(null),
    suppressClickRef = useRef(0),
    audioRef = useRef(null),
    exportRef = useRef(0),
    saveLockRef = useRef(false);
  const words = {
      ...WORDS
    },
    tweaks = {
      ...DEFAULT_TWEAKS
    },
    media = {
      ...MEDIA
    };
  for (const i of config?.texts || []) if (typeof i.value === 'string') words[i.id] = i.value;
  for (const i of config?.tweaks || []) if (Object.hasOwnProperty.call(tweaks, i.id) && ['number', 'boolean'].includes(typeof i.value)) tweaks[i.id] = i.value;
  for (const i of config?.images || []) if (Object.hasOwnProperty.call(media, i.id) && typeof i.path === 'string') media[i.id] = i.path;
  const stickerScale = Math.max(.7, Math.min(1.3, Number(tweaks.sticker_scale) || 1)),
    rotationStep = Math.max(1, Math.min(90, Number(tweaks.rotation_step) || 15)),
    isSound = !!tweaks.sound_enabled;
  useEffect(() => {
    let live = true;
    fetch('./game.config.json', {
      cache: 'no-store'
    }).then(r => r.ok ? r.json() : {}).catch(() => ({})).then(c => {
      if (live) {
        setConfig(c);
        const w = c.tweaks?.find(i => i.id === 'brush_width');
        if (w) setBrush(Math.max(12, Math.min(64, Number(w.value) || 48)));
      }
    });
    audioRef.current = makeSoundEngine();
    const q = window.matchMedia('(prefers-reduced-motion: reduce)'),
      update = () => setMotionOK(!q.matches),
      visibility = () => {
        setPageVisible(!document.hidden);
        if (document.hidden) {
          stopTrayScroll();
          audioRef.current?.stop();
          dragRef.current = null;
          setGhost(null);
          paintRef.current = null;
          setDrawing(false);
        }
      };
    q.addEventListener('change', update);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      live = false;
      exportRef.current++;
      stopTrayScroll();
      audioRef.current?.close();
      q.removeEventListener('change', update);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);
  useEffect(() => {
    const el = surfaceRef.current,
      resize = () => setScale(Math.min(el.clientWidth / 390, el.clientHeight / 642));
    resize();
    const o = new ResizeObserver(resize);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  // Every new visit starts blank; returning from the browser's page cache does too.
  useEffect(() => {
    const enter = e => {
      if (e.persisted) restart();
    };
    window.addEventListener('pageshow', enter);
    return () => window.removeEventListener('pageshow', enter);
  }, []);
  useEffect(() => {
    if (!isSound) audioRef.current?.stop();
  }, [isSound]);
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    ctx.setTransform(2, 0, 0, 2, -PAINT.x * 2, -PAINT.y * 2);
    ctx.clearRect(PAINT.x, PAINT.y, PAINT.w, PAINT.h);
    paintStrokes(ctx, draft.strokes);
    if (paintRef.current) paintStrokes(ctx, [paintRef.current.stroke]);
  }, [config, draft.strokes, draft.phase, tool, drawing]);
  useEffect(() => {
    const field = messageRef.current;
    if (!field) return;
    let live = true;
    const fit = () => {
      if (!live) return;
      field.style.height = '20px';
      field.style.height = field.scrollHeight > 21 ? '40px' : '20px';
    };
    fit();
    document.fonts.ready.then(fit);
    return () => {
      live = false;
    };
  }, [config, draft.phase, draft.message]);
  useEffect(() => {
    const v = window.visualViewport;
    if (!v) return;
    const adjust = () => {
      const editing = document.activeElement?.matches('.postcard-message textarea'),
        r = stageRef.current?.getBoundingClientRect(),
        next = editing && r ? Math.max(0, r.top + keyboardLiftRef.current + 584 * r.width / 390 - (v.offsetTop + v.height - 16)) : 0;
      keyboardLiftRef.current = next;
      setKeyboardLift(next);
    };
    v.addEventListener('resize', adjust);
    v.addEventListener('scroll', adjust);
    document.addEventListener('focusin', adjust);
    document.addEventListener('focusout', adjust);
    return () => {
      v.removeEventListener('resize', adjust);
      v.removeEventListener('scroll', adjust);
      document.removeEventListener('focusin', adjust);
      document.removeEventListener('focusout', adjust);
    };
  }, [scale]);
  useEffect(() => {
    const tray = trayRef.current;
    if (!tray) return;
    tray.scrollLeft = trayScrollRef.current;
    const wheel = e => {
      stopTrayScroll();
      const amount = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      tray.scrollLeft += amount * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? tray.clientWidth : 1) / scale;
      e.preventDefault();
    };
    tray.addEventListener('wheel', wheel, {
      passive: false
    });
    return () => tray.removeEventListener('wheel', wheel);
  }, [tool, scale, config, draft.phase]);
  function beginTrayPan(e) {
    if (e.target !== e.currentTarget || dragRef.current || e.button !== 0 && e.pointerType !== 'touch') return;
    stopTrayScroll();
    const pos = point(e);
    dragRef.current = {
      id: null,
      origin: 'tray',
      mode: 'scroll',
      points: new Map([[e.pointerId, pos]]),
      start: pos,
      moved: false,
      scrollStart: trayRef.current.scrollLeft,
      scrollVelocity: 0,
      scrollTime: performance.now()
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
    e.stopPropagation();
  }
  function stopTrayScroll() {
    cancelAnimationFrame(trayMotionRef.current);
    trayMotionRef.current = 0;
  }
  function glideTray(velocity) {
    stopTrayScroll();
    if (!motionOK) return;
    let previous = performance.now(),
      speed = Math.max(-1.8, Math.min(1.8, velocity));
    const step = now => {
      const tray = trayRef.current;
      if (!tray) return;
      const dt = Math.min(32, now - previous);
      previous = now;
      const old = tray.scrollLeft;
      tray.scrollLeft += speed * dt;
      speed *= Math.pow(.89, dt / 16.67);
      if (Math.abs(speed) > .015 && Math.abs(tray.scrollLeft - old) > .01) trayMotionRef.current = requestAnimationFrame(step);else trayMotionRef.current = 0;
    };
    if (Math.abs(speed) > .015) trayMotionRef.current = requestAnimationFrame(step);
  }
  function tone(kind) {
    audioRef.current?.play(kind, isSound);
  }
  function point(e) {
    const r = stageRef.current.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) * 390 / r.width,
      y: (e.clientY - r.top) * 598 / r.height
    };
  }
  function snapshot() {
    return {
      placed: draft.placed,
      strokes: draft.strokes,
      lights: draft.lights
    };
  }
  function remember() {
    setHistory(h => [...h.slice(-29), snapshot()]);
  }
  function commitPlacement(next) {
    remember();
    setDraft(d => ({
      ...d,
      placed: next
    }));
    setNotice('');
  }
  function undo() {
    if (!history.length) return;
    const previous = history[history.length - 1];
    setDraft(d => ({
      ...d,
      ...previous
    }));
    setHistory(h => h.slice(0, -1));
    setSelected(null);
    setNotice('');
  }
  function clearDrawing() {
    if (drawing || !draft.strokes.length) return;
    audioRef.current?.stopBrush();
    remember();
    paintRef.current = null;
    setDraft(d => ({
      ...d,
      strokes: []
    }));
    setEraser(false);
    setSelected(null);
    setNotice('');
  }
  function canvasPoint(e) {
    const p = point(e);
    return {
      x: Math.max(PAINT.x, Math.min(PAINT.x + PAINT.w, p.x)),
      y: Math.max(PAINT.y, Math.min(PAINT.y + PAINT.h, p.y))
    };
  }
  function beginPaint(e) {
    if (draft.phase !== 'decorate' || tool !== 'draw' || paintRef.current || e.button !== 0 && e.pointerType !== 'touch') return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = canvasPoint(e);
    paintRef.current = {
      pointerId: e.pointerId,
      audioTime: performance.now(),
      stroke: {
        width: brush,
        color: ink,
        erase: eraser,
        seed: Math.floor(Math.random() * 65536),
        points: [p]
      }
    };
    setDrawing(true);
    setSelected(null);
    audioRef.current?.brush(.18, eraser, isSound);
    const c = canvasRef.current.getContext('2d');
    paintSegment(c, paintRef.current.stroke, p, p, 0);
  }
  function movePaint(e) {
    const active = paintRef.current;
    if (!active || active.pointerId !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    const events = e.nativeEvent.getCoalescedEvents?.();
    const samples = events?.length ? events : [e];
    let travelled = 0;
    for (const event of samples) {
      const p = canvasPoint(event),
        s = active.stroke,
        last = s.points[s.points.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) < 1 || s.points.length >= 1200) continue;
      travelled += Math.hypot(p.x - last.x, p.y - last.y);
      p.distance = (last.distance || 0) + Math.hypot(p.x - last.x, p.y - last.y);
      s.points.push(p);
      paintSegment(canvasRef.current.getContext('2d'), s, last, p, s.points.length - 1);
    }
    if (travelled) {
      const now = performance.now();
      audioRef.current?.brush(travelled / Math.max(8, now - active.audioTime), active.stroke.erase, isSound);
      active.audioTime = now;
    }
  }
  function endPaint(e, cancel = false) {
    const active = paintRef.current;
    if (!active || active.pointerId !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    audioRef.current?.stopBrush();
    paintRef.current = null;
    setDrawing(false);
    suppressClickRef.current = Date.now() + 400;
    if (!cancel) {
      remember();
      setDraft(d => ({
        ...d,
        strokes: [...d.strokes, active.stroke]
      }));
      setNotice('');
    }
  }
  function setMode(mode) {
    audioRef.current?.stopBrush();
    stopTrayScroll();
    suppressClickRef.current = 0;
    dragRef.current = null;
    paintRef.current = null;
    setDrawing(false);
    setGhost(null);
    setSelected(null);
    setTool(mode);
    setNotice('');
  }
  function bounded(item, p) {
    const radians = (p.angle || 0) * Math.PI / 180,
      diagonal = Math.abs(Math.cos(radians)) + Math.abs(Math.sin(radians));
    const zoom = Math.max(.35, Math.min(2.8, (Math.min(TREE_AREA.w, TREE_AREA.h) - 12) / (item.size * stickerScale * diagonal), p.zoom || 1));
    const half = item.size * stickerScale * zoom * diagonal / 2;
    return {
      ...p,
      zoom,
      x: Math.max(TREE_AREA.x + half, Math.min(TREE_AREA.x + TREE_AREA.w - half, p.x)),
      y: Math.max(TREE_AREA.y + half, Math.min(TREE_AREA.y + TREE_AREA.h - half, p.y))
    };
  }
  function place(id, p, angle, zoom) {
    const item = ITEMS.find(i => i.id === id),
      old = draft.placed.find(x => x.id === id);
    const pose = bounded(item, {
      id,
      ...p,
      angle: angle ?? old?.angle ?? item.angle,
      zoom: zoom ?? old?.zoom ?? 1
    });
    commitPlacement([...draft.placed.filter(x => x.id !== id), pose]);
    setSelected(id);
    tone('place');
  }
  function pinchFrame(points) {
    const [a, b] = [...points.values()];
    return {
      mid: {
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2
      },
      distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
      angle: Math.atan2(b.y - a.y, b.x - a.x)
    };
  }
  function beginDrag(e, id, origin) {
    if (tool !== 'stickers' || draft.phase !== 'decorate' || e.button !== 0 && e.pointerType !== 'touch') return;
    if (origin === 'tray') {
      stopTrayScroll();
      suppressClickRef.current = 0;
    }
    const pos = point(e),
      existing = dragRef.current;
    if (existing) {
      if (e.pointerType !== 'touch' || existing.origin !== 'tree' || existing.points.size !== 1 || existing.points.has(e.pointerId)) return;
      existing.points.set(e.pointerId, pos);
      existing.pinch = {
        ...pinchFrame(existing.points),
        pose: {
          ...existing.live
        }
      };
      existing.moved = true;
      setGhost({
        ...existing.live
      });
      e.currentTarget.setPointerCapture(e.pointerId);
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const item = ITEMS.find(i => i.id === id),
      placed = draft.placed.find(x => x.id === id),
      live = origin === 'tree' && placed ? {
        ...placed,
        zoom: placed.zoom || 1
      } : {
        id,
        ...pos,
        angle: placed?.angle ?? item.angle,
        zoom: placed?.zoom || 1
      };
    if (origin === 'tree') setSelected(id);
    dragRef.current = {
      id,
      origin,
      mode: origin === 'tray' ? 'pending' : 'drag',
      scrollStart: trayRef.current?.scrollLeft || 0,
      scrollVelocity: 0,
      scrollTime: performance.now(),
      points: new Map([[e.pointerId, pos]]),
      start: pos,
      moved: false,
      live,
      offset: {
        x: pos.x - live.x,
        y: pos.y - live.y
      },
      pinch: null
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
    e.stopPropagation();
  }
  function moveDrag(e) {
    const d = dragRef.current;
    if (!d || !d.points.has(e.pointerId)) return;
    const pos = point(e);
    d.points.set(e.pointerId, pos);
    const item = ITEMS.find(i => i.id === d.id);
    // Lock the first intentional movement: sideways browses, vertical lifts a sticker.
    if (d.origin === 'tray' && d.mode !== 'drag') {
      const dx = pos.x - d.start.x,
        dy = pos.y - d.start.y;
      if (d.mode === 'pending') {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 7) return;
        d.mode = Math.abs(dx) > Math.abs(dy) ? 'scroll' : 'drag';
        if (d.mode === 'scroll') setSelected(null);else setSelected(d.id);
      }
      if (d.mode === 'scroll') {
        const tray = trayRef.current,
          now = performance.now();
        if (tray) {
          const previous = tray.scrollLeft;
          tray.scrollLeft = d.scrollStart - dx;
          d.scrollVelocity = (tray.scrollLeft - previous) / Math.max(8, now - d.scrollTime);
        }
        d.scrollTime = now;
        d.moved = true;
        e.preventDefault();
        return;
      }
    }
    if (d.points.size === 2 && d.pinch) {
      const now = pinchFrame(d.points),
        base = d.pinch,
        delta = Math.atan2(Math.sin(now.angle - base.angle), Math.cos(now.angle - base.angle));
      const angle = base.pose.angle + delta * 180 / Math.PI;
      const candidate = bounded(item, {
        ...base.pose,
        angle,
        zoom: base.pose.zoom * now.distance / base.distance
      });
      const ratio = candidate.zoom / base.pose.zoom,
        dx = base.pose.x - base.mid.x,
        dy = base.pose.y - base.mid.y;
      d.live = bounded(item, {
        ...candidate,
        x: now.mid.x + (dx * Math.cos(delta) - dy * Math.sin(delta)) * ratio,
        y: now.mid.y + (dx * Math.sin(delta) + dy * Math.cos(delta)) * ratio
      });
      d.moved = true;
    } else {
      if (Math.hypot(pos.x - d.start.x, pos.y - d.start.y) > 5) d.moved = true;
      if (d.moved) {
        const next = {
          ...d.live,
          x: pos.x - d.offset.x,
          y: pos.y - d.offset.y
        };
        d.live = d.origin === 'tree' ? bounded(item, next) : next;
      }
    }
    if (d.moved) {
      if (!d.liftSound) {
        tone('lift');
        d.liftSound = true;
      }
      setGhost({
        ...d.live
      });
    }
    e.preventDefault();
  }
  function endDrag(e, cancel = false) {
    const d = dragRef.current;
    if (!d || !d.points.has(e.pointerId)) return;
    if (cancel) {
      dragRef.current = null;
      setGhost(null);
      suppressClickRef.current = Date.now() + 400;
      return;
    }
    d.points.delete(e.pointerId);
    if (d.points.size) {
      const pos = [...d.points.values()][0];
      d.pinch = null;
      d.start = pos;
      d.offset = {
        x: pos.x - d.live.x,
        y: pos.y - d.live.y
      };
      return;
    }
    dragRef.current = null;
    setGhost(null);
    if (d.origin === 'tray' && d.mode === 'scroll') {
      suppressClickRef.current = Date.now() + 400;
      if (performance.now() - d.scrollTime < 90) glideTray(d.scrollVelocity);
      return;
    }
    if (!d.moved) {
      if (d.origin === 'tray') {
        setSelected(d.id);
        tone('lift');
      }
      return;
    }
    suppressClickRef.current = Date.now() + 400;
    const pos = point(e);
    if (d.origin === 'tree' || inTree(pos)) place(d.id, d.live, d.live.angle, d.live.zoom);
  }
  function stagePointerDown(e) {
    const d = dragRef.current,
      pos = point(e);
    if (d && e.pointerType === 'touch' && inTree(pos)) beginDrag(e, d.id, 'tree');
  }
  function remove() {
    if (selected) {
      dragRef.current = null;
      setGhost(null);
      commitPlacement(draft.placed.filter(p => p.id !== selected));
      setSelected(null);
    }
  }
  function onStickerKey(e, id) {
    setSelected(id);
    const p = draft.placed.find(x => x.id === id);
    if (!p) return;
    const steps = {
      ArrowLeft: [-5, 0],
      ArrowRight: [5, 0],
      ArrowUp: [0, -5],
      ArrowDown: [0, 5]
    };
    if (steps[e.key]) {
      e.preventDefault();
      const [x, y] = steps[e.key];
      place(id, {
        x: p.x + x,
        y: p.y + y
      });
    }
    if (e.key === 'r' || e.key === 'R') {
      e.preventDefault();
      place(id, p, p.angle + rotationStep);
    }
    if (['+', '=', '-', '_'].includes(e.key)) {
      e.preventDefault();
      place(id, p, p.angle, (p.zoom || 1) * (['-', '_'].includes(e.key) ? 1 / 1.12 : 1.12));
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      commitPlacement(draft.placed.filter(x => x.id !== id));
      setSelected(null);
    }
  }
  function restart() {
    setInk('pine');
    setLamp('gold');
    setLampEraser(false);
    stopTrayScroll();
    trayScrollRef.current = 0;
    exportRef.current++;
    paintRef.current = null;
    dragRef.current = null;
    setDrawing(false);
    setDraft(freshDraft());
    setHistory([]);
    setSelected(null);
    setGhost(null);
    setTool('draw');
    setEraser(false);
    saveLockRef.current = false;
    setBusy(false);
    setNotice('');
    audioRef.current?.reset();
  }
  function finish() {
    audioRef.current?.stopBrush();
    if (!draft.strokes.some(s => !s.erase)) {
      setNotice(words.emptyHint);
      return;
    }
    setSelected(null);
    setDraft(d => ({
      ...d,
      phase: 'result'
    }));
    tone('finish');
  }
  async function save() {
    if (saveLockRef.current) return;
    if (document.activeElement?.matches('.postcard-message textarea')) document.activeElement.blur();
    saveLockRef.current = true;
    setBusy(true);
    setNotice('');
    const token = ++exportRef.current;
    try {
      const url = await exportTree(media, draft.placed, stickerScale, draft.message, words.postcardTitle, draft.strokes, draft.lights, draft.paperColor || PAPER_COLORS[0][1]);
      if (token !== exportRef.current) return;
      if (typeof window.tt?.saveDataURL !== 'function') {
        const link = document.createElement('a');
        link.download = 'my-christmas-postcard.png';
        link.href = url;
        document.body.appendChild(link);
        try {
          link.click();
        } finally {
          link.remove();
        }
        return;
      }
      await new Promise((resolve, reject) => window.tt.saveDataURL({
        dataURL: url,
        filename: 'my-christmas-postcard',
        extension: 'png',
        saveToAlbum: 'image',
        success: resolve,
        fail: reject
      }));
    } catch {
      if (token === exportRef.current) setNotice(words.saveFailed);
    } finally {
      if (token === exportRef.current) {
        saveLockRef.current = false;
        setBusy(false);
      }
    }
  }
  function renderSticker(p, ghostMode = false) {
    const item = ITEMS.find(i => i.id === p.id),
      size = item.size * stickerScale * (p.zoom || 1);
    return <button key={ghostMode ? 'ghost' : p.id} type="button" data-sticker={ghostMode ? undefined : p.id} data-x={p.x} data-y={p.y} data-angle={p.angle} data-zoom={p.zoom || 1} className={`sticker ${selected === p.id && draft.phase === 'decorate' ? 'selected' : ''} ${ghostMode ? 'dragging' : ''}`} aria-label={item.name + (draft.phase === 'decorate' ? '. Pinch to resize and turn. Keyboard: plus/minus to resize, R to rotate.' : '')} tabIndex={draft.phase === 'decorate' && tool === 'stickers' && !ghostMode ? 0 : -1} style={{
      left: p.x - size / 2,
      top: p.y - size / 2,
      width: size,
      height: size,
      transform: `rotate(${p.angle}deg)`,
      opacity: !ghostMode && ghost?.id === p.id ? 0 : 1,
      pointerEvents: draft.phase === 'result' ? 'none' : undefined
    }} onPointerDown={e => {
      if (draft.phase === 'decorate' && tool === 'stickers') beginDrag(e, p.id, 'tree');
    }} onKeyDown={e => onStickerKey(e, p.id)}><img src={media[p.id]} alt="" draggable="false" /></button>;
  }
  const picked = draft.phase === 'decorate' && tool === 'stickers' ? ghost?.id === selected ? ghost : draft.placed.find(p => p.id === selected) : null;
  const pickedItem = picked ? ITEMS.find(i => i.id === picked.id) : null,
    pickedExtent = picked ? pickedItem.size * stickerScale * (picked.zoom || 1) * (Math.abs(Math.cos(picked.angle * Math.PI / 180)) + Math.abs(Math.sin(picked.angle * Math.PI / 180))) / 2 : 0;
  return <><style>{CSS + POSTCARD_CSS + THEME}</style><main className="app journal" data-ready={config !== null}><div className="surface" ref={surfaceRef}><div ref={stageRef} className={`stage ${draft.phase} ${tool === 'draw' && draft.phase === 'decorate' ? 'paint-mode' : ''}`} style={{
          transform: `translate(-50%,-50%) translateY(${-keyboardLift}px) scale(${scale})`
        }} data-phase={draft.phase} data-tool={tool} data-strokes={draft.strokes.length} data-placed={draft.placed.length} onPointerDown={stagePointerDown} onPointerMove={moveDrag} onPointerUp={e => endDrag(e)} onPointerCancel={e => endDrag(e, true)}>
 {!config ? <div className="loading">{words.loading}</div> : <>
 {draft.phase === 'result' && <CardStock title={words.postcardTitle} tint={draft.paperColor || PAPER_COLORS[0][1]} />}
 <header className="topbar">{draft.phase === 'result' ? <button className="icon new-box" data-action="new-card" aria-label={words.newCard} onClick={restart}><Icon name="restart" /><HandText>{words.newCard}</HandText></button> : <><button className="icon" data-action="undo" aria-label={words.undo} disabled={!history.length || drawing} onClick={undo}><Icon name="undo" /></button><span className="spacer" /><button className="icon finish" data-action="finish" aria-label={words.finish} disabled={!draft.strokes.some(s => !s.erase) || drawing} onClick={finish}><Icon name="check" /></button></>}</header>
 {draft.phase === 'decorate' && <h1 className={tool === 'draw' ? 'work-title tree-title' : 'work-title'}>
 {tool === 'lights' ? <><span className="hint-line"><HandText strength={.65}>タップして</HandText></span><span className="hint-line"><HandText strength={.65}>{lampEraser ? "ライトを消す" : "ライトをつける"}</HandText></span></> : <HandText strength={.65}>{tool === 'draw' ? words.title : words.decorateHint}</HandText>}
 </h1>}
 <div className="art-layer">
 <div className="artboard" data-action="tree" role={tool !== 'draw' && draft.phase === 'decorate' ? 'button' : 'group'} aria-label="手描きのクリスマスツリー" tabIndex={tool !== 'draw' && draft.phase === 'decorate' ? 0 : -1} onClick={e => {
                if (draft.phase === 'decorate' && tool === 'lights') {
                  applyLightTool(point(e));
                  return;
                }
                if (draft.phase === 'decorate' && tool === 'stickers' && Date.now() > suppressClickRef.current && !dragRef.current) {
                  if (selected && !draft.placed.some(p => p.id === selected)) place(selected, point(e));else setSelected(null);
                }
              }} onKeyDown={e => {
                if (draft.phase === 'decorate' && tool === 'lights' && ['Enter', ' '].includes(e.key)) {
                  e.preventDefault();
                  applyLightTool(lampEraser ? draft.lights[draft.lights.length - 1] || {
                    x: 195,
                    y: 245
                  } : {
                    x: 195,
                    y: 245
                  });
                  return;
                }
                if (draft.phase === 'decorate' && tool === 'stickers' && (e.key === 'Enter' || e.key === ' ') && selected) {
                  e.preventDefault();
                  place(selected, {
                    x: 195,
                    y: 245
                  });
                }
              }}>
 {draft.phase === 'decorate' && <PaperGrid />}
 <canvas className="paint-canvas" ref={canvasRef} width={PAINT.w * 2} height={PAINT.h * 2} aria-label={"描画色：" + INKS[ink].label.toLowerCase()} onPointerDown={beginPaint} onPointerMove={movePaint} onPointerUp={e => endPaint(e)} onPointerCancel={e => endPaint(e, true)} />

 </div>
 {draft.lights.map((l, i) => <span key={i} className="lamp" data-lamp={l.color} style={{
                left: l.x,
                top: l.y,
                '--rgb': lightRGB[l.color]
              }} />)}
 {draft.placed.map(p => renderSticker(p))}{ghost && renderSticker(ghost, true)}
 {draft.phase === 'result' && <Snowfall moving={motionOK && pageVisible} tint={draft.paperColor} />}
 </div>
 {picked && <div className="selection-frame" aria-hidden="true" style={{
              left: picked.x - pickedExtent,
              top: picked.y - pickedExtent,
              width: pickedExtent * 2,
              height: pickedExtent * 2
            }} />}
 {picked && <button className="sticker-close" data-action="remove" aria-label={words.remove} style={{
              left: Math.max(TREE_AREA.x + 16, Math.min(TREE_AREA.x + TREE_AREA.w - 16, picked.x + pickedExtent + 2)) - 16,
              top: Math.max(TREE_AREA.y + 16, Math.min(TREE_AREA.y + TREE_AREA.h - 16, picked.y - pickedExtent - 2)) - 16
            }} onPointerDown={e => e.stopPropagation()} onClick={e => {
              e.stopPropagation();
              remove();
            }}><svg viewBox="0 0 24 24"><path d="M12 2C18 1 22 6 22 12s-4 10-10 10S2 18 2 12 5 1 12 2Z" fill="#fff8ed" stroke={JOURNAL_PALETTE.ink} strokeWidth="1.5" /><path d="m8 8 8 8m.3-8.4-8.5 8" fill="none" stroke={JOURNAL_PALETTE.ink} strokeWidth="2" strokeLinecap="round" /></svg></button>}
 {draft.phase === 'decorate' && <><div className="mode-tabs" role="group" aria-label="制作ツール"><button className={`mode-tab ${tool === 'draw' ? 'active' : ''}`} data-action="draw-mode" aria-pressed={tool === 'draw'} onClick={() => setMode('draw')}>{words.draw}</button><button className={`mode-tab ${tool === 'lights' ? 'active' : ''}`} data-action="lights" aria-pressed={tool === 'lights'} onClick={() => setMode('lights')}>ライト</button><button className={`mode-tab ${tool === 'stickers' ? 'active' : ''}`} data-action="sticker-mode" aria-pressed={tool === 'stickers'} onClick={() => setMode('stickers')}>{words.stickers}</button></div>
 {tool === 'draw' ? <><div className="brush-tools" role="group" aria-label="お絵描きツール"><button className={`brush-tool ${!eraser ? 'active' : ''}`} data-action="brush" aria-label={words.paint} aria-pressed={!eraser} disabled={drawing} onClick={() => setEraser(false)}><DrawingToolIcon name="brush" /></button><button className={`brush-tool ${eraser ? 'active' : ''}`} data-action="eraser" aria-label={words.erase} aria-pressed={eraser} disabled={drawing} onClick={() => setEraser(true)}><DrawingToolIcon name="eraser" /></button><button className="brush-tool" data-action="clear-drawing" aria-label={words.clear} disabled={!draft.strokes.length || drawing} onClick={clearDrawing}><DrawingToolIcon name="delete" /></button></div><div className="ink-palette" role="group" aria-label="ツリーの色">{Object.entries(INKS).map(([id, pigment]) => <button key={id} data-ink={id} aria-label={pigment.label} aria-pressed={ink === id && !eraser} disabled={drawing} onClick={() => {
                    setInk(id);
                    setEraser(false);
                  }}><i style={{
                      backgroundColor: pigment.base
                    }} /></button>)}</div></> : tool === 'lights' ? <><div className="brush-tools" role="group" aria-label="ライトの操作">
 <button className={`brush-tool ${!lampEraser ? 'active' : ''}`} data-action="place-light" aria-label="ライトをつける" aria-pressed={!lampEraser} onClick={() => setLampEraser(false)}><DrawingToolIcon name="brush" /></button>
 <button className={`brush-tool ${lampEraser ? 'active' : ''}`} data-action="erase-light" aria-label="ライトを1つ消す" aria-pressed={lampEraser} onClick={() => setLampEraser(true)}><DrawingToolIcon name="eraser" /></button>
 <button className="brush-tool" data-action="clear-lights" aria-label="ライトをすべて消す" disabled={!draft.lights.length} onClick={clearLights}><DrawingToolIcon name="delete" /></button></div>
 <div className="ink-palette" role="group" aria-label="ライトの色">{['gold', 'red'].map(c => <button key={c} data-color={c} aria-label={c === 'gold' ? "暖かい黄色のライト" : "赤いライト"} aria-pressed={lamp === c && !lampEraser} onClick={() => {
                    setLamp(c);
                    setLampEraser(false);
                  }}><i style={{
                      backgroundColor: 'rgb(' + lightRGB[c] + ')'
                    }} /></button>)}</div></> : <><section ref={trayRef} className="tray" aria-label="クリスマスシール一覧" onPointerDown={beginTrayPan} onScroll={e => {
                  trayScrollRef.current = e.currentTarget.scrollLeft;
                }}>{ITEMS.map(item => <button key={item.id} className={`tray-item ${draft.placed.some(p => p.id === item.id) ? 'used' : ''} ${selected === item.id ? 'chosen' : ''}`} data-tray={item.id} aria-label={item.name} aria-pressed={selected === item.id} onPointerDown={e => beginDrag(e, item.id, 'tray')} onClick={e => {
                    if (e.detail === 0) {
                      setSelected(item.id);
                      tone('lift');
                    }
                  }}><img src={media[item.id]} alt="" draggable="false" /></button>)}</section></>}
 </>}
 {draft.phase === 'result' && <><label className="postcard-message" style={{
                '--card-ink': cardInk(draft.paperColor)
              }} htmlFor="postcard-wish"><span className="sr-only">{words.messageHint}</span><textarea ref={messageRef} id="postcard-wish" placeholder=" " data-action="message" aria-label={words.messageHint} value={draft.message} maxLength={80} rows={2} spellCheck="false" onPointerDown={e => e.stopPropagation()} onChange={e => setDraft(d => ({
                  ...d,
                  message: cleanMessage(e.target.value),
                  messageEdited: true
                }))} /><WishFieldArt text={draft.message || words.messageHint} ink={cardInk(draft.paperColor)} inputRef={messageRef} /></label><div className="stock-picker" role="group" aria-label="カード用紙の色"><span>用紙</span>{PAPER_COLORS.map(([label, color]) => <button key={color} aria-label={label} aria-pressed={(draft.paperColor || PAPER_COLORS[0][1]) === color} onClick={() => setDraft(d => ({
                  ...d,
                  paperColor: color
                }))}><i style={{
                    background: color
                  }} /></button>)}</div><div className="result-actions"><button className="icon" data-action="edit" aria-label={words.edit} onClick={() => {
                  setDraft(d => ({
                    ...d,
                    phase: 'decorate'
                  }));
                  setNotice('');
                }}><span>編集</span></button><button className="icon save" data-action="save" aria-label={words.save} disabled={busy} onClick={save}><span>{words.save}</span></button></div></>}

 {notice && <p className="notice" role="status">{notice}</p>}
 </>}
 </div></div></main></>;
}
createRoot(document.getElementById('root')).render(<App />);

// Bundled Japanese glyph fallback is part of editable game source.
{
  const css = document.createElement("style");
  css.textContent = "@font-face{font-family:FloraJP;src:url(\"./assets/flora-jp.woff\");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}body,button,input,textarea,select,h1,h2,h3{font-family:FloraJP,system-ui,sans-serif}html[lang=ja]{line-break:strict}";
  document.head.appendChild(css);
}
document.documentElement.lang = "ja";
