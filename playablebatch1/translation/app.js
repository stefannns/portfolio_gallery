'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const make = (tag, text, klass) => {
  const n=document.createElement(tag);
  if(text!=null)n.textContent=text;
  if(klass)n.className=klass;
  return n;
};
const languages=['en','ja'], labels=['English','日本語'];
const ui=window.TranslationUI, {t,groups,sections}=ui;
const compact=matchMedia('(max-width:740px)');
let data=[],filtered=[],current=null,group,mode='copy',language='en';
const storageKeys={translation:'playable.translation.drafts.20261222',flora:'playable.flora.drafts.20261223'};
let drafts=new Map(),saved=true;
function readDrafts(){
  const combined=new Map();
  for(const storageKey of Object.values(storageKeys)){
    try{for(const pair of JSON.parse(localStorage.getItem(storageKey)||'[]')){
      if(Array.isArray(pair)&&pair.length===2&&pair.every(x=>typeof x==='string'))combined.set(...pair);
    }}catch{saved=false}
  }
  return combined;
}
drafts=readDrafts();
const key=(r,f,i)=>[r.id,f[0],languages[i]].join('/');
const value=(r,f,i)=>drafts.get(key(r,f,i))??f[2+i];
const changed=r=>r.fields.some(f=>languages.some((_,i)=>drafts.has(key(r,f,i))));
function status(){
  $('#reset').disabled=!changed(current);
  $('#state').textContent=!saved?t('无法保存到浏览器，请在关闭前导出 CSV。'):drafts.size?
    t('已在此浏览器保存 {count} 处修改 · 导出 CSV 可分享校对稿',{count:drafts.size}):t('修改仅保存在此浏览器，可导出 CSV。');
  const item=$('.item[aria-current=true]');
  if(item)item.querySelector('i').hidden=!changed(current);
}
function save(){
  try{
    const storageKey=current.group==='flora'?storageKeys.flora:storageKeys.translation;
    const stored=new Map(JSON.parse(localStorage.getItem(storageKey)||'[]'));
    // Update only this work, preserving drafts written in other tabs or collections.
    for(const f of current.fields)languages.forEach((_,i)=>{
      const k=key(current,f,i);if(drafts.has(k))stored.set(k,drafts.get(k));else stored.delete(k);
    });
    localStorage.setItem(storageKey,JSON.stringify([...stored]));saved=true;drafts=readDrafts();
  }catch{saved=false}
  status();
}
function route(){
  const p=new URLSearchParams(location.search);
  const id=p.get('id'),match=data.find(x=>x.id===id);
  language=p.get('lang')==='ja'?'ja':'en';
  showGroup(match?.group||(Object.hasOwn(groups,p.get('group'))?p.get('group'):(document.body.dataset.defaultGroup||'topics')),id);
}
function setLink(){
  const url=new URL(location.href);
  url.searchParams.set('group',group);
  if($('#section').value)url.searchParams.set('section',$('#section').value);else url.searchParams.delete('section');
  if(current)url.searchParams.set('id',current.id);else url.searchParams.delete('id');
  url.searchParams.set('lang',language);
  history.replaceState(null,'',url);
}
function showGroup(name,id){
  group=name;
  $$('[data-group]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.group===group));
  $('#search').value='';
  const rows=data.filter(r=>r.group===group);
  const picker=$('#section');
  picker.replaceChildren(new Option(t('全部分类')+' · '+rows.length,''));
  for(const section of new Set(rows.map(x=>x.section))){
    picker.add(new Option((sections[section]||section)+' · '+rows.filter(r=>r.section===section).length,section));
  }
  if(!rows.length){
    current=null;filtered=[];setLink();
    $('#views').replaceChildren();
    $('main').hidden=true;$('#notice').hidden=false;
    $('#notice').innerHTML='<svg viewBox="0 0 24 24"><path d="M3 7h6l2-3h4l2 3h4v13H3zM3 13h5l2 3h4l2-3h5"/></svg><h2>'+t('胶囊与模板')+'</h2><p>'+t('暂时无法获取清单，请刷新重试。')+'</p>';
    return;
  }
  $('#notice').hidden=true;$('main').hidden=false;
  const requested=new URLSearchParams(location.search).get('section');
  if(rows.some(r=>r.section===requested&&(!id||r.id===id)))picker.value=requested;
  filter(id||rows[0].id);
}
function filter(preferred){
  const word=$('#search').value.toLowerCase().trim().replace(/^#/,'');
  const section=$('#section').value;
  filtered=data.filter(r=>r.group===group&&(!section||section===r.section)&&
    [r.number,r.id,r.zh,...r.fields[0].slice(2)].join(' ').toLowerCase().includes(word));
  const games=$('#games'),mobile=$('#mobile');
  games.replaceChildren();mobile.replaceChildren();
  for(const r of filtered){
    const btn=make('button',null,'item');
    const img=make('img');img.alt='';img.loading='lazy';if(r.thumbnail){
      img.src=r.thumbnail;
    }else if(['C04','C12','C22'].includes(r.number)){
      img.className='bird-preview';img.src='/playablebatch1/translation/capsules/ja/'+r.number+'/dist/assets/bird.png';
    }else img.src=(r.group==='flora'?'/playablebatch1/flora/thumb/':'/playablebatch1/translation/thumb/')+r.number+'.jpg';
    const wrap=make('span');
    wrap.append(make('b',ui.isEnglish?r.fields[0][2]:(r.zh||r.fields[0][2])),make('small',(r.group==='ink'?'':'#'+r.number+' · ')+r.fields[0][3]));
    const dot=make('i');dot.hidden=!changed(r);dot.title=t('已修改');
    btn.append(img,wrap,dot);
    btn.onclick=()=>select(r); games.append(btn);
    mobile.add(new Option((r.group==='ink'?'':'#'+r.number+' ')+(ui.isEnglish?r.fields[0][2]:(r.zh||r.fields[0][2])),r.id));
  }
  mobile.disabled=!filtered.length;
  $('#empty').hidden=!!filtered.length;
  if(!filtered.length){
    mobile.add(new Option(t('没有匹配的作品'),''));
    current=null;$('#views').replaceChildren();$('.stage').hidden=true;$('.editor').hidden=true;
    return;
  }
  $('.stage').hidden=false;$('.editor').hidden=false;
  select(filtered.find(r=>r.id===preferred)||filtered[0]);
}
// Only templates with an approved cover.gif have a direct assignment.
const coverNumbers={T01:10,T02:15,T03:12,T04:13,T05:17,T06:14,T07:5,T08:9};
const coverNames=["日常の選択", "ピクセルコレクション", "トーストメーカー", "ビーズアート", "友だちモグラたたき", "フラッピーフライト", "ジャンプゲーム", "スキー", "ピンボール", "神から微妙まで", "タイムマシン", "パズル", "Z世代絵文字クイズ", "ひみつのコーヒー", "3Dスクイーズ", "せっけんカット", "隠れた天職診断"];
const coverRoot='/playablebatch1/translation/covers-ja/';
function coverFile(n){return String(n).padStart(2,'0')+'.gif';}
function showCovers(number){
  const dlg=make('dialog');
  dlg.id='covers-ja';dlg.setAttribute('aria-labelledby','covers-title');
  const heading=make('div',null,'titlebar'),title=make('h2',t('日文封面 · 17 张 GIF')),close=make('button',t('关闭'));
  title.id='covers-title';close.onclick=()=>dlg.close();heading.append(title,close);
  const image=make('img'),picker=make('select'),prev=make('button','‹'),next=make('button','›');
  picker.setAttribute('aria-label',t('选择日文封面'));picker.lang='ja';
  prev.setAttribute('aria-label',t('上一张封面'));next.setAttribute('aria-label',t('下一张封面'));
  coverNames.forEach((name,i)=>{
    const n=i+1,match=Object.keys(coverNumbers).find(k=>coverNumbers[k]===n);
    picker.add(new Option([match||String(n).padStart(2,'0'),name].filter(Boolean).join(' · '),n));
  });
  const controls=make('div',null,'actions'),links=make('div',null,'actions');
  const single=make('a',t('下载当前 GIF')),all=make('a',t('下载全部 17 张 ZIP'));
  all.download='Playable-Template-Covers-JA.zip';all.href=coverRoot+all.download;
  function update(n){
    picker.value=n;image.alt=coverNames[n-1];image.src=coverRoot+coverFile(n);
    single.href=image.src;single.download='Cover-JA-'+coverFile(n);
  }
  picker.onchange=()=>update(Number(picker.value));
  prev.onclick=()=>update((picker.selectedIndex+coverNames.length-1)%coverNames.length+1);
  next.onclick=()=>update((picker.selectedIndex+1)%coverNames.length+1);
  controls.append(prev,picker,next);links.append(single,all);dlg.append(heading,controls,image,links);
  dlg.onclose=()=>dlg.remove();
  document.body.append(dlg);update(coverNumbers[number]||1);dlg.showModal();
}
function select(r){
  const idx=filtered.indexOf(r);
  $('#mobile').value=r.id;
  $$('.item').forEach((b,i)=>b.setAttribute('aria-current',idx===i));
  const btn=$$('.item')[idx],list=$('#games');
  if(btn.offsetTop-list.offsetTop<list.scrollTop||btn.offsetTop-list.offsetTop+btn.offsetHeight>list.scrollTop+list.clientHeight)btn.scrollIntoView({block:'nearest'});
  $('#prev').disabled=idx===0; $('#next').disabled=idx===filtered.length-1;
  if(current===r){setLink();return;}
  current=r;mode='copy';setLink();
  $('#title').textContent=r.fields[0][2];
  $('.caption').textContent=t(r.collection==='addons-1215'?'画面文案已同步至英日试玩，可导出 CSV 校对。':['capsules','flora'].includes(r.group)?'含可编辑源码、运行文件、资源清单和检查脚本 · 校对稿请导出 CSV':'试玩和 ZIP 使用原包文案，校对稿请导出 CSV');
  $('#subtitle').textContent=(r.group==='ink'?t('基础模板'):'#'+r.number+' · '+(sections[r.section]||r.section)+(!ui.isEnglish&&r.zh?' · '+r.zh:''))+' · '+r.fields[0][3];
  const downloads=$('#downloads');
  downloads.replaceChildren();
  languages.forEach((lang,i)=>{
    if(r.downloads&&!r.downloads[i])return;
    const link=make('a');
    link.href=r.downloads?.[i]||(group==='flora'?'/playablebatch1/flora/packs/Flora-'+r.number+'-'+lang+'.zip':group==='ink'?'/playablebatch1/translation/ink/Magical-Ink-'+lang+'.zip':'/playablebatch1/translation/packs/Playable-'+r.number+'-'+lang+'.zip');
    link.download=link.href.split('/').pop();
    if(group==='capsules')link.download=link.download.replace('.zip','-source.zip');
    link.title=r.fields[0][i+2]+' · '+labels[i]+(['capsules','flora'].includes(group)?' · '+t('下载完整源码和运行包'):' ZIP');
    link.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg>';
    link.append(t(['capsules','flora'].includes(group)?(i?'日语源码 ZIP':'英文源码 ZIP'):(i?'下载日语版 ZIP':'下载英文版 ZIP')));
    downloads.append(link);
  });
  if(group==='capsules'&&r.collection!=='addons-1215'){
    const button=make('button',t(coverNumbers[r.number]?'日文封面':'封面图库'));
    button.title=t(coverNumbers[r.number]?'预览和下载本模板日文封面':'浏览全部 17 张日文封面');
    button.setAttribute('aria-haspopup','dialog');
    button.onclick=()=>showCovers(r.number);downloads.append(button);
  }
  renderViews();renderFields();
}
function resize(){
  const box=$('#views'),n=box.children.length;
  if(!n||!box.clientWidth)return;
  const [baseWidth,baseHeight]=current?.viewport||[360,600];
  const w=Math.max(1,Math.floor(Math.min(420,(box.clientWidth-(n-1)*parseFloat(getComputedStyle(box).gap))/n,(box.clientHeight-39)*baseWidth/baseHeight)));
  $$('.frame').forEach(el=>{
    el.style.width=w+'px';el.style.height=(w*baseHeight/baseWidth)+'px';
    el.firstChild.style.width=baseWidth+'px';el.firstChild.style.height=baseHeight+'px';
    el.firstChild.style.transform='scale('+w/baseWidth+')';
  });
}
// The packaged games start in silent feed preview mode inside a frame.
// The scene may mount after load (config, fonts or assets). Activate it once
// its interactive surface exists, and restore activity on tab return.
function sendActivity(game) {
  if(game.isConnected)game.contentWindow?.postMessage({type:'playable-active',active:!document.hidden},location.origin);
}
function connectGame(game){
  game.addEventListener('load',()=>{
    const doc=game.contentDocument;
    if(!doc||doc.URL==='about:blank')return;
    const child=game.contentWindow;
    const ready=()=>{
      if(!doc.querySelector('#root canvas,#root button,#root svg,#root input,#root video,#root [role="button"]'))return;
      observer.disconnect();
      child.requestAnimationFrame(()=>child.requestAnimationFrame(()=>sendActivity(game)));
    };
    const observer=new MutationObserver(ready);
    observer.observe(doc.body,{childList:true,subtree:true});
    ready();
    sendActivity(game);
    // Async scene replacements can install a new listener after the first paint.
    // Deliver the state synchronously before the very first real gesture.
    function enter(){
      child.removeEventListener('pointerdown',enter,true);
      child.removeEventListener('keydown',enter,true);
      if(game.isConnected&&!document.hidden)child.dispatchEvent(new child.MessageEvent('message',{
        source:window,origin:location.origin,data:{type:'playable-active',active:true}
      }));
    }
    // A game may preventDefault on the press to capture a drag. Give that
    // frame keyboard focus without taking it from the editor at page load.
    child.addEventListener('pointerdown',()=>{
      if(document.activeElement!==game)game.focus({preventScroll:true});
    },true);
    child.addEventListener('pointerdown',enter,true);
    child.addEventListener('keydown',enter,true);
    child.addEventListener('pagehide',()=>observer.disconnect(),{once:true});
  });
}
document.addEventListener('visibilitychange',()=>$$('#views iframe').forEach(sendActivity));
window.addEventListener('pageshow',()=>$$('#views iframe').forEach(sendActivity));
function renderViews(){
  const views=$('#views');views.replaceChildren();
  if(!current)return;
  $$('[data-lang]').forEach(b=>b.setAttribute('aria-pressed',language===b.dataset.lang));
  current.entries.forEach((src,i)=>{
    if(compact.matches&&language!==languages[i])return;
    const div=make('div',null,'view'),bar=make('div',labels[i],'bar'),link=make('a');
    link.target='_blank';link.rel='noopener';link.href=src;link.title=t('新窗口试玩')+' · '+labels[i];link.setAttribute('aria-label',link.title);link.dataset.label=t('新窗口试玩');
    link.innerHTML='<svg viewBox="0 0 24 24"><path d="M14 4h6v6m0-6L9 15m1-10H4v15h15v-6"/></svg>';
    bar.append(link);
    const frame=make('div',null,'frame'),game=make('iframe');
    connectGame(game);
    game.allow='camera; microphone; accelerometer; gyroscope';
    game.title=labels[i]+' · '+current.fields[0][i+2];game.src=src;
    frame.append(game);div.append(bar,frame);views.append(div);
  });
  resize();
}
const category=f=>f[0].endsWith('.label')?'labels':f[0].startsWith('source.')?'source':'copy';
function fit(t){
  t.style.height='auto';t.style.height=(t.scrollHeight+2)+'px';
}
function renderFields(){
  const fields=$('#fields');fields.replaceChildren();fields.scrollTop=0;
  $$('[data-mode]').forEach(b=>{
    const count=current.fields.filter(f=>category(f)===b.dataset.mode).length;
    b.hidden=!count;b.setAttribute('aria-pressed',b.dataset.mode===mode);
  });
  for(const f of current.fields.filter(f=>category(f)===mode)){
    const field=make('div',null,'field'),heading=make('h3',ui.fieldLabel(f[1]));
    heading.title=f[0];field.append(heading);
    languages.forEach((lang,i)=>{
      const label=make('label'),area=make('textarea');
      area.rows=1;area.lang=lang;area.spellcheck=false;area.value=value(current,f,i);
      area.setAttribute('aria-label',ui.fieldLabel(f[1])+' · '+labels[i]);
      const k=key(current,f,i);
      area.classList.toggle('changed',drafts.has(k));
      area.oninput=()=>{
        if(area.value===f[2+i])drafts.delete(k);else drafts.set(k,area.value);
        area.classList.toggle('changed',drafts.has(k));fit(area);save();
      };
      label.append(make('span',lang.toUpperCase()),area);field.append(label);
    });
    fields.append(field);
  }
  $$('#fields textarea').forEach(fit);status();
}
function exportDialog(){
  const scope=$('#scope');scope.replaceChildren();
  if(current)scope.add(new Option(t('当前作品')+' · '+current.fields[0][2],'current'));
  if(filtered.length>1)scope.add(new Option(t('当前列表')+' · '+filtered.length+(ui.isEnglish?' games':' 款'),'filtered'));
  scope.add(new Option(t('全部作品与模板')+' · '+data.length+(ui.isEnglish?' items':' 项'),'all'));
  if(drafts.size)scope.add(new Option(t('仅修改过的字段'),'changed'));
  $('#options').showModal();
}
function download(){
  const scope=$('#scope').value;
  const rows=scope==='current'?[current]:scope==='filtered'?filtered:data;
  const csv=[['Group','Section','Number','ID','Field','Label','English',ui.isEnglish?'Japanese':'日本語','English draft',ui.isEnglish?'Japanese draft':'日本語 校正','Edited']];
  for(const r of rows)for(const f of r.fields){
    const dirty=languages.some((_,i)=>drafts.has(key(r,f,i)));
    if(scope==='changed'&&!dirty)continue;
    csv.push([groups[r.group],sections[r.section],r.number,r.id,f[0],ui.fieldLabel(f[1]),f[2],f[3],value(r,f,0),value(r,f,1),dirty?'yes':'no']);
  }
  function quote(v){
    const s=String(v);
    return '"'+(/^[\s]*[=+@-]/.test(s)?"'":'')+s.replaceAll('"','""')+'"';
  }
  const blob=new Blob(['\uFEFF',csv.map(row=>row.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
  const a=make('a');a.href=URL.createObjectURL(blob);
  a.download='Playable-EN-JA-'+(scope==='current'?current.number:scope)+'.csv';a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}
async function start(){
  const catalogs=await Promise.all([
    '/playablebatch1/translation/catalog.json?v=merged-capsules-20261224',
    '/playablebatch1/flora/catalog.json?v=sync-20261224'
  ].map(async url=>{
    const res=await fetch(url);if(!res.ok)throw Error('Catalog '+res.status);return res.json();
  }));
  data=catalogs.flat();
  if(new Set(data.map(r=>r.id)).size!==data.length)throw Error('Duplicate game ID');
  $$('[data-group]').forEach(b=>b.onclick=()=>showGroup(b.dataset.group));
  $$('[data-lang]').forEach(b=>b.onclick=()=>{if(language===b.dataset.lang)return;language=b.dataset.lang;setLink();renderViews()});
  $$('[data-mode]').forEach(b=>b.onclick=()=>{mode=b.dataset.mode;renderFields()});
  $('#clear').onclick=()=>{$('#search').value='';$('#section').value='';filter()};
  $('#search').oninput=$('#section').onchange=()=>filter(current?.id);
  $('#mobile').onchange=e=>select(filtered.find(r=>r.id===e.target.value));
  $('#prev').onclick=()=>select(filtered[filtered.indexOf(current)-1]);
  $('#next').onclick=()=>select(filtered[filtered.indexOf(current)+1]);
  $('#restart').onclick=renderViews;
  $('#reset').onclick=()=>{
    if(!confirm(t('清除这款作品的全部本地修改，恢复英日原文？')))return;
    for(const f of current.fields)languages.forEach((_,i)=>drafts.delete(key(current,f,i)));
    save();renderFields();
  };
  $('#export').disabled=false;$('#export').onclick=exportDialog;
  $('#options').onclose=e=>{if(e.target.returnValue==='download')download();e.target.returnValue=''};
  compact.addEventListener('change',renderViews);
  new ResizeObserver(resize).observe($('#views'));
  window.addEventListener('resize',()=>$$('textarea').forEach(fit));
  window.addEventListener('storage',event=>{
    if(!Object.values(storageKeys).includes(event.key))return;
    drafts=readDrafts();
    if(current){if(document.activeElement?.tagName==='TEXTAREA')status();else renderFields();}
  });
  route();
}
start().catch(error=>{
  console.error(error);$('#notice').hidden=false;$('#notice').textContent=t('翻译清单加载失败，请刷新重试。');
});
