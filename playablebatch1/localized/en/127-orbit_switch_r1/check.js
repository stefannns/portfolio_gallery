async function checkGameplay(page, checkRecord) {
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  const canvas = page.locator('.orbit-game canvas');
  await canvas.waitFor({
    state: 'visible'
  });
  const expect = async (key, value) => {
    await page.waitForFunction(({
      key,
      value
    }) => document.querySelector('.orbit-game canvas')?.dataset[key] === value, {
      key,
      value
    });
  };
  if ((await canvas.getAttribute('data-phase')) !== 'waiting') throw new Error('Game must initially wait');
  await canvas.click();
  await expect('phase', 'playing');
  const before = await canvas.getAttribute('data-lane');
  await canvas.click();
  await expect('lane', before === '1' ? '-1' : '1');
  await expect('phase', 'lost');
  await page.waitForTimeout(700);
  await page.locator('.replay').click();
  await expect('phase', 'playing');
  if ((await canvas.getAttribute('data-score')) !== '0') throw new Error('Replay did not reset score');
  if (errors.length) throw new Error(errors.join('\n'));
  await page.screenshot({
    path: ".preview/check-orbit-replay.png"
  });
  checkRecord.screenshots.push(".preview/check-orbit-replay.png");
  return {
    ok: true,
    checks: ['first frame', 'start', 'inside/outside switch', 'pin failure', 'replay reset'],
    errors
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
