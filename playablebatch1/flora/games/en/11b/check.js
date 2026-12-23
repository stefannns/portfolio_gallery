// Runner owns navigation and viewport. Evidence stays outside delivery files.
let PLAYABLE_CHECK_DIR;
// Gate 3 entry for the platform runner: module.exports = async (page, ctx) => {}
// Loads the game (it opens straight into level 1) and makes one real pointer match.
module.exports = async function check(page, ctx) {
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  const shot = async name => {
    if (ctx && ctx.outputDir) await page.screenshot({
      path: require('path').join(ctx.outputDir, name + '.png')
    });
  };
  const state = () => page.evaluate(() => {
    const root = document.querySelector('[data-game="pet-shop-pattern-match"]');
    const rb = root.getBoundingClientRect();
    const wall = document.querySelector('[data-role="wall"]').getBoundingClientRect();
    const dogs = Array.from(document.querySelectorAll('[data-dog]')).map(e => {
      const g = e.dataset.grab.split(',').map(Number);
      const c = e.dataset.center.split(',').map(Number);
      return {
        id: e.dataset.dog,
        pattern: e.dataset.pattern,
        state: e.dataset.state,
        operable: e.dataset.operable === '1',
        grab: [rb.left + g[0], rb.top + g[1]],
        center: [rb.left + c[0], rb.top + c[1]]
      };
    });
    const cells = Array.from(document.querySelectorAll('[data-cell]')).map(e => {
      const b = e.getBoundingClientRect();
      const seen = Math.max(0, Math.min(b.bottom, wall.bottom) - Math.max(b.top, wall.top)) / b.height;
      return {
        i: Number(e.dataset.cell),
        pattern: e.dataset.pattern,
        status: e.dataset.status,
        open: e.dataset.open === '1',
        seen,
        x: b.left + b.width / 2,
        y: b.top + b.height / 2
      };
    });
    return {
      phase: root.dataset.phase,
      score: Number(root.dataset.score),
      streak: Number(root.dataset.streak),
      dogs,
      cells,
      children: root.children.length
    };
  });
  await page.waitForSelector('#root [data-game="pet-shop-pattern-match"][data-ready="true"]', {
    timeout: 15000
  });
  let s = await state();
  if (s.children < 2) throw new Error('first screen has no content');
  if (s.phase !== 'play') throw new Error('expected the game to open in play, got ' + s.phase);
  await shot('initial');
  await page.waitForFunction(() => document.querySelector('[data-game]').dataset.phase === 'play', null, {
    timeout: 5000
  });
  await page.waitForTimeout(300);
  s = await state();
  if (s.dogs.filter(d => d.operable).length < 1) throw new Error('no pup can be picked up');
  if (s.cells.length !== 6) throw new Error('expected 6 frames, got ' + s.cells.length);
  await shot('playing');

  // one real drag: a pickable pup into a fully visible frame with the same pattern
  let pair = null;
  s.dogs.filter(d => d.operable && d.state === 'pile').forEach(d => {
    const c = s.cells.find(x => x.status === 'empty' && x.open && x.seen > 0.95 && x.pattern === d.pattern);
    if (c && !pair) pair = [d, c];
  });
  if (!pair) throw new Error('no pickable pup matches a visible frame');
  const d = pair[0];
  const c = pair[1];
  const tx = c.x + (d.grab[0] - d.center[0]);
  const ty = c.y + (d.grab[1] - d.center[1]);
  await page.mouse.move(d.grab[0], d.grab[1]);
  await page.mouse.down();
  for (let i = 1; i <= 12; i += 1) {
    await page.mouse.move(d.grab[0] + (tx - d.grab[0]) * i / 12, d.grab[1] + (ty - d.grab[1]) * i / 12);
    await page.waitForTimeout(12);
  }
  await page.mouse.up();
  await page.waitForTimeout(250);
  s = await state();
  if (s.score !== 10 || s.streak !== 1) throw new Error('a correct match did not score 10 (score ' + s.score + ', streak ' + s.streak + ')');
  if (s.cells.find(x => x.i === c.i).status !== 'filled') throw new Error('the frame did not keep the pup');
  await shot('matched');
  if (errors.length) throw new Error(errors.join('\n'));
  return {
    passed: true,
    checks: ['first screen is the game itself', 'pickable pup', 'real drag match scores 10', 'frame filled'],
    pageerrors: errors
  };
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
  const report={id:"11b",locale:"en",ok:true,elapsed_ms:Date.now()-started,scope:'first frame and authored gameplay checks',details:result||null,physical_device_verified:false};
  fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify(report,null,2));return report;
 }catch(e){fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify({id:"11b",locale:"en",ok:false,error:String(e),page_errors:errors},null,2));throw e;}finally{page.off('pageerror',onError);}
};
