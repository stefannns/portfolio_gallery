import {V,smooth} from './clay.js';
import {cake,volcanic,nightGarden,oasis} from './landmarks.js';

const {cos,sin,exp,abs,max,sqrt,atan2}=Math;
export const seeds=[
  {label:'a strawberry shortcake planet',chips:[0xff3977,0xffc4df,0xfff1c3,0xf2a343,0xeb2441],tilt:.17,roll:-.066,decorate:cake},
  {label:'a volcanic planet',chips:[0xff3e16,0xff9d2f,0xffdc1e,0x463849,0x79617b],tilt:.156,roll:-.131,decorate:volcanic},
  {label:'a glowing mushroom planet',chips:[0x13ecdf,0xff435a,0xe8e1ff,0x6640bf,0x17749f],tilt:.189,roll:.059,decorate:nightGarden},
  {label:'a desert oasis planet',chips:[0xffb443,0xd46436,0x83c84a,0x37dbcd,0xffff94],tilt:.214,roll:.036,decorate:oasis}
];

function icing(p,s){
  const a=atan2(p.x,p.z),y=p.y+.015*sin(a*5);
  const drip=.557+.062*sin(11*a)+.067*cos(15*a)+.037*sin(7*a);
  const d=p.y-drip;
  s.set(d,y,0);
  return 1+.053*smooth(-.073,.021,d)+.017*smooth(-.228,-.172,d)
        -.035*exp(-61*y*y)+.024*exp(-177*(abs(y)-.138)**2)
        +.025*exp(-160*(d+.113)**2)+.006*sin(39*p.x)*cos(32*p.y+6*p.z);
}
const sites=Array.from({length:59},(_,i)=>{
  const angle=2.399963*i,y=2*(i+.5)/59-1,rad=sqrt(1-y*y);
  return V(cos(angle)*rad,y,sin(angle)*rad);
});
function basalt(p,s){
  const {x,y,z}=p;
  const u=x+.061*cos(9*y+5*z)+.012*sin(23*z-15*y);
  const v=y+.065*sin(10*z+3*x)+.013*sin(22*x-28*z);
  const w=z+.066*cos(11*x+4*y)+.012*cos(16*x-22*y);
  let first=-2,second=-2,near;
  for(let i=0;i<sites.length;i++){
    const q=sites[i],d=q.x*u+q.y*v+q.z*w;
    if(d>first){second=first;first=d;near=i}
    else if(d>second)second=d;
  }
  const depth=(first-second)*2.83;
  const grain=sin(29*x+7*z)*cos(31*z-9*y)+.58*cos(x*48+y*62);
  s.set(depth,grain,0);
  return .97+.0062*grain+(.091+.024*sin(near*11.48))*smooth(.008,.084,depth);
}
function moss(p,s){
  const {x,y,z}=p;
  const ridges=sin(y*10+3.8*x+1.38*sin(x*4+z*4)+z);
  const spores=sin(12*x+5*y)*cos(5*y+z*8)+.29*sin(27*y+4*x)*sin(17*z-y*14);
  s.set(ridges,spores,0);
  return 1+.039*spores+.054*exp(-ridges*ridges*8)+.009*cos(15*x-22*z);
}
function dunes(p,s){
  const {x,y,z}=p;
  const pool=sqrt((x+.09)**2+.33*(z-.98)**2+1.65*(y-.109)**2)-.46+.019*cos(y*24+x*9);
  const dunes=sin(y*18+z*6+2.31*sin(3*x+2*z)+.17*sin(15*x-5*z));
  s.set(pool,dunes,0);
  return .963+.048*smooth(.0,.068,pool)+( .046*dunes+.018*sin(x*8-z*4))*smooth(.057,.193,pool);
}
export function environment(index){
  const relief=[icing,basalt,moss,dunes][index];
  const shadows=[],temp=V();
  function shadow(p,r,strength){
    const loc=p.clone();loc.x+=.184*r;loc.y-=.104*r;
    shadows.push({p:loc.normalize(),inv:1/(r*r),strength});
  }
  function surface(p,paint){
    const r=relief(p,paint||temp);
    if(paint){
      for(const s of shadows){
        const d=p.distanceToSquared(s.p)*s.inv;
        if(d<1)paint.z=max(paint.z,(1-d)**2*s.strength);
      }
    }
    return r;
  }
  return {surface,shadow};
}
