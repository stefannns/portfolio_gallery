import {TAU,group,cord,clay,ring,rgb,mix,clamp,smooth} from './clay.js';
import {assemble,shape,surface,oval,enamel,light,metal,pigment} from './toy.js';
const {sin,cos,sqrt,abs,exp,pow,PI,max}=Math;
const sides=[-1,1];
const eyeColor=0x201318,ivory=0xffebce,blush=0xf79295,leather=0x6c3424;
const gold=0xf6ae3a,scarf=0xd73424,ginger=0xfe9229,chestnut=0x5b3028,tan=0xeb8c39;
const clampRoot=x=>sqrt(max(0,x));
const square=x=>x*x;
const softPower=(x,f)=>Math.sign(x)*pow(abs(x),f);
const dye=c=>rgb(c).toArray();

// A continuous cheek-to-chin surface. The white and tan bibs share the
// face geometry, including its curved marking under each eye.
function face(p,{w,h,d,taper,crown,bib,border,depth=0,flush}){
  const top=dye(crown),base=dye(bib||crown);
  function slice(y){
    const v=y/h;
    const r=pow(max(0,1-v*v),.46);
    return [w*r*(1-taper*v),d*r*(1-.09*v),depth*v*v*Number(v<0)];
  }
  surface(p,0xffffff,64,34,(u,v)=>{
    const a=(u-.5)*TAU;
    const divide=border?max(-h+.001,border(abs(sin(a)),cos(a))):0;
    const t=(v-.5)*PI;
    const y=divide+(h-Math.sign(t)*divide)*sin(t);
    const [rx,rz,bias]=slice(y);
    const x=sin(a)*rx,z=cos(a)*rz+bias;
    const cheek=flush&&z>0?flush(abs(x),y):0;
    const coat=v<.5?base:top;
    const shade=1-.173*smooth(-.12,-h,y);
    return [x,y,z,coat.map((k,i)=>mix(k,[1,.417,.3][i],cheek)*shade)];
  },true);
  return (x,y)=>{
    const [rx,rz,bias]=slice(y);
    return bias+rz*clampRoot(1-square(x/max(rx,.0001)));
  };
}

// Build both bead eyes around their own pivots. The highlights remain on
// the illuminated side of both beads throughout the blink.
function eyes(head,front,x,y,r,yaw){
  const parts=sides.map(s=>{
    const eye=group(head,s*x,y,front(x,y)-.002);
    eye.rotation.set(-.158,s*yaw,0,'YXZ');
    assemble(eye,p=>{
      oval(p,eyeColor,[0,0,0],[r,r*1.062,r*.746],enamel,22);
      oval(p,0xfff9ee,[-.158*r,.334*r,.682*r],[.246*r,.222*r,.092*r],light,12);
      oval(p,0xa293a0,[.3*r,.198*r,.69*r],[.084*r,.089*r,.068*r],light,10);
    });
    return eye;
  });
  return t=>{
    const v=t%4.2;
    for(const eye of parts)eye.scale.y=1-.943*smooth(0,.06,v)*smooth(.166,.081,v);
  };
}

// Open, tapered smiles lie flush with the face. The tongue rolls up from
// the floor of the mouth. upper and lower are in head coordinates.
function smile(p,front,width,upper,lower,tongue=true){
  const dark=dye(0x541215),pink=dye(0xf9696b);
  surface(p,0xffffff,32,16,(u,v)=>{
    const t=u*2-1,x=t*width;
    const y=mix(upper+(lower-upper)*pow(max(0,1-t*t),.697),upper+.032*t*t,v);
    const inside=clamp(1.08-.68*v);
    const lip=tongue?smooth(.971,.77,square(t/.928)+square((y-lower)/((width>.0875?.497:.688)*(upper-lower)))):0;
    return [x,y,front(x,y)+.003+.0026*(1-v),dark.map((c,i)=>mix(c*inside,pink[i]*(1-.49*v),lip))];
  },false,pigment);
}

function capybara(p,head){
  const cocoa=0x844531,honey=0xe5984b;
  const front=face(p,{w:.371,h:.277,d:.343,taper:.185,crown:honey,depth:.097,
    flush:(x,y)=>.89*exp(-1.5*(square((x-.286)/.051)+square((y+.013)/.034)))});
  smile(p,front,.088,-.092,-.215);
  // One arched muzzle, sculpted into two heavy jowls at the lower edge.
  // The nostrils are recessed directly in this surface.
  shape(p,cocoa,[0,-.004,.349],[.231,.176,.165],(x,y,z)=>{
    const a=abs(x);
    const crease=exp(-a*26)*smooth(.36,-.58,y);
    const split=exp(-a*7.5)*smooth(-.28,-1,y);
    const da=(a-.295)+(y-.373)*.29;
    const holes=z>.3?exp(-square(da/.105)-square((y-.373)/.139)):0;
    return [x*(1-.09*y),y+.35*split,z*(1-.16*crease)-.063*holes,1-.751*smooth(.116,.635,holes)];
  },92,56);
  for(const s of sides){
    const ear=group(p,s*.248,.226,.001);
    ear.rotation.set(-.27,s*.485,-s*.32,'YXZ');
    shape(ear,cocoa,[0,0,0],[.086,.091,.082],(x,y,z)=>{
      const well=smooth(.48,.956,z);
      return [x,y,z-.78*well,1-.39*well];
    });
    const x=s*.235,y=.151;
    oval(p,0xcf803b,[x,y,front(x,y)-.003],[.04,.012,.016]).rotation.set(-.54,s*.72,-s*.258,'YXZ');
  }
  const fruit=group(head,0,.255,0);
  assemble(fruit,g=>{
    shape(g,0xff9016,[0,.058,0],[.115,.081,.109],(x,y,z)=>[x,y-.085*smooth(.71,1,y),z],30,18);
    oval(g,0x729033,[0,.13,0],[.012,.029,.013]);
    for(const s of sides){
      const leaf=shape(g,s<0?0x87ad31:0x91c447,[s*.074,.161,.012],[.092,.036,.037],(x,y,z)=>
        [x,y*(1-.52*x*x)+.115*(1-x*x),z*(1-.48*x*x)-.223*exp(-12*abs(y)),.97+.21*abs(y)]);
      leaf.rotation.z=s*(s===-1?.311:.519);
    }
  });
  return {blink:eyes(head,front,.239,.088,.046,.736),fur:honey,paw:cocoa,fruit};
}

function catEar(p,s){
  const pivot=group(p,s*.264,.226,-.054);
  pivot.rotation.z=-s*.39;
  shape(pivot,ginger,[0,0,0],[.128,.178,.073],(x,y,z)=>[x*(1-.519*y),y,z*(1-.45*y)]);
  shape(pivot,blush,[0,.012,.041],[.089,.128,.043],(x,y,z)=>[x*(1-.59*y),y,z*(1-.43*y)]);
}
// Pigmented markings follow the skull all the way up to the headband.
function tabby(p,head){
  const stripe=0xbe481c;
  const front=face(p,{w:.357,h:.294,d:.319,taper:.097,crown:ginger,bib:ivory,
    border:(x,c)=>.099*exp(-square(x/.334))-.048-.017*x-.055*smooth(.32,-.49,c)});
  for(const s of [-1,0,1]){
    surface(p,stripe,9,20,(u,v)=>{
      const y=.11+.027*abs(s)+v*(.17-.036*abs(s));
      const x=(s*(.071+.054*v)+(u-.5)*(.079-.021*abs(s))*clampRoot(1-square((v-.61)/.61)));
      return [x,y,front(x,y)+.002];
    },false,pigment);
  }
  smile(p,front,.087,-.046,-.184);
  for(const s of sides){
    catEar(p,s);
    oval(p,ivory,[s*.044,-.028,.309],[.057,.039,.04],0,22).rotation.z=s*.14;
    for(let j=0;j<2;j++){
      const y=-.06-j*.055;
      cord(p,0xfff3dd,[[s*.199,y,.251],[s*.266,y+.014-j*.022,.239],[s*.328,y+.015-j*.037,.196]],.01,true,8);
    }
    // Small cheek stripe, drawn onto the face rather than projecting out.
    surface(p,stripe,16,6,(u,v)=>{
      const t=s===1?u:1-u;
      const x=s*(.224+.111*t),y=.009+(v-.5)*.061*clampRoot(t)+.018*t;
      return [x,y,front(x,y)+.002];
    },false,pigment);
    const ear=group(p,s*.359,-.006,-.039);
    ear.rotation.set(.08,-s*.253,-s*.125,'YXZ');
    oval(ear,0x14435b,[0,0,0],[.054,.151,.147]);
    oval(ear,0x247d89,[s*.013,0,0],[.051,.156,.15]);
    oval(ear,0x4da79a,[s*.057,0,0],[.055,.14,.139]);
    oval(ear,gold,[s*.095,0,0],[.028,.096,.094],metal);
    oval(ear,0xffe8c1,[s*.108,0,0],[.024,.084,.085]);
  }
  shape(p,0xf67588,[0,.011,.351],[.038,.024,.023],(x,y,z)=>[x*(1+.506*y),y,z],20,12,.25);
  const arch=[];
  for(let j=0;j<=20;j++){
    const a=PI*j/20;
    arch.push([-.367*cos(a),.003+.312*sin(a),.011+.102*sin(a)]);
  }
  cord(p,0x193847,arch.map(([x,y,z])=>[x*.958,y-.01,z]),.028,true,28);
  cord(p,0x288897,arch,.031,true,30);
  cord(p,0x342737,[[-.396,-.088,.053],[-.368,-.175,.217],[-.28,-.22,.301],[-.216,-.222,.342]],.014);
  oval(p,0x3c3039,[-.173,-.222,.358],[.055,.045,.045],0,20);
  return {blink:eyes(head,front,.143,.047,.048,.397),fur:ginger,paw:ivory};
}

function aviators(p){
  cord(p,leather,[[-.309,.096,-.114],[-.284,.177,.017],[-.196,.209,.119],[0,.283,.162],
     [.196,.209,.119],[.284,.177,.017],[.309,.096,-.114]],.031);
  for(const s of sides){
    const rim=group(p,s*.146,.273,.139);
    rim.rotation.set(-.747,.464*s,-.111*s,'YXZ');
    rim.scale.y=.871;
    oval(rim,0x512325,[0,0,0],[.15,.149,.061],0,24);
    ring(rim,leather,.127,.017,0,0,.021);
    ring(rim,clay(gold,metal),.111,.022,0,0,.052);
    ring(rim,clay(0xfcc160,metal),.112,.012,0,0,.067);
    oval(rim,0x208ba0,[0,0,.041],[.108,.108,.038],enamel,24);
    oval(rim,0xadf1ff,[.041,.037,.074],[.038,.011,.005],light).rotation.z=-.681;
    oval(p,0x874223,[s*.296,.138,.015],[.032,.067,.095]).rotation.x=-.498;
    oval(p,gold,[s*.324,.158,.052],[.016,.019,.021],metal);
  }
}
function dachshund(p,head){
  const ears=[];
  const front=face(p,{w:.31,h:.297,d:.299,taper:.052,crown:chestnut,bib:tan,depth:.093,
     border:(x,c)=>-.005+.039*exp(-square(x/.293))-.109*smooth(.598,.918,x)-.26*smooth(.51,-.061,c)});
  // Loft the jaw, smile and upper muzzle along a shared curve. In profile
  // the mouth recedes toward the cheek, under the overhanging muzzle.
  const dark=dye(0x451115),muzzle=dye(tan),fur=dye(chestnut);
  surface(p,0xffffff,44,26,(u,v)=>{
    const a=(u-.5)*PI,side=sin(a),f=cos(a);
    const lip=-.053-.085*f*f*f;
    const row=Math.round(v*26);
    const t=row/26;
    if(row<=8){
      const b=row/8;
      const jaw=(1-b)*.15+b*.176;
      const color=row<2?muzzle:dark;
      return [side*jaw,lip-.092*f*f*(1-b),.245+f*(.147+.061*b)-.031*side*side,color];
    }
    const angle=(t-8/26)*PI*26/18;
    const curve=sin(angle);
    const width=.18+.009*curve-.087*(1-cos(angle));
    const snout=.224+.044*curve-.11*(1-cos(angle));
    const blend=smooth(.529,.611,angle/PI+.11*abs(side)-.28*abs(side)**5);
    return [side*width,lip+(.038+.058*f)*(1-cos(angle)),.245+f*snout-.031*side*side-.036*curve*side*side,
       muzzle.map((c,i)=>mix(c,fur[i],blend))];
  });
  const tongue=group(head,0,-.151,.415);
  assemble(tongue,g=>{
    // Arc from the dark mouth to a rounded, floppy tip.
    shape(g,0xf76c82,[0,0,0],[.069,.107,.042],(x,y,z)=>{
      const crease=exp(-129*x*x)*smooth(-.86,.047,y)*max(0,z);
      return [x,.972*y-.574,z-1.98*y-.57*y*y-.16*crease,(1-.229*crease)*(1-.44*smooth(.077,.8,y))];
    },32,24);
  });
  assemble(head,g=>{
    shape(g,0x27161b,[0,-.033,.506],[.075,.058,.052],(x,y,z)=>[x*(1+.189*y),y,z],26,18,enamel);
  });
  aviators(p);
  for(const s of sides){
    const ear=group(head,s*.273,.162,.012);
    const flap=shape(ear,0x643327,[s*.062,-.196,.012],[.141,.246,.119],(x,y,z)=>{
      const k=1-.279*y;
      return [k*x+s*(-.27*y-.086*y*y),y,z*(1-.17*y)+.27*y*y,1-.138*smooth(.3,1,y)];
    },30,22);
    flap.rotation.z=s*.424;
    ears.push(ear);
    oval(p,tan,[s*.14,.15,front(.14,.15)],[.054,.033,.027],0,20).rotation.set(-.618,.52*s,-.221*s,'YXZ');
  }
  return {blink:eyes(head,front,.145,.061,.045,.507),ears,fur:chestnut,paw:tan,tongue};
}

function kerchief(p,dog){
  const color=dog?0x943b9e:scarf;
  // Narrow wrap at the back, folded down into a point over the dog's chest.
  surface(p,color,60,16,(u,v)=>{
    const a=TAU*(u-.5),b=v*PI;
    const corner=max(0,1-abs(a-.168)/.82);
    const tuck=dog?corner*corner:.051;
    const fold=.016*sin(3.2*b+.6*a);
    const r=.351+.026*sin(b)+.53*fold-.066*v;
    return [sin(a)*r,.488+.127*v-.121*(1-v)*tuck+.061*(1-cos(a))+.018*sin(3*a+b),
      (r+.042*tuck)*cos(a)+.069,.882+.148*sin(3*b)];
  },true);
  const knot=group(p,dog?-.199:.1,dog?.562:.492,dog?.38:.441);
  if(dog)knot.rotation.z=-.56;
  for(const s of sides){
    const tail=shape(knot,color,[s*.062,-.048,.025],[.05,.088,.037],(x,y,z)=>
       [x*(1-.42*y*y),y,z-.183*exp(-11*x*x)]);
    tail.rotation.z=s*(dog?.788:.564);
  }
  oval(knot,color,[0,.006,0],[.056,.063,.045],0,20).rotation.z=-.538;
}

function paw(p,s,rig){
  const {paw,fur}=rig;
  const arm=group(p,s*(fur===ginger?.221:.253),.362,.254);
  arm.rotation.set(.057,-s*.142,0,'YXZ');
  shape(arm,fur,[0,.023,.088],[.134,.143,.331],(x,y,z)=>{
    const band=fur===ginger?1-.369*(exp(-square((z-.437)*8.4))+exp(-square((z-.022)*9.2))):1;
    return [x,y+.167-.05*z*z,z,[band,1-(1-band)*1.47,band]];
  },20,30);
  const hand=group(p,s*(fur===ginger?.167:.211),.438,.695);
  hand.rotation.set(.172,s*.12,0,'YXZ');
  // Two grooves, cut into a single round paw that hangs over the lip.
  shape(hand,paw,[0,0,0],[.109,.078,.119],(x,y,z)=>{
    const line=exp(-square((abs(x)-.34)*14))*smooth(.095,.733,z);
    return [x,y-.121*z,z-.096*line,1-(rig.ears?.692:.51)*line];
  },40,18);
}

export function pilot(ship,animal){
  const head=group(ship,0,.821,.031);
  let rig;
  assemble(head,p=>{rig=({capybara,tabby,dachshund})[animal](p,head)});
  const {blink,fur,fruit,ears,tongue}=rig;
  assemble(ship,p=>{
    const fabric=fruit?0x92303a:ears?0x653563:0x166476;
    shape(p,fabric,[0,.398,-.237],[.492,.233,.208],(x,y,z)=>
      [softPower(x,.649),softPower(y,.629),z+1.05*x*x,1-.151*exp(-square((abs(x)-.76)*26))]);
    oval(p,animal==='tabby'?ivory:fur,[0,.378,.041],[.351,.243,.317],0,22);
    if(animal!=='tabby')kerchief(p,!!ears);
    for(const s of sides)paw(p,s,rig);
  });
  head.scale.setScalar(1.036);
  return (t,charge,facing,bank)=>{
    blink(t+1.4);
    const look=fruit?.581:ears?.507:.293;
    head.rotation.y=look*facing+.045*sin(t*1.51);
    head.rotation.x=-(fruit?.141:ears?.095:.113)+.032*cos(t*2.11)+.089*charge;
    head.rotation.z=-bank*.315+.034*sin(t*2.91)+(fruit?.031:.107)*facing;
    head.position.x=.027*facing;
    head.position.y=(fruit?.788:ears?.812:.799)+.009*sin(t*4.73)-.013*charge;
    if(fruit)fruit.rotation.z=bank*.352+.084*sin(t*4.73+.4);
    if(tongue)tongue.rotation.x=.204*sin(10*t);
    if(ears)for(let i=0;i<2;i++)ears[i].rotation.z=bank*.354+.077*sin(5.48*t+i*.66);
  };
}
