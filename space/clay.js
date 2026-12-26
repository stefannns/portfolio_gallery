import * as T from 'three';

export const TAU=Math.PI*2;
export const clamp=x=>Math.max(0,Math.min(1,x));
export const mix=(a,b,t)=>a+(b-a)*t;
export const smooth=(a,b,t)=>{const u=clamp((t-a)/(b-a));return u*u*(3-2*u)};
export function random(seed){
  return ()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296};
}
export const V=(...args)=>new T.Vector3(...args);
export const rgb=c=>V((c>>16)&255,(c>>8)&255,c&255).multiplyScalar(1/255);
export function put(parent,obj,x=0,y=0,z=0){
  if(parent)parent.add(obj);
  obj.position.set(x,y,z);return obj;
}
export const group=(parent,...xyz)=>put(parent,new T.Group(),...xyz);
const cache=new Map();
function cached(key,create){
  if(!cache.has(key))cache.set(key,create());
  return cache.get(key);
}
const rng=random(123);
const grain=new T.DataTexture(Uint8Array.from({length:256*256*4},()=>rng()*256),256,256);
grain.magFilter=T.LinearFilter;
grain.minFilter=T.LinearMipmapLinearFilter;
grain.wrapS=grain.wrapT=T.RepeatWrapping;
grain.generateMipmaps=grain.needsUpdate=true;

// Work in display colors throughout, including the contact-shadow pass. The
// noise moves with the clay rather than sliding over it with the camera.
const vertexShader=`
varying vec3 N,P,C;
attribute vec3 paint;
void main(){
  vec4 p=vec4(position,1.);
  vec3 norm=normal;
  #ifdef USE_INSTANCING
    p=instanceMatrix*p;
    norm=mat3(instanceMatrix)*normal;
  #endif
  N=normalMatrix*norm;
  P=position;
  C=paint;
  gl_Position=projectionMatrix*modelViewMatrix*p;
}`;
const fragmentShader=`
uniform vec3 tint;
uniform float gloss;
uniform sampler2D grain;
#ifdef PLANET_SURFACE
uniform vec3 ocean,sand,grass,forest;
uniform float tide;
#endif
varying vec3 N,P,C;
void main(){
  vec2 uv=P.xy+P.zz*vec2(.32,.54);
  vec4 grit=texture2D(grain,uv*.67);
  vec4 mottles=texture2D(grain,uv*.095);
  vec3 n=normalize(normalize(N)+(grit.rgb-.5)*.074+(mottles.xyz-.5)*.052);
  float glossiness=gloss;
  #ifdef PLANTED
    // Relief keys in the first two channels are shared by the sphere and
    // the broken crust. The third stores contact shade under each miniature.
    float a=C.x, b=C.y;
    vec3 glow=vec3(0.);
    #if PLANTED == 1
      float sponge=.22*(texture2D(grain,uv*.136).r-.5)+.075*(grit.g-.5);
      vec3 c=vec3(1.,.671,.266)+vec3(sponge*.22,sponge*.66,sponge);
      c=mix(c,vec3(1.,.873,.673),1.-smoothstep(.133,.16,abs(b)));
      c=mix(c,vec3(.92,.268,.226),1.-smoothstep(.088,.099,abs(b)));
      c=mix(c,vec3(1.,.9,.765),smoothstep(-.174,-.141,a));
      c=mix(c,mix(vec3(1.,.374,.595),vec3(1.,.704,.799),smoothstep(-.023,.256,a)),smoothstep(-.01,.006,a));
      glossiness=.029+.142*smoothstep(.0,.29,a);
    #elif PLANTED == 2
      vec3 c=mix(vec3(.174,.136,.244),vec3(.406,.363,.468),clamp(a*2.64+.12*mottles.g+.18*b,0.,1.));
      float heat=1.-smoothstep(.004,.041,a);
      float flare=(1.-smoothstep(.0,.023,a))*(.65+.35*sin(tide*3.7+P.y*9.+b));
      c=mix(c,vec3(.992,.314,.063),1.-smoothstep(.0,.086,a));
      glow=(vec3(1.,.258,.017)*heat+vec3(.67,.608,.107)*flare)+vec3(.27,.023,.011)*(1.-smoothstep(.027,.112,a));
    #elif PLANTED == 3
      float root=1.-smoothstep(.038,.192,abs(a));
      vec3 c=mix(vec3(.125,.135,.273),vec3(.105,.411,.438),smoothstep(-.22,.84,b+.14*mottles.r));
      c=mix(c,vec3(.443,.209,.488),root);
      c+=.047*(mottles.b-.34);
      glow=vec3(.052,.32,.327)*smoothstep(.28,.94,b)*(.56+.44*sin(tide+4.*P.x));
    #else
      float sandWave=smoothstep(-.68,1.,b);
      vec3 c=mix(vec3(.916,.414,.129),vec3(1.,.849,.426),sandWave);
      c+=vec3(.06,.089,.128)*(grit.r-.5);
      vec3 pool=mix(vec3(.029,.461,.572),vec3(.187,.957,.86),smoothstep(-.291,-.008,a));
      pool+=.134*smoothstep(.61,.96,cos(91.*P.y+19.*P.x+tide+mottles.r));
      c=mix(pool,c,smoothstep(-.003,.011,a));
      c+=vec3(.11,.185,.206)*(1.-smoothstep(.002,.049,abs(a)));
      glossiness=.35*(1.-smoothstep(.0,.023,a));
    #endif
    c*=1.-C.z*vec3(.52,.61,.55);
  #elif defined(PLANET_SURFACE)
    // Blend at the pixel, so coastlines stay clean as the world turns.
    float h=C.x;
    float beach=smoothstep(-.002,.017,h);
    float inland=smoothstep(.031,.055,h+.009*C.y);
    float shallow=smoothstep(-.331,-.014,h);
    float swell=sin(82.*P.y+14.*P.x+6.*cos(7.*P.z+8.*P.x)+tide);
    vec3 blue=ocean*vec3(.59,.61,.88);
    vec3 water=mix(blue,ocean,shallow);
    water+=vec3(.033,.064,.052)*smoothstep(.16,.87,swell)*mottles.r;
    float wave=abs(h+.047+.008*cos(P.x*28.+P.y*14.+tide*1.3));
    water=mix(water,vec3(.75,1.,1.),.47*(1.-smoothstep(.002,.016,wave)));
    water+=vec3(.15,.151,.106)*smoothstep(-.04,0.,h);
    float meadow=smoothstep(.07,.38,h+C.y*.158+.041*(mottles.g-.5));
    vec3 land=mix(grass,forest,meadow);
    land+=.052*(mottles.r-.53);
    vec3 c=mix(mix(water,sand,beach),land,inland);
    c*=1.-C.z*vec3(.45,.48,.385);
    n=normalize(n+vec3(.041,-.027,.0)*swell*(1.-beach));
    glossiness=.36*(1.-beach);
  #else
    vec3 c=tint*C;
  #endif
  vec3 L=normalize(vec3(-.52,.78,.58));
  vec3 H=normalize(L+vec3(0.,0.,1.));
  float dl=dot(n,L);
  float diffuse=smoothstep(-.74,.88,dl);
  float edge=pow(1.-clamp(n.z,0.,1.),2.);
  float rim=pow(max(0.,dot(n,normalize(vec3(.89,.38,-.12)))),3.);
  float warm=pow(max(0.,dot(n,normalize(vec3(-.95,-.48,-.2)))),3.);
  float spec=pow(max(0.,dot(n,H)),mix(10.,62.,glossiness));
  vec3 shade=mix(c*c*vec3(.385,.28,.27)+c*vec3(.23,.167,.352)+vec3(.046,.034,.09),
                 c*vec3(1.005,.995,.964)+vec3(.025,.022,.017),diffuse);
  shade+=vec3(.099,.177,.335)*rim + vec3(.22,.113,.036)*warm;
  shade+=vec3(.20,.185,.27)*edge;
  shade+=vec3(1.,.93,.82)*spec*(.069+.59*glossiness);
  shade+=(grit.a-.5)*.047+(mottles.a-.5)*.031;
  #ifdef PLANTED
    shade+=glow;
  #endif
  gl_FragColor=vec4(shade,1.);
}`;
export function plantedTerrain(index){
  const material=clay(0xffffff).clone();
  material.defines={PLANTED:index+1,PLANET_SURFACE:1};
  material.uniforms.grain.value=grain;
  material.uniforms.tide={value:0};
  return material;
}
export function terrain(ocean,sand,grass,forest){
  const mat=clay(0xffffff).clone();
  mat.defines={PLANET_SURFACE:1};
  mat.uniforms.tide={value:0};
  mat.uniforms.grain.value=grain;
  for(const [name,color] of Object.entries({ocean,sand,grass,forest})){
    mat.uniforms[name]={value:rgb(color)};
  }
  return mat;
}
export function clay(tint,gloss=0){
  return cached('mat'+tint+'/'+gloss,()=>{
    const mat=new T.ShaderMaterial({uniforms:{tint:{value:rgb(tint)},grain:{value:grain},gloss:{value:gloss}},vertexShader,fragmentShader});
    mat.defaultAttributeValues.paint=[1,1,1];
    return mat;
  });
}
export function glass(){
  return cached('glass',()=>new T.ShaderMaterial({
    transparent:true,depthWrite:false,
    vertexShader:`varying vec3 n;
      void main(){
        n=normalMatrix*normal;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`varying vec3 n;
    void main(){
      vec3 v=normalize(n);
      float f=1.-max(v.z,0.);
      // Small curved studio reflections on the glass, clear over the faces.
      float rim=pow(f,2.12);
      float left=1.-smoothstep(-.72,.72,v.x);
      float lens=pow(clamp(v.z,0.,1.),.6);
      float ridge=exp(-130.*(lens-.326)*(lens-.326));
      float dx=v.x+.581,dy=v.y-.613;
      float glint=length(vec2((dx+dy)*4.71,(dx-dy)*15.74));
      glint=min(glint,length(vec2((v.x+.802-.434*(v.y-.316))*34.,(v.y-.316)*11.5)));
      dx=v.x-.667;dy=v.y-.551;
      glint=min(glint,length(vec2((dx-dy)*5.45,(dx+dy)*15.8)));
      float lamp=1.-smoothstep(.77,1.074,glint);
      float bloom=exp(-glint*glint*.435);
      vec3 c=mix(vec3(.38,.39,1.),vec3(1.,.627,.38),left);
      c=mix(c,vec3(.727,.55,.917),.328+.161*v.y);
      c+=ridge*.186;
      c=mix(c,mix(vec3(.486,.757,1.),vec3(1.,.987,.847),left),lamp);
      gl_FragColor=vec4(c,clamp(.013+rim*.426+.13*ridge+.29*bloom+lamp*.829+.094*f,0.,1.));
    }`
  }));
}
export const solid=c=>cached('light'+c,()=>
  new T.ShaderMaterial({uniforms:{color:{value:rgb(c)}},
    vertexShader:'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:'uniform vec3 color;void main(){gl_FragColor=vec4(color,1.);}'}));
export function model(parent,geo,c,...xyz){
  return put(parent,new T.Mesh(geo,typeof c==='number'?clay(c):c),...xyz);
}
export function ball(parent,c,x=0,y=0,z=0,w=1,h=w,d=w,segments=26){
  const obj=model(parent,cached('ball'+segments,()=>new T.SphereGeometry(1,segments,Math.round(segments*.7))),c,x,y,z);
  obj.scale.set(w,h,d);
  return obj;
}
export function ring(parent,c,r,thickness,x=0,y=0,z=0){
  return model(parent,cached('ring'+r+','+thickness,()=>new T.TorusGeometry(r,thickness,14,72)),c,x,y,z);
}
export function cord(parent,c,points,r,ends=true,quality=18){
  const path=new T.CatmullRomCurve3(points.map(a=>V(...a)));
  const obj=model(parent,new T.TubeGeometry(path,quality,r,10,false),c);
  if(ends)for(const p of [points[0],points.at(-1)])ball(obj,c,...p,r,r,r,12);
  return obj;
}
// Shared rounded letter meshes.
const forms={};
export async function loadForms(){
  const data=await (await fetch(new URL('letters.bin',import.meta.url))).arrayBuffer();
  const view=new DataView(data);
  for(let offset=0;offset<data.byteLength;){
    const char=String.fromCharCode(view.getUint16(offset,true)),n=view.getUint16(offset+2,true),size=view.getUint16(offset+4,true);
    const center=view.getFloat32(offset+6,true),width=view.getFloat32(offset+10,true);
    offset+=14;
    const geo=new T.BufferGeometry();
    const pts=new Int16Array(data,offset,n*6);
    offset+=n*12;
    for(const [i,attr] of ['position','normal'].entries()){
      const a=new Float32Array(n*3);
      for(let j=0;j<n;j++)for(let k=0;k<3;k++)a[3*j+k]=pts[j*6+i*3+k]/30000;
      geo.setAttribute(attr,new T.BufferAttribute(a,3));
    }
    geo.setIndex(new T.BufferAttribute(new Uint16Array(data,offset,size),1));
    offset+=size*2;
    forms[char]={center,width,geo};
  }
}
export function sculpt(parent,char,c,...pos){
  const {center,width,geo}=forms[char];
  const mesh=model(parent,geo,c,...pos);
  return Object.assign(mesh,{centerY:center,advance:width});
}

// A small screen-space occlusion pass anchors the tiny eyes, collars, trees,
// clouds and crater lips. No shadow atlas or material-specific shadow rig.
export function renderer(host){
  const gl=new T.WebGLRenderer({alpha:true,antialias:false,powerPreference:'high-performance'});
  host.appendChild(gl.domElement);
  gl.setClearColor(0,0);
  const scene=new T.Scene(),camera=new T.OrthographicCamera(0,1,1,0,1,4097);
  camera.position.z=2049;
  const rt=new T.WebGLRenderTarget(1,1,{samples:devicePixelRatio<1.5?4:0,depthTexture:new T.DepthTexture(1,1,T.UnsignedIntType)});
  const uniforms={img:{value:rt.texture},dep:{value:rt.depthTexture},size:{value:new T.Vector2()},radius:{value:12}};
  const shadow=new T.ShaderMaterial({
    uniforms,
    vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:`
      uniform sampler2D img,dep;
      uniform vec2 size;
      uniform float radius;
      varying vec2 v;
      void main(){
        vec4 c=texture2D(img,v);
        if(c.a<.005)discard;
        float z=texture2D(dep,v).r;
        if(z<.9999){
          vec2 d=vec2(-.55,.835);
          float sum=0.;
          for(int i=0;i<14;i++){
            float r=1.+radius*(float(i)/14.)*(float(i)/14.);
            float gap=(z-texture2D(dep,v+r*d/size).r)*4096.;
            sum+=smoothstep(.43*r,2.8*r,gap)*(1.-smoothstep(1.45*radius,4.*radius,gap))*(1.+.47*d.y-.34*d.x);
            d=mat2(-.7374,.6755,-.6755,-.7374)*d;
          }
          c.rgb*=1.-vec3(.048,.062,.060)*sum;
        }
        gl_FragColor=c;
      }`
  });
  const quad=new T.Mesh(new T.PlaneGeometry(2,2),shadow);quad.frustumCulled=false;
  const screen=new T.Camera();
  return {
    scene,camera,gl,
    fit(w,h){
      const ratio=Math.min(devicePixelRatio||1,2,Math.max(1,Math.sqrt(3350000/(w*h))));
      gl.setPixelRatio(ratio);gl.setSize(w,h,false);
      rt.setSize(gl.domElement.width,gl.domElement.height);
      uniforms.size.value.set(w,h);uniforms.radius.value=Math.min(w*.016,h*.025,26);
      Object.assign(camera,{right:w,top:h});camera.updateProjectionMatrix();
    },
    draw(overlay){
      gl.setRenderTarget(rt);
      gl.render(scene,camera);
      // During the scroll only, reuse the same meshes in the second view.
      // Retain color and depth, then shade both views in one screen pass.
      if(overlay){
        overlay();
        gl.autoClear=false;
        gl.render(scene,camera);
        gl.autoClear=true;
      }
      gl.setRenderTarget(null);gl.render(quad,screen);
    }
  };
}
