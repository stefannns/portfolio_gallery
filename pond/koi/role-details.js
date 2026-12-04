import {detailReveal} from './detail-reveal.mjs';
import {phoneLayout} from './phone-layout.mjs';
// Role previews stay inside their reading surface. A tap or click can hold one open.
export function installRoleDetails(panel){
  const source=new Map(),dockButtons=[];
  for(const row of panel.querySelectorAll('.job')){
    const key=row.dataset.job,notes=row.querySelector('.job-notes'),company=row.querySelector('h3').textContent;
    source.set(key,{company,notes});notes.hidden=true;
    const button=document.createElement('button');
    button.type='button';button.className='job-open';button.dataset.roleDetails=key;
    button.setAttribute('aria-label','Details for '+row.querySelector('.job-role').textContent+' at '+company);
    row.append(button);dockButtons.push(button);
  }
  let keyboard=false;
  const hover=matchMedia('(any-hover:hover)');
  const about=document.querySelector('#resume');
  function group(host,buttons,after,id){
    const outlet=document.createElement('section');
    outlet.id=id;outlet.className='role-inline';outlet.inert=true;outlet.setAttribute('aria-hidden','true');
    outlet.innerHTML='<div class="role-clip"><div class="role-reading"><h4 class="role-organization"></h4><div class="role-passages"></div></div></div>';
    const title=outlet.querySelector('.role-organization'),passages=outlet.querySelector('.role-passages');
    title.id=id+'-heading';outlet.setAttribute('aria-labelledby',title.id);
    after.after(outlet);
    let active=null,pinned=false,leaveTimer;
    const clear=()=>clearTimeout(leaveTimer);
    function close(){
      clear();if(!active)return;
      active.setAttribute('aria-expanded','false');active=null;pinned=false;
      outlet.removeAttribute('data-open');outlet.inert=true;outlet.setAttribute('aria-hidden','true');
    }
    function show(b){
      clear();if(active===b)return;
      if(active)active.setAttribute('aria-expanded','false');
      active=b;pinned=false;b.setAttribute('aria-expanded','true');
      if(phoneLayout.matches)b.closest('.job').after(outlet);else after.after(outlet);
      const {company,notes}=source.get(b.dataset.roleDetails);title.textContent=company;
      passages.replaceChildren();let passage;
      for(const original of notes.children){
        if(!passage||original.tagName==='H4'){passage=document.createElement('div');passages.append(passage);}
        if(original.tagName==='H4'){const h=document.createElement('h5');h.textContent=original.textContent;passage.append(h);}
        else passage.append(original.cloneNode(true));
      }
      outlet.inert=false;outlet.removeAttribute('aria-hidden');outlet.setAttribute('data-open','');
    }
    for(const b of buttons){
      b.setAttribute('aria-expanded','false');b.setAttribute('aria-controls',id);
      b.addEventListener('pointerenter',e=>{if(!phoneLayout.matches&&e.pointerType==='mouse'&&hover.matches)show(b);});
      b.addEventListener('focus',()=>{if(keyboard)show(b);});
      b.addEventListener('click',()=>{if(active===b&&pinned)close();else{show(b);pinned=true;}});
    }
    phoneLayout.addEventListener('change',()=>{close();after.after(outlet);});
    host.addEventListener('pointerenter',clear);
    host.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse'&&!pinned)leaveTimer=setTimeout(()=>{if(!pinned&&!(keyboard&&host.contains(document.activeElement)))close();},180);});
    return {host,close,isOpen:()=>!!active};
  }
  const groups=[
    group(panel,dockButtons,dockButtons.at(-1).closest('.job'),'dock-role-notes')
  ];
  const aboutRoles=installAbout(about,source);
  function closeOutside(e){for(const g of groups)if(g.isOpen()&&!g.host.contains(e.target))g.close();}
  document.addEventListener('pointerdown',e=>{keyboard=false;closeOutside(e);},true);
  document.addEventListener('focusin',closeOutside);
  document.addEventListener('keydown',e=>{
    keyboard=true;
    if(e.key==='Escape'&&(aboutRoles.isOpen()||groups.some(g=>g.isOpen()))){
      e.preventDefault();e.stopPropagation();aboutRoles.close();for(const g of groups)g.close();
    }
  },true);
  return ()=>{for(const g of groups)g.close();};
}


// Each row opens independently. Reading a later role never collapses text above it.
function installAbout(card,source){
  const rows=[];
  const left=new IntersectionObserver(entries=>{
    if(entries.some(e=>!e.isIntersecting)){
      for(const row of rows)row.close(true);
      left.unobserve(card);
    }
  });
  for(const button of card.querySelectorAll('.about-jobs button')){
    const key=button.dataset.roleDetails,box=document.createElement('div');
    box.className='detail-reveal';box.id='about-notes-'+key;
    const notes=source.get(key).notes.cloneNode(true);notes.hidden=false;notes.className='about-role-copy';
    box.append(notes);button.after(box);
    const set=detailReveal(button,box),row=button.closest('li');
    let pinned=false,inside=false,focusPreview=false,leaveTimer;
    function show(){clearTimeout(leaveTimer);set(true);left.observe(card);}
    function close(instant=false){clearTimeout(leaveTimer);pinned=false;focusPreview=false;set(false,instant);}
    function leave(){
      clearTimeout(leaveTimer);
      if(!pinned&&!inside&&!focusPreview)leaveTimer=setTimeout(()=>{if(!pinned&&!inside&&!focusPreview)close();},140);
    }
    // The button and revealed text share a hover target, so reading the notes
    // does not dismiss them. Touch pointers retain explicit tap-to-toggle.
    row.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse'&&!e.buttons){inside=true;show();}});
    row.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse'){inside=false;leave();}});
    button.addEventListener('focus',()=>{if(button.matches(':focus-visible')){focusPreview=true;show();}});
    button.addEventListener('blur',()=>{focusPreview=false;leave();});
    button.addEventListener('click',()=>{if(pinned)close();else{pinned=true;show();}});
    rows.push({close,isOpen:()=>button.getAttribute('aria-expanded')==='true'});
  }
  return {isOpen:()=>rows.some(row=>row.isOpen()),close:()=>{for(const row of rows)row.close();}};
}
