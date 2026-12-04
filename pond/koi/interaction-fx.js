import * as T from 'three';
import {TAU} from './swim.mjs';

// Impact sheets are open, fluted cups. A short radial sheet is followed by a
// central return jet and separated ballistic beads, then only the water ripples.
function crown(){
  const p=[],c=[],idx=[],N=56;
  for(let j=0;j<=N;j++){const a=TAU*j/N,tooth=(.5+.5*Math.cos(9*a+.65*Math.sin(3*a)))**4;
    for(let k=0;k<4;k++){
      const v=k/3,r=.42+.52*v+.08*Math.sin(Math.PI*v);
      p.push(r*Math.cos(a),v**1.4*(.43+tooth*.54+.09*Math.sin(a*5)),r*Math.sin(a));
      c.push(.53+.36*v,.77+.17*v,.78+.18*v,.18+.51*v**2);
      if(j<N&&k<3){const i=j*4+k;idx.push(i,i+4,i+1,i+4,i+5,i+1);}
    }}
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setAttribute('color',new T.Float32BufferAttribute(c,4));g.setIndex(idx);g.computeVertexNormals();return g;
}
export function impacts(scene,env){
  const pool=[],geometry=crown(),ball=new T.SphereGeometry(1,10,8),d=new T.Object3D(),
    bead=new T.MeshPhysicalMaterial({color:'#b0dbd7',roughness:.17,metalness:.26,clearcoat:.56,transparent:true,opacity:.81});
  function spawn(x,z,start,size,reduced,kind=''){
    let q=pool.find(o=>!o.active);
    if(!q){if(pool.length>=24)return;const root=new T.Group(),sheet=new T.Mesh(geometry,new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,transparent:true,depthWrite:false,roughness:.33})),drops=new T.InstancedMesh(ball,bead,9);
      drops.frustumCulled=false;root.add(sheet,drops);scene.add(root);q={root,sheet,drops};pool.push(q);}
    Object.assign(q,{active:true,x,z,start,size,reduced,landed:false,kind});q.root.position.set(x,.017,z);q.root.visible=false;q.root.rotation.y=start*8.31;
  }
  function tick(time){
    for(const q of pool)if(q.active){
      const u=time-q.start;if(u<0)continue;
      if(!q.landed){env.ripple(q.x,q.z,time,q.size*1.24);q.landed=true;}
      if(u>.67){q.active=q.root.visible=false;continue;}
      q.root.visible=true;const size=q.size*(q.reduced?.63:1),rise=Math.sin(Math.PI*Math.min(u/.32,1))**.75;
      const w=size*(.055+.23*Math.min(u/.34,1));q.sheet.visible=u<.32;
      q.sheet.scale.set(w,.245*rise*size,w);q.sheet.material.opacity=(1-Math.min(1,u/.32)**2)*.90;
      let count=0;
      const jet=Math.max(0,Math.sin(Math.PI*Math.min(1,Math.max(0,(u-.12)/.24))));
      if(jet>.01){d.position.set(0,.08*size*jet,0);d.scale.set(.026*size,.12*size*jet,.026*size);d.rotation.set(0,0,0);d.updateMatrix();q.drops.setMatrixAt(count++,d.matrix);}
      for(let j=0;j<(q.reduced?3:8);j++){
        const t=u-.045-.019*(j%3);if(t<0)continue;const a=TAU*j/8+.28*Math.sin(j*11),v=1.12+.54*Math.sin(2.3*j),y=.06+v*t-3.6*t*t;
        if(y<=0)continue;const r=(.092+(.41+.10*Math.sin(j*5.7))*t)*size,b=(.014+.014*(.5+.5*Math.cos(j*4)))*size;
        d.position.set(Math.sin(a)*r,y*size,Math.cos(a)*r);d.scale.set(b,b*(1+.76*Math.abs(v-7.2*t)),b);d.rotation.set(.24*Math.cos(a),0,.24*Math.sin(a));d.updateMatrix();q.drops.setMatrixAt(count++,d.matrix);
      }
      q.drops.count=count;q.drops.instanceMatrix.needsUpdate=true;
    }
  }
  return {spawn,tick,clear(){for(const q of pool)q.active=q.root.visible=false;}};
}
export function lightWater(day){
  day.mealLight={value:Array.from({length:6},()=>new T.Vector4())};day.musicPulse={value:0};day.mealPose={value:Array.from({length:6},()=>new T.Vector4())};
  return (f,t,reduced,pulse)=>{
    day.musicPulse.value=reduced?.32:pulse;
    const kind={spicy:1,disco:2,comet:3,voxel:4,blossom:5,bubble:6}[f.effect]||0;
    day.mealPose.value[f.id].set(Math.sin(f.h),Math.cos(f.h),Math.max(0,t-f.ateAt),reduced?.36:1);
    day.mealLight.value[f.id].set(f.x,f.z,kind,kind?Math.min(1,(f.until-t)*2):0);
  };
}
// Warm air bends the view through the tail wake. It doesn't tilt the water
// surface or make the sky reflections flare when the koi turns.
export const mealDistortion=`
 vec2 heatBend=vec2(0.);
 for(int i=0;i<6;i++){
   vec4 e=mealLight[i];if(e.z!=1.||e.w<=.01)continue;
   vec4 pose=mealPose[i];vec2 q=p-e.xy;float axial=dot(q,pose.xy),side=dot(q,vec2(pose.y,-pose.x));
   float heat=exp(-side*side*11.-(axial+.80)*(axial+.80)*4.)*e.w*pose.w;
   heatBend+=.045*heat*vec2(sin(11.*axial+6.*t+4.*side),cos(12.*side-8.*t-axial));
 }`;
export const waterLight=`
for(int i=0;i<6;i++){
 vec4 e=mealLight[i];if(e.w<=.001)continue;vec4 pose=mealPose[i];
 vec2 q=p-e.xy;float d2=dot(q,q);if(d2>6.)continue;
 float r=sqrt(d2),age=pose.z,strength=e.w*pose.w;
 float side=dot(q,vec2(pose.y,-pose.x)),along=dot(q,pose.xy);
 if(e.z==1.){float streak=pow(max(0.,.5+.5*sin(23.*along+11.*n.x+2.*sin(side*8.+t*3.))),2.);
   float heat=exp(-side*side*9.-(along+.5)*(along+.5)*2.0);
   color+=vec3(.79,.19,.038)*heat*(.16+.65*streak)*strength;}
 else if(e.z==2.){
   // Stagger the rows of spots as facets of a rotating mirror ball.
   // Widen the elliptical footprints toward the outside of the projection.
   float spin=age*(.22+.19*pose.w);vec2 v=mat2(cos(spin),-sin(spin),sin(spin),cos(spin))*q;
   float scallop=1.+.25*r;vec2 grid=vec2(v.x*3.7/scallop,v.y*4.3/(1.+.18*r))+.24*n;
   grid.x+=.18*sin(v.y*2.+spin);grid.x+=.5*mod(floor(grid.y),2.);
   vec2 cell=floor(grid),f=fract(grid)-.5;float id=fract(sin(dot(cell,vec2(31.4,17.7)))*4137.2);
   float hue=fract(cell.x*.16+cell.y*.22+.04*sin(3.*id+age*.65));
   vec3 rgb=.53+.47*cos(6.283*(hue+vec3(.0,.33,.66)));
   vec2 spotUV=vec2(f.x+.24*f.y,f.y*1.26);
   float radius=length(spotUV),soft=max(.034,.8*fwidth(radius));
   float spot=(1.-smoothstep(.13-soft,.21+soft,radius))+.28*exp(-dot(spotUV,spotUV)*14.);
   float fall=(1.-smoothstep(.70,2.10,r))*smoothstep(.04,.37,r);
   color+=rgb*fall*spot*(.36+.50*id)*(.72+.37*musicPulse)*strength;
 }else if(e.z==3.){color+=vec3(.85,.42,.069)*exp(-side*side*13.-(along+.3)*(along+.3)*3.9)*strength;}
 else if(e.z==4.){
   vec2 g=q*5.8;vec2 cell=floor(g+.5);float wave=abs(max(abs(cell.x),abs(cell.y))/5.8-mod(age*.78,1.38));
   float rim=1.-smoothstep(.34,.48,max(abs(fract(g.x+.5)-.5),abs(fract(g.y+.5)-.5)));
   color+=vec3(.12,.57,.39)*rim*(1.-smoothstep(.02,.17,wave))*exp(-d2*1.6)*strength*.87;
 }else if(e.z==5.){color+=vec3(.19,.038,.065)*exp(-d2*1.5)*strength;}
 else if(e.z==6.){color+=vec3(.014,.109,.12)*exp(-d2*2.)*strength;}
}`;
