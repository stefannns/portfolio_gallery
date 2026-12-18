// Optical reference: Jehad Uddin's Liquid Refraction. Sample the pond's own
// submerged render so a bubble crossing a koi bends its markings in real time.
import * as T from 'three';
export function liquidBubbles(opt,capacity){
 const g=new T.SphereGeometry(1,28,18);
 const film=new T.InstancedBufferAttribute(new Float32Array(capacity*2),2).setUsage(T.DynamicDrawUsage);
 g.setAttribute('film',film);
 const m=new T.ShaderMaterial({transparent:true,depthWrite:false,uniforms:{bed:{value:opt.texture},dims:{value:opt.size}},
 vertexShader:`attribute vec2 film;varying vec3 N;varying vec2 F;varying vec2 pixelSpan;
 void main(){
   float phase=film.y+film.x*6.283;
   vec3 n=normal;float a=dot(n,vec3(2.1,3.3,1.8))+phase,b=dot(n,vec3(-3.6,2.2,2.4))-phase*.74;
   float h=.025*sin(a)+.016*cos(b);
   vec3 grad=.025*cos(a)*vec3(2.1,3.3,1.8)-.016*sin(b)*vec3(-3.6,2.2,2.4);
   vec3 slope=n-(grad-n*dot(grad,n))/(1.+h);
   mat3 M=mat3(instanceMatrix);
   N=normalMatrix*M*(slope/vec3(dot(M[0],M[0]),dot(M[1],M[1]),dot(M[2],M[2])));
   vec4 pos=modelViewMatrix*instanceMatrix*vec4(position*(1.+h),1.);
   gl_Position=projectionMatrix*pos;
   pixelSpan=.5*vec2(projectionMatrix[0][0],projectionMatrix[1][1])*length(M[0])/gl_Position.w;
   F=film;
 }`,
 fragmentShader:`uniform sampler2D bed;uniform vec2 dims;varying vec3 N;varying vec2 F;varying vec2 pixelSpan;
 void main(){vec3 n=normalize(N);float face=max(0.,n.z),rim=1.-face;vec2 uv=gl_FragCoord.xy/dims;
   vec2 opening=vec2(cos(F.y),sin(F.y));float cup=dot(n.xy,opening);
   float tear=1.08-2.20*smoothstep(.87,1.,F.x);float edge=tear-cup;
   float aa=max(.012,fwidth(edge));if(edge < -aa)discard;
   float seam=(1.-smoothstep(aa,aa+.12,abs(edge)))*smoothstep(.865,.92,F.x);
   vec3 bent=refract(vec3(0.,0.,-1.),n,1./1.33);
   vec2 shift=pixelSpan*bent.xy*(1.16+face*.95)/max(.35,-bent.z);
   vec2 halfPx=.5/dims;
   vec3 tr=texture2D(bed,clamp(uv+shift,halfPx,1.-halfPx)).rgb;
   tr.r=texture2D(bed,clamp(uv+shift*(1.+.065*rim),halfPx,1.-halfPx)).r;
   tr.b=texture2D(bed,clamp(uv+shift*(1.-.075*rim),halfPx,1.-halfPx)).b;
   float phase=F.y+F.x*3.4;
   // Thin film drains toward the lower edge as the sphere rises.
   vec2 currents=n.xy+vec2(.11*sin(4.*n.y+phase),.08*cos(n.x*5.-phase));
   float thickness=1.86*rim-.58*currents.y+.25*sin(currents.y*7.+currents.x*1.6+phase)
                  +.14*cos(currents.x*7.-phase);
   vec3 film=.56+.44*cos(6.28*(thickness*.64+vec3(.03,.32,.60)));
   float fres=.023+.78*pow(rim,1.7);
   // Long broken reflections of the sun and bright bank. Keep the middle clear.
   float cres=length((n.xy-vec2(-.095,.055))*vec2(.93,1.06))-.76;
   float soft=max(.035,fwidth(cres)*1.3);
   float card=exp(-cres*cres/(soft*soft))*smoothstep(.08,.77,n.y-n.x);
   float key=pow(max(0.,dot(n,normalize(vec3(-.39,.53,.76)))),110.);
   float lip=length(n.xy*vec2(1.,.97))-.903;
   float band=max(.022,fwidth(lip));
   float bounce=exp(-lip*lip/(band*band))*smoothstep(.29,.94,-n.y+.31*n.x);
   float flash=pow(max(0.,dot(n,normalize(vec3(.31,-.74,.57)))),178.);
   vec3 sky=mix(vec3(.32,.69,.75),film*1.12,.62);
   vec3 result=mix(tr,sky,fres)+film*pow(rim,.8)*.16+vec3(1.04,1.03,.91)*(card*.82+key+seam*.68);
   result+=vec3(.53,.89,1.)*(.48*bounce+.87*flash)+film*seam*.46;
   float opacity=clamp(.48+.48*rim+card+seam+bounce+flash,0.,1.)*smoothstep(-aa,aa,edge);
   gl_FragColor=vec4(result,opacity);
   #include <tonemapping_fragment>
   #include <colorspace_fragment>
 }`});
 return [g,m,capacity];
}
