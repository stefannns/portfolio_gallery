const KIND='liquid-glass';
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

// The same velocity, pressure, vorticity and dye-advection solver as Magical
// Ink drives this variant, tuned for broad pools that glide under a push.
const GLASS_FLOW_DISPLAY=`
precision highp float;
varying vec2 vUv;
uniform sampler2D uDye;
uniform vec2 texelSize;
uniform float time;
uniform float dispersion;
float density(vec2 uv){vec3 dye=texture2D(uDye,uv).rgb;return max(max(dye.r,dye.g),dye.b);}
vec3 backdrop(vec2 p){
 float a=exp(-pow((p.y-.26-p.x*.34-.025*sin(p.x*7.0+time*.16))/.19,2.0));
 float b=exp(-pow((p.y-.91+p.x*.6+.025*sin(p.x*5.0-time*.2))/.17,2.0));
 return vec3(.003,.004,.008)+vec3(.02,.055,.065)*a+vec3(.058,.021,.052)*b;
}
vec3 studio(vec3 v){
 float strip=exp(-pow((v.x+v.y*.42+.3)/.038,2.0))*smoothstep(-.7,.35,v.y);
 float tall=exp(-pow((v.x-v.y*.32-.52)/.026,2.0));
 float soft=pow(max(0.0,dot(v,normalize(vec3(-.6,.8,.6)))),4.0);
 return vec3(.004,.008,.012)+vec3(2.0,2.2,2.3)*strip+vec3(1.65,1.42,1.62)*tall+vec3(.04,.10,.12)*soft;
}
void main(){
 vec3 ink=texture2D(uDye,vUv).rgb;
 float d=max(max(ink.r,ink.g),ink.b);
 vec2 tap=texelSize*2.0;
 float L=density(vUv-vec2(tap.x,0.0));
 float R=density(vUv+vec2(tap.x,0.0));
 float B=density(vUv-vec2(0.0,tap.y));
 float T=density(vUv+vec2(0.0,tap.y));
 // The broad density surfaces deform as a finger pushes through the glass.
 vec2 grad=vec2(R-L,T-B)/max(tap*2.0,vec2(.0001));
 float depth=1.0-exp(-d*5.0);
 vec2 outward=-grad/max(length(grad),.0001);
 float side=clamp(length(grad)*.55,0.0,1.0)*(.32+.58*(1.0-smoothstep(.05,.25,d)));
 vec3 n=normalize(vec3(outward*side,sqrt(max(.03,1.0-side*side))));
 vec2 bend=n.xy*(.025+.055*depth);
 vec3 refr;
 refr.r=backdrop(vUv+bend*(1.0+dispersion*.16)).r;
 refr.g=backdrop(vUv+bend).g;
 refr.b=backdrop(vUv+bend*(1.0-dispersion*.16)).b;
 float fres=.04+.96*pow(1.0-n.z,4.2);
 vec3 reflection=studio(reflect(vec3(0.0,0.0,-1.0),n));
 float key=pow(max(0.0,dot(n,normalize(vec3(-.44,.66,.74)))),110.0);
 float fill=pow(max(0.0,dot(n,normalize(vec3(.62,-.44,.64)))),135.0);
 vec3 tint=ink/max(.035,d);
 vec3 body=refr*1.5+reflection*(.30+fres);
 body+=vec3(.92,.98,1.0)*key*1.15+vec3(1.0,.87,.95)*fill*.75;
 body+=mix(vec3(.12,.18,.22),tint*.28,dispersion*.6)*depth*.04;
 float rim=exp(-pow((d-.054)/.0045,2.0));
 vec3 prism=.5+.5*cos(vec3(0.0,2.1,4.2)+atan(n.y,n.x)*1.3+time*.12);
 float edgeLight=.13+.87*pow(max(0.0,dot(outward,normalize(vec2(-.6,.8)))),2.0);
 body+=rim*mix(vec3(.85,.96,1.0),prism*.75,dispersion*.32)*edgeLight*1.25;
 // Suppress dilute wisps so the glass keeps a rounded, substantial outline.
 float aa=max(.001,length(grad*texelSize)*.65);
 float mask=smoothstep(.05-aa,.05+aa,d);
 vec3 col=mix(backdrop(vUv)*.14,body,mask);
 gl_FragColor=vec4(pow(clamp(col,0.0,1.0),vec3(.87)),1.0);
}`;

function createEngine(canvas,cfg,active,setUi){
 const pointers=new Map();
 const flow=createGlassFlow(canvas,{...cfg,FLUID_DISSIPATION:.003});
 let phase='ready',strokes=0,releases=0,hue=0,raf=0,lastUi=0,wasActive=active.current,dead=false;
 flow.setActive(active.current);
 function sync(){Object.assign(canvas.dataset,{ready:'true',phase,effect:'liquid-glass',renderer:'ink-flow-glass',motion:'gliding-pools',pointers:String(pointers.size),strokes:String(strokes),releases:String(releases),letters:'0'});}
 function down(p){
  if(!active.current||pointers.size>=2||pointers.has(p.id))return;
  if(phase==='ready'){phase='running';setUi({phase});}
  pointers.set(p.id,{x:p.x,y:p.y});flow.setActive(true);strokes++;
  flow.stroke(p.x,p.y,0,0,hue);audio.play('glass',strokes%3);sync();
 }
 function move(p){
  const prev=pointers.get(p.id);if(!prev||!active.current)return;
  const x=clamp(p.x,0,1),y=clamp(p.y,0,1),dx=x-prev.x,dy=y-prev.y;
  if(Math.hypot(dx,dy)<.001)return;
  hue=(hue+Math.hypot(dx,dy)*.35)%1;
  flow.stroke(x,y,dx,dy,hue);pointers.set(p.id,{x,y});
 }
 function up(p){if(!pointers.delete(p.id))return;if(!pointers.size){releases++;audio.play('star',releases%2);}sync();}
 function cancel(){pointers.clear();audio.stop();flow.setActive(active.current);sync();}
 function reset(){cancel();phase='ready';strokes=releases=0;setUi({phase});sync();}
 function loop(now){
  if(dead)return;raf=requestAnimationFrame(loop);
  if(wasActive!==active.current){flow.setActive(active.current);wasActive=active.current;}
  if(now-lastUi>150){sync();lastUi=now;}
 }
 sync();raf=requestAnimationFrame(loop);
 return{down,move,up,cancel,reset,key(){},dispose(){dead=true;cancelAnimationFrame(raf);audio.stop();flow.dispose();}};
}

/*
  MIT License
  Copyright (c) 2017 Pavel Dobryakov
  Permission is hereby granted, free of charge, to any person obtaining a copy
  of this software and associated documentation files (the "Software"), to deal
  in the Software without restriction, including without limitation the rights
  to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
  copies of the Software, and to permit persons to whom the Software is
  furnished to do so, subject to the following conditions:
  The above copyright notice and this permission notice shall be included in all
  copies or substantial portions of the Software.
  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
  IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
  FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
  AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
  LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
  OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
  SOFTWARE.
*/

// The solver shaders below are adapted from the MIT-licensed webgl-fluid engine.
// A single fluid renderer supplies the interactive colored ink.
function createGlassFlow(canvas, options) {
  const gl = canvas.getContext('webgl2', {alpha:false,depth:false,stencil:false,antialias:false}) || canvas.getContext('webgl', {alpha:false,depth:false,stencil:false,antialias:false});
  if (!gl) throw new Error('WebGL is unavailable');
  const modern = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
  const half = modern ? gl.HALF_FLOAT : gl.getExtension('OES_texture_half_float')?.HALF_FLOAT_OES;
  if (modern) gl.getExtension('EXT_color_buffer_float');
  const linear = gl.getExtension(modern ? 'OES_texture_float_linear' : 'OES_texture_half_float_linear');
  if (!half) throw new Error('Fluid texture support is unavailable');
  const textures=new Set(),framebuffers=new Set(),programs=new Set(),shaders=new Set();
  const widthLimit = window.matchMedia('(pointer: coarse)').matches ? 384 : 448;
  const simResolution=96, pressureIterations=10;
  let width=1,height=1,velocity,dye,pressure,divergence,curl;
  let raf=0,previous=0,lastStroke=-Infinity,active=true,disposed=false,queue=[],preview=false,onscreen=true,previewTime=0;
  let sampleStart=0,frameCount=0,flowClock=0;
  const vertices=gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,vertices);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]),gl.STATIC_DRAW);
  function compile(type,source){
    const shader=gl.createShader(type);shaders.add(shader);gl.shaderSource(shader,source);gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(shader));
    return shader;
  }
  const baseVertexShader=compile(gl.VERTEX_SHADER,`
    precision highp float;
    attribute vec2 aPosition;
    varying vec2 vUv;
    varying vec2 vL;
    varying vec2 vR;
    varying vec2 vT;
    varying vec2 vB;
    uniform vec2 texelSize;
    void main () {
        vUv = aPosition * 0.5 + 0.5;
        vL = vUv - vec2(texelSize.x, 0.0);
        vR = vUv + vec2(texelSize.x, 0.0);
        vT = vUv + vec2(0.0, texelSize.y);
        vB = vUv - vec2(0.0, texelSize.y);
        gl_Position = vec4(aPosition, 0.0, 1.0);
    }
`);
  const splatShader=compile(gl.FRAGMENT_SHADER,`
    precision highp float;
    precision highp sampler2D;
    varying vec2 vUv;
    uniform sampler2D uTarget;
    uniform float aspectRatio;
    uniform vec3 color;
    uniform vec2 point;
    uniform float radius;
    void main () {
        vec2 p = vUv - point.xy;
        p.x *= aspectRatio;
        vec3 splat = exp(-dot(p, p) / radius) * color;
        vec3 base = texture2D(uTarget, vUv).xyz;
        gl_FragColor = vec4(base + splat, 1.0);
    }
`);
  const advectionShader=compile(gl.FRAGMENT_SHADER,(linear?'':'#define MANUAL_FILTERING\n')+`
    precision highp float;
    precision highp sampler2D;
    varying vec2 vUv;
    uniform sampler2D uVelocity;
    uniform sampler2D uSource;
    uniform vec2 texelSize;
    uniform vec2 dyeTexelSize;
    uniform float dt;
    uniform float dissipation;
    vec4 bilerp (sampler2D sam, vec2 uv, vec2 tsize) {
        vec2 st = uv / tsize - 0.5;
        vec2 iuv = floor(st);
        vec2 fuv = fract(st);
        vec4 a = texture2D(sam, (iuv + vec2(0.5, 0.5)) * tsize);
        vec4 b = texture2D(sam, (iuv + vec2(1.5, 0.5)) * tsize);
        vec4 c = texture2D(sam, (iuv + vec2(0.5, 1.5)) * tsize);
        vec4 d = texture2D(sam, (iuv + vec2(1.5, 1.5)) * tsize);
        return mix(mix(a, b, fuv.x), mix(c, d, fuv.x), fuv.y);
    }
    void main () {
    #ifdef MANUAL_FILTERING
        vec2 coord = vUv - dt * bilerp(uVelocity, vUv, texelSize).xy * texelSize;
        vec4 result = bilerp(uSource, coord, dyeTexelSize);
    #else
        vec2 coord = vUv - dt * texture2D(uVelocity, vUv).xy * texelSize;
        vec4 result = texture2D(uSource, coord);
    #endif
        float decay = 1.0 + dissipation * dt;
        gl_FragColor = result / decay;
    }`);
  const divergenceShader=compile(gl.FRAGMENT_SHADER,`
    precision mediump float;
    precision mediump sampler2D;
    varying highp vec2 vUv;
    varying highp vec2 vL;
    varying highp vec2 vR;
    varying highp vec2 vT;
    varying highp vec2 vB;
    uniform sampler2D uVelocity;
    void main () {
        float L = texture2D(uVelocity, vL).x;
        float R = texture2D(uVelocity, vR).x;
        float T = texture2D(uVelocity, vT).y;
        float B = texture2D(uVelocity, vB).y;
        vec2 C = texture2D(uVelocity, vUv).xy;
        if (vL.x < 0.0) { L = -C.x; }
        if (vR.x > 1.0) { R = -C.x; }
        if (vT.y > 1.0) { T = -C.y; }
        if (vB.y < 0.0) { B = -C.y; }
        float div = 0.5 * (R - L + T - B);
        gl_FragColor = vec4(div, 0.0, 0.0, 1.0);
    }
`);
  const curlShader=compile(gl.FRAGMENT_SHADER,`
    precision mediump float;
    precision mediump sampler2D;
    varying highp vec2 vUv;
    varying highp vec2 vL;
    varying highp vec2 vR;
    varying highp vec2 vT;
    varying highp vec2 vB;
    uniform sampler2D uVelocity;
    void main () {
        float L = texture2D(uVelocity, vL).y;
        float R = texture2D(uVelocity, vR).y;
        float T = texture2D(uVelocity, vT).x;
        float B = texture2D(uVelocity, vB).x;
        float vorticity = R - L - T + B;
        gl_FragColor = vec4(0.5 * vorticity, 0.0, 0.0, 1.0);
    }
`);
  const vorticityShader=compile(gl.FRAGMENT_SHADER,`
    precision highp float;
    precision highp sampler2D;
    varying vec2 vUv;
    varying vec2 vL;
    varying vec2 vR;
    varying vec2 vT;
    varying vec2 vB;
    uniform sampler2D uVelocity;
    uniform sampler2D uCurl;
    uniform float curl;
    uniform float dt;
    void main () {
        float L = texture2D(uCurl, vL).x;
        float R = texture2D(uCurl, vR).x;
        float T = texture2D(uCurl, vT).x;
        float B = texture2D(uCurl, vB).x;
        float C = texture2D(uCurl, vUv).x;
        vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
        force /= length(force) + 0.0001;
        force *= curl * C;
        force.y *= -1.0;
        vec2 vel = texture2D(uVelocity, vUv).xy;
        gl_FragColor = vec4(vel + force * dt, 0.0, 1.0);
    }
`);
  const pressureShader=compile(gl.FRAGMENT_SHADER,`
    precision mediump float;
    precision mediump sampler2D;
    varying highp vec2 vUv;
    varying highp vec2 vL;
    varying highp vec2 vR;
    varying highp vec2 vT;
    varying highp vec2 vB;
    uniform sampler2D uPressure;
    uniform sampler2D uDivergence;
    void main () {
        float L = texture2D(uPressure, vL).x;
        float R = texture2D(uPressure, vR).x;
        float T = texture2D(uPressure, vT).x;
        float B = texture2D(uPressure, vB).x;
        float C = texture2D(uPressure, vUv).x;
        float divergence = texture2D(uDivergence, vUv).x;
        float pressure = (L + R + B + T - divergence) * 0.25;
        gl_FragColor = vec4(pressure, 0.0, 0.0, 1.0);
    }
`);
  const gradientSubtractShader=compile(gl.FRAGMENT_SHADER,`
    precision mediump float;
    precision mediump sampler2D;
    varying highp vec2 vUv;
    varying highp vec2 vL;
    varying highp vec2 vR;
    varying highp vec2 vT;
    varying highp vec2 vB;
    uniform sampler2D uPressure;
    uniform sampler2D uVelocity;
    void main () {
        float L = texture2D(uPressure, vL).x;
        float R = texture2D(uPressure, vR).x;
        float T = texture2D(uPressure, vT).x;
        float B = texture2D(uPressure, vB).x;
        vec2 velocity = texture2D(uVelocity, vUv).xy;
        velocity.xy -= vec2(R - L, T - B);
        gl_FragColor = vec4(velocity, 0.0, 1.0);
    }
`);
  function program(fragment){
    const handle=gl.createProgram();programs.add(handle);gl.attachShader(handle,baseVertexShader);gl.attachShader(handle,fragment);gl.bindAttribLocation(handle,0,'aPosition');gl.linkProgram(handle);
    if(!gl.getProgramParameter(handle,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(handle));
    const uniforms={};for(let i=0;i<gl.getProgramParameter(handle,gl.ACTIVE_UNIFORMS);i++){const key=gl.getActiveUniform(handle,i).name;uniforms[key]=gl.getUniformLocation(handle,key);}
    return {handle,uniforms,bind(){gl.useProgram(handle);}};
  }
  const splatPass=program(splatShader),advect=program(advectionShader),curlPass=program(curlShader),vorticity=program(vorticityShader),divergencePass=program(divergenceShader),pressurePass=program(pressureShader),gradient=program(gradientSubtractShader);
  const display=program(compile(gl.FRAGMENT_SHADER,GLASS_FLOW_DISPLAY));
  function makeTexture(w,h){
    const texture=gl.createTexture();textures.add(texture);gl.bindTexture(gl.TEXTURE_2D,texture);
    const filter=linear?gl.LINEAR:gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,filter);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,filter);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D,0,modern?gl.RGBA16F:gl.RGBA,w,h,0,gl.RGBA,half,null);
    const fbo=gl.createFramebuffer();framebuffers.add(fbo);gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,0);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw new Error('Fluid buffer is unavailable');
    gl.viewport(0,0,w,h);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
    return {texture,fbo,width:w,height:h,attach(unit){gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,texture);return unit;}};
  }
  function pair(w,h){return {read:makeTexture(w,h),write:makeTexture(w,h),swap(){[this.read,this.write]=[this.write,this.read];}};}
  function blit(target){
    gl.bindFramebuffer(gl.FRAMEBUFFER,target?.fbo||null);gl.viewport(0,0,target?.width||canvas.width,target?.height||canvas.height);
    gl.bindBuffer(gl.ARRAY_BUFFER,vertices);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);gl.enableVertexAttribArray(0);gl.drawArrays(gl.TRIANGLES,0,6);
  }
  function size(res){return width>height?[Math.round(res*width/height),res]:[res,Math.round(res*height/width)];}
  function reset(){
    for(const texture of textures)gl.deleteTexture(texture);textures.clear();for(const fbo of framebuffers)gl.deleteFramebuffer(fbo);framebuffers.clear();
    const box=canvas.getBoundingClientRect();width=Math.max(1,box.width);height=Math.max(1,box.height);
    const dpr=Math.min(1.25,window.devicePixelRatio||1);canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
    const [sw,sh]=size(simResolution),[dw,dh]=size(widthLimit);
    velocity=pair(sw,sh);pressure=pair(sw,sh);dye=pair(dw,dh);divergence=makeTexture(sw,sh);curl=makeTexture(sw,sh);
    // One broad glass deposit. Pointer strokes only push the existing mass.
    splat(.50,.59,0,0,.18,true);
    render();
    canvas.dataset.ready='true';canvas.dataset.phase='ready';canvas.dataset.pointers='0';canvas.dataset.renderer='ink-flow-glass';canvas.dataset.resolution=`${canvas.width}x${canvas.height}`;canvas.dataset.simulation=`${sw}x${sh}`;
    queue=[];wake();
  }
  function uniformTexture(pass,key,target,unit){gl.uniform1i(pass.uniforms[key],target.attach(unit));}
  function splat(x,y,dx,dy,hue,paint=true){
    // Deposit a restrained wash so overlapping strokes retain visible detail.
    const angle=hue*Math.PI*2, color=[.10+.09*Math.cos(angle),.10+.09*Math.cos(angle-2.1),.10+.09*Math.cos(angle+2.1)];
    splatPass.bind();uniformTexture(splatPass,'uTarget',velocity.read,0);gl.uniform1f(splatPass.uniforms.aspectRatio,width/height);gl.uniform2f(splatPass.uniforms.point,x,1-y);
    gl.uniform1f(splatPass.uniforms.radius,(paint?1.5:.55)/100);gl.uniform3f(splatPass.uniforms.color,dx*1600,-dy*1600,0);blit(velocity.write);velocity.swap();
    if(paint){uniformTexture(splatPass,'uTarget',dye.read,0);gl.uniform3f(splatPass.uniforms.color,...color.map(c=>c*1.5));blit(dye.write);dye.swap();}
  }
  function step(dt,quiet){
    const tw=1/velocity.read.width,th=1/velocity.read.height;
    curlPass.bind();gl.uniform2f(curlPass.uniforms.texelSize,tw,th);uniformTexture(curlPass,'uVelocity',velocity.read,0);blit(curl);
    vorticity.bind();gl.uniform2f(vorticity.uniforms.texelSize,tw,th);uniformTexture(vorticity,'uVelocity',velocity.read,0);uniformTexture(vorticity,'uCurl',curl,1);gl.uniform1f(vorticity.uniforms.curl,1.5);gl.uniform1f(vorticity.uniforms.dt,dt);blit(velocity.write);velocity.swap();
    divergencePass.bind();gl.uniform2f(divergencePass.uniforms.texelSize,tw,th);uniformTexture(divergencePass,'uVelocity',velocity.read,0);blit(divergence);
    pressurePass.bind();gl.uniform2f(pressurePass.uniforms.texelSize,tw,th);uniformTexture(pressurePass,'uDivergence',divergence,1);
    for(let i=0;i<pressureIterations;i++){uniformTexture(pressurePass,'uPressure',pressure.read,0);blit(pressure.write);pressure.swap();}
    gradient.bind();gl.uniform2f(gradient.uniforms.texelSize,tw,th);uniformTexture(gradient,'uPressure',pressure.read,0);uniformTexture(gradient,'uVelocity',velocity.read,1);blit(velocity.write);velocity.swap();
    advect.bind();gl.uniform2f(advect.uniforms.texelSize,tw,th);gl.uniform1f(advect.uniforms.dt,dt);gl.uniform1f(advect.uniforms.dissipation,1.8);uniformTexture(advect,'uVelocity',velocity.read,0);uniformTexture(advect,'uSource',velocity.read,1);if(!linear)gl.uniform2f(advect.uniforms.dyeTexelSize,tw,th);blit(velocity.write);velocity.swap();
    uniformTexture(advect,'uVelocity',velocity.read,0);uniformTexture(advect,'uSource',dye.read,1);gl.uniform1f(advect.uniforms.dissipation,Number(options.FLUID_DISSIPATION??1.2));if(!linear)gl.uniform2f(advect.uniforms.dyeTexelSize,1/dye.read.width,1/dye.read.height);blit(dye.write);dye.swap();
  }
  function render(){display.bind();uniformTexture(display,'uDye',dye.read,0);gl.uniform2f(display.uniforms.texelSize,1/dye.read.width,1/dye.read.height);gl.uniform1f(display.uniforms.time,flowClock);gl.uniform1f(display.uniforms.dispersion,Math.max(0,Math.min(1,Number(options.PRISM)??.6)));blit(null);}
  function frame(now){
    raf=0;if(disposed||!active||!onscreen||document.hidden)return;
    const quiet=preview?0:(now-lastStroke)/1000;
    if(previous&&now-previous<(preview||quiet>3?31:14)){raf=requestAnimationFrame(frame);return;}
    const dt=Math.min(.033,Math.max(.001,(now-(previous||now-16))/1000));previous=now;flowClock+=dt;
    // The glass preview shows the same large pools as play. Reflections
    // move quietly; no autonomous ink strokes tear the blobs into filaments.
    for(const stroke of queue)splat(stroke.x,stroke.y,stroke.dx,stroke.dy,stroke.hue,false);queue=[];
    step(dt,quiet);render();
    frameCount++;if(now-sampleStart>1000){canvas.dataset.fps=String(Math.round(frameCount*1000/(now-sampleStart)));sampleStart=now;frameCount=0;}
    if(preview||quiet<10)raf=requestAnimationFrame(frame);
  }
  function wake(){if(!raf&&!disposed&&active&&onscreen&&!document.hidden){previous=0;sampleStart=performance.now();frameCount=0;raf=requestAnimationFrame(frame);}}
  function stroke(x,y,dx,dy,hue){
    if(!active||disposed)return;
    canvas.dataset.splats=String(Number(canvas.dataset.splats||0)+1);
    const count=Math.min(4,Math.max(1,Math.ceil(Math.hypot(dx,dy)/.045)));
    for(let i=1;i<=count;i++){queue.push({x:x-dx*(1-i/count),y:y-dy*(1-i/count),dx:Math.max(-.2,Math.min(.2,dx))/count,dy:Math.max(-.2,Math.min(.2,dy))/count,hue});}
    if(queue.length>12)queue=queue.slice(-12);lastStroke=performance.now();wake();
  }
  const visibility=()=>{if(document.hidden){cancelAnimationFrame(raf);raf=0;}else wake();};document.addEventListener('visibilitychange',visibility);
  let observer;const resize=()=>{if(!disposed)reset();};if(typeof ResizeObserver==='function'){observer=new ResizeObserver(resize);observer.observe(canvas);}else window.addEventListener('resize',resize);
  const viewportObserver=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{onscreen=entries[0]?.isIntersecting!==false;if(onscreen)wake();else{cancelAnimationFrame(raf);raf=0;}},{threshold:.01}):null;viewportObserver?.observe(canvas);
  reset();
  return {stroke,setActive(value){preview=!value;active=true;queue=[];lastStroke=performance.now();wake();},dispose(){disposed=true;cancelAnimationFrame(raf);observer?.disconnect();viewportObserver?.disconnect();window.removeEventListener('resize',resize);document.removeEventListener('visibilitychange',visibility);textures.forEach(texture=>gl.deleteTexture(texture));framebuffers.forEach(fbo=>gl.deleteFramebuffer(fbo));programs.forEach(program=>gl.deleteProgram(program));shaders.forEach(shader=>gl.deleteShader(shader));gl.deleteBuffer(vertices);}};
}


const DEFAULTS={GUIDE:'Push the glass around',GUIDE_TOP:27,PRISM:.6},DARK=true,MULTITOUCH=true,HUD='none',LADDER=false,DESCRIPTION='One large liquid-glass blob glides and deforms under your finger, with crisp studio-light reflections and cyan-rose refraction on black.';
createRoot(document.getElementById('root')).render(<PrototypeApp/>);
