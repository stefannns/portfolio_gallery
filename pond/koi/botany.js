import * as T from 'three';
const TAU=2*Math.PI;
// A tapered blade with a curled lip, thin translucent margins and a raised midrib.
function petal(){
  const pos=[],idx=[],col=[],nx=9,ny=14;
  for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
    const t=j/ny,k=i/nx*2-1,w=Math.pow(Math.sin(Math.PI*t),.82)*(.46+.12*t)+.008;
    pos.push(w*k,.11*Math.sin(Math.PI*t)+.43*t*t+.105*k*k*Math.sin(Math.PI*t)+.035*(1-Math.abs(k))*Math.sin(Math.PI*t),t);
    const c=new T.Color().setRGB(.99,.66+.32*t,.64+.31*t);c.multiplyScalar(.88+.12*(1-Math.abs(k)));col.push(c.r,c.g,c.b);
    if(i<nx&&j<ny){const a=j*(nx+1)+i;idx.push(a,a+nx+1,a+1,a+1,a+nx+1,a+nx+2);}
  }
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('color',new T.Float32BufferAttribute(col,3));g.setIndex(idx);g.computeVertexNormals();return g;
}
let pg,pm,sg,st,dewG,dewM;
export function flower(group,rand){
  const b=new T.Group();b.position.set(.02,.10,.035);group.add(b);pg??=petal();pm??=new T.MeshStandardMaterial({color:'#fff1e5',vertexColors:true,side:T.DoubleSide,roughness:.44});
  const petals=new T.InstancedMesh(pg,pm,33);b.add(petals);const d=new T.Object3D();let j=0;
  for(const [n,length,w,lift,shift] of [[14,.33,.64,.03,.06],[11,.247,.69,.28,.32],[8,.16,.76,.59,.68]]){
    for(let i=0;i<n;i++){
      const a=TAU*i/n+shift+.08*(rand()-.5);d.position.set(.015*Math.sin(a),j*.0012,.015*Math.cos(a));d.rotation.set(-lift,a,0,'YXZ');d.scale.set(length*w,length,length*(.93+.14*rand()));d.updateMatrix();petals.setMatrixAt(j++,d.matrix);
    }
  }
  sg??=new T.SphereGeometry(1,8,6);st??=new T.MeshStandardMaterial({color:'#e7ad36',roughness:.58});const pollen=new T.InstancedMesh(sg,st,26);b.add(pollen);
  for(let i=0;i<26;i++){const a=i*2.4,r=.063*Math.sqrt(i/26);d.position.set(Math.cos(a)*r,.075+.04*(1-r/.064),Math.sin(a)*r);d.scale.set(.009,.023,.009);d.rotation.set(.22*Math.sin(a),0,-.22*Math.cos(a));d.updateMatrix();pollen.setMatrixAt(i,d.matrix);}
}
export function dewdrops(g,x,z,R,turn,rand){
  dewG??=new T.SphereGeometry(1,10,7);dewM??=new T.MeshPhysicalMaterial({color:'#c7e8ce',roughness:.11,metalness:.28,clearcoat:1,clearcoatRoughness:.07});
  const beads=new T.InstancedMesh(dewG,dewM,4),d=new T.Object3D();g.add(beads);
  for(let i=0;i<4;i++){
    const a=turn+1+.55*i,r=R*(.29+.39*rand()),s=R*(i===0?.061:.025+.018*rand());d.position.set(x+Math.cos(a)*r,.087,z+Math.sin(a)*r);d.scale.set(s,s*.63,s);d.updateMatrix();beads.setMatrixAt(i,d.matrix);
  }
}
export function pondweed(parent,rand){
  const p=[],col=[],idx=[];for(let k=0;k<10;k++){
    const cx=(rand()-.5)*2.35,cz=(rand()-.5)*1.7,h=.24+rand()*.49;
    for(let j=0;j<6;j++){
      const turn=rand()*TAU,len=h*(.59+.62*rand()),width=.019+rand()*.029,bend=.34+rand()*.59,off=p.length/3;
      for(let i=0;i<8;i++){
        const t=i/7,dx=Math.cos(turn),dz=Math.sin(turn),w=width*(.12+Math.sin(t*Math.PI)**.6),x=cx+len*bend*t*t*dx+.056*Math.sin(t*4+turn)*t,z=cz+len*bend*t*t*dz;
        const c=new T.Color().setRGB(.029+.044*t,.075+.12*t,.043+.06*t);
        for(const side of [-1,1]){p.push(x+dz*w*side,-1.14+len*t,z-dx*w*side);col.push(c.r,c.g,c.b);}
        const a=off+i*2;if(i<7)idx.push(a,a+1,a+2,a+1,a+3,a+2);
      }
    }
  }
  const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(p,3));geo.setAttribute('color',new T.Float32BufferAttribute(col,3));geo.setIndex(idx);geo.computeVertexNormals();const mesh=new T.Mesh(geo,new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.74}));parent.add(mesh);
}
