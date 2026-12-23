// Runner owns navigation and viewport. Evidence stays outside delivery files.
let PLAYABLE_CHECK_DIR;
module.exports = async page => {
  page.setDefaultTimeout(1500);
  require('node:fs').mkdirSync(PLAYABLE_CHECK_DIR, {
    recursive: true
  });
  const raw = await page.evaluate(async () => (await fetch('./game.config.json')).json());
  const labels = Object.fromEntries(raw.texts.map(x => [x.id, x.value]));
  const started = Date.now();
  const errors = [];
  const onError = e => errors.push(String(e));
  page.on('pageerror', onError);
  const stage = page.getByTestId('dough');
  const state = () => stage.evaluate(el => ({
    points: JSON.parse(el.dataset.contour),
    history: Number(el.dataset.history),
    dragging: el.dataset.dragging,
    layout: JSON.parse(el.dataset.layout)
  }), null, {
    timeout: 1500
  });
  const difference = (a, b) => Math.max(...a.points.map(p => Math.min(...b.points.map((q, i) => {
    const r = b.points[(i + 1) % b.points.length],
      dx = r[0] - q[0],
      dy = r[1] - q[1],
      t = Math.max(0, Math.min(1, ((p[0] - q[0]) * dx + (p[1] - q[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p[0] - q[0] - dx * t, p[1] - q[1] - dy * t);
  }))));
  async function drag(a, b) {
    const r = await stage.boundingBox({
        timeout: 1500
      }),
      s = await state(),
      l = s.layout;
    await page.mouse.move(r.x + l.cx + a[0] * l.scale, r.y + l.cy + a[1] * l.scale);
    await page.mouse.down();
    await page.mouse.move(r.x + l.cx + b[0] * l.scale, r.y + l.cy + b[1] * l.scale, {
      steps: 9
    });
    await page.mouse.up();
    await page.waitForFunction(() => document.querySelector('[data-testid="dough"]').dataset.dragging === 'false', null, {
      timeout: 1000
    });
    await page.waitForTimeout(390);
  }
  await page.waitForSelector('[data-ready="true"]', {
    timeout: 4000
  });
  await page.screenshot({
    path: require("node:path").join(PLAYABLE_CHECK_DIR, "initial.png")
  });
  const initial = await state();
  await drag([62, -10], [113, -34]);
  const first = await state();
  if (difference(first, initial) < 20 || first.history !== 1) throw new Error('First pull did not locally reshape dough');
  await drag([-61, -5], [-113, -23]);
  const second = await state();
  if (difference(second, first) < 20 || second.history !== 2) throw new Error('Second pull did not reshape dough');
  await page.getByRole('button', {
    name: labels.UNDO,
    exact: true
  }).click({
    timeout: 1500
  });
  const undone = await state();
  if (undone.history !== 1 || difference(undone, first) > 4) throw new Error('Gesture undo did not restore preceding sculpture: ' + JSON.stringify({
    history: undone.history,
    difference: difference(undone, first)
  }));
  await drag([-25, 76], [-60, 128]);
  await page.screenshot({
    path: require("node:path").join(PLAYABLE_CHECK_DIR, "gameplay.png")
  });
  const sculpted = await state();
  await page.getByRole('button', {
    name: labels.DONE,
    exact: true
  }).click({
    timeout: 1500
  });
  await page.waitForSelector('[data-phase="done"]', {
    timeout: 1500
  });
  if (difference(await state(), sculpted) > 4) throw new Error('Completion replaced the artwork');
  await page.getByRole('button', {
    name: labels.CONTINUE,
    exact: true
  }).click({
    timeout: 1500
  });
  await page.waitForSelector('[data-phase="sculpt"]', {
    timeout: 1500
  });
  if (difference(await state(), sculpted) > 4) throw new Error('Continue changed the artwork');
  await page.getByRole('button', {
    name: labels.RESET,
    exact: true
  }).click({
    timeout: 1500
  });
  const fresh = await state();
  if (fresh.history !== 0 || difference(fresh, initial) > .1) throw new Error('Direct reset failed');
  if (await page.getByRole('dialog').count()) throw new Error('Reset still opens a dialog');
  await drag([62, -10], [113, -34]);
  await page.getByRole('button', {
    name: labels.DONE,
    exact: true
  }).click({
    timeout: 1500
  });
  await page.getByRole('button', {
    name: labels.NEW,
    exact: true
  }).click({
    timeout: 1500
  });
  if ((await state()).history !== 0 || difference(await state(), initial) > .1) throw new Error('Result restart failed');
  const layout = await page.evaluate(() => {
    const main = document.querySelector('main'),
      r = main.getBoundingClientRect();
    return Array.from(document.querySelectorAll('.top,.controls')).every(el => {
      const b = el.getBoundingClientRect();
      return b.left >= r.left + 24.5 && b.right <= r.right - 24.5 && b.top >= r.top + 39.5 && b.bottom <= r.bottom - 39.5;
    }) && document.documentElement.scrollHeight === innerHeight;
  });
  if (!layout) throw new Error('Safe-area or scrolling regression');
  const audio = await page.evaluate(() => window.SFX ? {
    unlocked: window.SFX.ready,
    buffers: Object.keys(window.SFX.buffers),
    registered: Object.keys(window.SFX.urls),
    muted: window.SFX.muted
  } : null);
  if (audio && !audio.muted && audio.registered.some(key => !audio.buffers.includes(key))) throw new Error('Some audio assets did not decode');
  if (errors.length) throw new Error(errors.join('\n'));
  if (Date.now() - started > 15000) throw new Error('check.js exceeded 15 seconds');
  page.removeListener('pageerror', onError);
  return {
    script_ok: true,
    elapsed_ms: Date.now() - started,
    workflow: 'pull, preserve, edit, undo, finish, continue, direct reset, direct result restart',
    audio,
    real_device: false
  };
};

// V3 gate wrapper: the company runner owns the page and viewport.
const checkGameplay = module.exports;
module.exports = async (page, ctx) => {
  const gateErrors = [];
  const onGateError = error => gateErrors.push(String(error));
  page.on('pageerror', onGateError);
  require('node:fs').mkdirSync(PLAYABLE_CHECK_DIR, {
    recursive: true
  });
  await page.waitForFunction(() => {
    const root = document.getElementById('root');
    return root && root.childElementCount > 0;
  }, null, {
    timeout: 6000
  });
  await page.screenshot({
    path: require("node:path").join(PLAYABLE_CHECK_DIR, "gate-initial.png"),
    timeout: 4000
  });
  const result = await checkGameplay(page, ctx);
  if (gateErrors.length) throw new Error(gateErrors.join('\n'));
  await page.screenshot({
    path: require("node:path").join(PLAYABLE_CHECK_DIR, "gate-after.png"),
    timeout: 4000
  });
  page.removeListener('pageerror', onGateError);
  return {
    ...result,
    script_ok: true,
    pageerror: 0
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
  const report={id:"36",locale:"en",ok:true,elapsed_ms:Date.now()-started,scope:'first frame and authored gameplay checks',details:result||null,physical_device_verified:false};
  fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify(report,null,2));return report;
 }catch(e){fs.writeFileSync(path.join(PLAYABLE_CHECK_DIR,'check-report.json'),JSON.stringify({id:"36",locale:"en",ok:false,error:String(e),page_errors:errors},null,2));throw e;}finally{page.off('pageerror',onError);}
};
