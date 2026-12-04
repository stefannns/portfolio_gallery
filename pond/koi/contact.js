const copy=document.querySelector('[data-copy-email]');
const feedback=document.querySelector('.copy-feedback');
let timer,request=0;

function clearFeedback(){
  clearTimeout(timer);
  feedback.textContent='';
  delete feedback.dataset.manual;
}
copy.addEventListener('click',async()=>{
  const id=++request,address=copy.dataset.copyEmail;
  clearFeedback();
  try{
    await navigator.clipboard.writeText(address);
    if(id!==request)return;
    feedback.textContent='Copied to clipboard';
    timer=setTimeout(clearFeedback,2300);
  }catch{
    if(id!==request)return;
    // If the browser blocks clipboard access, leave the address selectable.
    feedback.dataset.manual='';
    feedback.textContent=address;
  }
});
document.addEventListener('pointerdown',e=>{
  if(!copy.contains(e.target)&&!feedback.contains(e.target)){request++;clearFeedback();}
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){request++;clearFeedback();}
});
