import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { launchChromium, connectCDP } from '../server/render-cdp.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('app imports WPS numeric view intervals and substring formulas, persists them and rejects stale formula caches', {
  skip: !executable, timeout: 60000,
}, async t => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'wenshu-app-text-filter-'));
  let app, browser, cdp;
  t.after(async () => {
    try { cdp?.close(); await browser?.dispose(); }
    finally { await app?.close(); await rm(dataDir, { recursive: true, force: true }); }
  });
  app = await createApp({ dataDir });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  const wait = condition => evaluate(`new Promise((resolve, reject) => {
    const started = performance.now();
    function poll() {
      if (${condition}) return resolve(true);
      if (performance.now() - started > 10000) return reject(Error(${JSON.stringify(condition)}));
      setTimeout(poll, 25);
    }
    poll();
  })`);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const name = 'WPS 文本筛选导入验证';
  const authored = '=TEXTJOIN(",",1,FILTER([文本],IFERROR(FIND("a",[文本]),),""))';
  const saved = '=TEXTJOIN(",",1,FILTER([#text],IFERROR(FIND("a",[#text]),),""))';
  const entries = ['banana', 'BETA', 'carrot', '', 'dog'];
  const snapshot = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name,
    schema: { sheets: [{
      id: 3, name: '文本筛选', sheet_type: 'xlEtDataBaseSheet', primary_field_id: 'text', records_count: entries.length,
      fields: [
        { id: 'text', name: '文本', type: 'MultiLineText' },
        { id: 'quantity', name: '数量', type: 'Number' },
        { id: 'label', name: '名单', type: 'Formula', data: { formula: authored, value_type: 'Fvt_Text' } },
      ],
      views: [{ id: 'grid', name: '表格', type: 'Grid', records_count: 3, filter: { conditions: [{
        field: 'quantity', criteria: { op:'GreaterEquAndLessEqu', values:[{ type:'Text', value:'1' }, { type:'Text', value:'3' }] },
      }] } }],
    }] },
    recordsBySheet: { 3: entries.map((text, index) => ({
      id: `r${index + 1}`, fields: JSON.stringify({ text, quantity:index, label:'banana,carrot' }),
    })) },
    recordIdsByView: { 3:{ grid:['r2', 'r3', 'r4'] } },
  };
  const upload = input => evaluate(`(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([${JSON.stringify(JSON.stringify(input))}], 'wps.snapshot.json', { type: 'application/json' }));
    const field = document.querySelector('#import-file');
    field.files = transfer.files;
    field.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const rejected = '[...document.querySelectorAll("#toast-region .toast")].find(toast => toast.textContent.includes("导入未完成"))';
  const cell = '#typed-smart-document-editor [data-record-row=r3] td:last-child .sd-cell-value';
  await send('Page.enable');
  await send('Page.navigate', { url: `http://127.0.0.1:${app.port}/` });
  await wait('window.WenShu?.state().projectId && !WenShu.state().projectOperationBusy');
  await upload(snapshot);
  await wait(`${find('#confirm-resource-import')} || ${rejected}`);
  assert.equal(await evaluate(`${rejected}?.textContent`), undefined);
  await evaluate(`${find('#confirm-resource-import')}.click()`);
  await wait(find(cell));
  assert.equal(await evaluate(`${find(cell)}.textContent.trim()`), 'banana,carrot');
  const visibleRows = `[...document.querySelectorAll('#typed-smart-document-editor tbody [data-record-row]')].map(row => row.dataset.recordRow)`;
  assert.deepEqual(await evaluate(visibleRows), ['r2', 'r3', 'r4']);
  let stopReloadListener, reloadTimer;
  const reloaded = new Promise((resolve, reject) => {
    stopReloadListener = cdp.on('Page.loadEventFired', (_, id) => { if (id === sessionId) resolve(); });
    reloadTimer = setTimeout(() => reject(Error('页面重新加载超时')), 10000);
  });
  try { await Promise.all([send('Page.reload'), reloaded]); }
  finally { stopReloadListener(); clearTimeout(reloadTimer); }
  await wait(find(cell));
  assert.equal(await evaluate(`${find(cell)}.textContent.trim()`), 'banana,carrot');
  assert.deepEqual(await evaluate(visibleRows), ['r2', 'r3', 'r4']);
  assert.deepEqual(await evaluate(`(async () => {
    const project = await WenShu.call('project.get');
    const table = project.resources.find(item => item.name === ${JSON.stringify(name)}).smartTable.tables[0];
    const { renderSmartDocument } = await import('/smart-document-view.js');
    const preview = document.createElement('div');
    preview.innerHTML = renderSmartDocument(project.resources.find(item => item.name === ${JSON.stringify(name)}).smartTable, { editable: false });
    return [
      table.fields.at(-1).formula,
      table.records.every(record => record.values.label === null),
      preview.textContent.includes('banana,carrot'),
      table.views[0].options.filters,
    ];
  })()`), [saved, true, true, [{ fieldId:'quantity', operator:'between', value:{ min:1, max:3 } }]]);
  const stale = structuredClone(snapshot);
  stale.name = 'WPS stale text filter';
  stale.recordsBySheet[3][1].fields = JSON.stringify({ text: 'BETA', quantity:1, label:'banana' });
  await upload(stale);
  await wait(rejected);
  assert.match(await evaluate(`${rejected}.textContent`), /与 WPS 原始值不同/u);
  assert.equal(await evaluate(`(async () => (await WenShu.call('project.get')).resources.some(item => item.name === ${JSON.stringify(stale.name)}))()`), false);
});
