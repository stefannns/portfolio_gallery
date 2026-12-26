// Apply the space layout only here. The pond and kitchen retain their
// existing markup, project order, media links and detail drawers.
import {sections} from '../pond/koi/work.mjs?v=birdwatcher-play-1';
import {renderProjects,setupArchive} from '../pond/koi/project-list.js';

const videos=new Set();
const hoverPointer=matchMedia('(hover:hover) and (pointer:fine)');
function tile(article){
  const copy=article.querySelector('.work-copy');
  const figure=article.querySelector(':scope > figure');
  const heading=copy.querySelector('h3');
  const caption=document.createElement('div');
  caption.className='tile-blurb';
  caption.append(...copy.querySelectorAll(':scope > p'));
  const visit=copy.querySelector('.work-actions a');
  if(visit)caption.append(visit);
  heading.after(caption);
  article.classList.add('tile');

  const video=figure.querySelector('video');
  if(!video){
    if(visit){
      const open=visit.cloneNode(false);
      open.setAttribute('aria-label',visit.textContent);
      open.append(figure.firstElementChild);
      figure.append(open);
    }
    return;
  }
  videos.add(video);
  // A poster gets one play affordance. During playback the browser owns
  // the full picture, timeline, subtitles, fullscreen and audio controls.
  const play=document.createElement('button');
  play.className='play-film';
  play.type='button';
  const filmName=video.getAttribute('aria-label');
  play.setAttribute('aria-label','Watch '+filmName);
  play.innerHTML='<svg aria-hidden="true" viewBox="0 0 32 32"><path fill="currentColor" d="M11 8.6Q11 6.3 13 7.5L25 14.8Q27 16 25 17.2L13 24.5Q11 25.7 11 23.4Z"/></svg>';
  figure.append(play);
  video.controls=false;
  const playback=()=>{
    article.classList.add('film-open');
    video.controls=true;
    if(document.activeElement===play)video.focus({preventScroll:true});
    play.hidden=true;
  };
  function cover(){
    article.classList.remove('film-open');
    play.setAttribute('aria-label',(video.currentTime>0&&!video.ended?'Resume ':'Watch ')+filmName);
    play.hidden=false;
    video.controls=false;
  }
  // Keep the native timeline usable while paused. Once the viewer leaves
  // the tile, let the next hover show its summary over the paused frame.
  function leavePaused(){
    if(hoverPointer.matches&&video.paused&&!video.ended&&!document.fullscreenElement&&
       article.classList.contains('film-open')&&!video.matches(':focus-visible'))cover();
  }
  article.addEventListener('pointerleave',event=>{
    if(event.pointerType==='mouse')leavePaused();
  });
  article.addEventListener('focusout',event=>{
    if(!article.contains(event.relatedTarget)&&!article.matches(':hover'))leavePaused();
  });
  video.addEventListener('pause',()=>{
    if(!article.matches(':hover,:focus-within'))leavePaused();
  });
  video.addEventListener('play',()=>{
    for(const v of videos)if(v!==video&&!v.paused)v.pause();
    playback();
  });
  video.addEventListener('ended',()=>{
    if(document.fullscreenElement)return;
    cover();
    video.load();
  });
  play.addEventListener('click',()=>{
    playback();
    video.play().catch(()=>{
      // A blocked play request leaves the native controls available.
      if(video.paused&&!video.error&&video.readyState===0)cover();
    });
  });
}

// Keep a single curated grid. Everything else stays in See all projects.
const recent=document.getElementById('work-list');
const projects=new Map(Object.values(sections).flat().map(p=>[p.id,p]));
const featured=new Set(recent.dataset.featured.trim().split(/\s+/));
renderProjects(recent,Array.from(featured,id=>projects.get(id)).filter(Boolean),tile);
setupArchive(Array.from(projects.values()).filter(p=>!featured.has(p.id)),tile);
