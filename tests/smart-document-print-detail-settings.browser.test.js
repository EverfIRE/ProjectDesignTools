import assert from 'node:assert/strict';
import test from 'node:test';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('a print template saves, switches, and clears local related details without overwriting stale fields', { skip:!executable, timeout:60000 }, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url:'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten:true });
  const send = (method, args = {}) => cdp.send(method, args, sessionId);
  async function run(code) {
    const reply = await send('Runtime.evaluate', { expression:`(async () => {${code}})()`, awaitPromise:true, returnByValue:true });
    if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    return reply.result.value;
  }
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  async function wait(expression) {
    for (let i = 0; i < 100; i++) {
      if (await run(`return Boolean(${expression});`)) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail(`Missing UI: ${expression}`);
  }
  const click = async selector => { await wait(find(selector)); await run(`${find(selector)}.click();`); };
  const set = (selector, value) => run(`
    const input = ${find(selector)};
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles:true }));
    input.dispatchEvent(new Event('change', { bubbles:true }));
  `);
  const panel = '[data-panel-form]';
  const source = '[name=templateDetailSource]';
  const detail = '[data-print-detail-fields]';
  const manager = '.sd-toolbar [data-action=custom-print]';
  const submit = () => run(`${find(panel)}.requestSubmit();`);
  const edit = async () => { await click(manager); await click('[data-action=print-template-edit]'); };
  const savedTemplate = () => run('return sample.tables[0].printTemplates[0];');
  const selected = selector => run(`return [...document.querySelectorAll(${JSON.stringify(selector+' [data-print-field-selected]:checked')})].map(input=>input.value);`);
  const available = selector => run(`return [...document.querySelectorAll(${JSON.stringify(selector+' [data-print-field]')})].map(row=>row.dataset.printField);`);
  const commit = async () => {
    await submit();
    await wait(find('[data-action=print-template-edit]'));
    await click(`${panel} [data-action=panel-cancel]`);
    assert.equal(await run('return await editor.save();'), true);
  };

  await send('Page.navigate', { url:host.url });
  await wait('window.ready');
  await run(`
    const link = (id, title, tableId, sourceResourceId) => ({ id, title, type:'recordLink', recordLinkSettings:{ tableId, multiple:true,
      ...(sourceResourceId ? { sourceResourceId } : {}) } });
    sample.tables[0].fields.push(link('details_link','配件','parts'),link('suppliers_link','供货','suppliers'),
      link('same_link','同表关系','t'),link('external_link','外部数据','parts','out_of_scope'));
    const table = (id, title, fields) => ({ id, title, fields, records:[], views:[{ id:id+'_grid', title:'表格', type:'grid' }] });
    sample.tables.push(table('parts','配件目录',[{ id:'title', title:'配件', type:'text' },{ id:'count', title:'数量', type:'number' }]),
      table('suppliers','供货目录',[{ id:'title', title:'供应商', type:'text' },{ id:'quote', title:'报价', type:'number' }]));
    await reopen();
  `);
  await click(manager);
  await click('[data-action=print-template-add]');
  assert.deepEqual(await run(`return [...${find(source)}.options].map(option=>option.value);`), ['', 'details_link', 'suppliers_link', 'same_link']);
  await set('[name=templateTitle]', '领料单');
  await set('[name=templateHeading]', '本月领料单');
  await click('[name=templateOrientation][value=landscape]');
  await set('[name=templateMarginTop]', 18);
  const mainFields = await selected('[data-print-main-fields]');
  await set(source, 'details_link');
  assert.deepEqual(await available(detail), ['title','count']);
  await set('[name=templateDetailTitle]', '配件明细');
  await set(`${detail} [data-print-field=count] [data-print-field-label]`, '应领数量');
  await click(`${detail} [data-print-field=count] [data-print-field-up]`);
  assert.deepEqual(await selected('[data-print-main-fields]'), mainFields);
  await commit();
  const initial = await savedTemplate();
  assert.equal(initial.heading, '本月领料单');
  assert.deepEqual(initial.detail, { linkFieldId:'details_link', title:'配件明细', fields:[{ fieldId:'count', label:'应领数量' },{ fieldId:'title' }] });

  await run('await reopen();');
  await edit();
  assert.equal(await run(`return ${find(source)}.value;`), 'details_link');
  assert.deepEqual(await selected(detail), ['count','title']);
  assert.equal(await run(`return ${find(`${detail} [data-print-field=count] [data-print-field-label]`)}.value;`), '应领数量');
  await set(source, 'suppliers_link');
  assert.deepEqual(await available(detail), ['title','quote']);
  await set('[name=templateDetailTitle]', '供货明细');
  await set(`${detail} [data-print-field=quote] [data-print-field-label]`, '报价');
  await commit();
  const second = await savedTemplate();
  assert.deepEqual(second, { ...initial, detail:{ linkFieldId:'suppliers_link', title:'供货明细', fields:[{ fieldId:'title' },{ fieldId:'quote', label:'报价' }] } });

  await edit();
  await set(source, '');
  await commit();
  const { detail: ignored, ...withoutDetails } = second;
  assert.deepEqual(await savedTemplate(), withoutDetails);

  await edit();
  await set(source, 'details_link');
  await click(`${detail} [data-print-field=count] [data-print-field-selected]`);
  await run(`
    const updated = structuredClone(editor.getDocument());
    updated.tables[0].fields.find(field=>field.id==='details_link').recordLinkSettings.tableId='suppliers';
    editor.acknowledge(updated);
  `);
  await submit();
  await wait(`${find('[data-panel-error]')}?.textContent.includes('已改变')`);
  assert.deepEqual(await run('return editor.getDocument().tables[0].printTemplates[0];'), withoutDetails);
  assert.deepEqual(await savedTemplate(), withoutDetails);

  await run(`
    window.confirmedPrintDocument = sample;
    await reopen(true, { getSavedPersonInfoDocument:() => confirmedPrintDocument });
  `);
  await edit();
  await set(source, 'details_link');
  await run(`
    confirmedPrintDocument = structuredClone(sample);
    confirmedPrintDocument.tables.find(table=>table.id==='parts').fields = [{ id:'title', title:'配件', type:'text' }];
  `);
  await submit();
  await wait(`${find('[data-panel-error]')}?.textContent.includes('关联明细字段已改变')`);
  assert.deepEqual(await savedTemplate(), withoutDetails);
});
