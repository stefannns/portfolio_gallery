// Game-owned markup builder for hosts that disable HTML-string DOM setters.
// Uses explicit DOM APIs for static scenes and dynamic gameplay fragments.
function playableDecodeText(text) {
  const entities = {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:'\u00a0',times:'×',ndash:'–',mdash:'—',hellip:'…',copy:'©',reg:'®',bull:'•',middot:'·',rarr:'→',larr:'←',uarr:'↑',darr:'↓',hearts:'♥',star:'☆',check:'✓'};
  return String(text).replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]+);/gi, (whole,key) => {
    if(key[0]==='#') {const value=key[1]?.toLowerCase()==='x'?parseInt(key.slice(2),16):parseInt(key.slice(1),10);return value>0&&value<=0x10ffff?String.fromCodePoint(value):'\ufffd';}
    return entities[key] ?? whole;
  });
}
function playableMarkupOf(element) {
  return Array.from(element.childNodes, node => node.nodeType === 1 ? node.outerHTML : node.nodeType === 8 ? '<!--'+node.data+'-->' : String(node.textContent).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')).join('');
}
function playableAppendMarkup(target, value) {
  const source=String(value??''),doc=target.ownerDocument||document;
  const htmlNS='http://www.w3.org/1999/xhtml',svgNS='http://www.w3.org/2000/svg',mathNS='http://www.w3.org/1998/Math/MathML';
  const stack=[target],voidTags=new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);
  let cursor=0;
  const text = data => {if(data)stack[stack.length-1].appendChild(doc.createTextNode(playableDecodeText(data)));};
  while(cursor<source.length) {
    const start=source.indexOf('<',cursor);
    if(start<0){text(source.slice(cursor));break;}
    text(source.slice(cursor,start));
    if(source.startsWith('<!--',start)){const end=source.indexOf('-->',start+4);cursor=end<0?source.length:end+3;continue;}
    let end=start+1,quote='';
    for(;end<source.length;end++){const c=source[end];if(quote){if(c===quote)quote='';}else if(c==='"'||c==="'")quote=c;else if(c==='>')break;}
    if(end>=source.length){text(source.slice(start));break;}
    const token=source.slice(start+1,end);cursor=end+1;
    if(/^\s*[!?]/.test(token))continue;
    const close=token.match(/^\s*\/\s*([\w:-]+)/);
    if(close){const name=close[1].toLowerCase();for(let i=stack.length-1;i>0;i--){if(stack[i].localName.toLowerCase()===name){stack.length=i;break;}}continue;}
    const open=token.match(/^\s*([A-Za-z][\w:-]*)/);
    if(!open){text(source.slice(start,end+1));continue;}
    const rawName=open[1],name=rawName.toLowerCase(),parent=stack[stack.length-1];
    let ns=parent.namespaceURI||htmlNS;
    if(parent.localName==='foreignObject')ns=htmlNS;
    if(name==='svg')ns=svgNS;else if(name==='math')ns=mathNS;
    const element=ns===htmlNS?doc.createElement(name):doc.createElementNS(ns,rawName);
    const attrs=token.slice(open[0].length).replace(/\/\s*$/,'');
    const re=/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
    let attr;
    while((attr=re.exec(attrs))){const key=attr[1],val=playableDecodeText(attr[2]??attr[3]??attr[4]??'');if(key.startsWith('xlink:'))element.setAttributeNS('http://www.w3.org/1999/xlink',key,val);else element.setAttribute(key,val);}
    parent.appendChild(element);
    if(name==='style'||name==='script'||name==='textarea'){
      const stop=source.toLowerCase().indexOf('</'+name,cursor);
      if(stop>=0){element.textContent=name==='textarea'?playableDecodeText(source.slice(cursor,stop)):source.slice(cursor,stop);const finish=source.indexOf('>',stop);cursor=finish<0?source.length:finish+1;continue;}
    }
    if(!voidTags.has(name)&&!/\/\s*$/.test(token))stack.push(element);
  }
  return target;
}
function playableReplaceMarkup(target, value) {target.replaceChildren();playableAppendMarkup(target,value);return value;}

import * as React from "react";
import * as ReactDOM from "react-dom/client";
// Editable game logic recovered from the current application; third-party library code is imported, not embedded.

var quizDefaults = {
  FEEDBACK_DELAY_MS: 1100,
  QUESTION_TIME_SECONDS: 10,
  QUESTION_PROMPT: "",
  TXT_START_HINT: "TAP AN ANSWER TO BEGIN",
  TXT_SCORE: "SCORE",
  MSG_CORRECT: "CORRECT!",
  MSG_INCORRECT: "ANSWER:",
  BTN_PLAY_AGAIN: "TRY AGAIN",
  RESULT_KICKER: "RESULT",
  EVAL_PERFECT: "PERFECT!",
  EVAL_GREAT: "GREAT JOB!",
  EVAL_GOOD: "NICE TRY!",
  EVAL_LOW: "KEEP GOING!"
};
var Ln = null;
function getQuizAudio() {
  if (Ln) return Ln;
  let l = window.AudioContext || window.webkitAudioContext;
  return l ? (Ln = new l(), Ln) : null;
}
function playTone(l, t, u, a, e = 0.045) {
  let n = l.createOscillator();
  let c = l.createGain();
  n.type = "sine";
  n.frequency.setValueAtTime(t, u);
  c.gain.setValueAtTime(0.0001, u);
  c.gain.exponentialRampToValueAtTime(e, u + 0.01);
  c.gain.exponentialRampToValueAtTime(0.0001, u + a);
  n.connect(c).connect(l.destination);
  n.start(u);
  n.stop(u + a + 0.02);
}
async function playCue(l) {
  try {
    let t = getQuizAudio();
    if (!t) return;
    t.state === "suspended" && (await t.resume());
    let u = t.currentTime;
    l === "correct" ? (playTone(t, 523.25, u, 0.14), playTone(t, 659.25, u + 0.12, 0.18)) : l === "incorrect" ? (playTone(t, 220, u, 0.18), playTone(t, 164.81, u + 0.14, 0.24)) : l === "complete" ? (playTone(t, 523.25, u, 0.18), playTone(t, 659.25, u + 0.14, 0.18), playTone(t, 783.99, u + 0.28, 0.3)) : playTone(t, 392, u, 0.08, 0.025);
  } catch {}
}
function vibrate(l = "light") {
  try {
    window.tt?.vibrate ? window.tt.vibrate({
      style: l
    }) : navigator.vibrate && navigator.vibrate(l === "notification_error" ? [35, 35, 55] : 25);
  } catch {}
}
function readConfigValues(l = {}) {
  let t = {};
  ["tweaks", "texts", "images", "mentions", "motions"].forEach(u => {
    (l[u] || []).forEach(a => {
      !a?.id || Object.prototype.hasOwnProperty.call(a, "default") && a.value === a.default || (t[a.id] = a.value ?? a.path);
    });
  });
  return t;
}
async function loadQuizConfig() {
  try {
    let l = await fetch("./game.config.json", {
      cache: "no-store"
    });
    if (!l.ok) return {};
    let t = await l.json();
    return window.QuizCore?.extractReplacementValues ? window.QuizCore.extractReplacementValues(t) : readConfigValues(t);
  } catch {
    return {};
  }
}
function bh(l) {
  let t = {
    ...l,
    COLOR_BACKGROUND: l.COLOR_BACKGROUND,
    COLOR_CARD_PRIMARY: l.COLOR_CARD_PRIMARY,
    COLOR_CARD_SECONDARY: l.COLOR_CARD_SECONDARY,
    COLOR_CARD_TERTIARY: l.COLOR_CARD_TERTIARY,
    COLOR_OPTION: l.COLOR_OPTION,
    COLOR_TEXT: l.COLOR_TEXT,
    COLOR_ACCENT: l.COLOR_ACCENT,
    COLOR_CORRECT: l.COLOR_CORRECT,
    COLOR_INCORRECT: l.COLOR_INCORRECT
  };
  return window.QuizCore.resolveThemeVariables(t, window.QUIZ_PACK?.theme);
}
function rh(l = [], t = {}) {
  let u = window.QUIZ_PACK || {};
  return window.QuizCore.buildRound(u.questions || [], {
    count: Number(t.ROUND_QUESTIONS ?? u.config?.ROUND_QUESTIONS) || 10,
    mix: u.mix || {
      easy: 4,
      medium: 4,
      hard: 2
    },
    previousIds: l,
    random: Math.random
  });
}
function AnswerChoice({
  choice: l,
  question: t,
  selectedAnswer: u,
  locked: a,
  onSelect: e
}) {
  let n = l === t.answer;
  let c = l === u;
  let f = a ? n ? "correct" : c ? "incorrect" : "muted" : "idle";
  let i = a && n ? "✓" : a && c ? "✕" : null;
  return <button type={"button"} className={`choice choice--${f}`} disabled={a} onClick={() => e(l)}>{<span className={"choice__label"}>{l}</span>}{i && <span className={"choice__mark"} aria-hidden={"true"}>{i}</span>}</button>;
}
function QuestionCard({
  config: l,
  question: t,
  questionIndex: u,
  totalQuestions: a,
  score: e,
  selectedAnswer: n,
  locked: c,
  secondsLeft: f,
  timedOut: i,
  showStartHint: d,
  onSelect: m
}) {
  let S = c && n === t.answer;
  let o = t.visual || t.flagEmoji || "";
  let h = t.prompt || l.QUESTION_PROMPT || "";
  let A = window.QuizCore.getStickyStack(u);
  let O = N => ({
    "--note-rotation": `${N.rotation}deg`,
    "--note-x": `${N.x}px`,
    "--note-y": `${N.y}px`
  });
  return <main className={"game-screen"} aria-live={"polite"}>{<section className={"status-bar"}>{<div className={"score-box"}>{l.TXT_SCORE || "SCORE"}{" "}{e}</div>}{<div className={`timer-box${d ? " timer-box--paused" : f <= 3 ? " timer-box--urgent" : ""}`} aria-label={d ? `Timer paused at ${f} seconds` : `${f} seconds remaining`}>{f}{"s"}</div>}</section>}{d && <div className={"start-hint"}>{l.TXT_START_HINT || "TAP AN ANSWER TO BEGIN"}</div>}{<section className={"sticky-stage"}>{<div className={`sticky-layer sticky-layer--${A[2].color} sticky-layer--far`} style={O(A[2])} aria-hidden={"true"} />}{<div className={`sticky-layer sticky-layer--${A[1].color} sticky-layer--near`} style={O(A[1])} aria-hidden={"true"} />}{<section className={`sticky-note sticky-note--${A[0].color}${c ? " sticky-note--leaving" : ""}`} style={O(A[0])} key={t.id}>{<header className={"sticky-note__head"}>{<span className={"question-count"} aria-label={`Question ${u + 1} of ${a}`}>{u + 1}{" / "}{a}</span>}{<h1>{l.GAME_TITLE || "QUIZ CHECK"}</h1>}</header>}{o && h && <p className={"question-copy"}>{h}</p>}{<section className={`question-card${d ? " question-card--intro" : ""}`}>{<div className={"flag-stage"}>{o ? <div className={"question-visual"} role={"img"} aria-label={t.visualLabel || t.answer}>{o}</div> : <p className={"question-copy"}>{h}</p>}</div>}{<div className={`feedback feedback--${S && !i ? "correct" : "incorrect"}`}>{c && (i ? <React.Fragment>{<span aria-hidden={"true"}>{"✕"}</span>}{" TIME'S UP · "}{l.MSG_INCORRECT}{" "}{t.answer}</React.Fragment> : S ? <React.Fragment>{<span aria-hidden={"true"}>{"✓"}</span>}{" "}{l.MSG_CORRECT}</React.Fragment> : <React.Fragment>{<span aria-hidden={"true"}>{"✕"}</span>}{" "}{l.MSG_INCORRECT}{" "}{t.answer}</React.Fragment>)}</div>}</section>}{<section className={"choices"} aria-label={"Answer choices"}>{t.displayChoices.map(N => <AnswerChoice key={N} choice={N} question={t} selectedAnswer={n} locked={c} onSelect={m} />)}</section>}</section>}</section>}</main>;
}
function ResultCard({
  config: l,
  score: t,
  totalQuestions: u,
  onPlayAgain: a
}) {
  React.useEffect(() => {
    window.FootballConfetti?.show(t, u);
  }, [t, u]);
  let e = window.QuizCore.getEvaluation(t, u, {
    perfect: l.EVAL_PERFECT || "PERFECT!",
    great: l.EVAL_GREAT || "GREAT JOB!",
    good: l.EVAL_GOOD || "NICE TRY!",
    low: l.EVAL_LOW
  });
  return <main className={"result-screen"}>{<section className={"result-card"}>{<div className={"result-kicker"}>{l.RESULT_KICKER || "RESULT"}</div>}{<h1>{e}</h1>}{<div className={"result-score"}>{t}{<span>{" / "}{u}</span>}</div>}{<button type={"button"} className={"play-again"} onClick={a}>{l.BTN_PLAY_AGAIN || "TRY AGAIN"}</button>}</section>}</main>;
}
function App() {
  let [settings, setSettings] = React.useState(null);
  let [questions, setQuestions] = React.useState([]);
  let [questionIndex, setQuestionIndex] = React.useState(0);
  let [score, setScore] = React.useState(0);
  let [selectedChoice, setSelectedChoice] = React.useState(null);
  let [locked, setLocked] = React.useState(!1);
  let [phase, setPhase] = React.useState("loading");
  let [secondsLeft, setSecondsLeft] = React.useState(10);
  let [timedOut, setTimedOut] = React.useState(!1);
  let [s, y] = React.useState(!1);
  let g = React.useRef([]);
  let T = React.useRef(null);
  let z = React.useRef(null);
  let E = React.useRef(!1);
  let _ = React.useCallback(() => {
    T.current && window.QuizClock.clearTimeout(T.current);
    z.current && window.QuizClock.clearInterval(z.current);
    T.current = null;
    z.current = null;
  }, []);
  let w = React.useCallback(Cl => {
    _();
    let hu = rh(g.current, Cl);
    g.current = hu.map(question => question.id);
    setQuestions(hu);
    setQuestionIndex(0);
    setScore(0);
    setSelectedChoice(null);
    E.current = !1;
    setLocked(!1);
    setSecondsLeft(Number(Cl.QUESTION_TIME_SECONDS) || 10);
    setTimedOut(!1);
    y(!1);
    setPhase("playing");
  }, [_]);
  React.useEffect(() => {
    let Cl = !0;
    loadQuizConfig().then(hu => {
      if (!Cl) return;
      let roundSettings = window.QuizCore.mergeTemplateConfig(quizDefaults, window.QUIZ_PACK?.config, hu);
      let Kn = bh(roundSettings);
      Object.entries(Kn).forEach(([md, Sd]) => {
        document.documentElement.style.setProperty(md, Sd);
      });
      setSettings(roundSettings);
      w(roundSettings);
    });
    return () => {
      Cl = !1;
      _();
      window.FootballConfetti?.clear?.();
    };
  }, [_, w]);
  let C = questions.length || Number(settings?.ROUND_QUESTIONS) || 10;
  let Hl = window.QuizCore?.getQuizTimingState({
    hasStarted: s,
    screen: phase,
    locked: locked
  }) || {
    timerRunning: !1,
    showStartHint: !s && phase === "playing"
  };
  let ou = React.useCallback(() => {
    if (questionIndex >= questions.length - 1) {
      setPhase("result");
      playCue("complete");
      return;
    }
    setQuestionIndex(Cl => Cl + 1);
    setSelectedChoice(null);
    E.current = !1;
    setLocked(!1);
    setSecondsLeft(Number(settings.QUESTION_TIME_SECONDS) || 10);
    setTimedOut(!1);
  }, [settings, questionIndex, questions.length]);
  let od = React.useCallback(Cl => {
    if (E.current || locked || phase !== "playing" || secondsLeft <= 0) return;
    y(!0);
    z.current && window.QuizClock.clearInterval(z.current);
    let hu = questions[questionIndex];
    let isCorrect = Cl === hu.answer;
    E.current = !0;
    setLocked(!0);
    setSelectedChoice(Cl);
    setTimedOut(!1);
    isCorrect && setScore(Kn => Kn + 1);
    vibrate(isCorrect ? "notification_success" : "notification_error");
    playCue(isCorrect ? "correct" : "incorrect");
    T.current = window.QuizClock.setTimeout(ou, Number(settings.FEEDBACK_DELAY_MS) || 1100);
  }, [ou, settings, locked, questionIndex, questions, phase, secondsLeft]);
  React.useEffect(() => {
    if (!(!settings || !Hl.timerRunning)) return z.current && window.QuizClock.clearInterval(z.current), z.current = window.QuizClock.setInterval(() => {
      setSecondsLeft(Cl => window.QuizCore.tickQuestionTimer(Cl).secondsLeft);
    }, 1000), () => {
      z.current && window.QuizClock.clearInterval(z.current);
    };
  }, [settings, questionIndex, Hl.timerRunning]);
  React.useEffect(() => {
    !settings || !s || phase !== "playing" || locked || secondsLeft !== 0 || E.current || (E.current = !0, z.current && window.QuizClock.clearInterval(z.current), setLocked(!0), setSelectedChoice(null), setTimedOut(!0), vibrate("notification_error"), playCue("incorrect"), T.current = window.QuizClock.setTimeout(ou, Number(settings.FEEDBACK_DELAY_MS) || 1100));
  }, [ou, settings, s, locked, phase, secondsLeft]);
  let hd = React.useCallback(() => {
    vibrate("light");
    playCue("tap");
    window.FootballConfetti?.clear?.();
    w(settings);
  }, [settings, w]);
  if (!settings || phase === "loading") return <div className={"loading"}>{"Loading…"}</div>;
  if (phase === "result") return <ResultCard config={settings} score={score} totalQuestions={C} onPlayAgain={hd} />;
  let Ui = questions[questionIndex];
  return Ui ? <QuestionCard config={settings} question={Ui} questionIndex={questionIndex} totalQuestions={C} score={score} selectedAnswer={selectedChoice} locked={locked} secondsLeft={secondsLeft} timedOut={timedOut} showStartHint={Hl.showStartHint} onSelect={od} /> : <div className={"loading"}>{"Loading…"}</div>;
}

// The scene and its styles belong to this editable game module.
const sceneStyles = `/* bundle.css */
@font-face {

  font-family: "Curious Cat";
  src: url("./assets/fonts/curious-cat/CuriousCat-AmaticSC-Bold.ttf") format("truetype");
  font-weight: 700;
  font-style: normal;
  font-display: swap;
}


:root {

  --desk: #f4efe5;
  --paper: #f4d942;
  --paper-purple: #c38be8;
  --paper-green: #61c98a;
  --paper-blue: #3d79cf;
  --paper-white: #fffdf5;
  --ink: #171714;
  --muted-ink: #56554e;
  --correct: #0b6f3c;
  --incorrect: #b92f29;
  --font-display: "Curious Cat", "Chalkboard SE", "Marker Felt", cursive;
  --font-body: "Curious Cat", "Chalkboard SE", "Marker Felt", cursive;
  --font-options: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --font-hand: "Curious Cat", "Chalkboard SE", "Marker Felt", cursive;
  --font-ui-size: clamp(24px, min(6vw, 4vh), 30px);
  --safe-x: max(25px, env(safe-area-inset-left, 0px));
  --safe-top: max(40px, env(safe-area-inset-top, 0px));
  --safe-bottom: max(40px, env(safe-area-inset-bottom, 0px));
  --paper-grain: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160' viewBox='0 0 160 160'%3E%3Cfilter id='n' x='0' y='0' width='100%25' height='100%25'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.74' numOctaves='3' seed='17'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3CfeComponentTransfer%3E%3CfeFuncA type='table' tableValues='0 .075'/%3E%3C/feComponentTransfer%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='.58'/%3E%3C/svg%3E");
  --paper-fibers: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='220' height='210' viewBox='0 0 220 210'%3E%3Cg fill='none' stroke='%2364573d' stroke-linecap='round' opacity='.055'%3E%3Cpath d='M12 24c9-4 18 3 28-1'/%3E%3Cpath d='M82 17c6 3 14-2 21 1'/%3E%3Cpath d='M157 34c11-4 19 4 33-1'/%3E%3Cpath d='M27 78c8 2 17-3 25 0'/%3E%3Cpath d='M113 69c11 4 18-3 29 0'/%3E%3Cpath d='M184 101c8-2 15 2 22-1'/%3E%3Cpath d='M39 139c10-4 19 3 30-1'/%3E%3Cpath d='M106 166c8 3 15-2 23 1'/%3E%3Cpath d='M168 187c9-3 17 2 27-1'/%3E%3C/g%3E%3Cg fill='%2364573d' opacity='.04'%3E%3Ccircle cx='57' cy='45' r='.7'/%3E%3Ccircle cx='191' cy='61' r='.6'/%3E%3Ccircle cx='19' cy='112' r='.7'/%3E%3Ccircle cx='91' cy='121' r='.5'/%3E%3Ccircle cx='149' cy='143' r='.6'/%3E%3Ccircle cx='61' cy='195' r='.6'/%3E%3C/g%3E%3C/svg%3E");
  --frame-sheet: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M3 3.7 C17 2.2 29 3.2 42 2.5 C57 1.7 75 3.3 97 2.6 C98 20 97.2 35 97.9 50 C98.6 68 97.4 83 97.7 97 C80 98.1 62 97.2 46 98 C30 98.4 15 97.1 2.8 97.5 C2.1 79 3.1 63 2.3 48 C1.8 31 3.4 15 3 3.7 Z' fill='none' stroke='%23171714' stroke-width='1.35' vector-effect='non-scaling-stroke' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  --frame-card: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M3.5 5.2 C18 3.4 31 4.6 45 3.8 C62 2.9 79 4.7 96.5 4 C97.2 23 96.2 37 97 51 C97.8 69 96.5 83 97 95 C79 96.8 63 95.8 48 96.7 C31 97.4 16 96 3.4 96.5 C2.8 78 3.9 63 3 49 C2.3 31 4.1 18 3.5 5.2 Z' fill='none' stroke='%23171714' stroke-width='1.5' vector-effect='non-scaling-stroke' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  --frame-choice: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M3.4 8 C19 4.8 34 6.2 49 5.4 C66 4.5 82 6 97 6.8 C97.7 34 96.6 62 97.2 92 C79 95.2 64 93.5 49 94.3 C31 95.6 17 93.6 3.1 94 C2.4 65 3.8 38 3.4 8 Z' fill='none' stroke='%23171714' stroke-width='1.7' vector-effect='non-scaling-stroke' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  --frame-stamp: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M4 12 C19 6 34 8 49 7 C66 5.8 82 8.5 96 9 C95.7 35 94.5 61 95 89 C76 94 61 91.5 47 92.5 C29 94 16 91.8 5 93 C4.4 67 5.6 39 4 12 Z' fill='none' stroke='currentColor' stroke-width='1.8' vector-effect='non-scaling-stroke' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  --line-hand: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 8' preserveAspectRatio='none'%3E%3Cpath d='M1 4.2 C15 3.2 29 4.8 43 4 C58 3.1 73 4.9 99 3.9' fill='none' stroke='%23171714' stroke-width='1.35' vector-effect='non-scaling-stroke' stroke-linecap='round'/%3E%3C/svg%3E");
}


* {
 box-sizing: border-box; }


html,
body,
#game-root {

  width: 100%;
  height: 100%;
  margin: 0;
  overflow: hidden;
}


body {

  background-color: var(--desk);
  background-image:
    linear-gradient(rgba(23, 23, 20, 0.075) 1px, transparent 1px),
    linear-gradient(90deg, rgba(23, 23, 20, 0.075) 1px, transparent 1px);
  background-size: 24px 24px;
  color: var(--ink);
  font-family: var(--font-body);
  -webkit-tap-highlight-color: transparent;
  overscroll-behavior: none;
}


button {
 font: inherit; }


#game-root {

  position: relative;
  display: grid;
  place-items: center;
  padding:
    var(--safe-top)
    max(32px, env(safe-area-inset-right, 0px))
    var(--safe-bottom)
    max(32px, env(safe-area-inset-left, 0px));
}


#game-root::before,
#game-root::after {

  position: absolute;
  z-index: 0;
  width: min(calc(100% - 64px), 520px);
  height: min(calc(100% - var(--safe-top) - var(--safe-bottom)), 900px);
  content: "";
  pointer-events: none;
}


#game-root::before {

  background-color: var(--paper-green);
  background-image:
    linear-gradient(112deg, rgba(255, 255, 255, 0.18), transparent 42%, rgba(42, 71, 50, 0.08)),
    var(--paper-grain),
    var(--paper-fibers);
  background-size: 100% 100%, 160px 160px, 220px 210px;
  background-blend-mode: soft-light, multiply, multiply;
  clip-path: polygon(1.5% 2%, 25% 1.2%, 49% 2%, 73% 1.1%, 98.5% 2.2%, 97.9% 32%, 98.7% 56%, 98% 98%, 72% 98.7%, 48% 98%, 23% 98.8%, 1.8% 97.5%, 2.7% 66%, 1.4% 38%);
  filter: drop-shadow(0 11px 12px rgba(23, 23, 20, 0.12));
  transform: translate(-9px, 11px) rotate(-1deg);
}


#game-root::after {

  background-color: var(--paper-purple);
  background-image:
    linear-gradient(106deg, rgba(255, 255, 255, 0.18), transparent 44%, rgba(65, 43, 80, 0.08)),
    var(--paper-grain),
    var(--paper-fibers);
  background-size: 100% 100%, 160px 160px, 220px 210px;
  background-blend-mode: soft-light, multiply, multiply;
  clip-path: polygon(1.3% 2.7%, 27% 1.3%, 51% 2.1%, 76% 1.2%, 98.7% 2%, 98% 29%, 98.8% 61%, 97.8% 97.6%, 74% 98.8%, 50% 98%, 26% 98.9%, 1.9% 96.9%, 2.8% 68%, 1.4% 39%);
  filter: drop-shadow(0 13px 14px rgba(23, 23, 20, 0.12));
  transform: translate(10px, 18px) rotate(0.8deg);
}


.game-screen,
.result-screen,
.loading {

  z-index: 1;
}


.loading {

  display: grid;
  width: min(100%, 520px);
  height: min(100%, 860px);
  place-items: center;
  border: 2px solid var(--ink);
  background-color: var(--paper);
  background-image: var(--paper-grain), var(--paper-fibers);
  background-size: 160px 160px, 220px 210px;
  box-shadow: -8px 10px 18px rgba(58, 124, 78, 0.28), 8px 18px 22px rgba(103, 58, 132, 0.22);
  font-family: var(--font-display);
  font-size: 2.2rem;
  letter-spacing: 0.08em;
}


.game-screen,
.result-card {

  position: relative;
  isolation: isolate;
  width: min(100%, 520px);
  max-height: 900px;
  border: 0;
  background: transparent;
}


.game-screen::before,
.result-card::before {

  position: absolute;
  z-index: 4;
  inset: 0;
  background: var(--frame-sheet) center / 100% 100% no-repeat;
  content: "";
  pointer-events: none;
}


.game-screen::after,
.result-card::after {

  position: absolute;
  z-index: -1;
  inset: 0;
  background-color: var(--paper);
  background-image:
    linear-gradient(118deg, rgba(255, 255, 255, 0.24), transparent 35%, rgba(102, 83, 18, 0.07)),
    var(--paper-grain),
    var(--paper-fibers);
  background-size: 100% 100%, 160px 160px, 220px 210px;
  background-blend-mode: soft-light, multiply, multiply;
  clip-path: polygon(1.8% 2.6%, 22% 1.2%, 39% 2.2%, 58% 1.2%, 78% 2%, 98.2% 1.6%, 97.6% 28%, 98.5% 49%, 97.7% 69%, 98% 97.4%, 77% 98.7%, 58% 97.8%, 38% 98.6%, 2.3% 97.2%, 3% 75%, 1.7% 56%, 2.7% 33%);
  content: "";
  filter: drop-shadow(0 18px 17px rgba(23, 23, 20, 0.18));
}


.game-screen {

  display: grid;
  height: 100%;
  min-height: 0;
  grid-template-rows: auto auto auto minmax(96px, 1fr) auto;
  gap: clamp(8px, 1.45cqh, 14px);
  padding: clamp(18px, 3.2cqh, 28px) clamp(16px, 4cqi, 28px) clamp(14px, 2.6cqh, 22px);
  container-type: size;
  animation: paper-enter 360ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
}


.paper-head {

  position: relative;
  display: block;
  padding: 0 4px clamp(8px, 1.2cqh, 12px);
  border-bottom: 2px solid transparent;
}


.paper-head::after {

  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  height: 8px;
  background: var(--line-hand) center / 100% 100% no-repeat;
  content: "";
  pointer-events: none;
}


.paper-head h1 {

  max-width: 100%;
  margin: 0;
  font-family: var(--font-display);
  font-size: clamp(2rem, min(8.8cqi, 5.3cqh), 3.3rem);
  font-weight: 600;
  letter-spacing: 0.01em;
  line-height: 1;
  overflow-wrap: anywhere;
  text-shadow: 0.35px 0.4px 0 rgba(23, 23, 20, 0.22);
  transform: rotate(-0.45deg);
}


.status-bar {

  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  min-width: 0;
  padding: 2px 7px;
  font-family: var(--font-display);
  font-size: clamp(0.9rem, 3.2cqi, 1.08rem);
  font-weight: 600;
  letter-spacing: 0.025em;
  text-shadow: 0.25px 0.3px 0 rgba(23, 23, 20, 0.18);
}


.question-count,
.timer-box,
.score-box {
 white-space: nowrap; }


.timer-box {

  min-width: 3ch;
  justify-self: center;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
  text-align: center;
}


.timer-box--urgent {
 color: var(--incorrect); }


.score-box {

  justify-self: end;
  padding: 0;
  border: 0;
  background: transparent;
}


.question-prompt {

  position: relative;
  max-width: 30ch;
  margin: 0 auto;
  padding: 0;
  font-size: clamp(1.05rem, min(4.4cqi, 2.8cqh), 1.48rem);
  font-weight: 600;
  letter-spacing: -0.012em;
  line-height: 1.18;
  text-align: center;
  text-shadow: 0.25px 0.3px 0 rgba(23, 23, 20, 0.16);
  text-wrap: balance;
}


.question-card {

  position: relative;
  isolation: isolate;
  display: grid;
  min-height: 0;
  grid-template-rows: minmax(0, 1fr) minmax(38px, auto);
  place-items: center;
  gap: 6px;
  overflow: visible;
  padding: clamp(8px, 1.4cqh, 14px);
  border: 0;
  background: transparent;
}


.question-card::before {

  position: absolute;
  z-index: -1;
  inset: 0;
  border-radius: 3.5% 2.7% 3.8% 2.4% / 2.8% 3.6% 2.5% 3.4%;
  background-color: rgba(255, 253, 245, 0.3);
  background-image:
    linear-gradient(110deg, rgba(255, 255, 255, 0.18), transparent 50%, rgba(85, 69, 23, 0.04)),
    var(--paper-grain),
    var(--paper-fibers);
  background-size: 100% 100%, 160px 160px, 220px 210px;
  background-blend-mode: soft-light, multiply, multiply;
  content: "";
  filter: drop-shadow(0 4px 5px rgba(23, 23, 20, 0.14));
}


.question-card::after {

  position: absolute;
  z-index: 1;
  inset: 0;
  background: var(--frame-card) center / 100% 100% no-repeat;
  content: "";
  pointer-events: none;
}


.flag-stage {

  display: grid;
  width: 100%;
  height: 100%;
  min-height: 0;
  place-items: center;
}


.question-visual {

  display: grid;
  min-width: 1.65em;
  min-height: 1.05em;
  place-items: center;
  font-family: "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif;
  font-size: clamp(78px, min(30cqi, 18cqh), 152px);
  font-variant-emoji: emoji;
  line-height: 1;
  filter: drop-shadow(3px 4px 0 rgba(23, 23, 20, 0.17));
  transform: rotate(-1.5deg) scaleX(1.13);
  transform-origin: center;
  animation: subject-in 260ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
}


.feedback {

  display: flex;
  width: min(100%, 360px);
  min-height: 38px;
  align-items: center;
  justify-content: center;
  padding: 5px 10px;
  color: transparent;
  font-family: var(--font-display);
  font-size: clamp(1.05rem, 4.4cqi, 1.42rem);
  letter-spacing: 0.06em;
  line-height: 1;
  text-align: center;
  overflow-wrap: anywhere;
}


.feedback:not(:empty) {

  position: relative;
  width: auto;
  border: 0;
  border-radius: 13px 10px 14px 11px / 10px 14px 9px 13px;
  background-color: var(--paper-white);
  background-image: var(--paper-grain), var(--paper-fibers);
  background-size: 160px 160px, 220px 210px;
  filter: drop-shadow(0 3px 4px rgba(23, 23, 20, 0.12));
  transform: rotate(-0.7deg);
  animation: stamp-in 180ms cubic-bezier(0.2, 0.9, 0.3, 1.25) both;
}


.feedback:not(:empty)::before {

  position: absolute;
  inset: 0;
  background: var(--frame-stamp) center / 100% 100% no-repeat;
  content: "";
  pointer-events: none;
}


.feedback--correct:not(:empty) {
 color: var(--correct); }

.feedback--incorrect:not(:empty) {
 color: var(--incorrect); }


.choices {

  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: clamp(8px, 1.65cqh, 13px) clamp(8px, 2.2cqi, 13px);
}


.choice {

  position: relative;
  display: grid;
  min-width: 0;
  min-height: clamp(54px, 8.2cqh, 72px);
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 9px 12px;
  border: 0;
  outline: none;
  border-radius: 15px 11px 16px 12px / 12px 16px 11px 15px;
  background-color: var(--paper-white);
  background-image:
    linear-gradient(112deg, rgba(255, 255, 255, 0.42), transparent 48%, rgba(85, 69, 23, 0.035)),
    var(--paper-grain),
    var(--paper-fibers);
  background-size: 100% 100%, 160px 160px, 220px 210px;
  background-blend-mode: soft-light, multiply, multiply;
  color: var(--ink);
  cursor: pointer;
  font-size: clamp(0.8rem, 3.15cqi, 1rem);
  font-weight: 600;
  line-height: 1.18;
  text-align: center;
  text-shadow: 0.2px 0.25px 0 rgba(23, 23, 20, 0.16);
  filter: drop-shadow(0 3px 4px rgba(23, 23, 20, 0.13));
  transition: transform 90ms ease, background 140ms ease, color 140ms ease;
  touch-action: manipulation;
}


.choice::before {

  position: absolute;
  inset: 0;
  background: var(--frame-choice) center / 100% 100% no-repeat;
  content: "";
  pointer-events: none;
}


.choice:nth-child(1) {
 border-radius: 15px 11px 16px 12px / 12px 16px 11px 15px; transform: rotate(-0.25deg); }

.choice:nth-child(2) {
 border-radius: 12px 16px 11px 15px / 15px 11px 16px 12px; transform: rotate(0.2deg); }

.choice:nth-child(3) {
 border-radius: 16px 12px 14px 10px / 11px 15px 12px 16px; transform: rotate(0.18deg); }

.choice:nth-child(4) {
 border-radius: 11px 15px 12px 16px / 16px 12px 15px 11px; transform: rotate(-0.2deg); }


.choice:not(:disabled):active {
 transform: translate(2px, 2px) rotate(0); }

.choice:focus-visible,
.play-again:focus-visible {
 outline: 3px dashed var(--ink); outline-offset: 4px; }

.choice:disabled {
 cursor: default; }


.choice--correct {
 background-color: var(--correct); color: #fffdf5; }

.choice--incorrect {
 background-color: var(--incorrect); color: #fffdf5; text-decoration: line-through 3px; }

.choice--muted {
 background-color: rgba(255, 253, 245, 0.38); color: rgba(23, 23, 20, 0.5); }

.choice__label {
 min-width: 0; overflow-wrap: anywhere; }


.choice__mark {

  display: grid;
  width: 22px;
  height: 22px;
  place-items: center;
  border: 2px solid currentColor;
  border-radius: 50%;
  font-family: var(--font-display);
  font-size: 0.9rem;
  line-height: 1;
  transform: rotate(-5deg);
}


.result-screen {

  display: grid;
  width: 100%;
  height: 100%;
  place-items: center;
  container-type: size;
}


.result-card {

  display: grid;
  min-height: min(620px, 88cqh);
  place-items: center;
  align-content: center;
  gap: clamp(12px, 2cqh, 18px);
  padding: clamp(28px, 6cqi, 46px) clamp(22px, 5cqi, 34px);
  text-align: center;
  animation: paper-enter 360ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
}


.result-kicker {
 position: relative; padding-bottom: 8px; border-bottom: 2px solid transparent; font-size: clamp(0.7rem, 2.7cqi, 0.9rem); font-weight: 600; letter-spacing: 0.08em; }

.result-kicker::after {
 position: absolute; right: 0; bottom: 0; left: 0; height: 8px; background: var(--line-hand) center / 100% 100% no-repeat; content: ""; }

.result-card h1 {

  max-width: 100%;
  margin: 0;
  font-family: var(--font-display);
  font-size: clamp(2.1rem, min(9cqi, 6cqh), 3.4rem);
  font-weight: 600;
  letter-spacing: 0.01em;
  line-height: 0.98;
  overflow-wrap: normal;
  text-shadow: 0.4px 0.45px 0 rgba(23, 23, 20, 0.2);
}

.result-score {
 position: relative; min-width: min(100%, 290px); padding: 4px 16px; font-family: var(--font-display); font-size: clamp(4.3rem, 18cqi, 6.5rem); letter-spacing: 0.04em; line-height: 1; }

.result-score::before,
.result-score::after {
 display: none; }

.result-score span {
 color: var(--muted-ink); font-size: 0.42em; }


.play-again {

  position: relative;
  width: auto;
  min-width: 154px;
  min-height: 48px;
  margin-bottom: clamp(14px, 2.4cqh, 20px);
  padding: 10px 22px;
  border: 0;
  border-radius: 17px 13px 18px 14px / 14px 18px 13px 17px;
  background-color: var(--ink);
  background-image: var(--paper-grain), var(--paper-fibers);
  background-size: 160px 160px, 220px 210px;
  color: var(--paper-white);
  box-shadow: 5px 5px 0 var(--paper-blue);
  cursor: pointer;
  font-family: var(--font-display);
  font-size: clamp(1rem, 4cqi, 1.25rem);
  letter-spacing: 0.06em;
  transition: transform 90ms ease, box-shadow 90ms ease;
}


.play-again::before {

  position: absolute;
  inset: 0;
  background: var(--frame-choice) center / 100% 100% no-repeat;
  content: "";
  opacity: 0.45;
  pointer-events: none;
}


.play-again:active {
 transform: translate(3px, 3px); box-shadow: 2px 2px 0 var(--paper-blue); }


/* Centered sticky-note stack */
:root {

  --frame-choice-bold: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M3.4 8 C19 4.8 34 6.2 49 5.4 C66 4.5 82 6 97 6.8 C97.7 34 96.6 62 97.2 92 C79 95.2 64 93.5 49 94.3 C31 95.6 17 93.6 3.1 94 C2.4 65 3.8 38 3.4 8 Z' fill='none' stroke='%23171714' stroke-width='2.6' vector-effect='non-scaling-stroke' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  --fill-choice: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Cpath d='M3.4 8 C19 4.8 34 6.2 49 5.4 C66 4.5 82 6 97 6.8 C97.7 34 96.6 62 97.2 92 C79 95.2 64 93.5 49 94.3 C31 95.6 17 93.6 3.1 94 C2.4 65 3.8 38 3.4 8 Z' fill='%23000'/%3E%3C/svg%3E");
}


#game-root {

  padding:
    var(--safe-top)
    max(25px, env(safe-area-inset-right, 0px))
    var(--safe-bottom)
    max(25px, env(safe-area-inset-left, 0px));
}


#game-root::before,
#game-root::after,
.game-screen::before,
.game-screen::after {
 display: none; }


.game-screen {

  position: relative;
  display: grid;
  width: min(100%, 650px);
  height: 100%;
  max-height: none;
  grid-template-rows: 1fr;
  place-items: center;
  padding: 0;
  background: transparent;
  container-type: size;
  animation: none;
}


.status-bar {

  position: absolute;
  z-index: 20;
  top: 0;
  right: 0;
  left: 0;
  display: grid;
  grid-template-columns: 1fr 1fr;
  align-items: center;
  padding: 1px 4px 0;
  color: var(--ink);
  font-size: var(--font-ui-size);
  letter-spacing: 0.01em;
  pointer-events: none;
}


.status-bar .score-box {

  justify-self: start;
  -webkit-text-stroke: 0.35px currentColor;
  paint-order: stroke fill;
}


.status-bar .timer-box {

  justify-self: end;
  -webkit-text-stroke: 0.35px currentColor;
  paint-order: stroke fill;
}


.status-bar .timer-box--paused {

  color: var(--ink);
}


.start-hint {

  position: absolute;
  z-index: 10;
  top: max(42px, calc(50% - min(48cqi, 35cqh, 260px) - clamp(26px, 4.5cqh, 42px) - 12px));
  left: 50%;
  width: min(90%, 360px);
  color: rgba(23, 23, 20, 0.64);
  font-family: var(--font-display);
  font-size: calc(var(--font-ui-size) * 0.8);
  font-weight: 600;
  letter-spacing: 0.035em;
  line-height: 1.1;
  text-align: center;
  text-wrap: balance;
  pointer-events: none;
  transform: translateX(-50%) rotate(-0.35deg);
  -webkit-text-stroke: 0.34px currentColor;
  paint-order: stroke fill;
}


.sticky-stage {

  position: relative;
  isolation: isolate;
  width: min(96cqi, 70cqh, 520px);
  aspect-ratio: 1;
  place-self: center;
  perspective: 1100px;
}


.sticky-layer,
.sticky-note {

  position: absolute;
  inset: 0;
  border: 0;
  border-radius: 10px 7px 11px 8px / 8px 11px 7px 10px;
  background-image:
    linear-gradient(118deg, rgba(255, 255, 255, 0.2), transparent 38%, rgba(65, 52, 14, 0.06)),
    var(--paper-grain),
    var(--paper-fibers);
  background-size: 100% 100%, 160px 160px, 220px 210px;
  background-blend-mode: soft-light, multiply, multiply;
  box-shadow:
    0 18px 24px rgba(23, 23, 20, 0.16),
    0 3px 4px rgba(23, 23, 20, 0.1),
    inset 0 1px rgba(255, 255, 255, 0.32);
  transform: translate3d(var(--note-x), var(--note-y), 0) rotate(var(--note-rotation));
  transform-origin: center;
}


.sticky-layer {

  pointer-events: none;
  contain: paint;
}


.sticky-layer--far {
 z-index: 1; }

.sticky-layer--near {
 z-index: 2; }

.sticky-note {
 z-index: 3; }


.sticky-layer--yellow,
.sticky-note--yellow {
 background-color: var(--paper); }


.sticky-layer--green,
.sticky-note--green {
 background-color: var(--paper-green); }


.sticky-layer--purple,
.sticky-note--purple {
 background-color: var(--paper-purple); }


.sticky-note {

  display: grid;
  min-width: 0;
  min-height: 0;
  grid-template-rows: auto auto minmax(0, 1fr) auto;
  gap: clamp(7px, 1.2cqh, 11px);
  overflow: hidden;
  padding: clamp(17px, 4.8cqi, 25px);
  animation: sticky-enter 260ms cubic-bezier(0.25, 1, 0.5, 1) both;
}


.sticky-note::before {

  position: absolute;
  z-index: -1;
  top: 0;
  right: 0;
  left: 0;
  height: 18%;
  background: linear-gradient(to bottom, rgba(255, 255, 255, 0.2), transparent 72%);
  content: "";
  pointer-events: none;
}


.sticky-note::after {

  position: absolute;
  right: 0;
  bottom: 0;
  width: clamp(32px, 10cqi, 54px);
  aspect-ratio: 1;
  background: linear-gradient(135deg, transparent 0 48%, rgba(255, 255, 255, 0.5) 51%, rgba(23, 23, 20, 0.09) 100%);
  clip-path: polygon(100% 0, 100% 100%, 0 100%);
  content: "";
  opacity: 0.44;
  pointer-events: none;
  transform: translate(30%, 30%) scale(0.72);
  transform-origin: 100% 100%;
}


.sticky-note__head {

  position: relative;
  z-index: 1;
  display: grid;
  min-width: 0;
  grid-template-columns: 1fr auto 1fr;
  align-items: baseline;
  gap: 8px;
}


.question-copy {

  grid-row: 2;
  max-width: 31ch;
  margin: 0 auto;
  color: var(--ink);
  font-size: var(--font-ui-size);
  font-weight: 600;
  line-height: 1.22;
  text-align: center;
  text-wrap: balance;
  overflow-wrap: anywhere;
  -webkit-text-stroke: 0.28px currentColor;
  paint-order: stroke fill;
}


.sticky-note__head .question-count {

  justify-self: start;
  padding-top: 0;
  font-size: calc(var(--font-ui-size) * 0.8);
  font-weight: 600;
  letter-spacing: 0.02em;
  -webkit-text-stroke: 0.32px currentColor;
  paint-order: stroke fill;
}


.sticky-note__head h1 {

  grid-column: 2;
  max-width: none;
  margin: 0;
  font-family: var(--font-display);
  font-size: clamp(28px, min(7vw, 4.8vh), 38px);
  font-weight: 600;
  letter-spacing: 0.005em;
  line-height: 1.02;
  text-align: center;
  white-space: nowrap;
  -webkit-text-stroke: 0.48px currentColor;
  paint-order: stroke fill;
}


.sticky-note .question-card {

  grid-row: 3;
  display: grid;
  min-height: 0;
  grid-template-rows: minmax(0, 1fr) minmax(30px, auto);
  gap: 3px;
  padding: 0;
  background: transparent;
  filter: none;
}


.sticky-note .question-card--intro {

  grid-template-rows: minmax(0, 1fr);
}


.sticky-note .question-card--intro .feedback {

  display: none;
}


.sticky-note .question-card::before,
.sticky-note .question-card::after {
 display: none; }


.sticky-note .flag-stage {

  min-height: 0;
}


.sticky-note .question-visual {

  font-size: clamp(72px, min(27cqi, 18cqh), 132px);
  filter: drop-shadow(0 5px 5px rgba(23, 23, 20, 0.12));
  transform: translateY(clamp(7px, 1.5cqh, 12px)) rotate(-0.5deg) scaleX(1.08);
}


.sticky-note .feedback {

  min-height: 30px;
  padding: 2px 6px;
  font-family: var(--font-hand);
  font-size: var(--font-ui-size);
  font-weight: 700;
  letter-spacing: 0.055em;
  line-height: 1.1;
}


.sticky-note .feedback > span {

  flex: none;
  margin-inline-end: 0.42em;
}


.sticky-note .feedback:not(:empty) {

  border-radius: 0;
  background: transparent;
  filter: none;
  transform: rotate(-0.35deg);
}


.sticky-note .feedback:not(:empty)::before {
 display: none; }


.sticky-note .choices {

  grid-row: 4;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: clamp(7px, 1.25cqh, 10px) clamp(7px, 1.8cqi, 11px);
}


.sticky-note .choice {

  --choice-feedback-fill: color-mix(in srgb, var(--paper-white) 96%, transparent);
  min-height: clamp(48px, 7.5cqh, 60px);
  padding: 7px 10px;
  border-radius: 12px 9px 13px 10px / 9px 13px 8px 12px;
  background-color: transparent;
  background-image: none;
  box-shadow: none;
  color: var(--ink);
  filter: none;
  font-family: var(--font-options);
  font-size: clamp(0.85rem, 3.1cqi, 1rem);
  font-weight: 600;
  letter-spacing: 0.025em;
  line-height: 1.15;
  text-shadow: none;
}


.sticky-note .choice__mark {
 font-family: var(--font-options); }


.sticky-note .choice::before {

  z-index: 2;
  background: var(--frame-choice-bold) center / 100% 100% no-repeat;
}


.sticky-note .choice__label,
.sticky-note .choice__mark {

  position: relative;
  z-index: 3;
}


.sticky-note .choice:nth-child(1) {
 transform: rotate(-0.35deg); }

.sticky-note .choice:nth-child(2) {
 transform: rotate(0.28deg); }

.sticky-note .choice:nth-child(3) {
 transform: rotate(0.24deg); }

.sticky-note .choice:nth-child(4) {
 transform: rotate(-0.3deg); }


.sticky-note .choice--correct {

  --choice-feedback-fill: var(--correct);
  background-color: transparent;
  color: var(--paper-white);
}


.sticky-note .choice--incorrect {

  --choice-feedback-fill: var(--incorrect);
  background-color: transparent;
  color: var(--paper-white);
  text-decoration: none;
}


.sticky-note .choice::after {

  position: absolute;
  z-index: 1;
  inset: 0;
  background-color: var(--choice-feedback-fill);
  content: "";
  pointer-events: none;
  -webkit-mask: var(--fill-choice) center / 100% 100% no-repeat;
  mask: var(--fill-choice) center / 100% 100% no-repeat;
}


.sticky-note .choice--muted {
 --choice-feedback-fill: color-mix(in srgb, var(--paper-white) 76%, transparent); background-color: transparent; color: rgba(23, 23, 20, 0.42); }


.sticky-note--leaving {

  pointer-events: none;
  will-change: transform, opacity;
  animation: peel-note 440ms 470ms cubic-bezier(0.4, 0, 0.2, 1) forwards;
}


.sticky-note--leaving::after {

  animation: peel-corner 440ms 470ms cubic-bezier(0.4, 0, 0.2, 1) forwards;
}


.result-card {

  width: min(86cqi, 66cqh, 500px);
  min-height: min(86cqi, 66cqh, 500px);
  aspect-ratio: auto;
  border-radius: 10px 7px 11px 8px / 8px 11px 7px 10px;
  background-color: var(--paper);
  background-image:
    linear-gradient(118deg, rgba(255, 255, 255, 0.2), transparent 38%, rgba(65, 52, 14, 0.06)),
    var(--paper-grain),
    var(--paper-fibers);
  background-size: 100% 100%, 160px 160px, 220px 210px;
  background-blend-mode: soft-light, multiply, multiply;
  box-shadow: 0 18px 24px rgba(23, 23, 20, 0.16);
  transform: rotate(-0.4deg);
}


.result-card::before,
.result-card::after {
 display: none; }


/* Shared viewport-based size keeps HUD, note and guidance text identical. */
.result-kicker {
 font-size: var(--font-ui-size); }

.result-card h1 {
 font-size: clamp(38px, min(10vw, 6.6vh), 56px); }

.result-score {
 font-size: clamp(80px, min(22vw, 14vh), 120px); }

.play-again {
 font-size: var(--font-ui-size); }


@keyframes sticky-enter {

  from {

    opacity: 0.72;
    transform: translate3d(var(--note-x), calc(var(--note-y) + 10px), 0) rotate(var(--note-rotation)) scale(0.985);
  }

  to {

    opacity: 1;
    transform: translate3d(var(--note-x), var(--note-y), 0) rotate(var(--note-rotation)) scale(1);
  }

}


@keyframes peel-note {

  0% {

    opacity: 1;
    transform: translate3d(var(--note-x), var(--note-y), 0) rotate(var(--note-rotation)) rotateY(0) scale(1);
  }

  24% {

    opacity: 1;
    transform: translate3d(calc(var(--note-x) + 10px), calc(var(--note-y) - 5px), 28px) rotate(calc(var(--note-rotation) + 1.4deg)) rotateY(-7deg) scale(1.01);
  }

  100% {

    opacity: 0;
    transform: translate3d(calc(var(--note-x) + 112%), calc(var(--note-y) - 20%), 60px) rotate(calc(var(--note-rotation) + 15deg)) rotateY(-30deg) scale(0.97);
  }

}


@keyframes peel-corner {

  0% {
 opacity: 0.44; transform: translate(30%, 30%) scale(0.72); }

  35% {
 opacity: 0.92; transform: translate(6%, 6%) scale(1.12) rotate(-7deg); }

  100% {
 opacity: 0.12; transform: translate(-18%, -18%) scale(1.5) rotate(-14deg); }

}


@keyframes paper-enter {

  from {
 opacity: 0; transform: translateY(18px) rotate(0.8deg); }

  to {
 opacity: 1; transform: translateY(0) rotate(0); }

}


@keyframes subject-in {

  from {
 opacity: 0; transform: translateY(12px) rotate(-4deg) scale(0.88, 0.82); }

  to {
 opacity: 1; transform: translateY(0) rotate(-1.5deg) scale(1.13, 1); }

}


@keyframes stamp-in {

  from {
 opacity: 0; transform: rotate(-3deg) scale(1.14); }

  to {
 opacity: 1; transform: rotate(-0.7deg) scale(1); }

}


@media (max-width: 390px) {

  #game-root {
 padding-inline: max(25px, env(safe-area-inset-left, 0px)); }

  .game-screen {
 padding-inline: 0; }

  .paper-head h1 {
 font-size: clamp(1.85rem, 9cqi, 2.6rem); }

  .choice {
 padding-inline: 8px; }

}


@media (max-height: 690px) {

  #game-root {
 padding-block: var(--safe-top) var(--safe-bottom); }

  .game-screen {
 gap: 0; padding-block: 0; }

  .paper-head {
 padding-bottom: 6px; }

  .paper-head h1 {
 font-size: clamp(1.75rem, min(7.5cqi, 5cqh), 2.4rem); }

  .question-card {
 min-height: 88px; padding-block: 5px; }

  .sticky-note .question-card {
 min-height: 0; padding: 0; }

  .question-visual {
 font-size: clamp(64px, min(27cqi, 16cqh), 116px); }

  .choice {
 min-height: 48px; padding-block: 7px; }

}


@media (prefers-reduced-motion: reduce) {

  *,
  *::before,
  *::after {

    animation-duration: 1ms !important;
    animation-delay: 0ms !important;
    transition-duration: 1ms !important;
  }


  .sticky-note--leaving {

    opacity: 1 !important;
    transform: translate3d(var(--note-x), var(--note-y), 0) rotate(var(--note-rotation)) !important;
  }

}



    html, body, #game-root {
 width: 100%; height: 100%; margin: 0; overflow: hidden; }

    body {
 -webkit-tap-highlight-color: transparent; }

  `;
const sceneMarkup = `<div id="game-root"></div>`;
const labelKeys = {
  "World Flag Quiz": "GAME_TITLE"
};
function applyGameLabels(surface, textSettings) {
  const lookup = value => textSettings[labelKeys[value]] ?? value;
  for (const item of surface.querySelectorAll('*')) {
    for (const attr of ['aria-label', 'alt', 'title', 'placeholder']) {
      if (item.hasAttribute(attr)) item.setAttribute(attr, lookup(item.getAttribute(attr)));
    }
    for (const child of item.childNodes) {
      if (child.nodeType === Node.TEXT_NODE && labelKeys[child.data.trim()]) child.data = lookup(child.data.trim());
    }
  }
}
async function mountGameScene(surface, config) {
  const textSettings = Object.fromEntries((config.texts || []).map(item => [item.id, item.value]));
  for (const [key, value] of Object.entries({
    "lang": "en"
  })) document.documentElement.setAttribute(key, value);
  for (const [key, value] of Object.entries({})) document.body.setAttribute(key, value);
  document.title = textSettings.GAME_TITLE || "World Flag Quiz";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);

  // ./quiz-core.js
  (function install_quiz_core_js() {
    const unusedExports = {};
    (function exposeQuizCore(root, factory) {
      const api = factory();
      if ('undefined' === 'object' && unusedExports.value) unusedExports.value = api;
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
        const count = Number(options.count) || Object.values(mix).reduce((sum, value) => sum + value, 0);
        const previousIds = new Set(options.previousIds || []);
        const selected = [];
        Object.entries(mix).forEach(([difficulty, requested]) => {
          const candidates = questions.filter(question => question.difficulty === difficulty);
          const fresh = candidates.filter(question => !previousIds.has(question.id));
          const pool = fresh.length >= requested ? fresh : candidates;
          if (pool.length < requested) {
            throw new Error(`Not enough ${difficulty} questions to create a round.`);
          }
          selected.push(...shuffle(pool, random).slice(0, requested));
        });
        if (selected.length !== count) {
          throw new Error(`Difficulty mix must add up to ${count} questions.`);
        }
        return shuffle(selected, random).map(question => ({
          ...question,
          displayChoices: shuffle(question.choices, random)
        }));
      }
      function getEvaluation(score, total, labels) {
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
  })();

  // ./quiz-data.js
  (function install_quiz_data_js() {
    /*
     * 可替换区域总入口 / EDITABLE QUIZ CONTENT
     * 换主题主要改本文件，不改 bundle.js / bundle.css。
     * ① config：标题、引导、反馈、结算文案
     * ② theme：背景、三张便利贴、选项底色
     * ③ mix：每局难度配比（总和保持 10）
     * ④ questions：问题、emoji、正确答案、四个选项
     * 平台覆盖规则与示例见 TEMPLATE_STRUCTURE.md。
     *
     * Safe replacement areas:
     *   1. config: topic-specific copy defaults
     *   2. theme: fallback colors (game.config.json can override them)
     *   3. mix: difficulty balance for each 10-question round
     *   4. questions: prompt, visual, answer and four choices
     *
     * Do not rename the object or the required question fields.
     */
    window.QUIZ_PACK = {
      id: 'world-flags',
      // AREA 1 — Topic copy defaults
      config: {
        GAME_TITLE: 'WORLD FLAG QUIZ',
        QUESTION_PROMPT: '',
        TXT_START_HINT: 'TAP AN ANSWER TO BEGIN',
        TXT_SCORE: 'SCORE',
        MSG_CORRECT: 'CORRECT',
        MSG_INCORRECT: 'ANSWER:',
        BTN_PLAY_AGAIN: 'TRY AGAIN',
        EVAL_PERFECT: 'FLAG EXPERT',
        EVAL_GREAT: 'SHARP EYES',
        EVAL_GOOD: 'KEEP EXPLORING',
        RESULT_KICKER: 'RESULT',
        ROUND_QUESTIONS: 10
      },
      // AREA 2 — Visual color defaults
      theme: {
        background: '#f4efe5',
        cardPrimary: '#f4d942',
        cardSecondary: '#61c98a',
        cardTertiary: '#c38be8',
        option: '#fffdf5',
        text: '#171714',
        accent: '#3d79cf',
        correct: '#0b6f3c',
        incorrect: '#b92f29'
      },
      // AREA 3 — Round composition
      mix: {
        easy: 4,
        medium: 4,
        hard: 2
      },
      /*
       * AREA 4 — Replaceable questions and answers
       * Required: id, difficulty, visual, visualLabel, answer, choices.
       * Optional: prompt. If omitted, the shared QUESTION_PROMPT is used.
       * The answer must exactly match one item in choices.
       */
      questions: [{
        id: 'jp',
        difficulty: 'easy',
        visual: '🇯🇵',
        visualLabel: 'Flag of Japan',
        answer: 'Japan',
        choices: ['Japan', 'Bangladesh', 'Palau', 'South Korea']
      }, {
        id: 'cn',
        difficulty: 'easy',
        visual: '🇨🇳',
        visualLabel: 'Flag of China',
        answer: 'China',
        choices: ['China', 'Vietnam', 'Morocco', 'Turkey']
      }, {
        id: 'in',
        difficulty: 'easy',
        visual: '🇮🇳',
        visualLabel: 'Flag of India',
        answer: 'India',
        choices: ['India', 'Niger', 'Ireland', "Côte d'Ivoire"]
      }, {
        id: 'kr',
        difficulty: 'easy',
        visual: '🇰🇷',
        visualLabel: 'Flag of South Korea',
        answer: 'South Korea',
        choices: ['South Korea', 'Japan', 'China', 'Bangladesh']
      }, {
        id: 'gb',
        difficulty: 'easy',
        visual: '🇬🇧',
        visualLabel: 'Flag of the United Kingdom',
        answer: 'United Kingdom',
        choices: ['United Kingdom', 'Australia', 'New Zealand', 'Fiji']
      }, {
        id: 'fr',
        difficulty: 'easy',
        visual: '🇫🇷',
        visualLabel: 'Flag of France',
        answer: 'France',
        choices: ['France', 'Netherlands', 'Russia', 'Italy']
      }, {
        id: 'de',
        difficulty: 'easy',
        visual: '🇩🇪',
        visualLabel: 'Flag of Germany',
        answer: 'Germany',
        choices: ['Germany', 'Belgium', 'Spain', 'Austria']
      }, {
        id: 'it',
        difficulty: 'easy',
        visual: '🇮🇹',
        visualLabel: 'Flag of Italy',
        answer: 'Italy',
        choices: ['Italy', 'Ireland', 'Mexico', 'Hungary']
      }, {
        id: 'es',
        difficulty: 'easy',
        visual: '🇪🇸',
        visualLabel: 'Flag of Spain',
        answer: 'Spain',
        choices: ['Spain', 'Portugal', 'Bolivia', 'Ecuador']
      }, {
        id: 'us',
        difficulty: 'easy',
        visual: '🇺🇸',
        visualLabel: 'Flag of the United States',
        answer: 'United States',
        choices: ['United States', 'Liberia', 'Malaysia', 'Chile']
      }, {
        id: 'ca',
        difficulty: 'easy',
        visual: '🇨🇦',
        visualLabel: 'Flag of Canada',
        answer: 'Canada',
        choices: ['Canada', 'Peru', 'Lebanon', 'Austria']
      }, {
        id: 'br',
        difficulty: 'easy',
        visual: '🇧🇷',
        visualLabel: 'Flag of Brazil',
        answer: 'Brazil',
        choices: ['Brazil', 'Argentina', 'Colombia', 'Portugal']
      }, {
        id: 'th',
        difficulty: 'medium',
        visual: '🇹🇭',
        visualLabel: 'Flag of Thailand',
        answer: 'Thailand',
        choices: ['Thailand', 'Costa Rica', 'North Korea', 'Netherlands']
      }, {
        id: 'vn',
        difficulty: 'medium',
        visual: '🇻🇳',
        visualLabel: 'Flag of Vietnam',
        answer: 'Vietnam',
        choices: ['Vietnam', 'China', 'Morocco', 'Somalia']
      }, {
        id: 'id',
        difficulty: 'medium',
        visual: '🇮🇩',
        visualLabel: 'Flag of Indonesia',
        answer: 'Indonesia',
        choices: ['Indonesia', 'Monaco', 'Poland', 'Singapore']
      }, {
        id: 'sg',
        difficulty: 'medium',
        visual: '🇸🇬',
        visualLabel: 'Flag of Singapore',
        answer: 'Singapore',
        choices: ['Singapore', 'Indonesia', 'Monaco', 'Turkey']
      }, {
        id: 'se',
        difficulty: 'medium',
        visual: '🇸🇪',
        visualLabel: 'Flag of Sweden',
        answer: 'Sweden',
        choices: ['Sweden', 'Finland', 'Norway', 'Denmark']
      }, {
        id: 'no',
        difficulty: 'medium',
        visual: '🇳🇴',
        visualLabel: 'Flag of Norway',
        answer: 'Norway',
        choices: ['Norway', 'Iceland', 'Denmark', 'Finland']
      }, {
        id: 'ch',
        difficulty: 'medium',
        visual: '🇨🇭',
        visualLabel: 'Flag of Switzerland',
        answer: 'Switzerland',
        choices: ['Switzerland', 'Denmark', 'Georgia', 'Tonga']
      }, {
        id: 'nl',
        difficulty: 'medium',
        visual: '🇳🇱',
        visualLabel: 'Flag of the Netherlands',
        answer: 'Netherlands',
        choices: ['Netherlands', 'France', 'Russia', 'Luxembourg']
      }, {
        id: 'za',
        difficulty: 'medium',
        visual: '🇿🇦',
        visualLabel: 'Flag of South Africa',
        answer: 'South Africa',
        choices: ['South Africa', 'Vanuatu', 'Namibia', 'Zimbabwe']
      }, {
        id: 'ma',
        difficulty: 'medium',
        visual: '🇲🇦',
        visualLabel: 'Flag of Morocco',
        answer: 'Morocco',
        choices: ['Morocco', 'Vietnam', 'Turkey', 'Tunisia']
      }, {
        id: 'au',
        difficulty: 'medium',
        visual: '🇦🇺',
        visualLabel: 'Flag of Australia',
        answer: 'Australia',
        choices: ['Australia', 'New Zealand', 'United Kingdom', 'Fiji']
      }, {
        id: 'nz',
        difficulty: 'medium',
        visual: '🇳🇿',
        visualLabel: 'Flag of New Zealand',
        answer: 'New Zealand',
        choices: ['New Zealand', 'Australia', 'Fiji', 'Tuvalu']
      }, {
        id: 'ph',
        difficulty: 'hard',
        visual: '🇵🇭',
        visualLabel: 'Flag of the Philippines',
        answer: 'Philippines',
        choices: ['Philippines', 'Czechia', 'Cuba', 'Djibouti']
      }, {
        id: 'bd',
        difficulty: 'hard',
        visual: '🇧🇩',
        visualLabel: 'Flag of Bangladesh',
        answer: 'Bangladesh',
        choices: ['Bangladesh', 'Japan', 'Palau', 'Laos']
      }, {
        id: 'ci',
        difficulty: 'hard',
        visual: '🇨🇮',
        visualLabel: "Flag of Côte d'Ivoire",
        answer: "Côte d'Ivoire",
        choices: ["Côte d'Ivoire", 'Ireland', 'Italy', 'India']
      }, {
        id: 'uy',
        difficulty: 'hard',
        visual: '🇺🇾',
        visualLabel: 'Flag of Uruguay',
        answer: 'Uruguay',
        choices: ['Uruguay', 'Argentina', 'Honduras', 'El Salvador']
      }, {
        id: 'pg',
        difficulty: 'hard',
        visual: '🇵🇬',
        visualLabel: 'Flag of Papua New Guinea',
        answer: 'Papua New Guinea',
        choices: ['Papua New Guinea', 'Kiribati', 'Vanuatu', 'Solomon Islands']
      }, {
        id: 'ki',
        difficulty: 'hard',
        visual: '🇰🇮',
        visualLabel: 'Flag of Kiribati',
        answer: 'Kiribati',
        choices: ['Kiribati', 'Fiji', 'Tuvalu', 'Palau']
      }]
    };
  })();

  // ./result-confetti.js
  (function install_result_confetti_js() {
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
        surface.append(canvas);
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
  })();

  // ./quiz-clock.js
  (function install_quiz_clock_js() {
    /* Quiz-owned timers. No global timer, audio, question or scoring changes. */
    (function (root) {
      'use strict';

      const doc = root.document;
      const timers = new Map();
      let serial = 0,
        active = true,
        away = false;
      let frame = null;
      try {
        frame = root.frameElement;
      } catch (_) {/* Cross-origin embed. */}
      const now = () => root.performance.now();
      const canRun = () => !away && !doc.hidden && !(frame && frame.inert);
      function arm(timer) {
        if (!active || !timers.has(timer.id)) return;
        timer.due = now() + timer.remaining;
        timer.native = root.setTimeout(() => {
          timer.native = null;
          // Recheck lifecycle at execution as well as in event observers.
          reconcile();
          if (!active || !timers.has(timer.id)) return;
          if (!timer.repeat) timers.delete(timer.id);
          timer.callback();
          if (timer.repeat && timers.has(timer.id)) {
            timer.remaining = timer.delay;
            arm(timer);
          }
        }, timer.remaining);
      }
      function reconcile() {
        const next = canRun();
        if (next === active) return;
        active = next;
        doc.documentElement.dataset.quizPaused = String(!active);
        for (const timer of timers.values()) {
          if (!active) {
            timer.remaining = Math.max(0, timer.due - now());
            if (timer.native !== null) root.clearTimeout(timer.native);
            timer.native = null;
          } else arm(timer);
        }
      }
      function schedule(callback, delay, repeat) {
        reconcile();
        const ms = Math.max(0, Number(delay) || 0);
        const timer = {
          id: ++serial,
          callback,
          delay: ms,
          remaining: ms,
          repeat,
          native: null,
          due: now() + ms
        };
        timers.set(timer.id, timer);
        arm(timer);
        return timer.id;
      }
      function clear(id) {
        const timer = timers.get(id);
        if (!timer) return;
        if (timer.native !== null) root.clearTimeout(timer.native);
        timers.delete(id);
      }
      Object.defineProperty(root, 'QuizClock', {
        value: Object.freeze({
          setTimeout: (fn, ms) => schedule(fn, ms, false),
          setInterval: (fn, ms) => schedule(fn, ms, true),
          clearTimeout: clear,
          clearInterval: clear
        })
      });
      // The current same-origin Feed marks its iframe inert. This semantic DOM
      // property is independent of the host's manual sound toggle. Standalone
      // play needs no host file and follows the browser's visibility lifecycle.
      if (frame) new root.MutationObserver(reconcile).observe(frame, {
        attributes: true,
        attributeFilter: ['inert']
      });
      doc.addEventListener('visibilitychange', reconcile);
      root.addEventListener('pagehide', () => {
        away = true;
        reconcile();
      });
      root.addEventListener('pageshow', () => {
        away = false;
        reconcile();
      });
      const style = doc.createElement('style');
      style.textContent = '[data-quiz-paused="true"] #root *, ' + '[data-quiz-paused="true"] #root *::before, ' + '[data-quiz-paused="true"] #root *::after {animation-play-state:paused!important}';
      doc.head.appendChild(style);
      reconcile();
    })(window);
  })();
  ReactDOM.createRoot(document.getElementById("game-root")).render(<App />);

  // ./quiz-standby.js
  (function install_quiz_standby_js() {
    /* Presentation only: preserve the real quiz, score, timer and answer state. */
    (() => {
      'use strict';

      const q = new URLSearchParams(location.search),
        session = q.get('psession');
      let hosted = false,
        frame = null;
      try {
        frame = window.frameElement;
        hosted = parent !== window && new URL(document.referrer).origin === location.origin && q.getAll('phost').length === 1 && q.get('phost') === '1' && q.getAll('psession').length === 1 && /^[a-f0-9]{32}$/.test(session || '');
      } catch {}
      let requested = false,
        active = false,
        ready = false,
        overlay = null;
      const waiting = () => hosted ? !requested || !active : !!frame?.inert;
      const send = type => parent.postMessage({
        channel: 'playable-host',
        version: 1,
        session,
        type,
        capabilities: ['activity-v1'],
        phase: waiting() ? 'idle' : 'playing'
      }, location.origin);
      function reconcile() {
        const root = document.getElementById('game-root'),
          source = root?.querySelector('.sticky-stage');
        if (!source) return;
        if (!overlay) {
          overlay = document.createElement('section');
          overlay.id = 'quiz-standby';
          overlay.setAttribute('aria-label', document.documentElement.lang === 'it' ? 'Flag quiz preview' : 'Flag quiz preview');
          const card = source.cloneNode(true);
          card.querySelectorAll('.feedback,.question-copy').forEach(e => e.remove());
          card.querySelectorAll('[id]').forEach(e => e.removeAttribute('id'));
          card.querySelectorAll('button').forEach(e => {
            e.tabIndex = -1;
            e.setAttribute('aria-hidden', 'true');
          });
          card.querySelector('.question-card')?.classList.remove('question-card--intro');
          overlay.append(card);
          surface.append(overlay);
        }
        const idle = waiting();
        overlay.hidden = !idle;
        root.style.visibility = idle ? 'hidden' : '';
        root.inert = idle;
        document.documentElement.dataset.quizStandby = String(idle);
        if (!ready) {
          ready = true;
          if (hosted) send('ready');
        }
      }
      const style = document.createElement('style');
      style.textContent = `#quiz-standby{position:absolute;inset:0;display:grid;place-items:center;pointer-events:none;overflow:hidden}#quiz-standby[hidden]{display:none}#quiz-standby .sticky-stage{width:min(calc(100vw - 60px),70vh,520px);height:auto;aspect-ratio:1;transform:translateY(-16px);animation:quiz-paper-idle 4.2s ease-in-out infinite}#quiz-standby .question-card{transform:none!important;opacity:1!important;animation:none!important}#quiz-standby .question-visual{opacity:1!important;transform:none!important;animation:none!important}@keyframes quiz-paper-idle{0%,100%{transform:translateY(-16px) rotate(-2deg)}50%{transform:translateY(-23px) rotate(2deg)}}@media(prefers-reduced-motion:reduce){#quiz-standby .sticky-stage{animation:none}}`;
      document.head.append(style);
      new MutationObserver(reconcile).observe(document.getElementById('game-root'), {
        childList: true,
        subtree: true
      });
      if (frame) new MutationObserver(reconcile).observe(frame, {
        attributes: true,
        attributeFilter: ['inert']
      });
      addEventListener('message', e => {
        const m = e.data;
        if (!hosted || e.source !== parent || e.origin !== location.origin || m?.channel !== 'playable-host' || m.version !== 1 || m.session !== session) return;
        if (m.type === 'activity' && typeof m.active === 'boolean') {
          active = m.active;
          reconcile();
        }
        if (m.type === 'init') {
          reconcile();
          if (ready) send('ready');
        }
        if (m.type === 'start' && ['tap-to-play', 'original-view'].includes(m.reason)) {
          requested = true;
          active = true;
          reconcile();
          if (ready) send('started');
        }
      });
      reconcile();
    })();
  })();
}
function GameScene() {
  const surface = React.useRef(null);
  React.useLayoutEffect(() => {
    let active = true;
    fetch('./game.config.json', {
      cache: 'no-store'
    }).then(response => response.json()).then(config => {
      if (active) return mountGameScene(surface.current, config);
    }).catch(error => {
      if (!active) return;
      console.error(error);
      surface.current.textContent = "Could not load the game.";
    });
    return () => {
      active = false;
    };
  }, []);
  return <div className="game-scene-root" ref={surface} style={{
    display: "contents"
  }} />;
}
ReactDOM.createRoot(document.getElementById('root')).render(<GameScene />);
