import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { chooseButtonAction, hostSmartDocument } from './helpers/smart-document-fixture.js';
const executable = process.env.WENSHU_TEST_BROWSER_PATH;
async function setup(t) {
  const host = await hostSmartDocument(); let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable }); cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params = {}) => cdp.send(method, params, sessionId);
  const evaluate = async expression => { const r = await send('Runtime.evaluate', { expression: `(async()=>(${expression}))()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails)); return r.result.value; };
  await send('Page.enable'); await send('Runtime.enable'); await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 950, deviceScaleFactor: 1, mobile: false }); await send('Page.navigate', { url: host.url });
  for (let i = 0; i < 70; i++) { if (await evaluate('window.ready')) break; await new Promise(r => setTimeout(r, 50)); }
  assert.equal(await evaluate('window.ready'), true, 'independent editor loads');
  const shot = async name => { if (!process.env.WENSHU_SMART_SCREENSHOT_DIR) return; await mkdir(process.env.WENSHU_SMART_SCREENSHOT_DIR, { recursive: true }); const r = await send('Page.captureScreenshot', { format: 'png' }); await writeFile(path.join(process.env.WENSHU_SMART_SCREENSHOT_DIR, `${name}.png`), Buffer.from(r.data, 'base64')); };
  return { evaluate, send, shot };
}

test('saving form details does not reapprove a changed output source without explicit selection', { skip:!executable, timeout:60000 }, async t => {
  const { evaluate } = await setup(t);
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'match', type:'recordLink', title:'关联货位', recordLinkSettings:{
      tableId:'stock', multiple:true, mode:'automatic', rules:[{ currentFieldId:'title', targetFieldId:'stock_code' }],
    } });
    sample.tables.push({ id:'stock', title:'本机草稿来源', fields:[
      { id:'stock_title', type:'text', title:'本机草稿字段' }, { id:'stock_code', type:'text', title:'编码' },
    ], records:[], views:[{ id:'stock_grid', type:'grid', title:'库存' }] });
    window.formRequests = [];
    window.formStatus = { active:true, canManage:true, shareId:'sf_test', shareUrl:'/smart-form.html#p_test/sf_test',
      audience:'anyone', title:'旧标题', questionIds:['title'], outputFieldIds:['match'], outputsRequireApproval:true,
      outputsConfigRevision:'a'.repeat(64),
      outputOptions:[{ id:'match', title:'关联货位', type:'recordLink', sourceTableTitle:'已保存的来源', sourceFieldTitle:'已保存的货位', inputIds:['title'] }],
    };
    await reopen(true, { formPublication:async (_target, request) => {
      if (request.action === 'publish') {
        formRequests.push(request);
        formStatus.title = request.title;
        if ('outputFieldIds' in request) {
          formStatus.outputFieldIds = request.outputFieldIds;
          formStatus.outputsRequireApproval = false;
        }
      }
      return structuredClone(formStatus);
    } });
    document.querySelector('[data-action=view-menu][data-view-id=form]').click();
    document.querySelector('[data-action=form-share]').click();
  })()`);
  const panel = `document.querySelector('[data-smart-form-share]')`;
  const selection = `document.querySelector('[name=formShareOutput][value=match]')`;
  for (let tries = 0; tries < 60 && !await evaluate(`Boolean(${selection})`); tries++) await new Promise(resolve => setTimeout(resolve, 20));
  const wasSelected = await evaluate(`${selection}.checked`);
  const markup = await evaluate(`${panel}.textContent`);
  await evaluate(`(() => { const dialog = ${panel}.closest('form'); dialog.elements.formShareTitle.value = '新标题'; dialog.requestSubmit(dialog.querySelector('footer .sd-primary')); })()`);
  assert.equal(await evaluate(`Object.hasOwn(formRequests[0], 'outputFieldIds')`), false);
  assert.equal(wasSelected, false);
  assert.match(markup, /来源.*已变.*重新勾选/su);
  assert.match(markup, /已保存的来源.*已保存的货位/su);
  assert.doesNotMatch(markup, /本机草稿/u);

  await evaluate(`(() => { ${selection}.click(); const dialog = ${panel}.closest('form'); dialog.requestSubmit(dialog.querySelector('footer .sd-primary')); })()`);
  assert.deepEqual(await evaluate(`formRequests[1].outputFieldIds`), ['match']);
  assert.equal(await evaluate(`formRequests[1].expectedOutputsConfigRevision`), 'a'.repeat(64));
  assert.equal(await evaluate(`${selection}.checked`), true);
  await evaluate(`(() => { const dialog = ${panel}.closest('form'); const scope = dialog.elements.formShareAudience; scope.value = 'project'; scope.dispatchEvent(new Event('change', { bubbles:true })); })()`);
  assert.equal(await evaluate(`${selection}.checked`), false);
});

test('AirScript button saves a selected field argument, requires a clean saved table, and runs once', { skip:!executable, timeout:60000 }, async t => {
  const { evaluate } = await setup(t);
  await evaluate(`(async () => {
    const calls = window.airScriptCalls = [];
    sample.tables[0].fields.push({ id:'script_button', type:'button', title:'脚本按钮' });
    await reopen(true, { wpsButtonScripts: {
      async load() { return { scripts:[{ id:'sync',label:'同步合成订单',fieldArgs:['amount'] }] }; },
      async run(request) { calls.push(request); return { executed:true }; },
    } });
    document.querySelector('[data-action=field-edit][data-field-id=script_button]').click();
  })()`);
  await evaluate(`(${chooseButtonAction})('runAirScript')`);
  const alias = `document.querySelector('[name=buttonAirScript]')`;
  for (let index = 0; index < 25; index++) {
    if (await evaluate(`${alias}.options.length > 1`)) break;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal(await evaluate(`${alias}.options[1].text`), '同步合成订单');
  const argument = `document.querySelector('[data-air-script-argument=amount]')`;
  await evaluate(`(() => {
    ${alias}.value = 'sync';
    ${alias}.dispatchEvent(new Event('change', { bubbles:true }));
    ${argument}.value = 'amount';
    ${argument}.dispatchEvent(new Event('change', { bubbles:true }));
    document.querySelector('[data-panel-form]').requestSubmit();
  })()`);
  const clickScript = `document.querySelector('[data-smart-button][data-record-id=a][data-button-field-id=script_button]').click()`;
  await evaluate(clickScript);
  assert.equal(await evaluate('airScriptCalls.length'), 0);
  assert.match(await evaluate(`document.querySelector('[data-smart-status]').textContent`), /保存或取消/u);
  assert.equal(await evaluate('editor.save()'), true);
  await evaluate(clickScript);
  assert.equal(await evaluate('airScriptCalls.length'), 1);
  assert.deepEqual(await evaluate('airScriptCalls[0].expectedAction'), { type:'runAirScript', scriptId:'sync', arguments:[{ name:'amount', fieldId:'amount' }] });
  assert.match(await evaluate(`document.querySelector('[data-smart-status]').textContent`), /AirScript 已执行/u);
  await evaluate(`document.querySelector('[data-action=field-edit][data-field-id=script_button]').click()`);
  for (let index = 0; index < 25; index++) {
    if (await evaluate(`Boolean(${argument})`)) break;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal(await evaluate(`${argument}.value`), 'amount');
});

test('a single button action can be replaced with a registered AirScript and back', { skip:!executable, timeout:60000 }, async t => {
  const { evaluate } = await setup(t);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const field = '[data-action=field-edit][data-field-id=workflow]';
  const activeScript = '[data-button-flow-pane=action]:not([hidden]) [name=buttonAirScript]';
  const choose = type => `[role=menu][aria-label=更换动作] [data-menu-choice=${type}]`;
  const draft = () => evaluate(`JSON.parse(${find('[name=buttonFlowDraft]')}.value).action`);
  const configured = () => evaluate(`editor.getDocument().tables[0].fields.find(field => field.id === 'workflow').buttonSettings.action`);
  await evaluate(`(async () => {
    window.airScriptCalls = [];
    window.wpsScriptOptions = { wpsButtonScripts:{
      async load() { return { scripts:[{ id:'sync', label:'同步合成记录' }] }; },
      async run(request) { airScriptCalls.push(request); return { executed:true }; },
    } };
    const buttonSettings = { label:'运行', color:'blue', successMessage:'', action:{ type:'updateRecord', fieldId:'amount', value:23 } };
    sample.tables[0].fields.push(
      { id:'workflow', type:'button', title:'脚本按钮', buttonSettings },
      { id:'conditioned', type:'button', title:'带条件的按钮', buttonSettings:{ ...buttonSettings,
        conditions:[{ fieldId:'amount', operator:'eq', value:8 }] } },
    );
    await reopen(true, wpsScriptOptions);
  })()`);
  await click(field);
  await click('[data-button-flow-open]');
  await click('[data-button-flow-replace-step]');
  assert.equal(await evaluate(`Boolean(${find(choose('runAirScript'))})`), true);
  await click(choose('runAirScript'));
  await click('[data-button-flow-cancel]');
  const original = { type:'updateRecord', fieldId:'amount', value:23 };
  assert.deepEqual(await draft(), original);

  await click('[data-button-flow-open]');
  await click('[data-button-flow-replace-step]');
  await click(choose('runAirScript'));
  for (let index = 0; index < 25; index++) {
    if (await evaluate(`${find(activeScript)}?.options.length > 1`)) break;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal(await evaluate(`${find(activeScript)}.options[1]?.text`), '同步合成记录');
  await evaluate(`(() => { const input = ${find(activeScript)}; input.value = 'sync'; input.dispatchEvent(new Event('change', { bubbles:true })); })()`);
  await click('[data-button-flow-enable]');
  const script = { type:'runAirScript', scriptId:'sync' };
  assert.deepEqual(await draft(), script);
  await evaluate(`${find('[data-panel-form]')}.requestSubmit()`);
  assert.deepEqual(await configured(), script);
  assert.equal(await evaluate('editor.save()'), true);
  await click('[data-smart-button][data-record-id=a][data-button-field-id=workflow]');
  assert.deepEqual(await evaluate('airScriptCalls.map(call => call.expectedAction)'), [script]);

  await evaluate('reopen(true, wpsScriptOptions)');
  await click(field);
  await click('[data-air-script-flow]');
  await click('[data-button-flow-replace-step]');
  await click(choose('showGlobalPrompt'));
  await evaluate(`(() => { const input = ${find('[name=buttonPromptText]')}; input.value = '替换后的合成提示'; input.dispatchEvent(new Event('input', { bubbles:true })); })()`);
  await click('[data-button-flow-enable]');
  const prompt = { type:'showGlobalPrompt', text:'替换后的合成提示' };
  assert.deepEqual(await draft(), prompt);
  await evaluate(`${find('[data-panel-form]')}.requestSubmit()`);
  assert.equal(await evaluate('editor.save()'), true);
  assert.deepEqual(await configured(), prompt);

  await click('[data-action=field-edit][data-field-id=conditioned]');
  await click('[data-button-flow-open]');
  await click('[data-button-flow-replace-step]');
  assert.equal(await evaluate(`${find(choose('runAirScript'))}.getAttribute('aria-disabled')`), 'true');
  await click(choose('runAirScript'));
  assert.equal(await evaluate(`Boolean(${find('[data-step-type=updateRecord]')})`), true);
  assert.equal(await evaluate(`${find('[data-button-flow-pane=trigger] [data-automation-condition-list]')}.childElementCount`), 1);
});

test('AirScript flow saves ordered steps and displays partial execution without sending another request', { skip:!executable, timeout:60000 }, async t => {
  const { evaluate } = await setup(t);
  await evaluate(`(async () => {
    window.airScriptCalls = [];
    sample.tables[0].fields.push({ id:'script_button', type:'button', title:'脚本按钮', buttonSettings:{ label:'运行', color:'blue',
      successMessage:'流程成功', action:{ type:'runAirScript', scriptId:'first' } } });
    window.wpsScriptOptions = { wpsButtonScripts:{
      async load() { return { scripts:[{ id:'first',label:'同步订单',shareResult:true }, { id:'second',label:'登记日志',resultArgs:['payload'] }] }; },
      async run(request) {
        airScriptCalls.push(request);
        return { executed:false, completed:1, total:2, reason:'AIR_SCRIPT_FAILED' };
      },
    } };
    await reopen(true, wpsScriptOptions);
    document.querySelector('[data-action=field-edit][data-field-id=script_button]').click();
  })()`);
  await evaluate(`document.querySelector('[data-air-script-flow]').click()`);
  await evaluate(`(() => {
    document.querySelector('[data-button-flow-add-step]').click();
    document.querySelector('[data-menu-choice=runAirScript]').click();
  })()`);
  const chooser = `document.querySelector('[data-button-flow-pane=action]:not([hidden]) [name=buttonAirScript]')`;
  for (let index = 0; index < 25; index++) {
    if (await evaluate(`${chooser}?.options.length > 1`)) break;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  await evaluate(`(() => {
    ${chooser}.value = 'second';
    ${chooser}.dispatchEvent(new Event('change', { bubbles:true }));
  })()`);
  const selectBinding = `document.querySelector('[data-button-flow-pane=action]:not([hidden]) [data-air-script-argument=payload]')`;
  assert.deepEqual(await evaluate(`Array.from(${selectBinding}?.options ?? [], option => option.textContent)`), ['不传递', '第2步 · 同步订单']);
  await evaluate(`(() => {
    ${selectBinding}.selectedIndex = 1;
    ${selectBinding}.dispatchEvent(new Event('change', { bubbles:true }));
    document.querySelectorAll('[data-button-flow-step-menu]')[1].click();
    document.querySelector('[data-menu-choice=up]').click();
    document.querySelector('[data-button-flow-enable]').click();
  })()`);
  assert.match(await evaluate(`document.querySelector('[data-button-flow-pane=action]:not([hidden]) [data-button-flow-error]').textContent`), /较早步骤/u);
  await evaluate(`(() => {
    document.querySelectorAll('[data-button-flow-step-menu]')[0].click();
    document.querySelector('[data-menu-choice=down]').click();
    document.querySelector('[data-button-flow-enable]').click();
    document.querySelector('[data-panel-form]').requestSubmit();
  })()`);
  assert.equal(await evaluate('editor.save()'), true);
  await evaluate(`document.querySelector('[data-smart-button][data-record-id=a][data-button-field-id=script_button]').click()`);
  assert.deepEqual(await evaluate('airScriptCalls.map(call => call.expectedAction.steps)'), [[
    { type:'runAirScript', scriptId:'first' }, { type:'runAirScript', scriptId:'second', arguments:[{ name:'payload',sourceStep:2 }] },
  ]]);
  const status = await evaluate(`document.querySelector('[data-smart-status]').textContent`);
  assert.match(status, /已完成 1\/2 个脚本，第 3 步停止/u);
  assert.doesNotMatch(status, /流程成功/u);
  await evaluate(`(async () => {
    await reopen(true, wpsScriptOptions);
    document.querySelector('[data-action=field-edit][data-field-id=script_button]').click();
  })()`);
  for (let index = 0; index < 25; index++) {
    if (await evaluate(`!!document.querySelector('[data-button-flow-open]:not([hidden])')`)) break;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  await evaluate(`(() => {
    document.querySelector('[data-button-flow-open]').click();
    document.querySelectorAll('[data-button-flow-step=action]')[1].click();
  })()`);
  for (let index = 0; index < 25; index++) {
    if (await evaluate(`!!${selectBinding}`)) break;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal(await evaluate(`${selectBinding}.selectedOptions[0].textContent`), '第2步 · 同步订单');
  await evaluate(`(() => {
    document.querySelectorAll('[data-button-flow-step-menu]')[0].click();
    document.querySelector('[data-menu-choice=delete]').click();
    document.querySelector('[data-button-flow-enable]').click();
  })()`);
  assert.match(await evaluate(`document.querySelector('[data-button-flow-pane=action]:not([hidden]) [data-button-flow-error]').textContent`), /较早步骤/u);
});

test('Chrome field center opens date conversion settings and persists a read-only output', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send, shot } = await setup(t);
  for (const selector of ['[data-action=field-add]', '[data-field-center-toggle]', '[data-field-center-category="实用工具"]', '[data-field-center-type="dateConvert"]']) {
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  }
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 820, deviceScaleFactor: 1, mobile: false });
  assert.deepEqual(await evaluate(`(() => {
    const settings = document.querySelector('[data-smart-transform-settings="dateConvert"]');
    return [settings.hidden, settings.disabled, settings.querySelector('[name=dateConvertMode]').value,
      Array.from(settings.querySelector('[name=dateConvertSource]').options).map(option => option.value)];
  })()`), [false, false, 'weekday', ['', 'start', 'end']]);
  await shot('smart-date-convert-settings-narrow');
  await evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    form.elements.title.value = '日期月份';
    form.elements.dateConvertSource.value = 'start';
    form.elements.dateConvertMode.value = 'month';
    form.requestSubmit();
  })()`);
  assert.deepEqual(await evaluate(`(() => {
    const field = editor.getDocument().tables[0].fields.find(item => item.type === 'dateConvert');
    const row = document.querySelector('[data-record-row=a]');
    return [field?.transformSettings, row.textContent.includes('11 月'), !!row.querySelector('[data-cell-field="' + field?.id + '"]')];
  })()`), [{ sourceFieldId: 'start', mode: 'month' }, true, false]);
});

test('utility transform settings stage their sources, preserve literal spaces, and reopen read-only results', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send, shot } = await setup(t);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const form = '[data-panel-form]';
  const visible = type => `[data-smart-transform-settings="${type}"]`;
  const fields = () => evaluate('editor.getDocument().tables[0].fields');
  const input = (name, value) => evaluate(`(() => {
    const input = ${find(form)}.elements[${JSON.stringify(name)}];
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  async function open(type, category) {
    await click('[data-action=field-add]');
    await click('[data-field-center-toggle]');
    await click(`[data-field-center-category="${category}"]`);
    assert.ok(await evaluate(`${find(`[data-field-center-type="${type}"]`)}?.getClientRects().length`));
    await click(`[data-field-center-type="${type}"]`);
  }
  const showSource = type => click(`${visible(type)} [data-transform-source-trigger]`);
  const chooseSource = id => click(`[data-transform-source-option="${id}"]`);
  const submit = () => click(`${form} footer button[type=submit]`);
  const exportDraft = () => evaluate(`(async () => {
    const create = URL.createObjectURL;
    let draft;
    URL.createObjectURL = blob => { draft = blob; return create.call(URL, blob); };
    try {
      ${find(`${form} [data-action=export-json]`)}.click();
      return JSON.parse(await draft.text());
    } finally { URL.createObjectURL = create; }
  })()`);

  await evaluate(`(async () => {
    const { smartDateTimeInShanghai } = await import('/core/smart-document-temporal.js');
    const row = sample.tables[0].records[0];
    row.values.title = '甲 乙 甲';
    row.values.start = smartDateTimeInShanghai(Date.now() + 3 * 86400000).slice(0, 10);
    await reopen();
  })()`);
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 690, deviceScaleFactor: 1, mobile: false });
  const initial = (await fields()).length;
  await open('textReplace', '实用工具');
  assert.equal(await evaluate(`${find(`${form} footer button[type=submit]`)}.disabled`), true);
  await showSource('textReplace');
  assert.deepEqual(await evaluate(`(() => {
    const popup = ${find(`${visible('textReplace')} [data-transform-source-popup]`)};
    const rect = popup.getBoundingClientRect();
    return [[...popup.querySelectorAll('[data-transform-source-option]')].map(option => option.dataset.transformSourceOption), !!popup.querySelector('input[type=search]'), rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth];
  })()`), [['title', 'status', 'amount', 'start', 'end'], true, true]);
  await click(`${visible('textReplace')} [data-transform-source-create]`);
  await input('textReplaceSearchText', ' ');
  const draftSource = await evaluate(`${find(form)}.elements.textReplaceSource.value`);
  const exported = await exportDraft();
  assert.deepEqual(exported.drafts.panel.draftFields.map(({ id, type }) => [id, type]), [[draftSource, 'text']]);
  assert.equal(exported.drafts.panel.inputs.find(item => item.name === 'textReplaceSearchText').value, ' ');
  await click(`${form} [data-action=panel-cancel]`);
  assert.equal((await fields()).length, initial);
  assert.equal(await evaluate('editor.isDirty()'), false);

  await open('textReplace', '实用工具');
  await showSource('textReplace');
  await evaluate(`(() => {
    const search = ${find(`${visible('textReplace')} [data-transform-source-search]`)};
    search.value = '任务';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.deepEqual(await evaluate(`[...${find(`${visible('textReplace')} [data-transform-source-popup]`)}.querySelectorAll('[data-transform-source-option]')].map(item => item.dataset.transformSourceOption)`), ['title']);
  await chooseSource('title');
  await input('title', '去除空格');
  assert.equal(await evaluate(`${find(`${form} footer button[type=submit]`)}.disabled`), true);
  await input('textReplaceSearchText', ' ');
  await shot('smart-text-replace-settings-narrow');
  await submit();
  const replacement = (await fields()).find(field => field.type === 'textReplace');
  assert.equal(replacement.transformSettings.searchText, ' ');
  assert.equal(replacement.transformSettings.sourceFieldId, 'title');
  assert.equal(replacement.transformSettings.replacementText ?? '', '');

  await open('countdown', '项目管理');
  await showSource('countdown');
  assert.deepEqual(await evaluate(`(() => {
    const popup = ${find(`${visible('countdown')} [data-transform-source-popup]`)};
    const rect = popup.getBoundingClientRect();
    return [[...popup.querySelectorAll('[data-transform-source-option]')].map(item => item.dataset.transformSourceOption), !!popup.querySelector('input[type=search]'),
      rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth, document.activeElement.dataset.transformSourceOption];
  })()`), [['start', 'end'], false, true, 'start']);
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))`);
  assert.equal(await evaluate('document.activeElement.dataset.transformSourceOption'), 'end');
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  assert.equal(await evaluate(`document.activeElement === ${find(`${visible('countdown')} [data-transform-source-trigger]`)}`), true);
  await showSource('countdown');
  await click(`${visible('countdown')} [data-transform-source-create]`);
  await input('title', '里程碑倒计时');
  const newDate = await evaluate(`${find(form)}.elements.countdownSource.value`);
  assert.equal((await fields()).length, initial + 1);
  const countdownDraft = await exportDraft();
  assert.deepEqual(countdownDraft.drafts.panel.draftFields.map(({ id, type }) => [id, type]), [[newDate, 'date']]);
  await submit();
  const countdown = (await fields()).find(field => field.type === 'countdown');
  assert.deepEqual(countdown.transformSettings, { sourceFieldId: newDate });
  assert.equal((await fields()).find(field => field.id === newDate)?.type, 'date');
  await click('[data-action=undo]');
  assert.equal((await fields()).length, initial + 1);
  await click('[data-action=redo]');
  assert.equal((await fields()).length, initial + 3);
  await click(`th[data-field-id="${countdown.id}"] [data-action=field-edit]`);
  await showSource('countdown');
  await chooseSource('start');
  await shot('smart-countdown-settings-narrow');
  await submit();
  assert.equal(await evaluate('editor.save()'), true);
  await evaluate('reopen()');
  const result = field => evaluate(`(() => {
    const row = ${find('[data-record-row=a]')};
    const column = ${find(`th[scope=col][data-field-id="${field.id}"]`)};
    return [row.cells[column.cellIndex].textContent.trim(), !!row.querySelector('[data-cell-field="${field.id}"]')];
  })()`);
  assert.deepEqual(await result(replacement), ['甲乙甲', false]);
  assert.equal(await evaluate('editor.getDocument().tables[0].records[0].values.title'), '甲 乙 甲');
  const [countdownValue, countdownEditable] = await result(countdown);
  assert.equal(countdownValue, '3 天后');
  assert.equal(countdownEditable, false);
  await click(`th[data-field-id="${countdown.id}"] [data-action=field-edit]`);
  assert.equal(await evaluate(`${find(form)}.elements.countdownSource.value`), 'start');
});

test('week, Chinese-number and field-count utilities expose observed options and persist read-only settings', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send, shot } = await setup(t);
  const query = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${query(selector)}.click()`);
  const form = '[data-panel-form]';
  const panel = type => `[data-smart-transform-settings="${type}"]`;
  const fieldList = () => evaluate('editor.getDocument().tables[0].fields');
  const title = value => evaluate(`(() => {
    const field = ${query(form)}.elements.title;
    field.value = ${JSON.stringify(value)};
    field.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const openSource = type => click(`${panel(type)} [data-transform-source-trigger]`);
  const chooseSource = id => click(`[data-transform-source-option="${id}"]`);
  const save = () => click(`${form} footer button[type=submit]`);
  async function open(type) {
    await click('[data-action=field-add]');
    await click('[data-field-center-toggle]');
    await click('[data-field-center-category="实用工具"]');
    const selector = `[data-field-center-type="${type}"]`;
    assert.ok(await evaluate(`${query(selector)}?.getClientRects().length`));
    await click(selector);
  }
  const modeOptions = type => evaluate(`(() => {
    const popup = ${query(`${panel(type)} [data-transform-mode-popup]`)};
    const bounds = popup.getBoundingClientRect();
    return [[...popup.querySelectorAll('[role=option]')].map(option => [option.dataset.transformModeOption,
      option.querySelector('[data-transform-mode-label]').textContent, option.querySelector('[data-transform-mode-example]').textContent,
      option.getAttribute('aria-selected')]), bounds.width > 0 && bounds.left >= 0 && bounds.right <= innerWidth];
  })()`);
  const expectSources = async (type, ids) => {
    await openSource(type);
    assert.deepEqual(await evaluate(`(() => {
      const popup = ${query(`${panel(type)} [data-transform-source-popup]`)};
      return [[...popup.querySelectorAll('[data-transform-source-option]')].map(option => option.dataset.transformSourceOption),
        !!popup.querySelector('input[type=search]'), popup.querySelector('[data-transform-source-create]').textContent];
    })()`), [ids, false, '快速创建空白字段']);
  };
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id: 'tags', title: '标签', type: 'multiSelect', options: ['设计', '验收'] });
    table.records[0].values.amount = 100;
    table.records[0].values.tags = ['设计', '验收'];
    table.records[0].values.start = '2026-11-07';
    table.records[1].values.start = '2026-11-08';
    await reopen();
  })()`);
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 690, deviceScaleFactor: 1, mobile: false });
  const initial = (await fieldList()).length;

  await open('yearWeek');
  assert.equal(await evaluate(`${query(`${form} footer button[type=submit]`)}.disabled`), true);
  await expectSources('yearWeek', ['start', 'end']);
  await chooseSource('start');
  await click(`${panel('yearWeek')} [data-transform-mode-trigger]`);
  assert.deepEqual(await modeOptions('yearWeek'), [[
    ['week', '第几周', '第24周', 'true'], ['range', '第几周和日期', '24周 06.02-06.08', 'false'], ['yearWeek', '年和第几周', '2025年第24周', 'false'],
  ], true]);
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))`);
  assert.equal(await evaluate('document.activeElement.dataset.transformModeOption'), 'range');
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  assert.equal(await evaluate(`document.activeElement === ${query(`${panel('yearWeek')} [data-transform-mode-trigger]`)}`), true);
  await click(`${panel('yearWeek')} [data-transform-mode-trigger]`);
  await shot('smart-year-week-settings-narrow');
  await click('[data-transform-mode-option=range]');
  await title('年度周范围');
  await save();

  await open('monthWeek');
  await expectSources('monthWeek', ['start', 'end']);
  await click(`${panel('monthWeek')} [data-transform-source-create]`);
  assert.equal((await fieldList()).length, initial + 1);
  await click(`${form} [data-action=panel-cancel]`);
  assert.equal((await fieldList()).length, initial + 1);
  await open('monthWeek');
  assert.deepEqual(await evaluate(`(() => {
    const panel = ${query(panel('monthWeek'))};
    return [...panel.querySelectorAll('input[name=monthWeekMode]')].map(radio => {
      const label = radio.closest('label'), diagram = label.querySelector('[data-month-week-diagram]');
      return [radio.value, radio.checked, label.querySelector('[data-transform-mode-label]').textContent, diagram.childElementCount,
        [...diagram.querySelectorAll('[data-month-week-highlight]')].map(day => Number(day.textContent)), !!label.querySelector('img')];
    });
  })()`), [['firstDay', true, '1号所在周', 42, [1, 2, 3, 4], false], ['naturalWeek', false, '当月第一个自然周', 42, [5, 6, 7, 8, 9, 10, 11], false]]);
  await openSource('monthWeek');
  await click(`${panel('monthWeek')} [data-transform-source-create]`);
  const stagedDate = await evaluate(`${query(form)}.elements.monthWeekSource.value`);
  await click('input[name=monthWeekMode][value=naturalWeek]');
  await shot('smart-month-week-settings-narrow');
  await title('自然月周');
  await save();
  const monthField = (await fieldList()).find(field => field.type === 'monthWeek');
  assert.deepEqual(monthField.transformSettings, { sourceFieldId: stagedDate, mode: 'naturalWeek' });
  assert.equal((await fieldList()).find(field => field.id === stagedDate)?.type, 'date');
  await click('[data-action=undo]');
  assert.equal((await fieldList()).length, initial + 1);
  await click('[data-action=redo]');
  assert.equal((await fieldList()).length, initial + 3);
  await click(`th[data-field-id="${monthField.id}"] [data-action=field-edit]`);
  await openSource('monthWeek');
  await chooseSource('end');
  await save();

  await open('numberChinese');
  await expectSources('numberChinese', ['amount']);
  await chooseSource('amount');
  await click(`${panel('numberChinese')} [data-transform-mode-trigger]`);
  assert.deepEqual(await modeOptions('numberChinese'), [[
    ['upper', '大写汉字', '壹佰', 'true'], ['lower', '小写汉字', '一百', 'false'], ['money', '大写汉字金额', '壹佰圓整', 'false'],
  ], true]);
  await shot('smart-number-chinese-settings-narrow');
  await click('[data-transform-mode-option=money]');
  await title('金额汉字');
  await save();

  await open('fieldCount');
  await expectSources('fieldCount', ['tags']);
  await click(`${panel('fieldCount')} [data-transform-source-create]`);
  const staged = await evaluate(`${query(form)}.elements.fieldCountSource.value`);
  assert.ok(staged);
  await expectSources('fieldCount', ['tags', staged]);
  await chooseSource('tags');
  await title('标签数');
  await save();
  assert.equal(await evaluate('editor.save()'), true);
  await evaluate('reopen()');
  const types = ['yearWeek', 'monthWeek', 'numberChinese', 'fieldCount'];
  const saved = (await fieldList()).filter(field => types.includes(field.type));
  assert.deepEqual(saved.map(field => field.transformSettings), [
    { sourceFieldId: 'start', mode: 'range' }, { sourceFieldId: 'end', mode: 'naturalWeek' }, { sourceFieldId: 'amount', mode: 'money' }, { sourceFieldId: 'tags' },
  ]);
  assert.equal((await fieldList()).some(field => field.id === staged), false);
  assert.equal((await fieldList()).find(field => field.id === stagedDate)?.type, 'date');
  const renderedCell = (field, recordId) => evaluate(`(() => {
      const row = ${query(`[data-record-row="${recordId}"]`)};
      const header = ${query(`th[scope=col][data-field-id="${field.id}"]`)};
      return [row.cells[header.cellIndex].textContent.trim(), !!row.querySelector('[data-cell-field="${field.id}"]')];
  })()`);
  for (const field of saved) {
    const [result, editable] = await renderedCell(field, 'a');
    assert.equal(editable, false);
    if (field.type === 'yearWeek') assert.ok(result.length);
    else if (field.type === 'monthWeek') assert.equal(result, '11月第1周');
    else if (field.type === 'numberChinese') assert.match(result, /^壹佰[圓圆元]整$/u);
    else assert.equal(result, '2');
  }
  const month = saved.find(field => field.type === 'monthWeek');
  await click(`th[data-field-id="${month.id}"] [data-action=field-edit]`);
  await openSource('monthWeek');
  await chooseSource('start');
  await click('input[name=monthWeekMode][value=firstDay]');
  await save();
  assert.equal(await evaluate('editor.save()'), true);
  await evaluate('reopen()');
  assert.deepEqual(await renderedCell(month, 'a'), ['11月第1周', false]);
  assert.deepEqual(await renderedCell(month, 'b'), ['11月第2周', false]);
  const count = saved.find(field => field.type === 'fieldCount');
  await click('[data-action=filters]');
  await click('[data-add-rule]');
  await evaluate(`(() => {
    const form = ${query(form)};
    form.elements.fieldId.value = ${JSON.stringify(count.id)};
    form.elements.operator.value = 'gt';
    form.elements.value.value = '1';
    form.requestSubmit();
  })()`);
  assert.deepEqual(await evaluate('[...document.querySelectorAll("[data-record-row]")].map(row => row.dataset.recordRow)'), ['a']);
});

test('average quick creation adds an independent number field and closes the setup', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  const query = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${query(selector)}.click()`);
  const form = '[data-panel-form]';
  const source = '[data-smart-transform-settings="averageScore"] [data-transform-source-picker="sourceFieldIds"]';
  const fields = () => evaluate('editor.getDocument().tables[0].fields');
  const open = async () => {
    await click('[data-action=field-add]');
    await click('[data-field-center-toggle]');
    await click('[data-field-center-category="实用工具"]');
    await click('[data-field-center-type="averageScore"]');
    await click(`${source} [data-transform-source-trigger]`);
  };
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields = table.fields.filter(field => field.id !== 'amount');
    for (const record of table.records) delete record.values.amount;
    await reopen();
  })()`);
  const original = await fields();
  await open();
  assert.equal(await evaluate(`${query(`${source} [data-transform-source-empty]`)}.hidden`), false);
  await click(`${source} [data-transform-source-create]`);
  assert.equal(await evaluate(`!!${query(form)}`), false, 'quick creation closes the average field settings');
  const added = (await fields()).slice(original.length);
  assert.deepEqual(added.map(({ title, type }) => [title, type]), [['选择待计算的字段', 'number']]);
  assert.equal(await evaluate(`!!${query(`th[data-field-id="${added[0].id}"]`)}`), true);
  assert.equal(await evaluate('persisted.length'), 0);
  await click('[data-action=undo]');
  assert.deepEqual(await fields(), original);
  await click('[data-action=redo]');
  assert.deepEqual((await fields()).slice(original.length), added);
  assert.equal(await evaluate('editor.save()'), true);
  await evaluate('reopen()');

  await open();
  const option = `${source} [data-transform-source-option="${added[0].id}"]`;
  assert.equal(await evaluate(`${query(option)}.getAttribute('aria-selected')`), 'false');
  await click(option);
  await evaluate(`${query(form)}.elements.title.value = '平均得分'`);
  await click(`${form} footer button[type=submit]`);
  assert.equal(await evaluate('editor.save()'), true);
  await evaluate('reopen()');
  assert.deepEqual((await fields()).find(field => field.type === 'averageScore').transformSettings,
    { sourceFieldIds: [added[0].id], ignoreZero: true });
});

test('average, comparison and growth settings stage multiple sources and reopen independently', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send, shot } = await setup(t);
  const query = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${query(selector)}.click()`);
  const form = '[data-panel-form]';
  const confirm = `${form} footer button[type=submit]`;
  const role = key => `[data-smart-transform-settings]:not([hidden]) [data-transform-source-picker="${key}"]`;
  const input = key => `${role(key)} input[type=hidden]`;
  const pick = key => click(`${role(key)} [data-transform-source-trigger]`);
  const option = (key, id) => click(`${role(key)} [data-transform-source-option="${id}"]`);
  const draft = key => click(`${role(key)} [data-transform-source-create]`);
  const fields = () => evaluate('editor.getDocument().tables[0].fields');
  const title = name => evaluate(`(() => {
    const input = ${query(form)}.elements.title;
    input.value = ${JSON.stringify(name)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const open = async type => {
    await click('[data-action=field-add]');
    await click('[data-field-center-toggle]');
    await click('[data-field-center-category="实用工具"]');
    const card = `[data-field-center-type="${type}"]`;
    assert.ok(await evaluate(`${query(card)}?.getClientRects().length`));
    await click(card);
  };
  const options = key => evaluate(`[...${query(`${role(key)} [data-transform-source-popup]`)}.querySelectorAll('[data-transform-source-option]')].map(item => item.dataset.transformSourceOption)`);
  const exportDraft = () => evaluate(`(async () => {
    const create = URL.createObjectURL;
    let draft;
    URL.createObjectURL = blob => { draft = blob; return create.call(URL, blob); };
    try {
      ${query(`${form} [data-action=export-json]`)}.click();
      return JSON.parse(await draft.text());
    } finally { URL.createObjectURL = create; }
  })()`);
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id: 'budget', title: '预算', type: 'currency' });
    table.records[0].values.start = '2026-10-01';
    table.records[1].values.start = '2026-11-01';
    table.records[0].values.amount = 50;
    table.records[1].values.amount = 75;
    table.records[0].values.budget = 0;
    table.records[1].values.budget = 125;
    await reopen();
  })()`);
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 690, deviceScaleFactor: 1, mobile: false });
  const initial = (await fields()).length;

  await open('averageScore');
  const averageKey = 'sourceFieldIds';
  assert.deepEqual(await evaluate(`(() => {
    const block = ${query('[data-smart-transform-settings="averageScore"]')};
    return [block.querySelector('${role(averageKey)} > span').firstChild.textContent, block.querySelector('legend + div + fieldset legend').firstChild.textContent,
      [...block.querySelectorAll('[name=averageScoreIgnoreZero]')].map(item => [item.parentElement.textContent.trim(), item.checked])];
  })()`), ['选择待计算的字段', '选择计算方式', [['忽略0值', true], ['不忽略0值', false]]]);
  assert.equal(await evaluate(`${query(confirm)}.disabled`), true);
  await pick(averageKey);
  assert.deepEqual(await options(averageKey), ['amount', 'budget']);
  assert.equal(await evaluate(`!!${query(`${role(averageKey)} input[type=search]`)}`), false);
  await option(averageKey, 'budget');
  await option(averageKey, 'amount');
  await option(averageKey, 'amount');
  assert.deepEqual(await evaluate(`JSON.parse(${query(input(averageKey))}.value)`), ['budget']);
  await option(averageKey, 'amount');
  assert.deepEqual(await evaluate(`(() => {
    const block = ${query(role(averageKey))};
    const menu = block.querySelector('[role=listbox]');
    return [block.querySelector('button[data-transform-source-trigger]').getAttribute('aria-expanded'), menu.getAttribute('aria-multiselectable'),
      [...block.querySelectorAll('[data-transform-source-current] [data-transform-source-chip]')].map(item => item.lastElementChild.textContent),
      [...menu.querySelectorAll('[aria-selected=true]')].map(item => item.dataset.transformSourceOption)];
  })()`), ['true', 'true', ['预算', '数量'], ['amount', 'budget']]);
  await click(`${form} [data-action=panel-cancel]`);
  assert.equal((await fields()).length, initial);
  await open('averageScore');
  await pick(averageKey);
  await option(averageKey, 'budget');
  await option(averageKey, 'amount');
  await pick(averageKey);
  await click('input[name=averageScoreIgnoreZero][value=false]');
  await title('含零平均');
  await shot('smart-average-score-settings-narrow');
  await click(confirm);
  const average = (await fields()).find(field => field.type === 'averageScore');
  assert.deepEqual(average.transformSettings, { sourceFieldIds: ['budget', 'amount'], ignoreZero: false });

  await open('fieldComparison');
  assert.deepEqual(await evaluate(`[${query(`${role('sourceFieldId')} > span`)}.firstChild.textContent, ${query(`${role('comparisonFieldId')} > span`)}.firstChild.textContent]`),
    ['选择待对比的第一个字段', '选择待对比的第二个字段']);
  await pick('sourceFieldId');
  assert.deepEqual(await options('sourceFieldId'), ['title', 'status', 'amount', 'start', 'end', 'budget', average.id]);
  assert.equal(await evaluate(`!!${query(`${role('sourceFieldId')} input[type=search]`)}`), true);
  await option('sourceFieldId', 'title');
  assert.equal(await evaluate(`${query(confirm)}.disabled`), true);
  await pick('comparisonFieldId');
  await option('comparisonFieldId', 'title');
  await title('标题自比');
  assert.equal(await evaluate(`${query(confirm)}.disabled`), false);
  await click(confirm);
  const comparison = (await fields()).find(field => field.type === 'fieldComparison');
  assert.deepEqual(comparison.transformSettings, { sourceFieldId: 'title', comparisonFieldId: 'title' });

  await open('periodGrowth');
  assert.deepEqual(await evaluate(`[${query(`${role('dateFieldId')} > span`)}.firstChild.textContent, ${query(`${role('valueFieldId')} > span`)}.firstChild.textContent,
    ${query(`${role('dateFieldId')} [data-transform-source-current]`)}.textContent, ${query(`${role('valueFieldId')} [data-transform-source-current]`)}.textContent]`),
  ['选择日期字段', '选择计算环比的数值', '请选择日期字段', '请选择数字或货币字段']);
  await pick('dateFieldId');
  assert.deepEqual(await options('dateFieldId'), ['start', 'end']);
  await draft('dateFieldId');
  const stagedDate = await evaluate(`${query(input('dateFieldId'))}.value`);
  await pick('valueFieldId');
  assert.deepEqual(await options('valueFieldId'), ['amount', 'budget']);
  await draft('valueFieldId');
  const stagedValue = await evaluate(`${query(input('valueFieldId'))}.value`);
  assert.notEqual(stagedDate, stagedValue);
  assert.equal((await fields()).length, initial + 2);
  const snapshot = await exportDraft();
  assert.deepEqual(snapshot.drafts.panel.draftFields.map(({ id, type }) => [id, type]), [[stagedDate, 'date'], [stagedValue, 'number']]);
  await title('暂存环比');
  await click(confirm);
  assert.equal((await fields()).length, initial + 5);
  await click('[data-action=undo]');
  assert.equal((await fields()).length, initial + 2);

  await open('periodGrowth');
  await pick('dateFieldId');
  await option('dateFieldId', 'start');
  await pick('valueFieldId');
  await option('valueFieldId', 'amount');
  await title('数量环比');
  await shot('smart-period-growth-settings-narrow');
  await click(confirm);
  assert.equal(await evaluate('editor.save()'), true);
  await evaluate('reopen()');
  const growth = (await fields()).find(field => field.type === 'periodGrowth');
  assert.deepEqual(growth.transformSettings, { dateFieldId: 'start', valueFieldId: 'amount' });
  assert.equal((await fields()).some(field => [stagedDate, stagedValue].includes(field.id)), false);
  assert.deepEqual(await evaluate(`${JSON.stringify([average.id, comparison.id, growth.id])}.map(id => !!document.querySelector('[data-cell-field="' + id + '"]'))`), [false, false, false]);
  assert.equal(await evaluate(`(() => {
    const header = ${query(`th[data-field-id="${average.id}"]`)};
    return ${query('[data-record-row=a]')}.cells[header.cellIndex].textContent.trim();
  })()`), '25.00');
  await click(`th[data-field-id="${growth.id}"] [data-action=field-edit]`);
  assert.deepEqual(await evaluate(`[${query(input('dateFieldId'))}.value, ${query(input('valueFieldId'))}.value]`), ['start', 'amount']);
});

test('date parsing and progress tracking require date sources and round-trip their settings', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send, shot } = await setup(t);
  const query = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${query(selector)}.click()`);
  const form = '[data-panel-form]';
  const pane = type => `[data-smart-transform-settings="${type}"]:not([hidden])`;
  const picker = (type, key) => `${pane(type)} [data-transform-source-picker="${key}"]`;
  const confirm = `${form} footer button[type=submit]`;
  const open = async (type, category) => {
    await click('[data-action=field-add]');
    await click('[data-field-center-toggle]');
    await click(`[data-field-center-category="${category}"]`);
    const card = `[data-field-center-type="${type}"]`;
    assert.ok(await evaluate(`${query(card)}?.getClientRects().length`));
    await click(card);
  };
  const label = (type, key) => evaluate(`${query(`${picker(type, key)} > span`)}.firstChild.textContent`);
  const menu = async (type, key) => {
    const selector = picker(type, key);
    await click(`${selector} [data-transform-source-trigger]`);
    assert.deepEqual(await evaluate(`(() => {
      const popup = ${query(`${selector} [data-transform-source-popup]`)};
      return [[...popup.querySelectorAll('[data-transform-source-option]')].map(option => option.dataset.transformSourceOption),
        popup.querySelector('[data-transform-source-create]').textContent];
    })()`), [['start', 'end'], '快速创建空白字段']);
  };
  const choose = (type, key, id) => click(`${picker(type, key)} [data-transform-source-option="${id}"]`);
  const title = name => evaluate(`(() => {
    const input = ${query(form)}.elements.title;
    input.value = ${JSON.stringify(name)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const fields = () => evaluate('editor.getDocument().tables[0].fields');
  await evaluate(`(async () => {
    const row = sample.tables[0].records[0];
    row.values.start = '2024-02-28';
    row.values.end = '2024-02-29';
    await reopen();
  })()`);
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 690, deviceScaleFactor: 1, mobile: false });
  const initial = (await fields()).length;

  await open('dateParse', '实用工具');
  assert.equal(await label('dateParse', 'sourceFieldId'), '选择日期字段');
  assert.deepEqual(await evaluate(`(() => {
    const settings = ${query(pane('dateParse'))};
    const radios = [...settings.querySelectorAll('input[name=dateParseMode]')];
    return [settings.querySelector('.sd-transform-radios legend').firstChild.textContent,
      radios.map(input => [input.value, input.parentElement.textContent.trim(), input.checked]),
      settings.querySelector('[data-transform-source-current]').textContent];
  })()`), ['选择解析类型', [['leapYear', '闰年', false], ['zodiac', '生肖', false], ['sexagenary', '天干地支', false], ['constellation', '星座', false], ['zodiacAvatar', '生肖头像', false]], '请选择']);
  await menu('dateParse', 'sourceFieldId');
  await choose('dateParse', 'sourceFieldId', 'start');
  await title('闰年校验');
  assert.equal(await evaluate(`${query(confirm)}.disabled`), true);
  await click('input[name=dateParseMode][value=zodiac]');
  await click('input[name=dateParseMode][value=leapYear]');
  assert.deepEqual(await evaluate(`[...${query(pane('dateParse'))}.querySelectorAll('input:checked')].map(item => item.value)`), ['leapYear']);
  await shot('smart-date-parse-settings-narrow');
  await click(confirm);

  await open('progressTracking', '项目管理');
  assert.deepEqual(await Promise.all([label('progressTracking', 'expectedDateFieldId'), label('progressTracking', 'actualDateFieldId')]),
    ['选择预计完成日期', '选择实际完成日期']);
  await menu('progressTracking', 'expectedDateFieldId');
  await click(`${picker('progressTracking', 'expectedDateFieldId')} [data-transform-source-create]`);
  const staged = await evaluate(`${query(`${picker('progressTracking', 'expectedDateFieldId')} input[type=hidden]`)}.value`);
  assert.ok(staged);
  await click(`${form} [data-action=panel-cancel]`);
  assert.equal((await fields()).length, initial + 1);

  await open('progressTracking', '项目管理');
  await menu('progressTracking', 'expectedDateFieldId');
  await choose('progressTracking', 'expectedDateFieldId', 'start');
  await title('完成进度');
  assert.equal(await evaluate(`${query(confirm)}.disabled`), true);
  await menu('progressTracking', 'actualDateFieldId');
  await choose('progressTracking', 'actualDateFieldId', 'end');
  await shot('smart-progress-tracking-settings-narrow');
  await click(confirm);
  assert.equal(await evaluate('editor.save()'), true);
  await evaluate('reopen()');
  const saved = (await fields()).filter(field => ['dateParse', 'progressTracking'].includes(field.type));
  assert.deepEqual(saved.map(field => field.transformSettings), [{ sourceFieldId: 'start', mode: 'leapYear' }, { expectedDateFieldId: 'start', actualDateFieldId: 'end' }]);
  for (const field of saved) {
    assert.equal(await evaluate(`!!${query(`[data-cell-field="${field.id}"]`)}`), false);
    await click(`th[data-field-id="${field.id}"] [data-action=field-edit]`);
    assert.ok(await evaluate(`${query(pane(field.type))}?.getClientRects().length`));
    await click(`${form} [data-action=panel-cancel]`);
  }
});

test('field center browses types and returns without losing the field draft', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send, shot } = await setup(t);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const set = (selector, value) => evaluate(`(() => {
    const control = ${find(selector)};
    control.value = ${JSON.stringify(value)};
    control.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const press = async (key, windowsVirtualKeyCode) => {
    const params = { key, code: key, windowsVirtualKeyCode };
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...params, ...(key === 'Enter' ? { text: '\r' } : {}) });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
  };
  const entry = '[data-field-center-toggle]';
  const back = '[data-field-center-back]';
  const search = '[data-field-center-search]';
  const category = name => `[data-field-center-category="${name}"]`;
  const visibleTypes = `[...document.querySelectorAll('[data-field-center-type]')].filter(button => button.getClientRects().length)`;
  const form = '[data-panel-form]';

  await click('[data-action=field-add]');
  assert.equal(await evaluate(`${find(entry)}?.textContent.trim()`), '探索字段中心');
  await evaluate(`window.fieldCenterOriginalForm = ${find(form)}`);
  const originalCount = await evaluate('editor.getDocument().tables[0].fields.length');
  await click(entry);
  assert.equal(await evaluate(`document.activeElement === ${find(search)}`), true);
  assert.equal(await evaluate(`${find('.sd-panel')}.getAttribute('aria-label')`), '探索字段中心');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[data-field-center-category]')].map(button => button.textContent.trim())`),
    ['全部', '精选', '常规字段', '实用工具', '项目管理', '我的模板']);
  assert.equal(await evaluate(`${find(category('全部'))}.getAttribute('aria-pressed')`), 'true');
  const centerTypes = await evaluate(`${visibleTypes}.map(button => button.dataset.fieldCenterType)`);
  const compactTypes = await evaluate(`[...document.querySelectorAll('[data-choose-type]')].map(button => button.dataset.chooseType)`);
  assert.equal(centerTypes.length, 55);
  assert.equal(new Set(centerTypes).size, 55);
  assert.equal(await evaluate(`${find('[data-field-center-count]')}?.textContent.trim()`), '55 个');
  const retiredTypes = ['contractManagement', 'resumeAssistant', 'aiSummary', 'aiGenerated', 'aiClassification', 'aiExtraction', 'aiSentiment',
    'aiCustomTask', 'aiTranslation',
    'xiaohongshuNote', 'keywordExtraction', 'productIntroduction', 'versionDetection', 'releaseNotes', 'contentMerge', 'interviewSummary',
    'meetingSummary', 'interviewQuestions', 'jobDescription', 'shortVideoScript', 'copywritingMaster', 'customerEmotion', 'ticketUrgency',
    'feedbackLevel', 'ecommerceReviewCategory', 'textQualityScore', 'customerSatisfaction', 'negativeReviewReply', 'customerServiceScript',
    'imageTextExtraction', 'imageQuestionAnswer', 'imageTranslation', 'imageInterpretation', 'businessReportAnalysis', 'annualReportAnalysis',
    'surveyReportSummary', 'documentSummary', 'coze', 'dify', 'tenure', 'idCardExtract', 'driverLicense', 'licensePlate', 'identityCard',
    'householdRegister', 'trainTicket', 'businessLicense', 'passport', 'taxiInvoice', 'bankCard', 'invoiceRecognition', 'vehicleLicense', 'location'];
  const renderedCenterTypes = await evaluate(`[...document.querySelectorAll('[data-field-center-type]')].map(button => button.dataset.fieldCenterType)`);
  const formTypes = await evaluate(`[...document.querySelectorAll('select[name=type] option')].map(option => option.value)`);
  assert.deepEqual(retiredTypes.filter(type => [...renderedCenterTypes, ...compactTypes, ...formTypes].includes(type)), []);
  for (const type of ['idCard', 'attachment']) assert.ok(formTypes.includes(type));
  assert.equal(centerTypes.includes('longText'), false);
  await set(search, '长文本');
  assert.deepEqual(await evaluate(`${visibleTypes}.map(button => button.dataset.fieldCenterType)`), ['longText']);
  await set(search, '自定义任务');
  assert.deepEqual(await evaluate(`${visibleTypes}.map(button => button.dataset.fieldCenterType)`), []);
  await set(search, '智能翻译');
  assert.deepEqual(await evaluate(`${visibleTypes}.map(button => button.dataset.fieldCenterType)`), []);
  await set(search, '');
  assert.deepEqual(centerTypes.filter(type => !compactTypes.includes(type)).sort(), [
    'averageScore', 'countdown', 'dateConvert', 'dateParse', 'fieldComparison', 'fieldCount', 'imageWatermark',
    'monthWeek', 'numberChinese', 'numberUnit', 'periodGrowth', 'phoneFormat', 'progressTracking', 'textReplace', 'wordCase', 'yearWeek',
  ].sort());
  assert.equal(await evaluate(`${visibleTypes}.every(button => button.querySelector('.sd-type-icon') && button.querySelector('small')?.textContent.trim())`), true);
  assert.equal(await evaluate(`${find('[data-field-center-categories]')}.getBoundingClientRect().right <= ${find('[data-field-center-content]')}.getBoundingClientRect().left`), true);
  await shot('smart-field-center-desktop');
  await click(category('常规字段'));
  await set(search, '级联');
  assert.deepEqual(await evaluate(`${visibleTypes}.map(button => button.dataset.fieldCenterType)`), ['cascade']);
  await set(search, '地区编号找不到');
  assert.match(await evaluate(`${find('[data-field-center-status]')}.textContent`), /没有匹配/);
  assert.equal(await evaluate('editor.isDirty()'), false, 'browsing and filtering do not create a field draft');
  await click(category('全部'));
  await set(search, '电子发票识别');
  assert.deepEqual(await evaluate(`${visibleTypes}.map(button => button.dataset.fieldCenterType)`), []);
  await click(category('精选'));
  assert.deepEqual(await evaluate(`${visibleTypes}.map(button => button.dataset.fieldCenterType)`), [
    'accumulation', 'duplicateMark', 'dateInterval',
  ]);
  await click(category('实用工具'));
  assert.deepEqual(await evaluate(`${visibleTypes}.map(button => button.dataset.fieldCenterType)`), [
    'imageWatermark', 'averageScore', 'fieldComparison', 'textReplace', 'numberUnit', 'phoneFormat', 'dateParse', 'periodGrowth',
    'fieldCount', 'accumulation', 'duplicateMark', 'yearWeek', 'dateConvert', 'wordCase', 'monthWeek', 'numberChinese',
  ]);
  await click(category('项目管理'));
  assert.deepEqual(await evaluate(`${visibleTypes}.map(button => button.dataset.fieldCenterType)`), ['dateInterval', 'countdown', 'progressTracking']);
  await evaluate(`${find(category('我的模板'))}.focus()`);
  await press('Tab', 9);
  assert.equal(await evaluate(`document.activeElement === ${find('[data-field-center-group="项目管理"] [data-field-center-type=dateInterval]')}`), true);
  await evaluate(`${find('[data-field-center-type=progressTracking]')}.focus()`);
  await press('Tab', 9);
  assert.equal(await evaluate(`document.activeElement === ${find(search)}`), true);
  await press('Escape', 27);
  assert.equal(await evaluate(`document.activeElement === ${find(entry)} && fieldCenterOriginalForm === ${find(form)}`), true);
  assert.equal(await evaluate(`${find('.sd-panel')}.getAttribute('aria-label')`), '添加字段');

  await set(`${form} [name=title]`, '中心草稿');
  await click('[data-field-type-toggle]');
  await click('[data-choose-type=number]');
  await set(`${form} [name=numberDecimalPlaces]`, '2');
  await set(`${form} [name=defaultValue]`, '8.25');
  await click(entry);
  await evaluate(`${find(category('全部'))}.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }))`);
  assert.equal(await evaluate('editor.isDirty()'), true, 'browsing does not undo the field draft');
  await evaluate(`${find(form)}.requestSubmit()`);
  assert.equal(await evaluate('editor.getDocument().tables[0].fields.length'), originalCount, 'the center cannot submit settings');
  await click(back);
  assert.deepEqual(await evaluate(`[${find(form)}.elements.title.value, ${find(form)}.elements.numberDecimalPlaces.value, ${find(form)}.elements.defaultValue.value]`), ['中心草稿', '2', '8.25']);
  await click(entry);
  await set(search, '长文本');
  await press('Enter', 13);
  assert.equal(await evaluate(`${find(form)}.elements.type.value`), 'longText');
  await click(entry);
  await set(search, '日期');
  await press('Enter', 13);
  assert.equal(await evaluate(`${find(form)}.elements.type.value`), 'date');
  assert.equal(await evaluate('editor.getDocument().tables[0].fields.length'), originalCount, 'choosing a type does not submit the form');
  await click(entry);
  await click('[data-field-center-type=number]');
  assert.equal(await evaluate(`${find(form)}.elements.defaultValue.value`), '8.25');

  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 640, deviceScaleFactor: 1, mobile: false });
  await click(entry);
  assert.equal(await evaluate(`(() => {
    const center = ${find('[data-field-center]')};
    const bounds = center.getBoundingClientRect();
    return bounds.width > 0 && bounds.left >= 0 && bounds.right <= innerWidth + 1 && center.scrollWidth <= center.clientWidth + 1;
  })()`), true);
  await shot('smart-field-center-narrow');
  await evaluate('editor.setEditable(false)');
  assert.equal(await evaluate(`${find(back)}.disabled`), false);
  assert.equal(await evaluate(`${find('[data-field-center-type=number]')}.disabled`), true);
  await click(back);
  assert.equal(await evaluate(`${find(form)}.elements.title.value`), '中心草稿');
  assert.equal(await evaluate('editor.isDirty()'), true);
  await evaluate(`(() => { editor.setEditable(true); ${find(form)}.requestSubmit(); })()`);
  const saved = await evaluate(`editor.getDocument().tables[0].fields.find(field => field.title === '中心草稿')`);
  assert.equal(saved?.type, 'number');
  assert.equal(saved?.defaultValue, 8.25);
  assert.equal(saved?.numberFormat.decimalPlaces, 2);
});

test('the image watermark utility opens a reversible attachment draft and saves the chosen preset', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const form = find('[data-panel-form]');
  const card = find('[data-field-center-group="实用工具"] [data-field-center-type=imageWatermark]');
  const enable = find('[name=attachmentWatermarkEnabled]');
  const count = await evaluate('editor.getDocument().tables[0].fields.length');
  async function openWatermark() {
    await click('[data-action=field-add]');
    await evaluate(`${form}.elements.title.value = '现场照片'`);
    await click('[data-field-center-toggle]');
    await click('[data-field-center-category="实用工具"]');
    assert.equal(await evaluate(`${card}?.querySelector('strong').textContent`), '图片水印');
    await evaluate(`(() => {
      const search = ${find('[data-field-center-search]')};
      search.value = '图片水印';
      search.dispatchEvent(new Event('input', { bubbles:true }));
      search.dispatchEvent(new KeyboardEvent('keydown', { key:'Enter', bubbles:true, cancelable:true }));
    })()`);
    assert.deepEqual(await evaluate(`[${form}.elements.title.value, ${form}.elements.type.value, ${enable}.checked, document.activeElement === ${enable}]`),
      ['现场照片', 'attachment', false, true]);
    await click('[name=attachmentWatermarkEnabled]');
    await click('[data-watermark-preset=general]');
  }
  await openWatermark();
  await click('[data-action=panel-cancel]');
  assert.equal(await evaluate('editor.getDocument().tables[0].fields.length'), count);
  assert.equal(await evaluate('editor.isDirty()'), false);
  await openWatermark();
  await evaluate(`${form}.requestSubmit()`);
  assert.equal(await evaluate('await editor.save()'), true);
  await evaluate('await reopen()');
  assert.deepEqual(await evaluate(`(() => {
    const field = editor.getDocument().tables[0].fields.find(field => field.title === '现场照片');
    return [field?.type, field?.attachmentSettings?.watermark?.preset];
  })()`), ['attachment', 'general']);
});

test('personal field templates save the current field and apply to a new field draft', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const form = find('[data-panel-form]');
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'person', type:'contact', title:'负责人', multipleContacts:false, noticeNewContact:false, contactDefault:'recordCreator' });
    await reopen(true, { fieldTemplateStorageKey:'fixture-actor-a' });
  })()`);
  await click('[data-action=field-edit][data-field-id=person]');
  assert.equal(await evaluate(`${find('[data-field-template-save]')}?.textContent.trim()`), '存为模板');
  await evaluate(`(() => {
    const title = ${form}.elements.title;
    title.value = '未确认名称';
    title.dispatchEvent(new Event('input', { bubbles:true }));
    ${form}.elements.multipleContacts.click();
  })()`);
  await click('[data-field-template-save]');
  assert.equal(await evaluate(`Boolean(${form})`), false);
  assert.equal(await evaluate('editor.isDirty()'), false);
  assert.equal(await evaluate('persisted.length'), 0);
  assert.deepEqual(await evaluate(`(() => {
    const field = editor.getDocument().tables[0].fields.find(field => field.id === 'person');
    return [field.title, field.multipleContacts];
  })()`), ['负责人', false]);

  const openTemplates = async () => {
    await click('[data-action=field-add]');
    await click('[data-field-center-toggle]');
    await click('[data-field-center-category="我的模板"]');
  };
  await openTemplates();
  assert.deepEqual(await evaluate(`(() => {
    const card = ${find('[data-field-template-card]')};
    return [card.querySelector('strong').textContent, card.querySelector('small').textContent];
  })()`), ['负责人', '「联系人」字段']);
  await click('[data-field-template-use]');
  assert.deepEqual(await evaluate(`(() => {
    const fields = ${form}.elements;
    return [fields.title.value, fields.type.value, fields.multipleContacts.checked, fields.contactDefaultMode.value];
  })()`), ['负责人', 'contact', false, 'recordCreator']);
  assert.equal(await evaluate('editor.getDocument().tables[0].fields.length'), 6);
  await click('[data-action=panel-cancel]');
  assert.equal(await evaluate('editor.isDirty()'), false);
  await openTemplates();
  await click('[data-field-template-use]');
  await evaluate(`${form}.requestSubmit()`);
  assert.equal(await evaluate('await editor.save()'), true);
  assert.equal(await evaluate('sample.tables[0].fields.filter(field => field.type === "contact" && field.title === "负责人").length'), 2);

  await evaluate(`await reopen(true, { fieldTemplateStorageKey:'fixture-actor-b' })`);
  await openTemplates();
  assert.equal(await evaluate(`Boolean(${find('[data-field-template-card]')})`), false);
  await evaluate(`await reopen(true, { fieldTemplateStorageKey:'fixture-actor-a' })`);
  await openTemplates();
  await click('[data-field-template-menu]');
  assert.equal(await evaluate(`${find('[data-field-template-share]')}.disabled`), true);
  await click('[data-field-template-delete]');
  assert.equal(await evaluate(`Boolean(${find('[data-field-template-card]')})`), false);
});

test('enterprise field templates share personal configuration and let authors unshare without deleting the personal copy', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const waitFor = async expression => {
    for (let attempt = 0; attempt < 70; attempt++) {
      if (await evaluate(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail(expression);
  };
  const enterpriseId = `fte_${'a'.repeat(32)}`, peerId = `fte_${'b'.repeat(32)}`;
  const card = id => `[data-field-template-card="${id}"]`;
  const group = name => `[data-field-center-category="${name}"]`;
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'spend', type:'currency', title:'报价', currencyFormat:{code:'CNY',decimalPlaces:3} });
    window.enterpriseEntries = [{ id:${JSON.stringify(peerId)}, field:{type:'checkbox',title:'同事模板',defaultValue:true}, owned:false }];
    window.shareCalls = [];
    window.rejectShare = true;
    window.enterpriseIdentity = new AbortController();
    const enterpriseFieldTemplates = {
      identitySignal: enterpriseIdentity.signal,
      list({ signal }) {
        window.enterpriseListSignal = signal;
        if (window.stallEnterpriseList) return new Promise(resolve => { window.resolveEnterpriseList = resolve; });
        return Promise.resolve({ templates:structuredClone(enterpriseEntries) });
      },
      async share(field) {
        shareCalls.push(structuredClone(field));
        if (rejectShare) throw Error('暂时无法共享');
        const template = { id:${JSON.stringify(enterpriseId)}, field, owned:true };
        enterpriseEntries.push(template);
        return { template };
      },
      async unshare(id) {
        enterpriseEntries = enterpriseEntries.filter(template => template.id !== id);
        return { removed:true };
      },
    };
    await reopen(true, { fieldTemplateStorageKey:'fixture-enterprise-author', enterpriseFieldTemplates });
  })()`);
  await click('[data-action=field-edit][data-field-id=spend]');
  await click('[data-field-template-save]');
  await click('[data-action=field-add]');
  await click('[data-field-center-toggle]');
  await click(group('我的模板'));
  await click('[data-field-template-menu]');
  assert.equal(await evaluate(`${find('[data-field-template-share]')}.disabled`), false);
  await click('[data-field-template-share]');
  await waitFor(`${find('[data-field-center-status]')}.textContent === '暂时无法共享'`);
  await evaluate('window.rejectShare = false');
  await evaluate(`${find('[data-field-template-menu]')}.parentElement.open = true`);
  await click('[data-field-template-share]');
  await waitFor(`Boolean(${find(card(enterpriseId))})`);
  assert.equal(await evaluate(`${find(group('企业共享模板'))}.getAttribute('aria-pressed')`), 'true');
  assert.deepEqual(await evaluate('shareCalls.map(field => [field.id ?? null, field.title, field.currencyFormat.decimalPlaces])'), [[null, '报价', 3], [null, '报价', 3]]);
  assert.equal(await evaluate(`Boolean(${find(card(peerId) + ' [data-field-template-unshare]')})`), false);
  await click(card(enterpriseId) + ' [data-field-template-menu]');
  await click(card(enterpriseId) + ' [data-field-template-unshare]');
  await waitFor(`!${find(card(enterpriseId))}`);
  await click(group('我的模板'));
  assert.equal(await evaluate(`${find('[data-field-template-card] strong')}.textContent`), '报价');
  await click(group('企业共享模板'));
  await waitFor(`Boolean(${find(card(peerId))})`);
  await click(card(peerId) + ' [data-field-template-use]');
  const form = find('[data-panel-form]');
  assert.deepEqual(await evaluate(`[${form}.elements.title.value, ${form}.elements.type.value, ${form}.elements.defaultValue.checked]`), ['同事模板', 'checkbox', true]);
  assert.equal(await evaluate('editor.getDocument().tables[0].fields.length'), 6);
  await click('[data-action=panel-cancel]');
  await click('[data-action=field-add]');
  await click('[data-field-center-toggle]');
  await evaluate('window.stallEnterpriseList = true');
  await click(group('企业共享模板'));
  await waitFor('Boolean(window.resolveEnterpriseList)');
  await click('[data-field-center-back]');
  assert.equal(await evaluate('enterpriseListSignal.aborted'), true);
  await evaluate('resolveEnterpriseList({templates:enterpriseEntries})');
  assert.equal(await evaluate(`Boolean(${find(card(peerId))})`), false);
  await evaluate('window.stallEnterpriseList = false');
  await click('[data-field-center-toggle]');
  await click(group('企业共享模板'));
  await waitFor(`Boolean(${find(card(peerId))})`);
  await evaluate('enterpriseIdentity.abort()');
  assert.equal(await evaluate(`Boolean(${find(card(peerId))})`), false);
  assert.match(await evaluate(`${find('[data-field-center-status]')}.textContent`), /权限已失效/u);
});

test('date interval uses two local dates and adds quick-created sources only when confirmed', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  const form = 'document.querySelector("[data-panel-form]")';
  const settings = `${form}.querySelector("[data-date-interval-settings]")`;
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const set = (name, value) => evaluate(`(() => {
    const select = ${form}.elements.${name};
    select.value = ${JSON.stringify(value)};
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return select.value;
  })()`);
  const originalCount = await evaluate('sample.tables[0].fields.length');
  await click('[data-action=field-add]');
  await click('[data-field-type-toggle]');
  await click('[data-choose-type=dateInterval]');
  assert.deepEqual(await evaluate(`Array.from(${settings}.querySelectorAll('label'), label => [
    label.firstElementChild.textContent.trim(), label.querySelector('select').value, label.querySelector('select').required,
  ])`), [['选择起始日期', '', true], ['选择结束日期', '', true]]);
  assert.deepEqual(await evaluate(`Array.from(${form}.elements.dateIntervalStartFieldId.options).slice(0, 3).map(option => option.value)`), ['', 'start', 'end']);
  const draft1 = await set('dateIntervalStartFieldId', ':create');
  const draft2 = await set('dateIntervalEndFieldId', ':create');
  assert.notEqual(draft1, draft2);
  assert.equal(await evaluate('editor.getDocument().tables[0].fields.length'), originalCount);
  await click('[data-action=panel-cancel]');
  assert.equal(await evaluate('editor.isDirty()'), false);

  await click('[data-action=field-add]');
  await click('[data-field-center-toggle]');
  await click('[data-field-center-category="项目管理"]');
  await click('[data-field-center-type=dateInterval]');
  await set('dateIntervalStartFieldId', 'start');
  const endFieldId = await set('dateIntervalEndFieldId', ':create');
  await evaluate(`(() => {
    ${form}.elements.title.value = '时长';
    ${form}.requestSubmit();
  })()`);
  const field = await evaluate('editor.getDocument().tables[0].fields.find(field => field.type === "dateInterval")');
  assert.deepEqual(field.dateIntervalSettings, { startFieldId: 'start', endFieldId });
  assert.equal(await evaluate('editor.getDocument().tables[0].fields.length'), originalCount + 2);
  assert.equal(await evaluate('await editor.save()'), true);
  assert.equal(await evaluate(`sample.tables[0].fields.find(field => field.id === ${JSON.stringify(endFieldId)}).type`), 'date');
  await evaluate(`(async () => {
    sample.tables[0].records[0].values[${JSON.stringify(endFieldId)}] = '2026-11-07T12:00';
    await reopen();
    showReader();
  })()`);
  assert.match(await evaluate('document.querySelector("#app [data-record-row=a]").textContent'), /1\.5 天/);
  assert.match(await evaluate('document.querySelector("#reader [data-record-row=a]").textContent'), /1\.5 天/);
  assert.equal(await evaluate(`!!document.querySelector('[data-cell-field="${field.id}"]')`), false);
});

test('legacy tenure remains readable without a creation or editing entry', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  await evaluate(`(async () => {
    Date.now = () => Date.parse('2026-11-14T16:00:00Z');
    const table = sample.tables[0];
    table.fields.push({ id: 'legacy_tenure', title: '工龄', type: 'tenure', tenureSettings: { dateFieldId: 'start' } });
    table.records[0].values.start = '2024-03-15';
    table.records[1].values.start = '2026-12-01';
    await reopen();
  })()`);
  const field = await evaluate(`editor.getDocument().tables[0].fields.find(field => field.id === 'legacy_tenure')`);
  assert.equal(field.type, 'tenure');
  assert.equal(field.title, '工龄');
  assert.equal(field.tenureSettings.dateFieldId, 'start');
  assert.match(await evaluate(`document.querySelector('[data-record-row=a]').textContent`), /2年8个月/u);
  assert.equal(await evaluate(`Boolean(document.querySelector('[data-record-row=a] [data-cell-field=legacy_tenure]'))`), false);
  assert.equal(await evaluate(`(() => {
    const edit = document.querySelector('th[data-field-id=legacy_tenure] [data-action=field-edit]');
    edit?.click();
    return Boolean(document.querySelector('[data-field-settings]'));
  })()`), false);
  await click('[data-action=field-add]');
  assert.equal(await evaluate(`Boolean(document.querySelector('select[name=type] option[value=tenure]'))`), false);
});

test('duplicate marker opens from utilities and saves an independent read-only result column', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send, shot } = await setup(t);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const trigger = type => `[data-duplicate-mark-trigger=${type}]`;
  const visibleMenu = '[data-duplicate-mark-menu]:not([hidden])';
  await evaluate(`(async () => {
    sample.tables[0].records[1].values.title = sample.tables[0].records[0].values.title;
    await reopen();
  })()`);
  await click('[data-action=field-add]');
  await click('[data-field-center-toggle]');
  await click('[data-field-center-category="实用工具"]');
  const card = '[data-field-center-group="实用工具"] [data-field-center-type=duplicateMark]';
  assert.ok(await evaluate(`${find(card)}.getClientRects().length`));
  await click(card);
  assert.deepEqual(await evaluate(`[...document.querySelector('[name=duplicateMarkMode]').options].map(option => option.textContent)`), ['全部标记', '首条不标记', '末条不标记']);
  assert.ok(await evaluate(find(trigger('source'))));
  await click(trigger('source'));
  const search = `${visibleMenu} [data-duplicate-mark-search]`;
  assert.equal(await evaluate(`document.activeElement === ${find(search)}`), true);
  assert.equal(await evaluate(`${find(visibleMenu)}.getBoundingClientRect().top >= ${find(trigger('source'))}.getBoundingClientRect().bottom`), true);
  await evaluate(`(() => { const search = ${find(search)}; search.value = '任务'; search.dispatchEvent(new Event('input', { bubbles:true })); })()`);
  assert.deepEqual(await evaluate(`[...${find(visibleMenu)}.querySelectorAll('[data-duplicate-mark-option]')].map(option=>option.dataset.duplicateMarkOption)`), ['title']);
  assert.equal(await evaluate(`Boolean(${find('[data-duplicate-mark-option=title] > .sd-type-icon')})`), true);
  assert.match(await evaluate(`${find(visibleMenu)}.textContent`), /没有想要选择的字段？点击\s*快速创建/);
  await shot('smart-duplicate-mark-source-picker');
  await click('[data-duplicate-mark-option=title]');
  assert.match(await evaluate(`${find(trigger('source'))}.textContent`), /任务/);
  await send('Emulation.setDeviceMetricsOverride', { width:375, height:525, deviceScaleFactor:1, mobile:false });
  await evaluate(`${find(trigger('index'))}.scrollIntoView({block:'nearest'})`);
  await click(trigger('index'));
  assert.equal(await evaluate(`Boolean(${find(search)})`), false);
  assert.deepEqual(await evaluate(`[...${find(visibleMenu)}.querySelectorAll('[data-duplicate-mark-option]')].map(option=>option.dataset.duplicateMarkOption)`), ['start','end']);
  assert.equal(await evaluate(`(() => {
    const bounds = ${find(visibleMenu)}.getBoundingClientRect();
    return bounds.width > 200 && bounds.height > 40 && bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight;
  })()`), true);
  await shot('smart-duplicate-mark-index-picker');
  const point = await evaluate(`(() => { const {x,y,width,height} = ${find('[data-duplicate-mark-option=start]')}.getBoundingClientRect(); return {x:x+width/2,y:y+height/2}; })()`);
  await send('Input.dispatchMouseEvent', { ...point, type:'mousePressed', button:'left', clickCount:1 });
  await send('Input.dispatchMouseEvent', { ...point, type:'mouseReleased', button:'left', clickCount:1 });
  assert.equal(await evaluate(`${find('[name=duplicateMarkIndexFieldId]')}.value`), 'start');
  await send('Emulation.setDeviceMetricsOverride', { width:1440, height:950, deviceScaleFactor:1, mobile:false });
  await evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    form.elements.title.value = '判重';
    form.elements.duplicateMarkMode.value = 'exceptLast';
    form.elements.duplicateMarkMode.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await shot('smart-field-center-duplicate-mark-settings');
  await evaluate(`document.querySelector('[data-panel-form]').requestSubmit()`);
  const field = await evaluate(`editor.getDocument().tables[0].fields.find(field => field.type === 'duplicateMark')`);
  assert.deepEqual(field.duplicateMarkSettings, { sourceFieldId: 'title', mode: 'exceptLast', indexFieldId: 'start' });
  assert.equal(await evaluate(`document.querySelector('[data-record-row=a] [data-duplicate-mark]').textContent`), '!重复');
  assert.equal(await evaluate(`document.querySelector('[data-record-row=b] [data-duplicate-mark]')`), null);
  assert.equal(await evaluate(`document.querySelector('[data-cell-field="${field.id}"]')`), null);
  await shot('smart-field-center-duplicate-mark-results');
  await click(`th[data-field-id="${field.id}"] [data-action=field-edit]`);
  assert.deepEqual(await evaluate(`(() => {
    const { elements } = document.querySelector('[data-panel-form]');
    return [elements.duplicateMarkSourceFieldId.value, elements.duplicateMarkMode.value, elements.duplicateMarkIndexFieldId.value];
  })()`), ['title', 'exceptLast', 'start']);
  await click(trigger('index'));
  assert.equal(await evaluate(`${find('[data-duplicate-mark-option=start]')}.getAttribute('aria-selected')`), 'true');
  const escape = { key:'Escape', code:'Escape', windowsVirtualKeyCode:27 };
  await send('Input.dispatchKeyEvent', { ...escape, type:'keyDown' });
  await send('Input.dispatchKeyEvent', { ...escape, type:'keyUp' });
  assert.equal(await evaluate(`document.activeElement === ${find(trigger('index'))}`), true);
  assert.equal(await evaluate(`${find(trigger('index'))}.getAttribute('aria-expanded')`), 'false');
});

test('duplicate marker quick-create drafts follow the selected source and index', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send } = await setup(t);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const fieldNames = ['duplicateMarkSourceFieldId', 'duplicateMarkIndexFieldId'];
  const visibleMenu = '[data-duplicate-mark-menu]:not([hidden])';
  const fields = () => evaluate('editor.getDocument().tables[0].fields');
  const open = async () => {
    await click('[data-action=field-add]');
    await click('[data-field-center-toggle]');
    await click('[data-field-center-category="实用工具"]');
    assert.equal(await evaluate(`Boolean(${find('[data-field-center-type=duplicateMark]')})`), true);
    await click('[data-field-center-type=duplicateMark]');
    await evaluate(`${find('[name=title]')}.value = '重复结果'`);
  };
  const create = async (key, index) => {
    assert.equal(await evaluate(`Boolean(${find(`[data-duplicate-mark-trigger=${key}]`)})`), true);
    await click(`[data-duplicate-mark-trigger=${key}]`);
    await click(`${visibleMenu} [data-duplicate-mark-create]`);
    return evaluate(`${find(`[name=${fieldNames[index]}]`)}.value`);
  };
  const initial = (await fields()).length;
  await open();
  const cancelledSource = await create('source', 0);
  const cancelledDate = await create('index', 1);
  assert.ok(cancelledSource && cancelledDate);
  assert.equal((await fields()).length, initial);
  assert.equal(await evaluate('editor.isDirty()'), true);
  const undo = { key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: 2 };
  await send('Input.dispatchKeyEvent', { ...undo, type: 'keyDown' });
  await send('Input.dispatchKeyEvent', { ...undo, type: 'keyUp' });
  assert.equal(await evaluate('editor.isDirty()'), true);
  const exported = await evaluate(`(async () => {
    const create = URL.createObjectURL;
    let draft;
    URL.createObjectURL = blob => { draft = blob; return create.call(URL, blob); };
    try {
      ${find('[data-panel-form] [data-action=export-json]')}.click();
      return JSON.parse(await draft.text());
    } finally { URL.createObjectURL = create; }
  })()`);
  assert.deepEqual(exported.drafts.panel.draftFields, [
    {id:cancelledSource,type:'text',title:'判重文本'}, {id:cancelledDate,type:'date',title:'判重日期'},
  ]);
  await click('[data-panel-form] [data-action=panel-cancel]');
  await open();
  const source = await create('source', 0);
  const unused = await create('index', 1);
  await click('[data-duplicate-mark-trigger=index]');
  await click(`${visibleMenu} [data-duplicate-mark-option=start]`);
  await evaluate(`${find('[data-panel-form]')}.requestSubmit()`);
  const saved = await fields();
  assert.equal(saved.length, initial + 2);
  assert.equal(saved.find(field => field.id === source)?.type, 'text');
  assert.equal(saved.some(field => field.id === unused), false);
  assert.deepEqual(saved.find(field => field.type === 'duplicateMark').duplicateMarkSettings, { sourceFieldId:source, mode:'all', indexFieldId:'start' });
  await click('[data-action=undo]');
  assert.equal((await fields()).length, initial);
  await open();
  await click('[data-duplicate-mark-trigger=source]');
  await click(`${visibleMenu} [data-duplicate-mark-option=title]`);
  const date = await create('index', 1);
  await evaluate(`${find('[data-panel-form]')}.requestSubmit()`);
  const withDate = await fields();
  assert.equal(withDate.find(field => field.id === date)?.type, 'date');
  assert.equal(withDate.find(field => field.type === 'duplicateMark').duplicateMarkSettings.indexFieldId, date);
});

async function openDuplicateMarkPicker(evaluate) {
  await evaluate(`document.querySelector('[data-action=field-add]').click()`);
  await evaluate(`(() => {
    const type = document.querySelector('[data-panel-form] [name=type]');
    type.value = 'duplicateMark';
    type.dispatchEvent(new Event('input'));
    document.querySelector('[data-duplicate-mark-trigger=source]').click();
  })()`);
}

test('duplicate marker source picker follows a resized viewport', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send } = await setup(t);
  await openDuplicateMarkPicker(evaluate);
  await send('Emulation.setDeviceMetricsOverride', { width:375, height:525, deviceScaleFactor:1, mobile:false });
  await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  assert.equal(await evaluate(`(() => {
    const menu = document.querySelector('[data-duplicate-mark-menu]:not([hidden])');
    const trigger = document.querySelector('[data-duplicate-mark-trigger=source]');
    const bounds = menu?.getBoundingClientRect();
    return Boolean(bounds && bounds.width > 200 && bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight
      && Math.abs(bounds.left - trigger.getBoundingClientRect().left) < 2);
  })()`), true);
  assert.equal(await evaluate(`document.activeElement.matches('[data-duplicate-mark-search]')`), true);
});

test('duplicate marker closes its picker when clicking the panel shade', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send } = await setup(t);
  await openDuplicateMarkPicker(evaluate);
  const point = { x:12, y:12 };
  assert.equal(await evaluate(`document.elementFromPoint(${point.x}, ${point.y}).matches('.sd-panel-shade')`), true);
  await send('Input.dispatchMouseEvent', { ...point, type:'mousePressed', button:'left', clickCount:1 });
  await send('Input.dispatchMouseEvent', { ...point, type:'mouseReleased', button:'left', clickCount:1 });
  assert.equal(await evaluate(`Boolean(document.querySelector('[data-panel-form]'))`), true);
  assert.equal(await evaluate(`document.querySelector('[data-duplicate-mark-trigger=source]').getAttribute('aria-expanded')`), 'false');
  assert.equal(await evaluate(`document.activeElement.matches('[data-duplicate-mark-trigger=source]')`), true);
});

test('duplicate marker quick-create rechecks capacity and fields after a clean panel receives new data', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  await evaluate(`(async () => {
    const { SMART_DOCUMENT_LIMITS } = await import('/core/smart-document.js');
    const { fields } = sample.tables[0];
    for (let i = fields.length; i < SMART_DOCUMENT_LIMITS.fields - 2; i++) fields.push({ id:'extra_'+i, title:'字段 '+i, type:'text' });
    await reopen();
  })()`);
  await openDuplicateMarkPicker(evaluate);
  const create = `document.querySelector('[data-duplicate-mark-menu]:not([hidden]) [data-duplicate-mark-create]')`;
  assert.equal(await evaluate(`${create}.disabled`), false);
  assert.equal(await evaluate('editor.isDirty()'), false);
  await evaluate(`(() => {
    const next = editor.getDocument();
    next.tables[0].fields.push({ id:'external', title:'并行新增字段', type:'text' });
    editor.acknowledge(next);
  })()`);
  assert.equal(await evaluate('editor.getDocument().tables[0].fields.length'), 99);
  await evaluate(`${create}.click()`);
  assert.equal(await evaluate(`document.querySelector('[name=duplicateMarkSourceFieldId]').value`), '');
  assert.equal(await evaluate(`${create}.disabled`), true);
  assert.equal(await evaluate(`Boolean(document.querySelector('[data-duplicate-mark-option=external]'))`), true);
});

test('accumulation configures grouping and a second basis from the field center', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send, shot } = await setup(t);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const picker = key => `[data-accumulation-field=${key}]`;
  const trigger = key => `${picker(key)} [data-accumulation-trigger]`;
  const option = (key, id) => `${picker(key)} [data-accumulation-option=${id}]`;
  const visiblePickers = `(() => [...document.querySelectorAll('[data-accumulation-trigger]')]
    .filter(button => button.getClientRects().length && !button.closest('details:not([open])'))
    .map(button => [button.getAttribute('aria-label').split('，')[0], button.querySelector('[data-accumulation-current] > span:last-child').textContent.trim()]))()`;
  const choose = async (key, id) => { await click(trigger(key)); await click(option(key, id)); };
  const options = key => evaluate(`[...${find(picker(key))}.querySelectorAll('[data-accumulation-option]')].map(item => item.dataset.accumulationOption)`);
  await evaluate(`(async () => {
    sample.tables[0].fields.push(
      { id:'money', title:'金额', type:'currency' }, { id:'serial', title:'自增编号', type:'numbering' },
      { id:'custom', title:'拼接编号', type:'numbering', numberingFormat:{ mode:'custom', parts:[{ type:'sequence', digits:3 }] } },
      { id:'created', title:'录入时间', type:'createdAt' },
    );
    sample.tables[0].records = [
      {id:'a',values:{title:'甲后',status:'待办',amount:20,start:'2026-11-08',end:'2026-11-10'}},
      {id:'b',values:{title:'甲前',status:'待办',amount:5,start:'2026-11-08',end:'2026-11-09'}},
      {id:'c',values:{title:'甲早',status:'待办',amount:10,start:'2026-11-07',end:'2026-11-15'}},
      {id:'d',values:{title:'乙',status:'完成',amount:4,start:'2026-11-06',end:'2026-11-15'}},
    ];
    await reopen();
  })()`);
  await click('[data-action=field-add]');
  await click('[data-field-center-toggle]');
  await click('[data-field-center-category="实用工具"]');
  assert.equal(await evaluate(`${find('[data-field-center-type=accumulation]')}?.getClientRects().length ?? 0`), 1);
  await click('[data-field-center-type=accumulation]');
  await evaluate(`${find('[name=title]')}.value = '累计数量'`);
  assert.deepEqual(await evaluate(visiblePickers), [
    ['选择累加的数值', '请选择'], ['选择累加的依据', '请选择'], ['选择分类字段', '请选择'], ['选择第2个累加依据', '请选择'],
  ]);
  await click(trigger('valueFieldId'));
  assert.deepEqual(await options('valueFieldId'), ['amount', 'money']);
  await click(option('valueFieldId', 'amount'));
  await evaluate(`${find('[data-panel-form]')}.requestSubmit()`);
  assert.match(await evaluate(`${find('[data-panel-error]')}.textContent`), /累加的依据/);
  await click(trigger('indexFieldId'));
  assert.deepEqual(await options('indexFieldId'), ['start', 'end', 'serial', 'created']);
  assert.match(await evaluate(`${find(`${picker('indexFieldId')} [data-accumulation-create]`)}.textContent`), /快速创建空白字段/);
  await click(option('indexFieldId', 'start'));
  assert.equal(await evaluate(`${find('[data-panel-error]')}.textContent`), '');
  await click(trigger('indexFieldId'));
  assert.equal(await evaluate(`${find(option('indexFieldId', 'start'))}.getAttribute('aria-checked')`), 'true');
  const escape = { key:'Escape', code:'Escape', windowsVirtualKeyCode:27 };
  await send('Input.dispatchKeyEvent', { ...escape, type:'keyDown' });
  await send('Input.dispatchKeyEvent', { ...escape, type:'keyUp' });
  assert.equal(await evaluate(`${find(trigger('indexFieldId'))}.getAttribute('aria-expanded')`), 'false');
  assert.equal(await evaluate(`document.activeElement === ${find(trigger('indexFieldId'))}`), true);
  await click(trigger('indexFieldId'));
  await click(`${picker('indexFieldId')} [data-accumulation-clear]`);
  assert.match(await evaluate(`${find(trigger('indexFieldId'))}.textContent`), /请选择/);
  await choose('indexFieldId', 'start');
  await choose('groupFieldId', 'status');
  await send('Emulation.setDeviceMetricsOverride', { width:375, height:690, deviceScaleFactor:1, mobile:false });
  await evaluate(`${find(trigger('secondaryIndexFieldId'))}.scrollIntoView({ block:'center' })`);
  await click(trigger('secondaryIndexFieldId'));
  assert.deepEqual(await options('secondaryIndexFieldId'), ['end', 'serial', 'created']);
  const menu = `${picker('secondaryIndexFieldId')} [data-accumulation-menu]`;
  assert.equal(await evaluate(`(() => {
    const bounds = ${find(menu)}.getBoundingClientRect();
    return bounds.width > 200 && bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight;
  })()`), true);
  await shot('smart-accumulation-mobile-picker');
  const point = await evaluate(`(() => { const { x, y, width, height } = ${find(option('secondaryIndexFieldId', 'end'))}.getBoundingClientRect(); return { x:x+width/2, y:y+height/2 }; })()`);
  await send('Input.dispatchMouseEvent', { type:'mousePressed', ...point, button:'left', clickCount:1 });
  await send('Input.dispatchMouseEvent', { type:'mouseReleased', ...point, button:'left', clickCount:1 });
  assert.equal(await evaluate(`${find('[name=secondaryIndexFieldId]')}.value`), 'end');
  await send('Emulation.setDeviceMetricsOverride', { width:1440, height:950, deviceScaleFactor:1, mobile:false });
  await shot('smart-accumulation-settings');
  await evaluate(`${find('[data-panel-form]')}.requestSubmit()`);
  const field = await evaluate(`editor.getDocument().tables[0].fields.find(field => field.type === 'accumulation')`);
  assert.deepEqual(field.accumulationSettings, { valueFieldId:'amount', indexFieldId:'start', groupFieldId:'status', secondaryIndexFieldId:'end' });
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('tr[data-record-row] td:last-child button')].map(cell => Number(cell.textContent.trim()))`), [35,15,10,4]);
  assert.equal(await evaluate(`document.querySelector('[data-cell-field="${field.id}"]')`), null);
  assert.deepEqual(await evaluate(`editor.getDocument().tables[0].records.map(row => row.values[${JSON.stringify(field.id)}])`), [null,null,null,null]);
  await click(`th[data-field-id="${field.id}"] [data-action=field-edit]`);
  assert.deepEqual(await evaluate(visiblePickers), [
    ['选择累加的数值', '数量'], ['选择累加的依据', '开始日期'], ['选择分类字段', '状态'], ['选择第2个累加依据', '结束日期'],
  ]);
  assert.deepEqual(await evaluate(`['valueFieldId','indexFieldId','groupFieldId','secondaryIndexFieldId'].map(name => ${find('[data-panel-form]')}.elements[name].value)`), ['amount','start','status','end']);
  await click(trigger('indexFieldId'));
  await evaluate('editor.setEditable(false)');
  assert.equal(await evaluate(`${find(trigger('indexFieldId'))}.disabled`), true);
  assert.equal(await evaluate(`${find(trigger('indexFieldId'))}.getAttribute('aria-expanded')`), 'false');
});

test('accumulation quick-creates a date only when the field settings are confirmed', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const openAndDraft = async () => {
    await click('[data-action=field-add]');
    await click('[data-field-center-toggle]');
    await click('[data-field-center-category="实用工具"]');
    await click('[data-field-center-type=accumulation]');
    await evaluate(`${find('[name=title]')}.value = '累计数量'`);
    await click('[data-accumulation-field=valueFieldId] [data-accumulation-trigger]');
    await click('[data-accumulation-option=amount]');
    await click('[data-accumulation-field=indexFieldId] [data-accumulation-trigger]');
    await click('[data-accumulation-create]');
    return evaluate(`${find('[data-panel-form]')}.elements.indexFieldId.value`);
  };
  const countFields = () => evaluate('editor.getDocument().tables[0].fields.length');
  const initial = await countFields();
  const cancelled = await openAndDraft();
  assert.ok(cancelled);
  assert.equal(await countFields(), initial);
  const exported = await evaluate(`(async () => {
    const create = URL.createObjectURL;
    let draft;
    URL.createObjectURL = blob => { draft = blob; return create.call(URL, blob); };
    try {
      ${find('[data-panel-form] [data-action=export-json]')}.click();
      return draft && JSON.parse(await draft.text());
    } finally { URL.createObjectURL = create; }
  })()`);
  assert.equal(exported.format, 'wenshu-smart-draft');
  assert.deepEqual(exported.drafts.panel.draftFields, [{ id: cancelled, type: 'date', title: '累加日期' }]);
  assert.equal(exported.document.tables[0].fields.length, initial);
  await click('[data-panel-form] [data-action=panel-cancel]');
  const date = await openAndDraft();
  await evaluate(`${find('[data-panel-form]')}.requestSubmit()`);
  assert.equal(await countFields(), initial + 2);
  const fields = await evaluate('editor.getDocument().tables[0].fields');
  assert.equal(fields.find(field => field.id === date)?.type, 'date');
  assert.equal(fields.find(field => field.type === 'accumulation').accumulationSettings.indexFieldId, date);
  assert.equal(fields.some(field => field.id === cancelled), false);
  await click('[data-action=undo]');
  assert.equal(await countFields(), initial);
});

test('record detail fills the editor and retains focus, navigation and edits', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const menu = '[data-record-row=a] [data-action=record-menu]';
  const toggle = '.sd-record-detail [data-action=detail-fullscreen]';
  const click = selector => h.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const open = async () => {
    await click(menu);
    await click('.sd-panel [data-action=record-detail]');
  };
  const escape = async () => {
    await h.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await h.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  };
  const geometry = () => h.evaluate(`(() => {
    const editor = document.querySelector('.sd-editor'), detail = editor.querySelector('.sd-record-detail');
    const panel = detail.getBoundingClientRect(), canvas = editor.getBoundingClientRect();
    return { top: panel.top - canvas.top, width: canvas.width - panel.width, color: getComputedStyle(detail).backgroundColor };
  })()`);

  await open();
  assert.ok((await geometry()).width > 500, 'record detail starts as a side panel');
  assert.equal(await h.evaluate(`document.querySelector('${toggle}')?.getAttribute('aria-pressed')`), 'false');
  await h.evaluate(`(() => {
    const input = document.querySelector('.sd-record-detail [data-cell-field=title]');
    input.value = '全屏草稿';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await click(toggle);
  const expanded = await geometry();
  assert.ok(expanded.top <= 1 && expanded.width <= 2, 'full screen fills the editor');
  assert.equal(expanded.color, 'rgb(255, 255, 255)');
  assert.equal(await h.evaluate(`document.querySelector('.sd-record-detail [data-cell-field=title]').value`), '全屏草稿');
  assert.equal(await h.evaluate(`document.activeElement === document.querySelector('${toggle}')`), true);
  await h.evaluate(`document.querySelector('.sd-record-detail footer [data-action=record-menu]').focus()`);
  await h.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  await h.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  assert.equal(await h.evaluate(`document.activeElement.dataset.action`), 'detail-prev');
  await click('.sd-record-detail [data-action=detail-next]');
  assert.equal(await h.evaluate(`document.querySelector('.sd-record-detail [data-cell-field=title]').value`), '第二条');
  assert.equal(await h.evaluate(`document.activeElement.dataset.action`), 'detail-next');
  assert.equal(await h.evaluate(`document.querySelector('${toggle}').getAttribute('aria-pressed')`), 'true');
  await click('.sd-record-detail [data-action=detail-prev]');
  assert.equal(await h.evaluate(`document.querySelector('.sd-record-detail [data-cell-field=title]').value`), '全屏草稿');
  await escape();
  assert.equal(await h.evaluate(`document.activeElement === document.querySelector('${toggle}')`), true);
  assert.ok((await geometry()).width > 500, 'Escape restores the side panel');

  await h.send('Emulation.setDeviceMetricsOverride', { width: 370, height: 640, deviceScaleFactor: 1, mobile: false });
  await click(toggle);
  assert.ok((await geometry()).top <= 1, 'narrow editor detail covers the top bar when expanded');
  await click('.sd-record-detail [data-action=detail-close]');
  assert.equal(await h.evaluate(`document.querySelector('.sd-record-detail')`), null);
  assert.equal(await h.evaluate(`document.activeElement === document.querySelector('${menu}')`), true);
  await open();
  assert.equal(await h.evaluate(`document.querySelector('${toggle}').getAttribute('aria-pressed')`), 'false');
  await h.evaluate('await reopen(false)');
  await open();
  await click(toggle);
  assert.equal(await h.evaluate(`document.querySelector('.sd-record-detail [data-action=detail-apply]')`), null);
  assert.ok((await geometry()).top <= 1, 'read-only editor also expands');
});

test('automatic-task grid centers the bell and details keep the status label', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(() => {
    const table = sample.tables[0];
    table.fields.push(
      { id: 'owner', title: '联系人', type: 'contact' },
      { id: 'reminder', title: '到期通知', type: 'automation', automationSettings: {
        trigger: 'dueDate', triggerFieldId: 'start', contactFieldId: 'owner', executeTime: 34200,
      } },
    );
    const owner = [{ id: 'sample-contact', name: '测试联系人' }];
    Object.assign(table.records[0].values, { start: '2000-01-02T18:45:00', owner });
    Object.assign(table.records[1].values, { start: '2099-01-02', owner });
    table.records.push({ id: 'c', values: { title: '无日期', owner } }, { id: 'd', values: { title: '无联系人', start: '2000-01-02' } });
    return reopen();
  })()`);
  const statuses = selector => h.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map(item => [item.dataset.automationStatus, item.textContent.trim()])`);
  const compact = selector => h.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].every(status => {
    const icon = status.querySelector('svg').getBoundingClientRect();
    const cell = status.closest('td').getBoundingClientRect();
    return status.querySelector('span').offsetWidth <= 1 && Math.abs(icon.left + icon.width / 2 - (cell.left + cell.width / 2)) <= 2;
  })`);
  const values = [['expired', '已过期 · 未启用'], ['pending', '尚未到期 · 未启用'], ['inactive', '未生效'], ['inactive', '未生效']];
  assert.deepEqual(await statuses('#app [data-smart-grid] [data-automation-status]'), values);
  assert.equal(await compact('#app [data-smart-grid] [data-automation-status]'), true);
  assert.match(await h.evaluate(`document.querySelector('#app [data-record-row=a] [data-automation-status]').dataset.automationDescription`), /2000-01-02 09:30:00.*未连接通知服务/u);
  assert.equal(await h.evaluate(`!!document.querySelector('#app [data-cell-field=reminder]')`), false);
  await h.evaluate(`(() => {
    document.querySelector('#app [data-record-row=a] [data-action=record-menu]').click();
    document.querySelector('#app [data-panel-form] [data-action=record-detail]').click();
  })()`);
  assert.deepEqual(await statuses('#app .sd-record-detail [data-automation-status]'), [['expired', '已过期 · 未启用']]);
  assert.equal(await h.evaluate(`document.querySelector('#app .sd-record-detail [data-automation-status] > span').offsetWidth > 1`), true);
  await h.evaluate(`(() => {
    document.querySelector('#app [data-action=detail-close]').click();
    document.querySelector('#app [data-select-view=form]').click();
    showReader();
  })()`);
  assert.equal(await h.evaluate(`!!document.querySelector('#app [data-record-form] [data-form-field=reminder]')`), false);
  assert.deepEqual(await statuses('#reader [data-smart-grid] [data-automation-status]'), values);
  assert.equal(await compact('#reader [data-smart-grid] [data-automation-status]'), true);
  await h.evaluate(`document.querySelector('#reader [data-record-row=a] [data-action=record-detail]').click()`);
  assert.deepEqual(await statuses('#reader .sd-reader-detail [data-automation-status]'), [['expired', '已过期 · 未启用']]);
  await h.evaluate(`(() => { delete sample.tables[0].fields.at(-1).automationSettings.executeTime; return reopen(); })()`);
  assert.deepEqual(await statuses('#app [data-smart-grid] [data-automation-status]'), values);
  assert.match(await h.evaluate(`document.querySelector('#app [data-record-row=a] [data-automation-status]').dataset.automationDescription`), /2000-01-02 18:45:00.*未连接通知服务/u);
  assert.match(await h.evaluate(`document.querySelector('#app [data-record-row=b] [data-automation-status]').dataset.automationDescription`), /到期日期 2099-01-02。.*未连接通知服务/u);
});


test('automatic-task status identifies conditions that cannot be read from saved data', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const table = sample.tables[0];
    const settings = { trigger:'dueDate', triggerFieldId:'start', contactFieldId:'owner', enabled:true };
    table.fields.push(
      { id:'owner', title:'负责人', type:'contact' },
      { id:'foreign', title:'外部货品', type:'recordLink', recordLinkSettings:{ tableId:'catalog', sourceResourceId:'remote', multiple:true } },
      { id:'outside', title:'外部品名', type:'lookup', lookupSettings:{
        source:'relation', linkFieldId:'foreign', targetFieldId:'name', aggregation:'Origin',
      } },
      { id:'note', title:'本表备注', type:'text' },
      { id:'reminder', title:'外部条件提醒', type:'automation',
        automationSettings:{ ...settings, conditions:[{ fieldId:'outside', operator:'empty' }] } },
      { id:'local_reminder', title:'本表条件提醒', type:'automation',
        automationSettings:{ ...settings, conditions:[{ fieldId:'note', operator:'empty' }] } },
    );
    Object.assign(table.records[0].values, { start:'2099-01-01', foreign:['item'], owner:[{ id:'sample', name:'合成成员' }] });
    await reopen(true, {
      listNotifications:async () => ({ notices:[], unread:0 }),
      markNotificationRead:async () => ({ notices:[], unread:0 }),
    });
  })()`);
  const assertStatuses = async container => {
    const items = await h.evaluate(`[...document.querySelectorAll(${JSON.stringify(container + ' [data-automation-status]')})]
      .map(item => [item.dataset.automationStatus,item.textContent.trim(),item.dataset.automationDescription])`);
    assert.deepEqual(items.map(([state,label]) => [state,label]), [
      ['inactive','未生效'], ['pending',
        container.startsWith('#reader') ? '尚未到期 · 未连接' : '尚未到期'],
    ]);
    assert.match(items[0][2], /无法从已保存的数据读取「外部品名」/u);
  };
  await assertStatuses('#app [data-record-row=a]');
  await h.evaluate(`(() => {
    document.querySelector('#app [data-record-row=a] [data-action=record-menu]').click();
    document.querySelector('#app [data-panel-form] [data-action=record-detail]').click();
  })()`);
  await assertStatuses('#app .sd-record-detail');
  await h.evaluate('showReader()');
  await assertStatuses('#reader [data-record-row=a]');
  await h.evaluate(`document.querySelector('#reader [data-record-row=a] [data-action=record-detail]').click()`);
  await assertStatuses('#reader .sd-reader-detail');
});

test('connected change and checkbox tasks use an icon in record details with a focusable explanation', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  await evaluate(`(async () => {
    const table = sample.tables[0];
    const task = (id, trigger, triggerFieldId) => ({ id, title:id, type:'automation',
      automationSettings:{ trigger, triggerFieldId, contactFieldId:'owner', enabled:true } });
    table.fields.push({ id:'owner', title:'负责人', type:'contact' },
      { id:'confirmed', title:'通知审批人', type:'checkbox' },
      task('check_task', 'checked', 'confirmed'), task('change_task', 'updated', 'title'));
    const owner = [{ id:'sample', name:'合成成员' }];
    Object.assign(table.records[0].values, { confirmed:true, owner });
    Object.assign(table.records[1].values, { confirmed:false, owner });
    table.records.push({ id:'c', values:{ title:'缺少收件人' } });
    window.detailInbox = {
      listNotifications:async () => ({ notices:[], unread:0 }),
      markNotificationRead:async () => ({ notices:[], unread:0 }),
    };
  })()`);
  const taskInDetail = state => `#app .sd-record-detail [data-automation-status=${state}]`;
  for (const editable of [true, false]) {
    await evaluate(`reopen(${editable}, detailInbox)`);
    await evaluate("editor.selectView('gallery')");
    for (const [record, state, description] of [
      ['a', 'active', /已启用/], ['b', 'waiting', /待勾选/], ['c', 'awaiting-recipient', /请填写「负责人」/],
    ]) {
      await evaluate(`document.querySelector('#app [data-card-record=${record}] [data-action=record-detail]').click()`);
      const status = `document.querySelector(${JSON.stringify(taskInDetail(state))})`;
      const appearance = await evaluate(`(() => {
        const node = ${status}, label = node.querySelector('span');
        return [node.querySelector('svg').getBoundingClientRect().width,
          label.offsetWidth, getComputedStyle(label).clipPath];
      })()`);
      assert.deepEqual(appearance, [15, 1, 'inset(50%)'], `${state} should show just the bell in record details`);
      await evaluate(`(() => { const node = ${status}; node.scrollIntoView({block:'nearest'}); node.focus(); })()`);
      assert.match(await evaluate("document.querySelector('#app .sd-automation-status-tip:popover-open')?.textContent"), description);
      await evaluate("document.querySelector('#app .sd-record-detail [data-action=detail-close]').click()");
    }
  }
  assert.equal(await evaluate('persisted.length'), 0);
});

test('automatic-task indicator distinguishes due readiness and exposes status by hover or keyboard without writing', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.find(field => field.id === 'start').title = '审批 <截止> 日';
    table.fields.push({id:'owner',title:'值班 "负责人" & 替补',type:'contact'},
      {id:'reminder',title:'到期任务',type:'automation', automationSettings:{
        trigger:'dueDate',triggerFieldId:'start',contactFieldId:'owner',enabled:true,
      }},
      {id:'disabled_reminder',title:'关闭任务',type:'automation', automationSettings:{
        trigger:'dueDate',triggerFieldId:'start',contactFieldId:'owner',enabled:false,
      }});
    const owner=[{id:'sample',name:'合成成员'}];
    Object.assign(table.records[0].values,{start:'2099-01-02',end:'2099-01-03',owner});
    Object.assign(table.records[1].values,{start:'2000-01-02',end:'2000-01-03',owner});
    table.records.push({id:'c',values:{title:'缺日期',owner}}, {id:'d',values:{title:'缺日期及联系人'}});
    table.views.find(view=>view.type==='gantt').options.hiddenFieldIds=[];
    window.inboxOptions={
      listNotifications:async()=>({notices:[],unread:0}),
      markNotificationRead:async()=>({notices:[],unread:0}),
    };
    await reopen(true,inboxOptions);
  })()`);
  const selector = '#app [data-record-row=a] [data-automation-status]';
  const report = selector => h.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map(item=>[
    item.dataset.automationStatus,item.dataset.automationAvailability,item.textContent.trim(),item.querySelector('svg')&&getComputedStyle(item.querySelector('svg')).color,
  ])`);
  const [enabled,disabled] = await report(selector);
  assert.deepEqual(enabled.slice(0,3), ['pending','active','尚未到期']);
  assert.deepEqual(disabled.slice(0,3), ['pending','disabled','尚未到期 · 未启用']);
  assert.notEqual(enabled[3],disabled[3]);
  assert.deepEqual((await report('#app [data-record-row=b] [data-automation-status]'))[0].slice(0,3), ['expired','expired','已过期']);
  assert.deepEqual((await report('#app [data-record-row=c] [data-automation-status]'))[0].slice(0,3), ['inactive','inactive','未生效']);
  assert.match(await h.evaluate("document.querySelector('#app [data-record-row=c] [data-automation-status]').getAttribute('aria-description')"), /请填写「审批 <截止> 日」。/u);

  await h.send('Page.bringToFront');
  const point = await h.evaluate(`(() => {
    const node=document.querySelector(${JSON.stringify(selector)});
    node.scrollIntoView({block:'nearest',inline:'center'});
    const bounds=node.getBoundingClientRect();
    const x=Math.floor(bounds.left+Math.min(10,bounds.width/2)), y=Math.floor(bounds.top+bounds.height/2);
    if(!node.contains(document.elementFromPoint(x,y))) throw Error('鼠标必须命中任务状态');
    return {x,y};
  })()`);
  await h.send('Input.dispatchMouseEvent', {type:'mouseMoved',...point});
  const tip = '#app .sd-automation-status-tip:popover-open';
  assert.match(await h.evaluate(`document.querySelector('${tip}')?.textContent`), /到期日期 2099-01-02.*络简收件箱/);
  assert.equal(await h.evaluate(`(() => {
    const r=document.querySelector('${tip}').getBoundingClientRect();
    return r.width>0&&r.height>0&&r.x>=0&&r.right<=innerWidth&&r.y>=0&&r.bottom<=innerHeight;
  })()`),true);
  await h.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
  assert.equal(await h.evaluate(`Boolean(document.querySelector('${tip}'))`),false);
  await h.evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
  assert.match(await h.evaluate(`document.querySelector('${tip}')?.textContent`),/尚未到期|到期日期/);
  await h.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await h.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  assert.equal(await h.evaluate(`Boolean(document.querySelector('${tip}'))`),false);
  await h.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  assert.match(await h.evaluate(`document.querySelector('${tip}')?.textContent`), /到期日期 2099-01-02/);
  await h.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await h.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  assert.equal(await h.evaluate(`Boolean(document.querySelector('${tip}'))`),false);
  await h.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  await h.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  assert.match(await h.evaluate(`document.querySelector('${tip}')?.textContent`), /到期日期 2099-01-02/);
  assert.equal(await h.evaluate('persisted.length'),0);

  for (const view of ['kanban','gallery','gantt']) {
    await h.evaluate(`editor.selectView('${view}')`);
    const states = await report('#app [data-automation-status]');
    assert.ok(states.some(([state,availability])=>state==='pending'&&availability==='active'),view);
    assert.ok(states.some(([state,availability])=>state==='expired'&&availability==='expired'),view);
    assert.ok(states.some(([,availability])=>availability==='disabled'),view);
  }
  assert.equal(await h.evaluate('editor.save()'),true);
  await h.evaluate('reopen(false,inboxOptions)');
  assert.deepEqual((await report(selector))[0].slice(0,3),['pending','active','尚未到期']);
  assert.equal(await h.evaluate("Boolean(document.querySelector('#app [data-automation-status][data-write],#app [data-cell-field=reminder]'))"),false);
  await h.send('Emulation.setDeviceMetricsOverride',{width:375,height:720,deviceScaleFactor:1,mobile:false});
  await h.evaluate(`(() => {
    const status=document.querySelector(${JSON.stringify(selector)});
    status.scrollIntoView({inline:'center',block:'nearest'});
    status.focus();
  })()`);
  assert.equal(await h.evaluate(`(() => {
    const tooltip=document.querySelector('${tip}');
    if(!tooltip) return false;
    const rect=tooltip.getBoundingClientRect();
    return rect.left>=8 && rect.right<=innerWidth-7 && rect.top>=8 && rect.bottom<=innerHeight-7;
  })()`),true);
  await h.evaluate(`document.querySelector(${JSON.stringify(selector)}).blur()`);
  await h.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
  const bell = await h.evaluate(`(() => {
    const bounds = document.querySelector(${JSON.stringify(selector)}).querySelector('svg').getBoundingClientRect();
    return {x:Math.round(bounds.left + bounds.width / 2),y:Math.round(bounds.top + bounds.height / 2)};
  })()`);
  await h.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[bell]});
  await h.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  assert.match(await h.evaluate(`document.querySelector('${tip}')?.textContent`), /到期日期 2099-01-02/);
  await h.send('Emulation.setTouchEmulationEnabled',{enabled:false});
  await h.evaluate('reopen()');
  assert.equal(await h.evaluate(`Boolean(document.querySelector('${tip}'))`),false);
  await h.send('Emulation.setDeviceMetricsOverride',{width:1440,height:950,deviceScaleFactor:1,mobile:false});
  assert.deepEqual((await report(selector))[0].slice(0,3),['pending','unavailable','尚未到期 · 未连接']);
  await h.evaluate('showReader()');
  assert.deepEqual((await report('#reader [data-record-row=a] [data-automation-status]'))[0].slice(0,3), ['pending','unavailable','尚未到期 · 未连接']);
  await h.evaluate("document.querySelector('#reader [data-record-row=d] [data-automation-status]').focus()");
  assert.match(await h.evaluate("document.querySelector('#reader .sd-automation-status-tip:popover-open')?.textContent"),
    /请填写「审批 <截止> 日」和「值班 "负责人" & 替补」。.*未连接通知服务/u);
  assert.deepEqual(await h.evaluate('sample.tables[0].records.map(record => record.values.reminder)'),[null,null,null,null]);
});

test('reminder conditions use hidden fields and current formula results in editor and read-only views', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push(
      { id: 'owner', title: '负责人', type: 'contact' },
      { id: 'weight', title: '计算权重', type: 'formula', formula: '[amount] * 2' },
      { id: 'reminder', title: '到期通知', type: 'automation', automationSettings: {
        trigger: 'dueDate', triggerFieldId: 'start', contactFieldId: 'owner', conditions: [
          { fieldId: 'status', operator: 'eq', value: '完成' },
          { fieldId: 'weight', operator: 'gte', value: 5 },
        ],
      } },
    );
    for (const record of table.records) Object.assign(record.values, {
      start: '2099-01-02', end: '2099-01-03', owner: [{ id: 'owner', name: '测试负责人' }],
    });
    for (const view of table.views.filter(view => view.type !== 'form')) view.options.hiddenFieldIds = ['status', 'weight'];
    await reopen();
    showReader();
  })()`);
  const report = selector => h.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map(status => status.dataset.automationStatus)`);
  for (const host of ['#app', '#reader']) {
    assert.deepEqual(await report(`${host} [data-record-row] [data-automation-status]`), ['filtered', 'pending']);
  }
  assert.equal(await h.evaluate(`!!document.querySelector('#app th[data-field-id=status], #app th[data-field-id=weight]')`), false);
  await h.evaluate(`document.querySelector('#reader [data-record-row=a] [data-action=record-detail]').click()`);
  assert.deepEqual(await report('#reader .sd-reader-detail [data-automation-status]'), ['filtered']);
  await h.evaluate(`(() => {
    document.querySelector('#app [data-record-row=a] [data-action=record-menu]').click();
    document.querySelector('#app [data-panel-form] [data-action=record-detail]').click();
  })()`);
  assert.deepEqual(await report('#app .sd-record-detail [data-automation-status]'), ['filtered']);
  const change = (id, value) => h.evaluate(`(() => {
    const input = document.querySelector('#app .sd-record-detail [data-cell-field=${id}]');
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#app [data-action=detail-apply]').click();
  })()`);
  await change('status', '完成');
  assert.match(await h.evaluate(`document.querySelector('#app .sd-record-detail [data-automation-status]').dataset.automationDescription`), /计算权重/);
  await change('amount', '3');
  assert.deepEqual(await report('#app .sd-record-detail [data-automation-status]'), ['pending']);
  assert.deepEqual(await report('#app [data-record-row] [data-automation-status]'), ['pending', 'pending']);
  await h.evaluate(`await editor.selectView('gantt')`);
  assert.deepEqual(await report('#app [data-gantt-record-row] [data-automation-status]'), ['pending', 'pending']);
  await h.evaluate(`await editor.selectView('kanban')`);
  assert.deepEqual(await report('#app [data-card-record] [data-automation-status]'), ['pending', 'pending']);
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.deepEqual(await h.evaluate(`sample.tables[0].records.map(record => record.values.reminder)`), [null, null]);
});

test('embedded readers can expand record detail to the viewport and return to the record', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.send('Emulation.setDeviceMetricsOverride', { width: 370, height: 640, deviceScaleFactor: 1, mobile: false });
  const open = '#reader [data-record-row=a] [data-action=record-detail]';
  const toggle = '.sd-reader-detail [data-action=detail-fullscreen]';
  await h.evaluate(`(() => { showReader(); document.querySelector('${open}').click(); })()`);
  assert.equal(await h.evaluate(`document.querySelector('${toggle}')?.getAttribute('aria-pressed')`), 'false');
  await h.evaluate(`document.querySelector('${toggle}').click()`);
  assert.deepEqual(await h.evaluate(`(() => {
    const panel = document.querySelector('.sd-reader-detail'), { x, y, width, height } = panel.getBoundingClientRect();
    return [x, y, width === document.documentElement.clientWidth, height, getComputedStyle(panel).backgroundColor];
  })()`), [0, 0, true, 640, 'rgb(255, 255, 255)']);
  await h.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await h.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  assert.equal(await h.evaluate(`document.querySelector('${toggle}').getAttribute('aria-pressed')`), 'false');
  await h.evaluate(`document.querySelector('${toggle}').click()`);
  await h.evaluate(`document.querySelector('.sd-reader-detail [data-reader-detail-close]').click()`);
  assert.equal(await h.evaluate(`document.activeElement === document.querySelector('${open}')`), true);
});

test('ID fields show province, birthday and sex in the entry hint and reject invalid dates', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const synthetic = '11000020000229018X';
  await h.evaluate(`document.querySelector('[data-action=field-add]').click()`);
  await h.evaluate(`document.querySelector('[data-field-type-toggle]').click()`);
  assert.equal(await h.evaluate(`document.querySelector('[data-choose-type=idCard]')?.textContent.includes('身份证')`), true);
  await h.evaluate(`document.querySelector('[data-choose-type=idCard]').click()`);
  assert.deepEqual(await h.evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    return [form.elements.unique.checked, form.querySelector('[data-default-setting]').hidden];
  })()`), [true, true]);
  await h.evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    form.elements.title.value = '测试身份证';
    form.requestSubmit();
  })()`);
  const field = await h.evaluate(`editor.getDocument().tables[0].fields.find(field => field.type === 'idCard')`);
  assert.equal(field.unique, true);
  const grid = `[data-cell-record=a][data-cell-field=${field.id}]`;
  const set = (selector, value) => h.evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    input.focus();
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await set(grid, '110000300202280013');
  assert.match(await h.evaluate(`document.querySelector('[data-id-card-feedback]:popover-open').textContent`), /北京.*生日无效/s);
  assert.equal(await h.evaluate('await editor.save()'), false);
  assert.match(await h.evaluate(`document.querySelector('[data-smart-status]').textContent`), /生日无效/);
  await set(grid, synthetic.toLowerCase());
  assert.match(await h.evaluate(`document.querySelector('[data-id-card-feedback]:popover-open').textContent`), /北京.*2000-02-29.*女/s);
  assert.doesNotMatch(await h.evaluate(`document.querySelector('[data-id-card-feedback]:popover-open').textContent`), /110000/);
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.equal(await h.evaluate(`persisted.at(-1).tables[0].records[0].values['${field.id}']`), synthetic);
  await h.evaluate(`document.querySelector('[data-select-view=form]').click()`);
  await set('[data-form-field=title]', '虚构测试');
  await set(`[data-form-field=${field.id}]`, synthetic);
  await h.evaluate(`document.querySelector('[data-record-form]').requestSubmit()`);
  assert.match(await h.evaluate(`document.querySelector('[data-form-error]').textContent`), /不能重复/);
  await set(`[data-form-field=${field.id}]`, '110000200002290016');
  await h.evaluate(`document.querySelector('[data-record-form]').requestSubmit()`);
  assert.equal(await h.evaluate(`editor.getDocument().tables[0].records.length`), 3);
  assert.equal(await h.evaluate(`document.querySelector('[data-id-card-feedback]:popover-open') === null`), true);
});

test('phone fields expose repeat validation and let invalid grid or form entries be corrected', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const synthetic = `179${'0'.repeat(8)}`;
  await h.evaluate(`document.querySelector('[data-action=field-add]').click()`);
  await h.evaluate(`document.querySelector('[data-field-type-toggle]').click()`);
  assert.equal(await h.evaluate(`document.querySelector('[data-choose-type=phone]')?.textContent.includes('电话')`), true);
  await h.evaluate(`document.querySelector('[data-choose-type=phone]').click()`);
  assert.deepEqual(await h.evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    return [form.elements.unique.checked, form.querySelector('[data-default-setting]').hidden];
  })()`), [true, true]);
  await h.evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    form.elements.title.value = '测试电话';
    form.requestSubmit();
  })()`);
  const field = await h.evaluate(`editor.getDocument().tables[0].fields.find(field => field.type === 'phone')`);
  assert.equal(field.unique, true);
  const grid = `[data-cell-record=a][data-cell-field=${field.id}]`;
  const set = (selector, value) => h.evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    input.focus();
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await set(grid, '179');
  assert.deepEqual(await h.evaluate(`(() => {
    const input = document.querySelector('${grid}');
    return [input.type, input.inputMode, input.parentElement.querySelector('[data-phone-progress]').textContent];
  })()`), ['tel', 'numeric', '3/11']);
  assert.equal(await h.evaluate('await editor.save()'), false);
  assert.match(await h.evaluate(`document.querySelector('[data-smart-status]').textContent`), /11 位/);
  assert.equal(await h.evaluate(`document.querySelector('${grid}').value`), '179');
  await set(grid, synthetic);
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.equal(await h.evaluate(`persisted.at(-1).tables[0].records[0].values['${field.id}']`), synthetic);
  await h.evaluate(`document.querySelector('[data-select-view=form]').click()`);
  await set('[data-form-field=title]', '虚构测试');
  await set(`[data-form-field=${field.id}]`, synthetic);
  await h.evaluate(`document.querySelector('[data-record-form]').requestSubmit()`);
  assert.match(await h.evaluate(`document.querySelector('[data-form-error]').textContent`), /不能重复/);
  await set(`[data-form-field=${field.id}]`, `179${'0'.repeat(7)}1`);
  await h.evaluate(`document.querySelector('[data-record-form]').requestSubmit()`);
  assert.equal(await h.evaluate(`editor.getDocument().tables[0].records.length`), 3);
});

test('email cells offer WPS-domain completion and render mail links in editor, reader and details', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'mail', title: '邮箱', type: 'email' });
    sample.tables[0].records[0].values.mail = 'original@example.com';
    await reopen();
  })()`);
  const link = '#app [data-record-row=a] a.sd-email-link';
  assert.equal(await h.evaluate(`document.querySelector('${link}').getAttribute('href')`), 'mailto:original@example.com');
  await h.evaluate(`(() => {
    document.querySelector('#app [data-record-row=a] [data-email-edit]').click();
    const input = document.querySelector('#app [data-cell-record=a][data-cell-field=mail]');
    input.value = 'tester+lab';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.deepEqual(await h.evaluate(`Array.from(document.querySelectorAll('[data-email-suggestion]'), option => option.textContent)`),
    ['tester+lab@qq.com', 'tester+lab@163.com', 'tester+lab@139.com']);
  await h.evaluate(`(() => {
    const input = document.querySelector('#app [data-cell-record=a][data-cell-field=mail]');
    for (const key of ['ArrowDown', 'ArrowDown', 'Enter']) input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('${link}').getAttribute('href')`), 'mailto:tester%2Blab@163.com');
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.equal(await h.evaluate(`sample.tables[0].records[0].values.mail`), 'tester+lab@163.com');
  await h.evaluate(`(() => { showReader(); document.querySelector('#reader [data-record-row=a] [data-action=record-detail]').click(); })()`);
  assert.equal(await h.evaluate(`document.querySelector('#reader [data-reader-detail] a.sd-email-link').textContent`), 'tester+lab@163.com');
  await h.evaluate(`document.querySelector('#app [data-select-view=form]').click()`);
  await h.evaluate(`(() => {
    const input = document.querySelector('#app [data-form-field=mail]');
    input.focus(); input.value = 'new@q'; input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-email-suggestion]').click();
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('#app [data-form-field=mail]').value`), 'new@qq.com');
});

test('multi-select grid copies stay linked across saved edits, row paste, selection, export and narrow reading', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id: 'tags', title: '标签', type: 'multiSelect', options: ['A', 'B'] });
    table.records[0].values.tags = ['B', 'A'];
    table.records[1].values.tags = ['A'];
    table.records.push({ id: 'c', values: { title: '仅 B 组', amount: 7, tags: ['B'] } }, { id: 'd', values: { title: '没有标签', amount: 11 } });
    await reopen();
    document.querySelector('#app [data-action=field-menu][data-field-id=tags]').click();
  })()`);
  await h.evaluate(`document.querySelector('[data-menu-choice=group]').click()`);
  const rows = `Array.from(document.querySelectorAll('#app tbody [data-record-row]'), row => row.dataset.recordRow)`;
  assert.deepEqual(await h.evaluate(rows), ['a', 'b', 'a', 'c', 'd']);
  await h.evaluate(`(() => {
    const copies = document.querySelectorAll('#app [data-cell-record=a][data-cell-field=amount]');
    copies[1].value = '9';
    copies[1].dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  const amounts = `Array.from(document.querySelectorAll('#app [data-cell-record=a][data-cell-field=amount]'), input => input.value)`;
  assert.deepEqual(await h.evaluate(amounts), ['9', '9']);
  assert.equal(await h.evaluate('persisted[0].tables[0].records.length'), 4);
  await h.evaluate(`(() => {
    const data = new DataTransfer();
    data.setData('text/plain', '15\\n17');
    document.querySelectorAll('#app [data-cell-record=a][data-cell-field=amount]')[1].dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  })()`);
  assert.deepEqual(await h.evaluate(`Object.fromEntries(editor.getDocument().tables[0].records.map(record => [record.id, record.values.amount]))`), { a: 15, b: 5, c: 17, d: 11 });
  assert.deepEqual(await h.evaluate(amounts), ['15', '15']);
  assert.match(await h.evaluate(`document.querySelector('#app [data-smart-summary]').textContent`), /4 条.*合计 48/);
  await h.evaluate(`document.querySelectorAll('#app [data-select-record=a]')[1].click()`);
  assert.deepEqual(await h.evaluate(`Array.from(document.querySelectorAll('#app [data-select-record=a]'), input => input.checked)`), [true, true]);
  assert.match(await h.evaluate(`document.querySelector('#app .sd-selectionbar').textContent`), /已选择 1 条/);
  await h.evaluate(`document.querySelector('#app [data-select-all]').click()`);
  assert.match(await h.evaluate(`document.querySelector('#app .sd-selectionbar').textContent`), /已选择 4 条/);
  await h.evaluate(`(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copiedText = text; } } });
    document.querySelector('#app [data-action=copy-selected]').click();
  })()`);
  assert.equal(await h.evaluate(`copiedText.split('\\n').length`), 4);
  assert.equal(await h.evaluate(`copiedText.split('第一条').length - 1`), 1);
  await h.evaluate(`(() => {
    const createUrl = URL.createObjectURL;
    URL.createObjectURL = blob => { window.exportedCsv = blob.text(); return createUrl(blob); };
    HTMLAnchorElement.prototype.click = () => {};
    document.querySelector('#app [data-action=export]').click();
  })()`);
  await h.evaluate(`document.querySelector('#app [data-action=export-csv]').click()`);
  const csv = await h.evaluate('await exportedCsv');
  assert.equal(csv.split('\r\n').length, 5);
  assert.equal(csv.split('第一条').length - 1, 1);
  await h.evaluate(`document.querySelector('#app [data-action=panel-cancel]').click()`);
  await h.evaluate(`document.querySelectorAll('#app [data-record-row=a] [data-action=record-menu]')[1].click()`);
  await h.evaluate(`document.querySelector('#app [data-panel-form] [data-action=record-detail]').click()`);
  await h.evaluate(`document.querySelector('#app [data-action=detail-next]').click()`);
  assert.equal(await h.evaluate(`document.querySelector('#app .sd-record-detail [data-cell-field=title]').dataset.cellRecord`), 'b');
  await h.evaluate(`document.querySelector('#app [data-action=detail-next]').click()`);
  assert.equal(await h.evaluate(`document.querySelector('#app .sd-record-detail [data-cell-field=title]').dataset.cellRecord`), 'c');
  await h.evaluate(`document.querySelector('#app [data-action=detail-close]').click()`);
  await h.evaluate(`document.querySelector('#app [data-action=groups]').click()`);
  await h.evaluate(`document.querySelector('#app [data-action=collapse-all]').click()`);
  assert.deepEqual(await h.evaluate(rows), []);
  await h.evaluate(`document.querySelector('#app [data-action=groups]').click()`);
  await h.evaluate(`document.querySelector('#app [data-action=expand-all]').click()`);
  assert.deepEqual(await h.evaluate(rows), ['a', 'b', 'a', 'c', 'd']);
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate(`document.head.insertAdjacentHTML('beforeend', '<meta name="viewport" content="width=device-width, initial-scale=1">')`);
  await h.send('Emulation.setDeviceMetricsOverride', { width: 420, height: 760, deviceScaleFactor: 1, mobile: true });
  assert.equal(await h.evaluate(`matchMedia('(max-width: 500px)').matches`), true);
  await h.evaluate('showReader()');
  assert.equal(await h.evaluate(`document.querySelectorAll('#reader [data-record-row=a]').length`), 2);
  await h.evaluate(`document.querySelectorAll('#reader [data-group-toggle]')[1].click()`);
  assert.equal(await h.evaluate(`document.querySelectorAll('#reader [data-record-row=a]').length`), 1);
  await h.evaluate(`(() => {
    const search = document.querySelector('#reader [data-reader-search]');
    search.value = '仅 B 组'; search.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('#reader [data-group-toggle]').getAttribute('aria-expanded')`), 'false');
  assert.match(await h.evaluate(`document.querySelector('#reader [data-reader-count]').textContent`), /1 \/ 4 条/);
});

test('parent record field can be added, links to the parent in both grids, and stays outside the form', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const table = sample.tables[0];
    table.records[1].parentId = 'a';
    table.records.push({ id: 'c', parentId: 'b', values: { title: '下一级' } });
    await reopen();
    document.querySelector('[data-action=field-add]').click();
  })()`);
  await h.evaluate(`(() => {
    document.querySelector('[data-field-type-toggle]').click();
    document.querySelector('[data-choose-type=parentRecord]').click();
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('[data-default-setting]').hidden`), true);
  assert.equal(await h.evaluate(`document.querySelector('[data-panel-form]').elements.type.value`), 'parentRecord');
  await h.evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    form.elements.title.value = '父记录';
    form.requestSubmit();
  })()`);
  const id = await h.evaluate(`editor.getDocument().tables[0].fields.find(field => field.type === 'parentRecord').id`);
  assert.equal(await h.evaluate(`document.querySelector('[data-record-row=c] [data-record-table-id=t][data-record-id=b]').textContent`), '第二条');
  await h.evaluate(`document.querySelector('[data-record-row=c] [data-record-table-id=t][data-record-id=b]').click()`);
  assert.equal(await h.evaluate(`document.querySelector('.sd-record-detail [data-cell-record=b][data-cell-field=title]').value`), '第二条');
  assert.equal(await h.evaluate(`document.querySelector('.sd-record-detail [data-record-table-id=t][data-record-id=a]').textContent`), '第一条');
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate(`(() => { showReader(); document.querySelector('#reader [data-record-row=c] [data-record-id=b]').click(); })()`);
  assert.equal(await h.evaluate(`document.querySelector('#reader [data-reader-detail] button[data-record-id=a]').textContent`), '第一条');
  await h.evaluate(`document.querySelector('#app [data-select-view=form]').click()`);
  assert.equal(await h.evaluate(`!!document.querySelector('#app [data-smart-form]')`), true);
  assert.equal(await h.evaluate(`document.querySelector('#app [data-form-field="${id}"]')`), null);
  assert.equal(await h.evaluate(`sample.tables[0].records.find(record => record.id === 'c').values[${JSON.stringify(id)}]`), null);
});

test('grid row drag reparents a branch without changing record order and rejects cycles or excess depth', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const table = sample.tables[0];
    table.records[1].parentId = 'a';
    table.records.push({ id: 'target', values: { title: '新父记录', start: '2026-11-10' } });
    for (let level = 1; level <= 4; level++) {
      table.records.push({ id: 'depth_' + level, parentId: level === 1 ? 'target' : 'depth_' + (level - 1), values: { title: '第 ' + level + ' 层', start: '2026-11-11' } });
    }
    await reopen();
  })()`);
  assert.equal(await h.evaluate(`!!document.querySelector('[data-parent-drag]')`), false);
  await h.evaluate(`(() => {
    document.querySelector('[data-action=child-records]').click();
    document.querySelector('[data-menu-choice=toggle-child-records]').click();
  })()`);
  const point = selector => h.evaluate(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)});
    if (!node) return null;
    const box = node.getBoundingClientRect();
    return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
  })()`);
  const drag = async (source, target, beforeRelease) => {
    const start = await point(`[data-parent-drag=${source}]`), end = await point(`[data-record-row=${target}] td`);
    assert.ok(start && end, 'record handle and target row are present');
    await h.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...start });
    await h.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...start });
    await h.send('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, ...end });
    assert.equal(await h.evaluate(`document.querySelector('[data-parent-drop-target]')?.dataset.recordRow`), target);
    await beforeRelease?.();
    await h.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', buttons: 0, clickCount: 1, ...end });
  };
  const before = await h.evaluate('editor.getDocument()');
  await drag('a', 'target');
  const records = () => h.evaluate('editor.getDocument().tables[0].records');
  const moved = await records();
  assert.deepEqual(moved.map(record => record.id), before.tables[0].records.map(record => record.id));
  assert.equal(moved[0].parentId, 'target');
  assert.equal(moved[1].parentId, 'a');
  assert.deepEqual(await h.evaluate(`Array.from(document.querySelectorAll('[data-record-row]'), row => row.dataset.recordRow).slice(0, 3)`), ['target', 'a', 'b']);
  await h.evaluate(`document.querySelector('[data-action=undo]').click()`);
  assert.deepEqual(await records(), before.tables[0].records);
  await h.evaluate(`document.querySelector('[data-action=redo]').click()`);
  assert.deepEqual(await records(), moved);
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate(`document.querySelector('[data-select-view=gantt]').click()`);
  assert.deepEqual(await h.evaluate(`Array.from(document.querySelectorAll('[data-gantt-record-row]'), row => row.dataset.ganttRecordRow).slice(0, 3)`), ['target', 'a', 'b']);
  await h.evaluate(`document.querySelector('[data-select-view=grid]').click()`);
  await drag('target', 'b');
  assert.match(await h.evaluate(`document.querySelector('[data-smart-status]').textContent`), /循环/);
  assert.deepEqual(await records(), moved);
  await drag('a', 'depth_4');
  assert.match(await h.evaluate(`document.querySelector('[data-smart-status]').textContent`), /最多允许 5 层/);
  assert.deepEqual(await records(), moved);
  await drag('a', 'depth_1', () => h.evaluate('editor.setEditable(false)'));
  assert.equal(await h.evaluate(`!!document.querySelector('[data-parent-drag],[data-parent-drop-target]')`), false);
  assert.deepEqual(await records(), moved);
  assert.equal(await h.evaluate('editor.isDirty()'), false);
});

test('grid reparenting works with touch and clears its target when the gesture is canceled', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`document.head.insertAdjacentHTML('beforeend', '<meta name="viewport" content="width=device-width, initial-scale=1">')`);
  await h.send('Emulation.setDeviceMetricsOverride', { width: 420, height: 760, deviceScaleFactor: 1, mobile: true });
  await h.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await h.evaluate(`(() => {
    document.querySelector('[data-action=child-records]').click();
    document.querySelector('[data-menu-choice=toggle-child-records]').click();
  })()`);
  const points = await h.evaluate(`(() => {
    const center = selector => {
      const { left, top, width, height } = document.querySelector(selector).getBoundingClientRect();
      return { x: Math.round(left + Math.min(width / 2, 18)), y: Math.round(top + height / 2), id: 1 };
    };
    return { start: center('[data-parent-drag=b]'), end: center('[data-record-row=a] td') };
  })()`);
  const begin = async () => {
    await h.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [points.start] });
    await h.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [points.end] });
    assert.equal(await h.evaluate(`document.querySelector('[data-parent-drop-target]')?.dataset.recordRow`), 'a');
  };
  await begin();
  await h.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  assert.equal(await h.evaluate(`!!document.querySelector('[data-parent-drop-target]')`), false);
  assert.equal(await h.evaluate(`editor.getDocument().tables[0].records[1].parentId ?? null`), null);
  await begin();
  await h.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  assert.equal(await h.evaluate(`editor.getDocument().tables[0].records[1].parentId`), 'a');
  assert.equal(await h.evaluate(`!!document.querySelector('[data-parent-drop-target]')`), false);
});

test('child branches fold across grid and Gantt, retain totals, and expose inline child creation', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const table = sample.tables[0];
    const [parent, child] = table.records;
    child.parentId = 'a';
    table.records = [
      { id: 'c', parentId: 'b', values: { title: '下一级', amount: 3, start: '2026-11-10' } },
      { id: 'd', values: { title: '独立记录', amount: 4, start: '2026-11-11' } },
      child, parent,
    ];
    await reopen();
    window.gridIds = () => [...document.querySelectorAll('#app [data-record-row]')].map(row => row.dataset.recordRow);
    window.ganttIds = () => [...document.querySelectorAll('#app [data-gantt-record-row]')].map(row => row.dataset.ganttRecordRow);
  })()`);
  assert.deepEqual(await h.evaluate('gridIds()'), ['d', 'a', 'b', 'c']);
  await h.evaluate(`document.querySelector('#app [data-child-toggle=a]').click()`);
  assert.deepEqual(await h.evaluate('gridIds()'), ['d', 'a']);
  assert.equal(await h.evaluate('document.activeElement.dataset.childToggle'), 'a');
  assert.match(await h.evaluate(`document.querySelector('#app [data-smart-summary]').textContent`), /合计 14/);
  assert.equal(await h.evaluate('editor.isDirty()'), false);
  await h.evaluate(`(() => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', '10\\n11');
    document.querySelector('#app [data-cell-record=d][data-cell-field=amount]').dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  })()`);
  assert.deepEqual(await h.evaluate(`Object.fromEntries(editor.getDocument().tables[0].records.map(record => [record.id, record.values.amount]))`), { a: 11, b: 5, c: 3, d: 10 });
  await h.evaluate(`document.querySelector('#app [data-select-all]').click()`);
  assert.match(await h.evaluate(`document.querySelector('#app .sd-selectionbar').textContent`), /已选择 2 条/);
  await h.evaluate(`document.querySelector('#app [data-select-view=gantt]').click()`);
  assert.deepEqual(await h.evaluate('ganttIds()'), ['d', 'a']);
  await h.evaluate(`document.querySelector('#app [data-child-toggle=a]').click()`);
  assert.deepEqual(await h.evaluate('ganttIds()'), ['d', 'a', 'b', 'c']);
  await h.evaluate(`document.querySelector('#app [data-select-view=grid]').click()`);
  assert.deepEqual(await h.evaluate('gridIds()'), ['d', 'a', 'b', 'c']);
  assert.equal(await h.evaluate(`document.querySelector('#app .sd-child-add')`), null);
  await h.evaluate(`document.querySelector('#app [data-action=child-records]').click()`);
  assert.deepEqual(await h.evaluate(`(() => {
    const trigger = document.querySelector('#app [data-action=child-records]');
    const control = document.querySelector('#app [role=menuitemcheckbox]');
    return [trigger.getAttribute('aria-expanded'), control?.textContent,
      control?.getAttribute('aria-checked'), document.activeElement === control,
      Boolean(document.querySelector('#app .sd-child-add'))];
  })()`), ['true', '支持添加子记录', 'false', true, false]);
  const escape = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 };
  await h.send('Input.dispatchKeyEvent', { ...escape, type: 'keyDown' });
  await h.send('Input.dispatchKeyEvent', { ...escape, type: 'keyUp' });
  assert.equal(await h.evaluate('document.activeElement.dataset.action'), 'child-records');
  await h.evaluate(`(() => {
    document.activeElement.click();
    document.querySelector('#app [data-menu-choice=toggle-child-records]').click();
  })()`);
  assert.equal(await h.evaluate("document.querySelector('#app [role=menuitemcheckbox]').getAttribute('aria-checked')"), 'true');
  await h.evaluate(`document.querySelector('#app [data-menu-choice=toggle-child-records]').click()`);
  assert.equal(await h.evaluate("document.querySelector('#app [role=menuitemcheckbox]').getAttribute('aria-checked')"), 'false');
  assert.equal(await h.evaluate(`document.querySelector('#app .sd-child-add')`), null);
  await h.evaluate(`document.querySelector('#app [data-menu-choice=toggle-child-records]').click()`);
  await h.send('Input.dispatchKeyEvent', { ...escape, type: 'keyDown' });
  await h.send('Input.dispatchKeyEvent', { ...escape, type: 'keyUp' });
  assert.equal(await h.evaluate("document.querySelector('#app [data-action=child-records]').getAttribute('aria-expanded')"), 'false');
  await h.evaluate(`document.querySelector('#app [data-record-row=d] .sd-child-add').click()`);
  assert.equal(await h.evaluate(`editor.getDocument().tables[0].records.find(record => record.parentId === 'd').parentId`), 'd');
  await h.evaluate(`(() => { showReader(); document.querySelector('#reader [data-child-toggle=a]').click(); })()`);
  assert.equal(await h.evaluate(`!!document.querySelector('#reader [data-record-row=b]')`), false);
  await h.evaluate(`(() => { const select = document.querySelector('#reader [data-reader-view]'); select.value = 'gantt'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  assert.equal(await h.evaluate(`!!document.querySelector('#reader [data-gantt-record-row=b]')`), false);
  await h.evaluate(`document.querySelector('#reader [data-child-toggle=a]').click()`);
  assert.equal(await h.evaluate(`!!document.querySelector('#reader [data-gantt-record-row=b]')`), true);
});

test('parent record details open children, support the I shortcut and preserve the hierarchy on reopen', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate, send } = await setup(t);
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id: 'parent', title: '父记录', type: 'parentRecord' });
    table.records[1].parentId = 'a';
    table.records.push({ id: 'c', parentId: 'b', values: { title: '下一级' } });
    await reopen();
    window.nameInput = () => document.querySelector('#app .sd-record-detail [data-cell-field=title]');
    window.childLinks = (root = '#app') => [...document.querySelectorAll(root + ' [data-action=detail-child-open]')]
      .map(control => [control.dataset.recordId, control.textContent.trim()]);
    window.tap = selector => document.querySelector(selector).click();
    window.openParent = root => {
      const row = document.querySelector(root + ' [data-record-row=b]');
      row.querySelector('[data-action=record-detail][data-record-id=a]').click();
    };
    window.setName = value => {
      const input = nameInput();
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const app = document.querySelector('#app');
    window.editorDialog = document.createElement('dialog');
    app.before(editorDialog);
    editorDialog.append(app);
    editorDialog.showModal();
    tap('#app [data-action=child-records]');
    tap('#app [data-menu-choice=toggle-child-records]');
    openParent('#app');
  })()`);
  assert.deepEqual(await evaluate('childLinks()'), [['b', '第二条']]);
  await evaluate(`tap('#app [data-action=detail-child-open][data-record-id=b]')`);
  assert.equal(await evaluate('nameInput().value'), '第二条');
  assert.deepEqual(await evaluate('childLinks()'), [['c', '下一级']]);
  await evaluate(`tap('#app .sd-record-detail [data-action=detail-close]')`);
  assert.equal(await evaluate('document.activeElement.dataset.recordId'), 'b');
  assert.equal(await evaluate('nameInput().value'), '第一条');
  await evaluate(`nameInput().focus()`);
  const key = { key: 'i', code: 'KeyI', windowsVirtualKeyCode: 73 };
  await send('Input.dispatchKeyEvent', { ...key, type: 'keyDown', text: 'i' });
  await send('Input.dispatchKeyEvent', { ...key, type: 'keyUp' });
  assert.equal(await evaluate('editor.getDocument().tables[0].records.length'), 3);
  await evaluate(`(() => {
    setName('更新的父记录');
    document.querySelector('#app .sd-record-detail [data-action=detail-close]').focus();
  })()`);
  await send('Input.dispatchKeyEvent', { ...key, type: 'keyDown', text: 'i' });
  await send('Input.dispatchKeyEvent', { ...key, type: 'keyUp' });
  const child = await evaluate('editor.getDocument().tables[0].records.find(record => record.parentId === "a" && record.id !== "b")?.id');
  assert.ok(child);
  assert.equal(await evaluate('document.activeElement.dataset.cellRecord'), child);
  await evaluate(`(() => { setName('新子记录'); tap('#app .sd-record-detail [data-action=detail-close]'); })()`);
  assert.equal(await evaluate('nameInput().value'), '更新的父记录');
  assert.deepEqual(await evaluate('childLinks()'), [[child, '新子记录'], ['b', '第二条']]);
  await evaluate('editor.setEditable(false)');
  assert.equal(await evaluate(`Boolean(document.querySelector('#app [data-action=detail-child-add]:enabled'))`), false);
  assert.deepEqual(await evaluate('childLinks()'), [[child, '新子记录'], ['b', '第二条']]);
  await evaluate('editor.setEditable(true)');
  assert.equal(await evaluate('await editor.save()'), true);
  await evaluate(`(async () => {
    editorDialog.close();
    editorDialog.before(document.querySelector('#app'));
    editorDialog.remove();
    await reopen();
    showReader();
    openParent('#reader');
  })()`);
  assert.deepEqual(await evaluate(`childLinks('#reader')`), [[child, '新子记录'], ['b', '第二条']]);
  assert.equal(await evaluate(`document.querySelector('#reader [data-action=detail-child-add]')`), null);
  await evaluate(`tap('#reader [data-action=detail-child-open][data-record-id=b]')`);
  assert.deepEqual(await evaluate(`childLinks('#reader')`), [['c', '下一级']]);
  await evaluate(`tap('#reader [data-reader-detail-close]')`);
  assert.equal(await evaluate('document.activeElement.dataset.recordId'), 'b');
});

test('record links open the selected record in editor and reader details', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async()=>{
    const table = sample.tables[0];
    table.fields.push({id:'link',title:'前置任务',type:'recordLink'});
    table.records[0].values.link=['b'];
    table.records[1].values.link=['a'];
    await reopen();
  })()`);
  assert.equal(await h.evaluate('document.querySelector(".sd-record-detail") === null'), true);
  await h.evaluate(`document.querySelector('#app [data-record-row=a] [data-record-id=b]').click()`);
  assert.equal(await h.evaluate(`document.querySelector('.sd-record-detail [data-cell-record=b][data-cell-field=title]').value`), '第二条');
  await h.evaluate(`document.querySelector('.sd-record-detail button[data-record-id=a]').click()`);
  assert.equal(await h.evaluate(`document.querySelector('.sd-record-detail [data-cell-record=a][data-cell-field=link]').value`), 'b');
  await h.evaluate(`(() => {
    const input = document.querySelector('.sd-record-detail [data-cell-record=a][data-cell-field=link]');
    input.value = 'b, a';
    input.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.deepEqual(await h.evaluate('persisted[0].tables[0].records[0].values.link'), ['b','a']);
  await h.evaluate(`(() => { showReader(); document.querySelector('#reader [data-record-row=a] button[data-record-id=b]').click(); })()`);
  assert.match(await h.evaluate(`document.querySelector('#reader [data-reader-detail]').textContent`), /第二条/);
  await h.evaluate(`document.querySelector('#reader [data-reader-detail] button[data-record-id=a]').click()`);
  assert.match(await h.evaluate(`document.querySelector('#reader [data-reader-detail] p').textContent`), /第一条/);
});

test('association picker preserves stored IDs when canceling or dismissing a pending choice with Escape', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'link', title: '前置任务', type: 'recordLink' });
    await reopen();
    document.querySelector('[data-record-row=a] [data-action=record-link-pick]').click();
  })()`);
  assert.deepEqual(await h.evaluate(`Array.from(document.querySelectorAll('[data-panel-form] footer button'), button => button.textContent.trim())`),
    ['＋ 添加记录', '取消', '确定']);
  await h.evaluate(`(() => {
    const search = document.querySelector('[data-record-link-search]');
    search.value = '第二条';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-record-link-option=b]').click();
    document.querySelector('[data-panel-form]').requestSubmit();
  })()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.deepEqual(await h.evaluate('persisted[0].tables[0].records[0].values.link'), ['b']);
  assert.match(await h.evaluate(`document.querySelector('[data-record-row=a] [data-record-id=b]').textContent`), /第二条/);
  await h.evaluate(`document.querySelector('[data-record-row=a] [data-action=record-link-pick]').click()`);
  await h.evaluate(`(() => {
    document.querySelector('[data-record-link-option=a]').click();
    document.querySelector('[data-panel-form] [data-action=panel-cancel]').click();
  })()`);
  assert.deepEqual(await h.evaluate('editor.getDocument().tables[0].records[0].values.link'), ['b']);
  const trigger = '[data-record-row=a] [data-action=record-link-pick]';
  const candidate = '[data-record-link-option=a]';
  await h.evaluate(`document.querySelector('${trigger}').click()`);
  await h.evaluate(`(() => {
    document.querySelector('${candidate}').click();
    document.querySelector('[data-record-link-search]').focus();
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('${candidate}').checked`), true);
  await h.send('Input.dispatchKeyEvent', { type:'keyDown', key:'Escape', windowsVirtualKeyCode:27 });
  await h.send('Input.dispatchKeyEvent', { type:'keyUp', key:'Escape', windowsVirtualKeyCode:27 });
  assert.equal(await h.evaluate("Boolean(document.querySelector('[data-record-link-search]'))"), false);
  assert.equal(await h.evaluate(`document.activeElement === document.querySelector('${trigger}')`), true);
  assert.deepEqual(await h.evaluate('editor.getDocument().tables[0].records[0].values.link'), ['b']);
  await h.evaluate(`document.querySelector('${trigger}').click()`);
  assert.equal(await h.evaluate(`document.querySelector('${candidate}').checked`), false);
});

test('association chips, picker and linked list use computed primary names even in an aliased source view', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const owner = sample.tables[0];
    const links = { tableId: 'catalog', multiple: true };
    owner.fields.push(
      { id: 'plain', title: '手动关联', type: 'recordLink', recordLinkSettings: links },
      { id: 'scoped', title: '视图关联', type: 'recordLink', recordLinkSettings: { ...links, viewId: 'named' } },
      { id: 'paired', title: '双向关联', type: 'recordLink', recordLinkSettings: { ...links, reciprocalFieldId: 'reverse' } },
      { id: 'automatic', title: '自动关联', type: 'recordLink', recordLinkSettings: {
        ...links, mode: 'automatic', rules: [{ targetFieldId: 'cost', currentFieldId: 'amount' }],
      } },
    );
    Object.assign(owner.records[0].values, { plain: ['item'], scoped: ['item'], paired: ['item'] });
    sample.tables.push({ id: 'catalog', title: '物料目录', fields: [
      { id: 'primary', title: '主编码', type: 'formula', formula: 'CONCAT("产品-", [code])' },
      { id: 'name', title: '物料名称', type: 'text' }, { id: 'code', title: '编码', type: 'text' },
      { id: 'cost', title: '金额', type: 'number' },
      { id: 'alternate', title: '视图别名', type: 'formula', formula: 'CONCAT("别名-", [name])' },
      { id: 'reverse', title: '关联任务', type: 'recordLink', recordLinkSettings: {
        tableId: 't', multiple: true, reciprocalFieldId: 'paired',
      } },
    ], records: [
      { id: 'item', values: { name: '皮带', code: 'A01', cost: 2, reverse: ['a'] } },
      { id: 'candidate', values: { name: '滑轮', code: 'A02', cost: 7 } },
    ], views: [
      { id: 'all_catalog', title: '目录', type: 'grid' },
      { id: 'named', title: '别名视图', type: 'grid', options: { titleFieldId: 'alternate' } },
    ] });
    await reopen();
    showReader();
  })()`);
  const chipLabels = root => h.evaluate(`[...document.querySelectorAll('${root} [data-record-row=a] [data-record-table-id=catalog][data-record-id=item]')].map(item => item.textContent)`);
  for (const root of ['#app', '#reader']) {
    assert.deepEqual(await chipLabels(root), ['产品-A01', '产品-A01', '产品-A01', '产品-A01']);
    await h.evaluate(`document.querySelector('${root} [data-record-row=a] [data-action=record-link-preview][data-field-id=scoped]').click()`);
    assert.equal(await h.evaluate(`document.querySelector('[data-linked-records-row=item] td').textContent`), '产品-A01');
    assert.equal(await h.evaluate(`document.querySelector('[data-linked-records-open=item]').closest('th')?.scope`), 'row');
    assert.equal(await h.evaluate(`document.querySelector('[data-linked-records-column]').dataset.linkedRecordsColumn`), 'primary');
    await h.evaluate(`document.querySelector('[data-linked-records-close]').click()`);
  }
  const openPicker = field => h.evaluate(`document.querySelector('#app [data-record-row=a] [data-action=record-link-pick][data-field-id=${field}]').click()`);
  const pickerLabel = () => h.evaluate(`document.querySelector('[data-record-link-row=candidate]').cells[1].textContent`);
  await openPicker('scoped');
  assert.equal(await pickerLabel(), '产品-A02');
  assert.equal(await h.evaluate(`document.querySelector('[data-record-link-column]').dataset.recordLinkColumn`), 'primary');
  assert.equal(await h.evaluate(`document.querySelector('[data-record-link-source-view]').textContent`), '别名视图');
  await h.evaluate(`document.querySelector('[data-panel-form] [data-action=panel-cancel]').click()`);
  await openPicker('plain');
  assert.equal(await pickerLabel(), '产品-A02');
  await h.evaluate(`(() => {
    document.querySelector('[data-record-link-add-record]').click();
    const form = document.querySelector('[data-record-link-create-dialog][open] form');
    form.querySelector('[data-record-create-field=name]').value = '齿轮';
    form.querySelector('[data-record-create-field=code]').value = 'B02';
    form.requestSubmit();
  })()`);
  const newId = await h.evaluate(`editor.getDocument().tables[1].records.at(-1).id`);
  assert.deepEqual(await h.evaluate(`(() => {
    const row = document.querySelector('[data-record-link-row="${newId}"]');
    return [row.cells[1].textContent, row.querySelector('[data-record-link-option]').checked];
  })()`), ['产品-B02', true]);
  await h.evaluate(`document.querySelector('[data-panel-form]').requestSubmit()`);
  assert.equal(await h.evaluate(`document.querySelector('#app [data-record-row=a] [data-record-table-id=catalog][data-record-id="${newId}"]').textContent`), '产品-B02');
});

test('the default association picker inherits a named view’s visible columns without losing its row filters or saved links', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const owner = sample.tables[0];
    const link = { tableId: 'vendors', multiple: true };
    owner.fields.push(
      { id: 'scoped', title: '在售供应商', type: 'recordLink', recordLinkSettings: { ...link, viewId: 'suppliers' } },
      { id: 'explicit', title: '指定列', type: 'recordLink', recordLinkSettings: { ...link, viewId: 'suppliers', displayFieldIds: ['note'] } },
      { id: 'unscoped', title: '全部供应商', type: 'recordLink', recordLinkSettings: link },
    );
    owner.records[0].values.scoped = ['historical'];
    sample.tables.push({ id: 'vendors', title: '供应商目录', fields: [
      { id: 'name', title: '名称', type: 'text' },
      { id: 'area', title: '地区', type: 'text' },
      { id: 'code', title: '供应商编码', type: 'text' },
      { id: 'note', title: '内部备注', type: 'text' },
      { id: 'live', title: '在售', type: 'checkbox' },
      { id: 'rank', title: '展示优先级', type: 'number' },
    ], records: [
      { id: 'south', values: { name: '甲供应商', area: '华南', code: 'SUP-001', note: '内部说明甲', live: true, rank: 8 } },
      { id: 'north', values: { name: '乙供应商', area: '华北', code: 'SUP-002', note: '内部说明乙', live: true, rank: 2 } },
      { id: 'historical', values: { name: '历史供应商', area: '华南', code: 'SUP-003', note: '内部说明丙', live: false, rank: 1 } },
      { id: 'inactive', values: { name: '停用供应商', area: '华北', code: 'SUP-004', note: '内部说明丁', live: false, rank: 1 } },
    ], views: [{ id: 'catalog_grid', title: '目录表格', type: 'grid' }, { id: 'suppliers', title: '在售', type: 'grid', options: {
      fieldOrder: ['name', 'rank', 'note', 'code', 'area', 'live'], hiddenFieldIds: ['note', 'live', 'rank'],
      filters: [{ fieldId: 'live', operator: 'eq', value: true }], sorts: [{ fieldId: 'rank', direction: 'asc' }],
    } }] });
    await reopen(true, { relationSourceUrl: ({ table }, viewId) =>
      '/?smartTable=' + table.id + '&smartView=' + (viewId ?? table.views.find(view => view.type === 'grid').id),
    });
  })()`);
  const openPicker = id => h.evaluate(`document.querySelector('#app [data-record-row=a] [data-action=record-link-pick][data-field-id=${id}]').click()`);
  const cancel = () => h.evaluate("document.querySelector('[data-panel-form] [data-action=panel-cancel]').click()");
  const columns = () => h.evaluate("[...document.querySelectorAll('[data-record-link-column]')].map(cell => cell.dataset.recordLinkColumn)");
  const rows = () => h.evaluate("[...document.querySelectorAll('[data-record-link-row]:not([hidden])')].map(row => row.dataset.recordLinkRow)");
  const search = word => h.evaluate(`(() => {
    const input = document.querySelector('[data-record-link-search]');
    input.value = ${JSON.stringify(word)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await openPicker('scoped');
  assert.equal(await h.evaluate("new URL(document.querySelector('[data-record-link-source-open]').href).searchParams.get('smartView')"),
    'catalog_grid', 'The source link opens the table’s default grid');
  assert.deepEqual(await columns(), ['name', 'code', 'area']);
  assert.deepEqual(await rows(), ['north', 'south'], 'saved view filters and sorts still use hidden fields');
  assert.equal(await h.evaluate("!!document.querySelector('[data-record-link-option=historical]')"), false);
  assert.doesNotMatch(await h.evaluate("document.querySelector('[data-record-link-picker]').textContent"), /内部说|内部备注|展示优先级/);
  await search('内部说明乙');
  assert.deepEqual(await rows(), []);
  await search('SUP-002');
  assert.deepEqual(await rows(), ['north']);
  await search('');
  for (const kind of ['filters', 'sorts']) {
    const fields = await h.evaluate(`(() => {
      document.querySelector('[data-record-link-list-toggle=${kind}]').click();
      document.querySelector('[data-record-link-list-add=${kind}]').click();
      return [...document.querySelector('[data-record-link-list-panel=${kind}] [data-record-link-list-field]').options].map(option => option.value);
    })()`);
    assert.deepEqual(fields, ['name', 'code', 'area']);
  }
  await h.evaluate(`(() => {
    document.querySelector('[data-record-link-option=north]').click();
    document.querySelector('[data-panel-form]').requestSubmit();
  })()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.deepEqual(await h.evaluate('editor.getDocument().tables[0].records[0].values.scoped'), ['historical', 'north']);
  await h.evaluate("document.querySelector('#app [data-record-row=a] [data-link-owner-field=scoped][data-record-id=historical]').click()");
  assert.equal(await h.evaluate("new URL(document.querySelector('[data-detail-source-open]').href).searchParams.get('smartView')"),
    'catalog_grid', 'Record detail has the same default-grid destination');
  await h.evaluate("document.querySelector('.sd-record-detail [data-action=detail-close]').click()");
  await openPicker('explicit');
  assert.deepEqual(await columns(), ['name', 'note']);
  assert.match(await h.evaluate("document.querySelector('[data-record-link-row=north]').textContent"), /内部说明乙/);
  await cancel();
  await openPicker('unscoped');
  assert.deepEqual(await columns(), ['name', 'area', 'code', 'note', 'live', 'rank']);
  assert.deepEqual(await rows(), ['south', 'north', 'historical', 'inactive']);
  await cancel();
  await h.evaluate(`(() => {
    document.querySelector('#app [data-record-row=a] [data-action=record-link-preview][data-field-id=scoped]').click();
    const input = document.querySelector('[data-linked-records-search]');
    input.value = 'SUP-002';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const previewAdd = '[data-linked-records-add]';
  const addMore = () => h.evaluate(`document.querySelector('${previewAdd}').click()`);
  const previewSearch = () => h.evaluate("document.querySelector('[data-linked-records-search]')?.value");
  await h.evaluate('editor.setEditable(false)');
  assert.equal(await h.evaluate(`document.querySelector('${previewAdd}').hidden`), true);
  await h.evaluate('editor.setEditable(true)');
  await addMore();
  assert.deepEqual(await rows(), ['south'], 'already linked entries are excluded even when they still match the source view');
  await cancel();
  assert.equal(await previewSearch(), 'SUP-002');
  assert.equal(await h.evaluate(`document.activeElement === document.querySelector('${previewAdd}')`), true);
  await addMore();
  await h.evaluate(`(() => {
    document.querySelector('[data-record-link-option=south]').click();
    document.querySelector('[data-panel-form]').requestSubmit();
  })()`);
  assert.equal(await previewSearch(), 'SUP-002');
  assert.deepEqual(await h.evaluate('editor.getDocument().tables[0].records[0].values.scoped'), ['historical', 'north', 'south']);
  await addMore();
  assert.deepEqual(await rows(), []);
  assert.equal(await h.evaluate("document.querySelector('[data-record-link-empty]').textContent"), '暂无记录可选择');
  await cancel();
  await h.evaluate("document.querySelector('[data-linked-records-close]').click()");
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate('showReader()');
  assert.equal(await h.evaluate("!!document.querySelector('#reader [data-action=record-link-pick]')"), false);
  await h.evaluate("document.querySelector('#reader [data-record-row=a] [data-action=record-link-preview][data-field-id=scoped]').click()");
  assert.equal(await h.evaluate(`!!document.querySelector('#reader ${previewAdd}')`), false);
  assert.deepEqual(await h.evaluate("[...document.querySelectorAll('#reader [data-linked-records-row]')].map(row => row.dataset.linkedRecordsRow)"), ['south', 'north', 'historical']);
});

test('all-record association candidates inherit an unfiltered source grid sort while the linked preview uses source row order', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const owner = sample.tables[0];
    owner.fields.push({ id: 'link', title: '关联物料', type: 'recordLink', recordLinkSettings: { tableId: 'stock', multiple: true } });
    owner.records[0].values.link = ['third', 'first'];
    sample.tables.push({ id: 'stock', title: '物料', fields: [
      { id: 'name', title: '名称', type: 'text' },
      { id: 'rank', title: '排序值', type: 'number' },
      { id: 'alternative', title: '替代品', type: 'recordLink', recordLinkSettings: { tableId: 'stock', multiple: false } },
    ], records: [
      { id: 'first', values: { name: '甲', rank: 1 } },
      { id: 'second', values: { name: '乙', rank: 2 } },
      { id: 'third', values: { name: '丙', rank: 3 } },
    ], views: [{ id: 'grid', title: '物料表格', type: 'grid', options: { autoSort: true, sorts: [{ fieldId: 'rank', direction: 'desc' }] } },
      { id: 'secondary', title: '未排序的第二视图', type: 'grid' }] });
    await reopen();
  })()`);
  const click = selector => h.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const open = () => click('[data-record-row=b] [data-action=record-link-pick][data-field-id=link]');
  const cancel = () => click('[data-panel-form] footer [data-action=panel-cancel]');
  const rows = () => h.evaluate("[...document.querySelectorAll('[data-record-link-row]')].map(row => row.dataset.recordLinkRow)");
  const links = () => h.evaluate("editor.getDocument().tables[0].records[0].values.link");
  const nestedRows = async () => {
    await open();
    await click('[data-record-link-add-record]');
    await click('[data-record-create-link=alternative] [data-record-create-link-pick]');
    const ids = await h.evaluate("[...document.querySelectorAll('[data-record-create-link-dialog] [data-record-link-row]')].map(row => row.dataset.recordLinkRow)");
    await click('[data-record-create-link-dialog] footer [data-record-create-link-cancel]');
    await click('[data-record-link-create-dialog] footer [data-record-create-cancel]');
    await cancel();
    return ids;
  };
  await open();
  assert.deepEqual(await rows(), ['third', 'second', 'first']);
  await cancel();
  assert.deepEqual(await nestedRows(), ['third', 'second', 'first']);
  await h.evaluate("await editor.selectView('form', { tableId:'t' })");
  await click('[data-record-form] [data-action=record-link-pick][data-field-id=link]');
  assert.deepEqual(await rows(), ['third', 'second', 'first']);
  await cancel();
  await h.evaluate("await editor.selectView('grid', { tableId:'t' })");
  await click('[data-record-row=a] [data-action=record-link-preview][data-field-id=link]');
  assert.deepEqual(await h.evaluate("[...document.querySelectorAll('[data-linked-records-row]')].map(row => row.dataset.linkedRecordsRow)"), ['first', 'third']);
  assert.deepEqual(await links(), ['third', 'first']);
  await click('[data-linked-records-close]');
  await h.evaluate(`(async () => {
    sample.tables[1].views[0].options.filters = [{ fieldId: 'rank', operator: 'gt', value: 1 }];
    await reopen();
  })()`);
  await open();
  assert.deepEqual(await rows(), ['first', 'second', 'third']);
  await cancel();
  assert.deepEqual(await nestedRows(), ['first', 'second', 'third']);
  await h.evaluate(`(async () => {
    sample.tables[1].views.pop();
    const options = sample.tables[1].views[0].options;
    delete options.filters;
    options.autoSort = false;
    options.recordOrder = ['second', 'third', 'first'];
    await reopen();
  })()`);
  await open();
  assert.deepEqual(await rows(), ['second', 'third', 'first']);
  await cancel();
  assert.deepEqual(await nestedRows(), ['second', 'third', 'first']);
  await click('[data-record-row=a] [data-action=record-link-preview][data-field-id=link]');
  assert.deepEqual(await h.evaluate("[...document.querySelectorAll('[data-linked-records-row]')].map(row => row.dataset.linkedRecordsRow)"), ['third', 'first']);
  assert.deepEqual(await links(), ['third', 'first']);
});

async function seedViewerScopedAssociations(h) {
  await h.evaluate(`(async () => {
    window.initialViewer = 'wps:'+'a'.repeat(64);
    window.nextViewer = 'wps:'+'b'.repeat(64);
    window.viewerId = initialViewer;
    const options = { filters:[{ fieldId:'assignee', operator:'in', value:{ currentViewer:true } }] };
    const link = { title:'我的来源', type:'recordLink', recordLinkSettings:{ tableId:'work', viewId:'assigned', multiple:true } };
    sample.tables[0].fields.push({ ...link, id:'scoped' }, { id:'new_parent', title:'新建对象', type:'recordLink', recordLinkSettings:{ tableId:'parents', multiple:true } });
    sample.tables.push({ id:'parents', title:'新建对象目录', fields:[{ id:'name', title:'名称', type:'text' }, { ...link, id:'nested' }],
      records:[], views:[{ id:'parents_grid', title:'目录', type:'grid' }] });
    sample.tables.push({ id:'work', title:'工作目录', fields:[{ id:'name', title:'名称', type:'text' }, { id:'assignee', title:'负责人', type:'contact' }],
      records:[{ id:'initial_task', values:{ name:'第一项', assignee:[{ id:initialViewer, name:'同名' }] } },
        { id:'next_task', values:{ name:'第二项', assignee:[{ id:nextViewer, name:'同名' }] } }],
      views:[{ id:'assigned', title:'负责人筛选', type:'grid', options }] });
    const external = { version:1, activeTableId:'work', tables:[structuredClone(sample.tables[2])] };
    sample.tables[0].fields.push({ ...link, id:'external', recordLinkSettings:{ ...link.recordLinkSettings, sourceResourceId:'viewer_source' } });
    sample.tables[0].records[0].values.external = ['initial_task'];
    await reopen(true, { readViewerContactId:()=>viewerId, resolveRelationSource:id=>id==='viewer_source' ? external : undefined });
    window.switchViewer = () => { viewerId = nextViewer; editor.refreshViewer(); };
  })()`);
}

test('an open local association picker checks its saved view again when the current viewer changes', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await seedViewerScopedAssociations(h);
  const pick = '[data-record-row=a] [data-action=record-link-pick][data-field-id=scoped]';
  const click = selector => h.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const submit = () => h.evaluate(`document.querySelector('[data-panel-form]').requestSubmit()`);
  const links = () => h.evaluate(`editor.getDocument().tables[0].records[0].values.scoped`);
  await click(pick);
  await click('[data-record-link-option=initial_task]');
  await h.evaluate('switchViewer()');
  await submit();
  assert.equal(await links(), null);
  assert.match(await h.evaluate(`document.querySelector('[data-panel-error]').textContent`), /新选记录已不符合/u);
  await click('[data-panel-form] [data-action=panel-cancel]');
  await click(pick);
  assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('[data-record-link-row]')].map(row=>row.dataset.recordLinkRow)`), ['next_task']);
  await click('[data-record-link-option=next_task]');
  await submit();
  assert.deepEqual(await links(), ['next_task']);
});

test('a nested draft association checks its saved view again when the current viewer changes', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await seedViewerScopedAssociations(h);
  const create = '[data-record-link-create-dialog] > form';
  const picker = '[data-record-create-link-dialog][open]';
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => h.evaluate(`${find(selector)}.click()`);
  await click('[data-record-row=a] [data-action=record-link-pick][data-field-id=new_parent]');
  await click('[data-record-link-add-record]');
  await click(`${create} [data-record-create-link-pick]`);
  await click(`${picker} [data-record-link-option=initial_task]`);
  await h.evaluate('switchViewer()');
  await h.evaluate(`${find(`${picker} form`)}.requestSubmit()`);
  const draft = find(`${create} [data-record-create-field=nested]`);
  assert.equal(await h.evaluate(`${draft}.value`), '');
  assert.match(await h.evaluate(`${find(`${picker} [role=alert]`)}.textContent`), /新选记录已不符合/u);
  await click(`${picker} [data-record-create-link-cancel]`);
  await click(`${create} [data-record-create-link-pick]`);
  await click(`${picker} [data-record-link-option=next_task]`);
  await h.evaluate(`${find(`${picker} form`)}.requestSubmit()`);
  assert.equal(await h.evaluate(`${draft}.value`), 'next_task');
});

test('open association pickers recheck a saved date view when the day changes', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await seedViewerScopedAssociations(h);
  await h.evaluate(`(async () => {
    const source = sample.tables.find(table => table.id === 'work');
    source.fields.push({ id:'day', title:'日期', type:'date' });
    source.records[0].values.day = '2026-11-26';
    source.records[1].values.day = '2026-11-27';
    source.views[0].options.filters = [{ fieldId:'day', operator:'eq', value:{ relativeDate:'today' } }];
    window.setPickerDay = day => { Date.now = () => Date.parse(day+'T12:00:00+08:00'); };
    setPickerDay('2026-11-26');
    await reopen();
  })()`);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => h.evaluate(`${find(selector)}.click()`);
  const submit = selector => h.evaluate(`${find(selector)}.requestSubmit()`);
  const nested = '[data-record-create-link-dialog][open]';
  const create = '[data-record-link-create-dialog][open]';
  await click('[data-record-row=a] [data-action=record-link-pick][data-field-id=scoped]');
  await click('[data-record-link-option=initial_task]');
  await h.evaluate(`setPickerDay('2026-11-27')`);
  await submit('[data-panel-form]');
  assert.equal(await h.evaluate(`editor.getDocument().tables[0].records[0].values.scoped`), null);
  assert.match(await h.evaluate(`${find('[data-panel-error]')}.textContent`), /新选记录已不符合/u);
  await click('[data-panel-form] [data-action=panel-cancel]');

  await click('[data-record-row=a] [data-action=record-link-pick][data-field-id=new_parent]');
  await click('[data-record-link-add-record]');
  await click(`${create} [data-record-create-link-pick]`);
  await click(`${nested} [data-record-link-option=next_task]`);
  await h.evaluate(`setPickerDay('2026-11-26')`);
  await submit(`${nested} form`);
  assert.equal(await h.evaluate(`${find(`${create} [data-record-create-field=nested]`)}.value`), '');
  assert.match(await h.evaluate(`${find(`${nested} [role=alert]`)}.textContent`), /新选记录已不符合/u);
});

test('an open external source preview refreshes its filter with the current viewer', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await seedViewerScopedAssociations(h);
  const click = selector => h.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const rows = () => h.evaluate(`[...document.querySelectorAll('[data-panel-form] .sd-reader-body [data-record-row]')].map(row=>row.dataset.recordRow)`);
  await click('[data-record-row=a] [data-action=record-link-preview][data-field-id=external]');
  await click('[data-linked-records-source]');
  assert.deepEqual(await rows(), ['initial_task']);
  await h.evaluate('switchViewer()');
  assert.deepEqual(await rows(), ['next_task']);
});

test('association picker shows calculated fields and scrolls to the remaining fields on narrow screens', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 680, deviceScaleFactor: 1, mobile: false });
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'link', title: '供应商', type: 'recordLink', recordLinkSettings: { tableId: 'catalog', multiple: true } });
    sample.tables.push({ id: 'catalog', title: '供应商目录', fields: [
      { id: 'name', title: '供应商名称', type: 'text' },
      { id: 'area', title: '地区', type: 'text' },
      { id: 'code', title: '代码', type: 'text' },
      { id: 'state', title: '状态', type: 'select', options: ['启用', '停用'] },
      { id: 'display', title: '供应商编码', type: 'formula', formula: 'CONCAT("编码-", [code])' },
    ], records: [
      { id: 'vendor_a', values: { name: '甲供应商', area: '华南', code: 'A01', state: '启用' } },
      { id: 'vendor_b', values: { name: '乙供应商', area: '华北', code: 'B02', state: '停用' } },
    ], views: [{ id: 'catalog_grid', title: '目录', type: 'grid' }] });
    await reopen();
    document.querySelector('[data-record-row=a] [data-action=record-link-pick]').click();
  })()`);
  const columns = () => h.evaluate(`[...document.querySelectorAll('[data-record-link-column]')].map(cell => cell.dataset.recordLinkColumn)`);
  assert.deepEqual(await columns(), ['name', 'area', 'code', 'state', 'display']);
  assert.equal(await h.evaluate(`document.querySelector('[data-record-link-row=vendor_a]').cells[5].textContent`), '编码-A01');
  assert.equal(await h.evaluate(`(() => {
    const scroller = document.querySelector('.sd-record-link-records');
    scroller.scrollLeft = scroller.scrollWidth;
    const rect = scroller.getBoundingClientRect();
    const checkbox = scroller.querySelector('[data-record-link-option]').getBoundingClientRect();
    return scroller.scrollLeft > 0 && rect.left >= 0 && rect.right <= innerWidth + 1 && checkbox.left >= rect.left;
  })()`), true);
  await h.shot('smart-association-picker-columns');
  await h.evaluate(`(() => {
    const search = document.querySelector('[data-record-link-search]');
    search.value = '编码-B02';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('[data-record-link-row]:not([hidden])')].map(row => row.dataset.recordLinkRow)`), ['vendor_b']);
  await h.evaluate(`(() => {
    document.querySelector('[data-record-link-option=vendor_b]').click();
    document.querySelector('[data-panel-form]').requestSubmit();
  })()`);
  assert.deepEqual(await h.evaluate(`editor.getDocument().tables[0].records[0].values.link`), ['vendor_b']);
});

test('association picker filters and sorts within the saved scope, retaining choices and temporary rules until close', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'link', title: '供应商', type: 'recordLink', recordLinkSettings: {
      tableId: 'catalog', multiple: true, filter: { mode: 'all', rules: [{ targetFieldId: 'visible', operator: 'eq', value: true }] },
    } });
    sample.tables.push({ id: 'catalog', title: '供应商目录', fields: [
      { id: 'name', title: '名称', type: 'text' }, { id: 'area', title: '地区', type: 'text' },
      { id: 'state', title: '状态', type: 'select', options: ['启用', '停用'] },
      { id: 'cost', title: '单价', type: 'number' }, { id: 'visible', title: '公开', type: 'checkbox' },
    ], records: [
      { id: 'vendor_a', values: { name: '甲供应商', area: '华南', state: '启用', cost: 10, visible: true } },
      { id: 'vendor_b', values: { name: '乙供应商', area: '华北', state: '停用', cost: 75, visible: true } },
      { id: 'vendor_c', values: { name: '丙供应商', area: '华南', state: '启用', cost: 30, visible: true } },
      { id: 'out_of_scope', values: { name: '其他供应商', area: '华南', state: '启用', cost: 100, visible: false } },
    ], views: [{ id: 'catalog_grid', title: '目录', type: 'grid' }] });
    await reopen();
  })()`);
  const picker = '[data-record-row=a] [data-action=record-link-pick][data-field-id=link]';
  const filter = '[data-record-link-list-filter]';
  const sort = '[data-record-link-list-sort]';
  const field = '[data-record-link-list-field]';
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => h.evaluate(`${find(selector)}.click()`);
  const set = (selector, value) => h.evaluate(`(() => {
    const control = ${find(selector)};
    control.value = ${JSON.stringify(value)};
    control.dispatchEvent(new Event('input', { bubbles: true }));
    if (control.isConnected) control.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const rows = () => h.evaluate(`[...document.querySelectorAll('[data-record-link-row]:not([hidden])')].map(row => row.dataset.recordLinkRow)`);
  const selected = () => h.evaluate(`JSON.parse(document.querySelector('[data-record-link-order]').value)`);
  await click(picker);
  const search = '[data-record-link-search]';
  await set(search, '甲供应商华南');
  assert.deepEqual(await rows(), [], 'a search term cannot span two cells');
  await set(search, '华南');
  assert.deepEqual(await rows(), ['vendor_a', 'vendor_c']);
  await set(search, '');
  await click('[data-record-link-option=vendor_a]');
  await click('[data-record-link-list-toggle=filters]');
  await click('[data-record-link-list-add=filters]');
  await set(`${filter} ${field}`, 'state');
  await set(`${filter} [data-record-link-list-operator]`, 'eq');
  await set(`${filter} [data-record-link-list-value]`, '启用');
  assert.deepEqual(await rows(), ['vendor_a', 'vendor_c']);
  await click('[data-record-link-list-add=filters]');
  const second = `${filter} + ${filter}`;
  await set(`${second} ${field}`, 'cost');
  await set(`${second} [data-record-link-list-operator]`, 'gte');
  await set(`${second} [data-record-link-list-value]`, '25');
  assert.deepEqual(await rows(), ['vendor_c']);
  assert.deepEqual(await selected(), ['vendor_a']);
  await h.shot('smart-association-picker-filter');
  await h.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 680, deviceScaleFactor: 1, mobile: false });
  assert.equal(await h.evaluate(`(() => {
    const panel = document.querySelector('[data-record-link-list-panel=filters]');
    const rect = panel.getBoundingClientRect();
    return rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth + 1 && panel.scrollWidth <= panel.clientWidth + 1;
  })()`), true);
  await h.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 950, deviceScaleFactor: 1, mobile: false });
  await set('[data-record-link-list-mode]', 'or');
  assert.deepEqual(await rows(), ['vendor_a', 'vendor_b', 'vendor_c']);
  await click('[data-record-link-list-toggle=sorts]');
  await click('[data-record-link-list-add=sorts]');
  await set(`${sort} ${field}`, 'cost');
  await set(`${sort} [data-record-link-list-direction]`, 'desc');
  assert.deepEqual(await rows(), ['vendor_b', 'vendor_c', 'vendor_a']);
  await h.shot('smart-association-picker-sort');
  await click('[data-record-link-option=vendor_c]');
  assert.deepEqual(await selected(), ['vendor_a', 'vendor_c']);
  await click('[data-record-link-add-record]');
  const inline = '[data-record-link-create-dialog][open] form';
  await set(`${inline} [data-record-create-field=name]`, '丁供应商');
  await set(`${inline} [data-record-create-field=cost]`, '50');
  await click(`${inline} [data-record-create-field=visible]`);
  await h.evaluate(`${find(inline)}.requestSubmit()`);
  const addedId = await h.evaluate('editor.getDocument().tables[1].records.at(-1).id');
  assert.deepEqual(await rows(), ['vendor_b', addedId, 'vendor_c', 'vendor_a']);
  assert.deepEqual(await selected(), ['vendor_a', 'vendor_c', addedId]);
  await h.evaluate(`document.querySelector('[data-panel-form]').requestSubmit()`);
  assert.deepEqual(await h.evaluate(`editor.getDocument().tables[0].records[0].values.link`), ['vendor_a', 'vendor_c', addedId]);
  await click(picker);
  assert.deepEqual(await rows(), ['vendor_b']);
  assert.equal(await h.evaluate(`document.querySelectorAll('[data-record-link-list-filter], [data-record-link-list-sort]').length`), 0);
  assert.equal(await h.evaluate(`editor.getDocument().tables[0].fields.find(field => field.id === 'link').recordLinkSettings.filter.rules.length`), 1);
});

test('linked records preview preserves saved links, opens editable details and works from cross-table reader details', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id: 'link', title: '关联供应商', type: 'recordLink', recordLinkSettings: {
      tableId: 'catalog', viewId: 'available', displayFieldIds: ['code', 'cost'], multiple: true,
    } });
    table.records[0].values.link = ['history', 'current'];
    sample.tables.push({ id: 'catalog', title: '供应商目录', fields: [
      { id: 'name', title: '供应商名称', type: 'text' }, { id: 'amount', title: '采购量', type: 'number' },
      { id: 'code', title: '计算编码', type: 'formula', formula: 'CONCAT("成本-", [cost])' },
      { id: 'cost', title: '单价', type: 'number' }, { id: 'live', title: '可用', type: 'checkbox' },
      { id: 'link', title: '关联项目', type: 'recordLink', recordLinkSettings: { tableId: 't', multiple: true } },
    ], records: [
      { id: 'current', values: { name: '新供应商', cost: 20, live: true } },
      { id: 'history', values: { name: '旧供应商', cost: 50, live: false, link: ['b'] } },
    ], views: [{ id: 'available', title: '可用供应商', type: 'grid', options: {
      hiddenFieldIds: ['code'], filters: [{ fieldId: 'live', operator: 'eq', value: true }],
    } }] });
    await reopen();
  })()`);
  const select = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => h.evaluate(`(() => { ${select(selector)}.focus(); ${select(selector)}.click(); })()`);
  const waitFor = async condition => {
    for (let attempt = 0; attempt < 60; attempt++) {
      if (await h.evaluate(condition)) return;
      await new Promise(resolve => setTimeout(resolve, 15));
    }
    assert.equal(await h.evaluate(condition), true);
  };
  const preview = '[data-linked-records-dialog][open]';
  const gridOpen = '#app [data-record-row=a] [data-action=record-link-preview][data-field-id=link]';
  const row = '[data-linked-records-row]';
  const rows = () => h.evaluate(`[...document.querySelectorAll('${preview} ${row}:not([hidden])')].map(row => row.dataset.linkedRecordsRow)`);
  const escape = async () => {
    const key = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 };
    await h.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key });
    await h.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
  };
  await click(gridOpen);
  assert.equal(await h.evaluate(`${select(preview)}.getAttribute('aria-label')`), '已关联的记录');
  assert.deepEqual(await rows(), ['current', 'history'], 'the preview retains earlier links in the source table order');
  assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('${preview} [data-linked-records-column]')].map(column => column.dataset.linkedRecordsColumn)`), ['name', 'code', 'cost']);
  assert.match(await h.evaluate(`${select(`${preview} [data-linked-records-row=history]`)}.textContent`), /成本-50/);
  assert.equal(await h.evaluate(`!!${select(`${preview} input[type=checkbox]`)}`), false);
  assert.ok(await h.evaluate(`${select(preview)}.getBoundingClientRect().width >= 700`));
  await h.shot('smart-linked-records-preview');
  await h.evaluate(`(() => {
    const search = ${select(`${preview} [data-linked-records-search]`)};
    search.value = '成本-20';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.deepEqual(await rows(), ['current']);
  assert.equal(await h.evaluate('editor.isDirty()'), false);
  await escape();
  await waitFor(`!${select(preview)}`);
  assert.equal(await h.evaluate(`document.activeElement === ${select(gridOpen)}`), true);

  await click(gridOpen);
  await click(`${preview} [data-linked-records-row=history] [data-linked-records-open]`);
  await waitFor(`!${select(preview)} && !!${select('#app .sd-record-detail [data-cell-record=history][data-cell-field=cost]')}`);
  assert.match(await h.evaluate(`${select('#app .sd-view-heading')}.textContent`), /项目任务/u);
  await h.evaluate(`(() => {
    const cost = ${select('#app .sd-record-detail [data-cell-record=history][data-cell-field=cost]')};
    cost.value = '55';
    cost.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.deepEqual(await h.evaluate(`editor.getDocument().tables[0].records[0].values.link`), ['history', 'current']);
  assert.equal(await h.evaluate(`editor.getDocument().tables[1].records.find(record => record.id === 'history').values.cost`), 55);
  await h.evaluate('showReader()');
  const readonlyOpen = '#reader [data-record-row=a] [data-action=record-link-preview]';
  await click(readonlyOpen);
  assert.deepEqual(await rows(), ['current', 'history']);
  assert.equal(await h.evaluate(`!!${select(`${preview} [data-linked-records-remove]`)}`), false);
  assert.match(await h.evaluate(`${select(`${preview} [data-linked-records-row=history]`)}.textContent`), /成本-55/);
  await h.evaluate(`(() => {
    const search = ${select(`${preview} [data-linked-records-search]`)};
    search.value = '成本-55';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.deepEqual(await rows(), ['history']);
  assert.equal(await h.evaluate(`${select(`${preview} [data-linked-records-row=history] [data-linked-records-number]`)}.textContent`), '1');
  await click(`${preview} [data-linked-records-row=history] [data-linked-records-open]`);
  const detailOpen = '#reader [data-reader-detail] [data-action=record-link-preview][data-record-table-id=catalog][data-record-id=history]';
  await waitFor(`!${select(preview)} && !!${select(detailOpen)}`);
  await click(detailOpen);
  assert.deepEqual(await rows(), ['b']);
  await click(`${preview} [data-linked-records-open=b]`);
  await waitFor(`!${select(preview)} && !${select(detailOpen)} && !!${select('#reader [data-reader-detail-close]')}`);
  await click('#reader [data-reader-detail-close]');
  await waitFor(`!!${select(preview)} && !!${select(detailOpen)}`);
  assert.deepEqual(await rows(), ['b']);
  assert.equal(await h.evaluate(`document.activeElement.dataset.linkedRecordsOpen`), 'b');
  await escape();
  await waitFor(`!${select(preview)}`);
  assert.equal(await h.evaluate(`document.activeElement === ${select(detailOpen)}`), true);
  await click('#reader [data-reader-detail-close]');
  await waitFor(`!!${select(preview)} && !${select(detailOpen)}`);
  assert.equal(await h.evaluate(`${select(`${preview} [data-linked-records-search]`)}.value`), '成本-55');
  assert.deepEqual(await rows(), ['history']);
  assert.equal(await h.evaluate(`document.activeElement.dataset.linkedRecordsOpen`), 'history');
  await click(`${preview} [data-linked-records-open=history]`);
  await waitFor(`!${select(preview)} && !!${select(detailOpen)}`);
  await click(detailOpen);
  await click(`${preview} [data-linked-records-source]`);
  await waitFor(`!${select(preview)}`);
  assert.equal(await h.evaluate(`${select('#reader [data-reader-table]')}.value`), 't');
  assert.equal(await h.evaluate(`!!${select('#reader .sd-reader-detail')}`), false);
  assert.equal(await h.evaluate('editor.isDirty()'), false);
});

test('related record details keep colliding IDs separate and restore the linked list after one retryable save', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  const query = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${query(selector)}.click()`);
  const detail = '.sd-record-detail';
  const list = '[data-linked-records-dialog][open]';
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'source', title:'关联来源', type:'recordLink', recordLinkSettings:{ tableId:'catalog', multiple:true } },
      { id:'photo', title:'普通标题', type:'text' }, { id:'memo', title:'原表富文本', type:'richText' });
    Object.assign(table.records[0].values, { source:['a'], photo:'原表文本' });
    sample.tables.push({ id:'catalog', title:'关联资料', fields:[
      { id:'title', title:'标题', type:'text' }, { id:'amount', title:'数量', type:'number' },
      { id:'status', title:'状态', type:'select', options:['待办','完成','归档'] },
      { id:'memo', title:'来源富文本', type:'richText' },
      { id:'photo', title:'来源附件', type:'attachment', attachmentSettings:{ display:'thumbnail', cameraOnly:false } },
      { id:'run', title:'归档', type:'button', buttonSettings:{ label:'归档', color:'green', successMessage:'已归档',
        action:{ type:'updateRecord', fieldId:'status', value:'归档' } } },
    ], records:[{ id:'a', values:{ title:'来源甲', amount:30, status:'待办' } }],
    views:[{ id:'grid', title:'关联资料表格', type:'grid' }] });
    await reopen(true, { uploadAttachment:async (file, check) => {
      check();
      return { url:'/api/projects/test/assets/a_' + '9'.repeat(32), name:file.name, mime:file.type, size:file.size };
    } });
    document.querySelector('[data-select-record=a]').click();
  })()`);
  await click('[data-record-row=a] [data-action=record-link-preview]');
  await evaluate(`(() => {
    const input = ${query(list + ' [data-linked-records-search]')};
    input.value = '来源甲';
    input.dispatchEvent(new Event('input', { bubbles:true }));
  })()`);
  await click(list + ' [data-linked-records-open=a]');
  assert.match(await evaluate(`${query('.sd-view-heading')}.textContent`), /项目任务/u);
  assert.equal(await evaluate(`${query('[data-select-record=a]')}.checked`), true);
  const field = id => query(`${detail} [data-cell-record=a][data-cell-field=${id}]`);
  await evaluate(`(() => {
    const amount = ${field('amount')};
    amount.value = '41';
    amount.dispatchEvent(new Event('input', { bubbles:true }));
    const status = ${field('status')};
    status.value = '完成';
    status.dispatchEvent(new Event('change', { bubbles:true }));
  })()`);
  await click(detail + ' [data-rich-text-open]');
  await evaluate(`(() => {
    document.querySelector('[data-rich-text-content]').focus();
    document.execCommand('insertText', false, '只写来源');
    document.querySelector('[data-rich-text-apply]').click();
  })()`);
  await click(detail + ' [data-attachment-open]');
  await evaluate(`(() => {
    const files = new DataTransfer();
    files.items.add(new File(['fixture'], '来源照片.png', { type:'image/png' }));
    const input = document.querySelector('[data-attachment-files]');
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles:true }));
  })()`);
  for (let attempt = 0; attempt < 60 && !await evaluate("Boolean(document.querySelector('[data-attachment-preview]'))"); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal(await evaluate("Boolean(document.querySelector('[data-attachment-preview]'))"), true);
  await click('[data-attachment-close]');
  await click(detail + ' [data-smart-button]');
  assert.equal(await evaluate('persisted.length'), 0);
  await evaluate('window.fail = true');
  assert.equal(await evaluate('await editor.save()'), false);
  assert.equal(await evaluate('editor.isDirty()'), true);
  await evaluate('window.fail = false');
  assert.equal(await evaluate('await editor.save()'), true);
  assert.equal(await evaluate('persisted.length'), 1);
  const [owner, source] = await evaluate('persisted[0].tables.map(table => table.records.find(record => record.id === "a").values)');
  assert.deepEqual([owner.title, owner.amount, owner.status, owner.photo, owner.memo ?? null], ['第一条',2,'待办','原表文本',null]);
  assert.deepEqual([source.title, source.amount, source.status, source.photo[0].name], ['来源甲',41,'归档','来源照片.png']);
  assert.match(JSON.stringify(source.memo), /只写来源/u);
  await click(detail + ' [data-action=detail-close]');
  assert.equal(await evaluate(`${query(list + ' [data-linked-records-search]')}.value`), '来源甲');
  assert.equal(await evaluate(`document.activeElement === ${query(list + ' [data-linked-records-open=a]')}`), true);
  assert.match(await evaluate(`${query(list + ' [data-linked-records-row=a]')}.textContent`), /41.*归档/u);

  await evaluate(`(async () => {
    window.autosaveAddresses = [];
    await reopen(true, { async onSaveRichTextCell(address, expected, value) {
      autosaveAddresses.push(address);
      return { before:{ value:expected }, after:{ value } };
    } });
  })()`);
  await click('[data-record-row=a] [data-action=record-link-preview]');
  await click(list + ' [data-linked-records-open=a]');
  await click(detail + ' [data-rich-text-open]');
  await evaluate(`(() => {
    const content = document.querySelector('[data-rich-text-content]');
    content.focus();
    document.execCommand('insertText', false, '自动保存的批注');
    document.querySelector('[data-rich-text-close]').click();
  })()`);
  for (let attempt = 0; attempt < 60 && await evaluate('editor.hasOpenRichText()'); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal(await evaluate('editor.hasOpenRichText()'), false);
  assert.deepEqual(await evaluate('autosaveAddresses'), [{ tableId:'catalog', recordId:'a', fieldId:'memo' }]);
  assert.equal(await evaluate('editor.getDocument().tables[0].records[0].values.memo ?? null'), null);
  assert.match(await evaluate('JSON.stringify(editor.getDocument().tables[1].records[0].values.memo)'), /自动保存的批注/u);
  assert.equal(await evaluate('editor.isDirty()'), false);
});

test('opening an owner record while related detail is open selects the owner record', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send } = await setup(t);
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const detail = '.sd-record-detail';
  const list = '[data-linked-records-dialog][open]';
  const detailTitle = `document.querySelector('${detail} [data-cell-record=a][data-cell-field=title]').value`;
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'source', title:'关联来源', type:'recordLink', recordLinkSettings:{ tableId:'catalog', multiple:true } });
    table.records[0].values.source = ['a'];
    sample.tables.push({ id:'catalog', title:'关联资料', fields:[{ id:'title', title:'标题', type:'text' }],
      records:[{ id:'a', values:{ title:'来源甲' } }], views:[{ id:'grid', title:'关联资料表格', type:'grid' }] });
    await reopen(true);
  })()`);
  await click('[data-record-row=a] [data-action=record-menu]');
  await click('.sd-panel [data-action=record-detail]');
  await click(detail + ' [data-action=detail-fullscreen]');
  await click(detail + ' [data-action=record-link-preview]');
  await click(list + ' [data-linked-records-open=a]');
  assert.equal(await evaluate(detailTitle), '来源甲');
  const heading = `document.querySelector('${detail} h3').textContent`;
  assert.equal(await evaluate(heading), '来源甲', 'The editable association detail shows the linked record name');
  const isFullscreen = `Boolean(document.querySelector('${detail}[data-detail-fullscreen]'))`;
  if (!await evaluate(isFullscreen)) await click(detail + ' [data-action=detail-fullscreen]');
  await evaluate(`document.querySelector('${detail} [data-action=detail-fullscreen]').focus()`);
  const escape = { key:'Escape', code:'Escape', windowsVirtualKeyCode:27 };
  await send('Input.dispatchKeyEvent', { ...escape, type:'rawKeyDown' });
  await send('Input.dispatchKeyEvent', { ...escape, type:'keyUp' });
  assert.equal(await evaluate(detailTitle), '来源甲', 'Escape exits fullscreen first');
  assert.equal(await evaluate(isFullscreen), false);
  await send('Input.dispatchKeyEvent', { ...escape, type:'rawKeyDown' });
  await send('Input.dispatchKeyEvent', { ...escape, type:'keyUp' });
  assert.equal(await evaluate(detailTitle), '第一条');
  assert.equal(await evaluate(heading), '第一条', 'heading follows the restored owner record');
  assert.equal(await evaluate(`Boolean(document.querySelector('${detail}[data-detail-fullscreen]'))`), true);
  await click(list + ' [data-linked-records-close]');
  await click(detail + ' [data-action=detail-fullscreen]');
  await click(detail + ' [data-action=record-link-preview]');
  await click(list + ' [data-linked-records-open=a]');
  await click('[data-record-row=a] [data-action=record-menu]');
  await click('.sd-panel [data-action=record-detail]');
  assert.equal(await evaluate(detailTitle), '第一条');
  await click(detail + ' [data-action=detail-close]');
  assert.equal(await evaluate(`Boolean(document.querySelector('${detail}, ${list}'))`), false);
});

test('pasting multiple lines in a related detail does not update undisplayed records', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  const title = '.sd-record-detail [data-cell-record=a][data-cell-field=title]';
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'source', title:'关联来源', type:'recordLink', recordLinkSettings:{ tableId:'catalog', multiple:true } });
    table.records[0].values.source = ['a'];
    sample.tables.push({ id:'catalog', title:'关联资料', fields:[
      { id:'title', title:'标题', type:'text' }, { id:'amount', title:'数量', type:'number' },
    ], records:[{ id:'a', values:{ title:'来源甲', amount:11 } }, { id:'b', values:{ title:'来源乙', amount:12 } }],
    views:[{ id:'grid', title:'关联资料表格', type:'grid' }] });
    await reopen(true);
    document.querySelector('[data-record-row=a] [data-action=record-link-preview]').click();
    document.querySelector('[data-linked-records-open=a]').click();
  })()`);
  assert.equal(await evaluate(`document.querySelector('${title}').value`), '来源甲');
  const prevented = await pasteSmartGridText(evaluate, title, '第一行\t41\n第二行\t42');
  const values = 'tables.map(table => table.records.map(({ values }) => [values.title, values.amount]))';
  assert.deepEqual(await evaluate(`editor.getDocument().${values}`), [
    [['第一条',2], ['第二条',5]], [['来源甲',11], ['来源乙',12]],
  ]);
  assert.equal(prevented, false, 'the browser can paste into the focused field');
  await evaluate(`(() => {
    const input = document.querySelector('${title}');
    input.value = '第一行第二行';
    input.dispatchEvent(new InputEvent('input', { inputType:'insertFromPaste', bubbles:true }));
  })()`);
  assert.equal(await evaluate('await editor.save()'), true);
  assert.deepEqual(await evaluate(`persisted[0].${values}`), [
    [['第一条',2], ['第二条',5]], [['第一行第二行',11], ['来源乙',12]],
  ]);
});

test('switching views dismisses related detail pickers and blocks stale submissions', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'source', title:'关联来源', type:'recordLink', recordLinkSettings:{ tableId:'catalog', multiple:true } });
    table.records[0].values.source = ['a'];
    sample.tables.push({ id:'catalog', title:'关联资料', fields:[
      { id:'title', title:'资料名称', type:'text' },
      { id:'next', title:'其他资料', type:'recordLink', recordLinkSettings:{ tableId:'catalog', multiple:true } },
    ], records:[{ id:'a', values:{ title:'来源甲' } }, { id:'b', values:{ title:'来源乙' } }],
    views:[{ id:'grid', title:'关联资料表格', type:'grid' }] });
    await reopen(true);
  })()`);
  const openPicker = async () => {
    await click('[data-record-row=a] [data-action=record-link-preview]');
    await click('[data-linked-records-open=a]');
    await click('.sd-record-detail [data-action=record-link-pick]');
  };
  await openPicker();
  const pickerState = await evaluate(`(async () => {
    const form = document.querySelector('[data-panel-form]');
    const switched = await editor.selectView('grid');
    form.querySelector('[data-record-link-order]').value = JSON.stringify(['b']);
    form.requestSubmit();
    return { switched, pickerOpen:form.isConnected };
  })()`);
  assert.equal(pickerState.switched, true);
  assert.equal(await evaluate('editor.getDocument().tables[1].records[0].values.next ?? null'), null);
  assert.equal(pickerState.pickerOpen, false);
  assert.equal(await evaluate("Boolean(document.querySelector('.sd-record-detail, [data-record-link-picker]'))"), false);

  await openPicker();
  await click('[data-record-link-add-record]');
  const creationState = await evaluate(`(async () => {
    const form = document.querySelector('[data-record-link-create-dialog] form');
    form.querySelector('[data-record-create-field=title]').value = '过期提交';
    const switched = await editor.selectView('grid');
    form.dispatchEvent(new SubmitEvent('submit', { bubbles:true, cancelable:true }));
    return { switched, creationOpen:form.isConnected };
  })()`);
  assert.equal(creationState.switched, true);
  assert.deepEqual(await evaluate('editor.getDocument().tables.map(table => table.records.map(({ values }) => values.title))'),
    [['第一条','第二条'], ['来源甲','来源乙']]);
  assert.equal(creationState.creationOpen, false);
  assert.equal(await evaluate('editor.isDirty()'), false);

  await openPicker();
  await click('[data-record-link-option=b]');
  await evaluate("document.querySelector('[data-panel-form]').requestSubmit()");
  assert.equal(await evaluate('await editor.save()'), true);
  assert.deepEqual(await evaluate('persisted[0].tables.map(table => table.records[0].values.next ?? null)'), [null, ['b']]);
});

test('a filled single association must be removed before choosing another record', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id: 'link', title: '供应商', type: 'recordLink', recordLinkSettings: { tableId: 'catalog', multiple: false } });
    table.records[0].values.link = ['one'];
    sample.tables.push({ id: 'catalog', title: '供应商目录', fields: [{ id: 'name', title: '名称', type: 'text' }],
      records: [{ id: 'one', values: { name: '供应商甲' } }, { id: 'two', values: { name: '供应商乙' } }],
      views: [{ id: 'catalog_grid', title: '表格', type: 'grid' }] });
    await reopen();
  })()`);
  const click = selector => h.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const lookup = selector => h.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);
  const value = () => h.evaluate('editor.getDocument().tables[0].records[0].values.link');
  const selected = () => h.evaluate("JSON.parse(document.querySelector('[data-record-link-order]').value)");
  const pick = '[data-record-row=a] [data-action=record-link-pick][data-field-id=link]';
  const preview = '[data-linked-records-dialog][open]';
  const picker = '[data-record-link-picker]';
  const limit = '暂不支持关联多条记录';
  await click(pick);
  assert.equal(await lookup(picker), false);
  assert.match(await h.evaluate("document.querySelector('[data-generated-cell-feedback]').textContent"), new RegExp(limit, 'u'));
  assert.equal(await h.evaluate('editor.isDirty()'), false);
  assert.deepEqual(await value(), ['one']);
  await click('[data-record-row=a] [data-action=record-link-preview][data-field-id=link]');
  await click('[data-linked-records-add]');
  assert.equal(await lookup(preview), true);
  assert.equal(await lookup(picker), false);
  assert.equal(await h.evaluate("document.querySelector('[data-linked-records-error]').textContent"), limit);
  assert.equal(await h.evaluate('editor.isDirty()'), false);
  const remove = '[data-linked-records-remove=one]';
  await h.evaluate('editor.setEditable(false)');
  assert.equal(await lookup(`${remove}:not([hidden])`), false);
  await click(remove);
  assert.deepEqual(await value(), ['one']);
  await h.evaluate('editor.setEditable(true)');
  await h.evaluate(`(() => {
    const search=document.querySelector('[data-linked-records-search]');
    search.value='供应商甲';
    search.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  await click(remove);
  assert.equal(await value(), null);
  assert.equal(await lookup(preview), true);
  assert.equal(await h.evaluate("document.querySelector('[data-linked-records-search]').value"), '供应商甲');
  assert.equal(await h.evaluate("document.querySelector('[data-linked-records-empty]:not([hidden])').textContent"), '没有匹配的记录');
  assert.equal(await h.evaluate("document.activeElement.matches('[data-linked-records-search]')"), true);
  await click('[data-linked-records-close]');
  assert.equal(await h.evaluate(`document.activeElement === document.querySelector('${pick}')`), true);
  await click(pick);
  assert.equal(await lookup('[data-record-link-selected-only]'), false);
  await click('[data-record-link-option=one]');
  await click('[data-record-link-option=two]');
  assert.deepEqual(await selected(), ['two']);
  assert.equal(await value(), null);
  await click('[data-panel-form] footer [data-action=panel-cancel]');
  assert.equal(await value(), null);
  assert.equal(await h.evaluate(`document.activeElement === document.querySelector('${pick}')`), true);
  await click('[data-action=undo]');
  assert.deepEqual(await value(), ['one']);

  await click('[data-record-row=a] [data-action=record-link-remove][data-link-remove=one]');
  await click(pick);
  await click('[data-record-link-option=two]');
  await h.evaluate("document.querySelector('[data-panel-form]').requestSubmit()");
  assert.deepEqual(await value(), ['two']);
  assert.equal(await lookup(picker), false);
  assert.equal(await h.evaluate(`document.activeElement === document.querySelector('${pick}')`), true);
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate('await reopen()');
  assert.deepEqual(await value(), ['two']);
});

test('switching a manual association to one record confirms, truncates in choice order, and can be undone', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'link', title:'供应商', type:'recordLink', defaultValue:['two','one'],
      recordLinkSettings:{ tableId:'catalog', multiple:true } });
    table.fields.push({ id:'empty_link', title:'空关联', type:'recordLink', recordLinkSettings:{ tableId:'catalog', multiple:true } });
    table.records[0].values.link = ['two','one'];
    table.records[1].values.link = ['one'];
    table.records.push({ id:'c', values:{ title:'未关联记录' } });
    sample.tables.push({ id:'catalog', title:'目录', fields:[{ id:'name', title:'名称', type:'text' }],
      records:[{ id:'one', values:{ name:'甲' } }, { id:'two', values:{ name:'乙' } }],
      views:[{ id:'catalog_grid', title:'表格', type:'grid' }] });
    await reopen();
  })()`);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const dialog = '[data-record-link-single-confirmation]';
  const form = find('[data-panel-form]');
  const read = fieldId => evaluate(`(() => {
    const table = editor.getDocument().tables[0];
    const field = table.fields.find(item => item.id === '${fieldId}');
    return [field.recordLinkSettings.multiple, field.defaultValue ?? null, table.records.map(row => row.values[field.id])];
  })()`);
  const old = [true, ['two','one'], [['two','one'], ['one'], null]];
  const next = [false, ['two'], [['two'], ['one'], null]];
  async function makeSingle(id) {
    await click(`thead [data-action=field-edit][data-field-id=${id}]`);
    await click('[name=recordLinkMultiple]');
    await evaluate(`${form}.requestSubmit()`);
  }
  await makeSingle('link');
  assert.equal(await evaluate(`${find(dialog)}?.open`), true);
  assert.match(await evaluate(`${find(dialog)}.textContent`), /仅保留第一条/u);
  assert.deepEqual(await read('link'), old);
  await click('[data-record-link-single-cancel]');
  assert.equal(await evaluate(`${find(dialog)}.open`), false);
  assert.deepEqual(await read('link'), old);
  await evaluate(`${form}.requestSubmit()`);
  await click('[data-record-link-single-apply]');
  assert.deepEqual(await read('link'), next);
  assert.equal(await evaluate(`!!${form}`), false);
  await click('[data-action=undo]');
  assert.deepEqual(await read('link'), old);
  await click('[data-action=redo]');
  assert.deepEqual(await read('link'), next);

  await makeSingle('empty_link');
  assert.equal(await evaluate(`${find(dialog)}?.open`), true, 'Even an empty multi-link field asks for confirmation');
  const cancel = find('[data-record-link-single-cancel]');
  await evaluate('editor.setEditable(false)');
  assert.equal(await evaluate(`document.activeElement === ${cancel} && !${cancel}.disabled`), true);
  assert.equal(await evaluate(`${find('[data-record-link-single-apply]')}.disabled`), true);
  await click('[data-record-link-single-cancel]');
  assert.equal(await evaluate(`${find(dialog)}.open`), false);
  assert.deepEqual(await read('empty_link'), [true, null, [null,null,null]]);
  await evaluate(`(() => { editor.setEditable(true); ${form}.requestSubmit(); })()`);
  await click('[data-record-link-single-apply]');
  assert.deepEqual(await read('empty_link'), [false, null, [null,null,null]]);
  assert.equal(await evaluate('await editor.save()'), true);
  await evaluate('await reopen()');
  assert.deepEqual(await read('link'), next);
});

test('manual association narrowing validates uniqueness against the settings being saved', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  await evaluate(`(async () => {
    sample.tables[0].fields.push({ id:'link', title:'供应商', type:'recordLink', unique:true,
      recordLinkSettings:{ tableId:'catalog', multiple:true } });
    sample.tables[0].records[0].values.link = ['one','two'];
    sample.tables[0].records[1].values.link = ['one'];
    sample.tables.push({ id:'catalog', title:'目录', fields:[{ id:'name', title:'名称', type:'text' }],
      records:[{ id:'one', values:{ name:'甲' } }, { id:'two', values:{ name:'乙' } }],
      views:[{ id:'catalog_grid', title:'表格', type:'grid' }] });
    await reopen();
  })()`);
  await evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=link]').click()`);
  await evaluate(`document.querySelector('[name=recordLinkMultiple]').click()`);
  const read = () => evaluate(`(() => {
    const table = editor.getDocument().tables[0];
    const field = table.fields.find(item => item.id === 'link');
    return [field.recordLinkSettings.multiple, field.unique, table.records.map(row => row.values.link)];
  })()`);
  async function confirm() {
    await evaluate(`document.querySelector('[data-panel-form]').requestSubmit()`);
    assert.equal(await evaluate(`!!document.querySelector('[data-record-link-single-confirmation][open]')`), true,
      await evaluate(`document.querySelector('[data-panel-error]').textContent`));
    await evaluate(`document.querySelector('[data-record-link-single-apply]').click()`);
  }
  const original = [true, true, [['one','two'], ['one']]];
  await confirm();
  assert.deepEqual(await read(), original);
  assert.match(await evaluate(`document.querySelector('[data-panel-error]').textContent`), /重复/u);
  await evaluate(`document.querySelector('[name=unique]').click()`);
  await confirm();
  const saved = [false, false, [['one'], ['one']]];
  assert.deepEqual(await read(), saved);
  await evaluate(`document.querySelector('[data-action=undo]').click()`);
  assert.deepEqual(await read(), original);
  await evaluate(`document.querySelector('[data-action=redo]').click()`);
  assert.deepEqual(await read(), saved);
});

test('a source field added from the association picker preserves both drafts', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id:'link', title:'关联目录', type:'recordLink', recordLinkSettings:{ tableId:'catalog', multiple:true } });
    sample.tables.push({ id:'catalog', title:'来源目录', fields:[{ id:'name', title:'来源名称', type:'text' }],
      records:[{ id:'first', values:{ name:'合成候选' } }], views:[{ id:'grid', title:'网格', type:'grid' }] });
    await reopen(true);
    document.querySelector('[data-record-row=a] [data-action=record-link-pick]').click();
  })()`);
  const record = '[data-record-link-create-dialog][open]';
  const field = '[data-record-create-field-settings][open]';
  await h.evaluate(`(() => {
    const search = document.querySelector('[data-record-link-search]');
    search.value = '合成';
    search.dispatchEvent(new Event('input', {bubbles:true}));
    document.querySelector('[data-record-link-option=first]').click();
    document.querySelector('[data-record-link-list-toggle=sorts]').click();
    document.querySelector('[data-record-link-list-add=sorts]').click();
    const direction = document.querySelector('[data-record-link-list-direction]');
    direction.value = 'desc';
    direction.dispatchEvent(new Event('change', {bubbles:true}));
    document.querySelector('[data-record-link-list-toggle=sorts]').click();
    document.querySelector('[data-record-link-add-record]').click();
    document.querySelector('${record} [data-record-create-field=name]').value = '未提交草稿';
  })()`);
  assert.equal(await h.evaluate(`Boolean(document.querySelector('${record} [data-record-create-add-field]'))`), true);
  const fullscreen = `${record} [data-action=detail-fullscreen]`;
  const recordBounds = () => h.evaluate(`(() => {
    const {x,y,width,height} = document.querySelector('${record}').getBoundingClientRect();
    return [x,y,width,height].map(Math.round);
  })()`);
  const normalBounds = await recordBounds();
  await h.evaluate(`document.querySelector('${fullscreen}').click()`);
  assert.deepEqual(await recordBounds(), await h.evaluate('[0,0,innerWidth,innerHeight]'));
  assert.equal(await h.evaluate(`document.querySelector('${fullscreen}').title`), '退出全屏');
  await h.evaluate(`document.querySelector('${fullscreen}').click()`);
  assert.deepEqual(await recordBounds(), normalBounds);
  assert.equal(await h.evaluate(`document.querySelector('${record} [data-record-create-field=name]').value`), '未提交草稿');
  const openField = () => h.evaluate(`document.querySelector('${record} [data-record-create-add-field]').click()`);
  await openField();
  await h.evaluate(`(() => {
    document.querySelector('${field} input[name=title]').value = '取消测试';
    document.querySelector('${field} footer [data-action=panel-cancel]').click();
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('${record} [data-record-create-field=name]').value`), '未提交草稿');
  assert.equal(await h.evaluate(`editor.getDocument().tables[1].fields.length`), 1);
  await openField();
  await h.evaluate(`(() => {
    const form = document.querySelector('${field} form');
    form.elements.title.value = '合成新字段';
    form.requestSubmit();
  })()`);
  assert.equal(await h.evaluate(`Boolean(document.querySelector('${record} [aria-label="合成新字段"]'))`), true);
  assert.equal(await h.evaluate(`document.querySelector('${record} [data-record-create-field=name]').value`), '未提交草稿');
  assert.equal(await h.evaluate(`editor.getDocument().tables[1].fields[1].title`), '合成新字段');
  assert.equal(await h.evaluate(`editor.getDocument().tables[1].records.length`), 1);
  assert.equal(await h.evaluate(`document.querySelector('[data-record-link-search]').value`), '合成');
  assert.equal(await h.evaluate(`document.querySelector('[data-record-link-option=first]').checked`), true);
  assert.equal(await h.evaluate(`document.querySelector('[data-record-link-list-direction]').value`), 'desc');
  await h.evaluate(`document.querySelector('${record} header [data-record-create-cancel]').click()`);
  assert.equal(await h.evaluate(`document.querySelector('[data-record-link-search]').value`), '合成');
  assert.match(await h.evaluate(`document.querySelector('.sd-record-link-table thead').textContent`), /合成新字段/u);
  await h.evaluate(`document.querySelector('[data-panel-form] footer [data-action=panel-cancel]').click()`);
  assert.deepEqual(await h.evaluate(`editor.getDocument().tables[1].fields.map(field => field.title)`), ['来源名称','合成新字段']);
  assert.equal(await h.evaluate(`editor.getDocument().tables[0].records[0].values.link ?? null`), null);
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.equal(await h.evaluate('persisted[0].tables[1].fields[1].title'), '合成新字段');
  assert.equal(await h.evaluate('persisted[0].tables[1].records.length'), 1);
  await h.evaluate(`document.querySelector('[data-record-row=a] [data-action=record-link-pick]').click()`);
  await h.evaluate(`(() => {
    document.querySelector('[data-record-link-add-record]').click();
    document.querySelector('${record} [data-record-create-add-field]').click();
    editor.setEditable(false);
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('${field} button[type=submit]').disabled`), true);
  await h.evaluate(`document.querySelector('${field} footer [data-action=panel-cancel]').click()`);
  assert.equal(await h.evaluate(`document.querySelector('${record} [data-record-create-add-field]').disabled`), true);
  await h.evaluate(`document.querySelector('${record} footer [data-record-create-cancel]').click()`);
  assert.equal(await h.evaluate(`document.querySelector('[data-record-link-option=first]').disabled`), true);
});

test('source record field actions update the intended table and view while retaining inputs', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  await evaluate(`(async () => {
    sample.tables[0].fields.push({ id:'link', title:'关联目录', type:'recordLink', recordLinkSettings:{ tableId:'catalog', multiple:true } });
    sample.tables.push({ id:'catalog', title:'来源目录', fields:[
      { id:'name', title:'来源名称', type:'text' }, { id:'note', title:'备注', type:'text' },
    ], records:[{ id:'first', values:{ name:'合成候选', note:'已保存备注' } }], views:[
      { id:'source_grid', title:'来源网格', type:'grid' }, { id:'alternate', title:'其他视图', type:'grid' },
    ] });
    await reopen(true);
    document.querySelector('[data-record-row=a] [data-action=record-link-pick]').click();
  })()`);
  const dialog = '[data-record-link-create-dialog][open]';
  const settings = '[data-record-create-field-settings][open]';
  const menu = `${dialog} [role=menu]`;
  const query = '[data-record-link-search]';
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const fieldValue = id => evaluate(`document.querySelector('${dialog} [data-record-create-field="${id}"]').value`);
  const fieldMenu = id => click(`${dialog} [data-record-create-field-menu="${id}"]`);
  const choose = action => click(`${menu} [data-menu-choice=${action}]`);
  await evaluate(`(() => {
    const search = document.querySelector('${query}');
    search.value = '合成';
    search.dispatchEvent(new Event('input', { bubbles:true }));
    document.querySelector('[data-record-link-option=first]').click();
  })()`);
  await click('[data-record-link-add-record]');
  await evaluate(`document.querySelector('${dialog} [data-record-create-field=note]').value = '未提交的备注'`);
  assert.equal(await evaluate(`Boolean(document.querySelector('${dialog} [data-record-create-field-menu=note]'))`), true);
  await fieldMenu('note');
  await choose('settings');
  assert.equal(await evaluate(`document.querySelector('${settings} input[name=title]').value`), '备注');
  await click(`${settings} footer [data-action=panel-cancel]`);
  await fieldMenu('note');
  await choose('rename');
  await evaluate(`(() => {
    const form = document.querySelector('${settings} form');
    form.elements.title.value = '交付备注';
    form.requestSubmit();
  })()`);
  assert.equal(await fieldValue('note'), '未提交的备注');
  assert.equal(await evaluate(`document.querySelector('${dialog} [data-record-create-field=note]').getAttribute('aria-label')`), '交付备注');
  assert.match(await evaluate("document.querySelector('[data-record-link-column=note]').textContent"), /交付备注/u);
  assert.equal(await evaluate(`document.querySelector('${query}').value`), '合成');
  await fieldMenu('note');
  await choose('duplicate');
  const copiedId = await evaluate('editor.getDocument().tables[1].fields[2].id');
  assert.equal(await evaluate('editor.getDocument().tables[1].fields[2].title'), '交付备注2');
  assert.equal(await fieldValue(copiedId), '');
  assert.equal(await evaluate(`editor.getDocument().tables[1].records[0].values['${copiedId}'] ?? null`), null);
  await fieldMenu(copiedId);
  await choose('visibility');
  const hidden = `${dialog} [data-record-create-hidden]`;
  assert.equal(await evaluate(`document.querySelector('${hidden} summary').textContent`), '隐藏字段（1）');
  assert.deepEqual(await evaluate('editor.getDocument().tables[1].views.map(view => view.options.hiddenFieldIds ?? [])'), [[copiedId], []]);
  assert.equal(await evaluate(`document.querySelector('${hidden}').open`), false);
  await click(`${hidden} summary`);
  await fieldMenu(copiedId);
  await choose('visibility');
  assert.equal(await evaluate(`document.querySelector('${hidden}').hidden`), true);
  await fieldMenu(copiedId);
  await choose('remove');
  assert.equal(await evaluate('editor.getDocument().tables[1].fields.length'), 2);
  assert.equal(await fieldValue('note'), '未提交的备注');
  assert.equal(await evaluate(`document.querySelector('${query}').value`), '合成');
  assert.equal(await evaluate("document.querySelector('[data-record-link-option=first]').checked"), true);
  assert.equal(await evaluate('editor.getDocument().tables[1].records[0].values.note'), '已保存备注');
  await fieldMenu('note');
  await choose('remove');
  assert.deepEqual(await evaluate('editor.getDocument().tables[1].fields.map(field => field.id)'), ['name']);
  assert.equal(await evaluate('editor.getDocument().tables[1].records[0].values.note ?? null'), null);
  assert.equal(await evaluate(`document.querySelector('${query}').value`), '合成');
  assert.equal(await evaluate("document.querySelector('[data-record-link-option=first]').checked"), true);
  await click(`${dialog} footer [data-record-create-cancel]`);
  await click('[data-panel-form] [data-action=panel-cancel]');
  await click('[data-action=undo]');
  assert.equal(await evaluate('editor.getDocument().tables[1].records[0].values.note'), '已保存备注');
});

test('Escape asks before discarding a new association source record', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send, shot } = await setup(t);
  await evaluate(`(async () => {
    sample.tables[0].fields.push({ id:'link', title:'关联目录', type:'recordLink', recordLinkSettings:{ tableId:'catalog', multiple:true } });
    sample.tables.push({ id:'catalog', title:'来源目录', fields:[{ id:'name', title:'名称', type:'text' }],
      records:[{ id:'first', values:{ name:'合成候选' } }], views:[{ id:'source_grid', title:'来源网格', type:'grid' }] });
    await reopen(true);
    document.querySelector('[data-record-row=a] [data-action=record-link-pick]').click();
  })()`);
  const record = '[data-record-link-create-dialog][open]';
  const input = `${record} [data-record-create-field=name]`;
  const confirm = '[role=alertdialog][aria-label="退出编辑"][open]';
  const pressEscape = async () => {
    await send('Input.dispatchKeyEvent', { type:'keyDown', key:'Escape', windowsVirtualKeyCode:27 });
    await send('Input.dispatchKeyEvent', { type:'keyUp', key:'Escape', windowsVirtualKeyCode:27 });
  };
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  await click('[data-record-link-option=first]');
  await click('[data-record-link-add-record]');
  await click(`${record} footer [data-record-create-cancel]`);
  assert.equal(await evaluate("document.querySelector('[data-record-link-option=first]').checked"), true);
  await click('[data-record-link-add-record]');
  await pressEscape();
  assert.equal(await evaluate(`document.querySelectorAll(${JSON.stringify(confirm)}).length`), 1);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('[data-record-link-search]')).visibility"), 'hidden');
  await shot('smart-association-source-record-exit');
  await send('Input.dispatchKeyEvent', { type:'keyDown', key:'Tab', windowsVirtualKeyCode:9 });
  await send('Input.dispatchKeyEvent', { type:'keyUp', key:'Tab', windowsVirtualKeyCode:9 });
  assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(`${confirm} button[value=exit]`)})`), true);
  await click(`${confirm} button[value=keep]`);
  assert.equal(await evaluate(`document.activeElement === document.querySelector('${input}')`), true);
  await send('Input.insertText', { text:'合成未提交记录' });
  await pressEscape();
  await click(`${confirm} button[value=keep]`);
  assert.equal(await evaluate(`document.querySelector('${input}').value`), '合成未提交记录');
  await pressEscape();
  await click(`${confirm} button[value=exit]`);
  await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  assert.equal(await evaluate(`Boolean(document.querySelector('${record},[data-record-link-search]'))`), false);
  assert.equal(await evaluate('editor.getDocument().tables[1].records.length'), 1);
  assert.equal(await evaluate('editor.getDocument().tables[0].records[0].values.link ?? null'), null);
});

test('adding from the association picker saves the source record before confirming the link', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const creator = { id: 'associated-creator', name: '创建目录的人' };
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'link', title: '供应商', type: 'recordLink', recordLinkSettings: { tableId: 'catalog', viewId: 'available', multiple: false } });
    sample.tables.push({ id: 'catalog', title: '供应商目录', fields: [
      { id: 'name', title: '供应商名称', type: 'text', required: true, unique: true },
      { id: 'enabled', title: '当前可用', type: 'checkbox', defaultValue: false },
      { id: 'when', title: '登记日期', type: 'date', required: true, dateDefault: 'recordCreated' },
      { id: 'creator', title: '创建目录的人', type: 'contact', required: true, contactDefault: 'recordCreator' },
    ], records: [], views: [{ id: 'available', title: '可用供应商', type: 'grid', options: { filters: [{ fieldId: 'enabled', operator: 'eq', value: true }] } }] });
    await reopen(true, { actorContact: ${JSON.stringify(creator)} });
    document.querySelector('[data-record-row=a] [data-action=record-link-pick]').click();
  })()`);
  const add = '[data-record-link-add-record]';
  const dialog = '[data-record-link-create-dialog]';
  assert.equal(await h.evaluate(`!!document.querySelector('${add}')`), true, 'editor exposes the source-record entry point');
  await h.evaluate(`document.querySelector('${add}').click()`);
  assert.equal(await h.evaluate(`document.querySelector('${dialog}').open`), true);
  assert.match(await h.evaluate(`document.querySelector('${dialog} [data-contact-labels]').textContent`), /创建目录的人/);
  await h.shot('smart-association-add-record');
  await h.evaluate(`document.querySelector('${dialog} form').requestSubmit()`);
  assert.match(await h.evaluate(`document.querySelector('${dialog} [role=alert]').textContent`), /供应商名称/);
  assert.equal(await h.evaluate('editor.getDocument().tables[1].records.length'), 0);
  await h.evaluate(`(() => {
    const form = document.querySelector('${dialog} form');
    form.querySelector('[aria-label="供应商名称"]').value = '供应商甲';
    form.elements.continueAdding.checked = true;
    form.requestSubmit();
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('${dialog}').open`), true);
  assert.equal(await h.evaluate(`document.querySelector('${dialog} [aria-label="供应商名称"]').value`), '');
  assert.equal(await h.evaluate('editor.getDocument().tables[1].records[0].values.name'), '供应商甲');
  assert.deepEqual(await h.evaluate('JSON.parse(document.querySelector("[data-record-link-order]").value)'), [],
    'creating an out-of-view record leaves it unselected');
  assert.match(await h.evaluate("document.querySelector('[data-record-link-status]').textContent"), /记录已添加，未满足关联条件/u);
  await h.evaluate(`(() => {
    const form = document.querySelector('${dialog} form');
    form.querySelector('[aria-label="供应商名称"]').value = '供应商乙';
    form.querySelector('[data-record-create-field=enabled]').checked = true;
    form.elements.continueAdding.checked = false;
    form.requestSubmit();
  })()`);
  assert.equal(await h.evaluate(`!!document.querySelector('${dialog}[open]')`), false);
  const targetId = await h.evaluate('editor.getDocument().tables[1].records[1].id');
  assert.deepEqual(await h.evaluate('JSON.parse(document.querySelector("[data-record-link-order]").value)'), [targetId]);
  assert.equal(await h.evaluate('editor.getDocument().tables[0].records[0].values.link ?? null'), null);
  await h.evaluate('document.querySelector("[data-panel-form]").requestSubmit()');
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.deepEqual(await h.evaluate('persisted[0].tables[0].records[0].values.link'), [targetId]);
  assert.deepEqual(await h.evaluate('persisted[0].tables[1].records.map(({values}) => [values.name, values.enabled, /^\\d{4}-\\d{2}-\\d{2}/.test(values.when)])'), [
    ['供应商甲', false, true], ['供应商乙', true, true],
  ]);
  assert.deepEqual(await h.evaluate('persisted[0].tables[1].records.map(({values}) => values.creator)'), [[creator], [creator]]);
  await h.evaluate(`(() => {
    document.querySelector('[data-record-row=b] [data-action=record-link-pick]').click();
  })()`);
  await h.evaluate(`document.querySelector('[data-record-link-option="${targetId}"]').click()`);
  await h.evaluate(`(() => {
    document.querySelector('${add}').click();
    const form = document.querySelector('${dialog} form');
    form.querySelector('[aria-label="供应商名称"]').value = '供应商丙';
    form.requestSubmit();
    if (JSON.parse(document.querySelector('[data-record-link-order]').value)[0] !== ${JSON.stringify(targetId)}) {
      throw Error('An excluded new record replaced the current selection');
    }
    document.querySelector('[data-panel-form] [data-action=panel-cancel]').click();
  })()`);
  assert.deepEqual(await h.evaluate('editor.getDocument().tables[0].records[0].values.link'), [targetId]);
  assert.equal(await h.evaluate('editor.getDocument().tables[0].records[1].values.link'), null);
  assert.equal(await h.evaluate('editor.getDocument().tables[1].records[2].values.name'), '供应商丙');
  assert.equal(await h.evaluate('!!document.querySelector("[data-record-row=a] [data-action=record-link-remove]")'), true);
  await h.evaluate('document.querySelector("[data-record-row=a] [data-action=record-link-remove]").click()');
  assert.equal(await h.evaluate('editor.getDocument().tables[0].records[0].values.link'), null);
  assert.equal(await h.evaluate('editor.getDocument().tables[1].records.length'), 3, 'removing a link does not remove its source record');
});

test('source record creation selects nested associations by name without committing the draft early', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'supplier', title: '供应商', type: 'recordLink', recordLinkSettings: { tableId: 'catalog', multiple: true } });
    sample.tables.push({ id: 'catalog', title: '供应商目录', fields: [
      { id: 'name', title: '供应商名称', type: 'text', required: true },
      { id: 'region', title: '交付地区', type: 'recordLink', required: true, recordLinkSettings: { tableId: 'regions', viewId: 'enabled', multiple: false, displayFieldIds: ['region_code'] } },
    ], records: [], views: [{ id: 'catalog_grid', title: '目录', type: 'grid' }] });
    sample.tables.push({ id: 'regions', title: '地区目录', fields: [
      { id: 'name', title: '地区名称', type: 'text' }, { id: 'code', title: '代码', type: 'text' }, { id: 'enabled', title: '开放', type: 'checkbox' },
      { id: 'region_code', title: '地区编号', type: 'formula', formula: 'CONCAT("地区-", [code])' },
    ], records: [
      { id: 'east', values: { name: '华东', code: 'E', enabled: true } },
      { id: 'south', values: { name: '华南', code: 'S', enabled: true } },
      { id: 'west', values: { name: '西部', code: 'W', enabled: false } },
    ], views: [{ id: 'enabled', title: '开放地区', type: 'grid', options: {
      titleFieldId: 'code', filters: [{ fieldId: 'enabled', operator: 'eq', value: true }],
    } }] });
    await reopen();
    document.querySelector('[data-record-row=a] [data-action=record-link-pick]').click();
  })()`);
  await h.evaluate(`document.querySelector('[data-record-link-add-record]').click()`);
  const form = '[data-record-link-create-dialog] > form';
  const picker = '[data-record-create-link-dialog][open]';
  const draft = `${form} [data-record-create-field=region]`;
  await h.evaluate(`document.querySelector('${form} [data-record-create-field=name]').value = '新供应商'`);
  assert.equal(await h.evaluate(`document.querySelector('${draft}').type`), 'hidden');
  await h.evaluate(`document.querySelector('${form} [data-record-create-link-pick]').click()`);
  assert.deepEqual(await h.evaluate(`Array.from(document.querySelectorAll('${picker} [data-record-link-row]'), row => row.cells[1].textContent)`), ['华东', '华南']);
  assert.deepEqual(await h.evaluate(`Array.from(document.querySelectorAll('${picker} [data-record-link-column]'), col => col.dataset.recordLinkColumn)`), ['name', 'region_code']);
  assert.equal(await h.evaluate(`document.querySelector('${picker} [data-record-link-row=east]').cells[2].textContent`), '地区-E');
  await h.shot('smart-association-nested-picker');
  await h.evaluate(`document.querySelector('${picker} [data-record-link-option=east]').click()`);
  await h.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await h.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  assert.equal(await h.evaluate(`!!document.querySelector('${picker}')`), false);
  assert.equal(await h.evaluate(`document.querySelector('[data-record-link-create-dialog]').open`), true);
  assert.equal(await h.evaluate(`document.querySelector('${draft}').value`), '');
  await h.evaluate(`(() => {
    document.querySelector('${form} [data-record-create-link-pick]').click();
    const panel = document.querySelector('${picker}');
    const search = panel.querySelector('[data-record-link-search]');
    search.value = '华南'; search.dispatchEvent(new Event('input', { bubbles: true }));
    panel.querySelector('[data-record-link-option=south]').click();
    panel.querySelector('form').requestSubmit();
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('${draft}').value`), 'south');
  assert.match(await h.evaluate(`document.querySelector('${form} [data-record-create-link]').textContent`), /华南/);
  const linked = '[data-linked-records-dialog][open]';
  await h.evaluate(`document.querySelector('${form} [data-action=record-link-preview][data-field-id=region]').click()`);
  assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('${linked} [data-linked-records-row]')].map(row => row.dataset.linkedRecordsRow)`), ['south']);
  await h.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await h.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  assert.equal(await h.evaluate(`!!document.querySelector('${linked}')`), false);
  assert.equal(await h.evaluate(`document.querySelector('[data-record-link-create-dialog]').open`), true);
  assert.equal(await h.evaluate(`document.querySelector('${draft}').value`), 'south');
  await h.evaluate(`(() => {
    document.querySelector('${form} [data-record-create-link-pick]').click();
    document.querySelector('${picker} [data-record-link-option=east]').click();
    document.querySelector('${picker} [data-record-create-link-cancel]').click();
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('${draft}').value`), 'south', 'cancel retains the previously confirmed association');
  assert.equal(await h.evaluate('editor.getDocument().tables[1].records.length'), 0);
  await h.evaluate(`document.querySelector('${form}').requestSubmit()`);
  assert.deepEqual(await h.evaluate('editor.getDocument().tables[1].records[0].values'), { name: '新供应商', region: ['south'] });
  assert.equal(await h.evaluate('editor.getDocument().tables[0].records[0].values.supplier ?? null'), null);
  await h.evaluate('document.querySelector("[data-panel-form]").requestSubmit()');
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.deepEqual(await h.evaluate('persisted[0].tables[1].records[0].values.region'), ['south']);
  assert.equal(await h.evaluate('persisted[0].tables[0].records[0].values.supplier[0] === persisted[0].tables[1].records[0].id'), true);
  await h.evaluate('await reopen(false)');
  assert.equal(await h.evaluate('editor.getDocument().tables[1].records[0].values.region[0]'), 'south');
  assert.equal(await h.evaluate('document.querySelector("[data-record-link-add-record]") === null'), true);
});

test('nested source forms can remove unavailable external defaults one at a time', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'supplier', title: '供应商', type: 'recordLink', recordLinkSettings: { tableId: 'catalog', multiple: true } });
    sample.tables.push({ id: 'catalog', title: '供应商目录', fields: [
      { id: 'name', title: '供应商名称', type: 'text' },
      { id: 'remote', title: '外部地区', type: 'recordLink', defaultValue: ['closed', 'removed'],
        recordLinkSettings: { sourceResourceId: '-detached-address', tableId: 'catalog', multiple: true } },
    ], records: [], views: [{ id: 'catalog_grid', title: '目录', type: 'grid' }] });
    await reopen();
    document.querySelector('[data-record-row=a] [data-action=record-link-pick]').click();
  })()`);
  await h.evaluate(`document.querySelector('[data-record-link-add-record]').click()`);
  const result = await h.evaluate(`(() => {
    const form = document.querySelector('[data-record-link-create-dialog] > form');
    const input = form.querySelector('[data-record-create-field=remote]');
    const initial = [...form.querySelectorAll('[data-record-create-link-remove]')].length;
    form.querySelector('[data-record-create-link-remove=closed]').click();
    const remaining = input.value;
    form.querySelector('[data-record-create-link-pick]').click();
    const missing = form.querySelector('[role=alert]').textContent;
    form.querySelector('[data-record-create-link-remove=removed]').click();
    return { initial, remaining, missing, final: input.value, added: editor.getDocument().tables[1].records.length };
  })()`);
  assert.deepEqual(result, { initial: 2, remaining: 'removed', missing: '关联来源已改变，请重新打开表单', final: '', added: 0 });
});

test('two-way association settings create a reciprocal field and edits from either side stay linked', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    sample.tables.push({ id: 'catalog', title: '供应商目录', fields: [{ id: 'name', title: '供应商名称', type: 'text' }],
      records: [{ id: 'supplier_a', values: { name: '供应商甲' } }], views: [{ id: 'catalog_view', title: '表格', type: 'grid', options: {} }] });
    await reopen();
    window.chooseAssociationType = type => {
      document.querySelector('[data-field-type-toggle]').click();
      document.querySelector('[data-choose-type=' + type + ']').click();
    };
    document.querySelector('[data-action=field-add]').click();
  })()`);
  assert.equal(await h.evaluate('!!document.querySelector("[data-choose-type=recordLinkBoth]")'), true);
  await h.evaluate(`chooseAssociationType('recordLinkBoth')`);
  assert.deepEqual(await h.evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    return [form.elements.recordLinkTableId.value, form.querySelector('[data-link-mode]').hidden, form.querySelector('[data-default-setting]').hidden];
  })()`), ['catalog', true, true]);
  await h.evaluate(`(() => {
    const source = document.querySelector('[name=recordLinkTableId]');
    source.value = 't';
    source.dispatchEvent(new Event('input', { bubbles:true }));
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('[data-panel-form]').elements.type.value`), 'recordLink');
  await h.evaluate(`(() => {
    chooseAssociationType('recordLinkBoth');
    const form = document.querySelector('[data-panel-form]');
    form.elements.title.value = '供应商';
    form.requestSubmit();
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('[data-panel-error]')?.textContent ?? ''`), '');
  const [fieldId, otherId] = await h.evaluate(`(() => {
    const field = editor.getDocument().tables[0].fields.find(item => item.title === '供应商');
    return [field.id, field.recordLinkSettings.reciprocalFieldId];
  })()`);
  assert.equal(await h.evaluate(`editor.getDocument().tables[1].fields.find(item => item.id === '${otherId}').recordLinkSettings.reciprocalFieldId`), fieldId);
  await h.evaluate(`document.querySelector('[data-record-row=a] [data-action=record-link-pick]').click()`);
  await h.evaluate(`(() => {
    document.querySelector('[data-record-link-option=supplier_a]').click();
    document.querySelector('[data-panel-form]').requestSubmit();
  })()`);
  await h.evaluate(`(async () => {
    await editor.selectView('catalog_view', { tableId: 'catalog' });
    document.querySelector('[data-action=field-edit][data-field-id="${otherId}"]').click();
  })()`);
  assert.match(await h.evaluate(`document.querySelector('[data-field-type-toggle]').textContent`), /双向关联/);
  await h.evaluate(`(() => {
    document.querySelector('[data-panel-form] [data-action=panel-cancel]').click();
    document.querySelector('[data-record-row=supplier_a] [data-action=record-link-pick]').click();
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('[data-record-link-option=a]').checked`), true);
  await h.evaluate(`(() => {
    document.querySelector('[data-record-link-option=b]').click();
    document.querySelector('[data-panel-form]').requestSubmit();
  })()`);
  assert.equal(await h.evaluate(`await editor.save()`), true);
  await h.evaluate(`await reopen()`);
  assert.deepEqual(await h.evaluate(`editor.getDocument().tables[0].records.map(row => row.values['${fieldId}'])`), [['supplier_a'], ['supplier_a']]);
  assert.deepEqual(await h.evaluate(`editor.getDocument().tables[1].records[0].values['${otherId}']`), ['a', 'b']);
});

test('rich text preserves formatted headings and pasted literal text through editing, saving and reading', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`document.querySelector('[data-action=field-add]').click()`);
  assert.equal(await h.evaluate('!!document.querySelector("[data-choose-type=richText]")'), true);
  await h.evaluate(`(() => {
    document.querySelector('[data-field-type-toggle]').click();
    document.querySelector('[data-choose-type=richText]').click();
    const form = document.querySelector('[data-panel-form]');
    form.elements.title.value = '会议记录';
    form.requestSubmit();
  })()`);
  const id = await h.evaluate(`editor.getDocument().tables[0].fields.find(field => field.title === '会议记录').id`);
  await h.evaluate(`document.querySelector('[data-record-row=a] [data-rich-text-open]').click()`);
  assert.equal(await h.evaluate(`document.querySelector('[data-smart-rich-text-dialog]').open`), true);
  await h.evaluate(`(() => {
    const editor = document.querySelector('[data-rich-text-content]');
    editor.focus();
    document.execCommand('insertText', false, '周会纪要');
    const format = document.querySelector('[data-rich-text-format]');
    format.value = 'h2';
    format.dispatchEvent(new Event('change', { bubbles: true }));
    const paste = new DataTransfer();
    paste.setData('text/plain', ' <b>原样文本</b>');
    editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: paste, bubbles: true, cancelable: true }));
  })()`);
  assert.match(await h.evaluate(`document.querySelector('[data-rich-text-content] h2').textContent`), /周会纪要 <b>原样文本<\/b>/);
  assert.match(await h.evaluate(`document.querySelector('[data-rich-text-outline]').textContent`), /周会纪要/);
  await h.shot('smart-rich-text-editor');
  await h.evaluate(`document.querySelector('[data-rich-text-apply]').click()`);
  assert.match(await h.evaluate(`document.querySelector('[data-record-row=a] [data-rich-text-summary]').textContent`), /周会纪要/);
  assert.equal(await h.evaluate('await editor.save()'), true);
  const stored = await h.evaluate(`persisted[0].tables[0].records[0].values['${id}']`);
  assert.equal(stored.format, 'wenshu-rich-text');
  assert.equal(stored.nodes[0].tag, 'h2');
  await h.evaluate(`(() => { showReader(); document.querySelector('#reader [data-record-row=a] [data-rich-text-open]').click(); })()`);
  assert.match(await h.evaluate(`document.querySelector('#reader [data-rich-text-content] h2').textContent`), /原样文本/);
  assert.equal(await h.evaluate(`document.querySelector('#reader [data-rich-text-content]').isContentEditable`), false);
});

test('rich text toolbar inserts a checklist in a narrow editor and preserves its checked state', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send } = await setup(t);
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 720, deviceScaleFactor: 1, mobile: false });
  await evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'notes', title: '备注', type: 'richText' });
    await reopen();
    document.querySelector('[data-record-row=a] [data-rich-text-open]').click();
  })()`);
  const toolbar = '.sd-rich-text-toolbar';
  const toolbarAction = `${toolbar} > button[aria-label="待办列表"]`;
  const checklist = '[data-rich-text-content] [data-rich-text-task-toggle]';
  const click = async selector => {
    const point = await evaluate(`(() => {
      const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`);
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
  };
  const control = await evaluate(`(() => {
    const button = document.querySelector(${JSON.stringify(toolbarAction)});
    if (!button) return null;
    const { left, right, top, bottom } = button.getBoundingClientRect();
    button.focus();
    return {
      visible: right > left && left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight,
      focused: document.activeElement === button,
      menuClosed: !document.querySelector('.sd-rich-text-insert').open,
    };
  })()`);
  assert.deepEqual(control, { visible: true, focused: true, menuClosed: true }, 'The toolbar exposes a direct, focusable checklist action');

  const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
  await send('Input.dispatchKeyEvent', { type: 'keyDown', ...enter, text: '\r' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...enter });
  assert.equal(await evaluate(`document.querySelector('${checklist}')?.checked`), false);
  await evaluate("document.execCommand('insertText', false, '复核记录')");
  await click(checklist);
  await click(toolbarAction);
  const states = `[...document.querySelectorAll('${checklist}')].map(box => box.checked)`;
  assert.deepEqual(await evaluate(states), [true, false]);
  await evaluate("document.execCommand('insertText', false, '下次反馈')");
  await evaluate("document.querySelector('[data-rich-text-apply]').click()");
  assert.equal(await evaluate('await editor.save()'), true);
  assert.deepEqual(await evaluate(`persisted.at(-1).tables[0].records[0].values.notes.nodes
    .filter(node => node.tag === 'ul').map(node => node.children[0].checked)`), [true, false]);

  await evaluate(`(async () => {
    await reopen(false);
    document.querySelector('[data-record-row=a] [data-rich-text-open]').click();
  })()`);
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('${checklist}')].map(box => [
    box.checked, box.disabled, box.closest('li').textContent.trim()
  ])`), [[true, true, '复核记录'], [false, true, '下次反馈']]);
  assert.equal(await evaluate(`!!document.querySelector('${toolbar}')`), false);
});

test('rich text Markdown paste offers a literal choice and saves safe formatting as one undo step', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'notes', title: '备注', type: 'richText' });
    await reopen();
    document.querySelector('[data-record-row=a] [data-rich-text-open]').click();
    window.richBody = () => document.querySelector('[data-smart-rich-text-dialog] [data-rich-text-content]');
    window.pasteRichText = value => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', value);
      richBody().dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    };
  })()`);
  const paste = value => h.evaluate(`pasteRichText(${JSON.stringify(value)})`);
  const choose = value => h.evaluate(`document.querySelector('[data-rich-text-paste-mode=${value}]').click()`);
  const offered = () => h.evaluate(`Boolean(document.querySelector('[data-rich-text-paste]')?.open)`);
  await paste('## 取消这份内容');
  assert.equal(await offered(), true);
  await h.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await h.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  assert.equal(await offered(), false);
  assert.equal(await h.evaluate('richBody().textContent'), '');

  await paste('## 保留标记');
  await choose('plain');
  assert.deepEqual(await h.evaluate(`([richBody().textContent, Boolean(richBody().querySelector('h2'))])`), ['## 保留标记', false]);
  await h.evaluate(`document.querySelector('[data-rich-text-command=undo]').click()`);
  assert.equal(await h.evaluate('richBody().textContent'), '');

  await paste('## 项目纪要\n\n**结论**\n\n- 第一项\n- 第二项\n\n[项目链接](https://example.test/project) [禁用地址](data:text/plain,blocked)\n\n<script>原样文字</script>');
  assert.equal(await offered(), true);
  await choose('markdown');
  const rendered = `({ heading: richBody().querySelector('h2')?.textContent, bold: richBody().querySelector('strong,b')?.textContent,
    list: [...richBody().querySelectorAll('li')].map(li => li.textContent.trim()), links: [...richBody().querySelectorAll('a')].map(a => a.getAttribute('href')),
    literal: richBody().textContent.includes('<script>原样文字</script>'), script: Boolean(richBody().querySelector('script')) })`;
  const expected = { heading: '项目纪要', bold: '结论', list: ['第一项', '第二项'], links: ['https://example.test/project'], literal: true, script: false };
  assert.deepEqual(await h.evaluate(rendered), expected);
  await h.evaluate(`document.querySelector('[data-rich-text-command=undo]').click()`);
  assert.equal(await h.evaluate('richBody().textContent'), '');
  await h.evaluate(`document.querySelector('[data-rich-text-command=redo]').click()`);
  assert.deepEqual(await h.evaluate(rendered), expected);
  await h.evaluate(`document.querySelector('[data-rich-text-apply]').click()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate(`(async () => { await reopen(false); document.querySelector('[data-record-row=a] [data-rich-text-open]').click(); })()`);
  assert.deepEqual(await h.evaluate(rendered), expected);
});

test('rich text font size, colors and paragraph alignment round-trip between editing and reading', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'notes', title: '备注', type: 'richText' });
    sample.tables[0].records[0].values.notes = { format: 'wenshu-rich-text', nodes: [{ tag: 'p', children: ['重点正文'] }] };
    await reopen();
    document.querySelector('[data-record-row=a] [data-rich-text-open]').click();
  })()`);
  assert.equal(await h.evaluate(`!!document.querySelector('[data-rich-text-font-size]')`), true);
  await h.evaluate(`(() => {
    const content = document.querySelector('[data-rich-text-content]');
    const range = document.createRange();
    range.setStart(content.querySelector('p').firstChild, 0);
    range.setEnd(content.querySelector('p').firstChild, 2);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  })()`);
  await h.evaluate(`(() => {
    for (const [attribute, value] of Object.entries({ 'font-size': '24', color: '#bb1234', 'background-color': '#ffe599', align: 'center' })) {
      const control = document.querySelector('[data-rich-text-' + attribute + ']');
      control.value = value;
      control.dispatchEvent(new Event('change', { bubbles: true }));
    }
    document.querySelector('[data-rich-text-apply]').click();
  })()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate(`(() => {
    sample = JSON.parse(JSON.stringify(persisted[0]));
    showReader();
    document.querySelector('#reader [data-record-row=a] [data-rich-text-open]').click();
  })()`);
  const styles = await h.evaluate(`(() => {
    const content = document.querySelector('#reader [data-smart-rich-text-dialog] [data-rich-text-content]');
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
    const runs = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.data.trim()) continue;
      const style = getComputedStyle(node.parentElement);
      const paragraph = node.parentElement.closest('p, div');
      let highlight = node.parentElement;
      while (highlight !== paragraph && getComputedStyle(highlight).backgroundColor === 'rgba(0, 0, 0, 0)') highlight = highlight.parentElement;
      runs.push([node.data, style.color, getComputedStyle(highlight).backgroundColor, style.fontSize, getComputedStyle(paragraph).textAlign]);
    }
    return runs;
  })()`);
  assert.deepEqual(styles[0], ['重点', 'rgb(187, 18, 52)', 'rgb(255, 229, 153)', '24px', 'center']);
  assert.equal(styles[1][0], '正文');
  assert.notEqual(styles[1][1], styles[0][1]);
  assert.notEqual(styles[1][3], styles[0][3]);
  assert.equal(styles[1][4], 'center');
});

test('rich text script menu applies semantic superscript and subscript with undo and save', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'notes', title: '备注', type: 'richText' });
    sample.tables[0].records[0].values.notes = { format: 'wenshu-rich-text', nodes: [{ tag: 'p', children: ['H2O 和 X2'] }] };
    await reopen();
    document.querySelector('[data-record-row=a] [data-rich-text-open]').click();
    window.selectDigit = (index) => {
      const content = document.querySelector('[data-smart-rich-text-dialog] [data-rich-text-content]');
      const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (index < node.length) { window.getSelection().setBaseAndExtent(node, index, node, index + 1); return; }
        index -= node.length;
      }
    };
    selectDigit(1);
  })()`);
  const menu = '[data-rich-text-script-menu] > summary';
  const paragraph = '[data-smart-rich-text-dialog] [data-rich-text-content] p';
  const click = selector => h.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  assert.equal(await h.evaluate(`document.querySelector('${menu}')?.textContent.trim().startsWith('X') ?? false`), true);
  await click(menu);
  await click('[data-rich-text-command=subscript]');
  assert.equal(await h.evaluate(`document.querySelector('${paragraph} sub')?.textContent`), '2');
  await h.evaluate('selectDigit(7)');
  await click(menu);
  await click('[data-rich-text-command=superscript]');
  assert.equal(await h.evaluate(`document.querySelector('${paragraph} sup')?.textContent`), '2');
  await click('[data-rich-text-command=undo]');
  assert.equal(await h.evaluate(`!!document.querySelector('${paragraph} sup')`), false);
  assert.equal(await h.evaluate(`document.querySelector('${paragraph} sub')?.textContent`), '2');
  await click('[data-rich-text-command=redo]');
  await click('[data-rich-text-apply]');
  assert.equal(await h.evaluate('await editor.save()'), true);
  const children = await h.evaluate(`persisted.at(-1).tables[0].records[0].values.notes.nodes[0].children`);
  assert.deepEqual(children.filter(node => typeof node !== 'string'), [{ tag: 'sub', children: ['2'] }, { tag: 'sup', children: ['2'] }]);
  await h.evaluate(`(() => {
    showReader();
    document.querySelector('#reader [data-record-row=a] [data-rich-text-open]').click();
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('#reader ${paragraph}').innerHTML`), 'H<sub>2</sub>O 和 X<sup>2</sup>');
  assert.equal(await h.evaluate(`document.querySelector('#reader ${menu}')`), null);
});

test('rich text find highlights phrases across inline nodes and leaves editable and read-only content unchanged', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'notes', title: '备注', type: 'richText' });
    sample.tables[0].records[0].values.notes = { format: 'wenshu-rich-text', nodes: [
      { tag: 'p', children: [{ tag: 'b', children: ['联'] }, { tag: 'i', children: ['机'] }, ' 联机 a+B'] },
      { tag: 'p', children: ['联'] }, { tag: 'p', children: ['机'] },
      { tag: 'p', children: ['联', { tag: 'br' }, '机'] },
    ] };
    await reopen();
    document.querySelector('#app [data-record-row=a] [data-rich-text-open]').click();
  })()`);
  const toggle = '[data-rich-text-find-toggle]';
  const panel = '[data-rich-text-find-panel]';
  const search = '[data-rich-text-find-query]';
  const report = '[data-rich-text-find-count]';
  const content = '[data-smart-rich-text-dialog] [data-rich-text-content]';
  const click = selector => h.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const key = async (key, code, windowsVirtualKeyCode, modifiers = 0) => {
    const params = { key, code, windowsVirtualKeyCode, modifiers };
    await h.send('Input.dispatchKeyEvent', { type: 'keyDown', ...params, ...(key === 'Enter' ? { text: '\r' } : {}) });
    await h.send('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
  };
  const query = text => h.evaluate(`(() => {
    const input = document.querySelector('${search}');
    input.value = ${JSON.stringify(text)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const count = () => h.evaluate(`document.querySelector('${report}').textContent.trim()`);
  const highlight = () => h.evaluate(`[...(CSS.highlights.get('wenshu-rich-find-current') ?? [])].map(range => [range.toString(), range.startContainer.parentElement.localName])`);
  const original = await h.evaluate(`document.querySelector('${content}').innerHTML`);
  assert.equal(await h.evaluate(`document.querySelector('${toggle}')?.getAttribute('aria-label')`), '查找正文');
  await key('f', 'KeyF', 70, 2);
  assert.equal(await h.evaluate(`document.activeElement.matches('${search}')`), true);
  await query('联机');
  assert.equal(await count(), '1 / 2');
  assert.deepEqual(await highlight(), [['联机', 'b']]);
  await key('Enter', 'Enter', 13);
  assert.equal(await count(), '2 / 2');
  assert.deepEqual(await highlight(), [['联机', 'p']]);
  await click('[data-rich-text-find-prev]');
  assert.equal(await count(), '1 / 2');
  await query('A+B');
  assert.equal(await count(), '1 / 1');
  assert.deepEqual(await highlight(), [['a+B', 'p']]);
  await query('无匹配');
  assert.equal(await count(), '0 / 0');
  assert.equal(await h.evaluate(`document.querySelector('[data-rich-text-find-next]').disabled`), true);
  await query('联机');
  await key('Escape', 'Escape', 27);
  assert.equal(await h.evaluate(`document.querySelector('${panel}').hidden && document.activeElement.matches('${toggle}')`), true);
  assert.deepEqual(await highlight(), []);
  assert.equal(await h.evaluate(`CSS.highlights.has('wenshu-rich-find-match')`), false);
  assert.equal(await h.evaluate(`document.querySelector('${content}').innerHTML`), original);
  await click('[data-rich-text-close]');
  assert.equal(await h.evaluate('editor.isDirty()'), false);
  assert.equal(await h.evaluate('persisted.length'), 0);
  await h.evaluate(`(() => {
    showReader();
    document.querySelector('#reader [data-record-row=a] [data-rich-text-open]').click();
  })()`);
  await click('#reader ' + toggle);
  await query('联机');
  assert.equal(await count(), '1 / 2');
  assert.deepEqual(await highlight(), [['联机', 'b']]);
  await click('#reader [data-rich-text-close]');
  assert.deepEqual(await highlight(), []);
});

test('rich text emoji insertion replaces the selected text and survives save, CSV export, and read-only reopening', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'notes', title: '备注', type: 'richText' });
    sample.tables[0].records[0].values.notes = { format: 'wenshu-rich-text', nodes: [{ tag: 'p', children: ['前旧后'] }] };
    await reopen();
    document.querySelector('[data-record-row=a] [data-rich-text-open]').click();
    const text = document.querySelector('[data-rich-text-content] p').firstChild;
    const selection = window.getSelection();
    selection.setBaseAndExtent(text, 1, text, 2);
  })()`);
  const picker = '[data-rich-text-emoji-toggle]';
  const press = async (key, windowsVirtualKeyCode) => {
    await h.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode, ...(key === 'Enter' ? { text: '\r' } : {}) });
    await h.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode });
  };
  await h.evaluate(`document.querySelector('.sd-rich-text-insert > summary').click()`);
  assert.equal(await h.evaluate(`document.querySelector('${picker}')?.textContent.trim().startsWith('表情符号') ?? false`), true, 'the insertion menu offers emoji');
  await h.evaluate(`document.querySelector('${picker}').focus()`);
  await press('Enter', 13);
  const opened = await h.evaluate(`({
    menuOpen: document.querySelector('.sd-rich-text-insert').open,
    expanded: document.querySelector('${picker}').getAttribute('aria-expanded'),
    focusedOnChoice: document.activeElement.closest('[data-rich-text-emoji-options]') !== null,
  })`);
  assert.deepEqual(opened, { menuOpen: true, expanded: 'true', focusedOnChoice: true });
  await press('Escape', 27);
  assert.equal(await h.evaluate(`document.activeElement.matches('${picker}')`), true);
  assert.equal(await h.evaluate(`document.querySelector('[data-rich-text-content]').textContent`), '前旧后');
  await h.send('Emulation.setDeviceMetricsOverride', { width: 370, height: 640, deviceScaleFactor: 1, mobile: false });
  await press('Enter', 13);
  const fitsViewport = await h.evaluate(`(() => {
    const { left, right, bottom } = document.querySelector('[data-rich-text-emoji-options]').getBoundingClientRect();
    return left >= 0 && right <= innerWidth && bottom <= innerHeight;
  })()`);
  assert.equal(fitsViewport, true, 'emoji choices remain visible on a narrow viewport');
  await press('Enter', 13);
  assert.equal(await h.evaluate(`document.querySelector('[data-rich-text-content]').textContent`), '前😀后');
  assert.equal(await h.evaluate(`document.activeElement.matches('[data-rich-text-content]')`), true);
  await h.evaluate(`document.querySelector('[data-rich-text-apply]').click()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate(`(async () => {
    sample = JSON.parse(JSON.stringify(persisted[0]));
    await reopen();
    const createUrl = URL.createObjectURL.bind(URL);
    URL.createObjectURL = blob => { window.emojiCsv = blob.text(); return createUrl(blob); };
    HTMLAnchorElement.prototype.click = () => {};
    document.querySelector('#app [data-action=export]').click();
    document.querySelector('#app [data-action=export-csv]').click();
    showReader();
    document.querySelector('#reader [data-record-row=a] [data-rich-text-open]').click();
  })()`);
  assert.match(await h.evaluate('await emojiCsv'), /前😀后/u);
  assert.equal(await h.evaluate(`document.querySelector('#reader [data-smart-rich-text-dialog] [data-rich-text-content]').textContent`), '前😀后');
  assert.equal(await h.evaluate(`document.querySelector('#reader [data-rich-text-emoji-toggle]')`), null);
});

test('rich text outline collapses and page zoom changes the view without editing the record', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'notes', title: '说明', type: 'richText' });
    sample.tables[0].records[0].values.notes = { format: 'wenshu-rich-text', nodes: [
      { tag: 'h2', children: ['第一节'] },
      ...Array.from({ length: 35 }, (_, index) => ({ tag: 'p', children: ['用于核对目录跳转的正文 ' + index] })),
      { tag: 'h2', children: ['第二节'] }, { tag: 'p', children: ['末段正文'] },
    ] };
    await reopen();
    document.querySelector('#app [data-record-row=a] [data-rich-text-open]').click();
  })()`);
  const select = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => h.evaluate(`${select(selector)}.click()`);
  const toggle = '[data-rich-text-outline-toggle]';
  const outline = '[data-rich-text-outline]';
  const enlarge = '[data-rich-text-zoom-in]';
  const reset = '[data-rich-text-zoom-reset]';
  const width = () => h.evaluate(`${select('.sd-rich-text-scroll')}.clientWidth`);
  const headingHeight = () => h.evaluate(`${select('[data-rich-text-content] h2')}.getBoundingClientRect().height`);
  const originalWidth = await width();
  const originalHeight = await headingHeight();
  assert.equal(await h.evaluate(`${select(toggle)}?.getAttribute('aria-expanded')`), 'true');
  await h.evaluate(`${select(toggle)}.focus()`);
  await click(toggle);
  assert.equal(await h.evaluate(`${select(outline)}.hidden && document.activeElement === ${select(toggle)}`), true);
  assert.ok(await width() > originalWidth);
  await click(toggle);
  await click(`${outline} button:last-child`);
  assert.ok(await h.evaluate(`${select('.sd-rich-text-scroll')}.scrollTop`) > 0);
  await click(enlarge);
  assert.equal(await h.evaluate(`${select(reset)}.textContent.trim()`), '110%');
  assert.ok(await headingHeight() > originalHeight);
  await h.shot('smart-rich-text-outline-zoom');
  await h.evaluate(`(() => { for (let i = 0; i < 12; i++) ${select(enlarge)}.click(); })()`);
  assert.equal(await h.evaluate(`${select(enlarge)}.disabled`), true);
  assert.equal(await h.evaluate(`${select(reset)}.textContent.trim()`), '200%');
  await click(reset);
  assert.equal(await headingHeight(), originalHeight);
  await click('[data-rich-text-apply]');
  assert.equal(await h.evaluate('editor.isDirty()'), false);
  await h.send('Emulation.setDeviceMetricsOverride', { width: 355, height: 730, deviceScaleFactor: 1, mobile: false });
  await h.evaluate(`(() => { showReader(); document.querySelector('#reader [data-record-row=a] [data-rich-text-open]').click(); })()`);
  await click(`#reader ${toggle}`);
  await click(`#reader ${enlarge}`);
  assert.equal(await h.evaluate(`(() => {
    const control = ${select(`#reader ${reset}`)}, bounds = control.getBoundingClientRect();
    return control.textContent.trim() === '110%' && bounds.width > 0 && bounds.left >= 0 && bounds.right <= innerWidth;
  })()`), true);
  assert.equal(await h.evaluate('editor.isDirty()'), false);
});

test('rich text slash opens the insertion menu without consuming a canceled or literal slash', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const run = fn => h.evaluate('(' + fn.toString() + ')()');
  const type = text => h.send('Input.insertText', { text });
  const press = async (key, windowsVirtualKeyCode, modifiers = 0) => {
    for (const type of ['keyDown', 'keyUp']) await h.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode, modifiers, ...(type === 'keyDown' && key === 'Enter' ? { text: '\r' } : {}) });
  };
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'notes', title: '备注', type: 'richText' });
    await reopen();
    document.querySelector('[data-record-row=a] [data-rich-text-open]').click();
    window.richBody = () => document.querySelector('[data-rich-text-content]');
    window.slashMenu = () => document.querySelector('[data-rich-text-slash]');
  })()`);
  await h.send('Emulation.setDeviceMetricsOverride', { width: 350, height: 620, deviceScaleFactor: 1, mobile: false });
  await type('/');
  assert.equal(await run(() => !!slashMenu()?.open), true, 'typing a slash on an empty line opens insertion commands');
  assert.equal(await run(() => {
    const rect = slashMenu().querySelector(':scope > div').getBoundingClientRect();
    return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight;
  }), true);
  await h.shot('smart-rich-text-slash-menu');
  await press('Escape', 27);
  assert.deepEqual(await run(() => [richBody().textContent, !!slashMenu(), document.activeElement === richBody()]), ['/', false, true]);
  await press('Backspace', 8);
  await type('/');
  const emojiIndex = await run(() => [...slashMenu().querySelectorAll(':scope > div > button')].findIndex(button => button.hasAttribute('data-rich-text-emoji-toggle')));
  for (let index = 0; index < emojiIndex; index++) await press('ArrowDown', 40);
  await press('Enter', 13);
  assert.equal(await run(() => document.activeElement.matches('[data-rich-text-emoji]')), true);
  await press('Enter', 13);
  assert.deepEqual(await run(() => [richBody().textContent, !!slashMenu()]), ['😀', false]);
  await run(() => document.execCommand('undo'));
  assert.equal(await run(() => richBody().textContent), '/', 'undo restores the replaced shortcut');
  await run(() => {
    richBody().focus();
    window.getSelection().collapse(richBody().firstChild, richBody().firstChild.childNodes.length);
  });
  await press('Backspace', 8);
  await type('/');
  assert.equal(await run(() => !!slashMenu()?.open), true);
  await type('tmp');
  await type('/');
  await type('sample');
  assert.deepEqual(await run(() => [richBody().textContent, !!slashMenu()]), ['/tmp/sample', false]);
  await press('Enter', 13);
  await type('https:');
  await type('/');
  await type('/');
  await type('example.test');
  assert.equal(await run(() => !!slashMenu()), false);
  await press('Enter', 13);
  await run(() => {
    const transfer = new DataTransfer();
    transfer.setData('text/plain', '/');
    richBody().dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }));
  });
  assert.equal(await run(() => !!slashMenu()), false, 'pasting a slash leaves it literal');
  await press('Enter', 13);
  await type('/');
  await run(() => slashMenu().querySelector('[data-rich-text-insert=link]').click());
  assert.equal(await run(() => !document.querySelector('[data-rich-text-insert-options]').hidden && richBody().lastElementChild.textContent === '/'), true);
  await press('Escape', 27);
  assert.equal(await run(() => richBody().lastElementChild.textContent), '/', 'canceling a deferred insertion leaves the slash intact');

  await press('Backspace', 8);
  await type('/');
  await run(() => slashMenu().querySelector('[data-rich-text-insert=table]').click());
  await run(() => slashMenu().querySelector('[data-table-row="2"][data-table-column="2"]').click());
  assert.equal(await run(() => richBody().lastElementChild.rows.length), 2);
  await run(() => document.execCommand('undo'));
  assert.equal(await run(() => !richBody().querySelector('table') && richBody().lastElementChild.textContent === '/'), true, 'a block insertion also restores the slash on undo');
  await run(() => {
    richBody().focus();
    const line = richBody().lastElementChild;
    window.getSelection().collapse(line, line.childNodes.length);
  });
  await press('Enter', 13);
  await type('/');
  await run(() => slashMenu().querySelector('[data-rich-text-insert=code]').click());
  await type('/');
  assert.deepEqual(await run(() => [richBody().querySelector('pre').textContent, !!slashMenu()]), ['/', false], 'slash input in a code block stays literal');
  await run(() => document.querySelector('[data-rich-text-apply]').click());
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate(`(async () => {
    await reopen(false);
    document.querySelector('[data-record-row=a] [data-rich-text-open]').click();
  })()`);
  const saved = await run(() => richBody().textContent);
  await type('/');
  assert.deepEqual(await run(() => [richBody().textContent, !!slashMenu()]), [saved, false], 'a read-only reader cannot activate insertion');
});

test('rich text autosave coalesces edits, serializes outstanding writes and flushes the latest value on close', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const run = fn => h.evaluate('(' + fn.toString() + ')()');
  const waitFor = async expression => {
    for (let attempt = 0; attempt < 140; attempt++) {
      if (await h.evaluate(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    assert.fail('Missing autosave state ' + expression);
  };
  await h.evaluate(`(async () => {
    const { openSmartRichTextEditor } = await import('/smart-document-rich-text-editor.js');
    window.writes = [];
    window.applyCalls = 0;
    window.exportCalls = 0;
    window.openAutosave = () => openSmartRichTextEditor(document.querySelector('#app .sd-editor'), {
      title: '富文本自动保存', editable: true,
      value: { format: 'wenshu-rich-text', nodes: [{ tag: 'p', children: ['起始'] }] },
      autosave: next => new Promise((resolve, reject) => writes.push({ text: next?.nodes[0]?.children[0], resolve, reject })),
      onApply() { applyCalls++; },
      onExportDraft() { exportCalls++; },
    });
    window.richEditor = openAutosave();
    window.richBody = () => richEditor.querySelector('[data-rich-text-content]');
    window.saveLabel = () => richEditor.querySelector('[data-rich-text-save-status]')?.textContent;
    window.replaceBody = value => {
      richBody().focus();
      const line = richBody().firstElementChild;
      const range = document.createRange();
      range.selectNodeContents(line);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.execCommand('insertText', false, value);
    };
  })()`);
  await run(() => { replaceBody('草稿一'); replaceBody('草稿二'); });
  assert.deepEqual(await run(() => [writes.length, saveLabel()]), [0, '待保存'], 'valid edits are debounced');
  await waitFor('writes.length === 1');
  assert.deepEqual(await run(() => [writes[0].text, saveLabel()]), ['草稿二', '保存中…']);
  await run(() => replaceBody('最新'));
  await new Promise(resolve => setTimeout(resolve, 800));
  assert.equal(await run(() => writes.length), 1, 'an unresolved write prevents overlapping saves');
  await run(() => writes[0].resolve());
  await waitFor('writes.length === 2');
  assert.equal(await run(() => writes[1].text), '最新');
  await run(() => writes[1].resolve());
  await waitFor("saveLabel() === '已保存'");

  await run(() => { replaceBody('起始'); richEditor.querySelector('[data-rich-text-close]').click(); });
  await waitFor('writes.length === 3');
  assert.deepEqual(await run(() => [writes[2].text, richEditor.open]), ['起始', true], 'closing flushes a value equal to the opening baseline after prior saves');
  await run(() => writes[2].reject(new Error('服务器版本冲突')));
  await waitFor("saveLabel().includes('服务器版本冲突')");
  assert.deepEqual(await run(() => [richEditor.open, richBody().textContent, richEditor.querySelector('[data-rich-text-save-retry]').hidden]), [true, '起始', false]);
  await new Promise(resolve => setTimeout(resolve, 800));
  assert.equal(await run(() => writes.length), 3, 'a rejected value is not retried automatically');
  await h.send('Emulation.setDeviceMetricsOverride', { width: 350, height: 620, deviceScaleFactor: 1, mobile: false });
  assert.equal(await run(() => [...richEditor.querySelectorAll('[data-rich-text-save-retry],[data-rich-text-export-draft],[data-rich-text-discard]')].every(button => {
    const rect = button.getBoundingClientRect();
    return !button.hidden && rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
  })), true, 'recovery actions fit the narrow footer');
  await h.shot('smart-rich-text-autosave-conflict');
  await run(() => richEditor.querySelector('[data-rich-text-export-draft]').click());
  assert.equal(await run(() => exportCalls), 1);
  await run(() => richEditor.querySelector('[data-rich-text-save-retry]').click());
  await waitFor('writes.length === 4');
  assert.equal(await run(() => writes[3].text), '起始');
  await run(() => writes[3].resolve());
  await waitFor("saveLabel() === '已保存'");
  await run(() => richEditor.querySelector('[data-rich-text-close]').click());
  await waitFor('!richEditor.open');
  assert.deepEqual(await run(() => [writes.length, applyCalls]), [4, 0], 'closing an acknowledged value does not write a second time');

  await run(() => { richEditor = openAutosave(); replaceBody('等待确认'); richEditor.querySelector('[data-rich-text-close]').click(); });
  await waitFor('writes.length === 5');
  assert.equal(await run(() => richEditor.querySelector('[data-rich-text-save-continue]')?.hidden === false), true, 'close wait can be canceled');
  await run(() => { richEditor.querySelector('[data-rich-text-save-continue]').click(); replaceBody('继续编辑'); });
  assert.deepEqual(await run(() => [richEditor.open, richBody().textContent, writes.length]), [true, '继续编辑', 5]);
  await run(() => writes[4].resolve());
  await waitFor('writes.length === 6');
  assert.deepEqual(await run(() => [richEditor.open, writes[5].text]), [true, '继续编辑'], 'an old close request does not resume or overlap the new save');
  await run(() => { writes[5].resolve(); richEditor.close(); });

  await run(() => { richEditor = openAutosave(); replaceBody('排队'); richEditor.close(); });
  await new Promise(resolve => setTimeout(resolve, 800));
  assert.equal(await run(() => writes.length), 6, 'disposing an editor cancels a queued write');

  await run(() => {
    richEditor = openAutosave();
    richBody().dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    replaceBody('输入法临时值');
  });
  await new Promise(resolve => setTimeout(resolve, 800));
  assert.equal(await run(() => writes.length), 6, 'IME interim text stays out of the queue');
  await run(() => richBody().dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })));
  await waitFor('writes.length === 7');
  assert.equal(await run(() => writes[6].text), '输入法临时值');
  await run(() => writes[6].resolve());
  await waitFor("saveLabel() === '已保存'");
  await run(() => { replaceBody('原排队值'); replaceBody('x'.repeat(32768)); });
  await new Promise(resolve => setTimeout(resolve, 800));
  assert.deepEqual(await run(() => [writes.length, saveLabel(), !!richEditor.querySelector('[data-rich-text-error]').textContent]), [7, '保存已暂停', true], 'invalid data prevents the previous queued draft from saving');
  await run(() => replaceBody('修正后的文本'));
  await waitFor('writes.length === 8');
  assert.equal(await run(() => writes[7].text), '修正后的文本');
  await run(() => { writes[7].resolve(); richEditor.close(); });
});

test('rich text mentions use the table contacts, signed-in identity and stored cloud links', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id: 'owner', title: '负责人', type: 'contact' },
      { id: 'files', title: '附件', type: 'attachment' }, { id: 'notes', title: '备注', type: 'richText' });
    Object.assign(table.records[0].values, {
      owner: [{ id: 'author-1', name: '李晓岚' }],
      files: [{ name: '项目规范', url: 'https://www.kdocs.cn/l/demoFixture' },
        { name: '本地文件.pdf', url: 'local-asset:a_' + '1'.repeat(32), mime: 'application/pdf' }],
      notes: { format: 'wenshu-rich-text', nodes: ['核对：'] },
    });
    await reopen(true, { actorContact: { id: 'verified-editor', name: '当前协作者' } });
    document.querySelector('#app [data-record-row=a] [data-rich-text-open]').click();
  })()`);
  const click = selector => h.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const openMentions = async () => {
    await click('.sd-rich-text-insert > summary');
    assert.equal(await h.evaluate(`!!document.querySelector('[data-rich-text-insert=mention]')`), true);
    await click('[data-rich-text-insert=mention]');
  };
  await openMentions();
  const results = selector => h.evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(selector)}), button => button.textContent.trim())`);
  const selector = '[data-rich-text-mention-target]';
  assert.deepEqual((await results(selector)).sort(), ['当前协作者', '李晓岚', '项目规范'].sort());
  const pick = label => h.evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(item => item.textContent.trim() === ${JSON.stringify(label)}).click()`);
  await pick('李晓岚');
  await openMentions();
  await pick('项目规范');
  await click('[data-rich-text-apply]');
  await h.evaluate('editor.save()');
  assert.deepEqual(await h.evaluate(`(() => {
    const find = nodes => nodes.flatMap(node => node?.tag === 'mention' ? [node] : find(node?.children ?? []));
    return find(persisted.at(-1).tables[0].records[0].values.notes.nodes);
  })()`), [
    { tag: 'mention', kind: 'person', target: 'author-1', label: '李晓岚' },
    { tag: 'mention', kind: 'document', target: 'https://www.kdocs.cn/l/demoFixture', label: '项目规范' },
  ]);
  await h.evaluate(`(() => { showReader(); document.querySelector('#reader [data-record-row=a] [data-rich-text-open]').click(); })()`);
  assert.equal(await h.evaluate(`document.querySelector('#reader [data-rich-text-content] a').href`), 'https://www.kdocs.cn/l/demoFixture');
  assert.equal(await h.evaluate(`!!document.querySelector('#reader [data-rich-text-insert=mention]')`), false);
});

test('rich text tables choose dimensions with arrow keys or the pointer and keep empty rows after reopening', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.send('Emulation.setDeviceMetricsOverride', { width: 370, height: 640, deviceScaleFactor: 1, mobile: false });
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'notes', title: '备注', type: 'richText' });
    await reopen();
  })()`);
  const toggle = '[data-rich-text-insert=table]';
  const options = '[data-rich-text-table-options]';
  const dialog = '[data-smart-rich-text-dialog]';
  const table = `${dialog} [data-rich-text-content] table`;
  const openEditor = () => h.evaluate(`document.querySelector('#app [data-record-row=a] [data-rich-text-open]').click()`);
  const press = async (key, windowsVirtualKeyCode) => {
    await h.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode, ...(key === 'Enter' ? { text: '\r' } : {}) });
    await h.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode });
  };
  const dimensions = () => h.evaluate(`Array.from(document.querySelector('${table}').rows, row => row.cells.length)`);
  await openEditor();
  await h.evaluate(`(() => {
    document.querySelector('.sd-rich-text-insert > summary').click();
    document.querySelector('${toggle}').focus();
  })()`);
  await press('Enter', 13);
  assert.equal(await h.evaluate(`document.querySelector('${table}') === null`), true, 'opening the dimensions must not insert a fixed table');
  assert.equal(await h.evaluate(`document.activeElement.closest('${options}') !== null`), true);
  for (const [key, code] of [['ArrowDown', 40], ['ArrowDown', 40], ['ArrowRight', 39], ['ArrowRight', 39], ['ArrowRight', 39]]) await press(key, code);
  assert.equal(await h.evaluate(`document.activeElement.getAttribute('aria-label')`), '3 行 × 4 列');
  await press('Escape', 27);
  assert.equal(await h.evaluate(`document.activeElement.matches('${toggle}') && document.querySelector('${options}').hidden`), true);
  assert.equal(await h.evaluate(`document.querySelector('${table}') === null`), true);
  await press('Enter', 13);
  const point = await h.evaluate(`(() => {
    const option = document.querySelector('${options} button[aria-label="3 行 × 4 列"]');
    const { left, right, top, bottom } = option.getBoundingClientRect();
    return { x: (left + right) / 2, y: (top + bottom) / 2, fits: left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight };
  })()`);
  const { x, y, fits } = point;
  assert.equal(fits, true, 'dimension choices fit the narrow editor');
  await h.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  assert.equal(await h.evaluate(`document.querySelector('${options} output').textContent`), '3 行 × 4 列');
  for (const type of ['mousePressed', 'mouseReleased']) await h.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  assert.deepEqual(await dimensions(), [4, 4, 4]);
  assert.equal(await h.evaluate(`getSelection().anchorNode === document.querySelector('${table} td')`), true);
  await h.evaluate(`document.querySelector('[data-rich-text-apply]').click()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate(`(async () => {
    sample = JSON.parse(JSON.stringify(persisted.at(-1)));
    await reopen();
  })()`);
  await openEditor();
  assert.deepEqual(await dimensions(), [4, 4, 4]);
  const editedTable = await h.evaluate(`(() => {
    const cells = document.querySelectorAll('${table} td');
    for (const [cell, text] of [[cells[0], '首格'], [cells[11], '末格']]) {
      window.getSelection().collapse(cell, 0);
      document.execCommand('insertText', false, text);
    }
    return [cells[0].textContent, cells[11].textContent];
  })()`);
  assert.deepEqual(editedTable, ['首格', '末格']);
  await h.evaluate(`document.querySelector('[data-rich-text-apply]').click()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate(`(() => {
    sample = JSON.parse(JSON.stringify(persisted.at(-1)));
    showReader();
    document.querySelector('#reader [data-record-row=a] [data-rich-text-open]').click();
  })()`);
  assert.deepEqual(await dimensions(), [4, 4, 4]);
  const readOnlyTable = await h.evaluate(`(() => {
    const cells = document.querySelectorAll('#reader ${table} td');
    return [cells[0].textContent, cells[11].textContent, cells[0].isContentEditable];
  })()`);
  assert.deepEqual(readOnlyTable, ['首格', '末格', false]);
  assert.equal(await h.evaluate(`document.querySelector('#reader ${toggle}') === null`), true);
});

test('rich text table insertion respects the document node limit and leaves the existing draft editable', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const table = '[data-smart-rich-text-dialog] [data-rich-text-content] table';
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'notes', title: '备注', type: 'richText' });
    sample.tables[0].records[0].values.notes = {
      format: 'wenshu-rich-text', nodes: Array.from({ length: 490 }, () => ({ tag: 'p', children: ['原段落'] })),
    };
    await reopen();
    document.querySelector('#app [data-record-row=a] [data-rich-text-open]').click();
    document.querySelector('.sd-rich-text-insert > summary').click();
    document.querySelector('[data-rich-text-insert=table]').click();
    document.querySelector('[data-rich-text-table-options] button[aria-label="8 行 × 8 列"]')?.click();
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('${table}') === null`), true);
  assert.match(await h.evaluate(`document.querySelector('[data-rich-text-error]').textContent`), /节点数量/);
  assert.equal(await h.evaluate(`document.querySelectorAll('[data-rich-text-content] p').length`), 490);
  await h.evaluate(`document.querySelector('[data-rich-text-table-options] button[aria-label="1 行 × 1 列"]').click()`);
  assert.equal(await h.evaluate(`document.querySelectorAll('${table} td').length`), 1);
  await h.evaluate(`document.querySelector('[data-rich-text-apply]').click()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.equal(await h.evaluate(`persisted[0].tables[0].records[0].values.notes.nodes.length`), 491);
});

test('rich text columns support keyboard cancellation and independent text, table and link editing', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'notes', title: '备注', type: 'richText' });
    await reopen();
    document.querySelector('#app [data-record-row=a] [data-rich-text-open]').click();
  })()`);
  const dialog = '[data-smart-rich-text-dialog]';
  const toggle = '[data-rich-text-insert=columns]';
  const layout = `${dialog} [data-rich-text-columns]`;
  const column = `${layout} > [data-rich-text-column]`;
  const openInsert = '.sd-rich-text-insert > summary';
  const click = selector => h.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const press = async (key, windowsVirtualKeyCode) => {
    await h.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode, ...(key === 'Enter' ? { text: '\r' } : {}) });
    await h.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode });
  };
  await click(openInsert);
  assert.equal(await h.evaluate(`document.querySelector('${toggle}')?.textContent.trim().startsWith('分栏') ?? false`), true);
  await h.evaluate(`document.querySelector('${toggle}').focus()`);
  await press('Enter', 13);
  assert.equal(await h.evaluate(`document.activeElement.getAttribute('data-rich-text-column-count')`), '2');
  await press('Escape', 27);
  assert.equal(await h.evaluate(`document.activeElement.matches('${toggle}') && document.querySelector('${layout}') === null`), true);
  await press('Enter', 13);
  await press('Tab', 9);
  assert.equal(await h.evaluate(`document.activeElement.getAttribute('data-rich-text-column-count')`), '3');
  await press('Enter', 13);
  assert.equal(await h.evaluate(`document.activeElement === document.querySelector('${column}')`), true);
  assert.equal(await h.evaluate(`document.querySelector('${layout}').nextElementSibling.localName`), 'p');
  await h.send('Input.insertText', { text: '左栏' });
  await press('Enter', 13);
  await h.send('Input.insertText', { text: '第二段' });
  await press('Tab', 9);
  assert.equal(await h.evaluate(`document.activeElement === document.querySelectorAll('${column}')[1]`), true);
  await h.send('Input.insertText', { text: '中栏' });
  await click(openInsert);
  await click('[data-rich-text-insert=table]');
  await click('[data-rich-text-table-options] button[aria-label="1 行 × 1 列"]');
  assert.equal(await h.evaluate(`document.querySelectorAll('${column}')[1].querySelectorAll('table td').length`), 1);
  await press('Tab', 9);
  assert.equal(await h.evaluate(`document.activeElement === document.querySelectorAll('${column}')[2]`), true);
  assert.equal(await h.evaluate(`document.activeElement.contains(getSelection().anchorNode)`), true, 'Tab places the insertion point in the focused column');
  await click(openInsert);
  await click('[data-rich-text-insert=link]');
  await h.evaluate(`(() => {
    document.querySelector('[data-rich-text-url]').value = 'https://example.invalid/columns';
    document.querySelector('[data-rich-text-label]').value = '右栏资料';
    document.querySelector('[data-rich-text-insert-apply]').click();
  })()`);
  assert.equal(await h.evaluate(`document.querySelectorAll('${column}')[2].querySelector('a')?.textContent`), '右栏资料');
  const geometry = () => h.evaluate(`[...document.querySelectorAll('${column}')].map(node => {
    const { left, top, width } = node.getBoundingClientRect(); return { left, top, width };
  })`);
  const desktop = await geometry();
  assert.equal(desktop.length, 3);
  assert.ok(desktop.every(pos => pos.top === desktop[0].top && Math.abs(pos.width - desktop[0].width) < 1));
  assert.ok(desktop[0].left < desktop[1].left && desktop[1].left < desktop[2].left);
  await click('[data-rich-text-apply]');
  assert.equal(await h.evaluate('await editor.save()'), true);
  const stored = await h.evaluate(`persisted.at(-1).tables[0].records[0].values.notes.nodes.find(node => node.layout === 'columns')`);
  assert.equal(stored.children.length, 3);
  assert.match(JSON.stringify(stored.children[0]), /左栏.*第二段/u);
  assert.match(JSON.stringify(stored.children[1]), /中栏.*"tag":"table"/u);
  assert.match(JSON.stringify(stored.children[2]), /https:\/\/example.invalid\/columns/u);
  await h.send('Emulation.setDeviceMetricsOverride', { width: 370, height: 640, deviceScaleFactor: 1, mobile: false });
  await h.evaluate(`(() => {
    sample = JSON.parse(JSON.stringify(persisted.at(-1)));
    showReader();
    document.querySelector('#reader [data-record-row=a] [data-rich-text-open]').click();
  })()`);
  const narrow = await geometry();
  assert.ok(narrow.every(pos => pos.left === narrow[0].left && Math.abs(pos.width - narrow[0].width) < 1));
  assert.ok(narrow[0].top < narrow[1].top && narrow[1].top < narrow[2].top);
  assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('#reader ${column}')].map(node => [node.textContent, node.isContentEditable])`),
    [['左栏第二段', false], ['中栏', false], ['右栏资料', false]]);
});

test('rich text inserts code, quote and divider as independent blocks, with undo and quote keyboard exit', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const body = '[data-smart-rich-text-dialog] [data-rich-text-content]';
  const click = selector => h.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const insert = async kind => {
    await click('.sd-rich-text-insert > summary');
    await click(`[data-rich-text-insert=${kind}]`);
  };
  const pressEnter = async () => {
    const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
    await h.send('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', ...key });
    await h.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
  };
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'notes', title: '备注', type: 'richText' });
    sample.tables[0].records[0].values.notes = { format: 'wenshu-rich-text', nodes: [
      { tag: 'div', layout: 'columns', children: [
        { tag: 'div', children: [{ tag: 'p', children: ['保留正文'] }] },
        { tag: 'div', children: [{ tag: 'p', children: ['右栏原样'] }] },
      ] },
    ] };
    await reopen();
    document.querySelector('#app [data-record-row=a] [data-rich-text-open]').click();
    const column = document.querySelector('[data-rich-text-column]');
    column.focus();
    getSelection().collapse(column.querySelector('p').firstChild, 4);
  })()`);
  const first = `${body} [data-rich-text-column]:first-child`;
  await insert('code');
  assert.deepEqual(await h.evaluate(`Array.from(document.querySelector('${first}').children).slice(0, 2).map(node => [node.localName, node.textContent])`),
    [['p', '保留正文'], ['pre', '']]);
  await click('[data-rich-text-command=undo]');
  assert.equal(await h.evaluate(`document.querySelector('${first} pre')`), null);
  await click('[data-rich-text-command=redo]');
  await h.evaluate(`getSelection().collapse(document.querySelector('${first} pre'), 0)`);
  const code = 'const sample = "<b>原样</b>";\n  next();';
  await h.send('Input.insertText', { text: code });
  assert.equal(await h.evaluate(`document.querySelector('${first} pre').innerText`), code);
  await pressEnter();
  assert.equal(await h.evaluate(`document.querySelector('${first} pre').contains(getSelection().anchorNode)`), true);
  await h.evaluate(`getSelection().selectAllChildren(document.querySelector('${first} pre'))`);
  await click('[data-rich-text-command=bold]');
  assert.equal(await h.evaluate(`document.querySelector('${first} pre b, ${first} pre strong')`), null);
  await insert('divider');
  assert.equal(await h.evaluate(`document.querySelector('${first} > hr')?.previousElementSibling.localName`), 'pre');
  await click('[data-rich-text-command=undo]');
  assert.equal(await h.evaluate(`document.querySelector('${first} > hr')`), null);
  await click('[data-rich-text-command=redo]');
  assert.equal(await h.evaluate(`document.querySelector('${first} > hr')?.previousElementSibling.localName`), 'pre');
  await h.evaluate(`(() => {
    const divider = document.querySelector('${first} > hr');
    getSelection().collapse(divider.parentNode, [...divider.parentNode.childNodes].indexOf(divider) + 1);
  })()`);
  await insert('quote');
  await h.send('Input.insertText', { text: '引用文字' });
  await pressEnter();
  assert.equal(await h.evaluate(`document.querySelector('${first} blockquote').contains(getSelection().anchorNode)`), true);
  await pressEnter();
  assert.equal(await h.evaluate(`document.querySelector('${first} blockquote').contains(getSelection().anchorNode)`), false);
  await h.send('Input.insertText', { text: '引用后正文' });
  assert.equal(await h.evaluate(`document.querySelector('${first} blockquote').textContent`), '引用文字');
  await click('[data-rich-text-apply]');
  assert.equal(await h.evaluate('await editor.save()'), true);
  const stored = await h.evaluate(`persisted.at(-1).tables[0].records[0].values.notes.nodes[0].children[0].children`);
  assert.deepEqual(stored.find(node => node.tag === 'pre').children, [code + '\n']);
  assert.deepEqual(stored.find(node => node.tag === 'hr'), { tag: 'hr' });
  assert.match(JSON.stringify(stored.find(node => node.tag === 'blockquote')), /引用文字/u);
  await h.evaluate(`(() => {
    showReader();
    document.querySelector('#reader [data-record-row=a] [data-rich-text-open]').click();
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('#reader ${first} pre').textContent`), code + '\n');
  assert.equal(await h.evaluate(`document.querySelector('#reader ${first} blockquote').isContentEditable`), false);
  assert.match(await h.evaluate(`document.querySelector('#reader ${body} [data-rich-text-column]:last-child').textContent`), /右栏原样/u);
});

test('rich text image insertion passes a file through the host callback and preserves the asset address', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'notes', title: '图文记录', type: 'richText' });
    window.uploadedRichImages = [];
    await reopen(true, { async uploadRichTextImage(file) {
      window.uploadedRichImages.push([file.name, file.type]);
      return { src: '/assets/qa-image.png', alt: '测试图' };
    } });
    document.querySelector('[data-record-row=a] [data-rich-text-open]').click();
    document.querySelector('[data-rich-text-insert=image]').click();
    const input = document.querySelector('[data-rich-text-file]');
    const files = new DataTransfer();
    files.items.add(new File(['sample'], 'source.png', { type: 'image/png' }));
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  assert.deepEqual(await h.evaluate('uploadedRichImages'), [['source.png', 'image/png']]);
  assert.equal(await h.evaluate(`document.querySelector('[data-rich-text-content] img').getAttribute('src')`), '/assets/qa-image.png');
  await h.evaluate(`document.querySelector('[data-rich-text-apply]').click()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.match(await h.evaluate(`JSON.stringify(persisted[0].tables[0].records[0].values.notes)`), /"tag":"img","src":"\/assets\/qa-image.png","alt":"测试图"/);
});

async function setupRelationWithLookups(t, { currentLimit = 5, targetLimit = 3 } = {}) {
  const { evaluate, send, shot } = await setup(t);
  await evaluate(`(async () => {
    const fill = (fields, until) => {
      for (let index = fields.length; index < until; index++) {
        fields.push({ id: 'spare_' + index, title: '附加字段 ' + index, type: 'text' });
      }
      return fields;
    };
    fill(sample.tables[0].fields, ${currentLimit});
    sample.tables.push({ id: 'stock', title: '物料目录', fields: fill([
      { id: 'name', title: '物料名称', type: 'text' }, { id: 'cost', title: '单价', type: 'number' },
      { id: 'category', title: '分类', type: 'text' },
    ], ${targetLimit}), records: [{ id: 'item_a', values: { name: '皮带', cost: 12, category: '零件' } }],
    views: [{ id: 'stock_grid', title: '表格', type: 'grid', options: {} }] });
    await reopen();
    window.relationLookupForm = () => document.querySelector('[data-panel-form]');
    window.relationLookupField = id => document.querySelector('[data-record-link-lookup-field="' + id + '"]');
    window.relationLookupCounts = () => editor.getDocument().tables.map(table => table.fields.length);
    window.relationLookupSubmit = () => relationLookupForm().requestSubmit();
    window.relationLookupQuery = value => {
      const search = document.querySelector('[data-record-link-lookup-search]');
      search.value = value;
      search.dispatchEvent(new Event('input', { bubbles: true }));
    };
    window.relationLookupPicked = () => [...document.querySelectorAll('[data-record-link-lookup-field]:checked')]
      .map(input => input.dataset.recordLinkLookupField);
  })()`);
  const open = async type => {
    await evaluate(`document.querySelector('[data-action=field-add]').click()`);
    await evaluate(`(() => {
      document.querySelector('[data-field-type-toggle]').click();
      document.querySelector('[data-choose-type=${type}]').click();
      const form = relationLookupForm();
      form.elements.title.value = '关联物料';
      form.elements.title.dispatchEvent(new Event('input', { bubbles: true }));
      const table = form.elements.recordLinkTableId;
      table.value = 'stock';
      table.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
  };
  return { evaluate, send, shot, open };
}

test('a new single relation waits for a source and only shows settings for the chosen mode', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send } = await setupRelationWithLookups(t);
  await evaluate(`document.querySelector('[data-action=field-add]').click()`);
  const result = await evaluate(`(() => {
    document.querySelector('[data-field-type-toggle]').click();
    document.querySelector('[data-choose-type=recordLink]').click();
    const form = relationLookupForm();
    const source = form.elements.recordLinkTableId;
    const scope = form.querySelector('[data-link-scope-trigger]');
    const chooseScope = selector => {
      scope.click();
      if (selector !== '[data-link-scope-choice=all]') {
        form.querySelector('[data-link-scope-next=specified]').click();
        if (selector.startsWith('[data-link-scope-view=')) form.querySelector('[data-link-scope-next=views]').click();
      }
      form.querySelector(selector).click();
    };
    const submit = form.querySelector('footer > button[type=submit]');
    const visible = selector => !!form.querySelector(selector)?.getClientRects().length;
    const displayMode = form.querySelector('[data-link-display-mode]');
    const showDisplay = () => visible('[data-record-link-display]');
    const change = (control, value) => {
      control.value = value;
      control.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const initial = [source.value, source.selectedOptions[0].textContent, submit.disabled, visible('[data-link-mode]')];
    change(source, 'stock');
    const manual = [scope.querySelector('[data-link-scope-label]').textContent, submit.disabled, visible('[data-link-mode]'), visible('[data-link-manual]'), visible('[data-link-scope-trigger]'), showDisplay()];
    chooseScope('[data-link-scope-choice=conditions]');
    const conditional = [submit.disabled, showDisplay(), displayMode.value];
    const filterValue = form.querySelector('[data-record-link-filter] [data-lookup-literal]');
    const defaultFilter = [
      form.querySelector('[data-record-link-filter] [data-lookup-target-key]').value,
      form.querySelector('[data-record-link-filter] [data-lookup-operator]').value,
      filterValue?.value ?? null,
    ];
    if (filterValue) change(filterValue, '合成条件');
    change(displayMode, 'specified');
    const allowsCompleteFilter = !submit.disabled;
    chooseScope('[data-link-scope-choice=all]');
    const allAgain = showDisplay();
    chooseScope('[data-link-scope-choice=conditions]');
    const cleared = [submit.disabled, showDisplay(), displayMode.value, form.querySelector('[data-record-link-filter] [data-lookup-literal]')?.value ?? null];
    chooseScope('[data-link-scope-view=stock_grid]');
    const viewScope = [submit.disabled, showDisplay()];
    form.elements.recordLinkMultiple.click();
    form.querySelector('[name=recordLinkMode][value=automatic]').click();
    const automatic = [submit.disabled, visible('[data-link-manual]'), visible('[data-link-scope-trigger]'), form.querySelector('[data-link-automatic] legend').textContent];
    const defaultMatch = ['target', 'operator', 'current'].map(part => form.querySelector('[data-match-' + part + ']').value);
    change(form.querySelector('[data-match-current]'), 'title');
    const complete = !submit.disabled;
    form.querySelector('[data-match-add]').click();
    const incomplete = submit.disabled;
    form.querySelector('[data-link-match-rule]:last-child [data-match-remove]').click();
    const removed = !submit.disabled;
    form.querySelector('[name=recordLinkMode][value=manual]').click();
    const restored = [form.elements.recordLinkScope.value, submit.disabled, visible('[data-link-scope-trigger]'), form.elements.recordLinkMultiple.checked];
    form.querySelector('[name=recordLinkMode][value=automatic]').click();
    const retainedMatch = form.querySelector('[data-match-current]').value;
    form.querySelector('[name=recordLinkMode][value=manual]').click();
    return { initial, manual, conditional, defaultFilter, allowsCompleteFilter, allAgain, cleared, viewScope, automatic, defaultMatch, complete, incomplete, removed, restored, retainedMatch };
  })()`);
  assert.deepEqual(result, {
    initial: ['', '请选择数据表', true, false],
    manual: ['全部记录', false, true, true, true, false],
    conditional: [true, true, 'all'], defaultFilter: ['name', 'eq', ''], allowsCompleteFilter: true,
    allAgain: false, cleared: [true, true, 'all', ''], viewScope: [false, false],
    automatic: [true, false, false, '设置匹配条件'],
    defaultMatch: ['name', 'eq', ''],
    complete: true, incomplete: true, removed: true,
    restored: ['', false, true, false], retainedMatch: 'title',
  });
  await send('Emulation.setDeviceMetricsOverride', { width:375, height:680, deviceScaleFactor:1, mobile:false });
  await evaluate(`relationLookupForm().querySelector('[data-link-scope-trigger]').focus()`);
  for (const [key, keyCode, selection] of [
    ['ArrowDown', 40, '[data-link-scope-choice=all]'], ['ArrowDown', 40, '[data-link-scope-next=specified]'],
    ['ArrowRight', 39, '[data-link-scope-choice=conditions]'], ['ArrowDown', 40, '[data-link-scope-next=views]'],
    ['ArrowRight', 39, '[data-link-scope-view=stock_grid]'], ['Escape', 27, '[data-link-scope-trigger]'],
  ]) {
    await send('Input.dispatchKeyEvent', { type:'keyDown', key, code:key, windowsVirtualKeyCode:keyCode });
    await send('Input.dispatchKeyEvent', { type:'keyUp', key, code:key, windowsVirtualKeyCode:keyCode });
    assert.equal(await evaluate(`document.activeElement.matches(${JSON.stringify(selection)})`), true);
    assert.equal(await evaluate(`(() => {
      const bounds = document.activeElement.getBoundingClientRect();
      return bounds.width > 0 && bounds.left >= 0 && bounds.right <= innerWidth;
    })()`), true);
  }
  await evaluate(`relationLookupForm().querySelector('[data-link-scope-trigger]').click()`);
  await evaluate('editor.setEditable(false)');
  assert.equal(await evaluate(`relationLookupForm().querySelector('[data-link-scope-menu]').hidden`), true);
  await evaluate('editor.setEditable(true)');
  assert.equal(await evaluate(`relationLookupForm().querySelector('[data-link-scope-trigger]').disabled`), false);
  await evaluate(`relationLookupForm().querySelector('[data-action=panel-cancel]').click()`);
  assert.deepEqual(await evaluate('relationLookupCounts()'), [5, 3]);
});

test('manual association field settings select, remove and restore display columns', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, open, send, shot } = await setupRelationWithLookups(t);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const mode = '[data-link-display-mode]';
  const toggle = '[data-link-display-toggle]';
  const search = '[data-link-display-search]';
  const all = '[data-link-display-select-all]';
  const change = (selector, value) => evaluate(`(() => {
    const control = ${find(selector)};
    control.value = ${JSON.stringify(value)};
    control.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const chips = () => evaluate(`Array.from(document.querySelectorAll('[data-link-display-remove]'), item => item.dataset.linkDisplayRemove)`);
  await open('recordLink');
  await click('[data-link-scope-trigger]');
  await click('[data-link-scope-next=specified]');
  await click('[data-link-scope-choice=conditions]');
  await change('[data-record-link-filter] [data-lookup-target-key]', 'name');
  await change('[data-record-link-filter] [data-lookup-operand]', 'field');
  await change('[data-record-link-filter] [data-lookup-current-key]', 'title');
  assert.equal(await evaluate(`${find(mode)}?.selectedOptions[0].textContent`), '所有字段');
  await change(mode, 'specified');
  await click(toggle);
  assert.equal(await evaluate(`document.activeElement === ${find(search)}`), true);
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[data-link-display-field]')].map(input => [input.value, input.checked, input.disabled])`),
    [['name', true, true], ['cost', true, false], ['category', true, false]]);
  assert.equal(await evaluate(`${find('[data-link-display-remove=name]')} === null`), true);
  await click(all);
  assert.deepEqual(await chips(), []);
  await click('[data-link-display-field=category]');
  await click('[data-link-display-field=cost]');
  assert.deepEqual(await chips(), ['category', 'cost']);
  await click('[data-link-display-remove=category]');
  assert.deepEqual(await chips(), ['cost']);
  await evaluate(`(() => {
    const input = ${find(search)};
    input.value = '分类';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[data-link-display-field]')].filter(input => input.getClientRects().length).map(input => input.value)`), ['category']);
  await click(all);
  assert.deepEqual(await chips(), ['cost', 'category'], 'select all only affects matching fields');
  await evaluate(`${find(search)}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
  assert.equal(await evaluate(`${find(toggle)}.getAttribute('aria-expanded')`), 'false');
  assert.equal(await evaluate(`document.activeElement === ${find(toggle)}`), true);
  await click(toggle);
  assert.equal(await evaluate(`${find(search)}.value`), '');
  await evaluate(`${find('[data-panel-form] input[name=title]')}.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`);
  assert.equal(await evaluate(`${find(toggle)}.getAttribute('aria-expanded')`), 'false');
  await shot('smart-link-display-settings');
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 710, deviceScaleFactor: 1, mobile: false });
  assert.equal(await evaluate(`(() => {
    const bounds = ${find('[data-link-display-choice]')}.getBoundingClientRect();
    return bounds.width > 0 && bounds.left >= 0 && bounds.right <= innerWidth + 1;
  })()`), true, 'the field selector stays inside a narrow panel');
  await click(toggle);
  await shot('smart-link-display-settings-narrow');
  await evaluate('relationLookupSubmit()');
  const link = await evaluate(`editor.getDocument().tables[0].fields.find(field => field.title === '关联物料')`);
  assert.deepEqual(link?.recordLinkSettings.displayFieldIds, ['name', 'cost', 'category']);
  await evaluate('await editor.save()');
  await evaluate('await reopen()');
  await click(`[data-action=field-edit][data-field-id="${link.id}"]`);
  assert.equal(await evaluate(`${find(mode)}.value`), 'specified');
  assert.deepEqual(await chips(), ['cost', 'category']);
  await change('[name=recordLinkTableId]', 't');
  assert.equal(await evaluate(`${find(mode)}.value`), 'all');
  assert.deepEqual(await chips(), [], 'switching tables clears choices from the previous target');
});

test('opening an archived display selection keeps its order and existing serialized identifiers', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setupRelationWithLookups(t);
  await evaluate(`(async () => {
    sample.tables[0].fields.push(
      { id: 'legacy_link', title: '存档关联', type: 'recordLink', recordLinkSettings: {
        tableId: 'stock', multiple: true, displayFieldIds: ['category', 'cost'],
        filter: { mode: 'all', rules: [{ targetFieldId: 'name', currentFieldId: 'title' }] },
      } },
      { id: 'legacy_unscoped', title: '存档全部记录关联', type: 'recordLink',
        recordLinkSettings: { tableId: 'stock', multiple: true, displayFieldIds: ['cost'] } },
    );
    await reopen();
    document.querySelector('[data-action=field-edit][data-field-id=legacy_link]').click();
  })()`);
  await evaluate(`document.querySelector('[data-link-display-toggle]').click()`);
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[data-link-display-remove]')].map(button => button.dataset.linkDisplayRemove)`), ['category', 'cost']);
  assert.equal(await evaluate(`document.querySelector('[data-link-display-field=name]:checked:disabled') !== null`), true);
  assert.equal(await evaluate(`(() => {
    const search = document.querySelector('[data-link-display-search]');
    search.value = '未命中';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    search.dispatchEvent(new Event('change', { bubbles: true }));
    return !document.querySelector('[data-link-display-empty]').hidden && !editor.isDirty();
  })()`), true, 'searching an archived selection creates no draft');
  await evaluate('relationLookupSubmit()');
  assert.deepEqual(await evaluate(`editor.getDocument().tables[0].fields.find(field => field.id === 'legacy_link').recordLinkSettings.displayFieldIds`),
    ['category', 'cost']);
  await evaluate(`document.querySelector('[data-action=field-edit][data-field-id=legacy_unscoped]').click()`);
  assert.equal(await evaluate(`document.querySelector('[data-record-link-display]').hidden`), true);
  await evaluate('relationLookupSubmit()');
  assert.deepEqual(await evaluate(`editor.getDocument().tables[0].fields.find(field => field.id === 'legacy_unscoped').recordLinkSettings.displayFieldIds`), ['cost']);
});

test('new record links create selected lookup fields with their association', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send, shot, open } = await setupRelationWithLookups(t);
  await open('recordLink');
  assert.equal(await evaluate(`!!document.querySelector('aside[data-record-link-lookups]')?.getClientRects().length`), true,
    'new relations can select lookup fields to create');
  await evaluate(`(() => { relationLookupField('name').click(); relationLookupQuery('单价'); })()`);
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[data-record-link-lookup-field]')].filter(input => input.getClientRects().length)
    .map(input => input.dataset.recordLinkLookupField)`), ['cost']);
  await evaluate(`(() => { document.querySelector('[data-record-link-lookup-select-all]').click(); relationLookupQuery(''); })()`);
  assert.deepEqual(await evaluate('relationLookupPicked()'), ['name', 'cost']);
  assert.deepEqual(await evaluate('[relationLookupCounts(), persisted.length]'), [[5, 3], 0]);
  await shot('smart-link-create-lookups');
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 690, deviceScaleFactor: 1, mobile: false });
  assert.equal(await evaluate(`(() => {
    const bounds = document.querySelector('aside[data-record-link-lookups]').getBoundingClientRect();
    return bounds.width > 0 && bounds.left >= -1 && bounds.right <= innerWidth + 1;
  })()`), true);
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 950, deviceScaleFactor: 1, mobile: false });
  await evaluate(`relationLookupForm().querySelector('[data-action=panel-cancel]').click()`);
  assert.equal(await evaluate('relationLookupForm() === null'), true);
  assert.deepEqual(await evaluate('[relationLookupCounts(), persisted.length]'), [[5, 3], 0]);

  await open('recordLink');
  assert.deepEqual(await evaluate('relationLookupPicked()'), []);
  await evaluate(`(() => { relationLookupField('name').click(); relationLookupField('cost').click(); relationLookupSubmit(); })()`);
  const fields = await evaluate(`editor.getDocument().tables[0].fields.slice(-3)`);
  const [link, name, cost] = fields;
  assert.deepEqual(fields.map(field => [field.title, field.type]), [
    ['关联物料', 'recordLink'], ['引用物料名称 (物料目录)', 'lookup'], ['引用单价 (物料目录)', 'lookup'],
  ]);
  assert.equal(link.recordLinkSettings.tableId, 'stock');
  assert.equal(link.recordLinkSettings.reciprocalFieldId, undefined);
  assert.deepEqual(name.lookupSettings, { source: 'relation', linkFieldId: link.id, targetFieldId: 'name', aggregation: 'Origin' });
  assert.deepEqual(cost.lookupSettings, { source: 'relation', linkFieldId: link.id, targetFieldId: 'cost', aggregation: 'Origin' });
  assert.deepEqual(await evaluate('[relationLookupCounts(), persisted.length]'), [[8, 3], 0]);
  await evaluate(`document.querySelector('[data-record-row=a] [data-action=record-link-pick]').click()`);
  await evaluate(`(() => { document.querySelector('[data-record-link-option=item_a]').click(); relationLookupSubmit(); })()`);
  assert.equal(await evaluate('await editor.save()'), true);
  assert.deepEqual(await evaluate(`(() => {
    const values = persisted[0].tables[0].records[0].values;
    return [values['${link.id}'], values['${name.id}'], values['${cost.id}']];
  })()`), [['item_a'], null, null]);
  await evaluate('await reopen()');
  assert.deepEqual(await evaluate(`['${name.id}', '${cost.id}'].map(id => {
    const column = [...document.querySelectorAll('th[data-field-id]')].find(header => header.dataset.fieldId === id);
    return document.querySelector('[data-record-row=a]').cells[column.cellIndex].textContent.trim();
  })`), ['皮带', '12']);
});

test('new automatic links create lookup fields that follow read-only matches', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, open } = await setupRelationWithLookups(t);
  await open('recordLink');
  await evaluate(`(() => {
    document.querySelector('[name=recordLinkMode][value=automatic]').click();
    for (const [selector, id] of [['[data-match-target]', 'name'], ['[data-match-current]', 'title']]) {
      const control = document.querySelector(selector);
      control.value = id;
      control.dispatchEvent(new Event('change', { bubbles: true }));
    }
    relationLookupField('cost').click();
    relationLookupSubmit();
  })()`);
  const [link, price] = await evaluate('editor.getDocument().tables[0].fields.slice(-2)');
  assert.deepEqual(link.recordLinkSettings.rules, [{ currentFieldId: 'title', targetFieldId: 'name' }]);
  assert.equal(link.recordLinkSettings.mode, 'automatic');
  assert.equal(price.lookupSettings.linkFieldId, link.id);
  await evaluate(`(() => {
    const title = document.querySelector('[data-cell-record=a][data-cell-field=title]');
    title.value = '皮带';
    title.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.equal(await evaluate('await editor.save()'), true);
  assert.deepEqual(await evaluate(`(() => {
    const row = document.querySelector('[data-record-row=a]');
    const cell = id => row.cells[document.querySelector('th[data-field-id="' + id + '"]').cellIndex];
    const linkCell = cell('${link.id}');
    return [linkCell.textContent.trim(), !!linkCell.querySelector('[data-action=record-link-pick], input'),
      cell('${price.id}').textContent.trim()];
  })()`), ['皮带', false, '12']);
});

test('new bidirectional links and selected lookup fields undo together', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, open } = await setupRelationWithLookups(t);
  await open('recordLinkBoth');
  await evaluate(`(() => { relationLookupField('name').click(); relationLookupField('cost').click(); relationLookupSubmit(); })()`);
  assert.deepEqual(await evaluate('relationLookupCounts()'), [8, 4]);
  const [link, reverse, sources] = await evaluate(`(() => {
    const [current, target] = editor.getDocument().tables;
    const link = current.fields.find(field => field.title === '关联物料');
    return [link, target.fields.at(-1), current.fields.filter(field => field.type === 'lookup').map(field => field.lookupSettings.linkFieldId)];
  })()`);
  assert.equal(link.recordLinkSettings.reciprocalFieldId, reverse.id);
  assert.equal(reverse.recordLinkSettings.reciprocalFieldId, link.id);
  assert.deepEqual(sources, [link.id, link.id]);
  await evaluate(`document.querySelector('[data-action=undo]').click()`);
  assert.deepEqual(await evaluate('relationLookupCounts()'), [5, 3]);
  assert.equal(await evaluate('editor.isDirty()'), false);
});

test('deleting the associated data table preserves affected columns and allows repair after reopening', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, shot } = await setup(t);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const currentField = id => evaluate(`editor.getDocument().tables[0].fields.find(field => field.id === ${JSON.stringify(id)})`);
  await evaluate(`(async () => {
    const {applySmartDocumentOperations} = await import('/core/smart-document.js');
    const grid = [{ id:'grid', type:'grid', title:'表格' }];
    sample = applySmartDocumentOperations(sample, [
      { type:'table:add', table:{ id:'archive', title:'旧物料', fields:[{ id:'label', title:'品名', type:'text' }, { id:'cost', title:'库存', type:'number' }], records:[{ id:'belt', values:{ label:'旧皮带', cost:12 } }], views:grid } },
      { type:'table:add', table:{ id:'replacement', title:'新物料', fields:[{ id:'name2', title:'新品名', type:'text' }, { id:'cost2', title:'新库存', type:'number' }], records:[{ id:'newBelt', values:{ name2:'新皮带', cost2:18 } }], views:grid } },
      { type:'field:add', tableId:'t', field:{ id:'linked', title:'关联物料', type:'recordLink', recordLinkSettings:{ tableId:'archive', multiple:true } }, bidirectional:true },
      { type:'field:add', tableId:'t', field:{ id:'nameLookup', title:'物料名称', type:'lookup', lookupSettings:{ source:'relation', linkFieldId:'linked', targetFieldId:'label', aggregation:'Origin' } } },
      { type:'field:add', tableId:'t', field:{ id:'stockTotal', title:'库存总计', type:'statistic', lookupSettings:{ source:'match', tableId:'archive', targetFieldId:'cost', aggregation:'Sum' } } },
      { type:'record:update', tableId:'t', recordId:'a', values:{ linked:['belt'] } },
    ]);
    sample.activeTableId = 't';
    await reopen();
  })()`);
  const removedTable = '[data-action=table-menu][data-table-id=archive]';
  await click(removedTable);
  await click('[data-action=table-remove]');
  await click('[data-panel-form] button[type=submit]');
  assert.deepEqual(await evaluate('editor.getDocument().tables.map(table => table.id)'), ['t', 'replacement']);
  const warnings = scope => evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(`${scope} th[data-smart-source-deleted]`)}), node => node.dataset.fieldId)`);
  assert.deepEqual(await warnings('#app'), ['linked', 'nameLookup', 'stockTotal']);
  assert.equal(await evaluate(`!!${find('[data-record-row=a] [data-action=record-link-pick][data-field-id=linked]')}`), false);
  await click('[data-action=undo]');
  assert.deepEqual(await warnings('#app'), []);
  assert.deepEqual(await evaluate('editor.getDocument().tables[0].records[0].values.linked'), ['belt']);
  await click('[data-action=redo]');
  assert.equal(await evaluate('await editor.save()'), true);
  await evaluate('await reopen()');
  await evaluate('showReader()');
  assert.deepEqual(await warnings('#reader'), ['linked', 'nameLookup', 'stockTotal']);
  await shot('deleted-association-source-grid');

  const reform = async (fieldId, settings) => {
    await click(`#app [data-action=field-edit][data-field-id=${fieldId}]`);
    const form = find('#app [data-panel-form]');
    assert.equal(await evaluate(`!!${form}.querySelector('[data-source-deleted-alert]')?.getClientRects().length`), true);
    if (fieldId === 'linked') await shot('deleted-association-source-settings');
    for (const [name, value] of Object.entries(settings)) {
      await evaluate(`(() => {const control = ${form}.elements[${JSON.stringify(name)}];control.value = ${JSON.stringify(value)};control.dispatchEvent(new Event('change', { bubbles:true }));})()`);
    }
    await evaluate(`${form}.requestSubmit()`);
  };
  await reform('linked', { recordLinkTableId:'replacement' });
  const repaired = (await currentField('linked')).recordLinkSettings;
  assert.equal(repaired.tableId, 'replacement');
  assert.equal(repaired.sourceDeleted, undefined);
  assert.ok(repaired.reciprocalFieldId);
  assert.deepEqual(await warnings('#app'), ['nameLookup', 'stockTotal']);
  await reform('stockTotal', { lookupSource:'table:replacement', lookupTargetField:'cost2' });
  assert.equal((await currentField('stockTotal')).lookupSettings.targetFieldId, 'cost2');
  assert.deepEqual(await warnings('#app'), ['nameLookup']);
  await reform('nameLookup', { lookupSource:'relation:linked', lookupTargetField:'name2' });
  assert.deepEqual(await warnings('#app'), []);
  await click('#app [data-record-row=a] [data-action=record-link-pick][data-field-id=linked]');
  await click('#app [data-record-link-option=newBelt]');
  await evaluate(`${find('#app [data-panel-form]')}.requestSubmit()`);
  assert.equal(await evaluate('await editor.save()'), true);
  await evaluate('await reopen()');
  const values = await evaluate(`['linked','nameLookup','stockTotal'].map(id => {
    const header = document.querySelector('#app th[data-field-id="' + id + '"]');
    return document.querySelector('#app [data-record-row=a]').cells[header.cellIndex].textContent.trim();
  })`);
  assert.match(values[0], /新皮带/u);
  assert.deepEqual(values.slice(1), ['新皮带', '18']);
});

for (const { currentLimit, targetLimit, type, label } of [
  { currentLimit: 99, targetLimit: 3, type: 'recordLink', label: 'not enough columns for the lookup fields' },
  { currentLimit: 5, targetLimit: 100, type: 'recordLinkBoth', label: 'no space for a reciprocal field' },
]) {
  test(`new links with selected lookups roll back when there is ${label}`, { skip: !executable, timeout: 60000 }, async t => {
    const { evaluate, open } = await setupRelationWithLookups(t, { currentLimit, targetLimit });
    await open(type);
    await evaluate(`(() => { relationLookupField('name').click(); relationLookupField('cost').click(); relationLookupSubmit(); })()`);
    assert.match(await evaluate(`document.querySelector('[data-panel-error]').textContent`), /字段.*上限|100/);
    assert.deepEqual(await evaluate('[relationLookupCounts(), relationLookupPicked(), persisted.length]'),
      [[currentLimit, targetLimit], ['name', 'cost'], 0]);
  });
}

async function setupLookupRelationCreation(t, { fullTarget = false, viewMinimum = 0 } = {}) {
  const { evaluate, send, shot } = await setup(t);
  await evaluate(`(async () => {
    const fields = [{ id: 'name', title: '品名', type: 'text' }, { id: 'cost', title: '金额', type: 'number' }];
    if (${fullTarget}) for (let index = fields.length; index < 100; index++) {
      fields.push({ id: 'extra_' + index, title: '附加列 ' + index, type: 'text' });
    }
    sample.tables.push({ id: 'stock', title: '物料目录', fields,
      records: [{ id: 'available', values: { name: '可用物料', cost: 12 } },
        { id: 'closed', values: { name: '停用物料', cost: 0 } }],
      views: [{ id: 'stock_grid', title: '可用物料', type: 'grid', options: {
        filters: [{ fieldId: 'cost', operator: 'gt', value: ${viewMinimum} }]
      } }] });
    await reopen();
    window.lookupCreationOuter = () => document.querySelector('[data-panel-form]');
    window.lookupCreationControl = name => document.querySelector('[data-lookup-create-' + name + ']');
    window.setLookupCreation = (control, value) => {
      if (control.type === 'checkbox') control.checked = value;
      else control.value = value;
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.dispatchEvent(new Event('change', { bubbles: true }));
    };
    window.openLookupCreation = () => setLookupCreation(lookupCreationOuter().elements.lookupSource, 'create-relation');
    window.lookupCreationCounts = () => editor.getDocument().tables.map(table => table.fields.length);
  })()`);
  await evaluate(`document.querySelector('[data-action=field-add]').click()`);
  await evaluate(`(() => {
    document.querySelector('[data-field-type-toggle]').click();
    document.querySelector('[data-choose-type=lookup]').click();
    setLookupCreation(lookupCreationOuter().elements.title, '物料金额');
  })()`);
  return { evaluate, send, shot };
}

test('lookup creation and bilateral settings save record display columns', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setupLookupRelationCreation(t);
  await evaluate(`(() => {
    openLookupCreation();
    setLookupCreation(lookupCreationControl('table'), 'stock');
    setLookupCreation(lookupCreationControl('title'), '物料关联');
  })()`);
  assert.equal(await evaluate(`lookupCreationControl('panel').querySelector('[data-link-display-mode]')?.value`), 'all');
  await evaluate(`(() => {
    const panel = lookupCreationControl('panel');
    setLookupCreation(panel.querySelector('[data-link-display-mode]'), 'specified');
    panel.querySelector('[data-link-display-toggle]').click();
    panel.querySelector('[data-link-display-select-all]').click();
    panel.querySelector('[data-link-display-field=cost]').click();
    lookupCreationControl('confirm').click();
  })()`);
  const link = await evaluate(`editor.getDocument().tables[0].fields.find(field => field.title === '物料关联')`);
  assert.deepEqual(link?.recordLinkSettings.displayFieldIds, ['name', 'cost']);
  assert.ok(link.recordLinkSettings.reciprocalFieldId);
  await evaluate(`lookupCreationOuter().querySelector('[data-action=panel-cancel]').click()`);
  await evaluate(`document.querySelector('[data-action=field-edit][data-field-id="${link.id}"]').click()`);
  assert.equal(await evaluate(`document.querySelector('[data-link-display-mode]').value`), 'specified');
  await evaluate(`document.querySelector('[data-link-display-remove=cost]').click()`);
  await evaluate(`document.querySelector('[data-panel-form]').requestSubmit()`);
  assert.deepEqual(await evaluate(`editor.getDocument().tables[0].fields.find(field => field.id === '${link.id}').recordLinkSettings.displayFieldIds`), ['name']);
});

test('lookup creates its relation inside the field settings and retains the outer draft', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send, shot } = await setupLookupRelationCreation(t);
  assert.match(await evaluate(`document.querySelector('[name=lookupSource] option[value=create-relation]')?.textContent ?? ''`),
    /创建一个关联字段/, 'lookup can create a relation when the table has none');
  await evaluate(`(() => {
    openLookupCreation();
    setLookupCreation(lookupCreationControl('title'), '未提交关联');
    lookupCreationOuter().requestSubmit();
  })()`);
  assert.deepEqual(await evaluate('lookupCreationCounts()'), [5, 2], 'the outer submit cannot confirm an open inner draft');
  await evaluate(`lookupCreationControl('cancel').click()`);
  assert.deepEqual(await evaluate(`[lookupCreationOuter().elements.title.value, !!document.querySelector('form[data-lookup-create-open]'), lookupCreationCounts()]`),
    ['物料金额', false, [5, 2]]);

  await evaluate(`(() => {
    openLookupCreation();
    setLookupCreation(lookupCreationControl('table'), 'stock');
  })()`);
  assert.equal(await evaluate(`lookupCreationControl('mode').value`), 'bidirectional');
  await evaluate(`(() => {
    setLookupCreation(lookupCreationControl('title'), '选用物料');
    setLookupCreation(lookupCreationControl('view'), 'stock_grid');
    setLookupCreation(lookupCreationControl('multiple'), false);
  })()`);
  const panelFits = `(() => {
    const frame = document.querySelector('.sd-editor').getBoundingClientRect();
    const panel = lookupCreationOuter().closest('.sd-panel').getBoundingClientRect();
    return panel.left >= frame.left && panel.right <= frame.right;
  })()`;
  assert.equal(await evaluate(panelFits), true, 'anchored lookup settings fit the editor after the panel widens');
  await shot('smart-lookup-create-relation');
  for (const width of [680, 375]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 760, deviceScaleFactor: 1, mobile: false });
    assert.equal(await evaluate(panelFits), true, `lookup settings fit a ${width}-pixel window`);
  }
  await evaluate(`lookupCreationControl('confirm').click()`);
  const [link, reverse] = await evaluate(`(() => {
    const [current, target] = editor.getDocument().tables;
    return [current.fields.find(field => field.title === '选用物料'), target.fields.find(field => field.type === 'recordLink')];
  })()`);
  assert.equal(link?.type, 'recordLink');
  assert.deepEqual(link.recordLinkSettings, { tableId: 'stock', viewId: 'stock_grid', multiple: false, reciprocalFieldId: reverse?.id });
  assert.deepEqual(reverse.recordLinkSettings, { tableId: 't', multiple: false, reciprocalFieldId: link.id });
  assert.deepEqual(await evaluate(`[lookupCreationOuter().elements.title.value, lookupCreationOuter().elements.lookupSource.value,
    !!document.querySelector('th[data-field-id="${link.id}"]'), lookupCreationCounts(), persisted.length]`),
  ['物料金额', 'relation:' + link.id, true, [6, 3], 0]);

  await evaluate(`(() => {
    setLookupCreation(lookupCreationOuter().elements.lookupTargetField, 'cost');
    if (lookupCreationOuter().elements.lookupAggregation.getClientRects().length) {
      throw Error('New lookup from an association shows an aggregation selector');
    }
    lookupCreationOuter().requestSubmit();
  })()`);
  const lookup = await evaluate(`editor.getDocument().tables[0].fields.find(field => field.title === '物料金额')`);
  assert.deepEqual(lookup?.lookupSettings, { source: 'relation', linkFieldId: link.id, targetFieldId: 'cost', aggregation: 'Origin' });
  await evaluate(`document.querySelector('[data-record-row=a] [data-action=record-link-pick]').click()`);
  assert.equal(await evaluate(`!!document.querySelector('[data-record-link-option=closed]')`), false);
  await evaluate(`(() => {
    document.querySelector('[data-record-link-option=available]').click();
    lookupCreationOuter().requestSubmit();
  })()`);
  assert.equal(await evaluate('await editor.save()'), true);
  assert.deepEqual(await evaluate(`[
    persisted[0].tables[0].records[0].values['${link.id}'],
    persisted[0].tables[1].records[0].values['${reverse.id}'],
    persisted[0].tables[0].records[0].values['${lookup.id}']
  ]`), [['available'], ['a'], null]);
  await evaluate('await reopen()');
  assert.equal(await evaluate(`document.querySelector('[data-record-row=a]').cells[document.querySelector('th[data-field-id="${lookup.id}"]').cellIndex].textContent.trim()`), '12');
});

test('lookup relation creation saves its own conditions for the grid picker', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setupLookupRelationCreation(t, { viewMinimum: 20 });
  await evaluate(`(() => {
    openLookupCreation();
    setLookupCreation(lookupCreationControl('table'), 'stock');
    setLookupCreation(lookupCreationControl('title'), '按金额筛选物料');
    setLookupCreation(lookupCreationControl('view'), '@conditions');
    const panel = lookupCreationControl('panel');
    const set = (selector, value) => setLookupCreation(panel.querySelector(selector), value);
    set('[data-lookup-target-key]', 'cost');
    set('[data-lookup-operator]', 'gt');
    set('[data-lookup-operand]', 'literal');
    set('[data-lookup-literal]', '0');
    lookupCreationControl('confirm').click();
  })()`);
  const link = await evaluate(`editor.getDocument().tables[0].fields.find(field => field.title === '按金额筛选物料')`);
  assert.deepEqual(link?.recordLinkSettings.filter, { mode: 'all', rules: [{ targetFieldId: 'cost', operator: 'gt', value: 0 }] });
  await evaluate(`lookupCreationOuter().querySelector('[data-action=panel-cancel]').click()`);
  assert.equal(await evaluate('await editor.save()'), true);
  await evaluate('await reopen()');
  await evaluate(`document.querySelector('[data-record-row=a] [data-action=record-link-pick][data-field-id="${link.id}"]').click()`);
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('[data-record-link-option]'), option => option.dataset.recordLinkOption)`),
    ['available']);
});

test('lookup relation creation keeps a same-table link single-direction and rejects revoked confirmation', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setupLookupRelationCreation(t);
  await evaluate(`(() => {
    openLookupCreation();
    setLookupCreation(lookupCreationControl('table'), 't');
    setLookupCreation(lookupCreationControl('title'), '待创建的关联');
    const confirm = lookupCreationControl('confirm');
    editor.setEditable(false);
    confirm.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  })()`);
  assert.deepEqual(await evaluate('lookupCreationCounts()'), [5, 2]);
  await evaluate(`(() => {
    editor.setEditable(true);
    if (!document.querySelector('form[data-lookup-create-open]')) openLookupCreation();
    setLookupCreation(lookupCreationControl('table'), 't');
    setLookupCreation(lookupCreationControl('title'), '前置任务');
  })()`);
  assert.equal(await evaluate(`lookupCreationControl('mode').value`), 'single');
  await evaluate(`lookupCreationControl('confirm').click()`);
  assert.deepEqual(await evaluate('lookupCreationCounts()'), [6, 2]);
  assert.deepEqual(await evaluate(`editor.getDocument().tables[0].fields.find(field => field.title === '前置任务').recordLinkSettings`),
    { tableId: 't', multiple: true });
  await evaluate(`lookupCreationOuter().querySelector('[data-action=panel-cancel]').click()`);
  assert.equal(await evaluate('lookupCreationOuter() === null'), true);
  assert.deepEqual(await evaluate('lookupCreationCounts()'), [6, 2], 'the confirmed relation is independent of the cancelled lookup');
  await evaluate(`document.querySelector('[data-action=undo]').click()`);
  assert.deepEqual(await evaluate('lookupCreationCounts()'), [5, 2]);
  assert.equal(await evaluate('editor.isDirty()'), false);
});

test('lookup relation creation cannot add a reciprocal field to a full source table', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setupLookupRelationCreation(t, { fullTarget: true });
  await evaluate(`(() => {
    openLookupCreation();
    setLookupCreation(lookupCreationControl('table'), 'stock');
    setLookupCreation(lookupCreationControl('title'), '超过上限的关联');
  })()`);
  assert.equal(await evaluate(`lookupCreationControl('mode').value`), 'bidirectional');
  await evaluate(`(() => {
    lookupCreationControl('confirm').dispatchEvent(new MouseEvent('click', { bubbles: true }));
  })()`);
  assert.deepEqual(await evaluate('lookupCreationCounts()'), [5, 100]);
  assert.equal(await evaluate('lookupCreationOuter().elements.title.value'), '物料金额');
  assert.match(await evaluate(`lookupCreationControl('error').textContent`), /字段.*上限/);
});

test('form previews automatic links, lookup and statistics from draft values without creating records', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push(
      { id: 'auto', title: '匹配物料', type: 'recordLink', recordLinkSettings: { tableId: 'stock', multiple: true, mode: 'automatic', rules: [{ currentFieldId: 'amount', targetFieldId: 'code' }] } },
      { id: 'material', title: '物料名称', type: 'lookup', lookupSettings: { source: 'relation', linkFieldId: 'auto', targetFieldId: 'name', aggregation: 'Origin' } },
      { id: 'inventory', title: '库存', type: 'statistic', lookupSettings: { source: 'relation', linkFieldId: 'auto', targetFieldId: 'inventory', aggregation: 'Sum' } },
      { id: 'hiddenLookup', title: '隐藏字段', type: 'lookup', lookupSettings: { source: 'relation', linkFieldId: 'auto', targetFieldId: 'name', aggregation: 'Origin' } },
    );
    table.views.find(view => view.id === 'form').options.hiddenFieldIds = ['hiddenLookup'];
    sample.tables.push({ id: 'stock', title: '库存资料', fields: [
      { id: 'name', title: '品名', type: 'text' }, { id: 'code', title: '编号', type: 'number' }, { id: 'inventory', title: '余量', type: 'number' },
    ], records: [
      { id: 'one', values: { name: '物料甲', code: 0, inventory: 4 } },
      { id: 'two', values: { name: '物料乙', code: 6, inventory: 9 } },
    ], views: [{ id: 'stock_grid', type: 'grid', title: '库存' }] });
    await reopen();
    await editor.selectView('form');
    window.formDerived = id => document.querySelector('[data-form-derived=' + id + ']')?.textContent.trim();
    window.enterForm = (id, value) => {
      const input = document.querySelector('[data-form-field=' + id + ']');
      input.focus(); input.value = value; input.dispatchEvent(new Event('input', { bubbles: true }));
    };
  })()`);
  assert.deepEqual(await h.evaluate(`['auto', 'material', 'inventory'].map(id => !!document.querySelector('[data-form-derived=' + id + ']'))`), [true, true, true]);
  assert.equal(await h.evaluate(`document.querySelector('[data-form-derived=hiddenLookup]') === null`), true);
  const waitFor = async (id, value) => {
    for (let retry = 0; retry < 40; retry++) {
      if (await h.evaluate(`formDerived('${id}') === '${value}'`)) return;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    assert.fail(`${id} did not show ${value}`);
  };
  await h.evaluate(`enterForm('amount', '0')`);
  await waitFor('inventory', '4');
  assert.deepEqual(await h.evaluate(`['auto', 'material'].map(formDerived)`), ['物料甲', '物料甲']);
  await h.shot('smart-form-derived-preview');
  assert.equal(await h.evaluate(`document.activeElement.dataset.formField`), 'amount');
  await h.evaluate(`document.querySelector('[data-form-derived-preview=auto] [data-action=record-link-preview]').click()`);
  assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('[data-linked-records-dialog][open] [data-linked-records-row]')].map(row => row.dataset.linkedRecordsRow)`), ['one']);
  const previewResult = await h.evaluate(`(() => {
    const dialog = document.querySelector('[data-linked-records-dialog][open]');
    const close = dialog.querySelector('[data-linked-records-close]');
    const hasNavigation = !!dialog.querySelector('[data-linked-records-source], [data-linked-records-open]');
    close.focus();
    close.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
    close.click();
    return { hasNavigation, draft: document.querySelector('[data-form-field=amount]').value };
  })()`);
  assert.deepEqual(previewResult, { hasNavigation: false, draft: '0' }, 'the modal must preserve the form draft and expose only usable actions');
  assert.equal(await h.evaluate(`editor.getDocument().tables[0].records.length`), 2);
  assert.equal(await h.evaluate(`persisted.length`), 0);
  await h.evaluate(`(() => { enterForm('amount', '6'); document.querySelector('[data-action=form-cancel]').click(); })()`);
  await waitFor('inventory', '0');
  await h.evaluate(`enterForm('amount', '无效输入')`);
  await waitFor('material', '—');
  await waitFor('inventory', '—');
  assert.equal(await h.evaluate(`!!document.querySelector('[data-form-derived-preview=auto] [data-action=record-link-preview]')`), false);
  await h.evaluate(`(() => { enterForm('title', '新增任务'); enterForm('amount', '6'); })()`);
  await waitFor('inventory', '9');
  await h.evaluate(`document.querySelector('[data-record-form]').requestSubmit()`);
  assert.equal(await h.evaluate(`await editor.save()`), true);
  assert.deepEqual(await h.evaluate(`(() => { const { values } = sample.tables[0].records.at(-1); return [values.title, values.amount, values.auto, values.material, values.inventory]; })()`),
    ['新增任务', 6, null, null, null]);
  await h.evaluate(`await editor.selectView('grid')`);
  assert.equal(await h.evaluate(`(() => {
    const id = sample.tables[0].records.at(-1).id;
    const column = document.querySelector('th[data-field-id=inventory]').cellIndex;
    return document.querySelector('[data-record-row=' + id + ']').cells[column].textContent.trim();
  })()`), '9');
  await h.evaluate(`await editor.selectView('form')`);
  await h.evaluate(`editor.setEditable(false)`);
  assert.equal(await h.evaluate(`document.querySelector('[data-form-derived=inventory]') === null`), true);
});

test('lookup settings switch between table and relation sources and refresh read-only results after edits', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'link', title: '供应商', type: 'recordLink', recordLinkSettings: { tableId: 'catalog', multiple: true } });
    sample.tables[0].records[0].values.link = ['supplier_a', 'supplier_c'];
    sample.tables.push({ id: 'catalog', title: '供应商目录', fields: [
      { id: 'key', title: '任务', type: 'text' }, { id: 'cost', title: '金额', type: 'number' },
    ], records: [
      { id: 'supplier_a', values: { key: '第一条', cost: 5 } },
      { id: 'supplier_b', values: { key: '第一条', cost: 7 } },
      { id: 'supplier_c', values: { key: '第二条', cost: 99 } },
    ], views: [{ id: 'catalog_view', title: '表格', type: 'grid', options: {} }] });
    await reopen();
    window.setLookup = (selector, value) => {
      const control = document.querySelector(selector);
      control.value = value;
      control.dispatchEvent(new Event('change', { bubbles: true }));
    };
    document.querySelector('[data-action=field-add]').click();
  })()`);
  assert.equal(await h.evaluate('!!document.querySelector("[data-choose-type=lookup]")'), true);
  await h.evaluate(`(() => {
    document.querySelector('[data-field-type-toggle]').click();
    document.querySelector('[data-choose-type=lookup]').click();
    const form = document.querySelector('[data-panel-form]');
    form.elements.title.value = '供应商金额';
  })()`);
  assert.deepEqual(await h.evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    return [form.elements.lookupSource.value, form.elements.lookupTargetField.value, form.elements.lookupAggregation.value,
      form.querySelector('[data-lookup-conditions]').hidden, form.querySelector('[data-lookup-target-key]')?.value, form.querySelector('[data-lookup-operator]')?.value,
      form.querySelector('[data-lookup-operand-toggle]')?.textContent.trim(), form.querySelector('[data-lookup-current-key]')?.value];
  })()`), ['table:t', 'title', 'Origin', false, 'title', 'eq', '用固定值', '']);
  assert.equal(await h.evaluate(`document.querySelector('[name=lookupAggregation]').getClientRects().length`), 0);
  assert.deepEqual(await h.evaluate(`(() => {
    const rule = document.querySelector('[data-lookup-rule]');
    return [[...rule.querySelector('[data-lookup-operator]').options].map(option => option.textContent),
      rule.querySelector('[data-lookup-current-key]').options[0].textContent];
  })()`), [['指定值', '等于', '不等于', '包含', '不包含', '开头是', '结尾是', '为空', '不为空'], '当前表的字段']);
  await h.evaluate(`document.querySelector('[data-panel-form]').requestSubmit()`);
  assert.match(await h.evaluate(`document.querySelector('[data-panel-error]').textContent`), /请选择当前数据表的查找字段/u);
  await h.evaluate(`setLookup('[name=lookupSource]', 'table:catalog')`);
  assert.deepEqual(await h.evaluate(`['[name=lookupTargetField]', '[data-lookup-target-key]', '[data-lookup-current-key]']
    .map(selector => document.querySelector(selector).value)`), ['key', 'key', '']);
  await h.evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    setLookup('[name=lookupTargetField]', 'cost');
    setLookup('[data-lookup-operator]', 'startsWith');
    setLookup('[data-lookup-current-key]', 'title');
    form.requestSubmit();
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('[data-panel-error]')?.textContent ?? ''`), '');
  const fieldId = await h.evaluate(`editor.getDocument().tables[0].fields.find(field => field.title === '供应商金额').id`);
  await h.evaluate(`window.lookupCell = () => document.querySelector('[data-record-row=a]').cells[document.querySelector('th[data-field-id="${fieldId}"]').cellIndex]`);
  assert.equal(await h.evaluate('lookupCell().textContent.trim()'), '5,7');
  assert.equal(await h.evaluate('!!lookupCell().querySelector("input")'), false);
  await h.evaluate(`(async () => {
    await editor.selectView('catalog_view', { tableId: 'catalog' });
    const cost = document.querySelector('[data-cell-record=supplier_a][data-cell-field=cost]');
    cost.value = '8';
    cost.dispatchEvent(new Event('input', { bubbles: true }));
    await editor.selectView('grid', { tableId: 't' });
  })()`);
  assert.equal(await h.evaluate('lookupCell().textContent.trim()'), '8,7');
  await h.evaluate(`document.querySelector('[data-action=field-edit][data-field-id="${fieldId}"]').click()`);
  assert.equal(await h.evaluate(`document.querySelector('[name=lookupSource]').value`), 'table:catalog');
  assert.deepEqual(await h.evaluate(`['[data-lookup-target-key]', '[data-lookup-operator]', '[data-lookup-current-key]']
    .map(selector => document.querySelector(selector).value)`), ['key', 'startsWith', 'title']);
  await h.evaluate(`(() => {
    setLookup('[name=lookupSource]', 'relation:link');
    setLookup('[name=lookupTargetField]', 'cost');
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('[name=lookupAggregation]').getClientRects().length`), 0);
  await h.evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    if (!form.querySelector('[data-lookup-target-key]')) form.querySelector('[data-lookup-rule-add]').click();
    setLookup('[data-lookup-target-key]', 'key');
    setLookup('[data-lookup-current-key]', 'title');
    form.requestSubmit();
  })()`);
  assert.equal(await h.evaluate('lookupCell().textContent.trim()'), '8');
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.equal(await h.evaluate(`persisted[0].tables[0].records[0].values['${fieldId}']`), null);
  await h.evaluate('await reopen()');
  assert.equal(await h.evaluate('lookupCell().textContent.trim()'), '8');
});

test('lookup type changes retain the statistics draft and existing aggregated lookups stay editable', {
  skip: !executable, timeout: 60000,
}, async t => {
  const { evaluate } = await setup(t);
  await evaluate(`(async () => {
    sample.tables[0].fields.push({ id:'legacy_sum', title:'旧汇总', type:'lookup', lookupSettings:{
      source:'match', tableId:'t', targetFieldId:'amount', aggregation:'Sum',
      rules:[{ targetFieldId:'title', operator:'startsWith', value:'第' }],
    } });
    await reopen();
    window.openLegacy = () => document.querySelector('[data-action=field-edit][data-field-id=legacy_sum]').click();
    window.aggregationInput = () => document.querySelector('[data-panel-form] [name=lookupAggregation]');
    window.legacySum = () => editor.getDocument().tables[0].fields.find(field => field.id === 'legacy_sum');
    window.chooseLookupType = type => {
      document.querySelector('[data-field-type-toggle]').click();
      document.querySelector('[data-choose-type=' + type + ']').click();
    };
  })()`);
  await evaluate(`document.querySelector('[data-action=field-add]').click()`);
  await evaluate(`chooseLookupType('statistic')`);
  assert.deepEqual(await evaluate('[aggregationInput().value, aggregationInput().getClientRects().length > 0]'), ['Sum', true]);
  await evaluate(`(() => {
    aggregationInput().value = 'Counta';
    aggregationInput().dispatchEvent(new Event('change', { bubbles:true }));
    chooseLookupType('lookup');
  })()`);
  assert.deepEqual(await evaluate('[aggregationInput().value, aggregationInput().getClientRects().length]'), ['Origin', 0]);
  await evaluate(`chooseLookupType('statistic')`);
  assert.deepEqual(await evaluate('[aggregationInput().value, aggregationInput().getClientRects().length > 0]'), ['Counta', true]);
  await evaluate(`document.querySelector('[data-panel-form] [data-action=panel-cancel]').click()`);
  await evaluate('openLegacy()');
  assert.deepEqual(await evaluate('[aggregationInput().value, aggregationInput().getClientRects().length > 0]'), ['Sum', true]);
  await evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    form.elements.title.value = '旧汇总改名';
    form.requestSubmit();
  })()`);
  assert.equal(await evaluate('await editor.save()'), true);
  await evaluate('await reopen()');
  assert.deepEqual(await evaluate(`[legacySum().title, legacySum().lookupSettings.aggregation,
    document.querySelector('[data-record-row=a]').cells[document.querySelector('th[data-field-id=legacy_sum]').cellIndex].textContent.trim()]`),
  ['旧汇总改名', 'Sum', '7']);
});

test('statistics saves date conditions from a fixed date and a current row date', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  await evaluate(`(async () => {
    sample.tables[0].fields.push({ id:'total', type:'statistic', title:'区间汇总', lookupSettings:{
      source:'match', tableId:'source', targetFieldId:'amount', aggregation:'Sum', rules:[],
    } });
    sample.tables.push({ id:'source', title:'订单数据', fields:[
      { id:'order', type:'text', title:'订单' }, { id:'delivery', type:'date', title:'订单日期' }, { id:'amount', type:'number', title:'数量' },
    ], records:[
      { id:'one', values:{ order:'一', delivery:'2026-11-06', amount:2 } },
      { id:'two', values:{ order:'二', delivery:'2026-11-08T23:59:59', amount:5 } },
      { id:'three', values:{ order:'三', delivery:'2026-11-10', amount:9 } },
    ], views:[{ id:'source_grid', type:'grid', title:'表格' }] });
    await reopen();
    window.openStatistic = () => document.querySelector('[data-action=field-edit][data-field-id=total]').click();
    window.ruleControl = (index, selector) => document.querySelectorAll('[data-panel-form] [data-lookup-rule]')[index].querySelector(selector);
    window.setRuleControl = (index, selector, value) => {
      const control = ruleControl(index, selector);
      control.value = value;
      control.dispatchEvent(new Event('change', { bubbles:true }));
    };
    window.statTotals = () => {
      const column = document.querySelector('th[data-field-id=total]').cellIndex;
      return [...document.querySelectorAll('#app [data-record-row]')].map(row => row.cells[column].textContent.trim());
    };
    openStatistic();
  })()`);
  await evaluate(`(() => {
    document.querySelector('[data-panel-form] [data-lookup-rule-add]').click();
    setRuleControl(0, '[data-lookup-target-key]', 'delivery');
  })()`);
  assert.deepEqual(await evaluate(`Array.from(ruleControl(0, '[data-lookup-operator]').options).filter(item =>
    ['gt','gte','lt','lte'].includes(item.value)).map(item => item.textContent)`), ['晚于', '不早于', '早于', '不晚于']);
  await evaluate(`(() => {
    setRuleControl(0, '[data-lookup-operator]', 'gte');
    setRuleControl(0, '[data-lookup-current-key]', 'start');
    document.querySelector('[data-panel-form] [data-lookup-rule-add]').click();
    setRuleControl(1, '[data-lookup-target-key]', 'delivery');
    setRuleControl(1, '[data-lookup-operator]', 'lte');
    ruleControl(1, '[data-lookup-operand-toggle]').click();
    ruleControl(1, 'input[type=date]').value = '2026-11-08';
    document.querySelector('[data-panel-form]').requestSubmit();
  })()`);
  assert.equal(await evaluate(`document.querySelector('[data-panel-error]')?.textContent ?? ''`), '');
  assert.deepEqual(await evaluate('statTotals()'), ['7', '5']);
  assert.equal(await evaluate('await editor.save()'), true);
  await evaluate('await reopen()');
  assert.deepEqual(await evaluate('statTotals()'), ['7', '5']);
  await evaluate('openStatistic()');
  assert.deepEqual(await evaluate(`[ruleControl(0,'[data-lookup-operator]').value, ruleControl(0,'[data-lookup-current-key]').value,
    ruleControl(1,'[data-lookup-operator]').value, ruleControl(1,'input[type=date]').value]`), ['gte', 'start', 'lte', '2026-11-08']);
});

test('statistics is an independent field with optional table conditions, numeric ranges and saved settings', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(() => {
    window.statControl = selector => document.querySelector('[data-panel-form] ' + selector);
    window.setStatistic = (selector, value) => {
      const control = statControl(selector);
      control.value = value;
      control.dispatchEvent(new Event('change', { bubbles: true }));
    };
    document.querySelector('[data-action=field-add]').click();
  })()`);
  await h.evaluate(`(() => {
    statControl('[data-field-type-toggle]').click();
    statControl('[data-choose-type=statistic]').click();
    statControl('[name=title]').value = '任务数量统计';
  })()`);
  assert.equal(await h.evaluate('statControl("[data-lookup-aggregation-label]").textContent'), '统计方式');
  assert.deepEqual(await h.evaluate(`[...statControl('[name=lookupAggregation]').options]
    .filter(option => !option.hidden && !option.disabled).map(option => option.textContent)`),
  ['求和', '计数', '平均值', '最大值', '最小值', '去重', '去重计数', '连接字符串']);
  assert.equal(await h.evaluate(`Boolean(statControl('[name=lookupAggregation]').compareDocumentPosition(
    statControl('[data-lookup-conditions]')) & Node.DOCUMENT_POSITION_FOLLOWING)`), true);
  assert.deepEqual(await h.evaluate(`['[name=lookupSource]', '[name=lookupTargetField]', '[name=lookupAggregation]',
    '[data-lookup-target-key]', '[data-lookup-operator]', '[data-lookup-current-key]'].map(selector => statControl(selector)?.value)`),
  ['table:t', 'title', 'Sum', '', 'eq', '']);
  await h.evaluate(`document.querySelector('[data-panel-form]').requestSubmit()`);
  assert.match(await h.evaluate(`document.querySelector('[data-panel-error]').textContent`), /数值字段/u);
  await h.evaluate(`(() => {
    setStatistic('[name=lookupTargetField]', 'amount');
    setStatistic('[data-lookup-target-key]', 'amount');
    document.querySelector('[data-panel-form]').requestSubmit();
  })()`);
  assert.match(await h.evaluate(`document.querySelector('[data-panel-error]').textContent`), /请选择当前数据表的查找字段/u);
  await h.evaluate(`setStatistic('[data-lookup-target-key]', '')`);
  await h.evaluate(`document.querySelector('[data-panel-form]').requestSubmit()`);
  const id = await h.evaluate(`editor.getDocument().tables[0].fields.find(field => field.type === 'statistic').id`);
  const result = await h.evaluate(`(() => {
    window.statCell = () => document.querySelector('[data-record-row=a]').cells[document.querySelector('th[data-field-id="${id}"]').cellIndex];
    return statCell().textContent.trim();
  })()`);
  assert.equal(result, '7');
  await h.evaluate(`document.querySelector('[data-action=field-edit][data-field-id="${id}"]').click()`);
  assert.deepEqual(await h.evaluate(`['[name=lookupSource]', '[name=lookupTargetField]', '[name=lookupAggregation]'].map(selector => statControl(selector).value)`),
  ['table:t', 'amount', 'Sum']);
  assert.equal(await h.evaluate('statControl("[data-lookup-rule]") === null'), true);
  await h.evaluate(`(() => {
    statControl('[data-lookup-rule-add]').click();
    setStatistic('[data-lookup-target-key]', 'amount');
    setStatistic('[data-lookup-operator]', 'between');
    const [min, max] = document.querySelectorAll('[data-lookup-range]');
    min.value = '4'; max.value = '5';
    document.querySelector('[data-panel-form]').requestSubmit();
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('[data-panel-error]')?.textContent ?? ''`), '');
  assert.equal(await h.evaluate('statCell().textContent.trim()'), '5');
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.deepEqual(await h.evaluate(`persisted[0].tables[0].fields.find(field => field.id === '${id}').lookupSettings.rules`), [
    { targetFieldId: 'amount', operator: 'between', value: [4, 5] },
  ]);
  await h.evaluate('await reopen(false)');
  assert.equal(await h.evaluate('statCell().textContent.trim()'), '5');
  assert.equal(await h.evaluate('statCell().querySelector("input") === null'), true);
  await h.evaluate('await reopen()');
  await h.evaluate(`document.querySelector('[data-action=field-edit][data-field-id="${id}"]').click()`);
  await h.evaluate(`setStatistic('[data-lookup-operator]', 'in')`);
  assert.deepEqual(await h.evaluate(`[...statControl('[data-lookup-operator]').options].map(option => option.textContent)`),
  ['指定值', '=', '≠', '>', '≥', '<', '≤', '介于', '为空', '不为空']);
  await h.evaluate(`(() => {
    statControl('[data-button-text-values-open]').click();
    const matching = [...statControl('[data-button-text-values-list]').querySelectorAll('label')]
      .find(label => label.textContent.trim() === '2');
    matching.querySelector('input').click();
    statControl('[data-button-text-values-confirm]').click();
    statControl('[data-lookup-rule-add]').click();
    setStatistic('[data-lookup-rule]:last-child [data-lookup-target-key]', 'title');
  })()`);
  const textOperator = '[data-lookup-rule]:last-child [data-lookup-operator]';
  assert.deepEqual(await h.evaluate(`[...statControl('${textOperator}').options].map(option => option.textContent)`),
  ['指定值', '等于', '不等于', '包含', '不包含', '开头是', '结尾是', '为空', '不为空']);
  await h.evaluate(`(() => {
    setStatistic('${textOperator}', 'startsWith');
    statControl('[data-lookup-rule]:last-child [data-lookup-operand-toggle]').click();
    statControl('[data-lookup-rule]:last-child [data-lookup-literal]').value = '第一';
    document.querySelector('[data-panel-form]').requestSubmit();
  })()`);
  assert.equal(await h.evaluate('statCell().textContent.trim()'), '2');
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.deepEqual(await h.evaluate(`persisted.at(-1).tables[0].fields.find(field => field.id === '${id}').lookupSettings.rules`), [
    { targetFieldId: 'amount', operator: 'in', value: [2] },
    { targetFieldId: 'title', operator: 'startsWith', value: '第一' },
  ]);
  await h.evaluate('await reopen(false)');
  assert.equal(await h.evaluate('statCell().textContent.trim()'), '2');
});

test('date statistics keep the earliest and latest source dates in editable and reader grids', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id: 'scheduledDate', title: '排程时间', type: 'date',
      dateFormat: { pattern: 'YYYY年M月D日', showWeekday: false, showTime: true, showSeconds: true } });
    table.records[0].values.scheduledDate = '2026-11-06T10:20:45';
    table.records[1].values.scheduledDate = '2026-11-06T10:20:13';
    await reopen();
    document.querySelector('[data-action=field-add]').click();
  })()`);
  await h.evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    form.querySelector('[data-field-type-toggle]').click();
    form.querySelector('[data-choose-type=statistic]').click();
    form.elements.title.value = '排程极值';
    form.elements.lookupTargetField.value = 'scheduledDate';
    form.elements.lookupTargetField.dispatchEvent(new Event('change', { bubbles: true }));
    form.elements.lookupAggregation.value = 'Min';
    form.elements.lookupAggregation.dispatchEvent(new Event('change', { bubbles: true }));
    form.requestSubmit();
  })()`);
  const id = await h.evaluate("editor.getDocument().tables[0].fields.find(field => field.type === 'statistic').id");
  const value = root => h.evaluate(`(() => {
    const scope = document.querySelector('${root}');
    const column = scope.querySelector('th[data-field-id="${id}"]');
    return scope.querySelector('[data-record-row=a]').cells[column.cellIndex].textContent.trim();
  })()`);
  assert.equal(await value('#app'), '2026年11月6日 10:20:13');
  await h.evaluate(`document.querySelector('[data-action=field-edit][data-field-id="${id}"]').click()`);
  await h.evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    form.elements.lookupAggregation.value = 'Max';
    form.elements.lookupAggregation.dispatchEvent(new Event('change', { bubbles: true }));
    form.requestSubmit();
  })()`);
  assert.equal(await value('#app'), '2026年11月6日 10:20:45');
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate('await reopen(false)');
  await h.evaluate('showReader()');
  assert.equal(await value('#app'), '2026年11月6日 10:20:45');
  assert.equal(await value('#reader'), '2026年11月6日 10:20:45');
  await h.evaluate("document.querySelector('#reader [data-action=record-detail][data-record-id=a]').click()");
  assert.match(await h.evaluate("document.querySelector('#reader [data-reader-detail]').textContent"),
    /排程极值\s*2026年11月6日 10:20:45/u);
  await h.evaluate("document.querySelector('#app [data-action=record-menu][data-record-id=a]').click()");
  await h.evaluate("document.querySelector('#app .sd-panel [data-action=record-detail]').click()");
  assert.match(await h.evaluate("document.querySelector('#app .sd-record-detail').textContent"),
    /排程极值\s*2026年11月6日 10:20:45/u);
  assert.deepEqual(await h.evaluate(`editor.getDocument().tables[0].fields.find(field => field.id === '${id}').lookupSettings`),
    { source: 'match', tableId: 't', targetFieldId: 'scheduledDate', aggregation: 'Max', rules: [] });
});

test('statistics accepts blank-date filters without operand controls and preserves them on reopen', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 680, deviceScaleFactor: 1, mobile: false });
  await h.evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id: 'scheduledDate', title: '排程时间', type: 'date' });
    table.records[0].values.scheduledDate = '2026-11-06';
    await reopen();
    document.querySelector('[data-action=field-add]').click();
  })()`);
  await h.evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    form.querySelector('[data-field-type-toggle]').click();
    form.querySelector('[data-choose-type=statistic]').click();
    form.elements.title.value = '排程金额';
    window.statisticOptions = (selector, value) => {
      const input = document.querySelector('[data-panel-form] ' + selector);
      input.value = value;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    statisticOptions('[name=lookupTargetField]', 'amount');
    statisticOptions('[data-lookup-target-key]', 'scheduledDate');
  })()`);
  assert.deepEqual(await h.evaluate(`[...document.querySelector('[data-lookup-operator]').options].filter(option=>['empty','notEmpty'].includes(option.value)).map(option=>option.textContent)`),
    ['为空', '不为空']);
  const checkRule = async operator => {
    await h.evaluate(`statisticOptions('[data-lookup-operator]', '${operator}')`);
    assert.deepEqual(await h.evaluate(`(() => {
      const rule = document.querySelector('[data-lookup-rule]');
      return [rule.querySelector('[data-lookup-operand-toggle]') === null,
        rule.querySelector('[data-lookup-right]') === null, rule.scrollWidth === rule.clientWidth];
    })()`), [true, true, true]);
    await h.evaluate("document.querySelector('[data-panel-form]').requestSubmit()");
  };
  await checkRule('empty');
  const id = await h.evaluate("editor.getDocument().tables[0].fields.find(field => field.type === 'statistic').id");
  const value = () => h.evaluate(`(() => {
    const column = document.querySelector('#app th[data-field-id="${id}"]');
    return document.querySelector('#app [data-record-row=a]').cells[column.cellIndex].textContent.trim();
  })()`);
  assert.equal(await value(), '5');
  await h.evaluate(`document.querySelector('[data-action=field-edit][data-field-id="${id}"]').click()`);
  assert.equal(await h.evaluate("document.querySelector('[data-lookup-operator]').value"), 'empty');
  await checkRule('notEmpty');
  assert.equal(await value(), '2');
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate('await reopen(false)');
  assert.equal(await value(), '2');
  assert.deepEqual(await h.evaluate(`editor.getDocument().tables[0].fields.find(field => field.id === '${id}').lookupSettings.rules`),
    [{ targetFieldId: 'scheduledDate', operator: 'notEmpty' }]);
});

test('Lookup settings accept a fixed choice and source-side contains together', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    sample.tables.push({ id: 'lookup_source', title: '项目来源', fields: [
      { id: 'description', title: '项目描述', type: 'text' },
      { id: 'state', title: '审核状态', type: 'select', options: ['待审核', '已审核'] },
      { id: 'cost', title: '金额', type: 'number' },
    ], records: [
      { id: 'one', values: { description: '供应商第一条01', state: '已审核', cost: 19 } },
      { id: 'two', values: { description: '供应商第一条02', state: '待审核', cost: 23 } },
      { id: 'three', values: { description: '其他', state: '已审核', cost: 45 } },
    ], views: [{ id: 'g', title: '表格', type: 'grid' }] });
    await reopen();
    window.lookupSet = (selector, value, scope = document) => {
      const control = scope.querySelector(selector);
      control.value = value;
      control.dispatchEvent(new Event('change', { bubbles: true }));
    };
    document.querySelector('[data-action=field-add]').click();
  })()`);
  await h.evaluate(`(() => {
    document.querySelector('[data-field-type-toggle]').click();
    document.querySelector('[data-choose-type=lookup]').click();
    const form = document.querySelector('[data-panel-form]');
    form.elements.title.value = '有效金额';
    lookupSet('[name=lookupSource]', 'table:lookup_source');
    lookupSet('[name=lookupTargetField]', 'cost');
    lookupSet('[data-lookup-target-key]', 'description');
    lookupSet('[data-lookup-operator]', 'contains');
    lookupSet('[data-lookup-current-key]', 'title');
    form.querySelector('[data-lookup-rule-add]').click();
    lookupSet('[data-lookup-target-key]', 'state', form.querySelectorAll('[data-lookup-rule]')[1]);
  })()`);
  const second = '[data-panel-form] [data-lookup-rule]:nth-child(2)';
  const toggle = `${second} [data-lookup-operand-toggle]`;
  assert.equal(await h.evaluate(`document.querySelector('${toggle}')?.textContent.trim()`), '用固定值');
  await h.evaluate(`document.querySelector('${toggle}').focus()`);
  await h.send('Input.dispatchKeyEvent', { type:'keyDown', key:'Enter', code:'Enter', windowsVirtualKeyCode:13, text:'\r' });
  await h.send('Input.dispatchKeyEvent', { type:'keyUp', key:'Enter', code:'Enter', windowsVirtualKeyCode:13 });
  assert.deepEqual(await h.evaluate(`(() => {
    const button = document.querySelector('${toggle}');
    return [button === document.activeElement, button.textContent.trim(), !!document.querySelector('${second} [data-lookup-literal]')];
  })()`), [true, '用当前表字段', true]);
  await h.evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    lookupSet('[data-lookup-literal]', '已审核', document.querySelector('${second}'));
    form.requestSubmit();
  })()`);
  const fieldId = await h.evaluate(`editor.getDocument().tables[0].fields.find(field => field.title === '有效金额').id`);
  assert.equal(await h.evaluate(`document.querySelector('[data-record-row=a]').cells[document.querySelector('th[data-field-id="${fieldId}"]').cellIndex].textContent.trim()`), '19');
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate(`document.querySelector('[data-action=field-edit][data-field-id="${fieldId}"]').click()`);
  assert.equal(await h.evaluate(`document.querySelector('[data-lookup-literal]').value`), '已审核');
  assert.equal(await h.evaluate(`document.querySelector('[data-lookup-operator]').value`), 'contains');
  await h.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 780, deviceScaleFactor: 1, mobile: false });
  assert.equal(await h.evaluate(`[...document.querySelectorAll('[data-lookup-rule]')].every(row => row.scrollWidth <= row.clientWidth + 1)`), true);
  await h.evaluate(`document.querySelector('${toggle}').click()`);
  assert.equal(await h.evaluate(`Boolean(document.querySelector('${second} [data-lookup-current-key]'))`), true);
  await h.evaluate(`document.querySelector('[data-panel-form] [data-action=panel-cancel]').click()`);
  assert.equal(await h.evaluate(`editor.getDocument().tables[0].fields.find(field => field.id === '${fieldId}').lookupSettings.rules[1].value`), '已审核');
});

test('lookup specified values are picked from the source and persist after save and reopen', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    sample.tables.push({ id: 'lookup_source', title: '来源', fields: [{ id: 'name', title: '名称', type: 'text' },
      { id: 'status', title: '状态', type: 'text' }], records: [
      { id: 'a', values: { name: '第一项', status: '审核通过' } },
      { id: 'b', values: { name: '第二项', status: '待办' } },
      { id: 'c', values: { name: '第三项', status: '归档' } },
      { id: 'd', values: { name: '第四项', status: '审核通过' } },
    ], views: [{ id: 'source_grid', title: '表格', type: 'grid' }] });
    await reopen();
    window.lookupControl = selector => document.querySelector(selector);
    window.setLookupControl = (selector, value) => {
      const control = lookupControl(selector);
      control.value = value;
      control.dispatchEvent(new Event('change', { bubbles: true }));
    };
    lookupControl('[data-action=field-add]').click();
  })()`);
  await h.evaluate(`(() => {
    lookupControl('[data-field-type-toggle]').click();
    lookupControl('[data-choose-type=lookup]').click();
    lookupControl('[data-panel-form]').elements.title.value = '来源组合';
    setLookupControl('[name=lookupSource]', 'table:lookup_source');
    setLookupControl('[data-lookup-target-key]', 'status');
    setLookupControl('[data-lookup-operator]', 'in');
    lookupControl('[data-panel-form]').requestSubmit();
  })()`);
  assert.match(await h.evaluate("lookupControl('[data-panel-error]').textContent"), /至少选择一个指定值/);
  await h.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 780, deviceScaleFactor: 1, mobile: false });
  await h.evaluate(`lookupControl('[data-button-text-values-open]').click()`);
  assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('[data-button-text-value]')].map(input => input.closest('label').innerText)`),
    ['审核通过', '待办', '归档']);
  await h.evaluate(`(async () => {
    const search = lookupControl('[data-button-text-values-search]');
    search.value = '审核';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    lookupControl('[data-button-text-value]').click();
    const closed = new Promise(resolve => lookupControl('[data-button-text-values-dialog]').addEventListener('close', resolve, { once: true }));
    lookupControl('[data-button-text-values-cancel]').click();
    await closed;
  })()`);
  assert.equal(await h.evaluate("lookupControl('[data-button-specified-values]').value"), '[]');
  await h.evaluate(`(() => {
    lookupControl('[data-button-text-values-open]').click();
    const values = document.querySelectorAll('[data-button-text-value]');
    values[0].click();
    values[2].click();
    lookupControl('[data-button-text-values-confirm]').click();
    lookupControl('[data-panel-form]').requestSubmit();
  })()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate('await reopen()');
  const saved = await h.evaluate(`editor.getDocument().tables[0].fields.find(field => field.title === '来源组合')`);
  assert.deepEqual(saved.lookupSettings.rules, [{ targetFieldId: 'status', operator: 'in', value: ['审核通过', '归档'] }]);
  const displayed = await h.evaluate(`lookupControl('[data-record-row=a]').cells[lookupControl('th[data-field-id="${saved.id}"]').cellIndex].textContent`);
  assert.match(displayed, /第一项.*第三项.*第四项/);
  assert.doesNotMatch(displayed, /第二项/);
  assert.deepEqual(await h.evaluate(`editor.getDocument().tables[1].records.map(record => record.values.status)`),
    ['审核通过', '待办', '归档', '审核通过']);
  await h.evaluate(`lookupControl('[data-action=field-edit][data-field-id="${saved.id}"]').click()`);
  assert.equal(await h.evaluate("lookupControl('[data-button-text-values-open]').textContent"), '已选择 2 项');
});

test('statistics preserves all saved operators and operands when reopening and resubmitting field settings', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const settings = { source: 'match', tableId: 't', targetFieldId: 'amount', aggregation: 'Sum', rules: [
    { targetFieldId: 'amount', operator: 'gt', value: 2 },
    { targetFieldId: 'amount', operator: 'between', value: [3, 8] },
    { targetFieldId: 'status', operator: 'ne', value: '待办' },
  ] };
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'savedStatistic', title: '任务数量统计', type: 'statistic', lookupSettings: ${JSON.stringify(settings)} });
    await reopen();
    window.openSavedStatistic = () => document.querySelector('[data-action=field-edit][data-field-id=savedStatistic]').click();
    window.savedStatistic = () => editor.getDocument().tables[0].fields.find(field => field.id === 'savedStatistic');
    window.savedStatisticCell = () => document.querySelector('[data-record-row=a]').cells[document.querySelector('th[data-field-id=savedStatistic]').cellIndex];
  })()`);
  assert.equal(await h.evaluate('savedStatisticCell().textContent.trim()'), '5');
  for (let attempt = 0; attempt < 2; attempt++) {
    await h.evaluate('openSavedStatistic()');
    assert.deepEqual(await h.evaluate(`
      [...document.querySelectorAll('[data-panel-form] [data-lookup-rule]')].map(row => [
        row.querySelector('[data-lookup-target-key]').value,
        row.querySelector('[data-lookup-operator]').value,
        row.querySelector('[data-lookup-current-key]') ? 'field' : 'literal',
        [...row.querySelectorAll('[data-lookup-literal], [data-lookup-range]')].map(input => input.value),
      ])
    `), [['amount', 'gt', 'literal', ['2']], ['amount', 'between', 'literal', ['3', '8']], ['status', 'ne', 'literal', ['待办']]]);
    await h.evaluate(`document.querySelector('[data-panel-form]').requestSubmit()`);
    assert.equal(await h.evaluate(`document.querySelector('[data-panel-form]') === null`), true);
    assert.deepEqual(await h.evaluate('savedStatistic().lookupSettings'), settings);
    assert.equal(await h.evaluate('await editor.save()'), true);
    await h.evaluate('await reopen()');
    assert.equal(await h.evaluate('savedStatisticCell().textContent.trim()'), '5');
  }
  await h.evaluate(`(async () => {
    sample.tables[0].fields.find(field => field.id === 'savedStatistic').lookupSettings.aggregation = 'Origin';
    await reopen();
    openSavedStatistic();
  })()`);
  assert.deepEqual(await h.evaluate(`(() => {
    const select = document.querySelector('[data-panel-form] [name=lookupAggregation]');
    return [select.value, select.selectedOptions[0].hidden, select.selectedOptions[0].disabled];
  })()`), ['Origin', false, false]);
  await h.evaluate(`document.querySelector('[data-panel-form]').requestSubmit()`);
  assert.equal(await h.evaluate('savedStatistic().lookupSettings.aggregation'), 'Origin');
});

test('system-generated grid cells explain why they cannot be edited and preserve record operations', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send } = await setup(t);
  const fieldIds = ['serial', 'creator', 'modifier', 'created', 'modified'];
  const notice = '此内容为系统自动填充，不支持编辑';
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push(
      { id:'serial', title:'编号', type:'numbering' },
      { id:'creator', title:'创建人', type:'createdBy' },
      { id:'modifier', title:'最后修改人', type:'updatedBy' },
      { id:'created', title:'创建时间', type:'createdAt' },
      { id:'modified', title:'最后修改时间', type:'updatedAt' },
    );
    Object.assign(table.records[0], {
      createdBy:'原创建者', updatedBy:'原修改者',
      createdAt:'2026-02-12T00:00:00.000Z', updatedAt:'2026-02-12T03:00:00.000Z',
    });
    window.generatedCell = (field, row = 'a', scope = '#app') => document.querySelector(scope + ' [data-record-row='+row+']')
      .cells[document.querySelector(scope + ' th[data-field-id='+field+']').cellIndex];
    window.generatedNotice = () => document.querySelector('[data-generated-cell-feedback]')?.querySelector('span:last-child')?.textContent ?? '';
    await reopen();
    window.documentBeforeNotice = JSON.stringify(editor.getDocument());
  })()`);
  for (const fieldId of fieldIds) {
    const selector = JSON.stringify(fieldId);
    if (fieldId === 'serial') {
      const { x, y } = await evaluate(`(() => {
        const bounds = generatedCell(${selector}).getBoundingClientRect();
        return { x:bounds.left + 2, y:bounds.top + bounds.height / 2 };
      })()`);
      for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button:'left', clickCount:1 });
    } else await evaluate(`generatedCell(${selector}).click()`);
    assert.equal(await evaluate('generatedNotice()'), notice, fieldId);
    assert.equal(await evaluate(`document.activeElement === generatedCell(${selector}).querySelector('button')`), true);
    assert.equal(await evaluate(`!!document.querySelector('.sd-record-detail, [data-panel-form]')`), false);
  }
  await evaluate(`generatedCell('modified', 'b').querySelector('button').focus()`);
  await send('Input.dispatchKeyEvent', { type:'keyDown', key:'Enter', code:'Enter', windowsVirtualKeyCode:13, text:'\r' });
  await send('Input.dispatchKeyEvent', { type:'keyUp', key:'Enter', code:'Enter', windowsVirtualKeyCode:13 });
  assert.equal(await evaluate('generatedNotice()'), notice, 'keyboard activation also works in an empty metadata cell');
  assert.equal(await evaluate('JSON.stringify(editor.getDocument()) === documentBeforeNotice && !editor.isDirty()'), true);
  await send('Emulation.setDeviceMetricsOverride', { width: 340, height: 690, deviceScaleFactor: 1, mobile: false });
  assert.equal(await evaluate(`(() => {
    const feedback = document.querySelector('[data-generated-cell-feedback][role=status]');
    const notice = feedback.getBoundingClientRect(), stage = feedback.parentElement.getBoundingClientRect();
    return notice.width > 0 && notice.left >= stage.left && notice.right <= stage.right && getComputedStyle(feedback).pointerEvents === 'none';
  })()`), true, 'the notice stays inside a narrow grid and leaves controls clickable');

  await evaluate(`document.querySelector('#app [data-select-record=a]').click()`);
  assert.equal(await evaluate(`document.querySelector('#app [data-record-row=a]').classList.contains('is-selected')`), true);
  assert.equal(await evaluate('generatedNotice()'), '', 'rerendering the selected row clears the notice');
  await evaluate(`document.querySelector('#app [data-record-row=a] [data-action=record-menu]').click()`);
  await evaluate(`document.querySelector('#app [data-panel-form] [data-action=record-detail]').click()`);
  assert.equal(await evaluate(`!!document.querySelector('#app .sd-record-detail')`), true);

  await evaluate(`(() => {
    editor.setEditable(false);
    showReader();
    generatedCell('creator', 'a', '#reader').querySelector('button').click();
  })()`);
  assert.equal(await evaluate('generatedNotice()'), '');
  assert.equal(await evaluate(`!!document.querySelector('#reader .sd-reader-detail')`), true, 'reader cells still open record details');
});

test('numbering settings preview and reopen reordered rules without renumbering existing records', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    sample.tables[0].records[0].createdAt = '2026-02-12T00:00:00.000Z';
    await reopen();
    document.querySelector('[data-action=field-add]').click();
  })()`);
  assert.equal(await h.evaluate('!!document.querySelector("[data-choose-type=numbering]")'), true);
  await h.evaluate(`(() => {
    document.querySelector('[data-field-type-toggle]').click();
    document.querySelector('[data-choose-type=numbering]').click();
    const form = document.querySelector('[data-panel-form]');
    form.elements.title.value = '工单编号';
    form.requestSubmit();
  })()`);
  const fieldId = await h.evaluate(`editor.getDocument().tables[0].fields.find(field => field.title === '工单编号').id`);
  await h.evaluate(`window.numberCell = () => document.querySelector('[data-record-row=a]').cells[document.querySelector('th[data-field-id="${fieldId}"]').cellIndex]`);
  assert.equal(await h.evaluate('numberCell().textContent.trim()'), '000001');
  await h.evaluate(`document.querySelector('[data-action=field-edit][data-field-id="${fieldId}"]').click()`);
  await h.evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    const set = (control, value) => { control.value = value; control.dispatchEvent(new Event('change', { bubbles: true })); };
    set(form.elements.numberingMode, 'custom');
    const add = form.querySelector('[data-numbering-part-add]');
    set(add, 'text');
    set(form.querySelector('[data-numbering-part=text] [data-numbering-value]'), 'CK-');
    set(add, 'createdDate');
    set(form.querySelector('[data-numbering-part=createdDate] [data-numbering-value]'), 'YYYYMM');
    set(form.querySelector('[data-numbering-part=sequence] [data-numbering-value]'), '3');
    const grip = form.querySelector('[data-numbering-part=createdDate] [data-numbering-move]');
    grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
  })()`);
  assert.match(await h.evaluate(`document.querySelector('[data-numbering-preview]').textContent`), /^\d{6}CK-001$/);
  await h.shot('smart-numbering-custom');
  await h.evaluate('document.querySelector("[data-panel-form]").requestSubmit()');
  assert.equal(await h.evaluate('numberCell().textContent.trim()'), '202602CK-001');
  assert.equal(await h.evaluate('!!numberCell().querySelector("input")'), false);
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate('await reopen()');
  assert.equal(await h.evaluate('numberCell().textContent.trim()'), '202602CK-001');
  await h.evaluate(`document.querySelector('[data-action=field-edit][data-field-id="${fieldId}"]').click()`);
  assert.deepEqual(await h.evaluate(`Array.from(document.querySelectorAll('[data-numbering-part]'), row => row.dataset.numberingPart)`), ['createdDate', 'text', 'sequence']);
});

test('association labels open source details in place and restore nested detail and grid focus', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'link', title: '供应商', type: 'recordLink' });
    sample.tables.push({ id: 'catalog', title: '供应商目录', fields: [
      { id: 'name', title: '供应商名称', type: 'text' }, { id: 'available', title: '当前可用', type: 'checkbox' },
      { id: 'ticket', title: '关联事项', type: 'recordLink', recordLinkSettings: { tableId: 't', multiple: true } },
    ], records: [
      { id: 'b', values: { name: '供应商甲', available: true, ticket: ['a'] } },
      { id: 'c', values: { name: '供应商乙', available: true } },
      { id: 'd', values: { name: '停用供应商', available: false } },
    ], views: [{ id: 'eligible', title: '可选供应商', type: 'grid', options: { filters: [{ fieldId: 'available', operator: 'eq', value: true }] } }] });
    await reopen();
    document.querySelector('[data-action=field-edit][data-field-id=link]').click();
  })()`);
  await h.evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    form.elements.recordLinkTableId.value = 'catalog';
    form.elements.recordLinkTableId.dispatchEvent(new Event('input', { bubbles: true }));
    form.querySelector('[data-link-scope-trigger]').click();
    form.querySelector('[data-link-scope-next=specified]').click();
    form.querySelector('[data-link-scope-next=views]').click();
    form.querySelector('[data-link-scope-view=eligible]').click();
    form.elements.recordLinkMultiple.checked = false;
    form.requestSubmit();
  })()`);
  await h.evaluate(`document.querySelector('[data-record-row=a] [data-action=record-link-pick]').click()`);
  assert.deepEqual(await h.evaluate(`Array.from(document.querySelectorAll('[data-record-link-row]'), row => row.dataset.recordLinkRow)`), ['b', 'c']);
  await h.evaluate(`(() => {
    document.querySelector('[data-record-link-option=c]').click();
    document.querySelector('[data-record-link-option=b]').click();
    document.querySelector('[data-panel-form]').requestSubmit();
  })()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.deepEqual(await h.evaluate('persisted[0].tables[0].records[0].values.link'), ['b']);
  assert.deepEqual(await h.evaluate(`persisted[0].tables[0].fields.find(field => field.id === 'link').recordLinkSettings`), { tableId: 'catalog', viewId: 'eligible', multiple: false });
  const target = '#app [data-record-row=a] [data-record-table-id=catalog][data-record-id=b]';
  const nestedTarget = '[data-record-table-id=t][data-record-id=a]';
  const click = selector => h.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  assert.equal(await h.evaluate(`document.querySelector(${JSON.stringify(target)}).textContent`), '供应商甲');
  await click(target);
  assert.equal(await h.evaluate(`document.querySelector('.sd-record-detail [data-cell-field=name]').value`), '供应商甲');
  assert.match(await h.evaluate(`document.querySelector('#app .sd-view-heading').textContent`), /项目任务/u);
  assert.deepEqual(await h.evaluate(`[editor.isDirty(), persisted.length]`), [false, 1]);
  await click('#app .sd-record-detail ' + nestedTarget);
  assert.equal(await h.evaluate(`document.querySelector('#app .sd-record-detail [data-cell-field=title]').value`), '第一条');
  await click('#app .sd-record-detail [data-action=detail-close]');
  assert.equal(await h.evaluate(`document.querySelector('#app .sd-record-detail [data-cell-field=name]').value`), '供应商甲');
  assert.equal(await h.evaluate(`document.activeElement.matches('#app .sd-record-detail ${nestedTarget}')`), true);
  await h.evaluate(`(() => {
    const name = document.querySelector('#app .sd-record-detail [data-cell-field=name]');
    name.value = '供应商甲更新';
    name.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.deepEqual(await h.evaluate(`[persisted.at(-1).tables[0].records[0].values.link, persisted.at(-1).tables[1].records[0].values.name]`),
    [['b'], '供应商甲更新']);
  await click('#app .sd-record-detail [data-action=detail-close]');
  assert.equal(await h.evaluate(`document.activeElement.matches(${JSON.stringify(target)})`), true);
  assert.equal(await h.evaluate(`document.querySelector(${JSON.stringify(target)}).textContent`), '供应商甲更新');

  const readerTarget = '#reader [data-record-row=a] [data-record-table-id=catalog][data-record-id=b]';
  await h.evaluate('showReader()');
  await click(readerTarget);
  assert.match(await h.evaluate(`document.querySelector('#reader [data-reader-detail]').textContent`), /供应商甲更新/);
  await click('#reader [data-reader-detail] ' + nestedTarget);
  assert.match(await h.evaluate(`document.querySelector('#reader [data-reader-detail]').textContent`), /第一条/);
  await click('#reader [data-reader-detail-close]');
  assert.match(await h.evaluate(`document.querySelector('#reader [data-reader-detail]').textContent`), /供应商甲更新/);
  assert.equal(await h.evaluate(`document.activeElement.matches('#reader [data-reader-detail] ${nestedTarget}')`), true);
  await click('#reader [data-reader-detail-close]');
  assert.equal(await h.evaluate(`document.activeElement.matches(${JSON.stringify(readerTarget)})`), true);

  await h.evaluate(`(async () => {
    await editor.selectView('form', { tableId: 't' });
    const title = document.querySelector('[data-form-field=title]');
    title.value = '表单新增记录';
    title.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-record-form] [data-action=record-link-pick]').click();
  })()`);
  await h.evaluate(`(() => {
    document.querySelector('[data-record-link-option=c]').click();
    document.querySelector('[data-panel-form]').requestSubmit();
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('[data-form-field=title]').value`), '表单新增记录');
  await h.evaluate(`document.querySelector('[data-record-form]').requestSubmit()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.deepEqual(await h.evaluate(`persisted.at(-1).tables[0].records.find(row => row.values.title === '表单新增记录').values.link`), ['c']);
});

async function setupManualAssociation(t, { emptySource = false } = {}) {
  const { evaluate, shot } = await setup(t);
  await evaluate(`(async () => {
    const table = sample.tables[0];
    if (${emptySource}) table.records = [];
    table.fields.push({ id: 'link', title: '关联目录', type: 'recordLink', recordLinkSettings: {
      tableId: 'catalog', multiple: true,
    } });
    sample.tables.push({ id: 'catalog', title: '目录', fields: [
      { id: 'name', title: '名称', type: 'text' },
      { id: 'availability', title: '可用状态', type: 'text' },
      { id: 'project', title: '对应任务', type: 'text' },
    ], records: [
      { id: 'match_both', values: { name: '符合全部', availability: '启用', project: '第一条' } },
      { id: 'match_literal', values: { name: '只符合固定值', availability: '启用', project: '第二条' } },
      { id: 'match_field', values: { name: '只符合字段值', availability: '停用', project: '第一条' } },
      { id: 'match_neither', values: { name: '完全不符合', availability: '停用', project: '第二条' } },
    ], views: [{ id: 'catalog_view', title: '目录', type: 'grid' }] });
    await reopen();
  })()`);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const set = (selector, value) => evaluate(`(() => {
    const control = ${find(selector)};
    control.value = ${JSON.stringify(value)};
    control.dispatchEvent(new Event('input', { bubbles: true }));
    control.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const submit = (selector = '[data-panel-form]') => evaluate(`${find(selector)}.requestSubmit()`);
  const openSettings = () => click('thead [data-action=field-edit][data-field-id=link]');
  const filter = '[data-record-link-filter]';
  const combination = `${filter} [data-record-link-filter-mode]`;
  const rule = (number, selector) => `${filter} [data-lookup-rule]:nth-child(${number}) ${selector}`;
  const configure = async () => {
    await openSettings();
    const conditions = '[data-link-scope-choice=conditions]';
    await click('[data-link-scope-trigger]');
    await click('[data-link-scope-next=specified]');
    assert.equal(await evaluate(`Boolean(${find(conditions)})`),
      true, 'a manual relation offers a scope based on its own conditions');
    await click(conditions);
    await set(combination, 'all');
    await set(rule(1, '[data-lookup-target-key]'), 'availability');
    await set(rule(1, '[data-lookup-operator]'), 'ne');
    await set(rule(1, '[data-lookup-operand]'), 'literal');
    await set(rule(1, '[data-lookup-literal]'), '停用');
    await click(`${filter} [data-lookup-rule-add]`);
    await set(rule(2, '[data-lookup-target-key]'), 'project');
    await set(rule(2, '[data-lookup-operator]'), 'eq');
    await set(rule(2, '[data-lookup-operand]'), 'field');
    await set(rule(2, '[data-lookup-current-key]'), 'title');
    await submit();
    assert.equal(await evaluate(`${find('[data-panel-error]')}?.textContent ?? ''`), '');
  };
  const records = () => evaluate(`[...document.querySelectorAll('[data-record-link-row]:not([hidden])')]
    .map(row => [row.dataset.recordLinkRow, row.querySelector('[data-record-link-option]').checked])`);
  return { evaluate, shot, find, click, set, submit, configure, openSettings, combination, rule, records };
}

test('manual association conditions keep earlier links and limit new choices', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setupManualAssociation(t);
  const picker = '[data-record-row=a] [data-action=record-link-pick][data-field-id=link]';
  const cancel = '[data-panel-form] [data-action=panel-cancel]';
  await h.configure();
  await h.click(picker);
  assert.deepEqual(await h.records(), [['match_both', false]]);
  await h.click(cancel);
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate('await reopen()');

  await h.openSettings();
  assert.deepEqual(await h.evaluate(`[
    ${h.find(h.combination)}.value,
    ${h.find(h.rule(1, '[data-lookup-operator]'))}.value,
    ${h.find(h.rule(1, '[data-lookup-literal]'))}.value,
    ${h.find(h.rule(2, '[data-lookup-current-key]'))}.value,
  ]`), ['all', 'ne', '停用', 'title'], 'the field settings restore both operands after reopening');
  assert.equal(await h.evaluate(`(() => {
    const panel = document.querySelector('.sd-panel').getBoundingClientRect();
    const editorBox = document.querySelector('.sd-editor').getBoundingClientRect();
    const keys = document.querySelectorAll('[data-record-link-filter] [data-lookup-target-key]');
    return panel.right <= editorBox.right && [...keys].every(control => control.getBoundingClientRect().width >= 100);
  })()`), true, 'the anchored field panel leaves room for the condition labels');
  await h.shot('smart-association-conditions');
  await h.set(h.combination, 'any');
  await h.submit();
  await h.click(picker);
  assert.deepEqual(await h.records(), [['match_both', false], ['match_literal', false], ['match_field', false]]);
  await h.click('[data-record-link-option=match_literal]');
  await h.submit();

  await h.openSettings();
  await h.set(h.combination, 'all');
  await h.submit();
  await h.click(picker);
  assert.deepEqual(await h.records(), [['match_both', false]]);
  await h.click('[data-record-link-all]');
  assert.deepEqual(await h.records(), [['match_both', true]]);
  await h.click('[data-record-link-all]');
  assert.deepEqual(await h.records(), [['match_both', false]], 'bulk clearing only affects new choices');
  await h.submit();
  assert.deepEqual(await h.evaluate('editor.getDocument().tables[0].records[0].values.link'), ['match_literal']);
  await h.click('[data-record-row=a] [data-action=record-link-remove][data-link-remove=match_literal]');
  await h.click(picker);
  assert.deepEqual(await h.records(), [['match_both', false]], 'a removed link cannot be added again outside the scope');
  await h.click(cancel);
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.equal(await h.evaluate('sample.tables[0].records[0].values.link'), null);
});

test('manual association filters use the new form draft and only select existing source records', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setupManualAssociation(t, { emptySource: true });
  await h.configure();
  await h.evaluate(`await editor.selectView('form', { tableId: 't' })`);
  const picker = '[data-record-form] [data-action=record-link-pick][data-field-id=link]';
  const title = '[data-record-form] [data-form-field=title]';
  await h.set(title, '第二条');
  await h.click(picker);
  assert.deepEqual(await h.records(), [['match_literal', false]]);
  assert.equal(await h.evaluate('Boolean(document.querySelector("[data-record-link-add-record]"))'), false);
  assert.equal(await h.evaluate('Boolean(document.querySelector("[data-record-link-selected-only]"))'), false);
  assert.equal(await h.evaluate('editor.getDocument().tables[0].records.length'), 0);

  await h.click('[data-record-link-option=match_literal]');
  await h.submit();
  await h.click(picker);
  assert.deepEqual(await h.records(), [['match_literal', true]]);
  await h.click('[data-record-link-option=match_literal]');
  await h.click('[data-panel-form] [data-action=panel-cancel]');
  await h.submit('[data-record-form]');
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.deepEqual(await h.evaluate(`(() => {
    const { title, link } = sample.tables[0].records[0].values;
    return { title, link };
  })()`), { title: '第二条', link: ['match_literal'] });
  assert.equal(await h.evaluate('sample.tables[1].records.length'), 4);
});

test('a single association in a form can replace a drafted answer before submitting', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.records = [];
    table.fields.push({ id:'link', title:'供应商', type:'recordLink', recordLinkSettings:{ tableId:'catalog', viewId:'catalog_grid', multiple:false } });
    sample.tables.push({ id:'catalog', title:'供应商目录', fields:[{ id:'name', title:'名称', type:'text' }, { id:'code', title:'代码', type:'text' }],
      records:[{ id:'one', values:{ name:'供应商甲', code:'CAT-001' } }, { id:'two', values:{ name:'供应商乙', code:'CAT-002' } }],
      views:[{ id:'catalog_grid', title:'表格', type:'grid', options:{ titleFieldId:'code', fieldOrder:['code','name'] } }] });
    await reopen();
    await editor.selectView('form', { tableId:'t' });
    const title = document.querySelector('[data-form-field=title]');
    title.value = '采购单';
    title.dispatchEvent(new Event('input', { bubbles:true }));
  })()`);
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const pick = '[data-record-form] [data-action=record-link-pick]';
  const submit = () => evaluate("document.querySelector('[data-panel-form]').requestSubmit()");
  assert.equal(await evaluate(`document.querySelector('${pick}').textContent`), '请选择记录');
  await click(pick);
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('[data-panel-form] footer button'), button => button.textContent.trim())`),
    ['取消', '确定']);
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('[data-record-link-column]'), cell => cell.dataset.recordLinkColumn)`),
    ['name', 'code']);
  assert.equal(await evaluate(`document.querySelector('[data-record-link-option=one]').getAttribute('aria-label')`), '选择 供应商甲');
  await click('[data-record-link-option=one]');
  await submit();
  const linkLabel = scope => evaluate(`document.querySelector('${scope} .sd-link-chip [data-action=record-detail]')?.textContent`);
  assert.equal(await linkLabel('[data-record-form]'), '供应商甲');
  await click(pick);
  assert.equal(await evaluate("document.querySelector('[data-record-link-option=one]').checked"), true);
  await click('[data-record-link-option=two]');
  assert.equal(await evaluate("document.querySelector('[data-record-link-option=one]').checked"), false);
  await submit();
  assert.equal(await evaluate("document.querySelector('[data-form-field=link]').value"), 'two');
  assert.equal(await linkLabel('[data-record-form]'), '供应商乙');
  assert.equal(await evaluate('editor.getDocument().tables[0].records.length'), 0);
  await evaluate("document.querySelector('[data-record-form]').requestSubmit()");
  assert.equal(await evaluate('await editor.save()'), true);
  assert.deepEqual(await evaluate('sample.tables[0].records[0].values.link'), ['two']);
  await evaluate("await editor.selectView('grid', { tableId:'t' })");
  assert.equal(await linkLabel('[data-smart-grid]'), '供应商乙');
});

test('a crowded automatic association stays on one row and the full linked list remains accessible', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const owner=sample.tables[0];
    owner.fields.push({ id:'matching_items', title:'自动关联物料', type:'recordLink', width:180,
      recordLinkSettings:{ mode:'automatic', tableId:'catalog', multiple:true, rules:[{ targetFieldId:'cost', currentFieldId:'amount' }] } });
    sample.tables.push({ id:'catalog', title:'物料目录', fields:[
      { id:'name', title:'物料名称', type:'text' }, { id:'cost', title:'金额', type:'number' },
    ], records:[
      ...Array.from({length:34}, (_, index) => ({ id:'item_'+index, values:{ name:'物料'+index, cost:2 } })),
      { id:'single', values:{ name:'单条记录', cost:5 } },
    ], views:[{ id:'catalog_grid', title:'目录', type:'grid' }] });
    await reopen();
    showReader();
  })()`);
  const cell = root => `document.querySelector('${root} [data-record-row=a] [data-action=record-link-preview][data-field-id=matching_items]').closest('td')`;
  const visible = root => h.evaluate(`Array.from(${cell(root)}.querySelectorAll('[data-record-table-id=catalog]'),
    tag => getComputedStyle(tag).visibility==='visible').filter(Boolean).length`);
  for (const root of ['#app','#reader']) {
    const rowHeights = await h.evaluate(`['a','b'].map(id =>
      document.querySelector('${root} [data-record-row="'+id+'"]').getBoundingClientRect().height)`);
    assert.equal(rowHeights[0], rowHeights[1], 'The many-link row keeps the same height as the single-link row');
    const narrower = await visible(root);
    assert.ok(narrower > 0 && narrower < 7, 'Only complete leading tags are visible in a narrow cell');
    assert.equal(await h.evaluate(`(() => {
      const cell=${cell(root)}, preview=cell.querySelector('[data-action=record-link-preview]');
      preview.focus();
      cell.querySelector('[data-link-tag-clipped]').focus();
      return document.activeElement === preview;
    })()`), true, 'Clipped tags cannot take focus from the complete list control');
    if (root === '#app') await h.shot('smart-association-many-records');
    await h.evaluate(`(async () => {
      const cell=${cell(root)}, table=cell.closest('table');
      const increment=240;
      table.querySelector('colgroup').children[cell.cellIndex].style.width=180+increment+'px';
      table.style.width=table.getBoundingClientRect().width+increment+'px';
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    })()`);
    assert.ok(await visible(root) > narrower, 'A wider column displays more leading tags');
    await h.evaluate(`${cell(root)}.querySelector('[data-action=record-link-preview]').click()`);
    assert.equal(await h.evaluate("document.querySelectorAll('[data-linked-records-dialog][open] [data-linked-records-row]').length"), 34);
    assert.ok(await h.evaluate("document.querySelector('[data-linked-records-dialog][open] [data-linked-records-row=item_33]')"));
    await h.evaluate("document.querySelector('[data-linked-records-dialog][open] [data-linked-records-close]').click()");
  }
});

test('automatic association settings save typed rules and live read-only links in editor, form and reader', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'match', title: '自动关联', type: 'recordLink' });
    sample.tables[0].records[0].values.title = '007.0';
    sample.tables.push({ id: 'source', title: '来源数据表', fields: [
      { id: 'name', title: '记录名称', type: 'text' },
      { id: 'amount', title: '数量', type: 'number' }, { id: 'date', title: '日期', type: 'date' },
    ], records: [
      { id: 'c1', values: { name: '匹配项一', amount: 7, date:'2026-11-06' } },
      { id: 'c2', values: { name: '匹配项二', amount: 7, date:'2026-11-06' } },
      { id: 'c3', values: { name: '日期不匹配', amount: 7, date:'2026-11-07' } },
    ], views: [{ id: 'source_grid', title: '筛选视图', type: 'grid', options: {
      filters: [{ fieldId:'name', operator:'eq', value:'日期不匹配' }],
    } }] });
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=match]').click();
    window.setLinkValue = (control, value) => { control.value = value; control.dispatchEvent(new Event('input', { bubbles:true })); };
  })()`);
  const draft = await h.evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    setLinkValue(form.elements.recordLinkTableId, 'source');
    form.querySelector('[data-link-scope-trigger]').click();
    form.querySelector('[data-link-scope-next=specified]').click();
    form.querySelector('[data-link-scope-next=views]').click();
    form.querySelector('[data-link-scope-view=source_grid]').click();
    form.querySelector('[name=recordLinkMode][value=automatic]').click();
    const view = [form.elements.recordLinkScope.value, form.querySelector('[data-link-scope-trigger]').disabled, !!form.elements.recordLinkAutomaticViewId];
    const conditions = () => form.querySelectorAll('[data-link-match-rule]');
    setLinkValue(conditions()[0].querySelector('[data-match-target]'), 'amount');
    const compatible = [...conditions()[0].querySelector('[data-match-current]').options].map(option => option.value);
    setLinkValue(conditions()[0].querySelector('[data-match-current]'), 'title');
    form.querySelector('[data-match-add]').click();
    setLinkValue(conditions()[1].querySelector('[data-match-target]'), 'date');
    setLinkValue(conditions()[1].querySelector('[data-match-current]'), 'start');
    form.querySelector('[data-match-add]').click();
    const canAddFourth = !form.querySelector('[data-match-add]').disabled;
    conditions()[2].querySelector('[data-match-remove]').click();
    form.requestSubmit();
    return { view, compatible, canAddFourth };
  })()`);
  assert.deepEqual(draft, { view: ['', true, false], compatible: ['', 'title', 'amount'], canAddFourth: true });
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate('await reopen()');
  assert.deepEqual(await h.evaluate(`editor.getDocument().tables[0].fields.find(field=>field.id==='match').recordLinkSettings`), {
    tableId: 'source', mode: 'automatic', multiple: true, rules: [
      { targetFieldId: 'amount', currentFieldId: 'title' }, { targetFieldId: 'date', currentFieldId: 'start' },
    ],
  });
  assert.equal(await h.evaluate(`editor.getDocument().tables[0].records[0].values.title`), '007.0');
  await h.evaluate(`document.querySelector('thead [data-action=field-edit][data-field-id=match]').click()`);
  assert.equal(await h.evaluate(`document.querySelector('[data-link-match-rule] [data-match-current]').value`), 'title');
  await h.evaluate(`document.querySelector('[data-panel-form] footer [data-action=panel-cancel]').click()`);
  assert.deepEqual(await h.evaluate(`Array.from(document.querySelectorAll('[data-record-row=a] [data-record-table-id=source]'), item => item.textContent)`), ['匹配项一', '匹配项二']);
  assert.equal(await h.evaluate(`document.querySelector('[data-action=record-link-pick][data-field-id=match]') === null`), true);
  await h.evaluate(`document.querySelector('[data-record-row=a] [data-action=record-menu]').click()`);
  await h.evaluate(`document.querySelector('[data-panel-form] [data-action=record-detail]').click()`);
  assert.equal(await h.evaluate(`document.querySelectorAll('.sd-record-detail [data-record-table-id=source]').length`), 2);
  assert.equal(await h.evaluate(`document.querySelector('.sd-record-detail [data-cell-field=match]') === null`), true);
  await h.evaluate(`(async () => { await editor.selectView('form', { tableId: 't' }); await showReader(); })()`);
  assert.equal(await h.evaluate(`document.querySelector('[data-record-form] [data-form-field=match]') === null`), true);
  await h.evaluate(`document.querySelector('#reader [data-record-table-id=source][data-record-id=c2]').click()`);
  assert.match(await h.evaluate(`document.querySelector('#reader [data-reader-detail]').textContent`), /匹配项二/);
  assert.equal(await h.evaluate(`editor.getDocument().tables[0].records[0].values.match`), null);
});

test('automatic association editor saves the four WPS equipment overlap conditions', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send } = await setup(t);
  await send('Emulation.setDeviceMetricsOverride', { width:390, height:844, deviceScaleFactor:1, mobile:false });
  await evaluate(`(async () => {
    sample = { version:1, activeTableId:'booking', tables:[{
      id:'booking', title:'机器使用申请', views:[{ id:'grid', title:'表格', type:'grid' }],
      fields:[
        { id:'serial', title:'编号', type:'numbering' },
        { id:'machine', title:'机器', type:'text' },
        { id:'start', title:'开始', type:'date', dateFormat:{pattern:'YYYY/MM/DD',showTime:true,showWeekday:false} },
        { id:'minutes', title:'分钟', type:'number' },
        { id:'end', title:'结束', type:'formula', formula:'[@start]+[@minutes]/1440',
          formulaResultFormat:{ kind:'date', pattern:'YYYY/MM/DD HH:mm' } },
        { id:'overlap', title:'冲突预约', type:'recordLink' },
      ],
      records:[
        { id:'a', values:{machine:'A',start:'2026-11-09T09:37:00',minutes:1200} },
        { id:'b', values:{machine:'A',start:'2026-11-11T09:39:00',minutes:1000} },
        { id:'c', values:{machine:'A',start:'2026-11-11T09:39:00',minutes:800} },
        { id:'d', values:{machine:'B',start:'2026-11-11T09:39:00',minutes:1200} },
      ],
    }] };
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=overlap]').click();
  })()`);
  const options = await evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    const choose = (control, value) => {
      control.value = value;
      control.dispatchEvent(new Event('input', { bubbles:true }));
    };
    choose(form.elements.recordLinkTableId, 'booking');
    form.querySelector('[name=recordLinkMode][value=automatic]').click();
    const result = [];
    for (const [index, [left, right, operator]] of [
      ['serial','serial','ne'], ['machine','machine','eq'], ['start','end','lt'], ['end','start','gte'],
    ].entries()) {
      if (index) form.querySelector('[data-match-add]').click();
      const row = form.querySelectorAll('[data-link-match-rule]')[index];
      choose(row.querySelector('[data-match-target]'), left);
      choose(row.querySelector('[data-match-current]'), right);
      const operations = row.querySelector('[data-match-operator]');
      result.push([...operations.options].map(option => option.textContent));
      choose(operations, operator);
    }
    form.requestSubmit();
    return result;
  })()`);
  assert.deepEqual(options[1], ['指定值', '等于', '不等于', '包含', '不包含', '开头是', '结尾是', '为空', '不为空']);
  assert.ok(options[2].includes('小于') && options[3].includes('大于等于'));
  assert.equal(await evaluate('await editor.save()'), true);
  await evaluate(`(async () => { await reopen(); showReader(); })()`);
  const result = () => evaluate(`['#app', '#reader'].map(root => ['a','b','c','d'].map(id =>
    [...document.querySelectorAll(root + ' [data-record-row=' + id + '] button.sd-tag[data-action=record-detail][data-record-table-id=booking]')]
      .map(link => link.dataset.recordId)))`);
  assert.deepEqual(await result(), [[[], ['c'], ['b'], []], [[], ['c'], ['b'], []]]);
  const stored = await evaluate(`(async () => {
    document.querySelector('#app thead [data-action=field-edit][data-field-id=overlap]').click();
    await new Promise(resolve => setTimeout(resolve, 0));
    return [...document.querySelectorAll('#app [data-match-operator]')].map(control => control.value);
  })()`);
  assert.deepEqual(stored, ['ne','eq','lt','gte']);
});

test('contact picker searches existing people by name and saves the selected stable IDs', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id: 'owner', title: '负责人', type: 'contact' });
    table.records[1].values.owner = [{ id: 'person_lan', name: '兰同学' }, { id: 'person_qiao', name: '乔同学' }];
    await reopen();
    document.querySelector('[data-record-row=a] [data-contact-open]').click();
  })()`);
  await h.evaluate(`(() => {
    const search = document.querySelector('[data-contact-search]');
    search.value = '乔';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.deepEqual(await h.evaluate(`Array.from(document.querySelectorAll('[data-contact-person]'), button => button.textContent.trim())`), ['乔同学']);
  await h.evaluate(`document.querySelector('[data-contact-person]').click()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.deepEqual(await h.evaluate('persisted[0].tables[0].records[0].values.owner'), [{ id: 'person_qiao', name: '乔同学' }]);
  assert.match(await h.evaluate(`document.querySelector('[data-record-row=a] [data-contact-labels]').textContent`), /乔同学/);
  await h.evaluate(`document.querySelector('[data-record-row=a] [data-contact-open]').click()`);
  await h.evaluate(`document.querySelector('[data-contact-person][aria-pressed=true]').click()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.equal(await h.evaluate('persisted[1].tables[0].records[0].values.owner'), null);
});

test('contact pickers show recent confirmed choices once and discard them on permission and account changes', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send } = await setup(t);
  const projectMember = `wps:${'a'.repeat(64)}`, candidate = `[data-contact-person="${projectMember}"]`;
  const picker = recordId => `[data-record-row=${recordId}] [data-contact-open]`;
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const recent = () => evaluate(`[...document.querySelectorAll('[data-contact-recent]')].map(row => row.dataset.contactPerson)`);
  const waitFor = async expression => {
    for (let attempt = 0; attempt < 50; attempt++) {
      if (await evaluate(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    assert.fail(expression);
  };
  await send('Emulation.setDeviceMetricsOverride', { width:350, height:630, deviceScaleFactor:1, mobile:false });
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'owner', title:'负责人', type:'contact' });
    table.records[1].values.owner = [{ id:'known_a', name:'甲同学' }, { id:'known_b', name:'乙同学' }];
    const list = async () => ({ contacts:[{ id:'${projectMember}', name:'项目同事' }] });
    await reopen(true, { listNotificationRecipients:list, listProjectParticipants:list });
  })()`);
  await click(picker('a'));
  assert.deepEqual(await recent(), []);
  await click('[data-contact-person=known_a]');
  await click('[data-contact-person=known_b]');
  assert.equal(await evaluate(`${find('[data-contact-recent-heading]')}?.textContent`), '最近');
  assert.deepEqual(await recent(), ['known_b','known_a']);
  assert.equal(await evaluate(`document.querySelectorAll('[data-contact-person=known_b]').length`), 1);

  await click('[data-contact-directory-open]');
  await waitFor(`${find(candidate)} !== null`);
  await click(candidate);
  await click('[data-contact-recent-open]');
  assert.deepEqual(await recent(), ['known_b','known_a']);
  assert.equal(await evaluate(`Boolean(${find(candidate)})`), false, 'recent lists confirmed choices only');
  assert.equal(await evaluate(`Boolean(${find(`[data-contact-directory-remove="${projectMember}"]`)})`), true);
  await evaluate(`(() => {
    const input = ${find('[data-contact-directory-dialog] [data-contact-search]')};
    input.value = '甲'; input.dispatchEvent(new Event('input', { bubbles:true }));
  })()`);
  assert.deepEqual(await recent(), ['known_a']);
  assert.equal(await evaluate(`${find('[data-contact-person=known_a]')}.getAttribute('aria-pressed')`), 'true');
  await click('[data-contact-person=known_a]');
  assert.equal(await evaluate(`${find('[data-contact-person=known_a]')}.getAttribute('aria-pressed')`), 'false');
  assert.equal(await evaluate(`Boolean(${find('[data-contact-directory-remove=known_a]')})`), false);
  await click('[data-contact-directory-cancel]');
  assert.deepEqual(await recent(), ['known_b','known_a']);
  assert.equal(await evaluate(`${find('[data-contact-person=known_a]')}.getAttribute('aria-pressed')`), 'true');
  await click('[data-contact-directory-open]');
  await waitFor(`${find(candidate)} !== null`);
  await click(candidate);
  await click('[data-contact-directory-confirm]');
  assert.deepEqual(await recent(), [projectMember,'known_b','known_a']);
  await click(picker('a'));
  await click(picker('b'));
  await waitFor(`${find(candidate)} !== null`);
  assert.deepEqual(await recent(), [projectMember,'known_b','known_a']);
  await evaluate(`(() => {
    const input = ${find('[data-contact-search]')};
    input.value = '甲'; input.dispatchEvent(new Event('input', { bubbles:true }));
  })()`);
  assert.deepEqual(await recent(), []);
  assert.equal(await evaluate(`document.querySelectorAll('[data-contact-person=known_a]').length`), 1);
  await evaluate('(() => { editor.setEditable(false); editor.setEditable(true); })()');
  await click(picker('b'));
  assert.deepEqual(await recent(), []);
  assert.equal(await evaluate(`${find('[data-contact-person=known_b]')}.getAttribute('aria-pressed')`), 'true');
  await click('[data-contact-person=known_a]');
  await click('[data-contact-person=known_a]');
  assert.deepEqual(await recent(), ['known_a']);
  await evaluate(`editor.setActorContact({ id:'wps:${'c'.repeat(64)}', name:'另一个账号' })`);
  assert.equal(await evaluate(`!${find('.sd-contact-picker')}`), true);
  await click(picker('b'));
  assert.deepEqual(await recent(), []);
  assert.equal(await evaluate('await editor.save()'), true);
  assert.deepEqual(await evaluate('persisted[0].tables[0].records[0].values.owner.map(person => person.id)'), ['known_a','known_b',projectMember]);
});

test('the initial picker retains local contacts through member lookup failures and drops a reply after permission loss', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  const first = `wps:${'a'.repeat(64)}`, opener = '[data-record-row=a] [data-contact-open]';
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const status = find('[data-contact-status]');
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'assignee', title:'经办人', type:'contact' });
    table.records[1].values.assignee = [{ id:'local_contact', name:'表格访客' }];
    window.participantRequests = [];
    await reopen(true, { listProjectParticipants: ({signal}) => new Promise((resolve, reject) => {
      participantRequests.push({signal, resolve, reject});
    }) });
  })()`);
  await click(opener);
  assert.equal(await evaluate('participantRequests.length'),1);
  assert.match(await evaluate(`${status}.textContent`),/正在读取项目成员/u);
  assert.equal(await evaluate(`${find('[data-contact-person=local_contact]')}.textContent.trim()`),'表格访客');
  await evaluate('participantRequests[0].reject(Error("mock failure"))');
  assert.match(await evaluate(`${status}.textContent`),/无法读取项目成员/u);
  await click('[data-contact-person=local_contact]');
  assert.deepEqual(await evaluate(`JSON.parse(${find('[data-record-row=a] [data-cell-field=assignee]')}.value)`),[{id:'local_contact',name:'表格访客'}]);
  await click(opener);
  await click(opener);
  assert.equal(await evaluate('participantRequests.length'),2);
  await evaluate('editor.setEditable(false)');
  assert.equal(await evaluate('participantRequests[1].signal.aborted'),true);
  await evaluate(`participantRequests[1].resolve({ contacts:[{ id:'${first}', name:'撤权之后' }] })`);
  assert.equal(await evaluate(`!${find('.sd-contact-picker')}`),true);
  await evaluate('editor.setEditable(true)');
  await click(opener);
  assert.equal(await evaluate('participantRequests.length'),3);
  assert.equal(await evaluate(`!${find(`[data-contact-person="${first}"]`)}`),true);
});

test('contact directory stages searchable project members until confirmation and drops canceled selections and replies', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send, shot } = await setup(t);
  const first = `wps:${'a'.repeat(64)}`, second = `wps:${'b'.repeat(64)}`;
  const popup = '.sd-contact-picker', opener = '[data-record-row=a] [data-contact-open]';
  const directory = '[data-contact-directory-open]', back = '[data-contact-directory-back]';
  const dialog = '[data-contact-directory-dialog][open]', confirm = '[data-contact-directory-confirm]';
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const search = value => evaluate(`(() => {
    const input = ${find('[data-contact-search]')};
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const people = () => evaluate(`[...document.querySelectorAll('[data-contact-person]')].map(button => [button.dataset.contactPerson, button.textContent.trim()])`);
  const wait = async expression => {
    for (let attempt = 0; attempt < 50; attempt++) {
      if (await evaluate(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    assert.fail(expression);
  };
  await send('Emulation.setDeviceMetricsOverride', { width: 350, height: 630, deviceScaleFactor: 1, mobile: false });
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'assignee', title:'经办人', type:'contact', noticeNewContact:true });
    table.records[0].values.assignee = [{ id:'local_contact', name:'表格访客' }];
    window.directoryRequests = [];
    window.directoryOptions = { cancelContactReminder:async () => ({ canceled:true }), listNotificationRecipients: ({ signal }) => new Promise((resolve, reject) => {
      directoryRequests.push({ signal, resolve, reject });
    }) };
    await reopen(true, directoryOptions);
  })()`);
  await click(opener);
  assert.deepEqual(await people(), [['local_contact', '表格访客']]);
  await search('访客');
  await click(directory);
  await wait('directoryRequests.length === 1');
  assert.match(await evaluate(`${find(dialog)}.textContent`), /当前项目的 WPS 成员|当前项目 WPS 成员/u);
  assert.equal(await evaluate(`${find(confirm)}.disabled`), true);
  assert.equal(await evaluate(`${find('[data-contact-add]')}.hidden`), true);
  assert.match(await evaluate(`${find('[data-contact-status]')}.textContent`), /正在读取/u);
  await click('[data-contact-directory-remove=local_contact]');
  assert.match(await evaluate(`${find('.sd-contact-directory-summary')}.innerText`), /暂未选择数据/u);
  assert.equal(await evaluate(`${find(confirm)}.disabled`), false, 'an empty draft can clear a previously selected person');
  await click(back);
  assert.equal(await evaluate(`directoryRequests[0].signal.aborted`), true);
  assert.equal(await evaluate(`${find('[data-contact-search]')}.value`), '访客');
  await evaluate(`directoryRequests[0].resolve({ contacts:[{ id:'${first}', name:'过期返回' }] })`);
  assert.deepEqual(await people(), [['local_contact', '表格访客']]);
  await click(directory);
  await wait('directoryRequests.length === 2');
  await evaluate('directoryRequests[1].reject(Error("fixture"))');
  await wait(`${find('[data-contact-status]')}.textContent.includes('无法读取项目成员')`);
  assert.equal(await evaluate(`${find('[data-contact-people]')}.textContent`), '');
  await click(back);
  await click(directory);
  await wait('directoryRequests.length === 3');
  await evaluate(`directoryRequests[2].resolve({ contacts:[
    { id:'${first}', name:'王同学' }, { id:'${second}', name:'乔同学' }, { id:'not_verified', name:'非工程成员' }
  ] })`);
  await wait(`document.querySelectorAll('[data-contact-person]').length === 2`);
  await search('合成查询无匹配');
  assert.equal(await evaluate(`${find('[data-contact-people]')}.textContent`), '未搜索到匹配的数据');
  assert.match(await evaluate(`${find('[data-contact-directory-selected]')}.textContent`), /表格访客/u);
  await search('乔');
  assert.deepEqual(await people(), [[second, '乔同学']]);
  await evaluate(`${find('[data-contact-person]')}.focus()`);
  await send('Input.dispatchKeyEvent', { type:'keyDown', key:'Enter', code:'Enter', windowsVirtualKeyCode:13, text:'\r' });
  await send('Input.dispatchKeyEvent', { type:'keyUp', key:'Enter', code:'Enter', windowsVirtualKeyCode:13 });
  assert.equal(await evaluate(`${find('[data-contact-person]')}.getAttribute('aria-pressed')`), 'true');
  assert.match(await evaluate(`${find('[data-contact-directory-selected]')}.textContent`), /表格访客.*乔同学/u);
  assert.deepEqual(await evaluate(`JSON.parse(${find('[data-record-row=a] [data-cell-field=assignee]')}.value)`), [{ id:'local_contact', name:'表格访客' }]);
  assert.equal(await evaluate(`(() => {
    const bounds = ${find(dialog)}.getBoundingClientRect(), footer = ${find(confirm)}.getBoundingClientRect();
    return bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight
      && footer.bottom <= bounds.bottom;
  })()`), true);
  await shot('smart-contact-directory-narrow');
  await send('Input.dispatchKeyEvent', { type:'keyDown', key:'Escape', code:'Escape', windowsVirtualKeyCode:27 });
  await send('Input.dispatchKeyEvent', { type:'keyUp', key:'Escape', code:'Escape', windowsVirtualKeyCode:27 });
  assert.equal(await evaluate(`document.activeElement === ${find(directory)}`), true);
  assert.equal(await evaluate(`!${find(dialog)} && !${find('[data-contact-reminder-undo]')}`), true);
  await click(directory);
  await wait('directoryRequests.length === 4');
  await evaluate(`directoryRequests[3].resolve({ contacts:[{ id:'${second}', name:'乔同学' }] })`);
  await wait(`!!${find(`[data-contact-person="${second}"]`)}`);
  await click(`[data-contact-person="${second}"]`);
  await evaluate(`${find(confirm)}.focus()`);
  await send('Input.dispatchKeyEvent', { type:'keyDown', key:'Enter', code:'Enter', windowsVirtualKeyCode:13, text:'\r' });
  await send('Input.dispatchKeyEvent', { type:'keyUp', key:'Enter', code:'Enter', windowsVirtualKeyCode:13 });
  assert.equal(await evaluate(`!${find(dialog)}`), true);
  await click(directory);
  await wait('directoryRequests.length === 5');
  await evaluate('editor.setEditable(false)');
  assert.equal(await evaluate('directoryRequests[4].signal.aborted'), true);
  await evaluate(`directoryRequests[4].resolve({ contacts:[{ id:'${first}', name:'撤权之后' }] })`);
  assert.equal(await evaluate(`!${find(popup)}`), true);
  await evaluate('editor.setEditable(true)');
  assert.equal(await evaluate('await editor.save()'), true);
  assert.deepEqual(await evaluate('persisted[0].tables[0].records[0].values.assignee'), [
    { id:'local_contact', name:'表格访客' }, { id:second, name:'乔同学' },
  ]);
  await evaluate('await reopen(true, directoryOptions)');
  assert.match(await evaluate(`${find('[data-record-row=a] [data-contact-labels]')}.textContent`), /表格访客.*乔同学/u);
});

test('contact picker searches unvisited enterprise pages, retries and ignores stale results without losing selections', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send } = await setup(t);
  const projectId = `wps:${'a'.repeat(64)}`, firstId = `wps:${'b'.repeat(64)}`, secondId = `wps:${'c'.repeat(64)}`;
  const opener = '[data-record-row=a] [data-contact-open]', enterprise = '[data-contact-enterprise-open]';
  const project = '[data-contact-project-open]', more = '[data-contact-enterprise-more]', confirm = '[data-contact-directory-confirm]';
  const heading = '[data-contact-heading]', search = '[data-contact-search]', status = '[data-contact-status]';
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const wait = async expression => {
    for (let attempt = 0; attempt < 50; attempt++) {
      if (await evaluate(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    assert.fail(expression);
  };
  const setSearch = text => evaluate(`(() => {
    const input = ${find(search)};
    input.value = ${JSON.stringify(text)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const people = () => evaluate(`[...document.querySelectorAll('[data-contact-person]')].map(button => [button.dataset.contactPerson, button.textContent.trim(), button.getAttribute('aria-pressed')])`);

  await send('Emulation.setDeviceMetricsOverride', { width: 350, height: 630, deviceScaleFactor: 1, mobile: false });
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'owner', title:'负责人', type:'contact' });
    table.records[0].values.owner = [{ id:'local_owner', name:'工程访客' }];
    window.enterpriseRequests = [];
    window.directoryOptions = {
      listNotificationRecipients: () => Promise.resolve({ contacts:[{ id:'${projectId}', name:'项目同事' }] }),
      listEnterpriseDirectory: ({ cursor, signal, query }) => new Promise((resolve, reject) => {
        enterpriseRequests.push({ cursor:cursor ?? null, signal, query, resolve, reject });
      }),
    };
    await reopen(true, directoryOptions);
  })()`);
  await click(opener);
  await click('[data-contact-directory-open]');
  await wait(`Boolean(${find(`[data-contact-person="${projectId}"]`)})`);
  assert.equal(await evaluate('enterpriseRequests.length'), 0);
  assert.equal(await evaluate(`${find(enterprise)}?.textContent`), '企业通讯录');
  await click(enterprise);
  await wait('enterpriseRequests.length === 1');
  assert.deepEqual(await evaluate('enterpriseRequests.map(request => request.cursor)'), [null]);
  assert.match(await evaluate(`${find(heading)}.textContent`), /企业/u);
  assert.equal(await evaluate(`${find('[data-contact-add]')}.hidden`), true);
  await evaluate(`enterpriseRequests[0].resolve({ available:true, contacts:[
    { id:'${firstId}', name:'第一位同事' }, { id:'not_verified', name:'非法标识' }
  ], nextCursor:'page-2' })`);
  await wait(`!${find(more)}.hidden && Boolean(${find(`[data-contact-person="${firstId}"]`)})`);
  await click(`[data-contact-person="${firstId}"]`);
  assert.deepEqual(await people(), [[firstId, '第一位同事', 'true']]);
  await setSearch('第二位');
  assert.match(await evaluate(`${find(status)}.textContent`), /正在搜索/u);
  await wait('enterpriseRequests.length === 2');
  assert.deepEqual(await evaluate('enterpriseRequests.map(request => request.cursor)'), [null, null]);
  assert.equal(await evaluate('enterpriseRequests[1].query'),'第二位');
  await evaluate('enterpriseRequests[1].reject(Error("temporary failure"))');
  await wait(`${find(status)}.textContent.includes('搜索未完成') && !${find(more)}.hidden`);
  await click(more);
  await wait('enterpriseRequests.length === 3');
  await evaluate(`enterpriseRequests[2].resolve({ available:true, contacts:[], nextCursor:'search-page-2' })`);
  await wait('enterpriseRequests.length === 4');
  assert.equal(await evaluate('enterpriseRequests[3].cursor'),'search-page-2');
  await evaluate(`enterpriseRequests[3].resolve({ available:true, contacts:[{ id:'${secondId}', name:'第二位同事' }] })`);
  await wait(`Boolean(${find(`[data-contact-person="${secondId}"]`)})`);
  assert.deepEqual(await people(), [[secondId, '第二位同事', 'false']]);
  await click(`[data-contact-person="${secondId}"]`);
  await setSearch('别的名字');
  await wait('enterpriseRequests.length === 5');
  await setSearch('');
  assert.equal(await evaluate('enterpriseRequests[4].signal.aborted'),true);
  await evaluate(`enterpriseRequests[4].resolve({available:true,contacts:[{id:'${firstId}',name:'别的名字'}]})`);
  assert.deepEqual(await people(), [[firstId, '第一位同事', 'true']]);

  await click(more);
  await wait('enterpriseRequests.length === 6');
  assert.equal(await evaluate('enterpriseRequests[5].cursor'),'page-2');
  await click(project);
  assert.equal(await evaluate('enterpriseRequests[5].signal.aborted'), true);
  await evaluate(`enterpriseRequests[5].resolve({ available:true, contacts:[{ id:'${firstId}', name:'已取消的回答' }] })`);
  await wait(`Boolean(${find(`[data-contact-person="${projectId}"]`)})`);
  assert.deepEqual(await people(), [[projectId, '项目同事', 'false']]);
  assert.match(await evaluate(`${find('[data-contact-directory-selected]')}.textContent`), /工程访客.*第一位同事.*第二位同事/u);
  await click(confirm);
  assert.equal(await evaluate('persisted.length'), 0);
  await click('[data-record-row=b] [data-contact-open]');
  assert.deepEqual(await people(), [[secondId, '第二位同事', 'false'], [firstId, '第一位同事', 'false'], ['local_owner', '工程访客', 'false']]);
  await click('[data-contact-directory-open]');
  await click('[data-contact-recent-open]');
  await setSearch('第二位');
  assert.deepEqual(await people(), [[secondId, '第二位同事', 'false']]);
  await click('[data-contact-directory-cancel]');
  await evaluate('(() => { editor.setEditable(false); editor.setEditable(true); })()');
  await click('[data-record-row=b] [data-contact-open]');
  assert.deepEqual(await people(), [['local_owner', '工程访客', 'false']]);
  assert.equal(await evaluate('await editor.save()'), true);
  assert.deepEqual(await evaluate('persisted[0].tables[0].records[0].values.owner'), [
    { id:'local_owner', name:'工程访客' }, { id:firstId, name:'第一位同事' }, { id:secondId, name:'第二位同事' },
  ]);

  await evaluate('await reopen(true, directoryOptions)');
  await click(opener);
  await click('[data-contact-directory-open]');
  await click(enterprise);
  await wait('enterpriseRequests.length === 7');
  await setSearch('第二位');
  assert.equal(await evaluate('enterpriseRequests[6].signal.aborted'), true);
  await wait('enterpriseRequests.length === 8');
  await evaluate("enterpriseRequests[6].reject({code:'INVALID_DIRECTORY_CURSOR'})");
  await evaluate(`enterpriseRequests[7].resolve({available:true,contacts:[{id:'${secondId}',name:'第二位同事'}]})`);
  await wait(`Boolean(${find(`[data-contact-person="${secondId}"]`)})`);
  await setSearch('');
  await wait('enterpriseRequests.length === 9');
  await evaluate('enterpriseRequests[8].resolve({ available:false, contacts:[] })');
  await wait(`${find(status)}.textContent.includes('未启用') && ${find(more)}.hidden`);
  assert.deepEqual(await people(), []);
});

test('contact picker browses related organizations and retains selected members across directory navigation', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send } = await setup(t);
  const organization = `p_${'1'.repeat(32)}`, department = `p_${'2'.repeat(32)}`;
  const rootMember = `wps-partner:${'3'.repeat(64)}`, departmentMember = `wps-partner:${'4'.repeat(64)}`;
  const page = `d_${'5'.repeat(32)}`;
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const wait = async expression => {
    for (let attempt = 0; attempt < 50; attempt++) {
      if (await evaluate(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    assert.fail(expression);
  };
  const respond = (index, items, nextCursor) => evaluate(`partnerRequests[${index}].resolve(${JSON.stringify({ available: true, items, nextCursor })})`);
  const request = index => evaluate(`partnerRequests[${index}]?.parameters`);
  const requestCount = count => wait(`partnerRequests.length === ${count}`);
  const directoryEntry = id => `[data-contact-partner-entry="${id}"]`;
  const member = id => `[data-contact-person="${id}"]`;
  const search = value => evaluate(`(() => {
    const input = ${find('[data-contact-search]')};
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);

  await send('Emulation.setDeviceMetricsOverride', { width: 350, height: 630, deviceScaleFactor: 1, mobile: false });
  await evaluate(`(async () => {
    sample.tables[0].fields.push({ id:'owner', title:'负责人', type:'contact' });
    sample.tables[0].records[0].values.owner = [{ id:'local_owner', name:'原负责人' }];
    window.partnerRequests = [];
    window.directoryOptions = {
      listNotificationRecipients: async () => ({ contacts:[] }),
      listPartnerDirectory: ({ kind, parent, cursor, signal }) => new Promise((resolve, reject) => {
        partnerRequests.push({ parameters:{ kind, parent:parent ?? null, cursor:cursor ?? null }, signal, resolve, reject });
      }),
    };
    await reopen(true, directoryOptions);
  })()`);
  const opener = '[data-record-row=a] [data-contact-open]';
  await click(opener);
  await click('[data-contact-directory-open]');
  assert.equal(await evaluate(`${find('[data-contact-partner-open]')}?.textContent`), '关联组织');
  await click('[data-contact-partner-open]');
  await requestCount(1);
  assert.deepEqual(await request(0), { kind:'partners', parent:null, cursor:null });
  await respond(0, [{ id:`p_${'6'.repeat(32)}`, name:'其他组织' }], page);
  await wait(`!${find('[data-contact-directory-more]')}.hidden`);
  await search('协作方');
  assert.match(await evaluate(`${find('[data-contact-people]')}.textContent`), /已加载/u);
  await click('[data-contact-directory-more]');
  await requestCount(2);
  assert.deepEqual(await request(1), { kind:'partners', parent:null, cursor:page });
  await respond(1, [{ id:organization, name:'协作方' }]);
  await wait(`!!${find(directoryEntry(organization))}`);
  await click(directoryEntry(organization));
  await requestCount(3);
  assert.deepEqual(await request(2), { kind:'contacts', parent:organization, cursor:null });
  await respond(2, [{ id:rootMember, name:'组织成员' }], page);
  await wait(`!!${find(member(rootMember))}`);
  await click(member(rootMember));
  await click('[data-contact-directory-more]');
  await requestCount(4);
  await click('[data-contact-partner-kind=departments]');
  await requestCount(5);
  assert.equal(await evaluate('partnerRequests[3].signal.aborted'), true);
  assert.deepEqual(await request(4), { kind:'departments', parent:organization, cursor:null });
  await respond(3, [{ id:rootMember, name:'已取消的回答' }]);
  await respond(4, [{ id:department, name:'协作部门' }]);
  await wait(`!!${find(directoryEntry(department))}`);
  assert.equal(await evaluate(`!${find('[data-contact-people]')}.textContent.includes('已取消的回答')`), true);
  await click(directoryEntry(department));
  await requestCount(6);
  assert.deepEqual(await request(5), { kind:'contacts', parent:department, cursor:null });
  await respond(5, [{ id:departmentMember, name:'部门成员' }]);
  await wait(`!!${find(member(departmentMember))}`);
  await click(member(departmentMember));
  await click('[data-contact-partner-back]');
  await requestCount(7);
  assert.deepEqual(await request(6), { kind:'departments', parent:organization, cursor:null });
  await evaluate(`partnerRequests[6].reject(Object.assign(Error('位置过期'), { code:'INVALID_DIRECTORY_CURSOR' }))`);
  await wait(`${find('[data-contact-status]')}.textContent.includes('位置已失效') && !${find('[data-contact-directory-more]')}.hidden`);
  await click('[data-contact-directory-more]');
  await requestCount(8);
  assert.deepEqual(await request(7), { kind:'partners', parent:null, cursor:null });
  await click('[data-contact-directory-confirm]');
  assert.equal(await evaluate('partnerRequests[7].signal.aborted'), true);
  assert.equal(await evaluate('await editor.save()'), true);
  await evaluate('await reopen(true, directoryOptions)');
  assert.deepEqual(await evaluate('editor.getDocument().tables[0].records[0].values.owner'), [
    { id:'local_owner', name:'原负责人' }, { id:rootMember, name:'组织成员' }, { id:departmentMember, name:'部门成员' },
  ]);
});

test('narrow contact picking shows local initials and discloses the disabled WPS reminder', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send } = await setup(t);
  const press = async (key, windowsVirtualKeyCode) => {
    const params = { key, code: key, windowsVirtualKeyCode };
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...params, ...(key === 'Enter' ? { text: '\r' } : {}) });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
  };
  await send('Emulation.setDeviceMetricsOverride', { width: 350, height: 630, deviceScaleFactor: 1, mobile: false });
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id: 'owner', title: '负责人', type: 'contact', noticeNewContact: true },
      { id: 'backup', title: '备选', type: 'contact', noticeNewContact: false });
    table.records[0].values.owner = [{ id: 'lan', name: '兰同学', avatarUrl: 'https://example.invalid/avatar.png' }];
    table.records[1].values.owner = [{ id: 'qiao', name: '乔同学' }];
    await reopen();
    window.contactOpener = field => document.querySelector('[data-record-row=a] [data-cell-field=' + field + ']')
      .parentElement.querySelector('[data-contact-open]');
    contactOpener('owner').scrollIntoView({ block: 'nearest', inline: 'nearest' });
    contactOpener('owner').click();
  })()`);
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[data-contact-person]')].map(option => [
    option.dataset.contactPerson, option.querySelector('[data-contact-initial]')?.dataset.contactInitial,
    option.querySelector('.sd-contact-name')?.textContent, option.getAttribute('aria-pressed'),
  ])`), [['lan', '兰', '兰同学', 'true'], ['qiao', '乔', '乔同学', 'false']]);
  assert.equal(await evaluate(`!!document.querySelector('.sd-contact-picker img, .sd-contact-picker [data-contact-avatar-url]')`), false);
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('[data-contact-person=lan] [data-contact-check]'), '::before').content`), '"✓"');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('[data-contact-person=qiao] [data-contact-check]')).visibility`), 'hidden');
  assert.deepEqual(await evaluate(`(() => {
    const popup = document.querySelector('.sd-contact-picker'), reminder = popup.querySelector('[data-contact-reminder]');
    const bounds = popup.getBoundingClientRect(), checkbox = reminder.querySelector('input');
    return [bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight,
      reminder.querySelector('label').textContent.trim(), checkbox.disabled, checkbox.name, reminder.querySelector('p').textContent.trim()];
  })()`), [true, '消息提醒对方', true, '', 'WPS 通知服务未连接']);
  assert.equal(await evaluate(`document.activeElement.matches('[data-contact-search]')`), true);
  await evaluate(`(() => {
    const search = document.activeElement;
    search.value = '乔'; search.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await press('Tab', 9);
  assert.equal(await evaluate('document.activeElement.dataset.contactPerson'), 'qiao');
  await press('Enter', 13);
  assert.equal(await evaluate(`document.activeElement.dataset.contactPerson === 'qiao' && document.activeElement.getAttribute('aria-pressed') === 'true'`), true);
  await press('Escape', 27);
  assert.equal(await evaluate(`!document.querySelector('.sd-contact-picker') && document.activeElement === contactOpener('owner')`), true);
  assert.equal(await evaluate('await editor.save()'), true);
  assert.deepEqual(await evaluate(`persisted[0].tables[0].records[0].values.owner.map(person => person.id)`), ['lan', 'qiao']);
  await evaluate(`contactOpener('backup').click()`);
  assert.equal(await evaluate(`!!document.querySelector('[data-contact-reminder]')`), false);
});

test('contact chips remove the chosen ID without opening the list', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send, shot } = await setup(t);
  const press = async (key, windowsVirtualKeyCode) => {
    const params = { key, code: key, windowsVirtualKeyCode };
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...params, ...(key === 'Enter' ? { text: '\r' } : {}) });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
  };
  await send('Emulation.setDeviceMetricsOverride', { width: 350, height: 630, deviceScaleFactor: 1, mobile: false });
  await evaluate(`(async () => {
    const table = sample.tables[0];
    const people = [{ id: 'same_1', name: '同名联系人' }, { id: 'same_2', name: '同名联系人' }];
    table.fields.push({ id: 'owner', title: '负责人', type: 'contact', defaultValue: people });
    table.records[0].values.owner = people;
    await reopen();
    window.gridContact = () => document.querySelector('[data-record-row=a] [data-contact-value][data-cell-field=owner]').parentElement;
    gridContact().querySelector('[data-contact-open]').scrollIntoView({ block: 'nearest', inline: 'nearest' });
  })()`);
  assert.deepEqual(await evaluate(`[...gridContact().querySelectorAll('[data-contact-remove]')].map(button => [button.dataset.contactRemove, button.getAttribute('aria-label'), !!button.parentElement.closest('button')])`), [
    ['same_1', '移除同名联系人', false], ['same_2', '移除同名联系人', false],
  ]);
  await shot('smart-contact-chip-removal');
  assert.equal(await evaluate(`(() => {
    const control = gridContact();
    control.style.width = '41px';
    const fits = control.scrollWidth <= control.clientWidth + 1;
    control.style.width = '';
    return fits;
  })()`), true);
  await evaluate(`gridContact().querySelector('[data-contact-remove=same_2]').click()`);
  assert.deepEqual(await evaluate(`JSON.parse(gridContact().querySelector('[data-contact-value]').value).map(person => person.id)`), ['same_1']);
  assert.equal(await evaluate(`!document.querySelector('.sd-contact-picker') && document.activeElement.dataset.contactRemove === 'same_1'`), true);
  await press('Enter', 13);
  assert.equal(await evaluate(`!document.querySelector('.sd-contact-picker') && document.activeElement === gridContact().querySelector('[data-contact-open]') && gridContact().querySelector('[data-contact-value]').value === ''`), true);
  await press('Enter', 13);
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[data-contact-person]')].map(button => button.dataset.contactPerson)`), ['same_1', 'same_2']);
  await evaluate(`document.querySelector('[data-contact-person=same_2]').click()`);
  await press('Escape', 27);
  assert.equal(await evaluate('await editor.save()'), true);
  assert.deepEqual(await evaluate(`persisted[0].tables[0].records[0].values.owner.map(person => person.id)`), ['same_2']);

  await evaluate(`document.querySelector('[data-action=field-edit][data-field-id=owner]').click()`);
  assert.equal(await evaluate(`document.querySelector('[data-panel-form] [data-contact-remove=same_1]').disabled`), false);
  await evaluate(`(() => {
    const remove = document.querySelector('[data-panel-form] [data-contact-remove=same_1]');
    editor.setEditable(false);
    remove.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  })()`);
  assert.equal(await evaluate(`document.querySelector('[data-panel-form] [data-contact-remove=same_1]').disabled`), true);
  assert.equal(await evaluate(`document.querySelector('[data-panel-form] [name=defaultValue]').value.includes('same_1')`), true);
  await evaluate(`(() => {
    editor.setEditable(true);
    document.querySelector('[data-panel-form] [data-contact-remove=same_1]').click();
    document.querySelector('[data-panel-form]').requestSubmit();
  })()`);
  assert.deepEqual(await evaluate(`editor.getDocument().tables[0].fields.find(field => field.id === 'owner').defaultValue.map(person => person.id)`), ['same_2']);
  await evaluate(`document.querySelector('[data-record-row=a] [data-action=record-menu]').click()`);
  await evaluate(`document.querySelector('.sd-panel [data-action=record-detail]').click()`);
  assert.equal(await evaluate(`(() => {
    const detail = document.querySelector('.sd-record-detail .sd-contact-entry');
    detail.firstElementChild.click();
    return !!detail.querySelector('[data-contact-remove=same_2]');
  })()`), true);
  await evaluate(`document.querySelector('.sd-record-detail [data-contact-remove=same_2]').click()`);
  await evaluate(`document.querySelector('.sd-record-detail [data-action=detail-apply]').click()`);
  assert.equal(await evaluate('await editor.save()'), true);
  await evaluate('await reopen()');
  assert.equal(await evaluate(`document.querySelector('[data-record-row=a] [data-contact-value][data-cell-field=owner]').value`), '');
});

test('contact field settings select a default person without entering identifiers', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id: 'owner', title: '负责人', type: 'contact' });
    table.records[1].values.owner = [{ id: 'person_qiao', name: '乔同学' }];
    await reopen();
    document.querySelector('[data-action=fields]').click();
    document.querySelector('[data-action=field-edit][data-field-id=owner]').click();
  })()`);
  await h.evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    form.elements.multipleContacts.click();
    form.elements.contactDefaultMode.value = 'specified';
    form.elements.contactDefaultMode.dispatchEvent(new Event('input', { bubbles: true }));
    form.querySelector('[data-contact-open]').click();
    document.querySelector('[data-contact-person=person_qiao]').click();
    form.requestSubmit();
  })()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  const field = await h.evaluate(`persisted[0].tables[0].fields.find(field => field.id === 'owner')`);
  assert.equal(field.multipleContacts, false);
  assert.deepEqual(field.defaultValue, [{ id: 'person_qiao', name: '乔同学' }]);
  assert.equal(await h.evaluate('persisted[0].tables[0].records[0].values.owner ?? null'), null);
});

test('contact reminders queue only explicit WPS picks, can be withdrawn independently, and can cancel after save', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  const assetId = digit => `wps:${digit.repeat(64)}`;
  const [one, two, three] = ['1', '2', '3'].map(assetId);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const opener = '[data-record-row=a] [data-contact-open]';
  const person = id => `[data-contact-person="${id}"]`;
  const undo = '[data-contact-reminder-undo]';
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'owner', type:'contact', title:'负责人', noticeNewContact:true });
    table.records[1].values.owner = ${JSON.stringify([one, two, three].map((id,index) => ({id, name:`测试成员${index+1}`})))};
    window.reminderSubmissions = [];
    window.reminderCancellations = [];
    await reopen(true, {
      async onSave(document, options) {
        reminderSubmissions.push(options?.contactReminders ?? []);
        if (window.waitForReminderSave) throw Object.assign(Error('正在等待确认'), { code:'SAVE_PENDING' });
        window.sample = document;
        return options?.contactReminders?.length ? { contactReminder:{ batchId:'reminder_fixture', count:options.contactReminders[0].recipientIds.length, cancelUntil:Date.now()+5000 } } : undefined;
      },
      async cancelContactReminder(batchId) { reminderCancellations.push(batchId); return { canceled:true }; },
    });
  })()`);
  await click(opener);
  assert.equal(await evaluate(`${find('[data-contact-reminder-toggle]')}?.checked`), true);
  await click(person(one));
  await click(person(two));
  await click(opener);
  assert.equal(await evaluate(`Boolean(${find(undo)})`), true);
  await click(`[data-record-row=a] [data-contact-remove="${two}"]`);
  assert.match(await evaluate(`${find('[data-contact-reminder-queue]')}.textContent`), /1 人/u);
  await click(undo);
  assert.equal(await evaluate('await editor.save()'), true);
  assert.deepEqual(await evaluate('reminderSubmissions'), [[]]);
  assert.deepEqual(await evaluate('sample.tables[0].records[0].values.owner.map(person=>person.id)'), [one]);
  await click(opener);
  await click('[data-contact-reminder-toggle]');
  await click(person(two));
  await click(opener);
  assert.equal(await evaluate(`Boolean(${find(undo)})`), false);
  await click(opener);
  await click(person(three));
  assert.equal(await evaluate('await editor.save({ includeContactReminders:false })'), false);
  assert.equal(await evaluate('reminderSubmissions.length'), 1);
  assert.equal(await evaluate(`Boolean(${find(undo)})`), true);
  await evaluate('window.waitForReminderSave = true');
  assert.equal(await evaluate('await editor.save()'), false);
  assert.equal(await evaluate(`Boolean(${find(undo)})`), false);
  assert.match(await evaluate(`${find('[data-contact-reminder-queue]')}.textContent`), /等待保存确认/u);
  await evaluate('(window.waitForReminderSave = false, editor.clearContactReminderWait())');
  assert.equal(await evaluate(`Boolean(${find(undo)})`), true);
  assert.equal(await evaluate('await editor.save()'), true);
  assert.deepEqual(await evaluate('reminderSubmissions.at(-1)'), [{ tableId:'t', recordId:'a', fieldId:'owner', recipientIds:[three] }]);
  await click('[data-contact-reminder-cancel]');
  assert.deepEqual(await evaluate('reminderCancellations'), ['reminder_fixture']);
  assert.deepEqual(await evaluate('sample.tables[0].records[0].values.owner.map(person=>person.id)'), [one, two, three]);

  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'backup', type:'contact', title:'默认联系人', noticeNewContact:true,
      defaultValue:[{ id:${JSON.stringify(two)}, name:'测试成员2' }] });
    await reopen(true, {
      async onSave(document, options) { sample = document; reminderSubmissions.push(options?.contactReminders ?? []); },
      async cancelContactReminder() { return { canceled:true }; },
    });
    await editor.selectView('form');
    const title = document.querySelector('[data-form-field=title]');
    title.value = '提交的新记录';
    title.dispatchEvent(new Event('input', { bubbles:true }));
  })()`);
  await click('[data-record-form] .sd-contact-control:has([data-form-field=owner]) [data-contact-open]');
  await click(person(one));
  await evaluate(`${find('[data-record-form]')}.requestSubmit()`);
  for (let attempt = 0; attempt < 60 && !await evaluate(`editor.getDocument().tables[0].records.length === 3`); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.equal(await evaluate('await editor.save()'), true);
  const newRecord = await evaluate('sample.tables[0].records.find(record=>record.values.title === "提交的新记录")');
  assert.deepEqual(newRecord?.values.backup, [{id:two,name:'测试成员2'}]);
  assert.deepEqual(await evaluate('reminderSubmissions.at(-1)'), [{ tableId:'t', recordId:newRecord.id, fieldId:'owner', recipientIds:[one] }]);
});

for (const [type, setting] of [['select', 'allowAddOptions'], ['multiSelect', 'allowAddOptions'], ['contact', 'noticeNewContact']]) {
  test(`new ${type} fields enable ${setting} and save a deliberate opt-out`, { skip: !executable, timeout: 60000 }, async t => {
    const { evaluate } = await setup(t);
    for (const enabled of [true, false]) {
      await evaluate(`document.querySelector('[data-action=field-add]').click()`);
      const initial = await evaluate(`(() => {
        const form = document.querySelector('[data-panel-form]');
        form.querySelector('[data-field-type-toggle]').click();
        form.querySelector('[data-choose-type=${type}]').click();
        return form.elements.${setting}.checked;
      })()`);
      assert.equal(initial, true);
      await evaluate(`(() => {
        const form = document.querySelector('[data-panel-form]');
        form.elements.title.value = '测试${type}${enabled}';
        if (!${enabled}) form.elements.${setting}.click();
        form.requestSubmit();
      })()`);
    }
    assert.equal(await evaluate('await editor.save()'), true);
    const saved = await evaluate(`persisted.at(-1).tables[0].fields.slice(-2).map(field => [field.type, field.${setting}])`);
    assert.deepEqual(saved, [[type, true], [type, false]]);
  });
}

test('editing options preserves existing enabled, disabled and unspecified add-option preferences', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  await evaluate(`(async () => {
    sample.tables[0].fields.push(
      { id: 'allowed', title: '开放', type: 'select', options: [], allowAddOptions: true },
      { id: 'closed', title: '禁止', type: 'multiSelect', options: [], allowAddOptions: false },
    );
    await reopen();
  })()`);
  const checkedStates = [];
  for (const id of ['status', 'allowed', 'closed']) {
    await evaluate(`document.querySelector('[data-action=field-edit][data-field-id=${id}]').click()`);
    checkedStates.push(await evaluate(`(() => {
      const form = document.querySelector('[data-panel-form]');
      const checked = form.elements.allowAddOptions.checked;
      form.elements.title.value += '修改';
      form.requestSubmit();
      return checked;
    })()`));
  }
  assert.deepEqual(checkedStates, [false, true, false]);
  assert.equal(await evaluate('await editor.save()'), true);
  const preferences = await evaluate(`persisted.at(-1).tables[0].fields.filter(field => ['status', 'allowed', 'closed'].includes(field.id))
    .map(field => [Object.hasOwn(field, 'allowAddOptions'), field.allowAddOptions ?? null])`);
  assert.deepEqual(preferences, [[false, null], [true, true], [true, false]]);
});

test('contact notification settings save explicit choices and preserve old fields without a setting', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, shot } = await setup(t);
  await evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'owner', title: '负责人', type: 'contact' });
    await reopen();
  })()`);
  const form = 'document.querySelector("[data-panel-form]")';
  const box = `${form}.elements.noticeNewContact`;
  const field = 'editor.getDocument().tables[0].fields.find(field => field.id === "owner")';
  const openSettings = async () => {
    await evaluate(`document.querySelector('[data-action=fields]').click()`);
    await evaluate(`document.querySelector('[data-action=field-edit][data-field-id=owner]').click()`);
  };
  const save = async () => {
    await evaluate(`${form}.requestSubmit()`);
    assert.equal(await evaluate('await editor.save()'), true);
  };

  await openSettings();
  assert.deepEqual(await evaluate(`[${box}.labels[0].textContent.trim(), ${box}.checked]`), ['允许向新插入的联系人发送通知', false]);
  await evaluate(`(() => {
    const title = ${form}.elements.title;
    title.value = '当前负责人';
    title.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await save();
  assert.deepEqual(await evaluate(`[(${field}).title, Object.hasOwn(${field}, 'noticeNewContact')]`), ['当前负责人', false]);

  await openSettings();
  await evaluate(`(() => { ${box}.click(); ${form}.querySelector('[data-action=panel-cancel]').click(); })()`);
  assert.equal(await evaluate(`Object.hasOwn(${field}, 'noticeNewContact')`), false);
  await openSettings();
  await evaluate(`${box}.click()`);
  await shot('smart-contact-notification-settings');
  await save();
  assert.equal(await evaluate(`(${field}).noticeNewContact`), true);

  await evaluate('await reopen()');
  await openSettings();
  assert.equal(await evaluate(`${box}.checked`), true);
  await evaluate(`${box}.click()`);
  await save();
  await evaluate('await reopen()');
  await openSettings();
  assert.deepEqual(await evaluate(`[(${field}).noticeNewContact, ${box}.checked]`), [false, false]);
});

test('record creator contact defaults follow the current identity and allow an explicit override or blank', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const creator = { id: 'wps-creator', name: '真实创建人' };
  const changed = { id: 'wps-current', name: '当前创建人' };
  const fixed = { id: 'stable-person', name: '指定联系人' };
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({ id: 'creator_contact', title: '提交人', type: 'contact', multipleContacts: false, defaultValue: [${JSON.stringify(fixed)}] });
    await reopen(true, { actorContact: ${JSON.stringify(creator)} });
    document.querySelector('[data-action=fields]').click();
    document.querySelector('[data-action=field-edit][data-field-id=creator_contact]').click();
  })()`);
  const settings = await h.evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    const change = (input, value) => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); };
    const mode = () => form.elements.contactDefaultMode;
    change(mode(), 'recordCreator');
    change(form.elements.type, 'text');
    change(form.elements.type, 'contact');
    const restoredMode = mode().value;
    const hidden = form.elements.defaultValue.disabled;
    change(mode(), 'specified');
    const restoredFixed = JSON.parse(form.elements.defaultValue.value);
    change(mode(), 'recordCreator');
    form.requestSubmit();
    return { restoredMode, hidden, restoredFixed };
  })()`);
  assert.deepEqual(settings, { restoredMode: 'recordCreator', hidden: true, restoredFixed: [fixed] });
  const savedField = await h.evaluate(`editor.getDocument().tables[0].fields.find(field => field.id === 'creator_contact')`);
  assert.equal(savedField.contactDefault, 'recordCreator');
  assert.equal(savedField.defaultValue, null);
  await h.evaluate(`document.querySelector('[data-action=add-record]').click()`);
  assert.deepEqual(await h.evaluate(`editor.getDocument().tables[0].records.at(-1).values.creator_contact`), [creator]);
  await h.evaluate(`(() => {
    document.querySelector('[data-select-view=form]').click();
    editor.setActorContact(null);
  })()`);
  const dynamicNote = `document.querySelector('[data-form-creator-note]').textContent`;
  assert.match(await h.evaluate(dynamicNote), /没有可用的联系人身份/);
  await h.evaluate(`(() => {
    const title = document.querySelector('[data-form-field=title]');
    title.value = '表单记录';
    title.dispatchEvent(new Event('input', { bubbles: true }));
    editor.setActorContact(${JSON.stringify(changed)});
    document.querySelector('[data-record-form]').requestSubmit();
  })()`);
  assert.deepEqual(await h.evaluate(`editor.getDocument().tables[0].records.at(-1).values.creator_contact`), [changed]);
  assert.deepEqual(await h.evaluate(`(() => {
    const form = document.querySelector('[data-record-form]');
    const contact = form.querySelector('[data-form-field=creator_contact]');
    form.querySelector('[data-form-field=title]').value = '手动清空';
    const entry = contact.closest('.sd-contact-entry');
    entry.querySelector('[data-contact-remove=wps-current]').focus();
    editor.setActorContact(${JSON.stringify(creator)});
    const focusRestored = document.activeElement === entry.querySelector('[data-contact-open]');
    editor.setActorContact(${JSON.stringify(changed)});
    entry.firstElementChild.click();
    const retainedAfterTitleClick = JSON.parse(contact.value).map(person => person.id);
    form.querySelector('[data-contact-remove=wps-current]').click();
    editor.setActorContact(${JSON.stringify(creator)});
    const explicitlyCleared = !contact.value && !contact.hasAttribute('data-form-use-record-creator');
    const noteRemoved = !form.querySelector('[data-form-creator-note]');
    form.requestSubmit();
    return [retainedAfterTitleClick, focusRestored, explicitlyCleared, noteRemoved];
  })()`), [['wps-current'], true, true, true]);
  assert.equal(await h.evaluate(`editor.getDocument().tables[0].records.at(-1).values.creator_contact`), null);
  await h.evaluate(`(() => {
    editor.setActorContact(${JSON.stringify(changed)});
    const form = document.querySelector('[data-record-form]');
    form.querySelector('[data-form-field=title]').value = '手动指定';
    form.querySelector('[data-contact-open]').click();
    document.querySelector('[data-contact-person=wps-creator]').click();
    form.requestSubmit();
  })()`);
  assert.deepEqual(await h.evaluate(`editor.getDocument().tables[0].records.at(-1).values.creator_contact`), [creator]);
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.equal(await h.evaluate(`persisted[0].tables[0].records[0].values.creator_contact`), null);
});

test('field menu inserts against visible order, copies settings, and edits descriptions with undo and read-only guards', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const table = sample.tables[0];
    table.views[0].options.fieldOrder = ['amount', 'title', 'status'];
    table.fields.find(field => field.id === 'status').defaultValue = '待办';
    await reopen();
  })()`);
  const choose = async (fieldId, choice) => {
    await h.evaluate(`document.querySelector('[data-action=field-menu][data-field-id=${fieldId}]').click()`);
    await h.evaluate(`document.querySelector('[data-menu-choice=${choice}]').click()`);
  };
  const order = () => h.evaluate(`Array.from(document.querySelectorAll('th[data-field-id]'), field => Array.from(field.querySelector('[data-action=field-edit]').childNodes).find(node => node.nodeType === Node.TEXT_NODE).textContent.trim())`);
  const submitTitle = title => h.evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    form.elements.title.value = ${JSON.stringify(title)};
    form.requestSubmit();
  })()`);
  await choose('status', 'insert-left');
  assert.equal(await h.evaluate('editor.getDocument().tables[0].fields.length'), 5);
  await submitTitle('左侧字段');
  await choose('status', 'insert-right');
  await submitTitle('右侧字段');
  assert.deepEqual((await order()).slice(1, 5), ['任务', '左侧字段', '状态', '右侧字段']);
  await h.evaluate(`document.querySelector('[data-action=undo]').click()`);
  assert.equal((await order()).includes('右侧字段'), false);
  await h.evaluate(`document.querySelector('[data-action=redo]').click()`);
  assert.equal((await order()).includes('右侧字段'), true);
  await choose('status', 'description');
  await h.evaluate(`(() => {
    const form = document.querySelector('[data-panel-form]');
    form.elements.description.value = '填写任务进度';
    form.requestSubmit();
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('th[data-field-id=status] [data-field-description]').title`), '填写任务进度');
  await choose('status', 'duplicate');
  assert.deepEqual((await order()).slice(2, 6), ['左侧字段', '状态', '状态2', '右侧字段']);
  assert.deepEqual(await h.evaluate(`(() => {
    const table = editor.getDocument().tables[0], field = table.fields.find(field => field.title === '状态2');
    return { defaultValue: field.defaultValue, description: field.description, values: table.records.map(record => record.values[field.id]) };
  })()`), { defaultValue: '待办', description: '填写任务进度', values: [null, null] });
  await choose('status', 'insert-left');
  await h.evaluate('editor.setEditable(false)');
  assert.equal(await h.evaluate(`document.querySelector('[data-panel-form]').elements.title.disabled`), true);
  await submitTitle('只读添加');
  assert.equal(await h.evaluate(`editor.getDocument().tables[0].fields.some(field => field.title === '只读添加')`), false);
  await h.evaluate(`document.querySelector('[data-panel-form] [data-action=panel-cancel]').click()`);
  await h.evaluate(`document.querySelector('[data-action=field-menu][data-field-id=status]').click()`);
  assert.equal(await h.evaluate(`!!document.querySelector('[data-menu-choice=duplicate],[data-menu-choice=insert-left],[data-menu-choice=insert-right],[data-menu-choice=description]')`), false);
  assert.equal(await h.evaluate(`(() => { editor.setEditable(true); return editor.save(); })()`), true);
  await h.evaluate('showReader()');
  assert.equal(await h.evaluate(`document.querySelector('#reader th[data-field-id=status] [data-field-description]').title`), '填写任务进度');
});

test('single-select references distinct source rows using current criteria, with the same picker in details', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const zone = { id: 'zone', title: '地区', type: 'select', options: ['北', '南'] };
    const table = sample.tables[0], status = table.fields.find(field => field.id === 'status');
    status.defaultValue = '待办';
    table.fields.push(zone);
    table.records[0].values.zone = '北';
    table.records[1].values.zone = '南';
    sample.tables.push({ id: 'catalog', title: '选项目录', fields: [zone,
      { id: 'names', title: '可用选项', type: 'multiSelect', options: ['甲', '乙', '丙', '未使用'] }],
      records: [{ id: 'north', values: { zone: '北', names: ['乙', '甲'] } }, { id: 'repeat', values: { zone: '北', names: ['乙'] } }, { id: 'south', values: { zone: '南', names: ['丙'] } }],
      views: [{ id: 'grid', title: '表格', type: 'grid' }] });
    await reopen();
    document.querySelector('[data-action=field-edit][data-field-id=status]').click();
  })()`);
  const form = '[data-panel-form]';
  await h.evaluate(`(() => {
    const form = document.querySelector('${form}');
    const set = (control, value) => { control.value = value; control.dispatchEvent(new Event('input', { bubbles: true })); };
    form.elements.choiceReferenceEnabled.click();
    set(form.elements.choiceReferenceTable, 'catalog');
    set(form.elements.choiceReferenceField, 'names');
    form.querySelector('[data-add-choice-reference-rule]').click();
    set(form.querySelector('[data-choice-reference-source-rule]'), 'zone');
    set(form.querySelector('[data-choice-reference-current-rule]'), 'zone');
    form.elements.choiceReferenceEnabled.click();
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('${form}').elements.defaultValue.value`), '待办');
  await h.evaluate(`(() => {
    const form = document.querySelector('${form}');
    form.elements.choiceReferenceEnabled.click();
    form.requestSubmit();
  })()`);
  const linked = await h.evaluate(`editor.getDocument().tables[0].fields.find(field => field.id === 'status')`);
  assert.deepEqual(linked.choiceReference, { tableId: 'catalog', fieldId: 'names', mode: 'all', rules: [{ sourceFieldId: 'zone', currentFieldId: 'zone' }] });
  assert.deepEqual(linked.options, ['待办', '完成']);
  assert.equal(linked.defaultValue, '待办');

  const cell = '[data-cell-record=a][data-cell-field=status]';
  const available = () => h.evaluate(`Array.from(document.querySelectorAll('.sd-choice-picker input[type=radio]'), input => [input.value, input.disabled])`);
  await h.evaluate(`document.querySelector('.sd-grid ${cell}').click()`);
  assert.deepEqual(await available(), [['', false], ['乙', false], ['甲', false], ['待办', true]]);
  await h.evaluate(`document.querySelector('.sd-choice-picker input[value="甲"]').click()`);
  await h.evaluate(`(() => {
    const zone = document.querySelector('[data-cell-record=a][data-cell-field=zone]');
    zone.value = '南'; zone.dispatchEvent(new Event('change', { bubbles: true }));
    document.querySelector('.sd-grid ${cell}').click();
  })()`);
  assert.deepEqual(await available(), [['', false], ['丙', false], ['甲', true]]);
  await h.evaluate(`document.querySelector('.sd-choice-picker input[value="丙"]').click()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.equal(await h.evaluate('persisted[0].tables[0].records[0].values.status'), '丙');
  await h.evaluate(`document.querySelector('.sd-grid [data-record-row=a] [data-action=record-menu]').click()`);
  await h.evaluate(`document.querySelector('${form} [data-action=record-detail]').click()`);
  await h.evaluate(`document.querySelector('.sd-record-detail ${cell}').click()`);
  assert.deepEqual(await available(), [['', false], ['丙', false]]);

  await h.evaluate(`document.querySelector('[data-choice-cancel]').click()`);
  await h.evaluate(`document.querySelector('[data-select-view=form]').click()`);
  assert.equal(await h.evaluate(`!!document.querySelector('[data-form-choice-reference]')`), true);
  assert.equal(await h.evaluate(`!!document.querySelector('[data-form-field=status]')`), false);
  await h.evaluate(`(() => {
    const form = document.querySelector('[data-record-form]');
    form.querySelector('[data-form-field=title]').value = '表单新行';
    form.requestSubmit();
  })()`);
  assert.equal(await h.evaluate(`editor.getDocument().tables[0].records.at(-1).values.status`), null);
});

test('multi-select reference keeps ordered selections and removes stale choices in record details', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const click = selector => h.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  await h.evaluate(`(async () => {
    const zone = { id: 'zone', title: '地区', type: 'select', options: ['北', '南'] };
    const table = sample.tables[0];
    table.fields.push(zone, { id: 'names', title: '联系人选项', type: 'multiSelect', options: ['甲', '本地', '旧值'], defaultValue: ['本地'], allowAddOptions: true });
    Object.assign(table.records[0].values, { zone: '北', names: ['旧值', '甲', '本地'] });
    sample.tables.push({ id: 'catalog', title: '选项目录', fields: [zone,
      { id: 'choices', title: '可用选项', type: 'select', options: ['甲', '乙', '丙', '未使用'] }],
      records: [{ id: 'one', values: { zone: '北', choices: '乙' } }, { id: 'two', values: { zone: '北', choices: '甲' } },
      { id: 'repeat', values: { zone: '北', choices: '乙' } }, { id: 'south', values: { zone: '南', choices: '丙' } }],
      views: [{ id: 'grid', title: '表格', type: 'grid' }] });
    await reopen();
    document.querySelector('[data-action=field-edit][data-field-id=names]').click();
  })()`);
  const settings = '[data-panel-form]';
  assert.equal(await h.evaluate(`document.querySelector('${settings}').elements.choiceReferenceEnabled.closest('label').hidden`), false);
  await h.evaluate(`(() => {
    const form = document.querySelector('${settings}');
    const set = (control, value) => { control.value = value; control.dispatchEvent(new Event('input', { bubbles: true })); };
    form.elements.choiceReferenceEnabled.click();
    set(form.elements.choiceReferenceTable, 'catalog');
    set(form.elements.choiceReferenceField, 'choices');
    form.querySelector('[data-add-choice-reference-rule]').click();
    set(form.querySelector('[data-choice-reference-source-rule]'), 'zone');
    set(form.querySelector('[data-choice-reference-current-rule]'), 'zone');
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('${settings} [data-default-setting]').hidden`), true);
  await h.evaluate(`document.querySelector('${settings}').requestSubmit()`);
  assert.deepEqual(await h.evaluate(`editor.getDocument().tables[0].fields.find(field => field.id === 'names').defaultValue`), ['本地']);
  const cell = '[data-cell-record=a][data-cell-field=names]';
  const choice = value => `.sd-choice-picker input[type=checkbox][value="${value}"]`;
  const available = () => h.evaluate(`Array.from(document.querySelectorAll('.sd-choice-picker input[type=checkbox]'), input => [input.value, input.checked, input.disabled])`);
  await click(`.sd-grid ${cell}`);
  assert.deepEqual(await available(), [['乙', false, false], ['甲', true, false], ['旧值', true, false], ['本地', true, false]]);
  assert.match(await h.evaluate(`document.querySelector('${choice('旧值')}').parentElement.textContent`), /当前不可选/);
  await h.evaluate(`(() => {
    const search = document.querySelector('[data-choice-search]');
    search.value = '没有的选项';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.equal(await h.evaluate(`document.querySelector('[data-choice-add-value]').hidden`), true);
  await h.evaluate(`(() => {
    const search = document.querySelector('[data-choice-search]'); search.value = '';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await click(choice('乙'));
  await click('[data-choice-apply]');
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.deepEqual(await h.evaluate('persisted[0].tables[0].records[0].values.names'), ['旧值', '甲', '本地', '乙']);

  await click('.sd-grid [data-record-row=a] [data-action=record-menu]');
  await click(`${settings} [data-action=record-detail]`);
  await click(`.sd-record-detail ${cell}`);
  await click(choice('旧值'));
  await click('[data-choice-apply]');
  await click(`.sd-record-detail ${cell}`);
  assert.deepEqual(await available(), [['乙', true, false], ['甲', true, false], ['本地', true, false]]);
  await click('[data-choice-cancel]');
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.deepEqual(await h.evaluate('persisted[1].tables[0].records[0].values.names'), ['甲', '本地', '乙']);

  await click('[data-select-view=form]');
  assert.equal(await h.evaluate(`!!document.querySelector('[data-form-choice-reference]')`), true);
  assert.equal(await h.evaluate(`!!document.querySelector('[data-form-field=names]')`), false);
});

test('field settings save date and number display formats without replacing cell data', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id: 'format_num', title: '格式数字', type: 'number' });
    table.fields.push({ id: 'format_date', title: '格式日期', type: 'date' });
    table.records[0].values.format_num = 12345.678;
    table.records[0].values.format_date = '2026-11-22';
    await reopen();
    document.querySelector('[data-action=fields]').click();
  })()`);
  for (const field of ['format_num', 'format_date']) {
    await h.evaluate(`document.querySelector('[data-action=field-edit][data-field-id=${field}]').click()`);
    await h.evaluate(`(() => {
      const form = document.querySelector('[data-panel-form]');
      if (${JSON.stringify(field)} === 'format_num') {
        form.elements.numberDecimalPlaces.value = '2';
        form.elements.numberGrouping.checked = true;
      } else {
        form.elements.datePattern.value = 'YYYY/MM/DD';
        form.elements.dateWeekday.checked = true;
        form.elements.dateDefaultMode.value = 'recordCreated';
        form.elements.dateDefaultMode.dispatchEvent(new Event('input', { bubbles: true }));
      }
      form.requestSubmit();
    })()`);
    if (field === 'format_num') await h.evaluate(`document.querySelector('[data-action=fields]').click()`);
  }
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.deepEqual(await h.evaluate(`persisted[0].tables[0].fields.find(field => field.id === 'format_num').numberFormat`), { decimalPlaces: 2, useGrouping: true });
  assert.deepEqual(await h.evaluate(`persisted[0].tables[0].fields.find(field => field.id === 'format_date').dateFormat`), { pattern: 'YYYY/MM/DD', showWeekday: true });
  assert.equal(await h.evaluate(`persisted[0].tables[0].fields.find(field => field.id === 'format_date').dateDefault`), 'recordCreated');
  assert.equal(await h.evaluate('persisted[0].tables[0].records[0].values.format_num'), 12345.678);
  assert.equal(await h.evaluate('persisted[0].tables[0].records[0].values.format_date'), '2026-11-22');
});

test('time, currency and percent setting panels show saved formats with editable raw values', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id: 'clock', title: '时刻', type: 'time' }, { id: 'price', title: '金额', type: 'currency' },
      { id: 'ratio', title: '验收比例', type: 'percent' }, { id: 'work', title: '进度', type: 'progress' });
    Object.assign(table.records[0].values, { clock: '13:04:59', price: 2450.682, ratio: 0.235678, work: 0 });
    await reopen();
  })()`);
  const settings = [
    ['clock', { timePattern: 'hh:mm AM/PM' }],
    ['price', { currencyCode: 'EUR', currencyDecimalPlaces: '1' }],
    ['ratio', { percentPrecision: '3' }],
  ];
  for (const [id, values] of settings) {
    await h.evaluate(`document.querySelector('[data-action=field-edit][data-field-id=${id}]').click()`);
    if (id === 'ratio') assert.deepEqual(await h.evaluate(
      "[...document.querySelector('[name=percentPrecision]').options].map(option => option.textContent)",
    ), ['12%', '12.0%', '12.00%', '12.000%', '12.0000%']);
    await h.evaluate(`(() => {
      const form = document.querySelector('[data-panel-form]');
      for (const [field, value] of Object.entries(${JSON.stringify(values)})) form.elements[field].value = value;
      form.requestSubmit();
    })()`);
  }
  await h.evaluate(`(() => {
    const edit = document.querySelector('[data-cell-record=a][data-cell-field=work]');
    edit.value = '72.5%';
    edit.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate('await reopen()');
  const read = field => h.evaluate(`(() => {
    const edit = document.querySelector('[data-cell-record=a][data-cell-field=${field}]');
    return { display: edit.closest('.sd-formatted-cell').querySelector('.sd-formatted-paint').textContent, raw: edit.value };
  })()`);
  assert.deepEqual(await read('clock'), { display: '01:04 PM', raw: '13:04:59' });
  assert.deepEqual(await read('price'), { display: '€2,450.7', raw: '2450.682' });
  assert.deepEqual(await read('ratio'), { display: '23.568%', raw: '0.235678' });
  await h.evaluate(`(() => {
    document.querySelector('[data-record-row=a] [data-time-picker-open]').click();
    document.querySelector('[data-time-picker-part=minute] [data-time-picker-option="9"]').click();
    document.querySelector('[data-time-picker-confirm]').click();
  })()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.deepEqual(await read('clock'), { display: '01:09 PM', raw: '13:09:59' });
  await h.evaluate('showReader()');
  assert.equal(await h.evaluate(`document.querySelector('#reader [data-record-row=a] progress').value`), 72.5);
});

test('independent editor preserves invalid input, targets IDs after sorting and keeps failed/revoked drafts', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(()=>{let i=document.querySelector('[data-cell-record="b"][data-cell-field="title"]');i.value='修改第二条';i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.equal(await h.evaluate('persisted[0].tables[0].records[0].values.title'), '第一条');
  assert.equal(await h.evaluate('persisted[0].tables[0].records[1].values.title'), '修改第二条');
  await h.evaluate(`(()=>{let i=document.querySelector('[data-cell-record="a"][data-cell-field="title"]');i.value='';i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await h.evaluate(`document.querySelector('[data-select-view="kanban"]').click()`);
  assert.ok(await h.evaluate('document.querySelector("[data-smart-grid]")'));
  assert.equal(await h.evaluate('await editor.save()'), false);
  assert.equal(await h.evaluate('document.querySelector("[data-cell-record=a][data-cell-field=title]").value'), '');
  await h.evaluate(`(()=>{let i=document.querySelector('[data-cell-record="a"][data-cell-field="title"]');i.value='草稿第一条';i.dispatchEvent(new Event('input',{bubbles:true}));window.fail=true;})()`);
  assert.equal(await h.evaluate('await editor.save()'), false);
  assert.match(await h.evaluate('document.querySelector("[data-smart-status]").textContent'), /版本冲突/);
  await h.evaluate('editor.setEditable(false)');
  assert.equal(await h.evaluate('editor.isDirty()'), true);
  assert.match(await h.evaluate('document.querySelector("[data-smart-status]").textContent'), /草稿/);
  await h.shot('smart-draft-revoked');
});

test('six views, actual aggregates, local readonly controls and narrow layouts render without workbook', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  assert.match(await h.evaluate('document.querySelector("[data-smart-summary]").textContent'), /7/);
  for (const type of ['kanban','calendar','gantt','gallery','form','grid']) {
    await h.evaluate(`document.querySelector('[data-select-view="${type}"]').click()`);
    assert.ok(await h.evaluate(`document.querySelector('[data-smart-${type}]')`), type);
    await h.shot(`smart-${type}`);
  }
  assert.equal(await h.evaluate('document.querySelectorAll("iframe").length'), 0);
  await h.evaluate('await reopen(false)');
  await h.evaluate(`document.querySelector('[data-action="sorts"]').click()`);
  await h.evaluate(`document.querySelector('[data-add-rule]').click()`);
  await h.evaluate(`(()=>{let s=document.querySelector('[data-rule-field]');s.value='amount';document.querySelector('[data-panel-form]').requestSubmit();})()`);
  assert.equal(await h.evaluate('editor.isDirty()'), false);
  assert.equal(await h.evaluate('editor.getDocument().tables[0].views[0].options.sorts?.length||0'), 0);
  for (const width of [760,390]) { await h.send('Emulation.setDeviceMetricsOverride', { width, height: 950, deviceScaleFactor: 1, mobile: false }); assert.ok(await h.evaluate(`document.querySelector('.sd-editor').getBoundingClientRect().right<=${width+1}`)); await h.shot(`smart-mobile-${width}`); }
  await h.evaluate('showReader()');
  assert.equal(await h.evaluate('document.querySelectorAll("#reader [data-cell-record]").length'), 0);
  assert.equal(await h.evaluate('persisted.length'), 0);
});

test('repeated host permission refresh keeps focused cell and configuration drafts intact', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`document.querySelector('[data-cell-record=a][data-cell-field=title]').focus()`);
  await h.evaluate('editor.setEditable(true)');
  assert.equal(await h.evaluate('document.activeElement.dataset.cellRecord'), 'a');
  await h.evaluate(`document.querySelector('[data-action="settings"]').click()`);
  await h.evaluate(`(()=>{let i=document.querySelector('[data-panel-form] [name=title]');i.value='保留的名称';i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await h.evaluate('editor.setEditable(true)');
  assert.equal(await h.evaluate('document.querySelector("[data-panel-form] [name=title]").value'), '保留的名称');
  assert.equal(await h.evaluate('await editor.requestClose()'), false);
  await h.evaluate('editor.setEditable(false)');
  assert.equal(await h.evaluate('document.querySelector("[data-panel-form] [name=title]").value'), '保留的名称');
});

test('fields, ordered configuration, stable-ID paste and kanban drag change actual document records', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`document.querySelector('[data-action="fields"]').click()`);
  await h.shot('smart-field-manager');
  await h.evaluate(`document.querySelector('.smart-field-popover [data-action="field-add"]').click()`);
  await h.shot('smart-field-editor');
  await h.evaluate(`(()=>{let f=document.querySelector('[data-panel-form]');f.elements.title.value='备注';f.elements.type.value='longText';f.requestSubmit();})()`);
  assert.equal(await h.evaluate('editor.getDocument().tables[0].fields.at(-1).title'), '备注');
  await h.evaluate(`document.querySelector('[data-action="sorts"]').click()`);
  await h.evaluate(`document.querySelector('[data-add-rule]').click()`);
  await h.evaluate(`(()=>{let f=document.querySelector('[data-panel-form]');f.querySelector('[name=fieldId]').value='amount';f.querySelector('[name=direction]').value='desc';f.requestSubmit();})()`);
  assert.equal(await h.evaluate('document.querySelector("[data-record-row]").dataset.recordRow'), 'b');
  await h.evaluate(`(()=>{let i=document.querySelector('[data-cell-record=b][data-cell-field=title]');let e=new Event('paste',{bubbles:true,cancelable:true});Object.defineProperty(e,'clipboardData',{value:{getData:()=> '按ID修改\t待办'}});i.dispatchEvent(e);})()`);
  assert.equal(await h.evaluate('editor.getDocument().tables[0].records[0].values.title'), '第一条');
  assert.equal(await h.evaluate('editor.getDocument().tables[0].records[1].values.title'), '按ID修改');
  await h.evaluate(`document.querySelector('[data-select-view=kanban]').click()`);
  await h.evaluate(`(()=>{let card=document.querySelector('[data-card-record=b]'),target=document.querySelector('[data-drop-value="完成"]'),dt=new DataTransfer();card.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:dt}));target.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));})()`);
  assert.equal(await h.evaluate('editor.getDocument().tables[0].records[1].values.status'), '完成');
  assert.equal(await h.evaluate('editor.getDocument().tables[0].records[0].values.status'), '待办');
});

test('configuration mappings, multilevel groups, conditional format and unique record duplication remain usable', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`document.querySelector('[data-action=settings]').click()`);
  await h.evaluate(`(()=>{let f=document.querySelector('[data-panel-form]');f.elements.titleFieldId.value='';f.requestSubmit();})()`);
  assert.equal(await h.evaluate('document.querySelector("[data-panel-error]")?.textContent||""'), '');
  await h.evaluate(`document.querySelector('[data-action=groups]').click()`);
  await h.evaluate(`(()=>{document.querySelector('[data-add-rule]').click();document.querySelector('[data-add-rule]').click();})()`);
  await h.evaluate(`(()=>{let f=document.querySelector('[data-panel-form]'),r=f.querySelectorAll('[data-rule-field]');r[0].value='status';r[1].value='amount';f.requestSubmit();})()`);
  assert.equal(await h.evaluate('document.querySelectorAll(".sd-group-row").length'), 4);
  await h.evaluate(`document.querySelector('[data-group-toggle]').click()`);
  assert.equal(await h.evaluate('document.querySelectorAll("[data-record-row]").length'), 1);
  await h.evaluate(`document.querySelector('[data-action=conditionalFormats]').click()`);
  await h.evaluate(`document.querySelector('[data-add-rule]').click()`);
  await h.evaluate(`(()=>{let f=document.querySelector('[data-panel-form]');f.querySelector('[name=fieldId]').value='amount';f.querySelector('[name=operator]').value='gt';f.querySelector('[name=value]').value='3';f.querySelector('[name=color]').value='#ffeecc';f.requestSubmit();})()`);
  assert.equal(await h.evaluate('editor.getDocument().tables[0].views[0].options.conditionalFormats[0].value'), '3');
  await h.evaluate(`document.querySelector('[data-select-view=grid]').click()`);
  await h.evaluate(`document.querySelector('[data-action=field-edit][data-field-id=title]').click()`);
  await h.evaluate(`(()=>{let f=document.querySelector('[data-panel-form]');f.elements.unique.checked=true;f.requestSubmit();})()`);
  await h.evaluate(`document.querySelector('[data-action=record-menu][data-record-id=a]').click()`);
  await h.evaluate(`document.querySelector('[data-action=record-duplicate]').click()`);
  assert.equal(await h.evaluate('editor.getDocument().tables[0].records.length'), 3);
  assert.match(await h.evaluate('document.querySelector("[data-smart-status]").textContent'), /唯一|必填/);
  assert.ok(await h.evaluate('document.querySelector("[data-smart-issue]")'));
});

test('readonly embed exposes functional navigation without inactive selection and editing controls', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate('showReader()');
  assert.equal(await h.evaluate('document.querySelectorAll("#reader [data-select-all],#reader [data-select-record],#reader [data-action=field-edit],#reader [data-action=summary]").length'), 0);
  await h.evaluate(`document.querySelector('#reader [data-action=record-detail]').click()`);
  assert.match(await h.evaluate('document.querySelector("#reader [data-reader-detail]").textContent'), /第一条/);
  await h.evaluate(`(()=>{document.querySelector('#reader [data-reader-filter]').click();document.querySelector('#reader [data-reader-add-sort]').click();})()`);
  await h.evaluate(`(()=>{let f=document.querySelector('#reader [data-reader-options]');f.querySelector('[data-reader-field]').value='amount';f.querySelector('[data-reader-direction]').value='desc';f.requestSubmit();})()`);
  assert.equal(await h.evaluate('document.querySelector("#reader [data-record-row]").dataset.recordRow'), 'b');
  assert.equal(await h.evaluate('editor.isDirty()'), false);
});

test('manual sorting in an embedded reader changes the local order and resets to saved order', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const rowIds = () => h.evaluate('[...document.querySelectorAll("#reader [data-record-row]")].map(row => row.dataset.recordRow)');
  await h.evaluate(`(() => {
    Object.assign(sample.tables[0].views[0].options, {
      autoSort: false, recordOrder: ['a', 'b'], sorts: [{fieldId: 'amount', direction: 'desc'}],
    });
    showReader();
  })()`);
  assert.deepEqual(await rowIds(), ['a', 'b']);
  await h.evaluate(`(() => {
    const search = document.querySelector('#reader [data-reader-search]');
    search.value = '第一条';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#reader [data-reader-filter]').click();
    document.querySelector('#reader [data-reader-options]').requestSubmit();
  })()`);
  assert.deepEqual(await rowIds(), ['a']);
  await h.evaluate(`(() => {
    const search = document.querySelector('#reader [data-reader-search]');
    search.value = '';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.deepEqual(await rowIds(), ['b', 'a']);
  await h.evaluate(`(() => {
    document.querySelector('#reader [data-reader-filter]').click();
    document.querySelector('#reader [data-reader-reset]').click();
  })()`);
  assert.deepEqual(await rowIds(), ['a', 'b']);
  const storedOptions = await h.evaluate('JSON.parse(document.querySelector("#reader .sd-document-data").textContent).tables[0].views[0].options');
  assert.equal(storedOptions.autoSort, false);
  assert.deepEqual(storedOptions.recordOrder, ['a', 'b']);
  assert.equal(await h.evaluate('editor.isDirty()'), false);
});

test('editor manual sorting applies once while automatic sorting tracks changed values', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const rowIds = () => h.evaluate('[...document.querySelectorAll("#app [data-record-row]")].map(row => row.dataset.recordRow)');
  const sort = async automatic => {
    await h.evaluate(`document.querySelector('#app [data-action="sorts"]').click()`);
    await h.evaluate(`(() => {
      const form = document.querySelector('#app [data-panel-form]');
      form.elements.autoSort.checked = ${automatic};
      form.requestSubmit();
    })()`);
  };
  const editAmount = value => h.evaluate(`(async () => {
    const input = document.querySelector('#app [data-cell-record="b"][data-cell-field="amount"]');
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await editor.selectView('grid');
  })()`);
  await h.evaluate(`(async () => {
    Object.assign(sample.tables[0].views[0].options, {
      autoSort: false, recordOrder: ['a', 'b'], sorts: [{fieldId: 'amount', direction: 'desc'}],
    });
    await reopen();
  })()`);
  assert.deepEqual(await rowIds(), ['a', 'b']);
  await sort(false);
  assert.deepEqual(await rowIds(), ['b', 'a']);
  assert.deepEqual(await h.evaluate('editor.getDocument().tables[0].views[0].options.recordOrder'), ['b', 'a']);
  await editAmount('0');
  assert.deepEqual(await rowIds(), ['b', 'a']);
  await sort(true);
  assert.deepEqual(await rowIds(), ['a', 'b']);
  await editAmount('7');
  assert.deepEqual(await rowIds(), ['b', 'a']);
  assert.equal(await h.evaluate('editor.getDocument().tables[0].views[0].options.autoSort'), true);
});

test('reading embed offers edit only when the host supplies a writable callback', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate('showReader()');
  assert.equal(await h.evaluate('document.querySelectorAll("#reader [data-reader-edit]").length'), 0);
  await h.evaluate(`(async()=>{window.readerCleanup();const module=await import('/smart-document-view.js');window.readerCleanup=module.mountSmartDocumentViews(document.querySelector('#reader'),{onEdit:id=>window.openedBlock=id});})()`);
  assert.equal(await h.evaluate('document.querySelectorAll("#reader [data-reader-edit]").length'), 1);
  await h.evaluate(`document.querySelector('#reader [data-reader-edit]').click()`);
  assert.equal(await h.evaluate('window.openedBlock'), 'block1');
});

test('unsubmitted form values block switching and saving and survive permission revocation as a draft', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`document.querySelector('[data-select-view=form]').click()`);
  await h.evaluate(`(()=>{const i=document.querySelector('[data-form-field=title]');i.value='尚未提交的表单';i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  assert.equal(await h.evaluate('editor.isDirty()'), true);
  await h.evaluate(`document.querySelector('[data-select-view=grid]').click()`);
  assert.equal(await h.evaluate('document.querySelector("[data-form-field=title]")?.value'), '尚未提交的表单');
  assert.equal(await h.evaluate('await editor.save()'), false);
  assert.equal(await h.evaluate('persisted.length'), 0);
  await h.evaluate('editor.setEditable(false)');
  assert.equal(await h.evaluate('editor.isDirty()'), true);
  assert.match(await h.evaluate('document.querySelector("[data-smart-status]").textContent'), /草稿/);
});

test('readonly calendar shows every record and non-grid card fields move in both directions in their modal', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate('await reopen(false)');
  await h.evaluate(`document.querySelector('[data-select-view=calendar]').click()`);
  assert.equal(await h.evaluate(`[...document.querySelectorAll('.sd-calendar-day [data-action=record-detail]')].every(button=>getComputedStyle(button).opacity==='1')`), true);
  await h.evaluate('await reopen(true)');
  await h.evaluate(`await editor.selectView('kanban')`);
  await h.evaluate(`document.querySelector('[data-action=fields]').click()`);
  assert.equal(await h.evaluate('document.querySelector(".sd-panel").getAttribute("aria-label")'), '卡片管理');
  await h.evaluate(`document.querySelector('[data-action=field-down][data-field-id=title]').click()`);
  assert.equal(await h.evaluate('document.querySelector("[data-action=field-up][data-field-id=title]").disabled'), false);
  await h.evaluate(`document.querySelector('[data-action=field-up][data-field-id=title]').click()`);
  assert.equal(await h.evaluate('document.querySelector("[data-managed-field]").dataset.managedField'), 'title');
});

test('grid field management stays anchored, toggles eyes immediately and keeps unsubmitted cells', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send, shot } = await setup(t);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const trigger = '[data-action=fields]';
  const popover = '.smart-field-popover';
  const eye = '[data-field-visible=title]';
  const cell = '[data-cell-record=a][data-cell-field=title]';
  await evaluate(`(() => {
    const input = ${find(cell)};
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await click(trigger);
  const geometry = await evaluate(`(() => {
    const popover = ${find(popover)}, anchor = ${find(trigger)};
    if (!popover) return null;
    const bounds = popover.getBoundingClientRect(), button = anchor.getBoundingClientRect();
    return { opaque: getComputedStyle(popover).backgroundColor, dx: bounds.left - button.left,
      dy: bounds.top - button.bottom, shaded: !!document.querySelector('.sd-panel-shade'),
      footer: !!popover.querySelector('footer') };
  })()`);
  assert.ok(geometry, 'the field manager is an anchored popover');
  assert.equal(geometry.opaque, 'rgb(255, 255, 255)');
  assert.ok(Math.abs(geometry.dx) < 1 && geometry.dy >= 0 && geometry.dy <= 8);
  assert.equal(geometry.shaded || geometry.footer, false);
  await shot('smart-field-management-popover');
  assert.equal(await evaluate(`${find(eye)}.getAttribute('aria-pressed')`), 'true');
  await click(eye);
  assert.equal(await evaluate(`${find(cell)} === null`), true);
  assert.equal(await evaluate(`${find(eye)}.getAttribute('aria-pressed')`), 'false');
  assert.equal(await evaluate(`editor.getDocument().tables[0].records[0].values.title`), '第一条');
  await click(eye);
  assert.equal(await evaluate(`${find(cell)}.value`), '');
  assert.equal(await evaluate('persisted.length'), 0);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', windowsVirtualKeyCode: 27 });
  assert.equal(await evaluate(`${find(popover)} === null && document.activeElement === ${find(trigger)}`), true);
  await click(trigger);
  await click(trigger);
  assert.equal(await evaluate(`${find(popover)} === null`), true);
});

test('grid field row menu opens shared field editing and confirms deletion', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send, shot } = await setup(t);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const trigger = '[data-action=fields]', more = '[data-action=field-row-menu][data-field-id=amount]';
  const field = 'editor.getDocument().tables[0].fields.find(({ id }) => id === "amount")';
  await click(trigger);
  await click(more);
  assert.deepEqual(await evaluate('Array.from(document.querySelectorAll("[role=menuitem]"), row => row.textContent).slice(0, 2)'), ['编辑', '删除']);
  await shot('smart-field-management-row-menu');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', windowsVirtualKeyCode: 27 });
  assert.equal(await evaluate(`${find('.smart-field-popover')} !== null && document.activeElement === ${find(more)}`), true);
  await click(more);
  await click('[data-menu-choice=field-edit]');
  assert.equal(await evaluate(`${find('.smart-field-popover')} === null`), true);
  const form = find('[data-panel-form]');
  assert.equal(await evaluate(`${form}.elements.title.value`), '数量');
  await evaluate(`(() => { const form = ${form}; form.elements.title.value = '工程量'; form.requestSubmit(); })()`);
  assert.equal(await evaluate(`${field}.title`), '工程量');
  await click(trigger);
  await click(more);
  await click('[data-menu-choice=field-remove]');
  assert.equal(await evaluate(`${find('.sd-panel')}.getAttribute('aria-label')`), '删除字段');
  assert.equal(await evaluate(`${field}.title`), '工程量');
  await evaluate(`${form}.requestSubmit()`);
  assert.equal(await evaluate(`Boolean(${field})`), false);
  await click('[data-action=undo]');
  assert.equal(await evaluate(`${field}.title`), '工程量');
  assert.equal(await evaluate('persisted.length'), 0);
});

test('grid field management drags visible rows with mouse and touch while preserving view scope', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send, shot } = await setup(t);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const row = name => `[data-managed-field=${name}]`;
  const grip = name => `${row(name)} [data-field-drag]`;
  const panelOrder = () => evaluate(`Array.from(document.querySelectorAll('[data-managed-field]'), row => row.dataset.managedField)`);
  const gridOrder = () => evaluate(`Array.from(document.querySelectorAll('[data-smart-grid] thead th[data-field-id]'), header => header.dataset.fieldId)`);
  const point = (selector, ratio = .5) => evaluate(`(() => {
    const bounds = ${find(selector)}.getBoundingClientRect();
    return { x: Math.round(bounds.x + bounds.width / 2), y: Math.round(bounds.y + bounds.height * ${ratio}) };
  })()`);
  const press = async (key, windowsVirtualKeyCode) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, windowsVirtualKeyCode });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode });
  };
  const start = async (source, destination) => {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...source });
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, ...destination });
  };
  const end = destination => send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', buttons: 0, clickCount: 1, ...destination });
  await evaluate(`(async () => {
    sample.tables[0].views[0].options.hiddenFieldIds = ['start'];
    sample.tables[0].views[0].options.fieldOrder = ['status', 'title', 'amount', 'start', 'end'];
    await reopen();
  })()`);
  const original = ['status', 'title', 'amount', 'start', 'end'];
  const originalDocument = await evaluate('editor.getDocument()');
  await click('[data-action=fields]');
  assert.deepEqual(await panelOrder(), original);
  assert.equal(await evaluate(`!!${find(grip('start'))} && !${find(grip('title'))} && !!${find(`${row('title')} [data-primary-field]`)}`), true);
  const statusPoint = await point(row('status'), .25);
  await start(await point(grip('start')), statusPoint);
  assert.equal(await evaluate(`${find(row('status'))}.dataset.fieldDrop`), 'before');
  assert.deepEqual(await panelOrder(), original, 'drag hover leaves the draft order intact until release');
  await shot('smart-field-management-drag');
  await end(statusPoint);
  const firstOrder = ['start', 'status', 'title', 'amount', 'end'];
  assert.deepEqual(await panelOrder(), firstOrder);
  assert.deepEqual(await gridOrder(), ['status', 'title', 'amount', 'end']);
  assert.equal(await evaluate(`${find('[data-field-visible=start]')}.getAttribute('aria-pressed')`), 'false');
  assert.deepEqual(await evaluate('editor.getDocument().tables[0].views[0].options.fieldOrder'), firstOrder);
  assert.equal(await evaluate('persisted.length'), 0);
  assert.equal(await evaluate('editor.isDirty()'), true);

  await evaluate(`(() => {
    const search = ${find('[data-field-search]')};
    search.value = '日期'; search.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.equal(await evaluate(`${find(row('status'))}.hidden`), true);
  const lower = await point(row('end'), .75);
  await start(await point(grip('start')), lower);
  await end(lower);
  assert.deepEqual(await panelOrder(), ['end', 'status', 'title', 'amount', 'start'], 'search-hidden fields keep their slots');
  assert.deepEqual(await gridOrder(), ['end', 'status', 'title', 'amount']);
  await evaluate(`${find(grip('start'))}.focus()`);
  await press('ArrowUp', 38);
  assert.deepEqual(await panelOrder(), firstOrder);
  assert.equal(await evaluate(`document.activeElement === ${find(grip('start'))}`), true);

  const last = await point(row('end'), .75);
  await start(await point(grip('start')), last);
  await press('Escape', 27);
  await end(last);
  assert.deepEqual(await panelOrder(), firstOrder);
  assert.equal(await evaluate('document.querySelectorAll("[data-field-drop]").length'), 0);
  const outside = { x: 12, y: 12 };
  await start(await point(grip('start')), outside);
  await end(outside);
  assert.deepEqual(await panelOrder(), firstOrder);
  await press('Escape', 27);
  assert.deepEqual(await panelOrder(), []);
  for (let index = 0; index < 3; index++) await click('[data-action=undo]');
  assert.deepEqual(await evaluate('editor.getDocument()'), originalDocument);
  assert.equal(await evaluate('editor.isDirty()'), false);

  await click('[data-action=fields]');
  const destinationBeforeTitle = await point(row('title'), .25);
  await start(await point(grip('amount')), destinationBeforeTitle);
  await evaluate(`(() => { editor.setEditable(false); editor.setEditable(true); })()`);
  await end(destinationBeforeTitle);
  assert.deepEqual(await panelOrder(), [], 'permission changes dismiss the popover and cancel its pointer gesture');
  await click('[data-action=fields]');
  await start(await point(grip('amount')), destinationBeforeTitle);
  assert.equal(await evaluate(`${find(row('title'))}.dataset.fieldDrop`), 'before');
  await evaluate(`await editor.selectView('kanban')`);
  await end(destinationBeforeTitle);
  assert.deepEqual(await panelOrder(), [], 'leaving the view dismisses a clean field manager and its drag');
  assert.deepEqual(await evaluate('editor.getDocument()'), originalDocument);
  await evaluate(`await editor.selectView('grid')`);

  await click('[data-action=fields]');
  const beforeTitle = await point(row('title'), .25);
  await start(await point(grip('amount')), beforeTitle);
  await end(beforeTitle);
  const savedOrder = ['status', 'amount', 'title', 'start', 'end'];
  assert.deepEqual(await evaluate('editor.getDocument().tables[0].views[0].options.fieldOrder'), savedOrder);
  assert.deepEqual(await evaluate('editor.getDocument().tables[0].fields.map(field => field.id)'), ['title', 'status', 'amount', 'start', 'end']);
  assert.equal(await evaluate('editor.getDocument().tables[0].views[0].options.titleFieldId'), originalDocument.tables[0].views[0].options.titleFieldId);
  assert.equal(await evaluate('await editor.save()'), true);

  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 660, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await evaluate('await reopen(false)');
  await click('[data-action=fields]');
  assert.equal(await evaluate(`(() => {
    const popup = ${find('.smart-field-popover')}, bounds = popup.getBoundingClientRect();
    return bounds.left >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight
      && !popup.querySelector('[data-action=field-row-menu], [data-action=field-add]');
  })()`), true);
  const origin = await point(grip('amount'));
  const destination = await point(row('title'), .75);
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [origin] });
  await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [destination] });
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  assert.deepEqual(await panelOrder(), ['status', 'title', 'amount', 'start', 'end']);
  assert.deepEqual(await gridOrder(), ['status', 'title', 'amount', 'end']);
  assert.deepEqual(await evaluate('editor.getDocument().tables[0].views[0].options.fieldOrder'), savedOrder);
  assert.equal(await evaluate('editor.isDirty()'), false);
  await evaluate('editor.setEditable(true)');
  assert.deepEqual(await gridOrder(), ['status', 'amount', 'title', 'end'], 'granting edit access restores the document order');

  await evaluate(`(async () => {
    sample.tables[0].fields.push(...Array.from({ length: 20 }, (_, index) => ({ id: 'extra' + index, title: '字段 ' + index, type: 'text' })));
    await reopen();
  })()`);
  await click('[data-action=fields]');
  const nearBottom = await point('.sd-field-list', .97);
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [await point(grip('amount'))] });
  await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [nearBottom] });
  await evaluate('await new Promise(resolve => setTimeout(resolve, 200))');
  assert.ok(await evaluate(`${find('.sd-field-list')}.scrollTop > 0`), 'dragging near the bottom of the narrow list scrolls to lower fields');
  await send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  assert.deepEqual((await panelOrder()).slice(0, 5), savedOrder);
  assert.equal(await evaluate('document.querySelectorAll("[data-field-drop]").length'), 0);
});

test('field groups create from selected headers, hide and restore together, then save and dissolve with undo', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, shot } = await setup(t);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const fieldHeader = id => `[data-smart-grid] th[data-field-id=${id}]`;
  const more = '[data-action=fields]';
  const groups = 'editor.getDocument().tables[0].views[0].options.fieldGroups';
  const groupMenu = '[data-action=field-group-menu]';
  const form = find('[data-panel-form]');
  await click('[data-action=field-menu][data-field-id=title]');
  assert.equal(await evaluate(`${find('[data-menu-choice=field-group-create]')} === null`), true);
  await evaluate(`(() => {
    ${find(fieldHeader('status'))}.dispatchEvent(new MouseEvent('click', { bubbles:true, ctrlKey:true }));
    ${find(fieldHeader('amount'))}.dispatchEvent(new MouseEvent('click', { bubbles:true, shiftKey:true }));
    ${find(fieldHeader('amount'))}.dispatchEvent(new MouseEvent('contextmenu', { bubbles:true, button:2 }));
  })()`);
  assert.equal(await evaluate(`!!${find('[data-menu-choice=field-group-create]')}`), true, 'the column menu exposes field grouping');
  await click('[data-menu-choice=field-group-create]');
  await shot('smart-field-group-create');
  await evaluate(`(() => { const form = ${form}; form.elements.title.value = '进度信息'; form.requestSubmit(); })()`);
  assert.deepEqual(await evaluate(`${groups}.map(({title,fieldIds}) => [title,fieldIds])`), [['进度信息', ['status','amount']]]);
  assert.equal(await evaluate(`${find('[data-grid-field-group]')}.colSpan`), 2);
  await shot('smart-field-group-grid');
  await click(`${fieldHeader('start')} [data-action=field-menu]`);
  await click('[data-menu-choice=field-group-join]');
  await evaluate(`${form}.requestSubmit()`);
  assert.deepEqual(await evaluate(`${groups}[0].fieldIds`), ['status','amount','start']);
  assert.equal(await evaluate('persisted.length'), 0);
  await click('[data-grid-field-group] [data-action=field-group-toggle]');
  assert.equal(await evaluate(`${groups}[0].collapsed`), true);
  assert.equal(await evaluate(`${find(fieldHeader('start'))} === null`), true);
  await click('[data-grid-field-group] [data-action=field-group-toggle]');
  await click(`[data-smart-grid] ${groupMenu}`);
  await click('[data-menu-choice=field-group-rename]');
  await shot('smart-field-group-rename');
  await evaluate(`(() => { const form = ${form}; form.elements.title.value = '任务进度'; form.requestSubmit(); })()`);
  assert.match(await evaluate(`${find('[data-grid-field-group]')}.textContent`), /任务进度/);
  await click(`[data-smart-grid] ${groupMenu}`);
  await click('[data-menu-choice=field-group-visible]');
  assert.equal(await evaluate(`${find('[data-grid-field-group]')} === null`), true);
  await click(more);
  assert.equal(await evaluate(`${find('.smart-field-popover [data-action=field-group-visible]')}.getAttribute('aria-pressed')`), 'false');
  await click('.smart-field-popover [data-action=field-group-visible]');
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('[data-managed-field][data-field-group-id]'), row => row.dataset.managedField)`), ['status','amount','start']);
  await shot('smart-field-group-manager');
  assert.equal(await evaluate('await editor.save()'), true);
  await evaluate('await reopen()');
  await click(`[data-smart-grid] ${groupMenu}`);
  await click('[data-menu-choice=field-group-dissolve]');
  assert.equal(await evaluate(`${find('[data-grid-field-group]')} === null`), true);
  assert.equal(await evaluate('editor.getDocument().tables[0].records[0].values.amount'), 2);
  await click('[data-action=undo]');
  assert.match(await evaluate(`${find('[data-grid-field-group]')}.textContent`), /任务进度/);
});

test('field manager drags a whole group and moves a member into and out of it', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send, shot } = await setup(t);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  await click('[data-action=fields]');
  await click('[data-managed-field=status] [data-action=field-row-menu]');
  await click('[data-menu-choice=field-group-create]');
  await evaluate(`(() => { const form = ${find('[data-panel-form]')}; form.elements.title.value = '测试组'; form.requestSubmit(); })()`);
  await click('[data-action=fields]');
  const group = '[data-managed-field-group]';
  const row = id => `[data-managed-field=${id}]`;
  const order = 'editor.getDocument().tables[0].views[0].options.fieldOrder';
  const members = 'editor.getDocument().tables[0].views[0].options.fieldGroups[0].fieldIds';
  const point = (selector, ratio = .5) => evaluate(`(() => {
    const bounds = ${find(selector)}.getBoundingClientRect();
    return { x: Math.round(bounds.x + bounds.width / 2), y: Math.round(bounds.y + bounds.height * ${ratio}) };
  })()`);
  const drag = async (source, destination, ratio = .5, capture) => {
    const start = await point(`${source} [data-field-drag]`), end = await point(destination, ratio);
    await send('Input.dispatchMouseEvent', { type:'mousePressed', ...start, button:'left', buttons:1, clickCount:1 });
    await send('Input.dispatchMouseEvent', { type:'mouseMoved', ...end, button:'left', buttons:1 });
    if (capture) await shot(capture);
    await send('Input.dispatchMouseEvent', { type:'mouseReleased', ...end, button:'left', buttons:0, clickCount:1 });
  };
  await drag(row('amount'), group, .5, 'smart-field-group-drop');
  assert.deepEqual(await evaluate(members), ['status','amount']);
  await drag(row('amount'), row('status'), .15);
  assert.deepEqual(await evaluate(members), ['amount','status']);
  await drag(group, row('end'), .85);
  assert.deepEqual(await evaluate(order), ['title','start','end','amount','status']);
  await drag(row('status'), row('start'), .25);
  assert.deepEqual(await evaluate(order), ['title','status','start','end','amount']);
  assert.deepEqual(await evaluate(members), ['amount']);
  assert.equal(await evaluate('persisted.length'), 0);
});

test('field title colors open a shared palette, preserve legacy colors and apply locally on one click', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send, shot } = await setup(t);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const trigger = '.smart-field-popover [data-action=field-header-color][data-field-id=status]';
  const palette = '.sd-header-color-popover';
  const swatch = color => `${palette} [data-header-color="${color}"]`;
  const color = 'editor.getDocument().tables[0].views[0].options.headerColors?.status ?? null';
  await evaluate(`(async () => { sample.tables[0].views[0].options.headerColors = { status: '#1a7a9e' }; await reopen(); })()`);
  await click('[data-action=fields]');
  assert.ok(await evaluate(`!!${find(trigger)}`), 'field manager provides the circular color control');
  await click(trigger);
  assert.equal(await evaluate(`${find(swatch('#1a7a9e'))}.getAttribute('aria-pressed')`), 'true');
  assert.equal(await evaluate(`${find(palette)}.querySelectorAll('.sd-header-color-options [data-header-color]').length`), 40);
  assert.equal(await evaluate(`(() => {
    const popup = ${find(palette)}, anchor = ${find(trigger)}, a = anchor.getBoundingClientRect(), p = popup.getBoundingClientRect();
    return Math.abs(p.left - a.left) <= 2 && p.top >= a.bottom && p.top <= a.bottom + 8
      && !document.querySelector('.sd-panel-shade');
  })()`), true);
  await shot('smart-title-color-manager');
  const key = async (key, windowsVirtualKeyCode) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, windowsVirtualKeyCode });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode });
  };
  await key('Escape', 27);
  assert.equal(await evaluate(`${find(palette)} === null && document.activeElement === ${find(trigger)}`), true);
  await click(trigger);
  await key('Home', 36);
  await key('ArrowDown', 40);
  assert.equal(await evaluate(`document.activeElement.dataset.headerColor`), '#e3e6ec');
  const point = await evaluate(`(() => { const r = ${find(swatch('#f3b552'))}.getBoundingClientRect(); return { x:r.x+r.width/2, y:r.y+r.height/2 }; })()`);
  await send('Input.dispatchMouseEvent', { type:'mousePressed', ...point, button:'left', buttons:1, clickCount:1 });
  await send('Input.dispatchMouseEvent', { type:'mouseReleased', ...point, button:'left', buttons:0, clickCount:1 });
  assert.equal(await evaluate(color), '#f3b552');
  assert.equal(await evaluate(`${find(palette)} === null && document.activeElement === ${find(trigger)}`), true);
  assert.equal(await evaluate('persisted.length'), 0);
  await click('[data-action=undo]');
  assert.equal(await evaluate(color), '#1a7a9e');
  const titleCell = find('[data-cell-record=a][data-cell-field=title]');
  const setTitle = value => evaluate(`(() => {
    const input = ${titleCell}; input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event('input', { bubbles:true }));
  })()`);
  await setTitle('');
  await click(trigger);
  await click(swatch(''));
  assert.equal(await evaluate(color), null);
  assert.equal(await evaluate(`${titleCell}.value`), '');
  await setTitle('第一条');

  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 1, mobile: false });
  await click(trigger);
  assert.equal(await evaluate(`(() => { const r = ${find(palette)}.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; })()`), true);
  await shot('smart-title-color-narrow');
  await click(swatch('#d85f3b'));
  assert.equal(await evaluate('await editor.save()'), true);
  await evaluate('await reopen(false)');
  await click('[data-action=fields]');
  assert.equal(await evaluate(`${find(trigger)} === null`), true);
  assert.equal(await evaluate(color), '#d85f3b');
});

test('a group title color stays separate from its member colors and another view', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, shot } = await setup(t);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  await evaluate(`(async () => {
    const [grid] = sample.tables[0].views;
    grid.options.fieldGroups = [{ id: 'progress', title: '任务进度', fieldIds: ['status','amount'] }];
    grid.options.headerColors = { status: '#1a7a9e' };
    sample.tables[0].views.push({ id:'other_grid', title:'另一视图', type:'grid', options: {} });
    await reopen();
  })()`);
  const group = 'editor.getDocument().tables[0].views[0].options.fieldGroups[0]';
  const trigger = '.smart-field-popover [data-action=field-header-color][data-field-group-id=progress]';
  await click('[data-action=fields]');
  assert.ok(await evaluate(`!!${find(trigger)}`), 'group heading has an independent palette trigger');
  await click(trigger);
  await click('.sd-header-color-popover [data-header-color="#8e6af6"]');
  assert.equal(await evaluate(`${group}.headerColor`), '#8e6af6');
  assert.equal(await evaluate('editor.getDocument().tables[0].views[0].options.headerColors.status'), '#1a7a9e');
  await shot('smart-title-color-group');
  await evaluate(`await editor.selectView('other_grid')`);
  assert.equal(await evaluate(`${find('.smart-field-popover')} === null && ${find('[data-header-colored]')} === null`), true);
  await evaluate(`await editor.selectView('grid')`);
  await click('[data-action=fields]');
  await click(trigger);
  await click('.sd-header-color-popover [data-header-color=""]');
  assert.equal(await evaluate(`${group}.headerColor ?? null`), null);
  await click('[data-action=undo]');
  assert.equal(await evaluate(`${group}.headerColor`), '#8e6af6');
});

test('record confirmation, subrecord insertion, undo, form submission and table/view menus edit real data', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`document.querySelector('[data-action=record-menu][data-record-id=a]').click()`);
  await h.evaluate(`document.querySelector('[data-action=record-sub]').click()`);
  assert.equal(await h.evaluate('editor.getDocument().tables[0].records[1].parentId'), 'a');
  await h.evaluate(`document.querySelector('[data-action=detail-close]').click()`);
  await h.evaluate(`document.querySelector('[data-action=record-menu][data-record-id=a]').click()`);
  await h.evaluate(`document.querySelector('[data-action=record-remove]').click()`);
  assert.equal(await h.evaluate('editor.getDocument().tables[0].records.length'), 3);
  await h.evaluate(`document.querySelector('[data-panel-form]').requestSubmit()`);
  assert.equal(await h.evaluate('editor.getDocument().tables[0].records.length'), 2);
  assert.equal(await h.evaluate('editor.getDocument().tables[0].records[0].parentId||null'), null);
  await h.evaluate(`document.querySelector('[data-action=undo]').click()`);
  assert.equal(await h.evaluate('editor.getDocument().tables[0].records.length'), 3);
  await h.evaluate(`document.querySelector('[data-select-view=form]').click()`);
  await h.evaluate(`(()=>{const i=document.querySelector('[data-form-field=title]');i.value='表单创建记录';i.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('[data-record-form]').requestSubmit();})()`);
  assert.equal(await h.evaluate('editor.getDocument().tables[0].records.at(-1).values.title'), '表单创建记录');
  await h.evaluate(`document.querySelector('[data-action=table-add]').click()`);
  await h.evaluate(`(()=>{const f=document.querySelector('[data-panel-form]');f.elements.title.value='第二张表';f.requestSubmit();})()`);
  assert.equal(await h.evaluate('editor.getDocument().tables.length'), 2);
  await h.evaluate(`document.querySelector('.sd-nav-table:last-of-type [data-action=view-add]').click()`);
  await h.evaluate(`(()=>{const f=document.querySelector('[data-panel-form]');f.elements.type.value='gallery';f.requestSubmit();})()`);
  assert.equal(await h.evaluate('editor.getDocument().tables[1].views.at(-1).type'), 'gallery');
});

test('membership filters accept comma-separated choices and keep typed condition arrays', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`document.querySelector('[data-action=filters]').click()`);
  await h.evaluate(`document.querySelector('[data-add-rule]').click()`);
  await h.evaluate(`(()=>{const f=document.querySelector('[data-panel-form]');f.querySelector('[name=fieldId]').value='status';f.querySelector('[name=operator]').value='in';f.querySelector('[name=value]').value='待办,完成';f.requestSubmit();})()`);
  assert.equal(await h.evaluate('document.querySelectorAll("[data-record-row]").length'), 2);
  assert.deepEqual(await h.evaluate('editor.getDocument().tables[0].views[0].options.filters[0].value'), ['待办','完成']);
});

test('reader and filtered editor details show the same formula and actual metadata as projected cells', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(()=>{sample.tables[0].fields.push({id:'twice',title:'计算字段',type:'formula',formula:'[amount]*2'},{id:'author',title:'记录作者',type:'createdBy'});sample.tables[0].records[0].createdBy='初始作者';})()`);
  await h.evaluate('await reopen(true)');
  await h.evaluate('showReader()');
  await h.evaluate(`document.querySelector('#reader [data-action=record-detail][data-record-id=a]').click()`);
  assert.match(await h.evaluate('document.querySelector("#reader [data-reader-detail]").textContent'), /计算字段\s*4/);
  assert.match(await h.evaluate('document.querySelector("#reader [data-reader-detail]").textContent'), /记录作者\s*初始作者/);
  await h.evaluate(`document.querySelector('.sd-editor [data-action=filters]').click()`);
  await h.evaluate(`document.querySelector('[data-add-rule]').click()`);
  await h.evaluate(`(()=>{const f=document.querySelector('[data-panel-form]');f.querySelector('[name=fieldId]').value='amount';f.querySelector('[name=value]').value='2';f.requestSubmit();})()`);
  await h.evaluate(`document.querySelector('.sd-editor [data-action=record-menu][data-record-id=a]').click()`);
  await h.evaluate(`document.querySelector('.sd-panel [data-action=record-detail]').click()`);
  await h.shot('smart-record-detail');
  await h.evaluate(`(()=>{const i=document.querySelector('.sd-record-detail [data-cell-field=amount]');i.value='3';i.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('[data-action=detail-apply]').click();})()`);
  assert.equal(await h.evaluate(`[...document.querySelectorAll('.sd-detail-fields>label')].find(label=>label.textContent.startsWith('计算字段')).querySelector('output').textContent`), '6');
});

test('text fields keep imported line breaks editable alongside ordinary single-line values', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  const original = '\n第一行\n第二行';
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({id:'summary',title:'简介',type:'text'});
    table.records[0].values.summary = ${JSON.stringify(original)};
    table.records[1].values.summary = '单行';
    await reopen();
  })()`);
  const field = row => `document.querySelector('[data-record-row=${row}] [data-cell-field=summary]')`;
  assert.deepEqual(await evaluate(`[${field('a')}.localName, ${field('a')}.value]`), ['textarea', original]);
  assert.deepEqual(await evaluate(`[${field('b')}.localName, ${field('b')}.value]`), ['input', '单行']);
  await evaluate(`(() => {
    const entry = ${field('a')};
    entry.value += '\\n第三行';
    entry.dispatchEvent(new Event('input', {bubbles:true}));
  })()`);
  assert.equal(await evaluate('editor.save()'), true);
  const saved = await evaluate('persisted.at(-1).tables[0]');
  assert.equal(saved.fields.find(item => item.id === 'summary').type, 'text');
  assert.deepEqual(saved.records.map(row => row.values.summary), [original + '\n第三行', '单行']);
});

test('multiline text keeps native paste and unapplied grouping changes survive collapse controls', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`sample.tables[0].fields.push({id:'notes',title:'长文本',type:'longText'})`);
  await h.evaluate('await reopen(true)');
  assert.equal(await h.evaluate(`(()=>{const input=document.querySelector('[data-cell-record=a][data-cell-field=notes]'),event=new Event('paste',{bubbles:true,cancelable:true});Object.defineProperty(event,'clipboardData',{value:{getData:()=> '第一段'+String.fromCharCode(10)+'第二段'}});input.dispatchEvent(event);return event.defaultPrevented;})()`), false);
  await h.evaluate(`document.querySelector('[data-action=groups]').click()`);
  await h.evaluate(`document.querySelector('[data-add-rule]').click()`);
  await h.evaluate(`document.querySelector('[data-action=collapse-all]').click()`);
  assert.equal(await h.evaluate('document.querySelectorAll("[data-panel-form] [data-rule]").length'), 1);
  assert.equal(await h.evaluate('editor.isDirty()'), true);
});

test('invalid checkbox TSV paste keeps both true records and preserves the complete original input', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(()=>{sample.tables[0].fields.push({id:'confirmed',title:'已确认',type:'checkbox'});for(const record of sample.tables[0].records)record.values.confirmed=true;})()`);
  await h.evaluate('await reopen(true)');
  await h.evaluate(`(()=>{const input=document.querySelector('[data-cell-record=a][data-cell-field=confirmed]'),event=new Event('paste',{bubbles:true,cancelable:true});Object.defineProperty(event,'clipboardData',{value:{getData:()=>['bad','bad'].join(String.fromCharCode(10))}});input.dispatchEvent(event);})()`);
  assert.deepEqual(await h.evaluate('editor.getDocument().tables[0].records.map(record=>record.values.confirmed)'), [true, true]);
  assert.equal(await h.evaluate('document.querySelector(".sd-panel textarea")?.value'), 'bad\nbad');
  assert.match(await h.evaluate('document.querySelector(".sd-panel").textContent'), /勾选/);
  assert.equal(await h.evaluate('persisted.length'), 0);
});

function pasteSmartGridText(evaluate, selector, text) {
  return evaluate(`(() => {
    const target = document.querySelector(${JSON.stringify(selector)});
    target.focus();
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', ${JSON.stringify(text)});
    const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  })()`);
}

test('grid paste rejects a target hidden while pending edits are applied', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.views[0].options.filters = [{ fieldId:'amount', operator:'lt', value:50 }];
    await reopen();
    const amount = document.querySelector('[data-cell-record=a][data-cell-field=amount]');
    amount.value = '98';
    amount.dispatchEvent(new Event('input', { bubbles:true }));
  })()`);
  assert.equal(await pasteSmartGridText(evaluate, '[data-cell-record=a][data-cell-field=title]', '新标题\n另一条'), true);
  assert.match(await evaluate(`document.querySelector('[aria-label="粘贴未提交"]').textContent`), /粘贴位置已改变/u);
  assert.deepEqual(await evaluate(`editor.getDocument().tables[0].records.map(({ values }) => [values.amount, values.title])`),
    [[98,'第一条'],[5,'第二条']]);
});

test('revoked field editing disables write actions and rechecks permission before replacing its pending panel', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`document.querySelector('[data-action=field-edit][data-field-id=title]').click()`);
  await h.evaluate(`(()=>{const input=document.querySelector('[data-panel-form] [name=title]');input.value='UNSUBMITTED';input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  assert.equal(await h.evaluate('editor.isDirty()'), true);
  await h.evaluate('editor.setEditable(false)');
  const wasDisabled = await h.evaluate('document.querySelector("[data-action=field-remove]").disabled');
  // A stale delegated event must still recheck permission if a control gets enabled.
  await h.evaluate(`(()=>{const button=document.querySelector('[data-action=field-remove]');button.disabled=false;button.click();})()`);
  assert.equal(await h.evaluate('document.querySelector("[data-panel-form] [name=title]")?.value'), 'UNSUBMITTED');
  assert.equal(wasDisabled, true);
  assert.equal(await h.evaluate('editor.isDirty()'), true);
  assert.equal(await h.evaluate('editor.getDocument().tables[0].fields.length'), 5);
  assert.equal(await h.evaluate('document.querySelector(".sd-panel [data-action=export-json]").disabled'), false);
  assert.match(await h.evaluate('document.querySelector("[data-panel-error]").textContent'), /只读/);
});

test('confirming nonnumeric grid text restores the original number without losing other edits', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  const stage = (field, value) => evaluate(`(() => {
    const control = document.querySelector('[data-cell-record=a][data-cell-field=${field}]');
    control.value = ${JSON.stringify(value)};
    control.dispatchEvent(new Event('input', {bubbles:true}));
  })()`);
  const amount = `document.querySelector('[data-cell-record=a][data-cell-field=amount]')`;
  await stage('title', '其他草稿保留');
  await stage('amount', '不是数值');
  await evaluate(`${amount}.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',bubbles:true,cancelable:true}))`);
  assert.equal(await evaluate(`${amount}.value`), '2');
  assert.match(await evaluate(`document.body.textContent`), /本次输入已忽略/u);
  await stage('amount', '无效数字');
  await evaluate(`${amount}.dispatchEvent(new Event('change', {bubbles:true}))`);
  assert.equal(await evaluate(`${amount}.value`), '2');
  assert.equal(await evaluate('await editor.save()'), true);
  assert.deepEqual(await evaluate(`(() => {const {values} = persisted.at(-1).tables[0].records[0];return [values.title, values.amount];})()`), ['其他草稿保留', 2]);
});

test('invalid numeric TSV rejects malformed separators without changing either record and preserves input', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(()=>{const input=document.querySelector('[data-cell-record=a][data-cell-field=amount]'),event=new Event('paste',{bubbles:true,cancelable:true});Object.defineProperty(event,'clipboardData',{value:{getData:()=>['1,,2','12,34'].join(String.fromCharCode(10))}});input.dispatchEvent(event);})()`);
  assert.deepEqual(await h.evaluate('editor.getDocument().tables[0].records.map(record=>record.values.amount)'), [2, 5]);
  assert.equal(await h.evaluate('document.querySelector(".sd-panel textarea")?.value'), '1,,2\n12,34');
  assert.match(await h.evaluate('document.querySelector(".sd-panel").textContent'), /数字/);
  assert.equal(await h.evaluate('persisted.length'), 0);
});


test('field settings search the supported types, preserve a pending draft, and apply or cancel text validation', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const run = fn => h.evaluate('(' + fn.toString() + ')()');
  await run(() => document.querySelector('[data-action=field-edit][data-field-id=title]').click());
  assert.equal(await run(() => !!document.querySelector('[data-field-type-toggle]')), true, 'field type picker is available');
  await run(() => {
    const form = document.querySelector('[data-panel-form]');
    form.querySelector('[data-field-type-toggle]').click();
    const search = form.querySelector('[data-type-search]');
    search.value = '文本';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  assert.deepEqual(await run(() => [...document.querySelectorAll('[data-choose-type]')].filter(button => button.offsetWidth > 0).map(button => button.dataset.chooseType)), ['text', 'richText']);
  assert.equal(await run(() => {
    const picker = document.querySelector('[data-type-picker]');
    const panel = picker.closest('.sd-panel').getBoundingClientRect(), menu = picker.getBoundingClientRect();
    const columns = getComputedStyle(picker.querySelector('[data-type-group]:not([hidden]) > div')).gridTemplateColumns.split(' ');
    return columns.length === 2 && (menu.left >= panel.right || menu.right <= panel.left);
  }), true, 'field type selection opens a two-column side pane on a wide viewport');
  assert.equal(await run(() => editor.isDirty()), false);
  await run(() => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
  assert.equal(await run(() => document.querySelector('[data-type-picker]').hidden && document.activeElement.hasAttribute('data-field-type-toggle')), true);
  assert.deepEqual(await run(() => {
    const form = document.querySelector('[data-panel-form]');
    const unavailable = form.querySelector('[data-default-unavailable]');
    form.elements.defaultValue.value = '待用默认值';
    form.elements.unique.click();
    const locked = [form.elements.defaultValue.disabled, unavailable.hidden];
    form.elements.unique.click();
    form.elements.defaultValue.value = '';
    form.querySelector('[data-field-center-toggle]').click();
    return locked;
  }), [true, false]);
  await run(() => {
    const form = document.querySelector('[data-panel-form]');
    const search = form.querySelector('[data-field-center-search]');
    search.value = '长文本';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    form.querySelector('[data-field-center-type=longText]:not([hidden])').click();
    form.elements.limitEnabled.click();
    form.elements.maxLength.value = '2';
    form.elements.unique.click();
    form.requestSubmit();
  });
  assert.match(await run(() => document.querySelector('[data-panel-error]').textContent), /2 个字/);
  assert.equal(await run(() => editor.getDocument().tables[0].fields[0].type), 'text');
  assert.equal(await run(() => editor.isDirty()), true);
  await run(() => {
    const form = document.querySelector('[data-panel-form]');
    form.elements.maxLength.value = '4';
    form.elements.defaultValue.value = '默认值';
    form.requestSubmit();
  });
  const saved = await run(() => editor.getDocument().tables[0].fields[0]);
  assert.deepEqual([saved.id, saved.type, saved.maxLength, saved.unique, saved.defaultValue], ['title', 'longText', 4, true, '默认值']);
  await run(() => document.querySelector('[data-action=field-edit][data-field-id=title]').click());
  await run(() => {
    const form = document.querySelector('[data-panel-form]');
    form.elements.limitEnabled.click();
    form.querySelector('[data-action=panel-cancel]').click();
  });
  assert.equal(await run(() => editor.getDocument().tables[0].fields[0].maxLength), 4);
  await run(() => document.querySelector('[data-action=field-edit][data-field-id=title]').click());
  await run(() => {
    const form = document.querySelector('[data-panel-form]');
    form.elements.limitEnabled.click();
    form.requestSubmit();
  });
  assert.equal(await run(() => 'maxLength' in editor.getDocument().tables[0].fields[0]), false);
});

test('department settings, manual selections and automatic directory snapshots survive offline reading', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const run = fn => h.evaluate('(' + fn.toString() + ')()');
  await h.evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({id:'person',title:'成员',type:'contact',multipleContacts:false},
      {id:'team',title:'多人',type:'contact'}, {id:'dept',title:'部门',type:'department',defaultValue:[{id:'archived',name:'原默认部门'}]});
    window.contactId = 'wps:' + 'a'.repeat(64);
    table.records[0].values.person = [{id:contactId,name:'成员甲'}];
    window.directoryRequests = [];
    await reopen(true, {listDepartments: async ({contactId}) => {
      directoryRequests.push(contactId ?? null);
      if (contactId === 'wps:'+'b'.repeat(64)) {
        await new Promise(resolve => window.releaseDepartment=resolve);
        return {departments:[{id:'stale',name:'过期部门'}]};
      }
      if (contactId === 'wps:'+'c'.repeat(64)) return {departments:[{id:'support',name:'支持',path:'公司 / 支持'}]};
      return {departments:contactId
        ? [{id:'ops',name:'运营',path:'公司 / 运营'}]
        : [{id:'dev',name:'研发',path:'公司 / 研发'},{id:'ops',name:'运营',path:'公司 / 运营'}]};
    }});
    window.q = (selector, root = document) => root.querySelector(selector);
    window.panel = () => q('[data-panel-form]');
    window.dept = (scope = '[data-record-row=a]') => q(scope + ' [data-department-control]');
    window.enter = (input, value) => { input.value = value; input.dispatchEvent(new Event('input',{bubbles:true})); };
    q('thead [data-action=field-edit][data-field-id=dept]').click();
  })()`);
  const waitFor = async code => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await h.evaluate(`Boolean(${code})`)) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail(`Timed out waiting for ${code}`);
  };
  assert.deepEqual(await run(() => {
    const { departmentMultiple, departmentFullPath, departmentAutomatic } = panel().elements;
    return [departmentMultiple.checked, departmentFullPath.checked, departmentAutomatic.checked];
  }), [false, false, false]);
  await run(() => { panel().elements.departmentFullPath.click(); panel().requestSubmit(); });
  await waitFor('!panel()');
  assert.deepEqual(await run(() => editor.getDocument().tables[0].fields.find(field => field.id === 'dept').defaultValue), [{id:'archived',name:'原默认部门'}]);
  await run(() => q('[data-department-open]',dept()).click());
  await waitFor('q("[data-department-option=dev]")');
  await run(() => q('[data-department-option=dev]').click());
  assert.equal(await run(() => editor.save()), true);
  assert.deepEqual(await run(() => sample.tables[0].records[0].values.dept), [{id:'dev',name:'研发',path:'公司 / 研发'}]);
  await run(() => q('thead [data-action=field-edit][data-field-id=dept]').click());
  await waitFor('panel()');
  await run(() => {
    panel().elements.departmentAutomatic.click();
    enter(panel().elements.departmentSourceFieldId,'team');
  });
  assert.match(await run(() => q('[data-department-source-status]').textContent), /允许选择多个联系人/);
  assert.equal(await run(() => q('footer button[type=submit]',panel()).disabled), true);
  await run(() => { enter(panel().elements.departmentSourceFieldId,'person'); panel().requestSubmit(); });
  await waitFor('!panel()');
  await run(() => dept().scrollIntoView({block:'nearest',inline:'nearest'}));
  await waitFor('dept().textContent.includes("公司 / 运营")');
  assert.equal(await run(() => editor.save()), true);
  assert.deepEqual(await run(() => sample.tables[0].records[0].values.dept), [{id:'ops',name:'运营',path:'公司 / 运营'}]);
  assert.ok(await run(() => directoryRequests.includes(contactId)));
  await run(() => q('[data-record-row=a] [data-action=record-menu]').click());
  await run(() => q('[data-action=record-detail]').click());
  await waitFor('dept(".sd-record-detail")?.textContent.includes("公司 / 运营")');
  await run(() => q('[data-action=detail-close]').click());
  await run(() => q('#app [data-select-view=form]').click());
  await waitFor('q("[data-record-form]")');
  await run(() => {
    enter(q('[data-form-field=title]'),'新记录');
    enter(q('[data-form-field=person]'), JSON.stringify([{id:contactId,name:'成员甲'}]));
    q('[data-record-form]').requestSubmit();
  });
  await waitFor('editor.getDocument().tables[0].records.length === 3');
  assert.deepEqual(await run(() => editor.getDocument().tables[0].records.at(-1).values.dept), [{id:'ops',name:'运营',path:'公司 / 运营'}]);
  await run(() => q('#app [data-select-view=grid]').click());
  await waitFor('dept()');
  await run(() => enter(q('[data-record-row=a] [data-cell-field=person]'), JSON.stringify([{id:'wps:'+'b'.repeat(64),name:'成员乙'}])));
  await waitFor('window.releaseDepartment');
  await run(() => enter(q('[data-record-row=a] [data-cell-field=person]'), JSON.stringify([{id:'wps:'+'c'.repeat(64),name:'成员丙'}])));
  await waitFor('dept().textContent.includes("公司 / 支持")');
  await run(() => releaseDepartment());
  assert.equal(await run(() => editor.save()), true);
  assert.deepEqual(await run(() => sample.tables[0].records[0].values.dept), [{id:'support',name:'支持',path:'公司 / 支持'}]);
  await run(() => showReader());
  assert.match(await run(() => q('#reader [data-record-row=a]').textContent), /公司 \/ 支持/);
  await run(() => reopen(true));
  assert.match(await run(() => dept().textContent), /公司 \/ 支持/);
  assert.match(await run(() => dept().textContent), /目录未连接/);
});

test('attendance watermark shows a clock and weekday in previews and only newly stamped pictures', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const clock = root => `${root} [data-attachment-watermark-clock]`;
  const panelClock = find(clock('[data-watermark-preview]'));
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({id:'clock_photo', title:'考勤照片', type:'attachment', attachmentSettings:{display:'thumbnail',cameraOnly:false,
      watermark:{preset:'attendance',title:'考勤打卡',fields:[{type:'time'},{type:'uploader'}],background:'#000000',opacity:50}}});
    table.records[1].values.clock_photo = [{ url:'/api/projects/test/assets/a_'+ '8'.repeat(32), name:'旧照片.png', mime:'image/png',
      watermark:{title:'考勤打卡',rows:[{label:'上传时间',value:'2026-11-23 10:47:00'}],background:'#000000',opacity:50} }];
    await reopen(true, { actor:'测试成员', uploadAttachment:async (file, check) => {
      check(); return {url:'/api/projects/test/assets/a_'+ '9'.repeat(32),name:file.name,mime:file.type,size:file.size};
    } });
  })()`);
  await click('[data-action=field-edit][data-field-id=clock_photo]');
  assert.deepEqual(await evaluate(`(() => {
    const row = ${panelClock};
    const hour = row?.querySelector('strong'), date = row?.querySelector('span');
    return [hour?.textContent, date?.textContent, Boolean(hour && parseFloat(getComputedStyle(hour).fontSize) > parseFloat(getComputedStyle(date).fontSize))];
  })()`), ['10:47', '2026/11/23 星期一', true]);
  await click('[data-action=panel-cancel]');
  await click('[data-record-row=a] [data-attachment-open]');
  await evaluate(`(() => {
    const files = new DataTransfer();
    files.items.add(new File(['fixture bytes'], '新照片.png', {type:'image/png'}));
    const input = ${find('[data-attachment-files]')};
    input.files = files.files;
    input.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  for (let attempt = 0; attempt < 70 && !await evaluate(`Boolean(${find('[data-attachment-preview]')})`); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  await click('[data-attachment-preview]');
  const imageClock = find(clock('[data-attachment-image-viewer]'));
  assert.match(await evaluate(`${imageClock}?.querySelector('strong').textContent`), /^\d\d:\d\d$/u);
  assert.match(await evaluate(`${imageClock}?.querySelector('span').textContent`), /^\d{4}\/\d\d\/\d\d 星期/u);
  await click('[data-attachment-close]');
  assert.equal(await evaluate('await editor.save()'), true);
  assert.match(await evaluate('sample.tables[0].records[0].values.clock_photo[0].watermark.rows[0].value'), /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/u);
  await evaluate('await reopen()');
  await click('[data-record-row=b] [data-attachment-open]');
  await click('[data-attachment-preview]');
  assert.equal(await evaluate(`Boolean(${imageClock})`), false);
  assert.match(await evaluate(`${find('[data-attachment-image-viewer] [data-attachment-watermark]')}.textContent`), /2026-11-23 10:47:00/u);
});

test('attachment watermark freezes upload context and follows grid, detail, form, batch and reader images', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const run = fn => h.evaluate('(' + fn.toString() + ')()');
  await h.evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({id:'photo',title:'照片',type:'attachment',attachmentSettings:{
      display:'thumbnail',cameraOnly:false,watermark:{preset:'inspection',title:'<b>现场</b>',
        fields:[{type:'time'},{type:'field',fieldId:'title'},{type:'uploader'}],background:'#234567',opacity:75,fontSize:'large'}}});
    table.fields[0].defaultValue = '批量默认地点';
    table.records[1].values.photo = [{url:'/api/projects/test/assets/a_99999999999999999999999999999999',name:'old.png',mime:'image/png'}];
    table.views.find(view=>view.id==='gallery').options.coverFieldId = 'photo';
    window.uploads = [];
    window.q = (selector, root = document) => root.querySelector(selector);
    window.enter = (input, value) => { input.value = value; input.dispatchEvent(new Event('input',{bubbles:true})); };
    window.openAttachment = input => input.closest('[data-attachment-cell]').querySelector('button').click();
    window.stageFile = (name, mime) => {
      const files = new DataTransfer();
      files.items.add(new File(['original'],name,{type:mime}));
      const picker = q('[data-attachment-files]');
      picker.files = files.files;
      picker.dispatchEvent(new Event('change',{bubbles:true}));
    };
    await reopen(true,{actor:'现场编辑者',uploadAttachment:async (file, check) => {
      const url = '/api/projects/test/assets/a_'+String(uploads.length+1).padStart(32,'0');
      uploads.push([file.name,await file.text()]);
      if (file.name==='stale.png') await new Promise(resolve=>window.releaseUpload=resolve);
      check();
      return {url,name:file.name,mime:file.type,size:file.size};
    }});
  })()`);
  const waitFor = async code => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await h.evaluate(`Boolean(${code})`)) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail(`Timed out waiting for ${code}`);
  };
  await run(() => {
    enter(q('[data-record-row=a] [data-cell-field=title]'), '<em>编辑中的地点</em>');
    openAttachment(q('[data-record-row=a] [data-cell-field=photo]'));
    stageFile('grid.png','image/png');
  });
  await waitFor('q("[data-attachment-preview]")');
  await run(() => q('[data-attachment-preview]').click());
  assert.deepEqual(await run(() => {
    const mark = q('[data-attachment-image-viewer] [data-attachment-watermark]');
    return [mark?.querySelector('strong')?.textContent, mark?.textContent.includes('<em>编辑中的地点</em>'), mark?.querySelector('em') === null, getComputedStyle(mark).fontSize];
  }), ['<b>现场</b>', true, true, '14px']);
  await run(() => q('[data-attachment-close]').click());
  assert.equal(await run(() => editor.save()), true);
  const first = await run(() => sample.tables[0].records[0].values.photo[0]);
  assert.equal(first.url, '/api/projects/test/assets/a_' + '1'.padStart(32,'0'));
  assert.equal(first.watermark.background, '#234567');
  assert.equal(first.watermark.opacity, 75);
  assert.equal(first.watermark.fontSize, 'large');
  assert.match(first.watermark.rows[0].value, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  assert.deepEqual(first.watermark.rows.slice(1), [{label:'任务',value:'<em>编辑中的地点</em>'},{label:'上传人',value:'现场编辑者'}]);
  assert.deepEqual(await run(() => uploads[0]), ['grid.png','original']);
  await run(() => {
    enter(q('[data-record-row=a] [data-cell-field=title]'), '地点已改');
    editor.setActor('后来编辑者');
    return editor.save();
  });
  await run(() => showReader());
  await run(() => q('#reader [data-record-row=a] [data-attachment-open]').click());
  await run(() => q('#reader [data-attachment-preview]').click());
  assert.match(await run(() => q('#reader [data-attachment-image-viewer] [data-attachment-watermark]').textContent), /编辑中的地点/);
  assert.equal(await run(() => q('#reader [data-attachment-list] a[download]').pathname), first.url);
  await run(() => q('#reader [data-attachment-close]').click());
  await run(() => { q('#reader [data-record-row=b] [data-attachment-open]').click(); q('#reader [data-attachment-preview]').click(); });
  assert.deepEqual(await run(() => {
    const viewer = q('#reader [data-attachment-image-viewer]');
    return [viewer.querySelector('img').alt, Boolean(viewer.querySelector('[data-attachment-watermark]'))];
  }), ['old.png', false]);
  await run(() => q('#reader [data-attachment-close]').click());
  await run(() => q('#app [data-select-view=gallery]').click());
  await waitFor('q("#app .sd-card-cover [data-attachment-watermark]")');
  await run(() => q('#app [data-select-view=form]').click());
  await waitFor('q("[data-form-field=photo]")');
  await run(() => {
    enter(q('[data-form-field=title]'), '表单地点');
    openAttachment(q('[data-form-field=photo]'));
    stageFile('form.png','image/png');
  });
  await waitFor('q("#app [data-attachment-preview]")');
  await run(() => { q('#app [data-attachment-close]').click(); q('[data-record-form]').requestSubmit(); });
  await waitFor('q("[data-form-field=title]").value === "批量默认地点"');
  assert.equal(await run(() => editor.save()), true);
  const formItem = await run(() => sample.tables[0].records.at(-1).values.photo[0]);
  assert.deepEqual(formItem.watermark.rows.slice(1), [{label:'任务',value:'表单地点'},{label:'上传人',value:'后来编辑者'}]);
  await run(() => q('#app [data-select-view=grid]').click());
  await waitFor('q("[data-record-row=a] [data-cell-field=photo]")');
  await run(() => {
    q('#app [data-record-row=b] [data-action=record-menu]').click();
    q('#app [data-action=record-detail]').click();
  });
  await waitFor('q(".sd-record-detail [data-cell-field=photo]")');
  await run(() => {
    enter(q('.sd-record-detail [data-cell-field=title]'), '详情地点');
    openAttachment(q('.sd-record-detail [data-cell-field=photo]'));
    stageFile('detail.png','image/png');
  });
  await waitFor(`q('[data-attachment-preview="1"]')`);
  await run(() => { q('[data-attachment-close]').click(); q('[data-action=detail-close]').click(); });
  assert.equal(await run(() => editor.save()), true);
  const detailItem = await run(() => sample.tables[0].records[1].values.photo[1]);
  assert.deepEqual(detailItem.watermark.rows.slice(1), [{label:'任务',value:'详情地点'},{label:'上传人',value:'后来编辑者'}]);
  await run(() => q('thead [data-action=field-menu][data-field-id=photo]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true})));
  await waitFor('q("[data-menu-choice=attachment-batch]")');
  await run(() => q('[data-menu-choice=attachment-batch]').click());
  await waitFor('q("[data-attachment-batch][open]")');
  await run(() => {
    const files = new DataTransfer();
    files.items.add(new File(['original'],'batch.png',{type:'image/png'}));
    files.items.add(new File(['original'],'plain.pdf',{type:'application/pdf'}));
    const picker = q('[data-attachment-batch-files]');
    picker.files = files.files;
    picker.dispatchEvent(new Event('change',{bubbles:true}));
  });
  assert.equal(await run(() => editor.getDocument().tables[0].records.length), 3);
  await run(() => q('[data-attachment-batch-confirm]').click());
  await waitFor('editor.getDocument().tables[0].records.length === 5');
  assert.deepEqual(await run(() => editor.getDocument().tables[0].records.slice(-2).map(row => {
    const item = row.values.photo[0];
    return [item.name, item.watermark?.rows[1].value ?? null];
  })), [['batch.png','批量默认地点'],['plain.pdf',null]]);
  await run(() => q('[data-attachment-batch-close]').click());
  assert.equal(await run(() => editor.save()), true);
  await run(() => {
    openAttachment(q('[data-record-row=a] [data-cell-field=photo]'));
    stageFile('stale.png','image/png');
  });
  await waitFor('window.releaseUpload');
  await run(() => { editor.setEditable(false); releaseUpload(); });
  await waitFor('!editor.isBusy()');
  assert.deepEqual(await run(() => editor.getDocument().tables[0].records[0].values.photo.map(file=>file.name)), ['grid.png']);
});

test('progress settings save whole percentage bounds and keep raw progress across input, filter and reader', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const run = fn => h.evaluate('(' + fn.toString() + ')()');
  await h.evaluate(`(async () => {
    sample.tables[0].fields.push({id:'work',title:'进度',type:'progress'});
    sample.tables[0].records[0].values.work = 72.5;
    await reopen();
    window.q = (selector, root = document) => root.querySelector(selector);
    window.panel = () => q('[data-panel-form]');
    window.submit = () => q('footer button[type=submit]', panel());
    window.enter = (input, value) => { input.value = value; input.dispatchEvent(new Event('input', { bubbles:true })); };
    q('thead [data-action=field-edit][data-field-id=work]').click();
  })()`);
  assert.deepEqual(await run(() => {
    const form = panel();
    const range = q('[data-progress-range]', form);
    return [range?.hidden ?? null, form.elements.progressRangeMinimum?.value, form.elements.progressRangeMaximum?.value];
  }), [false, '0', '100']);
  assert.deepEqual(await run(() => {
    const { progressRangeMinimum: min, progressRangeMaximum: max } = panel().elements;
    const fill = (input, value) => { input.focus(); enter(input, value); input.blur(); };
    fill(min, '');
    const blank = min.value;
    fill(min, '-20.125');
    fill(max, '125.75');
    const rounded = [min.value, max.value];
    enter(max, '-20');
    const equal = submit().disabled;
    enter(max, '-21');
    const reversed = submit().disabled;
    enter(max, '250');
    return [blank, ...rounded, equal, reversed, submit().disabled];
  }), ['0', '-20', '125', true, true, false]);
  await run(() => submit().click());
  assert.equal(await run(() => editor.save()), true);
  assert.deepEqual(await run(() => sample.tables[0].fields.find(field => field.id === 'work').progressRange), { min: -20, max: 250 });
  assert.deepEqual(await run(() => {
    const control = q('[data-record-row=a] [data-progress-control]');
    const slider = q('[data-progress-slider]', control);
    const text = q('[data-progress-text]', control);
    return [slider.min, slider.max, slider.valueAsNumber, text.value];
  }), ['-20', '250', 72.5, '72.5%']);
  await run(() => enter(q('[data-record-row=a] [data-progress-text]'), '250.01%'));
  assert.equal(await run(() => editor.save()), false);
  assert.equal(await run(() => q('[data-record-row=a] [data-progress-text]').value), '250.01%');
  await run(() => enter(q('[data-record-row=a] [data-progress-slider]'), '115'));
  assert.equal(await run(() => editor.save()), true);
  assert.equal(await run(() => sample.tables[0].records[0].values.work), 115);
  await run(() => {
    sample.tables[0].views[0].options.filters = [{ fieldId: 'work', operator: 'gt', value: 100 }];
    return reopen();
  });
  assert.deepEqual(await run(() => [...document.querySelectorAll('#app [data-record-row]')].map(row => row.dataset.recordRow)), ['a']);
  await run(() => showReader());
  assert.deepEqual(await run(() => {
    const bar = q('#reader [data-record-row=a] progress');
    return [bar.value, bar.nextElementSibling.textContent];
  }), [50, '115%']);
  await run(() => q('[data-select-view=form]').click());
  await run(() => {
    enter(q('[data-form-field=title]'), '负值进度');
    enter(q('[data-form-field=work]'), '-20%');
    q('[data-record-form]').requestSubmit();
  });
  assert.equal(await run(() => editor.save()), true);
  assert.equal(await run(() => sample.tables[0].records.at(-1).values.work), -20);
});

test('text length starts unset and saves the selected WPS rule with both inclusive bounds', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const run = fn => h.evaluate('(' + fn.toString() + ')()');
  await run(() => document.querySelector('[data-action=field-edit][data-field-id=title]').click());
  assert.deepEqual(await run(() => {
    const form = document.querySelector('[data-panel-form]');
    const { limitEnabled, maxLength } = form.elements;
    return [limitEnabled.checked, maxLength.disabled, form.querySelector('button[type=submit]').disabled];
  }), [false, true, false]);
  assert.deepEqual(await run(() => {
    const form = document.querySelector('[data-panel-form]');
    const { limitEnabled, textLengthKind, maxLength } = form.elements;
    limitEnabled.click();
    return [Array.from(textLengthKind?.options ?? [], option => option.textContent), textLengthKind?.value, maxLength.value, form.querySelector('button[type=submit]').disabled];
  }), [['等于', '最少(≥)', '最多(≤)', '介于'], 'maximum', '', true]);
  const set = (name, value) => h.evaluate(`(() => {
    const control = document.querySelector('[data-panel-form]').elements[${JSON.stringify(name)}];
    control.value = ${JSON.stringify(value)};
    control.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await set('textLengthKind', 'between');
  assert.deepEqual(await run(() => {
    const form = document.querySelector('[data-panel-form]');
    return [form.elements.minLength, form.elements.maxLength].map(input => [input.disabled, input.placeholder, input.step]);
  }), [[false, '请输入', '1'], [false, '请输入', '1']]);
  await set('minLength', '4');
  await set('maxLength', '3');
  assert.equal(await run(() => document.querySelector('[data-panel-form] button[type=submit]').disabled), true);
  await set('type', 'date');
  assert.equal(await run(() => document.querySelector('[data-panel-form] button[type=submit]').disabled), false);
  await run(() => document.querySelector('[name=dateRangeEnabled]').click());
  assert.equal(await run(() => document.querySelector('[data-panel-form] button[type=submit]').disabled), true);
  await set('type', 'text');
  assert.equal(await run(() => document.querySelector('[data-panel-form] button[type=submit]').disabled), true);
  await set('minLength', '3.5');
  assert.equal(await run(() => document.querySelector('[data-panel-form] button[type=submit]').disabled), true);
  await set('minLength', '3');
  assert.equal(await run(() => document.querySelector('[data-panel-form] button[type=submit]').disabled), false);
  await set('type', 'date');
  assert.equal(await run(() => document.querySelector('[data-panel-form] button[type=submit]').disabled), true);
  await set('type', 'text');
  assert.equal(await run(() => document.querySelector('[data-panel-form] button[type=submit]').disabled), false);
  await run(() => document.querySelector('[data-panel-form] button[type=submit]').click());
  assert.deepEqual(await run(() => editor.getDocument().tables[0].fields[0].textLengthLimit), { kind: 'between', min: 3, max: 3 });
  await run(() => document.querySelector('[data-action=field-edit][data-field-id=title]').click());
  assert.deepEqual(await run(() => {
    const { limitEnabled, textLengthKind, minLength, maxLength } = document.querySelector('[data-panel-form]').elements;
    return [limitEnabled.checked, textLengthKind.value, minLength.value, maxLength.value];
  }), [true, 'between', '3', '3']);
  await set('textLengthKind', 'maximum');
  await run(() => document.querySelector('[data-panel-form] button[type=submit]').click());
  assert.deepEqual(await run(() => {
    const field = editor.getDocument().tables[0].fields[0];
    return [field.maxLength, 'textLengthLimit' in field];
  }), [3, false]);
});

test('field settings retain punctuation in existing multiselect defaults and hide unrelated options', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async()=>{sample.tables[0].fields.push({id:'tag',title:'归属',type:'multiSelect',options:['上海，北京',' 归档 '],defaultValue:[' 归档 ','上海，北京']}); await reopen(); document.querySelector('[data-action=field-edit][data-field-id=tag]').click();})()`);
  const form = 'document.querySelector("[data-panel-form]")';
  assert.equal(await h.evaluate(`${form}.elements.formula.offsetWidth`), 0);
  assert.deepEqual(await h.evaluate(`(() => {
    const panel = ${form}, search = panel.querySelector('[data-choice-default-search]');
    search.value = '上海';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    return Array.from(panel.elements.defaultValue.options, option => [option.hidden, option.selected]);
  })()`), [[false, true], [true, true]], 'filtering default options does not clear an already selected item');
  await h.evaluate(`(()=>{const f=${form};f.elements.title.value='地点';f.requestSubmit();})()`);
  const field = await h.evaluate('editor.getDocument().tables[0].fields.at(-1)');
  assert.equal(field.title, '地点');
  assert.deepEqual(field.options, ['上海，北京', ' 归档 ']);
  assert.deepEqual(field.defaultValue, [' 归档 ', '上海，北京']);
});

test('new single and multiple choice fields start with two empty option editors and save only filled options', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const run = fn => h.evaluate('(' + fn.toString() + ')()');
  for (const [type, title] of [['select', '单选草稿'], ['multiSelect', '多选草稿']]) {
    for (const selector of ['[data-action=field-add]', '[data-field-type-toggle]', `[data-choose-type=${type}]`]) {
      await h.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    }
    assert.deepEqual(await run(() => [...document.querySelectorAll('[data-choice-label]')].map(input => input.value)), ['', '']);
    await h.evaluate(`(() => {
      const form = document.querySelector('[data-panel-form]');
      form.elements.title.value = ${JSON.stringify(title)};
      const option = form.querySelector('[data-choice-row="1"] [data-choice-label]');
      option.value = '实际选项';
      option.dispatchEvent(new Event('input', { bubbles: true }));
      form.requestSubmit();
    })()`);
    const field = await h.evaluate('editor.getDocument().tables[0].fields.at(-1)');
    assert.equal(field.type, type);
    assert.deepEqual(field.options, ['实际选项']);
    await h.evaluate(`document.querySelector('[data-action=field-edit][data-field-id=${field.id}]').click()`);
    assert.deepEqual(await run(() => [...document.querySelectorAll('[data-choice-label]')].map(input => input.value)), ['实际选项']);
    await run(() => document.querySelector('[data-panel-form] [data-action=panel-cancel]').click());
  }
});

test('checkbox fields use a default-checked toggle and preserve untouched legacy empty defaults', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const form = 'document.querySelector("[data-panel-form]")';
  const field = id => evaluate(`editor.getDocument().tables[0].fields.find(field => field.id === ${JSON.stringify(id)})`);
  await evaluate(`(async () => {
    sample.tables[0].fields.push({id:'legacycheck',title:'旧确认项',type:'checkbox'});
    await reopen();
  })()`);
  await click('[data-action=field-edit][data-field-id=legacycheck]');
  assert.deepEqual(await evaluate(`[${form}.elements.defaultValue.type, ${form}.elements.defaultValue.checked]`), ['checkbox', false]);
  await evaluate(`${form}.requestSubmit()`);
  assert.equal((await field('legacycheck')).defaultValue ?? null, null);

  for (const selector of ['[data-action=field-add]', '[data-field-type-toggle]', '[data-choose-type=checkbox]']) await click(selector);
  assert.equal(await evaluate(`${form}.elements.defaultValue.checked`), false);
  await evaluate(`${form}.elements.title.value='默认确认'`);
  await click('[name=defaultValue]');
  await evaluate(`${form}.requestSubmit()`);
  const added = await evaluate(`editor.getDocument().tables[0].fields.find(field => field.title==='默认确认')`);
  assert.equal(added.defaultValue, true);
  assert.equal(await evaluate('await editor.save()'), true);
  await evaluate('await reopen()');
  await click(`[data-action=field-edit][data-field-id=${added.id}]`);
  assert.equal(await evaluate(`${form}.elements.defaultValue.checked`), true);
  await click('[name=defaultValue]');
  await evaluate(`${form}.requestSubmit()`);
  assert.equal((await field(added.id)).defaultValue, false);
});

test('choice field rows persist palette colors and reorder options without changing record values', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const run = fn => h.evaluate('(' + fn.toString() + ')()');
  await run(() => document.querySelector('[data-action=field-edit][data-field-id=status]').click());
  assert.deepEqual(await run(() => [...document.querySelectorAll('[data-choice-label]')].map(input => input.value)), ['待办', '完成']);
  await run(() => {
    document.querySelector('[data-choice-add]').click();
    const row = document.querySelector('[data-choice-row]:last-child');
    const input = row.querySelector('[data-choice-label]');
    input.value = '阻塞';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    row.querySelector('[data-choice-swatch]').click();
    document.querySelector('[data-choice-color="#f4d96a"]').click();
    row.querySelector('[data-choice-move]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    const form = document.querySelector('[data-panel-form]');
    form.elements.choiceDefaultMode.value = 'specified';
    form.elements.choiceDefaultMode.dispatchEvent(new Event('input', { bubbles: true }));
    form.elements.defaultValue.value = '阻塞';
    form.requestSubmit();
  });
  assert.equal(await h.evaluate('await editor.save()'), true);
  const { fields, records } = await h.evaluate('persisted[0].tables[0]');
  const status = fields.find(field => field.id === 'status');
  assert.deepEqual(status.options, ['待办', '阻塞', '完成']);
  assert.deepEqual(status.optionColors, [{ value: '阻塞', color: '#f4d96a' }]);
  assert.equal(status.defaultValue, '阻塞');
  assert.deepEqual(records.map(record => record.values.status), ['待办', '完成']);
  await h.evaluate('await reopen()');
  await run(() => document.querySelector('[data-action=field-edit][data-field-id=status]').click());
  assert.deepEqual(await run(() => [...document.querySelectorAll('[data-choice-label]')].map(input => input.value)), ['待办', '阻塞', '完成']);
  assert.equal(await run(() => document.querySelector('[data-panel-form]').elements.defaultValue.value), '阻塞');
});

test('single-select defaults use a compact searchable picker and keep the choice through field edits', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send, shot } = await setup(t);
  const run = fn => evaluate('(' + fn.toString() + ')()');
  const press = async (key, code, virtualKey) => {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: virtualKey });
  };
  await evaluate(`(async () => {
    sample.tables[0].fields[1].optionColors = [{value:'待办',color:'#83b3fd'},{value:'完成',color:'#d9efea'}];
    await reopen();
    window.openStatusSettings = () => document.querySelector('#app [data-action=field-edit][data-field-id=status]').click();
    window.defaultToggle = () => document.querySelector('[data-choice-default-toggle]');
    window.defaultSearch = () => document.querySelector('[data-choice-default-search]');
    window.specifyDefault = () => {
      const mode = document.querySelector('[data-panel-form]').elements.choiceDefaultMode;
      mode.value = 'specified';
      mode.dispatchEvent(new Event('input', { bubbles: true }));
    };
    openStatusSettings();
  })()`);
  assert.equal(await run(() => defaultToggle()?.getClientRects().length ?? 0), 0, 'no option control is shown in None mode');
  await run(() => specifyDefault());
  assert.deepEqual(await run(() => [
    defaultToggle()?.getAttribute('aria-expanded'), defaultToggle()?.textContent.trim(), defaultSearch().getClientRects().length,
  ]), ['false', '选择选项', 0], 'the specified-option control starts collapsed');
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 690, deviceScaleFactor: 1, mobile: false });
  await run(() => { defaultToggle().scrollIntoView({ block: 'nearest' }); defaultToggle().click(); });
  assert.deepEqual(await run(() => {
    const popup = document.querySelector('[data-choice-default-picker]');
    const rect = popup.getBoundingClientRect();
    const tags = [...popup.querySelectorAll('.sd-tag')].map(tag => [tag.textContent, getComputedStyle(tag).backgroundColor]);
    return [document.activeElement === defaultSearch(), rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight, tags];
  }), [true, true, [['待办', 'rgb(131, 179, 253)'], ['完成', 'rgb(217, 239, 234)']]]);
  await shot('smart-single-choice-default-picker');
  await run(() => {
    defaultSearch().value = '完成';
    defaultSearch().dispatchEvent(new Event('input', { bubbles: true }));
  });
  assert.deepEqual(await run(() => [...document.querySelectorAll('[data-choice-default-picker] .sd-tag')].filter(tag => tag.getClientRects().length).map(tag => tag.textContent)), ['完成']);
  await press('Escape', 'Escape', 27);
  assert.equal(await run(() => document.activeElement === defaultToggle() && defaultToggle().getAttribute('aria-expanded') === 'false'), true);
  await run(() => {
    defaultToggle().click();
    defaultSearch().value = '完成';
    defaultSearch().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press('ArrowDown', 'ArrowDown', 40);
  await press('Enter', 'Enter', 13);
  assert.equal(await run(() => defaultToggle().querySelector('.sd-tag').textContent), '完成');
  await run(() => {
    const label = [...document.querySelectorAll('[data-choice-label]')].find(control => control.value === '完成');
    label.value = '';
    label.dispatchEvent(new Event('input', { bubbles: true }));
    label.value = '已归档';
    label.dispatchEvent(new Event('input', { bubbles: true }));
  });
  assert.equal(await run(() => defaultToggle().querySelector('.sd-tag').textContent), '已归档');
  await run(() => document.querySelector('[data-panel-form]').requestSubmit());
  assert.equal(await evaluate('await editor.save()'), true);
  assert.equal(await evaluate('persisted.at(-1).tables[0].fields[1].defaultValue'), '已归档');
  await evaluate('(async () => { await reopen(); openStatusSettings(); })()');
  await run(() => {
    defaultToggle().click();
    [...document.querySelectorAll('[data-choice-default-picker] button')].find(item => item.textContent.trim() === '待办').click();
    document.querySelector('[data-action=panel-cancel]').click();
    openStatusSettings();
  });
  assert.equal(await run(() => defaultToggle().querySelector('.sd-tag').textContent), '已归档');
});

test('batch editing retains colors and defaults for unchanged choices and for canceled inputs', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  await h.evaluate(`(async()=>{sample.tables[0].fields.push({id:'tags',title:'地点',type:'multiSelect',options:['上海，北京',' 归档 '],optionColors:[{value:'上海，北京',color:'#a586f3'}],defaultValue:[' 归档 ','上海，北京']}); await reopen(); document.querySelector('[data-action=field-edit][data-field-id=tags]').click();})()`);
  const run = fn => h.evaluate('(' + fn.toString() + ')()');
  assert.equal(await run(() => Boolean(document.querySelector('[data-choice-batch-open]'))), true, 'choice fields expose batch editing');
  await run(() => {
    document.querySelector('[data-choice-batch-open]').click();
    const batch = document.querySelector('[data-choice-batch-text]');
    batch.value = '无效草稿';
    document.querySelector('[data-choice-batch-cancel]').click();
    document.querySelector('[data-choice-batch-open]').click();
    document.querySelector('[data-choice-batch-text]').value = [' 归档 ', '上海，北京', '待处理'].join('\n');
    document.querySelector('[data-choice-batch-apply]').click();
    document.querySelector('[data-panel-form]').requestSubmit();
  });
  assert.equal(await h.evaluate('await editor.save()'), true);
  const saved = await h.evaluate('persisted[0].tables[0].fields.at(-1)');
  assert.deepEqual(saved.options, [' 归档 ', '上海，北京', '待处理']);
  assert.deepEqual(saved.optionColors, [{ value: '上海，北京', color: '#a586f3' }]);
  assert.deepEqual(saved.defaultValue, [' 归档 ', '上海，北京']);
});

test('choice cells search, cancel or atomically add and fill according to the saved setting', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const run = fn => h.evaluate('(' + fn.toString() + ')()');
  await run(() => document.querySelector('[data-action=field-edit][data-field-id=status]').click());
  assert.equal(await run(() => Boolean(document.querySelector('[name=allowAddOptions]'))), true);
  await run(() => {
    const form = document.querySelector('[data-panel-form]');
    form.elements.allowAddOptions.click();
    form.requestSubmit();
  });
  assert.equal(await run(() => editor.getDocument().tables[0].fields[1].allowAddOptions), true);
  await h.evaluate(`(async () => {
    sample = editor.getDocument();
    sample.tables[0].fields.push({id:'tags', title:'标签', type:'multiSelect', options:['甲','乙'], allowAddOptions:true});
    sample.tables[0].records[0].values.tags = ['乙','甲'];
    await reopen();
    window.openChoice = (field, value) => {
      document.querySelector('[data-cell-record=a][data-cell-field=' + field + ']').click();
      const search = document.querySelector('[data-choice-search]');
      search.value = value;
      search.dispatchEvent(new Event('input', {bubbles:true}));
    };
  })()`);
  await h.evaluate(`openChoice('status', '完')`);
  assert.deepEqual(await run(() => [...document.querySelectorAll('.sd-choice-list label:not([hidden])')].map(el => el.textContent)), ['完成']);
  await run(() => document.querySelector('.sd-choice-picker [data-choice-cancel]').click());
  await h.evaluate(`openChoice('status', '阻塞')`);
  await run(() => document.querySelector('.sd-choice-picker [data-choice-cancel]').click());
  assert.deepEqual(await run(() => editor.getDocument().tables[0].fields[1].options), ['待办', '完成']);
  await h.evaluate(`openChoice('status', '阻塞')`);
  await run(() => document.querySelector('[data-choice-add-value]').click());
  assert.equal(await run(() => editor.getDocument().tables[0].records[0].values.status), '阻塞');
  await h.evaluate(`openChoice('tags', '丙')`);
  await run(() => document.querySelector('[data-choice-add-value]').click());
  assert.deepEqual(await run(() => editor.getDocument().tables[0].records[0].values.tags), ['乙', '甲', '丙']);
  await run(() => {
    openChoice('tags', '权限变更');
    const staleAdd = document.querySelector('[data-choice-add-value]');
    editor.setEditable(false);
    staleAdd.click();
  });
  assert.deepEqual(await run(() => editor.getDocument().tables[0].fields.at(-1).options), ['甲', '乙', '丙']);
  await h.evaluate('editor.setEditable(true)');
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate('await reopen()');
  const result = await h.evaluate('editor.getDocument().tables[0]');
  assert.deepEqual(result.fields[1].options, ['待办', '完成', '阻塞']);
  assert.deepEqual(result.records.map(record => record.values.status), ['阻塞', '完成']);
  assert.deepEqual(result.records[0].values.tags, ['乙', '甲', '丙']);
  await run(() => document.querySelector('[data-record-row=a] [data-action=record-menu]').click());
  await run(() => document.querySelector('.sd-panel [data-action=record-detail]').click());
  await run(() => {
    document.querySelector('.sd-record-detail [data-cell-field=tags]').click();
    const search = document.querySelector('.sd-record-detail [data-choice-search]');
    search.value = '详情新增';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.sd-record-detail [data-choice-add-value]').click();
  });
  assert.deepEqual(await run(() => editor.getDocument().tables[0].records[0].values.tags), ['乙', '甲', '丙', '详情新增']);
  await run(() => document.querySelector('.sd-record-detail [data-action=detail-close]').click());
  await run(() => document.querySelector('[data-action=field-edit][data-field-id=status]').click());
  await run(() => {
    const form = document.querySelector('[data-panel-form]');
    form.elements.allowAddOptions.click();
    form.requestSubmit();
  });
  assert.equal(await run(() => editor.getDocument().tables[0].fields[1].allowAddOptions), false);
  await h.evaluate(`openChoice('status', '禁用后不应添加')`);
  assert.equal(await run(() => document.querySelector('[data-choice-add-value]').hidden), true);
});

test('choice row renames retain identity while a used bulk deletion requires confirmation', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const run = fn => h.evaluate('(' + fn.toString() + ')()');
  await h.evaluate(`(async () => {
    const table = sample.tables[0];
    Object.assign(table.fields[1], { defaultValue: '待办', optionColors: [{ value:'待办', color:'#e3f2fd' }] });
    table.views[0].options.filters = [{ fieldId:'status', operator:'eq', value:'待办' }];
    await reopen();
    window.openStatus = () => document.querySelector('[data-action=field-edit][data-field-id=status]').click();
    window.submitField = () => document.querySelector('[data-panel-form]').requestSubmit();
    openStatus();
  })()`);
  await run(() => {
    const [first, second] = document.querySelectorAll('[data-choice-label]');
    for (const [input, value] of [[first, ''], [first, '完成'], [second, '待办']]) {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    submitField();
  });
  const swapped = await h.evaluate('editor.getDocument().tables[0]');
  assert.deepEqual(swapped.records.map(record => record.values.status), ['完成', '待办']);
  assert.equal(swapped.fields[1].defaultValue, '完成');
  assert.deepEqual(swapped.fields[1].optionColors, [{ value: '完成', color: '#e3f2fd' }]);
  assert.equal(swapped.views[0].options.filters[0].value, '完成');
  await h.evaluate('openStatus()');
  await run(() => { document.querySelector('[data-choice-remove]').click(); submitField(); });
  assert.match(await run(() => document.querySelector('[data-choice-delete-impact]').innerText), /1 条记录/);
  assert.deepEqual(await h.evaluate('editor.getDocument().tables[0]'), swapped);
  await run(() => document.querySelector('[data-action=panel-cancel]').click());
  assert.deepEqual(await h.evaluate('editor.getDocument().tables[0]'), swapped);
  await h.evaluate('openStatus()');
  await run(() => {
    document.querySelector('[data-choice-batch-open]').click();
    document.querySelector('[data-choice-batch-text]').value = ['新增', '待办'].join('\n');
    document.querySelector('[data-choice-batch-apply]').click();
    submitField();
  });
  assert.match(await run(() => document.querySelector('[data-choice-delete-impact]').innerText), /1 条记录/);
  assert.deepEqual(await h.evaluate('editor.getDocument().tables[0]'), swapped);
  await run(() => { document.querySelector('[name=confirmChoiceDeletion]').click(); submitField(); });
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate('await reopen()');
  const after = await h.evaluate('editor.getDocument().tables[0]');
  assert.deepEqual(after.records.map(record => record.values.status), [null, '待办']);
  assert.deepEqual(after.fields[1].options, ['新增', '待办']);
  assert.equal(after.fields[1].defaultValue, null);
  assert.deepEqual(after.views[0].options.filters, []);
});

test('choice cells load a large option list on demand and stop at 1000 options', { skip: !executable, timeout: 60000 }, async t => {
  const h = await setup(t);
  const run = fn => h.evaluate('(' + fn.toString() + ')()');
  await h.evaluate(`(async () => {
    const table = sample.tables[0];
    const names = Array.from({ length:999 }, (_,index)=>'选项 '+(index+1));
    Object.assign(table.fields[1], { options: names, allowAddOptions: true });
    table.records[0].values.status = names[0];
    table.records[1].values.status = names[1];
    await reopen();
    window.pickStatus = query => {
      document.querySelector('[data-cell-record=a][data-cell-field=status]').click();
      const search = document.querySelector('[data-choice-search]');
      search.value = query;
      search.dispatchEvent(new Event('input', { bubbles:true }));
    };
  })()`);
  assert.deepEqual(await run(() => Array.from(document.querySelectorAll('select[data-cell-field=status]'), control => control.options.length)), [2, 2]);
  await h.evaluate(`pickStatus('选项 999')`);
  assert.deepEqual(await run(() => [...document.querySelectorAll('.sd-choice-list label:not([hidden])')].map(label => label.textContent)), ['选项 999']);
  await run(() => document.querySelector('.sd-choice-list label:not([hidden]) input').click());
  assert.equal(await h.evaluate('await editor.save()'), true);
  assert.equal(await run(() => editor.getDocument().tables[0].records[0].values.status), '选项 999');
  await h.evaluate(`pickStatus('新选项')`);
  await run(() => document.querySelector('[data-choice-add-value]').click());
  await h.evaluate(`pickStatus('超额')`);
  assert.equal(await run(() => document.querySelector('[data-choice-add-value]').disabled), true);
  assert.match(await run(() => document.querySelector('[data-choice-add-value]').textContent), /1000/);
  await run(() => document.querySelector('.sd-choice-picker [data-choice-cancel]').click());
  await run(() => {
    document.querySelector('[data-action=field-edit][data-field-id=status]').click();
  });
  await run(() => document.querySelector('[data-choice-batch-open]').click());
  assert.match(await run(() => document.querySelector('[data-choice-batch-count]').textContent), /最多创建 1000 个选项，已有 1000 个选项/);
});

test('field shortcuts and four row heights use the active grid, with local-only readonly changes', { skip: !executable }, async t => {
  const h = await setup(t);
  const click = selector => h.evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()');
  await click('[data-action=field-menu][data-field-id=amount]');
  await click('[data-menu-choice=desc]');
  assert.equal(await h.evaluate("document.querySelector('[data-record-row]').dataset.recordRow"), 'b');
  await click('[data-action=rowHeight]');
  assert.deepEqual(await h.evaluate("Array.from(document.querySelectorAll('[role=menuitemradio]'), b=>b.textContent)"), ['低','中','高','超高']);
  await click('[data-menu-choice=extra]');
  assert.ok(await h.evaluate("document.querySelector('.sd-grid.sd-row-extra')"));
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate('await reopen(false)');
  await click('[data-action=field-menu][data-field-id=amount]');
  assert.equal(await h.evaluate("document.querySelector('[data-menu-choice=edit]')"), null);
  await click('[data-menu-choice=group]');
  assert.ok(await h.evaluate("document.querySelector('.sd-group-row')"));
  await click('[data-action=field-menu][data-field-id=amount]');
  await click('[data-menu-choice=hide]');
  assert.equal(await h.evaluate("document.querySelector('th[data-field-id=amount]')"), null);
  assert.equal(await h.evaluate('editor.isDirty()'), false);
  assert.equal(await h.evaluate('editor.getDocument().tables[0].views[0].options.hiddenFieldIds?.length || 0'), 0);
});

test('bottom table tabs remember each view and block navigation on an invalid cell draft', { skip: !executable }, async t => {
  const h = await setup(t);
  await h.evaluate("(()=>{sample.tables.push({...structuredClone(sample.tables[0]),id:'t2',title:'第二张表'});return reopen()})()");
  const click = selector => h.evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()');
  await click('[data-select-table=t][data-select-view=kanban]');
  await click('[data-action=switch-table][data-table-id=t2]');
  await click('[data-action=switch-table][data-table-id=t]');
  assert.ok(await h.evaluate("document.querySelector('[data-smart-kanban]')"));
  await click('[data-select-table=t][data-select-view=grid]');
  await click('[data-action=toggle-navigation]');
  assert.equal(await h.evaluate("document.querySelector('.sd-navigation').hidden"), true);
  await h.evaluate("(()=>{const i=document.querySelector('[data-cell-record=a][data-cell-field=title]');i.value='';i.dispatchEvent(new Event('input',{bubbles:true}))})()");
  await click('[data-action=switch-table][data-table-id=t2]');
  assert.equal(await h.evaluate("document.querySelector('.sd-tab-list [aria-current=true]').dataset.tableId"), 't');
  assert.equal(await h.evaluate("document.querySelector('[data-cell-record=a][data-cell-field=title]').value"), '');
});

test('batch expressions preview filtered writes, reject invalid input atomically, save and undo', { skip: !executable }, async t => {
  const h = await setup(t);
  await h.evaluate("(()=>{sample.tables[0].views[0].options.filters=[{fieldId:'status',operator:'eq',value:'完成'}];return reopen()})()");
  const click = selector => h.evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()');
  const source = text => h.evaluate("(()=>{const form=document.querySelector('[data-panel-form]');form.elements.batchTarget.value='amount';form.elements.batchSource.value=" + JSON.stringify(text) + ";form.elements.batchSource.dispatchEvent(new Event('input',{bubbles:true}))})()");
  await click('[data-action=batch]');
  await source('{amount}/0');
  await click('[data-action=preview-batch]');
  assert.match(await h.evaluate("document.querySelector('[data-panel-error]').textContent"), /除以零/);
  assert.equal(await h.evaluate("document.querySelector('.sd-panel [type=submit]').disabled"), true);
  await source('{amount} * 3');
  await click('[data-action=preview-batch]');
  assert.match(await h.evaluate("document.querySelector('[data-batch-result]').textContent"), /已检查 1 条，将修改 1 条/);
  assert.deepEqual(await h.evaluate('editor.getDocument().tables[0].records.map(r=>r.values.amount)'), [2,5]);
  await click('.sd-panel [type=submit]');
  assert.deepEqual(await h.evaluate('editor.getDocument().tables[0].records.map(r=>r.values.amount)'), [2,15]);
  await click('[data-action=undo]');
  assert.deepEqual(await h.evaluate('editor.getDocument().tables[0].records.map(r=>r.values.amount)'), [2,5]);
  await click('[data-action=redo]');
  assert.equal(await h.evaluate('await editor.save()'), true);
  await h.evaluate('await reopen(false)');
  assert.equal(await h.evaluate("document.querySelector('[data-action=batch]')"), null);
  assert.deepEqual(await h.evaluate('editor.getDocument().tables[0].records.map(r=>r.values.amount)'), [2,15]);
});

test('rich text inline formatting keeps structured content and the advanced and read-only paths', { skip:!executable, timeout:60000 }, async t => {
  const {evaluate,send} = await setup(t);
  await evaluate(`(async()=>{
    sample.tables[0].fields.push({id:'notes',title:'富文本',type:'richText'});
    sample.tables[0].records[0].values.notes={format:'wenshu-rich-text',nodes:[{tag:'h2',children:['标题']},{tag:'p',children:['原文']}]};
    await reopen();
  })()`);
  const point=async selector=>evaluate(`(()=>{
    const el=document.querySelector('${selector}');
    el.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
    const rect=el.getBoundingClientRect();
    return {x:rect.x+rect.width/2,y:rect.y+rect.height/2};
  })()`);
  const click=async(selector,count=1)=>{
    const position=await point(selector);
    for(let clickCount=1;clickCount<=count;clickCount++)for(const type of ['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{type,button:'left',clickCount,...position});
  };
  const row='[data-record-row=a] ';
  await click(row+'[data-rich-text-summary]',2);
  assert.equal(await evaluate(`document.activeElement.matches('[data-rich-inline-body]')&&!document.querySelector('[data-smart-rich-text-dialog]')`),true);
  await send('Input.insertText',{text:'继续编辑'});
  await evaluate(`getSelection().selectAllChildren(document.activeElement.querySelector('p'))`);
  await click(row+'[data-style=bold]');
  assert.equal(await evaluate(`document.activeElement.querySelector('b,strong')?.textContent`),'原文继续编辑');
  await evaluate('document.activeElement.blur()');
  assert.equal(await evaluate('await editor.save()'),true);
  assert.equal(await evaluate('persisted[0].tables[0].records[0].values.notes.nodes[0].tag'),'h2');
  await click(row+'[data-rich-text-open]');
  assert.equal(await evaluate(`document.querySelector('[data-smart-rich-text-dialog] [data-rich-text-content] b')?.textContent`),'原文继续编辑');
  await evaluate(`(()=>{
    document.querySelector('[data-rich-text-apply]').click();
    document.querySelector('[data-record-row=a] [data-action=record-menu]').click();
    document.querySelector('[data-panel-form] [data-action=record-detail]').click();
  })()`);
  await click('.sd-record-detail [data-rich-text-summary]',2);
  assert.equal(await evaluate(`document.activeElement.matches('.sd-record-detail [data-rich-inline-body]')`),true);
  await send('Input.insertText',{text:'记录详情'});
  await evaluate('document.activeElement.blur()');
  assert.match(await evaluate(`document.querySelector('.sd-record-detail [data-rich-text-summary]').textContent`),/记录详情/);
  await evaluate('await reopen(false)');
  assert.equal(await evaluate(`!!document.querySelector('.sd-rich-quick,[data-rich-inline-body]')`),false);
});

test('smart document themes update open editors, previews, forms and views without changing authored colors', {skip: !executable, timeout:60000}, async t=>{
  const {evaluate} = await setup(t);
  await evaluate(`(async()=>{
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/theme.css';
    await new Promise((resolve,reject)=>{link.onload=resolve;link.onerror=reject;document.head.append(link)});
    const {applyTheme} = await import('/theme-runtime.js');
    const {THEME_PRESETS} = await import('/core/theme.js');
    const dark = THEME_PRESETS.find(p=>p.id==='slate-dark').theme;
    window.changeColors = overrides => applyTheme({...dark,colors:{...dark.colors,...overrides}},document);
    window.q = selector => document.querySelector(selector);
    window.paint = selector => {
      if(!q(selector))throw Error('Missing '+selector);
      const style=getComputedStyle(q(selector));
      return [style.color,style.backgroundColor];
    };
    const table=sample.tables[0];
    table.fields.push({id:'notes',type:'richText',title:'笔记'},{id:'files',type:'attachment',title:'附件'});
    table.fields[1].optionColors=[{value:'待办',color:'#eeaa66'}];
    table.records[0].cellStyles={title:{fillColor:'#ffeebb',textColor:'#601716'},amount:{fillColor:'#fffccc'}};
    table.records[0].values.notes={format:'wenshu-rich-text',nodes:[{tag:'p',children:[{tag:'span',color:'#edaacc',children:['正文']}]},{tag:'pre',children:['test()']}]};
    table.views.find(v=>v.id==='gantt').options.timelineColor='#bbccdd';
    await reopen();
    showReader();
    changeColors();
    window.original=JSON.stringify(editor.getDocument());
  })()`);
  const ink='rgb(228, 237, 246)',base='rgb(28, 38, 49)',raised='rgb(35, 48, 61)',input='rgb(21, 32, 43)';
  const check=async(selector,bg,fg)=>{
    const [color,background]=await evaluate(`paint('${selector}')`);
    if(bg)assert.equal(background,bg,selector);
    if(fg)assert.equal(color,fg,selector);
  };
  const row='#app [data-record-row=a] ';
  await check('.sd-editor',base,ink);
  await check('.sd-grid thead th[data-field-id=title]',raised);
  await check(row+'[data-grid-field-id=title]','rgb(255, 238, 187)','rgb(96, 23, 22)');
  await check(row+'input[data-cell-field=title]','rgba(0, 0, 0, 0)','rgb(96, 23, 22)');
  await check(row+'input[data-cell-field=amount]',null,'rgb(0, 0, 0)');
  await check('#reader [data-record-row=a] .sd-tag','rgb(238, 170, 102)');
  await evaluate(`q('${row}[data-attachment-open]').click()`);
  await check('.sd-attachment-panel',base,ink);
  await evaluate(`changeColors({surface:'#222244',text:'#ddeecc',primary:'#ddcc88'})`);
  await check('.sd-attachment-panel','rgb(34, 34, 68)','rgb(221, 238, 204)');
  await evaluate(`(()=>{q('[data-attachment-close]').click();q('${row}[data-rich-text-open]').click();})()`);
  await check('.sd-rich-text-dialog','rgb(34, 34, 68)','rgb(221, 238, 204)');
  await evaluate(`(()=>{window.rich=q('[data-rich-text-content]');rich.focus();changeColors();})()`);
  assert.equal(await evaluate('document.activeElement===rich'),true);
  await check('.sd-rich-text-dialog',base,ink);
  await check('[data-rich-text-content] span',null,'rgb(237, 170, 204)');
  await check('[data-rich-text-content] pre','rgb(17, 27, 37)','rgb(188, 223, 207)');
  await evaluate(`(()=>{q('[data-rich-text-apply]').click();q('${row}[data-action=record-menu]').click();q('[data-panel-form] [data-action=record-detail]').click();})()`);
  await check('.sd-record-detail',base,ink);
  await check('.sd-record-detail input[data-cell-field=title]',input,ink);
  await evaluate(`q('.sd-record-detail [data-action=detail-close]').click()`);
  for(const [view,selector] of [['kanban','.sd-kanban .sd-record-card'],['gallery','.sd-gallery .sd-record-card'],['calendar','.sd-calendar-day:not(.is-outside)'],['gantt','.sd-gantt-row > .sd-gantt-lead'],['form','.sd-form-view form']]){
    await evaluate(`await editor.selectView('${view}')`);
    await check('#app '+selector,base,ink);
    if(view==='gantt')assert.equal(await evaluate(`getComputedStyle(q('.sd-gantt')).getPropertyValue('--sd-timeline-bg').trim()`),'#bbccdd');
  }
  await evaluate("await editor.selectView('grid')");
  assert.equal(await evaluate('JSON.stringify(editor.getDocument())===original'),true);
});

test('contact picker distinguishes verified self, other members and local namesakes and clears stale requests', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  const me = 'wps:' + 'a'.repeat(64), other = 'wps:' + 'b'.repeat(64);
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'owner', title:'负责人', type:'contact' });
    table.records[1].values.owner = [{ id:'local_contact', name:'张三' }];
    window.viewerId = '${me}';
    window.participantRequests = [];
    await reopen(true, {
      actorContact:{ id:viewerId, name:'张三' }, readViewerContactId:()=>viewerId,
      listProjectParticipants: ({signal}) => new Promise(resolve => participantRequests.push({signal,resolve})),
    });
    window.searchUser = value => {
      const input = document.querySelector('[data-contact-search]');
      input.value = value;
      input.dispatchEvent(new Event('input',{ bubbles:true }));
    };
    window.openPicker = () => document.querySelector('[data-record-row=a] [data-contact-open]').click();
    window.namesakes = () => [...document.querySelectorAll('[data-contact-person]')].map(button =>
      [button.dataset.contactPerson,button.getAttribute('aria-description')]);
    openPicker();
  })()`);
  assert.equal(await evaluate("searchUser('其他人'), document.querySelector('[data-contact-add]').hidden"), true);
  await evaluate(`participantRequests[0].resolve({contacts:[{id:'${other}',name:'张三'},{id:'${me}',name:'旧名'}]})`);
  assert.deepEqual(await evaluate("searchUser('张三'), namesakes()"), [
    [me,'我 · aaaaaa'], [other,'项目成员 · bbbbbb'], ['local_contact','表格联系人 · ontact'],
  ]);
  assert.deepEqual(await evaluate("searchUser('bbbbbb'), namesakes()"), [[other,'项目成员 · bbbbbb']]);
  assert.deepEqual(await evaluate("searchUser('本人'), namesakes()"), [[me,'我 · aaaaaa']]);
  assert.deepEqual(await evaluate(`document.querySelector('[data-contact-person]').click(),
    JSON.parse(document.querySelector('[data-record-row=a] [data-cell-field=owner]').value)`), [{id:me,name:'张三'}]);
  await evaluate("openPicker(), openPicker(), window.viewerId=undefined, editor.refreshViewer()");
  assert.equal(await evaluate("participantRequests[1].signal.aborted"), true);
  assert.deepEqual(await evaluate("openPicker(), searchUser('本人'), namesakes()"), []);
});

test('contact autosave waits for a second directory selection and then persists both cells', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate } = await setup(t);
  const id = 'wps:' + 'd'.repeat(64);
  await evaluate(`(async () => {
    const table = sample.tables[0];
    table.fields.push({ id:'owner', title:'负责人', type:'contact', multipleContacts:false });
    table.records[1].values.owner = [{id:'local', name:'同事'}];
    await reopen(true,{autosave:true,listNotificationRecipients:()=>new Promise(resolve=>window.finishLookup=resolve)});
    document.querySelector('[data-record-row=a] [data-contact-open]').click();
    document.querySelector('[data-contact-person=local]').click();
    document.querySelector('[data-record-row=b] [data-contact-open]').click();
    document.querySelector('[data-contact-directory-open]').click();
  })()`);
  await new Promise(resolve=>setTimeout(resolve,300));
  assert.equal(await evaluate('persisted.length'),0);
  await evaluate(`finishLookup({contacts:[{id:'${id}',name:'新同事'}]})`);
  await evaluate(`(document.querySelector('[data-contact-person="${id}"]').click(),
    document.querySelector('[data-contact-directory-confirm]').click())`);
  for (let i=0; i<40 && !await evaluate('persisted.length'); i++) await new Promise(resolve=>setTimeout(resolve,30));
  assert.deepEqual(await evaluate('persisted.map(doc=>doc.tables[0].records.slice(0,2).map(record=>record.values.owner[0].id))'),[['local',id]]);
});

test('grid header drag reorders only this view, keeps hidden fields and supports undo, cancel and reload', {skip:!executable,timeout:60000},async t=>{
  const {evaluate,send}=await setup(t);
  await evaluate("(()=>{sample.tables[0].views[0].options.hiddenFieldIds=['start'];return reopen()})()");
  const header=id=>'[data-smart-grid] thead th[data-field-id="'+id+'"]';
  const point=(id,ratio)=>evaluate(`(()=>{const r=document.querySelector('${header(id)}').getBoundingClientRect();return {x:r.x+r.width*${ratio},y:r.y+r.height*.5}})()`);
  const order=()=>evaluate("Array.from(document.querySelectorAll('[data-smart-grid] thead th[data-field-id]'),el=>el.dataset.fieldId)");
  const mouse=(type,p)=>send('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,buttons:type==='mouseReleased'?0:1,...p});
  async function drag(id,to,ratio,interrupt){
    const from=await point(id,.3),dest=await point(to,ratio);
    await mouse('mousePressed',from);
    await mouse('mouseMoved',dest);
    if(interrupt)await interrupt();
    await mouse('mouseReleased',dest);
    assert.equal(await evaluate("!!document.querySelector('[data-column-drop],[data-column-moving],[data-panel-form],.smart-field-popover')"),false);
  }
  const original=await evaluate('editor.getDocument()');
  await drag('status','end',.75);
  assert.deepEqual(await order(),['title','amount','end','status']);
  assert.equal(await evaluate('editor.isDirty()'),true);
  await evaluate("document.querySelector('[data-action=undo]').click()");
  assert.deepEqual(await evaluate('editor.getDocument()'),original);
  await drag('end','title',.2,async()=>{
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',windowsVirtualKeyCode:27});
    await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',windowsVirtualKeyCode:27});
  });
  await drag('end','title',.2,()=>evaluate('(editor.setEditable(false),editor.setEditable(true))'));
  assert.deepEqual(await evaluate('editor.getDocument()'),original);
  await drag('end','title',.2);
  assert.deepEqual(await order(),['end','title','status','amount']);
  await evaluate('editor.save()');
  await evaluate('reopen()');
  assert.deepEqual(await order(),['end','title','status','amount']);
  const table=await evaluate('editor.getDocument().tables[0]');
  assert.deepEqual(table.fields,original.tables[0].fields);
  assert.deepEqual(table.records,original.tables[0].records);
  assert.deepEqual(table.views.slice(1),original.tables[0].views.slice(1));
  assert.deepEqual(table.views[0].options.hiddenFieldIds,['start']);
  await evaluate('editor.setEditable(false)');
  await drag('amount','title',.2);
  assert.deepEqual(await order(),['end','title','status','amount']);
});

test('grid header drag handles grouped columns by touch and leaves single click editing intact', {skip:!executable,timeout:60000},async t=>{
  const {evaluate,send}=await setup(t);
  await evaluate("(()=>{sample.tables[0].views[0].options.fieldGroups=[{id:'numbers',title:'进展',fieldIds:['status','amount']}];return reopen()})()");
  const point=id=>evaluate(`(()=>{const r=document.querySelector('th[data-field-id="${id}"] [data-action=field-edit]').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
  await send('Emulation.setTouchEmulationEnabled',{enabled:true});
  const from=await point('amount'), to=await point('status');
  await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[from]});
  await send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[to]});
  await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  assert.deepEqual(await evaluate('editor.getDocument().tables[0].views[0].options.fieldGroups[0].fieldIds'),['amount','status']);
  assert.equal(await evaluate("!!document.querySelector('[data-panel-form]')"),false);
  await send('Emulation.setTouchEmulationEnabled',{enabled:false});
  const click=await point('amount');
  for (const type of ['mousePressed','mouseReleased']) await send('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...click});
  assert.equal(await evaluate("!!document.querySelector('[data-panel-form]')"),true);
});

test('task flow creates and edits real links, opens project media, persists and supports reading', { skip: !executable, timeout: 60000 }, async t => {
  const { evaluate, send, shot } = await setup(t);
  await evaluate(`(() => {
    window.projectSession = { project: { id: 'proj', pages: [{ id:'page', title:'产品设计', blocks:[
      { id:'img', type:'image', alt:'立面', url:'https://example.invalid/a.png' },
      { id:'vid', type:'video', caption:'演示', url:'https://example.invalid/demo.mp4' },
      { id:'obj', type:'model', alt:'样机', url:'https://example.invalid/a.obj' }
    ] }], resources:[{id:'render', type:'webgl', title:'材质', content:'void main(){}', language:'glsl'}] } };
    window.q = selector => document.querySelector(selector);
    return reopen(true, {getFlowSession:()=>projectSession});
  })()`);
  const click = selector => evaluate('q(' + JSON.stringify(selector) + ').click()');
  await click('[data-action=view-add]');
  await evaluate("(() => {const f=q('[data-panel-form]'); f.elements.type.value='flow'; f.requestSubmit()})()");
  assert.equal(await evaluate("document.querySelectorAll('[data-task]').length"), 2);
  const point = selector => evaluate(`(() => { const r=q('${selector}').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
  const from = await point('[data-task=a] [data-flow-out]'), to = await point('[data-task=b]');
  const mouse = (type, p, buttons) => send('Input.dispatchMouseEvent', { type, ...p, button:'left', buttons, clickCount:1 });
  await mouse('mousePressed', from, 1);
  await mouse('mouseMoved', to, 1);
  await mouse('mouseReleased', to, 0);
  assert.equal(await evaluate("!!q('[data-from=a][data-to=b]')"), true);
  await evaluate("window.flowId=editor.getDocument().tables[0].views.at(-1).id");
  await evaluate("window.depId=editor.getDocument().tables[0].views.at(-1).options.flowFieldId");
  assert.deepEqual(await evaluate("editor.getDocument().tables[0].records[1].values[depId]"), ['a']);
  await click('[data-task=b] [data-flow-out]');
  await click('[data-task=a] [data-flow-in]');
  assert.match(await evaluate("q('.sd-flow-message').textContent"), /循环依赖/);
  await click('[data-task=a] [data-flow-components]');
  assert.equal(await evaluate("q('.sd-flow-dialog select').options.length"), 5);
  for (const [label, selector] of [['图片','img'],['视频','video'],['渲染预览','[data-webgl-block]'],['模型标注','[data-model-url]']]) {
    await evaluate(`(() => {const s=q('.sd-flow-dialog select'); s.value=[...s.options].find(o=>o.textContent.includes('${label}')).value; s.form.requestSubmit()})()`);
    const ready = await evaluate(`(async () => {for(let i=0;i<100;i++) {if(q('.sd-flow-preview ${selector}')) return true; await new Promise(r=>setTimeout(r,20))}return q('.sd-flow-preview')?.textContent})()`);
    assert.equal(ready, true, label + ' ' + ready);
  }
  await click('[data-dismiss]');
  await shot('task-flow');
  await evaluate('editor.save()');
  await evaluate("editor.selectView('grid')");
  assert.match(await evaluate("q('.sd-grid').textContent"), /前置任务/);
  await click('[data-record-row=b] [data-action=record-link-remove][data-link-remove=a]');
  await evaluate("editor.selectView(flowId)");
  assert.equal(await evaluate("!!q('[data-from=a][data-to=b]')"), false);
  await click('[data-task=a] [data-flow-out]');
  await click('[data-task=b] [data-action=record-detail]');
  assert.equal(await evaluate("!!q('[data-from=a][data-to=b]')"), true);
  const middle = await point('.sd-flow-edge path');
  await mouse('mousePressed', middle, 1);
  await mouse('mouseReleased', middle, 0);
  assert.equal(await evaluate("q('[data-unlink]').hidden"), false);
  await click('[data-unlink]');
  assert.deepEqual(await evaluate('editor.getDocument().tables[0].records[1].values[depId] ?? []'), []);
  await evaluate("reopen(false, {initialViewId:flowId, getFlowSession:()=>projectSession})");
  assert.equal(await evaluate("!!q('[data-from=a][data-to=b]') && !q('[data-flow-out]')"), true);
  await click('[data-task=a] [data-flow-components]');
  assert.equal(await evaluate("document.querySelectorAll('[data-preview]').length"), 4);
  assert.equal(await evaluate("!!q('[data-detach]')"), false);
  await evaluate('editor.destroy()');
  assert.equal(await evaluate("!!q('.sd-flow-dialog')"), false);
  await evaluate('showReader()');
  await evaluate("(() => {const select=q('[data-reader-view]'); select.value=flowId; select.dispatchEvent(new Event('change',{bubbles:true}))})()");
  assert.equal(await evaluate("!!q('#reader [data-from=a][data-to=b]') && !q('#reader [data-flow-out]')"), true);
  await click('#reader [data-scale="1"]');
  assert.equal(await evaluate(`q('#reader [data-scale="0"]').textContent`), '110%');
  await evaluate('readerCleanup()');
});

test('task flow pans small diagrams, keeps the zoom anchor and edits correctly after moving', { skip: !executable, timeout: 30000 }, async t => {
  const { evaluate, send, shot } = await setup(t);
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  await evaluate(`(() => {
    window.q = s => document.querySelector(s);
    const table = sample.tables[0];
    table.fields.push({ id:'dep', type:'recordLink', title:'前置任务', recordLinkSettings:{ tableId:'t', multiple:true } });
    table.records[0].values.title = '整理设计稿';
    table.records[1].values.title = '检查交付范围';
    table.records[1].values.dep = ['a'];
    table.records.push({id:'c', values:{ title:'渲染预览', status:'待办' }});
    table.views.push({ id:'flow', title:'交付流程', type:'flow' });
    return reopen(true, { initialViewId:'flow' });
  })()`);
  const click = selector => evaluate(`q('${selector}').click()`);
  const rect = selector => evaluate(`q('${selector}').getBoundingClientRect().toJSON()`);
  const center = async selector => {
    const box = await rect(selector);
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  };
  const drag = async (from, to) => {
    for (const [type, point] of [['mousePressed', from], ['mouseMoved', to], ['mouseReleased', to]])
      await send('Input.dispatchMouseEvent', { type, ...point, button:'left', buttons:type === 'mouseReleased' ? 0 : 1, clickCount:1 });
  };
  const original = await evaluate('editor.getDocument()');
  assert.equal(await evaluate("getComputedStyle(q('.sd-flow-current')).animationName"), 'sd-flow-forward');
  await click('[data-flow-motion]');
  assert.equal(await evaluate("getComputedStyle(q('.sd-flow-current')).animationName"), 'none');
  const scroll = await rect('.sd-flow-scroll');
  const before = await center('[data-task=a]');
  const start = { x: scroll.left + 200, y: scroll.top + 48 };
  await click('[data-task=b] [data-flow-out]');
  await drag(start, { x: start.x - 115, y: start.y + 52 });
  const moved = await center('[data-task=a]');
  assert.equal(moved.x - before.x, -115);
  assert.equal(moved.y - before.y, 52);
  assert.equal(await evaluate("!!q('[data-task=b].is-source')"), true, 'dragging does not discard the pending dependency');
  await click('[data-cancel-link]');
  await send('Input.dispatchMouseEvent', { type:'mouseWheel', ...moved, deltaX:0, deltaY:-40, modifiers:2 });
  await evaluate(`new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))`);
  const zoomed = await center('[data-task=a]');
  assert.ok(Math.abs(zoomed.x - moved.x) < 2 && Math.abs(zoomed.y - moved.y) < 2);
  assert.ok((await rect('[data-task=a]')).width > 230);
  await click('[data-scale="fit"]');
  assert.deepEqual(await center('[data-task=a]'), before);
  await drag(start, { x: start.x + 75, y: start.y - 22 });
  await click('[data-scale="1"]');
  assert.deepEqual(await evaluate('editor.getDocument()'), original, 'view controls are local');
  const anchored = await center('[data-task=a]');
  await drag(await center('[data-task=b] [data-flow-out]'), await center('[data-task=c]'));
  assert.deepEqual(await evaluate('editor.getDocument().tables[0].records[2].values.dep'), ['b']);
  assert.deepEqual(await center('[data-task=a]'), anchored);
  assert.equal(await evaluate("q('[data-flow-motion]').getAttribute('aria-pressed')"), 'false');
  await click('[data-scale="fit"]');
  await click('[data-flow-motion]');
  await shot('task-flow-controls');
});

test('embedded task flow supports narrow screens, wheel and touch with reduced motion and no writes', { skip: !executable, timeout: 30000 }, async t => {
  const { evaluate, send, shot } = await setup(t);
  await send('Emulation.setDeviceMetricsOverride', { width:390, height:820, deviceScaleFactor:1, mobile:false });
  await send('Emulation.setEmulatedMedia', { features: [{ name:'prefers-reduced-motion', value:'reduce' }] });
  await evaluate(`(() => {
    window.q = s => document.querySelector('#reader ' + s);
    const table = sample.tables[0];
    table.fields.push({ id:'dep', type:'recordLink', title:'前置任务', recordLinkSettings:{ tableId:'t', multiple:true } });
    table.records = Array.from({length:9}, (_, i) => ({ id: 'r'+i,
      values:{ title:'任务 '+(i+1), status: i === 0 ? '完成' : '待办', dep:i ? ['r'+(i-1)] : [] } }));
    table.views.unshift({ id:'flow', title:'交付流程', type:'flow' });
    editor.destroy();
    document.querySelector('#app').hidden = true;
    showReader();
    window.canvasArea = q('.sd-flow-scroll');
  })()`);
  const until = async condition => {
    for (let i = 0; i < 40; i++) {
      if (await evaluate(condition)) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail(condition);
  };
  assert.equal(await evaluate("q('[data-flow-motion]').getAttribute('aria-pressed')"), 'false');
  assert.equal(await evaluate("getComputedStyle(q('.sd-flow-current')).animationName"), 'none');
  assert.equal(await evaluate("!!q('[data-flow-out], [data-flow-in], [data-flow-field]')"), false);
  const area = await evaluate('canvasArea.getBoundingClientRect().toJSON()');
  const p = { x: area.left + 242, y: area.top + 48 };
  const left = await evaluate('canvasArea.scrollLeft');
  await send('Input.dispatchMouseEvent', { type:'mouseWheel', ...p, deltaX:128, deltaY:0 });
  await until('canvasArea.scrollLeft >= ' + (left + 110));
  await send('Input.dispatchMouseEvent', { type:'mouseWheel', ...p, deltaX:0, deltaY:100, modifiers:8 });
  await until('canvasArea.scrollLeft >= ' + (left + 210));
  await evaluate("q('[data-scale=fit]').click()");
  assert.equal(await evaluate("q('[data-task=r8]').getBoundingClientRect().right <= canvasArea.getBoundingClientRect().right"), true);
  assert.equal(await evaluate("q('[data-task=r0]').getBoundingClientRect().left >= canvasArea.getBoundingClientRect().left"), true);
  await evaluate(`q('[data-scale="0"]').click()`);
  await shot('task-flow-mobile');
  await send('Emulation.setTouchEmulationEnabled', { enabled:true });
  const touchStart = await evaluate('canvasArea.scrollLeft');
  for (const [type, touchPoints] of [['touchStart', [p]], ['touchMove', [{...p, x:p.x - 110}]], ['touchEnd', []]])
    await send('Input.dispatchTouchEvent', { type, touchPoints });
  await until('canvasArea.scrollLeft > ' + (touchStart + 30));
  assert.equal(await evaluate('document.documentElement.scrollWidth <= 390 && persisted.length === 0'), true);
  await evaluate('readerCleanup()');
});

test('view picker, disclosure and detail filters keep editable fields and drafts', {skip:!executable,timeout:30000}, async t=>{
  const {evaluate,shot}=await setup(t);
  await evaluate(`(async()=>{
    window.q=s=>document.querySelector(s);
    for(let n=1;n<=3;n++)sample.tables[0].fields.push({id:'extra'+n,title:'备注'+n,type:'text'});
    await reopen();
    editor.selectView('gallery');
  })()`);
  const click=selector=>evaluate('q('+JSON.stringify(selector)+').click()');
  await click('.sd-card-more summary');
  assert.equal(await evaluate("q('.sd-card-more').open"),true);
  await click('.sd-more-tools summary');
  assert.equal(await evaluate("q('.sd-more-tools').open"),true);
  await click('[data-action=view-add]');
  await click('[data-choose-view=flow]');
  assert.equal(await evaluate("q('[data-panel-form]').elements.type.value"),'flow');
  await shot('smart-picker');
  await evaluate("q('[data-panel-form]').requestSubmit()");
  await click('[data-task=a] [data-action=record-detail]');
  const count=()=>evaluate("Array.from(document.querySelectorAll('[data-detail-field]')).filter(el=>el.offsetWidth).length");
  await click('[data-no-empty]');
  assert.equal(await count(),5);
  await click('.sd-history summary');
  assert.equal(await evaluate("q('.sd-history').open"),true);
  await shot('smart-filtered');
  const search=text=>evaluate(`(()=>{const el=q('.sd-detail-tools input');el.value=${JSON.stringify(text)};el.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await search('备注1');
  assert.equal(await count(),1);
  await evaluate(`(()=>{const field=q('.sd-record-detail [data-cell-field=extra1]');field.value='保留输入';field.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await search('');
  assert.equal(await count(),6);
  assert.equal(await evaluate("q('.sd-record-detail [data-cell-field=extra1]').value"),'保留输入');
  await click('[data-action=detail-close]');
  assert.equal(await evaluate("!!q('.sd-record-detail')"),false);
});

test('task flow drags a linked card across the origin at zoom, follows edges, persists, undoes and arranges only linked cards', {skip:!executable,timeout:30000}, async t => {
  const {evaluate,send,shot} = await setup(t);
  await evaluate(`(()=>{
    window.q = s => document.querySelector(s);
    const table = sample.tables[0];
    table.fields.push({id:'dep',type:'recordLink',title:'前置任务',recordLinkSettings:{tableId:'t',multiple:true}});
    table.records[0].values.title='制作模型';
    table.records[1].values.title='检查材质';
    table.records[1].values.dep=['a'];
    table.records.push({id:'c',values:{title:'准备下个任务'}});
    table.views.push({id:'flow',title:'任务关系',type:'flow'});
    return reopen(true,{initialViewId:'flow'});
  })()`);
  const click = s => evaluate(`q('${s}').click()`);
  const point = s => evaluate(`(()=>{const r=q('${s}').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
  const motion = (type,p) => send('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...p,buttons:type==='mouseReleased'?0:1});
  const drag = async (s,x,y,during) => {
    const start = await point(s), end = {x:start.x+x,y:start.y+y};
    await motion('mousePressed',start);
    await motion('mouseMoved',end);
    await during?.();
    await motion('mouseReleased',end);
  };
  const original = await evaluate('editor.getDocument()');
  const path = () => evaluate("q('.sd-flow-edge path').getAttribute('d')");
  const positions = () => evaluate('editor.getDocument().tables[0].views[6].options.flowPositions||[]');
  await click('[data-scale="1"]');
  const a = await point('[data-task=a]');
  const b = await point('[data-task=b]');
  const startPath = await path();
  await drag('[data-task=a] [data-action=record-detail]',-99,-77,async()=>{
    assert.notEqual(await path(),startPath);
    assert.deepEqual(await positions(),[], 'the preview does not write');
  });
  const moved = await point('[data-task=a]'), peer = await point('[data-task=b]');
  assert.ok(Math.abs(moved.x-a.x+99)<1 && Math.abs(moved.y-a.y+77)<1,JSON.stringify({moved,a}));
  assert.ok(Math.abs(b.x-peer.x)<1 && Math.abs(b.y-peer.y)<1);
  assert.equal(await evaluate("!!q('.sd-record-detail:not([hidden])')"),false);
  assert.deepEqual(await positions(),[{recordId:'a',x:-90,y:-70}]);
  const after = await path();
  await drag('[data-task=b] [data-flow-move]',-11,88,async()=>{
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',windowsVirtualKeyCode:27});
    await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',windowsVirtualKeyCode:27});
  });
  assert.equal(await path(),after);
  assert.equal((await positions()).length,1);
  await click('[data-action=undo]');
  assert.deepEqual(await evaluate('editor.getDocument()'),original);
  assert.equal(await path(),startPath);
  await click('[data-action=redo]');
  assert.equal(await path(),after);
  await drag('[data-task=c]',121,22);
  const manual=await positions();
  assert.equal(manual.length,2);
  await evaluate('editor.save()');
  await evaluate("reopen(true,{initialViewId:'flow'})");
  assert.deepEqual(await positions(),manual);
  await shot('task-flow-dragged');
  await click('[data-flow-arrange]');
  assert.deepEqual(await positions(),[manual[1]]);
  assert.equal(await path(),startPath);
  const arranged = await evaluate('editor.getDocument().tables[0]');
  assert.deepEqual(arranged.records,original.tables[0].records);
  assert.deepEqual(arranged.views.slice(0,6),original.tables[0].views.slice(0,6));
  await shot('task-flow-arranged');
  await click('[data-action=undo]');
  assert.deepEqual(await positions(),manual);
  await click('[data-action=redo]');
  assert.deepEqual(await positions(),[manual[1]]);
  await click('[data-flow-arrange]');
  await click('[data-action=undo]');
  assert.deepEqual(await positions(),manual,'arranging an already arranged flow must not add an undo step');
  await drag('[data-task=b]',63,17,async()=>{await evaluate('editor.setEditable(false)');});
  assert.equal(await evaluate("!!q('[data-flow-move],[data-flow-arrange]')"),false);
  assert.deepEqual(await positions(),manual);
});

test('task flow touch and keyboard move the card without opening its controls, and a tap still opens its details', {skip:!executable,timeout:30000},async t=>{
  const {evaluate,send,shot}=await setup(t);
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:810,deviceScaleFactor:1,mobile:false});
  await send('Emulation.setTouchEmulationEnabled',{enabled:true});
  await evaluate(`(()=>{
    window.q=s=>document.querySelector(s);
    sample.tables[0].views.push({id:'flow',title:'制作流程',type:'flow'});
    return reopen(true,{initialViewId:'flow'});
  })()`);
  const center=selector=>evaluate(`(()=>{const r=q('${selector}').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  const positions=()=>evaluate('editor.getDocument().tables[0].views[6].options.flowPositions||[]');
  const first=await center('[data-task=a] [data-flow-move]');
  const touch=(type,p)=>send('Input.dispatchTouchEvent',{type,touchPoints:p?[p]:[]});
  await touch('touchStart',first);
  await touch('touchMove',{x:first.x-50,y:first.y+80});
  await touch('touchEnd');
  await evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
  assert.deepEqual(await positions(),[{recordId:'a',x:-50,y:80}]);
  await evaluate("q('[data-task=a] [data-flow-move]').focus()");
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',windowsVirtualKeyCode:39});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',windowsVirtualKeyCode:39});
  assert.deepEqual(await positions(),[{recordId:'a',x:-42,y:80}]);
  assert.equal(await evaluate("document.activeElement.matches('[data-flow-move]')"),true);
  await shot('task-flow-touch');
  const title=await center('[data-task=a] [data-action=record-detail]');
  await touch('touchStart',title);
  await touch('touchEnd');
  for(let i=0;i<30;i++){
    if(await evaluate("!!q('.sd-record-detail:not([hidden])')"))return;
    await new Promise(resolve=>setTimeout(resolve,25));
  }
  assert.fail('tap did not open task details');
});
