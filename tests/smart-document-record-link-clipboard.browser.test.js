import test from 'node:test';
import assert from 'node:assert/strict';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

async function setup(t) {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url:'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten:true });
  const send = (method, args = {}) => cdp.send(method, args, sessionId);
  const run = async expression => {
    const response = await send('Runtime.evaluate', {
      expression:`(async () => (${expression}))()`, awaitPromise:true, returnByValue:true,
    });
    if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
    return response.result.value;
  };
  const waitFor = async expression => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await run(`Boolean(${expression})`)) return;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    assert.fail(`Browser did not reach ${expression}`);
  };
  await send('Page.navigate', { url:host.url });
  await waitFor('window.ready');
  await send('Page.bringToFront');
  const shortcut = async (key, target) => {
    if (target) await run(`document.querySelector(${JSON.stringify(target)}).focus()`);
    const code = `Key${key.toUpperCase()}`, virtual = key.toUpperCase().charCodeAt(0);
    const mac = process.platform === 'darwin';
    const params = { key, code, windowsVirtualKeyCode:virtual, nativeVirtualKeyCode:virtual, modifiers:mac ? 4 : 2 };
    // Headless macOS has no application menu to turn ⌘C/⌘V into native
    // editing commands. Let Chromium generate the trusted clipboard events.
    const command = mac && ({c:'Copy',v:'Paste'})[key];
    await send('Input.dispatchKeyEvent', { type:'rawKeyDown', ...params, ...(command ? {commands:[command]} : {}) });
    await send('Input.dispatchKeyEvent', { type:'keyUp', ...params });
  };
  const cellPadding = target => run(`(() => {
    const cell = document.querySelector(${JSON.stringify(target)}).closest('td');
    cell.scrollIntoView({ block:'nearest', inline:'center' });
    const rect = cell.getBoundingClientRect();
    const x = Math.floor(rect.left + 2), y = Math.floor(rect.top + rect.height / 2);
    if (document.elementFromPoint(x, y) !== cell) throw Error('Mouse point must hit the cell padding');
    return { x, y };
  })()`);
  const clickCellPadding = async (target, button = 'left', modifiers = 0) => {
    const point = await cellPadding(target);
    await send('Input.dispatchMouseEvent', { type:'mousePressed', button, clickCount:1, modifiers, ...point });
    await send('Input.dispatchMouseEvent', { type:'mouseReleased', button, clickCount:1, modifiers, ...point });
  };
  const dragCells = async (from, to) => {
    const initial = await cellPadding(from), final = await cellPadding(to);
    await send('Input.dispatchMouseEvent', { type:'mousePressed', button:'left', buttons:1, clickCount:1, ...initial });
    await send('Input.dispatchMouseEvent', { type:'mouseMoved', button:'left', buttons:1, ...final });
    await send('Input.dispatchMouseEvent', { type:'mouseReleased', button:'left', clickCount:1, ...final });
  };
  const click = async selector => {
    const point = await run(`(() => {
      const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return { x:Math.floor(rect.left + rect.width / 2), y:Math.floor(rect.top + rect.height / 2) };
    })()`);
    await send('Input.dispatchMouseEvent', { type:'mousePressed', button:'left', clickCount:1, ...point });
    await send('Input.dispatchMouseEvent', { type:'mouseReleased', button:'left', clickCount:1, ...point });
  };
  await run(`(() => {
    window.clipboardEvents = [];
    for (const kind of ['copy','paste']) document.addEventListener(kind, event => clipboardEvents.push({
      kind, trusted:event.isTrusted, types:[...event.clipboardData.types], text:event.clipboardData.getData('text/plain'),
    }));
    document.body.insertAdjacentHTML('afterbegin', '<textarea id="fallback" aria-label="测试纯文本剪贴板"></textarea>');
  })()`);
  return { run, send, waitFor, shortcut, clickCellPadding, click, dragCells };
}

const pick = (row, field) => `#app [data-record-row=${row}] [data-action=record-link-pick][data-field-id=${field}]`;
const status = `document.querySelector('#app [data-smart-status]').textContent`;

test('dragging across editable smart table cells supports TSV shortcuts and menus while preserving native text copy', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, send, waitFor, shortcut, click, clickCellPadding } = await setup(t);
  const title = '#app [data-cell-record=a][data-cell-field=title]';
  const amount = '#app [data-cell-record=b][data-cell-field=amount]';
  const points = await run(`[${JSON.stringify(title)}, ${JSON.stringify(amount)}].map(selector => {
    const input = document.querySelector(selector);
    const rect = input.getBoundingClientRect();
    const x = Math.floor(rect.left + rect.width / 2), y = Math.floor(rect.top + rect.height / 2);
    if (document.elementFromPoint(x, y) !== input) throw Error('Expected to drag from the editable cell body');
    return { x, y };
  })`);
  await send('Input.dispatchMouseEvent', { type:'mousePressed', button:'left', buttons:1, clickCount:1, ...points[0] });
  await send('Input.dispatchMouseEvent', { type:'mouseMoved', button:'left', buttons:1, ...points[1] });
  await send('Input.dispatchMouseEvent', { type:'mouseReleased', button:'left', clickCount:1, ...points[1] });
  await shortcut('c');
  await waitFor("clipboardEvents.at(-1)?.kind === 'copy'");
  assert.deepEqual(await run('clipboardEvents.at(-1)'), {
    kind:'copy', trusted:true, types:['text/plain'], text:'第一条\t待办\t2\n第二条\t完成\t5',
  });
  assert.equal(await run("document.querySelectorAll('#app td[data-cell-range]').length"), 6);
  await clickCellPadding(amount, 'right');
  await click('[aria-label=单元格选区] [data-menu-choice=copy]');
  await shortcut('v', '#fallback');
  await waitFor("document.querySelector('#fallback').value === '第一条\\t待办\\t2\\n第二条\\t完成\\t5'");
  await run("document.querySelector('#fallback').value = ''");

  await run("document.querySelector('#app [data-smart-grid]').scrollLeft = 0");
  await click(title);
  assert.equal(await run(`document.activeElement.matches(${JSON.stringify(title)})`), true);
  await run('document.activeElement.setSelectionRange(0, 1)');
  await shortcut('c');
  await shortcut('v', '#fallback');
  await waitFor("document.querySelector('#fallback').value === '第'");
  assert.equal(await run("document.querySelectorAll('#app td[data-cell-range]').length"), 0);
});

test('Shift+click and Shift+Arrow select and copy cells in a readonly smart table', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, send, waitFor, shortcut, clickCellPadding } = await setup(t);
  await run('reopen(false)');
  const cell = (record, column) => `#app [data-record-row=${record}] td:nth-of-type(${column})`;
  await clickCellPadding(cell('a', 1));
  await clickCellPadding(cell('b', 2), 'left', 8);
  const shiftRight = { key:'ArrowRight', code:'ArrowRight', windowsVirtualKeyCode:39, modifiers:8 };
  await send('Input.dispatchKeyEvent', { type:'rawKeyDown', ...shiftRight });
  await send('Input.dispatchKeyEvent', { type:'keyUp', ...shiftRight });
  await shortcut('c');
  await waitFor("clipboardEvents.at(-1)?.kind === 'copy'");
  assert.equal(await run('clipboardEvents.at(-1).text'), '第一条\t待办\t2\n第二条\t完成\t5');
  assert.equal(await run("document.querySelectorAll('#app td[data-cell-range]').length"), 6);
  assert.equal(await run('editor.isDirty()'), false);
});

async function pastePlainText({ run, waitFor, shortcut }, target, text) {
  const previousEvents = await run('clipboardEvents.length');
  await run(`(() => { const input = document.querySelector('#fallback'); input.value = ${JSON.stringify(text)}; input.select(); })()`);
  await shortcut('c', '#fallback');
  await shortcut('v', target);
  await waitFor(`clipboardEvents.length > ${previousEvents} && clipboardEvents.at(-1).kind === 'paste'`);
  const event = await run('clipboardEvents.at(-1)');
  assert.deepEqual({ ...event, text:event.text.replace(/\r\n/g, '\n') }, { kind:'paste', trusted:true, types:['text/plain'], text });
}

test('manual one-way association context menu copies ordered links and pastes clipboard names with a keyboard fallback', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, waitFor, shortcut, click, clickCellPadding } = await setup(t);
  await run(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'relation', title:'物料', type:'recordLink', recordLinkSettings:{ tableId:'stock', multiple:true } });
    table.records[0].values.relation = ['second', 'first'];
    sample.tables.push({ id:'stock', title:'库存', fields:[{ id:'name', title:'物料名', type:'text' }], records:[
      { id:'first', values:{ name:'同名' } }, { id:'second', values:{ name:'同名' } }, { id:'third', values:{ name:'其他物料' } },
    ], views:[{ id:'stock_grid', title:'表格', type:'grid' }] });
    await reopen();
  })()`);
  const menu = '[role=menu][aria-label="关联单元格"]';
  const open = row => clickCellPadding(pick(row, 'relation'), 'right');
  const choose = action => click(`${menu} [data-menu-choice=${action}]`);
  const links = () => run("editor.getDocument().tables[0].records[1].values.relation ?? null");
  await open('a');
  await waitFor(`document.querySelector(${JSON.stringify(menu)})`);
  assert.deepEqual(await run(`[...document.querySelectorAll(${JSON.stringify(menu + ' [role=menuitem]')})].map(item=>item.textContent)`), ['复制','粘贴']);
  await choose('copy');
  await waitFor(`${status}.includes('已复制关联')`);
  await shortcut('v', '#fallback');
  assert.deepEqual(await run(`clipboardEvents.at(-1).types`), ['text/plain','application/x-wenshu-record-link']);
  assert.equal(await run(`document.querySelector('#fallback').value`), '同名、同名');
  await run(`Object.defineProperty(navigator, 'clipboard', { configurable:true, value:{
    readText:async () => { throw new DOMException('Denied','NotAllowedError'); },
  } })`);
  await open('b');
  await choose('paste');
  await waitFor(`${status}.includes(/Mac/i.test(navigator.platform) ? '⌘V' : 'Ctrl+V')`);
  assert.equal(await links(), null);
  await shortcut('v');
  await waitFor(`${status}.includes('已粘贴关联')`);
  assert.deepEqual(await links(), ['second', 'first']);

  await run(`document.querySelector('#app [data-action=undo]').click()`);
  await run(`Object.defineProperty(navigator, 'clipboard', { configurable:true, value:{readText:async () => '其他物料'} })`);
  await open('b');
  await choose('paste');
  await waitFor(`${status}.includes('已粘贴 1 个关联单元格')`);
  assert.deepEqual(await links(), ['third']);
  await run(`document.querySelector('#app [data-action=undo]').click()`);
  assert.equal(await links(), null);

  await run(`Object.defineProperty(navigator, 'clipboard', { configurable:true, value:{
    readText:() => new Promise(resolve => { window.finishClipboardRead = resolve; }),
  } })`);
  await open('b');
  await choose('paste');
  await waitFor(`window.finishClipboardRead`);
  await run(`(() => { document.querySelector('#fallback').focus(); window.finishClipboardRead('其他物料'); })()`);
  assert.equal(await links(), null);
});

test('dragging a consecutive association range repeats a single pasted name and supports one undo', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, waitFor, shortcut, dragCells } = await setup(t);
  await run(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'relation', title:'物料', type:'recordLink', recordLinkSettings:{ tableId:'stock', multiple:true } });
    table.records[0].values.relation = ['old'];
    sample.tables.push({ id:'stock', title:'库存', fields:[{ id:'name', title:'物料名', type:'text' }], records:[
      { id:'old', values:{ name:'原件' } }, { id:'new', values:{ name:'新件' } },
    ], views:[{ id:'stock_grid', title:'表格', type:'grid' }] });
    await reopen();
  })()`);
  const values = () => run("editor.getDocument().tables[0].records.map(record => record.values.relation ?? null)");
  const selected = () => run("[...document.querySelectorAll('td[data-cell-range]')].map(cell => cell.closest('tr').dataset.recordRow)");
  await run("(() => { const input = document.querySelector('#fallback'); input.value = '新件'; input.select(); })()");
  await shortcut('c', '#fallback');
  await dragCells(pick('a','relation'), pick('b','relation'));
  assert.deepEqual(await selected(), ['a', 'b']);
  await shortcut('v');
  await waitFor(`${status}.includes('已粘贴 2 个关联单元格')`);
  assert.deepEqual(await values(), [['new'], ['new']]);
  assert.deepEqual(await selected(), ['a', 'b']);
  await run("document.querySelector('#app [data-action=undo]').click()");
  assert.deepEqual(await values(), [['old'], null]);
  assert.deepEqual(await selected(), []);
});

test('Ctrl+D fills a selected one-way association range from its top cell in one undoable change', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, waitFor, shortcut, clickCellPadding, dragCells } = await setup(t);
  await run(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'relation', title:'物料', type:'recordLink', recordLinkSettings:{ tableId:'stock', multiple:true } });
    table.records[0].values.relation = ['second','first'];
    table.records[1].values.relation = ['old'];
    table.records.push({ id:'thirdRow', values:{ title:'第三条' } }, { id:'fourthRow', values:{ title:'第四条', relation:['old'] } });
    sample.tables.push({ id:'stock', title:'库存', fields:[{ id:'name', title:'物料名', type:'text' }], records:[
      { id:'first', values:{ name:'同名' } }, { id:'second', values:{ name:'同名' } }, { id:'old', values:{ name:'原件' } },
    ], views:[{ id:'stock_grid', title:'表格', type:'grid' }] });
    await reopen();
  })()`);
  const values = () => run("editor.getDocument().tables[0].records.map(record => record.values.relation ?? null)");
  const before = [['second','first'],['old'],null,['old']];
  await clickCellPadding(pick('b','relation'));
  await shortcut('d');
  assert.deepEqual(await values(), before);
  await dragCells(pick('thirdRow','relation'), pick('a','relation'));
  assert.deepEqual(await run("[...document.querySelectorAll('[data-cell-range]')].map(cell => cell.closest('tr').dataset.recordRow)"), ['a','b','thirdRow']);
  await shortcut('d');
  await waitFor("editor.getDocument().tables[0].records[2].values.relation?.includes('first')");
  assert.deepEqual(await values(), [['second','first'],['second','first'],['second','first'],['old']]);
  assert.equal(await run('clipboardEvents.length'), 0);
  assert.equal(await run("document.querySelectorAll('[data-cell-range]').length"), 3);
  await run("document.querySelector('#app [data-action=undo]').click()");
  assert.deepEqual(await values(), before);
  await dragCells(pick('thirdRow','relation'), pick('fourthRow','relation'));
  await shortcut('d');
  await waitFor(`${status}.includes('已向下填充 1 个关联单元格')`);
  assert.deepEqual(await values(), [['second','first'],['old'],null,null]);
  await run("document.querySelector('#app [data-action=undo]').click()");
  assert.deepEqual(await values(), before);
});

test('Shift+arrows and Shift+click adjust one-way association selection used by fill down', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, send, waitFor, shortcut, clickCellPadding } = await setup(t);
  await run(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'relation', title:'物料', type:'recordLink', recordLinkSettings:{ tableId:'stock', multiple:true } });
    table.records[0].values.relation = ['item'];
    table.records.push({ id:'thirdRow', values:{ title:'第三条' } });
    sample.tables.push({ id:'stock', title:'库存', fields:[{ id:'name', title:'物料名', type:'text' }],
      records:[{ id:'item', values:{ name:'甲' } }], views:[{ id:'stock_grid', title:'表格', type:'grid' }] });
    await reopen();
  })()`);
  const arrow = async (key, shifted = true) => {
    const params = { key, code:key, modifiers:shifted ? 8 : 0, windowsVirtualKeyCode:key === 'ArrowUp' ? 38 : 40 };
    await send('Input.dispatchKeyEvent', { type:'rawKeyDown', ...params });
    await send('Input.dispatchKeyEvent', { type:'keyUp', ...params });
  };
  const selected = () => run("[...document.querySelectorAll('[data-cell-range]')].map(cell => cell.closest('tr').dataset.recordRow)");
  const focused = () => run('document.activeElement.dataset.recordId');
  const values = () => run("editor.getDocument().tables[0].records.map(record => record.values.relation ?? null)");
  const initial = [['item'],null,null];
  await clickCellPadding(pick('a','relation'));
  await arrow('ArrowDown');
  await arrow('ArrowDown');
  assert.deepEqual(await selected(), ['a','b','thirdRow']);
  assert.equal(await focused(), 'a');
  await arrow('ArrowUp');
  assert.deepEqual(await selected(), ['a','b']);
  await shortcut('d');
  await waitFor(`${status}.includes('已向下填充 1 个关联单元格')`);
  assert.deepEqual(await values(), [['item'],['item'],null]);
  await arrow('ArrowDown');
  assert.deepEqual(await selected(), ['a','b','thirdRow'], 'the range endpoint is preserved after fill');
  await arrow('ArrowDown', false);
  assert.deepEqual(await selected(), []);
  assert.equal(await focused(), 'b');
  await run("document.querySelector('#app [data-action=undo]').click()");
  assert.deepEqual(await values(), initial);
  await clickCellPadding(pick('thirdRow','relation'));
  await clickCellPadding(pick('a','relation'), 'left', 8);
  assert.deepEqual(await selected(), ['a','b','thirdRow']);
  assert.equal(await focused(), 'thirdRow');
  await arrow('ArrowDown');
  assert.deepEqual(await selected(), ['b','thirdRow']);
  await arrow('ArrowUp');
  await shortcut('d');
  await waitFor(`${status}.includes('已向下填充 2 个关联单元格')`);
  assert.deepEqual(await values(), [['item'],['item'],['item']]);
});

test('clicking grid cell padding enables native copy and paste of ordered dual links without opening the picker', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, waitFor, shortcut, clickCellPadding } = await setup(t);
  await run(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'dual', title:'双向物料', type:'recordLink', recordLinkSettings:{ tableId:'stock', multiple:true, reciprocalFieldId:'owners' } });
    table.records[0].values.dual = ['second','first'];
    table.records[1].values.dual = ['third'];
    sample.tables.push({ id:'stock', title:'库存', fields:[
      { id:'name', title:'物料名', type:'text' },
      { id:'owners', title:'来源记录', type:'recordLink', recordLinkSettings:{ tableId:'t', multiple:true, reciprocalFieldId:'dual' } },
    ], records:[
      { id:'first', values:{ name:'同名', owners:['a'] } },
      { id:'second', values:{ name:'同名', owners:['a'] } },
      { id:'third', values:{ name:'原关联', owners:['b'] } },
    ], views:[{ id:'stock_grid', title:'表格', type:'grid' }] });
    await reopen();
  })()`);
  const values = () => run(`editor.getDocument().tables.map(table => table.records.map(record => record.values.dual ?? record.values.owners ?? null))`);
  const before = [[['second','first'],['third']],[['a'],['a'],['b']]];
  const after = [[['second','first'],['second','first']],[['a','b'],['a','b'],null]];
  await clickCellPadding(pick('a','dual'));
  assert.equal(await run(`document.activeElement.getAttribute('data-record-id')`), 'a');
  assert.equal(await run(`Boolean(document.querySelector('#app .sd-panel'))`), false);
  await shortcut('c');
  await waitFor(`clipboardEvents.some(event => event.kind === 'copy' && event.trusted)`);
  assert.deepEqual(await run(`clipboardEvents.at(-1).types`), ['text/plain','application/x-wenshu-record-link']);
  assert.equal(await run(`clipboardEvents.at(-1).text`), '同名、同名');
  await shortcut('v', '#fallback');
  assert.equal(await run(`document.querySelector('#fallback').value`), '同名、同名');
  await clickCellPadding(pick('b','dual'));
  assert.equal(await run(`document.activeElement.getAttribute('data-record-id')`), 'b');
  assert.equal(await run(`Boolean(document.querySelector('#app .sd-panel'))`), false);
  await shortcut('v');
  await waitFor(`clipboardEvents.at(-1).kind === 'paste' && clipboardEvents.at(-1).trusted`);
  assert.deepEqual(await values(), after);
  assert.equal(await run(`Boolean(document.querySelector('#app .sd-record-detail'))`), false);
  assert.equal(await run(`document.activeElement.dataset.recordId`), 'b');
  await run(`document.querySelector('#app [data-action=undo]').click()`);
  assert.deepEqual(await values(), before);
  await run(`document.querySelector('#app [data-action=redo]').click()`);
  assert.deepEqual(await values(), after);
  assert.equal(await run('editor.save()'), true);
  await run('reopen()');
  assert.deepEqual(await values(), after);
});

test('native link paste checks source, editor identity and stale navigation', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, waitFor, shortcut } = await setup(t);
  await run(`(async () => {
    const table = sample.tables[0];
    const source = { tableId:'stock', multiple:false };
    table.fields.push({ id:'link', title:'按数量关联', type:'recordLink', recordLinkSettings:{ ...source,
      filter:{ mode:'all', rules:[{ targetFieldId:'code', currentFieldId:'amount', operator:'eq' }] },
    } }, { id:'other_link', title:'其他关联列', type:'recordLink', recordLinkSettings:{ ...source, tableId:'other_stock' } });
    table.records[0].values.link = ['first'];
    table.records[1].values.link = ['third'];
    sample.tables.push({ ...structuredClone(table), id:'other', title:'具有相同行和字段 ID 的其他数据表' });
    sample.tables.push({ id:'stock', title:'库存', fields:[
      { id:'name', title:'物料名', type:'text' }, { id:'code', title:'编号', type:'number' },
    ], records:[{ id:'first', values:{ name:'合法名称', code:2 } }, { id:'third', values:{ name:'原关联', code:5 } }],
    views:[{ id:'stock_grid', title:'表格', type:'grid' }] });
    sample.tables.push({ ...structuredClone(sample.tables.at(-1)), id:'other_stock', title:'其他库存' });
    await reopen(true, { onState() {
      if (!window.switchDuringLinkCommit) return;
      window.switchDuringLinkCommit = false;
      void editor.selectView('kanban');
    } });
  })()`);
  const destination = `editor.getDocument().tables[0].records.find(record => record.id === 'b').values`;
  const before = await run(destination);
  await run(`(() => { const input = document.querySelector('#fallback'); input.value = 'first'; input.select(); })()`);
  await shortcut('c', '#fallback');
  await shortcut('v', pick('b','link'));
  await waitFor(`${status}.includes('部分内容粘贴失败')`);
  assert.deepEqual(await run(destination), before, 'plain text only matches titles');
  await shortcut('c', pick('a','link'));
  await shortcut('v', pick('b','other_link'));
  await waitFor(`${status}.includes('部分内容粘贴失败')`);
  assert.deepEqual(await run(destination), before);
  await run(`editor.selectView('grid', { tableId:'other' })`);
  await shortcut('v', pick('b','link'));
  await waitFor(`${status}.includes('同一关联字段')`);
  assert.deepEqual(await run(`editor.getDocument().tables[1].records.find(record => record.id === 'b').values.link`), ['third']);
  await run(`editor.selectView('grid', { tableId:'t' })`);

  await run(`(() => {
    const input = document.querySelector('#app [data-cell-record=b][data-cell-field=title]');
    input.value = '已暂存标题';
    input.dispatchEvent(new Event('input', { bubbles:true }));
    window.switchDuringLinkCommit = true;
  })()`);
  await shortcut('v', pick('b','link'));
  await waitFor(`document.querySelector('[data-smart-kanban]')`);
  assert.deepEqual(await run(`${destination}.link`), ['third']);
  await run(`editor.selectView('grid')`);
  await shortcut('v', pick('b','link'));
  assert.deepEqual(await run(`${destination}.link`), ['first']);
  await run('editor.setEditable(false)');
  await run('editor.setEditable(true)');
  await shortcut('v', pick('b','link'));
  await waitFor(`${status}.includes('同一关联字段')`);
  assert.deepEqual(await run(`${destination}.link`), ['first']);
  await run('reopen()');
  await shortcut('v', pick('b','link'));
  await waitFor(`${status}.includes('同一关联字段')`);
  assert.deepEqual(await run(`${destination}.link`), ['third']);
});

test('native one-way association paste preserves ordered IDs across columns with the same source', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, waitFor, shortcut, clickCellPadding } = await setup(t);
  await run(`(async () => {
    const table = sample.tables[0];
    const source = { tableId:'stock', multiple:true };
    table.fields.push(
      { id:'copy_from', title:'来源关联', type:'recordLink', recordLinkSettings:source },
      { id:'paste_into', title:'同源关联', type:'recordLink', recordLinkSettings:{ ...source, viewId:'stock_grid' } },
      { id:'paste_single', title:'单选关联', type:'recordLink', recordLinkSettings:{ ...source, multiple:false } },
    );
    table.records[0].values.copy_from = ['item_b', 'item_a'];
    table.records[1].values.paste_into = ['item_c'];
    table.records[1].values.paste_single = ['item_c'];
    sample.tables.push({ id:'stock', title:'库存', fields:[{ id:'name', title:'名称', type:'text' }],
      records:[
        { id:'item_a', values:{ name:'同名' } },
        { id:'item_b', values:{ name:'同名' } },
        { id:'item_c', values:{ name:'原值' } },
      ], views:[{ id:'stock_grid', title:'表格', type:'grid' }],
    });
    await reopen();
  })()`);
  const values = field => run(`editor.getDocument().tables[0].records[1].values.${field}`);
  await clickCellPadding(pick('a','copy_from'));
  await shortcut('c');
  await clickCellPadding(pick('b','paste_into'));
  await shortcut('v');
  await waitFor(`${status}.includes('已粘贴关联')`);
  assert.deepEqual(await values('paste_into'), ['item_b', 'item_a']);
  await shortcut('z');
  assert.deepEqual(await values('paste_into'), ['item_c']);
  await shortcut('v', pick('b','paste_into'));
  await waitFor(`${status}.includes('已粘贴关联')`);
  await shortcut('v', pick('b','paste_single'));
  await waitFor(`${status}.includes('已粘贴关联')`);
  assert.deepEqual(await values('paste_single'), ['item_b', 'item_a']);
  await shortcut('z');
  assert.deepEqual(await values('paste_single'), ['item_c']);
  await shortcut('v', pick('b','paste_single'));
  await waitFor(`${status}.includes('已粘贴关联')`);
  assert.equal(await run('editor.save()'), true);
  await run('reopen()');
  assert.deepEqual(await values('paste_into'), ['item_b', 'item_a']);
  assert.deepEqual(await values('paste_single'), ['item_b', 'item_a']);
  assert.equal(await run('editor.getDocument().tables[0].fields.find(field => field.id === "paste_single").recordLinkSettings.multiple'), false);
  const invalidUpdate = await run(`(async () => {
    const { applySmartDocumentOperations } = await import('/core/smart-document.js');
    try {
      applySmartDocumentOperations(editor.getDocument(), [{ type:'record:update', tableId:'t', recordId:'b',
        values:{ paste_single:['item_b','item_c'] } }]);
    } catch (error) { return error.message; }
  })()`);
  assert.match(invalidUpdate, /只能关联一条记录/u);
});

test('native association range paste preserves row order, skips blank source cells and supports one undo', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, waitFor, shortcut, dragCells } = await setup(t);
  await run(`(async () => {
    const table = sample.tables[0];
    table.fields.push(
      { id:'source_link', title:'来源', type:'recordLink', recordLinkSettings:{ tableId:'stock', multiple:true } },
      { id:'filtered_link', title:'指定视图单选', type:'recordLink',
        recordLinkSettings:{ tableId:'stock', viewId:'stock_grid', multiple:false } },
    );
    table.records[0].values.source_link = ['alpha'];
    table.records[1].values.source_link = ['beta','alpha'];
    for (const record of table.records) record.values.filtered_link = ['gamma'];
    table.records.push({ id:'c', values:{ title:'第三条', filtered_link:['gamma'] } });
    sample.tables.push({ id:'stock', title:'库存', fields:[{ id:'name', title:'名称', type:'text' }],
      records:[{ id:'alpha', values:{ name:'同名' } }, { id:'beta', values:{ name:'同名' } }, { id:'gamma', values:{ name:'丙' } }],
      views:[{ id:'stock_grid', title:'仅丙', type:'grid', options:{ filters:[{ fieldId:'name', operator:'eq', value:'丙' }] } }],
    });
    await reopen();
  })()`);
  const values = () => run('editor.getDocument().tables[0].records.map(record => record.values.filtered_link)');
  const original = [['gamma'], ['gamma'], ['gamma']];
  await dragCells(pick('b','source_link'), pick('a','source_link'));
  await shortcut('c');
  await shortcut('v', pick('b','filtered_link'));
  await waitFor(`${status}.includes('已粘贴关联')`);
  assert.deepEqual(await values(), [['gamma'], ['alpha'], ['beta','alpha']]);
  await shortcut('z');
  assert.deepEqual(await values(), original);

  await dragCells(pick('c','source_link'), pick('b','source_link'));
  await shortcut('c');
  await shortcut('v', pick('a','filtered_link'));
  await waitFor(`${status}.includes('已粘贴关联')`);
  assert.deepEqual(await values(), [['beta','alpha'], ['gamma'], ['gamma']]);
  await shortcut('z');
  assert.deepEqual(await values(), original);
});

for (const [scopeName, scope] of [
  ['a fixed picker condition', { filter:{ mode:'all', rules:[{ targetFieldId:'name', operator:'eq', value:'乙' }] } }],
  ['a specified-value picker condition', { filter:{ mode:'all', rules:[{ targetFieldId:'name', operator:'in', value:['乙'] }] } }],
  ['a filtered source view', { viewId:'stock_grid' }],
  ['a current-row picker condition', { filter:{ mode:'all', rules:[{ targetFieldId:'name', currentFieldId:'title', operator:'eq' }] } }],
]) test(`structured one-way grid transfers preserve existing links outside ${scopeName}`, {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, waitFor, shortcut, dragCells } = await setup(t);
  await run(`(async () => {
    const table = sample.tables[0];
    const source = { tableId:'stock', multiple:true };
    table.fields.push(
      { id:'source_link', title:'全部物料', type:'recordLink', recordLinkSettings:source },
      { id:'filtered_link', title:'只可选择乙', type:'recordLink', recordLinkSettings:{ ...source, ...${JSON.stringify(scope)} } },
    );
    table.records[0].values.source_link = ['alpha', 'beta'];
    table.records[0].values.filtered_link = ['alpha'];
    table.records[1].values.filtered_link = ['beta'];
    sample.tables.push({ id:'stock', title:'库存', fields:[{ id:'name', title:'名称', type:'text' }],
      records:[{ id:'alpha', values:{ name:'甲' } },{ id:'beta', values:{ name:'乙' } }],
      views:[{ id:'stock_grid', title:'表格', type:'grid', options:{ filters:[{ fieldId:'name', operator:'eq', value:'乙' }] } }],
    });
    await reopen();
  })()`);
  const values = () => run('editor.getDocument().tables[0].records[1].values.filtered_link');
  await shortcut('c', pick('a','source_link'));
  await shortcut('v', pick('b','filtered_link'));
  await waitFor(`${status}.includes('已粘贴关联')`);
  assert.deepEqual(await values(), ['alpha', 'beta']);
  await shortcut('z');
  assert.deepEqual(await values(), ['beta']);

  await shortcut('c', pick('a','filtered_link'));
  await shortcut('v', pick('b','filtered_link'));
  await waitFor(`${status}.includes('已粘贴关联')`);
  assert.deepEqual(await values(), ['alpha']);
  await shortcut('z');
  await dragCells(pick('a','filtered_link'), pick('b','filtered_link'));
  await shortcut('d');
  await waitFor(`${status}.includes('已向下填充 1 个关联单元格')`);
  assert.deepEqual(await values(), ['alpha']);
  await shortcut('z');
  assert.deepEqual(await values(), ['beta']);

  await run(`(() => { const input = document.querySelector('#fallback'); input.value = '甲'; input.select(); })()`);
  await shortcut('c', '#fallback');
  await shortcut('v', pick('b','filtered_link'));
  await waitFor(`${status}.includes('已粘贴 1 个关联单元格')`);
  assert.deepEqual(await values(), ['alpha']);
  await shortcut('z');
  assert.deepEqual(await values(), ['beta']);
});

test('a readable WPS source permits scoped link transfers and stops them when source access is lost', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, waitFor, shortcut, dragCells } = await setup(t);
  await run(`(async () => {
    const wpsSource = { driveId:'synthetic_drive', fileId:'synthetic_source' };
    const external = { version:1, activeTableId:'stock', tables:[{
      id:'stock', title:'跨文件来源', fields:[{ id:'name', title:'名称', type:'text' }],
      records:[{ id:'alpha', values:{ name:'合成跨文件甲' } }], views:[{ id:'stock_grid', title:'表格', type:'grid' }],
    }] };
    const table = sample.tables[0];
    table.fields.push({ id:'external', title:'跨文件关联', type:'recordLink', recordLinkSettings:{
      tableId:'stock', multiple:true, wpsSource,
      filter:{ mode:'all', rules:[{ targetFieldId:'name', operator:'empty' }] },
    } });
    table.records[0].values.external = ['alpha'];
    window.sourceAvailable = true;
    await reopen(true, { resolveWpsRelationSource:(_id, file) =>
      sourceAvailable && file?.fileId === wpsSource.fileId ? external : undefined });
  })()`);
  const values = () => run('editor.getDocument().tables[0].records[1].values.external');
  await shortcut('c', pick('a','external'));
  await shortcut('v', pick('b','external'));
  await waitFor(`${status}.includes('已粘贴关联')`);
  assert.deepEqual(await values(), ['alpha']);
  await shortcut('z');
  assert.equal(await values(), null);
  await dragCells(pick('a','external'), pick('b','external'));
  await shortcut('d');
  await waitFor(`${status}.includes('已向下填充 1 个关联单元格')`);
  assert.deepEqual(await values(), ['alpha']);
  await shortcut('z');
  assert.equal(await values(), null);

  await run('window.sourceAvailable = false');
  await shortcut('v', pick('b','external'));
  await waitFor(`${status}.includes('关联来源已不可用')`);
  assert.equal(await values(), null);
  await dragCells(pick('a','external'), pick('b','external'));
  await shortcut('d');
  await waitFor(`${status}.includes('关联来源已不可用')`);
  assert.equal(await values(), null);
});

test('native WPS cross-column paste keeps ordered IDs only within the same authorized source', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, waitFor, shortcut, click, send } = await setup(t);
  await send('Emulation.setDeviceMetricsOverride', { width:1920, height:900, deviceScaleFactor:1, mobile:false });
  await run(`(async () => {
    const wpsSource = { driveId:'test_drive', fileId:'test_file' };
    const otherSource = { driveId:'other_drive', fileId:'test_file' };
    const external = { version:1, activeTableId:'stock', tables:[{
      id:'stock', title:'独立来源', fields:[{ id:'name', title:'名称', type:'text' }],
      records:[{ id:'alpha', values:{ name:'合成甲' } }, { id:'beta', values:{ name:'合成乙' } }],
      views:[{ id:'stock_grid', title:'表格', type:'grid' }],
    }] };
    const source = { tableId:'stock', multiple:true, wpsSource };
    const table = sample.tables[0];
    table.fields.push(
      { id:'all_links', title:'全部来源', type:'recordLink', recordLinkSettings:source },
      { id:'filtered_links', title:'筛选来源', type:'recordLink', recordLinkSettings:{ ...source,
        filter:{ mode:'all', rules:[{ targetFieldId:'name', operator:'empty' }] } } },
      { id:'other_links', title:'异源', type:'recordLink', recordLinkSettings:{ ...source, wpsSource:otherSource } },
    );
    table.records[0].values.all_links = ['beta', 'alpha'];
    table.records[1].values.other_links = ['alpha'];
    window.sourceAvailable = true;
    await reopen(true, { resolveWpsRelationSource:(_id, file) =>
      sourceAvailable && file?.fileId === wpsSource.fileId ? external : undefined });
  })()`);
  const values = () => run('(({filtered_links, other_links}) => [filtered_links, other_links])(editor.getDocument().tables[0].records[1].values)');
  await click(pick('b','filtered_links'));
  await waitFor(`document.querySelector('[data-record-link-picker] [data-record-link-empty]:not([hidden])')`);
  assert.equal(await run(`document.querySelectorAll('[data-record-link-picker] [data-record-link-row]:not([hidden])').length`), 0);
  const escape = { key:'Escape', code:'Escape', windowsVirtualKeyCode:27 };
  await send('Input.dispatchKeyEvent', { type:'rawKeyDown', ...escape });
  await send('Input.dispatchKeyEvent', { type:'keyUp', ...escape });
  await waitFor(`!document.querySelector('[data-record-link-picker]')`);
  await shortcut('c', pick('a','all_links'));
  await shortcut('v', pick('b','filtered_links'));
  await waitFor(`${status}.includes('已粘贴关联')`);
  assert.deepEqual(await values(), [['beta','alpha'], ['alpha']]);
  await shortcut('z');
  assert.deepEqual(await values(), [null, ['alpha']]);

  await shortcut('v', pick('b','other_links'));
  await waitFor(`${status}.includes('部分内容粘贴失败')`);
  assert.deepEqual(await values(), [null, ['alpha']], 'a different drive cannot reuse copied IDs even when record IDs and labels match');
  await run('window.sourceAvailable = false');
  await shortcut('v', pick('b','filtered_links'));
  await waitFor(`${status}.includes('关联来源已不可用')`);
  assert.deepEqual(await values(), [null, ['alpha']]);
});

test('a filtered WPS one-way column accepts source titles pasted as text while source access is active', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, waitFor, shortcut } = await setup(t);
  await run(`(async () => {
    const wpsSource = { driveId:'test_drive', fileId:'test_file' };
    const source = { version:1, activeTableId:'stock', tables:[{
      id:'stock', title:'独立来源', fields:[{ id:'name', title:'名称', type:'text' }],
      records:[{ id:'alpha', values:{ name:'合成跨文件甲' } }], views:[{ id:'stock_grid', title:'表格', type:'grid' }],
    }] };
    sample.tables[0].fields.push({ id:'external', title:'受限关联', type:'recordLink', recordLinkSettings:{
      tableId:'stock', multiple:true, wpsSource, filter:{ mode:'all', rules:[{ targetFieldId:'name', operator:'empty' }] },
    } });
    window.sourceAvailable = true;
    await reopen(true, { resolveWpsRelationSource:(_id, file) => sourceAvailable && file?.fileId === wpsSource.fileId ? source : undefined });
    const input = document.querySelector('#fallback');
    input.value = '合成跨文件甲'; input.select();
  })()`);
  const values = () => run('editor.getDocument().tables[0].records[1].values.external');
  await shortcut('c', '#fallback');
  await shortcut('v', pick('b','external'));
  await waitFor(`${status}.includes('已粘贴 1 个关联单元格')`);
  assert.deepEqual(await values(), ['alpha']);
  await shortcut('z');
  assert.equal(await values(), null);
  await run('window.sourceAvailable = false');
  await shortcut('v', pick('b','external'));
  await waitFor(`${status}.includes('关联来源已不可用')`);
  assert.equal(await values(), null);
});

test('Ctrl+D fills date and one-way association across a formula in one undoable change', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, send, waitFor, shortcut, dragCells } = await setup(t);
  await send('Emulation.setDeviceMetricsOverride', { width:1920, height:900, deviceScaleFactor:1, mobile:false });
  await run(`(async () => {
    const table = sample.tables[0];
    table.fields.push(
      { id:'double_amount', title:'两倍数量', type:'formula', formula:'[@amount]*2' },
      { id:'relation', title:'物料', type:'recordLink', recordLinkSettings:{ tableId:'stock', multiple:true } },
    );
    table.records[0].values.relation = ['second','first'];
    table.records[1].values.relation = ['first'];
    sample.tables.push({ id:'stock', title:'来源', fields:[{ id:'name', title:'名称', type:'text' }],
      records:[{ id:'first', values:{ name:'同名' } }, { id:'second', values:{ name:'同名' } }],
      views:[{ id:'stock_grid', title:'表格', type:'grid' }] });
    await reopen();
  })()`);
  const values = () => run(`(({end, relation, double_amount}) => [end, relation, double_amount ?? null])
    (editor.getDocument().tables[0].records[1].values)`);
  await dragCells('#app [data-record-row=a] [data-cell-field=end]', pick('b','relation'));
  assert.equal(await run(`document.querySelectorAll('[data-cell-range]').length`), 6);
  await shortcut('d');
  await waitFor(`(${status}).includes('已向下填充 2 个单元格')`);
  assert.deepEqual(await values(), ['2026-11-08', ['second','first'], null]);
  assert.equal(await run(`document.querySelector('#app [data-record-row=b] [data-grid-field-id=double_amount]').textContent`), '10');
  assert.equal(await run(`document.querySelectorAll('[data-cell-range]').length`), 6);
  await shortcut('z');
  assert.deepEqual(await values(), ['2026-11-10', ['first'], null]);
});

test('Ctrl+D fills each selected one-way association column with its own top cell', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, send, waitFor, shortcut, dragCells, clickCellPadding } = await setup(t);
  await send('Emulation.setDeviceMetricsOverride', { width:1920, height:900, deviceScaleFactor:1, mobile:false });
  await run(`(async () => {
    const wpsSource = { driveId:'test_drive', fileId:'test_file' };
    const external = { version:1, activeTableId:'stock', tables:[{
      id:'stock', title:'独立来源', fields:[{ id:'name', title:'名称', type:'text' }],
      records:[{ id:'alpha', values:{ name:'合成跨文件甲' } }], views:[{ id:'stock_grid', title:'表格', type:'grid' }],
    }] };
    const table = sample.tables[0];
    table.fields.push(
      { id:'local_link', title:'本地单选关联', type:'recordLink', recordLinkSettings:{ tableId:'local', viewId:'local_grid', multiple:false } },
      { id:'external_link', title:'跨文件关联', type:'recordLink', recordLinkSettings:{ tableId:'stock', multiple:true, wpsSource,
        filter:{ mode:'all', rules:[{ targetFieldId:'name', operator:'empty' }] } } },
      { id:'copy_from', title:'本地多选关联', type:'recordLink', recordLinkSettings:{ tableId:'local', multiple:true } },
    );
    table.records[0].values.local_link = ['l1']; table.records[0].values.external_link = ['alpha'];
    table.records[0].values.copy_from = ['l2', 'l1'];
    table.records[1].values.local_link = ['l2'];
    sample.tables.push({ id:'local', title:'本地来源', fields:[{ id:'name', title:'名称', type:'text' }],
      records:[{ id:'l1', values:{ name:'本地甲' } }, { id:'l2', values:{ name:'本地乙' } }],
      views:[{ id:'local_grid', title:'仅显示乙', type:'grid', options:{ filters:[{ fieldId:'name', operator:'eq', value:'本地乙' }] } }],
    });
    window.sourceAvailable = true;
    await reopen(true, { resolveWpsRelationSource:(_id, file) => sourceAvailable && file?.fileId === wpsSource.fileId ? external : undefined });
  })()`);
  const values = () => run('(({local_link, external_link}) => [local_link, external_link])(editor.getDocument().tables[0].records[1].values)');
  const select = () => dragCells(pick('b','external_link'), pick('a','local_link'));
  const shiftArrow = async (key, windowsVirtualKeyCode) => {
    const params = { key, code:key, modifiers:8, windowsVirtualKeyCode };
    await send('Input.dispatchKeyEvent', { type:'rawKeyDown', ...params });
    await send('Input.dispatchKeyEvent', { type:'keyUp', ...params });
  };
  await clickCellPadding(pick('b','external_link'));
  await shiftArrow('ArrowLeft', 37);
  assert.equal(await run(`document.querySelectorAll('[data-cell-range]').length`), 2);
  await shiftArrow('ArrowUp', 38);
  assert.equal(await run(`document.querySelectorAll('[data-cell-range]').length`), 4);
  await shortcut('d');
  await waitFor(`${status}.includes('已向下填充 2 个关联单元格')`);
  assert.deepEqual(await values(), [['l1'], ['alpha']], 'a filtered source view does not drop the single association from the grid');
  assert.equal(await run(`document.querySelectorAll('[data-cell-range]').length`), 4);
  await shiftArrow('ArrowRight', 39);
  assert.deepEqual(await run(`[...document.querySelectorAll('[data-cell-range]')].map(cell =>
    cell.querySelector('[data-action=record-link-pick]').dataset.fieldId)`), ['external_link','external_link']);
  await shiftArrow('ArrowLeft', 37);
  await shiftArrow('ArrowLeft', 37);
  assert.equal(await run(`document.querySelectorAll('[data-cell-range]').length`), 6, 'the rectangle extends across the neighboring non-association column');
  await shortcut('z');
  assert.deepEqual(await values(), [['l2'], null]);
  await clickCellPadding(pick('b','external_link'));
  await clickCellPadding(pick('a','local_link'), 'left', 8);
  assert.equal(await run(`document.querySelectorAll('[data-cell-range]').length`), 4, 'Shift+click selects both association columns');
  await select();
  await run('window.sourceAvailable = false');
  await shortcut('d');
  await waitFor(`${status}.includes('关联来源已不可用')`);
  assert.deepEqual(await values(), [['l2'], null], 'a source access failure leaves the entire selected rectangle unchanged');

  await run('window.sourceAvailable = true');
  await shortcut('c', pick('a', 'copy_from'));
  await waitFor(`${status}.includes('已复制关联')`);
  await shortcut('v', pick('a', 'local_link'));
  await waitFor(`${status}.includes('已粘贴关联')`);
  const topLinks = () => run('editor.getDocument().tables[0].records[0].values.local_link');
  assert.deepEqual(await topLinks(), ['l2', 'l1']);
  await select();
  await shortcut('d');
  await waitFor(`/已向下填充|只能关联一条记录/u.test(${status})`);
  assert.match(await run(status), /已向下填充 2 个关联单元格/u);
  assert.deepEqual(await values(), [['l2', 'l1'], ['alpha']], 'fill preserves both pasted IDs and their order even outside the source view');
  await shortcut('z');
  assert.deepEqual(await values(), [['l2'], null], 'one undo restores both columns');
  assert.deepEqual(await topLinks(), ['l2', 'l1'], 'undo retains the original pasted associations');
  await select();
  await run('window.sourceAvailable = false');
  await shortcut('d');
  await waitFor(`${status}.includes('关联来源已不可用')`);
  assert.deepEqual(await values(), [['l2'], null], 'a denied source also prevents an otherwise valid single-column transfer');
});

test('native relation paste rejects targets outside the source view and reciprocal cardinality conflicts atomically', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, waitFor, shortcut } = await setup(t);
  await run(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'dual', title:'双向物料', type:'recordLink', recordLinkSettings:{
      tableId:'stock', viewId:'available', multiple:false, reciprocalFieldId:'owners',
    } });
    table.records[0].values.dual = ['first'];
    table.records[1].values.dual = ['third'];
    sample.tables.push({ id:'stock', title:'库存', fields:[
      { id:'name', title:'物料名', type:'text' }, { id:'shown', title:'可用', type:'checkbox' },
      { id:'owners', title:'来源记录', type:'recordLink', recordLinkSettings:{ tableId:'t', multiple:false, reciprocalFieldId:'dual' } },
    ], records:[
      { id:'first', values:{ name:'物料甲', shown:true, owners:['a'] } },
      { id:'third', values:{ name:'物料乙', shown:true, owners:['b'] } },
    ], views:[{ id:'available', title:'可用', type:'grid', options:{ filters:[{ fieldId:'shown', operator:'eq', value:true }] } }] });
    await reopen();
  })()`);
  const values = () => run(`editor.getDocument().tables.map(table => table.records.map(record => record.values.dual ?? record.values.owners ?? null))`);
  const original = [[['first'],['third']],[['a'],['b']]];
  await shortcut('c', pick('a','dual'));
  await shortcut('v', pick('b','dual'));
  await waitFor(`${status}.includes('对应的双向关联字段只能关联一条记录')`);
  assert.deepEqual(await values(), original);
  await run(`(() => {
    const next = structuredClone(editor.getDocument());
    next.tables[1].records[0].values.shown = false;
    editor.acknowledge(next);
  })()`);
  await shortcut('v', pick('b','dual'));
  await waitFor(`${status}.includes('不符合关联条件')`);
  assert.deepEqual(await values(), original);
});

test('native text paste resolves ordered names across visible rows and leaves unmatchable cells unchanged', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, waitFor, shortcut, clickCellPadding } = await setup(t);
  await run(`(async () => {
    const table = sample.tables[0];
    table.fields.push(
      { id:'links', title:'多选关联', type:'recordLink', recordLinkSettings:{ tableId:'stock', multiple:true } },
      { id:'single', title:'单选关联', type:'recordLink', recordLinkSettings:{ tableId:'stock', multiple:false } },
      { id:'scoped', title:'按数量选择', type:'recordLink', recordLinkSettings:{ tableId:'stock', multiple:true,
        filter:{ mode:'all', rules:[{ targetFieldId:'code', currentFieldId:'amount', operator:'eq' }] } } },
    );
    table.records[0].values.links = ['third'];
    table.records[1].values.links = ['first'];
    table.records[1].values.scoped = ['third'];
    table.records.push({ id:'c', values:{ title:'第三条', links:['second'] } });
    sample.tables.push({ id:'stock', title:'库存', fields:[
      { id:'name', title:'物料名', type:'text' }, { id:'code', title:'数量', type:'number' },
    ], records:[
      { id:'first', values:{ name:'合成甲', code:2 } },
      { id:'second', values:{ name:'合成乙', code:2 } },
      { id:'third', values:{ name:'合成丙', code:5 } },
      { id:'dup_a', values:{ name:'同名', code:2 } },
      { id:'dup_b', values:{ name:'同名', code:5 } },
    ], views:[{ id:'stock_grid', title:'表格', type:'grid' }] });
    await reopen();
  })()`);
  const pasteText = async (text, row, field) => {
    await run(`(() => { const input = document.querySelector('#fallback'); input.value = ${JSON.stringify(text)}; input.select(); })()`);
    await shortcut('c', '#fallback');
    await clickCellPadding(pick(row, field));
    await shortcut('v');
    await waitFor(`clipboardEvents.at(-1).kind === 'paste' && clipboardEvents.at(-1).trusted`);
  };
  const values = field => run(`editor.getDocument().tables[0].records.map(record => record.values.${field})`);
  const before = [['third'], ['first'], ['second']];
  await pasteText(' 合成乙 , 合成甲,合成乙\r\n缺失名称\r\n合成丙,不存在', 'a', 'links');
  await waitFor(`${status}.includes('1 个关联单元格未匹配')`);
  assert.match(await run(status), /部分内容粘贴失败/u);
  const after = [['second','first'], ['first'], ['third']];
  assert.deepEqual(await values('links'), after);
  assert.equal(await run(`document.activeElement.dataset.recordId`), 'a');
  await run(`document.querySelector('#app [data-action=undo]').click()`);
  assert.deepEqual(await values('links'), before);
  await run(`document.querySelector('#app [data-action=redo]').click()`);
  assert.deepEqual(await values('links'), after);

  await pasteText('合成丙\n\n合成甲', 'a', 'links');
  await waitFor(`${status}.includes('已粘贴 2 个关联单元格')`);
  assert.deepEqual(await values('links'), [['third'], ['first'], ['first']]);
  await pasteText('缺失名称,合成乙,合成甲', 'a', 'single');
  await waitFor(`${status}.includes('已粘贴 1 个关联单元格')`);
  assert.deepEqual((await values('single'))[0], ['second']);

  await pasteText('同名,合成丙,同名', 'a', 'links');
  assert.deepEqual((await values('links'))[0], ['dup_a','third']);
  await pasteText('同名', 'a', 'single');
  assert.deepEqual((await values('single'))[0], ['dup_a']);
  await pasteText('同名,合成丙', 'a', 'single');
  assert.deepEqual((await values('single'))[0], ['third']);
  await pasteText('合成丙,同名', 'b', 'single');
  assert.deepEqual((await values('single'))[1], ['third']);

  for (const invalid of ['first', '合成乙、合成甲']) {
    await pasteText(invalid, 'a', 'links');
    await waitFor(`${status}.includes('1 个关联单元格未匹配')`);
    assert.match(await run(status), /部分内容粘贴失败/u);
    assert.deepEqual((await values('links'))[0], ['dup_a','third']);
  }
  await pasteText('合成甲,合成丙', 'a', 'scoped');
  await waitFor(`${status}.includes('已粘贴 1 个关联单元格')`);
  assert.deepEqual(await values('scoped'), [['first','third'], ['third'], null]);
  await pasteText('合成乙', 'b', 'scoped');
  await waitFor(`${status}.includes('已粘贴 1 个关联单元格')`);
  assert.deepEqual(await values('scoped'), [['first','third'], ['second'], null]);
  await pasteText('同名\n同名', 'a', 'scoped');
  assert.deepEqual(await values('scoped'), [['dup_a'], ['dup_a'], null]);
  assert.equal(await run('editor.save()'), true);
  await run('reopen()');
  assert.deepEqual(await values('links'), [['dup_a','third'], ['first'], ['first']]);
  assert.deepEqual(await values('single'), [['third'], ['third'], null]);
  assert.deepEqual(await values('scoped'), [['dup_a'], ['dup_a'], null]);
});

test('one-way name paste matches source records independently of a same-document picker view', {
  skip: !executable, timeout: 60000,
}, async t => {
  const browser = await setup(t);
  const { run, waitFor } = browser;
  await run(`(async () => {
    sample.tables[0].fields.push(
      { id:'ordered', title:'单选关联', type:'recordLink', recordLinkSettings:{ tableId:'stock', multiple:false, viewId:'reversed' } },
      { id:'filtered', title:'指定视图关联', type:'recordLink', recordLinkSettings:{ tableId:'stock', multiple:false, viewId:'onlySecond' } },
    );
    sample.tables.push({ id:'stock', title:'来源', fields:[
      { id:'name', title:'名称', type:'text' }, { id:'order', title:'序号', type:'number' },
    ], records:[
      { id:'first', values:{ name:'合成同名', order:1 } },
      { id:'second', values:{ name:'合成同名', order:2 } },
      { id:'outside', values:{ name:'合成甲', order:3 } },
    ], views:[
      { id:'reversed', title:'反向行序', type:'grid', options:{ recordOrder:['second','first','outside'] } },
      { id:'onlySecond', title:'仅第二条', type:'grid', options:{ filters:[{ fieldId:'order', operator:'eq', value:2 }] } },
    ] });
    await reopen();
  })()`);
  const candidates = () => run(`[...document.querySelectorAll('[data-record-link-option]')].map(input => input.dataset.recordLinkOption)`);
  const select = field => run(`document.querySelector(${JSON.stringify(pick('a', field))}).click()`);
  const cancel = () => run(`document.querySelector('[data-action=panel-cancel]').click()`);
  const undo = () => run(`document.querySelector('#app [data-action=undo]').click()`);
  const values = () => run(`editor.getDocument().tables[0].records[0].values`);

  await select('ordered');
  await waitFor(`document.querySelector('[data-record-link-option]')`);
  assert.deepEqual(await candidates(), ['second', 'first', 'outside']);
  await cancel();
  await select('filtered');
  await waitFor(`document.querySelector('[data-record-link-option]')`);
  assert.deepEqual(await candidates(), ['second']);
  await cancel();

  await pastePlainText(browser, pick('a','ordered'), '合成同名');
  assert.deepEqual((await values()).ordered, ['first']);
  await pastePlainText(browser, pick('a','filtered'), '合成甲');
  assert.deepEqual((await values()).filtered, ['outside']);
  await undo();
  assert.equal((await values()).filtered, null);
  await undo();
  assert.equal((await values()).ordered, null);
});

test('native TSV paste maps adjacent one-way columns and appends overflow in one undoable change', {
  skip: !executable, timeout: 60000,
}, async t => {
  const browser = await setup(t);
  const { run, waitFor, shortcut } = browser;
  await run(`(async () => {
    const table = sample.tables[0];
    table.fields.push(
      { id:'left', title:'关联甲', type:'recordLink', recordLinkSettings:{ tableId:'stock', multiple:true,
        filter:{ mode:'all', rules:[{ targetFieldId:'code', currentFieldId:'amount', operator:'eq' }] } } },
      { id:'right', title:'关联乙', type:'recordLink', recordLinkSettings:{ tableId:'stock', multiple:true, viewId:'stock_view' } },
      { id:'external', title:'外部关联', type:'recordLink', recordLinkSettings:{
        tableId:'stock', multiple:true, wpsSource:{ driveId:'test_drive', fileId:'unavailable' },
      } },
    );
    Object.assign(table.records[0].values, { left:['alpha'], right:['alpha'] });
    Object.assign(table.records[1].values, { left:['alpha','beta'], right:['alpha','beta'] });
    table.records.push({ id:'c', values:{ title:'第三条', right:['beta'] } });
    sample.tables.push({ id:'stock', title:'来源', fields:[
      { id:'name', title:'名称', type:'text' }, { id:'code', title:'数量', type:'number' },
    ], records:[
      { id:'alpha', values:{ name:'合成甲', code:2 } },
      { id:'beta', values:{ name:'合成乙', code:2 } },
      { id:'gamma', values:{ name:'合成丙', code:5 } },
    ], views:[{ id:'stock_view', title:'限定视图', type:'grid',
      options:{ filters:[{ fieldId:'code', operator:'eq', value:2 }] },
    }] });
    await reopen(true, { resolveWpsRelationSource:() => undefined });
  })()`);
  const values = () => run(`editor.getDocument().tables[0].records.map(({ values }) => [values.left, values.right, values.external])`);
  const paste = (text, row, field = 'left') => pastePlainText(browser, pick(row, field), text);
  const undo = () => shortcut('z');
  const before = [[['alpha'], ['alpha'], null], [['alpha','beta'], ['alpha','beta'], null], [null, ['beta'], null]];

  await paste('合成乙\t合成乙\n合成丙\t合成甲', 'a');
  assert.deepEqual(await values(), [[['beta'], ['beta'], null], [['gamma'], ['alpha'], null], before[2]]);
  await undo();
  assert.deepEqual(await values(), before);

  await paste('\t合成乙\n合成丙\t合成丙', 'a');
  assert.deepEqual(await values(), [[['alpha'], ['beta'], null], [['gamma'], ['gamma'], null], before[2]]);
  await undo();
  assert.deepEqual(await values(), before);

  await paste('合成乙\t合成甲\n合成丙,合成甲\t合成乙\n不存在\t', 'c');
  await waitFor(`${status}.includes('1 个关联单元格未匹配')`);
  assert.deepEqual(await values(), [before[0], before[1], [['beta'], ['alpha'], null], [['gamma','alpha'], ['beta'], null], [null, null, null]]);
  await undo();
  assert.deepEqual(await values(), before);

  await paste('合成甲\t保密记录\n合成乙\t', 'c', 'right');
  await waitFor(`${status}.includes('关联来源已不可用')`);
  assert.deepEqual(await values(), before);
});

test('a multiline one-way title paste appends rows even if every title is unmatched', {
  skip: !executable, timeout: 60000,
}, async t => {
  const browser = await setup(t);
  const { run, waitFor, shortcut } = browser;
  await run(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'links', title:'关联', type:'recordLink', recordLinkSettings:{ tableId:'stock', multiple:true } });
    table.records[1].values.links = ['alpha'];
    sample.tables.push({ id:'stock', title:'来源', fields:[{ id:'name', title:'名称', type:'text' }],
      records:[{ id:'alpha', values:{ name:'合成甲' } },{ id:'beta', values:{ name:'合成乙' } }],
      views:[{ id:'stock_view', title:'表格', type:'grid' }],
    });
    await reopen();
  })()`);
  const values = () => run('editor.getDocument().tables[0].records.map(row => row.values.links)');
  const paste = text => pastePlainText(browser, pick('b','links'), text);

  await paste('合成乙\n合成甲');
  assert.deepEqual(await values(), [null, ['beta'], ['alpha']]);
  await shortcut('z');
  assert.deepEqual(await values(), [null, ['alpha']]);

  await paste('不存在甲\n不存在乙');
  await waitFor(`${status}.includes('2 个关联单元格未匹配')`);
  assert.deepEqual(await values(), [null, ['alpha'], null]);
  await shortcut('z');
  assert.deepEqual(await values(), [null, ['alpha']]);
});

test('native mixed-field TSV paste skips formulas and applies each field’s blank-value rules', {
  skip: !executable, timeout: 60000,
}, async t => {
  const browser = await setup(t);
  const { run } = browser;
  await run(`(async () => {
    const table = sample.tables[0];
    table.fields.push(
      { id:'due', title:'实验日期', type:'date' },
      { id:'calc', title:'计算值', type:'formula', formula:'[@result] * 2' },
      { id:'links', title:'关联', type:'recordLink', recordLinkSettings:{ tableId:'stock', multiple:true } },
      { id:'result', title:'实验数字', type:'number' },
    );
    Object.assign(table.records[1].values, { due:'2026-11-08', links:['alpha'], result:5 });
    sample.tables.push({ id:'stock', title:'来源', fields:[{ id:'name', title:'名称', type:'text' }],
      records:[{ id:'alpha', values:{ name:'合成甲' } },{ id:'beta', values:{ name:'合成乙' } }],
      views:[{ id:'stock_view', title:'表格', type:'grid' }],
    });
    await reopen();
  })()`);
  const values = () => run(`editor.getDocument().tables[0].records.map(({ values }) => [values.due, values.calc, values.links, values.result])`);
  const formula = () => run(`document.querySelector('#app [data-record-row=b]').cells[document.querySelector('[data-resize-field=calc]').dataset.gridColumn].textContent.trim()`);
  const undo = () => run(`document.querySelector('#app [data-action=undo]').click()`);
  const date = '#app [data-cell-record=b][data-cell-field=due]';
  const before = [[null, null, null, null], ['2026-11-08', null, ['alpha'], 5]];

  await pastePlainText(browser, date, '2026/12/03\t不能覆盖\t合成乙\t19\n2026/12/04\t\t不存在\t7');
  assert.deepEqual(await values(), [before[0], ['2026-12-03', null, ['beta'], 19], ['2026-12-04', null, null, 7]]);
  assert.equal(await formula(), '38');
  assert.match(await run(status), /部分内容粘贴失败/u);
  await undo();
  assert.deepEqual(await values(), before);

  await pastePlainText(browser, date, '\t\t\t9');
  assert.deepEqual(await values(), [before[0], [null, null, ['alpha'], 9]]);
  await undo();
  assert.deepEqual(await values(), before);

  await pastePlainText(browser, pick('b','links'), '合成乙\t19');
  assert.deepEqual(await values(), [before[0], ['2026-11-08', null, ['beta'], 19]]);
  await undo();
  assert.deepEqual(await values(), before);

  await pastePlainText(browser, date, '合成错误日期\t\t合成乙\t合成错误数值\n2026/12/04\t\t不存在\t7');
  assert.deepEqual(await values(), [before[0], ['2026-11-08', null, ['beta'], 5], ['2026-12-04', null, null, 7]]);
  assert.equal(await formula(), '10');
  assert.match(await run(status), /部分内容粘贴失败.*2 个单元格格式无效/u);
  await undo();
  assert.deepEqual(await values(), before);

  await pastePlainText(browser, pick('b','links'), '\t合成错误数值');
  assert.deepEqual(await values(), before);
  assert.match(await run(status), /1 个单元格格式无效.*实验数字/u);
});

test('native association TSV adds text fields and rows at the grid boundary in one undo step', {
  skip: !executable, timeout: 60000,
}, async t => {
  const browser = await setup(t);
  const { run } = browser;
  await run(`(async () => {
    const table = sample.tables[0];
    table.fields.push(
      { id:'links', title:'关联', type:'recordLink', recordLinkSettings:{ tableId:'stock', multiple:true } },
      { id:'calc', title:'计算值', type:'formula', formula:'[@result] * 2' },
      { id:'result', title:'实验数字', type:'number' },
      { id:'hidden', title:'隐藏列', type:'text' },
    );
    table.views[0].options.hiddenFieldIds = ['hidden'];
    Object.assign(table.records[1].values, { links:['alpha'], result:5, hidden:'原值' });
    sample.tables.push({ id:'stock', title:'来源', fields:[{ id:'name', title:'名称', type:'text' }],
      records:[{ id:'alpha', values:{ name:'合成甲' } },{ id:'beta', values:{ name:'合成乙' } }],
      views:[{ id:'stock_view', title:'表格', type:'grid' }],
    });
    await reopen();
  })()`);
  const table = () => run('editor.getDocument().tables[0]');
  const before = await table();
  await pastePlainText(browser, pick('b','links'), '合成乙\t\t31\t\t0042\t合成末项甲\n合成甲\t\t32\t\t0007\t合成末项乙');

  const after = await table();
  const added = after.fields.slice(before.fields.length);
  assert.deepEqual(added.map(({ title, type }) => [title, type]), [['字段','text'], ['字段2','text'], ['字段3','text']]);
  const fieldIds = ['links', 'result', 'hidden', ...added.map(({ id }) => id)];
  assert.deepEqual(after.records.map(({ values }) => fieldIds.map(id => values[id])), [
    [null, null, null, null, null, null],
    [['beta'], 31, '原值', null, '0042', '合成末项甲'],
    [['alpha'], 32, null, null, '0007', '合成末项乙'],
  ]);
  assert.match(await run(status), /部分内容粘贴失败/u);
  await run(`document.querySelector('#app [data-action=undo]').click()`);
  assert.deepEqual(await table(), before);
});

test('grid clearing protects required and generated fields, leaves rows intact and undoes as one edit', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, send, waitFor, shortcut, click, clickCellPadding, dragCells } = await setup(t);
  await send('Emulation.setDeviceMetricsOverride', {width:1520,height:820,deviceScaleFactor:1,mobile:false});
  await run("(() => { sample.tables[0].fields.splice(2, 0, {id:'created',title:'创建时间',type:'createdAt'}); return reopen(); })()");
  const title = '#app [data-cell-record=a][data-cell-field=title]';
  const amount = '#app [data-cell-record=b][data-cell-field=amount]';
  const clear = '#app [data-action=grid-clear]';
  const key = (key, code) => send('Input.dispatchKeyEvent', { type:'rawKeyDown', key, code:key, windowsVirtualKeyCode:code });
  await dragCells(title, amount);
  assert.equal(await run("document.querySelector('[data-grid-selection]').textContent"), '已选 8 格 · 保留 4 格');
  assert.equal(await run("document.querySelectorAll('[data-cell-range][data-grid-preserve]').length"), 4);
  await key('Delete', 46);
  await waitFor(`${status}.includes('已清空 4 格')`);
  assert.equal(await run(`document.querySelector('${amount}').value`), '');
  await shortcut('z');
  await waitFor(`document.querySelector('${amount}').value === '5'`);
  assert.equal(await run('editor.isDirty()'), false);
  await dragCells(title, amount);
  await click(clear);
  await waitFor(`${status}.includes('已清空 4 格')`);
  await key('Backspace', 8);
  await waitFor(`${status}.includes('没有可清空')`);
  await shortcut('z');
  await waitFor(`document.querySelector('${amount}').value === '5'`);
  await dragCells(title, amount);
  await clickCellPadding(amount, 'right');
  await click('[aria-label=单元格选区] [data-menu-choice=clear]');
  await waitFor(`document.querySelector('${amount}').value === ''`);
  await run('editor.save()');
  assert.deepEqual(await run('persisted[0].tables[0].records.map(({id,values:v})=>[id,v.title,v.status,v.amount,v.start])'), [
    ['a','第一条',null,null,'2026-11-06'], ['b','第二条',null,null,'2026-11-08'],
  ]);
  await run('reopen(false)');
  await dragCells('[data-record-row=a] [data-grid-field-id=start]', '[data-record-row=b] [data-grid-field-id=end]');
  await key('Delete', 46);
  assert.equal(await run(`document.querySelector('${clear}').hidden && !editor.isDirty()`), true);
});

test('grid revision preserves a text selection, supports full multiline replacement, cancel and validation', {
  skip: !executable, timeout: 60000,
}, async t => {
  const harness = await setup(t);
  const { run, send, waitFor, click } = harness;
  await run("document.querySelector('#fallback').style.cssText='position:fixed;left:-1000px'");
  const title = '#app [data-cell-record=a][data-cell-field=title]';
  const area = '#app [data-grid-revision]';
  const value = selector => `document.querySelector('${selector}')?.value`;
  const key = (key, code, modifiers = 0) => send('Input.dispatchKeyEvent', { type:'rawKeyDown', key, code:key, windowsVirtualKeyCode:code, modifiers });
  await click(title);
  await run('document.activeElement.setSelectionRange(1,2)');
  await click('[data-action=grid-edit-text]');
  await waitFor(`document.activeElement.matches('${area}')`);
  assert.deepEqual(await run('[document.activeElement.selectionStart,document.activeElement.selectionEnd]'),[1,2]);
  await send('Input.insertText', { text:'三' });
  await key('Enter',13,2);
  await waitFor(`${value(title)} === '第三条'`);
  await key('F2',113);
  await waitFor(`document.activeElement.matches('${area}')`);
  await click('[data-action=grid-select-text]');
  await key('Backspace',8);
  await waitFor(`${value(area)} === ''`);
  await click('[data-panel-form] [type=submit]');
  await waitFor("document.querySelector('[data-panel-error]').textContent.includes('必填')");
  await key('Escape',27);
  assert.equal(await run(value(title)), '第三条');
  await key('F2',113);
  await waitFor(`document.activeElement.matches('${area}')`);
  await click('[data-action=grid-select-text]');
  await pastePlainText(harness, area, '整段\n下一行\t文字');
  await click('[data-panel-form] [type=submit]');
  await waitFor(`${value(title)} === '整段\\n下一行\\t文字'`);
  await run('editor.save()');
  assert.deepEqual(await run('persisted[0].tables[0].records.map(({values:v})=>[v.title,v.status])'), [
    ['整段\n下一行\t文字','待办'], ['第二条','完成'],
  ]);
});

test('dragging out of an active text field extends its native selection while a choice can start a grid range', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, send, waitFor, click } = await setup(t);
  await send('Emulation.setDeviceMetricsOverride', {width:1220,height:690,deviceScaleFactor:1,mobile:false});
  const title = '#app [data-cell-record=a][data-cell-field=title]';
  const choice = '#app [data-cell-record=a][data-cell-field=status]';
  const amount = '#app [data-cell-record=b][data-cell-field=amount]';
  const drag = async (from, to) => {
    const [start,end] = await run(`${JSON.stringify([from,to])}.map(selector => {
      const rect = document.querySelector(selector).getBoundingClientRect();
      return {x:Math.floor(rect.left + 4),y:Math.floor(rect.top + rect.height/2)};
    })`);
    await send('Input.dispatchMouseEvent', { type:'mousePressed', button:'left', buttons:1, clickCount:1, ...start });
    await send('Input.dispatchMouseEvent', { type:'mouseMoved', button:'left', buttons:1, ...end });
    await send('Input.dispatchMouseEvent', { type:'mouseReleased', button:'left', clickCount:1, ...end });
  };
  await click(title);
  await drag(title, choice);
  assert.deepEqual(await run('[document.activeElement.selectionStart,document.activeElement.selectionEnd,document.querySelectorAll("[data-cell-range]").length]'),[0,3,0]);
  await send('Input.insertText',{text:'改过的标题'});
  await drag(choice, amount);
  await waitFor("document.querySelectorAll('[data-cell-range]').length === 4");
  assert.equal(await run("!!document.querySelector('.sd-choice-picker')"), false);
  await send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8});
  await waitFor(`${status}.includes('已清空 4 格')`);
  assert.equal(await run(`document.querySelector('${title}').value`),'改过的标题');
});
