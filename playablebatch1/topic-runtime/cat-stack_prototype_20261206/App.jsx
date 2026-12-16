import Matter from 'matter-js';
const KIND='cat-stack';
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

// Photographic atlases are inspected at runtime so replaceable images retain aligned bounds.
function petAtlas(src,widths,onReady,onError){
 const image=new Image(),state={image,frames:[],ready:false};
 // The native FYP sandbox has an opaque origin. Request CORS access before src
 // so the alpha-mask probe may read the downloaded pixels in that sandbox.
 image.crossOrigin='anonymous';
 image.onload=()=>{
  try{
   const tileW=image.naturalWidth/2,tileH=image.naturalHeight/2;
   for(let i=0;i<4;i++){
    const probe=document.createElement('canvas');probe.width=Math.floor(tileW);probe.height=Math.floor(tileH);const p=probe.getContext('2d',{willReadFrequently:true});
    p.drawImage(image,(i%2)*tileW,Math.floor(i/2)*tileH,tileW,tileH,0,0,probe.width,probe.height);
    const pixels=p.getImageData(0,0,probe.width,probe.height).data,points=[];let x0=probe.width,y0=probe.height,x1=0,y1=0;
    for(let y=0;y<probe.height;y+=3)for(let x=0;x<probe.width;x+=3)if(pixels[(y*probe.width+x)*4+3]>150){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);points.push({x,y});}
    if(points.length<30)throw Error('Pet image has no visible silhouette');
    const pad=4;x0=Math.max(0,x0-pad);y0=Math.max(0,y0-pad);x1=Math.min(probe.width,x1+pad);y1=Math.min(probe.height,y1+pad);
    points.sort((a,b)=>a.x-b.x||a.y-b.y);const cross=(a,b,d)=>(b.x-a.x)*(d.y-a.y)-(b.y-a.y)*(d.x-a.x),lower=[],upper=[];
    for(const point of points){while(lower.length>1&&cross(lower[lower.length-2],lower[lower.length-1],point)<=0)lower.pop();lower.push(point);}
    for(let k=points.length-1;k>=0;k--){const point=points[k];while(upper.length>1&&cross(upper[upper.length-2],upper[upper.length-1],point)<=0)upper.pop();upper.push(point);}
    const hull=lower.slice(0,-1).concat(upper.slice(0,-1)),w=widths[i],scale=w/(x1-x0),h=(y1-y0)*scale;
    const vertices=hull.filter((_,j)=>j%Math.max(1,Math.floor(hull.length/14))===0).map(q=>({x:(q.x-(x0+x1)/2)*scale,y:(q.y-(y0+y1)/2)*scale}));
    const strips=[];
    for(let slice=0;slice<14;slice++){
     const left=x0+(x1-x0)*slice/14,right=x0+(x1-x0)*(slice+1)/14,inStrip=points.filter(q=>q.x>=left&&q.x<right);
     if(inStrip.length<10)continue;let top=probe.height,bottom=0;for(const q of inStrip){top=Math.min(top,q.y);bottom=Math.max(bottom,q.y);}
     if((bottom-top)*scale<4)continue;
     strips.push({x:((left+right)/2-(x0+x1)/2)*scale,y:((top+bottom)/2-(y0+y1)/2)*scale,w:(right-left)*scale+.3,h:(bottom-top)*scale});
    }
    state.frames.push({sx:(i%2)*tileW+x0,sy:Math.floor(i/2)*tileH+y0,sw:x1-x0,sh:y1-y0,w,h,vertices,strips});
   }
   state.ready=true;onReady?.(state);
  }catch(error){onError?.(error);}
 };
 image.onerror=()=>onError?.(Error('Could not decode the pet photo'));image.src=src;
 state.dispose=()=>{image.onload=image.onerror=null;state.frames.length=0;};return state;
}
function drawPetFrame(c,atlas,index,x,y,width,flip=1,angle=0){
 if(!atlas.ready)return;const f=atlas.frames[index],w=width??f.w,h=f.h*w/f.w;c.save();c.translate(x,y);c.rotate(angle);c.scale(flip,1);c.drawImage(atlas.image,f.sx,f.sy,f.sw,f.sh,-w/2,-h,w,h);c.restore();
}
function photographicGround(c,image,w,h,fallback,anchor='top'){
 c.fillStyle=fallback;c.fillRect(0,0,w,h);if(image.complete&&image.naturalWidth){const scale=Math.max(w/image.naturalWidth,h/image.naturalHeight),iw=image.naturalWidth*scale,ih=image.naturalHeight*scale;c.drawImage(image,(w-iw)/2,anchor==='bottom'?h-ih:0,iw,ih);}
}

const DEFAULTS={GUIDE:'Tap to drop the cat',GUIDE_TOP:27,REPLAY:'Stack again',WIN:'Cozy tower!',GRAVITY:1,CATS:'./assets/cat-stack-atlas-v2.webp',ROOM:'./assets/cat-wallpaper-tile-v1.webp'};
const DARK=false,MULTITOUCH=false,HUD='score',DESCRIPTION='Tap to release a photographic cat as it moves side to side; smaller cats stack on a wider linen cushion';
function createEngine(canvas,cfg,active,setUi){
 const s=toySurface(canvas),c=s.ctx,rand=seeded(12606),engine=Matter.Engine.create({enableSleeping:true,positionIterations:10,velocityIterations:8});
 engine.gravity.y=clamp(Number(cfg.GRAVITY)||1,.65,1.5);
 const cats=[],hearts=[];let time=0,last=0,raf=0,acc=0,dead=false,phase='ready',score=0,held=false,nextX=195,nextKind=2,nextFlip=1,pending=null,pendingTime=0,landedAt=0,camera=0,cameraTarget=0,wallpaperPattern=null,started=false,sweep=0;
 const floor=Matter.Bodies.rectangle(195,480,286,24,{isStatic:true,friction:1,label:'cushion'});Matter.Composite.add(engine.world,floor);
 const room=loadToyImage(cfg.ROOM,canvas,'roomReady');
 canvas.dataset.petsReady='loading';
 const atlas=petAtlas(cfg.CATS,[123,136,102,143],()=>{
  canvas.dataset.petsReady='true';delete canvas.dataset.photoError;reset();
 },error=>{canvas.dataset.petsReady='error';canvas.dataset.photoError=String(error?.message||'Could not decode the cat photos');setUi({phase:'ready',score:0,problem:'Could not load the cat photos. Please reload.'});});
 function makeCat(kind,x,y,flip=1){
  const f=atlas.frames[kind],options={friction:1.05,frictionStatic:1.8,frictionAir:.035,restitution:.025,density:.0025,slop:.15,label:'cat'};
  // Compound opaque strips follow the back and belly instead of filling empty space in a convex hull.
  const parts=f.strips.map(r=>Matter.Bodies.rectangle(r.x*flip,r.y,r.w,r.h,options)),body=Matter.Body.create({...options,parts});
  const center={x:body.position.x*flip,y:body.position.y};Matter.Body.setPosition(body,{x,y});
  const cat={body,kind,flip,center,flash:0,scored:false,landed:false,stable:false,landTime:0};body.plugin.cat=cat;cats.push(cat);Matter.Composite.add(engine.world,body);return cat;
 }
 function chooseNext(){nextKind=Math.floor(rand()*4);nextFlip=rand()>.45?1:-1;sweep=0;nextX=195;pending=null;canvas.dataset.dropReady='true';}
 function reset(){
  if(!atlas.ready)return;
  for(const cat of cats)Matter.Composite.remove(engine.world,cat.body);
  cats.length=0;hearts.length=0;phase='ready';started=false;held=false;camera=cameraTarget=0;pending=null;pendingTime=0;landedAt=0;score=0;acc=0;
  chooseNext();nextKind=2;setUi({phase,score});canvas.dataset.placed='0';canvas.dataset.phase=phase;canvas.dataset.started='false';canvas.dataset.landed='false';canvas.dataset.assetsReady='true';
 }
 function finish(win=false){if(phase==='over'||phase==='win')return;phase=win?'win':'over';held=false;pending=null;setUi({phase,score});audio.play(win?'win':'lose');}
 function collision(event){
  if(phase!=='running')return;
  for(const pair of event.pairs){
   for(const body of [pair.bodyA.parent,pair.bodyB.parent]){
    const cat=body.plugin.cat;if(!cat||cat.body.isStatic)continue;
    const speed=Math.abs(pair.collision.depth)+body.speed;
    if(speed>1.3){cat.flash=Math.min(1,speed*.09);audio.play('land');}
    if(!cat.scored){cat.scored=true;cat.landed=true;cat.landTime=time;score++;landedAt=time;canvas.dataset.placed=String(score);setUi({phase,score});if(cat===pending)canvas.dataset.landed='true';if(score>=20)finish(true);}
   }
  }
 }
 Matter.Events.on(engine,'collisionStart',collision);
 function update(dt){
  time+=dt;
  if(atlas.ready&&!pending&&phase!=='over'&&phase!=='win'){sweep+=dt*1.05;nextX=195+((330-atlas.frames[nextKind].w)/2)*Math.sin(sweep);}
  if(active.current&&phase==='running'){
   acc=Math.min(acc+dt,.065);while(acc>=1/120){
    for(const cat of cats){
     const b=cat.body;if(b.isStatic||b.isSleeping)continue;
     // Living cats settle their weight while supported; an overhanging body can still topple.
     const supported=(b.position.x>68&&b.position.x<322&&b.bounds.max.y>463&&b.bounds.max.y<479)||cats.some(other=>other!==cat&&other.body.bounds.min.y>b.position.y&&Math.abs(b.bounds.max.y-other.body.bounds.min.y)<17&&b.position.x>other.body.bounds.min.x+13&&b.position.x<other.body.bounds.max.x-13);
     if(supported&&Math.abs(b.angle)<.65){b.torque-=b.angle*b.inertia*.000016;Matter.Body.setAngularVelocity(b,b.angularVelocity*.9);}
     if(Math.abs(b.angularVelocity)>.06)Matter.Body.setAngularVelocity(b,Math.sign(b.angularVelocity)*.06);
    }
    Matter.Engine.update(engine,1000/120);acc-=1/120;
   }
   for(const cat of cats){
    cat.flash*=Math.exp(-dt*11);if(cat.landed&&!cat.stable&&time-cat.landTime>.24&&cat.body.speed<.8&&Math.abs(cat.body.angle)<.3){cat.stable=true;hearts.push({x:cat.body.position.x,y:cat.body.bounds.min.y,age:0});audio.play('treat');}
    if(!cat.body.isStatic&&(cat.body.position.y>632||cat.body.position.x<-100||cat.body.position.x>490)){canvas.dataset.endReason=JSON.stringify({kind:cat.kind,x:cat.body.position.x,y:cat.body.position.y,angle:cat.body.angle,placed:score});finish();break;}
   }
   if(pending){pendingTime+=dt;if(pending.landed&&((time-landedAt>.35&&pending.body.speed<.8)||pendingTime>1.8))chooseNext();}
  }
  // Follow the tower after cats land, never a falling cat. The view rises
  // smoothly with accumulated height rather than bobbing down between drops.
  if(started){let top=468;for(const cat of cats)if(cat.landed)top=Math.min(top,cat.body.bounds.min.y);cameraTarget=Math.max(cameraTarget,Math.max(0,310-top));camera=mix(camera,cameraTarget,1-Math.exp(-dt*3.8));}
  for(const h of hearts)h.age+=dt;while(hearts[0]?.age>1.3)hearts.shift();
 }
 function cushion(){
  c.save();c.translate(0,camera);
  const g=c.createLinearGradient(0,467,0,494);g.addColorStop(0,'#d6ddcf');g.addColorStop(.2,'#b7c2b2');g.addColorStop(.8,'#8d9e8f');g.addColorStop(1,'#6e8275');round2(c,52,468,286,26,11,g);
  c.strokeStyle='#edf0dc99';c.lineWidth=1;c.setLineDash([3,3]);c.beginPath();c.roundRect(57,472,276,16,7);c.stroke();c.restore();
 }
 function catDraw(cat){
  const f=atlas.frames[cat.kind],b=cat.body;c.save();c.translate(b.position.x,b.position.y+camera);c.rotate(b.angle);c.scale(cat.flip,1);
  const amount=cat.flash*.065;c.scale(1+amount,1-amount);
  if(cat.landed&&!cat.stable&&Math.abs(b.angle)>.27){c.save();c.strokeStyle='#b7763f99';c.lineWidth=1.6;for(const side of[-1,1]){c.beginPath();c.moveTo(side*(f.w*.5+5),-9);c.quadraticCurveTo(side*(f.w*.5+10),0,side*(f.w*.5+5),9);c.stroke();}c.restore();}
  c.drawImage(atlas.image,f.sx,f.sy,f.sw,f.sh,-f.w/2-cat.center.x,-f.h/2-cat.center.y,f.w,f.h);c.restore();
 }
 function wallpaper(){
  c.fillStyle='#f18d89';c.fillRect(0,0,s.w,s.h);if(!room.complete||!room.naturalWidth)return;
  wallpaperPattern??=c.createPattern(room,'repeat');if(!wallpaperPattern)return;
  // The paper is fixed in world space. Moving the camera up moves its pattern
  // down with the tower, with repeat coverage through any portrait letterbox.
  const k=s.scale*390/room.naturalWidth,ox=s.ox,oy=s.oy+camera*s.scale;
  c.save();c.translate(ox,oy);c.scale(k,k);c.fillStyle=wallpaperPattern;c.fillRect(-ox/k,-oy/k,s.w/k,s.h/k);c.restore();c.fillStyle='#fff1dd19';c.fillRect(0,0,s.w,s.h);
 }
 function draw(){
  s.begin();wallpaper();s.world();cushion();
  if(atlas.ready){
   for(const cat of cats)catDraw(cat);
   if(!pending&&phase!=='over'&&phase!=='win'){
    const f=atlas.frames[nextKind],x=nextX,y=235;
    let landing=468;for(const cat of cats)if(x>cat.body.bounds.min.x-8&&x<cat.body.bounds.max.x+8)landing=Math.min(landing,cat.body.bounds.min.y);
    const groundY=landing+camera;c.save();c.strokeStyle=held?'#74543dcc':'#8c705d88';c.lineWidth=1.4;c.setLineDash([3,7]);c.beginPath();c.moveTo(x,y+f.h/2+8);c.lineTo(x,Math.max(y+f.h/2+12,groundY-8));c.stroke();c.restore();
    drawPetFrame(c,atlas,nextKind,x,y+f.h/2,f.w,nextFlip);
   }
  }
  for(const h of hearts){c.globalAlpha=1-h.age/1.3;heart2(c,h.x,h.y+camera-h.age*30-8,10,'#c58d83');c.globalAlpha=1;}
  canvas.dataset.phase=phase;canvas.dataset.held=String(held);canvas.dataset.dropReady=String(!pending&&atlas.ready&&phase!=='over'&&phase!=='win');canvas.dataset.cats=String(cats.length);canvas.dataset.pending=String(!!pending);canvas.dataset.camera=camera.toFixed(1);canvas.dataset.cameraTarget=cameraTarget.toFixed(1);canvas.dataset.wallpaperOffset=camera.toFixed(1);canvas.dataset.background='scrolling-wallpaper-only';canvas.dataset.nextX=nextX.toFixed(1);canvas.dataset.platformWidth='286';canvas.dataset.catScale='0.85';
 }
 function tick(now){if(dead)return;const dt=Math.min(.035,(now-last)/1000||.016);last=now;if(s.visible()){update(dt);draw();}raf=requestAnimationFrame(tick);}
 function releaseCat(){if(!atlas.ready||pending||phase==='over'||phase==='win')return;phase='running';started=true;pending=makeCat(nextKind,nextX,235-camera,nextFlip);Matter.Body.setPosition(pending.body,{x:nextX+pending.center.x*nextFlip,y:235-camera+pending.center.y});Matter.Body.setVelocity(pending.body,{x:0,y:0});pendingTime=0;landedAt=time;canvas.dataset.dropReady='false';canvas.dataset.landed='false';canvas.dataset.started=String(started);setUi({phase,score});audio.play('release');}
 raf=requestAnimationFrame(tick);
 return{
  down(){releaseCat();},move(){},up(){},
  cancel(){held=false;},key(code,on){if(on&&code==='Space')releaseCat();},reset,
  dispose(){dead=true;cancelAnimationFrame(raf);Matter.Events.off(engine,'collisionStart',collision);Matter.Composite.clear(engine.world,false);Matter.Engine.clear(engine);atlas.dispose();room.onload=room.onerror=null;s.dispose();}
 };
}

createRoot(document.getElementById('root')).render(<PrototypeApp/>);
