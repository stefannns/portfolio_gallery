async function waitForScene(page) {
  await page.waitForFunction(() => {
    const c = document.querySelector('#root canvas[data-rendered="true"]');
    return c && c.width > 0 && c.height > 0 && !c.getContext('webgl2').isContextLost();
  });
}
// Supplied platform page and context; never navigate or change its viewport.
async function checkGameplay(page, checkRecord) {
  const errors = [];
  const onError = e => errors.push(String(e));
  page.on('pageerror', onError);
  await page.locator('#root .fit').waitFor({
    state: 'visible'
  });
  await waitForScene(page);
  await page.screenshot({
    path: ".preview/check-initial.png"
  });
  checkRecord.screenshots.push(".preview/check-initial.png");
  async function drag(selector, x1, y1, x2, y2) {
    const b = await page.locator(selector).boundingBox();
    await page.mouse.move(b.x + b.width * x1, b.y + b.height * y1);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * x2, b.y + b.height * y2, {
      steps: 12
    });
    await page.mouse.up();
  }
  await page.keyboard.down('Space');
  await page.waitForFunction(() => Number(document.querySelector('#root').dataset.growth) > .25);
  await page.keyboard.up('Space');
  await waitForScene(page);
  await page.screenshot({
    path: ".preview/check-interaction.png"
  });
  checkRecord.screenshots.push(".preview/check-interaction.png");
  try { page.off('pageerror', onError); } catch { checkRecord.cleanupFailed = true; }
  if (errors.length) throw Error(errors.join('\n'));
  return {
    ok: true,
    screenshots: [".preview/check-initial.png", ".preview/check-interaction.png"]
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
