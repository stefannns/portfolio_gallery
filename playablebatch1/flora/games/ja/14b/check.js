// Runner owns navigation and viewport. Evidence stays outside delivery files.
let PLAYABLE_CHECK_DIR;
const path = require('path');

// Contract: the runner has already opened the game; this script never navigates or resizes.
// Screenshots are written only when PREVIEW_SCREENSHOT names a file in an existing directory.
module.exports = async function check(page) {
  const directory = process.env.PREVIEW_SCREENSHOT ? path.dirname(process.env.PREVIEW_SCREENSHOT) : null;
  const shot = name => directory ? page.screenshot({
    path: path.join(directory, name)
  }) : null;
  const game = page.locator('#root .game');
  await game.waitFor();
  if (!(await game.locator('.scene image').count())) throw new Error('Actors missing from first frame');
  if (await game.locator('.progress, .part, .track').count()) throw new Error('Keys/Screen/Power bars are still on screen');
  const punch = game.locator('button.punch');
  if ((await game.locator('button').count()) !== 1 || !(await punch.isVisible())) throw new Error('Expected exactly one PUNCH button');
  await shot('first.png');
  // pressing the scene itself must not start anything: the button is the only control
  const box = await game.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * .5);
  await page.mouse.down();
  await page.waitForTimeout(250);
  await page.mouse.up();
  if ((await game.getAttribute('data-mode')) !== 'ready') throw new Error('Scene press started the round');
  const pb = await punch.boundingBox();
  await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
  await page.mouse.down();
  await page.waitForSelector('.game[data-mode="playing"][data-held="true"]');
  await page.waitForFunction(() => Number(document.querySelector('.game').dataset.hits) > 0);
  await page.waitForSelector('.game[data-cat="CAT_PUNCH"]');
  await shot('punch.png');
  // let go while he still faces the slide (a script cannot be relied on to react inside the 0.18 s after the "!"), then wait for the glance
  await page.mouse.up();
  const kept = await game.getAttribute('data-hits');
  await page.waitForSelector('.game[data-gaze="warning"]');
  if ((await game.getAttribute('data-cat')) !== 'CAT_INNOCENT') throw new Error('Cat did not drop to the innocent pose on release');
  if ((await game.getAttribute('data-boss')) !== 'BOSS_GLANCE') throw new Error('Warning should be the side glance');
  await shot('warning.png');
  // let go in time: he only glances, never leans in, and goes back to the slide
  await page.waitForFunction(() => {
    const d = document.querySelector('.game').dataset;
    if (d.boss === 'BOSS_WATCH') throw new Error('Lean-in stare shown without a catch');
    return d.gaze === 'talk';
  });
  if ((await game.getAttribute('data-mode')) !== 'playing' || (await game.getAttribute('data-hits')) !== kept) throw new Error('Damage was not kept after a safe release');
  await shot('innocent.png');
  // keep punching through the next warning: caught, and only now the lean-in stare
  await page.mouse.down();
  await page.waitForSelector('.game[data-mode="caught"][data-boss="BOSS_WATCH"]');
  await page.mouse.up();
  const retry = game.locator('button.retry');
  await retry.waitFor();
  await shot('caught.png');
  await retry.click();
  if ((await game.getAttribute('data-mode')) !== 'ready' || (await game.getAttribute('data-hits')) !== '0' || (await game.getAttribute('data-damage')) !== '0') throw new Error('Retry did not reset round');
};

const PLAYABLE_GAMEPLAY_CHECK = module.exports;
module.exports = async(page,ctx={})=>{
 const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
 PLAYABLE_CHECK_DIR=path.resolve(ctx.outputDir||process.env.PLAYABLE_QA_DIR||(process.env.PREVIEW_RESULT?path.dirname(process.env.PREVIEW_RESULT):fs.mkdtempSync(path.join(os.tmpdir(),'playable-check-'))));
 fs.mkdirSync(PLAYABLE_CHECK_DIR,{recursive:true});
 const errors=[],onError=e=>errors.push(String(e));page.on('pageerror',onError);
 const started=Date.now();let result;
 try{
  await page.waitForFunction(()=>document.getElementById('root')?.childElementCount>0,null,{timeout:8000});
  await page.screenshot({path:path.join(PLAYABLE_CHECK_DIR,'first-frame.png')});
  result=await PLAYABLE_GAMEPLAY_CHECK(page,ctx);
  if(errors.length)throw Error(errors.join('\n'));
  await page.screenshot({path:path.join(PLAYABLE_CHECK_DIR,'after-action.png')});
  const report={id:"14b",locale:"ja",ok:true,elapsed_ms:Date.now()-started,scope:'first frame and authored gameplay checks',details:result||null,physical_device_verified:false};
  fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify(report,null,2));return report;
 }catch(e){fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify({id:"14b",locale:"ja",ok:false,error:String(e),page_errors:errors},null,2));throw e;}finally{page.off('pageerror',onError);}
};
