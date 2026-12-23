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
var flipTimingWindow = Object.freeze({
  start: 0.4,
  end: 0.78
});
var Wa = 6400;
var n1 = 2400;
var Hd = 0.00018;
var ft = 0.74;
var Vd = 0.06;
var r1 = 2;
var Yd = 1.04;
var Ee = Object.freeze({
  x: 194,
  y: 230
});
var Gd = 53;
var o1 = Math.PI * 2;
function ii(e, t = 0, n = 1) {
  return Math.max(t, Math.min(n, e));
}
function li() {
  return {
    phase: "pour",
    age: 0,
    total: 0,
    ratio: 0,
    held: !1,
    pourMs: 0,
    spread: 0,
    toolAngle: -Math.PI / 2,
    lastAngle: null,
    verdict: "",
    cursor: 0,
    feedback: "",
    feedbackLeft: 0,
    attempts: 0,
    flips: 0,
    missBakeAge: 0,
    flipMissReason: "",
    guideStartedAt: null,
    guideCovered: !1
  };
}
function Dt(e, t) {
  e.phase = t;
  e.age = 0;
  e.lastAngle = null;
  e.held = !1;
  e.guideStartedAt = null;
  e.guideCovered = !1;
}
var i1 = 600;
var Qd = 3.5;
function Va(e) {
  e.guideStartedAt === null && (e.guideStartedAt = e.age);
}
function Ha(e) {
  return e.guideStartedAt === null ? null : e.age - e.guideStartedAt;
}
function ai(e) {
  if (e.guideCovered) return 0;
  let t = Ha(e);
  return t === null ? 1 : Math.pow(1 - ii(t / i1), 2);
}
function Ya(e) {
  return ai(e) > 0;
}
function Ga(e) {
  return Math.min(Yd, Math.sqrt(e.pourMs * Hd * Qd));
}
function bd(e) {
  return e.spread > 0 && e.ratio >= Ga(e) - 1e-9;
}
function Zd(e) {
  let t = Math.min(Qd, 1 + r1 * e.spread);
  e.ratio = Math.min(Yd, Math.sqrt(e.pourMs * Hd * t));
}
function Qa(e) {
  return e.phase !== "pour" ? !1 : (e.held = !0, Va(e), !0);
}
function si(e, {
  cancelled: t = !1
} = {}) {
  e.phase === "pour" && (e.held = !1, !t && e.pourMs > 0 && Dt(e, "pourSettle"));
}
function Xd(e, t) {
  let n = Math.hypot(e - Ee.x, t - Ee.y);
  return n >= 18 && n <= 145 ? Math.atan2(t - Ee.y, e - Ee.x) : null;
}
function ba(e, t, n) {
  if (e.phase !== "spread") return !1;
  let r = Xd(t, n);
  return r === null ? !1 : (e.lastAngle = r, e.toolAngle = r, !0);
}
function ui(e) {
  e.lastAngle = null;
}
function Za(e, t, n) {
  if (e.phase !== "spread") return;
  let r = Xd(t, n);
  if (r === null) {
    e.lastAngle = null;
    return;
  }
  if (e.lastAngle === null) {
    e.lastAngle = r;
    e.toolAngle = r;
    return;
  }
  let o = Math.atan2(Math.sin(r - e.lastAngle), Math.cos(r - e.lastAngle));
  if (e.lastAngle = r, Math.abs(o) > Math.PI * 0.65) {
    e.toolAngle = r;
    return;
  }
  Math.abs(o) > 1e-8 && Va(e);
  e.toolAngle += o;
  e.spread += Math.abs(o) / o1;
  Zd(e);
}
function l1(e) {
  let t = e / ft - 1;
  return t < -Vd - 1e-9 ? "small" : t > Vd + 1e-9 ? "large" : "match";
}
function Kd(e) {
  e.phase === "spread" && (e.verdict = l1(e.ratio), Dt(e, e.verdict === "match" ? "sizeMatch" : "sizeMiss"));
}
var Xa = 500;
function qd(e) {
  (e.phase === "sizeMiss" || e.phase === "flipMiss" && e.age >= Xa) && Object.assign(e, li());
}
function Ka(e) {
  return e.cursor >= flipTimingWindow.start && e.cursor <= flipTimingWindow.end;
}
function Jd(e, t) {
  e.missBakeAge = Math.min(e.age, Wa);
  e.flipMissReason = t;
  e.feedback = "";
  e.feedbackLeft = 0;
  Dt(e, "flipMiss");
}
function ef(e) {
  e.phase === "bake" && (Va(e), e.attempts++, Ka(e) ? (e.flips = 1, e.feedback = "", e.feedbackLeft = 0, Dt(e, "toss")) : Jd(e, e.cursor < flipTimingWindow.start ? "early" : "late"));
}
function tf(e, t) {
  if (!Number.isFinite(t) || t <= 0) return;
  let n = Math.min(t, 80);
  e.age += n;
  e.total += n;
  e.feedbackLeft = Math.max(0, e.feedbackLeft - n);
  e.feedbackLeft || (e.feedback = "");
  e.phase === "pour" && e.held ? (e.pourMs = Math.min(n1, e.pourMs + n), Zd(e)) : e.phase === "pourSettle" && e.age >= 280 ? Dt(e, "spread") : e.phase === "sizeMatch" && e.age >= 700 ? Dt(e, "bake") : e.phase === "bake" ? (e.cursor = ii(e.age / Wa), e.age >= Wa && Jd(e, "timeout")) : e.phase === "toss" && e.age >= 900 ? Dt(e, "finishBake") : e.phase === "finishBake" && e.age >= 1400 && Dt(e, "complete");
}
function In({
  type: e = "sound",
  ...t
}) {
  if (e === "flame") return <svg viewBox={"0 0 32 40"} aria-hidden={"true"} {...t}>{<path fill={"currentColor"} d={"M17 1c3 9-4 11-2 17 3-2 5-6 5-10 10 10 14 19 8 27-5 7-20 6-25-2-6-9 0-17 5-23-1 7 2 10 3 10C9 11 17 10 17 1Z"} />}{<path fill={"#f3f4ef"} d={"M17 22c0 5-7 6-6 12 2 7 12 6 12 0 0-4-3-6-6-12Z"} />}</svg>;
  if (e === "flip") return <svg viewBox={"0 0 80 62"} aria-hidden={"true"} {...t}>{<g fill={"none"} stroke={"currentColor"} strokeWidth={"4"} strokeLinecap={"round"} strokeLinejoin={"round"}>{<ellipse cx={"30"} cy={"42"} rx={"25"} ry={"7"} transform={"rotate(-17 30 42)"} />}{<path d={"M6 47c4 20 39 8 48-13M54 36l18-7M25 26c5-13 16-18 29-17m-8-7 9 7-7 8"} />}</g>}</svg>;
  if (e === "pour") return <svg viewBox={"0 0 60 66"} aria-hidden={"true"} {...t}>{<path fill={"currentColor"} d={"m27 9 10-6 8 10 8 3-10 10-8-1-18 24-8-5 12-28Zm-19 38 7 4-9 8Z"} />}{<path d={"M30 58h22M31 50c4 3 11 3 16 0"} fill={"none"} stroke={"currentColor"} strokeWidth={"3"} strokeLinecap={"round"} />}{<path fill={"currentColor"} d={"M8 59c-5 5-2 8 1 7 4 0 5-3-1-7Z"} />}</svg>;
  if (e === "plate") return <svg viewBox={"0 0 80 62"} aria-hidden={"true"} {...t}>{<g fill={"none"} stroke={"currentColor"} strokeWidth={"3.5"} strokeLinecap={"round"} strokeLinejoin={"round"}>{<ellipse cx={"40"} cy={"42"} rx={"31"} ry={"10"} />}{<path d={"M13 47c11 12 44 12 55-1M32 9l8 8 8-8M40 3v14"} />}{<ellipse cx={"40"} cy={"35"} rx={"19"} ry={"6"} />}</g>}</svg>;
  let n = {
    pause: "M8 5v14M16 5v14",
    sound: "M10 5 5 9H2v6h3l5 4V5m4 3a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14",
    muted: "M10 5 5 9H2v6h3l5 4V5m5 4 6 6m0-6-6 6",
    retry: "M19 8a8 8 0 1 0 .5 7M19 3v6h-6",
    check: "M4 12l5 5L20 6",
    clock: "M12 7v5l3 2M9 2h6M12 2v2M21 13a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
    play: "m8 4 12 8-12 8Z"
  };
  return <svg viewBox={"0 0 24 24"} fill={"none"} stroke={"currentColor"} strokeWidth={"1.9"} strokeLinecap={"round"} strokeLinejoin={"round"} aria-hidden={"true"} {...t}>{<path d={n[e] || n.check} />}</svg>;
}
function PancakePresentation({
  scale: e = 1,
  result: t = !1
}) {
  let n = React.useId().replaceAll(":", "");
  let r = Math.max(e, window.innerWidth / 390);
  return <div className={"kitchen-backdrop"} aria-hidden={"true"}>{<svg className={"wood-extension"} width={"100%"} height={"100%"}>{<defs>{<pattern id={n} width={390 * e} height={75.833333 * e} patternUnits={"userSpaceOnUse"} viewBox={"0 0 720 140"}>{<image href={"./assets/perfectcook/BG_01.webp"} width={"720"} height={"1330"} />}</pattern>}</defs>}{<rect width={"100%"} height={"100%"} fill={`url(#${n})`} />}</svg>}{!t && <div className={"kitchen-photo-plane"} style={{
      width: 390 * r,
      height: 720.416667 * r,
      transform: `translate(-50%,-50%) translateY(${-69 * e + 78.541667 * r}px)`
    }}>{[-1, 0, 1].map(o => <img className={o === 0 ? "kitchen-photo" : "kitchen-photo-extension"} src={"./assets/perfectcook/BG_01.webp"} alt={""} style={{
        left: 0,
        top: `${o * 100}%`,
        transform: `scaleY(${o === 0 ? 1 : -1})`
      }} key={o} />)}</div>}</div>;
}
function GameFi({
  heat: e = !1,
  off: t = !1,
  scale: n = 1
}) {
  let r = Math.max(1, window.innerWidth / (390 * n));
  return <img className={"stove-hot"} src={"./assets/perfectcook/BG_02.png"} alt={""} aria-hidden={"true"} style={{
    opacity: e && !t ? 1 : 0,
    transform: `translateX(${1 - r}px) scale(${r})`,
    transformOrigin: "143px 140.29167px"
  }} />;
}
function GamePi() {
  return null;
}
function TossingPan({
  children: e,
  tossing: t,
  shake: n
}) {
  let r = 0.3448275862068966;
  let o = Ee.x - 347.4297701904502 * r;
  let i = Ee.y - 358.33730471257167 * r;
  return <div className={"pan-layer " + (t ? "pan-toss " : "") + (n ? "pan-miss" : "")}>{<svg viewBox={"0 0 390 598"} className={"pan-art"} aria-hidden={"true"}>{<image data-pan-texture={"true"} href={"./assets/perfectcook/Pan.png"} x={o} y={i} width={696 * r} height={1067 * r} transform={`rotate(38 ${Ee.x} ${Ee.y})`} preserveAspectRatio={"xMidYMid meet"} />}</svg>}{e}</div>;
}
function GameAf() {
  return <svg className={"perfect-banner"} width={"220"} height={"58.634361"} viewBox={"47 0 454 121"} aria-hidden={"true"}>{<defs>{<filter id={"perfect-warm"} colorInterpolationFilters={"sRGB"}>{<feColorMatrix type={"matrix"} values={"0.13235294 0.86764706 0 0 0.03062284  0.29411765 0.70588235 0 0 -0.01038062  -0.23529412 0.23529412 1 0 0.00830450  0 0 0 1 0"} />}</filter>}</defs>}{<image href={"./assets/perfectcook/Text_Perfect.png"} width={"547"} height={"149"} filter={"url(#perfect-warm)"} />}</svg>;
}
function Je(e) {
  return Math.max(0, Math.min(1, e));
}
var sf = [[53, 64, 3.4, 0.06], [124, 47, 2.8, 0.14], [83, 112, 3.8, 0.22], [145, 109, 3.2, 0.3], [108, 77, 3.6, 0.38], [58, 133, 2.9, 0.46], [131, 143, 3.5, 0.54], [80, 39, 2.7, 0.61], [39, 97, 3, 0.68], [104, 153, 3.1, 0.73], [153, 76, 2.8, 0.78], [96, 92, 3.2, 0.83], [72, 78, 2.2, 0.18], [124, 116, 2.3, 0.42], [86, 139, 2.1, 0.64], [127, 83, 2.1, 0.76]];
function uf(e, t) {
  let n = (e - t) / 0.105;
  return {
    visible: n > 0,
    grow: Je(n / 0.68),
    pop: Je((n - 0.68) / 0.32),
    pore: n >= 1
  };
}
function cf(e) {
  let t = (o, i, l) => "#" + [0, 1, 2].map(a => Math.round(parseInt(o.slice(1 + a * 2, 3 + a * 2), 16) * (1 - Je(l)) + parseInt(i.slice(1 + a * 2, 3 + a * 2), 16) * Je(l)).toString(16).padStart(2, "0")).join("");
  let n = Je(e.dose);
  let r = Je(e.scorch);
  return {
    top: t(t(t("#ffe8ac", "#e8ad54", n), "#a3693e", r), "#c78b3d", e.warmth || 0),
    rim: t(t("#fff1c6", "#f2ca7a", n), "#bc874c", r),
    edge: t(t("#dfb56a", "#cb8b41", n), "#825334", r),
    spot: t("#c98438", "#77482d", r),
    shine: t("#fff7d8", "#ffe0a0", n),
    firm: Je(n * 2.4)
  };
}
function PancakeSurface({
  surface: e,
  side: t = 0,
  bubbles: n = e,
  firmness: r = e.dose,
  topDown: o = !1
}) {
  let i = {
    ...cf(e),
    firm: Je(r * 2.4)
  };
  let l = e.dose;
  let a = e.scorch;
  return <svg viewBox={"0 0 200 200"} aria-hidden={"true"} data-top-down={o} data-cooking-face={t + 1} data-doneness={l.toFixed(4)} data-scorch={a.toFixed(4)}>{o ? <React.Fragment>{<circle data-food-outline={"true"} cx={"100"} cy={"100"} r={"92"} fill={i.rim} />}{<circle cx={"100"} cy={"100"} r={89 - i.firm * 2} fill={i.top} />}{<circle cx={"100"} cy={"100"} r={"89"} fill={"none"} stroke={i.edge} strokeWidth={0.6 + i.firm * 1.5} opacity={i.firm * 0.38} />}</React.Fragment> : <React.Fragment>{<ellipse cx={"101"} cy={"111"} rx={"92"} ry={"82"} fill={"#283d4e"} opacity={".1"} />}{<ellipse cx={"100"} cy={"104"} rx={"92"} ry={"84"} fill={i.edge} />}{<path d={"M9 101a91 83 0 0 0 182 0v6a91 83 0 0 1-182 0Z"} fill={i.spot} opacity={0.28 + i.firm * 0.24} />}{<ellipse cx={"100"} cy={"96"} rx={"92"} ry={"84"} fill={i.rim} />}{<ellipse cx={"100"} cy={"96"} rx={89 - i.firm * 2} ry={81 - i.firm * 2} fill={i.top} />}{<ellipse cx={"100"} cy={"96"} rx={"89"} ry={"81"} fill={"none"} stroke={i.edge} strokeWidth={0.6 + i.firm * 1.5} opacity={i.firm * 0.38} />}</React.Fragment>}{<g transform={o ? "translate(100 100) scale(1 1.095238095238) translate(-100 -96)" : void 0}>{<path d={"M22 83c5-33 35-61 70-64"} fill={"none"} stroke={i.shine} strokeWidth={4 - i.firm * 1.8} strokeLinecap={"round"} opacity={0.88 - i.firm * 0.35} />}{<g fill={i.spot} opacity={Je((l - 0.3) / 0.7) * 0.22 + a * 0.3} transform={t ? "rotate(142 100 96)" : void 0}>{<path d={"M47 55c9-7 22-4 25 3 3 6-4 10-12 10-13 0-22-5-13-13M125 37c10-2 20 4 17 10-4 6-20 2-21-3-1-3 1-6 4-7M139 91c6-6 17-3 20 3 3 7-7 14-15 11-9-3-10-9-5-14M48 126c8-4 18-1 19 5 1 7-12 10-20 6-6-4-5-8 1-11M95 140c9-6 22-5 26 1 5 8-10 13-22 10-6-2-9-7-4-11"} />}</g>}{<g className={"cooking-bubbles"} transform={t ? "rotate(142 100 96)" : void 0}>{sf.map(([s, u, h, v], g) => {
          let m = uf(n.dose, v);
          if (!m.visible) return null;
          let y = h * (0.28 + 0.72 * m.grow);
          return <g data-bubble={m.pore ? "pore" : m.pop > 0 ? "pop" : "growing"} key={g}>{m.pore ? <React.Fragment>{<ellipse cx={s} cy={u + 0.7} rx={"1.65"} ry={"1.3"} fill={i.shine} opacity={".48"} />}{<ellipse cx={s} cy={u} rx={"1.15"} ry={".85"} fill={i.spot} opacity={".45"} />}</React.Fragment> : <React.Fragment>{<circle cx={s} cy={u} r={y} fill={i.rim} opacity={0.85 * (1 - m.pop)} />}{<circle cx={s} cy={u + 0.45} r={y} fill={"none"} stroke={i.edge} strokeWidth={".75"} opacity={0.35 * (1 - m.pop)} />}{<path d={`M${s - y * 0.65} ${u - y * 0.25}q${y * 0.45} -${y * 0.9} ${y * 1.15} -.15`} stroke={i.shine} strokeWidth={"1.15"} fill={"none"} strokeLinecap={"round"} opacity={1 - m.pop} />}{m.pop > 0 && <circle cx={s} cy={u} r={y + m.pop * 1.8} fill={"none"} stroke={i.rim} strokeWidth={".8"} opacity={(1 - m.pop) * 0.65} />}</React.Fragment>}</g>;
        })}</g>}</g>}</svg>;
}
var GameDf = React.memo(function ({
  handle: t = 47
}) {
  let n = React.useId().replaceAll(":", "");
  let r = o => `url(#${n}-${o})`;
  return <g data-material={"rounded-wood"}>{<defs>{<linearGradient id={`${n}-bar`} gradientUnits={"userSpaceOnUse"} x1={"0"} y1={"-8.5"} x2={"0"} y2={"2.5"}>{<stop stopColor={"#a27249"} />}{<stop offset={".22"} stopColor={"#d3a575"} />}{<stop offset={".43"} stopColor={"#c39160"} />}{<stop offset={".76"} stopColor={"#a16c42"} />}{<stop offset={"1"} stopColor={"#82512f"} />}</linearGradient>}{<linearGradient id={`${n}-handle`} gradientUnits={"userSpaceOnUse"} x1={"-5"} y1={"0"} x2={"4"} y2={"0"}>{<stop stopColor={"#a4754c"} />}{<stop offset={".28"} stopColor={"#d5ac7d"} />}{<stop offset={".5"} stopColor={"#c49364"} />}{<stop offset={".8"} stopColor={"#a57149"} />}{<stop offset={"1"} stopColor={"#805332"} />}</linearGradient>}{<linearGradient id={`${n}-end`} gradientUnits={"userSpaceOnUse"} x1={"29"} y1={"-6"} x2={"34"} y2={"2"}>{<stop stopColor={"#bc9060"} />}{<stop offset={"1"} stopColor={"#875834"} />}</linearGradient>}</defs>}{<ellipse cx={"5"} cy={"10"} rx={"35"} ry={"8"} fill={"#243645"} opacity={".18"} />}{<path d={"M-30 0h60"} fill={"none"} stroke={"#70482e"} strokeWidth={"13"} strokeLinecap={"round"} />}{<path d={"M-30-3h60"} fill={"none"} stroke={r("bar")} strokeWidth={"11"} strokeLinecap={"round"} />}{<path d={"M-29-6.2c14-.7 39-.7 56 0"} fill={"none"} stroke={"#f0cea0"} strokeWidth={".8"} strokeLinecap={"round"} opacity={".48"} />}{<path d={"M-28-2.8c9-1 15 1 23 .3m14-.3c7-.8 12 .7 18 .1M-25 .1c12-.7 15 .5 20 .1"} fill={"none"} stroke={"#795030"} strokeWidth={".45"} strokeLinecap={"round"} opacity={".23"} />}{<ellipse cx={"31"} cy={"-2.8"} rx={"2.3"} ry={"4.3"} fill={r("end")} opacity={".72"} />}{<path d={"M30.5-5.4c1.6 1.3 1.8 3.7.3 5.4"} fill={"none"} stroke={"#704a2d"} strokeWidth={".5"} opacity={".3"} />}{<ellipse cx={".9"} cy={"-1.2"} rx={"6.7"} ry={"3.3"} fill={"#593c28"} opacity={".22"} />}{<path d={`M0-2v-${t}`} fill={"none"} stroke={"#785132"} strokeWidth={"11"} strokeLinecap={"round"} />}{<path d={`M-.7-3v-${t - 1}`} fill={"none"} stroke={r("handle")} strokeWidth={"8.6"} strokeLinecap={"round"} />}{<path d={`M-2.6-8v-${Math.max(0, t - 9)}`} fill={"none"} stroke={"#f2d2a6"} strokeWidth={".65"} strokeLinecap={"round"} opacity={".43"} />}{<path d={`M1-9q-.6 -${Math.max(0, (t - 12) * 0.5)} .2 -${Math.max(0, t - 12)}`} fill={"none"} stroke={"#805333"} strokeWidth={".45"} strokeLinecap={"round"} opacity={".24"} />}</g>;
});
function qt(e) {
  return Math.max(0, Math.min(1, e));
}
function On(e) {
  return 1 - Math.pow(1 - qt(e), 3);
}
function ff(e, t, n) {
  return e + (t - e) * n;
}
var h1 = [[111, 220, 1], [120, 204, 1.2], [132, 191, 0.9], [147, 184, 1.1], [170, 177, 0.8], [203, 178, 1.1], [222, 184, 1], [249, 197, 1.4], [267, 213, 0.8], [281, 232, 1.1], [275, 252, 1.3], [260, 269, 0.8], [243, 282, 1], [216, 292, 0.8], [189, 292, 1.1], [160, 286, 0.8], [138, 275, 1.1], [119, 255, 1.3], [136, 232, 0.8], [157, 213, 1], [175, 199, 0.9], [210, 196, 0.8], [235, 211, 0.7], [257, 245, 0.8], [218, 274, 1.1], [177, 270, 0.7], [151, 250, 0.8], [135, 210, 0.7]];
function m1(e = 2600) {
  let t = Math.max(0, e);
  let n = On((t - 40) / 210);
  let r = ff(-78, 0, n);
  let o = 1;
  let i = 1;
  if (t > 250 && t < 390) {
    let s = (t - 250) / 140;
    r = -6 * Math.sin(s * Math.PI);
    o = 1 + 0.025 * Math.sin(s * Math.PI);
    i = 1 - 0.035 * Math.sin(s * Math.PI);
  }
  let l = On((t - 720) / 400);
  let a = ff(-60, 0, l);
  t > 1120 && t < 1320 && (a = -3 * Math.sin((t - 1120) / 200 * Math.PI));
  return {
    plate: On(t / 300),
    cake: qt((t - 40) / 180),
    y: r,
    sx: o,
    sy: i,
    butter: qt((t - 720) / 110),
    by: a,
    syrup: On((t - 1310) / 620),
    drip: On((t - 1660) / 560),
    shine: On((t - 2070) / 280)
  };
}
function GameG1({
  time: e = 7000,
  id: t = "serving",
  background: n = !1
}) {
  let r = m1(e);
  let o = a => `url(#${t}-${a})`;
  let i = "M105 153Q106 149 111 150L290 157 297 372 108 371Z";
  let l = <g opacity={r.cake} transform={`translate(195 ${240 + r.y}) scale(${r.sx} ${r.sy}) translate(-195 -240)`}>{<path d={"M86 233C85 190 135 163 193 162c60-1 111 29 112 72l1 15c1 43-49 77-110 77-62 0-111-33-110-76Z"} fill={o("crumb")} />}{<g fill={"#ba7d39"} opacity={".3"}>{[[120, 291], [138, 303], [151, 307], [171, 314], [187, 315], [210, 315], [226, 310], [248, 302], [268, 291], [283, 278]].map(([a, s], u) => <ellipse cx={a} cy={s} rx={u % 3 === 0 ? 1.3 : 0.8} ry={".75"} key={u} />)}</g>}{<path d={"M86 233C85 190 134 160 193 159c60-1 110 29 112 73 2 43-47 77-109 78-62 0-109-33-110-77Z"} fill={"#f6d38c"} />}{<path d={"M92 231c1-39 46-67 102-67 57 0 102 28 105 69 1 40-45 70-103 71-58 0-104-31-104-73Z"} fill={o("toast")} />}{<path d={"M103 224c8-31 41-52 79-54"} fill={"none"} stroke={"#f9d58a"} strokeWidth={"3"} strokeLinecap={"round"} opacity={".8"} />}{<path d={"M115 240c-7-13 0-29 13-37 9-5 20-2 27-9 16-13 40-10 48-2 10 9 27 5 37 16 8 10 2 22 13 32 11 9 5 24-12 33-11 6-21-1-33 6-20 11-47 4-55-8-6-10-29-7-38-31Z"} fill={"#a75b26"} opacity={".09"} />}{<path d={"M117 258c5 4 7 5 12 6m8-65 8-5m89 82 8-3m16-56 5 6"} stroke={"#f4c877"} strokeWidth={"5"} strokeLinecap={"round"} opacity={".45"} />}{<g fill={"#8e4c22"} opacity={".31"}>{h1.map(([a, s, u], h) => <ellipse cx={a} cy={s} rx={u} ry={u * 0.65} key={h} />)}</g>}{<g opacity={r.syrup * 0.64} transform={`translate(197 236) scale(${0.12 + 0.88 * r.syrup}) translate(-197 -236)`}>{<path d={"M166 226c-1-10 10-13 24-11 14-4 33-2 43 5 9 6 15 15 12 23-3 10-20 11-30 17-11 6-28-1-40 1-15 0-21-11-16-21 3-5 7-8 7-14Z"} fill={o("syrup")} />}{<path d={"M170 227c-2-7 3-12 10-12m40 2c9-1 17 4 20 9"} fill={"none"} stroke={"#ffe1a0"} strokeWidth={"2"} strokeLinecap={"round"} opacity={".65"} />}</g>}{<g opacity={r.drip * 0.8}>{<path d={"M229 256c-5 16 9 26 9 43v12c0 7 8 9 10 2 3-10-1-18-5-25-7-12-10-22-7-31Z"} fill={o("syrup")} transform={`translate(233 256) scale(1 ${r.drip}) translate(-233 -256)`} />}{<path d={"M240 297v12"} stroke={"#f1bd65"} strokeWidth={"2"} strokeLinecap={"round"} opacity={".62"} transform={`translate(233 256) scale(1 ${r.drip}) translate(-233 -256)`} />}</g>}{<path d={"M180 224c9-10 23-9 33-3 12 5 13 16 3 22-9 5-17 2-27 4-10 1-17-7-14-14Z"} fill={"#f8d77c"} opacity={r.butter * 0.45} />}{<ellipse cx={"198"} cy={"239"} rx={"24"} ry={"12"} fill={"#ae692a"} opacity={r.butter * 0.17} />}{<g opacity={r.butter} transform={`translate(0 ${r.by})`}>{<path d={"m178 219 11 20 1 6 27-10v-8Z"} fill={"#e4bc5b"} />}{<path d={"m178 219 11 20 1 6-11-19Z"} fill={"#f2d071"} />}{<path d={"M179 215l22-7q3-1 5 2l10 14q3 4-1 5l-24 9q-3 1-5-2l-9-16q-2-4 2-5Z"} fill={o("butter")} />}{<path d={"m181 218 21-7"} stroke={"#fff9d6"} strokeWidth={"2.5"} strokeLinecap={"round"} />}</g>}{<path d={"M262 188c8 5 16 12 20 20"} stroke={"#f9d98c"} strokeWidth={"2"} strokeLinecap={"round"} fill={"none"} opacity={r.shine * 0.7} />}</g>;
  return <svg className={"serving-art"} viewBox={"0 0 390 598"} xmlns={"http://www.w3.org/2000/svg"} role={"img"} aria-label={"A golden pancake with butter and a little maple syrup on a ceramic plate"}>{<defs>{<clipPath id={`${t}-cloth-clip`}>{<path d={i} />}</clipPath>}{<linearGradient id={`${t}-crumb`} x1={"0"} y1={"0"} x2={"0"} y2={"1"}>{<stop stopColor={"#f0c67e"} />}{<stop offset={".55"} stopColor={"#f6d793"} />}{<stop offset={"1"} stopColor={"#e1b36d"} />}</linearGradient>}{<radialGradient id={`${t}-toast`} cx={"43%"} cy={"35%"} r={"70%"}>{<stop stopColor={"#edb76a"} />}{<stop offset={".55"} stopColor={"#c98034"} />}{<stop offset={".88"} stopColor={"#a55d24"} />}{<stop offset={"1"} stopColor={"#d29951"} />}</radialGradient>}{<linearGradient id={`${t}-syrup`} x1={".2"} y1={"0"} x2={".7"} y2={"1"}>{<stop stopColor={"#d89736"} />}{<stop offset={".65"} stopColor={"#bc6f22"} />}{<stop offset={"1"} stopColor={"#a95f20"} />}</linearGradient>}{<linearGradient id={`${t}-butter`} x1={"0"} y1={"0"} x2={"1"} y2={"1"}>{<stop stopColor={"#fff4b6"} />}{<stop offset={"1"} stopColor={"#f5d975"} />}</linearGradient>}{<linearGradient id={`${t}-linen`} x1={"0"} y1={"0"} x2={"1"} y2={".8"}>{<stop stopColor={"#d6d3ca"} />}{<stop offset={".28"} stopColor={"#bcbcb7"} />}{<stop offset={".55"} stopColor={"#d1d0c9"} />}{<stop offset={".84"} stopColor={"#b2b1ac"} />}{<stop offset={"1"} stopColor={"#93938f"} />}</linearGradient>}{<linearGradient id={`${t}-linen-fold`} x1={"0"} y1={"0"} x2={"1"} y2={"0"}>{<stop stopColor={"#7c7e7b"} stopOpacity={"0"} />}{<stop offset={".43"} stopColor={"#7c7e7b"} stopOpacity={".22"} />}{<stop offset={".48"} stopColor={"#eeeae0"} stopOpacity={".65"} />}{<stop offset={".68"} stopColor={"#eeeae0"} stopOpacity={"0"} />}</linearGradient>}{<linearGradient id={`${t}-fold-corner`} x1={".1"} y1={"0"} x2={".8"} y2={"1"}>{<stop stopColor={"#c3c2bc"} />}{<stop offset={".58"} stopColor={"#dedbd2"} />}{<stop offset={"1"} stopColor={"#8f918d"} />}</linearGradient>}{<pattern id={`${t}-weave`} patternUnits={"userSpaceOnUse"} width={"4"} height={"4"}>{<path d={"M0 .6H4M.7 0V4"} fill={"none"} stroke={"#f5f0e5"} strokeWidth={".35"} opacity={".24"} />}{<path d={"M0 2.4H4M2.7 0V4"} fill={"none"} stroke={"#6d716e"} strokeWidth={".25"} opacity={".17"} />}</pattern>}{<radialGradient id={`${t}-plate-shadow`}>{<stop offset={".6"} stopColor={"#70533a"} stopOpacity={".2"} />}{<stop offset={"1"} stopColor={"#70533a"} stopOpacity={"0"} />}</radialGradient>}{<linearGradient id={`${t}-plate-foot`} x1={".2"} y1={"0"} x2={".7"} y2={"1"}>{<stop stopColor={"#c8c1b2"} />}{<stop offset={".6"} stopColor={"#bcb5a6"} />}{<stop offset={".86"} stopColor={"#d6cfbf"} />}{<stop offset={"1"} stopColor={"#968e7e"} />}</linearGradient>}{<linearGradient id={`${t}-porcelain`} x1={".15"} y1={"0"} x2={".65"} y2={"1"}>{<stop stopColor={"#fffaeb"} />}{<stop offset={".35"} stopColor={"#ece7dc"} />}{<stop offset={".6"} stopColor={"#dcd7cb"} />}{<stop offset={".85"} stopColor={"#f8f1e1"} />}{<stop offset={"1"} stopColor={"#e4dac6"} />}</linearGradient>}{<linearGradient id={`${t}-rim-line`} x1={".1"} y1={"0"} x2={".75"} y2={"1"}>{<stop stopColor={"#fffdf2"} />}{<stop offset={".38"} stopColor={"#f1ebdf"} />}{<stop offset={".65"} stopColor={"#aaa394"} />}{<stop offset={"1"} stopColor={"#f2eadb"} />}</linearGradient>}{<linearGradient id={`${t}-well-edge`} x1={".2"} y1={"0"} x2={".6"} y2={"1"}>{<stop stopColor={"#bab5aa"} />}{<stop offset={".5"} stopColor={"#e2dcd0"} />}{<stop offset={"1"} stopColor={"#fff8e9"} />}</linearGradient>}{<radialGradient id={`${t}-well`} cx={"38%"} cy={"25%"} r={"85%"}>{<stop stopColor={"#f5f0e4"} />}{<stop offset={".7"} stopColor={"#e7decb"} />}{<stop offset={"1"} stopColor={"#d4c5aa"} />}</radialGradient>}{<radialGradient id={`${t}-food-shadow`}>{<stop offset={".55"} stopColor={"#765832"} stopOpacity={".18"} />}{<stop offset={"1"} stopColor={"#765832"} stopOpacity={"0"} />}</radialGradient>}{<mask id={`${t}-confetti-clear`} maskUnits={"userSpaceOnUse"} x={"0"} y={"0"} width={"390"} height={"598"}>{<rect width={"390"} height={"598"} fill={"white"} />}{<ellipse cx={"195"} cy={"241"} rx={"122"} ry={"97"} fill={"black"} />}{<rect x={"108"} y={"451.5"} width={"174"} height={"76"} rx={"27"} fill={"black"} />}</mask>}</defs>}{n && <rect width={"390"} height={"598"} fill={"#f1f4f1"} />}{<KitchenSteam time={e} layer={"back"} />}{<g data-serving-hero={"true"}>{<g opacity={r.plate} transform={`translate(0 ${10 * (1 - r.plate)})`}>{<g transform={"rotate(-12 202 269)"} data-material={"folded-linen"}>{<path d={i} fill={o("linen")} />}{<g clipPath={o("cloth-clip")}>{<path d={"m108 152 5 213 180 2 4 5-189-1Z"} fill={"#7b7d79"} opacity={".3"} />}{<path d={"m110 153 177 6 4 205-176 1Z"} fill={"none"} stroke={"#ebe8df"} strokeWidth={"1.1"} opacity={".7"} />}{<path d={"M124 154 129 367M135 154 140 367M272 157 278 367"} stroke={"#858983"} strokeWidth={"2.2"} opacity={".4"} />}{<path d={"M121 155 126 366M139 155 144 367M269 159 275 367"} stroke={"#e8e5db"} strokeWidth={".8"} opacity={".6"} />}{<path d={"m116 159 5 199 164 1"} fill={"none"} stroke={"#777e76"} strokeWidth={".85"} strokeDasharray={"2.2 2.8"} strokeLinecap={"round"} opacity={".55"} />}{<path d={"m112 154 171 5 11 203-177 2Z"} fill={o("weave")} />}{<path d={"m215 152 43 2-55 219-42-1Z"} fill={o("linen-fold")} />}{<path d={"m266 326 31 46-44-1Z"} fill={"#6d736c"} opacity={".28"} />}{<path d={"m268 325 24 43-39 2q16-20 15-45Z"} fill={o("fold-corner")} />}{<path d={"m269 327 21 38-32 2"} fill={"none"} stroke={"#f5f1e6"} strokeWidth={".8"} opacity={".5"} />}</g>}</g>}{<ellipse cx={"198"} cy={"284"} rx={"141"} ry={"101"} fill={o("plate-shadow")} />}{<g data-material={"ivory-ceramic"}>{<ellipse cx={"195"} cy={"272"} rx={"145"} ry={"110"} fill={o("plate-foot")} />}{<ellipse cx={"195"} cy={"266"} rx={"145"} ry={"108"} fill={o("porcelain")} />}{<ellipse cx={"195"} cy={"265"} rx={"141.5"} ry={"104.5"} fill={"none"} stroke={o("rim-line")} strokeWidth={"2.2"} />}{<ellipse cx={"195"} cy={"265"} rx={"124"} ry={"89.5"} fill={o("well-edge")} />}{<ellipse cx={"195"} cy={"265"} rx={"120"} ry={"86"} fill={o("well")} />}{<path d={"M55 266c0-55 62-102 140-103-75 3-132 47-136 101-1 3-3 6-4 2Z"} fill={"#fffdf5"} opacity={".72"} />}{<path d={"M87 331c26 23 64 38 109 38 43 0 83-16 106-40-22 27-64 44-106 44-46 0-84-16-109-42Z"} fill={"#fff9e9"} opacity={".7"} />}{<path d={"M57 292c20 51 76 82 139 82 65 0 123-36 139-85-13 53-72 88-140 88-65 0-122-32-138-85Z"} fill={"#aaa292"} opacity={".2"} />}</g>}{<ellipse cx={"198"} cy={"277"} rx={104 + 5 * r.cake} ry={"63"} fill={o("food-shadow")} opacity={0.6 + 0.4 * r.cake} />}</g>}{l}</g>}{<g mask={o("confetti-clear")}>{<KitchenSteam time={e} layer={"front"} />}</g>}</svg>;
}
function KitchenSteam({
  time: e,
  layer: t
}) {
  let n = ["#df8066", "#e8b24e", "#91b58d", "#7498ac", "#efc873", "#c1a2b5"];
  let r = l => {
    let a = Math.sin(l * 127.1 + 31.7) * 43758.5453;
    return a - Math.floor(a);
  };
  let o = t === "back" ? 0 : 84;
  let i = t === "back" ? 84 : 108;
  return <g className={`result-confetti confetti-${t}`} aria-hidden={"true"}>{Array.from({
      length: i - o
    }, (l, a) => {
      let s = a + o;
      let u = r(s + 1);
      let h = r(s + 105);
      let v = r(s + 240);
      let g = 2180 + s % 3 * 115 + u * 105;
      let m = (e - g) / 1000;
      let y = 2.9 + h * 0.5;
      if (m <= 0 || m >= y) return null;
      let C = s * 2.3999632297 + (h - 0.5) * 0.35;
      let I = 120 + 155 * u;
      let d = 1 - Math.exp(-m * (2.8 + h));
      let c = Math.sin(m * (2 + v) + s) * 8 * qt(m);
      let f = t === "front" ? 1.12 : 0.65 + v * 0.26;
      let k = 195 + Math.cos(C) * I * d + c;
      let N = 250 + Math.sin(C) * I * d + 26 * m * m;
      let x = qt(m / 0.11) * qt((y - m) / 0.85) * (t === "front" ? 1 : 0.68 + v * 0.25);
      let S = qt(0.38 + Math.abs(Math.cos(m * (2.2 + v) + s)) * 0.62);
      let M = s * 31 + (s % 2 ? 1 : -1) * (70 + h * 120) * m;
      let z = n[s % n.length];
      return <g opacity={x} transform={`translate(${k} ${N}) rotate(${M}) scale(${f * S} ${f})`} key={s}>{s % 7 === 0 ? <path d={"M-4-11C7-9-8-1 3 2S-1 9 4 12"} fill={"none"} stroke={z} strokeWidth={"3.4"} strokeLinecap={"round"} /> : s % 5 === 0 ? <ellipse rx={"3.7"} ry={"4.5"} fill={z} /> : <rect x={"-3.3"} y={"-5.5"} width={"6.6"} height={8 + h * 5} rx={"1.25"} fill={z} />}</g>;
    })}</g>;
}
function KitchenMotion({
  paused: e = !1,
  onSettled: t
}) {
  let n = React.useRef(0);
  let r = React.useRef(!1);
  let [o, i] = React.useState(0);
  React.useEffect(() => {
    let l;
    let a = performance.now();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      n.current = 7000;
      i(7000);
      t?.(!0);
      return;
    }
    let u = h => {
      e || (n.current = Math.min(6300, n.current + Math.min(100, h - a)), i(n.current));
      a = h;
      n.current >= 2600 && !r.current && (r.current = !0, t?.(!0));
      n.current < 6300 && (l = requestAnimationFrame(u));
    };
    l = requestAnimationFrame(u);
    return () => cancelAnimationFrame(l);
  }, [e, t]);
  return <div className={"serving-scene"} data-art-time={Math.round(o)} data-settled={o >= 2600}>{<GameG1 time={o} />}</div>;
}
var mf = Object.freeze({
  dose: 0.9,
  scorch: 0,
  clock: 0,
  heat: 0
});
function PancakePreview({
  frame: e,
  scale: t = 1,
  cfg: n = {}
}) {
  return <section className={"kitchen idle-kitchen"} aria-label={"Pancake bubbling, steaming and flipping preview"} data-idle-mode={e.mode} data-idle-phase={e.phase} data-idle-time={e.time.toFixed(2)} data-idle-blocked={e.blocked} style={{
    opacity: e.opacity
  }}>{<PancakePresentation scale={t} />}{<div className={"scene"} style={{
      "--scene-scale": t,
      transform: `translate(-50%,-50%) scale(${t})`
    }}>{<p className={"cue"} role={"status"}>{"make a pancake"}</p>}{<GamePi />}{<div className={"stove-layer"}>{<GameFi scale={t} off={!0} />}</div>}{<div className={"idle-pan-motion"} style={{
        transform: `translateY(${e.panY}px) rotate(${e.panAngle}deg)`
      }}>{<TossingPan>{<div className={"idle-shadow"} style={{
            opacity: e.shadowOpacity,
            transform: `translate(-50%,-50%) scale(${e.shadowScale})`
          }} />}</TossingPan>}</div>}{<div className={"idle-pancake"} style={{
        transform: `translate(calc(-50% + ${e.foodX}px),calc(-50% + ${e.foodY}px)) scaleY(${e.foodScaleY})`
      }}>{<div className={"idle-food-rotor"} style={{
          transform: `rotateX(${e.foodAngle}deg)`
        }}>{<div className={"idle-food-face"}>{<PancakeSurface topDown={!0} surface={mf} bubbles={{
              dose: e.bubbleDose
            }} side={0} />}</div>}{<div className={"idle-food-face idle-food-back"}>{<PancakeSurface topDown={!0} surface={mf} bubbles={{
              dose: e.bubbleDose
            }} side={1} />}</div>}</div>}{<div className={"idle-food-edge"} style={{
          opacity: e.edgeOpacity
        }} />}</div>}{<svg className={"idle-steam"} viewBox={"0 0 390 598"} style={{
        opacity: e.steam
      }} data-steam={e.steam.toFixed(3)}>{[0, 1, 2].map(r => {
          let o = (e.steamTime + r * 470) % 1600 / 1600;
          return <path d={`M${168 + r * 24} 211q-9 -12 0 -25t0 -25`} fill={"none"} stroke={"#fffaf0"} strokeWidth={"3.5"} strokeLinecap={"round"} style={{
            opacity: Math.sin(Math.PI * o) * 0.72,
            transform: `translate(${Math.sin(o * Math.PI * 2 + r) * 3}px,${-o * 34}px)`
          }} key={r} />;
        })}</svg>}</div>}</section>;
}
function Lr(e) {
  return Math.max(0, Math.min(1, e));
}
function Tr(e) {
  e = Lr(e);
  return e * e * (3 - 2 * e);
}
var gi = [[0, 0, 0], [3050, 0, 0], [3300, 6, -2.4], [3440, -7, 2], [3700, 0, 0], [4120, 0, 0], [4190, 4, -0.8], [4300, -1, 0.25], [4450, 0, 0], [5800, 0, 0]];
function qa(e = 0, t = !1) {
  if (t) return {
    phase: "rest",
    panY: 0,
    panAngle: 0,
    foodX: 0,
    foodY: 0,
    foodAngle: 0,
    foodScaleY: 1,
    shadowScale: 1,
    shadowOpacity: 0.16,
    edgeOpacity: 0,
    bubbleDose: 0.7,
    steam: 0,
    steamTime: 0
  };
  let n = (e % 5800 + 5800) % 5800;
  let r = Math.floor(e / 5800) % 2 * 180;
  let o = 0;
  let i = 0;
  for (let y = 1; y < gi.length; y++) if (n <= gi[y][0]) {
    let C = gi[y - 1];
    let I = gi[y];
    let d = Tr((n - C[0]) / (I[0] - C[0]));
    o = C[1] + (I[1] - C[1]) * d;
    i = C[2] + (I[2] - C[2]) * d;
    break;
  }
  let l = n < 1800 ? "bubbling" : n < 3050 ? "steaming" : n >= 4450 ? "rest" : n < 3300 ? "windup" : n < 4120 ? "flight" : "landing";
  let a = 0;
  let s = o;
  let u = r;
  let h = 1;
  if (n >= 3300 && n < 4120) {
    let y = (n - 3300) / 820;
    s = 6 * (1 - y) - 96 * 4 * y * (1 - y);
    a = 4 * Math.sin(Math.PI * y);
    u = r + 180 * Tr(y);
  } else if (n >= 4120 && (u = r + 180, n < 4450)) {
    let y = (n - 4120) / 330;
    s = o - 8 * Math.sin(Math.PI * y) * Math.exp(-1.5 * y);
    h = 1 - 0.05 * Math.sin(Math.PI * Lr(y / 0.34));
  }
  let v = Lr((o - s) / 96);
  let g = 0.08 + 0.83 * Lr(n / 2600);
  let m = Tr((n - 1350) / 650) * (1 - Tr((n - 3000) / 450));
  return {
    bubbleDose: g,
    steam: m,
    steamTime: n,
    phase: l,
    panY: o,
    panAngle: i,
    foodX: a,
    foodY: s,
    foodAngle: u,
    foodScaleY: h,
    shadowScale: 1 - v * 0.27,
    shadowOpacity: 0.16 - v * 0.09,
    edgeOpacity: Lr((Math.abs(Math.sin(u * Math.PI / 180)) - 0.99) / 0.01) * 0.75
  };
}
function vf() {
  let e = "setup";
  let t = 0;
  let n = !1;
  let r = !1;
  let o = !0;
  let i = !0;
  let l = !1;
  let a = null;
  let s = 0;
  let u = null;
  let h = () => !o || n && !i;
  function v() {
    e = "exiting";
    s = 0;
    u = qa(t, l);
  }
  function g() {
    if (!r || !n || e !== "waiting") return;
    let m = qa(t, l);
    ["flight", "landing"].includes(m.phase) ? a = Math.floor(t / 5800) * 5800 + 4450 : v();
  }
  return {
    configure(m, y = !0, C = !1) {
      o = y;
      l = C;
      e = m ? "waiting" : "playing";
    },
    ready() {
      r = !0;
      g();
    },
    requestStart() {
      e === "playing" || n || (n = !0, i = !0, g());
    },
    setVisible(m) {
      o = m;
    },
    setHostActive(m) {
      i = m;
    },
    advance(m) {
      if (e === "playing" || e === "setup" || h() || !Number.isFinite(m) || m <= 0) return !1;
      let y = Math.min(m, 80);
      if (e === "waiting") t += y, a !== null && t >= a && (t = a, v());else if (e === "exiting" && (s = Math.min(220, s + y), s === 220)) return e = "playing", !0;
      return !1;
    },
    get active() {
      return e !== "playing";
    },
    frame() {
      let m = e === "exiting" ? Tr(s / 220) : e === "playing" ? 1 : 0;
      let y = e === "exiting" ? {
        ...u,
        panY: u.panY * (1 - m),
        panAngle: u.panAngle * (1 - m),
        foodX: u.foodX * (1 - m),
        foodY: u.foodY * (1 - m),
        foodScaleY: u.foodScaleY + (1 - u.foodScaleY) * m
      } : qa(t, l);
      return {
        mode: e,
        time: t,
        requested: n,
        blocked: h(),
        opacity: 1 - m,
        ...y
      };
    }
  };
}
var Ja = {
  pour: {
    file: "./assets/audio/pour.wav",
    seconds: 3.2,
    loop: !0,
    gain: 1.0170270321283832,
    startOffset: 0.225,
    attackSeconds: 0.012
  },
  pourEnd: {
    file: "./assets/audio/pourEnd.wav",
    seconds: 0.42,
    loop: !1,
    gain: 1.0170270321283832
  },
  spread: {
    file: "./assets/audio/spread.wav",
    seconds: 4.06,
    loop: !0,
    gain: 1.4125375446227544
  },
  sizzle: {
    file: "./assets/audio/sizzle.wav",
    seconds: 5.32,
    loop: !0,
    gain: 1.4125375446227544
  },
  ready: {
    file: "./assets/audio/ready.wav",
    seconds: 0.82,
    loop: !1,
    gain: 0.7062687723113772
  },
  flip: {
    file: "./assets/audio/flip.wav",
    seconds: 0.175,
    loop: !1,
    gain: 1.2006569129293412
  },
  land: {
    file: "./assets/audio/land.wav",
    seconds: 0.525,
    loop: !1,
    gain: 0.5650150178491018
  },
  plate: {
    file: "./assets/audio/plate.wav",
    seconds: 2.35,
    loop: !1,
    gain: 1.0170270321283832
  },
  success: {
    file: "./assets/audio/success.wav",
    seconds: 1.2,
    loop: !1,
    gain: 1.4125375446227544
  },
  fail: {
    file: "./assets/audio/fail.wav",
    seconds: 0.62,
    loop: !1,
    gain: 1.4125375446227544
  },
  sizeMatch: {
    file: "./assets/audio/ready.wav",
    seconds: 0.415,
    loop: !1,
    gain: 0.7062687723113772,
    startOffset: 0.405
  }
};
function yf() {
  let e = null;
  let t = !0;
  let n = !1;
  let r = !1;
  let o = null;
  let i = null;
  let l = 0;
  let a = new Map();
  let s = new Set();
  let u = new Map();
  let h = new AbortController();
  let v = Object.fromEntries(Object.entries(Ja).map(([x, S]) => [x, fetch(S.file, {
    signal: h.signal
  }).then(M => M.ok ? M.arrayBuffer() : null).catch(() => null)]));
  function g() {
    clearTimeout(i);
    i = null;
    t && n && e?.state === "suspended" && e.resume().then(() => {
      (!t || r) && e?.state === "running" && e.suspend().catch(() => {});
    }).catch(() => {});
  }
  function m(x) {
    if (!(!x || !t || r)) try {
      if (!e) {
        let S = window.AudioContext || window.webkitAudioContext;
        if (!S) return;
        e = new S();
        for (let [M, z] of Object.entries(v)) z.then(L => L && !r ? e.decodeAudioData(L) : null).then(L => {
          L && !r && a.set(M, L);
        }).catch(() => {});
      }
      n = !0;
      g();
    } catch {}
  }
  function y(x) {
    if (r || !t || !n || e?.state !== "running" || !a.has(x)) return null;
    let S = Ja[x];
    let M = e.createBufferSource();
    let z = e.createGain();
    let L = e.currentTime;
    M.buffer = a.get(x);
    M.loop = S.loop;
    z.gain.setValueAtTime(S.loop ? 0 : S.gain, L);
    S.loop && z.gain.linearRampToValueAtTime(S.gain, L + (S.attackSeconds ?? 0.07));
    M.connect(z).connect(e.destination);
    let re = {
      kind: x,
      source: M,
      gain: z,
      stopping: !1
    };
    s.add(re);
    S.loop && u.set(x, re);
    M.onended = () => {
      s.delete(re);
      M.disconnect();
      z.disconnect();
      u.get(x) === re && u.delete(x);
    };
    M.start(0, S.startOffset || 0);
    return re;
  }
  function C(x) {
    if (!x || x.stopping) return;
    x.stopping = !0;
    let S = e.currentTime;
    x.gain.gain.cancelScheduledValues(S);
    x.gain.gain.setTargetAtTime(0, S, 0.012);
    try {
      x.source.stop(S + 0.05);
    } catch {}
  }
  function I(x, S) {
    let M = u.get(x);
    S ? M || y(x) : C(M);
  }
  function d() {
    l = 0;
    for (let x of s) C(x);
    clearTimeout(i);
    i = null;
    e?.state === "running" && (i = setTimeout(() => {
      i = null;
      e?.state === "running" && e.suspend().catch(() => {});
    }, 70));
  }
  function c(x) {
    t = !!x;
    t ? g() : d();
  }
  function f(x, S, M) {
    let z = {
      phase: x.phase,
      held: x.held,
      spread: x.spread,
      attempts: x.attempts,
      green: x.phase === "bake" && x.cursor >= 0.4 && x.cursor <= 0.78,
      settled: !!S
    };
    let L = o;
    if (o = z, r || !t || !M || !n) {
      l = 0;
      return;
    }
    if (L) {
      if (L.held && !z.held && z.phase === "pourSettle" && y("pourEnd"), z.phase !== L.phase && (z.phase === "sizeMatch" && y("sizeMatch"), z.phase === "toss" && y("flip"), z.phase === "finishBake" && y("land"), z.phase === "complete" && y("plate"), z.phase === "sizeMiss" || z.phase === "flipMiss")) {
        for (let re of s) C(re);
        y("fail");
      }
      z.green && !L.green && y("ready");
      z.phase === "complete" && z.settled && !L.settled && y("success");
      z.phase === "spread" && L.phase === "spread" && z.spread > L.spread + 1e-7 && (l = performance.now() + 110);
    }
    I("pour", z.phase === "pour" && z.held);
    I("spread", z.phase === "spread" && performance.now() < l);
    I("sizzle", z.phase === "bake" || z.phase === "finishBake");
  }
  function k() {
    d();
    o = null;
  }
  function N() {
    r = !0;
    t = !1;
    d();
    clearTimeout(i);
    h.abort();
    e?.close().catch(() => {});
    e = null;
    a.clear();
  }
  return {
    unlock: m,
    setActive: c,
    sync: f,
    reset: k,
    destroy: N
  };
}
var GameV1 = React.memo(GameFi);
var GameY1 = React.memo(GamePi);
var MemoizedPancakeSurface = React.memo(PancakeSurface, (e, t) => e.surface.dose === t.surface.dose && e.surface.scorch === t.surface.scorch && e.firmness === t.firmness && e.side === t.side);
function App() {
  let e = React.useRef(li());
  let t = React.useRef(vf());
  let n = React.useRef(null);
  let r = React.useRef(null);
  let o = React.useRef(null);
  let i = React.useRef(null);
  let l = React.useRef(performance.now());
  let a = React.useRef(null);
  let s = React.useRef({
    ready: !1,
    hostActive: !0,
    visible: !document.hidden,
    manualPause: !1
  });
  let [currentRound, setCurrentRound] = React.useState({
    ...e.current
  });
  let [previewFrame, setPreviewFrame] = React.useState(t.current.frame());
  let [settings, setSettings] = React.useState({});
  let [displayScale, setDisplayScale] = React.useState(1);
  let [d, c] = React.useState(!1);
  let [f, k] = React.useState(!1);
  let N = () => s.current.ready && s.current.hostActive && s.current.visible && !s.current.manualPause;
  let x = () => N() && !t.current.active;
  function S() {
    t.current.active ? setPreviewFrame(t.current.frame()) : setCurrentRound({
      ...e.current
    });
    c(!N());
  }
  function M() {
    let E = performance.now();
    s.current.ready && (t.current.active ? t.current.advance(E - l.current) : N() && tf(e.current, E - l.current));
    l.current = E;
  }
  function z(E) {
    let O = E.current;
    if (E.current = null, O && O.id !== null) try {
      O.el.hasPointerCapture(O.id) && O.el.releasePointerCapture(O.id);
    } catch {}
  }
  function L() {
    z(o);
    z(i);
    ui(e.current);
    si(e.current, {
      cancelled: !0
    });
  }
  function re(E) {
    M();
    s.current.hostActive = E;
    s.current.manualPause = !1;
    t.current.setHostActive(E);
    a.current?.setActive(E && s.current.visible);
    L();
    l.current = performance.now();
    S();
  }
  function Dn(E) {
    x() && (M(), E(e.current), S());
  }
  React.useEffect(() => {
    a.current = yf();
    let E = Ce => {
      x() && a.current?.unlock(Ce.isTrusted);
    };
    let O = () => a.current?.setActive(x());
    addEventListener("pointerdown", E, !0);
    addEventListener("keydown", E, !0);
    addEventListener("focus", O);
    let J = () => {
      L();
      let Ce = getComputedStyle(document.querySelector(".kitchen"));
      setDisplayScale(Math.min((innerWidth - parseFloat(Ce.paddingLeft) - parseFloat(Ce.paddingRight)) / 390, (innerHeight - parseFloat(Ce.paddingTop) - parseFloat(Ce.paddingBottom)) / 598));
    };
    J();
    addEventListener("resize", J);
    n.current = window.PlayableHostV1(window, {
      start: () => {
        M();
        s.current.hostActive = !0;
        t.current.requestStart();
        S();
      },
      phase: () => t.current.active ? "idle" : e.current.phase,
      activity: re
    });
    t.current.configure(n.current.enabled, !document.hidden, matchMedia("(prefers-reduced-motion: reduce)").matches);
    let At = !0;
    fetch("./game.config.json").then(Ce => Ce.ok ? Ce.json() : {}).catch(() => ({})).then(Ce => {
      if (!At) return;
      let wi = {};
      for (let An of [...(Ce.texts || []), ...(Ce.tweaks || [])]) wi[An.id] = An.value;
      for (let An of Ce.images || []) wi[An.id] = An.path;
      setSettings(wi);
      s.current.ready = !0;
      t.current.ready();
      l.current = performance.now();
      S();
    });
    let tn;
    let is = () => {
      M();
      s.current.ready && (N() || t.current.active) && S();
      tn = requestAnimationFrame(is);
    };
    tn = requestAnimationFrame(is);
    let Dr = () => {
      if (s.current.visible === !document.hidden) return;
      M();
      s.current.visible = !document.hidden;
      t.current.setVisible(!document.hidden);
      a.current?.setActive(!document.hidden && s.current.hostActive);
      L();
      l.current = performance.now();
      S();
    };
    let ls = () => {
      M();
      s.current.visible = !1;
      t.current.setVisible(!1);
      a.current?.setActive(!1);
      L();
      S();
    };
    let as = () => {
      M();
      a.current?.setActive(!1);
      L();
      S();
    };
    document.addEventListener("visibilitychange", Dr);
    addEventListener("pagehide", ls);
    addEventListener("pageshow", Dr);
    addEventListener("blur", as);
    return () => {
      At = !1;
      a.current?.destroy();
      removeEventListener("pointerdown", E, !0);
      removeEventListener("keydown", E, !0);
      removeEventListener("focus", O);
      cancelAnimationFrame(tn);
      removeEventListener("resize", J);
      document.removeEventListener("visibilitychange", Dr);
      removeEventListener("pagehide", ls);
      removeEventListener("pageshow", Dr);
      removeEventListener("blur", as);
    };
  }, []);
  React.useLayoutEffect(() => {
    a.current?.sync(currentRound, f, x());
  }, [currentRound, f]);
  function es(E, O) {
    return {
      x: (E.clientX - O.left) * 390 / O.width,
      y: (E.clientY - O.top) * 598 / O.height
    };
  }
  function kf(E) {
    !x() || E.isPrimary === !1 || E.button > 0 || i.current || (E.preventDefault(), M(), Qa(e.current) && (i.current = {
      id: E.pointerId,
      el: E.currentTarget,
      rect: E.currentTarget.getBoundingClientRect()
    }, E.currentTarget.setPointerCapture(E.pointerId), S()));
  }
  function Rr(E, O = !1) {
    !i.current || i.current.id !== E.pointerId || (M(), z(i), si(e.current, {
      cancelled: O
    }), S());
  }
  function wf(E) {
    let O = i.current;
    if (!O || O.id !== E.pointerId) return;
    let J = O.rect;
    (E.clientX < J.left || E.clientX > J.right || E.clientY < J.top || E.clientY > J.bottom) && Rr(E, !0);
  }
  function ts(E, O) {
    if ([" ", "Enter"].includes(E.key)) {
      if (E.preventDefault(), O) {
        if (E.repeat || !x() || i.current) return;
        M();
        Qa(e.current);
        i.current = {
          id: null,
          key: E.key,
          el: E.currentTarget
        };
      } else {
        if (i.current?.key !== E.key) return;
        M();
        z(i);
        si(e.current);
      }
      S();
    }
  }
  function Sf(E) {
    if (!x() || E.isPrimary === !1 || E.button > 0 || o.current) return;
    let O = r.current.getBoundingClientRect();
    let J = es(E, O);
    ba(e.current, J.x, J.y) && (E.preventDefault(), o.current = {
      id: E.pointerId,
      el: E.currentTarget,
      rect: O
    }, E.currentTarget.setPointerCapture(E.pointerId));
  }
  function Ef(E) {
    let O = o.current;
    if (!O || O.id !== E.pointerId || !x()) return;
    let J = E.nativeEvent.getCoalescedEvents?.() || [];
    for (let At of J.length ? J : [E]) {
      let tn = es(At, O.rect);
      Za(e.current, tn.x, tn.y);
    }
  }
  function vi(E) {
    o.current?.id === E.pointerId && (z(o), ui(e.current));
  }
  function Cf(E) {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(E.key) || !x()) return;
    E.preventDefault();
    let O = e.current;
    let J = O.toolAngle;
    let At = ["ArrowLeft", "ArrowUp"].includes(E.key) ? -0.12 : 0.12;
    ba(O, 194 + 53 * Math.cos(J), 230 + 53 * Math.sin(J));
    Za(O, 194 + 53 * Math.cos(J + At), 230 + 53 * Math.sin(J + At));
    ui(O);
  }
  function Mf() {
    !x() || !f || (a.current?.reset(), L(), e.current = li(), l.current = performance.now(), k(!1), S());
  }
  let j = currentRound.phase;
  let pt = j === "bake";
  let en = j === "flipMiss";
  let Ir = j === "complete";
  let Or = pt && Ka(currentRound);
  let yi = j === "pour";
  let _f = ["spread", "sizeMatch"].includes(j);
  let Nf = ["pour", "pourSettle", "spread", "sizeMatch", "sizeMiss"].includes(j);
  let Pf = yi ? "Hold to pour · release to spread" : j === "spread" ? "Spread to the ring · tap Done" : pt ? "Tap to flip in green" : "";
  let ns = currentRound.feedback || (j === "sizeMiss" ? currentRound.verdict === "small" ? "Too small" : "Too big · try again" : {
    flipMiss: currentRound.flipMissReason === "early" ? "Too early · try again" : "Too late",
    sizeMatch: "Just right!",
    toss: "Perfect flip!",
    finishBake: "Finishing the other side…",
    complete: "Pancake ready!"
  }[j] || "");
  let rs = ns || (Ya(currentRound) ? Pf : "");
  let xi = Ha(currentRound);
  let zf = pt || en ? Math.min(0.88, (en ? currentRound.missBakeAge : currentRound.age) / 4000) : ["toss", "finishBake"].includes(j) ? 0.9 : 0;
  let os = {
    dose: zf,
    scorch: 0,
    clock: 0
  };
  let ki = Math.max(18, Gd * currentRound.ratio / ft);
  let Lf = 194 + ki * Math.cos(currentRound.toolAngle);
  let Tf = 230 + ki * Math.sin(currentRound.toolAngle);
  let Rf = Math.min(47, ki);
  return <React.Fragment>{<main className={"kitchen"} aria-label={"Pancake kitchen"} aria-hidden={t.current.active} inert={t.current.active ? "" : void 0} data-phase={j} data-phase-age={currentRound.age.toFixed(3)} data-clock-time={l.current.toFixed(3)} data-paused={d} data-held={currentRound.held} data-ratio={currentRound.ratio.toFixed(5)} data-spread={currentRound.spread.toFixed(5)} data-tool-angle={currentRound.toolAngle.toFixed(5)} data-cursor={currentRound.cursor.toFixed(6)} data-in-zone={Or} data-flip-miss={currentRound.flipMissReason} data-flips={currentRound.flips} data-attempts={currentRound.attempts} data-audio-policy={"user-asmr-result-feedback"} data-verdict={currentRound.verdict} data-pour-ms={currentRound.pourMs.toFixed(2)} data-target={ft} data-guide-state={Ya(currentRound) ? xi === null ? "waiting" : "fading" : "hidden"} data-guide-elapsed={xi === null ? "" : xi.toFixed(1)} data-guide-opacity={ai(currentRound).toFixed(4)} data-max-ratio={Ga(currentRound).toFixed(5)} data-at-size-limit={bd(currentRound)}>{<PancakePresentation scale={displayScale} result={Ir} />}{<div ref={r} className={"scene"} style={{
        "--scene-scale": displayScale,
        "--pan-x": `${Ee.x}px`,
        "--pan-y": `${Ee.y}px`,
        transform: `translate(-50%,-50%) scale(${displayScale})`
      }}>{<p className={"cue " + (currentRound.feedback || j === "sizeMiss" || en ? "error" : Or || ["sizeMatch", "toss", "complete"].includes(j) ? "success" : "")} style={{
          opacity: ns ? 1 : ai(currentRound)
        }} role={"status"} aria-live={"polite"}>{Ir ? <React.Fragment>{<span className={"sr-only"}>{rs}</span>}{<GameAf />}</React.Fragment> : rs}</p>}{Ir ? <KitchenMotion paused={d} onSettled={k} /> : <React.Fragment>{<GameY1 />}{<div className={"stove-layer"}>{<GameV1 scale={displayScale} heat={pt || j === "finishBake"} />}</div>}{<TossingPan tossing={j === "toss"}>{Nf && <svg className={"target-guide " + (j === "sizeMatch" ? "matched" : j === "sizeMiss" ? "missed" : "")} viewBox={"0 0 390 598"} aria-label={"Target size after spreading"}>{<circle data-target-ring={"true"} cx={Ee.x} cy={Ee.y} r={110.4 * ft} strokeDasharray={`${2 * Math.PI * 110.4 * ft / 64 * 0.56} ${2 * Math.PI * 110.4 * ft / 64 * 0.44}`} />}</svg>}{currentRound.ratio > 0 && <div className={"batter " + (j === "toss" ? "flying" : "")}>{<div className={"batter-food"} style={{
                transform: `scale(${currentRound.ratio})`
              }}>{<MemoizedPancakeSurface topDown={!0} surface={os} bubbles={os} firmness={pt || en || currentRound.flips ? 1 : 0} side={currentRound.flips} />}</div>}</div>}{(pt || j === "finishBake") && <div className={"steam"} aria-hidden={"true"}>{<span />}{<span />}</div>}</TossingPan>}{(yi || j === "pourSettle") && <React.Fragment>{<button className={"batter-bag " + (currentRound.held ? "bag-pouring" : "") + (j === "pourSettle" ? "bag-leaving" : "")} aria-label={"Hold the batter bag to pour"} aria-pressed={currentRound.held} onPointerDown={kf} onPointerMove={wf} onPointerUp={E => Rr(E)} onPointerCancel={E => Rr(E, !0)} onLostPointerCapture={E => Rr(E, !0)} onKeyDown={E => ts(E, !0)} onKeyUp={E => ts(E, !1)} onBlur={() => {
              M();
              L();
              S();
            }} onContextMenu={E => E.preventDefault()}>{<img src={settings.IMG_BAG || "./assets/img_bag.svg"} alt={""} draggable={"false"} />}{yi && !currentRound.held && <svg className={"bag-tap"} viewBox={"0 0 100 160"} preserveAspectRatio={"xMidYMid meet"} aria-hidden={"true"}>{<circle className={"bag-tap-core"} cx={"50"} cy={"82"} r={"2.5"} />}{<circle className={"bag-tap-ring"} cx={"50"} cy={"82"} r={"10"} vectorEffect={"non-scaling-stroke"} />}</svg>}</button>}{currentRound.held && <div className={"batter-stream"} />}</React.Fragment>}{_f && <React.Fragment>{j === "spread" && <div className={"spread-input"} role={"slider"} tabIndex={0} aria-label={"Spread the pancake to the target ring"} aria-valuemin={0} aria-valuemax={141} aria-valuenow={Math.round(currentRound.ratio / ft * 100)} aria-valuetext={`${Math.round(currentRound.ratio / ft * 100)} percent of target size. Circle the tool, then choose Done. Arrow keys also spread.`} onPointerDown={Sf} onPointerMove={Ef} onPointerUp={vi} onPointerCancel={vi} onLostPointerCapture={vi} onKeyDown={Cf} onContextMenu={E => E.preventDefault()} />}{<svg className={"spread-art"} viewBox={"0 0 390 598"} aria-hidden={"true"} style={{
              opacity: j === "sizeMatch" ? 1 - ii((currentRound.age - 200) / 500) : 1
            }}>{j === "spread" && !currentRound.spread && <g className={"rotation-guide"}>{<defs>{<marker id={"rotation-arrowhead"} viewBox={"0 0 12 12"} refX={"9"} refY={"6"} markerWidth={"12"} markerHeight={"12"} markerUnits={"userSpaceOnUse"} orient={"auto"}>{<path d={"M3 2.5 9 6 3 9.5"} fill={"none"} stroke={"#f9ebbd"} strokeWidth={"2.25"} strokeLinecap={"round"} strokeLinejoin={"round"} />}</marker>}</defs>}{<path className={"rotation-arc"} d={"M219.146 176.074 A59.5 59.5 0 0 1 239.580 268.246"} markerEnd={"url(#rotation-arrowhead)"} />}</g>}{<g className={"spreader-tool"} transform={`translate(${Lf} ${Tf}) rotate(${currentRound.toolAngle * 180 / Math.PI - 90})`}>{<GameDf handle={Rf} />}</g>}</svg>}</React.Fragment>}</React.Fragment>}{j === "spread" && <button className={"action-button size-done"} aria-label={"Finish spreading"} onClick={() => Dn(Kd)}>{<In type={"check"} />}{<span>{"Done"}</span>}</button>}{(j === "sizeMiss" || en && currentRound.age >= Xa) && <button className={"action-button size-retry"} aria-label={"Try again"} onKeyDown={E => {
          E.repeat && E.preventDefault();
        }} onClick={() => Dn(E => {
          a.current?.reset();
          qd(E);
        })}>{<In type={"retry"} />}{<span>{"Try Again"}</span>}</button>}{(pt || en) && <React.Fragment>{<div className={"heat-meter " + (Or ? "in-window" : "")} role={"progressbar"} aria-label={"Flip timing"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(currentRound.cursor * 100)} aria-valuetext={`${Math.round(currentRound.cursor * 100)} percent. Green target 40 to 78 percent.`}>{<div className={"meter-track"}>{<span className={"meter-fill"} style={{
                width: `${currentRound.cursor * 100}%`
              }} />}{<span className={"meter-window"} />}{<span className={"meter-needle"} style={{
                left: `${currentRound.cursor * 100}%`
              }} />}</div>}</div>}{pt && <button className={"action-button " + (Or ? "ready-action" : "")} aria-label={"Flip pancake"} onClick={() => Dn(ef)}>{<In type={"flip"} />}{<span>{"Flip"}</span>}</button>}</React.Fragment>}{Ir && <button className={"action-button " + (f ? "" : "result-pending")} disabled={!f} onClick={Mf} aria-label={"Play again"}>{<In type={"retry"} />}{<span>{"Again"}</span>}</button>}{d && !t.current.active && <div className={"pause-layer"}>{<button className={"resume-button"} onClick={E => {
            s.current.manualPause = !1;
            s.current.hostActive = !0;
            a.current?.setActive(!0);
            a.current?.unlock(E.isTrusted);
            l.current = performance.now();
            S();
          }} aria-label={"Continue cooking"}>{<In type={"play"} />}{"Continue"}</button>}</div>}</div>}</main>}{t.current.active && <PancakePreview frame={previewFrame} scale={displayScale} cfg={settings} />}</React.Fragment>;
}

// The scene and its styles belong to this editable game module.
const sceneStyles = `html,body,#game-root{
margin:0;width:100%;height:100%;overflow:hidden;background:#f8bf7e}

/* bundle.css */
@font-face{
font-family:Kitchen;src:url(./assets/fonts/Poppins-Regular.woff2) format("woff2");font-weight:400;font-display:swap}
@font-face{
font-family:Kitchen;src:url(./assets/fonts/Poppins-Bold.woff2) format("woff2");font-weight:700;font-display:swap}
:root{
font-family:Kitchen,PingFang SC,system-ui,sans-serif;color:#3a5065;background:#f1f4f1}
*{
box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body,#game-root{
margin:0;width:100%;height:100%;overflow:hidden}
button{
font:inherit;cursor:pointer;touch-action:none;user-select:none;-webkit-user-select:none}
button:focus-visible{
outline:3px solid #425d75;outline-offset:5px}
.kitchen{
position:relative;width:100%;height:100%;overflow:hidden;background:#f1f4f1;isolation:isolate;touch-action:none;user-select:none;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)}
.kitchen-backdrop{
position:absolute;inset:0;pointer-events:none;background:#f1f4f1;background-size:cover}
.scene{
position:absolute;left:calc(50% + (env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px))/2);top:calc(50% + (env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px))/2);width:390px;height:598px;transform-origin:center}
.sound{
position:absolute;right:30px;top:30px;width:max(38px,calc(44px / var(--scene-scale)));height:max(38px,calc(44px / var(--scene-scale)));display:grid;place-items:center;border:0;border-radius:50%;background:#526d89;color:#fffdf4;z-index:25;padding:10px}
.sound svg{
width:100%;height:100%}
.sound:active{
transform:scale(.94)}
.countdown{
position:absolute;left:175px;top:36px;display:flex;align-items:center;gap:6px;font-size:28px;line-height:32px;font-weight:700;font-variant-numeric:tabular-nums;color:#526d89;z-index:25}
.countdown svg{
width:18px;height:18px}
.countdown.urgent{
color:#c56952}
.stove-layer,.pan-layer{
position:absolute;inset:0;pointer-events:none}
.stove-art,.pan-art{
display:block;width:100%;height:100%;overflow:visible}
.stove-layer{
z-index:1;transition:opacity .3s}
.stove-away{
opacity:.12}
.pan-layer{
z-index:3;transform-origin:194px 310px}
.pan-input{
position:absolute;left:60px;top:93px;width:295px;height:331px;pointer-events:auto;touch-action:none;border-radius:48% 48% 15% 20%}
.target{
position:absolute;left:194px;top:230px;width:172.8px;height:172.8px;border:2px dashed #c4c9b6;border-radius:50%;transform:translate(-50%,-50%);z-index:6;opacity:.6}
.target.matched{
border-color:#b5d49e;opacity:1}
.batter{
position:absolute;left:194px;top:230px;transform:translate(-50%,-50%);z-index:5;transform-origin:center;pointer-events:none}
.batter svg{
width:100%;height:100%;display:block}
.batter-bag{
position:absolute;left:6px;top:30px;width:68px;height:104px;transform:rotate(26deg);transform-origin:50% 100%;z-index:9;pointer-events:none;transition:left .25s,top .25s,transform .2s}
.batter-bag img{
display:block;width:100%;height:100%}
.batter-bag.bag-pouring{
left:159px;top:89px;width:70px;height:112px;transform:rotate(26deg) scaleX(.96)}
.batter-stream{
position:absolute;left:191px;top:196px;width:6px;height:35px;border-radius:4px;background:#ffe6a7;z-index:8;pointer-events:none;animation:stream .16s ease-out}
.steam{
position:absolute;left:178px;top:153px;width:45px;height:45px;z-index:7;opacity:.55;pointer-events:none}
.steam span{
display:block;position:absolute;width:9px;height:30px;border-left:3px solid #f3f1df;border-radius:50%;animation:steam 2.4s ease-out infinite}
.steam span:nth-child(2){
left:24px;top:10px;animation-delay:1s}
.cue{
position:absolute;left:30px;right:30px;top:421px;margin:0;height:26px;text-align:center;font-size:18px;font-weight:400;line-height:26px;color:#526d80;z-index:20;overflow-wrap:anywhere}
.cue.success{
color:#66825c}
.cue.error{
color:#b85d48}
.meter{
position:absolute;left:53px;top:449px;width:255px;height:24px;display:flex;align-items:center;gap:10px;z-index:20}
.meter>svg{
width:23px;height:29px;color:#db735d;flex-shrink:0}
.meter-track{
position:relative;height:21px;flex:1;border:2px solid #3a5065;background:#f8efdd;border-radius:15px}
.meter-window{
position:absolute;top:0;bottom:0;background:#a8bf95;border-left:2px solid #f1f4f1;border-right:2px solid #f1f4f1;transition:background .1s}
.meter-needle{
position:absolute;top:-5px;width:10px;height:28px;transform:translate(-50%);border:1.5px solid #f1f4f1;background:#3a5065;border-radius:4px;z-index:2}
.meter.in-window .meter-window{
background:#8fac79}
.action-button{
position:absolute;left:115px;top:491px;width:160px;height:57px;border:0;border-bottom:6px solid #bd5947;border-radius:24px;background:#e27861;color:#fffaf0;display:flex;align-items:center;justify-content:center;padding:7px 30px;z-index:22;transition:background .1s,transform .1s}
.action-button svg{
display:block;width:68px;height:47px;flex-shrink:0}
.action-button:active,.action-button.pressed{
transform:translateY(3px);border-bottom-width:3px}
.action-button.ready-action{
background:#d97259;box-shadow:0 0 0 3px #b3ca9e}
.action-button.waiting{
opacity:.55;cursor:default}
.action-button[aria-label="Hold to pour"] svg{
width:45px;height:43px}
.action-button[aria-label="Try again"] svg,.action-button[aria-label="Play again"] svg{
width:32px;height:32px}
.finish{
position:absolute;left:74px;top:110px;width:240px;height:240px;z-index:12;animation:plate-in .65s ease-out}
.finish>svg{
width:100%;height:100%}
.served-pancake{
position:absolute;width:174px;height:174px;left:33px;top:31px}
.served-pancake svg{
width:100%;height:100%}
.finish-check{
position:absolute;width:36px;height:36px;border-radius:50%;left:102px;top:255px;display:grid;place-items:center;background:#91af7e;color:#fffdf4}
.finish-check svg{
width:23px;height:23px}
.kitchen[data-phase=complete] .cue{
top:420px;font-size:24px;font-weight:700;line-height:32px}
.pause-layer{
position:absolute;inset:0;z-index:100;background:#f1f4f1df;display:grid;place-items:center}
.resume-button{
display:flex;align-items:center;gap:12px;border:0;background:#e27861;color:#fffaf0;border-bottom:5px solid #bd5947;border-radius:22px;min-height:58px;padding:12px 26px;font-size:18px}
.resume-button svg{
width:24px;height:24px}
.pan-toss{
animation:pan-toss .9s ease-in-out}
.batter.flying{
animation:one-flip .9s ease-in-out}
.pan-miss{
animation:miss .32s ease-out}
@keyframes stream{
0%{
transform:scaleY(0);transform-origin:top}
to{
transform:scaleY(1);transform-origin:top}
}
@keyframes pan-toss{
0%,to{
transform:translateY(0) rotate(0)}
20%{
transform:translateY(8px) rotate(-2deg)}
40%{
transform:translateY(-11px) rotate(2deg)}
70%{
transform:translateY(3px)}
}
@keyframes one-flip{
0%{
transform:translate(-50%,-50%) rotateX(0)}
50%{
transform:translate(-50%,calc(-50% - 58px)) rotateX(90deg) scale(1.04)}
to{
transform:translate(-50%,-50%) rotateX(180deg)}
}
@keyframes steam{
0%{
opacity:0;transform:translateY(8px)}
40%{
opacity:.6}
to{
opacity:0;transform:translateY(-15px)}
}
@keyframes miss{
0%,to{
transform:translate(0)}
25%{
transform:translate(-3px)}
75%{
transform:translate(3px)}
}
@keyframes plate-in{
0%{
opacity:0;transform:translateY(-18px) scale(.9)}
to{
opacity:1;transform:none}
}
@media (prefers-reduced-motion:reduce){
.steam{
display:none}
.pan-toss,.pan-miss,.batter.flying{
animation:none}
.finish{
animation-duration:.15s}
.batter-bag{
transition:none}
}
.linen{
position:absolute;left:35px;top:308px;width:126px;height:126px;transform:rotate(-9deg);z-index:0;pointer-events:none}
.linen-large{
left:49px;top:87px;width:292px;height:292px;transform:rotate(-9deg)}
.stove-away{
opacity:0}
.finish{
top:110px}
.served-pancake{
width:183px;height:183px;left:29px;top:25px}
.finish-check{
top:255px}
.meter-track{
overflow:visible}
.meter-window{
border-radius:8px}
.bake-progress{
position:absolute;left:154px;top:35px;width:82px;text-align:center;font-size:28px;font-weight:700;line-height:34px;color:#526d80;font-variant-numeric:tabular-nums}
.side-dots{
display:flex;justify-content:center;gap:6px;margin-top:4px}
.side-dots i{
width:7px;height:7px;border:1.5px solid #8a9f91;border-radius:50%}
.side-dots i.done{
background:#98b380}
.stability{
position:absolute;left:86px;top:479px;width:222px;height:4px;background:#e0e5dc;border-radius:4px;overflow:hidden}
.stability span{
display:block;height:100%;background:#a4ba90;border-radius:4px;transition:background .2s}
.stability.danger span{
background:#d9775e}
.bake-progress{
left:145px;width:100px;top:30px}
.bake-meta{
display:flex;gap:5px;align-items:center;justify-content:center;font-size:18px;line-height:24px;font-weight:400;margin-top:1px}
.bake-meta>svg{
width:13px;height:13px}
.bake-meta .side-dots{
margin:0 0 0 5px}
.stability{
height:6px;top:477px}
.action-button.tracking-good{
box-shadow:0 0 0 3px #b3ca9e}
.action-button.ready-action{
animation:ready-pulse .6s ease-in-out infinite alternate}
.pan-toss,.batter.flying{
animation-duration:.76s}
.meter-window{
transition:background .1s}
.kitchen[data-phase=flipReady] .meter,.kitchen[data-phase=serveReady] .meter{
opacity:.45}
@keyframes ready-pulse{
to{
box-shadow:0 0 0 6px #b3ca9e80}
}
@media (prefers-reduced-motion:reduce){
.action-button.ready-action{
animation:none}
}
.serving-scene{
position:absolute;inset:0;z-index:12;pointer-events:none}
.serving-art{
display:block;width:100%;height:100%;overflow:visible}
.action-button.result-pending{
opacity:0;pointer-events:none}
.kitchen[data-phase=complete] .action-button{
transition:opacity .35s ease-out}
.cooking-steam span{
animation:none}
.kitchen[data-paused=true] *{
animation-play-state:paused!important}
.game-mount{
position:absolute;inset:0}
.game-mount[data-intro-active=true]{
pointer-events:none}
.idle-kitchen{
position:absolute;inset:0;z-index:60;pointer-events:none;will-change:opacity}
.idle-kitchen .pan-input{
display:none}
.idle-pan-motion{
position:absolute;inset:0;transform-origin:194px 310px;z-index:3;will-change:transform}
.idle-shadow{
position:absolute;left:194px;top:235px;width:180px;height:162px;border-radius:50%;background:radial-gradient(ellipse,#172b3c 30%,transparent 72%);z-index:4}
.idle-pancake{
position:absolute;left:194px;top:230px;width:172.8px;height:172.8px;z-index:8;perspective:650px;will-change:transform}
.idle-food-rotor{
position:absolute;inset:0;transform-style:preserve-3d;will-change:transform}
.idle-food-face{
position:absolute;inset:0;backface-visibility:hidden;-webkit-backface-visibility:hidden}
.idle-food-face svg{
width:100%;height:100%;display:block}
.idle-food-back{
transform:rotateX(180deg)}
.idle-food-edge{
position:absolute;left:5%;right:5%;top:47%;height:5px;border-radius:50%;background:#d99e4e;pointer-events:none}
.idle-steam{
position:absolute;inset:0;width:390px;height:598px;z-index:9;pointer-events:none}
.cue,.kitchen[data-phase=complete] .cue{
top:34px;left:30px;right:30px;height:auto;min-height:52px;margin:0;display:flex;align-items:center;justify-content:center;text-align:center;font-size:max(18px,calc(16px / var(--scene-scale)));line-height:1.4;font-weight:400;z-index:24;overflow-wrap:break-word;pointer-events:none}
.cue.error{
color:#a84f3a}
.cue.success{
color:#557a43}
.batter-bag,.batter-bag.bag-pouring{
left:157px;top:94px;width:76px;height:112px;transform:rotate(0);pointer-events:auto;border:0;background:transparent;padding:0;border-radius:24px;transform-origin:center 70%;touch-action:manipulation}
.batter-bag:active{
transform:scale(.94)}
.batter-bag.bag-pouring{
animation:bag-squeeze .5s ease-in-out 2;pointer-events:none}
.batter-bag img{
pointer-events:none}
.batter-stream{
top:201px;height:30px;left:191px;width:6px}
.bag-tap{
position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible;color:#af604a}
.bag-tap-core{
fill:currentColor}
.bag-tap-ring{
fill:none;stroke:currentColor;stroke-width:1.5;opacity:.7;animation:tap-cue-pulse 1.8s ease-out infinite}
.spread-input{
position:absolute;left:88px;top:124px;width:212px;height:212px;border-radius:50%;z-index:15;touch-action:none;cursor:grab;outline:none}
.spread-input:active{
cursor:grabbing}
.spread-input:focus-visible{
outline:2px dashed #f4d998;outline-offset:2px}
.spread-art{
position:absolute;inset:0;width:390px;height:598px;z-index:16;pointer-events:none;overflow:visible}
.spread-progress{
position:absolute;left:119px;top:453px;width:152px;height:8px;border-radius:5px;background:#dce5db;overflow:hidden}
.spread-progress i{
display:block;height:100%;background:#8da979;border-radius:5px}
.heat-meter{
position:absolute;left:50px;right:50px;top:454px;height:27px;z-index:20}
.heat-meter .meter-track{
height:24px;width:100%;background:#eee7d7;border-color:#718491}
.meter-fill{
position:absolute;left:0;top:0;bottom:0;background:#e2b67d;border-radius:14px;opacity:.8}
.heat-meter .meter-window{
left:40%;width:38%;background:#98b97c;border-left:2px solid #f6f6ed;border-right:2px solid #f6f6ed;border-radius:3px}
.heat-meter .meter-needle{
height:34px;top:-7px;width:10px;background:#3a5065;border:2px solid #fffaf0;border-radius:5px}
.heat-meter.in-window .meter-window{
background:#7c9f61}
.heat-meter.in-window .meter-needle{
background:#46623a}
.action-button{
top:auto;bottom:50px;height:max(52px,calc(44px / var(--scene-scale)));gap:12px;padding:6px 20px;border-radius:21px;font-size:18px}
.action-button svg{
width:42px;height:36px}
.action-button[aria-label="Play again"] svg{
width:26px;height:26px}
.action-button.ready-action{
animation:none;box-shadow:0 0 0 3px #adc799}
.action-button span{
pointer-events:none}
.serving-scene{
overflow:hidden;clip-path:inset(96px 30px 72px)}
@keyframes bag-squeeze{
50%{
transform:scaleX(.9) scaleY(1.02)}
}
@keyframes tap-cue-pulse{
0%{
r:10px;opacity:0}
18%{
r:11px;opacity:.78}
82%,to{
r:18px;opacity:0}
}
@media (prefers-reduced-motion:reduce){
.bag-tap-ring,.batter-bag.bag-pouring{
animation:none}
.bag-tap-ring{
r:12px;opacity:.65}
}
.size-target{
width:163.392px;height:149.184px;top:230px;border:2px dashed #f7e9bc;opacity:1;filter:drop-shadow(0 0 1px #263d51);pointer-events:none}
.size-target.matched{
border-color:#97bd77;border-style:solid}
.size-target.missed{
border-color:#f19279;border-style:solid}
.batter{
width:240px;height:240px}
.batter-food{
position:absolute;inset:0;transform-origin:center;will-change:transform}
.batter-bag,.batter-bag.bag-pouring{
touch-action:none;-webkit-touch-callout:none;transition:none}
.batter-bag:active{
transform:none}
.batter-bag.bag-pouring{
pointer-events:auto;animation:bag-squeeze .6s ease-in-out infinite}
.batter-bag.bag-leaving{
pointer-events:none;animation:bag-lift .28s ease-in forwards}
.spread-input{
left:49px;top:85px;width:290px;height:290px;touch-action:none}
.spread-orbit{
fill:none;stroke:#f9ebbd;stroke-width:1.6;stroke-dasharray:3 6;opacity:.64}
.spread-arc{
fill:none;stroke:#c0d7a5;stroke-width:2.5;stroke-linecap:round}
.spreader-tool{
will-change:transform}
@keyframes bag-lift{
to{
transform:translateY(-18px);opacity:0}
}
@media (prefers-reduced-motion:reduce){
.batter-bag.bag-leaving{
animation:none;opacity:0}
}
.size-done svg,.size-retry svg{
width:26px;height:26px;flex-shrink:0}
.size-retry{
width:180px;left:105px;white-space:nowrap}
.rotation-guide{
pointer-events:none}
.rotation-arc{
fill:none;stroke:#f9ebbd;stroke-width:2.25;stroke-linecap:round;stroke-linejoin:round}
.kitchen:not(.idle-kitchen) .batter{
left:var(--pan-x);top:var(--pan-y)}
.target-guide{
position:absolute;inset:0;width:100%;height:100%;overflow:visible;z-index:6;pointer-events:none;fill:none;stroke:#f7e9bc;stroke-width:2}
.target-guide.matched{
stroke:#97bd77}
.target-guide.missed{
stroke:#f19279}
.target-guide.matched circle,.target-guide.missed circle{
stroke-dasharray:none}
:root,.kitchen{
background:#f8ba75;color:#59504a}
.kitchen-backdrop{
background:#f8ba75;overflow:hidden}
.wood-extension{
position:absolute;inset:0;display:block}
.kitchen-photo-plane{
position:absolute;left:50%;top:50%;pointer-events:none}
.kitchen-photo,.kitchen-photo-extension{
position:absolute;width:100%;height:100%;max-width:none;display:block;pointer-events:none}
.stove-hot{
position:absolute;left:51px;top:89.70833px;width:288.70833px;height:315.25px;transition:opacity .35s;pointer-events:none}
.cue,.kitchen[data-phase=complete] .cue{
font-weight:700;color:#fff5e7;-webkit-text-stroke:3.5px #59504a;paint-order:stroke fill;line-height:1.42;letter-spacing:-.25px}
.cue.error{
color:#ffc293;-webkit-text-stroke-color:#57473e}
.cue.success{
color:#c2eba3;-webkit-text-stroke-color:#515046}
.perfect-banner{
width:240px;height:auto;display:block}
.sr-only{
position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}
.action-button{
left:111px;width:168px;height:max(61px,calc(44px / var(--scene-scale)));border:0;border-radius:30px;background:transparent url(./assets/perfectcook/Time_box.png) center/100% 100% no-repeat;color:#59504a;font-weight:700;gap:10px;box-shadow:none}
.action-button.ready-action{
background:transparent url(./assets/perfectcook/Time_box.png) center/100% 100% no-repeat;box-shadow:0 0 0 3px #a1c77d}
.action-button:active,.action-button.pressed{
border:0;transform:translateY(2px) scale(.98)}
.action-button[aria-label="Try again"],.action-button[aria-label="Play again"]{
left:105px;width:180px;height:61.42px;background-image:url(./assets/perfectcook/Button_CookAgain.png)}
.action-button[aria-label="Try again"]>*,.action-button[aria-label="Play again"]>*{
visibility:hidden}
.heat-meter{
left:50px;right:50px;top:433px;height:37px;background:none;border-image:url(./assets/perfectcook/Time_box.png) 50 fill / 18.5px / 0 stretch;padding:8px 9px}
.heat-meter .meter-track{
border:0;height:21px;background:#e7d9c4;border-radius:11px}
.heat-meter .meter-fill{
background:#e4a65f;opacity:.8}
.heat-meter .meter-window{
background:#a8cb83;border:0;border-radius:2px}
.heat-meter.in-window .meter-window{
background:#83b15f}
.heat-meter .meter-needle{
top:-5px;height:31px;background:#59504a;border:2px solid #fff5e7}
.heat-meter.in-window .meter-needle{
background:#506d35}
.target-guide{
stroke:#fff1cf;stroke-width:1.9}
.target-guide.matched{
stroke:#b9e595}
.target-guide.missed{
stroke:#fca27c}
.batter-stream{
background:linear-gradient(90deg,#ebcc8c,#fff1ce 45%,#f4deaa)}
.bag-tap{
color:#79553a}
.resume-button{
background:#fff4e4;border:3px solid #59504a;color:#59504a;font-weight:700}
.pause-layer{
background:#e6ba80e8}
.idle-food-edge{
background:#b77936}
.idle-shadow{
top:230px;width:172px;height:172px}
button:focus-visible{
outline-color:#594a3a}
.kitchen[data-phase=complete] .cue{
top:40px;min-height:0;height:58.634361px}
.perfect-banner{
width:220px;height:58.634361px}
.kitchen[data-phase=complete] .serving-art{
transform:translateY(31.5px)}


/* Local review: lift warm backdrop pixels by at most 8%; preserve artwork files. */
.kitchen-backdrop,.stove-hot{
filter:url(#warm-background-lift)}


/* Done: text-only, content-sized width; keep original height and bottom anchor. */
.action-button.size-done{

  left:50%;translate:-50% 0;width:max-content;max-width:calc(100% - 60px);
  gap:0;padding-inline:26px;
}

.action-button.size-done>svg{
display:none}

/* A single vector border avoids raster resampling and sliced-image seams. */
.action-button.size-done,
.action-button[aria-label="Try again"],
.action-button[aria-label="Play again"]{

  background:#fff4e5;border-image:none;border-radius:27px;
}

.action-button.size-done::before,
.action-button[aria-label="Try again"]::before,
.action-button[aria-label="Play again"]::before{

  content:"";position:absolute;inset:0;
  border:5px solid #5d5451;border-radius:inherit;pointer-events:none;
}

/* Keep the existing visible replay label, font, placement and hit target. */
.action-button[aria-label="Try again"]::after,
.action-button[aria-label="Play again"]::after{

  content:"COOK AGAIN";
  position:absolute;left:6%;right:6%;top:30%;height:43%;
  display:flex;align-items:center;justify-content:center;
  background:#fff4e5;color:#5f5551;
  font-family:Kitchen,PingFang SC,system-ui,sans-serif;
  font-size:18px;font-weight:700;line-height:1;white-space:nowrap;
  pointer-events:none;
}

`;
const sceneMarkup = `<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" aria-hidden="true" style="position:absolute;pointer-events:none"><defs><filter id="warm-background-lift" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB"><feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 3 0 -3 0 -0.7"/><feComponentTransfer><feFuncA type="linear" slope="0.08"/></feComponentTransfer><feComposite in2="SourceGraphic" operator="atop"/></filter></defs></svg><div id="game-root"></div>`;
const labelKeys = {
  "Pancake Kitchen": "GAME_TITLE"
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
  document.title = textSettings.GAME_TITLE || "Pancake Kitchen";
  surface.setAttribute("aria-label", document.title);
  const style = document.createElement("style");
  style.textContent = sceneStyles;
  surface.appendChild(style);
  playableAppendMarkup(surface, sceneMarkup);
  applyGameLabels(surface, textSettings);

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
          phase: handlers.phase(),
          capabilities: ['activity-v1']
        }, win.location.origin);
      }
      function receive(event) {
        const message = event.data;
        if (event.source !== win.parent || event.origin !== win.location.origin || !message || typeof message !== 'object' || Array.isArray(message) || message.channel !== 'playable-host' || message.version !== 1 || message.session !== session) return;
        if (message.type === 'init') reply('ready');else if (message.type === 'activity' && typeof message.active === 'boolean') handlers.activity?.(message.active);else if (message.type === 'start' && ['tap-to-play', 'original-view'].includes(message.reason)) {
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
