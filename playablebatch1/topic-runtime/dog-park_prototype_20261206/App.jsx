const KIND='dog-park';
import React,{useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),mix=(a,b,t)=>a+(b-a)*t;
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};
const audio={ctx:null,last:new Map(),voices:new Set(),unlock(){try{this.ctx??=new(window.AudioContext||window.webkitAudioContext)();this.ctx.resume()?.catch(()=>{});}catch(_){}},play(kind,variant=0){const c=this.ctx;if(!c||c.state!=='running'||document.hidden)return;const now=c.currentTime;if(now-(this.last.get(kind)??-100)<({land:.2,treat:.12,glass:.3,zap:.4}[kind]??.16))return;this.last.set(kind,now);try{const notes={hop:[330,570,.14],treat:[900,1300,.13],land:[130,85,.09],star:[720,1080,.24],metal:[200,140,.18],smoke:[160,190,.36],glass:[650,870,.32],splash:[140,65,.25],win:[620,1100,.3],lose:[230,82,.28],zap:[160,390,.12],grip:[490,760,.15],pose:[340,460,.08],release:[330,160,.16]}[kind]||[400,600,.15];while(this.voices.size>=4){const first=this.voices.values().next().value;try{first.stop();}catch(_){}this.voices.delete(first);}const o=c.createOscillator(),g=c.createGain(),master=c.createGain(),pitch=Math.pow(2,(variant%5)*2/12);o.type=['zap','metal'].includes(kind)?'triangle':'sine';o.frequency.setValueAtTime(notes[0]*pitch,now);o.frequency.exponentialRampToValueAtTime(notes[1]*pitch,now+notes[2]);g.gain.setValueAtTime(0,now);g.gain.linearRampToValueAtTime(.20,now+.008);g.gain.exponentialRampToValueAtTime(.0001,now+notes[2]);master.gain.value=['smoke','glass','star'].includes(kind)?.5:.72;o.connect(g);g.connect(master);master.connect(c.destination);this.voices.add(o);o.onended=()=>{this.voices.delete(o);o.disconnect();g.disconnect();master.disconnect();};o.start();o.stop(now+notes[2]+.02);}catch(_){}},stop(){for(const o of this.voices){try{o.stop();}catch(_){}}this.voices.clear();},pause(){this.stop();this.ctx?.suspend()?.catch(()=>{});},dispose(){this.stop();this.ctx?.close()?.catch(()=>{});this.ctx=null;this.last.clear();}};
async function readConfig(defaults){let timer;try{const raw=await Promise.race([fetch('./game.config.json').then(r=>r.ok?r.json():null),new Promise(r=>{timer=setTimeout(()=>r(null),700);})]);const c={...defaults};for(const e of [...(raw?.texts||[]),...(raw?.tweaks||[]),...(raw?.images||[])])c[e.id]=e.value??e.path;return c;}catch(_){return {...defaults};}finally{clearTimeout(timer);}}
function watchCanvas(canvas){const state={visible:true};const observer=typeof IntersectionObserver==='undefined'?null:new IntersectionObserver(entries=>{state.visible=entries[0]?.isIntersecting!==false;},{threshold:.01});observer?.observe(canvas);state.dispose=()=>observer?.disconnect();return state;}
const STYLE=`
@font-face{font-family:Poppins;src:url('./assets/Poppins-Regular.woff2');font-weight:400;font-display:swap}@font-face{font-family:Poppins;src:url('./assets/Poppins-Bold.woff2');font-weight:700;font-display:swap}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}html,body,#root{margin:0;width:100%;height:100%;overflow:hidden;background:#eae7df}.prototype{position:relative;width:100%;height:100%;overflow:hidden;touch-action:none;user-select:none;-webkit-user-select:none;font-family:Poppins,system-ui,sans-serif;color:#3d4038}.prototype canvas{display:block;width:100%;height:100%;outline:none;touch-action:none}.prototype canvas:focus-visible{outline:2px solid #a2c4b4;outline-offset:-3px}.guide{position:absolute;left:30px;right:30px;margin:0;text-align:center;font-size:18px;line-height:1.45;font-weight:700;pointer-events:none;animation:breathe 2.5s ease-in-out infinite;text-shadow:0 1px 7px #fffdf5dd}.dark .guide{color:#e4eff9;text-shadow:0 0 14px #78a7c966}.hud{position:absolute;left:30px;right:30px;top:30px;display:flex;justify-content:space-between;align-items:start;font-size:28px;line-height:1.2;font-weight:700;pointer-events:none;text-shadow:0 2px 8px #fffc}.hud.center{justify-content:center}.hud small{font-size:14px;font-weight:400;margin-left:4px}.fish-count{display:flex;flex-direction:column;align-items:center;gap:3px}.fish-count svg{width:25px;height:18px}.mobile-action{position:absolute;bottom:50px;left:50%;transform:translateX(-50%);min-width:138px;min-height:58px;border:1px solid #fff7;border-radius:30px;background:#4d6f61;color:#fff;font:700 18px Poppins;padding:14px 26px;box-shadow:0 5px 0 #314f44,0 12px 25px #25473b24;touch-action:none;cursor:pointer}.mobile-action:active,.mobile-action[data-held=true]{box-shadow:0 2px 0 #314f44,0 6px 15px #25473b22;transform:translate(-50%,3px)}button:focus-visible{outline:3px solid #afc4a4;outline-offset:4px}.mobile-action svg{width:20px;height:20px;vertical-align:middle;margin-right:9px}.hold-wrap{position:absolute;bottom:50px;left:50%;transform:translateX(-50%);width:192px;height:80px}.hold-wrap .mobile-action{bottom:0;width:192px}.prototype[data-kind=ladder] .hold-wrap{height:58px}.prototype[data-kind=ladder] .mobile-action:disabled{opacity:.65;cursor:default}.reach-track{position:absolute;left:17px;right:17px;top:0;height:6px;border-radius:8px;background:#415c4222;overflow:hidden;pointer-events:none}.reach-track i{display:block;height:100%;background:#b39463;border-radius:8px;transition:width 70ms linear,background 150ms}.reach-track[data-ready=true] i{background:#7da16b}.posebar{position:absolute;left:30px;right:30px;bottom:50px;display:flex;justify-content:center;gap:10px;padding:9px;background:#fcfbf4ed;border:1px solid #fff;border-radius:24px;box-shadow:0 8px 24px #5a443421;touch-action:none}.posebar button{position:relative;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;flex:1;min-width:0;min-height:78px;border:1px solid transparent;border-radius:16px;background:transparent;color:#656a5a;padding:5px 4px 6px;font:700 14px Poppins;cursor:pointer;touch-action:manipulation}.posebar button[aria-pressed=true]{border-color:#8fa581;background:#dfe8d5;color:#344b35}.posebar img{position:absolute;top:2px;width:66px;height:51px;object-fit:contain;pointer-events:none}.posebar span{position:relative;z-index:1}.outcome{position:absolute;inset:0;display:grid;place-items:center;background:#f4f1e4aa;padding:30px;backdrop-filter:blur(4px)}.outcome section{width:100%;max-width:286px;padding:28px 24px;border-radius:28px;background:#fffdf7f5;text-align:center;border:1px solid #fff;box-shadow:0 16px 55px #3d463123}.outcome-label{font-size:20px;font-weight:700;margin:0 0 12px}.result-value{font-size:52px;font-weight:700;line-height:1.15;margin:0 0 25px;color:#4d6f61}.result-value svg{display:block;width:38px;height:28px;margin:0 auto 9px}.outcome button{border:0;border-radius:25px;background:#4d6f61;color:white;font:700 18px Poppins;padding:13px 25px;cursor:pointer}.error{position:absolute;inset:20%;display:grid;place-items:center;text-align:center;font-size:18px}@keyframes breathe{50%{opacity:.68;transform:scale(.98)}}@media(prefers-reduced-motion:reduce){.guide{animation:none}}@media(max-width:350px){.guide{font-size:16px}.posebar{gap:5px;padding:7px}.posebar button{font-size:13px}.posebar img{width:55px}}
`;
function Fish(){return <svg viewBox="0 0 40 25" fill="#b88e50" aria-hidden="true"><path d="M29 12C24-1 8-1 2 12c6 13 22 13 27 0l10 10V2z"/><circle cx="11" cy="9" r="1.6" fill="#473321"/></svg>;}
const TOY_STYLE=`.sandbox-tools{position:absolute;left:30px;right:30px;bottom:50px;display:flex;gap:6px;justify-content:center;padding:7px;border:1px solid #fff9;border-radius:22px;background:#fbf8eeef;box-shadow:0 8px 25px #44523920}.sandbox-tools button{flex:1;min-width:0;min-height:53px;padding:5px 3px;border:1px solid transparent;border-radius:16px;background:transparent;color:#73765c;font:700 12px Poppins;cursor:pointer}.sandbox-tools button[aria-pressed=true]{background:#dce7cc;border-color:#a5b690;color:#465d3b}.sandbox-tools svg{display:block;margin:0 auto 4px;width:22px;height:18px}.sandbox-tools button.reset-tool{flex:0 0 48px}.toy-reset{position:absolute;top:30px;right:30px;width:50px;height:50px;border:1px solid #b5a486;border-radius:50%;background:#f5f0e6;color:#75654e;cursor:pointer}.toy-reset svg{width:23px;height:23px}.prototype[data-kind=dog-park] .guide{color:#fffdf4;text-shadow:0 1px 4px #243e29,0 0 16px #243e2988}.prototype[data-kind=dog-park] .sandbox-tools{background:#fffdf5ed;border-color:#ffffffe6;box-shadow:0 6px 22px #203e3033}.sandbox-tools button{font-size:13px}.prototype[data-kind=paw-pool] .outcome{background:#e5ddccaa;backdrop-filter:none}.prototype[data-kind=paw-pool] .outcome section{background:#f7f1e5;border-color:#dbc9ab;box-shadow:0 16px 45px #68513c33}.prototype[data-kind=paw-pool] .outcome button{background:#6d8e9d}.prototype[data-kind=paw-pool] .result-value{color:#6d8e9d}.prototype[data-kind=paw-pool] .guide{color:#6f5b48}.prototype[data-kind=cat-stack] .guide{top:22%!important;color:#493a31;text-shadow:0 1px 7px #fffa}.prototype[data-kind=frisbee-fetch] .guide{color:#fffdf4;text-shadow:0 1px 4px #27422a,0 0 14px #27422aaa}.prototype[data-kind=cat-stack] .outcome,.prototype[data-kind=frisbee-fetch] .outcome{backdrop-filter:none;background:#f2eee4db}.prototype[data-kind=cat-stack] .result-value{color:#718a77}.prototype[data-kind=frisbee-fetch] .hud{color:#284a35;text-shadow:0 1px 9px #fff9}.prototype[data-kind=aurora-dragon] .guide,.prototype[data-kind=blooming-spell] .guide{color:#e3e8ee;text-shadow:0 0 10px #0d1a2c}`;
function ResetGlyph(){return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9a8 8 0 1 1 0 6M4 4v5h5"/></svg>;}
const DOG_TREAT_STYLE=`.prototype[data-kind=dog-park] .treat-photo{position:relative;display:block;width:34px;height:26px;margin:0 auto 4px;pointer-events:none}.prototype[data-kind=dog-park] .treat-photo img,.prototype[data-kind=dog-park] .treat-photo svg{position:absolute;inset:0;display:block;width:100%;height:100%;margin:0;object-fit:contain}.prototype[data-kind=dog-park] .treat-photo img{opacity:0}.prototype[data-kind=dog-park] .treat-photo[data-ready=true] img{opacity:1}.prototype[data-kind=dog-park] .treat-photo[data-ready=true] svg{visibility:hidden}`;
function TreatGlyph({kind}){return <svg viewBox="0 0 30 24" aria-hidden="true">{kind===1?<path d="M7 7C0 1 0 13 7 12l12 0c7 6 10-5 3-5 7-6-5-10-6-3L9 5C7-1 1 2 7 7" fill="#cfac75"/>:kind===2?<><circle cx="15" cy="12" r="10" fill="#c7d94a"/><path d="M9 3c8 7 8 11 1 18M21 4c-7 6-7 10-1 16" fill="none" stroke="#fffce7" strokeWidth="1.5"/></>:<>{[6,15,24].map((x,i)=><rect key={x} x={x-4} y={i===1?3:12} width="8" height="7" rx="2" fill="#ad8250"/>)}</>}</svg>;}
function TreatPhoto({kind,src}){const[loaded,setLoaded]=useState('');return <span className="treat-photo" data-ready={loaded===src}><TreatGlyph kind={kind}/><img src={src} alt="" aria-hidden="true" draggable={false} decoding="async" onLoad={()=>setLoaded(src)} onError={()=>setLoaded('')}/></span>;}
const SALON_STYLE=`.salon-tools{position:absolute;left:30px;right:30px;bottom:50px;display:flex;gap:7px;padding:7px;border:1px solid #fffdf5;border-radius:23px;background:#fffdf7f2;box-shadow:0 6px 24px #705c431a}.salon-tools button{flex:1;min-width:0;min-height:58px;padding:6px 3px;border:1px solid transparent;border-radius:17px;background:transparent;color:#7b7a69;font:700 13px Poppins;cursor:pointer}.salon-tools button[aria-pressed=true]{background:#e4eadb;border-color:#bbc9af;color:#53684b}.salon-tools button:disabled{opacity:.4;cursor:default}.salon-tools svg{display:block;width:25px;height:24px;margin:0 auto 4px}.prototype[data-kind=pet-salon] .guide{color:#565b4b;text-shadow:0 1px 8px #fffc}.prototype[data-kind=pet-salon] .outcome{inset:auto 30px 50px;padding:0;background:transparent;backdrop-filter:none;display:block}.prototype[data-kind=pet-salon] .outcome section{max-width:none;padding:12px 16px;border-radius:23px;background:#fffdf7f5;box-shadow:0 6px 24px #705c431a}.prototype[data-kind=pet-salon] .outcome-label{font-size:18px;margin:0 0 8px}.prototype[data-kind=pet-salon] .outcome button{font-size:16px;padding:10px 24px;background:#738866}`;
function SalonGlyph({kind}){return <svg viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{kind===0?<><rect x="4" y="3" width="20" height="13" rx="5"/><path d="M8 7v5m4-5v5m4-5v5m4-5v5M12 16v8a2 2 0 0 0 4 0v-8"/></>:kind===1?<><path d="M7 24V8a5 5 0 0 1 10 0v1m-5 3h10l-2-3h-6zM13 16v2m4-2v3m4-3v2M13 22v1m4-1v2m4-2v1"/></>:kind===2?<><path d="M4 7h19v17H4zM4 11h19M8 7V4h18v17h-3"/><path d="M8 15h11M8 19h8"/></>:<><path d="M4 8h13a6 6 0 0 1 0 12H4zM4 8v12m13-12v12M12 20l2 6h5l-2-6M22 10h3m-3 4h4m-4 4h3"/><path d="M8 12v4m3-4v4"/></>}</svg>;}
function Arrow(){return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 13l7-7 7 7M12 6v14"/></svg>;}
const THEMED_BACKGROUND_STYLE=`.prototype[data-kind=puppy-snack] .guide,.prototype[data-kind=pet-salon] .guide{color:#fffdf5;text-shadow:0 1px 3px #273b2e,0 0 9px #273b2eb3}`;
function PrototypeApp(){
 const canvas=useRef(null),engine=useRef(null),active=useRef(window.parent===window),pointer=useRef(null);
 const [cfg,setCfg]=useState(DEFAULTS),[preview,setPreview]=useState(window.parent!==window),[ui,setUi]=useState({phase:'ready',score:0,pose:0}),[error,setError]=useState('');
 useEffect(()=>{let live=true;readConfig(DEFAULTS).then(c=>{if(live)setCfg(c);});return()=>{live=false;};},[]);
 useEffect(()=>{setError('');try{engine.current=createEngine(canvas.current,cfg,active,setUi);}catch(e){console.error(e);setError('Please reload to open this scene.');}return()=>{engine.current?.dispose();engine.current=null;};},[cfg]);
 useEffect(()=>{const cancel=()=>{pointer.current=null;engine.current?.cancel();audio.pause();};const message=e=>{if(e.source!==parent||e.origin!==location.origin||e.data?.type!=='playable-active')return;active.current=e.data.active===true;setPreview(!active.current);if(!active.current)cancel();};const down=e=>{if(!active.current||e.repeat||!['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','KeyA','KeyD','KeyW','KeyS','Digit1','Digit2','Digit3'].includes(e.code))return;e.preventDefault();audio.unlock();engine.current?.key(e.code,true);};const up=e=>engine.current?.key(e.code,false);const hidden=()=>{if(document.hidden)cancel();};window.addEventListener('message',message);window.addEventListener('blur',cancel);window.addEventListener('keydown',down);window.addEventListener('keyup',up);document.addEventListener('visibilitychange',hidden);return()=>{window.removeEventListener('message',message);window.removeEventListener('blur',cancel);window.removeEventListener('keydown',down);window.removeEventListener('keyup',up);document.removeEventListener('visibilitychange',hidden);audio.dispose();};},[]);
 const point=e=>{const r=canvas.current.getBoundingClientRect();return{x:(e.clientX-r.left)/r.width,y:(e.clientY-r.top)/r.height,id:e.pointerId};};
 const down=e=>{if(!active.current||e.button>0||(!MULTITOUCH&&pointer.current!==null))return;pointer.current=e.pointerId;try{e.currentTarget.setPointerCapture(e.pointerId);}catch(_){}audio.unlock();engine.current?.down(point(e));};const move=e=>{if(active.current)engine.current?.move(point(e));};const up=e=>{engine.current?.up(point(e));if(pointer.current===e.pointerId)pointer.current=null;};
 const over=['over','win'].includes(ui.phase);const holdDown=e=>{e.preventDefault();audio.unlock();try{e.currentTarget.setPointerCapture(e.pointerId);}catch(_){}engine.current?.down(point(e));};const holdUp=e=>engine.current?.up(point(e));
 return <main className={'prototype '+(DARK?'dark':'')} data-kind={KIND} data-preview={preview}><style>{STYLE}{TOY_STYLE}{SALON_STYLE}{DOG_TREAT_STYLE}{THEMED_BACKGROUND_STYLE}</style><canvas ref={canvas} tabIndex="0" role="img" aria-label={DESCRIPTION} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={()=>{pointer.current=null;engine.current?.cancel();}} onLostPointerCapture={up}/>
 {(error||ui.problem)&&<p className="error">{error||ui.problem}</p>}
 {!preview&&KIND==='parkour'&&ui.contextHint&&!over&&<p className="guide" style={{top:'86px',fontSize:'14px'}}>{ui.contextHint}</p>}
 {!preview&&KIND==='dog-park'&&<div className="sandbox-tools" role="group" aria-label="Dog treats and toys">{['Kibble','Biscuits','Tennis ball'].map((label,i)=><button key={label} type="button" aria-label={label} aria-pressed={(ui.tool??0)===i} onClick={()=>engine.current?.setTool(i)}><TreatPhoto kind={i} src={cfg[['TREAT_KIBBLE','TREAT_BISCUIT','TENNIS_BALL'][i]]||DEFAULTS[['TREAT_KIBBLE','TREAT_BISCUIT','TENNIS_BALL'][i]]}/>{label}</button>)}<button className="reset-tool" type="button" aria-label="Reset park" onClick={()=>engine.current?.reset()}><ResetGlyph/></button></div>}
 {!preview&&!over&&KIND==='cat-stack'&&<button className="toy-reset" type="button" aria-label="Reset stack" onClick={()=>engine.current?.reset()}><ResetGlyph/></button>}
 {!preview&&!over&&KIND==='pet-salon'&&<div className="salon-tools" role="group" aria-label="Grooming tools">{['Brush','Wash','Towel','Dryer'].map((label,i)=><button key={label} type="button" aria-label={label} aria-pressed={(ui.tool??0)===i} aria-busy={i===1&&ui.washing?true:undefined} disabled={i!==(ui.step??0)||!!ui.washing} onClick={()=>{audio.unlock();engine.current?.setTool(i);}}><SalonGlyph kind={i}/>{label}</button>)}</div>}
 {!preview&&!over&&KIND==='frisbee-fetch'&&ui.jumpHint&&<p className="guide fetch-jump-hint" style={{top:'27%'}}>{cfg.JUMP_HINT}</p>}
 {!preview&&!over&&KIND==='paw-pool'&&<button className="toy-reset" type="button" aria-label="Reset table" onClick={()=>engine.current?.reset()}><ResetGlyph/></button>}
 {ui.phase==='ready'&&!error&&<p className="guide" style={{top:`${cfg.GUIDE_TOP??30}%`}}>{cfg.GUIDE}</p>}
 {!preview&&ui.phase!=='ready'&&HUD!=='none'&&!over&&<div className={'hud '+(HUD==='run'?'':'center')}>{HUD==='run'?<><span className="fish-count"><Fish/>{ui.score}</span><span>{ui.distance}<small>m</small></span></>:<span>{ui.score}{HUD==='height'&&<small>m</small>}</span>}</div>}
 {!preview&&!over&&KIND==='gap'&&<div className="posebar" role="group" aria-label="Cat poses">{['Stand','Crouch','Jump'].map((name,index)=><button key={name} type="button" aria-label={name} aria-pressed={ui.pose===index} onClick={()=>{audio.unlock();engine.current?.setPose(index);}}><img src={cfg['POSE_'+name.toUpperCase()]} alt=""/><span>{name}</span></button>)}</div>}
 {!preview&&!over&&KIND==='flood'&&<button className="mobile-action" type="button" aria-label="Jump" onPointerDown={e=>{e.preventDefault();audio.unlock();engine.current?.jump();}} onClick={e=>{if(e.detail===0){audio.unlock();engine.current?.jump();}}}><Arrow/>Jump</button>}
 {!preview&&!over&&KIND==='ladder'&&<div className="hold-wrap"><button type="button" className="mobile-action" aria-label="Hold to stretch" disabled={!!ui.mode&&!['idle','stretching'].includes(ui.mode)} data-held={!!ui.held} onPointerDown={holdDown} onPointerMove={move} onPointerUp={holdUp} onPointerCancel={()=>engine.current?.cancel()} onLostPointerCapture={holdUp} onKeyDown={e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();audio.unlock();engine.current?.key('Space',true);}}} onKeyUp={e=>{if(['Enter',' '].includes(e.key))engine.current?.key('Space',false);}}>{ui.held?'Release to drop':'Hold to stretch'}</button></div>}
 {!preview&&over&&<div className="outcome"><section>{cfg.WIN&&ui.phase==='win'&&<p className="outcome-label" role={KIND==='pet-salon'?'status':undefined}>{cfg.WIN}</p>}{KIND!=='pet-salon'&&<p className="result-value" role="status">{HUD==='run'&&<Fish/>}{ui.score}{HUD==='height'?' m':''}</p>}<button type="button" onClick={()=>{pointer.current=null;engine.current?.reset();}}>{cfg.REPLAY}</button></section></div>}
 </main>;
}

function effectSurface(canvas){
 const ctx=canvas.getContext('2d',{alpha:false});if(!ctx)throw Error('Canvas unavailable');const viewport=watchCanvas(canvas),state={ctx,w:390,h:598,ratio:1};
 function resize(){const r=canvas.getBoundingClientRect();state.w=Math.max(1,r.width||canvas.clientWidth||390);state.h=Math.max(1,r.height||canvas.clientHeight||598);state.ratio=Math.min(window.devicePixelRatio||1,1.75);canvas.width=Math.round(state.w*state.ratio);canvas.height=Math.round(state.h*state.ratio);ctx.setTransform(state.ratio,0,0,state.ratio,0,0);}
 const ro=typeof ResizeObserver==='undefined'?null:new ResizeObserver(resize);ro?.observe(canvas);window.addEventListener('resize',resize);resize();
 state.visible=()=>!document.hidden&&viewport.visible;state.dispose=()=>{ro?.disconnect();viewport.dispose();window.removeEventListener('resize',resize);};return state;
}
function glowSprite(color,size=64){const c=document.createElement('canvas');c.width=c.height=size;const ctx=c.getContext('2d');const g=ctx.createRadialGradient(size/2,size/2,0,size/2,size/2,size/2);g.addColorStop(0,color+'b0');g.addColorStop(.2,color+'70');g.addColorStop(.5,color+'20');g.addColorStop(1,color+'00');ctx.fillStyle=g;ctx.fillRect(0,0,size,size);return c;}
function seeded(seed){return()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};}
function radialWash(ctx,w,h,inner,outer){ctx.fillStyle=outer;ctx.fillRect(0,0,w,h);const g=ctx.createRadialGradient(w*.5,h*.53,0,w*.5,h*.53,Math.max(w,h)*.65);g.addColorStop(0,inner);g.addColorStop(1,outer);ctx.fillStyle=g;ctx.fillRect(0,0,w,h);}

// Shared drawing primitives for the December 6 canvas prototypes.
function toySurface(canvas){
 const s=effectSurface(canvas);s.scale=1;s.ox=0;s.oy=0;canvas.dataset.ready='true';
 s.begin=()=>{s.scale=Math.min(s.w/390,s.h/598);s.ox=(s.w-390*s.scale)/2;s.oy=(s.h-598*s.scale)/2;s.ctx.setTransform(s.ratio,0,0,s.ratio,0,0);s.ctx.clearRect(0,0,s.w,s.h);};
 s.world=()=>{s.ctx.translate(s.ox,s.oy);s.ctx.scale(s.scale,s.scale);};
 s.point=p=>({x:(p.x*s.w-s.ox)/s.scale,y:(p.y*s.h-s.oy)/s.scale,id:p.id});
 return s;
}
function ellipse2(c,x,y,rx,ry,color){c.fillStyle=color;c.beginPath();c.ellipse(x,y,Math.max(.01,rx),Math.max(.01,ry),0,0,Math.PI*2);c.fill();}
function round2(c,x,y,w,h,r,color){c.fillStyle=color;c.beginPath();c.roundRect(x,y,w,h,r);c.fill();}
function line2(c,points,color,width=1){if(points.length<2)return;c.strokeStyle=color;c.lineWidth=width;c.lineCap='round';c.lineJoin='round';c.beginPath();points.forEach((p,i)=>i?c.lineTo(p.x,p.y):c.moveTo(p.x,p.y));c.stroke();}
function star2(c,x,y,r,color,turn=0){c.save();c.translate(x,y);c.rotate(turn);c.fillStyle=color;c.beginPath();for(let i=0;i<8;i++){const a=i*Math.PI/4,rr=i%2?r*.24:r;c.lineTo(Math.cos(a)*rr,Math.sin(a)*rr);}c.closePath();c.fill();c.restore();}
function heart2(c,x,y,size,color){c.save();c.translate(x,y);c.scale(size/20,size/20);c.fillStyle=color;c.beginPath();c.moveTo(0,7);c.bezierCurveTo(-22,-6,-7,-20,0,-9);c.bezierCurveTo(7,-20,22,-6,0,7);c.fill();c.restore();}
function loadToyImage(src,canvas,key){const im=new Image();im.onload=()=>{canvas.dataset[key]='true';};im.onerror=()=>{canvas.dataset[key]='error';};im.src=src;return im;}

const DEFAULTS={GUIDE:'Scatter treats for the dogs',GUIDE_TOP:27,REPLAY:'Again',WIN:'',PACE:1,DOGS:'./assets/dogs-overhead.png',PARK:'./assets/park-scene-v2.webp',DOG_WALK_GOLDEN:'./assets/dog-walk-golden-v1.webp',DOG_WALK_CORGI:'./assets/dog-walk-corgi-v1.webp',DOG_WALK_BICHON:'./assets/dog-walk-bichon-v1.webp',DOG_WALK_DACHSHUND:'./assets/dog-walk-dachshund-v1.webp',TREAT_KIBBLE:'./assets/treat-kibble-v1.webp',TREAT_BISCUIT:'./assets/treat-biscuit-v1.webp',TENNIS_BALL:'./assets/tennis-ball-v1.webp',DOG_REST_POSES:'./assets/dog-rest-poses-v1.webp'};
const DARK=false,MULTITOUCH=false,HUD='none',DESCRIPTION='A relaxed overhead dog park: scatter treats or throw a tennis ball for real dogs to fetch and bring back';
function createEngine(canvas,cfg,active,setUi){
 const s=toySurface(canvas),c=s.ctx,rand=seeded(61206),dogs=[],food=[],hearts=[],ripples=[],nibbles=[];
 function loadDogImage(src,key){const image=new Image();image.crossOrigin='anonymous';image.onload=()=>{canvas.dataset[key]='true';};image.onerror=()=>{canvas.dataset[key]='error';};image.src=src;return image;}
 canvas.dataset.photoCors='anonymous';
 const atlas=loadDogImage(cfg.DOGS,'petsReady'),park=loadDogImage(cfg.PARK,'sceneReady');
 const restAtlas=loadDogImage(cfg.DOG_REST_POSES||DEFAULTS.DOG_REST_POSES,'restPosesReady');
 const walkAtlases=['GOLDEN','CORGI','BICHON','DACHSHUND'].map((breed,i)=>loadDogImage(cfg['DOG_WALK_'+breed]||DEFAULTS['DOG_WALK_'+breed],'walkBreed'+i+'Ready'));
 const treats=['TREAT_KIBBLE','TREAT_BISCUIT'].map((key,i)=>({image:loadDogImage(cfg[key]||DEFAULTS[key],'treat'+i+'Ready'),prepared:false,bounds:null}));
 const tennisPhoto={image:loadDogImage(cfg.TENNIS_BALL||DEFAULTS.TENNIS_BALL,'ballPhotoReady'),prepared:false,bounds:null};
 canvas.dataset.treatsReady='false';canvas.dataset.treatImages='0';
 function photoBounds(photo){
  const image=photo.image;if(!image.complete||!image.naturalWidth)return null;
  if(!photo.prepared){
   photo.prepared=true;photo.bounds={x:0,y:0,w:image.naturalWidth,h:image.naturalHeight};
   // Inspect transparent framing once; subsequent frames draw only the useful photo.
   try{const probe=document.createElement('canvas');probe.width=probe.height=64;const p=probe.getContext('2d');p.drawImage(image,0,0,64,64);const rgba=p.getImageData(0,0,64,64).data;let left=64,top=64,right=-1,bottom=-1;
    for(let y=0;y<64;y++)for(let x=0;x<64;x++)if(rgba[(y*64+x)*4+3]>64){left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);}
    if(right>=left){left=Math.max(0,left-1);top=Math.max(0,top-1);right=Math.min(63,right+1);bottom=Math.min(63,bottom+1);photo.bounds={x:left/64*image.naturalWidth,y:top/64*image.naturalHeight,w:(right-left+1)/64*image.naturalWidth,h:(bottom-top+1)/64*image.naturalHeight};}
   }catch(_){}
  }
  return photo.bounds;
 }
 function treatPhoto(f){
  const treat=treats[f.kind],b=photoBounds(treat);if(!b)return false;const k=[14,20][f.kind]/Math.max(b.w,b.h),w=b.w*k,h=b.h*k;c.drawImage(treat.image,b.x,b.y,b.w,b.h,-w/2,-h/2,w,h);return true;
 }
 // The transparent cells stay intact. These centres compensate for the small
 // photographic framing differences, so changing paws never slides the dog.
 const walkCentres=[[[323.5,312.5],[314.5,312.5],[312.5,309.5],[316,308]],[[341.5,313.5],[305,298.5],[346.5,306],[304,299.5]],[[320,322.5],[307,309],[317,309.5],[314,303.5]],[[324.5,324],[304.5,324.5],[325.5,316],[307,316]]];
 const dogShadows=new Map(),restSprites=new Map();
 function walkingSprite(d){
  const image=walkAtlases[d.kind],tall=d.kind===3?99:d.kind===0?94:84;
  if(image.complete&&image.naturalWidth){const sw=image.naturalWidth/2,sh=image.naturalHeight/2,n=d.walkFrame,centre=walkCentres[d.kind][n];return{image,key:'walk:'+d.kind+':'+n,sx:(n%2)*sw,sy:Math.floor(n/2)*sh,sw,sh,x:-centre[0]/627*90,y:-centre[1]/627*tall,w:90,h:tall};}
  if(atlas.complete&&atlas.naturalWidth){const sw=atlas.naturalWidth/2,sh=atlas.naturalHeight/2;return{image:atlas,key:'still:'+d.kind,sx:(d.kind%2)*sw,sy:Math.floor(d.kind/2)*sh,sw,sh,x:-45,y:-tall/2,w:90,h:tall};}
  return null;
 }
 function restingSprite(d,posture){
  if(!restAtlas.complete||!restAtlas.naturalWidth)return null;
  const key='rest:'+d.kind+':'+posture;if(restSprites.has(key))return restSprites.get(key);
  const sw=restAtlas.naturalWidth/2,sh=restAtlas.naturalHeight/4,sx=(posture==='sleep'?1:0)*sw,sy=d.kind*sh;let left=0,top=0,right=64,bottom=64;
  // One tiny alpha scan per photograph, reused for every frame thereafter.
  try{const probe=document.createElement('canvas');probe.width=probe.height=64;const ctx=probe.getContext('2d');ctx.drawImage(restAtlas,sx,sy,sw,sh,0,0,64,64);const rgba=ctx.getImageData(0,0,64,64).data;left=top=64;right=bottom=0;
   for(let y=0;y<64;y++)for(let x=0;x<64;x++)if(rgba[(y*64+x)*4+3]>48){left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x+1);bottom=Math.max(bottom,y+1);}
   if(right<=left){left=top=0;right=bottom=64;}
  }catch(_){}
  left=Math.max(0,left-1);top=Math.max(0,top-1);right=Math.min(64,right+1);bottom=Math.min(64,bottom+1);
  const cropW=(right-left)/64*sw,cropH=(bottom-top)/64*sh,maxW=posture==='sleep'?(d.kind===3?68:62):55,maxH=posture==='sleep'?53:(d.kind===0?76:69),scale=Math.min(maxW/cropW,maxH/cropH),w=cropW*scale,h=cropH*scale;
  const sprite={image:restAtlas,key,sx:sx+left/64*sw,sy:sy+top/64*sh,sw:cropW,sh:cropH,x:-w/2,y:-h/2,w,h};restSprites.set(key,sprite);return sprite;
 }
 function dogLayers(d){
  const walk=walkingSprite(d),rest=restingSprite(d,d.restKind),blend=rest?d.restBlend:0,layers=[];
  if(walk&&blend<.998)layers.push({sprite:walk,opacity:1-blend});
  if(rest&&blend>.002){const old=d.restChange<1&&d.previousRestKind!==d.restKind?restingSprite(d,d.previousRestKind):null;if(old)layers.push({sprite:old,opacity:blend*(1-d.restChange)});layers.push({sprite:rest,opacity:blend*(old?d.restChange:1)});}
  return layers;
 }
 function dogTransform(d,ctx){
  if(d.activity==='eating'){const chew=Math.sin(d.stateAge*17);ctx.scale(1+chew*.018,1-chew*.012);}
  else if(d.restBlend>.05){const breathe=Math.sin(t*(d.restKind==='sleep'?1.7:2.5)+d.seed)*.012*d.restBlend;ctx.scale(1+breathe,1-breathe*.6);}
  else if(d.activity==='running'&&d.moving){const bound=Math.sin(d.gait*Math.PI/2)*.028;ctx.scale(1-bound*.5,1+bound);}
 }
 function dogShadow(d){
  for(const {sprite,opacity} of dogLayers(d)){
   let layers=dogShadows.get(sprite.key);
   if(!layers){
    // Keep each shadow tied to the actual fur/paw silhouette, also for rest poses.
    const mask=document.createElement('canvas');mask.width=128;mask.height=140;const m=mask.getContext('2d');m.drawImage(sprite.image,sprite.sx,sprite.sy,sprite.sw,sprite.sh,64+sprite.x,70+sprite.y,sprite.w,sprite.h);m.globalCompositeOperation='source-in';m.fillStyle='#21331d';m.fillRect(0,0,128,140);
    const kernel=[[0,0,.16],[-1,0,.12],[1,0,.12],[0,-1,.12],[0,1,.12],[-1,-1,.06],[1,-1,.06],[-1,1,.06],[1,1,.06],[-2,0,.03],[2,0,.03],[0,-2,.03],[0,2,.03]];
    const feather=radius=>{const image=document.createElement('canvas');image.width=128;image.height=140;const f=image.getContext('2d');for(const[x,y,weight]of kernel){f.globalAlpha=weight;f.drawImage(mask,x*radius,y*radius);}return image;};
    layers={cast:feather(2.2),contact:feather(.55)};dogShadows.set(sprite.key,layers);
   }
   const stamp=(image,x,y,alpha)=>{c.save();c.translate(d.x+x,d.y+y);c.rotate(d.a);dogTransform(d,c);c.globalAlpha=alpha*opacity;c.drawImage(image,-64,-70);c.restore();};
   stamp(layers.cast,-3.2,5,.17);stamp(layers.contact,0,.6,.11);
  }
 }
 let ball=null,throwGesture=null,ballThrows=0,ballSnatches=0,ballReturns=0,ballSerial=0;
 let t=0,previous=0,frame=0,dead=false,held=false,lastFood=0,lastScatterSound=-1,lastEatingSound=-1,tool=0,fed=0,treatsPlaced=0,gaitChanges=0,wokenDogs=0,behaviorChanges=0,phase='ready',drag={x:195,y:300};
 const behaviorVisits={walking:0,running:0,sitting:0,sleeping:0,waking:0,eating:0};
 function activity(d,next,duration){
  if(d.activity!==next){behaviorChanges++;behaviorVisits[next]++;}
  d.activity=next;d.stateAge=0;d.stateTime=duration;
  if(next==='sitting'||next==='sleeping'){
   const posture=next==='sleeping'?'sleep':'sit';if(d.restKind!==posture){d.previousRestKind=d.restKind;d.restKind=posture;d.restChange=0;}
   if(d.target?.owner===d)d.target.owner=null;d.target=null;d.moving=false;
  }
 }
 function wake(d){
  if(d.activity!=='sleeping'&&d.activity!=='sitting')return;
  const sleeping=d.activity==='sleeping';activity(d,'waking',sleeping?.48:.25);wokenDogs++;canvas.dataset.lastWokenDog=String(d.id);
 }
 function reserveTreat(f){
  let nearest=null,best=210;for(const d of dogs){if(d.fetchMode||d.eat>0||(d.cool||0)>.15)continue;const distance=Math.hypot(f.x-d.x,f.y-d.y);if(distance<best){nearest=d;best=distance;}}
  if(!nearest)return;if(nearest.target?.owner===nearest)nearest.target.owner=null;nearest.target=f;f.owner=nearest;wake(nearest);
 }
 const grass=document.createElement('canvas');grass.width=390;grass.height=598;const g=grass.getContext('2d');g.fillStyle='#aac383';g.fillRect(0,0,390,598);
 for(let i=0;i<13000;i++){const x=rand()*390,y=rand()*598;g.strokeStyle=['#9db477','#bfd196','#c1cf98','#90ac70','#a8c17e'][i%5];g.lineWidth=.7+rand();g.beginPath();g.moveTo(x,y);g.lineTo(x+rand()*3-1.5,y-1-rand()*4);g.stroke();}
 // The park covers the full canvas; on shorter phones it extends beyond the
 // nominal 390-unit world at the sides. Use the visible ground, not a fixed box.
 function field(){const k=Math.min(s.w/390,s.h/598),ox=(s.w-390*k)/2,oy=(s.h-598*k)/2,top=Math.min(112,s.h*.22);return{left:(12-ox)/k,right:(s.w-12-ox)/k,top:(top-oy)/k,bottom:(s.h-12-oy)/k,dogLeft:(32-ox)/k,dogRight:(s.w-32-ox)/k,dogTop:(top+36-oy)/k,dogBottom:(s.h-39-oy)/k,readyTop:(Math.max(top+36,s.h*.39)-oy)/k};}
 function keepDog(d,b){d.x=clamp(d.x,b.dogLeft,b.dogRight);d.y=clamp(d.y,phase==='ready'?b.readyTop:b.dogTop,b.dogBottom);}
 function wander(d,b){d.tx=mix(b.dogLeft,b.dogRight,rand());d.ty=mix(phase==='ready'?b.readyTop:b.dogTop,b.dogBottom,rand());}
 function init(){dogs.length=food.length=hearts.length=ripples.length=nibbles.length=0;ball=null;throwGesture=null;ballThrows=ballSnatches=ballReturns=ballSerial=0;fed=treatsPlaced=gaitChanges=wokenDogs=behaviorChanges=0;for(const name in behaviorVisits)behaviorVisits[name]=0;phase='ready';const b=field(),starts=['walking','sitting','walking','sleeping','running','walking'];
  for(let i=0;i<6;i++){const d={id:i,x:75+(i%3)*118,y:255+Math.floor(i/3)*140,a:rand()*6.28,vx:0,vy:0,kind:i%4,target:null,tx:0,ty:0,eat:0,cool:0,seed:rand()*8,gait:rand()*4,walkFrame:0,moving:false,fetchMode:'',activity:'',stateAge:0,stateTime:0,restKind:starts[i]==='sleeping'?'sleep':'sit',previousRestKind:'sit',restBlend:starts[i]==='sitting'||starts[i]==='sleeping'?1:0,restChange:1};keepDog(d,b);wander(d,b);activity(d,starts[i],[3.4,5.5,4.6,8,2.8,5.8][i]);dogs.push(d);}
  setUi({phase,score:0,tool});canvas.dataset.fed='0';canvas.dataset.treatsPlaced='0';canvas.dataset.placementAccepted='false';canvas.dataset.phase=phase;canvas.dataset.lastWokenDog='';
 }
 function removeFood(f){const i=food.indexOf(f);if(i>=0)food.splice(i,1);if(f.owner?.target===f)f.owner.target=null;}
 function scatter(p){if(tool===2)return;const b=field();lastFood=t;canvas.dataset.placementAccepted='false';if(p.x<b.left||p.x>b.right||p.y<b.top||p.y>b.bottom)return;
  if(phase!=='running'){phase='running';setUi({phase,score:fed,tool});}
  // Refresh crowded piles instead of silently discarding the player's input.
  for(const f of [...food])if(Math.hypot(f.x-p.x,f.y-p.y)<10)removeFood(f);
  while(food.length>87)removeFood(food[0]);
  food.push({x:p.x,y:p.y,life:30,born:t,kind:tool,owner:null});
  for(let i=0;i<2;i++){const x=clamp(p.x+(rand()-.5)*36,b.left,b.right),y=clamp(p.y+(rand()-.5)*30,b.top,b.bottom);if(food.every(f=>Math.hypot(f.x-x,f.y-y)>7))food.push({x,y,life:30,born:t,kind:tool,owner:null});}
  reserveTreat(food.find(f=>f.x===p.x&&f.y===p.y&&f.born===t));
  treatsPlaced++;canvas.dataset.treatsPlaced=String(treatsPlaced);canvas.dataset.lastTreatX=String(p.x);canvas.dataset.lastTreatY=String(p.y);canvas.dataset.placementAccepted='true';ripples.push({x:p.x,y:p.y,age:0});if(active.current&&t-lastScatterSound>.32){audio.play('pose',tool);lastScatterSound=t;}
 }
 function returnSpot(){
  const b=field(),k=Math.min(s.w/390,s.h/598),oy=(s.h-598*k)/2;
  // Return just above the bottom toolbar, never underneath its touch targets.
  return{x:(b.dogLeft+b.dogRight)/2,y:clamp((s.h-160-oy)/k,b.dogTop+70,b.dogBottom-15)};
 }
 function landingSpot(p){const b=field(),home=returnSpot();return{x:clamp(p.x,b.left+8,b.right-8),y:clamp(p.y,b.top+12,Math.max(b.top+57,home.y-28))};}
 function aimSpot(gesture){
  let x=gesture.end.x,y=gesture.end.y;const dx=x-gesture.start.x,dy=y-gesture.start.y,distance=Math.hypot(dx,dy);
  if(distance>12){const duration=Math.max(.1,t-gesture.started),extra=Math.min(85,distance/duration*.12);x+=dx/distance*extra;y+=dy/distance*extra;}
  return landingSpot({x,y});
 }
 function stopFetching(d,b){d.fetchMode='';if(d.activity==='running'){activity(d,'walking',2.5+rand()*2);wander(d,b);}}
 function launchBall(target){
  if(ball?.state==='carried'){canvas.dataset.throwAccepted='false';return;}
  const b=field(),home=returnSpot(),landing=landingSpot(target),distance=Math.hypot(landing.x-home.x,landing.y-home.y);
  for(const d of dogs)if(d.fetchMode)stopFetching(d,b);
  ball={id:++ballSerial,state:'flight',x:home.x,y:home.y,h:0,start:{...home},landing,duration:clamp(.5+distance/430,.56,1.05),height:clamp(42+distance*.16,48,100),age:0,spin:rand()*6.28,carrierId:null,winnerId:null,contenders:[],approach:{}};
  const candidates=[...dogs].sort((a,b)=>(Math.hypot(a.x-landing.x,a.y-landing.y)+(a.eat>0?80:0))-(Math.hypot(b.x-landing.x,b.y-landing.y)+(b.eat>0?80:0))).slice(0,3);
  candidates.forEach((d,i)=>{if(d.target?.owner===d)d.target.owner=null;d.target=null;d.fetchMode='chase';d.cool=0;ball.contenders.push(d.id);const angle=Math.atan2(d.y-landing.y,d.x-landing.x)+(i-1)*.15;ball.approach[d.id]={x:Math.cos(angle)*43,y:Math.sin(angle)*43};if(d.activity==='sitting'||d.activity==='sleeping')wake(d);else if(d.activity!=='eating'&&d.activity!=='waking')activity(d,'running',8);});
  if(phase!=='running'){phase='running';setUi({phase,score:fed,tool});}
  ballThrows++;canvas.dataset.throwAccepted='true';canvas.dataset.lastThrowX=String(landing.x);canvas.dataset.lastThrowY=String(landing.y);ripples.push({x:home.x,y:home.y,age:0});
  if(active.current&&t-lastScatterSound>.32){audio.play('pose',1);lastScatterSound=t;}
 }
 function stepBall(dt){
  if(!ball)return;ball.age+=dt;ball.spin+=dt*(ball.state==='flight'?5:ball.state==='bounce'?3:0);
  if(ball.state==='flight'){
   const p=clamp(ball.age/ball.duration,0,1);ball.x=mix(ball.start.x,ball.landing.x,p);ball.y=mix(ball.start.y,ball.landing.y,p);ball.h=4*ball.height*p*(1-p);
   if(p>=1){ball.state='bounce';ball.age=0;ball.rollX=(ball.landing.x-ball.start.x)*.065;ball.rollY=(ball.landing.y-ball.start.y)*.065;}
  }else if(ball.state==='bounce'){
   const b=field(),p=Math.min(1,ball.age/.42);ball.x=clamp(ball.x+ball.rollX*dt,b.left+5,b.right-5);ball.y=clamp(ball.y+ball.rollY*dt,b.top+5,returnSpot().y-18);ball.rollX*=Math.exp(-dt*5);ball.rollY*=Math.exp(-dt*5);ball.h=Math.sin(p*Math.PI)*13*(1-p*.35);
   if(p>=1){ball.state='ground';ball.h=0;ball.age=0;}
  }
 }
 function nosePoint(d){const length=d.kind===0?40:d.kind===3?39:35;return{x:d.x+Math.sin(d.a)*length,y:d.y-Math.cos(d.a)*length};}
 function resolveFetch(){
  if(!ball)return;
  if(ball.state==='ground'||ball.state==='bounce'&&ball.h<5){
   const candidates=dogs.filter(d=>d.fetchMode==='chase'&&d.activity==='running').map(d=>{const nose=nosePoint(d);return{d,noseDistance:Math.hypot(nose.x-ball.x,nose.y-ball.y),bodyDistance:Math.hypot(d.x-ball.x,d.y-ball.y)};}).filter(item=>item.noseDistance<18||item.bodyDistance<22).sort((a,b)=>a.noseDistance-b.noseDistance);
   if(candidates.length){
    const winner=candidates[0].d;ball.state='carried';ball.age=0;ball.h=2;ball.carrierId=ball.winnerId=winner.id;ballSnatches++;winner.fetchMode='carry';activity(winner,'running',8);
    const b=field();for(const d of dogs)if(d!==winner&&d.fetchMode)stopFetching(d,b);
    hearts.push({x:winner.x,y:winner.y-28,age:0});for(let i=0;i<6;i++)nibbles.push({x:ball.x,y:ball.y,vx:(rand()-.5)*45,vy:-25-rand()*25,age:0,star:true});
   }
  }
  if(ball.state==='carried'){
   const d=dogs.find(d=>d.id===ball.carrierId);if(!d)return;const nose=nosePoint(d),home=returnSpot();ball.x=nose.x;ball.y=nose.y;ball.h=2;
   if(Math.hypot(nose.x-home.x,nose.y-home.y)<18||Math.hypot(d.x-home.x,d.y-home.y)<20){
    ball.state='returned';ball.age=0;ball.x=home.x;ball.y=home.y;ball.h=0;ball.carrierId=null;ballReturns++;d.fetchMode='';d.vx=d.vy=0;d.cool=1.3;activity(d,'sitting',1.8+rand());wander(d,field());
    for(let i=0;i<3;i++)hearts.push({x:d.x+(i-1)*12,y:d.y-22-i*5,age:i*.08});ripples.push({x:home.x,y:home.y,age:0});setUi({phase,score:fed,tool,returns:ballReturns});
    if(active.current&&t-lastEatingSound>.28){audio.play('treat',ballReturns);lastEatingSound=t;}
   }
  }
 }
 function drawTennisBall(x,y,r,spin=0,opacity=1){
  c.save();c.globalAlpha=opacity;c.translate(x,y);c.rotate(spin);const b=photoBounds(tennisPhoto);
  if(b)c.drawImage(tennisPhoto.image,b.x,b.y,b.w,b.h,-r,-r,r*2,r*2);
  else{const color=c.createRadialGradient(-r*.35,-r*.4,r*.1,0,0,r);color.addColorStop(0,'#e4ed91');color.addColorStop(.6,'#b9ce55');color.addColorStop(1,'#839b35');ellipse2(c,0,0,r,r,color);c.save();c.beginPath();c.arc(0,0,r,0,Math.PI*2);c.clip();c.strokeStyle='#f3f0d6';c.lineWidth=Math.max(.9,r*.12);for(const side of [-1,1]){c.beginPath();c.ellipse(side*r*.95,0,r*.75,r*1.15,0,0,Math.PI*2);c.stroke();}c.restore();}
  c.restore();
 }
 function drawFetchGround(){
  if(tool!==2&&!ball)return;const home=returnSpot();
  c.save();c.strokeStyle=ball?.state==='returned'&&ball.age<1.5?'#f2edb1bb':'#fffdf170';c.lineWidth=1.5;c.setLineDash([4,5]);c.beginPath();c.ellipse(home.x,home.y,24,16,0,0,Math.PI*2);c.stroke();c.setLineDash([]);c.strokeStyle='#fffdf1aa';c.beginPath();c.moveTo(home.x-5,home.y-3);c.lineTo(home.x,home.y+2);c.lineTo(home.x+5,home.y-3);c.stroke();
  if(throwGesture){const aim=aimSpot(throwGesture),distance=Math.hypot(aim.x-home.x,aim.y-home.y),height=clamp(42+distance*.16,48,100);c.strokeStyle='#fffbe4aa';c.lineWidth=1.5;c.setLineDash([4,6]);c.beginPath();c.moveTo(home.x,home.y);c.quadraticCurveTo((home.x+aim.x)/2,(home.y+aim.y)/2-height*2,aim.x,aim.y);c.stroke();c.setLineDash([]);c.beginPath();c.ellipse(aim.x,aim.y,11,6,0,0,Math.PI*2);c.stroke();drawTennisBall(home.x,home.y-6,8,0,.9);}
  c.restore();
  if(ball&&ball.state!=='carried'){const height=ball.h||0;ellipse2(c,ball.x+height*.06,ball.y+2,Math.max(5,8-height*.025),Math.max(2,3-height*.009),`rgba(29,44,24,${.22-height*.0011})`);}
 }
 function drawFetchBall(){if(ball){const height=ball.h||0,r=ball.state==='carried'?6.3:7.5+height*.012;drawTennisBall(ball.x,ball.y-height,r,ball.spin);}}
 function background(){c.fillStyle='#6b893d';c.fillRect(0,0,s.w,s.h);if(park.complete&&park.naturalWidth){const cover=Math.max(s.w/park.naturalWidth,s.h/park.naturalHeight),w=park.naturalWidth*cover,h=park.naturalHeight*cover;c.drawImage(park,(s.w-w)/2,0,w,h);}s.world();if(!park.complete||!park.naturalWidth)c.drawImage(grass,0,0);}
 function dogDraw(d){c.save();c.translate(d.x,d.y);c.rotate(d.a);dogTransform(d,c);for(const{sprite,opacity}of dogLayers(d)){c.globalAlpha=opacity;c.drawImage(sprite.image,sprite.sx,sprite.sy,sprite.sw,sprite.sh,sprite.x,sprite.y,sprite.w,sprite.h);}c.restore();}
 function separateDogs(bounds){
  const support=(d,n)=>{const side=Math.cos(d.a)*n.x+Math.sin(d.a)*n.y,forward=Math.sin(d.a)*n.x-Math.cos(d.a)*n.y,rx=mix(d.kind===3?13:17,d.restKind==='sleep'?29:22,d.restBlend),ry=mix(d.kind===3?39:d.kind===0?38:32,d.restKind==='sleep'?23:29,d.restBlend);return Math.hypot(rx*side,ry*forward);};
  for(let pass=0;pass<3;pass++)for(let i=0;i<dogs.length;i++)for(let j=i+1;j<dogs.length;j++){
   const a=dogs[i],b=dogs[j],dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy)||.001;if(d>84)continue;
   const axes=[{x:dx/d,y:dy/d},{x:Math.cos(a.a),y:Math.sin(a.a)},{x:Math.sin(a.a),y:-Math.cos(a.a)},{x:Math.cos(b.a),y:Math.sin(b.a)},{x:Math.sin(b.a),y:-Math.cos(b.a)}];let depth=Infinity,normal=null;
   for(const n of axes){const overlap=support(a,n)+support(b,n)+2-Math.abs(dx*n.x+dy*n.y);if(overlap<=0){normal=null;break;}if(overlap<depth){depth=overlap;normal=n;}}
   if(!normal)continue;const sign=dx*normal.x+dy*normal.y>=0?1:-1,nx=normal.x*sign,ny=normal.y*sign,amount=Math.min(depth,18)*.51;
   const weightA=a.restBlend>.5||a.eat>0?.24:1,weightB=b.restBlend>.5||b.eat>0?.24:1,total=weightA+weightB;a.x-=nx*amount*2*weightA/total;a.y-=ny*amount*2*weightA/total;b.x+=nx*amount*2*weightB/total;b.y+=ny*amount*2*weightB/total;
   for(const dog of [a,b])keepDog(dog,bounds);
  }
 }
 function moveDog(d,tx,ty,pace,dt,b,focus=null){
  const dx=tx-d.x,dy=ty-d.y,dist=Math.hypot(dx,dy),running=d.activity==='running';let vx=dist>12?dx/dist*pace:0,vy=dist>12?dy/dist*pace:0;
  for(const o of dogs){if(o===d)continue;const ax=d.x-o.x,ay=d.y-o.y,dd=Math.hypot(ax,ay),space=o.restBlend>.5?62:51;if(dd<space&&dd>.01){vx+=ax/dd*(space-dd)*2.5;vy+=ay/dd*(space-dd)*2.5;}}
  d.vx=mix(d.vx,vx,1-Math.exp(-dt*6));d.vy=mix(d.vy,vy,1-Math.exp(-dt*6));const oldX=d.x,oldY=d.y;d.x+=d.vx*dt;d.y+=d.vy*dt;keepDog(d,b);
  const travel=Math.hypot(d.x-oldX,d.y-oldY);d.moving=travel>dt*5;
  if(d.moving){d.gait+=travel/(running?50:44)*4;const next=Math.floor(d.gait)%4;if(next!==d.walkFrame)gaitChanges++;d.walkFrame=next;}
  if(Math.hypot(d.vx,d.vy)>3||focus){const angle=focus?Math.atan2(focus.y-d.y,focus.x-d.x)+Math.PI/2:Math.atan2(d.vy,d.vx)+Math.PI/2;d.a+=Math.atan2(Math.sin(angle-d.a),Math.cos(angle-d.a))*(1-Math.exp(-dt*(running?10:8)));}
 }
 function update(dt){t+=dt;stepBall(dt);const b=field();for(const f of food)f.life-=dt;for(const d of dogs){
   d.moving=false;keepDog(d,b);d.stateAge+=dt;d.stateTime-=dt;d.cool=Math.max(0,d.cool-dt);
   const resting=d.activity==='sitting'||d.activity==='sleeping';d.restBlend=mix(d.restBlend,resting?1:0,1-Math.exp(-dt*9));d.restChange=Math.min(1,d.restChange+dt/ .42);
   if(d.target&&(!food.includes(d.target)||d.target.life<=0))d.target=null;
   if(d.activity==='eating'){
    d.eat=Math.max(0,d.eat-dt);d.vx=d.vy=0;if(d.stateTime<=0){activity(d,d.fetchMode?'running':'sitting',d.fetchMode?8:1.6+rand()*1.4);if(!d.fetchMode)wander(d,b);}continue;
   }
   if(d.fetchMode){
    if(!ball||ball.state==='returned'||d.fetchMode==='chase'&&ball.state==='carried'){stopFetching(d,b);}
    else{
     if(resting)wake(d);
     if(d.activity==='waking'){d.vx=d.vy=0;if(d.stateTime<=0)activity(d,'running',8);continue;}
     if(d.activity!=='running')activity(d,'running',8);
     let goal,focus;if(d.fetchMode==='carry'){goal=returnSpot();focus=goal;}
     else{focus=ball.state==='flight'?ball.landing:{x:ball.x,y:ball.y};const approach=ball.approach[d.id]||{x:0,y:0},waiting=ball.state==='flight'||ball.state==='bounce'&&ball.h>5;goal=waiting?{x:focus.x+approach.x,y:focus.y+approach.y}:focus;}
     const distance=Math.hypot(goal.x-d.x,goal.y-d.y),speed=(d.fetchMode==='carry'?115:142)*(cfg.PACE||1)*Math.min(1,Math.max(.3,distance/55));moveDog(d,goal.x,goal.y,speed,dt,b,focus);continue;
    }
   }
   if(resting){
    if(d.target)wake(d);
    else if(d.cool<=0){let best=d.activity==='sleeping'?185:250,found=null;for(const f of food){const distance=Math.hypot(f.x-d.x,f.y-d.y);if(f.life>0&&(f.owner===null||f.owner===d)&&distance<best){best=distance;found=f;}}if(found){d.target=found;found.owner=d;wake(d);}}
    if(d.activity==='sitting'||d.activity==='sleeping'){
     d.vx=d.vy=0;if(d.stateTime<=0){if(d.activity==='sitting'&&rand()<.48)activity(d,'sleeping',6+rand()*5);else activity(d,'waking',.55);}continue;
    }
   }
   if(d.activity==='waking'){
    d.vx=d.vy=0;if(d.stateTime<=0){activity(d,d.target?'running':'walking',2.5+rand()*2);if(!d.target)wander(d,b);}continue;
   }
   if(!d.target&&d.cool<=0){let best=Infinity;for(const f of food){const distance=Math.hypot(f.x-d.x,f.y-d.y);if(f.life>0&&(f.owner===null||f.owner===d)&&distance<best){best=distance;d.target=f;}}if(d.target){d.target.owner=d;if(best>115&&d.activity!=='running')activity(d,'running',5);}}
   let tx=d.target?.x??d.tx,ty=d.target?.y??d.ty,dx=tx-d.x,dy=ty-d.y,dist=Math.hypot(dx,dy);
   const noseLength=d.kind===0?40:d.kind===3?39:35,noseX=d.x+Math.sin(d.a)*noseLength,noseY=d.y-Math.cos(d.a)*noseLength;
   if(d.target&&(Math.hypot(d.target.x-noseX,d.target.y-noseY)<19||dist<18)){
    for(let i=0;i<7;i++)nibbles.push({x:noseX,y:noseY,vx:(rand()-.5)*50,vy:-18-rand()*24,age:0,star:false});d.target.life=0;d.target=null;d.eat=.72;d.cool=2.3;d.vx=d.vy=0;activity(d,'eating',d.eat);fed++;canvas.dataset.fed=String(fed);hearts.push({x:d.x,y:d.y-22,age:0});if(active.current&&t-lastEatingSound>.28){audio.play('treat',fed);lastEatingSound=t;}continue;
   }
   if(!d.target&&(d.stateTime<=0||dist<16)){
    if(d.activity==='running'){activity(d,rand()<.3?'sitting':'walking',2+rand()*2);wander(d,b);}
    else{const choice=rand();if(choice<.46)activity(d,'sitting',3+rand()*3);else{activity(d,choice<.66?'running':'walking',2.6+rand()*3);wander(d,b);}}
    if(d.activity==='sitting'){d.vx=d.vy=0;continue;}
    tx=d.tx;ty=d.ty;dx=tx-d.x;dy=ty-d.y;dist=Math.hypot(dx,dy);
   }
   // Faster, longer strides read as a short playful run; nearby food is approached
   // more slowly so paws and nose settle instead of skating around the pellet.
   const running=d.activity==='running',base=d.target?(dist>115&&running?133:80):(running?108:30),pace=base*(cfg.PACE||1)*Math.min(1,Math.max(.2,dist/55));
   moveDog(d,tx,ty,pace,dt,b,d.target?{x:tx,y:ty}:null);
  }
  for(const n of nibbles){n.age+=dt;n.x+=n.vx*dt;n.y+=n.vy*dt;n.vy+=60*dt;}while(nibbles[0]?.age>.6)nibbles.shift();
  separateDogs(b);resolveFetch();for(let i=food.length-1;i>=0;i--)if(food[i].life<=0)food.splice(i,1);for(const h of hearts)h.age+=dt;for(const r of ripples)r.age+=dt;while(hearts[0]?.age>1.5)hearts.shift();while(ripples[0]?.age>.7)ripples.shift();
 }
 function draw(){s.begin();background();drawFetchGround();for(const r of ripples){c.strokeStyle=`rgba(255,249,219,${(1-r.age/.7)*.7})`;c.lineWidth=2.4;c.beginPath();c.arc(r.x,r.y,12+r.age*46,0,6.28);c.stroke();}
  for(const f of food){if(f.owner&&t-f.born<1.15){c.save();c.globalAlpha=(1-(t-f.born)/1.15)*.8;c.strokeStyle='#fff2ba';c.lineWidth=2;c.beginPath();c.arc(f.x,f.y,11,0,Math.PI*2);c.stroke();c.restore();}c.save();c.translate(f.x,f.y);c.rotate(f.x*.13);ellipse2(c,1,2,5,3,'#4c56342b');if(!treatPhoto(f)){if(f.kind===1){round2(c,-5,-3,10,6,3,'#dcb77d');ellipse2(c,-4,-3,3,3,'#eed4a1');ellipse2(c,4,3,3,3,'#eed4a1');}else{round2(c,-4,-3,8,6,2,'#b38650');ellipse2(c,-1,-1,1,1,'#e9c695');}}c.restore();}
  const orderedDogs=[...dogs].sort((a,b)=>a.y-b.y);orderedDogs.forEach(dogShadow);orderedDogs.forEach(dogDraw);drawFetchBall();for(const n of nibbles){c.globalAlpha=1-n.age/.6;if(n.star)star2(c,n.x,n.y,3.8,'#fff0a9');else ellipse2(c,n.x,n.y,2.2,1.5,'#e6be81');}c.globalAlpha=1;for(const h of hearts){c.globalAlpha=Math.min(1,(1.5-h.age)*2);heart2(c,h.x+Math.sin(h.age*5)*5,h.y-h.age*32,11,'#d88d88');c.globalAlpha=1;}
  canvas.dataset.food=String(food.length);canvas.dataset.dogs=String(dogs.length);canvas.dataset.phase=phase;canvas.dataset.walkAssetsReady=String(walkAtlases.every(img=>img.complete&&img.naturalWidth>0));canvas.dataset.walkFrames=dogs.map(d=>d.walkFrame).join(',');canvas.dataset.movingDogs=String(dogs.filter(d=>d.moving&&d.eat<=0).length);canvas.dataset.eatingDogs=String(dogs.filter(d=>d.eat>0).length);canvas.dataset.gaitChanges=String(gaitChanges);canvas.dataset.treatImages=String(treats.filter(treat=>treat.image.complete&&treat.image.naturalWidth>0).length);canvas.dataset.treatsReady=String(canvas.dataset.treatImages==='2');canvas.dataset.dogStates=dogs.map(d=>d.activity).join(',');canvas.dataset.dogBehaviors=JSON.stringify(dogs.map(d=>({id:d.id,x:Math.round(d.x*10)/10,y:Math.round(d.y*10)/10,state:d.activity,frame:d.walkFrame,fetch:d.fetchMode})));canvas.dataset.sleepingDogs=String(dogs.filter(d=>d.activity==='sleeping').length);canvas.dataset.sittingDogs=String(dogs.filter(d=>d.activity==='sitting').length);canvas.dataset.runningDogs=String(dogs.filter(d=>d.activity==='running').length);canvas.dataset.walkingDogs=String(dogs.filter(d=>d.activity==='walking').length);canvas.dataset.wokenDogs=String(wokenDogs);canvas.dataset.behaviorChanges=String(behaviorChanges);canvas.dataset.behaviorVisits=JSON.stringify(behaviorVisits);const home=returnSpot();canvas.dataset.ballState=ball?.state||'idle';canvas.dataset.ballX=String(ball?.x??home.x);canvas.dataset.ballY=String(ball?.y??home.y);canvas.dataset.ballHeight=String(ball?.h||0);canvas.dataset.ballCarrierId=String(ball?.carrierId??'');canvas.dataset.ballWinnerId=String(ball?.winnerId??'');canvas.dataset.ballChasers=dogs.filter(d=>d.fetchMode==='chase').map(d=>d.id).join(',');canvas.dataset.ballCarriers=String(dogs.filter(d=>d.fetchMode==='carry').length);canvas.dataset.ballThrows=String(ballThrows);canvas.dataset.ballSnatches=String(ballSnatches);canvas.dataset.ballReturns=String(ballReturns);canvas.dataset.ballSerial=String(ball?.id||0);canvas.dataset.returnHomeX=String(home.x);canvas.dataset.returnHomeY=String(home.y);canvas.dataset.aiming=String(!!throwGesture);
 }
 function tick(now){if(dead)return;const dt=Math.min(.035,(now-previous)/1000||.016);previous=now;if(s.visible()){if(active.current||phase==='ready')update(dt);if(held&&tool!==2&&active.current&&t-lastFood>.18)scatter(drag);draw();}frame=requestAnimationFrame(tick);}
 init();frame=requestAnimationFrame(tick);return{
  down(p){
   drag=s.point(p);
   if(tool===2){held=false;if(ball?.state==='carried'){throwGesture=null;canvas.dataset.throwAccepted='false';const home=returnSpot();ripples.push({x:home.x,y:home.y,age:0});return;}throwGesture={start:{...drag},end:{...drag},started:t};}
   else{held=true;scatter(drag);}
  },
  move(p){if(held)drag=s.point(p);if(throwGesture)throwGesture.end=s.point(p);},
  up(p){held=false;if(throwGesture){if(p)throwGesture.end=s.point(p);const target=aimSpot(throwGesture);throwGesture=null;launchBall(target);}},
  cancel(){held=false;throwGesture=null;},key(){},setTool(n){tool=clamp(n,0,2);held=false;throwGesture=null;setUi({phase,score:fed,tool,returns:ballReturns});},reset(){held=false;init();},
  dispose(){dead=true;cancelAnimationFrame(frame);dogShadows.clear();restSprites.clear();for(const img of [atlas,park,restAtlas,tennisPhoto.image,...walkAtlases,...treats.map(treat=>treat.image)])img.onload=img.onerror=null;s.dispose();}
 };
}

createRoot(document.getElementById('root')).render(<PrototypeApp/>);
