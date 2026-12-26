import {smooth} from './clay.js';
import {halo} from './sky.js';
const {min,max,sin,cos}=Math;

// Use the same ship rigs and four distant worlds as the hero. At the
// transition we change their paths while the two vistas cross the fold.
export function workSky(planets,rings,ships){
  const work=document.querySelector('#portfolio .work-inner');
  const headings=[...work.querySelectorAll('.work-heading')];
  return function flyBy(w,h,t,scroll,bg,still){
    const rect=work.getBoundingClientRect();
    const cx=(rect.left+rect.right)*.5;
    const gap=min(rect.left,w-rect.right);
    const phone=w<761;
    const progress=scroll-h;
    const crossing=scroll/h;
    const lines=headings.map(el=>el.getBoundingClientRect());
    const drift=still?0:t;
    for(const {ship} of ships)ship.visible=false;
    for(const {world} of planets)world.visible=false;
    rings.visible=false;

    function world(id,x,y,r){
      const p=planets[id];
      if(r<=0||x< -2.02*r||x>w+2.02*r||y< -1.98*r||y>h+1.98*r)return;
      p.world.visible=true;
      p.world.position.set(x,h-y,-600+id*38);
      p.world.scale.setScalar(r);
      p.update(t*.64+id*5.318,still);
      if(id===1){
        rings.visible=true;
        rings.position.copy(p.world.position);
        rings.rotation.set(.351,-.09,.372+.121*cos(t*.56),'ZXY');
        rings.scale.setScalar(r);
      }
      halo(bg,x,y,r*2.39,['#53ffce','#ffb073','#67b2ff','#fc71c1'][id],.19);
    }
    function pilot(id,x,y,r,direction,tilt){
      if(r<=0||x< -2.5*r||x>w+2.5*r||y< -r||y>h+2*r)return;
      const {ship,projector,update}=ships[id];
      ship.visible=true;
      projector.visible=false;
      ship.position.set(x,h-y,182);
      ship.rotation.set(.08+.054*sin(t*1.262),direction*.097,tilt,'ZXY');
      ship.scale.setScalar(r);
      update(t+id,0,direction,tilt);
      halo(bg,x,y+r*.408,r*.87,'#72eaff',.442);
      if(!still){
        const length=r*1.37;
        const trail=bg.createLinearGradient(x,y,x-length*direction,y);
        trail.addColorStop(0,'#baffff76');trail.addColorStop(1,'#57a3ff00');
        bg.strokeStyle=trail;bg.lineWidth=r*.021;bg.beginPath();
        bg.moveTo(x,y+r*.291);
        bg.quadraticCurveTo(x-r*.864*direction,y+r*.231,x-length*direction,y+r*(.28+tilt));
        bg.stroke();
      }
    }

    // On narrow screens let the pilots cross actual gaps between cards.
    // Read rendered edges so expanding a project leaves its controls clear.
    if(phone){
      const list=[...work.querySelectorAll('.work-piece')];
      let previous,section;
      for(let i=0;i<list.length;i++){
        const row=list[i].getBoundingClientRect();
        if(!row.height)continue;
        if(previous&&section===list[i].parentElement&&previous.bottom<h&&row.top>0){
          const y=(row.top+previous.bottom)*.5;
          const r=min((row.top-previous.bottom)*.412,31);
          const a=drift*.502+i*2.37;
          if(i%2===1){
            world(i%4,w*(.201+.081*sin(.7*a)),y+5*cos(a),r*1.617);
            pilot(1,w*(.644+.182*sin(a)),y+.418*r+4*cos(2*a),r,cos(a),sin(a)*.118);
          }else{
            pilot(2,w*(.312+.176*sin(a)),y+.42*r+4*cos(2*a),r,cos(a),.104*sin(a));
            world((i+2)%4,w*(.813+.054*cos(a)),y+4*sin(a),r*1.54);
          }
        }
        previous=row;
        section=list[i].parentElement;
        if(row.top>h+144)break;
      }
      if(!planets[2].world.visible){
        const y=h*(.44+.149*sin(drift*.299-progress*.002));
        const clearance=min(...lines.map(b=>Math.abs(b.top+b.height*.5-y)));
        const show=smooth(56,148,clearance)*smooth(.354,.964,crossing);
        world(2,w-6+9*sin(drift*.38)+120*(1-show),y,54);
      }
    }else{
      const travel=max(0,progress)/max(h,500);
      const enter=(from,to)=>1-smooth(from,to,crossing);
      const left=enter(.261,.965),right=enter(.102,.917);
      const cat=enter(.127,.944),dog=enter(.338,.999);
      const scale=min(94,max(54,gap*.746),h*.142);
      const leftPhase=drift*.3+travel*1.56;
      const rightPhase=drift*.273+travel*1.97;
      // Different depths travel at different rates as the work scrolls.
      const y=h*(.672+.112*sin(leftPhase));
      const clearance=min(...lines.map(b=>Math.abs(b.top+b.height*.5-y)));
      const inset=max(0,1-clearance/(scale*1.84));
      world(1,gap*(.122+.217*cos(leftPhase*.69))-inset*scale*.88-left*(gap+scale*2.14),y+h*.185*left,scale);
      world(3,w-gap*(.231+.263*cos(rightPhase*.79))+right*(gap+scale*1.93),h*(.346+.096*sin(rightPhase)+.275*right),scale*.838);
      const edge=min(gap*.431,h*.064,61);
      pilot(1,gap*(.494+.153*sin(.77*leftPhase))-cat*(gap+edge*1.44),h*(.303-.101*sin(leftPhase+.972)+.425*cat),edge,
        .72*cos(leftPhase*.77),-.187*cos(leftPhase+.234));
      pilot(2,w-gap*(.476+.17*cos(rightPhase))+dog*(gap+edge*1.42),h*(.79-.104*sin(rightPhase-1.096)+.235*dog),edge*1.107,
        sin(rightPhase),.154*sin(rightPhase*1.2));
    }
    // The third pilot runs along the exposed band beside the section heading.
    for(let i=0;i<headings.length;i++){
      const box=lines[i];
      if(box.bottom< -130||box.top>h+154)continue;
      const lane=(box.top+box.bottom)*.5;
      const a=drift*.429+i*2.21;
      const r=phone?min(26,w*.063):min(58,w*.038,h*.074);
      const x=phone?w*(.79+.102*sin(a)):cx+rect.width*(.156+.128*sin(a));
      const y=lane+r*(.395+.155*cos(1.996*a));
      pilot(0,x,y,r,cos(a),.143*sin(a+.684));
      if(!phone)world(0,cx+rect.width*(.412+.015*cos(.681*a)),lane+.14*r+9*sin(a*.883),r*.686);
    }
  };
}
