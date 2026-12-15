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
  const send = (method, args) => cdp.send(method, args, sessionId);
  const run = async expression => {
    const response = await send('Runtime.evaluate', {
      expression:`(async () => (${expression}))()`, awaitPromise:true, returnByValue:true,
    });
    if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
    return response.result.value;
  };
  const waitFor = async expression => {
    for (let attempt = 0; attempt < 150; attempt++) {
      if (await run(`Boolean(${expression})`)) return;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    assert.fail(`Browser did not reach ${expression}`);
  };
  await send('Emulation.setDeviceMetricsOverride', { width:375, height:760, deviceScaleFactor:1, mobile:false });
  await send('Page.navigate', { url:host.url });
  await waitFor('window.ready');
  return { run, waitFor };
}

test('editable gallery and kanban card buttons run the clicked record action and keep reader controls disabled', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, waitFor } = await setup(t);
  await run(`(async () => {
    const table = sample.tables[0];
    const action = { type:'updateRecord', fieldId:'amount', value:19 };
    const button = (id, label, extra) => ({ id, title:label, type:'button', buttonSettings:{ label, color:'blue', successMessage:'已修改数量', ...extra } });
    table.fields.push(button('update_amount', '更新数量', { action }), button('inactive', '已停用', { enabled:false, action }),
      button('unconfigured', '待配置', { action:null }), button('hidden', '视图内隐藏', { action }));
    for (const view of table.views.filter(view => ['gallery','kanban'].includes(view.id))) view.options.hiddenFieldIds = ['hidden'];
    const other = structuredClone(table);
    other.id = 'other';
    other.title = '同 ID 的其他数据表';
    sample.tables.push(other);
    await reopen();
  })()`);
  const select = async (viewId, type) => {
    await run(`editor.selectView('${viewId}')`);
    await waitFor(`document.querySelector('#app [data-smart-${type}]')`);
  };
  const card = recordId => `#app [data-card-record=${recordId}]`;
  const button = recordId => `${card(recordId)} [data-action=run-smart-button][data-button-field-id=update_amount]`;
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => run(`${find(selector)}.click()`);
  const amounts = () => run(`editor.getDocument().tables.map(table => table.records.map(record => record.values.amount))`);
  for (const [view, recordId, count, expected] of [
    ['gallery', 'a', 1, [[19,5],[2,5]]],
    ['kanban', 'b', 2, [[19,19],[2,5]]],
  ]) {
    await select(view, view);
    assert.equal(await run(`Boolean(${find(button(recordId))})`), true, `${view} exposes a configured button on the record card`);
    assert.deepEqual(await run(`Array.from(${find(card(recordId))}.querySelectorAll('[data-smart-button]'), control => [control.textContent.trim(), control.disabled])`),
      [['更新数量',false],['已停用',true],['待配置',true]]);
    await click(button(recordId));
    await waitFor(`persisted.length === ${count}`);
    assert.deepEqual(await amounts(), expected);
    assert.equal(await run(`Boolean(${find('#app .sd-record-detail')})`), false, 'running an action does not open the card detail');
    await click(`${card(recordId)} .sd-card-title`);
    assert.equal(await run(`${find(`#app .sd-record-detail [data-cell-record=${recordId}][data-cell-field=amount]`)}.value`), '19');
    await click('#app .sd-record-detail [data-action=detail-close]');
    assert.match(await run(`${find('#app [data-smart-status]')}.textContent`), /已保存|已应用|已修改数量/u);
  }

  await run('reopen()');
  await select('gallery', 'gallery');
  assert.deepEqual(await amounts(), [[19,19],[2,5]]);
  await run('editor.setEditable(false)');
  for (const view of ['gallery','kanban']) {
    await select(view, view);
    assert.equal(await run(`Boolean(${find(button('a'))})`), false);
    assert.equal(await run(`Array.from(${find(card('a'))}.querySelectorAll('[data-smart-button]')).every(control => control.disabled)`), true);
    await click(`${card('a')} .sd-card-title`);
    assert.equal(await run(`${find('#app .sd-record-detail [data-action=detail-close]')}.disabled`), false);
    await click('#app .sd-record-detail [data-action=detail-close]');
  }
  assert.equal(await run('persisted.length'), 2);
});

test('a button selected as the card title remains actionable and uses only visible fallback titles', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { run, waitFor } = await setup(t);
  await run(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'work', title:'操作', type:'button', buttonSettings:{
      label:'更新数量', color:'blue', successMessage:'', action:{ type:'updateRecord', fieldId:'amount', value:19 },
    } });
    const gallery = table.views.find(view => view.id === 'gallery');
    const kanban = table.views.find(view => view.id === 'kanban');
    gallery.options.titleFieldId = 'work';
    gallery.options.coverFieldId = 'work';
    gallery.options.hiddenFieldIds = ['title','status','start','end'];
    kanban.options.titleFieldId = 'work';
    kanban.options.hiddenFieldIds = ['title','status','amount','start','end'];
    table.views.push({ ...structuredClone(gallery), id:'hidden-work', title:'隐藏操作', options:{
      ...gallery.options, hiddenFieldIds:[...gallery.options.hiddenFieldIds, 'work'],
    } });
    table.views.push({ ...structuredClone(gallery), id:'named-card', title:'普通标题', options:{
      ...gallery.options, titleFieldId:'title', hiddenFieldIds:[],
    } });
    await reopen();
  })()`);
  const card = `document.querySelector('#app [data-card-record=a]')`;
  const action = `${card}?.querySelector('[data-button-field-id=work]')`;
  const title = `${card}?.querySelector('.sd-card-title')`;
  const assertCard = async (view, expected, hasAction) => {
    await run(`editor.selectView('${view}')`);
    await waitFor(card);
    assert.equal(await run(`Boolean(${action})`), hasAction, 'only a visible field can be actionable');
    assert.equal(await run(`${title}.textContent.trim()`), expected);
  };
  await assertCard('gallery', '2', true);
  await run(`${action}.click()`);
  await waitFor('persisted.length === 1');
  assert.equal(await run(`${title}.textContent.trim()`), '19');
  await assertCard('kanban', '未命名记录', true);
  assert.equal(await run(`${card}.textContent.includes('第一条')`), false);
  await run(`${title}.click()`);
  assert.equal(await run(`Boolean(document.querySelector('#app .sd-record-detail'))`), true);
  await run(`document.querySelector('#app .sd-record-detail [data-action=detail-close]').click()`);
  await assertCard('hidden-work', '19', false);
  await assertCard('named-card', '第一条', true);
});
