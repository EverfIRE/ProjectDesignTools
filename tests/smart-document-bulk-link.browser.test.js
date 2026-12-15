import test from 'node:test';
import assert from 'node:assert/strict';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

async function setup(t, viewport = { width:1440, height:950 }) {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, args) => cdp.send(method, args, sessionId);
  const run = async expression => {
    const result = await send('Runtime.evaluate', {
      expression: `(async () => (${expression}))()`, awaitPromise: true, returnByValue: true,
    });
    if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  await send('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor:1, mobile:false });
  await send('Page.navigate', { url: host.url });
  for (let i = 0; i < 70 && !await run('window.ready'); i++) await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(await run('window.ready'), true);
  return run;
}

test('selected grid rows can add and remove a manual relation together with single-step undo', { skip: !executable, timeout: 60000 }, async t => {
  const run = await setup(t);
  await run(`(async () => {
    const table = sample.tables[0];
    table.records.push({ id:'c', values:{ title:'第三条', amount:2, relation:['third'] } });
    table.records[0].values.relation = ['first','third'];
    table.records[1].values.relation = ['second'];
    table.fields.push(
      { id:'relation', title:'物料', type:'recordLink', recordLinkSettings:{ tableId:'catalog', viewId:'ready', multiple:true } },
      { id:'auto', title:'自动物料', type:'recordLink', recordLinkSettings:{ tableId:'catalog', mode:'automatic', multiple:true, rules:[{ currentFieldId:'amount', targetFieldId:'code' }] } },
      { id:'single', title:'单条物料', type:'recordLink', recordLinkSettings:{ tableId:'catalog', multiple:false } },
    );
    sample.tables.push({ id:'catalog', title:'物料目录', fields:[
      { id:'title', title:'名称', type:'text' }, { id:'code', title:'编号', type:'number' },
    ], records:[
      { id:'first', values:{ title:'物料 A', code:2 } }, { id:'second', values:{ title:'物料 B', code:5 } },
      { id:'third', values:{ title:'物料 C', code:8 } },
    ], views:[{ id:'ready', title:'可选物料', type:'grid', options:{ filters:[{ fieldId:'code', operator:'lt', value:8 }] } }] });
    await reopen();
  })()`);
  const select = id => run(`document.querySelector('[data-select-record=${id}]').click()`);
  const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const values = () => run(`editor.getDocument().tables[0].records.map(record => record.values.relation)`);
  await select('a');
  assert.equal(await run(`Boolean(document.querySelector('[data-action=bulk-record-link]'))`), false);
  await select('b');
  assert.equal(await run(`Boolean(document.querySelector('[data-action=bulk-record-link]'))`), true, 'row selection provides bulk assignment');
  await click('[data-action=bulk-record-link]');
  assert.deepEqual(await run(`[...document.querySelector('[name=bulkRecordLinkField]').options].map(option => option.value)`), ['relation', 'single']);
  await click('[data-panel-form] button[type=submit]');
  assert.deepEqual(await run(`[...document.querySelectorAll('[data-record-link-option]')].map(input => input.dataset.recordLinkOption)`), ['first','second']);
  const primary = '[data-panel-form] button[type=submit]';
  assert.equal(await run(`document.querySelector('${primary}').textContent`), '添加关联');
  assert.equal(await run(`document.querySelector('${primary}').disabled`), true, 'an untouched picker cannot clear existing relations');
  await click('[data-record-link-option=second]');
  await click('[data-record-link-option=first]');
  await click(primary);
  assert.deepEqual(await values(), [['first','third','second'],['second','first'],['third']]);
  await click('[data-action=undo]');
  assert.deepEqual(await values(), [['first','third'],['second'],['third']]);
  await click('[data-action=redo]');
  assert.deepEqual(await values(), [['first','third','second'],['second','first'],['third']]);
  await click('[data-action=bulk-record-link]');
  await run(`document.querySelector('[name=bulkRecordLinkOperation]').value = 'remove'`);
  await click(primary);
  assert.equal(await run(`document.querySelector('${primary}').textContent`), '移除关联');
  await click('[data-record-link-option=first]');
  await click('[data-record-link-option=third]');
  await click(primary);
  assert.deepEqual(await values(), [['second'],['second'],['third']]);
  assert.equal(await run('editor.save()'), true);
  await run('reopen()');
  assert.deepEqual(await values(), [['second'],['second'],['third']]);
});

test('bulk assignment rechecks each selected row and closes when edit permission is revoked', { skip: !executable, timeout: 60000 }, async t => {
  const run = await setup(t, { width:375, height:740 });
  await run(`(async () => {
    const table = sample.tables[0];
    table.records[0].values.relation = ['one'];
    table.records[1].values.relation = ['two'];
    table.records[1].values.amount = 2;
    table.fields.push({ id:'relation', title:'物料', type:'recordLink', recordLinkSettings:{ tableId:'catalog', multiple:false,
      filter:{ mode:'all', rules:[{ targetFieldId:'code', currentFieldId:'amount', operator:'eq' }] } } });
    sample.tables.push({ id:'catalog', title:'物料目录', fields:[
      { id:'title', title:'名称', type:'text' }, { id:'code', title:'编号', type:'number' },
    ], records:[
      { id:'one', values:{ title:'物料 A', code:2 } }, { id:'two', values:{ title:'物料 B', code:2 } },
      { id:'three', values:{ title:'物料 C', code:5 } },
    ], views:[{ id:'stock', title:'目录', type:'grid' }] });
    await reopen();
  })()`);
  const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const primary = '[data-panel-form] button[type=submit]';
  const readOptions = () => run(`[...document.querySelectorAll('[data-record-link-option]')].map(input => input.dataset.recordLinkOption)`);
  const values = () => run(`editor.getDocument().tables[0].records.map(record => record.values.relation)`);
  const openPicker = async () => { await click('[data-action=bulk-record-link]'); await click(primary); };
  const setThreshold = amount => run(`(() => {
    const next = structuredClone(editor.getDocument());
    next.tables[0].records[1].values.amount = ${amount};
    editor.acknowledge(next);
  })()`);
  await click('[data-select-record=a]');
  await click('[data-select-record=b]');
  assert.equal(await run(`(() => {
    const bar = document.querySelector('.sd-selectionbar');
    const stop = bar.getBoundingClientRect().right;
    return Array.from(bar.querySelectorAll('button')).every(button => button.getBoundingClientRect().right <= stop);
  })()`), true);
  await openPicker();
  assert.equal(await run(`document.querySelector('${primary}').textContent`), '替换关联');
  assert.deepEqual(await readOptions(), ['one','two']);
  await click('[data-record-link-option=one]');
  await click('[data-record-link-option=two]');
  assert.deepEqual(await run(`[...document.querySelectorAll('[data-record-link-option]:checked')].map(input => input.dataset.recordLinkOption)`), ['two']);
  await setThreshold(5);
  await click(primary);
  assert.match(await run(`document.querySelector('[data-panel-error]').textContent`), /不符合关联条件/);
  assert.deepEqual(await values(), [['one'],['two']]);
  await click('[data-panel-form] [data-action=panel-cancel]');
  await openPicker();
  assert.deepEqual(await readOptions(), []);
  await click('[data-panel-form] [data-action=panel-cancel]');
  await setThreshold(2);
  await openPicker();
  await click('[data-record-link-option=one]');
  await run('editor.setEditable(false)');
  assert.equal(await run(`Boolean(document.querySelector('[data-panel-form], [data-action=bulk-record-link]'))`), false);
  assert.deepEqual(await values(), [['one'],['two']]);
  await run('editor.setEditable(true)');
  await openPicker();
  await click('[data-record-link-option=one]');
  await click(primary);
  assert.deepEqual(await values(), [['one'],['one']]);
  assert.equal(await run('editor.save()'), true);
  await run(`(() => {
    const next = structuredClone(editor.getDocument());
    next.tables[0].records[1].values.relation = ['two'];
    editor.acknowledge(next);
  })()`);
  await click('[data-action=bulk-record-link]');
  await run(`document.querySelector('[name=bulkRecordLinkOperation]').value = 'remove'`);
  await click(primary);
  await click('[data-record-link-option=one]');
  await click('[data-record-link-option=two]');
  await click(primary);
  assert.deepEqual(await values(), [null,null], 'different existing single links can be removed together');
});

test('bulk adding preserves distinct existing associations across 1,001 selected rows', { skip: !executable, timeout: 60000 }, async t => {
  const run = await setup(t);
  await run(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'relation', title:'物料', type:'recordLink', recordLinkSettings:{ tableId:'catalog', multiple:true } });
    const ids = Array.from({ length:10 }, (_, index) => 'item' + index);
    table.records = Array.from({ length:1001 }, (_, index) => ({ id:'row' + index,
      values:{ title:'记录 ' + index, relation:ids.filter((_, bit) => (index & (1 << bit)) !== 0) },
    }));
    sample.tables.push({ id:'catalog', title:'物料目录', fields:[{ id:'title', title:'名称', type:'text' }],
      records:[...ids,'added'].map(id => ({ id, values:{ title:id } })), views:[{ id:'stock', title:'目录', type:'grid' }],
    });
    await reopen();
  })()`);
  const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const primary = '[data-panel-form] button[type=submit]';
  await click('[data-select-all]');
  await click('[data-action=bulk-record-link]');
  await click(primary);
  await click('[data-record-link-option=added]');
  await click(primary);
  assert.equal(await run(`editor.getDocument().tables[0].records.filter(record => record.values.relation?.at(-1) === 'added').length`), 1001);
  assert.deepEqual(await run(`editor.getDocument().tables[0].records[2].values.relation`), ['item1','added']);
  await click('[data-action=undo]');
  assert.equal(await run(`editor.getDocument().tables[0].records.some(record => record.values.relation?.includes('added'))`), false);
});

test('one over-limit association rejects the entire selected batch without partial edits', { skip: !executable, timeout: 60000 }, async t => {
  const run = await setup(t);
  await run(`(async () => {
    const { SMART_DOCUMENT_LIMITS } = await import('/core/smart-document.js');
    const table = sample.tables[0];
    table.fields.push({ id:'relation', title:'物料', type:'recordLink', recordLinkSettings:{ tableId:'catalog', multiple:true } });
    const ids = Array.from({ length:SMART_DOCUMENT_LIMITS.options }, (_, index) => 'item' + index);
    table.records[1].values.relation = ids;
    sample.tables.push({ id:'catalog', title:'物料目录', fields:[{ id:'title', title:'名称', type:'text' }],
      records:[...ids,'overflow'].map(id => ({ id, values:{ title:id } })), views:[{ id:'stock', title:'目录', type:'grid' }],
    });
    await reopen();
  })()`);
  const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const primary = '[data-panel-form] button[type=submit]';
  const before = await run(`editor.getDocument().tables[0].records.map(record => record.values.relation)`);
  await click('[data-select-all]');
  await click('[data-action=bulk-record-link]');
  await click(primary);
  await click('[data-record-link-option=overflow]');
  await click(primary);
  assert.match(await run(`document.querySelector('[data-panel-error]').textContent`), /关联上限/);
  assert.deepEqual(await run(`editor.getDocument().tables[0].records.map(record => record.values.relation)`), before);
  await run(`editor.selectView('kanban')`);
  assert.equal(await run(`Boolean(document.querySelector('[data-panel-form], [data-action=bulk-record-link]'))`), false);
});
