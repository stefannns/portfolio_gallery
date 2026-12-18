// Shared by the pond surface, the name in the water, and the portfolio headings.
export const waterField=`
 float p1=dot(p,vec2(2.5,1.22))+t*.71+.68*sin(p.y*.91-t*.27);
 float p2=dot(p,vec2(-1.4,3.9))-t*.83+.49*sin(p.x*1.26+t*.32);
 float p3=dot(p,vec2(6.1,3.3))+sin(p1)*.62+t*.81;
 float p4=dot(p,vec2(2.3,8.4))-t*.94+.54*sin(p2);
 vec2 slope=vec2(.036,.024)*cos(p1)+vec2(-.022,.044)*cos(p2)+vec2(.028,.013)*cos(p3)+vec2(.008,.021)*cos(p4);
 vec2 push=vec2(0.);float foam=0.,ringLight=0.,ringShade=0.;
 for(int i=0;i<12;i++){
   vec4 r=ripples[i];float age=t-r.z;
   if(age>=0.&&age<2.7){
     vec2 dp=p-r.xy;float d=length(dp);vec2 dir=dp/max(.045,d);
     if(r.w<0.){
       if(still>.5)continue;
       float scale=clamp(min(extent.x,extent.y)*.22,.70,1.50);
       float front=.06+age*(1.92-.22*age);
       // Let the local wind and the incidence of light shape each crest.
       // These same offsets bend the heading ink and the submerged scene.
       float rough=dot(slope,dir);
       float off=d/scale-front+rough*.34;
       if(off<.21&&off>-.60){
         float width=.026+.017*age;
         vec3 u=(off+vec3(0.,.112+.042*age,.265+.07*age))/width;
         vec3 rings=exp(-u*u);
         float gain=-r.w*smoothstep(.0,.13,age)*(1.-smoothstep(.19,2.45,age));
         float crest=dot(rings,vec3(1.,.57,.185))*gain;
         float v=(off+.062+.028*age)/width,trough=exp(-v*v)*gain;
         float sky=.50+.32*dot(dir,vec2(-.72,-.69))+.17*sin(p1+p2)+rough;
         ringLight+=crest*(.16+.82*sky);
         ringShade+=trough*1.13;
         push+=dir*(crest-trough)*.21;
       }
     }else{
       // A bright leading crest and a much quieter return. The sun catches
       // only part of the arc, keeping repeated splashes transparent.
       float off=d-age*(1.32-.115*age)+dot(slope,dir)*.21;
       if(off<.23&&off>-.44){
         float w=.031+.017*age;
         vec3 wave=(off+vec3(0.,.068,.154+.038*age))/w;
         vec3 lobes=exp(-wave*wave);
         float env=r.w*(1.-smoothstep(.14,2.35,age))*(1.-.3*age);
         float peak=lobes.x+.36*lobes.z;
         float sun=.46+.32*dot(dir,vec2(-.70,-.71))+.21*sin(p1+p2);
         push+=dir*env*.102*(peak-lobes.y);
         ringLight+=env*peak*(.07+.26*sun);
         ringShade+=env*lobes.y*.64;
       }
     }
   }
 }
`;
