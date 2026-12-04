// A strip through measured body positions. Its profile is shaded across the
// width, so the core, haze and two curling filaments have independent falloff.
import * as T from 'three';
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
     float l=1.-u;float core=exp(-x*x/(.012+.013*u));
     float halo=exp(-x*x/.22);
     float fork=sin(3.14159*u)*(.38+.20*curl);
     float a=x-fork,b=x+fork*.71-.078*sin(offset*4.+u*6.);
     float aa=max(.030,.52*fwidth(x));
     float strand=exp(-a*a/(aa*aa+.0015))+.64*exp(-b*b/(aa*aa+.00085));
     float feather=(1.-smoothstep(.66,1.,abs(flow.x)));
     float ember=exp2(-2.6*u)*(1.-smoothstep(.54,1.,u));
     float bright=exp2(-4.1*u)*(1.-smoothstep(.30,.90,u));
     vec3 radiance=vec3(1.,.40,.085)*halo*.45*ember+vec3(1.,.83,.47)*core*1.10*bright+vec3(1.,.61,.21)*strand*.72*bright;
     gl_FragColor=vec4(radiance,feather*gain*flow.w);
     #include <colorspace_fragment>
   }`});
 const mesh=new T.Mesh(geo,mat);mesh.frustumCulled=false;mesh.visible=false;mesh.renderOrder=6;scene.add(mesh);
 const samples=[],path=[],anchor=new T.Vector3();let last=-1;
 const cubic=(a,b,c,d,u)=>b+.5*u*(c-a+u*(2*a-5*b+4*c-d+u*(3*(b-c)+d-a)));
 return (f,t,reduced,model,viewRay)=>{
   if(!f){samples.length=0;mesh.visible=false;last=-1;return;}
   path.length=0;
   if(f.effect==='comet'){
     // Start on the koi's back. Project that point along the camera ray to
     // the surface so depth, pitch and swimming bends never open a gap.
     const along=(.44+.105)/1.06,w=along*along,h=f.h+(f.yaw||0);
     anchor.set(w*(.145*Math.sin(f.wag-along*5.3)-.19*f.bend),.072+.012*w*Math.cos(f.wag-along*3.),-.105);
     model.localToWorld(anchor);
     if(Math.abs(viewRay.y)>.001)anchor.addScaledVector(viewRay,(.065-anchor.y)/viewRay.y);
     const x=anchor.x,z=anchor.z;
     if(samples.length&&(t-last>.2||Math.hypot(x-samples[0].x,z-samples[0].z)>.85))samples.length=0;
     const energy=ease((t-f.ateAt)/.23)*ease((f.until-t)/.85),point={x,z,b:t,h,energy};
     if(!samples.length||t-last>=.033){samples.unshift(point);last=t;}
     else if(t>last)path.push(point);
   }
   while(samples.length&&(t-samples.at(-1).b>life||samples.length>limit))samples.pop();
   path.push(...samples);
   mesh.visible=path.length>=2;if(!mesh.visible)return;
   mat.uniforms.clock.value=t;mat.uniforms.gain.value=reduced?.48:1;
   const n=(path.length-1)*sub+1;let row=0;
   for(let i=0;i<n;i++,row++){
     const j=Math.min(path.length-2,Math.floor(i/sub)),u=i/sub-j;
     const a=path[Math.max(0,j-1)],b=path[j],c=path[j+1],d=path[Math.min(j+2,path.length-1)];
     const x=cubic(a.x,b.x,c.x,d.x,u),z=cubic(a.z,b.z,c.z,d.z,u);
     let dx=cubic(a.x,b.x,c.x,d.x,u+.015)-cubic(a.x,b.x,c.x,d.x,u-.015),dz=cubic(a.z,b.z,c.z,d.z,u+.015)-cubic(a.z,b.z,c.z,d.z,u-.015);
     const len=Math.hypot(dx,dz);if(len>.00001){dx/=len;dz/=len;}else{dx=-Math.sin(b.h);dz=-Math.cos(b.h);}
     const birth=b.b+(c.b-b.b)*u,age=(t-birth)/life;
     const eddy=age*age*(.12*Math.sin(4.*birth+t*.37)+.073*Math.cos(8.1*birth-t*.60));
     const tip=.15+.85*Math.min(1,(n-1-i)/5),head=.10+.90*ease((t-birth)/.12);
     const width=tip*head*(.17+.19*Math.sin(Math.PI*age))*(1-age*.63);
     for(let k=0;k<2;k++){
       const across=k?1:-1,dist=eddy+across*width,idx=(row*2+k)*3;
       xyz[idx]=x-dz*dist;xyz[idx+1]=.065;xyz[idx+2]=z+dx*dist;
       const si=(row*2+k)*4;
       data[si]=across;data[si+1]=age;data[si+2]=birth;data[si+3]=(b.energy+(c.energy-b.energy)*u)*(.12+.88*ease((t-birth)/.085));
     }
   }
   geo.setDrawRange(0,(n-1)*6);geo.attributes.position.needsUpdate=geo.attributes.strand.needsUpdate=true;
 };
}
