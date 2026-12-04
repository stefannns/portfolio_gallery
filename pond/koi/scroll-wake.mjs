// Measure actual camera travel, so touch, the wheel and the eased section jump
// all disturb the same water. A direct jump to an anchor starts with calm water.
export function scrollWake(){
  let previous=null,energy=0,direction=1,side=-1,lastRing=-10,distance=0;
  function reset(){previous=null;energy=0;lastRing=-10;distance=0;}
  function sample(z,rx,rz,t,dt,reduced,ripple,pointer=null){
    const dz=previous===null?0:(z-previous)/Math.max(.01,2*rz);
    previous=z;
    if(reduced||Math.abs(dz)>.65){energy=0;distance=0;return 0;}
    const speed=Math.min(1,Math.abs(dz)/Math.max(.008,dt)*1.15);
    const rate=speed>energy?12:2.6;energy+=(speed-energy)*(1-Math.exp(-dt*rate));
    if(dz!==0){
      if(direction!==Math.sign(dz))distance=0;
      direction=Math.sign(dz);distance+=Math.abs(dz);
    }
    // A gentle trackpad scroll can still start a ring. Limit the cadence
    // on fast swipes so the water has time to settle between disturbances.
    const minTravel=pointer ? .006 : .018,minInterval=pointer ? .32 : .43;
    if(dz!==0&&distance>=minTravel&&t-lastRing>minInterval){
      side=-side;
      const gallery=Math.min(1,Math.abs(z)/(2*rz));
      // The full-screen orthographic camera moves along +Z; a stationary
      // cursor must therefore hit a new patch of water on each emission.
      const x=rx*(pointer?pointer.x:side*(.66+.275*gallery+.016*Math.sin(t*1.27)));
      const originZ=z+rz*(pointer?pointer.y:direction*(.40+.10*Math.cos(t*.87)));
      ripple(x,originZ,t,.70+Math.max(speed,energy)*.42);
      lastRing=t;distance=0;
    }
    return energy<.005?0:energy*direction;
  }
  return {sample,reset};
}
