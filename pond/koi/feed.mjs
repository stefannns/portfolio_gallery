// The drawer, shortcuts, drop models and meal feedback share this menu order.
export const pellets=[
  {id:'rice',label:'Rice',detail:'A quiet nibble',color:'#f3d79b',message:'A koi ate the rice.'},
  {id:'disco',label:'Disco',detail:'A little dance music',color:'#a990db',message:'A koi ate Disco. Its colours change to the music.'},
  {id:'spicy',label:'Spicy',detail:'A back full of flames',color:'#df502c',message:'A koi ate Spicy. Flames flicker along its back.'},
  {id:'bubble',label:'Bubble',detail:'A trail of pearly bubbles',color:'#91dce6',message:'A koi ate Bubble and is blowing bubbles.'},
  {id:'blossom',label:'Blossom',detail:'Petals on the water',color:'#f6a1ae',message:'A koi ate Blossom. Flower petals drift in its wake.'},
  {id:'comet',label:'Comet',detail:'A dash of falling stars',color:'#ffd67c',message:'A koi ate Comet. It darts away with a trail of stars.'},
  {id:'voxel',label:'Voxel',detail:'A koi built from little cubes',color:'#7bb7aa',message:'A koi ate Voxel and turned into a swimming block fish.'}
];
export const menu=[{id:'random',label:'Random',detail:'A surprise every drop'},...pellets];
export const byId=Object.fromEntries(menu.map(p=>[p.id,p]));
// Let the food disappear in the first third of the trip to Recent work.
export function pelletVisibility(scrollTop,pondHeight){
  const t=Math.max(0,Math.min(1,scrollTop/(Math.max(1,pondHeight)*.32)));
  return 1-t*t*(3-2*t);
}
// Shuffle each set of seven. Keep the surprise varied across bag boundaries too.
export function makePicker(random=Math.random){
  let bag=[],last;
  return (mode)=>{
    if(mode!=='random'&&byId[mode])return mode;
    if(!bag.length){
      bag=pellets.map(p=>p.id);
      for(let i=bag.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[bag[i],bag[j]]=[bag[j],bag[i]];}
      if(bag.at(-1)===last)[bag[0],bag[bag.length-1]]=[bag.at(-1),bag[0]];
    }
    return last=bag.pop();
  };
}
