import test from 'node:test';
import assert from 'node:assert/strict';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('temporary association list rules retain typed operands without marking the edit draft', { skip: !executable, timeout: 60000 }, async t => {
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

  const result = await evaluate(`
    const { recordLinkListSettingsMarkup, bindRecordLinkListSettings } = await import('/smart-document-record-link-list-settings.js');
    const fields = [
      { id: 'serial', title: '编号', type: 'numbering' },
      { id: 'status', title: '状态', type: 'select', options: ['待办', '完成'] },
      { id: 'enabled', title: '启用', type: 'checkbox' },
      { id: 'amount', title: '占比', type: 'percent' },
    ];
    const { buttons, panels } = recordLinkListSettingsMarkup(fields);
    const host = window.document.createElement('form');
    host.innerHTML = '<div data-record-link-picker>' + buttons + panels + '</div>';
    window.document.body.append(host);
    let editInputs = 0;
    host.addEventListener('input', () => editInputs++);
    let applied;
    const picker = host.firstElementChild;
    const settings = bindRecordLinkListSettings(picker, fields, value => { applied = value; }, {
      getRecords: () => [{ values: { serial: '001' } }, { values: { serial: '004' } }],
    });
    const get = (selector, parent = picker) => parent.querySelector(selector);
    const click = selector => get(selector).click();
    const set = (control, value) => {
      control.value = value;
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const add = (kind, fieldId) => {
      click('[data-record-link-list-add=' + kind + ']');
      const row = get('[data-record-link-list-rules=' + kind + ']').lastElementChild;
      set(get('[data-record-link-list-field]', row), fieldId);
      return row;
    };
    click('[data-record-link-list-toggle=filters]');
    const numbering = add('filters', 'serial');
    get('summary', numbering).click();
    await new Promise(resolve => setTimeout(resolve, 30));
    get('input[type=checkbox][value="001"]', numbering).click();
    get('input[type=checkbox][value="004"]', numbering).click();
    get('summary', numbering).click();
    set(get('[data-record-link-list-value]', add('filters', 'enabled')), 'false');
    const percent = add('filters', 'amount');
    set(get('[data-record-link-list-operator]', percent), 'gte');
    set(get('[data-record-link-list-value]', percent), '25%');
    set(get('[data-record-link-list-mode]'), 'or');
    click('[data-record-link-list-toggle=sorts]');
    const sort = add('sorts', 'status');
    set(get('[data-record-link-list-direction]', sort), 'desc');
    return { snapshot: settings.read(), applied, editInputs };
  `);
  const expected = { filters: [
    { fieldId: 'serial', operator: 'in', value: ['001', '004'] },
    { fieldId: 'enabled', operator: 'eq', value: false },
    { fieldId: 'amount', operator: 'gte', value: 0.25 },
  ], filterMode: 'or', sorts: [{ fieldId: 'status', direction: 'desc', optionOrder: true }] };
  assert.deepEqual(result, { snapshot: expected, applied: expected, editInputs: 0 });
});
