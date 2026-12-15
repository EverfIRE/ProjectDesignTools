import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
const regions = [
  ['110000000000', '北京市'], ['110100000000', '市辖区'], ['110106000000', '丰台区'],
  ['110106101000', '王佐镇'], ['11010610121610000004', '南宫村'],
];
const districtNames = regions.map(([, name]) => name);
const regionResponses = {
  'provinces.json': [regions[0], ['220000000000', '吉林省']],
  'provinces/11.json': Object.fromEntries(regions.slice(0, 3).map(([id], i) => [id, [regions[i + 1]]])),
  'provinces/22.json': { '220000000000': [] },
  'villages/1101.json': { [regions[3][0]]: [regions[4]] },
};

test('address settings, grid, record details and form keep the typed five-level address', { skip: !executable, timeout: 60000 }, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  const requests = [];
  let failVillageOnce = true;
  const requestedRegion = /\/vendor\/address-regions\/(.+)$/;
  cdp.on('Fetch.requestPaused', ({ requestId, request }, session) => {
    if (session !== sessionId) return;
    const filename = new URL(request.url).pathname.match(requestedRegion)?.[1];
    requests.push(filename);
    const unavailable = filename === 'villages/1101.json' && failVillageOnce;
    if (unavailable) failVillageOnce = false;
    const payload = unavailable ? null : regionResponses[filename];
    void send('Fetch.fulfillRequest', {
      requestId, responseCode: unavailable ? 503 : payload ? 200 : 404,
      responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
      body: Buffer.from(JSON.stringify(payload ?? {})).toString('base64'),
    }).catch(() => {});
  });
  await send('Fetch.enable', { patterns: [{ urlPattern: '*/vendor/address-regions/*' }] });
  await send('Page.navigate', { url: host.url });
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression: `(async()=>${expression})()`, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = selector => evaluate(`${find(selector)}.click()`);
  const set = (selector, value) => evaluate(`{
    const input = ${find(selector)};
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }`);
  const waitFor = async expression => {
    for (let i = 0; i < 150; i++) {
      if (await evaluate(`!!(${expression})`)) return;
      await delay(20);
    }
    assert.fail(`Timed out waiting for ${expression}`);
  };
  const picker = 'dialog[data-address-picker][open]';
  const pick = async (level, id) => {
    const select = `${picker} [data-address-level="${level}"]`;
    await waitFor(find(`${select} option[value="${id}"]`));
    await set(select, id);
  };
  const submit = selector => evaluate(`${find(selector)}.requestSubmit()`);
  const save = async () => assert.equal(await evaluate('await editor.save()'), true);
  const field = 'editor.getDocument().tables[0].fields.find(f => f.type === "address")';
  const savedAddress = id => evaluate(`editor.getDocument().tables[0].records.find(r => r.id === ${JSON.stringify(id)}).values[(${field}).id]`);
  const gridA = '#app [data-record-row=a]';

  await waitFor('window.ready');
  await click('[data-action=field-add]');
  await click('[data-field-type-toggle]');
  assert.equal(await evaluate(`!!${find('[data-choose-type=address]')}`), true, 'field picker exposes the address type');
  await click('[data-choose-type=address]');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[name=addressLevel] option')].map(o => o.textContent)`),
    ['省', '省/市', '省/市/区', '省/市/区/街道', '省/市/区/街道/社区']);
  assert.equal(await evaluate(`${find('[name=addressLevel]')}.value`), '3');
  assert.equal(await evaluate(`${find('[name=addressDetailed]')}.checked`), true);
  assert.equal(await evaluate(`${find('[data-default-setting]')}.hidden`), true);
  await set('[name=addressLevel]', '5');
  await set('[data-panel-form] [name=title]', '收件地址');
  await submit('[data-panel-form]');
  await waitFor(find(`${gridA} [data-address-open]`));

  await click(`${gridA} [data-address-open]`);
  await pick(0, regions[0][0]);
  await click(`${picker} [data-address-confirm]`);
  assert.match(await evaluate(`${find(`${picker} [data-address-error]`)}.textContent`), /选择|层级/);
  for (const [i, [id]] of regions.slice(0, 4).entries()) if (i) await pick(i, id);
  const retry = `${picker} [data-address-retry]:not([hidden])`;
  await waitFor(find(retry));
  assert.match(await evaluate(`${find(`${picker} [data-address-status]`)}.textContent`), /加载失败/);
  await click(retry);
  await pick(4, regions[4][0]);
  await click(`${picker} [data-address-confirm]`);
  assert.match(await evaluate(`${find(`${picker} [data-address-error]`)}.textContent`), /详细地址/);
  await set(`${picker} [data-address-detail]`, '一号楼');
  assert.equal(await evaluate(`${find(`${gridA} [data-address-value]`)}.value`), '');
  await click(`${picker} [data-address-confirm]`);
  await save();
  assert.deepEqual(await savedAddress('a'), { districts: districtNames, detail: '一号楼' });
  assert.equal(requests.filter(path => path === 'villages/1101.json').length, 2);

  await evaluate(`{
    window.addressDismisses = 0;
    await reopen(true, { onAddressPickerDismiss: () => addressDismisses++ });
    ${find('[data-action=find]')}.click();
  }`);
  const searchWhileEditing = (query, detail) => evaluate(`{
    const search = ${find('[data-record-search]')};
    search.value = ${JSON.stringify(query)};
    search.dispatchEvent(new Event('input', { bubbles: true }));
    ${find(`${gridA} [data-address-open]`)}.click();
    const input = ${find(`${picker} [data-address-detail]`)};
    input.value = ${JSON.stringify(detail)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 250));
    return ${find(`${picker} [data-address-detail]`)}?.value ?? null;
  }`);
  assert.equal(await searchWhileEditing('第一条', '尚未确认'), '尚未确认');
  assert.equal(await evaluate('editor.hasOpenAddressPicker()'), true);
  assert.equal(await evaluate('addressDismisses'), 0);
  assert.deepEqual(await savedAddress('a'), { districts: districtNames, detail: '一号楼' });
  await click(`${picker} [data-address-cancel]`);
  await waitFor(`!${find('#app [data-record-row=b]')}`);
  assert.equal(await evaluate('addressDismisses'), 1);
  assert.deepEqual(await savedAddress('a'), { districts: districtNames, detail: '一号楼' });
  assert.equal(await searchWhileEditing('第二条', '确认后地址'), '确认后地址');
  await click(`${picker} [data-address-confirm]`);
  await waitFor(`!${find(gridA)} && ${find('#app [data-record-row=b]')}`);
  assert.equal(await evaluate('editor.hasOpenAddressPicker()'), false);
  assert.equal(await evaluate('addressDismisses'), 2);
  assert.deepEqual(await savedAddress('a'), { districts: districtNames, detail: '确认后地址' });
  await click('[data-action=search-clear]');
  await click(`${gridA} [data-address-open]`);
  await evaluate('editor.setEditable(false)');
  assert.equal(await evaluate('editor.hasOpenAddressPicker()'), false);
  assert.equal(await evaluate('addressDismisses'), 2, 'permission revocation is not a user dismissal');
  await evaluate('editor.setEditable(true)');

  await click(`${gridA} [data-address-open]`);
  await pick(0, '220000000000');
  await waitFor(`${find(`${picker} [data-address-status]`)}?.textContent.includes('暂无')`);
  await click(`${picker} [data-address-cancel]`);
  assert.equal(await evaluate(`${find(`${gridA} [data-address-display]`)}.textContent.includes('确认后地址')`), true);
  await click(`${gridA} [data-action=record-menu]`);
  await click('[data-action=record-detail][data-record-id=a]');
  await waitFor(find('.sd-record-detail [data-address-open]'));
  await click('.sd-record-detail [data-address-open]');
  await set(`${picker} [data-address-detail]`, '二号楼');
  await click(`${picker} [data-address-confirm]`);
  await save();
  assert.deepEqual(await savedAddress('a'), { districts: districtNames, detail: '二号楼' });
  await click('[data-action=detail-close]');

  await evaluate(`{
    Object.defineProperty(navigator, 'clipboard', { configurable: true,
      value: { writeText: async text => { window.addressTsv = text; } } });
  }`);
  await click(`${gridA} [data-action=record-menu]`);
  await click('[data-panel-form] [data-action=record-copy]');
  const exportedAddress = `${districtNames.join('')} 二号楼`;
  const tsv = await evaluate('window.addressTsv');
  assert.ok(tsv.split('\t').includes(exportedAddress));
  assert.doesNotMatch(tsv, /\[object Object\]/);
  await evaluate(`{
    const createUrl = URL.createObjectURL;
    const clickLink = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = blob => { window.addressCsv = blob.text(); return createUrl.call(URL, blob); };
    HTMLAnchorElement.prototype.click = () => {};
    ${find('[data-action=export]')}.click();
    ${find('[data-action=export-csv]')}.click();
    URL.createObjectURL = createUrl;
    HTMLAnchorElement.prototype.click = clickLink;
  }`);
  const csv = await evaluate('await window.addressCsv');
  assert.ok(csv.includes(`"${exportedAddress}"`));
  assert.doesNotMatch(csv, /\[object Object\]/);
  await click('[data-action=panel-cancel]');

  const fieldId = await evaluate(`(${field}).id`);
  await click(`[data-action=field-edit][data-field-id="${fieldId}"]`);
  await click('[name=addressUsePreset]');
  await click('[data-address-preset] [data-address-open]');
  for (const [i, [id]] of regions.slice(0, 3).entries()) await pick(i, id);
  await click(`${picker} [data-address-confirm]`);
  await submit('[data-panel-form]');
  await waitFor(`(${field}).addressSettings.usePreset`);
  assert.deepEqual(await evaluate(`(${field}).addressSettings`), {
    level: 5, detailed: true, usePreset: true, preset: { districts: districtNames.slice(0, 3) },
  });
  await click('[data-select-view=form]');
  await click('[data-record-form] [data-address-open]');
  await waitFor(`${find(`${picker} [data-address-level="2"]`)}.value === '110106000000'`);
  assert.equal(await evaluate(`${find(`${picker} [data-address-level="0"]`)}.disabled`), true);
  await pick(3, regions[3][0]);
  await pick(4, regions[4][0]);
  await set(`${picker} [data-address-detail]`, '表单门牌');
  await click(`${picker} [data-address-confirm]`);
  await set('[data-record-form] [data-form-field=title]', '表单新增');
  await submit('[data-record-form]');
  await save();
  const newId = await evaluate('editor.getDocument().tables[0].records.find(r => r.values.title === "表单新增").id');
  assert.deepEqual(await savedAddress(newId), { districts: districtNames, detail: '表单门牌' });

  const historical = { districts: [...districtNames.slice(0, 4), '历史社区'], detail: '旧房号' };
  await evaluate(`{
    sample.tables[0].records.find(r => r.id === 'b').values[${JSON.stringify(fieldId)}] = ${JSON.stringify(historical)};
    await reopen();
  }`);
  await click('#app [data-record-row=b] [data-address-open]');
  await waitFor(`${find(`${picker} [data-address-status]`)}?.textContent.includes('历史地区')`);
  await click(`${picker} [data-address-cancel]`);
  assert.deepEqual(await savedAddress('b'), historical);
  await click('#app [data-record-row=b] [data-address-open]');
  await waitFor(`${find(`${picker} [data-address-status]`)}?.textContent.includes('历史地区')`);
  await set(`${picker} [data-address-detail]`, '更新门牌');
  await click(`${picker} [data-address-confirm]`);
  await save();
  assert.deepEqual(await savedAddress('b'), { districts: historical.districts, detail: '更新门牌' });
  await click('#app [data-record-row=b] [data-address-open]');
  await click(`${picker} [data-address-clear]`);
  assert.equal(await evaluate(`${find('#app [data-record-row=b] [data-address-value]')}.value.includes('历史社区')`), true);
  await click(`${picker} [data-address-confirm]`);
  await save();
  assert.equal(await savedAddress('b'), null);

  await evaluate('{ showReader(); await readerCleanup.ready; }');
  await waitFor(find('#reader [data-address-display]'));
  assert.match(await evaluate(`${find('#reader [data-address-display]')}.textContent`), /南宫村.*二号楼/);
  assert.equal(await evaluate(`!!${find('#reader [data-address-open]')}`), false);
  await click('#reader [data-record-row=a] [data-action=record-detail]:has([data-address-display])');
  assert.match(await evaluate(`${find('#reader .sd-reader-detail [data-address-display]')}.textContent`), /南宫村.*二号楼/);
  assert.equal(await evaluate(`!!${find('#reader .sd-reader-detail [data-address-open]')}`), false);

  const fullPreset = { districts: ['旧省', '旧市', '旧区', '旧街道', '旧社区'] };
  await evaluate(`{
    const field = sample.tables[0].fields.find(f => f.type === 'address');
    field.addressSettings.preset = ${JSON.stringify(fullPreset)};
    await reopen();
  }`);
  await click('[data-select-view=form]');
  const beforeFullPreset = requests.length;
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 440, deviceScaleFactor: 1, mobile: false });
  await click('[data-record-form] [data-address-open]');
  assert.deepEqual(await evaluate(`[...${find(picker)}.querySelectorAll('[data-address-level]')].map(s => [s.selectedOptions[0].textContent, s.disabled])`),
    fullPreset.districts.map(name => [name, true]));
  assert.equal(await evaluate(`${find(`${picker} [data-address-status]`)}.textContent`), '');
  assert.equal(await evaluate(`{
    const { left, right, top, bottom } = ${find(picker)}.getBoundingClientRect();
    return left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight;
  }`), true);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await waitFor(`!${find(picker)}`);
  assert.equal(await evaluate(`${find('[data-record-form] [data-address-value]')}.value`), '');
  await click('[data-record-form] [data-address-open]');
  await set(`${picker} [data-address-detail]`, '仅填写详址');
  await click(`${picker} [data-address-confirm]`);
  assert.equal(requests.length, beforeFullPreset);
  assert.deepEqual(JSON.parse(await evaluate(`${find('[data-record-form] [data-address-value]')}.value`)),
    { ...fullPreset, detail: '仅填写详址' });

  const hiddenPresetDetail = '源预设的详址';
  await evaluate(`{
    const field = sample.tables[0].fields.find(f => f.type === 'address');
    field.addressSettings.detailed = false;
    field.addressSettings.preset.detail = ${JSON.stringify(hiddenPresetDetail)};
    await reopen();
  }`);
  await click('[data-select-view=form]');
  assert.deepEqual(JSON.parse(await evaluate(`${find('[data-record-form] [data-address-value]')}.value`)), fullPreset);
  await click('[data-record-form] [data-address-open]');
  assert.equal(await evaluate(`!!${find(`${picker} [data-address-detail]`)}`), false);
  await click(`${picker} [data-address-cancel]`);
  await set('[data-record-form] [data-form-field=title]', '仅预设地址');
  await submit('[data-record-form]');
  await save();
  const presetRecord = await evaluate('editor.getDocument().tables[0].records.find(r => r.values.title === "仅预设地址").id');
  assert.deepEqual(await savedAddress(presetRecord), fullPreset);

  await click('[data-select-view=grid]');
  await click('#app [data-record-row=b] [data-address-open]');
  await click(`${picker} [data-address-confirm]`);
  await save();
  assert.deepEqual(await savedAddress('b'), fullPreset, 'confirming an empty cell must not write a hidden preset detail');
  await click(`[data-action=field-edit][data-field-id="${fieldId}"]`);
  await set('[name=addressLevel]', '3');
  assert.match(await evaluate(`${find('[data-address-preset-level-note]:not([hidden])')}.textContent`), /重新选择/);
  await submit('[data-panel-form]');
  await waitFor(`${find('[data-panel-error]')}.textContent.includes('预设地区')`);
  await click('[name=addressUsePreset]');
  assert.equal(await evaluate(`${find('[data-address-preset-level-note]')}.hidden`), true);
  await submit('[data-panel-form]');
  await waitFor(`(${field}).addressSettings.level === 3`);
  assert.deepEqual(await evaluate(`(${field}).addressSettings`), {
    level: 3, detailed: false, usePreset: false, preset: { ...fullPreset, detail: hiddenPresetDetail },
  });
  assert.deepEqual(await savedAddress(presetRecord), fullPreset);

  await evaluate(`{
    await editor.save();
    sample.tables[0].fields.push({ id: 'supplier', title: '供应商', type: 'recordLink',
      recordLinkSettings: { tableId: 'catalog', multiple: false } });
    sample.tables.push({ id: 'catalog', title: '供应商目录', fields: [
      { id: 'name', title: '名称', type: 'text', required: true },
      { id: 'address', title: '地址', type: 'address', addressSettings: { level: 5, detailed: true,
        usePreset: true, preset: ${JSON.stringify(fullPreset)} } },
    ], records: [], views: [{ id: 'catalog_grid', title: '目录', type: 'grid' }] });
    await reopen();
  }`);
  await click(`${gridA} [data-action=record-link-pick]`);
  await click('[data-record-link-add-record]');
  const createDialog = '[data-record-link-create-dialog][open]';
  await click(`${createDialog} [data-address-open]`);
  await set(`${createDialog} ${picker} [data-address-detail]`, '供应商门牌');
  await click(`${createDialog} ${picker} [data-address-confirm]`);
  assert.equal(await evaluate('editor.getDocument().tables[1].records.length'), 0);
  await set(`${createDialog} [data-record-create-field=name]`, '供应商甲');
  await submit(`${createDialog} > form`);
  assert.deepEqual(await evaluate('editor.getDocument().tables[1].records[0].values'),
    { name: '供应商甲', address: { ...fullPreset, detail: '供应商门牌' } });
});
