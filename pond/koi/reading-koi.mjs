// These fish live at fixed places in the document. Moving the camera never
// resets their phase, even when a project opens and pushes another section down.
export const varieties=[
  {name:'Ki Utsuri',skin:6,form:1,fin:'#cdb26e',fold:'#aaa071'},
  {name:'Shiro Bekko',skin:7,form:3,fin:'#d9d4c9',fold:'#b1a89e'},
  {name:'Ochiba Shigure',skin:8,form:5,fin:'#ada499',fold:'#899399'},
];
export function readingLanes(doc,bounds,offset,rx,rz){
  const lanes=[],px=2*rx/bounds.width,pz=2*rz/bounds.height;
  const rect=el=>el?.getBoundingClientRect();
  function add(key,r,y,lo,hi,variety,phase,height,scale=1){
    if(!r?.width)return;
    const x1=r.left+r.width*lo,x2=r.left+r.width*hi;
    lanes.push({key,variety,phase,cx:((x1+x2)/2-bounds.left)*px-rx,dx:(x2-x1)*px/2,
      cz:(y-bounds.top+offset)*pz-rz,dz:height*pz,length:scale*Math.min(1.88,Math.max(.92,Math.min(bounds.width*.138,115)*px)),
      speed:.12+(.5+.5*Math.sin(6.48*phase))*.054});
  }
  for(const [i,id] of ['work-heading','ai-heading','resume-heading'].entries()){
    const el=doc.getElementById(id),r=rect(el?.closest('.work-inner,.work-section')),h=rect(el);
    if(!h?.height||!r?.width)continue;
    const y=h.top+h.height*.46,phase=.36+2.27*i;
    add(id,r,y,.63,.89,i,phase,Math.min(14,h.height*.20),1.03);
    if(r.width>680){
      const leader=lanes[lanes.length-1];
      add(id+'-companion',r,y+Math.min(h.height*.50,23),.52,.78,(i+1)%3,phase-.09,9,.68);
      lanes[lanes.length-1].speed=leader.speed;
    }
  }
  for(const [k,id] of ['work-list','ai-list','all-project-list'].entries()){
    const list=doc.getElementById(id),r=rect(list);if(!r?.height)continue;
    const cards=[...list.children].filter(el=>el.classList.contains('work-piece'));
    for(let i=1;i<cards.length;i++){
      const a=rect(cards[i-1]),b=rect(cards[i]);if(!a.height||!b.height)continue;
      const n=i+k,left=n%2===0;
      add(cards[i].id+'-approach',r,(a.bottom+b.top)/2,left?.13:.50,left?.52:.86,
        (n+k)%3,2.09*n+k+.83,Math.min(13,Math.max(4,(b.top-a.bottom)*.15)),.91);
    }
  }
  return lanes;
}
export function swimLane(v,t,out){
  const a=t*v.speed+v.phase,sa=Math.sin(a),ca=Math.cos(a);
  // A soft figure eight gives the returning fish a different line through the water.
  out.x=v.cx+v.dx*sa;out.z=v.cz+v.dz*Math.sin(2*a+.31);
  out.heading=Math.atan2(v.dx*ca,2*v.dz*Math.cos(2*a+.31));
  out.y=-.22+.036*Math.sin(a*2+v.phase);
  return out;
}
