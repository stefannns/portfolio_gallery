// Runner owns navigation and viewport. Evidence stays outside delivery files.
let PLAYABLE_CHECK_DIR;
// The platform opens dist/game.html before invoking this function.
// No navigation or viewport overrides: screenshots use the sandbox's own size.
module.exports = async page => {
  page.setDefaultTimeout(1500);
  require('node:fs').mkdirSync(PLAYABLE_CHECK_DIR, {
    recursive: true
  });
  const fs = require('node:fs');
  fs.mkdirSync(PLAYABLE_CHECK_DIR, {
    recursive: true
  });
  const deadline = Date.now() + 14000;
  const remaining = () => {
    const ms = deadline - Date.now();
    if (ms <= 0) throw new Error('Check exceeded 14-second budget');
    return ms;
  };
  await page.locator('#loading').waitFor({
    state: 'detached',
    timeout: remaining()
  });
  await page.screenshot({
    path: require("node:path").join(PLAYABLE_CHECK_DIR, "initial.png"),
    timeout: remaining()
  });
  await page.locator('#stage.ready').waitFor({
    state: 'visible',
    timeout: remaining()
  });
  if ((await page.locator('.charm-hit').count()) !== 0) throw new Error('New game is not empty');
  await page.locator('.tile[data-id="sanitizer"]').click({
    timeout: remaining()
  });
  await page.locator('.charm-hit[data-id="sanitizer"]').waitFor({
    state: 'attached',
    timeout: remaining()
  });
  await page.locator('.tile[data-id="courage"]').click({
    timeout: remaining()
  });
  await page.locator('.charm-hit[data-id="courage"]').waitFor({
    state: 'attached',
    timeout: remaining()
  });
  await page.screenshot({
    path: require("node:path").join(PLAYABLE_CHECK_DIR, "gameplay.png"),
    timeout: remaining()
  });
  const native = await page.evaluate(() => typeof window.tt?.saveDataURL === 'function');
  if (native) {
    await page.locator('#save').click({
      timeout: remaining()
    });
    await page.locator('#stage[data-save-state="saved"],#stage[data-save-state="error"]').waitFor({
      state: 'visible',
      timeout: remaining()
    });
  } // Album persistence is verified separately in the native host; browser download is not an album test.
  await page.locator('#undo').click({
    timeout: remaining()
  });
  if ((await page.locator('.charm-hit').count()) !== 1) throw Error('Undo did not remove one charm');
  remaining();
  return {
    script_ok: true,
    flow: 'add two charms, save if native, undo',
    native_album_attempted: native
  };
};

// V3 gate wrapper: the company runner owns the page and viewport.
const checkGameplay = module.exports;
module.exports = async (page, ctx) => {
  const gateErrors = [];
  const onGateError = error => gateErrors.push(String(error));
  page.on('pageerror', onGateError);
  require('node:fs').mkdirSync(PLAYABLE_CHECK_DIR, {
    recursive: true
  });
  await page.waitForFunction(() => {
    const root = document.getElementById('root');
    return root && root.childElementCount > 0;
  }, null, {
    timeout: 6000
  });
  await page.screenshot({
    path: require("node:path").join(PLAYABLE_CHECK_DIR, "gate-initial.png"),
    timeout: 4000
  });
  const result = await checkGameplay(page, ctx);
  if (gateErrors.length) throw new Error(gateErrors.join('\n'));
  await page.screenshot({
    path: require("node:path").join(PLAYABLE_CHECK_DIR, "gate-after.png"),
    timeout: 4000
  });
  page.removeListener('pageerror', onGateError);
  return {
    ...result,
    script_ok: true,
    pageerror: 0
  };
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
  const report={id:"06",locale:"en",ok:true,elapsed_ms:Date.now()-started,scope:'first frame and authored gameplay checks',details:result||null,physical_device_verified:false};
  fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify(report,null,2));return report;
 }catch(e){fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify({id:"06",locale:"en",ok:false,error:String(e),page_errors:errors},null,2));throw e;}finally{page.off('pageerror',onError);}
};
