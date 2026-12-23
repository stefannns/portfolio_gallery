async function checkGameplay(page, checkRecord) {
  const canvas = page.locator('.scene canvas');
  await canvas.waitFor({
    state: 'visible'
  });
  await page.locator('[data-tool="Scissors"]').click();
  await page.locator('[data-tool="Scissors"].active').waitFor();
  const box = await canvas.boundingBox();
  const before = await canvas.evaluate(c => c.toDataURL());
  await page.mouse.move(box.x + box.width * .23, box.y + box.height * .50);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * .77, box.y + box.height * .50, {
    steps: 18
  });
  await page.screenshot({
    path: '.preview/check-playing.png'
  });
  checkRecord.screenshots.push('.preview/check-playing.png');
  await page.mouse.up();
  await page.waitForTimeout(190);
  if (before === (await canvas.evaluate(c => c.toDataURL()))) throw Error('Hair was unchanged after cutting');
  await page.locator('.guide.hidden').waitFor({
    state: 'attached'
  });
  return {
    ok: true,
    action: 'Selected scissors and cut across hair'
  };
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
