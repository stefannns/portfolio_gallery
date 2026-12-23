// Runner owns navigation and viewport. Evidence stays outside delivery files.

module.exports = async page => {
  page.setDefaultTimeout(1500);
  const assert = (v, m) => {
    if (!v) throw Error(m);
  };
  const game = page.locator('#game'),
    board = page.locator('#board');
  await game.waitFor({
    state: 'attached',
    timeout: 5000
  });
  assert((await game.getAttribute('data-demo')) === 'false', 'Standalone must enter real room without a standby step');
  async function place(id, x, y, rotation = 0) {
    const before = Number(await game.getAttribute('data-placed'));
    await page.locator('[data-tray="' + id + '"]').press('Enter', {
      timeout: 1000
    });
    let turns = (rotation - (id === 'chair' ? 3 : 0) + 4) % 4;
    for (let n = 0; n < turns; n++) await board.press('r', {
      timeout: 1000
    });
    for (let n = 0; n < Math.abs(x - 2); n++) await board.press(x > 2 ? 'ArrowRight' : 'ArrowLeft', {
      timeout: 1000
    });
    for (let n = 0; n < Math.abs(y - 2); n++) await board.press(y > 2 ? 'ArrowDown' : 'ArrowUp', {
      timeout: 1000
    });
    if (x === 2 && y === 2) {
      await board.press('ArrowRight', {
        timeout: 1000
      });
      await board.press('ArrowLeft', {
        timeout: 1000
      });
    }
    await board.press('Enter', {
      timeout: 1000
    });
    assert(Number(await game.getAttribute('data-placed')) === before + 1, 'Placement did not add ' + id);
  }
  const rooms = [[['desk', 4, 2, 0], ['chair', 4, 4, 0], ['boxes', 0, 4, 0], ['plant', 5, 2, 0]]];
  // The complete three-room walkthrough is recorded separately; this preview check stays within 15 seconds.
  for (let level = 0; level < rooms.length; level++) {
    assert((await game.getAttribute('data-level')) === String(level + 1), 'Wrong room');
    for (const piece of rooms[level]) await place(...piece);
    if (level === 0) await page.screenshot({
      path: ".preview/gameplay.png"
    });
    await page.locator('#walk').click({
      timeout: 1500
    });
    await page.locator('#game[data-state="success"]').waitFor({
      state: 'attached',
      timeout: 11000
    });
  }
  await page.locator('#undo').click({
    timeout: 1500
  });
  assert((await game.getAttribute('data-level')) === '1' && (await game.getAttribute('data-final')) === 'false', 'Replay did not reset');
  return {
    script_ok: true,
    flow: 'first room placement, walking success, replay; full three rooms in separate evidence'
  };
};

// V3 gate wrapper: the company runner owns the page and viewport.
const checkGameplay = module.exports;
module.exports = async (page, ctx) => {
  const gateErrors = [];
  const onGateError = error => gateErrors.push(String(error));
  page.on('pageerror', onGateError);
  await page.waitForFunction(() => {
    const root = document.getElementById('root');
    return root && root.childElementCount > 0;
  }, null, {
    timeout: 6000
  });
  await page.screenshot({
    path: ".preview/gate-initial.png",
    timeout: 4000
  });
  const result = await checkGameplay(page, ctx);
  if (gateErrors.length) throw new Error(gateErrors.join('\n'));
  await page.screenshot({
    path: ".preview/gate-after.png",
    timeout: 4000
  });
  page.removeListener('pageerror', onGateError);
  return {
    ...result,
    script_ok: true,
    pageerror: 0
  };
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
      id: "25",
      locale: "en",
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
      id: "25",
      locale: "en",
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
