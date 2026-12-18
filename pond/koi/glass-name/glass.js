import * as T from 'three';
import {mergeVertices} from '../../vendor/three/examples/jsm/utils/BufferGeometryUtils.js';
import {bevel,createNameFloat} from './float.mjs?v=glide-1';
import {lightGLSL} from '../daylight.js?v=shoal-1';
export {createNameFloat};
export {finishIndex,finishPicker} from './finishes.js?v=sunlit-home-1';

// Source geometry is the site's own Marcellus lettering. The distance atlas is
// used only to round the glass optically and to draw its contact with the water.
export async function loadField(){
  const r=await fetch(new URL('./glass-field.bin',import.meta.url));if(!r.ok)throw Error('Glass surface is unavailable');
  const bytes=new Uint8Array(await r.arrayBuffer());if(bytes.length!==384*384)throw Error('Incomplete glass field');
  const field=new T.DataTexture(bytes,384,384,T.RedFormat);
  field.magFilter=field.minFilter=T.LinearFilter;field.needsUpdate=true;return field;
}
const fieldGLSL=`
uniform sampler2D field;
float fieldAt(vec2 xy,vec2 tile){
  vec2 uv=(tile+clamp(xy+.5,vec2(.004),vec2(.996)))/3.;
  return (texture2D(field,uv).r-.5)*.36;
}`;
const vertex=`
varying vec3 wNormal,wPos,wX,wUp;varying vec2 letter;
void main(){
  vec4 w=modelMatrix*vec4(position,1.);
  wPos=w.xyz;wNormal=normalize(mat3(modelMatrix)*normal);letter=position.xy;
  wX=normalize(modelMatrix[0].xyz);wUp=normalize(modelMatrix[1].xyz);
  gl_Position=projectionMatrix*viewMatrix*w;
}`;
const fragment=fieldGLSL+lightGLSL+`
uniform sampler2D waterColour; uniform int finish;uniform float paneAlpha;
uniform vec3 sunPosition,sunColour;uniform float sunIntensity;
uniform vec2 tile,origin,captureSize;uniform float pxPerEm,time,quiet;
varying vec3 wNormal,wPos,wX,wUp;varying vec2 letter;
vec3 sky(vec3 r){
  float horizon=smoothstep(-.24,.54,r.y);
  vec2 skyUV=.5+.48*r.xz/(.48+max(.0,r.y))+.022*wPos.xz;
  float branches=texture2D(bough,clamp(skyUV,.015,.985),1.2).r;
  vec3 trees=mix(vec3(.021,.057,.050),vec3(.13,.21,.15),branches);
  vec3 clear=mix(vec3(.48,.69,.73),vec3(.93,.97,.92),smoothstep(.12,.92,r.y));
  vec3 env=mix(trees,clear,horizon*(.42+.58*branches));
  // The long highlight is a break in the canopy, reflected around the bevel.
  float streak=r.x+.47*r.z+.32+.095*sin(4.*r.z+.33*wPos.x);
  env+=vec3(1.5,1.40,1.16)*exp(-streak*streak/.008)*(.42+.58*horizon);
  float sun=max(0.,dot(r,normalize(vec3(-.61,.58,-.54))));
  return env+vec3(1.,.91,.69)*(1.28*pow(sun,18.)+4.8*pow(sun,138.));
}
vec3 water(vec2 pixel){return texture2D(waterColour,clamp((pixel-origin)/captureSize,.001,.999)).rgb;}
void main(){
  float d=fieldAt(letter,tile),e=.006;
  vec2 grad=vec2(fieldAt(letter+vec2(e,0.),tile)-fieldAt(letter-vec2(e,0.),tile),
                 fieldAt(letter+vec2(0.,e),tile)-fieldAt(letter-vec2(0.,e),tile));
  vec2 outward=-grad/max(length(grad),.0008);
  vec3 side=wX*outward.x+wUp*outward.y;
  float lip=exp(-max(0.,d+.013)*31.);
  vec3 N=normalize(normalize(wNormal)+side*(.11+.64*lip)*smoothstep(.22,1.,wNormal.y));
  // An orthographic camera keeps reflection and refraction directions parallel.
  vec3 V=vec3(0.,.898794,.438371),up=vec3(0.,.438371,-.898794);
  float ribs=(letter.x*.87+letter.y*.38)*69.+tile.x*.8;
  // Filter grooves at small screen sizes to keep them from crawling as type floats.
  float groove=sin(ribs)*exp(-.30*fwidth(ribs)*fwidth(ribs));
  float cut=sin(dot(letter,vec2(11.,21.))+.77*tile.x+.43*tile.y);
  float facet=smoothstep(-.11,.11,cut)*2.-1.;
  if(finish==2)N=normalize(N+.59*groove*(wX*.87+wUp*.38));
  if(finish==3)N=normalize(N+(.22*wX-.12*wUp)*facet+side*.13);
  float nv=clamp(dot(N,V),0.,1.);
  vec3 refracted=refract(-V,N,1./1.50),deviation=refracted+V;
  vec2 drift=vec2(deviation.x,dot(deviation,up))*pxPerEm*(.45+.19*lip);
  drift+=vec2(sin(wPos.z*4.+time*.52),cos(wPos.x*3.7-time*.47))*pxPerEm*.002*(1.-quiet);
  vec2 uv=gl_FragCoord.xy;
  vec3 transmitted=vec3(water(uv+1.033*drift).r,water(uv+drift).g,water(uv+.966*drift).b);
  // The framebuffer already contains the finished, tone-mapped water and koi.
  // Decode only for mixing light. Applying the scene tone map a second time
  // would make the glass visibly different in colour from the surrounding pond.
  transmitted=pow(transmitted,vec3(2.2))*mix(vec3(.994,1.,.999),vec3(.77,.93,.90),lip*.65);
  vec3 reflection=sky(reflect(-V,N));
  float fres=.040+.96*pow(1.-nv,4.);
  float rolled=1.-smoothstep(.005,.040,d);
  float edge=pow(1.-nv,1.5)*.65+rolled*.065;
  float stripe=exp(-pow((d-.012)/.0048,2.))*(.24+.76*max(0.,dot(side,normalize(vec3(-.72,0.,-.55)))));
  // A narrow internal reflection on the opposite side of the polished edge.
  float shade=(1.-smoothstep(.005,.029,abs(d+.005)))*(.42+.58*max(0.,dot(side,vec3(.78,0.,.55))));
  vec3 light=mix(transmitted,reflection,clamp(fres+edge,0.,.95));
  light*=1.-.38*shade;
  light+=stripe*vec3(.48,.55,.50)+reflection*.035*(1.-smoothstep(.016,.060,d));
  if(finish==1||finish==4){
    // Acid-etched face with a clear polished rim. Blur the actual pond in
    // transmission and leave a little tooth in the diffuse skylight.
    vec2 at=uv+.66*drift;float r=max(1.,pxPerEm*.068);
    vec3 blur=water(at)*.16;
    for(int k=0;k<6;k++){
      float a=float(k)*2.39996;blur+=.14*water(at+r*(.52+.10*float(k))*vec2(cos(a),sin(a)));
    }
    float grain=fract(sin(dot(floor((letter+tile)*240.),vec2(13.7,71.3)))*2345.91);
    float matte=smoothstep(-.007,.017,d);
    vec3 etched=pow(blur,vec3(2.2))*.55+vec3(.22,.33,.30)*(.78+.12*grain+.20*nv)+.063*reflection;
    float frost=finish==1?1.:.10;
    light=mix(light,etched,matte*.94*frost)+stripe*.06*frost;
    if(finish==4){
      // The same moving canopy openings illuminate the water at this point.
      // A soft shoulder catches broad daylight; a much narrower reflection
      // comes up on the rounded strokes as they rock through the sun angle.
      vec2 p=wPos.xz;
      float skyLight=poolLight(p);
      float beam=sunAt(p,0.)*canopyAt(frameAt(p)+vec2(.035,.055),2.8);
      vec3 L=normalize(sunPosition),H=normalize(L+V);
      float nh=max(dot(N,H),0.),nl=max(dot(N,L),0.);
      float rim=pow(max(dot(side,L),0.),2.)*lip;
      float shoulder=.26*pow(nh,22.)+.31*rim;
      float gleam=1.55*pow(nh,140.)+.48*rim*pow(nh,14.);
      float direct=(.17*skyLight+1.45*beam)*(shoulder+gleam)+.052*beam*nl;
      // Compress very bright glints smoothly, preserving the warm hue.
      light+=max(vec3(0.),1.-light)*(1.-exp(-sunColour*sunIntensity*direct));
    }
  }else if(finish==2){
    // Each flute is a small cylindrical lens. Alternate bands magnify
    // different points in the water, with a bottle-green tint at depth.
    vec3 reed=pow(water(uv+drift*1.55),vec3(2.2))*vec3(.50,.87,.77);
    float crest=pow(max(0.,cos(ribs-.56)),9.)*exp(-.28*fwidth(ribs)*fwidth(ribs));
    light=mix(reed,reflection,clamp(.12+fres*.62+edge*.6,0.,.88));
    light+=vec3(.38,.53,.46)*crest*(.36+.64*abs(dot(N,wX)))+stripe*.27;
  }else if(finish==3){
    // Faceted dichroic glass: thin-film colour shifts with the local
    // surface angle, plus separated paths for the three transmitted channels.
    vec2 split=vec2(dot(N,wX),dot(N,up))*(.030+.046*lip)*pxPerEm;
    vec2 at=uv+drift*1.17;
    vec3 spectral=pow(vec3(water(at+split).r,water(at).g,water(at-split).b),vec3(2.2));
    float angle=clamp(.50+.50*dot(N,wX)-.26*dot(N,wUp)+.10*facet,0.,1.);
    vec3 film=mix(vec3(1.,.62,.29),vec3(.34,.88,1.),smoothstep(.10,.52,angle));
    film=mix(film,vec3(.75,.48,1.),smoothstep(.51,.88,angle));
    light=mix(spectral*(.84+.16*film),reflection*(.34+film*1.08),clamp(.12+edge+.57*fres,0.,.90));
    light+=film*(.026+.17*lip)+stripe*mix(vec3(.30),film,.58);

  }
  gl_FragColor=vec4(pow(clamp(light,0.,1.),vec3(1./2.2)),1.);
  if(paneAlpha<1.)gl_FragColor.rgb=mix(water(uv),gl_FragColor.rgb,paneAlpha);
}`;
function geometry(g){
  const vectors=r=>r.map(([x,y])=>new T.Vector2(x,y));
  const shape=new T.Shape(vectors(g.rings[0]));for(const r of g.rings.slice(1))shape.holes.push(new T.Path(vectors(r)));
  const cut=new T.ExtrudeGeometry(shape,{depth:.065,steps:1,bevelEnabled:true,bevelSegments:5,bevelSize:bevel,bevelThickness:.019});
  cut.deleteAttribute('uv');cut.deleteAttribute('normal');cut.clearGroups();
  const smooth=mergeVertices(cut,1e-5);cut.dispose();smooth.computeVertexNormals();return smooth;
}
function waterMarks(stage,letters,field,bed,paneAlpha){
  const g=new T.PlaneGeometry(1,1),tiles=[];
  for(const l of letters)tiles.push(...l.g.tile);
  g.setAttribute('glyphTile',new T.InstancedBufferAttribute(new Float32Array(tiles),2));
  const m=new T.ShaderMaterial({uniforms:{field:{value:field},time:{value:0},paneAlpha},transparent:true,depthWrite:false,
    vertexShader:`attribute vec2 glyphTile;varying vec2 xy,atlas;void main(){atlas=glyphTile;xy=position.xy;
      gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}`,
    fragmentShader:fieldGLSL+`uniform float time,paneAlpha;varying vec2 xy,atlas;void main(){
      `+(bed?`float d=fieldAt(xy,atlas);
      vec2 offset=vec2(.031+.024*sin(xy.y*13.+time*.78),.022+.019*sin(xy.x*17.-time*.46));
      float focus=exp(-pow((fieldAt(xy+offset,atlas)-.005)/.035,2.));
      float broken=smoothstep(.42,.96,.5+.5*sin(13.*xy.y-11.*xy.x+atlas.x+1.7*atlas.y+time*.32));
      float shade=.10*smoothstep(-.075,.044,d);
      float shine=focus*broken*.047;
      gl_FragColor=vec4(mix(vec3(.008,.022,.021),vec3(.22,.27,.18),shine/max(.001,shine+shade)),min(.15,shine+shade));`:
      `float d=fieldAt(xy,atlas);float outer=1.-smoothstep(.008,.030,abs(d+.022));
      float shadow=.39*smoothstep(-.069,-.004,fieldAt(xy+vec2(-.021,.023),atlas));
      float glow=outer*(.10+.10*sin(xy.x*12.+xy.y*9.+time*.58));
      gl_FragColor=vec4(mix(vec3(.012,.045,.046),vec3(.75,.89,.82),glow/max(.001,shadow+glow)),min(.52,glow+shadow));`)+`
      gl_FragColor.a*=paneAlpha;
      #include <colorspace_fragment>
    }`});
  const mesh=new T.InstancedMesh(g,m,letters.length);mesh.frustumCulled=false;mesh.renderOrder=2;stage.add(mesh);return mesh;
}
export function glassLetters(renderer,scene,under,day,field,body,sun){
  const extra=new T.Scene(),cache=new Map(),meshes=[];
  const size=new T.Vector2(),origin=new T.Vector2(),center=new T.Vector3(),buffer=new T.Vector2();
  const u={...day,paneAlpha:{value:1},waterColour:{value:null},field:{value:field},origin:{value:origin},captureSize:{value:size},
    sunPosition:{value:sun.position},sunColour:{value:sun.color},sunIntensity:{value:sun.intensity},
    finish:{value:0},pxPerEm:{value:100},time:{value:0},quiet:{value:0}};
  for(const l of body.letters){
    if(!cache.has(l.char))cache.set(l.char,geometry(l.g));
    const mat=new T.ShaderMaterial({uniforms:{...u,tile:{value:new T.Vector2(...l.g.tile)}},vertexShader:vertex,fragmentShader:fragment,toneMapped:false});
    const mesh=new T.Mesh(cache.get(l.char),mat);extra.add(mesh);meshes.push(mesh);
  }
  const contact=waterMarks(scene,body.letters,field,false,u.paneAlpha),caustic=waterMarks(under,body.letters,field,true,u.paneAlpha);
  const matrix=new T.Object3D();matrix.rotation.order='YXZ';
  let capture=null;
  function pose(t,quiet,visible,alpha=1){
    u.paneAlpha.value=alpha;
    contact.visible=caustic.visible=visible;if(!visible)return;
    u.time.value=t;u.quiet.value=Number(quiet);
    contact.material.uniforms.time.value=caustic.material.uniforms.time.value=quiet?0:t;
    body.letters.forEach((l,i)=>{
      const em=body.em,m=meshes[i],phase=i*.69;
      m.scale.setScalar(em);
      // Float the crown above the surface; the lower bevel sits below the waterline.
      m.position.set(l.x,.007+l.bob,l.z);
      m.rotation.set(-Math.PI/2+l.rock+(quiet?0:.022*Math.sin(t*1.13+phase)),l.angle,
        quiet?0:.013*Math.sin(t*.84+phase),'YXZ');
      matrix.rotation.set(-Math.PI/2,l.angle,0,'YXZ');matrix.scale.setScalar(em);
      matrix.position.set(l.x,.012,l.z);matrix.updateMatrix();contact.setMatrixAt(i,matrix.matrix);
      matrix.position.set(l.x+.30,-1.202,l.z+.24);matrix.updateMatrix();caustic.setMatrixAt(i,matrix.matrix);
    });
    contact.instanceMatrix.needsUpdate=caustic.instanceMatrix.needsUpdate=true;
  }
  function draw(camera){
    renderer.getDrawingBufferSize(buffer);const pp=buffer.x/(camera.right-camera.left),em=body.em;
    // Retain the larger crop during a dock transition. Reallocating a
    // framebuffer per frame on narrow screens stalls the animation.
    const w=Math.min(buffer.x,Math.max(size.x,Math.ceil((body.width+em*1.5)*pp/16)*16));
    const h=Math.min(buffer.y,Math.max(size.y,Math.ceil(em*3.35*pp/16)*16));
    if(w<1||h<1)return false;
    center.set(body.center,.03,0).project(camera);const cx=(center.x*.5+.5)*buffer.x,cy=(center.y*.5+.5)*buffer.y;
    if(cy+h*.5<0||cy-h*.5>buffer.y)return false;
    if(!capture||w!==size.x||h!==size.y){
      capture?.dispose();capture=new T.FramebufferTexture(w,h);capture.magFilter=capture.minFilter=T.LinearFilter;
      u.waterColour.value=capture;size.set(w,h);
    }
    origin.set(Math.max(0,Math.min(buffer.x-w,Math.round(cx-w*.5))),Math.max(0,Math.min(buffer.y-h,Math.round(cy-h*.5))));
    u.pxPerEm.value=pp*em;
    // Copy only the rectangle around the type. The glass bends the live,
    // fully shaded pond, including fish and ripples. No extra pond render.
    renderer.copyFramebufferToTexture(capture,origin);
    const clear=renderer.autoClear;renderer.autoClear=false;
    try{renderer.render(extra,camera);}finally{renderer.autoClear=clear;}
    return true;
  }
  return {pose,draw,setFinish(index){u.finish.value=index;}};
}
