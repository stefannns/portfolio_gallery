// Runner owns navigation and viewport. Evidence stays outside delivery files.
let PLAYABLE_CHECK_DIR;
module.exports = async (page, ctx = {}) => {
  const assert = require('node:assert/strict');
  await page.locator('[data-qa=start]').waitFor({
    timeout: 6000
  });
  await page.locator('[data-qa=start]').click();
  await page.locator('[data-qa=board]').waitFor();
  const progress = page.locator('[data-qa=progress]');
  assert((await progress.innerText()).startsWith('0/'));
  await page.locator('[data-qa=hint]').click();
  await page.locator('.hint-mark').first().waitFor({
    state: 'attached'
  });
  assert((await progress.innerText()).startsWith('0/'), 'Hint must not complete word');
  const words = await page.locator('.slot-reserve').allTextContents();
  for (const word of words) {
    const path = await page.locator('[data-qa=board]').evaluate((board, word) => {
      const cells = [...board.querySelectorAll('.cell')],
        letters = Array.from(word),
        val = (r, c) => cells.find(e => +e.dataset.row === r && +e.dataset.col === c)?.textContent;
      for (let r = 0; r < 6; r++) for (let c = 0; c < 6; c++) for (const [dr, dc] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) if (letters.every((x, i) => val(r + dr * i, c + dc * i) === x)) return [[r, c], [r + dr * (letters.length - 1), c + dc * (letters.length - 1)]];
      return null;
    }, word);
    assert(path, 'Configured word must be present: ' + word);
    const boxes = [];
    for (const [r, c] of path) boxes.push(await page.locator(`.cell[data-row="${r}"][data-col="${c}"]`).boundingBox());
    await page.mouse.move(boxes[0].x + boxes[0].width / 2, boxes[0].y + boxes[0].height / 2);
    await page.mouse.down();
    await page.mouse.move(boxes[1].x + boxes[1].width / 2, boxes[1].y + boxes[1].height / 2, {
      steps: 8
    });
    await page.mouse.up();
  }
  await page.locator('[data-qa=replay]').waitFor({
    timeout: 6000
  });
  assert((await page.locator('#reading-phrase').innerText()).length > 0, 'Result phrase missing');
  await page.screenshot({
    path: require('node:path').join(PLAYABLE_CHECK_DIR, 'completed.png')
  });
  await page.locator('[data-qa=replay]').click();
  await page.locator('[data-qa=board]').waitFor();
  assert((await progress.innerText()).startsWith('0/'), 'Replay must clear progress');
  return {
    scope: 'start,hint,solve configured word paths with real pointer,completion,replay',
    word_count: words.length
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
  const report={id:"37",locale:"ja",ok:true,elapsed_ms:Date.now()-started,scope:'first frame and authored gameplay checks',details:result||null,physical_device_verified:false};
  fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify(report,null,2));return report;
 }catch(e){fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify({id:"37",locale:"ja",ok:false,error:String(e),page_errors:errors},null,2));throw e;}finally{page.off('pageerror',onError);}
};
