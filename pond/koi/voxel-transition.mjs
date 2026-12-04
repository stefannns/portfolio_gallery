// A single clock for the body scan and its loose chips. Rice can change ateAt
// during another meal, so anchor this phase to the voxel effect's own expiry.
import {durations} from './reactions.mjs';
const ease=v=>{v=Math.max(0,Math.min(1,v));return v*v*(3-2*v);};
export function voxelFront(end,t){
  const entered=ease((t-(end-durations.voxel))/.94), remaining=ease((end-t)/1.12);
  return -.12+1.32*Math.min(entered,remaining);
}
