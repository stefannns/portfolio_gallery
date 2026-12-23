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

var fe = [48, 50, 52, 55, 57, 60, 62, 64, 67, 69, 72, 74, 76];
function Xn(e, t, n) {
  return Math.max(t, Math.min(n, e));
}
function t0(e, t) {
  return Xn(Math.floor((1 - e / t) * fe.length), 0, fe.length - 1);
}
function qd(e, t) {
  return e.steps * 60 / t * 8 / 32;
}
function Sl(e, t = 1, n = 1) {
  if (!(t > 0 && n > 0)) return [];
  let r = Array.from({
    length: 32
  }, () => new Map());
  let o = (u, s, d, m) => {
    if (!Number.isFinite(u) || !Number.isFinite(s) || u < 0 || u > t || s < 0 || s > n) return;
    let h = Math.min(31, Math.floor(u / t * 32));
    let p = t0(s, n);
    let v = d + ":" + p;
    r[h].set(v, {
      p,
      colorId: d,
      weight: Math.max(r[h].get(v)?.weight || 0, m)
    });
  };
  for (let u of e) {
    if (!Number.isInteger(u.colorId) || u.colorId < 0 || u.colorId > 5) continue;
    let s = u.points || [];
    s.length === 1 && o(s[0].x, s[0].y, u.colorId, u.width || 7);
    for (let d = 1; d < s.length; d++) {
      let m = s[d - 1];
      let h = s[d];
      let p = Math.max(1, Math.ceil(Math.max(Math.abs(h.x - m.x) / t * 32 * 4, Math.abs(h.y - m.y) / n * fe.length * 4)));
      for (let v = 0; v <= p; v++) o(m.x + (h.x - m.x) * v / p, m.y + (h.y - m.y) * v / p, u.colorId, u.width || 7);
    }
  }
  let l = [];
  let i = null;
  for (let u = 0; u < 32; u += 2) {
    let s = [u, u + 1].filter(k => r[k].size);
    if (!s.length) {
      i = null;
      continue;
    }
    let d = s[0];
    let m = new Map();
    for (let k of s) for (let [a, c] of r[k]) (!m.has(a) || m.get(a).weight < c.weight) && m.set(a, c);
    let h = [];
    for (let k = 0; k < 6; k++) {
      let a = [...m.values()].filter(E => E.colorId === k).sort((E, M) => E.p - M.p);
      if (!a.length) continue;
      let c = Math.max(...a.map(E => E.weight));
      let f = a.filter(E => E.weight >= c * 0.72);
      let g = f[Math.floor(f.length / 2)].p;
      let C = f.slice().sort((E, M) => {
        let _ = I => Math.abs(I.p - g) + (i ? Math.min(4, Math.abs(I.p - i.p)) * 0.2 : 0);
        return _(E) - _(M) || E.p - M.p;
      })[0];
      h.push({
        ...C,
        priority: c
      });
    }
    h.sort((k, a) => a.priority - k.priority || k.colorId - a.colorId);
    let p = h[0];
    if (u % 4 === 2 && i && p.colorId === i.colorId) {
      let k = h.find(a => a.colorId !== i.colorId && a.priority >= p.priority * 0.72);
      k && (p = k);
    }
    let v = s.length === 2 ? 2 : 1;
    let w = (k, a, c, f, g) => ({
      c,
      p: k.p,
      colorId: k.colorId,
      steps: f,
      velocity: g,
      role: a,
      x: (d + 0.5) / 32 * t,
      y: (fe.length - 0.5 - k.p) / fe.length * n
    });
    l.push(w(p, "melody", d, v, Xn(0.68 + p.weight / 160, 0.69, 0.79)));
    let x = [...m.values()].filter(k => {
      let a = Math.abs(fe[k.p] - fe[p.p]);
      return k.p !== p.p && [3, 4, 5, 7, 8, 9, 12, 15, 16, 19, 24].includes(a);
    }).sort((k, a) => (a.colorId !== p.colorId) - (k.colorId !== p.colorId) || a.weight - k.weight || k.p - a.p || k.colorId - a.colorId);
    x.length || x.push(...[...m.values()].filter(k => Math.abs(k.p - p.p) >= 2).sort((k, a) => Math.abs(k.p - p.p) - Math.abs(a.p - p.p) || k.p - a.p));
    x.length && l.push(w(x[0], "response", Math.min(31.7, d + 0.8), 1.1, 0.43));
    i = p;
  }
  return l.sort((u, s) => u.c - s.c || u.colorId - s.colorId || u.p - s.p);
}
function bu(e) {
  let t = 2166136261;
  for (let n of JSON.stringify(e.map(({
    c: r,
    p: o,
    colorId: l,
    steps: i,
    velocity: u,
    role: s
  }) => [r, o, l, i, u, s]))) t = Math.imul(t ^ n.charCodeAt(0), 16777619);
  return (t >>> 0).toString(16).padStart(8, "0");
}
var bd = {
  sunny: {
    name: "Sunny Steps",
    bpm: 120,
    swing: 0,
    extraPlucks: !1
  },
  skip: {
    name: "Skipping Garden",
    bpm: 132,
    swing: 0.26,
    extraPlucks: !0
  }
};
function ef(e, t = "sunny") {
  let n = bd[t] || bd.sunny;
  if (!e.length) return [];
  let r = e.map(l => ({
    ...l,
    part: l.role === "response" ? "answer" : "lead",
    midi: fe[l.p]
  }));
  let o = e.filter(l => l.role === "melody" || !l.role);
  for (let l of o) !e.some(u => u.role === "response" && Math.abs(u.c - l.c) < 1.5) && l.steps >= 2 && r.push({
    ...l,
    c: Math.min(31.75, l.c + 1),
    steps: 0.85,
    velocity: 0.34,
    part: "answer",
    midi: fe[l.p] + (fe[l.p] < 67 ? 12 : 0),
    derivedFrom: l.c
  }), n.extraPlucks && l.steps >= 2 && Math.floor(l.c) % 4 === 0 && r.push({
    ...l,
    c: Math.min(31.8, l.c + 1.55),
    steps: 0.65,
    velocity: 0.25,
    part: "answer",
    midi: fe[l.p] + (fe[l.p] < 60 ? 12 : 0),
    derivedFrom: l.c
  });
  for (let l = 0; l < 8; l++) {
    let i = l * 4;
    let u = o.filter(p => p.c >= i && p.c < i + 4);
    if (!u.length) continue;
    let s = u[0];
    let d = s.c;
    let m = u.reduce((p, v) => fe[p.p] < fe[v.p] ? p : v);
    let h = 36 + fe[m.p] % 12;
    r.push({
      ...s,
      c: d,
      steps: 2.25,
      velocity: 0.44,
      part: "bass",
      midi: h,
      derivedFrom: m.c
    });
    r.push({
      ...s,
      c: d + 0.08,
      steps: 0.7,
      velocity: l % 2 ? 0.37 : 0.45,
      part: l % 2 ? "tap" : "kick",
      derivedFrom: s.c
    });
    for (let p of u) r.push({
      ...p,
      c: Math.min(31.9, p.c + 0.32),
      steps: 0.4,
      velocity: Math.floor(p.c) % 4 === 0 ? 0.25 : 0.35,
      part: "shaker",
      derivedFrom: p.c
    });
  }
  return r.map(l => ({
    ...l,
    c: Math.min(32 - 0.01, l.c + (Math.floor(l.c / 2) % 2 ? n.swing : 0))
  })).sort((l, i) => l.c - i.c);
}
var ut = [{
  id: 0,
  hex: "#6d94b6",
  name: "Felt Piano",
  hint: "Soft keys · a rounded, fading note"
}, {
  id: 1,
  hex: "#d6a143",
  name: "Marimba",
  hint: "Wooden mallets · short and warm"
}, {
  id: 2,
  hex: "#a38abc",
  name: "Cloud Organ",
  hint: "Airy chords · smooth and sustained"
}, {
  id: 3,
  hex: "#719b83",
  name: "Bowed Strings",
  hint: "A gentle bow · textured and sustained"
}, {
  id: 4,
  hex: "#cf8173",
  name: "Plucked Harp",
  hint: "Plucked strings · bright and resonant"
}, {
  id: 5,
  hex: "#719ca5",
  name: "Glass Bells",
  hint: "Glass chimes · clear with a long tail"
}];
var Qt = Math.PI * 2;
function nf(e, t, n, r = 44100) {
  let o = 440 * 2 ** ((t - 69) / 12);
  let l = [0.65, 0.42, 0.45, 0.5, 0.8, 0.85][e];
  let i = Math.min(4, n + l);
  let u = new Float32Array(Math.ceil(i * r));
  let s = 427164950;
  let d = 0;
  let m = 0;
  let h = 0;
  let p = [3200, 2600, 2300, 2300, 2900, 2600][e];
  let v = 1 - Math.exp(-Qt * p / r);
  let w = null;
  let x = 0;
  if (e === 4) {
    w = new Float32Array(Math.max(2, Math.round(r / o)));
    for (let k = 0; k < w.length; k++) s = Math.imul(s, 1664525) + 1013904223 >>> 0, w[k] = (s / 2147483648 - 1) * 0.65;
  }
  for (let k = 0; k < u.length; k++) {
    let a = k / r;
    let c = Qt * o * a;
    let f = a > n ? Math.exp(-(a - n) / (l / 5)) : 1;
    let g = 0;
    if (e === 0) g = (Math.sin(c) * Math.exp(-a / 1.3) + 0.32 * Math.sin(c * 2.001) * Math.exp(-a / 0.42) + 0.1 * Math.sin(c * 3.003) * Math.exp(-a / 0.15) + 0.018 * Math.sin(c * 6) * Math.exp(-a / 0.03)) * (1 - Math.exp(-a / 0.009)) * f * 0.7;else if (e === 1) g = (Math.sin(c) * Math.exp(-a / 0.17) + 0.36 * Math.sin(c * 4) * Math.exp(-a / 0.055) + 0.025 * Math.sin(c * 8) * Math.exp(-a / 0.02)) * (1 - Math.exp(-a / 0.008)) * f * 0.82;else if (e === 2) g = (Math.sin(c) + 0.65 * Math.sin(c * 0.5) + 0.19 * Math.sin(c * 2) + 0.055 * Math.sin(c * 3)) * 0.53 * (1 - Math.exp(-a / 0.045)) * f * (0.94 + 0.06 * Math.sin(Qt * 3 * a));else if (e === 3) {
      for (let E = 1; E <= 5; E++) g += (Math.sin(c * E + Math.sin(Qt * 4.4 * a) * E * 0.013) + 0.45 * Math.sin(c * E * 1.009)) / (E * E);
      g *= 0.46 * (1 - Math.exp(-a / 0.027)) * f;
    } else if (e === 4) {
      let E = (x + 1) % w.length;
      g = w[x];
      w[x] = 0.496 * (w[x] + w[E]);
      x = E;
      d = 0.3 * g + 0.7 * d;
      g = (g * 0.45 + d * 0.55) * 3.8 * f * (1 - Math.exp(-a / 0.009));
    } else g = (0.65 * Math.sin(c) * Math.exp(-a / 0.9) + 0.5 * Math.sin(c * 2.756) * Math.exp(-a / 0.6) + 0.1 * Math.sin(c * 4.1) * Math.exp(-a / 0.28) + 0.025 * Math.sin(c * 5.4) * Math.exp(-a / 0.14)) * (1 - Math.exp(-a / 0.012)) * f * 0.55;
    let C = Math.min(1, (u.length - 1 - k) / (r * 0.025));
    m += v * (g - m);
    h += v * (m - h);
    u[k] = h * C;
  }
  return u;
}
function n0(e, t, n, r, o = 0) {
  let l = 440 * 2 ** ((t - 69) / 12);
  let i = e === "answer" ? n + 0.26 : e === "bass" ? n + 0.18 : e === "kick" ? 0.24 : e === "tap" ? 0.09 : 0.065;
  let u = new Float32Array(Math.ceil(i * r));
  let s = 71483;
  let d = 0;
  let m = 0;
  for (let h = 0; h < u.length; h++) {
    let p = h / r;
    let v = Qt * l * p;
    let w = 0;
    if (e === "answer") w = (Math.sin(v) + (0.22 + o * 0.018) * Math.sin(v * 2) + 0.065 * Math.sin(v * 3)) * (1 - Math.exp(-p / 0.004)) * Math.exp(-p / 0.17) * 0.74;else if (e === "bass") w = (Math.sin(v) + 0.16 * Math.sin(v * 2)) * (1 - Math.exp(-p / 0.007)) * Math.exp(-p / 0.26) * 0.82;else if (e === "kick") w = Math.sin(Qt * (64 * p + 4.5 * (1 - Math.exp(-p * 28)))) * (1 - Math.exp(-p / 0.003)) * Math.exp(-p / 0.055) * 0.72;else if (e === "tap") w = (Math.sin(Qt * 840 * p) + 0.38 * Math.sin(Qt * 1310 * p)) * (1 - Math.exp(-p / 0.002)) * Math.exp(-p / 0.019) * 0.54;else {
      s = Math.imul(s, 1664525) + 1013904223 >>> 0;
      let x = s / 2147483648 - 1;
      d += 0.42 * (x - d);
      m += 0.1 * (d - m);
      w = (d - m) * Math.exp(-p / 0.016) * (1 - Math.exp(-p / 0.002));
    }
    u[h] = w * Math.min(1, (u.length - 1 - h) / (r * 0.012));
  }
  return u;
}
function r0(e, t = 120, n = 44100, r = "sunny") {
  let o = 60 / t * 8;
  let l = Math.round(o * n);
  let i = new Float32Array(l);
  let u = new Float32Array(l);
  let s = ef(e, r);
  let d = new Map();
  let m = {
    lead: 0.33,
    answer: 0.24,
    bass: 0.18,
    kick: 0.18,
    tap: 0.16,
    shaker: 0.2
  };
  for (let k of s) {
    let a = Math.max(k.part === "lead" ? 0.17 : 0.08, qd(k, t) * (k.part === "lead" ? 0.8 : 0.7));
    let c = [k.part, k.colorId, k.midi, a].join(":");
    d.has(c) || d.set(c, k.part === "lead" ? nf(k.colorId, k.midi, a, n) : n0(k.part, k.midi, a, n, k.colorId));
    let f = d.get(c);
    let g = Math.round((k.c + 0.5) / 32 * l);
    for (let C = 0; C < f.length; C++) {
      let E = (g + C) % l;
      i[E] += f[C] * k.velocity * m[k.part];
      (k.part === "lead" || k.part === "answer") && (u[E] += Math.min(1, Math.abs(f[C]) * 2));
    }
  }
  let h = 1;
  let p = 0;
  let v = 0;
  let w = i.slice();
  let x = Math.round(n * 60 / t * 0.75);
  for (let k = 0; k < l + x * 3; k++) {
    let a = k % l;
    let c = 1 / Math.sqrt(Math.max(1, u[a] * 0.4));
    h += (c - h) * 0.0012;
    let f = w[(a - x + l) % l];
    p += 0.22 * (f - p);
    v += 0.021 * (p - v);
    k >= x * 3 && (i[a] = Math.tanh((w[a] * h + (p - v) * 0.12) * 1.42) * 0.84);
  }
  return {
    samples: i,
    sampleRate: n,
    seconds: o,
    arrangement: s,
    profile: r
  };
}
var El = class {
  constructor() {
    this.ctx = null;
    this.source = null;
    this.loopGain = null;
    this.offset = 0;
    this.started = 0;
    this.current = null;
    this.muted = !1;
    this.previewSource = null;
    this.onStateChange = null;
    this.contextCount = 0;
    this.sourceStarts = 0;
  }
  async unlock() {
    if (!this.ctx) {
      let n = window.AudioContext || window.webkitAudioContext;
      this.ctx = new n();
      this.contextCount++;
      this.ctx.onstatechange = () => this.onStateChange?.();
      this.gain = this.ctx.createGain();
      this.gain.gain.value = this.muted ? 0 : 1;
      this.gain.connect(this.ctx.destination);
    }
    if (this.ctx.state !== "running") await this.ctx.resume();
  }
  releaseLoop() {
    const source = this.source, gain = this.loopGain;
    if (!source || !gain) return;
    this.source = null;
    this.loopGain = null;
    const now = this.ctx.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(0, now + .02);
    source.onended = () => { source.disconnect(); gain.disconnect(); };
    source.stop(now + .025);
  }
  prepare(strokes, tempo) {
    const playing = Boolean(this.source);
    const fraction = this.progress();
    this.releaseLoop();
    this.current = r0(strokes, tempo, this.ctx?.sampleRate || 44100);
    this.offset = strokes.length ? fraction * this.current.seconds : 0;
    if (playing && strokes.length) this.play();
  }
  play() {
    if (this.ctx?.state !== "running" || !this.current?.samples.length || this.source) return;
    this.stopPreview();
    const { samples, sampleRate } = this.current;
    const buffer = this.ctx.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(samples, 0);
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const gain = this.ctx.createGain();
    this.started = this.ctx.currentTime;
    gain.gain.setValueAtTime(0, this.started);
    gain.gain.linearRampToValueAtTime(1, this.started + .02);
    source.connect(gain);
    gain.connect(this.gain);
    source.start(this.started, this.offset % buffer.duration);
    this.source = source;
    this.loopGain = gain;
    this.sourceStarts++;
  }
  progress() {
    if (!this.current?.seconds) return 0;
    const elapsed = this.source ? this.ctx.currentTime - this.started : 0;
    return ((this.offset + elapsed) % this.current.seconds) / this.current.seconds;
  }
  pause() {
    if (this.source) {
      this.offset = this.progress() * this.current.seconds;
      this.releaseLoop();
    }
    this.stopPreview();
  }
  restart() {
    this.pause();
    this.offset = 0;
    this.play();
  }
  mute(t) {
    this.muted = t;
    this.gain && this.gain.gain.setTargetAtTime(t ? 0 : 1, this.ctx.currentTime, 0.015);
    t && this.stopPreview();
  }
  stopPreview() {
    this.previewSource && (this.previewSource.stop(), this.previewSource.disconnect(), this.previewSource = null);
  }
  preview(t) {
    if (this.ctx?.state !== "running" || this.source || this.muted) return;
    this.stopPreview();
    let n = nf(t, 60, 0.35, this.ctx.sampleRate);
    let r = this.ctx.createBuffer(1, n.length, this.ctx.sampleRate);
    r.copyToChannel(n.map(l => l * 0.19), 0);
    let o = this.ctx.createBufferSource();
    o.buffer = r;
    o.connect(this.gain);
    o.start();
    this.previewSource = o;
    o.onended = () => {
      this.previewSource === o && (this.previewSource = null);
    };
  }
  dispose() {
    this.pause();
    this.ctx && (this.ctx.onstatechange = null, this.ctx.close()?.catch(() => {}));
  }
};
var Cl = class {
  constructor(t) {
    this.player = t;
    this.wanted = !0;
    this.hidden = !1;
    this.disposed = !1;
    this.hasNotes = !1;
    this.fresh = !0;
    this.onChange = () => {};
    this.beforePlay = () => {};
    this.player.onStateChange = () => this.sync();
  }
  get playing() {
    return !!this.player.source && this.player.ctx?.state === "running";
  }
  get state() {
    return {
      playing: this.playing,
      wanted: this.wanted,
      hidden: this.hidden,
      audioState: this.player.ctx?.state || "locked",
      waiting: this.wanted && !this.hidden && this.player.ctx?.state === "suspended"
    };
  }
  sync() {
    this.disposed || (this.wanted && !this.hidden && this.hasNotes && this.player.ctx?.state === "running" ? this.player.source || (this.fresh && this.beforePlay(), this.fresh = !1, this.player.play()) : this.player.source && this.player.pause(), this.onChange(this.state));
  }
  prepare(t, n) {
    if (this.disposed) return;
    let r = this.hasNotes;
    this.hasNotes = t.length > 0;
    (!r || !this.hasNotes) && (this.fresh = !0);
    this.player.prepare(t, n);
    this.sync();
  }
  attempt() {
    this.disposed || this.hidden || !this.wanted || (this.player.unlock().then(() => this.sync(), () => this.sync()), this.sync());
  }
  gesture() {
    this.wanted && !this.playing && this.attempt();
  }
  pause() {
    this.wanted = !1;
    this.player.pause();
    this.sync();
  }
  play() {
    this.wanted = !0;
    this.attempt();
  }
  toggle() {
    this.playing ? this.pause() : this.play();
  }
  setHidden(t) {
    this.disposed || (this.hidden = t, t ? (this.player.pause(), this.player.ctx?.suspend().then(() => {
      !this.hidden && !this.disposed && this.wanted && this.attempt();
    }, () => {}), this.sync()) : this.wanted ? this.attempt() : this.sync());
  }
  dispose() {
    this.disposed || (this.disposed = !0, this.wanted = !1, this.player.onStateChange = null, this.player.dispose());
  }
};
var ts = 120;
var coverStrokes = [];
function ns(e, t) {
  return {
    x: e,
    y: t
  };
}
function appendCoverStroke(e, t, n, r = 0) {
  return coverStrokes.push({
    colorId: e,
    width: t,
    points: n.map(o => Array.isArray(o) ? ns(...o) : o),
    fill: r
  });
}
function sampleBezierCurve(e, t, n, r, o = 36) {
  return Array.from({
    length: o + 1
  }, (l, i) => {
    let u = i / o;
    let s = 1 - u;
    return ns(s * s * s * e[0] + 3 * s * s * u * t[0] + 3 * s * u * u * n[0] + u * u * u * r[0], s * s * s * e[1] + 3 * s * s * u * t[1] + 3 * s * u * u * n[1] + u * u * u * r[1]);
  });
}
function drawCoverCurve(e, t, n, r, o, l) {
  return appendCoverStroke(e, t, sampleBezierCurve(n, r, o, l));
}
function $r(e, t, n, r, o, l, i = 0) {
  return appendCoverStroke(e, t, Array.from({
    length: 65
  }, (u, s) => {
    let d = s / 64 * Math.PI * 2;
    let m = 1 + 0.018 * Math.sin(d * 3) + 0.012 * Math.cos(d * 5);
    return ns(n + Math.cos(d) * o * m, r + Math.sin(d) * l * m);
  }), i);
}
appendCoverStroke(3, 1.7, [[0.014, 0.709], [0.045, 0.711], [0.05, 0.696], [0.057, 0.711], [0.079, 0.709], [0.1, 0.715], [0.128, 0.713], [0.15, 0.71], [0.181, 0.711], [0.218, 0.707], [0.224, 0.694], [0.231, 0.707], [0.269, 0.706], [0.299, 0.713], [0.337, 0.71]]);
appendCoverStroke(3, 1.7, [[0.778, 0.747], [0.797, 0.744], [0.802, 0.73], [0.809, 0.744], [0.84, 0.746], [0.873, 0.743], [0.88, 0.729], [0.887, 0.742], [0.92, 0.744], [0.949, 0.742], [0.956, 0.73], [0.963, 0.742], [0.991, 0.74]]);
for (let [e, t] of [[0.35, 0.699], [0.383, 0.707], [0.802, 0.78]]) appendCoverStroke(3, 1.7, [...sampleBezierCurve([e - 0.028, t], [e - 0.047, t - 0.02], [e - 0.022, t - 0.039], [e - 0.01, t - 0.025]), ...sampleBezierCurve([e - 0.01, t - 0.025], [e - 0.008, t - 0.061], [e + 0.029, t - 0.048], [e + 0.025, t - 0.025]), ...sampleBezierCurve([e + 0.025, t - 0.025], [e + 0.049, t - 0.044], [e + 0.05, t - 0.003], [e + 0.028, t]), [e - 0.028, t]], 0.12);
$r(1, 3, 0.205, 0.18, 0.092, 0.069, 0.16);
for (let e = 0; e < 10; e++) {
  let t = e * Math.PI / 5;
  appendCoverStroke(1, 1.6, [[0.205 + Math.cos(t) * 0.117, 0.18 + Math.sin(t) * 0.091], [0.205 + Math.cos(t) * 0.14, 0.18 + Math.sin(t) * 0.108]]);
}
function rf(e, t, n) {
  let r = [...sampleBezierCurve([e - 0.1 * n, t], [e - 0.14 * n, t - 0.04 * n], [e - 0.05 * n, t - 0.055 * n], [e - 0.04 * n, t - 0.04 * n]), ...sampleBezierCurve([e - 0.04 * n, t - 0.04 * n], [e - 0.015 * n, t - 0.12 * n], [e + 0.08 * n, t - 0.105 * n], [e + 0.08 * n, t - 0.041 * n]), ...sampleBezierCurve([e + 0.08 * n, t - 0.041 * n], [e + 0.17 * n, t - 0.062 * n], [e + 0.2 * n, t + 0.016 * n], [e + 0.11 * n, t + 0.021 * n]), ...sampleBezierCurve([e + 0.11 * n, t + 0.021 * n], [e + 0.04 * n, t + 0.025 * n], [e - 0.05 * n, t + 0.019 * n], [e - 0.1 * n, t])];
  appendCoverStroke(5, 1.8, r, 0.07);
}
rf(0.7, 0.182, 0.9);
rf(0.43, 0.3, 0.46);
drawCoverCurve(5, 1.6, [0.84, 0.32], [0.858, 0.3], [0.87, 0.307], [0.879, 0.323]);
drawCoverCurve(5, 1.6, [0.879, 0.323], [0.89, 0.305], [0.902, 0.305], [0.914, 0.318]);
var o0 = [...sampleBezierCurve([0.09, 0.51], [0.008, 0.48], [0.045, 0.4], [0.083, 0.39]), ...sampleBezierCurve([0.083, 0.39], [0.03, 0.31], [0.128, 0.27], [0.169, 0.323]), ...sampleBezierCurve([0.169, 0.323], [0.214, 0.25], [0.308, 0.314], [0.278, 0.361]), ...sampleBezierCurve([0.278, 0.361], [0.354, 0.392], [0.315, 0.465], [0.268, 0.467]), ...sampleBezierCurve([0.268, 0.467], [0.257, 0.535], [0.135, 0.552], [0.09, 0.51])];
appendCoverStroke(3, 3.4, o0, 0.15);
appendCoverStroke(1, 2.5, [[0.156, 0.696], [0.168, 0.457], [0.194, 0.455], [0.206, 0.696]], 0.1);
appendCoverStroke(1, 1.8, [[0.174, 0.537], [0.119, 0.461]]);
appendCoverStroke(1, 1.8, [[0.184, 0.504], [0.236, 0.425]]);
for (let [e, t] of [[0.102, 0.4], [0.254, 0.381], [0.265, 0.46]]) $r(4, 2, e, t, 0.014, 0.013, 0.42), drawCoverCurve(3, 1, [e, t - 0.013], [e + 0.01, t - 0.025], [e + 0.018, t - 0.021], [e + 0.02, t - 0.015]);
appendCoverStroke(1, 3.2, [[0.421, 0.505], [0.749, 0.5], [0.749, 0.716], [0.423, 0.721], [0.421, 0.505]], 0.15);
appendCoverStroke(4, 4.1, [[0.392, 0.517], [0.569, 0.36], [0.78, 0.501], [0.756, 0.527], [0.571, 0.402], [0.419, 0.54], [0.392, 0.517]], 0.22);
appendCoverStroke(4, 2.4, [[0.686, 0.447], [0.682, 0.357], [0.722, 0.355], [0.724, 0.473]], 0.15);
drawCoverCurve(5, 1.2, [0.697, 0.326], [0.734, 0.306], [0.667, 0.295], [0.702, 0.265]);
appendCoverStroke(5, 2.2, [[0.465, 0.563], [0.543, 0.56], [0.546, 0.629], [0.466, 0.633], [0.465, 0.563]], 0.17);
appendCoverStroke(5, 1.3, [[0.503, 0.562], [0.505, 0.63]]);
appendCoverStroke(5, 1.3, [[0.465, 0.595], [0.545, 0.592]]);
appendCoverStroke(5, 2.2, [[0.652, 0.559], [0.715, 0.563], [0.714, 0.628], [0.65, 0.626], [0.652, 0.559]], 0.17);
appendCoverStroke(5, 1.3, [[0.684, 0.56], [0.683, 0.627]]);
appendCoverStroke(5, 1.3, [[0.652, 0.594], [0.714, 0.596]]);
appendCoverStroke(4, 2.2, [...sampleBezierCurve([0.566, 0.716], [0.563, 0.671], [0.559, 0.626], [0.585, 0.61]), ...sampleBezierCurve([0.585, 0.61], [0.62, 0.594], [0.637, 0.627], [0.633, 0.715]), [0.566, 0.716]], 0.13);
appendCoverStroke(1, 3.8, [[0.615, 0.67]]);
drawCoverCurve(1, 2.1, [0.57, 0.724], [0.568, 0.783], [0.426, 0.839], [0.385, 0.972]);
drawCoverCurve(1, 2.1, [0.634, 0.725], [0.651, 0.813], [0.607, 0.878], [0.705, 0.973]);
for (let [e, t] of [[0.579, 0.771], [0.566, 0.815], [0.522, 0.869], [0.541, 0.925]]) drawCoverCurve(1, 1.4, [e - 0.018, t], [e - 0.006, t - 0.009], [e + 0.02, t - 0.007], [e + 0.035, t]);
for (let e of [0.801, 0.852, 0.902, 0.95]) appendCoverStroke(1, 2.1, [[e, 0.733], [e, 0.611], [e + 0.008, 0.598], [e + 0.017, 0.612], [e + 0.017, 0.729]], 0.08);
drawCoverCurve(1, 2.1, [0.778, 0.654], [0.855, 0.646], [0.934, 0.647], [0.992, 0.654]);
drawCoverCurve(1, 2.1, [0.778, 0.691], [0.847, 0.685], [0.945, 0.686], [0.992, 0.691]);
for (let [e, t] of [[0.866, 0.802], [0.904, 0.773], [0.941, 0.808]]) drawCoverCurve(3, 1.7, [e, 0.905], [e - 0.02, 0.862], [e + 0.01, t + 0.03], [e, t]), $r(2, 2.2, e, t, 0.013, 0.025, 0.23);
$r(1, 3, 0.212, 0.845, 0.096, 0.054, 0.17);
appendCoverStroke(1, 2.8, [[0.138, 0.822], [0.119, 0.772], [0.148, 0.786], [0.177, 0.774], [0.205, 0.75], [0.206, 0.803]], 0.18);
drawCoverCurve(1, 2.5, [0.137, 0.822], [0.154, 0.848], [0.195, 0.837], [0.208, 0.805]);
drawCoverCurve(4, 1.2, [0.146, 0.81], [0.152, 0.817], [0.159, 0.816], [0.164, 0.809]);
drawCoverCurve(4, 1.2, [0.181, 0.805], [0.187, 0.811], [0.193, 0.81], [0.197, 0.802]);
appendCoverStroke(4, 2, [[0.173, 0.819]]);
drawCoverCurve(1, 3, [0.286, 0.822], [0.329, 0.857], [0.257, 0.886], [0.225, 0.859]);
drawCoverCurve(1, 1.4, [0.237, 0.8], [0.249, 0.81], [0.247, 0.819], [0.242, 0.823]);
drawCoverCurve(1, 1.4, [0.261, 0.805], [0.271, 0.815], [0.27, 0.825], [0.264, 0.829]);
for (let [e, t, n] of [[0.039, 0.868, 4], [0.342, 0.75, 1], [0.775, 0.877, 4], [0.974, 0.845, 1]]) {
  drawCoverCurve(3, 1.4, [e, t + 0.047], [e - 0.005, t + 0.018], [e + 0.005, t], [e, t - 0.01]);
  for (let r = 0; r < 5; r++) {
    let o = r * Math.PI * 2 / 5;
    $r(n, 1.3, e + Math.cos(o) * 0.012, t + Math.sin(o) * 0.009, 0.009, 0.007, 0.12);
  }
  appendCoverStroke(1, 3, [[e, t]]);
}
for (let [e, t] of [[0.055, 0.734], [0.306, 0.688], [0.348, 0.887], [0.813, 0.95], [0.959, 0.94]]) appendCoverStroke(3, 1.4, [[e - 0.012, t - 0.016], [e, t], [e + 0.01, t - 0.02]]);
var rs = coverStrokes;
var os = Sl(coverStrokes).map(e => {
  let t = null;
  let n = 1 / 0;
  for (let r of coverStrokes) if (r.colorId === e.colorId) for (let o of r.points) {
    let l = (o.x - e.x) ** 2 + (o.y - e.y) ** 2;
    l < n && (t = o, n = l);
  }
  return {
    ...e,
    visualX: t.x,
    visualY: t.y
  };
});
var l0 = "#f8f4ea";
function pn(e) {
  e = e ^ 61 ^ e >>> 16;
  e += e << 3;
  e ^= e >>> 4;
  e = Math.imul(e, 668265261);
  e ^= e >>> 15;
  return (e >>> 0) / 4294967296;
}
function Pl(e) {
  let t = document.createElement("canvas");
  t.width = t.height = 128;
  let n = t.getContext("2d");
  let r = n.createImageData(128, 128);
  for (let o = 0; o < 16384; o++) {
    let l = Math.round((pn(o + 831) - 0.5) * 5);
    let i = o * 4;
    r.data[i] = 248 + l;
    r.data[i + 1] = 244 + l;
    r.data[i + 2] = 234 + l;
    r.data[i + 3] = 255;
  }
  n.putImageData(r, 0, 0);
  n.lineWidth = 0.45;
  n.strokeStyle = "rgba(111,96,69,.065)";
  for (let o = 0; o < 90; o++) {
    let l = pn(o * 7 + 83) * 128;
    let i = pn(o * 7 + 84) * 128;
    n.beginPath();
    n.moveTo(l, i);
    n.lineTo(l + 1 + pn(o * 7 + 85) * 3, i + pn(o * 7 + 86) - 0.5);
    n.stroke();
  }
  return e.createPattern(t, "repeat");
}
function Qr(e, t) {
  if (!t.points.length) return;
  let n = t.points;
  let r = t.width || 6;
  let o = ut[t.colorId].hex;
  let l = new Path2D();
  l.moveTo(n[0].x, n[0].y);
  for (let m = 1; m < n.length; m++) l.lineTo(n[m].x, n[m].y);
  n.length === 1 && l.lineTo(n[0].x + 0.35, n[0].y);
  e.save();
  e.lineCap = "round";
  e.lineJoin = "round";
  e.strokeStyle = o;
  t.fill && (e.fillStyle = o, e.globalAlpha = t.fill, e.fill(l));
  e.globalAlpha = 0.16;
  e.lineWidth = r * 1.24;
  e.stroke(l);
  e.globalAlpha = 0.76;
  e.lineWidth = r * 0.96;
  e.stroke(l);
  e.globalAlpha = 0.13;
  e.lineWidth = r * 0.4;
  e.stroke(l);
  let i = Math.round(n[0].x * 31 + n[0].y * 17) + t.colorId * 977;
  let u = 0;
  let s = 0;
  let d = 0;
  for (let m = 1; m < n.length; m++) {
    let h = n[m - 1];
    let p = n[m];
    let v = p.x - h.x;
    let w = p.y - h.y;
    let x = Math.hypot(v, w);
    if (x) {
      for (; s <= u + x;) {
        let k = (s - u) / x;
        let a = pn(i + d * 11);
        let c = (a - 0.5) * r * 0.75;
        let f = h.x + v * k - w / x * c;
        let g = h.y + w * k + v / x * c;
        e.globalAlpha = 0.2 + pn(i + d * 11 + 1) * 0.15;
        e.strokeStyle = l0;
        e.lineWidth = 0.45 + a * 0.35;
        e.beginPath();
        e.moveTo(f, g);
        e.lineTo(f + v / x * (0.6 + a * 1.8), g + w / x * (0.6 + a * 1.8));
        e.stroke();
        s += Math.max(2.2, r * 0.52);
        d++;
      }
      u += x;
    }
  }
  e.restore();
}
async function recordSketchVideo({
  strokes: e,
  events: t,
  loop: n,
  width: r,
  height: o,
  context: l,
  signal: i,
  onProgress: u = () => {}
}) {
  let d = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4", "video/webm;codecs=vp8,opus", "video/webm"].find(_ => window.MediaRecorder?.isTypeSupported?.(_));
  if (!d || !HTMLCanvasElement.prototype.captureStream || !l?.createMediaStreamDestination) throw Error("unsupported");
  if (i.aborted) throw new DOMException("Cancelled", "AbortError");
  let m = document.createElement("canvas");
  m.width = Math.max(2, Math.round(r * 2 / 2) * 2);
  m.height = Math.max(2, Math.round(o * 2 / 2) * 2);
  let h = m.getContext("2d");
  let p = m.width / r;
  h.scale(p, m.height / o);
  let v = Pl(h);
  let w = _ => {
    h.fillStyle = v;
    h.fillRect(0, 0, r, o);
    for (let A of e) Qr(h, {
      ...A,
      points: A.points.map(ke => ({
        x: ke.x * r,
        y: ke.y * o
      }))
    });
    let I = _ * r;
    let z = h.createLinearGradient(I - 18, 0, I, 0);
    z.addColorStop(0, "rgba(97,120,101,0)");
    z.addColorStop(1, "rgba(97,120,101,.075)");
    h.fillStyle = z;
    h.fillRect(Math.max(0, I - 18), 0, 18, o);
    h.strokeStyle = "rgba(90,126,105,.65)";
    h.lineWidth = 1;
    h.beginPath();
    h.moveTo(I, 0);
    h.lineTo(I, o);
    h.stroke();
    h.fillStyle = "#627f70";
    h.beginPath();
    h.arc(I, 3, 2.5, 0, Math.PI * 2);
    h.fill();
    for (let A of t) {
      let ke = _ - (A.c + 0.5) / 32;
      ke >= 0 && ke < 0.045 && (h.globalAlpha = (1 - ke / 0.045) * 0.62, h.strokeStyle = ut[A.colorId].hex, h.lineWidth = 1.3, h.beginPath(), h.arc((A.visualX ?? A.x) * r, (A.visualY ?? A.y) * o, 4 + ke * 110, 0, Math.PI * 2), h.stroke(), h.globalAlpha = 1);
    }
  };
  w(0);
  let x = m.captureStream(30);
  let k = l.createMediaStreamDestination();
  k.stream.getAudioTracks().forEach(_ => x.addTrack(_));
  let a = l.createBufferSource();
  let c = l.createBuffer(1, n.samples.length, n.sampleRate);
  c.copyToChannel(n.samples, 0);
  a.buffer = c;
  a.connect(k);
  a.connect(l.destination);
  let f;
  let g;
  let C;
  let E = () => {};
  let M = [];
  try {
    f = new MediaRecorder(x, {
      mimeType: d,
      videoBitsPerSecond: 1800000,
      audioBitsPerSecond: 128000
    });
    return await new Promise((_, I) => {
      let z = null;
      let A;
      let ke = !1;
      let st = pe => {
        if (!ke) {
          ke = !0;
          z = pe || null;
          cancelAnimationFrame(g);
          clearTimeout(C);
          try {
            a.stop();
          } catch {}
          f.state !== "inactive" ? f.stop() : I(z || Error("recording"));
        }
      };
      let Kt = () => st(new DOMException("Cancelled", "AbortError"));
      let Fe = () => {
        document.hidden && st(Error("interrupted"));
      };
      let Yt = () => {
        l.state !== "running" && st(Error("interrupted"));
      };
      E = () => {
        i.removeEventListener("abort", Kt);
        document.removeEventListener("visibilitychange", Fe);
        l.removeEventListener("statechange", Yt);
      };
      i.addEventListener("abort", Kt, {
        once: !0
      });
      document.addEventListener("visibilitychange", Fe);
      l.addEventListener("statechange", Yt);
      f.ondataavailable = pe => {
        pe.data.size && M.push(pe.data);
      };
      f.onerror = () => st(Error("recording"));
      f.onstop = () => {
        if (E(), z) {
          I(z);
          return;
        }
        let pe = new Blob(M, {
          type: f.mimeType || d
        });
        pe.size ? _({
          blob: pe,
          name: "symphony-sketch." + (pe.type.includes("mp4") ? "mp4" : "webm")
        }) : I(Error("empty"));
      };
      f.onstart = () => {
        A = l.currentTime + 0.08;
        a.start(A);
        let pe = () => {
          let Gn = Math.max(0, Math.min(1, (l.currentTime - A) / n.seconds));
          if (w(Gn), u(Gn), Gn >= 1) {
            C = setTimeout(() => st(), 100);
            return;
          }
          g = requestAnimationFrame(pe);
        };
        pe();
      };
      f.start(250);
      C = setTimeout(() => st(Error("timeout")), (n.seconds + 8) * 1000);
    });
  } finally {
    E();
    cancelAnimationFrame(g);
    clearTimeout(C);
    try {
      a.stop();
    } catch {}
    a.disconnect();
    k.disconnect();
    x.getTracks().forEach(_ => _.stop());
  }
}
var draftStorageKey = "playable02-drawing-v3";
var cf = new URLSearchParams(location.search).has("qa");
function downloadRecording(e, t) {
  let n = URL.createObjectURL(e);
  let r = document.createElement("a");
  r.href = n;
  r.download = t;
  r.click();
  setTimeout(() => URL.revokeObjectURL(n), 1000);
}
var toolIconPaths = {
  play: "M8 5l11 7-11 7z",
  pause: "M8 5v14M16 5v14",
  undo: "M9 6L4 11l5 5M4 11h10a5 5 0 0 1 0 10",
  clear: "M5 7h14M9 7V4h6v3M7 7l1 14h8l1-14M10 10v7M14 10v7",
  save: "M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4",
  eraser: "M4 13l8-9 8 7-8 9H9l-5-4zM8 9l8 7M12 20h9",
  sound: "M4 9h4l5-4v14l-5-4H4zM17 8a6 6 0 0 1 0 8M20 5a10 10 0 0 1 0 14",
  mute: "M4 9h4l5-4v14l-5-4H4zM17 9l5 6M22 9l-5 6",
  restart: "M4 5v6h6M4 11a8 8 0 1 1 1 7",
  pencil: "M4 20l1-5L16 4a2 2 0 0 1 4 4L9 19l-5 1zM14 6l4 4M5 15l4 4"
};
function SketchToolIcon({
  name: e,
  size: t = 19
}) {
  return <svg width={t} height={t} viewBox={"0 0 24 24"} fill={e === "play" ? "currentColor" : "none"} stroke={"currentColor"} strokeWidth={"1.6"} strokeLinecap={"round"} strokeLinejoin={"round"} aria-hidden={"true"}>{<path d={toolIconPaths[e]} />}</svg>;
}
function App() {
  let [e, t] = React.useState(!1);
  let [strokes, setStrokes] = React.useState(() => {
    if (cf) return [];
    try {
      let y = JSON.parse(localStorage.getItem(draftStorageKey) || "[]");
      return Array.isArray(y) ? y.filter(N => Number.isInteger(N.colorId) && ut[N.colorId] && Array.isArray(N.points) && N.points.every(Y => Number.isFinite(Y.x) && Number.isFinite(Y.y))) : [];
    } catch {
      return [];
    }
  });
  let [brushIndex, setBrushIndex] = React.useState(0);
  let [erasing, setErasing] = React.useState(!1);
  let [playing, setPlaying] = React.useState(!1);
  let [tempo, setTempo] = React.useState(120);
  let [brushWidth, setBrushWidth] = React.useState(8);
  let [notice, setNotice] = React.useState("");
  let [title, setTitle] = React.useState("Symphony Sketchpad");
  let [undoCount, setUndoCount] = React.useState(0);
  let [g, C] = React.useState(!1);
  let [activeMenu, setActiveMenu] = React.useState(null);
  let [_, I] = React.useState(!1);
  let [recording, setRecording] = React.useState(null);
  let [ke, st] = React.useState(0);
  let Kt = React.useRef(null);
  let Fe = React.useRef(null);
  let Yt = React.useRef(!1);
  let pe = React.useRef(!1);
  React.useEffect(() => () => {
    Kt.current?.abort();
    Fe.current && URL.revokeObjectURL(Fe.current);
  }, []);
  let Gn = () => {
    setRecording(null);
    Fe.current && URL.revokeObjectURL(Fe.current);
    Fe.current = null;
    pe.current && !document.hidden && Ne.current.play();
    pe.current = !1;
  };
  let is = React.useRef(null);
  let us = React.useRef(null);
  let Zn = React.useRef(!1);
  let Nl = React.useRef(null);
  let [Kr, ff] = React.useState(!1);
  let Tl = () => {
    setActiveMenu(null);
    us.current?.focus();
  };
  let pf = (y, N) => {
    us.current = N.currentTarget;
    setActiveMenu(activeMenu === y ? null : y);
  };
  React.useEffect(() => {
    if (!activeMenu) return;
    let y = Y => {
      is.current?.contains(Y.target) || setActiveMenu(null);
    };
    let N = Y => {
      Y.key === "Escape" && Tl();
    };
    document.addEventListener("pointerdown", y);
    document.addEventListener("keydown", N);
    return () => {
      document.removeEventListener("pointerdown", y);
      document.removeEventListener("keydown", N);
    };
  }, [activeMenu]);
  let [hf, mf] = React.useState("locked");
  let [gf, vf] = React.useState(!0);
  let [yf, wf] = React.useState(!1);
  let ss = React.useRef(null);
  let [viewScale, setViewScale] = React.useState(() => Math.min(1, innerWidth / 390, innerHeight / 598));
  let Xt = React.useRef([]);
  let Ll = React.useRef();
  let as = React.useRef();
  let $e = React.useRef(null);
  let _e = React.useRef(new El());
  let cs = React.useRef();
  let Jn = React.useRef({
    w: 1,
    h: 1
  });
  let Gt = React.useRef({});
  let ds = React.useRef(performance.now());
  let Ne = React.useRef(null);
  Ne.current || (Ne.current = new Cl(_e.current));
  Ne.current.onChange = y => {
    Gt.current.playing = y.playing;
    Gt.current.demoPaused = !y.wanted || y.hidden;
    setPlaying(y.playing);
    C(!y.wanted || y.hidden);
    mf(y.audioState);
    vf(y.wanted);
    wf(y.waiting);
  };
  Ne.current.beforePlay = () => {
    Gt.current.started || (_e.current.offset = (performance.now() - ds.current) / 1000 % _e.current.current.seconds);
  };
  React.useEffect(() => {
    let y = new ResizeObserver(([N]) => {
      setViewScale(Math.min(1, N.contentRect.width / 390, N.contentRect.height / 598));
    });
    y.observe(ss.current);
    return () => y.disconnect();
  }, []);
  let mn = React.useMemo(() => Sl(strokes), [strokes]);
  let kf = React.useMemo(() => bu(mn), [mn]);
  let zl = y => {
    Xt.current.push(strokes);
    Xt.current.length > 40 && Xt.current.shift();
    setUndoCount(Xt.current.length);
    setStrokes(y);
  };
  let Xr = e ? mn : os;
  Gt.current = {
    strokes: strokes,
    color: brushIndex,
    eraser: erasing,
    playing: playing,
    started: e,
    demoPaused: g,
    events: Xr
  };
  React.useEffect(() => {
    fetch("./game.config.json", {
      cache: "no-store"
    }).then(y => y.json()).then(y => {
      let N = y.texts?.find(te => te.id === "GAME_TITLE")?.value;
      N && setTitle(N);
      let Y = y.tweaks?.find(te => te.id === "DEFAULT_BPM")?.value;
      Y && setTempo(Xn(Y, 80, 160));
    }).catch(() => {});
  }, []);
  React.useEffect(() => {
    if (!cf) try {
      localStorage.setItem(draftStorageKey, JSON.stringify(strokes));
    } catch {
      setNotice("This browser cannot keep a draft. Save your drawing before leaving.");
    }
  }, [strokes]);
  React.useEffect(() => {
    Ne.current.prepare(Xr, e ? tempo : ts);
  }, [Xr, tempo, e]);
  React.useEffect(() => {
    let y = Ne.current;
    let N = () => y.setHidden(document.hidden);
    let Y = at => {
      at.persisted ? y.setHidden(!0) : y.dispose();
    };
    let te = () => y.setHidden(document.hidden);
    N();
    document.addEventListener("visibilitychange", N);
    window.addEventListener("pagehide", Y);
    window.addEventListener("pageshow", te);
    return () => {
      document.removeEventListener("visibilitychange", N);
      window.removeEventListener("pagehide", Y);
      window.removeEventListener("pageshow", te);
      y.dispose();
    };
  }, []);
  React.useEffect(() => {
    if (!notice) return;
    let y = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(y);
  }, [notice]);
  React.useEffect(() => {
    let y = Ll.current;
    let N = y.getContext("2d");
    let Y;
    let te = new ResizeObserver(([he]) => {
      let {
        width: me,
        height: ie
      } = he.contentRect;
      let Z = Math.min(devicePixelRatio || 1, 3);
      Jn.current = {
        w: me,
        h: ie
      };
      y.width = Math.round(me * Z);
      y.height = Math.round(ie * Z);
      N.setTransform(Z, 0, 0, Z, 0, 0);
      Y = Pl(N);
    });
    te.observe(as.current);
    let at = () => {
      let {
        w: he,
        h: me
      } = Jn.current;
      let ie = Gt.current;
      N.fillStyle = Y || "#f8f4ea";
      N.fillRect(0, 0, he, me);
      let Z = he;
      let Te = me;
      let ct = 0;
      let Qe = 0;
      let dt = 1;
      ie.started || (dt = Math.min((he - 16) / 340, (me - 20) / 400), Z = 340 * dt, Te = 400 * dt, ct = (he - Z) / 2, Qe = (me - Te) / 2);
      let zf = ie.started ? ie.strokes : rs;
      for (let et of zf) Qr(N, {
        ...et,
        width: et.width * dt,
        points: et.points.map(ft => ({
          x: ct + ft.x * Z,
          y: Qe + ft.y * Te
        }))
      });
      if ($e.current && !ie.eraser && Qr(N, {
        ...$e.current,
        points: $e.current.points.map(et => ({
          x: et.x * he,
          y: et.y * me
        }))
      }), ie.playing || !ie.started) {
        let et = ie.playing || ie.demoPaused ? _e.current.progress() : (performance.now() - ds.current) / 1000 / (60 / ts * 8) % 1;
        let ft = ct + et * Z;
        y.dataset.scan = et.toFixed(3);
        let Rl = N.createLinearGradient(ft - 18, 0, ft, 0);
        Rl.addColorStop(0, "rgba(97,120,101,0)");
        Rl.addColorStop(1, "rgba(97,120,101,.075)");
        N.fillStyle = Rl;
        N.fillRect(Math.max(0, ft - 18), Qe, 18, Te);
        N.strokeStyle = "rgba(90,126,105,.4)";
        N.lineWidth = 1;
        N.beginPath();
        N.moveTo(ft, Qe);
        N.lineTo(ft, Qe + Te);
        N.stroke();
        N.fillStyle = "#627f70";
        N.beginPath();
        N.arc(ft, Qe + 3, 2.5, 0, Math.PI * 2);
        N.fill();
        for (let vn of ie.events) {
          let Il = (et - (vn.c + 0.5) / 32 + 1) % 1;
          Il < 0.045 && (N.globalAlpha = (1 - Il / 0.045) * 0.62, N.strokeStyle = ut[vn.colorId].hex, N.lineWidth = 1.3, N.beginPath(), N.arc(ct + (vn.visualX ?? vn.x) * Z, Qe + (vn.visualY ?? vn.y) * Te, 4 + Il * 110, 0, Math.PI * 2), N.stroke(), N.globalAlpha = 1);
        }
      }
      cs.current = requestAnimationFrame(at);
    };
    at();
    return () => {
      te.disconnect();
      cancelAnimationFrame(cs.current);
    };
  }, []);
  let Gr = y => {
    let N = Ll.current.getBoundingClientRect();
    return {
      x: Xn((y.clientX - N.left) / N.width, 0, 1),
      y: Xn((y.clientY - N.top) / N.height, 0, 1)
    };
  };
  let gn = React.useRef(null);
  let fs = y => {
    let {
      w: N,
      h: Y
    } = Jn.current;
    let te = 18;
    let at = [];
    for (let he of gn.current || strokes) {
      let me = [];
      let ie = [];
      he.points.length === 1 && ie.push(he.points[0]);
      for (let Z = 1; Z < he.points.length; Z++) {
        let Te = he.points[Z - 1];
        let ct = he.points[Z];
        let Qe = Math.max(1, Math.ceil(Math.hypot((Te.x - ct.x) * N, (Te.y - ct.y) * Y) / 3));
        for (let dt = 0; dt <= Qe; dt++) ie.push({
          x: Te.x + (ct.x - Te.x) * dt / Qe,
          y: Te.y + (ct.y - Te.y) * dt / Qe
        });
      }
      for (let Z of ie) Math.hypot((y.x - Z.x) * N, (y.y - Z.y) * Y) < te ? (me.length && at.push({
        ...he,
        points: me
      }), me = []) : me.push(Z);
      me.length && at.push({
        ...he,
        points: me
      });
    }
    gn.current = at;
    Gt.current.strokes = at;
  };
  let Sf = y => {
    !e || Yt.current || recording || y.button > 0 || (y.currentTarget.setPointerCapture(y.pointerId), erasing ? (gn.current = strokes, fs(Gr(y))) : $e.current = {
      colorId: brushIndex,
      width: brushWidth,
      points: [Gr(y)]
    });
  };
  let Ef = y => {
    y.currentTarget.hasPointerCapture(y.pointerId) && (erasing ? fs(Gr(y)) : $e.current && $e.current.points.push(Gr(y)));
  };
  let ps = y => {
    y.currentTarget.hasPointerCapture(y.pointerId) && y.currentTarget.releasePointerCapture(y.pointerId);
    erasing && gn.current ? (zl(gn.current), gn.current = null) : $e.current && (zl([...strokes, $e.current]), $e.current = null);
  };
  let hs = () => Ne.current.toggle();
  let ms = () => {
    Zn.current || (Zn.current = !0, Gt.current.started = !0, _e.current.pause(), t(!0));
  };
  React.useEffect(() => {
    Nl.current = window.PlayableHostV1(window, {
      start: ms,
      phase: () => Zn.current ? "draw" : "idle"
    });
    ff(Nl.current.enabled);
  }, []);
  let gs = y => {
    !Zn.current && !Nl.current?.enabled && (y.type !== "keydown" || ["Enter", " "].includes(y.key)) && (y.preventDefault(), ms());
  };
  let Zr = y => {
    y.target.closest("[data-playback-control]") || y.type === "keydown" && (y.repeat || y.metaKey || y.ctrlKey || y.altKey) || Ne.current.gesture();
  };
  let Cf = y => {
    setBrushIndex(y);
    setErasing(!1);
    Ne.current.wanted && _e.current.preview(y);
  };
  let Mf = () => {
    Xt.current.length && ($e.current = null, setStrokes(Xt.current.pop()), setUndoCount(Xt.current.length));
  };
  let Pf = () => {
    $e.current = null;
    _e.current.pause();
    zl([]);
  };
  let _f = async () => {
    if (Yt.current || !mn.length) return;
    Yt.current = !0;
    let y = !1;
    let N = new AbortController();
    Kt.current = N;
    let Y = Ne.current.wanted;
    Ne.current.pause();
    setActiveMenu(null);
    setNotice("");
    I(!0);
    st(0);
    try {
      if (await _e.current.unlock(), N.signal.aborted) throw new DOMException("Cancelled", "AbortError");
      if (_e.current.ctx.state !== "running") throw Error("interrupted");
      let te = await recordSketchVideo({
        strokes: strokes,
        events: mn,
        loop: _e.current.current,
        width: Jn.current.w,
        height: Jn.current.h,
        context: _e.current.ctx,
        signal: N.signal,
        onProgress: st
      });
      Fe.current && URL.revokeObjectURL(Fe.current);
      Fe.current = URL.createObjectURL(te.blob);
      setRecording({
        ...te,
        url: Fe.current
      });
      y = !0;
      pe.current = Y;
    } catch (te) {
      te.name !== "AbortError" && setNotice(te.message === "unsupported" ? "Video export is unavailable in this browser. Try an updated browser." : "Could not create or download the video. Please try again.");
    } finally {
      Yt.current = !1;
      Kt.current = null;
      I(!1);
      !y && Y && !document.hidden && Ne.current.play();
    }
  };
  let Nf = () => {
    try {
      downloadRecording(recording.blob, recording.name);
    } catch {
      setNotice("Could not create or download the video. Please try again.");
    }
  };
  let Tf = async () => {
    try {
      let y = new File([recording.blob], recording.name, {
        type: recording.blob.type
      });
      await navigator.share({
        files: [y]
      });
    } catch (y) {
      y.name !== "AbortError" && setNotice("Sharing could not open. Use Download Video instead.");
    }
  };
  let Lf = recording && navigator.canShare?.({
    files: [new File([recording.blob], recording.name, {
      type: recording.blob.type
    })]
  });
  return <div className={"phone-viewport"} ref={ss} onPointerDownCapture={Zr} onPointerUpCapture={Zr} onClickCapture={Zr} onKeyDownCapture={Zr}>{<div className={"phone-frame"} style={{
      width: 390 * viewScale,
      height: 598 * viewScale
    }}>{<main style={{
        transform: `scale(${viewScale})`
      }} className={"studio" + (e ? "" : " is-cover")} data-exporting={_} data-build={"02-video-export-r10"} data-hosted={Kr} data-start-count={Zn.current ? 1 : 0} data-display-scale={viewScale} data-demo-paused={g} data-mode={e ? "draw" : "demo"} data-score={e ? kf : bu(os)} data-notes={Xr.length} data-strokes={e ? strokes.length : rs.length} data-playing={playing} data-audio-state={hf} data-playback-wanted={gf} data-autoplay-waiting={yf} data-contexts={_e.current.contextCount} data-audio-starts={_e.current.sourceStarts}>{<style>{"@font-face{font-family:Poppins;src:url('./assets/fonts/poppins/Poppins-Regular.woff2')}@font-face{font-family:Poppins;src:url('./assets/fonts/poppins/Poppins-Bold.woff2');font-weight:700}"}</style>}{<header className={"header"}>{<h1>{title}</h1>}</header>}{<div className={"paper-wrap"}>{<div className={"canvas-area" + (erasing && e ? " erasing" : "")} ref={as}>{<canvas ref={Ll} aria-label={e ? "Musical drawing canvas" : Kr ? "Musical painting" : "Start drawing on paper"} role={e || Kr ? "img" : "button"} tabIndex={!e && !Kr ? 0 : void 0} onClick={gs} onKeyDown={gs} onPointerDown={Sf} onPointerMove={Ef} onPointerUp={ps} onPointerCancel={ps} />}{!e && <button className={"icon-btn cover-sound"} data-playback-control={!0} aria-label={playing ? "Pause painting" : "Play painting sound"} aria-pressed={playing} onClick={hs}>{<SketchToolIcon name={playing ? "pause" : "sound"} size={18} />}</button>}</div>}</div>}{<div className={"footer-slot"}>{e && <section className={"controls-area"} aria-label={"Drawing and music controls"}>{<div className={"tool-dock"} ref={is} role={"group"} aria-label={"Drawing and music toolbar"}>{<button className={"dock-button paint-trigger" + (activeMenu === "paint" ? " expanded" : "")} style={{
                "--pigment": ut[brushIndex].hex
              }} aria-label={"Brush settings: " + ut[brushIndex].name + ", " + {
                4: "Fine",
                8: "Medium",
                13: "Broad"
              }[brushWidth]} aria-expanded={activeMenu === "paint"} aria-controls={"paint-options"} onClick={y => pf("paint", y)}>{<span className={"current-pigment brush-sample"}>{<SketchToolIcon name={"pencil"} size={15} />}</span>}{<span className={"disclosure"} aria-hidden={"true"} />}</button>}{<button className={"dock-button" + (erasing ? " selected" : "")} aria-label={"Eraser"} aria-pressed={erasing} onClick={() => {
                setErasing(!0);
                setActiveMenu(null);
              }}>{<SketchToolIcon name={"eraser"} size={21} />}</button>}{<button className={"dock-button"} aria-label={"Undo"} onClick={() => {
                setActiveMenu(null);
                Mf();
              }} disabled={!undoCount}>{<SketchToolIcon name={"undo"} size={20} />}</button>}{<button className={"dock-button"} aria-label={"Clear"} onClick={() => {
                setActiveMenu(null);
                Pf();
              }} disabled={!strokes.length}>{<SketchToolIcon name={"clear"} size={21} />}</button>}{<button className={"dock-button play-trigger"} data-playback-control={!0} aria-label={playing ? "Pause" : "Play"} onClick={() => {
                setActiveMenu(null);
                hs();
              }} disabled={!mn.length}>{<SketchToolIcon name={playing ? "pause" : "play"} size={20} />}</button>}{<button className={"dock-button"} aria-label={"Download video"} onClick={() => {
                setActiveMenu(null);
                _f();
              }} disabled={!strokes.length}>{<SketchToolIcon name={"save"} size={21} />}</button>}{activeMenu === "paint" && <div className={"floating-menu paint-menu"} id={"paint-options"}>{<div className={"color-options"} role={"group"} aria-label={"Instrument colors"}>{ut.map(y => <button className={"color-option" + (!erasing && y.id === brushIndex ? " selected" : "")} style={{
                    "--pigment": y.hex
                  }} aria-label={y.name + " brush"} aria-pressed={!erasing && y.id === brushIndex} onClick={() => {
                    Cf(y.id);
                    Tl();
                  }} key={y.id}>{<span className={"current-pigment"} />}</button>)}</div>}{<div className={"width-options"} role={"group"} aria-label={"Brush width"}>{[4, 8, 13].map((y, N) => <button className={"dock-button width-option" + (brushWidth === y ? " selected" : "")} aria-label={["Fine brush", "Medium brush", "Broad brush"][N]} aria-pressed={brushWidth === y} onClick={() => {
                    setBrushWidth(y);
                    setErasing(!1);
                    Tl();
                  }} key={y}>{<i style={{
                      width: y,
                      height: y
                    }} />}</button>)}</div>}</div>}</div>}</section>}</div>}{(_ || recording) && <div className={"video-export-shade"}>{<section className={"video-export-panel"} role={"dialog"} aria-modal={"true"} aria-label={"Your Music Video"}>{_ ? <React.Fragment>{<p>{"Creating your music video…"}</p>}{<progress max={"1"} value={ke} />}{<button onClick={() => Kt.current?.abort()}>{"Cancel"}</button>}</React.Fragment> : <React.Fragment>{<h2 className={"video-export-heading"}>{"Your Music Video"}</h2>}{<button className={"video-export-close"} onClick={Gn} aria-label={"Close"} title={"Close"}>{<svg width={22} height={22} viewBox={"0 0 24 24"} fill={"none"} stroke={"currentColor"} strokeWidth={1.6} strokeLinecap={"round"} aria-hidden={"true"}>{<path d={"M6 6l12 12M18 6 6 18"} />}</svg>}</button>}{<video src={recording.url} controls={!0} playsInline={!0} preload={"metadata"} />}{<div className={"video-export-actions"}>{<button onClick={Nf}>{"Download Video"}</button>}{<button onClick={Tf} disabled={!Lf}>{"Share"}</button>}</div>}</React.Fragment>}</section>}</div>}{notice && <div className={"notice"} role={"alert"}>{notice}</div>}</main>}</div>}</div>;
}

// The scene and its styles belong to this editable game module.
const sceneStyles = `/* bundle.css */
:root{
font-family:Poppins,PingFang SC,Microsoft YaHei,system-ui,sans-serif;color:#493c35;background:#f1e9de;font-synthesis:none}
*{
box-sizing:border-box}
html,body,#game-root{
width:100%;height:100%;margin:0}
body{
overflow:hidden;-webkit-tap-highlight-color:transparent}
button,input,canvas{
-webkit-tap-highlight-color:transparent}
button{
font:inherit;cursor:pointer;user-select:none;transition:background .18s,box-shadow .18s,transform .18s}
button:disabled{
cursor:default;opacity:.35}
button:focus-visible,input:focus-visible,canvas:focus-visible{
outline:2px solid #567f73;outline-offset:-3px}
button:active:not(:disabled){
transform:translateY(1px)}
svg{
display:block;flex:none}
.phone-viewport{
width:100%;height:100%;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px);display:grid;place-items:center;overflow:hidden;background:radial-gradient(ellipse at 16% 0,#fff8ef 0,transparent 60%),#f1e9de}
.phone-frame{
position:relative;overflow:hidden}
.studio{
width:390px;height:598px;min-height:0;margin:0;transform-origin:top left;top:0;left:0;display:flex;flex-direction:column;padding:30px 30px 50px;background:transparent;position:absolute}
.header{
text-align:center;flex:none;padding:0 0 16px}
.header h1{
font:inherit;font-size:24px;font-weight:400;line-height:1.25;letter-spacing:-.45px;overflow-wrap:anywhere;margin:0}
.paper-wrap{
position:relative;flex:0 0 405px;height:405px;min-height:0;isolation:isolate;padding:0 4px 6px}
.paper-wrap:after{
content:"";position:absolute;inset:4px 2px 2px;border-radius:16px;background:#e8decd;border:1px solid #d0c3ae;z-index:-1;box-shadow:0 1px 1px #65543d18}
.canvas-area{
height:100%;width:100%;position:relative;overflow:hidden;border:1px solid #cfc2ae;border-radius:16px;background:#f8f4ea;box-shadow:inset 0 1px 2px #fff9,0 1px 1px #705c3410}
.canvas-area canvas{
position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;cursor:crosshair}
.canvas-area.erasing canvas{
cursor:cell}
.is-cover .paper-wrap{
width:100%;max-width:600px;align-self:center}
.is-cover canvas{
cursor:pointer}
.cover-sound{
position:absolute;top:10px;right:10px;z-index:2;background:#fbf7eecc!important;width:36px!important;height:36px!important;border-color:#dfd6c680!important;border-radius:50%!important;color:#85765f!important;box-shadow:0 1px 3px #705c3408}
.footer-slot{
flex:0 0 67px;height:67px;min-height:0}
.studio:not(.is-cover){
padding-bottom:40px}
.studio:not(.is-cover) .footer-slot{
flex-basis:77px;height:77px;padding-top:10px}
.controls-area{
position:relative;width:100%;height:67px;margin:0;display:flex;flex-direction:column;gap:3px}
.palette-row{
display:flex;align-items:center;justify-content:center;gap:7px}
.colors{
display:flex;justify-content:space-between;gap:3px;flex:none}
.swatch{
width:32px;height:32px;min-width:32px;min-height:32px;flex:0 0 32px;aspect-ratio:1;border-radius:50%;padding:1px;position:relative;border:1px solid transparent;background:transparent}
.pigment{
width:100%;height:100%;aspect-ratio:1;border-radius:50%;display:block;background:radial-gradient(circle at 32% 23%,#ffffff30,transparent 62%),var(--pigment);box-shadow:inset 0 1px 1px #fff5,inset 0 -2px 3px #553d2026,0 1px 2px #6d594b24;position:relative}
.pigment:after{
content:"";position:absolute;inset:3px;border-radius:50%;background-image:radial-gradient(#fff5 .45px,transparent .8px);background-size:5px 7px;opacity:.28}
.swatch.selected{
border-color:var(--pigment);background:#fff7}
.selection-dot{
display:none;position:absolute;bottom:-5px;left:calc(50% - 2px);width:4px;height:4px;border-radius:50%;background:var(--pigment)}
.selected .selection-dot{
display:none}
.swatch:hover{
background:#fff8}
.divider{
width:1px;height:23px;background:#d6cbbb;margin:0 1px;flex:none}
.icon-btn{
width:40px;height:40px;flex:0 0 40px;padding:0;display:grid;place-items:center;border:1px solid transparent;border-radius:12px;background:transparent;color:#817160}
.icon-btn:hover{
background:#fff6}
.icon-btn.selected,.icon-btn[aria-pressed=true]{
background:#fcf7ec;border-color:#ccbeaa;color:#493c35}
.eraser{
width:32px;height:32px;flex-basis:32px;border-radius:9px;background:#fbf6ed;border-color:#dacdbb;box-shadow:0 2px 2px #6e58300a}
.tools-row{
display:flex;align-items:center;gap:12px}
.brush-width{
display:flex;align-items:center;gap:2px;flex:0 0 136px}
.brush-width button{
display:grid;place-items:center;width:44px;height:32px;min-width:44px;flex:0 0 44px;padding:0;border:1px solid transparent;border-radius:9px;background:transparent;color:#968570}
.brush-width button.selected{
background:#fff7;border-color:#d6c9b7;color:#5f735f}
.brush-width i{
border-radius:50%;background:currentColor;display:block}
.action-row{
display:grid;grid-template-columns:repeat(4,44px);gap:2px;flex:0 0 182px}
.btn-primary,.btn-secondary{
height:32px;display:flex;align-items:center;justify-content:center;border-radius:9px;border:1px solid #d9cbb7;padding:0;box-shadow:none}
.btn-primary{
background:#536f5e;color:#fff9ed;border-color:#536f5e;box-shadow:inset 0 1px #ffffff20}
.btn-primary:hover:not(:disabled){
background:#496553}
.btn-secondary{
background:#fbf7ef;color:#756353}
.btn-secondary:hover:not(:disabled){
background:#fffdf8}
.controls-area button:active:not(:disabled){
transform:none;filter:brightness(.97)}
.notice{
position:absolute;left:30px;right:30px;bottom:260px;font-size:18px;line-height:1.4;color:#faf4e9;background:#586855f2;border-radius:12px;padding:10px 14px;z-index:3;text-align:center;pointer-events:none}
@media (prefers-reduced-motion:reduce){
button{
transition:none}
}
.controls-area{
height:67px;justify-content:flex-end;gap:0}
.tool-dock{
position:relative;display:flex;align-items:center;justify-content:space-between;width:330px;height:56px;padding:5px;border:1px solid #dcd0bd;border-radius:17px;background:#fbf7ed;box-shadow:inset 0 1px #fff9}
.dock-button,.color-option{
position:relative;flex:0 0 44px;display:flex;align-items:center;justify-content:center;width:44px;height:44px;min-width:44px;min-height:44px;margin:0;padding:0;border:1px solid transparent;border-radius:12px;background:transparent;color:#756957;box-shadow:none}
.dock-button:hover:not(:disabled),.color-option:hover{
background:#eee6d8}
.dock-button.selected,.dock-button.expanded{
background:#e9e2d4;border-color:#d6c8b1;color:#4f6354}
.current-pigment{
display:block;width:24px;height:24px;border-radius:50%;background:var(--pigment);box-shadow:inset 0 1px 1px #fff4,inset 0 -1px 1px #0001}
.disclosure{
position:absolute;right:5px;bottom:7px;width:3px;height:3px;border-right:1px solid currentColor;border-bottom:1px solid currentColor;transform:rotate(45deg);opacity:.65}
.play-trigger{
background:#536f5e;color:#fff9ed;border-color:#536f5e}
.play-trigger:hover:not(:disabled){
background:#496553}
.dock-button.play-trigger:disabled{
background:#c8d2c3;border-color:#c8d2c3;color:#f8f5ed;opacity:1}
.dock-button:disabled{
opacity:.32}
.floating-menu{
position:absolute;bottom:calc(100% + 10px);display:flex;align-items:center;gap:8px;padding:8px;border:1px solid #d6c9b7;border-radius:17px;background:#fbf7ee;box-shadow:0 6px 18px #65543d20;z-index:4}
.paint-menu{
left:-1px;width:330px;display:flex;flex-direction:column;gap:8px}
.color-options{
display:flex;justify-content:space-between;gap:0;width:100%}
.width-options{
display:flex;justify-content:center;gap:16px;width:100%;padding-top:8px;border-top:1px solid #e4dac9}
.brush-sample{
display:grid;place-items:center;color:#fff9ed}
.color-option.selected{
background:#e9e2d4}
.color-option.selected .current-pigment{
outline:1px solid var(--pigment);outline-offset:3px}
.width-option i{
display:block;border-radius:50%;background:currentColor}
.notice{
z-index:100}


/* Round 4: export uses the sketchpad's warm paper and olive controls. */
.video-export-shade{
position:absolute;inset:0;z-index:80;background:#eee7daed;display:grid;place-items:center;padding:30px}

.video-export-panel{
position:relative;width:100%;max-width:330px;max-height:100%;overflow:auto;background:linear-gradient(145deg,#fffaf0,#f8f3e7);border:1px solid #cec1aa;border-radius:20px;padding:18px;box-shadow:0 3px 0 #e4d8c5,0 12px 30px #65543d20;color:#493c35;font:16px/1.45 Poppins,system-ui,sans-serif;text-align:center}

.video-export-heading{
margin:0 40px 16px 0;min-height:28px;text-align:left;font:500 20px/1.35 Poppins,system-ui,sans-serif;letter-spacing:-.35px}

.video-export-panel video{
width:100%;max-height:300px;display:block;object-fit:contain;background:#f8f4ea;border:1px solid #d9cdb8;border-radius:12px;box-shadow:inset 0 1px 2px #fff9}

.video-export-actions{
display:grid;grid-template-columns:1fr;gap:10px;margin-top:16px;align-items:stretch}

.video-export-panel button{
display:flex;align-items:center;justify-content:center;gap:7px;border:1px solid #cbbda5;border-radius:12px;color:#4f6354;background:#fbf7ee;padding:11px 10px;font:500 17px/1.25 Poppins,system-ui,sans-serif;min-height:48px;cursor:pointer}

.video-export-actions button:first-child{
background:#536f5e;color:#fff9ed;border-color:#536f5e;box-shadow:0 2px 0 #3e5747}

.video-export-actions button:hover:not(:disabled){
background:#eee6d8}

.video-export-actions button:first-child:hover:not(:disabled){
background:#496553}

.video-export-actions button:disabled{
opacity:.4;cursor:default;box-shadow:none}

.video-export-panel .video-export-close{
position:absolute;top:9px;right:8px;width:44px;height:44px;min-height:44px;border:0;background:transparent;color:#756957;padding:0;box-shadow:none}

.video-export-panel .video-export-close:hover{
background:#eee6d8}

.video-export-panel progress{
display:block;width:100%;height:8px;accent-color:#536f5e;margin:24px 0;border:0;border-radius:8px;overflow:hidden;background:#e9dfce}

.video-export-panel progress::-webkit-progress-bar{
background:#e9dfce}

.video-export-panel progress::-webkit-progress-value{
background:#536f5e;border-radius:8px}

.video-export-panel progress::-moz-progress-bar{
background:#536f5e;border-radius:8px}

.video-export-panel>p{
font-size:18px;line-height:1.5;margin:8px 0 16px}

.video-export-panel>button:not(.video-export-close){
width:100%}



    html, body, #game-root {
 width: 100%; height: 100%; margin: 0; padding: 0; overflow: hidden; }

    body {
 background: #f1e9de; -webkit-tap-highlight-color: transparent; }

  `;
const sceneMarkup = `<div id="game-root"></div>`;
const labelKeys = {
  "Symphony Sketchpad": "GAME_TITLE"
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
  document.title = textSettings.GAME_TITLE || "Symphony Sketchpad";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);

  // ./history-storage.js
  (function install_history_storage_js() {
    const unusedExports = {};
    /* Snapshot entry adapter. Load before the unchanged game bundle. */
    (function () {
      'use strict';

      function createNamespacedStorage(storage, namespace) {
        const native = {
          getItem: storage.getItem.bind(storage),
          setItem: storage.setItem.bind(storage),
          removeItem: storage.removeItem.bind(storage),
          key: storage.key.bind(storage)
        };
        const keys = () => {
          const result = [];
          for (let i = 0; i < storage.length; i++) {
            const key = native.key(i);
            if (key !== null && key.startsWith(namespace)) result.push(key.slice(namespace.length));
          }
          return result;
        };
        const requireArgs = (name, count, actual) => {
          if (actual < count) throw new TypeError(name + ' requires ' + count + ' argument(s)');
        };
        const methods = {
          getItem(key) {
            requireArgs('getItem', 1, arguments.length);
            return native.getItem(namespace + String(key));
          },
          setItem(key, value) {
            requireArgs('setItem', 2, arguments.length);
            native.setItem(namespace + String(key), String(value));
          },
          removeItem(key) {
            requireArgs('removeItem', 1, arguments.length);
            native.removeItem(namespace + String(key));
          },
          clear() {
            // Snapshot the keys first: deletion changes the native index order.
            for (const key of keys()) native.removeItem(namespace + key);
          },
          key(index) {
            requireArgs('key', 1, arguments.length);
            const number = Number(index);
            const position = Number.isFinite(number) ? Math.trunc(number) >>> 0 : 0;
            return keys()[position] ?? null;
          }
        };
        // A virtual target keeps unrelated physical keys out of own-key enumeration.
        const target = Object.create(Object.getPrototypeOf(storage));
        return new Proxy(target, {
          get(object, property, receiver) {
            if (property === Symbol.toStringTag) return 'Storage';
            if (property === 'length') return keys().length;
            if (Object.prototype.hasOwnProperty.call(methods, property)) return methods[property];
            if (typeof property === 'string') {
              const value = methods.getItem(property);
              if (value !== null) return value;
            }
            return Reflect.get(object, property, receiver);
          },
          set(_object, property, value) {
            if (typeof property !== 'string') return false;
            methods.setItem(property, value);
            return true;
          },
          deleteProperty(_object, property) {
            if (typeof property === 'string') methods.removeItem(property);
            return true;
          },
          has(object, property) {
            return property === 'length' || Object.prototype.hasOwnProperty.call(methods, property) || typeof property === 'string' && methods.getItem(property) !== null || Reflect.has(object, property);
          },
          ownKeys: keys,
          getOwnPropertyDescriptor(_object, property) {
            if (typeof property !== 'string') return undefined;
            const value = methods.getItem(property);
            return value === null ? undefined : {
              value,
              writable: true,
              enumerable: true,
              configurable: true
            };
          },
          defineProperty(_object, property, descriptor) {
            if (typeof property !== 'string' || !('value' in descriptor) || descriptor.configurable === false) return false;
            methods.setItem(property, descriptor.value);
            return true;
          },
          // Virtual storage entries cannot truthfully become non-configurable.
          preventExtensions() {
            return false;
          }
        });
      }
      function install(root, namespace) {
        if (typeof namespace !== 'string' || !namespace || !namespace.endsWith(':')) {
          throw new TypeError('A fixed snapshot storage namespace ending in : is required');
        }
        if (root.__PLAYABLE_HISTORY_STORAGE__ !== undefined) {
          if (root.__PLAYABLE_HISTORY_STORAGE__ === namespace) return;
          throw new Error('This window already uses another snapshot storage namespace');
        }
        const adapters = ['localStorage', 'sessionStorage'].map(name => {
          let owner = root;
          while (owner && !Object.prototype.hasOwnProperty.call(owner, name)) owner = Object.getPrototypeOf(owner);
          const descriptor = owner && Object.getOwnPropertyDescriptor(owner, name);
          if (!descriptor || owner === root && descriptor.configurable === false) {
            throw new Error('Cannot isolate ' + name);
          }
          let previous, wrapped;
          const read = descriptor.get ? () => descriptor.get.call(root) : () => descriptor.value;
          return {
            name,
            descriptor: {
              configurable: true,
              enumerable: descriptor.enumerable,
              get() {
                // Read on every access so native SecurityError is never hidden.
                const storage = read();
                if (storage !== previous) {
                  wrapped = createNamespacedStorage(storage, namespace);
                  previous = storage;
                }
                return wrapped;
              }
            }
          };
        });
        for (const adapter of adapters) Object.defineProperty(root, adapter.name, adapter.descriptor);
        Object.defineProperty(root, '__PLAYABLE_HISTORY_STORAGE__', {
          value: namespace
        });
      }
      if ('undefined' === 'object' && unusedExports.value) unusedExports.value = {
        createNamespacedStorage,
        install
      };
      if (typeof window !== 'undefined' && window.document) {
        install(window, "playable-history:02:v3-r6:");
      }
    })();
  })();

  // ./host-start.js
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
