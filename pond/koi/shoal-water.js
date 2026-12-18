import * as T from 'three';

// Both effects live in the submerged pass, so the existing water surface
// refracts them with the fish. No screen-sized shadow map or extra camera.
function layer(under,geometry,capacity,fragmentShader,vertex,uniforms={}){
  geometry.rotateX(-Math.PI/2);
  geometry.setAttribute('pose',new T.InstancedBufferAttribute(new Float32Array(capacity*4),4).setUsage(T.DynamicDrawUsage));
  const material=new T.ShaderMaterial({
    transparent:true,depthWrite:false,uniforms,fragmentShader,
    vertexShader:`
      attribute vec4 pose;
      varying vec2 local;
      varying vec4 motion;
      void main(){
        local=position.xz;
        motion=pose;
        vec3 v=position;
        ${vertex}
        gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(v,1.);
      }`
  });
  const mesh=new T.InstancedMesh(geometry,material,capacity);
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  mesh.frustumCulled=false;
  mesh.count=0;
  under.add(mesh);
  return mesh;
}

// Project a soft, tapered silhouette down the refracted sun direction.
// The strip follows the same bend as the fish. Its edges soften with distance.
function shadows(under,capacity){
  const mesh=layer(under,new T.PlaneGeometry(1.14,1.68,1,28),capacity,`
    varying vec2 local;
    varying vec4 motion;
    void main(){
      float x=abs(local.x),z=local.y;
      float blur=motion.z;
      float width=.142*(1.-smoothstep(.06,.51,.12-z));
      float nose=max(z-.28,0.);
      float d=length(vec2(x,nose*.89+max(-z-.39,0.)))-width;
      float fins=length(vec2(max(0.,x-.17),(z-.13)*1.3))-.056;
      float tail=length(vec2(x*.72,(z+.504)*.62))-.058;
      float umbra=1.-smoothstep(-blur*.66,blur,d);
      float soft=1.-smoothstep(-blur,blur*1.72,min(d,min(fins,tail)));
      gl_FragColor=vec4(.003,.012,.013,(.32*umbra+.18*soft)*motion.w);
    }`,`
      float u=clamp((.44-v.z)/1.06,0.,1.);
      v.x+=u*u*(.145*sin(pose.x-u*5.3)-.19*pose.y);`);
  mesh.renderOrder=1;
  return mesh;
}

// A shallow swimmer lifts a bow wave that breaks into glints at the shoulders.
// Shade only the small patches over those fish, leaving deep water undisturbed.
function bows(under,capacity,day){
  const mesh=layer(under,new T.PlaneGeometry(1.14,1.14),capacity,`
    uniform sampler2D foldMap;
    uniform float clock;
    varying vec2 local;
    varying vec4 motion;
    void main(){
      float x=abs(local.x);
      vec2 wind=texture2D(foldMap,local*vec2(1.19,.86)+vec2(motion.x,.105*clock)).gb-.5;
      float wing=sqrt(x*x+.016)-.1265;
      float front=.450-wing*(1.12+.23*motion.w)-.71*x*x;
      float d=local.y-front+.046*wind.x+.009*sin(motion.y+7.*local.x);
      float spread=.010+.033*x;
      vec3 v=(d+vec3(0.,.032,.079+.046*x))/spread;
      vec3 crests=exp(-v*v);
      float light=crests.x+.42*crests.z;
      float shade=crests.y;
      float gain=motion.z*(1.-smoothstep(.08,.48,x))*(.09+.91*smoothstep(-.18,.21,wind.y));
      vec3 tint=mix(vec3(.004,.026,.032),vec3(.70,.89,.80),light/max(.001,light+shade));
      gl_FragColor=vec4(tint,gain*(.16*light+.25*shade));
    }`,'v.z+=.04;local.y=v.z;',{foldMap:day.foldMap,clock:day.clock});
  mesh.renderOrder=2;
  return mesh;
}

export function shoalWater(under,day){
  const transform=new T.Object3D();
  const crests=bows(under,6,day);
  let shade=shadows(under,24);

  function place(layer,x,y,z,a,b,c,d){
    const index=layer.count++;
    transform.position.set(x,y,z);
    transform.updateMatrix();
    layer.setMatrixAt(index,transform.matrix);
    layer.geometry.attributes.pose.setXYZW(index,a,b,c,d);
  }
  function finish(mesh){
    mesh.visible=mesh.count>0;
    if(!mesh.visible)return;
    mesh.instanceMatrix.needsUpdate=true;
    mesh.geometry.attributes.pose.needsUpdate=true;
  }
  function project(f,y,heading){
    transform.rotation.y=heading;
    transform.scale.setScalar(f.length);
    const depth=Math.max(.05,1.22+y);
    const blur=T.MathUtils.clamp(.18*depth/f.length,.065,.19);
    place(shade,f.x+.56*depth,-1.207,f.z+.52*depth,f.wag,f.bend,blur,1.-.24*depth);
  }
  return (home,visitors,reduced)=>{
    const total=home.length+visitors.length;
    if(total>shade.instanceMatrix.count){
      under.remove(shade);shade.dispose();shade.geometry.dispose();shade.material.dispose();
      shade=shadows(under,total*2);
    }
    shade.count=crests.count=0;
    for(const f of home){
      const y=f.depth+(f.lift||0)+(f.floatDepth||0);
      project(f,y,f.h+(f.yaw||0));
      if(reduced)continue;
      const speed=T.MathUtils.clamp(f.speed/1.45,0,1);
      const rise=T.MathUtils.smoothstep(y+.08*f.length,-.28,-.028);
      const gain=rise*Math.sqrt(speed);
      if(gain>.025)place(crests,f.x,.002,f.z-.26*y,f.id*.171,f.wag,gain,speed);
    }
    for(const f of visitors)project(f,f.model.position.y,f.h);
    finish(shade);finish(crests);
  };
}
