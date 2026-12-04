// All sounds pass through the same master, including the looping water.
const LEVEL=.32;
function note(m){return 440*Math.pow(2,(m-69)/12);}
function tone(ctx,g,t,d,frequency,wave,vol,last=frequency){
  const o=ctx.createOscillator(),env=ctx.createGain();
  o.type=wave;o.frequency.setValueAtTime(frequency,t);o.frequency.exponentialRampToValueAtTime(last,t+d);
  env.gain.setValueAtTime(.0001,t);env.gain.exponentialRampToValueAtTime(vol,t+Math.min(.012,d*.18));env.gain.exponentialRampToValueAtTime(.0001,t+d);
  o.connect(env);env.connect(g);o.start(t);o.stop(t+d+.02);o.onended=()=>{o.disconnect();env.disconnect();};
}
// One short, filtered breath gives the rush of steam or moving air some texture.
const breathNoise=new WeakMap();
function breath(ctx,g,t,d,from,to,level){
  let buf=breathNoise.get(ctx);if(!buf){buf=ctx.createBuffer(1,Math.ceil(ctx.sampleRate*.48),ctx.sampleRate);
    const a=buf.getChannelData(0);let n=13;for(let i=0;i<a.length;i++){n=(Math.imul(n,1664525)+1013904223)>>>0;a[i]=n/2147483648-1;}breathNoise.set(ctx,buf);}
  const s=ctx.createBufferSource(),band=ctx.createBiquadFilter(),amp=ctx.createGain();s.buffer=buf;
  band.type='bandpass';band.Q.value=1.35;band.frequency.setValueAtTime(from,t);band.frequency.exponentialRampToValueAtTime(to,t+d);
  amp.gain.setValueAtTime(.0001,t);amp.gain.exponentialRampToValueAtTime(level,t+d*.20);amp.gain.exponentialRampToValueAtTime(.0001,t+d);
  s.connect(band);band.connect(amp);amp.connect(g);s.start(t);s.stop(t+d);s.onended=()=>{s.disconnect();band.disconnect();amp.disconnect();};
}
export function mealSound(ctx,g,type,t){
  const hit=(offset,d,hz,wave,vol,to)=>tone(ctx,g,t+offset,d,hz,wave,vol,to);
  switch(type){
    case 'rice': hit(.045,.18,240,'sine',.22,105);hit(0,.11,490,'sine',.24,235);hit(.14,.085,720,'sine',.15,350);break;
    case 'spicy': breath(ctx,g,t+.09,.31,2200,680,.19);hit(0,.065,320,'sine',.18,430);hit(.09,.08,510,'sine',.14,690);hit(.05,.24,182,'triangle',.23,72);hit(.29,.11,620,'sine',.12,240);break;
    case 'bubble': [0,.14,.31,.51].forEach((v,i)=>hit(v,.12,350+i*125,'sine',.20-i*.017,680+i*160));break;
    case 'blossom': [74,78,81,86].forEach((m,i)=>{hit(i*.125,.68,note(m),'sine',.15-i*.011);hit(i*.125+.006,.27,note(m)*2.01,'sine',.028);});break;
    case 'comet': breath(ctx,g,t+.04,.39,330,2300,.21);hit(0,.18,245,'sine',.19,430);hit(.03,.31,195,'sine',.19,720);hit(.23,.32,840,'sine',.095,1320);break;
    case 'voxel': [48,55,60,67].forEach((m,i)=>{hit(i*.082,.090,note(m),'triangle',.21);hit(i*.082,.045,note(m)*2,'square',.026);});break;
    case 'disco': hit(0,.10,175,'sine',.33,59);hit(.075,.10,note(76),'triangle',.18);hit(.15,.14,note(81),'triangle',.18);break;
  }
}
// A rounded lower plop and a short, higher droplet carry the impact on small speakers.
function waterDrop(ctx,g,t){
  tone(ctx,g,t,.22,610,'sine',.52,236);
  tone(ctx,g,t+.006,.095,1260,'sine',.18,690);
  tone(ctx,g,t+.092,.115,440,'sine',.095,580);
}
export function pondAudio(observe){
  let ctx,master,muted=false,active=true,loading=false,bed,phrase=null,end=0,startPending=false;
  let backing,foreground,score,scoreGain,pauseTimer,playPending=false;
  function mix(){
    if(!ctx)return;
    const silent=muted||!active;
    master.gain.setTargetAtTime(silent?0:LEVEL,ctx.currentTime,.045);
    clearTimeout(pauseTimer);
    if(silent)pauseTimer=setTimeout(()=>{if(muted||!active)score.pause();},300);
  }
  function startScore(){
    if(!score.paused||playPending)return;
    playPending=true;score.play().catch(err=>{
      if(err.name!=='NotAllowedError'&&err.name!=='AbortError')console.warn('Pond score unavailable',err);
    }).finally(()=>{playPending=false;});
  }
  function startBed(){
    if(loading||bed||muted||!active)return;loading=true;
    fetch(new URL('./sounds/pond-water.mp3?v=laps-1',import.meta.url)).then(r=>{if(!r.ok)throw Error('Pond audio '+r.status);return r.arrayBuffer();})
      .then(buf=>ctx.decodeAudioData(buf)).then(buffer=>{
        const src=ctx.createBufferSource(),gain=ctx.createGain();src.buffer=buffer;src.loop=true;
        gain.gain.setValueAtTime(0,ctx.currentTime);gain.gain.linearRampToValueAtTime(.25,ctx.currentTime+1.4);
        src.connect(gain);gain.connect(backing);src.start();bed=src;
      }).catch(err=>console.warn('Water ambience unavailable',err)).finally(()=>{loading=false;});
  }
  function unlock(){
    if(muted||!active)return;
    const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;
    if(!ctx){
      ctx=new AC();master=ctx.createGain();master.gain.value=LEVEL;master.connect(ctx.destination);
      backing=ctx.createGain();backing.connect(master);foreground=ctx.createGain();foreground.connect(master);
      score=new Audio(new URL('./sounds/still-water.mp3',import.meta.url).href);score.loop=true;
      scoreGain=ctx.createGain();scoreGain.gain.value=0;scoreGain.gain.setTargetAtTime(.22,ctx.currentTime,.68);
      ctx.createMediaElementSource(score).connect(scoreGain).connect(backing);
      observe?.({ctx,master,backing,foreground,scoreGain,score});
    }
    if(ctx.state!=='running'&&!startPending){startPending=true;ctx.resume().catch(()=>{}).finally(()=>{startPending=false;});}
    startScore();startBed();
  }
  function disco(){
    if(!ctx||ctx.state!=='running'||muted||!active)return;
    const t=ctx.currentTime+.025;if(phrase&&t<end-.04)return;
    const track=ctx.createGain();phrase=track;track.gain.value=.72;track.connect(backing);const beat=.45;
    for(let i=0;i<16;i++){
      const at=t+i*beat,root=[45,50,43,48][Math.floor(i/4)],voice=(...args)=>tone(ctx,track,...args);
      voice(at,.135,124,'sine',.43,43);voice(at+.21,.047,5800,'triangle',.055,2600);
      voice(at+.03,.19,note(root+(i%4===3?7:0)),'triangle',.29);
      if(i%2===1)for(const n of [7,10,14])voice(at+.214,.13,note(root+12+n),'triangle',.067);
      if([0,3,6,8,11,14].includes(i))voice(at+.093,.28,note(root+24+[7,12,4][i%3]),'sine',.175);
    }
    end=t+16*beat;
    scoreGain.gain.cancelScheduledValues(t);scoreGain.gain.setTargetAtTime(.024,t,.09);
    scoreGain.gain.setTargetAtTime(.22,end,.55);
    const cleanup=ctx.createConstantSource();cleanup.offset.value=0;cleanup.connect(track);cleanup.start(t);cleanup.stop(end+.25);cleanup.onended=()=>{track.disconnect();cleanup.disconnect();if(phrase===track)phrase=null;};
  }
  let lastPop=-1;
  return {unlock,pop(size){if(!ctx||ctx.state!=='running'||muted||!active||ctx.currentTime-lastPop<.19)return;
    lastPop=ctx.currentTime;const hz=1170-size*1900;tone(ctx,foreground,lastPop,.064,hz,'sine',.091,hz*.49);
  },pulse(t){const phase=ctx&&phrase?Math.max(0,ctx.currentTime-(end-7.2)):t;return .5+.5*Math.cos(phase*2*Math.PI/.45);},
    mute(v){muted=v;mix();if(!muted)unlock();},active(v){active=v;mix();if(v&&ctx&&!muted)unlock();},
    drop(){
      if(!ctx||muted||!active)return;
      const t=ctx.currentTime,duck=backing.gain;
      duck.cancelScheduledValues(t);duck.setTargetAtTime(.39,t,.006);duck.setTargetAtTime(1,t+.14,.10);
      waterDrop(ctx,foreground,t+.008);
    },
    bite(type){if(ctx?.state!=='running'||muted||!active)return;mealSound(ctx,master,type,ctx.currentTime+.01);if(type==='disco')disco();}};
}
