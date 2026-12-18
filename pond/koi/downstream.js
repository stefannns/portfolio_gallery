import * as T from 'three';
import {rng,TAU} from './swim.mjs';
import {pondweed} from './botany.js';
import {koiModel} from './fish.js?v=plume-1';
import {createLaneSpacing} from './koi-spacing.mjs';
import {varieties,swimLane} from './reading-koi.mjs';

// Anchors are measured in full screens along the channel and half widths across it.
// The opening stays intact. Each following reach has its own bank and a shoal.
const reaches=[
  [[-.87,.18,10,1.08,true],[.77,.37,6,.88,false],[-.38,.78,4,.69,false]],
  [[.94,.09,11,1.16,true],[-.93,.50,8,.98,false],[.28,.69,5,.68,false]],
  [[-.98,.11,8,.92,false],[.76,.46,10,1.14,false],[-.42,.82,5,.79,true]],
  [[.43,.13,4,.68,false],[-.85,.39,11,1.1,true],[.89,.82,6,.86,false]],
];
let geo,mat;
function riverStones(seeded){
  if(!geo){
    const r=rng(907),g=new T.IcosahedronGeometry(1,2),pts=g.attributes.position,c=[];
    for(let j=0;j<pts.count;j++){
      const x=pts.getX(j),y=pts.getY(j),z=pts.getZ(j),fold=Math.sin(x*4.8+y*2.3)*Math.cos(z*4.4-x);
      const k=1+.10*fold+.06*Math.sin(z*5+y*2);pts.setXYZ(j,x*k+.13*y,y*k,z*k);
      const tone=.82+.11*y+.065*fold+.025*r();c.push(tone*.85,tone*.95,tone*.87);
    }
    g.setAttribute('color',new T.Float32BufferAttribute(c,3));g.computeVertexNormals();geo=g;
    mat=new T.MeshStandardMaterial({vertexColors:true,color:'#a6aea2',roughness:.96});
  }
  const n=16,bank=new T.InstancedMesh(geo,mat,n),o=new T.Object3D(),color=new T.Color();
  for(let j=0;j<n;j++){const a=seeded()*TAU,R=j===0?0:Math.sqrt(seeded())*1.62,r=j===0?.75:.12+seeded()*.52;
    o.position.set(Math.cos(a)*R,-1.13+r*.21,Math.sin(a)*R*.67);o.rotation.set(seeded()*.24,seeded()*TAU,seeded()*.30);
    o.scale.set(r*(1.1+.35*seeded()),r*.58,r*(.8+.32*seeded()));o.updateMatrix();bank.setMatrixAt(j,o.matrix);
    color.setHSL(.13+seeded()*.09,.07+seeded()*.10,.41+seeded()*.25);bank.setColorAt(j,color);
  }return bank;
}
export function downstream(scene,under,lily,day){
  const bands=[],models=[0,2].map(id=>koiModel(id,day));
  const swim=models.map(()=>({wag:0,bend:0,effect:null}));
  const shoal=new T.Group(),templates=[],groups=new Map(),pose={};
  under.add(shoal);
  const space=createLaneSpacing(),laneState=new Map(),swimmers=[];
  let lanes=[],visibleLanes=[],lastTime=0;
  function place(v,x,z,h,vx,vz,length,wag,bend){
    v.baseX=x;v.baseZ=z;v.h=h;v.vx=vx;v.vz=vz;v.length=length;v.wag=wag;v.bend=bend;
    swimmers.push(v);
  }
  function placeInView(z,rz){
    visibleLanes=lanes.filter(v=>Math.abs(z-v.cz)<rz+v.dz+v.length);
    const used=new Map();
    for(const v of visibleLanes){
      const i=v.variety,n=used.get(i)||0;used.set(i,n+1);
      const style=varieties[i],model=templates[i]??=koiModel(style.form,day,style);
      const key=i+'/'+n;
      if(!groups.has(key)){
        const o=model.group.clone(true);o.name=style.name;groups.set(key,o);shoal.add(o);
      }
      v.fish=groups.get(key);v.fish.visible=true;v.fish.scale.setScalar(v.length);
    }
    for(const [key,o] of groups){
      const [i,n]=key.split('/').map(Number);if(n>=(used.get(i)||0))o.visible=false;
    }
  }
  function make(i){
    const rand=rng(1721+7919*i),layout=reaches[i%reaches.length],flip=(Math.floor(i/reaches.length)%2?-1:1);
    const top=new T.Group(),bed=new T.Group();scene.add(top);under.add(bed);
    const patches=layout.map(([x,z,count,s,flower])=>{
      const g=new T.Group(),lower=new T.Group();lily(g,lower,rand,count,flower);pondweed(lower,rand);
      const rot=rand()*TAU;top.add(g);bed.add(lower);return {x:x*flip,z:i+.5+z,s,g,lower,rot};});
    const rocks=riverStones(rand);bed.add(rocks);
    const visitors=models.map((model,j)=>{
      const fish=model.group.clone(true);bed.add(fish);
      return {fish,swimmer:{model:fish},x:(j?-.70:.69)*flip,z:i+.5+(j?.75:.29),phase:rand()*TAU,speed:(j?.16:.19)*(i%2?-1:1)};
    });
    return {top,bed,patches,visitors,rocks,rockX:flip*(i%2?.64:-.69),rockZ:i+.5+(i%2?.47:.23)};
  }
  return {
    resize(rx,rz,travel,unit,reading){
      lanes=reading;
      for(const v of lanes){let state=laneState.get(v.key);if(!state){state={};laneState.set(v.key,state);}v.swimmer=state;}
      const count=Math.max(1,Math.ceil(travel/(2*rz)+.06));
      while(bands.length<count)bands.push(make(bands.length));
      for(const [i,b] of bands.entries()){
        b.enabled=i<count;
        for(const p of b.patches){
          p.g.position.set(p.x*rx,0,p.z*rz*2);p.g.rotation.y=p.rot;p.g.scale.setScalar(p.s*unit);
          p.lower.position.copy(p.g.position);p.lower.rotation.y=p.rot;p.lower.scale.set(p.s*unit,1,p.s*unit);
        }
        b.rocks.position.set(b.rockX*rx,0,b.rockZ*rz*2);b.rocks.scale.set(unit,1,unit);
        for(const [j,v] of b.visitors.entries()){
          v.cx=v.x*rx;v.cz=v.z*rz*2;v.dx=Math.min(rx*.2,1.75);v.dz=Math.min(rz*.31,1.65);
          v.fish.scale.setScalar(unit*(j?1.10:1.34));
        }
      }
    },
    view(z,rz){placeInView(z,rz);for(const [i,b] of bands.entries()){
      b.top.visible=b.bed.visible=b.enabled&&Math.abs(z-(i+1)*2*rz)<2*rz+4;
    }},
    tick(t,reduced,home,floatPads){
      for(const b of bands)if(b.top.visible)for(const p of b.patches){
        floatPads(p,p.g.position.x,p.g.position.z,p.rot,t,reduced);
      }
      const rate=reduced?.42:1,pace=t*rate,dt=Math.min(.1,Math.max(0,t-lastTime));lastTime=t;
      swimmers.length=0;
      let animated=0;
      for(const v of visibleLanes){
        swimLane(v,pace,pose);v.fish.position.y=pose.y;v.swimmer.model=v.fish;
        const angle=pace*v.speed+v.phase;
        place(v.swimmer,pose.x,pose.z,pose.heading,v.dx*Math.cos(angle)*v.speed*rate,
          2*v.dz*Math.cos(2*angle+.31)*v.speed*rate,v.length,pace*(3.1+v.variety*.23)+v.variety*1.9,.15*Math.sin(pace*.36+v.variety));
        v.fish.rotation.set(0,pose.heading,.035*Math.sin(pace*.51+v.phase),'YXZ');
        const i=v.variety,bit=1<<i;
        if(animated&bit)continue;
        animated|=bit;
        templates[i].update({wag:pace*(3.1+i*.23)+i*1.9,bend:.15*Math.sin(pace*.36+i)},t,reduced);
      }
      for(const [j,model] of models.entries()){
        swim[j].wag=pace*(j?3.3:3.65)+j*2;swim[j].bend=.13*Math.sin(pace*.29+j);model.update(swim[j],t);
      }
      for(const b of bands)if(b.bed.visible)for(const [j,v] of b.visitors.entries()){
        const a=pace*v.speed+v.phase,d=Math.sign(v.speed);
        v.fish.position.y=-.40+.07*Math.cos(a*2);
        v.fish.rotation.y=Math.atan2(-d*v.dx*Math.sin(a),d*v.dz*Math.cos(a));
        place(v.swimmer,v.cx+v.dx*Math.cos(a),v.cz+v.dz*Math.sin(a),v.fish.rotation.y,
          -v.dx*Math.sin(a)*v.speed*rate,v.dz*Math.cos(a)*v.speed*rate,v.fish.scale.x,swim[j].wag,swim[j].bend);
      }
      space(swimmers,home,dt);
      for(const v of swimmers){v.model.position.x=v.x;v.model.position.z=v.z;}
      return swimmers;
    }
  };
}
