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
function StampToolIcon({
  name: e
}) {
  return React.createElement("svg", {
    viewBox: "0 0 24 24",
    width: "22",
    height: "22",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "1.7",
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": "true"
  }, {
    postcard: React.createElement(React.Fragment, null, React.createElement("rect", {
      x: "3",
      y: "5",
      width: "18",
      height: "14",
      rx: "2"
    }), React.createElement("path", {
      d: "M13 8v8M6 13h4M6 16h3M16 8h2v3h-2Z"
    })),
    stamp: React.createElement(React.Fragment, null, React.createElement("rect", {
      x: "4",
      y: "3",
      width: "16",
      height: "18",
      rx: "1",
      strokeDasharray: "1.6 2.6"
    }), React.createElement("path", {
      d: "M8 8h8v8H8Z"
    })),
    pen: React.createElement(React.Fragment, null, React.createElement("path", {
      d: "m15.5 4.5 4 4M4 20l4.6-1 12-12a2.8 2.8 0 0 0-4-4l-12 12L4 20Z"
    })),
    place: React.createElement(React.Fragment, null, React.createElement("path", {
      d: "M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"
    }), React.createElement("circle", {
      cx: "12",
      cy: "10",
      r: "2.5"
    })),
    check: React.createElement("path", {
      d: "m5 12 4 4 10-10"
    }),
    palette: React.createElement(React.Fragment, null, React.createElement("path", {
      d: "M12 3a9 9 0 1 0 0 18h1.4a2.3 2.3 0 0 0 1.4-4.1 1.2 1.2 0 0 1 .7-2.1h1.8A3.7 3.7 0 0 0 21 11C21 6.6 17 3 12 3Z"
    }), React.createElement("circle", {
      cx: "7.3",
      cy: "10.5",
      r: "1.45",
      fill: "#d88987",
      stroke: "none"
    }), React.createElement("circle", {
      cx: "10",
      cy: "6.8",
      r: "1.45",
      fill: "#d8b76e",
      stroke: "none"
    }), React.createElement("circle", {
      cx: "14.5",
      cy: "6.8",
      r: "1.45",
      fill: "#82abc1",
      stroke: "none"
    }), React.createElement("circle", {
      cx: "17",
      cy: "10.3",
      r: "1.45",
      fill: "#8ca98d",
      stroke: "none"
    })),
    camera: React.createElement(React.Fragment, null, React.createElement("path", {
      d: "M4 7h4l2-3h4l2 3h4v13H4Z"
    }), React.createElement("circle", {
      cx: "12",
      cy: "13",
      r: "4"
    })),
    upload: React.createElement(React.Fragment, null, React.createElement("rect", {
      x: "3",
      y: "3",
      width: "18",
      height: "18",
      rx: "3"
    }), React.createElement("path", {
      d: "m3 16 6-6 5 6 3-3 4 4"
    }), React.createElement("circle", {
      cx: "16",
      cy: "8",
      r: "1"
    })),
    save: React.createElement(React.Fragment, null, React.createElement("path", {
      d: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"
    })),
    send: React.createElement(React.Fragment, null, React.createElement("path", {
      d: "m3 4 19 8-19 8 4-8Zm4 8h15"
    })),
    next: React.createElement("path", {
      d: "m9 5 7 7-7 7"
    }),
    retake: React.createElement(React.Fragment, null, React.createElement("path", {
      d: "M4 11a8 8 0 1 1 2 7M4 4v7h7"
    })),
    close: React.createElement("path", {
      d: "m6 6 12 12M6 18 18 6"
    })
  }[e]);
}
function If(e) {
  return Math.max(0, Math.min(1, e));
}
function Tf(e) {
  let t = /^#[0-9a-f]{6}$/i.test(e) ? e : "#eeeeec";
  let [n, r, o] = [1, 3, 5].map(u => parseInt(t.slice(u, u + 2), 16) / 255);
  let i = Math.max(n, r, o);
  let l = Math.min(n, r, o);
  let a = i - l;
  let s = 0;
  a && (s = (i === n ? (r - o) / a : i === r ? (o - n) / a + 2 : (n - r) / a + 4) * 60);
  return {
    h: (s + 360) % 360,
    s: i ? a / i : 0,
    v: i
  };
}
function zf({
  h: e,
  s: t,
  v: n
}) {
  e = (e % 360 + 360) % 360;
  t = If(t);
  n = If(n);
  let r = n * t;
  let o = r * (1 - Math.abs(e / 60 % 2 - 1));
  let i = n - r;
  return "#" + (e < 60 ? [r, o, 0] : e < 120 ? [o, r, 0] : e < 180 ? [0, r, o] : e < 240 ? [0, o, r] : e < 300 ? [o, 0, r] : [r, 0, o]).map(a => Math.round((a + i) * 255).toString(16).padStart(2, "0")).join("");
}
function PaperColorPicker({
  color: e,
  onCancel: t,
  onConfirm: n
}) {
  let [r, o] = React.useState(() => Tf(e));
  let i = React.useRef(null);
  let l = React.useRef(null);
  let a = zf(r);
  React.useEffect(() => {
    i.current?.focus();
  }, []);
  let s = p => {
    let m = p.currentTarget.getBoundingClientRect();
    let v = Math.max(0, Math.min(1, (p.clientX - m.left) / m.width));
    let y = 1 - Math.max(0, Math.min(1, (p.clientY - m.top) / m.height));
    o(E => ({
      ...E,
      s: v,
      v: y
    }));
  };
  let u = p => {
    let m = p.shiftKey ? 0.1 : 0.01;
    ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(p.key) && (p.preventDefault(), o(v => ({
      ...v,
      s: Math.max(0, Math.min(1, p.key === "Home" ? 0 : p.key === "End" ? 1 : v.s + (p.key === "ArrowRight" ? m : p.key === "ArrowLeft" ? -m : 0))),
      v: Math.max(0, Math.min(1, v.v + (p.key === "ArrowUp" ? m : p.key === "ArrowDown" ? -m : 0)))
    })));
  };
  return <div className={"paper-picker-layer"} onPointerDown={p => {
    p.target === p.currentTarget && (p.preventDefault(), t());
  }}>{<section className={"paper-picker"} ref={l} role={"dialog"} aria-modal={"true"} aria-label={"Paper color"} onKeyDown={p => {
      if (p.key === "Escape") {
        p.preventDefault();
        p.stopPropagation();
        t();
        return;
      }
      if (p.key === "Enter" && p.target.tagName !== "BUTTON") {
        p.preventDefault();
        p.stopPropagation();
        n(a);
        return;
      }
      if (p.key === "Tab") {
        p.stopPropagation();
        let m = [...l.current.querySelectorAll("[data-color-control]")];
        let v = m[0];
        let y = m.at(-1);
        p.shiftKey && document.activeElement === v ? (p.preventDefault(), y.focus()) : !p.shiftKey && document.activeElement === y && (p.preventDefault(), v.focus());
      }
    }}>{<div className={"paper-color-field"} ref={i} tabIndex={0} role={"slider"} aria-label={"Saturation and brightness"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(r.s * 100)} aria-valuetext={`${Math.round(r.s * 100)}% saturation, ${Math.round(r.v * 100)}% brightness`} aria-description={"Arrow keys adjust saturation and brightness. Hold Shift for larger steps."} data-color-control={!0} style={{
        background: `linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,hsl(${r.h},100%,50%))`
      }} onPointerDown={p => {
        p.button === 0 && (p.currentTarget.focus(), p.currentTarget.setPointerCapture(p.pointerId), s(p));
      }} onPointerMove={p => {
        p.currentTarget.hasPointerCapture(p.pointerId) && s(p);
      }} onPointerUp={p => {
        p.currentTarget.hasPointerCapture(p.pointerId) && (s(p), p.currentTarget.releasePointerCapture(p.pointerId));
      }} onKeyDown={u}>{<span className={"paper-color-cursor"} style={{
          left: r.s * 100 + "%",
          top: (1 - r.v) * 100 + "%",
          background: a
        }} aria-hidden={"true"} />}</div>}{<input className={"paper-color-hue"} type={"range"} min={"0"} max={"359"} step={"1"} value={r.h} aria-label={"Hue"} data-color-control={!0} onChange={p => o(m => ({
        ...m,
        h: Number(p.target.value)
      }))} />}{<div className={"paper-picker-actions"}>{<button type={"button"} aria-label={"Cancel color"} title={"Cancel"} data-color-control={!0} onClick={t}>{<StampToolIcon name={"close"} />}</button>}{<button type={"button"} className={"primary"} aria-label={"Apply color"} title={"Apply"} data-color-control={!0} onClick={() => n(a)}>{<StampToolIcon name={"check"} />}</button>}</div>}</section>}</div>;
}
function StorageNotice({
  issue: e,
  retrying: t,
  onRetry: n
}) {
  let [r, o] = React.useState(!0);
  let [i, l] = React.useState(0);
  React.useEffect(() => {
    o(!0);
    let s = setTimeout(() => o(!1), 6000);
    return () => clearTimeout(s);
  }, [e, i]);
  let a = () => {
    o(!0);
    l(s => s + 1);
  };
  return <div className={"storage-notice"} data-error-code={e.code}>{<button type={"button"} className={"storage-state"} aria-label={"Show storage error"} aria-expanded={r} onClick={a}>{e.action === "load" ? "Album unavailable" : "Not saved"}</button>}{<button type={"button"} className={"storage-retry"} aria-label={"Retry album save"} disabled={t} onClick={() => {
      a();
      n();
    }}>{<StampToolIcon name={"retake"} />}{t ? "Retrying…" : "Retry"}</button>}{r && <p className={"storage-detail"} role={"alert"}>{e.text}</p>}</div>;
}
function Dt(e, t, n) {
  return Math.max(t, Math.min(n, e));
}
function Ot(e) {
  return typeof e == "number" && Number.isFinite(e);
}
function eu(e) {
  return Ot(e) && e > 0;
}
function sg(e = {}) {
  if (!e || typeof e != "object") return null;
  let {
    sourceWidth: t,
    sourceHeight: n,
    viewWidth: r,
    viewHeight: o,
    zoom: i = 1
  } = e;
  if (![t, n, r, o].every(eu)) return null;
  let l = Ot(i) ? Dt(i, 1, 3) : 1;
  let a = Math.max(r / t, o / n) * l;
  if (!Ot(a) || a <= 0) return null;
  let s = t * a;
  let u = n * a;
  return !Ot(s) || !Ot(u) ? null : {
    zoom: l,
    scale: a,
    renderedWidth: s,
    renderedHeight: u,
    maxOffsetX: Math.max(0, (s - r) / 2),
    maxOffsetY: Math.max(0, (u - o) / 2)
  };
}
function xo(e = {}) {
  let t = sg(e);
  if (!t) return null;
  let n = Dt(Ot(e.offsetX) ? e.offsetX : 0, -t.maxOffsetX, t.maxOffsetX);
  let r = Dt(Ot(e.offsetY) ? e.offsetY : 0, -t.maxOffsetY, t.maxOffsetY);
  return {
    left: (e.viewWidth - t.renderedWidth) / 2 + n,
    top: (e.viewHeight - t.renderedHeight) / 2 + r,
    width: t.renderedWidth,
    height: t.renderedHeight,
    scale: t.scale,
    zoom: t.zoom,
    offsetX: n,
    offsetY: r
  };
}
function Af(e, t) {
  if (!e || !t) return !1;
  for (let n of ["left", "top", "width", "height"]) e.style[n] = t[n] + "px";
  return !0;
}
function Df(e = {}) {
  let t = xo(e);
  if (!t) return null;
  let {
    sourceWidth: n,
    sourceHeight: r,
    viewWidth: o,
    viewHeight: i
  } = e;
  let l = e.aperture ?? {
    left: 0,
    top: 0,
    width: o,
    height: i
  };
  if (!Ot(l.left) || !Ot(l.top) || !eu(l.width) || !eu(l.height)) return null;
  let a = Dt(l.left, 0, o);
  let s = Dt(l.top, 0, i);
  let u = Dt(l.left + l.width, 0, o);
  let h = Dt(l.top + l.height, 0, i);
  if (u <= a || h <= s) return null;
  let p = Dt((a - t.left) / t.scale, 0, n);
  let m = Dt((s - t.top) / t.scale, 0, r);
  let v = Math.min((u - a) / t.scale, n - p);
  let y = Math.min((h - s) / t.scale, r - m);
  return v <= 0 || y <= 0 ? null : {
    sx: p,
    sy: m,
    sw: v,
    sh: y
  };
}
function Of({
  data: e,
  width: t,
  height: n
} = {}) {
  if (!Number.isInteger(t) || !Number.isInteger(n) || t < 3 || n < 3) throw new RangeError("Aperture image must have integer dimensions of at least 3 × 3.");
  let r = t * n;
  if (!Number.isSafeInteger(r) || r > 4294967295 || !(e instanceof Uint8Array || e instanceof Uint8ClampedArray) || e.length !== r * 4) throw new TypeError("Aperture data must contain exactly width × height RGBA bytes.");
  let o = Math.floor(n / 2) * t + Math.floor(t / 2);
  if (e[o * 4 + 3] >= 128) throw new Error("Aperture center is not transparent.");
  let i = new Uint8Array(r);
  let l = new Uint32Array(r);
  let a = 0;
  let s = 1;
  l[0] = o;
  i[o] = 1;
  let u = d => {
    !i[d] && e[d * 4 + 3] < 128 && (i[d] = 1, l[s++] = d);
  };
  for (; a < s;) {
    let d = l[a++];
    let x = d % t;
    let P = Math.floor(d / t);
    if (x === 0 || P === 0 || x === t - 1 || P === n - 1) throw new Error("Aperture opening reaches the image edge; it is not closed.");
    u(d - 1);
    u(d + 1);
    u(d - t);
    u(d + t);
  }
  let h = new Uint8ClampedArray(r);
  let p = t;
  let m = n;
  let v = -1;
  let y = -1;
  let E = (d, x, P) => {
    h[d] = 255 - e[d * 4 + 3];
    p = Math.min(p, x);
    v = Math.max(v, x);
    m = Math.min(m, P);
    y = Math.max(y, P);
  };
  for (let d = 0; d < s; d++) {
    let x = l[d];
    let P = x % t;
    let k = Math.floor(x / t);
    E(x, P, k);
    for (let M = -1; M <= 1; M++) for (let N = -1; N <= 1; N++) {
      if (N === 0 && M === 0) continue;
      let O = x + M * t + N;
      let z = e[O * 4 + 3];
      z >= 128 && z < 254 && E(O, P + N, k + M);
    }
  }
  if (p === 0 || m === 0 || v === t - 1 || y === n - 1) throw new Error("Aperture antialias boundary reaches the image edge.");
  let S = v - p + 1;
  let f = y - m + 1;
  let c = new Uint8ClampedArray(S * f);
  for (let d = 0; d < f; d++) {
    let x = (m + d) * t + p;
    c.set(h.subarray(x, x + S), d * S);
  }
  return {
    left: p,
    top: m,
    width: S,
    height: f,
    alpha: c
  };
}
function ol(e, t) {
  if (!(e > 0 && t > 0)) throw new RangeError("Stamp dimensions must be positive.");
  let n = Math.min(e, t);
  let r = n * 0.038;
  let o = n * 0.026;
  let i = n * 0.027;
  let l = 7;
  let a = [];
  let s = [];
  let u;
  let h = (P, k) => [P, k];
  let p = P => P.map(k => Number(k.toFixed(4))).join(" ");
  let m = P => {
    a.push("M" + p(P));
    u = P;
  };
  let v = (P, k, M) => {
    a.push("C" + p(P) + " " + p(k) + " " + p(M));
    s.push([u, P, k, M]);
    u = M;
  };
  let y = (P, k) => {
    let M = P / l;
    for (let N = 0; N < l; N++) {
      let O = N * M;
      v(k(O + M * 0.22, 0), k(O + M * 0.28, i), k(O + M * 0.5, i));
      v(k(O + M * 0.72, i), k(O + M * 0.78, 0), k(O + M, 0));
    }
  };
  let E = r;
  let S = e - r;
  let f = r;
  let c = t - r;
  let d = o;
  let x = 0.5522847498;
  m(h(E + d, f));
  y(S - E - 2 * d, (P, k) => h(E + d + P, f + k));
  v(h(S - d + x * d, f), h(S, f + d - x * d), h(S, f + d));
  y(c - f - 2 * d, (P, k) => h(S - k, f + d + P));
  v(h(S, c - d + x * d), h(S - d + x * d, c), h(S - d, c));
  y(S - E - 2 * d, (P, k) => h(S - d - P, c - k));
  v(h(E + d - x * d, c), h(E, c - d + x * d), h(E, c - d));
  y(c - f - 2 * d, (P, k) => h(E + k, c - d - P));
  v(h(E, f + d - x * d), h(E + d - x * d, f), h(E + d, f));
  a.push("Z");
  return {
    path: a.join(" "),
    segments: s,
    width: e,
    height: t,
    waves: l,
    inset: r,
    depth: i
  };
}
function bf(e) {
  return "mio-francobollo:png-blob:v1:" + (e || "working");
}
var tu = "legacy-import-v1";
function me(e, t) {
  return Object.assign(new Error(t), {
    name: e
  });
}
function nu(e) {
  if (typeof e != "string" || !/^data:image\/png;base64,/i.test(e)) throw me("DataError", "Expected a PNG data URL");
  let t;
  try {
    t = atob(e.slice(e.indexOf(",") + 1));
  } catch {
    throw me("DataError", "Invalid PNG encoding");
  }
  let n = Uint8Array.from(t, o => o.charCodeAt(0));
  if (![137, 80, 78, 71, 13, 10, 26, 10].every((o, i) => n[i] === o)) throw me("DataError", "Invalid PNG bytes");
  return new Blob([n], {
    type: "image/png"
  });
}
async function gr(e) {
  if (!(e instanceof Blob) || e.type !== "image/png") throw me("DataError", "Invalid stored PNG");
  let t = new Uint8Array(await e.arrayBuffer());
  let n = "";
  for (let r = 0; r < t.length; r += 32768) n += String.fromCharCode(...t.subarray(r, r + 32768));
  return "data:image/png;base64," + btoa(n);
}
function ru(e) {
  if (!e || !(typeof e.id == "number" && Number.isFinite(e.id) || typeof e.id == "string" && e.id)) throw me("DataError", "Invalid stamp identity");
  return {
    id: e.id,
    caption: typeof e.caption == "string" ? e.caption : "",
    date: typeof e.date == "string" ? e.date : "",
    createdAt: Number.isFinite(e.createdAt) ? e.createdAt : typeof e.id == "number" ? e.id : Date.now(),
    blob: nu(e.dataURL),
    ...(e.baseDataURL ? {
      baseBlob: nu(e.baseDataURL)
    } : {}),
    ...(e.originalDataURL ? {
      originalBlob: nu(e.originalDataURL)
    } : {}),
    ...(e.originalFilterId ? {
      originalFilterId: e.originalFilterId
    } : {}),
    ...(e.postcardColor ? {
      postcardColor: e.postcardColor
    } : {}),
    ...(e.filterId ? {
      filterId: e.filterId
    } : {}),
    ...(typeof e.filterEnabled == "boolean" ? {
      filterEnabled: e.filterEnabled
    } : {}),
    ...(e.sequence ? {
      sequence: e.sequence
    } : {}),
    ...(typeof e.place == "string" ? {
      place: e.place
    } : {}),
    ...(typeof e.words == "string" ? {
      words: e.words
    } : {})
  };
}
function Dn(e, t, n, r) {
  return new Promise((o, i) => {
    let l;
    let a;
    let s;
    try {
      l = e.transaction(t, n);
    } catch (h) {
      i(h);
      return;
    }
    l.oncomplete = () => o(a);
    l.onerror = h => {
      s || (s = h.target?.error || l.error);
    };
    l.onabort = () => i(s || l.error || me("AbortError", "Album transaction aborted"));
    let u = h => {
      s = h;
      try {
        l.abort();
      } catch {
        i(h);
      }
    };
    try {
      r(l, h => {
        a = h;
      }, u);
    } catch (h) {
      u(h);
    }
  });
}
function Ff({
  indexedDB: e = globalThis.indexedDB,
  namespace: t = "working",
  readLegacy: n = () => ({
    key: "mio_francobollo_stamps",
    raw: null
  })
} = {}) {
  let r = null;
  let o = null;
  let i = null;
  let l = !1;
  let a = bf(t);
  let s = () => l ? Promise.reject(me("AbortError", "Album is closed")) : r || (r = new Promise((h, p) => {
    if (!e) {
      p(me("NotSupportedError", "IndexedDB is unavailable"));
      return;
    }
    let m;
    let v = !1;
    try {
      m = e.open(a, 1);
    } catch (y) {
      p(y);
      return;
    }
    m.onupgradeneeded = () => {
      let y = m.result;
      y.objectStoreNames.contains("stamps") || y.createObjectStore("stamps", {
        keyPath: "id"
      });
      y.objectStoreNames.contains("meta") || y.createObjectStore("meta", {
        keyPath: "key"
      });
    };
    m.onerror = () => p(m.error);
    m.onblocked = () => {
      v = !0;
      p(me("BlockedError", "Album is open in another tab"));
    };
    m.onsuccess = () => {
      let y = m.result;
      if (v || l) {
        y.close();
        p(me("AbortError", "Album is closed"));
        return;
      }
      o = y;
      y.onversionchange = () => {
        y.close();
        o = null;
        r = null;
        i = null;
      };
      h(y);
    };
  }).catch(h => {
    throw r = null, h;
  }), r);
  let u = async () => i || (i = (async () => {
    let h = await s();
    if (await Dn(h, ["meta"], "readonly", (S, f) => {
      let c = S.objectStore("meta").get(tu);
      c.onsuccess = () => f(c.result);
    })) return h;
    let m = n();
    if (m?.error) throw me(m.error.name || "SecurityError", m.error.message || "Could not read the old album");
    if (!m || typeof m.key != "string" || !(m.raw === null || typeof m.raw == "string")) throw me("DataError", "Invalid legacy album source");
    let v;
    try {
      v = m.raw === null ? [] : JSON.parse(m.raw);
    } catch {
      throw me("DataError", "Invalid legacy album JSON");
    }
    if (!Array.isArray(v)) throw me("DataError", "Invalid legacy album");
    let y = new Set();
    let E = v.map(S => {
      let f = ru(S);
      if (y.has(f.id)) throw me("DataError", "Duplicate legacy stamp");
      y.add(f.id);
      return f;
    });
    await Dn(h, ["stamps", "meta"], "readwrite", (S, f, c) => {
      let d = S.objectStore("meta");
      let x = S.objectStore("stamps");
      let P = d.get(tu);
      P.onsuccess = () => {
        if (!P.result) try {
          for (let k of E) {
            let M = x.get(k.id);
            M.onsuccess = () => {
              try {
                M.result === void 0 && x.add(k);
              } catch (N) {
                c(N);
              }
            };
          }
          d.put({
            key: tu,
            sourceKey: m.key,
            imported: E.length,
            completedAt: Date.now()
          });
        } catch (k) {
          c(k);
        }
      };
    });
    return h;
  })().catch(h => {
    throw i = null, h;
  }), i);
  return {
    name: a,
    async load() {
      let h = await u();
      let p = await Dn(h, ["stamps"], "readonly", (m, v) => {
        let y = m.objectStore("stamps").getAll();
        y.onsuccess = () => v(y.result);
      });
      p.sort((m, v) => m.createdAt - v.createdAt);
      return Promise.all(p.map(async ({
        blob: m,
        baseBlob: v,
        originalBlob: y,
        ...E
      }) => ({
        ...E,
        dataURL: await gr(m),
        ...(v ? {
          baseDataURL: await gr(v)
        } : {}),
        ...(y ? {
          originalDataURL: await gr(y)
        } : {})
      })));
    },
    async importIfEmpty(h, p) {
      let m = h.map(ru);
      let v = await u();
      return Dn(v, ["stamps", "meta"], "readwrite", (y, E, S) => {
        let f = y.objectStore("stamps");
        let c = f.count();
        c.onsuccess = () => {
          try {
            if (c.result) {
              E(!1);
              return;
            }
            for (let d of m) f.add(d);
            y.objectStore("meta").put({
              key: "candidate-import-v1",
              source: p,
              imported: m.length
            });
            E(!0);
          } catch (d) {
            S(d);
          }
        };
      });
    },
    async add(h, {
      maxCount: p = 1 / 0
    } = {}) {
      let m = ru(h);
      let v = await u();
      await Dn(v, ["stamps"], "readwrite", (y, E, S) => {
        let f = y.objectStore("stamps");
        let c = f.get(m.id);
        c.onsuccess = () => {
          let d = f.count();
          d.onsuccess = () => {
            try {
              if (!c.result && d.result >= p) {
                S(Object.assign(me("AlbumFullError", "Album limit reached"), {
                  limit: p
                }));
                return;
              }
              f.put(m);
            } catch (x) {
              S(x);
            }
          };
        };
      });
      return {
        ...h,
        createdAt: m.createdAt
      };
    },
    async remove(h) {
      let p = await u();
      await Dn(p, ["stamps"], "readwrite", m => {
        m.objectStore("stamps").delete(h);
      });
    },
    close() {
      l = !0;
      o?.close();
      o = null;
      r = null;
      i = null;
    }
  };
}
function jf(e, t = "save") {
  return e?.name === "QuotaExceededError" ? t === "load" ? "Storage is full. Your old album is unchanged. Free space and retry." : "Storage is full. This stamp is not saved. Keep this page open, free space and retry." : e?.name === "AlbumFullError" ? `Your album has reached its ${e.limit || 12} stamp limit.` : e?.name === "BlockedError" ? "The album is busy in another tab. Keep this page open, close the other tab and retry." : ["SecurityError", "NotAllowedError", "NotSupportedError"].includes(e?.name) ? "Album storage is unavailable. Keep this page open and retry when storage is available." : e?.name === "AbortError" ? "Saving was interrupted. This stamp is not saved. Keep this page open and retry." : t === "load" ? "Could not open your album. It has not been changed. Try again." : t === "delete" ? "Could not delete this stamp. Try again." : "This stamp is not saved. Keep this page open and retry, or use Save to keep a PNG copy.";
}
async function Rf({
  indexedDB: e = globalThis.indexedDB,
  namespace: t
} = {}) {
  if (!e) return [];
  let n = bf(t);
  if (e.databases && !(await e.databases()).some(o => o.name === n)) return [];
  let r = await new Promise((o, i) => {
    let l = e.open(n);
    let a = !1;
    let s = !1;
    l.onupgradeneeded = () => {
      a = !0;
      l.transaction.abort();
    };
    l.onblocked = () => {
      s = !0;
      i(me("BlockedError", "Previous collection is open in another tab"));
    };
    l.onerror = () => a ? o(null) : i(l.error);
    l.onsuccess = () => {
      if (s) {
        l.result.close();
        return;
      }
      o(l.result);
    };
  });
  if (!r) return [];
  try {
    if (!r.objectStoreNames.contains("stamps")) return [];
    let o = await Dn(r, ["stamps"], "readonly", (i, l) => {
      let a = i.objectStore("stamps").getAll();
      a.onsuccess = () => l(a.result);
    });
    return Promise.all(o.map(async ({
      blob: i,
      baseBlob: l,
      originalBlob: a,
      ...s
    }) => ({
      ...s,
      dataURL: await gr(i),
      ...(l ? {
        baseDataURL: await gr(l)
      } : {}),
      ...(a ? {
        originalDataURL: await gr(a)
      } : {})
    }))).then(i => i.sort((l, a) => l.createdAt - a.createdAt));
  } finally {
    r.close();
  }
}
var Uf = typeof Intl.Segmenter == "function" ? new Intl.Segmenter(void 0, {
  granularity: "grapheme"
}) : null;
function ug(e) {
  return Uf ? [...Uf.segment(e)].map(t => t.segment) : Array.from(e);
}
function il(e) {
  if (typeof e != "string") return "";
  let t = e.normalize("NFC").replace(/[\r\n\t\u2028\u2029]+/gu, " ").replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, "");
  return ug(t).slice(0, 24).join("");
}
function wo(e) {
  return il(typeof e?.words == "string" ? e.words : e?.place || "").trim();
}
var mn = "stamp-single-ink-blue-v1";
var bt = "original";
var cg = [26, 50, 139];
var dg = [246, 242, 231];
function Wf(e) {
  return Math.max(0, Math.min(1, e));
}
var pg = [0, 48, 12, 60, 3, 51, 15, 63, 32, 16, 44, 28, 35, 19, 47, 31, 8, 56, 4, 52, 11, 59, 7, 55, 40, 24, 36, 20, 43, 27, 39, 23, 2, 50, 14, 62, 1, 49, 13, 61, 34, 18, 46, 30, 33, 17, 45, 29, 10, 58, 6, 54, 9, 57, 5, 53, 42, 26, 38, 22, 41, 25, 37, 21];
function ll(e, t, n) {
  n = Math.max(1, Math.round(n || Math.sqrt(e.length / 4)));
  let r = e.length / 4;
  let o = Math.ceil(r / n);
  let i = new Float32Array(r);
  let l = new Uint32Array(256);
  let a = 0;
  for (let m = 0; m < r; m++) {
    let v = m * 4;
    let y = 0.2126 * e[v] + 0.7152 * e[v + 1] + 0.0722 * e[v + 2];
    i[m] = y;
    e[v + 3] > 127 && (l[Math.round(y)]++, a++);
  }
  let s = m => {
    let v = 0;
    for (let y = 0; y < 256; y++) if (v += l[y], v >= a * m) return y;
    return 255;
  };
  let u = s(0.02);
  let h = s(0.98);
  h - u < 64 && (u = 0, h = 255);
  let p = Math.max(1, Math.round(n / 320));
  for (let m = 0; m < r; m++) {
    let v = m * 4;
    if (!e[v + 3]) continue;
    let y = m % n;
    let E = Math.floor(m / n);
    let S = i[m];
    let f = 1;
    for (let [M, N] of [[-p, 0], [p, 0], [0, -p], [0, p]]) {
      let O = y + M;
      let z = E + N;
      let X = z * n + O;
      O >= 0 && O < n && z >= 0 && z < o && X < r && e[X * 4 + 3] && (S += i[X], f++);
    }
    let c = Wf((i[m] - u) / (h - u) + (i[m] - S / f) / 255 * 0.35);
    let d = Wf((c - 0.2) / 0.62);
    let x = 1 - d * d * (3 - 2 * d);
    let P = (pg[(E & 7) * 8 + (y & 7)] + 0.5) / 64;
    let k = x > P ? cg : dg;
    e[v] = k[0];
    e[v + 1] = k[1];
    e[v + 2] = k[2];
  }
  return e;
}
function Hf(e) {
  return {
    ...e,
    originalDataURL: e.originalDataURL || e.dataURL,
    originalFilterId: e.originalFilterId || e.filterId || "original",
    filterId: e.filterEnabled === !1 ? bt : mn,
    filterEnabled: e.filterEnabled !== !1,
    postcardColor: /^#[0-9a-f]{6}$/i.test(e.postcardColor || "") ? e.postcardColor : "auto"
  };
}
var fg = Object.freeze([{
  name: "Warm Beige",
  value: "#e8cb92"
}, {
  name: "Mist Blue",
  value: "#a0bdd8"
}, {
  name: "Dusty Rose",
  value: "#d99aae"
}].map(Object.freeze));
var On = "#443a3c";
var Bf = [On, "#211b1d", "#f4edef", "#050203", "#fffeff"];
function iu(e) {
  return Bf.find(t => Vf(e, t) >= 4.5) || Bf.at(-1);
}
function hg(e, t, n) {
  return Math.max(t, Math.min(n, e));
}
function mg(e, t, n) {
  e /= 255;
  t /= 255;
  n /= 255;
  let r = Math.max(e, t, n);
  let o = Math.min(e, t, n);
  let i = r - o;
  let l = (r + o) / 2;
  if (!i) return {
    h: 0,
    s: 0,
    l
  };
  let a = i / (1 - Math.abs(2 * l - 1));
  return {
    h: (r === e ? (t - n) / i + (t < n ? 6 : 0) : r === t ? (n - e) / i + 2 : (e - t) / i + 4) * 60,
    s: a,
    l
  };
}
function gg(e, t, n) {
  e = (e % 360 + 360) % 360;
  let r = (1 - Math.abs(2 * n - 1)) * t;
  let o = r * (1 - Math.abs(e / 60 % 2 - 1));
  let i = n - r / 2;
  let [l, a, s] = e < 60 ? [r, o, 0] : e < 120 ? [o, r, 0] : e < 180 ? [0, r, o] : e < 240 ? [0, o, r] : e < 300 ? [o, 0, r] : [r, 0, o];
  return "#" + [l, a, s].map(u => Math.round((u + i) * 255).toString(16).padStart(2, "0")).join("");
}
function ou(e) {
  return [1, 3, 5].map(t => parseInt(e.slice(t, t + 2), 16));
}
function al(e) {
  return ou(e).map(t => (t /= 255, t <= 0.04045 ? t / 12.92 : ((t + 0.055) / 1.055) ** 2.4)).reduce((t, n, r) => t + n * [0.2126, 0.7152, 0.0722][r], 0);
}
function Vf(e, t) {
  return (Math.max(al(e), al(t)) + 0.05) / (Math.min(al(e), al(t)) + 0.05);
}
function vg(e, t) {
  let n = ou(t);
  let r = ou(e);
  for (let o = 80; o <= 100; o++) {
    let i = o / 100;
    let l = "#" + n.map((a, s) => Math.round(a * i + r[s] * (1 - i)).toString(16).padStart(2, "0")).join("");
    if (Vf(e, l) >= 4.5 || o === 100) return {
      wordsAlpha: i,
      wordsInk: `rgba(${n.join(",")},${i})`
    };
  }
}
function yg(e, t) {
  return Math.min(Math.abs(e - t), 360 - Math.abs(e - t));
}
function lu(e) {
  let t = Array.from({
    length: 36
  }, () => ({
    weight: 0,
    area: 0,
    x: 0,
    y: 0,
    s: 0,
    l: 0
  }));
  let n = 0;
  let r = 0;
  let o = 0;
  let i = Math.max(1, Math.floor(e.length / 4 / 4096));
  for (let x = 0; x < e.length; x += 4 * i) {
    let P = e[x + 3] / 255;
    if (P < 0.5) continue;
    let k = mg(e[x], e[x + 1], e[x + 2]);
    if (n += P, r += k.l * P, k.s < 0.12 || k.l < 0.08 || k.l > 0.94) continue;
    let M = P * (0.65 + 0.35 * k.s);
    let N = t[Math.floor(k.h / 10) % 36];
    o += P;
    N.weight += M;
    N.area += P;
    N.x += Math.cos(k.h * Math.PI / 180) * M;
    N.y += Math.sin(k.h * Math.PI / 180) * M;
    N.s += k.s * M;
    N.l += k.l * M;
  }
  let l = t.map((x, P) => {
    let k = {
      weight: 0,
      area: 0,
      x: 0,
      y: 0,
      s: 0,
      l: 0
    };
    for (let M = -2; M <= 2; M++) {
      let N = t[(P + M + 36) % 36];
      for (let O of Object.keys(k)) k[O] += N[O];
    }
    return {
      h: k.weight ? (Math.atan2(k.y, k.x) * 180 / Math.PI + 360) % 360 : 35,
      s: k.weight ? k.s / k.weight : 0,
      l: k.weight ? k.l / k.weight : 0,
      coverage: n ? k.area / n : 0,
      weight: k.weight
    };
  }).sort((x, P) => P.weight - x.weight);
  let a = [];
  for (let x of l) if (!x.weight || (a.every(P => yg(P.h, x.h) >= 60) && a.push(x), a.length === 3)) break;
  let s = a[0];
  let u = n ? r / n : 0.5;
  let h = n ? o / n : 0;
  let p = !s || h < 0.16 || s.coverage < 0.08;
  let m = p ? null : a.slice(1).filter(x => x.coverage >= 0.14 && x.weight >= s.weight * 0.28).sort((x, P) => P.coverage / (0.6 + P.s) - x.coverage / (0.6 + x.s))[0];
  let v = m && s.s >= 0.32 ? m : s;
  let y = p ? "neutral-paper" : v !== s ? "secondary-support" : "analogous-paper";
  let E = p ? 35 : v.h;
  let S = p ? 0.055 : hg((v.s * 0.42 + 0.08) * (h < 0.3 ? 0.8 : 1), 0.18, 0.36);
  let f = p ? u > 0.72 ? 0.79 : 0.87 : u > 0.7 ? 0.77 : u < 0.32 ? 0.86 : 0.82;
  let c = gg(E, S, f);
  let d = On;
  return {
    sourceHue: p ? 35 : s.h,
    paperHue: E,
    baseSaturation: S,
    baseLightness: f,
    background: c,
    ink: d,
    swatches: [c, ...fg.map(x => x.value)],
    direction: {
      relation: y,
      meanLightness: u,
      chromaticFraction: h,
      families: a.map(({
        h: x,
        s: P,
        l: k,
        coverage: M
      }) => ({
        h: x,
        s: P,
        l: k,
        coverage: M
      })),
      supportHue: E
    }
  };
}
function sl(e, t = "auto") {
  let n = /^#[0-9a-f]{6}$/i.test(t) ? t.toLowerCase() : e.background;
  let r = iu(n);
  return {
    ...e,
    background: n,
    ink: r,
    ...vg(n, r)
  };
}
function $f(e) {
  let t = document.createElement("canvas");
  t.width = t.height = 64;
  let n = t.getContext("2d", {
    willReadFrequently: !0
  });
  n.drawImage(e, 0, 0, 64, 64);
  return lu(n.getImageData(0, 0, 64, 64).data);
}
var ul = Object.freeze({
  start: -14,
  end: 184,
  halfWavelength: 66,
  amplitude: 8,
  crestX: -30,
  baseline: -10,
  rows: 4,
  rowGap: 28
});
function Yf() {
  let {
    start: e,
    end: t,
    halfWavelength: n,
    amplitude: r,
    crestX: o,
    baseline: i
  } = ul;
  let l = [];
  for (let a = 0; o + a * n < t; a++) {
    let s = o + a * n;
    let u = Math.max(e, s);
    let h = Math.min(t, s + n);
    if (h <= u) continue;
    let p = a % 2 ? r : -r;
    let m = -2 * p;
    let v = S => {
      let f = (S - s) / n;
      return i + p + m * (3 * f * f - 2 * f * f * f);
    };
    let y = S => {
      let f = (S - s) / n;
      return m * (6 * f - 6 * f * f) / n;
    };
    let E = (h - u) / 3;
    l.push({
      start: [u, v(u)],
      control1: [u + E, v(u) + y(u) * E],
      control2: [h - E, v(h) - y(h) * E],
      end: [h, v(h)]
    });
  }
  return l;
}
function xg(e, t = 900, n = 1060) {
  let r = document.createElement("canvas");
  r.width = t;
  r.height = n;
  let o = r.getContext("2d");
  let i = {
    ink: "#000000"
  };
  o.save();
  o.translate(649, 315);
  o.strokeStyle = i.ink;
  o.fillStyle = i.ink;
  o.lineWidth = 3;
  o.beginPath();
  o.arc(0, 0, 96, 0, Math.PI * 2);
  o.stroke();
  o.save();
  o.font = "400 24px Poppins, sans-serif";
  o.textAlign = "center";
  o.textBaseline = "alphabetic";
  let l = Array.from(String(e || "").replaceAll("-", "."));
  let a = 70;
  let s = 2.2;
  let u = l.map(y => o.measureText(y).width);
  let h = u.reduce((y, E) => y + E, 0) + Math.max(0, l.length - 1) * s;
  let p = -Math.PI / 2 - h / (2 * a);
  l.forEach((y, E) => {
    let S = p + u[E] / (2 * a);
    o.save();
    o.translate(Math.cos(S) * a, Math.sin(S) * a);
    o.rotate(S + Math.PI / 2);
    o.fillText(y, 0, 0);
    o.restore();
    p += (u[E] + s) / a;
  });
  o.restore();
  o.save();
  o.rotate(-0.04);
  o.lineCap = "round";
  o.lineJoin = "round";
  let m = Yf();
  let v = new Path2D();
  v.moveTo(...m[0].start);
  for (let y of m) v.bezierCurveTo(...y.control1, ...y.control2, ...y.end);
  for (let y = 0; y < ul.rows; y++) o.save(), o.translate(0, y * ul.rowGap), o.stroke(v), o.restore();
  o.restore();
  o.restore();
  return r;
}
function wg(e, t, {
  photoX: n,
  photoY: r,
  photoSize: o
}) {
  let i = Math.max(n, 549);
  let l = Math.max(r, 215);
  let a = Math.min(n + o, 840) - i;
  let s = Math.min(r + o, 415) - l;
  if (a <= 0 || s <= 0) return On;
  let u = document.createElement("canvas");
  u.width = a;
  u.height = s;
  let h = u.getContext("2d", {
    willReadFrequently: !0
  });
  h.drawImage(e.canvas, i, l, a, s, 0, 0, a, s);
  let p = h.getImageData(0, 0, a, s).data;
  let m = t.getContext("2d").getImageData(i, l, a, s).data;
  let v = [0, 0, 0];
  let y = 0;
  for (let S = 0; S < p.length; S += 4) {
    let f = m[S + 3] / 255;
    if (f) {
      y += f;
      for (let c = 0; c < 3; c++) v[c] += p[S + c] * f;
    }
  }
  if (!y) return On;
  let E = "#" + v.map(S => Math.round(S / y).toString(16).padStart(2, "0")).join("");
  return iu(E);
}
function Xf(e, {
  date: t,
  colors: n,
  paper: r,
  paperX: o,
  paperY: i,
  photoX: l,
  photoY: a,
  photoSize: s
}) {
  let u = xg(t, e.canvas.width, e.canvas.height);
  let h = document.createElement("canvas");
  h.width = u.width;
  h.height = u.height;
  let p = h.getContext("2d");
  let m = wg(e, u, {
    photoX: l,
    photoY: a,
    photoSize: s
  });
  p.fillStyle = n.ink;
  p.fillRect(0, 0, h.width, h.height);
  p.save();
  p.translate(o, i);
  p.fillStyle = On;
  p.fill(r);
  p.restore();
  p.fillStyle = m;
  p.fillRect(l, a, s, s);
  p.globalCompositeOperation = "destination-in";
  p.drawImage(u, 0, 0);
  e.drawImage(h, 0, 0);
  return {
    mask: u,
    layer: h,
    inks: {
      paper: n.ink,
      frame: On,
      photo: m
    }
  };
}
var Qf = "600 138px \"Postcard Watermark\"";
function Kf() {
  return document.fonts.load(Qf, "PLAYABLE").catch(() => []);
}
var kg = {
  PL: 0,
  LA: -15,
  AY: 0,
  YA: 0,
  AB: 0,
  BL: 6,
  LE: -3
};
function Gf(e, t, {
  stampTop: n = 236.168
} = {}) {
  e.save();
  e.font = Qf + ", serif";
  e.fontKerning = "normal";
  e.fillStyle = t;
  e.globalAlpha = 0.055;
  e.textAlign = "left";
  e.textBaseline = "alphabetic";
  let r = Array.from("PLAYABLE");
  let o = 2;
  let i = r.map(S => e.measureText(S));
  let l = r.slice(0, -1).map((S, f) => {
    let c = S + r[f + 1];
    let d = e.measureText(c).width - i[f].width - i[f + 1].width;
    return o + d + (kg[c] ?? 0);
  });
  let a = i.reduce((S, f) => S + f.width, 0) + l.reduce((S, f) => S + f, 0);
  let s = -i[0].actualBoundingBoxLeft;
  let u = a - i.at(-1).width + i.at(-1).actualBoundingBoxRight;
  let h = Math.max(...i.map(S => S.actualBoundingBoxAscent));
  let p = Math.max(...i.map(S => S.actualBoundingBoxDescent));
  let m = 124;
  let v = m / (h + p);
  let y = (n - m) / 2;
  e.translate(0, y + h * v);
  e.scale(1, v);
  let E = 450 - (s + u) / 2;
  for (let S = 0; S < r.length; S++) {
    if (S === 1) {
      let f = document.createElement("canvas");
      f.width = e.canvas.width;
      f.height = e.canvas.height;
      let c = f.getContext("2d");
      c.font = e.font;
      c.fontKerning = "normal";
      c.fillStyle = t;
      c.textAlign = "left";
      c.textBaseline = "alphabetic";
      c.setTransform(e.getTransform());
      c.fillText(r[S], E, 0);
      E += i[S].width + l[S];
      c.fillText(r[S + 1], E, 0);
      E += i[S + 1].width + l[S + 1];
      e.save();
      e.resetTransform();
      e.drawImage(f, 0, 0);
      e.restore();
      S++;
      continue;
    }
    e.fillText(r[S], E, 0);
    E += i[S].width + (l[S] ?? 0);
  }
  e.restore();
}
function Ft(e) {
  return new Promise((t, n) => {
    let r = new Image();
    r.onload = () => t(r);
    r.onerror = () => n(new Error("This image could not be opened."));
    r.src = e;
  });
}
function au(e, t) {
  let n = document.createElement("canvas");
  n.width = e.naturalWidth || e.width;
  n.height = e.naturalHeight || e.height;
  let r = n.getContext("2d", {
    willReadFrequently: !0
  });
  r.drawImage(e, 0, 0);
  {
    let o = r.getImageData(0, 0, n.width, n.height);
    ll(o.data, t, n.width);
    r.putImageData(o, 0, 0);
  }
  return n.toDataURL("image/png");
}
async function su(e, t) {
  let n = e.baseDataURL || e.originalDataURL || e.dataURL;
  let r = t ? au(await Ft(n)) : n;
  return {
    ...e,
    baseDataURL: n,
    dataURL: r,
    filterEnabled: t,
    filterId: t ? mn : bt
  };
}
async function qf(e) {
  let t = Hf(e);
  return e.filterId === t.filterId ? t : su(t, t.filterEnabled);
}
function uu(e) {
  let t = document.createElement("canvas");
  let n = t.getContext("2d");
  let r = 42;
  for (n.font = `${r}px Poppins, sans-serif`; n.measureText(e || "Your words").width > 750 && r > 28;) r--, n.font = `${r}px Poppins, sans-serif`;
  let o = n.measureText("Hg");
  let i = o.fontBoundingBoxAscent ?? r;
  let l = o.fontBoundingBoxDescent ?? r * 0.25;
  let a = 898;
  let s = n.measureText(e || "Your words").actualBoundingBoxAscent;
  let u = a + s;
  return {
    size: r,
    baseline: u,
    top: u - ((76 - i - l) / 2 + i),
    inkTop: a
  };
}
function Sg(e) {
  let t = e.naturalWidth || e.width;
  let n = e.naturalHeight || e.height;
  let r = Math.min(t, n);
  let o = Math.floor((t - r) / 2);
  let i = Math.floor((n - r) / 2);
  let l = document.createElement("canvas");
  l.width = l.height = r;
  let a = l.getContext("2d", {
    willReadFrequently: !0
  });
  a.drawImage(e, o, i, r, r, 0, 0, r, r);
  let s = a.getImageData(0, 0, r, r).data;
  let u = (p, m) => s[(m * r + p) * 4 + 3] >= 254;
  let h = 0;
  for (; h < Math.floor(r * 0.12); h++) {
    let p = r - 1 - h;
    let m = !0;
    for (let v = h; v <= p; v++) if (!u(v, h) || !u(v, p) || !u(h, v) || !u(p, v)) {
      m = !1;
      break;
    }
    if (m) break;
  }
  return {
    sx: o + h,
    sy: i + h,
    side: r - h * 2
  };
}
function Zf(e, {
  date: t,
  words: n,
  place: r = "",
  nickname: o = "",
  sequence: i = 1,
  avatar: l = null,
  colors: a = lu([])
}) {
  let s = document.createElement("canvas");
  s.width = 900;
  s.height = 1060;
  let u = s.getContext("2d");
  u.fillStyle = a.background;
  u.fillRect(0, 0, s.width, s.height);
  let h = 636;
  let p = 520;
  let m = (900 - h) / 2;
  let v = (1060 - h) / 2;
  let y = (h - p) / 2;
  let E = m + y;
  let S = v + y;
  let f = ol(h, h);
  let c = new Path2D(f.path);
  let d = Sg(e);
  Gf(u, a.ink, {
    stampTop: v + f.inset
  });
  u.save();
  u.translate(m, v);
  u.fillStyle = "#fff";
  u.shadowColor = "rgba(35,40,31,.13)";
  u.shadowBlur = 16;
  u.shadowOffsetY = 9;
  u.fill(c);
  u.shadowColor = "rgba(35,40,31,.09)";
  u.shadowBlur = 3;
  u.shadowOffsetY = 2;
  u.fill(c);
  u.shadowColor = "transparent";
  u.strokeStyle = "rgba(84,88,76,.08)";
  u.lineWidth = 1;
  u.stroke(c);
  u.restore();
  u.drawImage(e, d.sx, d.sy, d.side, d.side, E, S, p, p);
  u.fillStyle = a.ink;
  let x = (M, N, O, z, X, Be = "center") => {
    for (u.textAlign = Be, u.font = `${X}px Poppins, sans-serif`; u.measureText(M).width > z && X > 12;) X--, u.font = `${X}px Poppins, sans-serif`;
    if (u.measureText(M).width > z) {
      let H = Array.from(M);
      for (; H.length && u.measureText(H.join("") + "…").width > z;) H.pop();
      M = H.join("") + "…";
    }
    u.fillText(M, N, O);
  };
  u.save();
  u.beginPath();
  u.arc(450, 112, 50, 0, Math.PI * 2);
  u.fillStyle = a.background;
  u.fill();
  u.restore();
  l ? (u.save(), u.beginPath(), u.arc(450, 112, 50, 0, Math.PI * 2), u.clip(), u.drawImage(l, 400, 62, 100, 100), u.restore()) : (u.save(), u.strokeStyle = a.ink, u.lineWidth = 2.5, u.globalAlpha = 0.3, u.beginPath(), u.arc(450, 112, 50, 0, Math.PI * 2), u.stroke(), u.beginPath(), u.moveTo(438, 112), u.lineTo(462, 112), u.stroke(), u.restore());
  let P = wo({
    words: n,
    place: r
  });
  let k = uu(P);
  P && (u.save(), u.globalAlpha = a.wordsAlpha ?? 0.8, x(P, 450, k.baseline, 760, k.size), u.restore());
  Xf(u, {
    date: t,
    colors: a,
    paper: c,
    paperX: m,
    paperY: v,
    photoX: E,
    photoY: S,
    photoSize: p
  });
  return s.toDataURL("image/png");
}
function Jf(e) {
  let t = atob(e.split(",")[1]);
  return new File([Uint8Array.from(t, n => n.charCodeAt(0))], "postage-stamp.png", {
    type: "image/png"
  });
}
async function eh(e, t = navigator) {
  return !t.share || !t.canShare?.({
    files: [e]
  }) ? "unavailable" : (await t.share({
    files: [e],
    title: "Postage stamp"
  }), "handed-off");
}
function th(e, t, n) {
  let r = Math.min(0.035, Math.max(0, t));
  let {
    y: o,
    vy: i,
    angle: l,
    spin: a,
    bounces: s
  } = e;
  i += 2100 * r;
  o += i * r;
  l += a * r;
  o >= n && (o = n, i = -Math.abs(i) * 0.25, a *= 0.45, s++, (Math.abs(i) < 90 || s > 3) && (i = 0, a = 0));
  return {
    ...e,
    y: o,
    vy: i,
    angle: l,
    spin: a,
    bounces: s,
    resting: i === 0 && o === n
  };
}
var Eg = [{
  id: "red-building",
  coverThumb: "./assets/editorial-stamps/city-notes.webp",
  coverAlt: "City Notes — original printed illustration",
  title: "Red building collage",
  alt: "Red building collage with a pink sky",
  sourceFile: "0_1.png",
  src: "./assets/user-stamps/red-building-large.webp",
  thumb: "./assets/user-stamps/red-building-thumb.webp",
  width: 960,
  height: 1283,
  position: [0.5, 0.5],
  layoutIndex: 0
}, {
  id: "green-popsicle",
  coverThumb: "./assets/editorial-stamps/stay-cool.webp",
  coverAlt: "Stay Cool — original printed illustration",
  title: "Green ice pop",
  alt: "Pale green popsicle on a soft yellow green background",
  sourceFile: "0_2.png",
  src: "./assets/user-stamps/green-popsicle-large.webp",
  thumb: "./assets/user-stamps/green-popsicle-thumb.jpg",
  width: 960,
  height: 1283,
  position: [0.5, 0.5],
  layoutIndex: 1
}, {
  id: "flower-mug",
  coverThumb: "./assets/editorial-stamps/slow-morning.webp",
  coverAlt: "Slow Morning — original printed illustration",
  title: "Floral mug",
  alt: "Sage ceramic mug with cream flowers",
  sourceFile: "0_3.png",
  src: "./assets/user-stamps/flower-mug-large.webp",
  thumb: "./assets/user-stamps/flower-mug-thumb.jpg",
  width: 960,
  height: 1283,
  position: [0.5, 0.5],
  layoutIndex: 2
}, {
  id: "train-window",
  coverThumb: "./assets/editorial-stamps/day-trip.webp",
  coverAlt: "Day Trip — original printed illustration",
  title: "Train window view",
  alt: "Golden light through a train window",
  sourceFile: "场景概念.png",
  src: "./assets/user-stamps/train-window-large.webp",
  thumb: "./assets/user-stamps/train-window-thumb.jpg",
  width: 960,
  height: 1283,
  position: [0.5, 0.5],
  layoutIndex: 4
}, {
  id: "painted-tulips",
  coverThumb: "./assets/editorial-stamps/in-bloom.webp",
  coverAlt: "In Bloom — original printed illustration",
  title: "Colorful tulips",
  alt: "Painted pink, orange and red tulips with green leaves",
  sourceFile: "0_1 (2).png",
  src: "./assets/user-stamps/painted-tulips-large.webp",
  thumb: "./assets/user-stamps/painted-tulips-thumb.webp",
  width: 960,
  height: 1283,
  position: [0.5, 0.5],
  layoutIndex: 5
}, {
  id: "teal-waves",
  coverThumb: "./assets/editorial-stamps/sea-you.webp",
  coverAlt: "Sea You — original printed illustration",
  title: "Teal waves",
  alt: "Teal ocean waves with white foam",
  sourceFile: "0_1 (3).png",
  src: "./assets/user-stamps/teal-waves-large.webp",
  thumb: "./assets/user-stamps/teal-waves-thumb.webp",
  width: 960,
  height: 1283,
  position: [0.5, 0.5],
  layoutIndex: 6
}];
var nh = {
  src: "./assets/photo-stamps/cherry-glass.webp",
  thumb: "./assets/photo-stamps/cherry-glass-thumb.webp",
  width: 960,
  height: 960,
  alt: "Photographic cherries in a glass coupe"
};
var Cg = {
  src: "./assets/photo-stamps/silver-espresso.webp",
  thumb: "./assets/photo-stamps/silver-espresso-thumb.webp",
  width: 960,
  height: 960,
  alt: "Photographic silver espresso cup on blue linen"
};
var Pg = [{
  ...nh,
  id: "cherry-original",
  filterEnabled: !1
}, {
  ...nh,
  id: "cherry-silkscreen",
  filterEnabled: !0
}, {
  ...Cg,
  id: "silver-espresso",
  filterEnabled: !1
}];
var rh = {
  src: "./assets/designed-stamps/botanic-post.webp",
  thumb: "./assets/designed-stamps/botanic-post-thumb.webp",
  width: 960,
  height: 960,
  alt: "Photographic anthurium with cobalt field, postal lettering and number 03"
};
var Mg = {
  src: "./assets/designed-stamps/tidal-post.webp",
  thumb: "./assets/designed-stamps/tidal-post-thumb.webp",
  width: 960,
  height: 960,
  alt: "Photographic spiral shell with indigo disk and Tidal lettering"
};
var _g = [{
  ...rh,
  id: "botanic-original",
  filterEnabled: !1
}, {
  ...rh,
  id: "botanic-silkscreen",
  filterEnabled: !0
}, {
  ...Mg,
  id: "tidal-original",
  filterEnabled: !1
}];
function cu(e, t, n) {
  return {
    id: e,
    src: `./assets/poster-stamps/${e}.jpg`,
    thumb: `./assets/poster-stamps/${e}-thumb.jpg`,
    width: 960,
    height: 960,
    alt: t,
    filterEnabled: n
  };
}
var Ng = [cu("late-bloom", "Late Bloom botanical art poster", !0), cu("air-letter", "Air Letter graphic swallow poster", !0), cu("nocturne", "Nocturne cat silhouette poster", !1)];
var oh = {
  src: "./assets/generated-paris/au-petit-jour.webp",
  thumb: "./assets/generated-paris/au-petit-jour-thumb.webp",
  width: 640,
  height: 640,
  alt: "Original AI-generated complete Parisian corner cafe in rose pink and sage green — R39"
};
var Lg = [{
  ...oh,
  id: "paris-original",
  filterEnabled: !1
}, {
  ...oh,
  id: "paris-single-ink",
  filterEnabled: !0
}];
var du = [...Lg, ...Ng, ..._g, ...Pg, ...Eg];
var ih = {
  src: "./assets/approved-cover-r46/record-player-crayon-neutral-v2.webp",
  thumb: "./assets/approved-cover-r46/record-player-crayon-neutral-v2.webp",
  width: 1254,
  height: 1254,
  alt: "Crayon drawing of a pink record player, black vinyl, white coffee mug and silver headphones on a deep green desk against a neutral white wall"
};
var pu = [{
  ...ih,
  id: "neutral-crayon-original",
  filterEnabled: !1
}, {
  ...ih,
  id: "neutral-crayon-mono",
  filterEnabled: !0
}];
var lh = "cover-centre-wave-cut-v2";
function Ig(e, t, n, r) {
  if (![e, t, n, r].every(i => Number.isFinite(i) && i > 0)) throw new RangeError("Invalid image dimensions");
  let o = Math.max(n / e, r / t);
  return {
    x: (n - e * o) / 2,
    y: (r - t * o) / 2,
    width: e * o,
    height: t * o,
    scale: o,
    padding: 0
  };
}
function cl(e, t) {
  let n = document.createElement("canvas");
  n.width = 640;
  n.height = Math.round(640 * t.height / t.width);
  let r = n.getContext("2d");
  let o = Ig(e.naturalWidth || e.width, e.naturalHeight || e.height, n.width, n.height);
  r.drawImage(e, o.x, o.y, o.width, o.height);
  r.globalCompositeOperation = "destination-in";
  r.drawImage(t.mask, 0, 0, n.width, n.height);
  return n.toDataURL("image/png");
}
function ah({
  requestFrame: e,
  cancelFrame: t,
  onFrame: n,
  fps: r = 30
}) {
  let o = null;
  let i = !1;
  let l = !1;
  let a = null;
  let s = -1 / 0;
  let u = 0;
  let h = p => {
    o = null;
    !(!i || l) && (a !== null && (u += Math.min(50, Math.max(0, p - a))), a = p, u - s >= 1000 / r - 0.001 && (s = u, n(u / 1000)), o = e(h));
  };
  return {
    setActive(p) {
      l || i === !!p || (i = !!p, a = null, i ? o = e(h) : o !== null && (t(o), o = null));
    },
    get seconds() {
      return u / 1000;
    },
    dispose() {
      l = !0;
      i = !1;
      o !== null && t(o);
      o = null;
    }
  };
}
function sh(e, {
  hosted: t,
  parent: n,
  origin: r,
  session: o
}) {
  let i = e.data;
  return t && e.source === n && e.origin === r && i?.channel === "playable-host" && i.version === 1 && i.session === o && i.type === "activity" && typeof i.active == "boolean" ? i.active : null;
}
function fu(e) {
  return e * 1.8 + 7;
}
function uh(e, t, n = 28, r = 530 / 528) {
  if (!(e > 0 && t > 20)) return [];
  let o = Math.max(0.02, Math.min(e / 390, t / 270, 1.7));
  return [{
    x: 0.29,
    y: 0.34,
    size: 190,
    tilt: -8,
    z: 1
  }, {
    x: 0.7,
    y: 0.64,
    size: 184,
    tilt: 9,
    z: 2
  }].map((l, a) => {
    let s = n * 0.5 + 7;
    let u = fu(n);
    let h = Math.min(l.size * o, Math.min(e - 2 * s, t - s - 8) / Math.hypot(1, 1 / r) * 0.96);
    let p = Math.sin(a * 2.3);
    let m = Math.max(Math.abs(l.tilt + 2.6 * (-1 - p)), Math.abs(l.tilt + 2.6 * (1 - p))) * Math.PI / 180;
    let v = Math.min((e - 2 * s) / (Math.cos(m) + Math.sin(m) / r), (t - u - 8) / (Math.cos(m) / r + Math.sin(m)));
    let y = Math.max(1, Math.min(h, v));
    let E = y / r;
    let S = l.tilt * Math.PI / 180;
    let f = (y * Math.abs(Math.cos(S)) + E * Math.abs(Math.sin(S))) / 2;
    let c = (y * Math.abs(Math.sin(S)) + E * Math.abs(Math.cos(S))) / 2;
    let d = Math.max(s + f, Math.min(e - s - f, l.x * e));
    let x = Math.max(u + c, Math.min(t - c - 8, l.y * t));
    return {
      width: y,
      height: E,
      x: d,
      y: x,
      tilt: l.tilt,
      z: l.z,
      sourceIndex: a,
      fieldWidth: e,
      fieldHeight: t,
      grid: n
    };
  });
}
function ch(e) {
  let t = e;
  let n = 0;
  let r = () => t.map((o, i) => {
    let l = i * 2.3;
    let a = Math.min(o.fieldWidth / 390, o.fieldHeight / 270, 1.7);
    let s = 2.6 * (Math.sin(n * Math.PI * 2 / (23 + i * 6) + l) - Math.sin(l));
    let u = (o.tilt + s) * Math.PI / 180;
    let h = (Math.abs(Math.cos(u)) * o.width + Math.abs(Math.sin(u)) * o.height) / 2;
    let p = (Math.abs(Math.cos(u)) * o.height + Math.abs(Math.sin(u)) * o.width) / 2;
    let m = o.grid * 0.5 + 7;
    let v = (S, f, c) => {
      let d = (f + c) / 2;
      let x = Math.max(0.1, (c - f) / 2);
      return d + x * Math.tanh((S - d) / x);
    };
    let y = 11 * a * (Math.sin(n * Math.PI * 2 / (29 + i * 8) + l) - Math.sin(l));
    let E = 8 * a * (Math.sin(n * Math.PI * 2 / (19 + i * 7) + l * 0.7) - Math.sin(l * 0.7));
    return {
      x: v(o.x + y, m + h, o.fieldWidth - m - h) - o.x,
      y: v(o.y + E, fu(o.grid) + p, (o.motionBottom ?? o.fieldHeight) - p) - o.y,
      angle: s,
      phase: "float"
    };
  });
  return {
    advanceTo(o) {
      n = o;
      return r();
    },
    snapshot: r,
    resize(o) {
      t = o;
      return r();
    },
    get seconds() {
      return n;
    }
  };
}
var Tg = 59 / 1024;
var zg = 8;
var dl = new Map();
function StampImage({
  src: e,
  sourceRect: t,
  alt: n,
  eager: r,
  enabled: o,
  aperture: i
}) {
  let [l, a] = React.useState(null);
  React.useEffect(() => {
    let s = !0;
    let u = e + ":" + JSON.stringify(t) + ":" + i.width + "x" + i.height + ":" + (o ? mn : bt);
    dl.has(u) || dl.set(u, Ft(e).then(async h => {
      let p = h;
      if (t) {
        let {
          x: v,
          y,
          width: E,
          height: S
        } = t;
        p = document.createElement("canvas");
        p.width = E;
        p.height = S;
        p.getContext("2d").drawImage(h, v, y, E, S, 0, 0, E, S);
      }
      let m = cl(p, i);
      return o ? au(await Ft(m)) : m;
    }));
    dl.get(u).then(h => {
      s && a(h);
    }).catch(() => {
      dl.delete(u);
    });
    return () => {
      s = !1;
    };
  }, [e, t, o, i]);
  return <img src={l || void 0} alt={n} data-filter={o ? mn : bt} style={{
    visibility: l ? "visible" : "hidden",
    left: 0,
    top: 0,
    width: "100%",
    height: "100%",
    filter: "none"
  }} width={"640"} height={"640"} decoding={"async"} loading={r ? "eager" : "lazy"} />;
}
function FloatingStamps({
  activity: e,
  cutter: t,
  standby: n = !1
}) {
  let r = React.useRef(null);
  let o = React.useRef([]);
  React.useLayoutEffect(() => {
    let i = r.current;
    let l = i.closest(".app");
    let a = l.querySelector(".stamp-machine");
    let s = matchMedia("(prefers-reduced-motion: reduce)");
    let u = new URLSearchParams(location.search);
    let h = u.get("psession");
    let p = {
      hosted: parent !== window && u.get("phost") === "1" && !!h,
      parent,
      origin: location.origin,
      session: h
    };
    let m = [];
    let v = null;
    let y = !1;
    let E = !0;
    let S = !0;
    let f = e.current;
    let c = H => {
      if (s.matches && i.dataset.motion === "running") {
        x();
        return;
      }
      let De = v?.advanceTo(H) || [];
      m.forEach((Pe, bn) => {
        let xt = o.current[bn];
        if (!xt) return;
        let Je = s.matches ? {
          x: 0,
          y: 0,
          angle: 0
        } : De[bn] || {
          x: 0,
          y: 0,
          angle: 0
        };
        xt.dataset.flow !== Je.phase && (xt.dataset.flow = Je.phase || "static");
        xt.style.transform = `translate3d(${Pe.x - Pe.width / 2 + Je.x}px,${Pe.y - Pe.height / 2 + Je.y}px,0) rotate(${Pe.tilt + Je.angle}deg)`;
      });
    };
    let d = ah({
      requestFrame: requestAnimationFrame,
      cancelFrame: cancelAnimationFrame,
      onFrame: c
    });
    let x = () => {
      let H = y && !document.hidden && S && (n || f) && E && !s.matches;
      i.dataset.motion = s.matches ? "reduced" : y ? H ? "running" : "paused" : "loading";
      d.setActive(H);
      s.matches && c(0);
    };
    let P = () => {
      let H = i.getBoundingClientRect();
      let De = a.getBoundingClientRect();
      let Pe = Math.max(0, De.top - H.top - 14);
      i.style.height = Pe + "px";
      let bn = Number.parseFloat(getComputedStyle(l).backgroundSize) || 28;
      let xt = a.querySelector(".standby-caption")?.getBoundingClientRect();
      let Je = De.top - H.top + De.height * Tg - zg;
      let Oe = xt ? Math.min(Je, xt.top - H.top - 8) : Je;
      let Fn = uh(H.width, Math.min(Pe, Oe), bn, t.width / t.height).map(Me => ({
        ...Me,
        motionBottom: Oe
      }));
      Fn.length && (m = Fn, v ? v.resize(m) : v = ch(m), o.current.forEach((Me, So) => {
        if (!Me) return;
        let de = m[So];
        Me.hidden = !de;
        de && (Me.style.width = de.width + "px", Me.style.height = de.height + "px", Me.style.zIndex = de.z);
      }), c(d.seconds));
    };
    let k = new ResizeObserver(P);
    k.observe(l);
    k.observe(a);
    let M = new IntersectionObserver(([H]) => {
      E = H.isIntersecting;
      x();
    });
    M.observe(i);
    let N = () => {
      S = !1;
      x();
    };
    let O = () => {
      S = !0;
      P();
      x();
    };
    let z = H => {
      let De = sh(H, p);
      De !== null && (f = De, x());
    };
    let X = () => {
      c(d.seconds);
      x();
    };
    let Be = () => {
      y = [...i.querySelectorAll("img")].every(H => H.complete && H.naturalWidth > 0);
      x();
    };
    i.addEventListener("load", Be, !0);
    i.addEventListener("error", Be, !0);
    document.addEventListener("visibilitychange", x);
    window.addEventListener("pagehide", N);
    window.addEventListener("pageshow", O);
    window.addEventListener("message", z);
    s.addEventListener("change", X);
    P();
    Be();
    return () => {
      d.dispose();
      k.disconnect();
      M.disconnect();
      i.removeEventListener("load", Be, !0);
      i.removeEventListener("error", Be, !0);
      document.removeEventListener("visibilitychange", x);
      window.removeEventListener("pagehide", N);
      window.removeEventListener("pageshow", O);
      window.removeEventListener("message", z);
      s.removeEventListener("change", X);
    };
  }, [e, n, t]);
  return <div ref={r} className={"floating-stamps"} aria-label={`${pu.length} floating photo stamps`}>{pu.map(({
      id: i,
      thumb: l,
      sourceRect: a,
      alt: s,
      filterEnabled: u
    }, h) => <div key={i} ref={p => {
      o.current[h] = p;
    }} className={"floating-stamp"} data-stamp={i}>{<StampImage src={l} sourceRect={a} alt={s} eager={!0} enabled={u} aperture={t} />}</div>)}</div>;
}
var hu = "./assets/shared-machine-r4.webp";
function StampMachine({
  route: e,
  showGuide: t = !1,
  cutter: n,
  holeRef: r,
  onAction: o,
  disabled: i,
  resume: l
}) {
  let a = n ? {
    left: n.left / n.frameWidth * 100 + "%",
    top: n.top / n.frameHeight * 100 + "%",
    width: n.width / n.frameWidth * 100 + "%",
    height: n.height / n.frameHeight * 100 + "%"
  } : {};
  return React.createElement("div", {
    className: "stamp-machine " + (e === "home" ? "at-home" : "as-viewfinder"),
    "data-machine": "shared-machine-r4"
  }, e === "home" && React.createElement("p", {
    className: "standby-caption"
  }, "Open camera to make your stamps"), React.createElement("img", {
    src: hu,
    alt: "Frosted silver stamp camera"
  }), React.createElement("div", {
    className: "machine-aperture",
    ref: r,
    style: a
  }, n?.outlinePath && React.createElement("svg", {
    className: "machine-cut-guide",
    viewBox: `0 0 ${n.width} ${n.height}`,
    preserveAspectRatio: "none",
    "aria-hidden": "true"
  }, React.createElement("path", {
    fill: "#252b2d",
    fillRule: "evenodd",
    d: `M0 0H${n.width}V${n.height}H0Z ${n.outlinePath}`
  }))), React.createElement("button", {
    className: "machine-shutter",
    disabled: i,
    "aria-label": e === "home" ? "Open Camera" : e === "crop" ? "Confirm Crop" : l ? "Resume Camera" : "Take Photo",
    onClick: o
  }, t && React.createElement("span", {
    className: "shutter-guide",
    "aria-hidden": "true"
  }, React.createElement("span", {
    className: "tap-ring"
  }), React.createElement("svg", {
    className: "tap-hand",
    viewBox: "0 0 32 40",
    "aria-hidden": "true"
  }, React.createElement("path", {
    d: "M11 21V6c0-5 6-5 6 0v11c2-4 5-3 6 0 4-1 6 2 6 6v7c0 5-3 8-8 8h-3c-4 0-6-2-8-5L3 23c-2-4 2-7 5-4l3 2Z",
    fill: "white",
    stroke: "#252c27",
    strokeWidth: "2"
  })))));
}
function ph(e) {
  let t = 0;
  let n = null;
  return {
    begin(r) {
      if (n) throw new Error("A stamp is already falling");
      n = {
        ticket: ++t,
        item: r,
        state: "falling"
      };
      return n.ticket;
    },
    land(r) {
      let o = n;
      return !o || o.ticket !== r ? Promise.resolve(null) : (o.promise || (o.state = "committing", o.promise = Promise.resolve().then(() => e(o.item)).finally(() => {
        n === o && (n = null);
      })), o.promise);
    },
    cancel() {
      n?.state === "falling" && (n = null);
    },
    get phase() {
      return n?.state || "idle";
    }
  };
}
async function fh(e, {
  decode: t,
  prepareFrame: n = () => {},
  createURL: r,
  revokeURL: o,
  isCurrent: i = () => !0
}) {
  if (!e?.type?.startsWith("image/")) throw new Error("Please choose an image file.");
  let l = r(e);
  let a = !1;
  let s = () => {
    a || (a = !0, o(l));
  };
  try {
    await Promise.all([t(l), n()]);
    return i() ? {
      url: l,
      release: s
    } : (s(), null);
  } catch (u) {
    throw s(), u;
  }
}
async function hh(e, t, n) {
  return e ? (await n(e)) ? e.id === t.id ? e : t : null : t;
}
function mh(e) {
  let t = new Map();
  for (let n of e) for (let r of n) t.has(r.id) || t.set(r.id, r);
  return [...t.values()].sort((n, r) => n.createdAt - r.createdAt);
}
var fallbackNickname = "Player";
function Dg(e) {
  if (typeof e != "string") return "";
  let t = e.replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu, "").trim().normalize("NFC");
  return (typeof Intl.Segmenter == "function" ? [...new Intl.Segmenter(void 0, {
    granularity: "grapheme"
  }).segment(t)].map(r => r.segment) : Array.from(t)).slice(0, 48).join("");
}
function gh(e, t = window) {
  let previous = t.PlayableProfile;
  let bridge = t.PlayableCurrentUser;
  let identity = {
    nickname: fallbackNickname,
    avatarUrl: bridge.DEFAULT_AVATAR
  };
  let pending = Promise.resolve();
  let generation = 0;
  let request = null;
  const getProfile = () => ({
    ...identity
  });
  function apply(value) {
    identity = {
      nickname: Dg(value.nickname) || fallbackNickname,
      avatarUrl: value.avatarUrl
    };
    yr.clear();
    e(identity.nickname, {
      ...identity
    });
  }
  function setProfile(value) {
    const current = ++generation;
    request?.abort();
    request = new AbortController();
    pending = bridge.resolveProfile(value, fallbackNickname, request.signal).then(p => {
      if (current === generation) apply(p);
    }).catch(() => {});
    return getProfile();
  }
  const native = bridge.connect(p => {
    generation++;
    request?.abort();
    apply(p);
  }, {
    defaultName: fallbackNickname
  });
  const api = Object.freeze({
    setProfile,
    getProfile,
    async ready() {
      await native.ready();
      await pending;
    },
    refresh: native.refresh
  });
  t.PlayableProfile = api;
  const receive = event => {
    if (t.parent !== t && event.source === t.parent && event.origin === t.location.origin && event.origin !== "null" && event.data?.type === "playable:profile" && event.data.version === 1) setProfile(event.data.profile);
  };
  t.addEventListener("message", receive);
  if (t.__PLAYABLE_PROFILE__) setProfile(t.__PLAYABLE_PROFILE__);
  if (t.parent !== t && t.location.origin !== "null") t.parent.postMessage({
    type: "playable:profile-ready",
    version: 1,
    gameId: "03"
  }, t.location.origin);
  return () => {
    generation++;
    request?.abort();
    native.dispose();
    yr.clear();
    t.removeEventListener("message", receive);
    if (t.PlayableProfile === api) {
      if (previous) t.PlayableProfile = previous;else delete t.PlayableProfile;
    }
  };
}
function CameraInkPreview({
  source: e,
  ready: t,
  pose: n,
  activity: r,
  enabled: o = !0
}) {
  let i = React.useRef(null);
  React.useLayoutEffect(() => {
    let l = i.current;
    let a = l.getContext("2d", {
      willReadFrequently: !0
    });
    let s;
    let u = -1 / 0;
    let h = !0;
    let p = new ResizeObserver(() => {
      h = !0;
    });
    p.observe(l);
    let m = v => {
      s = requestAnimationFrame(m);
      let y = e();
      let E = !!y?.videoWidth;
      if (!t || !y || document.hidden || !r.current || !h && !E || v - u < 100) return;
      let S = y.videoWidth || y.naturalWidth;
      let f = y.videoHeight || y.naturalHeight;
      let c = l.getBoundingClientRect();
      if (!S || !f || !c.width || !c.height) return;
      let d = Math.min(1.5, 640 / c.width);
      let x = Math.round(c.width * d);
      let P = Math.round(c.height * d);
      (l.width !== x || l.height !== P) && (l.width = x, l.height = P);
      let k = xo({
        sourceWidth: S,
        sourceHeight: f,
        viewWidth: c.width,
        viewHeight: c.height,
        zoom: n.zoom,
        offsetX: n.x,
        offsetY: n.y
      });
      if (a.drawImage(y, k.left * d, k.top * d, k.width * d, k.height * d), o) {
        let M = a.getImageData(0, 0, x, P);
        ll(M.data, void 0, x);
        a.putImageData(M, 0, 0);
      }
      l.dataset.ready = "true";
      u = v;
      h = !1;
    };
    s = requestAnimationFrame(m);
    return () => {
      cancelAnimationFrame(s);
      p.disconnect();
    };
  }, [t, n, e, r, o]);
  return <canvas ref={i} className={"ink-preview"} style={{
    visibility: t ? "visible" : "hidden"
  }} aria-hidden={"true"} />;
}
var defaultAvatarImage = "./assets/img_user_avatar_default_3x.png";
function vh() {
  return gu(defaultAvatarImage);
}
var yr = new Map();
function gu(e) {
  if (!e) return Promise.resolve(null);
  if (yr.has(e)) return yr.get(e);
  let t = new Promise(n => {
    let r = new Image();
    let o = !1;
    let i = a => {
      o || (o = !0, clearTimeout(l), r.onload = r.onerror = null, n(a));
    };
    let l = setTimeout(() => i(null), 6000);
    r.crossOrigin = "anonymous";
    r.referrerPolicy = "no-referrer";
    r.onerror = () => i(null);
    r.onload = () => {
      try {
        let a = document.createElement("canvas");
        a.width = a.height = 128;
        let s = a.getContext("2d");
        let u = Math.min(r.naturalWidth, r.naturalHeight);
        if (!u) {
          i(null);
          return;
        }
        s.drawImage(r, (r.naturalWidth - u) / 2, (r.naturalHeight - u) / 2, u, u, 0, 0, 128, 128);
        s.getImageData(0, 0, 1, 1);
        i(a);
      } catch {
        i(null);
      }
    };
    r.src = e;
  });
  yr.set(e, t);
  yr.size > 8 && yr.delete(yr.keys().next().value);
  return t;
}
var Ze = new URLSearchParams(location.search);
var hl = ["localhost", "127.0.0.1"].includes(location.hostname) && Ze.has("qa");
var vu = hl ? Ze.get("qa") : null;
var wh = (Ze.get("qaRun") || "default").replace(/[^a-z0-9_-]/gi, "").slice(0, 40);
var fl = "playable-candidate:03:1023-p0-r39:" + (hl ? "qa:" + wh + ":" : "");
function yh() {
  return {
    zoom: 1,
    x: 0,
    y: 0
  };
}
function Fg() {
  let e = new Date();
  return `${e.getFullYear()}-${String(e.getMonth() + 1).padStart(2, "0")}-${String(e.getDate()).padStart(2, "0")}`;
}
function App() {
  let [e, t] = React.useState(null);
  let [n, r] = React.useState("");
  let o = React.useRef(!1);
  let i = React.useRef(null);
  let l = React.useRef(null);
  let a = React.useRef(null);
  let s = React.useRef(null);
  let u = React.useRef(null);
  let h = React.useRef(null);
  let [p, m] = React.useState(1);
  let [v, y] = React.useState({
    top: 20,
    height: 400,
    width: "100%",
    toolsTop: 456,
    toolsLeft: 0,
    toolsWidth: "100%",
    anotherTop: 510
  });
  let E = !(parent !== window && Ze.get("phost") === "1" && Ze.get("psession"));
  let [screen, setScreen] = React.useState("home");
  let [c, d] = React.useState(!1);
  let [message, setMessage] = React.useState("");
  let [busy, setBusy] = React.useState(!1);
  let [N, O] = React.useState(null);
  let [z, X] = React.useState(!1);
  let Be = React.useRef(Promise.resolve());
  let H = React.useRef(0);
  let De = React.useRef(null);
  let [Pe, bn] = React.useState(null);
  let [xt, Je] = React.useState(null);
  let [stampPreview, setStampPreview] = React.useState(null);
  let [collectedStamps, setCollectedStamps] = React.useState([]);
  let [de, Eo] = React.useState(!1);
  let [wt, ml] = React.useState(!1);
  let [Co, gl] = React.useState(null);
  let [vl, yu] = React.useState(yh);
  let [Po, xu] = React.useState(null);
  let [kt, yl] = React.useState({
    words: "",
    postcardColor: "auto"
  });
  let [xl, wu] = React.useState(null);
  let [nickname, setNickname] = React.useState(fallbackNickname);
  let Mo = React.useRef(fallbackNickname);
  let [_o, Sh] = React.useState("");
  let ku = React.useRef("");
  let [xr, Su] = React.useState("unavailable");
  let [Eu, Eh] = React.useState("unavailable");
  let [monochrome, setMonochrome] = React.useState(!1);
  let [Ch, Sl] = React.useState(!1);
  let Cu = React.useRef(!1);
  let No = () => {
    Cu.current = !0;
    Sl(!1);
  };
  React.useEffect(() => {
    if (screen !== "camera" || !c || busy || Cu.current) {
      Sl(!1);
      return;
    }
    let g = setTimeout(() => Sl(!0), 350);
    let C = setTimeout(No, 7000);
    return () => {
      clearTimeout(g);
      clearTimeout(C);
    };
  }, [screen, c, busy]);
  let Pu = monochrome ? mn : bt;
  let jt = React.useRef(screen);
  jt.current = screen;
  let El = React.useRef(!0);
  let Mu = React.useRef(wt);
  Mu.current = wt;
  let re = React.useRef(!0);
  let dt = React.useRef(0);
  let F = React.useRef(!1);
  let Cl = React.useRef(null);
  let Pl = React.useRef(0);
  let _u = React.useRef(!1);
  let Nu = React.useRef(null);
  let jn = React.useRef(null);
  let Lu = React.useRef(null);
  let Rn = React.useRef(null);
  let kr = React.useRef(null);
  let Iu = React.useRef(null);
  let St = React.useRef(vl);
  let Rt = React.useRef(new Map());
  let Sr = React.useRef(null);
  let J = React.useRef(null);
  let Lo = React.useRef(null);
  let Ml = React.useRef(null);
  let _l = React.useRef(null);
  let Nl = React.useRef(null);
  let Ut = React.useRef(null);
  let Io = React.useRef(null);
  let gn = React.useRef(null);
  let Tu = React.useRef(new Set());
  let Wt = React.useRef(!1);
  let zu = React.useRef(null);
  let vn = React.useRef(null);
  let Au = React.useRef({
    SAMPLE_PHOTO_2: "./assets/user-sample-coast.webp"
  });
  let Du = React.useRef(collectedStamps);
  Du.current = collectedStamps;
  St.current = vl;
  gn.current || (gn.current = Ff({
    namespace: fl,
    readLegacy: () => ({
      key: "candidate-only",
      raw: null
    })
  }));
  let downloadNoticeTimer = React.useRef(null);
  React.useEffect(() => () => clearTimeout(downloadNoticeTimer.current), []);
  let ee = g => {
    clearTimeout(downloadNoticeTimer.current);
    re.current && setMessage(g);
    if (g === "Download failed.") downloadNoticeTimer.current = setTimeout(() => {
      re.current && setMessage(v => v === "Download failed." ? "" : v);
    }, 2400);
  };
  let Ll = () => {
    Tu.current.forEach(g => URL.revokeObjectURL(g));
    Tu.current.clear();
  };
  let To = () => {
    dt.current++;
    Rn.current?.getTracks().forEach(g => g.stop());
    Rn.current = null;
    jn.current && (jn.current.srcObject = null);
    d(!1);
  };
  let zo = g => {
    jt.current = g;
    setScreen(g);
    setMessage("");
  };
  let Ao = () => (Io.current || (Io.current = (async () => {
    let g = await Ft(hu);
    let C = document.createElement("canvas");
    C.width = g.width;
    C.height = g.height;
    let L = C.getContext("2d");
    L.drawImage(g, 0, 0);
    let T = Of(L.getImageData(0, 0, C.width, C.height));
    let A = document.createElement("canvas");
    A.width = T.width;
    A.height = T.height;
    let te = ol(T.width, T.height);
    let ae = A.getContext("2d");
    ae.fillStyle = "#000";
    ae.fill(new Path2D(te.path));
    let be = {
      ...T,
      outlinePath: te.path,
      frameWidth: C.width,
      frameHeight: C.height,
      mask: A,
      maskURL: A.toDataURL()
    };
    re.current && bn(be);
    return be;
  })().catch(g => {
    throw Io.current = null, g;
  })), Io.current);
  let Il = (g, C = null, L = "save") => {
    re.current && O(T => T?.id === C?.id && T?.code === (g?.name || "Error") && T?.action === L ? T : {
      id: C?.id,
      code: g?.name || "Error",
      action: L,
      text: jf(g, L)
    });
  };
  let pt = g => {
    if (!g || !re.current) return Promise.resolve(!1);
    let C = ++H.current;
    let L = async () => {
      if (!re.current) return !1;
      try {
        Cl.current && (await Cl.current);
        _u.current || (await De.current());
        await gn.current.add(g);
        re.current && (setCollectedStamps(A => [...A.filter(te => te.id !== g.id), g].sort((te, ae) => te.createdAt - ae.createdAt)), C === H.current && O(null));
        return !0;
      } catch (A) {
        C === H.current && Il(A, g);
        return !1;
      }
    };
    let T = Be.current.then(L, L);
    Be.current = T;
    return T;
  };
  vn.current || (vn.current = ph(pt));
  let et = () => J.current ? {
    ...J.current,
    baseDataURL: xt,
    dataURL: stampPreview,
    filterId: Pu,
    filterEnabled: monochrome,
    nickname: Mo.current
  } : null;
  let Ou = async () => {
    if (!(F.current || z)) {
      F.current = !0;
      X(!0);
      try {
        J.current ? await pt(et()) : (await De.current(), O(null));
      } catch (g) {
        Il(g, null, "load");
      } finally {
        F.current = !1;
        re.current && X(!1);
      }
    }
  };
  React.useEffect(() => {
    if (!N) return;
    let g = C => {
      C.preventDefault();
      C.returnValue = "";
    };
    window.addEventListener("beforeunload", g);
    return () => window.removeEventListener("beforeunload", g);
  }, [N]);
  React.useEffect(() => gh((g, C) => {
    let L = C?.avatarUrl || "";
    g === Mo.current && L === ku.current || (Mo.current = g, ku.current = L, Mu.current && (Ut.current = null, setBusy(!0)), setNickname(g), Sh(L), J.current && (J.current = {
      ...J.current,
      nickname: g
    }));
  }), []);
  React.useEffect(() => {
    re.current = !0;
    fetch("./game.config.json").then(g => g.json()).then(g => {
      for (let C of [...(g.tweaks || []), ...(g.images || [])]) Au.current[C.id] = C.value ?? C.path;
    }).catch(() => {});
    try {
      let g = JSON.parse(localStorage.getItem(fl + "profile") || "{}");
      yl({
        words: "",
        postcardColor: /^#[0-9a-f]{6}$/i.test(g.postcardColor || "") ? g.postcardColor : "auto"
      });
    } catch {}
    Ao().catch(() => ee("The stamp frame could not load. Reload to try again."));
    De.current = async () => {
      let g = await gn.current.load();
      if (!g.length) {
        let L = ["1023-p0-r36", "1023-p0-r35", "1023-p0-r34", "1023-p0-r33", "1023-p0-r32", "1023-p0-r31", "1023-p0-r30", "1023-p0-r29", "1022-p0-r28", "1022-p0-r27", "1022-p0-r26", "1023-p0-r25", "1022-p0-r24", "1022-p0-r23", "1022-p0-r22", "1022-p0-r21", "1023-p0-r20", "1023-p0-r19", "1023-p0-r18", "1022-p0-r17", "1022-p0-r16", "1022-p0-r15", "1022-p0-r14", "1022-p0-r13", "1022-p0-r12", "1022-p0-r11", "1022-p0-r10", "1022-p0-r9", "1022-p0-r8", "1022-p0-r7", "1022-p0-r6", "1022-p0-r5", "1022-p0-r4", "1022-p0-r3", "1021-p0-r2", "1021-p0"];
        let T = [];
        for (let A of L) T.push(await Rf({
          namespace: "playable-candidate:03:" + A + ":" + (hl ? "qa:" + wh + ":" : "")
        }));
        g = mh(T);
        g.length && (await gn.current.importIfEmpty(g.map(A => ({
          ...A,
          originalDataURL: A.originalDataURL || A.dataURL
        })), L.join(",")), g = await gn.current.load());
      }
      let C = await Promise.all(g.map(qf));
      re.current && (setCollectedStamps(C), _u.current = !0);
    };
    Cl.current = De.current().catch(g => Il(g, null, "load"));
    return () => {
      re.current = !1;
      dt.current++;
      vn.current.cancel();
      Rn.current?.getTracks().forEach(g => g.stop());
      gn.current.close();
      Ll();
    };
  }, []);
  React.useEffect(() => {
    let g = Ze.get("psession");
    let C = parent !== window && Ze.get("phost") === "1" && !!g;
    let L = (oe, $ = {}) => {
      C && parent.postMessage({
        channel: "playable-host",
        version: 1,
        session: g,
        type: oe,
        ...$
      }, location.origin);
    };
    let T = () => {
      jt.current === "camera" && (To(), Wt.current = !0, ee("Camera paused. Tap the shutter to resume."));
    };
    let A = () => {
      document.hidden && T();
    };
    let te = !1;
    let ae = oe => {
      let $ = oe.data;
      !C || oe.source !== parent || oe.origin !== location.origin || $?.channel !== "playable-host" || $.version !== 1 || $.session !== g || ($.type === "init" && L("ready", {
        capabilities: ["activity-v1"]
      }), $.type === "start" && (te || (te = !0, jt.current === "home" && Er()), L("started")), $.type === "activity" && typeof $.active == "boolean" && (El.current = $.active, $.active || T()));
    };
    let be = () => {
      T();
      vn.current.cancel();
    };
    document.addEventListener("visibilitychange", A);
    window.addEventListener("pagehide", be);
    window.addEventListener("message", ae);
    L("ready", {
      capabilities: ["activity-v1"]
    });
    return () => {
      document.removeEventListener("visibilitychange", A);
      window.removeEventListener("pagehide", be);
      window.removeEventListener("message", ae);
    };
  }, []);
  let Er = async () => {
    To();
    Ll();
    let g = ++dt.current;
    if (yu(yh()), Rt.current.clear(), Sr.current = null, xu(null), ml(!1), Eo(!1), setBusy(!1), F.current = !1, Wt.current = !1, zo("camera"), vu === "camera") {
      requestAnimationFrame(() => {
        g === dt.current && jt.current === "camera" && xu(du.some(C => C.id === Ze.get("fixture")) ? du.find(C => C.id === Ze.get("fixture")).src : Ze.get("fixture") === "coast" ? Au.current.SAMPLE_PHOTO_2 : ["portrait", "landscape", "square", "tall", "wide"].includes(Ze.get("fixture")) ? "/runs/2026-10-22-03-p0-r5/fixtures/" + Ze.get("fixture") + ".svg" : "./assets/qa-camera.png");
      });
      return;
    }
    if (vu === "denied") {
      ee("Camera unavailable. Upload a photo instead.");
      Wt.current = !0;
      return;
    }
    ee("Waiting for camera permission…");
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Unavailable");
      let C = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "environment"
        },
        audio: !1
      });
      if (!re.current || g !== dt.current || jt.current !== "camera") {
        C.getTracks().forEach(L => L.stop());
        return;
      }
      Rn.current = C;
      jn.current.srcObject = C;
      await jn.current.play();
      g === dt.current && jt.current === "camera" && (d(!0), ee(""));
    } catch {
      g === dt.current && (Rn.current?.getTracks().forEach(C => C.stop()), Rn.current = null, Wt.current = !0, d(!1), ee("Camera unavailable. Upload a photo instead."));
    }
  };
  let Do = () => Po ? Lu.current : jn.current;
  let bu = () => {
    let g = Do();
    let C = kr.current?.getBoundingClientRect();
    return {
      sourceWidth: g?.videoWidth || g?.naturalWidth || 0,
      sourceHeight: g?.videoHeight || g?.naturalHeight || 0,
      viewWidth: C?.width || 0,
      viewHeight: C?.height || 0
    };
  };
  let Ph = () => {
    let g = kr.current?.getBoundingClientRect();
    let C = Iu.current?.getBoundingClientRect();
    return g && C ? {
      left: C.left - g.left,
      top: C.top - g.top,
      width: C.width,
      height: C.height
    } : null;
  };
  let Fu = (g = St.current) => {
    let C = xo({
      ...bu(),
      zoom: g.zoom,
      offsetX: g.x,
      offsetY: g.y
    });
    return Af(Do(), C) ? {
      zoom: C.zoom,
      x: C.offsetX,
      y: C.offsetY
    } : g;
  };
  let Cr = g => {
    let C = Fu(g);
    St.current = C;
    yu(C);
  };
  let ju = () => {
    let g = [...Rt.current.values()];
    let C = g[0];
    let L = g[1] || C;
    return {
      x: (C.x + L.x) / 2,
      y: (C.y + L.y) / 2,
      d: g.length > 1 ? Math.hypot(C.x - L.x, C.y - L.y) : 0
    };
  };
  let Ru = () => {
    Sr.current = Rt.current.size ? {
      ...ju(),
      pose: St.current
    } : null;
  };
  let Tl = g => {
    Rt.current.delete(g.pointerId);
    Ru();
  };
  let Mh = g => {
    if (!Rt.current.has(g.pointerId) || !Sr.current) return;
    Rt.current.set(g.pointerId, {
      x: g.clientX,
      y: g.clientY
    });
    let C = ju();
    let L = Sr.current;
    let T = 3;
    let A = Math.min(T, Math.max(1, L.d ? L.pose.zoom * C.d / L.d : L.pose.zoom));
    Cr({
      zoom: A,
      x: L.pose.x + C.x - L.x,
      y: L.pose.y + C.y - L.y
    });
  };
  React.useLayoutEffect(() => {
    if (screen !== "camera" || !kr.current) return;
    let g = () => {
      Rt.current.clear();
      Sr.current = null;
      Cr(St.current);
    };
    let C = new ResizeObserver(g);
    C.observe(kr.current);
    g();
    return () => C.disconnect();
  }, [screen, c, Pe, Po]);
  let _h = (g, C, L) => {
    let T = document.createElement("canvas");
    T.width = 640;
    T.height = Math.round(640 * L.height / L.width);
    let A = T.getContext("2d");
    A.drawImage(g, C.sx, C.sy, C.sw, C.sh, 0, 0, T.width, T.height);
    A.globalCompositeOperation = "destination-in";
    A.drawImage(L.mask, 0, 0, T.width, T.height);
    return T.toDataURL("image/png");
  };
  let Uu = async (g, C = {}) => {
    let L = g;
    setMonochrome(!1);
    To();
    Je(g);
    setStampPreview(L);
    J.current = {
      id: crypto.randomUUID(),
      createdAt: Date.now(),
      date: Fg(),
      dataURL: L,
      baseDataURL: g,
      originalDataURL: g,
      originalFilterId: "original",
      filterId: bt,
      filterEnabled: !1,
      words: "",
      nickname: Mo.current,
      postcardColor: kt.postcardColor,
      caption: "",
      ...C
    };
    Ll();
    zo("review");
  };
  let Nh = async () => {
    if (No(), !F.current) {
      if (Wt.current && !c && screen === "camera") {
        Er();
        return;
      }
      if (c) {
        F.current = !0;
        setBusy(!0);
        try {
          let g = await Ao();
          let C = Fu(St.current);
          let L = Df({
            ...bu(),
            zoom: C.zoom,
            offsetX: C.x,
            offsetY: C.y,
            aperture: Ph()
          });
          if (!L) throw new Error("not ready");
          await Uu(_h(Do(), L, g));
        } catch {
          ee("Could not make the stamp. Please try again.");
        } finally {
          F.current = !1;
          setBusy(!1);
        }
      }
    }
  };
  let Lh = async g => {
    if (!g || F.current) return;
    if (No(), !g.type.startsWith("image/")) {
      ee("Please choose an image file.");
      return;
    }
    F.current = !0;
    setBusy(!0);
    let C = jt.current;
    C === "camera" && To();
    let L = ++dt.current;
    ee("Opening photo…");
    try {
      let T = await fh(g, {
        decode: Ft,
        prepareFrame: Ao,
        createURL: A => URL.createObjectURL(A),
        revokeURL: A => URL.revokeObjectURL(A),
        isCurrent: () => L === dt.current && re.current
      });
      if (!T) return;
      try {
        let [A, te] = await Promise.all([Ft(T.url), Ao()]);
        if (L !== dt.current || !re.current) return;
        await Uu(cl(A, te), {
          fitRule: lh,
          sourceWidth: A.naturalWidth,
          sourceHeight: A.naturalHeight
        });
      } finally {
        T.release();
      }
    } catch {
      ee("This photo could not be opened. Choose another image.");
      C === "camera" && (Wt.current = !0);
    } finally {
      F.current = !1;
      setBusy(!1);
    }
  };
  let Ih = () => {
    if (F.current || busy || !stampPreview) return;
    F.current = !0;
    let g = Math.max(0, ...Du.current.map((L, T) => L.sequence || T + 1)) + 1;
    let C = {
      ...et(),
      sequence: g
    };
    J.current = C;
    zu.current = vn.current.begin(C);
    zo("result");
    Eo(!0);
  };
  let Wu = async () => {
    await vn.current.land(zu.current);
    re.current && (Eo(!1), F.current = !1);
  };
  React.useLayoutEffect(() => {
    if (!de || !Lo.current || !Ml.current || !Nl.current) return;
    _l.current.scrollLeft = _l.current.scrollWidth;
    let g = Ml.current.getBoundingClientRect();
    let C = Nl.current.getBoundingClientRect();
    let L = Lo.current.parentElement.getBoundingClientRect();
    let T = Math.min((C.height - 8) / g.height, (C.width - 6) / g.width);
    let A = C.top - L.top + 4;
    let te = g.top - L.top;
    let ae = g.left - L.left;
    let be = C.left - L.left + C.width / 2 - g.width / 2;
    let oe = {
      y: te,
      vy: 0,
      angle: -4,
      spin: 18,
      bounces: 0
    };
    let $;
    let Ht = performance.now();
    let tt = !1;
    let Bt = Lo.current;
    Bt.style.width = g.width + "px";
    let Vt = $t => {
      oe = th(oe, ($t - Ht) / 1000, A);
      Ht = $t;
      let Pr = Math.max(0, Math.min(1, (oe.y - te) / Math.max(1, A - te)));
      if (Bt.style.left = ae + (be - ae) * Pr + "px", Bt.style.transform = `translateY(${oe.y}px) rotate(${oe.angle}deg) scale(${1 - Pr * (1 - T)})`, oe.resting) {
        tt = !0;
        Wu();
        return;
      }
      $ = requestAnimationFrame(Vt);
    };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      Wu();
      return;
    }
    $ = requestAnimationFrame(Vt);
    return () => {
      cancelAnimationFrame($);
      tt || vn.current.cancel();
    };
  }, [de]);
  let Hu = (g, C) => {
    try {
      if (typeof g !== "string" || !g.startsWith("data:image/png")) throw Error("Invalid PNG");
      let L = document.createElement("a");
      L.href = g;
      L.download = C + ".png";
      document.getElementById("root").append(L);
      try {
        L.click();
      } finally {
        L.remove();
      }
      ee("");
      return true;
    } catch {
      ee("Download failed.");
      return false;
    }
  };
  let Th = async () => {
    if (F.current || busy || !stampPreview) return;
    F.current = !0;
    setBusy(!0);
    let g = et();
    Hu(g.dataURL, "photo-stamp-" + g.date);
    await pt(g);
    setBusy(!1);
    F.current = !1;
  };
  let zh = async () => {
    if (F.current || busy) return;
    F.current = !0;
    let g = await pt(et());
    F.current = !1;
    g && Er();
  };
  let Ah = async g => {
    if (!(F.current || busy)) {
      F.current = !0;
      setBusy(!0);
      try {
        let C = await hh(et(), g, pt);
        if (!C || !re.current) return;
        J.current = C;
        setMonochrome(C.filterEnabled !== !1);
        Je(C.baseDataURL || C.dataURL);
        setStampPreview(C.dataURL);
        Eo(!1);
        zo("result");
      } finally {
        F.current = !1;
        re.current && setBusy(!1);
      }
    }
  };
  let Dh = async () => {
    if (F.current || busy || de || !J.current) return;
    let g = et();
    F.current = !0;
    setBusy(!0);
    ee("");
    try {
      let C = await su(g, !monochrome);
      if (!re.current || J.current?.id !== g.id) return;
      J.current = C;
      setMonochrome(C.filterEnabled);
      setStampPreview(C.dataURL);
      Ut.current = null;
      gl(null);
      await pt(C);
    } catch {
      ee("Could not update the filter. Please try again.");
    } finally {
      F.current = !1;
      re.current && setBusy(!1);
    }
  };
  let Oh = async () => {
    if (F.current || busy || !stampPreview) return;
    let g = et();
    J.current = g;
    yl({
      words: wo(g),
      postcardColor: g.postcardColor || "auto"
    });
    r(wo(g));
    t(null);
    wu(null);
    gl(null);
    Ut.current = null;
    ml(!0);
    ee("");
  };
  React.useEffect(() => {
    if (!wt || !stampPreview) return;
    let g = ++Pl.current;
    setBusy(!0);
    Ut.current = null;
    Su(_o ? "loading" : "default");
    let C = {
      date: J.current.date,
      sequence: J.current.sequence || 1,
      ...kt,
      nickname: nickname
    };
    let L = () => re.current && g === Pl.current;
    let T = !_o;
    let A = null;
    let te = gu(_o).then(ae => (T = !0, A = ae, ae));
    Promise.all([Ft(stampPreview), document.fonts.ready, vh(), Kf()]).then(async ([ae,, be]) => {
      if (!L()) return;
      let oe = $f(ae);
      let $ = be ? "default" : "unavailable";
      let Ht = (tt, Bt, Vt) => {
        if (!L()) return;
        let $t = Zf(ae, {
          ...C,
          avatar: tt,
          colors: sl(oe, kt.postcardColor)
        });
        wu(oe);
        Eh(Bt);
        Su(Vt);
        gl($t);
        Ut.current = Jf($t);
        setBusy(!1);
      };
      if (Ht(A || be, A ? "host" : $, T ? A ? "ready" : $ : "loading"), !T) {
        let tt = await te;
        Ht(tt || be, tt ? "host" : $, tt ? "ready" : $);
      }
    }).catch(() => {
      L() && (ee("Could not prepare the postcard. Try again."), setBusy(!1));
    });
  }, [wt, stampPreview, kt, nickname, _o]);
  React.useLayoutEffect(() => {
    if (!wt || !u.current) return;
    u.current.focus();
    let g = u.current;
    let C = () => {
      let T = g.getBoundingClientRect();
      let A = T.width > T.height * 1.5 && T.height <= 420;
      let te = getComputedStyle(g);
      let ae = parseFloat(te.getPropertyValue("--postcard-safe-top")) || 0;
      let be = parseFloat(te.getPropertyValue("--postcard-safe-bottom")) || 0;
      let oe = 74 + ae;
      let $ = 50 + be;
      let Ht = A ? 0 : 128;
      let tt = A ? T.width - 264 : T.width;
      let Bt = Math.max(0.01, Math.min((tt - 12) / 900, (T.height - oe - $ - Ht) / 1060));
      let Vt = 1060 * Bt;
      let $t = oe + Math.max(0, (T.height - oe - $ - Ht - Vt) / 2);
      let Pr = 46;
      let Yu = 16;
      let Xu = A ? T.height - $ - (Pr * 2 + Yu) : $t + Vt + 20;
      m(Bt);
      y({
        top: $t,
        height: Vt,
        width: tt,
        toolsTop: Xu,
        toolsLeft: A ? T.width - 240 : 0,
        toolsWidth: A ? 240 : T.width,
        anotherTop: Xu + Pr + Yu
      });
    };
    let L = new ResizeObserver(C);
    L.observe(g);
    window.addEventListener("resize", C);
    C();
    return () => {
      L.disconnect();
      window.removeEventListener("resize", C);
    };
  }, [wt]);
  let zl = (g, C) => {
    Ut.current = null;
    setBusy(!0);
    let L = {
      ...kt,
      [g]: C
    };
    if (yl(L), J.current = {
      ...J.current,
      ...L
    }, g === "postcardColor") try {
      let T = JSON.parse(localStorage.getItem(fl + "profile") || "{}");
      localStorage.setItem(fl + "profile", JSON.stringify({
        postcardColor: L.postcardColor
      }));
    } catch {}
    (g === "postcardColor" || g === "words") && pt({
      ...et(),
      ...L
    });
  };
  let Al = () => {
    o.current = !1;
    let g = e;
    t(null);
    (g === "words" ? a : l).current?.focus();
  };
  React.useEffect(() => {
    if (!e) return;
    let g = C => {
      i.current?.contains(C.target) || t(null);
    };
    document.addEventListener("pointerdown", g);
    return () => document.removeEventListener("pointerdown", g);
  }, [e]);
  let bh = g => {
    zl("postcardColor", g);
  };
  let Fh = () => t("color");
  let Bu = () => {
    F.current || (Pl.current++, ml(!1), t(null), setBusy(!1), ee(""), pt(et()), requestAnimationFrame(() => h.current?.focus()));
  };
  let Rg = async () => {
    if (!(F.current || busy || !Ut.current)) {
      F.current = !0;
      setBusy(!0);
      try {
        let g = await eh(Ut.current);
        ee(g === "unavailable" ? "File sharing is unavailable here. Save the postcard and attach it in your chat." : "Postcard handed to your sharing app.");
        await pt(et());
      } catch (g) {
        ee(g.name === "AbortError" ? "" : "Sharing could not open. Save the postcard and attach it in your chat.");
      } finally {
        F.current = !1;
        setBusy(!1);
      }
    }
  };
  let jh = async () => {
    busy || F.current || !Co || (Hu(Co, "postage-stamp-" + String(J.current.sequence || 1).padStart(2, "0")), F.current = !0, await pt(et()), F.current = !1);
  };
  let Vu = {
    opacity: 0,
    visibility: c ? "visible" : "hidden"
  };
  let $u = uu(n);
  return <main className={"app " + screen} data-route={screen} data-entry={screen === "home" ? "standby" : "active"} data-dropping={de} data-active-stamp={J.current?.id || ""}>{<input ref={Nu} type={"file"} accept={"image/*"} aria-label={"Upload a photo"} hidden={!0} onChange={g => {
      let C = g.target.files?.[0];
      g.target.value = "";
      Lh(C);
    }} />}{screen === "home" && <section className={"home-layout"}>{Pe && <FloatingStamps activity={El} cutter={Pe} standby={!0} />}</section>}{["home", "camera"].includes(screen) && <StampMachine route={screen} showGuide={screen === "camera" && c && Ch} cutter={Pe} holeRef={Iu} onAction={screen === "home" ? Er : Nh} disabled={busy || !Pe || (screen === "home" ? !E : !c && !Wt.current)} resume={Wt.current && !c} />}{screen === "camera" && <React.Fragment>{<div className={"camera-view"} ref={kr} onPointerDown={g => {
        c && (g.currentTarget.setPointerCapture(g.pointerId), Rt.current.set(g.pointerId, {
          x: g.clientX,
          y: g.clientY
        }), Ru());
      }} onPointerMove={Mh} onPointerUp={Tl} onPointerCancel={Tl} onLostPointerCapture={Tl}>{Po ? <img ref={Lu} src={Po} alt={"Simulated camera test chart"} className={"camera-source"} style={Vu} onLoad={() => {
          Cr(St.current);
          d(!0);
          ee("");
        }} onError={() => ee("The photo could not load. Choose another image.")} /> : <video ref={jn} className={"camera-source"} muted={!0} playsInline={!0} style={Vu} onLoadedMetadata={() => Cr(St.current)} onResize={() => Cr(St.current)} />}{<CameraInkPreview enabled={!1} source={Do} ready={c} pose={vl} activity={El} />}</div>}{<React.Fragment>{<div className={"camera-controls"}>{<button className={"upload"} aria-label={"Upload Photo"} disabled={busy} onClick={() => {
            No();
            Nu.current.click();
          }}>{<StampToolIcon name={"upload"} />}</button>}</div>}{collectedStamps.length > 0 && <div className={"camera-collected"} aria-label={"Collected stamps"}>{collectedStamps.slice(-3).map((g, C) => <img key={g.id} src={g.dataURL} alt={"Collected stamp"} style={{
            transform: `rotate(${[-14, 9, -5][C]}deg)`
          }} />)}</div>}</React.Fragment>}{hl && <span className={"qa-label"}>{vu === "camera" ? "Simulated camera · no device access" : "Camera denied simulation"}</span>}</React.Fragment>}{screen === "review" && <section className={"review-layout"}>{<div className={"review-photo"}>{<img src={stampPreview} alt={"Captured photo stamp"} />}</div>}{<div className={"review-actions"}>{<button className={"primary"} disabled={busy} onClick={Ih}>{"Next"}</button>}{<button className={"review-retake"} onClick={Er}>{"Retake"}</button>}</div>}</section>}{screen === "result" && <section className={"result-layout"}>{<div className={"result-art"}>{<img ref={Ml} src={stampPreview} className={de ? "hero-stamp pending" : "hero-stamp"} alt={"Your photo stamp"} />}</div>}{<div className={"result-side-tools"} role={"group"} aria-label={"Stamp tools"}>{<button className={"stamp-filter-toggle"} role={"switch"} aria-label={"Mono"} aria-checked={monochrome} disabled={busy || de} onClick={Dh}>{<span className={"tool-circle"}>{<StampToolIcon name={monochrome ? "check" : "stamp"} />}</span>}{<span>{"Mono"}</span>}</button>}{<button ref={h} aria-label={"Postcard"} disabled={busy || de} onClick={Oh}>{<span className={"tool-circle"}>{<StampToolIcon name={"postcard"} />}</span>}{<span>{"Postcard"}</span>}</button>}</div>}{<div className={"result-bottom"}>{<div className={"collection"} ref={_l} aria-label={"Your stamp collection"} data-count={collectedStamps.length}>{collectedStamps.map((g, C) => <button key={g.id} data-stamp-id={g.id} aria-label={"Open collected stamp " + (g.sequence || C + 1)} style={{
            "--tilt": [-12, 8, -4, 13, -7, 5][C % 6] + "deg"
          }} disabled={de || busy} onClick={() => Ah(g)}>{<img src={g.dataURL} alt={"Collected photo stamp"} />}</button>)}{de && <span ref={Nl} className={"landing-slot"} aria-hidden={"true"} />}</div>}{<button className={"result-save"} aria-label={"Save PNG"} disabled={busy || de} onClick={Th}>{<StampToolIcon name={"save"} />}{"Save"}</button>}</div>}{de && <img ref={Lo} src={stampPreview} className={"falling-stamp"} alt={"Stamp falling into your collection"} />}</section>}{message && !wt && <p className={"message " + (screen === "camera" ? "camera-message" : "")} role={"status"}>{message}</p>}{N && !wt && <StorageNotice issue={N} retrying={z} onRetry={Ou} />}{wt && <div className={"modal-backdrop"}>{<section className={"share-dialog"} ref={u} tabIndex={-1} role={"dialog"} aria-modal={"true"} aria-label={"Send your postcard"} data-source-stamp={J.current?.id} data-filter={Pu} data-platform-name={nickname} data-platform-avatar={Eu === "host" && xr === "ready"} data-avatar-status={xr} data-avatar-source={Eu} onKeyDown={g => {
        if (g.key === "Escape" && (g.preventDefault(), e ? Al() : Bu()), g.key === "Tab") {
          let C = [...g.currentTarget.querySelectorAll("button:not(:disabled),input:not(:disabled):not([tabindex=\"-1\"])")];
          let L = C[0];
          let T = C.at(-1);
          g.shiftKey && document.activeElement === L ? (g.preventDefault(), T?.focus()) : !g.shiftKey && document.activeElement === T && (g.preventDefault(), L?.focus());
        }
      }}>{<button className={"postcard-back"} type={"button"} aria-label={"Back to stamp"} disabled={!!F.current} onClick={Bu}>{<svg viewBox={"0 0 24 24"} width={"22"} height={"22"} fill={"none"} stroke={"currentColor"} strokeWidth={"1.7"} strokeLinecap={"round"} strokeLinejoin={"round"} aria-hidden={"true"}>{<path d={"m14.5 5-7 7 7 7"} />}</svg>}</button>}{N && <StorageNotice issue={N} retrying={z} onRetry={Ou} />}{<div className={"postcard-art"} ref={s} style={{
          top: v.top,
          height: v.height,
          width: v.width
        }}>{Co ? <div className={"postcard-canvas"} style={{
            transform: `translate(-50%,-50%) scale(${p})`
          }}>{<img className={"postcard-preview"} src={Co} alt={"Postcard with the selected photo, date postmark, avatar and your words"} />}{<input className={"postcard-inline-words"} ref={a} aria-label={"Your words"} aria-description={"24 characters maximum, one line"} placeholder={"Your words"} type={"text"} value={n} enterKeyHint={"done"} style={{
              top: $u.top + "px",
              fontSize: $u.size + "px",
              background: sl(xl || {
                background: "#eeeeec"
              }, kt.postcardColor).background,
              color: sl(xl || {
                background: "#eeeeec"
              }, kt.postcardColor).wordsInk
            }} onCompositionStart={() => {
              o.current = !0;
            }} onCompositionEnd={g => {
              o.current = !1;
              let C = il(g.currentTarget.value);
              r(C);
              zl("words", C);
            }} onChange={g => {
              let C = o.current ? g.target.value : il(g.target.value);
              r(C);
              o.current || zl("words", C);
            }} onKeyDown={g => {
              g.key === "Enter" && !o.current && (g.preventDefault(), g.currentTarget.blur());
            }} />}</div> : <div className={"card-loading"} role={"status"}>{"Preparing postcard…"}</div>}</div>}{<div className={"postcard-tools" + (e === "color" ? " color-open" : "")} ref={i} style={{
          top: v.toolsTop,
          left: v.toolsLeft,
          width: v.toolsWidth
        }}>{<button ref={l} className={"postcard-tool"} aria-label={"Postcard color"} title={"Color"} aria-haspopup={"dialog"} aria-expanded={e === "color"} onClick={Fh}>{<StampToolIcon name={"palette"} />}{<span>{"Color"}</span>}</button>}{e === "color" && <PaperColorPicker color={kt.postcardColor === "auto" ? xl?.background || "#eeeeec" : kt.postcardColor} onCancel={Al} onConfirm={g => {
            bh(g);
            Al();
          }} />}{<span className={"profile-status"} role={"status"}>{xr === "ready" ? "Host profile photo" : xr === "loading" ? "Loading profile photo" : xr === "default" ? "Default profile placeholder" : "Profile photo unavailable"}</span>}{<button className={"postcard-tool postcard-save"} aria-label={"Save Postcard"} title={"Save Postcard"} disabled={busy} onClick={jh}>{<StampToolIcon name={"save"} />}{<span>{"Save"}</span>}</button>}</div>}{<button className={"take-another"} style={{
          top: v.anotherTop,
          left: v.toolsLeft + v.toolsWidth / 2,
          width: Math.min(v.toolsWidth * 0.84 + 14, 334)
        }} disabled={busy} onPointerDown={g => {
          g.currentTarget.dataset.pressed = "true";
        }} onPointerUp={g => {
          delete g.currentTarget.dataset.pressed;
        }} onPointerCancel={g => {
          delete g.currentTarget.dataset.pressed;
        }} onPointerLeave={g => {
          delete g.currentTarget.dataset.pressed;
        }} onClick={zh}>{<StampToolIcon name={"camera"} />}{<span>{"Another Stamp"}</span>}</button>}{message && <p role={"status"} className={"share-message"}>{message}</p>}</section>}</div>}</main>;
}

// The scene and its styles belong to this editable game module.
const sceneStyles = `/* bundle.css */
@font-face{
font-family:Poppins;src:url("./assets/Poppins-Regular-UQ55KEKU.woff2")}
@font-face{
font-family:Poppins;src:url("./assets/Poppins-Bold-GVGKEBAU.woff2");font-weight:700}
@font-face{
font-family:Postcard Watermark;src:url("./assets/BodoniModa-600-PLAYABLE-WW2C5WHB.woff2") format("woff2");font-weight:600;font-style:normal;font-display:block}
*{
box-sizing:border-box}
html,body,#game-root{
margin:0;width:100%;height:100%;overflow:hidden}
body{
font-family:Poppins,PingFang SC,system-ui,sans-serif;background:#fff;color:#222421;-webkit-tap-highlight-color:transparent}
button{
font:400 14px/1.35 Poppins,PingFang SC,sans-serif;min-width:44px;min-height:44px;border:1px solid #dcded7;border-radius:25px;background:#fff;color:inherit;padding:12px 17px;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:9px;touch-action:manipulation}
button:hover{
background:#f3f3ef}
button:active{
transform:scale(.97)}
button:disabled{
opacity:.45;cursor:default}
button:focus-visible,input:focus-visible{
outline:3px solid #4970c1;outline-offset:4px}
button svg{
flex:none}
.primary{
background:#252c27;color:#fff;border-color:#252c27}
.primary:hover{
background:#3c473e}
.text-button{
border:0;background:none}
.app{
height:100%;position:relative;isolation:isolate;overflow:hidden}
.filter-definitions{
position:absolute;width:0;height:0;pointer-events:none}
.home,.review,.result,.modal-backdrop{
background-color:#fff;background-image:linear-gradient(#eeeeeb99 1px,transparent 1px),linear-gradient(90deg,#eeeeeb99 1px,transparent 1px);background-size:28px 28px}
.stamp-machine{
position:absolute;left:50%;top:43%;transform:translate(-50%,-50%);width:min(450px,calc(100vw - 24px),66vh);aspect-ratio:1.5;pointer-events:none;z-index:3;transition:top .42s cubic-bezier(.2,.7,.2,1)}
.stamp-machine.at-home{
top:calc(min(61%,calc(100% - 50px - env(safe-area-inset-bottom) - min(150px,calc((100vw - 24px)/3),22vh))) - 16px)}
.stamp-machine>img{
display:block;width:100%;height:100%;pointer-events:none}
.machine-aperture{
position:absolute;pointer-events:none}
.machine-cut-guide{
display:block;width:100%;height:100%;overflow:visible}
.machine-shutter{
position:absolute;left:74.479167%;top:28.027344%;transform:translate(-50%,-50%);width:15.5%;height:auto;aspect-ratio:1;min-width:44px;min-height:44px;border:0;border-radius:50%;padding:0;background:transparent;pointer-events:auto}
.machine-shutter:hover{
background:#fff2}
.machine-shutter:active{
transform:translate(-50%,-50%) scale(.97)}
.machine-shutter:disabled{
opacity:.45}
.tap-ring{
position:absolute;inset:-6px;border:2px solid #d4a554;border-radius:50%;animation:tap-pulse 2s ease-in-out infinite}
.tap-hand{
position:absolute;left:43%;top:63%;width:26px;height:34px;filter:drop-shadow(0 2px 1px #0002);pointer-events:none}
.home-layout{
position:absolute;inset:0;pointer-events:none}
.floating-stamps{
position:absolute;top:0;left:0;width:100%;height:300px;pointer-events:none;isolation:isolate}
.floating-stamp{
position:absolute;left:0;top:0;transform-origin:center;filter:drop-shadow(0 5px 4px #24364a22);will-change:transform}
.floating-stamp img{
display:block;width:100%;height:100%;object-fit:cover;mask-size:100% 100%;mask-repeat:no-repeat;-webkit-mask-size:100% 100%;-webkit-mask-repeat:no-repeat;filter:var(--stamp-filter)}
.home:has(.floating-stamps[data-motion=paused]) .tap-ring{
animation-play-state:paused}
.floating-stamps[data-motion=paused] .floating-stamp,.floating-stamps[data-motion=reduced] .floating-stamp{
will-change:auto}
@keyframes tap-pulse{
0%,to{
opacity:.25;transform:scale(.95)}
50%{
opacity:.8;transform:scale(1.08)}
}
.camera{
background:#e6e8e2}
.camera-view{
position:absolute;inset:0;overflow:hidden;touch-action:none;cursor:grab}
.camera-view:active{
cursor:grabbing}
.camera-source{
position:absolute;left:0;top:0;max-width:none;max-height:none;object-fit:fill;pointer-events:none}
.camera-controls{
position:absolute;left:max(30px,calc((100% - 330px)/2));right:max(30px,calc((100% - 330px)/2));bottom:calc(50px + env(safe-area-inset-bottom));height:49px;display:flex;justify-content:flex-end;z-index:4}
.upload{
width:49px;height:49px;background:#fffffff0;border:0;box-shadow:0 2px 8px #0001}
.camera-collected{
position:absolute;bottom:calc(55px + env(safe-area-inset-bottom));left:max(30px,calc((100% - 330px)/2));width:min(92px,calc((100vw - 180px)/2));height:60px;display:flex;align-items:center;pointer-events:none;z-index:4}
.camera-collected img{
height:52px;width:40%;min-width:0;max-width:38px;margin:0 -3px;flex:1;object-fit:contain;filter:drop-shadow(0 3px 2px #0003)}
.qa-label{
position:absolute;top:8px;left:8px;padding:4px 7px;background:#fffddd;color:#333;font:11px system-ui;pointer-events:none;z-index:5}
.review-layout,.result-layout{
height:100%;width:min(100%,450px);margin:auto;padding:calc(40px + env(safe-area-inset-top)) 30px calc(60px + env(safe-area-inset-bottom));display:flex;align-items:center;flex-direction:column;gap:18px}
.review-photo{
flex:1;min-height:0;display:flex;align-items:center;justify-content:center;width:100%}
.review-photo img{
max-height:100%;height:min(44vh,340px);max-width:84%;object-fit:contain;transform:rotate(-4deg);filter:drop-shadow(0 5px 5px #0002)}
.review-actions{
display:flex;flex-direction:column;gap:14px;width:100%;max-width:290px}
.review-actions>button{
width:100%;min-height:48px;border-radius:25px}
.review-actions>.review-retake{
background:#f3f3f0;border-color:#f3f3f0}
.review-actions>.review-retake:hover{
background:#e9ebe6;border-color:#e9ebe6}
.result-layout{
position:relative;gap:14px}
.result-art{
flex:1;min-height:100px;width:100%;display:grid;place-items:center;position:relative}
.hero-stamp{
display:block;max-width:83%;height:min(37vh,290px);max-height:100%;object-fit:contain;filter:drop-shadow(0 4px 4px #0002);transform:rotate(-4deg)}
.hero-stamp.pending{
visibility:hidden}
.result-actions{
width:100%;display:grid;grid-template-columns:1fr 1fr;gap:8px}
.result-actions>.primary{
grid-column:1/-1;min-height:48px}
.result-actions button{
font-size:13px;padding:10px 8px}
.collection{
flex:none;width:100%;height:66px;display:flex;align-items:center;justify-content:flex-start;gap:5px;padding:4px 8px 0;border-top:1px solid #e9e9e5;overflow-x:auto;overflow-y:hidden;scrollbar-width:none}
.collection::-webkit-scrollbar{
display:none}
.collection:has(button:only-child),.collection:has(.landing-slot:only-child){
justify-content:center}
.collection button{
padding:0;border:0;background:none;border-radius:0;width:45px;min-width:45px;height:53px;transform:rotate(var(--tilt));flex:0 0 45px}
.collection img{
max-width:100%;max-height:100%;object-fit:contain;filter:drop-shadow(0 2px 2px #0002)}
.landing-slot{
flex:0 0 45px;height:45px;display:block}
.falling-stamp{
position:absolute;top:0;transform-origin:center top;pointer-events:none;z-index:10;filter:drop-shadow(0 4px 5px #0003)}
.message{
position:absolute;top:calc(40px + env(safe-area-inset-top));left:30px;right:30px;font:13px/1.4 Poppins,system-ui;text-align:center;padding:6px 12px;background:#f2f1e9e8;color:#464c40;border-radius:14px;z-index:20;max-width:440px;margin:auto;overflow-wrap:anywhere}
.camera-message{
max-width:330px;font-size:16px;background:#fffffff0}
.modal-backdrop{
position:absolute;inset:0;z-index:30;padding:0 max(18px,env(safe-area-inset-right)) 0 max(18px,env(safe-area-inset-left));display:flex;align-items:center;justify-content:center}
.share-dialog{
--postcard-control-fill:#ffffffef;--postcard-control-hover-fill:#f3f3ef;--postcard-selected-outline:#46584b;width:min(100%,630px);height:min(100%,720px);min-height:0;display:grid;grid-template-rows:40px minmax(0,1fr) 44px 46px;gap:8px;position:relative;padding:6px 0 max(14px,env(safe-area-inset-bottom))}
.postcard-header{
display:flex;align-items:center;justify-content:flex-end;padding-top:env(safe-area-inset-top)}
.close{
background:#fff;height:40px;width:40px;min-height:40px;min-width:40px;padding:9px}
.postcard-art{
min-height:0;min-width:0;width:100%;padding:0 6px;display:flex;justify-content:center;align-items:center}
.postcard-preview{
display:block;width:100%;height:100%;min-height:0;object-fit:contain;filter:drop-shadow(0 4px 4px #0002)}
.card-loading{
width:100%;height:100%;display:grid;place-items:center;font-size:12px}
.postcard-tools{
position:relative;display:flex;align-items:center;justify-content:center;gap:12px;width:100%;z-index:2}
.postcard-tool{
padding:10px;width:44px;height:44px;background:var(--postcard-control-fill)}
.postcard-tool[aria-expanded=true]{
border-color:var(--postcard-selected-outline);box-shadow:0 0 0 1px var(--postcard-selected-outline) inset}
.postcard-tool:hover{
background:var(--postcard-control-hover-fill)}
.postcard-popover{
position:absolute;bottom:calc(100% + 10px);left:50%;transform:translate(-50%);width:min(100%,340px);padding:12px;background:#fff;border:1px solid #d6dacd;border-radius:18px;box-shadow:0 5px 22px #24352624}
.paper-colors{
display:flex;align-items:center;justify-content:center;gap:5px;width:100%}
.paper-colors button{
height:44px;padding:0}
.auto-color{
padding:0 12px!important;font-size:13px}
.color-swatch{
width:44px;background:var(--swatch);border:5px solid #fff;box-shadow:0 0 0 1px #d5d9d0 inset}
.color-swatch:hover{
background:var(--swatch)}
.paper-colors button[aria-pressed=true]{
outline:2px solid #46584b;outline-offset:-2px}
.custom-color{
position:relative;width:44px;height:44px;border:1px solid #dcded7;border-radius:50%;display:grid;place-items:center;background:#fff;flex:none}
.custom-color input{
position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}
.custom-color:focus-within{
outline:3px solid #4970c1;outline-offset:3px}
.words-popover{
display:grid;grid-template-columns:minmax(0,1fr) 44px;gap:6px 8px}
.words-popover input{
display:block;flex:1;min-width:0;height:44px;border:1px solid #d6dacd;border-radius:10px;padding:8px 10px;background:#fff;font:16px Poppins,sans-serif;color:#252c27}
.words-popover input::placeholder{
color:#60695e;opacity:1}
.words-popover button{
width:44px;height:44px;padding:10px}
.share-actions{
display:grid;grid-template-columns:1fr 1fr;gap:10px;width:100%}
.share-actions button{
min-height:46px;padding:10px 8px;font-size:13px;gap:6px;white-space:nowrap}
.share-actions svg{
width:18px;height:18px}
.share-message{
position:absolute;z-index:3;left:0;right:0;bottom:126px;font:12px/1.5 Poppins,sans-serif;text-align:center;margin:0;padding:8px 12px;color:#7b4b2e;background:#fffffff5;border-radius:12px;box-shadow:0 2px 8px #0001;overflow-wrap:anywhere;pointer-events:none}
@media (max-width:360px){
.share-actions{
gap:8px}
.share-actions button{
font-size:11px;gap:4px}
.postcard-popover{
padding:10px}
}
@media (max-height:420px) and (min-width:540px){
.share-dialog{
width:min(100%,900px);height:100%;grid-template-columns:minmax(0,1fr) 280px;grid-template-rows:40px minmax(0,1fr) 46px;column-gap:24px;padding-bottom:12px}
.postcard-header{
grid-column:2;grid-row:1}
.postcard-art{
grid-column:1;grid-row:1/-1}
.postcard-tools{
grid-column:2;grid-row:2;align-self:end}
.share-actions{
grid-column:2;grid-row:3}
.share-actions button{
font-size:11px}
.share-message{
left:auto;width:280px;bottom:116px}
}
@media (max-height:680px){
.result-layout{
gap:8px}
.result-art{
min-height:90px}
.hero-stamp{
height:32vh}
.collection{
height:56px}
.collection button{
height:45px}
.review-layout{
gap:12px}
}
@media (max-height:540px){
.result-art{
min-height:65px}
.hero-stamp{
height:28vh}
.result-layout{
gap:5px}
.collection{
height:46px}
.collection button,.landing-slot{
height:40px}
}
@media (prefers-reduced-motion:reduce){
*,*:before,*:after{
animation:none!important;transition:none!important}
}
.words-popover input{
white-space:nowrap}
.words-limit{
grid-column:1/-1;text-align:right;font:11px/1.2 Poppins,sans-serif;color:#687064}
.editorial-paper{
position:absolute;left:0;right:0;top:50%;aspect-ratio:1;transform:translateY(-50%);background:#fffdf5;mask-size:100% 100%;mask-repeat:no-repeat;-webkit-mask-size:100% 100%;-webkit-mask-repeat:no-repeat}
.floating-stamp .editorial-paper img{
position:absolute;left:6%;top:6%;width:88%;height:88%;object-fit:contain;filter:none}
.standby-caption{
position:absolute;left:50%;top:1%;transform:translate(-50%,-100%);margin:0;padding:3px 7px;background:transparent;border-radius:4px;font:400 12px/1.4 Poppins,sans-serif;white-space:nowrap;color:#394239;pointer-events:none}
.ink-preview{
position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.shutter-guide{
position:absolute;inset:0;pointer-events:none}
.shutter-guide .tap-ring{
inset:-5px;border:1.5px solid #fbf8e9;box-shadow:0 0 0 1px #4c594e66;animation:shutter-ring 2.8s ease-in-out 2;opacity:.6}
.shutter-guide .tap-hand{
left:calc(50% - 12.25px);top:calc(50% - 3px);width:28px;height:35px;animation:shutter-tap 2.8s ease-in-out 2;transform-origin:12.25px 3px}
@keyframes shutter-tap{
0%,25%,75%,to{
transform:translateY(5px)}
40%,55%{
transform:translateY(0) scale(.95)}
}
@keyframes shutter-ring{
0%,25%,75%,to{
transform:scale(1);opacity:.5}
40%,55%{
transform:scale(1.06);opacity:1}
}
.result-layout{
padding:30px 24px calc(50px + env(safe-area-inset-bottom));gap:20px}
.result-art{
display:flex;align-items:center;justify-content:center;padding:88px 0 0;min-height:0}
.result-layout .hero-stamp{
width:auto;height:min(260px,calc(100dvh - 350px));max-width:100%;max-height:none}
.result-side-tools{
position:absolute;top:30px;right:24px;width:64px;display:flex;flex-direction:column;gap:14px;z-index:2}
.result-side-tools>button{
width:64px;min-height:66px;flex-direction:column;gap:5px;padding:0;border:0;border-radius:0;background:transparent;font-size:11px;line-height:16px}
.tool-circle{
display:grid;place-items:center;width:44px;height:44px;border:1px solid #dcded7;border-radius:50%;background:#fff}
.result-side-tools>button:hover .tool-circle{
background:#f1f3ed}
.stamp-filter-toggle[aria-checked=true] .tool-circle{
background:#e4eadd;border-color:#71836f;color:#344e39}
.result-bottom{
width:100%;display:flex;align-items:center;justify-content:space-between;gap:18px;flex:none;height:72px}
.result-bottom .collection{
flex:1;min-width:0;height:72px;border:0;padding:8px;justify-content:flex-start}
.result-save{
background:#252c27;border-color:#252c27;color:#fff;flex:none;min-width:94px;height:46px;gap:7px;padding:10px 16px}
.share-dialog{
width:min(100%,520px);height:min(100%,760px);grid-template-columns:1fr;grid-template-rows:44px minmax(0,1fr) 44px 44px;gap:14px;padding:8px 0 max(20px,env(safe-area-inset-bottom))}
.postcard-header{
grid-column:auto;grid-row:auto;justify-content:space-between;padding:0}
.postcard-header button{
width:44px;height:44px;min-width:44px;min-height:44px;padding:10px}
.postcard-art{
grid-column:auto;grid-row:auto;padding:0 6px}
.postcard-preview{
width:auto;max-width:100%;height:100%}
.postcard-tools{
grid-column:auto;grid-row:auto;align-self:stretch;gap:24px}
.take-another{
width:min(100%,300px);justify-self:center;min-height:44px;padding:10px 18px;background:#252c27;border-color:#252c27;color:#fff}
.take-another:hover{
background:#3c473e}
.share-message{
bottom:130px}
@media (max-width:360px){
.result-layout{
padding-left:20px;padding-right:20px}
.result-side-tools{
right:20px}
.postcard-tools{
gap:20px}
}
@media (max-height:540px){
.result-layout{
padding-top:24px;padding-bottom:30px;gap:12px}
.result-side-tools{
top:24px}
.share-dialog{
gap:10px;padding-bottom:14px}
}
@media (max-height:420px) and (min-width:540px){
.share-dialog{
width:min(100%,800px);height:100%;grid-template-columns:minmax(0,1fr) 240px;grid-template-rows:44px minmax(0,1fr) 44px;gap:16px 24px;padding:8px 0 14px}
.postcard-art{
grid-column:1;grid-row:1/-1}
.postcard-header{
grid-column:2;grid-row:1}
.postcard-tools{
grid-column:2;grid-row:2;align-self:center}
.take-another{
grid-column:2;grid-row:3}
.share-message{
width:240px;left:auto;bottom:124px}
.result-layout{
width:min(100%,650px);padding-bottom:24px}
.result-art{
padding:0}
.result-layout .hero-stamp{
height:48vh;max-height:48vh}
}
.result-bottom .collection:has(button:only-child),.result-bottom .collection:has(.landing-slot:only-child){
justify-content:flex-start}
.result-save:hover{
background:#3c473e;border-color:#3c473e}
.share-dialog{
grid-template-columns:1fr;grid-template-rows:minmax(0,1fr) 46px 44px;gap:12px;padding:20px 0 max(20px,env(safe-area-inset-bottom))}
.postcard-art{
position:relative;grid-column:auto;grid-row:auto;padding:0 6px}
.postcard-canvas{
position:absolute;left:50%;top:50%;width:900px;height:1120px;transform-origin:center}
.postcard-canvas .postcard-preview{
width:900px;height:1120px;max-width:none;max-height:none;object-fit:fill}
.postcard-inline-words{
position:absolute;left:70px;top:864px;width:760px;height:76px;padding:0;border:0;border-radius:0;outline:none;font-family:Poppins,sans-serif;font-weight:400;line-height:76px;text-align:center;box-shadow:0 1.5px #0003;caret-color:#252c27}
.postcard-inline-words::placeholder{
color:inherit;opacity:.55}
.postcard-inline-words:focus{
box-shadow:0 2.5px #46584b}
.postcard-tools{
gap:14px;grid-column:auto;grid-row:auto}
.postcard-tools>.postcard-tool{
width:min(42%,160px);height:46px;min-height:46px;padding:10px 16px;gap:8px;font-size:14px}
.postcard-tools>.postcard-save{
background:#252c27;border-color:#252c27;color:#fff}
.postcard-tools>.postcard-save:hover{
background:#3c473e;border-color:#3c473e}
.take-another{
width:auto;min-height:44px;border:0;background:transparent;color:#394239;font-size:12px;padding:10px 16px}
.take-another:hover{
background:#f1f3ed}
@media (max-height:420px) and (min-width:540px){
.share-dialog{
grid-template-columns:minmax(0,1fr) 240px;grid-template-rows:minmax(0,1fr) 44px;padding:14px 0;column-gap:24px}
.postcard-art{
grid-column:1;grid-row:1/-1}
.postcard-tools{
grid-column:2;grid-row:1;align-self:end}
.take-another{
grid-column:2;grid-row:2}
.postcard-tools>.postcard-tool{
width:calc(50% - 7px);padding:10px}
}
.postcard-inline-words{
appearance:none;-webkit-appearance:none;caret-color:currentColor}
.postcard-inline-words:focus,.postcard-inline-words:focus-visible{
outline:none;outline-offset:0;box-shadow:0 3px 0 currentColor}
.postcard-inline-words::selection{
background:#b9c8b780}
.share-dialog{
display:block;padding:0;height:min(100%,760px)}
.postcard-art{
position:absolute;left:0;padding:0}
.postcard-canvas,.postcard-canvas .postcard-preview{
height:1060px}
.postcard-tools{
position:absolute;height:46px;gap:14px}
.take-another{
position:absolute;height:44px;min-height:44px;padding:7px 0;border:0;display:flex;align-items:center;justify-content:center;border-radius:0;background:transparent;transform:none}
.take-another:hover,.take-another:active{
background:transparent;transform:none}
.take-another:focus,.take-another:focus-visible{
outline:none;box-shadow:none}
.another-frame{
outline:none;box-shadow:none;display:flex;align-items:center;justify-content:center;height:30px;padding:0 10px;font:400 12px/16px Poppins,sans-serif;border:1px solid transparent;border-radius:16px;background:transparent}
@media (hover:hover) and (pointer:fine){
.take-another:hover .another-frame{
background:var(--postcard-control-hover-fill)}
}
.take-another:active .another-frame,.take-another[data-pressed=true] .another-frame{
background:var(--postcard-control-hover-fill)}
.take-another:focus-visible .another-frame{
background:var(--postcard-control-fill);text-decoration-line:underline;text-decoration-color:#7d847a;text-decoration-thickness:1px;text-underline-offset:3px}
@media (max-height:420px) and (min-width:540px){
.share-dialog{
height:100%;padding:0}
.postcard-tools>.postcard-tool{
width:calc(50% - 7px)}
}
.message{
pointer-events:none}
@media (max-width:360px) and (max-height:640px){
.result-layout .hero-stamp{
height:min(188px,calc(100dvh - 350px))}
}
@media (max-width:360px) and (max-height:640px){
.result-art{
padding-top:96px}
}
@media (min-width:361px) and (max-width:400px){
.result-art{
padding-top:90px}
}
@media (min-width:361px) and (max-width:400px){
.result-layout .hero-stamp{
height:min(258px,calc(100dvh - 352px))}
}
.camera>.stamp-machine.as-viewfinder{
top:50%;transform:translate(-49.869791667%,-51.3671875%)}
.share-dialog .take-another{
height:46px;min-height:46px;padding:10px 16px;gap:8px;border:1px solid #dcded7;border-radius:25px;background:#fff;color:#222421;font:400 14px/1.35 Poppins,PingFang SC,sans-serif;transform:translate(-50%)}
.share-dialog .take-another:hover{
background:#f3f3ef;transform:translate(-50%)}
.share-dialog .take-another:active,.share-dialog .take-another[data-pressed=true]{
background:#f3f3ef;transform:translate(-50%) scale(.97)}
.share-dialog .take-another:focus-visible{
outline:3px solid #4970c1;outline-offset:4px}
.native-paper-color,.profile-status{
position:absolute;width:1px;height:1px;padding:0;border:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.native-paper-color{
pointer-events:none;left:0;top:100%}
.share-dialog{
--postcard-safe-top:env(safe-area-inset-top,0px);--postcard-safe-bottom:env(safe-area-inset-bottom,0px)}
.postcard-back{
position:absolute;left:0;top:calc(18px + var(--postcard-safe-top));z-index:3;width:44px;height:44px;min-width:44px;min-height:44px;padding:11px;border:0;border-radius:0;background:transparent;color:#394239;touch-action:manipulation}
.postcard-back:hover{
background:transparent;color:#222421}
.postcard-back:active{
background:transparent;opacity:.65}
.postcard-inline-words,.postcard-inline-words:focus,.postcard-inline-words:focus-visible{
border:0;box-shadow:none;outline:none;caret-color:currentColor}
.postcard-inline-words::placeholder{
color:inherit;opacity:1}
.postcard-inline-words::selection{
background:#443a3c;color:#fff}
.postcard-tools.color-open{
z-index:4}
.paper-picker-layer{
position:fixed;inset:0;z-index:10;display:grid;place-items:center;padding:max(18px,var(--postcard-safe-top)) 18px max(18px,var(--postcard-safe-bottom));background:#252c271f}
.paper-picker{
width:min(260px,100%);display:grid;gap:12px;padding:14px;border:1px solid #dcded7;border-radius:16px;background:#fff;box-shadow:0 12px 36px #252c2729}
.paper-color-field{
position:relative;width:100%;height:158px;border-radius:8px;touch-action:none;cursor:crosshair}
.paper-color-field:focus-visible{
outline:3px solid #4970c1;outline-offset:4px}
.paper-color-cursor{
position:absolute;width:16px;height:16px;border:2px solid #fff;border-radius:50%;box-shadow:0 0 0 1px #252c2799;transform:translate(-50%,-50%);pointer-events:none}
.paper-color-hue{
appearance:none;-webkit-appearance:none;width:100%;height:44px;margin:0;padding:0;border:0;background:linear-gradient(to right,red,#ff0,#0f0,#0ff,#00f,#f0f,red) center/100% 12px no-repeat;cursor:pointer;touch-action:pan-y}
.paper-color-hue::-webkit-slider-runnable-track{
height:12px;border:0;border-radius:6px;background:transparent}
.paper-color-hue::-webkit-slider-thumb{
appearance:none;-webkit-appearance:none;width:20px;height:20px;margin-top:-4px;border:2px solid #fff;border-radius:50%;background:#fff;box-shadow:0 0 0 1px #252c2799}
.paper-color-hue::-moz-range-track{
height:12px;border:0;border-radius:6px;background:transparent}
.paper-color-hue::-moz-range-thumb{
width:16px;height:16px;border:2px solid #fff;border-radius:50%;background:#fff;box-shadow:0 0 0 1px #252c2799}
.paper-picker-actions{
display:flex;justify-content:flex-end;gap:10px}
.paper-picker-actions button{
width:44px;height:44px;padding:10px}
.result-layout .hero-stamp{
transform:translateY(-12px) rotate(-4deg)}
@media (max-width:360px) and (max-height:600px){
.result-layout .hero-stamp{
transform:translateY(-4px) rotate(-4deg)}
}
.storage-notice{
position:absolute;top:calc(24px + env(safe-area-inset-top));left:24px;right:24px;z-index:25;display:flex;justify-content:flex-end;gap:6px;align-items:center;color:#6b4540;font:400 12px/1.4 Poppins,sans-serif}
.result>.storage-notice{
right:110px;justify-content:flex-start}
.share-dialog>.storage-notice{
top:calc(18px + var(--postcard-safe-top));left:56px;right:0;z-index:5}
.storage-notice button{
min-height:44px;height:44px;padding:8px 10px;font:inherit;color:inherit;border:1px solid #d9c9c4;background:#fffaf8;border-radius:22px;white-space:nowrap}
.storage-notice .storage-state{
border-color:transparent;background:transparent;padding:8px 2px;text-decoration:underline;text-underline-offset:3px}
.storage-notice svg{
width:16px;height:16px}
.storage-detail{
position:absolute;top:46px;left:0;right:0;margin:0;padding:10px 12px;border:1px solid #e5d8d3;border-radius:12px;background:#fffaf8;box-shadow:0 3px 12px #443a3c12;font:400 12px/1.5 Poppins,sans-serif;overflow-wrap:anywhere}


html,body,#game-root{
margin:0;width:100%;height:100%;background:#fff}

html[data-standby-state="loading"] .app.home{
opacity:0;pointer-events:none}
html[data-standby-state="ready"] .app.home{
transition:opacity 140ms ease-out}
@media(prefers-reduced-motion:reduce){
html[data-standby-state="ready"] .app.home{
transition:none}
}
`;
const sceneMarkup = `<div id="game-root"></div>`;
const labelKeys = {
  "My Photo Stamps": "GAME_TITLE"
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
    "data-standby-state": "loading",
    "lang": "en"
  })) document.documentElement.setAttribute(key, value);
  for (const [key, value] of Object.entries({})) document.body.setAttribute(key, value);
  document.title = textSettings.GAME_TITLE || "My Photo Stamps";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);

  // standby-ready.js
  (function install_standby_ready_js() {
    /* R49 first-standby presentation only. R48 artwork, layout and gameplay stay frozen. */
    (() => {
      'use strict';

      const root = document.documentElement;
      let checking = false,
        finished = false;
      const observer = new MutationObserver(check);
      function complete(state) {
        if (finished) return;
        finished = true;
        observer.disconnect();
        document.removeEventListener('load', check, true);
        root.dataset.standbyState = state;
        root.dataset.standbyReadyAt = String(performance.now());
      }
      async function check() {
        if (finished || checking) return;
        const app = document.querySelector('.app');
        if (!app) return;
        if (app.dataset.route !== 'home') {
          complete('active');
          return;
        }
        const stamps = [...app.querySelectorAll('.floating-stamp img')];
        const machine = app.querySelector('.stamp-machine>img'),
          motion = app.querySelector('.floating-stamps')?.dataset.motion;
        const images = [...stamps, machine];
        if (stamps.length !== 2 || !app.querySelector('.machine-cut-guide') || !['running', 'paused', 'reduced'].includes(motion) || images.some(im => !im?.complete || !im.naturalWidth)) return;
        checking = true;
        try {
          await Promise.all([...images.map(im => im.decode()), document.fonts.ready]);
          // Present only after the existing component has placed both processed
          // stamps. A hidden tab naturally waits until its next painted frame.
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          if (images.every(im => im.isConnected && im.complete && im.naturalWidth)) complete('ready');
        } catch {/* Keep the incomplete scene hidden; subsequent image loads recheck. */} finally {
          checking = false;
        }
      }
      observer.observe(document, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['src', 'data-motion', 'data-route']
      });
      document.addEventListener('load', check, true);
      check();
    })();
  })();

  // current-user.js
  (function install_current_user_js() {
    /* current_user contract: social_ugc_service c4092400, capabilities/h5_skills/code/current_user/SKILL.md.
     * Callback-only tt API; no account data is persisted, logged or uploaded. */
    (function (win) {
      'use strict';

      const DEFAULT_AVATAR = new URL('./assets/img_user_avatar_default_3x.png', document.baseURI).href;
      const abortError = () => new DOMException('Session ended', 'AbortError');
      function nickname(value, fallback) {
        return (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu, '').trim() : '') || fallback;
      }
      function safeUrl(value) {
        if (typeof value !== 'string' || value.length > 2000000 || !value.trim()) return '';
        if (/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(value)) return value;
        try {
          const u = new URL(value, document.baseURI);
          if (!u.username && !u.password && (u.protocol === 'https:' || u.protocol === 'http:' && u.origin === location.origin)) return u.href;
        } catch (_) {}
        return '';
      }
      function delay(ms, signal) {
        return new Promise((resolve, reject) => {
          if (signal?.aborted) return reject(abortError());
          const cancel = () => {
            clearTimeout(timer);
            reject(abortError());
          };
          const timer = setTimeout(() => {
            signal?.removeEventListener('abort', cancel);
            resolve();
          }, ms);
          signal?.addEventListener('abort', cancel, {
            once: true
          });
        });
      }
      // The package's extra iframe is same-origin. Never bridge across an unknown origin.
      function sdk() {
        let frame = win;
        for (let depth = 0; depth < 8; depth++) {
          try {
            if (frame.location.origin !== win.location.origin) return null;
            if (frame.tt && typeof frame.tt.getUserInfo === 'function') return frame.tt;
            if (frame.parent === frame) return null;
            frame = frame.parent;
          } catch (_) {
            return null;
          }
        }
        return null;
      }
      function request(signal) {
        return new Promise((resolve, reject) => {
          if (signal.aborted) return reject(abortError());
          let settled = false;
          const finish = value => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal.removeEventListener('abort', cancel);
            resolve(value);
          };
          const cancel = () => {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              reject(abortError());
            }
          };
          const timer = setTimeout(() => finish({
            ok: false
          }), 6000);
          signal.addEventListener('abort', cancel, {
            once: true
          });
          const api = sdk();
          if (!api) {
            finish({
              ok: false
            });
            return;
          }
          try {
            api.getUserInfo({
              success(data) {
                finish({
                  ok: true,
                  user: data && typeof data.user === 'object' && data.user || {}
                });
              },
              fail() {
                finish({
                  ok: false
                });
              },
              complete() {/* Completion is not a success signal. */}
            });
          } catch (_) {
            finish({
              ok: false
            });
          }
        });
      }
      function imageOnce(src, signal) {
        return new Promise((resolve, reject) => {
          if (signal?.aborted) return reject(abortError());
          const img = new Image();
          let settled = false;
          const finish = (value, error) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            img.onload = img.onerror = null;
            signal?.removeEventListener('abort', cancel);
            if (error) {
              img.removeAttribute('src');
              reject(error);
            } else resolve(value);
          };
          const cancel = () => finish(null, abortError());
          const timer = setTimeout(() => finish(null, Error('Avatar timeout')), 6000);
          signal?.addEventListener('abort', cancel, {
            once: true
          });
          img.crossOrigin = 'anonymous';
          img.referrerPolicy = 'no-referrer';
          img.onload = () => {
            try {
              if (!img.naturalWidth || !img.naturalHeight) throw Error('Empty avatar');
              const canvas = document.createElement('canvas');
              canvas.width = canvas.height = 256;
              const context = canvas.getContext('2d'),
                side = Math.min(img.naturalWidth, img.naturalHeight);
              context.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 256, 256);
              // Verify canvas exportability before putting the avatar into a saved card.
              finish({
                avatarUrl: src === DEFAULT_AVATAR ? DEFAULT_AVATAR : canvas.toDataURL('image/png'),
                image: img
              });
            } catch (error) {
              finish(null, error);
            }
          };
          img.onerror = () => finish(null, Error('Avatar failed'));
          img.src = src;
        });
      }
      async function avatar(value, signal) {
        const source = safeUrl(value) || DEFAULT_AVATAR;
        for (let attempt = 0; attempt < 4; attempt++) {
          try {
            return await imageOnce(source, signal);
          } catch (error) {
            if (error.name === 'AbortError') throw error;
            if (attempt < 3) await delay(300 * (attempt + 1), signal);
          }
        }
        console.warn('[current_user] avatar unavailable; using bundled default');
        if (source !== DEFAULT_AVATAR) {
          try {
            return await imageOnce(DEFAULT_AVATAR, signal);
          } catch (error) {
            if (error.name === 'AbortError') throw error;
          }
        }
        return {
          avatarUrl: DEFAULT_AVATAR,
          image: null
        };
      }
      async function resolveProfile(value, fallback, signal) {
        const input = value && typeof value === 'object' ? value : {};
        const name = nickname(input.nickname, fallback);
        return {
          nickname: name,
          ...(await avatar(input.avatarUrl, signal))
        };
      }
      function connect(onChange, {
        defaultName = 'Me'
      } = {}) {
        let controller = null,
          pending = Promise.resolve(),
          disposed = false,
          active = true;
        let hostActive = true,
          pageActive = true;
        const params = new URLSearchParams(location.search),
          session = params.get('psession');
        try {
          if (win.parent !== win && params.get('phost') === '1' && /^[a-f0-9]{32}$/.test(session || '') && new URL(document.referrer).origin === location.origin) hostActive = false;
        } catch (_) {}
        const placeholder = () => ({
          nickname: defaultName,
          avatarUrl: DEFAULT_AVATAR,
          image: null
        });
        function clear() {
          controller?.abort();
          controller = null;
          pending = Promise.resolve();
          onChange(placeholder());
        }
        function refresh() {
          if (disposed || !active) return pending;
          clear();
          const current = controller = new AbortController(),
            signal = current.signal;
          pending = (async () => {
            for (let attempt = 0; attempt < 4; attempt++) {
              const response = await request(signal);
              if (response.ok) {
                const user = response.user;
                // Deliberately do not copy uid/secUid, or keep the signed URL after rasterization.
                const profile = await resolveProfile({
                  nickname: user.nickname,
                  avatarUrl: user.avatar
                }, defaultName, signal);
                if (!signal.aborted) onChange(profile);
                return;
              }
              if (attempt < 3) {
                console.warn('[current_user] getUserInfo unavailable; retry', attempt + 1);
                await delay(300 * (attempt + 1), signal);
              }
            }
            console.warn('[current_user] getUserInfo unavailable after retries; using defaults');
            const profile = await resolveProfile(null, defaultName, signal);
            if (!signal.aborted) onChange(profile);
          })().catch(error => {
            if (error.name !== 'AbortError') console.warn('[current_user] profile unavailable');
          });
          return pending;
        }
        function update() {
          const next = hostActive && pageActive && !document.hidden;
          if (next === active) return;
          active = next;
          if (active) refresh();else clear();
        }
        const hide = () => {
          pageActive = false;
          update();
        };
        const show = () => {
          pageActive = true;
          update();
        };
        const message = event => {
          const data = event.data;
          if (params.get('phost') !== '1' || !/^[a-f0-9]{32}$/.test(session || '') || event.source !== win.parent || event.origin !== location.origin || event.origin === 'null' || data?.channel !== 'playable-host' || data.version !== 1 || data.session !== session) return;
          if (data.type === 'activity' && typeof data.active === 'boolean') {
            hostActive = data.active;
            update();
          }
        };
        document.addEventListener('visibilitychange', update);
        win.addEventListener('pagehide', hide);
        win.addEventListener('pageshow', show);
        win.addEventListener('message', message);
        active = hostActive && !document.hidden;
        if (active) refresh();else onChange(placeholder());
        return Object.freeze({
          refresh,
          async ready() {
            let current;
            do {
              current = pending;
              await current;
            } while (current !== pending);
          },
          dispose() {
            disposed = true;
            controller?.abort();
            controller = null;
            document.removeEventListener('visibilitychange', update);
            win.removeEventListener('pagehide', hide);
            win.removeEventListener('pageshow', show);
            win.removeEventListener('message', message);
          }
        });
      }
      win.PlayableCurrentUser = Object.freeze({
        connect,
        resolveProfile,
        avatar,
        DEFAULT_AVATAR
      });
    })(window);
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
