// Runner owns navigation and viewport. Evidence stays outside delivery files.

module.exports = async page => {
  page.setDefaultTimeout(1500);
  const errors = [];
  const onError = e => errors.push(String(e));
  page.on('pageerror', onError);
  await page.waitForSelector('#stage[data-visual-ready="true"]', {
    timeout: 12000
  });
  const before = await page.locator('#stage').getAttribute('data-state', {
    timeout: 1000
  });
  await page.locator('#spin').click({
    timeout: 1500
  });
  await page.waitForFunction(() => document.querySelector('#stage').dataset.state === 'spinning', null, {
    timeout: 1500
  });
  await page.screenshot({
    path: ".preview/playing.png"
  });
  await page.waitForSelector('#result:not([hidden])', {
    timeout: 9000
  });
  const result = await page.locator('#result-label').innerText({
    timeout: 1000
  });
  if (!result.trim() || before === 'result') throw Error('Spin did not produce a new visible result');
  await page.locator('#back').click({
    timeout: 1500
  });
  await page.waitForSelector('#result[hidden]', {
    state: 'attached',
    timeout: 1500
  });
  if (await page.locator('#spin').isDisabled()) throw Error('Return did not unlock spin');
  await page.locator('#edit').click({
    timeout: 1500
  });
  await page.waitForSelector('#options[open]', {
    timeout: 1000
  });
  await page.locator('#options button[type="submit"]').click({
    timeout: 1500
  });
  await page.waitForSelector('#options:not([open])', {
    state: 'attached',
    timeout: 2000
  });
  if (errors.length) throw Error(errors.join('\n'));
  page.removeListener('pageerror', onError);
  return {
    script_ok: true,
    result,
    flow: 'spin, result, back, edit, save'
  };
};

// V3 gate wrapper: the company runner owns the page and viewport.
const checkGameplay = module.exports;
module.exports = async (page, ctx) => {
  const gateErrors = [];
  const onGateError = error => gateErrors.push(String(error));
  page.on('pageerror', onGateError);
  await page.waitForFunction(() => {
    const root = document.getElementById('root');
    return root && root.childElementCount > 0;
  }, null, {
    timeout: 6000
  });
  await page.screenshot({
    path: ".preview/gate-initial.png",
    timeout: 4000
  });
  const result = await checkGameplay(page, ctx);
  if (gateErrors.length) throw new Error(gateErrors.join('\n'));
  await page.screenshot({
    path: ".preview/gate-after.png",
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
      id: "30",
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
      id: "30",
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
