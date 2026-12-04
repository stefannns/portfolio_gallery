import * as T from 'three';
import {TAU} from './swim.mjs';

// Particles stay where the fish released them, so its trail follows its path.
function paint(kind){
  const c=document.createElement('canvas');c.width=c.height=96;const x=c.getContext('2d');
  if(kind==='bubble'){
    const g=x.createRadialGradient(39,36,4,48,48,38);g.addColorStop(0,'rgba(225,255,250,.06)');g.addColorStop(.72,'rgba(174,233,237,.08)');g.addColorStop(.93,'rgba(158,222,225,.54)');g.addColorStop(1,'rgba(231,255,250,.88)');x.fillStyle=g;x.beginPath();x.arc(48,48,38,0,TAU);x.fill();
    x.strokeStyle='#ecfff6';x.lineWidth=4;x.lineCap='round';x.beginPath();x.arc(48,48,30,3.65,4.46);x.stroke();
  }else if(kind==='blossom'){
    x.translate(48,48);x.rotate(-.35);const g=x.createLinearGradient(-18,-25,18,26);g.addColorStop(0,'#ffe2d7');g.addColorStop(.6,'#f1a6ae');g.addColorStop(1,'#cf7189');x.fillStyle=g;x.beginPath();x.moveTo(1,38);x.bezierCurveTo(-23,23,-35,-19,-13,-32);x.quadraticCurveTo(-6,-36,0,-25);x.quadraticCurveTo(9,-42,20,-31);x.bezierCurveTo(36,-13,18,22,1,38);x.fill();
    x.strokeStyle='rgba(170,81,101,.45)';x.lineWidth=1.5;x.beginPath();x.moveTo(1,32);x.quadraticCurveTo(3,15,1,-15);x.stroke();
  }else{
    const g=x.createRadialGradient(48,48,2,48,48,46);g.addColorStop(0,'rgba(255,227,147,.7)');g.addColorStop(1,'rgba(255,203,97,0)');x.fillStyle=g;x.fillRect(0,0,96,96);x.fillStyle='#fff0b4';x.beginPath();for(let i=0;i<8;i++){const a=i*Math.PI/4,r=i%2?8:(i%4?26:39);x[i?'lineTo':'moveTo'](48+r*Math.sin(a),48-r*Math.cos(a));}x.closePath();x.fill();
  }
  const tex=new T.CanvasTexture(c);tex.colorSpace=T.SRGBColorSpace;return tex;
}
function petalGeometry(){
  const p=[],n=[],col=[],uv=[],K=10,L=12;
  for(let j=0;j<=L;j++)for(let i=0;i<=K;i++){
    const v=j/L,u=i/K*2-1,w=.31*Math.sin(Math.PI*v)**.70+.007;
    p.push(u*w,.075*(1-u*u)*Math.sin(v*Math.PI)+.20*v*v+.08*u*v,v-.46-.080*Math.exp(-u*u*24)*v**7);
    const r=.73+.24*v+.025*Math.cos(u*11+v*4);col.push(.98,r*.70,r*.77);
    if(j<L&&i<K){const a=j*(K+1)+i;n.push(a,a+K+1,a+1,a+1,a+K+1,a+K+2);}
  }const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setAttribute('color',new T.Float32BufferAttribute(col,3));g.setIndex(n);g.computeVertexNormals();return g;
}
function ribbon(scene){
  const N=32,positions=new Float32Array(6*N),rgba=new Float32Array(8*N),idx=[];
  for(let i=0;i<N-1;i++){const j=i*2;idx.push(j,j+1,j+2,j+1,j+3,j+2);}
  const geo=new T.BufferGeometry();geo.setAttribute('position',new T.BufferAttribute(positions,3).setUsage(T.DynamicDrawUsage));geo.setAttribute('color',new T.BufferAttribute(rgba,4).setUsage(T.DynamicDrawUsage));geo.setIndex(idx);
  const mesh=new T.Mesh(geo,new T.MeshBasicMaterial({vertexColors:true,transparent:true,blending:T.AdditiveBlending,side:T.DoubleSide,depthWrite:false}));mesh.frustumCulled=false;mesh.visible=false;mesh.renderOrder=6;scene.add(mesh);
  let samples=[],last=-1;
  return (f,t,reduced)=>{
    if(f.effect==='comet'&&t-last>.043){samples.unshift([f.x-Math.sin(f.h)*f.length*.46,f.z-Math.cos(f.h)*f.length*.46,t,f.h]);last=t;}
    while(samples.length&&(samples.at(-1)[2]<t-1.18||samples.length>N))samples.pop();
    mesh.visible=samples.length>1;if(!mesh.visible)return;
    samples.forEach(([x,z,b,h],i)=>{const life=1-(t-b)/1.18,w=.048*life*life;
      for(let k=0;k<2;k++){const side=k?1:-1,j=i*2+k;positions.set([x+Math.cos(h)*w*side,.052,z-Math.sin(h)*w*side],j*3);rgba.set([1,.32+.43*life,.05+.17*life,life*life*(reduced?.32:.71)],j*4);}});
    geo.setDrawRange(0,(samples.length-1)*6);geo.attributes.position.needsUpdate=geo.attributes.color.needsUpdate=true;
  };
}
export function trails(scene,under,env){
  const star=paint('comet'),petal=petalGeometry(),sphere=new T.SphereGeometry(1,18,12);
  const petalMat=new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.85});
  const bubbleMat=new T.ShaderMaterial({transparent:true,depthWrite:false,
    vertexShader:`varying vec3 n;void main(){n=normalize(normalMatrix*normal);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec3 n;void main(){vec3 N=normalize(n);float rim=pow(1.-max(.0,N.z),1.85);float key=pow(max(0.,dot(N,normalize(vec3(-.40,.54,.68)))),39.);
      vec3 col=mix(vec3(.09,.28,.27),vec3(.59,.87,.85),rim)+key*vec3(1.9,1.67,1.21);gl_FragColor=vec4(col,.12+.75*rim+.65*key);}`});
  const pools={bubble:[],blossom:[],comet:[]},last=new Map(),ribbons=new Map();let serial=0;
  function release(f,t,reduced){
    if(f.effect==='comet'&&!ribbons.has(f.id))ribbons.set(f.id,ribbon(scene));
    ribbons.get(f.id)?.(f,t,reduced);
    const kind=f.effect,pool=pools[kind];if(!pool){last.delete(f.id);return;}
    const prev=last.get(f.id);if(prev?.end===f.until&&t-prev.time<(kind==='comet'?.12:kind==='bubble'&&t-f.ateAt<1.15?.075:kind==='blossom'&&t-f.ateAt<1.4?.12:.23)*(reduced?2.5:1))return;
    last.set(f.id,{time:t,end:f.until});let q=pool.find(v=>!v.s.visible);
    if(!q){if(pool.length>=80)return;const s=kind==='bubble'?new T.Mesh(sphere,bubbleMat):kind==='blossom'?new T.Mesh(petal,petalMat):new T.Sprite(new T.SpriteMaterial({map:star,transparent:true,depthWrite:false,blending:T.AdditiveBlending}));
      (kind==='bubble'?under:scene).add(s);s.renderOrder=kind==='bubble'?3:6;q={s};pool.push(q);}
    const id=++serial,side=Math.sin(id*8.19),dist=f.length*(kind==='bubble'?.43:-.39);
    Object.assign(q,{id,kind,b:t,end:kind==='blossom'?3.6:kind==='bubble'?.91:1.05,x:f.x+Math.sin(f.h)*dist+.08*side,z:f.z+Math.cos(f.h)*dist,
      y:kind==='bubble'?Math.min(-.14,f.depth):.09,side,pop:!reduced&&id%3===0,sz:(kind==='bubble'?.075:kind==='blossom'?.27:.22)*(.78+.33*(1+Math.cos(id*4.5)))});q.s.visible=true;
  }
  function tick(t){for(const pool of Object.values(pools))for(const q of pool){if(!q.s.visible)continue;
    const u=(t-q.b)/q.end;
    if(u>=1){if(q.kind==='bubble'&&q.pop)env.ripple(q.s.position.x,q.s.position.z,t,.19);q.s.visible=false;continue;}
    let x=q.x,y=q.y,z=q.z,sz=q.sz;
    if(q.kind==='bubble'){x+=.072*Math.sin(q.id+u*5)*u;z+=.11*u;y=q.y*(1-u)-.015;sz*=.57+.46*u;q.s.scale.set(sz,sz*(1-.10*Math.sin(u*9)),sz);}
    else if(q.kind==='blossom'){x+=.26*u+.21*u*q.side;z+=.19*u;y+=.19*Math.sin(Math.PI*Math.min(1,u*3))-.055*u;
      q.s.rotation.set(.72*Math.sin(u*10+q.id)*(1-u),q.id+u*(.62+.48*q.side),.51*Math.cos(q.id+u*8)*(1-u),'YXZ');q.s.scale.setScalar(sz*Math.min(1,(1-u)*5));}
    else{x+=.2*q.side*u;y+=.12*u;z+=.08*Math.sin(q.id)*u;q.s.scale.setScalar(sz*(1-.55*u));q.s.material.rotation=q.id+u*.68;q.s.material.opacity=Math.sin(Math.PI*u)**.57;}
    q.s.position.set(x,y,z);
  }}
  return {release,tick};
}
