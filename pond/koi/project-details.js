import {detailReveal} from './detail-reveal.mjs?v=tide-1';
import {assetURL} from './asset-url.mjs';
import {projectNotes} from './project-notes.mjs?v=evoforge-1';

const closeCard=new WeakMap();

// Observe the entire open card so scrolling through its gallery keeps it expanded.
const offscreen=new IntersectionObserver(entries=>{
  const top=0,bottom=document.documentElement.clientHeight;
  for(const {target:card,isIntersecting} of entries){
    if(isIntersecting)continue;
    const close=closeCard.get(card);
    if(!close)continue;
    const r=card.getBoundingClientRect(),above=r.height>0&&r.bottom<=top;
    if(r.height>0&&!above&&r.top<bottom)continue;
    // A taller neighbour can hold the grid row open. What matters is how
    // far the content below the row moved after native scroll anchoring.
    const list=card.parentElement;
    const before=above?list.getBoundingClientRect().bottom:0;
    close(true);
    if(above){
      const shift=list.getBoundingClientRect().bottom-before;
      if(Math.abs(shift)>.5)window.scrollBy({top:shift,behavior:'instant'});
    }
  }
});

function element(tag,text){const n=document.createElement(tag);if(text)n.textContent=text;return n;}
function external(text,href){
  const a=element('a',text);
  const arrow=element('span','↗');arrow.setAttribute('aria-hidden','true');a.append(arrow);
  a.href=assetURL(href);a.target='_blank';a.rel='noopener noreferrer';return a;
}
function control(label,action,icon){
  const button=element('button');
  button.type='button';button.setAttribute('aria-label',label);
  if(icon)button.dataset.icon=icon;
  button.addEventListener('click',action);
  return button;
}

// Keep the reader's place and focus when inspecting a model, editor or workflow.
function viewer(trigger,name,source){
  const dialog=element('dialog'),bar=element('header'),title=element('h2',name);
  dialog.className='project-viewer';
  title.id='project-viewer-title';dialog.setAttribute('aria-labelledby',title.id);
  const close=control('Close viewer',()=>dialog.close(),'close');
  close.autofocus=true;
  bar.append(title,source,close);dialog.append(bar);
  dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close();});
  dialog.addEventListener('close',()=>{
    dialog.remove();
    trigger.focus({preventScroll:true});
  },{once:true});
  document.body.append(dialog);
  return dialog;
}

function showImages(trigger,project,shots,initial){
  const original=external('Original',initial.src);
  const dialog=viewer(trigger,project.title,original);
  const media=element('div'),img=element('img'),footer=element('footer'),status=element('span');
  media.className='project-zoom';
  status.setAttribute('role','status');status.setAttribute('aria-atomic','true');
  const zoom=control('Zoom in',event=>{
    const rect=img.getBoundingClientRect();
    if(!rect.width||!rect.height)return;
    const x=event.detail?(event.clientX-rect.left)/rect.width:.5;
    const y=event.detail?(event.clientY-rect.top)/rect.height:.5;
    setZoom(zoom.hasAttribute('data-zoomed')?0:Math.max(img.naturalWidth,rect.width*1.5));
    media.scrollLeft=img.offsetWidth*x-media.clientWidth/2;
    media.scrollTop=img.offsetHeight*y-media.clientHeight/2;
  });
  img.id='workbench-current-image';
  zoom.setAttribute('aria-describedby',img.id);
  function setZoom(width){
    zoom.toggleAttribute('data-zoomed',!!width);
    zoom.setAttribute('aria-label',width?'Zoom out':'Zoom in');
    img.style.width=width?width+'px':'';
  }
  let index=shots.indexOf(initial);
  function step(by){
    index=(index+by+shots.length)%shots.length;
    const shot=shots[index];
    setZoom(0);
    img.width=shot.width;img.height=shot.height;
    original.href=img.src=assetURL(shot.src);img.alt=shot.alt;
    original.setAttribute('aria-label','Original image of '+shot.title+' (new tab)');
    status.textContent=shot.title+' · '+(index+1)+' / '+shots.length;
  }
  zoom.append(img);media.append(zoom);
  footer.append(control('Previous image',()=>step(-1),'prev'),status,control('Next image',()=>step(1),'next'));
  dialog.append(media,footer);
  dialog.addEventListener('keydown',event=>{
    if(event.altKey||event.metaKey||event.ctrlKey||zoom.hasAttribute('data-zoomed'))return;
    if(event.key==='ArrowLeft'||event.key==='ArrowRight'){
      event.preventDefault();step(event.key==='ArrowLeft'?-1:1);
    }
  });
  // Leave pinch zoom and panning enlarged screenshots to the browser.
  let start;
  media.addEventListener('touchstart',event=>{
    start=event.touches.length===1&&!zoom.hasAttribute('data-zoomed')?event.touches[0]:null;
  },{passive:true});
  media.addEventListener('touchend',event=>{
    if(!start)return;
    const end=event.changedTouches[0],dx=end.clientX-start.clientX,dy=end.clientY-start.clientY;
    start=null;
    if(Math.abs(dx)>Math.max(48,Math.abs(dy)*1.5))step(dx<0?1:-1);
  },{passive:true});
  step(0);
  dialog.showModal();
}

function workbench(project,groups){
  const section=element('section'),row=element('div'),label=element('label','From the workbench'),picker=element('select');
  section.className='project-workbench';
  picker.id='workbench-'+project.id;label.htmlFor=picker.id;
  const shots=groups.flatMap(g=>g.images);
  for(const [index,g] of groups.entries()){
    const option=element('option',g.title);option.value=String(index);picker.append(option);
  }
  const view=element('div');view.className='workbench-images';
  const position=element('span'),name=element('span'),count=element('span');
  position.setAttribute('role','status');name.className='sr';position.append(name,count);
  function select(by){
    picker.selectedIndex=(picker.selectedIndex+by+groups.length)%groups.length;
    const group=groups[picker.selectedIndex];
    name.textContent=group.title+', ';
    count.textContent=(picker.selectedIndex+1)+' / '+groups.length;
    view.replaceChildren();
    if(group.caption)view.append(element('p',group.caption));
    for(const shot of group.images){
      const fig=element('figure'),img=element('img');
      const open=control('Enlarge '+shot.title,()=>showImages(open,project,shots,shot),'expand');
      open.setAttribute('aria-haspopup','dialog');
      img.alt=shot.alt;img.decoding='async';img.loading='lazy';
      img.width=shot.width;img.height=shot.height;
      if(shot.model)fig.className='model-study';
      img.src=assetURL(shot.src);open.append(img);fig.append(open);
      const caption=element('figcaption');
      if(shot.title!==group.title)caption.append(element('strong',shot.title));
      if(shot.caption)caption.append(element('p',shot.caption));
      if(caption.childElementCount)fig.append(caption);
      view.append(fig);
    }
  }
  row.className='workbench-controls';
  row.append(label,position,control('Previous workbench section',()=>select(-1),'prev'),picker,control('Next workbench section',()=>select(1),'next'));
  picker.addEventListener('change',()=>select(0));select(0);
  section.append(row,view);return section;
}

function workflow(project,w){
  const section=element('section'),title=project.title+' · '+w.title;
  function diagram(preview){
    const frame=element('iframe');
    frame.title=title;frame.referrerPolicy='no-referrer';
    frame.setAttribute('sandbox','allow-scripts allow-downloads');
    if(preview){
      frame.loading='lazy';frame.inert=true;frame.tabIndex=-1;
    }
    frame.src=assetURL(w.src+w.query+(preview?'&embed=1':''));
    return frame;
  }
  // Archify's map takes over wheel and touch gestures. Enable its controls
  // only in the enlarged viewer so visitors can scroll past the preview.
  function explore(){
    const source=external('New tab',w.src),frame=diagram(false);
    source.setAttribute('aria-label','New tab for '+title);
    const dialog=viewer(open,title,source);
    dialog.append(frame);
    const escape=event=>{
      if(event.source===frame.contentWindow&&event.data?.type==='portfolio-workflow:escape')dialog.close();
    };
    window.addEventListener('message',escape);
    dialog.addEventListener('close',()=>window.removeEventListener('message',escape),{once:true});
    dialog.showModal();
  }
  const preview=element('div'),open=control('Explore diagram for '+title,explore,'expand');
  open.setAttribute('aria-haspopup','dialog');
  open.append(element('span','Explore diagram'));
  preview.append(diagram(true),open);
  section.className='project-workflow';
  section.append(element('h4',w.title),preview);return section;
}
export function projectDetails(project,card){
  const record=projectNotes[project.id],button=element('button','Project details'),body=element('div');
  button.type='button';button.className='project-details-toggle';
  button.setAttribute('aria-label',project.title+' project details');
  body.className='project-details-body';
  const box=element('div');box.id=project.id+'-details';box.className='detail-reveal project-reveal';box.append(body);
  box.setAttribute('role','region');box.setAttribute('aria-label',project.title+' project details');
  const set=detailReveal(button,box);

  let rendered=false;
  function renderBody(){
    for(const [title,text] of record.notes){
      const section=element('section');section.append(element('h4',title),element('p',text));body.append(section);
    }
    if(record.links)for(const [label,url] of record.links)body.append(external(label,url));
    if(record.gallery)body.append(workbench(project,record.gallery));
    if(record.workflow)body.append(workflow(project,record.workflow));
    rendered=true;
  }
  function close(instant=false){
    set(false,instant);
    offscreen.unobserve(card);closeCard.delete(card);
  }
  button.addEventListener('click',()=>{
    if(button.getAttribute('aria-expanded')==='true'){close();return;}
    if(!rendered)renderBody();
    set(true);
    closeCard.set(card,close);offscreen.observe(card);
  });
  return {button,body:box};
}
