// Runner owns navigation and viewport. Evidence stays outside delivery files.
let PLAYABLE_CHECK_DIR;
module.exports = async page => {
  page.setDefaultTimeout(1500);
  require('node:fs').mkdirSync(PLAYABLE_CHECK_DIR, {
    recursive: true
  });
  const errors = [];
  const onError = e => errors.push(String(e));
  page.on('pageerror', onError);
  await page.waitForSelector('.choices button', {
    timeout: 4000
  });
  const initial = await page.locator('.question-count').innerText({
    timeout: 1000
  });
  const total = Number(initial.match(/\d+$/)[0]);
  for (let n = 1; n <= total; n++) {
    const before = await page.locator('.question-count').innerText({
      timeout: 1000
    });
    await page.locator('.choices button').first().click({
      timeout: 1500
    });
    if (n === 1) await page.screenshot({
      path: require("node:path").join(PLAYABLE_CHECK_DIR, "playing.png")
    });
    if (n < total) await page.waitForFunction(previous => document.querySelector('.question-count')?.textContent !== previous, before, {
      timeout: 1800
    });else await page.waitForSelector('.result-score', {
      timeout: 1800
    });
  }
  const score = await page.locator('.result-score').innerText({
    timeout: 1000
  });
  if (!score.includes(String(total))) throw Error('Result total does not match round: ' + score);
  await page.locator('.play-again').click({
    timeout: 1000
  });
  if ((await page.locator('.question-count').innerText({
    timeout: 1000
  })) !== initial) throw Error('Replay did not return to first question');
  if (errors.length) throw Error(errors.join('\n'));
  page.removeListener('pageerror', onError);
  return {
    script_ok: true,
    round_questions: total,
    result: score,
    hardware_haptics: 'not available in browser'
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
  const report={id:"20",locale:"en",ok:true,elapsed_ms:Date.now()-started,scope:'first frame and authored gameplay checks',details:result||null,physical_device_verified:false};
  fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify(report,null,2));return report;
 }catch(e){fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify({id:"20",locale:"en",ok:false,error:String(e),page_errors:errors},null,2));throw e;}finally{page.off('pageerror',onError);}
};
