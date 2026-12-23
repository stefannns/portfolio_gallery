async function checkGameplay(page, ctx = {}) {
  const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  const canvas=page.locator('.orbit-game canvas');
  await canvas.waitFor({state:'visible'});
  const expect=async (key,value)=>{await page.waitForFunction(({key,value})=>document.querySelector('.orbit-game canvas')?.dataset[key]===value,{key,value});};
  if(await canvas.getAttribute('data-phase')!=='waiting') throw new Error('Game must initially wait');
  await canvas.click();await expect('phase','playing');
  const before=await canvas.getAttribute('data-lane');
  await canvas.click();await expect('lane',before==='1'?'-1':'1');
  await expect('phase','lost');
  await page.waitForTimeout(700);await page.locator('.replay').click();await expect('phase','playing');
  if(await canvas.getAttribute('data-score')!=='0')throw new Error('Replay did not reset score');
  if(errors.length)throw new Error(errors.join('\n'));
  if(ctx.outputDir)await page.screenshot({path:require('path').join(ctx.outputDir,'orbit-replay.png')});
  return {ok:true,checks:['first frame','start','inside/outside switch','pin failure','replay reset'],errors};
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
