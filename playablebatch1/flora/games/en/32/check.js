// Runner owns navigation and viewport. Evidence stays outside delivery files.
let PLAYABLE_CHECK_DIR;
module.exports = async function check(page) {
  const errors = [];
  const onError = e => errors.push(e.message);
  page.on('pageerror', onError);
  try {
    await page.locator('[data-ready="true"]').waitFor();
    if (await page.locator('.cover,[data-action=start]').count()) throw new Error('Game must start directly on the canvas');
    if ((await page.locator('.stage').getAttribute('data-strokes')) !== '0' || (await page.locator('[data-sticker],.drawing-guide').count())) throw new Error('Entry must be a completely blank canvas');
    if (await page.locator('[data-door],.box,[data-action="enter"]').count()) throw new Error('Blind box leaked into painting game');
    const r = await page.locator('.stage').boundingBox(),
      s = r.width / 390;
    const at = (x, y) => ({
      x: r.x + x * s,
      y: r.y + y * s
    });
    const path = [[195, 115], [166, 144], [217, 171], [133, 207], [248, 242], [101, 281], [280, 323], [66, 363], [321, 420]];
    let p = at(...path[0]);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    for (const [x, y] of path.slice(1)) {
      p = at(x, y);
      await page.mouse.move(p.x, p.y, {
        steps: 10
      });
    }
    await page.mouse.up();
    if ((await page.locator('.stage').getAttribute('data-strokes')) !== '1') throw new Error('Drawing was not stored');
    if ((await page.locator('.brush-tools button').count()) !== 3 || (await page.locator('.tool-caption').count())) throw new Error('Drawing toolbar must have three icon-only buttons');
    const paintBefore = await page.locator('canvas').evaluate(c => c.toDataURL());
    await page.locator('[data-action="clear-drawing"]').click();
    if ((await page.locator('.stage').getAttribute('data-strokes')) !== '0') throw new Error('Clear drawing failed');
    if (!(await page.locator('[data-action="clear-drawing"]').isDisabled())) throw new Error('Empty drawing clear should be disabled');
    await page.locator('[data-action="undo"]').click();
    if ((await page.locator('canvas').evaluate(c => c.toDataURL())) !== paintBefore) throw new Error('Undo clear did not exactly restore paint');
    await page.locator('[data-action="lights"]').click();
    const board = page.locator('[data-action="tree"]');
    await board.click({
      position: {
        x: 100 * s,
        y: 120 * s
      }
    });
    await page.locator('[data-color="red"]').click();
    await board.click({
      position: {
        x: 155 * s,
        y: 185 * s
      }
    });
    if ((await page.locator('[data-lamp="gold"]').count()) !== 1 || (await page.locator('[data-lamp="red"]').count()) !== 1) throw new Error('Lamp palette or placement failed');
    await page.locator('[data-action="undo"]').click();
    if (await page.locator('[data-lamp="red"]').count()) throw new Error('Undo lamp failed');
    await board.click({
      position: {
        x: 155 * s,
        y: 185 * s
      }
    });
    await page.locator('[data-action="sticker-mode"]').click();
    const ids = await page.locator('[data-tray]').evaluateAll(els => els.map(el => el.dataset.tray));
    if (await page.locator('.pages,[data-action="next-stickers"],[data-action="previous-stickers"]').count()) throw new Error('Pagination should be removed');
    if (new Set(ids).size !== 11 || !ids.includes('santa-hat') || !ids.includes('shades-snowman')) throw new Error('Updated sticker collection is incomplete');
    const first = page.locator('[data-tray]').first(),
      id = await first.getAttribute('data-tray');
    await first.click();
    await page.locator('[data-action="tree"]').click({
      position: {
        x: 180 * s,
        y: 160 * s
      }
    });
    const sticker = page.locator(`[data-sticker="${id}"]`);
    await sticker.waitFor();
    await sticker.focus();
    await page.keyboard.press('r');
    await page.keyboard.press('+');
    if (Number(await sticker.getAttribute('data-zoom')) <= 1) throw new Error('Resize failed');
    await page.locator('[data-action="remove"]').click();
    if (await page.locator('[data-sticker]').count()) throw new Error('Delete failed');
    await page.locator('[data-action="undo"]').click();
    await sticker.waitFor();
    await page.locator('[data-action="finish"]').click();
    await page.locator('[data-action="message"]').fill('A little Christmas joy');
    await page.evaluate(() => {
      window.__originalSave = window.tt;
      window.__savedImage = null;
      window.tt = {
        ...window.tt,
        saveDataURL: r => {
          window.__savedImage = r.dataURL;
          r.success();
        }
      };
    });
    await page.locator('[data-action="save"]').click();
    await page.waitForFunction(() => window.__savedImage?.startsWith('data:image/png'));
    await page.evaluate(() => {
      window.tt = window.__originalSave;
      delete window.__originalSave;
      delete window.__savedImage;
    });
    await page.locator('[data-action="edit"]').click();
    if ((await page.locator('.stage').getAttribute('data-strokes')) !== '1' || (await page.locator('.stage').getAttribute('data-placed')) !== '1') throw new Error('Editing lost drawing');
    if (errors.length) throw new Error(errors.join('\n'));
    return {
      core_flow: true,
      freehand: true,
      available_stickers: ids.length,
      remove_undo: true,
      save: true
    };
  } finally {
    page.removeListener('pageerror', onError);
  }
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
  const report={id:"32",locale:"en",ok:true,elapsed_ms:Date.now()-started,scope:'first frame and authored gameplay checks',details:result||null,physical_device_verified:false};
  fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify(report,null,2));return report;
 }catch(e){fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify({id:"32",locale:"en",ok:false,error:String(e),page_errors:errors},null,2));throw e;}finally{page.off('pageerror',onError);}
};
