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
export function createSwim(rx,rz){
  const rand=rng(41329), starts=[[-2.76,.53,1.05],[-.91,.60,-.95],[.10,.55,2.62],[2.0,.72,-2.32],[1.12,.37,.30],[-1.62,.29,-2.50]];
  const fish=starts.map(([a,r,h],i)=>{const [x,z]=location(a,r,rx,rz);return {id:i,x,z,h,speed:.51,depth:-.18-i%3*.09,wag:i*2.7,bend:0,length:[1.61,1.81,1.51,1.91,1.38,1.72][i],effect:null,until:0,meal:null,ateAt:-100,goal:null,next:0,food:null};});
  const pellets=[];let serial=0, time=0;
  function resize(x,z){for(const f of [...fish,...pellets]){f.x*=x/rx;f.z*=z/rz;if(f.goal)f.goal=null;}rx=x;rz=z;}
  function drop(type,x,z){
    if(relative(x,z,rx,rz)>1.002||pellets.length>=12)return null;
    const p={id:++serial,x,z,type,age:0,owner:null};pellets.push(p);return p;
  }
  function clearPellets(){
    pellets.length=0;
    for(const f of fish)if(f.food){f.food=null;f.goal=null;}
  }
  function step(dt,reduced=false){
    time+=dt;const events=[];
    for(const p of pellets){
      p.age+=dt;
      if(p.owner===null&&p.age>.24){
        let nearest=null,best=Infinity;
        for(const f of fish)if(f.food===null){const d=Math.hypot(p.x-f.x,p.z-f.z);if(d<best){best=d;nearest=f;}}
        if(nearest){nearest.food=p;p.owner=nearest.id;}
      }
    }
    for(const f of fish){
      if(time>=f.until)f.effect=null;
      react(f,time,reduced);
      const p=f.food;
      if(!p&&(!f.goal||time>f.next||Math.hypot(f.goal[0]-f.x,f.goal[1]-f.z)<.65)){
        const a=Math.atan2(f.z/rz,f.x/rx)+(f.id%3===1?-1:1)*(.71+rand()*1.24);
        f.goal=location(a,.24+rand()*.67,rx,rz);f.next=time+5+rand()*6;
      }
      let dx=(p?p.x:f.goal[0])-f.x,dz=(p?p.z:f.goal[1])-f.z;
      let desired=Math.atan2(dx,dz),dist=Math.hypot(dx,dz);
      if(!p){
        for(const o of fish){if(o===f)continue;const ax=f.x-o.x,az=f.z-o.z,d=Math.hypot(ax,az);if(d<1.3&&d>.01){dx+=ax/d*(1.3-d)*2.6;dz+=az/d*(1.3-d)*2.6;}}
        const wall=relative(f.x,f.z,rx,rz);
        if(wall>.84){const k=Math.min(1,(wall-.84)/.15);dx-=f.x*k*1.5;dz-=f.z*k*1.5;}
        desired=Math.atan2(dx,dz)+f.steer*Math.max(0,Math.min(1,(1-wall)/.16));
      }
      let error=modAngle(desired-f.h),turn=p?3.1:1.08+Math.min(2,f.kick)*1.5;
      f.h+=clamp(error,-turn*dt,turn*dt);
      f.bend+=(clamp(error,-1,1)-f.bend)*Math.min(1,dt*4);
      const speed=p?clamp(dist*.98,.24,2.05)*(.27+.73*Math.max(0,Math.cos(error))):.43+.13*(1+Math.sin(time*.52+f.id))+f.kick;
      f.speed+=(speed*((reduced && !p) ? .42 : 1)-f.speed)*Math.min(1,dt*(p||f.kick>.35?5:2));
      f.x+=Math.sin(f.h)*f.speed*dt;f.z+=Math.cos(f.h)*f.speed*dt;
      f.x=clamp(f.x,-rx-.12,rx+.12);f.z=clamp(f.z,-rz-.12,rz+.12);
      f.wag+=dt*(3.05+f.speed*2.05+f.tail)*(reduced?.65:1);
      f.depth+=((p&&dist<1.9?-.095:-.22-.09*(f.id%3))+.027*Math.sin(time*.65+f.id)-f.depth)*Math.min(1,dt*2);
      if(p){
        const nose=f.length*.40;
        if(Math.hypot(f.x+Math.sin(f.h)*nose-p.x,f.z+Math.cos(f.h)*nose-p.z)<.23||(dist<.27&&Math.abs(error)<.55)){
          f.meal=p.type;f.ateAt=time;
          if(p.type!=='rice'){f.effect=p.type;f.until=time+durations[p.type];}
          events.push({fish:f,pellet:p});pellets.splice(pellets.indexOf(p),1);f.food=null;f.goal=null;
        }
      }
    }
    return events;
  }
  return {fish,pellets,step,resize,drop,clearPellets,get time(){return time;}};
}
