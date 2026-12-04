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
       float off=d/scale-front;
       if(off<.17&&off>-.53){
         // Two crests with a shaded trough: the light bends on the curved
         // surface, then the shorter trailing waves disperse and fade.
         float width=.036+.014*age;
         vec3 u=(off+vec3(0.,.17+.032*age,.34+.05*age))/width;
         vec3 rings=exp(-u*u);
         float gain=-r.w*smoothstep(.0,.12,age)*(1.-smoothstep(.30,2.55,age));
         float crest=dot(rings,vec3(1.,.59,.24))*gain;
         float v=(off+.08)/width,trough=exp(-v*v)*gain;
         ringLight+=crest*(.68+.32*dot(dir,vec2(-.72,-.69)));
         ringShade+=trough;
         push+=dir*(crest-trough)*.16;
       }
     }else{
       float off=d-age*1.04,env=r.w*exp(-abs(off)*6.4)*(1.-age/2.7);
       push+=dir*env*.092*sin(off*30.);foam+=env*.16*(.5+.5*cos(off*42.));
     }
   }
 }
`;
