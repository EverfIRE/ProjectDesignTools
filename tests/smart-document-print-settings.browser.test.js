import assert from 'node:assert/strict';
import test from 'node:test';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('custom print templates preserve same-table fields, labels, paper settings, and editor-only mutations', { skip:!executable, timeout:60000 }, async t => {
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
  const panel = '[data-panel-form]';
  const set = (selector, value) => run(`
    const input = ${find(selector)};
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles:true }));
  `);
  const submit = () => run(`${find(panel)}.requestSubmit();`);
  const savedTemplates = () => run('return sample.tables[0].printTemplates ?? [];');

  await send('Page.navigate', { url:host.url });
  await wait('window.ready');
  await run(`
    sample.tables.push({ id:'separate', title:'独立档案', fields:[{ id:'secret', title:'档案字段', type:'text' }],
      records:[], views:[{ id:'separate_grid', title:'表格', type:'grid' }] });
    await reopen();
  `);
  assert.equal(await run(`return ${find('.sd-toolbar [data-action=custom-print]')}?.textContent.trim();`), '自定义打印');
  await click('.sd-toolbar [data-action=custom-print]');
  await click(`${panel} [data-action=print-template-add]`);
  await send('Emulation.setDeviceMetricsOverride', { width:375, height:760, deviceScaleFactor:1, mobile:false });
  assert.equal(await run(`
    const dialog = ${find('.sd-panel')}.getBoundingClientRect();
    return dialog.left >= 0 && dialog.right <= innerWidth && ${find('.sd-print-template-settings')}.scrollWidth <= dialog.width;
  `), true);
  assert.deepEqual(await run(`
    const group = ${find('[role=radiogroup][aria-label="页面方向"]')};
    const bounds = group.getBoundingClientRect();
    return [...group.querySelectorAll('label')].map(label => {
      const choice = label.getBoundingClientRect();
      return [label.textContent.trim(), choice.width > 0 && choice.left >= bounds.left && choice.right <= bounds.right];
    });
  `), [['纵向', true], ['横向', true]]);
  await set('[name=templateLayoutMode]', 'list');
  await run(`${find('[name=templateLayoutMode]')}.dispatchEvent(new Event('change', { bubbles:true }));`);
  await set(`${panel} [name=templateTitle]`, '工作单');
  await set(`${panel} [name=templateHeading]`, '生产工作单');
  await click(`${panel} [name=templateOrientation][value=landscape]`);
  for (const [edge, value] of [['Top',12], ['Right',13], ['Bottom',14], ['Left',15]]) await set(`${panel} [name=templateMargin${edge}]`, value);
  await run(`
    for (const input of document.querySelectorAll('[data-print-field-selected]')) {
      const shouldSelect = ['title','amount'].includes(input.value);
      if (input.checked !== shouldSelect) input.click();
    }
  `);
  await set('[data-print-field=title] [data-print-field-label]', '事项');
  await set('[data-print-field=amount] [data-print-field-label]', '交付数量');
  await click('[data-print-field=amount] [data-print-field-up]');
  await click('[data-print-field=amount] [data-print-field-up]');
  assert.equal(await run(`return !!${find('[data-print-field=secret]')};`), false);
  await click('[data-print-template-preview]');
  const draft = `${find('[data-print-draft-frame]')}?.contentDocument`;
  await wait(`${draft}?.querySelector('article table')`);
  assert.deepEqual(await run(`return [...${draft}.querySelectorAll('article th')].map(item => item.textContent);`), ['交付数量', '事项']);
  assert.equal(await run(`return ${find('.sd-print-template-settings')}.scrollWidth <= ${find('.sd-panel')}.clientWidth;`), true);
  assert.deepEqual(await savedTemplates(), []);
  await submit();
  await wait(find('[data-action=print-template-edit]'));
  await click(`${panel} [data-action=panel-cancel]`);
  assert.equal(await run('return await editor.save();'), true);
  const [saved] = await savedTemplates();
  assert.ok(saved.id);
  assert.deepEqual(saved, { id:saved.id, title:'工作单', heading:'生产工作单', fields:[
    { fieldId:'amount', label:'交付数量' }, { fieldId:'title', label:'事项' },
  ], orientation:'landscape', margins:{ top:12, right:13, bottom:14, left:15 } });
  assert.deepEqual(await run('return sample.tables[1].printTemplates ?? [];'), []);

  await run('await reopen();');
  await click('.sd-toolbar [data-action=custom-print]');
  assert.equal(await run(`return ${find('[data-action=print-template]')}.dataset.printTemplateId;`), saved.id);
  await click(`${panel} [data-action=print-template-edit]`);
  assert.equal(await run(`return ${find('[name=templateHeading]')}.value;`), '生产工作单');
  assert.deepEqual(await run(`return [...document.querySelectorAll('[data-print-field-selected]:checked')].map(input=>input.value);`), ['amount','title']);
  await set(`${panel} [name=templateTitle]`, '未保存名称');
  await click(`${panel} [data-action=panel-cancel]`);
  assert.deepEqual(await savedTemplates(), [saved]);

  await click('.sd-toolbar [data-action=custom-print]');
  await run('editor.setEditable(false);');
  assert.equal(await run(`return ${find('[data-action=print-template]')}.disabled;`), false);
  assert.equal(await run(`return ${find('[data-action=print-template-add]')}.disabled;`), true);

  await run('await reopen(false);');
  await click('.sd-toolbar [data-action=custom-print]');
  assert.equal(await run(`return ${find('[data-action=print-template]')}.dataset.printTemplateId;`), saved.id);
  assert.equal(await run(`return !!${find('[data-action=print-template-add],[data-action=print-template-edit],[data-action=print-template-remove]')};`), false);

  await send('Emulation.setDeviceMetricsOverride', { width:1280, height:900, deviceScaleFactor:1, mobile:false });
  await run('await reopen();');
  await click('[data-action=table-menu][data-table-id=separate]');
  await click(`${panel} [data-action=custom-print]`);
  assert.equal(await run(`return ${find('.sd-print-template-manager > .sd-note')}.textContent;`), '独立档案');
  assert.equal(await run(`return !!${find('[data-action=print-template]')};`), false);
  await click(`${panel} [data-action=panel-cancel]`);

  await click('.sd-toolbar [data-action=custom-print]');
  await click(`${panel} [data-action=print-template-edit]`);
  await set(`${panel} [name=templateTitle]`, '工作单副标题');
  await submit();
  await wait(find('[data-action=print-template-edit]'));
  await click(`${panel} [data-action=panel-cancel]`);
  assert.equal(await run('return await editor.save();'), true);
  assert.deepEqual(await savedTemplates(), [{ ...saved, title:'工作单副标题' }]);

  await run(`
    sample.tables[0].fields.push({ id:'template_button', title:'打印按钮', type:'button', buttonSettings:{
      label:'打印工作单', color:'blue', successMessage:'', action:{ type:'printRecord', templateId:${JSON.stringify(saved.id)} },
    } });
    await reopen();
  `);
  assert.ok(await run(`return !!${find('[data-action=run-smart-button][data-button-field-id=template_button]')};`));
  await click('.sd-toolbar [data-action=custom-print]');
  await click(`${panel} [data-action=print-template-remove]`);
  await click(`${panel} [data-action=panel-cancel]`);
  assert.deepEqual(await savedTemplates(), [{ ...saved, title:'工作单副标题' }]);
  await click('.sd-toolbar [data-action=custom-print]');
  await click(`${panel} [data-action=print-template-remove]`);
  await submit();
  await wait(`${find('.sd-print-template-manager .sd-empty')}?.textContent.includes('暂无')`);
  assert.equal(await run(`return !!${find('[data-action=run-smart-button][data-button-field-id=template_button]')};`), false);
  await click(`${panel} [data-action=panel-cancel]`);
  assert.equal(await run('return await editor.save();'), true);
  assert.deepEqual(await savedTemplates(), []);
});
