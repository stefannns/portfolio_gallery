// Platform Gate 3 contract: no navigation or viewport changes.
async function checkGameplay(page, ctx = {}) {
  const fs = require('fs'), path = require('path');
  const out = path.resolve(ctx.workDir || process.cwd(), '.preview');
  fs.mkdirSync(out, {recursive:true});
  const errors = [];const onError=error=>errors.push(String(error));page.on('pageerror',onError);
  await page.waitForSelector('#root', {timeout:4000});
  await page.waitForTimeout(500);
  await page.screenshot({path:path.join(out,'initial.png')});
  const size=await page.evaluate(()=>({w:innerWidth,h:innerHeight}));
  const x=size.w*.5,y=size.h*.52;
  const red=page.getByRole('button',{name:"Red player tap area",exact:true});
  for(let i=0;i<3;i++)await red.click();
  const status=await page.locator('.tap-duel__sr-only').textContent();
  if(!status.includes('62'))throw Error('Duel input did not move the divider');
  await page.waitForTimeout(650);
  await page.screenshot({path:path.join(out,'gameplay.png')});
  page.off('pageerror',onError);
  if(errors.length)throw Error(errors.join('\n'));
  return {ok:true,screenshots:['.preview/initial.png','.preview/gameplay.png']};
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
