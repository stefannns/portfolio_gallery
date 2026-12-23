
function checkAssert(value,message){if(!value){const error=new Error(message||'Assertion failed');error.name='AssertionError';throw error;}}
checkAssert.ok=checkAssert;
checkAssert.equal=(a,b,message)=>checkAssert(Object.is(a,b),message||'Values differ');
checkAssert.notEqual=(a,b,message)=>checkAssert(!Object.is(a,b),message||'Values unexpectedly equal');
checkAssert.match=(value,pattern,message)=>checkAssert(pattern.test(value),message||'Value did not match pattern');
function captureBytesEqual(a,b){
 if(typeof a==='string'||typeof b==='string')throw new Error('Screenshot filenames or unsupported strings cannot prove visual change');
 if(!a||!b||!Number.isInteger(a.length)||!Number.isInteger(b.length))throw new Error('Runner did not return screenshot bytes for visual comparison');
 if(a.length!==b.length)return false;for(let n=0;n<a.length;n++)if(a[n]!==b[n])return false;return true;
}
// Runner owns navigation and viewport. Evidence stays outside delivery files.

module.exports = async (page, ctx = {}) => {
  const assert = checkAssert;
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
    path: ".preview/completed.png"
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
module.exports = async (page, ctx = {}) => {
  const errors = [],
    onError = e => errors.push(String(e));
  page.on('pageerror', onError);
  const started = Date.now();
  let result;
  try {
    await page.waitForFunction(() => document.getElementById('root')?.childElementCount > 0, null, {
      timeout: 8000
    });
    await page.screenshot({
      path: ".preview/first-frame.png"
    });
    result = await PLAYABLE_GAMEPLAY_CHECK(page, ctx);
    if (errors.length) throw Error(errors.join('\n'));
    await page.screenshot({
      path: ".preview/after-action.png"
    });
    const report = {
      id: "37",
      locale: "ja",
      ok: true,
      elapsed_ms: Date.now() - started,
      scope: 'first frame and authored gameplay checks',
      details: result || null,
      physical_device_verified: false
    };
    console.log("CHECK_REPORT " + JSON.stringify(report));
    return report;
  } catch (e) {
    console.log("CHECK_REPORT " + JSON.stringify({
      id: "37",
      locale: "ja",
      ok: false,
      error: String(e),
      page_errors: errors
    }));
    throw e;
  } finally {
    try {
      page.off('pageerror', onError);
    } catch (cleanupError) {}
  }
};
