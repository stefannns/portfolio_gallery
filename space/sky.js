import {random,TAU,smooth} from './clay.js';
const {sin,floor}=Math;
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
