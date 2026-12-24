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
import { WebGLRenderer as Rp, Scene as uu, PerspectiveCamera as Bn, Group as xs, TextureLoader as _u, SRGBColorSpace as $n, MathUtils as Ru, PlaneGeometry as ea, MeshBasicMaterial as Qo, DoubleSide as ji, Mesh as hi, Vector3 as j } from "three";

// Editable game logic recovered from the current application; third-party library code is imported, not embedded.

var puzzleLevels = [{
  rows: 8,
  depth: 34,
  tilt: [0.45, 0.85],
  tolerance: 3.5,
  hold: 500,
  colour: "#F4F646"
}, {
  rows: 14,
  depth: 78,
  tilt: [0.95, 1.6],
  tolerance: 1.8,
  hold: 650,
  colour: "#E9B8F5"
}, {
  rows: 18,
  depth: 112,
  tilt: [1.45, 2.35],
  tolerance: 0.9,
  hold: 800,
  colour: "#78DFD3"
}];
function uh(n) {
  return Math.round(n / (Math.PI * 2)) * Math.PI * 2;
}
function ch(n) {
  return Math.abs(n - uh(n));
}
function Sy(n, e, t) {
  return ch(n) < t * Math.PI / 180 && ch(e) < t * Math.PI / 180;
}
function bm(n, e, t = 0.005) {
  return t * (Math.max(ch(n), ch(e)) < 0.28 ? 0.5 : 1);
}
function vy(n, e = Math.random) {
  return (e() < 0.5 ? -1 : 1) * (n.tilt[0] + e() * (n.tilt[1] - n.tilt[0]));
}
function Am(n, e = Math.random) {
  for (let i = 0; i < 24; i++) {
    let r = vy(n, e);
    let s = vy(n, e);
    if (Math.abs(Math.cos(r) * Math.cos(s)) >= 0.14) return [r, s];
  }
  let t = Math.abs(Math.cos(n.tilt[0])) > Math.abs(Math.cos(n.tilt[1])) ? n.tilt[0] : n.tilt[1];
  return [t, -t];
}
var CanvasPuzzleRenderer = class {
  constructor(e) {
    if (this.domElement = e, this.context = e.getContext("2d", {
      alpha: !0
    }), !this.context) throw new Error("The picture could not open. Please retry.");
    this.ratio = 1;
    this.width = this.height = 1;
    e.dataset.renderer = "canvas2d";
  }
  setPixelRatio(e) {
    this.ratio = e;
    this.setSize(this.width, this.height);
  }
  setSize(e, t) {
    this.width = Math.max(1, e);
    this.height = Math.max(1, t);
    this.domElement.width = Math.round(this.width * this.ratio);
    this.domElement.height = Math.round(this.height * this.ratio);
    this.domElement.style.width = this.width + "px";
    this.domElement.style.height = this.height + "px";
  }
  render(e, t) {
    e.updateMatrixWorld();
    t.updateMatrixWorld();
    let i = this.context;
    let r = this.domElement.width;
    let s = this.domElement.height;
    i.setTransform(1, 0, 0, 1, 0, 0);
    i.clearRect(0, 0, r, s);
    let o = [];
    e.traverse(a => {
      if (!a.isMesh || !a.visible || !a.material.map?.image) return;
      let l = a.geometry.attributes.position;
      let c = a.geometry.attributes.uv;
      let u = Array.from({
        length: l.count
      }, (h, f) => {
        let p = new j().fromBufferAttribute(l, f).applyMatrix4(a.matrixWorld).project(t);
        return {
          x: (p.x + 1) * r / 2,
          y: (1 - p.y) * s / 2,
          z: p.z,
          u: c.getX(f),
          v: 1 - c.getY(f)
        };
      });
      o.push({
        mesh: a,
        points: u,
        depth: u.reduce((h, f) => h + f.z, 0) / u.length
      });
    });
    o.sort((a, l) => l.depth - a.depth);
    for (let {
      mesh: a,
      points: l
    } of o) {
      let c = a.geometry.index.array;
      let u = a.material.map.image;
      for (let h = 0; h < c.length; h += 3) {
        let f = [l[c[h]], l[c[h + 1]], l[c[h + 2]]];
        if (f.some(P => !Number.isFinite(P.x + P.y) || P.z < -1 || P.z > 1)) continue;
        let [p, m, y] = f;
        let g = p.u * u.width;
        let d = p.v * u.height;
        let _ = m.u * u.width - g;
        let v = m.v * u.height - d;
        let S = y.u * u.width - g;
        let w = y.v * u.height - d;
        let M = _ * w - S * v;
        if (Math.abs(M) < 1e-8) continue;
        let b = m.x - p.x;
        let x = m.y - p.y;
        let A = y.x - p.x;
        let R = y.y - p.y;
        let C = (b * w - A * v) / M;
        let O = (x * w - R * v) / M;
        let L = (A * _ - b * S) / M;
        let U = (R * _ - x * S) / M;
        i.save();
        i.beginPath();
        let D = (p.x + m.x + y.x) / 3;
        let I = (p.y + m.y + y.y) / 3;
        f.forEach((P, k) => {
          let V = P.x - D;
          let W = P.y - I;
          let G = Math.hypot(V, W) || 1;
          let re = P.x + V / G * 0.35;
          let ie = P.y + W / G * 0.35;
          k ? i.lineTo(re, ie) : i.moveTo(re, ie);
        });
        i.closePath();
        i.clip();
        i.setTransform(C, O, L, U, p.x - C * g - L * d, p.y - O * g - U * d);
        i.drawImage(u, 0, 0);
        i.restore();
      }
    }
  }
  dispose() {
    this.domElement.remove();
  }
};
function createPuzzleRenderer(n) {
  n.style.display = "block";
  let e;
  let t = 1;
  let i = 1;
  let r = 1;
  let s = !1;
  function o(l) {
    if (s || e instanceof CanvasPuzzleRenderer) return;
    let c = n.cloneNode(!1);
    c.removeAttribute("data-engine");
    c.dataset.rendererReason = l;
    let u = e;
    e = new CanvasPuzzleRenderer(c);
    n.after(c);
    n.style.display = "none";
    e.setPixelRatio(r);
    e.setSize(t, i);
    u?.dispose();
  }
  try {
    let l = n.getContext("webgl2", {
      alpha: !0,
      antialias: !0
    });
    l && !l.isContextLost() ? (e = new Rp({
      canvas: n,
      context: l,
      alpha: !0,
      antialias: !0
    }), n.dataset.renderer = "webgl2") : o("webgl-unavailable");
  } catch {
    o("webgl-initialization-failed");
  }
  let a = l => {
    l.preventDefault();
    o("webgl-context-lost");
  };
  n.addEventListener("webglcontextlost", a);
  return {
    get domElement() {
      return e.domElement;
    },
    setSize(l, c) {
      t = Math.max(1, l);
      i = Math.max(1, c);
      e.setSize(t, i);
    },
    setPixelRatio(l) {
      r = l;
      e.setPixelRatio(l);
    },
    render(l, c) {
      e.render(l, c);
    },
    dispose() {
      s = !0;
      n.removeEventListener("webglcontextlost", a);
      e.dispose();
    }
  };
}
function readConfigValues(n) {
  let e = {};
  (n.tweaks || []).forEach(t => {
    e[t.id] = t.value;
  });
  (n.texts || []).forEach(t => {
    e[t.id] = t.value;
  });
  (n.images || []).forEach(t => {
    e[t.id] = t.path;
  });
  (n.mentions || []).forEach(t => {
    e[t.id] = t.path != null && t.path !== "" ? t.path : t.value;
  });
  (n.motions || []).forEach(t => {
    !t || !t.id || (t.base_path != null && t.base_path !== "" && (e[t.id] = t.base_path, e[t.id + "_BASE"] = t.base_path), t.frame_count != null && (e[t.id + "_COUNT"] = t.frame_count));
  });
  return e;
}
// Short, gesture-activated cues use the built-in audio graph.
class CuePlayer {
  constructor() {
    this.context = null;
    this.muted = false;
    this.voices = new Set();
  }
  async init() {
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      if (!this.context) this.context = new Audio();
      if (this.context.state !== 'running') await this.context.resume();
    } catch {}
  }
  note(hz, duration, offset = 0, type = 'sine', level = .065, drop = false) {
    const context = this.context;
    if (this.muted || !context || context.state !== 'running') return;
    const tone = context.createOscillator(), volume = context.createGain();
    const when = context.currentTime + offset;
    tone.type = type;
    tone.frequency.setValueAtTime(drop ? hz * 4 : hz, when);
    if (drop) tone.frequency.exponentialRampToValueAtTime(hz, when + .025);
    volume.gain.setValueAtTime(0, when);
    volume.gain.linearRampToValueAtTime(level, when + .005);
    volume.gain.exponentialRampToValueAtTime(.0001, when + duration);
    tone.connect(volume);
    volume.connect(context.destination);
    this.voices.add(tone);
    tone.onended = () => { tone.disconnect(); volume.disconnect(); this.voices.delete(tone); };
    tone.start(when);
    tone.stop(when + duration + .01);
  }
  chord(notes, duration, offset = 0) {
    for (const hz of notes) this.note(hz, duration, offset, 'sine', .045);
  }
  stop() {
    for (const tone of this.voices) { try { tone.stop(); } catch {} }
    this.voices.clear();
  }
}
const puzzleAudio = new CuePlayer();
function enablePuzzleAudio() { return puzzleAudio.init(); }
function playClick() { puzzleAudio.note(523.25, .09, 0, 'triangle'); }
function playChord() { puzzleAudio.chord([261.63, 329.63, 392, 523.25], .3); }
function playCompletion() {
  puzzleAudio.chord([261.63, 329.63, 392], .25);
  puzzleAudio.chord([329.63, 392, 523.25], .25, .15);
  puzzleAudio.chord([392, 523.25, 659.25], .5, .3);
}
function PhotoPuzzleScene({
  imgSrc: n,
  config: e,
  onSnapComplete: t,
  resetCounter: i,
  difficulty: r,
  exportRef: s,
  paused,
  showGuide: o
}) {
  let a = React.useRef(null);
  let l = React.useRef(null);
  let c = React.useRef(null);
  let [u, h] = React.useState("loading");
  let [f, p] = React.useState(0);
  React.useEffect(() => {
    if (!l.current || !a.current) return;
    let S = !0;
    let w = !1;
    h("loading");
    document.documentElement.dataset.puzzleReady = "false";
    let M = () => {
      S && h("error");
    };
    let b = a.current;
    let x = b.clientWidth;
    let A = b.clientHeight;
    let R = new uu();
    let C = new Bn(45, x / A, 0.1, 1000);
    let O = e.CAM_Z || 100;
    C.position.z = O;
    let L;
    try {
      L = createPuzzleRenderer(l.current);
    } catch {
      M();
      return;
    }
    L.setSize(x, A);
    L.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    let U = new xs();
    R.add(U);
    let D = [];
    let I = new _u();
    let P = setTimeout(M, 15000);
    I.load(n, ie => {
      if (!S) {
        ie.dispose();
        return;
      }
      clearTimeout(P);
      ie.colorSpace = $n;
      let be = Ru.degToRad(45);
      let se = 2 * Math.tan(be / 2) * O;
      let X = se * (x / A);
      let ee = ie.image.width / ie.image.height;
      let $ = se * 0.84;
      let Ae = $ * ee;
      Ae > X * 0.92 && (Ae = X * 0.92, $ = Ae / ee);
      let Re = r.rows;
      let De = r.rows;
      let ft = Ae / De;
      let Qe = $ / Re;
      for (let ae = 0; ae < Re; ae++) for (let ue = 0; ue < De; ue++) {
        let $e = (ue - (De - 1) / 2) * ft;
        let ze = ((Re - 1) / 2 - ae) * Qe;
        let Ge = (Math.random() - 0.5) * r.depth;
        let F = (O - Ge) / O;
        let lt = $e * F;
        let He = ze * F;
        let ct = new ea(ft, Qe);
        let fe = ct.attributes.uv.array;
        for (let T = 0; T < fe.length; T += 2) {
          let H = fe[T];
          let te = fe[T + 1];
          fe[T] = (ue + H) / De;
          fe[T + 1] = (Re - 1 - ae + te) / Re;
        }
        let It = new Qo({
          map: ie,
          side: ji
        });
        let N = new hi(ct, It);
        N.position.set(lt, He, Ge);
        N.scale.set(F, F, 1);
        N.userData = {
          targetPos: new j($e, ze, 0),
          targetScale: new j(1, 1, 1),
          startPos: new j(lt, He, Ge),
          startScale: new j(F, F, 1)
        };
        U.add(N);
        D.push(N);
      }
      let mt = Am(r);
      U.rotation.set(...mt, 0);
      c.current.pieces = D;
    }, void 0, () => {
      clearTimeout(P);
      M();
    });
    c.current = {
      scene: R,
      camera: C,
      renderer: L,
      group: U,
      pieces: [],
      isDragging: !1,
      isSnapping: !1,
      snapStartTime: 0,
      matchStartTime: 0,
      snapStartParams: null
    };
    let k = () => {
      if (!S || !D.length) throw new Error("画像を読み込んでいます。");
      L.render(R, C);
      let ie = L.domElement;
      let be = document.createElement("canvas");
      be.width = ie.width;
      be.height = ie.height;
      let se = be.getContext("2d");
      if (!se) throw new Error("画像を書き出せません。");
      let X = ie.width / ie.clientWidth;
      se.fillStyle = r.colour;
      se.fillRect(0, 0, be.width, be.height);
      se.fillStyle = "#25251d12";
      for (let ee = 0; ee < be.width; ee += 24 * X) se.fillRect(ee, 0, X, be.height);
      for (let ee = 0; ee < be.height; ee += 24 * X) se.fillRect(0, ee, be.width, X);
      se.drawImage(ie, 0, 0);
      return new Promise((ee, $) => be.toBlob(Ae => Ae ? ee(Ae) : $(new Error("画像を保存できませんでした。")), "image/png"));
    };
    s.current = k;
    let V = () => {
      let ie = b.clientWidth;
      let be = b.clientHeight;
      C.aspect = ie / be;
      C.updateProjectionMatrix();
      L.setSize(ie, be);
    };
    let W = new ResizeObserver(V);
    W.observe(b);
    let G;
    let re = () => {
      if (G = requestAnimationFrame(re), !c.current || paused.current) return;
      let ie = c.current;
      let be = performance.now();
      if (ie.isSnapping && ie.snapStartParams) {
        let se = Math.min((be - ie.snapStartTime) / 1000, 1);
        let X = 1 - Math.pow(1 - se, 3);
        ie.group.rotation.x = Ru.lerp(ie.snapStartParams.rx, ie.snapStartParams.targetRx, X);
        ie.group.rotation.y = Ru.lerp(ie.snapStartParams.ry, ie.snapStartParams.targetRy, X);
        ie.pieces.forEach(ee => {
          ee.position.lerpVectors(ee.userData.startPos, ee.userData.targetPos, X);
          ee.scale.lerpVectors(ee.userData.startScale, ee.userData.targetScale, X);
        });
        se >= 1 && S && !ie.completed && (ie.completed = !0, ie.isSnapping = !1, t());
      } else if (!ie.completed && !ie.isSnapping && ie.pieces.length > 0) {
        let se = ie.group.rotation.x;
        let X = ie.group.rotation.y;
        let ee = uh(se);
        let $ = uh(X);
        Sy(se, X, r.tolerance) && !ie.isDragging ? ie.matchStartTime === 0 ? ie.matchStartTime = be : be - ie.matchStartTime > r.hold && (ie.isSnapping = !0, ie.snapStartTime = be, ie.snapStartParams = {
          rx: se,
          ry: X,
          targetRx: ee,
          targetRy: $
        }, playChord()) : ie.matchStartTime = 0;
      }
      L.domElement.dataset.pitch = ie.group.rotation.x.toFixed(5);
      L.domElement.dataset.yaw = ie.group.rotation.y.toFixed(5);
      L.domElement.dataset.pieces = String(ie.pieces.length);
      L.domElement.dataset.tolerance = String(r.tolerance);
      L.domElement.dataset.depth = String(r.depth);
      L.domElement.dataset.gain = String(bm(ie.group.rotation.x, ie.group.rotation.y, e.SENSITIVITY || 0.005));
      L.render(R, C);
      ie.pieces.length && !w && (w = !0, h("ready"), document.documentElement.dataset.puzzleReady = "true", window.dispatchEvent(new Event("puzzle-scene-ready")));
    };
    re();
    return () => {
      S = !1;
      clearTimeout(P);
      y.current.clear();
      document.documentElement.dataset.puzzleReady = "false";
      s.current === k && (s.current = null);
      W.disconnect();
      cancelAnimationFrame(G);
      D.forEach(ie => {
        ie.geometry.dispose();
        ie.material.dispose();
      });
      D[0]?.material.map && D[0].material.map.dispose();
      L.dispose();
      c.current = null;
    };
  }, [n, e, t, r, f]);
  React.useEffect(() => {
    if (i > 0 && c.current && !c.current.isSnapping) {
      let S = c.current.group;
      let w = Am(r);
      S.rotation.set(...w, 0);
      playClick();
    }
  }, [i]);
  let m = React.useRef({
    x: 0,
    y: 0
  });
  let y = React.useRef(new Map());
  let g = React.useRef(0);
  let d = S => {
    if (!(!c.current || c.current.isSnapping)) {
      if (S.currentTarget.setPointerCapture(S.pointerId), y.current.set(S.pointerId, {
        x: S.clientX,
        y: S.clientY
      }), y.current.size === 2) {
        let w = [...y.current.values()];
        g.current = Math.hypot(w[0].x - w[1].x, w[0].y - w[1].y);
      }
      c.current.isDragging = !0;
      m.current = {
        x: S.clientX,
        y: S.clientY
      };
    }
  };
  let _ = S => {
    if (!c.current || !c.current.isDragging || c.current.isSnapping || !y.current.has(S.pointerId)) return;
    if (y.current.set(S.pointerId, {
      x: S.clientX,
      y: S.clientY
    }), y.current.size === 2) {
      let A = [...y.current.values()];
      let R = Math.hypot(A[0].x - A[1].x, A[0].y - A[1].y);
      let C = c.current.camera;
      C.zoom = Math.max(0.6, Math.min(2, C.zoom * R / Math.max(1, g.current)));
      C.updateProjectionMatrix();
      g.current = R;
      return;
    }
    let w = S.clientX - m.current.x;
    let M = S.clientY - m.current.y;
    m.current = {
      x: S.clientX,
      y: S.clientY
    };
    let b = c.current.group;
    let x = bm(b.rotation.x, b.rotation.y, e.SENSITIVITY || 0.005);
    c.current.group.rotation.y += w * x;
    c.current.group.rotation.x += M * x;
  };
  let v = S => {
    y.current.delete(S.pointerId);
    c.current && (c.current.isDragging = y.current.size > 0);
    let w = y.current.values().next().value;
    w && (m.current = w);
    S.currentTarget.hasPointerCapture(S.pointerId) && S.currentTarget.releasePointerCapture(S.pointerId);
  };
  return <div ref={a} className={"puzzle-board"} style={{
    "--tile": r.colour
  }} onPointerDown={d} onPointerMove={_} onPointerUp={v} onPointerCancel={v}>{<canvas aria-label={"ドラッグでピースを回して絵を完成させよう。"} ref={l} style={{
      display: "block",
      touchAction: "none"
    }} />}{u !== "ready" && <div className={"puzzle-status"} role={u === "error" ? "alert" : "status"} onPointerDown={S => S.stopPropagation()}>{<span>{u === "error" ? "画像を読み込めませんでした。再試行してください。" : "読み込み中…"}</span>}{u === "error" && <button type={"button"} onClick={() => p(S => S + 1)}>{"再試行"}</button>}</div>}{u === "ready" && o && <div className={"puzzle-drag-guide"} aria-hidden={"true"}>{<span className={"puzzle-guide-hand"}>{<GameXk />}</span>}</div>}</div>;
}
function App() {
  let [settings, setSettings] = React.useState(null);
  let [phase, setPhase] = React.useState("idle");
  let [levelIndex, setLevelIndex] = React.useState(0);
  let [o, a] = React.useState(0);
  let [resetCount, setResetCount] = React.useState(0);
  let [u, h] = React.useState(0);
  let [f, p] = React.useState(!1);
  let m = () => {
    phase === "playing" && p(!0);
  };
  const [firstPicture, setFirstPicture] = React.useState(0);
  const [choosing, setChoosing] = React.useState(false);
  const paused = React.useRef(false);
  const closeChoices = () => {paused.current = false; setChoosing(false);};
  let [notice, setNotice] = React.useState("");
  let S = React.useRef(null);
  React.useEffect(() => () => clearTimeout(S.current), []);
  let w = React.useRef(null);
  let M = React.useRef(!1);
  let [b, x] = React.useState(!1);
  let A = async () => {
    if (!M.current) {
      M.current = !0;
      x(!0);
      try {
        if (!w.current) throw new Error("画像を読み込んでいます。");
        let D = await w.current();
        let I = URL.createObjectURL(D);
        let P = document.createElement("a");
        P.href = I;
        P.download = `3d-photo-puzzle-${levelIndex + 1}-${Date.now()}.png`;
        document.getElementById("root").appendChild(P);
        P.click();
        P.remove();
        setTimeout(() => URL.revokeObjectURL(I), 60000);
        setNotice("");
        playClick();
      } catch (D) {
        setNotice(D.message || "保存できませんでした。再試行してください。");
      } finally {
        M.current = !1;
        x(!1);
      }
    }
  };
  React.useEffect(() => {
    let D = !0;
    (async () => {
      let I = {
        tweaks: [],
        texts: [],
        images: []
      };
      try {
        let P = await fetch("./game.config.json", {
          cache: "no-store"
        });
        P.ok && (I = await P.json());
      } catch {}
      D && setSettings(readConfigValues(I));
    })();
    return () => {
      D = !1;
    };
  }, []);
  let R = React.useRef(null);
  React.useEffect(() => {
    if (phase === "playing" && !choosing) {
      let D = performance.now() - o * 1000;
      R.current = setInterval(() => {
        a(Math.floor((performance.now() - D) / 1000));
      }, 1000);
    } else clearInterval(R.current);
    return () => clearInterval(R.current);
  }, [phase, resetCount, choosing]);
  const photos = React.useMemo(() => settings ? [settings.BG_LEVEL_1, settings.BG_LEVEL_2, settings.BG_LEVEL_3].filter(Boolean) : [], [settings]);
  const C = React.useMemo(() => photos.slice(firstPicture).concat(photos.slice(0, firstPicture)), [photos, firstPicture]);
  const choosePicture = index => {
    setFirstPicture(index);
    closeChoices();
    O();
  };
  let O = async () => {
    enablePuzzleAudio().catch(() => {});
    playClick();
    setPhase("playing");
    setLevelIndex(0);
    setNotice("");
    p(false);
    a(0);
    setResetCount(D => D + 1);
  };
  let L = React.useCallback(() => {
    setPhase("transition");
    S.current = setTimeout(() => {
      levelIndex < C.length - 1 ? (setLevelIndex(D => D + 1), setPhase("playing")) : (setPhase("win"), playCompletion());
    }, 2000);
  }, [levelIndex, C.length]);
  if (!settings) return <div style={{
    width: "100%",
    height: "100%",
    background: "#f7f5ec"
  }} />;
  let U = D => {
    let I = Math.floor(D / 60);
    let P = D % 60;
    return `${I}:${P.toString().padStart(2, "0")}`;
  };
  return <div className={"editorial-app"} data-state={phase} data-level={levelIndex + 1} data-picture={C[levelIndex]} style={{
    "--tile": puzzleLevels[levelIndex].colour
  }} onPointerDownCapture={m} onKeyDownCapture={m}>{(phase === "playing" || phase === "transition") && <PhotoPuzzleScene imgSrc={C[levelIndex]} paused={paused} config={settings} onSnapComplete={L} resetCounter={u} difficulty={puzzleLevels[levelIndex]} exportRef={w} showGuide={phase === "playing" && levelIndex === 0 && !f && o < 6} key={resetCount + "-" + levelIndex} />}{(phase === "playing" || phase === "transition") && <header className={"game-hud"}>{<div className={"level-progress"} aria-label={`写真 ${levelIndex + 1} / ${C.length}`}>{C.map((D, I) => <i className={I <= levelIndex ? "done" : ""} key={I} />)}</div>}{<time aria-label={"経過時間"}>{U(o)}</time>}</header>}{phase === "playing" && !choosing && <footer className={"game-tools"}>{<button className={"icon-btn"} aria-label={"写真を選ぶ"} aria-haspopup="dialog" disabled={b} onClick={() => {paused.current = true; setChoosing(true);}}>{<PuzzleToolIcon name={"photo"} />}</button>}{<button className={"icon-btn"} aria-label={"視点を戻す"} onClick={() => h(D => D + 1)}>{<PuzzleToolIcon name={"reset"} />}</button>}{<button className={"icon-btn"} aria-label={"画像を保存"} disabled={b} aria-busy={b} onClick={A}>{<PuzzleToolIcon name={"download"} />}</button>}</footer>}{phase === "transition" && <div className={"snap-feedback"} aria-label={"完成！"}>{<PuzzleToolIcon name={"check"} />}</div>}{phase === "idle" && <section className={"native-start"}>{<button aria-label={"パズルを始める"} onClick={O}>{"スタート"}</button>}</section>}
    {choosing && <div className="photo-choices" role="dialog" aria-modal="true" aria-labelledby="photo-title"
      onKeyDown={event => {if (event.key === "Escape") closeChoices();}}
      onClick={event => {if (event.target === event.currentTarget) closeChoices();}}>
      <section className="photo-options">
        <h2 id="photo-title">最初の写真を選ぶ</h2>
        <p>写真を選ぶと、1枚目からやり直します。</p>
        <div className="photo-list">
          {photos.map((url, index) => <button className="photo-choice" key={index}
            type="button" aria-pressed={firstPicture === index} onClick={() => choosePicture(index)}>
            <img src={url} alt="" draggable={false} />
            <span>{["ネコ", "ハト", "カピバラ"][index]}</span>
          </button>)}
        </div>
        <button className="photo-back" type="button" autoFocus onClick={closeChoices}>戻る</button>
      </section>
    </div>}
    {notice && <p className={"save-error"} role={"alert"}>{notice}</p>}{phase === "win" && <section className={"win-screen"}>{<div className={"win-gallery"}>{C.map((D, I) => <img src={D} alt={`完成した写真 ${I + 1}`} key={I} />)}</div>}{<div className={"win-summary"}>{<PuzzleToolIcon name={"check"} />}{<time>{U(o)}</time>}</div>}{<button className={"icon-btn replay-btn"} aria-label={"もう一度"} onClick={O}>{<PuzzleToolIcon name={"reset"} />}</button>}</section>}</div>;
}
function GameXk() {
  return <svg viewBox={"0 0 42 50"} aria-hidden={"true"}>{<path d={"M13 25V7c0-5 7-5 7 0v13c0-4 7-4 7 0v2c0-4 7-4 7 0v3c0-3 6-3 6 1v7c0 5-4 9-5 14H17c-1-5-4-8-7-12l-6-8c-3-4 2-8 5-5l4 3Z"} />}{<path className={"guide-fold"} d={"M20 21v8m7-6v7m7-4v6M18 41h16"} />}</svg>;
}
function PuzzleToolIcon({
  name: n
}) {
  return <svg viewBox={"0 0 24 24"} width={"24"} height={"24"} fill={"none"} stroke={"currentColor"} strokeWidth={n === "reset" || n === "download" ? "1.65" : "1.7"} strokeLinecap={"round"} strokeLinejoin={"round"} aria-hidden={"true"}>{<path d={{
      reset: "M4 11a8 8 0 1 1 2 6 M4 4v7h7",
      download: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",
      eye: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12 M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
      check: "m5 12 4 4 10-10",
      photo: "M4 5h16v14H4z m0 10 5-5 4 4 3-3 4 4 M15 8h.01",
      arrow: "M5 12h14 m-6-6 6 6-6 6"
    }[n]} />}</svg>;
}

// The scene and its styles belong to this editable game module.
const sceneStyles = `html,body{
margin:0;background:#f7f5ec}
html.v2-loading #v2-idle *{
animation-play-state:paused!important}
html.v2-loading #game-root,html.v2-loading #v2-idle{
visibility:hidden}
#initial-load{
position:fixed;inset:0;display:grid;place-content:center;gap:16px;text-align:center;background:#f7f5ec;color:#25251d;font:16px system-ui;z-index:2147483000}
#initial-load[hidden],#initial-load button[hidden]{
display:none}
#initial-load button{
font:inherit;padding:10px 18px;background:#f4f646;border:1px solid #25251d}

/* v2-idle.css */
/* No fonts, title cards, scores or live game actions in the decorative standby. */
#v2-idle{
position:fixed;inset:0;z-index:2147480000;background:var(--v2-bg);color:var(--v2-ink);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:40px 30px 50px;box-sizing:border-box;overflow:hidden;font-family:var(--font-body,system-ui),sans-serif;isolation:isolate}

#v2-idle[hidden]{
display:none}
html.v2-standby #game-root{
visibility:hidden;pointer-events:none}
#v2-idle *{
box-sizing:border-box}
#v2-idle .v2-scene{
width:min(100%,330px);aspect-ratio:330/350;position:relative;flex-shrink:1;min-height:0}
#v2-idle svg{
width:100%;height:100%;overflow:visible}
#v2-idle img{
object-fit:contain;max-width:100%;pointer-events:none}
#v2-idle p{
font-size:18px;line-height:1.5;text-align:center;margin:22px 0 0;max-width:290px;font-weight:400}

.v2-scene>div{
position:absolute;inset:0}
.v2-float{
animation:v2-float 4s ease-in-out infinite;animation-delay:calc(var(--i,0)*-.7s)}
.v2-breathe{
animation:v2-breathe 4s ease-in-out infinite}
.v2-draw{
stroke-dasharray:700;animation:v2-draw 5s ease-in-out infinite}
.v2-steam{
animation:v2-steam 3s ease-out infinite;animation-delay:calc(var(--i)*-.7s)}

.v2-rage{
display:grid;place-items:center}
.v2-rage img{
width:180px}
.v2-word{
position:absolute;font:600 24px Georgia;color:#c93571;animation:v2-word 4s ease-in-out infinite}
.w1{
left:15px;top:40px}
.w2{
right:10px;top:110px;animation-delay:-1.5s}
.w3{
left:45px;bottom:30px;animation-delay:-2.5s}
.v2-scan{
animation:v2-scan 5s linear infinite}

.v2-stamps{
display:grid;place-items:center}
.v2-stamp{
position:absolute;width:180px;height:220px;border:9px dashed #faf8f0;background:#faf8f0;box-shadow:0 9px 20px #443c2225;transform:translate(calc((var(--i) - 1)*55px),calc((var(--i) - 1)*20px)) rotate(calc((var(--i) - 1)*15deg));animation:v2-stamp 6s ease-in-out infinite;animation-delay:calc(var(--i)*-2s)}
.v2-stamp img{
width:100%;height:100%;object-fit:cover!important}

.v2-scene .v2-face{
inset:60px 45px 50px;border-radius:50%;background:radial-gradient(circle at 35% 25%,#fff393,#ffcd35);border:3px solid #e6a534;box-shadow:0 16px 0 #c507c51c}
.v2-eyes{
display:flex;justify-content:space-around;padding:70px 50px 0}
.v2-eyes i{
width:16px;height:25px;background:#25201e;border-radius:50%;animation:v2-blink 5s infinite}
.v2-smile{
position:absolute;left:34%;top:58%;width:32%;height:20%;border-bottom:5px solid #644329;border-radius:50%}
.v2-face .v2-glasses{
position:absolute;left:12%;top:24%;width:76%;animation:v2-glasses 6s infinite}
.v2-tear{
position:absolute;right:10%;top:50%;width:30px;animation:v2-wave 4s infinite}
.v2-ray{
transform-origin:165px 175px;animation:v2-ray 8s ease-in-out infinite;animation-delay:calc(var(--i)*-.08s)}

.v2-beads{
display:grid;place-items:center}
.v2-cord{
position:absolute;inset:62px 49px;border:3px solid #b2ab92;border-radius:50%}
.v2-bead{
position:absolute;width:57px;height:57px;left:calc(50% - 28px);top:calc(50% - 28px);transform:rotate(var(--a)) translateY(-106px) rotate(calc(-1*var(--a)));animation:v2-bead 6s ease-in-out infinite;animation-delay:calc(var(--i)*-.25s)}

.v2-magic .v2-hat{
position:absolute;inset:35px 50px;width:230px;height:245px;filter:drop-shadow(0 20px 20px #0004)}
.v2-badge{
position:absolute;width:48px;height:55px;bottom:10px;left:calc(35px + var(--i)*68px);animation:v2-wave 4s infinite;animation-delay:calc(var(--i)*-.8s)}

.v2-career{
position:absolute;width:170px;height:245px;left:80px;top:40px;object-fit:cover!important;border:6px solid #fff9e9;border-radius:6px;box-shadow:0 8px 20px #273a3025;animation:v2-career 9s ease-in-out infinite;animation-delay:calc(var(--i)*-3s)}
.v2-wave{
animation:v2-wave 3s ease-in-out infinite;animation-delay:calc(var(--i,0)*-.5s)}

.v2-drink img{
position:absolute;inset:40px 60px;width:210px;height:270px}
.v2-bubble{
position:absolute;border:2px solid #bd925b;border-radius:50%;width:13px;height:13px;animation:v2-steam 4s infinite}
.b1{
left:90px;top:150px}
.b2{
left:220px;top:110px;animation-delay:-1s}
.b3{
left:190px;top:65px;animation-delay:-2s}

.v2-scene .v2-half{
inset:45px 25px;border-radius:10px;background:#fff;box-shadow:0 8px 24px #0001;overflow:hidden}
.v2-half>img{
width:100%;height:100%;clip-path:inset(0 50% 0 0)}
.v2-reveal{
position:absolute;inset:0;clip-path:inset(0 0 0 50%);animation:v2-reveal 6s infinite}
.v2-reveal img{
width:100%;height:100%}
.v2-pencil{
position:absolute;left:51%;top:20%;width:7px;height:65px;background:#bf9672;transform:rotate(32deg);animation:v2-pencil 6s infinite}

.v2-potions{
display:flex;align-items:center;justify-content:center;gap:8px}
.v2-potion{
width:95px;height:185px;overflow:hidden}
.v2-potion div{
width:100%;height:100%;background-size:300% 200%;background-repeat:no-repeat}
.v2-jersey{
display:flex;align-items:center;justify-content:center;gap:6px}
.v2-jersey img{
width:44%;height:210px;filter:drop-shadow(0 8px 12px #0003)}
.v2-color-focus{
animation:v2-color 6s steps(1) infinite}

.v2-memory{
display:grid;grid-template-columns:repeat(3,1fr);gap:12px;padding:40px 18px}
.v2-card{
position:relative;border-radius:9px;background:#453c50;overflow:hidden;box-shadow:0 4px 0 #342a3d}
.v2-card>div{
position:absolute;inset:0;background-size:300% 300%;animation:v2-card 6s infinite;animation-delay:calc(var(--i)*-.2s)}
.v2-card b{
position:absolute;inset:0;display:grid;place-items:center;background:#453c50;color:#c8b993;font:36px Georgia;animation:v2-card-back 6s infinite;animation-delay:calc(var(--i)*-.2s)}

.v2-scene .v2-classroom{
inset:20px 5px 10px;background-size:cover;background-position:center;border-radius:12px;overflow:hidden}
.v2-teacher,.v2-looking{
position:absolute;height:220px;left:75px;top:0}
.v2-looking{
animation:v2-look 7s infinite}
.v2-snack{
position:absolute;width:100px;bottom:5px;left:30px;animation:v2-snack 7s infinite}
.v2-pancake{
transform-origin:165px 175px;animation:v2-pancake 5s infinite}

.v2-emoji{
position:absolute;object-fit:contain;filter:drop-shadow(0 5px 3px #9f745327);width:calc(52px + var(--i)*12px);height:calc(52px + var(--i)*12px);left:calc(25px + var(--i)*48px);top:calc(120px + var(--i)*22px);animation:v2-drop 5s ease-in-out infinite;animation-delay:calc(var(--i)*-.8s)}

.v2-scene .v2-puzzle{
inset:55px 25px;display:grid;grid-template-columns:repeat(3,1fr);gap:4px;perspective:600px;transform:rotate(-4deg)}
.v2-puzzle div{
background-size:300% 300%;border-radius:3px;animation:v2-puzzle 7s ease-in-out infinite;animation-delay:calc(var(--i)*-.09s)}
.v2-grow{
transform-origin:50% 280px;animation:v2-grow 6s infinite;animation-delay:calc(var(--i)*-.25s)}
.v2-squeeze{
transform-origin:165px 255px;animation:v2-squeeze 5s ease-in-out infinite}
.v2-crack{
animation:v2-wave 5s infinite}

.v2-scene .v2-photo-grid{
inset:40px 10px 25px;display:grid;grid-template-columns:repeat(5,1fr);gap:2px;background-size:cover;background-position:center;border:8px solid #fffdf4;box-shadow:0 6px 18px #44503b25;transform:rotate(-3deg)}
.v2-photo-grid i{
display:grid;place-items:center;background:#9ba888;border:1px solid #657b56;color:#304d3d;font:20px Georgia;animation:v2-tile 8s infinite;animation-delay:calc(var(--i)*-.16s)}

.v2-scene .v2-star-card{
inset:25px 45px;display:grid;grid-template-columns:repeat(4,1fr);gap:2px;background-size:cover;background-position:center;border:6px solid #c1a367;border-radius:8px;overflow:hidden}
.v2-star-card i{
background:#254337;animation:v2-tile 8s infinite;animation-delay:calc(var(--i)*-.2s)}
.v2-letter{
animation:v2-letter 6s infinite;animation-delay:calc(var(--i)*-.5s)}

.v2-pizza-base{
position:absolute;width:290px;height:290px;left:20px;top:35px}
.v2-topping{
position:absolute;width:62px;height:62px;left:calc(70px + mod(var(--i),3)*55px);top:140px;animation:v2-topping 6s infinite;animation-delay:calc(var(--i)*-.7s)}
.v2-topping:nth-child(2){
left:70px;top:100px}
.v2-topping:nth-child(3){
left:180px;top:120px}
.v2-topping:nth-child(4){
left:120px;top:210px}
.v2-topping:nth-child(5){
left:75px;top:195px}
.v2-topping:nth-child(6){
left:180px;top:205px}

.v2-floor{
position:absolute;inset:30px 0;width:100%;height:290px}
.v2-furniture{
position:absolute;width:85px;height:90px;animation:v2-topping 7s infinite;animation-delay:calc(var(--i)*-.7s)}
.v2-furniture:nth-child(2){
top:80px;left:60px}
.v2-furniture:nth-child(3){
top:100px;right:30px}
.v2-furniture:nth-child(4){
top:180px;left:155px}
.v2-furniture:nth-child(5){
top:205px;left:65px}
.v2-scene .v2-dinner{
inset:40px 30px;border:8px solid #bba36d;border-radius:50%;background:conic-gradient(#d8dcb5 0 45deg,#f6e7bf 45deg 90deg,#b6d0c4 90deg 135deg,#f2d7af 135deg 180deg,#d8dcb5 180deg 225deg,#f6e7bf 225deg 270deg,#b6d0c4 270deg 315deg,#f2d7af 315deg);animation:v2-wheel 18s linear infinite}
.v2-food{
position:absolute;width:48px;height:48px;left:calc(50% - 24px);top:calc(50% - 24px);transform:rotate(var(--a)) translateY(-87px) rotate(calc(-1*var(--a)))}
.v2-dinner b{
position:absolute;inset:42%;border-radius:50%;background:#f6f0db;display:grid;place-items:center;font-size:24px}

@keyframes v2-float{
50%{
transform:translateY(-10px) rotate(2deg)}
}
@keyframes v2-breathe{
50%{
transform:scale(1.025)}
}
@keyframes v2-word{
0%,100%{
opacity:0;transform:translateY(12px) scale(.9)}
30%,70%{
opacity:1;transform:translateY(-8px)}
}
@keyframes v2-draw{
0%,10%{
stroke-dashoffset:700}
60%,85%{
stroke-dashoffset:0}
100%{
stroke-dashoffset:-700}
}
@keyframes v2-scan{
to{
transform:translateX(245px)}
}
@keyframes v2-stamp{
50%{
translate:0 -12px}
}
@keyframes v2-blink{
0%,45%,51%,100%{
scale:1 1}
48%{
scale:1 .1}
}
@keyframes v2-glasses{
0%,20%,90%,100%{
opacity:0;transform:translateY(-30px)}
35%,75%{
opacity:1;transform:none}
}
@keyframes v2-ray{
50%{
transform:rotate(20deg) scale(.72);opacity:.35}
}
@keyframes v2-bead{
50%{
translate:0 -5px;filter:brightness(1.1)}
}
@keyframes v2-career{
0%,28%{
transform:translateX(0) rotate(0);opacity:1;z-index:2}
35%,95%{
transform:translateX(55px) rotate(12deg);opacity:.35;z-index:1}
100%{
transform:none;opacity:1}
}

@keyframes v2-wave{
0%,100%{
opacity:.2}
50%{
opacity:1}
}
@keyframes v2-steam{
0%{
opacity:0;transform:translateY(10px)}
40%{
opacity:.8}
100%{
opacity:0;transform:translateY(-20px)}
}
@keyframes v2-reveal{
0%,10%,100%{
clip-path:inset(0 50% 0 50%)}
65%,90%{
clip-path:inset(0 0 0 50%)}
}
@keyframes v2-pencil{
0%,10%,100%{
left:51%;top:15%}
60%,90%{
left:95%;top:75%}
}
@keyframes v2-color{
33%{
transform:translate(78px,94px)}
66%{
transform:translate(156px,0)}
}
@keyframes v2-card{
0%,35%,100%{
opacity:1}
45%,85%{
opacity:0}
}
@keyframes v2-card-back{
0%,35%,100%{
opacity:0}
45%,85%{
opacity:1}
}
@keyframes v2-look{
0%,50%,100%{
opacity:0}
60%,80%{
opacity:1}
}
@keyframes v2-snack{
0%,50%,100%{
transform:translateY(0)}
20%,40%{
transform:translateY(-28px)}
60%,80%{
transform:translateY(40px)}
}
@keyframes v2-pancake{
0%,100%{
transform:scale(.3);opacity:.2}
40%,85%{
transform:scale(1);opacity:1}
}
@keyframes v2-drop{
0%,100%{
transform:translateY(-80px);opacity:0}
25%,80%{
transform:none;opacity:1}
90%{
transform:scale(1.12);opacity:.5}
}
@keyframes v2-puzzle{
0%,100%{
transform:rotateY(32deg) translateZ(calc(var(--i)*6px));opacity:.8}
45%,75%{
transform:none;opacity:1}
}
@keyframes v2-grow{
0%,100%{
scale:1 .15;opacity:.1}
40%,85%{
scale:1 1;opacity:1}
}
@keyframes v2-squeeze{
50%{
transform:scale(1.12,.87)}
}
@keyframes v2-tile{
0%,30%,100%{
opacity:1}
48%,85%{
opacity:0}
}
@keyframes v2-letter{
0%,30%,100%{
opacity:0}
50%,90%{
opacity:1}
}
@keyframes v2-topping{
0%,100%{
opacity:0;transform:translateY(-80px) rotate(-20deg)}
25%,85%{
opacity:1;transform:none}
}
@keyframes v2-wheel{
to{
transform:rotate(360deg)}
}

@media(prefers-reduced-motion:reduce){
#v2-idle *{
animation-duration:20s!important}
}

@media(max-height:500px){
#v2-idle{
padding-top:30px;padding-bottom:35px}
#v2-idle .v2-scene{
max-height:65vh}
#v2-idle p{
margin-top:10px;font-size:16px}
}

#v2-idle .v2-stage{
position:relative;flex:none}
#v2-idle .v2-scene{
position:absolute;left:0;top:0;width:330px;height:350px;max-height:none;transform-origin:top left}


#v2-idle .v2-start-region{
position:absolute;inset:0;z-index:1;width:100%;height:100%;margin:0;padding:0;border:0;border-radius:0;background:transparent;color:inherit;cursor:pointer;touch-action:pan-y pinch-zoom;transform:none}
#v2-idle .v2-start-region:disabled{
cursor:wait}
#v2-idle .v2-start-region:focus-visible{
outline:2px solid currentColor;outline-offset:-4px}


/* bundle.css */
/* Component styles are included in bundle.js. */


    html, body, #game-root {
 width: 100%; height: 100%; margin: 0; padding: 0; overflow: hidden; }

    body {
 background: #f7f5ec; -webkit-tap-highlight-color: transparent; }

  
/* editorial.css */
@font-face{
font-family:Poppins;src:url('./assets/fonts/poppins/Poppins-Regular.woff2')}
@font-face{
font-family:Poppins;src:url('./assets/fonts/poppins/Poppins-Bold.woff2');font-weight:700}

*{
box-sizing:border-box}
html,body,#game-root{
margin:0;width:100%;height:100%;overflow:hidden;background:#f7f5ec;color:#25251d;font-family:Poppins,Arial,sans-serif}
button{
font:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}
button:focus-visible{
outline:2px solid #25251d;outline-offset:4px}
button:active{
transform:translateY(1px)}
.editorial-app{
height:100%;width:100%;position:relative;container-type:size;--tile:#f4f646}
.game-hud{
position:absolute;top:30px;left:30px;right:30px;display:flex;align-items:center;justify-content:space-between;z-index:4;pointer-events:none}
.game-hud time,.win-summary time{
font:28px/36px ui-monospace,Menlo,monospace;font-variant-numeric:tabular-nums;letter-spacing:-1.7px}
.level-progress{
display:flex;align-items:center;gap:6px}
.level-progress i{
width:16px;height:16px;background:#e6e5dc;border:1px solid #25251d}
.level-progress i.done{
background:var(--tile)}
.puzzle-board{
position:absolute;inset:92px 30px 145px;z-index:1;overflow:hidden;background-color:var(--tile);background-image:linear-gradient(#25251d12 1px,transparent 1px),linear-gradient(90deg,#25251d12 1px,transparent 1px);background-size:24px 24px;border:1px solid #25251d33}
.game-tools{
position:absolute;bottom:50px;left:30px;right:30px;display:flex;justify-content:center;gap:20px;z-index:5}
.icon-btn{
display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;padding:0;border:0;border-radius:0;background:transparent;color:#25251d}
.icon-btn svg{
width:23px;height:23px}
.icon-btn:hover{
background:#25251d0a}
.icon-btn[aria-pressed=true]{
background:var(--tile)}
.snap-feedback{
position:absolute;bottom:50px;left:calc(50% - 22px);width:44px;height:44px;display:grid;place-items:center;background:var(--tile);border:1px solid #25251d;color:#25251d}
.win-screen{
position:absolute;inset:0;max-width:440px;margin:auto;padding:30px 30px 50px;display:flex;flex-direction:column;justify-content:center;gap:28px}
.win-gallery{
display:grid;grid-template-columns:repeat(3,1fr);gap:6px;border:8px solid #f4f646;background:#f4f646}
.win-gallery img{
display:block;width:100%;aspect-ratio:4/5;object-fit:cover}
.win-summary{
display:flex;align-items:center;justify-content:center;gap:12px}
.win-summary svg{
width:24px;height:24px}
.replay-btn{
align-self:center;border:1px solid #25251d;border-radius:50%;width:48px;height:48px;background:#f4f646}

.photo-choices{position:absolute;inset:0;z-index:20;display:grid;place-items:center;padding:14px;background:#080a0dc4;overflow:auto;overscroll-behavior:contain}
.photo-options{box-sizing:border-box;width:min(100%,430px);padding:clamp(12px,4cqw,20px);text-align:center;color:#25251d;background:#f7f5ec;border:1px solid #25251d;border-radius:0}
.photo-options h2{margin:0 0 14px;font:700 clamp(17px,5cqw,22px)/1.25 Poppins,system-ui,sans-serif}
.photo-options p{margin:-5px 0 16px;font:400 14px/1.45 Poppins,system-ui,sans-serif}
.photo-list{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.photo-options button{font:600 clamp(12px,3.6cqw,15px)/1.3 Poppins,system-ui,sans-serif;touch-action:manipulation;color:inherit;cursor:pointer}
.photo-choice{display:grid;align-content:start;min-width:0;gap:7px;padding:3px 3px 8px;box-sizing:border-box;background:transparent;border:2px solid transparent;border-radius:0}
.photo-choice img{width:100%;height:clamp(68px,min(29cqw,32cqh),154px);object-fit:cover;display:block;border-radius:0;pointer-events:none}
.photo-choice[aria-pressed=true]{border-color:#25251d}
.photo-choice:focus-visible,.photo-back:focus-visible{outline:2px solid #25251d;outline-offset:2px}
.photo-choice:active{transform:scale(.96)}
.photo-back{margin-top:18px;padding:10px 22px;min-width:124px;min-height:44px;border:1px solid #25251d;border-radius:0;background:var(--tile);color:#25251d!important}

.save-error{
position:absolute;bottom:100px;left:30px;right:30px;margin:0;font-size:16px;background:#f7f5ec;z-index:8}
.native-start{
position:absolute;inset:0;display:grid;place-items:center}
#v2-idle{
background:#f7f5ec!important;padding:30px 30px 50px!important;gap:18px!important}
#v2-idle .standby-heading{
width:220px;height:52px;object-fit:contain;align-self:center}
#v2-idle .v2-puzzle{
left:25px!important;top:0!important;width:280px!important;height:350px!important;gap:3px!important;background:#f4f646!important;border:8px solid #f4f646!important;transform:none!important;box-shadow:none!important}
#v2-idle .v2-puzzle div{
border-radius:0!important;box-shadow:none!important;animation:photo-tiles 7s ease-in-out infinite!important;animation-delay:calc(var(--i)*.06s)!important;background-size:300% 300%!important}
@keyframes photo-tiles{
0%,20%,100%{
transform:translateY(0) rotateY(0)}
45%,65%{
transform:translateY(calc((var(--i) - 4)*2px)) rotateY(30deg)}
}
@media(prefers-reduced-motion:reduce){
#v2-idle .v2-puzzle div{
animation:none!important}
}


/* The toolbar is fixed throughout play. The hand is an overlay inside the
   unchanged board, so showing/dismissing it cannot affect these 50.5px gaps. */
.game-tools {
 bottom:50.5px; }

.puzzle-drag-guide {
 position:absolute; inset:0; z-index:2; pointer-events:none; }

.puzzle-drag-guide * {
 pointer-events:none; }

.puzzle-guide-hand {
 position:absolute; left:calc(50% - 19px); top:calc(62% - 4px); width:38px; height:45px; animation:puzzle-guide-drag 2.8s ease-in-out 2 both; }

.puzzle-guide-hand svg {
 width:100%; height:100%; overflow:visible; fill:#fff8e8; stroke:#586c48; stroke-width:1.7; stroke-linecap:round; stroke-linejoin:round; }

.puzzle-guide-hand .guide-fold {
 fill:none; stroke:#a5ae8c; stroke-width:1.15; }

@keyframes puzzle-guide-drag {

  0%,14% {
 opacity:0; transform:translateX(-36px); }

  22%,30% {
 opacity:1; transform:translateX(-36px); }

  70%,84% {
 opacity:1; transform:translateX(36px); }

  94%,100% {
 opacity:0; transform:translateX(36px); }

}

@media(prefers-reduced-motion:reduce){
 .puzzle-guide-hand {
 animation:none; opacity:1; transform:none; }
 }

.game-tools .icon-btn[aria-label="視点を戻す"] svg,
.game-tools .icon-btn[aria-label="画像を保存"] svg {
 width:22px; height:22px; }

.icon-btn:disabled {
 cursor:wait; opacity:.5; }


/* Recoverable image/render startup without removing the game or its controls. */
.puzzle-status{
position:absolute;inset:0;z-index:6;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:30px;background:var(--tile);text-align:center;font:18px/1.45 Poppins,system-ui,sans-serif;color:#25251d}

.puzzle-status button{
min-width:88px;min-height:44px;border:1px solid #25251d;background:#f7f5ec;color:inherit;font:inherit;padding:8px 16px;cursor:pointer}


@font-face{
font-family:FloraJP;src:url("./assets/flora-jp.woff");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}
body,button,input,textarea,select{
font-family:FloraJP,system-ui,sans-serif}
h1,h2,h3{
font-family:FloraJP,system-ui,sans-serif}
html[lang=ja]{
line-break:strict}
`;
const sceneMarkup = `<div id="initial-load" role="status"><span>読み込み中…</span><button type="button" hidden>再試行</button></div>
  <div id="game-root"></div>`;
const labelKeys = {
  "3D写真パズル": "GAME_TITLE"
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
    "class": "v2-loading v2-standby",
    "lang": "ja"
  })) document.documentElement.setAttribute(key, value);
  for (const [key, value] of Object.entries({})) document.body.setAttribute(key, value);
  document.title = textSettings.GAME_TITLE || "3D写真パズル";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);

  // ./v2-idle.js
  (function install_v2_idle_js() {
    /* Additive V2 presentation adapter. The original gameplay bundle and assets are immutable.
       Loaded before the bundle. Only reviewed native entry controls are invoked, once. */
    (() => {
      'use strict';

      const script = {
          dataset: {
            game: "17"
          }
        },
        id = script.dataset.game,
        params = new URLSearchParams(location.search);
      const hosted = parent !== window && params.get('phost') === '1' && /^[a-f0-9]{32}$/.test(params.get('psession') || '');
      const session = params.get('psession'),
        channel = 'playable-host',
        native = {
          timeout: window.setTimeout.bind(window),
          clear: window.clearTimeout.bind(window),
          raf: window.requestAnimationFrame.bind(window),
          caf: window.cancelAnimationFrame.bind(window),
          now: performance.now.bind(performance),
          date: Date.now.bind(Date)
        };
      let startRequested = false,
        started = false,
        hostActive = !hosted,
        paused = false,
        pauseAt = 0,
        pausedMS = 0,
        ready = false,
        overlay,
        cfg = {},
        startCount = 0,
        replayPending = false;
      const contexts = new Map(),
        media = new Set(),
        streams = new Set(),
        timers = new Map(),
        frames = new Map();
      let serial = 1000000;
      const clock = () => native.now() - pausedMS - (paused ? native.now() - pauseAt : 0);
      Object.defineProperty(performance, 'now', {
        configurable: true,
        value: clock
      });
      // 01 uses a wall-clock deadline; 23 accumulates elapsed wall time. These two
      // have no photo-storage/export timestamps. Other packages retain real dates.
      if (['01', '23'].includes(id)) Date.now = () => native.date() - pausedMS - (paused ? native.now() - pauseAt : 0);
      function schedule(t) {
        t.native = native.timeout(() => {
          if (!timers.has(t.id)) return;
          if (paused) {
            t.left = 0;
            return;
          }
          if (!t.repeat) timers.delete(t.id);else {
            t.left = t.delay;
            schedule(t);
          }
          if (typeof t.fn === 'function') t.fn(...t.args);
        }, t.left);
        t.due = native.now() + t.left;
      }
      function timer(fn, delay, repeat, args) {
        const t = {
          id: ++serial,
          fn,
          args,
          delay: Math.max(repeat ? 1 : 0, Number(delay) || 0),
          repeat
        };
        t.left = t.delay;
        timers.set(t.id, t);
        if (!paused) schedule(t);
        return t.id;
      }
      window.setTimeout = (fn, delay, ...args) => timer(fn, delay, false, args);
      window.setInterval = (fn, delay, ...args) => timer(fn, delay, true, args);
      window.clearTimeout = window.clearInterval = id => {
        const t = timers.get(id);
        if (t) {
          native.clear(t.native);
          timers.delete(id);
        } else native.clear(id);
      };
      function scheduleFrame(f) {
        f.native = native.raf(() => {
          if (paused) return;
          frames.delete(f.id);
          f.fn(clock());
        });
      }
      window.requestAnimationFrame = fn => {
        const f = {
          id: ++serial,
          fn
        };
        frames.set(f.id, f);
        if (!paused) scheduleFrame(f);
        return f.id;
      };
      window.cancelAnimationFrame = id => {
        const f = frames.get(id);
        if (f) {
          native.caf(f.native);
          frames.delete(id);
        } else native.caf(id);
      };
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (AudioCtor) {
        const resume = AudioCtor.prototype.resume;
        AudioCtor.prototype.resume = function () {
          if (!started && !startRequested || paused) return Promise.resolve();
          return resume.call(this);
        };
        const Wrapped = new Proxy(AudioCtor, {
          construct(target, args) {
            const c = new target(...args);
            contexts.set(c, false);
            if (!started && !startRequested || paused) c.suspend().catch(() => {});
            return c;
          }
        });
        if (window.AudioContext) window.AudioContext = Wrapped;
        if (window.webkitAudioContext) window.webkitAudioContext = Wrapped;
      }
      const mediaPlay = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        media.add(this);
        if (!started && !startRequested || paused) return Promise.resolve();
        return mediaPlay.call(this);
      };
      if (navigator.mediaDevices?.getUserMedia) {
        const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia = async constraints => {
          if (!started && !startRequested || paused) throw new DOMException('Start the game before enabling media.', 'NotAllowedError');
          const stream = await get(constraints);
          streams.add(stream);
          if (paused) stream.getTracks().forEach(t => t.enabled = false);
          return stream;
        };
      }
      function pause(next) {
        if (next === paused) return;
        if (next) {
          pauseAt = native.now();
          paused = true;
          for (const t of timers.values()) {
            native.clear(t.native);
            t.left = Math.max(0, t.due - native.now());
          }
          for (const f of frames.values()) native.caf(f.native);
          for (const [c] of contexts) {
            contexts.set(c, c.state === 'running');
            if (c.state === 'running') c.suspend().catch(() => {});
          }
          for (const m of media) {
            m.dataset.v2Resume = String(!m.paused);
            m.pause();
          }
          for (const s of streams) s.getTracks().forEach(t => {
            t.__v2Enabled = t.enabled;
            t.enabled = false;
          });
        } else {
          pausedMS += native.now() - pauseAt;
          paused = false;
          for (const t of timers.values()) schedule(t);
          for (const f of frames.values()) scheduleFrame(f);
          for (const [c, resume] of contexts) if (resume) c.resume().catch(() => {});
          for (const m of media) if (m.dataset.v2Resume === 'true') m.play().catch(() => {});
          for (const s of streams) s.getTracks().forEach(t => t.enabled = t.__v2Enabled !== false);
        }
        showIdle(next);
        document.documentElement.dataset.v2Activity = next ? 'paused' : 'active';
      }
      function post(type) {
        if (hosted) parent.postMessage({
          channel,
          version: 1,
          type,
          session,
          ...(type === 'ready' ? {
            capabilities: ['activity-v1']
          } : {})
        }, location.origin);
      }
      function showIdle(show) {
        if (overlay) overlay.hidden = !show;
        document.documentElement.classList.toggle('v2-standby', show);
        document.getElementById('game-root')?.setAttribute('aria-hidden', String(show));
      }
      function buttons() {
        return [...document.querySelectorAll('#root button,#root [role="button"]')];
      }
      const starters = {
        '17': /^(?:Start|スタート)$/,
        '02': /^Start$/,
        '04': /^START$/,
        '05': /^START$/,
        '06': /^Start$/,
        '07': /^START SORTING/,
        '09': /^START QUIZ$/,
        '10a': /^START$/,
        '10b': /^START$/,
        '11a': /^START$/,
        '11b': /^START$/,
        '13': /^START MISSION$/,
        '14': /^START$/,
        '15': /^START$/,
        '16': /^START$/,
        '18': /^START$/,
        '19': /^START COOKING$/,
        '21': /^Start Discovering/,
        '22': /^START$/,
        '23': /^START$/,
        '24': /^START$/,
        '25': /^START$/
      };
      const findStart = () => buttons().find(b => starters[id]?.test(b.textContent.trim()) && !/^Cell /.test(b.getAttribute('aria-label') || ''));
      function start() {
        if (!ready) return;
        if (started) {
          post('started');
          return;
        }
        if (startRequested) return;
        startRequested = true;
        showIdle(false);
        if (starters[id]) findStart()?.click();
        if (['01', '03', '08a', '08b', '12'].includes(id)) prepareChoice();
        if (document.documentElement.dataset.puzzleReady === 'true') confirmStarted();
      }
      function confirmStarted() {
        if (!startRequested || started) return;
        started = true;
        startCount++;
        document.documentElement.dataset.v2Started = 'true';
        post('started');
        if (!hostActive) pause(true);
      }
      window.addEventListener('puzzle-scene-ready', confirmStarted);
      function prepareChoice() {
        // These are genuine microphone, photo, name and sound choices, not a second start menu.
        document.documentElement.classList.add('v2-choice');
        const labels = {
          '08a': ['スタート', '続ける'],
          '08b': ['スタート', 'Listen'],
          '17': ['プレイ', 'プレイ']
        };
        if (labels[id]) {
          const [old, label] = labels[id];
          const b = buttons().find(b => b.textContent.trim() === old);
          if (b) {
            b.textContent = label;
            b.addEventListener('click', () => document.documentElement.classList.remove('v2-choice'), {
              once: true
            });
          }
        }
        if (id === '08a') {
          const h = document.querySelector('#root h1');
          if (h) h.textContent = 'Your Name';
        }
        if (id === '08b') {
          const h = document.querySelector('#root h1');
          if (h) h.textContent = 'Ready to Listen';
        }
      }
      // These four native replay handlers return to their initial cover. The user's
      // replay click already authorizes a fresh round; don't ask them to start twice.
      document.addEventListener('click', event => {
        if (started && ['07', '08a', '08b', '19'].includes(id) && event.target.closest('#root') && /^(?:play again|try again|sort again)$/i.test(event.target.closest('button,[role="button"]')?.textContent.trim() || '')) replayPending = true;
      }, true);
      window.addEventListener('message', event => {
        const d = event.data;
        if (!hosted || event.source !== parent || event.origin !== location.origin || d?.channel !== channel || d.version !== 1 || d.session !== session) return;
        if (d.type === 'init' && ready) post('ready');
        if (d.type === 'start') {
          hostActive = true;
          start();
        }
        if (d.type === 'activity') {
          hostActive = !!d.active;
          if (started || startRequested) pause(!hostActive || document.hidden);
        }
      });
      document.addEventListener('visibilitychange', () => {
        if (started || startRequested) pause(document.hidden || !hostActive);
      });
      window.addEventListener('pagehide', () => {
        for (const s of streams) s.getTracks().forEach(t => t.stop());
        for (const [c] of contexts) c.suspend().catch(() => {});
      });
      window.PlayableV2Idle = {
        get state() {
          return {
            id,
            ready,
            started,
            paused,
            startCount
          };
        }
      };
      const escape = s => String(s ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      })[c]);
      const image = (key, cls = '', style = '') => cfg[key] ? `<img class="${cls}" src="${escape(cfg[key])}" style="${style}" alt="" draggable="false">` : '';
      const svg = inner => `<svg viewBox="0 0 330 350" aria-hidden="true">${inner}</svg>`;
      const colors = ['#ed7f82', '#d8b974', '#81b9b0', '#99aad3', '#a28bba', '#7c9a72'];
      const circle = (x, y, r, fill, extra = '') => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" ${extra}/>`;
      const path = (d, stroke, width = 4, extra = '') => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" ${extra}/>`;
      const palette = {
        '01': ['#ffe4e1', '#ff1493'],
        '02': ['#faf8f1', '#34342e'],
        '03': ['#f3f1e7', '#59664c'],
        '04': ['#fc29fc', '#111'],
        '05': ['#080503', '#edd0a0'],
        '06': ['#fcfaf6', '#6a725a'],
        '07': ['#172b24', '#d8bf8b'],
        '08a': ['#f6f3e9', '#688a82'],
        '08b': ['#edf3ef', '#527770'],
        '09': ['#f7f5e9', '#7e553a'],
        '10a': ['#fdfbf8', '#252525'],
        '10b': ['#fdfdf8', '#008139'],
        '11a': ['#20342a', '#e2cc98'],
        '11b': ['#185443', '#dbeaa7'],
        '12': ['#161522', '#f6eaf3'],
        '13': ['#f7eee5', '#44394a'],
        '14': ['#e7dfce', '#436e5e'],
        '15': ['#e7ede5', '#47644d'],
        '16': ['#fff7ef', '#6b493c'],
        '17': ['#f7f5ec', '#25251d'],
        '18': ['#f5f2eb', '#647951'],
        '19': ['#f6eedc', '#a84728'],
        '20': ['#f3ead7', '#6c4938'],
        '21': ['#f3f1e3', '#315e4e'],
        '22': ['#14242c', '#efcd85'],
        '23': ['#f3f0e6', '#302d28'],
        '24': ['#e6ddc8', '#aa4930'],
        '25': ['#f0e8dc', '#627347'],
        '26': ['#f6f0db', '#325b43']
      };
      const hints = {
        '01': 'Make room for a little release',
        '02': 'Your marks become a melody',
        '03': 'A little moment, ready to keep',
        '04': 'Make a face of your own',
        '05': 'Tap to bloom. Drag to weave.',
        '06': 'A bracelet, bead by bead',
        '07': 'A little magic is waiting',
        '08a': 'Discover another side of you',
        '08b': 'A quiet wave of sound',
        '09': 'Find your signature mocktail',
        '10a': 'Draw the missing half',
        '10b': 'Connect each number in order',
        '11a': 'One potion. Follow the clues.',
        '11b': 'Match the player and the jersey',
        '12': 'Find colour in everyday life',
        '13': 'Remember the faces',
        '14': 'A little snack, out of sight',
        '15': 'Pour. Spread. Cook.',
        '16': 'Drop, match and merge',
        '17': 'ピースを回して絵を完成させよう',
        '18': 'Draw a tiny living garden',
        '19': 'Sizzle. Assemble. Make it yours.',
        '20': 'Crack, squeeze and unwind',
        '21': 'One square closer to the picture',
        '22': 'Reveal a face. Make your guess.',
        '23': 'One letter at a time',
        '24': 'Make a pizza for a friend',
        '25': 'Make a little room feel like home',
        '26': 'A delicious way to decide'
      };
      function scene() {
        switch (id) {
          case '01':
            return `<div class="v2-rage">${image('CHAR_FACE', 'v2-breathe')}<i class="v2-word w1">Aaah!</i><i class="v2-word w2">Ugh!</i><i class="v2-word w3">Phew.</i></div>`;
          case '02':
            return svg(`<rect x="13" y="62" width="304" height="230" rx="10" fill="#f2ebdd"/>${[100, 140, 180, 220, 260].map(y => path(`M28 ${y}H302`, '#d8d0c2', 1)).join('')}${colors.slice(0, 5).map((c, i) => path(`M${35 + i * 40} ${240 - i * 28}q30 -${45 + i * 4} 65 0`, c, 7, 'class="v2-draw"')).join('')}<path d="M48 75V280" stroke="#888c72" stroke-width="2" class="v2-scan"/>`);
          case '03':
            return `<div class="v2-stamps">${[0, 1, 2].map(i => `<div class="v2-stamp" style="--i:${i}">${image('SAMPLE_PHOTO')}</div>`).join('')}</div>`;
          case '04':
            return `<div class="v2-face v2-breathe"><div class="v2-eyes"><i></i><i></i></div><div class="v2-smile"></div>${image('IMG_GLASSES', 'v2-glasses')}${image('IMG_TEAR', 'v2-tear')}</div>`;
          case '05':
            return svg(Array.from({
              length: 48
            }, (_, i) => {
              const a = i * Math.PI / 24;
              return path(`M165 175Q${165 + Math.sin(a + .5) * 120} ${175 + Math.cos(a + .5) * 120} ${165 + Math.sin(a) * 140} ${175 + Math.cos(a) * 140}`, ['#cb8b39', '#f1c97d', '#92632a'][i % 3], 2, `class="v2-ray" style="--i:${i}"`);
            }).join(''));
          case '06':
            return `<div class="v2-beads"><div class="v2-cord"></div>${[1, 3, 5, 8, 10, 2, 4, 7].map((n, i) => image('BEAD_' + n, 'v2-bead', `--i:${i};--a:${i * 45}deg`)).join('')}</div>`;
          case '07':
            return `<div class="v2-magic">${image('HAT_MAIN', 'v2-hat v2-float')}${['G', 'R', 'H', 'S'].map((n, i) => image('BADGE_' + n, 'v2-badge', `--i:${i}`)).join('')}</div>`;
          case '08a':
            return `<div class="v2-careers">${['CUOCO', 'ASTRONAUTA', 'DESIGNER'].map((n, i) => image('IMG_RES_' + n, 'v2-career', `--i:${i}`)).join('')}</div>`;
          case '08b':
            return svg(`<path d="M165 250c-38 0-15-57-45-70-38-17-21-103 26-109 66-9 84 43 59 77-18 23-19 33-21 53-2 30-8 49-19 49z" fill="#d6e4dc" stroke="#527770" stroke-width="5"/>${path('M151 177c-8-13-23-29-7-47s48-7 39 18-25 9-22 34', '#527770', 5)}${[0, 1, 2].map(i => path(`M${226 + i * 20} ${115 - i * 18}q${25 + i * 8} ${60 + i * 18} 0 ${110 + i * 20}`, '#72978a', 3, `class="v2-wave" style="--i:${i}"`)).join('')}`);
          case '09':
            return `<div class="v2-drink">${image('IMG_LOGO', 'v2-float')}<span class="v2-bubble b1"></span><span class="v2-bubble b2"></span><span class="v2-bubble b3"></span></div>`;
          case '10a':
            return `<div class="v2-half">${image('IMG_L1')}<div class="v2-reveal">${image('IMG_L1')}</div><div class="v2-pencil"></div></div>`;
          case '10b':
            return svg(`<g fill="#edf2e7" stroke="#c7d3c7">${Array.from({
              length: 16
            }, (_, i) => `<rect x="${35 + i % 4 * 66}" y="${45 + Math.floor(i / 4) * 66}" width="60" height="60" rx="10"/>`).join('')}</g>${path('M65 75H263V141H65V207H263V273H65', '#81b493', 9, 'class="v2-draw"')}<g font-size="28" fill="#176d37" text-anchor="middle" font-family="system-ui"><text x="65" y="85">1</text><text x="263" y="151">6</text><text x="131" y="217">10</text><text x="65" y="283">14</text></g>`);
          case '11a':
            return `<div class="v2-potions">${[0, 1, 2].map(i => `<div class="v2-potion v2-float" style="--i:${i}"><div style="background-image:url('${escape(cfg.POTION_1)}');background-position:${i * 50}% 0"></div></div>`).join('')}</div>`;
          case '11b':
            return `<div class="v2-jersey">${image('JERSEY_MESSI', 'v2-float')}${image('JERSEY_RONALDO', 'v2-float')}</div>`;
          case '12':
            return svg(`<rect x="34" y="62" width="262" height="226" rx="25" fill="#272433"/>${colors.map((c, i) => `<rect x="${58 + i % 3 * 78}" y="${85 + Math.floor(i / 3) * 94}" width="58" height="73" rx="9" fill="${c}"/>`).join('')}<rect x="48" y="76" width="78" height="91" rx="14" fill="none" stroke="white" stroke-width="4" class="v2-color-focus"/>`);
          case '13':
            return `<div class="v2-memory">${[0, 1, 2, 3, 4, 5].map(i => `<div class="v2-card" style="--i:${i}"><div style="background-image:url('${escape(cfg.CHAR_ALEX)}');background-position:${i % 3 * 50}% ${Math.floor(i / 3) * 50}%"></div><b>?</b></div>`).join('')}</div>`;
          case '14':
            return `<div class="v2-classroom" style="background-image:url('${escape(cfg.BG_CLASSROOM)}')">${image('TEACHER_BACK', 'v2-teacher')}${image('TEACHER_LOOK', 'v2-looking')}${image('DESK_ITEM_FOOD', 'v2-snack')}</div>`;
          case '15':
            return svg(`<ellipse cx="165" cy="180" rx="135" ry="107" fill="#b9c2b1"/><path d="M165 265v60" stroke="#464d42" stroke-width="26" stroke-linecap="round"/><ellipse cx="165" cy="175" rx="119" ry="94" fill="#464d42"/><ellipse cx="165" cy="175" rx="80" ry="64" fill="#e7c17c" class="v2-pancake"/>${[0, 1, 2].map(i => path(`M${130 + i * 35} 100q-14-18 0-38`, '#b8bfae', 3, `class="v2-steam" style="--i:${i}"`)).join('')}`);
          case '16':
            return `<div class="v2-merge">${[1, 1, 2, 3, 4].map((n, i) => image('EMOJI_' + n, 'v2-emoji', `--i:${i}`)).join('')}</div>`;
          case '17':
            return `<div class="v2-puzzle">${Array.from({
              length: 9
            }, (_, i) => `<div style="--i:${i};background-image:url('${escape(cfg.BG_LEVEL_1)}');background-position:${i % 3 * 50}% ${Math.floor(i / 3) * 50}%"></div>`).join('')}</div>`;
          case '18':
            return svg(`<path d="M25 260q80-70 140-10t140-35v85H25z" fill="#e3e8d2"/>${[0, 1, 2, 3, 4, 5, 6].map(i => `<g class="v2-grow" style="--i:${i}">${path(`M${45 + i * 40} 270q-10-50 0-${75 + i % 3 * 25}`, '#789564', 4)}${circle(45 + i * 40, 195 - i % 3 * 25, 14, colors[i % 6])}${circle(45 + i * 40, 195 - i % 3 * 25, 4, '#f7e7ad')}</g>`).join('')}`);
          case '19':
            return svg(`<ellipse cx="165" cy="230" rx="138" ry="68" fill="#e8dfca" stroke="#c8b99c" stroke-width="3"/><g class="v2-float"><rect x="49" y="135" width="232" height="83" rx="42" fill="#d49243" stroke="#aa6527" stroke-width="3"/><rect x="61" y="146" width="208" height="60" rx="30" fill="#edc575"/><rect x="62" y="150" width="207" height="44" rx="22" fill="#a33e24"/>${path('M77 170q15-18 30 0t30 0t30 0t30 0t30 0t28 0', '#edcb51', 6, 'class="v2-draw"')}</g>${[0, 1, 2].map(i => path(`M${125 + i * 40} 120q-12-19 0-38`, '#c4b79e', 3, `class="v2-steam" style="--i:${i}"`)).join('')}`);
          case '20':
            return svg(`<defs><radialGradient id="cocoa" cx="35%" cy="30%"><stop stop-color="#a56b4b"/><stop offset=".45" stop-color="#683a26"/><stop offset="1" stop-color="#351d14"/></radialGradient></defs><ellipse cx="165" cy="268" rx="91" ry="14" fill="#bfa98a" opacity=".3"/><g class="v2-squeeze">${circle(165, 175, 87, 'url(#cocoa)')}${path('M111 123l36 35-8 38 28 31m-20-69 49-25 22 24', '#d5ab7f', 2, 'class="v2-crack"')}</g>`);
          case '21':
            return `<div class="v2-photo-grid" style="background-image:url('${escape(cfg.BG_PHOTO)}')">${Array.from({
              length: 25
            }, (_, i) => `<i style="--i:${i}">${[2, 7, 11, 17, 22].includes(i) ? 1 : ''}</i>`).join('')}</div>`;
          case '22':
            return `<div class="v2-star-card" style="background-image:url('${escape(cfg.IMG_P1)}')">${Array.from({
              length: 16
            }, (_, i) => `<i style="--i:${i}"></i>`).join('')}</div>`;
          case '23':
            return svg(`<g stroke="#b5ac96" stroke-width="2">${Array.from({
              length: 25
            }, (_, i) => `<rect x="${20 + i % 5 * 59}" y="${30 + Math.floor(i / 5) * 59}" width="55" height="55" rx="4" fill="${[1, 3, 5, 9, 15, 19, 21, 23].includes(i) ? '#5d594f' : '#fffcf3'}"/>`).join('')}</g><g font-size="26" fill="#444035" text-anchor="middle" font-family="Georgia">${'STORY'.split('').map((c, i) => `<text x="${48 + i * 59}" y="185" class="v2-letter" style="--i:${i}">${c}</text>`).join('')}</g>`);
          case '24':
            return `<div class="v2-pizza">${image('IMG_PIZZA_RAW', 'v2-pizza-base')}${['TOMATO', 'MOZZARELLA', 'BASIL', 'OLIVE', 'MUSHROOM'].map((n, i) => image('ING_' + n, 'v2-topping', `--i:${i}`)).join('')}</div>`;
          case '25':
            return `<div class="v2-room">${image('BG_FLOOR', 'v2-floor')}${['BED', 'DESK', 'CHAIR', 'PLANT'].map((n, i) => image('IMG_' + n, 'v2-furniture', `--i:${i}`)).join('')}</div>`;
          case '26':
            return `<div class="v2-dinner">${Array.from({
              length: 8
            }, (_, i) => image('FOOD_' + (i + 1), 'v2-food', `--a:${i * 45}deg`)).join('')}<b>✦</b></div>`;
          default:
            return '';
        }
      }
      async function boot() {
        const raw = await fetch('./game.config.json').then(r => r.json());
        for (const section of ['texts', 'images', 'tweaks']) for (const item of raw[section] || []) cfg[item.id] = item.path ?? item.value;
        const [bg, ink] = palette[id];
        overlay = document.createElement('section');
        overlay.id = 'v2-idle';
        overlay.setAttribute('aria-label', hints[id]);
        overlay.style.setProperty('--v2-bg', bg);
        overlay.style.setProperty('--v2-ink', ink);
        playableReplaceMarkup(overlay, `<div class="standby-heading" style="font:900 clamp(15px,4.5cqw,25px)/1.3 sans-serif;text-align:center;color:#25251d">3D写真パズル</div><div class="v2-stage"><div class="v2-scene" data-game="${id}">${scene()}</div></div>${id === '17' ? '' : `<p>${hints[id]}</p>`}${hosted ? '' : '<button class="v2-start-region" type="button" aria-label="タップでスタート"></button>'}`);
        surface.append(overlay);
        showIdle(true);
        // Standalone has no page chrome: the full game presentation is the start
        // region. Hosted entries defer exclusively to the parent's authenticated start.
        const startRegion = overlay.querySelector('.v2-start-region');
        if (startRegion) {
          let gesture = null;
          startRegion.addEventListener('pointerdown', event => {
            if (gesture && !gesture.ended) {
              gesture.cancelled = true;
              return;
            }
            gesture = {
              id: event.pointerId,
              x: event.clientX,
              y: event.clientY,
              cancelled: event.button !== 0 || !event.isPrimary
            };
          });
          const track = event => {
            if (gesture?.id === event.pointerId && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 10) gesture.cancelled = true;
          };
          startRegion.addEventListener('pointermove', track);
          startRegion.addEventListener('pointerup', event => {
            track(event);
            if (gesture?.id === event.pointerId) gesture.ended = true;
          });
          startRegion.addEventListener('pointercancel', () => {
            if (gesture) {
              gesture.cancelled = true;
              gesture.ended = true;
            }
          });
          window.addEventListener('scroll', () => {
            if (gesture) gesture.cancelled = true;
          }, true);
          startRegion.addEventListener('click', event => {
            const cancelled = event.detail !== 0 && gesture?.cancelled;
            gesture = null;
            if (!cancelled) start();
          });
        }
        const localStart = overlay.querySelector('button');
        if (localStart) localStart.disabled = true;
        // Ready means the complete first scene is decoded, not just that React
        // mounted its native Start button. Keep all tiles hidden until then.
        const decode = src => {
          const img = new Image();
          img.src = src;
          return img.decode();
        };
        const assetsReady = Promise.all([decode(cfg.BG_LEVEL_1), ...Array.from(overlay.querySelectorAll('img'), img => img.decode()), document.fonts.load('700 18px Poppins')]);
        const rootReady = new Promise(resolve => {
          const check = () => {
            const root = document.getElementById('game-root');
            if (!root?.children.length || starters[id] && !findStart()) {
              native.timeout(check, 80);
              return;
            }
            resolve();
          };
          check();
        });
        const fit = () => {
          const stage = overlay.querySelector('.v2-stage'),
            s = Math.min(1, (innerWidth - 60) / 330, (innerHeight - 230) / 350);
          stage.style.width = 330 * s + 'px';
          stage.style.height = 350 * s + 'px';
          stage.firstChild.style.transform = `scale(${s})`;
        };
        fit();
        window.addEventListener('resize', fit);
        await Promise.all([assetsReady, rootReady]);
        // Finish layout while hidden, then reveal the title and photo together.
        await new Promise(resolve => native.raf(() => native.raf(resolve)));
        document.getElementById('initial-load').hidden = true;
        document.documentElement.classList.remove('v2-loading');
        document.documentElement.dataset.v2VisualReady = 'true';
        ready = true;
        if (localStart) localStart.disabled = false;
        document.documentElement.dataset.v2Ready = 'true';
        post('ready');
        new MutationObserver(() => {
          if (!replayPending || paused) return;
          const button = findStart() || (['08a', '08b'].includes(id) ? buttons().find(b => /^Start$/.test(b.textContent.trim())) : null);
          if (button) {
            replayPending = false;
            button.click();
          }
        }).observe(document.getElementById('game-root'), {
          subtree: true,
          childList: true
        });
      }
      queueMicrotask(() => {
        const loading = document.getElementById('initial-load');
        loading.querySelector('button').addEventListener('click', () => location.reload());
        native.timeout(() => {
          if (!ready) {
            loading.querySelector('span').textContent = '読み込み中…';
            loading.querySelector('button').hidden = false;
          }
        }, 15000);
        boot().catch(error => {
          document.documentElement.dataset.v2Error = error.message;
          loading.querySelector('span').textContent = '読み込めませんでした。再試行してください。';
          loading.querySelector('button').hidden = false;
        });
      });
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
