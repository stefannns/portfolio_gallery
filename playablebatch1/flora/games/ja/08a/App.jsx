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

function readConfigValues(t) {
  let e = {};
  (t.tweaks || []).forEach(r => {
    e[r.id] = r.value;
  });
  (t.texts || []).forEach(r => {
    e[r.id] = r.value;
  });
  (t.images || []).forEach(r => {
    e[r.id] = r.path;
  });
  (t.mentions || []).forEach(r => {
    e[r.id] = r.path != null && r.path !== "" ? r.path : r.value;
  });
  (t.motions || []).forEach(r => {
    !r || !r.id || (r.base_path != null && r.base_path !== "" && (e[r.id] = r.base_path, e[r.id + "_BASE"] = r.base_path), r.frame_count != null && (e[r.id + "_COUNT"] = r.frame_count));
  });
  return e;
}
function SoulColorAura({
  primary,
  secondary,
  image,
  className = ""
}) {
  return <div className={`aura-stage ${primary.aura} ${className}`} style={{
    "--primary": primary.primary,
    "--secondary": primary.secondary || secondary.primary,
    "--secondary-opacity": 0.22
  }}>{<img className={"aura-art aura-art-soft"} src={`./assets/aura-v10/${primary.id === "vital" ? "vital-soft" : primary.id}.webp`} alt={""} aria-hidden={"true"} />}{<img className={"aura-art"} src={`./assets/aura-v10/${primary.id}.webp`} alt={""} />}{<div className={"aura-core"} />}{<div className={"aura-secondary"} />}{<div className={"aura-texture"} />}{<img className={"silhouette"} src={image} alt={"人物のシルエット"} />}{<div className={"aura-foreground"}>{[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(index => <span className={"aura-particle"} key={index} />)}</div>}</div>;
}
function App() {
  const data = window.SoulColorData;
  let [config, setConfig] = React.useState(null);
  let [phase, setPhase] = React.useState("init");
  let [questions, setQuestions] = React.useState([]);
  let [questionIndex, setQuestionIndex] = React.useState(0);
  let [score, setScore] = React.useState(data ? data.emptyScore() : null);
  let [selected, setSelected] = React.useState(null);
  let [match, setMatch] = React.useState(null);
  let [loadingLine, setLoadingLine] = React.useState(0);
  React.useEffect(() => {
    let active = !0;
    (async () => {
      let raw = {
        tweaks: [],
        texts: [],
        images: []
      };
      try {
        const response = await fetch("./game.config.json", {
          cache: "no-store"
        });
        response.ok && (raw = await response.json());
      } catch {}
      active && (setConfig(readConfigValues(raw)), setPhase("intro"));
    })();
    return () => {
      active = !1;
    };
  }, []);
  const playTap = (note = "C5") => window.SoulColorAudio.tap(note);
  const begin = () => {
    const nextQuestions = data.generateSession();
    setQuestions(nextQuestions);
    setQuestionIndex(0);
    setScore(data.emptyScore());
    setSelected(null);
    setMatch(null);
    setLoadingLine(0);
    setPhase("quiz");
    window.SoulColorStandby.hide();
    playTap("C5");
  };
  React.useEffect(() => {
    if (!config || !data) return;
    let active = true;
    window.SoulColorStandby.configure(config);
    window.SoulColorStandby.assetsReady().then(() => {
      if (active) window.SoulColorStandby.ready(begin);
    });
    return () => {
      active = false;
    };
  }, [config]);
  React.useEffect(() => {
    document.documentElement.dataset.soulPhase = phase;
    if (phase === "loading") window.SoulColorAudio.waiting();
    if (phase === "result") window.SoulColorAudio.reveal();
  }, [phase]);
  const choose = option => {
    if (selected !== null) return;
    playTap("E5");
    setSelected(option.id);
    const nextScore = data.addEffect(score, option.effect);
    setScore(nextScore);
    setTimeout(() => {
      if (questionIndex < questions.length - 1) setQuestionIndex(current => current + 1), setSelected(null);else {
        const vector = data.personalityVector(nextScore);
        setMatch(data.matchResult(vector));
        setPhase("loading");
      }
    }, 420);
  };
  React.useEffect(() => {
    if (phase !== "loading" || !match) return;
    let current = 0;
    const cycle = setInterval(() => {
      current = (current + 1) % 3;
      setLoadingLine(current);
    }, 1200);
    const reveal = setTimeout(() => {
      clearInterval(cycle);
      setPhase("result");
    }, 4300);
    return () => {
      clearInterval(cycle);
      clearTimeout(reveal);
    };
  }, [phase, match]);
  if (!data) return <div className={"soul-shell"}>{"診断データを読み込めませんでした。"}</div>;
  if (!config) return <div className={"soul-shell"} />;
  const image = config.IMG_SILHOUETTE || "./assets/img_silhouette_flow-v3.png";
  const loadingText = [config.LOADING_1 || "あなたの答えを読み取り中…", config.LOADING_2 || "あなたらしさを探しています…", config.LOADING_3 || "心の色が見えてきました…"];
  return <main className={"soul-shell"}>{phase === "quiz" && questions[questionIndex] && <section className={"soul-screen quiz-screen"}>{<header className={"progress-block"}>{<div className={"progress-label"}>{<span>{"質問"}</span>}{<span>{questionIndex + 1}{" / "}{questions.length}</span>}</div>}{<div className={"progress-track"}>{<div className={"progress-fill"} style={{
            width: `${(questionIndex + 1) / questions.length * 100}%`
          }} />}</div>}</header>}{<div className={"question-wrap"}>{<h2 className={"question-title"}>{questions[questionIndex].text}</h2>}{<div className={"answers"}>{questions[questionIndex].options.map(option => <button className={`answer-button ${selected === option.id ? "selected" : ""}`} onClick={() => choose(option)} disabled={selected !== null} aria-pressed={selected === option.id} key={option.id}>{option.label}</button>)}</div>}</div>}</section>}{phase === "loading" && match && <section className={"soul-screen loading-screen"}>{<SoulColorAura primary={match.primary} secondary={match.secondary} image={image} className={"loading-stage"} />}{<p className={"loading-line"} key={loadingLine}>{loadingText[loadingLine]}</p>}</section>}{phase === "result" && match && <section className={"soul-screen result-screen"} style={{
      "--primary": match.primary.primary,
      "--secondary": match.secondary.primary
    }}>{<p className={"eyebrow"}>{config.RES_SUBTITLE || "あなたの心の色は"}</p>}{<h1 className={"result-title"}>{match.primary.name}</h1>}{<p className={"color-description"}>{match.primary.colorText}{" ・差し色： "}{match.secondary.name}</p>}{<SoulColorAura primary={match.primary} secondary={match.secondary} image={image} className={"result-stage"} />}{<div className={"result-panel"}>{<p className={"archetype"}>{match.primary.archetype}</p>}{<div className={"traits"}>{match.primary.traits.map(trait => <span className={"trait"} key={trait}>{trait}</span>)}</div>}{<p className={"result-copy"}>{match.primary.desc}</p>}</div>}{<button className={"primary-button retake"} onClick={begin}>{config.BTN_RETAKE || "もう一度診断する"}</button>}</section>}</main>;
}

// The scene and its styles belong to this editable game module.
const sceneStyles = `html,body,#game-root{
width:100%;height:100%;margin:0;overflow:hidden;background:#0b0d11}
#soul-standby[hidden]{
display:none!important}
html:not([data-soul-started="true"]) #soul-audio-toggle,html[data-soul-active="false"] #soul-audio-toggle{
display:none!important;pointer-events:none!important}

/* bundle.css */
@font-face {

  font-family: "Poppins";
  src: url("./assets/fonts/poppins/Poppins-Regular.woff2") format("woff2");
  font-weight: 400;
  font-display: swap;
}


@font-face {

  font-family: "Poppins";
  src: url("./assets/fonts/poppins/Poppins-Bold.woff2") format("woff2");
  font-weight: 700;
  font-display: swap;
}


:root {

  --ink: #344255;
  --muted: #718096;
  --paper: #f7f5ef;
  --panel: rgba(255, 255, 255, 0.68);
  --line: rgba(108, 124, 145, 0.16);
}


html, body, #game-root {

  width: 100%;
  height: 100%;
  margin: 0;
  overflow: hidden;
  background: var(--paper);
  color: var(--ink);
  font-family: "Poppins", "PingFang SC", system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
  -webkit-tap-highlight-color: transparent;
}


* {
 box-sizing: border-box; }

button {
 font: inherit; }


.soul-shell {

  width: 100%;
  height: 100%;
  min-width: 0;
  overflow: hidden;
  background:
    radial-gradient(circle at 20% 0%, rgba(216, 229, 235, 0.48), transparent 38%),
    radial-gradient(circle at 90% 90%, rgba(238, 226, 218, 0.44), transparent 38%),
    var(--paper);
}


.soul-screen {

  width: 100%;
  height: 100%;
  min-width: 0;
  padding: max(40px, env(safe-area-inset-top)) max(25px, env(safe-area-inset-right)) max(40px, env(safe-area-inset-bottom)) max(25px, env(safe-area-inset-left));
}


.intro-screen, .loading-screen {

  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
}


.eyebrow {

  margin: 0 0 10px;
  color: var(--muted);
  font-size: clamp(0.72rem, 2.7vw, 0.9rem);
  letter-spacing: 0.16em;
  text-transform: uppercase;
}


.intro-title, .result-title {

  max-width: 100%;
  margin: 0;
  font-size: clamp(2.1rem, 10vw, 4rem);
  line-height: 1.08;
  overflow-wrap: anywhere;
}


.tips-panel, .result-panel {

  width: min(100%, 560px);
  min-width: 0;
  margin: 28px 0 22px;
  padding: clamp(20px, 5vw, 30px);
  border: 1px solid rgba(255,255,255,.92);
  border-radius: 26px;
  background: var(--panel);
  box-shadow: 0 18px 55px rgba(67, 82, 99, 0.08);
  backdrop-filter: blur(15px);
}


.tips-panel p, .result-copy, .color-description, .archetype {

  max-width: 100%;
  margin: 0;
  overflow-wrap: anywhere;
  word-break: normal;
  hyphens: auto;
}


.tips-panel p {
 color: var(--muted); line-height: 1.7; }

.meta {
 margin-top: 18px !important; font-size: .86rem; opacity: .78; }


.primary-button {

  min-width: min(220px, 100%);
  max-width: 100%;
  min-height: 52px;
  padding: 14px 28px;
  border: 0;
  border-radius: 999px;
  background: var(--ink);
  color: #fff;
  font-weight: 700;
  cursor: pointer;
  white-space: normal;
  overflow-wrap: anywhere;
  transition: transform .18s ease, box-shadow .18s ease;
}

.primary-button:active {
 transform: scale(.97); }


.quiz-screen {
 display: flex; flex-direction: column; min-height: 0; }

.progress-block {
 flex: 0 0 auto; }

.progress-label {
 display: flex; justify-content: space-between; gap: 12px; color: var(--muted); font-size: .82rem; }

.progress-track {
 height: 3px; margin-top: 9px; overflow: hidden; border-radius: 99px; background: rgba(52,66,85,.08); }

.progress-fill {
 height: 100%; border-radius: inherit; background: #5f7086; transition: width .35s ease; }

.question-wrap {
 flex: 1; min-height: 0; display: flex; flex-direction: column; justify-content: center; padding: clamp(18px, 5vh, 42px) 0; }

.question-title {
 max-width: 760px; margin: 0 0 clamp(18px, 4vh, 30px); font-size: clamp(1.28rem, 5.6vw, 2rem); line-height: 1.35; overflow-wrap: anywhere; }

.answers {
 display: grid; gap: clamp(9px, 1.8vh, 13px); }

.answer-button {

  position: relative;
  width: 100%;
  min-width: 0;
  min-height: 54px;
  padding: 14px clamp(16px, 4vw, 22px);
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 17px;
  background: rgba(255,255,255,.76);
  color: var(--ink);
  text-align: left;
  line-height: 1.45;
  white-space: normal;
  overflow-wrap: anywhere;
  cursor: pointer;
  transition: transform .18s ease, border-color .18s ease, background .18s ease, box-shadow .18s ease;
}

.answer-button:active {
 transform: scale(.985); }

.answer-button.selected {
 border-color: rgba(91,112,137,.45); background: #f9fbfc; box-shadow: 0 0 0 4px rgba(126,151,177,.1), 0 9px 30px rgba(90,112,137,.12); }

.answer-button.selected::after {
 content: ""; position: absolute; inset: 50% auto auto 50%; width: 18px; height: 18px; border: 1px solid rgba(96,128,160,.35); border-radius: 50%; transform: translate(-50%,-50%); animation: answerRipple .45s ease-out forwards; }

@keyframes answerRipple {
 to {
 width: 160%; height: 280%; opacity: 0; }
 }


.aura-stage {
 position: relative; width: min(64vw, 260px); aspect-ratio: 2 / 3; flex: 0 1 auto; }

.aura-art {
 position: absolute; inset: -5%; width: 110%; height: 110%; object-fit: contain; z-index: 0; opacity: .82; pointer-events: none; animation: artFloat 6.5s ease-in-out infinite alternate; }

.silhouette {
 position: absolute; inset: 8% 18%; width: 64%; height: 84%; object-fit: contain; z-index: 3; mix-blend-mode: screen; opacity: .93; filter: brightness(1.08) saturate(.72) drop-shadow(0 0 13px color-mix(in srgb, var(--primary) 38%, transparent)); }

.aura-core, .aura-secondary, .aura-texture, .aura-foreground {
 position: absolute; inset: 8%; border-radius: 48%; pointer-events: none; }

.aura-core {
 z-index: 1; background: radial-gradient(circle, color-mix(in srgb, var(--primary) 62%, white) 0%, color-mix(in srgb, var(--primary) 42%, transparent) 32%, transparent 70%); filter: blur(17px); animation: auraBreathe 3.4s ease-in-out infinite; }

.aura-secondary {
 z-index: 2; inset: 4%; opacity: var(--secondary-opacity, .3); background: radial-gradient(ellipse at 65% 35%, var(--secondary), transparent 58%); filter: blur(13px); animation: auraDrift 5s ease-in-out infinite alternate; }

.aura-texture {
 z-index: 4; inset: 0; opacity: .42; mix-blend-mode: screen; }

.aura-foreground {
 z-index: 5; inset: -2%; overflow: hidden; }

.aura-particle {
 position: absolute; width: 4px; height: 4px; border-radius: 50%; background: white; box-shadow: 0 0 8px 2px var(--secondary); opacity: .7; animation: particleFloat 3.6s ease-in-out infinite alternate; }

.aura-particle:nth-child(1){
left:24%;top:19%;animation-delay:-.4s}
.aura-particle:nth-child(2){
left:72%;top:27%;animation-delay:-1.8s}
.aura-particle:nth-child(3){
left:18%;top:47%;animation-delay:-2.4s}
.aura-particle:nth-child(4){
left:80%;top:55%;animation-delay:-.9s}
.aura-particle:nth-child(5){
left:31%;top:74%;animation-delay:-3.1s}
.aura-particle:nth-child(6){
left:67%;top:82%;animation-delay:-1.3s}

.aura-stage.ripple .aura-texture {
 background: repeating-radial-gradient(ellipse, transparent 0 17%, color-mix(in srgb, var(--primary) 32%, transparent) 18% 19%, transparent 20% 27%); animation: ripple 4s ease-out infinite; }

.aura-stage.halo .aura-texture {
 box-shadow: 0 0 40px 12px color-mix(in srgb, var(--primary) 48%, transparent), inset 0 0 34px color-mix(in srgb, var(--secondary) 40%, transparent); animation: auraBreathe 4.4s ease-in-out infinite; }

.aura-stage.rays .aura-texture {
 background: repeating-conic-gradient(from 0deg, color-mix(in srgb, var(--primary) 35%, transparent) 0 3deg, transparent 4deg 17deg); mask-image: radial-gradient(circle, transparent 0 22%, #000 55%, transparent 75%); animation: slowSpin 18s linear infinite; }

.aura-stage.veil .aura-texture {
 background: linear-gradient(100deg, transparent 12%, color-mix(in srgb, var(--secondary) 44%, transparent) 38%, transparent 56%, color-mix(in srgb, var(--primary) 35%, transparent) 78%, transparent); filter: blur(9px); animation: veil 6s ease-in-out infinite alternate; }

.aura-stage.iridescent .aura-texture {
 background: conic-gradient(from 40deg, transparent, #dff6f0, #f3dff4, #dcecff, transparent); filter: blur(14px); mix-blend-mode: multiply; animation: slowSpin 15s linear infinite; }

.aura-stage.mist .aura-texture {
 background: radial-gradient(circle at 30% 38%, var(--secondary), transparent 26%), radial-gradient(circle at 68% 62%, var(--primary), transparent 34%); filter: blur(20px); animation: auraDrift 6s ease-in-out infinite alternate; }

.aura-stage.pulse .aura-texture {
 border: 2px solid color-mix(in srgb, var(--primary) 55%, transparent); box-shadow: 0 0 22px var(--primary), inset 0 0 28px var(--secondary); animation: pulseCore 1.55s ease-in-out infinite; }

.aura-stage.orbs .aura-texture {
 background: radial-gradient(circle at 25% 25%, var(--secondary) 0 4%, transparent 5%), radial-gradient(circle at 75% 35%, var(--primary) 0 5%, transparent 6%), radial-gradient(circle at 35% 78%, #fff 0 3%, transparent 4%), radial-gradient(circle at 72% 72%, var(--secondary) 0 3%, transparent 4%); animation: orbs 4.8s ease-in-out infinite alternate; }

@keyframes auraBreathe {
 0%,100%{
 transform: scale(.92); opacity:.58 }
 50%{
 transform: scale(1.08); opacity:.86 }
 }

@keyframes artFloat {
 from{
 transform:translateY(1.5%) scale(.98);opacity:.72 }
 to{
 transform:translateY(-1.5%) scale(1.025);opacity:.9 }
 }

@keyframes particleFloat {
 from{
 transform:translateY(10px) scale(.7);opacity:.25 }
 to{
 transform:translateY(-10px) scale(1.25);opacity:.85 }
 }

@keyframes auraDrift {
 from{
 transform: translate(-3%,2%) scale(.96) }
 to{
 transform: translate(4%,-3%) scale(1.05) }
 }

@keyframes ripple {
 from{
 transform: scale(.78); opacity:.85 }
 to{
 transform: scale(1.1); opacity:.2 }
 }

@keyframes slowSpin {
 to{
 transform: rotate(360deg) }
 }

@keyframes veil {
 from{
 transform: translateX(-7%) skewX(-4deg) }
 to{
 transform: translateX(7%) skewX(4deg) }
 }

@keyframes pulseCore {
 0%,100%{
 transform:scale(.9); opacity:.48 }
 45%{
 transform:scale(1.08); opacity:.88 }
 }

@keyframes orbs {
 from{
 transform:translateY(4%) scale(.96) }
 to{
 transform:translateY(-5%) scale(1.04) }
 }


.loading-screen {
 gap: clamp(18px, 4vh, 30px); }

.loading-stage {
 --primary: #dfe9eb; --secondary: #f5f7fa; --secondary-opacity: .16; opacity: .75; animation: loadingReveal 3s ease-in-out forwards; }

.loading-line {
 min-height: 1.8em; max-width: 100%; margin: 0; color: var(--muted); text-align: center; overflow-wrap: anywhere; animation: textFade 1s ease both; }

@keyframes loadingReveal {
 0%{
 opacity:.24 }
 70%{
 opacity:.78 }
 100%{
 opacity:1 }
 }

@keyframes textFade {
 from{
 opacity:0; transform:translateY(6px) }
 to{
 opacity:1; transform:none }
 }


.result-screen {
 overflow: hidden; display: grid; grid-template-rows: auto auto auto minmax(150px, 1fr) auto auto; align-items: center; justify-items: center; gap: clamp(3px, .85vh, 7px); text-align: center; }

.result-screen > .eyebrow {
 margin: 0; }

.result-title {
 color: var(--primary); text-shadow: 0 0 28px color-mix(in srgb, var(--primary) 48%, transparent); }

.color-description {
 margin-top: 7px; color: var(--muted); font-size: clamp(.82rem, 3.4vw, 1rem); }

.result-stage {
 width: min(58vw, 250px); height: 100%; max-height: 32.5vh; margin: 0; align-self: center; }

.result-panel {
 margin: 0; padding: clamp(12px, 3.4vw, 18px); }

.archetype {
 font-size: clamp(1rem, 4vw, 1.25rem); font-weight: 700; }

.traits {
 display: flex; justify-content: center; flex-wrap: wrap; gap: 6px; margin: 8px 0 9px; }

.trait {
 max-width: 100%; padding: 5px 10px; border-radius: 99px; background: rgba(67,82,99,.055); font-size: .78rem; overflow-wrap: anywhere; }

.result-copy {
 color: #536276; line-height: 1.46; font-size: clamp(.78rem, 2.9vw, .92rem); }

.retake {
 flex: 0 0 auto; margin-top: clamp(9px, 1.4vh, 13px); background: transparent; color: var(--ink); border: 1px solid rgba(52,66,85,.45); }


@media (max-height: 680px) {

  .soul-screen {
 padding-top: max(28px, env(safe-area-inset-top)); padding-bottom: max(28px, env(safe-area-inset-bottom)); }

  .question-wrap {
 padding: 14px 0; }

  .question-title {
 margin-bottom: 15px; font-size: clamp(1.08rem, 4.8vw, 1.55rem); }

  .answers {
 gap: 8px; }

  .answer-button {
 min-height: 46px; padding-top: 10px; padding-bottom: 10px; font-size: .88rem; }

  .result-screen {
 gap: 3px; }

  .result-title {
 font-size: clamp(1.8rem, 8vw, 2.7rem); }

  .color-description {
 margin-top: 2px; font-size: .74rem; }

  .result-stage {
 width: min(44vw, 190px); max-height: 29.5vh; }

  .result-panel {
 padding: 10px 13px; }

  .archetype {
 font-size: .94rem; }

  .traits {
 margin: 6px 0; gap: 4px; }

  .trait {
 padding: 3px 8px; font-size: .69rem; }

  .result-copy {
 font-size: .73rem; line-height: 1.35; }

  .retake {
 min-height: 44px; padding: 10px 22px; }

}


@media (prefers-reduced-motion: reduce) {

  *, *::before, *::after {
 animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; }

}


/* Simplified reveal: only the original result art fades in; no added geometry or progress UI. */
.loading-stage::before,
.loading-stage::after {
 content: none !important; display: none !important; }

.loading-stage,
.result-stage {
 animation: originalArtFade 2.8s ease-out both; }

.loading-stage .aura-core,
.loading-stage .aura-secondary,
.loading-stage .aura-texture,
.result-stage .aura-core,
.result-stage .aura-secondary,
.result-stage .aura-texture {
 display: none !important; }

.loading-stage .aura-art {
 opacity: .82 !important; animation: artFloat 6.5s ease-in-out infinite alternate !important; }

.loading-stage .aura-foreground {
 opacity: 1 !important; animation: none !important; }

.loading-stage .silhouette {
 opacity: .96; animation: none; filter: brightness(1.15) saturate(.82) drop-shadow(0 0 16px color-mix(in srgb, var(--primary) 54%, transparent)); }

.result-stage .aura-art {
 animation: artFloat 6.5s ease-in-out infinite alternate; }

.result-stage .aura-foreground {
 animation: none; }

.result-stage .silhouette {
 animation: none; }

.result-screen > .eyebrow {
 animation-delay: 1.45s; }

.result-screen > .result-title {
 animation-delay: 1.58s; }

.result-screen > .color-description {
 animation-delay: 1.72s; }

.result-screen > .result-panel {
 animation-delay: 1.94s; }

.result-screen > .retake {
 animation-delay: 2.22s; }

@keyframes originalArtFade {

  from {
 opacity: 0; }

  to {
 opacity: 1; }

}


/* Dark spiritual edition */
:root {

  --ink: #eee9df;
  --muted: #a9adba;
  --paper: #0b0d11;
  --panel: rgba(25, 27, 33, 0.76);
  --line: rgba(237, 229, 214, 0.13);
  --serif: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, "Times New Roman", serif;
}


html, body, #game-root {

  background: #0b0d11;
  color: var(--ink);
  font-family: var(--serif);
}


.soul-shell {

  position: relative;
  isolation: isolate;
  background:
    radial-gradient(circle at 50% 8%, rgba(91, 88, 119, 0.2), transparent 36%),
    radial-gradient(circle at 12% 76%, rgba(61, 95, 94, 0.13), transparent 38%),
    radial-gradient(circle at 90% 85%, rgba(104, 69, 82, 0.12), transparent 40%),
    linear-gradient(154deg, #090b0e 0%, #15171c 50%, #0b0d11 100%);
}


.soul-shell::before,
.soul-shell::after {

  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
}


.soul-shell::before {

  opacity: .2;
  background-image:
    repeating-radial-gradient(circle at 17% 29%, rgba(255,255,255,.12) 0 1px, transparent 1px 5px),
    repeating-linear-gradient(118deg, rgba(255,255,255,.025) 0 1px, transparent 1px 7px);
  background-size: 9px 9px, 13px 13px;
  mix-blend-mode: soft-light;
}


.soul-shell::after {

  background: radial-gradient(ellipse at center, transparent 48%, rgba(0,0,0,.48) 100%);
}


.soul-screen {
 position: relative; z-index: 1; }


.intro-title,
.question-title,
.result-title,
.archetype,
.primary-button,
.answer-button,
.result-copy,
.color-description,
.tips-panel p {

  font-family: var(--serif);
}


.intro-title,
.question-title,
.result-title,
.archetype {

  font-weight: 600;
  letter-spacing: .012em;
}


.eyebrow,
.progress-label,
.meta,
.trait {

  font-family: "Poppins", "PingFang SC", system-ui, sans-serif;
}


.eyebrow {
 color: #aeb4c4; }


.tips-panel,
.result-panel {

  border-color: rgba(241, 232, 215, .13);
  background: linear-gradient(145deg, rgba(33,35,42,.8), rgba(18,20,25,.72));
  box-shadow: 0 24px 70px rgba(0,0,0,.35), inset 0 1px rgba(255,255,255,.035);
  backdrop-filter: blur(18px);
}


.tips-panel p,
.color-description,
.loading-line,
.progress-label {
 color: var(--muted); }


.primary-button {

  border: 1px solid rgba(240,232,217,.22);
  background: linear-gradient(135deg, #e5dfd5, #bdb8ba);
  color: #17191e;
  box-shadow: 0 10px 32px rgba(0,0,0,.25), 0 0 20px rgba(223,229,235,.08);
}


.progress-track {
 background: rgba(255,255,255,.09); }

.progress-fill {
 background: linear-gradient(90deg, #9b93b8, #d8d4df); box-shadow: 0 0 10px rgba(196,188,224,.38); }


.answer-button {

  border-color: rgba(239,232,219,.13);
  background: linear-gradient(145deg, rgba(31,34,41,.86), rgba(18,20,25,.82));
  color: #ebe6dc;
  box-shadow: inset 0 1px rgba(255,255,255,.025), 0 10px 28px rgba(0,0,0,.12);
}


.answer-button.selected {

  border-color: rgba(199,191,224,.55);
  background: linear-gradient(145deg, rgba(70,66,89,.88), rgba(35,37,48,.92));
  box-shadow: 0 0 0 3px rgba(174,163,213,.1), 0 12px 34px rgba(0,0,0,.24);
}


.result-title {
 text-shadow: 0 0 22px color-mix(in srgb, var(--primary) 55%, transparent), 0 0 50px color-mix(in srgb, var(--primary) 24%, transparent); }

.result-copy {
 color: #cbc7c1; }

.trait {
 background: rgba(240,234,223,.09); color: #ddd8d0; border: 1px solid rgba(240,234,223,.06); }


.retake {

  background: rgba(17,19,24,.6);
  color: #eee9df;
  border-color: rgba(237,229,214,.34);
  box-shadow: 0 9px 30px rgba(0,0,0,.22), inset 0 1px rgba(255,255,255,.035);
}


.aura-art {
 opacity: .82; filter: saturate(.66) contrast(.96); mix-blend-mode: screen; }

.silhouette {
 opacity: .96; filter: brightness(1.15) saturate(.82) drop-shadow(0 0 16px color-mix(in srgb, var(--primary) 54%, transparent)); }

.aura-particle {
 box-shadow: 0 0 10px 3px var(--secondary); }


/* V3 layered aura system: broader bases with result-specific foreground motion */
.aura-art {
 inset: -8% -17%; width: 134%; height: 116%; }

.aura-stage.ripple .aura-art {
 left: -22%; width: 144%; }

.aura-stage.halo .aura-art {
 left: -19%; width: 138%; }

.aura-stage.rays .aura-art {
 left: -20%; width: 140%; }

.aura-stage.veil .aura-art {
 left: -14%; width: 128%; }

.aura-stage.iridescent .aura-art {
 left: -21%; width: 142%; }

.aura-stage.mist .aura-art {
 left: -18%; width: 136%; }

.aura-stage.pulse .aura-art {
 left: -20%; width: 140%; }

.aura-stage.orbs .aura-art {
 left: -21%; width: 142%; }

.aura-stage.rays .aura-art,
.aura-stage.iridescent .aura-art,
.aura-stage.mist .aura-art,
.aura-stage.pulse .aura-art,
.aura-stage.orbs .aura-art {
 animation: artFloatWide 6.8s ease-in-out infinite alternate; }


.aura-core {
 opacity: .46; }

.aura-secondary {
 opacity: calc(var(--secondary-opacity, .22) * .72); }

.aura-texture {
 opacity: .24; }


.aura-stage.ripple .aura-texture {

  inset: 12% -10%;
  background: repeating-radial-gradient(ellipse, transparent 0 18%, color-mix(in srgb, var(--primary) 24%, transparent) 19% 20%, transparent 21% 30%);
  animation: ripple 5.2s ease-out infinite;
}

.aura-stage.halo .aura-texture {

  inset: 8% -5%;
  background: radial-gradient(ellipse, color-mix(in srgb, var(--secondary) 13%, transparent), transparent 66%);
  box-shadow: 0 0 34px color-mix(in srgb, var(--primary) 25%, transparent);
  animation: auraBreathe 5.6s ease-in-out infinite;
}

.aura-stage.rays .aura-texture {

  inset: 12% -6%;
  background: radial-gradient(ellipse, color-mix(in srgb, var(--secondary) 18%, transparent), transparent 67%);
  mask-image: none;
  animation: auraBreathe 5s ease-in-out infinite;
}

.aura-stage.veil .aura-texture {

  inset: 5% -4%;
  background: linear-gradient(104deg, transparent 20%, color-mix(in srgb, var(--secondary) 22%, transparent) 45%, transparent 68%);
  filter: blur(12px);
  animation: veil 7s ease-in-out infinite alternate;
}

.aura-stage.iridescent .aura-texture {

  inset: 9% -8%;
  background: radial-gradient(ellipse, transparent 42%, color-mix(in srgb, var(--secondary) 18%, transparent) 66%, transparent 78%);
  filter: blur(8px);
  mix-blend-mode: screen;
  animation: auraBreathe 6.2s ease-in-out infinite;
}

.aura-stage.mist .aura-texture {

  inset: 8% -4%;
  background: radial-gradient(circle at 28% 40%, color-mix(in srgb, var(--secondary) 18%, transparent), transparent 26%), radial-gradient(circle at 72% 60%, color-mix(in srgb, var(--primary) 16%, transparent), transparent 30%);
  filter: blur(22px);
  animation: auraDrift 7.2s ease-in-out infinite alternate;
}

.aura-stage.pulse .aura-texture {

  inset: 12% -5%;
  border: 0;
  background: radial-gradient(ellipse, color-mix(in srgb, var(--secondary) 20%, transparent), transparent 64%);
  box-shadow: none;
  animation: pulseCore 2.8s ease-in-out infinite;
}

.aura-stage.orbs .aura-texture {

  inset: 8% -8%;
  background: radial-gradient(circle at 22% 35%, color-mix(in srgb, var(--secondary) 17%, transparent), transparent 22%), radial-gradient(circle at 76% 60%, color-mix(in srgb, var(--primary) 14%, transparent), transparent 24%);
  animation: auraDrift 6.8s ease-in-out infinite alternate;
}


.aura-stage.rays .aura-particle,
.aura-stage.mist .aura-particle,
.aura-stage.pulse .aura-particle {
 width: 3px; height: 3px; opacity: .58; animation: particleDrift 4.8s ease-in-out infinite alternate; }

.aura-stage.halo .aura-particle {
 width: 7px; height: 7px; opacity: .28; filter: blur(1.5px); animation: orbDrift 6s ease-in-out infinite alternate; }

.aura-stage.veil .aura-particle {
 width: 3px; height: 3px; border-radius: 50%; opacity: .44; filter: blur(.4px); animation: softTwinkle 4.2s ease-in-out infinite; }

.aura-stage.orbs .aura-particle {
 width: 2px; height: 9px; border-radius: 99px; opacity: .52; animation: starTwinkle 3.8s ease-in-out infinite; }

.aura-stage.orbs .aura-particle::after {
 content: ""; position: absolute; width: 9px; height: 2px; left: -3.5px; top: 3.5px; border-radius: 99px; background: inherit; box-shadow: inherit; }

.aura-stage.iridescent .aura-particle {
 width: 3px; height: 3px; opacity: .42; animation: shimmerDrift 5.8s ease-in-out infinite alternate; }


@keyframes particleDrift {
 from {
 transform: translate(-3px, 9px) scale(.72); opacity:.18 }
 to {
 transform: translate(5px,-12px) scale(1.12); opacity:.68 }
 }

@keyframes orbDrift {
 from {
 transform: translate(-5px, 7px) scale(.75); opacity:.12 }
 to {
 transform: translate(7px,-8px) scale(1.25); opacity:.4 }
 }

@keyframes starTwinkle {
 0%,100% {
 transform: scale(.45) rotate(0deg); opacity:.16 }
 48% {
 transform: scale(1.1) rotate(18deg); opacity:.82 }
 }

@keyframes softTwinkle {
 0%,100% {
 transform: scale(.65); opacity:.16 }
 50% {
 transform: scale(1.35); opacity:.62 }
 }

@keyframes shimmerDrift {
 from {
 transform: translate(-8px,5px); filter:hue-rotate(-8deg) }
 to {
 transform: translate(8px,-7px); filter:hue-rotate(8deg) }
 }

@keyframes artFloatWide {
 from {
 transform: translateY(1.5%) scaleX(1.2) scaleY(.98); opacity:.72 }
 to {
 transform: translateY(-1.5%) scaleX(1.26) scaleY(1.02); opacity:.9 }
 }


.soul-shell::before {

  opacity: .34;
  background-image:
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.72' numOctaves='4' seed='11' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='.2'/%3E%3C/svg%3E"),
    repeating-linear-gradient(112deg, rgba(255,255,255,.028) 0 1px, transparent 1px 9px),
    repeating-radial-gradient(circle at 22% 31%, rgba(255,255,255,.08) 0 1px, transparent 1px 6px);
  background-size: 180px 180px, 17px 17px, 11px 11px;
  mix-blend-mode: soft-light;
}

.soul-shell::after {

  background: radial-gradient(ellipse at center, transparent 44%, rgba(0,0,0,.54) 100%);
}


/* V4: feathered bases, visible foreground interaction, richer human material */
.aura-stage:not(.ripple) .aura-art {

  -webkit-mask-image: radial-gradient(ellipse 64% 54% at center, #000 0 54%, rgba(0,0,0,.86) 69%, rgba(0,0,0,.32) 84%, transparent 100%);
  mask-image: radial-gradient(ellipse 64% 54% at center, #000 0 54%, rgba(0,0,0,.86) 69%, rgba(0,0,0,.32) 84%, transparent 100%);
}

.aura-stage.halo .aura-art {
 filter: blur(1.8px) saturate(.5) contrast(.9); }

.aura-stage.rays .aura-art,
.aura-stage.mist .aura-art,
.aura-stage.pulse .aura-art,
.aura-stage.orbs .aura-art {
 filter: blur(1.3px) saturate(.57) contrast(.92); }

.aura-stage.veil .aura-art,
.aura-stage.iridescent .aura-art {
 filter: blur(.7px) saturate(.55) contrast(.94); }

.aura-stage.halo .aura-texture {
 box-shadow: none; }


.silhouette {

  opacity: .88;
  mix-blend-mode: screen;
  filter: brightness(.94) saturate(1.08) contrast(.9) drop-shadow(0 0 14px color-mix(in srgb, var(--primary) 38%, transparent));
}

.aura-foreground {
 inset: -7%; overflow: visible; }

.aura-particle:nth-child(7){
left:8%;top:31%;animation-delay:-2.1s}

.aura-particle:nth-child(8){
left:91%;top:39%;animation-delay:-.7s}

.aura-particle:nth-child(9){
left:12%;top:66%;animation-delay:-3.6s}

.aura-particle:nth-child(10){
left:88%;top:72%;animation-delay:-1.5s}

.aura-particle:nth-child(11){
left:43%;top:10%;animation-delay:-2.8s}

.aura-particle:nth-child(12){
left:56%;top:91%;animation-delay:-.2s}


.aura-stage.halo .aura-particle {

  width: 18px;
  height: 18px;
  opacity: .62;
  background: radial-gradient(circle, rgba(249,255,252,.88) 0 8%, color-mix(in srgb, var(--primary) 54%, transparent) 30%, transparent 72%);
  box-shadow: none;
  filter: blur(.35px);
  animation: healingOrb 5.8s ease-in-out infinite alternate;
}

.aura-stage.halo .aura-particle:nth-child(3n) {
 width: 10px; height: 10px; opacity: .48; }

.aura-stage.halo .aura-particle:nth-child(n+10) {
 display: none; }


.aura-stage.rays .aura-particle {

  width: 13px; height: 13px; box-shadow: none; filter: blur(.25px);
  background: radial-gradient(circle, rgba(255,250,232,.9) 0 7%, rgba(224,200,145,.46) 30%, transparent 72%);
}

.aura-stage.mist .aura-particle {

  width: 14px; height: 14px; box-shadow: none; filter: blur(.35px); animation-duration: 6.2s;
  background: radial-gradient(circle, rgba(255,247,246,.86) 0 7%, rgba(222,163,179,.4) 31%, transparent 74%);
}

.aura-stage.pulse .aura-particle {

  width: 16px; height: 16px; border-radius: 50%; box-shadow: none; filter: blur(.3px);
  background: radial-gradient(circle, rgba(255,248,246,.92) 0 7%, color-mix(in srgb, var(--primary) 46%, transparent) 29%, transparent 73%);
  animation: emberRise 5.2s ease-in-out infinite alternate;
}

.aura-stage.pulse .aura-particle:nth-child(3n) {
 width: 9px; height: 9px; opacity: .46; }

.aura-stage.pulse .aura-particle:nth-child(4n) {
 width: 21px; height: 21px; opacity: .34; }

.aura-stage.veil .aura-particle {

  width: 13px; height: 13px; box-shadow: none; filter: blur(.25px);
  background: radial-gradient(circle, rgba(250,253,255,.9) 0 7%, rgba(199,216,239,.42) 29%, transparent 72%);
}

.aura-stage.iridescent .aura-particle {

  width: 12px; height: 12px; box-shadow: none; filter: blur(.25px);
  background: radial-gradient(circle, rgba(252,255,255,.9) 0 7%, color-mix(in srgb, var(--primary) 42%, transparent) 29%, transparent 72%);
}

.aura-stage.orbs .aura-particle {

  width: 14px;
  height: 14px;
  border-radius: 50%;
  opacity: .64;
  background: radial-gradient(circle, rgba(249,255,255,.9) 0 7%, color-mix(in srgb, var(--primary) 44%, transparent) 30%, transparent 73%);
  box-shadow: none;
  filter: blur(.3px);
  animation: creativeDrift 5.4s ease-in-out infinite alternate;
}

.aura-stage.orbs .aura-particle:nth-child(even) {
 background: radial-gradient(circle, rgba(253,250,255,.88) 0 7%, color-mix(in srgb, var(--secondary) 42%, transparent) 30%, transparent 73%); }

.aura-stage.orbs .aura-particle:nth-child(4n) {
 width: 21px; height: 21px; opacity: .34; filter: blur(.45px); }

.aura-stage.orbs .aura-particle::after {
 display: none; }


@keyframes healingOrb {
 from {
 transform: translate(-8px,12px) scale(.72); opacity:.18 }
 to {
 transform: translate(10px,-14px) scale(1.15); opacity:.65 }
 }

@keyframes emberRise {
 from {
 transform: translate(-5px,10px) scale(.72); opacity:.12 }
 to {
 transform: translate(6px,-16px) scale(1.14); opacity:.58 }
 }

@keyframes creativeDrift {
 from {
 transform: translate(-11px,7px) scale(.72); opacity:.18 }
 to {
 transform: translate(12px,-9px) scale(1.22); opacity:.72 }
 }


/* V5: individual particle families and stronger result differentiation */
.aura-stage.ripple .aura-particle {

  width: 5px; height: 5px;
  background: radial-gradient(circle, rgba(255,255,255,.88) 0 10%, rgba(183,169,235,.48) 34%, transparent 74%);
  box-shadow: none; filter: blur(.2px);
  animation: mysticDust 7.4s ease-in-out infinite;
}

.aura-stage.ripple .aura-particle:nth-child(3n) {
 width: 11px; height: 11px; opacity: .44; animation-duration: 9.2s; }

.aura-stage.ripple .aura-particle:nth-child(4n) {
 width: 3px; height: 3px; animation-duration: 5.8s; }


.aura-stage.halo .aura-particle {
 display: block; animation: healingOrbit 8.6s ease-in-out infinite; }

.aura-stage.halo .aura-particle:nth-child(2n) {
 width: 9px; height: 9px; animation-duration: 6.8s; }

.aura-stage.halo .aura-particle:nth-child(3n) {
 width: 22px; height: 22px; opacity: .38; animation-duration: 10.4s; }

.aura-stage.halo .aura-particle:nth-child(5n) {
 width: 5px; height: 5px; opacity: .72; animation-duration: 7.7s; }

.aura-stage.halo .aura-particle:nth-child(n+10) {
 display: block; }


.aura-stage.rays .aura-particle {
 animation: radiantLift 6.6s cubic-bezier(.35,.02,.25,1) infinite; }

.aura-stage.rays .aura-particle:nth-child(2n) {
 width: 6px; height: 6px; animation-duration: 4.9s; }

.aura-stage.rays .aura-particle:nth-child(3n) {
 width: 18px; height: 18px; opacity: .36; animation-duration: 8.1s; }

.aura-stage.rays .aura-particle:nth-child(5n) {
 width: 3px; height: 3px; opacity: .78; }


.aura-stage.veil .aura-particle {
 animation: moonDust 9.4s linear infinite; }

.aura-stage.veil .aura-particle:nth-child(2n) {
 width: 6px; height: 6px; opacity: .58; animation-duration: 7.1s; }

.aura-stage.veil .aura-particle:nth-child(3n) {
 width: 19px; height: 19px; opacity: .25; filter: blur(.55px); animation-duration: 12.6s; }

.aura-stage.veil .aura-particle:nth-child(4n) {
 width: 3px; height: 3px; opacity: .74; animation-duration: 5.7s; }


.aura-stage.iridescent .aura-particle {
 animation: pearlGlide 10.2s ease-in-out infinite; }

.aura-stage.iridescent .aura-particle:nth-child(2n) {
 width: 7px; height: 7px; animation-duration: 7.8s; }

.aura-stage.iridescent .aura-particle:nth-child(3n) {
 width: 17px; height: 17px; opacity: .28; animation-duration: 12.1s; }

.aura-stage.iridescent .aura-particle:nth-child(5n) {
 width: 3px; height: 3px; opacity: .68; }


.aura-stage.mist .aura-particle {
 animation: pollenSway 8.8s ease-in-out infinite; }

.aura-stage.mist .aura-particle:nth-child(2n) {
 width: 6px; height: 6px; animation-duration: 6.4s; }

.aura-stage.mist .aura-particle:nth-child(3n) {
 width: 19px; height: 19px; opacity: .28; animation-duration: 11.3s; }

.aura-stage.mist .aura-particle:nth-child(5n) {
 width: 4px; height: 4px; opacity: .72; }


.aura-stage.pulse .aura-art {
 transform-origin: 52% 63%; animation: vitalGroundPulse 4.6s ease-in-out infinite; }

.aura-stage.pulse .aura-particle {
 animation: vitalRise 6.9s cubic-bezier(.22,.3,.24,1) infinite; }

.aura-stage.pulse .aura-particle:nth-child(2n) {
 width: 7px; height: 7px; animation-duration: 5.3s; }

.aura-stage.pulse .aura-particle:nth-child(3n) {
 width: 18px; height: 18px; opacity: .34; animation-duration: 8.7s; }

.aura-stage.pulse .aura-particle:nth-child(4n) {
 width: 11px; height: 11px; opacity: .5; animation-duration: 7.6s; }


.aura-stage.orbs .aura-particle {
 animation: creativeWander 8.1s ease-in-out infinite; }

.aura-stage.orbs .aura-particle:nth-child(2n) {
 width: 8px; height: 8px; animation-duration: 5.9s; }

.aura-stage.orbs .aura-particle:nth-child(3n) {
 width: 20px; height: 20px; opacity: .3; animation-duration: 10.7s; }

.aura-stage.orbs .aura-particle:nth-child(5n) {
 width: 4px; height: 4px; opacity: .76; }


@keyframes mysticDust {

  0% {
 transform: translate(-4px,10px) scale(.65); opacity:.08 }

  34% {
 opacity:.54 }

  67% {
 transform: translate(7px,-5px) scale(1.08); opacity:.34 }

  100% {
 transform: translate(2px,-15px) scale(.82); opacity:.05 }

}

@keyframes healingOrbit {

  0%,100% {
 transform: translate(-8px,8px) scale(.72); opacity:.1 }

  28% {
 opacity:.48 }

  58% {
 transform: translate(12px,-4px) scale(1.08); opacity:.62 }

  82% {
 transform: translate(4px,-13px) scale(.9); opacity:.22 }

}

@keyframes radiantLift {

  0% {
 transform: translate(-3px,16px) scale(.55); opacity:0 }

  22% {
 opacity:.72 }

  58% {
 transform: translate(8px,-2px) scale(1.05); opacity:.42 }

  100% {
 transform: translate(13px,-19px) scale(.7); opacity:0 }

}

@keyframes moonDust {

  0% {
 transform: translate(-12px,5px) scale(.76); opacity:.08 }

  18% {
 opacity:.34 }

  46% {
 transform: translate(3px,-3px) scale(1); opacity:.58 }

  73% {
 opacity:.2 }

  100% {
 transform: translate(15px,-9px) scale(.86); opacity:.06 }

}

@keyframes pearlGlide {

  0%,100% {
 transform: translate(-10px,0) scale(.76); opacity:.08 }

  35% {
 transform: translate(2px,-8px) scale(1.12); opacity:.46 }

  70% {
 transform: translate(12px,3px) scale(.9); opacity:.2 }

}

@keyframes pollenSway {

  0% {
 transform: translate(-5px,12px) scale(.64); opacity:.04 }

  27% {
 transform: translate(7px,4px) scale(.92); opacity:.52 }

  64% {
 transform: translate(-8px,-6px) scale(1.08); opacity:.38 }

  100% {
 transform: translate(5px,-16px) scale(.72); opacity:.03 }

}

@keyframes vitalRise {

  0% {
 transform: translate(-7px,18px) scale(.58); opacity:0 }

  20% {
 opacity:.46 }

  48% {
 transform: translate(9px,1px) scale(1.08); opacity:.62 }

  72% {
 transform: translate(-3px,-12px) scale(.88); opacity:.28 }

  100% {
 transform: translate(8px,-25px) scale(.62); opacity:0 }

}

@keyframes creativeWander {

  0%,100% {
 transform: translate(-13px,7px) scale(.62); opacity:.05 }

  24% {
 transform: translate(5px,-5px) scale(1.14); opacity:.58 }

  51% {
 transform: translate(15px,4px) scale(.86); opacity:.24 }

  76% {
 transform: translate(-2px,-14px) scale(1.2); opacity:.7 }

}

@keyframes vitalGroundPulse {

  0%,100% {
 transform: scale(.96) translateY(1%); opacity:.68 }

  45% {
 transform: scale(1.035) translateY(-1%); opacity:.9 }

}


.aura-stage.pulse .aura-art {

  filter: blur(1.1px) saturate(.68) contrast(.96);
}


/* V6: Vital is code-native, so there is no raster edge to cut out. */
.aura-stage.pulse .aura-art {
 display: none; }

.aura-stage.pulse::before,
.aura-stage.pulse::after {

  content: "";
  position: absolute;
  pointer-events: none;
}

.aura-stage.pulse::before {

  z-index: 0;
  inset: 8% -19% 4%;
  border-radius: 46%;
  background:
    radial-gradient(ellipse 42% 28% at 35% 38%, color-mix(in srgb, var(--primary) 45%, transparent) 0%, transparent 72%),
    radial-gradient(ellipse 48% 34% at 66% 59%, color-mix(in srgb, var(--secondary) 34%, transparent) 0%, transparent 70%),
    radial-gradient(ellipse 62% 38% at 48% 52%, rgba(255,239,226,.3) 0%, color-mix(in srgb, var(--primary) 31%, transparent) 36%, transparent 76%);
  filter: blur(18px);
  animation: vitalField 5.2s ease-in-out infinite;
}

.aura-stage.pulse::after {

  z-index: 4;
  inset: 11% -22% 8%;
  background:
    radial-gradient(ellipse 46% 10% at 43% 34%, transparent 66%, rgba(255,210,191,.5) 72%, color-mix(in srgb, var(--primary) 45%, transparent) 76%, transparent 82%),
    radial-gradient(ellipse 61% 13% at 56% 53%, transparent 66%, rgba(255,225,204,.58) 72%, color-mix(in srgb, var(--primary) 47%, transparent) 76%, transparent 83%),
    radial-gradient(ellipse 48% 10% at 45% 72%, transparent 66%, rgba(255,216,188,.4) 72%, color-mix(in srgb, var(--secondary) 35%, transparent) 76%, transparent 83%);
  -webkit-mask-image: linear-gradient(102deg, transparent 2%, #000 18%, #000 43%, rgba(0,0,0,.28) 54%, #000 68%, #000 86%, transparent 98%);
  mask-image: linear-gradient(102deg, transparent 2%, #000 18%, #000 43%, rgba(0,0,0,.28) 54%, #000 68%, #000 86%, transparent 98%);
  filter: blur(.7px);
  animation: vitalWaveField 3.1s ease-in-out infinite;
}

.aura-stage.pulse .aura-core {

  z-index: 2;
  inset: 25% 9% 21%;
  border-radius: 50%;
  background:
    radial-gradient(circle at 50% 52%, rgba(255,250,242,.88) 0 5%, rgba(255,221,194,.52) 11%, color-mix(in srgb, var(--primary) 38%, transparent) 27%, transparent 64%);
  filter: blur(10px);
  animation: vitalHeartbeat 2.55s cubic-bezier(.4,0,.25,1) infinite;
}

.aura-stage.pulse .aura-secondary {

  z-index: 1;
  inset: 13% -10%;
  border-radius: 44%;
  background: radial-gradient(ellipse at 62% 58%, color-mix(in srgb, var(--secondary) 25%, transparent), transparent 56%);
  filter: blur(17px);
  animation: vitalSecondaryDrift 6.4s ease-in-out infinite alternate;
}

.aura-stage.pulse .aura-texture {

  display: none;
}

.aura-stage.pulse .aura-particle {

  background: radial-gradient(circle, rgba(255,248,237,.94) 0 7%, color-mix(in srgb, var(--primary) 48%, transparent) 28%, transparent 72%);
}

@keyframes vitalHeartbeat {

  0%,100% {
 transform: scale(.88); opacity:.48 }

  12% {
 transform: scale(1.03); opacity:.9 }

  24% {
 transform: scale(.95); opacity:.64 }

  37% {
 transform: scale(1.08); opacity:.84 }

  58% {
 transform: scale(.96); opacity:.56 }

}

@keyframes vitalField {

  0%,100% {
 transform: translate(-1.5%,1%) scale(.96); opacity:.66 }

  48% {
 transform: translate(2%,-1.5%) scale(1.045); opacity:.92 }

}

@keyframes vitalWaveField {

  0%,100% {
 transform: scale(.9,.92); opacity:.3 }

  42% {
 transform: scale(1.035,1.06); opacity:.72 }

  74% {
 transform: scale(1.1,1.12); opacity:.18 }

}

@keyframes vitalSecondaryDrift {

  from {
 transform: translate(-3%,2%) scale(.95); opacity:.42 }

  to {
 transform: translate(4%,-2%) scale(1.04); opacity:.72 }

}


/* V7: Vital uses the same layered raster system as the other seven results. */
.aura-stage.pulse {

  overflow: visible;
}

.aura-stage.pulse::before,
.aura-stage.pulse::after {

  display: none;
}

.aura-stage.pulse .aura-art {

  display: block;
  inset: 0;
  left: 0;
  width: 100%;
  height: 100%;
  opacity: .82;
  object-fit: contain;
  transform-origin: 50% 54%;
  filter: blur(.9px) saturate(.9) contrast(.96) hue-rotate(-5deg);
  -webkit-mask-image: radial-gradient(ellipse 72% 67% at 50% 52%, #000 0 52%, rgba(0,0,0,.74) 67%, rgba(0,0,0,.26) 82%, transparent 97%);
  mask-image: radial-gradient(ellipse 72% 67% at 50% 52%, #000 0 52%, rgba(0,0,0,.74) 67%, rgba(0,0,0,.26) 82%, transparent 97%);
  animation: vitalArtBreathe 4.8s ease-in-out infinite;
}

.aura-stage.pulse .aura-core {

  z-index: 2;
  inset: 31% 22% 28%;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(255,249,238,.78) 0 5%, rgba(255,217,182,.38) 12%, color-mix(in srgb, var(--primary) 24%, transparent) 32%, transparent 68%);
  filter: blur(11px);
  animation: vitalHeartbeat 2.55s cubic-bezier(.4,0,.25,1) infinite;
}

.aura-stage.pulse .aura-secondary {

  z-index: 1;
  inset: 19% 2% 14%;
  border-radius: 46%;
  background: radial-gradient(ellipse at 59% 57%, color-mix(in srgb, var(--secondary) 13%, transparent), transparent 60%);
  filter: blur(18px);
  animation: vitalSecondaryDrift 6.4s ease-in-out infinite alternate;
}

.aura-stage.pulse .aura-texture {

  display: block;
  z-index: 4;
  inset: 18% 7% 15%;
  border: 0;
  background:
    radial-gradient(ellipse 48% 12% at 47% 39%, transparent 68%, rgba(255,218,194,.28) 73%, color-mix(in srgb, var(--primary) 22%, transparent) 77%, transparent 83%),
    radial-gradient(ellipse 57% 13% at 53% 66%, transparent 68%, rgba(255,224,198,.3) 73%, color-mix(in srgb, var(--secondary) 20%, transparent) 77%, transparent 84%);
  box-shadow: none;
  filter: blur(.9px);
  animation: pulseCore 3.4s ease-in-out infinite;
}

@keyframes vitalArtBreathe {

  0%,100% {
 transform: translateY(1%) scale(.975); opacity:.58 }

  44% {
 transform: translateY(-1%) scale(1.025); opacity:.74 }

}


/* V8: a diffused duplicate softens Vital's raster alpha transition. */
.aura-art-soft {

  display: none;
}

.aura-stage.pulse .aura-art-soft {

  display: block;
  z-index: 0;
  inset: 0;
  left: 0;
  width: 100%;
  height: 100%;
  opacity: .62;
  object-fit: contain;
  mix-blend-mode: screen;
  filter: saturate(.76) brightness(1.1);
  -webkit-mask-image: none;
  mask-image: none;
  animation: vitalSoftBreathe 5.4s ease-in-out infinite;
}

@keyframes vitalSoftBreathe {

  0%,100% {
 transform: translateY(1%) scale(1.01); opacity:.5 }

  48% {
 transform: translateY(-1%) scale(1.045); opacity:.68 }

}


/* V9: distributed color halos bridge the remaining hard nebula contour. */
.aura-stage.pulse::before {

  display: block;
  z-index: 0;
  inset: 5% 3% 7%;
  border-radius: 46%;
  background:
    radial-gradient(ellipse 32% 23% at 22% 32%, color-mix(in srgb, var(--primary) 24%, transparent) 0%, color-mix(in srgb, var(--primary) 10%, transparent) 36%, transparent 72%),
    radial-gradient(ellipse 29% 21% at 79% 41%, color-mix(in srgb, var(--secondary) 21%, transparent) 0%, color-mix(in srgb, var(--secondary) 8%, transparent) 38%, transparent 74%),
    radial-gradient(ellipse 30% 24% at 27% 70%, color-mix(in srgb, var(--primary) 19%, transparent) 0%, color-mix(in srgb, var(--primary) 7%, transparent) 40%, transparent 76%),
    radial-gradient(ellipse 27% 20% at 74% 76%, color-mix(in srgb, var(--secondary) 17%, transparent) 0%, color-mix(in srgb, var(--secondary) 6%, transparent) 42%, transparent 78%),
    radial-gradient(ellipse 56% 42% at 51% 53%, color-mix(in srgb, var(--primary) 10%, transparent) 0%, transparent 72%);
  filter: blur(13px);
  opacity: .82;
  animation: vitalAmbientHalos 7.2s ease-in-out infinite alternate;
}

@keyframes vitalAmbientHalos {

  from {
 transform: translate(-1.5%,1.2%) scale(.97); opacity:.62 }

  to {
 transform: translate(1.8%,-1.4%) scale(1.045); opacity:.88 }

}


/* Subtle aurora tint for the intro title only. */
.intro-title {

  color: #e5e1e8;
  background: linear-gradient(105deg, #ebe7ec 0%, #cedbe7 30%, #d8cde5 61%, #e6d1d5 100%);
  background-clip: text;
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  text-shadow: 0 0 28px rgba(190,181,216,.12);
}


/* Reveal sequence: keep the final aura secret while it is being calculated. */
.loading-screen {
 gap: clamp(11px, 2.2vh, 18px); }

.loading-stage {
 opacity: 1; animation: none; }

.loading-stage .aura-art,
.loading-stage .aura-core,
.loading-stage .aura-secondary,
.loading-stage .aura-texture,
.loading-stage .aura-foreground {
 opacity: 0 !important; animation: none !important; }

.loading-stage::before,
.loading-stage::after {

  content: "";
  position: absolute;
  pointer-events: none;
}

.loading-stage::before {

  inset: 9% 20%;
  z-index: 1;
  border: 1px solid rgba(221,225,237,.18);
  border-radius: 48%;
  box-shadow: 0 0 28px rgba(183,190,216,.13), inset 0 0 24px rgba(207,212,230,.08);
  animation: loadingOutline 2.2s ease-in-out infinite;
}

.loading-stage::after {

  left: 20%;
  right: 20%;
  top: 13%;
  z-index: 4;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(231,234,245,.74), transparent);
  box-shadow: 0 0 12px rgba(215,220,240,.48);
  animation: loadingScan 2.7s ease-in-out infinite;
}

.loading-stage .silhouette {

  opacity: .32;
  filter: grayscale(1) brightness(1.35) drop-shadow(0 0 10px rgba(213,218,235,.32));
  animation: loadingFigure 2.5s ease-in-out infinite;
}

.loading-progress {

  width: min(190px, 58vw);
  display: grid;
  gap: 7px;
  color: #c9cbd6;
  font-family: "Poppins", "PingFang SC", system-ui, sans-serif;
  font-size: .7rem;
  letter-spacing: .14em;
}

.loading-progress-track {

  height: 2px;
  overflow: hidden;
  border-radius: 99px;
  background: rgba(255,255,255,.08);
}

.loading-progress-track i {

  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, rgba(153,160,190,.6), rgba(226,224,235,.9));
  box-shadow: 0 0 9px rgba(202,204,225,.34);
  transition: width .08s linear;
}

.loading-screen .loading-line {

  margin-top: 3px;
  color: #aeb1bd;
  font-size: clamp(.82rem, 3.2vw, .95rem);
  letter-spacing: .015em;
}

@keyframes loadingOutline {

  0%,100% {
 transform: scale(.94); opacity:.3 }

  50% {
 transform: scale(1.035); opacity:.72 }

}

@keyframes loadingScan {

  0% {
 transform: translateY(0); opacity:0 }

  16% {
 opacity:.8 }

  84% {
 opacity:.45 }

  100% {
 transform: translateY(54vh); opacity:0 }

}

@keyframes loadingFigure {

  0%,100% {
 opacity:.2; filter:grayscale(1) brightness(1.2) drop-shadow(0 0 7px rgba(213,218,235,.22)) }

  50% {
 opacity:.43; filter:grayscale(1) brightness(1.55) drop-shadow(0 0 15px rgba(213,218,235,.4)) }

}


/* The figure arrives first; energy and copy then build from 0 to 100. */
.result-screen > .eyebrow,
.result-screen > .result-title,
.result-screen > .color-description,
.result-screen > .result-panel,
.result-screen > .retake {
 opacity: 0; }

.result-screen > .eyebrow {
 animation: resultCopyIn .7s 2.05s ease-out forwards; }

.result-screen > .result-title {
 animation: resultCopyIn .8s 2.18s ease-out forwards; }

.result-screen > .color-description {
 animation: resultCopyIn .8s 2.32s ease-out forwards; }

.result-screen > .result-panel {
 animation: resultPanelIn .85s 2.55s ease-out forwards; }

.result-screen > .retake {
 animation: resultCopyIn .7s 2.88s ease-out forwards; }

.result-stage .silhouette {

  animation: resultFigureIn .78s .08s cubic-bezier(.2,.78,.28,1) both;
}

.result-stage .aura-art {

  animation: resultEnergyIn 1.75s .5s cubic-bezier(.2,.7,.22,1) both, artFloat 6.5s 2.25s ease-in-out infinite alternate;
}

.result-stage .aura-core {

  animation: resultEnergyIn 1.7s .58s cubic-bezier(.2,.7,.22,1) both, auraBreathe 3.4s 2.28s ease-in-out infinite;
}

.result-stage .aura-secondary {

  animation: resultEnergyIn 1.65s .7s cubic-bezier(.2,.7,.22,1) both, auraDrift 5s 2.35s ease-in-out infinite alternate;
}

.result-stage .aura-texture,
.result-stage .aura-foreground {

  animation: resultEnergyIn 1.55s .82s cubic-bezier(.2,.7,.22,1) both;
}

@keyframes resultFigureIn {

  from {
 opacity:0; transform:scale(.9); filter:brightness(1.55) saturate(.2) blur(5px) drop-shadow(0 0 24px rgba(225,228,240,.5)) }

  to {
 opacity:.96; transform:scale(1); filter:brightness(1.15) saturate(.82) blur(0) drop-shadow(0 0 16px color-mix(in srgb, var(--primary) 54%, transparent)) }

}

@keyframes resultEnergyIn {

  0% {
 opacity:0; clip-path:inset(50% 42% 50% 42% round 50%); filter:blur(18px) saturate(.4); transform:scale(.74) }

  55% {
 opacity:.5; clip-path:inset(18% 12% 18% 12% round 38%); filter:blur(8px) saturate(.7); transform:scale(.92) }

  100% {
 opacity:.86; clip-path:inset(0 round 0); filter:blur(0) saturate(.76); transform:scale(1) }

}

@keyframes resultCopyIn {

  from {
 opacity:0; transform:translateY(10px); filter:blur(5px) }

  to {
 opacity:1; transform:none; filter:blur(0) }

}

@keyframes resultPanelIn {

  from {
 opacity:0; transform:translateY(14px) scale(.98); filter:blur(5px) }

  to {
 opacity:1; transform:none; filter:blur(0) }

}


@media (prefers-reduced-motion: reduce) {

  .loading-stage::before,
  .loading-stage::after,
  .loading-stage .silhouette,
  .result-screen > *,
  .result-stage * {
 animation-duration: .01ms !important; animation-delay: 0s !important; }

}


/* Final reveal override: animate opacity only on the existing raster result. */
.loading-stage,
.result-stage {

  opacity: 0;
  animation: pureOpacityReveal 3s ease-in-out forwards !important;
}

.loading-stage::before,
.loading-stage::after,
.result-stage::before,
.result-stage::after {

  content: none !important;
  display: none !important;
}

.loading-stage .aura-core,
.loading-stage .aura-secondary,
.loading-stage .aura-texture,
.loading-stage .aura-foreground,
.result-stage .aura-core,
.result-stage .aura-secondary,
.result-stage .aura-texture,
.result-stage .aura-foreground,
.loading-stage .aura-art-soft,
.result-stage .aura-art-soft {

  display: none !important;
}

.loading-stage .aura-art:not(.aura-art-soft),
.result-stage .aura-art:not(.aura-art-soft) {

  display: block !important;
  opacity: .82 !important;
  clip-path: none !important;
  -webkit-mask-image: none !important;
  mask-image: none !important;
  animation: artFloat 6.5s ease-in-out infinite alternate !important;
}

.loading-stage .silhouette,
.result-stage .silhouette {

  opacity: .96 !important;
  animation: none !important;
}

@keyframes pureOpacityReveal {

  from {
 opacity: 0; }

  to {
 opacity: 1; }

}


/* Loading is neutral; the complete preview-matched aura appears only on the result screen. */
.loading-stage {

  opacity: 1;
  animation: none !important;
}

.loading-stage::before,
.loading-stage::after {
 content: none !important; display: none !important; }

.loading-stage .aura-art,
.loading-stage .aura-art-soft,
.loading-stage .aura-core,
.loading-stage .aura-secondary,
.loading-stage .aura-texture {
 display: none !important; }

.loading-stage .aura-foreground {

  display: block !important;
  opacity: 1 !important;
  animation: none !important;
}

.loading-stage .silhouette {

  opacity: .48 !important;
  filter: grayscale(1) brightness(1.35) drop-shadow(0 0 12px rgba(216,221,237,.28)) !important;
  animation: loadingHumanBreathe 3.1s ease-in-out infinite !important;
}

.loading-stage .aura-particle {

  display: block !important;
  width: 5px !important;
  height: 5px !important;
  border-radius: 50% !important;
  opacity: .42 !important;
  background: radial-gradient(circle, rgba(244,246,255,.92) 0 10%, rgba(190,198,224,.34) 35%, transparent 74%) !important;
  box-shadow: none !important;
  filter: blur(.25px) !important;
  animation: loadingDust 5.8s ease-in-out infinite !important;
}

.loading-stage .aura-particle:nth-child(3n) {
 width: 9px !important; height: 9px !important; opacity: .23 !important; animation-duration: 7.4s !important; }

.loading-stage .aura-particle:nth-child(4n) {
 width: 3px !important; height: 3px !important; opacity: .55 !important; animation-duration: 4.7s !important; }

.loading-stage .aura-particle::after {
 display: none !important; }

@keyframes loadingHumanBreathe {
 0%,100%{
opacity:.34;transform:scale(.985)}
 50%{
opacity:.56;transform:scale(1.015)}
 }

@keyframes loadingDust {
 0%,100%{
transform:translate(-4px,8px) scale(.7);opacity:.08}
 45%{
transform:translate(5px,-5px) scale(1.08);opacity:.5}
 75%{
transform:translate(-2px,-12px) scale(.88);opacity:.22}
 }


.result-stage {

  opacity: 0;
  animation: pureOpacityReveal 2.35s ease-out forwards !important;
}

.result-stage::before {
 content: "" !important; }

.result-stage::after {
 content: "" !important; }

.result-stage:not(.pulse)::before,
.result-stage:not(.pulse)::after {
 display: none !important; }

.result-stage.pulse::before {
 display: block !important; }

.result-stage.pulse::after {
 display: none !important; }

.result-stage .aura-art:not(.aura-art-soft),
.result-stage .aura-core,
.result-stage .aura-secondary,
.result-stage .aura-texture,
.result-stage .aura-foreground {
 display: block !important; }

.result-stage .aura-art-soft {
 display: none !important; }

.result-stage.pulse .aura-art-soft {
 display: block !important; }

.result-stage .aura-foreground {
 opacity: 1 !important; animation: none !important; }

.result-stage .silhouette {
 opacity: .88 !important; animation: none !important; }

.result-stage:not(.ripple):not(.pulse) .aura-art:not(.aura-art-soft) {

  -webkit-mask-image: radial-gradient(ellipse 64% 54% at center, #000 0 54%, rgba(0,0,0,.86) 69%, rgba(0,0,0,.32) 84%, transparent 100%) !important;
  mask-image: radial-gradient(ellipse 64% 54% at center, #000 0 54%, rgba(0,0,0,.86) 69%, rgba(0,0,0,.32) 84%, transparent 100%) !important;
}

.result-stage.pulse .aura-art:not(.aura-art-soft) {

  -webkit-mask-image: radial-gradient(ellipse 72% 67% at 50% 52%, #000 0 52%, rgba(0,0,0,.74) 67%, rgba(0,0,0,.26) 82%, transparent 97%) !important;
  mask-image: radial-gradient(ellipse 72% 67% at 50% 52%, #000 0 52%, rgba(0,0,0,.74) 67%, rgba(0,0,0,.26) 82%, transparent 97%) !important;
}

.result-stage.ripple .aura-art,
.result-stage.halo .aura-art,
.result-stage.veil .aura-art {
 animation: artFloat 6.5s ease-in-out infinite alternate !important; }

.result-stage.rays .aura-art,
.result-stage.iridescent .aura-art,
.result-stage.mist .aura-art,
.result-stage.orbs .aura-art {
 animation: artFloatWide 6.8s ease-in-out infinite alternate !important; }

.result-stage.pulse .aura-art:not(.aura-art-soft) {
 animation: vitalArtBreathe 4.8s ease-in-out infinite !important; }

.result-stage.pulse .aura-art-soft {
 animation: vitalSoftBreathe 5.4s ease-in-out infinite !important; }

.result-stage .aura-core {
 animation: auraBreathe 3.4s ease-in-out infinite !important; }

.result-stage .aura-secondary {
 animation: auraDrift 5s ease-in-out infinite alternate !important; }

.result-stage.ripple .aura-texture {
 animation: ripple 5.2s ease-out infinite !important; }

.result-stage.halo .aura-texture {
 animation: auraBreathe 5.6s ease-in-out infinite !important; }

.result-stage.rays .aura-texture {
 animation: auraBreathe 5s ease-in-out infinite !important; }

.result-stage.veil .aura-texture {
 animation: veil 7s ease-in-out infinite alternate !important; }

.result-stage.iridescent .aura-texture {
 animation: auraBreathe 6.2s ease-in-out infinite !important; }

.result-stage.mist .aura-texture {
 animation: auraDrift 7.2s ease-in-out infinite alternate !important; }

.result-stage.pulse .aura-core {
 animation: vitalHeartbeat 2.55s cubic-bezier(.4,0,.25,1) infinite !important; }

.result-stage.pulse .aura-secondary {
 animation: vitalSecondaryDrift 6.4s ease-in-out infinite alternate !important; }

.result-stage.pulse .aura-texture {
 animation: pulseCore 3.4s ease-in-out infinite !important; }

.result-stage.orbs .aura-texture {
 animation: auraDrift 6.8s ease-in-out infinite alternate !important; }

.result-screen > .eyebrow {
 animation-delay: .18s; }

.result-screen > .result-title {
 animation-delay: .28s; }

.result-screen > .color-description {
 animation-delay: .4s; }

.result-screen > .result-panel {
 animation-delay: .66s; }

.result-screen > .retake {
 animation-delay: .9s; }


/* Never expose the matched raster artwork during loading. */
.loading-stage .aura-art:not(.aura-art-soft) {

  display: none !important;
}


/* Round 4: readable complete result, retaining original art and reveal timing. */
.soul-screen.result-screen {

  padding: max(30px, env(safe-area-inset-top)) 24px max(50px, env(safe-area-inset-bottom));
  grid-template-rows: auto auto auto minmax(64px, 1fr) auto auto;
  gap: 5px; overflow-x: hidden; overflow-y: auto; align-content: start;
}

.result-screen > .eyebrow {
 font-size: 12px; line-height: 1.35; letter-spacing: .12em; }

.result-screen > .result-title {
 font-size: 36px; line-height: 1.08; }

.result-screen > .color-description {
 margin: 0; font-size: clamp(13px, 3.6vw, 14px); line-height: 1.3; color: #c9ccd6; hyphens: none; overflow-wrap: normal; }

.result-screen > .result-stage {
 width: min(52vw, 200px); height: 100%; min-height: 64px; max-height: 190px; }

.result-screen > .result-panel {
 padding: 12px 14px; border-radius: 22px; }

.result-screen .archetype {
 font-size: 21px; line-height: 1.15; hyphens: none; overflow-wrap: normal; text-wrap: balance; }

.result-screen .traits {
 gap: 5px; margin: 8px 0; }

.result-screen .trait {
 padding: 3px 8px; font-size: 13px; line-height: 1.3; }

.result-screen .result-copy {
 font-size: 16px; line-height: 1.32; color: #dedad3; }

.result-screen > .retake {
 margin-top: 6px; min-height: 44px; padding: 10px 26px; font-size: 18px; line-height: 1.2; }


/* standby.css */
/* Local V5 standby revision. Quiz, loading and result styling stay byte-identical. */
#soul-standby {

  position:fixed;inset:0;z-index:10;overflow:hidden;
  display:grid;grid-template-rows:auto minmax(90px,1fr) auto auto;
  align-items:center;justify-items:center;gap:14px;
  padding:calc(40px + env(safe-area-inset-top)) calc(30px + env(safe-area-inset-right)) calc(50px + env(safe-area-inset-bottom)) calc(30px + env(safe-area-inset-left));
  background:radial-gradient(ellipse at 48% 42%,#1c1d29 0%,#111217 44%,#0b0d11 82%);
  color:#e5e1e8;text-align:center;
}

#soul-standby[hidden],#soul-start[hidden]{
display:none!important}

#standby-title{

  position:relative;z-index:2;margin:0;max-width:100%;
  font:600 24px/1.2 Georgia,'Times New Roman','Songti SC',serif;
  letter-spacing:.025em;overflow-wrap:anywhere;
  background:linear-gradient(105deg,#e8e5ec,#cbdfe7 35%,#dbcae8 68%,#e7ced6);
  color:#e5e1e8;background-clip:text;-webkit-background-clip:text;-webkit-text-fill-color:transparent;
}

.standby-art{
position:relative;width:min(100%,270px);height:100%;max-height:340px;min-height:0;isolation:isolate;pointer-events:none}

.standby-halo{
position:absolute;inset:14% 6%;border-radius:50%;filter:blur(18px);opacity:.45;will-change:transform,opacity}

.halo-cyan{
background:radial-gradient(ellipse,#7bb8c8 0%,#497d9677 35%,transparent 70%);animation:standbyCyan 9s ease-in-out infinite}

.halo-violet{
background:radial-gradient(ellipse,#b89cd3 0%,#836caa66 37%,transparent 72%);animation:standbyViolet 9s ease-in-out infinite}

.halo-rose{
background:radial-gradient(ellipse,#d2a8bc 0%,#a36b8c66 32%,transparent 68%);animation:standbyRose 9s ease-in-out infinite}

#standby-figure{
position:absolute;inset:8% 20%;width:60%;height:84%;object-fit:contain;mix-blend-mode:screen;opacity:.78;filter:brightness(1.04) saturate(.4) drop-shadow(0 0 13px #d7dce940);animation:standbyBreathe 5.5s ease-in-out infinite}

.standby-dust{
position:absolute;width:3px;height:3px;border-radius:50%;background:#e8e7f3;box-shadow:0 0 8px #d7dcea80;animation:standbyDust 6.5s ease-in-out infinite}

.dust-one{
left:19%;top:29%;animation-delay:-1s}
.dust-two{
right:21%;top:53%;animation-delay:-3s}
.dust-three{
left:30%;top:78%;animation-delay:-4.8s}

.standby-copy{
position:relative;z-index:2;max-width:100%}

.standby-copy p{
margin:0;font:400 18px/1.35 Georgia,'Times New Roman','Songti SC',serif;overflow-wrap:anywhere}

#soul-start{
position:relative;z-index:2;min-height:44px;min-width:190px;font-size:16px}

html[data-soul-hosted="true"] #soul-standby{
grid-template-rows:auto minmax(90px,1fr) auto;padding-bottom:calc(140px + env(safe-area-inset-bottom))}

html[data-soul-visible="false"] #soul-standby *,html[data-soul-started="true"] #soul-standby *{
animation-play-state:paused!important}

@keyframes standbyBreathe{
0%,100%{
transform:translateY(3px) scale(.985);opacity:.66}
50%{
transform:translateY(-3px) scale(1.015);opacity:.86}
}

@keyframes standbyCyan{
0%,100%{
transform:translate(-10%,3%) scale(.94);opacity:.6}
50%{
transform:translate(9%,-4%) scale(1.06);opacity:.16}
}

@keyframes standbyViolet{
0%,100%{
transform:translate(7%,-3%) scale(1.02);opacity:.22}
45%{
transform:translate(-8%,5%) scale(.94);opacity:.64}
}

@keyframes standbyRose{
0%,100%{
transform:translate(3%,8%) scale(.9);opacity:.1}
70%{
transform:translate(-5%,-4%) scale(1.03);opacity:.4}
}

@keyframes standbyDust{
0%,100%{
transform:translateY(6px);opacity:.12}
50%{
transform:translateY(-7px);opacity:.65}
}

@media(max-height:540px){
#soul-standby{
gap:10px}
}

@media(prefers-reduced-motion:reduce){
#soul-standby *{
animation:none!important}
}


/* A quiet sound control; no new bottom standby UI. */
#soul-audio-toggle{
position:fixed;z-index:20;top:calc(40px + env(safe-area-inset-top));right:calc(30px + env(safe-area-inset-right));width:44px;height:44px;padding:13px;border:0;border-radius:50%;background:transparent;color:#c4c5d4;cursor:pointer;touch-action:manipulation;opacity:.65}

#soul-audio-toggle:hover,#soul-audio-toggle:focus-visible{
opacity:1;background:#ffffff0c;outline:1px solid #ffffff30}

#soul-audio-toggle .sound-on{
display:none}

#soul-audio-toggle[data-state="enabled"] .sound-on{
display:block}

#soul-audio-toggle[data-state="enabled"] .sound-off{
display:none}

html[data-soul-phase="quiz"] #soul-audio-toggle{
top:22px;left:50%;right:auto;transform:translateX(-50%)}

@media(max-height:680px){
html[data-soul-phase="quiz"] #soul-audio-toggle{
top:10px}
}


@font-face{
font-family:FloraJP;src:url("./assets/flora-jp.woff");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}
body,button,input,textarea,select{
font-family:FloraJP,system-ui,sans-serif}
h1,h2,h3{
font-family:FloraJP,system-ui,sans-serif}
html[lang=ja]{
line-break:strict}
`;
const sceneMarkup = `<div id="game-root"></div>
  <button id="soul-audio-toggle" type="button" aria-label="サウンドをオン" aria-pressed="false" title="サウンド">
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z"/><path class="sound-on" d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/><path class="sound-off" d="m16 9 5 6m0-6-5 6"/></svg>
  </button>
  <section id="soul-standby" aria-label="心の色診断の待機画面">
    <h1 id="standby-title">心の色診断</h1>
    <div class="standby-art" aria-hidden="true">
      <div class="standby-halo halo-cyan"></div><div class="standby-halo halo-violet"></div><div class="standby-halo halo-rose"></div>
      <img id="standby-figure" src="./assets/img_silhouette_flow-v3.png" alt="" />
      <span class="standby-dust dust-one"></span><span class="standby-dust dust-two"></span><span class="standby-dust dust-three"></span>
    </div>
    <div class="standby-copy"><p>あなたの心は何色？</p></div>
    <button id="soul-start" type="button" class="primary-button">タップしてスタート</button>
  </section>`;
const labelKeys = {
  "心の色診断": "GAME_TITLE"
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
    "lang": "ja"
  })) document.documentElement.setAttribute(key, value);
  for (const [key, value] of Object.entries({})) document.body.setAttribute(key, value);
  document.title = textSettings.GAME_TITLE || "心の色診断";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);

  // ./soul-bgm.js
  (function install_soul_bgm_js() {
    const unusedExports = {};
    (function (root, factory) {
      if ('undefined' === 'object' && unusedExports.value) unusedExports.value = factory;else root.createSoulBgm = factory;
    })(typeof window === 'object' ? window : globalThis, function (win) {
      'use strict';

      const html = win.document.documentElement;
      const levels = {
        play: .10,
        waiting: .020,
        result: .030
      };
      let media = null,
        source = null,
        gain = null,
        context = null,
        failed = false,
        destroyed = false;
      let permitted = false,
        result = false,
        waiting = false,
        pending = null,
        generation = 0,
        revealEnd = 0;
      function status(state) {
        html.dataset.soulBgm = state;
      }
      function fade(param, from, to, start, seconds) {
        // Smooth perceived loudness (log gain), with zero slope at both ends.
        // Starting from silence uses the same easing in linear gain.
        const steps = Math.max(1, Math.ceil(seconds * 60));
        for (let i = 1; i <= steps; i++) {
          const u = i / steps,
            ease = u * u * (3 - 2 * u);
          const value = i === steps ? to : from > 0 && to > 0 ? Math.exp(Math.log(from) + (Math.log(to) - Math.log(from)) * ease) : from + (to - from) * ease;
          param.linearRampToValueAtTime(value, start + seconds * u);
        }
      }
      function volume(value, seconds = 0) {
        if (!gain) return;
        const p = gain.gain,
          t = context.currentTime,
          current = p.value;
        if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(t);else p.cancelScheduledValues(t);
        // Always anchor NOW. A completed ramp from seconds ago must never become
        // the start of a new ramp: that caused the previous sudden volume drop.
        p.setValueAtTime(current, t);
        if (seconds) fade(p, current, value, t, seconds);else p.setValueAtTime(value, t);
        html.dataset.soulBgmTarget = String(value);
      }
      function pause() {
        permitted = false;
        generation++;
        pending = null;
        revealEnd = 0;
        volume(0);
        if (media) media.pause();
        status(failed ? 'unavailable' : 'paused');
      }
      function fail() {
        failed = true;
        pause();
      }
      function prepare(ctx, output) {
        if (media) return true;
        try {
          context = ctx;
          media = new win.Audio();
          media.preload = 'none';
          media.loop = true;
          media.src = './assets/audio/weightless-silence.m4a';
          media.addEventListener('error', fail);
          source = context.createMediaElementSource(media);
          gain = context.createGain();
          gain.gain.value = 0;
          source.connect(gain);
          gain.connect(output || context.destination);
          return true;
        } catch (_) {
          fail();
          return false;
        }
      }
      function sync(ctx, allowed, isResult, output) {
        result = Boolean(isResult);
        if (destroyed || failed || !allowed || ctx?.state !== 'running') {
          pause();
          return;
        }
        permitted = true;
        if (!prepare(ctx, output)) return;
        if (!media.paused || pending !== null) return;
        const request = ++generation;
        pending = request;
        status('loading');
        try {
          // Called only after the game's trusted gesture has unlocked its context.
          // A denied play promise is not retried until another real interaction.
          Promise.resolve(media.play()).then(() => {
            if (request !== generation) return;
            pending = null;
            if (!permitted || destroyed) {
              media.pause();
              return;
            }
            if (!result || context.currentTime >= revealEnd) volume(result ? levels.result : waiting ? levels.waiting : levels.play, 2.4);
            status('playing');
          }, () => {
            if (request === generation) {
              pending = null;
              volume(0);
              media.pause();
              status('blocked');
            }
          });
        } catch (_) {
          pending = null;
          volume(0);
          media.pause();
          status('blocked');
        }
      }
      function waitForReveal() {
        if (waiting || result || destroyed) return;
        waiting = true;
        html.dataset.soulBgmPhase = 'waiting';
        // Begin the transition with the existing 4.3-second waiting screen.
        // Use almost the whole waiting screen, retaining an audible music bed.
        if (gain && permitted && !failed) volume(levels.waiting, 3.8);
      }
      function reveal() {
        result = true;
        html.dataset.soulBgmPhase = 'result';
        if (!gain || !permitted || failed || destroyed) return;
        const t = context.currentTime;
        revealEnd = t + 4.6;
        // The normal path is already at this level. The gentle fallback also
        // covers a late load or resume during the waiting screen.
        volume(levels.waiting, .6);
        gain.gain.setValueAtTime(levels.waiting, t + 2.8);
        fade(gain.gain, levels.waiting, levels.result, t + 2.8, 1.8);
        html.dataset.soulBgmTarget = String(levels.result);
      }
      function reset() {
        pause();
        result = false;
        waiting = false;
        html.dataset.soulBgmPhase = 'quiz';
        if (media) try {
          media.currentTime = 0;
        } catch (_) {}
        ;
      }
      status('idle');
      return Object.freeze({
        sync,
        pause,
        waitForReveal,
        reveal,
        reset,
        destroy() {
          destroyed = true;
          pause();
          if (media) {
            media.removeEventListener('error', fail);
            media.removeAttribute('src');
            media.load();
          }
          try {
            source?.disconnect();
            gain?.disconnect();
          } catch (_) {}
          status('destroyed');
        }
      });
    });
  })();

  // ./soul-standby-bgm.js
  (function install_soul_standby_bgm_js() {
    const unusedExports = {};
    (function (root, factory) {
      if ('undefined' === 'object' && unusedExports.value) unusedExports.value = factory;else root.createSoulStandbyBgm = factory;
    })(typeof window === 'object' ? window : globalThis, function (win) {
      'use strict';

      const html = win.document.documentElement,
        level = .060;
      let context = null,
        gain = null,
        buffer = null,
        source = null,
        loading = null,
        timer = null;
      let allowed = false,
        failed = false,
        destroyed = false;
      const status = value => {
        html.dataset.soulStandbyMusic = value;
        html.dataset.soulStandbyVoices = source ? '1' : '0';
      };
      function volume(to, seconds = 0) {
        if (!gain) return;
        const p = gain.gain,
          t = context.currentTime,
          from = p.value;
        if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(t);else p.cancelScheduledValues(t);
        p.setValueAtTime(from, t);
        if (!seconds) {
          p.setValueAtTime(to, t);
          return;
        }
        const steps = Math.ceil(seconds * 60);
        for (let i = 1; i <= steps; i++) {
          const u = i / steps,
            e = u * u * (3 - 2 * u);
          p.linearRampToValueAtTime(from + (to - from) * e, t + seconds * u);
        }
      }
      function clearTimer() {
        if (timer !== null) {
          win.clearTimeout(timer);
          timer = null;
        }
      }
      function stop() {
        clearTimer();
        volume(0);
        if (source) {
          const old = source;
          source = null;
          try {
            old.stop();
            old.disconnect();
          } catch (_) {}
        }
        status(failed ? 'unavailable' : 'paused');
      }
      function pause(seconds = 0) {
        allowed = false;
        if (!source || !seconds) {
          stop();
          return;
        }
        if (timer !== null) return;
        volume(0, seconds);
        status('fading');
        timer = win.setTimeout(stop, seconds * 1000 + 40);
      }
      function start() {
        if (!allowed || destroyed || failed || !buffer || context.state !== 'running') return;
        if (source) {
          if (timer !== null) {
            clearTimer();
            volume(level, 3.2);
            status('playing');
          }
          return;
        }
        source = context.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        source.connect(gain);
        source.start();
        volume(level, 3.2);
        status('playing');
      }
      function decodedLoop(decoded) {
        // AAC can introduce an edge discontinuity even when the source loop is
        // continuous. Rejoin 50 ms after decoding so the native loop has no jump.
        const n = Math.round(decoded.sampleRate * .05),
          length = decoded.length - n;
        const result = context.createBuffer(decoded.numberOfChannels, length, decoded.sampleRate);
        for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
          const src = decoded.getChannelData(ch),
            dst = result.getChannelData(ch);
          dst.set(src.subarray(n));
          for (let i = 0; i < n; i++) {
            const e = .5 - .5 * Math.cos(Math.PI * i / n);
            dst[length - n + i] = src[decoded.length - n + i] * (1 - e) + src[i] * e;
          }
        }
        return result;
      }
      function sync(ctx, canPlay, output, fadeOut = 0) {
        if (destroyed || failed || !canPlay || ctx?.state !== 'running') {
          pause(fadeOut);
          return;
        }
        allowed = true;
        if (!gain) {
          context = ctx;
          gain = context.createGain();
          gain.gain.value = 0;
          gain.connect(output || ctx.destination);
        }
        if (buffer) {
          start();
          return;
        }
        if (loading) return;
        status('loading');
        loading = win.fetch('./assets/audio/weightless-standby.m4a').then(r => {
          if (!r.ok) throw Error('Standby audio unavailable');
          return r.arrayBuffer();
        }).then(data => context.decodeAudioData(data)).then(decoded => {
          if (!destroyed) {
            buffer = decodedLoop(decoded);
            start();
          }
        }).catch(() => {
          failed = true;
          stop();
        }).finally(() => {
          loading = null;
        });
      }
      status('paused');
      return Object.freeze({
        sync,
        pause,
        destroy() {
          destroyed = true;
          allowed = false;
          stop();
          try {
            gain?.disconnect();
          } catch (_) {}
          buffer = null;
          status('destroyed');
        }
      });
    });
  })();

  // ./soul-audio.js
  (function install_soul_audio_js() {
    const unusedExports = {};
    (function (root, factory) {
      if ('undefined' === 'object' && unusedExports.value) unusedExports.value = factory;else root.SoulColorAudio = factory(root);
    })(typeof window === 'object' ? window : globalThis, function (win) {
      'use strict';

      const doc = win.document,
        html = doc.documentElement,
        button = doc.querySelector('#soul-audio-toggle');
      const figure = doc.querySelector('#standby-figure');
      const voices = new Set(),
        key = 'soulColorAudioMuted',
        bgm = win.createSoulBgm(win),
        standbyMusic = win.createSoulStandbyBgm(win);
      let context = null,
        muted = false,
        standby = true,
        active = true,
        frame = 0,
        lastProgress = null,
        action = 0,
        cues = 0,
        revealCues = 0,
        revealed = false,
        destroyed = false,
        away = false,
        mix = null,
        previewStandby = false;
      try {
        muted = win.localStorage.getItem(key) === '1';
      } catch (_) {}
      const isLive = () => !away && !doc.hidden && (standby || active);
      function syncBgm() {
        bgm.sync(context, !destroyed && !muted && !standby && active && !away && !doc.hidden, revealed, mix);
        standbyMusic.sync(context, !destroyed && !muted && standby && previewStandby && !away && !doc.hidden, mix, !standby && !muted && !away && !doc.hidden && active ? 2.4 : 0);
      }
      const running = () => context && context.state === 'running';
      function status() {
        const state = muted ? 'muted' : running() ? 'enabled' : 'locked';
        html.dataset.soulAudio = state;
        html.dataset.soulAudioCues = String(cues);
        html.dataset.soulRevealCues = String(revealCues);
        if (button) {
          button.setAttribute('aria-label', muted ? "サウンドをオン" : running() ? "サウンドをオフ" : "サウンドをオン");
          button.setAttribute('aria-pressed', String(muted));
          button.dataset.state = state;
        }
      }
      function stop() {
        action++;
        for (const voice of voices) {
          try {
            voice.osc.stop();
          } catch (_) {}
          try {
            voice.osc.disconnect();
            voice.gain.disconnect();
          } catch (_) {}
        }
        voices.clear();
        html.dataset.soulAudioVoices = '0';
      }
      function unlock() {
        if (destroyed || muted || !isLive()) return Promise.resolve(false);
        try {
          if (!context || context.state === 'closed') {
            const Constructor = win.AudioContext || win.webkitAudioContext;
            if (!Constructor) return Promise.resolve(false);
            context = new Constructor();
            mix = context.createGain();
            mix.gain.value = 4;
            mix.connect(context.destination);
            html.dataset.soulMasterGain = '4';
            context.addEventListener('statechange', () => {
              status();
              syncBgm();
            });
          }
          if (context.state === 'running') {
            status();
            syncBgm();
            return Promise.resolve(true);
          }
          // Resume only follows a real in-frame gesture or a validated host action.
          // A browser may reject or keep this pending; gameplay never awaits it.
          return Promise.resolve(context.resume()).then(() => {
            status();
            syncBgm();
            return running();
          }, () => {
            status();
            return false;
          });
        } catch (_) {
          status();
          return Promise.resolve(false);
        }
      }
      function voice(frequency, peak, attack, decay, duration, offset = 0, output = mix) {
        if (!running() || muted || !isLive() || destroyed) return;
        const t = context.currentTime + offset,
          osc = context.createOscillator(),
          gain = context.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(frequency, t);
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.linearRampToValueAtTime(peak, t + attack);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + decay);
        gain.gain.linearRampToValueAtTime(0, t + duration);
        osc.connect(gain);
        gain.connect(output);
        const v = {
          osc,
          gain
        };
        voices.add(v);
        html.dataset.soulAudioVoices = String(voices.size);
        osc.onended = () => {
          voices.delete(v);
          osc.disconnect();
          gain.disconnect();
          html.dataset.soulAudioVoices = String(voices.size);
        };
        osc.start(t);
        osc.stop(t + duration + .01);
      }
      function breath() {
        return;
        // C5 + a quiet G5: the same tonal family as the existing quiz taps.
        // Attack peaks at the figure's .50 bright point (cue begins at .44).
        voice(523.2511306, .018, .33, 1.8, 2.0);
        voice(783.990872, .009, .26, 1.55, 1.8, .07);
        cues++;
        status();
      }
      function tick() {
        frame = 0;
        if (destroyed || doc.hidden || !standby) return;
        const animation = figure?.getAnimations().find(a => a.animationName === 'standbyBreathe');
        const timing = animation?.effect?.getComputedTiming();
        const progress = timing?.progress;
        if (animation?.playState === 'running' && typeof progress === 'number') {
          // Follow the actual CSS animation clock; no free-running audio timer.
          if (lastProgress !== null && lastProgress < .44 && progress >= .44) breath();
          lastProgress = progress;
        } else lastProgress = null;
        frame = win.requestAnimationFrame(tick);
      }
      function startClock() {
        if (!frame && !destroyed && !doc.hidden && standby) frame = win.requestAnimationFrame(tick);
      }
      function setMuted(value) {
        muted = Boolean(value);
        if (muted) stop();
        syncBgm();
        try {
          win.localStorage.setItem(key, muted ? '1' : '0');
        } catch (_) {}
        status();
      }
      function tap(note = 'C5') {
        const request = ++action;
        const play = () => {
          if (request === action && isLive() && !muted) {
            const frequencies = {
              C5: 523.2511306,
              E5: 659.2551138,
              G5: 783.990872
            };
            voice(frequencies[note] || frequencies.C5, .020, .01, .13, .18);
          }
        };
        if (running()) play();else void unlock().then(ok => {
          if (ok) play();
        });
      }
      function reveal() {
        // One finite phrase per actual result. A blocked/muted reveal is never
        // queued for a later unmute or return to the page.
        if (destroyed || revealed || standby || html.dataset.soulPhase !== 'result') return;
        revealed = true;
        bgm.reveal();
        if (!active || doc.hidden || muted || !running()) return;
        stop();
        // Restore the original reveal phrase and its unity output. BGM and tap
        // retain their existing mix; only this cue bypasses the 4x music bus.
        const phrase = [[261.6255653, .010, .42, 2.65, 3.10, 0], [391.9954360, .007, .50, 2.80, 3.25, .06], [523.2511306, .006, .34, 2.55, 2.90, .28], [659.2551138, .005, .30, 2.20, 2.55, .64], [783.9908720, .004, .26, 1.95, 2.30, 1.02], [1046.502261, .0025, .18, 1.55, 1.95, 1.40]];
        for (const note of phrase) voice(...note, context.destination);
        revealCues++;
        status();
      }
      function gesture(event) {
        if (event.isTrusted && !muted && !event.target?.closest?.('#soul-audio-toggle')) void unlock();
      }
      function visibility() {
        if (doc.hidden) {
          stop();
          if (frame) win.cancelAnimationFrame(frame);
          frame = 0;
          lastProgress = null;
        } else startClock();
        syncBgm();
        status();
      }
      function toggle(event) {
        event.stopPropagation();
        if (muted) {
          setMuted(false);
          void unlock();
        } else if (!running()) void unlock();else setMuted(true);
      }
      // Observe only this game's accepted, trusted host click. Resume stays inside
      // that gesture; this does not synthesize input or change autoplay permissions.
      let hostSurface = null;
      function hostGesture(event) {
        if (!event.isTrusted || !standby || muted) return;
        const scope = win.frameElement?.closest('.fyp-preview'),
          target = event.target?.closest?.('.fyp-enter');
        if (scope && target && scope.contains(target) && scope.dataset.scene === 'play') void unlock();
      }
      try {
        const p = new URLSearchParams(win.location.search);
        if (win.parent !== win && /^https?:$/.test(win.location.protocol) && new URL(doc.referrer).origin === win.location.origin && p.getAll('phost').length === 1 && p.get('phost') === '1' && p.getAll('psession').length === 1 && /^[a-f0-9]{32}$/.test(p.get('psession') || '')) {
          hostSurface = win.frameElement?.closest('.fyp-preview');
          hostSurface?.addEventListener('click', hostGesture);
        }
      } catch (_) {}
      function restore() {
        away = false;
        syncBgm();
        if (!destroyed) hostSurface?.addEventListener('click', hostGesture);
      }
      function leave() {
        away = true;
        stop();
        bgm.pause();
        standbyMusic.pause();
        hostSurface?.removeEventListener('click', hostGesture);
      }
      // The local review host offers sound audition while its feed keeps the iframe inert.
      // It sends no synthetic clicks and cannot override the browser's autoplay policy.
      function receive(event) {
        const m = event.data,
          p = new URLSearchParams(win.location.search),
          session = p.get('psession');
        try {
          if (!/^https?:$/.test(win.location.protocol) || new URL(doc.referrer).origin !== win.location.origin) return;
        } catch (_) {
          return;
        }
        if (win.parent === win || event.source !== win.parent || event.origin !== win.location.origin || p.getAll('phost').length !== 1 || p.get('phost') !== '1' || p.getAll('psession').length !== 1 || !/^[a-f0-9]{32}$/.test(session || '') || !m || m.channel !== 'soul-audio' || m.version !== 1 || m.session !== session) return;
        if (m.type === 'enable') {
          setMuted(false);
          void unlock();
        }
        if (m.type === 'mute') setMuted(true);
      }
      doc.addEventListener('pointerdown', gesture, {
        passive: true
      });
      doc.addEventListener('keydown', gesture);
      doc.addEventListener('visibilitychange', visibility);
      win.addEventListener('pagehide', leave);
      win.addEventListener('pageshow', restore);
      win.addEventListener('message', receive);
      button?.addEventListener('click', toggle);
      status();
      startClock();
      return Object.freeze({
        unlock,
        tap,
        reveal,
        setMuted,
        setPreviewStandby(value) {
          previewStandby = Boolean(value);
          syncBgm();
        },
        waiting() {
          if (!destroyed && !standby && !revealed && html.dataset.soulPhase === 'loading') bgm.waitForReveal();
        },
        setStandby(value) {
          standby = Boolean(value);
          if (!standby) revealed = false;
          bgm.reset();
          stop();
          syncBgm();
          lastProgress = null;
          if (frame) win.cancelAnimationFrame(frame);
          frame = 0;
          startClock();
          status();
        },
        setActive(value) {
          active = Boolean(value);
          if (!active && !standby) stop();
          syncBgm();
          status();
        },
        destroy() {
          destroyed = true;
          leave();
          bgm.destroy();
          standbyMusic.destroy();
          if (frame) win.cancelAnimationFrame(frame);
          frame = 0;
          doc.removeEventListener('pointerdown', gesture);
          doc.removeEventListener('keydown', gesture);
          doc.removeEventListener('visibilitychange', visibility);
          win.removeEventListener('pagehide', leave);
          win.removeEventListener('pageshow', restore);
          win.removeEventListener('message', receive);
          button?.removeEventListener('click', toggle);
          mix?.disconnect();
          if (context) void context.close().catch(() => {});
        }
      });
    });
  })();

  // ./host-start.js
  (function install_host_start_js() {
    const unusedExports = {};
    (function (root, factory) {
      if ('undefined' === 'object' && unusedExports.value) unusedExports.value = factory;else root.createSoulHost = factory;
    })(typeof window === 'object' ? window : globalThis, function (win, activity) {
      'use strict';

      let hosted = false,
        session = '',
        requested = false,
        started = false,
        start = null;
      try {
        const params = new URLSearchParams(win.location.search);
        session = params.get('psession') || '';
        hosted = win.parent !== win && /^https?:$/.test(win.location.protocol) && params.getAll('phost').length === 1 && params.get('phost') === '1' && params.getAll('psession').length === 1 && /^[a-f0-9]{32}$/.test(session) && new URL(win.document.referrer).origin === win.location.origin;
      } catch (_) {}
      function reply(type) {
        if (hosted) win.parent.postMessage({
          channel: 'playable-host',
          version: 1,
          type,
          session,
          capabilities: ['activity-v1']
        }, win.location.origin);
      }
      function launch() {
        if (!requested || !start) return;
        if (!started) {
          started = true;
          start();
        }
        reply('started');
      }
      function receive(event) {
        const m = event.data;
        if (event.source !== win.parent || event.origin !== win.location.origin || !m || Array.isArray(m) || m.channel !== 'playable-host' || m.version !== 1 || m.session !== session) return;
        if (m.type === 'init') {
          if (start) reply('ready');
        } else if (m.type === 'start' && ['tap-to-play', 'original-view'].includes(m.reason)) {
          requested = true;
          launch();
        } else if (m.type === 'activity' && typeof m.active === 'boolean') activity(m.active);
      }
      if (hosted) win.addEventListener('message', receive);
      return Object.freeze({
        hosted,
        ready(fn) {
          if (start) return;
          start = fn;
          reply('ready');
          launch();
        },
        request() {
          if (!hosted) {
            requested = true;
            launch();
          }
        },
        destroy() {
          win.removeEventListener('message', receive);
          start = null;
        }
      });
    });
  })();

  // ./standby.js
  (function install_standby_js() {
    (() => {
      'use strict';

      const html = document.documentElement,
        poster = document.querySelector('#soul-standby');
      const button = document.querySelector('#soul-start'),
        figure = document.querySelector('#standby-figure');
      const host = window.createSoulHost(window, active => {
        html.dataset.soulActive = String(active);
        window.SoulColorAudio.setActive(active);
      });
      html.dataset.soulHosted = String(host.hosted);
      // No inner button competes with the existing host's Tap to Play.
      button.hidden = host.hosted;
      button.disabled = host.hosted;
      button.inert = host.hosted;
      button.addEventListener('click', () => {
        button.textContent = "読み込み中…";
        button.disabled = true;
        host.request();
      });
      document.addEventListener('visibilitychange', () => {
        html.dataset.soulVisible = String(!document.hidden);
      });
      window.SoulColorStandby = Object.freeze({
        hosted: host.hosted,
        configure(config) {
          document.querySelector('#standby-title').textContent = config.TITLE || "心の色診断";
          if (config.IMG_SILHOUETTE) figure.src = config.IMG_SILHOUETTE;
        },
        assetsReady() {
          return Promise.allSettled([figure.decode(), document.fonts.ready]);
        },
        ready(start) {
          html.dataset.soulReady = 'true';
          host.ready(start);
        },
        hide() {
          poster.hidden = true;
          html.dataset.soulStarted = 'true';
          window.SoulColorAudio.setStandby(false);
        }
      });
    })();
  })();

  // ./soul-standby-host.js
  (function install_soul_standby_host_js() {
    /* Local 08a-only opt-in: audible initial standby when browser policy permits it.
       Host activity still owns gameplay; returning to Feed after play stays paused. */
    (() => {
      'use strict';

      const html = document.documentElement,
        engine = window.SoulColorAudio;
      let viewport = null,
        controller = null,
        owner = window,
        visible = true;
      try {
        if (html.dataset.soulHosted === 'true') {
          owner = window.parent;
          viewport = window.frameElement?.closest('.fyp-preview');
          if (!viewport || new URL(document.referrer).origin !== location.origin) return;
          controller = owner.PlayablePreviewAudio?.attach(window.frameElement, viewport);
          if (!controller?.setStandbyActive) return;
        } else if (window.parent !== window) return;
      } catch (_) {
        return;
      }
      function refresh() {
        const initial = html.dataset.soulStarted !== 'true';
        const feed = !viewport || viewport.dataset.mode === 'fyp' && viewport.dataset.scene === 'feed';
        const audible = initial && feed && visible && !document.hidden && !owner.document.hidden;
        controller?.setStandbyActive(audible);
        engine.setPreviewStandby(audible);
        return audible;
      }
      function gesture(event) {
        if (!event.isTrusted || event.target?.closest?.('.fyp-enter,#soul-start')) return;
        if (refresh()) void engine.unlock();
      }
      const surface = viewport || document;
      surface.addEventListener('pointerdown', gesture, {
        passive: true
      });
      surface.addEventListener('keydown', gesture);
      const state = new MutationObserver(refresh);
      state.observe(html, {
        attributes: true,
        attributeFilter: ['data-soul-started']
      });
      if (viewport) {
        state.observe(viewport, {
          attributes: true,
          attributeFilter: ['data-mode', 'data-scene']
        });
        const observer = new IntersectionObserver(entries => {
          visible = entries[0].isIntersecting && entries[0].intersectionRatio >= .25;
          refresh();
        }, {
          threshold: [0, .25]
        });
        observer.observe(viewport);
      }
      document.addEventListener('visibilitychange', refresh);
      owner.document.addEventListener('visibilitychange', refresh);
      window.addEventListener('pagehide', () => {
        controller?.setStandbyActive(false);
        engine.setPreviewStandby(false);
      });
      window.addEventListener('pageshow', refresh);
      // Existing user activation may allow audio; a new unactivated document stays
      // silent until a real gesture. No browser flags, fabricated clicks or retries.
      if (refresh() && (navigator.userActivation?.hasBeenActive || owner.navigator.userActivation?.hasBeenActive)) void engine.unlock();
    })();
  })();

  // ./soul-data.js
  (function install_soul_data_js() {
    (function () {
      "use strict";

      const DIMENSIONS = ["S", "D", "P", "R", "E"];
      const PAIRS = ["SD", "SP", "SR", "SE", "DP", "DR", "DE", "PR", "PE", "RE"];
      const makeQuestion = (id, pair, tag, text, choices) => {
        const [dimA, dimB] = pair.split("");
        return {
          id,
          pair,
          tag,
          text,
          options: choices.map(([label, scoreA, scoreB], index) => ({
            id: `${id}-${index + 1}`,
            label,
            effect: {
              [dimA]: scoreA,
              [dimB]: scoreB
            }
          }))
        };
      };
      const questionBank = [makeQuestion("SD1", "SD", "gathering", "人でいっぱいの部屋に入ったら？", [["一番盛り上がっている輪に入る", 2, 1], ["まず顔見知りを探す", 0, 1], ["行き先を決める前に様子を見る", -1, -2], ["静かな隅でどうするか考える", -2, -1]]), makeQuestion("SD2", "SD", "choice", "みんなの意見がまとまらない。どうする？", [["それぞれの良い点と悪い点を挙げる", 1, -2], ["みんなが心地よく過ごせる案を聞く", 1, 2], ["まず聞き役に回り、考えてから話す", -1, -1], ["場が丸く収まる案に賛成する", 0, 2]]), makeQuestion("SD3", "SD", "invitation", "急なお誘い。真っ先に浮かぶのは？", [["誰が来るのかな。行ってみようかな", 2, 0], ["今の予定と両立できるかな", -1, -2], ["気分が乗れば楽しそう", 1, 2], ["一人でゆっくり決めたい", -2, 0]]), makeQuestion("SD4", "SD", "discussion", "議論が盛り上がってきたら？", [["具体例を挙げて確かめる", 1, -2], ["一人ひとりの気持ちに目を向ける", 1, 2], ["自分の考えをまとめてから話す", -2, -1], ["みんなが納得できる妥協点を探す", 0, 2]]), makeQuestion("SD5", "SD", "purchase", "友だちとシェアするものを選ぶときは？", [["候補を比べて一つすすめる", 1, -2], ["みんなが一番喜びそうなものにする", 1, 2], ["聞かれない限りおまかせする", -2, 0], ["自分も納得できるかそっと考える", -1, 1]]), makeQuestion("SD6", "SD", "conflict", "知り合い二人の意見が食い違ったら？", [["事実と思い込みを整理する", 0, -2], ["二人にそれぞれの気持ちを聞く", 1, 2], ["間に入る前に一人で考える", -2, -1], ["そばにいて場を和ませる", 1, 1]]), makeQuestion("SP1", "SP", "place", "初めての場所で目に留まるのは？", [["人と人とのやりとり", 2, 1], ["目印になる建物や看板", 0, -2], ["その場所の雰囲気", -1, 2], ["静かに観察できそうな一角", -2, -1]]), makeQuestion("SP2", "SP", "story", "誰かが不思議な話をしてくれたら？", [["具体的に何が起きたのかを聞く", 0, -2], ["どんな意味があるのか想像する", -1, 2], ["思いついた可能性を口にする", 2, 2], ["話を遮らずにじっくり聞く", -2, 0]]), makeQuestion("SP3", "SP", "image", "抽象画を見て気になるのは？", [["形や色そのもの", -1, -2], ["隠れた風景や感情", -1, 2], ["ほかの人には何が見えるか", 2, 1], ["絵の印象を決める細かい部分", -2, -1]]), makeQuestion("SP4", "SP", "directions", "知らない場所で道を探すときは？", [["案内表示を順番にたどる", 0, -2], ["自分の方向感覚を頼りにする", -1, 2], ["近くの人に聞く", 2, -1], ["立ち止まって頭の中で地図を描く", -2, 1]]), makeQuestion("SP5", "SP", "conversation", "話がぼんやりしてきたら？", [["具体例を聞く", 1, -2], ["どこに行き着くのか話に乗ってみる", 1, 2], ["言葉になっていない部分を感じ取る", -2, 2], ["要点が見えるまで黙って聞く", -1, -1]]), makeQuestion("SP6", "SP", "memory", "一日を振り返って思い出すのは？", [["印象的な場面や細かな光景", -1, -2], ["出来事の順番よりもその場の空気", -1, 2], ["心が通じ合った相手", 2, 0], ["自分の中に残った余韻", -2, 1]]), makeQuestion("SR1", "SR", "weekend", "理想の休日は？", [["人と会う予定がぎっしり", 2, -2], ["思いがけないことも楽しめる一日", 1, 2], ["ざっくり予定を決めてのんびり", -2, -1], ["予定を入れず、一人で自由に", -1, 2]]), makeQuestion("SR2", "SR", "outing", "ちょっと出かける前にどうする？", [["時間とルートを決める", 1, -2], ["方向だけ決めてあとは気分次第", 1, 2], ["段取りは誰かに任せる", -1, 0], ["頭の中で自分なりの計画を立てる", -2, -1]]), makeQuestion("SR3", "SR", "delay", "待ち時間が急に延びたら？", [["近くの人とおしゃべりする", 2, 1], ["この後の予定を組み直す", 0, -2], ["面白いものを探してぶらぶらする", 0, 2], ["静かな場所で一人の時間を楽しむ", -2, 0]]), makeQuestion("SR4", "SR", "activity", "みんなで何かするなら？", [["全員が動きやすい明確な計画で", 1, -2], ["途中で自由に変えられるものを", 1, 2], ["段取りが少なくて済む穏やかなものを", -1, -1], ["そのときの気分で参加を決めたい", -2, 1]]), makeQuestion("SR5", "SR", "morning", "時間に余裕のある朝は？", [["いつもの流れで過ごす", -1, -2], ["誰かに連絡して予定を立てる", 2, -1], ["今何がしたいか考える", -1, 2], ["まず出かけて、あとは成り行きで", 1, 2]]), makeQuestion("SR6", "SR", "event", "気軽な集まりで一番落ち着くのは？", [["予定も参加者もわかっているとき", 1, -2], ["その場の流れで自由に動けるとき", 2, 2], ["いつでも静かな場所に戻れるとき", -1, -1], ["目立たず出入りできるとき", -2, 1]]), makeQuestion("SE1", "SE", "good-news", "思いがけない朗報が届いたら？", [["すぐ誰かに伝える", 2, 2], ["にっこりして、一人でじっくり味わう", -1, -1], ["信頼する一人にだけ伝える", 0, 1], ["うれしさを胸にしまっておく", -2, -2]]), makeQuestion("SE2", "SE", "humor", "静かな部屋で笑いそうになったら？", [["思いきり笑って周りも巻き込む", 2, 2], ["誰かと目を合わせてにっこり", 1, 0], ["笑いをこらえて心の中で楽しむ", -1, -1], ["ほとんど顔に出さない", -2, -2]]), makeQuestion("SE3", "SE", "surprise", "心のこもったサプライズに感動したら？", [["感動した気持ちをそのまま表す", 1, 2], ["落ち着いて心からお礼を言う", 0, 0], ["少し気持ちを落ち着けてから応える", -2, -1], ["後で個別にメッセージを送る", -1, 1]]), makeQuestion("SE4", "SE", "tension", "場の空気がピリピリしていたら？", [["今の空気を言葉にする", 1, 2], ["さりげなく場を和ませる", 0, 1], ["落ち着いて周りをよく見る", -2, -2], ["誰か一人に話してみる", -1, 1]]), makeQuestion("SE5", "SE", "celebration", "周りがお祝いムードのときは？", [["同じテンションで盛り上がる", 2, 2], ["笑顔でそっと輪に加わる", 1, 0], ["少し離れて見守るのが楽しい", -1, -1], ["表には出さずに喜びをかみしめる", -2, -2]]), makeQuestion("SE6", "SE", "compliment", "褒められたとき、どう反応する？", [["喜びを素直に顔に出す", 1, 2], ["軽やかにありがとうと返す", 1, 0], ["うれしいけれど言葉に詰まる", -1, -1], ["話題をそらして後でじっくり味わう", -2, -2]]), makeQuestion("DP1", "DP", "decision", "正解が見えない選択。何を頼りにする？", [["根拠を並べ、結果を比べる", -2, -2], ["自分にとって意味があるかどうか", 2, 1], ["全体に共通するパターン", 0, 2], ["一つの確かな事実", -1, -1]]), makeQuestion("DP2", "DP", "explanation", "説明を聞いて本当に納得できるのは？", [["細部まで確かめられるとき", -2, -2], ["全体の流れとつじつまが合うとき", -1, 2], ["自分の価値観に響くとき", 2, 1], ["次にできることがわかったとき", 0, -1]]), makeQuestion("DP3", "DP", "gift", "ちょっとした贈り物で重視するのは？", [["相手が本当に使えること", -1, -2], ["二人だけの思い出があること", 2, 1], ["意外だけどその人にぴったりなこと", 1, 2], ["質が良く、値段に見合うこと", -2, -1]]), makeQuestion("DP4", "DP", "problem", "不思議な問題が起きたら、まず何をする？", [["目に見える部分から切り分ける", -2, -2], ["原因をいくつか想像する", -1, 2], ["どうなれば納得できるか考える", 2, 0], ["一番ピンときた仮説を確かめる", 1, 1]]), makeQuestion("DP5", "DP", "recommendation", "正反対のアドバイスをもらったら？", [["情報源と根拠を比べる", -2, -2], ["今の状況に合うほうを直感で選ぶ", 1, 2], ["人に優しい結果になるほうを選ぶ", 2, 0], ["両方に共通する実用的な点を探す", -1, -1]]), makeQuestion("DP6", "DP", "future", "未来を考えるとき、頼りにするのは？", [["自分で確かめられる傾向", -2, -1], ["こんなこともできそう、という想像", 0, 2], ["目指す価値があると感じるもの", 2, 1], ["今すぐ踏み出せる具体的な一歩", -1, -2]]), makeQuestion("DR1", "DR", "plans", "計画が途中でうまくいかなくなったら？", [["新しくわかったことを基に練り直す", -2, -2], ["一番うまくいきそうな案を選ぶ", 1, 2], ["目標はそのまま、やり方は柔軟に", -1, 1], ["大切なものを守るために方向転換する", 2, 0]]), makeQuestion("DR2", "DR", "schedule", "理想のスケジュールは？", [["整理されていて無理がない", -2, -2], ["気分で動ける余白がある", 1, 2], ["大切なことを優先してある", 2, -1], ["目安くらいで、縛られない", 0, 1]]), makeQuestion("DR3", "DR", "task", "複雑な作業を始めるときは？", [["先に手順を決める", -2, -2], ["一番興味のあるところから手をつける", 1, 2], ["一区切りだけ決めて、あとは調整する", -1, 0], ["一番大事だと感じる部分から始める", 2, -1]]), makeQuestion("DR4", "DR", "change", "思いがけないチャンスが来たら？", [["得るものと失うものを確かめる", -2, -1], ["ワクワクしたら飛びつく", 1, 2], ["今の計画に組み込む", -1, 0], ["自分が一番大切にしたいことを優先する", 2, 1]]), makeQuestion("DR5", "DR", "packing", "小旅行の荷造りは？", [["リストを作って早めに準備する", -2, -2], ["直前にピンときたものを詰める", 1, 2], ["必需品だけ押さえてあとは現地で", -1, 1], ["思い入れのあるものを持っていく", 2, 0]]), makeQuestion("DR6", "DR", "routine", "いつもの習慣に飽きたら？", [["続けながら工夫を加える", -2, -1], ["いったんやめて新しいことを試す", 0, 2], ["心地よい部分だけ残す", 2, 1], ["変える理由がはっきりするまで待つ", -1, -2]]), makeQuestion("DE1", "DE", "feedback", "予想外の意見をもらったら？", [["指摘が正しいか考える", -2, -1], ["その場で素直に反応する", 1, 2], ["言葉の裏にある気持ちを考える", 2, 0], ["冷静に受け止めて後で振り返る", -1, -2]]), makeQuestion("DE2", "DE", "apology", "誰かに謝るときに大切なのは？", [["何が悪かったかはっきり説明する", -1, 0], ["言葉を飾らず本心を伝える", 2, 2], ["言葉を選んで落ち着いて話す", 0, -2], ["どうすれば埋め合わせができるか考える", -2, 1]]), makeQuestion("DE3", "DE", "disappointment", "不意にちょっとがっかりしたら？", [["大したことではないとすぐ切り替える", -2, -1], ["がっかりした気持ちを出して次へ進む", 1, 2], ["落ち着くまで胸にしまっておく", -1, -2], ["なぜそう感じたのか考える", 2, 0]]), makeQuestion("DE4", "DE", "support", "困っている人がいたら、まずどうする？", [["具体的な解決策を提案する", -2, 0], ["温かく声をかける", 2, 2], ["感情を挟まず静かに話を聞く", -1, -2], ["相手の気持ちに寄り添う", 1, 1]]), makeQuestion("DE5", "DE", "message", "意味が曖昧なメッセージが届いたら？", [["一字一句読み直す", -2, -1], ["まず自分がどう感じたかに目を向ける", 2, 1], ["冷静に相手に聞いてみる", -1, 0], ["どう受け取ったかが伝わるように返す", 1, 2]]), makeQuestion("DE6", "DE", "mistake", "失敗してしまったら？", [["原因を分析してやり方を変える", -2, -1], ["今の気持ちを正直に話す", 1, 2], ["一人で気持ちを整理する", 1, -2], ["周りへのフォローを優先する", 2, 0]]), makeQuestion("PR1", "PR", "explore", "午後いっぱい散策するなら？", [["目印を確認して決めたルートを歩く", -2, -2], ["気になる場所へふらっと向かう", 2, 2], ["目的地を一つ決めて周辺は自由に", -1, 1], ["テーマだけゆるく決めて歩く", 1, 0]]), makeQuestion("PR2", "PR", "recipe", "初めてのレシピに挑戦するときは？", [["手順を一つずつ守る", -2, -2], ["ヒントにして自由にアレンジする", 2, 2], ["大事なところを押さえて調整する", -1, 1], ["仕上がりの味を想像して決める", 1, 0]]), makeQuestion("PR3", "PR", "project", "真っ白なページにワクワクするのは？", [["何を書くかはっきり決まっているとき", -2, -2], ["何が生まれても不思議じゃないとき", 2, 2], ["参考になる例がいくつかあるとき", -1, 0], ["すでにイメージが浮かび始めたとき", 2, 1]]), makeQuestion("PR4", "PR", "instructions", "簡単な指示を受けたら？", [["具体的に何が必要か確認する", -2, -1], ["足りない部分は自分なりに解釈する", 2, 1], ["始める前に順番を決める", -1, -2], ["手を動かしながら形にしていく", 1, 2]]), makeQuestion("PR5", "PR", "collection", "いろいろなものを整理するときは？", [["見た目の特徴で分ける", -2, -2], ["雰囲気が似ているものを集める", 2, 1], ["作業しながら分け方を考える", 0, 2], ["きっちり分類しつつ、例外を一つ作る", 1, -1]]), makeQuestion("PR6", "PR", "detour", "道の途中で思わぬ寄り道を見つけたら？", [["知っている道をそのまま進む", -2, -2], ["どこに着くか気になるので寄り道する", 1, 2], ["先に何があるか想像してみる", 2, 0], ["地図を見てから決める", -1, -1]]), makeQuestion("PE1", "PE", "music", "曲が心に残る理由は？", [["特定のリズムや楽器の音", -2, -1], ["頭に浮かぶ風景", 2, 1], ["わき上がる感情", 1, 2], ["うまく言葉にできない感覚", 2, 0]]), makeQuestion("PE2", "PE", "silence", "誰かとの会話がふと途切れたとき、感じるのは？", [["小さな音や相手のしぐさ", -2, -1], ["言葉にしなくても伝わる空気", 2, 1], ["自分の中にわいてくる気持ち", 0, 2], ["何も表さなくていい心地よさ", -1, -2]]), makeQuestion("PE3", "PE", "art", "芸術作品に心を動かされるのは？", [["技術と細部へのこだわり", -2, -1], ["隠された意味", 2, 0], ["一気に押し寄せる感情", 1, 2], ["自分だけのかすかな感動", 1, -2]]), makeQuestion("PE4", "PE", "weather", "急に天気が変わったら、まず何に気づく？", [["温度や光、空気の変化", -2, -1], ["辺りの雰囲気の変化", 2, 0], ["自分の気分の変化", 0, 2], ["心の奥の小さな動き", 1, -2]]), makeQuestion("PE5", "PE", "expression", "「大丈夫」と言うけれど、いつもと違う。どうする？", [["具体的なサインを探す", -2, -1], ["言葉の奥にある気持ちを信じる", 2, 0], ["心配していると素直に伝える", 1, 2], ["気にはなるけれど、そっとしておく", 0, -2]]), makeQuestion("PE6", "PE", "dream", "鮮やかな夢を見た後は？", [["出来事を順番に思い出す", -2, -1], ["何を意味するのか考える", 2, 0], ["どんな気分だったか誰かに話す", 1, 2], ["しばらく一人で余韻に浸る", 1, -2]]), makeQuestion("RE1", "RE", "mood", "急に気分が明るくなったら？", [["いつものペースで静かに楽しむ", -2, -1], ["気分に合わせて予定を変える", 2, 1], ["すぐ顔や態度に出る", 1, 2], ["今やっていることに勢いをつける", -1, 0]]), makeQuestion("RE2", "RE", "bad-day", "つらいことがあった後、立ち直れるのは？", [["いつもの生活に戻ったとき", -2, -1], ["思いつきで何かしたとき", 2, 1], ["感情を全部出し切ったとき", 0, 2], ["一人でゆっくり落ち着いたとき", -1, -2]]), makeQuestion("RE3", "RE", "celebrate", "小さな成功をどう祝う？", [["いつものお祝いをする", -2, 0], ["思いつきで自分にご褒美をあげる", 2, 1], ["みんなと喜びを分かち合う", 1, 2], ["静かに達成感を味わう", -1, -2]]), makeQuestion("RE4", "RE", "pressure", "時間が足りないときは？", [["落ち着いて計画どおりに進める", -2, -2], ["すぐに対応して必要なことを伝える", 2, 2], ["焦りは見せず、順番を変える", 1, -1], ["段取りを守りながら周りを安心させる", -1, 1]]), makeQuestion("RE5", "RE", "quiet-evening", "静かな夜の予定が急に変わったら？", [["元の予定を守りたい", -2, -1], ["新しい展開を歓迎する", 2, 1], ["喜びやがっかりした気持ちが顔に出る", 0, 2], ["あまり顔に出さず柔軟に対応する", 1, -2]]), makeQuestion("RE6", "RE", "energy", "急にやる気がわいたら？", [["予定していた作業に集中する", -2, 0], ["勢いのまま思わぬことに挑戦する", 2, 1], ["周りまで元気になるほどはしゃぐ", 1, 2], ["気持ちが冷めないうちに黙々と取り組む", -1, -2]])];
      const results = [{
        id: "mystical",
        name: "神秘",
        vector: [-0.9, 0.9, 1.8, 0.3, -0.3],
        calibration: 0.082,
        primary: "#8767C7",
        secondary: "#AFC7E8",
        colorText: "銀青色を帯びた紫",
        archetype: "直感で描く夢想家",
        traits: ["直感的", "思慮深い", "想像力豊か"],
        desc: "人が見過ごしがちな小さなつながりや可能性に気づくあなた。心の奥には、繊細で豊かな想像の世界が広がっています。",
        aura: "ripple"
      }, {
        id: "healing",
        name: "癒やし",
        vector: [-0.5, 1.6, 0.7, -0.8, -0.4],
        calibration: 0.011,
        primary: "#8FD8C4",
        secondary: "#DDF9F4",
        colorText: "淡い水色を帯びたミント",
        archetype: "そっと寄り添う癒やし手",
        traits: ["穏やか", "バランス感覚", "共感力"],
        desc: "目立たなくても、あなたがいると場が落ち着きます。静かに話を聞き、そっと寄り添う姿に、周りは優しさを感じています。",
        aura: "halo"
      }, {
        id: "radiant",
        name: "輝き",
        vector: [1.6, 0.4, -0.2, 0.8, 1.5],
        calibration: 0.072,
        primary: "#F5C84C",
        secondary: "#FFE8A3",
        colorText: "温かな琥珀色を帯びた金",
        archetype: "周りを照らす太陽",
        traits: ["温かい", "人を引きつける", "人を勇気づける"],
        desc: "あなたの素直な明るさに、周りもつられて前向きに。温かいひと言が、誰かの背中をそっと押しています。",
        aura: "rays"
      }, {
        id: "moonlit",
        name: "月明かり",
        vector: [-1.7, -1.4, -0.8, -1.1, -1.6],
        calibration: -0.268,
        primary: "#C8D0DC",
        secondary: "#DDEBFA",
        colorText: "淡い青みを帯びた銀",
        archetype: "静かな観察者",
        traits: ["穏やか", "観察力", "自立心"],
        desc: "一歩引いて物事を見つめ、すぐには答えを出さないあなた。冷静に見極め、自分で判断できるのが強みです。",
        aura: "veil"
      }, {
        id: "infinite",
        name: "無限",
        vector: [-0.3, 0, 1.8, 1.8, -0.9],
        calibration: 0.007,
        primary: "#F5F7FF",
        secondary: "#CFE7F5",
        colorText: "虹色に縁取られた透明な白",
        archetype: "自由な旅人",
        traits: ["おおらか", "視野が広い", "型にとらわれない"],
        desc: "予定どおりにいかない面白さも楽しめるあなた。決めつけず、どんな可能性にも心を開いています。",
        aura: "iridescent"
      }, {
        id: "warmth",
        name: "ぬくもり",
        vector: [0.6, 1.8, 0.3, -0.6, 1],
        calibration: 0.031,
        primary: "#EFA9B8",
        secondary: "#FFD0B8",
        colorText: "淡い桃色を帯びたローズピンク",
        archetype: "心をつなぐ人",
        traits: ["優しい", "思いやり", "絆を大切にする"],
        desc: "人の気持ちに自然と寄り添えるあなた。細やかな気遣いとさりげない優しさが、安心して話せる空気を作っています。",
        aura: "mist"
      }, {
        id: "vital",
        name: "生命力",
        vector: [1.4, -0.8, -1.2, 1.5, 1.8],
        calibration: -0.066,
        primary: "#F07167",
        secondary: "#F7B267",
        colorText: "オレンジゴールドに輝くコーラルレッド",
        archetype: "胸に灯る炎",
        traits: ["大胆", "生き生き", "意志が強い"],
        desc: "何事にもまっすぐ向き合い、思いを行動に移せるあなた。つまずいても立ち上がる強さを持っています。",
        aura: "pulse"
      }, {
        id: "creative",
        name: "創造力",
        vector: [0.9, 0.6, 1.7, 1.5, 1.2],
        calibration: 0.131,
        primary: "#62D6D6",
        secondary: "#B58AE8",
        colorText: "紫とピンクに輝く青緑",
        archetype: "ひらめきの達人",
        traits: ["発想力", "遊び心", "表現力"],
        desc: "試しては工夫するうちに、アイデアを形にしていくあなた。好奇心と遊び心で、いつもの景色にも面白さを見つけます。",
        aura: "orbs"
      }];
      const shuffle = items => {
        const copy = items.slice();
        for (let i = copy.length - 1; i > 0; i -= 1) {
          const j = Math.floor(Math.random() * (i + 1));
          [copy[i], copy[j]] = [copy[j], copy[i]];
        }
        return copy;
      };
      const generateSession = () => {
        let previous = [];
        try {
          previous = JSON.parse(localStorage.getItem("soulColorPreviousIds") || "[]");
        } catch (_) {}
        const selected = PAIRS.map(pair => {
          const group = questionBank.filter(question => question.pair === pair);
          const fresh = group.filter(question => !previous.includes(question.id));
          const source = fresh.length ? fresh : group;
          const question = source[Math.floor(Math.random() * source.length)];
          return {
            ...question,
            options: shuffle(question.options).map(option => ({
              ...option,
              effect: {
                ...option.effect
              }
            }))
          };
        });
        let ordered = shuffle(selected);
        for (let pass = 0; pass < 12; pass += 1) {
          const clash = ordered.findIndex((question, index) => index > 0 && question.tag === ordered[index - 1].tag);
          if (clash < 0) break;
          const swapIndex = ordered.findIndex((question, index) => index > clash && question.tag !== ordered[clash - 1].tag && question.tag !== ordered[clash + 1]?.tag);
          if (swapIndex > clash) [ordered[clash], ordered[swapIndex]] = [ordered[swapIndex], ordered[clash]];else ordered = shuffle(ordered);
        }
        try {
          localStorage.setItem("soulColorPreviousIds", JSON.stringify(ordered.map(question => question.id)));
        } catch (_) {}
        window.__SOUL_COLOR_LAST_SESSION__ = ordered;
        return ordered;
      };
      const emptyScore = () => ({
        totals: {
          S: 0,
          D: 0,
          P: 0,
          R: 0,
          E: 0
        },
        counts: {
          S: 0,
          D: 0,
          P: 0,
          R: 0,
          E: 0
        }
      });
      const addEffect = (score, effect) => {
        const next = {
          totals: {
            ...score.totals
          },
          counts: {
            ...score.counts
          }
        };
        Object.entries(effect).forEach(([dimension, value]) => {
          next.totals[dimension] += value;
          next.counts[dimension] += 1;
        });
        return next;
      };
      const personalityVector = score => DIMENSIONS.reduce((vector, dimension) => {
        vector[dimension] = score.counts[dimension] ? score.totals[dimension] / score.counts[dimension] : 0;
        return vector;
      }, {});
      const matchResult = vector => {
        const ranked = results.map(result => {
          const sum = DIMENSIONS.reduce((total, dimension, index) => total + Math.pow(vector[dimension] - result.vector[index], 2), 0);
          return {
            result,
            distance: Math.sqrt(sum / DIMENSIONS.length) + result.calibration
          };
        }).sort((a, b) => a.distance - b.distance);
        const gap = ranked[1].distance - ranked[0].distance;
        const ratio = gap < 0.04 ? 0.6 : gap < 0.1 ? 0.7 : 0.85;
        return {
          primary: ranked[0].result,
          secondary: ranked[1].result,
          ratio,
          vector,
          ranked
        };
      };
      const validate = () => {
        const errors = [];
        if (questionBank.length !== 60) errors.push(`Expected 60 questions, found ${questionBank.length}`);
        PAIRS.forEach(pair => {
          const group = questionBank.filter(question => question.pair === pair);
          if (group.length !== 6) errors.push(`${pair} has ${group.length} questions`);
          group.forEach(question => question.options.forEach(option => {
            const keys = Object.keys(option.effect).sort().join("");
            if (keys !== pair.split("").sort().join("")) errors.push(`${question.id} has invalid dimensions`);
            Object.values(option.effect).forEach(value => {
              if (![-2, -1, 0, 1, 2].includes(value)) errors.push(`${question.id} has invalid score ${value}`);
            });
          }));
        });
        return errors;
      };
      window.SoulColorData = {
        DIMENSIONS,
        PAIRS,
        questionBank,
        results,
        generateSession,
        emptyScore,
        addEffect,
        personalityVector,
        matchResult,
        validate
      };
    })();
  })();
  ReactDOM.createRoot(document.getElementById("game-root")).render(<App />);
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
      surface.current.textContent = "ゲームを読み込めませんでした。";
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
