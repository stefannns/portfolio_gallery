// Runner owns navigation and viewport. Evidence stays outside delivery files.
let PLAYABLE_CHECK_DIR;
module.exports = async function check(page) {
  const errors = [];
  const onError = error => errors.push(error.message);
  page.on('pageerror', onError);
  try {
    await page.locator('#root .stage').waitFor();
    await page.locator('[data-action="start"]:enabled').waitFor();
    await page.screenshot({
      path: require("node:path").join(PLAYABLE_CHECK_DIR, "initial.png")
    });
    await page.locator('[data-action="start"]').click();
    await page.locator('[data-ready="true"]').waitFor();
    if (await page.locator('[data-action="new-box"]').count()) await page.locator('[data-action="new-box"]').click();
    await page.screenshot({
      path: require("node:path").join(PLAYABLE_CHECK_DIR, "entered.png")
    });
    const doors = page.locator('[data-door]');
    if ((await doors.count()) !== 12) throw new Error('Expected twelve doors');
    const boxes = await doors.evaluateAll(nodes => nodes.map(node => {
      const rect = node.getBoundingClientRect();
      return [rect.left, rect.top, rect.width, rect.height];
    }));
    const pairs = ["sock-frost", "sock-robin", "sock-fir", "sock-snowman", "sock-skate", "sock-sledge", "sock-dachshund", "sock-cocoa", "sock-gingerbread", "sock-lights", "sock-mail", "sock-star"];
    if (await page.locator('.door .gift-art').count()) throw new Error('Gift visible before opening');
    for (let i = 0; i < 12; i++) {
      const [left, top, width, height] = boxes[i];
      if (Math.abs(left - boxes[i % 3][0]) > 1 || Math.abs(top - boxes[i - i % 3][1]) > 1 || Math.abs(width - boxes[0][2]) > 1 || Math.abs(height - boxes[0][3]) > 1) {
        throw new Error('Door layout must have four equal rows of three');
      }
      await page.locator(`[data-door="${i}"]`).click();
      await page.locator(`[data-door="${i}"][data-open="true"]`).waitFor();
      const card = page.locator('[data-reveal-door="' + i + '"]');
      const image = card.locator('.gift-art');
      await image.waitFor();
      const src = './assets/' + pairs[i] + '.webp';
      const doorImage = doors.nth(i).locator('.gift-art');
      if ((await image.getAttribute('src')) !== src || (await doorImage.getAttribute('src')) !== src) {
        throw new Error('Unexpected socks for door ' + (i + 1));
      }
      await card.locator('.reveal-dismiss').click();
    }
    await page.locator('[data-opened="12"]').waitFor();
    if (await page.locator('.collected-row,.collection-wall').count()) throw new Error('Unexpected collection display');
    await page.screenshot({
      path: require("node:path").join(PLAYABLE_CHECK_DIR, "gameplay.png")
    });
    await page.locator('[data-door="3"]').click();
    await page.locator('[data-reveal-door="3"] .reveal-dismiss').click();
    await page.locator('[data-action="new-box"]').click();
    await page.locator('[data-door="4"]').click();
    await page.locator('[data-door="4"][data-open="true"]').waitFor();
    if (errors.length) throw new Error(errors.join('\n'));
    return {
      core_flow: true,
      opened: 12,
      collection: 12,
      detail_dismiss: true,
      restart_ready: true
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
  const report={id:"33-1",locale:"ja",ok:true,elapsed_ms:Date.now()-started,scope:'first frame and authored gameplay checks',details:result||null,physical_device_verified:false};
  fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify(report,null,2));return report;
 }catch(e){fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify({id:"33-1",locale:"ja",ok:false,error:String(e),page_errors:errors},null,2));throw e;}finally{page.off('pageerror',onError);}
};
