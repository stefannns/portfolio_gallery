// Runner owns navigation and viewport. Evidence stays outside delivery files.
let PLAYABLE_CHECK_DIR;
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
module.exports = async page => {
  const output = path.join(PLAYABLE_CHECK_DIR);
  fs.mkdirSync(output, {
    recursive: true
  });
  const house = page.locator('#root main[data-ready="true"]');
  await house.waitFor();
  assert.equal(await house.locator('[data-day]').count(), 12);
  const enter = house.getByRole('button', {
    name: 'Tap to play',
    exact: true
  });
  await page.waitForFunction(() => window.SFX?.ctx?.state === 'running' || !window.SFX?.ctx || document.querySelector('.entry-prompt button') || window.SFX?.fallbackKeys?.music || document.querySelector('main[data-ready="true"] [data-day="1"]'));
  if (await enter.isVisible()) await enter.click();
  assert.equal(await house.getAttribute('data-count'), '0');
  await page.screenshot({
    path: path.join(output, 'initial.png')
  });
  const first = house.locator('[data-day="1"]');
  assert.equal(await house.locator('[data-day="2"]').getAttribute('aria-disabled'), 'true');
  if (await enter.isVisible()) await enter.click();
  await first.click();
  const viewer = page.getByRole('dialog');
  await viewer.waitFor();
  assert.equal(await viewer.locator('.gift-display img').getAttribute('src'), await first.locator('.gift-cutout').getAttribute('src'));
  await viewer.waitFor({
    state: 'detached'
  });
  await first.click();
  await viewer.waitFor();
  await page.screenshot({
    path: path.join(output, 'gameplay.png')
  });
  await viewer.click();
  await viewer.waitFor({
    state: 'detached'
  });
  assert.equal(await house.getAttribute('data-count'), '1');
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
  const report={id:"33",locale:"ja",ok:true,elapsed_ms:Date.now()-started,scope:'first frame and authored gameplay checks',details:result||null,physical_device_verified:false};
  fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify(report,null,2));return report;
 }catch(e){fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify({id:"33",locale:"ja",ok:false,error:String(e),page_errors:errors},null,2));throw e;}finally{page.off('pageerror',onError);}
};
