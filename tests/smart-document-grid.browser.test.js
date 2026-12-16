import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { hostSmartDocumentGrid } from './helpers/smart-document-grid-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
const closeEnough = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1, `${message}: ${actual} ≈ ${expected}`);
async function setup(t) {
  const host = await hostSmartDocumentGrid(); let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable }); cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params = {}) => cdp.send(method, params, sessionId);
  const evaluate = async expression => { const result = await send('Runtime.evaluate', { expression: `(async()=>(${expression}))()`, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails)); return result.result.value; };
  const until = async expression => { for(let i=0;i<100;i++){if(await evaluate(expression))return;await new Promise(resolve=>setTimeout(resolve,25));}assert.fail(`condition did not finish: ${expression}`); };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 950, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: host.url }); await until('window.ready===true');
  const shot = async name => { const directory=process.env.WENSHU_GRID_SCREENSHOT_DIR;if(!directory)return;await mkdir(directory,{recursive:true});const result=await send('Page.captureScreenshot',{format:'png'});await writeFile(path.join(directory,`${name}.png`),Buffer.from(result.data,'base64')); };
  const measure = () => evaluate(`(()=>{const s=document.querySelector('[data-smart-grid]'),table=s.querySelector('table'),rect=s.getBoundingClientRect(),last=table.querySelector('thead th:last-child').getBoundingClientRect(),viewport=s.closest('.sd-stage,.sd-reader-body').getBoundingClientRect();return {table:table.getBoundingClientRect().width,columns:[...table.querySelectorAll('thead th')].map(th=>th.getBoundingClientRect().width),x:rect.x,y:rect.y,right:rect.right,bottom:rect.bottom,width:s.clientWidth,height:s.clientHeight,hbar:s.offsetHeight-s.clientHeight,vbar:s.offsetWidth-s.clientWidth,scrollLeft:s.scrollLeft,scrollTop:s.scrollTop,scrollWidth:s.scrollWidth,scrollHeight:s.scrollHeight,viewportBottom:viewport.bottom,last:{left:last.left,right:last.right},documentWidth:document.documentElement.scrollWidth};})()`);
  const dragScrollbar = async () => { await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))'); const m=await measure();assert.ok(m.hbar>=10,'native horizontal scrollbar is present');const track=m.width,thumb=Math.max(20,track*track/m.scrollWidth),start=m.x+16+thumb/2,end=m.x+track-16,y=m.bottom-m.hbar/2;await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:start,y});await send('Input.dispatchMouseEvent',{type:'mousePressed',x:start,y,button:'left',clickCount:1});await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:end,y,button:'left',buttons:1});await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:end,y,button:'left',clickCount:1});await until(`document.querySelector('[data-smart-grid]').scrollLeft>0`);return measure(); };
  const beginResize = async (fieldId, delta) => { const point=await evaluate(`(()=>{const r=document.querySelector('[data-resize-field="${fieldId}"]').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+Math.min(15,r.height/2)};})()`);await send('Input.dispatchMouseEvent',{type:'mouseMoved',...point});await send('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:point.x+delta,y:point.y,button:'left',buttons:1});return {x:point.x+delta,y:point.y}; };
  const release = point => send('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1});
  return { send, evaluate, until, shot, measure, dragScrollbar, beginResize, release };
}

test('few visible fields use their summed configured widths in editing, readonly and Markdown embeds', {skip:!executable,timeout:60000},async t=>{
  const h=await setup(t);
  for(const mode of ['edit','readonly','embed']){
    await h.evaluate(`await openGrid({mode:'${mode}',fieldWidths:{f2:120},viewWidths:{f2:240}})`);
    const m=await h.measure();closeEnough(m.table,490,`${mode} total includes 70 + 180 + 240`);assert.deepEqual(m.columns,[70,180,240]);assert.ok(m.table<m.width-100,`${mode} leaves unused canvas`);await h.shot(`few-fields-${mode}`);
  }
});

test('stored boundary widths and empty tables keep geometry independent of content', {skip:!executable,timeout:60000},async t=>{
  const h=await setup(t);
  await h.evaluate(`await openGrid({fieldCount:3,rowCount:0,fieldWidths:{f1:60,f2:1200},viewWidths:{f3:90}})`);
  const m=await h.measure();closeEnough(m.table,1420,'empty table width');assert.deepEqual(m.columns,[70,60,1200,90]);
});

test('wide grids expose a viewport-bottom native scrollbar that can be dragged to the final field', {skip:!executable,timeout:60000},async t=>{
  const h=await setup(t);
  for(const mode of ['edit','readonly','embed']){
    await h.evaluate(`await openGrid({mode:'${mode}',fieldCount:12,rowCount:70})`);
    const before=await h.measure();closeEnough(before.table,2230,`${mode} wide width`);closeEnough(before.bottom,before.viewportBottom,`${mode} scrollbar container ends at view bottom`);assert.equal(before.scrollTop,0);assert.ok(before.scrollHeight>before.height*2,'rows extend far beyond viewport');assert.ok(before.last.left>before.right,'last field starts outside viewport');
    const after=await h.dragScrollbar();assert.equal(after.scrollTop,0,'no vertical scrolling is needed');assert.ok(after.last.right<=after.right-after.vbar+1,`final field is visible after native thumb drag: ${JSON.stringify(after)}`);await h.shot(`last-field-${mode}`);
  }
});

test('column drag changes total width live without squeezing adjacent columns and commits on pointer release', {skip:!executable,timeout:60000},async t=>{
  const h=await setup(t);await h.evaluate(`await openGrid({viewWidths:{f2:240}})`);
  const point=await h.beginResize('f1',64),live=await h.measure();closeEnough(live.table,554,'live table width');assert.deepEqual(live.columns,[70,244,240]);assert.equal(await h.evaluate('editor.getDocument().tables[0].views[0].options.columnWidths.f1??null'),null,'pointer move does not commit');await h.release(point);
  await h.until('editor.getDocument().tables[0].views[0].options.columnWidths.f1===244');assert.equal(await h.evaluate('await editor.save()'),true);await h.evaluate(`await mountGrid(saved.at(-1),'edit')`);const reopened=await h.measure();closeEnough(reopened.table,554,'reopened total');assert.deepEqual(reopened.columns,[70,244,240]);await h.shot('column-resized');
  const shrink=await h.beginResize('f1',-80),smaller=await h.measure();closeEnough(smaller.table,474,'live shrinking changes total');assert.deepEqual(smaller.columns,[70,164,240]);await h.release(shrink);
});

test('cancelling a resize restores geometry without committing or losing an unsubmitted cell', {skip:!executable,timeout:60000},async t=>{
  const h=await setup(t);await h.evaluate(`await openGrid({viewWidths:{f2:240}})`);
  await h.evaluate(`(()=>{const input=document.querySelector('[data-cell-record=r1][data-cell-field=f1]');input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const point=await h.beginResize('f1',80);await h.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await h.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await h.release(point);
  const m=await h.measure();closeEnough(m.table,490,'cancel restores original table');assert.deepEqual(m.columns,[70,180,240]);assert.equal(await h.evaluate('editor.getDocument().tables[0].views[0].options.columnWidths.f1??null'),null);assert.equal(await h.evaluate('document.querySelector("[data-cell-record=r1][data-cell-field=f1]").value'),'');assert.equal(await h.evaluate('editor.isDirty()'),true);
});

test('hiding fields shrinks the summed table width and narrow views retain bottom scrolling', {skip:!executable,timeout:60000},async t=>{
  const h=await setup(t);await h.evaluate(`await openGrid({fieldCount:4})`);
  await h.evaluate(`document.querySelector('[data-action=fields]').click()`);
  await h.evaluate(`document.querySelector('[data-field-visible=f2]').click()`);
  closeEnough((await h.measure()).table,610,'three visible fields plus row number');
  for(const width of [760,390]){await h.send('Emulation.setDeviceMetricsOverride',{width,height:950,deviceScaleFactor:1,mobile:false});for(const mode of ['edit','readonly','embed']){await h.evaluate(`await openGrid({mode:'${mode}',fieldCount:8,hidden:['f2']})`);const m=await h.measure();closeEnough(m.table,1330,`${mode} ${width}px summed width`);assert.ok(m.documentWidth<=width,'page does not expand to the table width');closeEnough(m.bottom,m.viewportBottom,'bottom scrollbar stays within view');const last=await h.dragScrollbar();assert.ok(last.last.right<=last.right-last.vbar+1);await h.shot(`grid-${mode}-${width}`);}}
});

test('committing only column geometry preserves invalid cell input and revocation cancels an active resize', {skip:!executable,timeout:60000},async t=>{
  const h=await setup(t);await h.evaluate(`await openGrid({viewWidths:{f2:240}})`);
  await h.evaluate(`(()=>{const input=document.querySelector('[data-cell-record=r1][data-cell-field=f1]');input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await h.release(await h.beginResize('f1',40));
  assert.equal(await h.evaluate('editor.getDocument().tables[0].views[0].options.columnWidths.f1'),220);
  assert.equal(await h.evaluate('document.querySelector("[data-cell-record=r1][data-cell-field=f1]").value'),'');
  assert.equal(await h.evaluate('editor.getDocument().tables[0].records[0].values.f1'),'记录1');
  const point=await h.beginResize('f1',30);await h.evaluate('editor.setEditable(false)');await h.release(point);
  closeEnough((await h.measure()).table,530,'revocation rolls back uncommitted width only');
  assert.equal(await h.evaluate('editor.getDocument().tables[0].views[0].options.columnWidths.f1'),220);
  await h.evaluate('editor.setEditable(true)');assert.equal(await h.evaluate('document.querySelector("[data-cell-record=r1][data-cell-field=f1]").value'),'');assert.equal(await h.evaluate('editor.isDirty()'),true);assert.equal(await h.evaluate('saved.length'),0);
});

test('pointer cancellation and lost capture restore table width without committing view settings', {skip:!executable,timeout:60000},async t=>{
  const h=await setup(t);
  for(const eventType of ['pointercancel','lostpointercapture']){
    await h.evaluate(`await openGrid({viewWidths:{f2:240}})`);
    const point=await h.beginResize('f1',50);
    await h.evaluate(`document.querySelector('[data-resize-field=f1]').dispatchEvent(new PointerEvent('${eventType}',{bubbles:true,pointerId:1,pointerType:'mouse'}))`);
    await h.release(point);const m=await h.measure();closeEnough(m.table,490,`${eventType} total`);assert.deepEqual(m.columns,[70,180,240]);assert.equal(await h.evaluate('editor.isDirty()'),false);assert.equal(await h.evaluate('editor.getDocument().tables[0].views[0].options.columnWidths.f1??null'),null);
  }
});

async function measureActions(h) {
  return h.evaluate(`(() => {
    const grid = document.querySelector('[data-smart-grid]');
    const bounds = element => element?.getBoundingClientRect().toJSON() || null;
    const field = grid.querySelector('[data-action="field-add"]');
    const record = grid.querySelector('[data-action="add-record"]');
    return {
      edge: bounds(field?.parentElement),
      field: bounds(field),
      addRow: bounds(record?.closest('tr')),
      lastHeader: bounds(grid.querySelector('thead th:last-child')),
      number: bounds(grid.querySelector('thead .sd-row-number')),
      lastRow: bounds([...grid.querySelectorAll('[data-record-row]')].at(-1)),
      visibleRight: grid.getBoundingClientRect().left + grid.clientWidth,
      view: bounds(grid)
    };
  })()`);
}

test('grid edge fits the last visible field and inline record entry follows the actual rows', {skip:!executable,timeout:60000}, async t => {
  const h = await setup(t);
  await h.evaluate("await openGrid({fieldCount:3,hidden:['f3'],rowCount:2,viewWidths:{f2:240}})");
  const m = await measureActions(h);
  assert.ok(m.field && m.addRow, 'both inline actions are available in the editing grid');
  closeEnough(m.edge.left, m.lastHeader.right, 'strip touches the last visible field');
  closeEnough(m.edge.width, 42, 'field strip has its own fixed width');
  closeEnough(m.field.top, m.lastHeader.top, 'add field header aligns with field header');
  closeEnough(m.field.height, m.lastHeader.height, 'header buttons align vertically');
  closeEnough(m.field.left + m.field.width / 2, m.edge.left + m.edge.width / 2, 'field control is centered');
  assert.ok(m.edge.bottom >= m.lastRow.bottom, 'field edge spans all rows');
  assert.ok(m.visibleRight - m.edge.right > 200, 'unused canvas remains beyond the narrow grid');
  closeEnough(m.lastRow.bottom, m.addRow.top, 'inline record entry follows final real row');

  const color = () => h.evaluate("getComputedStyle(document.querySelector('[data-smart-grid] [data-action=field-add]').parentElement).backgroundColor");
  const resting = await color();
  await h.send('Input.dispatchMouseEvent', {type:'mouseMoved', x:m.edge.left + 10, y:m.lastRow.top + 10});
  assert.notEqual(await color(), resting, 'hovering the strip highlights it through the rows');
  await h.shot('grid-field-edge-hover');
  for (const mode of ['readonly', 'embed']) {
    await h.evaluate(`await openGrid({mode:'${mode}',rowCount:0})`);
    const view = await measureActions(h);
    assert.equal(view.field, null, `${mode} has no field creation control`);
    assert.equal(view.addRow, null, `${mode} has no record creation control`);
  }
});

test('field edge opens the field dialog, cancels cleanly and applies a field; inline add creates one record', {skip:!executable,timeout:60000}, async t => {
  const h = await setup(t);
  await h.evaluate('await openGrid({rowCount:0})');
  const openField = async () => {
    const m = await measureActions(h);
    assert.ok(m.field, 'editable empty grid offers field addition');
    const x = m.field.left + m.field.width / 2, y = m.field.top + m.field.height / 2;
    await h.send('Input.dispatchMouseEvent', {type:'mousePressed', x, y, button:'left', clickCount:1});
    await h.send('Input.dispatchMouseEvent', {type:'mouseReleased', x, y, button:'left', clickCount:1});
    await h.until("document.querySelector('[data-panel-form] input[name=title]')");
    await h.evaluate(`(() => {
      const input = document.querySelector('[data-panel-form] input[name=title]');
      input.value = '经办人员';
      input.dispatchEvent(new Event('input', {bubbles:true}));
    })()`);
  };
  await openField();
  await h.evaluate("document.querySelector('[data-action=panel-cancel]').click()");
  assert.equal(await h.evaluate('editor.getDocument().tables[0].fields.length'), 2);
  assert.equal(await h.evaluate('editor.isDirty()'), false, 'cancelled field creates no draft change');
  await openField();
  await h.evaluate("document.querySelector('[data-panel-form]').requestSubmit()");
  await h.until("editor.getDocument().tables[0].fields.at(-1)?.title==='经办人员'");
  const updated = await measureActions(h);
  closeEnough(updated.edge.left, updated.lastHeader.right, 'strip follows the newly added field');
  await h.evaluate("document.querySelector('[data-smart-grid] [data-action=add-record]').click()");
  await h.until("document.querySelector('.sd-record-detail') && editor.getDocument().tables[0].records.length===1");
  const withRow = await measureActions(h);
  closeEnough(withRow.addRow.top, withRow.lastRow.bottom, 'inline action advances after creating the record');
});

test('dragging the native scrollbar exposes the full field edge and sticky header on desktop and phone', {skip:!executable,timeout:60000}, async t => {
  const h = await setup(t);
  for (const width of [1440,390]) {
    await h.send('Emulation.setDeviceMetricsOverride', {width, height:950, deviceScaleFactor:1, mobile:false});
    await h.evaluate('await openGrid({fieldCount:12,rowCount:70})');
    const initial = await measureActions(h);
    assert.ok(initial.edge && initial.edge.left > initial.visibleRight, 'strip scrolls with the final field');
    const scrolled = await h.dragScrollbar();
    closeEnough(scrolled.bottom, scrolled.viewportBottom, 'native scrollbar is accessible at the bottom');
    const end = await measureActions(h);
    closeEnough(end.edge.left, end.lastHeader.right, 'data and edge meet after a horizontal drag');
    closeEnough(end.edge.right, end.visibleRight, 'native scrollbar reveals the entire field edge');
    await h.evaluate("document.querySelector('[data-smart-grid]').scrollTop=650");
    const mid = await measureActions(h);
    closeEnough(mid.lastHeader.top, mid.view.top, 'field header remains sticky');
    closeEnough(mid.field.top, mid.lastHeader.top, 'add field remains in the sticky header');
    closeEnough(mid.number.left, mid.view.left, 'row number header remains pinned at the left');
    await h.shot(`grid-edge-scrolled-${width}`);
  }
});

test('field header actions match editor permissions and embeds show plain field names', {skip:!executable,timeout:60000}, async t => {
  const h = await setup(t);
  for (const mode of ['edit','readonly','embed']) {
    await h.evaluate(`await openGrid({mode:'${mode}',fieldCount:3,hidden:['f2']})`);
    const headers = await h.evaluate(`[...document.querySelectorAll('[data-smart-grid] th[scope="col"]')].map(th => {
      const menu = th.querySelector('button[data-action="field-menu"]');
      return {
        field: th.dataset.fieldId,
        name: th.textContent.trim(),
        menu: menu?.dataset.fieldId || null,
        label: menu?.getAttribute('aria-label') || null,
        edit: th.querySelector('button[data-action="field-edit"]')?.dataset.fieldId || null
      };
    })`);
    assert.deepEqual(headers.map(header => header.field), ['f1','f3'], 'headers identify each visible field');
    for (const [index,header] of headers.entries()) {
      const title = index === 0 ? '字段1' : '最后字段';
      assert.ok(header.name.includes(title), 'field name remains visible in every mode');
      assert.equal(header.menu, mode === 'embed' ? null : header.field, 'editor actions refer to their owning field');
      assert.equal(header.label, mode === 'embed' ? null : title + '的字段操作');
      assert.equal(header.edit, mode === 'edit' ? header.field : null, 'field title editing requires write access');
    }
  }
});

test('field groups span only visible members and keep the second header row aligned when frozen and scrolled', {
  skip: !executable, timeout: 60000,
}, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const document = makeGrid({ fieldCount: 9, rowCount: 30, hidden: ['f3'] });
    const options = document.tables[0].views[0].options;
    options.fieldGroups = [{ id: 'g1', title: '项目资料', fieldIds: ['f2', 'f3', 'f4'] }];
    options.freezeThroughFieldId = 'f2';
    await mountGrid(document);
  })()`);
  const measure = () => h.evaluate(`(() => {
    const grid = document.querySelector('[data-smart-grid]');
    const header = grid.querySelector('thead');
    const group = header.querySelector('[data-grid-field-group=g1]');
    const rect = selector => grid.querySelector(selector)?.getBoundingClientRect().toJSON();
    return {
      group: group && { ...group.getBoundingClientRect().toJSON(), span: group.colSpan, text: group.textContent },
      head: [...header.rows].map(row => [...row.cells].map(cell => [cell.dataset.fieldId || null, cell.rowSpan])),
      height: header.offsetHeight, gridTop: grid.getBoundingClientRect().top,
      first: rect('th[data-field-id=f1]'), second: rect('th[data-field-id=f2]'), fourth: rect('th[data-field-id=f4]'),
      body: rect('[data-cell-record=r1][data-cell-field=f2]'), footer: rect('tfoot td:nth-child(3)'),
      addField: rect('[data-smart-grid] [data-action=field-add]'), hidden: !!grid.querySelector('[data-cell-field=f3]'),
    };
  })()`);
  const before = await measure();
  assert.ok(before.group?.text.includes('项目资料'), 'group title appears in the new header row');
  assert.equal(before.group.span, 2);
  assert.deepEqual(before.head[0].slice(0, 3), [[null, 2], ['f1', 2], [null, 1]]);
  assert.deepEqual(before.head[1], [['f2', 1], ['f4', 1]]);
  assert.equal(before.hidden, false);
  closeEnough(before.group.width, before.second.width + before.fourth.width, 'group width sums the visible members');
  closeEnough(before.addField.height, before.height, 'add field spans the header stack');
  assert.ok(before.second.top > before.first.top, 'member headers are on the lower row');
  await h.shot('field-group-expanded');
  await h.evaluate(`(() => {
    const grid = document.querySelector('[data-smart-grid]');
    grid.scrollTop = 350;
    grid.scrollLeft = 300;
  })()`);
  const after = await measure();
  closeEnough(after.first.top, before.gridTop, 'ordinary header remains at the top edge');
  closeEnough(after.second.top, before.second.top, 'group member header sticks below the title row');
  for (const key of ['first', 'second', 'body', 'footer']) closeEnough(after[key].left, before[key].left, `${key} remains frozen`);
  assert.ok(before.fourth.left - after.fourth.left >= 200, 'unfrozen in-group field still scrolls');
  await h.shot('field-group-scrolled-across-freeze');

  await h.evaluate(`(() => {
    const grid = document.querySelector('[data-smart-grid]');
    grid.scrollTop = grid.scrollLeft = 0;
  })()`);
  await h.release(await h.beginResize('f4', 34));
  await h.until("editor.getDocument().tables[0].views[0].options.columnWidths.f4 === 214");
  const resized = await measure();
  closeEnough(resized.second.width, before.second.width, 'resizing a member leaves its sibling width alone');
  closeEnough(resized.fourth.width, before.fourth.width + 34, 'member header resizes its own physical column');
  closeEnough(resized.group.width, before.group.width + 34, 'group title follows the resized span');

  await h.evaluate(`(async () => {
    const document = editor.getDocument();
    document.tables[0].views[0].options.freezeThroughFieldId = 'f4';
    await mountGrid(document, 'readonly');
  })()`);
  const wholeGroupFrozen = await measure();
  await h.evaluate("document.querySelector('[data-smart-grid]').scrollLeft = 200");
  closeEnough((await measure()).group.left, wholeGroupFrozen.group.left, 'a fully frozen group title stays above its columns');

  await h.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: false });
  await h.until("Number(document.querySelector('[data-smart-grid]').dataset.frozenActive) < 2");
  await h.evaluate("editor.setEditable(true)");
  const narrow = await measure();
  closeEnough(narrow.addField.height, narrow.height, 'add field follows the stacked mobile header');
  await h.evaluate("document.querySelector('[data-smart-grid]').scrollLeft = 50000");
  const last = await h.evaluate(`(() => {
    const grid = document.querySelector('[data-smart-grid]');
    const field = grid.querySelector('thead th[data-field-id=f9]').getBoundingClientRect();
    return { left: field.left, right: field.right, edge: grid.getBoundingClientRect().left + grid.clientWidth };
  })()`);
  assert.ok(last.left < last.edge && last.right <= last.edge + 1, 'narrow grouped grid still exposes its final column');
});

test('a collapsed field group is locally expandable in Markdown without changing its saved columns', {
  skip: !executable, timeout: 60000,
}, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const document = makeGrid({ fieldCount: 4 });
    document.tables[0].views[0].options.fieldGroups = [{ id: 'g1', title: '项目资料', fieldIds: ['f2', 'f3'], collapsed: true }];
    await mountGrid(document, 'embed');
  })()`);
  const describe = () => h.evaluate(`(() => {
    const grid = document.querySelector('[data-smart-grid]');
    const group = grid.querySelector('[data-grid-field-group=g1]');
    const toggle = group?.querySelector('[data-action=field-group-toggle]');
    return {
      expansion: toggle?.getAttribute('aria-expanded') || null,
      headerWidth: group?.offsetWidth || 0,
      title: group?.textContent || '',
      action: !!group?.querySelector('[data-action=field-group-menu]'),
      fields: [...grid.querySelectorAll('thead th[data-field-id]')].map(cell => cell.dataset.fieldId),
      rowColumns: grid.querySelector('[data-record-row=r1]').cells.length,
      footerColumns: grid.querySelector('tfoot tr').cells.length,
    };
  })()`);
  const collapsed = await describe();
  assert.equal(collapsed.expansion, 'false');
  assert.ok(collapsed.title.includes('项目资料'));
  assert.ok(collapsed.headerWidth > 0 && collapsed.headerWidth < 180, 'collapsed group occupies one compact placeholder');
  assert.equal(collapsed.action, false);
  assert.deepEqual(collapsed.fields, ['f1', 'f4']);
  assert.equal(collapsed.rowColumns, 4);
  assert.equal(collapsed.footerColumns, 4);
  await h.shot('field-group-collapsed-reader');

  await h.evaluate("document.querySelector('[data-action=field-group-toggle][data-field-group-id=g1]').click()");
  const expanded = await describe();
  assert.equal(expanded.expansion, 'true');
  assert.deepEqual(new Set(expanded.fields), new Set(['f1', 'f2', 'f3', 'f4']));
  assert.equal(expanded.rowColumns, 5);
  assert.equal(await h.evaluate("document.activeElement.dataset.fieldGroupId"), 'g1');
  assert.equal(await h.evaluate(`(async () => {
    const { projectSmartTable } = await import('/core/smart-document-query.js');
    return projectSmartTable(sample, {}).fields.map(field => field.id).join(',');
  })()`), 'f1,f2,f3,f4');
  assert.equal(await h.evaluate('sample.tables[0].views[0].options.fieldGroups[0].collapsed'), true);
});

test('freeze through a field holds header, values and summary while leaving a usable scroll lane', {
  skip: !executable, timeout: 60000,
}, async t => {
  const h = await setup(t);
  await h.evaluate("await openGrid({fieldCount: 11, rowCount: 30, viewWidths: {f1: 130, f2: 140}})");
  await h.evaluate("document.querySelector('[data-action=field-menu][data-field-id=f2]').click()");
  assert.equal(await h.evaluate("document.querySelector('[data-menu-choice=freeze]')?.textContent.trim()"), '冻结至此字段');
  await h.evaluate("document.querySelector('[data-menu-choice=freeze]').click()");
  await h.until("editor.getDocument().tables[0].views[0].options.freezeThroughFieldId === 'f2'");
  const measure = () => h.evaluate(`(() => {
    const grid = document.querySelector('[data-smart-grid]');
    const left = selector => grid.querySelector(selector).getBoundingClientRect().left;
    return ['thead th[data-field-id=f1]', 'thead th[data-field-id=f2]', 'thead th[data-field-id=f3]',
      'tbody tr[data-record-row=r1] td:nth-child(3)', 'tfoot td:nth-child(3)'].map(left);
  })()`);
  async function checkScroll() {
    await h.evaluate("document.querySelector('[data-smart-grid]').scrollLeft = 0");
    const before = await measure();
    await h.evaluate("document.querySelector('[data-smart-grid]').scrollLeft = 300");
    const after = await measure();
    for (const index of [0, 1, 3, 4]) closeEnough(after[index], before[index], 'frozen cell maintains its horizontal position');
    assert.ok(before[2] - after[2] >= 200, 'following fields still scroll');
  }
  await checkScroll();
  await h.evaluate("document.querySelector('[data-smart-grid]').scrollLeft = 0");
  const beforeResize = await measure();
  await h.release(await h.beginResize('f1', 45));
  await h.until("editor.getDocument().tables[0].views[0].options.columnWidths.f1 === 175");
  closeEnough((await measure())[1] - beforeResize[1], 45, 'resizing recalculates the second sticky offset');
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate("await mountGrid(saved.at(-1), 'embed')");
  await checkScroll();
  await h.send('Emulation.setDeviceMetricsOverride', { width: 350, height: 800, deviceScaleFactor: 1, mobile: false });
  await h.until("Number(document.querySelector('[data-smart-grid]').dataset.frozenActive) < 2");
  await h.evaluate("document.querySelector('[data-smart-grid]').scrollLeft = 50000");
  const last = await h.measure();
  assert.ok(last.scrollLeft > 0 && last.last.right <= last.right + 1 && last.last.left < last.right, 'under narrow layout the final field remains accessible');
  await h.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 950, deviceScaleFactor: 1, mobile: false });
  await h.evaluate("await mountGrid(saved.at(-1))");
  await h.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
  await h.evaluate("document.querySelector('[data-action=field-menu][data-field-id=f2]').click()");
  await h.until("document.querySelector('[data-menu-choice=unfreeze]')");
  await h.evaluate("document.querySelector('[data-menu-choice=unfreeze]').click()");
  await h.until("!editor.getDocument().tables[0].views[0].options.freezeThroughFieldId");
  assert.equal(await h.evaluate("document.querySelector('[data-smart-grid]').dataset.frozenActive"), undefined);
});

test('single-choice column menus sort by configured option order and keep it when editing sorting', {
  skip: !executable, timeout: 60000,
}, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const doc = makeGrid(), table = doc.tables[0];
    Object.assign(table.fields[1], { type: 'select', options: ['Zulu', 'Alpha'] });
    table.records[0].values.f2 = 'Alpha';
    table.records[1].values.f2 = 'Zulu';
    await mountGrid(doc);
    document.querySelector('[data-action=field-menu][data-field-id=f2]').click();
  })()`);
  assert.match(await h.evaluate("document.querySelector('[data-menu-choice=asc]').textContent"), /选项顺序/);
  await h.evaluate("document.querySelector('[data-menu-choice=asc]').click()");
  await h.until("document.querySelector('[data-record-row]').dataset.recordRow === 'r2'");
  await h.evaluate("document.querySelector('[data-action=sorts]').click()");
  await h.until("document.querySelector('[data-panel-form] [name=direction]')");
  await h.evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    form.elements.direction.value = 'desc';
    form.requestSubmit();
  })()`);
  await h.until("document.querySelector('[data-record-row]').dataset.recordRow === 'r1'");
  assert.deepEqual(await h.evaluate("editor.getDocument().tables[0].views[0].options.sorts"), [
    { fieldId: 'f2', direction: 'desc', optionOrder: true },
  ]);
});

test('stored column title colors only mark the top edge of opaque headers', {
  skip: !executable, timeout: 60000,
}, async t => {
  const h = await setup(t);
  for (const mode of ['edit', 'readonly', 'embed']) {
    await h.evaluate(`(async () => {
      const document = makeGrid({ fieldCount: 3 });
      const options = document.tables[0].views[0].options;
      options.freezeThroughFieldId = 'f2';
      options.headerColors = { f2: '#1a7a9e' };
      await mountGrid(document, '${mode}');
    })()`);
    const colors = await h.evaluate(`(() => {
      const header = document.querySelector('th[data-field-id=f2]');
      const uncolored = getComputedStyle(document.querySelector('th[data-field-id=f1]'));
      const colored = getComputedStyle(header), stripe = getComputedStyle(header, '::before');
      const value = getComputedStyle(document.querySelector('[data-record-row=r1] td:nth-child(3)'));
      return { background: colored.backgroundColor, defaultBackground: uncolored.backgroundColor,
        foreground: colored.color, defaultForeground: uncolored.color, mark: stripe.backgroundColor,
        height: stripe.height, pointerEvents: stripe.pointerEvents, cellBackground: value.backgroundColor };
    })()`);
    assert.equal(colors.background, colors.defaultBackground, `${mode} leaves the opaque background in place`);
    assert.equal(colors.foreground, colors.defaultForeground);
    assert.equal(colors.mark, 'rgb(26, 122, 158)');
    assert.equal(colors.height, '4px');
    assert.equal(colors.pointerEvents, 'none', 'the mark does not intercept menus or resize');
    assert.notEqual(colors.cellBackground, colors.mark, 'the record is not filled');
  }
});

test('field group colors mark the group header without propagating into its members', {
  skip: !executable, timeout: 60000,
}, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const document = makeGrid({ fieldCount: 4 });
    const options = document.tables[0].views[0].options;
    options.freezeThroughFieldId = 'f3';
    options.fieldGroups = [{ id: 'g1', title: '项目资料', fieldIds: ['f2', 'f3'], headerColor: '#f3b552' }];
    options.headerColors = { f2: '#1a7a9e' };
    await mountGrid(document, 'embed');
  })()`);
  const colors = () => h.evaluate(`(() => {
    const grid = document.querySelector('[data-smart-grid]');
    const group = grid.querySelector('th[data-grid-field-group=g1]');
    const stripe = element => element?.hasAttribute('data-header-colored') ? getComputedStyle(element, '::before').backgroundColor : null;
    return {
      mark: stripe(group),
      background: getComputedStyle(group).backgroundColor,
      defaultBackground: getComputedStyle(grid.querySelector('th[data-field-id=f1]')).backgroundColor,
      memberMark: stripe(grid.querySelector('th[data-field-id=f2]')),
      uncoloredMemberMark: stripe(grid.querySelector('th[data-field-id=f3]')),
    };
  })()`);
  const expanded = await colors();
  assert.equal(expanded.mark, 'rgb(243, 181, 82)');
  assert.equal(expanded.background, expanded.defaultBackground);
  assert.equal(expanded.memberMark, 'rgb(26, 122, 158)');
  assert.equal(expanded.uncoloredMemberMark, null);
  await h.evaluate("document.querySelector('[data-action=field-group-toggle][data-field-group-id=g1]').click()");
  const collapsed = await colors();
  assert.equal(collapsed.mark, expanded.mark);
  assert.equal(collapsed.background, expanded.background);
  assert.equal(collapsed.memberMark, null);
});

test('column title color can be saved or cleared directly from its anchored palette', {
  skip: !executable, timeout: 60000,
}, async t => {
  const h = await setup(t);
  await h.evaluate("document.querySelector('[data-action=field-menu][data-field-id=f2]').click()");
  await h.until("document.querySelector('[data-menu-choice=header-color]')");
  await h.evaluate("document.querySelector('[data-menu-choice=header-color]').click()");
  await h.until("document.querySelector('.sd-header-color-popover [data-header-color]')");
  const color = await h.evaluate(`(() => {
    const swatch = document.querySelector('.sd-header-color-popover [data-header-color="#f3b552"]');
    swatch.click();
    return swatch.dataset.headerColor;
  })()`);
  await h.until("document.querySelector('th[data-field-id=f2][data-header-colored]')");
  assert.equal(await h.evaluate('editor.getDocument().tables[0].views[0].options.headerColors.f2'), color);
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate("await mountGrid(saved.at(-1), 'readonly')");
  assert.equal(await h.evaluate("document.querySelector('th[data-field-id=f2][data-header-colored]').style.getPropertyValue('--sd-header-color')"), color);
  await h.evaluate("document.querySelector('[data-action=field-menu][data-field-id=f2]').click()");
  assert.equal(await h.evaluate("Boolean(document.querySelector('[data-menu-choice=header-color]'))"), false);
  await h.evaluate("await mountGrid(saved.at(-1))");
  await h.evaluate("document.querySelector('[data-action=field-menu][data-field-id=f2]').click()");
  await h.evaluate("document.querySelector('[data-menu-choice=header-color]').click()");
  await h.until(`document.querySelector('.sd-header-color-popover [data-header-color=""]')`);
  await h.evaluate(`document.querySelector('.sd-header-color-popover [data-header-color=""]').click()`);
  await h.until("!document.querySelector('th[data-field-id=f2][data-header-colored]')");
  assert.equal(await h.evaluate('editor.getDocument().tables[0].views[0].options.headerColors?.f2 ?? null'), null);
});



test('grid header drag scrolls to the last field while keeping a pending cell and column widths', {skip:!executable,timeout:60000},async t=>{
  const h=await setup(t);
  await h.evaluate("await openGrid({fieldCount:12,viewWidths:{f2:240}})");
  await h.evaluate(`(()=>{const input=document.querySelector('[data-cell-record=r1][data-cell-field=f1]');input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const {from,to}=await h.evaluate(`(()=>{
    const grid=document.querySelector('[data-smart-grid]'), r=grid.querySelector('th[data-field-id=f2]').getBoundingClientRect();
    const y=r.y+r.height/2;
    return {from:{x:r.x+40,y},to:{x:grid.getBoundingClientRect().left+grid.clientWidth-14,y}};
  })()`);
  const drag=(type,point)=>h.send('Input.dispatchMouseEvent',{type,button:'left',buttons:1,clickCount:1,...point});
  await drag('mousePressed',from);
  await drag('mouseMoved',to);
  await h.until("document.querySelector('th[data-field-id=f12]')?.dataset.columnDrop==='after'");
  await h.release(to);
  assert.equal(await h.evaluate('editor.getDocument().tables[0].views[0].options.fieldOrder.at(-1)'),'f2');
  assert.equal(await h.evaluate('editor.getDocument().tables[0].views[0].options.columnWidths.f2'),240);
  assert.equal(await h.evaluate('document.querySelector("[data-cell-record=r1][data-cell-field=f1]").value'),'');
  assert.equal(await h.evaluate('editor.getDocument().tables[0].records[0].values.f1'),'记录1');
});
