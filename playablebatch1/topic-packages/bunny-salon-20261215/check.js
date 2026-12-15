module.exports=async function check(page){
 const canvas=page.locator('canvas');await canvas.waitFor({state:'visible'});await page.waitForFunction(()=>document.querySelector('canvas')?.dataset.petReady==='true'&&document.querySelector('canvas')?.dataset.wetCatReady==='true',null,{timeout:12000});
 const data=()=>canvas.evaluate(c=>({...c.dataset})),r=await canvas.boundingBox();
 const b=(await data()).petBox.split(',').map(Number),screen=(x,y)=>({x:r.x+x,y:r.y+y});
 const start=screen(b[0]+b[2]*.5,b[1]+b[3]*.5);await page.mouse.move(start.x,start.y);await page.mouse.down();await page.mouse.move(start.x+22,start.y+20,{steps:6});await page.mouse.up();
 await page.waitForFunction(()=>document.querySelector('canvas')?.dataset.phase==='running');
 if(await page.locator('.guide').count())throw Error('Grooming instruction did not dismiss after a coat stroke');
 const initial=Number((await data()).progress);await page.waitForTimeout(200);if(Math.abs(Number((await data()).progress)-initial)>.0001)throw Error('Grooming progresses without a user stroke');
 for(let stage=0;stage<4;stage++){
  if(stage===1){
   const waiting=(await data()).progress;await page.waitForTimeout(180);if((await data()).progress!==waiting)throw Error('Shower starts before a wash tap');
   const wash=page.getByRole('button',{name:'Wash',exact:true});await canvas.click({position:{x:30,y:80}});await page.waitForFunction(()=>document.querySelector('canvas')?.dataset.washing==='true');
   if(!await wash.isDisabled())throw Error('Wash can be triggered repeatedly during the shower');
   let fade=0;for(let sample=0;sample<7;sample++){await page.waitForTimeout(150);const next=Number((await data()).wetFade);if(next<fade)throw Error('Wet-cat fade reverses instead of completing once');fade=next;}
   await page.waitForFunction(()=>document.querySelector('canvas')?.dataset.step==='2',null,{timeout:2500});const wet=await data();if(wet.coatState!=='wet'||wet.washing!=='false'||wet.toolCounts.split(',')[1]!=='1')throw Error('One background tap did not complete the full wet-cat reveal');
   const progress=wet.progress;await page.waitForTimeout(180);if((await data()).progress!==progress)throw Error('Towel drying starts without a stroke');continue;
  }
  const button=page.getByRole('button',{name:['Brush','Wash','Towel','Dryer'][stage],exact:true});if(await button.count())await button.click();
  for(let pass=0;pass<9&&Number((await data()).step)===stage;pass++){
   await page.mouse.move(start.x,start.y);await page.mouse.down();
   for(let row=0;row<13&&Number((await data()).step)===stage;row++){
    const y=b[1]+b[3]*(.09+row*.07),left=screen(b[0]+b[2]*.10,y),right=screen(b[0]+b[2]*.90,y);
    await page.mouse.move(row%2?right.x:left.x,row%2?right.y:left.y,{steps:5});await page.mouse.move(row%2?left.x:right.x,row%2?left.y:right.y,{steps:12});
   }
   await page.mouse.up();
  }
  if(Number((await data()).step)!==stage+1)throw Error(['Brushing','Washing','Towel drying','Blow drying'][stage]+' could not be completed with real coat strokes');
 }
 await page.waitForFunction(()=>document.querySelector('canvas')?.dataset.phase==='win');const result=await data();if(result.toolCounts.split(',').some(n=>Number(n)<1))throw Error('A grooming stage was bypassed');
 await page.getByRole('button',{name:'Groom again',exact:true}).click();await page.waitForFunction(()=>document.querySelector('canvas')?.dataset.phase==='ready'&&document.querySelector('canvas')?.dataset.progress==='0.0000');
 return{ok:true,toolCounts:result.toolCounts,checks:['cat and wet photograph load','coat swipe starts play','idle does not advance','tap anywhere for shower and single wet-cat fade','brush/wash/towel/dryer complete in order','fresh coat reveal','replay resets']};
};
