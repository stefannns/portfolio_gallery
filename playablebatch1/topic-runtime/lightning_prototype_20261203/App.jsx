const KIND='lightning';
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
const TOY_STYLE=`.sandbox-tools{position:absolute;left:30px;right:30px;bottom:50px;display:flex;gap:6px;justify-content:center;padding:7px;border:1px solid #fff9;border-radius:22px;background:#fbf8eeef;box-shadow:0 8px 25px #44523920}.sandbox-tools button{flex:1;min-width:0;min-height:53px;padding:5px 3px;border:1px solid transparent;border-radius:16px;background:transparent;color:#73765c;font:700 12px Poppins;cursor:pointer}.sandbox-tools button[aria-pressed=true]{background:#dce7cc;border-color:#a5b690;color:#465d3b}.sandbox-tools svg{display:block;margin:0 auto 4px;width:22px;height:18px}.sandbox-tools button.reset-tool{flex:0 0 48px}.toy-reset{position:absolute;top:30px;right:30px;width:50px;height:50px;border:1px solid #b5a486;border-radius:50%;background:#f5f0e6;color:#75654e;cursor:pointer}.toy-reset svg{width:23px;height:23px}.prototype[data-kind=dog-park] .guide{color:#fffdf4;text-shadow:0 1px 4px #243e29,0 0 16px #243e2988}.prototype[data-kind=dog-park] .sandbox-tools{background:#fffdf5ed;border-color:#ffffffe6;box-shadow:0 6px 22px #203e3033}.sandbox-tools button{font-size:13px}.prototype[data-kind=paw-pool] .outcome{background:#e5ddccaa;backdrop-filter:none}.prototype[data-kind=paw-pool] .outcome section{background:#f7f1e5;border-color:#dbc9ab;box-shadow:0 16px 45px #68513c33}.prototype[data-kind=paw-pool] .outcome button{background:#6d8e9d}.prototype[data-kind=paw-pool] .result-value{color:#6d8e9d}.prototype[data-kind=paw-pool] .guide{color:#6f5b48}.prototype[data-kind=cat-stack] .guide{color:#5e5140;text-shadow:0 1px 7px #fffa}.prototype[data-kind=frisbee-fetch] .guide{color:#fffdf4;text-shadow:0 1px 4px #27422a,0 0 14px #27422aaa}.prototype[data-kind=cat-stack] .outcome,.prototype[data-kind=frisbee-fetch] .outcome{backdrop-filter:none;background:#f2eee4db}.prototype[data-kind=cat-stack] .result-value{color:#718a77}.prototype[data-kind=frisbee-fetch] .hud{color:#284a35;text-shadow:0 1px 9px #fff9}.prototype[data-kind=aurora-dragon] .guide,.prototype[data-kind=blooming-spell] .guide{color:#e3e8ee;text-shadow:0 0 10px #0d1a2c}`;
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

// Gesture-only musical sound design. Shares the game's context, with no workers,
// sensors, downloads, or autonomous preview audio.
function createMagicAudio(theme, options={}) {
 const profiles={
  aurelia:{notes:[261.63,293.66,329.63,392,440,523.25],bed:130.81,wave:'sine',cutoff:2400,period:.36,tail:.65},
  lightning:{notes:[146.83,196,220,293.66,392,440],bed:73.42,wave:'triangle',cutoff:2600,period:.22,tail:.24},
  constellation:{notes:[392,440,523.25,587.33,659.25,783.99],bed:196,wave:'sine',cutoff:3200,period:.3,tail:.8},
  fire:{notes:[130.81,164.81,196,261.63,293.66,392],bed:65.41,wave:'triangle',cutoff:1400,period:.27,tail:.23},
  void:{notes:[146.83,174.61,220,293.66,349.23,440],bed:73.42,wave:'sine',cutoff:1900,period:.36,tail:.65},
  ice:{notes:[587.33,659.25,783.99,880,1046.5,1174.66],bed:293.66,wave:'sine',cutoff:3400,period:.28,tail:.46},
  dragon:{notes:[196,220,261.63,293.66,392,440],bed:98,wave:'sine',cutoff:2300,period:.3,tail:.5},
  bloom:{notes:[329.63,392,440,523.25,659.25,783.99],bed:164.81,wave:'sine',cutoff:2800,period:.34,tail:.65}
 };
 const base=profiles[theme]||profiles.aurelia;
 const p=options.brightOnly?{...base,notes:base.notes.map(note=>note*2),wave:'sine',cutoff:5200,period:.28,tail:.30}:base,pointers=new Map(),voices=new Set();
 const stats={started:0,denied:0,peakVoices:0};
 let ctx=null,ownsContext=false,bus=null,bed=null,dead=false,gesture=0,startedGesture=-1,serial=0,lastIndex=-1;
 let x=.5,y=.5,motion=0,age=0,lastAccent=-10,lastRelease=-10,settling=false;
 const unit=(n,f=.5)=>Number.isFinite(n)?Math.max(0,Math.min(1,n)):f;
 const allowed=()=>!dead&&!document.hidden&&(!options.isActive||options.isActive());
 function releaseBus(){
  if(!bus)return;
  for(const node of [bus.input,bus.filter,bus.limit,bus.output])try{node.disconnect();}catch(_){}
  bus=null;
  if(ownsContext&&ctx){try{ctx.close()?.catch(()=>{});}catch(_){}ctx=null;}
 }
 function ensureBus(){
  if(bus)return true;
  if(!ctx||ctx.state!=='running')return false;
  try{
   const input=ctx.createGain(),filter=ctx.createBiquadFilter(),limit=ctx.createDynamicsCompressor(),output=ctx.createGain();
   input.gain.value=.5;filter.type='lowpass';filter.frequency.value=p.cutoff;filter.Q.value=.5;
   limit.threshold.value=-12;limit.knee.value=12;limit.ratio.value=5;limit.attack.value=.004;limit.release.value=.14;
   output.gain.value=.68;input.connect(filter);filter.connect(limit);limit.connect(output);output.connect(ctx.destination);
   bus={input,filter,limit,output};return true;
  }catch(_){stats.denied++;return false;}
 }
 function ended(voice){
  voices.delete(voice);for(const node of voice.nodes)try{node.disconnect();}catch(_){}
  if(dead&&voices.size===0)releaseBus();
 }
 function stopVoice(voice,fade=.025){
  if(voice.stopping)return;voice.stopping=true;
  const now=ctx?.currentTime||0;
  try{voice.gain.gain.cancelScheduledValues(now);voice.gain.gain.setTargetAtTime(.0001,now,Math.max(.004,fade/4));voice.source.stop(now+fade);}catch(_){ended(voice);}
 }
 function room(priority){
  for(const voice of [...voices])if(voice.end<=ctx.currentTime)ended(voice);
  const live=[...voices].filter(v=>!v.stopping);
  if(live.length<8)return true;
  const candidate=live.filter(v=>!v.loop&&v.priority<=priority).sort((a,b)=>a.priority-b.priority||a.end-b.end)[0];
  if(!candidate)return false;stopVoice(candidate,.012);return true;
 }
 function tone(frequency,duration,weight=1,delay=0,to=frequency,priority=1,wave=p.wave){
  if(!allowed()||!ensureBus()||!room(priority))return;
  try{
   const now=ctx.currentTime+delay,source=ctx.createOscillator(),gain=ctx.createGain(),trim=ctx.createGain();
   source.type=wave;source.frequency.setValueAtTime(Math.max(40,frequency),now);
   source.frequency.exponentialRampToValueAtTime(Math.max(40,to),now+duration*.8);
   gain.gain.setValueAtTime(.0001,now);gain.gain.linearRampToValueAtTime(.20,now+(theme==='lightning'?.006:.018));
   gain.gain.exponentialRampToValueAtTime(.0001,now+duration);trim.gain.value=Math.max(.08,Math.min(1,weight));
   source.connect(gain);gain.connect(trim);trim.connect(bus.input);
   const voice={source,gain,nodes:[source,gain,trim],end:now+duration+.02,priority,loop:false,stopping:false};
   voices.add(voice);stats.started++;stats.peakVoices=Math.max(stats.peakVoices,voices.size);
   source.onended=()=>ended(voice);source.start(now);source.stop(voice.end);
  }catch(_){stats.denied++;}
 }
 function note(){
  let index=(Math.floor(x*p.notes.length)+serial++)%p.notes.length;
  if(index===lastIndex)index=(index+2)%p.notes.length;lastIndex=index;return p.notes[index];
 }
 function startBed(){
  if(options.bed===false||bed||!ensureBus())return;
  bed=[];
  for(let i=0;i<2;i++){
   if(!room(0))break;
   try{
    const source=ctx.createOscillator(),gain=ctx.createGain(),trim=ctx.createGain(),now=ctx.currentTime;
    source.type=theme==='fire'&&i===0?'triangle':'sine';source.frequency.value=p.bed*(i?2.004:1);
    gain.gain.setValueAtTime(.0001,now);gain.gain.linearRampToValueAtTime(.18,now+.14);trim.gain.value=i?.035:.07;
    source.connect(gain);gain.connect(trim);trim.connect(bus.input);
    const voice={source,gain,trim,nodes:[source,gain,trim],end:Infinity,priority:0,loop:true,stopping:false};
    voices.add(voice);bed.push(voice);stats.started++;stats.peakVoices=Math.max(stats.peakVoices,voices.size);
    source.onended=()=>ended(voice);source.start(now);
   }catch(_){stats.denied++;}
  }
 }
 function stopBed(){if(!bed)return;for(const voice of bed)stopVoice(voice,.08);bed=null;}
 function startCue(){
  if(!pointers.size||startedGesture===gesture||!allowed()||ctx?.state!=='running')return;
  startedGesture=gesture;startBed();const f=note();
  if(options.brightOnly){tone(f,.30,.65,0,f,2,'sine');tone(f*2,.20,.12,.025,f*2,2,'sine');}
  else if(theme==='lightning'){tone(f,.12,.95,0,f*2,2);tone(f*2,.13,.32,.025,f*1.5,2);}
  else if(theme==='fire'){tone(f,.2,.8,0,f*.55,2);tone(f*3,.14,.22,.015,f*2,2);}
  else if(theme==='void'){tone(f,.48,.8,0,f*.5,2);tone(f*3,.5,.32,.035,f*2,2);}
  else{tone(f,p.tail,.85,0,f*1.003,2);tone(f*1.5,p.tail*.7,.25,.035,f*1.5,2);}
 }
 function unlock(){
  if(!allowed())return;
  try{
   if(!ctx||ctx.state==='closed'){
    const shared=options.sharedAudio||null;
    if(shared){shared.unlock();ctx=shared.ctx;ownsContext=false;}
    else{const Context=window.AudioContext||window.webkitAudioContext;if(!Context)return;ctx=new Context({latencyHint:'interactive'});ownsContext=true;}
   }
   if(!ctx)return;
   const resume=ctx.resume();
   if(ctx.state==='running')startCue();
   resume?.then(()=>{if(allowed())startCue();}).catch(()=>{stats.denied++;});
  }catch(_){stats.denied++;}
 }
 function down(point){
  if(!allowed()||pointers.size>=4)return;
  const id=point.id??0;if(pointers.has(id))return;
  const first=pointers.size===0;x=unit(point.x);y=unit(point.y);
  pointers.set(id,{x,y,time:performance.now()});
  if(first){gesture++;age=0;motion=options.autoAccents===false?0:.25;lastAccent=-10;settling=false;}unlock();
 }
 function move(point){
  if(!allowed()){cancel();return;}
  const old=pointers.get(point.id??0);if(!old)return;
  x=unit(point.x);y=unit(point.y);const now=performance.now(),dt=Math.max(.008,(now-old.time)/1000);
  motion=Math.min(1.5,Math.max(motion,Math.hypot(x-old.x,y-old.y)/dt*.32));
  pointers.set(point.id??0,{x,y,time:now});
 }
 function accent(){
  const f=note(),strength=Math.min(1,.3+motion*.6);
  if(options.brightOnly){tone(f,.28,strength*.65,0,f,1,'sine');if(motion>.7)tone(f*2,.18,.10,.025,f*2,1,'sine');}
  else if(theme==='lightning'){tone(f,.085,strength,0,f*1.8);tone(f*2,.11,.2,.018,f*1.35);}
  else if(theme==='fire')tone(f*.8,.12,strength*.62,0,f*.5);
  else if(theme==='void'){tone(f,.38,strength*.65,0,f*.72);tone(f*4,.35,.2,.025,f*3);}
  else if(theme==='dragon'){tone(f,.3,strength*.7,0,f*1.125);tone(f*2,.25,.12,.03,f*2.03);}
  else{tone(f,p.tail,strength*.6);if(motion>.7)tone(f*2,p.tail*.45,.12,.04);}
 }
 function tick(dt){
  if(!allowed()){cancel();return;}
  if(!pointers.size||ctx?.state!=='running')return;
  startCue();age+=Math.max(0,Math.min(.05,dt));motion*=Math.exp(-Math.max(0,dt)*3.8);
  if(bed){const now=ctx.currentTime;bed.forEach((voice,i)=>{
   try{voice.source.frequency.setTargetAtTime(p.bed*(i?2.004:1)*(1+x*.08+motion*.16),now,.065);
    voice.trim.gain.setTargetAtTime((i?.035:.07)*(1+motion*2.5)*(1+Math.sin(age*2.1)*.13),now,.09);
   }catch(_){}
  });}
  const grow=options.autoAccents!==false&&(theme==='bloom'||theme==='fire'||theme==='void');
  if(age-lastAccent>p.period+(motion<.13?.35:0)&&(motion>.1||(grow&&age-lastAccent>.8))){lastAccent=age;accent();}
 }
 function up(point,power=.5){
  const id=point?.id??0;if(!pointers.has(id))return;
  pointers.delete(id);if(pointers.size)return;
  stopBed();if(!allowed()){cancel();return;}
  if(!ctx||ctx.state!=='running')return;
  const now=ctx.currentTime;if(now-lastRelease<.16)return;lastRelease=now;
  const f=note(),strength=.65+unit(power)*.3;settling=true;
  if(options.brightOnly){tone(f,.34,strength*.65,0,f,3,'sine');tone(f*1.5,.28,.18,.045,f*1.5,3,'sine');}
  else if(theme==='lightning'){tone(196,.22,strength,0,73.42,3,'triangle');tone(587.33,.28,.55,.025,293.66,3);}
  else if(theme==='fire'){tone(164.81,.38,strength,0,55,3,'triangle');tone(659.25,.24,.3,.025,220,3);}
  else if(theme==='void'){tone(220,.7,strength,0,55,3);tone(880,.55,.35,.04,440,3);tone(1174.66,.48,.2,.085,587.33,3);}
  else if(theme==='ice'){[1,1.2599,1.4983,2].forEach((ratio,i)=>tone(783.99*ratio,.36+i*.045,strength*(i? .28:.7),i*.025,783.99*ratio*.96,3));}
  else if(theme==='dragon'){tone(196,.66,strength,0,392,3);tone(293.66,.6,.4,.045,440,3);tone(587.33,.5,.23,.09,783.99,3);}
  else{[1,1.2599,1.5].forEach((ratio,i)=>tone(f*ratio,p.tail+.18,strength*(i?.34:.8),i*.045,f*ratio,3));}
 }
 function cancel(){
  pointers.clear();motion=0;stopBed();settling=false;
  for(const voice of voices)stopVoice(voice);startedGesture=-1;
 }
 function dispose(){if(dead)return;cancel();dead=true;if(voices.size===0)releaseBus();}
 return{unlock,down,move,up,tick,cancel,pause:cancel,dispose,get stats(){return{...stats,voices:[...voices].filter(v=>!v.stopping).length,loopVoices:[...voices].filter(v=>v.loop&&!v.stopping).length,held:pointers.size,settling};}};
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

// A bounded particle field with persistent luminous trails. No text, workers or sensors.
function createEnergyEngine(canvas,cfg,active,setUi,mode){
 const surface=effectSurface(canvas),{ctx}=surface;
 const sound=mode==='lightning'?createStormAudio({isActive:()=>active.current,sharedAudio:audio}):createMagicAudio(mode,{isActive:()=>active.current,sharedAudio:audio});
 const random=seeded(mode==='lightning'?913:729),pointers=new Map();
 const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
 const coarse=window.matchMedia('(pointer: coarse)').matches;
 const lightning=mode==='lightning';
 const count=lightning?(reduced?60:coarse?140:180):(reduced?650:coarse?1550:2100);
 const colors=lightning?['#54dfff','#8a8bff','#b977ff','#f7b5f0']:['#55dfff','#8999ff','#c477ed','#ffc87d','#84efdf'];
 const rgb=lightning?['84,223,255','138,139,255','185,119,255','247,181,240']:['85,223,255','137,153,255','196,119,237','255,200,125','132,239,223'];
 const glows=colors.map(c=>glowSprite(c));
 const trailCanvas=document.createElement('canvas'),trail=trailCanvas.getContext('2d');
 const stars=Array.from({length:count},(_,i)=>({
  x:0,y:0,px:0,py:0,vx:0,vy:0,hx:0,hy:0,
  r:Math.sqrt(random()),a:random()*Math.PI*2,band:i%4,
  spread:(random()-.5),depth:.65+random()*.6,
  color:lightning?i%3:i%5,size:i%71===0?1.8:.45+random()*.62,
  heat:0,seed:random()*6.28
 }));
 const dust=Array.from({length:70},()=>({x:random(),y:random(),a:random(),r:.3+random()*.65}));
 const networkSites=[[.12,.13],[.73,.11],[.44,.30],[.90,.36],[.10,.48],[.60,.54],[.89,.72],[.30,.75],[.57,.91],[.10,.89]];
 const nodes=networkSites.map(([u,v],i)=>({x:surface.w*u,y:surface.h*v,u,v,a:i*2.399,charge:.15}));
 const arcs=[],waves=[],sparks=[],activePointers=[],cloudFlashes=[],cloudLayers=[],smokeLayers=[];
 const stormGlow=lightning?glowSprite('#b3d9ff',96):null,sky=lightning?new Image():null;
 if(sky){sky.crossOrigin='anonymous';sky.onload=()=>{cacheCloudLayers();canvas.dataset.skyReady='true';};sky.onerror=()=>{canvas.dataset.skyReady='fallback';};sky.src=cfg.STORM_SKY||'./assets/storm-sky-v1.webp';}
 if(lightning)cacheSmokeLayers();
 const strikeKinds=new Set();let strikeCount=0,boltGlowPixels=0,lastStormProfile=-1;
 const buckets=colors.map((_,i)=>stars.filter(s=>s.color===i));
 const nebulaCanvas=document.createElement('canvas');nebulaCanvas.width=nebulaCanvas.height=320;
 if(!lightning){const nc=nebulaCanvas.getContext('2d');nc.globalCompositeOperation='lighter';for(let arm=0;arm<4;arm++)for(let j=0;j<64;j++){const r=j/64,a=arm*Math.PI/2+r*5.9,brush=20+(1-r)*30;nc.globalAlpha=.035*(1-r*.5);nc.drawImage(glows[arm%3],160+Math.cos(a)*r*143-brush/2,160+Math.sin(a)*r*143-brush/2,brush,brush);}}
 let phase='ready',raf,last=0,clock=0,lastUi=0,trailW=0,trailH=0,boot=true;
 let center={x:0,y:0},energy=0,motion=0,totalLinks=0,lastPhase=null;
 const quality=Number(cfg[lightning?'INTENSITY':'PULL'])||1;
 const orbs=lightning?createLightningOrbs(surface,random,reduced,coarse):null;
 function sync(){
  if(lastPhase!==phase){lastPhase=phase;setUi({phase});}
  Object.assign(canvas.dataset,{ready:'true',phase,pointers:String(pointers.size),particles:String(count),arcs:String(arcs.length),links:String(totalLinks),motion:motion.toFixed(1),letters:'0',effect:lightning?'plasma-chains':'living-galaxy'});
  if(lightning)Object.assign(canvas.dataset,{network:'touch-radial-fan',background:'moving-cloud-sky',foreground:'twilight-layered-billows',autoFire:'false',cloudLayers:String(cloudLayers.length),smokeLayers:String(smokeLayers.length),cloudMotion:'independent-drift-and-billow',boltRendering:'rounded-core-cached-soft-bloom',boltGlowPixels:String(boltGlowPixels),strikeKinds:[...strikeKinds].join(','),strikes:String(strikeCount),largeBolts:String(arcs.filter(a=>a.size==='large').length),smallBolts:String(arcs.filter(a=>a.size==='small').length),audioMode:'lightning-thunder-and-rain',rain:String(sound.stats.rain),cracks:String(sound.stats.cracks),thunder:String(sound.stats.thunder),audioVoices:String(sound.stats.voices),nodeSpanX:(Math.max(...nodes.map(n=>n.x))-Math.min(...nodes.map(n=>n.x))).toFixed(1),nodeSpanY:(Math.max(...nodes.map(n=>n.y))-Math.min(...nodes.map(n=>n.y))).toFixed(1)});
  if(orbs)Object.assign(canvas.dataset,{orbCount:String(orbs.stats.count),orbFilaments:String(orbs.stats.filaments),orbStyle:'layered-plasma-sphere',orbProfile:orbs.stats.profile,dischargeProfiles:[...strikeKinds].join(','),lightningAnchor:'live-orb-center'});
 }
 function resizeTrails(){
  if(trailW===surface.w&&trailH===surface.h)return;
  trailW=surface.w;trailH=surface.h;
  const scale=1;
  trailCanvas.width=Math.ceil(trailW*scale);trailCanvas.height=Math.ceil(trailH*scale);
  trail.setTransform(scale,0,0,scale,0,0);boot=true;
 }
 function traceBolt(c,points){
  c.beginPath();c.moveTo(points[0].x,points[0].y);
  for(let i=1;i<points.length-1;i++){
   const before=points[i-1],p=points[i],after=points[i+1];
   c.lineTo(mix(before.x,p.x,.82),mix(before.y,p.y,.82));
   c.quadraticCurveTo(p.x,p.y,mix(p.x,after.x,.18),mix(p.y,after.y,.18));
  }
  c.lineTo(points[points.length-1].x,points[points.length-1].y);
 }
 function cacheBoltGlow(points,width){
  const x=Math.max(0,Math.min(...points.map(p=>p.x))-28),y=Math.max(0,Math.min(...points.map(p=>p.y))-28),w=Math.min(surface.w,Math.max(...points.map(p=>p.x))+28)-x,h=Math.min(surface.h,Math.max(...points.map(p=>p.y))+28)-y,k=.7;
  const pw=Math.max(1,Math.ceil(w*k)),ph=Math.max(1,Math.ceil(h*k));if(boltGlowPixels+pw*ph>1000000)return null;
  const image=document.createElement('canvas');image.width=pw;image.height=ph;const c=image.getContext('2d');c.scale(k,k);c.translate(-x,-y);c.lineCap=c.lineJoin='round';
  // Blur the halo once when the bolt is born. Its white core is still drawn
  // sharply at device resolution; no thick opaque outline or per-frame blur.
  c.strokeStyle='rgba(125,195,255,.55)';c.lineWidth=2.4*width;c.shadowColor='#72b8ff';c.shadowBlur=18;traceBolt(c,points);c.stroke();c.shadowBlur=8;c.strokeStyle='rgba(164,217,255,.7)';c.lineWidth=1.3*width;c.stroke();
  boltGlowPixels+=pw*ph;return{image,x,y,w,h,pixels:pw*ph};
 }
 function releaseBolt(a){if(a.glow){boltGlowPixels-=a.glow.pixels;a.glow.image.width=a.glow.image.height=1;a.glow=null;}}
 function bindBolt(start,end,kind){
  const dx=end.x-start.x,dy=end.y-start.y;
  return{start,target:kind==='bridge'?end:null,x:start.x,y:start.y,endX:end.x,endY:end.y,dx,dy,inv:1/(dx*dx+dy*dy||1),rigid:kind==='spark'};
 }
 function followBolt(c,binding){
  if(!binding)return;
  const b=binding,sx=b.start.x-b.x,sy=b.start.y-b.y,ex=b.rigid?sx:b.target?b.target.x-b.endX:0,ey=b.rigid?sy:b.target?b.target.y-b.endY:0,dx=ex-sx,dy=ey-sy;
  // One affine deformation moves the live root immediately and keeps a
  // screen-edge endpoint fixed. Branches inherit it, so their junctions and
  // the cached soft bloom stay attached without a delayed geometry rebuild.
  c.translate(b.start.x,b.start.y);
  c.transform(1+dx*b.dx*b.inv,dy*b.dx*b.inv,dx*b.dy*b.inv,1+dy*b.dy*b.inv,0,0);
  c.translate(-b.x,-b.y);
 }
 function bolt(a,b,power=1,forks=2,delay=0,kind='chain',audible=true,binding=null){
  if(arcs.length>=48)return;
  const dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy);
  if(d<1)return;
  const liveBinding=binding||(a.orb?bindBolt(a,b,kind):null);
  // Subdivide unevenly at several scales, so a bolt has a few long bends
  // followed by sharp fine forks instead of the same evenly spaced zigzag.
  let points=[{x:a.x,y:a.y},{x:b.x,y:b.y}],roughness=d*(kind==='crawler'?.19:.08+random()*.08);
  const levels=Math.max(2,Math.min(6,Math.ceil(Math.log2(Math.max(2,d/12)))));
  for(let level=0;level<levels;level++){
   const next=[points[0]];
   for(let i=0;i<points.length-1;i++){
    const p=points[i],q=points[i+1],vx=q.x-p.x,vy=q.y-p.y,length=Math.hypot(vx,vy)||1,k=.38+random()*.24,j=(random()-.5)*roughness;
    next.push({x:clamp(mix(p.x,q.x,k)-vy/length*j,0,surface.w),y:clamp(mix(p.y,q.y,k)+vx/length*j,0,surface.h)},q);
   }points=next;roughness*=.53;
  }
  const small=kind==='spark',steps=points.length-1,life=small?.11+random()*.14:(forks?.21:.13)+random()*(kind==='crawler'?.20:.23);
  const width=(small?.22+random()*.38:forks?.9+Math.pow(random(),.65)*1.4:.3+random()*.55)*Math.sqrt(power);
  arcs.push({points,power,life,max:life,delay,color:forks?0:1,kind,audible,sounded:false,width,binding:liveBinding,glow:!small&&forks?cacheBoltGlow(points,width):null,size:small?'small':forks&&power>=.75?'large':'branch'});
  if(forks&&d>70){
   for(let i=0;i<forks&&arcs.length<45;i++){
    const at=points[Math.min(steps-1,Math.floor(steps*(.18+random()*.65)))],side=random()<.5?1:-1,length=Math.min(150,d*(.12+random()*.3)),ux=dx/Math.max(1,d),uy=dy/Math.max(1,d);
    bolt(at,{x:clamp(at.x+ux*length*.4-uy*side*length,6,surface.w-6),y:clamp(at.y+uy*length*.4+ux*side*length,8,surface.h-8)},power*(.25+random()*.35),0,delay+.008+random()*.03,kind,false,liveBinding);
   }
  }
 }
 function storm(at,power=1){
  if(!at)return;
  const profiles=[{name:'fork',large:7,local:19,forks:2},{name:'crown',large:9,local:17,forks:1},{name:'whip',large:5,local:21,forks:3},{name:'double-pulse',large:8,local:18,forks:2}];
  lastStormProfile=(lastStormProfile+1+Math.floor(random()*3))%profiles.length;const profile=profiles[lastStormProfile];
  power*=clamp(quality,.5,1.5);orbs?.kick(at,lastStormProfile,power);
  const {w,h}=surface,span=Math.min(w,h),rotation=random()*Math.PI*2;
  const largeCount=reduced?4+Math.floor(random()*2):profile.large+Math.floor(random()*2),smallCount=reduced?10+Math.floor(random()*4):profile.local+Math.floor(random()*3),forks=reduced?1:profile.forks;
  // Reserve a complete new fan even during rapid taps. Old tails can linger
  // in the spare slots, but can never consume the next gesture's discharge.
  const budget=Math.min(48,largeCount*(1+forks)+smallCount);
  if(arcs.length>48-budget)for(const old of arcs.splice(0,arcs.length-(48-budget)))releaseBolt(old);
  const reach=angle=>{
   const ux=Math.cos(angle),uy=Math.sin(angle),tx=Math.abs(ux)<.00001?Infinity:(ux>0?w-at.x:-at.x)/ux,ty=Math.abs(uy)<.00001?Infinity:(uy>0?h-at.y:-at.y)/uy;
   return Math.max(0,Math.min(tx,ty));
  };
  // Sampling the available rays first keeps a wide inward fan at an edge or
  // corner instead of wasting half the bolts immediately outside the canvas.
  const directions=Array.from({length:72},(_,i)=>{const angle=rotation+i/72*Math.PI*2;return{angle,distance:reach(angle)};}),longRays=directions.filter(ray=>ray.distance>span*.48),localRays=directions.filter(ray=>ray.distance>span*.055);
  const aim=Math.atan2(at.vy||Math.sin(rotation),at.vx||Math.cos(rotation)),focused=longRays.filter(ray=>Math.cos(ray.angle-aim)>.15),rays=profile.name==='whip'&&focused.length?focused:longRays;
  for(let i=0;i<largeCount;i++){
   const ray=rays[Math.floor((i+.18+random()*.64)*rays.length/largeCount)],end={x:clamp(at.x+Math.cos(ray.angle)*ray.distance,0,w),y:clamp(at.y+Math.sin(ray.angle)*ray.distance,0,h)},delay=i===0?0:profile.name==='double-pulse'&&i>=Math.ceil(largeCount/2)?.075+random()*.045:random()*.055;
   // Every independent strike starts at the exact finger position; only its
   // attached secondary forks begin farther along the lightning path.
   bolt(at,end,power*(.72+Math.pow(random(),.65)*.72),forks,delay,profile.name,i===0);
  }
  for(let i=0;i<smallCount;i++){
   const ray=localRays[Math.floor((i+random())*localRays.length/smallCount)],length=Math.min(ray.distance*.9,span*(.035+Math.pow(random(),1.3)*.31)),end={x:at.x+Math.cos(ray.angle)*length,y:at.y+Math.sin(ray.angle)*length};
   bolt(at,end,power*(.38+random()*.36),0,random()*.065,'spark',false);
  }
 }
 function wave(x,y,power=1){
  if(waves.length>=6)waves.shift();waves.push({x,y,age:0,power});
  for(const s of stars){
   const dx=s.x-x,dy=s.y-y,d=Math.max(12,Math.hypot(dx,dy));
   const f=Math.max(0,1-d/(surface.w*.85));
   s.vx+=(dx/d*180-dy/d*55)*f*power;
   s.vy+=(dy/d*180+dx/d*55)*f*power;s.heat=Math.max(s.heat,f);
  }
 }
 function scatter(at,amount=30){
  for(let i=0;i<amount&&sparks.length<160;i++){
   const a=random()*Math.PI*2,speed=35+random()*170;
   sparks.push({x:at.x,y:at.y,vx:Math.cos(a)*speed,vy:Math.sin(a)*speed,life:.5+random()*.45,max:1,color:i%colors.length});
  }
 }
 function down(p){
  if(!active.current||pointers.size>=4)return;
  phase='running';
  const at={x:(lightning?clamp(p.x,0,1):p.x)*surface.w,y:(lightning?clamp(p.y,0,1):p.y)*surface.h,vx:0,vy:0,last:performance.now(),charge:0};at.strikeX=at.x;at.strikeY=at.y;at.strikeAt=at.last;
  pointers.set(p.id,at);wave(at.x,at.y,.35);scatter(at,18);
  sound.down(p);if(lightning){orbs.begin(at);storm(at,1.05);}sync();
 }
 function move(p){
  const at=pointers.get(p.id);if(!at)return;
  const now=performance.now(),dt=Math.max(.016,(now-at.last)/1000),x=(lightning?clamp(p.x,0,1):p.x)*surface.w,y=(lightning?clamp(p.y,0,1):p.y)*surface.h;
  at.vx=mix(at.vx,clamp((x-at.x)/dt,-1300,1300),.6);
  at.vy=mix(at.vy,clamp((y-at.y)/dt,-1300,1300),.6);
  at.x=x;at.y=y;at.last=now;sound.move(p);
  if(lightning&&Math.hypot(x-at.strikeX,y-at.strikeY)>surface.w*.095&&now-at.strikeAt>240){storm(at,.95+at.charge*.3);if(pointers.size>1){const other=[...pointers.values()].find(q=>q!==at);if(other)bolt(at,other,1.1,1,0,'bridge',false);}at.strikeX=x;at.strikeY=y;at.strikeAt=now;}
 }
 function up(p){
  const at=pointers.get(p.id);if(!at)return;
  wave(at.x,at.y,.7+at.charge*.55);scatter(at,lightning?36:50);
  orbs?.release(at);
  pointers.delete(p.id);
  sound.up(p,at.charge);sync();
 }
 function cancel(){pointers.clear();orbs?.clear();sound.cancel();sync();}
 function key(code,on){if(code==='Space'){if(on)down({x:.5,y:.55,id:-1});else up({id:-1});}}
 function reset(){phase='ready';pointers.clear();orbs?.clear();sound.cancel();for(const arc of arcs)releaseBolt(arc);arcs.length=waves.length=sparks.length=cloudFlashes.length=0;strikeKinds.clear();strikeCount=0;lastStormProfile=-1;energy=0;boot=true;trail.clearRect(0,0,surface.w,surface.h);sync();}
 function home(s){
  const {w,h}=surface,spin=reduced?0:clock*.045;
  if(lightning){
   // Four wide filaments thread the whole view; no central particle reservoir.
   const u=s.r*s.r,a=s.a+clock*.09;
   s.hx=w*(.5+Math.sin(u*6.7+s.band*1.63+spin)*.39)+Math.cos(a)*w*.045;
   s.hy=h*(.055+u*.89)+Math.sin(a)*h*.024;
  }else{
   // Four spiral arms, with depth and a dusty centre instead of a thin wire ball.
   const angle=s.band*Math.PI*.5+s.r*5.9+s.spread*.7+spin;
   const radius=s.r*(.93+.07*Math.sin(s.seed+clock*.12));
   s.hx=w*.5+Math.cos(angle)*radius*w*.56*s.depth;
   s.hy=h*.55+Math.sin(angle)*radius*h*.31/s.depth;
  }
 }
 function simulate(dt){
  const {w,h}=surface;activePointers.length=0;if(active.current)for(const p of pointers.values())activePointers.push(p);const ps=activePointers;
  const desired=ps.length?1:.15;
  energy=mix(energy,desired,1-Math.exp(-dt*4));
  const targetX=ps.length?ps.reduce((sum,p)=>sum+p.x,0)/ps.length:w*.5;
  const targetY=ps.length?ps.reduce((sum,p)=>sum+p.y,0)/ps.length:h*.55;
  center.x=mix(center.x||w*.5,mix(w*.5,targetX,.65),1-Math.exp(-dt*5));
  center.y=mix(center.y||h*.55,mix(h*.55,targetY,.65),1-Math.exp(-dt*5));
  motion=0;
  for(const s of stars){
   home(s);if(boot){s.x=s.px=s.hx;s.y=s.py=s.hy;s.vx=s.vy=0;}
   s.px=s.x;s.py=s.y;
   const returnForce=lightning?(ps.length?4.8:4.4):(ps.length?1.9:4.4);
   let fx=(s.hx-s.x)*returnForce,fy=(s.hy-s.y)*returnForce;
   s.heat=Math.max(0,s.heat-dt*.6);
   // The orbit field gives the resting shape fine living motion.
   fx+=Math.sin(s.a+clock*.7)*5;fy+=Math.cos(s.a-clock*.5)*5;
   for(const p of ps){
    const dx=p.x-s.x,dy=p.y-s.y,d=Math.max(8,Math.hypot(dx,dy));
    const radius=Math.max(w*.67,190),f=Math.pow(Math.max(0,1-d/radius),1.35)*quality;
    if(f<=0)continue;
    if(lightning){
     // A finger bends the nearby charge flow while the broad home field holds.
     // Tangential motion and a small near-field push avoid collapsing into a ball.
     const turn=105+p.charge*55,push=Math.max(0,1-d/65)*115;
     fx+=(-dy/d*turn-dx/d*push+p.vx*.16)*f;
     fy+=(dx/d*turn-dy/d*push+p.vy*.16)*f;
    }else{
     const a=s.a+clock*1.1,orbit=16+s.r*72;
     fx+=(p.x+Math.cos(a)*orbit-s.x)*14*f+p.vx*.65*f;
     fy+=(p.y+Math.sin(a)*orbit*.7-s.y)*14*f+p.vy*.65*f;
     fx+=-dy/d*105*f;fy+=dx/d*105*f;
    }s.heat=Math.max(s.heat,Math.min(1,f));
   }
   const damping=Math.exp(-dt*(lightning?3.1:ps.length?2.5:2.1));
   s.vx=clamp((s.vx+fx*dt)*damping,-800,800);s.vy=clamp((s.vy+fy*dt)*damping,-800,800);
   s.x+=s.vx*dt;s.y+=s.vy*dt;
   // Keep the glow and its persistent trail bounded even under rapid multi-touch.
   s.x=clamp(s.x,lightning?w*.015:-w*.15,lightning?w*.985:w*1.15);s.y=clamp(s.y,lightning?h*.025:-h*.1,lightning?h*.975:h*1.1);
   motion+=Math.hypot(s.x-s.hx,s.y-s.hy);
  }
  boot=false;
  for(const p of ps){p.charge=Math.min(1,p.charge+dt*.7);p.vx*=Math.exp(-dt*5);p.vy*=Math.exp(-dt*5);}
 }
 function drawTrails(dt){
  const {w,h}=surface;
  trail.save();trail.globalCompositeOperation='destination-out';trail.fillStyle=`rgba(0,0,0,${1-Math.exp(-dt*(reduced?6:lightning?4.5:2.5))})`;trail.fillRect(0,0,w,h);
  trail.globalCompositeOperation='lighter';trail.lineCap='round';
  for(let c=0;c<colors.length;c++){
   trail.strokeStyle=`rgba(${rgb[c]},${lightning?.15:.24})`;trail.lineWidth=.7;trail.beginPath();
   for(const s of buckets[c]){trail.moveTo(s.px,s.py);trail.lineTo(s.x,s.y);}
   trail.stroke();
  }
  trail.restore();
 }
 function drawField(){
  const {w,h}=surface;
  if(lightning){drawStormSky();return;}
  ctx.fillStyle=lightning?'#030610':'#04040d';ctx.fillRect(0,0,w,h);
  ctx.save();ctx.globalCompositeOperation='lighter';
  // Galaxy haze stays local to that scene. Lightning gets only small node coronas.
  if(!lightning)for(let c=0;c<3;c++){
   const a=clock*.06+c*2.094,r=w*.19;
   const x=center.x+Math.cos(a)*r,y=center.y+Math.sin(a)*r*.85;
   const size=w*1.05;
   ctx.globalAlpha=.18+energy*.035;
   ctx.drawImage(glows[c],x-size/2,y-size/2,size,size);
  }
  ctx.globalAlpha=1;
  for(const d of dust){ctx.fillStyle=`rgba(178,190,230,${.1+d.a*.22})`;ctx.fillRect(d.x*w,d.y*h,d.r,d.r);}
  if(!lightning){ctx.save();ctx.translate(w*.5,h*.55);ctx.scale(w/280,h/490);ctx.rotate(clock*.045);ctx.globalAlpha=.55;ctx.drawImage(nebulaCanvas,-160,-160);ctx.restore();}
  ctx.drawImage(trailCanvas,0,0,w,h);
  for(let c=0;c<colors.length;c++){
   ctx.fillStyle=`rgba(${rgb[c]},${lightning?.42:.68})`;ctx.beginPath();
   for(const s of buckets[c]){const r=s.size*(.75+s.depth*.35+s.heat*(lightning?.35:.7));ctx.moveTo(s.x+r,s.y);ctx.arc(s.x,s.y,r,0,Math.PI*2);}
   ctx.fill();
  }
  for(let i=0;i<stars.length;i+=71){
   const s=stars[i],r=(lightning?9:13)*(1+s.heat);
   ctx.globalAlpha=.55+s.heat*.25;ctx.drawImage(glows[s.color],s.x-r,s.y-r,r*2,r*2);
   ctx.globalAlpha=1;ctx.fillStyle='#f4f6ff';ctx.beginPath();ctx.arc(s.x,s.y,1.1+s.heat*.55,0,Math.PI*2);ctx.fill();
  }
  ctx.restore();
 }
 function cacheCloudLayers(){
  for(const [u,v,size,seed] of [[.08,.02,.72,1.2],[.53,.22,.8,3.7],[.1,.55,.95,5.6],[.5,.68,.8,8.4]]){
   const image=document.createElement('canvas');image.width=image.height=256;const c=image.getContext('2d'),sw=sky.naturalWidth*.48,sh=sky.naturalHeight*.3;
   c.drawImage(sky,u*sky.naturalWidth,v*sky.naturalHeight,sw,sh,0,0,256,256);c.globalCompositeOperation='destination-in';const mask=c.createRadialGradient(128,128,30,128,128,128);mask.addColorStop(0,'#fff');mask.addColorStop(.4,'rgba(255,255,255,.75)');mask.addColorStop(1,'rgba(255,255,255,0)');c.fillStyle=mask;c.fillRect(0,0,256,256);cloudLayers.push({image,u:u+.15,v:v+.12,size,seed});
  }
 }
 function cacheSmokeLayers(){
  // Twilight's soft layered puff approach: lit upper lobes and deep undersides
  // form visible drifting banks. Cache the puffs instead of drawing hundreds
  // of gradients each frame, and keep every texture edge fully transparent.
  const cloudRandom=seeded(137752),textures=[];
  for(let variant=0;variant<4;variant++){
   const image=document.createElement('canvas');image.width=512;image.height=320;const c=image.getContext('2d');
   for(let pass=0;pass<2;pass++)for(let i=0;i<22;i++){
    const x=105+cloudRandom()*302,y=(pass?135:182)+Math.sin(i*1.9+variant)*22+cloudRandom()*22,rx=43+cloudRandom()*52,ry=27+cloudRandom()*35;
    c.save();c.translate(x,y);c.scale(rx,ry);const gradient=c.createRadialGradient(-.12,-.23,.04,0,0,1);
    gradient.addColorStop(0,pass?'rgba(159,174,191,.60)':'rgba(7,14,25,.70)');gradient.addColorStop(.42,pass?'rgba(100,118,140,.40)':'rgba(16,28,46,.49)');gradient.addColorStop(.77,pass?'rgba(69,88,112,.12)':'rgba(26,42,62,.14)');gradient.addColorStop(1,'rgba(35,52,76,0)');c.fillStyle=gradient;c.fillRect(-1,-1,2,2);c.restore();
   }
   textures.push(image);
  }
  for(const [u,v,size,seed] of [[.04,.08,1.4,.4],[.78,.19,1.35,2.5],[.18,.35,1.48,4.3],[.89,.48,1.3,1.8],[.10,.63,1.42,5.8],[.74,.76,1.48,3.5],[.25,.94,1.5,6.4],[.94,1.08,1.3,8.2]])smokeLayers.push({image:textures[smokeLayers.length%4],u,v,size,seed});
 }
 function drawStormSky(){
  const {w,h}=surface;
  ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
  const base=ctx.createLinearGradient(0,0,0,h);base.addColorStop(0,'#111b2c');base.addColorStop(.5,'#344255');base.addColorStop(1,'#142237');ctx.fillStyle=base;ctx.fillRect(0,0,w,h);
  if(sky?.complete&&sky.naturalWidth){
   const unit=Math.max(w/sky.naturalWidth,h/sky.naturalHeight),zoom=reduced?1.07:1.12+Math.sin(clock*.035)*.025,iw=sky.naturalWidth*unit*zoom,ih=sky.naturalHeight*unit*zoom;
   const x=(w-iw)*.5+(reduced?0:Math.sin(clock*.075)*w*.035),y=(h-ih)*.5+(reduced?0:Math.cos(clock*.063)*h*.03);
   ctx.save();ctx.globalAlpha=.36;ctx.drawImage(sky,x,y,iw,ih);ctx.restore();
   // A second, slower cloud bank gives the photographic sky depth without
   // regenerating large noise textures or applying a per-frame blur.
   ctx.save();ctx.globalAlpha=.08;ctx.translate(w*.5,h*.5);ctx.scale(-1,1);
   ctx.drawImage(sky,-iw*.7+Math.sin(clock*.025)*w*.05,-ih*.7+Math.cos(clock*.03)*h*.035,iw*1.4,ih*1.4);ctx.restore();
   if(!reduced)for(const layer of cloudLayers){const t=clock*.15+layer.seed,x=w*(layer.u+Math.sin(t)*.075),y=h*(layer.v+Math.cos(t*.73)*.037),size=w*layer.size*(1+Math.sin(t*.8)*.06);ctx.save();ctx.globalAlpha=.14+Math.sin(t*.6)*.025;ctx.drawImage(layer.image,x-size*.5,y-size*.42,size,size*.84);ctx.restore();}
  }
  const shade=ctx.createLinearGradient(0,0,0,h);shade.addColorStop(0,'rgba(3,13,25,.25)');shade.addColorStop(.5,'rgba(3,13,25,.10)');shade.addColorStop(1,'rgba(3,13,25,.3)');ctx.fillStyle=shade;ctx.fillRect(0,0,w,h);
  ctx.save();ctx.globalCompositeOperation='source-over';
  for(const layer of smokeLayers){
   const t=(reduced?0:clock*.19)+layer.seed,x=w*(layer.u+Math.sin(t)*.22+Math.sin(t*.41)*.07),y=h*(layer.v+Math.cos(t*.73)*.045),size=w*layer.size*(1+Math.sin(t*.57)*.065);
   ctx.globalAlpha=.70+Math.sin(t*.67)*.08;ctx.drawImage(layer.image,x-size*.5,y-size*.34,size,size*.625);
  }
  ctx.restore();
  ctx.save();ctx.globalCompositeOperation='screen';
  for(const flash of cloudFlashes){const k=flash.life/flash.max,r=flash.r*(1+(1-k)*.18);ctx.globalAlpha=(reduced?.035:.16)*k*k*flash.power;ctx.drawImage(stormGlow,flash.x-r,flash.y-r,r*2,r*2);}
  ctx.restore();
 }
 function drawGalaxy(){
  ctx.save();ctx.globalCompositeOperation='lighter';totalLinks=0;
  // Only a few larger stars connect. Dense coloured dust supplies the flowing body.
  for(let i=0;i<stars.length;i+=47){
   const a=stars[i],b=stars[(i+94)%stars.length],d=Math.hypot(a.x-b.x,a.y-b.y);
   if(d>surface.w*.29||d<12)continue;
   ctx.strokeStyle=`rgba(164,199,255,${(1-d/(surface.w*.29))*(.1+Math.max(a.heat,b.heat)*.2)})`;
   ctx.lineWidth=.7;ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();totalLinks++;
  }
  const core=glows[3],r=42+energy*16;
  ctx.globalAlpha=.26;ctx.drawImage(core,center.x-r,center.y-r,r*2,r*2);ctx.globalAlpha=1;
  for(const p of pointers.values()){
   const r=26+p.charge*12;ctx.globalAlpha=.5;ctx.drawImage(glows[0],p.x-r,p.y-r,r*2,r*2);ctx.globalAlpha=1;
  }
  ctx.restore();
 }
 function updateLightning(dt){
  const {w,h}=surface;
  orbs.tick(dt,clock);
  for(let i=cloudFlashes.length-1;i>=0;i--){cloudFlashes[i].life-=dt;if(cloudFlashes[i].life<=0)cloudFlashes.splice(i,1);}
  for(let i=0;i<nodes.length;i++){
   const n=nodes[i],drift=reduced?.006:1;
   n.x=w*(n.u+Math.sin(n.a+clock*.17)*.022*drift);
   n.y=h*(n.v+Math.cos(i*1.81+clock*.15)*.018*drift);
   n.charge=Math.max(.08,n.charge-dt*1.5);if(n.pending>=0){n.pending-=dt;if(n.pending<0)n.charge=1;}
  }
  ctx.save();ctx.globalCompositeOperation='lighter';ctx.lineCap='round';ctx.lineJoin='round';
  for(let i=arcs.length-1;i>=0;i--){
   const a=arcs[i];if(a.delay>0){a.delay-=dt;continue;}
   if(!a.sounded){a.sounded=true;if(a.audible){strikeCount++;strikeKinds.add(a.kind);const middle=a.points[Math.floor(a.points.length*.45)];if(cloudFlashes.length>=4)cloudFlashes.shift();cloudFlashes.push({x:middle.x,y:middle.y,r:w*(.55+random()*.25),life:.48,max:.48,power:a.power});if(phase==='running')sound.strike(a.power,middle.x/w,a.kind);}}
   a.life-=dt;if(a.life<=0){releaseBolt(a);arcs.splice(i,1);continue;}
   const alpha=Math.pow(a.life/a.max,.72)*a.power;
   ctx.save();followBolt(ctx,a.binding);
   if(a.glow){ctx.globalAlpha=Math.min(1,alpha);ctx.drawImage(a.glow.image,a.glow.x,a.glow.y,a.glow.w,a.glow.h);ctx.globalAlpha=1;}
   traceBolt(ctx,a.points);ctx.strokeStyle=`rgba(135,200,255,${Math.min(.42,alpha*.25)})`;ctx.lineWidth=3.2*a.width;ctx.stroke();
   ctx.strokeStyle=`rgba(224,246,255,${Math.min(1,alpha*1.05)})`;ctx.lineWidth=(a.color===0?1.15:.68)*a.width;ctx.stroke();
   ctx.strokeStyle=`rgba(255,255,255,${Math.min(.95,alpha*.85)})`;ctx.lineWidth=.24+.23*a.width;ctx.stroke();
   ctx.restore();
  }
  orbs.draw();
  ctx.restore();totalLinks=arcs.length;
 }
 function drawRelease(dt){
  ctx.save();ctx.globalCompositeOperation='lighter';
  for(let i=waves.length-1;i>=0;i--){
   const p=waves[i];p.age+=dt;if(p.age>=1.2){waves.splice(i,1);continue;}
   const t=p.age/1.2,r=10+Math.pow(t,.7)*surface.w*.7;
   ctx.globalAlpha=(1-t)*(1-t)*p.power*(lightning?.09:.24);
   const bloom=lightning?16+t*38:28+t*120;ctx.drawImage(glows[lightning?0:3],p.x-bloom,p.y-bloom,bloom*2,bloom*2);ctx.globalAlpha=1;
   if(lightning){ctx.strokeStyle=`rgba(${rgb[0]},${(1-t)*.25*p.power})`;ctx.lineWidth=.8;for(let j=0;j<6;j++){ctx.beginPath();ctx.arc(p.x,p.y,r,j*Math.PI/3,j*Math.PI/3+.16);ctx.stroke();}}
  }
  for(let i=sparks.length-1;i>=0;i--){
   const p=sparks[i];p.life-=dt;if(p.life<=0){sparks.splice(i,1);continue;}
   const x=p.x,y=p.y;p.x+=p.vx*dt;p.y+=p.vy*dt;p.vx*=Math.exp(-dt*2);p.vy*=Math.exp(-dt*2);
   ctx.strokeStyle=`rgba(${rgb[p.color]},${Math.min(.8,p.life)})`;ctx.lineWidth=1.2;
   ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(p.x,p.y);ctx.stroke();
  }
  ctx.restore();
 }
 function frame(now){
  raf=requestAnimationFrame(frame);
  if(!surface.visible()){sound.cancel();last=0;return;}
  const dt=Math.min(.034,(now-(last||now-16))/1000);last=now;clock+=dt;
  sound.tick(dt);
  resizeTrails();simulate(reduced?dt*.6:dt);if(!lightning)drawTrails(dt);drawField();
  if(lightning)updateLightning(dt);else drawGalaxy();drawRelease(dt);
  if(now-lastUi>100){lastUi=now;sync();}
 }
 reset();raf=requestAnimationFrame(frame);
 return{down,move,up,cancel,key,reset,dispose(){sound.dispose();orbs?.dispose();cancelAnimationFrame(raf);surface.dispose();if(sky)sky.onload=sky.onerror=null;for(const arc of arcs)releaseBolt(arc);for(const layer of [...cloudLayers,...smokeLayers])layer.image.width=layer.image.height=1;cloudLayers.length=smokeLayers.length=0;if(stormGlow)stormGlow.width=stormGlow.height=1;trailCanvas.width=trailCanvas.height=nebulaCanvas.width=nebulaCanvas.height=1;pointers.clear();}};
}

// Reference direction: plasma-globe filaments, an energy-orb silhouette and
// staggered electrical restrikes. All geometry is original and gesture-led.
function createLightningOrbs(surface,random,reduced,coarse){
 const c=surface.ctx,orbs=[],profiles=['fork','crown','whip','double-pulse'];
 const palettes=[{rgb:'80,200,255',edge:'#51c8ff'},{rgb:'151,139,255',edge:'#978bff'},{rgb:'86,242,255',edge:'#56f2ff'},{rgb:'111,164,255',edge:'#6fa4ff'}];
 const corona=palettes.map(p=>glowSprite(p.edge,128)),white=glowSprite('#effcff',128),filamentCount=reduced?8:coarse?13:17;
 let time=0,lastProfile='none';
 function refresh(f,age){
  f.phase=random()*Math.PI*2;f.rotation=random()*Math.PI*2;f.tilt=.24+random()*.7;f.sweep=.8+random()*2.9;f.radius=.66+random()*.53;f.seed=random()*60;f.width=.48+random()*.8;f.radial=random()<.3;f.gain=.5+random()*.5;f.speed=(random()<.5?-1:1)*(.8+random()*2.1);f.born=age;f.duration=(reduced?.22:.075)+random()*(reduced?.3:.15);f.next=age+f.duration;
 }
 function begin(pointer){
  if(orbs.length>=6){const old=orbs.findIndex(o=>!o.pointer);orbs.splice(old<0?0:old,1);}
  const orb={pointer,x:pointer.x,y:pointer.y,age:0,charge:0,pulse:1,remaining:0,life:.62,profile:0,power:1,seed:random()*20,r:1,alpha:1,filaments:Array.from({length:filamentCount},()=>({points:Array.from({length:19},()=>({x:0,y:0})),depth:0}))};
  for(const f of orb.filaments)refresh(f,0);orbs.push(orb);pointer.orb=orb;
 }
 function kick(pointer,profile,power){if(!pointer.orb)return;const orb=pointer.orb;orb.profile=profile;orb.pulse=1;orb.power=power;lastProfile=profiles[profile];for(let i=0;i<orb.filaments.length;i++)if(i%3===0)refresh(orb.filaments[i],orb.age);}
 function release(pointer){const orb=pointer.orb;if(!orb)return;orb.x=pointer.x;orb.y=pointer.y;orb.charge=pointer.charge;orb.pointer=null;orb.remaining=orb.life;orb.pulse=Math.max(.5,orb.pulse);pointer.orb=null;}
 function tick(dt,clock){
  time=clock;const unit=clamp(surface.w/390,.7,1.4);
  for(let i=orbs.length-1;i>=0;i--){
   const o=orbs[i];o.age+=dt;o.pulse*=Math.exp(-dt*6.5);
   if(o.pointer){o.x=o.pointer.x;o.y=o.pointer.y;o.charge=o.pointer.charge;o.alpha=1;}else{o.remaining-=dt;if(o.remaining<=0){orbs.splice(i,1);continue;}o.alpha=Math.pow(o.remaining/o.life,.8);}
   const expansion=o.pointer?1:1+(1-o.remaining/o.life)*.4,heartbeat=1+Math.sin(o.age*10+o.seed)*.035+Math.sin(o.age*17+o.seed)*.018;
   o.r=(26+o.charge*15+o.pulse*7)*unit*expansion*heartbeat*Math.sqrt(clamp(o.power,.5,1.7));
   for(const f of o.filaments){
    if(o.age>=f.next)refresh(f,o.age);f.opacity=(.32+.68*Math.sin(clamp((o.age-f.born)/f.duration,0,1)*Math.PI))*f.gain;let depth=0;
    const angle=f.rotation+o.age*f.speed*.26,cs=Math.cos(angle),sn=Math.sin(angle);
    for(let j=0;j<f.points.length;j++){
     const u=j/(f.points.length-1),a=f.phase+u*f.sweep+o.age*f.speed,jitter=(Math.sin(u*37+f.seed)+Math.sin(u*73+f.seed*.63)*.42)*o.r*.026*Math.sin(u*Math.PI),stretch=f.radial?u*1.45:1,rx=Math.cos(a)*o.r*f.radius*stretch+jitter,ry=Math.sin(a)*o.r*f.radius*f.tilt*stretch-jitter,z=Math.sin(a)*Math.sqrt(1-f.tilt*f.tilt);
     f.points[j].x=rx*cs-ry*sn;f.points[j].y=rx*sn+ry*cs;depth+=z;
    }f.depth=depth/f.points.length;
   }
  }
 }
 function line(points){c.beginPath();c.moveTo(points[0].x,points[0].y);for(let j=1;j<points.length;j++)c.lineTo(points[j].x,points[j].y);}
 function filaments(o,front){
  const p=palettes[o.profile];c.lineCap=c.lineJoin='round';
  for(let i=0;i<o.filaments.length;i++){
   const f=o.filaments[i];if((f.depth>=0)!==front)continue;const alpha=o.alpha*f.opacity*(front?1:.29),width=f.width*(.8+o.charge*.3);
   line(f.points);c.globalAlpha=alpha*.16;c.strokeStyle=p.edge;c.lineWidth=width*5;c.stroke();c.globalAlpha=alpha*.75;c.lineWidth=width*1.6;c.stroke();c.globalAlpha=alpha;c.strokeStyle=i%3?'#e2f9ff':'#ffffff';c.lineWidth=Math.max(.4,width*.48);c.stroke();
   if(front&&i%3===0){const q=f.points[f.points.length-1],r=2+f.width*2;c.globalAlpha=alpha*.65;c.drawImage(white,q.x-r,q.y-r,r*2,r*2);}
  }
 }
 function veil(o,index){
  const p=palettes[o.profile],r=o.r*(index?.67:.86);c.beginPath();
  for(let j=0;j<=40;j++){
   const a=j/40*Math.PI*2,k=1+Math.sin(a*3+o.age*2.2+o.seed)*.13+Math.sin(a*7-o.age*3+index*2)*.065,x=Math.cos(a)*r*k,y=Math.sin(a)*r*k*(index?.83:.96);if(j)c.lineTo(x,y);else c.moveTo(x,y);
  }c.closePath();const g=c.createRadialGradient(-r*.14,-r*.16,r*.04,0,0,r*1.18);g.addColorStop(0,'rgba(234,251,255,.65)');g.addColorStop(.24,`rgba(${p.rgb},.31)`);g.addColorStop(.65,`rgba(${p.rgb},.09)`);g.addColorStop(1,`rgba(${p.rgb},0)`);c.globalAlpha=o.alpha*(index?.7:.8);c.fillStyle=g;c.fill();
 }
 function draw(){
  for(const o of orbs){
   const r=o.r,p=palettes[o.profile];c.save();c.translate(o.x,o.y);c.globalCompositeOperation='lighter';
   c.globalAlpha=o.alpha*(.54+o.pulse*.12);c.drawImage(corona[o.profile],-r*2,-r*2,r*4,r*4);filaments(o,false);veil(o,0);veil(o,1);filaments(o,true);
   c.globalAlpha=o.alpha*(.8+o.pulse*.2);const core=r*(.26+o.pulse*.1);c.drawImage(white,-core,-core,core*2,core*2);
   // Four unequal rays read as an energetic core flash, with a small centre
   // and transparent shell so the sphere never turns into a flat white disc.
   if(o.pulse>.08){c.save();c.rotate(o.seed+time*.3);c.lineCap='round';for(let k=0;k<4;k++){const a=k*Math.PI*.5,length=r*(k%2?.65:1.25);c.globalAlpha=o.alpha*o.pulse*.48;c.lineWidth=k%2?.7:1.15;c.strokeStyle=k%2?p.edge:'#effcff';c.beginPath();c.moveTo(Math.cos(a)*core*.3,Math.sin(a)*core*.3);c.lineTo(Math.cos(a)*length,Math.sin(a)*length);c.stroke();}c.restore();}
   c.restore();
  }
 }
 function clear(){for(const o of orbs)if(o.pointer)o.pointer.orb=null;orbs.length=0;lastProfile='none';}
 return{begin,kick,release,tick,draw,clear,get stats(){return{count:orbs.length,filaments:orbs.reduce((n,o)=>n+o.filaments.length,0),profile:lastProfile};},dispose(){clear();for(const image of [...corona,white])image.width=image.height=1;}};
}

// Gesture-unlocked rainfall under electrical cracks and full-bodied thunder.
// Cached buffers, a limiter/output ceiling and six sources including the rain.
function createStormAudio(options){
 let ctx=null,bus=null,noise=null,rumble=null,rainBuffer=null,rainVoice=null,armed=false,dead=false,lastCrack=-10,lastThunder=-10,pending=null;
 const voices=new Set(),stats={cracks:0,thunder:0,rainStarts:0,denied:0};
 const allowed=()=>!dead&&!document.hidden&&options.isActive();
 function finish(v){if(v.finished)return;v.finished=true;voices.delete(v);if(rainVoice===v)rainVoice=null;for(const n of v.nodes)try{n.disconnect();}catch(_){} }
 function stop(v,immediate=false){
  if(v.finished||v.stopping&&!immediate)return;v.stopping=true;if(rainVoice===v)rainVoice=null;
  try{const now=ctx.currentTime;v.gain.gain.cancelScheduledValues(now);if(immediate){v.gain.gain.setValueAtTime(.0001,now);v.source.stop(now);finish(v);}else{v.gain.gain.setTargetAtTime(.0001,now,v.role==='rain'?.045:.012);v.source.stop(now+(v.role==='rain'?.24:.05));}}catch(_){finish(v);}
 }
 function makeRoom(){
  if(voices.size<6)return true;
  const old=[...voices].find(v=>v.stopping)||[...voices].find(v=>v.role!=='rain');if(old)stop(old,true);
  return voices.size<6;
 }
 function ensure(){
  if(bus)return true;if(!ctx||ctx.state!=='running')return false;
  try{
   const input=ctx.createGain(),limit=ctx.createDynamicsCompressor(),ceiling=ctx.createWaveShaper(),output=ctx.createGain();input.gain.value=.82;output.gain.value=.84;
   limit.threshold.value=-13;limit.knee.value=15;limit.ratio.value=6;limit.attack.value=.003;limit.release.value=.24;ceiling.curve=Float32Array.from({length:1024},(_,i)=>Math.tanh((i/1023*2-1)*1.3)/Math.tanh(1.3));ceiling.oversample='2x';input.connect(limit);limit.connect(ceiling);ceiling.connect(output);output.connect(ctx.destination);bus={input,limit,ceiling,output};
   noise=ctx.createBuffer(1,Math.ceil(ctx.sampleRate*.4),ctx.sampleRate);rumble=ctx.createBuffer(1,Math.ceil(ctx.sampleRate*3.8),ctx.sampleRate);rainBuffer=ctx.createBuffer(2,Math.ceil(ctx.sampleRate*4),ctx.sampleRate);
   const rand=seeded(137128),crackData=noise.getChannelData(0),thunderData=rumble.getChannelData(0);let brown=0,body=0;
   for(let i=0;i<crackData.length;i++){const t=i/ctx.sampleRate;crackData[i]=(rand()*2-1)*(.4+.6*Math.pow(Math.sin(t*173),4));}
   for(let i=0;i<thunderData.length;i++){const white=rand()*2-1,t=i/ctx.sampleRate;brown=(brown+white*.04)/1.04;body=(body+white*.008)/1.008;thunderData[i]=Math.tanh((brown*3+body*6)*(.75+.25*Math.sin(t*7.1)*Math.sin(t*3.3)));}
   for(let channel=0;channel<2;channel++){
    const data=rainBuffer.getChannelData(channel);let pink=0,drops=0;
    for(let i=0;i<data.length;i++){const white=rand()*2-1;pink=pink*.985+white*.045;drops=drops*.93+(rand()<.0015?rand()*.8:0);data[i]=(white*.22+pink*.9+drops*(rand()*2-1)*.5)*(.87+.13*Math.sin(i/data.length*Math.PI*4+channel*1.7));}
    // Match the slow wash at the loop join; the remaining fine noise is the
    // same continuous high-frequency texture heard everywhere in the rain.
    const jump=data[data.length-1]-data[0];for(let i=0;i<data.length;i++)data[i]-=jump*i/(data.length-1);
   }
   return true;
  }catch(_){stats.denied++;return false;}
 }
 function voice(buffer,start,duration,peak,cutoff,highpass,rate,pan){
  if(!ensure()||!makeRoom())return;
  try{
   const source=ctx.createBufferSource(),filter=ctx.createBiquadFilter(),gain=ctx.createGain(),panner=ctx.createStereoPanner?.();source.buffer=buffer;source.playbackRate.value=rate;filter.type=highpass?'highpass':'lowpass';filter.frequency.value=cutoff;filter.Q.value=.5;
   gain.gain.setValueAtTime(.0001,start);gain.gain.linearRampToValueAtTime(peak,start+(highpass?.003:.055));gain.gain.exponentialRampToValueAtTime(.0001,start+duration);
   source.connect(filter);filter.connect(gain);if(panner){panner.pan.value=pan;gain.connect(panner);panner.connect(bus.input);}else gain.connect(bus.input);
   const v={source,gain,nodes:[source,filter,gain,...(panner?[panner]:[])],role:'strike',stopping:false};voices.add(v);source.onended=()=>finish(v);source.start(start);source.stop(start+duration+.02);
  }catch(_){stats.denied++;}
 }
 function startRain(){
  if(!allowed()||!armed||rainVoice||!ensure()||!makeRoom())return;
  try{
   const source=ctx.createBufferSource(),high=ctx.createBiquadFilter(),low=ctx.createBiquadFilter(),gain=ctx.createGain(),now=ctx.currentTime;
   source.buffer=rainBuffer;source.loop=true;high.type='highpass';high.frequency.value=280;high.Q.value=.5;low.type='lowpass';low.frequency.value=6500;low.Q.value=.5;gain.gain.setValueAtTime(.0001,now);gain.gain.linearRampToValueAtTime(.17,now+.65);
   source.connect(high);high.connect(low);low.connect(gain);gain.connect(bus.input);
   const v={source,gain,nodes:[source,high,low,gain],role:'rain',stopping:false};rainVoice=v;voices.add(v);source.onended=()=>finish(v);source.start(now);stats.rainStarts++;
  }catch(_){stats.denied++;}
 }
 function strike(power=1,x=.5,kind='fork'){
  if(!allowed()||!armed)return;
  if(!ctx||ctx.state!=='running'){pending={power,x,kind,born:performance.now()};return;}
  if(!ensure())return;const now=ctx.currentTime,force=Math.max(.35,Math.min(1.4,power)),pan=Math.max(-.75,Math.min(.75,(x-.5)*1.3));
  if(now-lastCrack>.30){lastCrack=now;voice(noise,now,.14+force*.075,.25+force*.09,kind==='crawler'?900:1450,true,.85+force*.17,pan);voice(noise,now+.025,.27,.075*force,950,false,.68,pan*.65);stats.cracks++;}
  if(now-lastThunder>1.05){lastThunder=now;voice(rumble,now+.08,3.05,.43+force*.13,460,false,.82+force*.10,pan*.35);voice(rumble,now+.17,2.7,.15+force*.06,125,false,.65,pan*-.2);stats.thunder++;}
 }
 function down(){
  if(!allowed())return;armed=true;
  try{
   options.sharedAudio.unlock();ctx=options.sharedAudio.ctx;if(!ctx)return;
   const ready=()=>{if(!allowed()||!armed||!ensure())return;startRain();if(pending){const request=pending;pending=null;if(performance.now()-request.born<500)strike(request.power,request.x,request.kind);}};
   const resume=ctx.resume();if(ctx.state==='running')ready();resume?.then(ready).catch(()=>{stats.denied++;});
  }catch(_){stats.denied++;}
 }
 function cancel(){armed=false;pending=null;for(const v of voices)stop(v);}
 const visibility=()=>{if(document.hidden)cancel();};document.addEventListener?.('visibilitychange',visibility);
 function dispose(){cancel();dead=true;document.removeEventListener?.('visibilitychange',visibility);for(const v of [...voices])stop(v,true);for(const n of bus?Object.values(bus):[])try{n.disconnect();}catch(_){}bus=null;noise=rumble=rainBuffer=null;}
 return{down,move(){},up(){},strike,tick(){if(!allowed())cancel();},cancel,dispose,get stats(){return{...stats,rain:!!rainVoice&&!rainVoice.stopping,voices:voices.size};}};
}

const DEFAULTS={GUIDE:'Drag to summon lightning',GUIDE_TOP:28,REPLAY:'Again',WIN:'',INTENSITY:1,STORM_SKY:'./assets/storm-sky-v1.webp'};
const DARK=true,MULTITOUCH=true,HUD='none',DESCRIPTION='Guide a white-hot plasma orb with crawling electrical filaments, varied branching discharges and double pulses through drifting storm clouds, with thunder and rain';
function createEngine(canvas,cfg,active,setUi){return createEnergyEngine(canvas,cfg,active,setUi,'lightning');}

createRoot(document.getElementById('root')).render(<PrototypeApp/>);
