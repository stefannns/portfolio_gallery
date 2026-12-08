const KIND='green-bird';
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

const DEFAULTS={GUIDE:'Guide the emerald bird',GUIDE_TOP:27,REPLAY:'Again',WIN:'',POWER:1};
const DARK=true,MULTITOUCH=false,HUD='none',DESCRIPTION='A luminous emerald bird seen directly from above follows your finger, with white-hot emerald energy wings, flowing spectral plumes and fine magical glints, shedding green sparks and fading ribbons across pure black';
function createEngine(canvas,cfg,active,setUi){
 const surface=effectSurface(canvas),c=surface.ctx,random=seeded(14707);
 const sound=createMagicAudio('constellation',{isActive:()=>active.current,sharedAudio:audio});
 const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches,power=clamp(Number(cfg.POWER)||1,.6,1.4);
 const glows=['#36ffb4','#dbffe2','#02b880'].map(color=>glowSprite(color,64));
 const history=Array.from({length:96},()=>({x:0,y:0,born:0}));
 const points=Array.from({length:96},()=>({x:0,y:0,nx:0,ny:1,u:0,taper:0}));
 const wisps=Array.from({length:3},()=>Array.from({length:96},()=>({x:0,y:0,nx:0,ny:1,width:0,opacity:0,ribbonWidth:0,ribbonOpacity:0})));
 const fireflies=Array.from({length:192},()=>({x:0,y:0,px:0,py:0,vx:0,vy:0,life:0,max:1,size:1,seed:0,color:0,edge:false}));
 const primaryTips=[[-12,1.12],[-23,1.20],[-35,1.16],[-46,1.05],[-54,.90],[-57,.72],[-53,.54],[-43,.37]];
 // Spectral flame plumes keep their soft bloom and clean cutouts in small
 // cached textures. Flight animates their gesture, rather than noisy detail.
 const featherAtlas=Array.from({length:8},(_,i)=>makeFeatherTexture(i)),mantle=makeMantleTexture();
 const bird={x:0,y:0,vx:0,vy:0,angle:0,wing:0},target={x:0,y:0},releaseGoal={x:0,y:0};
 let phase='ready',pointer=null,raf,last=0,clock=0,head=0,trailCount=0,sampleAge=0,flyCursor=0,emitAge=0,release=0,gestures=0,lastUi=0,ribbonSegments=0,dead=false;
 const scale=()=>clamp(surface.w/390,.72,1.2);
 function idle(time){target.x=surface.w*(.5+Math.sin(time*.48)*.24+Math.sin(time*.91)*.03);target.y=surface.h*(.58+Math.sin(time*.63+.7)*.11);}
 function at(index){return history[(head-index+history.length)%history.length];}
 function pushTrail(x,y,born){head=(head+1)%history.length;const p=history[head];p.x=x;p.y=y;p.born=born;trailCount=Math.min(history.length,trailCount+1);}
 function sync(){Object.assign(canvas.dataset,{ready:'true',phase,pointers:pointer===null?'0':'1',birdx:bird.x.toFixed(1),birdy:bird.y.toFixed(1),wingphase:(bird.wing%(Math.PI*2)).toFixed(3),trailcount:String(trailCount),ribbonSegments:String(ribbonSegments),trailLifetime:'2.15',trailStyle:'particles-and-fading-ribbons',fireflies:String(fireflies.reduce((n,p)=>n+(p.life>0?1:0),0)),gestures:String(gestures),effect:'emerald-flight',background:'black',letters:'0',view:'top',wingFeathers:'30',tailFeathers:'7',plumage:'white-hot-spectral-energy-plumes',particlePool:String(fireflies.length)});}
 function spark(x,y,amount=1,edge=false){for(let i=0;i<amount;i++){const index=flyCursor++,p=fireflies[index%fireflies.length],a=random()*Math.PI*2,v=6+random()*25;p.x=p.px=x;p.y=p.py=y;p.vx=Math.cos(a)*v-bird.vx*.065-Math.cos(bird.angle)*9;p.vy=Math.sin(a)*v-bird.vy*.065-Math.sin(bird.angle)*9;p.life=p.max=.65+random()*.95;p.size=.35+random()*.9;p.seed=random()*Math.PI*2;p.color=index%7===0?1:index%3===0?2:0;p.edge=edge;}}
 function featherSpark(side){const beat=wingBeat(side),span=44+beat*28,sweep=(1-beat)*11,index=Math.floor(random()*primaryTips.length),tip=primaryTips[index],x=tip[0]-sweep*(.22+index*.055),y=side*span*tip[1],unit=scale(),ca=Math.cos(bird.angle),sa=Math.sin(bird.angle);spark(bird.x+(x*ca-y*sa)*unit,bird.y+(x*sa+y*ca)*unit,1,true);}
 function reset(){
  sound.cancel();clock=0;phase='ready';pointer=null;release=0;gestures=0;emitAge=sampleAge=0;trailCount=0;head=0;idle(0);bird.x=target.x;bird.y=target.y;bird.vx=bird.vy=0;bird.angle=.35;bird.wing=.9;
  const unit=scale(),tx=bird.x-Math.cos(bird.angle)*46*unit,ty=bird.y-Math.sin(bird.angle)*46*unit;
  for(let i=history.length-1;i>=0;i--)pushTrail(tx-i*2.45*unit,ty+Math.sin(i*.075)*15*unit,-i*.022);
  for(const p of fireflies)p.life=0;setUi({phase,score:0});sync();
 }
 function inputPoint(p){const unit=scale();target.x=clamp(p.x*surface.w,38*unit,surface.w-38*unit);target.y=clamp(p.y*surface.h,65*unit,surface.h-45*unit);}
 function down(p){if(!active.current||pointer!==null)return;pointer=p.id;phase='running';release=0;inputPoint(p);sound.down(p);setUi({phase,score:0});sync();}
 function move(p){if(pointer!==p.id)return;inputPoint(p);sound.move(p);}
 function up(p){if(pointer!==p.id)return;pointer=null;release=1.15;gestures++;const speed=Math.hypot(bird.vx,bird.vy),ux=speed>1?bird.vx/speed:Math.cos(bird.angle),uy=speed>1?bird.vy/speed:Math.sin(bird.angle),unit=scale();releaseGoal.x=clamp(bird.x+ux*94*unit,45*unit,surface.w-45*unit);releaseGoal.y=clamp(bird.y+uy*70*unit,70*unit,surface.h-55*unit);spark(bird.x-Math.cos(bird.angle)*46*unit,bird.y-Math.sin(bird.angle)*46*unit,14);sound.up(p,.65);sync();}
 function cancel(){pointer=null;release=0;sound.cancel();sync();}
 function update(dt){
  clock+=dt*(reduced?.55:1);release=Math.max(0,release-dt);
  if(pointer===null){idle(clock);if(release>0){const f=release/1.15;target.x=mix(target.x,releaseGoal.x,f*.9);target.y=mix(target.y,releaseGoal.y,f*.9);}}
  const held=pointer!==null,k=held?195:release>0?48:33,damping=held?25:release>0?11:9;
  bird.vx=clamp(bird.vx+((target.x-bird.x)*k-bird.vx*damping)*dt,-1050,1050);bird.vy=clamp(bird.vy+((target.y-bird.y)*k-bird.vy*damping)*dt,-1050,1050);bird.x+=bird.vx*dt;bird.y+=bird.vy*dt;
  const speed=Math.hypot(bird.vx,bird.vy);if(speed>5){const goal=Math.atan2(bird.vy,bird.vx);bird.angle+=Math.atan2(Math.sin(goal-bird.angle),Math.cos(goal-bird.angle))*(1-Math.exp(-dt*10));}
  bird.wing+=dt*(reduced?5.5:held?16.5:release>0?18:10.3);
  const unit=scale(),tx=bird.x-Math.cos(bird.angle)*46*unit,ty=bird.y-Math.sin(bird.angle)*46*unit;sampleAge+=dt;
  const travel=Math.hypot(tx-at(0).x,ty-at(0).y);
  if(travel>1.7*unit||(sampleAge>.032&&travel>.45*unit)){pushTrail(tx,ty,clock);sampleAge=0;}
  while(trailCount>3&&clock-at(trailCount-1).born>2.15)trailCount--;
  emitAge+=dt;const interval=reduced?.12:held?.028:.055;if(emitAge>=interval&&trailCount>10){emitAge-=interval;const p=at(Math.min(trailCount-1,6+Math.floor(random()*25)));spark(p.x,p.y);featherSpark(-1);featherSpark(1);}
  for(const p of fireflies)if(p.life>0){p.life=Math.max(0,p.life-dt);p.px=p.x;p.py=p.y;p.x+=p.vx*dt;p.y+=p.vy*dt;p.vx*=Math.exp(-dt*.9);p.vy-=dt*2;}
 }
 function buildTrail(){
  const unit=scale();
  for(let i=0;i<trailCount;i++){
   const p=at(i),a=at(Math.max(0,i-1)),b=at(Math.min(trailCount-1,i+1)),dx=a.x-b.x,dy=a.y-b.y,d=Math.hypot(dx,dy),q=points[i],tx=d>.001?dx/d:Math.cos(bird.angle),ty=d>.001?dy/d:Math.sin(bird.angle);
   q.nx=-ty;q.ny=tx;q.u=i/Math.max(1,trailCount-1);q.age=Math.max(0,clock-p.born);
   const life=Math.max(0,1-q.age/2.15),root=Math.min(1,q.u*8),curl=(Math.sin(clock*2.3-q.u*10)+Math.sin(clock*1.4-q.u*21)*.42)*unit*(3+q.age*9)*root;
   q.x=p.x+q.nx*curl-tx*q.age*8*unit;q.y=p.y+q.ny*curl-ty*q.age*8*unit-q.age*2*unit;q.taper=Math.pow(1-q.u,.72)*Math.pow(life,.8);
  }
  for(let j=0;j<wisps.length;j++)for(let i=0;i<trailCount;i++){
   const q=points[i],u=q.u,root=Math.min(1,u*8),flow=clock*4.2-u*18+j*2.15,swirl=Math.sin(clock*2.7-u*11+j*1.8)+Math.sin(clock*1.6-u*24+j)*.35;
   const offset=swirl*unit*(5+u*23)*q.taper*root,p=wisps[j][i];p.x=q.x+q.nx*offset;p.y=q.y+q.ny*offset;
   p.width=unit*([22,13,6][j])*(.35+Math.sin(u*Math.PI)*.65)*(.7+.3*Math.sin(flow*.65))*q.taper;
   // Travelling pockets of light leave soft gaps, rather than a continuous
   // filled sheet with two hard material edges.
   const dissolve=Math.max(0,Math.min(1,(Math.sin(flow)+.55)/1.55));p.opacity=q.taper*dissolve*dissolve;
   // A twisting, translucent band remains readable beneath the scattered
   // sparks. Its narrow folds travel along the wake and fade by sample age.
   const twist=.22+.78*Math.abs(Math.sin(clock*2.1-u*8+j*1.9));
   p.ribbonWidth=unit*[13.5,8,4][j]*twist*q.taper;
   p.ribbonOpacity=Math.pow(q.taper,1.2)*(.72+.28*Math.sin(flow*.55+j));
  }
  for(const strand of wisps)for(let i=0;i<trailCount;i++){
   const p=strand[i],a=strand[Math.max(0,i-1)],b=strand[Math.min(trailCount-1,i+1)],dx=b.x-a.x,dy=b.y-a.y,length=Math.hypot(dx,dy);
   p.nx=length>.1?-dy/length:points[i].nx;p.ny=length>.1?dx/length:points[i].ny;
  }
 }
 function ribbons(){
  buildTrail();c.save();c.globalCompositeOperation='lighter';const unit=scale(),strength=Math.sqrt(power);
  ribbonSegments=0;
  // Shared edges avoid accumulating bright seams. Two softly lit bands
  // weave independently, taper to wisps, and disappear within 2.15 seconds.
  for(let j=0;j<2;j++){
   const strand=wisps[j];c.fillStyle=j?'#b9ffd0':'#36dca1';
   for(let i=0;i+2<trailCount;i+=2){
    const a=strand[i],m=strand[i+1],b=strand[i+2],opacity=(a.ribbonOpacity+m.ribbonOpacity+b.ribbonOpacity)/3;
    if(opacity<.012||a.ribbonWidth+b.ribbonWidth<.3*unit)continue;
    c.globalAlpha=(j?.48:.42)*opacity*strength;
    c.beginPath();c.moveTo(a.x+a.nx*a.ribbonWidth,a.y+a.ny*a.ribbonWidth);
    c.quadraticCurveTo(m.x+m.nx*m.ribbonWidth,m.y+m.ny*m.ribbonWidth,b.x+b.nx*b.ribbonWidth,b.y+b.ny*b.ribbonWidth);
    c.lineTo(b.x-b.nx*b.ribbonWidth,b.y-b.ny*b.ribbonWidth);
    c.quadraticCurveTo(m.x-m.nx*m.ribbonWidth,m.y-m.ny*m.ribbonWidth,a.x-a.nx*a.ribbonWidth,a.y-a.ny*a.ribbonWidth);
    c.closePath();c.fill();ribbonSegments++;
   }
  }
  // Cached transparent brushes overlap into airy vapour. Their centres curl
  // independently while their age, width and brightness dissolve downstream.
  for(let j=0;j<2;j++)for(let i=2;i<trailCount;i+=3){
   const p=wisps[j][i],q=points[i];if(p.width<.6||p.opacity<.012)continue;
   c.save();c.translate(p.x,p.y);c.rotate(Math.atan2(q.ny,q.nx)-Math.PI/2+Math.sin(clock*1.8-q.u*9+j)*.25);
   c.globalAlpha=(j?.23:.27)*p.opacity*strength;const length=15*unit+p.width*1.45,width=p.width*(j?1.55:2.2);c.drawImage(glows[j?0:2],-length/2,-width/2,length,width);c.restore();
  }
  c.lineCap=c.lineJoin='round';
  for(let j=0;j<wisps.length;j++){
   const strand=wisps[j];c.strokeStyle=['#32bd81','#83e76e','#dbff9f'][j];
   for(let i=1;i+3<trailCount;i+=3){
    const a=strand[i],m=strand[i+1],b=strand[i+3],opacity=(a.opacity+m.opacity+b.opacity)/3;if(opacity<.025)continue;
    c.globalAlpha=[.11,.22,.28][j]*opacity*strength;c.lineWidth=Math.max(.35*unit,Math.min([3.8,2.0,.8][j]*unit,a.width*.16));
    c.beginPath();c.moveTo(a.x,a.y);c.quadraticCurveTo(m.x,m.y,b.x,b.y);c.stroke();
   }
  }
  c.restore();
 }
 function makeFeatherTexture(shade){
  const image=document.createElement('canvas');image.width=240;image.height=96;
  const g=image.getContext('2d');g.scale(3,3);g.translate(8,16);
  const lift=(shade%3-1)*1.2;
  // Long concave flame edges and a hollow vane replace the former literal
  // feather texture. A narrow white stream carries the energy to its tip.
  g.beginPath();g.moveTo(0,0);g.bezierCurveTo(14,-1,20,-8.2,35,-7);g.bezierCurveTo(47,-6,49,-2+lift,65,-3.2+lift);g.bezierCurveTo(54,1+lift,48,6.5,33,7.4);g.bezierCurveTo(18,7.5,9,2.8,0,0);g.closePath();
  const flame=g.createLinearGradient(0,0,66,0);flame.addColorStop(0,'#f2ffe9');flame.addColorStop(.17,'#d8ffe4');flame.addColorStop(.42,shade%2?'#6fffc4':'#8bffca');flame.addColorStop(.78,'#20e9aa');flame.addColorStop(1,'#7dffcf');g.fillStyle=flame;g.shadowColor='#0effa5';g.shadowBlur=10;g.fill();g.shadowBlur=0;
  g.globalCompositeOperation='destination-out';g.fillStyle='#000';g.beginPath();g.moveTo(15,1.3);g.bezierCurveTo(27,1.6,36,1.1,49,-1);g.bezierCurveTo(37,4.4,26,5.2,15,1.3);g.closePath();g.fill();g.globalCompositeOperation='source-over';
  g.lineCap='round';g.strokeStyle='rgba(241,255,236,.95)';g.lineWidth=.9;g.beginPath();g.moveTo(1,-.1);g.bezierCurveTo(20,-3,39,-5.4,62,-3.0+lift);g.stroke();
  g.strokeStyle='rgba(188,255,213,.64)';g.lineWidth=.4;g.beginPath();g.moveTo(7,.6);g.bezierCurveTo(24,7,40,4.9,54,.9+lift);g.stroke();
  return image;
 }
 function featherOn(g,bx,by,tx,ty,width,shade=0,opacity=1){
  const dx=tx-bx,dy=ty-by,length=Math.hypot(dx,dy);if(length<.01)return;
  g.save();g.translate(bx,by);g.rotate(Math.atan2(dy,dx));g.scale(length/64,width/8);g.globalAlpha=opacity;g.drawImage(featherAtlas[shade%8],-8,-16,80,32);g.restore();
 }
 function makeMantleTexture(){
  const image=document.createElement('canvas');image.width=240;image.height=108;
  const g=image.getContext('2d');g.scale(3,3);g.translate(32,18);
  g.beginPath();g.moveTo(-29,0);g.bezierCurveTo(-16,-5.4,1,-10.1,13,-5.2);g.quadraticCurveTo(21,0,13,5.2);g.bezierCurveTo(1,10.1,-16,5.4,-29,0);g.closePath();
  const body=g.createLinearGradient(0,-9,0,9);body.addColorStop(0,'#0ce9a1');body.addColorStop(.22,'#7affc1');body.addColorStop(.43,'#f1ffec');body.addColorStop(.58,'#faffed');body.addColorStop(.78,'#a7ffd0');body.addColorStop(1,'#1ddda4');g.fillStyle=body;g.shadowColor='#2bffac';g.shadowBlur=11;g.fill();g.shadowBlur=0;
  // Two clean, dark channels separate the flowing mantle from the hot spine.
  g.globalCompositeOperation='destination-out';g.fillStyle='#000';for(const side of [-1,1]){g.beginPath();g.moveTo(-23,side*1.2);g.bezierCurveTo(-9,side*4.1,-1,side*5.9,9,side*4.2);g.bezierCurveTo(-1,side*7.4,-14,side*4.8,-23,side*1.2);g.closePath();g.fill();}g.globalCompositeOperation='source-over';
  g.strokeStyle='rgba(249,255,236,.95)';g.lineWidth=1.3;g.lineCap='round';g.beginPath();g.moveTo(-25,0);g.bezierCurveTo(-10,-.5,2,-.9,14,0);g.stroke();
  // A distinct dorsal crown, paired dark eyes and a tapered beak keep the
  // glowing silhouette readable as an overhead bird at phone scale.
  const head=g.createRadialGradient(19,-1,.5,19,0,8);head.addColorStop(0,'#fbfff1');head.addColorStop(.45,'#e3ffe3');head.addColorStop(.78,'#81ffbd');head.addColorStop(1,'#20dda6');g.fillStyle=head;g.shadowColor='#32ffb1';g.shadowBlur=8;g.beginPath();g.ellipse(19,0,7.8,5.6,0,0,Math.PI*2);g.fill();g.shadowBlur=0;
  for(const side of [-1,1]){
   g.strokeStyle='#15bb8f';g.lineWidth=.65;g.beginPath();g.moveTo(13,side*3.6);g.bezierCurveTo(16,side*4.2,20,side*4.8,24,side*2.6);g.stroke();
   g.fillStyle='#064a43';g.beginPath();g.ellipse(23.1,side*3.4,1.32,.72,side*.16,0,Math.PI*2);g.fill();g.fillStyle='#f0ffdf';g.beginPath();g.ellipse(23.55,side*3.23,.3,.21,0,0,Math.PI*2);g.fill();
  }
  g.fillStyle='#c9ffe0';g.beginPath();g.moveTo(25.7,-1.9);g.quadraticCurveTo(32.3,-1.1,37,0);g.quadraticCurveTo(32.3,1.1,25.7,1.9);g.closePath();g.fill();g.strokeStyle='#faffec';g.lineWidth=.65;g.beginPath();g.moveTo(26,-.3);g.lineTo(36,0);g.stroke();g.strokeStyle='#30bd95';g.lineWidth=.35;g.beginPath();g.moveTo(28,.65);g.lineTo(35.5,.1);g.stroke();
  for(const side of [-1,1])featherOn(g,24,side*.8,10,side*2.5,1.15,0,.85);
  return image;
 }
 function feather(bx,by,tx,ty,width,shade=0,opacity=1){featherOn(c,bx,by,tx,ty,width,shade,opacity);}
 function wingBeat(side){return .5+.5*Math.sin(bird.wing+side*.075+Math.sin(clock*1.7+side)*.035);}
 function jewel(x,y,r,light){
  if(light<.06)return;c.globalAlpha=light*.32;c.drawImage(glows[1],x-r*3.4,y-r*3.4,r*6.8,r*6.8);c.globalAlpha=light*.9;c.strokeStyle='#efffe9';c.lineWidth=.42;c.beginPath();c.moveTo(x-r,y);c.quadraticCurveTo(x,y-.2,x+r,y);c.moveTo(x,y-r*1.6);c.quadraticCurveTo(x+.15,y,x,y+r*1.6);c.stroke();c.fillStyle='#faffec';c.beginPath();c.arc(x,y,.45,0,Math.PI*2);c.fill();
 }
 function energyThread(x,y,a,b,d,e,tx,ty,width,light=1){
  c.lineCap='round';
  for(let j=0;j<3;j++){
   c.globalAlpha=light*[.13,.55,.90][j];c.lineWidth=width*[4.3,1.7,.52][j];c.strokeStyle=['#17eba0','#71ffbc','#f4ffed'][j];c.beginPath();c.moveTo(x,y);c.bezierCurveTo(a,b,d,e,tx,ty);c.stroke();
  }
 }
 function wing(side,beat){
  // Keep the phoenix silhouette broad through the whole flap, including the
  // upstroke; the light plumes should read as wings instead of a narrow tuft.
  const span=44+beat*28,sweep=(1-beat)*11,flutter=Math.sin(bird.wing-.65+side*.1)*(1-beat)*2.0;
  c.save();c.globalCompositeOperation='lighter';
  // One hot, articulated leading edge gives the wing its sweeping gesture.
  // Separated flame plumes fan from it, retaining deep black negative space.
  energyThread(8,side*4,12,side*span*.38,-4-sweep*.15,side*span*.84,-13-sweep*.22,side*span*1.06,2.3,.82);
  c.restore();
  for(let i=primaryTips.length-1;i>=0;i--){
   const tip=primaryTips[i],lag=Math.sin(bird.wing-i*.11+side*.08)*(.45+i*.13),bx=-1-i*.92,by=side*span*(.72-i*.062),tx=tip[0]-sweep*(.22+i*.055)+flutter+lag,ty=side*(span*tip[1]+Math.sin(bird.wing-i*.12)*i*.17);
   feather(bx,by,tx,ty,4.6-i*.20,i);
  }
  for(let i=4;i>=0;i--)feather(7-i*.68,side*(5+span*i*.11),-21-i*3.2-sweep*.22,side*(9+span*i*.135),3.6-i*.22,i+1,.96);
  for(let i=1;i>=0;i--)feather(10-i*4.5,side*(5+i*span*.12),-7-i*8-sweep*.15,side*(9+i*span*.22),3.2-i*.2,0,.98);
  c.save();c.globalCompositeOperation='lighter';
  energyThread(9,side*4,0,side*span*.44,-13-sweep*.16,side*span*.72,-28-sweep*.3,side*span*.93,1.0,.68);
  // A fine energy filament trails the outer wrist and breaks into glints.
  const tip=primaryTips[2],x=tip[0]-sweep*.33+flutter,y=side*span*tip[1];
  energyThread(x+3,y,x-6,y+side*2.5,x-16,y+side*4,x-24,y+side*(4+Math.sin(clock*3+side)*2),.5,.35);
  jewel(-10-sweep*.2,side*span*.86,1.2,Math.pow(Math.max(0,Math.sin(clock*2.3+side)),14)*.75);c.restore();
 }
 function tailPlume(index,flex){
  const spread=index*5.4,tx=-78+Math.abs(index)*5.4,ty=spread+Math.sin(clock*2.4+index*.7)*2.2,root=index*.65,width=2.7-Math.abs(index)*.28,b=-34,by=spread*.25+flex*2,d=-57+Math.abs(index)*3,dy=spread*.92-flex*2;
  c.globalAlpha=.72;c.fillStyle=index%2?'#65ffbd':'#a2ffd2';c.beginPath();c.moveTo(-18,root-width*.3);c.bezierCurveTo(b,by-width,d,dy-width*.55,tx,ty);c.bezierCurveTo(d,dy+width*.55,b,by+width,-18,root+width*.3);c.closePath();c.fill();
  c.save();c.globalCompositeOperation='lighter';energyThread(-18,root,b,by,d,dy,tx,ty,.8,index===0?.95:.62);c.restore();
 }
 function drawBird(){
  const unit=scale();c.save();c.translate(bird.x,bird.y);c.rotate(bird.angle);c.scale(unit,unit);
  c.globalCompositeOperation='lighter';c.globalAlpha=.22;c.drawImage(glows[0],-53,-39,89,78);c.globalCompositeOperation='source-over';
  const tailFlex=Math.sin(bird.wing*.35)*.7;
  for(let i=-3;i<=3;i++)tailPlume(i,tailFlex);
  wing(-1,wingBeat(-1));wing(1,wingBeat(1));
  c.globalAlpha=1;c.drawImage(mantle,-32,-18,80,36);
  // Scapular flames connect the paired wing roots to the bright spine while
  // leaving the crown and beak clear. The form remains a dorsal bird view.
  for(const side of [-1,1])feather(10,side*3,-12,side*9.7,2.7,1,.94);
  c.save();c.globalCompositeOperation='lighter';
  energyThread(-28,0,-12,-.5,0,-.9,15,0,1.25,.82);
  jewel(4,-.65,1.4,Math.pow(Math.max(0,Math.sin(clock*1.8+.6)),14)*.75);
  jewel(-48,tailFlex*.5,1.1,Math.pow(Math.max(0,Math.sin(clock*2.1+2)),18)*.55);c.restore();c.restore();
 }
 function draw(){
  c.fillStyle='#000000';c.fillRect(0,0,surface.w,surface.h);ribbons();
  c.save();c.globalCompositeOperation='lighter';for(const p of fireflies)if(p.life>0){const fade=Math.min(1,p.life/.4)*(1-.20*Math.sin(p.seed+clock*3)),r=4+p.size*3;c.globalAlpha=fade*.23;c.drawImage(glows[p.color],p.x-r,p.y-r,r*2,r*2);c.globalAlpha=fade*.80;c.fillStyle=['#75ffbf','#edfff0','#2cdbab'][p.color];c.beginPath();c.arc(p.x,p.y,p.size,0,Math.PI*2);c.fill();if(p.edge){c.globalAlpha=fade*.38;c.strokeStyle=c.fillStyle;c.lineWidth=.5;c.beginPath();c.moveTo(p.px,p.py);c.lineTo(p.x,p.y);c.stroke();}}c.restore();drawBird();
 }
 function frame(now){if(dead)return;raf=requestAnimationFrame(frame);if(!surface.visible()){last=0;sound.cancel();return;}const dt=Math.min(.034,(now-(last||now-16))/1000);last=now;sound.tick(dt);for(let remaining=dt;remaining>0;remaining-=1/120)update(Math.min(remaining,1/120));draw();if(now-lastUi>80){lastUi=now;sync();}}
 reset();raf=requestAnimationFrame(frame);
 return{down,move,up,cancel,key(code,on){if(code==='Space'){if(on)down({x:.5,y:.55,id:-1});else up({id:-1});}},reset,dispose(){dead=true;cancelAnimationFrame(raf);sound.dispose();surface.dispose();for(const image of [...glows,...featherAtlas,mantle])image.width=image.height=1;pointer=null;}};
}

createRoot(document.getElementById('root')).render(<PrototypeApp/>);
