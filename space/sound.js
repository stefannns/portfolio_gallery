// Small, gesture-unlocked foley. The game loop cues sounds as it crosses
// animation beats, so a second tap can fast-forward the action safely.
export function soundEffects(control){
  let context,master,noise,muted=false;
  let music;
  function reflect(){
    control.setAttribute('aria-pressed',String(muted));
    control.title=(muted?'Unmute':'Mute')+' music and sound effects';
    control.setAttribute('aria-label',control.title);
  }
  try{muted=localStorage.getItem('space-muted')==='true';}catch{}
  reflect();
  function levels(){
    if(!master)return;
    const now=context.currentTime;
    const preview=[...document.querySelectorAll('.film-dialog video')].some(v=>!v.paused&&!v.ended);
    master.gain.setTargetAtTime(muted||document.hidden||preview?0:.42,now,.023);
    music.gain.setTargetAtTime(preview?0:.61,now,preview?.076:.37);
  }
  // Defer the soundtrack until the first plant or unmute. A single decoded
  // buffer loops on the audio clock, independent of the WebGL frame rate.
  async function startMusic(){
    const response=await fetch(new URL('./orbit.mp3',import.meta.url));
    if(!response.ok)throw new Error('Music unavailable');
    const source=context.createBufferSource();
    source.buffer=await context.decodeAudioData(await response.arrayBuffer());
    source.loop=true;
    source.connect(music);
    source.start();
  }
  function enable(){
    if(muted)return;
    if(!context){
      if(!window.AudioContext)return;
      try{context=new AudioContext();}catch{return;}
      master=context.createGain();
      master.connect(context.destination);
      music=context.createGain();
      music.gain.value=0;
      music.connect(master);
      levels();
      startMusic().catch(()=>{}); // The planting sounds also work offline.
      noise=context.createBuffer(1,context.sampleRate*1.5,context.sampleRate);
      const data=noise.getChannelData(0);
      for(let i=0;i<data.length;i++)data[i]=Math.random()*2-1;
    }
    if(context.state==='suspended')context.resume().catch(()=>{});
  }
  function sweep(from,to,length,amp,delay=0,kind='sine',attack=.008){
    if(!context||muted||document.hidden)return;
    const t=context.currentTime+delay;
    const volume=context.createGain();
    const src=kind==='noise'?context.createBufferSource():context.createOscillator();
    const node=kind==='noise'?context.createBiquadFilter():src;
    if(kind==='noise'){src.buffer=noise;node.type='bandpass';node.Q.value=.6;src.connect(node)}
    else src.type=kind;
    node.frequency.setValueAtTime(from,t);
    node.frequency.exponentialRampToValueAtTime(to,t+length);
    volume.gain.setValueAtTime(.0001,t);
    volume.gain.exponentialRampToValueAtTime(amp,t+attack);
    volume.gain.exponentialRampToValueAtTime(.0001,t+length);
    node.connect(volume);volume.connect(master);
    src.start(t);src.stop(t+length+.025);
  }
  control.addEventListener('click',()=>{
    muted=!muted;
    reflect();
    try{localStorage.setItem('space-muted',String(muted));}catch{}
    levels();enable();sweep(488,804,.15,.12);
  });
  document.addEventListener('visibilitychange',levels);
  for(const event of ['play','pause','ended','emptied']){
    document.addEventListener(event,e=>{if(e.target.matches?.('.film-dialog video'))levels()},true);
  }
  const cues=[
    [.47,()=>sweep(250,82,.23,.31)],
    [.62,()=>{sweep(102,470,1.38,.115,0,'sine',.37);sweep(450,1490,.96,.1,.12,'noise',.31)}],
    ...[1.1,1.32,1.56,1.72,1.8,1.93].map((age,i)=>[age,()=>sweep(332+i*58,688+i*121,.158,.098)]),
    ...[2.52,2.91,3.26].map((age,i)=>[age,()=>{
      sweep(888,164,.69,.082,0,'triangle',.159);
      sweep(2070-i*260,548,.59,.065,0,'noise',.14);
    }]),
    [4,()=>sweep(144,813,.626,.062,0,'triangle',.334)],
    ...[4.3,4.47,4.65].map((age,i)=>[age,()=>{sweep(1339-163*i,164,.44,.108,0,'triangle');sweep(2477,559,.23,.064,0,'noise')}]),
    [5.3,()=>{
      sweep(146,30,.79,.54);sweep(939,73,1.21,.57,0,'noise');
      sweep(5000,300,.31,.17,.02,'noise');
      for(let i=0;i<7;i++)sweep(430+i*141,799+i*192,.36,.064,.076*i+.108);
    }],
    [6.35,()=>sweep(1024,1800,.54,.036)]
  ];
  return {
    plant(){enable();sweep(329,1055,.262,.171);sweep(607,1522,.194,.062,.049)},
    update(t,prev){
      if(t-prev>.6)return;
      for(const [at,action] of cues)if(prev<at&&at<=t)action();
    }
  };
}
