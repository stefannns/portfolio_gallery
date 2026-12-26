import * as T from 'three';
import {TAU,group,ball,ring,random,model,V} from './clay.js';
import {bake,box,turned,dot,pin,tube} from './miniatures.js';
const {sin,cos,PI}=Math;
const cream=0xffedd6,sugar=0xfff7df,leaf=0x7fba28,rose=0xff4575,berry=0xf12036;
const forms=new Map();
// Cache geometry for all instances of a given miniature, including the
// ones on a piece of crust that has just been knocked loose.
export function ornament(draw,color){
  let cache=forms.get(draw);
  if(!cache){cache=new Map();forms.set(draw,cache)}
  if(!cache.has(color)){
    const g=group();
    draw(g,color);
    cache.set(color,bake(g,false));
  }
  return cache.get(color);
}
function radial(p,n,fn,phase=0){
  for(let i=0;i<n;i++){
    const g=group(p);
    g.rotation.y=TAU*i/n+phase;
    fn(g,i);
  }
}
function curve(p,c,pts,r,n=14){
  return model(p,new T.TubeGeometry(new T.CatmullRomCurve3(pts.map(x=>V(...x))),n,r,7,false),c);
}
function pip(p,c){dot(p,c,0,.088,0,.42,.302,.42)}
function petals(p,c){
  radial(p,6,g=>{
    dot(g,0x63902b,0,.1,.3,.14,.08,.33).rotation.x=-.28;
    dot(g,c,0,.206,.221,.156,.108,.25).rotation.x=-.17;
  });
  dot(p,0xffb421,0,.281,0,.179,.119,.17);
}
function strawberry(p){
  const profile=[[0,-.041],[.24,-.048],[.366,.032],[.398,.18],[.361,.386],[.289,.561],[.184,.665],[0,.713]];
  turned(p,berry,profile,0,0,0,24);
  for(const [n,h,r] of [[12,.13,.391],[11,.279,.38],[9,.424,.341],[7,.563,.282]]){
    radial(p,n,g=>{dot(g,0xffc955,0,h,r,.021,.042,.018).rotation.x=-h*.86},h*2.4);
  }
  radial(p,7,(g,i)=>{
    dot(g,i%2?leaf:0x539633,0,.68,.144,.09,.058,.211).rotation.x=.247;
  });
  dot(p,0x759820,0,.73,0,.043,.093,.047).rotation.z=-.313;
}
function meringue(p){
  const profile=[[0,-.034],[.386,0],[.43,.089],[.401,.183],[.318,.324],[.211,.428],[.109,.54],[.047,.664],[0,.688]];
  const g=turned(p,cream,profile,0,0,0,44).geometry;
  const pos=g.attributes.position;
  for(let i=0;i<pos.count;i++){
    const h=pos.getY(i),a=Math.floor(i/profile.length)*TAU/44;
    const k=1+.153*cos(7*a-7*h);
    pos.setXYZ(i,pos.getX(i)*k+.22*h*h,h,pos.getZ(i)*k);
  }
  g.computeVertexNormals();
  dot(p,rose,.122,.69,0,.087);
}
function lolly(p){
  tube(p,cream,.033,.033,-.029,.762);
  const top=group(p,0,.991,0);
  ball(top,rose,0,0,0,.417,.417,.118,26);
  const path=Array.from({length:62},(_,i)=>{
    const a=i*TAU/25,r=.02+.376*i/61;
    return [r*sin(a),r*cos(a),.115-.04*(i/61)**2];
  });
  curve(top,0xffdec6,path,.044,72);
  dot(p,rose,0,.512,0,.073);
  for(const s of [-1,1])dot(p,rose,.102*s,.5,.033,.095,.084,.043).rotation.z=s*.189;
}
function straw(p){
  tube(p,cream,.108,.108,-.065,1.21);
  const path=Array.from({length:57},(_,i)=>{
    const a=i*.42;
    return [.097*cos(a),.021+i*.019,.097*sin(a)];
  });
  curve(p,0xae5531,path,.046,78);
  dot(p,0x713928,0,1.151,0,.083,.011,.083);
}
function sugarDust(p,c){dot(p,c,0,.066,0,.428,.192,.178)}
function garland(p){
  curve(p,sugar,[[-.5,.078,-.051],[-.31,.043,.153],[0,.025,.263],[.31,.043,.153],[.5,.078,-.051]],.048);
  dot(p,rose,.49,.062,-.032,.086);
}
export function cake(place,rng){
  place(strawberry,-.21,1.302,.51,{delay:1.193,tilt:.123,shade:.72});
  place(strawberry,.666,.893,.342,{delay:1.471,roll:-.132});
  place(strawberry,-.678,.801,.311,{delay:1.54});
  place(strawberry,-2.014,1.12,.375,{roll:.209});
  for(const [a,b,s,spin] of [[-1.57,1.022,.436,1.43],[1.543,.894,.248,-1.526]]){
    place(lolly,a,b,s,{spin,tilt:-.128,delay:1.506});
  }
  place(straw,1.58,1.36,.42,{roll:-.17});
  for(let i=0;i<12;i++){
    const a=i*TAU/12;
    place(meringue,a,.696+.046*cos(i*6.51),.21+rng()*.071,{spin:rng()*6.28});
    place(strawberry,a+.2,.029,.251,{height:-.088,spin:-a});
    place(meringue,a-.064,.044,.224,{height:-.052,spin:-a});
    place(garland,a,-.411,.484,{shade:.09});
    place(petals,a+.258,-.423,.159,{color:i%2?0xff9fb5:sugar,shade:.31});
  }
  const candy=[0xff3f62,0xffc816,0x84e6da,0xfff9c9,0xb56aff];
  for(let i=0;i<95;i++){
    place(sugarDust,TAU*rng(),.58+rng()*.499,.083+rng()*.056,{color:candy[i%5],spin:rng()*TAU,height:.011,shade:.28});
  }
  for(let j=0;j<44;j++)place(pip,j*2.4,-.677-.72*rng(),.092,{color:candy[j%5],shade:.26});
}

function volcano(p){
  const profile=[[0,-.201],[1.06,-.195],[.977,-.023],[.706,.21],[.572,.392],[.418,.79],[.377,.882],[.303,.871],[.265,.79]];
  const geo=turned(p,0x483645,profile,0,0,0,46).geometry;
  const pos=geo.attributes.position;
  for(let i=0;i<pos.count;i++){
    const a=Math.floor(i/profile.length)*TAU/46;
    const factor=1+.037*cos(9*a)+.057*sin(13*a);
    pos.setXYZ(i,pos.getX(i)*factor,pos.getY(i)+.027*sin(8*a),pos.getZ(i)*factor);
  }
  geo.computeVertexNormals();
  ball(p,0xffc519,0,.82,0,.343,.049,.342,28);
  ring(p,0xff6020,.334,.038,0,.859,0).rotation.x=PI*.5;
  radial(p,5,(g,i)=>{
    const pts=[[0,.865,.266],[0,.873,.4],[.071,.624,.496],[.004,.345,.619],[.036,.143,.806],[0,-.18,1.052]];
    curve(g,0xff4816,pts.slice(0,i%2?4:6),.047);
    curve(g,0xffb72c,pts.slice(0,i%2?4:6).map(([x,y,z])=>[x,y+.013,z+.031]),.018);
  },-.17);
}
function fountain(p){
  radial(p,6,(g,i)=>{
    const h=.284+.097*(i%3);
    curve(g,i%2?0xff5800:0xffb61b,[[0,0,.047],[0,h*.71,.135],[0,h,.264],[0,h-.04,.345]],.035);
    dot(g,0xff8f10,0,h+.142,.39,.046,.075,.049).rotation.x=.56;
  });
  dot(p,0xffef5c,0,.193,0,.084,.293,.085);
}
function columns(p,color){
  const rng=random(16);
  for(let i=0;i<6;i++){
    const h=.3+rng()*.79,x=.29*sin(i*2.39),z=.312*cos(i*2.39);
    turned(p,color,[[0,-.136],[.167,-.116],[.168,h-.066],[.13,h],[0,h]],x,0,z,6);
  }
}
function geode(p,color){
  for(const [x,h,s] of [[-.25,.639,.447],[.258,.776,-.309],[0,1.12,.039]]){
    const g=group(p,x);g.rotation.z=s;
    turned(g,color,[[0,-.029],[.152,0],[.158,h*.759],[0,h]],0,0,0,6);
    pin(g,0xffed79,[0,.014,.134],[0,h*.78,.13],.021);
  }
}
function cinder(p){
  dot(p,0x514761,0,.068,0,.377,.32,.368);
  dot(p,0x655471,-.128,.19,.057,.25,.31,.295);
  dot(p,0x7d6275,.228,.021,.185,.283,.223,.256);
}
export function volcanic(place,rng){
  for(const [a,b,r] of [[-.442,1.073,.449],[.781,.899,.323],[-2.3,.621,.354]]){
    place(volcano,a,b,r,{delay:1.06,height:-.025,shade:1});
    place(fountain,a,b,r,{delay:1.47,height:.791*r,shade:0,action:'fountain'});
  }
  for(let j=0;j<7;j++){
    place(cinder,-.442,1.073,.165+.034*j,{height:.511,shade:0,delay:1.504+j*.053,action:'smoke'});
  }
  for(const [a,b,r] of [[.69,.179,.212],[-1.038,.331,.21],[-.844,-.592,.147],[1.974,-.115,.183],[-2.273,.206,.233]]){
    place(geode,a,b,1.17*r,{color:0xffaa19,height:-.026,tilt:-.512,spin:-a*.463});
  }
  for(let i=0;i<23;i++){
    const a=i*2.4,b=Math.asin(rng()*1.59-.947);
    if(Math.abs(sin(a))<.44&&cos(a)>0)continue;
    place(columns,a,b,rng()*.174+.096,{color:i%2?0x373046:0x433852,spin:rng()*TAU,height:-.044});
  }
  for(let j=0;j<44;j++)place(pip,j*2.392,Math.asin(2*rng()-1),rng()*.13+.047,{color:0x43364b,spin:rng()*TAU});
}


function mushroom(p,color){
  turned(p,0xffdebe,[[0,-.024],[.212,-.067],[.206,.051],[.131,.297],[.129,.486],[.177,.634],[0,.64]],0,0,0,19);
  const cap=group(p,0,.536,0);cap.rotation.z=.094;
  turned(cap,cream,[[0,-.066],[.313,-.021],[.519,.033],[.52,.088],[0,.125]],0,0,0,30);
  radial(cap,18,g=>pin(g,0xe7ba93,[0,-.034,.167],[0,.036,.491],.016));
  turned(cap,color,[[0,.045],[.529,.021],[.546,.084],[.508,.184],[.39,.321],[.243,.415],[0,.452]],0,0,0,32);
  for(const [r,h,n] of [[.448,.253,8],[.274,.391,6],[0,.454,1]]){
    radial(cap,n,(g,i)=>{
      const width=.071+.022*sin(i*19.34+r*95);
      dot(g,sugar,0,h,r,width,.033,width).rotation.x=r*2;
    },h*5);
  }
}
function fronds(p,color){
  radial(p,8,(g,i)=>{
    const spread=.15+.113*(i%3);
    dot(g,color,0,.27,spread,.129,.416,.089).rotation.x=.481+.19*(i%4);
    dot(g,0xb3ee89,0,.268,spread+.034,.025,.356,.071).rotation.x=.481+.19*(i%4);
  });
}
function lampCaps(p,col){
  for(const [x,h,s] of [[0,.711,.242],[-.263,.424,.169],[.257,.32,.163]]){
    const cap=group(p,x);
    cap.rotation.z=-x*.807;
    pin(cap,0x98f4ff,[0,0,0],[0,h,0],.041);
    dot(cap,col,0,h,0,s,s*.939,s);
    dot(cap,0xddfffb,0,h-.061,.022,s*.924,.059,s);
  }
}
function willow(p){
  curve(p,0x673157,[[0,-.095,0],[.072,.331,0],[.431,.601,.053],[.372,.91,0],[.194,1.137,0]],.101);
  for(const [x,y,z] of [[.144,1.128,.003],[.671,1.016,.003],[.094,.869,.197]]){
    curve(p,0x703355,[[.283,.52,.032],[x,.70,z],[x,y,z]],.044);
    const canopy=group(p,x,y,z);
    dot(canopy,0x873ea7,0,0,0,.332,.182,.32);
    radial(canopy,9,(g,i)=>{
      dot(g,i%2?0xc673e4:0xab54d4,0,.089,.149,.097,.091,.239).rotation.x=.217;
      dot(g,0x9846ce,0,-.033,.273,.096,.178,.117).rotation.x=-.079;
    });
  }
}
function spore(p){
  curve(p,0x56b5b7,[[0,0,0],[0,.522,0],[.216,.82,0]],.028);
  dot(p,0x56fff9,.217,.817,0,.124,.15,.121);
}
export function nightGarden(place,rng){
  for(const [a,b,s] of [[-1.255,.918,.507],[-.664,1.144,.339],[-1.362,.31,.252],[-.865,.333,.178],
                         [.533,-.469,.26],[.909,-.534,.186],[1.308,.403,.223],[2.251,1.092,.334],[-2.31,-.732,.248]]){
    place(mushroom,a,b,s,{color:berry,delay:1.074+.49*rng(),roll:rng()*.272-.141,tilt:-.212});
  }
  place(willow,.731,1.087,.444,{spin:-.16,delay:1.274,shade:1,tilt:-.208});
  for(const [a,b,r] of [[.095,.232,.178],[-.336,.362,.223],[.611,.278,.177],[-.951,-.376,.251],[.784,.795,.16],[1.164,.119,.209],[-.53,-.927,.238]]){
    place(lampCaps,a,b,r,{color:0x57ffff,action:'breathe',tilt:-.28});
  }
  for(const [a,b] of [[.539,-.146],[-.341,-.294],[.02,.703],[-.612,.521],[1.218,.109],[-.09,-.691]]){
    place(fronds,a,b,.234,{color:0x28bda9,spin:rng()*TAU});
    place(lampCaps,a+.116,b+.048,.195,{color:0x88d2ff,action:'breathe',tilt:-.546});
    place(fronds,a-.1,b+.091,.155,{color:0xab82df});
  }
  for(let i=0;i<112;i++){
    const b=Math.asin(rng()*2-1),a=i*2.4;
    const c=i%4===0?0xba59d3:i%4===1?0x558ccc:0x23b79b;
    place(fronds,a,b,.071+.149*rng(),{color:c,spin:rng()*TAU});
    if(i%3===1)place(spore,a+.112,b+.101,.088+.126*rng(),{action:'breathe',shade:0});
    if(i%6===1)place(mushroom,a-.124,b,.128,{color:0xaa61eb});
  }
}

function steps(p){
  const stone=0xf9b355;
  for(let i=0;i<6;i++){
    const half=.762-i*.083;
    box(p,i%2?stone:0xf3a54a,0,.057+i*.152,0,2*half,.187,2*half);
    for(const s of [-1,1]){
      box(p,0xcb6e31,s*(half-.165),.071+i*.152,half,.101,.091,.02);
      box(p,0xffca77,s*(half-.165),.079+i*.152,half+.011,.057,.052,.02);
    }
  }
  box(p,0xffc676,0,.979,0,.62,.252,.602);
  box(p,0x5a3032,0,.95,.304,.203,.273,.044);
  box(p,stone,0,1.128,0,.684,.1,.692);
  for(let j=0;j<12;j++)box(p,0xffbe57,0,.067*j,.962-.054*j,.354,.087,.143);
  for(const x of [-.212,.212])box(p,stone,x,.394,.66,.082,1.196,.106).rotation.x=-.704;
}
function palm(p){
  for(let j=0;j<7;j++){
    const log=group(p,.38*(1-cos(j*.215)),j*.148,0);
    log.rotation.z=-.576*sin(.214*j);
    tube(log,j%2?0xc57531:0xab5527,.126-.007*j,.109-.007*j,-.049,.194);
  }
  const leaves=group(p,.297,1.001,0);
  radial(leaves,9,(g,i)=>{
    g.rotation.x=i%2?.219:-.21;
    const frond=ball(g,i%3===1?0x519a31:0x82b82a,0,.027,.31,.157,.073,.477,14);
    const geo=frond.geometry=frond.geometry.clone(),pos=geo.attributes.position;
    for(let j=0;j<pos.count;j++){
      const z=pos.getZ(j);
      pos.setY(j,pos.getY(j)+1.769-3.027*(z+.142)**2);
    }
    geo.computeVertexNormals();
  });
  for(let i=0;i<3;i++)dot(leaves,0xaa5025,(i-1)*.16,-.048+.099*(i%2),.153,.106);
}
function cactus(p){
  const cactus=0x659f1d;
  ball(p,cactus,0,.394,0,.128,.548,.129,16);
  for(const s of [-1,1]){
    const branch=group(p,0,s===1?.131:0);
    curve(branch,cactus,[[0,.274,0],[s*.241,.379,0],[s*.272,.666,0]],.076);
    dot(branch,cactus,s*.272,.666,0,.076);
    for(let j=0;j<4;j++)dot(p,0xcfe97f,s*.072,.188+j*.188,.104,.017);
  }
  radial(p,5,g=>dot(g,0xff477c,0,.932,.044,.045,.026,.055));
}
function mesa(p){
  for(const [x,r,h] of [[-.209,.198,.671],[.069,.146,.948],[.261,.149,.511]]){
    tube(p,0xc34f28,r,r*.56,-.06,h,x);
    const cap=group(p,x,h-.066,0);
    cap.rotation.z=.123;
    tube(cap,0xea7941,r*.86,r*.85,0,.115);
  }
}
export function oasis(place,rng){
  place(steps,-.447,1.165,.421,{spin:.243,tilt:-.166,delay:1.158,height:-.107});
  place(steps,.971,.793,.313,{spin:-.624,tilt:-.233,delay:1.379,height:-.042});
  place(palm,-.68,.367,.412,{spin:.458,tilt:-.346,shade:.713});
  place(palm,.386,.359,.308,{spin:-.751,tilt:-.37});
  place(palm,-1.664,-.852,.25,{spin:.873});
  for(let j=0;j<18;j++){
    const a=j*TAU/18,b=.107+.348*sin(a);
    const x=-.089+.454*cos(a);
    const lng=Math.asin(x/Math.sqrt(1-b*b));
    place(pip,lng,b,.133+.066*rng(),{color:0xc57a53});
    if(j%3===0)place(fronds,lng+.082,b,.146,{color:0x739634});
  }
  for(const [a,b,r] of [[-.94,-.485,.242],[.741,.089,.234],[1.02,.349,.152],[-.986,.401,.223],[-1.125,-.654,.168],[.115,-.96,.189]]){
    place(cactus,a,b,r*1.11,{tilt:-.462,spin:-a*.411});
  }
  for(const [a,b,r] of [[-1.373,.591,.338],[1.191,-.273,.298],[.95,-.384,.225],[-.451,-.739,.191],[-2.56,.028,.39]]){
    place(mesa,a,b,r,{height:-.084,spin:-a*.344,tilt:-.328});
  }
  for(let i=0;i<36;i++){
    const a=i*2.399,b=-.323-rng()*.807;
    place(pip,a,b,.038+.086*rng(),{color:i%3?0xffbf63:0xb35535});
    if(i%4===0)place(fronds,a+.107,b,.139,{color:0x518f43});
  }
  for(let j=0;j<38;j++){
    const a=j*2.399,b=Math.asin(rng()*2-1);
    if(cos(a)>.735&&Math.abs(b)<.703)continue;
    place(j%4?pip:fronds,a,b,.075+rng()*.14,{color:j%4?0xc97244:0x4e9e28});
  }
}
