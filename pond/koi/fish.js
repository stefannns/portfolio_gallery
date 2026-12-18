import * as T from 'three';
import {openingMaterials} from './opening-materials.js';
import {blockFish} from './voxel.js?v=pellets-3';
import {durations} from './reactions.mjs';
import {voxelFront} from './voxel-transition.mjs';
import {lightGLSL} from './daylight.js?v=shoal-1';
import {mergeGeometries} from '../vendor/three/examples/jsm/utils/BufferGeometryUtils.js';
import {TAU} from './swim.mjs';
const profile=[[0,.016,.022,-.013],[.045,.061,.046,-.006],[.12,.103,.073,.004],[.23,.133,.097,.011],[.35,.144,.104,.012],[.46,.137,.100,.014],[.61,.104,.079,.006],[.74,.071,.055,-.004],[.86,.040,.032,-.011],[.94,.025,.023,-.012],[1,.021,.022,-.013]];
// Interpolate the measured cross sections with a continuous tangent. The
// silhouette and normals stay smooth across the shoulders and tail stock.
function dims(u){
  let i=1;while(i<profile.length-1&&profile[i][0]<u)i++;
  const a=profile[i-1],b=profile[i],prev=profile[i-2]??a,next=profile[i+1]??b;
  const span=b[0]-a[0],f=(u-a[0])/span,r=1-f;
  return [1,2,3].map(k=>{
    const m0=span*(b[k]-prev[k])/(b[0]-prev[0]),m1=span*(next[k]-a[k])/(next[0]-a[0]);
    return a[k]+f*f*(1+2*r)*(b[k]-a[k])+f*r*(r*m0-f*m1);
  });
}
function koiBody(){
  const g=new T.BufferGeometry(),pos=[],uv=[],idx=[],n=48,k=36;
  for(let i=0;i<=n;i++){const u=i/n,[w,h,off]=dims(u);
    for(let j=0;j<=k;j++){const v=j/k,a=(v-.5)*TAU;
      pos.push(w*Math.sin(a),off+h*Math.cos(a),.44-u*.85);uv.push(u,v);
      if(i<n&&j<k){const p=i*(k+1)+j;idx.push(p,p+1,p+k+1,p+1,p+k+2,p+k+1);}
    }
  }
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.setIndex(idx);g.computeVertexNormals();return g;
}
const texLoader=new T.TextureLoader(),openingLoader=new T.TextureLoader(openingMaterials),maps=new Map(),anatomies=new Map();
function skinMap(name,colour=false){
  if(maps.has(name))return maps.get(name);
  const loader=name==='relief.webp'||/^koi-[0-5]\.webp$/.test(name)?openingLoader:texLoader;
  const t=loader.load(new URL('./materials/skins/'+name,import.meta.url).href);
  if(colour)t.colorSpace=T.SRGBColorSpace;t.anisotropy=4;maps.set(name,t);return t;
}
let surfaceMap;
function membrane(root,a,b,c,d,mat,arch=.035){
  const p=[],idx=[],rgba=[],U=24,V=7;
  for(let i=0;i<=U;i++)for(let j=0;j<=V;j++){
    const u=i/U,v=j/V,s=(1-u),t=1-v,pt=a.map((x,k)=>s*t*x+u*t*b[k]+u*v*c[k]+s*v*d[k]);
    pt[1]+=Math.sin(Math.PI*v)*Math.sin(Math.PI*u)*arch;pt[2]-=.025*Math.sin(Math.PI*u)*v;
    rgba.push(.67,.69,.65,.48-.36*v);p.push(...pt);if(i<U&&j<V){const k=i*(V+1)+j;idx.push(k,k+1,k+V+1,k+1,k+V+2,k+V+1);}
  }
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setAttribute('color',new T.Float32BufferAttribute(rgba,4));g.setIndex(idx);g.computeVertexNormals();root.add(new T.Mesh(g,mat));
}
export function koiModel(id,day,style={}){
  const group=new T.Group(),root=new T.Group();root.add(group);group.scale.set([1,.95,.93,1.05,1.03,.96][id],[1,.94,1.04,1.06,.98,.94][id],1);
  const phase={value:0},bend={value:0},disco={value:0},clock={value:0},wipe={value:-.08};
  function paint(parameters,pattern=false,block=false,palette=null){
    const m=parameters.map?new T.MeshPhysicalMaterial(parameters):new T.MeshStandardMaterial(parameters);
    m.onBeforeCompile=s=>{
      Object.assign(s.uniforms,day,{fishPhase:phase,fishBend:bend,discoLevel:disco,fishTime:clock,cut:wipe});
      s.vertexShader='uniform float fishPhase,fishBend; varying vec3 fishWorld,restCell; varying float along;\n'+s.vertexShader;
      // Use the same travelling wave to turn the normals as the spine flexes.
      // The block form deliberately keeps its flat faces.
      if(!block)s.vertexShader=s.vertexShader.replace('#include <beginnormal_vertex>',`#include <beginnormal_vertex>
      float span=clamp((.44-position.z)/1.06,0.,1.1);
      float angle=fishPhase-5.3*span;
      float dx=span*(2.*(.145*sin(angle)-.19*fishBend)-.7685*span*cos(angle));
      float dy=.012*span*(2.*cos(fishPhase-3.*span)+3.*span*sin(fishPhase-3.*span));
      objectNormal.z+=dot(objectNormal.xy,vec2(dx,dy))/1.06;`);
      s.vertexShader=s.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
      restCell=position;
      along=clamp((.44-position.z)/1.06,0.,1.1);
      float w=along*along;transformed.x+=w*(.145*sin(fishPhase-along*5.3)-.19*fishBend);
      transformed.y+=.012*w*cos(fishPhase-along*3.);
      float fan=smoothstep(.125,.27,abs(position.x))*smoothstep(.04,.11,position.z);
      float stroke=fishPhase*.67+sign(position.x)*.32-1.8*fan;
      transformed.y+=fan*.042*sin(stroke);
      transformed.z+=fan*.034*cos(stroke);
      transformed.x-=position.x*fan*.115*(1.-cos(stroke));
      // The two lobes flex behind the end of the spine.
      float flex=smoothstep(.79,1.01,along)*position.x;
      transformed.z-=flex*(.48*cos(fishPhase-5.1)+.23*fishBend);
      transformed.y+=flex*.25*sin(fishPhase-5.4);
      fishWorld=(modelMatrix*vec4(transformed,1.)).xyz;`);
      if(block){s.vertexShader='uniform float cut;attribute vec3 blockCenter;attribute float blockZ;\n'+s.vertexShader;s.vertexShader=s.vertexShader.replace('(.44-position.z)/1.06','(.44-blockZ)/1.06').replace('restCell=position;', 'restCell=blockCenter;').replace('float w=along*along;',`
        float k=fract(sin(dot(floor(blockCenter/.041+.5),vec3(13.1,71.7,39.5)))*4375.4);
        float settle=smoothstep(-.032,.088,cut-along-(k-.5)*.075);
        transformed=blockCenter+(transformed-blockCenter)*mix(.82,1.,settle);
        transformed.y+=(1.-settle)*.016;
        float w=along*along;`);}
      s.fragmentShader='uniform float cut;varying float along;varying vec3 restCell;\n'+lightGLSL+'\nvarying vec3 fishWorld;\n'+s.fragmentShader;
      s.fragmentShader=s.fragmentShader.replace('#include <opaque_fragment>',`
        vec3 lattice=floor(restCell/.041+.5);
        float delay=fract(sin(dot(lattice,vec3(13.1,71.7,39.5)))*4375.4)-.5;
        float threshold=clamp((.44-lattice.z*.041)/1.06,0.,1.1)+.075*delay;
        ${block?'if(threshold>cut)discard;':'if(threshold<cut-.009)discard;'}
        float depth=max(0.,-fishWorld.y);
        float hit=poolLight(fishWorld.xz),sunBand=sunAt(fishWorld.xz,depth);
        float lace=causticAt(fishWorld.xz+(.95-depth)*vec2(.56,.52),clock);
        outgoingLight*=mix(vec3(.57,.72,.74),vec3(1.13,1.05,.99),hit)+sunBand*vec3(.21,.14,.06);
        // Soft skylight rolls across the scales. Keep most of the pigment
        // diffuse, with small warm catches where a sun fold crosses the back.
        vec3 N=inverseTransformDirection(normal,viewMatrix);
        float back=max(0.,dot(N,vec3(-.35,.88,-.32)));
        float light=(.19+hit+.72*sunBand)*(.30+.70*back);
        outgoingLight+=(diffuseColor.rgb*vec3(.91,.92,.67)+vec3(.047,.070,.061))*lace*light;
        ${parameters.map?`float edge=1.-clamp(normal.z,0.,1.);
        // The baked relief is prefiltered. Small scales lose contrast naturally
        // at phone sizes instead of sparkling or crawling as the fish turns.
        float plate=texture2D(bumpMap,vBumpMapUv).r-.506;
        outgoingLight*=.86+.17*back+.76*plate;
        outgoingLight+=light*vec3(.092,.113,.117)*max(0.,plate)*back;
        outgoingLight+=light*(vec3(.059,.065,.055)*pow(back,12.)+vec3(.087,.132,.13)*edge*edge);`:''}
        // A narrow gleam travels with the conversion front, in both directions.
        float band=1.-smoothstep(.007,.053,abs(threshold-cut));outgoingLight+=vec3(.31,.62,.40)*band*(.65+.40*delay);
        float depthT=clamp((-fishWorld.y-.04)*.45,0.,.26);
        outgoingLight=mix(outgoingLight,outgoingLight*vec3(.42,.81,.79)+vec3(.009,.044,.044),depthT);
        #include <opaque_fragment>`);
      if(palette){
        s.uniforms.inks={value:palette};
        s.vertexShader='uniform vec4 inks[4];attribute float mark;varying vec4 ink;\n'+s.vertexShader;
        s.vertexShader=s.vertexShader.replace('#include <color_vertex>','#include <color_vertex>\n ink=inks[int(mark)];');
        s.fragmentShader='varying vec4 ink;\n'+s.fragmentShader;
        s.fragmentShader=s.fragmentShader.replace('#include <color_fragment>','#include <color_fragment>\n diffuseColor.rgb*=ink.rgb;')
          .replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\n roughnessFactor*=ink.a;');
      }
      if(pattern){s.fragmentShader='uniform float discoLevel,fishTime;\n'+s.fragmentShader;
        s.fragmentShader=s.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
        if(discoLevel>0.){
        vec3 pr=.53+.46*cos(6.28318*(vec3(.01,.34,.67)+along*1.1-fishTime*.28));
        float beat=pow(.5+.5*cos(6.28318*(along*1.9-fishTime/.9)),5.);
        float scaleFlash=.5+.5*cos(restCell.x*175.+restCell.z*200.);
        diffuseColor.rgb=mix(diffuseColor.rgb,pr*(.40+.60*max(max(diffuseColor.r,diffuseColor.g),diffuseColor.b)),discoLevel*.81);
        diffuseColor.rgb+=discoLevel*beat*(.09+.33*scaleFlash)*mix(pr,vec3(1.,.93,.79),.36);}`);}
    };
    m.customProgramCacheKey=()=>block?'koi-block-v3':parameters.map?'koi-skin-v7':pattern?'koi-fin-v7':'koi-detail-v7';return m;
  }
  surfaceMap??=skinMap('relief.webp');
  // Underwater scales have little index contrast with water. Keep reflected
  // light diffuse on the skin and reserve small bright catches for the eyes.
  const body=paint({map:skinMap('koi-'+(style.skin??id)+'.webp',true),bumpMap:surfaceMap,bumpScale:.00165,roughnessMap:surfaceMap,roughness:1,metalness:0,ior:1.135,specularIntensity:.24,clearcoat:0},true);
  const fins=paint({color:style.fin??(id===2?'#f1ba62':id===4?'#afa087':id===5?'#f4bd8a':'#e9e3d1'),transparent:true,opacity:.81,vertexColors:true,side:T.DoubleSide,depthWrite:false,roughness:.87},true);
  fins.forceSinglePass=true;
  // One shared mesh for eyes, gill seams, mouth and barbels. The palette
  // preserves each variety's markings and the different roughness of the eyes.
  const ivory=0,iris=1,pupil=2,fold=3;
  function ink(hex,roughness){
    const c=new T.Color(hex);return new T.Vector4(c.r,c.g,c.b,roughness);
  }
  const marks=paint({roughness:1},false,false,[
    ink(id===2?'#fbe2a5':id===4?'#daceb2':'#fff5dd',.76),
    ink(id===2?'#a68a47':'#898574',.65),ink('#0a1217',.33),
    ink(style.fold??['#b79f87','#a59589','#a98950','#b69e91','#504d45','#879196'][id],.9)
  ]);
  const darkFinRoots=id===1||id===4,partsByMaterial=[marks,fins];
  const cached=anatomies.get(darkFinRoots);
  const trunk=new T.Mesh(cached?.body??koiBody(),body);group.add(trunk);
  if(cached){
    for(const [i,g] of cached.details.entries())group.add(new T.Mesh(g,partsByMaterial[i]));
  }else{
    function mark(g,index){
      const ids=new Uint8Array(g.attributes.position.count).fill(index);
      g.setAttribute('mark',new T.BufferAttribute(ids,1));
      group.add(new T.Mesh(g,marks));
    }
    function ell(x,y,z,sx,sy,sz,m){const g=new T.SphereGeometry(1,10,7);g.scale(sx,sy,sz);g.translate(x,y,z);mark(g,m);}
    function ray(coords,r,m){const curve=new T.CatmullRomCurve3(coords.map(p=>new T.Vector3(...p)));const g=new T.TubeGeometry(curve,8,r,4,false);mark(g,m);}
    // A fan of tapered rays and a curved, scalloped edge keeps the fins soft in plan view.
    function fan(base,outline,arch,veins){
      const contour=new T.CatmullRomCurve3(outline.map(p=>new T.Vector3(...p)),false,'centripetal'),verts=[],inds=[],rgba=[],K=4*(veins+1),L=7;
      function onFin(u,v){const tip=contour.getPoint(u),root=new T.Vector3(...base);
        root.lerp(tip,v);root.y+=arch*Math.sin(v*Math.PI)*Math.sin(u*Math.PI);root.z+=.009*Math.sin(v*Math.PI);return root;}
      for(let k=0;k<=K;k++)for(let l=0;l<=L;l++){
        const u=k/K,v=l/L,f=onFin(u,v),ridge=.5+.5*Math.cos(u*(veins+1)*TAU);
        // Taper rays into the membrane instead of laying opaque tubes on it.
        // A little scalloping and warm transmitted light soften the thin tips.
        const rib=ridge*ridge,tip=v*v*v,edge=(1-rib)*tip;
        f.x+=.015*edge*(base[0]-f.x);f.z+=.019*edge*(base[2]-f.z);
        f.y+=.0025*ridge*v*Math.sin(v*Math.PI);verts.push(f.x,f.y,f.z);
        const band=darkFinRoots?.48*Math.exp(-5*v):0;
        const tone=.68+.14*v+.36*rib*v-band;
        rgba.push(tone,tone*(.87+.12*v),tone*(.76+.21*v),.94-.57*v-.17*tip+.36*rib*v);
        if(k<K&&l<L){const o=k*(L+1)+l;inds.push(o,o+L+1,o+1,o+1,o+L+1,o+L+2);}
      }
      const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(verts,3));g.setAttribute('color',new T.Float32BufferAttribute(rgba,4));g.setIndex(inds);g.computeVertexNormals();group.add(new T.Mesh(g,fins));
    }
    // Follow the surface of the head so gill seams, nostrils and brows sit flush.
    function surface(u,theta,lift=0){const [w,h,off]=dims(u);return [(w+lift)*Math.sin(theta),off+(h+lift)*Math.cos(theta),.44-.85*u];}
    for(const side of [-1,1]){
      const v=(x,y,z)=>[x*side,y,z];
      fan(v(.109,-.010,.195),[v(.128,-.009,.222),v(.187,.001,.212),v(.262,.005,.154),v(.273,-.002,.116),v(.260,-.015,.087),v(.231,-.026,.065),v(.175,-.036,.076),v(.116,-.032,.112)],.017,7);
      fan(v(.076,-.039,-.082),[v(.087,-.042,-.086),v(.123,-.033,-.109),v(.150,-.032,-.163),v(.150,-.043,-.188),v(.126,-.053,-.189),v(.082,-.052,-.151)],.009,2);
      const eye=surface(.143,side*1.02,.001);
      ell(...eye,.019,.014,.022,iris);
      ell(eye[0]+side*.005,eye[1]+.006,eye[2]+.002,.0135,.011,.0145,pupil);
      ell(eye[0]+side*.005-.003,eye[1]+.016,eye[2]-.002,.0046,.0032,.0047,ivory);
      ray([surface(.115,side*.94,.003),surface(.144,side*.85,.006),surface(.169,side*.96,.002)],.0023,fold);
      const nostril=surface(.075,side*.69,.002);ell(...nostril,.0044,.0026,.0069,fold);
      ray([[.212,.40],[.249,.74],[.262,1.08],[.268,1.38],[.242,1.77],[.218,1.93]].map(([u,a])=>surface(u,a*side,.0018)),.0021,fold);
      ray([[.220,.57],[.244,.87],[.251,1.14],[.254,1.42]].map(([u,a])=>surface(u,a*side,.0021)),.0011,ivory);
      // Two sensory barbels around each corner of the mouth.
      ray([v(.031,-.009,.418),v(.045,-.019,.434),v(.058,-.032,.429)],.0020,ivory);
      ray([v(.040,-.015,.411),v(.065,-.027,.420),v(.079,-.042,.396),v(.077,-.048,.377)],.0028,ivory);
    }
    // Folded dorsal fin and two lobes on a narrow caudal peduncle.
    membrane(group,[0,.102,.154],[0,.032,-.269],[.016,.065,-.247],[.035,.169,.091],fins,.009);
    fan([0,-.007,-.378],[[.004,.015,-.38],[.051,.043,-.45],[.113,.068,-.532],
      [.137,.070,-.598],[.126,.061,-.622],[.085,.045,-.604],[.036,.022,-.568],
      [.004,.005,-.557],[-.037,-.017,-.58],[-.099,-.048,-.624],[-.122,-.056,-.617],
      [-.122,-.060,-.576],[-.087,-.051,-.503],[-.046,-.037,-.455],[-.004,-.018,-.385]],.014,14);
    ray([[-.043,-.015,.415],[-.027,-.012,.433],[0,-.011,.445],[.027,-.012,.433],[.043,-.015,.415]],.0044,ivory);
    ray([[-.032,-.019,.426],[0,-.020,.442],[.032,-.019,.426]],.0023,fold);
    // Batch the opaque details and translucent membranes separately.
    for(const m of partsByMaterial){
      const parts=group.children.filter(o=>o.material===m);
      if(parts.length<2)continue;
      // Only the body uses UVs. All the merged pieces are in body-local space.
      for(const part of parts)part.geometry.deleteAttribute('uv');
      const merged=mergeGeometries(parts.map(o=>o.geometry));
      for(const part of parts){group.remove(part);part.geometry.dispose();}
      group.add(new T.Mesh(merged,m));
    }
    // These two fin-root tints are the only geometry variants. Each koi still has
    // its own swim uniforms, materials, body proportions and pigment map.
    anatomies.set(darkFinRoots,{body:trunk.geometry,details:partsByMaterial.map(m=>group.children.find(o=>o.material===m).geometry)});
  }
  let block,previous=0;
  function morph(f,t){
    const delta=Math.min(.12,Math.max(0,t-previous));previous=t;
    const active=f.effect==='voxel',target=active?voxelFront(f.until,t):-.12;
    if(!block&&active){
      block=new T.Mesh(blockFish(group,body,dims,id),paint({vertexColors:true,roughness:.87},false,true));
      block.scale.copy(group.scale);root.add(block);
    }
    if(!block)return;
    wipe.value+=Math.sign(target-wipe.value)*Math.min(Math.abs(target-wipe.value),delta*(active?4.8:1.7));
    group.visible=wipe.value<1.15;block.visible=wipe.value>-.04;
  }
  return {group:root,update(f,t,reduced){morph(f,t);phase.value=f.wag;bend.value=f.bend;const left=f.effect==='disco'?f.until-t:0;
    clock.value=(durations.disco-left)*(reduced?.35:1);
    disco.value=f.effect==='disco'?T.MathUtils.smoothstep(durations.disco-left,0,.24)*T.MathUtils.smoothstep(left,0,.65)*(reduced?.45:1):0;}};
}
