// The pond has its own editorial order. The island and conveyor share a separate catalog.
const reels='https://recrjycnqclmqvbcryya.supabase.co/storage/v1/object/public/reels';
export const sections={
  recent:[
    {id:'evoforge',title:'Evoforge',type:'Autobattler roguelite',video:true,videoLabel:'Evoforge trailer',cover:'evoforge.jpg',
      intro:'Your beast fights on its own. Watch how it handles each battle, then choose an evolution that changes how it fights in the next one.',
      alt:'Evoforge cover art by Stefan Sun. A red crab with a shell of stacked stone rests beside a waterfall in a pixel art forest.'},
    {id:'pixel-racer',title:'Pixel Racer',type:'AI video to real time 3D playable world',video:'/videos/pixel-racer-demo.mp4',
      intro:'I turned a Seedance video into a playable racetrack in one day. A neural network finds the road in each frame so you can steer a 3D car through the footage.'},
    {id:'birdwatcher',title:'Birdwatcher',type:'Exploration · In progress',video:'/videos/birdwatcher-demo.mp4',
      intro:'Watch a bird from the ground, then become it and fly. I used 6.2 Astra for the 3D models and code in this Three.js game.',
      link:'https://birdwatcher-red.vercel.app/',label:'Play Birdwatcher'},
    {id:'dead-on-paper',legacyId:'dao-arena',title:'Dead on Paper',type:'First-person survival',video:true,cover:'dao-arena.webp',
      intro:'Fight through a Daoist palace with a handful of paper talismans. I built the first-person combat in Three.js and Rapier, with enemies modeled in Tripo and rigged in Blender.',
      link:'https://deadonpaper.vercel.app/',label:'Play Dead on Paper'},
    {id:'seed-squad',title:'Seed Squad',type:'Garden tower defense',video:true,videoLabel:'Seed Squad trailer',cover:'seed-squad-three-enemies.webp',
      intro:'Grow a team of tiny defenders and choose how they evolve between waves. My AI art and animation pipeline turns a new idea into a playable Phaser character in under four minutes.',
      alt:'Pineapple, orange and corn leap down a sunny farm path toward a turquoise slime, a shell beetle and a leaf moth.',link:'https://farmtd.vercel.app/',label:'Play Seed Squad'}
  ],
  ai:[
    {id:'smarttester',title:'Smarttester',type:'AI playtest analysis',video:true,videoLabel:'Smarttester trailer',cover:'smarttester-product-tour.webp',
      intro:'I built a desktop playtest recorder and a web app that uses Gemini to find where players struggle. Each finding links back to the moment it happened.',
      alt:'Smarttester’s “From a playtest to a plan” product tour, with a Sunny Orchard playtest open in the recorder.',link:'https://smarttester.vercel.app/',label:'Open Smarttester'},
    {id:'skybridge-siege',title:'Skybridge Siege',type:'Gesture-controlled spellcasting',video:'/videos/skybridge-siege-demo.mp4',
      intro:'Duel the Hex Warden on a castle bridge using your hands to cast and block spells. MediaPipe tracks gestures through your webcam, and MiniMax H3 supplied the character and spell animations.',
      link:'https://stefansun.app/skybridge-siege/',label:'Play Skybridge Siege'},
    {id:'h3-otome',title:'Otome Story Engine',type:'Real-time interactive romance',video:'/videos/h3-otome-demo.mp4',
      intro:'Choose how a first-person romance unfolds. MiniMax H3 generates and streams the next scene in real time through Reactor AI’s API.'}
  ],
  other:[
    {id:'a-bot-can-do-better',title:'A Bot Can Do Better',type:'Drawing game',video:reels+'/drawguess.mp4',
      intro:'Draw a prompt before time runs out, then let the bot roast your sketch. Gemini interprets the drawing itself, so the punchline depends on what you put on the canvas.'},
    {id:'recurve',title:'Recurve',type:'Reverse-time puzzle game',video:reels+'/recurve.mp4',
      intro:'Shoot an arrow through a broken world, then recall it. Objects in its return path repair themselves, turning each puzzle into a question of where to aim and what to rebuild.'},
    {id:'assassin',title:'Assassin’s Weakness is Love',type:'Rhythm game',video:reels+'/assassin-l1.mp4',
      intro:'Play a lovestruck assassin who slashes hearts on the beat. Two control schemes share the same rhythm as the camera switches from third-person running to first-person kunai throws.'},
    {id:'niflheim',title:'Niflheim Highway',type:'Cinematic driving game',video:reels+'/niflheim.mp4',
      intro:'Drive a Maybach down a highway that slips into Niflheim. The game switches between two versions of the road, changing which obstacles you have to dodge while undead riders close in.'},
    {id:'toad-defense',title:'Toad Defense Tactics',type:'Tower-defense roguelike',video:reels+'/tdt_video.mp4',
      intro:'Buy, merge and evolve frog towers to hold off incoming waves. I built a rerollable shop and a random buff draft around hand-designed waves, so each run asks for a different defense.'}
  ]
};

const featuredIds=new Set([...sections.recent,...sections.ai].map(project=>project.id));
export const additionalProjects=sections.other.filter(project=>!featuredIds.has(project.id));
