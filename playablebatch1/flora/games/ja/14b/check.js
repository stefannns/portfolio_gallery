// Runner owns navigation and viewport. Evidence stays outside delivery files.

// Contract: the runner has already opened the game; this script never navigates or resizes.
// Screenshots are written only when PREVIEW_SCREENSHOT names a file in an existing directory.
module.exports = async function check(page) {
  const game = page.locator('#root .game');
  await game.waitFor();
  if (!(await game.locator('.scene image').count())) throw new Error('Actors missing from first frame');
  if (await game.locator('.progress, .part, .track').count()) throw new Error('Keys/Screen/Power bars are still on screen');
  const punch = game.locator('button.punch');
  if ((await game.locator('button').count()) !== 1 || !(await punch.isVisible())) throw new Error('Expected exactly one PUNCH button');
  await page.screenshot({
    path: ".preview/first.png",
    timeout: 10000
  });
  // pressing the scene itself must not start anything: the button is the only control
  const box = await game.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * .5);
  await page.mouse.down();
  await page.waitForTimeout(250);
  await page.mouse.up();
  if ((await game.getAttribute('data-mode')) !== 'ready') throw new Error('Scene press started the round');
  const pb = await punch.boundingBox();
  await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
  await page.mouse.down();
  await page.waitForSelector('.game[data-mode="playing"][data-held="true"]');
  await page.waitForFunction(() => Number(document.querySelector('.game').dataset.hits) > 0);
  await page.waitForSelector('.game[data-cat="CAT_PUNCH"]');
  await page.screenshot({
    path: ".preview/punch.png",
    timeout: 10000
  });
  // let go while he still faces the slide (a script cannot be relied on to react inside the 0.18 s after the "!"), then wait for the glance
  await page.mouse.up();
  const kept = await game.getAttribute('data-hits');
  await page.waitForSelector('.game[data-gaze="warning"]');
  if ((await game.getAttribute('data-cat')) !== 'CAT_INNOCENT') throw new Error('Cat did not drop to the innocent pose on release');
  if ((await game.getAttribute('data-boss')) !== 'BOSS_GLANCE') throw new Error('Warning should be the side glance');
  await page.screenshot({
    path: ".preview/warning.png",
    timeout: 10000
  });
  // let go in time: he only glances, never leans in, and goes back to the slide
  await page.waitForFunction(() => {
    const d = document.querySelector('.game').dataset;
    if (d.boss === 'BOSS_WATCH') throw new Error('Lean-in stare shown without a catch');
    return d.gaze === 'talk';
  });
  if ((await game.getAttribute('data-mode')) !== 'playing' || (await game.getAttribute('data-hits')) !== kept) throw new Error('Damage was not kept after a safe release');
  await page.screenshot({
    path: ".preview/innocent.png",
    timeout: 10000
  });
  // keep punching through the next warning: caught, and only now the lean-in stare
  await page.mouse.down();
  await page.waitForSelector('.game[data-mode="caught"][data-boss="BOSS_WATCH"]');
  await page.mouse.up();
  const retry = game.locator('button.retry');
  await retry.waitFor();
  await page.screenshot({
    path: ".preview/caught.png",
    timeout: 10000
  });
  await retry.click();
  if ((await game.getAttribute('data-mode')) !== 'ready' || (await game.getAttribute('data-hits')) !== '0' || (await game.getAttribute('data-damage')) !== '0') throw new Error('Retry did not reset round');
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
      id: "14b",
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
      id: "14b",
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
