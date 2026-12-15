import test from 'node:test';
import assert from 'node:assert/strict';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const field = { id: 'prerequisite', title: '前置任务', type: 'recordLink' };
const table = {
  id: 'tasks', title: '任务 & 排期',
  fields: [
    { id: 'title', title: '任务', type: 'text' },
    { id: 'private', title: '隐藏说明', type: 'text' },
    { id: 'state', title: '状态', type: 'select', options: ['待办', '完成'] },
    { id: 'team', title: '小组', type: 'text' },
    { id: 'extra', title: '其他说明', type: 'text' },
    field,
  ],
  records: [
    { id: 'a', values: { title: '同名 <任务>', state: '完成', team: 'Beta' } },
    { id: 'b', values: { title: '同名 <任务>', state: '待办', team: 'Alpha' } },
    { id: 'c', values: { title: '前期任务', state: '待办', team: 'Alpha' } },
    { id: 'd', values: { title: '末尾任务', state: '完成', team: 'Gamma' } },
  ],
};
const options = { hiddenFieldIds: ['private'], fieldOrder: ['state', 'team', 'title'] };

test('record picker renders distinct record IDs with escaped titles and all target fields', async () => {
  const { recordLinkPicker } = await import('../public/smart-document-record-link-picker.js');
  const { title, body, submit } = recordLinkPicker(table, field, ['c', 'a'], options);
  assert.equal(title, '选择记录进行关联');
  assert.equal(submit, '确定');
  assert.match(body, /任务 &amp; 排期/);
  assert.match(body, /同名 &lt;任务&gt;/);
  assert.doesNotMatch(body, /<任务>/);
  assert.deepEqual([...body.matchAll(/data-record-link-column="([^"]+)"/g)].map(match => match[1]),
    ['title', 'state', 'team', 'private', 'extra', 'prerequisite']);
  assert.match(body, /data-record-link-option="a" checked/);
  assert.match(body, /data-record-link-option="b"/);
  assert.doesNotMatch(body, /data-record-link-option="b" checked/);
  assert.match(body, /data-record-link-option="c" checked/);
  assert.doesNotMatch(recordLinkPicker(table, field, null, options).body, /data-record-link-option="[^"]+" checked/);
  const externalField = { ...field, id: 'state', recordLinkSettings: { tableId: table.id, multiple: true } };
  assert.match(recordLinkPicker(table, externalField, ['a'], options).body, /data-record-link-column="state"/);
});

test('specified columns are ordered, may include hidden fields and keep a single record label', async () => {
  const { recordLinkPicker } = await import('../public/smart-document-record-link-picker.js');
  const columns = ids => [...recordLinkPicker(table, { ...field, recordLinkSettings: { displayFieldIds: ids } }, [], options)
    .body.matchAll(/data-record-link-column="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(columns(['extra', 'title', 'private', 'state']), ['title', 'extra', 'private', 'state']);
  assert.deepEqual(columns([]), ['title']);
});

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
test('picker search and selected-only list preserve ordered record IDs until explicit confirmation', { skip: !executable, timeout: 60000 }, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  const evaluate = async script => {
    const result = await send('Runtime.evaluate', { expression: `(async()=>{${script}})()`, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  await send('Page.navigate', { url: host.url });
  for (let i = 0; i < 100 && !await evaluate('return window.ready'); i++) await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(await evaluate('return window.ready'), true);
  await evaluate(`
    const picker = await import('/smart-document-record-link-picker.js');
    const form = document.createElement('form');
    const panel = picker.recordLinkPicker(${JSON.stringify(table)}, ${JSON.stringify(field)}, ['c','a'], ${JSON.stringify(options)});
    form.innerHTML = panel.body + '<button type="submit">确定</button>';
    document.body.append(form);
    picker.bindSmartRecordLinkPicker(form, panel);
    window.savedLinks = ['c', 'a'];
    form.addEventListener('submit', event => {
      event.preventDefault();
      window.savedLinks = picker.readSmartRecordLinkPicker(form);
    });
    window.readLink = () => picker.readSmartRecordLinkPicker(form);
    window.linkSearch = word => {
      const search = form.querySelector('[data-record-link-search]');
      search.value = word;
      search.dispatchEvent(new InputEvent('input', {bubbles:true}));
    };
    window.linkClick = selector => form.querySelector(selector).click();
    window.linkVisible = () => [...form.querySelectorAll('[data-record-link-row]:not([hidden])')].map(row => row.dataset.recordLinkRow);
  `);
  assert.deepEqual(await evaluate('return readLink()'), ['c', 'a']);
  await evaluate("linkSearch('alpha')");
  assert.deepEqual(await evaluate('return linkVisible()'), ['b', 'c']);
  await evaluate("linkClick('[data-record-link-option=b]'); linkClick('[data-record-link-option=c]')");
  assert.deepEqual(await evaluate('return readLink()'), ['a', 'b'], 'hidden selects survive and new choices append in pick order');
  await evaluate("linkSearch(''); linkClick('[data-record-link-selected-only]')");
  assert.deepEqual(await evaluate('return linkVisible()'), ['a', 'b']);
  await evaluate("linkClick('[data-record-link-option=a]')");
  assert.deepEqual(await evaluate('return linkVisible()'), ['b']);
  assert.deepEqual(await evaluate('return readLink()'), ['b']);
  assert.deepEqual(await evaluate('return savedLinks'), ['c', 'a'], 'picker inputs do not write stored values');
  await evaluate("linkClick('button[type=submit]')");
  assert.deepEqual(await evaluate('return savedLinks'), ['b']);
});
