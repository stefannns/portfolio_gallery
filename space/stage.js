import {advanceStage} from '../pond/koi/stages.mjs?v=tide-1';
import {group,clamp,smooth,mix,renderer,loadForms} from './clay.js';
import {lightCrew} from './toy.js';
import {workSky} from './work-sky.js';
import {crew,saucer,nameplate} from './travelers.js';
import {scenery} from './scenery.js';
import {fleet} from './fleet.js';
import {belt,makeSeed,growWorld} from './planets.js';
import {sky,halo} from './sky.js';
import {effects} from './effects.js';
import {phoneLayout} from '../pond/koi/phone-layout.mjs';

const {sin,cos,min,max,PI}=Math;
const hero=document.querySelector('.space-hero');
const host=document.querySelector('#solar-system');
const view=hero.querySelector('.water-view');
const status=hero.querySelector('#space-status');
const reduced=matchMedia('(prefers-reduced-motion:reduce)');
const stillTime=1.55;

export async function start({foley,connectPlant,available,backgroundStill}){
  const screen=renderer(host);
  const forms=loadForms();
  const background=sky();
  const root=group(screen.scene);
  const seed=makeSeed(root);
  const shared=group(screen.scene);
  const distant=[0,3,2,1].map(i=>growWorld(shared,i,true));
  const rings=belt(shared);
  const ships=[];
  const backdrop=scenery(root,distant,rings);
  const fly=fleet(ships,distant);
  const browse=workSky(distant,rings,ships);
  await forms;
  const fx=effects(host,root);
  const sign=nameplate(root);
  // The detailed surface and its fracture data are prepared only once.
  const globes=[];
  function build(i){
    const g=growWorld(root,i);
    g.world.visible=false;
    globes[i]=g;
    return g;
  }
  const idle=window.requestIdleCallback||((fn)=>setTimeout(fn,65));
  let workReflow=false;
  function prepareCrew(){
    if(ships.length)return;
    for(const args of crew)ships.push(saucer(shared,...args));
    lightCrew(ships).then(()=>{workReflow=true;});
  }
  function prepareNext(){
    const index=iteration%4;
    if(!globes[index])idle(()=>{
      if(!globes[index]&&!play&&scrollY<innerHeight)build(index);
    });
  }
  new ResizeObserver(()=>{workReflow=true}).observe(document.getElementById('portfolio'));
  let w,h,offset,cueY=-1,dirty=true,directionX=0,directionY=0,lookX=0,lookY=0;
  function size(){
    w=host.clientWidth;h=host.clientHeight;
    screen.fit(w,h);background.resize(w,h);fx.fit(w,h);
    dirty=false;
  }
  window.addEventListener('resize',()=>{dirty=true});
  new ResizeObserver(()=>{dirty=true}).observe(host);
  let play=null,iteration=0,reply=null,wasSeen=true;
  const phase=(t,at,end)=>smooth(at,end,t);
  function plant(point){
    const x=clamp(point.x),y=clamp(point.y);
    if(play){
      reply={at:performance.now(),x,y};
      play.pulse=play.t;
      play.speed=min(1.74,play.speed+.245);
      return;
    }
    const index=iteration++%4,world=globes[index]||build(index);
    play={x,y,t:0,pulse:-1,speed:1,world,index};
    hero.dataset.story='plant';
    status.textContent='A seed is growing into '+world.label+'.';
  }
  // The hand is empty once a seed is planted. Touch needs no hover pose.
  let cursor=null,lean=0,pointerDirty=false;
  function leave(){
    pointerDirty=!!cursor;cursor=null;lean=0;
    delete view.dataset.sowing;
    directionX=directionY=0;
  }
  view.addEventListener('pointermove',e=>{
    if(e.pointerType!=='mouse'||scrollY>h*.24)return;
    pointerDirty=true;
    const rect=view.getBoundingClientRect();
    if(!cursor)cursor={x:e.clientX,y:e.clientY};
    lean=clamp(.5+(e.clientX-cursor.x)*.02)*1.2-.6;
    cursor.x=e.clientX;cursor.y=e.clientY;
    if(!view.dataset.sowing)view.dataset.sowing='ready';
    directionX=2*(e.clientX-rect.left)/rect.width-1;
    directionY=1-2*(e.clientY-rect.top)/rect.height;
  });
  view.addEventListener('pointerleave',leave);
  view.addEventListener('pointercancel',leave);
  window.addEventListener('blur',leave);
  window.addEventListener('scroll',leave,{passive:true});
  function tickStory(dt){
    if(!play)return;
    const prev=play.t;
    play.t+=dt*play.speed;
    const t=play.t;
    if(scrollY<h*.64)foley.update(t,prev);
    const state=t<.56?'plant':t<2.44?'grow':t<4.28?'arrive':t<5.3?'zap':t<6.36?'burst':'return';
    if(hero.dataset.story!==state){
      hero.dataset.story=state;
      if(state==='arrive')status.textContent='A capybara, a cat and a dachshund are flying in.';
      if(state==='burst')status.textContent=reduced.matches?'The planet explodes into spinning fragments.':'The planet bursts, scattering the letters of Stefan Sun before they fly back together.';
    }
    if(t>=7.08){
      play.world.world.visible=false;
      play=null;
      delete hero.dataset.story;
      prepareNext();
      status.textContent='Click or tap to grow another world.';
    }
  }

  // Author the scene in CSS pixels with one camera. All foreground objects move
  // with the document, while the distant nebula lags behind the scroll.
  let last=performance.now(),elapsed=0;
  function drawWork(){
    root.visible=false;
    shared.position.set(0,0,0);
    browse(w,h,reduced.matches?stillTime:elapsed,lastScroll,background.ctx,reduced.matches);
  }
  // Don't run the GPU beneath a movie or a full-screen viewer.
  const panel=document.getElementById('experience-panel');
  let covered=false,contextLost=false;
  function checkVisibility(){
    const next=!!(document.fullscreenElement||document.querySelector('dialog:modal')||(phoneLayout.matches&&panel.open));
    if(covered&&!next)workReflow=dirty=true;
    covered=next;
  }
  new MutationObserver(checkVisibility).observe(document.body,{attributes:true,attributeFilter:['open'],subtree:true});
  phoneLayout.addEventListener('change',checkVisibility);
  document.addEventListener('fullscreenchange',checkVisibility);
  checkVisibility();
  screen.gl.domElement.addEventListener('webglcontextlost',event=>{
    event.preventDefault();contextLost=true;host.hidden=true;available(false);leave();
  });
  screen.gl.domElement.addEventListener('webglcontextrestored',()=>{
    contextLost=host.hidden=false;available(true);dirty=true;
    document.documentElement.classList.add('sculpted');
  });
  function animate(now){
    advanceStage?.(now);
    if(contextLost||covered){last=now;requestAnimationFrame(animate);return}
    if(!dirty&&now>last&&now-last<14&&scrollY===lastScroll){requestAnimationFrame(animate);return}
    const dt=min(.10,max(0,(now-last)/1000));
    last=now;
    const resized=dirty;
    if(dirty)size();
    const still=backgroundStill();
    const drift=still?0:1;
    if(!still)elapsed+=dt;
    // Pause holds the current positions. Only reduced motion changes the choreography.
    const t=reduced.matches?stillTime:elapsed;
    const scroll=max(0,scrollY);
    const crossing=scroll/h;
    const seen=crossing<1;
    const lift=scroll+h*.705*smooth(.54,1,crossing);
    if((!seen||crossing>.005||play?.t>=2)&&!ships.length)prepareCrew();
    if(scroll!==lastScroll||resized)hero.toggleAttribute('data-away',scroll>h*.24);
    const a=still?1:1-Math.exp(-dt*6.2);
    const left=hero.getBoundingClientRect().left;
    const reflow=offset!==left;
    if(offset===undefined||Math.abs(offset-left)<.2)offset=left;
    offset=mix(offset,left,still?1:1-Math.exp(-dt*12));
    const W=w-offset,mid=offset+.5*W;
    const ratio=W/h;
    const portrait=smooth(1.285,1.19,ratio);
    const narrow=smooth(1.19,.614,ratio);
    const unit=min(h,W/.926);
    if(!still||reduced.matches){
      lookX=mix(lookX,directionX*drift,a);lookY=mix(lookY,directionY*drift,a);
    }
    tickStory(dt);
    const age=play?.t??-1;
    const open=phase(age,0,.718)*(1-phase(age,6.19,7.064));
    const shock=phase(age,5.29,5.39)*(1-phase(age,5.4,6.14));
    const squirm=phase(age,4.31,5.289)*(1-phase(age,5.31,5.6));
    const throb=play?max(0,1-(age-play.pulse)/.445):0;
    const active=play!==null;
    const shake=drift*unit*.0034*squirm;
    if(!seen){
      if(workReflow||wasSeen||resized||reflow||scroll!==lastScroll||still!==wasQuiet||(!still&&now-lastSkyFrame>=30)){
        if(wasSeen)fx.begin(scroll,now,background.ctx);
        lastSkyFrame=now;
        workReflow=false;
        lastScroll=scroll;
        background.update(t,scroll,0,0,0,true);
        drawWork();
        host.style.opacity='.89';
        if(wasSeen)hero.style.setProperty('--cue-alpha',0);
        screen.draw();
      }
      lastScroll=scroll;wasSeen=false;wasQuiet=still;
      requestAnimationFrame(animate);return;
    }
    if(still&&wasSeen&&!active&&!lastActive&&!resized&&!reflow&&scroll===lastScroll&&wasQuiet&&!pointerDirty){requestAnimationFrame(animate);return}
    pointerDirty=false;
    root.visible=rings.visible=true;
    for(const p of distant)p.world.visible=true;
    lastScroll=scroll;lastActive=active;wasSeen=true;wasQuiet=still;
    root.position.set(0,lift,0);
    shared.position.copy(root.position);
    host.style.opacity=String(1-.11*smooth(.21,1,crossing));
    // Hand off from the small navigation label to the heading in the page.
    hero.style.setProperty('--cue-alpha',1-smooth(.025,.26,crossing));
    background.update(t,scroll,lookX,lookY,open*(1-smooth(.34,.98,crossing)),still);
    const bg=background.ctx;
    fx.begin(lift,now,bg);

    // The distant worlds stay behind the type at every point in their path.
    const extent=(wide,tall)=>mix(wide,tall,portrait);
    const cx=play?offset+play.x*W:mid;
    const cy=play?play.y*h:h/2;
    const radius=min(h*.196,W*.233,344);
    const titleWidth=min(W*extent(.528,.848-.116*(1-narrow)),h*.985);
    backdrop({w:W,h,left:offset,x:lookX,y:lookY,t,scroll:lift,quiet:reduced.matches,portrait,
      bg,cx,cy,radius,open,titleWidth});
    sign.title.scale.setScalar(titleWidth/sign.width);
    sign.title.position.set(mid,h*.555,-31);
    sign.update(reduced.matches?-1:age-5.3,cx,h-cy,radius,W,h,play?.index);

    const seedSize=min(18,max(12,unit*.018));
    const labelY=Math.round(h*.445+titleWidth*.078+min(32,max(14,h*.032)));
    if(cueY!==labelY){
      hero.style.setProperty('--cue-y',labelY+'px');cueY=labelY;
    }
    const planting=active&&age<.991;
    seed.visible=planting||(!active&&cursor!==null);
    lean*=Math.exp(-dt*7);
    if(seed.visible){
      const dx=planting?cx:cursor.x;
      const dy=planting?cy:cursor.y+scroll;
      const pop=planting?(1+1.27*sin(PI*age))*(1-phase(age,.557,.987)):1;
      const r=seedSize*pop;
      seed.position.set(dx,h-dy,704);
      seed.scale.setScalar(r);
      seed.rotation.set(.1,.14*sin(t*1.82),-.146+(planting?sin(age*PI)*.453:-lean*drift));
      halo(bg,dx,dy-lift,r*3.45,'#d1ff88',.338);
    }
    let orbitRadius=radius;
    if(play){
      const {world}=play;
      world.world.visible=age>.538&&age<7.02;
      if(world.world.visible){
        const s=phase(age,.54,2.352);
        const swell=.106+.894*(s+.142*sin(s*PI))+.064*sin(s*PI*3)*s;
        const hit=1+.062*throb+.016*sin(age*39)*squirm-.075*phase(age,4.967,5.209)+.177*phase(age,5.21,5.3);
        const r=radius*swell*hit;
        orbitRadius=r;
        // Hold the click exactly, even at an edge. Depth keeps the whole
        // planted planet in front of the title regardless of its size.
        world.world.position.set(cx+shake*cos(age*91),h-cy+shake*sin(age*73),524);
        world.world.scale.set(r*(1+.034*sin(4*PI*s)),r*(1-.065*sin(4*PI*s)),r);
        world.update(age,reduced.matches);
        if(age<5.3){
          halo(bg,cx,cy-lift,r*1.915,'#6dcaff',.452);
          halo(bg,cx,cy-lift,r*1.752,'#ffaf43',.64*squirm);
        }
      }
      if(age<.57)fx.ripple(cx,cy,61*unit/780,age);
      fx.burst(cx,cy,radius,age-5.3,world.chips,reduced.matches);
    }
    if(reply){
      const d=(now-reply.at)/1000;
      if(d>.575)reply=null;
      else fx.ripple(offset+W*reply.x,reply.y*h,unit*.073,d);
    }
    fly({left:offset,titleWidth,w:W,h,cx,cy,radius,age,t,quiet:reduced.matches,fx,sky:bg,scroll:lift,shock:shock*drift,orbitRadius});
    screen.draw(crossing>.005?drawWork:null);
    requestAnimationFrame(animate);
  }
  let lastScroll=-1,lastActive=false,wasQuiet=false,lastSkyFrame=0;
  connectPlant(plant);
  animate(last);
  document.documentElement.classList.add('sculpted');
  document.documentElement.classList.remove('plant-pending');
  // Leave the first paint free of work on offscreen actors and future worlds.
  requestAnimationFrame(()=>idle(()=>{
    prepareCrew();
    prepareNext();
  }));
}
