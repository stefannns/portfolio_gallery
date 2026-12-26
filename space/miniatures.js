import * as T from 'three';
import {V,TAU,group,ball,model,ring,random,rgb,clamp} from './clay.js';

const {sin,cos,PI}=Math;
const chalk=0xfff4d9, snow=0xfffcf4, ink=0x3c3751, bark=0x935343, trim=0x673d3a;
const brick=0xd9422d, orange=0xff8d2e, lamp=0xffcb4d, slate=0x475774;
const forms=new Map();

// A softly rolled edge on the smallest architectural details catches the key light.
const boxGeometry=new T.BoxGeometry(1,1,1,3,3,3);
{
  const {position,normal}=boxGeometry.attributes;
  const v=V(),n=V();
  for(let i=0;i<position.count;i++){
    v.fromBufferAttribute(position,i);
    for(const axis of ['x','y','z'])v[axis]=Math.sign(v[axis])*(Math.abs(v[axis])>.34?.5:.428);
    n.copy(v).clampScalar(-.428,.428);
    n.subVectors(v,n).normalize();
    v.clampScalar(-.428,.428).addScaledVector(n,.072);
    position.setXYZ(i,...v);normal.setXYZ(i,...n);
  }
}
function box(p,c,x,y,z,w,h,d){
  const part=model(p,boxGeometry,c,x,y,z);
  part.scale.set(w,h,d);return part;
}
function dot(p,c,x,y,z,w,h=w,d=w){
  return ball(p,c,x,y,z,w,h,d,10);
}
function turned(p,c,points,x=0,y=0,z=0,steps=14){
  const profile=points.map(([r,h])=>new T.Vector2(r,h));
  return model(p,new T.LatheGeometry(profile,steps),c,x,y,z);
}
function tube(p,c,r1,r2,y,h,x=0,z=0){
  return turned(p,c,[[0,0],[r1*.91,0],[r1,.06*h],[r2,.94*h],[r2*.91,h],[0,h]],x,y,z,12);
}
function pin(p,c,a,b,r){
  const d=V(...b).sub(V(...a));
  const center=V(...a).addScaledVector(d,.5);
  const stick=dot(p,c,...center,r,d.length()*.59,r);
  stick.quaternion.setFromUnitVectors(V(0,1,0),d.normalize());
  return stick;
}

// Bake each tiny model once. Colour lives in the vertex stream so all the
// separate roof tiles, shutters, foliage, etc. can share a single draw call.
function bake(root,grounded=true){
  root.updateMatrixWorld(true);
  const geo=new T.BufferGeometry(),points=[],normals=[],paint=[],faces=[];
  const nm=new T.Matrix3(),p=V(),n=V(),color=V(),tint=V();
  root.traverse(part=>{
    if(!part.isMesh)return;
    const {position,normal,paint:colors}=part.geometry.attributes;
    const at=points.length/3;
    nm.getNormalMatrix(part.matrixWorld);
    for(let i=0;i<position.count;i++){
      p.fromBufferAttribute(position,i).applyMatrix4(part.matrixWorld);
      n.fromBufferAttribute(normal,i).applyMatrix3(nm).normalize();
      color.copy(part.material.uniforms.tint.value);
      if(colors)color.multiply(tint.fromBufferAttribute(colors,i));
      const shade=grounded?.78+.16*clamp((p.y+.03)*3.2)+.06*n.y:1;
      points.push(p.x,p.y,p.z);
      normals.push(n.x,n.y,n.z);
      paint.push(color.x*shade,color.y*shade,color.z*(.19+.81*shade));
    }
    const ix=part.geometry.index;
    for(let i=0;i<(ix?.count??position.count);i++)faces.push(at+(ix?ix.getX(i):i));
  });
  for(const [key,list] of [['position',points],['normal',normals],['paint',paint]]){
    geo.setAttribute(key,new T.Float32BufferAttribute(list,3));
  }
  geo.setIndex(faces);geo.computeBoundingSphere();
  return geo;
}
function cottage(p,roof){
  // A small gabled house with tiled roof, timber ends, lit windows and a stoop.
  box(p,chalk,0,.29,0,.875,.63,.79);
  box(p,0xe6b684,0,.094,0,.905,.125,.826);
  const gable=box(p,chalk,0,.559,0,.543,.543,.761);
  gable.rotation.z=PI/4;
  for(const s of [-1,1]){
    const half=group(p,s*.269,.761,0);
    half.rotation.z=-s*.713;
    box(half,trim,0,-.041,0,.765,.085,1.005);
    box(half,roof,0,.026,0,.76,.131,1.03);
    for(let row=-2;row<=2;row++)box(half,roof,0,.089,.198*row,.738,.041,.164);
    box(p,bark,.406*s,.29,.399,.043,.555,.033);
    box(p,bark,s*.444,.306,-.028,.057,.263,.289);
    box(p,lamp,s*.481,.31,-.025,.028,.177,.185);
    box(p,trim,s*.498,.316,-.025,.01,.205,.028);
  }
  box(p,roof,0,1.006,0,.149,.119,1.07);
  box(p,trim,-.16,.205,.41,.205,.43,.062);
  dot(p,lamp,-.106,.203,.45,.027);
  box(p,0xd48957,-.145,.02,.488,.312,.081,.176);
  box(p,trim,.17,.359,.416,.208,.226,.061);
  box(p,lamp,.17,.357,.456,.142,.148,.041);
  dot(p,trim,0,.709,.391,.096,.096,.03);
  dot(p,lamp,0,.709,.414,.065,.065,.022);
  box(p,0xc78562,.296,.957,-.207,.139,.415,.154);
  box(p,trim,.296,1.158,-.207,.193,.088,.208);
}
function beacon(p){
  tube(p,slate,.398,.363,-.055,.126);
  tube(p,chalk,.318,.184,.026,.977);
  for(let i=0;i<2;i++)tube(p,brick,.302-.047*i,.271-.047*i,.198+.381*i,.171);
  for(const a of [0,2.02,4.1]){
    const g=group(p);g.rotation.y=a;
    box(g,ink,0,.111,.305,.101,.188,.049);
    dot(g,ink,0,.812,.206,.042,.064,.021);
    dot(g,ink,0,.485,.251,.042,.064,.021);
  }
  tube(p,ink,.301,.326,.94,.071);
  tube(p,orange,.169,.164,1,.309);
  tube(p,0xffec8e,.178,.161,1.058,.18);
  for(let i=0;i<6;i++){
    const a=i*TAU/6;
    box(p,ink,.174*cos(a),1.15,.174*sin(a),.03,.314,.03);
    box(p,slate,.279*cos(a),1.07,.279*sin(a),.024,.151,.024);
  }
  ring(p,ink,.28,.02,0,1.143,0).rotation.x=PI/2;
  turned(p,brick,[[0,0],[.245,0],[.256,.055],[.061,.214],[0,.223]],0,1.27);
  dot(p,lamp,0,1.505,0,.048,.082,.048);
}
function mill(p){
  tube(p,bark,.36,.33,-.04,.145);
  tube(p,chalk,.343,.254,.079,.873);
  tube(p,trim,.325,.324,.833,.069);
  turned(p,brick,[[.33,0],[.37,.05],[.281,.161],[.051,.412],[0,.421]],0,.873);
  dot(p,orange,0,1.277,0,.063,.084,.063);
  box(p,bark,0,.15,.327,.117,.261,.036);
  for(const s of [-1,1])dot(p,slate,s*.158,.433,.253,.041,.071,.038);
}
function blades(p){
  for(let i=0;i<4;i++){
    const arm=group(p);arm.rotation.z=i*PI/2;
    box(arm,bark,0,.358,0,.05,.727,.056);
    box(arm,0xffdfa4,.061,.516,.009,.155,.409,.036);
    box(arm,0xe49852,.128,.511,.029,.022,.423,.029);
    for(let j=0;j<4;j++)box(arm,bark,.068,.361+j*.105,.037,.156,.011,.013);
  }
  dot(p,trim,0,0,.04,.12,.116,.11);
  dot(p,lamp,0,0,.118,.055);
}
function pagoda(p){
  box(p,slate,0,.011,0,1.08,.192,1.08);
  for(let story=0;story<3;story++){
    const k=1-story*.17,g=group(p,0,.064+.4*story,0);
    g.scale.set(k,1,k);
    box(g,brick,0,.197,0,.686,.341,.68);
    for(let i=0;i<4;i++){
      const side=group(g);side.rotation.y=i*PI/2;
      box(side,0xffd58d,0,.181,.347,.601,.196,.026);
      for(let j=-2;j<=2;j++)box(side,bark,j*.107,.188,.362,.025,.221,.022);
      for(const s of [-1,1]){
        box(side,brick,s*.349,.149,.358,.066,.33,.062);
        box(side,0x344f70,.436*s,.391,.536,.273,.083,.102).rotation.z=s*.265;
      }
    }
    box(g,0x354260,0,.37,0,1.04,.091,1.016);
    turned(g,0x4e7990,[[.754,0],[.732,.062],[.37,.19],[0,.227]],0,.377,0,4).rotation.y=PI/4;
  }
  tube(p,ink,.084,.032,1.433,.304);
  dot(p,lamp,0,1.724,0,.056);
}
function gate(p){
  for(const s of [-1,1]){
    box(p,brick,.373*s,.393,0,.127,.861,.135).rotation.z=s*.06;
    box(p,ink,.394*s,.054,0,.145,.176,.167);
    box(p,ink,.588*s,.945,0,.249,.084,.186).rotation.z=s*.16;
  }
  box(p,brick,0,.658,0,1.067,.092,.106);
  box(p,brick,0,.831,0,1.253,.098,.155);
  box(p,ink,0,.908,0,1.302,.092,.183);
  box(p,lamp,0,.754,.075,.147,.16,.04);
}
function observatory(p){
  tube(p,slate,.546,.527,-.06,.176);
  tube(p,chalk,.453,.453,.08,.395);
  for(let i=0;i<8;i++){
    const angle=i*PI/4;
    dot(p,0x467497,.437*sin(angle),.296,.437*cos(angle),.09,.116,.088);
  }
  tube(p,ink,.504,.511,.434,.117);
  dot(p,0x5b93c7,0,.535,0,.461,.471,.459);
  const scope=group(p,0,.526,0);scope.rotation.set(.852,0,-.505);
  tube(scope,ink,.142,.139,.35,.436);
  tube(scope,0xe2e0e5,.156,.15,.46,.224);
  tube(scope,0xffac37,.171,.169,.72,.117);
  tube(scope,0x202643,.129,.136,.83,.036);
}
function pine(p,leaf,ice){
  tube(p,bark,.08,.05,-.072,.698);
  for(let i=0;i<3;i++){
    const g=group(p,0,.187+i*.245,0);
    g.scale.setScalar(1.02-i*.178);
    const needles=[[.005,0],[.32,0],[.396,.056],[.382,.137],[.078,.708],[0,.737]];
    turned(g,leaf,needles,0,0,0,10);
    if(ice)turned(g,snow,[[0,0],[.307,.023],[.327,.071],[.283,.159],[.053,.57],[0,.585]],0,.173,0,10);
  }
}
function canopy(p,leaf,blossom){
  tube(p,bark,.089,.047,-.068,.781);
  const g=group(p,0,.733,0);
  for(const s of [-1,1]){
    pin(p,bark,[0,.328,0],[.34*s,.674,0],.045);
    dot(g,leaf,.268*s,-.04,.036,.249,.239,.267);
  }
  dot(g,leaf,-.066,.155,-.054,.363,.333,.36);
  dot(g,leaf,.073,.047,.157,.305,.258,.248);
  if(!blossom)return;
  for(let i=0;i<7;i++){
    const a=i*2.4;
    dot(g,i%3===0?0xffe3df:0xffbfc6,.296*cos(a),.224+.08*sin(2*a),.271*sin(a),.089,.082,.095);
  }
}
function mountain(p,rock){
  const profile=[[0,-.221],[.773,-.178],[.818,-.025],[.668,.323],[.391,.819],[.379,.842],[.238,1.151],[.091,1.341],[0,1.35]];
  const mesh=turned(p,0xffffff,profile,0,0,0,24);
  const geo=mesh.geometry,attr=geo.attributes.position;
  const color=new Float32Array(attr.count*3);
  for(let i=0;i<attr.count;i++){
    const j=i%profile.length,a=TAU*Math.floor(i/profile.length)/24;
    const wave=.115*cos(6*a+.3)+(j%2?.004:0);
    const ratio=1+.069*sin(5*a+1)+.038*cos(a*3)+(j===4||j===5?-wave:0);
    const y=attr.getY(i)+(j===4||j===5?wave*.903:0);
    attr.setXYZ(i,attr.getX(i)*ratio+.128*y,y,attr.getZ(i)*ratio);
    rgb(j<5?rock:snow).toArray(color,3*i);
  }
  geo.computeVertexNormals();geo.setAttribute('paint',new T.BufferAttribute(color,3));
}
function crystals(p){
  for(const [x,h,tilt,col] of [[-.289,.759,.246,0x69e4ff],[.24,.91,-.32,0x869bff],[0,1.37,.079,0x9bf2ff]]){
    const g=group(p,x,0,0);g.rotation.z=tilt;
    turned(g,col,[[0,-.09],[.195,0],[.158,h*.83],[0,h]],0,0,0,6);
  }
}
function boat(p){
  dot(p,bark,0,.057,0,.53,.141,.203);
  dot(p,orange,0,.111,0,.491,.081,.176);
  box(p,ink,0,.55,0,.045,.85,.05);
  for(const s of [-1,1]){
    const h=s===1?.725:.512;
    for(let j=0;j<7;j++){
      const w=(1-j/7)*.37;
      box(p,s===1?snow:brick,s*(.046+.47*w),.259+j*h/7,0,w,h*.165,.068);
    }
  }
  box(p,brick,.091,.954,0,.18,.093,.056);
}
function flecks(p){
  for(let i=0;i<3;i++)dot(p,i===2?0xffffdc:0xa6fff1,(i-1)*.42,.006,i===1?.062:-.026,.181,.031,.066);
}
function fence(p){
  for(let i=-2;i<=2;i++)box(p,0xffdd98,i*.236,.185,0,.094,.425,.077);
  for(let i=0;i<2;i++)box(p,bark,0,.1+.163*i,0,1.1,.068,.055);
}
function bush(p,k){
  const rng=random(43);
  for(let i=0;i<6;i++){
    const a=i*TAU/6;
    dot(p,k,.22*cos(a),.08+rng()*.111,.188*sin(a),.199,.182,.162);
  }
  for(let i=0;i<4;i++)dot(p,i%2?chalk:0xff9b21,.214*cos(i*1.5),.312,.169*sin(i*1.5),.079);
}
function cloud(p){
  for(const [x,y,z,r] of [[-.409,0,0,.229],[-.154,.115,-.01,.328],[.19,.049,0,.258],[.44,0,0,.175],[.067,-.014,.122,.231]]){
    dot(p,snow,x,y,z,r,r*.914,r);
  }
}
function stones(p){
  dot(p,0x9387a0,-.08,.118,0,.371,.333,.333);
  dot(p,0xc9b1b4,.272,.071,.125,.222,.254,.191);
  dot(p,0xf6d3b2,.171,.036,-.269,.171,.137,.195);
}
const library={cottage,beacon,mill,blades,pagoda,gate,observatory,canopy,
  pine,icePine:(p,c)=>pine(p,c,true),sakura:(p,c)=>canopy(p,c,true),
  mountain,crystals,boat,cloud,fence,bush,flecks,stones};
export function miniature(type,color){
  const id=type+'-'+color;
  if(!forms.has(id)){
    const g=group();library[type](g,color);
    forms.set(id,bake(g));
  }
  return forms.get(id);
}

export {bake,box,dot,pin,tube,turned};
