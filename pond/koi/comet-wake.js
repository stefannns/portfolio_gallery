// A strip through measured body positions. Its profile is shaded across the
// width, so the core, haze and two curling filaments have independent falloff.
import * as T from 'three';
import {durations} from './reactions.mjs';
const life=1.95,limit=66,sub=3,rows=limit*sub+1;
const ease=x=>{x=Math.min(1,Math.max(0,x));return x*x*(3-2*x);};
export function cometWake(scene){
 const xyz=new Float32Array(rows*6),data=new Float32Array(rows*8),ix=[];
 for(let i=0;i<rows-1;i++){const a=i*2;ix.push(a,a+1,a+2,a+1,a+3,a+2);}
 const geo=new T.BufferGeometry();geo.setIndex(ix);
 for(const [k,v,size] of [['position',xyz,3],['strand',data,4]])geo.setAttribute(k,new T.BufferAttribute(v,size).setUsage(T.DynamicDrawUsage));
 const mat=new T.ShaderMaterial({transparent:true,depthWrite:false,side:T.DoubleSide,blending:T.AdditiveBlending,uniforms:{clock:{value:0},gain:{value:1}},
   vertexShader:`attribute vec4 strand;varying vec4 flow;void main(){flow=strand;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
   fragmentShader:`varying vec4 flow;uniform float clock,gain;void main(){
     float x=flow.x,u=clamp(flow.y,0.,1.),offset=flow.z;
     float curl=sin(offset*6.2+u*4.5+sin(offset*3.-clock*.47))*.65+.35*sin(offset*11.+u*5.);
     float displace=.11*curl*smoothstep(.02,.50,u);x-=displace;
     float core=exp(-x*x/(.009+.013*u));
     float halo=exp(-x*x/.22);
     float fork=sin(3.14159*u)*(.50+.22*curl);
     float a=x-fork,b=x+fork*.71-.078*sin(offset*4.+u*6.);
     float aa=clamp(.52*fwidth(x),.025,.105);
     float strand=exp(-a*a/(aa*aa+.0015))+.64*exp(-b*b/(aa*aa+.00085));
     float feather=(1.-smoothstep(.66,1.,abs(flow.x)));
     float ember=exp2(-2.6*u)*(1.-smoothstep(.54,1.,u));
     float bright=exp2(-4.1*u)*(1.-smoothstep(.30,.90,u));
     float twist=.5+.5*sin(27.*offset+3.*curl-clock*2.);
     vec3 radiance=vec3(1.,.36,.058)*halo*.31*ember+vec3(1.,.84,.51)*core*.89*bright
       +mix(vec3(1.,.54,.12),vec3(.96,.83,.50),twist)*strand*(.31+.44*twist)*bright;
     gl_FragColor=vec4(radiance,feather*gain*flow.w*(1.-smoothstep(.42,.96,u)));
     #include <colorspace_fragment>
   }`});
 mat.forceSinglePass=true;
 const mesh=new T.Mesh(geo,mat);mesh.frustumCulled=false;mesh.visible=false;mesh.renderOrder=6;scene.add(mesh);
 const samples=[],path=[],spine=Array.from({length:limit+1},()=>({})),anchor=new T.Vector3();let last=-1,activeUntil=-1;
 const cubic=(a,b,c,d,u)=>b+.5*u*(c-a+u*(2*a-5*b+4*c-d+u*(3*(b-c)+d-a)));
 return (f,t,reduced,model,viewRay)=>{
   if(!f){samples.length=0;mesh.visible=false;last=activeUntil=-1;return;}
   path.length=0;
   if(f.effect==='comet'){
     // Start on the koi's back. Project that point along the camera ray to
     // the surface so depth, pitch and swimming bends never open a gap.
     const along=(.44+.105)/1.06,w=along*along,h=f.h+(f.yaw||0);
     anchor.set(w*(.145*Math.sin(f.wag-along*5.3)-.19*f.bend),.072+.012*w*Math.cos(f.wag-along*3.),-.105);
     model.localToWorld(anchor);
     if(Math.abs(viewRay.y)>.001)anchor.addScaledVector(viewRay,(.065-anchor.y)/viewRay.y);
     const x=anchor.x,z=anchor.z;
     // Expire a stopped wake by knot age. Only break the curve on a new
     // meal or a teleport, never just because the koi paused.
     if(samples.length&&(activeUntil!==f.until||Math.hypot(x-samples[0].x,z-samples[0].z)>.85))samples.length=0;
     activeUntil=f.until;
     const energy=ease((durations.comet-(f.until-t))/.24)*ease((f.until-t)/.83),point={x,z,b:t,h,energy};
     // Maintain a minimum distance between knots. When the nose meets an
     // obstacle the back stops moving, so extra strips would pile up there.
     const step=samples.length?Math.hypot(x-samples[0].x,z-samples[0].z):Infinity;
     if(step>=.043&&t-last>=.025){samples.unshift(point);last=t;}
     else if(step>.004)path.push(point);
   }
   while(samples.length&&(t-samples.at(-1).b>life||samples.length>limit))samples.pop();
   path.push(...samples);
   mesh.visible=path.length>=2;if(!mesh.visible)return;
   mat.uniforms.clock.value=t;mat.uniforms.gain.value=reduced?.48:1;
   // The spine follows the back through a turn, filtering the side-to-side
   // tail motion. A raw ribbon folded across itself produces bright spikes.
   const count=path.length,n=(count-1)*sub+1;
   const at=i=>path[Math.max(0,Math.min(count-1,i))];
   for(let j=0;j<count;j++){
     const p=path[j],q=spine[j];
     let x=p.x*5,z=p.z*5;
     for(let k=1;k<=4;k++){
       const l=at(j-k),r=at(j+k);
       x+=(l.x+r.x)*(5-k);z+=(l.z+r.z)*(5-k);
     }
     q.x=j?x/25:p.x;q.z=j?z/25:p.z;
     q.h=p.h;q.b=p.b;q.energy=p.energy;
     q.reach=j?spine[j-1].reach+Math.hypot(q.x-spine[j-1].x,q.z-spine[j-1].z):0;
   }
   // Limit width to the local radius of curvature, especially at a reversal.
   for(let j=0;j<count;j++){
     const a=spine[Math.max(0,j-2)],b=spine[j],c=spine[Math.min(count-1,j+2)];
     b.dx=c.x-a.x;b.dz=c.z-a.z;
     const dx=b.x-a.x,dz=b.z-a.z,ex=c.x-b.x,ez=c.z-b.z;
     const l=Math.hypot(dx,dz),r=Math.hypot(ex,ez);
     const turn=Math.sqrt(Math.max(0,2.-2.*(dx*ex+dz*ez)/Math.max(l*r,.000001)));
     b.radius=(j===0||j===count-1)?.46:Math.min(.46,.44*(l+r)/Math.max(.025,turn));
   }
   const length=spine[count-1].reach;
   let row=0,distance=0,prevX=path[0].x,prevZ=path[0].z;
   for(let i=0;i<n;i++,row++){
     const j=Math.min(path.length-2,Math.floor(i/sub)),u=i/sub-j;
     const a=spine[Math.max(0,j-1)],b=spine[j],c=spine[j+1],d=spine[Math.min(j+2,count-1)];
     const x=cubic(a.x,b.x,c.x,d.x,u),z=cubic(a.z,b.z,c.z,d.z,u);
     distance+=Math.hypot(x-prevX,z-prevZ);prevX=x;prevZ=z;
     let dx=b.dx+(c.dx-b.dx)*u,dz=b.dz+(c.dz-b.dz)*u;
     const len=Math.hypot(dx,dz);if(len>.00001){dx/=len;dz/=len;}else{dx=-Math.sin(b.h);dz=-Math.cos(b.h);}
     const birth=b.b+(c.b-b.b)*u,age=(t-birth)/life;
     const eddy=age*age*(.12*Math.sin(4.*birth+t*.37)+.073*Math.cos(8.1*birth-t*.60));
     const tip=ease((length-b.reach-(c.reach-b.reach)*u)/.50),head=.12+.88*ease(distance/.31);
     const radius=b.radius+(c.radius-b.radius)*u;
     const width=tip*head*Math.min(radius,(.18+.26*Math.sin(Math.PI*age))*(1-age*.63));
     for(let k=0;k<2;k++){
       const across=k?1:-1,dist=eddy+across*width,idx=(row*2+k)*3;
       xyz[idx]=x-dz*dist;xyz[idx+1]=.065;xyz[idx+2]=z+dx*dist;
       const si=(row*2+k)*4;
       data[si]=across;data[si+1]=age;data[si+2]=birth;data[si+3]=(b.energy+(c.energy-b.energy)*u)*ease(distance/.25)*tip*ease(radius/.102);
     }
   }
   geo.setDrawRange(0,(n-1)*6);geo.attributes.position.needsUpdate=geo.attributes.strand.needsUpdate=true;
 };
}
