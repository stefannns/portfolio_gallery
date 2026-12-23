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


function Jh(t = {}) {
  let e = (o, s, i, a) => Number.isFinite(Number(o)) ? Math.min(a, Math.max(i, Math.round(Number(o)))) : s;
  let n = e(t.BOARD_COLS, 8, 5, 12);
  let r = e(t.BOARD_ROWS, 8, 5, 12);
  return {
    cols: n,
    rows: r,
    mines: e(t.MINES_COUNT, 10, 1, n * r - 9),
    longPress: e(t.LONG_PRESS_MS, 400, 200, 1000)
  };
}
function fa(t, e, n) {
  let r = [];
  let o = t % e;
  let s = Math.floor(t / e);
  for (let i = -1; i <= 1; i++) for (let a = -1; a <= 1; a++) if (a || i) {
    let l = o + a;
    let c = s + i;
    l >= 0 && c >= 0 && l < e && c < n && r.push(c * e + l);
  }
  return r;
}
function createEmptyBoard({
  cols: t,
  rows: e
}) {
  return Array.from({
    length: t * e
  }, (n, r) => ({
    id: r,
    isMine: !1,
    isRevealed: !1,
    isFlagged: !1,
    neighborMines: 0
  }));
}
function placeMines(t, e, n, r = Math.random) {
  let o = new Set([e, ...fa(e, n.cols, n.rows)]);
  let s = t.map(a => ({
    ...a
  }));
  let i = s.map(a => a.id).filter(a => !o.has(a));
  for (let a = 0; a < n.mines; a++) {
    let l = a + Math.min(i.length - a - 1, Math.floor(r() * (i.length - a)));
    [i[a], i[l]] = [i[l], i[a]];
    s[i[a]].isMine = !0;
  }
  for (let a of s) a.neighborMines = fa(a.id, n.cols, n.rows).filter(l => s[l].isMine).length;
  return s;
}
function revealCells(t, e, n) {
  let r = t.map(s => ({
    ...s
  }));
  if (r[e].isFlagged || r[e].isRevealed) return r;
  if (r[e].isRevealed = !0, r[e].isMine) return r.map(s => s.isMine ? {
    ...s,
    isRevealed: !0
  } : s);
  let o = [e];
  for (let s = 0; s < o.length; s++) if (!r[o[s]].neighborMines) for (let i of fa(o[s], n.cols, n.rows)) !r[i].isRevealed && !r[i].isFlagged && !r[i].isMine && (r[i].isRevealed = !0, o.push(i));
  return r;
}
function countRevealed(t) {
  return t.filter(e => e.isRevealed && !e.isMine).length;
}
function toggleFlag(t, e, n) {
  let r = t[e];
  return r.isRevealed || !r.isFlagged && t.filter(o => o.isFlagged).length >= n ? t : t.map(o => o.id === e ? {
    ...o,
    isFlagged: !o.isFlagged
  } : o);
}
var ef = {
  citrus: {
    id: "citrus",
    name: "Citrus",
    tile: "#F4F646",
    ink: "#25251D",
    number: "#9FF6EA",
    second: "#D2BAFF",
    sprite: "duck"
  },
  lilac: {
    id: "lilac",
    name: "Lilac",
    tile: "#E9B8F5",
    ink: "#30213D",
    number: "#64E7F5",
    second: "#FF9CDD",
    sprite: "alien"
  },
  garden: {
    id: "garden",
    name: "Garden",
    tile: "#BDEB8B",
    ink: "#173C2E",
    number: "#76F4E3",
    second: "#FFA0EC",
    sprite: "apple"
  },
  lagoon: {
    id: "lagoon",
    name: "Lagoon",
    tile: "#78DFD3",
    ink: "#153E3D",
    number: "#FCF29D",
    second: "#FFB9E5",
    sprite: "fish"
  },
  cobalt: {
    id: "cobalt",
    name: "Cobalt",
    tile: "#96B9FF",
    ink: "#222E54",
    number: "#B8F6EC",
    second: "#FFF09B",
    sprite: "rocket"
  },
  coral: {
    id: "coral",
    name: "Coral",
    tile: "#F9917E",
    ink: "#4A252B",
    number: "#B1F7E5",
    second: "#E2C8FF",
    sprite: "crab"
  },
  peach: {
    id: "peach",
    name: "Peach",
    tile: "#FFD094",
    ink: "#493221",
    number: "#B4F3F3",
    second: "#E9C1FF",
    sprite: "mushroom"
  },
  rose: {
    id: "rose",
    name: "Fleur",
    tile: "#BEA0FF",
    ink: "#302B42",
    number: "#FFF5DF",
    second: "#DEFA8C",
    sprite: "flower",
    motifColours: {
      y: "#DEFA8C",
      g: "#6C7860",
      G: "#ABB88F"
    }
  },
  orbit: {
    id: "orbit",
    name: "Orbit",
    tile: "#CEEAFB",
    ink: "#101826",
    number: "#FFBE9B",
    second: "#C6A7FF",
    sprite: "planet",
    motifColours: {
      y: "#FFAF7B",
      Y: "#FFD0A0",
      r: "#9C79ED",
      R: "#7654BC"
    }
  }
};
function GT(t, e, n) {
  t /= 255;
  e /= 255;
  n /= 255;
  let r = Math.max(t, e, n);
  let o = Math.min(t, e, n);
  let s = r - o;
  let i = (r + o) / 2;
  let a = 0;
  let l = 0;
  s && (l = s / (1 - Math.abs(2 * i - 1)), a = (r === t ? (e - n) / s % 6 : r === e ? (n - t) / s + 2 : (t - e) / s + 4) * 60, a < 0 && (a += 360));
  return [a, l, i];
}
function Tv(t) {
  return [1, 3, 5].map(e => parseInt(t.slice(e, e + 2), 16));
}
function $T(t, e, n) {
  return "#" + Tv(t).map((r, o) => Math.round(r * (1 - n) + Tv(e)[o] * n).toString(16).padStart(2, "0")).join("");
}
function HT(t) {
  let e = new Array(12).fill(0);
  let n = [];
  let r = [];
  let o = 0;
  let s = 0;
  let i = 0;
  let a = 0;
  let l = 0;
  for (let _ = 0; _ < t.length; _ += 4) {
    if (t[_ + 3] < 128) continue;
    let [f, g, y] = GT(t[_], t[_ + 1], t[_ + 2]);
    if (n.push(y), r.push(g), a++, g < 0.16 && l++, y < 0.07 || y > 0.94 || g < 0.18) continue;
    let S = Math.min(g, 0.8);
    e[Math.floor(f / 30) % 12] += S;
    f >= 68 && f <= 170 && (o += S);
    f >= 255 && f <= 335 && (s += S);
    (f < 65 || f > 345) && (i += S);
  }
  if (!a) return {
    choice: "citrus",
    median: 0.5,
    p10: 0.5,
    p90: 0.5,
    saturation: 0,
    neutral: 1,
    green: 0,
    purple: 0,
    warm: 0,
    dominantHue: 0,
    scores: {
      citrus: 1,
      lilac: 0,
      garden: 0
    }
  };
  n.sort((_, f) => _ - f);
  r.sort((_, f) => _ - f);
  let c = (_, f) => _[Math.min(_.length - 1, Math.floor((_.length - 1) * f))];
  let u = c(n, 0.5);
  let p = c(n, 0.1);
  let h = c(n, 0.9);
  let m = c(r, 0.5);
  o /= a;
  s /= a;
  i /= a;
  l /= a;
  let d = {
    citrus: 0.36 + 0.65 * u + 0.25 * l * u + 0.12 * (1 - m),
    lilac: 0.44 + 1.8 * Math.max(0, 0.52 - u) + 2.6 * s + 0.25 * i + 0.12 * (h - p),
    garden: 0.08 + 3.8 * o + 0.12 * m
  };
  return {
    choice: Object.keys(d).sort((_, f) => d[f] - d[_])[0],
    median: u,
    p10: p,
    p90: h,
    saturation: m,
    neutral: l,
    green: o,
    purple: s,
    warm: i,
    dominantHue: e.indexOf(Math.max(...e)) * 30 + 15,
    scores: d
  };
}
function tf(t) {
  let e = document.createElement("canvas");
  e.width = e.height = 80;
  let n = e.getContext("2d", {
    willReadFrequently: !0
  });
  n.drawImage(t, 0, 0, 80, 80);
  return HT(n.getImageData(0, 0, 80, 80).data);
}
function themePalette(t, e) {
  let n = {
    ...ef[t]
  };
  let r = e ? Math.max(0, 0.32 - e.median) * 0.2 : 0;
  n.tile = $T(n.tile, "#FFFFFF", Math.min(0.06, r));
  return n;
}
function Dc(t, e = 1024) {
  let n = document.createElement("canvas");
  let r = t.naturalWidth || t.width;
  let o = t.naturalHeight || t.height;
  let s = Math.min(r, o);
  n.width = n.height = Math.min(e, s);
  let i = n.getContext("2d");
  i.fillStyle = "#F7F5EC";
  i.fillRect(0, 0, n.width, n.height);
  i.drawImage(t, (r - s) / 2, (o - s) / 2, s, s, 0, 0, n.width, n.height);
  return n;
}
var Mc = {
  duck: {
    label: "Duck",
    colours: {
      y: "#FFE05B",
      Y: "#FFF2A1",
      o: "#F58C25"
    },
    pixels: ["....kkkk....", "...kyyyyk...", "..kyyyyyyk..", ".ooyykyyyk..", "koooyyyyyk..", ".kkkyyyykk..", "...kyyyyyykk", "..kyyyyyyyyyk", "..kyyyYyyyyyk", "...kyyYYYyyk", "....kkkkkkk.", ".....oo.oo.."]
  },
  alien: {
    label: "Alien",
    colours: {},
    pixels: ["..k......k..", "...k....k...", "..kkkkkkkk..", ".kkkkkkkkkk.", "kkkkkkkkkkkk", "kkkLLkkLLkkk", "kkkkkkkkkkkk", "..kkkkkkkk..", "..k..kk..k..", ".k........k."]
  },
  apple: {
    label: "Apple",
    colours: {
      r: "#F04F57",
      g: "#488448"
    },
    pixels: [".......gg...", ".....kgg....", ".....kg.....", "..kkk.kkk...", ".krrrkrrrk..", "krrrrrrrrrk.", "krWWrrrrrrk.", "krWrrrrrrrk.", "krrrrrrrrrk.", ".krrrrrrrk..", "..krrrrrk...", "...kk.kk...."]
  },
  fish: {
    label: "Fish",
    colours: {
      o: "#FF8C46",
      r: "#F06638"
    },
    pixels: ["........kk......", "......kkook.....", ".....koooook....", "k...kWWooWWok...", "kk.kWooooWWook..", "kokWoooooWWkWok.", "koWooooooWWook..", "kokWoooooWWook..", "kk.kWooooWWok...", "k...kWWooWWk....", ".....koooook....", "......kkook.....", "........kk......"]
  },
  rocket: {
    label: "Rocket",
    colours: {
      r: "#F57468",
      b: "#64C9E5",
      y: "#FFD76E",
      o: "#F99C3C"
    },
    pixels: [".....kk.....", "....krrk....", "...krrrrk...", "...kWWWWk...", "...kWkkWk...", "...kkbbkk...", "...kkbbkk...", "..kkWkkWkk..", ".krkWWWWkrk.", "krrkWWWWkrrk", "krrkWWWWkrrk", ".kkkWWWWkkk.", "....kkkk....", "....kyyk....", ".....ook....", ".....kk....."]
  },
  crab: {
    label: "Crab",
    colours: {
      r: "#CF465D",
      R: "#F36E7B",
      y: "#FFD391"
    },
    pixels: ["kk.k........k.kk", "kykk........kkyk", "krrk..k..k..krrk", ".krk.kWkkWk.krk.", "..krkkRrrRkkrk..", "...kRRRRRRRRk...", ".kkkRRRrrRRRkkk.", "k..krrrrrrrrk..k", "..kkrrrrrrrrkk..", ".k..kkkkkkkk..k.", "k..k........k..k", "..k..........k.."]
  },
  mushroom: {
    label: "Mushroom",
    colours: {
      r: "#EF6563",
      R: "#D94B57",
      y: "#F5D293"
    },
    pixels: [".....kkkk.....", "...kkrrrrkk...", "..krrWWrrrrk..", ".krrrWWrrWWrk.", "krrWWrrrrWWrrk", "krWWWrrrrrrrrk", "krrrrrrWWrrrrk", "kRRRRRRRRRRRRk", ".kkkkkkkkkkkk.", "....kWWWWk....", "....kWkkWk....", "....kWWWWk....", "...kWyyyyWk...", "....kkkkkk...."]
  },
  flower: {
    label: "Daisy",
    colours: {
      y: "#FFD158",
      g: "#4F9A72",
      G: "#8FC18B"
    },
    pixels: [".....kkkk.....", "....kWWWWk....", "..kkkWWWWkkk..", ".kWWWkyykWWWk.", ".kWWkyyyykWWk.", "..kWkyyyykWk..", "..kWWkyykWWk..", "...kkWWWWkk...", ".....kkkk.....", "......gg......", "..kk..gg..kk..", "..kGk.gg.kGk..", "...kGkggkGk...", "....kggggk....", "......gg......"]
  },
  planet: {
    label: "Ringed planet",
    colours: {
      y: "#FFD66B",
      Y: "#FFE9A3",
      r: "#F28FC2",
      R: "#DB6AA4"
    },
    pixels: ["..................", "..................", "..................", ".......kkkk..kkkk.", ".....kkYYYYkkkrrr.", ".....kYYYYYYk..rr.", "....kYYYYYYYYkkr..", "....kyyyyyyyykr...", "...rkyyyyyyykr....", "..rkkyyyyyyRkk....", ".rr..kyykRkyk.....", ".RRRkkRRkyykk.....", ".kkkk..kkkk.......", "..................", "..................", ".................."]
  },
  flag: {
    label: "Flag",
    colours: {
      r: "#F4766D"
    },
    pixels: ["..kk........", "..krrrrrr...", "..krrrrrrr..", "..krrrrrr...", "..krrrrr....", "..kk........", "..kk........", "..kk........", "..kk........", ".kkkkk......"]
  }
};
function Cv(t) {
  let e = Mc[t];
  if (!e) throw new Error(`Unknown motif: ${t}`);
  let n = e.pixels.length;
  let r = Math.max(...e.pixels.map(o => o.length));
  return {
    ...e,
    height: n,
    width: r,
    side: Math.max(n, r)
  };
}
function Av(t, e) {
  return {
    k: e.ink,
    L: e.tile,
    W: "#FFF4DF",
    ...Mc[t].colours,
    ...e.motifColours
  };
}
var QT = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01111", "10000", "10000", "10111", "10001", "10001", "01111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
  J: ["00111", "00010", "00010", "00010", "10010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"]
};
function Nv(t) {
  let e = 0;
  let n = [];
  for (let r of t.toUpperCase()) {
    if (r === " ") {
      e += 4;
      continue;
    }
    let o = QT[r];
    if (!o) return null;
    o.forEach((s, i) => [...s].forEach((a, l) => {
      a === "1" && n.push([e + l, i]);
    }));
    e += 6;
  }
  return {
    width: Math.max(1, e - 1),
    pixels: n
  };
}
function bv(t) {
  let e = Nv(t);
  return e ? {
    width: e.width,
    path: e.pixels.map(([n, r]) => `M${n} ${r}h1v1h-1Z`).join("")
  } : null;
}
function Ev(t, e, n, r, o, s) {
  let i = Nv(e);
  if (!i) return !1;
  let a = s / 7;
  let l = Math.min(a, o / i.width);
  for (let [c, u] of i.pixels) t.fillRect(n + c * l, r + u * a, l + 0.02, a + 0.02);
  return !0;
}
var YT = {
  1: ["010", "110", "010", "010", "111"],
  2: ["111", "001", "111", "100", "111"],
  3: ["111", "001", "111", "001", "111"],
  4: ["101", "101", "111", "001", "001"],
  5: ["111", "100", "111", "001", "111"],
  6: ["111", "100", "111", "101", "111"],
  7: ["111", "001", "010", "010", "010"],
  8: ["111", "101", "111", "101", "111"]
};
function Fc(t, e, n, r, o, s) {
  let {
    pixels: i,
    width: a,
    height: l,
    side: c
  } = Cv(e);
  let u = o / c;
  let p = n + (o - a * u) / 2;
  let h = r + (o - l * u) / 2;
  let m = Av(e, s);
  t.fillStyle = "#FFFDF5";
  let d = u * 0.24;
  i.forEach((x, _) => [...x].forEach((f, g) => {
    m[f] && t.fillRect(p + g * u - d, h + _ * u - d, u + d * 2, u + d * 2);
  }));
  i.forEach((x, _) => [...x].forEach((f, g) => {
    m[f] && (t.fillStyle = m[f], t.fillRect(p + g * u, h + _ * u, u + 0.1, u + 0.1));
  }));
}
function XT(t, e, n, r, o, s) {
  let i = YT[e];
  if (!i) return;
  let a = o / 5;
  let l = n + (o - 3 * a) / 2;
  for (let [c, u] of [["#FFFDF5", a * 0.28], [s.ink, a * 0.19], [e === 1 ? s.number : s.second, 0]]) t.fillStyle = c, i.forEach((p, h) => [...p].forEach((m, d) => {
    m === "1" && t.fillRect(l + d * a - u, r + h * a - u, a + 2 * u + 0.1, a + 2 * u + 0.1);
  }));
}
function drawBoard(t, {
  photo: e,
  board: n,
  s: r,
  p: o,
  phase: s,
  hit: i = -1,
  size: a = 1024,
  demo: l = !1
}) {
  t.clearRect(0, 0, a, a);
  t.fillStyle = "#F7F5EC";
  t.fillRect(0, 0, a, a);
  e && t.drawImage(e, 0, 0, a, a);
  let c = a / r.cols;
  let u = a / r.rows;
  if (n.forEach(h => {
    let m = h.id % r.cols * c;
    let d = Math.floor(h.id / r.cols) * u;
    let x = h.isRevealed || s === "won";
    if (x || (t.fillStyle = o.tile, t.fillRect(m, d, c + 0.2, u + 0.2)), h.id === i && (t.fillStyle = "#F2796E", t.fillRect(m, d, c, u)), h.isMine && (x || l)) {
      s === "won" && (t.fillStyle = o.tile, t.fillRect(m + c * 0.08, d + u * 0.08, c * 0.84, u * 0.84));
      let _ = Math.min(c, u) * 0.66;
      Fc(t, o.sprite, m + (c - _) / 2, d + (u - _) / 2, _, o);
    } else if (h.isFlagged && !x) {
      let _ = Math.min(c, u) * 0.62;
      Fc(t, "flag", m + (c - _) / 2, d + (u - _) / 2, _, o);
    } else if (x && h.neighborMines > 0 && s !== "won") {
      let _ = Math.min(c, u) * 0.58;
      XT(t, h.neighborMines, m + (c - _) / 2, d + (u - _) / 2, _, o);
    }
  }), i >= 0 && s === "lost") {
    let h = i % r.cols * c;
    let m = Math.floor(i / r.cols) * u;
    let d = Math.min(c, u) * 0.045;
    t.strokeStyle = "#FFFDF5";
    t.lineWidth = d * 1.5;
    t.strokeRect(h + d, m + d, c - d * 2, u - d * 2);
    t.strokeStyle = "#672838";
    t.lineWidth = d * 0.7;
    t.strokeRect(h + d, m + d, c - d * 2, u - d * 2);
  }
  let p = Math.max(1, a / 800);
  t.lineWidth = p;
  t.strokeStyle = (o.tileInk || o.ink) + "40";
  t.beginPath();
  for (let h = 0; h <= r.cols; h++) t.moveTo(h * c, 0), t.lineTo(h * c, a);
  for (let h = 0; h <= r.rows; h++) t.moveTo(0, h * u), t.lineTo(a, h * u);
  t.stroke();
  t.strokeStyle = o.ink;
  t.lineWidth = Math.max(2, a / 420);
  t.strokeRect(0, 0, a, a);
}
function formatTime(t) {
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}
function Ov(t) {
  let e = document.createElement("canvas");
  e.width = 1080;
  e.height = 1350;
  let n = e.getContext("2d");
  n.fillStyle = "#F7F5EC";
  n.fillRect(0, 0, 1080, 1350);
  n.fillStyle = t.p.ink;
  n.font = "700 36px Poppins, sans-serif";
  Ev(n, t.title || "Photo Minesweeper", 60, 47, 740, 35) || n.fillText(t.title || "Photo Minesweeper", 60, 84, 740);
  n.textAlign = "right";
  n.font = "28px monospace";
  n.fillText(formatTime(t.time), 1020, 84);
  n.textAlign = "left";
  n.save();
  n.translate(60, 132);
  drawBoard(n, {
    ...t,
    size: 960
  });
  n.restore();
  n.fillStyle = t.p.ink;
  n.font = "700 48px Poppins, sans-serif";
  n.fillText(`${t.percent}%`, 60, 1184);
  n.textAlign = "right";
  n.font = "28px Poppins, sans-serif";
  n.fillText(t.resultText || (t.phase === "won" ? "Picture complete" : t.phase === "lost" ? "Boom!" : "In progress"), 1020, 1184);
  n.textAlign = "left";
  n.fillStyle = t.p.ink + "25";
  n.fillRect(60, 1223, 960, 5);
  n.fillStyle = t.p.ink;
  n.fillRect(60, 1223, 960 * t.percent / 100, 5);
  n.font = "24px Poppins, sans-serif";
  n.fillText("Revealed", 60, 1274);
  n.textAlign = "right";
  n.fillText(`${t.flags} / ${t.s.mines} flagged`, 1020, 1274);
  return e;
}
function Rc(t, e, n) {
  return Math.max(e, Math.min(n, t));
}
function to(t, e = {}, n = 1) {
  let r = t.naturalWidth || t.width;
  let o = t.naturalHeight || t.height;
  let s = Rc(Number(e.zoom) || 1, 1, 5);
  let i = Math.min(r, o * n) / s;
  let a = i / n;
  let l = Rc(Number.isFinite(e.cx) ? e.cx : r / 2, i / 2, r - i / 2);
  let c = Rc(Number.isFinite(e.cy) ? e.cy : o / 2, a / 2, o - a / 2);
  return {
    x: l - i / 2,
    y: c - a / 2,
    width: i,
    height: a,
    cx: l,
    cy: c,
    zoom: s
  };
}
function Ic(t, e, n, r, o = 1, s = 1) {
  let i = to(t, e, s);
  let a = Rc(i.zoom * o, 1, 5);
  let l = to(t, {
    ...i,
    zoom: a
  }, s);
  return to(t, {
    zoom: a,
    cx: i.x + n.x * i.width + (0.5 - r.x) * l.width,
    cy: i.y + n.y * i.height + (0.5 - r.y) * l.height
  }, s);
}
function Dv(t, e, n = 1024, r = 1) {
  let o = to(t, e, r);
  let s = document.createElement("canvas");
  let i = Math.min(1, n / Math.max(o.width, o.height));
  s.width = Math.max(1, Math.round(o.width * i));
  s.height = Math.max(1, Math.round(o.height * i));
  let a = s.getContext("2d");
  a.fillStyle = "#F7F5EC";
  a.fillRect(0, 0, s.width, s.height);
  a.drawImage(t, o.x, o.y, o.width, o.height, 0, 0, s.width, s.height);
  return s;
}
function PhotoCropDialog({
  image: t,
  onCancel: e,
  onConfirm: n
}) {
  let [r, o] = React.useState(() => to(t));
  let s = React.useRef(null);
  let i = React.useRef(r);
  let a = React.useRef(new Map());
  function l(_) {
    i.current = _;
    o(_);
  }
  React.useEffect(() => {
    let _ = to(t, r);
    let f = s.current.getContext("2d");
    f.fillStyle = "#F7F5EC";
    f.fillRect(0, 0, 1024, 1024);
    f.drawImage(t, _.x, _.y, _.width, _.height, 0, 0, 1024, 1024);
  }, [t, r]);
  function c(_) {
    let f = _.currentTarget.getBoundingClientRect();
    return {
      x: (_.clientX - f.left) / f.width,
      y: (_.clientY - f.top) / f.height
    };
  }
  function u(_) {
    let [f, g] = [..._.values()];
    return g ? {
      x: (f.x + g.x) / 2,
      y: (f.y + g.y) / 2,
      distance: Math.hypot(f.x - g.x, f.y - g.y)
    } : {
      ...f,
      distance: 0
    };
  }
  function p(_) {
    _.button !== 0 || a.current.size >= 2 || (_.preventDefault(), _.currentTarget.focus(), _.currentTarget.setPointerCapture(_.pointerId), a.current.set(_.pointerId, c(_)));
  }
  function h(_) {
    if (!a.current.has(_.pointerId)) return;
    _.preventDefault();
    let f = u(a.current);
    a.current.set(_.pointerId, c(_));
    let g = u(a.current);
    let y = f.distance > 0.01 && g.distance > 0.01 ? g.distance / f.distance : 1;
    l(Ic(t, i.current, f, g, y));
  }
  function m(_) {
    a.current.delete(_.pointerId);
  }
  function d(_) {
    l(Ic(t, i.current, {
      x: 0.5,
      y: 0.5
    }, {
      x: 0.5,
      y: 0.5
    }, _ / i.current.zoom));
  }
  function x(_) {
    let f = {
      ArrowLeft: [0.025, 0],
      ArrowRight: [-0.025, 0],
      ArrowUp: [0, 0.025],
      ArrowDown: [0, -0.025]
    }[_.key];
    f && (_.preventDefault(), l(Ic(t, i.current, {
      x: 0.5,
      y: 0.5
    }, {
      x: 0.5 + f[0],
      y: 0.5 + f[1]
    })));
    (_.key === "+" || _.key === "=") && (_.preventDefault(), d(i.current.zoom + 0.1));
    _.key === "-" && (_.preventDefault(), d(i.current.zoom - 0.1));
  }
  return <div className={"modal crop-modal"} role={"dialog"} aria-modal={"true"} aria-label={"Crop photo"}>{<div className={"crop-sheet"}>{<div className={"print-top"}>{<h2>{"Crop Photo"}</h2>}{<button className={"icon"} aria-label={"Reset crop"} onClick={() => l(to(t))}>{<svg viewBox={"0 0 24 24"} fill={"none"} stroke={"currentColor"} aria-hidden={"true"}>{<path d={"M4 11a8 8 0 1 1 2 6M4 4v7h7"} />}</svg>}</button>}</div>}{<div className={"crop-stage"}>{<div className={"crop-frame"} role={"img"} aria-label={"Photo crop preview. Drag to frame; pinch or use the zoom control."} tabIndex={"0"} data-zoom={r.zoom.toFixed(3)} data-crop={`${r.x.toFixed(2)},${r.y.toFixed(2)},${r.width.toFixed(2)},${r.height.toFixed(2)}`} onPointerDown={p} onPointerMove={h} onPointerUp={m} onPointerCancel={m} onLostPointerCapture={m} onKeyDown={x}>{<canvas ref={s} width={"1024"} height={"1024"} aria-hidden={"true"} />}{<div className={"crop-guides"} aria-hidden={"true"} />}</div>}</div>}{<div className={"crop-zoom"}>{<button className={"icon"} aria-label={"Zoom out"} disabled={r.zoom <= 1} onClick={() => d(r.zoom - 0.2)}>{"−"}</button>}{<input type={"range"} min={"1"} max={"5"} step={".01"} value={r.zoom} aria-label={"Zoom photo"} onChange={_ => d(Number(_.target.value))} />}{<button className={"icon"} aria-label={"Zoom in"} disabled={r.zoom >= 5} onClick={() => d(r.zoom + 0.2)}>{"+"}</button>}{<output aria-live={"off"}>{Math.round(r.zoom * 100)}{"%"}</output>}</div>}{<div className={"print-actions"}>{<button onClick={e}>{"Cancel"}</button>}{<button className={"primary"} onClick={() => n(i.current)}>{"Use Photo"}</button>}</div>}</div>}</div>;
}
var Vc = Object.freeze([{
  id: "citrus-cat",
  name: "Citrus / Cat",
  src: "./assets/cat-photo.webp",
  theme: "citrus",
  seed: 34387
}]);
function rC(t) {
  let e = t >>> 0;
  return () => (e = Math.imul(e, 1664525) + 1013904223 >>> 0, e / 4294967296);
}
function oC(t, e) {
  let n = t.filter(s => s.isRevealed && !s.isMine && s.neighborMines).map(s => {
    let i = fa(s.id, e.cols, e.rows);
    return {
      cells: i.filter(a => !t[a].isRevealed && !t[a].isFlagged),
      remaining: s.neighborMines - i.filter(a => t[a].isFlagged).length
    };
  }).filter(s => s.cells.length);
  for (let s of n) {
    if (s.remaining === s.cells.length) return {
      kind: "flag",
      cells: s.cells
    };
    if (s.remaining === 0) return {
      kind: "reveal",
      cells: [s.cells[0]]
    };
  }
  for (let s of n) for (let i of n) {
    if (s === i || s.cells.length >= i.cells.length || !s.cells.every(c => i.cells.includes(c))) continue;
    let a = i.cells.filter(c => !s.cells.includes(c));
    let l = i.remaining - s.remaining;
    if (l === a.length) return {
      kind: "flag",
      cells: a
    };
    if (l === 0) return {
      kind: "reveal",
      cells: [a[0]]
    };
  }
  let r = t.filter(s => !s.isRevealed && !s.isFlagged).map(s => s.id);
  let o = e.mines - t.filter(s => s.isFlagged).length;
  return r.length && o === r.length ? {
    kind: "flag",
    cells: r
  } : r.length && o === 0 ? {
    kind: "reveal",
    cells: [r[0]]
  } : null;
}
function Iv(t, e) {
  let n = Math.floor(t.rows / 2 - 1) * t.cols + Math.floor(t.cols / 2 - 1);
  let r = placeMines(createEmptyBoard(t), n, t, rC(e));
  let o = [{
    board: r,
    action: null
  }];
  r = revealCells(r, n, t);
  o.push({
    board: r,
    action: {
      kind: "reveal",
      cells: [n]
    }
  });
  for (let s = 0; s < t.cols * t.rows * 2 && !(countRevealed(r) === t.cols * t.rows - t.mines && r.filter(a => a.isFlagged).length === t.mines); s++) {
    let i = oC(r, t);
    if (!i) break;
    for (let a of i.cells) r = i.kind === "flag" ? toggleFlag(r, a, t.mines) : revealCells(r, a, t);
    o.push({
      board: r,
      action: i
    });
  }
  return {
    steps: o,
    solved: countRevealed(r) === t.cols * t.rows - t.mines
  };
}
function Lc(t, e) {
  let n;
  let r = e;
  for (let u = 0; u < 500; u++) {
    r = e + u;
    n = Iv(t, r);
    let p = countRevealed(n.steps[1].board);
    if (n.solved && n.steps.length >= 10 && n.steps.length <= 23 && p >= 8 && p <= 36) break;
    u === 499 && !n.solved && (n = Iv(t, e));
  }
  let o = 380;
  let s = 500;
  let i = 1900;
  let a = 700;
  let l = n.steps.map((u, p) => ({
    ...u,
    at: p === 0 ? 0 : p === 1 ? s : s + 1000 + (p - 2) * o
  }));
  let c = l.at(-1).at + o;
  return {
    ...n,
    selectedSeed: r,
    steps: l,
    finish: c,
    duration: c + i + a,
    blend: a
  };
}
function sC(t, e, n) {
  let r = 0;
  for (; r + 1 < t.steps.length && t.steps[r + 1].at <= e;) r++;
  let o = t.steps[r];
  let s = t.steps[Math.max(0, r - 1)];
  let i = t.solved && e >= t.finish;
  return {
    board: o.board,
    previous: s.board,
    step: r,
    action: o.action,
    revealBlend: Math.max(0, Math.min(1, (e - o.at) / (r === 1 ? 850 : 230))),
    complete: i,
    percent: Math.round(countRevealed(o.board) / (n.cols * n.rows - n.mines) * 100),
    flags: o.board.filter(a => a.isFlagged).length,
    time: Math.floor(Math.min(e, t.finish) / 1000),
    crossfade: Math.max(0, Math.min(1, (e - (t.duration - t.blend)) / t.blend))
  };
}
function Pv(t, e, n, r = !1) {
  let o = t.steps[1].at + 850;
  let s = r ? Math.min(4000, t.finish - 380) : o + e % (t.duration - o);
  return {
    ...sC(t, s, n),
    ...(r ? {
      revealBlend: 1,
      crossfade: 0
    } : {}),
    elapsed: s
  };
}
function Vv(t, e) {
  let n = t.map(s => s.sequence.duration - s.sequence.steps[1].at - 850);
  let r = (e % n.reduce((s, i) => s + i, 0) + n.reduce((s, i) => s + i, 0)) % n.reduce((s, i) => s + i, 0);
  let o = 0;
  for (; o < t.length - 1 && r >= n[o];) r -= n[o], o++;
  return {
    sample: t[o],
    next: t[(o + 1) % t.length],
    index: o,
    elapsed: r
  };
}
function of(t, e, n, r) {
  let o = themePalette(e.theme);
  let s = {
    photo: e.photo,
    board: e.board,
    s: n,
    p: o,
    phase: e.complete ? "won" : "playing"
  };
  !e.complete && e.revealBlend < 1 && e.step > 0 ? (drawBoard(t, {
    ...s,
    board: e.previous
  }), drawBoard(r.getContext("2d"), s), t.save(), t.globalAlpha = e.revealBlend, t.drawImage(r, 0, 0), t.restore()) : drawBoard(t, s);
  e.crossfade > 0 && (drawBoard(r.getContext("2d"), {
    photo: e.next.photo,
    board: e.next.sequence.steps[1].board,
    s: n,
    p: themePalette(e.next.theme),
    phase: "playing"
  }), t.save(), t.globalAlpha = e.crossfade, t.drawImage(r, 0, 0), t.restore());
}
function useIdlePreview(t, e) {
  let [n, r] = React.useState([]);
  let [o, s] = React.useState(0);
  let [i, a] = React.useState(!0);
  let [l, c] = React.useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  let u = React.useRef(0);
  React.useEffect(() => {
    let h = !0;
    Promise.all(Vc.map(m => new Promise(d => {
      let x = new Image();
      x.onload = () => d({
        ...m,
        photo: Dc(x)
      });
      x.onerror = () => d(null);
      x.src = m.src;
    }))).then(m => {
      h && r(m.filter(Boolean));
    });
    return () => {
      h = !1;
    };
  }, []);
  React.useEffect(() => {
    let h = matchMedia("(prefers-reduced-motion: reduce)");
    let m = () => c(h.matches);
    h.addEventListener("change", m);
    return () => h.removeEventListener("change", m);
  }, []);
  React.useEffect(() => {
    if (!("IntersectionObserver" in window)) return;
    let h = new IntersectionObserver(([m]) => a(m.isIntersecting), {
      threshold: 0
    });
    h.observe(document.documentElement);
    return () => h.disconnect();
  }, []);
  let p = React.useMemo(() => n.map(h => ({
    ...h,
    sequence: Lc(t, h.seed)
  })), [n, t]);
  React.useEffect(() => {
    if (!e || !i || l || !p.length) return;
    let h = performance.now();
    let m = setInterval(() => {
      let d = performance.now();
      u.current += Math.min(200, d - h);
      h = d;
      s(u.current);
    }, 60);
    return () => clearInterval(m);
  }, [e, i, l, p]);
  return React.useMemo(() => {
    if (!p.length) return null;
    let h = Vv(p, o);
    return {
      ...h.sample,
      ...Pv(h.sample.sequence, h.elapsed, t, l),
      next: h.next,
      index: h.index,
      reduced: l
    };
  }, [p, o, l, t]);
}
function iC(t) {
  let e = {};
  for (let n of t.tweaks || []) e[n.id] = n.value;
  for (let n of t.texts || []) e[n.id] = n.value;
  for (let n of t.images || []) e[n.id] = n.path;
  return e;
}
function qv(t) {
  return new Promise((e, n) => {
    let r = new Image();
    r.onload = () => e(r);
    r.onerror = () => n(new Error("This image could not be opened. Try a JPG, PNG or WebP."));
    r.src = t;
  });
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
class PuzzleAudio extends CuePlayer {
  play(cue) {
    if (cue === 'flag') this.note(659.25, .11, 0, 'triangle');
    else if (cue === 'win') this.chord([523.25, 659.25, 783.99], .32);
    else if (cue === 'lose') this.note(65.41, .28, 0, 'sine', .085, true);
    else this.note(cue === 'reveal' ? 783.99 : 523.25, .07);
  }
}
var gameSounds = new PuzzleAudio();
function _a({
  name: t
}) {
  return <svg viewBox={"0 0 24 24"} fill={"none"} stroke={"currentColor"} strokeLinecap={"round"} strokeLinejoin={"round"} aria-hidden={"true"}>{{
      restart: <React.Fragment>{<path d={"M4 11a8 8 0 1 1 2 6"} />}{<path d={"M4 4v7h7"} />}</React.Fragment>,
      sound: <React.Fragment>{<path d={"M11 5 6 9H3v6h3l5 4Z"} />}{<path d={"M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"} />}</React.Fragment>,
      mute: <React.Fragment>{<path d={"M11 5 6 9H3v6h3l5 4Z"} />}{<path d={"m16 9 5 6m0-6-5 6"} />}</React.Fragment>,
      photo: <React.Fragment>{<rect x={"3"} y={"4"} width={"18"} height={"16"} rx={"2"} />}{<circle cx={"8"} cy={"9"} r={"1.3"} />}{<path d={"m3 17 5-5 4 4 3-4 6 6"} />}</React.Fragment>,
      download: <React.Fragment>{<path d={"M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"} />}</React.Fragment>,
      flag: <React.Fragment>{<path d={"M5 22V3m0 1h13l-3 4 3 4H5"} />}</React.Fragment>,
      pause: <React.Fragment>{<path d={"M8 5v14M16 5v14"} />}</React.Fragment>,
      play: <path d={"m9 5 10 7-10 7Z"} />,
      close: <path d={"m5 5 14 14M19 5 5 19"} />,
      check: <path d={"m4 12 5 5L20 6"} />
    }[t]}</svg>;
}
function ToolButton({
  name: t,
  label: e,
  onClick: n,
  disabled: r = !1,
  pressed: o
}) {
  return <button className={"icon" + (o ? " on" : "")} aria-label={e} title={e} aria-pressed={o} onClick={n} disabled={r}>{<_a name={t} />}</button>;
}
function PhotoTitle({
  text: t
}) {
  let e = String(t).trim().split(/\s+/);
  let n = [e[0], e.slice(1).join(" ")].filter(Boolean);
  let r = n.map(bv);
  if (r.some(i => !i)) return <h1 className={"standby-title standby-title-text"}>{n.map((i, a) => <span key={a}>{i}</span>)}</h1>;
  let o = Math.max(...r.map(i => i.width));
  let s = n.length * 9 - 2;
  return <h1 className={"standby-title"} aria-label={t} style={{
    width: o * 3.25
  }}>{<svg viewBox={`0 0 ${o} ${s}`} aria-hidden={"true"}>{r.map((i, a) => <path data-title-line={a} transform={`translate(0 ${a * 9})`} d={i.path} fill={"currentColor"} key={a} />)}</svg>}</h1>;
}
function PaletteIcon({
  palette: t
}) {
  let e = React.useRef(null);
  React.useEffect(() => {
    let n = e.current.getContext("2d");
    n.clearRect(0, 0, 96, 96);
    Fc(n, t.sprite, 4, 4, 88, t);
  }, [t]);
  return <canvas className={"theme-icon"} ref={e} width={"96"} height={"96"} aria-hidden={"true"} />;
}
function App() {
  let [settings, setSettings] = React.useState(null);
  let [photo, setPhoto] = React.useState(null);
  let [o, s] = React.useState(null);
  let [loading, setLoading] = React.useState(!0);
  let [loadError, setLoadError] = React.useState("");
  let [phase, setPhase] = React.useState("idle");
  let [board, setBoard] = React.useState([]);
  let [firstMove, setFirstMove] = React.useState(!0);
  let [elapsedSeconds, setElapsedSeconds] = React.useState(0);
  let [mineIndex, setMineIndex] = React.useState(-1);
  let [S, v] = React.useState(!1);
  let [palette, setPalette] = React.useState("auto");
  let [paletteOpen, setPaletteOpen] = React.useState(!1);
  let [hostActive, setHostActive] = React.useState(!0);
  let [visible, setVisible] = React.useState(!document.hidden);
  let [j, W] = React.useState(!1);
  let [A, b] = React.useState("");
  let [E, I] = React.useState(null);
  let [V, M] = React.useState(!1);
  let [Z, we] = React.useState(null);
  let Ne = React.useRef(null);
  let ne = React.useRef(null);
  let se = React.useRef(null);
  let re = React.useRef({});
  let $ = React.useRef(0);
  let mt = React.useRef(0);
  let $e = React.useRef(null);
  let kn = React.useRef(null);
  let wr = React.useRef(null);
  let be = React.useMemo(() => Jh(settings || {}), [settings]);
  let Mo = React.useMemo(() => themePalette(palette === "auto" ? o?.choice || "citrus" : palette, o), [palette, o]);
  let G = useIdlePreview(be, phase === "idle" && visible && !j && !E && !Z && !paletteOpen);
  let K = React.useMemo(() => Lc(be, Vc[0].seed).steps[1].board, [be]);
  let ue = G;
  let ve = phase === "idle" && ue ? themePalette(ue.theme) : Mo;
  let ae = React.useRef(null);
  let Ee = countRevealed(board);
  let gt = Math.round(Ee / (be.cols * be.rows - be.mines) * 100);
  let Sn = board.filter(L => L.isFlagged).length;
  let it = !visible || !hostActive || j || !!E || !!Z;
  re.current = {
    s: be,
    board: board,
    first: firstMove,
    phase: phase,
    paused: it,
    flagMode: S,
    photo: photo,
    percent: gt,
    flags: Sn,
    time: elapsedSeconds,
    p: Mo,
    hit: mineIndex
  };
  function at() {
    se.current && clearTimeout(se.current.timer);
    se.current = null;
  }
  function ro(L) {
    clearTimeout(kn.current);
    b(L);
    kn.current = setTimeout(() => b(""), 3400);
  }
  function $s(L = !0) {
    at();
    clearInterval($e.current);
    $e.current = null;
    clearTimeout(kn.current);
    $.current++;
    W(!1);
    we(null);
    b("");
    let Q = createEmptyBoard(be);
    setBoard(Q);
    setFirstMove(!0);
    setElapsedSeconds(0);
    mt.current = 0;
    setMineIndex(-1);
    v(!1);
    I(null);
    setPaletteOpen(!1);
    setPhase(L ? "playing" : "idle");
    re.current = {
      ...re.current,
      board: Q,
      first: !0,
      time: 0,
      hit: -1,
      flags: 0,
      percent: 0,
      phase: L ? "playing" : "idle",
      paused: !visible || !hostActive,
      flagMode: !1
    };
    gameSounds.stop();
  }
  let Wc = React.useRef($s);
  Wc.current = $s;
  React.useEffect(() => {
    let L = !0;
    (async () => {
      try {
        let Q = {};
        try {
          let Lt = await fetch("./game.config.json");
          Lt.ok && (Q = await Lt.json());
        } catch {}
        let oe = iC(Q);
        let lt = await qv(oe.BG_PHOTO || "./assets/cat-photo.webp");
        let ct = Dc(lt);
        if (!L) return;
        setSettings(oe);
        setPhoto(ct);
        s(tf(ct));
        setBoard(createEmptyBoard(Jh(oe)));
        setLoading(!1);
      } catch {
        L && (setLoadError("The photo could not load. Reload to try again."), setLoading(!1));
      }
    })();
    return () => {
      L = !1;
    };
  }, []);
  React.useEffect(() => {
    if (!settings || !photo) return;
    let L = window.PlayableHostV1?.(window, {
      phase: () => re.current.phase,
      start: () => Wc.current(!0),
      activity: Q => {
        setHostActive(Q);
        Q || (at(), gameSounds.stop());
      }
    });
    wr.current = L;
    return () => L?.destroy?.();
  }, [settings]);
  React.useEffect(() => {
    let L = () => {
      setVisible(!document.hidden);
      document.hidden && (at(), gameSounds.stop());
    };
    let Q = () => {
      setVisible(!1);
      at();
      gameSounds.stop();
    };
    let oe = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", L);
    window.addEventListener("pagehide", Q);
    window.addEventListener("pageshow", oe);
    return () => {
      document.removeEventListener("visibilitychange", L);
      window.removeEventListener("pagehide", Q);
      window.removeEventListener("pageshow", oe);
      at();
      clearTimeout(kn.current);
      gameSounds.stop();
    };
  }, []);
  React.useEffect(() => {
    if (phase !== "playing" || firstMove || it) return;
    let L = performance.now();
    let Q = setInterval(() => {
      if (re.current.first || re.current.paused || re.current.phase !== "playing") return;
      let oe = performance.now();
      mt.current += Math.min(oe - L, 1500);
      L = oe;
      setElapsedSeconds(Math.floor(mt.current / 1000));
    }, 120);
    $e.current = Q;
    return () => clearInterval(Q);
  }, [phase, firstMove, it]);
  React.useEffect(() => {
    it && (at(), gameSounds.stop());
  }, [it]);
  React.useEffect(() => {
    if (!paletteOpen) return;
    let L = oe => {
      oe.target.closest(".tools") || setPaletteOpen(!1);
    };
    let Q = oe => {
      oe.key === "Escape" && (setPaletteOpen(!1), document.querySelector("[aria-label=\"Colour palette\"]")?.focus());
    };
    document.addEventListener("pointerdown", L);
    document.addEventListener("keydown", Q);
    return () => {
      document.removeEventListener("pointerdown", L);
      document.removeEventListener("keydown", Q);
    };
  }, [paletteOpen]);
  React.useEffect(() => {
    if (!E && !Z) return;
    let L = document.activeElement;
    let Q = document.querySelector("[role=dialog]");
    let oe = [...Q.querySelectorAll("button:not(:disabled),a[href],input,[tabindex='0']")];
    oe[0]?.focus();
    let lt = ct => {
      if (ct.key === "Escape" && (ct.preventDefault(), I(null), we(null)), ct.key === "Tab") {
        let Lt = oe[0];
        let cf = oe[oe.length - 1];
        ct.shiftKey && (document.activeElement === Lt || !Q.contains(document.activeElement)) ? (ct.preventDefault(), cf.focus()) : !ct.shiftKey && (document.activeElement === cf || !Q.contains(document.activeElement)) && (ct.preventDefault(), Lt.focus());
      }
    };
    document.addEventListener("keydown", lt);
    return () => {
      document.removeEventListener("keydown", lt);
      L?.focus?.();
    };
  }, [E, Z]);
  React.useEffect(() => {
    if (Z) return () => URL.revokeObjectURL(Z.url);
  }, [Z]);
  React.useEffect(() => {
    if (!Ne.current) return;
    let L = Ne.current.getContext("2d");
    phase === "idle" && ue ? (ae.current || (ae.current = document.createElement("canvas"), ae.current.width = 1024, ae.current.height = 1024), of(L, ue, be, ae.current)) : drawBoard(L, {
      photo: photo,
      board: phase === "idle" ? K : board,
      s: be,
      p: Mo,
      phase: phase === "idle" ? "playing" : phase,
      hit: mineIndex
    });
  }, [photo, board, be, Mo, phase, mineIndex, ue, K]);
  function xa(L, Q = !1) {
    let oe = re.current;
    if (oe.phase !== "playing" || oe.paused || !oe.board[L] || oe.board[L].isRevealed) return;
    gameSounds.init();
    let lt = oe.board;
    if (Q || oe.flagMode) {
      let Lt = toggleFlag(lt, L, be.mines);
      setBoard(Lt);
      re.current.board = Lt;
      gameSounds.play("flag");
      return;
    }
    if (lt[L].isFlagged) return;
    oe.first && (lt = placeMines(lt, L, be), setFirstMove(!1), re.current.first = !1);
    let ct = revealCells(lt, L, be);
    setBoard(ct);
    re.current.board = ct;
    lt[L].isMine ? (setMineIndex(L), setPhase("lost"), re.current.phase = "lost", gameSounds.play("lose")) : countRevealed(ct) === be.cols * be.rows - be.mines ? (setPhase("won"), re.current.phase = "won", gameSounds.play("win")) : gameSounds.play("reveal");
  }
  function jv(L, Q) {
    if (Q.button !== 0 || se.current || phase !== "playing" || it) return;
    gameSounds.init();
    let oe = {
      index: L,
      id: Q.pointerId,
      x: Q.clientX,
      y: Q.clientY,
      long: !1,
      timer: null
    };
    oe.timer = setTimeout(() => {
      se.current === oe && !re.current.paused && (oe.long = !0, xa(L, !0));
    }, be.longPress);
    se.current = oe;
  }
  function zv(L, Q) {
    let oe = se.current;
    if (!oe || oe.id !== Q.pointerId || oe.index !== L) return;
    let lt = !oe.long;
    at();
    lt && xa(L);
  }
  function Bv(L) {
    let Q = se.current;
    Q && Math.hypot(L.clientX - Q.x, L.clientY - Q.y) > 10 && at();
  }
  async function Uv(L) {
    let Q = L.target.files?.[0];
    if (L.target.value = "", !Q) return;
    if (Q.size > 25 * 1024 * 1024) {
      ro("Choose a photo smaller than 25 MB.");
      return;
    }
    if (!/^image\/(jpeg|png|webp|avif|gif|bmp)$/.test(Q.type)) {
      ro("Try a JPG, PNG or WebP photo.");
      return;
    }
    let oe = ++$.current;
    W(!0);
    setPaletteOpen(!1);
    at();
    let lt = URL.createObjectURL(Q);
    let ct = !1;
    try {
      let Lt = await qv(lt);
      if (Lt.naturalWidth * Lt.naturalHeight > 64000000) throw new Error("This photo is too large. Try a smaller copy.");
      if (oe !== $.current) return;
      we({
        image: Lt,
        url: lt
      });
      ct = !0;
    } catch (Lt) {
      oe === $.current && ro(Lt.message || "Could not open that photo. Try another.");
    } finally {
      ct || URL.revokeObjectURL(lt);
      oe === $.current && W(!1);
    }
  }
  function Gv(L) {
    try {
      let Q = Dv(Z.image, L);
      let oe = tf(Q);
      setPhoto(Q);
      M(!0);
      s(oe);
      setPalette("auto");
      Wc.current(re.current.phase !== "idle");
    } catch {
      ro("Could not crop this photo. Try another framing.");
    }
  }
  async function $v() {
    at();
    setPaletteOpen(!1);
    try {
      await document.fonts.ready;
      let L = re.current;
      if (L.phase === "idle" || L.first) return;
      let Q = Ov({
        ...L,
        phase: L.phase,
        title: settings.GAME_TITLE || "Photo Minesweeper",
        resultText: L.phase === "won" ? settings.TXT_WIN || "Picture complete" : L.phase === "lost" ? settings.TXT_LOSE || "Boom!" : "In progress"
      });
      (() => {
        const dataURL = Q.toDataURL("image/png");
        const filename = `photo-minesweeper-${L.p.id}-${Date.now()}`;
        if (window.tt?.saveDataURL) {
          window.tt.saveDataURL({ dataURL, filename, extension:"png", saveToAlbum:"image", fail:()=>ro("Could not save. Try again.") });
          return;
        }
        const link = document.createElement("a");
        link.href = dataURL;
        link.download = filename + ".png";
        document.getElementById("root").append(link);
        link.click();
        link.remove();
      })();
      gameSounds.stop();
    } catch {
      ro("Could not prepare the picture. Please try again.");
    }
  }
  function af(L) {
    setPalette(L);
    setPaletteOpen(!1);
  }
  if (loading || loadError) return <div className={"loading"} role={"status"}>{<span aria-hidden={"true"}>{<i />}{<i />}{<i />}{<i />}</span>}{<p>{loadError || "Loading your picture"}</p>}{loadError && <button onClick={() => location.reload()}>{"Reload"}</button>}</div>;
  let Hv = phase === "idle" ? ue ? `${ue.percent}% revealed` : "" : phase === "won" ? settings.TXT_WIN || "Picture complete" : phase === "lost" ? settings.TXT_LOSE || "Boom!" : firstMove ? "First tap is safe" : `${gt}% revealed`;
  let lf = phase === "idle" && ue ? ue.flags : Sn;
  let Qv = phase === "idle" && ue ? ue.time : elapsedSeconds;
  return <main className={"shell"} onClick={phase === "idle" ? () => Wc.current(true) : undefined} onKeyDown={event => {
    if (phase === "idle" && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      Wc.current(true);
    }
  }} role={phase === "idle" ? "button" : undefined} aria-label={phase === "idle" ? "Tap to play" : undefined} tabIndex={phase === "idle" ? 0 : undefined} style={{
    "--ink": ve.ink,
    "--tile": ve.tile
  }} data-phase={phase} data-theme={ve.id} data-colour-mode={palette} data-demo-sample={phase === "idle" ? ue?.id : void 0} data-demo-step={phase === "idle" ? ue?.step : void 0} data-paused={it}>{phase !== "idle" && <div className={"hud"}>{<span className={"remaining"} aria-label={`${be.mines - lf} mines remaining`}>{<_a name={"flag"} />}{String(be.mines - lf).padStart(2, "0")}</span>}{<span className={"time"}>{<span aria-label={"Elapsed time"}>{formatTime(Qv)}</span>}</span>}</div>}{<section className={"board-area"} aria-label={"Photo board"}>{<div className={"board" + (it && phase === "playing" ? " paused" : "")}>{phase === "idle" && <PhotoTitle text={settings.GAME_TITLE || "Photo Minesweeper"} />}{<canvas ref={Ne} width={"1024"} height={"1024"} aria-hidden={"true"} />}{phase === "playing" && !it && <div className={"cells"} role={"group"} aria-label={"Minesweeper grid"} style={{
          gridTemplateColumns: `repeat(${be.cols},1fr)`,
          gridTemplateRows: `repeat(${be.rows},1fr)`
        }}>{board.map(L => <button className={"cell"} data-cell={L.id} aria-label={`Cell ${L.id + 1}: ${L.isRevealed ? L.isMine ? "mine" : L.neighborMines + " adjacent mines" : L.isFlagged ? "flagged" : "covered"}`} onPointerDown={Q => jv(L.id, Q)} onPointerUp={Q => zv(L.id, Q)} onPointerMove={Bv} onPointerLeave={at} onPointerCancel={at} onContextMenu={Q => {
            Q.preventDefault();
            at();
            xa(L.id, !0);
          }} onKeyDown={Q => {
            (Q.key === "Enter" || Q.key === " ") && !Q.repeat && (Q.preventDefault(), xa(L.id, Q.shiftKey));
          }} key={L.id} />)}</div>}{it && phase === "playing" && <div className={"board-overlay"}>{<span>{j ? "Opening photo" : "Paused"}</span>}</div>}</div>}</section>}{phase !== "idle" && <div className={"bottom-ui"}>{<div className={"progress"} role={"status"}>{<div className={"track"}>{<i style={{
            width: `${phase === "idle" ? ue?.percent || 0 : gt}%`
          }} />}</div>}{<span>{Hv}</span>}</div>}{<footer className={"tools"}>{<button className={"icon flag-tool" + (S ? " on" : "")} aria-label={"Flag mode"} title={"Flag mode"} aria-pressed={S} disabled={phase !== "playing" || it} onClick={() => {
          v(!S);
          re.current.flagMode = !S;
        }}>{<_a name={"flag"} />}</button>}{<button className={"icon"} aria-label={"Colour palette"} aria-expanded={paletteOpen} onClick={() => setPaletteOpen(L => !L)}>{<span className={"swatch-icon"} aria-hidden={"true"}>{<i />}{<i />}{<i />}{<i />}</span>}</button>}{<ToolButton name={"photo"} label={"Change photo"} disabled={j} onClick={() => ne.current.click()} />}{<ToolButton name={"restart"} label={phase === "won" || phase === "lost" ? "Play Again" : "Restart"} disabled={j || !!Z} onClick={() => $s(!0)} />}{<ToolButton name={"download"} label={"Save picture"} disabled={phase === "idle" || firstMove || j} onClick={$v} />}{<input ref={ne} type={"file"} accept={"image/jpeg,image/png,image/webp,image/avif,image/gif,image/bmp"} aria-label={"Upload photo"} onChange={Uv} />}{paletteOpen && <div className={"theme-pop"} role={"group"} aria-label={"Visual themes"}>{<div className={"swatches"}>{Object.values(ef).map(L => <button className={"colour-swatch"} aria-label={`${L.name} ${Mc[L.sprite].label} theme`} aria-pressed={palette === L.id} onClick={() => af(L.id)} style={{
              "--swatch": L.tile,
              "--swatch-ink": L.ink,
              "--accent-one": L.number,
              "--accent-two": L.second
            }} key={L.id}>{<span className={"swatch-fill"} aria-hidden={"true"}>{<i />}{<i />}</span>}{<PaletteIcon palette={L} />}{palette === L.id && <span className={"chosen"} aria-hidden={"true"}>{<_a name={"check"} />}</span>}</button>)}</div>}{<button className={"auto-swatch"} aria-label={"Automatically match photo"} aria-pressed={palette === "auto"} onClick={() => af("auto")}>{<span className={"auto-colours"} aria-hidden={"true"} />}{<svg viewBox={"0 0 24 24"} aria-hidden={"true"} fill={"none"} stroke={"currentColor"}>{<path d={"m13 3 2.3 6.7L22 12l-6.7 2.3L13 21l-2.3-6.7L4 12l6.7-2.3Z"} />}{<path d={"M4 2v5M1.5 4.5h5"} />}</svg>}{palette === "auto" && <span className={"chosen"} aria-hidden={"true"}>{<_a name={"check"} />}</span>}</button>}</div>}</footer>}</div>}{A && <div className={"toast"} role={"alert"}>{A}</div>}{Z && <PhotoCropDialog image={Z.image} onCancel={() => we(null)} onConfirm={Gv} />}{E && <div className={"modal"} role={"dialog"} aria-modal={"true"} aria-label={"Save your picture"} onKeyDown={L => {
      L.key === "Escape" && I(null);
    }}>{<div className={"print-sheet"}>{<div className={"print-top"}>{<h2>{"Your Picture"}</h2>}{<ToolButton name={"close"} label={"Close preview"} onClick={() => I(null)} />}</div>}{<img className={"print-image"} src={E.url} alt={"Your current photo minesweeper artwork"} />}{<div className={"print-actions"}>{<button onClick={() => I(null)}>{"Back"}</button>}{<button className={"primary"} onClick={$v}>{"Download PNG"}</button>}</div>}</div>}</div>}</main>;
}

// The scene and its styles belong to this editable game module.
const sceneStyles = `/* bundle.css */
@font-face{
font-family:Poppins;src:url(./assets/fonts/poppins/Poppins-Regular.woff2) format("woff2");font-weight:400;font-display:swap}
@font-face{
font-family:Poppins;src:url(./assets/fonts/poppins/Poppins-Bold.woff2) format("woff2");font-weight:700;font-display:swap}
:root{
color-scheme:light;background:#f7f5ec;color:#25251d;font-family:Poppins,Arial,PingFang SC,sans-serif;font-synthesis:none}
*{
box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body,#game-root{
width:100%;height:100%;margin:0;overflow:hidden;background:#f7f5ec}
body{
overscroll-behavior:none}
button,a,input{
font:inherit}
button{
color:inherit;cursor:pointer;touch-action:manipulation;-webkit-user-select:none;user-select:none}
button:disabled{
cursor:default;opacity:.4}
button:focus-visible,a:focus-visible{
outline:3px solid var(--ink);outline-offset:3px}
button:active:not(:disabled){
transform:translateY(1px)}
button svg{
width:20px;height:20px;flex-shrink:0;stroke-width:1.65;pointer-events:none}
button{
border:0;background:none}
h1,p{
margin:0}
.shell{
--ink:#25251d;--tile:#f4f646;color:var(--ink);height:100%;width:min(100%,500px);margin:auto;padding:calc(36px + env(safe-area-inset-top,0px)) 30px calc(50px + env(safe-area-inset-bottom,0px));display:grid;grid-template-rows:auto auto minmax(0,1fr) auto auto;gap:12px;position:relative}
.top{
display:flex;align-items:center;gap:8px;justify-content:space-between}
.top h1{
font-size:24px;line-height:1.08;font-weight:700;letter-spacing:-1.05px;max-width:245px;min-width:0;overflow-wrap:anywhere}
.top h1 span{
display:block}
.head-actions{
display:flex;align-items:center;gap:0}
.icon{
width:44px;height:44px;display:inline-flex;align-items:center;justify-content:center;border-radius:50%;padding:0}
.icon:hover:not(:disabled){
background:color-mix(in srgb,var(--ink) 6%,transparent)}
.icon.on{
background:var(--ink);color:#f7f5ec}
.hud{
display:flex;align-items:center;justify-content:space-between;font:24px/1.1 ui-monospace,Menlo,monospace;font-variant-numeric:tabular-nums}
.remaining{
display:flex;gap:8px;align-items:center}
.remaining svg{
height:20px;width:20px}
.time{
display:flex;align-items:center;gap:5px;font-size:24px}
.time .icon{
width:30px;height:30px;min-width:30px}
.time .icon svg{
width:16px;height:16px}
.board-area{
min-height:0;container-type:size;display:flex;align-items:center;justify-content:center}
.board{
position:relative;width:min(100cqw,100cqh);height:min(100cqw,100cqh);flex-shrink:0;touch-action:none;isolation:isolate}
.board canvas{
width:100%;height:100%;display:block}
.cells{
position:absolute;inset:0;display:grid}
.cell{
margin:0;padding:0;border-radius:0;touch-action:none;min-width:0;position:relative}
.cell:focus-visible{
outline:2px solid #fff;outline-offset:-4px;box-shadow:inset 0 0 0 3px var(--ink);z-index:2}
.cell:active:not(:disabled){
transform:none;box-shadow:inset 0 0 0 2px var(--ink)}
.board.paused canvas{
filter:blur(5px);opacity:.35}
.board-overlay{
position:absolute;inset:0;display:grid;place-content:center;text-align:center;gap:14px;z-index:4;background:transparent}
.board-overlay .primary{
box-shadow:0 5px 22px #171c1830}
.primary{
background:var(--ink);color:#f7f5ec;border:1px solid var(--ink);border-radius:28px;min-height:46px;padding:10px 24px;font-size:14px;font-weight:700;display:flex;align-items:center;justify-content:center;gap:9px}
.progress{
display:flex;align-items:center;gap:12px;min-height:20px;font-size:13px;line-height:1.3}
.track{
height:5px;border-radius:5px;background:color-mix(in srgb,var(--ink) 15%,transparent);flex:1;overflow:hidden}
.track i{
display:block;height:100%;background:var(--ink);transition:width .25s}
.progress span{
white-space:nowrap}
.tools{
display:flex;align-items:center;justify-content:space-between;gap:5px;position:relative}
.modes{
display:flex;border:1px solid var(--ink);border-radius:26px;overflow:hidden;flex:1;max-width:214px;height:46px}
.modes button{
flex:1;font-size:13px;padding:0 9px;font-weight:700;min-width:0}
.modes button.selected{
background:var(--ink);color:var(--tile)}
.tools>.icon{
border:1px solid var(--ink);width:44px;height:44px;flex-shrink:0}
.swatch-icon{
width:20px;height:20px;display:grid;grid-template-columns:1fr 1fr;gap:2px;transform:rotate(-8deg);pointer-events:none}
.swatch-icon i{
background:#f4f646}
.swatch-icon i:nth-child(2){
background:#e9b8f5}
.swatch-icon i:nth-child(3){
background:#bdeb8b}
.swatch-icon i:nth-child(4){
background:var(--ink)}
.theme-pop{
position:absolute;bottom:60px;right:0;padding:12px;background:#f7f5ec;border:1px solid var(--ink);border-radius:18px;box-shadow:0 7px 30px #1d291c22;z-index:8;width:236px}
.swatches{
display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.swatches button,.auto-swatch{
position:relative;display:grid;place-items:center;min-height:54px;min-width:44px;padding:4px;border:1px solid transparent;border-radius:9px}
.swatches button[aria-pressed=true],.auto-swatch[aria-pressed=true]{
border-color:var(--ink)}
.swatch-fill,.auto-colours{
position:absolute;inset:4px;border-radius:5px;overflow:hidden;border:1px solid #25251d35;background:var(--swatch)}
.swatch-fill i{
position:absolute;bottom:0;width:50%;height:7px;left:0;background:var(--accent-one)}
.swatch-fill i+i{
left:50%;background:var(--accent-two)}
.auto-colours{
background:conic-gradient(from 15deg,#f4f646 0deg 120deg,#e9b8f5 120deg 240deg,#bdeb8b 240deg 360deg)}
.auto-swatch>svg{
position:relative;width:25px;height:25px;stroke:#25251d;stroke-width:1.7;filter:drop-shadow(0 1px 0 #fff8)}
.chosen{
position:absolute;right:1px;bottom:1px;width:20px;height:20px;border-radius:50%;display:grid;place-items:center;background:var(--ink);color:#f7f5ec;border:2px solid #f7f5ec;pointer-events:none}
.chosen svg{
width:13px;height:13px;stroke-width:2.3}
.pixel-title{
display:flex;flex-direction:column;gap:6px;flex:1;align-items:flex-start}
.top .pixel-title svg{
display:block;max-width:100%;height:24px;flex-shrink:0}
.pixel-title span{
font-size:24px}
.result-action{
flex:1;max-width:214px}
.toast{
position:absolute;bottom:calc(106px + env(safe-area-inset-bottom,0px));left:30px;right:30px;background:var(--ink);color:#fffdf5;border-radius:10px;padding:10px 13px;font-size:13px;text-align:center;z-index:10;box-shadow:0 6px 20px #1112}
.loading{
height:100%;display:grid;place-content:center;gap:16px;text-align:center;color:#25251d}
.loading span{
width:32px;height:32px;justify-self:center;display:grid;grid-template-columns:1fr 1fr;gap:3px;animation:turn 1.8s ease-in-out infinite}
.loading i{
background:#f4f646;border:1px solid #25251d}
.loading p{
font-size:14px}
.modal{
position:fixed;inset:0;background:#f7f5ec;z-index:20;display:flex;align-items:center;justify-content:center;padding:30px 25px calc(40px + env(safe-area-inset-bottom,0px));color:var(--ink)}
.print-sheet{
width:min(100%,430px);height:100%;display:flex;flex-direction:column;align-items:center;gap:16px}
.print-top{
width:100%;display:flex;align-items:center;justify-content:space-between}
.print-top h2{
font-size:24px;letter-spacing:-.8px;margin:0}
.print-image{
min-height:0;flex:1;width:100%;object-fit:contain;user-select:auto;-webkit-touch-callout:default}
.print-actions{
display:flex;width:100%;gap:10px}
.print-actions a{
flex:1;text-decoration:none}
.print-actions button{
border:1px solid var(--ink);border-radius:30px;padding:10px 22px;min-height:46px}
.crop-modal{
padding:24px 24px max(24px,env(safe-area-inset-bottom,0px))}
.crop-sheet{
width:min(100%,430px);height:100%;display:flex;flex-direction:column;gap:12px}
.crop-stage{
flex:1;min-height:0;display:flex;align-items:center;justify-content:center}
.crop-frame{
position:relative;width:min(100%,calc(100dvh - 250px));aspect-ratio:1;overflow:hidden;border:1px solid var(--ink);touch-action:none;cursor:grab}
.crop-frame:active{
cursor:grabbing}
.crop-frame canvas{
display:block;width:100%;height:100%;pointer-events:none}
.crop-guides{
position:absolute;inset:0;pointer-events:none;background:linear-gradient(to right,transparent calc(33.333% - .5px),#fff8 33.333%,transparent calc(33.333% + .5px),transparent calc(66.666% - .5px),#fff8 66.666%,transparent calc(66.666% + .5px)),linear-gradient(to bottom,transparent calc(33.333% - .5px),#fff8 33.333%,transparent calc(33.333% + .5px),transparent calc(66.666% - .5px),#fff8 66.666%,transparent calc(66.666% + .5px));box-shadow:inset 0 0 0 1px #fff8}
.crop-zoom{
width:100%;display:flex;align-items:center;gap:5px;flex-shrink:0}
.crop-zoom input{
display:block;flex:1;width:0;min-width:0;height:44px;accent-color:var(--ink);touch-action:pan-x}
.crop-zoom button{
font:26px/1 Poppins,sans-serif}
.crop-zoom output{
min-width:43px;text-align:right;font:12px monospace}
.crop-sheet .print-actions{
flex-shrink:0}
.crop-sheet .print-actions button{
flex:1;padding:10px 12px}
.screen-reader{
position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)}
input[type=file]{
display:none}
@keyframes turn{
50%{
transform:rotate(90deg)}
}
@media (max-width:350px){
.shell{
gap:10px}
.top h1{
font-size:24px}
.tools{
gap:4px}
.modes button{
font-size:12px;padding:0 6px}
.tools>.icon{
width:44px;min-width:44px}
.progress{
font-size:12px}
}
@media (min-height:760px){
.shell{
gap:16px;grid-template-rows:auto auto minmax(0,1fr) auto auto}
.board-area{
padding:0}
}
@media (max-height:510px){
.shell{
padding-top:calc(30px + env(safe-area-inset-top,0px));padding-bottom:calc(50px + env(safe-area-inset-bottom,0px));gap:8px}
.top h1{
font-size:24px}
.head-actions{
gap:0}
.top .icon{
width:38px}
.hud{
font-size:24px}
}
@media (prefers-reduced-motion:reduce){
*{
animation:none!important;transition:none!important}
}
.theme-icon{
position:relative;width:32px;height:32px;margin-top:-5px;pointer-events:none}
.auto-swatch{
margin-top:10px;width:100%;min-height:44px;border-color:#25251d30}
.auto-swatch .auto-colours{
inset:5px;width:42px;left:calc(50% - 21px)}
.auto-swatch .chosen{
bottom:10px;right:9px}
.shell[data-phase=idle]{
padding:calc(clamp(78px,15.4dvh,110px) + env(safe-area-inset-top,0px)) 60px calc(130px + env(safe-area-inset-bottom,0px)) 60px;grid-template-rows:auto minmax(0,1fr);gap:20px}
.shell[data-phase=idle] .top{
justify-content:center}
.shell[data-phase=idle] .pixel-title{
align-items:center;text-align:center}
.shell[data-phase=idle] .board-area{
align-items:flex-start;justify-content:center;padding:0}
.shell[data-phase=idle] .board{
pointer-events:none}
@media (max-height:510px){
.shell[data-phase=idle]{
padding-top:60px;padding-bottom:110px;gap:16px}
}
.shell:not([data-phase=idle]){
width:min(100%,500px,calc(100dvh - 68px - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px)));padding:env(safe-area-inset-top,0px) 30px env(safe-area-inset-bottom,0px);grid-template-rows:minmax(44px,1fr) auto minmax(44px,1fr);gap:0}
.shell:not([data-phase=idle]) .hud{
align-self:center;height:30px;transform:translateY(.5px)}
.shell:not([data-phase=idle]) .board-area{
width:100%;height:auto;aspect-ratio:1;container-type:normal}
.shell:not([data-phase=idle]) .board{
width:100%;height:100%;aspect-ratio:1}
.shell .bottom-ui{
align-self:center;display:flex;flex-direction:column;gap:12px;width:100%;transform:translateY(-.5px)}
.shell .progress{
position:absolute;width:1px;height:1px;min-height:0;margin:-1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);clip-path:inset(50%);white-space:nowrap}
.shell .progress .track{
display:none}
.shell .tools{
display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:0}
.shell .tools>.icon{
width:100%;min-width:0;height:44px;border:0;border-radius:6px;position:relative}
.shell .tools>.icon svg{
width:22px;height:22px;stroke-width:1.65}
.shell .tools>.icon.on{
color:var(--ink);background:transparent}
.shell .tools>.flag-tool.on{
background:transparent}
.shell .tools>.flag-tool.on svg{
fill:var(--ink)}
.shell .swatch-icon{
width:18px;height:18px;gap:3px;transform:none}
.shell .swatch-icon i{
background:transparent;border:1.5px solid currentColor}
.shell[data-phase=idle]{
grid-template-rows:minmax(0,1fr);gap:0}
.shell[data-phase=idle] .board-area{
align-items:center}
.shell[data-phase=idle] .standby-title{
position:absolute;left:50%;bottom:calc(100% + 18px);transform:translate(-50%);max-width:100%;margin:0;color:#25251d;text-align:left;font-size:0;line-height:0;pointer-events:none}
.shell[data-phase=idle] .standby-title svg{
display:block;width:100%;height:auto;overflow:visible}
.shell[data-phase=idle] .standby-title-text{
width:max-content;font:700 23px/1.3 Poppins,Arial,sans-serif}
.shell[data-phase=idle] .standby-title-text span{
display:block}
@media (max-height:510px){
.shell[data-phase=idle]{
padding-top:calc(100px + env(safe-area-inset-top,0px))}
}
.shell[data-phase=idle] .board{
transform:translateY(16px)}
.shell[data-phase=idle] .standby-title{
bottom:calc(100% + 34px)}


html,body,#game-root{
height:100%;width:100%;margin:0;background:#f7f5ec;overflow:hidden}
`;
const sceneMarkup = `<div id="game-root"></div>`;
const labelKeys = {
  "Photo Minesweeper": "GAME_TITLE"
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
  document.title = textSettings.GAME_TITLE || "Photo Minesweeper";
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
        if (message.type === 'init') reply('ready');else if (message.type === 'activity' && typeof message.active === 'boolean') {
          handlers.activity?.(message.active);
        } else if (message.type === 'start' && ['tap-to-play', 'original-view'].includes(message.reason)) {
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
        },
        destroy() {
          if (enabled) win.removeEventListener('message', receive);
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
