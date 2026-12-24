import React, { useState, useEffect, useLayoutEffect, useRef, useMemo } from 'react';
import { createRoot } from 'react-dom/client';

// All game logic, components and styles live here. No runtime imports beyond React.
const SIZE = 6;
const MARKS = ['#f3da76', '#b8d8ed', '#d6c4ea', '#bfd5b3', '#efbba8'];
function wordsOf(phrase) {
  return String(phrase || '').toUpperCase().match(/[ぁ-ゖー]+/g) || [];
}
function validPhrase(phrase) {
  const words = wordsOf(phrase);
  return /^[ぁ-ゖー\s。！？.!?]+$/.test(phrase || '') && words.length >= 2 && words.length <= 5 && words.every(w => w.length >= 2 && w.length <= SIZE) && new Set(words).size === words.length && !words.some((w, i) => words.some((v, j) => i !== j && v.includes(w)));
}
function random(seed) {
  let s = seed >>> 0;
  return () => {
    s += 0x6D2B79F5;
    let t = s;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function occurrences(grid, word) {
  const found = [];
  for (let r = 0; r < grid.length; r++) for (let c = 0; c < grid[r].length; c++) for (const [dr, dc] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
    const cells = Array.from(word, (_, i) => [r + dr * i, c + dc * i]);
    if (cells.every(([y, x], i) => grid[y]?.[x] === word[i])) found.push(cells);
  }
  return found;
}
function makePuzzle(phrase, seed, size = SIZE) {
  const words = wordsOf(phrase),
    rng = random(seed),
    alphabet = 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん';
  for (let attempt = 0; attempt < 600; attempt++) {
    const grid = Array.from({
      length: size
    }, () => Array(size).fill(''));
    const placements = [];
    for (let i = 0; i < words.length; i++) {
      const word = words[i],
        choices = [];
      // Each puzzle has both orientations. No overlaps: markers stay unambiguous.
      const direction = i % 2;
      for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
        const cells = Array.from(word, (_, j) => [r + direction * j, c + (1 - direction) * j]);
        if (cells.every(([y, x]) => y < size && x < size && !grid[y][x])) choices.push(cells);
      }
      if (!choices.length) break;
      const cells = choices[Math.floor(rng() * choices.length)];
      cells.forEach(([r, c], j) => {
        grid[r][c] = word[j];
      });
      placements.push({
        word,
        cells
      });
    }
    if (placements.length !== words.length) continue;
    grid.forEach(row => row.forEach((v, i) => {
      if (!v) row[i] = alphabet[Math.floor(rng() * alphabet.length)];
    }));
    if (words.every(w => occurrences(grid, w).length === 1)) return {
      grid,
      placements,
      words,
      phrase
    };
  }
  // Deterministic row placement is a bounded fallback for edited phrases.
  for (let attempt = 0; attempt < 600; attempt++) {
    const grid = Array.from({
      length: size
    }, () => Array.from({
      length: size
    }, () => alphabet[Math.floor(rng() * alphabet.length)]));
    const placements = words.map((word, r) => {
      const cells = Array.from(word, (_, c) => [r, c]);
      cells.forEach(([y, x], i) => {
        grid[y][x] = word[i];
      });
      return {
        word,
        cells
      };
    });
    if (words.every(w => occurrences(grid, w).length === 1)) return {
      grid,
      placements,
      words,
      phrase
    };
  }
  throw new Error('Phrase cannot form a unique board');
}
function flattenConfig(raw) {
  const cfg = {};
  for (const section of ['tweaks', 'texts', 'images']) for (const item of raw[section] || []) {
    cfg[item.id] = item.path ?? item.value ?? item.default;
    if (item.id.startsWith('PHRASE_') && !validPhrase(cfg[item.id])) cfg[item.id] = validPhrase(item.default) ? item.default : '';
  }
  return cfg;
}
const HISTORY_KEY = 'word-up:phrase-history:ja:v1';
function phraseKey(phrase) {
  return wordsOf(phrase).join(' ');
}
function phraseBank(cfg) {
  const seen = new Set();
  return Object.entries(cfg || {}).filter(([id]) => /^PHRASE_\d+$/.test(id)).sort(([a], [b]) => Number(a.slice(7)) - Number(b.slice(7))).map(([, value]) => value).filter(phrase => {
    if (!validPhrase(phrase) || seen.has(phraseKey(phrase))) return false;
    seen.add(phraseKey(phrase));
    return true;
  });
}
function readingFor(phrase, cfg) {
  const id = Object.keys(cfg || {}).find(key => /^PHRASE_\d+$/.test(key) && phraseKey(cfg[key]) === phraseKey(phrase));
  const index = id?.slice(7);
  const full = cfg?.['READING_' + index] || cfg?.READING_FALLBACK || "机の上には、新しいページが待っています。このことばを、これからの一年への問いとして読んでみて。今のあなたとどこでつながり、何に気づかせてくれるでしょう？";
  return {
    full,
    short: cfg?.['READING_SHORT_' + index] || full
  };
}
function nextQuestion(phrases, history = {}, rng = Math.random) {
  const bank = phrases.length ? phrases : ["いとを たどろう。"],
    allowed = new Set(bank.map(phraseKey));
  let seen = Array.isArray(history?.seen) ? [...new Set(history.seen.filter(key => allowed.has(key)))] : [];
  let remaining = bank.filter(phrase => !seen.includes(phraseKey(phrase)));
  if (!remaining.length) {
    seen = [];
    remaining = bank.filter(phrase => bank.length === 1 || phraseKey(phrase) !== history?.last);
  }
  const phrase = remaining[Math.floor(rng() * remaining.length)],
    key = phraseKey(phrase);
  return {
    phrase,
    seed: Math.floor(rng() * 4294967296) >>> 0,
    history: {
      seen: [...seen, key],
      last: key
    }
  };
}
function readHistory() {
  try {
    return JSON.parse(window.localStorage.getItem(HISTORY_KEY)) || {};
  } catch {
    return {};
  }
}
function saveHistory(history) {
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  } catch {/* Storage may be disabled in a host; the in-memory deck still works. */}
}
// A short two-note Bingo bell for a word; a rising three-note bell for completion.
// Local synthesis on the RD runtime's shared, gesture-unlocked context; no invented audio asset.
function scheduleBingo(ctx, complete = false) {
  const notes = complete ? [[659.25, 0], [1046.5, .13], [1318.51, .26]] : [[783.99, 0], [1046.5, .13]];
  const voices = [];
  const now = ctx.currentTime;
  notes.forEach(([frequency, delay], i) => {
    const duration = i === notes.length - 1 ? .38 : .15;
    for (const [harmonic, peak] of [[1, .22], [2.76, .035]]) {
      const oscillator = ctx.createOscillator(),
        gain = ctx.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(frequency * harmonic, now + delay);
      gain.gain.setValueAtTime(.0001, now + delay);
      gain.gain.linearRampToValueAtTime(peak, now + delay + .006);
      gain.gain.exponentialRampToValueAtTime(.0001, now + delay + duration);
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      oscillator.start(now + delay);
      oscillator.stop(now + delay + duration + .01);
      oscillator.onended = () => {
        oscillator.disconnect();
        gain.disconnect();
      };
      voices.push({
        stop() {
          const t = ctx.currentTime;
          gain.gain.cancelScheduledValues(t);
          gain.gain.setValueAtTime(Math.max(.0001, gain.gain.value), t);
          gain.gain.linearRampToValueAtTime(.0001, t + .015);
          try {
            oscillator.stop(t + .016);
          } catch {}
        }
      });
    }
  });
  return voices;
}
function Icon({
  type
}) {
  return <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {type === 'hint' ? <><circle cx="12" cy="12" r="9" /><path d="M9.5 8.5a2.6 2.6 0 0 1 5 1c0 1.7-2.5 1.7-2.5 3.5M12 16h.01" /></> : type === 'cancel' ? <path d="m6 6 12 12M18 6 6 18" /> : <><path d="M11 5 6 9H3v6h3l5 4z" />{type === 'muted' ? <path d="m16 9 5 6m0-6-5 6" /> : <><path d="M15 8a6 6 0 0 1 0 8M18 5a10 10 0 0 1 0 14" /></>}</>}
  </svg>;
}
function Paper({
  children,
  className = '',
  ...props
}) {
  return <div className={'paper ' + className} {...props}><span className="paper-underlay" aria-hidden="true" /><span className="paper-grain" aria-hidden="true" />{children}</div>;
}
function isYearTitle(text) {
  return /^\d{4}\s+\S+\s+\S+\s*$/.test(String(text).trim());
}
function CoverTitle({
  text
}) {
  const parts = String(text).trim().split(/\s+/);
  if (isYearTitle(text)) return <>
    <span className="cover-year">{[parts[0].slice(0, 2), parts[0].slice(2)].map((line, i) => <span className="year-line print-ink" key={i}>{line}</span>)}</span>
    {parts.slice(1).map((word, i) => <span className="cover-keyword print-ink" key={i}>{word}</span>)}
  </>;
  return <span className="cover-heading-copy print-ink">{text}</span>;
}
function ReadingTitle({
  text
}) {
  const parts = String(text).trim().split(/\s+/);
  return <h2 className="reading-title" data-year={isYearTitle(text)} aria-label={text}>
    {(isYearTitle(text) ? parts : [text]).map((word, i) => <span key={i} className="title-slip scrap" data-safe style={{
      '--tilt': [-7, 4, -5][i] + 'deg',
      '--jolt-x': [-1.5, 1, 1.5][i] + 'px',
      '--jolt-y': [2.5, 3, -2][i] + 'px',
      '--jolt-turn': [2.5, -2, 2.2][i] + 'deg'
    }}><span className="board-type">{word}</span></span>)}
  </h2>;
}
function Mark({
  cells,
  color,
  active = false
}) {
  const [a, b] = [cells[0], cells[cells.length - 1]];
  return <line x1={a[1] * 100 + 50} y1={a[0] * 100 + 50} x2={b[1] * 100 + 50} y2={b[0] * 100 + 50} stroke={color} strokeWidth={active ? 74 : 70} strokeLinecap="round" opacity=".9" />;
}
function App() {
  const [cfg, setCfg] = useState(null),
    [phase, setPhase] = useState('start'),
    [puzzle, setPuzzle] = useState(null);
  const [found, setFound] = useState([]),
    [drag, setDrag] = useState(null),
    [hint, setHint] = useState(null),
    [guideDismissed, setGuideDismissed] = useState(false),
    [mistake, setMistake] = useState(0),
    [muted, setMuted] = useState(false);
  const boardZoneRef = useRef(null),
    instructionRef = useRef(null),
    [boardSide, setBoardSide] = useState(0);
  const [boardAdjust, setBoardAdjust] = useState({
      growth: 0,
      shift: 0
    }),
    [confettiOrigin, setConfettiOrigin] = useState({
      x: 0,
      y: 0,
      spread: 0,
      rise: 0
    });
  const boardRef = useRef(null),
    dragRef = useRef(null),
    foundRef = useRef([]),
    phaseRef = useRef('start');
  const hintTimer = useRef(null),
    endTimer = useRef(null),
    historyRef = useRef(null);
  const [keyboardCell, setKeyboardCell] = useState([0, 0]);
  const bingoVoices = useRef([]);
  const phrases = useMemo(() => phraseBank(cfg), [cfg]);
  const reading = useMemo(() => readingFor(puzzle?.phrase, cfg), [puzzle, cfg]);
  const coverPuzzle = useMemo(() => {
    const copy = String(cfg?.COVER_KEYWORDS || "ゆうき あい やすらぎ"),
      words = wordsOf(copy);
    const valid = /^[ぁ-ゖー\s]+$/.test(copy) && words.length >= 2 && words.length <= 3 && words.every(w => w.length >= 2 && w.length <= 7) && new Set(words).size === words.length && !words.some((w, i) => words.some((v, j) => i !== j && v.includes(w)));
    let cover;
    try {
      cover = makePuzzle(valid ? copy : "ゆうき あい やすらぎ", 65, 7);
    } catch {
      cover = makePuzzle("ゆうき あい やすらぎ", 65, 7);
    }
    return cover;
  }, [cfg?.COVER_KEYWORDS]);
  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 3000);
    (async () => {
      let next;
      try {
        const res = await fetch('./game.config.json', {
          cache: 'no-store',
          signal: controller.signal
        });
        if (!res.ok) throw Error('Config unavailable');
        next = flattenConfig(await res.json());
      } catch (e) {
        console.warn('[word-up] Config unavailable; minimal playable fallback', e.message);
        next = {};
      }
      clearTimeout(deadline);
      // Emergency copy only fills absent fields; normal copy has one truth in config.
      const fallback = {
        TITLE: "2027 ことば 探し",
        INTRO: "隠れたことばを見つけて、2027年のあなたへのメッセージを読もう。",
        START: "ことば探しをはじめる",
        INSTRUCTION: "タテ・ヨコになぞろう。順番は自由！",
        FOUND_LABEL: "発見",
        HINT: "ヒント",
        CANCEL: '選択を取り消す',
        REPLAY: "もう一度",
        HINT_DURATION: 1600,
        REVEAL_DELAY: 1500,
        SOUND_ENABLED: true
      };
      for (const [key, value] of Object.entries(fallback)) if (next[key] === undefined) next[key] = value;
      if (alive) {
        setCfg(next);
        setMuted(!next.SOUND_ENABLED);
      }
    })();
    document.documentElement.lang = 'ja';
    // The RD sound catalog requires TCC, unavailable locally. Use its semantic buzzer fallback.
    try {
      window.SFX?.register({
        click: 'buzzer',
        error: 'buzzer',
        hint: 'buzzer'
      });
    } catch (e) {
      console.warn('[word-up] Sound unavailable');
    }
    return () => {
      alive = false;
      controller.abort();
      clearTimeout(deadline);
      clearTimeout(hintTimer.current);
      clearTimeout(endTimer.current);
      window.SFX?.stopAll();
      stopBingo();
    };
  }, []);
  useEffect(() => {
    window.SFX?.setMuted(muted);
  }, [muted]);
  useLayoutEffect(() => {
    const element = boardZoneRef.current;
    if (!element) return;
    const measure = () => {
      const css = getComputedStyle(element);
      const width = element.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight),
        height = element.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom) - (instructionRef.current?.offsetHeight || 0) - (parseFloat(css.rowGap) || 0);
      const base = Math.max(0, Math.floor(Math.min(width, height, 346))),
        grown = element.classList.contains('board-zone') ? Math.min(Math.floor(width + 5), Math.round(base * 1.05)) : base;
      setBoardSide(base);
      const growth = Math.max(0, grown - base),
        shift = Math.max(0, grown - width) / 2;
      setBoardAdjust(previous => previous.growth === growth && previous.shift === shift ? previous : {
        growth,
        shift
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (instructionRef.current) observer.observe(instructionRef.current);
    return () => observer.disconnect();
  }, [phase, Boolean(cfg)]);
  useEffect(() => {
    const clear = () => {
      dragRef.current = null;
      setDrag(null);
    };
    const hide = () => {
      if (document.hidden) {
        clear();
        stopBingo();
      }
    };
    window.addEventListener('blur', clear);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('blur', clear);
      document.removeEventListener('visibilitychange', hide);
    };
  }, []);
  function stopBingo() {
    for (const voice of bingoVoices.current) {
      try {
        voice.stop();
      } catch {}
    }
    bingoVoices.current = [];
  }
  function sound(key, once = false) {
    try {
      if (!muted) {
        window.SFX?.unlock();
        if (key === "発見" || key === 'complete_win') {
          stopBingo();
          if (window.SFX?.ctx) bingoVoices.current = scheduleBingo(window.SFX.ctx, key === 'complete_win');
        } else if (once) window.SFX?.playOnce(key);else window.SFX?.play(key, {
          minGapMs: 55
        });
      }
    } catch (e) {/* Silence must never block a move. */}
  }
  function reset() {
    if (!cfg || !['start', 'result'].includes(phaseRef.current)) return;
    const next = nextQuestion(phrases, historyRef.current ?? readHistory());
    let nextPuzzle;
    try {
      nextPuzzle = makePuzzle(next.phrase, next.seed);
    } catch {
      nextPuzzle = makePuzzle("いとを たどろう。", next.seed);
    }
    historyRef.current = next.history;
    saveHistory(next.history);
    clearTimeout(hintTimer.current);
    clearTimeout(endTimer.current);
    stopBingo();
    window.SFX?.stopAll();
    window.SFX?.reset();
    sound('click');
    foundRef.current = [];
    dragRef.current = null;
    phaseRef.current = 'playing';
    setFound([]);
    setDrag(null);
    setHint(null);
    setMistake(0);
    setKeyboardCell([0, 0]);
    setPuzzle(nextPuzzle);
    setPhase('playing');
    console.info('[word-up] round started');
  }
  function locate(x, y) {
    const r = boardRef.current?.getBoundingClientRect();
    if (!r || x < r.left || y < r.top || x >= r.right || y >= r.bottom) return null;
    return [Math.floor((y - r.top) / r.height * SIZE), Math.floor((x - r.left) / r.width * SIZE)];
  }
  function colorForCell(cell) {
    const index = puzzle.placements.findIndex(p => p.cells.some(([r, c]) => r === cell[0] && c === cell[1]));
    return MARKS[(index < 0 ? 0 : index) % MARKS.length];
  }
  function selection(start, end) {
    if (!end) return [];
    const [r, c] = start,
      [y, x] = end;
    if (r !== y && c !== x) return [];
    const count = Math.max(Math.abs(y - r), Math.abs(x - c)) + 1;
    return Array.from({
      length: count
    }, (_, i) => [r + Math.sign(y - r) * i, c + Math.sign(x - c) * i]);
  }
  function update(end) {
    if (!dragRef.current) return;
    const d = {
      ...dragRef.current,
      end,
      cells: selection(dragRef.current.start, end)
    };
    dragRef.current = d;
    setDrag(d);
  }
  function cancel(feedback = false) {
    dragRef.current = null;
    setDrag(null);
    if (feedback) {
      sound('click');
    }
  }
  function finish(end) {
    const d = dragRef.current;
    if (!d || phaseRef.current !== 'playing') return;
    const cells = selection(d.start, end);
    dragRef.current = null;
    setDrag(null);
    if (!end || cells.length < 2) {
      return;
    }
    const text = cells.map(([r, c]) => puzzle.grid[r][c]).join('');
    const index = puzzle.words.findIndex(w => w === text || w === text.split('').reverse().join(''));
    if (index < 0) {
      sound('error');
      setMistake(n => n + 1);
      return;
    }
    if (foundRef.current.includes(index)) {
      sound('click');
      return;
    }
    const next = [...foundRef.current, index];
    foundRef.current = next;
    setFound(next);
    setHint(null);
    clearTimeout(hintTimer.current);
    console.info('[word-up] word found', {
      word: puzzle.words[index],
      found: next.length,
      total: puzzle.words.length
    });
    if (next.length === puzzle.words.length) {
      const guide = instructionRef.current?.getBoundingClientRect(),
        host = boardZoneRef.current?.closest('.play')?.getBoundingClientRect();
      if (guide && host) {
        const y = guide.y + guide.height / 2 - host.y;
        setConfettiOrigin({
          x: guide.x + guide.width / 2 - host.x,
          y,
          spread: Math.max(24, (host.width - 52) / 2),
          rise: Math.min(250, Math.max(60, y - 70))
        });
      }
      phaseRef.current = 'revealing';
      setPhase('revealing');
      sound('complete_win', true);
      endTimer.current = setTimeout(() => {
        phaseRef.current = 'result';
        setPhase('result');
        console.info('[word-up] complete', puzzle.phrase);
      }, Number(cfg.REVEAL_DELAY));
    } else {
      sound("発見");
    }
  }
  function pointerDown(e) {
    if (e.isPrimary === false || phaseRef.current !== 'playing' || dragRef.current || e.button > 0) return;
    const start = locate(e.clientX, e.clientY);
    if (!start) return;
    e.preventDefault();
    setGuideDismissed(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      start,
      end: start,
      cells: [start],
      pointerId: e.pointerId
    };
    setDrag(dragRef.current);
  }
  function showHint() {
    if (phaseRef.current !== 'playing' || dragRef.current) return;
    const i = puzzle.words.findIndex((_, n) => !foundRef.current.includes(n));
    if (i < 0) return;
    sound('hint');
    clearTimeout(hintTimer.current);
    setHint(puzzle.placements[i].cells[0]);
    hintTimer.current = setTimeout(() => setHint(null), Number(cfg.HINT_DURATION));
  }
  function onKey(e) {
    if (phaseRef.current !== 'playing') return;
    const offsets = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1]
    };
    if (offsets[e.key]) {
      e.preventDefault();
      const d = offsets[e.key],
        next = [Math.max(0, Math.min(5, keyboardCell[0] + d[0])), Math.max(0, Math.min(5, keyboardCell[1] + d[1]))];
      setKeyboardCell(next);
      if (dragRef.current) update(next);
    } else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      setGuideDismissed(true);
      if (dragRef.current) finish(keyboardCell);else {
        dragRef.current = {
          start: keyboardCell,
          end: keyboardCell,
          cells: [keyboardCell],
          pointerId: 'keyboard'
        };
        setDrag(dragRef.current);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancel(true);
    }
  }
  return <main className="app" style={{
    width: '100%',
    height: '100%',
    margin: 0,
    overflow: 'hidden',
    position: 'relative',
    '--paper-texture': cfg?.PAPER_TEXTURE ? `url("${cfg.PAPER_TEXTURE}")` : 'none'
  }} data-phase={phase}>
    <style>{styles}</style>
    <div className="safe">
      {!cfg ? <div className="loading" role="status">···</div> : phase === 'start' ? <section className="start screen" data-qa="start" role="button" tabIndex="0" aria-label={cfg.START} aria-describedby="cover-instructions" onClick={reset} onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          reset();
        }
      }}>
        <div className="cover-poster" data-safe>
          <span className="cover-sheet" aria-hidden="true" />
          <div className="cover-title" data-year={isYearTitle(cfg.TITLE)} data-safe><h1 aria-label={cfg.TITLE}><CoverTitle text={cfg.TITLE} /></h1></div>
          <div className="cover-art" ref={boardZoneRef}>
            <div className="cover-grid" data-safe aria-hidden="true" style={{
              ...(boardSide ? {
                width: boardSide,
                height: boardSide
              } : {}),
              '--cover-size': coverPuzzle.grid.length,
              fontSize: Math.max(16, Math.min(26, boardSide / coverPuzzle.grid.length * .6))
            }}>{coverPuzzle.grid.flatMap((row, r) => row.map((letter, c) => <span className="cover-cell" key={`${r}-${c}`}>{letter}</span>))}<svg viewBox={`0 0 ${coverPuzzle.grid.length * 100} ${coverPuzzle.grid.length * 100}`} className="markers cover-markers" aria-hidden="true">{coverPuzzle.placements.slice(0, 3).map((placement, i) => <Mark key={placement.word} cells={placement.cells} color={MARKS[i % MARKS.length]} />)}</svg></div>
          </div>
        </div>
        <p id="cover-instructions" className="sr-only">{cfg.INTRO}</p>
      </section> : phase === 'result' ? <section className="result reading-result screen">
        <ReadingTitle text={cfg.TITLE} />
        <article className="reading-paper" data-safe aria-labelledby="reading-phrase">
          <span className="cover-sheet" aria-hidden="true" />
          <div className="reading-content">
            <h1 id="reading-phrase" className="result-phrase reading-phrase board-type" aria-label={puzzle.phrase}>{puzzle.phrase.replace(/[。.!?]$/, '').replace(/ /g, '')}</h1>
            <span className="reading-rule" aria-hidden="true" />
            <p className="reading-copy reading-full board-type" data-qa="reading-full">{reading.full}</p>
            <p className="reading-copy reading-short board-type" data-qa="reading-short">{reading.short}</p>
          </div>
        </article>
        <button className="primary scrap" data-qa="replay" data-safe onClick={reset}><span className="board-type">{cfg.REPLAY}</span><span className="board-type" aria-hidden="true">↻</span></button>
      </section> : <section className={'play screen ' + (phase === 'revealing' ? 'celebrate' : '')}>
        <div className="play-top" data-safe>
          <button className="icon-button scrap" data-qa={drag ? 'cancel' : 'hint'} disabled={phase !== 'playing'} aria-label={drag ? cfg.CANCEL : cfg.HINT} onClick={() => drag ? cancel(true) : showHint()}><Icon type={drag ? 'cancel' : 'hint'} /></button>
        </div>
        <div className="sentence" data-qa="sentence" data-count={puzzle.words.length} data-wide-pairs={puzzle.words.length === 4 && Math.max(puzzle.words[0].length, puzzle.words[2].length) + Math.max(puzzle.words[1].length, puzzle.words[3].length) > 10} data-safe aria-live="polite">{puzzle.words.map((word, i) => <span key={i} className={'sentence-slot scrap ' + (found.includes(i) ? 'solved' : '')} style={{
            '--turn': `${[-8, 6, -5, 8, -3][i % 5]}deg`,
            '--lift': `${[5, -3, 10, 0, 5][i % 5]}px`,
            '--letters': word.length
          }} data-word-index={i} data-found={found.includes(i)}><span className="slot-reserve" aria-hidden="true">{word}</span><span className="slot-label"><span className="print-ink">{found.includes(i) ? word : '_'.repeat(word.length)}</span></span></span>)}</div>
        <div className="board-zone" ref={boardZoneRef}>
          <Paper className="board-paper" style={boardSide ? {
            width: boardSide + boardAdjust.growth,
            height: boardSide + boardAdjust.growth,
            marginBottom: -boardAdjust.growth,
            left: -boardAdjust.shift,
            flexShrink: 0
          } : undefined}>
            <div className="board" ref={boardRef} data-qa="board" data-safe tabIndex="0" role="group" aria-label={cfg.INSTRUCTION} onKeyDown={onKey} onPointerDown={pointerDown} onPointerMove={e => {
              if (dragRef.current?.pointerId === e.pointerId) {
                e.preventDefault();
                update(locate(e.clientX, e.clientY));
              }
            }} onPointerUp={e => {
              if (dragRef.current?.pointerId === e.pointerId) finish(locate(e.clientX, e.clientY));
            }} onPointerCancel={e => {
              if (dragRef.current?.pointerId === e.pointerId) cancel();
            }} onLostPointerCapture={e => {
              if (dragRef.current?.pointerId === e.pointerId) cancel();
            }}>
              {mistake > 0 && <span key={mistake} className="selection-feedback" aria-hidden="true" />}
              <svg viewBox="0 0 600 600" className="markers" aria-hidden="true">{hint && !drag && <line className="hint-mark" x1={hint[1] * 100 + 40} y1={hint[0] * 100 + 50} x2={hint[1] * 100 + 60} y2={hint[0] * 100 + 50} stroke={colorForCell(hint)} strokeWidth="64" strokeLinecap="round" />}{found.map(i => <Mark key={i} cells={puzzle.placements[i].cells} color={MARKS[i % MARKS.length]} />)}{drag?.cells.length > 0 && <Mark cells={drag.cells} color={colorForCell(drag.start)} active />}</svg>
              {puzzle.grid.flatMap((row, r) => row.map((letter, c) => <span key={`${r}-${c}`} className={'cell ' + (hint?.[0] === r && hint?.[1] === c ? 'hinted' : '') + (keyboardCell[0] === r && keyboardCell[1] === c ? ' keyboard-cell' : '')} data-row={r} data-col={c}>{letter}</span>))}
            </div>
          </Paper>
          <p ref={instructionRef} className={'instruction scrap' + (guideDismissed ? ' is-dismissed' : '')} data-qa="instruction" data-safe aria-hidden={guideDismissed}>{cfg.INSTRUCTION}</p>
        </div>
        <span className="sr-only" data-qa="progress" aria-live="polite">{found.length}/{puzzle.words.length} {cfg.FOUND_LABEL}</span>
        {phase === 'revealing' && <div className="confetti" aria-hidden="true" style={{
          '--origin-x': `${confettiOrigin.x}px`,
          '--origin-y': `${confettiOrigin.y}px`,
          '--celebrate-time': `${Number(cfg.REVEAL_DELAY)}ms`
        }}>{Array.from({
            length: 16
          }, (_, i) => <i key={i} style={{
            '--launch-x': `${(i % 5 - 2) * 5}px`,
            '--travel-x': `${(i % 2 ? -1 : 1) * confettiOrigin.spread * (.25 + i * 17 % 75 / 100)}px`,
            '--rise': `${confettiOrigin.rise * (.65 + i * 13 % 35 / 100)}px`,
            '--r': `${i * 49}deg`,
            '--mark': MARKS[i % 5],
            '--delay-frac': i % 4 * .035,
            '--piece-w': `${5 + i % 3}px`,
            '--piece-h': `${9 + i * 3 % 6}px`
          }} />)}</div>}
      </section>}
    </div>
  </main>;
}
const styles = `
.cell{font-size:clamp(16px,5vw,23px)!important}.reading-phrase{font-size:clamp(20px,6vw,28px)!important;line-height:1.5!important}.reading-copy{line-height:1.7!important}

@font-face{font-family:FaxPaper;src:url('./assets/fonts/special_elite/SpecialElite-Regular.ttf') format('truetype');font-weight:400;font-display:swap}
:root{--font-display:FaxPaper,Courier New,monospace;--font-body:FaxPaper,Courier New,monospace;--font-mono:FaxPaper,Courier New,monospace;--ink:#292525;--paper:#fff9ef;--blue:#b8d8ed}
*{box-sizing:border-box}html,body,#root{width:100%;height:100%;margin:0;overflow:hidden;min-height:0}button{font-family:var(--font-display);cursor:pointer}button:focus-visible,.board:focus-visible{outline:3px solid #9463bd;outline-offset:4px}button:disabled{opacity:.4;cursor:default}h1,p{margin:0}.app{color:var(--ink);font-family:var(--font-body);background-color:var(--blue);background-image:conic-gradient(var(--ink) 25%,transparent 0 50%,var(--ink) 0 75%,transparent 0);background-size:104px 104px;isolation:isolate}
.app:after{content:'';position:absolute;inset:0;background:repeating-linear-gradient(0deg,#ffffff09 0 1px,transparent 1px 3px);pointer-events:none;z-index:9}
.safe{position:absolute;inset:calc(44px + env(safe-area-inset-top,0px)) calc(29px + env(safe-area-inset-right,0px)) calc(44px + env(safe-area-inset-bottom,0px)) calc(29px + env(safe-area-inset-left,0px));display:flex;min-height:0;justify-content:center}
.screen{width:100%;max-width:430px;min-width:0;min-height:0;display:flex;flex-direction:column;gap:12px;position:relative}.masthead{display:flex;align-items:center;justify-content:center;gap:12px;background:var(--paper);padding:6px 10px;font-size:10px;font-weight:700;letter-spacing:1.6px;line-height:1.4;flex:0 0 auto;text-align:center}.masthead span:first-child{overflow-wrap:anywhere}.cover-title{display:flex;justify-content:center;padding:5px 0;flex:0 0 auto}.cover-title h1{font-family:var(--font-display);font-weight:700;font-size:24px;letter-spacing:-1px;line-height:1.1;background:var(--paper);padding:10px 24px;transform:rotate(-4deg);box-shadow:3px 3px 0 #29252555}
.cover-art{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:12px 18px}.paper{position:relative;background:var(--paper);box-shadow:3px 4px 0 #29252542}.paper:before,.paper:after{content:'';position:absolute;left:0;right:0;height:14px;background:radial-gradient(circle at 50% 100%,var(--paper) 70%,transparent 72%) 0 0/24px 14px repeat-x;pointer-events:none}.paper:before{top:-13px}.paper:after{bottom:-13px;transform:rotate(180deg)}.sample{height:100%;max-height:240px;aspect-ratio:1;width:auto;max-width:100%;padding:14px;transform:rotate(4deg)}.sample-grid{width:100%;height:100%;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));grid-template-rows:repeat(5,minmax(0,1fr));gap:1px}.sample-grid span{display:flex;align-items:center;justify-content:center;font-weight:700;font-size:22px;border:1px solid #29252520}.sample-found{background:#f3da76}.pencil-star{position:absolute;right:-13px;bottom:-10px;font-size:42px;line-height:1;color:#78639d;transform:rotate(-15deg)}.intro{background:var(--paper);padding:9px 12px;text-align:center;font-size:14px;line-height:1.5;flex:0 0 auto;overflow-wrap:anywhere}.primary{width:100%;border:2px solid var(--ink);background:#f3da76;color:var(--ink);padding:10px 20px;min-height:48px;display:flex;align-items:center;justify-content:center;gap:14px;font-weight:700;font-size:18px;line-height:1.3;box-shadow:3px 3px 0 var(--ink);flex:0 0 auto;overflow-wrap:anywhere}.primary span{flex-shrink:0}.primary:active{transform:translate(2px,2px);box-shadow:1px 1px 0 var(--ink)}
.play{gap:10px}.game-heading{text-align:center;background:var(--paper);padding:8px 10px;flex:0 0 auto}.game-heading h1{font-family:var(--font-display);font-size:20px;font-weight:700;line-height:1.2;letter-spacing:-.7px;overflow-wrap:anywhere}.sentence{display:flex;gap:6px;flex-wrap:wrap;align-items:center;justify-content:center;flex:0 0 auto;padding:2px 0}.sentence-slot{position:relative;min-width:calc(var(--letters)*.7em + 14px);display:block;background:var(--paper);padding:4px 7px;font-weight:700;font-size:16px;line-height:1.4;letter-spacing:1px}.slot-reserve{visibility:hidden}.slot-label{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}.sentence-slot.solved{background:var(--mark);animation:stamp .25s ease-out}.board-zone{flex:1;min-height:0;min-width:0;display:flex;align-items:center;justify-content:center;padding:16px 0}.board-paper{height:100%;max-height:346px;max-width:100%;aspect-ratio:1;display:flex;align-items:center;justify-content:center;width:auto;padding:5px}.board{position:relative;width:100%;height:100%;display:grid;grid-template-columns:repeat(6,minmax(0,1fr));grid-template-rows:repeat(6,minmax(0,1fr));touch-action:none;background:repeating-linear-gradient(0deg,#aa8a5508 0 1px,transparent 1px 4px)}.cell{z-index:1;display:flex;align-items:center;justify-content:center;font-family:var(--font-display);font-weight:700;font-size:clamp(18px,1.4em,26px);line-height:1;border:1px solid #2925251b;pointer-events:none}.markers{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:0}.hint-mark{opacity:.65;animation:hint-ink 1.2s ease-in-out infinite}.board:focus-visible .keyboard-cell{outline:2px dashed #78639d;outline-offset:-4px}.play-copy{background:var(--paper);padding:8px 10px;text-align:center;flex:0 0 auto;overflow-wrap:anywhere}.instruction{font-size:12px;line-height:1.45}.feedback{font-size:12px;line-height:1.45;color:#63575d;min-height:18px;margin-top:4px}.tools{display:flex;align-items:center;justify-content:center;gap:18px;flex:0 0 auto}.icon-button{width:44px;min-height:44px;display:flex;align-items:center;justify-content:center;background:var(--paper);color:var(--ink);border:1.5px solid var(--ink);border-radius:50%;flex:0 0 auto}.progress{background:var(--paper);font-size:16px;font-weight:700;padding:7px 10px;line-height:1.2;text-align:center;overflow-wrap:anywhere}.progress small{font-size:10px;font-weight:400}.result-space{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:16px 6px}.result-card{width:100%;max-height:100%;padding:16px 14px;display:flex;flex-direction:column;align-items:center;gap:12px}.result-star{font-size:32px;line-height:1;color:#78639d}.result-phrase{display:flex;flex-direction:column;align-items:center;gap:8px;font-family:var(--font-display);font-size:24px;line-height:1.1;max-width:100%}.word-strip{display:block;background:var(--mark);padding:5px 13px;transform:rotate(var(--turn));box-shadow:2px 2px 0 #29252530;font-weight:700;letter-spacing:-1px;animation:paper-in .4s ease-out}.result-caption{font-size:12px;line-height:1.5;text-align:center;max-width:100%;overflow-wrap:anywhere}.card-rule{border-top:1px solid #29252555;width:76%;text-align:center;padding-top:6px;font-size:12px}.screenshot-copy{text-align:center;background:var(--paper);padding:6px 10px;font-size:11px;line-height:1.5;overflow-wrap:anywhere;flex:0 0 auto}.confetti{position:absolute;inset:0;pointer-events:none;overflow:hidden}.confetti i{position:absolute;left:var(--x);top:25%;width:8px;height:16px;background:var(--mark);animation:confetti .85s var(--delay) ease-out both}.loading{margin:auto;background:var(--paper);padding:20px;font-size:24px}
@keyframes stamp{from{transform:scale(.86) rotate(-5deg)}to{transform:scale(1)}}@keyframes hint-ink{0%,100%{opacity:.35}50%{opacity:.72}}@keyframes paper-in{from{opacity:.3;translate:0 10px}to{opacity:1;translate:0 0}}@keyframes confetti{from{transform:translateY(-25px) rotate(0);opacity:0}20%{opacity:1}to{transform:translateY(180px) rotate(var(--r));opacity:0}}
@media(max-height:530px){.screen{gap:8px}.masthead{padding:4px 8px}.cover-title h1{padding:7px 20px}.intro{font-size:13px;padding:7px 10px}.board-zone{padding:12px 0}.play-copy{padding:5px 8px}.feedback{margin-top:2px}.result-card{padding:8px 12px;gap:6px}.result-star{font-size:22px}.result-phrase{font-size:22px;gap:5px}.word-strip{padding:3px 12px}.card-rule{display:none}.result-caption{font-size:11px}.result-space{padding:14px 6px}.game-heading h1{font-size:18px}.sentence-slot{font-size:14px;padding:3px 5px}}
@media(max-height:460px){.game-heading{display:none}.play{gap:7px}.play-copy{padding:4px 6px}.instruction{font-size:11px}.feedback{font-size:11px}.board-zone{padding:12px 0}.result-star{display:none}.result-phrase{gap:4px}.result-card{gap:5px}.screenshot-copy{font-size:10px;padding:4px 8px}}

/* Revision 2: scanned stock, cut edges and typewriter ink. Layout geometry stays axis-aligned on the board. */
.app{--ink:#272422;--blue:#b4d1e3;--paper:#fcf5e8;--cut:polygon(.7% 4%,9% 1.5%,18% 3%,30% 0,44% 2%,57% .6%,70% 2.7%,82% .4%,98% 2%,99.5% 17%,98.8% 34%,100% 56%,99% 75%,99.4% 97%,87% 98.8%,73% 97.5%,58% 100%,44% 98%,29% 99%,13% 97.5%,.4% 99%,1% 77%,0 59%,.8% 38%,0 19%)}
.app:after{background-image:var(--paper-texture);background-size:430px 430px;mix-blend-mode:multiply;opacity:.6;z-index:0}
.safe{z-index:1;inset:calc(50px + env(safe-area-inset-top,0px)) calc(32px + env(safe-area-inset-right,0px)) calc(50px + env(safe-area-inset-bottom,0px)) calc(32px + env(safe-area-inset-left,0px))}
.screen{gap:12px}button,h1,.cell,.sample-grid span,.sentence-slot,.progress{font-weight:400}.scrap{position:relative;isolation:isolate;background:transparent;border:0;box-shadow:none;filter:drop-shadow(1px 2px 1px #251d2345)}
.scrap:before{content:'';position:absolute;inset:0;z-index:-1;background-color:var(--scrap-color,var(--paper));background-image:var(--paper-texture);background-size:360px 360px;background-blend-mode:multiply;clip-path:var(--cut);box-shadow:inset 0 -1px 0 #8d74542b;pointer-events:none}
.masthead{width:max-content;max-width:90%;align-self:center;transform:rotate(-1.5deg);padding:7px 12px 5px;font-size:10px;letter-spacing:1.1px;line-height:1.2;color:#49403a}
.cover-title{padding:3px 0 0;position:relative}.cover-title h1{display:flex;flex-wrap:wrap;justify-content:center;gap:7px;background:none;padding:0;transform:none;box-shadow:none;font-size:32px;line-height:1.1;font-weight:400;letter-spacing:.2px;max-width:100%}
.headline-scrap{display:inline-block;padding:10px 13px 5px;transform:rotate(var(--turn));-webkit-text-stroke:.45px #272422}.headline-scrap:nth-child(even){--scrap-color:#faf2de;translate:0 4px}
.cover-art{padding:17px 24px 12px}.paper{background-color:var(--paper);background-image:var(--paper-texture);background-size:340px 340px;box-shadow:2px 3px 2px #251d2340;isolation:isolate}
.paper:before,.paper:after{background-color:var(--paper);background-image:var(--paper-texture);background-size:340px 340px;-webkit-mask-image:radial-gradient(circle at 50% 100%,#000 70%,transparent 72%);mask-image:radial-gradient(circle at 50% 100%,#000 70%,transparent 72%);-webkit-mask-size:23px 14px;mask-size:23px 14px;z-index:-1}
.paper-underlay{position:absolute;inset:1px -3px -3px;z-index:-2;background-color:#e7d8b8;background-image:var(--paper-texture);background-size:310px 310px;clip-path:var(--cut);transform:rotate(-2.2deg);box-shadow:2px 3px 2px #251d2340;pointer-events:none}
.paper-tape{position:absolute;width:53px;height:19px;z-index:3;background-color:#d8cbb287;background-image:var(--paper-texture);background-size:320px;opacity:.88;background-blend-mode:multiply;clip-path:polygon(2% 0,98% 3%,96% 18%,100% 26%,97% 40%,100% 53%,96% 68%,99% 83%,96% 100%,2% 97%,5% 83%,0 72%,3% 56%,0 40%,4% 27%,0 14%);pointer-events:none;box-shadow:0 1px 2px #493b3322}
.tape-a{top:-13px;left:10%;transform:rotate(-19deg)}.tape-b{bottom:-12px;right:6%;transform:rotate(-17deg);width:42px}.sample{padding:14px 12px;transform:rotate(3deg)}.sample-grid{gap:0}.sample-grid span{font-size:25px;border:1px solid #4133293a;-webkit-text-stroke:.12px #272422;padding-top:4px}.sample-found{background:#ead25ab5;mix-blend-mode:multiply}.pencil-star{font-size:41px;color:#242325;right:-18px;bottom:8px;z-index:4;transform:rotate(14deg)}
.intro{padding:10px 13px 7px;font-size:15px;line-height:1.35;transform:rotate(-.7deg)}.primary{width:86%;align-self:center;--scrap-color:#f1d774;min-height:47px;padding:11px 14px 8px;font-size:20px;line-height:1.2;transform:rotate(-1deg);-webkit-text-stroke:.15px #272422;box-shadow:none}.primary:before{background-position:35% 70%}.primary:active{transform:rotate(-1deg) translateY(1px);box-shadow:none}
.game-heading{width:max-content;max-width:96%;align-self:center;transform:rotate(-1.6deg);padding:8px 12px 5px}.game-heading h1{font-size:20px;letter-spacing:-.6px;line-height:1.15;-webkit-text-stroke:.15px #272422}
.sentence{gap:8px;padding:5px 3px}.sentence-slot{font-size:17px;padding:7px 8px 4px;line-height:1.15;letter-spacing:.4px;transform:rotate(-2.5deg);min-width:calc(var(--letters)*.65em + 16px)}.sentence-slot:nth-child(2n){transform:rotate(3deg)}.sentence-slot:nth-child(3n){transform:rotate(-1deg)}.sentence-slot:before{background-position:13% 50%}.sentence-slot.solved{background:none;--scrap-color:var(--mark);animation:ink-stamp .25s ease-out}.slot-label{padding-top:3px;-webkit-text-stroke:.15px #272422}
.board-zone{padding:17px 8px}.board-paper{padding:9px;max-height:346px}.board-paper:before,.board-paper:after{display:none}.board-paper>.paper-underlay{inset:-4px -4px -4px;background-color:#f5eddb;transform:rotate(-1.5deg);filter:drop-shadow(1px 2px 1px #29252545)}.board-paper>.tape-a{left:6%;top:-10px;width:48px;transform:rotate(-22deg)}.board-paper>.tape-b{right:5%;bottom:-9px;transform:rotate(-23deg)}
.board{background:transparent;border:.7px solid #493e2c72}.cell{font-size:25px;border:.65px solid #493e2c4d;-webkit-text-stroke:.16px #272422;padding-top:4px;line-height:1}.markers{mix-blend-mode:multiply}
.play-copy{background:none;padding:0;display:flex;align-items:center;flex-direction:column;gap:5px}.instruction{font-size:12px;line-height:1.35;padding:6px 9px 4px;max-width:100%;transform:rotate(.6deg)}.feedback{font-size:12px;line-height:1.25;padding:5px 12px 3px;min-height:23px;max-width:96%;margin:0;transform:rotate(-1deg);color:#52453d;--scrap-color:#f5ecda}
.tools{gap:23px}.icon-button{border-radius:0;transform:rotate(-4deg);width:43px;min-height:41px}.icon-button:last-child{transform:rotate(4deg)}.icon-button:before{clip-path:polygon(6% 2%,97% 7%,94% 95%,1% 99%)}.icon-button svg{stroke-width:1.6}.progress{font-size:18px;padding:9px 11px 6px;line-height:1.1;transform:rotate(1.4deg)}.progress small{font-size:11px}
.result-space{padding:18px 9px}.result-card{padding:17px 16px;gap:13px;background-size:420px 420px}.result-card>.paper-underlay{transform:rotate(1.5deg);inset:1px -3px -4px;background-color:#eee1bd}.result-card>.tape-a{width:60px;left:14%;top:-15px;transform:rotate(-9deg)}.result-card>.tape-b{bottom:-17px;right:9%;transform:rotate(-18deg)}.result-star{font-size:30px;line-height:1;color:#312b28;transform:rotate(12deg)}
.result-phrase{font-size:31px;line-height:1.1;gap:10px;width:100%;padding:3px 6px}.word-strip{position:relative;background:none;--scrap-color:var(--paper);padding:9px 18px 5px;letter-spacing:-.6px;font-weight:400;-webkit-text-stroke:.35px #272422;transform:rotate(var(--turn));box-shadow:none}.word-strip:nth-child(odd){translate:-7px 0}.word-strip:nth-child(even){translate:9px 0}.word-strip:before{background-position:70% 20%;box-shadow:inset -2px -2px 0 #b69e6d24}.word-strip:nth-child(2n):before{background-position:10% 80%;clip-path:polygon(0 4%,98% 0,100% 93%,78% 97%,59% 96%,41% 100%,20% 96%,2% 100%)}
.result-caption{font-size:14px;line-height:1.35;max-width:100%;padding-top:4px}.card-rule{border:0;line-height:1;font-size:17px;padding-top:2px;width:60%;color:#8b735c}.screenshot-copy{width:94%;align-self:center;font-size:12px;line-height:1.35;transform:rotate(.7deg);padding:7px 10px 4px}
@keyframes ink-stamp{from{opacity:.5;scale:.9}to{opacity:1;scale:1}}
@media(max-height:530px){.screen{gap:7px}.safe{top:calc(50px + env(safe-area-inset-top,0px));bottom:calc(50px + env(safe-area-inset-bottom,0px))}.masthead{padding:5px 10px 3px;font-size:9px}.cover-title h1{font-size:27px;padding:0}.headline-scrap{padding:7px 10px 3px}.cover-art{padding:11px 22px 10px}.sample{padding:8px}.sample-grid span{font-size:22px}.intro{font-size:14px;padding:7px 11px 5px;line-height:1.25}.primary{font-size:18px;min-height:43px;padding:9px 12px 6px}.game-heading{padding:5px 10px 3px}.game-heading h1{font-size:18px}.sentence{padding:2px 3px;gap:7px}.sentence-slot{font-size:15px;padding:6px 6px 3px;min-width:calc(var(--letters)*.65em + 12px)}.board-zone{padding:12px 7px}.board-paper{padding:6px}.cell{font-size:22px}.instruction{font-size:11px;padding:5px 6px 3px}.feedback{font-size:11px;min-height:21px;padding:4px 9px 3px}.play-copy{gap:3px}.tools{gap:21px}.icon-button{width:40px;min-height:39px}.progress{font-size:16px;padding:8px 9px 5px}.result-space{padding:15px 8px}.result-card{padding:10px 13px;gap:6px}.result-star{font-size:20px}.result-phrase{font-size:25px;gap:7px;padding:2px 5px}.word-strip{padding:6px 13px 3px}.result-caption{font-size:12px;line-height:1.25;padding-top:3px}.screenshot-copy{font-size:11px;padding:5px 9px 3px}}
@media(max-height:460px){.game-heading{display:none}.play{gap:6px}.sentence-slot{font-size:14px}.board-zone{padding:11px 7px}.board-paper{padding:6px}.cell{font-size:21px}.result-star{display:none}.result-card{gap:6px}.result-phrase{font-size:24px;gap:6px}.result-space{padding:13px 8px}.screenshot-copy{font-size:10px}.card-rule{display:none}}

/* Clean paper revision: neutral stock, restrained grain; no aged surface wash. */
.app{--ink:#292525;--blue:#b8d8ed;--paper:#fff9ef}.app:after{display:none}
.paper,.paper:before,.paper:after,.paper-underlay,.paper-tape,.scrap:before{background-image:none}
.scrap:before{box-shadow:inset 0 -1px 0 #52565b15}
.scrap:after,.paper-grain:before{content:'';position:absolute;inset:0;background-image:var(--paper-texture);background-size:440px 440px;filter:grayscale(1) contrast(1.45) brightness(1.7);mix-blend-mode:multiply;opacity:.4;pointer-events:none}
.scrap:after{z-index:-1;clip-path:var(--cut)}.paper-grain{position:absolute;inset:0;z-index:-1;background:var(--paper);pointer-events:none}
/* Continuous paper grain follows the scalloped edge instead of ending in a rectangular band. */
.paper-grain{inset:-13px 0;-webkit-mask-image:linear-gradient(#000,#000),radial-gradient(circle at 50% 100%,#000 70%,transparent 72%),radial-gradient(circle at 50% 0,#000 70%,transparent 72%);mask-image:linear-gradient(#000,#000),radial-gradient(circle at 50% 100%,#000 70%,transparent 72%),radial-gradient(circle at 50% 0,#000 70%,transparent 72%);-webkit-mask-size:100% calc(100% - 26px),23px 14px,23px 14px;mask-size:100% calc(100% - 26px),23px 14px,23px 14px;-webkit-mask-position:center,left top,left bottom;mask-position:center,left top,left bottom;-webkit-mask-repeat:no-repeat,repeat-x,repeat-x;mask-repeat:no-repeat,repeat-x,repeat-x}
.board-paper>.paper-grain{inset:0;-webkit-mask-image:none;mask-image:none}
.headline-scrap:nth-child(even){--scrap-color:#fdf8ef}
.paper-underlay{background-color:#f0eee8}.board-paper>.paper-underlay{background-color:#f5f2eb}.result-card>.paper-underlay{background-color:#f0eee8}
.paper-tape{background-color:#e3e7e1b3;opacity:.78;box-shadow:0 1px 2px #40454b16}
.primary{--scrap-color:#f5e79c}.sample-found{background:#f4de83b5}.sample-grid span{border-color:#41434b38}
.board{border-color:#29252530}.cell{border-color:#29252520}.masthead,.feedback{color:#45454a}.card-rule{color:#8b8e93}
.word-strip:before{box-shadow:inset 0 -1px 0 #52565b15}
.play-top{display:flex;align-items:center;justify-content:space-between;gap:10px;flex:0 0 auto;min-height:42px}.play-top .game-heading{margin:0;max-width:calc(100% - 53px)}.play-top .game-heading h1{font-size:18px}.play-top .icon-button{margin-left:auto}
.play-copy{position:relative;gap:0}.feedback{position:absolute;bottom:calc(100% + 5px);left:50%;transform:translateX(-50%);background:var(--paper);box-shadow:1px 2px 2px #28252820;white-space:normal;width:max-content;max-width:96%;padding:6px 10px;pointer-events:none}.feedback-empty{visibility:hidden}
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}

/* Stronger paper separation, readable coral tape, and a one-time gesture guide. */
.paper{box-shadow:none;filter:drop-shadow(3px 4px 1.6px #29252566)}
.scrap{filter:drop-shadow(2px 3px 1.2px #29252566)}
.paper-underlay{box-shadow:none}.board-paper>.paper-underlay{filter:none}
.paper-tape{background-color:#e9a28e;opacity:1;box-shadow:inset 0 0 0 1px #9e584d38;filter:drop-shadow(0 1px 1px #29252530)}
.paper-tape:after{content:'';position:absolute;inset:0;background-image:var(--paper-texture);background-size:260px;filter:grayscale(1) contrast(1.45) brightness(1.7);mix-blend-mode:multiply;opacity:.3}
.board-zone{flex-direction:column;gap:16px}
.board-paper>.tape-b{bottom:-3px;transform:rotate(-15deg)}
.instruction{flex:0 0 auto;margin:0;transform:translateY(18px) rotate(.6deg);width:calc(100% + 16px);max-width:calc(100% + 16px);text-align:center;overflow-wrap:anywhere;opacity:1;transition:opacity .9s ease-out;pointer-events:none}
.instruction.is-dismissed{opacity:0}
.selection-feedback{position:absolute;inset:0;z-index:2;border:2px solid #d98e7b;pointer-events:none;opacity:0;animation:gentle-error .45s ease-out}
.result-card{padding:26px 16px}
@keyframes gentle-error{0%{opacity:0}20%{opacity:.85}100%{opacity:0}}
@media(max-height:530px){.board-zone{gap:12px}.result-card{padding:18px 13px}}

/* Original paper contour, with contact shading between the two sheets. */
.board-paper{filter:drop-shadow(3px 5px 1.5px #29252580)}
.board-paper>.paper-grain{box-shadow:1px 2px 1.4px #29252540,0 0 0 .5px #fffdf7}

/* Printed cut-paper typography: sparse ink gaps are confined to the glyphs. */
.print-ink{display:inline-block;-webkit-mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='100'%3E%3Cfilter id='ink'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.68' numOctaves='2' seed='14'/%3E%3CfeColorMatrix type='matrix' values='0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 8 0 0 0 -2.2'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23ink)'/%3E%3C/svg%3E");mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='100'%3E%3Cfilter id='ink'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.68' numOctaves='2' seed='14'/%3E%3CfeColorMatrix type='matrix' values='0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 8 0 0 0 -2.2'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23ink)'/%3E%3C/svg%3E");-webkit-mask-size:180px 100px;mask-size:180px 100px}
/* One scalloped sheet holds the printed cover heading and letter grid. */
.start{justify-content:flex-start;align-items:center;gap:0;padding:0;cursor:pointer;outline-offset:5px}
.start:focus-visible{outline:2px dashed var(--paper)}
.cover-poster{position:relative;isolation:isolate;width:100%;aspect-ratio:2 / 3;max-height:100%;min-height:0;flex:0 1 auto;display:flex;flex-direction:column;gap:10px;padding:28px 22px;translate:0 -6px;filter:drop-shadow(2px 4px 1.4px #29252566)}
.cover-sheet{position:absolute;inset:0;background:var(--paper);z-index:-1;pointer-events:none;}
.cover-sheet,.board-paper>.paper-grain,.board-paper>.paper-underlay{-webkit-mask-image:linear-gradient(#000,#000),radial-gradient(circle,#000 69%,transparent 71%),radial-gradient(circle,#000 69%,transparent 71%),radial-gradient(circle,#000 69%,transparent 71%),radial-gradient(circle,#000 69%,transparent 71%);mask-image:linear-gradient(#000,#000),radial-gradient(circle,#000 69%,transparent 71%),radial-gradient(circle,#000 69%,transparent 71%),radial-gradient(circle,#000 69%,transparent 71%),radial-gradient(circle,#000 69%,transparent 71%);-webkit-mask-size:calc(100% - 32px) calc(100% - 32px),32px 32px,32px 32px,32px 32px,32px 32px;mask-size:calc(100% - 32px) calc(100% - 32px),32px 32px,32px 32px,32px 32px,32px 32px;-webkit-mask-position:center,left top,left bottom,left top,right top;mask-position:center,left top,left bottom,left top,right top;-webkit-mask-repeat:no-repeat,round no-repeat,round no-repeat,no-repeat round,no-repeat round;mask-repeat:no-repeat,round no-repeat,round no-repeat,no-repeat round,no-repeat round}
.board-paper{background:transparent}
.board-paper>.paper-grain{inset:-8px;box-shadow:none}
.board-paper>.paper-underlay{inset:-8px;transform:none;clip-path:none}

.cover-sheet:after{content:'';position:absolute;inset:0;background-image:var(--paper-texture);background-size:440px 440px;filter:grayscale(1) contrast(1.45) brightness(1.7);mix-blend-mode:multiply;opacity:.4}
.cover-title{display:block;flex:0 0 auto;min-height:0;padding:0;translate:none}
.cover-title h1{width:100%;max-width:100%;display:grid;grid-template-columns:auto 1fr;grid-template-rows:auto auto;gap:6px 16px;align-items:center;font-size:clamp(36px,14vw,58px);font-weight:400;line-height:1;text-transform:uppercase;letter-spacing:-1px;background:none;padding:0;transform:none;box-shadow:none;-webkit-text-stroke:.75px #292525}
.cover-year{grid-column:1;grid-row:1 / 3;align-self:stretch;display:flex;flex-direction:column;justify-content:space-between;gap:0;font-size:1em;line-height:1;text-align:left}
.year-line{display:block}
.cover-keyword{grid-column:2;justify-self:start}
.cover-keyword:nth-child(2){grid-row:1}.cover-keyword:nth-child(3){grid-row:2}
.cover-title[data-year="false"] h1{display:block;font-size:clamp(22px,7.5vw,30px);line-height:1.2;overflow-wrap:anywhere}
.cover-art{flex:1;min-height:0;min-width:0;display:flex;align-items:flex-start;justify-content:center;padding:0;translate:none}
.cover-grid{position:relative;isolation:isolate;width:100%;height:100%;flex-shrink:0;display:grid;grid-template-columns:repeat(var(--cover-size,7),minmax(0,1fr));grid-template-rows:repeat(var(--cover-size,7),minmax(0,1fr));border:.7px solid #29252530;line-height:1}
.cover-cell{position:relative;z-index:1;display:flex;align-items:center;justify-content:center;padding-top:4px;border:.65px solid #29252520;-webkit-text-stroke:.16px #292525}
.play-top{position:absolute;top:0;right:0;min-height:0;width:43px;z-index:4}
.sentence{padding:12px 54px 24px 5px;justify-content:flex-start;gap:15px 9px;min-height:54px}
.board-zone{padding-top:7px;padding-bottom:27px}
.board-paper{translate:0 -12px}
.sentence[data-count="5"]{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));padding-right:5px}
.sentence[data-count="5"] .sentence-slot:nth-child(3){grid-column:1}
.sentence-slot,.sentence-slot:nth-child(2n),.sentence-slot:nth-child(3n){transform:rotate(var(--turn));translate:0 var(--lift);font-size:22px;padding:9px 8px 5px;min-width:calc(var(--letters)*.65em + 16px)}
.sentence-slot.solved{--scrap-color:var(--paper);background:none}
.slot-label .print-ink{-webkit-text-stroke:.3px #292525}
.result-space{padding:20px 0}
.result-card{padding:0;gap:0}
.result-phrase{flex-direction:column;flex-wrap:nowrap;align-items:stretch;gap:24px;font-size:clamp(36px,12vw,50px);line-height:1.03;padding:14px 10px 22px}
.word-strip{padding:11px 10px 6px;letter-spacing:-.6px;flex:0 0 auto;width:max-content;max-width:91%;-webkit-text-stroke:1px #292525;animation:collage-land .62s cubic-bezier(.2,.75,.22,1) var(--delay) both}
.result-tape{width:44px;height:16px;left:-16px;top:-6px;transform:rotate(-22deg)}
.word-strip:nth-child(odd),.word-strip:nth-child(even){translate:0 0;margin:0}
.word-strip:nth-child(odd){align-self:flex-start;margin-left:var(--offset)}
.word-strip:nth-child(even){align-self:flex-end;margin-right:var(--offset)}
.result-phrase[data-count="2"],.result-phrase[data-count="3"]{font-size:clamp(40px,14vw,54px);gap:27px}
.result-phrase[data-dense="true"]{font-size:clamp(28px,9.7vw,38px);gap:15px}
@keyframes collage-land{0%{opacity:0;transform:translate(var(--arrival-x),var(--arrival-y)) rotate(calc(var(--turn) + 3deg)) scale(1.025)}68%{opacity:1;transform:translate(0,3px) rotate(calc(var(--turn) - 1deg)) scale(.99)}100%{opacity:1;transform:translate(0,0) rotate(var(--turn)) scale(1)}}
@media(max-height:530px){.cover-poster{padding:24px 20px;gap:8px}.cover-title h1{font-size:38px;gap:5px 14px}.cover-title[data-year="false"] h1{font-size:24px}.sentence{padding:10px 51px 18px 5px;gap:13px 8px}.sentence-slot,.sentence-slot:nth-child(2n),.sentence-slot:nth-child(3n){font-size:19px;padding:8px 7px 4px;min-width:calc(var(--letters)*.65em + 14px)}.result-space{padding:12px 0}.result-phrase{font-size:34px;gap:18px;padding:10px 10px 16px}.result-phrase[data-count="2"],.result-phrase[data-count="3"]{font-size:40px;gap:24px}.result-phrase[data-dense="true"]{font-size:30px;gap:12px}.word-strip{padding:8px 9px 4px}}
@media(max-height:460px){.cover-poster{padding:22px 20px;gap:8px;translate:0 -4px}.cover-title h1{font-size:34px;gap:4px 12px}.cover-title[data-year="false"] h1{font-size:22px}.sentence{padding-top:9px;padding-bottom:14px;gap:11px 8px}.sentence-slot,.sentence-slot:nth-child(2n),.sentence-slot:nth-child(3n){font-size:17px;padding:7px 6px 4px;min-width:calc(var(--letters)*.65em + 12px)}.result-phrase{font-size:30px;gap:18px;padding:8px 10px 12px}.result-phrase[data-count="2"],.result-phrase[data-count="3"]{font-size:36px;gap:22px}.result-phrase[data-dense="true"]{font-size:26px;gap:10px}.word-strip{padding:7px 8px 4px}}
@media(max-height:530px){.board-zone{padding-top:6px;padding-bottom:18px}}
@media(max-height:460px){.board-zone{padding-top:5px;padding-bottom:17px}}
.result-heading{margin:0;align-self:center;width:max-content;max-width:100%;padding:9px 12px 5px;font-family:var(--font-display);font-size:clamp(18px,5.8vw,24px);font-weight:400;line-height:1.15;letter-spacing:.3px;text-align:center;overflow-wrap:anywhere;transform:rotate(-2deg)}
.result-space{padding:12px 0}
.result-phrase{gap:20px}
.result-phrase[data-dense="true"]{gap:11px}
@media(max-height:530px){.sentence[data-count="5"] + .board-zone>.board-paper{translate:0 0}.board-paper{translate:0 -7px}.instruction{transform:translateY(16px) rotate(.6deg)}.result-heading{font-size:18px;padding:8px 10px 4px}.result-space{padding:6px 0}.result-phrase{gap:16px}.result-phrase[data-dense="true"]{gap:6px}}
@media(max-height:460px){.result-phrase[data-dense="true"]{font-size:24px;gap:5px;padding-top:6px;padding-bottom:6px}.result-phrase[data-dense="true"] .word-strip{padding:6px 8px 3px}}
/* A compact editorial heading and one coherent, staggered sentence collage. */
.result{gap:12px}
.result-composition{display:flex;flex:1;min-height:0;flex-direction:column;justify-content:center;gap:18px;width:100%}
.result-composition>.result-heading{flex-shrink:0}
.result-composition>.result-space{flex:0 1 auto;width:100%}
.result-heading{display:flex;align-items:center;justify-content:center;gap:12px;padding:12px 16px 8px;transform:rotate(-3deg);font-size:22px;line-height:1.1;max-width:calc(100% - 20px);text-transform:uppercase}
.result-year{font-size:48px;line-height:.95;letter-spacing:-2px;-webkit-text-stroke:.35px var(--ink)}
.result-name{display:flex;flex-direction:column;gap:3px;text-align:left;font-size:18px;line-height:1;letter-spacing:.2px}
.result-space{padding:8px 0}
.result-phrase{align-items:center;gap:18px;padding:12px 14px 14px;font-size:clamp(38px,13.1vw,48px);line-height:1.03}
.result-phrase[data-count="2"],.result-phrase[data-count="3"]{font-size:clamp(44px,15.3vw,56px);gap:20px}
.result-phrase[data-dense="true"]{font-size:clamp(30px,10.7vw,39px);gap:10px}
.result .word-strip:nth-child(n){align-self:center;margin:0;translate:var(--drift) 0;padding:9px 14px 5px;max-width:100%}
.result .primary{width:max-content;min-width:152px;max-width:80%;min-height:44px;font-size:18px;padding:10px 18px 7px;transform:rotate(-1.5deg)}
@media(max-height:530px){.result-composition{gap:10px}.result{gap:8px}.result-heading{padding:9px 13px 6px;gap:10px;font-size:19px}.result-year{font-size:38px}.result-name{font-size:15px;gap:2px}.result-space{padding:4px 0}.result-phrase{font-size:34px;gap:12px;padding:8px 12px}.result-phrase[data-count="2"],.result-phrase[data-count="3"]{font-size:40px;gap:17px}.result-phrase[data-dense="true"]{font-size:28px;gap:8px}.result .word-strip:nth-child(n){padding:7px 12px 4px}.result .primary{min-width:142px;font-size:17px;padding:9px 16px 6px}}
@media(max-height:460px){.result{gap:7px}.result-heading{padding:8px 12px 5px;font-size:18px}.result-year{font-size:32px}.result-name{font-size:13px;gap:2px}.result-phrase{font-size:30px;gap:11px;padding:6px 10px}.result-phrase[data-count="2"],.result-phrase[data-count="3"]{font-size:36px;gap:14px}.result-phrase[data-dense="true"]{font-size:24px;gap:8px;padding:4px 10px}.result .word-strip:nth-child(n){padding:6px 9px 3px}.result .primary{min-height:40px}}
/* The yellow heading echoes replay; paper slips keep a gentle stop-motion rhythm. */
.result-heading{--scrap-color:#f5e79c}
.result .word-strip{animation:collage-land .62s cubic-bezier(.2,.75,.22,1) var(--delay) both,collage-fidget var(--motion-period) steps(1,end) calc(.62s + var(--delay)) infinite}
@keyframes collage-fidget{0%,100%{transform:translate(0,0) rotate(var(--turn))}16%{transform:translate(1.5px,-1px) rotate(calc(var(--turn) + .7deg))}33%{transform:translate(-1px,.5px) rotate(calc(var(--turn) - .5deg))}50%{transform:translate(2px,1px) rotate(calc(var(--turn) + .4deg))}67%{transform:translate(-1.5px,-1.5px) rotate(calc(var(--turn) - .7deg))}83%{transform:translate(.5px,1px) rotate(calc(var(--turn) + .3deg))}}

/* R35: three horizontal paper slips and the board's own printed type throughout. */
.reading-result{gap:16px;max-width:368px;justify-content:center;font-family:var(--font-display)}
.reading-title{position:relative;flex:0 0 70px;width:100%;align-self:center;margin:0;display:flex;flex-wrap:nowrap;justify-content:center;align-items:center;gap:9px;font-family:var(--font-display);font-weight:400;line-height:1;letter-spacing:0}
.reading-title .title-slip{position:relative;display:block;flex:0 0 auto;padding:9px 7px 7px;font-size:clamp(23px,8.2vw,34px);white-space:nowrap;transform:rotate(var(--tilt));animation:title-fidget 2.6s steps(1,end) infinite;filter:drop-shadow(1px 3px 1px #29252550)}
.reading-title .title-slip:before,.reading-title .title-slip:after{clip-path:polygon(0 .5%,99% 0,100% 99%,.3% 100%)}
.reading-title .title-slip:nth-child(1){translate:0 -4px}
.reading-title .title-slip:nth-child(2){translate:0 5px}
.reading-title .title-slip:nth-child(3){translate:0 -1px}
.reading-title .board-type{display:block;-webkit-text-stroke:.16px var(--ink)}
.reading-title[data-year="false"]{flex-basis:auto;min-height:70px;padding:8px 5px}
.reading-title[data-year="false"] .title-slip{position:relative;inset:auto;max-width:100%;font-size:24px;line-height:1.12;letter-spacing:-.4px;white-space:normal;overflow-wrap:anywhere;animation:none;transform:rotate(-2deg);translate:0 0}
.reading-paper{position:relative;isolation:isolate;flex:1;min-height:0;width:100%;max-height:360px;display:flex;align-items:center;justify-content:center;padding:28px 26px;filter:drop-shadow(2px 4px 1.4px #29252566)}
.reading-content{display:flex;flex-direction:column;align-items:center;gap:17px;width:100%;max-width:282px}
.reading-result .reading-phrase{display:block;width:100%;max-width:100%;padding:0;margin:0;font-family:var(--font-display);font-size:27px;font-weight:400;line-height:1.12;letter-spacing:-.6px;text-align:center;text-wrap:balance;overflow-wrap:anywhere;-webkit-text-stroke:.16px var(--ink);translate:0 -2px}
.reading-rule{height:1px;width:32px;background:var(--ink);opacity:.32;flex-shrink:0}
.reading-copy{font-family:var(--font-display);font-size:14px;font-weight:400;line-height:1.48;letter-spacing:0;text-align:center;overflow-wrap:anywhere}
.reading-short{display:none}
.reading-result .primary{font-family:var(--font-display);font-size:17px;font-weight:400;letter-spacing:0;-webkit-text-stroke:.16px var(--ink);min-height:42px;padding:9px 18px;transform:rotate(-1deg)}
.reading-result .primary>.board-type{flex:0 1 auto}
@keyframes title-fidget{0%,100%{transform:translate(0,0) rotate(var(--tilt))}18%{transform:translate(var(--jolt-x),var(--jolt-y)) rotate(calc(var(--tilt) + var(--jolt-turn)))}38%{transform:translate(calc(var(--jolt-x) * -.55),calc(var(--jolt-y) * -.6)) rotate(calc(var(--tilt) - var(--jolt-turn) * .65))}60%{transform:translate(calc(var(--jolt-x) * .75),calc(var(--jolt-y) * .65)) rotate(calc(var(--tilt) + var(--jolt-turn) * .5))}78%{transform:translate(calc(var(--jolt-x) * -.5),calc(var(--jolt-y) * -.25)) rotate(calc(var(--tilt) - var(--jolt-turn) * .35))}}
@media(min-width:390px) and (min-height:600px){.reading-title{flex-basis:80px}.reading-result .reading-phrase{font-size:30px;translate:0 -8px}.reading-copy{font-size:16px}.reading-content{gap:20px}}
@media(max-height:579px){.reading-result{gap:12px}.reading-title{flex-basis:60px}.reading-title .title-slip{font-size:26px;padding:8px 6px 6px}.reading-paper{padding:24px 23px}.reading-content{gap:12px}.reading-result .reading-phrase{font-size:24px;line-height:1.1;translate:0 0}.reading-full{display:none}.reading-short{display:block}.reading-copy{font-size:14px;line-height:1.4}.reading-result .primary{min-height:40px;font-size:16px;padding:8px 16px}.reading-title[data-year="false"] .title-slip{font-size:21px}}
@media(max-height:460px){.reading-result{gap:10px}.reading-title{flex-basis:54px;gap:7px}.reading-title .title-slip{font-size:24px;padding:7px 5px 5px}.reading-paper{padding:22px}.reading-content{gap:10px}.reading-result .reading-phrase{font-size:23px;translate:0 2px}.reading-copy{font-size:13px;line-height:1.4}.reading-rule{width:26px}.reading-result .primary{min-height:38px;font-size:15px}}
@media(max-width:340px) and (min-height:580px){.reading-paper{padding:24px 22px}.reading-result .reading-phrase{font-size:25px;translate:0 2px}.reading-copy{font-size:13px;line-height:1.45}}
/* Move the composition visually without changing the replay button's flow position. */
.reading-title,.reading-paper{translate:0 -8px}
.reading-title .title-slip:nth-child(1):before,.reading-title .title-slip:nth-child(1):after{clip-path:polygon(1% 2%,99% 0,100% 98%,0 100%)}
.reading-title .title-slip:nth-child(2):before,.reading-title .title-slip:nth-child(2):after{clip-path:polygon(0 0,100% 2%,99% 100%,1% 98%)}
.reading-title .title-slip:nth-child(3):before,.reading-title .title-slip:nth-child(3):after{clip-path:polygon(1% 0,100% 1%,99% 100%,0 98%)}
@media(min-width:390px) and (min-height:600px){.reading-title,.reading-paper{translate:0 -14px}}
@media(max-height:579px){.reading-title,.reading-paper{translate:0 -6px}}
@media(max-height:460px){.reading-title,.reading-paper{translate:0 -4px}}
/* Balance long sentences into deliberate rows instead of an orphaned fourth strip. */
.sentence[data-count="3"]{justify-content:center}
.sentence[data-count="4"]{display:grid;grid-template-columns:repeat(2,max-content);justify-content:center;align-items:center;column-gap:12px}
.sentence[data-count="4"] .sentence-slot{justify-self:center}
.sentence[data-count="4"][data-wide-pairs="true"] .sentence-slot{font-size:clamp(18px,5.7vw,22px)}
.sentence[data-count="5"]{grid-template-columns:repeat(6,minmax(0,1fr));justify-items:center;column-gap:6px;padding-right:5px}
.sentence[data-count="5"] .sentence-slot:nth-child(1){grid-column:1 / span 2}
.sentence[data-count="5"] .sentence-slot:nth-child(2){grid-column:3 / span 2}
.sentence[data-count="5"] .sentence-slot:nth-child(3){grid-column:1 / span 2}
.sentence[data-count="5"] .sentence-slot:nth-child(4){grid-column:3 / span 2}
.sentence[data-count="5"] .sentence-slot:nth-child(5){grid-column:5 / span 2}
.sentence[data-count="5"] .sentence-slot{font-size:clamp(16px,5.14vw,20px);min-width:calc(var(--letters)*.65em + 12px);padding-left:6px;padding-right:6px}
@media(max-height:530px){.sentence[data-count="4"][data-wide-pairs="true"] .sentence-slot{font-size:18px}}
@media(max-height:460px){.sentence[data-count="4"][data-wide-pairs="true"] .sentence-slot{font-size:17px}}
/* R37: reserve two rows so phrase length never moves or resizes the board. */
.play>.sentence{height:134px;flex:0 0 134px;min-height:0;align-content:start;padding-bottom:12px}
.sentence[data-count="4"]{row-gap:12px;column-gap:13px}
.sentence[data-count="4"] .sentence-slot{font-size:24px;padding:11px 9px 7px;min-width:calc(var(--letters)*.65em + 18px);transform:rotate(var(--pair-turn));translate:var(--pair-x) var(--pair-y)}
.sentence[data-count="4"][data-wide-pairs="true"] .sentence-slot{font-size:clamp(18px,6vw,22px)}
.sentence[data-count="4"] .sentence-slot:nth-child(1){--pair-turn:-11deg;--pair-x:-5px;--pair-y:7px}
.sentence[data-count="4"] .sentence-slot:nth-child(2){--pair-turn:6deg;--pair-x:1px;--pair-y:-3px}
.sentence[data-count="4"] .sentence-slot:nth-child(3){--pair-turn:4deg;--pair-x:7px;--pair-y:-2px}
.sentence[data-count="4"] .sentence-slot:nth-child(4){--pair-turn:-7deg;--pair-x:10px;--pair-y:5px}
@media(max-width:340px){.sentence[data-count="4"] .sentence-slot{font-size:22px}.sentence[data-count="4"][data-wide-pairs="true"] .sentence-slot{font-size:18.5px}.sentence[data-count="4"] .sentence-slot:nth-child(1){--pair-x:-2px}}
@media(max-height:530px){.play>.sentence{height:116px;flex-basis:116px;padding-bottom:8px}.sentence[data-count="4"]{row-gap:10px}.sentence[data-count="4"] .sentence-slot{font-size:21px;padding:9px 8px 6px;min-width:calc(var(--letters)*.65em + 16px)}.sentence[data-count="4"][data-wide-pairs="true"] .sentence-slot{font-size:19px}.sentence[data-count="5"] + .board-zone>.board-paper{translate:0 -7px}}
@media(max-height:460px){.play>.sentence{height:98px;flex-basis:98px;padding-top:6px;padding-bottom:6px}.sentence[data-count="4"]{row-gap:7px}.sentence[data-count="4"] .sentence-slot{font-size:19px;padding:8px 7px 5px;min-width:calc(var(--letters)*.65em + 14px)}.sentence[data-count="4"][data-wide-pairs="true"] .sentence-slot{font-size:18px}.sentence[data-count="4"] .sentence-slot:nth-child(1){--pair-turn:-9deg;--pair-x:-3px;--pair-y:5px}.sentence[data-count="4"] .sentence-slot:nth-child(2){--pair-turn:5deg;--pair-y:-1px}.sentence[data-count="4"] .sentence-slot:nth-child(3){--pair-turn:3deg;--pair-x:5px;--pair-y:-1px}.sentence[data-count="4"] .sentence-slot:nth-child(4){--pair-turn:-5deg;--pair-x:8px;--pair-y:3px}}
/* R38: center one row between two-row baselines; lift the board without reflow. */
.play>.sentence{align-content:center;padding-top:0;padding-bottom:30px}
.play .sentence + .board-zone>.board-paper{translate:0 -20px}
@media(max-height:530px){.play>.sentence{padding-bottom:28px}.play .sentence + .board-zone>.board-paper{translate:0 -15px}}
@media(max-height:460px){.play>.sentence{padding-bottom:26px}.play .sentence + .board-zone>.board-paper{translate:0 -10px}}
/* R39: grow the board inside its existing flow slot; fire paper confetti from the guide. */
.play .board-paper{max-width:none;max-height:none}
.confetti{z-index:5}
.confetti i{left:calc(var(--origin-x) + var(--launch-x));top:var(--origin-y);width:var(--piece-w);height:var(--piece-h);animation:guide-confetti calc(var(--celebrate-time)*.84) calc(var(--celebrate-time)*var(--delay-frac)) cubic-bezier(.15,.65,.3,1) both}
@keyframes guide-confetti{0%{opacity:0;transform:translate(0,0) rotate(var(--r)) scale(.5)}8%{opacity:1}65%{opacity:1;transform:translate(var(--travel-x),calc(var(--rise)*-1)) rotate(calc(var(--r) + 240deg)) scale(1)}100%{opacity:0;transform:translate(calc(var(--travel-x)*1.1),calc(var(--rise)*-.9)) rotate(calc(var(--r) + 360deg)) scale(.8)}}
@media(prefers-reduced-motion:reduce){*,*:before,*:after{animation:none!important;transition:none!important}}
`;
createRoot(document.getElementById('root')).render(<App />);

// Bundled Japanese glyph fallback is part of editable game source.
{
  const css = document.createElement("style");
  css.textContent = "@font-face{font-family:FloraJP;src:url(\"./assets/flora-jp.woff\");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}body,button,input,textarea,select,h1,h2,h3{font-family:FloraJP,system-ui,sans-serif}html[lang=ja]{line-break:strict}";
  document.head.appendChild(css);
}
document.documentElement.lang = "ja";
