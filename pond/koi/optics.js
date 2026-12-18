import * as T from 'three';
import {waterField} from './water-field.js?v=tide-1';
import {waterLight,mealDistortion} from './interaction-fx.js?v=plume-1';
import {lightGLSL} from './daylight.js?v=shoal-1';
export function optics(renderer){
  const target=new T.WebGLRenderTarget(1,1,{type:renderer.extensions.has('EXT_color_buffer_float')?T.HalfFloatType:T.UnsignedByteType,minFilter:T.LinearFilter,magFilter:T.LinearFilter,depthBuffer:true,stencilBuffer:false});
  target.depthTexture=new T.DepthTexture(1,1,T.UnsignedIntType);
  target.texture.colorSpace=T.LinearSRGBColorSpace;target.texture.generateMipmaps=false;
  const out=new T.Vector2(),viewRay=new T.Vector3();return {texture:target.texture,depth:target.depthTexture,viewRay,size:out,resize(w,h){out.set(w,h).multiplyScalar(renderer.getPixelRatio()).floor();target.setSize(out.x,out.y);},
    draw(under,surface,camera){camera.getWorldDirection(viewRay).multiplyScalar(camera.far-camera.near);renderer.setRenderTarget(target);renderer.render(under,camera);renderer.setRenderTarget(null);renderer.render(surface,camera);}};
}
// The bed and the animals are rendered to linear colour before the surface is drawn.
// A single view-dependent refraction displaces the actual submerged scene.
export const bedShader=lightGLSL+`
 uniform sampler2D stone;
 void main(){
   vec2 p=wp.xz,f=frameAt(p);float sun=poolLight(p);
   // One continuous bed, with broader, darker stones as the shelf falls away.
   // Blending two rotated photographs here produced overlapping pebbles.
   vec2 st=p*.19+.034*vec2(sin(p.y*.71),sin(p.x*.82));
   vec3 rock=texture2D(stone,st).rgb;
   vec2 left=(f-vec2(-.60,-.60))/vec2(.64,.57),right=(f-vec2(.98,.62))/vec2(.51,.70);
   float pockets=exp(-dot(left,left))+.81*exp(-dot(right,right));
   float channel=smoothstep(.85,1.45,f.y);
   float shore=.75*sin(1.75*f.y-1.)+.12*cos(3.7*f.y);
   float delta=(f.x-shore)/.49,reach=cos(2.4*f.y-.7);
   pockets+=channel*(.12+exp(-delta*delta)*(.48+.48*reach*reach));
   float silt=fb(p*.39);
   float shallow=smoothstep(.04,1.10,pockets+.13*windowLight(f)+.23*(silt-.5));
   float shafts=.78+.22*noise2(vec2(p.x-p.y*.54,p.y*.2)*1.7+tm*.022);
   vec3 deep=mix(vec3(.002,.021,.028),vec3(.006,.068,.079),silt);
   vec3 lit=rock*vec3(.66,.87,.62)*(.66+sun*1.10);
   vec3 color=mix(deep,lit,.022+.82*shallow)*(.66+.44*sun);
   color+=vec3(.005,.062,.057)*sun*shafts*(.38+.62*shallow);
   float lace=causticAt(p,tm);
   float beam=sunAt(p,-wp.y);
   // The riverbed receives concentrated light, keeping cracks dark.
   color+=beam*(color*vec3(.34,.27,.13)+vec3(.023,.019,.011));
   color+=lace*(.12+sun*shafts+.62*beam)*(color*vec3(.99,.88,.57)+vec3(.030,.051,.042));
   gl_FragColor=vec4(color,1.);
 }`;
export const surfaceShader=lightGLSL+`
uniform vec4 mealLight[6],mealPose[6];uniform float musicPulse;uniform vec4 ripples[12];uniform sampler2D submerged;uniform vec2 pixels;uniform float still;
uniform sampler2D bedDepth;uniform vec3 viewRay;uniform float wake;
void main(){
 vec2 p=wp.xz,f=frameAt(p);float t=tm;
 ${waterField}
 // The banks catch a curved wake when the camera travels. Keep the
 // wave phase continuous across reversals and the middle clear for reading.
 float bank=smoothstep(.33,.98,abs(f.x))*abs(wake);
 float across=abs(p.x)+.34*sin(p.y*1.31+t*.52);
 float crest=3.28*p.y+1.75*across+.17*sin(4.6*p.x+p.y)+.57*sin(p.x*.86)-t*.93;
 float swell=sin(crest),returnWave=sin(crest+1.11+.13*cos(across*4.));
 float glimmer=smoothstep(.64,1.,.82*swell+.28*returnWave+.63*slope.y);
 float fineCrest=smoothstep(.971,1.,returnWave)*(.44+.55*cos(p.x*2.4+p.y*1.68));
 foam+=bank*(.29*glimmer+.15*max(0.,fineCrest));
 // Capillary waves break up the glints and foliage without stirring the bed.
 vec2 fine=texture2D(foldMap,p*.45+slope*.21+vec2(.016,-.023)*t).gb-.5;
 vec2 n=slope+push+bank*.069*(swell-.58*returnWave)*vec2(sign(p.x)*.57,1.);
 ${mealDistortion}
 vec2 at=gl_FragCoord.xy/pixels;
 vec2 refractUV=(n+push*.65+heatBend)*vec2(-1.,1.)*.105/max(extent,vec2(.1))*(1.-.8*still);
 vec2 below=clamp(at+refractUV,.0001,.9999);
 vec3 under=texture2D(submerged,below).rgb;
 vec2 facets=n+.072*fine;
 vec2 reflectUV=f+vec2(facets.x*.67,facets.y*.55)+.013*vec2(sin(f.y*8.+t*.19),cos(f.x*6.-t*.12));
 float opening=canopyAt(reflectUV,1.65);
 float shade=1.-canopyAt(f+vec2(.035,.05),2.5);
 float light=windowLight(f);float shine=clamp(.46+.54*dot(facets,normalize(vec2(-.65,-.7)))*6.45,0.,1.);
 vec3 reflected=mix(vec3(.018,.050,.040),vec3(.31,.53,.58),opening);
 // Warm reflected sky and a narrow lane of broken sunlight in the upper left.
 vec2 gl=f-vec2(-.55,-.59);float u=(gl.x-gl.y*.56)/.36;
 float lane=exp(-u*u-gl.y*gl.y/.53);
 float bx=(f.x-.79*sin(f.y*1.75-1.))/.41,bz=.5+.5*cos(f.y*2.4);
 float bankLight=exp(-bx*bx)*bz*bz;
 lane+=.76*smoothstep(1.,1.55,f.y)*bankLight;
 reflected=mix(reflected,vec3(.99,.77,.44),lane*.54*opening);
 vec3 color=under*(1.-.18*shade)+reflected*(.029+.048*shine+.042*shade);
 float spec=pow(shine,23.)*lane*opening;
 color+=vec3(1.0,.76,.39)*(spec*1.12+pow(shine,4.)*lane*.055);
 // Integrate shafts only through water between the surface and the first
 // submerged object. A shallow koi interrupts the light before it reaches the bed.
 float range=max(0.,texture2D(bedDepth,below).r-gl_FragCoord.z);
 float h=min(1.28,range*-viewRay.y);
 vec2 path=viewRay.xz/max(.001,-viewRay.y)*h;
 float rayA=sunAt(p+path*.22,h*.22),rayB=sunAt(p+path*.74,h*.74);
 float scattering=(rayA+rayB)*.5*h*(.38+.62*opening);
 color+=vec3(.109,.095,.052)*scattering;
 float gleam=pow(shine,9.)*rayA*opening;
 color+=vec3(.40,.29,.14)*gleam;
 color+=foam*vec3(.19,.36,.31);
 color=color*(1.-.20*min(1.,ringShade))+vec3(.24,.36,.30)*min(1.3,ringLight);
 ${waterLight}
 gl_FragColor=vec4(color,1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}`;
