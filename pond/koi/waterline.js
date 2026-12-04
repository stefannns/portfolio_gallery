// Two thin ridges share the project perimeter. A disturbance travels both ways
// from the nearest point on the edge and dies out without moving the content.
const NS='http://www.w3.org/2000/svg', tau=Math.PI*2;
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
export function attachWaterline(card,i){
  const svg=document.createElementNS(NS,'svg');
  svg.classList.add('waterline');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');
  const id='water-rim-'+i;
  svg.innerHTML=`<defs><linearGradient id="${id}" x1="0" y1="0" x2=".8" y2="1">
    <stop stop-color="#f0ffe5"/><stop offset=".17" stop-color="#a3dfce"/>
    <stop offset=".34" stop-color="#5c9c9d"/><stop offset=".53" stop-color="#367478"/>
    <stop offset=".73" stop-color="#8ac9bc"/><stop offset="1" stop-color="#dfefce"/>
  </linearGradient><linearGradient id="${id}-depth" x2=".2" y2="1">
    <stop stop-color="#164541" stop-opacity=".25"/><stop offset=".55" stop-color="#103a39" stop-opacity=".37"/>
    <stop offset="1" stop-color="#082b2c" stop-opacity=".46"/>
  </linearGradient></defs>
  <path fill="url(#${id}-depth)" stroke="#052c32" stroke-opacity=".65" stroke-width="6"/>
  <path fill="none" stroke="url(#${id})" stroke-width="1" opacity=".55"/>
  <path fill="none" stroke="url(#${id})" stroke-width="2.2"/>
  <path class="water-glint" fill="none" stroke="#eeffde" stroke-width="1.45" stroke-linecap="round" pathLength="100" stroke-dasharray="5 .6 1.4 34 3.5 55.5" stroke-dashoffset="${-i*9-3}"/> `;
  card.prepend(svg);
  const paths=[...svg.querySelectorAll('path')],phase=i*2.41+.26;
  let pts=[],perimeter=0,w=0,h=0,wave=null,raf=0,last=0;
  function geometry(){
    w=card.clientWidth;h=card.clientHeight;if(!w||!h)return;
    svg.setAttribute('viewBox',`0 0 ${w} ${h}`);
    const inset=7,r=Math.min(w*.073,h*.06,36),l=inset,t=inset,b=h-inset,e=w-inset;
    pts=[];perimeter=0;
    function add(x,y,nx,ny){if(pts.length){const p=pts.at(-1);perimeter+=Math.hypot(x-p.x,y-p.y);}pts.push({x,y,nx,ny,s:perimeter});}
    function line(x,y,x2,y2,nx,ny){const n=Math.ceil(Math.hypot(x2-x,y2-y)/7);for(let j=0;j<n;j++)add(x+(x2-x)*j/n,y+(y2-y)*j/n,nx,ny);}
    function arc(cx,cy,a){for(let j=0;j<10;j++){const k=a+Math.PI/2*j/10,nx=Math.cos(k),ny=Math.sin(k);add(cx+r*nx,cy+r*ny,nx,ny);}}
    line(l+r,t,e-r,t,0,-1);arc(e-r,t+r,-Math.PI/2);line(e,t+r,e,b-r,1,0);arc(e-r,b-r,0);
    line(e-r,b,l+r,b,0,1);arc(l+r,b-r,Math.PI/2);line(l,b-r,l,t+r,-1,0);arc(l+r,t+r,Math.PI);
    perimeter+=Math.hypot(pts[0].x-pts.at(-1).x,pts[0].y-pts.at(-1).y);wave=null;draw(0);
  }
  function draw(time){
    const age=wave?Math.max(0,(time-wave.start)/1000):0;
    const outline=(offset,layer)=>pts.map(({x,y,nx,ny,s},index)=>{
      const angle=s/perimeter*tau;
      let d=offset+1.65*Math.sin(4*angle+phase)+1.05*Math.cos(9*angle-phase)+layer*.85*Math.sin(13*angle+phase);
      if(wave){
        let dist=Math.abs(s-wave.s);dist=Math.min(dist,perimeter-dist);
        const trail=dist-(age-layer*.048)*450,amp=4.6*Math.exp(-1.15*age);
        d+=amp*Math.exp(-(trail*trail)/(2*69*69))*Math.cos(trail/14);
      }
      return (index?'L':'M')+(x+nx*d).toFixed(1)+' '+(y+ny*d).toFixed(1);
    }).join('')+'Z';
    const inner=outline(-2,0),outer=outline(2.4,1);
    paths[0].setAttribute('d',inner);paths[1].setAttribute('d',outer);paths[2].setAttribute('d',inner);paths[3].setAttribute('d',inner);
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
