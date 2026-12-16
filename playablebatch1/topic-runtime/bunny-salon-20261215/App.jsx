const KIND='pet-salon';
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

const GROOM_STYLE={"coarse": false, "shadow": 0.27, "lean": 0.005};
const DEFAULTS={GUIDE:'Brush, wash, dry, then fluff',GUIDE_TOP:20,REPLAY:'Groom again',WIN:'Fresh & fluffy',GROOM_SPEED:1,CAT:'./assets/pet-states.webp',WET_CAT:'./assets/pet-wet.webp',ROOM:'./assets/salon-counter-v2.webp'};
const DARK=false,MULTITOUCH=false,HUD='none',DESCRIPTION='Groom a real cream-and-caramel lop-eared bunny: brush, wash, towel dry, then fluff its coat';
function createEngine(canvas,cfg,active,setUi){
 const s=toySurface(canvas),c=s.ctx,rand=seeded(71207),cat=loadToyImage(cfg.CAT,canvas,'petReady'),wetCat=loadToyImage(cfg.WET_CAT,canvas,'wetCatReady'),room=loadToyImage(cfg.ROOM,canvas,'sceneReady');
 const cells=[],particles=[],rings=[],voices=new Set();
 const coatLayer=document.createElement('canvas'),coatRevealMask=document.createElement('canvas');coatLayer.width=coatLayer.height=coatRevealMask.width=coatRevealMask.height=512;const coatContext=coatLayer.getContext('2d'),maskContext=coatRevealMask.getContext('2d');let coatDirty=true,coatStage=-1;
 const coatMask=[{"u":0.42308,"v":0.11538,"stages":[0,1,2,3]},{"u":0.5,"v":0.11538,"stages":[0,1,2,3]},{"u":0.57692,"v":0.11538,"stages":[0,1,2,3]},{"u":0.34615,"v":0.19231,"stages":[0,1,2,3]},{"u":0.42308,"v":0.19231,"stages":[0,1,2,3]},{"u":0.5,"v":0.19231,"stages":[0,1,2,3]},{"u":0.57692,"v":0.19231,"stages":[0,1,2,3]},{"u":0.65385,"v":0.19231,"stages":[0,1,2,3]},{"u":0.26923,"v":0.26923,"stages":[0,1,2,3]},{"u":0.34615,"v":0.26923,"stages":[0,1,2,3]},{"u":0.42308,"v":0.26923,"stages":[0,1,2,3]},{"u":0.5,"v":0.26923,"stages":[0,1,2,3]},{"u":0.57692,"v":0.26923,"stages":[0,1,2,3]},{"u":0.65385,"v":0.26923,"stages":[0,1,2,3]},{"u":0.73077,"v":0.26923,"stages":[0,1,2,3]},{"u":0.26923,"v":0.34615,"stages":[0,1,2,3]},{"u":0.34615,"v":0.34615,"stages":[0,1,2,3]},{"u":0.42308,"v":0.34615,"stages":[0,1,2,3]},{"u":0.5,"v":0.34615,"stages":[0,1,2,3]},{"u":0.57692,"v":0.34615,"stages":[0,1,2,3]},{"u":0.65385,"v":0.34615,"stages":[0,1,2,3]},{"u":0.73077,"v":0.34615,"stages":[0,1,2,3]},{"u":0.19231,"v":0.42308,"stages":[1,3]},{"u":0.26923,"v":0.42308,"stages":[0,1,2,3]},{"u":0.34615,"v":0.42308,"stages":[0,1,2,3]},{"u":0.42308,"v":0.42308,"stages":[0,1,2,3]},{"u":0.5,"v":0.42308,"stages":[0,1,2,3]},{"u":0.57692,"v":0.42308,"stages":[0,1,2,3]},{"u":0.65385,"v":0.42308,"stages":[0,1,2,3]},{"u":0.73077,"v":0.42308,"stages":[0,1,2,3]},{"u":0.80769,"v":0.42308,"stages":[0,1,3]},{"u":0.19231,"v":0.5,"stages":[0,1,2,3]},{"u":0.26923,"v":0.5,"stages":[0,1,2,3]},{"u":0.34615,"v":0.5,"stages":[0,1,2,3]},{"u":0.42308,"v":0.5,"stages":[0,1,2,3]},{"u":0.5,"v":0.5,"stages":[0,1,2,3]},{"u":0.57692,"v":0.5,"stages":[0,1,2,3]},{"u":0.65385,"v":0.5,"stages":[0,1,2,3]},{"u":0.73077,"v":0.5,"stages":[0,1,2,3]},{"u":0.80769,"v":0.5,"stages":[0,1,2,3]},{"u":0.19231,"v":0.57692,"stages":[0,1,2,3]},{"u":0.26923,"v":0.57692,"stages":[0,1,2,3]},{"u":0.34615,"v":0.57692,"stages":[0,1,2,3]},{"u":0.42308,"v":0.57692,"stages":[0,1,2,3]},{"u":0.5,"v":0.57692,"stages":[0,1,2,3]},{"u":0.57692,"v":0.57692,"stages":[0,1,2,3]},{"u":0.65385,"v":0.57692,"stages":[0,1,2,3]},{"u":0.73077,"v":0.57692,"stages":[0,1,2,3]},{"u":0.80769,"v":0.57692,"stages":[0,1,2,3]},{"u":0.19231,"v":0.65385,"stages":[0,1,3]},{"u":0.26923,"v":0.65385,"stages":[0,1,2,3]},{"u":0.34615,"v":0.65385,"stages":[0,1,2,3]},{"u":0.42308,"v":0.65385,"stages":[0,1,2,3]},{"u":0.5,"v":0.65385,"stages":[0,1,2,3]},{"u":0.57692,"v":0.65385,"stages":[0,1,2,3]},{"u":0.65385,"v":0.65385,"stages":[0,1,2,3]},{"u":0.73077,"v":0.65385,"stages":[0,1,2,3]},{"u":0.80769,"v":0.65385,"stages":[0,1]},{"u":0.19231,"v":0.73077,"stages":[0]},{"u":0.26923,"v":0.73077,"stages":[0,1,2,3]},{"u":0.34615,"v":0.73077,"stages":[0,1,2,3]},{"u":0.42308,"v":0.73077,"stages":[0,1,2,3]},{"u":0.5,"v":0.73077,"stages":[0,1,2,3]},{"u":0.57692,"v":0.73077,"stages":[0,1,2,3]},{"u":0.65385,"v":0.73077,"stages":[0,1,2,3]},{"u":0.73077,"v":0.73077,"stages":[0,1,2,3]},{"u":0.80769,"v":0.73077,"stages":[0,1]},{"u":0.26923,"v":0.80769,"stages":[0,1,2,3]},{"u":0.34615,"v":0.80769,"stages":[0,1,2,3]},{"u":0.42308,"v":0.80769,"stages":[0,1,2,3]},{"u":0.5,"v":0.80769,"stages":[0,1,2,3]},{"u":0.57692,"v":0.80769,"stages":[0,1,2,3]},{"u":0.65385,"v":0.80769,"stages":[0,1,2,3]},{"u":0.73077,"v":0.80769,"stages":[0,1,2,3]},{"u":0.26923,"v":0.88462,"stages":[0,1,2,3]},{"u":0.34615,"v":0.88462,"stages":[0,1,2,3]},{"u":0.42308,"v":0.88462,"stages":[0,1,2,3]},{"u":0.5,"v":0.88462,"stages":[0,1,2,3]},{"u":0.57692,"v":0.88462,"stages":[0,1,2,3]},{"u":0.65385,"v":0.88462,"stages":[0,1,2,3]},{"u":0.73077,"v":0.88462,"stages":[0,1,2,3]}];
 for(const cell of coatMask)cells.push({...cell,value:0});
 let phase='ready',step=0,tool=0,progress=0,held=false,dead=false,previous=0,raf=0,t=0,lastUi=-1,lastSound=-1,noise=null,pointer={x:195,y:300},oldPointer=null,toolFade=0,reaction=0,toolUses=0,washing=false,washTime=0;
 const washDuration=1.7;
 const toolCounts=[0,0,0,0];
 function layout(){
  // The pet and its shadow end before the real CSS toolbar, including on short phones.
  const bottom=s.h-50-79-16,top=Math.max(116,Math.min(160,s.h*.27)),size=Math.min(s.w*.88,Math.max(160,bottom-top));
  return{x:s.w/2-size/2,y:bottom-size,w:size,h:size,bottom};
 }
 function point(p){return{x:p.x*s.w,y:p.y*s.h};}
 function local(p,b=layout()){return{u:(p.x-b.x)/b.w,v:(p.y-b.y)/b.h};}
 function workingCells(){return cells.filter(cell=>cell.stages.includes(Math.min(step,3)));}
 function onCoat(p){const q=local(p),b=layout();return workingCells().some(cell=>Math.hypot((q.u-cell.u)*b.w,(q.v-cell.v)*b.h)<30);}
 function fraction(){const coat=workingCells();return coat.reduce((sum,cell)=>sum+cell.value,0)/coat.length;}
 function publish(force=false){
  progress=step===4?1:(step+fraction())/4;const n=Math.round(progress*100);
  if(force||n!==lastUi){lastUi=n;setUi({phase,score:step===4?100:n,tool,step,progress,washing});}
  canvas.dataset.phase=phase;canvas.dataset.step=String(step);canvas.dataset.progress=progress.toFixed(4);canvas.dataset.groomedCells=String(workingCells().filter(cell=>cell.value>.8).length);canvas.dataset.totalCells=String(workingCells().length);canvas.dataset.activeTool=String(tool);canvas.dataset.toolUses=String(toolUses);canvas.dataset.toolCounts=toolCounts.join(',');canvas.dataset.coatState=['tousled','brushed','wet','toweled','fluffy'][step];canvas.dataset.washing=String(washing);canvas.dataset.washTime=washTime.toFixed(3);canvas.dataset.wetFade=(step>1?1:step===1?fraction():0).toFixed(4);
  const b=layout();canvas.dataset.petBox=[b.x,b.y,b.w,b.h].map(n=>n.toFixed(2)).join(',');canvas.dataset.groomingBounds=[b.x+b.w*.12,b.y+b.h*.08,b.w*.76,b.h*.89].map(n=>n.toFixed(2)).join(',');
 }
 function hush(){for(const voice of voices){try{voice.stop();}catch(_){} }voices.clear();}
 function strokeSound(){
  if(!active.current||t-lastSound<.29||!audio.ctx||audio.ctx.state!=='running')return;lastSound=t;
  try{const ac=audio.ctx;if(!noise){noise=ac.createBuffer(1,Math.round(ac.sampleRate*.24),ac.sampleRate);const data=noise.getChannelData(0);for(let i=0;i<data.length;i++)data[i]=(rand()*2-1)*.34;}
   const source=ac.createBufferSource(),filter=ac.createBiquadFilter(),gain=ac.createGain();source.buffer=noise;filter.type=step===1?'lowpass':'bandpass';filter.frequency.value=[1900,1800,750,1100][step];filter.Q.value=step===1?1.1:.65;const now=ac.currentTime;gain.gain.setValueAtTime(0,now);gain.gain.linearRampToValueAtTime(.20,now+.025);if(step===1){filter.frequency.exponentialRampToValueAtTime(650,now+.21);gain.gain.linearRampToValueAtTime(.18,now+.08);gain.gain.linearRampToValueAtTime(.23,now+.12);}gain.gain.exponentialRampToValueAtTime(.001,now+.21);source.connect(filter);filter.connect(gain);gain.connect(ac.destination);source.onended=()=>{voices.delete(source);source.disconnect();filter.disconnect();gain.disconnect();};voices.add(source);source.start();source.stop(now+.23);
  }catch(_){}
 }
 function init(){coatDirty=true;coatStage=-1;phase='ready';step=tool=0;progress=0;held=false;oldPointer=null;toolFade=0;reaction=0;toolUses=0;washing=false;washTime=0;lastUi=-1;toolCounts.fill(0);for(const cell of cells)cell.value=0;particles.length=rings.length=0;hush();publish(true);}
 function finishStep(){
  const b=layout();coatDirty=true;step++;tool=Math.min(3,step);washing=false;for(const cell of cells)cell.value=0;held=false;oldPointer=null;toolFade=0;hush();audio.play(step===4?'win':'treat',step);rings.push({x:b.x+b.w/2,y:b.y+b.h*.55,age:0});
  if(step===4){phase='win';for(let i=0;i<16;i++)particles.push({x:b.x+b.w*(.2+rand()*.6),y:b.y+b.h*(.2+rand()*.7),vx:(rand()-.5)*45,vy:-15-rand()*24,age:0,life:1+rand(),kind:4,spin:rand()*6.28});}
  publish(true);
 }
 function startWash(){
  if(step!==1||washing||!active.current||phase==='win')return;
  washing=true;washTime=0;held=false;oldPointer=null;toolFade=0;toolUses++;toolCounts[1]++;publish(true);
  try{const ac=audio.ctx;if(!ac||ac.state!=='running')return;
   const buffer=ac.createBuffer(1,Math.round(ac.sampleRate*.5),ac.sampleRate),data=buffer.getChannelData(0);for(let i=0;i<data.length;i++)data[i]=(rand()*2-1)*.30;
   const source=ac.createBufferSource(),filter=ac.createBiquadFilter(),gain=ac.createGain(),now=ac.currentTime;source.buffer=buffer;source.loop=true;filter.type='lowpass';filter.frequency.value=1500;filter.Q.value=.6;
   gain.gain.setValueAtTime(0,now);gain.gain.linearRampToValueAtTime(.20,now+.07);gain.gain.setValueAtTime(.20,now+washDuration-.25);gain.gain.linearRampToValueAtTime(0,now+washDuration);
   source.connect(filter);filter.connect(gain);gain.connect(ac.destination);source.onended=()=>{voices.delete(source);source.disconnect();filter.disconnect();gain.disconnect();};voices.add(source);source.start();source.stop(now+washDuration);
  }catch(_){}
 }
 function mark(p,dose){
  const b=layout(),radius=Math.min(37,b.w*.18),q=local(p);let changed=0;
  for(const cell of workingCells()){const distance=Math.hypot((q.u-cell.u)*b.w,(q.v-cell.v)*b.h);if(distance<radius){const add=dose*(1-distance/radius)*clamp(cfg.GROOM_SPEED||1,.6,1.5);const old=cell.value;cell.value=Math.min(1,old+add);changed+=cell.value-old;}}
  if(changed>0)coatDirty=true;return changed;
 }
 function work(p){
  if(!held||phase==='win'||step===1||!oldPointer)return;const distance=Math.hypot(p.x-oldPointer.x,p.y-oldPointer.y);if(distance<1.6)return;
  const from={...oldPointer},samples=Math.min(36,Math.ceil(distance/7));let changed=0;
  for(let i=1;i<=samples;i++)changed+=mark({x:mix(from.x,p.x,i/samples),y:mix(from.y,p.y,i/samples)},.25);
  oldPointer={...p};pointer={...p};toolFade=1;
  if(changed>.001){
   toolUses++;toolCounts[step]++;reaction=1;strokeSound();
   for(let i=0;i<Math.min(5,Math.ceil(distance/9));i++)particles.push({x:p.x+(rand()-.5)*20,y:p.y+(rand()-.5)*20,vx:(rand()-.5)*25+(step===3?30:0),vy:step===1?20+rand()*20:step===3?-12-rand()*20:-15-rand()*15,age:0,life:.5+rand()*.5,kind:step,spin:rand()*6.28});
   if(fraction()>.91)finishStep();else publish();
  }
 }
 function cover(image){if(image.complete&&image.naturalWidth){
   const scale=Math.max(s.w/image.naturalWidth,s.h/image.naturalHeight)*1.10,w=image.naturalWidth*scale,h=image.naturalHeight*scale,pet=layout();
   // Keep the real paws/contact shadow on the photographed mat, between the
   // counter's back edge (54%) and its solid front lip (80%), on every ratio.
   const paws=pet.y+pet.h*.94,y=clamp(paws-image.naturalHeight*.68*scale,s.h-h,0);
   c.drawImage(image,(s.w-w)/2,y,w,h);
   canvas.dataset.counterBackY=(y+h*.54).toFixed(2);canvas.dataset.counterFrontY=(y+h*.80).toFixed(2);canvas.dataset.pawsY=paws.toFixed(2);canvas.dataset.background='pet-store-counter';
  }else{const g=c.createLinearGradient(0,0,0,s.h);g.addColorStop(0,'#f1eadf');g.addColorStop(1,'#e0d3bf');c.fillStyle=g;c.fillRect(0,0,s.w,s.h);}}
 function drawFrame(n,b,alpha=1,target=c){
  target.globalAlpha=alpha;
  if(n===2&&wetCat.complete&&wetCat.naturalWidth){
   // All five photographs share the same foot baseline and camera scale.
   target.drawImage(wetCat,b.x,b.y,b.w,b.h);
  }else if(cat.complete&&cat.naturalWidth){const frame=n<2?n:n-1,cw=cat.naturalWidth/2,ch=cat.naturalHeight/2;target.drawImage(cat,(frame%2)*cw,Math.floor(frame/2)*ch,cw,ch,b.x,b.y,b.w,b.h);}
  target.globalAlpha=1;
 }
 function refreshGroomLayer(stage){
  if(!coatDirty&&coatStage===stage)return;
  if(!cat.complete||!cat.naturalWidth||!wetCat.complete||!wetCat.naturalWidth)return;
  coatStage=stage;coatDirty=false;
  const k=512;coatContext.clearRect(0,0,k,k);maskContext.clearRect(0,0,k,k);
  drawFrame(stage+1,{x:0,y:0,w:k,h:k},1,coatContext);
  for(const cell of workingCells()){
   if(cell.value<=.005)continue;
   const x=cell.u*k,y=cell.v*k,r=39;
   const g=maskContext.createRadialGradient(x,y,5,x,y,r);g.addColorStop(0,'rgba(255,255,255,'+cell.value+')');g.addColorStop(.62,'rgba(255,255,255,'+cell.value+')');g.addColorStop(1,'rgba(255,255,255,0)');maskContext.fillStyle=g;maskContext.fillRect(x-r,y-r,r*2,r*2);
  }
  coatContext.globalCompositeOperation='destination-in';coatContext.drawImage(coatRevealMask,0,0);coatContext.globalCompositeOperation='source-over';
 }
 function drawGroomProgress(stage,b){
  drawFrame(stage,b);
  if(stage===1){const wet=fraction();if(wet>.001)drawFrame(2,b,wet);return;}
  if(stage===4)return;
  refreshGroomLayer(stage);c.drawImage(coatLayer,b.x,b.y,b.w,b.h);
  // Remaining tufts become a little easier to spot near the end of a step.
  if(active.current&&fraction()>.62&&!held){
   let shown=0;c.save();c.strokeStyle=GROOM_STYLE.coarse?'#8b6b4a99':'#fff6daaa';c.lineWidth=1.2;
   for(const cell of workingCells()){if(cell.value>.65||shown++>5)continue;const x=b.x+cell.u*b.w,y=b.y+cell.v*b.h;c.beginPath();c.moveTo(x-3,y+2);c.quadraticCurveTo(x,y-3,x+3,y);c.stroke();}c.restore();
  }
 }

 function drawCoatDetails(b,stage,amount){
  c.save();
  for(let i=0;i<cells.length;i+=stage===0?4:6){const cell=cells[i];if(cell.v<.39||cell.value>.95)continue;const x=b.x+cell.u*b.w,y=b.y+cell.v*b.h,a=(1-cell.value)*(1-amount*.2);c.globalAlpha=a*.27;c.lineWidth=stage===0?(GROOM_STYLE.coarse?1.5:1.1):2;c.strokeStyle=stage===0?'#987c5b':'#a6aaa0';c.beginPath();if(stage===0){c.moveTo(x-4,y-3);c.bezierCurveTo(x+7,y-6,x-5,y+6,x+5,y+4);c.bezierCurveTo(x+8,y+1,x,y-1,x+2,y+7);}else{c.moveTo(x-2,y-5);c.quadraticCurveTo(x+2,y,x-1,y+7);}c.stroke();
  }
  c.restore();
 }
 function drawShower(b){
  const strength=smooth(0,.14,washTime)*(1-smooth(washDuration-.3,washDuration,washTime)),cx=b.x+b.w*.5,end=b.bottom-3;
  c.save();c.globalAlpha=strength;ellipse2(c,cx,-5,38,12,'#a9bbba');ellipse2(c,cx,-2,33,7,'#dae4e0');c.lineCap='round';
  for(let i=0;i<19;i++){
   const spread=(i-9)/9;
   for(let y=(t*430+i*23)%82-82;y<end;y+=82){const y2=Math.min(end,y+31),x=cx+spread*(25+Math.max(0,y)/Math.max(1,end)*b.w*.27);c.strokeStyle=i%3?'#a7c9d98c':'#f4fcffbf';c.lineWidth=i%3?1.7:2.2;c.beginPath();c.moveTo(x,y);c.lineTo(x+spread*2.5,y2);c.stroke();}
  }
  c.restore();
 }
 function drawTool(p,index,alpha=1,ghost=false){
  c.save();c.translate(p.x+21,p.y+9);c.rotate(index===3?-.36:Math.sin(t*12)*.08);c.globalAlpha=alpha*(ghost?.73:1);c.shadowColor='#56453630';c.shadowBlur=8;c.shadowOffsetY=4;
  if(index===0){round2(c,-8,-55,15,42,7,'#a77d50');round2(c,-22,-20,44,38,13,'#c8a37b');round2(c,-18,-17,36,29,10,'#f2e4cd');c.shadowBlur=0;for(let row=0;row<4;row++)for(let col=0;col<6;col++)ellipse2(c,-13+col*5.3,-11+row*5.5,.9,1.8,'#715b46');}
  else if(index===1){
   c.strokeStyle='#a3b7b7';c.lineWidth=12;c.lineCap='round';c.beginPath();c.moveTo(16,35);c.quadraticCurveTo(17,10,4,-9);c.stroke();ellipse2(c,-4,-14,25,13,'#8eaaaa');ellipse2(c,-6,-17,22,11,'#dce7e3');c.shadowBlur=0;
   for(let i=0;i<5;i++){ellipse2(c,-20+i*7,-15,1.1,1.6,'#678787');c.strokeStyle='#b8d9e7aa';c.lineWidth=1.6;c.beginPath();c.moveTo(-20+i*7,-6);c.lineTo(-34+i*7,18);c.stroke();}
  }
  else if(index===2){round2(c,-28,-22,57,48,12,'#d1bdb4');round2(c,-24,-20,48,38,9,'#e8dad2');c.shadowBlur=0;line2(c,[{x:-18,y:12},{x:17,y:12}], '#ae958b',1);for(let i=0;i<6;i++)line2(c,[{x:-19+i*7,y:-13},{x:-19+i*7,y:5}],'#f5eeea',.7);}
  else{round2(c,-9,10,18,36,7,'#ad8e75');round2(c,-25,-16,48,33,14,'#95ab9d');round2(c,-39,-11,18,22,5,'#5c756a');ellipse2(c,14,1,10,11,'#c2d0c5');ellipse2(c,15,0,6,7,'#6c8377');c.shadowBlur=0;for(let i=0;i<3;i++){c.strokeStyle='#fff9';c.lineWidth=1.5;c.beginPath();c.moveTo(-44,-6+i*8);c.quadraticCurveTo(-62,-10+i*8,-74,-5+i*8);c.stroke();}}
  c.restore();
 }
 function draw(){
  s.begin();cover(room);const b=layout(),idle=phase==='ready'&&!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  for(let i=2;i>=0;i--)ellipse2(c,b.x+b.w*.51,b.y+b.h*.94,b.w*(GROOM_STYLE.shadow+i*.018),3+i*1.6,'#5f4c3310');
  c.save();if(idle){const breathe=1+Math.sin(t*1.7)*.0028;c.translate(s.w/2,b.bottom);c.scale(breathe,breathe);c.translate(-s.w/2,-b.bottom);}
  const stage=Math.min(4,step),a=step===4?0:fraction();
  c.translate(b.x+b.w*.5,b.bottom);c.rotate(Math.sin(t*1.7)*GROOM_STYLE.lean+Math.sin(t*8)*reaction*.006);c.scale(1+reaction*.005,1-reaction*.004);c.translate(-b.x-b.w*.5,-b.bottom);
  drawGroomProgress(stage,b);
  if(step===0||step===2)drawCoatDetails(b,step,a);
  // A light stroke moves the fur with the tool; it never moves the underlying hit area.
  if(held&&step===3){c.save();c.globalAlpha=.10+Math.sin(t*18)*.03;c.strokeStyle='#fff6e5';c.lineWidth=1;for(let i=0;i<9;i++){const y=pointer.y-28+i*7;c.beginPath();c.moveTo(pointer.x-53,y);c.quadraticCurveTo(pointer.x-10,y-10,pointer.x+15,y-3);c.stroke();}c.restore();}
  c.restore();
  if(washing)drawShower(b);
  for(const p of particles){const fade=1-p.age/p.life;c.save();c.globalAlpha=fade*(p.kind===4?.8:.6);c.translate(p.x,p.y);c.rotate(p.spin+p.age);if(p.kind===4)star2(c,0,0,4,'#b79863');else if(p.kind===3){c.strokeStyle='#fff7e5';c.lineWidth=1.2;c.beginPath();c.moveTo(-6,1);c.quadraticCurveTo(0,-4,8,0);c.stroke();}else if(p.kind===1){ellipse2(c,0,0,2,4,'#a9ccdd');ellipse2(c,-.5,-1,1,2,'#edf7fa');}else if(p.kind===2)ellipse2(c,0,0,2,3,'#f4f4f1');else{c.strokeStyle='#d1b99c';c.lineWidth=1;c.beginPath();c.moveTo(-3,2);c.bezierCurveTo(-5,-4,4,-5,2,2);c.stroke();}c.restore();}
  for(const ring of rings){c.save();c.globalAlpha=(1-ring.age/.8)*.32;c.strokeStyle='#fff8e8';c.lineWidth=2;c.beginPath();c.arc(ring.x,ring.y,25+ring.age*55,0,Math.PI*2);c.stroke();c.restore();}
  if(phase==='ready'&&!active.current){const p={x:b.x+b.w*(.48+Math.sin(t*1.6)*.16),y:b.y+b.h*(.58+Math.sin(t*2.2)*.10)};drawTool(p,0,.65,true);}
  else if(toolFade>0&&phase!=='win')drawTool(pointer,tool,toolFade);
  if(active.current&&phase==='running'){c.save();c.fillStyle='#665d51';c.textAlign='center';c.textBaseline='top';c.font='700 28px Poppins, sans-serif';c.fillText(Math.round(progress*100)+'%',s.w/2,30);c.font='700 14px Poppins, sans-serif';c.fillText(['Brush the coat','Tap to wash','Pat the coat dry','Fluff the coat'][step]||'',s.w/2,70);c.restore();}
  publish();
 }
 function tick(now){if(dead)return;const dt=Math.min(.035,(now-previous)/1000||.016);previous=now;if(s.visible()){
   t+=dt;reaction=Math.max(0,reaction-dt*2);if(!held)toolFade=Math.max(0,toolFade-dt*5);
   if(washing&&active.current){washTime=Math.min(washDuration,washTime+dt);const wet=smooth(.25,1.4,washTime);for(const cell of cells)cell.value=wet;if(washTime>=washDuration)finishStep();}
   for(const p of particles){p.age+=dt;p.x+=p.vx*dt;p.y+=p.vy*dt;p.vy-=dt*8;}while(particles[0]?.age>particles[0]?.life)particles.shift();while(particles.length>90)particles.shift();for(const ring of rings)ring.age+=dt;while(rings[0]?.age>.8)rings.shift();draw();
  }raf=requestAnimationFrame(tick);
 }
 init();raf=requestAnimationFrame(tick);
 return{down(p){if(phase==='win')return;if(step===1){startWash();return;}const q=point(p);if(!onCoat(q))return;held=true;oldPointer={...q};pointer={...q};toolFade=1;if(phase==='ready'){phase='running';publish(true);}},move(p){if(held)work(point(p));},up(){held=false;oldPointer=null;},cancel(){held=false;oldPointer=null;hush();},key(){},setTool(n){if(n!==step||phase==='win'||washing)return;tool=n;if(n===1)startWash();else publish(true);},reset:init,dispose(){dead=true;hush();cancelAnimationFrame(raf);for(const im of [cat,wetCat,room])im.onload=im.onerror=null;s.dispose();}};
}

createRoot(document.getElementById('root')).render(<PrototypeApp/>);
