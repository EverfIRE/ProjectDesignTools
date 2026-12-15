import test from 'node:test';
import assert from 'node:assert/strict';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
async function openEditor(t) {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const evaluate = async code => {
    const result = await cdp.send('Runtime.evaluate', {
      expression: `(async () => {${code}})()`, awaitPromise: true, returnByValue: true,
    }, sessionId);
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  await cdp.send('Page.navigate', { url: host.url }, sessionId);
  for (let i = 0; i < 100 && !await evaluate('return window.ready'); i++) await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(await evaluate('return window.ready'), true);
  return evaluate;
}

test('person expansion confirms single contact mode and leaves both settings intact when canceled', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openEditor(t);
  const result = await evaluate(`
    const { readSmartFieldSettings } = await import('/smart-document-field-settings.js');
    const find = selector => document.querySelector(selector);
    const click = selector => find(selector)?.click();
    const open = async type => {
      click('#app [data-action=field-add]');
      for (let attempt = 0; attempt < 100 && !find('[data-field-type-toggle]'); attempt++) await new Promise(resolve => setTimeout(resolve, 15));
      click('[data-field-type-toggle]');
      click('[data-choose-type=' + type + ']');
      return find('[data-panel-form]');
    };
    const contact = await open('contact');
    const toggle = contact.elements.personInfoEnabled;
    if (!toggle) return null;
    const labels = () => [...contact.querySelectorAll('[name=personInfoPart]')].map(control => [control.closest('label').textContent.trim(),control.checked]);
    const contents = () => find('[data-person-info-content]');
    const initial = [toggle.checked, contact.elements.multipleContacts.checked, contents().hidden];
    toggle.click();
    const confirmation = find('[data-person-info-confirm-dialog]');
    const prompted = [confirmation.open,contact.elements.multipleContacts.checked,contents().hidden];
    click('[data-person-info-cancel]');
    const canceled = [confirmation.open,toggle.checked,contact.elements.multipleContacts.checked];
    toggle.click();
    click('[data-person-info-confirm]');
    const enabled = [toggle.checked,contact.elements.multipleContacts.checked,contact.elements.multipleContacts.disabled,contents().hidden,labels(),contents().textContent.includes('数据来源于 WPS 协作')];
    click('[name=personInfoPart][value=department]');
    click('[name=personInfoPart][value=email]');
    contact.elements.title.value = '联系人';
    const table = editor.getDocument().tables[0];
    const saved = readSmartFieldSettings(contact,table,[table]);
    click('[data-panel-form] footer [data-action=panel-cancel]');
    const creator = await open('createdBy');
    creator.elements.personInfoEnabled.click();
    const creatorEnabled = [find('[data-person-info-confirm-dialog]').open,find('[data-person-info-content]').hidden,[...creator.querySelectorAll('[name=personInfoPart]:checked')].length];
    return {initial,prompted,canceled,enabled,personInfoSettings:saved.personInfoSettings,multiple:saved.multipleContacts,creatorEnabled};
  `);
  assert.deepEqual(result, {
    initial: [false,true,true], prompted:[true,true,true], canceled:[false,false,true],
    enabled: [true,false,true,false,[['部门',false],['直属领导',false],['企业邮箱',false],['工号',false]],true],
    personInfoSettings:{parts:['department','email']}, multiple:false, creatorEnabled:[false,false,0],
  });
});

test('person expansion preserves its chosen fields and shows the generated column’s source on reopen', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openEditor(t);
  const result = await evaluate(`
    const find = selector => document.querySelector(selector);
    const click = selector => find(selector)?.click();
    const panel = () => find('[data-panel-form]');
    const edit = async id => {
      click('thead [data-action=field-edit][data-field-id=' + id + ']');
      for (let attempt = 0; attempt < 100 && !panel(); attempt++) await new Promise(resolve => setTimeout(resolve, 15));
      return panel();
    };
    const submit = async () => {
      panel().requestSubmit();
      for (let attempt = 0; attempt < 100 && panel() && !find('[data-panel-error]').textContent; attempt++) await new Promise(resolve => setTimeout(resolve, 15));
      if (panel()) throw Error(find('[data-panel-error]').textContent || '设置未关闭');
    };
    const table = sample.tables[0];
    table.fields.push({id:'owner',title:'负责人',type:'contact',multipleContacts:false});
    await reopen();
    (await edit('owner')).elements.personInfoEnabled.click();
    click('[name=personInfoPart][value=email]');
    await submit();
    if (!await editor.save()) throw Error('未保存');
    await reopen();
    const fields = editor.getDocument().tables[0].fields;
    const output = fields.find(field => field.type === 'personInfoResult');
    const reopenedOwner = await edit('owner');
    const parts = [...reopenedOwner.querySelectorAll('[name=personInfoPart]:checked')].map(input=>input.value);
    click('[data-panel-form] footer [data-action=panel-cancel]');
    const outputPanel = await edit(output.id);
    const locked = outputPanel.querySelector('[data-field-type-toggle]').disabled;
    const label = outputPanel.querySelector('[data-field-type-toggle] span:nth-child(2)').textContent.trim();
    const source = outputPanel.textContent.includes('数据来源于「负责人」对应的 WPS 协作成员');
    click('[data-panel-form] footer [data-action=panel-cancel]');
    (await edit('owner')).elements.personInfoEnabled.click();
    await submit();
    const after = editor.getDocument().tables[0].fields;
    return {parts, locked, label, source, output:output.personInfoOutputSettings,
      disabled:!after.find(field=>field.id==='owner').personInfoSettings && !after.some(field=>field.type==='personInfoResult')};
  `);
  assert.deepEqual(result, { parts:['email'], locked:true, label:'文本', source:true,
    output:{sourceFieldId:'owner',part:'email'}, disabled:true });
});

test('field type menu groups the button with business fields and orders supported types as shown in WPS', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openEditor(t);
  const groups = await evaluate(`
    document.querySelector('#app [data-action=field-add]').click();
    for (let attempt = 0; attempt < 100 && !document.querySelector('[data-field-type-toggle]'); attempt++) await new Promise(resolve => setTimeout(resolve, 15));
    document.querySelector('[data-field-type-toggle]').click();
    return Object.fromEntries([...document.querySelectorAll('[data-type-group]')].map(section => [
      section.querySelector('h4').textContent,
      [...section.querySelectorAll('[data-choose-type]')].map(button => button.dataset.chooseType),
    ]));
  `);
  assert.deepEqual(Object.keys(groups), ['精选', '基础', '业务', '高级']);
  assert.deepEqual(groups['精选'], ['accumulation', 'duplicateMark', 'dateInterval']);
  assert.deepEqual(groups['基础'], ['text', 'richText', 'number', 'attachment', 'select', 'multiSelect', 'date', 'time', 'contact', 'parentRecord']);
  assert.deepEqual(groups['业务'], ['idCard', 'phone', 'address', 'email', 'progress', 'rating', 'percent', 'currency', 'url', 'button', 'checkbox', 'cascade', 'barcode', 'department', 'signature', 'formula']);
  assert.deepEqual(groups['高级'], ['recordLinkBoth', 'recordLink', 'lookup', 'statistic', 'createdBy', 'updatedBy', 'createdAt', 'updatedAt', 'numbering', 'automation']);
  const rating = await evaluate(`
    const item = document.querySelector('[data-choose-type=rating]');
    const label = item.textContent.trim().replace(/^[^\\p{Script=Han}]+/u, '');
    item.click();
    const count = document.querySelector('select[name=ratingMaximum]');
    return [label, count.closest('label').firstChild.textContent.trim(), count.value,
      [...count.options].map(option => option.value)];
  `);
  assert.deepEqual(rating, ['评分', '评分数量', '5', ['5', '4', '3', '2', '1']]);
  const button = await evaluate(`
    document.querySelector('[data-field-type-toggle]').click();
    const search = document.querySelector('[data-type-search]');
    search.value = '按钮';
    search.dispatchEvent(new InputEvent('input', { bubbles: true }));
    const visible = [...document.querySelectorAll('[data-choose-type]')].filter(option => option.offsetWidth > 0);
    visible[0].click();
    return [visible.map(option => option.dataset.chooseType), document.querySelector('[data-button-settings]').hidden];
  `);
  assert.deepEqual(button, [['button'], false]);
});

test('each retained field card opens a fresh settings panel without creating a field', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openEditor(t);
  const result = await evaluate(`
    const find = selector => document.querySelector(selector);
    const wait = async read => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const item = read();
        if (item) return item;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw Error('字段设置未就绪');
    };
    async function openCenter() {
      find('#app [data-action=field-add]').click();
      const open = await wait(() => find('[data-field-center-toggle]'));
      open.click();
      return await wait(() => find('.sd-panel[data-field-center-open]'));
    }
    async function closeField() {
      find('[data-panel-form] footer [data-action=panel-cancel]').click();
      await wait(() => !find('[data-panel-form]'));
    }
    const first = await openCenter();
    const scope = [...first.querySelectorAll('[data-field-center-type]')].filter(card => card.getClientRects().length)
      .map(card => ({ type:card.dataset.fieldCenterType, label:card.querySelector('strong').textContent }));
    scope.push({type:'longText', label:'长文本', search:true});
    find('[data-field-center-back]').click();
    await closeField();
    const before = JSON.stringify(editor.getDocument());
    const observations = [];
    for (const {type, label, search} of scope) {
      const center = await openCenter();
      if (search) {
        const input = center.querySelector('[data-field-center-search]');
        input.value = label;
        input.dispatchEvent(new Event('input', { bubbles:true }));
      }
      const card = [...center.querySelectorAll('[data-field-center-type=' + type + ']')].find(button => button.getClientRects().length);
      if (!card) throw Error('缺少字段卡片 ' + label);
      card.click();
      const form = await wait(() => !center.hasAttribute('data-field-center-open') && find('[data-panel-form]'));
      const controls = [...form.querySelectorAll('.sd-panel-body input, .sd-panel-body select, .sd-panel-body textarea, .sd-panel-body button')]
        .filter(control => !control.disabled && control.type !== 'hidden' && control.getClientRects().length).length;
      observations.push({type, label, opened:form.elements.type.value, controls});
      await closeField();
    }
    return { observations, unchanged:JSON.stringify(editor.getDocument()) === before && !editor.isDirty() };
  `);
  assert.equal(result.observations.length, 56);
  assert.deepEqual(result.observations.map(({ label }) => label), [
    '文本', '富文本', '数字', '图片和附件', '单选项', '多选项', '日期', '时间', '联系人', '父记录',
    '身份证', '电话', '地址', '邮箱', '进度', '评分', '百分比', '货币', '超链接', '按钮', '复选框', '级联选项', '条码', '部门', '签名', '公式',
    '双向关联', '单向关联', '查找引用', '统计', '创建人', '最后修改人', '创建时间', '最后修改时间', '编号', '自动任务',
    '图片水印', '平均分计算', '字段对比', '查找替换', '数字单位转换', '电话号码格式化', '日期解析', '环比增长率', '字段计数',
    '数据累加', '标记重复值', '年度第几周', '日期转换', '单词大小写转换', '月度第几周', '数字转汉字',
    '时间间隔计算', '倒数日', '进度追踪', '长文本',
  ]);
  for (const {type, label, opened, controls} of result.observations) {
    assert.equal(opened, type === 'imageWatermark' ? 'attachment' : type, label);
    assert.ok(controls > 0, label);
  }
  assert.equal(result.unchanged, true);
});

test('text field defaults use single-line input and preserve saved multiline defaults', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openEditor(t);
  await evaluate(`
    window.openTextSettings = async () => {
      document.querySelector('#app [data-action=field-edit][data-field-id=title]').click();
      for (let attempt = 0; attempt < 100 && !document.querySelector('[data-panel-form]'); attempt++) await new Promise(resolve => setTimeout(resolve, 15));
      return document.querySelector('[data-panel-form]');
    };
  `);
  assert.equal(await evaluate('return (await openTextSettings()).elements.defaultValue.type'), 'text');
  await evaluate(`
    const form = document.querySelector('[data-panel-form]');
    form.elements.defaultValue.value = '新默认值';
    form.requestSubmit();
  `);
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate('return persisted.at(-1).tables[0].fields[0].defaultValue'), '新默认值');
  const original = '原第一行\n原第二行';
  assert.deepEqual(await evaluate(`
    sample.tables[0].fields[0].defaultValue = ${JSON.stringify(original)};
    await reopen();
    const form = await openTextSettings();
    const control = form.elements.defaultValue;
    form.elements.title.value = '旧名称的调整';
    form.requestSubmit();
    return [control.type, control.value];
  `), ['textarea', original]);
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate('const {title, defaultValue} = persisted.at(-1).tables[0].fields[0]; return [title, defaultValue]'), ['旧名称的调整', original]);
});

test('native field formats show in the editable grid across blur, save and reopen', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openEditor(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.find(field => field.id === 'amount').numberFormat = { decimalPlaces: 2, useGrouping: true };
    table.fields.find(field => field.id === 'start').dateFormat = { pattern: 'YYYY/MM/DD', showWeekday: true };
    table.records[0].values.amount = 1234.5678;
    window.cell = id => document.querySelector('[data-cell-record=a][data-cell-field='+id+']');
    window.paint = id => cell(id).parentElement.querySelector('.sd-formatted-paint');
    window.edit = (id, value) => {
      const input = cell(id);
      input.focus();
      input.value = value;
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
      input.blur();
    };
    await reopen();
  `);
  assert.equal(await evaluate("return paint('amount').textContent"), '1,234.57');
  assert.equal(await evaluate("return paint('start').textContent"), '2026/11/06 星期五');
  assert.equal(await evaluate("return getComputedStyle(cell('amount')).opacity"), '0');
  assert.deepEqual(await evaluate("cell('amount').focus(); return [cell('amount').value, getComputedStyle(cell('amount')).opacity]"), ['1234.5678', '1']);

  await evaluate("edit('amount', 'invalid')");
  assert.deepEqual(await evaluate("return [cell('amount').value, getComputedStyle(paint('amount')).visibility]"), ['invalid', 'hidden']);
  assert.equal(await evaluate('return await editor.save()'), false);
  assert.equal(await evaluate('return persisted.length'), 0);

  await evaluate("edit('amount', '-1098.321'); edit('start', '2026-11-08')");
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate('return persisted.at(-1).tables[0].records[0].values'), {
    title: '第一条', status: '待办', amount: -1098.321, start: '2026-11-08', end: '2026-11-08',
  });
  await evaluate('await reopen(); showReader()');
  assert.equal(await evaluate("return paint('amount').textContent"), '-1,098.32');
  assert.equal(await evaluate("return paint('start').textContent"), '2026/11/08 星期日');
  assert.match(await evaluate("return document.querySelector('#reader [data-record-row=a]').textContent"), /-1,098\.32.*2026\/11\/08 星期日/);
});

test('last modification settings use a field dropdown and persist the chosen format and scope', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openEditor(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.push({id:'modified', title:'最后修改时间', type:'updatedAt', timeFormat:'h:mm:ss AM/PM'}, {id:'editor', title:'最后修改人', type:'updatedBy'});
    table.records[0].updatedAt = '2026-11-21T16:01:25.000Z';
    table.records[0].updatedBy = '原编辑者';
    await reopen();
    window.fieldForm = () => document.querySelector('[data-panel-form]');
    window.openMetadata = async id => {
      document.querySelector('thead [data-action=field-edit][data-field-id='+id+']').click();
      for (let attempt = 0; attempt < 100 && !fieldForm(); attempt++) await new Promise(resolve => setTimeout(resolve, 15));
    };
    window.set = (name, value) => {
      const control = fieldForm().elements[name];
      if (control.type === 'checkbox') control.checked = value; else control.value = value;
      control.dispatchEvent(new Event('input', { bubbles: true }));
    };
    window.trackTitle = () => {
      set('metadataScope', 'specified');
      fieldForm().querySelector('[data-metadata-picker]').click();
      fieldForm().querySelector('[data-metadata-option=title]').click();
    };
    await openMetadata('modified');
  `);
  assert.deepEqual(await evaluate("return [...fieldForm().elements.metadataScope.options].map(option => option.textContent)"), ['所有字段','指定字段']);
  assert.equal(await evaluate("return fieldForm().elements.metadataDatePattern.querySelectorAll(':scope > option').length"), 5);
  assert.deepEqual(await evaluate("const form = fieldForm(); return [form.elements.metadataDatePattern.value, form.elements.metadataShowTime.closest('label').hidden, document.querySelector('[data-record-row=a]').textContent.includes('12:01:25 AM')]"), ['h:mm:ss AM/PM', true, true]);
  assert.equal(await evaluate("return fieldForm().elements.dateWeekday.closest('[hidden]') !== null"), true);
  await evaluate("trackTitle(); fieldForm().querySelector('[data-metadata-option=amount]').click()");
  assert.deepEqual(await evaluate("return [...fieldForm().querySelectorAll('[data-metadata-remove]')].map(button => button.dataset.metadataRemove)"), ['title', 'amount']);
  await evaluate("fieldForm().querySelector('[data-metadata-remove=amount]').click(); set('metadataDatePattern', 'MM/DD')");
  assert.equal(await evaluate("return fieldForm().elements.metadataShowTime.closest('label').hidden"), false);
  await evaluate("set('metadataShowTime', false); fieldForm().requestSubmit()");
  await evaluate("await openMetadata('editor'); trackTitle(); fieldForm().requestSubmit()");
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate("return persisted.at(-1).tables[0].fields.slice(-2).map(f => [f.trackedFieldIds, f.dateFormat ?? null, f.timeFormat ?? null])"), [[['title'], {pattern:'MM/DD'}, null],[['title'], null, null]]);
  await evaluate(`
    await reopen();
    await openMetadata('modified');
    window.track = () => fieldForm().querySelector('[data-metadata-remove=title]')?.getAttribute('aria-label');
  `);
  assert.deepEqual(await evaluate("return [fieldForm().elements.metadataScope.value, track(), fieldForm().elements.metadataDatePattern.value, fieldForm().elements.metadataShowTime.checked]"), ['specified', '移除任务', 'MM/DD', false]);
  await evaluate(`
    await reopen();
    const input = document.querySelector('[data-cell-record=a][data-cell-field=title]');
    input.value = '修改标题';
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
  `);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.match(await evaluate("return document.querySelector('#reader [data-record-row=a]').textContent"), /\d{2}\/\d{2}.*测试者/);
  assert.equal(await evaluate("return document.querySelector('[data-cell-record=a][data-cell-field=modified]')"), null);
});

test('creator and modifier show avatars in live views and copy or export readable names', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openEditor(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.push({id:'creator', title:'创建人', type:'createdBy'}, {id:'modifier', title:'最后修改人', type:'updatedBy'});
    table.records[0].createdBy = '旧创建者';
    await reopen();
  `);
  assert.equal(await evaluate(`return document.querySelector('[data-record-row=a] .sd-contact-person')?.textContent`), '旧创建者');
  await evaluate(`
    const [first, second] = sample.tables[0].records;
    first.createdBy = { id:'source_1', name:'创建 <同事>', avatarUrl:location.origin+'/assets/knowledge-overview.png' };
    first.updatedBy = { id:'source_2', name:'修改同事', avatarUrl:location.origin+'/missing-test-portrait.png' };
    second.createdBy = '旧创建者';
    second.updatedBy = { id:'anonymous_id' };
    await reopen();
    window.click = selector => document.querySelector(selector).click();
    window.person = (selector, index) => document.querySelectorAll(selector + ' .sd-contact-person')[index];
    for (let i = 0; i < 100 && !person('[data-record-row=a]', 0)?.querySelector('[data-contact-avatar-loaded]'); i++) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  `);
  assert.deepEqual(await evaluate(`return [...document.querySelectorAll('[data-record-row=a] .sd-contact-person')].map(p => [p.textContent, !!p.querySelector('[data-contact-avatar-loaded]'), p.querySelector('.sd-contact-avatar').dataset.contactInitial])`),
    [['创建 <同事>', true, '创'], ['修改同事', false, '修']]);
  assert.deepEqual(await evaluate(`return [...document.querySelectorAll('[data-record-row=b] .sd-contact-person')].map(p => p.textContent)`), ['旧创建者', 'anonymous_id']);
  assert.match(await evaluate(`return person('[data-record-row=a]', 0).closest('button').getAttribute('aria-description')`), /系统自动填充，不支持编辑/);
  await evaluate(`click('[data-record-row=a] [data-action=record-menu]'); click('[data-panel-form] [data-action=record-detail]');`);
  assert.deepEqual(await evaluate(`return [...document.querySelectorAll('.sd-record-detail output .sd-contact-person')].map(p => p.textContent)`), ['创建 <同事>', '修改同事']);
  assert.match(await evaluate(`return document.querySelector('.sd-record-detail dl').textContent`), /创建 <同事> \/ 修改同事/);
  assert.deepEqual(await evaluate(`return [...document.querySelectorAll('.sd-record-detail input')].map(p => p.dataset.cellField).filter(id => id === 'creator' || id === 'modifier')`), []);
  await evaluate(`
    click('[data-action=detail-close]');
    Object.defineProperty(navigator, 'clipboard', { configurable:true, value:{ writeText:async text => { window.tsv = text; } } });
    click('[data-record-row=a] [data-action=record-menu]');
    click('[data-panel-form] [data-action=record-copy]');
  `);
  assert.match(await evaluate('return window.tsv'), /\t创建 <同事>\t修改同事$/);
  await evaluate(`
    const originalUrl = URL.createObjectURL;
    URL.createObjectURL = blob => { window.csv = blob.text(); return originalUrl.call(URL, blob); };
    HTMLAnchorElement.prototype.click = () => {};
    click('[data-action=export]');
    click('[data-action=export-csv]');
  `);
  const csv = await evaluate('return await window.csv');
  assert.match(csv, /"创建 <同事>","修改同事"/);
  assert.match(csv, /"旧创建者","anonymous_id"/);
  assert.doesNotMatch(csv, /source_[12]|https?:|\[object Object\]/);
  await evaluate(`
    showReader();
    const view = document.querySelector('#reader [data-reader-view]');
    view.value = 'gallery';
    view.dispatchEvent(new Event('change', { bubbles:true }));
  `);
  assert.match(await evaluate(`return document.querySelector('#reader [data-card-record=a] .sd-contact-person')?.textContent`), /创建 <同事>/);
  await evaluate(`click('#reader [data-card-record=a] [data-action=record-detail]');`);
  assert.deepEqual(await evaluate(`return [...document.querySelectorAll('#reader .sd-reader-detail .sd-contact-person')].map(p => p.textContent)`), ['创建 <同事>', '修改同事']);
  await evaluate(`
    const { renderSmartDocument, mountSmartDocumentViews } = await import('/smart-document-view.js');
    const offline = document.createElement('div');
    offline.id = 'offline';
    offline.innerHTML = renderSmartDocument(sample);
    document.body.append(offline);
    mountSmartDocumentViews(offline, { loadActorAvatars:false });
  `);
  assert.equal(await evaluate(`return person('#offline [data-record-row=a]', 0).querySelector('.sd-contact-avatar').dataset.contactInitial`), '创');
  assert.equal(await evaluate(`return document.querySelectorAll('#offline .sd-contact-avatar img').length`), 0);
  assert.deepEqual(await evaluate(`const avatar = person('#offline [data-record-row=a]', 0).querySelector('.sd-contact-avatar'); return [getComputedStyle(avatar).borderRadius, getComputedStyle(avatar, '::before').content]`), ['50%', '"创"']);
});

test('field settings keep an imported unpadded metadata date and second precision after saving', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openEditor(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.push({id:'created', title:'创建时间', type:'createdAt', dateFormat:{pattern:'YYYY/M/D',showTime:true,showSeconds:true}});
    table.records[0].createdAt = '2026-01-02T08:09:12Z';
    await reopen();
    document.querySelector('thead [data-action=field-edit][data-field-id=created]').click();
    window.form = () => document.querySelector('[data-panel-form]');
    for (let attempt = 0; attempt < 100 && !form(); attempt++) await new Promise(resolve => setTimeout(resolve, 15));
  `);
  assert.equal(await evaluate(`return form().elements.metadataDatePattern.value`), 'YYYY/M/D');
  assert.match(await evaluate(`return form().elements.metadataDatePattern.selectedOptions[0].textContent`), / \d{2}:\d{2}:\d{2}$/);
  await evaluate(`
    form().elements.title.value = '导入创建时间';
    form().requestSubmit();
  `);
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate('return sample.tables[0].fields.at(-1).dateFormat'), { pattern: 'YYYY/M/D', showTime: true, showSeconds: true });
  await evaluate('await reopen(); showReader()');
  assert.match(await evaluate(`return document.querySelector('#reader [data-record-row=a]').textContent`), /2026\/1\/2 16:09:12/);
});

test('formula result format controls preserve saved settings and show percent bars in editor and reader', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openEditor(t);
  await evaluate(`
    sample.tables[0].fields.push({id:'computed', title:'公式进度', type:'formula', formula:'[amount] / 10'});
    sample.tables[0].records[1].values.amount = 0;
    await reopen();
    window.formulaSettings = () => document.querySelector('[data-panel-form]');
    window.openFormulaSettings = async () => {
      document.querySelector('thead [data-action=field-edit][data-field-id=computed]').click();
      for (let attempt = 0; attempt < 100 && !formulaSettings(); attempt++) await new Promise(resolve => setTimeout(resolve, 15));
    };
    window.chooseFormulaSetting = (name, value) => {
      const field = formulaSettings().elements[name];
      if (field.type === 'checkbox') field.checked = value;
      else field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    window.formulaSubformat = () => [...formulaSettings().querySelectorAll('[data-formula-result-subformat]:not([hidden])')].map(item => item.dataset.formulaResultSubformat);
    await openFormulaSettings();
  `);
  assert.deepEqual(await evaluate("return [...formulaSettings().elements.formulaResultKind.options].map(option => option.textContent)"), ['默认格式', '数值', '日期', '时间', '百分比', '货币']);
  assert.deepEqual(await evaluate('return formulaSubformat()'), ['default']);
  for (const [kind, control, choices] of [['number', 'formulaNumberPrecision', 7], ['date', 'formulaDatePattern', 8], ['time', 'formulaTimePattern', 6], ['currency', 'formulaCurrencyPrecision', 8], ['percent', 'formulaPercentPrecision', 3]]) {
    await evaluate(`chooseFormulaSetting('formulaResultKind', '${kind}')`);
    assert.deepEqual(await evaluate('return formulaSubformat()'), [kind]);
    assert.equal(await evaluate(`return formulaSettings().elements.${control}.options.length`), choices);
  }
  assert.deepEqual(await evaluate("return [...formulaSettings().elements.formulaDatePattern.options].map(option => option.textContent)"),
    ['年/月/日', '年-月-日', '月-日', '星期', '年-月-日 星期', '月-日 星期', '年/月/日 时分', '年/月/日 时间']);
  assert.deepEqual(await evaluate("return [...formulaSettings().elements.formulaPercentPrecision.options].map(option => option.value)"), ['0', '1', '2']);
  assert.deepEqual(await evaluate("return [...formulaSettings().elements.formulaCurrencyCode.options].map(option => option.value)"), ['CNY', 'JPY', 'USD', 'EUR', 'GBP']);
  await evaluate(`
    chooseFormulaSetting('formulaPercentPrecision', '2');
    chooseFormulaSetting('formulaProgress', true);
    formulaSettings().requestSubmit();
  `);
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate('return persisted.at(-1).tables[0].fields.at(-1).formulaResultFormat'), { kind: 'percent', decimalPlaces: 2, showProgress: true });
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`return ['#app', '#reader'].map(id => [...document.querySelectorAll(id + ' [data-smart-grid] progress')].map(bar => [bar.value, bar.nextElementSibling.textContent]))`), [[[20, '20.00%'], [0, '0.00%']], [[20, '20.00%'], [0, '0.00%']]]);
  await evaluate(`
    await reopen(false);
    for (const id of ['#app', '#reader']) document.querySelector(id + ' [data-record-row=a] [data-action=record-detail]').click();
    for (let attempt = 0; attempt < 100 && !document.querySelector('#app .sd-record-detail progress'); attempt++) await new Promise(resolve => setTimeout(resolve, 15));
  `);
  assert.deepEqual(await evaluate(`return ['#app .sd-record-detail', '#reader [data-reader-detail]'].map(selector => document.querySelector(selector + ' progress')?.value ?? null)`), [20, 20]);
  await evaluate('await reopen()');
  await evaluate('await openFormulaSettings()');
  assert.deepEqual(await evaluate('return [formulaSettings().elements.formulaResultKind.value, formulaSettings().elements.formulaPercentPrecision.value, formulaSettings().elements.formulaProgress.checked]'), ['percent', '2', true]);
});

test('formula elapsed time options save and display the total hours in editor and reader', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openEditor(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.push({ id:'elapsed', title:'累计时长', type:'formula', formula:'IF(ISBLANK([@amount]),"",[@amount]/24)' });
    table.records[0].values.amount = 27 + (5 * 60 + 7) / 3600;
    table.records[1].values.amount = -1.25;
    table.records.push({ id:'blank', values:{ title:'空值' } });
    await reopen();
    window.elapsedSettings = async () => {
      document.querySelector('thead [data-action=field-edit][data-field-id=elapsed]').click();
      for (let attempt = 0; attempt < 100 && !document.querySelector('[data-panel-form]'); attempt++) await new Promise(resolve => setTimeout(resolve, 15));
      return document.querySelector('[data-panel-form]');
    };
    const settings = await elapsedSettings();
    settings.elements.formulaResultKind.value = 'time';
    settings.elements.formulaResultKind.dispatchEvent(new Event('input', { bubbles:true }));
  `);
  assert.deepEqual(await evaluate(`
    return [...document.querySelectorAll('[name=formulaTimePattern] option')].slice(-2)
      .map(item => [item.value, item.textContent.trim()]);
  `), [['[h]:mm', '累计时长（27:05）'], ['[h]:mm:ss', '累计时长（27:05:07）']]);
  await evaluate(`
    const settings = document.querySelector('[data-panel-form]');
    settings.elements.formulaTimePattern.value = '[h]:mm:ss';
    settings.requestSubmit();
  `);
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate('return persisted.at(-1).tables[0].fields.at(-1).formulaResultFormat'),
    { kind:'time', pattern:'[h]:mm:ss' });
  await evaluate('await reopen(); showReader();');
  const grid = `return ['#app', '#reader'].map(root => ['a', 'b', 'blank'].map(id =>
    document.querySelector(root + ' [data-record-row=' + id + '] td:last-child .sd-cell-value').textContent.trim()));`;
  assert.deepEqual(await evaluate(grid), [['27:05:07', '-1:15:00', ''], ['27:05:07', '-1:15:00', '']]);
  assert.deepEqual(await evaluate(`
    const settings = await elapsedSettings();
    return [settings.elements.formulaResultKind.value, settings.elements.formulaTimePattern.value];
  `), ['time', '[h]:mm:ss']);
});

test('form submission applies a creation-date default only to its untouched date control', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openEditor(t);
  await evaluate(`
    window.dateField = () => sample.tables[0].fields.find(field => field.id === 'start');
    Object.assign(dateField(), { dateDefault: 'recordCreated', dateFormat: { pattern: 'YYYY/MM/DD', showWeekday: false, showTime: true }, required: true });
    await reopen();
    document.querySelector('[data-select-view=form]').click();
    window.formField = name => document.querySelector('[data-form-field='+name+']');
    window.changeForm = (name, value) => {
      const input = formField(name);
      input.value = value;
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    };
  `);
  for (let i = 0; i < 100 && !await evaluate("return Boolean(formField('start'))"); i++) await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(await evaluate("return formField('start').type"), 'datetime-local');
  assert.equal(await evaluate("return formField('start').hasAttribute('data-form-use-record-date')"), true);

  await evaluate("changeForm('title', '创建日期默认值'); editor.setEditable(false); editor.setEditable(true)");
  assert.equal(await evaluate("return formField('start').hasAttribute('data-form-use-record-date')"), true);
  await evaluate("document.querySelector('[data-record-form]').requestSubmit()");
  for (let i = 0; i < 100 && await evaluate("return formField('title').value"); i++) await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(await evaluate("return formField('title').value"), '');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate(`
    const record = persisted.at(-1).tables[0].records.at(-1);
    const formatter = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
    const parts = Object.fromEntries(formatter.formatToParts(new Date(record.createdAt)).map(part => [part.type, part.value]));
    const time = parts.year+'-'+parts.month+'-'+parts.day+'T'+parts.hour+':'+parts.minute+':'+parts.second;
    return { title: record.values.title, matchesCreationDate: time === record.values.start };
  `), { title: '创建日期默认值', matchesCreationDate: true });

  await evaluate(`dateField().required = false; await reopen(); document.querySelector('[data-select-view=form]').click()`);
  for (let i = 0; i < 100 && !await evaluate("return Boolean(formField('start'))"); i++) await new Promise(resolve => setTimeout(resolve, 30));
  await evaluate("changeForm('title', '明确留空'); changeForm('start', '2026-11-24T11:00'); changeForm('start', ''); editor.setEditable(false); editor.setEditable(true)");
  assert.equal(await evaluate("return formField('start').hasAttribute('data-form-use-record-date')"), false);
  await evaluate("document.querySelector('[data-record-form]').requestSubmit()");
  for (let i = 0; i < 100 && await evaluate("return formField('title').value"); i++) await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(await evaluate("return formField('title').value"), '');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate('return persisted.at(-1).tables[0].records.at(-1).values.start'), null);
});

test('date settings, grid and record detail retain the hidden time and fixed default', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openEditor(t);
  await evaluate(`
    const table = sample.tables[0];
    const field = table.fields.find(field => field.id === 'start');
    field.dateFormat = { pattern: 'YYYY/MM/DD', showWeekday: false, showTime: true };
    field.defaultValue = '2026-12-01T07:44:54';
    table.records[0].values.start = '2026-11-06T15:23:43';
    await reopen();
    window.dateInput = () => document.querySelector('tbody [data-cell-record=a][data-cell-field=start]');
    window.dateSettings = () => document.querySelector('[data-panel-form]').elements;
    window.openDateSettings = () => document.querySelector('thead [data-action=field-edit][data-field-id=start]').click();
    window.toggleDateTime = () => dateSettings().dateTime.click();
    window.submitDateSettings = () => document.querySelector('[data-panel-form]').requestSubmit();
    window.changeDateInput = value => {
      const input = dateInput();
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
  `);
  assert.deepEqual(await evaluate("return [dateInput().type, dateInput().value, dateInput().parentElement.querySelector('.sd-formatted-paint').textContent]"), [
    'datetime-local', '2026-11-06T15:23', '2026/11/06 15:23',
  ]);
  await evaluate('openDateSettings()');
  assert.deepEqual(await evaluate('return [dateSettings().dateTime.checked, dateSettings().defaultValue.type, dateSettings().defaultValue.value]'), [true, 'datetime-local', '2026-12-01T07:44']);
  await evaluate('toggleDateTime()');
  assert.deepEqual(await evaluate('return [dateSettings().dateTime.checked, dateSettings().defaultValue.type, dateSettings().defaultValue.value]'), [false, 'date', '2026-12-01']);
  await evaluate('submitDateSettings()');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate(`
    const table = persisted.at(-1).tables[0];
    return [table.fields.find(field => field.id === 'start').defaultValue, table.records[0].values.start, dateInput().type];
  `), ['2026-12-01T07:44:54', '2026-11-06T15:23:43', 'date']);

  await evaluate("changeDateInput('2026-11-07')");
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate('return persisted.at(-1).tables[0].records[0].values.start'), '2026-11-07T15:23:43');
  await evaluate('openDateSettings()');
  await evaluate('toggleDateTime(); submitDateSettings()');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate('return [dateInput().type, dateInput().value]'), ['datetime-local', '2026-11-07T15:23']);

  await evaluate("document.querySelector('[data-record-row=a] [data-action=record-menu]').click()");
  await evaluate("document.querySelector('[data-panel-form] [data-action=record-detail]').click()");
  assert.deepEqual(await evaluate(`
    const input = document.querySelector('.sd-record-detail [data-cell-field=start]');
    return [input.type, input.value, input.dataset.storedDateValue];
  `), ['datetime-local', '2026-11-07T15:23', '2026-11-07T15:23:43']);
  await evaluate(`
    const input = document.querySelector('.sd-record-detail [data-cell-field=start]');
    input.value = '2026-11-07T20:21';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  `);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.equal(await evaluate('return persisted.at(-1).tables[0].records[0].values.start'), '2026-11-07T20:21:00');
  assert.match(await evaluate("return document.querySelector('#reader [data-record-row=a]').textContent"), /2026\/11\/07 20:21/);
});

test('date range settings gate confirmation and reuse the day and time picker', { skip: !executable, timeout: 60000 }, async t => {
  const run = await openEditor(t);
  await run(`
    window.q = (selector, root = document) => root.querySelector(selector);
    window.panel = () => q('[data-panel-form]');
    window.fields = () => panel().elements;
    window.submit = () => q('button[type=submit]', panel());
    window.openDate = () => q('thead [data-action=field-edit][data-field-id=start]').click();
    window.fill = (input, value) => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); };
    openDate();
  `);
  assert.deepEqual(await run(`
    const toggle = fields().dateRangeEnabled;
    return [fields().datePattern.value, toggle?.checked, toggle?.closest('label').textContent.trim(), Boolean(toggle?.offsetWidth), submit().disabled];
  `), ['YYYY-MM-DD', false, '限制日期范围', true, false]);
  await run('fields().dateRangeEnabled.click()');
  assert.deepEqual(await run(`
    const { dateRangeKind, dateRangeMinimum, dateRangeMaximum } = fields();
    return [dateRangeKind.value, [...dateRangeKind.options].map(option => option.textContent), dateRangeMinimum.type, dateRangeMaximum.type, submit().disabled];
  `), ['between', ['晚于(>)', '早于(<)', '不晚于(<=)', '不早于(>=)', '介于'], 'date', 'date', true]);

  await run(`
    q('[data-date-picker-open]', fields().dateRangeMinimum.parentElement).click();
    q('[data-date-day][aria-current=date]').click();
    q('[data-date-picker-apply]').click();
  `);
  assert.match(await run('return fields().dateRangeMinimum.value'), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(await run('return submit().disabled'), true);
  await run(`fill(fields().dateRangeMinimum, '2026-11-06'); fill(fields().dateRangeMaximum, '2026-11-05')`);
  assert.deepEqual(await run(`return [submit().disabled, q('[data-date-range-error]').hidden]`), [true, false]);
  await run(`fill(fields().dateRangeMaximum, '2026-11-08')`);
  assert.equal(await run('return submit().disabled'), false);
  await run('submit().click()');
  assert.equal(await run('return await editor.save()'), true);
  await run('await reopen(); openDate()');
  assert.deepEqual(await run(`return [fields().dateRangeMinimum.value, fields().dateRangeMaximum.value, sample.tables[0].records[0].values.start]`), [
    '2026-11-06', '2026-11-08', '2026-11-06',
  ]);
  await run(`
    fields().dateTime.click();
    q('[data-date-picker-open]', fields().dateRangeMaximum.parentElement).click();
  `);
  assert.deepEqual(await run(`return [fields().dateRangeMaximum.type, Boolean(q('[data-date-clock]')), Boolean(q('[data-date-picker-apply]'))]`), ['datetime-local', true, true]);
  await run(`
    q('[data-date-picker-cancel]').click();
    fields().dateRangeKind.value = 'after';
    fields().dateRangeKind.dispatchEvent(new Event('change', { bubbles: true }));
    fill(fields().dateRangeMinimum, '2026-11-06T12:30');
    submit().click();
  `);
  assert.equal(await run('return await editor.save()'), true);
  assert.deepEqual(await run(`return sample.tables[0].fields.find(field => field.id === 'start').dateRange`), { kind: 'after', value: '2026-11-06T12:30:00' });

  await run('openDate()');
  await run('fields().dateTime.click(); submit().click()');
  assert.equal(await run('return await editor.save()'), true);
  assert.deepEqual(await run(`return sample.tables[0].fields.find(field => field.id === 'start').dateRange`), { kind: 'after', value: '2026-11-06T12:30:00' });
  await run('openDate()');
  await run('fields().dateTime.click(); submit().click()');

  await run(`
    const value = q('[data-cell-record=a][data-cell-field=start]');
    fill(value, '2026-11-06T11:59');
  `);
  assert.equal(await run('return await editor.save()'), false);
  assert.equal(await run(`return q('[data-cell-record=a][data-cell-field=start]').value`), '2026-11-06T11:59');
  await run(`fill(q('[data-cell-record=a][data-cell-field=start]'), '2026-11-06T12:31')`);
  assert.equal(await run('return await editor.save()'), true);

  await run(`
    q('[data-select-view=form]').click();
  `);
  await run(`
    fill(q('[data-form-field=title]'), '尝试范围外日期');
    fill(q('[data-form-field=start]'), '2026-11-06T12:00');
    q('[data-record-form]').requestSubmit();
  `);
  assert.match(await run(`return q('[data-form-error]').textContent`), /晚于 2026-11-06 12:30:00/);
  assert.equal(await run(`return q('[data-form-field=start]').value`), '2026-11-06T12:00');
});

test('new date fields save slash formatting and a legacy date keeps its existing format on reopen', { skip: !executable, timeout: 60000 }, async t => {
  const run = await openEditor(t);
  await run(`
    window.dateFormatPanel = () => document.querySelector('[data-panel-form]');
    document.querySelector('thead [data-action=field-edit][data-field-id=start]').click();
  `);
  assert.equal(await run('return dateFormatPanel().elements.datePattern.value'), 'YYYY-MM-DD');
  await run(`
    document.querySelector('[data-panel-form] footer [data-action=panel-cancel]').click();
    document.querySelector('[data-action=field-add]').click();
  `);
  const pattern = await run(`
    document.querySelector('[data-field-type-toggle]').click();
    document.querySelector('[data-choose-type=date]').click();
    const fields = dateFormatPanel().elements;
    fields.title.value = '新日期';
    const picked = fields.datePattern.value;
    dateFormatPanel().requestSubmit();
    return picked;
  `);
  assert.equal(pattern, 'YYYY/MM/DD');
  assert.equal(await run('return await editor.save()'), true);
  assert.deepEqual(await run(`return sample.tables[0].fields.find(field => field.title === '新日期').dateFormat`), {
    pattern: 'YYYY/MM/DD', showWeekday: false,
  });
  assert.equal(await run(`return Object.hasOwn(sample.tables[0].fields.find(field => field.id === 'start'), 'dateFormat')`), false);
});

test('new and converted time fields default to minutes while an existing unformatted time retains seconds', { skip: !executable, timeout: 60000 }, async t => {
  const run = await openEditor(t);
  const result = await run(`
    const table = sample.tables[0];
    table.fields.push({ id: 'legacy_clock', title: '旧时间', type: 'time' }, { id: 'converted_clock', title: '待转换', type: 'text' });
    table.records[0].values.legacy_clock = '08:15:26';
    await reopen();
    const query = selector => document.querySelector(selector);
    const click = selector => query(selector).click();
    const panel = () => query('[data-panel-form]');
    const waitForPanel = async expected => {
      for (let attempt = 0; attempt < 100 && Boolean(panel()) !== expected; attempt++) await new Promise(resolve => setTimeout(resolve, 15));
      if (Boolean(panel()) !== expected) throw Error('字段设置状态不符合预期');
    };
    const open = async selector => {
      click(selector);
      await waitForPanel(true);
    };
    const selectTime = () => {
      click('[data-field-type-toggle]');
      click('[data-choose-type=time]');
      return panel().elements.timePattern.value;
    };
    const submit = async () => {
      panel().requestSubmit();
      await waitForPanel(false);
    };
    await open('thead [data-action=field-edit][data-field-id=legacy_clock]');
    const { timePattern } = panel().elements;
    const legacyPattern = timePattern.value;
    const timeExamples = [...timePattern.options].map(option => option.textContent);
    click('[data-panel-form] footer [data-action=panel-cancel]');
    await open('[data-action=field-add]');
    const newPattern = selectTime();
    panel().elements.title.value = '新时间';
    await submit();
    await open('thead [data-action=field-edit][data-field-id=converted_clock]');
    const convertedPattern = selectTime();
    await submit();
    if (!await editor.save()) throw Error('保存智能表格失败');
    await reopen();
    const saved = editor.getDocument().tables[0];
    const savedPatterns = ['旧时间', '新时间', '待转换'].map(title => saved.fields.find(field => field.title === title).timeFormat ?? null);
    return { legacyPattern, newPattern, convertedPattern, savedPatterns, legacyValue: saved.records[0].values.legacy_clock, timeExamples };
  `);
  const { timeExamples, ...patterns } = result;
  assert.deepEqual(patterns, {
    legacyPattern: 'HH:mm:ss', newPattern: 'HH:mm', convertedPattern: 'HH:mm',
    savedPatterns: [null, 'HH:mm', 'HH:mm'], legacyValue: '08:15:26',
  });
  assert.match(timeExamples[0], /^\d{2}:\d{2}$/);
  assert.match(timeExamples[1], /^\d{2}:\d{2}:\d{2}$/);
  assert.match(timeExamples[2], /^\d{2}:\d{2}:\d{2} (?:AM|PM)$/);
  assert.match(timeExamples[3], /^\d{2}:\d{2} (?:AM|PM)$/);
});

test('time range settings expose two staged minute pickers and round-trip a legacy seconds bound', { skip: !executable, timeout: 60000 }, async t => {
  const run = await openEditor(t);
  await run(`
    const table = sample.tables[0];
    table.fields.push({id:'clock',title:'时间',type:'time',timeFormat:'HH:mm:ss'});
    table.fields.push({id:'legacy_clock',title:'旧时间',type:'time',defaultValue:'12:30:47',timeFormat:'HH:mm:ss'});
    table.records[0].values.clock = '08:15:26';
    await reopen();
    window.q = (selector, root = document) => root.querySelector(selector);
    window.panel = () => q('[data-panel-form]');
    window.fields = () => panel().elements;
    window.submit = () => q('footer button[type=submit]', panel());
    window.openClock = (id = 'clock') => q('thead [data-action=field-edit][data-field-id="'+id+'"]').click();
    window.pickMinute = (part, option) => q('[data-time-picker-part="'+part+'"] [data-time-picker-option="'+option+'"]').click();
    window.openBound = name => q('[data-time-picker-open]', fields()[name].parentElement).click();
    openClock();
  `);
  assert.deepEqual(await run(`
    const toggle = fields().timeRangeEnabled;
    return [toggle?.checked, toggle?.closest('label').textContent.trim(), Boolean(toggle?.offsetWidth), q('[data-default-setting]', panel()).hidden];
  `), [false, '限制时间范围', true, true]);
  await run('fields().timeRangeEnabled.click()');
  assert.deepEqual(await run(`
    return [fields().timeRangeKind.value, [...fields().timeRangeKind.options].map(option=>option.textContent), fields().timeRangeMinimum.type, fields().timeRangeMaximum.type, submit().disabled];
  `), ['between', ['晚于(>)', '早于(<)', '不晚于(<=)', '不早于(>=)', '介于'], 'time', 'time', true]);
  await run(`openBound('timeRangeMinimum')`);
  assert.deepEqual(await run(`
    return [[...document.querySelectorAll('.sd-time-picker [data-time-picker-part]')].map(part => part.dataset.timePickerPart), q('[data-time-picker-now]').textContent, q('[data-time-picker-confirm]').textContent];
  `), [['hour', 'minute'], '当前时间', '确定']);
  await run(`q('[data-time-picker-now]').click()`);
  assert.equal(await run(`return fields().timeRangeMinimum.value`), '');
  await run(`
    pickMinute('hour', 9); pickMinute('minute', 0); q('[data-time-picker-confirm]').click();
    openBound('timeRangeMaximum'); pickMinute('hour', 8); q('[data-time-picker-confirm]').click();
  `);
  assert.equal(await run(`return submit().disabled`), true);
  await run(`openBound('timeRangeMaximum'); pickMinute('hour', 17); pickMinute('minute', 30); q('[data-time-picker-confirm]').click(); submit().click()`);
  assert.equal(await run('return await editor.save()'), true);
  assert.deepEqual(await run(`return sample.tables[0].fields.find(field => field.id === 'clock').timeRange`), {kind:'between',min:'09:00',max:'17:30'});
  assert.equal(await run(`return sample.tables[0].records[0].values.clock`), '08:15:26');
  await run(`
    const field = sample.tables[0].fields.find(item=>item.id==='legacy_clock');
    field.timeRange={kind:'onOrAfter',value:'10:20:47'};
    await reopen(); openClock('legacy_clock');
  `);
  await run(`openBound('timeRangeMinimum'); pickMinute('minute', 25); q('[data-time-picker-confirm]').click()`);
  assert.deepEqual(await run(`return [submit().disabled, [...panel().querySelectorAll('input:invalid, select:invalid')].map(input=>[input.name,input.value,input.validationMessage])]`), [false, []]);
  await run('submit().click()');
  assert.equal(await run('return await editor.save()'), true);
  assert.deepEqual(await run(`
    const field = sample.tables[0].fields.find(item=>item.id==='legacy_clock');
    return [field.timeRange,field.defaultValue];
  `), [{kind:'onOrAfter',value:'10:25:47'},'12:30:47']);
});

test('standalone currency settings include yen and pound with grouped format examples', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openEditor(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.push({id:'price', title:'报价', type:'currency', currencyFormat:{code:'EUR',decimalPlaces:2}});
    table.records[0].values.price = -1234.575;
    await reopen();
    window.currencyForm = () => document.querySelector('[data-panel-form]');
    window.openCurrency = () => document.querySelector('thead [data-action=field-edit][data-field-id=price]').click();
    window.priceInput = () => document.querySelector('tbody [data-cell-record=a][data-cell-field=price]');
    window.pricePaint = () => priceInput().closest('.sd-formatted-cell').querySelector('.sd-formatted-paint').textContent;
    openCurrency();
  `);
  assert.deepEqual(await evaluate(`
    const { currencyCode, currencyDecimalPlaces } = currencyForm().elements;
    return [currencyCode.value, [...currencyCode.options].map(option => [option.value, option.textContent]),
      [...currencyDecimalPlaces.options].map(option => option.textContent)];
  `), ['EUR', [['CNY', '人民币（￥）'], ['JPY', '日元（¥）'], ['USD', '美元（$）'], ['EUR', '欧元（€）'], ['GBP', '英镑（£）']],
    ['1,234', '1,234.1', '1,234.10']]);
  await evaluate(`
    currencyForm().elements.currencyCode.value = 'GBP';
    currencyForm().elements.currencyDecimalPlaces.value = '0';
    currencyForm().elements.defaultValue.value = '2.35';
    currencyForm().requestSubmit();
  `);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen()');
  assert.deepEqual(await evaluate('return [priceInput().value, pricePaint()]'), ['-1234.575', '-£1,235']);
  await evaluate('openCurrency()');
  await evaluate(`
    currencyForm().elements.currencyCode.value = 'JPY';
    currencyForm().elements.currencyDecimalPlaces.value = '1';
    currencyForm().requestSubmit();
  `);
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate('await reopen(); showReader()');
  assert.deepEqual(await evaluate(`
    const field = sample.tables[0].fields.find(field => field.id === 'price');
    return [field.currencyFormat, field.defaultValue, priceInput().value, pricePaint()];
  `), [{ code: 'JPY', decimalPlaces: 1 }, 2.35, '-1234.575', '-¥1,234.6']);
  assert.match(await evaluate(`return document.querySelector('#reader [data-record-row=a]').textContent`), /-¥1,234\.6/);
});

test('simple numbering uses numeric sort shortcuts without changing padded values or custom labels', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openEditor(t);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.push(
      { id: 'default_number', title: '默认编号', type: 'numbering' },
      { id: 'simple_number', title: '八位编号', type: 'numbering', numberingFormat: { mode: 'simple', digits: 8 } },
      { id: 'custom_number', title: '拼接编号', type: 'numbering', numberingFormat: { mode: 'custom', parts: [
        { type: 'text', value: 'CK-' }, { type: 'sequence', digits: 3 },
      ] } },
    );
    table.numbering = Object.fromEntries(table.fields.slice(-3).map(({ id }) => [id, {
      last: 1000000, assignments: { a: 1000000, b: 2 },
    }]));
    await reopen();
  `);
  const quote = value => JSON.stringify(value);
  const menu = field => evaluate(`
    document.querySelector(${quote(`#app [data-action=field-menu][data-field-id=${field}]`)}).click();
  `);
  const labels = () => evaluate(`
    return [...document.querySelectorAll('#app [data-menu-choice=asc], #app [data-menu-choice=desc]')].map(item => item.textContent);
  `);
  const choose = direction => evaluate(`
    document.querySelector(${quote(`#app [data-menu-choice=${direction}]`)}).click();
  `);
  const readRows = id => evaluate(`
    const header = document.querySelector(${quote(`#app th[data-field-id=${id}]`)});
    return [...document.querySelectorAll('#app [data-record-row]')]
      .map(row => [row.dataset.recordRow, row.cells[header.cellIndex].textContent]);
  `);
  await menu('default_number');
  assert.deepEqual(await labels(), ['按 1 → 9 排序', '按 9 → 1 排序']);
  await choose('asc');
  assert.deepEqual(await readRows('default_number'), [['b', '000002'], ['a', '1000000']]);

  await menu('simple_number');
  assert.deepEqual(await labels(), ['按 1 → 9 排序', '按 9 → 1 排序']);
  await choose('desc');
  assert.deepEqual(await readRows('simple_number'), [['a', '01000000'], ['b', '00000002']]);

  await menu('custom_number');
  assert.deepEqual(await labels(), ['升序排列', '降序排列']);
  assert.deepEqual(await readRows('custom_number'), [['a', 'CK-1000000'], ['b', 'CK-002']]);
});

test('Lookup formats stay consistent across grids, details, form previews and CSV export', { skip: !executable, timeout: 60000 }, async t => {
  const evaluate = await openEditor(t);
  await evaluate(`
    sample.tables[0].fields.push({ id: 'quote', title: '引用报价', type: 'lookup', lookupSettings: {
      source: 'match', tableId: 'catalog', targetFieldId: 'cost', aggregation: 'Origin',
      rules: [{ currentFieldId: 'title', targetFieldId: 'name' }],
    } });
    sample.tables.push({ id: 'catalog', title: '商品', fields: [
      { id: 'name', title: '商品名', type: 'text' },
      { id: 'cost', title: '价格', type: 'currency', currencyFormat: { code: 'USD', decimalPlaces: 3 } },
    ], records: [{ id: 'c', values: { name: '第一条', cost: 1234.5678 } }],
    views: [{ id: 'catalog_grid', title: '表格', type: 'grid' }] });
    await reopen();
    window.quotedCell = root => {
      const table = document.querySelector(root + ' [data-smart-grid]');
      const header = table.querySelector('th[data-field-id=quote]');
      return table.querySelector('[data-record-row=a]').cells[header.cellIndex];
    };
  `);
  assert.equal(await evaluate("return quotedCell('#app').textContent"), '$1,234.568');
  await evaluate("quotedCell('#app').querySelector('button').click()");
  assert.match(await evaluate('return document.querySelector("#app .sd-record-detail").textContent'), /引用报价\s*\$1,234\.568/u);
  await evaluate(`
    document.querySelector('#app [data-action=detail-close]').click();
    const create = URL.createObjectURL;
    URL.createObjectURL = blob => { window.lookupCsv = blob.text(); return create(blob); };
    document.querySelector('#app [data-action=export]').click();
    document.querySelector('#app [data-action=export-csv]').click();
    showReader();
  `);
  assert.match(await evaluate('return await lookupCsv'), /"\$1,234\.568"/u);
  assert.equal(await evaluate("return quotedCell('#reader').textContent"), '$1,234.568');
  await evaluate("quotedCell('#reader').querySelector('button').click()");
  assert.match(await evaluate('return document.querySelector("#reader .sd-reader-detail").textContent'), /引用报价\s*\$1,234\.568/u);
  assert.equal(await evaluate(`
    await editor.selectView('form');
    const input = document.querySelector('#app [data-form-field=title]');
    const output = document.querySelector('#app [data-form-derived=quote]');
    input.value = '第一条';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    for (let attempt = 0; attempt < 60 && !output.textContent.includes('$'); attempt++) await new Promise(resolve => setTimeout(resolve, 25));
    return output.textContent;
  `), '$1,234.568');
  assert.equal(await evaluate('return editor.getDocument().tables[0].records[0].values.quote'), null);
});
