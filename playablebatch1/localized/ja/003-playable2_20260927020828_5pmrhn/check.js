// Platform Gate 3 contract: no navigation or viewport changes.
async function checkGameplay(page, checkRecord) {
  const errors = [];
  const onError = error => errors.push(String(error));
  page.on('pageerror', onError);
  await page.waitForSelector('#root', {
    timeout: 4000
  });
  await page.waitForTimeout(500);
  await page.screenshot({
    path: ".preview/check-initial.png"
  });
  checkRecord.screenshots.push(".preview/check-initial.png");
  const size = await page.evaluate(() => ({
    w: innerWidth,
    h: innerHeight
  }));
  const x = size.w * .5,
    y = size.h * .52;
  const points = await page.locator('svg g').evaluateAll(groups => groups.map(group => {
    const circle = group.querySelector('circle');
    if (!circle) return null;
    const r = circle.getBoundingClientRect();
    return {
      x: r.x + r.width / 2,
      y: r.y + r.height / 2
    };
  }).filter(Boolean));
  if (points.length < 2) throw Error('Puzzle nodes were not rendered');
  await page.mouse.move(points[0].x, points[0].y);
  await page.mouse.down();
  await page.mouse.move(points[1].x, points[1].y, {
    steps: 16
  });
  await page.mouse.up();
  await page.waitForTimeout(650);
  await page.screenshot({
    path: ".preview/check-gameplay.png"
  });
  checkRecord.screenshots.push(".preview/check-gameplay.png");
  try { page.off('pageerror', onError); } catch { checkRecord.cleanupFailed = true; }
  if (errors.length) throw Error(errors.join('\n'));
  return {
    ok: true,
    screenshots: [".preview/check-initial.png", ".preview/check-gameplay.png"]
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
