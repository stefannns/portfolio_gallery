/* Existing batches remain Italian; new topic prototypes use their English originals. */
(()=>{
 const versions=window.PlayableItalianGames||{};
 const topic=game=>window.PlayableTopicGames?.some(item=>item.taskId===game?.taskId);
 const language=()=>{const game=window.PlayableReviewLibrary?.getCurrent();return game?(topic(game)?'en':'it'):(new URLSearchParams(location.search).get('batch')==='topics'?'en':'it');};
 const supported=game=>!!game&&Object.hasOwn(versions,game.taskId);
 function source(game,value){if(topic(game))return value;const v=versions[game?.taskId];if(!v)return value;const u=new URL(v.entry,location.href);u.searchParams.set('lang','it');u.searchParams.set('localeVersion',v.revision);return u.href;}
 function reflect(game){const lang=game?(topic(game)?'en':'it'):language();document.querySelectorAll('[data-game-language]').forEach(c=>{c.value=lang;c.disabled=true;});document.querySelectorAll('[data-language-note]').forEach(c=>c.hidden=true);const url=new URL(location.href);url.searchParams.set('lang',lang);history.replaceState(history.state,'',url);}
 document.addEventListener('DOMContentLoaded',()=>reflect());
 window.PlayableReviewLocale={get language(){return language();},source,supported,reflect,set:()=>{}};
})();
