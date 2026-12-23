async function checkGameplay(page, checkRecord) {
  const game = page.locator('.game');
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.waitForFunction(() => document.querySelector('.timing-ring')?.dataset.ready === 'true' && document.querySelector('.game')?.dataset.ballPhase === 'incoming', null, {
      timeout: 6000
    });
    const name = await game.getAttribute('data-ball-kind');
    const sport = page.getByRole('button', {
      name,
      exact: true
    });
    await sport.click();
    if (attempt === 0) {
      await page.screenshot({
        path: '.preview/check-playing.png'
      });
      checkRecord.screenshots.push('.preview/check-playing.png');
    }
    await page.waitForTimeout(390);
    if ((await game.getAttribute('data-last-hit')) === name) return {
      ok: true,
      hit: name
    };
  }
  throw Error('Matching the ball did not produce a hit');
}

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
