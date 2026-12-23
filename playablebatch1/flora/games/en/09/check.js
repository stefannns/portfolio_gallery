// Runner owns navigation and viewport. Evidence stays outside delivery files.
let PLAYABLE_CHECK_DIR;
module.exports = async (page, ctx = {}) => {
  const assert = require('node:assert/strict'),
    path = require('node:path'),
    fs = require('node:fs');
  await page.locator('[data-phase="quiz"]').waitFor({
    timeout: 8000
  });
  for (let n = 1; n <= 5; n++) {
    await page.waitForFunction(n => document.querySelector('.count')?.textContent.trim().startsWith(n + ' '), n, {
      timeout: 4000
    });
    await page.locator('[data-option="0"]').click();
  }
  await page.locator('[data-phase="result"]').waitFor({
    timeout: 5000
  });
  const save = page.locator('.actions .primary');
  await save.waitFor();
  await page.waitForFunction(() => !document.querySelector('.actions .primary').disabled, null, {
    timeout: 6000
  });
  assert((await page.locator('.ingredient').count()) >= 4, 'Measured ingredients missing');
  assert(/[0-9]/.test(await page.locator('.ingredients').innerText()), 'Ingredient quantities missing');
  const png = await page.locator('.export-canvas').evaluate(canvas => canvas.toDataURL('image/png'));
  assert(png.startsWith('data:image/png;base64,'), 'Recipe canvas export invalid');
  if (!(await page.evaluate(() => typeof window.tt?.saveDataURL === 'function'))) {
    const [download] = await Promise.all([page.waitForEvent('download', {
      timeout: 7000
    }), save.click()]);
    const dest = path.join(PLAYABLE_CHECK_DIR, 'recipe.png');
    await download.saveAs(dest);
    const bytes = fs.readFileSync(dest);
    assert(bytes.length > 500 && bytes.subarray(1, 4).toString() === 'PNG', 'Recipe PNG download invalid');
  }
  await page.screenshot({
    path: path.join(PLAYABLE_CHECK_DIR, 'recipe-result.png')
  });
  await page.locator('.actions .secondary').click();
  await page.locator('[data-phase="quiz"]').waitFor();
  assert((await page.locator('.count').innerText()).startsWith('1 '), 'Replay did not reset quiz');
  return {
    scope: 'answer five questions,measured recipe,PNG export,reset',
    native_album_verified: false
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
  const report={id:"09",locale:"en",ok:true,elapsed_ms:Date.now()-started,scope:'first frame and authored gameplay checks',details:result||null,physical_device_verified:false};
  fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify(report,null,2));return report;
 }catch(e){fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify({id:"09",locale:"en",ok:false,error:String(e),page_errors:errors},null,2));throw e;}finally{page.off('pageerror',onError);}
};
