// Runner owns navigation and viewport. Evidence stays outside delivery files.
let PLAYABLE_CHECK_DIR;
const fs = require('fs');
const path = require('path');
module.exports = async page => {
  const started = Date.now(),
    errors = [];
  const onError = e => errors.push(String(e));
  page.on('pageerror', onError);
  const dir = path.join(PLAYABLE_CHECK_DIR);
  fs.mkdirSync(dir, {
    recursive: true
  });
  let held = false,
    branch = 'microphone';
  try {
    await page.locator('.frizz-character.hair-ready').first().waitFor({
      state: 'visible',
      timeout: 3000
    });
    if (await page.locator('.sound-button').count()) throw Error('Removed sound control is present');
    if (await page.locator('.game-footer').isVisible()) throw Error('Standby controls are visible');
    await page.screenshot({
      path: path.join(dir, 'initial.png')
    });
    await page.locator('.arena[role="button"]').click({
      timeout: 1500
    });
    await page.locator('.game-shell[data-phase="listening"]').waitFor({
      timeout: 3000
    });
    if (!(await page.locator('.game-footer').isVisible())) throw Error('Live controls did not appear');
    if (Number(await page.locator('.score span').textContent()) !== 0) throw Error('Permission or start gesture scored');
    const fallback = page.locator('.fallback-button');
    if (await fallback.isVisible()) {
      branch = 'permission-failure-fallback';
      const box = await fallback.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      held = true;
      await page.waitForFunction(() => Number(document.querySelector('.score span')?.textContent) > 0 && Number(document.querySelector('.frizz-character')?.dataset.visualScale) > 1.12, null, {
        timeout: 4500
      });
      await page.screenshot({
        path: path.join(dir, 'gameplay.png')
      });
      await page.mouse.up();
      held = false;
      await page.waitForFunction(() => document.querySelector('.frizz-character')?.dataset.state === 'quiet' && Number(document.querySelector('.frizz-character')?.dataset.visualScale) === 1, null, {
        timeout: 3000
      });
    } else {
      // Real sound is user input. Do not manufacture a successful microphone test.
      await page.screenshot({
        path: path.join(dir, 'gameplay.png')
      });
    }
    if (errors.length) throw Error(errors.join('\n'));
    const elapsed = Date.now() - started;
    if (elapsed > 15000) throw Error('Check exceeded 15 seconds');
    fs.writeFileSync(path.join(dir, 'check-coverage.json'), JSON.stringify({
      branch,
      elapsed_ms: elapsed,
      native_microphone_verified: false,
      score: await page.locator('.score span').textContent()
    }, null, 2));
  } finally {
    if (held) await page.mouse.up();
    page.off('pageerror', onError);
  }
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
  const report={id:"01",locale:"ja",ok:true,elapsed_ms:Date.now()-started,scope:'first frame and authored gameplay checks',details:result||null,physical_device_verified:false};
  fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify(report,null,2));return report;
 }catch(e){fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify({id:"01",locale:"ja",ok:false,error:String(e),page_errors:errors},null,2));throw e;}finally{page.off('pageerror',onError);}
};
