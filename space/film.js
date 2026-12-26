// Move playback into the top layer, keeping the tile's size and reading position.
// Only local durations are known at build time. Never fetch films to time them.
const lengths={'evoforge':30,'pixel-racer':33,'birdwatcher':53,'dead-on-paper':81,
  'seed-squad':23,'smarttester':36,'skybridge-siege':49,'h3-otome':54};
const time=s=>Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0');
const el=(tag,text)=>{const n=document.createElement(tag);if(text)n.textContent=text;return n};

// One muted preview for the gallery. The full player has its own sound, controls
// and resume time. Crossing a cover on the way to another card costs no request.
const canPreview=matchMedia('(any-hover: hover) and (prefers-reduced-motion: no-preference)');
let current;
function stopPreview(){
  if(!current)return;
  const {button,timer,clip}=current;
  current=null;
  clearTimeout(timer);
  button.parentElement.classList.remove('previewing');
  if(!clip)return;
  clip.pause();
  clip.removeAttribute('src');
  clip.load();
  clip.remove();
}
function previewOnHover(button,url){
  function leave(){if(current?.button===button)stopPreview()}
  button.addEventListener('pointerenter',e=>{
    if(e.pointerType==='touch'||!canPreview.matches||navigator.connection?.saveData||
      document.documentElement.hasAttribute('data-paused'))return;
    stopPreview();
    const session=current={button};
    session.timer=setTimeout(()=>{
      if(document.hidden||document.querySelector('dialog:modal')||!button.matches(':hover'))return leave();
      const clip=session.clip=el('video');
      clip.className='cover-preview';
      clip.setAttribute('aria-hidden','true');
      clip.muted=clip.defaultMuted=clip.loop=clip.playsInline=true;
      clip.disablePictureInPicture=true;
      button.before(clip);
      clip.src=url;
      clip.play().then(()=>{
        if(current===session)button.parentElement.classList.add('previewing');
      }).catch(()=>{if(current===session)stopPreview()});
    },150);
  });
  button.addEventListener('pointerleave',leave);
  button.addEventListener('pointercancel',leave);
}
canPreview.addEventListener('change',stopPreview);
document.addEventListener('visibilitychange',stopPreview);
window.addEventListener('blur',stopPreview);
window.addEventListener('pagehide',stopPreview);
document.addEventListener('click',stopPreview,true);

export function film(article,figure,video,project,visit){
  const name=video.getAttribute('aria-label'),src=video.getAttribute('src');
  const cover=el('img'),play=el('button');
  cover.dataset.poster=video.dataset.poster;
  delete video.dataset.poster;
  cover.decoding='async';cover.alt=project.alt||'';
  cover.width=1280;cover.height=720;
  play.type='button';play.className='play-film';
  play.setAttribute('aria-haspopup','dialog');
  play.setAttribute('aria-describedby',article.id+'-intro');
  play.innerHTML='<span><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 3.8Q4 1.2 6.4 2.6L17 8.8Q19 10 17 11.2L6.4 17.4Q4 18.8 4 16.2Z"/></svg></span>';
  const duration=el('span');
  play.firstChild.append(duration);
  let resumeAt=0,length=lengths[project.id];
  function syncPlay(){
    const started=resumeAt>0;
    length=Math.round(video.duration)||length;
    duration.textContent=started?'Resume':length?time(length):'Watch';
    play.setAttribute('aria-label',(started?'Resume ':'Watch ')+name+(length?', '+time(length):''));
  }
  syncPlay();

  const dialog=el('dialog'),bar=el('header'),title=el('h2',project.title);
  const close=el('button'),body=el('div'),status=el('div'),message=el('span'),retry=el('button','Try again');
  dialog.className='project-viewer film-dialog';
  dialog.setAttribute('aria-label',name);
  close.dataset.icon='close';close.type=retry.type='button';
  close.setAttribute('aria-label','Close video');
  bar.append(title);
  if(visit)bar.append(visit.cloneNode(true));
  bar.append(close);
  body.className='film-screen';
  status.setAttribute('role','status');status.append(message,retry);
  status.hidden=retry.hidden=true;
  video.setAttribute('aria-describedby',article.id+'-intro');
  body.append(video,status);dialog.append(bar,body);
  figure.append(cover,play,dialog);
  // Shared /videos/ URLs in the production catalog also have small local cuts.
  const preview=project.id in lengths?new URL('./previews/'+project.id+'.mp4',import.meta.url):src;
  previewOnHover(play,preview);

  let timer;
  function clear(){
    clearTimeout(timer);
    status.hidden=retry.hidden=true;
  }
  function waiting(){
    clear();
    timer=setTimeout(()=>{
      if(dialog.open&&!video.error&&video.readyState<3){
        message.textContent='Loading video…';status.hidden=false;
      }
    },450);
  }
  function failed(){
    clear();
    if(!dialog.open)return;
    message.textContent='Video couldn’t load.';
    status.hidden=retry.hidden=false;
  }
  function start(){
    if(!video.hasAttribute('src'))video.setAttribute('src',src);
    else if(video.error)video.load();
    waiting();
    video.play().catch(e=>{
      // When autoplay is blocked the native play control remains usable.
      if(e.name==='NotAllowedError'||e.name==='AbortError')clear();
      else failed();
    });
  }
  video.addEventListener('waiting',waiting);
  video.addEventListener('playing',clear);
  video.addEventListener('error',failed);
  video.addEventListener('loadedmetadata',()=>{
    if(dialog.open&&resumeAt>0&&resumeAt<video.duration)video.currentTime=resumeAt;
  });
  video.addEventListener('ended',()=>{resumeAt=0;syncPlay()});
  play.addEventListener('click',()=>{
    document.dispatchEvent(new Event('pondlayoutchange'));
    dialog.showModal();
    close.focus({preventScroll:true});
    start();
  });
  retry.addEventListener('click',()=>{video.load();start()});
  close.addEventListener('click',()=>dialog.close());
  dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close()});
  dialog.addEventListener('close',()=>{
    if(dialog.open)return;
    clear();
    video.pause();
    if(video.ended)resumeAt=0;
    else if(video.currentTime>0)resumeAt=video.currentTime;
    syncPlay();
    // Paused clips can keep a range request open. Detach the source before
    // resetting so the browser can't immediately start a new download.
    video.removeAttribute('src');
    video.load();
    play.focus({preventScroll:true});
  });
  window.addEventListener('pagehide',()=>{if(dialog.open)dialog.close()});
}
