import {touchWater} from './waterline.js?v=tide-1';
import {advanceStage} from './stages.mjs?v=tide-1';
import {durations} from './reactions.mjs';
import {phoneLayout} from './phone-layout.mjs';
import * as T from 'three';
import {createSwim,clamp,TAU} from './swim.mjs?v=glass-1';
import {daylight,skyProbe} from './daylight.js?v=shoal-1';
import {airlight} from './airlight.js?v=canopy-3';
import {optics} from './optics.js?v=tide-1';
import {garden,softShadow} from './garden.js?v=tide-1';
import {materialsSettled,openingProgress} from './opening-materials.js';
import {titleInk,titleSelector} from './title-ink.js?v=tide-1';
import {scrollWake} from './scroll-wake.mjs?v=pointer-1';
import {trackScrollPointer,rippleOnCover} from './scroll-pointer.mjs?v=tide-1';
import {readingLanes} from './reading-koi.mjs';
import {koiModel} from './fish.js?v=plume-1';
import {pondAudio} from './audio.js?v=pellets-3';
import {menu,byId,makePicker,pelletVisibility} from './feed.mjs?v=pellet-fade-1';
import {flameSprite} from './three-flames.js?v=plume-1';
import {impacts,lightWater} from './interaction-fx.js?v=plume-1';
import {mealVFX} from './meal-vfx.js?v=plume-1';
import {pondFood} from './pond-food.js';
import {trails} from './trails.js?v=plume-1';

const view=document.querySelector('.water-view'),status=document.querySelector('#status'),sound=document.querySelector('.sound');
const drawer=document.querySelector('#feed-drawer'),toggle=document.querySelector('.drawer-toggle'),choices=drawer.querySelector('.choices'),pick=makePicker();
let chosen='random',muted=false;
const audio=pondAudio(),motion=matchMedia('(prefers-reduced-motion: reduce)');
choices.innerHTML=menu.map(p=>`<button data-feed="${p.id}" aria-pressed="${p.id===chosen}"><span class="pellet-icon" data-feed-art="${p.id}" aria-hidden="true"></span><span><b>${p.label}</b><small>${p.detail}</small></span></button>`).join('');
const buttons=[...choices.querySelectorAll('button')];
function choose(type){if(!byId[type])return;chosen=type;buttons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.feed===type)));
  toggle.querySelector('.current-icon').dataset.feedArt=type;toggle.setAttribute('aria-label','Choose pellets, '+byId[type].label+' selected');}
function openDrawer(open,restore=false){drawer.hidden=!open;toggle.setAttribute('aria-expanded',String(open));
  if(open)buttons.find(b=>b.dataset.feed===chosen)?.focus({preventScroll:true});else if(restore)toggle.focus({preventScroll:true});}
toggle.addEventListener('click',()=>{audio.unlock();touchWater(toggle);openDrawer(drawer.hidden);});
drawer.querySelector('.dismiss').addEventListener('click',()=>openDrawer(false,true));
buttons.forEach(b=>b.addEventListener('click',()=>{audio.unlock();choose(b.dataset.feed);openDrawer(false);view.focus({preventScroll:true});}));
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!drawer.hidden){e.preventDefault();openDrawer(false,true);}});
document.addEventListener('pointerdown',e=>{if(!drawer.hidden&&!drawer.contains(e.target)&&!toggle.contains(e.target))openDrawer(false);});
document.addEventListener('focusin',e=>{if(!drawer.hidden&&!drawer.contains(e.target)&&!toggle.contains(e.target))openDrawer(false);});
sound.addEventListener('click',()=>{muted=!muted;audio.mute(muted);sound.setAttribute('aria-pressed',String(muted));sound.setAttribute('aria-label',muted?'Turn sound on':'Mute sound');});
function spriteMap(kind){
  const c=document.createElement('canvas');c.width=c.height=96;const ctx=c.getContext('2d');
  if(kind==='note'){
    ctx.strokeStyle=ctx.fillStyle='#fff3c5';ctx.lineWidth=5;ctx.beginPath();ctx.moveTo(32,64);ctx.lineTo(32,29);ctx.lineTo(65,20);ctx.lineTo(65,54);ctx.stroke();ctx.beginPath();ctx.ellipse(23,66,11,7,-.4,0,TAU);ctx.ellipse(56,56,11,7,-.4,0,TAU);ctx.fill();
  }else{ctx.fillStyle='#ffc779';ctx.beginPath();ctx.ellipse(48,48,11,20,.3,0,TAU);ctx.fill();}
  const t=new T.CanvasTexture(c);t.colorSpace=T.SRGBColorSpace;return t;
}
const nameMode=new URLSearchParams(location.search).get('name');
const glassContrast=matchMedia('(forced-colors:active), (prefers-contrast:more), (prefers-reduced-transparency:reduce), (prefers-reduced-motion:reduce)');
let glassKit;
openingProgress(.24);
if((!nameMode||nameMode==='glass')&&!glassContrast.matches){
  try{const api=await import('./glass-name/glass.js?v=tide-1');glassKit={api,field:await api.loadField()};}
  catch(err){console.warn('Using the original pond lettering.',err);}
}
function run(){
  openingProgress(.40);
  let renderer;try{renderer=new T.WebGLRenderer({antialias:true,alpha:true,powerPreference:'low-power'});}catch{return false;}
  const maxDpr=Math.min(window.devicePixelRatio||1,phoneLayout.matches?1.25:1.65);renderer.setPixelRatio(maxDpr);renderer.setClearColor(0,0);renderer.outputColorSpace=T.SRGBColorSpace;
  renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=.98;
  document.querySelector('#pond-surface').append(renderer.domElement);renderer.domElement.setAttribute('aria-hidden','true');
  const scene=new T.Scene(),cam=new T.OrthographicCamera(-8,8,5,-5,.1,80),ray=new T.Raycaster(),waterPlane=new T.Plane(new T.Vector3(0,1,0),0),tmp=new T.Vector3();
  const tilt=64*Math.PI/180;cam.position.set(0,21*Math.sin(tilt),21*Math.cos(tilt));cam.lookAt(0,0,0);
  const under=new T.Scene(),day=daylight(),setLight=lightWater(day),opt=optics(renderer),probe=skyProbe(renderer);under.environment=scene.environment=probe;
  function lights(stage,underwater){
    stage.environmentIntensity=underwater?.28:.38;
    stage.add(new T.HemisphereLight('#c6e6eb','#365c52',.52));
    const sun=new T.DirectionalLight('#ffe5b4',2.72);sun.position.set(-6.2,5.2,-5.9);stage.add(sun);
    const bounce=new T.DirectionalLight('#b6e6e5',.48);bounce.position.set(3.4,2.4,3);stage.add(bounce);
    return sun;
  }
  const surfaceSun=lights(scene,false),resizeAir=airlight(scene,cam,surfaceSun.position,day.sunTime);
  lights(under,true);
  const homeCameraZ=cam.position.z;let travel=0,maxTravel=0,metersPerPx=0,scrollDirty=true,cameraOffset=0;
  const main=document.querySelector('main'),surface=document.getElementById('pond-surface');
  function trackScroll(){
    const offset=cameraOffset=window.scrollY;
    travel=clamp(offset*metersPerPx,0,maxTravel);
    fadePellets(pelletVisibility(offset,view.clientHeight));
    cam.position.z=homeCameraZ+travel;cam.updateMatrixWorld();
    env.viewAt(travel);scrollDirty=false;
  }
  addEventListener('scroll',()=>{scrollDirty=true;},{passive:true});
  let rx=7,rz=4,t=0;
  const floating=glassKit?.api.createNameFloat(),sim=createSwim(rx,rz,floating),env=garden(scene,under,day,opt);
  const titles=titleInk(env.waterUniforms,{hero:!floating}),sm=softShadow(),trail=trails(scene),impact=impacts(scene,env,opt);
  const glass=floating?glassKit.api.glassLetters(renderer,scene,under,day,glassKit.field,floating,surfaceSun):null;
  if(glass){
    if(nameMode==='glass')glassKit.api.finishPicker(view.closest('.pond-hero'),glass);
    else glass.setFinish(glassKit.api.finishIndex('sunlit'));
  }
  const meals=mealVFX(scene,opt,env,audio.pop);
  const wake=scrollWake(),notes=spriteMap('note');
  const readScrollPointer=trackScrollPointer(window,document);
  let canvasBounds,scrollPointer=null;
  let titleBrushTime=-1,lastTitleX=-100,lastTitleY=-100;
  function brushTitle(e){
    if(!e.target.closest?.(titleSelector)||titles.plain.matches||!canvasBounds)return;
    const tap=e.type==='pointerdown';
    if(!tap&&(e.pointerType==='touch'||sim.time-titleBrushTime<.19||Math.hypot(e.clientX-lastTitleX,e.clientY-lastTitleY)<9))return;
    if(scrollDirty)trackScroll();
    const b=canvasBounds,x=rx*(2*(e.clientX-b.left)/b.width-1),z=travel+rz*(2*(e.clientY-b.top)/b.height-1);
    env.scrollRipple(x,z,sim.time,tap?1.05:.82);
    titleBrushTime=sim.time;lastTitleX=e.clientX;lastTitleY=e.clientY;
  }
  main.addEventListener('pointermove',brushTitle,{passive:true});
  main.addEventListener('pointerdown',brushTitle,{passive:true});
  let waterContextLost=false,glassFailure=false;
  renderer.domElement.addEventListener('webglcontextlost',()=>{waterContextLost=true;titles.restore();delete document.documentElement.dataset.glassName;});
  renderer.domElement.addEventListener('webglcontextrestored',()=>{waterContextLost=false;scrollDirty=true;});
  function emitWake(x,z,time,size){
    env.scrollRipple(x,z,time,size);
    if(scrollPointer)rippleOnCover(document,scrollPointer);
  }
  let activeWaterUntil=0,paneAlpha=1;
  document.addEventListener('pond:touch',({detail:{x,y,strength}})=>{
    if(motion.matches||!canvasBounds)return;
    const b=canvasBounds;
    const p=rx*(2*(x-b.left)/b.width-1),z=rz*(2*(y-b.top+window.scrollY)/b.height-1);
    env.scrollRipple(p,z,sim.time,strength);
    activeWaterUntil=performance.now()+540;
  });
  function sprite(tex,group){const s=new T.Sprite(new T.SpriteMaterial({map:tex,transparent:true,depthWrite:false,toneMapped:false}));s.renderOrder=7;group.add(s);return s;}
  const actors=sim.fish.map(f=>{
    const koi=koiModel(f.id,day);under.add(koi.group);
    const fx=new T.Group();scene.add(fx);
    const fire=flameSprite();fx.add(fire);const music=sprite(notes,fx);music.visible=false;
    return {...koi,fx,fire,music,lastWake:-20};
  });
  const foods=new Map(),miniatures=pondFood(scene,sm);
  toggle.addEventListener('pointerenter',()=>miniatures.warm(),{once:true});
  toggle.addEventListener('click',()=>miniatures.warm(),{once:true});
  let foodVisibility=1;
  function fadePellets(alpha){
    if(alpha===foodVisibility)return;
    foodVisibility=alpha;
    miniatures.fade(alpha);
    view.parentElement.style.setProperty('--pellet-opacity',String(alpha));
    const gone=alpha===0;
    if(gone){
      if(toggle===document.activeElement||drawer.contains(document.activeElement)){
        view.parentElement.querySelector('.scroll-cue').focus({preventScroll:true});
      }
      if(!drawer.hidden)openDrawer(false);
      sim.clearPellets();
      for(const q of foods.values())miniatures.remove(q);
      foods.clear();
    }
    toggle.inert=drawer.inert=gone;
  }
  const cursor=new T.Mesh(new T.RingGeometry(.14,.156,36),new T.MeshBasicMaterial({color:'#fff1c2',transparent:true,opacity:.86,depthWrite:false}));cursor.rotation.x=-Math.PI/2;cursor.position.y=.045;cursor.renderOrder=8;cursor.visible=false;scene.add(cursor);
  let aim=[0,0],keyAim=false,lastBrush=-10,brushX=Infinity,brushZ=Infinity;
  function feed(x,z){
    if(scrollDirty)trackScroll();
    if(!foodVisibility)return;
    audio.unlock();
    if(sim.pellets.length>=12){status.textContent='Give the koi a moment to finish eating.';return;}
    const p=sim.drop(pick(chosen),x,z);
    if(!p)return;
    const diameter=clamp(24*2*rx/view.clientWidth,.34,.51);
    foods.set(p.id,miniatures.create(p,diameter));
    impact.spawn(p.x,p.z,sim.time+.25,1.04,motion.matches);audio.drop();
    view.dataset.dropped=String(p.id);status.textContent=byId[p.type].label+' dropped.';
  }
  function point(e){
    if(scrollDirty)trackScroll();
    const r=renderer.domElement.getBoundingClientRect();ray.setFromCamera({x:2*(e.clientX-r.left)/r.width-1,y:1-2*(e.clientY-r.top)/r.height},cam);
    if(!ray.ray.intersectPlane(waterPlane,tmp))return null;return [clamp(tmp.x,-rx,rx),clamp(tmp.z,-rz,rz)];
  }
  view.addEventListener('pointermove',e=>{
    if(e.pointerType==='touch')return;keyAim=false;cursor.visible=false;
    const p=point(e);if(!p||motion.matches)return;
    if(sim.time-lastBrush>.19&&Math.hypot(p[0]-brushX,p[1]-brushZ)>.2){
      env.ripple(...p,sim.time,.37);lastBrush=sim.time;[brushX,brushZ]=p;
    }
  });
  view.addEventListener('click',e=>{const p=point(e);if(p){keyAim=false;cursor.visible=false;feed(...p);}});
  view.addEventListener('keydown',e=>{
    if(!e.metaKey&&!e.ctrlKey&&!e.altKey)audio.unlock();
    if(e.altKey||e.metaKey||e.ctrlKey)return;
    if(/^[0-7]$/.test(e.key)){e.preventDefault();choose(menu[Number(e.key)].id);return;}
    const keys={ArrowLeft:[-.28,0],ArrowRight:[.28,0],ArrowUp:[0,-.28],ArrowDown:[0,.28]};
    if(keys[e.key]||e.key===' '||e.key==='Enter'){e.preventDefault();keyAim=true;cursor.visible=true;if(keys[e.key]){const [dx,dz]=keys[e.key],x=aim[0]+dx,z=aim[1]+dz;aim=[clamp(x,-rx+.15,rx-.15),clamp(z,-rz+.15,rz-.15)];}else if(!e.repeat)feed(...aim);cursor.position.set(aim[0],.045,aim[1]);}
  });
  view.addEventListener('focus',()=>{if(view.matches(':focus-visible')){keyAim=true;cursor.visible=true;}});
  view.addEventListener('blur',()=>{keyAim=false;cursor.visible=false;});
  const hero=view.parentNode.querySelector('h1'),measure=document.createElement('canvas').getContext('2d');
  let heroWidth=0;
  function sizeHero(){
    if(!heroWidth)return;
    measure.font='400 100px '+getComputedStyle(hero).fontFamily;
    measure.letterSpacing='-1.8px';
    const advance=measure.measureText(hero.firstChild.data).width;
    if(advance)hero.style.setProperty('--name-size',(100*heroWidth/advance)+'px');
  }
  document.fonts.ready.then(sizeHero);
  const measureLanes=()=>readingLanes(document,canvasBounds,window.scrollY,rx,rz);
  let lastLayout='';
  // Carry the real glass and its contact geometry with the reading area.
  // Retarget from the current pose when a hover reverses halfway through.
  let glide=null;
  function moveGlass(now){
    if(!glide)return;
    const g=glide,u=motion.matches?1:clamp((now-g.start)/g.duration,0,1),a=u*u*(3-2*u);
    floating.layout(rx,rz,g.x+(g.center-g.x)*a,g.w+(g.width-g.w)*a);
    floating.settle(sim.fish);
    if(u===1)glide=null;
  }
  function resize(){
    const w=surface.clientWidth,h=surface.clientHeight;if(!w||!h)return;
    const vw=view.clientWidth,vh=view.clientHeight,layout=[w,h,vw,vh].join('/');
    const scrollRange=Math.max(0,document.documentElement.scrollHeight-h);
    // Expanding a card changes the document height, not the drawing buffers.
    // Never reset the camera, fish or framebuffer during that transition.
    if(layout===lastLayout){
      const distance=scrollRange*metersPerPx;
      maxTravel=distance;env.resize(rx,rz,maxTravel,measureLanes());
      scrollDirty=true;return;
    }
    const sizeChanged=!canvasBounds||canvasBounds.width!==w||canvasBounds.height!==h;
    lastLayout=layout;
    canvasBounds=surface.getBoundingClientRect();
    const ratio=w/h,spanW=clamp(ratio*10.1,8.6,17.5),spanH=spanW/ratio;
    cam.left=-spanW/2;cam.right=spanW/2;cam.top=spanH/2;cam.bottom=-spanH/2;cam.updateProjectionMatrix();cam.updateMatrixWorld();
    rx=spanW/2;rz=spanH/(2*Math.sin(tilt));
    sim.resize(rx,rz);metersPerPx=2*rz/h;
    // Let the ink follow the reading area while the water spans the entire screen.
    const nameWidth=Math.min(spanW*.85*vw/w,spanW*530/w,7.7,spanW*vh*1.45/w);
    heroWidth=nameWidth/spanW*w*(1428/1536);sizeHero();
    if(floating){
      const v=view.getBoundingClientRect(),center=rx*(2*(v.left+v.width*.5-canvasBounds.left)/w-1);
      const width=Math.min(spanW*.85*vw/w,spanW*655/w,8.4,spanW*vh*1.45/w);
      if(!sizeChanged&&!motion.matches&&travel<rz+floating.em*1.9){
        glide={x:floating.center,w:floating.width,center,width,start:performance.now(),duration:center>0?230:170};
      }else{
        glide=null;floating.layout(rx,rz,center,width);floating.settle(sim.fish);
      }
    }
    maxTravel=scrollRange*metersPerPx;
    env.resize(rx,rz,maxTravel,measureLanes());resizeAir(rx,rz);wake.reset();
    view.parentNode.style.setProperty('--hint-gap',(nameWidth/spanW*w*.115+clamp(vh*.034,16,48))+'px');
    if(sizeChanged){renderer.setSize(w,h,false);opt.resize(w,h);}
    trackScroll();
    aim=[0,0];cursor.position.set(0,.045,0);
  }
  const layoutObserver=new ResizeObserver(resize);layoutObserver.observe(surface);layoutObserver.observe(view);layoutObserver.observe(document.querySelector('#portfolio'));resize();let last=0,raf=0,slowSeconds=0;
  // Reduce render resolution only after sustained frame pressure. Leave DOM type and controls at native resolution.
  function adapt(frameTime){
    if(frameTime>.25||frameTime<=0)return;
    slowSeconds=frameTime>1/32?slowSeconds+frameTime:Math.max(0,slowSeconds-frameTime*.7);
    if(slowSeconds>3 && renderer.getPixelRatio()>.86){
      slowSeconds=0;renderer.setPixelRatio(Math.max(.85,renderer.getPixelRatio()*.85));
      renderer.setSize(surface.clientWidth,surface.clientHeight,false);opt.resize(surface.clientWidth,surface.clientHeight);
    }
  }
  let inPond=true,awaitingOpening=true;
  function update(now){
    raf=0;if(document.hidden)return;
    advanceStage?.(now);
    if(cameraOffset!==window.scrollY)scrollDirty=true;
    // One canvas for the entire page. A slower background pass leaves room for project video.
    if(!inPond&&!scrollDirty&&last&&now>activeWaterUntil&&now-last<1000/(motion.matches?10:24)){raf=requestAnimationFrame(update);return;}
    if(scrollDirty)trackScroll();
    const frameTime=last?(now-last)/1000:.016;const dt=Math.min(.095,frameTime);last=now;if(inPond)adapt(frameTime);
    const reduced=motion.matches;const n=Math.ceil(dt/(1/50));
    const glassOn=!!glass&&!glassFailure&&!glassContrast.matches&&!waterContextLost;
    floating?.setEnabled(glassOn);
    moveGlass(now);
    for(let j=0;j<n;j++)for(const {fish:f,pellet:p} of sim.step(dt/n,reduced)){
      const m=foods.get(p.id);if(m){miniatures.remove(m);foods.delete(p.id);}
      const bite=p.type==='rice'?.62:.77;
      impact.spawn(p.x,p.z,sim.time,bite*(p.age<.72?.60:1),reduced);audio.bite(p.type);
      meals.start(f,p,sim.time,reduced);view.dataset.lastMeal=p.type;view.dataset.fish=String(f.id);
      status.textContent=byId[p.type].message;
    }
    t=sim.time;scrollPointer=readScrollPointer(canvasBounds);
    const hit=floating?.takeRipple();
    if(hit){env.ripple(hit.x,hit.z,t,Math.min(1.25,(hit.boosted ? .56 : .31)+hit.strength*.27));
      if(hit.boosted&&!reduced)env.scrollRipple(hit.x,hit.z,t,.63);
      view.dataset.glassBumps=String(floating.bumps);view.dataset.glassLastMeal=hit.type;}
    env.tick(t,reduced,wake.sample(travel,rx,rz,t,dt,reduced,emitWake,scrollPointer),sim.fish);
    for(const p of sim.pellets){const q=foods.get(p.id);if(q)miniatures.tick(q,p,t,reduced);}
    day.musicPulse.value=reduced?.35:audio.pulse(t);
    for(const f of sim.fish){
      const a=actors[f.id];a.group.position.set(f.x,f.depth+f.lift+(f.floatDepth||0),f.z);a.group.scale.setScalar(f.length);a.group.rotation.order='YXZ';a.group.rotation.set(.018*Math.sin(t+f.id)+f.pitch,f.h+f.yaw,f.bend*.095+f.roll,'YXZ');a.update(f,t,reduced);
      trail.release(f,t,reduced,a.group,opt.viewRay);
      if(f.riceWake&&t>=f.riceWake){if(!reduced&&!f.food)env.ripple(f.x+Math.sin(f.h)*f.length*.38,f.z+Math.cos(f.h)*f.length*.38,t,.23);f.riceWake=0;}
      if(f.food&&!reduced&&t-a.lastWake>.99&&f.depth>-.22){env.ripple(f.x,f.z,t,.34);a.lastWake=t;}
      if(!f.food&&!reduced&&f.kick>1.15&&t-a.lastWake>.40&&
         (a.wakeX===undefined||Math.hypot(f.x-a.wakeX,f.z-a.wakeZ)>.42)){
        env.ripple(f.x-Math.sin(f.h)*f.length*.40,f.z-Math.cos(f.h)*f.length*.40,t,Math.min(.54,.19+f.kick*.11));
        a.lastWake=t;a.wakeX=f.x;a.wakeZ=f.z;
      }
      a.fx.position.set(f.x,.065,f.z);a.fx.rotation.y=f.h+f.yaw;
      const spicy=f.effect==='spicy',disco=f.effect==='disco',rate=reduced?.42:1;
      const age=f.effect?durations[f.effect]-(f.until-t):0;
      const fade=T.MathUtils.smoothstep(f.until-t,0,.65)*T.MathUtils.smoothstep(age,0,.21);
      a.fire.visible=spicy;
      if(spicy){
        const u=a.fire.material.uniforms;
        u.wag.value=f.wag;u.bend.value=f.bend;
        u.age.value=age*rate+f.id;u.gain.value=fade*(reduced?.59:1);
        u.span.value=f.length*(reduced?.68:.88+.13*clamp(f.speed/2,0,1));
        // Match the projected back of the fish even as it dips below the surface.
        a.fx.position.z+=(a.fx.position.y+.047*u.span.value-a.group.position.y-.085*f.length)*opt.viewRay.z/opt.viewRay.y;
      }
      setLight(f,t,reduced);
      const note=a.music;
      note.visible=disco;
      if(disco){
        const u=(age*rate/1.35)%1;
        note.position.set(.15+Math.sin(u*5)*.35,.13+u*.5,-.18-u*.79);
        note.scale.setScalar((.26+.1*u)*fade);
        note.material.opacity=Math.sin(Math.PI*u);
        note.material.rotation=.22*Math.sin(u*4);
      }
    }
    if(testMode&&document.documentElement.hasAttribute('data-meal-study')){
      const e=sim.fish[Number(view.dataset.fish)||0];view.dataset.studyAge=(t-e.ateAt).toFixed(2);
      view.dataset.studyX=(.5+.5*e.x/rx).toFixed(3);view.dataset.studyY=(.5+.5*e.z/rz).toFixed(3);
    }
    // The glass sits in WebGL, outside the main element. Follow the phone
    // panel's actual fade, including reversals, only while it is in flight.
    if(glassOn&&paneAlpha!==(main.inert?0:1))paneAlpha=Number(getComputedStyle(main).opacity);
    const glassVisible=glassOn&&paneAlpha>0&&travel<rz+floating.em*1.9;
    glass?.pose(t,reduced,glassVisible,paneAlpha);
    meals.tick(sim.fish,t,reduced);impact.tick(t);opt.draw(under,scene,cam);
    if(glassVisible){
      try{if(glass.draw(cam)&&!document.documentElement.hasAttribute('data-glass-name'))document.documentElement.dataset.glassName='floating';}
      catch(err){glassFailure=true;floating.setEnabled(false);delete document.documentElement.dataset.glassName;console.warn('Restoring the original lettering.',err);}
    }else if(glass&&!glassOn)delete document.documentElement.dataset.glassName;
    if(!waterContextLost)titles.place(canvasBounds,main.getBoundingClientRect(),travel);
    if(awaitingOpening&&materialsSettled&&!waterContextLost){
      awaitingOpening=false;
      document.dispatchEvent(new Event('pond:ready'));
      // Prepare the lettering during the opening crossfade, before the first swipe.
      if(window.requestIdleCallback)requestIdleCallback(titles.warm,{timeout:280});
      else requestAnimationFrame(titles.warm);
    }
    raf=requestAnimationFrame(update);
  }
  function visibility(){
    const awake=inPond&&!document.hidden;
    audio.active(awake);
    if(document.hidden){cancelAnimationFrame(raf);raf=0;last=0;}
    else if(!raf)raf=requestAnimationFrame(update);
  }
  new IntersectionObserver(([entry])=>{inPond=entry.isIntersecting&&entry.intersectionRatio>.01;visibility();},{threshold:[0,.01,.02]}).observe(view);
  document.addEventListener('visibilitychange',visibility);
  const testMode=new URLSearchParams(location.search).get('pelletStudy');
  if(testMode&&['localhost','127.0.0.1','[::1]'].includes(location.hostname)){
    import('./meal-study.js?v=plume-1').then(({installStudy})=>installStudy({initial:testMode,choose,menu,
      reset(){resize();},play(type){
        meals.clear();trail.clear();impact.clear();env.clearRipples();
        for(const q of foods.values())miniatures.remove(q);foods.clear();sim.clearPellets();
        for(const q of sim.fish){q.effect=null;q.meal=null;q.until=-1;q.ateAt=-100;q.riceWake=0;actors[q.id].wakeX=undefined;actors[q.id].lastWake=-20;}
        const f=sim.fish[0];f.x=.04*rx;f.z=.68*rz;f.h=-1.65;f.speed=.38;f.goal=null;
        // Replaying teleports one fish. Resolve contact before the physics
        // guard remembers this as its last safe pose.
        sim.resize(rx,rz);floating?.settle(sim.fish);
        const reach=f.length*.40+.1;
        choose(type);miniatures.warm();feed(f.x+Math.sin(f.h)*reach,f.z+Math.cos(f.h)*reach);
      }}));
  }
  view.dataset.ready='true';raf=requestAnimationFrame(update);return true;
}
function pondUnavailable(){
  document.querySelector('#unavailable').hidden=false;
  document.dispatchEvent(new Event('pond:unavailable'));
}
try{if(!run())pondUnavailable();}
catch(err){pondUnavailable();console.error('The pond could not start.',err);}
