// Scroll the actual reading surface so the water and the headings travel together.
export function easeStage(t){return t*t*(3-2*t);}
const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
const blocked=t=>!!t?.closest?.('#feed-drawer,dialog,iframe,select,textarea,input,[contenteditable=true],[role=dialog]');
export function installStages(win,doc){
  const pond=doc.querySelector('#pond'),recent=doc.querySelector('#portfolio'),view=doc.querySelector('.water-view');
  if(!pond||!recent||!view)return;
  const nav=doc.querySelector('.pond-contact');
  const chapters=[recent,doc.querySelector('#ai-games'),doc.querySelector('#resume')].filter(Boolean);
  const reduced=win.matchMedia('(prefers-reduced-motion: reduce)'),clock=()=>win.performance.now();
  const y=()=>win.scrollY,h=()=>win.innerHeight;
  const scroll=top=>win.scrollTo({top,behavior:'instant'});
  const outside=t=>doc.fullscreenElement||blocked(t)||!!t?.closest?.('.work-piece:has(.project-details-toggle[aria-expanded=true]),#resume:has(.about-jobs button[aria-expanded=true])');
  function position(el){
    if(el===pond)return 0;
    const navBottom=nav?.getBoundingClientRect().bottom??0;
    const inset=el===recent?0:Math.max(clamp(h()*.105,18,92),navBottom+12);
    return clamp(y()+el.getBoundingClientRect().top-inset,0,Math.max(0,doc.scrollingElement.scrollHeight-h()));
  }
  // Only take over within a short approach to a chapter. Articles, galleries,
  // expanded roles and the archive never contribute positions.
  function destination(sign,reach,pos=y()){
    const first=position(recent);
    if(sign>0&&pos<first-3)return recent;
    if(sign<0&&pos>3&&pos<=first+3)return pond;
    const ordered=sign>0?chapters:[...chapters].reverse();
    return ordered.find(el=>{const gap=(position(el)-pos)*sign;return gap>3&&gap<=reach;});
  }
  const approach=()=>clamp(h()*.18,55,140);
  let frame=0,flight=null,lastStep=-1,landed=-Infinity,arrivalSign=0,lastWheel=-Infinity,wheelDir=0,sum=0;
  let touch=null,coastDir=0,coastY=0,coastUntil=0,swipedUntil=0;
  function stop(){if(frame)win.cancelAnimationFrame(frame);frame=0;flight=null;coastDir=0;}
  function go(el,{focus=false,link=false}={}){
    stop();const delta=position(el)-y(),began=clock();
    const duration=clamp(530*Math.sqrt(Math.abs(delta)/Math.max(1,h())),185,570);
    const shouldFocus=focus||(el!==pond&&pond.contains(doc.activeElement));
    arrivalSign=Math.sign(delta);
    function finish(){
      scroll(position(el));if(link&&win.location.hash!=='#'+el.id)win.history.pushState(null,'','#'+el.id);
      if(shouldFocus){const target=el===pond&&!view.hidden?view:el;if(!target.hasAttribute('tabindex'))target.tabIndex=-1;target.focus({preventScroll:true});}
      flight=null;frame=0;landed=clock();
    }
    if(reduced.matches||Math.abs(delta)<2){finish();return;}
    flight=tick;let prev=0;
    function tick(now){
      lastStep=now;
      const t=clamp((now-began)/duration,0,1);
      if(t>=1||reduced.matches){finish();return;}
      const k=easeStage(t),pos=y();scroll(pos+(position(el)-pos)*(k-prev)/(1-prev));prev=k;
      frame=win.requestAnimationFrame(tick);
    }
    frame=win.requestAnimationFrame(tick);
  }
  doc.addEventListener('click',e=>{
    if(e.detail>0&&clock()<swipedUntil&&view.contains(e.target)){e.preventDefault();e.stopImmediatePropagation();return;}
    const l=e.target.closest?.('a[href="#portfolio"],a[href="#pond"]');
    if(!l||e.button!==0||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey||e.defaultPrevented)return;
    e.preventDefault();go(l.hash==='#pond'?pond:recent,{focus:true,link:true});
  },true);
  win.addEventListener('wheel',e=>{
    if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.defaultPrevented||outside(e.target)||!e.cancelable)return;
    const d=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?h():1),sign=Math.sign(d),now=clock();
    if(!sign||Math.abs(e.deltaY)<Math.abs(e.deltaX))return;
    const fresh=sign!==wheelDir||now-lastWheel>95;
    if(fresh)sum=0;wheelDir=sign;lastWheel=now;coastDir=0;
    if(flight&&sign!==arrivalSign)stop();
    if(flight||(!fresh&&sign===arrivalSign&&now-landed<65)){e.preventDefault();return;}
    const dest=destination(sign,Math.max(approach(),Math.abs(d)));
    if(!dest){sum=0;return;}
    e.preventDefault();sum+=Math.abs(d);if(sum>=6){sum=0;go(dest);}
  },{passive:false});
  win.addEventListener('touchstart',e=>{
    touch=null;coastDir=0;
    if(e.touches.length!==1||outside(e.target))return;
    if(flight)stop();
    const f=e.touches[0];touch={x:f.clientX,y:f.clientY,start:y(),sign:0,used:false,native:false};
  },{passive:true});
  win.addEventListener('touchmove',e=>{
    if(!touch||e.touches.length!==1){touch=null;return;}
    const c=touch,dx=e.touches[0].clientX-c.x,dy=e.touches[0].clientY-c.y;
    if(c.used){if(e.cancelable)e.preventDefault();return;}
    if(Math.abs(dx)>8&&Math.abs(dx)>1.2*Math.abs(dy)){touch=null;return;}
    if(Math.abs(dy)<2||Math.abs(dy)<1.15*Math.abs(dx))return;
    c.sign=-Math.sign(dy);
    if(c.native)return;
    const dest=destination(c.sign,approach(),c.start);
    if(!dest||!e.cancelable){c.native=true;return;}
    e.preventDefault();if(Math.abs(dy)>=14){c.used=true;go(dest);}
  },{passive:false});
  win.addEventListener('touchend',()=>{
    if(touch?.used)swipedUntil=clock()+320;
    // Native touch momentum can carry a swipe much farther than the finger.
    // Catch an approaching heading during that coast, never while reading a card.
    if(touch?.native&&touch.sign){coastDir=touch.sign;coastY=y();coastUntil=clock()+900;}
    touch=null;
  },{passive:true});
  win.addEventListener('touchcancel',()=>{touch=null;coastDir=0;},{passive:true});
  function coast(){
    if(!coastDir||flight||clock()>coastUntil)return;
    const pos=y(),d=pos-coastY;if(Math.abs(d)<1)return;
    const prev=coastY;coastY=pos;
    if(Math.sign(d)!==coastDir||Math.abs(d)>h()*.7){coastDir=0;return;}
    const dest=destination(coastDir,Math.abs(d)+approach()*.7,prev);
    // A link, scrollbar drag or fast flick can already have cleared a chapter.
    // Never pull the document backwards to a heading it has passed.
    if(dest){if((position(dest)-pos)*coastDir>=0)go(dest);else coastDir=0;}
  }
  win.addEventListener('scroll',coast,{passive:true});
  win.addEventListener('keydown',e=>{
    if(['Escape','Home','End','Tab'].includes(e.key)){stop();return;}
    if(e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey||outside(e.target)||doc.querySelector('dialog:modal'))return;
    if(e.target.closest?.('a,button,summary,video,audio')&&(e.key===' '||e.target.closest?.('video,audio')&&!['PageDown','PageUp'].includes(e.key)))return;
    const down=e.key==='PageDown'||(!e.shiftKey&&(e.key==='ArrowDown'||e.key===' '));
    const up=e.key==='PageUp'||e.key==='ArrowUp'||(e.shiftKey&&e.key===' ');if(!down&&!up)return;
    if(flight){e.preventDefault();return;}
    const dest=destination(down?1:-1,e.key.startsWith('Arrow')?approach():h()*.87);
    if(dest){e.preventDefault();if(!e.repeat)go(dest,{focus:true});}
  });
  doc.addEventListener('pondlayoutchange',()=>{stop();touch=null;sum=0;});win.addEventListener('popstate',stop);
  doc.documentElement.classList.add('pond-stages');
  // Let the renderer advance the scroll before drawing the water. Keep the
  // independent callback for slow startup, WebGL fallback and plain documents.
  return now=>{
    if(!flight||now===lastStep)return;
    win.cancelAnimationFrame(frame);flight(now);
  };
}
export const advanceStage=typeof window==='undefined'?null:installStages(window,document);
