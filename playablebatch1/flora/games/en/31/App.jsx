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

import { useLayoutEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';

/* English-only fortunes. Order is stable for saved progress. */
const DEFAULT_FORTUNES = [{
  "id": "begin",
  "theme": "A Fresh Start",
  "text": "Tomorrow looks bright."
}, {
  "id": "kindness",
  "theme": "Kindness",
  "text": "Kindness finds its way."
}, {
  "id": "courage",
  "theme": "Courage",
  "text": "Take that little leap."
}, {
  "id": "joy",
  "theme": "Everyday Magic",
  "text": "Magic is in the little things."
}, {
  "id": "trust",
  "theme": "Your Own Pace",
  "text": "Good things take time."
}, {
  "id": "possibility",
  "theme": "Adventure",
  "text": "Say yes to a little adventure."
}, {
  "id": "rest",
  "theme": "Room for Wonder",
  "text": "Leave room for wonder."
}, {
  "id": "connection",
  "theme": "Connection",
  "text": "Someone’s glad you’re here."
}, {
  "id": "curiosity",
  "theme": "Curiosity",
  "text": "Follow your curiosity."
}, {
  "id": "enough",
  "theme": "Just as You Are",
  "text": "The world needs your unique touch."
}, {
  "id": "surprise",
  "theme": "A Sweet Surprise",
  "text": "Make room for a sweet surprise."
}, {
  "id": "progress",
  "theme": "Small Steps",
  "text": "Small steps count too."
}, {
  "id": "shape",
  "theme": "Good Things Ahead",
  "text": "Something good is taking shape."
}, {
  "id": "ideas",
  "theme": "A Ray of Sunshine",
  "text": "Let your ideas shine."
}, {
  "id": "small-joy",
  "theme": "Little Joys",
  "text": "A little joy is on its way."
}, {
  "id": "today",
  "theme": "A New Day",
  "text": "Let today surprise you."
}, {
  "id": "glow",
  "theme": "A Lasting Glow",
  "text": "Your kindness leaves a glow."
}, {
  "id": "open-door",
  "theme": "Open Doors",
  "text": "A new door is opening."
}, {
  "id": "spark",
  "theme": "A Spark",
  "text": "Trust that spark."
}, {
  "id": "room-for-joy",
  "theme": "Room for Joy",
  "text": "Save a little room for joy."
}, {
  "id": "closer",
  "theme": "Getting Closer",
  "text": "You’re closer than you think."
}, {
  "id": "lovely",
  "theme": "Happy Beginnings",
  "text": "Good things start small."
}, {
  "id": "pace",
  "theme": "Your Own Rhythm",
  "text": "Go at your own pace."
}, {
  "id": "kind-word",
  "theme": "Kind Words",
  "text": "One kind word can change someone’s day."
}, {
  "id": "new-paths",
  "theme": "New Paths",
  "text": "New paths, new stories."
}, {
  "id": "brave-yes",
  "theme": "A Brave Yes",
  "text": "Make your next yes a bold one."
}, {
  "id": "blooming",
  "theme": "Quiet Growth",
  "text": "Your hard work is blooming."
}, {
  "id": "ordinary-magic",
  "theme": "A Little Magic",
  "text": "Find magic in every day."
}, {
  "id": "company",
  "theme": "Good Company",
  "text": "Good company brings good luck."
}, {
  "id": "unexpected",
  "theme": "A Happy Detour",
  "text": "A happy detour awaits."
}];
const DEFAULT_COPY = {
  title: "Fortune Cookies",
  instruction: "Tap a cookie to reveal your fortune.",
  opened: n => `${n} ${n === 1 ? "cookie opened" : "cookies opened"} out of 6`,
  cookie: n => `Open cookie ${n}`,
  revisit: n => `Read cookie again: ${n}`,
  opening: "Your fortune awaits…",
  revealTitle: "Your Fortune",
  next: "Another Cookie",
  all: "All Fortunes",
  collectionTitle: "Your Fortunes",
  fresh: "New Cookies",
  back: "Back to Cookies",
  empty: "Six little surprises await.",
  return: "Pick a Cookie",
  done: "You found every fortune!"
};
const PAPER_ATLAS = {
  "width": 1536,
  "height": 512,
  "columns": 4,
  "rows": 2,
  "cell": [384, 256],
  "frames": [{
    "bounds": [135, 90, 244, 206],
    "center": [189.5, 148.0],
    "tile": 0
  }, {
    "bounds": [130, 86, 242, 207],
    "center": [186.0, 146.5]
  }, {
    "bounds": [113, 89, 265, 206],
    "center": [189.0, 147.5],
    "tile": 1
  }, {
    "bounds": [94, 70, 276, 212],
    "center": [185.0, 141.0]
  }, {
    "bounds": [90, 75, 295, 206],
    "center": [192.5, 140.5],
    "tile": 2
  }, {
    "bounds": [64, 79, 305, 205],
    "center": [184.5, 142.0]
  }, {
    "bounds": [53, 77, 321, 204],
    "center": [187.0, 140.5],
    "tile": 3
  }, {
    "bounds": [32, 93, 333, 191],
    "center": [182.5, 142.0]
  }, {
    "bounds": [35, 96, 349, 183],
    "center": [192.0, 139.5],
    "tile": 4
  }, {
    "bounds": [28, 96, 356, 176],
    "center": [192.0, 136.0]
  }, {
    "bounds": [16, 96, 362, 173],
    "center": [189.0, 134.5],
    "tile": 5
  }, {
    "bounds": [12, 102, 369, 165],
    "center": [190.5, 133.5]
  }, {
    "bounds": [15, 104, 367, 164],
    "center": [191.0, 134.0],
    "tile": 6
  }, {
    "bounds": [14, 106, 368, 163],
    "center": [191.0, 134.5]
  }, {
    "bounds": [13, 107, 368, 162],
    "center": [190.5, 134.5]
  }, {
    "bounds": [13, 107, 368, 162],
    "center": [190.5, 134.5],
    "tile": 7
  }]
};

/* Recorded wafer crack + quiet, action-specific cues. No network, codec, autoplay or loop dependency. */
const FortuneAudio = (() => {
  'use strict';

  // CC0 real thin-wafer fracture, trimmed from 0.270–0.590 s; attribution is in asset_manifest.json.
  const crackRate = 44100;
  let crackPCM = new Float32Array(0);
  async function load() {
    const response = await fetch('./assets/audio/cookie-crack-pcm.bin');
    if (!response.ok) throw new Error('Cookie audio unavailable');
    const bytes = new DataView(await response.arrayBuffer());
    crackPCM = new Float32Array(bytes.byteLength / 2);
    for (let i = 0; i < crackPCM.length; i++) crackPCM[i] = bytes.getInt16(i * 2, true) / 32768;
  }
  const durations = {
    select: .045,
    collection: .18,
    fresh: .76,
    crack: .32,
    reveal: .54
  };
  function samples(kind, rate = 44100) {
    const data = new Float32Array(Math.ceil(durations[kind] * rate));
    if (kind === 'crack') {
      for (let i = 0; i < data.length; i++) {
        const at = i * crackRate / rate,
          left = Math.floor(at),
          p = at - left;
        data[i] = (crackPCM[left] || 0) * (1 - p) + (crackPCM[left + 1] || 0) * p;
      }
      return data;
    }
    if (kind === 'fresh') {
      // Three clean, separated ascending notes. A single light octave adds clarity;
      // no detuned layers, chord accents, echoes or noisy transients.
      const notes = [[0, 659.25, .145, 24], [.155, 783.99, .15, 24], [.325, 1046.5, .16, 13]];
      for (let i = 0; i < data.length; i++) {
        const t = i / rate;
        let value = 0;
        for (const [start, hz, strength, decay] of notes) {
          const u = t - start;
          if (u < 0) continue;
          const attack = Math.pow(Math.sin(Math.min(1, u / .005) * Math.PI / 2), 2);
          const body = Math.sin(2 * Math.PI * hz * u) * Math.exp(-u * decay);
          const overtone = .12 * Math.sin(2 * Math.PI * hz * 2 * u) * Math.exp(-u * 42);
          value += strength * attack * (body + overtone);
        }
        data[i] = value * Math.min(1, (data.length - 1 - i) / (rate * .028));
      }
      return data;
    }
    for (let i = 0; i < data.length; i++) {
      const t = i / rate;
      let value = 0;
      if (kind === 'select') {
        // A tiny rounded wood-like tick: fixed pitch, no descending sweep.
        const attack = Math.min(1, t / .002),
          decay = Math.exp(-t * 92);
        value = .14 * attack * decay * (Math.sin(2 * Math.PI * 610 * t) + .16 * Math.sin(2 * Math.PI * 1220 * t));
      } else if (kind === 'collection') {
        // Two soft G5–C6 plucks, only when the fortune collection opens.
        for (const [start, hz, strength] of [[0, 783.99, .13], [.052, 1046.5, .115]]) {
          const u = t - start;
          if (u >= 0) value += strength * Math.min(1, u / .003) * Math.exp(-u * 35) * (Math.sin(2 * Math.PI * hz * u) + .08 * Math.sin(2 * Math.PI * hz * 2 * u));
        }
      } else if (kind === 'reveal') {
        // A short C6–E6 interval, lightly struck and quickly fading.
        for (const [start, hz, strength] of [[0, 1046.5, .14], [.085, 1318.51, .12]]) {
          const u = t - start;
          if (u >= 0) value += strength * Math.min(1, u / .009) * Math.exp(-u * 11) * (Math.sin(2 * Math.PI * hz * u) + .12 * Math.sin(2 * Math.PI * hz * 2 * u));
        }
      }
      data[i] = value * Math.min(1, (data.length - 1 - i) / (rate * .012));
    }
    return data;
  }
  function create(canPlay) {
    let context,
      master,
      generation = 0,
      resumeAttempt = Promise.resolve();
    const buffers = new Map(),
      voices = new Set(),
      last = new Map();
    const allowed = () => !document.hidden && canPlay();
    function stop() {
      generation++;
      for (const voice of voices) {
        try {
          voice.gain.gain.cancelScheduledValues(context.currentTime);
          voice.gain.gain.setTargetAtTime(0, context.currentTime, .003);
          voice.source.stop(context.currentTime + .016);
        } catch (_) {}
      }
      voices.clear();
      last.clear();
    }
    function unlock() {
      if (!allowed()) return Promise.resolve(false);
      try {
        if (!context || context.state === 'closed') {
          const Audio = window.AudioContext || window.webkitAudioContext;
          if (!Audio) return Promise.resolve(false);
          context = new Audio({
            latencyHint: 'interactive'
          });
          master = context.createGain();
          master.gain.value = .5;
          master.connect(context.destination);
          buffers.clear();
          for (const kind of Object.keys(durations)) {
            const pcm = samples(kind, context.sampleRate),
              buffer = context.createBuffer(1, pcm.length, context.sampleRate);
            buffer.getChannelData(0).set(pcm);
            buffers.set(kind, buffer);
          }
        }
        // Called synchronously inside a real click, including after an iOS interruption.
        if (context.state !== 'running') resumeAttempt = context.resume().catch(() => {});
        const silent = context.createBufferSource();
        silent.buffer = context.createBuffer(1, 1, context.sampleRate);
        silent.connect(master);
        silent.onended = () => silent.disconnect();
        silent.start();
        return resumeAttempt.then(() => context.state === 'running');
      } catch (_) {
        return Promise.resolve(false);
      }
    }
    function play(kind, volume = 1) {
      if (!allowed() || !context || !buffers.has(kind)) return;
      const now = performance.now(),
        cooldown = 400;
      if (now - (last.get(kind) ?? -Infinity) < cooldown) return;
      last.set(kind, now);
      const token = generation;
      const start = () => {
        // A slow/blocked resume never queues old clicks for a later gesture.
        if (token !== generation || !allowed() || context.state !== 'running' || performance.now() - now > 400) return;
        try {
          const source = context.createBufferSource(),
            gain = context.createGain();
          gain.gain.value = volume;
          source.buffer = buffers.get(kind);
          source.connect(gain);
          gain.connect(master);
          const voice = {
            source,
            gain
          };
          voices.add(voice);
          source.onended = () => {
            voices.delete(voice);
            source.disconnect();
            gain.disconnect();
          };
          source.start();
        } catch (_) {}
      };
      if (context.state === 'running') start();else resumeAttempt.then(start);
    }
    const pause = () => {
      stop();
      if (context && context.state === 'running') context.suspend().catch(() => {});
    };
    return {
      unlock,
      play,
      stop,
      pause,
      isRunning: () => context?.state === 'running'
    };
  }
  return {
    create,
    samples,
    load
  };
})();
const STYLES = `:root{--paper-texture:url('./assets/paper-uncrumple-atlas.webp')}
@font-face{font-family:FortuneHand;src:url('./assets/FortuneHand.woff2') format('woff2');font-weight:400;font-display:swap}
:root{--safe-top:env(safe-area-inset-top,0px);--safe-bottom:env(safe-area-inset-bottom,0px);--safe-left:env(safe-area-inset-left,0px);--safe-right:env(safe-area-inset-right,0px);--ink:#292727;--muted:#8c8783;--accent:#bc8544;--hand:'FortuneHand',cursive;color-scheme:light}
*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;min-width:240px;overflow:hidden;background:#fff}body{color:var(--ink);font-family:var(--hand);-webkit-font-smoothing:antialiased;touch-action:manipulation}.scene{width:390px;height:598px;position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);transform-origin:center;isolation:isolate;user-select:none}.view{position:absolute;inset:0}[hidden]{display:none!important}button{font:inherit;color:inherit;border:0;background:none;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation}button:focus-visible{outline:2px solid #bc8544;outline-offset:4px}button:disabled{cursor:default}svg{display:block;width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}h1,h2,p{margin:0}.masthead{position:absolute;top:40px;left:84px;right:84px;text-align:center}h1{font:400 28px/1.25 var(--hand);letter-spacing:0}.collection-link{position:absolute;top:30px;right:30px;display:grid;place-items:center;width:44px;height:44px;border:1px solid #e9e6e3;border-radius:50%;color:#47403a;background:#fff}.collection-link:hover{background:#faf7f1}.collection-link>svg{width:20px;height:20px}.counter-badge{position:absolute;right:-1px;bottom:-3px;min-width:22px;padding:0 3px;font:400 11px/17px var(--hand);color:#86643f;background:#faf2e6;border:2px solid #fff;border-radius:10px}#collection-label{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.cookie-grid{position:absolute;top:128px;left:36px;right:36px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-rows:111px;column-gap:22px;row-gap:3px}.cookie-button{position:relative;width:100%;height:111px;display:grid;place-items:center;border-radius:50%;isolation:isolate}.cookie-button:before{content:"";position:absolute;width:70px;height:23px;left:calc(50% - 29px);top:78px;border-radius:50%;background:#8d6036;filter:blur(10px);opacity:.13;transform:rotate(var(--angle))}.cookie-button img{width:114px;height:114px;object-fit:contain;position:relative;transform:rotate(var(--angle)) scale(var(--size));filter:drop-shadow(0 3px 2px #7353290e);transition:transform .2s;pointer-events:none;user-select:none;-webkit-user-drag:none}.cookie-button:hover img{transform:translateY(-4px) rotate(calc(var(--angle) - 2deg)) scale(var(--size))}.cookie-button:active img{transform:rotate(var(--angle)) scale(.97)}.cookie-button.opened img{filter:saturate(.8);opacity:.8}.cookie-check{display:none;position:absolute;right:12px;bottom:1px;width:18px;height:18px;border-radius:50%;background:#fcf1df;border:1px solid #eedbbd;align-items:center;justify-content:center;color:#9b6c34}.cookie-check svg{width:11px;height:11px}.opened .cookie-check{display:flex}.instruction{position:absolute;top:505px;left:30px;right:30px;text-align:center;font:400 20px/1.4 var(--hand);color:#86817d;letter-spacing:0}
.icon-button{width:44px;height:44px;display:grid;place-items:center;border-radius:50%;border:1px solid #e9e6e3;color:#47403a}.icon-button:hover{background:#faf7f1}.back-button{position:absolute;top:30px;left:30px;z-index:9}.reveal-view h2{position:absolute;top:80px;left:30px;right:30px;text-align:center;font:400 28px/1.25 var(--hand);letter-spacing:0}.opening-stage{position:absolute;inset:0;pointer-events:none}.hero-cookie,.cookie-piece{position:absolute;left:85px;top:164px;width:220px;height:220px;transform-origin:center;will-change:transform;user-select:none}.hero-cookie{object-fit:contain;z-index:4;filter:drop-shadow(1px 6px 4px #79603f1b)}.cookie-piece{z-index:3;filter:drop-shadow(1px 4px 3px #70502b18)}.cookie-piece img{width:220px;height:220px;display:block}.left-piece img{clip-path:polygon(0 0,49.7% 0,49.7% 5%,49.1% 7%,49.4% 9%,48.7% 11%,49.1% 13%,48.4% 16%,48.8% 18%,48.2% 21%,48.6% 23%,48.1% 26%,48.5% 29%,48.2% 33%,48.7% 36%,48.5% 40%,49.1% 43%,48.4% 45%,48.7% 47%,47.8% 49%,48% 50%,46.8% 52%,47% 53%,45.6% 55%,45.7% 56%,43.4% 59%,43.8% 61%,40.5% 65%,42% 70%,49% 90%,50% 100%,0 100%)}.right-piece img{clip-path:polygon(50.3% 0,100% 0,100% 100%,50% 100%,50% 70%,53.3% 61%,53.1% 58%,52.5% 56%,52.8% 55%,51.7% 53%,52% 51%,50.9% 49%,51.2% 47%,50.5% 45%,50.8% 43%,50.1% 40%,50.4% 37%,50% 34%,50.5% 31%,50.1% 28%,50.6% 25%,50.2% 22%,50.8% 19%,50.4% 16%,51% 13%,50.6% 10%,51.1% 8%,50.5% 6%)}.cookie-shadow{position:absolute;left:107px;top:335px;width:176px;height:28px;border-radius:50%;background:#74573518;filter:blur(14px)}.crumbs{position:absolute;left:195px;top:272px;z-index:5}.crumb{position:absolute;width:5px;height:4px;background:#c28b40;box-shadow:inset 1px 1px #e6ba6a;clip-path:polygon(0 10%,72% 0,100% 83%,12% 100%);will-change:transform}
/* Photographic stop-motion paper: natural crumpling, fibers and timeworn edges. */
.fortune-paper{position:absolute;left:15px;top:173px;width:360px;height:240px;z-index:6;transform-origin:center;will-change:transform;pointer-events:none}
#reveal-view .fortune-paper{top:161px}
.paper-art{position:absolute;inset:0;width:360px;height:240px;background-image:var(--paper-texture);background-size:1440px 960px;background-repeat:no-repeat;will-change:background-position,transform}
.paper-content{position:absolute;left:16px;right:16px;top:95px;height:50px;display:flex;align-items:center;justify-content:center;transform-origin:center;opacity:0;will-change:opacity,transform}
.fortune-message{font:400 21px/1.15 var(--hand);letter-spacing:0;color:#493a2a;white-space:normal;user-select:text}.reveal-actions{position:absolute;top:484px;left:58px;right:58px;text-align:center}.primary-button{height:46px;width:100%;display:flex;align-items:center;justify-content:center;gap:12px;background:#292727;color:#fff;border:0;border-radius:24px;font:400 19px/1.2 var(--hand);letter-spacing:0;transition:background .16s,transform .16s}.primary-button svg{width:17px;height:17px}.primary-button:hover{background:#46403b}.primary-button:active{transform:scale(.98)}.text-button{margin-top:12px;padding:9px 16px;color:#8c827a;font:400 16px/1.4 var(--hand)}.text-button:hover{color:#6e4d2d;text-decoration:underline}
.collection-view h2{position:absolute;top:82px;left:30px;right:30px;text-align:center;font:400 28px/1.3 var(--hand);letter-spacing:0}.fortune-list{list-style:none;padding:0;margin:0;position:absolute;top:134px;left:30px;right:30px;display:grid;grid-auto-rows:52px;row-gap:10px;align-content:start;overflow:visible}.fortune-list li{position:relative;isolation:isolate;min-height:52px;display:grid;place-items:center;margin:0;padding:4px 12px;background:none;border:0;overflow:clip}
.fortune-list li:not(.empty-note):before{content:"";position:absolute;z-index:-1;left:calc(50% - 174.72px);top:calc(50% - 116.48px);width:349.44px;height:232.96px;background:var(--paper-texture) -1048.32px -232.96px/1397.76px 465.92px no-repeat;transform:translate(1.365px,-5.915px);pointer-events:none}.fortune-list p{font:400 18px/1.12 var(--hand);white-space:normal;color:#493a2a;user-select:text}.fortune-list .empty-note{overflow:visible;background:none;border:0;box-shadow:none;font:400 18px/1.5 var(--hand);color:#8c8783;padding:35px 18px;text-align:center}.fresh-button{position:absolute;bottom:50px;left:58px;width:274px}.live-status{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media(prefers-reduced-motion:reduce){*,*:before,*:after{transition:none!important}}

/* Fresh cotton gingham: near-white ground, clear yarn colors and fine light weave.
   Texture describes clean fabric; no brown grain, patina or distressed edges. */
:root{--cloth-base:#ffffff;--cloth-stripe:rgba(91,150,212,.24);--cloth-weft:rgba(255,255,255,.18);--cloth-warp:rgba(255,255,255,.10);--ui-muted:#687382;--ui-line:#dce4ed}
html,body{
  background-color:var(--cloth-base);
  background-image:
    repeating-linear-gradient(0deg,transparent 0 4px,var(--cloth-weft) 4px 5px),
    repeating-linear-gradient(90deg,transparent 0 4px,var(--cloth-warp) 4px 5px),
    repeating-linear-gradient(0deg,transparent 0 24px,var(--cloth-stripe) 24px 48px),
    repeating-linear-gradient(90deg,transparent 0 24px,var(--cloth-stripe) 24px 48px);
  background-attachment:fixed;
}
.tray-view:before{content:"";position:absolute;left:24px;top:107px;width:342px;height:380px;border-radius:48%;background:radial-gradient(ellipse at 50% 45%,#fff 0 60%,#fafbfd 66%,#eef1f5 69%,#fff 71%,#fafbfc 75%,#e4e9ee 78%,#fff 80%);border:2px solid #fff;box-shadow:0 12px 20px -12px #3d557329,inset 0 0 0 7px #ffffff}
.reveal-view:before{content:"";position:absolute;left:40px;top:155px;width:310px;height:275px;border-radius:50%;background:radial-gradient(ellipse at 50% 45%,#fff 0 62%,#f5f7fa 68%,#fff 71%,#f6f8fa 75%,#e4e9ee 78%,#fff 80%);border:2px solid #fff;box-shadow:0 10px 18px -11px #3d557326}
.instruction{background:none;border:0;box-shadow:none;color:#454c56}
.icon-button,.collection-link{background:#fffffff5;border-color:var(--ui-line);color:#454c56}
.icon-button:hover,.collection-link:hover{background:#fff}
.counter-badge{background:#f4f7fb;color:#56677d}
.collection-view{background:linear-gradient(90deg,#ffffff24,#ffffffa8 12%,#ffffffa8 88%,#ffffff24)}

/* Every collected note fits in the result view. Clip the transparent atlas tile
   inside each row so its unused margins cannot create horizontal scroll areas. */
.collection-view[data-count="6"] h2{top:67px}
.collection-view[data-count="6"] .fortune-list{top:120px;row-gap:8px}
.collection-view[data-count="0"] .fortune-list{display:block}

/* Hand-finished cotton labels: light face, thread-colored stitches and hand ink. */
:root{--label-ink:#486681;--label-edge:#8fa8bf;--label-stitch:#a9bdcf;--label-shadow:#bdcedc}
.primary-button{
  position:relative;isolation:isolate;color:var(--label-ink);background:#fffefc;
  border:1px solid var(--label-edge);border-radius:5px 7px 4px 6px;
  box-shadow:0 2px 0 var(--label-shadow),0 5px 9px #324e6610;
  transform:rotate(-.7deg);font-size:20px;gap:13px;
  transition:transform .16s,box-shadow .16s;
}
.primary-button:before{content:"";position:absolute;inset:4px;z-index:-1;border:1px dashed var(--label-stitch);border-radius:2px 4px 2px 3px;pointer-events:none}
.primary-button svg{width:20px;height:20px;stroke-width:1.65;transform:rotate(-3deg)}
.primary-button:hover{background:#fffefc;transform:translateY(-2px) rotate(-.7deg);box-shadow:0 3px 0 var(--label-shadow),0 7px 12px #324e6612}
.primary-button:active{transform:translateY(1px) rotate(-.7deg);box-shadow:0 1px 0 var(--label-shadow)}
.primary-button:focus-visible,.icon-button:focus-visible,.collection-link:focus-visible{outline:2px solid var(--label-ink);outline-offset:4px}
.icon-button,.collection-link{color:var(--label-ink);border-color:var(--label-edge);border-radius:7px 5px 8px 5px;background:#fffefc;box-shadow:0 2px 0 var(--label-shadow);transform:rotate(-2deg)}
.icon-button:hover,.collection-link:hover{background:#fffefc}
.counter-badge{color:var(--label-ink);background:#fffefc;border-color:#fffefc}

.fresh-button{position:absolute}

/* The feed has a quiet centered title and an illustration-only opening demo.
   The host owns Tap to play; real collection controls appear only after start. */
.scene.is-standby>.view:not(.standby-view){visibility:hidden}
.standby-view{pointer-events:none}
.standby-view .masthead{left:30px;right:30px;text-align:center}

/* Existing poses use one decoded, composited image instead of background repaints. */
.paper-art{background:none;overflow:hidden}
.paper-sprite{position:absolute;left:0;top:0;width:1440px;height:480px;max-width:none;user-select:none;pointer-events:none;will-change:transform}
/* All three plate presentations are true circles. */
.tray-view:before{left:18px;top:120px;width:354px;height:354px;border-radius:50%;background:radial-gradient(circle at 50% 50%,#fff 0 60%,#fafbfd 66%,#eef1f5 69%,#fff 71%,#fafbfc 75%,#e4e9ee 78%,#fff 80%)}
.reveal-view:before{top:137.5px;width:310px;height:310px;border-radius:50%;background:radial-gradient(circle at 50% 50%,#fff 0 62%,#f5f7fa 68%,#fff 71%,#f6f8fa 75%,#e4e9ee 78%,#fff 80%)}
.cookie-grid{top:143px;grid-auto-rows:100px}
.cookie-button,.standby-cell{height:100px}
.cookie-button img{width:106px;height:106px}
.cookie-button:before{top:72px}

/* Standby uses the real 360px paper and 21px handwriting, without miniatures. */
.standby-cell{position:relative;height:100px;display:grid;place-items:center;pointer-events:none}
.standby-cookie{width:106px;height:106px;object-fit:contain;transform:rotate(var(--angle)) scale(var(--size));filter:drop-shadow(0 3px 2px #7353290e);user-select:none}
.standby-hero{position:absolute;inset:0;z-index:2;pointer-events:none}
.standby-hero .hero-cookie,.standby-hero .cookie-piece,.standby-hero .fortune-paper{will-change:transform}

/* Share one centered header row while allowing localized titles to wrap. */
#tray-view>.masthead{top:30px;left:30px;right:30px;display:grid;grid-template-columns:44px minmax(0,1fr) 44px;gap:10px;align-items:center;min-height:44px}
#tray-view>.masthead h1{grid-column:2;grid-row:1}
#tray-view>.masthead .collection-link{position:relative;top:auto;right:auto;grid-column:3;grid-row:1}
`;
const MARKUP = `<main class="scene" id="scene" aria-label="Fortune Cookies">
    <section id="standby-view" class="view tray-view standby-view" hidden>
      <header class="masthead"><h1 id="standby-title">Fortune Cookies</h1></header>
      <div id="standby-grid" class="cookie-grid" aria-hidden="true"></div>
    </section>
    <section id="tray-view" class="view tray-view">
      <header class="masthead">
        
        <h1 id="title">Fortune Cookies</h1>
        
      <button class="collection-link" id="collection-button"><span id="collection-label">0 of 6 cookies opened</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h10l3 3v14H6zM16 3v4h3M9 11h7M9 15h5"/><path d="M3 7v15h12"/></svg><span class="counter-badge" id="counter-badge" aria-hidden="true">0/6</span></button>
      </header>
      <div class="cookie-grid" id="cookie-grid" aria-label="Pick a Cookie"></div>
      <footer class="tray-footer">
        <p class="instruction" id="instruction">Pick a cookie to reveal your fortune.</p>
      </footer>
    </section>

    <section id="reveal-view" class="view reveal-view" hidden aria-labelledby="reveal-title">
      <button class="icon-button back-button" id="back-button" aria-label="Back to Cookies"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 6-6 6 6 6"/></svg></button>
      <h2 id="reveal-title">Your Fortune</h2>
      
      <div class="opening-stage" aria-hidden="true">
        <div class="cookie-shadow" id="cookie-shadow"></div>
        <img id="whole-cookie" class="hero-cookie" src="./assets/cookie.webp" alt="">
        <div class="cookie-piece left-piece" id="left-piece"><img src="./assets/cookie.webp" alt=""></div>
        <div class="cookie-piece right-piece" id="right-piece"><img src="./assets/cookie.webp" alt=""></div>
        <div class="crumbs" id="crumbs"></div>
      </div>
      <article class="fortune-paper" id="fortune-paper" aria-label="Your Fortune">
        <div class="paper-art" id="paper-art" aria-hidden="true"><img class="paper-sprite" id="paper-sprite" src="./assets/paper-uncrumple-atlas.webp" alt="" decoding="async"></div>
        <div class="paper-content" id="paper-content"><p class="fortune-message" id="fortune-message"></p></div>
      </article>
      <div class="reveal-actions" id="reveal-actions" hidden>
        <button class="primary-button" id="next-button">Pick another cookie<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15m-6-6 6 6-6 6"/></svg></button>
      </div>
    </section>

    <section id="collection-view" class="view collection-view" hidden aria-labelledby="collection-title">
      <button class="icon-button back-button" id="collection-back" aria-label="Back to Cookies"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 6-6 6 6 6"/></svg></button>
      <h2 id="collection-title">Fortunes to Keep</h2>
      <ol id="fortune-list" class="fortune-list"></ol>
      <button class="primary-button fresh-button" id="fresh-button">New Cookies<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 9a7 7 0 1 0 0 6M19 4v5h-5"/></svg></button>
    </section>
    <div class="live-status" id="live-status" role="status" aria-live="polite" aria-atomic="true"></div>
  </main>`;
function startGame(configuration) {
  'use strict';

  const $ = id => document.getElementById(id);
  document.documentElement.dataset.cloth = 'blue';
  const subscriptions = [];
  const listen = (target, type, fn, options) => {
    target.addEventListener(type, fn, options);
    subscriptions.push(() => target.removeEventListener(type, fn, options));
  };
  const edits = new Map((configuration.texts || []).filter(item => item && typeof item.id === 'string').map(item => [item.id, item.value ?? item.default]));
  const configId = key => key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^A-Za-z0-9]+/g, '_').toUpperCase();
  const c = {
    ...DEFAULT_COPY
  };
  for (const key of Object.keys(c)) {
    const value = edits.get(configId(key));
    if (typeof value === 'string') c[key] = value;
  }
  const FORTUNES = DEFAULT_FORTUNES.map(f => ({
    ...f,
    text: typeof edits.get(configId('fortune.' + f.id)) === 'string' ? edits.get(configId('fortune.' + f.id)) : f.text
  }));
  const assets = {
    cookie: './assets/cookie.webp',
    paper: './assets/paper-uncrumple-atlas.webp'
  };
  for (const item of configuration.images || []) {
    const path = item.value ?? item.path;
    const key = {
      COOKIE: 'cookie',
      PAPER: 'paper'
    }[item.id];
    if (key && typeof path === 'string' && /^\.?\/assets\//.test(path) && !path.includes('..')) assets[key] = path;
  }
  document.querySelectorAll('#whole-cookie, .cookie-piece img').forEach(img => {
    img.src = assets.cookie;
  });
  document.getElementById('paper-sprite').src = assets.paper;
  document.documentElement.style.setProperty('--paper-texture', `url("${assets.paper}")`);
  const hostParams = new URLSearchParams(location.search),
    hostSession = hostParams.get('psession');
  const hosted = parent !== window && hostParams.get('phost') === '1' && /^[a-f0-9]{32}$/.test(hostSession || '');
  let hostActive = !hosted,
    hostStarted = !hosted,
    sceneReady = false,
    pendingStart = false;
  let hostVisible = true;
  document.documentElement.dataset.sceneReady = 'loading';
  const postHost = type => {
    if (hosted) parent.postMessage({
      channel: 'playable-host',
      version: 1,
      type,
      session: hostSession,
      ...(type === 'ready' ? {
        capabilities: ['activity-v1']
      } : {})
    }, location.origin);
  };
  function setActivity(active) {
    // A new entry always starts at the intact tray, never a paused reveal.
    if (hostActive !== active) resetPlayView();
    hostActive = active;
    $('scene').inert = !active || !sceneReady;
    document.documentElement.dataset.hostActive = String(active);
    const standby = false; // Batch 2 shows the actual intact tray while the host is inactive.
    $('scene').classList.toggle('is-standby', standby);
    $('standby-view').hidden = !standby;
    syncAnimationActivity();
    syncStandby();
  }
  function startFromHost() {
    if (!sceneReady) {
      pendingStart = true;
      return;
    }
    hostStarted = true;
    setActivity(true);
    postHost('started');
  }
  const sound = FortuneAudio.create(() => sceneReady && hostVisible);
  function unlockAudio() {
    const running = sound.isRunning();
    sound.unlock().then(ready => {
      // Start a fresh demo once audio becomes available; never replay missed cues.
      if (!running && ready && hosted && !hostActive) syncStandby();
    });
  }
  const trustedAudioGesture = event => {
    if (event.isTrusted && (!event.key || ['Enter', ' '].includes(event.key))) unlockAudio();
  };
  listen(document, 'click', trustedAudioGesture, true);
  listen(document, 'touchend', trustedAudioGesture, {
    capture: true,
    passive: true
  });
  listen(document, 'keydown', trustedAudioGesture, true);
  if (hosted) {
    try {
      // The same-origin host owns the Tap to play overlay. Unlock synchronously
      // in its trusted gesture without adding any sound or volume control.
      listen(parent.document, 'click', trustedAudioGesture, true);
      listen(parent.document, 'touchend', trustedAudioGesture, {
        capture: true,
        passive: true
      });
      listen(parent.document, 'keydown', trustedAudioGesture, true);
      if (window.frameElement && parent.IntersectionObserver) {
        const observer = new parent.IntersectionObserver(entries => {
          const visible = entries.some(entry => entry.isIntersecting && entry.intersectionRatio > .1);
          if (hostVisible === visible) return;
          hostVisible = visible;
          syncAnimationActivity();
          syncStandby();
        }, {
          threshold: [0, .1]
        });
        observer.observe(window.frameElement);
        subscriptions.push(() => observer.disconnect());
      }
    } catch (_) {/* Standalone or cross-origin hosts still unlock in the game. */}
  }
  const COOKIE_ASSET = assets.cookie;
  const STORAGE_KEY = 'fortune-cookie-b-r3-strip';
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const angles = [-18, 16, 9, -12, -10, 21];
  const sizes = [1.02, .98, .96, 1.04, 1.03, .97];
  let batch,
    opened,
    activeIndex = null,
    frameRequest = 0,
    activeAnimation = null;
  let lastFocus = null,
    currentView = 'tray';
  const views = {
    tray: $('tray-view'),
    reveal: $('reveal-view'),
    collection: $('collection-view')
  };
  function freshBatch(previous) {
    const pool = FORTUNES.map((_, i) => i);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const next = pool.slice(0, 6);
    if (previous && next.every((v, i) => v === previous[i])) [next[0], next[1]] = [next[1], next[0]];
    return next;
  }
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved && Array.isArray(saved.batch) && saved.batch.length === 6 && new Set(saved.batch).size === 6 && saved.batch.every(n => Number.isInteger(n) && n >= 0 && n < FORTUNES.length)) {
      batch = saved.batch;
      opened = new Set((Array.isArray(saved.opened) ? saved.opened : []).filter(n => Number.isInteger(n) && n >= 0 && n < 6));
    }
  } catch (_) {/* Storage is optional; private browsing remains playable. */}
  if (!batch) {
    batch = freshBatch();
    opened = new Set();
  }
  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        batch,
        opened: [...opened]
      }));
    } catch (_) {}
  }
  document.documentElement.lang = 'en';
  document.title = c.title;
  for (const [id, key] of Object.entries({
    'title': 'title',
    'instruction': 'instruction',
    'reveal-title': 'revealTitle',
    'collection-title': 'collectionTitle'
  })) $(id).textContent = c[key];
  ['back-button', 'collection-back'].forEach(id => $(id).setAttribute('aria-label', c.back));
  const arrow = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12.8c5-1 10 .2 16-.8m-5.6-5.1 6 5-5.3 5.5"/></svg>';
  function resize() {
    const style = getComputedStyle(document.documentElement);
    const top = parseFloat(style.getPropertyValue('--safe-top')) || 0;
    const bottom = parseFloat(style.getPropertyValue('--safe-bottom')) || 0;
    const left = parseFloat(style.getPropertyValue('--safe-left')) || 0;
    const right = parseFloat(style.getPropertyValue('--safe-right')) || 0;
    const scale = Math.min((innerWidth - left - right) / 390, (innerHeight - top - bottom) / 598, 1.28);
    $('scene').style.top = `${top + (innerHeight - top - bottom) / 2}px`;
    $('scene').style.left = `${left + (innerWidth - left - right) / 2}px`;
    $('scene').style.transform = `translate(-50%,-50%) scale(${scale})`;
    const sceneTop = top + (innerHeight - top - bottom - 598 * scale) / 2,
      safeHeader = (40 + top - sceneTop) / scale;
    for (const header of document.querySelectorAll('.masthead')) header.style.top = Math.max(30, safeHeader) + 'px';
    for (const control of document.querySelectorAll('.back-button')) control.style.top = Math.max(30, safeHeader) + 'px';
    for (const control of document.querySelectorAll('.collection-link')) control.style.top = '0px';
  }
  listen(window, 'resize', resize);
  resize();
  function renderTray() {
    $('cookie-grid').replaceChildren();
    batch.forEach((_, i) => {
      const button = document.createElement('button');
      button.className = 'cookie-button' + (opened.has(i) ? ' opened' : '');
      button.style.setProperty('--angle', angles[i] + 'deg');
      button.style.setProperty('--size', sizes[i]);
      button.setAttribute('aria-label', opened.has(i) ? c.revisit(i + 1) : c.cookie(i + 1));
      button.dataset.cookie = i;
      playableReplaceMarkup(button, '<img src="' + COOKIE_ASSET + '" alt="" draggable="false"><span class="cookie-check" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="m3 8 3 3 7-7"/></svg></span>');
      button.addEventListener('click', () => openCookie(i, button));
      $('cookie-grid').append(button);
    });
    $('collection-label').textContent = c.opened(opened.size);
    $('counter-badge').textContent = opened.size + '/6';
    $('instruction').textContent = opened.size === 6 ? c.done : c.instruction;
  }
  function showView(view) {
    Object.entries(views).forEach(([key, el]) => el.hidden = key !== view);
    currentView = view;
    $('scene').dataset.view = view;
  }
  function stopAnimation() {
    sound.stop();
    cancelAnimationFrame(frameRequest);
    frameRequest = 0;
    activeAnimation = null;
  }
  function resetPlayView() {
    stopAnimation();
    pausedAt = null;
    activeIndex = null;
    lastFocus = null;
    $('live-status').textContent = '';
    $('reveal-actions').hidden = true;
    $('reveal-view').setAttribute('aria-busy', 'false');
    paintFrame(0, {
      x: 0,
      y: 0,
      angle: 0,
      scale: 1
    });
    renderTray();
    showView('tray');
  }
  function toTray() {
    stopAnimation();
    $('live-status').textContent = '';
    renderTray();
    showView('tray');
    const focus = activeIndex === null ? $('collection-button') : document.querySelector(`[data-cookie="${activeIndex}"]`);
    focus?.focus({
      preventScroll: true
    });
  }
  const crumbs = Array.from({
    length: 9
  }, (_, i) => {
    const el = document.createElement('span');
    el.className = 'crumb';
    $('crumbs').append(el);
    return {
      el,
      dx: (i % 2 ? 1 : -1) * (22 + i * 6),
      dy: 50 + i % 3 * 15,
      r: i * 53
    };
  });
  const clamp = v => Math.max(0, Math.min(1, v));
  const ease = v => 1 - Math.pow(1 - v, 3);
  const mix = (a, b, p) => a + (b - a) * p;
  const REVEAL_END = 1850;
  // Eight distinct silhouettes: skip the near-duplicate in-between poses.
  // [time, original atlas frame, scale, rotation, y, ink opacity]
  const PAPER_POSES = [[800, 0, .66, -7, 15, 0], [930, 2, .74, -3, 7, 0], [1060, 4, .83, -2, 0, 0], [1190, 6, .9, -1, -4, 0], [1320, 8, .96, -1, -2, 0], [1450, 10, 1, -1, 0, .25], [1580, 12, 1.01, -1, 1, .6], [1710, 15, 1, -1, 0, 1]];
  function poseAt(ms) {
    let pose = PAPER_POSES[0];
    for (const next of PAPER_POSES) {
      if (next[0] > ms) break;
      pose = next;
    }
    return pose;
  }
  const revealParts = Object.fromEntries(Array.from($('reveal-view').querySelectorAll('[id]'), el => [el.id, el]));
  const painted = new WeakMap();
  function paintFrame(ms, origin, elements = null) {
    const parts = elements || revealParts;
    const $ = id => parts[id];
    const state = painted.get($('whole-cookie')) || {};
    painted.set($('whole-cookie'), state);
    // Cookie motion and photographed paper poses are held deliberately, with irregular hand-made timing.
    const lift = ease(clamp(ms / 420));
    const shake = ms >= 420 && ms < 750 ? [0, -4, 5, -5, 3, 0][Math.floor((ms - 420) / 60)] || 0 : 0;
    const split = ease(clamp((Math.floor(ms / (1000 / 12)) * (1000 / 12) - 750) / 650));
    const pose = poseAt(ms),
      index = pose[1],
      paperFrame = PAPER_ATLAS.frames[index];
    const [cx, cy] = paperFrame.center;
    const cookieStep = Math.floor(Math.min(ms, 1500) / (1000 / 12));
    if (state.cookieStep !== cookieStep || state.origin !== origin) {
      state.cookieStep = cookieStep;
      state.origin = origin;
      $('whole-cookie').style.visibility = ms < 750 ? 'visible' : 'hidden';
      $('whole-cookie').style.transform = `translate(${mix(origin.x, 0, lift) + shake}px,${mix(origin.y, 0, lift)}px) rotate(${mix(origin.angle, 0, lift) + shake * .7}deg) scale(${mix(origin.scale, 1, lift)})`;
      $('left-piece').style.visibility = $('right-piece').style.visibility = ms >= 750 ? 'visible' : 'hidden';
      $('left-piece').style.transform = `translate(${-65 * split}px,${42 * split}px) rotate(${-33 * split}deg) scale(${1 - .4 * split})`;
      $('right-piece').style.transform = `translate(${65 * split}px,${46 * split}px) rotate(${36 * split}deg) scale(${1 - .4 * split})`;
      $('cookie-shadow').style.opacity = String(ms < 750 ? .4 + .6 * lift : 1 - .5 * split);
      $('cookie-shadow').style.transform = `translateY(${60 * split}px) scaleX(${1 + .45 * split})`;
    }
    const paperState = `${ms >= 800}:${index}`;
    if (state.paperState !== paperState) {
      state.paperState = paperState;
      $('fortune-paper').style.visibility = ms >= 800 ? 'visible' : 'hidden';
      $('fortune-paper').dataset.pose = String(index);
      $('fortune-paper').style.transform = `translateY(${pose[4]}px) rotate(${pose[3]}deg) scale(${pose[2]})`;
      const tile = paperFrame.tile;
      $('paper-sprite').style.transform = `translate3d(${-(tile % 4) * 360}px,${-Math.floor(tile / 4) * 240}px,0)`;
      $('paper-art').style.transform = `translate(${(192 - cx) * .9375}px,${(128 - cy) * .9375}px)`;
      const ink = pose[5];
      $('paper-content').style.opacity = String(ink);
      $('paper-content').style.transform = `scaleX(${mix(.97, 1, ink)}) rotate(${mix(.8, 0, ink)}deg)`;
    }
    const crumbStep = Math.floor(Math.min(ms, 1550) / (1000 / 30));
    if (!elements && state.crumbStep !== crumbStep) {
      state.crumbStep = crumbStep;
      crumbs.forEach(({
        el,
        dx,
        dy,
        r
      }, i) => {
        const p = clamp((ms - 770 - i * 12) / 670);
        el.style.opacity = ms < 750 ? '0' : String(p > .9 ? 1 - (p - .9) * 10 : .9);
        el.style.transform = `translate(${dx * p}px,${dy * p + 55 * p * p}px) rotate(${r * p}deg) scale(${1 - p * .3})`;
      });
    }
  }
  // Demonstration stays separate from the player's tray and saved fortunes.
  // One cookie lifts to the real reveal position; the other five disappear.
  // Batch 2 removes the illustration-only cookie reveal loop.
  let standbyRequest = 0;
  function syncStandby() {
    cancelAnimationFrame(standbyRequest);
    standbyRequest = 0;
  }
  function finishReveal() {
    opened.add(activeIndex);
    save();
    $('reveal-actions').hidden = false;
    playableReplaceMarkup($('next-button'), (opened.size === 6 ? c.all : c.next) + arrow);
    $('fortune-paper').removeAttribute('aria-hidden');
    $('reveal-view').setAttribute('aria-busy', 'false');
    const f = FORTUNES[batch[activeIndex]];
    $('live-status').textContent = f.theme + '. ' + f.text;
    activeAnimation = null;
  }
  function tick(now) {
    if (!activeAnimation || document.hidden || !hostActive) return;
    const {
      start,
      origin
    } = activeAnimation;
    const elapsed = now - start;
    if (!activeAnimation.crackPlayed && elapsed >= 750) {
      activeAnimation.crackPlayed = true;
      sound.play('crack');
    }
    if (!activeAnimation.revealPlayed && elapsed >= 1450) {
      activeAnimation.revealPlayed = true;
      sound.play('reveal');
    }
    // Quantize only cookie movement; atlas changes retain their authored uneven holds.
    const frame = elapsed < 800 ? Math.floor(elapsed / (1000 / 12)) * (1000 / 12) : elapsed;
    paintFrame(elapsed >= REVEAL_END ? REVEAL_END : frame, origin);
    if (elapsed >= REVEAL_END) finishReveal();else frameRequest = requestAnimationFrame(tick);
  }
  function openCookie(index, button) {
    if (activeAnimation || !hostActive || !sceneReady) return;
    sound.stop();
    sound.play('select');
    activeIndex = index;
    lastFocus = button || lastFocus;
    let origin = {
      x: 0,
      y: 0,
      angle: 0,
      scale: 1
    };
    if (button && currentView === 'tray') {
      const box = button.querySelector('img').getBoundingClientRect(),
        scene = $('scene').getBoundingClientRect(),
        scale = scene.width / 390;
      origin = {
        x: (box.left + box.width / 2 - scene.left) / scale - 195,
        y: (box.top + box.height / 2 - scene.top) / scale - 274,
        angle: angles[index],
        scale: parseFloat(getComputedStyle(button.querySelector('img')).width) * sizes[index] / 220
      };
    }
    const f = FORTUNES[batch[index]];
    $('fortune-message').textContent = f.text;
    $('reveal-actions').hidden = true;
    $('fortune-paper').setAttribute('aria-hidden', 'true');
    $('reveal-view').setAttribute('aria-busy', 'true');
    $('live-status').textContent = c.opening;
    showView('reveal');
    paintFrame(0, origin);
    $('back-button').focus({
      preventScroll: true
    });
    if (reducedMotion) {
      paintFrame(REVEAL_END, origin);
      sound.play('reveal');
      finishReveal();
      return;
    }
    activeAnimation = {
      start: performance.now(),
      origin
    };
    frameRequest = requestAnimationFrame(tick);
  }
  function showCollection() {
    if (currentView === 'collection' || !hostActive || !sceneReady) return;
    stopAnimation();
    const list = $('fortune-list');
    list.replaceChildren();
    views.collection.dataset.count = String(opened.size);
    [...opened].sort((a, b) => a - b).forEach(i => {
      const f = FORTUNES[batch[i]],
        li = document.createElement('li'),
        p = document.createElement('p');
      p.textContent = f.text;
      li.append(p);
      list.append(li);
    });
    if (!opened.size) {
      const li = document.createElement('li');
      li.className = 'empty-note';
      li.textContent = c.empty;
      list.append(li);
    }
    playableReplaceMarkup($('fresh-button'), (opened.size === 6 ? c.fresh : c.return) + arrow);
    showView('collection');
    sound.play('collection');
    $('collection-back').focus({
      preventScroll: true
    });
  }
  $('back-button').addEventListener('click', toTray);
  $('collection-back').addEventListener('click', toTray);
  $('collection-button').addEventListener('click', showCollection);
  $('next-button').addEventListener('click', () => opened.size === 6 ? showCollection() : toTray());
  $('fresh-button').addEventListener('click', () => {
    if (currentView !== 'collection' || !hostActive || !sceneReady) return;
    const startsFreshBatch = opened.size === 6;
    if (startsFreshBatch) {
      batch = freshBatch(batch);
      opened.clear();
      activeIndex = null;
      save();
    }
    toTray();
    if (startsFreshBatch) sound.play('fresh');
  });
  listen(window, 'keydown', event => {
    if (event.key === 'Escape' && currentView !== 'tray') toTray();
  });
  let pausedAt = null;
  function syncAnimationActivity() {
    if (document.hidden || !hostVisible) sound.pause();else if (sceneReady) unlockAudio();
    if (document.hidden || !hostVisible || !hostActive) {
      if (activeAnimation) {
        activeAnimation.crackPlayed = true;
        activeAnimation.revealPlayed = true;
      }
      if (pausedAt === null) pausedAt = performance.now();
      cancelAnimationFrame(frameRequest);
    } else if (pausedAt !== null) {
      if (activeAnimation) {
        activeAnimation.start += performance.now() - pausedAt;
        frameRequest = requestAnimationFrame(tick);
      }
      pausedAt = null;
    }
  }
  listen(document, 'visibilitychange', () => {
    syncAnimationActivity();
    syncStandby();
  });
  listen(window, 'message', event => {
    const d = event.data;
    if (!hosted || event.source !== parent || event.origin !== location.origin || d?.channel !== 'playable-host' || d.version !== 1 || d.session !== hostSession) return;
    if (d.type === 'init' && sceneReady) postHost('ready');
    if (d.type === 'start') startFromHost();
    if (d.type === 'activity') setActivity(hostStarted && d.active === true);
  });
  listen(window, 'pagehide', () => {
    sound.pause();
    stopAnimation();
    cancelAnimationFrame(standbyRequest);
  });
  listen(window, 'pageshow', event => {
    if (event.persisted) {
      resetPlayView();
      syncAnimationActivity();
      syncStandby();
    }
  });
  $('scene').dataset.view = 'tray';
  renderTray();
  setActivity(!hosted);
  // Decode the actual DOM images once; do not re-request the CSS atlas.
  const readyImages = [$('whole-cookie'), $('paper-sprite')];
  const loaded = img => img.complete ? img.naturalWidth ? Promise.resolve() : Promise.reject(new Error('Image unavailable')) : new Promise((resolve, reject) => {
    img.addEventListener('load', resolve, {
      once: true
    });
    img.addEventListener('error', reject, {
      once: true
    });
  });
  Promise.all(readyImages.map(loaded)).then(async () => {
    const start = performance.now();
    document.documentElement.dataset.assetLoadMs = start.toFixed(1);
    await Promise.all(readyImages.map(img => img.decode()));
    document.documentElement.dataset.decodeMs = (performance.now() - start).toFixed(1);
    await document.fonts.load('21px FortuneHand');
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    sceneReady = true;
    document.documentElement.dataset.sceneReady = 'true';
    setActivity(hostActive);
    postHost('ready');
    if (pendingStart) startFromHost();
  }).catch(error => {
    document.documentElement.dataset.sceneReady = 'error';
    console.error('Fortune artwork failed to load', error);
  });
  return () => {
    stopAnimation();
    sound.pause();
    cancelAnimationFrame(standbyRequest);
    subscriptions.forEach(dispose => dispose());
  };
}
function App({
  configuration
}) {
  const mount = useRef(null);
  useLayoutEffect(() => {
    playableReplaceMarkup(mount.current, MARKUP);
    return startGame(configuration);
  }, [configuration]);
  return <><style>{STYLES}</style><div ref={mount} /></>;
}
document.documentElement.style.backgroundColor = '#fff';
document.body.style.backgroundColor = '#fff';
async function loadConfiguration() {
  try {
    const response = await fetch('./game.config.json', {
      cache: 'no-store'
    });
    if (!response.ok) throw new Error("Settings unavailable");
    return await response.json();
  } catch (_) {
    return {
      texts: [],
      images: []
    };
  }
}
Promise.all([loadConfiguration(), FortuneAudio.load().catch(() => {})]).then(([configuration]) => {
  createRoot(document.getElementById('root')).render(<App configuration={configuration} />);
});

// Original runtime assets and Config slots retained for static platform pruning.
const EXTRA_ASSET_REFS = {
  "paths": ["./assets/FortuneHand.woff2", "./assets/audio/cookie-crack-pcm.bin", "./assets/cookie.webp", "./assets/paper-uncrumple-atlas.webp"],
  "image_ids": ["COOKIE", "PAPER"]
};
void EXTRA_ASSET_REFS;
document.documentElement.lang = "en";
