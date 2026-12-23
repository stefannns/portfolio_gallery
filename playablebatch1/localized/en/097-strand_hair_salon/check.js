async function checkGameplay(page) {
  const canvas=page.locator('.scene canvas');
  await canvas.waitFor({state:'visible'});
  await page.locator('[data-tool="Scissors"]').click();
  await page.locator('[data-tool="Scissors"].active').waitFor();
  const box=await canvas.boundingBox();
  const before=await canvas.evaluate(c=>c.toDataURL());
  await page.mouse.move(box.x+box.width*.23,box.y+box.height*.50);
  await page.mouse.down();
  await page.mouse.move(box.x+box.width*.77,box.y+box.height*.50,{steps:18});
  await page.mouse.up();
  await page.waitForTimeout(190);
  if(before===await canvas.evaluate(c=>c.toDataURL()))throw Error('Hair was unchanged after cutting');
  await page.locator('.guide.hidden').waitFor({state:'attached'});
  return {ok:true,action:'Selected scissors and cut across hair'};
}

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
