import assert from 'node:assert/strict';
import test from 'node:test';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('print record picker searches columns and prints the selected records in sorted order, including hidden selections', {
  skip:!executable, timeout:60000,
}, async t => {
  const host = await hostSmartDocument();
  let browser, connection;
  t.after(async () => { connection?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  connection = await connectCDP(browser.webSocketUrl);
  const { targetId } = await connection.send('Target.createTarget', { url:'about:blank' });
  const { sessionId } = await connection.send('Target.attachToTarget', { targetId, flatten:true });
  const send = (method, params = {}) => connection.send(method, params, sessionId);
  async function run(code) {
    const reply = await send('Runtime.evaluate', {
      expression:`(async () => { const find = selector => document.querySelector(selector); ${code} })()`,
      awaitPromise:true, returnByValue:true,
    });
    if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    return reply.result.value;
  }
  async function wait(expression) {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await run(`return Boolean(${expression});`)) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail(`Missing UI: ${expression}`);
  }
  const query = selector => `find(${JSON.stringify(selector)})`;
  const click = async selector => { await wait(query(selector)); await run(`${query(selector)}.click();`); };
  const set = (selector, value) => run(`
    const control = ${query(selector)};
    control.value = ${JSON.stringify(value)};
    control.dispatchEvent(new Event('input', { bubbles:true }));
    control.dispatchEvent(new Event('change', { bubbles:true }));
  `);
  const recordChoice = id => `input[name=printRecord][value=${id}]`;
  const visible = () => run(`return [...document.querySelectorAll('input[name=printRecord]')]
    .filter(input=>!input.closest('[hidden]')).map(input=>input.value);`);
  const openPicker = async () => {
    await click('.sd-toolbar [data-action=custom-print]');
    await click('[data-action=print-template][data-print-template-id=form]');
    await wait(query('[data-print-record-search]'));
  };
  const close = () => click('[data-panel-form] [data-action=panel-cancel]');
  const preview = `find('[data-print-frame]')?.contentDocument`;
  const filter = '[data-record-link-list-filter]';
  const sort = '[data-record-link-list-sort]';

  await send('Page.navigate', { url:host.url });
  await wait('window.ready');
  const before = await run(`
    const table = sample.tables[0];
    table.fields = [
      table.fields[0], table.fields[1], table.fields[2],
      { id:'batch', title:'料号', type:'text' },
      { id:'photo', title:'实物图', type:'attachment' },
      { id:'check_day', title:'检查日', type:'date', dateFormat:{ pattern:'YYYY/MM/DD', showTime:false, showWeekday:false } },
      { id:'checker', title:'检查人', type:'contact' },
      { id:'material_link', title:'关联物料', type:'recordLink', recordLinkSettings:{ tableId:'materials', multiple:true } },
      { id:'print_btn', title:'打印按钮', type:'button', buttonSettings:{
        label:'打印此行', color:'blue', successMessage:'', action:{ type:'printRecord', templateId:'form' },
      } },
    ];
    table.records = [
      { id:'a', values:{ title:'首项', status:'待办', amount:2, batch:'BATCH-X', check_day:'2026-11-24', material_link:['material_a'] } },
      { id:'d', values:{ title:'先入库', status:'完成', amount:5, batch:'BATCH-X',
        photo:[{ name:'样片.png', url:'/assets/knowledge-overview.png' }], check_day:'2026-11-23T12:30:00',
        checker:[{ id:'person_d', name:'林海' }] } },
      { id:'b', values:{ title:'隐藏选择', status:'完成', amount:5, batch:'BATCH-Y' } },
      { id:'c', values:{ title:'后入库', status:'完成', amount:5, batch:'BATCH-X' } },
      { id:'e', values:{ title:'未选择', status:'待办', amount:20, batch:'BATCH-Z' } },
    ];
    table.views = [{ id:'grid', title:'表格', type:'grid', options:{ titleFieldId:'title' } }];
    sample.tables.push({ id:'materials', title:'物料目录', fields:[{ id:'name', title:'物料名', type:'text' }],
      records:[{ id:'material_a', values:{ name:'蓝色垫片' } }], views:[{ id:'materials_grid', title:'表格', type:'grid' }] });
    table.printTemplates = [{ id:'form', title:'测试打印单', orientation:'portrait',
      margins:{ top:15, right:15, bottom:15, left:15 }, fields:[{ fieldId:'title' }] }];
    await reopen();
    return editor.getDocument();
  `);

  await openPicker();
  await click(recordChoice('b'));
  await set('[data-print-record-search]', 'batch-x');
  assert.deepEqual(await visible(), ['a','d','c'], 'a match in the material number column is searchable');
  assert.match(await run(`return find('[data-print-selected-count]').textContent;`), /已选\s*1\s*条/);
  assert.equal(await run(`return ${query(recordChoice('d'))}.closest('tr').querySelector('.sd-tag')?.textContent.trim();`), '完成');
  await wait(`${query(recordChoice('d'))}.closest('tr').querySelector('img[src*="knowledge-overview.png"]')?.naturalWidth > 0`);
  assert.equal(await run(`return Boolean(find('[data-panel-form] [data-record-link-add-record], [data-panel-form] [data-record-create-link-pick]'));`), false);

  await click('[data-print-select-all]');
  assert.match(await run(`return find('[data-print-selected-count]').textContent;`), /已选\s*4\s*条/);
  await click('[data-print-select-all]');
  assert.match(await run(`return find('[data-print-selected-count]').textContent;`), /已选\s*1\s*条/);
  await click('[data-print-select-all]');
  await set('[data-print-record-search]', '');
  await click('[data-print-selected-only]');
  assert.deepEqual(await visible(), ['a','d','b','c'], 'select-all adds visible rows and leaves hidden choices as they were');
  await click('[data-record-link-list-toggle=filters]');
  await click('[data-record-link-list-add=filters]');
  await set(`${filter} [data-record-link-list-field]`, 'batch');
  await set(`${filter} [data-record-link-list-operator]`, 'contains');
  await set(`${filter} [data-record-link-list-value]`, 'BATCH-X');
  assert.deepEqual(await visible(), ['a','d','c']);
  assert.equal(await run(`return ${query(recordChoice('b'))}.checked;`), true);

  await click('[data-record-link-list-toggle=sorts]');
  await click('[data-record-link-list-add=sorts]');
  await set(`${sort} [data-record-link-list-field]`, 'amount');
  await set(`${sort} [data-record-link-list-direction]`, 'desc');
  assert.deepEqual(await visible(), ['d','c','a'], 'numeric sort keeps source order within equal values');
  assert.equal(await run('return editor.isDirty();'), false);
  await run(`find('[data-panel-form]').requestSubmit();`);
  await wait(`${preview}?.querySelectorAll('article').length === 4`);
  const batchTitles = await run(`return [...${preview}.querySelectorAll('article')].map(sheet=>sheet.querySelector('td').textContent.trim());`);
  assert.deepEqual(batchTitles, ['先入库','隐藏选择','后入库','首项']);

  await close();
  await click('[data-record-row=b] [data-action=run-smart-button][data-button-field-id=print_btn]');
  await wait(`${preview}?.querySelector('article td')`);
  assert.deepEqual(await run(`return [...${preview}.querySelectorAll('article td')].map(cell=>cell.textContent.trim());`), ['隐藏选择']);
  assert.equal(await run(`return Boolean(find('[data-print-record-search]'));`), false);
  assert.deepEqual(await run('return editor.getDocument();'), before);
  assert.deepEqual(await run('return [persisted.length, editor.isDirty()];'), [0, false]);
  await close();
  await openPicker();
  await click('[data-record-link-list-toggle=filters]');
  await click('[data-record-link-list-add=filters]');
  await set(`${filter} [data-record-link-list-field]`, 'check_day');
  await set(`${filter} [data-record-link-list-value]`, '2026-11-23');
  assert.deepEqual(await visible(), ['d'], 'a date-only operand matches a record with a stored time on that day');
  await set(`${filter} [data-record-link-list-field]`, 'checker');
  await set(`${filter} [data-record-link-list-operator]`, 'contains');
  await set(`${filter} [data-record-link-list-value]`, '林海');
  assert.deepEqual(await visible(), ['d'], 'the picker filters the displayed contact name');
  await set(`${filter} [data-record-link-list-field]`, 'material_link');
  await set(`${filter} [data-record-link-list-operator]`, 'contains');
  await set(`${filter} [data-record-link-list-value]`, '垫片');
  assert.deepEqual(await visible(), ['a'], 'the picker filters by the linked title');
  await set('[data-print-record-search]', '无结果占位码');
  assert.equal(await run(`return find('[data-print-select-all]').disabled;`), true);

  await run(`
    sample.tables[0].records = Array.from({length:103}, (_, index) => ({ id:'mass_'+index, values:{ title:'批次 '+index } }));
    await reopen();
  `);
  await openPicker();
  await click('[data-print-select-all]');
  assert.match(await run(`return find('[data-print-selected-count]').textContent;`), /已选\s*103\s*条/);
  assert.equal(await run(`return document.querySelectorAll('input[name=printRecord]:checked').length;`), 103);
  await run('editor.setEditable(false);');
  assert.equal(await run(`return find('[data-print-record-search]').disabled || find('[data-panel-form] button[type=submit]').disabled;`), false);
  await click('[data-print-select-all]');
  assert.equal(await run(`return document.querySelectorAll('input[name=printRecord]:checked').length;`), 0);
  assert.deepEqual(await run('return [persisted.length, editor.isDirty()];'), [0, false]);
});
