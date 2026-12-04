// Move the real document so the pond camera, the text, and the scrollbar travel together.
export function easeStage(t){return t*t*(3-2*t);}
export function installStages(win,doc){
  const pond=doc.querySelector('#pond'),work=doc.querySelector('#portfolio'),view=doc.querySelector('.water-view');
  if(!pond||!work||!view)return;
  const reduced=win.matchMedia('(prefers-reduced-motion: reduce)');
  const main=doc.querySelector('main'),pane=()=>doc.querySelector('#experience-panel[open]')?main:null;
  const yPos=()=>pane()?.scrollTop??win.scrollY,height=()=>pane()?.clientHeight??win.innerHeight;
  const scroll=options=>(pane()||win).scrollTo(options);
  const clock=()=>win.performance.now(),edge=()=>work.getBoundingClientRect().top-(pane()?.getBoundingClientRect().top??0)+yPos();
  const at=(el)=>el===pond?0:edge();
  const blocked=target=>!!target?.closest?.('#feed-drawer,dialog,video,audio,input,textarea,select,[contenteditable=true],[role=dialog]');
  const control=target=>!!target?.closest?.('a,button,summary');
  let frame=0,flight=null,contact=null,swipedUntil=0;
  let lastWheel=-Infinity,prevSign=0,wheelSum=0,tail=0;
  function stop(){if(frame)win.cancelAnimationFrame(frame);frame=0;flight=null;}
  function go(el,{focus=false,link=false}={}){
    stop();
    const start=yPos(),delta=at(el)-start;
    const moveFocus=focus||(el===work?pond:work).contains(doc.activeElement);
    const duration=Math.max(360,Math.min(880,730*Math.sqrt(Math.abs(delta)/Math.max(1,edge()))));
    const began=clock();
    function finish(){
      scroll({top:at(el),behavior:'instant'});
      if(link&&win.location.hash!=='#'+el.id)win.history.pushState(null,'','#'+el.id);
      if(moveFocus)(el===pond?view:work).focus({preventScroll:true});
      flight=null;frame=0;
    }
    if(reduced.matches||Math.abs(delta)<2){finish();return;}
    flight=el;
    function tick(now){
      const t=Math.min(1,(now-began)/duration);
      if(t>=1||reduced.matches){finish();return;}
      scroll({top:start+(at(el)-start)*easeStage(t),behavior:'instant'});
      frame=win.requestAnimationFrame(tick);
    }
    frame=win.requestAnimationFrame(tick);
  }
  doc.addEventListener('click',e=>{
    if(e.detail>0&&clock()<swipedUntil&&view.contains(e.target)){
      e.preventDefault();e.stopImmediatePropagation();return;
    }
    const l=e.target.closest?.('a[href="#portfolio"],a[href="#pond"]');
    if(!l||e.button!==0||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey||e.defaultPrevented)return;
    e.preventDefault();tail=0;go(l.hash==='#pond'?pond:work,{focus:true,link:true});
  },true);
  // Consume the tail of the triggering trackpad gesture so it cannot carry the
  // visitor beyond the heading. A fresh wheel gesture inside the gallery is native.
  win.addEventListener('wheel',e=>{
    if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.defaultPrevented||blocked(e.target)||!e.cancelable)return;
    const units=e.deltaMode===1?16:e.deltaMode===2?height():1;
    const d=e.deltaY*units,sign=Math.sign(d),now=clock();
    if(!sign||Math.abs(e.deltaY)<Math.abs(e.deltaX))return;
    const fresh=now-lastWheel>150||sign!==prevSign;
    if(fresh){wheelSum=0;tail=0;}
    lastWheel=now;prevSign=sign;
    if(flight||tail===sign){e.preventDefault();tail=sign;return;}
    const y=yPos(),seam=edge();
    // Travelling back through the work: stop at its heading before entering the pond.
    if(sign<0&&y>seam+2&&y+d<=seam){
      e.preventDefault();tail=sign;go(work);return;
    }
    const dest=sign>0&&y<seam-2?work:sign<0&&y<=seam+2&&y>2?pond:null;
    if(!dest)return;
    e.preventDefault();wheelSum+=Math.abs(d);
    if(wheelSum>=22){wheelSum=0;tail=sign;go(dest);}
  },{passive:false});
  win.addEventListener('touchstart',e=>{
    contact=null;tail=0;
    if(e.touches.length!==1||blocked(e.target)||control(e.target))return;
    const first=e.touches[0],y=yPos();
    contact={x:first.clientX,y:first.clientY,pond:y<edge()-2,workTop:Math.abs(y-edge())<=2,used:false};
  },{passive:true});
  win.addEventListener('touchmove',e=>{
    if(!contact||e.touches.length!==1){contact=null;return;}
    const c=contact,dx=e.touches[0].clientX-c.x,dy=e.touches[0].clientY-c.y;
    if(c.used){if(e.cancelable)e.preventDefault();return;}
    if(Math.abs(dy)<3||Math.abs(dy)<1.2*Math.abs(dx))return;
    // From the opening either vertical flick advances, including a literal
    // downward swipe. At Recent work an upward finger drag scrolls the cards.
    const dest=c.pond?work:c.workTop&&dy>0?pond:null;
    if(!dest||!e.cancelable)return;
    e.preventDefault();
    if(Math.abs(dy)>=38){c.used=true;go(dest);}
  },{passive:false});
  function endTouch(){if(contact?.used)swipedUntil=clock()+420;contact=null;}
  win.addEventListener('touchend',endTouch,{passive:true});
  win.addEventListener('touchcancel',endTouch,{passive:true});
  win.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&flight){stop();return;}
    if(e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey||blocked(e.target)||control(e.target))return;
    const down=e.key==='PageDown'||(!e.shiftKey&&(e.key==='ArrowDown'||e.key===' '));
    const up=e.key==='PageUp'||e.key==='ArrowUp'||(e.shiftKey&&e.key===' ');
    const y=yPos(),dest=down&&y<edge()-2?work:up&&y>2&&y<=edge()+2?pond:null;
    if(dest){e.preventDefault();if(!e.repeat&&flight!==dest)go(dest,{focus:true});}
  });
  doc.addEventListener('pondlayoutchange',()=>{stop();tail=0;contact=null;wheelSum=0;});
  win.addEventListener('popstate',stop);
  doc.documentElement.classList.add('pond-stages');
}
if(typeof window!=='undefined')installStages(window,document);
