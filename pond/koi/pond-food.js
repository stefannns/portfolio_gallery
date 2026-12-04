// The seven edible pieces share one model file. A baked portrait covers the first
// drop while the sculpt loads, and stays usable on devices without a decoder.
import * as T from 'three';
const file=p=>new URL('./confections/'+p,import.meta.url).href;
const poses={rice:-.73,disco:0,spicy:-.45,bubble:-.64,blossom:0,comet:0,voxel:.04};
export function pondFood(scene,shadowMap){
  const templates=new Map(),live=new Set(),portraits=new Map(),inks=new Map();
  const loader=new T.TextureLoader();
  let ready,opacity=1;
  function style(material,base=1,translucent=false){
    inks.set(material,{base,translucent});updateMaterial(material,{base,translucent});return material;
  }
  function updateMaterial(m,{base,translucent}){
    const blended=translucent||opacity<.999;m.opacity=base*opacity;
    if(m.transparent!==blended){m.transparent=blended;m.needsUpdate=true;}
    m.depthWrite=!blended;
  }
  const shadow=style(new T.MeshBasicMaterial({map:shadowMap,color:0x33534d,alphaTest:.003}),.78,true);
  const plane=new T.PlaneGeometry(1,1);plane.rotateX(-Math.PI/2);
  function portrait(type){
    if(!portraits.has(type)){
      const tex=loader.load(file(type+'.webp'));tex.colorSpace=T.SRGBColorSpace;
      portraits.set(type,style(new T.SpriteMaterial({map:tex,toneMapped:false,alphaTest:.008}),1,true));
    }
    return new T.Sprite(portraits.get(type));
  }
  function install(q){
    const template=templates.get(q.type);if(!template)return;
    const body=template.root.clone(true);
    q.mount.clear();q.mount.add(body);q.detailed=true;
  }
  function warm(){
    if(!ready)ready=Promise.all([
      import('../vendor/three/examples/jsm/loaders/GLTFLoader.js'),
      import('../vendor/three/examples/jsm/libs/meshopt_decoder.module.js')
    ]).then(async ([{GLTFLoader},{MeshoptDecoder}])=>{
      const gltf=await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(file('pond-sweets.glb'));
      for(const source of gltf.scene.children){
        if(!(source.name in poses))continue;
        source.traverse(n=>{if(!n.isMesh)return;
          const m=n.material,glass=m.name==='Aqua kanten shell';
          if(!inks.has(m)){
            // Single-pass approximation for clear jelly. No second refraction pass over the pond.
            if(glass){m.transmission=0;m.roughness=.13;m.envMapIntensity=1.35;m.side=T.FrontSide;}
            if(m.name.startsWith('Mirror ')){m.envMapIntensity=2.1;m.metalness=.52;}
            style(m,glass?.36:1,glass);
          }
          if(glass)n.renderOrder=4;
        });
        const box=new T.Box3().setFromObject(source),mid=box.getCenter(new T.Vector3()),size=box.getSize(new T.Vector3());
        const root=new T.Group();const width=Math.max(size.x,size.y,size.z);
        const obj=source.clone(true);obj.position.sub(mid);root.add(obj);root.scale.setScalar(1/width);
        templates.set(source.name,{root});
      }
      for(const q of live)install(q);
    }).catch(e=>{console.warn('Using baked pellet portraits.',e);});
    return ready;
  }
  function create(p,diameter){
    const root=new T.Group(),mount=new T.Group(),spot=new T.Mesh(plane,shadow);
    spot.renderOrder=1;root.add(spot,mount);scene.add(root);
    const q={root,mount,spot,type:p.type,id:p.id,diameter,detailed:false};
    live.add(q);
    if(templates.has(p.type))install(q);
    else{mount.add(portrait(p.type));warm();}
    tick(q,p,0,true);return q;
  }
  function tick(q,p,t,reduced){
    const fall=Math.min(1,p.age/.25),air=1-fall*fall;
    const after=Math.max(0,p.age-.25),settle=reduced?0:Math.sin(after*15)*Math.exp(-after*5);
    const bob=reduced?0:.015*Math.sin(t*3+p.id),w=q.diameter;
    q.root.position.set(p.x,0,p.z);
    q.mount.position.y=.14*w+.77*air+.055*settle+bob-.105*(1-opacity);
    q.mount.scale.setScalar(w*(1+.14*air));
    if(q.detailed){
      const orient=.52*Math.sin(p.id*2.39)+(q.type==='disco'&&!reduced?.46*after:0);
      q.mount.rotation.set(poses[p.type]+(reduced?0:.48*air-.15*settle),orient,.12*Math.sin(p.id)+(reduced?0:.12*settle+.05*Math.sin(t*2+p.id)),'YXZ');
    }
    q.spot.position.set(.035+.13*air,.018,.019+.09*air);
    q.spot.scale.set(w*(1.28+.5*air),1,w*(.97+.5*air));
  }
  return {warm,create,tick,fade(a){opacity=a;for(const [m,s] of inks)updateMaterial(m,s);},
    remove(q){live.delete(q);scene.remove(q.root);}};
}
