import {assetURL} from './asset-url.mjs';
import {sections,additionalProjects} from './work.mjs?v=birdwatcher-play-1';
import {attachWaterline,touchWater} from './waterline.js?v=tide-1';
import {revealHeight} from './detail-reveal.mjs?v=tide-1';
import {projectDetails} from './project-details.js?v=evoforge-1';
function el(tag,cls,txt){const n=document.createElement(tag);if(cls)n.className=cls;if(txt)n.textContent=txt;return n;}
let rim=0,projectIndex=0;
const posters=new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries)if(isIntersecting){
    target.poster=target.dataset.poster;delete target.dataset.poster;posters.unobserve(target);
  }
},{rootMargin:'230px 0px'});
function render(list,entries,{framed=true}={}){
  for(const p of entries){
    const a=el('article','work-piece'),frame=el('figure'),cover=assetURL('./assets/covers/'+(p.cover||p.id+'.webp'));a.dataset.id=p.id;
    a.id=p.id;
    a.dataset.mediaSide=projectIndex++%2===0?'left':'right';
    if(p.legacyId)frame.id=p.legacyId;
    if(p.video){const v=el('video');v.controls=v.playsInline=true;v.preload='none';v.dataset.poster=cover;v.src=assetURL(p.video===true?'./assets/videos/'+p.id+'.mp4':p.video);v.setAttribute('aria-label',p.videoLabel||p.title+' demo');posters.observe(v);
      if(p.id==='seed-squad'){
        v.addEventListener('playing',()=>v.classList.toggle('playing-portrait',v.videoHeight>v.videoWidth));
        v.addEventListener('emptied',()=>v.classList.remove('playing-portrait'));
      }
      frame.append(v);}
    else{const img=el('img');img.alt=p.alt;img.loading='lazy';img.src=cover;frame.append(img);}
    const copy=el('div','work-copy');a.append(frame,copy);
    copy.append(el('p','work-type',p.type),el('h3','',p.title),el('p','',p.intro));
    const actions=el('div','work-actions'),{button,body}=projectDetails(p,a);
    if(p.link){const l=el('a','',p.label+' ↗');l.href=p.link;actions.append(l);}
    actions.append(button);copy.append(actions);a.append(body);
    list.append(a);if(framed)attachWaterline(a,rim++);
  }
}
render(document.querySelector('#work-list'),sections.recent);
render(document.querySelector('#ai-list'),sections.ai);
const catalog=document.querySelector('#all-projects'),archive=document.querySelector('#all-project-list');
attachWaterline(document.querySelector('#resume'),-2);
const summary=catalog.querySelector('summary'),revealArchive=revealHeight(archive);
let expanded=catalog.open;
function renderArchive(){
  if(!archive.childElementCount)render(archive,additionalProjects,{framed:false});
}
if(expanded)renderArchive();
archive.hidden=!expanded;
summary.addEventListener('click',event=>{
  event.preventDefault();
  document.dispatchEvent(new Event('pondlayoutchange'));
  touchWater(summary);
  expanded=!expanded;
  if(expanded){renderArchive();catalog.open=true;}
  else archive.querySelectorAll('video').forEach(v=>v.pause());
  summary.setAttribute('aria-expanded',String(expanded));
  revealArchive(expanded,()=>{if(!expanded)catalog.open=false;});
});
