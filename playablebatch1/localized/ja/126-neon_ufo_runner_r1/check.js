/*
 * Playwright check for Neon UFO Run.
 * The runner supplies an already-open page at the playable panel size;
 * we never navigate or resize and only inspect/interact with the game.
 */
async function checkGameplay(page, checkRecord) {
  const app = page.locator('.app');
  const canvas = page.locator('.app canvas');
  await canvas.waitFor({
    state: 'attached',
    timeout: 8000
  });
  await page.waitForFunction(() => document.querySelector('.app')?.getAttribute('data-phase') === 'idle', null, {
    timeout: 5000
  });

  /* First gesture starts the run (standalone runner; in FYP the host sends playable-active). */
  const box = await canvas.boundingBox();
  if (!box) throw new Error('canvas has no layout box');
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) {
    await page.mouse.move(cx + i * 14, cy - i * 9, {
      steps: 2
    });
    await page.waitForTimeout(60);
  }
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector('.app')?.getAttribute('data-phase') === 'play', null, {
    timeout: 5000
  });

  /* Auto flight + auto lasers should accumulate distance and shots. */
  await page.waitForFunction(() => Number(document.querySelector('.app')?.getAttribute('data-distance') || 0) > 24, null, {
    timeout: 8000
  });
  await page.waitForFunction(() => Number(document.querySelector('.app')?.getAttribute('data-shots') || 0) > 0, null, {
    timeout: 6000
  });
  const hullPips = await page.locator('.hud .pip').count();
  const heatBar = await page.locator('.hud .heat .bar i').count();
  if (hullPips !== 3) throw new Error(`expected 3 hull pips, got ${hullPips}`);
  if (heatBar !== 1) throw new Error('laser heat bar missing');
  const evidence = {
    phase: await app.getAttribute('data-phase'),
    distance: Number(await app.getAttribute('data-distance')),
    shots: Number(await app.getAttribute('data-shots')),
    kills: Number(await app.getAttribute('data-kills')),
    hullPips
  };
  await page.screenshot({
    path: ".preview/check-neon-ufo-run-play.png"
  });
  checkRecord.screenshots.push(".preview/check-neon-ufo-run-play.png");
  return {
    ok: true,
    evidence
  };
}
;

module.exports = async function check(page) {
  const report = { ok: false, screenshots: [] };
  const pageErrors = [];
  const onPageError = error => pageErrors.push(String(error));
  page.on('pageerror', onPageError);
  try {
    await page.waitForFunction(() => {
      const root = document.getElementById('root');
      return root && [...root.querySelectorAll('canvas,svg,img,button,input,section,div,main')].some(node => {
        const r = node.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
    }, null, { timeout: 8500 });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: '.preview/initial.png' });
    report.screenshots.push('.preview/initial.png');
    report.gameplay = await checkGameplay(page, report);
    if (report.gameplay?.ok !== true) throw new Error('Gameplay assertion failed');
    await page.screenshot({ path: '.preview/gameplay.png' });
    report.screenshots.push('.preview/gameplay.png');
    if (pageErrors.length) throw new Error(pageErrors.join('\n'));
    report.ok = true;
    return report;
  } catch (error) {
    report.error = String(error?.message ?? error);
    throw error;
  } finally {
    try { page.off('pageerror', onPageError); } catch { report.cleanupFailed = true; }
    if (pageErrors.length) report.pageErrors = pageErrors;
    try { console.log('CHECK_REPORT ' + JSON.stringify(report)); } catch (diagnosticError) {
      if (report.ok) throw diagnosticError;
    }
  }
};
