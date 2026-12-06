// A preview control only. The URL keeps a chosen finish through refresh or sharing.
export const finishes=[
  ['clear','Clear','Polished glass with a transparent face'],
  ['frosted','Frosted','Soft, seafoam-coloured frosted glass'],
  ['reeded','Reeded','Green glass with fine diagonal flutes'],
  ['prism','Prism','Facets with violet, cyan and amber reflections'],
  ['sunlit','Sunlit','Clear glass with 10% frost and warm highlights in the pond’s sunlight']
];
export function finishIndex(id){return Math.max(0,finishes.findIndex(f=>f[0]===id));}
export function finishPicker(hero,glass){
  const group=document.createElement('fieldset');
  group.className='glass-finishes';
  const legend=document.createElement('legend');legend.className='sr';legend.textContent='Glass finish';group.append(legend);
  const radios=finishes.map(([id,label,description],i)=>{
    const item=document.createElement('label'),radio=document.createElement('input'),swatch=document.createElement('i'),name=document.createElement('span');
    item.title=description;radio.type='radio';radio.name='pond-glass-finish';radio.value=id;
    swatch.dataset.swatch=id;swatch.setAttribute('aria-hidden','true');name.textContent=label;
    item.append(radio,swatch,name);group.append(item);
    radio.addEventListener('change',()=>{
      if(!radio.checked)return;
      glass.setFinish(i);
      const url=new URL(location.href);url.searchParams.set('finish',id);history.replaceState(history.state,'',url);
    });
    return radio;
  });
  function sync(){
    const id=new URLSearchParams(location.search).get('finish');
    const idx=finishIndex(id);radios[idx].checked=true;glass.setFinish(idx);
  }
  sync();window.addEventListener('popstate',sync);hero.append(group);
}
