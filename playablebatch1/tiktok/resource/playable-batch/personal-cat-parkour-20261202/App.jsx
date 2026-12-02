import React, {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';

const DEFAULTS = {
  START_SPEED:225, MAX_SPEED:365, SPEED_RAMP:4.2, JUMP_POWER:590,
  GUIDE:'Tap to jump · Hold to go higher', REPLAY:'Run again',
  CAT_RUN:'./assets/cat-run-atlas.webp', CAT_STILL:'./assets/cat-still.webp',
  ROOM:'./assets/room-photographic.webp', BOWL:'./assets/bowl-ceramic.webp', BOX:'./assets/box-kraft.webp', STOOL:'./assets/stool-oak.webp', CACTUS:'./assets/cactus-pot.webp', TREE:'./assets/cat-tree-two-tier.webp', TUNNEL:'./assets/oak-bridge-tunnel.webp', FISH_TREAT:'./assets/fish-treat.webp',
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
    const now=ctx.currentTime,losing=kind==='lose';
    // Failure feedback must not be swallowed by a pickup or landing in the same frame.
    if(!losing&&now-this.last<.075)return;
    const ordinary={jump:[0,340,640,.15],fish:[0,780,1050,.12],land:[0,125,85,.075]}[kind];
    const notes=losing?[[0,330,260,.12],[.11,260,196,.13],[.23,196,90,.24]]:ordinary?[ordinary]:[];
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
    landing:0,objects:[],nextPattern:160,pattern:0,seed:2503,fxSeed:9127,particles:[],impact:'',frame:0};
}
function solidParts(kind,w,h){
  const part=(left,top,width,height,step=false)=>({left,top,width,height,step});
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
  const props={bowl:null,box:null,stool:null,cactus:null,tree:null,tunnel:null};
  try{reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;}catch(_){}
  const floor=()=>floorY;
  function random(){state.seed=state.seed*16807%2147483647;return(state.seed-1)/2147483646;}
  function visualRandom(){state.fxSeed=state.fxSeed*16807%2147483647;return(state.fxSeed-1)/2147483646;}
  function loadImage(path){return new Promise(resolve=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>resolve(null);image.src=path;});}
  Promise.all([loadImage(cfg.CAT_RUN),loadImage(cfg.CAT_STILL)]).then(images=>{if(alive){[atlas,still]=images;assetsReady=Boolean(atlas||still);canvas.dataset.ready=String(assetsReady);}});
  Promise.all(['ROOM','BOWL','BOX','STOOL','FISH_TREAT','CACTUS','TREE','TUNNEL'].map(key=>loadImage(cfg[key]))).then(images=>{
    if(!alive)return;
    [roomArt,props.bowl,props.box,props.stool,treatArt,props.cactus,props.tree,props.tunnel]=images;
    canvas.dataset.sceneAssets=String(images.filter(Boolean).length);
  });
  function resize(){
    const rect=canvas.getBoundingClientRect(),oldFloor=floorY;
    width=390;height=390*Math.max(1,rect.height)/Math.max(1,rect.width);floorY=Math.round(height*.75/2)*2;
    dpr=Math.min(1.5,window.devicePixelRatio||1);canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
    state.y=state.y?state.y+floorY-oldFloor:floorY;
  }
  resize();let observer;
  try{observer=new ResizeObserver(resize);observer.observe(canvas);}catch(_){window.addEventListener('resize',resize);}
  function emit(x,y,color,count=8){
    for(let i=0;i<count;i++)state.particles.push({x,y,vx:(visualRandom()-.5)*100,vy:-30-visualRandom()*65,life:.25+visualRandom()*.25,color,size:1.2+visualRandom()*1.6});
    if(state.particles.length>70)state.particles.splice(0,state.particles.length-70);
  }
  function addObstacle(kind,x,w,h,base=0,levels=1){state.objects.push({kind,x,w,h,base,levels,parts:solidParts(kind,w,h),passed:false});}
  function addFish(x,elevation){state.objects.push({kind:'fish',x,elevation,collected:false});}
  function ensureWorld(){
    while(state.nextPattern<state.x+1400){
      const x=state.nextPattern,index=state.pattern++,first=index===0;
      const kind=['cactus','steps','tree','tunnel','stool','cactus','bowl','tree','steps','tunnel','box'][index%11];
      const fishShift=(Number(cfg.JUMP_POWER)-590)*.7;
      let span=0;
      if(kind==='steps'){
        for(let level=1;level<=3;level++)addObstacle('stack',x+(level-1)*60,64,level*44,0,level);
        [[-38,110],[15,183],[68,206],[120,175],[173,159],[235,124]].forEach(([dx,h])=>addFish(x+dx,h+fishShift));
        span=184;
      }else if(kind==='tree'){
        addObstacle('tree',x,286,164);
        [[-110,100],[-55,172],[0,145],[45,118],[95,203],[148,280],[205,290],[265,234],[325,185],[385,48]].forEach(([dx,h])=>addFish(x+dx,h+fishShift));
        span=286;
      }else if(kind==='tunnel'){
        addObstacle('tunnel',x,360,108);
        addObstacle('cactus',x+162,35,66,108);
        [32,98,170,242,320].forEach(dx=>addFish(x+dx,31));
        span=360;
      }else{
        const h=kind==='cactus'?(index%2?96:88):kind==='box'?44:kind==='stool'?72:18;
        const w=kind==='cactus'?Math.round(h*170/320):kind==='box'?64:kind==='stool'?78:40;
        addObstacle(kind,x,w,h);
        const lift=Math.max(0,Number(cfg.JUMP_POWER)-490)*.7;
        for(let i=0;i<3;i++)addFish(x+8+i*31,(kind==='stool'?112:104)+lift+(i===1?20:0));
        span=w;
      }
      state.nextPattern+=first?345:span+Math.max(300+random()*50,state.speed*1.4);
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
  function cactusTouched(o){
    return bodyTouchesRect(state,{x:o.x+4,y:floor()-(o.base||0)-o.h+4,w:o.w-8,h:o.h-5},true);
  }
  function step(dt){
    if(state.phase!=='running')return;
    state.elapsed+=dt;state.speed=Math.min(Number(cfg.MAX_SPEED),Number(cfg.START_SPEED)+state.elapsed*Number(cfg.SPEED_RAMP));
    state.buffer=Math.max(0,state.buffer-dt);state.coyote=state.grounded?.09:Math.max(0,state.coyote-dt);
    if(state.buffer>0&&state.coyote>0)jump();
    const previousY=state.y;
    state.x+=state.speed*dt;state.holdTime+=dt;
    const gravity=state.vy>=0?2200:state.jumpHeld&&state.holdTime<.20?650:1200;
    state.vy+=gravity*dt;state.y+=state.vy*dt;state.grounded=false;state.landing=Math.max(0,state.landing-dt);
    ensureWorld();
    let landing=floor(),onPlatform=false;
    for(const o of state.objects){
      for(const part of o.parts||[]){
        const left=o.x+part.left,top=floor()-(o.base||0)-part.top;
        if(state.x+18>left&&state.x-18<left+part.width&&state.vy>=0&&previousY<=top+(part.step?18:2)&&state.y>=top&&top<landing){landing=top;onPlatform=true;}
      }
    }
    if(state.y>=landing&&state.vy>=0){
      const fallSpeed=state.vy;state.y=landing;state.vy=0;state.grounded=true;
      if(fallSpeed>270){state.landing=.09;emit(state.x,state.y,'#d8c29b',7);Sfx.play('land');if(onPlatform)state.platforms++;}
    }
    for(const o of state.objects){
      if(o.kind==='fish'){
        const y=floor()-o.elevation+Math.sin(state.elapsed*3+o.x*.03)*2;
        if(!o.collected&&Math.abs(state.x-o.x)<27&&Math.abs(state.y-27-y)<31){o.collected=true;state.score++;emit(o.x,y,'#edbd5e',9);Sfx.play('fish');}
        continue;
      }
      if(!o.passed&&state.x-18>o.x+o.w){o.passed=true;state.cleared++;}
      // Cacti are never platforms: side, top and descending contacts all end the run.
      if(o.kind==='cactus'){if(cactusTouched(o)){finish('cactus');break;}continue;}
      if(o.kind==='bowl'){
        if(bodyTouchesRect(state,{x:o.x+3,y:floor()-o.h+3,w:o.w-6,h:o.h-3})){finish('bowl');break;}
        continue;
      }
      let struck=false;
      for(const part of o.parts||[]){
        if(part.step)continue;
        const rect={x:o.x+part.left,y:floor()-(o.base||0)-part.top,w:part.width,h:part.height};
        if(bodyTouchesRect(state,rect)){struck=true;break;}
      }
      if(struck){finish(o.kind);break;}
    }
  }
  function fish(x,y,scale=1){
    ctx.save();ctx.translate(x,y);ctx.scale(scale,scale);ctx.imageSmoothingEnabled=true;
    if(treatArt)ctx.drawImage(treatArt,-13,-7.5,26,15);
    else{
      const glaze=ctx.createLinearGradient(0,-6,0,6);glaze.addColorStop(0,'#d9b37a');glaze.addColorStop(1,'#aa7745');ctx.fillStyle=glaze;
      ctx.beginPath();ctx.ellipse(-2,0,9,5.5,0,0,Math.PI*2);ctx.fill();
      ctx.beginPath();ctx.moveTo(5,0);ctx.quadraticCurveTo(10,-5,12,-5);ctx.quadraticCurveTo(10,0,12,5);ctx.quadraticCurveTo(10,5,5,0);ctx.fill();
      ctx.fillStyle='#735331';ctx.beginPath();ctx.arc(-6,-1,1,0,Math.PI*2);ctx.fill();
    }
    ctx.restore();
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
    const split=Math.round(roomArt.height*(782/1024));
    const tileWidth=roomArt.width*floor()/split;
    const groundHeight=height-floor(),groundSourceHeight=roomArt.height-split;
    ctx.imageSmoothingEnabled=true;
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
  function obstacle(o,camera){
    const x=o.x-camera,y=floor()-(o.base||0);
    if(o.kind==='stack'&&props.box){
      ctx.fillStyle='#5f4c3424';ctx.beginPath();ctx.ellipse(x+o.w/2,y+1,o.w*.43,2.5,0,0,Math.PI*2);ctx.fill();
      for(let level=0;level<o.levels;level++)ctx.drawImage(props.box,x,y-(level+1)*44,o.w,44);
      return;
    }
    const image=props[o.kind];
    if(image){
      ctx.fillStyle='#5f4c3424';ctx.beginPath();ctx.ellipse(x+o.w/2,y+1,o.w*.43,2.5,0,0,Math.PI*2);ctx.fill();
      ctx.imageSmoothingEnabled=true;ctx.drawImage(image,x,y-o.h,o.w,o.h);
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
    if(state.phase==='over')ctx.rotate(-.14);
    // Preserve the natural fur and smooth subpixel jump motion.
    ctx.imageSmoothingEnabled=true;
    if(atlas){const sw=atlas.width/3,sh=atlas.height/2;ctx.drawImage(atlas,(frame%3)*sw,Math.floor(frame/3)*sh,sw,sh,-53,-83,106,106);}
    else if(still){const h=76;ctx.drawImage(still,-h*still.width/still.height/2,-h,h*still.width/still.height,h);}
    else {ctx.fillStyle='#786b50';ctx.font='15px Poppins, system-ui';ctx.textAlign='center';ctx.fillText('Loading cat…',0,-30);}
    ctx.restore();
  }
  function render(now){
    const camera=state.x-80;ctx.setTransform(canvas.width/width,0,0,canvas.height/height,0,0);ctx.imageSmoothingEnabled=true;
    room(camera);
    for(const o of state.objects){const x=o.x-camera;if(x+(o.w||0)<-90||x>width+100||o.collected)continue;if(o.kind==='fish')fish(x,floor()-o.elevation+(reduced?0:Math.sin((state.phase==='ready'?now*.001:state.elapsed)*3+o.x*.03)*2));else obstacle(o,camera);}
    for(const p of state.particles){
      const fade=Math.max(0,p.life/.5);ctx.fillStyle=p.color;ctx.globalAlpha=fade*.16;ctx.beginPath();ctx.arc(p.x-camera,p.y,p.size*1.8,0,Math.PI*2);ctx.fill();
      ctx.globalAlpha=fade*.40;ctx.beginPath();ctx.arc(p.x-camera,p.y,p.size*.65,0,Math.PI*2);ctx.fill();
    }ctx.globalAlpha=1;
    const stride=state.phase==='ready'?3:9*state.speed/Number(cfg.START_SPEED);
    state.frame=state.phase==='over'?5:state.grounded?(state.landing>0?5:Math.floor((state.phase==='ready'?now*.001:state.elapsed)*stride)%4):4;
    cat(state.frame,camera,now);
  }
  function frame(now){
    raf=requestAnimationFrame(frame);
    if(document.hidden){last=0;return;}
    const dt=Math.min(.05,Math.max(0,(now-(last||now-16))/1000));last=now;
    if(active.current){
      accumulator+=dt;while(accumulator>=1/120){step(1/120);accumulator-=1/120;}
      for(let i=state.particles.length-1;i>=0;i--){const p=state.particles[i];p.life-=dt;p.x+=p.vx*dt;p.y+=p.vy*dt;p.vy+=160*dt;if(p.life<=0)state.particles.splice(i,1);}
    }else accumulator=0;
    render(now);
    if(now-lastUi>80){lastUi=now;canvas.dataset.phase=state.phase;canvas.dataset.distance=String(Math.floor((state.x-80)/10));canvas.dataset.score=String(state.score);canvas.dataset.jumps=String(state.jumps);canvas.dataset.cleared=String(state.cleared);canvas.dataset.platforms=String(state.platforms);canvas.dataset.catFrame=String(state.frame);canvas.dataset.playerY=state.y.toFixed(2);canvas.dataset.grounded=String(state.grounded);canvas.dataset.impact=state.impact;syncUi();}
  }
  raf=requestAnimationFrame(frame);
  return {press,release,reset,dispose(){alive=false;cancelAnimationFrame(raf);observer?.disconnect();window.removeEventListener('resize',resize);}};
}

function FishIcon({src}){return <img src={src} alt="" aria-hidden="true"/>;}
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
    <canvas ref={canvas} role="img" aria-label="Realistic ragdoll cat parkour through a cozy room" onPointerDown={down} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}/>
    {!preview&&ui.phase!=='over'&&<div className="hud"><span className="fish-count" aria-label={`${ui.score} fish collected`}><FishIcon src={cfg.FISH_TREAT}/><span>{ui.score}</span></span><span aria-label={`${ui.distance} metres`}>{ui.distance}<small>m</small></span></div>}
    {ui.phase==='ready'&&<p className="guide">{cfg.GUIDE}</p>}
    {!preview&&ui.phase==='over'&&<div className="result"><section><p className="result-score" role="status" aria-label={`${ui.score} fish collected`}><FishIcon src={cfg.FISH_TREAT}/><span>{ui.score}</span></p><button onClick={()=>{pointer.current=null;engine.current?.reset();}}>{cfg.REPLAY}</button></section></div>}
  </main>;
}
const STYLE=`
@font-face{font-family:Poppins;src:url('./assets/Poppins-Regular.woff2') format('woff2');font-weight:400;font-display:swap}
@font-face{font-family:Poppins;src:url('./assets/Poppins-Bold.woff2') format('woff2');font-weight:700;font-display:swap}
html,body,#root{margin:0;width:100%;height:100%;overflow:hidden;background:#f8f5ee}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
.parkour{position:relative;width:100%;height:100%;overflow:hidden;touch-action:none;user-select:none;-webkit-user-select:none;color:#514b3f;font-family:Poppins,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.parkour canvas{display:block;width:100%;height:100%;touch-action:none;image-rendering:auto}
.hud{position:absolute;left:30px;right:30px;top:30px;display:flex;align-items:flex-start;justify-content:space-between;gap:20px;font-size:28px;font-weight:700;font-variant-numeric:tabular-nums;line-height:1.25;pointer-events:none;text-shadow:0 1px 5px #fffdf2c9}
.hud small{font-size:16px;font-weight:400;margin-left:4px}
.fish-count{display:flex;flex-direction:column;align-items:center;gap:4px}
.fish-count img{width:26px;height:18px;object-fit:contain;flex:none}
.guide{position:absolute;left:30px;right:30px;top:35%;margin:0;text-align:center;line-height:1.45;font-size:18px;font-weight:700;pointer-events:none;animation:breathe 2.4s ease-in-out infinite;text-shadow:0 1px 7px #fffaf1d9}
.result{position:absolute;inset:0;display:grid;place-items:center;background:#f8f5eea8;padding:30px;text-align:center}
.result section{width:100%;max-width:300px;padding:30px 24px;background:#fffdf8f0;border:1px solid #ffffffc9;border-radius:24px;box-shadow:0 18px 45px #42301b29}
.result-score{display:flex;flex-direction:column;justify-content:center;align-items:center;gap:10px;margin:0 0 26px;font-size:56px;font-weight:700;line-height:1.2;font-variant-numeric:tabular-nums;color:#514b3f}
.result-score img{width:48px;height:30px;object-fit:contain;flex:none}
.result button{font:inherit;font-weight:700;font-size:18px;line-height:1.4;cursor:pointer;background:#728f9a;color:#fff;border:0;border-radius:24px;padding:13px 24px;box-shadow:0 5px 15px #526c7526;touch-action:manipulation}
.result button:active{transform:translateY(1px);box-shadow:0 2px 8px #526c7526}
.result button:focus-visible{outline:3px solid #b5c8cc;outline-offset:4px}
@keyframes breathe{50%{opacity:.7}}
@media(prefers-reduced-motion:reduce){.guide{animation:none}}
@media(max-width:350px){.guide{font-size:16px}.hud{font-size:25px}}
`;
createRoot(document.getElementById('root')).render(<App/>);
