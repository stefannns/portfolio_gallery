// Spatial choreography for the meal, above the existing submerged fish and water.
// Bursts originate at the bite. Bubbles rise, petals settle, and pixel blocks
// assemble in body space before breaking loose. All fish share each draw batch.
import * as T from 'three';
import {liquidBubbles} from './bubble-film.js';
import {TAU,clamp} from './swim.mjs';
const smooth=x=>(x=clamp(x,0,1))*x*(3-2*x);
const frac=x=>x-Math.floor(x),rand=n=>frac(Math.sin(n*127.1+36.8)*43758.5453);
const mix=(a,b,t)=>a+(b-a)*t;
function petal(){
  const v=[],c=[],ix=[],K=12,L=14;for(let j=0;j<=L;j++)for(let i=0;i<=K;i++){
    const u=i/K*2-1,t=j/L,w=.41*(Math.sin(Math.PI*t)**.58)+.007;
    v.push(w*u,.11*Math.abs(u)**1.6+.23*t*t+.04*Math.abs(u)*t,(t-.30)-.13*Math.exp(-13*u*u)*t**6);
    const rib=.5+.5*Math.cos((u+.13*Math.sin(t*3.1))*16.);const tip=smooth(t);
    c.push(.93+.07*tip,.26+.42*tip+.10*Math.abs(u)+.034*rib,.36+.42*tip+.03*rib);
    if(i<K&&j<L){const a=j*(K+1)+i;ix.push(a,a+K+1,a+1,a+1,a+K+1,a+K+2);}
  }const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(v,3));g.setAttribute('color',new T.Float32BufferAttribute(c,3));g.setIndex(ix);g.computeVertexNormals();return g;
}
function softSteam(){
 const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d');
 for(let j=0;j<13;j++){
   const a=j*2.39,x=32+Math.cos(a)*9*rand(j+2),y=32+Math.sin(a)*13*rand(j+45),r=12+9*rand(j+6);
   const gr=g.createRadialGradient(x,y,0,x,y,r);gr.addColorStop(0,'rgba(239,244,223,.22)');gr.addColorStop(.52,'rgba(226,240,233,.08)');gr.addColorStop(1,'rgba(215,239,234,0)');g.fillStyle=gr;g.fillRect(0,0,64,64);
 }const tex=new T.CanvasTexture(c);tex.colorSpace=T.SRGBColorSpace;return tex;
}
const blockColors=[0xc95d3e,0xffbf75,0xffe8c3,0x3e9c93,0xa8e2cc,0x36595c],glassColors=[0xffcd72,0xfc94bd,0x80ece5,0xcba3fa];
export function mealVFX(scene,opt,env,onPop){
 const batches={},parts=[],stamps=[],d=new T.Object3D(),col=new T.Color(),clock=new Map();
 const basic=(color,extra)=>new T.MeshBasicMaterial({color,...extra});
 const ordinary=(color,roughness)=>new T.MeshStandardMaterial({color,roughness});
 const definitions={
   grain:()=>[new T.SphereGeometry(1,9,6),ordinary(0xffe8a6,.57),65],
   block:()=>[new T.BoxGeometry(1,1,1),ordinary(0xffffff,.49),140],
   petal:()=>[petal(),new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.72}),100],
   lens:()=>liquidBubbles(opt,50),
   droplet:()=>[new T.SphereGeometry(1,10,8),new T.MeshPhysicalMaterial({color:0xbce2db,roughness:.12,clearcoat:1,metalness:.23}),60],
   spark:()=>[new T.OctahedronGeometry(1),basic(0xffffff,{toneMapped:false}),100],
   steam:()=>[new T.PlaneGeometry(1,1),basic(0xdce8dc,{map:softSteam(),transparent:true,opacity:.44,depthWrite:false,side:T.DoubleSide}),72],
   pulse:()=>{const g=new T.PlaneGeometry(2,2);g.rotateX(-Math.PI/2);
     return [g,new T.ShaderMaterial({transparent:true,depthWrite:false,
       vertexShader:`varying vec2 ringUV;varying float strength;void main(){ringUV=uv*2.-1.;strength=instanceColor.r;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}`,
       fragmentShader:`varying vec2 ringUV;varying float strength;void main(){
         vec2 p=ringUV;float a=atan(p.y,p.x+.00001);float r=length(p)-.87-.009*sin(5.*a)-.008*cos(8.*a);
         float aa=max(.013,fwidth(r)*.72);float crest=exp(-r*r/(aa*aa));
         float trough=exp(-(r+.057)*(r+.057)/(.0018+aa*aa));
         float sunlight=.28+.72*max(0.,cos(a-.74));float c=crest*sunlight,v=trough*.43;
         if(c+v<.012)discard;gl_FragColor=vec4(mix(vec3(.035,.14,.14),vec3(.73,1.,.89),c/max(.001,c+v)),min(.8,c+v)*strength);
         #include <colorspace_fragment>
       }`}),42]}
 };
 function batch(k){if(!batches[k]){const [g,m,max]=definitions[k]();const obj=new T.InstancedMesh(g,m,max);obj.count=0;obj.frustumCulled=false;obj.instanceMatrix.setUsage(T.DynamicDrawUsage);obj.renderOrder=k==='lens'?8:k==='pulse'?5:7;scene.add(obj);batches[k]={obj,max};}return batches[k];}
 function draw(k,x,y,z,sx,sy,sz,rx,ry,rz,color,age=0,angle=0){
   const {obj,max}=batch(k);if(obj.count>=max||sx<=.0003)return;
   d.position.set(x,y,z);d.scale.set(sx,sy,sz);d.rotation.set(rx,ry,rz,'YXZ');d.updateMatrix();obj.setMatrixAt(obj.count,d.matrix);if(k==='lens')obj.geometry.attributes.film.setXY(obj.count,age,angle);if(color!==undefined)obj.setColorAt(obj.count,col.setHex(color));obj.count++;
 }
 let serial=0;function emit(k,x,y,z,b,life,extra={}){
   if(parts.length>=340)return;const id=++serial;parts.push({k,x,y,z,b,life,id,a:rand(id)*TAU,r:rand(id+7),...extra});
 }
 function nose(f){return [f.x+Math.sin(f.h)*f.length*.41,f.z+Math.cos(f.h)*f.length*.41];}
 function start(f,p,t,reduced){const [x,z]=nose(f),k=p.type;const n=(a,b)=>reduced?b:a;
   clock.set(f.id,{next:t+.1,shed:0});stamps.push({k,b:t,x,z,second:false});
   if(k==='rice'){
     for(let j=0;j<n(7,3);j++){const a=j*2.4,r=.24+.31*rand(j+4);emit('grain',x+Math.sin(a)*r,.08,z+Math.cos(a)*r,t+j*.012,.47+.21*rand(j),{to:f});}
     emit('pulse',x,.025,z,t+.055,1.12,{rad:.90});
   }
   if(k==='bubble'){for(let i=0;i<n(6,3);i++)emit('lens',x,.04,z,t+i*.11,1.42+.65*rand(i+5),{sz:i===2?.37:i===0?.24:.10+.10*rand(i+9)});}
   if(k==='blossom'){
     const rings=reduced?[2,0]:[2,1,0];
     for(const j of rings){const count=[5,7,9][j];
       for(let i=0;i<count;i++)emit('petal',x,.04,z,t+.19*(2-j)+.055*rand(i+8*j),3.75+.32*rand(i+j),{a:TAU*i/count+j*.46,ring:j,sz:[.29,.46,.58][j]*(reduced?.8:1),loose:!reduced&&j===2&&i%3===1});}
     for(let j=0;j<n(9,4);j++)emit('stamen',x,.066,z,t+.4+j*.014,2.94,{a:TAU*j/9,reach:.024+.046*rand(j),sz:.018+.012*rand(j+9)});
   }
   if(k==='spicy'||k==='comet'||k==='disco')for(let i=0;i<n(k==='spicy'?23:16,6);i++)emit('spark',x,.1,z,t+.025*i,.32+.57*rand(i+4),{reach:.33+.50*rand(i+2),clr:k==='disco'?glassColors[i%4]:i%3?0xffc457:0xffecac});
   if(k==='voxel')for(let i=0;i<n(19,7);i++){const longitudinal=i/(n(19,7)-1);emit('assemble',x,.03,z,t+longitudinal*.62,.33+.08*rand(i),{to:f,a:TAU*rand(i+1),local:(.42-.96*longitudinal)*f.length});}
 }
 function stream(f,t,reduced){const k=f.effect,q=clock.get(f.id);if(!q||!k)return;
   const left=f.until-t;
   if(k==='voxel'&&left<=1.12&&left>0&&t>=(q.shed||0)){
     q.shed=t+(reduced?.21:.094);const u=smooth(left/1.12),axial=(.44-1.06*u)*f.length,side=.088*Math.sin(serial*3.52);
     emit('chip',f.x+Math.sin(f.h)*axial+side*Math.cos(f.h),.055,f.z+Math.cos(f.h)*axial-side*Math.sin(f.h),t,.48+.13*rand(serial),{clr:blockColors[serial%6],reach:.17+.22*rand(serial+5),settle:true});
   }
   if(t<q.next||left<.15)return;
   const hz={disco:5,spicy:13,bubble:3.75,voxel:7,blossom:0,comet:0}[k]||0;if(!hz)return;q.next=t+(reduced?2.8:1)/hz;
   const [x,z]=nose(f),tail=f.length*.41,tx=f.x-Math.sin(f.h)*tail,tz=f.z-Math.cos(f.h)*tail;
   if(k==='bubble'){emit('lens',x,.035,z,t,1.45+.49*rand(serial),{sz:serial%5===0?.32:.12+.10*rand(serial)});}
   if(k==='spicy'){
     emit('steam',tx,.05,tz,t,.89,{back:f.h});if(serial%3!==0)emit('cinder',tx,.18,tz,t,.65,{back:f.h});
   }
   if(k==='disco')emit('glint',f.x,.095,f.z,t,.52,{reach:.54+.73*rand(serial),clr:glassColors[serial%4]});
   if(k==='voxel'&&left>1.12)emit('chip',tx,.1,tz,t,.66,{clr:blockColors[serial%6],reach:.25+rand(serial)*.34});
 }
 function tick(fish,t,reduced){for(const b of Object.values(batches))b.obj.count=0;for(const f of fish)stream(f,t,reduced);
   for(let i=stamps.length-1;i>=0;i--){const a=stamps[i];if(t-a.b>.34&&!a.second){a.second=true;env.ripple(a.x,a.z,t,a.k==='spicy'||a.k==='comet'?.86:.53);}if(t-a.b>1.6)stamps.splice(i,1);}
   for(let i=parts.length-1;i>=0;i--){const p=parts[i],u=(t-p.b)/p.life;if(u<0)continue;
     if(p.k==='lens'&&!p.popped&&u>=.895){p.popped=true;const drift=.895;const dx=p.x+.77*Math.sin(p.a)*(.5+.5*p.r)*drift,dz=p.z+.62*Math.cos(p.a)*(.5+.5*p.r)*drift;
       if(!reduced)for(let j=0;j<5;j++)emit('spray',dx+.45*p.sz*Math.sin(p.a),p.y+p.sz*.47,dz+.45*p.sz*Math.cos(p.a),t+j*.009,.25+.14*rand(p.id+j),{a:p.a+(j-2)*.57,reach:p.sz*(1.15+.65*rand(p.id-j)),sz:.017+.08*p.sz});
     }
     if(u>=1){if(p.k==='lens'){onPop?.(p.sz);const x=p.x+.77*Math.sin(p.a)*(.50+.50*p.r),z=p.z+.62*Math.cos(p.a)*(.50+.50*p.r);env.ripple(x,z,t,.38+p.sz);if(!reduced){emit('pulse',x,.035,z,t,.48,{rad:p.sz*2.5});}}parts.splice(i,1);continue;}
     const A=Math.sin(p.a),B=Math.cos(p.a),envl=Math.sin(Math.PI*u),s=1-(1-u)**2;
     const fade=1-smooth((u-.65)/.35);let x=p.x,y=p.y,z=p.z;
     if(p.k==='spray'){const sz=p.sz*fade;draw('droplet',x+A*p.reach*s,.03+(y-.03)*(1-u)+.18*envl,z+B*p.reach*s,sz*.78,sz*(1.48-.48*envl),sz*.78,.4*B,0,-.4*A);}
     if(p.k==='grain'){const [ex,ez]=nose(p.to);x=mix(x,ex,s)+.074*B*envl;z=mix(z,ez,s)-.074*A*envl;const sz=(.022+.017*p.r)*fade;draw('grain',x,y+.15*envl,z,sz,sz*.63,sz*1.55,0,p.a+u*1.3,u,undefined);}
     if(p.k==='pulse'){const r=.07+p.rad*s;draw('pulse',x,y,z,r,1,r,0,0,0,muteRing(u));}
     if(p.k==='lens'){const r=p.sz*(.46+.61*s)*(1-.16*smooth((u-.87)/.13));x+=.77*A*(.50+.50*p.r)*u+.12*Math.sin(u*TAU+p.id)*envl;z+=.62*B*(.50+.50*p.r)*u;y+=p.sz*(.30+.34*envl);draw('lens',x,y,z,r*(1+.06*envl),r*(1-.12*envl),r,0,0,0,undefined,u,p.a);}
     if(p.k==='petal'){const open=smooth(u/(.23+.08*(2-p.ring))),drift=p.loose?smooth((u-.40-.09*p.r)/.43):0,rad=(.035+.075*p.ring)*open+(.61+.34*p.r)*drift,angle=p.a+.08*u+.32*drift;
       x+=Math.sin(angle)*rad+.17*u;z+=Math.cos(angle)*rad+.12*u;y+=.016*(2-p.ring)+.07*Math.sin(Math.PI*open)+.18*Math.sin(Math.PI*drift);
       const drop=p.loose?fade:1-smooth((u-.76)/.24),sz=p.sz*(.23+.77*open)*drop;draw('petal',x,y,z,sz,sz,sz,-1.10*(1-open)-.23*(2-p.ring)+.61*Math.sin(drift*6+p.a)*drift,angle,.90*Math.sin(drift*6)*drift);}
     if(p.k==='stamen'){const q=p.sz*smooth(u/.18)*fade;draw('grain',x+A*p.reach+.17*u,y+.06,z+B*p.reach+.12*u,q,q*1.65,q,0,p.a,.36,0xffce55);}
     if(p.k==='assemble'){const h=p.to.h,rr=(1-s)*(.18+.31*p.r),sz=(.044+.038*p.r)*smooth(u/.16)*(1-smooth((u-.73)/.27));
       x=p.to.x+Math.sin(h)*p.local+Math.sin(p.a+u*1.7)*rr;z=p.to.z+Math.cos(h)*p.local+Math.cos(p.a+u*1.7)*rr;y=.10+rr*(.2+.4*p.r);
       draw('block',x,y,z,sz,sz,sz,0,h,0,blockColors[p.id%6]);}
     if(p.k==='chip'){const sz=(.047+.079*p.r)*fade;draw('block',x+A*p.reach*s,y+(p.settle?.23:.52)*envl,z+B*p.reach*s,sz,sz,sz,u*.75,p.a+u*.75,.38*u,p.clr);}
     if(p.k==='steam'){const sz=(.18+.48*s)*Math.sin(Math.PI*u)**.55;
       draw('steam',x+.15*A*s-Math.sin(p.back)*.26*s,y+.65*s,z+.17*B*s-Math.cos(p.back)*.26*s,sz,sz*1.25,sz,-1.09,p.a*.08,.31*A+.31*u);}
     if(p.k==='spark'||p.k==='cinder'){const fire=p.k==='cinder',reach=fire?.31:p.reach;
       x+=A*reach*s-(fire?Math.sin(p.back)*.39*s:0);z+=B*reach*s-(fire?Math.cos(p.back)*.39*s:0);
       const sz=(.020+.026*p.r)*fade;draw('spark',x,y+(fire?.69:.51)*envl+.13*s,z,sz,sz*(fire?2.7:1.7),sz,.53*B,0,-.53*A,p.clr||0xffa155);}
     if(p.k==='glint'){const sz=(.048+.055*p.r)*envl**1.5;x+=p.reach*A;z+=p.reach*B;draw('spark',x,.08,z,sz*.23,sz*.17,sz,0,p.a,0,p.clr);draw('spark',x,.08,z,sz*.23,sz*.17,sz*.82,0,p.a+Math.PI/2,0,0xffffff);}
   }
   for(const b of Object.values(batches)){b.obj.visible=b.obj.count>0;b.obj.instanceMatrix.needsUpdate=true;if(b.obj.geometry.attributes.film)b.obj.geometry.attributes.film.needsUpdate=true;if(b.obj.instanceColor)b.obj.instanceColor.needsUpdate=true;}
 }
 function muteRing(u){const strength=.87*smooth(u/.12)*(1-smooth((u-.40)/.60));return col.setRGB(strength,strength,strength).getHex();}
 return {start,tick,clear(){parts.length=stamps.length=0;clock.clear();for(const {obj} of Object.values(batches)){obj.count=0;obj.visible=false;}}};
}
