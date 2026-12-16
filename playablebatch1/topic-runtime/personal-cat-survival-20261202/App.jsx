import React, {useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import * as THREE from 'three';

const DEFAULTS={SURVIVAL_SECONDS:30,PLAYER_HEALTH:3,MOVE_SPEED:3.2,JUMP_HEIGHT:1.2,JUMP_COOLDOWN:.8,
  CAT_IDLE:'./assets/cat-idle.webp',CAT_ATTACK:'./assets/cat-paw-atlas.webp',MOUSE:'./assets/mouse.webp',
  GUIDE:'Dodge the cat for 30 seconds',JUMP:'Jump',REPLAY:'Play again',WIN:'You survived!',LOSE:'Caught by the cat!'};
const LAYOUTS={"cat-idle": {"aspect": 0.814, "heightFraction": 0.903, "anchorX": 0.61, "anchorY": 0.04600000000000004}, "cat-hit": {"aspect": 0.814, "heightFraction": 0.908, "anchorX": 0.61, "anchorY": 0.04700000000000004}, "mouse": {"aspect": 1.5, "heightFraction": 0.7866666666666666, "anchorX": 0.58, "anchorY": 0.11833333333333329}};
async function loadConfig(){
  const fallback={...DEFAULTS};let timer;
  try{
    const response=await Promise.race([fetch('./game.config.json').then(r=>r.ok?r.json():null),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),900);})]);
    for(const item of [...(response?.tweaks||[]),...(response?.texts||[]),...(response?.images||[])])fallback[item.id]=item.value??item.path;
  }catch(_){}finally{clearTimeout(timer);}
  return fallback;
}
const sounds=new Map(),lastSounds=new Map();
function sound(kind){
  if(document.hidden)return;
  const now=performance.now(),gap=kind==='hit'?105:170;
  if(now-(lastSounds.get(kind)||-1000)<gap)return;lastSounds.set(kind,now);
  const paths={hit:'./assets/sfx_punch.mp3',jump:'./assets/sfx_swoosh.mp3',warning:'./assets/sfx_guard.mp3',end:'./assets/sfx_result.mp3'};
  try{
    let audio=sounds.get(kind);if(!audio){audio=new Audio(paths[kind]);audio.volume=kind==='warning'?.22:.28;sounds.set(kind,audio);}
    audio.currentTime=0;audio.play()?.catch(()=>{});
  }catch(_){}
}
function bound(point,radius=2.65){const length=Math.hypot(point.x,point.z);if(length>radius){point.x*=radius/length;point.z*=radius/length;}return point;}
function photo(scene,path,layout,visibleHeight){
  const map=new THREE.TextureLoader().load(path);map.colorSpace=THREE.SRGBColorSpace;
  const material=new THREE.SpriteMaterial({map,transparent:true,alphaTest:.025,depthWrite:true,toneMapped:false});
  const sprite=new THREE.Sprite(material);sprite.center.set(layout.anchorX,layout.anchorY);
  const height=visibleHeight/layout.heightFraction;sprite.scale.set(height*layout.aspect,height,1);sprite.userData.baseScale=sprite.scale.clone();scene.add(sprite);return sprite;
}
function makeBurstTexture(){
  const canvas=document.createElement('canvas');canvas.width=canvas.height=128;const ctx=canvas.getContext('2d');
  ctx.fillStyle='#fff0a8';ctx.strokeStyle='#4e4744';ctx.lineWidth=4;ctx.lineJoin='round';ctx.beginPath();
  for(let i=0;i<16;i++){const a=i*Math.PI/8-Math.PI/2,r=i%2?25:58;const x=64+Math.cos(a)*r,y=64+Math.sin(a)*r;i?ctx.lineTo(x,y):ctx.moveTo(x,y);}ctx.closePath();ctx.fill();ctx.stroke();
  const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;return texture;
}
function createFight(host,cfg,input,onHud,onResult){
  const scene=new THREE.Scene();scene.background=new THREE.Color('#f8f4e9');
  const renderer=new THREE.WebGLRenderer({antialias:true,alpha:false});renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));renderer.outputColorSpace=THREE.SRGBColorSpace;host.appendChild(renderer.domElement);
  const camera=new THREE.OrthographicCamera(-3.2,3.2,4.6,-4.6,.1,60);camera.position.set(0,8.2,12.8);camera.lookAt(0,.72,0);
  scene.add(new THREE.HemisphereLight(0xffffff,0xc9d4cc,2));
  const floor=new THREE.Mesh(new THREE.CircleGeometry(3.12,96),new THREE.MeshBasicMaterial({color:'#e1eeea'}));floor.rotation.x=-Math.PI/2;scene.add(floor);
  function ring(inner,outer,color,opacity=1){const mesh=new THREE.Mesh(new THREE.RingGeometry(inner,outer,96),new THREE.MeshBasicMaterial({color,transparent:true,opacity,side:THREE.DoubleSide,depthWrite:false}));mesh.rotation.x=-Math.PI/2;mesh.position.y=.025;scene.add(mesh);return mesh;}
  ring(3.09,3.12,'#8aa7a2');ring(2.96,2.975,'#c2d8cf');
  const points=[];for(let i=-6;i<=6;i++){const x=i*.45,z=Math.sqrt(3.05**2-x*x);points.push(x,.012,-z,x,.012,z,-z,.012,x,z,.012,x);}
  const gridGeo=new THREE.BufferGeometry();gridGeo.setAttribute('position',new THREE.Float32BufferAttribute(points,3));scene.add(new THREE.LineSegments(gridGeo,new THREE.LineBasicMaterial({color:'#c6dcd4',transparent:true,opacity:.55})));
  const catGroup=new THREE.Group();scene.add(catGroup);
  const idle=photo(catGroup,cfg.CAT_IDLE,LAYOUTS['cat-idle'],2.8);
  const originalCatMap=idle.material.map;
  const catFrames=['idle','windup','swipe','recover','reach','slam'],seenCatFrames=new Set();
  let catFramesReady=false,catFrame=-1,fightDisposed=false;
  // One texture atlas keeps the six photographic poses aligned without six GPU copies.
  const catFrameMap=new THREE.TextureLoader().load(cfg.CAT_ATTACK,()=>{
    if(fightDisposed){catFrameMap.dispose();return;}
    catFramesReady=true;idle.material.map=catFrameMap;idle.material.needsUpdate=true;
    idle.center.set(.57,.074);idle.scale.setScalar(2.8/.91);idle.scale.z=1;
    host.dataset.catAnimation='ready';
  },undefined,()=>{host.dataset.catAnimation='fallback';});
  catFrameMap.colorSpace=THREE.SRGBColorSpace;catFrameMap.repeat.set(1/3,1/2);catFrameMap.offset.set(0,.5);
  catFrameMap.generateMipmaps=false;catFrameMap.minFilter=THREE.LinearFilter;catFrameMap.magFilter=THREE.LinearFilter;
  host.dataset.catAnimation='loading';
  function showCatFrame(index){
    if(!catFramesReady||index===catFrame)return;
    catFrame=index;catFrameMap.offset.set(index%3/3,(1-Math.floor(index/3))/2);
    seenCatFrames.add(catFrames[index]);host.dataset.catFrame=catFrames[index];host.dataset.catFramesSeen=[...seenCatFrames].join(',');
  }
  const mouse=photo(scene,cfg.MOUSE,LAYOUTS.mouse,.88);
  function shadow(radius){const mesh=new THREE.Mesh(new THREE.CircleGeometry(radius,40),new THREE.MeshBasicMaterial({color:'#728c83',transparent:true,opacity:.17,depthWrite:false}));mesh.rotation.x=-Math.PI/2;mesh.position.y=.021;scene.add(mesh);return mesh;}
  const catShadow=shadow(.62),mouseShadow=shadow(.32),selection=ring(.32,.345,'#75b5a5',.7);
  const burstTexture=makeBurstTexture(),bursts=[];
  for(let i=0;i<9;i++){const sprite=new THREE.Sprite(new THREE.SpriteMaterial({map:burstTexture,transparent:true,depthWrite:false,toneMapped:false}));sprite.visible=false;sprite.renderOrder=5;scene.add(sprite);bursts.push({sprite,life:0,total:.32});}
  function burst(x,z,y=.8,size=.65){const effect=bursts.find(e=>e.life<=0)||bursts[0];effect.life=effect.total;effect.size=size;effect.sprite.visible=true;effect.sprite.position.set(x,y,z);effect.sprite.material.rotation=Math.random()*.6;}
  const player={x:0,z:2,y:0,vy:0,hp:Number(cfg.PLAYER_HEALTH),hurt:0,jumpCooldown:0};
  const boss={x:0,z:-1.55,y:0,cooldown:.7,step:0,phase:1,attack:null};
  const waves=[],queued=[];let elapsed=0,started=false,ended=false,last=0,lastHud=0,raf=0,warning='';
  const removeMesh=mesh=>{scene.remove(mesh);mesh.geometry?.dispose();mesh.material?.dispose();};
  function damage(){if(ended||player.hurt>0)return;player.hp=Math.max(0,player.hp-1);player.hurt=1.12;burst(player.x,player.z,player.y+.35,.55);sound('hit');if(player.hp<=0)finish(false);}
  function finish(win){if(ended)return;ended=true;warning='';input.current.target=null;input.current.x=input.current.z=0;sound('end');onResult(win?'win':'lose');}
  function fan(radius,angle,spread){
    const vertices=[];for(let i=0;i<40;i++){const a=angle-spread/2+spread*i/40,b=angle-spread/2+spread*(i+1)/40;vertices.push(0,0,0,Math.cos(a)*radius,0,Math.sin(a)*radius,Math.cos(b)*radius,0,Math.sin(b)*radius);}
    const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
    const mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({color:'#ce7666',transparent:true,opacity:.38,side:THREE.DoubleSide,depthWrite:false}));mesh.position.set(boss.x,.04,boss.z);scene.add(mesh);return mesh;
  }
  function beginPattern(){
    const type=['swipe','pounce','slam','swipe','slam','pounce'][boss.step++%6];
    const lead=boss.phase===1?.65:boss.phase===2?.56:.48;
    const target=bound({x:player.x,z:player.z},2.2),angle=Math.atan2(player.z-boss.z,player.x-boss.x);
    const attack={type,age:0,lead,target,angle,from:{x:boss.x,z:boss.z},fired:false,mesh:null};
    if(type==='swipe'){attack.mesh=fan(2.35,angle,1.8);warning='Dodge the swipe';}
    else {attack.mesh=ring(type==='pounce'?.78:.57,type==='pounce'?.86:.67,type==='pounce'?'#cc6d62':'#c99443',.78);attack.mesh.position.set(type==='pounce'?target.x:boss.x,.04,type==='pounce'?target.z:boss.z);warning=type==='pounce'?'Move out of the circle':'Jump the ring';}
    boss.attack=attack;sound('warning');
  }
  function addWave(x,z){const mesh=ring(.86,1,'#cf9541',.95);waves.push({x,z,radius:.12,age:0,mesh,hit:false});}
  function resize(){const width=host.clientWidth,height=host.clientHeight;if(!width||!height)return;renderer.setSize(width,height,false);const span=Math.max(4.35,3.3*height/width);camera.left=-span*width/height;camera.right=span*width/height;camera.top=span;camera.bottom=-span;camera.updateProjectionMatrix();}
  resize();let observer;try{if(typeof ResizeObserver==='function'){observer=new ResizeObserver(resize);observer.observe(host);}}catch(_){}window.addEventListener('resize',resize);
  const ray=new THREE.Raycaster(),ground=new THREE.Plane(new THREE.Vector3(0,1,0),0),point=new THREE.Vector3();
  function groundAt(clientX,clientY){const box=host.getBoundingClientRect();ray.setFromCamera(new THREE.Vector2((clientX-box.left)/box.width*2-1,1-(clientY-box.top)/box.height*2),camera);return ray.ray.intersectPlane(ground,point)?bound({x:point.x,z:point.z}):null;}
  const frame=now=>{
    raf=requestAnimationFrame(frame);const clockDt=Math.min(.1,Math.max(0,(now-(last||now-16))/1000)),dt=Math.min(.035,clockDt);last=now;
    if(document.hidden)return;
    const control=input.current,active=control.active;
    if(active&&!ended){
      if(Math.hypot(control.x,control.z)>.1||control.target||control.jump)started=true;
      if(started){elapsed=Math.min(Number(cfg.SURVIVAL_SECONDS),elapsed+clockDt);boss.phase=elapsed>=20?3:elapsed>=10?2:1;if(elapsed>=cfg.SURVIVAL_SECONDS)finish(true);}
      player.hurt=Math.max(0,player.hurt-dt);player.jumpCooldown=Math.max(0,player.jumpCooldown-dt);
      if(control.jump){if(player.y<=.001&&player.jumpCooldown<=0){player.vy=Math.sqrt(2*11*Number(cfg.JUMP_HEIGHT));player.jumpCooldown=Number(cfg.JUMP_COOLDOWN);sound('jump');}control.jump=false;}
      if(player.y>0||player.vy>0){player.vy-=11*dt;player.y=Math.max(0,player.y+player.vy*dt);if(player.y===0)player.vy=0;}
      let vx=control.x,vz=control.z;
      if(control.target){const dx=control.target.x-player.x,dz=control.target.z-player.z,length=Math.hypot(dx,dz);if(length>.08){vx=dx/length;vz=dz/length;}else control.target=null;}
      const speed=Math.hypot(vx,vz);if(speed>1){vx/=speed;vz/=speed;}player.x+=vx*cfg.MOVE_SPEED*dt;player.z+=vz*cfg.MOVE_SPEED*dt;bound(player);
      // Feet colliders stay on the floor even while the mouse sprite jumps.
      let dx=player.x-boss.x,dz=player.z-boss.z,distance=Math.hypot(dx,dz)||.001;
      if(distance<.72&&boss.y<.4){player.x=boss.x+dx/distance*.72;player.z=boss.z+dz/distance*.72;bound(player);}
      if(started&&!ended){
        if(!boss.attack){
          boss.cooldown-=dt;
          if(distance>1.8){boss.x+=dx/distance*.8*dt;boss.z+=dz/distance*.8*dt;bound(boss,2.2);}
          if(boss.cooldown<=0)beginPattern();
        }else{
          const attack=boss.attack;attack.age+=dt;
          if(attack.mesh)attack.mesh.material.opacity=.30+.44*Math.min(1,attack.age/attack.lead);
          if(attack.type==='swipe'){
            if(attack.age>=attack.lead&&!attack.fired){attack.fired=true;attack.mesh.material.color.set('#fff1c7');attack.mesh.material.opacity=.9;
              const bearing=Math.atan2(player.z-boss.z,player.x-boss.x),delta=Math.atan2(Math.sin(bearing-attack.angle),Math.cos(bearing-attack.angle));
              if(Math.hypot(player.x-boss.x,player.z-boss.z)<2.55&&Math.abs(delta)<.98&&player.y<.55)damage();
              burst(boss.x+Math.cos(attack.angle)*1.25,boss.z+Math.sin(attack.angle)*1.25,.6,.9);
            }
            if(attack.age>attack.lead+.18)attack.mesh.visible=false;
            if(attack.age>attack.lead+.28){removeMesh(attack.mesh);boss.attack=null;boss.cooldown=boss.phase===3?.24:.4;warning='';}
          }else if(attack.type==='pounce'){
            const flight=(attack.age-attack.lead)/.42;
            if(flight>=0&&flight<1){const t=Math.max(0,Math.min(1,flight));boss.x=THREE.MathUtils.lerp(attack.from.x,attack.target.x,t);boss.z=THREE.MathUtils.lerp(attack.from.z,attack.target.z,t);boss.y=Math.sin(t*Math.PI)*1.25;}
            if(flight>=1&&!attack.fired){attack.fired=true;boss.x=attack.target.x;boss.z=attack.target.z;boss.y=0;attack.mesh.visible=false;burst(boss.x,boss.z,.3,1.2);if(Math.hypot(player.x-boss.x,player.z-boss.z)<1.05&&player.y<.65)damage();}
            if(attack.age>attack.lead+.68){removeMesh(attack.mesh);boss.attack=null;boss.cooldown=.32;warning='';}
          }else{
            boss.y=attack.age<attack.lead?Math.sin(attack.age/attack.lead*Math.PI)*.23:0;
            if(attack.age>=attack.lead&&!attack.fired){attack.fired=true;attack.mesh.visible=false;burst(boss.x,boss.z,.35,1);for(let i=0;i<boss.phase;i++)queued.push({delay:i*.4,x:boss.x,z:boss.z});}
            if(attack.age>attack.lead+.5+(boss.phase-1)*.4){removeMesh(attack.mesh);boss.attack=null;boss.cooldown=.3;warning='';}
          }
        }
        for(let i=queued.length-1;i>=0;i--){queued[i].delay-=dt;if(queued[i].delay<=0){addWave(queued[i].x,queued[i].z);queued.splice(i,1);}}
        for(let i=waves.length-1;i>=0;i--){const wave=waves[i];wave.age+=dt;const previous=wave.radius;wave.radius+=dt*(3+boss.phase*.2);wave.mesh.position.set(wave.x,.055,wave.z);wave.mesh.scale.setScalar(wave.radius);wave.mesh.material.opacity=Math.max(0,1-wave.age/2.7);
          const distance=Math.hypot(player.x-wave.x,player.z-wave.z);
          if(!wave.hit&&distance>=previous-.25&&distance<=wave.radius+.25&&player.y<.55){wave.hit=true;damage();}
          if(wave.radius>6.5){removeMesh(wave.mesh);waves.splice(i,1);}
        }
      }
    }
    const bob=!started||!active?Math.sin(now*.0018)*.018:0;
    catGroup.position.set(boss.x,boss.y+bob,boss.z);
    let nextCatFrame=0;
    if(active&&!ended&&boss.attack){
      const attack=boss.attack,after=attack.age-attack.lead;
      if(attack.type==='swipe')nextCatFrame=attack.age<.10?0:after<0?1:after<.12?2:after<.24?3:0;
      else if(attack.type==='pounce')nextCatFrame=attack.age<.10?0:after<.42?4:after<.56?5:after<.64?3:0;
      else nextCatFrame=attack.age<.10?0:after<0?4:after<.16?5:after<.32?3:0;
    }
    showCatFrame(nextCatFrame);
    const lean=boss.attack?.type==='swipe'&&boss.attack.age>boss.attack.lead?-.035*Math.sin(Math.min(1,(boss.attack.age-boss.attack.lead)/.28)*Math.PI):0;
    idle.material.rotation=lean;
    mouse.position.set(player.x,player.y+.035,player.z);mouse.material.rotation=player.y>0?Math.max(-.13,Math.min(.13,player.vy*.025)):0;
    mouse.material.opacity=player.hurt>0&&Math.floor(now/95)%2?.4:1;
    mouse.scale.copy(mouse.userData.baseScale).multiplyScalar(1+(player.y>0?.025:Math.sin(now*.003)*.012));
    catShadow.position.set(boss.x,.021,boss.z);catShadow.scale.setScalar(1-boss.y*.18);mouseShadow.position.set(player.x,.022,player.z);mouseShadow.scale.setScalar(1-player.y*.25);selection.position.set(player.x,.03,player.z);
    for(const effect of bursts){if(effect.life<=0)continue;effect.life-=dt;effect.sprite.visible=effect.life>0;effect.sprite.material.opacity=Math.max(0,effect.life/effect.total);effect.sprite.scale.setScalar(effect.size*(1.2-effect.life/effect.total*.5));}
    if(now-lastHud>90){lastHud=now;host.dataset.started=String(started);host.dataset.remaining=Math.max(0,cfg.SURVIVAL_SECONDS-elapsed).toFixed(2);host.dataset.result=ended?(player.hp>0?'win':'lose'):'';host.dataset.playerHp=String(player.hp);host.dataset.playerY=player.y.toFixed(3);host.dataset.pattern=boss.attack?.type||'waiting';host.dataset.jumps=String(control.jumps||0);
      onHud({hp:player.hp,remaining:Math.max(0,cfg.SURVIVAL_SECONDS-elapsed),cooldown:player.jumpCooldown,warning,started});}
    renderer.render(scene,camera);
  };
  raf=requestAnimationFrame(frame);
  host.dataset.ready='true';
  return {groundAt,dispose(){fightDisposed=true;cancelAnimationFrame(raf);observer?.disconnect();window.removeEventListener('resize',resize);const geometries=new Set(),materials=new Set(),textures=new Set();scene.traverse(object=>{if(object.geometry)geometries.add(object.geometry);if(object.material)for(const material of Array.isArray(object.material)?object.material:[object.material]){materials.add(material);if(material.map)textures.add(material.map);}});textures.add(burstTexture);textures.add(originalCatMap);textures.add(catFrameMap);geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());textures.forEach(t=>t.dispose());renderer.dispose();renderer.domElement.remove();}};
}
function Heart({filled}){return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21L3.5 12.6C-2 7.2 5.8.7 12 6.8 18.2.7 26 7.2 20.5 12.6Z" fill={filled?'#e6937c':'#e5e6de'} stroke="#655c55" strokeWidth="1.5"/></svg>;}
function App(){
 const root=useRef(null),arena=useRef(null),engine=useRef(null),joystick=useRef(null),knob=useRef(null),joyId=useRef(null),dragId=useRef(null);
 const input=useRef({active:window.parent===window,x:0,z:0,jump:false,target:null,jumps:0});
 const [cfg,setCfg]=useState(DEFAULTS),[hud,setHud]=useState({hp:3,remaining:30,cooldown:0,warning:'',started:false}),[result,setResult]=useState(''),[round,setRound]=useState(0),[error,setError]=useState(''),[preview,setPreview]=useState(window.parent!==window);
 useEffect(()=>{
  const message=event=>{if(event.source!==parent||event.origin!==location.origin||event.data?.type!=='playable-active')return;input.current.active=event.data.active===true;setPreview(!input.current.active);if(!input.current.active){input.current.x=input.current.z=0;input.current.target=null;}};
  window.addEventListener('message',message);
  const stop=()=>{input.current.x=input.current.z=0;input.current.target=null;joyId.current=null;dragId.current=null;if(knob.current)knob.current.style.transform='translate(0,0)';for(const sound of sounds.values())sound.pause();};
  const hidden=()=>{if(document.hidden)stop();};window.addEventListener('blur',stop);document.addEventListener('visibilitychange',hidden);
  return()=>{window.removeEventListener('message',message);window.removeEventListener('blur',stop);document.removeEventListener('visibilitychange',hidden);};
 },[]);
 useEffect(()=>{let alive=true;setError('');setResult('');input.current.x=input.current.z=0;input.current.jump=false;input.current.target=null;
  loadConfig().then(config=>{if(!alive)return;setCfg(config);try{engine.current=createFight(arena.current,config,input,setHud,setResult);}catch(e){console.error('[boss-fight]',e);setError('The arena could not start. Please reload.');}});
  return()=>{alive=false;engine.current?.dispose();engine.current=null;};
 },[round]);
 const jump=()=>{if(!input.current.active||result)return;input.current.jump=true;input.current.jumps++;};
 useEffect(()=>{const keys=new Set();const update=()=>{input.current.x=Number(keys.has('d')||keys.has('arrowright'))-Number(keys.has('a')||keys.has('arrowleft'));input.current.z=Number(keys.has('s')||keys.has('arrowdown'))-Number(keys.has('w')||keys.has('arrowup'));};
  const down=event=>{if(!input.current.active)return;const key=event.key.toLowerCase();if(['w','a','s','d','arrowup','arrowdown','arrowleft','arrowright',' '].includes(key)){event.preventDefault();keys.add(key);if(key===' '&&!event.repeat)jump();update();}};
  const up=event=>{keys.delete(event.key.toLowerCase());update();};const blur=()=>{keys.clear();update();};window.addEventListener('keydown',down);window.addEventListener('keyup',up);window.addEventListener('blur',blur);return()=>{window.removeEventListener('keydown',down);window.removeEventListener('keyup',up);window.removeEventListener('blur',blur);};
 },[result]);
 const joyMove=event=>{if(event.pointerId!==joyId.current)return;const box=joystick.current.getBoundingClientRect();let x=(event.clientX-box.left-box.width/2)/(box.width*.32),z=(event.clientY-box.top-box.height/2)/(box.height*.32);const length=Math.hypot(x,z);if(length>1){x/=length;z/=length;}input.current.x=x;input.current.z=z;input.current.target=null;if(knob.current)knob.current.style.transform=`translate(${x*28}px,${z*28}px)`;};
 const joyEnd=event=>{if(event.pointerId!==joyId.current)return;joyId.current=null;input.current.x=input.current.z=0;if(knob.current)knob.current.style.transform='translate(0,0)';};
 const capture=event=>{try{event.currentTarget.setPointerCapture(event.pointerId);}catch(_){}};
 const target=event=>{if(engine.current)input.current.target=engine.current.groundAt(event.clientX,event.clientY);};
 return <main ref={root} className="boss-game" data-preview={preview}>
  <style>{STYLE}</style>
  <div className="arena" ref={arena} aria-label="Mouse and cat survival arena" onPointerDown={event=>{if(!input.current.active||result||event.isPrimary===false||event.button>0)return;dragId.current=event.pointerId;capture(event);target(event);}} onPointerMove={event=>{if(dragId.current===event.pointerId)target(event);}} onPointerUp={event=>{if(dragId.current===event.pointerId){dragId.current=null;input.current.target=null;}}} onPointerCancel={()=>{dragId.current=null;input.current.target=null;}}/>
  <header className="boss-hud"><span className="round-timer" role="timer" aria-label="Time remaining">{Math.ceil(hud.remaining)}s</span><div className="mouse-health" aria-label={`Lives: ${hud.hp} of ${cfg.PLAYER_HEALTH}`}>{Array.from({length:cfg.PLAYER_HEALTH},(_,i)=><Heart key={i} filled={i<hud.hp}/>)}</div></header>
  {!hud.started&&!result&&<div className="guide">{cfg.GUIDE}</div>}
  {hud.warning&&!result&&<div className="attack-warning" role="status">{hud.warning}</div>}
  {!result&&<nav className="controls" aria-label="Survival controls"><div className="joystick" ref={joystick} role="button" aria-label="Move mouse" onPointerDown={event=>{if(!input.current.active||joyId.current!==null)return;joyId.current=event.pointerId;capture(event);joyMove(event);}} onPointerMove={joyMove} onPointerUp={joyEnd} onPointerCancel={joyEnd} onLostPointerCapture={joyEnd}><i ref={knob}/></div><div className="action-buttons"><button className="jump" aria-label="Jump" onPointerDown={event=>{event.preventDefault();jump();}} onClick={event=>{if(event.detail===0)jump();}} style={{'--ready':`${(1-hud.cooldown/cfg.JUMP_COOLDOWN)*100}%`}}><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M8 16L16 7l8 9M16 8v17"/></svg><span>{cfg.JUMP}</span></button></div></nav>}
  {result&&<div className="result"><section><p>{result==='win'?cfg.WIN:cfg.LOSE}</p><button onClick={()=>setRound(n=>n+1)}>{cfg.REPLAY}</button></section></div>}
  {error&&<div className="result" role="alert"><p>{error}</p></div>}
 </main>;
}
const STYLE=`
@font-face{font-family:Bangers;src:url('./assets/fonts/bangers/Bangers-Regular.woff2') format('woff2');font-display:swap}
html,body,#root{width:100%;height:100%;margin:0;overflow:hidden;background:#f8f4e9}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}.boss-game{position:relative;width:100%;height:100%;overflow:hidden;background:#f8f4e9;color:#3e4845;touch-action:none;user-select:none;font-family:Arial,sans-serif}.arena{position:absolute;inset:0;touch-action:none}.arena canvas{display:block;width:100%;height:100%}
.boss-hud{position:absolute;left:30px;right:30px;top:30px;display:flex;justify-content:space-between;align-items:center;pointer-events:none}.round-timer{font:400 28px/1 Bangers,sans-serif;letter-spacing:.8px;font-variant-numeric:tabular-nums}.mouse-health{display:flex;align-items:center;gap:7px}.mouse-health svg{width:22px;height:22px}
.guide{position:absolute;left:30px;right:30px;top:51.5%;text-align:center;pointer-events:none;font:400 21px/1.2 Bangers,sans-serif;letter-spacing:.4px;animation:breathe 2.5s ease-in-out infinite;color:#586e64;text-shadow:0 1px #fff}.attack-warning{position:absolute;top:76px;left:25px;right:25px;text-align:center;pointer-events:none;font:600 14px/1.3 Arial,sans-serif;color:#ab5f4e}
.controls{position:absolute;bottom:45px;left:25px;right:25px;display:flex;justify-content:space-between;align-items:end;gap:16px}.joystick{width:104px;height:104px;border:2px solid #a6bfb5;border-radius:50%;background:#e8f2edcc;display:grid;place-items:center;touch-action:none}.joystick i{width:44px;height:44px;border:2px solid #628b7c;border-radius:50%;background:#b0d1c3;box-shadow:0 3px #819f91;pointer-events:none}.action-buttons{display:flex;gap:10px;align-items:end}button{cursor:pointer;touch-action:none;color:#414f47;font-family:Bangers,sans-serif;letter-spacing:.3px}.action-buttons button{width:82px;height:82px;border:2px solid #526359;border-radius:23px;background:#f3e4b7;box-shadow:0 4px #8f9c8e;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:5px;gap:4px}.action-buttons button.jump{background:conic-gradient(#d0e6db var(--ready),#e4e7df 0)}.action-buttons svg{width:26px;height:26px;stroke:#526359;stroke-width:2.5;fill:none;stroke-linecap:round;stroke-linejoin:round}.action-buttons span{font-size:16px;line-height:1}.action-buttons button:active{transform:translateY(3px);box-shadow:0 1px #8f9c8e}
.result{position:absolute;inset:0;background:#f8f4e9c9;display:flex;align-items:center;justify-content:center;text-align:center;padding:30px}.result p{font:400 38px/1.1 Bangers,sans-serif;margin:0 0 22px;max-width:300px}.result button{font-size:21px;padding:12px 26px;border:2px solid #526359;border-radius:18px;background:#c5dfd0;box-shadow:0 3px #809287}.boss-game[data-preview=true] .boss-hud,.boss-game[data-preview=true] .controls{visibility:hidden}.boss-game[data-preview=true] .guide{top:54%}
@keyframes breathe{50%{opacity:.65}}@media(prefers-reduced-motion:reduce){.guide{animation:none}}@media(max-width:350px){.controls{left:20px;right:20px;gap:10px}.joystick{width:88px;height:88px}.action-buttons{gap:8px}.action-buttons button{width:61px;height:72px}.boss-hud{left:25px;right:25px}}@media(max-height:520px){.controls{bottom:30px}.boss-hud{top:22px}.attack-warning{top:68px}.joystick{width:88px;height:88px}.action-buttons button{height:68px}}
`;
createRoot(document.getElementById('root')).render(<App/>);
