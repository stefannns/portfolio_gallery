// The pond and kitchen keep their own project order and layout.
import {sections} from '../pond/koi/work.mjs?v=birdwatcher-play-1';
import {renderProjects,setupArchive} from '../pond/koi/project-list.js';
import {film} from './film.js';

const projects=new Map(Object.values(sections).flat().map(p=>[p.id,p]));
function tile(article){
  const copy=article.querySelector('.work-copy');
  const figure=article.querySelector(':scope > figure');
  const project=projects.get(article.id);
  const heading=copy.querySelector('h3');
  const caption=copy.querySelector('p:last-of-type');
  const visit=copy.querySelector('.work-actions a');
  const details=copy.querySelector('.project-details-toggle');
  article.classList.add('tile');
  // Keep the two posters in place when the notes unfold below their row.
  const front=document.createElement('div');
  front.className='tile-front';
  article.prepend(front);
  front.append(figure,copy);
  const label=document.createElement('div');
  label.className='tile-title';
  copy.prepend(label);
  label.append(heading,copy.querySelector('.work-type'));
  heading.translate=false;
  caption.className='tile-blurb';
  caption.id=article.id+'-intro';
  const body=article.querySelector('.project-details-body');
  const lead=document.createElement('div');
  lead.className='detail-lead';
  const name=document.createElement('h4');
  name.textContent=project.title;
  const description=document.createElement('p');
  description.textContent=project.intro;
  lead.append(name,description);
  body.append(lead);
  details.textContent='Details';
  details.setAttribute('aria-label','Details for '+project.title);
  if(visit){
    visit.textContent=project.id==='smarttester'?'Visit':'Play game';
    visit.setAttribute('aria-label',visit.textContent+' · '+project.title+' (new tab)');
    visit.target='_blank';
    visit.rel='noopener noreferrer';
    visit.insertAdjacentHTML('beforeend','<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 13 13 3M4 3h9v9"/></svg>');
  }
  const video=figure.querySelector('video');
  if(video){
    film(article,figure,video,project,visit);
  }else if(visit){
    const link=visit.cloneNode(false);
    link.setAttribute('aria-label',project.label+' (new tab)');
    link.setAttribute('aria-describedby',caption.id);
    link.append(figure.firstElementChild);
    figure.append(link);
  }
}

const recent=document.getElementById('work-list');
const featured=new Set(recent.dataset.featured.trim().split(/\s+/));
renderProjects(recent,Array.from(featured,id=>projects.get(id)).filter(Boolean),tile);
setupArchive(Array.from(projects.values()).filter(p=>!featured.has(p.id)),tile);
