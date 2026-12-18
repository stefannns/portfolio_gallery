import {touchWater} from './waterline.js?v=tide-1';
const reduced=matchMedia('(prefers-reduced-motion: reduce)');

// Interpolate the part that changes size, keeping the title and control fixed.
// The live value is the starting point if the reader changes direction.
export function revealHeight(box){
  let active;
  return function reveal(open,finish,instant=false){
    const start=box.getBoundingClientRect().height;
    const alpha=start?Number(getComputedStyle(box).opacity):0;
    active?.cancel();active=null;
    box.hidden=false;box.inert=!open;
    const complete=()=>{
      box.removeAttribute('data-animating');
      box.hidden=!open;active=null;finish?.();
    };
    if(instant||reduced.matches||!box.animate){complete();return;}
    const end=open?box.getBoundingClientRect().height:0;
    const distance=Math.abs(end-start);
    if(distance<1){complete();return;}
    box.setAttribute('data-animating','');
    const duration=Math.min(280,Math.max(180,145+distance*.16));
    const animation=box.animate([{height:start+'px',opacity:alpha},{height:end+'px',opacity:open?1:0}],
      {duration,easing:'cubic-bezier(.23,.36,.29,1)',fill:'both'});
    active=animation;
    animation.onfinish=()=>{if(active!==animation)return;complete();animation.cancel();};
  };
}
export function detailReveal(button,box){
  const reveal=revealHeight(box);
  let open=false;
  box.hidden=true;box.inert=true;
  button.setAttribute('aria-controls',box.id);button.setAttribute('aria-expanded','false');
  return function set(next,instant=false){
    if(open===next&&!(instant&&box.hasAttribute('data-animating')))return;
    if(!instant){
      document.dispatchEvent(new Event('pondlayoutchange'));
      if(next)touchWater(button,.58);
    }
    open=next;button.setAttribute('aria-expanded',String(open));
    if(!open&&box.contains(document.activeElement))button.focus({preventScroll:true});
    reveal(open,null,instant);
  };
}
