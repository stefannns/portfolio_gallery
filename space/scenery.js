import * as T from 'three';
import {clay,group,mix,random,smooth,V} from './clay.js';
import {halo} from './sky.js';

const {min,sin,cos,exp}=Math;
function asteroid(random){
  const geo=new T.IcosahedronGeometry(1,5),{position}=geo.attributes;
  const paint=new Float32Array(position.count*3);
  const axis=V();
  const pits=Array.from({length:8},()=>({
    center:V(random()-.5,random()-.5,random()-.5).normalize(),
    radius:.15+random()*.258
  }));
  const phase=random()*5;
  for(let i=0;i<position.count;i++){
    axis.fromBufferAttribute(position,i);
    const {x,y,z}=axis;
    let r=.951+.094*sin(4*x+phase)*cos(3.28*y-3*z)+.076*sin(5*z+3.2*x-2*y);
    let shade=1;
    for(const p of pits){
      const d=axis.distanceTo(p.center)/p.radius;
      if(d>1.48)continue;
      const bowl=1-smooth(.44,.98,d);
      const lip=exp(-((d-1)**2)*28);
      r+=p.radius*(.117*lip-.29*bowl);
      shade*=1+.212*lip-.425*bowl;
    }
    position.setXYZ(i,x*r,y*r*.793,z*r*.91);
    paint.set([shade,shade,shade],i*3);
  }
  geo.setAttribute('paint',new T.BufferAttribute(paint,3));
  // A mixture of rounded and planar normals leaves a little clay faceting.
  const normals=geo.attributes.normal.clone();
  geo.computeVertexNormals();
  const flat=geo.attributes.normal;
  for(let i=0;i<position.count;i++){
    axis.fromBufferAttribute(flat,i).multiplyScalar(.53);
    axis.x+=normals.getX(i);axis.y+=normals.getY(i);axis.z+=normals.getZ(i);
    flat.setXYZ(i,...axis.normalize());
  }
  return geo;
}
function drift(root){
  const rng=random(890);
  // Small rocks drift in loose clusters behind the four worlds.
  const palette=[0x6b69a2,0x4a619d,0x916e99];
  const pivot=new T.Object3D();
  const rocks=palette.map(c=>{
    const mesh=new T.InstancedMesh(asteroid(rng),clay(c),12);
    mesh.frustumCulled=false;
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    root.add(mesh);
    return mesh;
  });
  const groups=[];
  for(const [start,rad,span,n] of [
    [4.202,.014,.761,4],[4.397,.006,.773,3],[5.745,.022,.962,5],
    [.952,.012,.867,4],[1.844,.019,1.24,5],[2.932,.017,.938,5],
    [3.761,.006,.728,3],[.058,.008,.904,3],[1.141,.008,.857,4]
  ]){
    for(let j=0;j<n;j++){
      groups.push({
        start:start+j*.052+rng()*.021,span:span+(rng()-.5)*.224,
        rad:rad*(j?.254+.327*rng():1),phase:rng()*6.28
      });
    }
  }
  return (w,h,t,x,y,unit,portrait)=>{
    for(let i=0;i<groups.length;i++){
      const g=groups[i];
      const a=g.start+.028*sin(t*.21+i*.17);
      const u=cos(a),v=sin(a);
      const px=(.49+.517*u*g.span)*w+x;
      const py=(.492+.448*v*g.span-.081*u)*h+y+unit*.008*sin(g.phase+t*.81);
      const dim=smooth(.09,.222,Math.abs(py/h-.473)+.282*Math.abs((px-x)/w-.5));
      pivot.position.set(px,h-py,-1060+40*v);
      pivot.rotation.set(.137*t+g.phase,.162*t-i,.22*t+.5*i);
      pivot.scale.setScalar(g.rad*unit*(1+.42*portrait)*(.938+.145*v)*dim);
      pivot.updateMatrix();
      rocks[i%3].setMatrixAt(Math.floor(i/3),pivot.matrix);
    }
    for(const mesh of rocks)mesh.instanceMatrix.needsUpdate=true;
  };
}
// The corner positions are fixed. Only the little landscapes turn, so
// the title, the prompt and the path to recent work stay clear.
const positions=[
  [.107,.332,.132,.083, .184,.226,.124, '#49c3bf'],
  [.907,.592,.146,.095, .857,.757,.116, '#ff9f51'],
  [.118,1.041,.235,.185, .057,.953,.218, '#76b0ff'],
  [.713,.148,.086,.069, .787,.219,.092, '#ff91a4']
];
export function scenery(root,worlds,rings){
  const belt=drift(group(root));
  const contact=document.querySelector('.pond-contact');
  return function update({w,h,left,x,y,t,scroll,quiet,portrait,bg,cx,cy,radius,open,titleWidth}){
    const unit=min(h,w/.926);
    belt(w,h,t,left+unit*.015*x,-unit*.01*y,unit,portrait);
    const nav=contact.getBoundingClientRect();
    for(let j=0;j<worlds.length;j++){
      const [ax,ay,rH,rW,bx,by,rPhone,color]=positions[j];
      const planet=worlds[j];
      let X=left+w*mix(ax,bx,portrait);
      let Y=h*mix(ay,by,portrait);
      let size=min(h*rH,w*mix(rW,rPhone,portrait));
      if(j===0){
        // Reserve room for the lighthouse above and the mountain tips below.
        const top=X-size*.8<nav.right&&X+size*.8>nav.left?nav.bottom+10:6;
        const bottom=h*.445-titleWidth*.078-14;
        const fitted=Math.max(12,(bottom-top)/3.11);
        size=min(size,mix(size,fitted,portrait));
        Y=mix(Y,min(Y,bottom-size*1.496),portrait);
        Y=Math.max(Y,min(h*.392,top+size*1.614));
        size=min(size,Math.max(12,(Y-top)/1.614));
      }
      // The ice world grazes the fold. Let it round the left edge
      // as the section title moves up through its former position.
      if(j===3 && X-size*1.35<nav.right+10 && Y-size*1.35<nav.bottom+10){
        X=Math.min(left+w-size*1.42,Math.max(X,nav.right+size*1.4+10));
        if(X-size*1.35<nav.right)Y=Math.max(Y,nav.bottom+size*1.35+7);
      }
      if(j===2){
        const leave=smooth(0,.462,scroll/h);
        X-=(X+size*1.7)*leave;
        size*=1-.33*leave;
      }
      const overlap=1-smooth(.64,1.54,Math.hypot(X-cx,Y-cy)/(radius+size));
      const r=size*(1-.116*open*overlap);
      planet.world.position.set(X,h-Y,-661+j*45);
      planet.world.scale.setScalar(r);
      planet.update(t*.669+j*2.12,quiet);
      halo(bg,X,Y-scroll,r*2.25,color,.227);
      if(j===1){
        rings.position.copy(planet.world.position);
        rings.rotation.set(.307+.041*sin(t*.64),-.186,.411+.064*sin(t*.61),'ZXY');
        rings.scale.setScalar(r);
      }
    }
  };
}
