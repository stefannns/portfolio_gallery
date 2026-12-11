const INK_VARIANT={"slug":"bubble","title":"Bubble Ink","taskId":"bubble-ink-20261211","number":167,"palette":["#7bcbd2","#b7a2ed","#e8a0c1","#94c9e9","#c5e3d0"],"description":"Pastel ink with refractive soap bubbles carried by its actual flow; bubbles displace and swirl the ink, gently separate on contact, and send ripples through it as they pop."};
// Gesture-only musical sound design. Shares the game's context, with no workers,
// sensors, downloads, or autonomous preview audio.
function createMagicAudio(theme, options={}) {
 const profiles={
  moonlit:{notes:[523.25,587.33,659.25,783.99,880,1046.5],bed:130.81,wave:'sine',cutoff:3600,period:.5,tail:.55},
  chrome:{notes:[196,246.94,293.66,392,493.88,587.33],bed:98,wave:'triangle',cutoff:2100,period:.5,tail:.23},
  bubble:{notes:[220,246.94,293.66,329.63,392,440],bed:110,wave:'sine',cutoff:2300,period:.5,tail:.12},
  aurelia:{notes:[261.63,293.66,329.63,392,440,523.25],bed:130.81,wave:'sine',cutoff:2400,period:.36,tail:.65},
  lightning:{notes:[146.83,196,220,293.66,392,440],bed:73.42,wave:'triangle',cutoff:2600,period:.22,tail:.24},
  constellation:{notes:[392,440,523.25,587.33,659.25,783.99],bed:196,wave:'sine',cutoff:3200,period:.3,tail:.8},
  fire:{notes:[130.81,164.81,196,261.63,293.66,392],bed:65.41,wave:'triangle',cutoff:1400,period:.27,tail:.23},
  void:{notes:[146.83,174.61,220,293.66,349.23,440],bed:73.42,wave:'sine',cutoff:1900,period:.36,tail:.65},
  ice:{notes:[587.33,659.25,783.99,880,1046.5,1174.66],bed:293.66,wave:'sine',cutoff:3400,period:.28,tail:.46},
  dragon:{notes:[196,220,261.63,293.66,392,440],bed:98,wave:'sine',cutoff:2300,period:.3,tail:.5},
  bloom:{notes:[329.63,392,440,523.25,659.25,783.99],bed:164.81,wave:'sine',cutoff:2800,period:.34,tail:.65}
 };
 const base=profiles[theme]||profiles.aurelia;
 const p=options.brightOnly?{...base,notes:base.notes.map(note=>note*2),wave:'sine',cutoff:5200,period:.28,tail:.30}:base,pointers=new Map(),voices=new Set();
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
   input.gain.value=.30;filter.type='lowpass';filter.frequency.value=p.cutoff;filter.Q.value=.5;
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
  if(options.bed===false||bed||!ensureBus())return;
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
  if(theme==='bubble'){tone(360,.075,.4,0,680,2,'sine');}
  else if(options.brightOnly){tone(f,.30,.65,0,f,2,'sine');tone(f*2,.20,.12,.025,f*2,2,'sine');}
  else if(theme==='lightning'){tone(f,.12,.95,0,f*2,2);tone(f*2,.13,.32,.025,f*1.5,2);}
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
  if(first){gesture++;age=0;motion=options.autoAccents===false?0:.25;lastAccent=-10;settling=false;}unlock();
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
  if(options.brightOnly){tone(f,.28,strength*.65,0,f,1,'sine');if(motion>.7)tone(f*2,.18,.10,.025,f*2,1,'sine');}
  else if(theme==='lightning'){tone(f,.085,strength,0,f*1.8);tone(f*2,.11,.2,.018,f*1.35);}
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
  const grow=options.autoAccents!==false&&(theme==='bloom'||theme==='fire'||theme==='void');
  if(options.motionAccents!==false&&age-lastAccent>p.period+(motion<.13?.35:0)&&(motion>.1||(grow&&age-lastAccent>.8))){lastAccent=age;accent();}
 }
 function up(point,power=.5){
  const id=point?.id??0;if(!pointers.has(id))return;
  pointers.delete(id);if(pointers.size)return;
  stopBed();if(!allowed()){cancel();return;}
  if(!ctx||ctx.state!=='running')return;
  const now=ctx.currentTime;if(now-lastRelease<.16)return;lastRelease=now;
  const f=note(),strength=.65+unit(power)*.3;settling=true;
  if(theme==='bubble'){tone(740,.12,.7,0,150,3,'sine');tone(280,.08,.22,.02,110,3,'sine');}
  else if(options.brightOnly){tone(f,.34,strength*.65,0,f,3,'sine');tone(f*1.5,.28,.18,.045,f*1.5,3,'sine');}
  else if(theme==='lightning'){tone(196,.22,strength,0,73.42,3,'triangle');tone(587.33,.28,.55,.025,293.66,3);}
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
 return{unlock,down,move,up,tick,cancel,pause:cancel,dispose,get stats(){return{...stats,voices:[...voices].filter(v=>!v.stopping).length,loopVoices:[...voices].filter(v=>v.loop&&!v.stopping).length,held:pointers.size,settling};}};
}

// Palette and secondary spark motion are authored for these ink variants.
// The fluid solver below retains its original MIT attribution.
function inkVariantColor(hue) {
  const p=INK_VARIANT.palette,phase=((hue%1)+1)%1*p.length;
  const a=p[Math.floor(phase)],b=p[(Math.floor(phase)+1)%p.length],t=phase%1;
  return [1,3,5].map(i=>(parseInt(a.slice(i,i+2),16)*(1-t)+parseInt(b.slice(i,i+2),16)*t)/255*.25);
}

function createStardustLayer(canvas) {
  if(!canvas||INK_VARIANT.slug!=='stardust')return null;
  const ctx=canvas.getContext('2d',{alpha:true}),particles=[],limit=180;
  let width=1,height=1,credit=0,serial=0,last={x:.5,y:.5};
  const glow=document.createElement('canvas');glow.width=glow.height=48;
  const g=glow.getContext('2d'),r=g.createRadialGradient(24,24,0,24,24,24);
  r.addColorStop(0,'rgba(255,250,221,1)');r.addColorStop(.15,'rgba(255,216,131,.8)');r.addColorStop(.4,'rgba(255,169,89,.15)');r.addColorStop(1,'rgba(255,169,89,0)');g.fillStyle=r;g.fillRect(0,0,48,48);
  const random=()=>{const n=Math.sin(++serial*127.1)*43758.5453;return n-Math.floor(n);};
  function add(x,y,dx,dy,burst=false){
    const angle=random()*Math.PI*2,speed=(burst?40:12)+random()*(burst?100:28),side=random()>.5?1:-1;
    particles.push({x:x*width,y:y*height,px:x*width,py:y*height,vx:dx*width*2+Math.cos(angle)*speed,vy:dy*height*2+Math.sin(angle)*speed,age:0,life:.55+random()*1.2,size:.55+random()*1.35,star:random()>.87,side,phase:random()*6.28});
    if(particles.length>limit)particles.splice(0,particles.length-limit);
  }
  return {
    resize(w,h){width=w;height=h;const dpr=Math.min(1.25,window.devicePixelRatio||1);canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);particles.length=0;},
    emit(x,y,dx,dy){last={x,y};credit+=Math.hypot(dx*width,dy*height)*.16;const count=Math.min(7,Math.floor(credit));credit-=count;for(let i=0;i<count;i++)add(x-dx*(i/count),y-dy*(i/count),dx,dy);},
    burst(){for(let i=0;i<16;i++)add(last.x,last.y,0,0,true);},
    step(dt){for(let i=particles.length-1;i>=0;i--){const p=particles[i];p.age+=dt;if(p.age>=p.life){particles.splice(i,1);continue;}p.px=p.x;p.py=p.y;const angle=p.side*dt*1.7,co=Math.cos(angle),si=Math.sin(angle),vx=p.vx*co-p.vy*si;p.vy=p.vx*si+p.vy*co;p.vx=vx;const damping=Math.exp(-dt*.8);p.vx*=damping;p.vy*=damping;p.x+=p.vx*dt;p.y+=p.vy*dt;}} ,
    render(){ctx.clearRect(0,0,width,height);ctx.globalCompositeOperation='lighter';for(const p of particles){const life=Math.min(1,p.age/.07,(p.life-p.age)/.4),twinkle=.6+.4*Math.sin(p.age*9+p.phase)**2;ctx.globalAlpha=life*twinkle*.72;const s=p.size*(p.star?7:4);ctx.drawImage(glow,p.x-s,p.y-s,s*2,s*2);ctx.globalAlpha=life*.9;ctx.fillStyle='#fff2c2';ctx.fillRect(p.x-p.size*.5,p.y-p.size*.5,p.size,p.size);if(p.star){const a=p.size*(2.4+Math.sin(p.age*5+p.phase)*.35);ctx.strokeStyle='#ffe7a0';ctx.lineWidth=.65;ctx.beginPath();ctx.moveTo(p.x-a,p.y);ctx.lineTo(p.x+a,p.y);ctx.moveTo(p.x,p.y-a*1.5);ctx.lineTo(p.x,p.y+a*1.5);ctx.stroke();}}ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';canvas.dataset.particles=String(particles.length);},
    dispose(){particles.length=0;ctx.clearRect(0,0,width,height);}
  };
}

// Lightweight touch-compatible fallback for hosts without float WebGL textures.
function createCanvasInkFallback(canvas,fxCanvas) {
  const ctx=fxCanvas.getContext('2d',{alpha:true}),points=[];
  let w=1,h=1,raf=0,dead=false,preview=true,previous=0,clock=0,active=true;
  const resize=()=>{const box=canvas.getBoundingClientRect();w=Math.max(1,box.width);h=Math.max(1,box.height);fxCanvas.width=Math.ceil(w);fxCanvas.height=Math.ceil(h);};
  const stroke=(x,y,dx,dy,hue)=>{points.push({x:x*w,y:y*h,dx:dx*w,dy:dy*h,hue,age:0});if(points.length>220)points.shift();canvas.dataset.strokes=String(Number(canvas.dataset.strokes||0)+1);};
  function frame(t){raf=0;if(dead||!active||document.hidden)return;const dt=Math.min(.04,(t-(previous||t-16))/1000);previous=t;clock+=dt;
    if(preview){const a=clock-dt;stroke(.5+Math.sin(clock*.72)*.2,.51+Math.sin(clock*1.44)*.12,(Math.sin(clock*.72)-Math.sin(a*.72))*.2,(Math.sin(clock*1.44)-Math.sin(a*1.44))*.12,clock*.05);}
    ctx.clearRect(0,0,w,h);ctx.globalCompositeOperation='lighter';
    for(let i=points.length-1;i>=0;i--){const p=points[i];p.age+=dt;if(p.age>2.7){points.splice(i,1);continue;}p.x+=p.dx*dt*3;p.y+=p.dy*dt*3;const color=inkVariantColor(p.hue).map(c=>Math.round(c*255*3));ctx.fillStyle=`rgba(${color.join(',')},${Math.max(0,1-p.age/2.7)*.18})`;const size=INK_VARIANT.slug==='pixel'?9:30;if(INK_VARIANT.slug==='pixel')ctx.fillRect(Math.round(p.x/5)*5,Math.round(p.y/5)*5,size,size);else{ctx.beginPath();ctx.ellipse(p.x,p.y,size,size*.65,p.age*.4,0,Math.PI*2);ctx.fill();}}
    ctx.globalCompositeOperation='source-over';raf=requestAnimationFrame(frame);
  }
  const wake=()=>{previous=0;if(!dead&&!raf&&!document.hidden)raf=requestAnimationFrame(frame);};
  const visibility=()=>{cancelAnimationFrame(raf);raf=0;if(!document.hidden)wake();};
  window.addEventListener('resize',resize);document.addEventListener('visibilitychange',visibility);resize();canvas.dataset.renderer='ink-canvas-fallback';canvas.dataset.ready='true';wake();
  return{stroke,setActive(value){preview=!value;active=true;wake();},release(){},dispose(){dead=true;cancelAnimationFrame(raf);window.removeEventListener('resize',resize);document.removeEventListener('visibilitychange',visibility);}};
}

// Secondary motion shares the fluid clock. No extra frame loops, readbacks,
// remote textures or autonomous audio. All geometry is authored in this file.
function createInkMaterialLayer(canvas) {
 if(INK_VARIANT.slug==='stardust')return createStardustLayer(canvas);
 if(!canvas||!['moonlit','chrome','bubble'].includes(INK_VARIANT.slug))return null;
 const kind=INK_VARIANT.slug,ctx=canvas.getContext('2d',{alpha:true});
 const particles=[],rings=[];let width=1,height=1,credit=0,serial=0,clock=0;
 let last={x:.5,y:.5},motion=0,lastCrescent=-10;
 const random=()=>{const s=Math.sin(++serial*91.37)*47453.71;return s-Math.floor(s);};
 const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
 const sprites={};
 function sprite(name,size,draw){const c=document.createElement('canvas');c.width=c.height=size;draw(c.getContext('2d'),size);sprites[name]=c;}
 sprite('dust',48,(c,s)=>{const g=c.createRadialGradient(s/2,s/2,0,s/2,s/2,s/2);g.addColorStop(0,'rgba(236,246,255,1)');g.addColorStop(.12,'rgba(169,199,255,.65)');g.addColorStop(.45,'rgba(107,155,255,.12)');g.addColorStop(1,'rgba(107,155,255,0)');c.fillStyle=g;c.fillRect(0,0,s,s);});
 sprite('bead',64,(c,s)=>{const g=c.createRadialGradient(22,16,1,32,32,31);g.addColorStop(0,'#ffffff');g.addColorStop(.17,'#eef8ff');g.addColorStop(.31,'#768998');g.addColorStop(.42,'#172736');g.addColorStop(.58,'#c9d7e1');g.addColorStop(.75,'#f2f5fa');g.addColorStop(.9,'#4c6176');g.addColorStop(1,'#a8bccb');c.fillStyle=g;c.beginPath();c.arc(32,32,29,0,Math.PI*2);c.fill();c.strokeStyle='#e7f2fa';c.lineWidth=1.3;c.stroke();c.strokeStyle='#fff';c.lineWidth=3;c.lineCap='round';c.beginPath();c.arc(29,27,20,-2.7,-1.65);c.stroke();});
 sprite('bubble',128,(c,s)=>{const center=s/2,r=56;const inner=c.createRadialGradient(43,40,3,64,64,r);inner.addColorStop(0,'rgba(199,248,255,.03)');inner.addColorStop(.65,'rgba(191,169,243,.025)');inner.addColorStop(.87,'rgba(214,155,226,.07)');inner.addColorStop(.96,'rgba(123,233,239,.20)');inner.addColorStop(1,'rgba(255,255,255,.02)');c.fillStyle=inner;c.beginPath();c.arc(center,center,r,0,Math.PI*2);c.fill();
   const stops=['#92e5e9','#b8b5f3','#f8b6db','#fae2ae','#a3dce5','#92e5e9'];
   for(let i=0;i<72;i++){const phase=i/72*5,idx=Math.floor(phase),a=stops[idx],b=stops[Math.min(5,idx+1)],t=phase-idx,channels=[1,3,5].map(k=>Math.round(parseInt(a.slice(k,k+2),16)*(1-t)+parseInt(b.slice(k,k+2),16)*t));c.strokeStyle=`rgba(${channels.join(',')},.78)`;c.lineWidth=1.4;c.beginPath();c.arc(center,center,r,i/72*Math.PI*2,(i+1.1)/72*Math.PI*2);c.stroke();}
   c.strokeStyle='rgba(248,255,255,.9)';c.lineWidth=3.8;c.lineCap='round';c.beginPath();c.arc(center,center,50,-2.75,-1.73);c.stroke();c.strokeStyle='rgba(244,220,255,.45)';c.lineWidth=1.6;c.beginPath();c.arc(center,center,50,.3,1.1);c.stroke();c.fillStyle='rgba(255,255,255,.85)';c.beginPath();c.ellipse(42,31,3,5,.7,0,Math.PI*2);c.fill();});
 function add(x,y,dx,dy,type){
   const speed=Math.hypot(dx*width,dy*height),a=random()*Math.PI*2;
   const p={type,x:x*width,y:y*height,ox:x*width,oy:y*height,vx:dx*width*1.5+Math.cos(a)*10,vy:dy*height*1.5+Math.sin(a)*10,age:0,phase:random()*6.28,life:1+random()*1.4,size:.4+random()*1.1,rotation:Math.atan2(dy*height,dx*width),popAt:Infinity};
   if(type==='crescent'){p.life=1.2;p.size=3+random()*2.7;p.vx*=.3;p.vy*=.3;}
   if(type==='bead'){p.life=1.5+random()*.6;p.size=2.1+random()*3.1;p.vx=Math.cos(a)*(20+speed*.6);p.vy=Math.sin(a)*(20+speed*.6);}
   if(type==='bubble'){p.life=2.4+random()*2;p.size=6+random()**.7*19;p.vx=dx*width*.55+Math.cos(a)*7;p.vy=dy*height*.55-9-random()*9;p.stretch=clamp(speed/26,0,.25);}
   particles.push(p);const cap=kind==='bubble'?26:kind==='chrome'?30:90;if(particles.length>cap)particles.shift();
 }
 function crescent(p,alpha){
   ctx.save();ctx.translate(p.x,p.y);ctx.rotate(p.rotation+.2);ctx.scale(p.size,p.size);ctx.globalAlpha=alpha*.72;
   ctx.fillStyle='#e4efff';ctx.beginPath();ctx.moveTo(0,-1);ctx.bezierCurveTo(-1.34,-.92,-1.34,.92,0,1);ctx.bezierCurveTo(-.58,.48,-.58,-.48,0,-1);ctx.fill();ctx.strokeStyle='#a8c7ed';ctx.lineWidth=.11;ctx.stroke();ctx.restore();
 }
 return {
   resize(w,h){width=w;height=h;const dpr=Math.min(1.25,window.devicePixelRatio||1);canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);particles.length=rings.length=0;},
   emit(x,y,dx,dy,preview){last={x,y};const distance=Math.hypot(dx*width,dy*height);motion=Math.max(motion,distance);credit+=distance*(kind==='bubble'?.045:kind==='chrome'?.035:.07);const count=Math.min(kind==='moonlit'?4:2,Math.floor(credit));credit-=count;
     for(let i=0;i<count;i++)add(x-dx*i/Math.max(1,count),y-dy*i/Math.max(1,count),dx,dy,kind==='bubble'?'bubble':kind==='chrome'?'bead':'dust');
     if(kind==='moonlit'&&distance>(preview?.15:2.5)&&clock-lastCrescent>.42){lastCrescent=clock;add(x,y,dx,dy,'crescent');}
   },
   burst(){
     if(kind==='bubble'){let index=0;for(const p of particles)p.popAt=p.age+index++*.014;}
     else if(kind==='chrome'){for(let i=0;i<5;i++)add(last.x,last.y,0,0,'bead');}
     else{for(let i=0;i<5;i++)add(last.x,last.y,0,0,'dust');}
     canvas.dataset.releases=String(Number(canvas.dataset.releases||0)+1);
   },
   step(dt){clock+=dt;motion*=Math.exp(-dt*5);
     for(let i=particles.length-1;i>=0;i--){const p=particles[i];p.age+=dt;if(p.age>p.life||p.age>p.popAt+.3){particles.splice(i,1);continue;}
       if(p.type==='bead'&&p.age>.55){const progress=clamp((p.age-.55)/Math.max(.1,p.life-.55),0,1),force=1-Math.exp(-dt*(3+progress*12));p.x+=(p.ox-p.x)*force;p.y+=(p.oy-p.y)*force;}
       else{const angle=Math.sin(clock*1.8+p.phase)*dt*.65,vx=p.vx*Math.cos(angle)-p.vy*Math.sin(angle);p.vy=p.vx*Math.sin(angle)+p.vy*Math.cos(angle);p.vx=vx;p.x+=p.vx*dt;p.y+=p.vy*dt;const drag=Math.exp(-dt*(p.type==='bubble'?.25:1.1));p.vx*=drag;p.vy*=drag;}
     }
   },
   render(){ctx.clearRect(0,0,width,height);
     for(const p of particles){const remaining=p.life-p.age,alpha=clamp(p.age/.12,0,1)*clamp(remaining/.5,0,1);
       if(p.type==='crescent'){crescent(p,alpha);continue;}
       if(p.type==='dust'){ctx.globalCompositeOperation='lighter';ctx.globalAlpha=alpha*(.42+.25*Math.sin(p.age*5+p.phase)**2);const s=p.size*4;ctx.drawImage(sprites.dust,p.x-s,p.y-s,s*2,s*2);ctx.fillStyle='#ecf5ff';ctx.fillRect(p.x,p.y,p.size*.7,p.size*.7);ctx.globalCompositeOperation='source-over';continue;}
       if(p.type==='bead'){const grow=clamp(p.age/.12,0,1),shrink=1-clamp((p.age-.8)/(p.life-.8),0,1)*.75,s=p.size*grow*shrink;ctx.globalAlpha=alpha;ctx.drawImage(sprites.bead,p.x-s,p.y-s,s*2,s*2);continue;}
       const pop=Math.max(0,p.age-p.popAt),growth=.7+.3*Math.min(1,p.age/.4),s=p.size*growth*(1+pop*1.2),stretch=1+p.stretch*Math.exp(-p.age*2);
       ctx.save();ctx.translate(p.x,p.y);ctx.rotate(p.rotation);ctx.scale(stretch,1/stretch);ctx.globalAlpha=alpha*(pop>0?Math.max(0,1-pop/.22):.83);ctx.drawImage(sprites.bubble,-s,-s,s*2,s*2);ctx.restore();
       if(pop>0){ctx.globalCompositeOperation='lighter';ctx.globalAlpha=Math.max(0,1-pop/.3)*.6;ctx.fillStyle='#d9f4ff';for(let k=0;k<5;k++){const a=k*Math.PI*2/5+p.phase,r=s+pop*55;ctx.fillRect(p.x+Math.cos(a)*r,p.y+Math.sin(a)*r,1.1,1.1);}ctx.globalCompositeOperation='source-over';}
     }
     ctx.globalAlpha=1;canvas.dataset.material=kind;canvas.dataset.particles=String(particles.length);canvas.dataset.crescents=String(particles.filter(p=>p.type==='crescent').length);canvas.dataset.bubbles=String(particles.filter(p=>p.type==='bubble').length);
   },
   dispose(){particles.length=0;ctx.clearRect(0,0,width,height);}
 };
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

const AudioController = createMagicAudio('bubble',{bed:false,autoAccents:false,motionAccents:false});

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
// A single fluid renderer supplies the interactive colored ink.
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
  let raf=0,previous=0,lastStroke=-Infinity,active=true,disposed=false,queue=[],preview=false,onscreen=true,previewTime=0;
  let sampleStart=0,frameCount=0,sparkLayer=null,bubbleFlow=null,fxClock=0,lastRelease=-10,lastInkPoint=[.5,.5],ripplePoint=[.5,.5];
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
  const display=program(compile(gl.FRAGMENT_SHADER,`precision highp float;
varying vec2 vUv;
uniform sampler2D uDye;
uniform vec2 texelSize;
uniform float time;
float density(vec2 uv){vec3 p=texture2D(uDye,uv).rgb;return max(p.r,max(p.g,p.b));}
void main(){
 vec3 raw=texture2D(uDye,vUv).rgb;
 float d=max(raw.r,max(raw.g,raw.b));
 vec2 t=texelSize*2.;
 vec2 g=vec2(density(vUv+vec2(t.x,0.))-density(vUv-vec2(t.x,0.)),density(vUv+vec2(0.,t.y))-density(vUv-vec2(0.,t.y)));
 vec3 n=normalize(vec3(-g*14.,1.));
 vec3 film=.58+.42*cos(vec3(0.,2.1,4.2)+d*5.5+n.x*2.8+n.y*2.+time*.13);
 float sheen=pow(max(0.,dot(n,normalize(vec3(-.5,.7,.6)))),35.);
 float mask=smoothstep(.018,.12,d);
 vec3 color=raw*1.05+film*.12*mask+vec3(.65,.82,.85)*sheen*.28*mask;
 color=color/(1.+max(color.r,max(color.g,color.b))*.3);
 gl_FragColor=vec4(color,1.);
}
`));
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
// This factory is merged inside the fluid engine. Bubble positions live on the
// GPU, sample its real velocity field, and feed forces back into that field.
// No GPU readback or second animation loop is needed.
function createInkBubbleCoupling(){
 if(gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS)<2)return null;
 const count=20,lifeAt=i=>3.6+(Math.sin((i+.5)*91.31)*43758.54%1+1)%1*1.4;
 let states=null,slot=0,credit=0,pending=[],popSlots=null,popCount=0,passes=0;
 const lives=new Float32Array(count),spawnRadii=new Float32Array(count);
 const updatePass=program(compile(gl.FRAGMENT_SHADER,`
 precision highp float;precision highp sampler2D;varying vec2 vUv;
 uniform sampler2D uState;uniform sampler2D uVelocity;
 uniform vec2 velocityTexel;uniform vec2 viewport;
 uniform float dt;uniform vec4 spawn0;uniform vec4 spawn1;uniform vec4 spawn2;uniform vec4 spawn3;uniform vec4 popSlots;
 float hash(float n){return fract(sin((n+.5)*91.31)*43758.54);}
 void main(){
  float id=floor(vUv.x*20.);vec4 state=texture2D(uState,vec2((id+.5)/20.,.5));
  if(state.z>0.&&state.w>0.){
   vec2 flow=texture2D(uVelocity,state.xy).xy*velocityTexel;
   vec2 movement=clamp(flow,vec2(-.7),vec2(.7))*.94+vec2(0.,.006);
   vec2 metric=vec2(viewport.x/viewport.y,1.);
   for(int j=0;j<20;j++){
    float otherId=float(j);vec4 other=texture2D(uState,vec2((otherId+.5)/20.,.5));
    if(abs(id-otherId)>.5&&other.z>0.&&other.w>.3){
     vec2 delta=(state.xy-other.xy)*metric;float distance=length(delta),reach=(state.z+other.z)/viewport.y*.84;
     if(distance<reach&&distance>.0001)movement+=delta/distance/metric*(reach-distance)*3.;
    }
   }
   state.xy+=movement*dt;
   vec2 margin=vec2(state.z/viewport.x,state.z/viewport.y)*.65;
   state.xy=clamp(state.xy,margin,vec2(1.)-margin);state.w-=dt;
   if(popSlots.w>.5&&(abs(id-popSlots.x)<.25||abs(id-popSlots.y)<.25||abs(id-popSlots.z)<.25))state.w=min(state.w,.28+hash(id)*.08);
   if(state.w<=0.)state=vec4(0.);
  }
  vec4 spawn=vec4(0.,0.,0.,-1.);
  if(abs(id-spawn0.w)<.25)spawn=spawn0;
  if(abs(id-spawn1.w)<.25)spawn=spawn1;
  if(abs(id-spawn2.w)<.25)spawn=spawn2;
  if(abs(id-spawn3.w)<.25)spawn=spawn3;
  if(spawn.z>0.)state=vec4(spawn.xy,spawn.z,3.6+hash(id)*1.4);
  gl_FragColor=state;
 }`));
 const forcePass=program(compile(gl.FRAGMENT_SHADER,`
 precision highp float;precision highp sampler2D;varying vec2 vUv;
 uniform sampler2D uState;uniform sampler2D uVelocity;uniform vec2 viewport;uniform float dt;
 void main(){
  vec2 velocity=texture2D(uVelocity,vUv).xy,force=vec2(0.);vec2 metric=vec2(viewport.x/viewport.y,1.);
  for(int i=0;i<20;i++){
   vec4 bubble=texture2D(uState,vec2((float(i)+.5)/20.,.5));
   if(bubble.z>0.&&bubble.w>0.){
    vec2 delta=(vUv-bubble.xy)*metric;float distance=length(delta),radius=bubble.z/viewport.y;
    vec2 normal=delta/max(.0001,distance);float popping=1.-smoothstep(.04,.36,bubble.w);
    float shell=exp(-pow((distance-radius)/max(.002,radius*.3),2.));
    float side=mod(float(i),2.)<.5?1.:-1.;
    vec2 around=vec2(-normal.y,normal.x)*side;
    force+=(around*82.+normal*24.)*shell*(1.-popping);
    float ring=exp(-pow((distance-radius*(1.+popping*2.2))/max(.003,radius*.3),2.));
    force+=normal*ring*sin(popping*3.14159)*1050.;
   }
  }
  velocity+=force*dt;
  gl_FragColor=vec4(clamp(velocity,vec2(-1200.),vec2(1200.)),0.,1.);
 }`));
 const pointVertex=compile(gl.VERTEX_SHADER,`
 precision highp float;precision highp sampler2D;attribute float aIndex;
 uniform sampler2D uState;uniform sampler2D uVelocity;uniform vec2 viewport;uniform float dpr;
 varying vec4 vBubble;varying float vPop;varying float vAge;varying float vTurn;
 float hash(float n){return fract(sin((n+.5)*91.31)*43758.54);}
 void main(){
  vec4 bubble=texture2D(uState,vec2((aIndex+.5)/20.,.5));
  float age=3.6+hash(aIndex)*1.4-bubble.w;
  float popping=1.-smoothstep(.02,.36,bubble.w);
  float growth=.65+.35*smoothstep(0.,.3,age);
  bubble.z*=growth*(1.+popping*.45);
  vBubble=bubble;vPop=popping;vAge=age;
  vec2 velocity=texture2D(uVelocity,bubble.xy).xy;
  vTurn=atan(velocity.y,velocity.x);
  gl_Position=vec4(bubble.xy*2.-1.,0.,1.);
  gl_PointSize=max(1.,bubble.z*2.35*dpr);
  if(bubble.w<=0.||bubble.z<=0.){gl_Position=vec4(3.,3.,0.,1.);gl_PointSize=1.;}
 }`);
 const pointFragment=compile(gl.FRAGMENT_SHADER,`
 precision highp float;precision highp sampler2D;uniform sampler2D uDye;uniform vec2 viewport;uniform vec2 framebuffer;uniform float time;
 varying vec4 vBubble;varying float vPop;varying float vAge;varying float vTurn;
 void main(){
  if(vBubble.z<=0.||vBubble.w<=0.)discard;
  vec2 q=(gl_PointCoord-.5)*2.;float angle=atan(q.y,q.x);
  float wobble=sin(angle*3.+time*2.8+vTurn)*.018*(1.-vPop);
  float r=length(q)+wobble;
  if(r>1.)discard;
  float rim=exp(-pow((r-.86)/.024,2.));
  float body=1.-smoothstep(.83,.89,r);
  vec2 screen=gl_FragCoord.xy/framebuffer;
  vec2 lens=q*vec2(1.,-1.)*vBubble.z/viewport*sqrt(max(0.,1.-r*r))*.7;
  vec3 ink=texture2D(uDye,screen-lens).rgb;
  ink=ink/(1.+max(ink.r,max(ink.g,ink.b))*.3);
  vec3 film=.6+.4*cos(vec3(0.,2.1,4.2)+angle*1.7+time*.35);
  float upper=exp(-pow((r-.76)/.024,2.))*smoothstep(.2,.6,-q.x-q.y)*.8;
  float spot=exp(-length(q-vec2(-.36,-.55))*70.);
  vec3 color=ink*.67+film*.025+film*rim*.7+vec3(.9,.98,1.)*(upper+spot);
  float alpha=(body*.68+rim*.75+upper*.6)*smoothstep(0.,.08,vAge)*(1.-smoothstep(.65,1.,vPop));
  gl_FragColor=vec4(color,clamp(alpha,0.,.95));
 }`);
 // Fragment screen coordinates use the real framebuffer size, supplied below.
 const pointHandle=gl.createProgram();programs.add(pointHandle);gl.attachShader(pointHandle,pointVertex);gl.attachShader(pointHandle,pointFragment);gl.bindAttribLocation(pointHandle,0,'aIndex');gl.linkProgram(pointHandle);
 if(!gl.getProgramParameter(pointHandle,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(pointHandle));
 const pointUniforms={};for(let i=0;i<gl.getProgramParameter(pointHandle,gl.ACTIVE_UNIFORMS);i++){const key=gl.getActiveUniform(pointHandle,i).name;pointUniforms[key]=gl.getUniformLocation(pointHandle,key);}
 const pointPass={handle:pointHandle,uniforms:pointUniforms,bind(){gl.useProgram(pointHandle);}};
 const ids=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,ids);gl.bufferData(gl.ARRAY_BUFFER,Float32Array.from({length:count},(_,i)=>i),gl.STATIC_DRAW);
 const missing=[0,0,0,-2];
 return{
  resize(){states=pair(count,1);for(const target of [states.read,states.write]){gl.bindTexture(gl.TEXTURE_2D,target.texture);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);}lives.fill(0);spawnRadii.fill(0);pending=[];slot=0;credit=0;popSlots=null;},
  emit(x,y,dx,dy){credit+=Math.hypot(dx*width,dy*height)*.041;const n=Math.min(2,Math.floor(credit));credit-=n;for(let i=0;i<n;i++){const radius=8+((Math.sin((slot+1)*41.7)*12747.5%1+1)%1)*18;pending.push({id:slot,x:x-dx*i/Math.max(1,n),y:1-y+dy*i/Math.max(1,n),radius});slot=(slot+1)%count;}if(pending.length>4)pending=pending.slice(-4);},
  release(){const current=[];for(let i=1;i<=count&&current.length<3;i++){const id=(slot-i+count)%count;if(lives[id]>.36)current.push(id);}popSlots=[current[0]??-2,current[1]??-2,current[2]??-2,1];popCount+=current.length;for(const id of current)lives[id]=Math.min(lives[id],.36);},
  update(dt){if(!states)return;updatePass.bind();uniformTexture(updatePass,'uState',states.read,0);uniformTexture(updatePass,'uVelocity',velocity.read,1);gl.uniform2f(updatePass.uniforms.velocityTexel,1/velocity.read.width,1/velocity.read.height);gl.uniform2f(updatePass.uniforms.viewport,width,height);gl.uniform1f(updatePass.uniforms.dt,dt);gl.uniform4fv(updatePass.uniforms.popSlots,popSlots||[-2,-2,-2,0]);
   for(let i=0;i<count;i++)lives[i]=Math.max(0,lives[i]-dt);
   for(let i=0;i<4;i++){const p=pending[i];gl.uniform4fv(updatePass.uniforms['spawn'+i],p?[p.x,p.y,p.radius,p.id]:missing);if(p){lives[p.id]=lifeAt(p.id);spawnRadii[p.id]=p.radius;}}
   blit(states.write);states.swap();pending=[];popSlots=null;
  },
  force(dt){if(!states||!lives.some(t=>t>0))return;forcePass.bind();uniformTexture(forcePass,'uVelocity',velocity.read,0);uniformTexture(forcePass,'uState',states.read,1);gl.uniform2f(forcePass.uniforms.viewport,width,height);gl.uniform1f(forcePass.uniforms.dt,dt);blit(velocity.write);velocity.swap();passes++;},
  draw(){if(!states)return;pointPass.bind();uniformTexture(pointPass,'uState',states.read,0);uniformTexture(pointPass,'uVelocity',velocity.read,1);uniformTexture(pointPass,'uDye',dye.read,2);gl.uniform2f(pointPass.uniforms.viewport,width,height);gl.uniform2f(pointPass.uniforms.framebuffer,canvas.width,canvas.height);gl.uniform1f(pointPass.uniforms.dpr,canvas.width/width);gl.uniform1f(pointPass.uniforms.time,fxClock);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,canvas.width,canvas.height);gl.bindBuffer(gl.ARRAY_BUFFER,ids);gl.vertexAttribPointer(0,1,gl.FLOAT,false,0,0);gl.enableVertexAttribArray(0);gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.drawArrays(gl.POINTS,0,count);gl.disable(gl.BLEND);Object.assign(canvas.dataset,{coupling:'gpu-two-way',bubbles:String(lives.filter(t=>t>0).length),flowPasses:String(passes),bubblePops:String(popCount)});},
  dispose(){gl.deleteBuffer(ids);}
 };
}

  function size(res){return width>height?[Math.round(res*width/height),res]:[res,Math.round(res*height/width)];}
  function reset(){
    for(const texture of textures)gl.deleteTexture(texture);textures.clear();for(const fbo of framebuffers)gl.deleteFramebuffer(fbo);framebuffers.clear();
    const box=canvas.getBoundingClientRect();width=Math.max(1,box.width);height=Math.max(1,box.height);
    const dpr=Math.min(1.25,window.devicePixelRatio||1);canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
    bubbleFlow??=createInkBubbleCoupling();sparkLayer??=bubbleFlow?null:createInkMaterialLayer(options.FX_CANVAS);sparkLayer?.resize(width,height);
    const [sw,sh]=size(simResolution),[dw,dh]=size(widthLimit);
    velocity=pair(sw,sh);pressure=pair(sw,sh);dye=pair(dw,dh);divergence=makeTexture(sw,sh);curl=makeTexture(sw,sh);bubbleFlow?.resize();
    render();
    canvas.dataset.ready='true';canvas.dataset.phase='ready';canvas.dataset.pointers='0';canvas.dataset.renderer='ink-'+INK_VARIANT.slug;canvas.dataset.variant=INK_VARIANT.slug;canvas.dataset.resolution=`${canvas.width}x${canvas.height}`;canvas.dataset.simulation=`${sw}x${sh}`;
    queue=[];wake();
  }
  function uniformTexture(pass,key,target,unit){gl.uniform1i(pass.uniforms[key],target.attach(unit));}
  function splat(x,y,dx,dy,hue){
    // Deposit a restrained wash so overlapping strokes retain visible detail.
    const color=inkVariantColor(hue);
    splatPass.bind();uniformTexture(splatPass,'uTarget',velocity.read,0);gl.uniform1f(splatPass.uniforms.aspectRatio,width/height);gl.uniform2f(splatPass.uniforms.point,x,1-y);
    gl.uniform1f(splatPass.uniforms.radius,Number(options.FLUID_RADIUS??.4)/100);gl.uniform3f(splatPass.uniforms.color,dx*3600,-dy*3600,0);blit(velocity.write);velocity.swap();
    uniformTexture(splatPass,'uTarget',dye.read,0);gl.uniform3f(splatPass.uniforms.color,...color);blit(dye.write);dye.swap();lastInkPoint=[x,1-y];sparkLayer?.emit(x,y,dx,dy,preview);bubbleFlow?.emit(x,y,dx,dy);
  }
  function step(dt,quiet){
    const tw=1/velocity.read.width,th=1/velocity.read.height;
    curlPass.bind();gl.uniform2f(curlPass.uniforms.texelSize,tw,th);uniformTexture(curlPass,'uVelocity',velocity.read,0);blit(curl);
    vorticity.bind();gl.uniform2f(vorticity.uniforms.texelSize,tw,th);uniformTexture(vorticity,'uVelocity',velocity.read,0);uniformTexture(vorticity,'uCurl',curl,1);gl.uniform1f(vorticity.uniforms.curl,quiet>2?6:18);gl.uniform1f(vorticity.uniforms.dt,dt);blit(velocity.write);velocity.swap();
    divergencePass.bind();gl.uniform2f(divergencePass.uniforms.texelSize,tw,th);uniformTexture(divergencePass,'uVelocity',velocity.read,0);blit(divergence);
    pressurePass.bind();gl.uniform2f(pressurePass.uniforms.texelSize,tw,th);uniformTexture(pressurePass,'uDivergence',divergence,1);
    for(let i=0;i<pressureIterations;i++){uniformTexture(pressurePass,'uPressure',pressure.read,0);blit(pressure.write);pressure.swap();}
    gradient.bind();gl.uniform2f(gradient.uniforms.texelSize,tw,th);uniformTexture(gradient,'uPressure',pressure.read,0);uniformTexture(gradient,'uVelocity',velocity.read,1);blit(velocity.write);velocity.swap();
    bubbleFlow?.force(dt);
    advect.bind();gl.uniform2f(advect.uniforms.texelSize,tw,th);gl.uniform1f(advect.uniforms.dt,dt);gl.uniform1f(advect.uniforms.dissipation,quiet>2?1.8:.65);uniformTexture(advect,'uVelocity',velocity.read,0);uniformTexture(advect,'uSource',velocity.read,1);if(!linear)gl.uniform2f(advect.uniforms.dyeTexelSize,tw,th);blit(velocity.write);velocity.swap();
    uniformTexture(advect,'uVelocity',velocity.read,0);uniformTexture(advect,'uSource',dye.read,1);gl.uniform1f(advect.uniforms.dissipation,Number(options.FLUID_DISSIPATION??1.2));if(!linear)gl.uniform2f(advect.uniforms.dyeTexelSize,1/dye.read.width,1/dye.read.height);blit(dye.write);dye.swap();
  }
  function render(){display.bind();uniformTexture(display,'uDye',dye.read,0);if(display.uniforms.grid)gl.uniform2f(display.uniforms.grid,width/4.5,height/4.5);if(display.uniforms.texelSize)gl.uniform2f(display.uniforms.texelSize,1/dye.read.width,1/dye.read.height);if(display.uniforms.time)gl.uniform1f(display.uniforms.time,fxClock);if(display.uniforms.ripple)gl.uniform4f(display.uniforms.ripple,ripplePoint[0],ripplePoint[1],fxClock-lastRelease,width/height);blit(null);sparkLayer?.render();bubbleFlow?.draw();}
  function frame(now){
    raf=0;if(disposed||!active||!onscreen||document.hidden)return;
    const quiet=preview?0:(now-lastStroke)/1000;
    if(previous&&now-previous<(preview||quiet>3?31:14)){raf=requestAnimationFrame(frame);return;}
    const dt=Math.min(.033,Math.max(.001,(now-(previous||now-16))/1000));previous=now;fxClock+=dt;AudioController.tick(dt);
    if(preview){
      // Silent fluid-only demonstration; no lettering, pointer state or score changes.
      const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
      const old=previewTime;previewTime+=dt;
      if(!reduced||old<.1){
        const path=t=>({x:.50+Math.sin(t*.72)*.20,y:.51+Math.sin(t*1.44)*.12});
        const a=path(old),b=path(previewTime);
        splat(b.x,b.y,(b.x-a.x)*.7,(b.y-a.y)*.7,.16+Math.sin(previewTime*.15)*.12);
      }
    }
    for(const stroke of queue)splat(stroke.x,stroke.y,stroke.dx,stroke.dy,stroke.hue);queue=[];
    bubbleFlow?.update(dt);step(dt,quiet);sparkLayer?.step(dt);render();
    frameCount++;if(now-sampleStart>1000){canvas.dataset.fps=String(Math.round(frameCount*1000/(now-sampleStart)));sampleStart=now;frameCount=0;}
    if(preview||quiet<10)raf=requestAnimationFrame(frame);
  }
  function wake(){if(!raf&&!disposed&&active&&onscreen&&!document.hidden){previous=0;sampleStart=performance.now();frameCount=0;raf=requestAnimationFrame(frame);}}
  function stroke(x,y,dx,dy,hue){
    if(!active||disposed)return;
    canvas.dataset.strokes=String(Number(canvas.dataset.strokes||0)+1);
    const count=Math.min(4,Math.max(1,Math.ceil(Math.hypot(dx,dy)/.045)));
    for(let i=1;i<=count;i++){queue.push({x:x-dx*(1-i/count),y:y-dy*(1-i/count),dx:Math.max(-.2,Math.min(.2,dx))/count,dy:Math.max(-.2,Math.min(.2,dy))/count,hue});}
    if(queue.length>12)queue=queue.slice(-12);lastStroke=performance.now();wake();
  }
  const visibility=()=>{if(document.hidden){cancelAnimationFrame(raf);raf=0;}else wake();};document.addEventListener('visibilitychange',visibility);
  let observer;const resize=()=>{if(!disposed)reset();};if(typeof ResizeObserver==='function'){observer=new ResizeObserver(resize);observer.observe(canvas);}else window.addEventListener('resize',resize);
  const viewportObserver=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{onscreen=entries[0]?.isIntersecting!==false;if(onscreen)wake();else{cancelAnimationFrame(raf);raf=0;}},{threshold:.01}):null;viewportObserver?.observe(canvas);
  reset();
  return {stroke,release(){lastRelease=fxClock;ripplePoint=[...lastInkPoint];sparkLayer?.burst();bubbleFlow?.release();canvas.dataset.releases=String(Number(canvas.dataset.releases||0)+1);},setActive(value){preview=!value;active=true;queue=[];lastStroke=performance.now();wake();},dispose(){disposed=true;sparkLayer?.dispose();bubbleFlow?.dispose();cancelAnimationFrame(raf);observer?.disconnect();viewportObserver?.disconnect();window.removeEventListener('resize',resize);document.removeEventListener('visibilitychange',visibility);textures.forEach(texture=>gl.deleteTexture(texture));framebuffers.forEach(fbo=>gl.deleteFramebuffer(fbo));programs.forEach(program=>gl.deleteProgram(program));shaders.forEach(shader=>gl.deleteShader(shader));gl.deleteBuffer(vertices);}};
}

const TwilightScene = ({ cfg }) => {
  const wrapRef = useRef(null);
  const fluidCanvasRef = useRef(null),sparkCanvasRef=useRef(null);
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
    if(!['cancel','pointercancel','touchcancel','lostpointercapture'].includes(event?.type))liquidRef.current?.release();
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
    try{liquidRef.current=createInkFlow(fluidCanvasRef.current,{...cfg,FX_CANVAS:sparkCanvasRef.current});liquidRef.current.setActive(hostActive.current);}
    catch(error){liquidRef.current=createCanvasInkFallback(fluidCanvasRef.current,sparkCanvasRef.current);liquidRef.current.setActive(hostActive.current);console.warn('Using compatible ink renderer.',error);}
    return()=>{liquidRef.current?.dispose();liquidRef.current=null;};
  },[cfg]);

  const onStart = event => {
    if(!hostActive.current||activePointer.current!==null||event.button>0)return;
    activePointer.current=event.pointerId??'touch';
    try{if(event.pointerId!=null)event.currentTarget.setPointerCapture(event.pointerId);}catch(_){}
    moveInk(event);setHasPainted(true);
    if(lastPointer.current){const r=wrapRef.current.getBoundingClientRect();liquidRef.current?.stroke(lastPointer.current.x/r.width,lastPointer.current.y/r.height,0,0,nameInput.current.hue/6);}
    fluidCanvasRef.current.dataset.phase='running';fluidCanvasRef.current.dataset.pointers='1';
    const rect=wrapRef.current.getBoundingClientRect(),point=lastPointer.current;
    if(point)AudioController.down({id:activePointer.current,x:point.x/rect.width,y:point.y/rect.height});
  };

  return (
    <div
      ref={wrapRef}
      onTouchStart={legacyTouches?onStart:undefined} onTouchMove={legacyTouches?moveInk:undefined} onTouchEnd={legacyTouches?endInk:undefined} onTouchCancel={legacyTouches?endInk:undefined} onPointerDown={onStart} onPointerMove={moveInk} onPointerUp={endInk} onPointerCancel={endInk} onLostPointerCapture={endInk}
      role="application" aria-label={INK_VARIANT.title+' — drag to paint'}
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


      <canvas ref={sparkCanvasRef} aria-hidden="true" style={{position:"absolute",inset:0,width:"100%",height:"100%",pointerEvents:"none"}} />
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
