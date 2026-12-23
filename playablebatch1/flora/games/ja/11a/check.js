// Runner owns navigation and viewport. Evidence stays outside delivery files.
let PLAYABLE_CHECK_DIR;
'use strict';
module.exports = async (page, ctx = {}) => {
  page.setDefaultTimeout(1500);
  await page.locator('html[data-scene-ready="true"]').waitFor({
    state: 'visible',
    timeout: 8000
  });
  await page.screenshot({
    path: ".preview/initial.png",
    timeout: 10000
  });
  await page.locator('#stage[data-state="playing"]').waitFor({
    state: 'visible',
    timeout: 1000
  });
  let submitted = 0;
  for (let step = 0; step < 5; step++) {
    if ((await page.locator('#stage').getAttribute('data-state')) === 'result') break;
    const round = Number(await page.locator('#stage').getAttribute('data-round'));
    const mistakes = Number(await page.locator('#stage').getAttribute('data-mistakes'));
    await page.locator('#gallery .portrait').first().click({
      timeout: 1500
    });
    if (!(await page.locator('#confirm').isEnabled())) throw Error('Selection did not enable confirmation');
    if (submitted === 0) await page.screenshot({
      path: ".preview/gameplay.png",
      timeout: 10000
    });
    await page.locator('#confirm').click({
      timeout: 1500
    });
    submitted++;
    const state = await page.locator('#stage').getAttribute('data-state');
    if (state === 'result') break;
    const solved = await page.locator('#stage').getAttribute('data-solved');
    const after = Number(await page.locator('#stage').getAttribute('data-mistakes'));
    if (solved === 'true') {
      await page.locator(round === 3 ? '#stage[data-state="result"]' : `#stage[data-round="${round + 1}"]`).waitFor({
        state: 'visible',
        timeout: 11000
      });
    } else if (after !== mistakes + 1) throw Error('Submission did not advance game state');
  }
  await page.locator('#stage[data-state="result"]').waitFor({
    state: 'visible',
    timeout: 1000
  });
  const outcome = await page.locator('#stage').getAttribute('data-outcome');
  if (outcome === 'failed' && Number(await page.locator('#stage').getAttribute('data-mistakes')) !== 2) throw Error('Failure must occur on the second mistake');
  if (!['failed', 'success'].includes(outcome)) throw Error('Missing result');
  await page.screenshot({
    path: ".preview/result.png",
    timeout: 10000
  });
  // Wait for the 450ms protection against submit/replay double-tap.
  await new Promise(resolve => setTimeout(resolve, 460));
  await page.locator('#replay').click({
    timeout: 1500
  });
  await page.locator('#stage[data-state="playing"][data-round="1"][data-mistakes="0"]').waitFor({
    state: 'visible',
    timeout: 1000
  });
  if ((await page.locator('#feedback').textContent({
    timeout: 1500
  })).trim()) throw Error('Idle feedback should not expose the mistake counter');
  return {
    submitted,
    outcome,
    restart: true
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
      id: "11a",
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
      id: "11a",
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
