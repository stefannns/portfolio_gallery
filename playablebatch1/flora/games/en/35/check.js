// Runner owns navigation and viewport. Evidence stays outside delivery files.
let PLAYABLE_CHECK_DIR;
/* Platform Gate 3 contract: caller owns navigation and viewport. < 15 seconds.
 * Real pointer input only. No game-state injection or internal solver access. */
module.exports = async page => {
  page.setDefaultTimeout(1500);
  require('node:fs').mkdirSync(PLAYABLE_CHECK_DIR, {
    recursive: true
  });
  const fs = require('fs');
  fs.mkdirSync(PLAYABLE_CHECK_DIR, {
    recursive: true
  });
  await page.locator('.room').waitFor({
    state: 'visible',
    timeout: 5000
  });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: require("node:path").join(PLAYABLE_CHECK_DIR, "initial.png")
  });
  await page.locator('[data-testid="board"]').waitFor({
    state: 'visible',
    timeout: 5000
  });
  const initial = await page.locator('.room').getAttribute('data-level');
  const hintButton = page.locator('.controls button').nth(3);
  if (await hintButton.isEnabled()) await hintButton.click({
    timeout: 1500
  });
  await page.screenshot({
    path: require("node:path").join(PLAYABLE_CHECK_DIR, "gameplay.png")
  });
  await page.locator('.controls button').first().click({
    timeout: 1500
  });
  // Default first level: six waiting friends and eleven preplaced friends on an 8 by 8 board.
  // For configured later start levels the broader offline QA covers all puzzles.
  if (initial !== '0') return {
    ok: true,
    scope: 'configured-entry-hint-reset'
  };
  async function place(id, rotation, x, y) {
    for (let n = 0; !(await page.locator(`[data-animal="${id}"]`).count()) && n < 8; n++) {
      const next = page.locator('[data-testid="tray-next"]');
      if (await next.isEnabled()) await next.click({
        timeout: 1500
      });else for (let k = 0; k < 6 && (await page.locator('[data-testid="tray-prev"]').isEnabled()); k++) await page.locator('[data-testid="tray-prev"]').click({
        timeout: 1500
      });
    }
    let animal = page.locator(`[data-animal="${id}"]`);
    let hit = await animal.locator(':scope > g > rect').first().boundingBox();
    await page.mouse.click(hit.x + hit.width / 2, hit.y + hit.height / 2);
    const r = Number(await animal.getAttribute('data-rotation'));
    for (let k = 0; k < (rotation - r + 4) % 4; k++) await page.locator('[data-testid="rotate"]').click({
      timeout: 1500
    });
    const data = await animal.evaluate(svg => {
      const a = svg.getBoundingClientRect(),
        r = svg.querySelector('g > rect').getBoundingClientRect();
      return {
        sx: r.x + r.width / 2,
        sy: r.y + r.height / 2,
        ox: (r.x + r.width / 2 - a.x) / (a.width / svg.viewBox.baseVal.width),
        oy: (r.y + r.height / 2 - a.y) / (a.height / svg.viewBox.baseVal.height)
      };
    });
    const board = await page.locator('[data-testid="board"]').boundingBox(),
      cell = board.width / Number(await page.locator('[data-testid="board"]').getAttribute('data-cols'));
    await page.mouse.move(data.sx, data.sy);
    await page.mouse.down();
    await page.mouse.move(board.x + (x + data.ox) * cell, board.y + (y + data.oy) * cell, {
      steps: 8
    });
    await page.mouse.up();
  }
  await place(0, 0, 5, 7);
  // A bottom-edge turn is corrected inward in-place, then undone atomically.
  await page.locator('[data-testid="rotate"]').click({
    timeout: 1500
  });
  if ((await page.locator('[data-animal="0"]').getAttribute('data-rotation')) !== '1') throw new Error('Edge rotation failed');
  if ((await page.locator('[data-piece="0"]').getAttribute('data-y')) !== '5') throw new Error('Rotation did not move inside the board');
  await page.locator('.controls button').nth(1).click({
    timeout: 1500
  });
  if ((await page.locator('[data-animal="0"]').getAttribute('data-rotation')) !== '0' || (await page.locator('[data-piece="0"]').getAttribute('data-y')) !== '7') throw new Error('Rotation undo failed');
  await place(1, 1, 0, 6);
  await place(2, 0, 6, 5);
  await place(3, 0, 1, 7);
  await place(4, 0, 4, 4);
  await place(5, 0, 6, 4);
  await page.locator('[role="dialog"]').waitFor({
    state: 'visible',
    timeout: 2000
  });
  await page.waitForTimeout(380);
  await page.screenshot({
    path: require("node:path").join(PLAYABLE_CHECK_DIR, "success.png")
  });
  await page.locator('.win-actions button').first().click({
    timeout: 1500
  });
  if ((await page.locator('.room').getAttribute('data-won')) !== 'false') throw new Error('Replay failed');
  if ((await page.locator('[data-piece]').count()) !== 11) throw new Error('Replay did not restore the starter layout');
  return {
    ok: true,
    scope: 'entry-hint-reset-rotate-drag-snap-win-replay'
  };
};

// V3 gate wrapper: the company runner owns the page and viewport.
const checkGameplay = module.exports;
module.exports = async (page, ctx) => {
  const gateErrors = [];
  const onGateError = error => gateErrors.push(String(error));
  page.on('pageerror', onGateError);
  require('node:fs').mkdirSync(PLAYABLE_CHECK_DIR, {
    recursive: true
  });
  await page.waitForFunction(() => {
    const root = document.getElementById('root');
    return root && root.childElementCount > 0;
  }, null, {
    timeout: 6000
  });
  await page.screenshot({
    path: require("node:path").join(PLAYABLE_CHECK_DIR, "gate-initial.png"),
    timeout: 4000
  });
  const result = await checkGameplay(page, ctx);
  if (gateErrors.length) throw new Error(gateErrors.join('\n'));
  await page.screenshot({
    path: require("node:path").join(PLAYABLE_CHECK_DIR, "gate-after.png"),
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
module.exports = async(page,ctx={})=>{
 const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
 PLAYABLE_CHECK_DIR=path.resolve(ctx.outputDir||process.env.PLAYABLE_QA_DIR||(process.env.PREVIEW_RESULT?path.dirname(process.env.PREVIEW_RESULT):fs.mkdtempSync(path.join(os.tmpdir(),'playable-check-'))));
 fs.mkdirSync(PLAYABLE_CHECK_DIR,{recursive:true});
 const errors=[],onError=e=>errors.push(String(e));page.on('pageerror',onError);
 const started=Date.now();let result;
 try{
  await page.waitForFunction(()=>document.getElementById('root')?.childElementCount>0,null,{timeout:8000});
  await page.screenshot({path:path.join(PLAYABLE_CHECK_DIR,'first-frame.png')});
  result=await PLAYABLE_GAMEPLAY_CHECK(page,ctx);
  if(errors.length)throw Error(errors.join('\n'));
  await page.screenshot({path:path.join(PLAYABLE_CHECK_DIR,'after-action.png')});
  const report={id:"35",locale:"en",ok:true,elapsed_ms:Date.now()-started,scope:'first frame and authored gameplay checks',details:result||null,physical_device_verified:false};
  fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify(report,null,2));return report;
 }catch(e){fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify({id:"35",locale:"en",ok:false,error:String(e),page_errors:errors},null,2));throw e;}finally{page.off('pageerror',onError);}
};
