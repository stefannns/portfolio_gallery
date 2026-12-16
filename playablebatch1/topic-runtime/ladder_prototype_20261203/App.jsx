import * as THREE from 'three';
const KIND='ladder';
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

const DEFAULTS={GUIDE:'Hold to stretch · Release to drop',REPLAY:'Try again',PET:'./assets/dachshund.webp',PET_LANDED:'./assets/dachshund-landed-v1.webp',WALLPAPER:'./assets/ladder-wallpaper-v1.webp',PLATFORM_MATERIALS:'./assets/ladder-materials-v1.webp',STRETCH_SPEED:1.7};
const DARK=false,LADDER=true,MULTITOUCH=false,HUD='score',DESCRIPTION='A photographic dachshund stretches upward and tips across gaps between cushioned platforms';

function createEngine(canvas,cfg,active,setUi){
 const viewport=watchCanvas(canvas);
 const view=sceneBase(canvas,{bg:'#eee9df',ortho:true,orthoSpan:3.05});
 const {scene,camera,renderer,sun}=view;
 const restingLength=1.35,naturalSpan=1.02,halfPi=Math.PI/2;
 const ownedTextures=new Set();let materialsDisposed=false;
 const wood=mat('#bc956e'),woodEdge=mat('#d8bb96'),groove=mat('#ad8863');
 const cloth=fabricTexture();ownedTextures.add(cloth);
 const cushions=['#b1bea3','#dcc6a7','#a5bcbc'].map(color=>mat(color,{map:cloth}));
 const seamMaterial=mat('#f1e7d5');
 const wall=mat('#eee9df'),trim=mat('#ddd2bf');
 box(scene,wall,20,5,-3.5,140,26,.2);
 box(scene,trim,20,-2.6,-3.25,140,.12,.12);
 // One continuous, softly lit wall lets the real pet and platform gaps read.
 // The generated pattern tiles in world space instead of stretching with the room.
 const textureLoader=new THREE.TextureLoader();
 canvas.dataset.wallpaperReady='false';canvas.dataset.platformMaterialsReady='false';
 function loadRoomTexture(path,apply,flag){
  const texture=textureLoader.load(path,loaded=>{
   if(materialsDisposed){loaded.dispose();return;}
   loaded.colorSpace=THREE.SRGBColorSpace;loaded.minFilter=THREE.LinearFilter;loaded.magFilter=THREE.LinearFilter;loaded.generateMipmaps=false;loaded.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());apply(loaded);canvas.dataset[flag]='true';
  },undefined,()=>{if(!materialsDisposed)canvas.dataset[flag]='false';});ownedTextures.add(texture);return texture;
 }
 loadRoomTexture(cfg.WALLPAPER||DEFAULTS.WALLPAPER,texture=>{
  texture.wrapS=texture.wrapT=THREE.RepeatWrapping;texture.repeat.set(140/4.6,26/4.6);texture.needsUpdate=true;wall.map=texture;wall.color.set('#ffffff');wall.roughness=.96;wall.needsUpdate=true;
 },'wallpaperReady');
 loadRoomTexture(cfg.PLATFORM_MATERIALS||DEFAULTS.PLATFORM_MATERIALS,texture=>{
  const quadrant=(column,row)=>{
   const map=texture.clone(),insetX=4/texture.image.width,insetY=4/texture.image.height;
   // Insets plus linear sampling keep neighbouring colours out of rounded edges.
   map.wrapS=map.wrapT=THREE.ClampToEdgeWrapping;map.repeat.set(.5-insetX*2,.5-insetY*2);map.offset.set(column*.5+insetX,(1-row)*.5+insetY);map.needsUpdate=true;ownedTextures.add(map);return map;
  };
  const quilts=[quadrant(0,0),quadrant(1,0),quadrant(0,1)],oak=quadrant(1,1);
  cushions.forEach((material,i)=>{material.map=quilts[i];material.color.set('#ffffff');material.roughness=.94;material.needsUpdate=true;});
  for(const material of [wood,woodEdge]){material.map=oak;material.color.set('#ffffff');material.roughness=.79;material.needsUpdate=true;}
 },'platformMaterialsReady');
 function fitCushionUV(cushion,w,h,d){
  // Each BoxGeometry face has its own vertices. Sample only as much fabric as
  // that physical face spans: the front band is thin, not a flattened full quilt.
  const geometry=cushion.geometry,uv=geometry.attributes.uv,index=geometry.index;
  for(const group of geometry.groups){const face=group.materialIndex,spanU=face<2?d:w,spanV=face===2||face===3?d:h,seen=new Set();
   for(let j=group.start;j<group.start+group.count;j++){const i=index?index.getX(j):j;if(seen.has(i))continue;seen.add(i);uv.setXY(i,.5+(uv.getX(i)-.5)*Math.min(.96,spanU/1.6),.5+(uv.getY(i)-.5)*Math.min(.96,spanV/1.6));}
  }
  uv.needsUpdate=true;
 }
 function disposeRoomTextures(){
  materialsDisposed=true;const attached=new Set();scene.traverse(object=>{for(const material of(Array.isArray(object.material)?object.material:[object.material]))if(material)for(const key of ['map','normalMap','roughnessMap'])if(material[key])attached.add(material[key]);});
  // sceneBase disposes attached maps; the atlas master and replaced fallback
  // fabric are ours to release, including textures that never finished loading.
  for(const texture of ownedTextures)if(!attached.has(texture))texture.dispose();ownedTextures.clear();
 }
 const platforms=[];
 const gapPattern=[2,2.45,1.8,2.75,2.15,3,2.35,1.95];
 const widthPattern=[1.25,1.1,1.35,.95,1.2,1.05,1.3,1.1];
 function addPlatform(){
  const i=platforms.length,previous=platforms[i-1];
  const width=i===0?1.75:widthPattern[(i-1)%widthPattern.length];
  const left=i===0?-1.75:previous.right+gapPattern[(i-1)%gapPattern.length];
  const group=new THREE.Group();group.position.x=left+width/2;scene.add(group);
  box(group,wood,0,-4.3,0,width,8.1,1.2);
  box(group,woodEdge,0,-.36,.02,width+.05,.13,1.28);
  const cushion=roundedBox(group,cushions[i%3],0,-.13,.02,width+.04,.27,1.3,.09);fitCushionUV(cushion,width+.04,.27,1.3);
  box(group,seamMaterial,0,-.16,.685,width-.06,.018,.012);
  for(let j=1;j<4;j++)box(group,groove,-width/2+width*j/4,-4.3,.608,.012,7.8,.006);
  const p={left,right:left+width,width,group};platforms.push(p);return p;
 }
 for(let i=0;i<7;i++)addPlatform();
 const dog=makePhotoDog(canvas,cfg.PET,{width:1.3,alignPaws:true});scene.add(dog.root);
 const landedDog=makeLandedDog(canvas,cfg.PET_LANDED);scene.add(landedDog.root);
 const burst=makeBurst(scene,'#e5ba66',18);
 const gripRipple=mesh(new THREE.RingGeometry(.09,.12,32),new THREE.MeshBasicMaterial({color:'#8d9c73',transparent:true,opacity:0,depthWrite:false,side:THREE.DoubleSide}),V(0,.04,.74),V(1,1,1),scene);gripRipple.rotation.x=-Math.PI/2;let gripAge=1;
 let s,pointer=null,raf,last=0,clock=0,lastUi=0;
 let base=V(),tip=V(),retrieveFrom=null,travelFrom=0,flatBlend=0,demoFade=1,lockedCameraX=null;
 const anchor=()=>platforms[s.level].right-.08;
 function sync(){
  setUi({...s});
  Object.assign(canvas.dataset,{
   phase:s.phase,mode:s.mode,score:String(s.score),level:String(s.level),
   length:s.length.toFixed(3),grips:String(s.grips),ready:'true',
   frontX:tip.x.toFixed(4),frontY:tip.y.toFixed(4),rearX:base.x.toFixed(4),rearY:base.y.toFixed(4),cameraX:camera.position.x.toFixed(4),bodyPose:flatBlend>.5?'normal':'upright',
   nextMin:(platforms[s.level+1].left-anchor()).toFixed(3),
   nextMax:(platforms[s.level+1].right-anchor()).toFixed(3)
  });
 }
 function upright(x,length=restingLength){base.set(x,.04,.74);tip.set(x,.04+length,.74);}
 function reset(){
  s={phase:'ready',mode:'idle',level:0,score:0,grips:0,held:false,length:restingLength,angle:0,time:0,fall:0,velocity:0};
  pointer=null;retrieveFrom=null;flatBlend=0;demoFade=1;clock=0;lockedCameraX=null;upright(anchor());
  platforms.forEach((p,i)=>{p.group.visible=i<4;});
  camera.position.set(anchor()+1.1,1.35,12);camera.lookAt(camera.position.x,1.35,0);sync();
 }
 function down(p){
  if(!active.current||!['ready','running'].includes(s.phase)||s.mode!=='idle'||pointer!==null)return;
  pointer=p.id;s.phase='running';s.mode='stretching';s.held=true;s.time=0;s.length=restingLength;
  upright(anchor());flatBlend=0;demoFade=1;audio.unlock();sync();
 }
 function move(){/* Length comes from holding, exactly like the batch ladder game. */}
 function up(p){
  if(pointer===null||p.id!==pointer||s.mode!=='stretching')return;
  pointer=null;s.held=false;s.mode='tipping';s.time=0;audio.play('release');sync();
 }
 function cancel(){
  pointer=null;s.held=false;
  if(s.mode==='stretching'){s.mode='idle';s.length=restingLength;flatBlend=0;upright(anchor());sync();}
 }
 function key(code,on){
  if(['Space','Enter','ArrowUp','KeyW'].includes(code)){
   if(on)down({id:-1});else up({id:-1});
  }
 }
 function step(dt){
  s.time+=dt;
  const next=platforms[s.level+1];
  if(s.mode==='stretching'){
   s.length=Math.min(5.6,s.length+dt*Number(cfg.STRETCH_SPEED));upright(anchor(),s.length);
  }else if(s.mode==='tipping'){
   const t=clamp(s.time/.42,0,1);
   s.angle=halfPi*t*t;flatBlend=smooth(.65,1,t);
   base.set(anchor(),.04,.74);tip.set(base.x+Math.sin(s.angle)*s.length,base.y+Math.cos(s.angle)*s.length,.74);
   if(t>=1){
    s.landingX=tip.x;
    // The front-paw endpoint must land ON the next cushion. Short and long both miss.
    if(s.landingX>=next.left&&s.landingX<=next.right){
     s.mode='landed';s.time=0;s.score++;s.grips++;lockedCameraX=camera.position.x;
     gripAge=0;gripRipple.position.set(s.landingX,.025,.74);burst.emit(V(s.landingX,.12,.75),12);audio.play('grip');
    }else{s.mode='falling';s.time=0;s.velocity=.3;audio.play('lose');}
    sync();
   }
  }else if(s.mode==='landed'){
   if(s.time>=.18){s.mode='retrieving';s.time=0;retrieveFrom={base:base.clone(),tip:tip.clone()};}
  }else if(s.mode==='retrieving'){
   // Hold the entire front pose still; only the hindquarters slide forward.
   const t=smooth(0,.58,s.time);
   base.copy(retrieveFrom.base).lerp(V(s.landingX-naturalSpan,.04,.74),t);
   tip.set(s.landingX,.04,.74);flatBlend=1;
   if(s.time>=.58){s.mode='settled';s.time=0;sync();}
  }else if(s.mode==='settled'){
   // Finish and hold the contracted four-legged pose before switching images.
   base.set(s.landingX-naturalSpan,.04,.74);tip.set(s.landingX,.04,.74);flatBlend=1;
   if(s.time>=.18){s.mode='standing';s.time=0;upright(s.landingX);flatBlend=0;sync();}
  }else if(s.mode==='standing'){
   // A discrete pose switch: no continued rear motion or crossfade into standing.
   upright(s.landingX);flatBlend=0;
   if(s.time>=.18){s.mode='moving';s.time=0;travelFrom=s.landingX;lockedCameraX=null;}
  }else if(s.mode==='moving'){
   const t=smooth(0,.4,s.time),x=mix(travelFrom,next.right-.08,t);
   upright(x);base.y+=Math.sin(t*Math.PI)*.08;tip.y+=Math.sin(t*Math.PI)*.08;
   if(s.time>=.4){
    s.level++;s.mode='idle';s.time=0;s.length=restingLength;s.angle=0;upright(anchor());
    if(platforms.length<s.level+6)addPlatform();
    platforms.forEach((p,i)=>{p.group.visible=i>=s.level-1&&i<=s.level+3;});
    sync();
   }
  }else if(s.mode==='falling'){
   s.velocity+=dt*10;s.fall+=s.velocity*dt;
   s.angle=Math.min(halfPi+.65,s.angle+dt*.6);
   base.set(anchor(),.04-s.fall,.74);
   tip.set(base.x+Math.sin(s.angle)*s.length,base.y+Math.cos(s.angle)*s.length,.74);
   if(s.time>.85){s.phase='over';s.mode='over';sync();}
  }
 }
 function idlePose(){
  // Show the same land, rear-only retraction and stand-up sequence without scoring.
  const t=clock%7.6,front=platforms[1].left+platforms[1].width*.5;
  const length=front-anchor();demoFade=1;flatBlend=0;
  if(t<.8){upright(anchor(),restingLength+Math.sin(t*Math.PI)*.025);}
  else if(t<2.1){upright(anchor(),mix(restingLength,length,smooth(.8,2.1,t)));}
  else if(t<2.65){
   const progress=smooth(2.1,2.65,t),angle=halfPi*progress;
   base.set(anchor(),.04,.74);tip.set(base.x+Math.sin(angle)*length,.04+Math.cos(angle)*length,.74);
   flatBlend=smooth(.65,1,progress);
  }else if(t<2.9){base.set(anchor(),.04,.74);tip.set(front,.04,.74);flatBlend=1;}
  else if(t<3.6){
   base.set(mix(anchor(),front-naturalSpan,smooth(2.9,3.6,t)),.04,.74);tip.set(front,.04,.74);flatBlend=1;
  }else if(t<3.82){
   base.set(front-naturalSpan,.04,.74);tip.set(front,.04,.74);flatBlend=1;
  }else if(t<6.2){upright(front);demoFade=1-smooth(5.7,6.2,t);}
  else{upright(anchor());demoFade=smooth(6.2,6.7,t);}
 }
 function frame(now){
  raf=requestAnimationFrame(frame);
  if(document.hidden||!viewport.visible){last=0;return;}
  const dt=Math.min(.04,(now-(last||now-16))/1000);last=now;clock+=dt;
  if(s.phase==='ready')idlePose();else if(active.current&&s.phase==='running')step(dt);
  gripAge=Math.min(1,gripAge+dt);gripRipple.material.opacity=Math.max(0,1-gripAge/.42)*.7;gripRipple.scale.setScalar(1+gripAge*5);
  dog.pose(base,tip,clock);landedDog.pose(base,tip);
  const blend=landedDog.ready?flatBlend:0;dog.setOpacity((1-blend)*demoFade);landedDog.setOpacity(blend*demoFade);burst.step(dt);
  // The view stays fixed while the front is anchored. Scroll after standing up.
  const desired=s.phase!=='ready'&&['moving','idle'].includes(s.mode)?base.x+1.1:anchor()+1.1;
  if(lockedCameraX!==null)camera.position.x=lockedCameraX;
  else camera.position.x=mix(camera.position.x,desired,1-Math.exp(-dt*5));
  camera.lookAt(camera.position.x,1.35,0);
  sun.position.set(camera.position.x-4,9,7);sun.target.position.set(camera.position.x,0,0);
  renderer.render(scene,camera);
  if(now-lastUi>90){lastUi=now;sync();}
 }
 reset();raf=requestAnimationFrame(frame);
 return{down,move,up,cancel,key,reset,dispose(){cancelAnimationFrame(raf);viewport.dispose();dog.dispose();landedDog.dispose();disposeRoomTextures();view.dispose();}};
}

createRoot(document.getElementById('root')).render(<PrototypeApp/>);
