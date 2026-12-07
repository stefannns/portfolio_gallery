// Gesture-only musical sound design. Shares the game's context, with no workers,
// sensors, downloads, or autonomous preview audio.
function createMagicAudio(theme, options={}) {
 const profiles={
  aurelia:{notes:[261.63,293.66,329.63,392,440,523.25],bed:130.81,wave:'sine',cutoff:2400,period:.36,tail:.65},
  lightning:{notes:[146.83,196,220,293.66,392,440],bed:73.42,wave:'triangle',cutoff:2600,period:.22,tail:.24},
  constellation:{notes:[392,440,523.25,587.33,659.25,783.99],bed:196,wave:'sine',cutoff:3200,period:.3,tail:.8},
  fire:{notes:[130.81,164.81,196,261.63,293.66,392],bed:65.41,wave:'triangle',cutoff:1400,period:.27,tail:.23},
  void:{notes:[146.83,174.61,220,293.66,349.23,440],bed:73.42,wave:'sine',cutoff:1900,period:.36,tail:.65},
  ice:{notes:[587.33,659.25,783.99,880,1046.5,1174.66],bed:293.66,wave:'sine',cutoff:3400,period:.28,tail:.46},
  dragon:{notes:[196,220,261.63,293.66,392,440],bed:98,wave:'sine',cutoff:2300,period:.3,tail:.5},
  bloom:{notes:[329.63,392,440,523.25,659.25,783.99],bed:164.81,wave:'sine',cutoff:2800,period:.34,tail:.65}
 };
 const p=profiles[theme]||profiles.aurelia,pointers=new Map(),voices=new Set();
 const stats={started:0,denied:0,peakVoices:0};
 let ctx=null,ownsContext=false,bus=null,bed=null,dead=false,gesture=0,startedGesture=-1,serial=0,lastIndex=-1;
 let x=.5,y=.5,motion=0,age=0,lastAccent=-10,lastRelease=-10,settling=false;
 const unit=(n,f=.5)=>Number.isFinite(n)?Math.max(0,Math.min(1,n)):f;
 const allowed=()=>!dead&&!document.hidden&&(!options.isActive||options.isActive());
 function releaseBus(){
  if(!bus)return;
  for(const node of [bus.input,bus.filter,bus.limit,bus.output])try{node.disconnect();}catch(_){}
  bus=null;
  if(ownsContext&&ctx){try{ctx.close()?.catch(()=>{});}catch(_){}ctx=null;}
 }
 function ensureBus(){
  if(bus)return true;
  if(!ctx||ctx.state!=='running')return false;
  try{
   const input=ctx.createGain(),filter=ctx.createBiquadFilter(),limit=ctx.createDynamicsCompressor(),output=ctx.createGain();
   input.gain.value=.5;filter.type='lowpass';filter.frequency.value=p.cutoff;filter.Q.value=.5;
   limit.threshold.value=-12;limit.knee.value=12;limit.ratio.value=5;limit.attack.value=.004;limit.release.value=.14;
   output.gain.value=.68;input.connect(filter);filter.connect(limit);limit.connect(output);output.connect(ctx.destination);
   bus={input,filter,limit,output};return true;
  }catch(_){stats.denied++;return false;}
 }
 function ended(voice){
  voices.delete(voice);for(const node of voice.nodes)try{node.disconnect();}catch(_){}
  if(dead&&voices.size===0)releaseBus();
 }
 function stopVoice(voice,fade=.025){
  if(voice.stopping)return;voice.stopping=true;
  const now=ctx?.currentTime||0;
  try{voice.gain.gain.cancelScheduledValues(now);voice.gain.gain.setTargetAtTime(.0001,now,Math.max(.004,fade/4));voice.source.stop(now+fade);}catch(_){ended(voice);}
 }
 function room(priority){
  for(const voice of [...voices])if(voice.end<=ctx.currentTime)ended(voice);
  const live=[...voices].filter(v=>!v.stopping);
  if(live.length<8)return true;
  const candidate=live.filter(v=>!v.loop&&v.priority<=priority).sort((a,b)=>a.priority-b.priority||a.end-b.end)[0];
  if(!candidate)return false;stopVoice(candidate,.012);return true;
 }
 function tone(frequency,duration,weight=1,delay=0,to=frequency,priority=1,wave=p.wave){
  if(!allowed()||!ensureBus()||!room(priority))return;
  try{
   const now=ctx.currentTime+delay,source=ctx.createOscillator(),gain=ctx.createGain(),trim=ctx.createGain();
   source.type=wave;source.frequency.setValueAtTime(Math.max(40,frequency),now);
   source.frequency.exponentialRampToValueAtTime(Math.max(40,to),now+duration*.8);
   gain.gain.setValueAtTime(.0001,now);gain.gain.linearRampToValueAtTime(.20,now+(theme==='lightning'?.006:.018));
   gain.gain.exponentialRampToValueAtTime(.0001,now+duration);trim.gain.value=Math.max(.08,Math.min(1,weight));
   source.connect(gain);gain.connect(trim);trim.connect(bus.input);
   const voice={source,gain,nodes:[source,gain,trim],end:now+duration+.02,priority,loop:false,stopping:false};
   voices.add(voice);stats.started++;stats.peakVoices=Math.max(stats.peakVoices,voices.size);
   source.onended=()=>ended(voice);source.start(now);source.stop(voice.end);
  }catch(_){stats.denied++;}
 }
 function note(){
  let index=(Math.floor(x*p.notes.length)+serial++)%p.notes.length;
  if(index===lastIndex)index=(index+2)%p.notes.length;lastIndex=index;return p.notes[index];
 }
 function startBed(){
  if(bed||!ensureBus())return;
  bed=[];
  for(let i=0;i<2;i++){
   if(!room(0))break;
   try{
    const source=ctx.createOscillator(),gain=ctx.createGain(),trim=ctx.createGain(),now=ctx.currentTime;
    source.type=theme==='fire'&&i===0?'triangle':'sine';source.frequency.value=p.bed*(i?2.004:1);
    gain.gain.setValueAtTime(.0001,now);gain.gain.linearRampToValueAtTime(.18,now+.14);trim.gain.value=i?.035:.07;
    source.connect(gain);gain.connect(trim);trim.connect(bus.input);
    const voice={source,gain,trim,nodes:[source,gain,trim],end:Infinity,priority:0,loop:true,stopping:false};
    voices.add(voice);bed.push(voice);stats.started++;stats.peakVoices=Math.max(stats.peakVoices,voices.size);
    source.onended=()=>ended(voice);source.start(now);
   }catch(_){stats.denied++;}
  }
 }
 function stopBed(){if(!bed)return;for(const voice of bed)stopVoice(voice,.08);bed=null;}
 function startCue(){
  if(!pointers.size||startedGesture===gesture||!allowed()||ctx?.state!=='running')return;
  startedGesture=gesture;startBed();const f=note();
  if(theme==='lightning'){tone(f,.12,.95,0,f*2,2);tone(f*2,.13,.32,.025,f*1.5,2);}
  else if(theme==='fire'){tone(f,.2,.8,0,f*.55,2);tone(f*3,.14,.22,.015,f*2,2);}
  else if(theme==='void'){tone(f,.48,.8,0,f*.5,2);tone(f*3,.5,.32,.035,f*2,2);}
  else{tone(f,p.tail,.85,0,f*1.003,2);tone(f*1.5,p.tail*.7,.25,.035,f*1.5,2);}
 }
 function unlock(){
  if(!allowed())return;
  try{
   if(!ctx||ctx.state==='closed'){
    const shared=options.sharedAudio||null;
    if(shared){shared.unlock();ctx=shared.ctx;ownsContext=false;}
    else{const Context=window.AudioContext||window.webkitAudioContext;if(!Context)return;ctx=new Context({latencyHint:'interactive'});ownsContext=true;}
   }
   if(!ctx)return;
   const resume=ctx.resume();
   if(ctx.state==='running')startCue();
   resume?.then(()=>{if(allowed())startCue();}).catch(()=>{stats.denied++;});
  }catch(_){stats.denied++;}
 }
 function down(point){
  if(!allowed()||pointers.size>=4)return;
  const id=point.id??0;if(pointers.has(id))return;
  const first=pointers.size===0;x=unit(point.x);y=unit(point.y);
  pointers.set(id,{x,y,time:performance.now()});
  if(first){gesture++;age=0;motion=.25;lastAccent=-10;settling=false;}unlock();
 }
 function move(point){
  if(!allowed()){cancel();return;}
  const old=pointers.get(point.id??0);if(!old)return;
  x=unit(point.x);y=unit(point.y);const now=performance.now(),dt=Math.max(.008,(now-old.time)/1000);
  motion=Math.min(1.5,Math.max(motion,Math.hypot(x-old.x,y-old.y)/dt*.32));
  pointers.set(point.id??0,{x,y,time:now});
 }
 function accent(){
  const f=note(),strength=Math.min(1,.3+motion*.6);
  if(theme==='lightning'){tone(f,.085,strength,0,f*1.8);tone(f*2,.11,.2,.018,f*1.35);}
  else if(theme==='fire')tone(f*.8,.12,strength*.62,0,f*.5);
  else if(theme==='void'){tone(f,.38,strength*.65,0,f*.72);tone(f*4,.35,.2,.025,f*3);}
  else if(theme==='dragon'){tone(f,.3,strength*.7,0,f*1.125);tone(f*2,.25,.12,.03,f*2.03);}
  else{tone(f,p.tail,strength*.6);if(motion>.7)tone(f*2,p.tail*.45,.12,.04);}
 }
 function tick(dt){
  if(!allowed()){cancel();return;}
  if(!pointers.size||ctx?.state!=='running')return;
  startCue();age+=Math.max(0,Math.min(.05,dt));motion*=Math.exp(-Math.max(0,dt)*3.8);
  if(bed){const now=ctx.currentTime;bed.forEach((voice,i)=>{
   try{voice.source.frequency.setTargetAtTime(p.bed*(i?2.004:1)*(1+x*.08+motion*.16),now,.065);
    voice.trim.gain.setTargetAtTime((i?.035:.07)*(1+motion*2.5)*(1+Math.sin(age*2.1)*.13),now,.09);
   }catch(_){}
  });}
  const grow=theme==='bloom'||theme==='fire'||theme==='void';
  if(age-lastAccent>p.period+(motion<.13?.35:0)&&(motion>.1||(grow&&age-lastAccent>.8))){lastAccent=age;accent();}
 }
 function up(point,power=.5){
  const id=point?.id??0;if(!pointers.has(id))return;
  pointers.delete(id);if(pointers.size)return;
  stopBed();if(!allowed()){cancel();return;}
  if(!ctx||ctx.state!=='running')return;
  const now=ctx.currentTime;if(now-lastRelease<.16)return;lastRelease=now;
  const f=note(),strength=.65+unit(power)*.3;settling=true;
  if(theme==='lightning'){tone(196,.22,strength,0,73.42,3,'triangle');tone(587.33,.28,.55,.025,293.66,3);}
  else if(theme==='fire'){tone(164.81,.38,strength,0,55,3,'triangle');tone(659.25,.24,.3,.025,220,3);}
  else if(theme==='void'){tone(220,.7,strength,0,55,3);tone(880,.55,.35,.04,440,3);tone(1174.66,.48,.2,.085,587.33,3);}
  else if(theme==='ice'){[1,1.2599,1.4983,2].forEach((ratio,i)=>tone(783.99*ratio,.36+i*.045,strength*(i? .28:.7),i*.025,783.99*ratio*.96,3));}
  else if(theme==='dragon'){tone(196,.66,strength,0,392,3);tone(293.66,.6,.4,.045,440,3);tone(587.33,.5,.23,.09,783.99,3);}
  else{[1,1.2599,1.5].forEach((ratio,i)=>tone(f*ratio,p.tail+.18,strength*(i?.34:.8),i*.045,f*ratio,3));}
 }
 function cancel(){
  pointers.clear();motion=0;stopBed();settling=false;
  for(const voice of voices)stopVoice(voice);startedGesture=-1;
 }
 function dispose(){if(dead)return;cancel();dead=true;if(voices.size===0)releaseBus();}
 return{unlock,down,move,up,tick,cancel,pause:cancel,dispose,get stats(){return{...stats,voices:[...voices].filter(v=>!v.stopping).length,held:pointers.size,settling};}};
}

import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';

const GlobalStyle = () => (
  <style>{`
    @font-face {
      font-family: 'Poppins';
      src: url('./assets/fonts/poppins/Poppins-Regular.woff2') format('woff2');
      font-weight: 400;
      font-style: normal;
      font-display: swap;
    }
    @font-face {
      font-family: 'Poppins';
      src: url('./assets/fonts/poppins/Poppins-Bold.woff2') format('woff2');
      font-weight: 700;
      font-style: normal;
      font-display: swap;
    }
    :root {
      --font-display: "Poppins", "PingFang SC", system-ui, sans-serif;
      --font-body:    "Poppins", "PingFang SC", system-ui, sans-serif;
      --font-mono:    ui-monospace, Menlo, monospace;
    }
    html, body, #root {
      width: 100%;
      height: 100%;
      margin: 0;
      padding: 0;
      overflow: hidden;
      background-color: #000;
      user-select: none;
      -webkit-user-select: none;
    }
    .ink-guide { position:absolute; top:36%; left:30px; right:30px; margin:0; color:rgba(255,255,255,.80); font:500 18px/1.4 var(--font-body); text-align:center; pointer-events:none; animation:ink-breathe 2.4s ease-in-out infinite; }
    @keyframes ink-breathe { 50% { opacity:.65; } }
    @media(prefers-reduced-motion:reduce) { .ink-guide {animation:none;} }
    * {
      box-sizing: border-box;
      -webkit-tap-highlight-color: transparent;
    }
  `}</style>
);

function flattenConfig(raw) {
  const c = {};
  (raw.tweaks || []).forEach(t => { c[t.id] = t.value; });
  (raw.texts || []).forEach(t => { c[t.id] = t.value; });
  (raw.images || []).forEach(im => { c[im.id] = im.path; });
  (raw.mentions || []).forEach(m => { c[m.id] = (m.path != null && m.path !== '') ? m.path : m.value; });
  (raw.motions || []).forEach(m => {
    if (!m || !m.id) return;
    if (m.base_path != null && m.base_path !== '') { c[m.id] = m.base_path; c[m.id + '_BASE'] = m.base_path; }
    if (m.frame_count != null) c[m.id + '_COUNT'] = m.frame_count;
  });
  return c;
}

const AudioController = createMagicAudio('aurelia');

/*
  MIT License
  Copyright (c) 2017 Pavel Dobryakov
  Permission is hereby granted, free of charge, to any person obtaining a copy
  of this software and associated documentation files (the "Software"), to deal
  in the Software without restriction, including without limitation the rights
  to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
  copies of the Software, and to permit persons to whom the Software is
  furnished to do so, subject to the following conditions:
  The above copyright notice and this permission notice shall be included in all
  copies or substantial portions of the Software.
  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
  IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
  FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
  AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
  LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
  OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
  SOFTWARE.
*/

// The solver shaders below are adapted from the MIT-licensed webgl-fluid engine.
// A single fluid renderer supplies the colored ink behind the dotted lettering.
function createInkFlow(canvas, options) {
  const gl = canvas.getContext('webgl2', {alpha:false,depth:false,stencil:false,antialias:false}) || canvas.getContext('webgl', {alpha:false,depth:false,stencil:false,antialias:false});
  if (!gl) throw new Error('WebGL is unavailable');
  const modern = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
  const half = modern ? gl.HALF_FLOAT : gl.getExtension('OES_texture_half_float')?.HALF_FLOAT_OES;
  if (modern) gl.getExtension('EXT_color_buffer_float');
  const linear = gl.getExtension(modern ? 'OES_texture_float_linear' : 'OES_texture_half_float_linear');
  if (!half) throw new Error('Fluid texture support is unavailable');
  const textures=new Set(),framebuffers=new Set(),programs=new Set(),shaders=new Set();
  const widthLimit = window.matchMedia('(pointer: coarse)').matches ? 384 : 448;
  const simResolution=96, pressureIterations=10;
  let width=1,height=1,velocity,dye,pressure,divergence,curl;
  let raf=0,previous=0,lastStroke=-Infinity,active=true,disposed=false,queue=[];
  let sampleStart=0,frameCount=0;
  const vertices=gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,vertices);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]),gl.STATIC_DRAW);
  function compile(type,source){
    const shader=gl.createShader(type);shaders.add(shader);gl.shaderSource(shader,source);gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(shader));
    return shader;
  }
  const baseVertexShader=compile(gl.VERTEX_SHADER,`
    precision highp float;
    attribute vec2 aPosition;
    varying vec2 vUv;
    varying vec2 vL;
    varying vec2 vR;
    varying vec2 vT;
    varying vec2 vB;
    uniform vec2 texelSize;
    void main () {
        vUv = aPosition * 0.5 + 0.5;
        vL = vUv - vec2(texelSize.x, 0.0);
        vR = vUv + vec2(texelSize.x, 0.0);
        vT = vUv + vec2(0.0, texelSize.y);
        vB = vUv - vec2(0.0, texelSize.y);
        gl_Position = vec4(aPosition, 0.0, 1.0);
    }
`);
  const splatShader=compile(gl.FRAGMENT_SHADER,`
    precision highp float;
    precision highp sampler2D;
    varying vec2 vUv;
    uniform sampler2D uTarget;
    uniform float aspectRatio;
    uniform vec3 color;
    uniform vec2 point;
    uniform float radius;
    void main () {
        vec2 p = vUv - point.xy;
        p.x *= aspectRatio;
        vec3 splat = exp(-dot(p, p) / radius) * color;
        vec3 base = texture2D(uTarget, vUv).xyz;
        gl_FragColor = vec4(base + splat, 1.0);
    }
`);
  const advectionShader=compile(gl.FRAGMENT_SHADER,(linear?'':'#define MANUAL_FILTERING\n')+`
    precision highp float;
    precision highp sampler2D;
    varying vec2 vUv;
    uniform sampler2D uVelocity;
    uniform sampler2D uSource;
    uniform vec2 texelSize;
    uniform vec2 dyeTexelSize;
    uniform float dt;
    uniform float dissipation;
    vec4 bilerp (sampler2D sam, vec2 uv, vec2 tsize) {
        vec2 st = uv / tsize - 0.5;
        vec2 iuv = floor(st);
        vec2 fuv = fract(st);
        vec4 a = texture2D(sam, (iuv + vec2(0.5, 0.5)) * tsize);
        vec4 b = texture2D(sam, (iuv + vec2(1.5, 0.5)) * tsize);
        vec4 c = texture2D(sam, (iuv + vec2(0.5, 1.5)) * tsize);
        vec4 d = texture2D(sam, (iuv + vec2(1.5, 1.5)) * tsize);
        return mix(mix(a, b, fuv.x), mix(c, d, fuv.x), fuv.y);
    }
    void main () {
    #ifdef MANUAL_FILTERING
        vec2 coord = vUv - dt * bilerp(uVelocity, vUv, texelSize).xy * texelSize;
        vec4 result = bilerp(uSource, coord, dyeTexelSize);
    #else
        vec2 coord = vUv - dt * texture2D(uVelocity, vUv).xy * texelSize;
        vec4 result = texture2D(uSource, coord);
    #endif
        float decay = 1.0 + dissipation * dt;
        gl_FragColor = result / decay;
    }`);
  const divergenceShader=compile(gl.FRAGMENT_SHADER,`
    precision mediump float;
    precision mediump sampler2D;
    varying highp vec2 vUv;
    varying highp vec2 vL;
    varying highp vec2 vR;
    varying highp vec2 vT;
    varying highp vec2 vB;
    uniform sampler2D uVelocity;
    void main () {
        float L = texture2D(uVelocity, vL).x;
        float R = texture2D(uVelocity, vR).x;
        float T = texture2D(uVelocity, vT).y;
        float B = texture2D(uVelocity, vB).y;
        vec2 C = texture2D(uVelocity, vUv).xy;
        if (vL.x < 0.0) { L = -C.x; }
        if (vR.x > 1.0) { R = -C.x; }
        if (vT.y > 1.0) { T = -C.y; }
        if (vB.y < 0.0) { B = -C.y; }
        float div = 0.5 * (R - L + T - B);
        gl_FragColor = vec4(div, 0.0, 0.0, 1.0);
    }
`);
  const curlShader=compile(gl.FRAGMENT_SHADER,`
    precision mediump float;
    precision mediump sampler2D;
    varying highp vec2 vUv;
    varying highp vec2 vL;
    varying highp vec2 vR;
    varying highp vec2 vT;
    varying highp vec2 vB;
    uniform sampler2D uVelocity;
    void main () {
        float L = texture2D(uVelocity, vL).y;
        float R = texture2D(uVelocity, vR).y;
        float T = texture2D(uVelocity, vT).x;
        float B = texture2D(uVelocity, vB).x;
        float vorticity = R - L - T + B;
        gl_FragColor = vec4(0.5 * vorticity, 0.0, 0.0, 1.0);
    }
`);
  const vorticityShader=compile(gl.FRAGMENT_SHADER,`
    precision highp float;
    precision highp sampler2D;
    varying vec2 vUv;
    varying vec2 vL;
    varying vec2 vR;
    varying vec2 vT;
    varying vec2 vB;
    uniform sampler2D uVelocity;
    uniform sampler2D uCurl;
    uniform float curl;
    uniform float dt;
    void main () {
        float L = texture2D(uCurl, vL).x;
        float R = texture2D(uCurl, vR).x;
        float T = texture2D(uCurl, vT).x;
        float B = texture2D(uCurl, vB).x;
        float C = texture2D(uCurl, vUv).x;
        vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
        force /= length(force) + 0.0001;
        force *= curl * C;
        force.y *= -1.0;
        vec2 vel = texture2D(uVelocity, vUv).xy;
        gl_FragColor = vec4(vel + force * dt, 0.0, 1.0);
    }
`);
  const pressureShader=compile(gl.FRAGMENT_SHADER,`
    precision mediump float;
    precision mediump sampler2D;
    varying highp vec2 vUv;
    varying highp vec2 vL;
    varying highp vec2 vR;
    varying highp vec2 vT;
    varying highp vec2 vB;
    uniform sampler2D uPressure;
    uniform sampler2D uDivergence;
    void main () {
        float L = texture2D(uPressure, vL).x;
        float R = texture2D(uPressure, vR).x;
        float T = texture2D(uPressure, vT).x;
        float B = texture2D(uPressure, vB).x;
        float C = texture2D(uPressure, vUv).x;
        float divergence = texture2D(uDivergence, vUv).x;
        float pressure = (L + R + B + T - divergence) * 0.25;
        gl_FragColor = vec4(pressure, 0.0, 0.0, 1.0);
    }
`);
  const gradientSubtractShader=compile(gl.FRAGMENT_SHADER,`
    precision mediump float;
    precision mediump sampler2D;
    varying highp vec2 vUv;
    varying highp vec2 vL;
    varying highp vec2 vR;
    varying highp vec2 vT;
    varying highp vec2 vB;
    uniform sampler2D uPressure;
    uniform sampler2D uVelocity;
    void main () {
        float L = texture2D(uPressure, vL).x;
        float R = texture2D(uPressure, vR).x;
        float T = texture2D(uPressure, vT).x;
        float B = texture2D(uPressure, vB).x;
        vec2 velocity = texture2D(uVelocity, vUv).xy;
        velocity.xy -= vec2(R - L, T - B);
        gl_FragColor = vec4(velocity, 0.0, 1.0);
    }
`);
  function program(fragment){
    const handle=gl.createProgram();programs.add(handle);gl.attachShader(handle,baseVertexShader);gl.attachShader(handle,fragment);gl.bindAttribLocation(handle,0,'aPosition');gl.linkProgram(handle);
    if(!gl.getProgramParameter(handle,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(handle));
    const uniforms={};for(let i=0;i<gl.getProgramParameter(handle,gl.ACTIVE_UNIFORMS);i++){const key=gl.getActiveUniform(handle,i).name;uniforms[key]=gl.getUniformLocation(handle,key);}
    return {handle,uniforms,bind(){gl.useProgram(handle);}};
  }
  const splatPass=program(splatShader),advect=program(advectionShader),curlPass=program(curlShader),vorticity=program(vorticityShader),divergencePass=program(divergenceShader),pressurePass=program(pressureShader),gradient=program(gradientSubtractShader);
  const display=program(compile(gl.FRAGMENT_SHADER,`
    precision mediump float;varying vec2 vUv;uniform sampler2D uDye;
    void main(){
      vec3 color=texture2D(uDye,vUv).rgb*1.05;
      color=color/(1.+max(max(color.r,color.g),color.b)*.18);
      gl_FragColor=vec4(color,1.);
    }`));
  function makeTexture(w,h){
    const texture=gl.createTexture();textures.add(texture);gl.bindTexture(gl.TEXTURE_2D,texture);
    const filter=linear?gl.LINEAR:gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,filter);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,filter);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D,0,modern?gl.RGBA16F:gl.RGBA,w,h,0,gl.RGBA,half,null);
    const fbo=gl.createFramebuffer();framebuffers.add(fbo);gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,0);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw new Error('Fluid buffer is unavailable');
    gl.viewport(0,0,w,h);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
    return {texture,fbo,width:w,height:h,attach(unit){gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,texture);return unit;}};
  }
  function pair(w,h){return {read:makeTexture(w,h),write:makeTexture(w,h),swap(){[this.read,this.write]=[this.write,this.read];}};}
  function blit(target){
    gl.bindFramebuffer(gl.FRAMEBUFFER,target?.fbo||null);gl.viewport(0,0,target?.width||canvas.width,target?.height||canvas.height);
    gl.bindBuffer(gl.ARRAY_BUFFER,vertices);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);gl.enableVertexAttribArray(0);gl.drawArrays(gl.TRIANGLES,0,6);
  }
  function size(res){return width>height?[Math.round(res*width/height),res]:[res,Math.round(res*height/width)];}
  function reset(){
    for(const texture of textures)gl.deleteTexture(texture);textures.clear();for(const fbo of framebuffers)gl.deleteFramebuffer(fbo);framebuffers.clear();
    const box=canvas.getBoundingClientRect();width=Math.max(1,box.width);height=Math.max(1,box.height);
    const dpr=Math.min(1.25,window.devicePixelRatio||1);canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
    const [sw,sh]=size(simResolution),[dw,dh]=size(widthLimit);
    velocity=pair(sw,sh);pressure=pair(sw,sh);dye=pair(dw,dh);divergence=makeTexture(sw,sh);curl=makeTexture(sw,sh);
    render();
    canvas.dataset.ready='true';canvas.dataset.phase='ready';canvas.dataset.pointers='0';canvas.dataset.renderer='ink-flow';canvas.dataset.resolution=`${canvas.width}x${canvas.height}`;canvas.dataset.simulation=`${sw}x${sh}`;
    queue=[];wake();
  }
  function uniformTexture(pass,key,target,unit){gl.uniform1i(pass.uniforms[key],target.attach(unit));}
  function splat(x,y,dx,dy,hue){
    // Deposit a softer wash so repeated strokes leave room for the lettering.
    const angle=hue*Math.PI*2, color=[.10+.09*Math.cos(angle),.10+.09*Math.cos(angle-2.1),.10+.09*Math.cos(angle+2.1)];
    splatPass.bind();uniformTexture(splatPass,'uTarget',velocity.read,0);gl.uniform1f(splatPass.uniforms.aspectRatio,width/height);gl.uniform2f(splatPass.uniforms.point,x,1-y);
    gl.uniform1f(splatPass.uniforms.radius,Number(options.FLUID_RADIUS??.4)/100);gl.uniform3f(splatPass.uniforms.color,dx*3600,-dy*3600,0);blit(velocity.write);velocity.swap();
    uniformTexture(splatPass,'uTarget',dye.read,0);gl.uniform3f(splatPass.uniforms.color,...color);blit(dye.write);dye.swap();
  }
  function step(dt,quiet){
    const tw=1/velocity.read.width,th=1/velocity.read.height;
    curlPass.bind();gl.uniform2f(curlPass.uniforms.texelSize,tw,th);uniformTexture(curlPass,'uVelocity',velocity.read,0);blit(curl);
    vorticity.bind();gl.uniform2f(vorticity.uniforms.texelSize,tw,th);uniformTexture(vorticity,'uVelocity',velocity.read,0);uniformTexture(vorticity,'uCurl',curl,1);gl.uniform1f(vorticity.uniforms.curl,quiet>2?6:18);gl.uniform1f(vorticity.uniforms.dt,dt);blit(velocity.write);velocity.swap();
    divergencePass.bind();gl.uniform2f(divergencePass.uniforms.texelSize,tw,th);uniformTexture(divergencePass,'uVelocity',velocity.read,0);blit(divergence);
    pressurePass.bind();gl.uniform2f(pressurePass.uniforms.texelSize,tw,th);uniformTexture(pressurePass,'uDivergence',divergence,1);
    for(let i=0;i<pressureIterations;i++){uniformTexture(pressurePass,'uPressure',pressure.read,0);blit(pressure.write);pressure.swap();}
    gradient.bind();gl.uniform2f(gradient.uniforms.texelSize,tw,th);uniformTexture(gradient,'uPressure',pressure.read,0);uniformTexture(gradient,'uVelocity',velocity.read,1);blit(velocity.write);velocity.swap();
    advect.bind();gl.uniform2f(advect.uniforms.texelSize,tw,th);gl.uniform1f(advect.uniforms.dt,dt);gl.uniform1f(advect.uniforms.dissipation,quiet>2?1.8:.65);uniformTexture(advect,'uVelocity',velocity.read,0);uniformTexture(advect,'uSource',velocity.read,1);if(!linear)gl.uniform2f(advect.uniforms.dyeTexelSize,tw,th);blit(velocity.write);velocity.swap();
    uniformTexture(advect,'uVelocity',velocity.read,0);uniformTexture(advect,'uSource',dye.read,1);gl.uniform1f(advect.uniforms.dissipation,Number(options.FLUID_DISSIPATION??1.2));if(!linear)gl.uniform2f(advect.uniforms.dyeTexelSize,1/dye.read.width,1/dye.read.height);blit(dye.write);dye.swap();
  }
  function render(){display.bind();uniformTexture(display,'uDye',dye.read,0);blit(null);}
  function frame(now){
    raf=0;if(disposed||!active||document.hidden)return;
    const quiet=(now-lastStroke)/1000;
    if(previous&&now-previous<(quiet>3?31:14)){raf=requestAnimationFrame(frame);return;}
    const dt=Math.min(.033,Math.max(.001,(now-(previous||now-16))/1000));previous=now;
    for(const stroke of queue)splat(stroke.x,stroke.y,stroke.dx,stroke.dy,stroke.hue);queue=[];
    step(dt,quiet);render();
    frameCount++;if(now-sampleStart>1000){canvas.dataset.fps=String(Math.round(frameCount*1000/(now-sampleStart)));sampleStart=now;frameCount=0;}
    if(quiet<10)raf=requestAnimationFrame(frame);
  }
  function wake(){if(!raf&&!disposed&&active&&!document.hidden){previous=0;sampleStart=performance.now();frameCount=0;raf=requestAnimationFrame(frame);}}
  function stroke(x,y,dx,dy,hue){
    if(!active||disposed)return;
    const count=Math.min(4,Math.max(1,Math.ceil(Math.hypot(dx,dy)/.045)));
    for(let i=1;i<=count;i++){queue.push({x:x-dx*(1-i/count),y:y-dy*(1-i/count),dx:Math.max(-.2,Math.min(.2,dx))/count,dy:Math.max(-.2,Math.min(.2,dy))/count,hue});}
    if(queue.length>12)queue=queue.slice(-12);lastStroke=performance.now();wake();
  }
  const visibility=()=>{if(document.hidden){cancelAnimationFrame(raf);raf=0;}else wake();};document.addEventListener('visibilitychange',visibility);
  let observer;const resize=()=>{if(!disposed)reset();};if(typeof ResizeObserver==='function'){observer=new ResizeObserver(resize);observer.observe(canvas);}else window.addEventListener('resize',resize);
  reset();
  return {stroke,setActive(value){active=value;if(!active){cancelAnimationFrame(raf);raf=0;queue=[];}else wake();},dispose(){disposed=true;cancelAnimationFrame(raf);observer?.disconnect();window.removeEventListener('resize',resize);document.removeEventListener('visibilitychange',visibility);textures.forEach(texture=>gl.deleteTexture(texture));framebuffers.forEach(fbo=>gl.deleteFramebuffer(fbo));programs.forEach(program=>gl.deleteProgram(program));shaders.forEach(shader=>gl.deleteShader(shader));gl.deleteBuffer(vertices);}};
}

// The lettering is made of particles; the same stroke that drives the fluid
// advects these particles, which spring back into the original name on release.
function MagicName({name, inputRef}) {
  const canvasRef = useRef(null);
  useEffect(() => {
    const canvas = canvasRef.current, ctx = canvas.getContext('2d');
    const mask = document.createElement('canvas'), maskCtx = mask.getContext('2d');
    let width=1, height=1, dpr=1, particles=[], raf=0, last=0, measuredAt=0;
    let reduced=false;
    try { reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) {}
    const resize = () => {
      const box=canvas.getBoundingClientRect();
      width=Math.max(1,Math.round(box.width));height=Math.max(1,Math.round(box.height));
      dpr=Math.min(1.5,window.devicePixelRatio||1);
      canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
      mask.width=width;mask.height=height;
      let size=Math.min(86,width*.195);
      maskCtx.font=`italic 600 ${size}px Georgia, 'Times New Roman', serif`;
      const measured=maskCtx.measureText(name).width;
      if(measured>width-60){size*= (width-60)/measured;maskCtx.font=`italic 600 ${size}px Georgia, 'Times New Roman', serif`;}
      canvas.dataset.fontSize=size.toFixed(1);
      maskCtx.textAlign='center';maskCtx.textBaseline='middle';maskCtx.fillStyle='#fff';
      maskCtx.fillText(name,width/2,height*.47,width-60);
      const data=maskCtx.getImageData(0,0,width,height).data;
      particles=[];
      const step=size<55?2:2.5;
      for(let y=0;y<height;y+=step)for(let x=0;x<width;x+=step){
        if(data[(Math.floor(y)*width+Math.floor(x))*4+3]>90){
          particles.push({x,y,hx:x,hy:y,vx:0,vy:0,shine:Math.random()*6.28,heat:0});
        }
      }
      canvas.dataset.name=name;canvas.dataset.particles=String(particles.length);
    };
    const colors=['#fff2ce','#ffd18b','#ff80b6','#d4a8ff','#82d9ff','#8bffdb'];
    const frame=now=>{
      raf=requestAnimationFrame(frame);
      const dt=Math.min(.033,Math.max(.001,(now-(last||now-16))/1000));last=now;
      if(document.hidden)return;
      AudioController.tick(dt);
      const input=inputRef.current;
      const alive=input.active&&now-input.updated<140;
      const radius=Math.min(112,width*.30);
      ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,width,height);
      ctx.globalCompositeOperation='lighter';
      let displaced=0;
      for(const p of particles){
        const dx=p.x-input.x,dy=p.y-input.y,dist=Math.hypot(dx,dy);
        if(alive&&dist<radius){
          const weight=(1-dist/radius)**2;
          p.vx+=(input.vx*.32+(dx/(dist||1))*140-dy*.9)*weight*dt*7;
          p.vy+=(input.vy*.32+(dy/(dist||1))*140+dx*.9)*weight*dt*7;
          p.heat=Math.min(1,p.heat+weight*.4);
        }
        p.vx+=(p.hx-p.x)*22*dt;p.vy+=(p.hy-p.y)*22*dt;
        const damping=Math.exp(-7.4*dt);p.vx*=damping;p.vy*=damping;
        p.x+=p.vx*dt;p.y+=p.vy*dt;p.heat=Math.max(0,p.heat-dt*.5);
        const distance=Math.hypot(p.x-p.hx,p.y-p.hy);
        if(distance>4)displaced++;
        ctx.globalAlpha=.68+.22*Math.sin(now*.0014+p.shine);
        ctx.fillStyle=p.heat>.08?colors[Math.floor((p.hx/width*5+input.hue)%colors.length)]:'#fff4dc';
        const size=1.2+p.heat*.8;
        ctx.fillRect(p.x,p.y,size,size);
        if(p.heat>.32){ctx.globalAlpha=p.heat*.12;ctx.fillRect(p.x-2,p.y-2,size+4,size+4);}
      }
      ctx.globalAlpha=1;
      if(now-measuredAt>150){canvas.dataset.displaced=String(displaced);measuredAt=now;}
    };
    resize();raf=requestAnimationFrame(frame);
    let observer;
    try { if(typeof ResizeObserver==='function'){observer=new ResizeObserver(resize);observer.observe(canvas);} }catch(_){}
    window.addEventListener('resize',resize);
    return()=>{cancelAnimationFrame(raf);observer?.disconnect();window.removeEventListener('resize',resize);};
  },[name,inputRef]);
  return <canvas ref={canvasRef} className="magic-name" role="img" aria-label={name+' — interactive ink lettering'} style={{position:'absolute',inset:0,width:'100%',height:'100%',pointerEvents:'none'}}/>;
}

const TwilightScene = ({ cfg }) => {
  const wrapRef = useRef(null);
  const fluidCanvasRef = useRef(null);
  const liquidRef = useRef(null);
  const [hasPainted, setHasPainted] = useState(false);
  const nameInput = useRef({x:-1000,y:-1000,vx:0,vy:0,active:false,updated:0,hue:0});
  const lastPointer = useRef(null),activePointer=useRef(null),hostActive=useRef(window.parent===window);
  const legacyTouches=typeof window.PointerEvent==='undefined';
  const moveInk = event => {
    if(activePointer.current===null||!hostActive.current||(event.pointerId!=null&&event.pointerId!==activePointer.current))return;
    const touch=event.touches?.[0]||event;
    if(!Number.isFinite(touch.clientX))return;
    const rect=wrapRef.current.getBoundingClientRect(), now=performance.now();
    const x=touch.clientX-rect.left,y=touch.clientY-rect.top,old=lastPointer.current;
    const dt=old?Math.max(.008,(now-old.time)/1000):.016;
    nameInput.current={x,y,vx:old?Math.max(-900,Math.min(900,(x-old.x)/dt)):0,vy:old?Math.max(-900,Math.min(900,(y-old.y)/dt)):0,active:true,updated:now,hue:(nameInput.current.hue+(old?Math.hypot(x-old.x,y-old.y)/Math.max(1,rect.width)*2.2:0))%6};
    lastPointer.current={x,y,time:now};
    if(old&&Math.hypot(x-old.x,y-old.y)>1){
      liquidRef.current?.stroke(x/rect.width,y/rect.height,(x-old.x)/rect.width,(y-old.y)/rect.height,nameInput.current.hue/6);
      setHasPainted(true);
      AudioController.move({id:activePointer.current,x:x/rect.width,y:y/rect.height});
    }
  };
  const endInk = event => {
    if(activePointer.current===null||(event?.pointerId!=null&&event.pointerId!==activePointer.current))return;
    if(document.hidden||!hostActive.current||['cancel','pointercancel','touchcancel','lostpointercapture'].includes(event?.type))AudioController.cancel();
    else AudioController.up({id:activePointer.current},.65);
    nameInput.current.active=false;lastPointer.current=null;activePointer.current=null;
    if(fluidCanvasRef.current)fluidCanvasRef.current.dataset.pointers='0';
  };

  useEffect(() => {
    const hidden = () => {if(document.hidden){endInk({type:'cancel'});AudioController.pause();liquidRef.current?.setActive(false);}else liquidRef.current?.setActive(hostActive.current);};
    const blur = () => {endInk({type:'cancel'});AudioController.pause();};
    const inactive = event => {
      if(event.source!==parent||event.origin!==location.origin||event.data?.type!=='playable-active')return;
      hostActive.current=event.data.active===true;
      if(!hostActive.current){endInk({type:'cancel'});AudioController.pause();}
      liquidRef.current?.setActive(hostActive.current);
    };
    window.addEventListener('message', inactive);
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('blur', blur);window.addEventListener('pointerup',endInk);window.addEventListener('pointercancel',endInk);
    return () => {window.removeEventListener('message', inactive);document.removeEventListener('visibilitychange', hidden);window.removeEventListener('blur', blur);window.removeEventListener('pointerup',endInk);window.removeEventListener('pointercancel',endInk);AudioController.dispose();};
  }, []);

  useEffect(() => {
    try{liquidRef.current=createInkFlow(fluidCanvasRef.current,cfg);liquidRef.current.setActive(hostActive.current);}
    catch(error){fluidCanvasRef.current.dataset.ready='true';fluidCanvasRef.current.dataset.renderer='lettering-fallback';console.warn('Fluid unavailable; keeping the interactive lettering.',error);}
    return()=>{liquidRef.current?.dispose();liquidRef.current=null;};
  },[cfg]);

  const onStart = event => {
    if(!hostActive.current||activePointer.current!==null||event.button>0)return;
    activePointer.current=event.pointerId??'touch';
    try{if(event.pointerId!=null)event.currentTarget.setPointerCapture(event.pointerId);}catch(_){}
    moveInk(event);setHasPainted(true);
    fluidCanvasRef.current.dataset.phase='running';fluidCanvasRef.current.dataset.pointers='1';
    const rect=wrapRef.current.getBoundingClientRect(),point=lastPointer.current;
    if(point)AudioController.down({id:activePointer.current,x:point.x/rect.width,y:point.y/rect.height});
  };

  return (
    <div
      ref={wrapRef}
      onTouchStart={legacyTouches?onStart:undefined} onTouchMove={legacyTouches?moveInk:undefined} onTouchEnd={legacyTouches?endInk:undefined} onTouchCancel={legacyTouches?endInk:undefined} onPointerDown={onStart} onPointerMove={moveInk} onPointerUp={endInk} onPointerCancel={endInk} onLostPointerCapture={endInk}
      style={{
        position: 'relative', width: '100%', height: '100%',
        touchAction: 'none', backgroundColor: '#000'
      }}
    >
      <canvas
        ref={fluidCanvasRef}
        className="ink-flow"
        aria-hidden="true"
        style={{
          position: 'absolute', inset: 0,
          width: '100%', height: '100%',
          mixBlendMode: 'normal',
          filter: 'none',
          pointerEvents: 'auto'
        }}
      />

      <MagicName name={cfg.MAGIC_NAME || 'Aurelia'} inputRef={nameInput}/>

      {!hasPainted && <p className="ink-guide">{cfg.GUIDE_TEXT || 'Drag to swirl the ink'}</p>}
    </div>
  );
};

const App = () => {
  const [cfg, setCfg] = useState(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      let raw = { tweaks: [], texts: [], images: [], motions: [] };
      try {
        const r = await fetch('./game.config.json', { cache: 'no-store' });
        if (r.ok) raw = await r.json();
      } catch (e) {
        console.warn('Config load failed, using defaults.', e);
      }
      if (alive) setCfg(flattenConfig(raw));
    })();
    return () => { alive = false; };
  }, []);

  if (!cfg) return <div style={{ width: '100%', height: '100%', backgroundColor: '#000' }} />;

  return (
    <div style={{ width: '100%', height: '100%', position: 'relative', containerType: 'inline-size' }}>
      <GlobalStyle />
      <TwilightScene cfg={cfg} />
    </div>
  );
};

createRoot(document.getElementById('root')).render(<App />);
