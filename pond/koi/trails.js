// Keep one curved ribbon per active swimmer. Individual motes and petals are
// drawn in the shared meal batches, including particles that outlive a meal.
import {cometWake} from './comet-wake.js?v=plume-1';

export function trails(scene){
  const ribbons=new Map();
  function release(f,t,reduced,model,viewRay){
    if(f.effect==='comet'&&!ribbons.has(f.id))ribbons.set(f.id,cometWake(scene));
    ribbons.get(f.id)?.(f,t,reduced,model,viewRay);
  }
  function clear(){for(const reset of ribbons.values())reset(null);}
  return {release,clear};
}
