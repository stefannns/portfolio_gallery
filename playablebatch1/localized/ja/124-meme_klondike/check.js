// Supplied platform page and context; never navigate or change its viewport.
async function checkGameplay(page,ctx={}){
 const fs=require('fs'),path=require('path'),out=path.resolve(ctx.workDir||process.cwd(),'.preview');fs.mkdirSync(out,{recursive:true});
 const errors=[];const onError=e=>errors.push(String(e));page.on('pageerror',onError);
 await page.locator('#root .fit').waitFor({state:'visible'});
 await page.screenshot({path:path.join(out,'initial.png')});
 async function drag(selector,x1,y1,x2,y2){const b=await page.locator(selector).boundingBox();await page.mouse.move(b.x+b.width*x1,b.y+b.height*y1);await page.mouse.down();await page.mouse.move(b.x+b.width*x2,b.y+b.height*y2,{steps:12});await page.mouse.up();}
 const b=await page.locator('canvas.stage').boundingBox();await page.mouse.click(b.x+b.width*(49/390),b.y+b.height*(127/598));if(await page.locator('#root').getAttribute('data-moves')!=='1')throw Error('Stock draw failed');await page.locator('.undo').click();
 await page.screenshot({path:path.join(out,'interaction.png')});page.off('pageerror',onError);
 if(errors.length)throw Error(errors.join('\n'));
 return{ok:true,screenshots:['.preview/initial.png','.preview/interaction.png']};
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
