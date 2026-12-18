import * as T from 'three';
import {openingMaterials} from './opening-materials.js';
import {bedShader,surfaceShader} from './optics.js?v=tide-1';
import {flower as makeFlower,dewdrops,pondweed} from './botany.js';
import {mergeGeometries} from '../vendor/three/examples/jsm/utils/BufferGeometryUtils.js';
import {downstream} from './downstream.js?v=tide-1';
import {shoalWater} from './shoal-water.js';
import {TAU,rng} from './swim.mjs';
const noise=`
float hash2(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash2(i),hash2(i+vec2(1,0)),f.x),mix(hash2(i+vec2(0,1)),hash2(i+1.),f.x),f.y);}
float fb(vec2 p){return .55*noise2(p)+.30*noise2(p*2.11+13.)+.15*noise2(p*4.39-8.7);}
`;
// One continuous sheet of water. Extra depth at both ends covers the tilted view
// even where the bed is lower than the surface.
function sheet(y,fragment,uniforms,extra={}){
  const geo=new T.PlaneGeometry(2,2);geo.rotateX(-Math.PI/2);
  const material=new T.ShaderMaterial({uniforms,
    vertexShader:`varying vec3 wp;void main(){vec4 p=modelMatrix*vec4(position,1.);wp=p.xyz;gl_Position=projectionMatrix*viewMatrix*p;}`,
    fragmentShader:noise+'\nvarying vec3 wp;uniform float tm;\n'+fragment,...extra});
  const mesh=new T.Mesh(geo,material);mesh.position.y=y;return mesh;
}
function shadeTexture(){
  const c=document.createElement('canvas');c.width=c.height=128;const x=c.getContext('2d'),g=x.createRadialGradient(64,64,0,64,64,62);
  for(const [s,a] of [[0,.42],[.34,.38],[.60,.21],[.84,.045],[1,0]])g.addColorStop(s,'rgba(20,45,41,'+a+')');
  x.fillStyle=g;x.fillRect(0,0,128,128);const tex=new T.CanvasTexture(c);tex.colorSpace=T.SRGBColorSpace;return tex;
}
export const softShadow=shadeTexture;
// A shared, lightly mottled leaf surface. Primary veins branch before the rim.
function leafTexture(){
  const c=document.createElement('canvas');c.width=c.height=192;const ctx=c.getContext('2d'),rand=rng(5936);
  const tint=ctx.createRadialGradient(85,86,3,96,96,104);tint.addColorStop(0,'#adb795');tint.addColorStop(.37,'#d3d6bb');tint.addColorStop(.81,'#eaead3');tint.addColorStop(1,'#b5b58c');ctx.fillStyle=tint;ctx.fillRect(0,0,192,192);
  for(let i=0;i<640;i++){const x=rand()*192,y=rand()*192;ctx.fillStyle=i%3?'rgba(96,115,64,.045)':'rgba(192,168,104,.10)';ctx.beginPath();ctx.ellipse(x,y,1+rand()*3.7,1+rand()*2,rand()*3,0,TAU);ctx.fill();}
  const point=(r,a)=>[96+93*r*Math.cos(a),96+93*r*Math.sin(a)];
  for(let i=0;i<15;i++){
    const a=i/15*TAU+(rand()-.5)*.15,bend=(rand()-.5)*.19;
    ctx.strokeStyle='rgba(115,139,84,.46)';ctx.lineWidth=1.65;ctx.beginPath();ctx.moveTo(96,96);ctx.quadraticCurveTo(...point(.46,a),...point(.94,a+bend));ctx.stroke();
    for(const r of [.4,.62])for(const sign of [-1,1]){ctx.strokeStyle='rgba(110,133,78,.48)';ctx.lineWidth=.65;ctx.beginPath();ctx.moveTo(...point(r,a+bend*r));ctx.quadraticCurveTo(...point(r+.09,a+bend*r+sign*.10),...point(r+.21,a+bend*r+sign*.15));ctx.stroke();}
  }
  const tex=new T.CanvasTexture(c);tex.colorSpace=T.SRGBColorSpace;return tex;
}
// Where water curves up to a floating leaf, a narrow dark band and a broken
// sky reflection follow its edge. Reuse the shadow draw for the contact band.
function padWater(pads){
  const points=[],colors=[],indices=[];
  for(const g of pads){
    const pos=g.attributes.position;
    for(let j=0;j<pos.count;j+=8){
      const x=pos.getX(j+3),z=pos.getZ(j+3);
      const dx=x-pos.getX(j),dz=z-pos.getZ(j),len=Math.hypot(dx,dz);
      const nx=dx/len,nz=dz/len,i=points.length/3;
      const catchLight=Math.pow(Math.max(0.,-.71*nx-.70*nz),2)*(.62+.36*Math.sin(23*x+17*z));
      for(const width of [-.082,-.012,.009,.053]){
        points.push(x+nx*width,pos.getY(j+3)*.71,z+nz*width);
      }
      colors.push(.003,.010,.008,.21, .004,.012,.012,.34,
        .012+.51*catchLight,.028+.56*catchLight,.026+.46*catchLight,.15, .005,.018,.021,0);
      if(j>0)for(let k=i;k<i+3;k++)indices.push(k-4,k,k-3,k-3,k,k+1);
    }
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(points,3));
  g.setAttribute('color',new T.Float32BufferAttribute(colors,4));g.setIndex(indices);return g;
}
let leafMap;
function lily(group,shadowGroup,rand,amount,flower){
  const tones=['#608555','#7e9650','#527b61','#a4a361','#56815b','#73904e'];
  const silhouettes=[];const pads=[],start=rand()*TAU;
  const leafMaterial=new T.MeshStandardMaterial({map:leafMap,bumpMap:leafMap,bumpScale:.0032,vertexColors:true,side:T.DoubleSide,roughness:.53});
  for(let i=0;i<amount;i++){
    const a=start+i*2.399+(rand()-.5)*.36,r=.46*Math.sqrt(i),x=r*Math.cos(a)*1.12,z=r*Math.sin(a)*.83;
    const R=i===0?.47:.15+.27*rand(),g=new T.Object3D();g.position.set(x,.037+.010*(i%4),z);g.rotation.y=rand()*TAU;
    
    const p=[],idx=[],c=[],uv=[],clr=new T.Color(tones[i%tones.length]),n=54,rot=rand()*TAU,gap=.08+.21*rand(),oblong=.89+.16*rand();
    for(let j=0;j<=n;j++){const t=j/n,ang=rot+gap*.5+t*(TAU-gap),notch=Math.pow(Math.abs(t-.5)*2,12),dist=R*(1-.25*notch+.043*Math.sin(ang*3)+.026*Math.cos(ang*7)+.013*Math.sin(ang*13));
      for(let k=0;k<4;k++){
        const fraction=[.001,.42,.80,1][k],rad=fraction*dist,v=.89+.11*Math.sin(ang*2+.3)+.14*fraction;
        p.push(rad*Math.cos(ang),.024*fraction*fraction+.018*Math.sin(ang*3+.6)*fraction*fraction+.007*Math.sin(ang*8)*fraction**3-.009*(1-fraction),rad*Math.sin(ang)*oblong);
        c.push(clr.r*v,clr.g*v,clr.b*v);uv.push(.5+.48*fraction*Math.cos(ang),.5-.48*fraction*Math.sin(ang));
      }
      if(j<n)for(let k=0;k<3;k++){const b=j*4+k;idx.push(b,b+4,b+1,b+4,b+5,b+1);}
    }
    const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(p,3));geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));geo.setAttribute('color',new T.Float32BufferAttribute(c,3));geo.setIndex(idx);geo.computeVertexNormals();
    // Each patch floats as one piece. Bake its local transforms once so that
    // the pad veins, petal clusters and water shadows retain their alignment.
    g.updateMatrix();geo.applyMatrix4(g.matrix);pads.push(geo);
    const sg=geo.clone();sg.translate(.32,-1.13,.24);
    const points=sg.attributes.position,shades=[];
    for(let j=0;j<points.count;j++)shades.push(.006,.027,.027,[.35,.33,.22,0][j%4]);
    sg.setAttribute('color',new T.Float32BufferAttribute(shades,4));
    sg.deleteAttribute('normal');sg.deleteAttribute('uv');silhouettes.push(sg);
    if(i===0||i===3)dewdrops(group,x,z,R,rot-g.rotation.y,rand);
  }
  silhouettes.push(padWater(pads));
  const leaves=mergeGeometries(pads),shadows=mergeGeometries(silhouettes);
  for(const g of [...pads,...silhouettes])g.dispose();
  group.add(new T.Mesh(leaves,leafMaterial));
  const sh=new T.Mesh(shadows,new T.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false,side:T.DoubleSide}));sh.material.forceSinglePass=true;shadowGroup.add(sh);
  if(flower)makeFlower(group,rand);
}
export function garden(scene,under,day,opt){
  leafMap=leafTexture();const terrain=new T.Group(),surface=new T.Group();under.add(terrain);scene.add(surface);
  const stone=new T.TextureLoader(openingMaterials).load(new URL('./materials/riverbed.webp',import.meta.url).href);
  stone.wrapS=stone.wrapT=T.RepeatWrapping;stone.colorSpace=T.SRGBColorSpace;stone.anisotropy=2;
  const rnd=rng(9044),ripples=Array.from({length:12},()=>new T.Vector4(0,0,-100,0)),
    uniforms={...day,tm:day.clock,stone:{value:stone},submerged:{value:opt.texture},bedDepth:{value:opt.depth},viewRay:{value:opt.viewRay},pixels:{value:opt.size},ripples:{value:ripples},still:{value:0}};
  uniforms.wake={value:0};
  const terrainBed=sheet(-1.22,bedShader,uniforms);terrain.add(terrainBed);
  const projectFish=shoalWater(under,day);
  surface.add(sheet(.005,surfaceShader,uniforms));let cursor=0;
  // Normalized anchors keep the patches crossing the frame naturally on resize.
  // Leave space above the bottom controls and around the name.
  const patches=[
    [-.97,-.31,11,1.22,-.42,false],[-.72,-.61,3,.84,.8,false],
    [.76,-.79,10,1.31,-.28,true],[1.01,-.51,5,.90,.2,false],
    [.96,.24,4,.78,.93,false],[.79,.82,7,1.02,.75,false],
    [-.83,.63,8,1.07,-.64,true],[-.99,.89,4,.69,.2,false],
  ].map(([x,z,count,size,rotation,flower],i)=>{
    const g=new T.Group();g.rotation.y=rotation;scene.add(g);const lower=new T.Group();under.add(lower);lily(g,lower,rnd,count,flower);
    if([0,2,4,6].includes(i))pondweed(lower,rnd);
    return {x,z,size,g,lower,rotation,phase:i*2.37};
  });
  const lowerGarden=downstream(scene,under,lily,day);
  let unit=1,halfX=1,halfZ=1,viewZ=0;
  // Follow the same expanding crests as water-field.js. Sample each raft
  // once at its center, with a broader response than a single water pixel.
  function floatPads(p,x,z,yaw,t,reduced){
    let lift=0,roll=0,pitch=0;
    const scale=Math.min(1.5,Math.max(.7,.22*Math.min(halfX,halfZ)));
    if(!reduced&&Math.abs(z-viewZ)<halfZ+2)for(const r of ripples){
      const age=t-r.z;if(age<=0||age>=2.45)continue;
      const dx=x-r.x,dz=z-r.y,d=Math.sqrt(dx*dx+dz*dz);
      const off=r.w<0?d/scale-.06-age*(1.92-.22*age):d-age*(1.32-.115*age);
      if(Math.abs(off)>.96)continue;
      const fade=Math.min(1,age*8)*(1-age/2.45);
      const weight=Math.abs(r.w)*fade*Math.exp(-off*off*7);
      const slope=weight*off*4/Math.max(.1,d);
      lift+=weight;roll-=slope*dx;pitch+=slope*dz;
    }
    const a=Math.min(1,lift),tilt=.035/Math.max(1,Math.abs(roll)+Math.abs(pitch));
    p.g.position.set(x,.079*unit*a,z);
    p.g.rotation.set(pitch*tilt,yaw,roll*tilt,'ZXY');
    p.lower.position.set(x,0,z);p.lower.rotation.y=yaw;
  }
  return {waterUniforms:uniforms,clearRipples(){for(const r of ripples)r.set(0,0,-100,0);},viewAt(z){viewZ=z;lowerGarden.view(z,halfZ);},resize(rx,rz,travel,reading){
      halfX=rx;halfZ=rz;unit=Math.min(1.14,rx*.17,rz*.24);
      terrain.scale.set(rx+.9,1,rz+travel*.5+2);surface.scale.copy(terrain.scale);
      terrain.position.z=surface.position.z=travel*.5;day.extent.value.set(rx,rz);
      lowerGarden.resize(rx,rz,travel,unit,reading);
      for(const p of patches){p.g.position.set(p.x*rx,0,p.z*rz);p.g.scale.setScalar(p.size*unit);p.lower.scale.set(p.size*unit,1,p.size*unit);}
    },
    ripple(x,z,t,size=1){ripples[cursor].set(x,z,t,size);cursor=(cursor+1)%ripples.length;},
    // Negative amplitude selects the wider scroll wave in the same ripple pool.
    scrollRipple(x,z,t,size){ripples[cursor].set(x,z,t,-size);cursor=(cursor+1)%ripples.length;},
    tick(t,reduced,wake,home){uniforms.wake.value=wake;uniforms.tm.value=t;uniforms.sunTime.value=reduced?0:t;uniforms.still.value=reduced?1:0;
      const visitors=lowerGarden.tick(t,reduced,home,floatPads);
      projectFish(home,visitors,reduced);
      for(const p of patches){
        const drift=reduced?0:unit;
        floatPads(p,p.x*halfX+.042*drift*Math.sin(t*.14+p.phase),
          p.z*halfZ+.031*drift*Math.cos(t*.1+p.phase),
          p.rotation+(reduced?0:.024*Math.sin(t*.12+p.phase)),t,reduced);
      }
    }};
}
