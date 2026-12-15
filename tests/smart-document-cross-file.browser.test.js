import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { applySmartDocumentOperations, createSmartDocument } from '../public/core/smart-document.js';
import { createResource, resourceReferenceBlock } from '../public/core/resources.js';
import { createBlock, createPage } from '../public/core/wiki.js';
import { createApp } from '../server/app.js';
import { connectCDP, launchChromium } from '../server/render-cdp.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('a cross-file association selects real project records, persists IDs and follows an updated source', { skip: !executable, timeout: 60000 }, async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'wenshu-cross-file-'));
  let app, browser, cdp;
  t.after(async () => {
    try { cdp?.close(); await browser?.dispose(); }
    finally { await app?.close(); await rm(dataDir, { recursive: true, force: true }); }
  });
  app = await createApp({ dataDir });
  const origin = `http://127.0.0.1:${app.port}`;
  const tableId = 'table_1';
  const recordId = 'same_row';
  const resource = (id, title, recordTitle, isSource = false) => createResource('smartTable', { id, name: title,
    smartTable: applySmartDocumentOperations(createSmartDocument({ title }), [
      { type: 'field:add', tableId, field: { id: 'join_key', title: '匹配键', type: 'text' } },
      ...(isSource ? [{ type: 'field:add', tableId, field: { id: 'external_code', title: '编号', type: 'number' } }] : []),
      { type: 'record:add', tableId, record: { id: recordId, values: { field_1: recordTitle, join_key: '007.0', ...(isSource ? { external_code: 7 } : {}) } } },
      ...(isSource ? [{ type: 'record:add', tableId, record: { id:'spare', values:{ field_1:'可追加的专用记录', join_key:'其他键' } } }] : []),
      ...(id === 'owner_file' ? [{ type:'record:add', tableId, record:{ id:'copy_destination', values:{ field_1:'复制接收行' } } }] : []),
      ...(!isSource && id === 'owner_file' ? [{ type:'view:add', tableId,
        view:{ id:'intake_form', title:'关联填报', type:'form' } }] : []),
    ]),
  });
  const owner = resource('owner_file', '目标表格', '当前表中的同 ID'), source = resource('source_file', '关联源表格', '源表中的同 ID', true);
  source.smartTable = applySmartDocumentOperations(source.smartTable, [
    { type:'view:add', tableId, view:{ id:'source_form', title:'来源表单', type:'form' } },
    { type:'table:add', table:{ id:'landing', title:'另一张数据表' } },
  ]);
  source.smartTable.activeTableId = 'landing';
  const sourceViews = source.smartTable.tables.find(table => table.id === tableId).views;
  const sourceGridId = sourceViews.find(view => view.type === 'grid').id;
  const scopedSourceViewId = 'source_scope';
  sourceViews.reverse();
  sourceViews.push({ id: scopedSourceViewId, title: '限定候选的来源视图', type: 'grid' });
  const unvisited = resource('unvisited_file', '未访问的资料', '其他资料同 ID');
  const page = createPage(owner.name, { id: 'owner_page', kind: 'smartTable', resourceId: owner.id });
  const sourcePage = createPage(source.name, { id: 'source_page', kind: 'smartTable', resourceId: source.id });
  const inlineTableId = 'inline_catalog', inlineViewId = 'inline_source_grid';
  const inlineTable = applySmartDocumentOperations(createSmartDocument(), [
    { type:'table:add', table:{ id:inlineTableId, title:'内嵌来源' } },
    { type:'view:add', tableId:inlineTableId, view:{ id:inlineViewId, type:'grid', title:'指定来源视图' } },
    { type:'record:add', tableId:inlineTableId, record:{ id:'inline_target', values:{ field_1:'内嵌来源记录' } } },
    { type:'field:add', tableId, field:{ id:'inline_link', title:'内嵌关联', type:'recordLink',
      recordLinkSettings:{ tableId:inlineTableId, viewId:inlineViewId, multiple:true } } },
    { type:'record:add', tableId, record:{ id:'inline_owner', values:{ field_1:'内嵌当前记录', inline_link:['inline_target'] } } },
  ]);
  const inlineDefaultView = inlineTable.tables.find(table => table.id === inlineTableId).views.find(view => view.id !== inlineViewId).id;
  inlineTable.activeTableId = tableId;
  const overview = createPage('内嵌预览', { id: 'reader_page', blocks: [
    resourceReferenceBlock(owner, { id:'relation_card' }),
    createBlock('smartTable', { id:'inline_relation', smartTable:inlineTable }),
  ] });
  const password = 'cross-file-editor';
  const request = async (route, status, payload, token) => {
    const response = await fetch(origin + route, { method: payload ? 'POST' : 'GET',
      headers: { ...(payload ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    });
    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));
    return body;
  };
  const { project, token } = await request('/api/projects', 201, { name: '跨文件验证', nickname: '编辑', password,
    pages: [page, sourcePage, overview], resources: [owner, source, unvisited] });
  const read = async () => (await request(`/api/projects/${project.id}`, 200, undefined, token)).project;
  const currentResource = (project, id) => project.resources.find(item => item.id === id);
  const wait = async (read, description) => {
    for (let attempt = 0; attempt < 180; attempt += 1) {
      const value = await read();
      if (value) return value;
      await delay(45);
    }
    assert.fail(`${description} · ${await evaluate('return document.querySelector("[data-smart-status]")?.textContent')}`);
  };
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  const evaluate = async body => {
    const { exceptionDetails, result } = await send('Runtime.evaluate', { expression: `(async()=>{${body}})()`, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const waitDom = (condition, message) => wait(() => evaluate(`return Boolean(${condition});`), message);
  const click = selector => evaluate(`${find(selector)}.click();`);
  async function escape() {
    const key = { key:'Escape', code:'Escape', windowsVirtualKeyCode:27 };
    await send('Input.dispatchKeyEvent', { ...key, type:'rawKeyDown' });
    await send('Input.dispatchKeyEvent', { ...key, type:'keyUp' });
  }
  await send('Page.navigate', { url: `${origin}/?project=${project.id}#/page/${page.id}` });
  await waitDom(find('#join-form'), 'Join form');
  await evaluate(`const form=${find('#join-form')};form.elements.role.value='editor';form.elements.role.dispatchEvent(new Event('change',{bubbles:true}));
    form.elements.password.value=${JSON.stringify(password)};form.elements.nickname.value='浏览器验证';form.requestSubmit();`);
  await waitDom(`window.WenShu?.state().writable && ${find('[data-action=field-add]')} && !${find('#wiki-modal')}.open`, 'Editable owner grid');
  async function visit(page) {
    await evaluate(`location.hash=${JSON.stringify(`/page/${page.id}`)};`);
    await waitDom(`WenShu.state().pageId===${JSON.stringify(page.id)} && ${find('#typed-smart-document-editor')}`, `Opened ${page.title}`);
  }
  await visit(sourcePage);
  await evaluate(`await WenShu.call('ui.bookmarks.set',{pageId:${JSON.stringify(sourcePage.id)},bookmarked:true});`);
  await visit(page);
  const sourceOptions = () => evaluate(`return Array.from(document.querySelectorAll('[data-record-link-file-option]'), item=>item.dataset.recordLinkFileOption);`);
  const activeCategory = category => `${find(`[data-record-link-file-category=${category}]`)}?.getAttribute('aria-pressed')==='true'`;
  async function addRelation(title, { automatic = false, multiple = true, lookupIds = [], scopeView = '', cancel = false, checkCategories = false } = {}) {
    await click('[data-action=field-add]');
    await waitDom(find('[data-field-type-toggle]'), 'Field settings');
    await click('[data-field-type-toggle]');
    await click('[data-choose-type=recordLink]');
    await click('[data-record-link-file-open]');
    assert.equal(await evaluate(`return ${activeCategory('recent')};`), true);
    assert.deepEqual(await sourceOptions(), [source.id]);
    if (checkCategories) {
      await click('[data-record-link-file-category=starred]');
      assert.deepEqual(await sourceOptions(), [source.id]);
      await click('[data-record-link-file-category=project]');
      assert.deepEqual((await sourceOptions()).sort(), [source.id, unvisited.id].sort());
    }
    await click(`[data-record-link-file-option="${source.id}"]`);
    await click('[data-record-link-file-confirm]');
    await evaluate(`const form=${find('[data-panel-form]')};
      const set=(control,value)=>{control.value=value;control.dispatchEvent(new Event('change',{bubbles:true}));};
      form.elements.title.value=${JSON.stringify(title)};
      set(form.elements.recordLinkTableId,${JSON.stringify(tableId)});
      const scopeView = ${JSON.stringify(scopeView)};
      if (scopeView) {
        form.querySelector('[data-link-scope-trigger]').click();
        form.querySelector('[data-link-scope-next=specified]').click();
        form.querySelector('[data-link-scope-next=views]').click();
        form.querySelector('[data-link-scope-view="' + scopeView + '"]').click();
      }
      if (!${multiple}) form.elements.recordLinkMultiple.click();
      if(${automatic}){
        form.querySelector('[name=recordLinkMode][value=automatic]').click();
        set(form.querySelector('[data-match-target]'),'external_code');
        set(form.querySelector('[data-match-current]'),'join_key');
      }
      const pane=form.querySelector('[data-record-link-lookups]');
      const lookupIds=${JSON.stringify(lookupIds)};
      if(lookupIds.length && pane.hidden)throw Error('外部来源没有显示同时创建查找引用字段');
      for(const id of lookupIds)pane.querySelector('[data-record-link-lookup-field="'+id+'"]').click();
      if(${cancel})form.querySelector('footer [data-action=panel-cancel]').click();
      else form.requestSubmit();`);
    await waitDom(`!${find('[data-panel-form]')}`, 'Relation settings confirmed');
  }
  const headerTitles = () => evaluate(`return [...document.querySelectorAll('#typed-smart-document-editor th[data-field-id]')].map(cell=>cell.textContent);`);
  const before = await headerTitles();
  await addRelation('取消的关联', { lookupIds: ['external_code'], cancel: true, checkCategories: true });
  assert.deepEqual(await headerTitles(), before);
  await addRelation('外部来源', { lookupIds: ['field_1', 'external_code'], scopeView: scopedSourceViewId });
  const lookupHeaders = await headerTitles();
  assert.equal(lookupHeaders.length, before.length + 3);
  assert.match(lookupHeaders.at(-2), /引用名称/);
  assert.match(lookupHeaders.at(-1), /引用编号/);
  await click('#typed-smart-document-editor [data-action=undo]');
  await waitDom(`!${find(`[data-record-row="${recordId}"] [data-action=record-link-pick]`)}`, 'Undo removes the relation and both lookups');
  assert.deepEqual(await headerTitles(), before);
  await click('#typed-smart-document-editor [data-action=redo]');
  const picker = `[data-record-row="${recordId}"] [data-action=record-link-pick]`;
  const chip = `[data-record-row="${recordId}"] [data-record-resource-id="${source.id}"][data-record-id="${recordId}"]`;
  await waitDom(find(picker), 'New field picker');
  const pasteName = name => evaluate(`const destination=${find(picker)}.closest('td');
    destination.click();
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', ${JSON.stringify(name)});
    const event = new ClipboardEvent('paste', { bubbles:true, cancelable:true, clipboardData });
    document.activeElement.dispatchEvent(event);
    return event.defaultPrevented;`);
  assert.equal(await pasteName('当前表中的同 ID'), true, 'Cross-file cells accept plain-text paste');
  await waitDom(`document.body.innerText.includes('关联单元格未匹配') && !${find(chip)}`, 'A name in the current file cannot resolve the same ID in the source file');
  assert.equal(await pasteName('源表中的同 ID'), true);
  await waitDom(`${find(chip)}?.textContent.includes('源表中的同 ID')`, 'Paste resolves the name against the external source');
  await click('#typed-smart-document-editor [data-action=undo]');
  await waitDom(`!${find(chip)} && ${find(picker)}`, 'Undo a cross-file paste without removing the field');
  await click(picker);
  await waitDom(`${find(`[data-record-link-row="${recordId}"]`)}?.textContent.includes('源表中的同 ID')`, 'Candidate uses the named source');
  const searchInput = find('[data-record-link-search]');
  await evaluate(`const search=${searchInput}; search.value='源表中的同 ID'; search.dispatchEvent(new Event('input',{bubbles:true}));`);
  await click(`[data-record-link-option="${recordId}"]`);
  const sourceLink = find('[data-record-link-source-open]');
  const sourceHref = await evaluate(`return ${sourceLink}?.href;`);
  assert.ok(sourceHref, 'The association picker links to its actual source');
  const url = new URL(sourceHref);
  assert.equal(url.origin, origin);
  assert.equal(url.searchParams.get('smartTable'), tableId);
  assert.equal(url.searchParams.get('smartView'), sourceGridId);
  assert.equal(decodeURIComponent(url.hash), '#/resource/resource:source_file');
  const sourceRow = find(`[data-smart-grid] [data-record-row="${recordId}"]`);
  const sourceCell = find(`[data-smart-grid] [data-record-row="${recordId}"] [data-cell-field=field_1]`);
  const sourceVisible = `Boolean(${sourceCell}?.value==='源表中的同 ID' || ${sourceRow}?.textContent.includes('源表中的同 ID'))`;
  const checkSourceTab = async (link, destination = sourceVisible) => {
    const point = await evaluate(`const anchor=${link}; anchor.scrollIntoView({block:'center'});
      const rect=anchor.getBoundingClientRect(), x=rect.x+rect.width/2, y=rect.y+rect.height/2;
      return {x,y,hit:anchor.contains(document.elementFromPoint(x,y))};`);
    assert.equal(point.hit, true, 'The visible link receives the click');
    delete point.hit;
    await send('Input.dispatchMouseEvent', { ...point, type:'mousePressed', button:'left', clickCount:1 });
    await send('Input.dispatchMouseEvent', { ...point, type:'mouseReleased', button:'left', clickCount:1 });
    const popup = await wait(async () => (await cdp.send('Target.getTargets')).targetInfos
      .find(item => item.targetId !== targetId && item.type === 'page' && item.url.startsWith(origin + '/')), 'Source opens in a separate tab');
    const { sessionId:popupSessionId } = await cdp.send('Target.attachToTarget', { targetId:popup.targetId, flatten:true });
    const evaluatePopup = async expression => {
      const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { expression, returnByValue:true }, popupSessionId);
      if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    };
    await wait(() => evaluatePopup(`Boolean(${find('#join-form')} || ${find('[data-smart-grid]')})`), 'Source tab opens the project');
    await evaluatePopup(`(() => {
      const form=${find('#join-form')}; if (!form) return;
      form.elements.role.value='editor'; form.elements.role.dispatchEvent(new Event('change',{bubbles:true}));
      form.elements.password.value=${JSON.stringify(password)}; form.elements.nickname.value='来源验证'; form.requestSubmit();
    })()`);
    await wait(() => evaluatePopup(destination), 'The source tab lands on the configured data table');
    await cdp.send('Target.closeTarget', { targetId:popup.targetId });
  };
  await checkSourceTab(sourceLink);
  assert.equal(await evaluate(`return ${searchInput}.value;`), '源表中的同 ID');
  assert.equal(await evaluate(`return ${find(`[data-record-link-option="${recordId}"]`)}.checked;`), true);
  await evaluate(`${find('[data-panel-form]')}.requestSubmit();`);
  await waitDom(`${find(chip)}?.textContent.includes('源表中的同 ID')`, 'Grid displays the external link');
  const preview = `[data-record-row="${recordId}"] [data-action=record-link-preview]`;
  await click(preview);
  await waitDom(find('[data-linked-records-dialog][open]'), 'Open linked record preview');
  const linkedSource = find('[data-linked-records-dialog][open] a[data-linked-records-source]');
  const linkedSearch = find('[data-linked-records-dialog][open] [data-linked-records-search]');
  assert.equal(await evaluate(`return ${linkedSource}?.href;`), sourceHref);
  await evaluate(`const search=${linkedSearch}; search.value='源表中的同 ID'; search.dispatchEvent(new Event('input',{bubbles:true}));`);
  await checkSourceTab(linkedSource);
  assert.equal(await evaluate(`return ${linkedSearch}?.value;`), '源表中的同 ID');
  assert.equal(await evaluate(`return !!${find('[data-linked-records-add]')};`), true);
  await click('[data-linked-records-add]');
  await waitDom(find('[data-record-link-option=spare]'), 'Open candidate picker from the preview');
  assert.equal(await evaluate(`return !!${find(`[data-record-link-option="${recordId}"]`)};`), false);
  await click('[data-panel-form] footer [data-action=panel-cancel]');
  await waitDom(find('[data-linked-records-dialog][open]'), 'Cancel returns to linked record preview');
  await click('[data-linked-records-close]');
  await click(picker);
  await waitDom(find('[data-record-link-option=spare]'), 'Open cross-file candidates from the grid');
  await click('[data-record-link-option=spare]');
  await evaluate(`${find('[data-panel-form]')}.requestSubmit();`);
  const spareChip = `[data-record-row="${recordId}"] [data-record-resource-id="${source.id}"][data-record-id=spare]`;
  await waitDom(`${find(chip)} && ${find(spareChip)}`, 'Confirming adds the new link without replacing the old link');
  const pasteTarget = '[data-record-row=copy_destination] [data-action=record-link-pick]';
  const clipboardText = await evaluate(`const data = new DataTransfer();
    const cell = ${find(picker)}.closest('td');
    cell.click();
    document.activeElement.dispatchEvent(new ClipboardEvent('copy', { clipboardData:data, bubbles:true, cancelable:true }));
    window.associationClipboard = data;
    return data.getData('text/plain');`);
  assert.equal(clipboardText, '源表中的同 ID、可追加的专用记录');
  const pasteCopiedLinks = () => evaluate(`const cell = ${find(pasteTarget)}.closest('td');
    cell.click();
    const event = new ClipboardEvent('paste', { clipboardData:window.associationClipboard, bubbles:true, cancelable:true });
    document.activeElement.dispatchEvent(event);
    return event.defaultPrevented;`);
  assert.equal(await pasteCopiedLinks(), true);
  const copiedIds = () => evaluate(`return [...document.querySelectorAll('[data-record-row=copy_destination] [data-record-resource-id="${source.id}"]')]
    .map(link => link.dataset.recordId);`);
  await wait(async () => (await copiedIds()).length === 2, 'Same-field cross-file paste preserves both linked records');
  assert.deepEqual(await copiedIds(), [recordId, 'spare']);
  await click('#typed-smart-document-editor [data-action=undo]');
  await wait(async () => (await copiedIds()).length === 0, 'Undo clears the copied links');
  await click('#typed-smart-document-editor [data-action=undo]');
  await waitDom(`${find(chip)} && !${find(spareChip)}`, 'Undo restores exactly one link');
  await addRelation('外部单选', { multiple:false });
  const singleId = await evaluate(`return [...document.querySelectorAll('thead th[data-field-id]')]
    .find(header => header.textContent.includes('外部单选')).dataset.fieldId;`);
  const singlePicker = `${picker}[data-field-id="${singleId}"]`;
  await click(singlePicker);
  await waitDom(find('[data-record-link-option=spare]'), 'Empty cross-file single link offers candidates');
  await click('[data-record-link-option=spare]');
  await evaluate(`${find('[data-panel-form]')}.requestSubmit();`);
  await waitDom(`${find(spareChip)} && !${find('[data-panel-form]')}`, 'Single link is set');
  await click(singlePicker);
  await waitDom(`document.body.innerText.includes('暂不支持关联多条记录') && !${find('[data-panel-form]')}`, 'A populated cross-file single link blocks grid append');
  await click(`${preview}[data-field-id="${singleId}"]`);
  await waitDom(find('[data-linked-records-add]'), 'Single link preview offers the add action');
  await click('[data-linked-records-add]');
  await waitDom(`${find('[data-linked-records-error]')}?.textContent.includes('暂不支持关联多条记录')`, 'Preview shows the same single-link limit');
  await click('[data-linked-records-close]');
  await click('#typed-smart-document-editor [data-action=undo]');
  await waitDom(`!${find(spareChip)} && ${find(singlePicker)}`, 'Undo single-link edit');
  await waitDom(`${find('#typed-smart-document-editor [data-action=undo]')}?.disabled === false`, 'The undo is ready for another history step');
  await click('#typed-smart-document-editor [data-action=undo]');
  await waitDom(`!${find(singlePicker)} && ${find(chip)}`, 'Remove the temporary single-link field');
  await wait(async () => !currentResource(await read(), owner.id).smartTable.tables[0].fields.some(field => field.id === singleId), 'Persist the undo before opening the source');
  await click(chip);
  await waitDom(`${find('[data-reader-detail]')}?.textContent.includes('源表中的同 ID')`, 'Linked record opens the external detail');
  assert.equal(await evaluate(`return ${find('[data-reader-detail] summary > span')}?.textContent;`),
    '源表中的同 ID', 'The detail heading identifies the linked record rather than the row with the same ID in the owner table');
  const sourceDetailLink = find('[data-reader-detail] [data-detail-source-open]');
  assert.equal(await evaluate(`return ${sourceDetailLink}?.href;`), sourceHref, 'The record detail links to the same source table');
  await checkSourceTab(sourceDetailLink);
  assert.equal(await evaluate(`return ${find('[data-reader-detail] details')}?.open;`), true, 'Opening the source leaves the record detail open');
  await evaluate(`${find('[data-reader-detail-close]')}.focus();`);
  await escape();
  await waitDom(`!${find('[data-panel-form]')} && document.activeElement === ${find(chip)}`,
    'Escape closes the external source panel and restores focus to its origin');
  await addRelation('自动匹配外部来源', { automatic: true, lookupIds: ['external_code'] });
  await waitDom(`document.querySelectorAll(${JSON.stringify(chip)}).length===2`, 'Automatic and manual relations show the same external record');
  await waitDom(`document.querySelector('[data-smart-status]')?.textContent.includes('已保存')`, 'Automatically saves applied relation settings');
  const definition = await wait(async () => currentResource(await read(), owner.id).smartTable.tables[0].fields.find(item => item.title === '外部来源'), 'Field persisted');
  const saved = currentResource(await read(), owner.id).smartTable;
  assert.deepEqual(definition.recordLinkSettings, { sourceResourceId: source.id, tableId, viewId: scopedSourceViewId, multiple: true });
  assert.deepEqual(saved.tables[0].records[0].values[definition.id], [recordId]);
  const automaticField = saved.tables[0].fields.find(item => item.title === '自动匹配外部来源');
  assert.deepEqual(automaticField.recordLinkSettings, { sourceResourceId:source.id, tableId, mode:'automatic', multiple:true,
    rules:[{ targetFieldId:'external_code', currentFieldId:'join_key' }] });
  assert.equal(saved.tables[0].records[0].values.join_key, '007.0');
  assert.equal(saved.tables[0].records[0].values[automaticField.id], null);
  const lookups = saved.tables[0].fields.filter(item => item.type === 'lookup');
  assert.deepEqual(lookups.map(item => item.lookupSettings), [
    { source: 'relation', linkFieldId: definition.id, targetFieldId: 'field_1', aggregation: 'Origin' },
    { source: 'relation', linkFieldId: definition.id, targetFieldId: 'external_code', aggregation: 'Origin' },
    { source: 'relation', linkFieldId: automaticField.id, targetFieldId: 'external_code', aggregation: 'Origin' },
  ]);
  assert.deepEqual(lookups.map(item => saved.tables[0].records[0].values[item.id]), [null, null, null]);
  const lookupCell = id => `(() => {const column=${find(`th[data-field-id="${id}"]`)};return ${find(`[data-record-row="${recordId}"]`)}?.cells[column?.cellIndex]?.textContent.trim()})()`;
  await waitDom(`${lookupCell(lookups[0].id)}==='源表中的同 ID' && ${lookupCell(lookups[1].id)}==='7' && ${lookupCell(lookups[2].id)}==='7'`, 'Lookups show the source values');
  assert.doesNotMatch(JSON.stringify(saved), /源表中的同 ID/);

  async function editSource(id, operations) {
    const current = await read(), before = currentResource(current, source.id).smartTable;
    await request(`/api/v1/projects/${project.id}/operations`, 200, { expectedRevision: current.revision, requestId: id,
      ops: [{ kind: 'resource:update', resourceId: source.id, patch: { smartTable: applySmartDocumentOperations(before, operations) }, expected: { smartTable: before } }],
    }, token);
  }
  const pickerSearch = '[data-record-link-search]';
  const previewSearch = '[data-linked-records-search]';
  const setSearch = (selector, value) => evaluate(`const input=${find(selector)};
    input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('input',{bubbles:true}));`);
  await click(picker);
  await waitDom(find('[data-record-link-option=spare]'), 'External candidates open before a collaborator edits the source');
  await setSearch(pickerSearch, '专用记录');
  await click('[data-record-link-option=spare]');
  await editSource('rename_selected_candidate', [{ type:'record:update', tableId, recordId:'spare',
    values:{ field_1:'更新后的专用记录' } }]);
  await waitDom(`${find('[data-record-link-row=spare]')}?.textContent.includes('更新后的专用记录')`,
    'The open picker follows the source edit');
  assert.deepEqual(await evaluate(`return [${find(pickerSearch)}.value, ${find('[data-record-link-option=spare]')}.checked];`),
    ['专用记录', true]);
  await click('[data-panel-form] footer [data-action=panel-cancel]');
  const manualPreview = `${preview}[data-field-id="${definition.id}"]`;
  await click(manualPreview);
  await waitDom(`${find('[data-linked-records-row=same_row]')}?.textContent.includes('源表中的同 ID')`, 'External preview opens before a source edit');
  await setSearch(previewSearch, '外部标签');
  await editSource('rename_reference', [{ type: 'record:update', tableId, recordId, values: { field_1: '实时更新的外部标签', external_code: 9 } }]);
  await waitDom(`${find('[data-linked-records-row=same_row]')}?.textContent.includes('实时更新的外部标签')`,
    'The open preview follows the source edit and its search now matches');
  assert.equal(await evaluate(`return ${find(previewSearch)}.value;`), '外部标签');
  const expandLinked = '[data-linked-records-open=same_row]';
  const closeSourceDetail = '.sd-panel-host [data-reader-detail-close]';
  await click(expandLinked);
  await waitDom(find(closeSourceDetail), 'Expanding a linked row opens the read-only source record');
  await click(closeSourceDetail);
  await waitDom(`${find(previewSearch)}?.value==='外部标签' && !${find(closeSourceDetail)}`,
    'Closing the cross-file source record returns to the filtered linked list');
  assert.equal(await evaluate(`return document.activeElement===${find(expandLinked)};`), true);
  await click('[data-linked-records-close]');
  await waitDom(`${find(chip)}?.textContent.includes('实时更新的外部标签')`, 'Collaboration updates the external label');
  await waitDom(`${lookupCell(lookups[0].id)}==='实时更新的外部标签' && ${lookupCell(lookups[1].id)}==='9' && ${lookupCell(lookups[2].id)}===''`,
    'The manual lookup follows the changed record and the numeric condition no longer matches');
  await editSource('restore_numeric_match', [{ type:'record:update', tableId, recordId, values:{ external_code:7 } }]);
  await waitDom(`${lookupCell(lookups[2].id)}==='7' && document.querySelectorAll(${JSON.stringify(chip)}).length===2`,
    'The linked record and derived value return as soon as the external numeric condition matches again');

  await click('[data-select-view=intake_form]');
  const formPicker = `[data-record-form] [data-action=record-link-pick][data-field-id="${definition.id}"]`;
  await waitDom(find(formPicker), 'Open the cross-file question in the project form');
  await click(formPicker);
  await waitDom(find('[data-record-link-option=spare]'), 'The cross-file question offers source rows');
  await click('[data-record-link-option=spare]');
  await editSource('rename_source_during_form_choice', [{ type:'record:update', tableId, recordId:'spare',
    values:{ field_1:'填报时更新的专用记录' } }]);
  await waitDom(`${find('[data-record-link-row=spare]')}?.textContent.includes('填报时更新的专用记录')`,
    'An open form picker follows the source edit');
  await evaluate(`${find('[data-panel-form]')}.requestSubmit();`);
  const formInput = `[data-record-form] [data-form-field="${definition.id}"]`;
  await waitDom(`${find(formInput)}?.value==='spare' && !${find('[data-panel-form]')}`,
    'Confirm updates the current form draft after the collaboration repaint');
  assert.equal(currentResource(await read(), owner.id).smartTable.tables[0].records.length, 2);
  await click('[data-record-form] [data-action=form-cancel]');
  const gridId = saved.tables[0].views.find(view => view.type === 'grid').id;
  await click(`[data-select-view="${gridId}"]`);
  await waitDom(find(picker), 'Return to the target grid');
  await editSource('remove_reference', [{ type: 'record:remove', tableId, recordId }]);
  await waitDom(`${find(`[data-record-row="${recordId}"]`)}?.textContent.includes('关联记录不可用') && !${find(chip)}`, 'Deleted source row becomes unavailable');
  assert.equal(await pasteCopiedLinks(), true);
  await waitDom(`${find('[data-smart-status]')}?.textContent.includes('不符合关联条件')`,
    'Clipboard paste validates saved record IDs against the updated external source');
  assert.deepEqual(await copiedIds(), [], 'An invalid clipboard choice leaves the destination intact');
  await click(`[data-record-row="${recordId}"] [data-action=record-link-pick]`);
  await waitDom(`${find('[data-record-link-option=spare]')} && !${find(`[data-record-link-option="${recordId}"]`)}`, 'The unavailable link is excluded from new choices');
  await evaluate(`${find('[data-panel-form]')}.requestSubmit();`);
  await waitDom(`!${find('[data-panel-form]')}`, 'Confirming keeps the old selection');
  assert.deepEqual(currentResource(await read(), owner.id).smartTable.tables[0].records[0].values[definition.id], [recordId]);

  await editSource('restore_reference', [{ type: 'record:add', tableId, record: { id: recordId, values: { field_1: '恢复后可预览', join_key: '共用键' } } }]);
  await send('Page.navigate', { url: `${origin}/?project=${project.id}#/page/${overview.id}` });
  await waitDom(`${find(`[data-smart-block-id="relation_card"] ${chip}`)}?.textContent.includes('恢复后可预览')`, 'Embedded reader resolves the restored source');
  await click(`[data-smart-block-id="relation_card"] ${chip}`);
  await waitDom(`${find('[data-smart-block-id="relation_card"] [data-reader-detail]')}?.textContent.includes('恢复后可预览')`, 'Embedded reader opens the external record');
  assert.equal(await evaluate(`return ${find('[data-smart-block-id="relation_card"] [data-detail-source-open]')}?.href;`), sourceHref);
  const externalDetail = find('[data-smart-block-id=relation_card] [data-reader-detail] details');
  const externalModal = find('[data-smart-block-id=relation_card] [data-reader-detail] .sd-reader-record:modal');
  assert.equal(await evaluate(`return Boolean(${externalModal});`), true, 'The linked record opens in a modal over the current grid');
  assert.equal(await evaluate(`${find(`[data-smart-block-id="relation_card"] ${chip}`)}.focus();
    return ${externalModal}.contains(document.activeElement);`), true, 'The owner grid cannot take focus through the modal');
  await click('[data-smart-block-id=relation_card] [data-reader-detail] [data-action=detail-fullscreen]');
  await escape();
  assert.equal(await evaluate(`return ${externalDetail}.open && !${externalDetail}.hasAttribute('data-detail-fullscreen');`), true);
  await evaluate(`${externalDetail}.querySelector('[data-reader-detail-close]').focus();`);
  await escape();
  await waitDom(`!${externalDetail} && document.activeElement === ${find(`[data-smart-block-id="relation_card"] ${chip}`)}`,
    'Escape closes the linked detail and restores focus to the link in the grid');
  const embedded = '[data-smart-block-id=inline_relation]';
  await click(`${embedded} [data-record-row=inline_owner] [data-action=record-detail]`);
  const inlineChip = `${embedded} [data-reader-detail] [data-link-owner-field=inline_link]`;
  await waitDom(find(inlineChip), 'The embedded grid shows its linked record');
  await click(inlineChip);
  const inlineSource = find(`${embedded} [data-detail-source-open]`);
  await waitDom(inlineSource, 'A same-document linked record has a source link');
  assert.equal(await evaluate(`return Boolean(${find(`${embedded} [data-reader-detail] .sd-reader-record:modal`)});`), true);
  const inlineTitle = find(`${embedded} [data-reader-detail] summary > span`);
  assert.equal(await evaluate(`return ${inlineTitle}.textContent;`), '内嵌来源记录');
  const inlineUrl = new URL(await evaluate(`return ${inlineSource}.href;`));
  assert.equal(inlineUrl.hash, `#/page/${overview.id}`);
  assert.equal(inlineUrl.searchParams.get('smartBlock'), 'inline_relation');
  assert.equal(inlineUrl.searchParams.get('smartTable'), inlineTableId);
  assert.equal(inlineUrl.searchParams.get('smartView'), inlineDefaultView);
  await checkSourceTab(inlineSource, `${find(`${embedded} [data-reader-table]`)}?.value === '${inlineTableId}'
    && ${find(`${embedded} [data-reader-view]`)}?.value === '${inlineDefaultView}'
    && ${find(`${embedded} [data-record-row=inline_target]`)}?.textContent.includes('内嵌来源记录')`);
  assert.equal(await evaluate(`return ${find(`${embedded} [data-reader-detail] details`)}?.open;`), true);
  await evaluate(`${find(`${embedded} [data-reader-detail-close]`)}.focus();`);
  await escape();
  await waitDom(`${find(inlineChip)} && !${inlineSource} && document.activeElement === ${find(inlineChip)}`,
    'Escape in a nested linked detail restores the parent and its link focus');
  assert.equal(await evaluate(`return Boolean(${find(`${embedded} [data-reader-detail] dialog[open]`)});`), false);
  assert.equal(await evaluate(`return ${inlineTitle}.textContent;`), '记录详情');
  await click(`${embedded} [data-reader-detail] [data-action=record-link-preview][data-field-id=inline_link]`);
  await waitDom(linkedSearch, 'The embedded reader opens the linked list');
  assert.equal(await evaluate(`return ${linkedSource}?.href;`), inlineUrl.href);
  await evaluate(`const search=${linkedSearch}; search.value='内嵌来源'; search.dispatchEvent(new Event('input',{bubbles:true}));`);
  await checkSourceTab(linkedSource, `${find(`${embedded} [data-reader-view]`)}?.value === '${inlineDefaultView}'`);
  assert.equal(await evaluate(`return ${linkedSearch}?.value;`), '内嵌来源');
});
