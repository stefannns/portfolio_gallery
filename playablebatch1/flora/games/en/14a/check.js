// Runner owns navigation and viewport. Evidence stays outside delivery files.

module.exports = async function check(page) {
  const stage = page.locator('.stage');
  const phase = p => page.waitForFunction(v => document.querySelector('main')?.dataset.phase === v, p, {
    polling: 25,
    timeout: 12500
  });
  const expect = async (n, slots) => {
    if ((await stage.getAttribute('data-hits')) !== String(n) || (await page.locator('.slot').count()) !== slots) throw new Error('Unexpected progress at ' + n);
  };
  const tap = async locator => {
    const b = await locator.boundingBox();
    if (!b) throw new Error('Missing action');
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  };
  await page.waitForSelector('[data-ready="true"]');
  await expect(0, 2);
  await page.screenshot({
    path: ".preview/opening.png",
    timeout: 10000
  });
  if ((await stage.locator('h1,.opening,.ending').count()) || !/0.*50/.test(await stage.locator('.counter').getAttribute('aria-label'))) throw Error('The game must open directly on the live HUD');
  await tap(page.locator('.throw'));
  await phase('react');
  await expect(1, 2);
  if ((await stage.getAttribute('data-score')) !== '1') throw Error('First tap must land paper');
  await page.waitForSelector('[data-phase="react"][data-pose="flinch"]');
  await page.screenshot({
    path: ".preview/first-hit.png",
    timeout: 10000
  });
  await phase('warn');
  await page.screenshot({
    path: ".preview/warning.png",
    timeout: 10000
  });
  await tap(page.locator('.slot').nth(0));
  await expect(1, 2);
  await tap(page.locator('.throw'));
  await phase('caught');
  if ((await stage.getAttribute('data-hits')) !== '1') throw Error('Warning throw counted as a hit');
  if ((await stage.getAttribute('data-score')) !== '1') throw Error('Warning throw awarded points');
  if ((await stage.getAttribute('data-pose')) !== 'angry') throw Error('Caught reaction missing');
  await page.screenshot({
    path: ".preview/caught.png",
    timeout: 10000
  });
  await tap(page.locator('.ending button'));
  await phase('walk');
  await expect(0, 2);
  await tap(page.locator('.throw'));
  await phase('react');
  await phase('walk');
  await tap(page.locator('.throw'));
  await phase('react');
  await expect(2, 3);
  if ((await stage.getAttribute('data-pose')) !== 'stumble') throw Error('Second comic pose missing');
  await tap(page.locator('.slot').nth(2));
  await page.screenshot({
    path: ".preview/first-unlock.png",
    timeout: 10000
  });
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
      id: "14a",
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
      id: "14a",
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
