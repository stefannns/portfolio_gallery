import {LoadingManager} from 'three';

// Track the bed and the six koi in the opening shot. Audio, pellet effects and
// material maps unique to downstream fish never hold the opening screen.
export const openingMaterials=new LoadingManager();
export let materialsSettled=true;
export const openingProgress=value=>document.dispatchEvent(new CustomEvent('pond:progress',{detail:value}));
openingMaterials.onStart=()=>{materialsSettled=false;};
openingMaterials.onProgress=(_url,loaded,total)=>openingProgress(.5+.44*loaded/total);
openingMaterials.onLoad=()=>{materialsSettled=true;};
