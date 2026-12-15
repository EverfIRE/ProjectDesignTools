import test from 'node:test';
import assert from 'node:assert/strict';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
test('cascade config, branch selection and reader preserve one typed choice', { skip: !executable, timeout: 60000 }, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  const evaluate = async body => {
    const result = await send('Runtime.evaluate', { expression: `(async()=>{${body}})()`, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  async function waitFor(expression) {
    for (let tries = 0; tries < 100 && !await evaluate(`return !!(${expression})`); tries++) await new Promise(resolve => setTimeout(resolve, 15));
    assert.equal(await evaluate(`return !!(${expression})`), true);
  }
  async function press(key, virtualKeyCode) {
    for (const type of ['keyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: virtualKeyCode });
    }
  }
  await send('Page.navigate', { url: host.url });
  await waitFor('window.ready');
  await evaluate(`
    window.find = selector => document.querySelector(selector);
    window.click = selector => find(selector).click();
    window.set = (selector, value) => { const input = find(selector); input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); };
    click('[data-action=field-add]');
  `);
  await waitFor("find('[data-field-type-toggle]')");
  await evaluate("click('[data-field-type-toggle]')");
  assert.equal(await evaluate("return !!find('[data-choose-type=cascade]')"), true);
  await evaluate(`click('[data-choose-type=cascade]');
    set('[data-panel-form] [name=title]', '小组');
    window.cascadeSettings = () => JSON.parse(find('[name=cascadeSettings]').value);
    window.cascadeBefore = cascadeSettings();
    click('[data-cascade-config-preview]');
  `);
  await waitFor('find("[data-cascade-config-dialog][open]")');
  assert.equal(await evaluate('return cascadeBefore.showFullPath'), true);
  assert.deepEqual(await evaluate(`return [...document.querySelectorAll('[data-cascade-level-title]')].map(input => input.value)`), ['一级选项', '二级选项', '三级选项']);
  await evaluate(`
    click('[data-cascade-level="0"] [data-cascade-add]');
    set('[data-cascade-level="0"] [data-cascade-option-label]', '将取消');
    click('[data-cascade-config-cancel]');
  `);
  assert.equal(await evaluate('return document.activeElement === find("[data-cascade-config-preview]")'), true);
  assert.deepEqual(await evaluate('return cascadeSettings()'), await evaluate('return cascadeBefore'));
  await evaluate(`
    click('[data-cascade-config-open]');
    set('[data-cascade-level-count]', '2');
    click('[data-cascade-level="0"] [data-cascade-add]');
    set('[data-cascade-level="0"] [data-cascade-option-label]', '研发');
    click('[data-cascade-level="1"] [data-cascade-batch-open]');
    set('[data-cascade-level="1"] [data-cascade-batch-input]', '前端\\n后端');
    click('[data-cascade-config-confirm]');
  `);
  assert.equal(await evaluate('return find("[data-cascade-config-dialog]").open'), true);
  assert.match(await evaluate('return find("[data-cascade-config-error]").textContent'), /先应用或取消/);
  assert.deepEqual(await evaluate('return cascadeSettings()'), await evaluate('return cascadeBefore'));
  await evaluate(`
    click('[data-cascade-level="1"] [data-cascade-batch-apply]');
    click('[data-cascade-config-confirm]');
  `);
  assert.equal(await evaluate('return find("[data-cascade-config-preview]").textContent.trim()'), '研发');
  assert.equal(await evaluate('return editor.getDocument().tables[0].fields.some(field => field.type === "cascade")'), false);
  await evaluate(`
    click('[data-cascade-config-preview]');
    set('[data-cascade-level="0"] [data-cascade-option-label]', 'Esc 丢弃');
  `);
  await press('Escape', 27);
  await waitFor('!find("[data-cascade-config-dialog][open]")');
  assert.equal(await evaluate('return cascadeSettings().options[0].label'), '研发');
  await evaluate(`
    click('[data-cascade-config-open]');
    set('[data-cascade-level="0"] [data-cascade-option-label]', '撤销权限丢弃');
    editor.setEditable(false);
  `);
  await waitFor('!find("[data-cascade-config-dialog][open]")');
  assert.equal(await evaluate('return find("[data-cascade-config-open]").disabled'), true);
  assert.equal(await evaluate('return cascadeSettings().options[0].label'), '研发');
  await evaluate("editor.setEditable(true); click('[data-cascade-full-path]')");
  assert.equal(await evaluate('return cascadeSettings().showFullPath'), false);
  await evaluate(`
    click('[data-cascade-full-path]');
    find('[data-panel-form]').requestSubmit();
  `);
  await waitFor("find('[data-record-row=a] [data-cascade-open]')");
  await evaluate("click('[data-record-row=a] [data-cascade-open]')");
  await press('ArrowRight', 39);
  assert.deepEqual(await evaluate("return [...document.querySelectorAll('[data-cascade-menu-level=\"1\"] [data-cascade-pick]')].map(button => button.textContent.trim())"), ['前端', '后端']);
  assert.equal(await evaluate("return find('[data-record-row=a] [data-cascade-value]').value"), '');
  await press('ArrowDown', 40);
  await press('Enter', 13);
  assert.equal(await evaluate("return find('[data-record-row=a] [data-cascade-display]').textContent"), '研发/后端');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate(`const table = persisted.at(-1).tables[0], field = table.fields.find(item=>item.type==='cascade');
    const parent = field.cascadeSettings.options[0];
    return [field.cascadeSettings.showFullPath, table.records[0].values[field.id].path.join('/'), [parent.id,parent.children[1].id].join('/')];`),
    await evaluate(`const field = persisted.at(-1).tables[0].fields.find(item=>item.type==='cascade');
      const parent = field.cascadeSettings.options[0], ids = [parent.id,parent.children[1].id].join('/');
      return [true, ids, ids];`));
  await evaluate(`window.cascadeField = editor.getDocument().tables[0].fields.find(item=>item.type==='cascade').id;
    click('[data-action=field-edit][data-field-id='+cascadeField+']');`);
  await waitFor("find('[data-cascade-settings]:not([hidden])')");
  await evaluate(`window.usedCascadeOption = cascadeSettings().options[0].children[1].id;
    click('[data-cascade-config-open]');
    click('[data-cascade-choose]');
    set('[data-cascade-level-count]', '1'); set('[data-cascade-level-count]', '2');
    document.querySelectorAll('[data-cascade-level="1"] [data-cascade-delete]')[1].click();
    click('[data-cascade-config-confirm]');
    click('[data-cascade-config-open]');
    click('[data-cascade-choose]');
    click('[data-cascade-level="1"] [data-cascade-add]');
    set('[data-cascade-level="1"] li:last-child [data-cascade-option-label]', '临时新选项');
    click('[data-cascade-config-confirm]');`);
  assert.notEqual(await evaluate('return cascadeSettings().options[0].children[1].id'), await evaluate('return usedCascadeOption'));
  await evaluate("find('[data-panel-form]').requestSubmit()");
  await waitFor("find('[data-panel-error]').textContent");
  assert.match(await evaluate("return find('[data-panel-error]').textContent"), /1 条记录.*重新选择/);
  await evaluate("click('[data-action=panel-cancel]')");

  await evaluate("click('[data-record-row=a] [data-action=record-menu]'); click('[data-panel-form] [data-action=record-detail]')");
  await waitFor("find('.sd-record-detail [data-cascade-open]')");
  await evaluate(`click('.sd-record-detail [data-cascade-open]');
    click('[data-cascade-menu-level="1"] [data-cascade-pick]');
    click('[data-action=detail-apply]');`);
  await waitFor("find('.sd-record-detail [data-cascade-display]').textContent === '研发/前端'");
  await evaluate("click('[data-action=detail-close]'); click('[data-select-view=form]')");
  await waitFor("find('[data-record-form] [data-cascade-open]')");
  await evaluate(`click('[data-record-form] [data-cascade-open]'); click('[data-cascade-pick]'); editor.setEditable(false);`);
  assert.equal(await evaluate("return !!find('.sd-cascade-picker')"), false);
  await evaluate(`editor.setEditable(true); set('[data-form-field=title]', '表单小组');
    click('[data-record-form] [data-cascade-open]'); click('[data-cascade-pick]'); click('[data-cascade-menu-level="1"] [data-cascade-pick]');
    find('[data-record-form]').requestSubmit();`);
  await waitFor("editor.getDocument().tables[0].records.some(record => record.values.title === '表单小组')");
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate("click('[data-select-view=grid]')");
  await waitFor("find('[data-record-row=a]')");
  await evaluate(`window.cascadeDownloads = [];
    const createURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = blob => { cascadeDownloads.push(blob); return createURL(blob); };
    click('[data-action=export]'); click('[data-action=export-csv]');`);
  const csv = await evaluate("return await cascadeDownloads.at(-1).text()");
  assert.match(csv, /"研发\/前端"/);
  assert.doesNotMatch(csv, /\[object Object\]/);
  await evaluate('showReader()');
  assert.equal(await evaluate("return find('#reader [data-record-row=a] [data-cascade-display]')?.textContent"), '研发/前端');
  assert.equal(await evaluate("return !!find('#reader [data-cascade-open]')"), false);
});
