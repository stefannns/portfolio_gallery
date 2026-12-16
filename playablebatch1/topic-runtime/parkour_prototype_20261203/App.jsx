import * as THREE from 'three';
const KIND='parkour';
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

const V=(x=0,y=0,z=0)=>new THREE.Vector3(x,y,z);
const mat=(color,extra={})=>new THREE.MeshStandardMaterial({color,roughness:.82,...extra});
const sphereGeo=new THREE.SphereGeometry(1,20,14),boxGeo=new THREE.BoxGeometry(1,1,1);
function mesh(g,m,p=V(),s=V(1,1,1),parent){const o=new THREE.Mesh(g,m);o.position.copy(p);o.scale.copy(s);o.castShadow=true;o.receiveShadow=true;parent?.add(o);return o;}
function ball(parent,m,x,y,z,sx,sy=sx,sz=sx){return mesh(sphereGeo,m,V(x,y,z),V(sx,sy,sz),parent);}
function box(parent,m,x,y,z,w,h,d){return mesh(boxGeo,m,V(x,y,z),V(w,h,d),parent);}
function rod(parent,m,a,b,r=.07){const o=mesh(new THREE.CylinderGeometry(r,r,1,10),m,a.clone().add(b).multiplyScalar(.5),V(1,a.distanceTo(b),1),parent);o.quaternion.setFromUnitVectors(V(0,1,0),b.clone().sub(a).normalize());return o;}
function sceneBase(canvas,{bg='#ede8df',ortho=false,orthoSpan=4}={}){
 const renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:'high-performance'});renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5));renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.02;
 const scene=new THREE.Scene();scene.background=new THREE.Color(bg);
 const camera=ortho?new THREE.OrthographicCamera(-4,4,6,-6,.1,100):new THREE.PerspectiveCamera(49,1,.1,160);
 scene.add(new THREE.HemisphereLight('#fff8eb','#a4b2b0',2.1));
 const sun=new THREE.DirectionalLight('#fff3df',2.6);sun.position.set(-6,12,7);sun.castShadow=true;sun.shadow.mapSize.set(768,768);sun.shadow.camera.left=-12;sun.shadow.camera.right=12;sun.shadow.camera.top=15;sun.shadow.camera.bottom=-15;sun.shadow.normalBias=.035;sun.shadow.bias=-.0002;scene.add(sun);scene.add(sun.target);
 const fill=new THREE.DirectionalLight('#c9dfef',.7);fill.position.set(5,4,-5);scene.add(fill);
 function resize(){const r=canvas.getBoundingClientRect(),w=Math.max(1,r.width),h=Math.max(1,r.height);renderer.setSize(w,h,false);if(ortho){camera.left=-orthoSpan;camera.right=orthoSpan;camera.top=orthoSpan*h/w;camera.bottom=-orthoSpan*h/w;}else camera.aspect=w/h;camera.updateProjectionMatrix();}
 const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(resize);observer?.observe(canvas);window.addEventListener('resize',resize);resize();
 function dispose(){observer?.disconnect();window.removeEventListener('resize',resize);const gs=new Set(),ms=new Set(),ts=new Set();scene.traverse(o=>{if(o.geometry)gs.add(o.geometry);for(const m of(Array.isArray(o.material)?o.material:[o.material]))if(m){ms.add(m);for(const k of ['map','normalMap','roughnessMap'])if(m[k])ts.add(m[k]);}});gs.forEach(g=>g.dispose());ms.forEach(m=>m.dispose());ts.forEach(t=>t.dispose());renderer.dispose();}
 return {renderer,scene,camera,sun,dispose};
}
function makeTreat(parent,x,y,z){const m=mat('#c88d43'),g=new THREE.Group();g.position.set(x,y,z);parent.add(g);ball(g,m,0,0,0,.16,.10,.08);const tail=mesh(new THREE.ConeGeometry(.12,.17,3),m,V(.17,0,0),V(1,1,.65),g);tail.rotation.z=-Math.PI/2;return g;}
function roundedBox(parent,m,x,y,z,w,h,d,r=.12){r=Math.min(r,w*.25,h*.45,d*.25);const g=new THREE.BoxGeometry(w,h,d,4,3,4),a=g.attributes.position;for(let i=0;i<a.count;i++){const p=V(a.getX(i),a.getY(i),a.getZ(i)),c=V(clamp(p.x,-w/2+r,w/2-r),clamp(p.y,-h/2+r,h/2-r),clamp(p.z,-d/2+r,d/2-r)),n=p.clone().sub(c).normalize();p.copy(c).addScaledVector(n,r);a.setXYZ(i,p.x,p.y,p.z);}g.computeVertexNormals();return mesh(g,m,V(x,y,z),V(1,1,1),parent);}
function fabricTexture(){const c=document.createElement('canvas');c.width=c.height=128;const ctx=c.getContext('2d');ctx.fillStyle='#e3e1d6';ctx.fillRect(0,0,128,128);for(let y=0;y<128;y+=3){ctx.strokeStyle=y%2?'#d0cec433':'#faf9ef44';ctx.lineWidth=.5;ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(128,y);ctx.stroke();}for(let x=0;x<128;x+=3){ctx.strokeStyle='#ffffff22';ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,128);ctx.stroke();}const t=new THREE.CanvasTexture(c);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(3,3);t.colorSpace=THREE.SRGBColorSpace;return t;}
function makeBurst(scene,color='#e8c97e',count=14){const objects=Array.from({length:count},()=>{const o=ball(scene,new THREE.MeshBasicMaterial({color,transparent:true,opacity:0}),0,0,0,.035);o.visible=false;return {o,v:V(),life:0};});let cursor=0;return{emit(at,amount=8){for(let i=0;i<amount;i++){const p=objects[cursor++%objects.length],a=i/amount*Math.PI*2;p.o.position.copy(at);p.v.set(Math.cos(a)*.7,.65+Math.sin(a*.7)*.4,Math.sin(a)*.6);p.life=.5;p.o.visible=true;}},step(dt){for(const p of objects)if(p.life>0){p.life-=dt;p.o.position.addScaledVector(p.v,dt);p.v.y-=dt*1.8;p.o.material.opacity=Math.max(0,p.life*1.6);p.o.visible=p.life>0;}}};}

function photoTexture(path,onReady){const t=new THREE.TextureLoader().load(path,()=>onReady?.(),undefined,()=>console.error('Pet image could not be loaded'));t.colorSpace=THREE.SRGBColorSpace;t.minFilter=THREE.LinearFilter;t.magFilter=THREE.LinearFilter;t.generateMipmaps=false;return t;}
function makePhotoCat(canvas,path,{rear=false,slidePath=null}={}){
 const root=new THREE.Group();let loaded=0;
 const markReady=()=>{loaded++;canvas.dataset.petReady=String(loaded===(slidePath?2:1));};
 const texture=photoTexture(path,markReady);texture.repeat.set(.5,.5);texture.offset.set(0,.5);
 const material=new THREE.SpriteMaterial({map:texture,transparent:true,alphaTest:.06,depthWrite:false,toneMapped:false});const sprite=new THREE.Sprite(material);sprite.center.set(.5,.09);sprite.scale.set(2,2,1);root.add(sprite);let frame=-1;
 let slideTexture,slideSprite,slideMaterial,slideFrame=-1,slideBlend=0,slideScale=1.8;
 if(slidePath){
  slideTexture=photoTexture(slidePath,markReady);slideTexture.repeat.set(.5,.5);
  slideMaterial=new THREE.SpriteMaterial({map:slideTexture,transparent:true,alphaTest:.06,depthWrite:false,toneMapped:false,opacity:0});
  slideSprite=new THREE.Sprite(slideMaterial);slideSprite.visible=false;root.add(slideSprite);
 }
 if(rear)canvas.dataset.petView='straight-rear';
 return{root,animate(t,moving,jumping,slideTime=null,dt=.016){
  const sliding=slideSprite&&slideTime!==null;
  const f=jumping?3:moving?(Math.floor(t*6)%2?1:2):0;
  if(f!==frame){frame=f;texture.offset.set(f%2*.5,f<2?.5:0);if(rear)sprite.center.set([316,297.5,319.5,305.5][f]/627,29/627);}
  const bob=moving?Math.abs(Math.sin(t*11))*.06:Math.sin(t*2)*.016;
  sprite.position.y=bob;sprite.scale.set(jumping?2.05:2,moving?2-Math.sin(t*11)*.04:2,1);
  if(slideSprite){
   slideBlend=clamp(slideBlend+(sliding?1:-1)*dt/(sliding?.055:.095),0,1);
   const pose=sliding?(slideTime<.09?0:1+Math.floor((slideTime-.09)*7)%2):3;
   if(pose!==slideFrame){slideFrame=pose;slideTexture.offset.set(pose%2*.5,pose<2?.5:0);slideSprite.center.set([315.5,313.5,316.5,314.5][pose]/627,1-[617,612,589,609][pose]/627);}
   const wantedScale=pose===0||pose===3?1.8:1.65;
   slideScale=mix(slideScale,wantedScale,1-Math.exp(-dt*24));
   slideSprite.scale.set(slideScale,slideScale,1);
   slideSprite.position.y=.015+Math.sin(t*22)*.009*slideBlend;
   slideMaterial.opacity=slideBlend;slideSprite.visible=slideBlend>0;
   material.opacity=1-slideBlend;sprite.visible=slideBlend<1;
   canvas.dataset.petPose=sliding?(pose===0?'slide-enter':'slide'):slideBlend>0?'slide-recover':jumping?'jump':moving?'run':'idle';
   canvas.dataset.slideBlend=slideBlend.toFixed(2);canvas.dataset.slideFrame=String(slideFrame);
  }
 },dispose(){texture.dispose();material.dispose();slideTexture?.dispose();slideMaterial?.dispose();}};
}
function makePhotoDog(canvas,path,{width=.99,alignPaws=false}={}){
 const root=new THREE.Group();
 const texture=photoTexture(path,()=>{canvas.dataset.petReady='true';});
 const geometry=new THREE.PlaneGeometry(1,1,14,36);
 const original=geometry.attributes.position.array.slice();
 const material=new THREE.MeshBasicMaterial({map:texture,transparent:true,alphaTest:.06,depthWrite:false,side:THREE.DoubleSide,toneMapped:false});
 const picture=new THREE.Mesh(geometry,material);root.add(picture);
 return {
  root,
  setOpacity(value){material.opacity=value;root.visible=value>.001;},
  pose(base,tip,time){
   const direction=tip.clone().sub(base),length=Math.max(.8,direction.length());
   direction.normalize();root.position.copy(base);
   root.quaternion.setFromUnitVectors(V(0,1,0),direction);
   // Standing keeps the original straight photo. Paw alignment applies only as it tips.
   const sideways=Math.abs(direction.x);
   const pawOffset=alignPaws?.32*sideways*sideways:0;
   const pos=geometry.attributes.position;
   for(let i=0;i<pos.count;i++){
    const u=original[i*3],v=original[i*3+1]+.5;
    let y;
    if(v<.22)y=mix(-.04,.2,v/.22);
    else if(v<.72)y=mix(.2,length-.62,(v-.22)/.5);
    else y=mix(length-.62,length,(v-.72)/.28);
    const torso=Math.sin(clamp((v-.18)/.65,0,1)*Math.PI);
    const breadth=width*(1-torso*clamp((length-.9)*.08,0,.13));
    const x=(u-pawOffset*smooth(.22,.68,v))*breadth;
    const breath=Math.sin(v*Math.PI)*Math.sin(time*2)*.006;
    pos.setXYZ(i,x+breath,y,Math.sin(v*Math.PI)*.025);
   }
   pos.needsUpdate=true;geometry.computeBoundingSphere();
  },
  dispose(){texture.dispose();}
 };
}
function makeLandedDog(canvas,path){
 const root=new THREE.Group(),geometry=new THREE.PlaneGeometry(1,1,44,16);
 const original=geometry.attributes.position.array.slice();
 const material=new THREE.MeshBasicMaterial({transparent:true,alphaTest:.06,depthWrite:false,side:THREE.DoubleSide,toneMapped:false});
 const picture=new THREE.Mesh(geometry,material);root.add(picture);
 let ready=false;
 const texture=photoTexture(path,()=>{ready=true;canvas.dataset.landedPetReady='true';});material.map=texture;
 return{
  root,get ready(){return ready;},
  setOpacity(value){material.opacity=value;root.visible=value>.001;},
  pose(rear,front){
   const direction=front.clone().sub(rear),span=Math.max(.85,direction.length());
   root.position.copy(front);root.rotation.set(0,0,Math.atan2(direction.y,direction.x));
   const pos=geometry.attributes.position,width=1.9,height=.95;
   // The head and front legs are rigid. Only the torso extends and retracts.
   const rearJoin=-span+(.32-.225)*width,frontJoin=(.64-.745)*width;
   for(let i=0;i<pos.count;i++){
    const u=original[i*3]+.5,v=original[i*3+1]+.5;
    let x;
    if(u<.32)x=-span+(u-.225)*width;
    else if(u>.64)x=(u-.745)*width;
    else x=mix(rearJoin,frontJoin,(u-.32)/.32);
    pos.setXYZ(i,x,(v-.025)*height-.035,0);
   }
   pos.needsUpdate=true;geometry.computeBoundingSphere();
  },
  dispose(){texture.dispose();}
 };
}
function makePoseCat(canvas,paths,{crouchWidth=1}={}){
 const root=new THREE.Group(),sprites=[],textures=[];let ready=0;
 for(let i=0;i<3;i++){const material=new THREE.SpriteMaterial({transparent:true,alphaTest:.025,depthWrite:false,toneMapped:false,opacity:i===0?1:0});const sprite=new THREE.Sprite(material);sprite.center.set(.5,0);root.add(sprite);sprites.push(sprite);const texture=photoTexture(paths[i],()=>{try{const c=document.createElement('canvas');c.width=c.height=96;const cx=c.getContext('2d');cx.drawImage(texture.image,0,0,96,96);const pixels=cx.getImageData(0,0,96,96).data;let minX=96,minY=96,maxX=0,maxY=0;for(let y=0;y<96;y++)for(let x=0;x<96;x++)if(pixels[(y*96+x)*4+3]>90){minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);}if(maxX>minX){const tw=(maxX-minX+3)/96,th=(maxY-minY+3)/96;texture.repeat.set(tw,th);texture.offset.set(Math.max(0,(minX-1)/96),Math.max(0,1-(maxY+2)/96));sprite.userData.aspect=texture.image.width*tw/(texture.image.height*th);}c.width=c.height=1;}catch(_){}sprite.userData.aspect??=1;ready++;if(ready===3)canvas.dataset.petReady='true';});material.map=texture;textures.push(texture);}
 return{root,animate(time,pose=0,dt=.016){for(let i=0;i<sprites.length;i++){const s=sprites[i],height=[1.65,.85,1.03][i];s.material.opacity=mix(s.material.opacity,i===pose?1:0,1-Math.exp(-dt*24));s.visible=s.material.opacity>.01;s.scale.set(height*(s.userData.aspect||1)*(i===1?crouchWidth:1),height,1);s.position.y=pose===0?Math.sin(time*2)*.009:0;}canvas.dataset.crouchWidthScale=String(crouchWidth);},dispose(){textures.forEach(t=>t.dispose());}};
}

const DEFAULTS={GUIDE:'Swipe to dodge',REPLAY:'Run again',PET:'./assets/cat-rear-atlas.png',PET_SLIDE:'./assets/cat-slide-atlas.png',SPEED:9};
const DARK=false,LADDER=false,MULTITOUCH=false,HUD='run',DESCRIPTION='A realistic fluffy cat running through a three-lane cat playroom: dodge box stacks, jump small boxes and slide through low cat tunnels';
// A short low thud and filtered crunch, started together on the collision frame.
// Keep it separate from the melodic game-over cue used by the other prototypes.
function createRunnerImpact(){
 let bank=null,bankContext=null;const live=new Set();
 function prepare(){
  const c=audio.ctx;if(!c)return;
  if(bankContext===c&&bank)return;
  bankContext=c;bank=c.createBuffer(1,Math.ceil(c.sampleRate*.17),c.sampleRate);
  const samples=bank.getChannelData(0);let seed=7717;
  for(let i=0;i<samples.length;i++){seed=(seed*1664525+1013904223)>>>0;samples[i]=seed/2147483648-1;}
 }
 function play(kind){
  const c=audio.ctx;if(!c||c.state!=='running'||document.hidden)return false;
  try{
   prepare();audio.stop();
   const now=c.currentTime,master=c.createGain(),body=c.createOscillator(),bodyGain=c.createGain();
   const crunch=c.createBufferSource(),filter=c.createBiquadFilter(),crunchGain=c.createGain();
   master.gain.value=.8;master.connect(c.destination);
   body.type='triangle';body.frequency.setValueAtTime(kind==='stack'?145:125,now);body.frequency.exponentialRampToValueAtTime(52,now+.19);
   bodyGain.gain.setValueAtTime(0,now);bodyGain.gain.linearRampToValueAtTime(.24,now+.004);bodyGain.gain.exponentialRampToValueAtTime(.0001,now+.22);
   body.connect(bodyGain);bodyGain.connect(master);
   crunch.buffer=bank;filter.type='bandpass';filter.frequency.value=kind==='stack'?1050:720;filter.Q.value=.65;
   crunchGain.gain.setValueAtTime(0,now);crunchGain.gain.linearRampToValueAtTime(.20,now+.003);crunchGain.gain.exponentialRampToValueAtTime(.0001,now+.14);
   crunch.connect(filter);filter.connect(crunchGain);crunchGain.connect(master);
   let remaining=2;
   for(const [source,nodes] of [[body,[body,bodyGain]],[crunch,[crunch,filter,crunchGain]]]){
    live.add(source);audio.voices.add(source);
    source.onended=()=>{live.delete(source);audio.voices.delete(source);for(const node of nodes)node.disconnect();if(--remaining===0)master.disconnect();};
   }
   body.start(now);crunch.start(now);body.stop(now+.24);crunch.stop(now+.17);return true;
  }catch(error){console.warn('Obstacle impact could not start',error);return false;}
 }
 return{prepare,play,dispose(){for(const source of live){try{source.stop();}catch(_){}}live.clear();bank=null;bankContext=null;}};
}
function createFishCookiePool(scene,count){
 // One continuous fish silhouette: rounded head, dorsal/belly fins and a forked tail.
 const shape=new THREE.Shape();shape.moveTo(.53,.015);
 shape.quadraticCurveTo(.47,.19,.24,.235);shape.lineTo(.09,.24);shape.lineTo(-.02,.37);
 shape.quadraticCurveTo(-.09,.355,-.12,.245);shape.quadraticCurveTo(-.23,.21,-.31,.10);
 shape.lineTo(-.62,.255);shape.lineTo(-.52,0);shape.lineTo(-.62,-.255);shape.lineTo(-.30,-.095);
 shape.quadraticCurveTo(-.17,-.225,-.025,-.23);shape.lineTo(.015,-.33);
 shape.quadraticCurveTo(.075,-.33,.115,-.23);shape.quadraticCurveTo(.43,-.20,.53,-.025);
 shape.quadraticCurveTo(.545,-.005,.53,.015);shape.closePath();
 const body=new THREE.ExtrudeGeometry(shape,{depth:.14,bevelEnabled:true,bevelThickness:.025,bevelSize:.025,bevelSegments:2,steps:1,curveSegments:12});body.translate(0,0,-.07);
 const grooves=[];
 function groove(points,radius=.012){
  const curve=new THREE.CatmullRomCurve3(points.map(([x,y])=>new THREE.Vector3(x,y,.108)));
  grooves.push(new THREE.TubeGeometry(curve,Math.max(6,points.length*4),radius,5,false));
 }
 groove([[.18,.155],[.105,0],[.18,-.16]],.016); // Gill behind the eye.
 groove([[.485,-.025],[.445,-.05],[.40,-.035]],.013); // Small mouth.
 groove([[-.34,.055],[-.54,.18]]);groove([[-.34,-.055],[-.54,-.18]]);
 groove([[-.065,.255],[-.02,.315]]);groove([[.025,-.235],[.025,-.285]]);
 for(const [x,y] of [[-.04,.075],[-.16,0],[-.04,-.075]])groove([[x+.032,y+.04],[x-.01,y+.022],[x-.02,y],[x-.01,y-.022],[x+.032,y-.04]],.011);
 for(const [x,y] of [[-.20,.14],[-.21,-.12],[.25,-.14],[.32,.17]])grooves.push(new THREE.SphereGeometry(.014,7,5).scale(1,1,.35).translate(x,y,.113));
 // Merge the stamped details once, so all collectibles share the same geometry.
 const flat=grooves.map(g=>g.index?g.toNonIndexed():g),length=flat.reduce((n,g)=>n+g.attributes.position.array.length,0);
 const positions=new Float32Array(length),normals=new Float32Array(length);let offset=0;
 for(const g of flat){positions.set(g.attributes.position.array,offset);normals.set(g.attributes.normal.array,offset);offset+=g.attributes.position.array.length;}
 const engraving=new THREE.BufferGeometry();engraving.setAttribute('position',new THREE.BufferAttribute(positions,3));engraving.setAttribute('normal',new THREE.BufferAttribute(normals,3));
 for(const g of new Set([...grooves,...flat]))g.dispose();
 const eye=new THREE.SphereGeometry(1,12,8).scale(.06,.06,.018).translate(.315,.065,.119);
 const glint=new THREE.SphereGeometry(1,8,6).scale(.017,.017,.006).translate(.331,.083,.138);
 const layers=[
  new THREE.InstancedMesh(body,[mat('#e8ad4b',{roughness:.85}),mat('#b9752e',{roughness:.9})],count),
  new THREE.InstancedMesh(engraving,mat('#995b25',{roughness:1}),count),
  new THREE.InstancedMesh(eye,mat('#49301e',{roughness:.9}),count),
  new THREE.InstancedMesh(glint,mat('#fff0c4',{roughness:.85}),count)
 ];
 for(const layer of layers){layer.frustumCulled=false;scene.add(layer);}
 return{setAt(i,matrix){for(const layer of layers)layer.setMatrixAt(i,matrix);},flush(){for(const layer of layers)layer.instanceMatrix.needsUpdate=true;}};
}
function createFishPickupFX(scene){
 const root=new THREE.Group();scene.add(root);let cursor=0,labelCursor=0,bursts=0;
 function texture(draw,w=64,h=64){const image=document.createElement('canvas');image.width=w;image.height=h;draw(image.getContext('2d'),w,h);const map=new THREE.CanvasTexture(image);map.colorSpace=THREE.SRGBColorSpace;map.minFilter=THREE.LinearFilter;map.generateMipmaps=false;return map;}
 const sparkMap=texture((c,w,h)=>{c.translate(w/2,h/2);c.beginPath();for(let i=0;i<8;i++){const a=i*Math.PI/4-Math.PI/2,r=i%2?5:26;const x=Math.cos(a)*r,y=Math.sin(a)*r;if(i)c.lineTo(x,y);else c.moveTo(x,y);}c.closePath();c.fillStyle='#ffe29b';c.fill();c.lineWidth=2;c.strokeStyle='#fff8da';c.stroke();c.beginPath();c.arc(0,0,3.3,0,Math.PI*2);c.fillStyle='#fff9e3';c.fill();});
 const labelMap=texture((c,w,h)=>{c.textAlign='center';c.textBaseline='middle';c.font='800 56px sans-serif';c.lineJoin='round';c.lineWidth=8;c.strokeStyle='#865421';c.strokeText('+1',w/2,h/2+2);c.fillStyle='#fff3c4';c.fillText('+1',w/2,h/2+2);},128,80);
 function sprite(map){const o=new THREE.Sprite(new THREE.SpriteMaterial({map,transparent:true,opacity:0,depthTest:false,depthWrite:false,toneMapped:false}));o.visible=false;o.renderOrder=12;root.add(o);return o;}
 const haloMap=texture((c,w,h)=>{c.translate(w/2,h/2);c.strokeStyle='#fff2c5';c.lineWidth=3;c.beginPath();c.arc(0,0,23,0,Math.PI*2);c.stroke();});
 const halos=Array.from({length:4},()=>({o:sprite(haloMap),life:0,duration:.30}));
 const sparks=Array.from({length:24},()=>({o:sprite(sparkMap),life:0,duration:.52,v:V(),size:0,spin:0}));
 const labels=Array.from({length:4},()=>({o:sprite(labelMap),life:0,duration:.72,x:0,y:0,z:0}));
 function emit(x,y,z){
  bursts++;
  const halo=halos[(bursts-1)%halos.length];halo.life=halo.duration;halo.o.position.set(x,y,z+.14);halo.o.visible=true;halo.o.material.opacity=.8;halo.o.scale.setScalar(.28);
  for(let i=0;i<10;i++){const p=sparks[cursor++%sparks.length],a=i/10*Math.PI*2+bursts*.37,r=.75+(i%3)*.23;p.o.position.set(x,y,z+.12);p.v.set(Math.cos(a)*r,.9+Math.sin(a)*r,.08+(i%2)*.10);p.life=p.duration;p.size=i%3===0?.31:.21;p.spin=(i%2?1:-1)*1.5;p.o.material.color.set(i%3===0?'#fff8df':'#ffc859');p.o.material.rotation=a;p.o.material.opacity=1;p.o.scale.setScalar(p.size*.65);p.o.visible=true;}
  const p=labels[labelCursor++%labels.length];p.x=x;p.y=y+.34;p.z=z+.20;p.life=p.duration;p.o.position.set(p.x,p.y,p.z);p.o.scale.set(.62,.3875,1);p.o.material.opacity=1;p.o.visible=true;
 }
 function step(dt){
  for(const p of halos)if(p.life>0){p.life=Math.max(0,p.life-dt);const u=1-p.life/p.duration;p.o.scale.setScalar(.28+u*.75);p.o.material.opacity=(1-u)*.8;p.o.visible=p.life>0;}
  for(const p of sparks)if(p.life>0){p.life=Math.max(0,p.life-dt);const age=1-p.life/p.duration;p.o.position.addScaledVector(p.v,dt);p.v.y-=dt*1.9;p.o.material.rotation+=p.spin*dt;p.o.material.opacity=Math.min(1,p.life/.18);p.o.scale.setScalar(p.size*(.65+Math.sin(age*Math.PI)*.42));p.o.visible=p.life>0;}
  for(const p of labels)if(p.life>0){p.life=Math.max(0,p.life-dt);const age=1-p.life/p.duration,pop=1+.16*Math.sin(Math.min(1,age/.25)*Math.PI);p.o.position.set(p.x,p.y+age*.72,p.z);p.o.scale.set(.74*pop,.4625*pop,1);p.o.material.opacity=Math.min(1,p.life/.22);p.o.visible=p.life>0;}
 }
 function reset(){cursor=labelCursor=bursts=0;for(const p of [...sparks,...labels,...halos]){p.life=0;p.o.visible=false;p.o.material.opacity=0;}}
 return{emit,step,reset,get bursts(){return bursts;},get active(){return labels.reduce((n,p)=>n+(p.life>0?1:0),0);},dispose(){reset();scene.remove(root);for(const p of [...sparks,...labels,...halos])p.o.material.dispose();sparkMap.dispose();labelMap.dispose();haloMap.dispose();}};
}
// Solid tops use the same dimensions as the visible cardboard models.
const RUNNER_SOLIDS={box:{w:1.72,h:.72,top:.744,d:.64},stack:{w:1.75,h:2.72,top:2.744,d:1.95}};
function advanceLaneRunnerBody(s,rows,lanes,dt){
 const previousY=s.y,wasGrounded=s.grounded;
 s.vy-=20*dt;s.y+=s.vy*dt;s.grounded=false;
 let support=0,platform=false;
 for(const row of rows)for(let i=0;i<lanes.length;i++){
  const solid=RUNNER_SOLIDS[row.models[i].type];if(!solid)continue;
  const overlaps=Math.abs(s.x-lanes[i])<solid.w/2+.25&&Math.abs(s.travel-row.distance-s.z)<solid.d/2+.18;
  if(overlaps&&s.vy<=0&&previousY>=solid.top-.025&&s.y<=solid.top&&solid.top>support){support=solid.top;platform=true;}
 }
 if(s.y<=support&&s.vy<=0){s.y=support;s.vy=0;s.grounded=true;}
 let hit='';
 for(const row of rows)for(let i=0;i<lanes.length;i++){
  const type=row.models[i].type;if(type==='none')continue;
  const solid=RUNNER_SOLIDS[type],dx=Math.abs(s.x-lanes[i]),dz=Math.abs(s.travel-row.distance-s.z);
  if(solid){
   if(dx<solid.w/2+.25&&dz<solid.d/2+.18&&s.y<solid.top-.025){hit=type;break;}
  }else if(type==='tunnel'&&dx<1.12&&dz<.50){
   if(s.y<1.825&&(s.y+(s.slide>0?.58:1.5)>1.16||dx>.34)){hit=type;break;}
  }
 }
 return{hit,landed:s.grounded&&!wasGrounded,platform:s.grounded&&platform};
}
function createEngine(canvas,cfg,active,setUi){
 const viewport=watchCanvas(canvas),view=sceneBase(canvas,{bg:'#f2ead9'}),{scene,camera,renderer,sun}=view;
 scene.fog=new THREE.Fog('#f2ead9',36,100);
 const lanes=[-2.15,0,2.15],wood=mat('#c79a68'),seam=mat('#ac8054'),wall=mat('#f2dfbf'),cream=mat('#fff0d6');
 const teal=mat('#529f9a'),peach=mat('#dc9979'),ink=mat('#79532f'),glass=mat('#a7d9e6',{emissive:'#9bcfdf',emissiveIntensity:.12}),gold=mat('#edc369');
 const rugs=[mat('#87bdb0'),mat('#edce86'),mat('#d8a98c')],cardboard=mat('#c6985d',{roughness:.94}),boxEdge=mat('#a97840'),tape=mat('#e2bc79'),rope=mat('#d2b793');
 function roomTexture(color,cloth=false){const tile=document.createElement('canvas');tile.width=tile.height=128;const c=tile.getContext('2d');c.fillStyle=color;c.fillRect(0,0,128,128);for(let i=0;i<64;i++){c.strokeStyle=i%2?'#fff2':'#58391b18';c.lineWidth=cloth?.6:.5;c.beginPath();c.moveTo(cloth?i*2:0,cloth?0:i*2);c.lineTo(cloth?i*2:128,cloth?128:i*2+Math.sin(i)*2);c.stroke();}const map=new THREE.CanvasTexture(tile);map.colorSpace=THREE.SRGBColorSpace;map.wrapS=map.wrapT=THREE.RepeatWrapping;map.repeat.set(cloth?2:1,cloth?8:3);return map;}
 wood.map=roomTexture('#c79a68');for(let i=0;i<rugs.length;i++){rugs[i].map=roomTexture(['#87bdb0','#edce86','#d8a98c'][i],true);rugs[i].color.set('#ffffff');}wood.color.set('#ffffff');
 const ceiling=mat('#fff4de',{emissive:'#fff0d5',emissiveIntensity:.45,roughness:.95});
 const pawGeo=new THREE.CircleGeometry(1,16),chunks=[];
 function paw(parent,x,y,z,size,material=ink,floor=false){
  const g=new THREE.Group();g.position.set(x,y,z);if(floor)g.rotation.x=-Math.PI/2;g.scale.setScalar(size);parent.add(g);
  const pads=[[0,-.02,.125,.105],[-.145,.135,.052,.065],[-.055,.205,.053,.067],[.065,.205,.053,.067],[.15,.125,.052,.065]];
  for(const [px,py,sx,sy] of pads)mesh(pawGeo,material,V(px,py,0),V(sx,sy,1),g);
  return g;
 }
 function cardboardBox(parent,x,bottom,z,w,h,d,{label=true,open=false}={}){
  const g=new THREE.Group();g.position.set(x,bottom,z);parent.add(g);
  if(open){
   box(g,cardboard,0,.035,0,w,.07,d);box(g,cardboard,0,h/2,d/2-.035,w,h,.07);box(g,cardboard,0,h/2,-d/2+.035,w,h,.07);
   for(const side of[-1,1])box(g,cardboard,side*(w/2-.035),h/2,0,.07,h,d);
   for(const side of[-1,1]){const flap=new THREE.Group();flap.position.set(0,h,side*d/2);flap.rotation.x=side*.8;g.add(flap);box(flap,cardboard,0,.16,0,w,.32,.055);}
  }else{
   roundedBox(g,cardboard,0,h/2,0,w,h,d,.045);
   box(g,tape,0,h+.012,0,.21,.024,d-.04);box(g,tape,0,h/2,d/2+.012,.21,h,.024);
   box(g,boxEdge,0,h+.01,0,w-.05,.018,.025);
  }
  box(g,boxEdge,0,.055,d/2+.013,w-.025,.055,.026);
  if(label){
   const labelX=-w*.245,labelY=h*.54;
   roundedBox(g,cream,labelX,labelY,d/2+.034,w*.36,Math.min(.50,h*.66),.026,.025);
   paw(g,labelX,labelY-.045,d/2+.052,Math.min(1.05,h*.95));
  }
  return g;
 }
 function yarn(parent,x,y,z,color){
  const m=mat(color),g=new THREE.Group();g.position.set(x,y,z);parent.add(g);ball(g,m,0,0,0,.29);
  const winding=new THREE.MeshStandardMaterial({color:'#fff3df',roughness:.92});
  for(let i=0;i<3;i++){const ring=mesh(new THREE.TorusGeometry(.285,.012,5,20),winding,V(),V(1,1,1),g);ring.rotation.set(i*.65,.4+i*.7,.35);}
 }
 function catTree(parent,x,z){
  const g=new THREE.Group();g.position.set(x,0,z);parent.add(g);
  roundedBox(g,teal,0,.09,0,1.05,.18,1.1,.08);
  mesh(new THREE.CylinderGeometry(.15,.17,1.85,12),rope,V(0,1.03,0),V(1,1,1),g);
  // A few broad rope bands remain readable at the small mobile scale.
  for(let i=0;i<6;i++)mesh(new THREE.TorusGeometry(.161,.018,5,12),tape,V(0,.4+i*.25,0),V(1,1,1),g).rotation.x=Math.PI/2;
  roundedBox(g,peach,0,2.04,0,1.2,.18,1.05,.09);
  box(g,tape,.42,1.72,-.25,.018,.45,.018);ball(g,gold,.42,1.46,-.25,.09);
 }
 const floorPaw=new THREE.MeshBasicMaterial({color:'#fcf0d1',transparent:true,opacity:.36,depthWrite:false});
 for(let i=0;i<8;i++){
  const g=new THREE.Group();scene.add(g);chunks.push(g);
  box(g,wood,0,-.22,-9,11,.4,18);
  for(const x of[-4.4,-3.3,-2.2,-1.1,0,1.1,2.2,3.3,4.4])box(g,seam,x,-.012,-9,.018,.016,18);
  for(let lane=0;lane<3;lane++){
   roundedBox(g,rugs[lane],lanes[lane],-.002,-9,2.05,.035,18,.012);
   paw(g,lanes[lane]+.52,.02,-7.5,1.05,floorPaw,true);paw(g,lanes[lane]-.48,.02,-14,1.05,floorPaw,true);
  }
  for(const side of[-1,1]){
   box(g,wall,side*5.35,3.2,-9,.25,6.4,18);box(g,teal,side*5.19,.78,-9,.07,1.56,18);box(g,cream,side*5.12,.12,-9,.12,.24,18);
   for(const wz of[-4.5,-13]){
    box(g,glass,side*5.195,3.45,wz,.025,1.95,2.7);
    for(const yy of[2.44,3.45,4.46])box(g,cream,side*5.16,yy,wz,.08,.075,2.88);
    for(const zz of[-1.4,0,1.4])box(g,cream,side*5.16,3.45,wz+zz,.08,2.08,.075);
   }
  }
  box(g,ceiling,0,6.45,-9,10.8,.18,18);
 }
 function obstacleModels(parent,x){
  const group=new THREE.Group();group.position.x=x;parent.add(group);
  const stack=new THREE.Group(),lowBox=new THREE.Group(),tunnel=new THREE.Group();group.add(stack,lowBox,tunnel);
  cardboardBox(stack,0,0,0,1.75,1.42,1.95);
  const upper=cardboardBox(stack,.06,1.42,-.04,1.55,1.30,1.72);upper.rotation.y=-.035;
  cardboardBox(lowBox,0,0,0,RUNNER_SOLIDS.box.w,RUNNER_SOLIDS.box.h,RUNNER_SOLIDS.box.d);
  const arch=new THREE.Shape();arch.moveTo(-.90,0);arch.lineTo(-.90,1.20);
  arch.quadraticCurveTo(-.90,1.80,0,1.80);arch.quadraticCurveTo(.90,1.80,.90,1.20);arch.lineTo(.90,0);
  arch.lineTo(.73,0);arch.lineTo(.73,.86);arch.quadraticCurveTo(.73,1.18,0,1.18);
  arch.quadraticCurveTo(-.73,1.18,-.73,.86);arch.lineTo(-.73,0);arch.closePath();
  const tunnelGeo=new THREE.ExtrudeGeometry(arch,{depth:.64,bevelEnabled:true,bevelThickness:.025,bevelSize:.025,bevelSegments:2,steps:1,curveSegments:12});tunnelGeo.translate(0,0,-.32);
  mesh(tunnelGeo,teal,V(),V(1,1,1),tunnel);paw(tunnel,0,1.43,.35,.85,cream);
  for(const side of[-1,1])box(tunnel,tape,side*.81,.12,0,.20,.24,.75);
  return {group,stack,lowBox,tunnel,type:'none'};
 }
 const patterns=[['stack','none','none'],['none','none','stack'],['none','box','none'],['tunnel','none','none'],['stack','none','tunnel'],['none','stack','box'],['tunnel','box','none'],['box','none','stack'],['none','tunnel','stack']];
 const rows=Array.from({length:9},()=>{const group=new THREE.Group();scene.add(group);return{group,models:lanes.map(x=>obstacleModels(group,x)),distance:0,index:0,z:0};});
 function assignRow(row,index){row.index=index;row.distance=26+index*16;const pattern=patterns[index%patterns.length];row.models.forEach((m,i)=>{m.type=pattern[i];m.stack.visible=m.type==='stack';m.lowBox.visible=m.type==='box';m.tunnel.visible=m.type==='tunnel';});}
 const cookieSpacing=8.5,coins=Array.from({length:16},()=>({distance:0,lane:1,collected:false}));
 const cookies=createFishCookiePool(scene,coins.length),stamp=new THREE.Object3D();
 function coinRoute(distance){const index=Math.max(0,Math.floor((distance-20)/16)),pattern=patterns[index%patterns.length];return pattern[1]==='none'?1:pattern.findIndex(t=>t==='none');}
 function assignCoin(coin,distance){coin.distance=distance;coin.lane=coinRoute(distance);coin.collected=false;}
 const impact=createRunnerImpact();
 const cat=makePhotoCat(canvas,cfg.PET,{rear:true,slidePath:cfg.PET_SLIDE});scene.add(cat.root);const pickups=createFishPickupFX(scene);
 const shadow=mesh(new THREE.CircleGeometry(.44,32),new THREE.MeshBasicMaterial({color:'#334c4c',transparent:true,opacity:.12,depthWrite:false}),V(0,.025,0),V(1,1,1),scene);shadow.rotation.x=-Math.PI/2;
 let s,pt=null,raf,last=0,clock=0,lastUi=0;
 function sync(){setUi({...s});Object.assign(canvas.dataset,{phase:s.phase,score:String(s.score),distance:String(s.distance),jumps:String(s.jumps),slides:String(s.slides),lane:String(s.lane),ready:'true',runner:'three-lane',theme:'cat-playroom',speed:s.speed.toFixed(2),controls:'swipe',impactCount:String(s.impactCount),impactSound:s.impactSound,fishBursts:String(pickups.bursts),activePickups:String(pickups.active)});}
 function reset(){s={phase:'ready',contextHint:'',hintTime:0,hintJump:false,hintSlide:false,impactCount:0,impactSound:'idle',lane:1,x:0,y:0,z:0,vy:0,grounded:true,slide:0,score:0,distance:0,travel:0,jumps:0,slides:0,speed:Number(cfg.SPEED),landing:0,buffer:0};pt=null;pickups.reset();rows.forEach((r,i)=>assignRow(r,i));coins.forEach((c,i)=>assignCoin(c,6+i*cookieSpacing));sync();}
 function start(){if(s.phase==='ready'){s.phase='running';audio.unlock();impact.prepare();sync();}}
 function changeLane(delta){if(['over','win'].includes(s.phase))return;start();s.lane=clamp(s.lane+delta,0,2);sync();}
 function jump(){if(s.phase==='over')return;start();s.buffer=.14;if(s.grounded){s.slide=0;s.vy=8.5;s.grounded=false;s.buffer=0;s.jumps++;audio.play('hop');sync();}}
 function slide(){if(s.phase==='over')return;start();s.slide=.85;s.slides++;if(!s.grounded)s.vy=-11;audio.play('release');sync();}
 function down(p){if(s.phase==='over')return;start();const r=canvas.getBoundingClientRect();pt={id:p.id,x:p.x,y:p.y,w:r.width,h:r.height,moved:false};}
 function move(p){if(!pt||pt.id!==p.id||pt.moved)return;const dx=(p.x-pt.x)*pt.w,dy=(p.y-pt.y)*pt.h;if(Math.max(Math.abs(dx),Math.abs(dy))<22)return;pt.moved=true;if(Math.abs(dx)>Math.abs(dy))changeLane(dx>0?1:-1);else if(dy<0)jump();else slide();}
 function up(p){if(!pt||pt.id!==p.id)return;pt=null;}
 function cancel(){pt=null;}
 function key(code,on){if(!on)return;if(['ArrowLeft','KeyA'].includes(code))changeLane(-1);if(['ArrowRight','KeyD'].includes(code))changeLane(1);if(['ArrowUp','KeyW','Space'].includes(code))jump();if(['ArrowDown','KeyS'].includes(code))slide();}
 function step(dt){
  if(s.phase!=='running')return;
  s.hintTime=Math.max(0,s.hintTime-dt);if(s.hintTime===0)s.contextHint='';
  const approaching=rows.find(row=>row.distance-s.travel>8&&row.distance-s.travel<19&&['box','tunnel'].includes(row.models[s.lane].type));if(approaching){const action=approaching.models[s.lane].type==='box'?'Jump':'Slide';if(!s['hint'+action]){s['hint'+action]=true;s.contextHint=action==='Jump'?'Swipe up to jump':'Swipe down to slide';s.hintTime=1.3;}}
  s.speed=Math.min(22,Number(cfg.SPEED)+s.travel*.03);s.travel+=s.speed*dt;s.distance=Math.floor(s.travel);
  s.x=mix(s.x,lanes[s.lane],1-Math.exp(-dt*22));s.slide=Math.max(0,s.slide-dt);s.landing=Math.max(0,s.landing-dt);s.buffer=Math.max(0,s.buffer-dt);
  s.z=mix(s.z,s.slide>0?-.55:0,1-Math.exp(-dt*20));
  const motion=advanceLaneRunnerBody(s,rows,lanes,dt);
  if(motion.hit){s.phase='over';s.impactCount++;s.impactSound=impact.play(motion.hit)?'played':'unavailable';sync();return;}
  if(motion.landed){s.landing=.12;audio.play('land');if(s.buffer>0)jump();}
  for(const row of rows){
   const z=s.travel-row.distance;
   if(z>7){assignRow(row,row.index+rows.length);continue;}
  }
  for(const c of coins){const z=s.travel-c.distance;if(z>5){assignCoin(c,c.distance+coins.length*cookieSpacing);continue;}if(!c.collected&&Math.abs(z-s.z)<.6&&Math.abs(s.x-lanes[c.lane])<.7&&s.y<1.3){c.collected=true;s.score++;pickups.emit(lanes[c.lane],.65+Math.sin(clock*3+c.distance)*.06,z);audio.play('treat',s.score);}}
 }
 function drawWorld(){
  const travel=s.travel;
  // Tiles span local z=-18..0. Keep a full tile beyond the camera before recycling
  // so the foreground floor and the ceiling's sunlight occlusion stay continuous.
  chunks.forEach((g,i)=>{let z=18-i*18+travel%144;while(z>36)z-=144;g.position.z=z;g.visible=z>-115;});
  rows.forEach(row=>{row.z=travel-row.distance;row.group.position.z=row.z;row.group.visible=row.z<7&&row.z>-95;});
  coins.forEach((c,i)=>{
   const z=travel-c.distance,visible=!c.collected&&z<5&&z>-90,scale=visible?1:0;
   stamp.position.set(lanes[c.lane],.65+Math.sin(clock*3+c.distance)*.06,z);
   // A gentle rock keeps the detailed fish face visible instead of spinning edge-on.
   stamp.rotation.set(-.10,Math.sin(clock*1.5+c.distance*.15)*.20,Math.sin(clock*1.8+c.distance*.2)*.06);
   stamp.scale.setScalar(scale);stamp.updateMatrix();cookies.setAt(i,stamp.matrix);
  });cookies.flush();
 }
 function loop(now){
  raf=requestAnimationFrame(loop);if(document.hidden||!viewport.visible){last=0;return;}
  const dt=Math.min(.04,(now-(last||now-16))/1000);last=now;clock+=dt;
  if(active.current)for(let left=dt;left>0;left-=1/120)step(Math.min(left,1/120));
  drawWorld();pickups.step(dt);cat.root.position.set(s.x,s.y,s.z);cat.animate(clock,s.phase!=='over',!s.grounded,s.slide>0?.85-s.slide:null,dt);
  cat.root.scale.set(1,1-s.landing*.25,1);cat.root.rotation.z=clamp((lanes[s.lane]-s.x)*-.08,-.15,.15);
  shadow.position.set(s.x,.025,s.z);shadow.material.opacity=Math.max(.045,.115-s.y*.035);shadow.scale.set(1.16+s.y*.06,.72+s.y*.03,1);
  camera.position.set(0,3.65,7.2);camera.lookAt(0,-.05,-8.5);sun.position.set(-6,12,8);sun.target.position.set(0,0,-15);
  renderer.render(scene,camera);if(now-lastUi>100){lastUi=now;sync();}
 }
 reset();raf=requestAnimationFrame(loop);
 return{down,move,up,cancel,key,jump,slide,changeLane,reset,dispose(){cancelAnimationFrame(raf);viewport.dispose();impact.dispose();pickups.dispose();cat.dispose();view.dispose();}};
}

createRoot(document.getElementById('root')).render(<PrototypeApp/>);
