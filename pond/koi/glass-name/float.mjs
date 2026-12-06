// The same, centered Marcellus contours define the bevels and the physical edges.
// Distances and velocities below are in pond units; glyph coordinates are font ems.
import {glyphs} from './glyphs.mjs';
import {koiOverlap} from '../koi-spacing.mjs';
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
export const bevel=.014;
const edgeCache=new WeakMap();
function glyphEdges(g){
  let edges=edgeCache.get(g);
  if(edges)return edges;
  edges=[];
  for(const ring of g.rings)for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const [x,y]=ring[j],[x1,y1]=ring[i],vx=x1-x,vy=y1-y;
    edges.push({x,y,vx,vy,inv:1/(vx*vx+vy*vy||1),slope:vy?vx/vy:0,
      xmin:Math.min(x,x1),xmax:Math.max(x,x1),ymin:Math.min(y,y1),ymax:Math.max(y,y1)});
  }
  edgeCache.set(g,edges);return edges;
}
export function faceDistance(g,x,y,out){
  let min=Infinity,ex=0,ey=0,inside=false;
  for(const e of glyphEdges(g)){
    if(y>=e.ymin&&y<e.ymax&&x<e.x+(y-e.y)*e.slope)inside=!inside;
    const bx=Math.max(e.xmin-x,0,x-e.xmax),by=Math.max(e.ymin-y,0,y-e.ymax);
    if(bx*bx+by*by>=min)continue;
    const t=clamp(((x-e.x)*e.vx+(y-e.y)*e.vy)*e.inv,0,1),qx=e.x+t*e.vx,qy=e.y+t*e.vy;
    const sq=(x-qx)**2+(y-qy)**2;if(sq<min){min=sq;ex=qx;ey=qy;}
  }
  const raw=Math.sqrt(min),sign=inside?-1:1;
  out.d=sign*raw-bevel;out.nx=raw>1e-8?(x-ex)*sign/raw:0;out.ny=raw>1e-8?(y-ey)*sign/raw:1;
  out.x=ex;out.y=ey;return out;
}
const fast=(f,t)=>(f.effect==='comet'||f.effect==='spicy')&&f.meal===f.effect&&f.until>t;
// Is there open water on a straight leg of the route? Corners are for planning
// only. Contact is tested against the individual strokes and their holes.
function crosses(x,z,tx,tz,b){
  let lo=0,hi=1;
  for(const [p,v,a,c] of [[x,tx-x,b.l,b.r],[z,tz-z,b.t,b.b]]){
    if(Math.abs(v)<1e-7){if(p<a||p>c)return false;continue;}
    const u=(a-p)/v,w=(c-p)/v;lo=Math.max(lo,Math.min(u,w));hi=Math.min(hi,Math.max(u,w));
  }
  return lo<=hi;
}
function course(x,z,tx,tz,boxes,rx,rz){
  const clear=(a,b)=>!boxes.some(box=>crosses(a[0],a[1],b[0],b[1],box));
  const start=[x,z],raw=[tx,tz];
  // Pellets can sit just inside the fish-clearance margin. Plan to the open
  // water beside a pellet, then leave the margin on the final short approach.
  function exit(p){
    const b=boxes.find(b=>p[0]>b.l&&p[0]<b.r&&p[1]>b.t&&p[1]<b.b);
    if(!b)return p;
    const a=[[p[0],b.t-.17],[p[0],b.b+.17],[b.l-.15,p[1]],[b.r+.15,p[1]]]
      .filter(v=>Math.abs(v[0])<rx+.01&&Math.abs(v[1])<rz+.01);
    return a.sort((a,c)=>Math.hypot(a[0]-p[0],a[1]-p[1])-Math.hypot(c[0]-p[0],c[1]-p[1]))[0]||p;
  }
  const target=exit(raw),out=exit(start);
  if(Math.hypot(tx-x,tz-z)<1.18&&clear(out,target))return null;
  if(out!==start)return out;
  if(clear(start,target))return target===raw||Math.hypot(target[0]-x,target[1]-z)<.40?null:target;
  const nodes=[start,target];
  for(const b of boxes)for(const nx of [b.l-.08,b.r+.08])for(const nz of [b.t-.08,b.b+.08]){
    if(Math.abs(nx)<=rx&&Math.abs(nz)<=rz)nodes.push([nx,nz]);
  }
  const cost=nodes.map(()=>Infinity),used=new Set(),via=[];cost[0]=0;
  while(true){
    let i=-1;for(let j=0;j<nodes.length;j++)if(!used.has(j)&&cost[j]<Infinity&&(i<0||cost[j]<cost[i]))i=j;
    if(i===-1)return null;if(i===1){while(via[i]!==0)i=via[i];return nodes[i];}
    used.add(i);
    for(let j=1;j<nodes.length;j++)if(!used.has(j)&&clear(nodes[i],nodes[j])){
      const d=cost[i]+Math.hypot(nodes[i][0]-nodes[j][0],nodes[i][1]-nodes[j][1]);if(d<cost[j]){cost[j]=d;via[j]=i;}
    }
  }
}
export function createNameFloat(){
  const letters=[],words=[{},{}];let pen=0,word=0,lo=Infinity,hi=-Infinity;
  for(const char of 'Stefan Sun'){
    const g=glyphs[char];if(char!==' '){
      const base=pen+g.mid[0];lo=Math.min(lo,base-g.size[0]/2);hi=Math.max(hi,base+g.size[0]/2);
      letters.push({char,g,base,word,dx:0,dz:0,vx:0,vz:0,angle:0,spin:0,rock:0,tip:0,bob:0});
    }else word++;
    pen+=g.advance+.033;
  }
  const width=hi-lo;for(const l of letters)l.base-=(hi+lo)*.5;
  let em=1,homeX=0,rx=8,rz=5,clock=0,reduced=false,bumpCount=0,pulse=null,active=false,enabled=true;
  const local={},near={},best={},candidate={};
  function place(){
    for(const w of words)Object.assign(w,{l:Infinity,r:-Infinity,t:Infinity,b:-Infinity});
    for(let i=0;i<letters.length;i++){
      const l=letters[i],phase=i*.69;
      l.x=homeX+em*l.base+l.dx;l.z=em*(.353-l.g.mid[1])+l.dz;
      l.bob=reduced?0:em*(.021*Math.sin(clock*1.12+phase*.67)+.005*Math.sin(clock*1.77+phase));
      l.c=Math.cos(l.angle);l.s=Math.sin(l.angle);
      l.hw=em*(Math.abs(l.c)*l.g.size[0]*.5+Math.abs(l.s)*l.g.size[1]*.5+bevel);
      l.hh=em*(Math.abs(l.s)*l.g.size[0]*.5+Math.abs(l.c)*l.g.size[1]*.5+bevel);
      const w=words[l.word];w.l=Math.min(w.l,l.x-l.hw);w.r=Math.max(w.r,l.x+l.hw);
      w.t=Math.min(w.t,l.z-l.hh);w.b=Math.max(w.b,l.z+l.hh);
    }
  }
  function layout(xWidth,zHeight,center,nameWidth){
    rx=xWidth;rz=zHeight;homeX=center;const old=em;em=nameWidth/width;
    for(const l of letters){l.dx*=em/old;l.dz*=em/old;l.vx*=em/old;l.vz*=em/old;}
    active=true;place();
  }
  function navigation(pad){
    const [a,b]=words.map(w=>({l:w.l-pad,r:w.r+pad,t:w.t-pad,b:w.b+pad}));
    return a.r+.16>=b.l?[{l:a.l,r:b.r,t:Math.min(a.t,b.t),b:Math.max(a.b,b.b)}]:[a,b];
  }
  function foodDistance(f,x,z){
    const straight=Math.hypot(x-f.x,z-f.z);
    if(!active||!enabled||fast(f,clock))return straight;
    const goal=course(f.x,f.z,x,z,navigation(f.length*.29+.07),rx+.14,rz+.14);
    return goal?Math.hypot(goal[0]-f.x,goal[1]-f.z)+Math.hypot(goal[0]-x,goal[1]-z):straight;
  }
  function openGoal(goal,f){
    if(!active||!enabled)return goal;
    for(const b of navigation(f.length*.58+.15))if(goal[0]>b.l&&goal[0]<b.r&&goal[1]>b.t&&goal[1]<b.b){
      return [goal[0],clamp(goal[1]<(b.b+b.t)*.5?b.t-.16:b.b+.16,-rz,rz)];
    }
    return goal;
  }
  function nearest(x,z,reach,out){
    let min=reach;out.letter=null;
    for(const l of letters){
      const dx=x-l.x,dz=z-l.z;if(Math.abs(dx)>l.hw+reach||Math.abs(dz)>l.hh+reach)continue;
      faceDistance(l.g,(l.c*dx-l.s*dz)/em,-(l.s*dx+l.c*dz)/em,local);
      const d=local.d*em;if(d>=min)continue;min=d;out.letter=l;out.d=d;
      out.nx=l.c*local.nx-l.s*local.ny;out.nz=-l.s*local.nx-l.c*local.ny;
      out.x=x-d*out.nx;out.z=z-d*out.nz;
    }
    return !!out.letter;
  }
  function advance(dt,t,quiet){
    clock=t;reduced=quiet;if(!active||!enabled)return;
    // The spring anchors travel with the surface current. Neighboring strokes
    // follow the same swell with a short lag, leaving the word readable.
    const swellX=quiet?0:em*(.16*Math.sin(t*.49)+.055*Math.sin(t*.83));
    const swellZ=quiet?0:em*.105*Math.sin(t*.57);
    for(const [i,l] of letters.entries()){
      const phase=i*.29;
      const x=swellX+(quiet?0:em*.023*Math.sin(t*.84-phase));
      const z=swellZ+(quiet?0:em*.052*Math.sin(t*.93-phase));
      const yaw=quiet?0:.032*Math.sin(t*.77-phase);
      l.vx+=(1.75*(x-l.dx)-1.58*l.vx)*dt;l.vz+=(1.75*(z-l.dz)-1.58*l.vz)*dt;
      l.dx=clamp(l.dx+l.vx*dt,-em*.40,em*.40);l.dz=clamp(l.dz+l.vz*dt,-em*.67,em*.67);
      l.spin+=(3.2*(yaw-l.angle)-2.0*l.spin)*dt;l.angle=clamp(l.angle+l.spin*dt,-.27,.27);
      l.tip+=(-15*l.rock-2.6*l.tip)*dt;l.rock=clamp(l.rock+l.tip*dt,-.19,.19);
    }
    // Transfer a sideways nudge to the adjoining letters instead of stacking them.
    for(let pass=0;pass<3;pass++)for(let i=1;i<letters.length;i++){
      const a=letters[i-1],b=letters[i];if(Math.abs(a.z-b.z)>em*.63)continue;
      const gap=em*(b.base-a.base)+b.dx-a.dx-a.hw-b.hw;
      if(gap<em*.009){const d=(em*.009-gap)*.5;a.dx-=d;b.dx+=d;
        if(a.vx>b.vx){const v=(a.vx+b.vx)*.5;a.vx=v;b.vx=v;}}
    }
    place();
  }
  function duck(f,delay){
    if(clock<(f.diveUntil||0)||f.glassDive>.1)return;
    f.diveAt=clock+delay;f.diveUntil=f.diveAt+1.35;
    f.diveHeading=f.h;
  }
  function swimDepth(f,dt){
    if(!enabled)return 0;
    // A koi noses the floating letter, banks, then slips below the surface.
    // Stay down until the whole fish clears the letter before rising again.
    if(f.glassDive>.56&&clock>=(f.diveUntil||0)&&touch(f,0,false,true)>.0001)f.diveUntil=clock+.25;
    const diving=clock>=f.diveAt&&clock<f.diveUntil;
    f.glassDive=clamp((f.glassDive||0)+(diving?2.25:-1.30)*dt,0,1);
    const k=f.glassDive;return -.67*k*k*(3-2*k);
  }
  function steer(f,desired,t){
    f.glassBrake=1;f.glassTurn=0;
    if(!active||!enabled)return desired;
    if(f.glassDive>.16){
      // Keep moving through the water below the type. Blend back into the
      // existing route as the fish rises instead of sending it back to shore.
      const weight=f.food ? .32 :Math.min(.84,f.glassDive);
      return desired+wrap(f.diveHeading-desired)*weight;
    }
    if(t<f.reboundUntil){
      const weight=clamp((f.reboundUntil-t)/.16,0,1);
      f.glassTurn=3;
      return desired+wrap(f.rebound-desired)*weight;
    }
    if(fast(f,t))return desired;
    const target=f.food?[f.food.x,f.food.z]:f.goal;if(!target)return desired;
    let route=f.food?f.nameRoute:null;
    if(f.food&&(!route||route.tx!==target[0]||route.tz!==target[1]||t>route.until)){
      const boxes=navigation(f.length*.29+.07);
      const goal=course(f.x,f.z,...target,boxes,rx+.08,rz+.08);
      route=f.nameRoute={goal,tx:target[0],tz:target[1],until:t+.36};
    }
    if(route?.goal&&Math.hypot(f.x-route.goal[0],f.z-route.goal[1])>.10){
      desired=Math.atan2(route.goal[0]-f.x,route.goal[1]-f.z);
    }
    // If a wave, another fish or a moving letter narrows the planned route,
    // turn away before the nose reaches the glass.
    const reach=f.length*.48+.24+Math.min(.42,f.speed*.21);
    if(nearest(f.x+Math.sin(f.h)*reach,f.z+Math.cos(f.h)*reach,f.length*.38,near)){
      const risk=clamp(1-near.d/(f.length*.38),0,1);
      f.glassBrake=1-(f.food ? .16 : .045)*risk;f.glassTurn=(f.food?3.9:1.4)*risk;
    }
    const lead=f.length*.45+.19,px=f.x+Math.sin(desired)*lead,pz=f.z+Math.cos(desired)*lead;
    if(nearest(px,pz,f.length*.34,near)){
      const hunger=f.food&&Math.hypot(f.food.x-f.x,f.food.z-f.z)<1.2?.30:1;
      const w=clamp((f.length*.34-near.d)/(f.length*.32),0,1)*hunger*(f.food?1:.24);
      desired=Math.atan2(Math.sin(desired)+near.nx*w*2.15,Math.cos(desired)+near.nz*w*2.15);
    }
    return desired;
  }
  function dropPoint(x,z){
    if(!active||!enabled||!nearest(x,z,.40,near))return [x,z];
    // Let a pellet landing on a stroke slip into reachable water alongside it.
    for(let d=.10;d<2.8;d+=.12)for(let k=0;k<16;k++){
      const a=k*Math.PI/8,px=x+d*Math.sin(a),pz=z+d*Math.cos(a);
      if(Math.abs(px)<=rx&&Math.abs(pz)<=rz&&!nearest(px,pz,.40,near))return [px,pz];
    }
    return [x,z];
  }
  const discs=[[.30,.142],[.09,.238],[-.16,.147],[-.46,.117]];
  function touch(f,dt,move=true,atSurface=false){
    if(!active||!enabled||(!atSurface&&f.glassDive>.56))return 0;
    const h=f.h+(f.yaw||0),s=Math.sin(h),c=Math.cos(h),len=f.length;
    if(Math.abs(f.z)>em*1.7+len||Math.abs(f.x-homeX)>em*width*.5+len+em)return 0;
    let worst=0;
    for(const [along,r] of discs){
      const tail=along<-.4?len*(.080*Math.sin(f.wag-5.3)-.10*f.bend):0;
      const px=f.x+s*len*along+c*tail,pz=f.z+c*len*along-s*tail,R=r*len+.035;
      if(nearest(px,pz,R,candidate)&&R-candidate.d>worst){worst=R-candidate.d;Object.assign(best,candidate);}
    }
    if(worst<=0||!move)return worst;
    if(clock-(f.lastGlassContact??-100)>.095)f.contactSince=clock;
    f.lastGlassContact=clock;
    if(clock-f.contactSince>.18)duck(f,0);
    const l=best.letter,nx=best.nx,nz=best.nz;
    const incoming=-((s*f.speed-l.vx)*nx+(c*f.speed-l.vz)*nz);
    const boosted=fast(f,clock),approach=-f.speed*(s*nx+c*nz);
    // A passing koi can brush the glass without food. Let the rush after a
    // fast pellet carry more momentum, and ignore letters drifting into a still fish.
    if(approach>.055&&incoming>(reduced?.075:.105)&&clock-(f.glassHitAt??-100)>(boosted?.65:1.15)&&clock-(l.hitAt??-100)>.36){
      const force=(boosted?clamp(incoming*.81,.64,2.45):clamp(incoming*.70,.18,.58))*(reduced?.52:1);
      l.vx=clamp(l.vx-nx*force,-2.5,2.5);l.vz=clamp(l.vz-nz*force,-2.5,2.5);
      const lever=((best.x-l.x)*nz-(best.z-l.z)*nx)/em;
      l.spin=clamp(l.spin+lever*force*1.8,-1.1,1.1);l.tip=clamp(l.tip-force*(.35+.16*nz),-1,1);
      pulse={x:best.x,z:best.z,letter:l.char,type:boosted?f.effect:'cruise',boosted,strength:force};bumpCount++;
      f.glassHitAt=l.hitAt=clock;
      // Preserve tangential velocity during a graze. A nose-on fish pushes
      // the letter forward, then carries on underneath it without a U-turn.
      const tangent=s*nz-c*nx;
      const side=Math.abs(tangent)>.08?Math.sign(tangent):(f.id%2?1:-1);
      f.rebound=Math.atan2(side*nz+.17*nx,-side*nx+.17*nz);
      f.reboundUntil=clock+.34;
      if(approach>f.speed*.66||boosted)duck(f,.07);
    }
    // Share the first correction with the floating stroke so the swimmer
    // keeps some forward travel even on a nearly perpendicular approach.
    let yieldDist=0;
    if(dt>0&&approach>.06&&incoming>.06&&Math.abs(l.dx)<.37*em&&Math.abs(l.dz)<.61*em){
      yieldDist=Math.min(worst*.73,dt*approach*.86,.042);
      l.dx-=nx*yieldDist;l.dz-=nz*yieldDist;place();
    }
    const delta=Math.min(worst-yieldDist+.0003,.075);
    f.x+=nx*delta;f.z+=nz*delta;
    return worst;
  }
  // A turn can wedge a fin between two serifs with opposite normals. Find
  // the nearest position that clears both strokes and the other fish. This
  // also keeps the first layout and phone rotations from spawning a koi
  // inside a letter. The usual glancing collision only needs touch().
  function settle(fish,maxRange=3.6){
    if(!active||!enabled)return;
    for(const f of fish){
      if(touch(f,0,false)<.0015)continue;
      const x=f.x,z=f.z,side=z<0?Math.PI:0;
      let ok=false;
      for(let r=.008;r<maxRange&&!ok;r=r*1.35+.008)for(let i=0;i<20;i++){
        const a=side+Math.ceil(i/2)*(i%2?1:-1)*Math.PI/10;
        f.x=x+Math.sin(a)*r;f.z=z+Math.cos(a)*r;
        if(Math.abs(f.x)>rx+.12||Math.abs(f.z)>rz+.12||touch(f,0,false)>.0004)continue;
        if(fish.some(o=>o!==f&&koiOverlap(f,o)>.0003))continue;
        ok=true;f.nameRoute=null;break;
      }
      if(!ok){f.x=x;f.z=z;}
    }
  }
  // The reef is concave. Save the valid pose before each substep so fish
  // cannot tunnel into a bowl in a letter, or pop across it when turning.
  const previous=[],letterBefore=[];
  const shapeKeys=['x','z','h','wag','bend','yaw'];
  function remember(fish){
    if(!enabled)return;
    for(const f of fish){const p=previous[f.id]??={};for(const k of shapeKeys)p[k]=f[k]||0;}
    for(let i=0;i<letters.length;i++){
      const v=letterBefore[i]??={},l=letters[i];v.dx=l.dx;v.dz=l.dz;v.angle=l.angle;
    }
  }
  const proposals=[];
  function guard(fish,dt){
    if(!enabled)return;
    const clear=f=>touch(f,0,false)<.0014&&!fish.some(o=>o!==f&&koiOverlap(f,o)>.0014);
    const within=(f,p,r)=>Math.hypot(f.x-p.x,f.z-p.z)<=r;
    if(fish.every(f=>within(f,previous[f.id],.085+f.speed*dt*1.5)&&clear(f)))return;
    for(const f of fish){
      const to=proposals[f.id]??={};for(const k of shapeKeys)to[k]=f[k]||0;
      Object.assign(f,previous[f.id]);
    }
    // Start from the last valid arrangement. One wedged koi must never stop
    // the others. Only a letter that actually moved into a resting body yields.
    for(let i=0;i<letters.length;i++){
      let obstacle=null;
      for(const f of fish)if(touch(f,0,false)>.0014){obstacle=best.letter;break;}
      if(!obstacle)break;
      const old=letterBefore[letters.indexOf(obstacle)];
      obstacle.dx=old.dx;obstacle.dz=old.dz;obstacle.angle=old.angle;
      obstacle.vx*=.90;obstacle.vz*=.90;place();
    }
    for(const f of fish){
      const p=previous[f.id],to=proposals[f.id],reach=.085+f.speed*dt*1.5;
      const dx=to.x-p.x,dz=to.z-p.z,n=Math.hypot(dx,dz),d=Math.min(n,reach*.91);
      let moved=false;
      for(const a of [1,.62,.28,0]){
        for(const k of ['wag','bend','yaw','h'])f[k]=p[k]+(to[k]-p[k])*a;
        const cx=p.x+(n?dx/n*d*a:0),cz=p.z+(n?dz/n*d*a:0);
        for(const r of [0,reach*.22,reach*.50,reach*.78]){
          for(let j=0;j<(r?16:1);j++){
            const theta=Math.ceil(j/2)*(j%2?1:-1)*Math.PI/8+Math.atan2(dx,dz);
            f.x=cx+r*Math.sin(theta);f.z=cz+r*Math.cos(theta);
            if(Math.abs(f.x)>rx+.12||Math.abs(f.z)>rz+.12||!within(f,p,reach)||!clear(f))continue;
            moved=true;break;
          }
          if(moved)break;
        }
        if(moved)break;
      }
      if(!moved)Object.assign(f,p);
      if(n>.013&&Math.hypot(f.x-p.x,f.z-p.z)<.003&&clock>=(f.reboundUntil||0)){
        // Point back towards open water, away from the narrow gap.
        f.rebound=Math.atan2(.56*Math.sin(f.h),f.z<0?-1:1);
        f.reboundUntil=clock+.22;duck(f,0);
      }
    }
  }
  return {letters,layout,advance,steer,openGoal,dropPoint,foodDistance,touch,nearest,settle,remember,guard,swimDepth,
    setEnabled(on){enabled=on;},
    takeRipple(){const p=pulse;pulse=null;return p;},
    get em(){return em;},get center(){return homeX;},get width(){return em*width;},get bumps(){return bumpCount;}};
}
