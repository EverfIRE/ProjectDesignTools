import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSpreadsheetWorkspace } from './helpers/spreadsheet-workspace-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
async function setup(t, options) {
  const host = await hostSpreadsheetWorkspace(options);
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl, { timeoutMs: 15000 });
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params = {}) => cdp.send(method, params, sessionId);
  const errors = [];
  cdp.on('Runtime.exceptionThrown', event => errors.push(event.exceptionDetails?.exception?.description || event.exceptionDetails?.text));
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression: `(async()=>(${expression}))()`, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: host.url });
  for (let i = 0; i < 150; i++) { if (await evaluate('window.ready===true')) break; await new Promise(resolve => setTimeout(resolve, 50)); }
  assert.equal(await evaluate('window.ready'), true, errors.join('\n'));
  const shot = async name => {
    const directory = process.env.WENSHU_WORKSPACE_SCREENSHOT_DIR;
    if (!directory) return;
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    await mkdir(directory, { recursive: true });
    const result = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(directory, `${name}.png`), Buffer.from(result.data, 'base64'));
  };
  const until = async expression => {
    for (let i = 0; i < 100; i++) { if (await evaluate(expression)) return; await new Promise(resolve => setTimeout(resolve, 50)); }
    assert.fail(`condition did not finish: ${expression}`);
  };
  return { evaluate, send, shot, until };
}

test('fallback is read-only for editors, keeps saved charts and allows a complete workbook export', {skip: !executable, timeout: 90000}, async t => {
  const h = await setup(t, {fallback: true});
  assert.equal(await h.evaluate('editor.isEditable()'), false);
  assert.match(await h.evaluate('editor.element.querySelector(".ws-save-state").textContent'), /只读预览/);
  for (const action of ['save', 'import', 'convert-smart', 'views']) {
    assert.equal(await h.evaluate(`editor.element.querySelector('[data-ws-action=${action}]').disabled`), true);
  }
  assert.equal(await h.evaluate('editor.element.querySelector("[data-workspace-create]").disabled'), true);
  assert.equal(await h.evaluate('editor.element.querySelector("[data-ws-action=export-json]").disabled'), false);
  assert.equal(await h.evaluate('await editor.selectView("demo_table")'), true);
  assert.equal(await h.evaluate('editor.element.querySelector("[data-workspace-settings]").disabled'), true);
  assert.equal(await h.evaluate('await editor.save()'), false);
  assert.equal(await h.evaluate('persisted.length'), 0);
  assert.ok(await h.evaluate('(await editor.export({format:"json"})).bytes.length > 0'));
  assert.equal(await h.evaluate('editor.element.querySelector(".ws-frame-host .ws-editor-grid") !== null'), true);
});

test('real workbook: legacy floating cards are opaque, hit-testable and draggable above the grid', { skip: !executable, timeout: 90000 }, async t => {
  const h = await setup(t);
  await h.evaluate('await editor.flush()');
  await h.evaluate('new Promise(resolve=>setTimeout(resolve,600))');
  const geometry = await h.evaluate(`(()=>{const d=editor.element.querySelector('iframe').contentDocument,c=d.querySelector('.ws-floating-card'),r=c.getBoundingClientRect(),p=d.elementFromPoint(r.x+40,r.y+15);return {x:r.x,y:r.y,hit:!!p?.closest('.ws-floating-card'),background:getComputedStyle(c).backgroundColor};})()`);
  await h.shot('legacy-before');
  assert.equal(geometry.hit, true, 'grid must not intercept the floating title bar');
  assert.notEqual(geometry.background, 'rgba(0, 0, 0, 0)');
  const frame = await h.evaluate(`(()=>{const r=editor.element.querySelector('iframe').getBoundingClientRect();return {x:r.x,y:r.y};})()`);
  const x = frame.x + geometry.x + 40, y = frame.y + geometry.y + 15;
  await h.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  assert.equal(await h.evaluate('editor.element.querySelector("iframe").contentDocument.querySelector(".ws-floating-card").classList.contains("is-selected")'), true, 'pointer down selects the actual card');
  assert.equal(await h.evaluate('editor.element.querySelector("iframe").contentDocument.activeElement.classList.contains("ws-floating-header")'), true, 'selected title bar receives keyboard focus');
  await h.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + 80, y: y + 50, button: 'left', buttons: 1 });
  await h.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + 80, y: y + 50, button: 'left', clickCount: 1 });
  await h.evaluate('new Promise(resolve=>setTimeout(resolve,600))');
  assert.equal(await h.evaluate('(await editor.flush()).extensions.floating[0].x'), 104);
});

test('ordinary workspace rejects legacy smart views and opens independent conversion without changing the source', { skip: !executable, timeout: 90000 }, async t => {
  const h = await setup(t);
  const original = await h.evaluate('JSON.stringify(book)');
  assert.equal(await h.evaluate('editor.element.querySelectorAll("[data-workbook-view=demo_grid],[data-workbook-view=demo_kanban]").length'),0);
  assert.equal(await h.evaluate('await editor.selectView("demo_kanban")'), false);
  assert.equal(await h.evaluate('editor.element.querySelector(".ws-frame-host").hidden'),false);
  assert.equal(await h.evaluate('await editor.openViews("demo_grid")'),true);
  await h.evaluate('await conversion.ready');
  assert.equal(await h.evaluate('conversion.dialog.open'),true);
  assert.equal(await h.evaluate('conversion.dialog.querySelector("[name=sheetId]").value'),'tasks');
  assert.equal(await h.evaluate('conversion.dialog.querySelector("[name=legacyTableId]").value'),'demo_tasks');
  assert.equal(await h.evaluate('document.querySelectorAll(".ws-views-dialog,.smart-table-editor").length'),0);
  await h.evaluate('conversion.close()');
  assert.equal(await h.evaluate('persisted.length'), 0);
  assert.equal(await h.evaluate('JSON.stringify(book)'), original);
});

test('workspace switches saved views in one pane, writes through to cells and preserves data on save/reopen', { skip: !executable, timeout: 90000 }, async t => {
  const h = await setup(t);
  assert.ok(await h.evaluate('editor.element.querySelector("[data-workbook-views]")'), 'permanent left navigation');
  const ids = await h.evaluate('book.extensions.views.filter(v=>!["grid","kanban","calendar","gantt"].includes(v.type)).map(v=>({id:v.id,type:v.type}))');
  assert.equal(ids.length,12);
  for (const item of ids) {
    await h.evaluate(`await editor.selectView(${JSON.stringify(item.id)})`);
    const state = await h.evaluate(`(()=>{const p=editor.element.querySelector('[data-workspace-preview]'),r=p.getBoundingClientRect();return {visible:!p.hidden,width:r.width,height:r.height,text:p.textContent,chart:!!p.querySelector('svg'),grid:editor.element.querySelector('.ws-frame-host').hidden};})()`);
    assert.equal(state.visible, true); assert.equal(state.grid, true);
    assert.ok(state.width > 800 && state.height > 500, `${item.type}: usable standalone preview`);
    assert.doesNotMatch(state.text, /正在绘制|未能载入|绘制失败/);
    if (!['table','metric'].includes(item.type)) assert.equal(state.chart, true, item.type);
  }
  await h.evaluate('await editor.writeRange("revenue","B2",[[150001]])');
  await h.evaluate('await editor.selectView("demo_table")');
  assert.match(await h.evaluate('editor.element.querySelector("[data-workspace-preview]").textContent'),/150,?001/);
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.equal(await h.evaluate('persisted.length'), 1);
  assert.equal(await h.evaluate("book.sheets.find(s=>s.id==='revenue').cells.B2.value"),150001);
  await h.evaluate('await editor.selectView("")');
  assert.equal(await h.evaluate('editor.element.querySelector(".ws-frame-host").hidden'), false);
  await h.evaluate('await reopen(false)');
  await h.evaluate('await editor.selectView("demo_table")');
  assert.equal(await h.evaluate('editor.element.querySelectorAll("[data-smart-cell]").length'), 0);
  assert.match(await h.evaluate('editor.element.querySelector("[data-workspace-preview]").textContent'), /150,?001/);
  for (const width of [760, 390]) {
    await h.send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: false });
    const bounds = await h.evaluate(`(()=>{const p=editor.element.querySelector('[data-workspace-preview]').getBoundingClientRect();return {right:p.right,width:p.width,height:p.height};})()`);
    assert.ok(bounds.right <= width + 1 && bounds.width >= 300 && bounds.height > 400, `preview remains usable at ${width}px`);
    await h.shot(`workspace-mobile-${width}`);
  }
  await h.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await h.shot('workspace-readonly');
});

test('embedded workbook: readers switch views without covering cells or modifying the shared source', { skip: !executable, timeout: 90000 }, async t => {
  const h = await setup(t);
  await h.evaluate('showReader()');
  assert.ok(await h.evaluate('document.querySelector("[data-ws-reader-view]")'), 'embedded workbook keeps its own view navigation');
  assert.equal(await h.evaluate('document.querySelectorAll("[data-ws-reader-view=demo_kanban]").length'),0);
  await h.evaluate('document.querySelector("[data-ws-reader-view=demo_table]").click()');
  assert.match(await h.evaluate('document.querySelector("[data-ws-reader-preview]").textContent'), /120,?000/);
  assert.equal(await h.evaluate('document.querySelector("[data-ws-reader-raw]").hidden'), true);
  await h.evaluate('document.querySelector("[data-ws-reader-view]").click()');
  assert.equal(await h.evaluate('document.querySelector("[data-ws-reader-raw]").hidden'), false);
  assert.equal(await h.evaluate('persisted.length'), 0);
  await h.shot('embedded-workbook');
});

test('ordinary view manager creates a metric without offering smart types; readonly view switching stays local', { skip: !executable, timeout: 90000 }, async t => {
  const h = await setup(t);
  await h.evaluate('await editor.openViews("",{mode:"new"})');
  assert.equal(await h.evaluate('document.querySelectorAll("[data-views-smart],.ws-view-form [name=type] option[value=grid],.ws-view-form [name=type] option[value=kanban]").length'),0);
  await h.evaluate('document.querySelector("[data-external-float]").click()');
  assert.equal(await h.evaluate('document.querySelectorAll("[name=choice] option").length'),12);
  assert.equal(await h.evaluate('document.querySelectorAll("[name=choice] option[value$=demo_grid],[name=choice] option[value$=demo_kanban]").length'),0);
  await h.evaluate('document.querySelector("[data-back]").click()');
  await h.evaluate(`(()=>{const f=document.querySelector('.ws-view-form');f.elements.title.value='新增统计';f.elements.type.value='metric';f.elements.sheetId.value='revenue';f.elements.range.value='A1:D7';f.requestSubmit();})()`);
  await h.until(`document.querySelector('[data-views-status]')?.textContent.includes('已应用')`);
  await h.evaluate(`document.querySelector('[data-views-close]').click()`);
  await h.until(`editor.element.querySelector('[data-workspace-title]').textContent==='新增统计'`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate('await reopen(false)');
  assert.equal(await h.evaluate('await editor.selectView("demo_metric")'),true);
  assert.equal(await h.evaluate('await editor.selectView("demo_bar")'),true);
  assert.equal(await h.evaluate('editor.isDirty()'), false);
  assert.equal(await h.evaluate('persisted.length'),1);
});

test('embedded charts recolor live without persisting a palette or replacing a chosen series color', {skip:!executable,timeout:60000}, async t=>{
 const h=await setup(t);
 const result=await h.evaluate(`(async()=>{
  const {applyTheme}=await import('/theme-runtime.js'),{THEME_PRESETS}=await import('/core/theme.js');
  const theme=structuredClone(THEME_PRESETS.find(t=>t.theme.colorScheme==='dark').theme);
  const change=async color=>{
   Object.assign(theme.colors,{primary:color,text:'#eeeeef',surface:'#1c2634'});
   applyTheme(theme,document);
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  };
  book.extensions.views.find(v=>v.id==='demo_line').options.color='#de6721';
  const original=JSON.stringify(book);
  showReader();
  const show=async id=>{
   document.querySelector('[data-ws-reader-view='+id+']').click();
   const start=Date.now();
   while(!document.querySelector('[data-ws-chart='+id+'] svg')){
    if(Date.now()-start>5000)throw Error('Missing chart '+id);
    await new Promise(resolve=>setTimeout(resolve,25));
   }
  };
  const paints=()=>[...document.querySelectorAll('[data-ws-reader-preview] svg :is(text,path)')].flatMap(el=>[getComputedStyle(el).fill,getComputedStyle(el).stroke]);
  await show('demo_bar');
  await change('#88ccaa');
  const first=paints();
  await change('#eeaca0');
  const second=paints();
  await show('demo_line');
  await change('#aabbcc');
  return [first.includes('rgb(136, 204, 170)'),first.includes('rgb(238, 238, 239)'),second.includes('rgb(238, 172, 160)'),
    paints().includes('rgb(222, 103, 33)'),original===JSON.stringify(book),persisted.length];
 })()`);
 assert.deepEqual(result,[true,true,true,true,true,0]);
});
