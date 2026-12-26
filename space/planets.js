import * as T from 'three';
import {seeds,environment} from './nursery.js';
import {ornament} from './landmarks.js';
import {miniature} from './miniatures.js';
import {breakup} from './fracture.js';
import {TAU,group,ball,cord,ring,V,smooth,random,clamp,model,clay,terrain,plantedTerrain} from './clay.js';
const {sin,cos,PI}=Math;
const Y=V(0,1,0);
const latDir=(a,h)=>V(sin(a)*cos(h),sin(h),cos(a)*cos(h));
const white=0xffffff;
function shell(parent,detail,shape){
  const geo=new T.SphereGeometry(1,detail,Math.floor(detail*.64));
  const {position}=geo.attributes;
  const color=new Float32Array(position.count*3);
  const axis=V(),c=V();
  for(let j=0;j<position.count;j++){
    axis.fromBufferAttribute(position,j);
    const k=shape(axis,c);
    c.toArray(color,3*j);
    position.setXYZ(j,axis.x*k,axis.y*k,axis.z*k);
  }
  geo.setAttribute('paint',new T.BufferAttribute(color,3));
  geo.computeVertexNormals();
  // Weld shading at the seam, where the sphere has two sets of UVs.
  const n=geo.attributes.normal;
  for(let j=0;j<position.count;j+=detail+1){
    axis.fromBufferAttribute(n,j).add(c.fromBufferAttribute(n,j+detail)).normalize();
    n.setXYZ(j,...axis);n.setXYZ(j+detail,...axis);
  }
  return model(parent,geo,white);
}
export function sprout(parent){
  const plant=group(parent);
  cord(plant,0x7eb946,[[0,-.07,0],[.02,.46,0],[-.057,.85,.02]],.074);
  for(const s of [-1,1]){
    const stalk=group(plant,0,.36,0);
    const leaf=ball(stalk,s===1?0xa1ec58:0x6ad55a,0,.61,0,.369,.716,.178,30);
    const geo=leaf.geometry=leaf.geometry.clone(),pos=geo.attributes.position;
    for(let j=0;j<pos.count;j++){
      const a=pos.getY(j);
      pos.setXYZ(j,pos.getX(j)*(1-a*.39)+a*a*s*.223,a,pos.getZ(j)+a*a*.64);
    }
    geo.computeVertexNormals();
    cord(stalk,0xbaef76,[[0,.04,.13],[0,.46,.173],[0,.89,.16]],.025);
    stalk.rotation.set(.08,0,s===1?-.644:1.079);
    if(s<0)stalk.scale.setScalar(.82);
  }
  return plant;
}
export function makeSeed(parent){
  const root=group(parent);
  const kernel=ball(root,0xe59035,0,0,0,.722,.911,.614,32);
  kernel.rotation.z=-.198;
  const sprig=sprout(root);
  sprig.position.y=.725;
  sprig.scale.setScalar(.917);
  cord(root,0xffce6f,[[-.16,-.65,.331],[-.42,-.31,.482],[-.446,.21,.452],[-.203,.726,.241]],.043);
  ball(root,0xffeaaf,-.225,.27,.563,.102,.151,.063,12).rotation.z=-.31;
  return root;
}

const biomes=[
  {
    label:'a forest planet',sea:0x29d5d6,shore:0xffdf91,land:0xbadd50,land2:0x50b94e,
    tree:['pine','pine','canopy'],leaves:[0x259e66,0x80ce3a,0x098064],
    peak:0x92797c,landmark:'beacon',neighbor:'mill',roof:0xec5435
  },{
    label:'a cherry blossom planet',sea:0x66dafa,shore:0xfcd6b2,land:0xf8aa97,land2:0xdf7079,
    tree:['sakura','sakura','canopy'],leaves:[0xf95c92,0xfda1bb,0xff7d9b],
    peak:0xb6829c,landmark:'pagoda',neighbor:'gate',roof:0x485783
  },{
    label:'an icy planet',sea:0x74eaff,shore:0xb9dfff,land:0xf1fbff,land2:0xb2ddef,
    tree:['icePine','icePine','pine'],leaves:[0x116e85,0x4087b6,0x5064a0],
    peak:0x769abf,landmark:'observatory',neighbor:'beacon',roof:0xf45a32
  },{
    label:'an autumn planet',sea:0x51d9d4,shore:0xffde89,land:0xffab3b,land2:0xed5d2d,
    tree:['canopy','canopy','pine'],leaves:[0xe03c2b,0xf87122,0xffcf3b],
    peak:0xad624d,landmark:'mill',neighbor:'cottage',roof:0x41879e
  }
];
function landscape(index){
  const variation=index*.967;
  const islands=[
    [-.982,.574,.568],[-.568,.803,.411],[-.187,1.309,.429],
    [.929,.487,.524],[.571,.198,.304],[1.391,.786,.333],
    [-.243,-.594,.491+.07*cos(1.94*index)],[-.64,-.831,.338],[-1.417,-.304,.326],
    [.874,-.869,.281],[2,.055,.396],[-2.116,-.832,.545],
    ...[
      [[.594,-.398,.151],[-1.025,-.173,.207]],
      [[.843,-.169,.312],[-.183,.124,.113],[.481,-.607,.264]],
      [[-.747,-.086,.339],[.259,-.621,.262],[1.144,-.57,.259]],
      [[-.572,-.31,.357],[.662,-.147,.252],[.007,-.425,.183]]
    ][index],
    [2.707,-.266,.617],[-2.559,.688,.584],[2.22,.71,.477]
  ].map(([a,b,r])=>({p:latDir(a,b),r}));
  const shades=[];
  function height(p){
    let d=-2;
    for(let i=0;i<islands.length;i++){
      const k=islands[i];
      d=Math.max(d,k.r-Math.sqrt(p.distanceToSquared(k.p)));
    }
    const {x,y,z}=p;
    const warp=.094*sin(x*12-y*2.7+z+variation)*sin(z*7+8*y+variation)+
      .046*cos(x*21+z*5-y*16+variation)+.026*sin(z*27-y*11+.22*x);
    return d+warp;
  }
  function surface(p,tint){
    const elevation=height(p);
    const {x,y,z}=p;
    const ripple=sin(4*x+3*y)*cos(y*5+z*7)+.35*cos(10*y-6*z)*sin(7*x+12*z);
    if(tint){
      let shadow=0;
      for(let j=0;j<shades.length;j++){
        const s=shades[j],d=p.distanceToSquared(s.p)*s.inv;
        if(d<1)shadow=Math.max(shadow,(1-d)**2*s.strength);
      }
      tint.set(elevation,ripple,shadow);
    }
    return 1+.0045*ripple+.018*smooth(-.034,.026,elevation)+
      (.042+.014*ripple)*smooth(.016,.074,elevation)+.069*Math.max(elevation,0);
  }
  function shadow(p,r,strength){
    const v=p.clone();v.x+=r*.155;v.y-=r*.12;
    shades.push({p:v.normalize(),inv:1/(r*r),strength});
  }
  return {height,surface,shadow};
}

// Billboard the glow at the emissive part of each prop, with depth testing
// against the terrain. It follows the same local matrix during the breakup.
function lights(land,kind,count){
  const vent=kind==='fountain';
  const mat=new T.ShaderMaterial({
    depthWrite:false,transparent:true,blending:T.AdditiveBlending,
    uniforms:{hue:{value:vent?V(1,.298,.021):V(.077,.832,1)},up:{value:vent?.142:.722}},
    vertexShader:`varying vec2 coord;
      uniform float up;
      void main(){
        coord=position.xy*2.;
        mat4 m=modelViewMatrix*instanceMatrix;
        vec4 pos=m*vec4(0.,up,0.,1.);
        pos.xyz+=vec3(position.xy*1.876,.306)*length(m[0].xyz);
        gl_Position=projectionMatrix*pos;
      }`,
    fragmentShader:`varying vec2 coord;
      uniform vec3 hue;
      void main(){
        float q=dot(coord,coord);
        gl_FragColor=vec4(hue,.31*exp(-q*5.96)+.372*exp(-q*33.7));
      }`
  });
  const points=new T.InstancedMesh(new T.PlaneGeometry(1,1),mat,count);
  points.frustumCulled=false;
  land.add(points);
  return points;
}

// Every prop has one anchor in local globe coordinates. At rupture the same
// anchor inherits the transform of its own patch of crust.
function populate(land,air,field,index,distant){
  const rng=random(217+index*176),plots=[];
  const x=V(),z=V(),orientation=new T.Matrix4(),yRotation=new T.Matrix4();
  const add=(type,axis,size,{color,spin=0,height=0,shade=.8,delay,free=false,sky=false,tilt=0,roll=0,action}={})=>{
    const geo=typeof type==='function'?ornament(type,color):miniature(type,color);
    x.crossVectors(Y,axis).normalize();
    z.crossVectors(x,axis).normalize();
    const base=orientation.makeBasis(x,axis,z).clone().multiply(yRotation.makeRotationY(spin));
    if(tilt)base.multiply(yRotation.makeRotationX(tilt));
    if(roll)base.multiply(yRotation.makeRotationZ(roll));
    base.setPosition(axis.clone().multiplyScalar(field.surface(axis)+height));
    if(shade&&!sky)field.shadow(axis,Math.max(.045,size*.832),shade);
    const plot={geo,axis,base,size,sky,delay:delay??(.89+rng()*.998),free,action};
    plots.push(plot);
    if(type==='mill'){
      const rotor=base.clone().multiply(new T.Matrix4().makeTranslation(0,.886*size,.428*size));
      plots.push({...plot,geo:miniature('blades'),rotor,turn:true});
    }
  };
  if(distant)landscapeProps(biomes[index],index,field,rng,add);
  else seeds[index].decorate((type,a,b,r,opts)=>add(type,latDir(a,b),r,opts),rng);
  // Group by geometry, and freeze each instance matrix between growth and
  // breakup. A forest with dozens of trees costs only a few draw calls.
  const clusters=new Map(),batches=[];
  for(const plot of plots){
    if(!clusters.has(plot.geo))clusters.set(plot.geo,[]);
    clusters.get(plot.geo).push(plot);
  }
  for(const [geo,list] of clusters){
    const mesh=new T.InstancedMesh(geo,clay(0xffffff),list.length);
    mesh.frustumCulled=false;
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    (list[0].sky?air:land).add(mesh);
    const effect=list[0].action;
    if(effect==='fountain'||effect==='breathe')lights(land,effect,list.length).instanceMatrix=mesh.instanceMatrix;
    batches.push({list,mesh,animated:list.some(p=>p.turn||p.free||p.action)});
  }
  let lastFull=false;
  const item=new T.Matrix4(),sizeVec=V(),spin=new T.Matrix4();
  return {
    bind(fragments){for(const plot of plots)if(!plot.sky)plot.piece=fragments.closest(plot.axis)},
    update(age,time,burst){
      const full=age>2.38&&burst<0;
      for(const {list,mesh,animated} of batches){
        if(full&&lastFull&&!animated)continue;
        for(let i=0;i<list.length;i++){
          const prop=list[i];
          const k=clamp((age-prop.delay)*2.8);
          let scale=prop.size*(1+(k-1)**2*(2.34*(k-1)+1.34));
          if(prop.turn){
            item.copy(prop.rotor).multiply(spin.makeRotationZ(time*1.09+.43));
            scale*=smooth(0,.4,k);
          }else{
            item.copy(prop.base);
            if(prop.action==='fountain')scale*=1+.18*sin(time*11.33+i);
            if(prop.action==='breathe')scale*=1+.081*sin(time*3+i);
            if(prop.action==='smoke'){
              const f=i/list.length;
              scale*=1.06+.126*sin(time*4.57-i*1.417);
              item.elements[12]+=.098+f*.87;
              item.elements[13]+=.079+.193*sin(f*2.736)+.046*cos(time*3.51-i*1.813);
              item.elements[14]-=.059*f;
            }
            if(prop.free){
              item.multiply(spin.makeRotationZ(.112*sin(time*3+i*2.4)));
              item.multiply(spin.makeRotationX(-.346));
            }
          }
          item.scale(sizeVec.setScalar(Math.max(.00001,scale)));
          if(burst>=0&&prop.piece)item.premultiply(prop.piece.part.matrix);
          mesh.setMatrixAt(i,item);
        }
        mesh.instanceMatrix.needsUpdate=true;
      }
      lastFull=full;
    }
  };
}

function landscapeProps(cfg,index,field,rng,add){
  const occupied=[];
  function place(type,a,b,size,opts={},gap=.67){
    const axis=latDir(a,b);
    add(type,axis,size,opts);
    occupied.push({p:axis,r:size*gap});
  }
  function vacant(v,r){return !occupied.some(o=>o.p.distanceToSquared(v)<(r+o.r)**2)}
  const hero=index===1?.344:index===2?.37:.358;
  place(cfg.landmark,-.54,1.148,hero,{delay:1.487,spin:.153,color:cfg.roof},.69);
  place(cfg.neighbor,.966,.718,.279,{delay:1.673,spin:-.24,color:cfg.roof});
  place('cottage',-.802,.547,.238,{spin:.18,color:cfg.roof,delay:1.22});
  place('cottage',-.411,.664,.167,{spin:-.31,color:cfg.roof,delay:1.41});
  place('fence',-.612,.447,.183,{spin:.08,shade:.354},.39);
  place('cottage',.697,.305,.18,{spin:-.16,color:index===0?0xf79b30:cfg.roof});
  place('cottage',1.068,.339,.231,{spin:-.08,color:cfg.roof});
  place(index===2?'crystals':'mountain',-1.497,.72,.291,{height:-.034,color:cfg.peak,delay:1.04});
  place('mountain',-1.92,.805,.247,{color:cfg.peak,delay:1.165});
  place('mountain',.564,1.293,.244,{height:-.02,color:cfg.peak,delay:1.081});
  place('mountain',.968,1.082,.189,{color:cfg.peak,delay:1.198});
  place('mountain',-.236,-.725,.264,{color:cfg.peak,delay:1.3});
  place(index===2?'crystals':'mountain',-.568,-.723,.214,{color:cfg.peak});
  if(index===2)place('crystals',1.187,.067,.22);
  for(let j=0;j<7;j++){
    const p=latDir(-.694+.039*sin(j),.414+j*.094);
    add('stones',p,.049,{color:0xfff6cc,spin:rng(),height:.003,shade:.231});
  }
  // Compose the visible valley, leaving open water and the path to the summit.
  for(const [a,b,h,i] of [
    [-1.297,.453,.226,0],[-1.048,.617,.168,1],[-1.087,.914,.177,0],
    [-1.033,.28,.167,2],[-.864,.274,.114,1],[-.437,.943,.148,0],
    [-1.35,.282,.175,1],[.541,.546,.157,0],[.754,.81,.158,1],
    [1.33,.514,.206,2],[.444,.234,.143,0],[.944,.091,.108,1],
    [-.282,-.371,.184,0],[-.437,-.424,.137,2],[.027,-.468,.184,1]
  ]){
    if(field.height(latDir(a,b))>.019)place(cfg.tree[i],a,b,h,{color:cfg.leaves[i],spin:rng()*TAU},.5);
  }
  place('boat',.041,.242,.198,{spin:-.14,shade:.45,delay:1.67,free:true},1.23);
  // Plant in groves. Each grove contains one large crown, a sapling and cover.
  let groves=0,shrubs=0,boulders=0,waves=0,boats=0;
  for(let j=0;j<1100;j++){
    const a=rng()*TAU,b=Math.asin(rng()*2-1),p=latDir(a,b);
    const d=field.height(p);
    if(d>.059&&groves<28&&vacant(p,.116)){
      const size=.12+.135*rng();
      const n=Math.floor(rng()*cfg.tree.length);
      place(cfg.tree[n],a,b,size,{color:cfg.leaves[n],spin:rng()*TAU},.54);
      groves++;
      const q=latDir(a+.107/Math.max(.5,cos(b)),b-.056);
      if(field.height(q)>.035&&vacant(q,.027)){
        add(cfg.tree[0],q,size*.625,{color:cfg.leaves[(n+1)%3]});
      }
    }else if(d>.048&&shrubs<19&&vacant(p,.043)){
      place('bush',a,b,.089+.066*rng(),{color:cfg.leaves[Math.floor(rng()*3)],shade:.501},.43);
      shrubs++;
    }else if(d>-.04&&d<.017&&boulders<19&&vacant(p,.052)){
      place('stones',a,b,.072+rng()*.086,{spin:rng()*TAU,shade:.44},.52);
      boulders++;
    }else if(d<-.111&&waves<26&&vacant(p,.059)){
      const sail=p.z>.0&&p.y>-.244&&boats<3&&d<-.156&&vacant(p,.208);
      if(sail){
        place('boat',a,b,.151,{spin:.46-rng()*.99,shade:.48,delay:1.681,free:true},1.5);
        boats++;
      }else{
        place('flecks',a,b,.084+rng()*.064,{height:.003,shade:0,delay:.865+.531*rng()},.55);
        waves++;
      }
    }
  }
  for(let i=0;i<6;i++){
    const p=latDir(i*2.399+1.32,i*.294-1.149);
    add('cloud',p,.172+rng()*.168,{height:.118+rng()*.044,sky:true,delay:1.62+.335*rng()});
  }
}

export function growWorld(parent,index,distant=false){
  const world=group(parent),land=group(world),air=group(world);
  const field=distant?landscape(index):environment(index);
  const cfg=distant?biomes[index]:seeds[index];
  const props=populate(land,air,field,index,distant);
  const earth=shell(land,distant?130:192,field.surface);
  const coat=earth.material=distant?terrain(cfg.sea,cfg.shore,cfg.land,cfg.land2):plantedTerrain(index);
  const fragments=distant?null:breakup(land,field.surface,coat,382+index*36);
  if(fragments)props.bind(fragments);
  const tilt=distant?.247:cfg.tilt;
  const roll=distant?(index===2?.14:-.125):cfg.roll;
  return {world,label:cfg.label,chips:cfg.chips,update(age,quiet=false){
    const blast=distant?-1:age-5.3;
    const t=distant?age:Math.min(age,5.3);
    // Keep upright landmarks facing the viewer during the short growing phase.
    const movement=quiet?0:1;
    land.rotation.y=distant?.52*sin(.183*t+index*1.43):
      -.87+.6*smooth(.54,2.516,t)+.209*(t-2.62)*movement;
    world.rotation.set(tilt+sin(t*.819)*.053,0,roll+.036*cos(t*.712+index),'ZXY');
    air.rotation.y=land.rotation.y+.149*t*movement;
    air.visible=blast<.334;
    air.scale.setScalar(1+smooth(0,.31,blast)*.402);
    coat.uniforms.tide.value=t*1.81;
    earth.visible=blast<0;
    fragments?.update(blast,quiet);
    props.update(distant?4:t,t*movement,blast);
  }};
}

export function belt(parent){
  const orbit=group(parent);
  for(const [radius,width,height,color] of [
    [1.523,.035,.71,0xf88941],[1.667,.1,.443,0xffdf88],[1.784,.043,.69,0xf49450],[1.922,.023,.91,0xffcc72]
  ]){
    const loop=ring(orbit,color,radius,width);
    loop.rotation.x=PI*.5;loop.scale.z=height;
  }
  return orbit;
}
