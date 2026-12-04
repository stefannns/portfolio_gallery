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
  return {spawn,tick};
}
// Sample an animated density field inside a shallow box along the fish's back.
// The bounding mesh provides a ray entry point, never the visible silhouette.
export function fireVolume(){
  const mat=new T.ShaderMaterial({transparent:true,depthWrite:false,uniforms:{age:{value:0},gain:{value:0}},
    vertexShader:`varying vec3 entry,dir;void main(){entry=position;dir=inverse(mat3(modelViewMatrix))*vec3(0.,0.,-1.);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`uniform float age,gain;varying vec3 entry,dir;
    float hash3(vec3 p){p=fract(p*.1031);p+=dot(p,p.yxz+33.33);return fract((p.x+p.y)*p.z);}
    float noise3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);vec2 k=vec2(0.,1.);
      return mix(mix(mix(hash3(i),hash3(i+k.yxx),f.x),mix(hash3(i+k.xyx),hash3(i+k.yyx),f.x),f.y),
                 mix(mix(hash3(i+k.xxy),hash3(i+k.yxy),f.x),mix(hash3(i+k.xyy),hash3(i+1.),f.x),f.y),f.z);}
    void main(){vec3 rd=normalize(dir),safeD=mix(vec3(.0001),rd,step(vec3(.0001),abs(rd)));vec3 end=(sign(safeD)*.5-entry)/safeD;
      float stride=max(.0001,min(min(end.x,end.y),end.z))/22.;vec3 color=vec3(0.);float alpha=0.;
      for(int i=0;i<22;i++){vec3 p=entry+rd*((float(i)+.5)*stride);float h=p.y+.5;vec3 flow=p*vec3(4.4,3.5,5.)-vec3(0.,age*1.75,age*.45);
        float eddy=noise3(flow)*.72+.28*noise3(flow*2.16+2.5);
        float x=p.x+.12*sin(p.z*8.-age*3.1+h*7.)*h+p.y*.06;
        float z=p.z+.12*h;float core=1.-sqrt(pow(x*3.9,2.)+pow(z*2.05,2.))-h*.94+(.52-eddy)*1.32;
        float den=smoothstep(-.09,.30,core)*smoothstep(0.,.075,h)*(1.-smoothstep(.74,1.,h));
        float a=1.-exp(-den*stride*7.*gain);float hot=smoothstep(.01,.76,core+.11*(1.-h));
        vec3 fire=mix(vec3(1.22,.095,.009),vec3(2.8,.94,.09),hot);fire=mix(fire,vec3(3.5,2.6,.91),hot*hot*.85);
        color+=(1.-alpha)*fire*a;alpha+=(1.-alpha)*a;if(alpha>.99)break;}
      if(alpha<.012)discard;gl_FragColor=vec4(color/max(alpha,.0001),alpha);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`});
  const mesh=new T.Mesh(new T.BoxGeometry(1,1,1),mat);mesh.position.set(0,.27,-.09);mesh.scale.set(.72,.66,1.27);mesh.visible=false;mesh.renderOrder=7;return mesh;
}
export function lightWater(day){
  day.mealLight={value:Array.from({length:6},()=>new T.Vector4())};day.musicPulse={value:0};
  return (f,t,reduced,pulse)=>{
    day.musicPulse.value=reduced?.32:pulse;
    const kind={spicy:1,disco:2,comet:3}[f.effect]||0;
    day.mealLight.value[f.id].set(f.x,f.z,kind,kind?Math.min(1,(f.until-t)*2):0);
  };
}
export const waterLight=`
for(int i=0;i<6;i++){
 vec4 e=mealLight[i];if(e.w<=.001)continue;
 vec2 q=p-e.xy;float d2=dot(q,q);if(d2>2.8)continue;
 if(e.z==1.){float streak=pow(max(0.,.5+.5*sin(22.*q.y+13.*n.x+2.*sin(q.x*8.+t))),3.);
   color+=vec3(.56,.125,.014)*exp(-d2*5.2)*(.25+.75*streak)*e.w;}
 else if(e.z==2.){float a=t*.57;vec2 v=mat2(cos(a),-sin(a),sin(a),cos(a))*q;vec2 uv=v*4.+n*.78;
   vec2 cell=floor(uv),tile=fract(uv)-.5;float hue=fract(sin(dot(cell,vec2(11.7,37.3)))*4573.2+t*.085);
   vec3 rgb=.54+.46*cos(6.283*(hue+vec3(0.,.34,.67)));float spot=exp(-dot(tile,tile)*14.);
   color+=rgb*exp(-d2*1.9)*spot*(.13+.23*musicPulse)*e.w;}
 else color+=vec3(.27,.14,.033)*exp(-d2*8.)*e.w;
}`;
