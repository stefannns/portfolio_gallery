const copy=document.querySelector('[data-copy-email]');
const feedback=document.querySelector('.copy-feedback');
const address=copy.dataset.copyEmail;
copy.title='Copy '+address;
let timer,request=0;

function clearFeedback(){
  clearTimeout(timer);
  feedback.textContent='';
  delete feedback.dataset.manual;
}
copy.addEventListener('click',async()=>{
  const id=++request;
  clearFeedback();
  try{
    await navigator.clipboard.writeText(address);
    if(id!==request)return;
    feedback.textContent='Copied to clipboard';
    timer=setTimeout(clearFeedback,2300);
  }catch{
    if(id!==request||document.querySelector('dialog:modal'))return;
    // Keyboard and touch users still get a selectable address if the browser
    // denies clipboard access. Never move focus after the visitor has left.
    const input=document.createElement('input');
    input.readOnly=true;input.value=address;input.spellcheck=false;
    input.setAttribute('aria-label','Email address to copy');
    feedback.dataset.manual='';
    feedback.append('Copy this address manually',input);
    if(document.activeElement===copy||document.activeElement===document.body){
      input.focus({preventScroll:true});
      input.select();
    }
    input.addEventListener('focus',()=>input.select());
  }
});
document.addEventListener('focusin',e=>{
  if(e.target!==copy&&!feedback.contains(e.target)){request++;clearFeedback();}
});
document.addEventListener('pointerdown',e=>{
  if(!copy.contains(e.target)&&!feedback.contains(e.target)){request++;clearFeedback();}
});
document.addEventListener('keydown',e=>{
  if(e.key!=='Escape'||document.querySelector('dialog:modal'))return;
  if(feedback.contains(document.activeElement)){
    e.preventDefault();
    copy.focus({preventScroll:true});
  }
  request++;clearFeedback();
});
