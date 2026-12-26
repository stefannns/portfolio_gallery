import {random,mix,TAU,smooth} from './clay.js';

const {abs,sin,exp,floor}=Math;
const rng=random(220);
const source=Float32Array.from({length:256*256},rng);
function noise(x,y){
  const ix=floor(x),iy=floor(y);
  let dx=x-ix,dy=y-iy;
  dx*=dx*(3-2*dx);dy*=dy*(3-2*dy);
  const a=(iy&255)<<8,b=((iy+1)&255)<<8;
  const l=ix&255,r=(ix+1)&255;
  return mix(mix(source[a+l],source[a+r],dx),mix(source[b+l],source[b+r],dx),dy);
}
function cloud(u,v){
  let f=0,amp=1;
  for(let i=0;i<7;i++){
    f+=amp*(noise(u,v)-.48);amp*=.58;
    const x=u*1.74-v*1.15;
    v=v*1.74+u*1.15;u=x+21.2;
  }
  return f;
}
// A painted nebula under a transparent layer for light from the planets.
// Generate once, then move both planes without recomputing noise per frame.
function nebula(canvas){
  const w=canvas.width=1056,h=canvas.height=700;
  const ctx=canvas.getContext('2d',{alpha:false});
  const pixels=ctx.createImageData(w,h),data=pixels.data;
  for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++){
    const a=x/w,b=y/h;
    const u=a*5.34,v=b*4.2;
    const n=cloud(u+3.4,v-7.9);
    const m=cloud(u*2.67+n,v*3.48+n);
    // Fold smaller wisps through the long diagonal plume. The darkest pocket
    // sits behind the name. More saturated edges frame the foreground.
    const f=cloud(3.95*u+.9*m+1.7*n,v*4.37+n*.86-1);
    const fold=b-(.85-.542*a)+.067*sin(a*9.4+n*.6)+.176*n+.036*f;
    const edge=1-exp(-17*((a-.51)**2+(b-.467)**2));
    const veil=exp(-abs(fold)*10.5)*(.54+.33*m+.42*f)*edge;
    const crest=exp(-abs(fold+.034*m-.019*f)*66);
    const wisp=exp(-abs(.348*sin(2.91*a+.83)-b+.51+.215*n+.072*m)*25.4);
    const mist=edge*(.547+.38*n+.36*f+.24*m)*(wisp*.88+crest*.78);
    const lagoon=edge*exp(-abs(.54-.41*a-b+.11*n+.06*m)*8.22)*(.63+.39*m+.33*f);
    const t=b-.934+a*.878+.087*sin(a*5.37)+.124*n;
    const dust=exp(-abs(t)*6.39)*(.52+.51*n+.29*m);
    const fiber=exp(-abs(t+n*.125)*25.3)*(.45+.69*m);
    const blue=exp(-4.62*((a-.327)**2+(b-.384)**2));
    const violet=exp(-10*((a-.76)**2+(b-.58)**2));
    const haze=exp(-5.3*((a-.588)**2+(b-.491)**2));
    const d=(dust+.68*fiber)*(.895+edge*.69);
    const speckle=(rng()-.5)*4;
    data[i++]=9+blue*7+violet*19+haze*10+43*d+m*5+speckle+23*mist+32*veil+3*lagoon;
    data[i++]=13+blue*18+violet*5+haze*9+26*d+m*3+speckle+21*mist+4*veil+29*lagoon;
    data[i++]=36+blue*44+violet*43+haze*21+72*d+n*12+speckle+47*mist+31*veil+45*lagoon;
    data[i++]=255;
  }
  ctx.putImageData(pixels,0,0);
}
export function halo(ctx,x,y,r,c,intensity=1){
  const g=ctx.createRadialGradient(x,y,0,x,y,r);
  g.addColorStop(0,c);g.addColorStop(.2,c+'ad');g.addColorStop(.46,c+'47');g.addColorStop(1,c+'00');
  ctx.save();ctx.globalAlpha*=intensity;ctx.fillStyle=g;ctx.fillRect(x-r,y-r,2*r,2*r);ctx.restore();
}
export function sparkle(ctx,x,y,r,c,tilt=0){
  ctx.save();ctx.translate(x,y);ctx.rotate(tilt);ctx.beginPath();
  ctx.moveTo(0,-r);
  ctx.bezierCurveTo(.12*r,-.26*r,.21*r,-.175*r,r*.702,0);
  ctx.bezierCurveTo(.2*r,.131*r,.146*r,.211*r,0,r);
  ctx.bezierCurveTo(-.116*r,.251*r,-.21*r,.116*r,-r*.702,0);
  ctx.bezierCurveTo(-.201*r,-.169*r,-.106*r,-.211*r,0,-r);
  ctx.fillStyle=c;ctx.fill();ctx.restore();
}
export function sky(){
  const haze=document.getElementById('dust'),near=document.getElementById('aura');
  const stars=document.createElement('canvas');
  near.before(stars);
  const ctx=near.getContext('2d');
  nebula(haze);
  haze.style.scale='1.12';
  const glints=[
    [.083,.571,11],[.235,.198,7],[.364,.257,14],[.457,.126,6],[.802,.32,9],
    [.902,.275,11],[.726,.822,10],[.651,.651,6],[.318,.768,9],[.26,.569,6],
    [.581,.774,5],[.947,.863,7],[.531,.201,4],[.354,.94,4],[.098,.203,5]
  ];
  let w,h,ratio;
  function resize(width,height){
    w=width;h=height;
    ratio=Math.min(1.75,devicePixelRatio||1);
    const rand=random(633);
    const g=stars.getContext('2d');
    stars.width=w*ratio*1.1;stars.height=h*ratio*1.28;
    Object.assign(stars.style,{width:'110%',height:'128%',left:'-5%',top:'-14%'});
    near.width=w*ratio;near.height=h*ratio;
    ctx.setTransform(ratio,0,0,ratio,0,0);
    g.setTransform(ratio,0,0,ratio,0,0);
    const colors=['#a0bdff','#f1e2ff','#ffdaa8','#d4d3ff','#eee9ff'];
    for(let i=0;i<w*h*.0021;i++){
      const x=rand()*w*1.1,y=rand()*h*1.28;
      const pocket=smooth(.04,.33,Math.hypot((x/w-.55)*.71,y/h-.594));
      const large=rand()**7*pocket;
      const r=.25+rand()*.517+large*1.127;
      const c=colors[floor(rand()*colors.length)];
      g.globalAlpha=(.145+.855*rand())*(.487+.23*large+.212*pocket);
      if(r>1.14)halo(g,x,y,r*6,c,.38);
      g.fillStyle=c;
      g.beginPath();g.arc(x,y,r,0,TAU);g.fill();
    }
  }
  function update(t,scroll,lookX,lookY,active,still){
    ctx.clearRect(0,0,w,h);
    const sy=Math.tanh(scroll/h*.126)*.121*h;
    stars.style.transform='translate3d('+(-lookX*7)+'px,'+(lookY*7-sy)+'px,0)';
    haze.style.transform='translate3d('+(-lookX*3)+'px,'+(lookY*3-sy*.33)+'px,0)';
    const scale=Math.min(1.35,h/830,w/658);
    const quiet=1-smooth(.44,1,scroll/h)*.69;
    for(let i=0;i<glints.length;i++){
      const [u,v,s]=glints[i];
      const x=w*u-lookX*11,y=h*v-sy*1.55+lookY*11;
      const r=scale*s*(1+.225*sin(i*6.51+t*2));
      ctx.globalAlpha=(.73+.241*sin(i*5.5+t*2))*quiet*(1-.49*active);
      halo(ctx,x,y,r*1.8,i%3?'#9bafff':'#ffbf6e',.32);
      sparkle(ctx,x,y,r,i%3?'#fbefff':'#ffe3a1',sin(i*8.33)*.29);
    }
    const s=(t+.78)%13.6;
    if(s<1.04&&!still){
      const x=w*(.724-s*.322),y=h*(.007+.262*s);
      const g=ctx.createLinearGradient(x,y,x+.09*w,y-.073*h);
      g.addColorStop(0,'#fffce1');g.addColorStop(1,'#afddff00');
      ctx.globalAlpha=.82*smooth(0,.21,s)*smooth(1,.53,s)*quiet;
      ctx.lineWidth=1.55;ctx.strokeStyle=g;
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+w*.09,y-.073*h);ctx.stroke();
      halo(ctx,x,y,10,'#a5c8ff');sparkle(ctx,x,y,4,'#ffffff');
    }
    ctx.globalAlpha=1;
  }
  return {ctx,resize,update};
}
