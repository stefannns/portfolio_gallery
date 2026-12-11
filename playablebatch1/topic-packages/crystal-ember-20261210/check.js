module.exports=async function check(page){
 const canvas=page.locator('canvas');await canvas.waitFor({state:'visible'});
 await page.waitForFunction(()=>document.querySelector('canvas')?.dataset.ready==='true',null,{timeout:7000});
 const r=await canvas.boundingBox();if(!r)throw Error('Missing drag surface');
 if(await page.locator('button').count())throw Error('Unexpected controls in gesture scene');
 await page.mouse.move(r.x+r.width*.35,r.y+r.height*.52);await page.mouse.down();
 await page.mouse.move(r.x+r.width*.65,r.y+r.height*.65,{steps:12});await page.waitForTimeout(250);
 await page.waitForFunction(()=>{const d=document.querySelector('canvas')?.dataset;return d?.phase==='running'&&d.pointers==='1'&&d.heroCount==='1'&&d.releases==='0';});
 await page.mouse.up();
 await page.waitForFunction(()=>{const d=document.querySelector('canvas')?.dataset;return d?.releases==='1'&&Number(d.activeSpells)>0&&d.pointers==='0';});
 await page.waitForFunction(()=>document.querySelector('canvas')?.dataset.activeSpells==='0',null,{timeout:6000});
 await page.mouse.click(r.x+r.width*.5,r.y+r.height*.6);
 await page.waitForFunction(()=>document.querySelector('canvas')?.dataset.releases==='2');
 return{ok:true,checks:['ready','one crystal follows drag','no burst while held','one burst on release','release effects settle','repeat gesture']};
};
