import {detailReveal} from './detail-reveal.mjs';
import {assetURL} from './asset-url.mjs';
import {projectNotes} from './project-notes.mjs?v=dead-on-paper-1';

const closeCard=new WeakMap();

// Observe the entire open card so scrolling through its gallery keeps it expanded.
const offscreen=new IntersectionObserver(entries=>{
  const docked=document.querySelector('#experience-panel[open]')&&document.querySelector('main');
  const pane=docked?.getBoundingClientRect(),top=pane?.top??0,bottom=pane?.bottom??document.documentElement.clientHeight;
  for(const {target:card,isIntersecting} of entries){
    if(isIntersecting)continue;
    const close=closeCard.get(card);
    if(!close)continue;
    const r=card.getBoundingClientRect(),above=r.height>0&&r.bottom<=top;
    if(r.height>0&&!above&&r.top<bottom)continue;
    close(true);
    if(above){
      // Compensate only for movement that native scroll anchoring didn't absorb.
      const shift=card.getBoundingClientRect().bottom-r.bottom;
      if(Math.abs(shift)>.5)(docked||window).scrollBy({top:shift,behavior:'instant'});
    }
  }
});

function element(tag,text){const n=document.createElement(tag);if(text)n.textContent=text;return n;}
function external(text,href){
  const a=element('a',text+' ↗');a.href=assetURL(href);a.target='_blank';a.rel='noopener noreferrer';return a;
}
function workbench(project,groups){
  const section=element('section'),label=element('label','From the workbench'),picker=element('select');
  section.className='project-workbench';
  picker.id='workbench-'+project.id;label.htmlFor=picker.id;
  for(const [index,g] of groups.entries()){
    const option=element('option',g.title);option.value=String(index);picker.append(option);
  }
  const view=element('div');view.className='workbench-images';
  function select(){
    const group=groups[Number(picker.value)];
    view.replaceChildren();
    if(group.caption)view.append(element('p',group.caption));
    for(const shot of group.images){
      const fig=element('figure'),a=external('',shot.src),img=element('img');
      a.setAttribute('aria-label','Open full image of '+shot.title);
      img.alt=shot.alt;img.decoding='async';img.loading='lazy';
      if(shot.width&&shot.height){img.width=shot.width;img.height=shot.height;}
      if(shot.model)fig.className='model-study';
      img.src=assetURL(shot.src);a.replaceChildren(img);fig.append(a);
      const caption=element('figcaption');caption.append(element('strong',shot.title));
      if(shot.caption)caption.append(element('p',shot.caption));
      fig.append(caption);view.append(fig);
    }
  }
  picker.addEventListener('change',select);select();
  section.append(label,picker,view);return section;
}
function workflow(project,w){
  const section=element('section'),bar=element('div'),frame=element('iframe');
  section.className='project-workflow';bar.append(element('h4',w.title),external('Open full diagram',w.src));
  frame.title=project.title+' — '+w.title;frame.loading='lazy';frame.referrerPolicy='no-referrer';
  frame.setAttribute('sandbox','allow-scripts allow-downloads');frame.src=assetURL(w.src+w.query);
  section.append(bar,frame);return section;
}
export function projectDetails(project,card){
  const record=projectNotes[project.id],button=element('button','Project details'),body=element('div');
  button.type='button';button.className='project-details-toggle';
  button.setAttribute('aria-label',project.title+' project details');
  body.className='project-details-body';
  const box=element('div');box.id=project.id+'-details';box.className='detail-reveal project-reveal';box.append(body);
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
