import {avoidShoal,separateKoi} from './koi-spacing.mjs';
import {react,durations} from './reactions.mjs';
export const TAU=Math.PI*2;
export const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
export const modAngle=a=>Math.atan2(Math.sin(a),Math.cos(a));
export function rng(s){return ()=>((s=(Math.imul(1664525,s)+1013904223)>>>0)/4294967296);}
export function relative(x,z,rx,rz){return Math.max(Math.abs(x)/rx,Math.abs(z)/rz);}
function location(a,k,rx,rz){
  const dx=Math.cos(a),dz=Math.sin(a),r=k/Math.max(Math.abs(dx),Math.abs(dz));
  return [rx*r*dx,rz*r*dz];
}
export function createSwim(rx,rz,floating=null){
  const rand=rng(41329), starts=[[-2.76,.53,1.05],[-.91,.60,-.95],[.10,.55,2.62],[2.0,.72,-2.32],[1.12,.37,.30],[-1.62,.29,-2.50]];
  const fish=starts.map(([a,r,h],i)=>{const [x,z]=location(a,r,rx,rz);return {id:i,x,z,h,speed:.51,depth:-.18-i%3*.09,wag:i*2.7,bend:0,length:[1.61,1.81,1.51,1.91,1.38,1.72][i],effect:null,until:0,meal:null,ateAt:-100,goal:null,next:0,food:null};});
  separateKoi(fish,rx+.12,rz+.12);
  const pellets=[];let serial=0, time=0;
  function resize(x,z){for(const f of [...fish,...pellets]){f.x*=x/rx;f.z*=z/rz;if(f.goal)f.goal=null;}rx=x;rz=z;separateKoi(fish,rx+.12,rz+.12);}
  function drop(type,x,z){
    if(relative(x,z,rx,rz)>1.002||pellets.length>=12)return null;
    if(floating)[x,z]=floating.dropPoint(x,z);
    const p={id:++serial,x,z,type,age:0,owner:null};pellets.push(p);return p;
  }
  function clearPellets(){
    pellets.length=0;
    for(const f of fish)if(f.food){f.food=null;f.goal=null;}
  }
  function step(dt,reduced=false){
    time+=dt;const events=[];
    floating?.remember(fish);
    floating?.advance(dt,time,reduced);
    for(const p of pellets){
      p.age+=dt;
      if(p.owner===null&&p.age>.24){
        // A cluster of pellets has a single approach at a time. Other koi keep
        // cruising until there is room at the feeding spot.
        if(pellets.some(q=>q!==p&&q.owner!==null&&Math.hypot(p.x-q.x,p.z-q.z)<1.85))continue;
        let nearest=null,best=Infinity;
        for(const f of fish)if(f.food===null&&time-f.ateAt>.85){const d=floating?floating.foodDistance(f,p.x,p.z):Math.hypot(p.x-f.x,p.z-f.z);if(d<best){best=d;nearest=f;}}
        if(nearest){nearest.food=p;p.owner=nearest.id;}
      }
    }
    for(const f of fish){
      if(time>=f.until)f.effect=null;
      const glassDepth=floating?floating.swimDepth(f,dt):0;
      react(f,time,reduced);
      const p=f.food;
      if(!p&&(!f.goal||time>f.next||Math.hypot(f.goal[0]-f.x,f.goal[1]-f.z)<.65)){
        const a=Math.atan2(f.z/rz,f.x/rx)+(f.id%3===1?-1:1)*(.71+rand()*1.24);
        f.goal=location(a,.24+rand()*.67,rx,rz);f.next=time+5+rand()*6;
        if(floating)f.goal=floating.openGoal(f.goal,f);
      }
      let dx=(p?p.x:f.goal[0])-f.x,dz=(p?p.z:f.goal[1])-f.z;
      let desired=Math.atan2(dx,dz),dist=Math.hypot(dx,dz);
      if(!p){
        const wall=relative(f.x,f.z,rx,rz);
        if(wall>.84){const k=Math.min(1,(wall-.84)/.15);dx-=f.x*k*1.5;dz-=f.z*k*1.5;}
        desired=Math.atan2(dx,dz)+f.steer*Math.max(0,Math.min(1,(1-wall)/.16));
      }
      // Choreograph the eater only while it is free, yielding to both food and the banks.
      if(!p&&!reduced&&f.effect&&f.mealHeading!=null){
        const a=time-f.ateAt,freedom=clamp((.86-relative(f.x,f.z,rx,rz))/.26,0,1);
        let target=desired,mix=0;const side=f.id%2?-1:1;
        if(f.effect==='blossom'){const cx=f.mealX+Math.cos(f.mealHeading)*side*.82,cz=f.mealZ-Math.sin(f.mealHeading)*side*.82;
          const dx=f.x-cx,dz=f.z-cz,err=clamp((Math.hypot(dx,dz)-.82)*1.1,-.70,.70);
          target=Math.atan2(dz*side-dx*err,-dx*side-dz*err);mix=Math.min(1,a*3,(f.until-time)*2);}
        if(f.effect==='disco'){target=f.mealHeading+.98*Math.sin(a*Math.PI/.9);mix=.88;}
        if(f.effect==='comet'&&a<1.8){target=f.mealHeading+side*.52*Math.sin(a*1.7);mix=Math.min(1,(1.8-a)*2);}
        if(f.effect==='voxel'){target=Math.round(desired/(Math.PI/4))*(Math.PI/4);mix=.79;}
        desired+=modAngle(target-desired)*freedom*mix;
      }
      const avoidance=avoidShoal(f,fish,desired);
      const heading=floating?floating.steer(f,avoidance.heading,time):avoidance.heading;
      const error=modAngle(heading-f.h),turn=Math.max(p?3.1:1.08+Math.min(2,f.kick)*1.5,2.4*avoidance.urgency,f.glassTurn||0);
      f.h+=clamp(error,-turn*dt,turn*dt);
      f.bend+=(clamp(error,-1,1)-f.bend)*Math.min(1,dt*4);
      const speed=p?clamp(dist*.98,.24,2.05)*(.27+.73*Math.max(0,Math.cos(error))):.43+.13*(1+Math.sin(time*.52+f.id))+f.kick;
      f.speed+=(speed*avoidance.brake*(f.glassBrake??1)*((reduced && !p) ? .42 : 1)-f.speed)*Math.min(1,dt*(p||f.kick>.35?5:2));
      f.x+=Math.sin(f.h)*f.speed*dt;f.z+=Math.cos(f.h)*f.speed*dt;
      f.x=clamp(f.x,-rx-.12,rx+.12);f.z=clamp(f.z,-rz-.12,rz+.12);
      f.wag+=dt*(3.05+f.speed*2.05+f.tail)*(reduced?.65:1);
      f.depth+=((p&&dist<1.9?-.095:-.22-.09*(f.id%3))+.027*Math.sin(time*.65+f.id)-f.depth)*Math.min(1,dt*2);
      f.floatDepth=glassDepth;
    }
    separateKoi(fish,rx+.12,rz+.12);
    if(floating)for(let pass=0;pass<6;pass++){
      let contact=false;
      for(const f of fish)if(floating.touch(f,pass===0?dt:0)>0)contact=true;
      if(!contact)break;
      separateKoi(fish,rx+.12,rz+.12);
      if(pass===5)floating.settle(fish,.16);
    }
    floating?.guard(fish,dt);
    for(const f of fish){
      const p=f.food;
      if(p){
        const dist=Math.hypot(p.x-f.x,p.z-f.z),error=modAngle(Math.atan2(p.x-f.x,p.z-f.z)-f.h);
        const nose=f.length*.40;
        if(Math.hypot(f.x+Math.sin(f.h)*nose-p.x,f.z+Math.cos(f.h)*nose-p.z)<.23||(dist<.27&&Math.abs(error)<.55)){
          f.meal=p.type;f.ateAt=time;f.mealX=p.x;f.mealZ=p.z;f.mealHeading=f.h;
          if(p.type!=='rice'){f.effect=p.type;f.until=time+durations[p.type];}
          if(p.type==='rice'&&!reduced){
            // A close observer noses into the wake without competing for a new pellet.
            let observer,best=2.65;
            for(const o of fish){const d=Math.hypot(o.x-p.x,o.z-p.z);if(o!==f&&!o.food&&!o.effect&&d>1.05&&d<best){observer=o;best=d;}}
            if(observer){const dx=observer.x-p.x,dz=observer.z-p.z;
              observer.goal=[p.x+.53*dx/best,p.z+.53*dz/best];observer.next=time+1.05;observer.riceWake=time+.63;}
          }
          events.push({fish:f,pellet:p});pellets.splice(pellets.indexOf(p),1);f.food=null;f.goal=null;
        }
      }
    }
    return events;
  }
  return {fish,pellets,step,resize,drop,clearPellets,get time(){return time;}};
}
