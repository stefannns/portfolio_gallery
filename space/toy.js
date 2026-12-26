import * as T from 'three';
import {group,ball,model,clay,TAU} from './clay.js';
import {bake} from './miniatures.js';

const {cos,sin,PI}=Math;
export const pigment=-1,felt=0, metal=.48, enamel=.8, light=1;
export function oval(p,c,xyz,size,finish=felt,n=16){
  return ball(p,clay(c,finish),...xyz,...size,n);
}

// Surfaces share a grid. Wrap the last strip back to the first, so the
// soft shoulders, cheeks and ears have continuous normals when they turn.
export function surface(p,c,n,m,fn,loop=false,finish=felt){
  const geom=new T.BufferGeometry(),pos=[],color=[],indices=[];
  const width=loop?n:n+1;
  for(let j=0;j<=m;j++)for(let i=0;i<width;i++){
    const [x,y,z,shade]=fn(i/n,j/m);
    pos.push(x,y,z);
    if(shade!=null)color.push(...(typeof shade==='number'?[shade,shade,shade]:shade));
    if(j<m&&i<n){
      const a=i+width*j,b=(i+1)%width+width*j;
      indices.push(a,b,a+width,b,b+width,a+width);
    }
  }
  geom.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  if(color.length)geom.setAttribute('paint',new T.Float32BufferAttribute(color,3));
  geom.setIndex(indices);geom.computeVertexNormals();
  const normal=geom.attributes.normal;
  for(const j of [0,m]){
    const k=width*j;
    if(loop&&Math.hypot(pos[k*3]-pos[(k+n/2)*3],pos[k*3+2]-pos[(k+n/2)*3+2])<.000001){
      for(let i=0;i<width;i++)normal.setXYZ(i+k,0,j===0?-1:1,0);
    }
  }
  return model(p,geom,clay(c,finish));
}
export function shape(p,c,center,scale,deform,n=24,m=16,finish=felt){
  const piece=surface(p,c,n,m,(u,v)=>{
    const a=(u-.5)*TAU,b=(v-.5)*PI,r=cos(b);
    return deform(sin(a)*r,sin(b),cos(a)*r);
  },true,finish);
  piece.position.set(...center);piece.scale.set(...scale);
  return piece;
}

// Felt, burnished brass, lacquer and lamp inserts use the same pipeline. A
// second, blue edge light outlines the profile against the dark sky.
const mat=new T.ShaderMaterial({
  uniforms:{grain:clay(0xffffff).uniforms.grain},
  vertexShader:`
    attribute vec3 paint;
    attribute float finish,occ;
    varying vec3 N,P,C;
    varying float material,ao;
    void main(){
      P=position;
      N=normalMatrix*normal;
      C=paint;
      material=finish;
      ao=occ;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    }`,
  fragmentShader:`
    varying vec3 N,P,C;
    varying float material,ao;
    uniform sampler2D grain;
    void main(){
      vec3 n=normalize(N);
      vec2 uv=P.xy+P.z*vec2(.14,.12);
      vec4 grit=texture2D(grain,uv*1.48);
      vec4 fibre=texture2D(grain,(P.xy+P.z*vec2(1.11,-.834))*.87);
      grit=mix(grit,fibre,.42);
      float soft=1.-smoothstep(.26,.69,material);
      float gold=smoothstep(.15,.46,material)*(1.-smoothstep(.5,.65,material));
      float hard=smoothstep(.61,.78,material);
      vec3 b=normalize(n+soft*((grit.rgb-.5)*.27+(fibre.rgb-.5)*.074));
      vec3 key=normalize(vec3(-.62,.79,.55));
      float d=dot(b,key);
      float diffuse=smoothstep(-.79,1.06,d);
      float fres=pow(clamp(1.-n.z,0.,1.),2.7);
      float rim=pow(max(0.,dot(b,normalize(vec3(.96,.61,-.26)))),3.);
      float kick=pow(max(0.,dot(b,normalize(vec3(-.89,.51,-.37)))),2.8);
      vec3 low=vec3(.59,.446,.446)+.116*C;
      vec3 high=vec3(1.11,1.045,.99);
      vec3 c=C*mix(low,high,diffuse);
      float oc=1.-ao;
      c*=1.-vec3(.74,.83,.85)*oc;
      c+=vec3(.053,.101,.285)*rim+vec3(.35,.175,.064)*kick;
      c+=vec3(.94,.57,.52)*fres*.14;
      float s=max(0.,dot(b,normalize(key+vec3(0.,0.,1.))));
      c+=vec3(1.,.85,.7)*(.046*pow(s,12.)*soft+.46*gold*pow(s,40.));
      c+=soft*((grit.a-.5)*.106+(fibre.a-.5)*.052);
      c+=gold*(vec3(.321,.16,.069)*smoothstep(.34,.69,b.y)+vec3(.23,.172,.088)*pow(max(0.,1.-abs(b.y+.21)),14.));
      c+=hard*(vec3(.071,.075,.099)*smoothstep(-.12,.64,n.y)+vec3(.317,.297,.37)*pow(s,46.)+vec3(.166,.214,.31)*pow(max(0.,dot(n,normalize(vec3(.55,.51,.8)))),38.));
      c=mix(c,C,smoothstep(.86,.97,material));
      gl_FragColor=vec4(c,1.);
    }`
});
mat.defaultAttributeValues.occ=[1];

// Merge by moving part, keeping the surface finishes in a vertex attribute.
export function assemble(parent,make){
  const root=group();
  make(root);
  const geom=bake(root,false);
  const finishes=new Float32Array(geom.attributes.position.count);
  let start=0;
  root.traverse(node=>{
    if(!node.isMesh)return;
    const end=start+node.geometry.attributes.position.count;
    finishes.fill(node.material.uniforms.gloss.value,start,end);
    start=end;
  });
  geom.setAttribute('finish',new T.BufferAttribute(finishes,1));
  return model(parent,geom,mat);
}

// A one-byte contact shadow per vertex from tools/space/bake-pilots.py.
// Skip a mismatched bake during modeling and keep the procedural lighting.
export async function lightCrew(ships){
  const parts=[];
  for(const {ship} of ships)ship.traverse(node=>{
    if(node.geometry?.attributes.finish)parts.push(node.geometry);
  });
  try{
    const response=await fetch(new URL('./pilot-occlusion.bin',import.meta.url));
    if(!response.ok)return;
    const data=await response.arrayBuffer(),header=new DataView(data);
    let offset=0;
    const shadows=[];
    for(const geo of parts){
      const count=geo.attributes.position.count;
      if(offset+4+count>data.byteLength||header.getUint32(offset,true)!==count)return;
      shadows.push(new T.BufferAttribute(new Uint8Array(data,offset+4,count),1,true));
      offset+=4+count;
    }
    parts.forEach((geo,i)=>geo.setAttribute('occ',shadows[i]));
  }catch{
    // The crew still flies if the optional bake is unavailable.
  }
}
