module.exports=async function check(page){
 const canvas=page.locator('canvas');await canvas.waitFor({state:'visible'});
 await page.waitForFunction(()=>document.querySelector('canvas')?.dataset.ready==='true',null,{timeout:8000});
 await page.waitForFunction(()=>Number(document.querySelector('canvas')?.dataset.coloredPixels)>200,null,{timeout:4000});
 if(await canvas.evaluate(c=>c.style.imageRendering)!=='pixelated')throw Error('Pixel scaling missing');
 const r=await canvas.boundingBox();if(!r||await canvas.evaluate(c=>c.width)>=r.width)throw Error('Canvas is not rendering at pixel resolution');
 await page.touchscreen.tap(r.x+r.width*.4,r.y+r.height*.6);
 await page.mouse.move(r.x+r.width*.35,r.y+r.height*.62);await page.mouse.down();
 await page.mouse.move(r.x+r.width*.65,r.y+r.height*.56,{steps:18});await page.waitForTimeout(300);
 if(await canvas.getAttribute('data-crystals')!=='1'||Number(await canvas.getAttribute('data-ice-shards'))!==0)throw Error('Dragging must move one intact crystal without planting copies');
 await page.mouse.up();
 await page.waitForFunction(()=>document.querySelector('canvas')?.dataset.phase==='running'&&Number(document.querySelector('canvas')?.dataset.releases)>0&&document.querySelector('canvas')?.dataset.pointers==='0',null,{timeout:3000});
 if(await page.locator('.guide').count())throw Error('Instruction did not dismiss');
 await page.waitForFunction(()=>Number(document.querySelector('canvas')?.dataset.iceShards)>=20,null,{timeout:1500});
 await page.waitForFunction(()=>{const d=document.querySelector('canvas')?.dataset;return d?.crystals==='1'&&d.iceShards==='0';},null,{timeout:3000});
 return{ok:true,checks:['pixel resolution','one crystal follows drag','no planted crystal trail','release shatters into shards','crystal reforms','instruction dismissed']};
};
