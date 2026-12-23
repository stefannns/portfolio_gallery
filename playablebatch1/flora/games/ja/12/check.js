'use strict';

// The preview runner provides navigation and viewport.
module.exports = async function check(page, context = {}) {
  const fs = require('node:fs');
  const path = require('node:path');
  const assert = require('node:assert/strict');
  const dir = context.outputDir || process.env.PLAYABLE_QA_DIR || (process.env.PREVIEW_RESULT && path.dirname(process.env.PREVIEW_RESULT)) || fs.mkdtempSync(path.join(require('node:os').tmpdir(),'playable-'));
  fs.mkdirSync(dir,{recursive:true});
  const loc = selector => page.locator(selector).first();
  const wait = ms => page.waitForTimeout(ms);
  const see = (selector,state='visible',timeout=9000) => loc(selector).waitFor({state,timeout});
  const tap = async (selector,ms=450) => {
    await loc(selector).click({timeout:9500});
    await wait(ms);
  };
  const {width,height} = await page.evaluate(() => ({width:innerWidth,height:innerHeight}));
  const hit = async () => {
    await page.mouse.click(width*.5,height*.52);
    await wait(550);
  };
  const drag = async (a=.3,b=.56,c=.68,d=.37) => {
    await page.mouse.move(width*a,height*b);
    await page.mouse.down();
    await page.mouse.move(width*c,height*d,{steps:14});
    await page.mouse.up();
    await wait(380);
  };
  const snap = name => page.screenshot({path:path.join(dir,name+'.png'),timeout:10000});
  const report = {id:'12',lang:'ja',ok:false,width,height};
  try {
    await see('#root > *','attached');
    await wait(450);
    const visible = await page.evaluate(() => [...document.querySelectorAll('canvas, svg, img, button, main, section, [role=button]')].some(e => {
      const r=e.getBoundingClientRect();
      return r.width>1 && r.height>1 && r.left<innerWidth && r.top<innerHeight && r.bottom>0 && r.right>0 && getComputedStyle(e).visibility==='visible';
    }));
    assert.ok(visible,'Missing visible first frame');
    const first = await snap('first-frame');
    assert.ok(first.length>1000,'First frame is empty');
    await tap('.start-camera',1000);
    await see('.retry-camera:enabled:visible, .hud:visible','visible',15000);
    if (await loc('.retry-camera').isVisible()) {
      report.camera = 'Camera unavailable. Confirmed the recovery message and retry control.';
      assert.ok((await loc('.permission-title').innerText()).trim());
      await tap('.retry-camera:enabled');
      await see('.retry-camera:enabled:visible, .hud:visible','visible',15000);
    } else {
      report.camera = 'Camera active. Confirmed pause screen.';
      await tap('.pause');
      await see('.retry-camera');
    }
    const after = await snap('after-action');
    assert.ok(after.length>1000,'Action left a blank screen');
    assert.ok(!first.equals(after),'No visual response after the interaction');
    report.ok=true;
    return report;
  } catch (error) {
    report.error=String(error.message);
    await snap('failure').catch(()=>{});
    throw error;
  } finally {
    fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(report,null,2)+'\n');
  }
};
