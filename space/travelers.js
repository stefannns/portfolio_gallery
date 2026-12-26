import {pilot} from './pilots.js';
import {assemble,oval,metal,light} from './toy.js';
import {TAU,group,ball,ring,glass,solid,clay,sculpt,smooth,clamp,V,random} from './clay.js';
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
    const i=letters.length;
    obj.position.set(cursor+obj.advance*.5,obj.centerY-.5+.016*sin(i*5),.035*sin(i*2.7+.23));
    obj.rotation.set(.05*sin(.93+i),-.133*cos(i*2.5+.67),.062*sin(i*1.73+.3));
    letters.push({obj,home:obj.position.clone(),rest:obj.quaternion.clone(),axis:V()});
    cursor+=obj.advance+.055;
  }
  const width=cursor-.055;
  for(const {obj,home} of letters){
    home.x-=width*.5;
    obj.position.copy(home);
  }
  title.rotation.x=-.05;
  const tilt=Math.tan(title.rotation.x);

  // Plan in letter units. Deflect the impulse along the viewport edge on
  // narrow screens, where the outermost letters have little sideways room.
  function scatter(x,y,radius,w,h,index){
    const size=title.scale.x;
    const rng=random(3871+index*4937);
    const side=w*.5/size-.84;
    const top=(h*.445-Math.min(87,h*.19))/size-.62;
    const bottom=(h*.555-Math.min(77,h*.17))/size-.62;
    const limit=(n,lo,hi)=>Math.min(hi,Math.max(lo,n));
    const bank=(n,lo,hi)=>{
      const edge=limit(n,lo,hi);
      return edge+(edge-n)*.4;
    };
    for(let i=0;i<letters.length;i++){
      const l=letters[i],{home}=l;
      const dx=title.position.x+home.x*size-x,dy=title.position.y+home.y*size-y;
      const distance=Math.hypot(dx,dy)/radius;
      const strength=1/(1+.39*distance);
      const turn=(i+index)%2?1:-1;
      const angle=Math.atan2(dy,dx)+turn*(.34+.64*rng());
      const range=(1.71+2.32*strength)*(.88+.28*rng());
      l.x=bank(home.x+cos(angle)*range,-side,side);
      const rise=Math.sqrt(Math.max(0,range*range-(l.x-home.x)**2));
      l.y=bank(home.y+(sin(angle)>0?rise:-rise),-bottom,top);
      // The front of the shock ring reaches the near letters first.
      l.delay=Math.min(.215,.018+.076*Math.max(0,distance-.73));
      l.recall=.72+.135*rng();
      l.bend=turn*(.36+.33*rng());
      l.depth=rng();
      l.axis.set(rng()-.5,rng()-.5,turn*(.34+.67*rng())).normalize();
      l.turns=.26+.55*rng();
    }
    // Keep adjacent glyphs from piling up at the limit of their travel.
    for(let pass=0;pass<5;pass++)for(let i=0;i<letters.length;i++){
      const a=letters[i];
      for(let j=0;j<i;j++){
        const b=letters[j],dx=a.x-b.x,dy=a.y-b.y;
        const gap=Math.hypot(dx,dy);
        if(gap>=1.33)continue;
        const push=(1.33-gap)*.53;
        const sx=gap?dx/gap*push:push,sy=gap?dy/gap*push:0;
        a.x=limit(a.x+sx,-side,side);b.x=limit(b.x-sx,-side,side);
        a.y=limit(a.y+sy,-bottom,top);b.y=limit(b.y-sy,-bottom,top);
      }
    }
  }

  let flying=false,screenWidth,screenHeight;
  return {title,width,update(blast,x,y,radius,w,h,index){
    const active=blast>0&&blast<1.75;
    if(!active&&!flying)return;
    if(active&&(!flying||w!==screenWidth||h!==screenHeight)){
      scatter(x,y,radius,w,h,index);
      screenWidth=w;screenHeight=h;
    }
    flying=active;
    // Sample the story clock directly so fast taps and dropped frames
    // never strand a letter. The last 120 ms give the clay a soft rebound.
    for(const l of letters){
      const {obj,home,rest}=l;
      obj.position.copy(home);obj.quaternion.copy(rest);obj.scale.setScalar(1);
      const t=blast-l.delay;
      if(!active||t<=0||t>=l.recall+.67)continue;
      const out=1-(1-clamp(t/.98))**2.53;
      const pull=smooth(l.recall,l.recall+.55,t);
      const bounce=.042*sin(Math.PI*smooth(l.recall+.46,l.recall+.67,t));
      const push=out*(1-pull)-bounce;
      const bend=l.bend*(out*(1-out)-pull*(1-pull));
      const dx=l.x-home.x,dy=l.y-home.y;
      const depth=push*(90+715*l.depth)/title.scale.x;
      const along=home.x+dx*push;
      const room=w*.5/title.scale.x-Math.abs(along);
      obj.position.x=along-dy*bend*smooth(.76,1.56,room);
      obj.position.y+=dy*push+dx*bend+tilt*depth;
      obj.position.z+=depth;
      obj.scale.setScalar(1+(.44*l.depth-.21)*push);
      const spin=l.turns*(.57*out+.43*clamp(t/1.4));
      const angle=TAU*(spin*(1-pull)+Math.round(l.turns)*pull-.24*bounce);
      obj.quaternion.setFromAxisAngle(l.axis,angle).multiply(rest);
    }
  }};
}
