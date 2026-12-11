module.exports=async function check(page){
 const c=page.locator('canvas');await c.waitFor({state:'visible'});await page.waitForFunction(()=>document.querySelector('canvas')?.dataset.ready==='true');
 const r=await c.boundingBox();await page.mouse.move(r.x+r.width*.3,r.y+r.height*.56);await page.mouse.down();await page.mouse.move(r.x+r.width*.7,r.y+r.height*.68,{steps:16});await page.mouse.up();
 await page.waitForFunction(()=>{const d=document.querySelector('canvas')?.dataset;return d?.phase==='running'&&d?.releases==='1'&&d?.renderer==='ink-flow-glass'&&Number(d?.splats)>1;});
 return{ok:true,checks:['fluid solver ready','painted fluid glass','single release']};
};
