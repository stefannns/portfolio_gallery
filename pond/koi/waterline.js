// One continuous meniscus. The tint and rim share a path, so no second edge
// appears on curves or while a touch wave crosses the corner.
const NS='http://www.w3.org/2000/svg', tau=Math.PI*2;
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
export function attachWaterline(card,i){
  const svg=document.createElementNS(NS,'svg');
  svg.classList.add('waterline');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');
  const id='water-rim-'+i;
  svg.innerHTML=`<defs><linearGradient id="${id}" x1="0" y1="0" x2=".76" y2="1">
    <stop stop-color="#def4e8" stop-opacity=".49"/><stop offset=".27" stop-color="#a3d4c4" stop-opacity=".24"/>
    <stop offset=".58" stop-color="#7caaab" stop-opacity=".16"/><stop offset="1" stop-color="#deedd4" stop-opacity=".33"/>
  </linearGradient><linearGradient id="${id}-depth" x2=".6" y2="1">
    <stop stop-color="#092d33" stop-opacity=".11"/><stop offset=".54" stop-color="#123c3c" stop-opacity=".16"/>
    <stop offset="1" stop-color="#092e32" stop-opacity=".21"/>
  </linearGradient></defs><path class="water-rim" fill="url(#${id}-depth)" stroke="url(#${id})" stroke-width="1.1" stroke-linejoin="round"/> `;
  card.prepend(svg);
  const path=svg.querySelector('path'),phase=i*2.41+.26;
  let pts=[],perimeter=0,w=0,h=0,wave=null,raf=0,last=0;
  function geometry(){
    w=card.clientWidth;h=card.clientHeight;if(!w||!h)return;
    svg.setAttribute('viewBox',`0 0 ${w} ${h}`);
    const inset=4,r=Math.min(w*.065,h*.18,30),l=inset,t=inset,b=h-inset,e=w-inset;
    pts=[];perimeter=0;
    function add(x,y,nx,ny){if(pts.length){const p=pts.at(-1);perimeter+=Math.hypot(x-p.x,y-p.y);}pts.push({x,y,nx,ny,s:perimeter});}
    function line(x,y,x2,y2,nx,ny){const n=Math.ceil(Math.hypot(x2-x,y2-y)/15);for(let j=0;j<n;j++)add(x+(x2-x)*j/n,y+(y2-y)*j/n,nx,ny);}
    function arc(cx,cy,a){for(let j=0;j<10;j++){const k=a+Math.PI/2*j/10,nx=Math.cos(k),ny=Math.sin(k);add(cx+r*nx,cy+r*ny,nx,ny);}}
    line(l+r,t,e-r,t,0,-1);arc(e-r,t+r,-Math.PI/2);line(e,t+r,e,b-r,1,0);arc(e-r,b-r,0);
    line(e-r,b,l+r,b,0,1);arc(l+r,b-r,Math.PI/2);line(l,b-r,l,t+r,-1,0);arc(l+r,t+r,Math.PI);
    perimeter+=Math.hypot(pts[0].x-pts.at(-1).x,pts[0].y-pts.at(-1).y);wave=null;draw(0);
  }
  function draw(time){
    const age=wave?Math.max(0,(time-wave.start)/1000):0;
    const curve=pts.map(({x,y,nx,ny,s})=>{
      const angle=s/perimeter*tau;
      let d=.55*Math.sin(3*angle+phase)+.23*Math.cos(6*angle-phase);
      if(wave){
        let dist=Math.abs(s-wave.s);dist=Math.min(dist,perimeter-dist);
        const trail=dist-age*425;
        d+=2.4*Math.exp(-1.8*age-trail*trail/(2*67*67))*Math.cos(trail/22);
      }
      return [x+nx*d,y+ny*d];
    });
    // Quadratics through adjacent midpoints have a shared tangent at every join.
    const mid=(a,b)=>((a[0]+b[0])*.5).toFixed(2)+' '+((a[1]+b[1])*.5).toFixed(2);
    let d='M'+mid(curve.at(-1),curve[0]);
    for(let i=0;i<curve.length;i++){const q=curve[i];d+='Q'+q[0].toFixed(2)+' '+q[1].toFixed(2)+' '+mid(q,curve[(i+1)%curve.length]);}
    path.setAttribute('d',d+'Z');
  }
  function step(now){
    raf=0;if(!wave)return;
    if(reduced.matches||document.hidden||now-wave.start>=1700){wave=null;draw(0);return;}
    if(now-last>=33){draw(now);last=now;}
    raf=requestAnimationFrame(step);
  }
  function disturb(e){
    if(reduced.matches||!pts.length)return;
    const rect=card.getBoundingClientRect(),x=e.clientX==null?w*.29:e.clientX-rect.left,y=e.clientY==null?0:e.clientY-rect.top;
    let best=Infinity,origin=0;for(const p of pts){const d=(p.x-x)**2+(p.y-y)**2;if(d<best){best=d;origin=p.s;}}
    wave={s:origin,start:performance.now()};if(!raf)raf=requestAnimationFrame(step);
  }
  new ResizeObserver(geometry).observe(card);
  card.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse')disturb(e);});
  card.addEventListener('pointerdown',e=>{if(e.pointerType!=='mouse')disturb(e);},{passive:true});
  card.addEventListener('focusin',e=>{if(e.target.matches(':focus-visible'))disturb(e);});
}
