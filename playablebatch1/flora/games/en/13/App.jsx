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

// The scene and its styles belong to this editable game module.
const sceneStyles = `html,body{
margin:0;min-height:100%;background:#f8f3e8}
#game{
visibility:hidden}
#game.ready{
visibility:visible}

/* style.css */
@font-face{
font-family:Dolce;src:url('assets/fonts/Poppins-Regular.woff2') format('woff2');font-weight:400;font-display:block}

:root{
--paper:#f8f3e8;--ink:#594735;--green:#647d65;--green-dark:#47634c;--muted:#8b806e;--line:#dfd7c7;--red:#a75f4e;--scale:1;color-scheme:light}

*{
box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{
width:100%;height:100%;overflow:hidden}
body{
padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px);color:var(--ink);font-family:Dolce,'PingFang SC',sans-serif;display:grid;place-items:center;background:#f8f3e8}
button{
font:inherit;touch-action:manipulation;user-select:none;-webkit-user-select:none;cursor:pointer;color:inherit}
button:focus-visible{
outline:2px solid var(--green-dark);outline-offset:3px}
button:disabled{
cursor:default}
#game{
position:absolute;left:calc(50% + (env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px))/2);top:calc(50% + (env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px))/2);width:390px;height:598px;padding:30px 30px 50px;display:grid;grid-template-rows:44px 18px 78px minmax(0,1fr) 44px;gap:10px;transform:translate(-50%,-50%) scale(var(--scale));transform-origin:center;background:transparent}
header{
display:flex;align-items:center;justify-content:space-between}
.tools{
display:flex;gap:1px}
.icon{
width:calc(44px / var(--scale));height:calc(44px / var(--scale));flex-shrink:0;padding:10px;border:0;background:transparent;color:var(--muted);border-radius:22px}
.icon:hover{
background:#eee7d8}
.icon svg{
width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
#stages{
display:flex;align-items:center;gap:8px}
#stages .stage-label{
font-size:14px;color:var(--muted);line-height:18px}
#stages{
justify-content:flex-end}
#prompt{
display:flex;align-items:center;justify-content:space-between;position:relative;min-width:0}
#prompt h2{
font:400 24px/1.17 Georgia,'Times New Roman',serif;margin:3px 0 0;letter-spacing:-.3px}
#prompt p{
font-size:18px;line-height:1.45;margin:0;color:var(--muted)}
#prompt .small{
font-size:13px;line-height:1.45}
#prompt .target-art{
width:92px;height:78px;object-fit:contain;flex-shrink:0}
#prompt .timer{
width:47px;height:47px;position:relative;display:grid;place-items:center;font-size:28px;line-height:1;color:var(--green-dark)}
.timer svg{
position:absolute;inset:0;transform:rotate(-90deg);width:100%;height:100%;stroke-width:2;fill:none}
.timer .ring{
stroke:var(--green);stroke-linecap:round;stroke-dasharray:132;stroke-dashoffset:calc(132 * (1 - var(--time,1)));transition:stroke-dashoffset .2s linear}
.timer .base{
stroke:var(--line)}
#board{
display:grid;grid-template-columns:repeat(3,minmax(0,1fr));grid-template-rows:repeat(3,minmax(0,1fr));gap:4px 7px;align-self:stretch;min-height:0;position:relative;margin:0 -2px}
#board.four{
grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:repeat(2,minmax(0,1fr));gap:8px 8px;padding:4px 0}
#board.six{
grid-template-rows:repeat(2,minmax(0,1fr));gap:8px 6px;padding:18px 0}
.dessert{
position:relative;border:0;background:transparent;padding:0;min-height:44px;min-width:44px;display:flex;align-items:center;justify-content:center;outline-offset:-3px;border-radius:20px}
.dessert::before{
content:'';position:absolute;inset:4% 2%;border-radius:50%;background:#efeadb;opacity:0;transition:opacity .2s}
.dessert:not(:disabled):hover::before{
opacity:.65}
.dessert .food,.dessert .cover{
position:absolute;inset:0;width:100%;height:100%;object-fit:contain;transition:opacity .25s,transform .35s cubic-bezier(.25,.9,.25,1);pointer-events:none}
.dessert .food{
opacity:0;transform:scale(.91);visibility:hidden}
.dessert.revealed .food{
opacity:1;transform:none;visibility:visible}
.dessert.revealed .cover{
opacity:0;transform:translateY(-8px) scale(.94);visibility:hidden}
.dessert.found .food{
opacity:.62;transform:scale(.96)}
.dessert .check{
position:absolute;right:7%;top:14%;border-radius:50%;width:17px;height:17px;display:grid;place-items:center;background:var(--green);color:#fff;font-size:11px;opacity:0;transition:opacity .2s}
.dessert.found .check{
opacity:1}
.dessert.wrong{
animation:wobble .4s}
.dessert.wrong::before{
background:#d29e86;opacity:.19}
#actions{
display:flex;align-items:center;justify-content:space-between;gap:10px}
#actions .counter{
font-size:13px;color:var(--muted);white-space:nowrap}
.action{
height:calc(44px / var(--scale));border:1px solid #c5cfbb;border-radius:25px;background:transparent;color:var(--green-dark);padding:0 20px;font-size:14px;display:inline-flex;align-items:center;justify-content:center;gap:8px;white-space:nowrap}
.action.primary{
background:var(--green-dark);border-color:var(--green-dark);color:#fffaf1;box-shadow:0 3px 0 #3b513e14}
.action:active{
transform:translateY(1px)}
.action:disabled{
opacity:.5}
.action svg{
width:18px;height:18px;stroke:currentColor;stroke-width:1.6;fill:none;stroke-linecap:round;stroke-linejoin:round}
.feedback{
color:var(--red)!important}
.loading-error{
text-align:center;position:absolute;inset:160px 30px 120px;display:grid;place-content:center;gap:20px;background:var(--paper)}
@keyframes wobble{
20%,60%{
transform:translateX(-3px)}
40%,80%{
transform:translateX(3px)}
}
@keyframes appear{
from{
opacity:0;transform:translateY(6px)}
to{
opacity:1;transform:none}
}
@media(prefers-reduced-motion:reduce){
*,*::before{
animation:none!important;transition:none!important}
}




/* R1: One board from observation through celebration. */
#prompt p{
font-family:Georgia,'Times New Roman','Songti SC',serif;font-size:18px;line-height:1.4;letter-spacing:0}

#prompt .memory-cue{
max-width:235px;color:var(--ink);font-size:18px;line-height:1.45}

#prompt .timer{
flex-shrink:0;margin-left:14px}

#actions .counter{
display:flex;flex-direction:column;gap:1px;line-height:1.45;font-size:12px}

#actions .tries{
color:var(--green-dark);font-size:12px}
.last-try{
color:var(--red)!important}

#prompt .encouragement h2{
color:var(--green-dark);margin:0 0 5px}

#prompt .encouragement p{
font-size:18px;color:var(--muted)}

#game[data-phase="celebrate"] .found .food,#game[data-phase="complete"] .found .food{
opacity:1;transform:none}

#game[data-phase="celebrate"] .check,#game[data-phase="complete"] .check{
opacity:0}

.next-note{
font-family:Georgia,'Times New Roman',serif!important;font-size:16px!important;color:var(--green-dark)!important}

#confetti{
position:absolute;left:30px;top:170px;width:330px;height:370px;pointer-events:none;overflow:hidden;z-index:4}

.confetti-piece{
opacity:0;animation:confetti-toss 1.6s cubic-bezier(.15,.65,.45,1) forwards;transform-box:fill-box;transform-origin:center}

@keyframes confetti-toss{
0%{
opacity:0;transform:translate(0,0) rotate(0deg)}
12%{
opacity:1}
45%{
opacity:1;transform:translate(var(--dx),var(--dy)) rotate(var(--turn))}
85%{
opacity:.8}
100%{
opacity:0;transform:translate(var(--dx),var(--drop)) rotate(calc(var(--turn) * 2))}
}

@media(prefers-reduced-motion:reduce){
.confetti-piece{
opacity:.65;transform:translate(var(--dx),var(--dy))}
}


/* R2: actual moving lids, one target per shuffle. */
#board.shell{
display:block;padding:0;margin:0;position:relative}

.shell .dessert{
position:absolute;left:0;top:0;will-change:transform;transition:none}

.shell .dessert.wrong{
animation:none}

.shell .dessert.target::before{
opacity:.8;background:transparent;border:1.5px dashed #a6b592;inset:5% 1%;border-radius:50%}

.shell .dessert .food{
opacity:0}
.shell .dessert.revealed .food{
opacity:1}

.shell .dessert.revealed .cover{
visibility:visible;opacity:0;transform:translateY(-12px) scale(.96)}

.shell .dessert:not(.revealed) .cover{
visibility:visible;opacity:1;transform:none}

#game[data-phase="celebrate"] .target::before,#game[data-phase="complete"] .target::before{
border-style:solid;opacity:.55}

.small-cue{
font:16px Georgia,'Times New Roman',serif;color:var(--muted)}


#actions .counter{
font-size:calc(14px / var(--scale))}

#game[data-phase="complete"] #actions .counter{
font-size:calc(12px / var(--scale))}


#game[data-phase="observe"] .food,#game[data-phase="observe"] .cover{
transition:none}


/* R3: a compact header and a single final action. */
#game{
grid-template-rows:44px 78px minmax(0,1fr) 44px;gap:16px}

header{
justify-content:initial;gap:12px}

header #stages{
flex:none;gap:0;margin-right:auto}

header .icon{
margin-right:-10px}

#game[data-phase="complete"] #actions{
justify-content:center}


/* R6: a quiet hand-drawn memory clock replaces the Shuffle button. */
.memory-countdown{
display:flex;align-items:center;gap:10px;color:var(--green-dark);--remaining:1}

.countdown-caption{
font:400 16px/1 Georgia,'Times New Roman',serif;color:var(--muted)}

.memory-clock{
position:relative;width:calc(44px / var(--scale));height:calc(44px / var(--scale));display:grid;place-items:center;flex:none}

.memory-clock svg{
position:absolute;inset:0;width:100%;height:100%;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}

.clock-base{
stroke:var(--line)}

.clock-progress{
stroke:var(--green);stroke-dasharray:100;stroke-dashoffset:calc(100 * (1 - var(--remaining)))}

.clock-number{
font:400 calc(24px / var(--scale))/1 Georgia,'Times New Roman',serif;transform:translateY(-1px);font-variant-numeric:lining-nums tabular-nums}

`;
const sceneMarkup = `<main id="game" aria-label="Dessert Shuffle">
<header><nav id="stages" aria-label="Level progress"></nav><button id="sound" class="icon" aria-label="Turn sound on" aria-pressed="false"></button></header>
<section id="prompt" aria-live="polite"></section>
<section id="board" aria-label="Dessert positions"></section>
<footer id="actions"></footer>
<svg id="confetti" viewBox="0 0 330 370" aria-hidden="true" preserveAspectRatio="none"></svg>
</main>
<noscript><p style="text-align:center;padding:30px;color:#594735">Please enable JavaScript to play.</p></noscript>`;
const labelKeys = {
  "Please enable JavaScript to play.": "LABEL_1",
  "Dessert positions": "LABEL_2",
  "Level progress": "LABEL_3",
  "Turn sound on": "LABEL_4",
  "Dessert Shuffle": "GAME_TITLE"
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
  document.title = textSettings.GAME_TITLE || "Dessert Shuffle";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);

  // audio.js
  (function install_audio_js() {
    /* Dolce Memoria V3 — local sound polish. No assets, timers or RNG shared with gameplay. */
    'use strict';

    (() => {
      const C = 261.63,
        E = 329.63,
        G = 392;
      // Soft mallet notes, a low wooden body and a filtered brush share one quiet mix.
      function score(kind, detail = {}) {
        const notes = [],
          brushes = [];
        const note = (f, at = 0, length = .28, level = .11, end = f) => notes.push({
          f,
          at,
          length,
          level,
          end
        });
        if (kind === 'tap') note(G, 0, .18, .085, G * 1.12);
        if (kind === 'countdown') {
          const f = [G, E, C][Math.max(0, Math.min(2, (detail.seconds || 3) - 1))];
          note(f * 2, 0, .29, .095);
          note(f, 0, .16, .045);
        }
        if (kind === 'cover') {
          note(196, 0, .17, .07, 147);
          brushes.push({
            at: 0,
            length: .14,
            level: .045,
            from: 950,
            to: 480
          });
        }
        if (kind === 'shuffle') {
          const d = Math.max(.15, Math.min(.5, (detail.duration || 300) / 1000));
          const f = [294, 330, 294, 262][(detail.index || 0) % 4];
          brushes.push({
            at: 0,
            length: d * .82,
            level: .045,
            from: 650,
            to: 1300
          });
          note(f, 0, .13, .055, f * 1.16);
          note(f * .75, d * .72, .12, .045);
        }
        if (kind === 'select') {
          note(480, 0, .14, .08, 620);
          note(240, 0, .1, .035);
        }
        if (kind === 'correct') {
          note(E * 2, .06, .27, .10);
          note(G * 2, .17, .30, .10);
        }
        if (kind === 'wrong') {
          note(E, .06, .32, .10, C);
          note(C, .21, .35, .055);
        }
        if (kind === 'stage') {
          note(C * 2, 0, .4, .085);
          note(E * 2, .105, .42, .08);
          note(G * 2, .21, .48, .075);
          note(C, .0, .55, .05);
        }
        if (kind === 'fail') {
          note(G, 0, .36, .085);
          note(E, .16, .4, .075);
          note(C, .34, .56, .075);
        }
        if (kind === 'complete') {
          note(C * 2, 0, .42, .09);
          note(E * 2, .12, .44, .085);
          note(G * 2, .24, .45, .08);
          note(C * 4, .43, .67, .065);
          note(C, .43, .7, .065);
          note(E * 2, .43, .65, .035);
        }
        return {
          notes,
          brushes
        };
      }
      function createMix(ctx) {
        const input = ctx.createGain(),
          lowpass = ctx.createBiquadFilter(),
          compressor = ctx.createDynamicsCompressor(),
          ceiling = ctx.createWaveShaper();
        input.gain.value = .68;
        lowpass.type = 'lowpass';
        lowpass.frequency.value = 3200;
        lowpass.Q.value = .45;
        compressor.threshold.value = -18;
        compressor.knee.value = 12;
        compressor.ratio.value = 5;
        compressor.attack.value = .003;
        compressor.release.value = .12;
        // A final soft ceiling bounds even pathological event overlaps below full scale.
        ceiling.curve = Float32Array.from({
          length: 4097
        }, (_, i) => .8 * Math.tanh((i / 2048 - 1) / .8));
        input.connect(lowpass);
        lowpass.connect(compressor);
        compressor.connect(ceiling);
        ceiling.connect(ctx.destination);
        return {
          input,
          nodes: [input, lowpass, compressor, ceiling]
        };
      }
      function synth(ctx, output, kind, detail = {}, at = ctx.currentTime) {
        const bus = ctx.createGain(),
          nodes = [bus],
          sources = [];
        bus.connect(output);
        let end = at;
        function envelope(peak, start, length, attack) {
          const g = ctx.createGain();
          g.gain.setValueAtTime(0, start);
          g.gain.linearRampToValueAtTime(peak, start + attack);
          g.gain.exponentialRampToValueAtTime(.00001, start + length - .015);
          g.gain.linearRampToValueAtTime(0, start + length);
          g.connect(bus);
          nodes.push(g);
          return g;
        }
        const data = score(kind, detail);
        for (const n of data.notes) {
          // Fundamental with a very quiet octave gives a rounded, plucked wooden timbre.
          for (const [ratio, level, decay] of [[1, 1, 1], [2, .18, .6]]) {
            const t = at + n.at,
              len = n.length * decay,
              o = ctx.createOscillator(),
              g = envelope(n.level * level, t, len, .009);
            o.type = 'sine';
            o.frequency.setValueAtTime(n.f * ratio, t);
            o.frequency.exponentialRampToValueAtTime(n.end * ratio, t + len * .75);
            o.connect(g);
            o.start(t);
            o.stop(t + len + .003);
            sources.push(o);
            nodes.push(o);
            end = Math.max(end, t + len + .003);
          }
        }
        for (const b of data.brushes) {
          const t = at + b.at,
            buffer = ctx.createBuffer(1, Math.ceil(b.length * ctx.sampleRate), ctx.sampleRate),
            samples = buffer.getChannelData(0);
          let seed = 1927;
          for (let i = 0; i < samples.length; i++) {
            seed = Math.imul(seed, 1664525) + 1013904223 >>> 0;
            samples[i] = seed / 2147483648 - 1;
          }
          const src = ctx.createBufferSource(),
            filter = ctx.createBiquadFilter(),
            g = envelope(b.level, t, b.length, Math.min(.04, b.length * .25));
          filter.type = 'bandpass';
          filter.Q.value = .65;
          filter.frequency.setValueAtTime(b.from, t);
          filter.frequency.linearRampToValueAtTime(b.to, t + b.length);
          src.buffer = buffer;
          src.connect(filter);
          filter.connect(g);
          src.start(t);
          src.stop(t + b.length + .003);
          sources.push(src);
          nodes.push(src, filter);
          end = Math.max(end, t + b.length + .003);
        }
        return {
          bus,
          nodes,
          sources,
          end
        };
      }
      function create(options = {}) {
        let ctx = null,
          mix = null,
          enabled = false,
          revision = 0,
          pending = null,
          serial = 0;
        const groups = new Set(),
          last = new Map();
        function disconnect(g) {
          if (g.disposed) return;
          g.disposed = true;
          clearTimeout(g.timer);
          groups.delete(g);
          g.nodes.forEach(n => {
            try {
              n.disconnect();
            } catch {}
          });
        }
        function release(g, fade = true) {
          if (g.disposed) return;
          if (g.releasing) {
            if (!fade) {
              g.sources.forEach(s => {
                try {
                  s.stop(ctx.currentTime);
                } catch {}
              });
              disconnect(g);
            }
            return;
          }
          g.releasing = true;
          const t = ctx.currentTime,
            seconds = fade && ctx.state === 'running' ? .024 : 0;
          g.bus.gain.cancelScheduledValues(t);
          g.bus.gain.setValueAtTime(1, t);
          g.bus.gain.linearRampToValueAtTime(0, t + seconds);
          g.sources.forEach(s => {
            try {
              s.stop(t + seconds);
            } catch {}
          });
          if (seconds) {
            clearTimeout(g.timer);
            g.timer = setTimeout(() => disconnect(g), 35);
          } else disconnect(g);
        }
        function stop() {
          revision++;
          pending = null;
          last.clear();
          serial = 0;
          [...groups].forEach(g => release(g));
        }
        async function unlock() {
          if (!enabled || document.hidden) return false;
          if (ctx?.state === 'closed') {
            stop();
            mix = null;
            ctx = null;
          }
          const token = revision;
          try {
            if (!ctx) {
              const AC = options.contextFactory || (() => new (window.AudioContext || window.webkitAudioContext)());
              ctx = AC();
              mix = createMix(ctx);
              ctx.onstatechange = () => {
                if (ctx.state !== 'running') [...groups].forEach(g => release(g, false));
              };
            }
            if (ctx.state !== 'running') {
              if (!pending) {
                const attempt = Promise.resolve(ctx.resume());
                pending = attempt;
                attempt.finally(() => {
                  if (pending === attempt) pending = null;
                }).catch(() => {});
              }
              await pending;
            }
            return token === revision && enabled && !document.hidden && ctx.state === 'running';
          } catch {
            return false;
          }
        }
        function setEnabled(value) {
          enabled = !!value;
          stop();
          return enabled ? unlock() : Promise.resolve(false);
        }
        function play(kind, detail = {}) {
          // Never enqueue sounds while resume is unresolved: past events are discarded.
          if (!enabled || document.hidden || ctx?.state !== 'running' || !mix) return false;
          const now = ctx.currentTime,
            minGap = kind === 'shuffle' ? .11 : .075;
          if (now - (last.get(kind) ?? -Infinity) < minGap) return false;
          last.set(kind, now);
          if (groups.size >= 6) return false; // Drop excess events instead of clipping an existing tail.
          const g = synth(ctx, mix.input, kind, {
            ...detail,
            index: serial++
          }, now + .004);
          groups.add(g);
          let left = g.sources.length;
          g.sources.forEach(s => {
            s.onended = () => {
              if (--left === 0) disconnect(g);
            };
          });
          g.timer = setTimeout(() => disconnect(g), Math.max(0, (g.end - now) * 1000) + 120);
          return true;
        }
        return {
          setEnabled,
          unlock,
          play,
          stop,
          inspect: () => ({
            enabled,
            state: ctx?.state || 'uncreated',
            groups: groups.size,
            revision
          })
        };
      }
      // Shared renderer uses the exact synthesis and mix that the game plays.
      async function render(events, seconds) {
        const ctx = new OfflineAudioContext(1, Math.ceil(seconds * 48000), 48000),
          mix = createMix(ctx);
        for (const e of events) synth(ctx, mix.input, e.kind, e.detail || {}, e.at);
        return ctx.startRendering();
      }
      window.DolceAudio = {
        create,
        render
      };
    })();
  })();

  // host-start.js
  (function install_host_start_js() {
    const unusedExports = {};
    (function (root, factory) {
      if ('undefined' === 'object' && unusedExports.value) unusedExports.value = factory;else root.PlayableHostV1 = factory;
    })(typeof window === 'object' ? window : globalThis, function connectHost(win, handlers) {
      'use strict';

      let enabled = false,
        session = '',
        requested = false;
      try {
        const params = new URLSearchParams(win.location.search);
        session = params.get('psession') || '';
        enabled = win.parent !== win && /^https?:$/.test(win.location.protocol) && params.getAll('phost').length === 1 && params.get('phost') === '1' && params.getAll('psession').length === 1 && /^[a-f0-9]{32}$/.test(session) && new URL(win.document.referrer).origin === win.location.origin;
      } catch (_) {
        enabled = false;
      }
      function reply(type) {
        win.parent.postMessage({
          channel: 'playable-host',
          version: 1,
          type,
          session,
          phase: handlers.phase()
        }, win.location.origin);
      }
      function receive(event) {
        const message = event.data;
        if (event.source !== win.parent || event.origin !== win.location.origin || !message || typeof message !== 'object' || Array.isArray(message) || message.channel !== 'playable-host' || message.version !== 1 || message.session !== session) return;
        if (message.type === 'init') reply('ready');else if (message.type === 'start' && ['tap-to-play', 'original-view'].includes(message.reason)) {
          if (!requested) {
            // Latch before entering game code: duplicate/reentrant starts never reset a round.
            requested = true;
            handlers.start();
          }
          reply('started');
        }
      }
      if (enabled) {
        win.addEventListener('message', receive);
        reply('ready');
      }
      return Object.freeze({
        enabled,
        get requested() {
          return requested;
        }
      });
    });
  })();

  // idle-demo.js
  (function install_idle_demo_js() {
    const unusedExports = {};
    (function (root, factory) {
      if ('undefined' === 'object' && unusedExports.value) unusedExports.value = factory();else root.DolceIdle = factory();
    })(typeof window === 'object' ? window : globalThis, function () {
      'use strict';

      // This deterministic exhibition has its own clock and two non-level-one treats.
      // It never calls the formal round, shuffle, guess, score or audio functions.
      const PERIOD = 5750;
      function sample(elapsed) {
        const t = (elapsed % PERIOD + PERIOD) % PERIOD;
        const phase = t < 1600 ? 'observe' : t < 2000 ? 'cover' : t < 3950 ? 'shuffle' : t < 4350 ? 'guess' : 'reveal';
        let positions = [0, 1],
          arc = [0, 0];
        if (t >= 2000 && t < 3950) {
          const wave = Math.floor((t - 2000) / 650),
            u = (t - 2000) % 650 / 650;
          const ease = (1 - Math.cos(Math.PI * u)) / 2,
            from = wave % 2;
          positions = from ? [1 - ease, ease] : [ease, 1 - ease];
          arc = [Math.sin(Math.PI * ease) * 42, -Math.sin(Math.PI * ease) * 42];
        } else if (t >= 3950) positions = [1, 0];
        return {
          phase,
          positions,
          arc,
          revealed: phase === 'observe' || phase === 'reveal'
        };
      }
      function create({
        game,
        board,
        prompt,
        actions,
        stages
      }) {
        let elapsed = 0,
          stopped = false,
          lastPhase = '';
        const treats = [{
          id: 'gelato',
          name: 'Gelato'
        }, {
          id: 'panna-cotta',
          name: 'Panna Cotta'
        }];
        stages.replaceChildren();
        actions.replaceChildren();
        board.className = 'shell';
        board.replaceChildren();
        const nodes = treats.map(t => {
          const el = document.createElement('div');
          el.className = 'dessert';
          playableReplaceMarkup(el, `<img class="food" src="assets/${t.id}.svg" alt="${t.name}" draggable="false"><img class="cover" src="assets/cover.svg" alt="" draggable="false">`);
          el.setAttribute('aria-hidden', 'true');
          board.append(el);
          return el;
        });
        playableReplaceMarkup(prompt, '<div><p id="cue">Watch this treat</p><h2>Gelato</h2></div><img class="target-art" src="assets/gelato.svg" alt="Gelato">');
        const cue = prompt.querySelector('#cue');
        function tick(dt = 0) {
          if (stopped) return;
          elapsed += Math.max(0, dt);
          const s = sample(elapsed);
          game.dataset.demoPhase = s.phase;
          game.dataset.demoLoops = String(Math.floor(elapsed / PERIOD));
          const width = 154,
            height = width * 140 / 160,
            gap = board.clientWidth - width,
            y = (board.clientHeight - height) / 2;
          nodes.forEach((el, i) => {
            el.style.width = width + 'px';
            el.style.height = height + 'px';
            el.style.transform = `translate(${s.positions[i] * gap}px,${y + s.arc[i]}px)`;
            el.classList.toggle('revealed', s.revealed);
            el.classList.toggle('target', s.revealed && i === 0);
          });
          if (lastPhase !== s.phase) {
            lastPhase = s.phase;
            cue.textContent = s.phase === 'observe' ? 'Watch this treat' : s.phase === 'cover' ? 'Here it goes…' : s.phase === 'shuffle' ? 'Follow the lid' : s.phase === 'guess' ? 'Where is this treat?' : 'There it is!';
          }
        }
        tick();
        return Object.freeze({
          tick,
          stop() {
            stopped = true;
            board.replaceChildren();
            prompt.replaceChildren();
            actions.replaceChildren();
            delete game.dataset.demoPhase;
            delete game.dataset.demoLoops;
          }
        });
      }
      return Object.freeze({
        PERIOD,
        sample,
        create
      });
    });
  })();

  // game.js
  (function install_game_js() {
    'use strict';

    (() => {
      const items = [['cornetto', 'Cornetto'], ['cannolo', 'Cannolo'], ['biscotti', 'Biscotti'], ['tiramisu', 'Tiramisu'], ['panna-cotta', 'Panna Cotta'], ['gelato', 'Gelato']].map(([id, name]) => ({
        id,
        name
      }));
      const MAX_TRIES = 2,
        MEMORY_MS = 3000;
      const levels = [{
        count: 2,
        swaps: 6,
        duration: 400,
        pause: 35
      }, {
        count: 4,
        swaps: 7,
        duration: 300,
        pause: 30
      }, {
        count: 6,
        swaps: 9,
        duration: 220,
        pause: 25
      }];
      const $ = id => document.getElementById(id),
        game = $('game'),
        board = $('board'),
        prompt = $('prompt'),
        actions = $('actions'),
        confetti = $('confetti');
      const icons = {
        on: '<path d="m11 5-5 4H3v6h3l5 4V5ZM15 8a6 6 0 0 1 0 8M18 5a10 10 0 0 1 0 14"/>',
        off: '<path d="m11 5-5 4H3v6h3l5 4V5ZM16 9l5 6m0-6-5 6"/>'
      };
      const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[name]}</svg>`;
      let level = 0,
        phase = 'loading',
        cards = [],
        targetCard = null,
        mistakes = 0,
        wait = null,
        tween = null,
        swaps = [],
        epoch = 0,
        lastTick = 0,
        clock = 0,
        rememberUntil = 0,
        muted = true,
        countdownSound = 0;
      const audio = window.DolceAudio.create();
      let loaded = false,
        startRequested = false,
        gameStarted = false,
        idle = null,
        formalStarts = 0;
      const host = window.PlayableHostV1(window, {
        start: requestStart,
        phase: () => phase
      });
      game.dataset.hosted = String(host.enabled);
      game.dataset.formalStarts = '0';
      game.dataset.formalClockMs = '0';
      game.dataset.mistakes = '0';
      function requestStart() {
        startRequested = true;
        if (loaded) enterGame();
      }
      function enterGame() {
        if (gameStarted) return;
        gameStarted = true;
        idle?.stop();
        idle = null;
        clock = 0;
        lastTick = performance.now();
        startLevel(0);
      }
      function beginIdle() {
        phase = 'standby';
        game.dataset.phase = phase;
        delete game.dataset.level;
        idle = window.DolceIdle.create({
          game,
          board,
          prompt,
          actions,
          stages: $('stages')
        });
      }
      playableReplaceMarkup($('sound'), icon('off'));
      function fit() {
        const v = window.visualViewport,
          p = getComputedStyle(document.body),
          w = (v ? v.width : innerWidth) - parseFloat(p.paddingLeft) - parseFloat(p.paddingRight),
          h = (v ? v.height : innerHeight) - parseFloat(p.paddingTop) - parseFloat(p.paddingBottom);
        document.documentElement.style.setProperty('--scale', Math.min(1, w / 390, h / 598));
      }
      fit();
      window.addEventListener('resize', fit);
      window.visualViewport?.addEventListener('resize', fit);
      function shuffled(values) {
        const a = [...values];
        for (let i = a.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [a[i], a[j]] = [a[j], a[i]];
        }
        return a;
      }
      function setPhase(p) {
        phase = p;
        game.dataset.phase = p;
        game.dataset.level = String(level + 1);
        game.dataset.mistakes = String(mistakes);
      }
      function schedule(ms, callback) {
        wait = {
          left: ms,
          callback,
          epoch
        };
      }
      function clearWork() {
        epoch++;
        wait = null;
        tween = null;
        swaps = [];
        stopSound();
        confetti.replaceChildren();
      }
      function stage() {
        playableReplaceMarkup($('stages'), `<span class="stage-label">${level + 1}/3</span>`);
      }
      function layout(count) {
        const w = board.clientWidth,
          h = board.clientHeight;
        const cols = count === 6 ? 3 : 2,
          rows = count === 2 ? 1 : 2;
        const width = count === 2 ? 154 : count === 4 ? 104 : 86,
          height = width * 140 / 160;
        const inset = count === 2 ? 0 : count === 4 ? 44 : 34;
        const xGap = (w - 2 * inset - cols * width) / (cols - 1),
          yGap = rows === 1 ? 0 : count === 4 ? 72 : 58;
        const yStart = (h - (rows * height + (rows - 1) * yGap)) / 2;
        return Array.from({
          length: count
        }, (_, i) => ({
          x: inset + i % cols * (width + xGap),
          y: yStart + Math.floor(i / cols) * (height + yGap),
          width,
          height
        }));
      }
      function place(c) {
        const s = layout(cards.length)[c.slot];
        c.el.style.width = s.width + 'px';
        c.el.style.height = s.height + 'px';
        c.el.style.transform = `translate(${s.x}px,${s.y}px)`;
      }
      function renderCards() {
        board.className = 'shell';
        board.replaceChildren();
        cards.forEach(c => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'dessert';
          playableReplaceMarkup(b, `<img class="food" src="assets/${c.id}.svg" alt="" draggable="false"><img class="cover" src="assets/cover.svg" alt="" draggable="false">`);
          c.el = b;
          b.addEventListener('click', () => guess(c));
          board.append(b);
          place(c);
        });
        updateCards();
      }
      function updateCards() {
        cards.forEach(c => {
          const show = phase === 'observe' || phase === 'celebrate' || phase === 'complete' || (phase === 'feedback' || phase === 'failed') && (c === targetCard || c.chosen);
          c.el.classList.toggle('revealed', show);
          c.el.classList.toggle('target', show && c === targetCard);
          c.el.classList.toggle('wrong', !!c.chosen && c !== targetCard);
          c.el.disabled = phase !== 'guess';
          c.el.setAttribute('aria-label', show ? `${c.name}${c === targetCard ? ', target' : ''}, position ${c.slot + 1}` : `Covered dessert ${c.slot + 1}`);
        });
      }
      function drawPrompt() {
        const cue = phase === 'observe' ? 'Watch this treat' : phase === 'cover' ? 'Here it goes…' : phase === 'shuffle' ? 'Follow the lid' : 'Where is this treat?';
        playableReplaceMarkup(prompt, `<div><p id="cue">${cue}</p><h2>${targetCard.name}</h2></div><img class="target-art" src="assets/${targetCard.id}.svg" alt="${targetCard.name}">`);
      }
      function drawActions() {
        playableReplaceMarkup(actions, `<span class="counter${mistakes === MAX_TRIES - 1 ? ' last-try' : ''}">${MAX_TRIES - mistakes} ${mistakes === MAX_TRIES - 1 ? 'try' : 'tries'} left</span>`);
        if (phase === 'observe') {
          const ring = 'M22 3 C32 2 41 10 41 21 C42 32 34 41 23 41 C12 42 3 34 3 23 C2 12 10 3 22 3';
          actions.insertAdjacentHTML('beforeend', `<div class="memory-countdown" id="memory-countdown" role="timer" aria-live="off"><span class="countdown-caption" aria-hidden="true">Remember</span><span class="memory-clock" aria-hidden="true"><svg viewBox="0 0 44 44"><path class="clock-base" d="${ring}"/><path class="clock-progress" pathLength="100" d="${ring}"/></svg><span class="clock-number">3</span></span></div>`);
          updateMemoryClock();
        } else if (phase === 'guess') {
          const p = document.createElement('span');
          p.className = 'small-cue';
          p.textContent = 'Choose one lid';
          actions.append(p);
        }
      }
      function updateMemoryClock() {
        if (phase !== 'observe') return;
        const countdown = $('memory-countdown');
        if (!countdown) return;
        const remaining = Math.max(0, rememberUntil - clock),
          seconds = Math.max(1, Math.ceil(remaining / 1000));
        countdown.style.setProperty('--remaining', Math.min(1, remaining / MEMORY_MS).toFixed(4));
        const digit = countdown.querySelector('.clock-number');
        if (digit.textContent !== String(seconds)) digit.textContent = String(seconds);
        if (remaining > 0 && seconds !== countdownSound) {
          countdownSound = seconds;
          tone('countdown', {
            seconds
          });
        }
        countdown.setAttribute('aria-label', `Remember: ${seconds} ${seconds === 1 ? 'second' : 'seconds'} left`);
      }
      function startAttempt() {
        formalStarts++;
        game.dataset.formalStarts = String(formalStarts);
        clearWork();
        countdownSound = 0;
        const available = items.slice(0, levels[level].count);
        cards = shuffled(available).map((item, slot) => ({
          ...item,
          slot,
          chosen: false
        }));
        targetCard = cards[Math.floor(Math.random() * cards.length)];
        rememberUntil = clock + MEMORY_MS;
        setPhase('observe');
        stage();
        renderCards();
        drawPrompt();
        drawActions();
        schedule(MEMORY_MS, cover);
      }
      function startLevel(n) {
        level = n;
        mistakes = 0;
        startAttempt();
      }
      function cover() {
        if (phase !== 'observe') return;
        setPhase('cover');
        tone('cover');
        updateCards();
        drawPrompt();
        drawActions();
        schedule(500, beginShuffle);
      }
      function beginShuffle() {
        setPhase('shuffle');
        drawPrompt();
        // Disjoint pairs share a wave; adjacent vertical columns are deliberately
        // excluded so their curved paths cannot crowd into one another.
        const patterns = cards.length === 2 ? [[[0, 1]]] : cards.length === 4 ? [[[0, 1], [2, 3]], [[0, 2]], [[1, 3]], [[0, 1]], [[2, 3]]] : [[[0, 1], [3, 4], [2, 5]], [[1, 2], [4, 5], [0, 3]], [[0, 1], [3, 4]], [[1, 2], [4, 5]], [[0, 1], [4, 5]], [[1, 2], [3, 4]], [[0, 3], [2, 5]], [[1, 4]]];
        const rounds = levels[level].swaps + Math.floor(Math.random() * 2);
        let previous = '',
          targetSlot = targetCard.slot,
          movedTargetLast = false;
        for (let i = 0; i < rounds; i++) {
          const available = patterns.filter(p => patterns.length === 1 || JSON.stringify(p) !== previous);
          const moveTarget = i === 0 || !movedTargetLast || Math.random() < .65;
          let preferred = available.filter(p => p.some(pair => pair.includes(targetSlot)) === moveTarget);
          if (i === 0 && cards.length > 2) preferred = available.filter(p => p.length > 1 && p.some(pair => pair.includes(targetSlot)));
          const options = preferred.length ? preferred : available;
          const weighted = options.flatMap(p => Array(p.length * p.length).fill(p));
          const pairs = weighted[Math.floor(Math.random() * weighted.length)];
          const targetPair = pairs.find(p => p.includes(targetSlot));
          movedTargetLast = !!targetPair;
          if (targetPair) targetSlot = targetPair[0] === targetSlot ? targetPair[1] : targetPair[0];
          swaps.push({
            pairs,
            duration: levels[level].duration * (.85 + Math.random() * .3),
            pause: levels[level].pause * (.5 + Math.random())
          });
          previous = JSON.stringify(pairs);
        }
        nextSwap();
      }
      function nextSwap() {
        if (!swaps.length) {
          setPhase('guess');
          cards.forEach(c => {
            c.el.style.zIndex = '';
            place(c);
          });
          updateCards();
          drawPrompt();
          drawActions();
          return;
        }
        const wave = swaps.shift(),
          positions = layout(cards.length);
        const moves = wave.pairs.map(([a, b]) => {
          const ca = cards.find(c => c.slot === a),
            cb = cards.find(c => c.slot === b);
          ca.el.style.zIndex = '2';
          cb.el.style.zIndex = '1';
          return {
            ca,
            cb,
            a,
            b,
            pa: positions[a],
            pb: positions[b]
          };
        });
        tween = {
          moves,
          elapsed: 0,
          duration: wave.duration * (matchMedia('(prefers-reduced-motion: reduce)').matches ? 1.4 : 1),
          pause: wave.pause,
          epoch
        };
        tone('shuffle', {
          duration: tween.duration
        });
      }
      function animateSwap(dt) {
        const t = tween;
        if (!t || t.epoch !== epoch) return;
        t.elapsed += dt;
        const u = Math.min(1, t.elapsed / t.duration),
          ease = (1 - Math.cos(Math.PI * u)) / 2;
        const arc = cards.length === 2 ? 60 : cards.length === 4 ? 44 : 34,
          swing = Math.sin(Math.PI * ease);
        for (const move of t.moves) {
          const dx = move.pb.x - move.pa.x,
            dy = move.pb.y - move.pa.y,
            d = Math.hypot(dx, dy) || 1;
          for (const [c, start, end, side] of [[move.ca, move.pa, move.pb, 1], [move.cb, move.pb, move.pa, -1]]) {
            const x = Math.max(0, Math.min(board.clientWidth - start.width, start.x + (end.x - start.x) * ease - dy / d * arc * swing * side));
            const y = Math.max(0, Math.min(board.clientHeight - start.height, start.y + (end.y - start.y) * ease + dx / d * arc * swing * side));
            c.el.style.transform = `translate(${x}px,${y}px)`;
          }
        }
        if (u === 1) {
          for (const m of t.moves) {
            m.ca.slot = m.b;
            m.cb.slot = m.a;
          }
          for (const m of t.moves) for (const c of [m.ca, m.cb]) {
            c.el.style.zIndex = '';
            place(c);
          }
          tween = null;
          schedule(t.pause, nextSwap);
        }
      }
      function guess(c) {
        if (phase !== 'guess') return;
        setPhase('feedback');
        c.chosen = true;
        tone('select');
        if (c === targetCard) {
          updateCards();
          tone('correct');
          playableReplaceMarkup(prompt, '<div class="encouragement"><h2>You found it!</h2></div>');
          drawActions();
          schedule(350, finishLevel);
        } else {
          mistakes++;
          game.dataset.mistakes = String(mistakes);
          updateCards();
          tone('wrong');
          playableReplaceMarkup(prompt, '<div class="encouragement"><h2>Not this one.</h2><p>Here’s where it was.</p></div>');
          drawActions();
          schedule(1400, () => {
            if (mistakes >= MAX_TRIES) failLevel();else startAttempt();
          });
        }
      }
      function stopSound() {
        audio.stop();
      }
      function tone(kind, detail) {
        audio.play(kind, detail);
      }
      function celebrate() {
        const shapes = ['<path d="M0-6 2-2 6 0 2 2 0 6-2 2-6 0-2-2Z"/>', '<path d="M-4-3Q1-5 4-2L2 4Q-2 5-4 1Z"/>', '<path d="M-4-4Q4-1 0 4" fill="none"/>'];
        const colors = ['#a6b592', '#e7bf77', '#c98c76', '#c9b59a'];
        playableReplaceMarkup(confetti, Array.from({
          length: 30
        }, (_, i) => {
          const side = i % 2 === 0 ? 1 : -1,
            originX = side === 1 ? 24 : 306,
            originY = 110 + i % 5 * 38;
          const dx = side * (18 + Math.random() * 104),
            dy = -(48 + Math.random() * 82),
            drop = 55 + Math.random() * 65;
          return `<g transform="translate(${originX} ${originY})"><g class="confetti-piece" style="--dx:${dx}px;--dy:${dy}px;--drop:${drop}px;--turn:${side * (45 + Math.random() * 150)}deg;animation-delay:${i % 5 * 28}ms" fill="${colors[i % 4]}" stroke="#795d46" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">${shapes[i % 3]}</g></g>`;
        }).join(''));
      }
      function finishLevel() {
        setPhase(level === 2 ? 'complete' : 'celebrate');
        updateCards();
        tone(level === 2 ? 'complete' : 'stage');
        playableReplaceMarkup(prompt, `<div class="encouragement"><h2>${level === 2 ? 'Sweet success!' : 'Well done!'}</h2>${level === 2 ? '<p>You followed every shuffle.</p>' : ''}</div>`);
        playableReplaceMarkup(actions, level === 2 ? '<button class="action primary" id="replay">Play Again</button>' : '<span class="counter next-note">The next tray is on its way…</span>');
        if (level === 2) $('replay').onclick = () => {
          if (phase === 'complete') startLevel(0);
        };
        celebrate();
        schedule(1800, () => {
          if (level < 2) startLevel(level + 1);else confetti.replaceChildren();
        });
      }
      function failLevel() {
        setPhase('failed');
        tone('fail');
        updateCards();
        playableReplaceMarkup(prompt, '<div class="encouragement"><h2>A fresh start?</h2><p>Two tries used. You can do this.</p></div>');
        playableReplaceMarkup(actions, '<span class="counter">A new shuffle awaits.</span><button class="action primary" id="retry">Retry Level</button>');
        $('retry').onclick = () => {
          if (phase === 'failed') startLevel(level);
        };
      }
      function frame(now) {
        const dt = document.hidden ? 0 : Math.max(0, now - lastTick);
        lastTick = now;
        if (idle) {
          idle.tick(dt);
          requestAnimationFrame(frame);
          return;
        }
        if (!gameStarted) {
          requestAnimationFrame(frame);
          return;
        }
        clock += dt;
        game.dataset.formalClockMs = String(Math.round(clock));
        updateMemoryClock();
        if (tween) animateSwap(dt);else if (wait) {
          wait.left -= dt;
          if (wait.left <= 0) {
            const job = wait;
            wait = null;
            if (job.epoch === epoch) job.callback();
          }
        }
        requestAnimationFrame(frame);
      }
      $('sound').onclick = () => {
        muted = !muted;
        playableReplaceMarkup($('sound'), icon(muted ? 'off' : 'on'));
        $('sound').setAttribute('aria-label', muted ? 'Turn sound on' : 'Mute sound');
        $('sound').setAttribute('aria-pressed', String(!muted));
        void audio.setEnabled(!muted).then(ready => {
          if (ready) tone('tap');
        });
      };
      document.addEventListener('pointerdown', () => {
        if (!muted) void audio.unlock();
      }, true);
      document.addEventListener('keydown', () => {
        if (!muted) void audio.unlock();
      }, true);
      document.addEventListener('visibilitychange', () => {
        lastTick = performance.now();
        if (document.hidden) stopSound();else if (!muted) void audio.unlock();
      });
      window.addEventListener('pagehide', () => stopSound());
      window.addEventListener('pageshow', () => {
        lastTick = performance.now();
        if (!muted) void audio.unlock();
      });
      async function boot() {
        try {
          await Promise.all([...items.map(i => i.id), 'cover'].map(id => new Promise((resolve, reject) => {
            const img = new Image();
            img.src = `assets/${id}.svg`;
            img.onload = () => img.decode().then(resolve, reject);
            img.onerror = reject;
          })));
          await document.fonts.ready;
          lastTick = performance.now();
          loaded = true;
          requestAnimationFrame(frame);
          if (host.enabled && !startRequested) beginIdle();else enterGame();
          game.classList.add('ready');
        } catch {
          game.classList.add('ready');
          const e = document.createElement('div');
          e.className = 'loading-error';
          playableReplaceMarkup(e, '<p>The treats could not load.</p><button class="action">Try Again</button>');
          e.querySelector('button').onclick = () => location.reload();
          game.append(e);
        }
      }
      boot();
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
