async function waitForScene(page){
 await page.waitForFunction(()=>{
   const c=document.querySelector('#root canvas[data-rendered="true"]');
   return c && c.width>0 && c.height>0 && !c.getContext('webgl2').isContextLost();
 });
}
// Platform check: use the supplied page without navigating or resizing it.
async function checkGameplay(page, ctx = {}) {
 const fs = require('fs'), path = require('path');
 const out = path.resolve(ctx.workDir || process.cwd(), '.preview');fs.mkdirSync(out,{recursive:true});
 const errors=[];const onError=error=>errors.push(String(error));page.on('pageerror',onError);
 await page.locator('#root').waitFor({state:'visible'});
 await waitForScene(page);
 await page.screenshot({path:path.join(out,'initial.png')});
 await page.waitForFunction(()=>document.getElementById('root').dataset.loaded==='true');
 await page.keyboard.press('ArrowRight');
 await page.waitForFunction(()=>Number(document.getElementById('root').dataset.view)<-2);
 await waitForScene(page);
 await page.screenshot({path:path.join(out,'interaction.png')});page.off('pageerror',onError);
 if(errors.length)throw Error(errors.join('\n'));
 return {ok:true,screenshots:['.preview/initial.png','.preview/interaction.png']};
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
