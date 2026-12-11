module.exports=async function check(page){
 const c=page.locator('.ink-flow');await c.waitFor({state:'visible'});
 await page.waitForFunction(()=>document.querySelector('.ink-flow')?.dataset.renderer==='ink-flow',null,{timeout:8000});
 if(await page.locator('.magic-name').count())throw Error('Lettering layer remains');
 const r=await c.boundingBox();if(!r)throw Error('Missing ink surface');
 await page.mouse.move(r.x+r.width*.25,r.y+r.height*.47);await page.mouse.down();
 await page.mouse.move(r.x+r.width*.7,r.y+r.height*.47,{steps:22});
 await page.waitForFunction(()=>Number(document.querySelector('.ink-flow')?.dataset.strokes)>0,null,{timeout:2000});
 await page.mouse.up();
 await page.waitForFunction(()=>document.querySelector('.ink-flow')?.dataset.pointers==='0',null,{timeout:2000});
 const strokes=await c.getAttribute('data-strokes');
 await page.mouse.move(r.x+r.width*.3,r.y+r.height*.47,{steps:8});await page.waitForTimeout(180);
 if(await c.getAttribute('data-pointers')!=='0')throw Error('Hover resumed painting');
 if(await c.getAttribute('data-strokes')!==strokes)throw Error('Hover resumed painting');
 if(await page.locator('.ink-guide').count())throw Error('Guide did not dismiss');
 return{ok:true,checks:['ink ready','no lettering','drag paints','release stops','hover stays quiet']};
};
