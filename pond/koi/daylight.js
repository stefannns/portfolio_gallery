import * as T from 'three';
import {rng} from './swim.mjs';

// A hand-placed canopy mask doubles as an overhead reflection and a light cookie.
// Fine leaves are drawn once, and texture filtering softens the projected shadow.
function canopy(){
  const c=document.createElement('canvas');c.width=c.height=1024;const g=c.getContext('2d'),r=rng(15137);
  g.fillStyle='#fff';g.fillRect(0,0,1024,1024);
  function leaf(x,y,size,angle,shade){
    g.save();g.translate(x,y);g.rotate(angle);g.fillStyle='rgb('+shade+','+shade+','+shade+')';
    g.beginPath();g.moveTo(0,0);g.bezierCurveTo(size*.2,-size*.29,size*.74,-size*.18,size,0);
    g.bezierCurveTo(size*.64,size*.085,size*.26,size*.17,0,0);g.fill();g.restore();
  }
  function branch(x,y,angle,length,width,depth){
    const turn=(r()-.5)*.7,coords=[[x,y]],shade=30+Math.floor(r()*55);
    for(let j=1;j<=6;j++){const a=angle+turn*j/6;x+=Math.cos(a)*length/6;y+=Math.sin(a)*length/6;coords.push([x,y]);}
    g.beginPath();g.moveTo(...coords[0]);for(const p of coords.slice(1))g.lineTo(...p);g.strokeStyle='rgb('+shade+','+shade+','+shade+')';g.lineWidth=width;g.lineCap='round';g.stroke();
    if(depth){for(const [j,side] of [[3,-1],[5,1],[6,-.14]]){const [bx,by]=coords[j];branch(bx,by,angle+turn*j/6+side*(.43+r()*.42),length*(.48+r()*.21),Math.max(.75,width*.52),depth-1);}}
    else{for(let i=0;i<7;i++){const j=Math.floor(r()*6),f=r(),a=coords[j],b=coords[j+1];leaf(a[0]+f*(b[0]-a[0]),a[1]+f*(b[1]-a[1]),9+r()*14,angle+(i%2?1:-1)*(.15+r()*1.05),37+Math.floor(r()*110));}}
  }
  branch(-65,-28,.84,230,18,4);branch(1080,45,2.08,212,16,4);
  branch(-53,920,-.66,180,11,4);branch(1060,1016,-2.02,137,9,3);
  const tx=new T.CanvasTexture(c);tx.anisotropy=2;return tx;
}
// A tile of cellular light folds. Two moving projections break the repetition.
function folds(){
  const N=256,K=9,r=rng(768),seeds=Array.from({length:K*K},()=>[.17+.66*r(),.17+.66*r()]);
  const c=document.createElement('canvas');c.width=c.height=N;const g=c.getContext('2d'),im=g.createImageData(N,N);
  for(let y=0;y<N;y++)for(let x=0;x<N;x++){
    const u=x/N,v=y/N,wx=K*u+.30*Math.sin(v*12.566+Math.sin(u*6.283)*1.1)+.18*Math.sin(6.283*(u+v)),wy=K*v+.31*Math.sin(u*12.566+.8)+.17*Math.sin(v*6.283);
    const ix=Math.floor(wx),iy=Math.floor(wy);let a=100,b=100;
    for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){const seed=seeds[((iy+j+K)%K)*K+(ix+i+K)%K],d=(wx-ix-i-seed[0])**2+(wy-iy-j-seed[1])**2;if(d<a){b=a;a=d;}else if(d<b)b=d;}
    const width=Math.sqrt(b)-Math.sqrt(a),s=255*Math.exp(-width*width/0.006);const k=4*(y*N+x);im.data[k]=im.data[k+1]=im.data[k+2]=s;im.data[k+3]=255;
  }
  g.putImageData(im,0,0);const tex=new T.CanvasTexture(c);tex.wrapS=tex.wrapT=T.RepeatWrapping;return tex;
}
// A small linear-light mask of gaps in the bank-side foliage. Bake the soft
// penumbrae once and sample the same openings at different depths in the pond.
function sunWindows(){
  const W=256,H=320,data=new Uint8Array(W*H);
  const gaps=[[-.81,.43,.054,.83,-.62,.49],[-.62,.48,.115,1.05,-.60,1],
    [-.38,.51,.040,.76,-.79,.72],[-.25,.46,.081,.62,-.68,.73],[.04,.56,.031,.48,-.78,.35]];
  for(let j=0;j<H;j++)for(let i=0;i<W;i++){
    const x=(i+.5)/W*3.4-1.7,z=(j+.5)/H*3.2-1.4;
    let value=0;
    for(const [root,angle,width,length,peak,power] of gaps){
      const u=(x-root-angle*(z+1)) /(width*(1+.28*(z+1.4)));
      const v=(z-peak)/length;
      value+=power*Math.exp(-u*u-v*v*1.6);
    }
    const fade=T.MathUtils.smoothstep(z,-1.39,-1.06)*(1-T.MathUtils.smoothstep(z,1.13,1.70));
    data[j*W+i]=Math.round(255*Math.min(1,value*fade));
  }
  const tex=new T.DataTexture(data,W,H,T.RedFormat);tex.magFilter=tex.minFilter=T.LinearFilter;tex.needsUpdate=true;return tex;
}
export function daylight(){
  return {clock:{value:0},sunTime:{value:0},sunMap:{value:sunWindows()},extent:{value:new T.Vector2(8,5)},bough:{value:canopy()},foldMap:{value:folds()}};
}
export const lightGLSL=`
uniform float clock;
uniform vec2 extent;
uniform sampler2D bough,foldMap;
uniform sampler2D sunMap;
uniform float sunTime;
vec2 frameAt(vec2 p){return p/max(extent,vec2(.1));}
float sunAt(vec2 p,float depth){
  vec2 f=frameAt(p-depth*vec2(.56,.52));
  float reach=floor((f.y+1.4)/3.2);
  float z=mod(f.y+1.4,3.2)-1.4;
  float sway=.008*sin(z*4.1+sunTime*.21)+.006*cos(f.x*3.0-z*1.4-sunTime*.13);
  float x=f.x-.24*sin(reach*2.24)+sway;
  return texture2D(sunMap,vec2((x+1.7)/3.4,(z+1.4)/3.2)).r*mix(1.,.65,step(.5,abs(reach)));
}
float windowLight(vec2 f){
  float diag=f.y-.84*f.x+.17;
  float wide=exp(-diag*diag/.38)*(1.-.40*smoothstep(-.17,1.,f.x));
  vec2 hotspot=f-vec2(-.49,-.51);
  float lower=.35+.56*exp(-pow((f.x-.75*sin(1.75*f.y-1.))/.64,2.))*(.65+.35*cos(2.4*f.y));
  return mix(clamp(.12+.62*wide+.32*exp(-dot(hotspot,hotspot)*2.4),.12,1.),lower,smoothstep(.88,1.48,f.y));
}
float canopyAt(vec2 p,float blur){float reach=smoothstep(.92,1.5,p.y);
  float along=1.-abs(mod(p.y+1.,4.)-2.);
  vec2 q=vec2(p.x+.25*sin(2.2*p.y)*reach,along);return texture2D(bough,clamp(.5+.5*vec2(q.x,-q.y),0.,1.),blur).r;}
float poolLight(vec2 p){
  vec2 f=frameAt(p);return windowLight(f)*(.22+.78*canopyAt(f+vec2(.035,.055),2.8));
}
float causticAt(vec2 p,float t){
  vec2 flow=.07*vec2(sin(p.y*1.89+t*.37)+.62*sin(p.x*2.1-t*.22),cos(p.x*1.73-t*.31));
  float a=texture2D(foldMap,(p+flow)*.182+vec2(.004,-.007)*t).r;
  float b=texture2D(foldMap,(mat2(.82,-.57,.57,.82)*p-flow)*.223+vec2(.005,.004)*t+.26).r;
  return .69*a*(.47+.85*b)+.23*b;
}`;

// Broad sky and tree shapes supply angle-dependent highlights on scales and dew.
// The environment is prefiltered once. It is never rendered as a background.
export function skyProbe(renderer){
  const w=256,h=128,buf=new Uint16Array(w*h*4),sun=new T.Vector3(-.62,.52,-.59).normalize(),v=new T.Vector3();
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const phi=(x+.5)/w*2*Math.PI-Math.PI,e=((y+.5)/h-.5)*Math.PI;
    v.set(Math.cos(phi)*Math.cos(e),Math.sin(e),Math.sin(phi)*Math.cos(e));
    const dot=Math.max(0,v.dot(sun)),sky=Math.max(0,v.y),trees=.13+.10*Math.sin(4*phi+1)+.09*Math.sin(9*phi-.8)+.05*Math.cos(17*phi);
    const open=T.MathUtils.smoothstep(v.y,trees-.035,trees+.04),glow=open*(2.7*dot**12+6.2*dot**280),a=4*(x+w*y);
    const rgb=[.033+open*(.48+.18*sky)+glow,.065+open*(.61+.15*sky)+glow*.83,.058+open*(.69+.18*sky)+glow*.55,1];
    for(let j=0;j<4;j++)buf[a+j]=T.DataUtils.toHalfFloat(rgb[j]);
  }
  const tx=new T.DataTexture(buf,w,h,T.RGBAFormat,T.HalfFloatType);tx.mapping=T.EquirectangularReflectionMapping;tx.needsUpdate=true;
  const pm=new T.PMREMGenerator(renderer),out=pm.fromEquirectangular(tx);pm.dispose();tx.dispose();return out.texture;
}
