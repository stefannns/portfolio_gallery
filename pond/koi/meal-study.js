// Local comparison only. Replay feeds the same fish with the normal simulation.
export function installStudy({initial,menu,choose,reset,play}){
 const html=document.documentElement;html.dataset.mealStudy='';
 const style=document.createElement('style');style.textContent=`
 html[data-meal-study] #portfolio,html[data-meal-study] .pond-contact,html[data-meal-study] .pond-hero footer,html[data-meal-study] #pond-hint,html[data-meal-study] .pond-hero h1{display:none}
 .meal-study{position:fixed;z-index:5;bottom:max(14px,env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:8px;padding:5px 7px 5px 12px;background:#112f2cf0;color:#fff3d9;border:1px solid #a4bbaa91;border-radius:24px;max-width:95vw}
 .meal-study select,.meal-study button{font:inherit;color:inherit;border:0;min-height:42px;cursor:pointer}.meal-study select{background:#193831;padding:4px 5px;border-radius:12px}.meal-study button{border-radius:18px;background:#dbe4cc;color:#173630;padding:6px 15px;font-weight:600}
 .meal-study span{font:400 15px var(--pond-serif);white-space:nowrap}@media(max-width:390px){.meal-study{gap:5px}.meal-study span{font-size:13px}}
 `;document.head.append(style);
 const bar=document.createElement('div');bar.className='meal-study';bar.setAttribute('role','group');bar.setAttribute('aria-label','Pellet effects preview');
 const title=document.createElement('span');title.textContent='Pellet effects';const select=document.createElement('select');select.setAttribute('aria-label','Choose reaction');
 for(const item of menu.filter(p=>p.id!=='random'))select.add(new Option(item.label,item.id));
 select.value=menu.some(p=>p.id===initial&&p.id!=='random')?initial:'blossom';
 const replay=document.createElement('button');replay.type='button';replay.textContent='Replay';bar.append(title,select,replay);document.body.append(bar);
 function view(){play(select.value);const url=new URL(location.href);url.searchParams.set('pelletStudy',select.value);history.replaceState(null,'',url);}
 select.onchange=replay.onclick=view;choose(select.value);reset();view();
}
