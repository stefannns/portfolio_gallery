// A single, reversible disclosure motion for role notes and project case studies.
// Finish at natural height so loaded videos, galleries and type can keep reflowing.
export function detailReveal(button,box){
  let active=null,open=false;
  box.hidden=true;box.inert=true;
  button.setAttribute('aria-controls',box.id);button.setAttribute('aria-expanded','false');
  return function set(next,instant=false){
    if(open===next&&!(instant&&active))return;
    if(!instant)document.dispatchEvent(new Event('pondlayoutchange'));
    const from=box.hidden?0:box.getBoundingClientRect().height;
    const opacity=box.hidden?0:Number(getComputedStyle(box).opacity);
    active?.cancel();active=null;open=next;button.setAttribute('aria-expanded',String(open));
    if(!open&&box.contains(document.activeElement))button.focus({preventScroll:true});
    box.inert=!open;box.hidden=false;
    const finish=()=>{box.hidden=!open;box.removeAttribute('data-animating');active=null;};
    if(instant||matchMedia('(prefers-reduced-motion: reduce)').matches||!box.animate){finish();return;}
    box.setAttribute('data-animating','');
    const to=open?box.getBoundingClientRect().height:0;
    const motion=box.animate([{height:from+'px',opacity},{height:to+'px',opacity:open?1:0}],
      {duration:180,easing:'cubic-bezier(.22,.7,.25,1)',fill:'both'});
    active=motion;
    motion.onfinish=()=>{if(active!==motion)return;finish();motion.cancel();};
  };
}
