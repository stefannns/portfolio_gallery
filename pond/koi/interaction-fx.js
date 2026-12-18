import * as T from 'three';
import {durations} from './reactions.mjs';
import {voxelFront} from './voxel-transition.mjs';
import {TAU} from './swim.mjs';

// Impact sheets are open, fluted cups. A short radial sheet is followed by a
// central return jet and separated ballistic beads, then only the water ripples.
function crown(){
  const p=[],edge=[],idx=[],N=72;
  for(let j=0;j<=N;j++){const a=TAU*j/N,tooth=(.5+.5*Math.cos(9*a+.65*Math.sin(3*a)))**4;
    for(let k=0;k<4;k++){
      const v=k/3,r=.42+.52*v+.08*Math.sin(Math.PI*v);
      p.push(r*Math.cos(a),v**1.4*(.43+tooth*.54+.09*Math.sin(a*5)),r*Math.sin(a));
      edge.push(v);
      if(j<N&&k<3){const i=j*4+k;idx.push(i,i+4,i+1,i+4,i+5,i+1);}
    }}
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setAttribute('rim',new T.Float32BufferAttribute(edge,1));g.setIndex(idx);g.computeVertexNormals();return g;
}
// Both the crown and the droplets sample the submerged scene that is
// already available to the surface. No transmission pass or extra targets.
export function splashMaterial(opt,sheet=false){
 const mat=new T.ShaderMaterial({
  transparent:true,depthWrite:false,side:sheet?T.DoubleSide:T.FrontSide,
  uniforms:{bed:{value:opt.texture},gain:{value:1},dims:{value:opt.size}},
  vertexShader:`
   varying vec3 N;varying float lip;
   #ifndef USE_INSTANCING
    attribute float rim;
   #endif
   void main(){
     vec4 p=vec4(position,1.);
     #ifdef USE_INSTANCING
       mat3 M=mat3(instanceMatrix);
       vec3 scale2=vec3(dot(M[0],M[0]),dot(M[1],M[1]),dot(M[2],M[2]));
       N=normalMatrix*M*(normal/max(scale2,vec3(.0000001)));
       p=instanceMatrix*p;lip=0.;
     #else
       N=normalMatrix*normal;lip=rim;
     #endif
     gl_Position=projectionMatrix*modelViewMatrix*p;
   }`,
  fragmentShader:`
   varying vec3 N;varying float lip;
   uniform sampler2D bed;uniform float gain;uniform vec2 dims;
   void main(){
     vec3 n=normalize(N);if(n.z<0.)n=-n;
     float rim=1.-n.z;
     #ifdef USE_INSTANCING
       float width=1.7,edge=0.,alpha=.69+.26*rim;
     #else
       float width=5.7,edge=smoothstep(.79,1.,lip);
       float alpha=(.15+.49*lip+.28*edge)*gain;
     #endif
     vec3 tr=texture2D(bed,(gl_FragCoord.xy-width*n.xy)/dims).rgb;
     float glint=pow(max(0.,dot(n,vec3(-.41,.52,.75))),24.);
     float sky=clamp(.33+.42*n.y-.25*n.x,0.,1.);
     vec3 c=mix(tr,vec3(.54,.90,.95),(.14+.71*rim*rim)*(.29+sky));
     c+=vec3(1.,.98,.81)*(glint*1.73+edge*(.14+.52*sky));
     gl_FragColor=vec4(c,alpha);
     #include <tonemapping_fragment>
     #include <colorspace_fragment>
   }`
 });
 mat.forceSinglePass=true;return mat;
}
export function impacts(scene,env,opt){
  const pool=[],geometry=crown(),ball=new T.SphereGeometry(1,10,8),d=new T.Object3D(),bead=splashMaterial(opt);
  function spawn(x,z,start,size,reduced){
    let q=pool.find(o=>!o.active);
    if(!q){if(pool.length>=24)return;const root=new T.Group(),sheet=new T.Mesh(geometry,splashMaterial(opt,true)),drops=new T.InstancedMesh(ball,bead,9);
      drops.frustumCulled=false;sheet.renderOrder=3;drops.renderOrder=4;root.add(sheet,drops);scene.add(root);q={root,sheet,drops};pool.push(q);}
    Object.assign(q,{active:true,x,z,start,size,reduced,landed:false});q.root.position.set(x,.017,z);q.root.visible=false;q.root.rotation.y=start*8.31;
  }
  function tick(time){
    for(const q of pool)if(q.active){
      const u=time-q.start;if(u<0)continue;
      if(!q.landed){env.ripple(q.x,q.z,time,q.size*.96);q.landed=true;}
      if(u>.67){q.active=q.root.visible=false;continue;}
      q.root.visible=true;const size=q.size*(q.reduced?.63:1),rise=Math.sin(Math.PI*Math.min(u/.32,1))**.75;
      const w=size*(.068+.245*Math.min(u/.34,1));q.sheet.visible=u<.32&&rise>.001;
      q.sheet.scale.set(w,.29*rise*size,w);q.sheet.material.uniforms.gain.value=(1-Math.min(1,u/.32)**2)*.91;
      let count=0;
      const jet=Math.max(0,Math.sin(Math.PI*Math.min(1,Math.max(0,(u-.12)/.24))));
      if(jet>.01){d.position.set(0,.08*size*jet,0);d.scale.set(.026*size,.12*size*jet,.026*size);d.rotation.set(0,0,0);d.updateMatrix();q.drops.setMatrixAt(count++,d.matrix);}
      for(let j=0;j<(q.reduced?3:8);j++){
        const t=u-.045-.019*(j%3);if(t<0)continue;const a=TAU*j/8+.28*Math.sin(j*11),v=1.12+.54*Math.sin(2.3*j),y=.06+v*t-3.6*t*t;
        if(y<=0)continue;const r=(.092+(.41+.10*Math.sin(j*5.7))*t)*size,b=(.014+.014*(.5+.5*Math.cos(j*4)))*size;
        d.position.set(Math.sin(a)*r,y*size,Math.cos(a)*r);d.scale.set(b,b*(1+.76*Math.abs(v-7.2*t)),b);d.rotation.set(.24*Math.cos(a),0,.24*Math.sin(a));d.updateMatrix();q.drops.setMatrixAt(count++,d.matrix);
      }
      q.drops.count=count;q.drops.visible=count>0;if(count)q.drops.instanceMatrix.needsUpdate=true;
    }
  }
  return {spawn,tick,clear(){for(const q of pool)q.active=q.root.visible=false;}};
}
const kinds={spicy:1,disco:2,comet:3,voxel:4,blossom:5,bubble:6};
export function lightWater(day){
  day.mealLight={value:Array.from({length:6},()=>new T.Vector4())};
  day.mealPose={value:Array.from({length:6},()=>new T.Vector4())};
  day.musicPulse={value:0};
  return (f,t,reduced)=>{
    const kind=kinds[f.effect],light=day.mealLight.value[f.id];
    if(!kind){light.w=light.z=0;return;}
    const life=durations[f.effect],left=f.until-t,age=life-left;
    const strength=T.MathUtils.smoothstep(age,0,.25)*T.MathUtils.smoothstep(left,0,.68);
    const heading=f.h+f.yaw;
    const phase=kind===4?voxelFront(f.until,t):age*(reduced?.35:1);
    day.mealPose.value[f.id].set(Math.sin(heading),Math.cos(heading),phase,f.length);
    light.set(f.x,f.z-.45*(f.depth+f.lift+f.floatDepth+.08*f.length),kind,strength*(reduced?.36:1));
  };
}
// Keep the heat haze narrow and off the koi's face.
export const mealDistortion=`
 vec2 heatBend=vec2(0.);
 for(int i=0;i<6;i++){
   vec4 e=mealLight[i];if(e.z!=1.||e.w<=.01)continue;
   vec4 pose=mealPose[i];vec2 q=p-e.xy;if(dot(q,q)>5.)continue;
   float axial=dot(q,pose.xy),side=dot(q,vec2(pose.y,-pose.x));
   float heat=exp(-side*side*11.-(axial+.84)*(axial+.84)*4.)*e.w;
   heatBend+=.024*heat*vec2(sin(11.*axial+6.*t+4.*side),cos(12.*side-8.*t-axial));
 }`;
export const waterLight=`
for(int i=0;i<6;i++){
 vec4 e=mealLight[i];if(e.w<=.001)continue;vec4 pose=mealPose[i];
 vec2 q=p-e.xy;float d2=dot(q,q);if(d2>6.)continue;
 float r=sqrt(d2),age=pose.z,strength=e.w;
 float side=dot(q,vec2(pose.y,-pose.x)),along=dot(q,pose.xy);
 if(e.z==1.){
   // Reflected flame breaks up in the moving water behind the tail.
   float axis=along+.49*pose.w;
   float heat=exp(-side*side*6.2-axis*axis*2.25);
   float glitter=smoothstep(.10,.46,dot(fine,vec2(.68,.41))+n.x*1.6);
   color+=vec3(1.,.265,.027)*heat*(.18+.41*glitter)*strength;
 }else if(e.z==2.){
   // Mirror-ball facets spread into spinning bands. The same wave normals
   // as the sky reflection break up the light, and the beat lifts its intensity.
   vec2 v=q+.68*n+.085*fine;
   float rad=length(v),band=rad*3.25+.095*musicPulse;
   float row=floor(band);
   float turn=atan(v.y,v.x+.0001)/6.283185+age*.075;
   float arc=turn*(6.+4.*row)+.47*row;
   vec2 cell=vec2(mod(floor(arc),6.+4.*row),row);
   float id=fract(sin(dot(cell,vec2(31.4,17.7)))*4137.2);
   vec2 local=fract(vec2(arc,band))-.5;
   local.x+=.12*(id-.5)+.21*local.y;
   local.y+=.20*(id-.5);
   float hue=turn+.057*row+.21*id;
   vec3 rgb=.54+.46*cos(6.283*(hue+vec3(.0,.33,.66)));
   float spot=dot(local,local*vec2(1.,1.5));
   float glass=exp(-spot*36.)+.29*exp(-spot*12.);
   float fall=(1.-smoothstep(.76,2.06,rad))*smoothstep(.08,.46,rad);
   float shaft=pow(.5+.5*cos(6.283185*turn*9.),6.)*.069;
   color+=rgb*fall*(glass*(.25+.64*id)+shaft)*(.50+.75*musicPulse)*strength;
 }else if(e.z==3.){
   float core=exp(-side*side*16.-(along+.32)*(along+.32)*5.);
   color+=vec3(.49,.245,.06)*core*(.71+shine*.55)*strength;
 }else if(e.z==4.){
   // Match the conversion front on the body. Loose cells wink out in
   // the water instead of drawing a repeating square around the fish.
   vec2 grid=vec2(side,along)/pose.w*15.;
   vec2 cell=floor(grid+.5);
   float id=fract(sin(dot(cell,vec2(32.14,73.19)))*4819.);
   vec2 tile=abs(fract(grid+.5)-.5);
   float ink=1.-smoothstep(.29,.49,max(tile.x,tile.y));
   float dist=cell.y/15.-(.44-1.06*age)+.18*(id-.5);
   float flare=exp(-dist*dist*64.-side*side*5.6);
   float scatter=smoothstep(.5,1.,id)*pow(.5+.5*sin(id*30.+t*4.),4.)*exp(-d2*3.);
   color+=mix(vec3(.062,.52,.48),vec3(.94,.72,.31),id*id)*ink*(.69*flare+.34*scatter)*strength;
 }else if(e.z==5.){color+=vec3(.16,.027,.057)*exp(-d2*1.9)*strength;}
 else if(e.z==6.){color+=vec3(.012,.092,.106)*exp(-d2*2.1)*strength;}
}`;
