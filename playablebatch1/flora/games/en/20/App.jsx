document.documentElement.lang = 'en';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
// host-bridge.js — authored logic consolidated into the platform entry.
/* Optional, same-origin playable-host v1 adapter. Standalone enters the real quiz immediately; its timer starts on the first answer. */
(function (root) {
  'use strict';

  const params = new URLSearchParams(root.location.search);
  const session = params.get('psession');
  const hosted = root.parent !== root && params.get('phost') === '1' && /^[a-f0-9]{32}$/.test(session || '');
  const listeners = new Set();
  let ready = false;
  let state = {
    hosted,
    started: !hosted,
    active: !hosted,
    visible: !document.hidden
  };
  function update(next) {
    state = {
      ...state,
      ...next
    };
    listeners.forEach(listener => listener(state));
  }
  function post(type, extra = {}) {
    if (hosted) root.parent.postMessage({
      channel: 'playable-host',
      version: 1,
      session,
      type,
      ...extra
    }, root.location.origin);
  }
  root.addEventListener('message', event => {
    const data = event.data;
    if (!hosted || event.source !== root.parent || event.origin !== root.location.origin || !data || data.channel !== 'playable-host' || data.version !== 1 || data.session !== session) return;
    if (data.type === 'init' && ready) post('ready', {
      capabilities: ['activity-v1']
    });
    if (data.type === 'start' && ready) {
      if (!state.started) update({
        started: true,
        active: true
      });
      post('started');
    }
    if (data.type === 'activity' && typeof data.active === 'boolean') update({
      active: data.active
    });
  });
  document.addEventListener('visibilitychange', () => update({
    visible: !document.hidden
  }));
  root.addEventListener('pagehide', () => update({
    visible: false
  }));
  root.addEventListener('pageshow', () => update({
    visible: !document.hidden
  }));
  root.FootballHost = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    ready() {
      ready = true;
      post('ready', {
        capabilities: ['activity-v1']
      });
    },
    startStandalone() {
      if (!hosted && !state.started) update({
        started: true,
        active: true
      });
    }
  };
})(window);

// quiz-core.js — authored logic consolidated into the platform entry.
(function exposeQuizCore(root, factory) {
  const api = factory();
  if (root) root.QuizCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createQuizCore() {
  function shuffle(items, random) {
    const shuffled = [...items];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(random() * (index + 1));
      [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
    }
    return shuffled;
  }
  function validateQuestions(questions) {
    if (!Array.isArray(questions) || questions.length === 0) {
      throw new Error('Question pack must contain at least one question.');
    }
    const ids = new Set();
    questions.forEach(question => {
      if (!question || typeof question.id !== 'string' || !question.id.trim()) {
        throw new Error('Every question must have a non-empty id.');
      }
      if (ids.has(question.id)) throw new Error(`Duplicate question id: ${question.id}`);
      ids.add(question.id);
      if (!Array.isArray(question.choices) || question.choices.length < 2) {
        throw new Error(`Question ${question.id} must have at least two choices.`);
      }
      if (!question.choices.includes(question.answer)) {
        throw new Error(`Question ${question.id}: answer must appear in choices.`);
      }
    });
  }
  function buildRound(questions, options = {}) {
    validateQuestions(questions);
    const random = options.random || Math.random;
    const mix = options.mix || {
      easy: 4,
      medium: 4,
      hard: 2
    };
    const requestedCount = Math.floor(Number(options.count));
    const count = Math.min(questions.length, Number.isFinite(requestedCount) && requestedCount > 0 ? requestedCount : 10);
    const previousIds = new Set(options.previousIds || []);
    const selected = [];
    const weights = Object.entries(mix).filter(([, weight]) => Number.isFinite(weight) && weight > 0);
    const weightTotal = weights.reduce((sum, [, weight]) => sum + weight, 0);
    const quotas = weights.map(([difficulty, weight]) => {
      const exact = count * weight / weightTotal;
      return {
        difficulty,
        amount: Math.floor(exact),
        remainder: exact % 1
      };
    });
    let remainder = count - quotas.reduce((sum, quota) => sum + quota.amount, 0);
    [...quotas].sort((a, b) => b.remainder - a.remainder).forEach(quota => {
      if (remainder > 0) {
        quota.amount++;
        remainder--;
      }
    });
    quotas.forEach(({
      difficulty,
      amount
    }) => {
      const candidates = questions.filter(question => question.difficulty === difficulty);
      const requested = Math.min(amount, candidates.length);
      const fresh = candidates.filter(question => !previousIds.has(question.id));
      const pool = fresh.length >= requested ? fresh : candidates;
      selected.push(...shuffle(pool, random).slice(0, requested));
    });
    if (selected.length < count) {
      const selectedIds = new Set(selected.map(question => question.id));
      const remaining = questions.filter(question => !selectedIds.has(question.id));
      const fresh = shuffle(remaining.filter(question => !previousIds.has(question.id)), random);
      const used = shuffle(remaining.filter(question => previousIds.has(question.id)), random);
      selected.push(...[...fresh, ...used].slice(0, count - selected.length));
    }
    return shuffle(selected, random).map(question => ({
      ...question,
      displayChoices: shuffle(question.choices, random)
    }));
  }
  function getEvaluation(score, total, labels) {
    if (labels.low !== undefined) {
      const ratio = total > 0 ? score / total : 0;
      return ratio >= 0.9 ? labels.perfect : ratio >= 0.7 ? labels.great : ratio >= 0.4 ? labels.good : labels.low;
    }
    if (score === total) return labels.perfect;
    if (score >= total * 0.6) return labels.great;
    return labels.good;
  }
  function tickQuestionTimer(secondsLeft) {
    const current = Math.max(0, Math.ceil(Number(secondsLeft) || 0));
    const next = Math.max(0, current - 1);
    return {
      secondsLeft: next,
      timedOut: next === 0
    };
  }
  function getQuizTimingState({
    hasStarted,
    screen,
    locked
  }) {
    const playing = screen === 'playing';
    return {
      timerRunning: Boolean(hasStarted && playing && !locked),
      showStartHint: Boolean(!hasStarted && playing)
    };
  }
  function getStickyStack(questionIndex) {
    const index = Math.max(0, Math.floor(Number(questionIndex) || 0));
    const colors = ['yellow', 'green', 'purple'];
    const topRotations = [-0.6, 0.45, -0.35, 0.7, -0.45, 0.3];
    const even = index % 2 === 0;
    return [{
      color: colors[index % colors.length],
      rotation: topRotations[index % topRotations.length],
      x: 0,
      y: 0
    }, {
      color: colors[(index + 1) % colors.length],
      rotation: even ? 2.4 : -2.6,
      x: even ? -9 : 10,
      y: even ? 8 : 9
    }, {
      color: colors[(index + 2) % colors.length],
      rotation: even ? -2.8 : 2.9,
      x: even ? 10 : -8,
      y: even ? 14 : 15
    }];
  }
  function mergeTemplateConfig(defaults = {}, packConfig = {}, replacementConfig = {}) {
    return {
      ...defaults,
      ...packConfig,
      ...replacementConfig
    };
  }
  function extractReplacementValues(config = {}) {
    const values = {};
    ['tweaks', 'texts', 'images', 'mentions', 'motions'].forEach(section => {
      (config[section] || []).forEach(item => {
        if (!item || !item.id) return;
        const hasDefault = Object.prototype.hasOwnProperty.call(item, 'default');
        if (hasDefault && item.value === item.default) return;
        values[item.id] = item.value ?? item.path;
      });
    });
    return values;
  }
  function resolveThemeVariables(config = {}, packTheme = {}) {
    const defaults = {
      background: '#f4efe5',
      cardPrimary: '#f4d942',
      cardSecondary: '#61c98a',
      cardTertiary: '#c38be8',
      option: '#fffdf5',
      text: '#171714',
      accent: '#3d79cf',
      correct: '#0b6f3c',
      incorrect: '#b92f29'
    };
    const isColor = value => typeof value === 'string' && /^#[0-9a-f]{3,4}(?:[0-9a-f]{3,4})?$/i.test(value.trim());
    const pick = (replacementKey, themeKey) => {
      const replacement = config[replacementKey];
      if (isColor(replacement)) return replacement.trim();
      const packValue = packTheme[themeKey];
      if (isColor(packValue)) return packValue.trim();
      return defaults[themeKey];
    };
    return {
      '--desk': pick('COLOR_BACKGROUND', 'background'),
      '--paper': pick('COLOR_CARD_PRIMARY', 'cardPrimary'),
      '--paper-green': pick('COLOR_CARD_SECONDARY', 'cardSecondary'),
      '--paper-purple': pick('COLOR_CARD_TERTIARY', 'cardTertiary'),
      '--paper-white': pick('COLOR_OPTION', 'option'),
      '--ink': pick('COLOR_TEXT', 'text'),
      '--paper-blue': pick('COLOR_ACCENT', 'accent'),
      '--correct': pick('COLOR_CORRECT', 'correct'),
      '--incorrect': pick('COLOR_INCORRECT', 'incorrect')
    };
  }
  return {
    buildRound,
    extractReplacementValues,
    getStickyStack,
    getEvaluation,
    getQuizTimingState,
    mergeTemplateConfig,
    resolveThemeVariables,
    tickQuestionTimer
  };
});

// quiz-data.js — authored logic consolidated into the platform entry.
// Replace this theme pack to change questions, result copy and palette.
window.QUIZ_PACK = {
  "id": "real-football-fan",
  "config": {
    "GAME_TITLE": "FOOTBALL FAN QUIZ",
    "QUESTION_PROMPT": "",
    "TXT_START_HINT": "TAP AN ANSWER TO BEGIN",
    "TXT_SCORE": "SCORE",
    "MSG_CORRECT": "CORRECT",
    "MSG_INCORRECT": "ANSWER:",
    "BTN_PLAY_AGAIN": "TRY AGAIN",
    "RESULT_KICKER": "FULL TIME",
    "EVAL_PERFECT": "You really know your football!",
    "EVAL_GREAT": "Well played, true fan!",
    "EVAL_GOOD": "Great kit. The answers need work.",
    "EVAL_LOW": "Time to brush up on football!",
    "ROUND_QUESTIONS": 10
  },
  "theme": {
    "background": "#26974a",
    "cardPrimary": "#ffdc32",
    "cardSecondary": "#ed493b",
    "cardTertiary": "#ffdc32",
    "accent": "#c83228"
  },
  "mix": {
    "easy": 4,
    "medium": 4,
    "hard": 2
  },
  "questions": [{
    "id": "players",
    "difficulty": "easy",
    "prompt": "How many players start per team?",
    "answer": "11",
    "choices": ["9", "10", "11", "12"]
  }, {
    "id": "half",
    "difficulty": "easy",
    "prompt": "How long is each half?",
    "answer": "45 min",
    "choices": ["30 min", "40 min", "45 min", "60 min"]
  }, {
    "id": "red",
    "difficulty": "easy",
    "prompt": "What does a red card mean?",
    "answer": "Sent off",
    "choices": ["Just a free kick", "Sent off", "A one-minute break", "An extra substitution"]
  }, {
    "id": "2022",
    "difficulty": "easy",
    "prompt": "Who won the 2022 men’s World Cup?",
    "answer": "Argentina",
    "choices": ["France", "Argentina", "Brazil", "Croatia"]
  }, {
    "id": "2018",
    "difficulty": "easy",
    "prompt": "Who won the 2018 men’s World Cup?",
    "answer": "France",
    "choices": ["Germany", "France", "Belgium", "Croatia"]
  }, {
    "id": "2010",
    "difficulty": "easy",
    "prompt": "Who won the 2010 men’s World Cup?",
    "answer": "Spain",
    "choices": ["Netherlands", "Spain", "Italy", "Germany"]
  }, {
    "id": "1966",
    "difficulty": "easy",
    "prompt": "Who won the 1966 men’s World Cup?",
    "answer": "England",
    "choices": ["Brazil", "Portugal", "England", "West Germany"]
  }, {
    "id": "1998",
    "difficulty": "easy",
    "prompt": "Who won the 1998 men’s World Cup?",
    "answer": "France",
    "choices": ["Brazil", "France", "Italy", "Netherlands"]
  }, {
    "id": "2002",
    "difficulty": "medium",
    "prompt": "Who won the 2002 men’s World Cup?",
    "answer": "Brazil",
    "choices": ["Germany", "Brazil", "Turkey", "France"]
  }, {
    "id": "2006",
    "difficulty": "medium",
    "prompt": "Who won the 2006 men’s World Cup?",
    "answer": "Italy",
    "choices": ["France", "Brazil", "Italy", "Germany"]
  }, {
    "id": "2014",
    "difficulty": "medium",
    "prompt": "Who won the 2014 men’s World Cup?",
    "answer": "Germany",
    "choices": ["Argentina", "Netherlands", "Germany", "Brazil"]
  }, {
    "id": "1930",
    "difficulty": "medium",
    "prompt": "Who won the first men’s World Cup?",
    "answer": "Uruguay",
    "choices": ["Brazil", "Italy", "Argentina", "Uruguay"]
  }, {
    "id": "penalty",
    "difficulty": "medium",
    "prompt": "How far is the penalty spot from goal?",
    "answer": "11 m",
    "choices": ["9 m", "10 m", "11 m", "12 m"]
  }, {
    "id": "throw",
    "difficulty": "medium",
    "prompt": "Offside directly from a throw-in?",
    "answer": "No",
    "choices": ["Yes, always", "No", "Only in the penalty area", "Only in the second half"]
  }, {
    "id": "corner",
    "difficulty": "medium",
    "prompt": "Offside directly from a corner kick?",
    "answer": "No",
    "choices": ["Yes, always", "No", "Only near goal", "Only in extra time"]
  }, {
    "id": "goal",
    "difficulty": "medium",
    "prompt": "Offside directly from a goal kick?",
    "answer": "No",
    "choices": ["Yes, always", "Only in the opposing half", "No", "Only in the penalty area"]
  }, {
    "id": "1934",
    "difficulty": "hard",
    "prompt": "Who won the 1934 men’s World Cup?",
    "answer": "Italy",
    "choices": ["Uruguay", "Italy", "Germany", "Spain"]
  }, {
    "id": "1978",
    "difficulty": "hard",
    "prompt": "Who won the 1978 men’s World Cup?",
    "answer": "Argentina",
    "choices": ["Netherlands", "Brazil", "Argentina", "Italy"]
  }, {
    "id": "width",
    "difficulty": "hard",
    "prompt": "How wide is a regulation goal?",
    "answer": "7.32 m",
    "choices": ["6.32 m", "7.32 m", "8.32 m", "9.32 m"]
  }, {
    "id": "minimum",
    "difficulty": "hard",
    "prompt": "How few players can a team play with?",
    "answer": "7",
    "choices": ["5", "6", "7", "8"]
  }]
};

// result-confetti.js — authored logic consolidated into the platform entry.
/* Highest result tier only. Decorative, bounded, and removed on replay. */
(() => {
  function eligible(score, total) {
    return Number.isFinite(score) && Number.isFinite(total) && total > 0 && score / total >= .9;
  }
  function show(score, total) {
    const noop = () => {};
    if (!eligible(score, total) || matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) return noop;
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:20';
    const ctx = canvas.getContext('2d');
    if (!ctx) return noop;
    const w = innerWidth,
      h = innerHeight,
      dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.scale(dpr, dpr);
    const colors = ['#ffe25e', '#f66b7e', '#7fd5ed', '#fffbea', '#aa8ae7'];
    const particles = Array.from({
      length: 64
    }, (_, i) => {
      const side = i % 2 ? 1 : -1;
      return {
        x: side < 0 ? -16 : w + 16,
        y: h * .65,
        vx: -side * w * (.3 + Math.random() * .32),
        vy: -h * (.65 + Math.random() * .25),
        delay: Math.random() * .16,
        size: 6 + Math.random() * 6,
        spin: (Math.random() - .5) * 10,
        angle: Math.random() * 6,
        color: colors[i % colors.length]
      };
    });
    document.body.append(canvas);
    let frame = 0,
      stopped = false;
    const started = performance.now();
    function stop() {
      if (stopped) return;
      stopped = true;
      cancelAnimationFrame(frame);
      canvas.remove();
      removeEventListener('resize', stop);
      document.removeEventListener('visibilitychange', stop);
    }
    function draw(now) {
      const elapsed = (now - started) / 1000;
      if (elapsed >= .66) {
        stop();
        return;
      }
      ctx.clearRect(0, 0, w, h);
      const card = document.querySelector('.result-card')?.getBoundingClientRect();
      for (const p of particles) {
        const t = elapsed - p.delay;
        if (t < 0 || t >= .5) continue;
        ctx.save();
        if (card) {
          ctx.beginPath();
          ctx.rect(0, 0, w, h);
          ctx.rect(card.left + 18, card.top + 18, card.width - 36, card.height - 36);
          ctx.clip('evenodd');
        }
        ctx.translate(p.x + p.vx * t, p.y + p.vy * t + h * .625 * t * t);
        ctx.rotate(p.angle + p.spin * t);
        ctx.scale(1, .3 + .7 * Math.cos(t * 11 + p.angle));
        // End each particle before its apex: no falling tail can reappear below the card.
        ctx.globalAlpha = Math.min(1, (.5 - t) / .22);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
        ctx.restore();
      }
      frame = requestAnimationFrame(draw);
    }
    addEventListener('resize', stop);
    document.addEventListener('visibilitychange', stop);
    frame = requestAnimationFrame(draw);
    return stop;
  }
  window.FootballConfetti = {
    eligible,
    show
  };
})();
const QUIZ_STYLES = "@font-face {\n  font-family: \"Bangers\";\n  src: url(\"./assets/fonts/bangers/Bangers-Regular.woff2\") format(\"woff2\");\n  font-weight: 700;\n  font-style: normal;\n  font-display: swap;\n}\n\n:root {\n  --desk: #f4efe5;\n  --paper: #f4d942;\n  --paper-purple: #c38be8;\n  --paper-green: #61c98a;\n  --paper-blue: #3d79cf;\n  --paper-white: #fffdf5;\n  --ink: #171714;\n  --muted-ink: #56554e;\n  --correct: #0b6f3c;\n  --incorrect: #b92f29;\n  --font-display: \"Bangers\", \"Chalkboard SE\", \"Marker Felt\", cursive;\n  --font-body: \"Bangers\", \"Chalkboard SE\", \"Marker Felt\", cursive;\n  --font-options: system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif;\n  --font-hand: \"Bangers\", \"Chalkboard SE\", \"Marker Felt\", cursive;\n  --font-ui-size: clamp(24px, min(6vw, 4vh), 30px);\n  --safe-x: max(25px, env(safe-area-inset-left, 0px));\n  --safe-top: max(40px, env(safe-area-inset-top, 0px));\n  --safe-bottom: max(40px, env(safe-area-inset-bottom, 0px));\n  --paper-grain: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160' viewBox='0 0 160 160'%3E%3Cfilter id='n' x='0' y='0' width='100%25' height='100%25'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.74' numOctaves='3' seed='17'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3CfeComponentTransfer%3E%3CfeFuncA type='table' tableValues='0 .075'/%3E%3C/feComponentTransfer%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='.58'/%3E%3C/svg%3E\");\n  --paper-fibers: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='220' height='210' viewBox='0 0 220 210'%3E%3Cg fill='none' stroke='%2364573d' stroke-linecap='round' opacity='.055'%3E%3Cpath d='M12 24c9-4 18 3 28-1'/%3E%3Cpath d='M82 17c6 3 14-2 21 1'/%3E%3Cpath d='M157 34c11-4 19 4 33-1'/%3E%3Cpath d='M27 78c8 2 17-3 25 0'/%3E%3Cpath d='M113 69c11 4 18-3 29 0'/%3E%3Cpath d='M184 101c8-2 15 2 22-1'/%3E%3Cpath d='M39 139c10-4 19 3 30-1'/%3E%3Cpath d='M106 166c8 3 15-2 23 1'/%3E%3Cpath d='M168 187c9-3 17 2 27-1'/%3E%3C/g%3E%3Cg fill='%2364573d' opacity='.04'%3E%3Ccircle cx='57' cy='45' r='.7'/%3E%3Ccircle cx='191' cy='61' r='.6'/%3E%3Ccircle cx='19' cy='112' r='.7'/%3E%3Ccircle cx='91' cy='121' r='.5'/%3E%3Ccircle cx='149' cy='143' r='.6'/%3E%3Ccircle cx='61' cy='195' r='.6'/%3E%3C/g%3E%3C/svg%3E\");\n  --frame-sheet: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M3 3.7 C17 2.2 29 3.2 42 2.5 C57 1.7 75 3.3 97 2.6 C98 20 97.2 35 97.9 50 C98.6 68 97.4 83 97.7 97 C80 98.1 62 97.2 46 98 C30 98.4 15 97.1 2.8 97.5 C2.1 79 3.1 63 2.3 48 C1.8 31 3.4 15 3 3.7 Z' fill='none' stroke='%23171714' stroke-width='1.35' vector-effect='non-scaling-stroke' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\");\n  --frame-card: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M3.5 5.2 C18 3.4 31 4.6 45 3.8 C62 2.9 79 4.7 96.5 4 C97.2 23 96.2 37 97 51 C97.8 69 96.5 83 97 95 C79 96.8 63 95.8 48 96.7 C31 97.4 16 96 3.4 96.5 C2.8 78 3.9 63 3 49 C2.3 31 4.1 18 3.5 5.2 Z' fill='none' stroke='%23171714' stroke-width='1.5' vector-effect='non-scaling-stroke' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\");\n  --frame-choice: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M3.4 8 C19 4.8 34 6.2 49 5.4 C66 4.5 82 6 97 6.8 C97.7 34 96.6 62 97.2 92 C79 95.2 64 93.5 49 94.3 C31 95.6 17 93.6 3.1 94 C2.4 65 3.8 38 3.4 8 Z' fill='none' stroke='%23171714' stroke-width='1.7' vector-effect='non-scaling-stroke' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\");\n  --frame-stamp: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M4 12 C19 6 34 8 49 7 C66 5.8 82 8.5 96 9 C95.7 35 94.5 61 95 89 C76 94 61 91.5 47 92.5 C29 94 16 91.8 5 93 C4.4 67 5.6 39 4 12 Z' fill='none' stroke='currentColor' stroke-width='1.8' vector-effect='non-scaling-stroke' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\");\n  --line-hand: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 8' preserveAspectRatio='none'%3E%3Cpath d='M1 4.2 C15 3.2 29 4.8 43 4 C58 3.1 73 4.9 99 3.9' fill='none' stroke='%23171714' stroke-width='1.35' vector-effect='non-scaling-stroke' stroke-linecap='round'/%3E%3C/svg%3E\");\n}\n\n* { box-sizing: border-box; }\n\nhtml,\nbody,\n#root {\n  width: 100%;\n  height: 100%;\n  margin: 0;\n  overflow: hidden;\n}\n\nbody {\n  background-color: var(--desk);\n  background-image:\n    repeating-linear-gradient(0deg, transparent 0 10%, rgba(255,255,255,.045) 10% 20%);\n  background-size: 100% 100%;\n  color: var(--ink);\n  font-family: var(--font-body);\n  -webkit-tap-highlight-color: transparent;\n  overscroll-behavior: none;\n}\n\nbutton { font: inherit; }\n\n#root {\n  position: relative;\n  display: grid;\n  place-items: center;\n  padding:\n    var(--safe-top)\n    max(32px, env(safe-area-inset-right, 0px))\n    var(--safe-bottom)\n    max(32px, env(safe-area-inset-left, 0px));\n}\n\n#root::before,\n#root::after {\n  position: absolute;\n  z-index: 0;\n  width: min(calc(100% - 64px), 520px);\n  height: min(calc(100% - var(--safe-top) - var(--safe-bottom)), 900px);\n  content: \"\";\n  pointer-events: none;\n}\n\n#root::before {\n  background-color: var(--paper-green);\n  background-image:\n    linear-gradient(112deg, rgba(255, 255, 255, 0.18), transparent 42%, rgba(42, 71, 50, 0.08)),\n    var(--paper-grain),\n    var(--paper-fibers);\n  background-size: 100% 100%, 160px 160px, 220px 210px;\n  background-blend-mode: soft-light, multiply, multiply;\n  clip-path: polygon(1.5% 2%, 25% 1.2%, 49% 2%, 73% 1.1%, 98.5% 2.2%, 97.9% 32%, 98.7% 56%, 98% 98%, 72% 98.7%, 48% 98%, 23% 98.8%, 1.8% 97.5%, 2.7% 66%, 1.4% 38%);\n  filter: drop-shadow(0 11px 12px rgba(23, 23, 20, 0.12));\n  transform: translate(-9px, 11px) rotate(-1deg);\n}\n\n#root::after {\n  background-color: var(--paper-purple);\n  background-image:\n    linear-gradient(106deg, rgba(255, 255, 255, 0.18), transparent 44%, rgba(65, 43, 80, 0.08)),\n    var(--paper-grain),\n    var(--paper-fibers);\n  background-size: 100% 100%, 160px 160px, 220px 210px;\n  background-blend-mode: soft-light, multiply, multiply;\n  clip-path: polygon(1.3% 2.7%, 27% 1.3%, 51% 2.1%, 76% 1.2%, 98.7% 2%, 98% 29%, 98.8% 61%, 97.8% 97.6%, 74% 98.8%, 50% 98%, 26% 98.9%, 1.9% 96.9%, 2.8% 68%, 1.4% 39%);\n  filter: drop-shadow(0 13px 14px rgba(23, 23, 20, 0.12));\n  transform: translate(10px, 18px) rotate(0.8deg);\n}\n\n.game-screen,\n.result-screen,\n.loading {\n  z-index: 1;\n}\n\n.loading {\n  display: grid;\n  width: min(100%, 520px);\n  height: min(100%, 860px);\n  place-items: center;\n  border: 2px solid var(--ink);\n  background-color: var(--paper);\n  background-image: var(--paper-grain), var(--paper-fibers);\n  background-size: 160px 160px, 220px 210px;\n  box-shadow: -8px 10px 18px rgba(58, 124, 78, 0.28), 8px 18px 22px rgba(103, 58, 132, 0.22);\n  font-family: var(--font-display);\n  font-size: 2.2rem;\n  letter-spacing: 0.08em;\n}\n\n.game-screen,\n.result-card {\n  position: relative;\n  isolation: isolate;\n  width: min(100%, 520px);\n  max-height: 900px;\n  border: 0;\n  background: transparent;\n}\n\n.game-screen::before,\n.result-card::before {\n  position: absolute;\n  z-index: 4;\n  inset: 0;\n  background: var(--frame-sheet) center / 100% 100% no-repeat;\n  content: \"\";\n  pointer-events: none;\n}\n\n.game-screen::after,\n.result-card::after {\n  position: absolute;\n  z-index: -1;\n  inset: 0;\n  background-color: var(--paper);\n  background-image:\n    linear-gradient(118deg, rgba(255, 255, 255, 0.24), transparent 35%, rgba(102, 83, 18, 0.07)),\n    var(--paper-grain),\n    var(--paper-fibers);\n  background-size: 100% 100%, 160px 160px, 220px 210px;\n  background-blend-mode: soft-light, multiply, multiply;\n  clip-path: polygon(1.8% 2.6%, 22% 1.2%, 39% 2.2%, 58% 1.2%, 78% 2%, 98.2% 1.6%, 97.6% 28%, 98.5% 49%, 97.7% 69%, 98% 97.4%, 77% 98.7%, 58% 97.8%, 38% 98.6%, 2.3% 97.2%, 3% 75%, 1.7% 56%, 2.7% 33%);\n  content: \"\";\n  filter: drop-shadow(0 18px 17px rgba(23, 23, 20, 0.18));\n}\n\n.game-screen {\n  display: grid;\n  height: 100%;\n  min-height: 0;\n  grid-template-rows: auto auto auto minmax(96px, 1fr) auto;\n  gap: clamp(8px, 1.45cqh, 14px);\n  padding: clamp(18px, 3.2cqh, 28px) clamp(16px, 4cqi, 28px) clamp(14px, 2.6cqh, 22px);\n  container-type: size;\n  animation: paper-enter 360ms cubic-bezier(0.2, 0.8, 0.2, 1) both;\n}\n\n.paper-head {\n  position: relative;\n  display: block;\n  padding: 0 4px clamp(8px, 1.2cqh, 12px);\n  border-bottom: 2px solid transparent;\n}\n\n.paper-head::after {\n  position: absolute;\n  right: 0;\n  bottom: 0;\n  left: 0;\n  height: 8px;\n  background: var(--line-hand) center / 100% 100% no-repeat;\n  content: \"\";\n  pointer-events: none;\n}\n\n.paper-head h1 {\n  max-width: 100%;\n  margin: 0;\n  font-family: var(--font-display);\n  font-size: clamp(2rem, min(8.8cqi, 5.3cqh), 3.3rem);\n  font-weight: 600;\n  letter-spacing: 0.01em;\n  line-height: 1;\n  overflow-wrap: anywhere;\n  text-shadow: 0.35px 0.4px 0 rgba(23, 23, 20, 0.22);\n  transform: rotate(-0.45deg);\n}\n\n.status-bar {\n  display: grid;\n  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);\n  align-items: center;\n  min-width: 0;\n  padding: 2px 7px;\n  font-family: var(--font-display);\n  font-size: clamp(0.9rem, 3.2cqi, 1.08rem);\n  font-weight: 600;\n  letter-spacing: 0.025em;\n  text-shadow: 0.25px 0.3px 0 rgba(23, 23, 20, 0.18);\n}\n\n.question-count,\n.timer-box,\n.score-box { white-space: nowrap; }\n\n.timer-box {\n  min-width: 3ch;\n  justify-self: center;\n  color: var(--ink);\n  font-variant-numeric: tabular-nums;\n  text-align: center;\n}\n\n.timer-box--urgent { color: var(--incorrect); }\n\n.score-box {\n  justify-self: end;\n  padding: 0;\n  border: 0;\n  background: transparent;\n}\n\n.question-prompt {\n  position: relative;\n  max-width: 30ch;\n  margin: 0 auto;\n  padding: 0;\n  font-size: clamp(1.05rem, min(4.4cqi, 2.8cqh), 1.48rem);\n  font-weight: 600;\n  letter-spacing: -0.012em;\n  line-height: 1.18;\n  text-align: center;\n  text-shadow: 0.25px 0.3px 0 rgba(23, 23, 20, 0.16);\n  text-wrap: balance;\n}\n\n.question-card {\n  position: relative;\n  isolation: isolate;\n  display: grid;\n  min-height: 0;\n  grid-template-rows: minmax(0, 1fr) minmax(38px, auto);\n  place-items: center;\n  gap: 6px;\n  overflow: visible;\n  padding: clamp(8px, 1.4cqh, 14px);\n  border: 0;\n  background: transparent;\n}\n\n.question-card::before {\n  position: absolute;\n  z-index: -1;\n  inset: 0;\n  border-radius: 3.5% 2.7% 3.8% 2.4% / 2.8% 3.6% 2.5% 3.4%;\n  background-color: rgba(255, 253, 245, 0.3);\n  background-image:\n    linear-gradient(110deg, rgba(255, 255, 255, 0.18), transparent 50%, rgba(85, 69, 23, 0.04)),\n    var(--paper-grain),\n    var(--paper-fibers);\n  background-size: 100% 100%, 160px 160px, 220px 210px;\n  background-blend-mode: soft-light, multiply, multiply;\n  content: \"\";\n  filter: drop-shadow(0 4px 5px rgba(23, 23, 20, 0.14));\n}\n\n.question-card::after {\n  position: absolute;\n  z-index: 1;\n  inset: 0;\n  background: var(--frame-card) center / 100% 100% no-repeat;\n  content: \"\";\n  pointer-events: none;\n}\n\n.flag-stage {\n  display: grid;\n  width: 100%;\n  height: 100%;\n  min-height: 0;\n  place-items: center;\n}\n\n.question-visual {\n  display: grid;\n  min-width: 1.65em;\n  min-height: 1.05em;\n  place-items: center;\n  font-family: \"Apple Color Emoji\", \"Segoe UI Emoji\", \"Noto Color Emoji\", sans-serif;\n  font-size: clamp(78px, min(30cqi, 18cqh), 152px);\n  font-variant-emoji: emoji;\n  line-height: 1;\n  filter: drop-shadow(3px 4px 0 rgba(23, 23, 20, 0.17));\n  transform: rotate(-1.5deg) scaleX(1.13);\n  transform-origin: center;\n  animation: subject-in 260ms cubic-bezier(0.2, 0.8, 0.2, 1) both;\n}\n\n.feedback {\n  display: flex;\n  width: min(100%, 360px);\n  min-height: 38px;\n  align-items: center;\n  justify-content: center;\n  padding: 5px 10px;\n  color: transparent;\n  font-family: var(--font-display);\n  font-size: clamp(1.05rem, 4.4cqi, 1.42rem);\n  letter-spacing: 0.06em;\n  line-height: 1;\n  text-align: center;\n  overflow-wrap: anywhere;\n}\n\n.feedback:not(:empty) {\n  position: relative;\n  width: auto;\n  border: 0;\n  border-radius: 13px 10px 14px 11px / 10px 14px 9px 13px;\n  background-color: var(--paper-white);\n  background-image: var(--paper-grain), var(--paper-fibers);\n  background-size: 160px 160px, 220px 210px;\n  filter: drop-shadow(0 3px 4px rgba(23, 23, 20, 0.12));\n  transform: rotate(-0.7deg);\n  animation: stamp-in 180ms cubic-bezier(0.2, 0.9, 0.3, 1.25) both;\n}\n\n.feedback:not(:empty)::before {\n  position: absolute;\n  inset: 0;\n  background: var(--frame-stamp) center / 100% 100% no-repeat;\n  content: \"\";\n  pointer-events: none;\n}\n\n.feedback--correct:not(:empty) { color: var(--correct); }\n.feedback--incorrect:not(:empty) { color: var(--incorrect); }\n\n.choices {\n  display: grid;\n  grid-template-columns: repeat(2, minmax(0, 1fr));\n  gap: clamp(8px, 1.65cqh, 13px) clamp(8px, 2.2cqi, 13px);\n}\n\n.choice {\n  position: relative;\n  display: grid;\n  min-width: 0;\n  min-height: clamp(54px, 8.2cqh, 72px);\n  grid-template-columns: minmax(0, 1fr) auto;\n  align-items: center;\n  justify-content: center;\n  gap: 7px;\n  padding: 9px 12px;\n  border: 0;\n  outline: none;\n  border-radius: 15px 11px 16px 12px / 12px 16px 11px 15px;\n  background-color: var(--paper-white);\n  background-image:\n    linear-gradient(112deg, rgba(255, 255, 255, 0.42), transparent 48%, rgba(85, 69, 23, 0.035)),\n    var(--paper-grain),\n    var(--paper-fibers);\n  background-size: 100% 100%, 160px 160px, 220px 210px;\n  background-blend-mode: soft-light, multiply, multiply;\n  color: var(--ink);\n  cursor: pointer;\n  font-size: clamp(0.8rem, 3.15cqi, 1rem);\n  font-weight: 600;\n  line-height: 1.18;\n  text-align: center;\n  text-shadow: 0.2px 0.25px 0 rgba(23, 23, 20, 0.16);\n  filter: drop-shadow(0 3px 4px rgba(23, 23, 20, 0.13));\n  transition: transform 90ms ease, background 140ms ease, color 140ms ease;\n  touch-action: manipulation;\n}\n\n.choice::before {\n  position: absolute;\n  inset: 0;\n  background: var(--frame-choice) center / 100% 100% no-repeat;\n  content: \"\";\n  pointer-events: none;\n}\n\n.choice:nth-child(1) { border-radius: 15px 11px 16px 12px / 12px 16px 11px 15px; transform: rotate(-0.25deg); }\n.choice:nth-child(2) { border-radius: 12px 16px 11px 15px / 15px 11px 16px 12px; transform: rotate(0.2deg); }\n.choice:nth-child(3) { border-radius: 16px 12px 14px 10px / 11px 15px 12px 16px; transform: rotate(0.18deg); }\n.choice:nth-child(4) { border-radius: 11px 15px 12px 16px / 16px 12px 15px 11px; transform: rotate(-0.2deg); }\n\n.choice:not(:disabled):active { transform: translate(2px, 2px) rotate(0); }\n.choice:focus-visible,\n.play-again:focus-visible { outline: 3px dashed var(--ink); outline-offset: 4px; }\n.choice:disabled { cursor: default; }\n\n.choice--correct { background-color: var(--correct); color: #fffdf5; }\n.choice--incorrect { background-color: var(--incorrect); color: #fffdf5; text-decoration: line-through 3px; }\n.choice--muted { background-color: rgba(255, 253, 245, 0.38); color: rgba(23, 23, 20, 0.5); }\n.choice__label { min-width: 0; overflow-wrap: anywhere; }\n\n.choice__mark {\n  display: grid;\n  width: 22px;\n  height: 22px;\n  place-items: center;\n  border: 2px solid currentColor;\n  border-radius: 50%;\n  font-family: var(--font-display);\n  font-size: 0.9rem;\n  line-height: 1;\n  transform: rotate(-5deg);\n}\n\n.result-screen {\n  display: grid;\n  width: 100%;\n  height: 100%;\n  place-items: center;\n  container-type: size;\n}\n\n.result-card {\n  display: grid;\n  min-height: min(620px, 88cqh);\n  place-items: center;\n  align-content: center;\n  gap: clamp(12px, 2cqh, 18px);\n  padding: clamp(28px, 6cqi, 46px) clamp(22px, 5cqi, 34px);\n  text-align: center;\n  animation: paper-enter 360ms cubic-bezier(0.2, 0.8, 0.2, 1) both;\n}\n\n.result-kicker { position: relative; padding-bottom: 8px; border-bottom: 2px solid transparent; font-size: clamp(0.7rem, 2.7cqi, 0.9rem); font-weight: 600; letter-spacing: 0.08em; }\n.result-kicker::after { position: absolute; right: 0; bottom: 0; left: 0; height: 8px; background: var(--line-hand) center / 100% 100% no-repeat; content: \"\"; }\n.result-card h1 {\n  max-width: 100%;\n  margin: 0;\n  font-family: var(--font-display);\n  font-size: clamp(2.1rem, min(9cqi, 6cqh), 3.4rem);\n  font-weight: 600;\n  letter-spacing: 0.01em;\n  line-height: 0.98;\n  overflow-wrap: normal;\n  text-shadow: 0.4px 0.45px 0 rgba(23, 23, 20, 0.2);\n}\n.result-score { position: relative; min-width: min(100%, 290px); padding: 4px 16px; font-family: var(--font-display); font-size: clamp(4.3rem, 18cqi, 6.5rem); letter-spacing: 0.04em; line-height: 1; }\n.result-score::before,\n.result-score::after { display: none; }\n.result-score span { color: var(--muted-ink); font-size: 0.42em; }\n\n.play-again {\n  position: relative;\n  width: auto;\n  min-width: 154px;\n  min-height: 48px;\n  margin-bottom: clamp(14px, 2.4cqh, 20px);\n  padding: 10px 22px;\n  border: 0;\n  border-radius: 17px 13px 18px 14px / 14px 18px 13px 17px;\n  background-color: var(--ink);\n  background-image: var(--paper-grain), var(--paper-fibers);\n  background-size: 160px 160px, 220px 210px;\n  color: var(--paper-white);\n  box-shadow: 5px 5px 0 var(--paper-blue);\n  cursor: pointer;\n  font-family: var(--font-display);\n  font-size: clamp(1rem, 4cqi, 1.25rem);\n  letter-spacing: 0.06em;\n  transition: transform 90ms ease, box-shadow 90ms ease;\n}\n\n.play-again::before {\n  position: absolute;\n  inset: 0;\n  background: var(--frame-choice) center / 100% 100% no-repeat;\n  content: \"\";\n  opacity: 0.45;\n  pointer-events: none;\n}\n\n.play-again:active { transform: translate(3px, 3px); box-shadow: 2px 2px 0 var(--paper-blue); }\n\n/* Centered sticky-note stack */\n:root {\n  --frame-choice-bold: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M3.4 8 C19 4.8 34 6.2 49 5.4 C66 4.5 82 6 97 6.8 C97.7 34 96.6 62 97.2 92 C79 95.2 64 93.5 49 94.3 C31 95.6 17 93.6 3.1 94 C2.4 65 3.8 38 3.4 8 Z' fill='none' stroke='%23171714' stroke-width='2.6' vector-effect='non-scaling-stroke' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\");\n  --fill-choice: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M3.4 8 C19 4.8 34 6.2 49 5.4 C66 4.5 82 6 97 6.8 C97.7 34 96.6 62 97.2 92 C79 95.2 64 93.5 49 94.3 C31 95.6 17 93.6 3.1 94 C2.4 65 3.8 38 3.4 8 Z' fill='%23000'/%3E%3C/svg%3E\");\n}\n\n#root {\n  padding:\n    var(--safe-top)\n    max(25px, env(safe-area-inset-right, 0px))\n    var(--safe-bottom)\n    max(25px, env(safe-area-inset-left, 0px));\n}\n\n#root::before,\n#root::after,\n.game-screen::before,\n.game-screen::after { display: none; }\n\n.game-screen {\n  position: relative;\n  display: grid;\n  width: min(100%, 650px);\n  height: 100%;\n  max-height: none;\n  grid-template-rows: 1fr;\n  place-items: center;\n  padding: 0;\n  background: transparent;\n  container-type: size;\n  animation: none;\n}\n\n.status-bar {\n  position: absolute;\n  z-index: 20;\n  top: 0;\n  right: 0;\n  left: 0;\n  display: grid;\n  grid-template-columns: 1fr 1fr;\n  align-items: center;\n  padding: 1px 4px 0;\n  color: var(--ink);\n  font-size: var(--font-ui-size);\n  letter-spacing: 0.01em;\n  pointer-events: none;\n}\n\n.status-bar .score-box {\n  justify-self: start;\n  -webkit-text-stroke: 0.35px currentColor;\n  paint-order: stroke fill;\n}\n\n.status-bar .timer-box {\n  justify-self: end;\n  -webkit-text-stroke: 0.35px currentColor;\n  paint-order: stroke fill;\n}\n\n.status-bar .timer-box--paused {\n  color: var(--ink);\n}\n\n.start-hint {\n  position: absolute;\n  z-index: 10;\n  top: max(42px, calc(50% - min(48cqi, 35cqh, 260px) - clamp(26px, 4.5cqh, 42px) - 12px));\n  left: 50%;\n  width: min(90%, 360px);\n  color: rgba(23, 23, 20, 0.64);\n  font-family: var(--font-display);\n  font-size: calc(var(--font-ui-size) * 0.8);\n  font-weight: 600;\n  letter-spacing: 0.035em;\n  line-height: 1.1;\n  text-align: center;\n  text-wrap: balance;\n  pointer-events: none;\n  transform: translateX(-50%) rotate(-0.35deg);\n  -webkit-text-stroke: 0.34px currentColor;\n  paint-order: stroke fill;\n}\n\n.sticky-stage {\n  position: relative;\n  isolation: isolate;\n  width: min(96cqi, 70cqh, 520px);\n  aspect-ratio: 1;\n  place-self: center;\n  perspective: 1100px;\n}\n\n.sticky-layer,\n.sticky-note {\n  position: absolute;\n  inset: 0;\n  border: 0;\n  border-radius: 10px 7px 11px 8px / 8px 11px 7px 10px;\n  background-image:\n    linear-gradient(118deg, rgba(255, 255, 255, 0.2), transparent 38%, rgba(65, 52, 14, 0.06)),\n    var(--paper-grain),\n    var(--paper-fibers);\n  background-size: 100% 100%, 160px 160px, 220px 210px;\n  background-blend-mode: soft-light, multiply, multiply;\n  box-shadow:\n    0 18px 24px rgba(23, 23, 20, 0.16),\n    0 3px 4px rgba(23, 23, 20, 0.1),\n    inset 0 1px rgba(255, 255, 255, 0.32);\n  transform: translate3d(var(--note-x), var(--note-y), 0) rotate(var(--note-rotation));\n  transform-origin: center;\n}\n\n.sticky-layer {\n  pointer-events: none;\n  contain: paint;\n}\n\n.sticky-layer--far { z-index: 1; }\n.sticky-layer--near { z-index: 2; }\n.sticky-note { z-index: 3; }\n\n.sticky-layer--yellow,\n.sticky-note--yellow { background-color: var(--paper); }\n\n.sticky-layer--green,\n.sticky-note--green { background-color: var(--paper-green); }\n\n.sticky-layer--purple,\n.sticky-note--purple { background-color: var(--paper-purple); }\n\n.sticky-note {\n  display: grid;\n  min-width: 0;\n  min-height: 0;\n  grid-template-rows: auto minmax(0, 1fr) auto;\n  gap: clamp(7px, 1.2cqh, 11px);\n  overflow: hidden;\n  padding: clamp(17px, 4.8cqi, 25px);\n  animation: sticky-enter 260ms cubic-bezier(0.25, 1, 0.5, 1) both;\n}\n\n.sticky-note::before {\n  position: absolute;\n  z-index: -1;\n  top: 0;\n  right: 0;\n  left: 0;\n  height: 18%;\n  background: linear-gradient(to bottom, rgba(255, 255, 255, 0.2), transparent 72%);\n  content: \"\";\n  pointer-events: none;\n}\n\n.sticky-note::after {\n  position: absolute;\n  right: 0;\n  bottom: 0;\n  width: clamp(32px, 10cqi, 54px);\n  aspect-ratio: 1;\n  background: linear-gradient(135deg, transparent 0 48%, rgba(255, 255, 255, 0.5) 51%, rgba(23, 23, 20, 0.09) 100%);\n  clip-path: polygon(100% 0, 100% 100%, 0 100%);\n  content: \"\";\n  opacity: 0.44;\n  pointer-events: none;\n  transform: translate(30%, 30%) scale(0.72);\n  transform-origin: 100% 100%;\n}\n\n.sticky-note__head {\n  position: relative;\n  z-index: 1;\n  display: grid;\n  min-width: 0;\n  grid-template-columns: 1fr auto 1fr;\n  align-items: baseline;\n  gap: 8px;\n}\n\n.question-copy {\n  grid-row: 2;\n  max-width: 31ch;\n  margin: 0 auto;\n  color: var(--ink);\n  font-size: var(--font-ui-size);\n  font-weight: 600;\n  line-height: 1.22;\n  text-align: center;\n  text-wrap: balance;\n  overflow-wrap: anywhere;\n  -webkit-text-stroke: 0.28px currentColor;\n  paint-order: stroke fill;\n}\n\n.sticky-note__head .question-count {\n  justify-self: start;\n  padding-top: 0;\n  font-size: calc(var(--font-ui-size) * 0.8);\n  font-weight: 600;\n  letter-spacing: 0.02em;\n  -webkit-text-stroke: 0.32px currentColor;\n  paint-order: stroke fill;\n}\n\n.sticky-note__head h1 {\n  grid-column: 2;\n  max-width: none;\n  margin: 0;\n  font-family: var(--font-display);\n  font-size: clamp(28px, min(7vw, 4.8vh), 38px);\n  font-weight: 600;\n  letter-spacing: 0.005em;\n  line-height: 1.02;\n  text-align: center;\n  white-space: nowrap;\n  -webkit-text-stroke: 0.48px currentColor;\n  paint-order: stroke fill;\n}\n\n.sticky-note .question-card {\n  grid-row: 2;\n  position: relative;\n  display: grid;\n  min-height: 0;\n  grid-template-rows: minmax(0, 1fr);\n  gap: 3px;\n  padding: 0;\n  background: transparent;\n  filter: none;\n}\n\n.sticky-note .question-card--intro {\n  grid-template-rows: minmax(0, 1fr);\n}\n\n.sticky-note .question-card--intro .feedback {\n  display: none;\n}\n\n.sticky-note .question-card::before,\n.sticky-note .question-card::after { display: none; }\n\n.sticky-note .flag-stage {\n  min-height: 0;\n}\n\n.sticky-note .question-visual {\n  font-size: clamp(64px, min(23cqi, 16cqh), 110px);\n  filter: drop-shadow(0 5px 5px rgba(23, 23, 20, 0.12));\n  transform: none;\n}\n\n.sticky-note .feedback {\n  position: absolute;\n  right: 0;\n  bottom: 0;\n  left: 0;\n  min-height: 30px;\n  padding: 2px 6px;\n  font-family: var(--font-hand);\n  font-size: var(--font-ui-size);\n  font-weight: 700;\n  letter-spacing: 0.055em;\n  line-height: 1.1;\n}\n\n.sticky-note .feedback > span {\n  flex: none;\n  margin-inline-end: 0.42em;\n}\n\n.sticky-note .feedback:not(:empty) {\n  position: relative;\n  border-radius: 0;\n  background: transparent;\n  filter: none;\n  transform: rotate(-0.35deg);\n}\n\n.sticky-note .question-card:has(.feedback:not(:empty)) {\n  grid-template-rows: minmax(0, 1fr) auto;\n}\n\n.sticky-note .question-card:has(.feedback:not(:empty)) .question-visual {\n  font-size: clamp(40px, min(16cqi, 10cqh), 76px);\n}\n\n.sticky-note .feedback:not(:empty)::before { display: none; }\n\n.sticky-note .choices {\n  grid-row: 3;\n  display: grid;\n  grid-template-columns: repeat(2, minmax(0, 1fr));\n  gap: clamp(7px, 1.25cqh, 10px) clamp(7px, 1.8cqi, 11px);\n}\n\n.sticky-note .choice {\n  --choice-feedback-fill: color-mix(in srgb, var(--paper-white) 96%, transparent);\n  min-height: clamp(48px, 7.5cqh, 60px);\n  padding: 7px 10px;\n  border-radius: 12px 9px 13px 10px / 9px 13px 8px 12px;\n  background-color: transparent;\n  background-image: none;\n  box-shadow: none;\n  color: var(--ink);\n  filter: none;\n  font-family: var(--font-options);\n  font-size: clamp(0.85rem, 3.1cqi, 1rem);\n  font-weight: 600;\n  letter-spacing: 0.025em;\n  line-height: 1.15;\n  text-shadow: none;\n}\n\n.sticky-note .choice__mark { font-family: var(--font-options); }\n\n.sticky-note .choice::before {\n  z-index: 2;\n  background: var(--frame-choice-bold) center / 100% 100% no-repeat;\n}\n\n.sticky-note .choice__label,\n.sticky-note .choice__mark {\n  position: relative;\n  z-index: 3;\n}\n\n.sticky-note .choice:nth-child(1) { transform: rotate(-0.35deg); }\n.sticky-note .choice:nth-child(2) { transform: rotate(0.28deg); }\n.sticky-note .choice:nth-child(3) { transform: rotate(0.24deg); }\n.sticky-note .choice:nth-child(4) { transform: rotate(-0.3deg); }\n\n.sticky-note .choice--correct {\n  --choice-feedback-fill: var(--correct);\n  background-color: transparent;\n  color: var(--paper-white);\n}\n\n.sticky-note .choice--incorrect {\n  --choice-feedback-fill: var(--incorrect);\n  background-color: transparent;\n  color: var(--paper-white);\n  text-decoration: none;\n}\n\n.sticky-note .choice::after {\n  position: absolute;\n  z-index: 1;\n  inset: 0;\n  background-color: var(--choice-feedback-fill);\n  content: \"\";\n  pointer-events: none;\n  -webkit-mask: var(--fill-choice) center / 100% 100% no-repeat;\n  mask: var(--fill-choice) center / 100% 100% no-repeat;\n}\n\n.sticky-note .choice--muted { --choice-feedback-fill: color-mix(in srgb, var(--paper-white) 76%, transparent); background-color: transparent; color: rgba(23, 23, 20, 0.42); }\n\n.sticky-note--leaving {\n  pointer-events: none;\n  will-change: transform, opacity;\n  animation: peel-note 350ms 470ms cubic-bezier(0.4, 0, 0.2, 1) forwards;\n}\n\n.sticky-note--leaving::after {\n  animation: peel-corner 350ms 470ms cubic-bezier(0.4, 0, 0.2, 1) forwards;\n}\n\n.result-card {\n  width: min(86cqi, 66cqh, 500px);\n  min-height: min(86cqi, 66cqh, 500px);\n  aspect-ratio: auto;\n  border-radius: 10px 7px 11px 8px / 8px 11px 7px 10px;\n  background-color: var(--paper);\n  background-image:\n    linear-gradient(118deg, rgba(255, 255, 255, 0.2), transparent 38%, rgba(65, 52, 14, 0.06)),\n    var(--paper-grain),\n    var(--paper-fibers);\n  background-size: 100% 100%, 160px 160px, 220px 210px;\n  background-blend-mode: soft-light, multiply, multiply;\n  box-shadow: 0 18px 24px rgba(23, 23, 20, 0.16);\n  transform: rotate(-0.4deg);\n}\n\n.result-card::before,\n.result-card::after { display: none; }\n\n/* Shared viewport-based size keeps HUD, note and guidance text identical. */\n.result-kicker { font-size: var(--font-ui-size); }\n.result-card h1 { font-size: clamp(38px, min(10vw, 6.6vh), 56px); }\n.result-score { font-size: clamp(80px, min(22vw, 14vh), 120px); }\n.play-again { font-size: var(--font-ui-size); }\n\n@keyframes sticky-enter {\n  from {\n    opacity: 0.72;\n    transform: translate3d(var(--note-x), calc(var(--note-y) + 10px), 0) rotate(var(--note-rotation)) scale(0.985);\n  }\n  to {\n    opacity: 1;\n    transform: translate3d(var(--note-x), var(--note-y), 0) rotate(var(--note-rotation)) scale(1);\n  }\n}\n\n@keyframes peel-note {\n  0% {\n    opacity: 1;\n    transform: translate3d(var(--note-x), var(--note-y), 0) rotate(var(--note-rotation)) rotateY(0) scale(1);\n  }\n  24% {\n    opacity: 1;\n    transform: translate3d(calc(var(--note-x) + 10px), calc(var(--note-y) - 5px), 28px) rotate(calc(var(--note-rotation) + 1.4deg)) rotateY(-7deg) scale(1.01);\n  }\n  100% {\n    opacity: 0;\n    transform: translate3d(calc(var(--note-x) + 112%), calc(var(--note-y) - 20%), 60px) rotate(calc(var(--note-rotation) + 15deg)) rotateY(-30deg) scale(0.97);\n  }\n}\n\n@keyframes peel-corner {\n  0% { opacity: 0.44; transform: translate(30%, 30%) scale(0.72); }\n  35% { opacity: 0.92; transform: translate(6%, 6%) scale(1.12) rotate(-7deg); }\n  100% { opacity: 0.12; transform: translate(-18%, -18%) scale(1.5) rotate(-14deg); }\n}\n\n@keyframes paper-enter {\n  from { opacity: 0; transform: translateY(18px) rotate(0.8deg); }\n  to { opacity: 1; transform: translateY(0) rotate(0); }\n}\n\n@keyframes subject-in {\n  from { opacity: 0; transform: translateY(12px) rotate(-4deg) scale(0.88, 0.82); }\n  to { opacity: 1; transform: translateY(0) rotate(-1.5deg) scale(1.13, 1); }\n}\n\n@keyframes stamp-in {\n  from { opacity: 0; transform: rotate(-3deg) scale(1.14); }\n  to { opacity: 1; transform: rotate(-0.7deg) scale(1); }\n}\n\n@media (max-width: 390px) {\n  #root { padding-inline: max(25px, env(safe-area-inset-left, 0px)); }\n  .game-screen { padding-inline: 0; }\n  .paper-head h1 { font-size: clamp(1.85rem, 9cqi, 2.6rem); }\n  .choice { padding-inline: 8px; }\n}\n\n@media (max-height: 690px) {\n  #root { padding-block: var(--safe-top) var(--safe-bottom); }\n  .game-screen { gap: 0; padding-block: 0; }\n  .paper-head { padding-bottom: 6px; }\n  .paper-head h1 { font-size: clamp(1.75rem, min(7.5cqi, 5cqh), 2.4rem); }\n  .question-card { min-height: 88px; padding-block: 5px; }\n  .sticky-note .question-card { min-height: 0; padding: 0; }\n  .question-visual { font-size: clamp(64px, min(27cqi, 16cqh), 116px); }\n  .choice { min-height: 48px; padding-block: 7px; }\n}\n\n@media (prefers-reduced-motion: reduce) {\n  *,\n  *::before,\n  *::after {\n    animation-duration: 1ms !important;\n    animation-delay: 0ms !important;\n    transition-duration: 1ms !important;\n  }\n\n  .sticky-note--leaving {\n    opacity: 1 !important;\n    transform: translate3d(var(--note-x), var(--note-y), 0) rotate(var(--note-rotation)) !important;\n  }\n}\n\n/* Theme surface and approved typography adjustments; component positions preserved. */\n/* Local grass photo and subtle hand-drawn tactical markings. */\nbody {\n  background-color: var(--desk);\n  background-image: repeating-linear-gradient(0deg, rgba(0,30,10,.36) 0 10%, rgba(0,30,10,.28) 10% 20%), url(\"./assets/grass.jpg\");\n  background-size: 100% 100%, 340px 340px;\n  background-repeat: repeat;\n  background-blend-mode: multiply, luminosity;\n}\n#root { z-index: 1; }\nbody::before {\n  content: \"\";\n  position: fixed;\n  inset: 0;\n  z-index: 0;\n  pointer-events: none;\n  background: url(\"./assets/strategy.svg?v=inset-2\") center / cover no-repeat;\n}\n.status-bar, .start-hint { color: #fffdf5; }\n.status-bar .score-box, .status-bar .timer-box, .status-bar .timer-box--paused, .status-bar .timer-box--urgent { color: #fffdf5; }\n.flag-stage .question-copy { grid-row: auto; letter-spacing: 0.035em; }\n.sticky-note .feedback { font-size: calc(var(--font-ui-size) * 0.8); }\n/* The second palette slot is the red card. Keep feedback high-contrast. */\n.sticky-note--green .feedback--incorrect:not(:empty),\n.sticky-note--green .feedback--correct:not(:empty) { color: #171714; }\n\n/* Preserve the complete gameplay card in standby; external HUD stays absent. */\n.game-screen--idle .choice { cursor: default; }\n.game-screen--idle .choice:hover { filter: none; }\n.game-screen--idle .sticky-note--leaving,\n.game-screen--idle .sticky-note--leaving::after { animation-delay: 1000ms; }\n.idle-hand {\n  position: absolute;\n  z-index: 6;\n  width: 50px;\n  height: 56px;\n  left: calc(75% - 18.5px);\n  top: calc(35% - 3.3px);\n  transform-origin: 18.5px 3.3px;\n  pointer-events: none;\n  opacity: 0;\n  filter: none;\n  animation: idle-point 3100ms cubic-bezier(.25,.7,.3,1) both;\n}\n.idle-hand svg { display: block; width: 100%; height: 100%; overflow: visible; }\n@keyframes idle-point {\n  0%, 22% { opacity: 0; transform: translate(30px, 26px) rotate(-10deg); }\n  40%, 52% { opacity: 1; transform: translate(0, 0) rotate(-10deg); }\n  56% { opacity: 1; transform: translate(0, 2px) rotate(-10deg) scale(.86); }\n  61%, 69% { opacity: 1; transform: translate(0, 0) rotate(-10deg); }\n  77%, 100% { opacity: 0; transform: translate(10px, 12px) rotate(-10deg); }\n}\n.game-screen--idle[data-running=\"false\"] *,\n.game-screen--idle[data-running=\"false\"] *::before,\n.game-screen--idle[data-running=\"false\"] *::after { animation-play-state: paused; }\n@media (prefers-reduced-motion: reduce) {\n  .idle-hand { animation: none !important; opacity: 1; transform: rotate(-10deg); }\n  }\n";
const DEFAULT_CONFIG = {
  FEEDBACK_DELAY_MS: 1100,
  QUESTION_TIME_SECONDS: 10,
  QUESTION_PROMPT: '',
  TXT_START_HINT: "TAP AN ANSWER TO BEGIN",
  TXT_SCORE: "SCORE",
  MSG_CORRECT: "CORRECT!",
  MSG_INCORRECT: "ANSWER:",
  BTN_PLAY_AGAIN: "TRY AGAIN",
  RESULT_KICKER: 'RESULT',
  EVAL_PERFECT: "PERFECT!",
  EVAL_GREAT: "GREAT JOB!",
  EVAL_GOOD: "NICE TRY!",
  EVAL_LOW: "KEEP GOING!"
};
let audioContext = null;
function getAudioContext() {
  if (audioContext) return audioContext;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;
  audioContext = new AudioContextClass();
  return audioContext;
}
function playTone(context, frequency, start, duration, volume = 0.045) {
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(frequency, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  oscillator.connect(gain).connect(context.destination);
  oscillator.start(start);
  oscillator.stop(start + duration + 0.02);
}
async function playFeedbackSound(kind) {
  try {
    const context = getAudioContext();
    if (!context) return;
    if (context.state === 'suspended') await context.resume();
    const now = context.currentTime;
    if (kind === 'correct') {
      playTone(context, 523.25, now, 0.14);
      playTone(context, 659.25, now + 0.12, 0.18);
    } else if (kind === 'incorrect') {
      playTone(context, 220, now, 0.18);
      playTone(context, 164.81, now + 0.14, 0.24);
    } else if (kind === 'complete') {
      playTone(context, 523.25, now, 0.18);
      playTone(context, 659.25, now + 0.14, 0.18);
      playTone(context, 783.99, now + 0.28, 0.3);
    } else {
      playTone(context, 392, now, 0.08, 0.025);
    }
  } catch {
    // Audio is optional. The quiz remains playable when the host blocks it.
  }
}
function vibrate(style = 'light') {
  try {
    if (window.tt?.vibrate) {
      window.tt.vibrate({
        style,
        fail(error) {
          console.warn('[vibrate]', error);
        }
      });
    } else if (navigator.vibrate) {
      navigator.vibrate(style === 'notification_error' ? [35, 35, 55] : 25);
    }
  } catch {
    // Haptics are optional.
  }
}
function fallbackReplacementValues(config = {}) {
  const values = {};
  ['tweaks', 'texts', 'images', 'mentions', 'motions'].forEach(section => {
    (config[section] || []).forEach(item => {
      if (!item?.id) return;
      const hasDefault = Object.prototype.hasOwnProperty.call(item, 'default');
      if (hasDefault && item.value === item.default) return;
      values[item.id] = item.value ?? item.path;
    });
  });
  return values;
}
async function loadReplacementConfig() {
  try {
    const response = await fetch('./game.config.json', {
      cache: 'no-store'
    });
    if (!response.ok) return {};
    const config = await response.json();
    return window.QuizCore?.extractReplacementValues ? window.QuizCore.extractReplacementValues(config) : fallbackReplacementValues(config);
  } catch {
    return {};
  }
}
function resolveConfiguredTheme(config) {
  const explicitThemeConfig = {
    ...config,
    COLOR_BACKGROUND: config.COLOR_BACKGROUND,
    COLOR_CARD_PRIMARY: config.COLOR_CARD_PRIMARY,
    COLOR_CARD_SECONDARY: config.COLOR_CARD_SECONDARY,
    COLOR_CARD_TERTIARY: config.COLOR_CARD_TERTIARY,
    COLOR_OPTION: config.COLOR_OPTION,
    COLOR_TEXT: config.COLOR_TEXT,
    COLOR_ACCENT: config.COLOR_ACCENT,
    COLOR_CORRECT: config.COLOR_CORRECT,
    COLOR_INCORRECT: config.COLOR_INCORRECT
  };
  return window.QuizCore.resolveThemeVariables(explicitThemeConfig, window.QUIZ_PACK?.theme);
}
function buildRound(previousIds = [], config = {}) {
  const pack = window.QUIZ_PACK || {};
  return window.QuizCore.buildRound(pack.questions || [], {
    count: Number(config.ROUND_QUESTIONS ?? pack.config?.ROUND_QUESTIONS) || 10,
    mix: pack.mix || {
      easy: 4,
      medium: 4,
      hard: 2
    },
    previousIds,
    random: Math.random
  });
}
function AnswerButton({
  choice,
  question,
  selectedAnswer,
  locked,
  onSelect,
  demoTarget = false,
  demo = false
}) {
  const isCorrect = choice === question.answer;
  const isSelected = choice === selectedAnswer;
  const state = locked ? isCorrect ? 'correct' : isSelected ? 'incorrect' : 'muted' : 'idle';
  const mark = locked && isCorrect ? '✓' : locked && isSelected ? '✕' : null;
  return <button type="button" className={`choice choice--${state}`} disabled={locked && !demo} tabIndex={demo ? -1 : undefined} onClick={() => onSelect(choice)}>
      <span className="choice__label">{choice}</span>
      {mark && <span className="choice__mark" aria-hidden="true">{mark}</span>}
      {demoTarget && <span className="idle-hand" aria-hidden="true">
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" stroke="#000000" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 50 56"><circle className="tap-ring" stroke="#000000" strokeWidth="1.4" opacity="0.5" cx="18.5" cy="3.3" r="9" /><g transform="translate(-10 -20)"><path fill="#ffffff" d="M25 66v-6c-4-3-7-7-10-12-2-3 1-6 4-4l6 5V27c0-5 7-5 7 0v14c0-4 6-4 6 0v2c0-4 6-4 6 0v3c0-4 5-4 5 0v5c0 5-2 9-5 12v3Z" /><path className="hand-detail" strokeWidth="1.3" d="M32 41v6m6-4v5m6-2v5M25 61h19m-19-12 3 3" /></g></svg>
      </span>}
    </button>;
}
function QuizScreen({
  config,
  question,
  questionIndex,
  totalQuestions,
  score,
  selectedAnswer,
  locked,
  secondsLeft,
  timedOut,
  showStartHint,
  onSelect,
  demo = false,
  demoChoice = null,
  running = true
}) {
  const answeredCorrectly = locked && selectedAnswer === question.answer;
  const visual = question.visual || question.flagEmoji || '';
  const prompt = question.prompt || config.QUESTION_PROMPT || '';
  const stack = window.QuizCore.getStickyStack(questionIndex);
  const layerStyle = layer => ({
    '--note-rotation': `${layer.rotation}deg`,
    '--note-x': `${layer.x}px`,
    '--note-y': `${layer.y}px`
  });
  return <main className={`game-screen${demo ? ' game-screen--idle' : ''}`} aria-live={demo ? 'off' : 'polite'} data-running={running}>
      {!demo && <section className="status-bar">
        <div className="score-box">{config.TXT_SCORE || "SCORE"} {score}</div>
        <div className={`timer-box${showStartHint ? ' timer-box--paused' : secondsLeft <= 3 ? ' timer-box--urgent' : ''}`} aria-label={showStartHint ? `Timer paused at ${secondsLeft} seconds` : `${secondsLeft} seconds remaining`}>
          {secondsLeft}s
        </div>
      </section>}

      {!demo && showStartHint && <div className="start-hint">{config.TXT_START_HINT || "TAP AN ANSWER TO BEGIN"}</div>}

      <section className="sticky-stage">
        <div className={`sticky-layer sticky-layer--${stack[2].color} sticky-layer--far`} style={layerStyle(stack[2])} aria-hidden="true" />
        <div className={`sticky-layer sticky-layer--${stack[1].color} sticky-layer--near`} style={layerStyle(stack[1])} aria-hidden="true" />
        <section className={`sticky-note sticky-note--${stack[0].color}${locked ? ' sticky-note--leaving' : ''}`} style={layerStyle(stack[0])} key={question.id}>
          <header className="sticky-note__head">
            <span className="question-count" aria-label={`Question ${questionIndex + 1} of ${totalQuestions}`}>
              {questionIndex + 1} / {totalQuestions}
            </span>
            <h1>{config.GAME_TITLE || "FOOTBALL QUIZ"}</h1>
          </header>

          {visual && prompt && <p className="question-copy">{prompt}</p>}

          <section className={`question-card${showStartHint ? ' question-card--intro' : ''}`}>
            <div className="flag-stage">
              {visual ? <div className="question-visual" role="img" aria-label={question.visualLabel || question.answer}>
                  {visual}
                </div> : <p className="question-copy">{prompt}</p>}
            </div>
            <div className={`feedback feedback--${answeredCorrectly && !timedOut ? 'correct' : 'incorrect'}`}>
              {locked && (timedOut ? <><span aria-hidden="true">✕</span> TIME’S UP · {config.MSG_INCORRECT} {question.answer}</> : answeredCorrectly ? <><span aria-hidden="true">✓</span> {config.MSG_CORRECT}</> : <><span aria-hidden="true">✕</span> {config.MSG_INCORRECT} {question.answer}</>)}
            </div>
          </section>

          <section className="choices" aria-label="Answer choices">
            {question.displayChoices.map(choice => <AnswerButton key={choice} choice={choice} question={question} selectedAnswer={selectedAnswer} locked={locked} onSelect={onSelect} demo={demo} demoTarget={demo && choice === demoChoice} />)}
          </section>
        </section>
      </section>
    </main>;
}
function ResultScreen({
  config,
  score,
  totalQuestions,
  onPlayAgain
}) {
  useEffect(() => {
    window.FootballConfetti?.show(score, totalQuestions);
  }, [score, totalQuestions]);
  const evaluation = window.QuizCore.getEvaluation(score, totalQuestions, {
    perfect: config.EVAL_PERFECT || "PERFECT!",
    great: config.EVAL_GREAT || "GREAT JOB!",
    good: config.EVAL_GOOD || "NICE TRY!",
    low: config.EVAL_LOW
  });
  return <main className="result-screen">
      <section className="result-card">
        <div className="result-kicker">{config.RESULT_KICKER || 'RESULT'}</div>
        <h1>{evaluation}</h1>
        <div className="result-score">{score}<span> / {totalQuestions}</span></div>
        <button type="button" className="play-again" onClick={onPlayAgain}>
          {config.BTN_PLAY_AGAIN || "TRY AGAIN"}
        </button>
      </section>
    </main>;
}
function QuizApp() {
  const [host, setHost] = useState(() => window.FootballHost.getState());
  const canPlay = host.started && host.active && host.visible;
  const [config, setConfig] = useState(null);
  const [round, setRound] = useState([]);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [score, setScore] = useState(0);
  const [selectedAnswer, setSelectedAnswer] = useState(null);
  const [locked, setLocked] = useState(false);
  const [screen, setScreen] = useState('loading');
  const [secondsLeft, setSecondsLeft] = useState(10);
  const [timedOut, setTimedOut] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const previousIdsRef = useRef([]);
  const advanceTimeoutRef = useRef(null);
  const timerRef = useRef(null);
  const answerCommittedRef = useRef(false);
  const clearTimers = useCallback(() => {
    if (advanceTimeoutRef.current) window.clearTimeout(advanceTimeoutRef.current);
    if (timerRef.current) window.clearInterval(timerRef.current);
    advanceTimeoutRef.current = null;
    timerRef.current = null;
  }, []);
  const startRound = useCallback(nextConfig => {
    clearTimers();
    const nextRound = buildRound(previousIdsRef.current, nextConfig);
    previousIdsRef.current = nextRound.map(question => question.id);
    setRound(nextRound);
    setQuestionIndex(0);
    setScore(0);
    setSelectedAnswer(null);
    answerCommittedRef.current = false;
    setLocked(false);
    setSecondsLeft(Number(nextConfig.QUESTION_TIME_SECONDS) || 10);
    setTimedOut(false);
    setHasStarted(false);
    setScreen('playing');
  }, [clearTimers]);
  useEffect(() => window.FootballHost.subscribe(setHost), []);
  useEffect(() => {
    let mounted = true;
    loadReplacementConfig().then(replacementConfig => {
      if (!mounted) return;
      const nextConfig = window.QuizCore.mergeTemplateConfig(DEFAULT_CONFIG, window.QUIZ_PACK?.config, replacementConfig);
      const theme = resolveConfiguredTheme(nextConfig);
      Object.entries(theme).forEach(([property, value]) => {
        document.documentElement.style.setProperty(property, value);
      });
      setConfig(nextConfig);
      startRound(nextConfig);
    });
    return () => {
      mounted = false;
      clearTimers();
      window.FootballConfetti?.clear?.();
    };
  }, [clearTimers, startRound]);
  useEffect(() => {
    if (config) window.FootballHost.ready();
  }, [config]);
  useEffect(() => {
    if (!canPlay) {
      clearTimers();
      window.FootballConfetti?.clear?.();
      if (audioContext?.state === 'running') audioContext.suspend().catch(() => {});
    }
  }, [canPlay, clearTimers]);
  const totalQuestions = round.length || Number(config?.ROUND_QUESTIONS) || 10;
  const timingState = window.QuizCore?.getQuizTimingState({
    hasStarted,
    screen,
    locked
  }) || {
    timerRunning: false,
    showStartHint: !hasStarted && screen === 'playing'
  };
  const advanceQuestion = useCallback(() => {
    if (questionIndex >= round.length - 1) {
      setScreen('result');
      playFeedbackSound('complete');
      return;
    }
    setQuestionIndex(index => index + 1);
    setSelectedAnswer(null);
    answerCommittedRef.current = false;
    setLocked(false);
    setSecondsLeft(Number(config.QUESTION_TIME_SECONDS) || 10);
    setTimedOut(false);
  }, [config, questionIndex, round.length]);
  const selectAnswer = useCallback(answer => {
    if (!canPlay || answerCommittedRef.current || locked || screen !== 'playing' || secondsLeft <= 0) return;
    setHasStarted(true);
    if (timerRef.current) window.clearInterval(timerRef.current);
    const question = round[questionIndex];
    const correct = answer === question.answer;
    answerCommittedRef.current = true;
    setLocked(true);
    setSelectedAnswer(answer);
    setTimedOut(false);
    if (correct) setScore(currentScore => currentScore + 1);
    vibrate(correct ? 'notification_success' : 'notification_error');
    playFeedbackSound(correct ? 'correct' : 'incorrect');
  }, [canPlay, locked, questionIndex, round, screen, secondsLeft]);
  useEffect(() => {
    if (!canPlay || !config || !timingState.timerRunning) return undefined;
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = window.setInterval(() => {
      setSecondsLeft(current => window.QuizCore.tickQuestionTimer(current).secondsLeft);
    }, 1000);
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, [canPlay, config, questionIndex, timingState.timerRunning]);
  useEffect(() => {
    if (!canPlay || !config || !hasStarted || screen !== 'playing' || locked || secondsLeft !== 0 || answerCommittedRef.current) return;
    answerCommittedRef.current = true;
    if (timerRef.current) window.clearInterval(timerRef.current);
    setLocked(true);
    setSelectedAnswer(null);
    setTimedOut(true);
    vibrate('notification_error');
    playFeedbackSound('incorrect');
  }, [canPlay, config, hasStarted, locked, screen, secondsLeft]);

  // Pause feedback advancement together with the real timer when returning to Feed.
  useEffect(() => {
    if (!canPlay || !locked || screen !== 'playing') return undefined;
    advanceTimeoutRef.current = window.setTimeout(advanceQuestion, Number(config.FEEDBACK_DELAY_MS) || 1100);
    return () => window.clearTimeout(advanceTimeoutRef.current);
  }, [canPlay, locked, screen, advanceQuestion, config]);
  const playAgain = useCallback(() => {
    vibrate('light');
    playFeedbackSound('tap');
    window.FootballConfetti?.clear?.();
    startRound(config);
  }, [config, startRound]);
  if (!config || screen === 'loading') return <div className="loading">Loading…</div>;
  // Batch 2: the real first question is visible immediately; host gating remains in selectAnswer.
  if (screen === 'result') {
    return <ResultScreen config={config} score={score} totalQuestions={totalQuestions} onPlayAgain={playAgain} />;
  }
  const question = round[questionIndex];
  if (!question) return <div className="loading">Loading…</div>;
  return <QuizScreen config={config} question={question} questionIndex={questionIndex} totalQuestions={totalQuestions} score={score} selectedAnswer={selectedAnswer} locked={locked} secondsLeft={secondsLeft} timedOut={timedOut} showStartHint={timingState.showStartHint} onSelect={selectAnswer} />;
}
function App() {
  return <><style>{QUIZ_STYLES}</style><QuizApp /></>;
}
createRoot(document.getElementById('root')).render(<App />);

// Original runtime assets and Config slots retained for static platform pruning.
const EXTRA_ASSET_REFS = {
  "paths": ["./assets/fonts/bangers/Bangers-Regular.woff2", "./assets/grass.jpg", "./assets/guide-hand.svg", "./assets/strategy.svg"],
  "image_ids": []
};
void EXTRA_ASSET_REFS;
document.documentElement.lang = "en";
