// Real input checks the first leap, collision, and replay without controlling hidden game state.
module.exports=async function check(page){
 const canvas=page.locator('canvas');
 await canvas.waitFor({state:'visible',timeout:7000});
 await page.waitForFunction(()=>document.querySelector('canvas')?.dataset.ready==='true',null,{timeout:7000});
 const box=await canvas.boundingBox();if(!box)throw Error('Missing parkour surface');
 await page.mouse.move(box.x+box.width*.4,box.y+box.height*.6);await page.mouse.down();
 await page.waitForTimeout(35);await page.mouse.up();
 await page.waitForFunction(()=>Number(document.querySelector('canvas')?.dataset.jumps)>0,null,{timeout:2000});
 await page.waitForFunction(()=>Number(document.querySelector('canvas')?.dataset.cleared)>=1&&Number(document.querySelector('canvas')?.dataset.platforms)>=1,null,{timeout:3500});
 await page.getByRole('button',{name:'Run again',exact:true}).waitFor({state:'visible',timeout:12000});
 const fish=Number(await canvas.getAttribute('data-score'));
 const result=page.getByRole('status',{name:`${fish} biscuit collected`,exact:true});
 if(Number((await result.textContent()).trim())!==fish)throw Error('Result does not match collected fish');
 await page.getByRole('button',{name:'Run again',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('canvas')?.dataset.phase==='ready',null,{timeout:2000});
 return {ok:true,checks:['ready','short-tap opening jump and safe platform landing','collision','collectible-count result','replay']};
};
