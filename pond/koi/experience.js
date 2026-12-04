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
const sideDock=matchMedia('(min-width:740px), (min-width:600px) and (max-height:470px)');
let triggerTimer,openedFromTrigger=false;
function cancelTrigger(){clearTimeout(triggerTimer);}
function cancelEdge(){clearTimeout(edgeTimer);edgeTimer=undefined;}

function syncReadingView(){main.inert=panel.open&&phoneLayout.matches;}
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
  if(panel.open||e.pointerType!=='mouse'||e.buttons||phoneLayout.matches||!sideDock.matches)return;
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
  if(phoneLayout.matches||!edgeEnabled||!mouseHover.matches||!sideDock.matches||e.pointerType!=='mouse'||e.buttons){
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
sideDock.addEventListener('change',cancelEdge);
mouseHover.addEventListener('change',cancelEdge);
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&edgeEnabled&&!e.defaultPrevented&&document.getElementById('feed-drawer').hidden){
    if(panel.open)e.preventDefault();
    toggle(false);
  }
});
