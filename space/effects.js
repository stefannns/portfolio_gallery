import * as T from 'three';
import {TAU,clay,group,model,clamp,random,smooth} from './clay.js';
import {halo} from './sky.js';
const {sin,cos,PI}=Math;

export function effects(host,root){
  const fg=document.createElement('canvas');
  host.appendChild(fg);
  const ctx=fg.getContext('2d'),rng=random(6932);
  let w,h,scale,time;
  const dust=group(root);
  // Small splinters between the much larger pieces of actual geography.
  const flecks=new T.DodecahedronGeometry(1,0);
  const chips=Array.from({length:47},(_,i)=>({
    obj:model(dust,flecks,0xffcf7a),angle:i*2.3999+rng()*.18,
    distance:2.83+rng()*3.59,depth:rng()*2-1,spin:rng()*11-5.5,
    size:.02+.064*rng(),delay:.092*rng(),life:.738+rng()*.76
  }));
  const sparks=Array.from({length:94},(_,i)=>({
    angle:i*2.3999+.094*rng(),distance:1.67+rng()*4.08,speed:1.2+rng()*1.78,
    delay:rng()*.153,color:['#ff9643','#ffdf88','#ffe7c4','#ffaf50'][i%4],
    width:rng()*2.65+1.14
  }));
  const tracks=[[],[],[]];
  function trail(i,x,y,r,arc){
    tracks[i].push({x,y,t:time,r:r*arc});
  }
  function begin(scroll,now,backdrop){
    time=now;
    ctx.setTransform(scale,0,0,scale,0,0);
    ctx.clearRect(0,0,w,h);
    ctx.setTransform(scale,0,0,scale,0,-scroll*scale);
    dust.visible=false;
    backdrop.save();backdrop.translate(0,-scroll);
    for(const track of tracks){
      while(track.length&&track[0].t<now-235)track.shift();
      for(let i=1;i<track.length;i++){
        const p=track[i],last=track[i-1],k=1-(now-p.t)/235;
        backdrop.globalAlpha=k*.46;
        backdrop.strokeStyle='#b9f7ff';
        backdrop.lineCap='round';
        backdrop.beginPath();backdrop.lineWidth=.129*p.r*k;
        backdrop.moveTo(last.x,last.y);backdrop.lineTo(p.x,p.y);backdrop.stroke();
      }
    }
    backdrop.restore();
  }
  function fit(width,height){
    w=width;h=height;
    for(const track of tracks)track.length=0;
    scale=Math.min(1.75,devicePixelRatio||1);
    fg.width=w*scale;fg.height=h*scale;
  }
  function beam(ax,ay,px,py,rad,i,t,charge){
    const hue=['#ff87e4','#59e8ff','#ffb532'][i];
    const age=t-4.3-.175*i;
    const dx=px-ax,dy=py-ay,dist=Math.hypot(dx,dy)||1,ux=dx/dist,uy=dy/dist;
    const length=Math.max(0,dist-rad*.836)*smooth(0,.073,age);
    const x=ax+ux*length,y=ay+uy*length;
    const flicker=(.922+.078*sin(23*t+i))*charge;
    const thickness=rad*.03*flicker;
    ctx.save();
    ctx.globalCompositeOperation='lighter';
    halo(ctx,ax,ay,rad*.28*flicker,hue,.85);
    halo(ctx,ax,ay,rad*.084*flicker,'#fffbee');
    if(age>0){
      ctx.lineCap='round';
      ctx.beginPath();ctx.moveTo(ax,ay);ctx.lineTo(x,y);
      for(const [color,size,alpha] of [[hue,7,.082],[hue,4,.16],[hue,2.01,.59],['#ffffff',.91,.95]]){
        ctx.strokeStyle=color;ctx.lineWidth=thickness*size;ctx.globalAlpha=alpha;
        ctx.stroke();
      }
      ctx.globalAlpha=1;
      halo(ctx,x,y,rad*.492*flicker,hue,.84);
      halo(ctx,x,y,rad*.171*flicker,'#ffffff');
      for(let j=0;j<10;j++){
        const p=(age*2.9+j*.193)%1;
        const a=j*2.4+i*.62,r=rad*(.058+.26*p);
        ctx.beginPath();ctx.arc(x+cos(a)*r,y+sin(a)*r,rad*.02*(1-p),0,TAU);ctx.fillStyle=hue;ctx.fill();
      }
    }
    ctx.restore();
  }
  function burst(x,y,r,t,palette,still){
    if(t<0||t>1.66)return;
    dust.visible=true;dust.position.set(x,h-y,754);
    const spread=still?.49:1;
    for(let i=0;i<chips.length;i++){
      const {obj,angle,distance,depth,size,delay,life,spin}=chips[i];
      const k=clamp((t-delay)/life);
      obj.visible=k>0&&k<1;
      if(!obj.visible)continue;
      obj.material=clay(i%3===0?0xba6441:palette[i%palette.length]);
      const d=r*(.73+(1-(1-k)**2.71)*distance*spread),a=angle+.047*spin*k;
      const scl=size*r*(1-smooth(.169,1,k));
      obj.position.set(cos(a)*d,sin(a)*d,depth*d*.256);
      obj.rotation.set(2*k*depth,k*spin*.42,angle+spin*t);
      obj.scale.set(scl,scl*.571,scl*.671);
    }
    ctx.save();
    ctx.globalCompositeOperation='lighter';
    if(t<.61){
      const q=t/.61;
      const d=r*(.68+3.55*(1-(1-q)**2.34));
      ctx.globalAlpha=(1-q)**2*(still?.27:.732);
      halo(ctx,x,y,r*(2.76-q*.794),'#ff822e');
      halo(ctx,x,y,r*1.233,'#fff79a');
      ctx.globalAlpha=(1-q)**1.92*(still?.37:.8);
      ctx.strokeStyle='#ffbe7e';
      ctx.lineWidth=(1-q)*r*.023;
      ctx.beginPath();ctx.arc(x,y,d,0,TAU);ctx.stroke();
      ctx.globalAlpha*=.25;
      ctx.lineWidth=(1-q)*r*.113;
      ctx.stroke();
    }
    for(const f of sparks){
      const age=clamp((t-f.delay)*f.speed);
      if(age<=0||age>=1)continue;
      const d=r*(.494+f.distance*(1-(1-age)**2.9)*spread);
      const len=r*.408*(1-age)**3.1;
      const dx=cos(f.angle),dy=sin(f.angle);
      const xx=x+d*dx,yy=y+d*dy;
      ctx.globalAlpha=(1-age**2)*(still?.4:.82);
      ctx.lineWidth=f.width*r/161;
      ctx.lineCap='round';
      ctx.strokeStyle=f.color;
      ctx.beginPath();ctx.moveTo(xx,yy);ctx.lineTo(xx-len*dx,yy-len*dy);ctx.stroke();
    }
    ctx.restore();
  }
  function ripple(x,y,r,t){
    if(t<0||t>.57)return;
    const p=t/.57;
    ctx.save();
    ctx.globalAlpha=1-smooth(.08,1,p);
    ctx.lineWidth=1+(1-p)*2;
    ctx.strokeStyle='#c8ffde';
    ctx.beginPath();ctx.arc(x,y,r*(.34+.72*(1-(1-p)**3)),0,TAU);ctx.stroke();
    ctx.restore();
  }
  return {fit,begin,trail,beam,burst,ripple};
}
