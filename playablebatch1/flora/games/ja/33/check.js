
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
let PLAYABLE_CHECK_DIR;
const assert = checkAssert;
module.exports = async page => {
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
    path: ".preview/initial.png"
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
    path: ".preview/gameplay.png"
  });
  await viewer.click();
  await viewer.waitFor({
    state: 'detached'
  });
  assert.equal(await house.getAttribute('data-count'), '1');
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
      id: "33",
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
      id: "33",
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
