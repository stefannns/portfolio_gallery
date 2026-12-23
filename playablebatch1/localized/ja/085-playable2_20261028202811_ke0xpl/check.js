// Gate 3: exercise actual input and assert a game-specific state change.
async function checkGameplay(page, checkRecord) {
  const errors = [];
  const onError = error => errors.push(String(error));
  page.on('pageerror', onError);
  const assert = (value, message) => {
    if (!value) throw Error(message);
  };
  async function box(selector) {
    const item = page.locator(selector).first();
    await item.waitFor({
      state: 'visible',
      timeout: 6000
    });
    const rect = await item.boundingBox();
    assert(rect && rect.width > 30 && rect.height > 30, 'Missing game surface: ' + selector);
    return rect;
  }
  async function tap(selector, x, y) {
    const b = await box(selector);
    await page.mouse.click(b.x + b.width * x, b.y + b.height * y);
  }
  async function drag(selector, points) {
    const b = await box(selector);
    await page.mouse.move(b.x + b.width * points[0][0], b.y + b.height * points[0][1]);
    await page.mouse.down();
    for (const [x, y] of points.slice(1)) await page.mouse.move(b.x + b.width * x, b.y + b.height * y, {
      steps: 12
    });
    await page.mouse.up();
  }
  async function circle(selector, cx, cy, rx, ry) {
    const points = Array.from({
      length: 41
    }, (_, i) => {
      const a = i / 40 * Math.PI * 2;
      return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry];
    });
    await drag(selector, points);
  }
  try {
    await page.waitForSelector('#root', {
      timeout: 5000
    });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(500);
    await page.screenshot({
      path: ".preview/check-initial.png"
    });
    checkRecord.screenshots.push(".preview/check-initial.png");
    await page.waitForFunction(() => !document.querySelector('.load-state'));
    await circle('.photo-zone canvas', .50, .50, .25, .25);
    await page.waitForFunction(() => !document.querySelector('.make-button').disabled, null, {
      timeout: 3000
    });
    await page.locator('.make-button').click();
    await page.waitForFunction(() => document.querySelector('.photo-toy').dataset.stage === 'active' && Number(document.querySelector('.photo-zone canvas').dataset.vertices) > 50, null, {
      timeout: 5000
    });
    await drag('.photo-zone canvas', [[.50, .50], [.70, .42], [.38, .62]]);
    await page.waitForFunction(() => Number(document.querySelector('.photo-zone canvas').dataset.peakDeformation) > 0, null, {
      timeout: 3000
    });
    await page.waitForTimeout(150);
    await page.screenshot({
      path: ".preview/check-gameplay.png"
    });
    checkRecord.screenshots.push(".preview/check-gameplay.png");
    assert(!errors.length, errors.join('\n'));
    return {
      ok: true,
      screenshots: [".preview/check-initial.png", ".preview/check-gameplay.png"]
    };
  } finally {
    try { page.off('pageerror', onError); } catch { checkRecord.cleanupFailed = true; }
  }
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
