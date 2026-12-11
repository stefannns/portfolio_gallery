module.exports=async function check(page){
 const canvas=page.locator('canvas.ink-flow');await canvas.waitFor({state:'visible'});
 await page.waitForFunction(()=>document.querySelector('canvas.ink-flow')?.dataset.ready==='true');
 const r=await canvas.boundingBox();await page.mouse.move(r.x+r.width*.25,r.y+r.height*.6);await page.mouse.down();await page.mouse.move(r.x+r.width*.75,r.y+r.height*.4,{steps:18});await page.mouse.up();
 await page.waitForFunction(()=>{const d=document.querySelector('canvas.ink-flow')?.dataset;return d?.phase==='running'&&Number(d?.strokes)>1&&d?.pointers==='0';});
 return{ok:true,checks:['renderer ready','ink follows drag','release clears pointer']};
};
