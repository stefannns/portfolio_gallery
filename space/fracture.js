import * as T from 'three';
import {group,model,clamp,smooth,rgb,random,V} from './clay.js';

// Spherical Voronoi cells. Cut each local tangent plane by the perpendicular
// bisectors of neighbouring directions, then project that polygon onto the globe.
function boundary(center,sites){
  const east=V().crossVectors(center,V(0,1,0)).normalize();
  const north=V().crossVectors(center,east);
  let poly=[[-3,-3],[3,-3],[3,3],[-3,3]].map(([u,v])=>center.clone().addScaledVector(east,u).addScaledVector(north,v));
  for(const other of sites){
    if(center===other)continue;
    const plane=V().subVectors(center,other),cut=[];
    for(let i=0;i<poly.length;i++){
      const a=poly[i],b=poly[(i+1)%poly.length];
      const da=plane.dot(a),db=plane.dot(b);
      if(da>=0)cut.push(a);
      if((da>=0)!==(db>=0))cut.push(a.clone().lerp(b,da/(da-db)));
    }
    poly=cut;
  }
  return poly.map(v=>v.normalize());
}
function shape(points,paint,indices){
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(points,3));
  geo.setAttribute('paint',new T.Float32BufferAttribute(paint,3));
  geo.setIndex(indices);geo.computeVertexNormals();
  return geo;
}
function segment(part,site,edge,surface,material,rnd){
  const rim=[],top=[],tint=[],faces=[],sides=[],layers=[],cliffs=[];
  const detail=10,sample=V(),axis=V();
  for(let i=0;i<edge.length;i++){
    const a=edge[i],b=edge[(i+1)%edge.length];
    let row=top.length/3;
    for(let k=0;k<=detail;k++){
      for(let j=0;j<=k;j++){
        axis.copy(site).multiplyScalar(detail-k).addScaledVector(a,k-j).addScaledVector(b,j).normalize();
        const radius=surface(axis,sample);
        top.push(axis.x*radius,axis.y*radius,axis.z*radius);
        tint.push(sample.x,sample.y,sample.z);
        if(k===detail&&j<detail)rim.push(axis.clone().multiplyScalar(radius));
        if(k<detail){
          const at=row+j,next=at+k+1;
          faces.push(at,next,next+1);
          if(j<k)faces.push(at, next+1, at+1);
        }
      }
      row+=k+1;
    }
  }
  // Keep the cross section legible after a chunk turns away from the camera.
  const [rimColor,body,filling,vein,core]=[
    [0xffe5d3,0xf89f46,0xfff0d2,0xef3050,0xff88ac],
    [0x593d4d,0x322537,0xff551e,0xffac13,0xff5524],
    [0x29b7b8,0x382953,0xa34acf,0x46ffef,0x804ee0],
    [0xffd079,0xb65325,0xf5a846,0xffdb7c,0x934331]
  ][material.defines.PLANTED-1];
  const mantle=rnd()>.5?body:rimColor;
  const depth=.294+.313*rnd(),phase=rnd()*Math.PI*2;
  const strata=[
    [0,0,rimColor],[.073,.012,mantle],[.117,.023,body],
    [.31,.031,body],[.354,.043,filling],[.427,.051,vein],
    [.51,.071,filling],[.588,.103,body],[.721,.145,body],
    [.786,.211,filling],[.925,.301,body],[.996,.433,core],[1,1,vein]
  ];
  // Break at uneven depths so the underside reads as fractured rock. Close
  // the final ring onto a single shared vertex at the base of each chunk.
  for(let j=0;j<strata.length;j++){
    const [fraction,inset,col]=strata[j],c=rgb(col);
    for(let i=0;i<rim.length;i++){
      const a=i*2*Math.PI/rim.length;
      const wobble=.14*Math.cos(a+phase)+.089*Math.sin(3*a+phase)+.047*Math.cos(7*a-phase);
      const scale=1-depth*fraction*(1+wobble*(1-inset));
      axis.copy(rim[i]).lerp(site,inset).multiplyScalar(scale);
      sides.push(axis.x,axis.y,axis.z);
      layers.push(c.x,c.y,c.z);
      if(j===strata.length-1)continue;
      const idx=j*rim.length+i,idx2=j*rim.length+(i+1)%rim.length;
      cliffs.push(idx,idx+rim.length,idx2,idx+rim.length,idx2+rim.length,idx2);
    }
  }
  model(part,shape(top,tint,faces),material);
  model(part,shape(sides,layers,cliffs),0xffffff);
}
export function breakup(parent,surface,mat,seed){
  const rng=random(seed),count=33;
  const sites=Array.from({length:count},(_,i)=>{
    const a=i*2.399963+(rng()-.5)*.47,y=(i+.15+.7*rng())*2/count-1;
    const r=Math.sqrt(1-y*y);
    return V(Math.cos(a)*r,y,Math.sin(a)*r);
  });
  const debris=group(parent);
  debris.visible=false;
  const pieces=sites.map(site=>{
    const part=group(debris);
    segment(part,site,boundary(site,sites),surface,mat,rng);
    const axis=V(rng()-.5,rng()-.5,rng()-.5).normalize();
    const spin=(rng()>.5?1:-1)*(2.1+rng()*4);
    return {part,axis,spin,pivot:site.clone().multiplyScalar(.787),site,
      speed:2.7+2.9*rng(),span:1.13+.56*rng(),drift:(rng()-.5)*.52};
  });
  const vec=V(),tangent=V(),direction=V();
  const front=V(0,0,1),q=new T.Quaternion();
  return {
    closest(p){
      let nearest=null,best=-2;
      for(const piece of pieces){
        const dot=p.dot(piece.site);
        if(dot>best){best=dot;nearest=piece}
      }
      return nearest;
    },
    update(age,quiet){
      debris.visible=age>=0&&age<1.72;
      if(!debris.visible)return;
      q.copy(parent.parent.quaternion).multiply(parent.quaternion).invert();
      front.set(0,0,1).applyQuaternion(q);
      for(const {part,axis,spin,pivot,site,speed,span,drift} of pieces){
        const f=clamp(age/span),distance=(1-(1-f)**2.4)*speed*(quiet?.42:1);
        part.visible=f<1;
        const shrink=(1-smooth(.157,.977,f))*(1-.235*smooth(0,.42,f));
        const dot=site.dot(front);
        direction.copy(site).addScaledVector(front,-dot).normalize();
        tangent.crossVectors(direction,front);
        part.quaternion.setFromAxisAngle(axis,spin*(f*1.124+.78*f*f)*(quiet?.35:1));
        // Rotate about this piece's own mass, then propel it away from the hit.
        part.position.copy(pivot)
          .sub(vec.copy(pivot).applyQuaternion(part.quaternion).multiplyScalar(shrink))
          .addScaledVector(direction,distance*(1.02-.48*Math.abs(dot)))
          .addScaledVector(tangent,distance*drift*f)
          .addScaledVector(front,dot*distance*.48);
        part.scale.setScalar(Math.max(.0001,shrink));
        part.updateMatrix();
      }
    }
  };
}
