async function checkGameplay(page) {
  const game=page.locator('.game');
  for(let attempt=0;attempt<3;attempt++){
    await page.waitForFunction(()=>document.querySelector('.timing-ring')?.dataset.ready==='true' && document.querySelector('.game')?.dataset.ballPhase==='incoming',null,{timeout:6000});
    const name=await game.getAttribute('data-ball-kind');
    const sport=page.getByRole('button',{name,exact:true});
    await sport.click();
    await page.waitForTimeout(390);
    if(await game.getAttribute('data-last-hit')===name)return {ok:true,hit:name};
  }
  throw Error('Matching the ball did not produce a hit');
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
