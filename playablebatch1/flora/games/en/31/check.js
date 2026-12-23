// Runner owns navigation and viewport. Evidence stays outside delivery files.

module.exports = async page => {
  page.setDefaultTimeout(1500);
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  await page.locator('html[data-scene-ready="true"]').waitFor({
    state: 'attached',
    timeout: 7000
  });
  if ((await page.locator('#cookie-grid button').count()) !== 6) throw new Error('Six cookies required');
  await page.screenshot({
    path: ".preview/initial.png"
  });
  await page.locator('#cookie-grid button').first().click({
    timeout: 1500
  });
  await page.locator('#reveal-actions').waitFor({
    state: 'visible',
    timeout: 4000
  });
  if (!(await page.locator('#fortune-message').textContent()).trim()) throw new Error('Fortune missing');
  await page.screenshot({
    path: ".preview/gameplay.png"
  });
  await page.locator('#back-button').click({
    timeout: 1500
  });
  if (!(await page.locator('#tray-view').isVisible())) throw new Error('Return to tray failed');
  if (errors.length) throw new Error(errors.join('\n'));
  return {
    ok: true,
    screenshots: [".preview/initial.png", ".preview/gameplay.png"]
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
      id: "31",
      locale: "en",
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
      id: "31",
      locale: "en",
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
