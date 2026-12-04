import * as T from 'three';

// Three gaps in the overhanging leaves, ending at the matching lit patches
// on the surface. Only draw their projected width, with no full-screen haze.
export function airlight(scene, camera, sunPosition, time){
  const openings=[
    // water x, water z, distance to source, half-width, relative density
    [-.47,-.22,1.05,.049,.092],
    [-.31,-.36,.84,.027,.071],
    [.36,-.43,.79,.035,.084],
  ];
  const toSun=sunPosition.clone().normalize();
  const sight=camera.getWorldDirection(new T.Vector3());
  const across=new T.Vector3().crossVectors(sight,toSun).normalize();
  const geo=new T.BufferGeometry(),positions=new Float32Array(3*4*openings.length);
  const uvs=[],density=[],indices=[];
  for(const [i,gap] of openings.entries()){
    uvs.push(-1,0,1,0,-1,1,1,1);
    density.push(...Array(4).fill(gap[4]));
    const n=i*4;indices.push(n,n+1,n+2,n+2,n+1,n+3);
  }
  geo.setAttribute('position',new T.BufferAttribute(positions,3));
  geo.setAttribute('uv',new T.Float32BufferAttribute(uvs,2));
  geo.setAttribute('density',new T.Float32BufferAttribute(density,1));
  geo.setIndex(indices);
  const mat=new T.ShaderMaterial({
    uniforms:{sunTime:time},transparent:true,depthTest:true,depthWrite:false,side:T.DoubleSide,
    vertexShader:`attribute float density;varying vec2 beam;varying float strength;
      void main(){beam=uv;strength=density;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`uniform float sunTime;varying vec2 beam;varying float strength;
      void main(){
        float t=beam.y;
        float x=beam.x+.063*sin(t*8.+sunTime*.18+strength*137.);
        float edge=1.-smoothstep(.04,1.,abs(x));
        float ends=smoothstep(.0,.37,t)*(1.-smoothstep(.72,1.,t));
        float air=.86+.14*cos(t*7.+sunTime*.15+strength*189.);
        gl_FragColor=vec4(vec3(.91,.79,.56),strength*edge*edge*ends*air);
        #include <colorspace_fragment>
      }`,
  });
  mat.forceSinglePass=true;
  const mesh=new T.Mesh(geo,mat);mesh.renderOrder=4;scene.add(mesh);
  return function resize(rx,rz){
    const scale=Math.min(rx,rz),pt=new T.Vector3();
    openings.forEach(([x,z,length,width],i)=>{
      for(let k=0;k<4;k++){
        const top=k>=2?1:0,sign=k%2?1:-1;
        pt.set(x*rx,.015,z*rz).addScaledVector(toSun,top*length*scale)
          .addScaledVector(across,sign*width*scale*(top?.63:1.35));
        pt.toArray(positions,(i*4+k)*3);
      }
    });
    geo.attributes.position.needsUpdate=true;geo.computeBoundingSphere();
  };
}
