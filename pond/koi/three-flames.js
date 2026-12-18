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

// The base stays attached to the moving flank. A bent, tapered sheet curls
// behind the tail instead of rotating a billboard toward the camera.
export function flameSprite(){
  const uniforms={...assets(),age:{value:0},gain:{value:0},span:{value:1},bend:{value:0},wag:{value:0}};
  const mat=new T.ShaderMaterial({transparent:true,depthWrite:false,side:T.DoubleSide,uniforms,
    vertexShader:`uniform float span,gain,bend,wag; varying vec2 v;
    void main(){
      v=uv;
      float u=v.y,axial=.035+u*1.12;
      float a=min(.92,(.44+axial)/1.06);
      float sweep=a*a*(.127*sin(wag-a*5.3)-.18*bend);
      float drift=mix(sweep,-.40*bend,smoothstep(.24,.96,u));
      float width=(.78+.20*u)*(v.x-.5);
      vec3 pos=vec3(width+drift,.047+.105*u,-axial*(.8+.2*gain));
      gl_Position=projectionMatrix*modelViewMatrix*vec4(pos*span,1.);
    }`,
    fragmentShader:`uniform float age,gain; uniform sampler2D voronoi,perlin,ramp; varying vec2 v;
    void main(){
      float t=age,u=v.y;
      vec2 uv=vec2(v.x*1.32,u*.84-t*.66);
      vec2 eddy=texture2D(perlin,uv*.56+vec2(.04*t,0.)).rg-.5;
      vec2 noise=texture2D(perlin,uv*1.77+eddy*.59).rg-.5;
      vec2 wind=eddy+noise*.46;
      float x=(v.x-.5)+(.16+.58*u)*wind.x+.078*u*sin(7.*t-10.*u);
      // Shear small cells into filaments. Cool openings split the flame
      // into separate tongues, with the hottest light close to the fish.
      vec2 ribbons=vec2(x*3.2+.5,u*.68-t*.72)+wind*.76;
      float cell=texture2D(voronoi,ribbons).r;
      float grain=texture2D(perlin,ribbons*vec2(2.4,1.35)-vec2(0.,.39*t)).r;
      float fuel=cell*.51+grain*.49;
      float root=smoothstep(.0,.135,u);
      float heat=1.-u*1.13-abs(x)*3.05+.41*wind.y;
      float fire=heat+1.12*(fuel-.50);
      float s=max(.045,fwidth(fire));
      float edges=smoothstep(-.06-s,.32+s,fire);
      float tips=smoothstep(.24,.73,fuel-u*.13);
      float core=exp(-62.*x*x)*(1.-smoothstep(.09,.61,u));
      float glow=exp(-17.*x*x-4.*u*u);
      float lip=1.-smoothstep(.0,.09+s,abs(fire-.27));
      float shade=clamp(.11+.54*fire+.21*tips+.25*core+.2*lip,0.,1.);
      vec3 flame=texture2D(ramp,vec2(shade,.5)).rgb;
      flame=flame*vec3(1.64,.92,.56)+vec3(.81,.43,.11)*core*tips;
      float alpha=(edges*(.16+.66*tips)+lip*.21+core*.21)*root;
      alpha=clamp(alpha+glow*.105,0.,.86)*gain*smoothstep(0.,.065,u);
      alpha*=(1.-smoothstep(.76,.995,u))*(1.-smoothstep(.34,.49,abs(v.x-.5)));
      if(alpha<.002)discard;
      gl_FragColor=vec4(flame,alpha);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`});
  mat.forceSinglePass=true;
  const mesh=new T.Mesh(new T.PlaneGeometry(1,1,1,24),mat);
  mesh.visible=false;mesh.renderOrder=7;mesh.frustumCulled=false;
  return mesh;
}
