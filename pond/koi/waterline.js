// A single contour carries the shadow, glass edge and two travelling glints.
const NS='http://www.w3.org/2000/svg';
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const rims=new WeakMap();
const arrival=new IntersectionObserver(entries=>{
  for(const {target,isIntersecting,boundingClientRect:r} of entries){
    const rim=rims.get(target);
    if(!isIntersecting){rim.inside=false;continue;}
    if(rim.inside)continue;
    rim.inside=true;
    const goingDown=r.top>innerHeight*.35;
    rim.disturb(r.left+r.width*(target.dataset.mediaSide==='right'?.77:.23),goingDown?r.top:r.bottom,.75);
  }
},{rootMargin:'-48px 0px -52px'});

// UI gestures displace the water at the control and travel to the nearest rim.
// This is visual feedback only. It never feeds a koi or intercepts the input.
export function touchWater(control,strength=.53){
  if(reduced.matches||!control)return;
  const r=control.getBoundingClientRect(),x=r.left+r.width*.5,y=r.top+r.height*.5;
  if(!r.width||y<0||y>innerHeight)return;
  const card=control.closest('.work-piece,#resume,#experience-panel');
  rims.get(card)?.disturb(x,y,1);
  document.dispatchEvent(new CustomEvent('pond:touch',{detail:{x,y,strength}}));
}
export function attachWaterline(card,i){
  const svg=document.createElementNS(NS,'svg');
  svg.classList.add('waterline');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');
  const id='water-rim-'+i;
  svg.innerHTML=`<defs><linearGradient id="${id}" x1="0" y1="0" x2=".76" y2="1">
    <stop stop-color="#effff5" stop-opacity=".62"/><stop offset=".16" stop-color="#9acec5" stop-opacity=".28"/>
    <stop offset=".44" stop-color="#b4e7d5" stop-opacity=".14"/><stop offset=".77" stop-color="#8ac8cf" stop-opacity=".28"/>
    <stop offset="1" stop-color="#fff1cc" stop-opacity=".46"/>
  </linearGradient><linearGradient id="${id}-depth" x2=".6" y2="1">
    <stop stop-color="#80b7ad" stop-opacity=".12"/><stop offset=".22" stop-color="#0c3639" stop-opacity=".20"/>
    <stop offset="1" stop-color="#062a32" stop-opacity=".29"/>
  </linearGradient><path id="${id}-path"/></defs>
  <use href="#${id}-path" class="water-rim" fill="url(#${id}-depth)" stroke="url(#${id})" stroke-width="1.2" stroke-linejoin="round"/>
  <g fill="none" stroke-linecap="round" opacity="0">
   ${[1,-1].map(()=>`<g><use href="#${id}-path" stroke="#acefe2" stroke-width="4.2" opacity=".22"/>
     <use href="#${id}-path" stroke="#f9ffde" stroke-width="1.75"/></g>`).join('')}
  </g>`;
  card.prepend(svg);
  const path=svg.querySelector('path'),glints=svg.lastElementChild,phase=i*2.41+.26;
  let pts=[],perimeter=0,w=0,h=0,wave=null,raf=0;
  function geometry(){
    w=card.clientWidth;h=card.clientHeight;if(!w||!h)return;
    svg.setAttribute('viewBox',`0 0 ${w} ${h}`);
    const inset=4,r=Math.min(w*.065,h*.18,30),l=inset,t=inset,b=h-inset,e=w-inset;
    pts=[];perimeter=0;
    function add(x,y,nx,ny){
      const p=pts.at(-1);if(p)perimeter+=Math.hypot(x-p.x,y-p.y);
      const angle=phase+.008*x+.006*y;
      const d=.66*Math.sin(angle)+.29*Math.cos(angle*2.4);
      pts.push({x:x+nx*d,y:y+ny*d,nx,ny,s:perimeter});
    }
    function line(x,y,x2,y2,nx,ny){const n=Math.ceil(Math.hypot(x2-x,y2-y)/17);for(let j=0;j<n;j++)add(x+(x2-x)*j/n,y+(y2-y)*j/n,nx,ny);}
    function arc(cx,cy,a){for(let j=0;j<10;j++){const k=a+Math.PI/2*j/10,nx=Math.cos(k),ny=Math.sin(k);add(cx+r*nx,cy+r*ny,nx,ny);}}
    line(l+r,t,e-r,t,0,-1);arc(e-r,t+r,-Math.PI/2);line(e,t+r,e,b-r,1,0);arc(e-r,b-r,0);
    line(e-r,b,l+r,b,0,1);arc(l+r,b-r,Math.PI/2);line(l,b-r,l,t+r,-1,0);arc(l+r,t+r,Math.PI);
    perimeter+=Math.hypot(pts[0].x-pts.at(-1).x,pts[0].y-pts.at(-1).y);
    // A reveal can change the perimeter on every frame. Retain the point of
    // contact in local pixels so the wave doesn't reset or slide down the card.
    if(wave)wave.s=nearest(wave.x,wave.y);
    draw(performance.now());
  }
  function nearest(x,y){
    let best=Infinity,s=0;
    for(const p of pts){const d=(p.x-x)**2+(p.y-y)**2;if(d<best){best=d;s=p.s;}}
    return s;
  }
  function draw(time){
    const u=wave?Math.min(1,Math.max(0,(time-wave.start)/1250)):0;
    const amount=wave?wave.power*Math.min(1,u*14)*(1-u)**2:0;
    const travel=Math.min(620,perimeter*.43)*u*(1.42-.42*u);
    glints.setAttribute('opacity',amount);
    if(wave)for(const [j,group] of [...glints.children].entries()){
      const s=wave.s+(j?-travel:travel);
      for(const [k,edge] of [...group.children].entries()){
        const len=(k?29:69)*(1+u);
        edge.setAttribute('stroke-dasharray',len+' '+(perimeter-len));
        edge.setAttribute('stroke-dashoffset',len/2-s);
      }
    }
    // Each quadratic meets the next at its midpoint with a shared tangent.
    for(const p of pts){
      const ds=wave?Math.abs(p.s-wave.s):0;
      const off=Math.min(ds,perimeter-ds)-travel;
      const d=amount&&Math.abs(off)<180?3.65*amount*Math.exp(-off*off/5800)*Math.cos(off/22):0;
      p.px=p.x+p.nx*d;p.py=p.y+p.ny*d;
    }
    const mid=(a,b)=>((a.px+b.px)*.5).toFixed(1)+' '+((a.py+b.py)*.5).toFixed(1);
    let d='M'+mid(pts.at(-1),pts[0]);
    for(let j=0;j<pts.length;j++){const q=pts[j];d+='Q'+q.px.toFixed(1)+' '+q.py.toFixed(1)+' '+mid(q,pts[(j+1)%pts.length]);}
    path.setAttribute('d',d+'Z');
  }
  function step(now){
    raf=0;
    if(reduced.matches||document.hidden||!rims.get(card).inside||now-wave.start>=1250){wave=null;draw(0);return;}
    draw(now);raf=requestAnimationFrame(step);
  }
  function disturb(clientX,clientY,power=1){
    if(reduced.matches||!pts.length)return;
    const rect=card.getBoundingClientRect(),x=clientX-rect.left,y=clientY-rect.top;
    wave={s:nearest(x,y),x,y,start:performance.now(),power};
    if(!raf)raf=requestAnimationFrame(step);
  }
  rims.set(card,{disturb,inside:false});
  new ResizeObserver(geometry).observe(card);arrival.observe(card);
  card.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse')disturb(e.clientX,e.clientY);});
  card.addEventListener('pointerdown',e=>{if(e.pointerType!=='mouse')disturb(e.clientX,e.clientY);},{passive:true});
  card.addEventListener('focusin',e=>{if(e.target.matches(':focus-visible')){
    const rect=e.target.getBoundingClientRect();disturb(rect.left,rect.top);
  }});
}
