import {pilot} from './pilots.js';
import {assemble,oval,metal,light} from './toy.js';
import {TAU,group,ball,ring,glass,solid,clay,sculpt,smooth} from './clay.js';
import {turned} from './miniatures.js';

const up=Math.PI/2,{sin,cos}=Math;
const brass=0xde9132,cream=0xffdfbc;

// The cream inlay and its gold panels are concentric, bevelled shells.
function trim(g,profile,count){
  turned(g,clay(cream,-1),profile,0,0,0,80);
  // Use short slices of a surface of revolution to follow the rolled lip.
  const wedge=turned(g,clay(brass,metal),profile.map(([r,y])=>[r+.004,y]),0,0,0,6);
  const {position,normal}=wedge.geometry.attributes;
  for(let i=0;i<position.count;i++){
    const a=(Math.floor(i/profile.length)/6-.5)*.371*TAU/count;
    const r=profile[i%profile.length][0]+.004;
    const nr=Math.hypot(normal.getX(i),normal.getZ(i));
    position.setXYZ(i,r*sin(a),position.getY(i),r*cos(a));
    normal.setXYZ(i,nr*sin(a),normal.getY(i),nr*cos(a));
  }
  wedge.rotation.y=.057;
  for(let n=1;n<count;n++)g.add(wedge.clone().rotateY(n*TAU/count));
}

function dome(parent){
  const profile=[[.668,.365],[.7,.405],[.704,.454]];
  for(let i=0;i<=32;i++){
    const a=up*i/32;
    profile.push([.704*cos(a),.616+.794*sin(a)]);
  }
  turned(parent,glass(),profile,0,0,0,80);
}

export function saucer(parent,paint,animal){
  const ship=group(parent);
  assemble(ship,g=>{
    turned(g,0xf6d3af,[[0,-.411],[.232,-.398],[.47,-.354],[.648,-.306],[.79,-.247],
      [.885,-.192],[.97,-.132],[.982,-.086],[0,-.086]],0,0,0,64);
    turned(g,paint,[[0,-.096],[.982,-.094],[.997,-.072],[1,-.046],[.991,.006],[.966,.067],
      [.926,.13],[.875,.189],[.82,.236],[.748,.285],[.673,.316],[0,.316]],0,0,0,64);
    trim(g,[[.957,-.137],[.983,-.136],[.993,-.126],[1.001,-.08],[.998,-.066],[.986,-.058]],17);
    trim(g,[[.73,.273],[.757,.28],[.76,.302],[.734,.376],[.72,.39],[.699,.395],[.678,.391],[.664,.38],[.663,.314]],14);
    for(let j=0;j<3;j++){
      const a=j*TAU/3,foot=group(g,.579*sin(a),-.32,.579*cos(a));
      foot.rotation.set(-.36,a,0,'YXZ');
      turned(foot,cream,[[.112,-.157],[.132,-.116],[.149,-.016],[.138,.053],[0,.078]],0,0,0,24);
      turned(foot,clay(brass,metal),[[0,-.211],[.057,-.201],[.091,-.18],[.116,-.15],[.124,-.132]],0,0,0,24);
    }
    for(let j=-1;j<=1;j++){
      const a=j*TAU/8+.035,port=group(g,.937*sin(a),.099,.937*cos(a));
      port.rotation.set(-.528,a,0,'YXZ');
      ring(port,clay(0x985022,metal),.122,.031);
      ring(port,clay(brass,metal),.12,.026,0,0,.016);
      ring(port,clay(0xffc355,metal),.12,.009,0,0,.035);
      oval(port,0xffcd62,[0,0,.017],[.112,.112,.037],light,22);
      oval(port,0xffec9e,[0,0,.022],[.101,.101,.045],light,22);
      oval(port,0xfffbd6,[0,.002,.032],[.082,.082,.041],light,18);
    }
  });
  const emitter=ball(ship,solid(0x92e9ff),0,-.4,0,.3,.054,.3);
  const projector=group(ship,.892,.214,.19);
  ball(projector,brass,0,-.011,0,.149,.134,.131);
  ball(projector,paint,.04,.026,.035,.136,.142,.142);
  ball(projector,solid(0xffebb6),.077,.076,.132,.09,.093,.083);
  projector.visible=false;
  const animate=pilot(ship,animal);
  dome(ship);
  return {ship,projector,update(t,energy,facing,bank){
    animate(t,energy,facing,bank);
    emitter.visible=energy>.01;
    emitter.scale.set(.229+energy*.066,.042+energy*.116,.229+energy*.066);
  }};
}

export const crew=[
  [0xce343d,'capybara'],
  [0x238b9c,'tabby'],
  [0xa568cb,'dachshund']
];


export function nameplate(parent,text='Stefan Sun'){
  const title=group(parent),letters=[];
  let cursor=0;
  for(const char of text){
    if(char===' '){cursor+=.275;continue}
    const obj=sculpt(title,char,0xfff4dc);
    obj.position.x=cursor+obj.advance*.5;
    letters.push(obj);
    cursor+=obj.advance+.055;
  }
  const width=cursor-.055;
  for(const l of letters)l.home=l.position.x-width*.5;
  title.rotation.x=-.05;
  // Keep a fixed baseline until the shock front reaches a letter. Distance
  // governs both the time of arrival and the strength of the recoil.
  return {title,width,update(blast,x,y,radius){
    const size=title.scale.x;
    for(let i=0;i<letters.length;i++){
      const l=letters[i],baseline=l.centerY-.5+.016*sin(i*5);
      const dx=title.position.x+l.home*size-x;
      const dy=title.position.y+baseline*size-y;
      const d=Math.hypot(dx,dy);
      const age=blast-.038-Math.max(0,d/radius-.77)*.061;
      const power=age>0&&age<1.07?Math.exp(-4.29*age)*sin(age*12.32)*smooth(1.07,.8,age):0;
      const hit=power*(1-smooth(0,3.78,d/radius));
      const kick=hit*(.59+.17*cos(i*3.94)),falloff=Math.max(size*.38,d);
      const roll=hit*(.335*sin(i*1.74)+.221*dx/falloff);
      l.rotation.set(.05*sin(.93+i)+.57*hit,-.133*cos(i*2.5+.67),.062*sin(i*1.73+.3)+roll);
      l.position.set(l.home+dx/falloff*kick,baseline+(dy/falloff+.168*sin(2.21*i))*kick,.035*sin(i*2.7+.23)-.346*hit);
    }
  }};
}
