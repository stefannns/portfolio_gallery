// Runner owns navigation and viewport. Evidence stays outside delivery files.

module.exports = async page => {
  page.setDefaultTimeout(1500);
  const errors = [];
  const onError = e => errors.push(String(e));
  page.on('pageerror', onError);
  await page.waitForSelector('.game[data-ready="true"]', {
    timeout: 5000
  });
  const selected = () => page.locator('#pieces button[aria-pressed="true"]').evaluateAll(es => es.map(e => e.dataset.item).join(','));
  const initial = await selected();
  await page.locator('[data-item="bee"]').click({
    timeout: 1500
  });
  await page.waitForFunction(() => document.querySelector('[data-item="bee"]').getAttribute('aria-pressed') === 'true', null, {
    timeout: 3000
  });
  if ((await selected()) === initial) throw Error('Equip did not change outfit');
  await page.screenshot({
    path: ".preview/playing.png"
  });
  await page.locator('#undo').click({
    timeout: 1500
  });
  await page.waitForFunction(() => document.querySelector('[data-item="bee"]').getAttribute('aria-pressed') === 'false', null, {
    timeout: 3000
  });
  if ((await selected()) !== initial) throw Error('Undo did not restore outfit');
  await page.locator('#shuffle').click({
    timeout: 1500
  });
  await page.waitForFunction(() => document.querySelectorAll('#pieces button[aria-pressed="true"]').length > 0, null, {
    timeout: 3000
  });
  await page.locator('#reset').click({
    timeout: 1500
  });
  await page.waitForFunction(() => document.querySelectorAll('#pieces button[aria-pressed="true"]').length === 0, null, {
    timeout: 3000
  });
  if (errors.length) throw Error(errors.join('\n'));
  page.removeListener('pageerror', onError);
  return {
    script_ok: true,
    flow: 'equip, undo, randomize, reset',
    native_album: 'requires host JSB'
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
      id: "29",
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
      id: "29",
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
