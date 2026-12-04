import * as T from 'three';
import {waterField} from './water-field.js';
import {waterLight,mealDistortion} from './interaction-fx.js?v=heat-2';
import {lightGLSL} from './daylight.js?v=rays-1';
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
   vec2 st=p*.23+.055*vec2(sin(p.y*.6),sin(p.x*.73));
   vec3 rock=texture2D(stone,st).rgb;
   vec3 alt=texture2D(stone,mat2(.79,-.61,.61,.79)*st*.72+.29).rgb;
   rock=mix(rock,alt,smoothstep(.2,.79,fb(p*.20)));
   vec2 left=(f-vec2(-.60,-.60))/vec2(.64,.57),right=(f-vec2(.98,.62))/vec2(.51,.70);
   float pockets=exp(-dot(left,left))+.81*exp(-dot(right,right));
   // Alternating gravel shelves follow the banks beyond the opening pool.
   float channel=smoothstep(.85,1.45,f.y);
   float shore=.75*sin(1.75*f.y-1.)+.12*cos(3.7*f.y);
   float shoal=exp(-pow((f.x-shore)/.49,2.))*(.48+.48*pow(cos(2.4*f.y-.7),2.));
   pockets+=channel*(.12+shoal);
   float shallow=smoothstep(.09,1.,pockets+.16*windowLight(f)+.21*(fb(p*.45)-.5));
   float shafts=.78+.22*fb(vec2(p.x-p.y*.54,p.y*.2)*1.7+tm*.022);
   vec3 deep=mix(vec3(.003,.024,.031),vec3(.008,.065,.066),fb(p*.39));
   vec3 lit=rock*vec3(.67,.91,.60)*(.82+sun*1.25);
   vec3 color=mix(deep,lit, .014+.86*shallow)*(.62+.48*sun);
   color+=vec3(.008,.074,.053)*sun*shafts*(.25+.7*shallow);
   float lace=causticAt(p,tm);
   color+=vec3(.26,.34,.16)*lace*sun*shafts*(.033+shallow*.91);
   float beam=sunAt(p,-wp.y);
   color+=beam*(color*vec3(.40,.28,.10)+(.025+lace*.31)*vec3(1.,.78,.40));
   gl_FragColor=vec4(color,1.);
 }`;
export const surfaceShader=lightGLSL+`
uniform vec4 mealLight[6],mealPose[6];uniform float musicPulse;uniform vec4 ripples[12];uniform sampler2D submerged,ink;uniform vec2 pixels,nameSpan,nameOrigin;uniform float nameTop,still;
uniform sampler2D bedDepth;uniform vec3 viewRay;uniform float wake;
void main(){
 vec2 p=wp.xz,f=frameAt(p);float t=tm;
 ${waterField}
 // Low curved wave fronts catch the light at the banks as the visitor moves.
 // Keep the centre quiet so the lettering, fish and video remain readable.
 float swell=sin(4.2*p.y+2.6*abs(p.x)+.56*sin(p.x)-sign(wake)*2.1*t);
 float bank=smoothstep(.36,.91,abs(f.x))*abs(wake);
 foam+=bank*.13*smoothstep(.76,1.,swell);
 vec2 n=slope+push+bank*.047*swell*vec2(sign(p.x)*.52,1.);
 ${mealDistortion}
 vec2 at=gl_FragCoord.xy/pixels;
 vec2 refractUV=(n+push*.65+heatBend)*vec2(-1.,1.)*.105/max(extent,vec2(.1))*(1.-.8*still);
 vec2 below=clamp(at+refractUV,.0001,.9999);
 vec3 under=texture2D(submerged,below).rgb;
 vec2 reflectUV=f+vec2(n.x*.53,n.y*.44)+.013*vec2(sin(f.y*8.+t*.19),cos(f.x*6.-t*.12));
 float opening=canopyAt(reflectUV,1.05);
 float shade=1.-canopyAt(f+vec2(.035,.05),2.5);
 float light=windowLight(f);float shine=clamp(.46+.54*dot(n,normalize(vec2(-.65,-.7)))*6.9,0.,1.);
 vec3 reflected=mix(vec3(.018,.050,.040),vec3(.31,.53,.58),opening);
 // Warm reflected sky and a narrow lane of broken sunlight in the upper left.
 vec2 gl=f-vec2(-.55,-.59);float lane=exp(-pow((gl.x-gl.y*.56)/.36,2.)-gl.y*gl.y/.53);
 float bankLight=exp(-pow((f.x-.79*sin(f.y*1.75-1.))/.41,2.))*pow(.5+.5*cos(f.y*2.4),2.);
 lane+=.76*smoothstep(1.,1.55,f.y)*bankLight;
 reflected=mix(reflected,vec3(.99,.77,.44),lane*.54*opening);
 vec3 color=under*(1.-.23*shade)+reflected*(.031+.050*shine+.044*shade);
 float spec=pow(shine,17.)*lane*opening;
 color+=vec3(1.0,.76,.39)*(spec*1.35+pow(shine,4.)*lane*.055);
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
 vec2 uv=.5+(p-nameOrigin+(1.-still)*(slope*.12+push))*vec2(1.,-1.)/nameSpan;
 float txt=texture2D(ink,clamp(uv,0.,1.)).a*step(nameTop,1.-gl_FragCoord.y/pixels.y);
 color=mix(color,mix(vec3(1.08,1.00,.80),vec3(1.28,1.16,.93),shine),txt*.96);
 gl_FragColor=vec4(color,1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}`;
