import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { launchChromium, connectCDP } from '../server/render-cdp.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('app imports V7 currency, conditional and prior-record formulas across reload', { skip: !executable, timeout: 60000 }, async t => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'wenshu-app-currency-'));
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
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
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
  const click = selector => evaluate(`${find(selector)}.click()`);
  const name = '货币导入浏览器验证', input = '#typed-smart-document-editor [data-cell-record=r2][data-cell-field=usd]';
  const dateTimeCell = '#typed-smart-document-editor [data-record-row=r2] td:nth-last-child(3) .sd-cell-value';
  const averageCell = '#typed-smart-document-editor [data-record-row=r2] td:nth-last-child(2) .sd-cell-value';
  const ratioCell = '#typed-smart-document-editor [data-record-row=r2] td:last-child .sd-cell-value';
  const snapshot = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name,
    schema: { sheets: [{
      id: 3, name: '报价', sheet_type: 'xlEtDataBaseSheet', primary_field_id: 'title', records_count: 2,
      fields: [
        { id: 'title', name: '条目', type: 'MultiLineText' },
        { id: 'seq', name: '序号', type: 'AutoNumber', data: { number_format: '000000' } },
        { id: 'usd', name: '金额', type: 'Currency', data: { number_format: '$#,##0.000_ ' } },
        { id: 'day', name: '日期2', type: 'Date', data: { default_value: '', default_value_type: 'Normal', number_format: 'yyyy/mm/dd' } },
        { id: 'time', name: '时间', type: 'Time', data: { number_format: 'hh:mm:ss;@' } },
        { id: 'stamp', name: '日期时间', type: 'Formula', data: {
          formula: '=CONCAT(TEXT([日期2],"YYYY-mm-DD")," ",TEXT([时间],"hh:mm:ss"))', value_type: 'Fvt_Text',
        } },
        { id: 'avg', name: '大额平均', type: 'Formula', data: {
          formula: '=AVERAGEIF([金额],">=1000")', number_format: '0.00', value_type: 'Fvt_number',
        } },
        { id: 'ratio', name: '环比', type: 'Formula', data: {
          formula: '=IFERROR([金额]/XLOOKUP([@序号]-1,[序号],[金额]),"")', number_format: '0.00%',
        } },
      ],
      views: [{ id: 'grid', name: '表格', type: 'Grid', records_count: 2 }],
    }] },
    recordsBySheet: { 3: [
      { id: 'r1', fields: JSON.stringify({ title:'甲', seq:1, usd:125, day:'2026/7/6', time:'09:30:04', stamp:'2026-07-06 09:30:04', avg:1234.0017, ratio:'' }) },
      { id: 'r2', fields: JSON.stringify({ title:'乙', seq:2, usd:1234.0017, day:'2026/7/7 21:37:52', time:'10:31:05', stamp:'2026-07-07 10:31:05', avg:1234.0017, ratio:1234.0017 / 125 }) },
    ] },
  };
  await send('Page.enable');
  await send('Page.navigate', { url: `http://127.0.0.1:${app.port}/` });
  await wait('window.WenShu?.state().projectId && !WenShu.state().projectOperationBusy');
  await evaluate(`(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([${JSON.stringify(JSON.stringify(snapshot))}], 'wps.snapshot.json', { type: 'application/json' }));
    const input = document.querySelector('#import-file');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const rejected = '[...document.querySelectorAll("#toast-region .toast")].find(toast => toast.textContent.includes("导入未完成"))';
  await wait(`${find('#confirm-resource-import')} || ${rejected}`);
  assert.equal(await evaluate(`${rejected}?.textContent`), undefined);
  await click('#confirm-resource-import');
  await wait(find(input));
  assert.equal(await evaluate(`${find(dateTimeCell)}.textContent.trim()`), '2026-07-07 10:31:05');
  assert.equal(await evaluate(`${find(averageCell)}.textContent.trim()`), '1234.00');
  assert.equal(await evaluate(`${find(ratioCell)}.textContent.trim()`), '987.20%');
  assert.deepEqual(await evaluate(`(() => {
    const input = ${find(input)};
    return [input.value, input.closest('.sd-formatted-cell').querySelector('.sd-formatted-paint').textContent];
  })()`), ['1234.0017', '$1,234.002']);

  await click('[data-action=field-edit][data-field-id=usd]');
  await wait(find('[data-panel-form] [name=currencyDecimalPlaces]'));
  assert.deepEqual(await evaluate(`[${find('[name=currencyCode]')}.value, ${find('[name=currencyDecimalPlaces]')}.value]`), ['USD', '3']);
  await click('[data-panel-form] [data-action=panel-cancel]');
  const original = await evaluate(`(async () => {
    const project = await WenShu.call('project.get');
    const resource = project.resources.find(item => item.name === ${JSON.stringify(name)});
    const { renderSmartDocument } = await import('/smart-document-view.js');
    const preview = document.createElement('div');
    preview.innerHTML = renderSmartDocument(resource.smartTable, { editable: false });
    return { stored: resource.smartTable.tables[0].records[1].values.usd,
      formula: resource.smartTable.tables[0].fields.find(field => field.id === 'stamp').formula,
      average: resource.smartTable.tables[0].fields.find(field => field.id === 'avg').formula,
      ratio: resource.smartTable.tables[0].fields.find(field => field.id === 'ratio').formula, preview: preview.textContent };
  })()`);
  assert.equal(original.stored, 1234.0017);
  assert.equal(original.formula, '=CONCAT(TEXT([@day],"YYYY-mm-DD")," ",TEXT([@time],"hh:mm:ss"))');
  assert.equal(original.average, '=AVERAGEIF([#usd],">=1000")');
  assert.equal(original.ratio, '=IFERROR([@usd]/XLOOKUP([@seq]-1,[#seq],[#usd]),"")');
  assert.ok(original.preview.includes('$1,234.002'));
  assert.ok(original.preview.includes('2026-07-07 10:31:05'));
  assert.ok(original.preview.includes('1234.00'));
  assert.ok(original.preview.includes('987.20%'));

  await evaluate(`(() => {
    const create = URL.createObjectURL;
    URL.createObjectURL = blob => { window.csv = blob; return create(blob); };
    document.querySelector('.sd-editor [data-action=export]').click();
    document.querySelector('.sd-editor [data-action=export-csv]').click();
  })()`);
  const exported = await evaluate('csv.text()');
  assert.match(exported, /"乙","000002","1234\.0017"/u);
  assert.match(exported, /,"9\.8720136"$/u);
  let stopReloadListener, reloadTimer;
  const reloaded = new Promise((resolve, reject) => {
    stopReloadListener = cdp.on('Page.loadEventFired', (_, id) => { if (id === sessionId) resolve(); });
    reloadTimer = setTimeout(() => reject(Error('Reload did not finish')), 10000);
  });
  try { await Promise.all([send('Page.reload'), reloaded]); }
  finally { stopReloadListener(); clearTimeout(reloadTimer); }
  await wait(find(input));
  assert.equal(await evaluate(`${find(dateTimeCell)}.textContent.trim()`), '2026-07-07 10:31:05');
  assert.equal(await evaluate(`${find(averageCell)}.textContent.trim()`), '1234.00');
  assert.equal(await evaluate(`${find(ratioCell)}.textContent.trim()`), '987.20%');
  await click('[data-action=field-edit][data-field-id=avg]');
  await wait(find('[data-panel-form] [data-formula-edit]'));
  assert.deepEqual(await evaluate(`[${find('[name=formulaResultKind]')}.value, ${find('[name=formulaNumberPrecision]')}.value]`), ['number', '2:0']);
  await click('[data-panel-form] [data-formula-edit]');
  await wait(find('dialog[data-formula-editor][open]'));
  assert.equal(await evaluate(`${find('dialog[data-formula-editor] [data-formula-expression]')}.value`), 'AVERAGEIF([金额],">=1000")');
  await click('[data-formula-cancel]');
  await click('[data-panel-form] [data-action=panel-cancel]');
  await click('[data-action=field-edit][data-field-id=ratio]');
  await wait(find('[data-panel-form] [data-formula-edit]'));
  assert.equal(await evaluate(`${find('[name=formulaResultKind]')}.value`), 'percent');
  await click('[data-panel-form] [data-formula-edit]');
  await wait(find('dialog[data-formula-editor][open]'));
  assert.equal(await evaluate(`${find('dialog[data-formula-editor] [data-formula-expression]')}.value`), 'IFERROR([@金额]/XLOOKUP([@序号]-1,[序号],[金额]),"")');
  await click('[data-formula-cancel]');
  await click('[data-panel-form] [data-action=panel-cancel]');
  assert.deepEqual(await evaluate(`(async () => {
    const project = await WenShu.call('project.get');
    const table = project.resources.find(item => item.name === ${JSON.stringify(name)}).smartTable.tables[0];
    const field = table.fields.find(item => item.id === 'day');
    return [table.records[1].values.day, field.defaultValue ?? null, field.dateDefault ?? null];
  })()`), ['2026-07-07T21:37:52', null, null]);
  assert.deepEqual(await evaluate(`(() => {
    const input = ${find(input)};
    return [input.value, input.closest('.sd-formatted-cell').querySelector('.sd-formatted-paint').textContent];
  })()`), ['1234.0017', '$1,234.002']);
});
