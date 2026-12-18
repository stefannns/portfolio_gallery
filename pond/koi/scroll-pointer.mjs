// Store viewport coordinates, not a target element: scrolling can move a
// completely different card under a stationary mouse.
export function trackScrollPointer(win,doc){
  let clientX=0,clientY=0,active=false;
  function clear(){active=false;}
  function remember(e){
    if(e.pointerType&&e.pointerType!=='mouse'){clear();return;}
    clientX=e.clientX;clientY=e.clientY;active=true;
  }
  const capture={capture:true,passive:true};
  for(const type of ['pointermove','pointerdown'])win.addEventListener(type,remember,capture);
  win.addEventListener('wheel',e=>{if(!e.ctrlKey&&!e.metaKey)remember(e);},capture);
  doc.documentElement.addEventListener('pointerleave',clear);
  win.addEventListener('blur',clear);
  doc.addEventListener('visibilitychange',()=>{if(doc.hidden)clear();});
  const point={x:0,y:0,clientX:0,clientY:0};
  return bounds=>{
    if(!active||!bounds||!bounds.width||!bounds.height)return null;
    const u=(clientX-bounds.left)/bounds.width,v=(clientY-bounds.top)/bounds.height;
    if(u<0||u>1||v<0||v>1)return null;
    point.x=2*u-1;point.y=2*v-1;point.clientX=clientX;point.clientY=clientY;return point;
  };
}

// Opaque project covers hide the water shader. Carry the first two crests
// across that media only; text, native controls and links keep their behavior.
export function rippleOnCover(doc,pointer){
  const target=doc.elementFromPoint(pointer.clientX,pointer.clientY);
  const frame=target?.closest('.work-piece > figure');
  if(!frame)return;
  const video=frame.querySelector('video');
  if(video&&!video.paused)return;
  const rect=frame.getBoundingClientRect(),ring=doc.createElement('span');
  ring.className='cover-ripple';ring.setAttribute('aria-hidden','true');
  ring.style.left=(pointer.clientX-rect.left)+'px';ring.style.top=(pointer.clientY-rect.top)+'px';
  frame.append(ring);
  ring.animate([{opacity:0,transform:'scale(.035)'},{offset:.14,opacity:.68,transform:'scale(.19)'},
    {offset:.52,opacity:.28,transform:'scale(.59)'},{opacity:0,transform:'scale(1)'}],
    {duration:930,easing:'linear'}).finished.then(()=>ring.remove(),()=>ring.remove());
}
