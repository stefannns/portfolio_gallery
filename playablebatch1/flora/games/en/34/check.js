// Runner owns navigation and viewport. Evidence stays outside delivery files.
let PLAYABLE_CHECK_DIR;
/* Batch 1: the platform supplies an already-open page. No navigation,
   viewport changes, forced clicks or game-state mutation. */
module.exports = async page => {
  const assert = (value, message) => {
    if (!value) throw new Error(message);
  };
  const read = () => page.evaluate(() => window.__PASTA_QA__.snapshot());
  await page.locator('[data-qa=start]').waitFor({
    state: 'visible',
    timeout: 4000
  });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: require("node:path").join(PLAYABLE_CHECK_DIR, "initial.png")
  });
  await page.locator('[data-qa=start]').click({
    timeout: 1500
  });
  let state = await read();
  assert(state.phase === 'playing' && state.level === 0 && state.remaining === 9, 'First course did not start');
  for (let i = 0; i < 3; i++) {
    const targets = await page.evaluate(() => window.__PASTA_QA__.targets());
    const target = targets.find(x => x.kind === 'FARFALLE');
    assert(target, 'A tutorial bow tie has no visible hit area');
    const remaining = (await read()).remaining;
    await page.mouse.click(target.x, target.y);
    await page.waitForFunction(n => window.__PASTA_QA__.snapshot().remaining === n - 1, remaining, {
      timeout: 900
    });
  }
  await page.waitForFunction(() => window.__PASTA_QA__.snapshot().phase === 'playing', null, {
    timeout: 1000
  });
  state = await read();
  assert(state.remaining === 6 && state.tray.length === 0 && state.matched === 1, 'Matching three did not clear the tray');
  await page.screenshot({
    path: require("node:path").join(PLAYABLE_CHECK_DIR, "gameplay.png")
  });
  assert((await page.locator('[data-qa=safe]').count()) === 1, 'Game safe area missing');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight);
  assert(!overflow, 'Document overflow');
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
  const report={id:"34",locale:"en",ok:true,elapsed_ms:Date.now()-started,scope:'first frame and authored gameplay checks',details:result||null,physical_device_verified:false};
  fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify(report,null,2));return report;
 }catch(e){fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify({id:"34",locale:"en",ok:false,error:String(e),page_errors:errors},null,2));throw e;}finally{page.off('pageerror',onError);}
};
