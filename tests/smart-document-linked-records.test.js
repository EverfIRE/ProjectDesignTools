import test from 'node:test';
import assert from 'node:assert/strict';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('linked records preserve the linked order, honor displayed columns and guard navigation', { skip: !executable, timeout: 60000 }, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: host.url });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  const evaluate = async script => {
    const result = await send('Runtime.evaluate', { expression: `(async()=>{${script}})()`, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  for (let i = 0; i < 100 && !await evaluate('return window.ready'); i++) await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(await evaluate('return window.ready'), true);
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 700, deviceScaleFactor: 1, mobile: false });

  const view = await evaluate(`
    const { openSmartLinkedRecords } = await import('/smart-document-linked-records.js');
    const host = document.querySelector('.sd-editor');
    const trigger = host.querySelector('[data-action=field-add]');
    const destination = host.querySelector('[data-action=save]');
    const fields = [
      { id: 'title', title: '项目', type: 'text' },
      { id: 'part', title: '配件', type: 'select', options: ['螺钉', '螺母'] },
      { id: 'count', title: '数量', type: 'number' },
    ];
    const records = [
      { id: 'b', values: { title: '大号', part: '螺钉', count: 8 } },
      { id: 'a', values: { title: '小号螺钉', part: '螺母', count: 7 } },
    ];
    const target = { id: 'stock', title: '物料表 <测试>', fields, records: [...records].reverse(), views: [] };
    const field = { type: 'recordLink', recordLinkSettings: { tableId: 'stock', displayFieldIds: ['part'] } };
    const definition = { owner: sample.tables[0], target, field, records };
    const calls = [];
    let leave;
    let closeCount = 0;
    let tries = 0;
    let previewState;
    const { dialog } = openSmartLinkedRecords(host, definition, {
      trigger, onSource: id => { calls.push(['source', id]); return new Promise(resolve => leave = resolve); },
      onRecord: (id, tableId, state) => { calls.push(['record', id, tableId]); previewState = state; if (!tries++) throw Error('目标记录已更改'); return destination; },
      onClose: () => closeCount++,
    });
    const find = selector => dialog.querySelector(selector);
    const columns = Array.from(dialog.querySelectorAll('[data-linked-records-column]'), node => node.dataset.linkedRecordsColumn);
    const shown = () => Array.from(dialog.querySelectorAll('[data-linked-records-row]:not([hidden])'), node => node.dataset.linkedRecordsRow);
    const all = shown();
    const table = find('.sd-record-link-records');
    const rowNumber = find('[data-linked-records-row] th');
    const firstLeft = rowNumber.getBoundingClientRect().left;
    table.scrollLeft = 70;
    const narrow = dialog.getBoundingClientRect().right <= innerWidth && table.scrollLeft > 0 && rowNumber.getBoundingClientRect().left === firstLeft;
    const search = find('[data-linked-records-search]');
    const setSearch = value => { search.value = value; search.dispatchEvent(new Event('input', { bubbles: true })); };
    setSearch('大号螺钉');
    const noJoin = shown();
    setSearch('小号螺钉');
    const matched = shown();
    setSearch('');
    const source = find('[data-linked-records-source]');
    source.click();
    source.click();
    const pending = source.disabled;
    leave(false);
    await new Promise(resolve => setTimeout(resolve, 0));
    const afterVeto = dialog.open && !source.disabled && document.activeElement === source;
    setSearch('大号');
    table.scrollLeft = 70;
    const scrollLeft = table.scrollLeft;
    const record = find('[data-linked-records-open=b]');
    record.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    const message = find('[role=alert]').textContent;
    record.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    const focused = document.activeElement === destination;
    const reopened = openSmartLinkedRecords(host, definition, { trigger, onRecord: () => destination, previewState });
    const restored = {
      query: reopened.dialog.querySelector('[data-linked-records-search]').value,
      scroll: reopened.dialog.querySelector('.sd-record-link-records').scrollLeft === scrollLeft && scrollLeft > 0,
      recordId: document.activeElement.dataset.linkedRecordsOpen,
      rows: [...reopened.dialog.querySelectorAll('[data-linked-records-row]:not([hidden])')].map(row => row.dataset.linkedRecordsRow),
    };
    reopened.close();
    const unavailable = openSmartLinkedRecords(host, { ...definition, records: [records[1]] },
      { trigger, onRecord: () => destination, previewState });
    const fallback = document.activeElement.hasAttribute('data-linked-records-search');
    unavailable.close();
    return { columns, all, narrow, noJoin, matched, pending, afterVeto, message, calls, closeCount,
      disconnected: !dialog.isConnected, focused, restored, fallback };
  `);
  assert.deepEqual(view, {
    columns: ['title', 'part'], all: ['b', 'a'], narrow: true, noJoin: [], matched: ['a'], pending: true, afterVeto: true,
    message: '目标记录已更改', calls: [['source', 'stock'], ['record', 'b', 'stock'], ['record', 'b', 'stock']],
    closeCount: 1, disconnected: true, focused: true,
    restored: { query: '大号', scroll: true, recordId: 'b', rows: ['b'] }, fallback: true,
  });
});
