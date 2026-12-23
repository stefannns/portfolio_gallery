// Use the supplied game page; assertions follow state rather than localized copy.
async function checkGameplay(page, checkRecord) {
  const errors = [],
    onError = error => errors.push(String(error));
  page.on('pageerror', onError);
  const report = {
    game: '121 friends_tilt_pick',
    questions: 5,
    choices: [],
    winnerTested: false,
    replayTested: false
  };
  const assert = (value, message) => {
    if (!value) throw Error(report.game + ': ' + message);
  };
  const waitQuestion = number => page.waitForFunction(expected => {
    const numbers = document.querySelector('.count')?.textContent.match(/\d+/g)?.map(Number);
    return numbers?.[0] === expected && numbers?.[1] === 5;
  }, number, {
    timeout: 4500
  });
  try {
    await page.locator('#root .fit').waitFor({
      state: 'visible'
    });
    assert((await page.locator('.choice').count()) === 2, 'Expected two friend choices; verify that the correct package is loaded.');
    assert((await page.locator('.shutter,.strip-view').count()) === 0, 'A camera-game page was loaded instead of Tilt Pick.');
    await waitQuestion(1);
    await page.screenshot({
      path: ".preview/check-initial.png"
    });
    checkRecord.screenshots.push(".preview/check-initial.png");
    const names = await page.locator('.choice').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')));
    assert(names.every(Boolean), 'Both friends need accessible names.');
    for (let question = 1; question <= 5; question++) {
      await waitQuestion(question);
      const pair = await page.locator('.choice').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')));
      assert(JSON.stringify(pair) === JSON.stringify(names), 'The two friends changed during the five questions.');
      const side = question <= 3 ? 'left' : 'right';
      report.choices.push(side);
      await page.locator('.choice.' + side).click();
    }
    await page.locator('.modal:not([hidden])').waitFor({
      state: 'visible',
      timeout: 4500
    });
    assert((await page.locator('.result .value').textContent()).trim() === names[0], 'Final winner must reflect all five choices, not just the last one.');
    report.winnerTested = true;
    await page.screenshot({
      path: ".preview/check-result.png"
    });
    checkRecord.screenshots.push(".preview/check-result.png");
    await page.locator('.result button').click();
    await waitQuestion(1);
    await page.locator('.modal').waitFor({
      state: 'hidden'
    });
    const replayPair = await page.locator('.choice').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')));
    assert(JSON.stringify(replayPair) === JSON.stringify(names), 'The two friends changed on replay.');
    report.replayTested = true;
    await page.screenshot({
      path: ".preview/check-interaction.png"
    });
    checkRecord.screenshots.push(".preview/check-interaction.png");
    assert(errors.length === 0, errors.join('\n'));
    report.ok = true;
    return report;
  } finally {
    checkRecord.details = {
      ...report,
      pageErrors: errors
    };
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
