// Both lists use the same long-form notes. Only one card is open at a time.
export function installRoleDetails(panel){
  const jobs=new Map(),anchors=[...document.querySelectorAll('.about-jobs [data-role-details]')];
  for(const row of panel.querySelectorAll('.job')){
    jobs.set(row.dataset.job,row);
    const button=document.createElement('button');
    button.type='button';button.className='job-open';button.dataset.roleDetails=row.dataset.job;
    button.setAttribute('aria-label','Details for '+row.querySelector('.job-role').textContent+' at '+row.querySelector('h3').textContent);
    row.append(button);anchors.push(button);row.querySelector('.job-notes').hidden=true;
  }
  const popup=document.createElement('aside');popup.id='role-details-card';popup.className='role-popover';
  popup.setAttribute('aria-labelledby','role-detail-title');popup.tabIndex=-1;popup.hidden=true;
  popup.innerHTML='<button class="role-dismiss" type="button" aria-label="Close role details">×</button><p class="role-place"></p><h3 id="role-detail-title"></h3><div class="role-notes"></div>';
  document.body.append(popup);
  let active=null,pinned=false,timer,keyboard=false,restoring=false;
  const hover=matchMedia('(any-hover:hover)');
  function clear(){clearTimeout(timer);}
  function close(returnFocus=false){
    clear();if(!active)return;
    const was=active;active=null;pinned=false;popup.hidden=true;
    was.setAttribute('aria-expanded','false');
    if(returnFocus){restoring=true;was.focus({preventScroll:true});restoring=false;}
  }
  function position(){
    if(!active)return;
    const r=active.getBoundingClientRect(),p=popup.getBoundingClientRect(),gap=7,pad=10;
    const right=active.closest('.job')?panel.getBoundingClientRect().right-1:r.right+gap;
    let x,y;
    if(right+p.width<=document.documentElement.clientWidth-pad){x=right;y=r.top-8;}
    else if(r.left-gap-p.width>=pad){x=r.left-gap-p.width;y=r.top-8;}
    else{x=r.left;y=r.bottom+gap+p.height<=innerHeight-pad?r.bottom+gap:r.top-gap-p.height;}
    popup.style.left=Math.max(pad,Math.min(x,document.documentElement.clientWidth-p.width-pad))+'px';
    popup.style.top=Math.max(pad,Math.min(y,innerHeight-p.height-pad))+'px';
  }
  function show(a){
    clear();if(active===a)return;
    close();const row=jobs.get(a.dataset.roleDetails);if(!row)return;
    active=a;a.setAttribute('aria-expanded','true');
    popup.querySelector('.role-place').textContent=row.querySelector('h3').textContent+' · '+row.querySelector('header p').textContent;
    popup.querySelector('h3').textContent=row.querySelector('.job-role').textContent;
    popup.querySelector('.role-notes').replaceChildren(...[...row.querySelector('.job-notes').children].map(n=>n.cloneNode(true)));
    popup.hidden=false;popup.scrollTop=0;position();
  }
  function later(){
    clear();if(!pinned)timer=setTimeout(()=>{if(!popup.matches(':hover')&&!(keyboard&&(document.activeElement===active||popup.contains(document.activeElement))))close();},230);
  }
  for(const a of anchors){
    a.setAttribute('aria-expanded','false');a.setAttribute('aria-controls',popup.id);
    a.addEventListener('pointerenter',e=>{if(hover.matches&&e.pointerType==='mouse')show(a);});
    a.addEventListener('pointerleave',later);
    a.addEventListener('focus',()=>{if(keyboard&&!restoring)show(a);});
    a.addEventListener('click',e=>{
      if(active===a&&pinned){close();return;}
      show(a);pinned=true;if(!e.detail)popup.focus({preventScroll:true});
    });
  }
  popup.addEventListener('pointerenter',clear);popup.addEventListener('pointerleave',later);
  popup.querySelector('.role-dismiss').addEventListener('click',()=>close(true));
  document.addEventListener('pointerdown',e=>{
    keyboard=false;
    if(active&&!popup.contains(e.target)&&!active.contains(e.target))close();
  },true);
  document.addEventListener('focusin',e=>{
    if(active&&active!==e.target&&!popup.contains(e.target))close();
  });
  document.addEventListener('keydown',e=>{
    keyboard=true;
    if(e.key==='Escape'&&active){
      e.preventDefault();e.stopPropagation();close(popup.contains(document.activeElement));
    }
  },true);
  document.addEventListener('scroll',e=>{if(active&&!popup.contains(e.target))close();},true);
  window.addEventListener('resize',position);
  return close;
}
