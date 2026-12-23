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

// 11A: approved portrait game. All business logic and styles live here.
// Built by the unmodified Batch 1 toolchain; no runtime code imports.
const defaults = {
  "AUTO_ADVANCE_MS": 1450,
  "REPLAY_FONT_SIZE": 20,
  "GAME_TITLE": "この絵の人はだれ？",
  "PLAY_AGAIN": "もう一度遊ぶ",
  "TRY_AGAIN": "もう一度",
  "PORTRAITS": "./assets/portraits.webp",
  "PORTRAITS_A": "./assets/portraits-extra-a.jpg",
  "PORTRAITS_B": "./assets/portraits-extra-b.jpg",
  "TEAPOT_PORTRAIT": "./assets/teapot-fan-distinct.jpg",
  "CLUE_DIVIDER": "./assets/clue-divider.svg"
};
const GAME_STYLES = `html,body{margin:0;width:100%;height:100%;background:#faf7ed}#stage{visibility:hidden}html[data-scene-ready="true"] #stage{visibility:visible}#scene-loading{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:30px;text-align:center;color:#5d5548;font:700 18px/25px "Portrait Hand",cursive}#scene-loading[hidden]{display:none}#load-retry{width:min(260px,100%);height:44px}#scene-loading p{margin:0}
@font-face{font-family:"Portrait Hand";src:url("./assets/fonts/amatic_sc/AmaticSC-Bold.ttf") format("truetype");font-style:normal;font-weight:700;font-display:swap}
:root{color-scheme:light;--paper:#faf7ed;--ink:#292b27;--accent:#5d5548;--red:#ad4f3b;--muted:#6c6c61;--stage-scale:1}
*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden;background:var(--paper)}body{color:var(--ink);font-family:'Portrait Hand','Kaiti SC',STKaiti,cursive;font-weight:700;font-synthesis:none;-webkit-tap-highlight-color:transparent;background-image:radial-gradient(#796e4920 .55px,transparent .65px);background-size:5px 5px}body::before{content:'';position:fixed;inset:0;pointer-events:none;opacity:.35;background:linear-gradient(95deg,#e4d6b311,transparent 35%,#fff8)}button{font:inherit;color:inherit;touch-action:manipulation;cursor:pointer}button:focus-visible{outline:3px solid var(--accent);outline-offset:3px}button:disabled{cursor:default}[hidden]{display:none!important}#stage{position:absolute;left:50%;top:50%;width:390px;height:598px;transform:translate(-50%,-50%) scale(var(--stage-scale));transform-origin:center}header{position:absolute;left:30px;right:30px;top:30px;text-align:center}h1{font-size:24px;line-height:29px;letter-spacing:.5px;font-weight:700;margin:0}#subtitle{font-size:14px;font-style:normal;line-height:20px;margin:4px 0 0;color:var(--muted)}#progress{display:flex;justify-content:center;gap:7px;margin-top:10px;height:10px}.progress-dot{width:7px;height:7px;border:1px solid var(--ink);border-radius:50%}.progress-dot.current{background:#c5a85c}.progress-dot.done{background:var(--accent);border-color:var(--accent)}
.gallery{position:absolute;top:88px;left:30px;width:330px;display:grid;grid-template-columns:repeat(3,1fr);gap:25px 6px}.portrait{position:relative;border:0;background:transparent;padding:0 4px 2px;min-width:0;display:flex;align-items:center;flex-direction:column;transition:transform .18s ease,opacity .2s ease;isolation:auto}.portrait:disabled{opacity:1}.portrait-art{display:block;flex:none;width:93px;height:124px;background-image:var(--portrait-atlas);background-size:426.66667% 213.33333%;background-position:var(--px) var(--py);mix-blend-mode:multiply}.portrait::after{position:absolute;content:'';inset:-2px 1px -1px;border:1.5px solid transparent;border-radius:48% 49% 3px 3px/5px 6px 4px 5px;z-index:0}.portrait[aria-pressed=true]::after{border-color:var(--accent);background:#e6ddc245}.portrait[aria-pressed=true]{transform:translateY(-2px)}.portrait .check{position:absolute;right:4px;bottom:-1px;width:20px;height:20px;background:#e5d7b1;border:1px solid var(--ink);border-radius:50%;color:var(--ink);font:14px/18px Georgia;opacity:0;transform:scale(.2);transition:all .2s}.portrait.correct .check{opacity:1;transform:scale(1)}.portrait.wrong{animation:shake .35s}.portrait.wrong::after{border-color:var(--red)}.gallery.solved .portrait:not(.correct){opacity:.43}.gallery.solved .portrait.correct{transform:translateY(-3px) rotate(-2deg)}
#lower{position:absolute;left:30px;right:30px;top:391px;height:157px}#intro{text-align:center;height:100%}#intro p{font-size:18px;line-height:25px;margin:14px 0 24px}.primary{height:44px;width:100%;border:1.5px solid var(--ink);border-radius:45% 46% 42% 44%/5px 6px 5px 6px;background:#e9e4d7;color:var(--ink);font-size:17px;line-height:22px;letter-spacing:.2px;box-shadow:2px 3px 0 #514a3c20;transition:transform .15s,background .15s}.primary:hover:not(:disabled){background:#ddd5c4}.primary:active:not(:disabled){transform:translateY(2px);box-shadow:0 1px 0 #514a3c20}.primary:disabled{background:#eeeae0;color:#8a8579;border-color:#b8b1a5;box-shadow:none}#playing{height:100%;position:relative}#clues{position:relative;padding:9px 3px 0;display:grid;gap:2px}.clue{font-size:18px;line-height:22px;margin:0;display:flex;gap:10px;align-items:center}.clue-mark{display:inline-block;flex-shrink:0;width:5px;height:5px;border-radius:50%;border:1px solid #827969}.clue.matched{color:var(--accent)}.clue.matched .clue-mark{background:var(--accent);border-color:var(--accent)}#feedback{font-size:13px;line-height:18px;text-align:center;margin:5px 0 0;color:var(--red);min-height:18px}#feedback.good{color:var(--accent)}#confirm{position:absolute;bottom:0;left:0}.is-playing #subtitle{display:none}.is-playing .gallery{top:88px}.is-intro .portrait{animation:none}.is-intro .portrait:nth-child(even){animation-direction:reverse}.is-intro .portrait:after{display:none}.is-paused *{animation-play-state:paused!important}html[data-hosted=true] #start{visibility:hidden}html[data-hosted=true] #intro p{margin-top:22px}
#result{position:absolute;inset:80px 30px 50px;text-align:center}.result-art{position:absolute;left:50%;top:32px;transform:translateX(-50%) rotate(-3deg);width:180px;height:240px;background:var(--portrait-atlas);background-size:426.66667% 213.33333%;background-position:92% 96.5%;mix-blend-mode:multiply}#result h2{font-weight:700;font-size:28px;line-height:34px;margin:297px 0 9px}#result p{font-size:18px;line-height:24px;margin:0}#replay{position:absolute;bottom:0;left:0;font-size:var(--replay-font-size,20px);line-height:26px}.is-result #subtitle{display:none}.is-result header h1{font-size:24px}.is-result #gallery,.is-result #lower,.is-result #progress{display:none!important}
.result-art{clip-path:ellipse(49% 49% at 50% 50%)}body{padding-top:env(safe-area-inset-top);padding-right:env(safe-area-inset-right);padding-bottom:env(safe-area-inset-bottom);padding-left:env(safe-area-inset-left)}
@keyframes portrait-float{0%,100%{transform:translate3d(-.65px,2.4px,0) rotate(-.6deg)}50%{transform:translate3d(.65px,-2.4px,0) rotate(.6deg)}}@keyframes shake{0%,100%{transform:translateX(0)}25%{transform:translateX(-4px)}75%{transform:translateX(4px)}}@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}

.portrait-art{position:relative;z-index:1}.portrait .check{z-index:2}

/* Six portraits in every level; difficulty comes from the clues. */
#feedback.good{position:absolute;left:0;right:0;bottom:9px;margin:0;font-size:24px;line-height:29px;color:var(--ink)}
#celebration{position:absolute;left:0;bottom:0;width:330px;height:90px;pointer-events:none;overflow:visible}
#celebration:not([hidden]) .popper{transform-origin:118px 70px;animation:paper-pop .65s ease-out both}
#celebration:not([hidden]) .confetti{transform-box:fill-box;transform-origin:center;animation:paper-spark 1.35s cubic-bezier(.16,.64,.32,1) both}
@keyframes paper-pop{0%{transform:rotate(-16deg) scale(.6);opacity:0}24%{transform:rotate(5deg) scale(1.06);opacity:1}55%,100%{transform:none;opacity:1}}
@keyframes paper-spark{0%{opacity:0;transform:translate(calc(var(--dx)*-.5),18px) rotate(0deg) scale(.6)}16%{opacity:1}70%{opacity:1}100%{opacity:0;transform:translate(var(--dx),var(--dy)) rotate(var(--turn)) scale(.85)}}
@media(prefers-reduced-motion:reduce){#celebration .popper,#celebration .confetti{animation:none!important;opacity:1}}

#clues::before{content:"";position:absolute;left:0;right:0;top:-3px;height:9px;background:var(--clue-divider) center/100% 100% no-repeat;pointer-events:none}

/* R14: one paper-confetti burst around the portrait; never over text/face. */
#result-party{position:absolute;top:0;left:0;width:330px;height:290px;pointer-events:none;overflow:visible}
#result-party:not([hidden]) .result-popper{transform-origin:44px 254px;animation:paper-pop .65s ease-out both}
#result-party:not([hidden]) .result-spark{transform-box:fill-box;transform-origin:center;animation:result-spray 1.45s cubic-bezier(.16,.64,.32,1) both;animation-delay:var(--delay)}
@keyframes result-spray{0%{opacity:0;transform:translate(calc(var(--dx)*-1),22px) rotate(calc(var(--turn)*-1)) scale(.35)}18%{opacity:1}68%{transform:translate(var(--dx),var(--dy)) rotate(var(--turn)) scale(1.05)}100%{opacity:.92;transform:none}}
#feedback:not(.good){font-size:14px;line-height:18px;color:var(--muted)}
#feedback.warning{color:var(--red)}
#result[data-outcome=failed] h2{color:#9c594a}
#result-copy{max-width:310px;margin:0 auto}
@media(prefers-reduced-motion:reduce){#result-party .result-popper,#result-party .result-spark{animation:none!important;opacity:1}}

/* No idle counter row: confirmation follows the clues, feedback takes space only when shown. */
#feedback:empty{display:none}
#confirm{position:static;display:block;margin-top:10px}
#feedback:empty ~ #confirm{margin-top:20px}
`;
const GAME_MARKUP = `<section id="scene-loading" role="status" aria-live="polite">
<p id="load-label">準備中…</p>
<button type="button" id="load-retry" class="primary" hidden>もう一度</button>
</section>
<main id="stage" aria-label="この絵の人はだれ？">
<header>
<h1>この絵の人はだれ？</h1>
<div id="progress" aria-label="ゲームの進み具合" hidden>
</div>
</header>
<section id="gallery" class="gallery" aria-label="肖像画の一覧">
</section>
<section id="lower">
<div id="intro">
<p>ヒントを読んで<br>当てはまる人を選ぼう。<br>2回間違えるとゲーム終了！</p>
<button id="start" class="primary" disabled>読み込み中…</button>
</div>
<div id="playing" hidden>
<div id="clues" aria-label="ヒント">
</div>
<p id="feedback" role="status" aria-live="polite">
</p>
<svg id="celebration" viewBox="0 0 330 90" aria-hidden="true" hidden>
<g fill="none" stroke="#5d5548" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">
<g class="popper">
<path d="M111 77 L116 55 L131 68 Z" fill="#d9aa8a"/>
<path d="M114 70 L122 73 M116 63 L127 69"/>
<path d="M116 55 Q124 55 131 68" fill="#e9d790"/>
</g>
<g class="confetti" style="--dx:-13px;--dy:-22px;--turn:-26deg">
<path d="M122 45 q-7 -6 -5 -12 q5 -6 8 -1 q2 6 -6 9" stroke="#8a9dad"/>
</g>
<g class="confetti" style="--dx:10px;--dy:-31px;--turn:32deg">
<path d="M146 39 l2 -6 3 5 6 1 -5 3 1 6 -5 -3 -4 2 1 -5 -4 -3 Z" fill="#dfc66e"/>
</g>
<g class="confetti" style="--dx:19px;--dy:-20px;--turn:-34deg">
<path d="M170 40 l4 -2 4 7 -4 2 Z" fill="#bd7f75"/>
</g>
<g class="confetti" style="--dx:32px;--dy:-11px;--turn:44deg">
<path d="M222 44 q6 -7 10 -3 q4 5 -2 7 q-4 2 -1 8" stroke="#b88973"/>
</g>
<g class="confetti" style="--dx:29px;--dy:3px;--turn:-20deg">
<path d="M243 61 l5 -4 4 5 -5 3 Z" fill="#91a6b5"/>
</g>
<g class="confetti" style="--dx:-20px;--dy:-5px;--turn:18deg">
<path d="M101 56 l4 -3 3 5 -4 2 Z" fill="#dfc66e"/>
</g>
<g class="confetti" style="--dx:8px;--dy:-13px;--turn:30deg">
<path d="M204 28 l1 -4 2 4 4 1 -4 2 -1 4 -2 -4 -4 -1 Z" fill="#d3b5c4"/>
</g>
</g>
</svg>
<button id="confirm" class="primary" disabled>絵を選ぼう</button>
</div>
</section>
<section id="result" hidden aria-labelledby="result-title">
<div id="result-art" class="result-art" aria-hidden="true">
</div>
<svg id="result-party" viewBox="0 0 330 290" aria-hidden="true" hidden>
<g fill="none" stroke="#655747" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">
<g class="result-popper">
<path d="M29 271 L41 240 L61 256 Z" fill="#d9aa8a"/>
<path d="M33 262 L42 266 M36 253 L51 261 M39 245 L57 257"/>
<path d="M41 240 Q54 240 61 256 Q47 252 41 240" fill="#e9d790"/>
</g>
<g class="result-spark" style="--dx:-12px;--dy:-10px;--turn:-17deg;--delay:0ms">
<path d="M49 66 l3 -9 5 7 9 1 -7 6 1 9 -8 -5 -8 4 2 -8 -6 -6 Z" fill="#dfc66e"/>
</g>
<g class="result-spark" style="--dx:8px;--dy:-15px;--turn:20deg;--delay:70ms">
<path d="M157 16 l3 -9 5 7 9 1 -7 6 1 9 -8 -5 -8 4 2 -8 -6 -6 Z" fill="#dfc66e"/>
</g>
<g class="result-spark" style="--dx:14px;--dy:-10px;--turn:24deg;--delay:130ms">
<path d="M278 91 l3 -8 4 7 8 1 -6 5 1 8 -7 -4 -7 3 2 -7 -6 -5 Z" fill="#dfc66e"/>
</g>
<g class="result-spark" style="--dx:-8px;--dy:-18px;--turn:-15deg;--delay:60ms">
<path d="M88 23 q-9 -11 -15 -5 q-6 7 3 11 q9 3 10 -4" stroke="#91a6b5"/>
</g>
<g class="result-spark" style="--dx:12px;--dy:-14px;--turn:16deg;--delay:180ms">
<path d="M234 35 q12 -10 17 -3 q5 8 -5 10 q-8 0 -4 9" stroke="#bd7f75"/>
</g>
<g class="result-spark" style="--dx:-14px;--dy:-5px;--turn:-20deg;--delay:100ms">
<path d="M38 123 q-11 -7 -13 1 q-2 9 7 6 q8 -3 5 7 q-2 6 -7 9" stroke="#b88973"/>
</g>
<g class="result-spark" style="--dx:16px;--dy:-3px;--turn:26deg;--delay:90ms">
<path d="M284 158 q13 -6 16 3 q1 6 -6 7 q-9 -1 -5 9" stroke="#91a6b5"/>
</g>
<g class="result-spark" style="--dx:-12px;--dy:9px;--turn:-24deg;--delay:160ms">
<path d="M42 187 l7 -3 4 10 -6 3 Z" fill="#91a6b5"/>
</g>
<g class="result-spark" style="--dx:11px;--dy:12px;--turn:22deg;--delay:140ms">
<path d="M273 224 l7 -3 4 9 -7 3 Z" fill="#bd7f75"/>
</g>
<g class="result-spark" style="--dx:-9px;--dy:-13px;--turn:-23deg;--delay:120ms">
<path d="M111 8 l6 -2 3 8 -6 2 Z" fill="#bd7f75"/>
</g>
<g class="result-spark" style="--dx:14px;--dy:-9px;--turn:32deg;--delay:40ms">
<path d="M292 48 l6 -3 4 7 -6 3 Z" fill="#91a6b5"/>
</g>
<g class="result-spark" style="--dx:9px;--dy:14px;--turn:15deg;--delay:210ms">
<path d="M231 273 l2 -7 4 5 7 1 -5 4 1 7 -6 -4 -6 3 2 -6 -5 -4 Z" fill="#e1c978"/>
</g>
<g class="result-spark" style="--dx:-8px;--dy:10px;--turn:-18deg;--delay:190ms">
<path d="M83 267 q-6 -5 -11 -1 q-3 5 3 7" stroke="#91a6b5"/>
</g>
</g>
</svg>
<h2 id="result-title">お見事！</h2>
<p id="result-copy">全3ステージクリア！</p>
<button id="replay" class="primary">もう一度遊ぶ</button>
</section>
</main>`;
const root = document.getElementById('root');
const style = document.createElement('style');
style.textContent = GAME_STYLES;
document.head.appendChild(style);
playableReplaceMarkup(root, GAME_MARKUP);
// The build injects the official SFX runtime. This small game adapter keeps
// the approved quiet mix, single cue, cancellation and native mute behavior.
function installPortraitSound() {
  const sfx = window.SFX;
  if (!sfx) return {
    play() {},
    reset() {},
    setActive() {}
  };
  window.SFX.register({
    gallery_open: {
      path: './assets/sfx_gallery_open.mp3',
      gain: 0.32
    },
    frame_select: {
      path: './assets/sfx_frame_select.mp3',
      gain: 0.32
    },
    answer_correct: {
      path: './assets/sfx_answer_correct.mp3',
      gain: 0.32
    },
    answer_wrong: {
      path: './assets/sfx_answer_wrong.mp3',
      gain: 0.32
    },
    next_gallery: {
      path: './assets/sfx_next_gallery.mp3',
      gain: 0.32
    },
    gallery_complete: {
      path: './assets/sfx_gallery_complete.mp3',
      gain: 0.32
    },
    gallery_failed: {
      path: './assets/sfx_gallery_failed.mp3',
      gain: 0.32
    }
  });
  let active = true,
    paused = false,
    epoch = 0,
    serial = 0;
  const loading = new Map(),
    last = new Map();
  const root = document.documentElement;
  function fadeVoices() {
    for (const [key, voice] of Object.entries(sfx.activeByKey)) {
      delete sfx.activeByKey[key];
      try {
        const t = sfx.ctx.currentTime,
          gain = voice.gainNode.gain;
        gain.cancelScheduledValues(t);
        gain.setValueAtTime(Math.max(0.0001, gain.value), t);
        gain.linearRampToValueAtTime(0.0001, t + 0.015);
        voice.src.stop(t + 0.02);
      } catch (_) {
        try {
          voice.src.stop();
        } catch (_) {}
      }
    }
  }
  function cancel() {
    epoch++;
    serial++;
    fadeVoices();
  }
  function sync() {
    const off = !active || document.hidden || Boolean(window.PlayablePreviewAudioGate) && root.dataset.previewAudio !== 'on';
    if (off && !paused) cancel();
    paused = off;
  }
  // Preserve the host-facing mute API and invalidate an in-flight cue too.
  const setMuted = sfx.setMuted.bind(sfx);
  sfx.setMuted = value => {
    if (value) cancel();
    setMuted(value);
  };
  new MutationObserver(sync).observe(root, {
    attributes: true,
    attributeFilter: ['data-preview-audio']
  });
  document.addEventListener('visibilitychange', sync);
  window.addEventListener('pagehide', () => {
    active = false;
    sync();
  });
  function play(key, once = false) {
    sync();
    if (paused || sfx.muted) return;
    const now = performance.now();
    if (now - (last.get(key) ?? -Infinity) < 110) return;
    last.set(key, now);
    const requestedEpoch = epoch,
      requestedSerial = ++serial;
    const valid = () => requestedEpoch === epoch && requestedSerial === serial && !paused && !sfx.muted && !document.hidden && sfx.ctx?.state === 'running';
    const emit = () => {
      if (!valid()) return;
      fadeVoices();
      if (once) window.SFX.playOnce(key);else window.SFX.play(key);
    };
    if (sfx.ctx?.state === 'running' && (sfx.buffers[key] || sfx.fallbackKeys[key])) {
      emit();
      return;
    }
    Promise.resolve(sfx.unlock()).then(ok => {
      if (!ok || !valid()) return;
      if (!loading.has(key)) loading.set(key, sfx.load(key));
      return loading.get(key).then(() => {
        sync();
        emit();
      });
    }).catch(() => {});
  }
  sync();
  return Object.freeze({
    play,
    reset() {
      cancel();
      sfx.reset();
      last.clear();
    },
    setActive(value) {
      active = Boolean(value);
      sync();
    }
  });
}
let booting = false;
async function boot() {
  if (booting) return;
  booting = true;
  const retry = document.getElementById('load-retry');
  retry.hidden = true;
  const controller = new AbortController(),
    timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch('./game.config.json', {
      cache: 'no-store',
      signal: controller.signal
    });
    if (!response.ok) throw Error('設定を読み込めませんでした。');
    const raw = await response.json(),
      cfg = {
        ...defaults
      };
    for (const group of ['tweaks', 'texts', 'images']) for (const item of raw[group] || []) {
      if (item && typeof item.id === 'string') cfg[item.id] = item.value ?? item.path ?? item.default;
    }
    window.PortraitConfig = Object.freeze({
      locale: raw.playable.content_locale,
      autoAdvanceMs: Number(cfg.AUTO_ADVANCE_MS),
      replayFontSizePx: Number(cfg.REPLAY_FONT_SIZE)
    });
    document.documentElement.lang = raw.playable.content_locale;
    document.title = String(cfg.GAME_TITLE);
    document.querySelector('h1').textContent = cfg.GAME_TITLE;
    document.getElementById('stage').setAttribute('aria-label', cfg.GAME_TITLE);
    document.documentElement.style.setProperty('--replay-font-size', cfg.REPLAY_FONT_SIZE + 'px');
    document.documentElement.style.setProperty('--portrait-atlas', `url("${cfg.PORTRAITS}")`);
    document.documentElement.style.setProperty('--clue-divider', `url("${cfg.CLUE_DIVIDER}")`);
    window.PortraitSound = installPortraitSound();
    (() => {
      "use strict";

      const people = [{
        "id": "ruby",
        "sheet": 0,
        "x": 8.08,
        "y": 4.6,
        "glasses": false,
        "pattern": "dots",
        "frame": "square",
        "hat": "red",
        "holding": "none",
        "description": "トマトのベレー帽、黄色い水玉のブラウス、黒いボブ、眼鏡なし"
      }, {
        "id": "milo",
        "sheet": 0,
        "x": 49.75,
        "y": 4.6,
        "glasses": true,
        "pattern": "stripes",
        "frame": "oval",
        "hat": "purple",
        "holding": "book",
        "description": "月の帽子、丸眼鏡、青いしま模様、開いた本"
      }, {
        "id": "flora",
        "sheet": 0,
        "x": 92,
        "y": 4.6,
        "glasses": false,
        "pattern": "stripes",
        "frame": "square",
        "hat": "yellow",
        "holding": "flower",
        "description": "花の帽子、オレンジの巻き髪、紫のしま模様、チューリップ、眼鏡なし"
      }, {
        "id": "otto",
        "sheet": 0,
        "x": 8.08,
        "y": 96.5,
        "glasses": true,
        "pattern": "stripes",
        "frame": "oval",
        "hat": "blue",
        "holding": "none",
        "description": "雲の帽子、丸眼鏡、白髪、赤いボーダーのシャツ"
      }, {
        "id": "bea",
        "sheet": 0,
        "x": 49.75,
        "y": 96.5,
        "glasses": true,
        "pattern": "dots",
        "frame": "square",
        "hat": "green",
        "holding": "net",
        "description": "ガの飾りがある緑の帽子、丸眼鏡、赤い水玉のブラウス、虫取り網"
      }, {
        "id": "jude",
        "sheet": 0,
        "x": 92,
        "y": 96.5,
        "glasses": false,
        "pattern": "dots",
        "frame": "oval",
        "hat": "yellow",
        "holding": "trumpet",
        "description": "星の帽子、青い巻き髪、緑の水玉ジャケット、トランペット、眼鏡なし"
      }, {
        "id": "pear_cup",
        "sheet": 1,
        "x": 8.08,
        "y": 4.6,
        "glasses": true,
        "pattern": "stripes",
        "frame": "square",
        "hat": "yellow",
        "holding": "cup",
        "description": "洋梨の帽子、丸眼鏡、青いしま模様のブラウス、赤いカップ"
      }, {
        "id": "fish_book",
        "sheet": 1,
        "x": 49.75,
        "y": 4.6,
        "glasses": false,
        "pattern": "dots",
        "frame": "oval",
        "hat": "blue",
        "holding": "book",
        "description": "魚の帽子、赤い巻き髪、黄色い水玉のシャツ、紫の本、眼鏡なし"
      }, {
        "id": "mushroom_key",
        "sheet": 1,
        "x": 92,
        "y": 4.6,
        "glasses": true,
        "pattern": "dots",
        "frame": "square",
        "hat": "red",
        "holding": "key",
        "description": "キノコの帽子、水色のボブ、丸眼鏡、紫の水玉のブラウス、鍵"
      }, {
        "id": "teapot_fan",
        "sheet": 1,
        "x": 8.08,
        "y": 96.5,
        "glasses": false,
        "pattern": "stripes",
        "frame": "oval",
        "hat": "purple",
        "holding": "fan",
        "description": "紫のティーポットの帽子、長い黒い三つ編み、青緑のしま模様、青い扇子、眼鏡なし",
        "art": cfg.TEAPOT_PORTRAIT
      }, {
        "id": "leaf_flower",
        "sheet": 1,
        "x": 49.75,
        "y": 96.5,
        "glasses": true,
        "pattern": "plain",
        "frame": "square",
        "hat": "green",
        "holding": "flower",
        "description": "葉っぱの帽子、丸眼鏡、黄色い無地のシャツ、赤い花"
      }, {
        "id": "party_lens",
        "sheet": 1,
        "x": 92,
        "y": 96.5,
        "glasses": false,
        "pattern": "plain",
        "frame": "oval",
        "hat": "red",
        "holding": "lens",
        "description": "しま模様の三角帽、黒い口ひげ、青い無地のシャツ、虫眼鏡、眼鏡なし"
      }, {
        "id": "mushroom_cup",
        "sheet": 2,
        "x": 8.08,
        "y": 4.6,
        "glasses": false,
        "pattern": "stripes",
        "frame": "square",
        "hat": "red",
        "holding": "cup",
        "description": "キノコの帽子、青い巻き髪、黄色いしま模様、青いカップ、眼鏡なし"
      }, {
        "id": "pear_fan",
        "sheet": 2,
        "x": 49.75,
        "y": 4.6,
        "glasses": true,
        "pattern": "dots",
        "frame": "oval",
        "hat": "yellow",
        "holding": "fan",
        "description": "洋梨の帽子、白いひげ、丸眼鏡、赤い水玉のシャツ、紫の扇子"
      }, {
        "id": "fish_key",
        "sheet": 2,
        "x": 92,
        "y": 4.6,
        "glasses": true,
        "pattern": "stripes",
        "frame": "square",
        "hat": "blue",
        "holding": "key",
        "description": "魚の帽子、黒い三つ編み、丸眼鏡、紫のしま模様、鍵"
      }, {
        "id": "teapot_flower",
        "sheet": 2,
        "x": 8.08,
        "y": 96.5,
        "glasses": false,
        "pattern": "dots",
        "frame": "oval",
        "hat": "purple",
        "holding": "flower",
        "description": "ティーポットの帽子、オレンジのまとめ髪、青い水玉のブラウス、黄色い花、眼鏡なし"
      }, {
        "id": "leaf_book",
        "sheet": 2,
        "x": 49.75,
        "y": 96.5,
        "glasses": false,
        "pattern": "dots",
        "frame": "square",
        "hat": "green",
        "holding": "book",
        "description": "葉っぱの帽子、白い口ひげ、紫の水玉のシャツ、赤い本、眼鏡なし"
      }, {
        "id": "party_spoon",
        "sheet": 2,
        "x": 92,
        "y": 96.5,
        "glasses": true,
        "pattern": "plain",
        "frame": "oval",
        "hat": "red",
        "holding": "spoon",
        "description": "しま模様の三角帽、短い黒髪、丸眼鏡、赤い無地のブラウス、銀のスプーン"
      }];
      const shuffle = list => {
        const out = [...list];
        for (let i = out.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [out[i], out[j]] = [out[j], out[i]];
        }
        return out;
      };
      const trait = (id, text, key, value) => ({
        id,
        text,
        test: p => p[key] === value
      });
      const simple = [trait('glasses', "眼鏡をかけています。", 'glasses', true), trait('no-glasses', "眼鏡はかけていません。", 'glasses', false), trait('spots', "服は水玉模様です。", 'pattern', 'dots'), trait('stripes', "服はしま模様です。", 'pattern', 'stripes'), trait('plain', "服は無地です。", 'pattern', 'plain'), trait('oval', "額はだ円形です。", 'frame', 'oval'), trait('corners', "額は長方形です。", 'frame', 'square'), ...['red', 'yellow', 'blue', 'green', 'purple'].map(color => trait('hat-' + color, `帽子の色は${{
        red: '赤',
        yellow: '黄色',
        blue: '青',
        green: '緑',
        purple: '紫'
      }[color]}です。`, 'hat', color)), ...Object.entries({
        book: "本",
        flower: "花",
        cup: "ティーカップ",
        fan: "扇子",
        key: "鍵",
        lens: "虫眼鏡",
        spoon: "スプーン",
        net: "虫取り網",
        trumpet: "トランペット"
      }).map(([value, label]) => trait('holding-' + value, `${label}を持っています。`, 'holding', value))];
      const reasoning = [{
        id: 'xor-glasses-stripes',
        text: "眼鏡かしま模様の服のどちらか一方だけです。",
        test: p => p.glasses !== (p.pattern === 'stripes'),
        reasoning: true
      }, {
        id: 'xor-oval-spots',
        text: "だ円の額か水玉の服のどちらか一方だけです。",
        test: p => p.frame === 'oval' !== (p.pattern === 'dots'),
        reasoning: true
      }, {
        id: 'xor-glasses-oval',
        text: "眼鏡かだ円の額のどちらか一方だけです。",
        test: p => p.glasses !== (p.frame === 'oval'),
        reasoning: true
      }, {
        id: 'neither-book-flower',
        text: "本も花も持っていません。",
        test: p => !['book', 'flower'].includes(p.holding),
        reasoning: true
      }, {
        id: 'neither-red-blue',
        text: "帽子は赤でも青でもありません。",
        test: p => !['red', 'blue'].includes(p.hat),
        reasoning: true
      }, {
        id: 'xor-glasses-spots',
        text: "眼鏡か水玉の服のどちらか一方だけです。",
        test: p => p.glasses !== (p.pattern === 'dots'),
        reasoning: true
      }, {
        id: 'xor-oval-stripes',
        text: "だ円の額かしま模様の服のどちらか一方だけです。",
        test: p => p.frame === 'oval' !== (p.pattern === 'stripes'),
        reasoning: true
      }, {
        id: 'neither-yellow-purple',
        text: "帽子は黄色でも紫でもありません。",
        test: p => !['yellow', 'purple'].includes(p.hat),
        reasoning: true
      }, {
        id: 'neither-cup-fan',
        text: "カップも扇子も持っていません。",
        test: p => !['cup', 'fan'].includes(p.holding),
        reasoning: true
      }, {
        id: 'neither-key-book',
        text: "鍵も本も持っていません。",
        test: p => !['key', 'book'].includes(p.holding),
        reasoning: true
      }];
      const allMatch = (person, clues) => clues.every(c => c.test(person));
      function options(pool, count, level) {
        const found = [];
        const groups = [];
        if (level === 1) {
          for (let a = 0; a < simple.length; a++) for (let b = a + 1; b < simple.length; b++) for (let c = b + 1; c < simple.length; c++) groups.push([simple[a], simple[b], simple[c]]);
        } else {
          for (let a = 0; a < reasoning.length; a++) for (let b = a + 1; b < reasoning.length; b++) for (let c = b + 1; c < reasoning.length; c++) {
            const group = [reasoning[a], reasoning[b], reasoning[c]],
              exclusive = group.filter(clue => clue.id.startsWith('xor-')).length;
            if (level === 2 && exclusive === 1 || level === 3 && exclusive === 2) groups.push(group);
          }
        }
        for (const clues of groups) {
          const hits = pool.filter(p => allMatch(p, clues));
          for (const answer of hits) {
            const allowed = pool.filter(p => p === answer || !allMatch(p, clues));
            if (allowed.length < count) continue;
            const witnesses = clues.map((_, omitted) => allowed.filter(p => p !== answer && clues.every((c, i) => i === omitted || c.test(p)) && !clues[omitted].test(p)));
            if (witnesses.some(list => !list.length)) continue;
            found.push({
              answer: answer.id,
              clues,
              allowed,
              witnesses
            });
          }
        }
        return found;
      }
      function materialize(option, count, level) {
        const selected = [people.find(p => p.id === option.answer)];
        for (const witnesses of option.witnesses) {
          selected.push(shuffle(witnesses)[0]);
        }
        const unique = [...new Map(selected.map(p => [p.id, p])).values()];
        unique.push(...shuffle(option.allowed.filter(p => !unique.includes(p))).slice(0, count - unique.length));
        return {
          level,
          answer: option.answer,
          clues: option.clues,
          candidates: shuffle(unique)
        };
      }
      const hardOptions = options(people, 6, 3);
      let previous = '';
      function makeDeck() {
        for (const hardOption of shuffle(hardOptions)) {
          const hard = materialize(hardOption, 6, 3);
          const left = people.filter(p => !hard.candidates.includes(p));
          const middleOptions = shuffle(options(left, 6, 2));
          for (const middleOption of middleOptions.slice(0, 30)) {
            const middle = materialize(middleOption, 6, 2);
            const easyPool = left.filter(p => !middle.candidates.includes(p));
            const easyOptions = shuffle(options(easyPool, 6, 1));
            if (!easyOptions.length) continue;
            const easy = materialize(easyOptions[0], 6, 1);
            const deck = [easy, middle, hard],
              signature = deck.map(q => q.answer).join(':');
            if (signature === previous) continue;
            for (const q of deck) {
              if (q.candidates.filter(p => allMatch(p, q.clues)).length !== 1) throw Error('Ambiguous portrait clues');
              if (q.clues.some((_, omitted) => q.candidates.filter(p => q.clues.every((c, i) => i === omitted || c.test(p))).length < 2)) throw Error('Redundant clue');
            }
            previous = signature;
            return deck;
          }
        }
        throw Error('No valid three-level portrait set');
      }
      window.PortraitRules = Object.freeze({
        people,
        shuffle,
        makeDeck,
        allMatch,
        simple,
        reasoning
      });
    })();
    (() => {
      'use strict';

      const sound = window.PortraitSound;
      const MAX_MISTAKES = 2;
      const resultCopy = {
        "counter": "ミス",
        "win": "お見事！",
        "lose": "惜しかった！",
        "winCopy": "全3ステージクリア！",
        "loseCopy": "ミスは2回。最初からやり直そう！",
        "again": "もう一度遊ぶ",
        "restart": "もう一度",
        "intro": "ヒントを読んで<br>当てはまる人を選ぼう。<br>2回間違えるとゲーム終了！"
      };
      resultCopy.again = cfg.PLAY_AGAIN;
      resultCopy.restart = cfg.TRY_AGAIN;
      const $ = id => document.getElementById(id),
        stage = $('stage');
      const {
        people,
        shuffle,
        makeDeck
      } = window.PortraitRules;
      const atlases = [cfg.PORTRAITS, cfg.PORTRAITS_A, cfg.PORTRAITS_B, cfg.TEAPOT_PORTRAIT];
      const params = new URLSearchParams(location.search),
        session = params.get('psession');
      const hosted = parent !== window && params.get('phost') === '1' && /^[a-f0-9]{32}$/.test(session || '');
      document.documentElement.dataset.hosted = String(hosted);
      let sceneVisible = true,
        pageVisible = true,
        loading = false;
      let ready = false,
        mode = 'intro',
        active = !hosted,
        started = false,
        round = 0,
        selection = null,
        solved = false,
        mistakes = 0,
        deck = [],
        order = shuffle(people).slice(0, 6),
        startCount = 0,
        outcome = '',
        resultReadyAt = 0;
      let advanceTimer = null,
        advanceRemaining = 0,
        advanceStarted = 0,
        pendingAdvance = false;
      const post = type => {
        if (hosted) parent.postMessage({
          channel: 'playable-host',
          version: 1,
          type,
          session,
          ...(type === 'ready' ? {
            capabilities: ['activity-v1']
          } : {})
        }, location.origin);
      };
      function fit() {
        const s = getComputedStyle(document.body),
          top = parseFloat(s.paddingTop) || 0,
          bottom = parseFloat(s.paddingBottom) || 0,
          left = parseFloat(s.paddingLeft) || 0,
          right = parseFloat(s.paddingRight) || 0;
        const ratio = Math.min((innerWidth - left - right) / 390, (innerHeight - top - bottom) / 598, 1.5);
        document.documentElement.style.setProperty('--stage-scale', ratio);
        const stageTop = top + (innerHeight - top - bottom - 598 * ratio) / 2;
        stage.querySelector('header').style.top = Math.max(30, (40 + top - stageTop) / ratio) + 'px';
        stage.style.left = `${left + (innerWidth - left - right) / 2}px`;
        stage.style.top = `${top + (innerHeight - top - bottom) / 2}px`;
      }
      function cancelAdvance() {
        clearTimeout(advanceTimer);
        advanceTimer = null;
        pendingAdvance = false;
        advanceRemaining = 0;
        $('celebration').setAttribute('hidden', '');
      }
      function syncAdvance() {
        const running = active && pageVisible && sceneVisible && !document.hidden && mode === 'playing' && solved;
        if (advanceTimer !== null && !running) {
          advanceRemaining = Math.max(0, advanceRemaining - (performance.now() - advanceStarted));
          clearTimeout(advanceTimer);
          advanceTimer = null;
        }
        if (pendingAdvance && running && advanceTimer === null) {
          advanceStarted = performance.now();
          advanceTimer = setTimeout(() => {
            advanceTimer = null;
            advanceRemaining = 0;
            if (!active || document.hidden) return;
            pendingAdvance = false;
            if (round === deck.length - 1) finish();else {
              round++;
              showPuzzle();
              sound.play('next_gallery');
            }
          }, advanceRemaining);
        }
      }
      function classes() {
        sound.setActive(active && pageVisible && sceneVisible && !document.hidden);
        const moving = ready && sceneVisible && pageVisible && !document.hidden && (mode === 'intro' || active);
        stage.className = 'is-' + mode + (moving ? '' : ' is-paused');
        stage.dataset.state = mode;
        stage.dataset.outcome = outcome;
        stage.dataset.round = String(round + 1);
        stage.dataset.solved = String(solved);
        stage.dataset.selection = selection || '';
        stage.dataset.mistakes = String(mistakes);
        stage.dataset.transition = pendingAdvance ? 'pending' : 'idle';
        syncAdvance();
      }
      function gallery() {
        $('gallery').dataset.count = String(order.length);
        playableReplaceMarkup($('gallery'), order.map((p, i) => `<button class="portrait" type="button" data-person="${p.id}" aria-label="この絵を選ぶ　${p.description}" aria-pressed="false" style="--i:${i}" ${mode === 'intro' ? 'disabled' : ''}><span class="portrait-art" style="--px:${p.x}%;--py:${p.y}%;background-image:url('${p.art || atlases[p.sheet]}')${p.art ? ';background-size:100% 100%;background-position:center;clip-path:ellipse(47.5% 48.4% at 50% 50%)' : ''}" role="img" aria-label="${p.description}"></span><span class="check" aria-hidden="true">✓</span></button>`).join(''));
      }
      function progress() {
        playableReplaceMarkup($('progress'), deck.map((q, i) => `<span class="progress-dot ${i < round || i === round && solved ? 'done' : i === round ? 'current' : ''}" aria-label="ステージ ${i + 1}${i < round || i === round && solved ? " クリア" : i === round ? " 挑戦中" : ''}"></span>`).join(''));
        $('progress').setAttribute('aria-label', `ステージ ${round + 1} / ${deck.length}`);
      }
      function showPuzzle() {
        cancelAdvance();
        mode = 'playing';
        selection = null;
        solved = false;
        order = shuffle(deck[round].candidates);
        gallery();
        classes();
        progress();
        $('gallery').classList.remove('solved');
        $('intro').hidden = true;
        $('playing').hidden = false;
        $('result').hidden = true;
        $('progress').hidden = false;
        playableReplaceMarkup($('clues'), deck[round].clues.map(c => `<p class="clue"><span class="clue-mark" aria-hidden="true"></span>${c.text}</p>`).join(''));
        $('feedback').textContent = '';
        $('feedback').className = '';
        $('confirm').hidden = false;
        $('confirm').disabled = true;
        $('confirm').textContent = "絵を選ぼう";
      }
      function start() {
        if (!ready) return;
        if (started) {
          post('started');
          return;
        }
        started = true;
        startCount++;
        active = true;
        if (mode === 'playing' && deck.length) classes();else newGame();
        sound.play('gallery_open');
        post('started');
      }
      function newGame() {
        sound.reset();
        cancelAdvance();
        round = 0;
        mistakes = 0;
        outcome = '';
        $('result-party').setAttribute('hidden', '');
        deck = makeDeck();
        showPuzzle();
      }
      function choose(id) {
        if (mode !== 'playing' || solved || !active || document.hidden) return;
        if (selection !== id) sound.play('frame_select');
        selection = id;
        classes();
        $('feedback').textContent = '';
        $('feedback').className = '';
        for (const b of $('gallery').children) {
          b.setAttribute('aria-pressed', String(b.dataset.person === id));
          b.classList.remove('wrong');
        }
        $('confirm').disabled = false;
        $('confirm').textContent = "決定";
      }
      function confirm() {
        if (mode !== 'playing' || !active || document.hidden || solved || !selection) return;
        const q = deck[round],
          p = people.find(x => x.id === selection),
          button = $('gallery').querySelector(`[data-person="${selection}"]`);
        if (q.answer !== selection) {
          mistakes++;
          if (mistakes >= MAX_MISTAKES) {
            finish(false, p);
            return;
          }
          sound.play('answer_wrong');
          button.classList.remove('wrong');
          void button.offsetWidth;
          button.classList.add('wrong');
          const mismatch = q.clues.findIndex(c => !c.test(p));
          $('feedback').textContent = `ヒント ${mismatch + 1} と一致しません。`;
          $('feedback').className = 'warning';
          selection = null;
          button.setAttribute('aria-pressed', 'false');
          $('confirm').disabled = true;
          $('confirm').textContent = "別の絵を選ぼう";
          classes();
          return;
        }
        sound.play('answer_correct');
        solved = true;
        button.classList.add('correct');
        $('gallery').classList.add('solved');
        for (const b of $('gallery').children) b.disabled = true;
        for (const c of $('clues').children) c.classList.add('matched');
        $('feedback').className = 'good';
        $('feedback').textContent = "正解！";
        $('confirm').disabled = true;
        $('confirm').hidden = true;
        $('celebration').removeAttribute('hidden');
        advanceRemaining = window.PortraitConfig.autoAdvanceMs;
        pendingAdvance = true;
        classes();
        progress();
      }
      function finish(won = true, portrait = null) {
        if (mode === 'result') return;
        cancelAdvance();
        mode = 'result';
        selection = null;
        outcome = won ? 'success' : 'failed';
        resultReadyAt = performance.now() + 450;
        $('confirm').disabled = true;
        for (const b of $('gallery').children) b.disabled = true;
        $('result').dataset.outcome = outcome;
        $('result-title').textContent = won ? resultCopy.win : resultCopy.lose;
        $('result-copy').textContent = won ? resultCopy.winCopy : resultCopy.loseCopy;
        $('replay').textContent = won ? resultCopy.again : resultCopy.restart;
        const art = $('result-art');
        art.removeAttribute('style');
        if (!won && portrait) {
          art.style.backgroundImage = `url('${portrait.art || atlases[portrait.sheet]}')`;
          art.style.backgroundPosition = portrait.art ? 'center' : `${portrait.x}% ${portrait.y}%`;
          art.style.backgroundSize = portrait.art ? '100% 100%' : '426.66667% 213.33333%';
          art.style.clipPath = portrait.frame === 'oval' ? 'ellipse(49% 49% at 50% 50%)' : 'none';
        }
        if (won) $('result-party').removeAttribute('hidden');else $('result-party').setAttribute('hidden', '');
        classes();
        $('result').hidden = false;
        sound.play(won ? 'gallery_complete' : 'gallery_failed', true);
        $('replay').focus({
          preventScroll: true
        });
      }
      $('gallery').addEventListener('click', e => {
        const b = e.target.closest('[data-person]');
        if (b) choose(b.dataset.person);
      });
      $('confirm').addEventListener('click', confirm);
      $('start').addEventListener('click', start);
      $('replay').addEventListener('click', () => {
        if (mode === 'result' && active && !document.hidden && performance.now() >= resultReadyAt) {
          newGame();
          sound.play('gallery_open');
        }
      });
      window.addEventListener('resize', fit);
      document.addEventListener('visibilitychange', classes);
      window.addEventListener('pagehide', () => {
        pageVisible = false;
        classes();
      });
      window.addEventListener('pageshow', () => {
        pageVisible = true;
        if (!hosted) active = true;
        classes();
      });
      if ('IntersectionObserver' in window) new IntersectionObserver(entries => {
        sceneVisible = entries[0].isIntersecting;
        classes();
      }).observe(stage);
      window.addEventListener('message', event => {
        const d = event.data;
        if (!hosted || event.source !== parent || event.origin !== location.origin || d?.channel !== 'playable-host' || d.version !== 1 || d.session !== session) return;
        if (d.type === 'init' && ready) post('ready');
        if (d.type === 'start') {
          active = true;
          start();
          classes();
        }
        if (d.type === 'activity') {
          active = Boolean(d.active);
          classes();
        }
      });
      window.PortraitGame = Object.freeze({
        get state() {
          return {
            mode,
            ready,
            round,
            selection,
            solved,
            mistakes,
            active,
            startCount
          };
        }
      });
      fit();
      classes();
      const loadingText = {
        "loading": "準備中…",
        "slow": "絵を読み込んでいます…",
        "error": "絵を読み込めませんでした。",
        "enter": "スタート"
      };
      function waitFor(promise, ms) {
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(Error('Artwork loading timed out')), ms);
          promise.then(v => {
            clearTimeout(timer);
            resolve(v);
          }, e => {
            clearTimeout(timer);
            reject(e);
          });
        });
      }
      async function loadArt(src) {
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const art = new Image();
            art.decoding = 'async';
            art.src = src;
            await waitFor(art.decode(), 15000);
            if (!art.naturalWidth) throw Error('Empty artwork');
            return;
          } catch (error) {
            if (attempt === 1) throw error;
            await new Promise(resolve => setTimeout(resolve, 350));
          }
        }
      }
      async function prepareScene() {
        if (loading || ready) return;
        loading = true;
        $('load-retry').hidden = true;
        $('load-label').textContent = loadingText.loading;
        document.documentElement.dataset.sceneReady = 'false';
        const slowTimer = setTimeout(() => {
          $('load-label').textContent = loadingText.slow;
        }, 8000);
        try {
          await Promise.all([...atlases.map(loadArt), waitFor(document.fonts.load('700 18px "Portrait Hand"'), 15000)]);
          gallery();
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          ready = true;
          document.documentElement.dataset.sceneReady = 'true';
          $('scene-loading').hidden = true;
          // Batch 2: open the real first puzzle; hosted input still waits for start.
          $('start').disabled = false;
          $('start').textContent = loadingText.enter;
          if (hosted) {
            newGame();
            classes();
            post('ready');
          } else start();
        } catch (error) {
          $('load-label').textContent = loadingText.error;
          $('load-retry').hidden = false;
          document.documentElement.dataset.sceneReady = 'error';
          console.error(error);
        } finally {
          clearTimeout(slowTimer);
          loading = false;
        }
      }
      $('load-retry').addEventListener('click', () => {
        if (!loading && !ready) {
          sound.play('gallery_open');
          prepareScene();
        }
      });
      prepareScene();
    })();
  } catch (error) {
    document.getElementById('load-label').textContent = "絵を読み込めませんでした。";
    retry.hidden = false;
    console.error(error);
  } finally {
    clearTimeout(timeout);
    booting = false;
  }
}
document.getElementById('load-retry').addEventListener('click', () => {
  if (!window.PortraitGame) boot();
});
boot();

// Original runtime assets and Config slots retained for static platform pruning.
const EXTRA_ASSET_REFS = {
  "paths": ["./assets/clue-divider.svg", "./assets/fonts/amatic_sc/AmaticSC-Bold.ttf", "./assets/portraits-extra-a.jpg", "./assets/portraits-extra-b.jpg", "./assets/portraits.webp", "./assets/sfx_answer_correct.mp3", "./assets/sfx_answer_wrong.mp3", "./assets/sfx_frame_select.mp3", "./assets/sfx_gallery_complete.mp3", "./assets/sfx_gallery_failed.mp3", "./assets/sfx_gallery_open.mp3", "./assets/sfx_next_gallery.mp3", "./assets/teapot-fan-distinct.jpg"],
  "image_ids": ["PORTRAITS", "PORTRAITS_A", "PORTRAITS_B", "TEAPOT_PORTRAIT", "CLUE_DIVIDER"]
};
void EXTRA_ASSET_REFS;

// Bundled Japanese glyph fallback is part of editable game source.
{
  const css = document.createElement("style");
  css.textContent = "@font-face{font-family:FloraJP;src:url(\"./assets/flora-jp.woff\");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}body,button,input,textarea,select,h1,h2,h3{font-family:FloraJP,system-ui,sans-serif}html[lang=ja]{line-break:strict}";
  document.head.appendChild(css);
}
document.documentElement.lang = "ja";
