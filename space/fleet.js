import {TAU,V,mix,smooth} from './clay.js';
import {halo} from './sky.js';

const {cos,sin,min,max,PI,hypot}=Math;
const entries=[2.38,2.724,2.984],arrivals=[3.48,3.874,4.091];

// Find an open firing arc around the click. Along edges and in corners the
// fleet fans out over the available sky rather than moving the planet.
function formation(w,h,cx,cy,planet,size,scenery,titleWidth){
  const candidates=[],pad=size*1.24;
  for(let j=0;j<44;j++){
    const theta=TAU*j/44;
    const u=cos(theta),v=sin(theta);
    for(const step of [2.23,1.966,2.58,1.746,2.92,3.29,3.66]){
      const distance=step*planet;
      if(distance<1.278*planet+size)continue;
      const x=cx+u*distance,y=cy+v*distance;
      if(x<pad||y<1.801*size||x>w-pad||y>h-pad)continue;
      const nearNav=y<83+1.56*size&&(w<716||x<373+size||x>w-84-size);
      const nearWork=y>h-76-size&&Math.abs(x-w/2)<80+size;
      const nearAudio=w<701&&y>h-65-size&&x>w-75-size;
      let score=Math.abs(step-2.23)*.58+(nearWork||nearNav||nearAudio?2.1:0);
      // Keep faces in the sky, even when all three ships must share a corner.
      for(const globe of scenery){
        const gap=hypot(x-globe.x,y-.459*size-globe.y)-globe.r;
        score+=1.93*(1-smooth(-.24,1.23,gap/size));
      }
      const byNameX=max(0,Math.abs(x-w/2)-titleWidth*.5);
      const byNameY=max(0,Math.abs(y-size*.18-h*.445)-titleWidth*.077);
      score+=1.16*(1-smooth(.36,1.16,hypot(byNameX,byNameY)/size));
      candidates.push({u,v,x,y,score});
    }
  }
  const ideal=[[.844,-.535],[-.87,-.49],[-.345,.94]];
  const selected=[];
  for(const [ax,ay] of ideal){
    let best=Infinity,pick;
    for(const p of candidates){
      let cost=p.score+.814*(1-p.u*ax-p.v*ay);
      for(const other of selected){
        const d=hypot(other.x-p.x,other.y-p.y)/size;
        cost+=12*max(0,2.45-d)+3.33*max(0,other.u*p.u+other.v*p.v-.073);
      }
      if(cost<best){pick=p;best=cost}
    }
    if(!pick)continue;
    selected.push(pick);
  }
  for(const p of selected){
    const dx=p.u>0?(w+pad-p.x)/p.u:p.u<0?(-pad-p.x)/p.u:Infinity;
    const dy=p.v>0?(h+pad-p.y)/p.v:p.v<0?(-pad-p.y)/p.v:Infinity;
    p.path=min(dx,dy)+pad;
  }
  return selected;
}

export function fleet(ships,distant){
  const muzzle=V();
  let layout,points;
  return function update({left,titleWidth,w,h,cx,cy,radius,age,t,quiet,fx,sky,scroll,shock,orbitRadius}){
    if(age<=entries[0]||age>6.79){
      for(const pilot of ships)pilot.ship.visible=false;
      return;
    }
    const r=min(h*.089,w*.115,radius*.474);
    const key=[Math.round(w),h,Math.round(cx-left),Math.round(cy),Math.round(radius)].join(',');
    if(layout!==key){
      const occupied=distant.map(({world},i)=>({
        x:world.position.x-left,y:h-world.position.y,r:world.scale.x*(i===1?1.46:1.19)
      }));
      points=formation(w,h,cx-left,cy,radius,r,occupied,titleWidth);
      layout=key;
    }
    for(let i=0;i<3;i++){
      const {ship,projector,update:animate}=ships[i],goal=points[i];
      const enter=smooth(entries[i],arrivals[i],age);
      const exit=smooth(5.5+.097*i,6.42+.158*i,age);
      ship.visible=!!goal&&enter>0&&exit<1;
      if(!ship.visible)continue;
      const {u,v,path}=goal;
      const launch=sin(PI*enter),escape=sin(PI*exit);
      const approach=1-enter+exit;
      const hold=1-approach;
      const recoil=shock*.32*radius;
      const arc=quiet?0:(launch-escape)*(i===1?-1:1);
      const swing=arc*min(h,w)*.096;
      const flight=quiet?0:approach*path;
      const x=left+goal.x+u*(flight+recoil)+v*swing+(quiet?0:sin(age*4+i)*r*.134);
      const y=goal.y+v*(flight+recoil)-u*swing+(quiet?0:cos(age*4.42+i)*r*.143);
      const size=r*mix(quiet?.001:.426,1,hold);
      const tilt=(v<-.315?.427:-.125)*u+.416*arc;
      const charge=smooth(3.947+i*.165,4.22+i*.175,age)*(1-smooth(5.25,5.302,age));
      // Overhead ships fire down. A side-facing projector clears the pilot
      // when a ship is beside or below the target.
      const side=u>0?-1:1;
      projector.visible=v>=-.315;
      projector.position.set(.892*side,.214,.19);
      projector.scale.x=side;
      ship.position.set(x,h-y,1080);
      ship.scale.setScalar(size);
      ship.rotation.set(.107+.048*cos(t*1.96),.078*sin(t*1.78+i),tilt,'ZXY');
      animate(t+2*i,charge,side,tilt);
      if(Math.abs(arc)>.1)fx.trail(i,x,y,size,Math.abs(arc));
      if(projector.visible)muzzle.set(.967*side,.29,.31);
      else muzzle.set(0,-.415,0);
      muzzle.applyQuaternion(ship.quaternion);
      const ax=x+size*muzzle.x,ay=y-size*muzzle.y;
      halo(sky,ax,ay-scroll,size*1.23,'#8ee8ff',.231);
      if(charge)fx.beam(ax,ay,cx,cy,orbitRadius,i,age,charge);
    }
  };
}
