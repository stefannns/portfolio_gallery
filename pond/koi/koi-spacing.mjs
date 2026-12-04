// In the overhead view the nose is at +.44 lengths, the fins reach .28 to
// either side, and the deforming tail reaches -.63. Pad the outline for the
// small differences in depth, banking and fin movement.
function hull(f){
  const h=f.h+(f.yaw||0),s=Math.sin(h),c=Math.cos(h),l=f.length;
  const tail=l*(.13*Math.sin((f.wag||0)-5.3)-.15*(f.bend||0));
  const ax=s*.16*l,az=c*.16*l,bx=-s*.54*l+c*tail,bz=-c*.54*l-s*tail;
  f.hullX=(ax+bx)/2;f.hullZ=(az+bz)/2;
  f.halfX=(ax-bx)/2;f.halfZ=(az-bz)/2;f.radius=.32*l+.065;
}
// Minimum translation between two rounded line segments. Axes perpendicular
// to either segment cover crossings; endpoint axes cover rounded corners.
function contact(a,b,out){
  const x=b.x+b.hullX-a.x-a.hullX,z=b.z+b.hullZ-a.z-a.hullZ;
  const radius=a.radius+b.radius,ax=a.halfX,az=a.halfZ,bx=b.halfX,bz=b.halfZ;
  if(Math.abs(x)>Math.abs(ax)+Math.abs(bx)+radius||Math.abs(z)>Math.abs(az)+Math.abs(bz)+radius)return 0;
  let best=Infinity;
  for(let i=0;i<6;i++){
    let nx,nz;
    if(i===0){nx=-az;nz=ax;}else if(i===1){nx=-bz;nz=bx;}
    else{const sa=(i&1)?1:-1,sb=(i&2)?1:-1;nx=x+sa*ax+sb*bx;nz=z+sa*az+sb*bz;}
    const m=Math.hypot(nx,nz);if(m<1e-7)continue;nx/=m;nz/=m;
    const dot=x*nx+z*nz,over=radius+Math.abs(ax*nx+az*nz)+Math.abs(bx*nx+bz*nz)-Math.abs(dot);
    if(over<=0)return 0;
    if(over<best){best=over;const side=dot<0?-1:1;out.x=nx*side;out.z=nz*side;}
  }
  return best;
}
// Home swimmers have equal mobility. Decorative swimmers yield to the home
// fish rather than moving a fish away from a pellet during the rendering pass.
export function separateKoi(fish,rx=Infinity,rz=Infinity){
  for(const f of fish)hull(f);
  const n={x:0,z:0};
  for(let pass=0;pass<22;pass++){
    let worst=0;
    for(let i=0;i<fish.length;i++)for(let j=i+1;j<fish.length;j++){
      const a=fish[i],b=fish[j],wa=a.mobility??1,wb=b.mobility??1;
      if(!wa&&!wb)continue;
      const d=contact(a,b,n);if(d<=.0001)continue;
      worst=Math.max(worst,d);const step=(d+.0002)/(wa+wb);
      if(wa){a.x-=n.x*step*wa;a.z-=n.z*step*wa;}
      if(wb){b.x+=n.x*step*wb;b.z+=n.z*step*wb;}
    }
    if(Number.isFinite(rx))for(const f of fish){
      const x=Math.max(-rx,Math.min(rx,f.x)),z=Math.max(-rz,Math.min(rz,f.z));
      worst=Math.max(worst,Math.abs(x-f.x),Math.abs(z-f.z));f.x=x;f.z=z;
    }
    if(worst<.0002)break;
  }
}
export function koiOverlap(a,b){hull(a);hull(b);return contact(a,b,{});}

// Anticipate crossings using relative velocity. In head-on meetings both koi
// turn to their own right, so they choose different sides without oscillating.
export function avoidShoal(f,fish,desired){
  const hx=Math.sin(f.h),hz=Math.cos(f.h),vx=hx*f.speed,vz=hz*f.speed;
  const aimX=Math.sin(desired),aimZ=Math.cos(desired);
  let steer=0,brake=1;
  for(const o of fish){
    if(o===f)continue;
    const x=o.x-f.x,z=o.z-f.z,range=Math.hypot(x,z),len=(f.length+o.length)*.5;
    if(range<.00001||range>2.4*len+f.speed*.6)continue;
    const ahead=(aimX*x+aimZ*z)/range;if(ahead<-.10)continue;
    const dx=vx-Math.sin(o.h)*o.speed,dz=vz-Math.cos(o.h)*o.speed;
    const t=Math.max(0,Math.min(.85,(x*dx+z*dz)/(dx*dx+dz*dz+.001)));
    const gap=Math.hypot(x-dx*t,z-dz*t);
    const risk=Math.max(0,Math.min(1,(1.62*len-gap)/(.83*len)))*Math.max(0,Math.min(1,(ahead+.10)/.78));
    if(!risk)continue;
    const side=aimZ*x-aimX*z;
    steer+=(Math.abs(side)<.22*len?1:side>0?-1:1)*risk;
    brake=Math.min(brake,1-.66*risk);
  }
  const weight=Math.min(1,Math.abs(steer));
  const detour=Math.max(-1,Math.min(1,steer))*(f.food ? .83 : 1.16);
  return {heading:desired+detour,brake,urgency:weight};
}

// The fish beside projects follow paths attached to the page. Predict a short
// way along those paths to ease them apart, then enforce clearance at this frame.
export function createLaneSpacing(){
  const fixed=[],all=[];
  return function space(swimmers,home,dt){
    if(!swimmers.length)return;
    let low=Infinity,high=-Infinity;all.length=0;
    for(const f of swimmers){
      low=Math.min(low,f.baseZ);high=Math.max(high,f.baseZ);all.push(f);
      const decay=Math.exp(-1.65*dt);
      f.offsetX=(f.offsetX||0)*decay;f.offsetZ=(f.offsetZ||0)*decay;
      f.x=f.baseX+f.offsetX+f.vx*.65;f.z=f.baseZ+f.offsetZ+f.vz*.65;
    }
    let count=0;
    for(const f of home){
      if(f.z<low-6||f.z>high+6)continue;
      const o=fixed[count]??(fixed[count]={mobility:0});count++;
      o.home=f;o.length=f.length;o.h=f.h;o.yaw=f.yaw;o.bend=f.bend;o.wag=f.wag;
      o.x=f.x+Math.sin(f.h)*f.speed*.65;o.z=f.z+Math.cos(f.h)*f.speed*.65;
      all.push(o);
    }
    separateKoi(all);
    const k=1-Math.exp(-4*dt);
    for(const f of swimmers){
      f.offsetX+=k*(f.x-f.baseX-f.offsetX-f.vx*.65);f.offsetZ+=k*(f.z-f.baseZ-f.offsetZ-f.vz*.65);
      f.x=f.baseX+f.offsetX;f.z=f.baseZ+f.offsetZ;
    }
    for(let i=0;i<count;i++){const o=fixed[i];o.x=o.home.x;o.z=o.home.z;}
    separateKoi(all);
    for(const f of swimmers){f.offsetX=f.x-f.baseX;f.offsetZ=f.z-f.baseZ;}
  };
}
