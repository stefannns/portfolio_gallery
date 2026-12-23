// Platform runner: finish four preference questions without invoking share/save APIs.
async function checkGameplay(page, ctx = {}) {
  const fs=require('fs'),path=require('path');const out=path.resolve(ctx.workDir||process.cwd(),'.preview');fs.mkdirSync(out,{recursive:true});
  await page.locator('.couple-options .btn-option').first().waitFor({state:'visible',timeout:6000});
  await page.screenshot({path:path.join(out,'initial.png')});
  for(let i=0;i<4;i++)await page.locator('.couple-options .btn-option').first().click();
  await page.locator('.solo-result').waitFor({state:'visible'});
  await page.screenshot({path:path.join(out,'result.png')});
  return {ok:true,screenshots:['.preview/initial.png','.preview/result.png']};
};

module.exports = async function check(page, ctx = {}) {
  const fs = require('fs'), path = require('path');
  const out = ctx.outputDir || path.resolve(ctx.workDir || process.cwd(), '.preview');
  fs.mkdirSync(out, {recursive:true});
  const report = {ok:false, screenshots:[]};
  try {
    await page.waitForFunction(() => {
      const root = document.getElementById('root');
      return root && [...root.querySelectorAll('canvas,svg,img,button,input,section,div,main')].some(node => {
        const r = node.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
    }, null, {timeout:8500});
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({path:path.join(out, 'initial.png')});
    report.screenshots.push('initial.png');
    const result = await checkGameplay(page, ctx);
    if (result?.ok !== true) throw new Error('Gameplay assertion failed');
    await page.screenshot({path:path.join(out, 'gameplay.png')});
    report.screenshots.push('gameplay.png');
    report.gameplay = result;
    report.ok = true;
    return report;
  } catch(error) {
    report.error = String(error.message || error);
    throw error;
  } finally {
    fs.writeFileSync(path.join(out, 'check-report.json'), JSON.stringify(report,null,2)+'\n');
  }
};
