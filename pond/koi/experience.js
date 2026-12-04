import {attachWaterline} from './waterline.js?v=clear-1';
import {installRoleDetails} from './role-details.js';
const trigger=document.querySelector('.experience-trigger');
const panel=document.getElementById('experience-panel');
const body=panel.querySelector('.experience-body');
// Keep a single rim across opens, separate from the numbered project cards.
attachWaterline(panel,-1);

const main=document.querySelector('main');
const closer=panel.querySelector('.experience-close');
const dismissRoleDetails=installRoleDetails(panel);

// Keep the same project in view when a change in column width rewraps the cards.
function viewAnchor(){
  const top=panel.open?main.getBoundingClientRect().top:0;
  const items=main.querySelectorAll('#pond,.work-intro,.work-piece,#all-projects>summary,#resume,.work-end');
  for(const item of items){
    const r=item.getBoundingClientRect();
    if(r.height&&r.bottom>top+1)return {item,portion:(top-r.top)/r.height};
  }
}
let edgeEnabled=false,readingPosition=0,edgeTimer;
const mouseHover=matchMedia('(any-hover: hover)');
const sideDock=matchMedia('(min-width:740px), (min-width:600px) and (max-height:470px)');
function cancelEdge(){clearTimeout(edgeTimer);edgeTimer=undefined;}

function toggle(open,fromHover=false){
  cancelEdge();
  if(!fromHover)edgeEnabled=open;
  if(open===panel.open)return;
  dismissRoleDetails();
  const anchor=viewAnchor();
  const focusInPanel=panel.contains(document.activeElement);
  document.dispatchEvent(new Event('pondlayoutchange'));
  if(!open)readingPosition=body.scrollTop;
  // A non-modal dialog can open on hover without taking keyboard focus.
  panel.open=open;
  if(open)body.scrollTop=fromHover?readingPosition:0;
  trigger.setAttribute('aria-expanded',String(open));
  if(anchor){
    const r=anchor.item.getBoundingClientRect(),top=open?main.getBoundingClientRect().top:0;
    const y=(open?main.scrollTop:window.scrollY)+r.top-top+anchor.portion*r.height;
    (open?main:window).scrollTo({top:y,behavior:'instant'});
  }
  if(!fromHover||(!open&&focusInPanel))(open?closer:trigger).focus({preventScroll:true});
}
trigger.addEventListener('click',()=>toggle(!panel.open));
closer.addEventListener('click',()=>toggle(false));
// Only arm the edge after the visitor opts in to Work experience. The gap
// beside the panel stays neutral so a slight wobble won't hide it.
document.addEventListener('pointermove',e=>{
  if(!edgeEnabled||!mouseHover.matches||!sideDock.matches||e.pointerType!=='mouse'||e.buttons){
    cancelEdge();return;
  }
  if(panel.open){
    if(e.clientX>=main.getBoundingClientRect().left&&!e.target.closest?.('.pond-contact,.role-popover'))toggle(false,true);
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
