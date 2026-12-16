import React, {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';




const PIXEL = true;
const COLLECTIBLE = "biscuit";
const SUBJECT = "tan Chihuahua in crisp 16-bit pixel art";

const COURSE_THEME = "pixel-chihuahua";
// Source helpers are merged into App.jsx during preparation; never loaded as an external script.
const COURSE_PROFILES = {
  'ragdoll-cat': {intro:'box', routes:['box','crate-stairs','stool','cactus','rest']},
  'pixel-chihuahua': {intro:'table', routes:['box','chair','table-chair','cactus','timber-stairs','planter','log','basket','rest']},
  'tuxedo-cat': {intro:'cushion', routes:['cushion','basket','basket-stack','puddle','stool','crate-stairs','rest']},
  'corgi': {intro:'box', routes:['crate-stairs','log','puddle-step','cactus','timber-stairs','puddle','stool','rest']},
  'lop-rabbit': {intro:'box', routes:['planter','planter-pair','basket','log','puddle','crate-stairs','rest']},
};

function nextCoursePattern(state, random, theme, index){
  const profile=COURSE_PROFILES[theme];
  if(index===0){state.lastPattern=profile.intro;return profile.intro;}
  if(!state.courseBag.length){
    state.courseBag=[...profile.routes];
    for(let i=state.courseBag.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[state.courseBag[i],state.courseBag[j]]=[state.courseBag[j],state.courseBag[i]];}
    const last=state.courseBag.length-1;
    if(state.courseBag[last]===state.lastPattern)[state.courseBag[0],state.courseBag[last]]=[state.courseBag[last],state.courseBag[0]];
  }
  const chosen=state.courseBag.pop();state.lastPattern=chosen;return chosen;
}

function coursePattern(kind,x,jumpPower){
  const obstacles=[],pickups=[];
  const obstacle=(type,dx,w,h,base=0,levels=1)=>obstacles.push({kind:type,x:x+dx,w,h,base,levels});
  let span=0,complex=false,peak=125;
  switch(kind){
    case 'rest':span=120;[0,58,116].forEach(dx=>pickups.push({x:x+dx,elevation:31}));break;
    case 'box':span=64;obstacle('box',0,64,44);peak=125;break;
    case 'table':span=104;obstacle('table',0,104,56);peak=140;break;
    case 'chair':span=54;obstacle('chair',0,54,42);peak=132;break;
    case 'table-chair':span=180;obstacle('table',0,104,62);obstacle('chair',130,50,42);peak=155;complex=true;break;
    case 'cushion':span=100;obstacle('cushion',0,100,34);peak=122;break;
    case 'basket':span=94;obstacle('basket',0,94,44);peak=130;break;
    case 'planter':span=58;obstacle('planter',0,58,50);peak=132;break;
    case 'planter-pair':span=142;obstacle('planter',0,48,42);obstacle('planter',94,48,42);peak=144;complex=true;break;
    case 'hurdle':span=82;obstacle('hurdle',0,82,44);peak=132;break;
    case 'hurdle-pair':span=180;obstacle('hurdle',0,64,34);obstacle('hurdle',116,64,34);peak=151;complex=true;break;
    case 'log':span=112;obstacle('log',0,112,46);peak=133;break;
    case 'yarn':span=44;obstacle('yarn',0,44,44);peak=125;break;
    case 'puddle':span=96;obstacle('puddle',0,96,8);peak=110;break;
    case 'puddle-step':span=194;obstacle('puddle',0,88,8);obstacle('box',138,56,34);peak=140;complex=true;break;
    case 'cactus':span=42;obstacle('cactus',0,42,80);peak=155;break;
    case 'stool':span=78;obstacle('stool',0,78,72);peak=153;break;
    case 'basket-stack':span=72;obstacle('box',0,72,50);obstacle('basket',2,68,30,50);peak=154;complex=true;break;
    case 'crate-stairs':span=192;obstacle('stack',0,64,44,0,1);obstacle('stack',64,64,88,0,2);obstacle('stack',128,64,44,0,1);peak=165;complex=true;break;
    case 'timber-stairs':span=184;obstacle('log',0,92,38);obstacle('log',92,92,38);obstacle('log',46,92,38,38);peak=160;complex=true;break;
    default:throw new Error('Unknown course pattern: '+kind);
  }
  return {kind,x,span,complex,obstacles,pickups};
}

// Shared by the live runner and the pickup planner, so their motion cannot drift apart.
function canLandOnObstacle(obstacle){
  return ['box','stack','table','chair','cushion','basket','log','stool','tree','tunnel'].includes(obstacle.kind);
}
function landingSurfaces(obstacle){
  const parts=obstacle.parts||[];
  if(!canLandOnObstacle(obstacle))return [];
  // Tabletops, seats and lids support paws. Legs, trim and crossbars do not.
  const top=Math.max(...parts.map(part=>part.top));
  return parts.filter(part=>part.top===top);
}
function advanceParkourBody(body,objects,cfg,dt,floorY){
  const previousY=body.y;
  body.x+=body.speed*dt;body.holdTime+=dt;
  const gravity=body.vy>=0?2200:body.jumpHeld&&body.holdTime<.20?650:1200;
  body.vy+=gravity*dt;body.y+=body.vy*dt;body.grounded=false;body.landing=Math.max(0,(body.landing||0)-dt);
  const broken=[];
  for(const o of objects){
    if(o.kind!=='planter'||o.broken)continue;
    const rect={x:o.x,y:floorY-(o.base||0)-o.h,w:o.w,h:o.h};
    if(bodyTouchesRect(body,rect,true)){o.broken=true;broken.push(o);}
  }
  let landing=floorY,onPlatform=false,landingSpeed=0;
  for(const o of objects){
    if(o.broken)continue;
    for(const part of landingSurfaces(o)){
      const left=o.x+part.left,top=floorY-(o.base||0)-part.top;
      // Keep the rear paw supported until the body clears the back edge. A shorter
      // footprint let long jumps fall into a box's edge immediately after landing.
      if(body.x+22>left&&body.x-27<left+part.width&&body.vy>=0&&previousY<=top+2&&body.y>=top&&top<landing){landing=top;onPlatform=true;}
    }
  }
  if(body.y>=landing&&body.vy>=0){landingSpeed=body.vy;body.y=landing;body.vy=0;body.grounded=true;if(landingSpeed>270)body.landing=.09;}
  let hit='';
  for(const o of objects){
    if(o.kind==='fish'||o.broken)continue;
    if(o.kind==='puddle'){
      if(body.y>floorY-9&&body.x+18>o.x+8&&body.x-18<o.x+o.w-8){hit=o.kind;break;}continue;
    }
    if(o.kind==='yarn'){
      const cx=o.x+o.w/2,cy=floorY-(o.base||0)-o.h/2;
      if([[2,-28,27,22],[29,-42,14,15],[4,-6,23,7]].some(([ox,oy,rx,ry])=>
        ((body.x+ox-cx)/(rx+o.w*.44))**2+((body.y+oy-cy)/(ry+o.h*.44))**2<1)){hit=o.kind;break;}continue;
    }
    if(o.kind==='cactus'){
      if(bodyTouchesRect(body,{x:o.x+4,y:floorY-(o.base||0)-o.h+4,w:o.w-8,h:o.h-5},true)){hit=o.kind;break;}continue;
    }
    if(o.kind==='bowl'){
      if(bodyTouchesRect(body,{x:o.x+3,y:floorY-o.h+3,w:o.w-6,h:o.h-3})){hit=o.kind;break;}continue;
    }
    for(const part of o.parts||[]){
      if(part.step)continue;
      if(bodyTouchesRect(body,{x:o.x+part.left,y:floorY-(o.base||0)-part.top,w:part.width,h:part.height},!canLandOnObstacle(o))){hit=o.kind;break;}
    }
    if(hit)break;
  }
  return {hit,landingSpeed,onPlatform,broken};
}

function courseTimeAt(x,cfg){
  const start=Number(cfg.START_SPEED),max=Number(cfg.MAX_SPEED),ramp=Number(cfg.SPEED_RAMP),distance=Math.max(0,x-80);
  if(ramp<=0)return distance/start;
  const acceleratingDistance=(max*max-start*start)/(2*ramp);
  return distance<=acceleratingDistance?(Math.sqrt(start*start+2*ramp*distance)-start)/ramp:(max-start)/ramp+(distance-acceleratingDistance)/max;
}

function traceCourseJump(pattern,cfg,launchX,hold){
  const obstacles=pattern.obstacles.map(o=>({...o,parts:solidParts(o.kind,o.w,o.h)}));
  const body={x:launchX,y:0,vy:-Number(cfg.JUMP_POWER),elapsed:courseTimeAt(launchX,cfg),speed:0,holdTime:0,jumpHeld:true,landing:0,grounded:false};
  const frames=[];let flight=0;
  for(let i=0;i<420;i++){
    const dt=1/120;body.elapsed+=dt;body.speed=Math.min(Number(cfg.MAX_SPEED),Number(cfg.START_SPEED)+body.elapsed*Number(cfg.SPEED_RAMP));body.jumpHeld=flight<hold;
    const move=advanceParkourBody(body,obstacles,cfg,dt,0);flight+=dt;
    if(move.hit)return null;
    frames.push({x:body.x,elevation:27-body.y,time:flight,grounded:body.grounded});
    if(body.grounded&&Math.abs(body.y)<.1&&body.x>pattern.x+pattern.span+34&&flight>.25)return {frames,landingX:body.x,launchX,hold};
  }
  return null;
}

function reachableCoursePath(pattern,cfg,intro=false){
  if(pattern.kind==='rest')return {...pattern,landingX:pattern.x+pattern.span,route:null};
  const speed=Math.min(Number(cfg.MAX_SPEED),Number(cfg.START_SPEED)+courseTimeAt(pattern.x,cfg)*Number(cfg.SPEED_RAMP));
  const leads=intro?[pattern.x-80]:[speed*.32+34,speed*.26+34,80,68,58,100,120,140];
  let route=null;
  for(const hold of (intro?[0,.04,.08,.12,.18,.20]:[.18,.20,.14,.10])){
    for(const lead of leads){
      route=traceCourseJump(pattern,cfg,pattern.x-Math.max(58,lead),hold);
      if(route)break;
    }
    if(route)break;
  }
  if(!route){
    // Unsupported editor settings get a clear recovery section instead of an impossible jump.
    return {...pattern,kind:'rest',span:140,obstacles:[],pickups:[0,58,116].map(dx=>({x:pattern.x+dx,elevation:31})),landingX:pattern.x+140,route:null};
  }
  // Every coin is sampled on the same collision-free trajectory. No ground coins
  // sit underneath the takeoff, airborne phase or platform descent.
  const eligible=route.frames.filter(p=>p.time>=.14);
  const first=eligible[0],last=eligible[eligible.length-1],pickups=[];
  for(let i=0;i<5;i++){
    const x=first.x+(last.x-first.x)*i/4;
    const p=eligible.reduce((best,p)=>Math.abs(p.x-x)<Math.abs(best.x-x)?p:best,first);
    pickups.push({x:p.x,elevation:p.elevation});
  }
  return {...pattern,pickups,landingX:route.landingX,route:{launchX:route.launchX,hold:route.hold}};
}

const PET_MOTION = {"stride": 10, "bob": 0, "lean": 0, "squash": 0};
const PICKUP_FX = {"kind": "biscuit", "pixel": true};
const DEFAULTS = {
  SCENE_SPLIT:0.785, START_SPEED:215, MAX_SPEED:355, SPEED_RAMP:4.2, JUMP_POWER:590,
  GUIDE:'Tap to jump · Hold for height', REPLAY:'Run again',
  CAT_RUN:'./assets/pet-run-atlas.webp', CAT_STILL:'./assets/pet-still.webp',
  ROOM:'./assets/scene.webp', BOWL:'', BOX:'', STOOL:'', CACTUS:'', TREE:'', FISH_TREAT:'./assets/pickup.webp',
};
async function readConfig() {
  let timer;
  try {
    const raw = await Promise.race([
      fetch('./game.config.json').then(response=>response.ok?response.json():null),
      new Promise(resolve=>{timer=setTimeout(()=>resolve(null),850);}),
    ]);
    const cfg={...DEFAULTS};
    for(const entry of [...(raw?.tweaks||[]),...(raw?.texts||[]),...(raw?.images||[])]) cfg[entry.id]=entry.value??entry.path;
    return cfg;
  } catch (_) {return {...DEFAULTS};}
  finally {clearTimeout(timer);}
}

const Sfx = {
  context:null, last:-Infinity, voices:new Set(),
  unlock(){try{if(!this.context)this.context=new(window.AudioContext||window.webkitAudioContext)();this.context.resume()?.catch(()=>{});}catch(_){}},
  play(kind){
    const ctx=this.context;if(!ctx||ctx.state!=='running'||document.hidden)return;
    const now=ctx.currentTime,losing=kind==='lose',breaking=kind==='break';
    // Failure feedback must not be swallowed by a pickup or landing in the same frame.
    if(!losing&&!breaking&&now-this.last<.075)return;
    const ordinary={jump:[0,340,640,.15],fish:[0,780,1050,.12],land:[0,125,85,.075]}[kind];
    const notes=losing?[[0,330,260,.12],[.11,260,196,.13],[.23,196,90,.24]]:breaking?[[0,1600,480,.035],[.016,940,260,.04],[.04,420,90,.075]]:ordinary?[ordinary]:[];
    if(!notes.length)return;this.last=now;
    try{
      for(const [delay,from,to,duration] of notes){
        const start=now+delay,voice=ctx.createOscillator(),gain=ctx.createGain(),master=ctx.createGain();
        voice.type=kind==='jump'?'sine':'triangle';
        voice.frequency.setValueAtTime(from,start);voice.frequency.exponentialRampToValueAtTime(to,start+duration);
        gain.gain.setValueAtTime(0,start);gain.gain.linearRampToValueAtTime(losing?.24:.20,start+.012);gain.gain.exponentialRampToValueAtTime(.0001,start+duration);
        master.gain.value=losing?.40:.23;voice.connect(gain);gain.connect(master);master.connect(ctx.destination);
        this.voices.add(voice);voice.onended=()=>{this.voices.delete(voice);voice.disconnect();gain.disconnect();master.disconnect();};
        voice.start(start);voice.stop(start+duration+.02);
      }
    }catch(_){} // Audio availability never blocks the result or the next run.
  },
  stop(){for(const voice of this.voices){try{voice.stop();}catch(_){}}this.voices.clear();this.last=-Infinity;},
  pause(){this.stop();this.context?.suspend()?.catch(()=>{});},
  dispose(){this.stop();this.context?.close()?.catch(()=>{});this.context=null;},
};

function freshRun(startSpeed=DEFAULTS.START_SPEED) {
  return {phase:'ready',x:80,y:0,vy:0,elapsed:0,score:0,speed:startSpeed,grounded:true,
    jumpHeld:false,holdTime:0,coyote:.09,buffer:0,jumps:0,cleared:0,platforms:0,
    landing:0,objects:[],nextPattern:220,pattern:0,courseBag:[],lastPattern:'',seed:1+Math.floor(Math.random()*2147483645),fxSeed:9127,pickupBursts:[],eatPulse:0,particles:[],impact:'',frame:0};
}
function solidParts(kind,w,h){
  const part=(left,top,width,height,step=false)=>({left,top,width,height,step});

  if(kind==='table')return [part(0,h,w,8),part(w*.08,h-8,8,h-8),part(w*.84,h-8,8,h-8),part(w*.08,18,w*.84,4)];
  // The chair faces the camera: its tall back is behind the running lane.
  // The seat and front legs are physical, with no hidden post above the seat.
  if(kind==='chair')return [part(0,h,w,8),part(w*.12,h-8,6,h-8),part(w*.76,h-8,6,h-8)];
  if(kind==='cushion')return [part(w*.06,h,w*.88,h*.9),part(0,h*.82,w,h*.64)];
  if(kind==='basket')return [part(w*.025,h,w*.95,h)];
  if(kind==='planter')return [part(0,h,w,h*.22),part(w*.12,h*.78,w*.76,h*.78)];
  if(kind==='log')return [part(w*.05,h,w*.90,h),part(0,h*.82,w,h*.64)];
  if(kind==='hurdle')return [part(0,h,w*.12,h),part(w*.88,h,w*.12,h),part(w*.10,h*.84,w*.80,h*.17)];
  if(kind==='box'||kind==='stack')return [part(0,h,w,h)];
  if(kind==='stool')return [part(0,h,w,h*.16),part(w*.035,h*.84,w*.14,h*.84),part(w*.825,h*.84,w*.14,h*.84),part(w*.14,h*.36,w*.72,h*.075)];
  if(kind==='tree')return [part(0,h*.07,w,h*.07,true),part(0,h*.515,w*.493,h*.09),part(w*.552,h,w*.448,h*.10),part(w*.213,h*.425,w*.073,h*.355),part(w*.738,h*.90,w*.076,h*.83)];
  // The bridge supports sit behind the running lane; its foreground roof is solid.
  if(kind==='tunnel')return [part(0,h,w,h*.36)];
  return [];
}
function bodyTouchesRect(player,rect,paws=false){
  const shapes=paws?[[2,-28,27,22],[29,-42,14,15],[4,-6,23,7]]:[[2,-28,27,22],[29,-42,14,15]];
  return shapes.some(([ox,oy,rx,ry])=>{
    const cx=player.x+ox,cy=player.y+oy;
    const dx=(cx-Math.max(rect.x,Math.min(cx,rect.x+rect.w)))/rx,dy=(cy-Math.max(rect.y,Math.min(cy,rect.y+rect.h)))/ry;
    return dx*dx+dy*dy<=1;
  });
}
function createParkour(canvas,cfg,active,onUi) {
  const ctx=canvas.getContext('2d',{alpha:false});
  let width=390,height=598,floorY=448,dpr=1,raf=0,last=0,accumulator=0,lastUi=0,alive=true,assetsReady=false;
  let state=freshRun(Number(cfg.START_SPEED)),atlas=null,still=null,roomArt=null,treatArt=null,reduced=false;
  const props={bowl:null,box:null,stool:null,cactus:null,tree:null,cushion:null,basket:null,hurdle:null,planter:null,log:null,yarn:null};
  try{reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;}catch(_){}
  const floor=()=>floorY;
  function random(){state.seed=state.seed*16807%2147483647;return(state.seed-1)/2147483646;}
  function visualRandom(){state.fxSeed=state.fxSeed*16807%2147483647;return(state.fxSeed-1)/2147483646;}
  function loadImage(path){if(!path)return Promise.resolve(null);return new Promise(resolve=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>resolve(null);image.src=path;});}
  Promise.all([loadImage(cfg.CAT_RUN),loadImage(cfg.CAT_STILL)]).then(images=>{if(alive){[atlas,still]=images;assetsReady=Boolean(atlas||still);canvas.dataset.ready=String(assetsReady);}});
  Promise.all(['ROOM','BOWL','BOX','STOOL','FISH_TREAT','CACTUS','TREE'].map(key=>loadImage(cfg[key]))).then(images=>{
    if(!alive)return;
    [roomArt,props.bowl,props.box,props.stool,treatArt,props.cactus,props.tree]=images;
    canvas.dataset.sceneAssets=String(images.filter(Boolean).length);
  });
  Promise.all(['CUSHION','BASKET','HURDLE','PLANTER','LOG','YARN'].map(key=>loadImage(cfg[key]))).then(images=>{if(alive)[props.cushion,props.basket,props.hurdle,props.planter,props.log,props.yarn]=images;});
  function resize(){
    const rect=canvas.getBoundingClientRect(),oldFloor=floorY;
    width=390;height=390*Math.max(1,rect.height)/Math.max(1,rect.width);floorY=Math.round(height*.75/2)*2;
    dpr=PIXEL?.5:Math.min(1.5,window.devicePixelRatio||1);canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
    state.y=state.y?state.y+floorY-oldFloor:floorY;
  }
  resize();let observer;
  try{observer=new ResizeObserver(resize);observer.observe(canvas);}catch(_){window.addEventListener('resize',resize);}
  function emit(x,y,color,count=8){
    for(let i=0;i<count;i++)state.particles.push({x,y,vx:(visualRandom()-.5)*100,vy:-30-visualRandom()*65,life:.25+visualRandom()*.25,color,size:1.2+visualRandom()*1.6});
    if(state.particles.length>70)state.particles.splice(0,state.particles.length-70);
  }
  function emitPickup(x,y){
    state.eatPulse=.22;
    const colors=PICKUP_FX.kind==='carrot'?['#efa258','#f7ce81','#82a45a']:['#e6b65c','#fff2c6','#bc8850'];
    const count=reduced?4:10;
    const bits=Array.from({length:count},(_,i)=>{const a=i/count*Math.PI*2+visualRandom()*.35;return{vx:Math.cos(a)*(30+visualRandom()*34),vy:Math.sin(a)*(26+visualRandom()*26)-26,size:i%3===0?4:2.3,color:colors[i%3],angle:visualRandom()*Math.PI};});
    state.pickupBursts.push({x,y,age:0,bits});
    if(state.pickupBursts.length>6)state.pickupBursts.shift();
  }
  function drawPickupFeedback(camera){
    for(const b of state.pickupBursts){
      const age=b.age,fade=Math.max(0,1-age/.68),x=b.x-camera,y=b.y;
      ctx.save();ctx.lineCap='round';
      // A short intake motion connects the collectible with the pet's mouth.
      if(age<.16&&treatArt&&!PICKUP_FX.pixel){
        const u=1-Math.pow(1-age/.16,3),size=22*(1-u);
        ctx.globalAlpha=1-u*.7;ctx.drawImage(treatArt,x+(state.x+29-camera-x)*u-size/2,y+(state.y-42-y)*u-size/2,size,size);
      }
      if(age<.28&&!reduced){
        const u=age/.28;ctx.globalAlpha=(1-u)*.7;ctx.strokeStyle='#fff3cd';ctx.lineWidth=2.1*(1-u)+.4;ctx.beginPath();
        if(PICKUP_FX.pixel){const r=Math.round((8+u*16)/2)*2;ctx.rect(Math.round(x/2)*2-r,Math.round(y/2)*2-r,r*2,r*2);}else ctx.arc(x,y,7+u*21,0,Math.PI*2);
        ctx.stroke();
      }
      for(let i=0;i<b.bits.length;i++){
        const p=b.bits[i],px=x+p.vx*age,py=y+p.vy*age+48*age*age,size=p.size*(.65+.35*fade);
        ctx.globalAlpha=fade;ctx.fillStyle=p.color;
        if(PICKUP_FX.pixel){ctx.fillRect(Math.round(px/2)*2,Math.round(py/2)*2,Math.max(2,Math.round(size/2)*2),Math.max(2,Math.round(size/2)*2));continue;}
        ctx.save();ctx.translate(px,py);ctx.rotate(p.angle+age*2);
        if(i%3===0){ctx.beginPath();for(let k=0;k<8;k++){const a=k*Math.PI/4,r=k%2?size*.26:size;const sx=Math.cos(a)*r,sy=Math.sin(a)*r;if(k)ctx.lineTo(sx,sy);else ctx.moveTo(sx,sy);}ctx.closePath();ctx.fill();}
        else{ctx.beginPath();ctx.ellipse(0,0,size,size*.65,0,0,Math.PI*2);ctx.fill();}ctx.restore();
      }
      const rise=reduced?0:30*(1-Math.pow(1-Math.min(1,age/.68),2)),pop=reduced?1:1+.18*Math.sin(Math.min(1,age/.12)*Math.PI);
      const labelX=Math.max(28,Math.min(width-30,x)),labelY=Math.max(92,y-22-rise);
      ctx.translate(PICKUP_FX.pixel?Math.round(labelX/2)*2:labelX,PICKUP_FX.pixel?Math.round(labelY/2)*2:labelY);ctx.scale(pop,pop);ctx.globalAlpha=Math.min(1,fade*2.5);ctx.font='700 19px '+(PICKUP_FX.pixel?'Pixel':'Poppins')+', sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineJoin='round';ctx.strokeStyle='#fffaf0';ctx.lineWidth=3.5;ctx.strokeText('+1',0,0);ctx.fillStyle=PICKUP_FX.kind==='carrot'?'#8c512a':'#86602d';ctx.fillText('+1',0,0);ctx.restore();
    }
  }

  function addObstacle(kind,x,w,h,base=0,levels=1){state.objects.push({kind,x,w,h,base,levels,parts:solidParts(kind,w,h),passed:false});}
  function emitPotBreak(o){
    const x=o.x+o.w/2,y=floor()-(o.base||0)-o.h*.48;
    for(let i=0;i<12;i++)state.particles.push({kind:'terracotta',x:x+(visualRandom()-.5)*o.w*.8,y:y+(visualRandom()-.5)*o.h*.7,vx:(visualRandom()-.5)*220,vy:-65-visualRandom()*150,life:.45+visualRandom()*.25,color:['#b36b4d','#db9970','#8e503d'][i%3],size:3+visualRandom()*4,angle:visualRandom()*Math.PI*2,spin:(visualRandom()-.5)*18});
    emit(x,y,'#d2b09b',9);Sfx.play('break');
  }
  function addFish(x,elevation){state.objects.push({kind:'fish',x,elevation,collected:false});}



  function ensureWorld(){
    while(state.nextPattern<state.x+1400){
      const x=state.nextPattern,index=state.pattern++;
      const pattern=reachableCoursePath(coursePattern(nextCoursePattern(state,random,COURSE_THEME,index),x,Number(cfg.JUMP_POWER)),cfg,index===0);
      for(const o of pattern.obstacles)addObstacle(o.kind,o.x,o.w,o.h,o.base,o.levels);
      for(const p of pattern.pickups)addFish(p.x,p.elevation);
      const predictedSpeed=Math.min(Number(cfg.MAX_SPEED),Math.sqrt(Number(cfg.START_SPEED)**2+2*Number(cfg.SPEED_RAMP)*Math.max(0,x-80)));
      const recovery=Math.max(340+random()*90,predictedSpeed*(pattern.complex?1.7:1.4));
      // A flat run-out between combinations: enough room to land before another jump.
      if(pattern.kind!=='rest'){
        const groundStart=Math.max(x+pattern.span+recovery*.45,pattern.landingX+70);
        addFish(groundStart,31);addFish(groundStart+66,31);
        state.nextPattern=Math.max(x+pattern.span+recovery,groundStart+66+Math.max(210,predictedSpeed*.7));
      }else state.nextPattern+=pattern.span+recovery;
    }
    state.objects=state.objects.filter(object=>object.x+(object.w||0)>state.x-220&&!object.collected);
  }
  ensureWorld();
  function syncUi(){onUi({phase:state.phase,score:state.score,distance:Math.max(0,Math.floor((state.x-80)/10)),ready:assetsReady});}
  function finish(kind){
    if(state.phase!=='running')return;
    state.phase='over';state.impact=kind;state.jumpHeld=false;state.buffer=0;state.frame=5;
    emit(state.x+18,state.y-24,'#e6bd69',14);Sfx.play('lose');syncUi();
  }
  function jump(){
    state.vy=-Number(cfg.JUMP_POWER);state.grounded=false;state.coyote=0;state.buffer=0;state.holdTime=0;state.landing=0;state.jumps++;
    emit(state.x-8,state.y-3,'#d6bd94',5);Sfx.play('jump');
  }
  function press(){
    if(!active.current||!assetsReady||state.phase==='over')return;
    Sfx.unlock();if(state.phase==='ready'){state.phase='running';state.speed=Number(cfg.START_SPEED);}
    state.jumpHeld=true;state.buffer=.13;
    if(state.coyote>0||state.grounded)jump();
    syncUi();
  }
  function release(){state.jumpHeld=false;}
  function reset(){Sfx.stop();state=freshRun(Number(cfg.START_SPEED));state.y=floor();ensureWorld();accumulator=0;syncUi();}



  function step(dt){
    if(state.phase!=='running')return;
    state.elapsed+=dt;state.speed=Math.min(Number(cfg.MAX_SPEED),Number(cfg.START_SPEED)+state.elapsed*Number(cfg.SPEED_RAMP));
    state.buffer=Math.max(0,state.buffer-dt);state.coyote=state.grounded?.09:Math.max(0,state.coyote-dt);
    if(state.buffer>0&&state.coyote>0)jump();
    ensureWorld();
    const move=advanceParkourBody(state,state.objects,cfg,dt,floor());
    for(const o of move.broken)emitPotBreak(o);
    if(move.landingSpeed>270){emit(state.x,state.y,'#d8c29b',7);Sfx.play('land');if(move.onPlatform)state.platforms++;}
    for(const o of state.objects){
      if(o.kind==='fish'){
        const y=floor()-o.elevation+Math.sin(state.elapsed*3+o.x*.03)*2;
        if(!o.collected&&Math.abs(state.x-o.x)<27&&Math.abs(state.y-27-y)<31){o.collected=true;state.score++;emitPickup(o.x,y);Sfx.play('fish');}
      }else if(!o.passed&&state.x-18>o.x+o.w){o.passed=true;state.cleared++;}
    }
    if(move.hit)finish(move.hit);
  }
  function fish(x,y,scale=1){
    ctx.save();ctx.translate(x,y);ctx.scale(scale,scale);ctx.imageSmoothingEnabled=!PIXEL;
    if(treatArt)ctx.drawImage(treatArt,-13,-7.5,26,15);
    else{
      const glaze=ctx.createLinearGradient(0,-6,0,6);glaze.addColorStop(0,'#d9b37a');glaze.addColorStop(1,'#aa7745');ctx.fillStyle=glaze;
      ctx.beginPath();ctx.ellipse(-2,0,9,5.5,0,0,Math.PI*2);ctx.fill();
      ctx.beginPath();ctx.moveTo(5,0);ctx.quadraticCurveTo(10,-5,12,-5);ctx.quadraticCurveTo(10,0,12,5);ctx.quadraticCurveTo(10,5,5,0);ctx.fill();
      ctx.fillStyle='#735331';ctx.beginPath();ctx.arc(-6,-1,1,0,Math.PI*2);ctx.fill();
    }
    ctx.restore();
  }

  function pickup(x,y,scale=1){
    if(COLLECTIBLE==='fish'){fish(x,y,scale);return;}
    ctx.save();ctx.translate(PIXEL?Math.round(x/2)*2:x,PIXEL?Math.round(y/2)*2:y);ctx.scale(scale*1.3,scale*1.3);
    if(COLLECTIBLE==='biscuit'&&treatArt&&!PIXEL){ctx.drawImage(treatArt,-14,-9,28,18);}
    else if(COLLECTIBLE==='biscuit'){
      const outline=[[-14,-8],[-8,-8],[-6,-6],[-6,-3],[6,-3],[6,-6],[8,-8],[14,-8],[16,-6],[16,-2],[14,0],[16,2],[16,6],[14,8],[8,8],[6,6],[6,3],[-6,3],[-6,6],[-8,8],[-14,8],[-16,6],[-16,2],[-14,0],[-16,-2],[-16,-6]];
      ctx.fillStyle='#efd09b';ctx.strokeStyle='#69462e';ctx.lineWidth=2;ctx.lineJoin='miter';ctx.beginPath();outline.forEach(([a,b],i)=>i?ctx.lineTo(a,b):ctx.moveTo(a,b));ctx.closePath();ctx.fill();ctx.stroke();ctx.fillStyle='#c39258';ctx.fillRect(-4,-1,8,2);
    }else{
      ctx.rotate(-.45);ctx.fillStyle='#d87535';ctx.beginPath();ctx.moveTo(-5,-6);ctx.quadraticCurveTo(-11,2,-1,14);ctx.quadraticCurveTo(9,2,5,-6);ctx.closePath();ctx.fill();
      ctx.fillStyle='#efad54';ctx.beginPath();ctx.moveTo(-3,-4);ctx.quadraticCurveTo(-4,4,-1,11);ctx.lineTo(0,-4);ctx.fill();
      ctx.strokeStyle='#507c46';ctx.lineCap='round';ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(0,-6);ctx.lineTo(-4,-12);ctx.moveTo(0,-6);ctx.lineTo(2,-14);ctx.moveTo(0,-6);ctx.lineTo(7,-11);ctx.stroke();
    }ctx.restore();
  }

  function roomFallback(camera){
    const wall=ctx.createLinearGradient(0,0,0,floor());wall.addColorStop(0,'#fbf9f3');wall.addColorStop(1,'#e9e1d2');ctx.fillStyle=wall;ctx.fillRect(0,0,width,height);
    ctx.fillStyle='#f0eade';ctx.fillRect(0,floor()-104,width,104);ctx.fillStyle='#d6ccbb';ctx.fillRect(0,floor()-105,width,1);
    const wood=ctx.createLinearGradient(0,floor(),0,height);wood.addColorStop(0,'#c5a17a');wood.addColorStop(1,'#a47c54');ctx.fillStyle=wood;ctx.fillRect(0,floor(),width,height-floor());
    ctx.strokeStyle='#72573525';ctx.lineWidth=1;
    for(let y=floor()+42;y<height;y+=42){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(width,y);ctx.stroke();}
    for(let x=-(camera%110);x<width;x+=110){ctx.beginPath();ctx.moveTo(x,floor());ctx.lineTo(x,height);ctx.stroke();}
  }
  function room(camera){
    if(!roomArt){roomFallback(camera);return;}
    const split=Math.round(roomArt.height*Number(cfg.SCENE_SPLIT));
    const tileWidth=roomArt.width*floor()/split;
    const groundHeight=height-floor(),groundSourceHeight=roomArt.height-split;
    ctx.imageSmoothingEnabled=!PIXEL;
    // Alternate the panorama direction so each join shares the exact same image edge.
    // Both wall and floor remain attached to the same world camera as the obstacles.
    const firstTile=Math.floor(camera/tileWidth);
    for(let tile=firstTile,x=firstTile*tileWidth-camera;x<width;tile++,x+=tileWidth){
      const mirrored=tile%2!==0;
      ctx.save();ctx.translate(mirrored?x+tileWidth:x,0);ctx.scale(mirrored?-1:1,1);
      // A half-pixel bleed prevents fine raster gaps at fractional camera positions.
      ctx.drawImage(roomArt,0,0,roomArt.width,split,-.5,0,tileWidth+1,floor());
      ctx.drawImage(roomArt,0,split,roomArt.width,groundSourceHeight,-.5,floor(),tileWidth+1,groundHeight);
      ctx.restore();
    }
  }
  function roundedPath(x,y,w,h,r){ctx.beginPath();ctx.moveTo(x+r,y);ctx.lineTo(x+w-r,y);ctx.quadraticCurveTo(x+w,y,x+w,y+r);ctx.lineTo(x+w,y+h-r);ctx.quadraticCurveTo(x+w,y+h,x+w-r,y+h);ctx.lineTo(x+r,y+h);ctx.quadraticCurveTo(x,y+h,x,y+h-r);ctx.lineTo(x,y+r);ctx.quadraticCurveTo(x,y,x+r,y);ctx.closePath();}


  function puddle(o,camera){
    const x=o.x-camera,y=floor(),w=o.w;
    ctx.save();
    if(PIXEL){
      ctx.fillStyle='#518fa7';ctx.fillRect(Math.round(x/2)*2,y-4,w,6);ctx.fillStyle='#9ed8df';ctx.fillRect(Math.round((x+8)/2)*2,y-4,w-24,2);
    }else{
      const wet=ctx.createLinearGradient(0,y-7,0,y+2);wet.addColorStop(0,'#6d9eaa80');wet.addColorStop(.5,'#8fb7bdc9');wet.addColorStop(1,'#729aa692');
      ctx.fillStyle=wet;ctx.beginPath();ctx.ellipse(x+w*.5,y-1,w*.5,4,0,0,Math.PI*2);ctx.fill();
      ctx.strokeStyle='#dce9e7c9';ctx.lineWidth=1;ctx.beginPath();ctx.ellipse(x+w*.53,y-2,w*.32,1.8,0,Math.PI*.15,Math.PI*.9);ctx.stroke();
    }ctx.restore();
  }

  function pixelObstacle(o,camera){
    const x=Math.round((o.x-camera)/2)*2,y=Math.round((floor()-(o.base||0))/2)*2;
    const rect=(dx,dy,w,h,color)=>{ctx.fillStyle=color;ctx.fillRect(x+Math.round(dx/2)*2,y+Math.round(dy/2)*2,Math.round(w/2)*2,Math.round(h/2)*2);};
    const crate=(dy,h)=>{rect(0,-dy-h,o.w,h,'#694638');rect(3,-dy-h+3,o.w-6,h-6,'#c88655');rect(o.w*.43,-dy-h+3,8,h-6,'#f1c581');rect(5,-dy-8,o.w-10,3,'#985c40');};

    if(o.kind==='table'){
      rect(o.w*.08,-o.h+6,8,o.h-6,'#634439');rect(o.w*.84,-o.h+6,8,o.h-6,'#634439');
      rect(o.w*.08+2,-o.h+10,2,o.h-12,'#bc8958');rect(o.w*.84+2,-o.h+10,2,o.h-12,'#bc8958');
      rect(o.w*.08,-18,o.w*.84,4,'#956744');
      rect(0,-o.h,o.w,8,'#694638');rect(2,-o.h+2,o.w-4,3,'#d8ad75');rect(4,-o.h+6,o.w-8,2,'#a47148');
      rect(o.w*.22,-o.h+2,o.w*.12,1,'#efd19a');rect(o.w*.62,-o.h+2,o.w*.2,1,'#bc8958');return;
    }
    if(o.kind==='chair'){
      // Muted backrest sits behind the dog; the bright seat is the landing top.
      rect(o.w*.1,-o.h-34,6,40,'#50776d');rect(o.w*.8,-o.h-34,6,40,'#50776d');
      rect(o.w*.1,-o.h-34,o.w*.82,10,'#42695e');rect(o.w*.1+2,-o.h-32,o.w*.82-4,4,'#91b69c');
      for(const q of[.3,.5,.7])rect(o.w*q,-o.h-24,4,23,'#6e9c86');
      rect(o.w*.12,-o.h+6,6,o.h-6,'#634439');rect(o.w*.76,-o.h+6,6,o.h-6,'#634439');
      rect(o.w*.12+2,-o.h+10,2,o.h-12,'#b98a60');rect(o.w*.76+2,-o.h+10,2,o.h-12,'#b98a60');
      rect(0,-o.h,o.w,8,'#694638');rect(2,-o.h+2,o.w-4,3,'#d9af79');rect(4,-o.h+6,o.w-8,2,'#a47148');return;
    }
    if(o.kind==='cushion'){
      rect(0,-o.h,o.w,o.h,'#3f675c');rect(3,-o.h+3,o.w-6,o.h-6,'#8eaf82');rect(5,-o.h+5,o.w-10,3,'#c5d2a1');return;
    }
    if(o.kind==='basket'){
      rect(0,-o.h,o.w,o.h,'#765036');rect(3,-o.h+3,o.w-6,o.h-5,'#c59962');
      for(let y0=8;y0<o.h-3;y0+=8){rect(4,-o.h+y0,o.w-8,2,'#a37248');}
      for(let x0=10;x0<o.w-4;x0+=12){rect(x0,-o.h+5,2,o.h-10,'#e2ba7c');}return;
    }
    if(o.kind==='hurdle'){
      rect(0,-o.h,o.w*.12,o.h,'#3f6571');rect(o.w*.88,-o.h,o.w*.12,o.h,'#3f6571');rect(o.w*.1,-o.h*.84,o.w*.8,o.h*.17,'#74a4ac');rect(o.w*.12,-o.h*.84+2,o.w*.76,2,'#c7d6bd');return;
    }
    if(o.kind==='planter'){
      rect(o.w*.13,-o.h*.78,o.w*.74,o.h*.78,'#ae6348');rect(0,-o.h,o.w,o.h*.22,'#e0a175');rect(4,-o.h+2,o.w-8,3,'#874a38');rect(o.w*.17,-o.h*.68,3,o.h*.58,'#df976c');return;
    }
    if(o.kind==='log'){
      rect(0,-o.h+4,o.w,o.h-4,'#79553a');rect(4,-o.h,o.w-8,o.h-5,'#b39260');rect(6,-o.h+4,o.w-12,3,'#d8bb80');rect(5,-10,o.w-10,3,'#5b4431');return;
    }
    if(o.kind==='yarn'){
      rect(4,-o.h+4,o.w-8,o.h-8,'#7d5579');rect(0,-o.h*.7,o.w,o.h*.4,'#7d5579');rect(o.w*.3,-o.h,o.w*.4,o.h,'#7d5579');
      for(let i=0;i<3;i++)rect(7+i*8,-o.h+7,3,o.h-14,'#bf91ac');return;
    }
    if(o.kind==='cactus'){
      rect(o.w*.39,-o.h*.88,o.w*.26,o.h*.63,'#315f4b');rect(o.w*.48,-o.h*.83,4,o.h*.55,'#79a96c');
      rect(o.w*.1,-o.h*.68,7,o.h*.26,'#315f4b');rect(o.w*.13,-o.h*.46,o.w*.31,7,'#315f4b');rect(o.w*.65,-o.h*.61,8,o.h*.23,'#315f4b');rect(o.w*.62,-o.h*.4,o.w*.25,7,'#315f4b');
      rect(2,-o.h*.27,o.w-4,o.h*.27,'#8d4b3c');rect(5,-o.h*.23,o.w-10,o.h*.2,'#c66f4e');rect(0,-o.h*.3,o.w,7,'#e49a62');
    }else if(o.kind==='stack'){for(let l=0;l<o.levels;l++)crate(l*44,44);}
    else if(o.kind==='box')crate(0,o.h);
    else{for(const part of o.parts||[]){rect(part.left,-part.top,part.width,part.height,'#67483d');rect(part.left+2,-part.top+2,Math.max(2,part.width-4),Math.max(2,part.height-4),'#c9a474');}}
  }

  function obstacle(o,camera){
    if(o.broken)return;
    if(o.kind==='puddle'){puddle(o,camera);return;}
    if(!props[o.kind]&&['cushion','basket','hurdle','planter','log','yarn'].includes(o.kind)){pixelObstacle(o,camera);return;}
    if(PIXEL){pixelObstacle(o,camera);return;}
    if(o.broken)return;
    const x=o.x-camera,y=floor()-(o.base||0);
    if(o.kind==='stack'&&props.box){
      ctx.fillStyle='#5f4c3424';ctx.beginPath();ctx.ellipse(x+o.w/2,y+1,o.w*.43,2.5,0,0,Math.PI*2);ctx.fill();
      for(let level=0;level<o.levels;level++)ctx.drawImage(props.box,x,y-(level+1)*44,o.w,44);
      return;
    }
    const image=props[o.kind];
    if(image){
      ctx.fillStyle='#5f4c3424';ctx.beginPath();ctx.ellipse(x+o.w/2,y+1,o.w*.43,2.5,0,0,Math.PI*2);ctx.fill();
      ctx.imageSmoothingEnabled=!PIXEL;ctx.drawImage(image,x,y-o.h,o.w,o.h);
      return;
    }
    const shade=ctx.createLinearGradient(x,y-o.h,x+o.w,y);shade.addColorStop(0,o.kind==='bowl'?'#bed2d9':'#d5b389');shade.addColorStop(1,o.kind==='bowl'?'#7899a9':'#a47e54');ctx.fillStyle=shade;
    if(o.kind==='bowl'){
      roundedPath(x,y-o.h,o.w,o.h,6);ctx.fill();ctx.fillStyle='#e4e8df';ctx.beginPath();ctx.ellipse(x+o.w/2,y-o.h+4,o.w/2-1,4,0,0,Math.PI*2);ctx.fill();ctx.fillStyle='#abcbd2';ctx.beginPath();ctx.ellipse(x+o.w/2,y-o.h+4,o.w/2-4,2.3,0,0,Math.PI*2);ctx.fill();
    }else if(o.kind==='box'||o.kind==='stack'){
      roundedPath(x,y-o.h,o.w,o.h,2.5);ctx.fill();ctx.fillStyle='#e4d0a9';ctx.fillRect(x+o.w*.44,y-o.h,o.w*.12,o.h);
    }else if(o.kind==='cactus'){
      ctx.strokeStyle='#426b47';ctx.lineWidth=8;ctx.lineCap='round';
      ctx.beginPath();ctx.moveTo(x+o.w*.5,y-o.h*.30);ctx.lineTo(x+o.w*.5,y-o.h*.88);ctx.moveTo(x+o.w*.5,y-o.h*.56);ctx.lineTo(x+o.w*.22,y-o.h*.56);ctx.lineTo(x+o.w*.22,y-o.h*.72);ctx.moveTo(x+o.w*.5,y-o.h*.46);ctx.lineTo(x+o.w*.77,y-o.h*.46);ctx.lineTo(x+o.w*.77,y-o.h*.64);ctx.stroke();
      ctx.fillStyle='#af7551';ctx.beginPath();ctx.moveTo(x+5,y-o.h*.32);ctx.lineTo(x+o.w-5,y-o.h*.32);ctx.lineTo(x+o.w-9,y);ctx.lineTo(x+9,y);ctx.closePath();ctx.fill();
    }else if(o.kind==='tree'||o.kind==='tunnel'){
      for(const part of o.parts){roundedPath(x+part.left,y-part.top,part.width,part.height,2);ctx.fill();}
    }else if(o.kind==='stool'){
      roundedPath(x+7,y-o.h+6,7,o.h-6,2);ctx.fill();roundedPath(x+o.w-14,y-o.h+6,7,o.h-6,2);ctx.fill();roundedPath(x,y-o.h,o.w,9,3);ctx.fill();ctx.fillRect(x+12,y-24,o.w-24,4);
    }
  }
  function cat(frame,camera,now){
    const x=state.x-camera,y=state.y,air=Math.max(0,floor()-state.y);
    ctx.fillStyle='#6c60402c';ctx.beginPath();ctx.ellipse(x,floor()+3,Math.max(15,28-air*.07),4,0,0,Math.PI*2);ctx.fill();
    ctx.save();ctx.translate(x,y);
    const gait=(state.phase==='ready'?now*.001:state.elapsed)*PET_MOTION.stride;
    if(state.phase==='running'){const settle=Math.max(0,state.landing)/.13;const load=Math.sin(Math.min(1,settle)*Math.PI)*PET_MOTION.squash;if(state.grounded){ctx.translate(0,-Math.max(0,Math.sin(gait*Math.PI/2))*PET_MOTION.bob);ctx.scale(1+load*.7,1-load);}else ctx.rotate(Math.max(-1,Math.min(1,state.vy/500))*PET_MOTION.lean);}
    if(state.eatPulse>0&&!reduced){const pop=Math.sin(state.eatPulse/.22*Math.PI)*.035;ctx.scale(1+pop,1-pop*.6);}
    if(state.phase==='over')ctx.rotate(-.14);
    // Preserve the natural fur and smooth subpixel jump motion.
    ctx.imageSmoothingEnabled=!PIXEL;
    if(atlas){const sw=atlas.width/3,sh=atlas.height/2;ctx.drawImage(atlas,(frame%3)*sw,Math.floor(frame/3)*sh,sw,sh,-53,-83,106,106);}
    else if(still){const h=76;ctx.drawImage(still,-h*still.width/still.height/2,-h,h*still.width/still.height,h);}
    else {ctx.fillStyle='#786b50';ctx.font='15px Poppins, system-ui';ctx.textAlign='center';ctx.fillText('Loading pet…',0,-30);}
    ctx.restore();
  }
  function render(now){
    const camera=state.x-80;ctx.setTransform(canvas.width/width,0,0,canvas.height/height,0,0);ctx.imageSmoothingEnabled=!PIXEL;
    room(camera);
    for(const o of state.objects){const x=o.x-camera;if(x+(o.w||0)<-90||x>width+100||o.collected)continue;if(o.kind==='fish')pickup(x,floor()-o.elevation+(reduced?0:Math.sin((state.phase==='ready'?now*.001:state.elapsed)*3+o.x*.03)*2));else obstacle(o,camera);}
    for(const p of state.particles){
      if(p.kind==='terracotta'){
        ctx.save();ctx.translate(p.x-camera,p.y);ctx.rotate(p.angle);ctx.globalAlpha=Math.min(1,p.life/.16);ctx.fillStyle=p.color;
        ctx.beginPath();ctx.moveTo(-p.size,-p.size*.55);ctx.lineTo(p.size*.75,-p.size*.85);ctx.lineTo(p.size*.4,p.size);ctx.lineTo(-p.size*.7,p.size*.35);ctx.closePath();ctx.fill();ctx.restore();continue;
      }
      const fade=Math.max(0,p.life/.5);ctx.fillStyle=p.color;ctx.globalAlpha=fade*.16;ctx.beginPath();ctx.arc(p.x-camera,p.y,p.size*1.8,0,Math.PI*2);ctx.fill();
      ctx.globalAlpha=fade*.40;ctx.beginPath();ctx.arc(p.x-camera,p.y,p.size*.65,0,Math.PI*2);ctx.fill();
    }ctx.globalAlpha=1;
    const stride=state.phase==='ready'?3:PET_MOTION.stride*state.speed/Number(cfg.START_SPEED);
    state.frame=state.phase==='over'?5:state.grounded?(state.landing>0?5:Math.floor((state.phase==='ready'?now*.001:state.elapsed)*stride)%4):4;
    cat(state.frame,camera,now);
    drawPickupFeedback(camera);
  }
  function frame(now){
    raf=requestAnimationFrame(frame);
    if(document.hidden){last=0;return;}
    const dt=Math.min(.05,Math.max(0,(now-(last||now-16))/1000));last=now;
    if(active.current){
      state.eatPulse=Math.max(0,state.eatPulse-dt);
      for(let i=state.pickupBursts.length-1;i>=0;i--){state.pickupBursts[i].age+=dt;if(state.pickupBursts[i].age>.68)state.pickupBursts.splice(i,1);}
      accumulator+=dt;while(accumulator>=1/120){step(1/120);accumulator-=1/120;}
      for(let i=state.particles.length-1;i>=0;i--){const p=state.particles[i];p.life-=dt;p.x+=p.vx*dt;p.y+=p.vy*dt;p.vy+=(p.kind==='terracotta'?900:160)*dt;if(p.kind==='terracotta')p.angle+=p.spin*dt;if(p.life<=0)state.particles.splice(i,1);}
    }else accumulator=0;
    render(now);
    if(now-lastUi>80){lastUi=now;canvas.dataset.phase=state.phase;canvas.dataset.distance=String(Math.floor((state.x-80)/10));canvas.dataset.score=String(state.score);canvas.dataset.pickupBursts=String(state.pickupBursts.length);canvas.dataset.jumps=String(state.jumps);canvas.dataset.cleared=String(state.cleared);canvas.dataset.platforms=String(state.platforms);canvas.dataset.course=COURSE_THEME;canvas.dataset.nextObstacle=state.objects.find(o=>o.kind!=='fish'&&o.x+(o.w||0)>state.x)?.kind||'';canvas.dataset.catFrame=String(state.frame);canvas.dataset.playerY=state.y.toFixed(2);canvas.dataset.grounded=String(state.grounded);canvas.dataset.impact=state.impact;syncUi();}
  }
  raf=requestAnimationFrame(frame);
  return {press,release,reset,dispose(){alive=false;cancelAnimationFrame(raf);observer?.disconnect();window.removeEventListener('resize',resize);}};
}


function PickupIcon({src}){
 if(COLLECTIBLE==='carrot')return <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M12 11Q4 15 10 29Q26 20 22 13Z" fill="#df873e"/><path d="m17 13-3-9m3 9 6-10m-6 10 11-4" fill="none" stroke="#5d8549" strokeWidth="3" strokeLinecap="round"/></svg>;
 if(PIXEL)return <svg viewBox="0 0 28 18" aria-hidden="true" shapeRendering="crispEdges"><path fill="#75472c" d="M2 2h7v3h10V2h7v14h-7v-3H9v3H2z"/><path fill="#efd09b" d="M4 4h3v3h14V4h3v10h-3v-3H7v3H4z"/></svg>;return <img src={src} alt="" aria-hidden="true"/>;
}

function App(){
  const canvas=useRef(null),engine=useRef(null),pointer=useRef(null),active=useRef(window.parent===window);
  const [cfg,setCfg]=useState(DEFAULTS),[preview,setPreview]=useState(window.parent!==window),[ui,setUi]=useState({phase:'ready',score:0,distance:0,ready:false});
  useEffect(()=>{let alive=true;readConfig().then(value=>{if(alive)setCfg(value);});return()=>{alive=false;};},[]);
  useEffect(()=>{engine.current=createParkour(canvas.current,cfg,active,setUi);return()=>{engine.current?.dispose();engine.current=null;};},[cfg]);
  useEffect(()=>{
    const cancel=()=>{pointer.current=null;engine.current?.release();Sfx.pause();};
    const message=e=>{if(e.source!==parent||e.origin!==location.origin||e.data?.type!=='playable-active')return;active.current=e.data.active===true;setPreview(!active.current);if(!active.current)cancel();};
    const hidden=()=>{if(document.hidden)cancel();};
    const down=e=>{if(active.current&&!e.repeat&&['Space','ArrowUp','KeyW'].includes(e.code)){e.preventDefault();engine.current?.press();}};
    const up=e=>{if(['Space','ArrowUp','KeyW'].includes(e.code)){e.preventDefault();engine.current?.release();}};
    window.addEventListener('message',message);window.addEventListener('blur',cancel);document.addEventListener('visibilitychange',hidden);window.addEventListener('keydown',down);window.addEventListener('keyup',up);
    return()=>{window.removeEventListener('message',message);window.removeEventListener('blur',cancel);document.removeEventListener('visibilitychange',hidden);window.removeEventListener('keydown',down);window.removeEventListener('keyup',up);Sfx.dispose();};
  },[]);
  const down=e=>{if(!active.current||e.isPrimary===false||e.button>0||pointer.current!==null)return;pointer.current=e.pointerId;try{e.currentTarget.setPointerCapture(e.pointerId);}catch(_){}engine.current?.press();};
  const up=e=>{if(pointer.current!==e.pointerId)return;pointer.current=null;engine.current?.release();};
  return <main className="parkour" data-preview={preview}><style>{STYLE}</style>
    <canvas ref={canvas} role="img" aria-label={`${SUBJECT} side-view parkour`} onPointerDown={down} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}/>
    {!preview&&ui.phase!=='over'&&<div className="hud"><span className="fish-count" aria-label={`${ui.score} ${COLLECTIBLE} collected`}><PickupIcon src={cfg.FISH_TREAT}/><span>{ui.score}</span></span><span aria-label={`${ui.distance} metres`}>{ui.distance}<small>m</small></span></div>}
    {ui.phase==='ready'&&<p className="guide">{cfg.GUIDE}</p>}
    {!preview&&ui.phase==='over'&&<div className="result"><section><p className="result-score" role="status" aria-label={`${ui.score} ${COLLECTIBLE} collected`}><PickupIcon src={cfg.FISH_TREAT}/><span>{ui.score}</span></p><button onClick={()=>{pointer.current=null;engine.current?.reset();}}>{cfg.REPLAY}</button></section></div>}
  </main>;
}
const STYLE=`
@font-face{font-family:Pixel;src:url('./assets/Silkscreen-Regular.ttf') format('truetype');font-display:swap}

@font-face{font-family:Poppins;src:url('./assets/Poppins-Regular.woff2') format('woff2');font-weight:400;font-display:swap}
@font-face{font-family:Poppins;src:url('./assets/Poppins-Bold.woff2') format('woff2');font-weight:700;font-display:swap}
html,body,#root{margin:0;width:100%;height:100%;overflow:hidden;background:#f8f5ee}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
.parkour{position:relative;width:100%;height:100%;overflow:hidden;touch-action:none;user-select:none;-webkit-user-select:none;color:#514b3f;font-family:Pixel,monospace;-webkit-font-smoothing:antialiased}
.parkour canvas{display:block;width:100%;height:100%;touch-action:none;image-rendering:pixelated}
.hud{position:absolute;left:30px;right:30px;top:30px;display:flex;align-items:flex-start;justify-content:space-between;gap:20px;font-size:28px;font-weight:700;font-variant-numeric:tabular-nums;line-height:1.25;pointer-events:none;text-shadow:0 1px 5px #fffdf2c9}
.hud{color:#353a31;text-shadow:0 1px 2px #fffdf5,0 0 7px #fffaf0,1px 0 #fffdf5,-1px 0 #fffdf5}.hud small{font-size:16px;font-weight:400;margin-left:4px}
.fish-count{display:flex;flex-direction:column;align-items:center;gap:4px}
.fish-count img,.fish-count svg{width:26px;height:18px;object-fit:contain;flex:none}
.guide{position:absolute;left:30px;right:30px;top:31%;margin:0;text-align:center;line-height:1.45;font-size:16px;font-weight:400;pointer-events:none;animation:breathe 2.4s ease-in-out infinite;text-shadow:0 1px 7px #fffaf1d9}
.result{position:absolute;inset:0;display:grid;place-items:center;background:#f8f5eea8;padding:30px;text-align:center}
.result section{width:100%;max-width:300px;padding:30px 24px;background:#fffdf8f0;border:1px solid #ffffffc9;border-radius:4px;box-shadow:0 18px 45px #42301b29}
.result-score{display:flex;flex-direction:column;justify-content:center;align-items:center;gap:10px;margin:0 0 26px;font-size:56px;font-weight:700;line-height:1.2;font-variant-numeric:tabular-nums;color:#514b3f}
.result-score img,.result-score svg{width:48px;height:30px;object-fit:contain;flex:none}
.result button{font:inherit;font-weight:700;font-size:18px;line-height:1.4;cursor:pointer;background:#bd5b43;color:#fff;border:0;border-radius:4px;padding:13px 24px;box-shadow:0 5px 15px #526c7526;touch-action:manipulation}
.result button:active{transform:translateY(1px);box-shadow:0 2px 8px #526c7526}
.result button:focus-visible{outline:3px solid #b5c8cc;outline-offset:4px}
@keyframes breathe{50%{opacity:.7}}
@media(prefers-reduced-motion:reduce){.guide{animation:none}}
@media(max-width:350px){.guide{font-size:16px}.hud{font-size:25px}}
`;
createRoot(document.getElementById('root')).render(<App/>);
