import {detailReveal} from './detail-reveal.mjs?v=tide-1';

// Give each role its own notes. Opening a later role never removes content above it.
export function installRoleDetails(panel){
  const dock=panel.querySelector('.experience-body'),list=document.querySelector('.about-jobs');
  const canHover=matchMedia('(any-hover:hover)');
  const aboutButtons=new Map([...list.querySelectorAll('button')].map(b=>[b.dataset.roleDetails,b]));
  const dockRows=[],aboutRows=[];
  function bind(button,notes,id,summary){
    const box=document.createElement('div');box.id=id;box.className='detail-reveal';
    notes.className='about-role-copy';box.append(notes);summary.after(box);
    const set=detailReveal(button,box);
    return {button,box,pinned:false,focused:false,open:()=>button.getAttribute('aria-expanded')==='true',
      show(){set(true);},close(instant=false){this.pinned=this.focused=false;set(false,instant);}};
  }
  for(const job of dock.querySelectorAll('.job')){
    const key=job.dataset.job,notes=job.querySelector('.job-notes'),about=aboutButtons.get(key);
    if(about)aboutRows.push(bind(about,notes.cloneNode(true),'about-notes-'+key,about));
    const summary=document.createElement('div'),button=document.createElement('button');
    summary.className='job-summary';job.prepend(summary);button.type='button';button.className='job-open';
    button.dataset.roleDetails=key;
    button.setAttribute('aria-label','Details for '+job.querySelector('.job-role').textContent+' at '+job.querySelector('h3').textContent);
    summary.append(job.querySelector('header'),job.querySelector('.job-role'),button);
    dockRows.push(bind(button,notes,'dock-notes-'+key,summary));
  }
  function group(host,rows,scroller){
    const buttons=new Map(rows.map(row=>[row.button,row]));
    let timer,lastX,lastY,inside=false,hovered;
    function clear(){clearTimeout(timer);}
    function release(){
      clear();if(inside)return;
      const previews=rows.filter(r=>r.open()&&!r.pinned&&!r.focused);
      if(!previews.length)return;
      // Near the end, shrinking past the available scroll range would drag the
      // viewport up. Wait for the reader to scroll back above the notes.
      const removable=previews.reduce((n,r)=>n+r.box.getBoundingClientRect().height,0);
      const room=scroller.scrollHeight-scroller.clientHeight-scroller.scrollTop;
      if(removable>room+2||previews.some(r=>r.box.getBoundingClientRect().top<(scroller===dock?dock.getBoundingClientRect().top:0)))return;
      previews.forEach(r=>r.close());
    }
    function later(){clear();timer=setTimeout(release,145);}
    host.addEventListener('pointermove',e=>{
      if(e.pointerType!=='mouse'||e.buttons||!canHover.matches)return;
      if(e.clientX===lastX&&e.clientY===lastY)return;
      lastX=e.clientX;lastY=e.clientY;inside=true;
      const row=buttons.get(e.target.closest('button[data-role-details]'));
      if(hovered===row)return;
      hovered=row;clear();
      // Crossing the first jobs on the way to a later one shouldn't move
      // the destination. A deliberate hover previews the notes once per visit.
      if(row&&!row.open())timer=setTimeout(()=>{
        if(row.button.matches(':hover')&&!document.querySelector('dialog:modal'))row.show();
      },115);
    },{passive:true});
    host.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse'){inside=false;hovered=lastX=lastY=undefined;later();}});
    for(const r of rows){
      r.button.addEventListener('focus',()=>{if(r.button.matches(':focus-visible')){clear();r.focused=true;r.show();}});
      r.button.addEventListener('blur',()=>{r.focused=false;if(!inside)later();});
      r.button.addEventListener('click',()=>{clear();if(r.pinned)r.close();else{r.pinned=true;r.show();}});
    }
    (scroller===dock?dock:window).addEventListener('scroll',()=>{if(!inside&&rows.some(r=>r.open()&&!r.pinned&&!r.focused))later();},{passive:true});
    return {close(instant=false){clear();for(const r of rows)r.close(instant);},isOpen:()=>rows.some(r=>r.open())};
  }
  const about=group(list,aboutRows,document.scrollingElement),side=group(dock,dockRows,dock);
  const left=new IntersectionObserver(([entry])=>{
    if(!entry.isIntersecting&&entry.boundingClientRect.top>0)about.close(true);
  });left.observe(document.querySelector('#resume'));
  document.addEventListener('keydown',e=>{
    if(e.key!=='Escape'||e.defaultPrevented||document.querySelector('dialog:modal,.copy-feedback[data-manual]'))return;
    const active=panel.open?side:about;
    if(active.isOpen()){e.preventDefault();e.stopPropagation();active.close();}
  },true);
  return ()=>side.close(true);
}
