// Runner owns navigation and viewport. Evidence stays outside delivery files.
let PLAYABLE_CHECK_DIR;
// The platform owns navigation and viewport. Check real input and visible progress.
module.exports = async page => {
  await page.waitForSelector('.sheet[data-state="playing"]', {
    timeout: 6000
  });
  await page.waitForFunction(() => [...document.images].every(im => im.complete && im.naturalWidth > 0));
  const sheet = page.locator('.sheet');
  if ((await sheet.getAttribute('data-theme')) !== 'classroom') throw new Error('Must begin with the classroom');
  if ((await page.locator('.hold').count()) !== 2) throw new Error('Both hold actions must be available');
  await page.screenshot({
    path: ".preview/initial.png"
  });
  await page.waitForSelector('.sheet[data-watch="idle"]', {
    timeout: 6000
  });
  const action = page.locator('[data-action="eat"]');
  const before = Number(await action.locator('[role="progressbar"]').getAttribute('aria-valuenow'));
  const box = await action.boundingBox();
  if (!box) throw new Error('Eat action is not visible');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  try {
    await page.waitForFunction(previous => Number(document.querySelector('[data-action="eat"] [role="progressbar"]').getAttribute('aria-valuenow')) > previous, before, {
      timeout: 1200
    });
    await page.screenshot({
      path: ".preview/gameplay.png"
    });
  } finally {
    await page.mouse.up();
  }
  if ((await sheet.getAttribute('data-state')) !== 'playing') throw new Error('Safe input should not end the game');
  if ((await action.getAttribute('aria-pressed')) !== 'false') throw new Error('Release must stop eating');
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
      id: "14",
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
      id: "14",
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
