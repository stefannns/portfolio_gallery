import * as T from 'three';
import {rng,TAU} from './swim.mjs';
import {pondweed} from './botany.js';
import {koiModel} from './fish.js?v=rays-1';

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
  function make(i){
    const rand=rng(1721+7919*i),layout=reaches[i%reaches.length],flip=(Math.floor(i/reaches.length)%2?-1:1);
    const top=new T.Group(),bed=new T.Group();scene.add(top);under.add(bed);
    const patches=layout.map(([x,z,count,s,flower])=>{
      const g=new T.Group(),lower=new T.Group();lily(g,lower,rand,count,flower);pondweed(lower,rand);
      const rot=rand()*TAU;top.add(g);bed.add(lower);return {x:x*flip,z:i+.5+z,s,g,lower,rot};});
    const rocks=riverStones(rand);bed.add(rocks);
    const visitors=models.map((model,j)=>{
      const fish=model.group.clone(true);bed.add(fish);
      return {fish,x:(j?-.70:.69)*flip,z:i+.5+(j?.75:.29),phase:rand()*TAU,speed:(j?.16:.19)*(i%2?-1:1)};
    });
    return {top,bed,patches,visitors,rocks,rockX:flip*(i%2?.64:-.69),rockZ:i+.5+(i%2?.47:.23)};
  }
  return {
    resize(rx,rz,travel,unit){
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
    view(z,rz){for(const [i,b] of bands.entries()){
      b.top.visible=b.bed.visible=b.enabled&&Math.abs(z-(i+1)*2*rz)<2*rz+4;
    }},
    tick(t,reduced){
      const pace=t*(reduced?.42:1);
      for(const [j,model] of models.entries()){
        swim[j].wag=pace*(j?3.3:3.65)+j*2;swim[j].bend=.13*Math.sin(pace*.29+j);model.update(swim[j],t);
      }
      for(const b of bands)if(b.bed.visible)for(const v of b.visitors){
        const a=pace*v.speed+v.phase,d=Math.sign(v.speed);
        v.fish.position.set(v.cx+v.dx*Math.cos(a),-.40+.07*Math.cos(a*2),v.cz+v.dz*Math.sin(a));
        v.fish.rotation.y=Math.atan2(-d*v.dx*Math.sin(a),d*v.dz*Math.cos(a));
      }
    }
  };
}
