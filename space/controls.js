import {soundEffects} from './sound.js';

const tools=document.querySelector('.scene-tools');
const motion=tools.querySelector('.motion');
const view=document.querySelector('.space-hero .water-view');
const prompt=document.querySelector('.plant-prompt');
const status=document.querySelector('#space-status');
const reduce=matchMedia('(prefers-reduced-motion: reduce)');
const root=document.documentElement;
const foley=soundEffects(tools.querySelector('.sound'));

const still=()=>reduce.matches||root.hasAttribute('data-paused');
function sync(){
  motion.hidden=reduce.matches;
  motion.title=still()?'Resume background motion':'Pause background motion';
  motion.setAttribute('aria-label',motion.title);
}
motion.addEventListener('click',()=>{
  root.toggleAttribute('data-paused');
  sync();
});
reduce.addEventListener('change',sync);
sync();

// The first tap can arrive while the letter meshes are loading. Unlock audio
// during that gesture and start the world at the same point once ready.
let startPlant,pending;
function connectPlant(fn){
  startPlant=fn;
  if(pending&&scrollY<innerHeight*.24)fn(pending);
  pending=null;
}
view.addEventListener('click',event=>{
  const rect=view.getBoundingClientRect();
  if(scrollY>rect.height*.24)return;
  const point=event.detail?
    {x:(event.clientX-rect.left)/rect.width,y:(event.clientY-rect.top)/rect.height}:
    {x:.5,y:.5};
  foley.plant();
  if(startPlant)startPlant(point);
  else{
    pending=point;
    status.textContent='Growing your planet…';
    root.classList.add('plant-pending');
  }
});
window.addEventListener('keydown',event=>{
  if(!['Enter',' '].includes(event.key)||event.defaultPrevented||event.altKey||event.metaKey||event.ctrlKey||
     event.target!==document.body||scrollY>8||view.hidden||document.querySelector('dialog[open]'))return;
  event.preventDefault();
  if(!event.repeat)view.click();
},{capture:true});

function available(ready){
  tools.hidden=view.hidden=prompt.hidden=!ready;
  if(!ready){
    pending=null;
    root.classList.remove('sculpted','plant-pending');
    status.textContent='The 3D scene is unavailable. Recent work is still available below.';
  }
}
available(true);
// Navigation and films stay independent of Three.js and the mesh downloads.
import('./stage.js').then(({start})=>start({foley,connectPlant,available,backgroundStill:still})).catch(error=>{
  console.warn('Space scene could not start',error);
  document.querySelector('#solar-system').hidden=true;
  available(false);
});
