// WebGL port of Bruno Simon's three.js r185 VFX Flames example.
// Original textures and MIT notice are in materials/flames/.
import * as T from 'three';

let maps;
function assets(){
  if(maps)return maps;
  const loader=new T.TextureLoader(),noise=name=>{
    const map=loader.load(new URL('./materials/flames/'+name+'.png',import.meta.url).href);
    map.wrapS=map.wrapT=T.RepeatWrapping;
    return map;
  };
  const c=document.createElement('canvas');c.width=128;c.height=1;
  const ctx=c.getContext('2d'),ramp=ctx.createLinearGradient(0,0,128,0);
  ['#af3010','#ed4812','#ff7215','#ffad40','#ffe6a0'].forEach((c,i)=>ramp.addColorStop(i/4,c));
  ctx.fillStyle=ramp;ctx.fillRect(0,0,128,1);const gradient=new T.CanvasTexture(c);gradient.colorSpace=T.SRGBColorSpace;
  return maps={voronoi:{value:noise('voronoi')},perlin:{value:noise('perlin')},ramp:{value:gradient}};
}

// Keep the sprite in the camera plane. Its long axis points downstream in the
// actual view, even with the portfolio's nearly overhead camera.
export function flameSprite(){
  const mat=new T.ShaderMaterial({transparent:true,depthWrite:false,side:T.DoubleSide,
    uniforms:{...assets(),age:{value:0},gain:{value:0},span:{value:1}},
    vertexShader:`uniform float span,gain;varying vec2 v;
    void main(){v=uv;vec4 anchor=modelViewMatrix*vec4(0.,0.,0.,1.);
    vec2 flow=(modelViewMatrix*vec4(0.,0.,-1.,0.)).xy;flow=normalize(flow+vec2(.001,.16));
    vec2 side=vec2(flow.y,-flow.x);
    vec2 offset=span*(side*((uv.x-.5)*.88)+flow*((uv.y-.12)*1.34))*(.68+.32*gain);
    anchor.xy+=offset;
    // In this orthographic view, the lower tip of a camera-facing quad could
    // otherwise pass below the water and acquire a flat, sliced-off edge.
    anchor.z+=(span*.15*uv.y-dot(offset,viewMatrix[1].xy))/max(.15,viewMatrix[1].z);
    gl_Position=projectionMatrix*anchor;}`,
    fragmentShader:`uniform float age,gain;uniform sampler2D voronoi,perlin,ramp;varying vec2 v;
    vec2 sphere(vec2 u){vec2 d=u-.5;float r=dot(d,d);return (u+d*r*r*10.)*.6+.2;}
    void main(){
      vec2 q=sphere(v);float t=age;
      vec2 p=vec2(q.x*2.-.5,2.*q.y*q.y);
      float rise=smoothstep(0.,1.,p.y);p.x+=.2*rise*sin(10.*t-p.y*12.56637);
      float seams=(1.-smoothstep(0.,.5,1.-texture2D(voronoi,p*.5-vec2(0.,t*.5)).r))*rise;
      float shape=1.-length((p-.5)*vec2(3.,2.))-seams;
      // Weave the example's second, double-warped Perlin flame into the core.
      vec2 k=vec2(q.x*2.-.5,q.y*2.*q.y*q.y);
      k.x+=(texture2D(perlin,k-vec2(0.,t)).x-.5)*.5;
      k.x+=.2*smoothstep(0.,1.,k.y)*sin(10.*t-k.y*12.56637);
      vec2 warp=texture2D(perlin,k*.5-vec2(0.,t*.25)).xy-.5;
      k.x+=(texture2D(perlin,k+warp-vec2(0.,t*.5)).x-.5)*.5;
      float cell=smoothstep(.25,1.,1.-texture2D(voronoi,k-vec2(0.,1.5*t)).r);
      float dist=length((k-.5)*vec2(6.,1.));
      float wisp=(1.-smoothstep(.10,.49+fwidth(dist),dist))*smoothstep(.02,.55,cell)*smoothstep(0.,.4,1.-k.y);
      // Both layers travel toward the tip. Elongated openings let the moving
      // pond show through the middle as well as around the silhouette.
      vec2 drift=texture2D(perlin,vec2(p.x*.69,p.y*.61-t*.30)).rg-.5;
      vec2 threadUV=vec2(p.x*1.95,p.y*.57-t*.53)+drift*1.4;
      float veil=texture2D(voronoi,threadUV).r;
      float detail=texture2D(perlin,threadUV*1.83+vec2(.27,-t*.17)).g;
      float field=veil+(detail-.5)*1.7;
      float density=smoothstep(.24,.76,field);
      float aa=max(.018,fwidth(shape));
      float body=smoothstep(-.07-aa,.53+aa,shape);
      float thin=mix(.14,1.,density);
      float tongue=body*thin*(1.-smoothstep(.62,1.08,p.y)*.35);
      // Catch the curled edges of a few tongues with a narrow luminous rim.
      float width=max(.075,fwidth(field)*.8);
      float band=(field-.61)/width;
      float filament=exp(-band*band)*body;
      float heat=clamp(.025+.46*shape+.22*density+.20*wisp+.28*filament,0.,1.);
      vec3 color=texture2D(ramp,vec2(heat,.5)).rgb;
      float core=smoothstep(.42,.92,shape)*wisp;
      color=mix(color,vec3(1.,.84,.50),core*.53)+vec3(.70,.24,.022)*filament;
      float alpha=min(.78,tongue*.50+wisp*.22+core*.09+filament*.28)*gain;
      alpha*=smoothstep(.01,.11,v.y)*(1.-smoothstep(.86,1.,v.y));
      if(alpha<.003)discard;
      gl_FragColor=vec4(color,alpha);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`});
  const mesh=new T.Mesh(new T.PlaneGeometry(1,1),mat);mesh.visible=false;mesh.frustumCulled=false;mesh.renderOrder=7;return mesh;
}
