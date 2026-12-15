import test from 'node:test';
import assert from 'node:assert/strict';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('metadata filter suggests recorded accounts in the editor and limits reader changes to the current view', { skip: !executable, timeout: 60000 }, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  async function run(body) {
    const result = await cdp.send('Runtime.evaluate', { expression: `(async()=>{${body}})()`, awaitPromise: true, returnByValue: true }, sessionId);
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async function waitFor(expression) {
    for (let attempt = 0; attempt < 150; attempt++) {
      if (await run(`return Boolean(${expression})`)) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail(`Timed out waiting for ${expression}`);
  }

  await cdp.send('Page.navigate', { url: host.url }, sessionId);
  await waitFor('window.ready');
  await run(`
    window.q = (selector, root = document) => root.querySelector(selector);
    window.change = (input, value) => { input.value = value; input.dispatchEvent(new Event('change', { bubbles: true })); };
    window.filter = () => q('.sd-editor [data-panel-form]');
    window.rows = scope => [...document.querySelectorAll(scope + ' tbody [data-record-row]')].map(row => row.dataset.recordRow);
    const table = sample.tables[0];
    table.fields.push({ id: 'creator', type: 'createdBy', title: '创建人' },
      { id: 'editor', type: 'updatedBy', title: '最后修改人', trackedFieldIds: ['title'] });
    table.records[0].createdBy = { id: 'person_a', name: '同名' };
    table.records[1].createdBy = { id: 'person,b', name: '同名' };
    table.records[0].updatedAt = '2026-04-02T10:00:00Z';
    table.records[0].updatedBy = { id: 'out_of_scope', name: '不在范围' };
    table.records[0].fieldUpdates = [{ fieldIds: ['title'], updatedAt: '2026-04-01T10:00:00Z', updatedBy: { id: 'scoped_editor', name: '标题编辑者' } }];
    table.records.push({ id: 'legacy', createdBy: '旧作者', values: { title: '旧记录' } });
    table.records.push({ id: 'alias', createdBy: 'person,b', values: { title: '昵称与账号 ID 相同' } });
    await reopen();
    q('.sd-editor [data-action=filters]').click();
  `);
  await waitFor('filter()');
  await run(`
    q('[data-action=add-rule]', filter()).click();
    change(q('[name=fieldId]', filter()), 'creator');
  `);
  assert.equal(await run(`return Boolean(q('[data-person-filter-open]', filter()))`), true, 'author filter offers stored people');
  await run(`q('[data-person-filter-open]', filter()).click()`);
  assert.deepEqual(await run(`return [...filter().querySelectorAll('[data-person-filter-choice]')].map(choice => choice.textContent.trim()).sort()`), ['同名 · person,b', '同名 · person_a']);
  await run(`q('[data-person-filter-search]', filter()).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
  assert.deepEqual(await run(`return [q('[data-person-filter-open]', filter()).getAttribute('aria-expanded'), q('[data-panel-error]', filter()).textContent]`), ['false', '']);
  await run(`q('[data-person-filter-open]', filter()).click()`);
  await run(`
    const search = q('[data-person-filter-search]', filter());
    search.value = 'person,b'; search.dispatchEvent(new Event('input', { bubbles: true }));
  `);
  assert.deepEqual(await run(`return [...filter().querySelectorAll('[data-person-filter-choice]')].map(choice => choice.dataset.personFilterChoice)`), ['person,b']);
  await run(`q('[data-person-filter-choice="person,b"]', filter()).click(); filter().requestSubmit();`);
  await waitFor('!filter()');
  assert.deepEqual(await run(`return rows('.sd-editor')`), ['b']);
  assert.equal(await run(`return await editor.save()`), true);
  assert.deepEqual(await run(`return sample.tables[0].views[0].options.filters`), [{ fieldId: 'creator', operator: 'eq', value: { personId: 'person,b' } }]);

  await run(`q('.sd-editor [data-action=filters]').click()`);
  await waitFor('filter()');
  await run(`
    change(q('[name=operator]', filter()), 'in');
    q('[data-person-filter-open]', filter()).click();
    q('[data-person-filter-choice=person_a]', filter()).click();
    filter().requestSubmit();
  `);
  await waitFor('!filter()');
  assert.deepEqual(await run(`return rows('.sd-editor')`), ['a', 'b']);
  assert.equal(await run(`return await editor.save()`), true);
  const savedMembers = [{ personId: 'person,b' }, { personId: 'person_a' }];
  assert.deepEqual(await run(`return sample.tables[0].views[0].options.filters[0].value`), savedMembers);

  await run(`await reopen(); q('.sd-editor [data-action=filters]').click()`);
  await waitFor('filter()');
  await run(`q('[data-person-filter-open]', filter()).click()`);
  assert.equal(await run(`return q('[data-person-filter-choice="person,b"]', filter()).getAttribute('aria-pressed')`), 'true');
  await run(`filter().requestSubmit()`);
  await waitFor('!filter()');
  assert.deepEqual(await run(`return rows('.sd-editor')`), ['a', 'b']);

  await run(`showReader(); q('#reader [data-reader-filter]').click();`);
  await run(`
    change(q('#reader [data-reader-field]'), 'editor');
    change(q('#reader [data-reader-operator]'), 'eq');
    q('#reader [data-person-filter-open]').click();
  `);
  assert.deepEqual(await run(`return [...document.querySelectorAll('#reader [data-person-filter-choice]')].map(choice => choice.dataset.personFilterChoice)`), ['scoped_editor']);
  await run(`q('#reader [data-person-filter-choice=scoped_editor]').click(); q('#reader [data-reader-options]').requestSubmit();`);
  assert.deepEqual(await run(`return rows('#reader')`), ['a']);
  assert.deepEqual(await run(`return sample.tables[0].views[0].options.filters[0].value`), savedMembers);
  await run(`
    q('#reader [data-reader-filter]').click();
    change(q('#reader [data-reader-field]'), 'creator');
    q('#reader [data-person-filter-open]').click();
    const signature = q('#reader [data-person-filter-signature="person,b"]');
    if (signature.textContent !== 'person,b · 文字署名') throw new Error('文字署名和人员标识需要明确区分');
    signature.click();
    q('#reader [data-reader-options]').requestSubmit();
  `);
  assert.deepEqual(await run(`return rows('#reader')`), ['alias']);
  await run(`
    q('#reader [data-reader-filter]').click();
    change(q('#reader [data-reader-operator]'), 'in');
    q('#reader [data-person-filter-open]').click();
    q('#reader [data-person-filter-choice="person,b"]').click();
    if (q('#reader [data-person-filter-signature="person,b"]').getAttribute('aria-pressed') !== 'true') {
      throw new Error('选择账号不能覆盖同名的文字署名');
    }
    q('#reader [data-reader-options]').requestSubmit();
  `);
  assert.deepEqual(await run(`return rows('#reader')`), ['b','alias']);
});
