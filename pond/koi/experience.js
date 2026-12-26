import {phoneLayout} from './phone-layout.mjs';
import {attachWaterline,touchWater} from './waterline.js?v=tide-1';
import {installRoleDetails} from './role-details.js?v=tide-1';
const trigger=document.querySelector('.experience-trigger');
const panel=document.getElementById('experience-panel');
const body=panel.querySelector('.experience-body');
// Only the pond draws an animated waterline around the panel.
if(document.getElementById('pond-surface'))attachWaterline(panel,-1);

const main=document.querySelector('main');
const closer=panel.querySelector('.experience-close');
const dismissRoleDetails=installRoleDetails(panel);

let edgeEnabled=false,readingPosition=0,edgeTimer;
const mouseHover=matchMedia('(any-hover: hover)');
let triggerTimer,openedFromTrigger=false;
function cancelTrigger(){clearTimeout(triggerTimer);openedFromTrigger=false;}
function cancelEdge(){clearTimeout(edgeTimer);edgeTimer=undefined;}

// A narrower column may wrap the cards differently. Keep a visible piece of
// text at its screen height when the dock toggles, never as a role expands.
const landmarks='h1,#portfolio h2,#portfolio h3,#portfolio h4,.project-details-body section>p,.workbench-images figcaption,.about-jobs button,#all-projects>summary,.work-end a';
let roundTrip=null,unlockFrame=0;
function readingPoint(){
  if(window.scrollY<innerHeight*.5)return null;
  const line=innerHeight*.32;let best=null,distance=Infinity;
  // A grid can become a stack when the dock opens. If two tiles share a
  // baseline, keep the active one in view even when it sits on the right.
  const active=main.querySelectorAll('.tile:is(:focus-within,:has(.project-details-toggle[aria-expanded=true]))');
  const linked=document.getElementById(location.hash.slice(1))?.closest('.tile');
  const scope=[...active,linked].find(tile=>{
    if(!tile)return false;
    const r=tile.getBoundingClientRect();
    return r.top<=line&&r.bottom>=line;
  })||main;
  for(const el of scope.querySelectorAll(landmarks)){
    const r=el.getBoundingClientRect();
    if(!r.height||r.bottom<0||r.top>=innerHeight)continue;
    const d=Math.abs(r.top-line);if(d<distance){distance=d;best={el,top:r.top};}
  }
  if(!best){
    // Deep inside a tall screenshot or a workflow diagram there may be no text.
    for(const el of scope.querySelectorAll('.workbench-images img,.project-workflow iframe,.work-piece>figure,.tile-front>figure')){
      const r=el.getBoundingClientRect();if(r.height&&r.top<=line&&r.bottom>line)return {el,top:line,fraction:(line-r.top)/r.height};
    }
  }
  return best;
}
// Measure just once on either side of a dock change. Animating the column's
// width itself reflows every heading and rebuilds the glyph atlas each frame.
const quiet=matchMedia('(prefers-reduced-motion: reduce)');
const moving=new Set();
const carried='#pond-hint,.pond-hero h1,.sound,.scroll-cue,.drawer-toggle,.work-intro,.work-piece>figure,.work-copy,.work-piece>.waterline,.project-details-body,#all-projects>summary,.resume,.work-end';
function captureReading(){
  const old=new Map();
  if(!quiet.matches&&!phoneLayout.matches){
    for(const el of main.querySelectorAll(carried)){
      const rect=el.getBoundingClientRect();
      if(rect.width&&rect.bottom>0&&rect.top<innerHeight)old.set(el,rect);
    }
  }
  // Sample the interpolated position before aborting an interrupted slide.
  for(const animation of moving)animation.cancel();
  moving.clear();
  return old;
}
function carryReading(old,side){
  if(!old.size)return;
  const duration=side?230:170;
  const targets=[...old].map(([el,before])=>[el,before,el.getBoundingClientRect()]);
  for(const [el,before,after] of targets){
    if(!after.width||!after.height)continue;
    const isSurface=el.matches('figure,.waterline');
    const center=el.matches('#pond-hint,.pond-hero h1,.scroll-cue,.work-end')||isSurface;
    const dx=before.left-after.left+(center?(before.width-after.width)/2:0);
    const dy=before.top-after.top+(isSurface?(before.height-after.height)/2:0);
    // A mobile-style layout switch may move media to a different row.
    // Never sweep it across the copy in that case.
    if(Math.abs(dy)>90)continue;
    const scale=isSurface?before.width/after.width:1;
    const from={translate:dx+'px '+dy+'px'};
    if(isSurface)from.scale=scale+' '+before.height/after.height;
    const animation=el.animate([from,{translate:'0px 0px',...(isSurface?{scale:'1 1'}:{})}],
      {duration,easing:'cubic-bezier(.333333,0,.666667,1)'});
    moving.add(animation);
    animation.onfinish=animation.oncancel=()=>moving.delete(animation);
  }
}
quiet.addEventListener('change',()=>{if(quiet.matches)captureReading();});
function syncReadingView(){
  const side=panel.open&&!phoneLayout.matches;main.inert=panel.open&&phoneLayout.matches;
  if(side===main.hasAttribute('data-side-dock'))return;
  const original=window.scrollY,anchor=readingPoint(),before=captureReading();
  document.documentElement.setAttribute('data-dock-reflow','');cancelAnimationFrame(unlockFrame);
  main.toggleAttribute('data-side-dock',side);
  let target=original;
  if(!side&&roundTrip&&Math.abs(original-roundTrip.docked)<2)target=roundTrip.original;
  else if(anchor){
    const r=anchor.el.getBoundingClientRect();target=window.scrollY+r.top+(anchor.fraction||0)*r.height-anchor.top;
  }
  window.scrollTo({top:target,behavior:'instant'});
  carryReading(before,side);
  roundTrip=side?{original,docked:window.scrollY}:null;
  // The browser may anchor to the translated top edge of a resized video.
  // Keep our reading anchor in charge through the last frame of the slide.
  function release(){
    if(moving.size)unlockFrame=requestAnimationFrame(release);
    else document.documentElement.removeAttribute('data-dock-reflow');
  }
  unlockFrame=requestAnimationFrame(release);
}
phoneLayout.addEventListener('change',syncReadingView);

function toggle(open,fromHover=false){
  cancelEdge();cancelTrigger();
  if(document.querySelector('dialog:modal'))return;
  const resume=fromHover&&edgeEnabled;
  if(!fromHover)edgeEnabled=open;
  if(open===panel.open)return;
  // An edge peek preserves pinned notes and the reader's place.
  if(open&&!resume)dismissRoleDetails();
  const focusInPanel=panel.contains(document.activeElement);
  document.dispatchEvent(new Event('pondlayoutchange'));
  if(!open)readingPosition=body.scrollTop;
  // A non-modal dialog can open on hover without taking keyboard focus.
  panel.inert=!open;panel.open=open;syncReadingView();
  touchWater(trigger,.44);
  if(open)body.scrollTop=resume?readingPosition:0;
  trigger.setAttribute('aria-expanded',String(open));
  if(!fromHover||(!open&&focusInPanel))(open?closer:trigger).focus({preventScroll:true});
}
trigger.addEventListener('pointerenter',e=>{
  if(panel.open||e.pointerType!=='mouse'||e.buttons||phoneLayout.matches)return;
  cancelTrigger();
  triggerTimer=setTimeout(()=>{
    if(phoneLayout.matches||document.querySelector('dialog:modal'))return;
    toggle(true,true);edgeEnabled=true;openedFromTrigger=true;
  },160);
});
trigger.addEventListener('pointerleave',cancelTrigger);
trigger.addEventListener('pointerdown',()=>clearTimeout(triggerTimer));
window.addEventListener('blur',cancelTrigger);
trigger.addEventListener('click',e=>{
  if(e.detail&&openedFromTrigger&&panel.open){openedFromTrigger=false;return;}
  toggle(!panel.open);
});
closer.addEventListener('click',()=>toggle(false));
// Only arm the edge after the visitor opts in to Work experience. The gap
// beside the panel stays neutral so a slight wobble won't hide it.
document.addEventListener('pointermove',e=>{
  if(phoneLayout.matches||!edgeEnabled||!mouseHover.matches||e.pointerType!=='mouse'||e.buttons){
    cancelEdge();return;
  }
  if(panel.open){
    // A small mouse movement must not interrupt someone tabbing through jobs.
    if(e.target.closest?.('.pond-contact,dialog')||panel.matches(':has(:focus-visible)'))return;
    if(e.clientX>panel.getBoundingClientRect().right+12)toggle(false,true);
  }else if(e.clientX>=0&&e.clientX<=16){
    if(edgeTimer===undefined&&!document.querySelector('dialog:modal'))edgeTimer=setTimeout(()=>toggle(true,true),125);
  }else cancelEdge();
},{passive:true});
document.addEventListener('pointerout',e=>{if(!e.relatedTarget)cancelEdge();});
document.addEventListener('pointerdown',cancelEdge,{passive:true});
window.addEventListener('blur',cancelEdge);
phoneLayout.addEventListener('change',cancelEdge);
phoneLayout.addEventListener('change',cancelTrigger);
mouseHover.addEventListener('change',cancelEdge);
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&edgeEnabled&&!e.defaultPrevented&&!document.querySelector('dialog:modal,#feed-drawer:not([hidden]),.copy-feedback[data-manual]')){
    if(panel.open)e.preventDefault();
    toggle(false);
  }
});
