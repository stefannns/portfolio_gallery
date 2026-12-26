import {assetURL} from './asset-url.mjs';
import {touchWater} from './waterline.js?v=tide-1';
import {revealHeight} from './detail-reveal.mjs?v=tide-1';
import {projectDetails} from './project-details.js?v=evoforge-1';
function el(tag,cls,txt){const n=document.createElement(tag);if(cls)n.className=cls;if(txt)n.textContent=txt;return n;}
let projectIndex=0;
const posters=new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries)if(isIntersecting){
    if(target.tagName==='VIDEO')target.poster=target.dataset.poster;
    else target.src=target.dataset.poster;
    delete target.dataset.poster;posters.unobserve(target);
  }
},{rootMargin:'230px 0px'});
export function renderProjects(list,entries,decorate){
  for(const p of entries){
    const a=el('article','work-piece'),frame=el('figure'),cover=assetURL('./assets/covers/'+(p.cover||p.id+'.webp'));a.dataset.id=p.id;
    a.id=p.id;
    a.dataset.mediaSide=projectIndex++%2===0?'left':'right';
    if(p.legacyId)frame.id=p.legacyId;
    if(p.video){const v=el('video');v.controls=v.playsInline=true;v.preload='none';v.dataset.poster=cover;v.src=assetURL(p.video===true?'./assets/videos/'+p.id+'.mp4':p.video);v.setAttribute('aria-label',p.videoLabel||p.title+' demo');
      if(p.id==='seed-squad'){
        v.addEventListener('playing',()=>v.classList.toggle('playing-portrait',v.videoHeight>v.videoWidth));
        v.addEventListener('emptied',()=>v.classList.remove('playing-portrait'));
      }
      frame.append(v);}
    else{const img=el('img');img.alt=p.alt;img.decoding='async';img.width=2148;img.height=1432;img.dataset.poster=cover;frame.append(img);}
    const copy=el('div','work-copy');a.append(frame,copy);
    copy.append(el('p','work-type',p.type),el('h3','',p.title),el('p','',p.intro));
    const actions=el('div','work-actions'),{button,body}=projectDetails(p,a);
    if(p.link){const l=el('a','',p.label+' ↗');l.href=p.link;actions.append(l);}
    actions.append(button);copy.append(actions);a.append(body);
    list.append(a);decorate?.(a,projectIndex-1);
    for(const image of frame.querySelectorAll('[data-poster]'))posters.observe(image);
  }
}

// Decorate the extra cards before measuring their final expanded height.
export function setupArchive(entries,decorate){
  const catalog=document.querySelector('#all-projects'),archive=document.querySelector('#all-project-list');
  const summary=catalog.querySelector('summary'),revealArchive=revealHeight(archive);
  let expanded=catalog.open;
  function renderArchive(){
    if(!archive.childElementCount)renderProjects(archive,entries,decorate);
  }
  if(expanded)renderArchive();
  archive.hidden=!expanded;
  // Browser links to an archived piece need the target before anchor scrolling.
  function restoreTarget(){
    const id=location.hash.slice(1);
    if(!entries.some(p=>p.id===id))return;
    if(!expanded){
      expanded=catalog.open=true;
      renderArchive();
      summary.setAttribute('aria-expanded','true');
      revealArchive(true,null,true);
    }
    document.getElementById(id).scrollIntoView({behavior:'instant',block:'start'});
  }
  restoreTarget();
  window.addEventListener('hashchange',restoreTarget);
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
}
