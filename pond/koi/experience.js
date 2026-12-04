import {phoneLayout} from './phone-layout.mjs';
import {attachWaterline} from './waterline.js?v=meniscus-2';
import {installRoleDetails} from './role-details.js?v=stable-expand-1';
const trigger=document.querySelector('.experience-trigger');
const panel=document.getElementById('experience-panel');
const body=panel.querySelector('.experience-body');
// Keep a single rim across opens, separate from the numbered project cards.
attachWaterline(panel,-1);

const main=document.querySelector('main');
const closer=panel.querySelector('.experience-close');
const dismissRoleDetails=installRoleDetails(panel);

let edgeEnabled=false,readingPosition=0,edgeTimer;
const mouseHover=matchMedia('(any-hover: hover)');
let triggerTimer,openedFromTrigger=false;
function cancelTrigger(){clearTimeout(triggerTimer);}
function cancelEdge(){clearTimeout(edgeTimer);edgeTimer=undefined;}

// A narrower column may wrap the cards differently. Keep a visible piece of
// text at its screen height when the dock toggles, never as a role expands.
const landmarks='h1,#portfolio h2,#portfolio h3,#portfolio h4,.project-details-body section>p,.workbench-images figcaption,.about-jobs button,#all-projects>summary,.work-end a';
let roundTrip=null,unlockFrame=0;
function readingPoint(){
  if(window.scrollY<innerHeight*.5)return null;
  const line=innerHeight*.32;let best=null,distance=Infinity;
  for(const el of main.querySelectorAll(landmarks)){
    const r=el.getBoundingClientRect();
    if(!r.height||r.bottom<0||r.top>=innerHeight)continue;
    const d=Math.abs(r.top-line);if(d<distance){distance=d;best={el,top:r.top};}
  }
  if(!best){
    // Deep inside a tall screenshot or a workflow diagram there may be no text.
    for(const el of main.querySelectorAll('.workbench-images img,.project-workflow iframe,.work-piece>figure')){
      const r=el.getBoundingClientRect();if(r.height&&r.top<=line&&r.bottom>line)return {el,top:line,fraction:(line-r.top)/r.height};
    }
  }
  return best;
}
function syncReadingView(){
  const side=panel.open&&!phoneLayout.matches;main.inert=panel.open&&phoneLayout.matches;
  if(side===main.hasAttribute('data-side-dock'))return;
  const original=window.scrollY,anchor=readingPoint();
  document.documentElement.setAttribute('data-dock-reflow','');cancelAnimationFrame(unlockFrame);
  main.toggleAttribute('data-side-dock',side);
  let target=original;
  if(!side&&roundTrip&&Math.abs(original-roundTrip.docked)<2)target=roundTrip.original;
  else if(anchor){
    const r=anchor.el.getBoundingClientRect();target=window.scrollY+r.top+(anchor.fraction||0)*r.height-anchor.top;
  }
  window.scrollTo({top:target,behavior:'instant'});
  roundTrip=side?{original,docked:window.scrollY}:null;
  unlockFrame=requestAnimationFrame(()=>document.documentElement.removeAttribute('data-dock-reflow'));
}
phoneLayout.addEventListener('change',syncReadingView);

function toggle(open,fromHover=false){
  cancelEdge();cancelTrigger();
  if(!open)openedFromTrigger=false;
  if(!fromHover)edgeEnabled=open;
  if(open===panel.open)return;
  dismissRoleDetails();
  const focusInPanel=panel.contains(document.activeElement);
  document.dispatchEvent(new Event('pondlayoutchange'));
  if(!open)readingPosition=body.scrollTop;
  // A non-modal dialog can open on hover without taking keyboard focus.
  panel.open=open;syncReadingView();
  if(open)body.scrollTop=fromHover?readingPosition:0;
  trigger.setAttribute('aria-expanded',String(open));
  if(!fromHover||(!open&&focusInPanel))(open?closer:trigger).focus({preventScroll:true});
}
trigger.addEventListener('pointerenter',e=>{
  if(panel.open||e.pointerType!=='mouse'||e.buttons||phoneLayout.matches)return;
  cancelTrigger();triggerTimer=setTimeout(()=>{edgeEnabled=true;openedFromTrigger=true;toggle(true,true);},100);
});
trigger.addEventListener('pointerleave',cancelTrigger);
window.addEventListener('blur',cancelTrigger);
trigger.addEventListener('click',()=>{
  if(openedFromTrigger&&panel.open){openedFromTrigger=false;return;}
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
    if(e.clientX>panel.getBoundingClientRect().right+12&&!e.target.closest?.('.pond-contact'))toggle(false,true);
  }else if(e.clientX>=0&&e.clientX<=16){
    if(edgeTimer===undefined)edgeTimer=setTimeout(()=>toggle(true,true),100);
  }else cancelEdge();
},{passive:true});
document.addEventListener('pointerout',e=>{if(!e.relatedTarget)cancelEdge();});
document.addEventListener('pointerdown',cancelEdge,{passive:true});
window.addEventListener('blur',cancelEdge);
phoneLayout.addEventListener('change',cancelEdge);
mouseHover.addEventListener('change',cancelEdge);
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&edgeEnabled&&!e.defaultPrevented&&document.getElementById('feed-drawer').hidden){
    if(panel.open)e.preventDefault();
    toggle(false);
  }
});
