import * as T from 'three';
// Rasterize the body volume and thin fins into the same lattice. Cull buried faces.
export function blockFish(smooth,body,dims,id){
  const cell=.041,vox=new Map(),key=(x,y,z)=>x+24+(y+20)*64+(z+32)*4096;
  const img=body.map.image,canvas=document.createElement('canvas');canvas.width=128;canvas.height=64;
  const ctx=canvas.getContext('2d');if(img?.naturalWidth)ctx.drawImage(img,0,0,128,64);
  const pixels=ctx.getImageData(0,0,128,64).data;
  const store=(x,y,z,c)=>vox.set(key(x,y,z),{x,y,z,c});
  for(let z=-10;z<=11;z++){const u=(.44-z*cell)/.85;if(u<0||u>1)continue;
    const [w,h,base]=dims(u);
    for(let y=-3;y<=3;y++)for(let x=-4;x<=4;x++){
      const nx=x*cell/w,ny=(y*cell-base)/h;if(nx*nx+ny*ny>1.12)continue;
      const v=.5-Math.atan2(nx,ny)/(Math.PI*2),i=(Math.min(63,Math.max(0,Math.floor(v*64)))*128+Math.floor(u*127))*4;
      const c=new T.Color(img?.naturalWidth?(pixels[i]<<16|pixels[i+1]<<8|pixels[i+2]):0xb19e86);store(x,y,z,c);
    }
  }
  const finCol=new T.Color(['#c8bda8','#c5b59b','#bf9c55','#d6c9b3','#92836a','#c79979'][id]);
  let a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),p=new T.Vector3();
  smooth.children.filter(o=>o.material?.transparent).forEach(o=>{
    const g=o.geometry,at=g.getAttribute('position'),ix=g.index.array;
    for(let j=0;j<ix.length;j+=3){a.fromBufferAttribute(at,ix[j]);b.fromBufferAttribute(at,ix[j+1]);c.fromBufferAttribute(at,ix[j+2]);
      const n=Math.max(1,Math.ceil(Math.max(a.distanceTo(b),a.distanceTo(c),b.distanceTo(c))/(cell*.72)));
      for(let i=0;i<=n;i++)for(let l=0;l<=n-i;l++){p.copy(a).multiplyScalar(1-(i+l)/n).addScaledVector(b,i/n).addScaledVector(c,l/n);const x=Math.round(p.x/cell),y=Math.round(p.y/cell),z=Math.round(p.z/cell);if(!vox.has(key(x,y,z)))store(x,y,z,finCol);}
    }
  });
  for(let side of [-1,1])store(2*side,1,8,new T.Color('#272e31'));
  const dirs=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]],pos=[],norm=[],col=[],zc=[],centers=[],idx=[];
  for(const {x,y,z,c} of vox.values())for(const [dx,dy,dz] of dirs){
    if(!dz&&vox.has(key(x+dx,y+dy,z+dz)))continue;
    const axis=new T.Vector3(dx,dy,dz),s=new T.Vector3(dy?1:0,dy?0:1,0),t=new T.Vector3().crossVectors(axis,s);
    const i=pos.length/3,v=.98+.08*Math.sin(x*17+y*113+z*7);
    for(const [sx,sy] of [[-1,-1],[1,-1],[1,1],[-1,1]]){
      pos.push((x+(dx+s.x*sx+t.x*sy)*.5)*cell,(y+(dy+s.y*sx+t.y*sy)*.5)*cell,(z+(dz+s.z*sx+t.z*sy)*.5)*cell);
      norm.push(dx,dy,dz);col.push(c.r*v,c.g*v,c.b*v);zc.push(z*cell);centers.push(x*cell,y*cell,z*cell);
    }idx.push(i,i+1,i+2,i,i+2,i+3);
  }
  const g=new T.BufferGeometry();for(const [name,data,size] of [['position',pos,3],['normal',norm,3],['color',col,3],['blockZ',zc,1],['blockCenter',centers,3]])g.setAttribute(name,new T.Float32BufferAttribute(data,size));g.setIndex(idx);return g;
}
