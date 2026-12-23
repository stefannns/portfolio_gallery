import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

// One fixed pair per numbered door, in the order supplied with the artwork.
const SOCKS = [{
  id: 'sock-frost',
  name: "初霜と雪の結晶の靴下",
  path: './assets/sock-frost.webp',
  center: [50.6, 51.2]
}, {
  id: 'sock-robin',
  name: "コマドリの靴下",
  path: './assets/sock-robin.webp',
  center: [47.4, 50.0]
}, {
  id: 'sock-fir',
  name: "小さなモミの森の靴下",
  path: './assets/sock-fir.webp',
  center: [47.1, 50.2]
}, {
  id: 'sock-snowman',
  name: "しましま雪だるまの靴下",
  path: './assets/sock-snowman.webp',
  center: [53.2, 50.1]
}, {
  id: 'sock-skate',
  name: "仲良しペンギンの靴下",
  path: './assets/sock-skate.webp',
  center: [47.4, 49.9]
}, {
  id: 'sock-sledge',
  name: "赤いそりの靴下",
  path: './assets/sock-sledge.webp',
  center: [47.7, 49.8]
}, {
  id: 'sock-dachshund',
  name: "ダックスフンドの靴下",
  path: './assets/sock-dachshund.webp',
  center: [50.1, 49.1]
}, {
  id: 'sock-cocoa',
  name: "ホットココアの靴下",
  path: './assets/sock-cocoa.webp',
  center: [47.5, 50.1]
}, {
  id: 'sock-gingerbread',
  name: "ジンジャーブレッドの靴下",
  path: './assets/sock-gingerbread.webp',
  center: [52.3, 49.5]
}, {
  id: 'sock-lights',
  name: "クリスマスのイルミネーションの靴下",
  path: './assets/sock-lights.webp',
  center: [47.4, 50.0]
}, {
  id: 'sock-mail',
  name: "ヒイラギのチェック柄の靴下",
  path: './assets/sock-mail.webp',
  center: [47.2, 50.2]
}, {
  id: 'sock-star',
  name: "雪降る青い夜の靴下",
  path: './assets/sock-star.webp',
  center: [47.2, 50.2]
}];
const MEDIA = {
  box: './assets/box.webp',
  ...Object.fromEntries(SOCKS.map(sock => [sock.id, sock.path]))
};
const JOURNAL_PALETTE = {
  background: '#fceae8',
  rule: '#a77663',
  ruleOpacity: .22,
  ink: '#704b3e',
  button: '#f4a6c5'
};
// Shared by live editing, idle preview, hit testing and export. Sticker sizes stay unchanged.
const TREE_AREA = {
  x: 14,
  y: 74,
  w: 362,
  h: 396
};
function HandText({
  children
}) {
  const text = String(children);
  let count = 0;
  return <span aria-label={text}>{text.split(/(\s+)/).map((word, i) => /\s+/.test(word) ? word : <span className="ink-word" aria-hidden="true" key={i}>{[...word].map((letter, j) => {
        const n = count++;
        return <span className="ink-letter" key={j} style={{
          transform: `translateY(${[0, .3, -.4, .2, -.2][n % 5]}px) rotate(${[-1.3, .8, -.4, 1.1, 0, -.7][n % 6]}deg)`
        }}>{letter}</span>;
      })}</span>)}</span>;
}
function DoodleTitle({
  children
}) {
  const title = String(children);
  const asset = null;
  return asset ? <img className="doodle-wordmark" src={asset} alt={title} /> : <HandText>{title}</HandText>;
}
function shuffled(values) {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
// The score has a one-time camera pickup and a sample-aligned, 24-bar room loop.
const SCORE_PICKUP = 2.15;
const SCORE_LOOP_START = 4.65;
const SCORE_LOOP_END = 64.65;
const SCORE_GAIN = .36;
function makeTownScore(sfx) {
  const ctx = sfx?.ctx;
  let phase = 'off',
    voice = null,
    bus = null,
    offset = 0,
    clock = 0,
    introAt = 0,
    loading = false,
    disposed = false;
  function pause() {
    if (!voice) return;
    offset += Math.max(0, ctx.currentTime - clock);
    if (offset >= SCORE_LOOP_END) offset = SCORE_LOOP_START + (offset - SCORE_LOOP_START) % (SCORE_LOOP_END - SCORE_LOOP_START);
    voice.stop();
    voice.disconnect();
    bus.disconnect();
    voice = null;
    bus = null;
  }
  function sync() {
    if (disposed || !ctx || phase === 'off' || sfx.muted || document.hidden) {
      pause();
      return;
    }
    if (voice || ctx.state !== 'running') return;
    const buffer = sfx.buffers.town_waltz;
    if (!buffer) {
      if (!loading && !sfx.fallbackKeys.town_waltz) {
        loading = true;
        sfx.load('town_waltz').then(() => {
          loading = false;
          if (sfx.buffers.town_waltz) sync();
        }, () => {
          loading = false;
        });
      }
      return;
    }
    if (phase === 'intro' && offset === 0) {
      const elapsed = (performance.now() - introAt) / 1000;
      if (elapsed > .045) offset = Math.min(elapsed, SCORE_PICKUP);
    }
    if (phase === 'room' && offset < SCORE_PICKUP) offset = SCORE_LOOP_START;
    bus = ctx.createGain();
    bus.connect(ctx.destination);
    voice = ctx.createBufferSource();
    voice.buffer = buffer;
    voice.loop = true;
    voice.loopStart = SCORE_LOOP_START;
    voice.loopEnd = Math.min(SCORE_LOOP_END, buffer.duration);
    voice.connect(bus);
    clock = ctx.currentTime;
    bus.gain.setValueAtTime(.0001, clock);
    bus.gain.linearRampToValueAtTime(SCORE_GAIN, clock + (offset === 0 ? .018 : .09));
    voice.start(clock, offset);
  }
  ctx?.addEventListener('statechange', sync);
  document.addEventListener('visibilitychange', sync);
  return {
    set(next) {
      if (next !== phase) {
        if (next === 'off' || next === 'intro') {
          pause();
          offset = 0;
        }
        if (next === 'intro') introAt = performance.now();
        phase = next;
      }
      sync();
    },
    duck() {
      if (!bus) return;
      const t = ctx.currentTime,
        g = bus.gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(SCORE_GAIN * .40, t + .037);
      g.setValueAtTime(SCORE_GAIN * .40, t + .31);
      g.linearRampToValueAtTime(SCORE_GAIN, t + .78);
    },
    close() {
      disposed = true;
      pause();
      ctx?.removeEventListener('statechange', sync);
      document.removeEventListener('visibilitychange', sync);
    }
  };
}
function makeSoundEngine() {
  const sfx = window.SFX;
  let closed = false;
  const windKeys = ['wind_open_1', 'wind_open_2', 'wind_open_3', 'wind_open_4'];
  let windBag = [],
    lastWindChoice = null,
    lastWindVoice = null;
  // Short varied reveals; one longer chime when the collection appears.
  sfx?.register({
    town_waltz: {
      path: './assets/paper-town-waltz.m4a'
    },
    paper_pull: {
      path: './assets/sfx_paper_pull.wav',
      gain: .32
    },
    wind_open_1: {
      path: './assets/sfx_wind_open_1.wav',
      gain: .22
    },
    wind_open_2: {
      path: './assets/sfx_wind_open_2.wav',
      gain: .22
    },
    wind_open_3: {
      path: './assets/sfx_wind_open_3.wav',
      gain: .22
    },
    wind_open_4: {
      path: './assets/sfx_wind_open_4.wav',
      gain: .22
    }
  });
  const score = makeTownScore(sfx);
  function stop() {
    sfx?.stopAll();
  }
  function nextWind() {
    windBag = windBag.filter(key => sfx.buffers[key]);
    if (!windBag.length) {
      windBag = shuffled(windKeys.filter(key => sfx.buffers[key]));
      if (windBag.length > 1 && windBag[0] === lastWindChoice) [windBag[0], windBag[1]] = [windBag[1], windBag[0]];
    }
    return windBag.shift();
  }
  function fadePreviousWind() {
    const voice = sfx.activeByKey?.[lastWindVoice];
    if (!voice) return;
    try {
      const t = sfx.ctx.currentTime,
        gain = voice.gainNode.gain;
      gain.cancelScheduledValues(t);
      gain.setValueAtTime(gain.value, t);
      gain.linearRampToValueAtTime(.0001, t + .015);
      voice.src.stop(t + .017);
    } catch {
      try {
        voice.src.stop();
      } catch {}
    }
  }
  function play(kind, enabled, idle = false) {
    if (!enabled || closed || document.hidden || !sfx || sfx.muted) return;
    if (idle && (sfx.ctx?.state !== 'running' || sfx.muted)) return;
    const key = kind === 'open' ? 'paper_pull' : nextWind();
    // No electronic fallback or late queued playback when the user has already moved on.
    if (kind === 'open') score.duck();
    if (!sfx.buffers[key]) return;
    if (kind === 'reveal') {
      fadePreviousWind();
      lastWindVoice = key;
      if (kind === 'reveal') lastWindChoice = key;
    }
    sfx.play(key);
  }
  return {
    play,
    stop,
    score,
    reset() {
      stop();
      sfx?.reset();
      windBag = [];
      lastWindChoice = null;
      lastWindVoice = null;
    },
    close() {
      closed = true;
      score.close();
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
// Door rectangles align with the 1055 x 1491 packaging artwork. Adjust these when changing its layout.
const BOX = {
  x: 0,
  y: 0,
  w: 390,
  h: 598
};
const DOORS = Array.from({
  length: 12
}, (_, index) => ({
  x: 66 + index % 3 * 91,
  y: 190 + Math.floor(index / 3) * 73,
  w: 77,
  h: 58,
  cut: 'inset(0 round 2px)',
  hinge: 'left'
}));
const CSS = `
@font-face{font-family:PaperSans;src:url('./assets/fonts/poppins/Poppins-Regular.woff2') format('woff2');font-weight:400;font-display:block}
*{box-sizing:border-box}html,body,#root{background:${JOURNAL_PALETTE.background}!important;color:${JOURNAL_PALETTE.ink}}button{font:inherit;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}button:disabled{opacity:.28;cursor:default}button:focus-visible{outline:1.5px dashed ${JOURNAL_PALETTE.ink};outline-offset:3px}button,img{-webkit-user-select:none;user-select:none}img{-webkit-user-drag:none}.app{position:fixed;inset:0;overflow:hidden;touch-action:none;background:${JOURNAL_PALETTE.background};font-family:PaperSans,Arial,sans-serif}.surface{position:absolute;inset:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}.stage{position:absolute;width:390px;height:598px;left:50%;top:50%;transform-origin:center}.ink-word{display:inline-block;white-space:nowrap}.ink-letter{display:inline-block;transform-origin:50% 70%}.topbar{position:absolute;left:25px;right:25px;top:23px;height:44px;display:flex;align-items:center;z-index:12;gap:4px}.spacer{flex:1}.icon{background:transparent;border:0;padding:11px;width:44px;height:44px;display:inline-flex;align-items:center;justify-content:center}.icon svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.85;stroke-linecap:round;stroke-linejoin:round}.icon:active{transform:scale(.94)}.finish{width:46px;height:46px;padding:3px;transform:rotate(3deg)}.finish svg{width:38px;height:40px}.stamp-paper{stroke-width:1.15}.hint{position:absolute;left:45px;width:300px;text-align:center;font-size:16px;line-height:1.4;letter-spacing:.015em;margin:0;pointer-events:none}.box-title{position:absolute;left:45px;top:51px;width:300px;margin:0;text-align:center;font-size:29px;font-weight:400;-webkit-text-stroke:.5px currentColor;line-height:1.18;pointer-events:none}.journal-rules{position:absolute;inset:0;pointer-events:none;width:390px;height:598px;mask-image:linear-gradient(transparent,#000 100px,#000 430px,transparent 498px)}.journal-rules path{fill:none;stroke:${JOURNAL_PALETTE.rule};stroke-opacity:${JOURNAL_PALETTE.ruleOpacity};stroke-width:.6}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.loading{position:absolute;inset:0;display:grid;place-items:center}.notice{position:absolute;top:70px;left:40px;width:310px;text-align:center;font-size:15px;z-index:40;pointer-events:none}.new-box{width:auto;max-width:290px;padding:0 7px 0 0;gap:3px;justify-content:flex-start;font-size:18px;white-space:nowrap}.new-box svg{width:44px;height:44px;padding:11px;flex-shrink:0};outline-offset:-14px}
.artboard{position:absolute;left:${TREE_AREA.x}px;top:${TREE_AREA.y}px;width:${TREE_AREA.w}px;height:${TREE_AREA.h}px;outline:none;touch-action:none}.tree{width:100%;height:100%;pointer-events:none}.sticker{position:absolute;border:0;background:transparent;padding:0;touch-action:none;transform-origin:center;filter:drop-shadow(.6px 1px .6px #44392829);z-index:4}.sticker img{width:100%;height:100%;object-fit:contain;pointer-events:none}.sticker.selected{z-index:6}.sticker.dragging{z-index:30;filter:drop-shadow(1.5px 4px 2px #44392830);pointer-events:none}.sticker-close{position:absolute;z-index:36;width:32px;height:32px;padding:5px;border:0;background:transparent;touch-action:none}.sticker-close svg{width:22px;height:22px;display:block}.selection-frame{position:absolute;border:1px dashed #704b3e80;border-radius:1px;pointer-events:none;z-index:35}.tray{position:absolute;left:35px;top:505px;width:320px;height:70px;display:grid;grid-template-columns:repeat(4,1fr);grid-template-rows:repeat(2,34px);gap:2px 6px}.tray-item{display:flex;align-items:center;justify-content:center;background:transparent;border:0;padding:0;position:relative;touch-action:none}.tray-item img{width:38px;height:38px;object-fit:contain;pointer-events:none;filter:drop-shadow(.5px 1px .5px #4439281c)}.tray-item.used img{opacity:.22;filter:grayscale(1)}.tray-item.chosen img{transform:translateY(-2px)}.tray-item.chosen:after{content:'';height:3px;width:3px;position:absolute;bottom:0;background:${JOURNAL_PALETTE.ink};border-radius:50%}.result-actions{position:absolute;left:30px;top:536px;width:330px;display:flex;justify-content:center;gap:36px}.result-actions .icon{width:48px;height:48px;padding:2px;transform:rotate(-4deg)}.result-actions .icon svg{width:42px;height:44px}.result-actions .save{transform:rotate(3deg)}.postcard-message{position:absolute;left:42px;top:484px;width:306px;z-index:15;cursor:text}.postcard-message textarea{display:block;width:100%;height:20px;border:0;background:transparent;resize:none;padding:0 6px;font:18px/20px PaperSans,Arial,sans-serif;text-align:center;color:${JOURNAL_PALETTE.ink};outline:none;-webkit-user-select:text;user-select:text;touch-action:manipulation;border-radius:0}.postcard-message textarea::placeholder{color:${JOURNAL_PALETTE.ink};opacity:1}
.snowfall{position:absolute;inset:${TREE_AREA.y}px ${TREE_AREA.x}px ${598 - TREE_AREA.y - TREE_AREA.h}px;z-index:3;pointer-events:none;overflow:hidden}.snow-speck{position:absolute;width:18px;height:18px;margin-left:${-TREE_AREA.x}px;margin-top:${-TREE_AREA.y}px;opacity:var(--snow-alpha,.9)}.snow-speck svg{display:block;width:100%;height:100%;overflow:visible}.snowfall.moving .snow-speck{animation:snow-fall var(--snow-duration) linear var(--snow-delay) infinite}.snowfall.moving .snow-speck svg{animation:snow-wander var(--snow-sway-duration) ease-in-out var(--snow-sway-delay) infinite alternate}@keyframes snow-fall{0%{transform:translate3d(0,var(--snow-top),0);opacity:0}18%,79%{opacity:var(--snow-alpha)}100%{transform:translate3d(0,var(--snow-bottom),0);opacity:0}}@keyframes snow-wander{from{transform:translate3d(var(--snow-left),0,0) rotate(var(--snow-tilt-left))}to{transform:translate3d(var(--snow-right),0,0) rotate(var(--snow-tilt-right))}}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
`;
const BOX_CSS = `.box{position:absolute;left:${BOX.x}px;top:${BOX.y}px;width:${BOX.w}px;height:${BOX.h}px;filter:drop-shadow(2px 5px 2px #2d39151f)}.box-art{width:100%;height:100%;pointer-events:none}.door{position:absolute;border:0;padding:0;background:transparent;perspective:650px;touch-action:none;isolation:isolate}.door.settling{z-index:20}.door.pulled{z-index:22}.door-hole{position:absolute;inset:0;background:#ab2827;border:1px solid #7a1e1e55;border-radius:2px;box-shadow:inset 4px 5px 10px #250b2166;overflow:hidden;opacity:0}.door.pulled .door-hole,.door.open .door-hole{opacity:1}.door-hole:before{content:'';position:absolute;inset:8%;background:#d74e3c;clip-path:polygon(3% 4%,39% 0,60% 8%,96% 0,100% 90%,68% 100%,36% 94%,0 100%);opacity:.45;transform:rotate(-4deg)}.door-hole img{width:72%;height:72%;object-fit:contain;position:absolute;left:14%;top:14%;filter:drop-shadow(0 3px 1px #1d151544);opacity:0;transform:scale(.8);transition:opacity .2s,transform .2s}.door.pulled .door-hole img{opacity:1;transform:scale(1)}.door.open .door-hole img{opacity:0}.flap{position:absolute;inset:0;transform-origin:var(--hinge,left center);transform-style:preserve-3d;transform:rotate3d(var(--axis-x,0),var(--axis-y,1),0,var(--angle,0deg));transition:transform var(--open-time,.42s) cubic-bezier(.2,.8,.3,1);pointer-events:none}.flap-front,.flap-back{position:absolute;inset:0;backface-visibility:hidden;border-radius:1px}.door-hole,.flap-front,.flap-back{clip-path:var(--door-cut)}.flap-surface{position:absolute;inset:0;clip-path:inset(0)}.flap-front .flap-surface{background-size:300px 400px;background-repeat:no-repeat}.flap-back{transform:rotate3d(var(--axis-x,0),var(--axis-y,1),0,180deg)}.flap-back .flap-surface{background:#fffaf2;border:1px dashed #61524c;box-shadow:inset -5px 0 12px #a26c1b22}.door.pulled .flap-front{box-shadow:4px 3px 8px #172c3655}.door.open .flap{transform:rotate3d(var(--axis-x,0),var(--axis-y,1),0,var(--end-angle,-161deg));transition:transform .38s ease-out}.door.open .flap-surface{clip-path:var(--retire-cut);transition:clip-path .22s ease-in .06s}.door:after{display:none;content:'';position:absolute;top:calc(50% - 7px);right:-2px;width:9px;height:14px;border-radius:100% 0 0 100%;background:#27242366;pointer-events:none}.door.open:after{display:none}.collected-row{position:absolute;left:30px;top:533px;width:330px;display:flex;align-items:center;justify-content:flex-start;height:46px;gap:0}.collected-row img{width:41.25px;height:44px;object-fit:contain;filter:drop-shadow(1px 2px 1px #59432e22)}/* Latest opened door replaces the current reveal; previously opened animals settle into the collection row. */
.flying{position:absolute;pointer-events:none;z-index:40;object-fit:contain;width:41.25px;height:44px;filter:drop-shadow(1px 2px .8px #4e362e48) drop-shadow(2px 3px 2px #4e362e38);animation:animal-reveal 1500ms linear both;will-change:transform}
@keyframes animal-reveal{
 0%{transform:translate(0,0) scale(.98) rotate(-5deg);opacity:0;animation-timing-function:cubic-bezier(.16,.75,.25,1)}
 28%{transform:translate(var(--cx),var(--cy)) scale(4.35) rotate(1.4deg);opacity:1;animation-timing-function:ease-out}
 36%{transform:translate(var(--cx),var(--cy)) scale(4.15) rotate(0);opacity:1}
 60%{transform:translate(var(--cx),var(--cy)) scale(4.15) rotate(0);opacity:1;animation-timing-function:cubic-bezier(.45,0,.3,1)}
 100%{transform:translate(var(--dx),var(--dy)) scale(1) rotate(0);opacity:1}
}
@media(prefers-reduced-motion:reduce){.flying{transform:translate(var(--dx),var(--dy))!important}}

.box{filter:drop-shadow(1px 2px 1px #233d211b)}.box-hint{top:531px;font-size:15px;opacity:.8}.box-lettering{position:absolute;top:20px;left:6px;right:5px;color:#fff3ce;text-align:center;pointer-events:none;line-height:1.43;transform:rotate(-2deg);font-size:25px;letter-spacing:.045em}.box-lettering .holiday{display:block;font-size:17px;letter-spacing:.02em;margin-top:2px;transform:rotate(2.5deg)}
.collection-title{top:42px;font-size:28px}.collection-hint{top:82px;font-size:13px;opacity:.7}.collection-wall,.ropes{position:absolute;inset:0;width:390px;height:598px;pointer-events:none}.hanging{position:absolute;width:100px;height:132px;transform:rotate(var(--tilt));transform-origin:50% 0;animation:hang .8s ease-out both;isolation:isolate}.ornament-cord{position:absolute;left:0;top:-6px;width:100px;height:146px;overflow:visible;z-index:0}.animal-ornament{position:absolute;left:var(--piece-left);top:16px;width:var(--piece-size);height:var(--piece-size);object-fit:contain;z-index:1;filter:drop-shadow(1px 2px .8px #4e362e48) drop-shadow(5px 7px 4px #4e362e38)}.ornament-tie{position:absolute;left:0;top:0;width:100px;height:140px;overflow:visible;z-index:2}.collection-actions{position:absolute;left:40px;right:40px;top:548px;display:flex;justify-content:center}.collection-actions .new-box{font-size:18px}@keyframes hang{0%{opacity:0;transform:rotate(calc(var(--tilt) - 7deg))}65%{opacity:1;transform:rotate(calc(var(--tilt) + 2deg))}100%{opacity:1;transform:rotate(var(--tilt))}}@media(prefers-reduced-motion:reduce){.hanging{animation:none}}

.app{background-color:#fffaf3;background-image:none;background-size:calc(208px * var(--scene-scale)) calc(208px * var(--scene-scale));background-position:center center;background-repeat:repeat}
.stage.unbox>.box-title{font-family:PaperSans,sans-serif;font-size:37px;line-height:1.05;letter-spacing:-.025em;-webkit-text-stroke:0;transform:rotate(-2.5deg);top:36px}
.box-title .doodle-wordmark{display:block;width:300px;height:51px;object-fit:contain;transform:translateY(-6px)}
.stage.unbox>.box-title{transform:none}
.collection-title .doodle-wordmark{height:46px;transform:translateY(-7px)}
.hanging{height:158px;transform:none;animation:hang-arrive 1500ms ease-out var(--arrive-delay) both;z-index:1}
.suspended-ornament{position:absolute;inset:0;transform-origin:50% 0;transform:rotate(var(--tilt));animation:ornament-sway var(--sway-period) ease-in-out var(--sway-phase) infinite alternate;will-change:transform}
.inspection-cord,.inspection-piece{position:absolute;inset:0;transition:transform 360ms cubic-bezier(.2,.75,.3,1)}
.inspection-cord{transform-origin:50% 0;transform:scaleY(var(--inspect-cord,1))}.inspection-piece{transform:translateY(var(--inspect-lift,0px))}
.hanging-weight{position:absolute;inset:0;animation:weight-drop 1500ms ease-in-out var(--arrive-delay) both}
.ornament-button{position:absolute;left:var(--piece-left);top:var(--piece-top);width:var(--piece-size);height:var(--piece-size);padding:0;border:0;background:none;pointer-events:auto;transform-origin:var(--mount-x) var(--mount-y);transition:transform 360ms cubic-bezier(.2,.75,.3,1);z-index:1;touch-action:manipulation;cursor:zoom-in}

.ornament-button .animal-ornament{position:static;display:block;width:100%;height:100%;pointer-events:none}
.ornament-tie{pointer-events:none}
.ornament-cord{transform-origin:50% 6px;animation:cord-drop 1500ms ease-in-out var(--arrive-delay) both}
@keyframes weight-drop{0%{transform:translateY(-18px)}38%{transform:translateY(7px)}59%{transform:translateY(-3px)}78%{transform:translateY(1.5px)}100%{transform:translateY(0)}}
@keyframes cord-drop{0%{transform:scaleY(var(--cord-lift))}38%{transform:scaleY(var(--cord-fall))}59%{transform:scaleY(var(--cord-rebound))}78%{transform:scaleY(var(--cord-rest))}100%{transform:scaleY(1)}}
.ornament-cord{height:164px}.ornament-tie{height:158px}
.collection-wall[data-paused="true"] .suspended-ornament,.collection-wall[data-paused="true"] .hanging,.collection-wall[data-paused="true"] .hanging-weight,.collection-wall[data-paused="true"] .ornament-cord{animation-play-state:paused}
@keyframes hang-arrive{0%{opacity:0;transform:rotate(-3.5deg)}38%{opacity:1;transform:rotate(1.8deg)}59%{opacity:1;transform:rotate(-1deg)}78%{opacity:1;transform:rotate(.4deg)}100%{opacity:1;transform:rotate(0)}}
@keyframes ornament-sway{from{transform:rotate(calc(var(--tilt) - var(--sway-amplitude)))}to{transform:rotate(calc(var(--tilt) + var(--sway-amplitude)))}}
@media(prefers-reduced-motion:reduce){.hanging,.suspended-ornament{animation:none!important;will-change:auto}}
/* Collection detail view only; the normal collection and all assets are unchanged. */
.hanging[data-inspecting="true"],.hanging[data-inspecting="true"] .suspended-ornament,.hanging[data-inspecting="true"] .hanging-weight,.hanging[data-inspecting="true"] .ornament-cord{animation-play-state:paused}
.hanging[data-inspecting="true"] .ornament-button,.hanging[data-inspecting="true"] .ornament-tie{visibility:hidden}
.animal-inspection{position:fixed;inset:0;z-index:2000;isolation:isolate;touch-action:none;cursor:zoom-out}
.inspection-backdrop{position:absolute;inset:0;display:block;width:100%;height:100%;padding:0;border:0;border-radius:0;background:rgba(255,250,243,.14);backdrop-filter:blur(var(--focus-blur));-webkit-backdrop-filter:blur(var(--focus-blur));opacity:0;transition:opacity 360ms ease;cursor:zoom-out}
.animal-inspection[data-inspection-phase="open"] .inspection-backdrop{opacity:1}
.inspection-backdrop:focus-visible{outline:none}
.inspection-object{position:absolute;left:0;top:0;width:280px;height:280px;transform-origin:center;transition:transform 460ms cubic-bezier(.2,.75,.3,1);will-change:transform;z-index:1}
.inspection-object img{display:block;width:100%;height:100%;object-fit:contain;user-select:none;filter:drop-shadow(1px 2px .8px #4e362e48) drop-shadow(5px 7px 4px #4e362e38)}
@media(prefers-reduced-motion:reduce){.inspection-object,.inspection-backdrop{transition:none!important}}

`;
const WORDS = {
  boxTitle: "クリスマスの魔法",
  start: "箱を開ける",
  boxGreeting: "メリー",
  boxHoliday: "クリスマス",
  openHint: "好きな番号の扉をタップ",
  newBox: "新しい箱を開ける",
  collectionTitle: "クリスマスの動物たち",
  collectionHint: '',
  collected: "個のプレゼントをゲット",
  loading: '…'
};
const DEFAULT_TWEAKS = {
  tap_open_duration: 420,
  sound_enabled: true
};
function freshDraft() {
  return {
    phase: 'unbox',
    opened: []
  };
}
const SHOP_CSS = "\n.app,.app.box-view{background:#1d3187;background-image:linear-gradient(180deg,#192d84 0%,#54499c 60%,#e6e0f5 72%);background-size:100% 100%}\n.stage.unbox{background:#303a8b;isolation:isolate}.stage.unbox .box{z-index:0;filter:none}.box-art{display:block}\n.stage.unbox>.box-title,.stage.collection>.box-title{z-index:2;top:41px;left:28px;right:28px;width:auto;font:italic bold 36px/1.1 Georgia,serif;letter-spacing:-1.7px;color:#fff1d4;text-shadow:1.5px 2px #38428c;transform:none}\n.stage.unbox>.box-hint{z-index:2;top:506px;left:50%;width:max-content;max-width:310px;transform:translateX(-50%);padding:7px 19px;border-radius:24px;background:#2b397f;color:#fff6e5;font:600 16px/1.25 PaperSans,Arial,sans-serif;opacity:1}\n.box-hint .ink-letter{transform:none!important}\n.door .flap-front .flap-surface{background-size:390px 598px}\n.door-number{position:absolute;left:0;right:0;top:calc(36% - 16px);height:28px;color:#47365f;font:700 23px/28px Georgia,serif;text-align:center;font-variant-numeric:tabular-nums}\n.door-hole{border-radius:1px;background:radial-gradient(ellipse at 50% 40%,#fff4c6 0%,#ffd28a 58%,#d48b5a 100%);box-shadow:inset 2px 4px 7px #69495c66}.door-hole:before{display:none}\n.door.open .door-hole img{opacity:1;transform:none;width:82%;height:82%;left:9%;top:9%}\n.door .flap-back .flap-surface{background:#eecea5;border:2px solid #b78d83}\n.collected-row{top:508px;height:44px;z-index:2;pointer-events:none}\n.stage.collection{background:linear-gradient(#34429e,#7771ba 68%,#d5cdea 100%);color:#fff7e7}.collection-actions .new-box{background:#fff1d3;color:#283768;padding:0 15px;border-radius:24px}.stage.collection .ropes{filter:drop-shadow(0 1px 0 #dbd9f8)}\n\n/* Stretch only the outermost scenery to meet the viewport. The facade and\n   interactive coordinates keep their original proportions. */\n.box::before,.box::after{content:'';position:absolute;top:0;height:100%;width:calc(40px + var(--street-gutter,0px));background-image:var(--street-art);background-size:975% 100%;background-repeat:no-repeat;pointer-events:none}\n.box::before{right:350px;background-position:left center}\n.box::after{left:350px;background-position:right center}\n.stage.collection::before{content:'';position:absolute;inset:0 calc(-1 * var(--street-gutter,0px));background:inherit;pointer-events:none;z-index:-1}\n.stage.collection{isolation:isolate}\n\n.string-lights{position:absolute;height:8px;pointer-events:none;z-index:23}\n.string-lights i{position:absolute;transform:translate(-50%,-50%);width:3.4px;height:3.8px;border-radius:55%;background:var(--bulb);box-shadow:0 0 3px 1px var(--bulb),0 0 6px var(--bulb);animation:door-glow var(--beat) ease-in-out infinite alternate}\n@keyframes door-glow{0%,14%{opacity:.36}75%,100%{opacity:1;filter:brightness(1.17)}}\n.reveal-shade{position:fixed;inset:0;z-index:100;display:grid;place-items:center;background:#2921507a;-webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px);animation:veil-in .18s ease-out}\n.reveal-dismiss{position:absolute;inset:0;width:100%;height:100%;border:0;background:none;display:grid;place-items:center;cursor:pointer;color:#372f56;padding:16px;touch-action:manipulation}\n.photo-group{display:grid;justify-items:center;gap:21px;width:min(58vw,270px,49vh);animation:paper-up .35s cubic-bezier(.2,.75,.22,1)}\n.instant-photo{position:relative;display:block;width:100%;background:#fff2e2;border:1px solid #fff7ee;box-shadow:2px 4px 0 #322758,4px 10px 18px #22194648;border-radius:6px;padding:9px 9px 13px;transform:rotate(-3deg)}\n.photo-field{display:grid;place-items:center;position:relative;aspect-ratio:1 / 1;overflow:hidden;border-radius:3px;background:radial-gradient(ellipse at 50% 65%,#d4bbed,#9186ca 62%,#6864ad)}\n.photo-field:before,.photo-field:after{content:'\u2726';position:absolute;left:9%;top:18%;color:#fff2bf;font:17px Georgia}.photo-field:after{font-size:11px;left:auto;top:64%;right:9%}\n.photo-field img{width:84%;height:84%;object-fit:contain;filter:drop-shadow(1px 5px 2px #4d3b7644)}\n\n.photo-tape{position:absolute;top:-10px;left:32%;width:34%;height:21px;z-index:2;transform:rotate(5deg);background:repeating-linear-gradient(117deg,#ed9ab4 0 5px,#f8bfd0 5px 9px);clip-path:polygon(1% 4%,98% 0,96% 18%,100% 30%,97% 46%,100% 65%,96% 77%,99% 97%,0 100%,3% 80%,0 68%,3% 49%,0 30%,3% 18%)}\n.photo-badge{position:absolute;right:-9px;top:-10px;z-index:2;border-radius:50%;padding:4px;min-width:30px;height:30px;background:#5148a3;color:#fff4df;border:2px solid #eee4ff;font:bold 18px/18px Georgia,serif}\n.dismiss-hint{font:500 13px/1.4 PaperSans,Arial,sans-serif;color:white;text-shadow:0 1px 3px #19163f}\n@keyframes veil-in{from{opacity:0}}@keyframes paper-up{from{opacity:0;transform:translateY(12px) scale(.89) rotate(3deg)}}\n@media(prefers-reduced-motion:reduce){.string-lights i,.photo-group,.reveal-shade{animation:none}.flap{transition:none}}\n\n.door-number{top:6px;height:25px;font:700 21px/25px Georgia,serif;font-variant-numeric:lining-nums tabular-nums;text-shadow:0 .6px #fff}\n.door-hole{background:#514e7e;border:2px solid #384570;box-shadow:none}\n.gift-lining{display:block;position:absolute;inset:0;width:100%;height:100%;pointer-events:none}\n.door.open .door-hole img{width:87%;height:87%;left:6.5%;top:5%;filter:drop-shadow(0 1px .6px #40436755)}\n.door-hole:after{content:'';position:absolute;inset:0;border-top:2px solid #25295355;border-left:2px solid #25295344;pointer-events:none}\n.photo-field{background:#504c7e}.photo-field img{position:relative;z-index:1}.photo-field:before,.photo-field:after{display:none}\n.collected-row img{width:calc(100% / 11);height:33px}\n\n.stage.unbox>.box-title{top:25px}.stage.unbox .box-title .doodle-wordmark{display:block;width:245px;max-width:100%;height:54px;margin:0 auto;object-fit:contain;transform:none}\n\n.roof-bulb{position:absolute;width:3.5px;height:4.6px;transform:translate(-50%,-50%);border-radius:50%;z-index:2;pointer-events:none;box-shadow:0 0 4px 1px currentColor;animation:roof-light 2.5s ease-in-out infinite alternate}\n@keyframes roof-light{0%,18%{opacity:.16}82%,100%{opacity:.94}}\n@media(prefers-reduced-motion:reduce){.roof-bulb{animation:none;opacity:.6}}\n";
const LIGHTS = ['#ffbd68', '#a9ffcf', '#dbc5ff', '#ffe990', '#b3f7ff', '#ffc3dc', '#ffe0a3', '#a7ecff', '#f5cfff', '#ade8ff', '#ffbde1', '#fff2ae'];
const PLAQUE_INKS = ['#a63573', '#b32d47', '#21695a', '#986126', '#65419a', '#236f76', '#71458d', '#9c3d5a', '#9b6825', '#326e90', '#994368', '#38735f'];
function GiftArt({
  sock,
  media
}) {
  const [x, y] = sock.center;
  return <img className="gift-art" alt="" src={media[sock.id]} style={{
    '--gift-x': -x + '%',
    '--gift-y': -y + '%'
  }} />;
}
const WINDOW_PAPER = './assets/window-paper-cream.webp';
// The same twelve crops used by the cream lining in Christmas Wishes.
const PAPER_CROPS = ['0% 25%', '50% 55%', '100% 75%', '28% 84%', '79% 10%', '43% 36%', '9% 65%', '65% 42%', '26% 76%', '71% 61%', '34% 47%', '54% 68%'];
function GiftLining({
  index
}) {
  return <span className="gift-lining" aria-hidden="true" style={{
    backgroundImage: `url("${WINDOW_PAPER}")`,
    backgroundPosition: PAPER_CROPS[index]
  }} />;
}
// A first fan of warm light opens wider than the stars. The paper pieces drift down either side.
const EDGE_RAYS = [[4, 34], [31, 21], [57, 42], [86, 26], [124, 35], [155, 21], [183, 39], [211, 24], [237, 40], [267, 23], [302, 37], [333, 20]];
const EDGE_GLINTS = [['14%', '-17px', 15, 24], ['91%', '-14px', 17, 104], ['-12px', '42%', 12, 170], ['calc(100% + 12px)', '62%', 11, 208], ['24%', 'calc(100% + 10px)', 9, 258]];
const FALLING_STARS = [[-1, .16, 14, 31, 34, 37, '#ffcd6b'], [1, .07, 15, 35, 32, 75, '#ffe399'], [-1, .52, 10, 36, 27, 112, '#ffb7b9'], [1, .44, 11, 24, 37, 131, '#b8ede2']];
function DoorFlash({
  door
}) {
  return <span className="door-flash" aria-hidden="true" style={{
    left: door.x,
    top: door.y,
    width: door.w,
    height: door.h
  }}>
  {EDGE_RAYS.map(([angle, length]) => {
      const radians = angle * Math.PI / 180;
      const edge = Math.min(door.w / (2 * Math.abs(Math.cos(radians))), door.h / (2 * Math.abs(Math.sin(radians))));
      return <i className="ray-axis" key={angle} style={{
        transform: `rotate(${angle}deg)`
      }}>
    <i className="door-ray" style={{
          left: edge + 4,
          width: length,
          height: length > 32 ? 6 : 3.5,
          '--glide': length * .62 + 'px',
          animationDelay: angle % 3 * 12 + 'ms'
        }} />
   </i>;
    })}
  {EDGE_GLINTS.map(([left, top, size, delay], i) => <i key={i} className="edge-glint" style={{
      left,
      top,
      width: size,
      height: size + 2,
      animationDelay: delay + 'ms'
    }} />)}
  {FALLING_STARS.map(([side, height, size, drift, fall, delay, color], i) => <i className="falling-star" key={i} style={{
      left: side < 0 ? -5 : door.w + 5,
      top: height * door.h,
      '--side-step': side * drift + 'px',
      '--fall': fall + 'px',
      '--roll': side * (34 + i * 10) + 'deg',
      '--star-size': size + 'px',
      '--star-color': color,
      animationDelay: delay + 'ms'
    }}>
    <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m10 1.3 2.65 5.49 6.02.94-4.34 4.22.92 6.01-5.35-2.84-5.59 2.72 1.08-5.99-4.23-4.35 6.03-.78Z" fill="var(--star-color)" stroke="#fff6d8" strokeWidth=".8" strokeLinejoin="round" /><path d="m10 2.4.1 8.4-5 5.65 1.2-4.93Z" fill="#fff6df" opacity=".57" /></svg>
   </i>)}
 </span>;
}
const ROOF_BULBS = [[54.11, 163.83, "#ffcc71"], [70.56, 162.94, "#fd98b1"], [87.0, 157.9, "#9fe2d4"], [103.44, 148.71, "#cbb1ff"], [119.89, 135.38, "#ffcc71"], [127.89, 135.05, "#9fe2d4"], [143.44, 147.05, "#cbb1ff"], [159.0, 154.9, "#ffcc71"], [174.56, 158.6, "#fd98b1"], [190.11, 158.16, "#9fe2d4"], [198.0, 158.16, "#ffcc71"], [214.0, 158.6, "#fd98b1"], [230.0, 154.9, "#9fe2d4"], [246.0, 147.05, "#cbb1ff"], [262.0, 135.05, "#ffcc71"], [269.94, 135.38, "#9fe2d4"], [285.72, 148.71, "#cbb1ff"], [301.5, 157.9, "#ffcc71"], [317.28, 162.94, "#fd98b1"], [333.06, 163.83, "#9fe2d4"]];
function DoorLights({
  index,
  door
}) {
  return <span className="string-lights" aria-hidden="true" style={{
    left: door.x - 4,
    top: door.y - 4,
    width: door.w + 8,
    '--bulb': LIGHTS[index],
    '--beat': 1.8 + index * .19 + 's'
  }}>
  {[0, 1, 2, 3, 4].map(n => {
      const t = (n + .5) / 5;
      return <i key={n} style={{
        left: 100 * t + '%',
        top: 1 + 12 * t * (1 - t),
        animationDelay: -.51 * index - .27 * n + 's'
      }} />;
    })}
 </span>;
}
function RevealCard({
  reward,
  media,
  onClose
}) {
  const button = useRef(null);
  useEffect(() => {
    const previous = document.activeElement;
    button.current?.focus({
      preventScroll: true
    });
    return () => {
      previous?.focus?.({
        preventScroll: true
      });
    };
  }, []);
  const sock = SOCKS[reward.index];
  const name = sock.name;
  return <div className="reveal-shade" role="dialog" aria-modal="true" aria-label={name} data-reveal-door={reward.index}>
  <button className="reveal-dismiss" ref={button} aria-label={"閉じる：" + name} onClick={onClose} onKeyDown={e => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab') e.preventDefault();
    }}>
   <span className={'photo-group' + (reward.from ? ' first-reveal' : '')} style={reward.from ? {
        '--from-x': reward.from.x + 'px',
        '--from-y': reward.from.y + 'px'
      } : undefined}><span className="instant-photo"><span className="photo-tape" /><span className="photo-badge">{reward.index + 1}</span>
    <span className="photo-field"><GiftLining index={reward.index} /><GiftArt sock={sock} media={media} /></span>
    </span><span className="dismiss-hint">どこかをタップして閉じる</span></span>
  </button>
 </div>;
}
const END_STYLE = '.new-round{position:absolute;left:50%;transform:translateX(-50%);top:508px;min-height:40px;border:0;border-radius:24px;background:#2b397f;color:#fff4de;padding:7px 18px;font:600 15px PaperSans,Arial,sans-serif}';
const APPROACH = './assets/approach.webp',
  APPROACH_TREES = './assets/approach-trees.webp';
// Each facade has its own position on the cover and its own camera distance.
const TOWN_HOUSES = [{
  x: -15,
  w: 72,
  h: 164,
  endX: -174,
  zoom: 1.48
}, {
  x: 45,
  w: 72,
  h: 195,
  endX: -38,
  zoom: 1.32
}, {
  x: 107,
  w: 52,
  h: 133,
  endX: 50,
  zoom: 1.17
}, {
  x: 250,
  w: 73,
  h: 175,
  endX: 262,
  zoom: 1.19
}, {
  x: 318,
  w: 81,
  h: 207,
  endX: 330,
  zoom: 1.34
}];
const HOUSE_ART = ["./assets/house-0.webp", "./assets/house-1.webp", "./assets/house-2.webp", "./assets/house-3.webp", "./assets/house-4.webp"];
const houseAsset = i => HOUSE_ART[i];
function houseTransform(h, cover) {
  const scale = cover ? 0.83 : h.zoom;
  const left = cover ? 195 + (h.x - 195) * scale : h.endX;
  const ground = cover ? 492 : 506;
  return 'translate(' + (left - 6 * scale) + 'px,' + (ground - (h.h + 51) * scale) + 'px) scale(' + scale + ')';
}
function hostScene() {
  try {
    return window.frameElement?.dataset.paperScene || 'standalone';
  } catch {
    return 'standalone';
  }
}
const MOTION_CSS = `
.gift-lining{background-color:#fef6e1;background-size:360% auto;background-repeat:no-repeat}
.gift-lining::after{content:'';position:absolute;inset:0;background:rgb(255 246 224 / 77%)}
.photo-field{--sock-shadow:0 2px 2px rgb(60 43 63 / .26)}
.door-hole{--sock-shadow:0 1px .7px rgb(56 42 65 / .35)}
.stage.unbox{background:transparent}
.stage.unbox:before{content:'';position:absolute;inset:-100vh -100vw;background:linear-gradient(#17297f 35%,#6550af 54%,#e6e0f5 69%);pointer-events:none}
.paper-view{position:absolute;inset:0;isolation:isolate}
.paper-layer{position:absolute;top:0;left:50%;height:598px;pointer-events:none;transform-origin:50% 75%}
.paper-night{width:800px;margin-left:-400px}
.paper-street{width:1800px;margin-left:-900px;}
.paper-street:after{content:"";position:absolute;top:calc(100% - 1px);left:0;right:0;height:110vh;background:#e5e9fa}.paper-front{width:1200px;margin-left:-600px;z-index:1}
.paper-layer>img{width:100%;height:100%;display:block}
.paper-view .box{transform-origin:50% 75%}.paper-view .box:before,.paper-view .box:after{display:none}
.stage{--push-duration:2.15s;--push-ease:cubic-bezier(.34,.12,.32,1)}
.paper-view[data-moving=true] .travel,.paper-view[data-moving=true] .paper-house{animation:paper-push var(--push-duration) var(--push-ease) both;animation-play-state:var(--camera-state)}
.paper-night{--far:.94;--dy:2px}.paper-street{--far:.64}.paper-front{--far:.32}
@keyframes paper-push{from{transform:var(--start,translateY(var(--dy)) scale(var(--far)))}to{transform:var(--end,translate(0px,0px) scale(1))}}
.stage:has([data-moving=true])>:is(.box-title,.box-hint){animation:paper-label var(--push-duration) linear both;animation-play-state:var(--camera-state)}
@keyframes paper-label{0%,72%{opacity:0}100%{opacity:1}}
.paper-house{position:absolute;top:0;left:0;transform-origin:0 0;transform:var(--end);pointer-events:none}
.stage .paper-view .box{transform-origin:0 0;--start:translate(62.4px,147.7px) scale(.68)}
.paper-night{--start:translate(19px,-48px) scale(.94)}
.paper-street{--dy:-1px;--far:.78}.paper-front{--dy:6px;--far:.57}
.stage{--cover-title-offset:87px}
.stage[data-cover=true]>.box-title{transform:translateY(var(--cover-title-offset)) scale(1.08);opacity:1;animation:none}
.stage[data-cover=true]>.box-hint{visibility:hidden}
.stage[data-cover=false]:has([data-moving=true])>.box-title{animation:cover-title var(--push-duration) var(--push-ease) both}
@keyframes cover-title{0%{transform:translateY(var(--cover-title-offset)) scale(1.17)}100%{transform:none}}
.paper-cloud{position:absolute;width:76px;height:31px;animation:cloud-drift 38s ease-in-out infinite alternate;pointer-events:none}
.cloud-a{left:60%;top:91px}.cloud-b{left:24%;top:126px;width:64px;animation-duration:52s;animation-direction:alternate-reverse}
.cloud-distant{left:57%;top:226px;width:56px;height:17px;opacity:.76;animation:cloud-breeze 62s ease-in-out infinite alternate}
@keyframes cloud-breeze{from{translate:-8px 0}to{translate:9px -1px}}
@keyframes cloud-drift{from{translate:-23px 0}to{translate:29px -3px}}
@media(prefers-reduced-motion:reduce){
 .paper-cloud{animation:none}
 .stage[data-cover=true] .travel,.stage[data-cover=true] .paper-house{
  transform:var(--start, translateY(var(--dy,0px)) scale(var(--far,1)));
 }
}
.instant-photo{background:#fcfcff;border-color:#fff;color:#27365c;padding:8px}
.photo-field{display:block;width:100%;position:relative;aspect-ratio:1;background:#fff4e7}
.door-hole{background:#fff4e7;border-color:#536aa4}
.photo-field .gift-art,.door:is(.pulled,.open) .door-hole .gift-art{
 position:absolute;left:50%;top:50%;width:auto;height:auto;min-width:0;min-height:0;
 max-width:var(--art-limit,68%);max-height:var(--art-limit,68%);object-fit:contain;
 transform:translate(var(--gift-x),var(--gift-y));filter:drop-shadow(var(--sock-shadow))
}
.door:is(.pulled,.open) .gift-art{--art-limit:73%}
.photo-tape{background:#d0dbeeeb}
.photo-tape{background:#eeafbaeb}
.door.pulled .flap{animation:unwrap-flap var(--open-time) cubic-bezier(.27,.05,.25,1) both}
@keyframes unwrap-flap{
 0%{transform:rotate3d(var(--axis-x),var(--axis-y),0,0deg) scale(1)}
 14%{transform:rotate3d(var(--axis-x),var(--axis-y),0,2deg) scale(.96)}
 65%{transform:rotate3d(var(--axis-x),var(--axis-y),0,var(--end-angle)) scale(1.035)}
 83%{transform:rotate3d(var(--axis-x),var(--axis-y),0,calc(var(--end-angle)*.93)) scale(1)}
 100%{transform:rotate3d(var(--axis-x),var(--axis-y),0,var(--end-angle))}
}
.door-flash{position:absolute;z-index:24;pointer-events:none}
.box:has(.door-flash) .door.open{z-index:25}
.door-flash::before{content:'';position:absolute;inset:-1.5px;border:1.5px solid #fff7d6;border-radius:3px;box-shadow:0 0 8px 2px #ffdc8a;animation:rim-light 430ms ease-out both}
@keyframes rim-light{0%{opacity:0}24%{opacity:.88}100%{opacity:0}}
.ray-axis{position:absolute;left:50%;top:50%;width:0;height:0}
.door-ray{position:absolute;top:0;transform-origin:left center;background:linear-gradient(93deg,#fffbe7 5%,#ffe69f 52%,#ffc568);
 clip-path:polygon(0 48%,22% 10%,100% 0,82% 50%,15% 96%);animation:door-ray 435ms cubic-bezier(.18,.58,.30,1) both}
@keyframes door-ray{
 0%{opacity:0;transform:translate(0,-50%) scale(.14,.55)}
 20%{opacity:1;transform:translate(3px,-50%) scale(.94,1.08)}
 52%{opacity:1;transform:translate(calc(var(--glide)*.56),-50%) scale(1.05,.88)}
 100%{opacity:0;transform:translate(var(--glide),-50%) scale(.28,.48)}
}
.edge-glint{position:absolute;margin:-5px 0 0 -5px;background:linear-gradient(140deg,#fffef2 38%,#ffe4ac 74%,#ffc779);clip-path:polygon(50% 0,61% 37%,100% 50%,62% 59%,50% 100%,40% 61%,0 50%,39% 40%);animation:edge-glint 355ms ease-in-out both}
@keyframes edge-glint{0%{opacity:0;transform:rotate(-12deg) scale(.18)}35%{opacity:1;transform:rotate(0) scale(1.08)}70%{opacity:.86}100%{opacity:0;transform:translateY(-3px) rotate(8deg) scale(.24)}}
.falling-star{position:absolute;width:var(--star-size);height:var(--star-size);margin-left:calc(var(--star-size)*-.5);margin-top:calc(var(--star-size)*-.5);animation:star-fall 595ms cubic-bezier(.25,.45,.52,.96) both}
.falling-star svg{display:block;width:100%;height:100%;filter:drop-shadow(.5px 1px 0 #76609777)}
@keyframes star-fall{
 0%{opacity:0;transform:translate(0,0) scale(.27) rotate(-9deg)}
 18%{opacity:1;transform:translate(calc(var(--side-step)*.36),-7px) scale(.94) rotate(1deg)}
 40%{opacity:1;transform:translate(calc(var(--side-step)*.65),-9px) scale(1) rotate(calc(var(--roll)*.32))}
 77%{opacity:.95;transform:translate(calc(var(--side-step)*.92),calc(var(--fall)*.42)) scale(.92) rotate(calc(var(--roll)*.72))}
 100%{opacity:0;transform:translate(var(--side-step),var(--fall)) scale(.68) rotate(var(--roll))}
}
.photo-group.first-reveal{animation:gift-lift .52s cubic-bezier(.2,.62,.21,1) both}
@keyframes gift-lift{0%{opacity:.15;transform:translate(var(--from-x),var(--from-y)) rotate(-9deg) scale(.34)}62%{opacity:1;transform:translate(0,-4px) rotate(1.8deg) scale(1.045)}100%{opacity:1;transform:none}}
@media(prefers-reduced-motion:reduce){.door-flash{display:none}.door.pulled .flap,.photo-group.first-reveal{animation:none!important}}
.photo-group{animation:paper-arrival .36s ease-out both}
@keyframes paper-arrival{0%{opacity:0;transform:translate(5px,16px) rotate(6deg) scale(.94)}65%{opacity:1;transform:translate(-1px,-2px) rotate(-1deg) scale(1)}100%{transform:none}}
.paper-start{position:absolute;bottom:44px;left:50%;transform:translateX(-50%);z-index:4;min-height:46px;padding:8px 23px;border:1.5px solid #fff5de;border-radius:25px;background:#394482;color:#fff4dc;font:600 18px/1.3 PaperSans,Arial,sans-serif;cursor:pointer}.door:disabled{opacity:1}.door.pulled .flap-back .flap-surface{background:linear-gradient(90deg,#c5b2bb 0,#ead9cf 12%,#fff0dc 20%,#f2dfc9 100%);border:1px solid #bdabb9}
@media(prefers-reduced-motion:reduce){.approach,.approach-plane,.near-trees,.photo-group{animation:none!important}}
`;
const DOOR_FINISH_CSS = `
.stage.unbox>.box-hint{translate:0 min(0px,calc(44px - 100%))}
.door{cursor:pointer;border-radius:2px}
.door .door-number{
 top:4px;height:24px;line-height:24px;font-size:22px;letter-spacing:-.4px;
 text-shadow:none;pointer-events:none;
}
.door:not(.open,.pulled){background:linear-gradient(90deg,#34334f 84%,#554559 96%,#cead8c)}
.door:enabled:focus-visible{outline:2px solid #fffbec;outline-offset:2px}
.door .flap-front{transform-origin:var(--hinge)}
.door:enabled:not(.open,.pulled):active .flap-front{
 transform:translateY(1px) scale(.98);filter:brightness(.96)
}
@media(hover:hover) and (pointer:fine){
 .door:enabled:not(.open,.pulled):hover .flap-front{filter:brightness(1.06)}
}
@media(prefers-reduced-motion:no-preference){
 .door:not(.open,.pulled) .flap-front{
  transition:transform 620ms cubic-bezier(.42,0,.3,1),filter 620ms ease-in-out;
 }
 .door[data-breathing]:not(.open,.pulled) .flap-front{
  transform:rotateY(-22deg);filter:brightness(1.045)
 }
 @media(hover:hover) and (pointer:fine){
  .door:enabled:not(.open,.pulled):hover:not(:active) .flap-front{
   transform:rotateY(-22deg);filter:brightness(1.045);transition-duration:180ms
  }
 }
 .door:enabled:not(.open,.pulled):active .flap-front{
  transform:translateY(1px) scale(.98);filter:brightness(.96);transition-duration:80ms
 }
}
`;
// Idle movement only changes the printed door face. Rewards are driven by tapDoor.
function useDoorBreath(enabled, opened) {
  const [door, setDoor] = useState(null);
  const previous = useRef(null);
  useEffect(() => {
    const closed = DOORS.map((_, index) => index).filter(index => !opened.includes(index));
    if (!enabled || !closed.length) {
      setDoor(null);
      return;
    }
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const period = 1500,
      closeAfter = 790;
    let timer,
      remaining = [];
    function lift() {
      if (!remaining.length) remaining = closed.slice();
      const choices = remaining.length > 1 ? remaining.filter(index => index !== previous.current) : remaining;
      const next = choices[Math.floor(Math.random() * choices.length)];
      remaining = remaining.filter(index => index !== next);
      previous.current = next;
      setDoor(next);
      timer = setTimeout(() => {
        setDoor(null);
        timer = setTimeout(lift, period - closeAfter);
      }, closeAfter);
    }
    function resume() {
      clearTimeout(timer);
      setDoor(null);
      if (!document.hidden && !motion.matches) timer = setTimeout(lift, 520 + Math.random() * 320);
    }
    resume();
    document.addEventListener('visibilitychange', resume);
    motion.addEventListener('change', resume);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', resume);
      motion.removeEventListener('change', resume);
    };
  }, [enabled, opened]);
  return enabled ? door : null;
}
function App() {
  const [config, setConfig] = useState(null),
    [draft, setDraft] = useState(freshDraft),
    [scale, setScale] = useState(1),
    [ready, setReady] = useState(false),
    [peel, setPeel] = useState(null),
    [reward, setReward] = useState(null);
  const [cover, setCover] = useState(() => hostScene() !== 'play');
  const [approaching, setApproaching] = useState(() => hostScene() !== 'play' || !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const sync = scene => {
      const feed = scene !== 'play';
      setCover(feed);
      setApproaching(feed || !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      if (feed) setReward(null);
    };
    const receive = e => {
      if (e.source === window.parent && e.origin === location.origin && e.data?.type === 'paper-scene' && ['feed', 'play'].includes(e.data.scene) && e.data.scene !== last) {
        last = e.data.scene;
        if (last === 'feed') restart();
        sync(last);
      }
    };
    let last = hostScene();
    sync(last);
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, []);
  useEffect(() => {
    if (cover || !ready || !approaching) return;
    const stop = () => setApproaching(false),
      timer = setTimeout(stop, 2400);
    const pref = window.matchMedia('(prefers-reduced-motion: reduce)');
    pref.addEventListener('change', stop);
    return () => {
      clearTimeout(timer);
      pref.removeEventListener('change', stop);
    };
  }, [ready, approaching, cover]);
  useEffect(() => {
    if (ready && cover && hostScene() === 'feed' && window.parent !== window) window.parent.postMessage({
      type: 'paper-cover-ready'
    }, location.origin);
  }, [ready, cover]);
  const [mouseDoor, setMouseDoor] = useState(null);
  const hoveringClosedDoor = mouseDoor !== null && !draft.opened.includes(mouseDoor);
  const breathEnabled = ready && !peel && !reward && (cover || !approaching && !hoveringClosedDoor);
  const breathingDoor = useDoorBreath(breathEnabled, draft.opened);
  const surfaceRef = useRef(null),
    doorRef = useRef(null),
    audioRef = useRef(null),
    timersRef = useRef(new Set()),
    openedRef = useRef(new Set(draft.opened));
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
  for (const i of config?.tweaks || []) if (Object.hasOwnProperty.call(tweaks, i.id)) tweaks[i.id] = i.value;
  for (const i of config?.images || []) if (Object.hasOwnProperty.call(media, i.id) && typeof i.path === 'string') media[i.id] = i.path;
  const openDuration = Math.max(250, Math.min(650, Number(tweaks.tap_open_duration) || 420));
  function later(fn, ms) {
    const t = setTimeout(() => {
      timersRef.current.delete(t);
      fn();
    }, ms);
    timersRef.current.add(t);
  }
  useEffect(() => {
    let live = true;
    fetch('./game.config.json', {
      cache: 'no-store'
    }).then(r => r.ok ? r.json() : {}).catch(() => ({})).then(c => {
      if (live) setConfig(c);
    });
    audioRef.current = makeSoundEngine();
    const visibility = () => {
      if (document.hidden) {
        audioRef.current?.stop();
        doorRef.current = null;
        setPeel(null);
      }
    };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      live = false;
      timersRef.current.forEach(clearTimeout);
      audioRef.current?.close();
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);
  useEffect(() => {
    const engine = audioRef.current;
    if (cover) engine?.stop();
    const phase = !ready || cover || !tweaks.sound_enabled ? 'off' : approaching ? 'intro' : 'room';
    engine?.score.set(phase);
  }, [ready, cover, approaching, tweaks.sound_enabled]);
  useEffect(() => {
    const el = surfaceRef.current,
      resize = () => {
        const nextScale = Math.min(el.clientWidth / 390, el.clientHeight / 598);
        if (nextScale <= 0) return;
        const gutter = Math.max(0, (el.clientWidth / nextScale - 390) / 2);
        el.style.setProperty('--street-gutter', gutter + 'px');
        setScale(nextScale);
      };
    resize();
    const o = new ResizeObserver(resize);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  useEffect(() => {
    if (!config) return;
    let live = true;
    setReady(false);
    Promise.all([media.box, ...SOCKS.map(sock => media[sock.id])].map(loadImage)).then(() => {
      if (!live) return;
      Promise.all([APPROACH, APPROACH_TREES, WINDOW_PAPER, "./assets/night.webp", ...TOWN_HOUSES.map((_, i) => houseAsset(i))].map(loadImage)).catch(() => setApproaching(false)).finally(() => {
        if (live) setReady(true);
      });
    }).catch(() => {});
    return () => {
      live = false;
    };
  }, [config]);
  function tapDoor(index, button) {
    if (cover || approaching || reward || doorRef.current) return;
    if (openedRef.current.has(index)) {
      setReward({
        index
      });
      return;
    }
    const ticket = {
        index
      },
      reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const rect = button.getBoundingClientRect();
    const from = {
      x: rect.left + rect.width / 2 - window.innerWidth / 2,
      y: rect.top + rect.height / 2 - window.innerHeight / 2
    };
    const active = () => doorRef.current === ticket && !document.hidden;
    doorRef.current = ticket;
    setPeel({
      index,
      p: 1,
      lit: false
    });
    audioRef.current?.play('open', !!tweaks.sound_enabled);
    later(() => {
      if (!active()) return;
      setPeel({
        index,
        p: 1,
        lit: true
      });
      audioRef.current?.play('reveal', !!tweaks.sound_enabled);
    }, reduced ? 0 : Math.round(openDuration * .57));
    later(() => {
      if (!active()) return;
      openedRef.current.add(index);
      setDraft(d => ({
        ...d,
        opened: [...d.opened, index]
      }));
      doorRef.current = null;
      setPeel(null);
      setReward({
        index,
        from: reduced ? null : from
      });
    }, reduced ? 70 : Math.round(openDuration * .57) + 735);
  }
  function restart() {
    setMouseDoor(null);
    timersRef.current.forEach(clearTimeout);
    timersRef.current.clear();
    openedRef.current = new Set();
    doorRef.current = null;
    setDraft(freshDraft());
    setPeel(null);
    setReward(null);
    audioRef.current?.reset();
  }
  return <><style>{CSS + BOX_CSS + SHOP_CSS + END_STYLE + MOTION_CSS + DOOR_FINISH_CSS}</style><main className={`app ${draft.phase === 'unbox' ? 'box-view' : ''}`} style={{
      '--scene-scale': scale
    }} data-ready={config !== null && ready && !cover && !approaching}><div className="surface" ref={surfaceRef}><div className={`stage ${draft.phase}`} style={{
          transform: `translate(-50%,-50%) scale(${scale})`
        }} data-cover={cover} data-phase={draft.phase} data-entry="ready" data-opened={draft.opened.length}>
 {!config ? <div className="loading">{words.loading}</div> : <>
 <h1 className="box-title"><DoodleTitle>{words.boxTitle}</DoodleTitle></h1>
 <div className="paper-view" data-moving={approaching} style={{
              '--camera-state': ready && !cover ? 'running' : 'paused'
            }}>
 <div className="paper-layer travel paper-night" aria-hidden="true"><img src="./assets/night.webp" alt="" />{['a', 'b'].map(id => <svg key={id} className={'paper-cloud cloud-' + id} viewBox="0 0 80 32"><path fill="#aaa2df" d="m2 26 5-9 11-2 7-9 13-2 10 7 9-1 9 7 7 1 5 9-2 3-74-1z" /><path fill="#fff4fb" d="m2 25 5-10 11-2 7-9 13-2 10 7 9-1 9 7 7 1 5 9-22 1-23-1z" /><path fill="#e6ddfb" d="m18 13 7-9 4 1-5 9zm30-4 9-1 9 7-9-3z" /></svg>)}
 <svg className="paper-cloud cloud-distant" viewBox="0 0 68 20"><path fill="#928ac9" d="m1 15 9-3 5-5 8 1 6-6 10 1 6 6 8-1 6 5 7 2-2 3-60-1z" /><path fill="#d5cbed" d="m1 14 9-3 5-5 8 1 6-6 10 1 6 6 8-1 6 5 7 2-14 2-29-1z" /><path fill="#f3ecff" d="m23 7 6-6 10 1-8 1-5 5z" /></svg></div>
 <div className="paper-layer travel paper-street" aria-hidden="true"><img src={APPROACH} alt="" /></div>
 {TOWN_HOUSES.map((h, i) => <img key={i} className="paper-house" src={houseAsset(i)} width={h.w + 12} height={h.h + 57} alt="" style={{
                '--start': houseTransform(h, true),
                '--end': houseTransform(h, false)
              }} />)}
 <section className="box travel" onAnimationEnd={e => {
                if (e.target === e.currentTarget && e.animationName === 'paper-push') setApproaching(false);
              }} aria-label="クリスマスのびっくり箱" style={{
                '--street-art': 'url("' + media.box + '")'
              }}><img className="box-art" src={media.box} alt="" />{ROOF_BULBS.map(([x, y, color], i) => <i aria-hidden="true" key={i} className="roof-bulb" style={{
                  left: x,
                  top: y,
                  background: color,
                  color,
                  animationDelay: -i * .39 + 's'
                }} />)}{DOORS.map((d, index) => {
                  const open = draft.opened.includes(index),
                    p = peel?.index === index ? peel.p : 0,
                    settling = reward?.index === index;
                  return <React.Fragment key={index}><DoorLights index={index} door={d} /><button type="button" disabled={cover || approaching} data-door={index} data-open={open} data-breathing={breathingDoor === index || undefined} onPointerEnter={e => {
                      if (e.pointerType === 'mouse') setMouseDoor(index);
                    }} onPointerLeave={e => {
                      if (e.pointerType === 'mouse') setMouseDoor(null);
                    }} data-peel={p.toFixed(3)} className={`door ${open ? 'open' : ''} ${p > 0 ? 'pulled' : ''} ${settling ? 'settling' : ''}`} style={{
                      left: d.x,
                      top: d.y,
                      width: d.w,
                      height: d.h,
                      '--hinge': d.hinge === 'top' ? 'center top' : `${d.hinge} center`,
                      '--axis-x': d.hinge === 'top' ? 1 : 0,
                      '--axis-y': d.hinge === 'top' ? 0 : 1,
                      '--angle': `${p * (d.hinge === 'left' ? -150 : 150)}deg`,
                      '--end-angle': `${d.hinge === 'left' ? -161 : 161}deg`,
                      '--open-time': `${openDuration}ms`,
                      '--door-cut': d.cut,
                      '--retire-cut': d.hinge === 'top' ? 'inset(100% 0 0 0)' : d.hinge === 'left' ? 'inset(0 0 0 100%)' : 'inset(0 100% 0 0)'
                    }} aria-label={open ? SOCKS[index].name : `扉を開く：${index + 1}`} aria-pressed={open} onClick={e => tapDoor(index, e.currentTarget)}><span className="door-hole">{(open || p > 0) && <GiftLining index={index} />}{(open || peel?.index === index && peel.lit) && <GiftArt sock={SOCKS[index]} media={media} />}</span><span className="flap"><span className="flap-front"><span className="flap-surface" style={{
                            backgroundImage: `url("${media.box}")`,
                            backgroundPosition: `${-d.x}px ${-d.y}px`
                          }}><b className="door-number" style={{
                              color: PLAQUE_INKS[index]
                            }}>{index + 1}</b></span></span><span className="flap-back"><span className="flap-surface" /></span></span></button></React.Fragment>;
                })}{peel?.lit && <DoorFlash door={DOORS[peel.index]} />}</section><div className="paper-layer travel paper-front" aria-hidden="true"><img src={APPROACH_TREES} alt="" /></div></div>
 {cover && hostScene() === 'standalone' && <button type="button" data-action="start" className="paper-start" disabled={!ready} onClick={() => {
              window.SFX?.unlock();
              setCover(false);
              setApproaching(!window.matchMedia('(prefers-reduced-motion: reduce)').matches);
            }}>タップでスタート</button>}
 {draft.opened.length === 0 && <p className="hint box-hint"><HandText>{words.openHint}</HandText></p>}
 {draft.opened.length === DOORS.length && <button type="button" className="box-hint new-round" data-action="new-box" onClick={restart}>{words.newBox}</button>}

 </>}

 <div className="sr-only" aria-live="polite">{draft.opened.length} / {DOORS.length} {words.collected}</div>
 </div></div>{reward && <RevealCard reward={reward} media={media} onClose={() => setReward(null)} />}</main></>;
}
createRoot(document.getElementById('root')).render(<App />);

// Bundled Japanese glyph fallback is part of editable game source.
{
  const css = document.createElement("style");
  css.textContent = "@font-face{font-family:FloraJP;src:url(\"./assets/flora-jp.woff\");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}body,button,input,textarea,select,h1,h2,h3{font-family:FloraJP,system-ui,sans-serif}html[lang=ja]{line-break:strict}";
  document.head.appendChild(css);
}
document.documentElement.lang = "ja";
