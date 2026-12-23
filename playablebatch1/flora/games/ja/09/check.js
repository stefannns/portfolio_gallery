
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
  assert(png.startsWith('data:image/png;base64,iVBORw0KGgo') && png.length > 1000, 'Recipe canvas export invalid');
  if (!(await page.evaluate(() => typeof window.tt?.saveDataURL === 'function'))) {
    const [download] = await Promise.all([page.waitForEvent('download', {
      timeout: 7000
    }), save.click()]);
    assert(/\.png$/i.test(download.suggestedFilename()), 'Recipe download filename invalid');
    assert((await download.failure()) === null, 'Browser recipe download failed');
  }
  await page.screenshot({
    path: ".preview/recipe-result.png"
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
      id: "09",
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
      id: "09",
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
