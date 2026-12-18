// Spatial choreography for the meal, above the existing submerged fish and water.
// Bursts originate at the bite. Bubbles rise, petals settle, and pixel blocks
// assemble in body space before breaking loose. All fish share each draw batch.
import * as T from 'three';
import {splashMaterial} from './interaction-fx.js?v=plume-1';
import {liquidBubbles} from './bubble-film.js?v=plume-1';
import {durations} from './reactions.mjs';
import {voxelFront} from './voxel-transition.mjs';
import {TAU,clamp} from './swim.mjs';
const smooth=x=>(x=clamp(x,0,1))*x*(3-2*x);
const frac=x=>x-Math.floor(x),rand=n=>frac(Math.sin(n*127.1+36.8)*43758.5453);
const mix=(a,b,t)=>a+(b-a)*t;
function petal(){
  const v=[],c=[],ix=[],K=12,L=14;for(let j=0;j<=L;j++)for(let i=0;i<=K;i++){
    // A cupped blade, cleft tip and veins fanning out from the throat.
    const u=i/K*2-1,t=j/L,vEdge=Math.abs(u);
    const w=.425*(Math.sin(Math.PI*t)**.58)*(.84+.26*t)+.004;
    const fold=.12*vEdge**1.65+.025*Math.exp(-30*u*u)+.017*Math.cos(9*u)*t;
    v.push(w*u,fold+.21*t*t+.037*u*t,t-.30-.12*Math.exp(-16*u*u)*t**6);
    const rib=.5+.5*Math.cos((u+.09*Math.sin(t*3.1))*17.);
    const light=.68*smooth(t)+.16*vEdge+.16*rib;
    c.push(.92+.08*light,.092+.67*light,.22+.56*light);
    if(i<K&&j<L){const a=j*(K+1)+i;ix.push(a,a+K+1,a+1,a+1,a+K+1,a+K+2);}
  }const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(v,3));g.setAttribute('color',new T.Float32BufferAttribute(c,3));g.setIndex(ix);g.computeVertexNormals();return g;
}
// A single draw for tiny point lights, flying embers, pollen and starbursts.
// The bright centre is filtered at subpixel sizes to avoid blinking on mobile.
function motes(capacity){
 const g=new T.PlaneGeometry(2,2);
 g.setAttribute('flare',new T.InstancedBufferAttribute(new Float32Array(capacity*2),2).setUsage(T.DynamicDrawUsage));
 const m=new T.ShaderMaterial({transparent:true,depthWrite:false,blending:T.AdditiveBlending,
   vertexShader:`attribute vec2 flare;varying vec2 at;varying vec2 info;varying vec3 tint;
    void main(){
      info=flare;tint=instanceColor;at=position.xy;
      gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
    }`,
   fragmentShader:`varying vec2 at,info;varying vec3 tint;
    void main(){
      float r2=dot(at,at);
      float px=clamp(.32*length(fwidth(at)),.012,.42);
      float disk=exp(-r2/(.026+px*px))*.026/(.026+px*px);
      float glow=exp(-r2*5.5);
      vec2 a=abs(at);
      float rays=exp(-min(a.x,a.y)/(px+.024))*(1.-smoothstep(.0,.91,max(a.x,a.y)));
      vec3 c=mix(tint,vec3(1.,.97,.81),.41*disk);
      float flux=disk*1.18+glow*.18+info.y*rays*.63;
      gl_FragColor=vec4(c,min(1.,flux)*info.x);
      #include <colorspace_fragment>
    }`});
 return [g,m,capacity];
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
   grain:()=>[new T.SphereGeometry(1,9,6),ordinary(0xffffff,.56),97],
   block:()=>[new T.BoxGeometry(1,1,1),ordinary(0xffffff,.49),140],
   petal:()=>[petal(),new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.75}),175],
   lens:()=>liquidBubbles(opt,82),
   droplet:()=>[new T.SphereGeometry(1,10,8),splashMaterial(opt),60],
   spark:()=>motes(212),
   steam:()=>[new T.PlaneGeometry(1,1),basic(0xdce8dc,{map:softSteam(),transparent:true,opacity:.29,depthWrite:false}),72],
   pulse:()=>{const g=new T.PlaneGeometry(2,2);g.rotateX(-Math.PI/2);
     return [g,new T.ShaderMaterial({transparent:true,depthWrite:false,
       vertexShader:`varying vec2 ringUV;varying vec2 ink;void main(){ringUV=uv*2.-1.;ink=instanceColor.rg;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}`,
       fragmentShader:`varying vec2 ringUV;varying vec2 ink;void main(){
         vec2 p=ringUV;
         if(ink.g==0.){
           gl_FragColor=vec4(.014,.063,.063,ink.r*(1.-smoothstep(.06,.84,dot(p,p))));
           #include <colorspace_fragment>
           return;
         }
         float a=atan(p.y,p.x+.00001);float r=length(p)-.87-.009*sin(5.*a)-.008*cos(8.*a);
         float aa=max(.013,fwidth(r)*.72);float crest=exp(-r*r/(aa*aa));
         float trough=exp(-(r+.057)*(r+.057)/(.0018+aa*aa));
         float sunlight=.28+.72*max(0.,cos(a-.74));float c=crest*sunlight,v=trough*.43;
         if(c+v<.012)discard;gl_FragColor=vec4(mix(vec3(.035,.14,.14),vec3(.73,1.,.89),c/max(.001,c+v)),min(.8,c+v)*ink.r);
         #include <colorspace_fragment>
       }`}),42]}
 };
 function batch(k){if(!batches[k]){const [g,m,max]=definitions[k]();const obj=new T.InstancedMesh(g,m,max);obj.count=0;obj.frustumCulled=false;obj.instanceMatrix.setUsage(T.DynamicDrawUsage);obj.renderOrder=k==='lens'?8:k==='pulse'?5:7;scene.add(obj);batches[k]={obj,max};}return batches[k];}
 function draw(k,x,y,z,sx,sy,sz,rx,ry,rz,color,age=0,angle=0){
   const {obj,max}=batch(k);if(obj.count>=max||sx<=.0003)return;
   d.position.set(x,y,z);d.scale.set(sx,sy,sz);d.rotation.set(rx,ry,rz,'YXZ');d.updateMatrix();obj.setMatrixAt(obj.count,d.matrix);if(k==='lens')obj.geometry.attributes.film.setXY(obj.count,age,angle);if(k==='spark')obj.geometry.attributes.flare.setXY(obj.count,age,angle);
   if(color!==undefined)obj.setColorAt(obj.count,col.setHex(color));
   obj.count++;
 }
 function gleam(x,y,z,size,stretch,turn,color,brightness,star){
   draw('spark',x,y,z,size,size*stretch,1,-Math.PI*64/180,0,turn,color,brightness,star);
 }
 let serial=0;function emit(k,x,y,z,b,life,extra={}){
   if(parts.length>=480)return;const id=++serial;parts.push({k,x,y,z,b,life,id,a:rand(id)*TAU,r:rand(id+7),...extra});
 }
 function nose(f){return [f.x+Math.sin(f.h)*f.length*.41,f.z+Math.cos(f.h)*f.length*.41];}
 function start(f,p,t,reduced){const [x,z]=nose(f),k=p.type;const n=(a,b)=>reduced?b:a;
   if(k!=='rice'||!clock.has(f.id))clock.set(f.id,{next:t+.1,shed:0,vapor:0,lastX:Infinity,lastZ:Infinity});
   // The main splash already bends the water at the bite.
   if(k==='blossom'||k==='bubble')stamps.push({k,b:t,x,z,second:false});
   if(k==='rice'){
     for(let j=0;j<n(7,3);j++){const a=j*2.4,r=.25+.36*rand(j+4);emit('grain',x+Math.sin(a)*r,.08,z+Math.cos(a)*r,t+j*.012,.47+.21*rand(j),{to:f});}
     emit('pulse',x,.025,z,t+.055,1.22,{rad:.86});
     for(let i=0;i<n(7,3);i++)emit('glint',x,.06,z,t+i*.043,.47+.44*rand(i),{reach:.19+.29*rand(i+2),clr:0xffe9b1});
   }
   if(k==='bubble'){
     for(let i=0;i<n(7,3);i++)emit('lens',x,.04,z,t+i*.086,1.42+.65*rand(i+5),{a:i*2.40+.17,sz:i===2?.39:i===0?.25:.10+.10*rand(i+9)});
     if(!reduced)for(let i=0;i<8;i++)emit('lens',x,.033,z,t+i*.064,.64+.57*rand(i),{sz:.041+.038*rand(i+6),tiny:true});
   }
   if(k==='blossom'){
     emit('shade',x,.019,z,t,4.11,{sz:reduced?.49:.63});
     for(let i=0;i<n(10,3);i++)emit('glint',x,.14,z,t+.39+i*.066,.73+.56*rand(i),{reach:.11+.35*rand(i+3),clr:0xffb76e});
     const rings=reduced?[2,0]:[2,1,0];
     for(const j of rings){const count=[5,7,9][j];
       for(let i=0;i<count;i++)emit('petal',x,.04,z,t+.19*(2-j)+.055*rand(i+8*j),3.75+.32*rand(i+j),{a:TAU*i/count+j*.46+.08*rand(i+4*j),ring:j,sz:[.29,.44,.54][j]*(.90+.17*rand(i+8*j))*(reduced?.8:1),loose:!reduced&&j===2&&i%3===1});}
     for(let j=0;j<n(13,5);j++)emit('stamen',x,.109,z,t+.4+j*.014,2.94,{a:j*2.40,reach:.023+.076*Math.sqrt(j/13),sz:.022+.013*rand(j+9)});
   }
   if(k==='spicy'||k==='comet'||k==='disco')for(let i=0;i<n(k==='spicy'?23:16,6);i++)emit('spark',x,.1,z,t+.025*i,.32+.57*rand(i+4),{reach:.33+.50*rand(i+2),clr:k==='disco'?glassColors[i%4]:i%3?0xffc457:0xffecac});
   if(k==='voxel')for(let i=0;i<n(19,7);i++){
     const contact=.19+.55*i/(n(19,7)-1);
     const local=(.44-1.06*voxelFront(f.until,t+contact))*f.length;
     emit('assemble',x,.03,z,t+contact-.19,.285,{to:f,a:TAU*rand(i+1),local});
   }
 }
 function stream(f,t,reduced){
   const k=f.effect,q=clock.get(f.id);if(!q||!k)return;
   const left=f.until-t,age=durations[k]-left;
   if(k==='voxel'&&left<=1.12&&voxelFront(f.until,t)>=0&&t>=q.shed){
     q.shed=t+(reduced?.21:.073);
     const axial=(.44-1.06*voxelFront(f.until,t))*f.length,side=.088*Math.sin(serial*3.52);
     emit('chip',f.x+Math.sin(f.h)*axial+side*Math.cos(f.h),.055,f.z+Math.cos(f.h)*axial-side*Math.sin(f.h),t,.48+.13*rand(serial),{clr:blockColors[serial%6],reach:.17+.22*rand(serial+5),settle:true});
   }
   if(t<q.next||left<.16)return;
   const hz={disco:11,spicy:23,bubble:4.4,voxel:7,blossom:4.7,comet:21}[k];
   if(!hz)return;
   q.next=t+(reduced?3.2:1)/hz;
   const [x,z]=nose(f),h=f.h+f.yaw,tail=f.length*.42;
   const wag=f.length*(.081*Math.sin(f.wag-4.3)-.1*f.bend);
   const tx=f.x-Math.sin(h)*tail+Math.cos(h)*wag;
   const tz=f.z-Math.cos(h)*tail-Math.sin(h)*wag;
   if(k==='bubble'){
     const sz=serial%5===0?.30:.10+.12*rand(serial);
     emit('lens',x,.035,z,t,1.54+.51*rand(serial),{sz});
     if(!reduced)emit('lens',x,.034,z,t+.065,.85+.35*rand(serial),{sz:.040+.049*rand(serial+3),tiny:true});
   }
   if(k==='spicy'){
     if(!reduced&&t>q.vapor){q.vapor=t+.15;emit('steam',tx,.05,tz,t,.74,{back:h});}
     emit('cinder',tx,.15,tz,t,.46+.45*rand(serial),{back:h,clr:serial%2?0xff8223:0xffb436});
   }
   if(k==='disco')emit('glint',f.x,.095,f.z,t,.45+.3*rand(serial),{reach:.40+1.02*rand(serial+7),clr:glassColors[serial%4]});
   if(k==='voxel'&&left>1.12&&age>.79)emit('chip',tx,.1,tz,t,.66,{clr:blockColors[serial%6],reach:.25+rand(serial)*.34});
   if(k==='blossom'&&age>.57){
     const side=q.side=-(q.side||1);
     emit('drift',tx,.06,tz,t,2.35+rand(serial),{sz:.15+.16*rand(serial+4),back:h,side,quiet:reduced});
     if(!reduced)emit('glint',tx,.10,tz,t,.92,{reach:.18+rand(serial)*.26,clr:0xffc687});
   }
   if(k==='comet'){
     if(Math.hypot(tx-q.lastX,tz-q.lastZ)<.055)return;
     q.lastX=tx;q.lastZ=tz;
     emit('dust',tx,.063,tz,t,.64+.58*rand(serial),{back:h,star:serial%4===0,clr:serial%4===0?0xffedb2:0xffb756});
   }
 }
 function tick(fish,t,reduced){for(const b of Object.values(batches))b.obj.count=0;for(const f of fish)stream(f,t,reduced);
   for(let i=stamps.length-1;i>=0;i--){const a=stamps[i];if(t-a.b>.34&&!a.second){a.second=true;env.ripple(a.x,a.z,t,.33);}if(t-a.b>1.6)stamps.splice(i,1);}
   for(let i=parts.length-1;i>=0;i--){const p=parts[i],u=(t-p.b)/p.life;if(u<0)continue;
     if(p.k==='lens'){
       // Film, spray and sound share a moving origin. The smallest air beads
       // silently dissolve, leaving the larger ones to disturb the surface.
       const v=Math.min(1,u),swell=1-(1-v)**2,drift=(.53+.51*p.r)*v;
       const sway=.092*Math.sin(TAU*v+p.id)*Math.sin(Math.PI*v);
       const x=p.x+.96*Math.sin(p.a)*drift+sway,z=p.z+.78*Math.cos(p.a)*drift-.43*sway;
       const y=p.y+p.sz*(.31+.43*Math.sin(Math.PI*v))+.094*swell;
       const r=p.sz*smooth(v/.12)*(.55+.52*swell)*(1-.15*smooth((v-.88)/.12));
       const wobble=.062*Math.sin(12*v+p.a);
       if(!p.tiny&&!p.popped&&v>=.90){
         p.popped=true;onPop?.(p.sz);
         const dx=x+.61*r*Math.cos(p.a),dz=z-.61*r*Math.sin(p.a);
         if(!reduced){
           emit('glint',dx,y,dz,t,.24,{reach:.015,clr:0xbef8ff});
           for(let j=0;j<(p.sz>.18?5:3);j++)emit('spray',dx,y,dz,t+j*.006,.27+.13*rand(p.id+j),
             {a:p.a+Math.PI*.5+(j-2)*.72,reach:r*(1.1+.63*rand(p.id-j)),sz:.010+.053*r});
           if(p.sz>.215)env.ripple(x,z,t+.15,.21+p.sz*.48);
           else emit('pulse',x,.024,z,t+.15,.49,{rad:r*2.05,soft:true});
         }
       }
       if(v<1)draw('lens',x,y,z,r*(1+wobble),r*(1-.89*wobble),r,0,0,0,undefined,v,p.a);
     }
     if(u>=1){parts.splice(i,1);continue;}
     const A=Math.sin(p.a),B=Math.cos(p.a),envl=Math.sin(Math.PI*u),s=1-(1-u)**2;
     const fade=1-smooth((u-.65)/.35);let x=p.x,y=p.y,z=p.z;
     if(p.k==='spray'){const sz=p.sz*fade;draw('droplet',x+A*p.reach*s,.03+(y-.03)*(1-u)+.18*envl,z+B*p.reach*s,sz*.78,sz*(1.48-.48*envl),sz*.78,.4*B,0,-.4*A);}
     if(p.k==='grain'){const [ex,ez]=nose(p.to);x=mix(x,ex,s)+.074*B*envl;z=mix(z,ez,s)-.074*A*envl;const sz=(.023+.018*p.r)*fade;draw('grain',x,y+.15*envl,z,sz,sz*.61,sz*1.66,0,p.a+u*1.3,u,0xffeac4);}
     if(p.k==='pulse'){const r=.07+p.rad*s;draw('pulse',x,y,z,r,1,r,0,0,0,muteRing(u,p.soft));}
     if(p.k==='shade'){
       const w=p.sz*smooth(u/.25)*(1-smooth((u-.69)/.31));
       draw('pulse',x+.17*u+.019,y,z+.12*u+.046,w,1,w,0,0,0,0x9c0000);
     }
     if(p.k==='petal'){const open=smooth(u/(.18+.08*p.r+.068*(2-p.ring))),drift=p.loose?smooth((u-.40-.09*p.r)/.43):0,rad=(.035+.075*p.ring)*open+(.61+.34*p.r)*drift,angle=p.a+.13*u+.32*drift;
       x+=Math.sin(angle)*rad+.17*u;z+=Math.cos(angle)*rad+.12*u;y+=.016*(2-p.ring)+.07*Math.sin(Math.PI*open)+.18*Math.sin(Math.PI*drift);
       const drop=p.loose?fade:1-smooth((u-.76)/.24),sz=p.sz*(.12+.88*open)*drop;draw('petal',x,y,z,sz,sz,sz,-1.10*(1-open)-.23*(2-p.ring)+.61*Math.sin(drift*6+p.a)*drift,angle,.90*Math.sin(drift*6)*drift);}
     if(p.k==='stamen'){const q=p.sz*smooth(u/.18)*fade;draw('grain',x+A*p.reach+.17*u,y+.06,z+B*p.reach+.12*u,q,q*1.74,q,.51,p.a,.12,0xffbd2a);}
     if(p.k==='assemble'){const h=p.to.h+p.to.yaw,rr=(1-s)*(.18+.31*p.r),sz=(.044+.038*p.r)*smooth(u/.16)*(1-smooth((u-.73)/.27));
       x=p.to.x+Math.sin(h)*p.local+Math.sin(p.a+u*1.7)*rr;z=p.to.z+Math.cos(h)*p.local+Math.cos(p.a+u*1.7)*rr;y=.10+rr*(.2+.4*p.r);
       draw('block',x,y,z,sz,sz,sz,0,h,0,blockColors[p.id%6]);}
     if(p.k==='chip'){const sz=(.047+.079*p.r)*fade;draw('block',x+A*p.reach*s,y+(p.settle?.23:.52)*envl,z+B*p.reach*s,sz,sz,sz,u*.75,p.a+u*.75,.38*u,p.clr);}
     if(p.k==='drift'){
       const spread=p.side*(.18+.34*p.r)*s;
       const roll=p.quiet?0:Math.sin(8*u+p.a)*(1-smooth(u/.55));
       x+=.21*u+Math.cos(p.back)*spread+.073*A*envl;
       z+=.19*u-Math.sin(p.back)*spread+.11*B*envl;
       y+=(p.quiet?.03:.19)*Math.sin(Math.PI*Math.min(1,u*2.6))-.023*u;
       const sz=p.sz*smooth(u/.091)*fade;
       draw('petal',x,y,z,sz,sz,sz,.72*roll,p.a+u*1.1*p.side,.8*roll);
     }
     if(p.k==='steam'){
       const sz=(.18+.54*s)*envl**.62;
       draw('steam',x+.23*A*s-Math.sin(p.back)*.32*s,y+.54*s,z+.16*B*s-Math.cos(p.back)*.32*s,sz,sz*1.48,sz,-1.09,0,p.a+.54*u);
     }
     if(p.k==='spark'||p.k==='cinder'){
       const fire=p.k==='cinder',reach=fire?.22+.2*p.r:p.reach;
       const dx=A*reach-(fire?Math.sin(p.back)*.61:0),dz=B*reach-(fire?Math.cos(p.back)*.61:0);
       x+=dx*s+.057*Math.sin(p.a+u*7)*envl;z+=dz*s;
       const sz=.041+.067*p.r,streak=fire?2.45-1.56*u:1.7-.7*u;
       const tilt=Math.atan2(dx,-dz+.24*(1.-2.*u));
       gleam(x,y+(fire?.51:.38)*envl+.16*s,z,sz,streak,-tilt,p.clr,envl**.58,fire?0:.25);
     }
     if(p.k==='dust'){
       const dist=(.068+.35*p.r)*s;
       x+=A*dist;z+=B*dist;
       const twinkle=.60+.40*Math.sin(11*u+p.a);
       gleam(x,y+.11*s,z,(p.star?.14:.068)*(.61+.73*p.r),p.star?1.28:1.,.26*A+u*.53,p.clr,envl*twinkle,p.star?1.:0.);
     }
     if(p.k==='glint'){
       x+=p.reach*(A+.13*B*u);z+=p.reach*(B-.13*A*u);
       gleam(x,y+.08*envl,z,.064+.105*p.r,1.32,.32*A+.82*u,p.clr,envl**1.6,1.);
     }
   }
   for(const {obj} of Object.values(batches)){
     obj.visible=obj.count>0;if(!obj.visible)continue;
     obj.instanceMatrix.needsUpdate=true;
     const attr=obj.geometry.attributes.film??obj.geometry.attributes.flare;
     if(attr)attr.needsUpdate=true;
     if(obj.instanceColor)obj.instanceColor.needsUpdate=true;
   }
 }
 function muteRing(u,soft){const strength=(soft?.42:.73)*smooth(u/.12)*(1-smooth((u-.40)/.60));return col.setRGB(strength,strength,strength).getHex();}
 return {start,tick,clear(){parts.length=stamps.length=0;clock.clear();for(const {obj} of Object.values(batches)){obj.count=0;obj.visible=false;}}};
}
