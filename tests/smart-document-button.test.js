import assert from 'node:assert/strict';
import test from 'node:test';
import { SMART_DOCUMENT_LIMITS, normalizeSmartDocument, applySmartDocumentOperations, coerceSmartValue } from '../public/core/smart-document.js';
import * as buttonCore from '../public/core/smart-document-button.js';
import { canCopySmartButtonField, canCompareSmartButtonFields, smartButtonActions, smartButtonEnabled, smartButtonOperation, smartButtonOperations, smartButtonOperationSteps } from '../public/core/smart-document-button.js';
import { matchesSmartCondition, projectSmartRecords } from '../public/core/smart-document-query.js';
import { createSmartEditorSession } from '../public/smart-document-editor-state.js';
import { renderSmartDocument } from '../public/smart-document-view.js';
import { getAutomationSchema } from '../server/automation-api.js';
import { readSmartConditionValue, smartConditionOperators, smartConditionValueMarkup } from '../public/smart-document-condition-input.js';
import { prepareLocalBackup, readProjectBackup } from '../public/project-transfer.js';
import { createLocalProject } from '../public/wiki-demo.js';

test('ID extraction conditions use the native type of each selected part', () => {
  const extracted = part => ({ type: 'idCardExtract', idCardExtractSettings: { sourceFieldId: 'card', part } });
  const [age, birthDate, province, sex] = ['age', 'birthDate', 'province', 'sex'].map(extracted);
  assert.equal(canCompareSmartButtonFields(age, { type: 'number' }, 'gte'), true);
  assert.equal(canCompareSmartButtonFields({ type: 'date' }, birthDate, 'lt'), true);
  assert.equal(canCompareSmartButtonFields({ type: 'text' }, province, 'contains'), true);
  assert.equal(canCompareSmartButtonFields({ type: 'number' }, sex, 'eq'), false);
  assert.ok(smartConditionOperators(age).includes('gt'));
  assert.ok(smartConditionOperators(birthDate).includes('lt'));
  assert.ok(smartConditionOperators(sex).includes('contains'));
  assert.match(smartConditionValueMarkup(birthDate, 'eq', { value: '2000-02-29' }), /type="date".*value="2000-02-29"/);
  const input = value => ({ type: 'text', value, dataset: {}, hasAttribute: () => false });
  assert.equal(readSmartConditionValue(input('2000-02-29'), birthDate, 'eq'), '2000-02-29');
  assert.equal(readSmartConditionValue(input('26'), age, 'gt'), 26);
});

function fixture() {
  return { version: 1, activeTableId: 'table', tables: [
    { id: 'table', title: '工单', fields: [
      { id: 'title', title: '标题', type: 'text' },
      { id: 'status', title: '状态', type: 'select', options: ['待处理', '完成'] },
      { id: 'button', title: '操作', type: 'button', buttonSettings: {
        label: '标为完成', color: 'green', successMessage: '工单已处理',
        action: { type: 'updateRecord', fieldId: 'status', value: '完成' },
      } },
    ], records: [
      { id: 'first', values: { title: '工单甲', status: '待处理' } },
      { id: 'second', values: { title: '工单乙', status: '待处理' } },
    ], views: [{ id: 'grid', title: '表格', type: 'grid', options: {} }] },
  ] };
}

function viewerButtonFixture() {
  const document = fixture(), table = document.tables[0];
  const identities = ['a', 'b'].map(char => ({ id: 'wps:' + char.repeat(64), name: '同名验收人' }));
  table.fields.push({ id: 'reviewer', title: '验收人', type: 'contact' });
  table.records.forEach((record, index) => { record.values.reviewer = [identities[index]]; });
  return { document, table, settings: table.fields[2].buttonSettings, identities };
}

test('delayed button phases expose the pre-delay write and resume against the latest saved rows', () => {
  const source = fixture(), table = source.tables[0];
  table.fields[2].buttonSettings.action = { type:'sequence', steps:[
    { type:'updateRecord', fieldId:'title', value:'前置写入' },
    { type:'delay', seconds:18 },
    { type:'updateRecord', tableId:'table', scope:{ type:'matching', conditions:[
      { fieldId:'title', operator:'eq', value:'等待期间加入' },
    ] }, updates:[{ fieldId:'status', value:'完成' }] },
  ] };
  const document = normalizeSmartDocument(source);
  const session = createSmartEditorSession({ document, actor:'验收者' });
  assert.throws(() => session.runButton('table','first','button'), /后台/u);
  const run = session.prepareDelayedButton('table','first','button');
  const first = run.next();
  assert.equal(first.done, false);
  assert.deepEqual([first.value.seconds, first.value.stepNumber], [18, 3]);
  assert.deepEqual(first.value.document.tables[0].records.map(record => record.values.title), ['前置写入','工单乙']);
  assert.deepEqual(first.value.document.tables[0].records.map(record => record.values.status), ['待处理','待处理']);
  assert.equal(session.getDocument().tables[0].records[0].values.title, '工单甲');

  const latest = applySmartDocumentOperations(first.value.document, [
    { type:'record:update', tableId:'table', recordId:'second', values:{ title:'等待期间加入' } },
  ]);
  const last = run.next(latest);
  assert.equal(last.done, true);
  assert.deepEqual(last.value.tables[0].records.map(record => record.values.title), ['前置写入','等待期间加入']);
  assert.deepEqual(last.value.tables[0].records.map(record => record.values.status), ['待处理','完成']);
});

test('delay accepts whole seconds, skips an inactive branch, and stops if the button changes while waiting', () => {
  const source = fixture(), table = source.tables[0], settings = table.fields[2].buttonSettings;
  for (const seconds of [0, 61, 1.5, '1', undefined]) {
    settings.action = { type:'delay', ...(seconds === undefined ? {} : { seconds }) };
    assert.throws(() => normalizeSmartDocument(source), /1.*60.*秒/u);
  }
  settings.action = { type:'sequence', steps:[
    { type:'branch', branches:[{ title:'不会匹配', conditions:[{ fieldId:'title', operator:'eq', value:'其他工单' }],
      steps:[{ type:'delay', seconds:1 }] }] },
    { type:'delay', seconds:60 },
    { type:'updateRecord', fieldId:'status', value:'完成' },
  ] };
  const document = normalizeSmartDocument(source);
  const run = createSmartEditorSession({ document }).prepareDelayedButton('table','first','button');
  const phase = run.next();
  assert.deepEqual([phase.value.seconds, phase.value.stepNumber], [60, 4]);
  const changed = structuredClone(phase.value.document);
  changed.tables[0].fields[2].buttonSettings.enabled = false;
  assert.throws(() => run.next(changed), /按钮.*已改变/u);
  assert.equal(changed.tables[0].records[0].values.status, '待处理');
});

test('button conditions match the authenticated current contact by ID and remain false without an identity', () => {
  const { document, settings, identities } = viewerButtonFixture();
  let viewer = identities[0].id;
  for (const operator of ['eq', 'in', 'ne', 'notIn']) {
    settings.conditions = [{ fieldId: 'reviewer', operator, value: { currentViewer: true } }];
    const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(document)));
    assert.deepEqual(reopened.tables[0].fields[2].buttonSettings.conditions, settings.conditions);
    const session = createSmartEditorSession({ document: reopened, actorContact: identities[0], readViewerContactId: () => viewer });
    const positive = ['eq', 'in'].includes(operator);
    const matches = positive ? 'first' : 'second';
    const misses = positive ? 'second' : 'first';
    viewer = identities[0].id;
    assert.throws(() => session.runButton('table', misses, 'button'), /未符合/u);
    assert.equal(session.runButton('table', matches, 'button'), true);
    assert.equal(session.undo(), true);
    viewer = undefined;
    assert.throws(() => session.runButton('table', matches, 'button'), /未符合/u);
    viewer = identities[1].id;
    assert.equal(session.runButton('table', misses, 'button'), true);
  }
  settings.conditions = [{ fieldId: 'title', operator: 'eq', value: { currentViewer: true } }];
  assert.throws(() => normalizeSmartDocument(document), /当前登录人.*联系人/u);
  settings.conditions[0] = { fieldId: 'reviewer', operator: 'contains', value: { currentViewer: true } };
  assert.throws(() => normalizeSmartDocument(document), /当前登录人.*联系人/u);
});

test('button scope, branch and prompt compare the same current identity without using it on behalf of a missing session', () => {
  const { document, settings, identities, table } = viewerButtonFixture();
  const me = { fieldId: 'reviewer', operator: 'eq', value: { currentViewer: true } };
  settings.action = { type: 'sequence', steps: [
    { type: 'branch', branches: [{ title: '由本人验收', conditions: [me], steps: [
      { type: 'showGlobalPrompt', text: '完成验收', conditions: [me] },
    ] }] },
    { type: 'updateRecord', tableId: 'table', scope: { type: 'matching', conditions: [me] }, updates: [{ fieldId: 'status', value: '完成' }] },
  ] };
  const normalized = normalizeSmartDocument(document);
  const prompts = [];
  const session = createSmartEditorSession({ document: normalized, actorContact: identities[0] });
  assert.equal(session.runButton('table', 'first', 'button', { onPrompt: result => prompts.push(result.text) }), true);
  assert.deepEqual(prompts, ['完成验收']);
  assert.deepEqual(session.getDocument().tables[0].records.map(record => record.values.status), ['完成', '待处理']);
  const guest = createSmartEditorSession({ document: normalized });
  assert.equal(guest.runButton('table', 'first', 'button', { onPrompt: () => assert.fail('cannot run the branch') }), false);
  table.fields.push({ id: 'reminder', title: '提醒', type: 'automation', automationSettings: {
    trigger: 'updated', triggerFieldId: 'status', contactFieldId: 'reviewer', conditions: [me],
  } });
  assert.throws(() => normalizeSmartDocument(document), /当前登录人/u);
});

test('style-only button modifies matching cells, preserves record content history and supports undo', async () => {
  const source = fixture(), table = source.tables[0];
  table.records[0].createdAt = table.records[0].updatedAt = '2026-11-22T00:00:00Z';
  table.records[0].cellStyles = { title: { fillColor: '#bbddee' } };
  table.fields[2].buttonSettings.action = { type: 'updateRecord', tableId: 'table',
    scope: { type: 'matching', conditions: [{ fieldId: 'title', operator: 'eq', value: '工单甲' }] },
    styles: [{ fieldId: 'title', textColor: '#960020' }, { fieldId: 'status', fillColor: '#ffeecc' }],
  };
  const before = normalizeSmartDocument(source);
  const saved = [];
  const session = createSmartEditorSession({ document: before, actor: '值班员', onSave: async document => { saved.push(document); } });
  assert.equal(session.runButton('table', 'second', 'button'), true);
  const [first, second] = session.getDocument().tables[0].records;
  assert.deepEqual(first, { ...before.tables[0].records[0], cellStyles: {
    title: { textColor: '#960020', fillColor: '#bbddee' }, status: { fillColor: '#ffeecc' },
  } });
  assert.deepEqual(second, before.tables[0].records[1]);
  assert.equal(session.runButton('table', 'first', 'button'), false);
  assert.equal(session.undo(), true);
  assert.deepEqual(session.getDocument(), before);
  assert.equal(session.redo(), true);
  assert.equal(await session.save(), true);
  const restored = normalizeSmartDocument(JSON.parse(JSON.stringify(saved[0])));
  assert.deepEqual(restored.tables[0].records[0], first);
  const project = createLocalProject();
  project.resources = [{ id: 'styled', type: 'smartTable', name: '工单', smartTable: restored }];
  const backup = await prepareLocalBackup({ project, assets: [] });
  const imported = (await readProjectBackup(backup.blob)).project.resources[0].smartTable;
  assert.deepEqual(imported, restored);
  const cleared = applySmartDocumentOperations(restored, [{ type: 'record:style', tableId: 'table', recordIds: ['first'],
    styles: [{ fieldId: 'title', fillColor: null }] }]);
  assert.deepEqual(cleared.tables[0].records[0].cellStyles.title, { textColor: '#960020' });
  assert.throws(() => applySmartDocumentOperations(restored, [{ type: 'record:style', tableId: 'table',
    recordIds: ['first', 'missing'], styles: [{ fieldId: 'title', fillColor: '#551122' }] }]), /记录不存在/u);
  assert.throws(() => applySmartDocumentOperations(restored, [{ type: 'record:style', tableId: 'table',
    recordIds: ['first'], styles: [{ fieldId: 'title', textColor: 'url(bad)' }] }]), /颜色/u);
  assert.throws(() => applySmartDocumentOperations(restored, [{ type: 'field:remove', tableId: 'table', fieldId: 'status' }]),
    /字段.*不存在|样式.*字段/u);
  const removed = applySmartDocumentOperations(restored, [
    { type: 'field:remove', tableId: 'table', fieldId: 'button' },
    { type: 'field:remove', tableId: 'table', fieldId: 'status' },
  ]);
  assert.equal(removed.tables[0].records[0].cellStyles.status, undefined);
});

test('direct button links validate their protocol and encode live field values without changing the destination host', () => {
  const { resolveSmartButtonLink } = buttonCore;
  const raw = fixture();
  const field = raw.tables[0].fields[2];
  const normalize = url => {
    field.buttonSettings.action = { type:'openLink', url };
    return normalizeSmartDocument(raw).tables[0].fields[2].buttonSettings.action;
  };
  assert.deepEqual(normalize('https://example.test/{{title}}?next={{status}}'), {
    type:'openLink',url:'https://example.test/{{title}}?next={{status}}',
  });
  assert.equal(resolveSmartButtonLink(normalize('https://example.test/{{title}}?next={{status}}'),
    id => id === 'title' ? '测试/单' : 'x&outside=yes'), 'https://example.test/%E6%B5%8B%E8%AF%95%2F%E5%8D%95?next=x%26outside%3Dyes');
  assert.throws(() => resolveSmartButtonLink(normalize('https://example.test/{{title}}/ticket'), () => '..'), /路径/);
  assert.equal(resolveSmartButtonLink(normalize('{{title}}'), () => 'https://example.test/work'), 'https://example.test/work');
  assert.throws(() => resolveSmartButtonLink(normalize('{{title}}'), () => 'javascript:alert(1)'), /HTTP/);
  assert.throws(() => normalize('https://{{title}}/'), /域名/);
  assert.throws(() => normalize('https:///{{title}}/'), /HTTP/);
  assert.throws(() => normalize('https://example.test/{{missing}}'), /字段.*不存在/);
  assert.throws(() => normalize('https://user:password@example.test/'), /HTTP/);
});

test('a direct form button selects a validated same-table form and clears if that view is removed', () => {
  const raw = fixture();
  raw.tables[0].views.push({id:'submit',title:'填写',type:'form'});
  raw.tables[0].fields[2].buttonSettings.action={type:'openForm',viewId:'submit'};
  const normalized=normalizeSmartDocument(raw);
  assert.deepEqual(normalized.tables[0].fields[2].buttonSettings.action,{type:'openForm',viewId:'submit'});
  const removed=applySmartDocumentOperations(normalized,[{type:'view:remove',tableId:'table',viewId:'submit'}]);
  assert.equal(removed.tables[0].fields[2].buttonSettings.action,null);
  raw.tables[0].fields[2].buttonSettings.action.viewId='grid';
  assert.throws(()=>normalizeSmartDocument(raw),/表单视图/);
});

function crossTableFormFixture() {
  const raw = fixture(), [source] = raw.tables;
  source.views.push({ id:'submit', title:'表单视图', type:'form' });
  const crossSettings = source.fields[2].buttonSettings;
  crossSettings.action = { type:'openForm', tableId:'archive', viewId:'submit' };
  crossSettings.enabled = false;
  source.fields.push({ id:'local_form', title:'本表表单', type:'button', buttonSettings:{
    label:'本地填写', color:'green', successMessage:'', action:{ type:'openForm', viewId:'submit' },
  } });
  raw.tables.push({ id:'archive', title:'归档', fields:[{ id:'title', title:'标题', type:'text' }], records:[],
    views:structuredClone(source.views) });
  return raw;
}

test('direct form buttons validate and retain the exact table and form IDs after JSON round-trip', () => {
  const raw = crossTableFormFixture(), cross = { type:'openForm', tableId:'archive', viewId:'submit' };
  const [source, target] = raw.tables;
  const normalized = normalizeSmartDocument(JSON.parse(JSON.stringify(raw)));
  assert.deepEqual(normalized.tables[0].fields[2].buttonSettings.action, cross);
  assert.deepEqual(normalized.tables[0].fields[3].buttonSettings.action, { type:'openForm', viewId:'submit' });
  source.fields[3].buttonSettings.action.tableId = source.id;
  assert.deepEqual(normalizeSmartDocument(raw).tables[0].fields[3].buttonSettings.action, { type:'openForm', viewId:'submit' });
  target.views[1].type = 'grid';
  assert.throws(() => normalizeSmartDocument(raw), /表单视图/);
  target.views[1].type = 'form';
  source.fields[2].buttonSettings.action.tableId = 'missing';
  assert.throws(() => normalizeSmartDocument(raw), /数据表不存在/);
  source.fields[2].buttonSettings.action.tableId = 'constructor';
  assert.throws(() => normalizeSmartDocument(raw), /标识无效/);
  source.fields[2].buttonSettings.action = cross;
  source.views.pop();
  assert.throws(() => normalizeSmartDocument(raw), /表单视图/);
});

test('changing or deleting a cross-table button destination clears only that action and can be undone', () => {
  const document = normalizeSmartDocument(crossTableFormFixture());
  const [source] = document.tables;
  const view = { tableId:'archive', viewId:'submit' };
  const renamed = applySmartDocumentOperations(document, [{ type:'view:update', ...view, patch:{ title:'登记表单' } }]);
  assert.deepEqual(renamed.tables[0].fields[2].buttonSettings, source.fields[2].buttonSettings);
  for (const operation of [
    { type:'view:update', ...view, patch:{ type:'grid' } },
    { type:'view:remove', ...view },
    { type:'table:remove', tableId:'archive' },
  ]) {
    const session = createSmartEditorSession({ document });
    const changed = session.apply([operation]);
    assert.deepEqual(changed.tables[0].fields[2].buttonSettings, { label:'标为完成', color:'green', successMessage:'工单已处理', action:null });
    assert.deepEqual(changed.tables[0].fields[3].buttonSettings, source.fields[3].buttonSettings);
    assert.equal(session.undo(), true);
    assert.deepEqual(session.getDocument(), document);
  }
});

test('duplicating source or target tables preserves cross-table form IDs and local form scope', () => {
  const document = normalizeSmartDocument(crossTableFormFixture());
  const duplicated = applySmartDocumentOperations(document, [{ type:'table:duplicate', tableId:'table' }]);
  const copy = duplicated.tables.find(table => table.id === duplicated.activeTableId);
  const cross = copy.fields[2].buttonSettings.action, local = copy.fields[3].buttonSettings.action;
  assert.deepEqual(cross, { type:'openForm', tableId:'archive', viewId:'submit' });
  assert.deepEqual(local, { type:'openForm', viewId:'submit' });
  assert.equal(buttonCore.smartButtonTargetTableId(local, copy.id), copy.id);
  const duplicatedTarget = applySmartDocumentOperations(duplicated, [{ type:'table:duplicate', tableId:'archive' }]);
  assert.notEqual(duplicatedTarget.activeTableId, 'archive');
  assert.equal(duplicatedTarget.tables[0].fields[2].buttonSettings.action.tableId, 'archive');
});

test('the published direct form action schema permits a cross-table ID without requiring it', () => {
  const settings = getAutomationSchema().$defs.ResourcePatch.properties.smartTable.properties.tables.items.properties.fields.items.properties.buttonSettings;
  const form = settings.properties.action.anyOf.find(action => action.properties?.type.const === 'openForm');
  assert.deepEqual(form.required, ['type', 'viewId']);
  assert.equal(typeof form.properties.tableId?.pattern, 'string');
  const tableId = new RegExp(form.properties.tableId.pattern);
  assert.equal(tableId.test('archive'), true);
  assert.equal(tableId.test('other/archive'), false);
});

test('a WPS message action keeps validated field tokens and recipient settings without producing record operations', () => {
  const raw = fixture();
  const [table] = raw.tables, field = table.fields[2];
  table.fields.push({ id: 'owners', title: '负责人', type: 'contact' });
  const action = field.buttonSettings.action = { type: 'sendWpsMessage', recipient: { type: 'user', fieldId: 'owners' },
    title: '待办 {{title}}', content: '任务状态 {{status}}\n请处理', links: [{ label: '打开工单', url: 'https://example.test/ticket' }] };
  const normalized = normalizeSmartDocument(raw);
  assert.deepEqual(normalized.tables[0].fields[2].buttonSettings.action, action);
  assert.throws(() => smartButtonOperations(normalized.tables[0], 'first', field.id, coerceSmartValue), /WPS 协作/);
  const withAction = next => { field.buttonSettings.action = next; return () => normalizeSmartDocument(raw); };
  assert.throws(withAction({ ...action, recipient: { type: 'user', fieldId: 'title' } }), /联系人/);
  assert.throws(withAction({ ...action, content: '{{missing}}' }), /引用.*不存在/);
  assert.throws(withAction({ ...action, content: '{{title }' }), /引用格式/);
  assert.throws(withAction({ ...action, recipient: { type: 'user', fieldId: 'owners', memberId: 'wps:' + 'a'.repeat(64) } }), /接收/);
  assert.throws(withAction({ ...action, links: [{ label: '链接', url: 'https://user:pass@example.test' }] }), /链接/);
  assert.throws(withAction({ ...action, links: [{ label: '链接', url: 'http:example.test' }] }), /链接/);
  assert.throws(withAction({ ...action, links: [{ label: '链接', url: 'https://example.test/a b' }] }), /链接/);
  assert.throws(withAction({ ...action, links: Array.from({ length: 4 }, () => action.links[0]) }), /链接/);
  const flow = { type: 'sequence', steps: [action, { type: 'updateRecord', fieldId: 'status', value: '完成' }] };
  const savedFlow = withAction(flow)();
  assert.deepEqual(savedFlow.tables[0].fields[2].buttonSettings.action, flow);
  assert.throws(() => smartButtonOperations(savedFlow.tables[0], 'first', field.id, coerceSmartValue), /WPS 协作/);
});

test('WPS personal card interactions validate an add or a current-record update and exclude navigation', () => {
  const raw = crossTableFixture();
  const field = raw.tables[0].fields[2];
  const action = { type:'sendWpsMessage', recipient:{type:'user',memberId:'wps:'+'a'.repeat(64)}, title:'工单', content:'请处理',
    interactions:[
      { label:'确认', afterLabel:'已确认', action:{ type:'updateRecord', updates:[{fieldId:'status',value:'完成'}] } },
      { label:'归档', afterLabel:'已归档', action:{ type:'addRecord', tableId:'archive', updates:[{fieldId:'memo',sourceFieldId:'title'}] } },
    ] };
  const check = value => { field.buttonSettings.action=value; return normalizeSmartDocument(raw); };
  assert.deepEqual(check(action).tables[0].fields[2].buttonSettings.action, action);
  const renamed = applySmartDocumentOperations(raw, [{type:'field:update',tableId:'table',fieldId:'status',
    patch:{options:['待处理','已完成']},choiceChanges:[{from:'完成',to:'已完成'}]}]);
  assert.equal(renamed.tables[0].fields[2].buttonSettings.action.interactions[0].action.updates[0].value,'已完成');
  const sameTable = check({...action,interactions:[{label:'复制',afterLabel:'已复制',action:{type:'addRecord',tableId:'table',updates:[]}}]});
  const duplicated = applySmartDocumentOperations(sameTable, [{type:'table:duplicate',tableId:'table'}]).tables.at(-1);
  assert.equal(duplicated.fields[2].buttonSettings.action.interactions[0].action.tableId,duplicated.id);
  assert.throws(() => check({...action, recipient:{type:'chat',groupId:'team'}}), /个人/);
  assert.throws(() => check({...action, links:[{label:'链接',url:'https://example.test'}]}), /同时/);
  const interaction = next => ({...action, interactions:[{...action.interactions[0], action:next}]});
  assert.throws(() => check(interaction({type:'addRecord',tableId:'archive',count:2,updates:[]})), /互动/);
  assert.throws(() => check(interaction({type:'updateRecord',tableId:'archive',scope:{type:'all'},updates:[{fieldId:'memo',value:'记录'}]})), /互动/);
  assert.throws(() => check(interaction({type:'addRecord',tableId:'archive',updates:[{fieldId:'memo',sourceFieldId:'title',sourceStep:2}]})), /互动/);
  assert.throws(() => check(interaction({type:'updateRecord',updates:[{fieldId:'missing',value:'完成'}]})), /目标字段/);
  assert.throws(() => check(interaction({type:'addRecord',tableId:'missing',updates:[]})), /目标数据表/);
});

function crossTableFixture() {
  const base = fixture();
  base.tables[0].fields[2].buttonSettings.action = { type: 'addRecord', tableId: 'archive', updates: [
    { fieldId: 'memo', sourceFieldId: 'title' }, { fieldId: 'status', value: '归档' },
  ] };
  base.tables.push({ id: 'archive', title: '资料库', fields: [
    { id: 'memo', title: '标题', type: 'longText', unique: true },
    { id: 'status', title: '状态', type: 'select', options: ['待接收', '归档'], defaultValue: '待接收' },
    { id: 'count', title: '数量', type: 'number', defaultValue: 3 },
  ], records: [], views: [{ id: 'grid', title: '表格', type: 'grid' }] });
  return base;
}

function previousFieldsFixture() {
  const raw = crossTableFixture();
  const [trigger, archive] = raw.tables;
  trigger.fields.push({ id: 'count', title: '同 ID 的文本字段', type: 'text' }, { id: 'total', title: '总量', type: 'number' },
    { id: 'verified', title: '确认', type: 'checkbox' });
  archive.fields.push({ id: 'verified', title: '确认', type: 'checkbox', defaultValue: false });
  trigger.fields[2].buttonSettings.action = { type: 'sequence', steps: [
    { type: 'addRecord', tableId: 'archive', updates: [{ fieldId: 'memo', value: '归档后的标题' }] },
    { type: 'updateRecord', updates: [{ fieldId: 'total', sourceFieldId: 'count', sourceStep: 2 },
      { fieldId: 'verified', sourceFieldId: 'verified', sourceStep: 2 }] },
    { type: 'addRecord', tableId: 'table', updates: [{ fieldId: 'title', sourceFieldId: 'memo', sourceStep: 2 },
      { fieldId: 'total', sourceFieldId: 'total', sourceStep: 3 }, { fieldId: 'count', sourceFieldId: 'title' }] },
  ] };
  return raw;
}

test('button action steps read actual prior record values including defaults and retain the trigger-row snapshot', () => {
  const source = normalizeSmartDocument(previousFieldsFixture());
  let triggerTitle = '点击时的原始标题';
  const options = { tables: source.tables, readSourceValue: () => triggerTitle };
  const planner = smartButtonOperationSteps(source.tables[0], 'first', 'button', coerceSmartValue, options);
  const archive = planner.next();
  assert.equal(archive.done, false);
  assert.deepEqual(archive.value, { type: 'record:add', tableId: 'archive', record: { values: { memo: '归档后的标题' } } });
  triggerTitle = '中途变化的触发值';
  let draft = applySmartDocumentOperations(source, [archive.value]);
  const archiveRecord = draft.tables[1].records[0];
  const archiveValues = { ...archiveRecord.values };
  const modify = planner.next({ recordId: archiveRecord.id, values: archiveValues });
  archiveValues.memo = '外部更改';
  assert.deepEqual(modify.value, { type: 'record:update', tableId: 'table', recordId: 'first', values: { total: 3, verified: false } });
  draft = applySmartDocumentOperations(draft, [modify.value]);
  const added = planner.next({ recordId: 'first', values: draft.tables[0].records[0].values });
  assert.deepEqual(added.value, { type: 'record:add', tableId: 'table', record: { values: { title: '归档后的标题', total: 3, count: '点击时的原始标题' } } });
  draft = applySmartDocumentOperations(draft, [added.value]);
  assert.equal(planner.next().done, true);
  assert.equal(draft.tables[0].records.at(-1).values.total, 3);
  assert.equal(source.tables[0].records[0].values.total, null);
  assert.throws(() => smartButtonOperations(source.tables[0], 'first', 'button', coerceSmartValue, options), /第\s*2\s*步.*输出/);
  assert.throws(() => {
    const missing = smartButtonOperationSteps(source.tables[0], 'first', 'button', coerceSmartValue, options);
    missing.next();
    missing.next({ recordId: 'added', values: { count: 3 } });
  }, /第\s*2\s*步.*输出/);
});

test('the prior record scope updates the actual added record and exposes its resulting values', () => {
  const raw = crossTableFixture();
  const [trigger, archive] = raw.tables;
  archive.records.push({ id: 'other', values: { memo: '此前记录' } });
  trigger.fields[2].buttonSettings.action = { type: 'sequence', steps: [
    { type: 'addRecord', tableId: 'archive', updates: [{ fieldId: 'memo', value: '新归档记录' }] },
    { type: 'updateRecord', tableId: 'archive', scope: { type: 'step', sourceStep: 2 }, updates: [{ fieldId: 'memo', value: '更正后标题' }] },
    { type: 'updateRecord', updates: [{ fieldId: 'title', sourceFieldId: 'memo', sourceStep: 3 }] },
  ] };
  let draft = normalizeSmartDocument(raw);
  const planner = smartButtonOperationSteps(draft.tables[0], 'first', 'button', coerceSmartValue, { tables: draft.tables });
  draft = applySmartDocumentOperations(draft, [planner.next().value]);
  const { id: recordId, values } = draft.tables[1].records.at(-1);
  const update = planner.next({ recordId, values }).value;
  assert.deepEqual(update, { type: 'record:update', tableId: 'archive', recordId, values: { memo: '更正后标题' } });
  draft = applySmartDocumentOperations(draft, [update]);
  const finalUpdate = planner.next({ recordId, values: draft.tables[1].records.at(-1).values }).value;
  assert.equal(finalUpdate.values.title, '更正后标题');
  assert.equal(draft.tables[1].records[0].values.memo, '此前记录');
});

test('scoped batch selection sees earlier operations and skips a step with no matches', () => {
  const raw = crossTableFixture();
  const [trigger, archive] = raw.tables;
  archive.records.push({ id: 'other', values: { memo: '此前记录', status: '归档' } });
  trigger.fields[2].buttonSettings.action = { type: 'sequence', steps: [
    { type: 'addRecord', tableId: 'archive', updates: [{ fieldId: 'memo', value: '新归档记录' }] },
    { type: 'updateRecord', tableId: 'archive', scope: { type: 'matching', conditions: [{ fieldId: 'status', operator: 'eq', value: '待接收' }] },
      updates: [{ fieldId: 'status', value: '归档' }] },
    { type: 'updateRecord', tableId: 'archive', scope: { type: 'matching', conditions: [{ fieldId: 'status', operator: 'eq', value: '待接收' }] },
      updates: [{ fieldId: 'count', value: 1 }] },
    { type: 'updateRecord', tableId: 'archive', scope: { type: 'all' }, updates: [{ fieldId: 'count', value: 2 }] },
  ] };
  let draft = normalizeSmartDocument(raw);
  const selectRecordIds = (tableId, conditions) => {
    const table = draft.tables.find(item => item.id === tableId);
    const fields = new Map(table.fields.map(field => [field.id, field]));
    return table.records.filter(record => !conditions || conditions.every(condition => matchesSmartCondition(
      record.values[condition.fieldId], condition, fields.get(condition.fieldId)))).map(record => record.id);
  };
  const planner = smartButtonOperationSteps(draft.tables[0], 'first', 'button', coerceSmartValue, { tables: draft.tables, selectRecordIds });
  draft = applySmartDocumentOperations(draft, [planner.next().value]);
  const { id: recordId, values } = draft.tables[1].records.at(-1);
  const match = planner.next({ recordId, values }).value;
  assert.deepEqual(match, { type: 'record:updateMany', tableId: 'archive', recordIds: [recordId], values: { status: '归档' } });
  draft = applySmartDocumentOperations(draft, [match]);
  assert.deepEqual(planner.next().value, { type: 'record:updateMany', tableId: 'archive', recordIds: ['other', recordId], values: { count: 2 } });
  assert.equal(planner.next().done, true);
});

test('updateMany records field changes and rejects the whole batch when a record violates uniqueness', () => {
  const raw = fixture();
  raw.tables[0].fields[0].unique = true;
  const doc = normalizeSmartDocument(raw);
  const context = { now: '2026-10-03T02:00:00.000Z', actor: '操作人' };
  const update = { type: 'record:updateMany', tableId: 'table', recordIds: ['first', 'second'], values: { status: '完成' } };
  const saved = applySmartDocumentOperations(doc, [update], context);
  for (const record of saved.tables[0].records) {
    assert.equal(record.values.status, '完成');
    assert.deepEqual(record.fieldUpdates.at(-1), { fieldIds: ['status'], updatedAt: context.now, updatedBy: context.actor });
  }
  assert.throws(() => applySmartDocumentOperations(doc, [{ ...update, values: { title: '同一标题' } }]), /重复|唯一/);
  assert.deepEqual(doc.tables[0].records.map(record => record.values.title), ['工单甲', '工单乙']);
  for (const recordIds of [[], ['first', 'first'], ['first', 'missing']]) {
    assert.throws(() => applySmartDocumentOperations(doc, [{ ...update, recordIds }]), /数量|重复|不存在/);
  }
});

test('only a prior step with one output record can supply a scoped update or copied field', () => {
  const invalid = [
    { previous: { type: 'updateRecord', tableId: 'archive', scope: { type: 'all' }, updates: [{ fieldId: 'count', value: 0 }] }, tableId: 'archive' },
    { previous: { type: 'addRecord', tableId: 'archive', updates: [] }, tableId: 'table' },
  ];
  for (const { previous, tableId } of invalid) {
    const raw = crossTableFixture();
    raw.tables[0].fields[2].buttonSettings.action = { type: 'sequence', steps: [
      previous,
      { type: 'updateRecord', tableId, scope: { type: 'step', sourceStep: 2 },
        updates: tableId === 'table' ? [{ fieldId: 'title', value: '更新' }] : [{ fieldId: 'count', value: 1 }] },
    ] };
    assert.throws(() => normalizeSmartDocument(raw), /来源步骤/);
  }
  const raw = crossTableFixture();
  raw.tables[0].fields[2].buttonSettings.action = { type: 'sequence', steps: [
    invalid[0].previous, { type: 'updateRecord', updates: [{ fieldId: 'title', sourceFieldId: 'memo', sourceStep: 2 }] },
  ] };
  assert.throws(() => normalizeSmartDocument(raw), /来源步骤/);
});

test('matching scopes resolve target-table condition fields and keep exact choice conditions current on option renames', () => {
  const raw = crossTableFixture();
  raw.tables[1].fields.push({ id: 'button', title: '其他表同 ID 的字段', type: 'text' });
  raw.tables[0].fields[2].buttonSettings.action = {
    type: 'updateRecord', tableId: 'archive', scope: { type: 'matching', conditions: [
      { fieldId: 'status', operator: 'eq', value: '归档' },
      { fieldId: 'status', operator: 'contains', value: '归档' },
      { fieldId: 'button', operator: 'notEmpty' },
    ] }, updates: [{ fieldId: 'count', value: 10 }],
  };
  const renamed = applySmartDocumentOperations(raw, [{ type: 'field:update', tableId: 'archive', fieldId: 'status',
    patch: { options: ['待接收', '已归档'] }, choiceChanges: [{ from: '归档', to: '已归档' }] }]);
  const { scope } = renamed.tables[0].fields[2].buttonSettings.action;
  assert.deepEqual(scope.conditions.map(rule => rule.value), ['已归档', '归档', undefined]);
  assert.throws(() => applySmartDocumentOperations(renamed, [{ type: 'field:remove', tableId: 'archive', fieldId: 'button' }]), /字段.*不存在/);
  assert.throws(() => applySmartDocumentOperations(renamed, [{ type: 'field:update', tableId: 'archive', fieldId: 'status',
    patch: { options: ['待接收'] }, choiceChanges: [{ from: '已归档', to: null }] }]), /待删除的选项/);
});

test('scoped actions preserve local targets in a table duplicate and reject invalid ranges', () => {
  const raw = crossTableFixture();
  const settings = raw.tables[0].fields[2].buttonSettings;
  settings.action = { type: 'sequence', steps: [
    { type: 'addRecord', tableId: 'table', updates: [] },
    { type: 'updateRecord', tableId: 'table', scope: { type: 'step', sourceStep: 2 }, updates: [{ fieldId: 'title', value: '更名' }] },
    { type: 'updateRecord', tableId: 'archive', scope: { type: 'all' }, updates: [{ fieldId: 'count', value: 10 }] },
  ] };
  const duplicated = applySmartDocumentOperations(raw, [{ type: 'table:duplicate', tableId: 'table' }]);
  const copy = duplicated.tables.find(table => table.id === duplicated.activeTableId);
  assert.deepEqual(copy.fields[2].buttonSettings.action.steps.map(step => step.tableId), [copy.id, copy.id, 'archive']);
  const [,, batch] = settings.action.steps;
  for (const scope of [{ type: 'matching', conditions: [] }, { type: 'all', conditions: [] },
    { type: 'step', sourceStep: 2 }, { type: 'unsupported' }]) {
    settings.action = { ...batch, scope };
    assert.throws(() => normalizeSmartDocument(raw), /按钮.*范围|至少.*条件|来源步骤/);
  }
});

function findAction(tableId, scope, fieldIds = ['count'], onEmpty = 'continue') {
  return { type: 'findRecords', tableId, scope, fieldIds, onEmpty };
}

function findPlanOptions(getDocument, onFind) {
  const target = tableId => getDocument().tables.find(table => table.id === tableId);
  return {
    tables: getDocument().tables, onFind,
    selectRecordIds(tableId, conditions) {
      const table = target(tableId);
      const fields = new Map(table.fields.map(field => [field.id, field]));
      return table.records.filter(record => !conditions || conditions.every(condition => matchesSmartCondition(
        record.values[condition.fieldId], condition, fields.get(condition.fieldId)))).map(record => record.id);
    },
    readFoundRecords(tableId, recordIds, fieldIds) {
      const records = new Map(target(tableId).records.map(record => [record.id, record]));
      return recordIds.map(recordId => ({ recordId, values: Object.fromEntries(fieldIds.map(id => [id, records.get(recordId).values[id]])) }));
    },
  };
}

test('Find reads earlier staged mutations and passes its selected field to a later assignment', () => {
  const raw = crossTableFixture();
  raw.tables[0].fields.push({ id: 'count', title: '数量', type: 'number' });
  raw.tables[0].fields[2].buttonSettings.action = { type: 'sequence', steps: [
    { type: 'addRecord', tableId: 'archive', updates: [{ fieldId: 'count', value: 27 }] },
    findAction('archive', { type: 'step', sourceStep: 2 }),
    { type: 'updateRecord', updates: [{ fieldId: 'count', sourceFieldId: 'count', sourceStep: 3 }] },
  ] };
  let draft = normalizeSmartDocument(raw);
  const observations = [];
  const steps = smartButtonOperationSteps(draft.tables[0], 'first', 'button', coerceSmartValue,
    findPlanOptions(() => draft, result => observations.push(result)));
  draft = applySmartDocumentOperations(draft, [steps.next().value]);
  const { id: recordId, values } = draft.tables[1].records[0];
  assert.deepEqual(steps.next({ recordId, values }).value, { type: 'record:update', tableId: 'table', recordId: 'first', values: { count: 27 } });
  assert.deepEqual(observations, [{ tableId: 'archive', count: 1, stopped: false }]);
  assert.equal(steps.next().done, true);
});

test('Find feeds a later Find and all of the returned records to one scoped Modify', () => {
  const raw = crossTableFixture();
  raw.tables[1].records.push({ id: 'first', values: { status: '归档' } }, { id: 'second', values: { status: '归档' } },
    { id: 'excluded', values: { status: '待接收' } });
  raw.tables[0].fields[2].buttonSettings.action = { type: 'sequence', steps: [
    findAction('archive', { type: 'matching', conditions: [{ fieldId: 'status', operator: 'eq', value: '归档' }] }),
    findAction('archive', { type: 'step', sourceStep: 2 }, ['status']),
    { type: 'updateRecord', tableId: 'archive', scope: { type: 'step', sourceStep: 3 }, updates: [{ fieldId: 'count', value: 8 }] },
  ] };
  const draft = normalizeSmartDocument(raw);
  const observations = [];
  const steps = smartButtonOperationSteps(draft.tables[0], 'first', 'button', coerceSmartValue,
    findPlanOptions(() => draft, result => observations.push(result.count)));
  assert.deepEqual(steps.next().value, { type: 'record:updateMany', tableId: 'archive', recordIds: ['first', 'second'], values: { count: 8 } });
  assert.equal(steps.next().done, true);
  assert.deepEqual(observations, [2, 2]);
});

test('Find with trigger scope identifies the clicked row and Modify yields one native record update', () => {
  const raw = fixture();
  raw.tables[0].fields[2].buttonSettings.action = { type: 'sequence', steps: [
    findAction('table', { type: 'trigger' }, ['title', 'status']),
    { type: 'updateRecord', tableId: 'table', scope: { type: 'step', sourceStep: 2 }, updates: [{ fieldId: 'title', value: '新标题' }] },
  ] };
  const draft = normalizeSmartDocument(raw);
  const steps = smartButtonOperationSteps(draft.tables[0], 'second', 'button', coerceSmartValue, findPlanOptions(() => draft));
  assert.deepEqual(steps.next().value, { type: 'record:update', tableId: 'table', recordId: 'second', values: { title: '新标题' } });
});

test('ordinary buttons find the clicked and modified snapshots, and copy the first current text from all rows', () => {
  const raw = fixture(), table = raw.tables[0];
  table.fields.push(
    { id:'clicked', title:'点击时的标题', type:'text' },
    { id:'modified', title:'上一步的标题', type:'text' },
    { id:'firstCurrent', title:'第一条当前标题', type:'text' },
  );
  table.fields[2].buttonSettings.action = { type:'sequence', steps:[
    { type:'updateRecord', fieldId:'title', value:'第一次修改' },
    { type:'updateRecord', fieldId:'title', value:'第二次修改' },
    findAction('table', { type:'trigger' }, ['title']),
    findAction('table', { type:'step', sourceStep:2 }, ['title']),
    findAction('table', { type:'all' }, ['title']),
    { type:'updateRecord', updates:[
      { fieldId:'clicked', sourceFieldId:'title', sourceStep:4 },
      { fieldId:'modified', sourceFieldId:'title', sourceStep:5 },
      { fieldId:'firstCurrent', sourceFieldId:'title', sourceStep:6 },
    ] },
  ] };
  const counts = [];
  const session = createSmartEditorSession({ document:raw });
  assert.equal(session.runButton('table','first','button',{ onFind: result => counts.push(result.count) }), true);
  const [first, second] = session.getDocument().tables[0].records;
  assert.deepEqual(counts, [1, 1, 2]);
  const { title, clicked, modified, firstCurrent } = first.values;
  assert.deepEqual({ title, clicked, modified, firstCurrent },
    { title:'第二次修改', clicked:'工单甲', modified:'第一次修改', firstCurrent:'第二次修改' });
  assert.equal(second.values.title, '工单乙');
  assert.equal(session.undo(), true);
  assert.equal(session.getDocument().tables[0].records[0].values.title, '工单甲');
});

test('a button can assemble text in order from literals and multiple Find results', () => {
  const raw = fixture(), table = raw.tables[0];
  table.fields.push({ id:'result', title:'组合结果', type:'longText' });
  const textParts = [
    { value:'原值：' }, { sourceFieldId:'title' }, { value:' / ' },
    { sourceFieldId:'title', sourceStep:3 }, { value:'\n当前：' }, { sourceFieldId:'title', sourceStep:4 },
  ];
  table.fields[2].buttonSettings.action = { type:'sequence', steps:[
    { type:'updateRecord', fieldId:'title', value:'本次修改' },
    findAction('table', { type:'trigger' }, ['title']),
    findAction('table', { type:'all' }, ['title']),
    { type:'updateRecord', updates:[{ fieldId:'result', textParts }] },
  ] };
  const normalized = normalizeSmartDocument(JSON.parse(JSON.stringify(raw)));
  assert.deepEqual(normalized.tables[0].fields[2].buttonSettings.action.steps.at(-1).updates[0].textParts, textParts);
  const session = createSmartEditorSession({ document:normalized });
  assert.equal(session.runButton('table','first','button'), true);
  assert.equal(session.getDocument().tables[0].records[0].values.result, '原值：工单甲 / 工单甲\n当前：本次修改');
  assert.equal(session.undo(), true);
  assert.equal(session.getDocument().tables[0].records[0].values.result, null);

  const bad = structuredClone(raw);
  bad.tables[0].fields[2].buttonSettings.action.steps.at(-1).updates[0].textParts[3].sourceStep = 5;
  assert.throws(() => normalizeSmartDocument(bad), /来源步骤/);
});

test('a button composes one text per added row from the corresponding variable values', () => {
  const raw = crossTableFixture(), [trigger] = raw.tables;
  trigger.records.push({ id:'third', values:{ title:'工单丙' } });
  const addition = { type:'addRecord', tableId:'archive', updates:[{ fieldId:'memo', textParts:[
    { value:'归档 ' }, { sourceFieldId:'title', sourceStep:3 }, { value:' / ' }, { sourceFieldId:'title' },
  ] }] };
  trigger.fields[2].buttonSettings.action = { type:'sequence', steps:[
    { type:'updateRecord', fieldId:'title', value:'当前工单' },
    findAction('table', { type:'all' }, ['title']),
    addition,
    { type:'updateRecord', tableId:'archive', scope:{ type:'step', sourceStep:4 },
      updates:[{ fieldId:'status', value:'归档' }] },
  ] };
  const session = createSmartEditorSession({ document:raw });
  assert.equal(session.runButton('table','first','button'), true);
  const saved = session.getDocument().tables[1];
  assert.deepEqual(saved.records.map(({ values }) => values.memo), [
    '归档 当前工单 / 工单甲', '归档 工单乙 / ', '归档 工单丙 / ',
  ]);
  assert.deepEqual(saved.records.map(({ values }) => values.status), ['归档','归档','归档']);
  assert.equal(session.undo(), true);
  assert.equal(session.getDocument().tables[1].records.length, 0);

  addition.count = 2;
  assert.throws(() => normalizeSmartDocument(raw), /固定数量.*前序步骤/);
});

test('a Find assignment copies the selected value as it was when the Find ran', () => {
  const raw = fixture();
  raw.tables[0].fields[2].buttonSettings.action = { type: 'sequence', steps: [
    findAction('table', { type: 'trigger' }, ['title']),
    { type: 'updateRecord', fieldId: 'title', value: '中途修改的标题' },
    { type: 'updateRecord', updates: [{ fieldId: 'title', sourceFieldId: 'title', sourceStep: 2 }] },
  ] };
  let draft = normalizeSmartDocument(raw);
  const steps = smartButtonOperationSteps(draft.tables[0], 'first', 'button', coerceSmartValue, findPlanOptions(() => draft));
  draft = applySmartDocumentOperations(draft, [steps.next().value]);
  assert.equal(draft.tables[0].records[0].values.title, '中途修改的标题');
  assert.equal(steps.next().value.values.title, '工单甲');
});

test('empty Find skips record modification and supplies null to an optional scalar, or stops before both steps', () => {
  const raw = crossTableFixture();
  raw.tables[0].fields.push({ id: 'count', title: '数量', type: 'number' });
  const settings = raw.tables[0].fields[2].buttonSettings;
  settings.action = { type: 'sequence', steps: [
    findAction('archive', { type: 'all' }),
    { type: 'updateRecord', tableId: 'archive', scope: { type: 'step', sourceStep: 2 }, updates: [{ fieldId: 'count', value: 10 }] },
    { type: 'updateRecord', updates: [{ fieldId: 'count', sourceFieldId: 'count', sourceStep: 2 }] },
  ] };
  for (const onEmpty of ['continue', 'stop']) {
    settings.action.steps[0].onEmpty = onEmpty;
    const draft = normalizeSmartDocument(raw);
    const observations = [];
    const steps = smartButtonOperationSteps(draft.tables[0], 'first', 'button', coerceSmartValue,
      findPlanOptions(() => draft, result => observations.push(result)));
    const result = steps.next();
    assert.equal(result.done, onEmpty === 'stop');
    if (!result.done) assert.deepEqual(result.value, { type: 'record:update', tableId: 'table', recordId: 'first', values: { count: null } });
    assert.deepEqual(observations, [{ tableId: 'archive', count: 0, stopped: onEmpty === 'stop' }]);
  }
  raw.tables[0].fields.at(-1).required = true;
  settings.action.steps[0].onEmpty = 'continue';
  const draft = normalizeSmartDocument(raw);
  assert.throws(() => smartButtonOperationSteps(draft.tables[0], 'first', 'button', coerceSmartValue, findPlanOptions(() => draft)).next(), /必填/);
});

test('multiple Find records are ambiguous when copied to one scalar field', () => {
  const raw = crossTableFixture();
  raw.tables[1].records.push({ id: 'one', values: { count: 1 } }, { id: 'two', values: { count: 2 } });
  raw.tables[0].fields.push({ id: 'count', title: '数量', type: 'number' });
  raw.tables[0].fields[2].buttonSettings.action = { type: 'sequence', steps: [
    findAction('archive', { type: 'all' }),
    { type: 'updateRecord', updates: [{ fieldId: 'count', sourceFieldId: 'count', sourceStep: 2 }] },
  ] };
  const draft = normalizeSmartDocument(raw);
  assert.throws(() => smartButtonOperationSteps(draft.tables[0], 'first', 'button', coerceSmartValue, findPlanOptions(() => draft)).next(), /查找到.*2.*条|多条.*复制/);
});

test('Find protects selected field and scope dependencies through field and table edits', () => {
  const raw = crossTableFixture();
  const settings = raw.tables[0].fields[2].buttonSettings;
  settings.action = findAction('archive', { type: 'matching', conditions: [{ fieldId: 'status', operator: 'eq', value: '归档' }] }, ['count', 'memo']);
  const draft = normalizeSmartDocument(raw);
  assert.deepEqual(draft.tables[0].fields[2].buttonSettings.action.fieldIds, ['count', 'memo']);
  assert.throws(() => applySmartDocumentOperations(draft, [{ type: 'field:remove', tableId: 'archive', fieldId: 'count' }]), /查找.*字段.*不存在/);
  const renamed = applySmartDocumentOperations(draft, [{ type: 'field:update', tableId: 'archive', fieldId: 'status',
    patch: { options: ['待接收', '完成归档'] }, choiceChanges: [{ from: '归档', to: '完成归档' }] }]);
  assert.equal(renamed.tables[0].fields[2].buttonSettings.action.scope.conditions[0].value, '完成归档');
  settings.action = findAction('table', { type: 'trigger' }, ['title']);
  const copied = applySmartDocumentOperations(raw, [{ type: 'table:duplicate', tableId: 'table' }]);
  assert.equal(copied.tables.at(-1).fields[2].buttonSettings.action.tableId, copied.activeTableId);
  for (const action of [
    findAction('archive', { type: 'trigger' }),
    findAction('archive', { type: 'all' }, []),
    findAction('archive', { type: 'all' }, ['count', 'count']),
    findAction('archive', { type: 'all' }, ['count'], 'unsupported'),
    findAction('archive', { type: 'step', sourceStep: 2 }),
  ]) {
    settings.action = action;
    assert.throws(() => normalizeSmartDocument(raw), /查找|来源步骤/);
  }
});

test('Find sources enforce same-table scope and scalar assignments use only the selected fields', () => {
  const raw = crossTableFixture();
  const settings = raw.tables[0].fields[2].buttonSettings;
  const find = findAction('archive', { type: 'all' });
  for (const [source, consumer, error] of [
    [find, findAction('table', { type: 'step', sourceStep: 2 }, ['title']), /来源步骤/],
    [find, { type: 'updateRecord', updates: [{ fieldId: 'title', sourceFieldId: 'memo', sourceStep: 2 }] }, /来源字段/],
    [{ type: 'updateRecord', tableId: 'archive', scope: { type: 'all' }, updates: [{ fieldId: 'count', value: 1 }] },
      findAction('archive', { type: 'step', sourceStep: 2 }), /来源步骤/],
  ]) {
    settings.action = { type: 'sequence', steps: [source, consumer] };
    assert.throws(() => normalizeSmartDocument(raw), error);
  }
  settings.action = { type: 'sequence', steps: [
    find,
    { type: 'updateRecord', tableId: 'archive', scope: { type: 'step', sourceStep: 2 }, updates: [{ fieldId: 'count', value: 1 }] },
    findAction('archive', { type: 'step', sourceStep: 3 }),
  ] };
  assert.throws(() => normalizeSmartDocument(raw), /来源步骤/);
});

test('published button settings schema exposes Find with selected fields, empty handling and earlier scopes', () => {
  const button = getAutomationSchema().$defs.ResourcePatch.properties.smartTable.properties.tables.items.properties.fields.items.properties.buttonSettings;
  const leaves = button.properties.action.anyOf;
  const sequence = leaves.find(action => action.properties?.type.const === 'sequence').properties.steps;
  const find = group => group.find(action => action.properties?.type.const === 'findRecords');
  const scopeKinds = action => action.properties.scope.anyOf.map(scope => scope.properties.type.const).sort();
  const standalone = find(leaves);
  assert.deepEqual([...standalone.required].sort(), ['fieldIds', 'onEmpty', 'scope', 'tableId', 'type']);
  assert.equal(standalone.properties.fieldIds.uniqueItems, true);
  assert.equal(standalone.properties.fieldIds.minItems, 1);
  assert.deepEqual(standalone.properties.onEmpty.enum, ['continue', 'stop']);
  assert.deepEqual(scopeKinds(standalone), ['all', 'matching', 'trigger']);
  assert.deepEqual(scopeKinds(find(sequence.items.anyOf)), ['all', 'matching', 'step', 'trigger']);
});

test('matching scope uses the click-time projected trigger field when selecting target rows', () => {
  const raw = crossTableFixture();
  raw.tables[0].fields.push({ id: 'threshold', title: '门槛', type: 'formula', formula: '8' });
  raw.tables[1].records.push({ id: 'high', values: { count: 8 } }, { id: 'low', values: { count: 4 } });
  const condition = { fieldId: 'count', operator: 'gte', sourceFieldId: 'threshold' };
  raw.tables[0].fields[2].buttonSettings.action = {
    type: 'updateRecord', tableId: 'archive', scope: { type: 'matching', conditions: [condition] }, updates: [{ fieldId: 'status', value: '归档' }],
  };
  const draft = normalizeSmartDocument(raw);
  assert.deepEqual(draft.tables[0].fields[2].buttonSettings.action.scope.conditions, [condition]);
  const planner = smartButtonOperationSteps(draft.tables[0], 'first', 'button', coerceSmartValue, {
    ...findPlanOptions(() => draft),
    readConditionValue: field => field.id === 'threshold' ? 8 : null,
  });
  assert.deepEqual(planner.next().value, { type: 'record:updateMany', tableId: 'archive', recordIds: ['high'], values: { status: '归档' } });
});

test('a scope operand from an earlier write uses the projected output without changing assignment reads', () => {
  const raw = crossTableFixture();
  raw.tables[0].fields.push({ id: 'score', title: '评分', type: 'number' });
  raw.tables[0].records[0].values.score = 9;
  raw.tables[0].fields[2].buttonSettings.action = { type: 'sequence', steps: [
    { type: 'addRecord', tableId: 'archive', updates: [] },
    { type: 'updateRecord', tableId: 'table', scope: { type: 'matching', conditions: [
      { fieldId: 'score', operator: 'eq', sourceFieldId: 'count', sourceStep: 2 },
    ] }, updates: [{ fieldId: 'score', sourceFieldId: 'count', sourceStep: 2 }] },
  ] };
  const draft = normalizeSmartDocument(raw);
  const planner = smartButtonOperationSteps(draft.tables[0], 'first', 'button', coerceSmartValue, findPlanOptions(() => draft));
  assert.equal(planner.next().value.type, 'record:add');
  const reads = [];
  const readValue = fieldId => { reads.push(fieldId); return 9; };
  assert.deepEqual(planner.next({ recordId: 'added', values: { count: 3 }, readValue }).value,
    { type: 'record:updateMany', tableId: 'table', recordIds: ['first'], values: { score: 3 } });
  assert.deepEqual(reads, ['count']);
});

test('missing or invalid dynamic operands match no rows for negative operators', () => {
  const raw = crossTableFixture();
  raw.tables[0].fields.push({ id: 'formula', title: '计算值', type: 'formula', formula: '1/0' });
  raw.tables[1].records.push({ id: 'existing', values: { count: 8 } });
  const settings = raw.tables[0].fields[2].buttonSettings;
  for (const operator of ['ne', 'notIn']) {
    settings.action = findAction('archive', { type: 'matching', conditions: [{ fieldId: 'count', operator, sourceFieldId: 'formula' }] });
    const draft = normalizeSmartDocument(raw);
    for (const operand of [undefined, null, '', ' ', [], Number.NaN, new Error('计算异常'), '不同类型']) {
      const observations = [];
      const planner = smartButtonOperationSteps(draft.tables[0], 'first', 'button', coerceSmartValue, {
        ...findPlanOptions(() => draft, result => observations.push(result.count)),
        readConditionValue: () => operand,
      });
      assert.equal(planner.next().done, true);
      assert.deepEqual(observations, [0]);
    }
  }
});

test('membership scope comparisons flatten selected fields from prior Find and scalar comparisons reject multirow results', () => {
  const raw = crossTableFixture();
  raw.tables[0].fields.push({ id: 'tags', title: '标记', type: 'multiSelect', options: ['待接收', '归档'] });
  raw.tables[0].records[0].values.tags = ['待接收', '归档'];
  raw.tables[0].records[1].values.tags = ['归档'];
  raw.tables[1].records.push({ id: 'pending', values: { status: '待接收', count: 4 } }, { id: 'archived', values: { status: '归档', count: 8 } });
  const settings = raw.tables[0].fields[2].buttonSettings;
  settings.action = { type: 'sequence', steps: [
    findAction('table', { type: 'all' }, ['tags', 'title']),
    findAction('archive', { type: 'matching', conditions: [{ fieldId: 'status', operator: 'in', sourceFieldId: 'tags', sourceStep: 2 }] }),
  ] };
  let draft = normalizeSmartDocument(raw);
  const observed = [];
  let options = findPlanOptions(() => draft, result => observed.push(result.count));
  const selectRecordIds = options.selectRecordIds;
  const used = [];
  options.selectRecordIds = (tableId, conditions) => { used.push(conditions); return selectRecordIds(tableId, conditions); };
  assert.equal(smartButtonOperationSteps(draft.tables[0], 'first', 'button', coerceSmartValue, options).next().done, true);
  assert.deepEqual(used[1], [{ fieldId: 'status', operator: 'in', value: ['待接收', '归档'] }]);
  assert.deepEqual(observed, [2, 2]);
  settings.action.steps[1].scope.conditions = [{ fieldId: 'memo', operator: 'eq', sourceFieldId: 'title', sourceStep: 2 }];
  draft = normalizeSmartDocument(raw);
  options = findPlanOptions(() => draft);
  assert.throws(() => smartButtonOperationSteps(draft.tables[0], 'first', 'button', coerceSmartValue, options).next(), /第.*2.*步.*多条|第.*2.*步.*2.*条/);
});

test('dynamic scope rules protect stable field dependencies and skip fixed-choice rename migration', () => {
  const raw = crossTableFixture();
  const settings = raw.tables[0].fields[2].buttonSettings;
  const valid = { fieldId: 'status', operator: 'eq', sourceFieldId: 'status' };
  settings.action = findAction('archive', { type: 'matching', conditions: [valid] });
  const draft = normalizeSmartDocument(raw);
  const renamed = applySmartDocumentOperations(draft, [{ type: 'field:update', tableId: 'archive', fieldId: 'status',
    patch: { options: ['待接收', '完成归档'] }, choiceChanges: [{ from: '归档', to: '完成归档' }] }]);
  assert.deepEqual(renamed.tables[0].fields[2].buttonSettings.action.scope.conditions, [valid]);
  assert.throws(() => applySmartDocumentOperations(draft, [{ type: 'field:remove', tableId: 'table', fieldId: 'status' }]), /来源字段/);
  assert.throws(() => applySmartDocumentOperations(draft, [{ type: 'field:update', tableId: 'table', fieldId: 'status',
    patch: { type: 'number' } }]), /条件|数值/);
  for (const rule of [{ ...valid, value: '归档' }, { ...valid, operator: 'notEmpty' }, { ...valid, sourceStep: 2 },
    { ...valid, sourceFieldId: 'title' }, { ...valid, sourceFieldId: 'missing' }]) {
    settings.action.scope.conditions = [rule];
    assert.throws(() => normalizeSmartDocument(raw), /条件|来源步骤|来源字段/);
  }
  settings.conditions = [valid];
  settings.action.scope.conditions = [{ fieldId: 'status', operator: 'eq', value: '归档' }];
  assert.throws(() => normalizeSmartDocument(raw), /不支持的字段/);
});

test('a dynamic author comparison retains verified account identity', () => {
  const raw = crossTableFixture();
  raw.tables[0].fields.push({ id: 'author', title: '创建人', type: 'createdBy' });
  raw.tables[0].records[0].createdBy = { id: 'operator', name: '小冯' };
  raw.tables[1].fields.push({ id: 'reviewer', title: '编辑人', type: 'updatedBy' });
  raw.tables[1].records.push(
    { id: 'match', values: { count: 3 }, updatedBy: { id: 'operator', name: '冯宁' } },
    { id: 'different_account', values: { count: 8 }, updatedBy: { id: 'other', name: '小冯' } },
  );
  raw.tables[0].fields[2].buttonSettings.action = { type: 'updateRecord', tableId: 'archive',
    scope: { type: 'matching', conditions: [{ fieldId: 'reviewer', operator: 'eq', sourceFieldId: 'author' }] },
    updates: [{ fieldId: 'status', value: '归档' }] };
  const draft = normalizeSmartDocument(raw);
  const [source, target] = draft.tables;
  const options = {
    tables: draft.tables,
    readConditionValue: field => projectSmartRecords(draft, source)[0].values[field.id],
    selectRecordIds(tableId, conditions) {
      assert.equal(tableId, 'archive');
      const fields = new Map(target.fields.map(field => [field.id, field]));
      return projectSmartRecords(draft, target).filter(row => conditions.every(condition => matchesSmartCondition(
        row.values[condition.fieldId], condition, fields.get(condition.fieldId)))).map(row => row.id);
    },
  };
  const planner = smartButtonOperationSteps(source, 'first', 'button', coerceSmartValue, options);
  assert.deepEqual(planner.next().value.recordIds, ['match']);
});

test('Add extends by the longest earlier Find, preserving order, defaults and its full downstream output', () => {
  const raw = crossTableFixture();
  const [trigger, archive] = raw.tables;
  archive.fields.push(
    { id: 'triggerMemo', title: '触发备注', type: 'text', defaultValue: '默认备注' },
    { id: 'clock', title: '时刻', type: 'time' },
    { id: 'owner', title: '经办人', type: 'contact', multipleContacts:true },
  );
  archive.records.push(...[5, 9, 2].map((count, index) => ({ id: `old_${index}`, values: { count } })));
  trigger.fields[2].buttonSettings.action = { type: 'sequence', steps: [
    findAction('archive', { type: 'all' }),
    findAction('table', { type: 'all' }, ['title']),
    { type: 'addRecord', tableId: 'archive', updates: [
      { fieldId: 'memo', sourceFieldId: 'title', sourceStep: 3 },
      { fieldId: 'count', sourceFieldId: 'count', sourceStep: 2 },
      { fieldId: 'triggerMemo', sourceFieldId: 'title' },
      { fieldId: 'status', value: '归档' },
      { fieldId: 'clock', currentTime: true },
      { fieldId: 'owner', triggerActor: true },
    ] },
    { type: 'updateRecord', tableId: 'archive', scope: { type: 'step', sourceStep: 4 },
      updates: [{ fieldId: 'status', value: '待接收' }] },
  ] };
  let draft = normalizeSmartDocument(raw);
  const actor = { id:`wps:${'d'.repeat(64)}`, name:'批量归档人' };
  const options = { ...findPlanOptions(() => draft), now: '2026-11-22T16:00:03.000Z', actorContact:actor };
  const planner = smartButtonOperationSteps(draft.tables[0], 'first', 'button', coerceSmartValue, options);
  const addition = planner.next().value;
  assert.deepEqual(addition, { type: 'record:addMany', tableId: 'archive', records: [
    { values: { memo: '工单甲', count: 5, triggerMemo: '工单甲', status: '归档', clock: '00:00:03', owner:[actor] } },
    { values: { memo: '工单乙', count: 9, status: '归档', clock: '00:00:03', owner:[actor] } },
    { values: { count: 2, status: '归档', clock: '00:00:03', owner:[actor] } },
  ] });
  draft = applySmartDocumentOperations(draft, [addition], { now: options.now });
  const added = draft.tables[1].records.slice(-3);
  assert.deepEqual(added.map(row => row.values.triggerMemo), ['工单甲', '默认备注', '默认备注']);
  assert.deepEqual(added.map(row => row.values.memo), ['工单甲', '工单乙', null]);
  const result = { records: added.map(({ id: recordId, values }) => ({ recordId, values })) };
  const ids = added.map(row => row.id);
  assert.deepEqual(planner.next(result).value, { type: 'record:updateMany', tableId: 'archive', recordIds: ids, values: { status: '待接收' } });
});

test('Add with only empty record inputs yields no rows and can be used as an empty downstream scope', () => {
  const raw = crossTableFixture();
  raw.tables[0].fields[2].buttonSettings.action = { type: 'sequence', steps: [
    findAction('archive', { type: 'all' }),
    { type: 'addRecord', tableId: 'archive', updates: [
      { fieldId: 'count', sourceFieldId: 'count', sourceStep: 2 }, { fieldId: 'status', value: '归档' },
    ] },
    findAction('archive', { type: 'step', sourceStep: 3 }),
    { type: 'updateRecord', fieldId: 'status', value: '完成' },
  ] };
  const draft = normalizeSmartDocument(raw);
  const observations = [];
  const options = findPlanOptions(() => draft, result => observations.push(result.count));
  const planner = smartButtonOperationSteps(draft.tables[0], 'first', 'button', coerceSmartValue, options);
  assert.deepEqual(planner.next().value, { type: 'record:update', tableId: 'table', recordId: 'first', values: { status: '完成' } });
  assert.deepEqual(observations, [0, 0]);
  assert.equal(planner.next().done, true);
});

test('a previous Add may repeat all rows from a multi-row Add, including defaults from the first insert', () => {
  const raw = crossTableFixture();
  raw.tables[1].records.push({ id: 'one', values: { count: 31 } }, { id: 'two', values: { count: 41 } });
  raw.tables[0].fields.push({ id: 'receivedStatus', title: '归档状态', type: 'select', options: ['待接收', '归档'] });
  raw.tables[0].fields[2].buttonSettings.action = { type: 'sequence', steps: [
    findAction('archive', { type: 'all' }),
    { type: 'addRecord', tableId: 'archive', updates: [{ fieldId: 'count', sourceFieldId: 'count', sourceStep: 2 }] },
    { type: 'addRecord', tableId: 'table', updates: [
      { fieldId: 'receivedStatus', sourceFieldId: 'status', sourceStep: 3 },
    ] },
  ] };
  let draft = normalizeSmartDocument(raw);
  const planner = smartButtonOperationSteps(draft.tables[0], 'first', 'button', coerceSmartValue, findPlanOptions(() => draft));
  draft = applySmartDocumentOperations(draft, [planner.next().value]);
  const records = draft.tables[1].records.slice(-2).map(({ id: recordId, values }) => ({ recordId, values }));
  assert.deepEqual(planner.next({ records }).value, { type: 'record:addMany', tableId: 'table', records: [
    { values: { receivedStatus: '待接收' } }, { values: { receivedStatus: '待接收' } },
  ] });
});

test('a list-capable Add with one result keeps the native single-row operation and legacy output envelope', () => {
  const raw = crossTableFixture();
  raw.tables[1].records.push({ id: 'only', values: { count: 8 } });
  raw.tables[0].fields[2].buttonSettings.action = { type: 'sequence', steps: [
    findAction('archive', { type: 'all' }),
    { type: 'addRecord', tableId: 'archive', updates: [{ fieldId: 'count', sourceFieldId: 'count', sourceStep: 2 }] },
    { type: 'updateRecord', tableId: 'archive', scope: { type: 'step', sourceStep: 3 }, updates: [{ fieldId: 'status', value: '归档' }] },
  ] };
  let draft = normalizeSmartDocument(raw);
  const planner = smartButtonOperationSteps(draft.tables[0], 'first', 'button', coerceSmartValue, findPlanOptions(() => draft));
  const create = planner.next().value;
  assert.deepEqual(create, { type: 'record:add', tableId: 'archive', record: { values: { count: 8 } } });
  draft = applySmartDocumentOperations(draft, [create]);
  const { id: recordId, values } = draft.tables[1].records.at(-1);
  assert.deepEqual(planner.next({ recordId, values }).value, { type: 'record:update', tableId: 'archive', recordId, values: { status: '归档' } });
});

test('addMany uses the regular create defaults and metadata and rolls back a later uniqueness failure', () => {
  const raw = crossTableFixture();
  const draft = normalizeSmartDocument(raw);
  const context = { actor: '合作人', now: '2026-11-23T02:01:00.000Z' };
  const type = 'record:addMany', tableId = 'archive';
  const saved = applySmartDocumentOperations(draft, [{ type, tableId, records: [
    { values: { memo: '甲' } }, { values: { memo: '乙', count: 8 } },
  ] }], context);
  const rows = saved.tables[1].records;
  assert.equal(new Set(rows.map(row => row.id)).size, 2);
  assert.deepEqual(rows.map(row => row.values.count), [3, 8]);
  assert.deepEqual(rows.map(row => row.createdAt), [context.now, context.now]);
  assert.deepEqual(rows.map(row => row.createdBy), [context.actor, context.actor]);
  assert.deepEqual(rows[0].fieldUpdates[0].fieldIds, ['memo', 'status', 'count']);
  assert.throws(() => applySmartDocumentOperations(draft, [{ type, tableId, records: [
    { values: { memo: '重复' } }, { values: { memo: '重复' } },
  ] }], context), /重复/);
  assert.throws(() => applySmartDocumentOperations(draft, [{ type, tableId, records: [] }]), /数量/);
  assert.deepEqual(draft.tables[1].records, []);
});

test('button adds a fixed count at the beginning and gives only the new records to later steps', async () => {
  const source = fixture(), saves = [];
  const action = { type: 'addRecord', tableId: 'table', count: 10, position: 'first', updates: [{ fieldId: 'title', sourceFieldId: 'title' }] };
  source.tables[0].fields[2].buttonSettings.action = action;
  const session = createSmartEditorSession({ document: source, onSave: value => { saves.push(value); } });
  assert.equal(session.runButton('table', 'first', 'button'), true);
  let records = session.getDocument().tables[0].records;
  assert.equal(records.length, 12);
  assert.deepEqual(records.slice(0, 10).map(row => row.values.title), Array(10).fill('工单甲'));
  assert.deepEqual(records.slice(10).map(row => row.id), ['first', 'second']);
  assert.equal(await session.save(), true);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(saves[0]))).tables[0].fields[2].buttonSettings.action, action);
  assert.equal(session.undo(), true);
  assert.deepEqual(session.getDocument().tables[0].records.map(row => row.id), ['first', 'second']);

  source.tables[0].fields[2].buttonSettings.action = { type: 'sequence', steps: [action,
    { type: 'updateRecord', tableId: 'table', scope: { type: 'step', sourceStep: 2 }, updates: [{ fieldId: 'status', value: '完成' }] },
  ] };
  const staged = createSmartEditorSession({ document: source });
  assert.equal(staged.runButton('table', 'first', 'button'), true);
  records = staged.getDocument().tables[0].records;
  assert.deepEqual(records.slice(0, 10).map(row => row.values.status), Array(10).fill('完成'));
  assert.deepEqual(records.slice(10).map(row => [row.id, row.values.status]), [['first', '待处理'], ['second', '待处理']]);
});

test('fixed button additions validate bounds, distinct position, and conflicts before the batch commits', () => {
  const source = fixture(), button = source.tables[0].fields[2];
  const action = { type: 'addRecord', tableId: 'table', count: 2, position: 'first', updates: [{ fieldId: 'title', value: '重复' }] };
  source.tables[0].fields[0].unique = true;
  button.buttonSettings.action = action;
  const session = createSmartEditorSession({ document: source });
  assert.throws(() => session.runButton('table', 'first', 'button'), /重复/u);
  assert.equal(session.isDirty(), false);
  assert.deepEqual(session.getDocument().tables[0].records.map(row => row.id), ['first', 'second']);
  for (const count of [0, 1.5, 5001, '10']) {
    button.buttonSettings.action = { ...action, count };
    assert.throws(() => normalizeSmartDocument(source), /新增数量/u);
  }
  button.buttonSettings.action = { ...action, position: 'middle' };
  assert.throws(() => normalizeSmartDocument(source), /新增位置/u);
  button.buttonSettings.action = { type: 'sequence', steps: [
    { type: 'findRecords', tableId: 'table', scope: { type: 'all' }, fieldIds: ['title'], onEmpty: 'continue' },
    { ...action, updates: [{ fieldId: 'title', sourceFieldId: 'title', sourceStep: 2 }] },
  ] };
  assert.throws(() => normalizeSmartDocument(source), /固定数量.*前序/u);
});

test('prior-step references require an earlier displayed action number and a compatible field of that step table', () => {
  const valid = previousFieldsFixture();
  const doc = normalizeSmartDocument(valid);
  const normalized = doc.tables[0].fields[2].buttonSettings.action;
  assert.deepEqual(JSON.parse(JSON.stringify(normalized)).steps[1].updates[0], { fieldId: 'total', sourceFieldId: 'count', sourceStep: 2 });
  for (const assignment of [
    { fieldId: 'total', sourceFieldId: 'count', sourceStep: 1 }, { fieldId: 'total', sourceFieldId: 'count', sourceStep: 3 },
    { fieldId: 'total', sourceFieldId: 'count', sourceStep: 4 }, { fieldId: 'total', sourceFieldId: 'count', sourceStep: 2.1 },
    { fieldId: 'total', sourceFieldId: 'count', sourceStep: '2' }, { fieldId: 'total', sourceFieldId: 'missing', sourceStep: 2 },
    { fieldId: 'total', sourceFieldId: 'memo', sourceStep: 2 }, { fieldId: 'total', value: 3, sourceStep: 2 },
  ]) {
    const raw = previousFieldsFixture();
    raw.tables[0].fields[2].buttonSettings.action.steps[1].updates = [assignment];
    assert.throws(() => normalizeSmartDocument(raw), /按钮.*来源|来源.*步骤/);
  }
  const invalidFirst = previousFieldsFixture();
  invalidFirst.tables[0].fields[2].buttonSettings.action.steps[0].updates = [{ fieldId: 'memo', sourceFieldId: 'memo', sourceStep: 2 }];
  assert.throws(() => normalizeSmartDocument(invalidFirst), /步骤/);
  const invalidSingle = previousFieldsFixture();
  const settings = invalidSingle.tables[0].fields[2].buttonSettings;
  settings.action = settings.action.steps[1];
  assert.throws(() => normalizeSmartDocument(invalidSingle), /步骤/);
  assert.throws(() => applySmartDocumentOperations(doc, [{ type: 'field:remove', tableId: 'archive', fieldId: 'count' }]), /按钮.*来源字段/);
  assert.throws(() => applySmartDocumentOperations(doc, [{ type: 'field:update', tableId: 'archive', fieldId: 'count', patch: { type: 'text', defaultValue: '三' } }]), /按钮.*来源字段.*不兼容/);
  const renamed = applySmartDocumentOperations(doc, [{ type: 'field:update', tableId: 'archive', fieldId: 'count', patch: { title: '目标计数' } }]);
  assert.equal(renamed.tables[0].fields[2].buttonSettings.action.steps[1].updates[0].sourceFieldId, 'count');
});

test('prior-step dependencies follow self-target remapping when duplicating a table and permit an earlier step 50', () => {
  const raw = previousFieldsFixture();
  const settings = raw.tables[0].fields[2].buttonSettings;
  settings.action = { type: 'sequence', steps: [
    ...new Array(49).fill({ type: 'addRecord', tableId: 'table', updates: [] }),
    { type: 'updateRecord', updates: [{ fieldId: 'title', sourceFieldId: 'title', sourceStep: 50 }] },
  ] };
  const duplicated = applySmartDocumentOperations(raw, [{ type: 'table:duplicate', tableId: 'table' }]);
  const copy = duplicated.tables.find(table => table.id === duplicated.activeTableId);
  const { steps } = copy.fields[2].buttonSettings.action;
  assert.equal(steps[48].tableId, copy.id);
  assert.equal(steps[49].updates[0].sourceStep, 50);
  settings.action.steps[49].updates[0].sourceStep = 51;
  assert.throws(() => normalizeSmartDocument(raw), /步骤/);
});

test('published button schema confines prior-step references to later sequence actions and bounds the displayed number', () => {
  const schema = getAutomationSchema().$defs.ResourcePatch.properties.smartTable.properties.tables.items.properties.fields.items.properties.buttonSettings;
  const actions = schema.properties.action.anyOf;
  const sequence = actions.find(action => action.properties?.type.const === 'sequence').properties.steps;
  const readReferences = leaf => leaf.properties?.updates?.items.anyOf.filter(assignment => assignment.properties?.sourceStep) ?? [];
  assert.equal(actions.flatMap(readReferences).length, 0);
  assert.equal(sequence.prefixItems[0].anyOf.flatMap(readReferences).length, 0);
  for (const leaf of sequence.items.anyOf.filter(action => action.properties.updates)) {
    const [reference] = readReferences(leaf);
    assert.deepEqual(reference.required, ['fieldId', 'sourceFieldId', 'sourceStep']);
    const { type, minimum, maximum } = reference.properties.sourceStep;
    assert.deepEqual([type, minimum, maximum], ['integer', 2, 50]);
  }
  const scopeVariants = leaves => leaves.find(leaf => leaf.properties?.scope).properties.scope.anyOf;
  assert.deepEqual(scopeVariants(actions).map(scope => scope.properties.type.const), ['all', 'matching']);
  assert.deepEqual(scopeVariants(sequence.prefixItems[0].anyOf).map(scope => scope.properties.type.const), ['all', 'matching']);
  const laterScopes = scopeVariants(sequence.items.anyOf);
  assert.deepEqual(laterScopes.map(scope => scope.properties.type.const), ['all', 'matching', 'step']);
  assert.equal(laterScopes[1].properties.conditions.minItems, 1);
  const [fixed, triggerField, earlierField] = laterScopes[1].properties.conditions.items.anyOf;
  assert.deepEqual(fixed, schema.properties.conditions.items.anyOf[0]);
  assert.deepEqual(triggerField.required, ['fieldId', 'operator', 'sourceFieldId']);
  assert.deepEqual(earlierField.required, ['fieldId', 'operator', 'sourceFieldId', 'sourceStep']);
  assert.equal(triggerField.properties.value, undefined);
  assert.equal(triggerField.properties.operator.enum.includes('empty'), false);
  const firstOperands = scopeVariants(sequence.prefixItems[0].anyOf)[1].properties.conditions.items.anyOf;
  assert.deepEqual(firstOperands, [fixed, triggerField]);
  assert.equal(laterScopes[2].properties.sourceStep.minimum, 2);
});

test('button conditions round-trip using existing typed filter operands and stable field IDs', () => {
  const raw = fixture();
  const [table] = raw.tables;
  table.fields.push({ id: 'author', title: '记录人', type: 'createdBy' });
  const settings = table.fields[2].buttonSettings;
  const conditions = [
    { fieldId: 'status', operator: 'in', value: ['待处理', '完成'] },
    { fieldId: 'title', operator: 'notEmpty' },
    { fieldId: 'author', operator: 'eq', value: { personId: 'operator' } },
  ];
  settings.conditions = conditions;
  const document = normalizeSmartDocument(raw);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(document))).tables[0].fields[2].buttonSettings.conditions, conditions);
  const renamed = applySmartDocumentOperations(document, [{ type: 'field:update', tableId: 'table', fieldId: 'author', patch: { title: '记录创建人' } }]);
  assert.deepEqual(renamed.tables[0].fields[2].buttonSettings.conditions, conditions);
  assert.throws(() => applySmartDocumentOperations(document, [{ type: 'field:remove', tableId: 'table', fieldId: 'author' }]), /按钮条件.*引用的字段不存在/);
  for (const invalid of [
    { fieldId: 'button', operator: 'empty' }, { fieldId: 'missing', operator: 'empty' },
    { fieldId: 'title', operator: 'unknown' }, { fieldId: 'title', operator: 'eq' },
    { fieldId: 'status', operator: 'eq', value: '未定义选项' }, { fieldId: 'title', operator: 'eq', value: { personId: 'operator' } },
  ]) {
    settings.conditions = [invalid];
    assert.throws(() => normalizeSmartDocument(raw), /按钮条件/);
  }
  settings.conditions = [];
  assert.equal(Object.hasOwn(normalizeSmartDocument(raw).tables[0].fields[2].buttonSettings, 'conditions'), false);
});

test('button text trigger selections preserve exact cell values and match blank records', () => {
  const { records, text } = SMART_DOCUMENT_LIMITS;
  const exact = ' 甲,乙，丙\nAbC ';
  const fullText = '字'.repeat(text);
  const selected = [exact, fullText, '', ...Array.from({ length: records - 3 }, (_, index) => `值${index}`)];
  for (const type of ['text', 'longText']) {
    const raw = fixture();
    const [table] = raw.tables;
    const { buttonSettings } = table.fields[2];
    table.fields.push({ id: 'note', title: '触发文本', type });
    table.records[0].values.note = exact;
    table.records[1].values.note = fullText;
    table.records.push({ id: 'blank', values: {} }, { id: 'trimmed', values: { note: exact.trim() } },
      { id: 'lowercase', values: { note: exact.toLowerCase() } }, { id: 'part', values: { note: '甲' } },
      { id: 'spaces', values: { note: ' ' } });

    const conditions = [{ fieldId: 'note', operator: 'in', value: selected }];
    const saved = applySmartDocumentOperations(raw, [{ type: 'field:update', tableId: 'table', fieldId: 'button',
      patch: { buttonSettings: { ...buttonSettings, conditions } } }]);
    const session = createSmartEditorSession({ document: JSON.parse(JSON.stringify(saved)) });
    assert.deepEqual(session.getDocument().tables[0].fields[2].buttonSettings.conditions, conditions);
    for (const id of ['first', 'second', 'blank']) assert.equal(session.runButton('table', id, 'button'), true);
    for (const id of ['trimmed', 'lowercase', 'part', 'spaces']) {
      assert.throws(() => session.runButton('table', id, 'button'), /未符合/);
    }

    for (const value of [[...selected, '超限'], [fullText + '字'], [null], [17], [{ personId: 'operator' }]]) {
      buttonSettings.conditions = [{ fieldId: 'note', operator: 'in', value }];
      assert.throws(() => normalizeSmartDocument(raw), /按钮条件/);
    }
  }
});

test('legacy scalar, null and empty-array operands still round-trip for button text triggers', () => {
  const raw = fixture();
  const { buttonSettings } = raw.tables[0].fields[2];
  for (const value of ['工单甲, 工单乙', null, []]) {
    buttonSettings.conditions = [{ fieldId: 'title', operator: 'in', value }];
    assert.deepEqual(normalizeSmartDocument(raw).tables[0].fields[2].buttonSettings.conditions, buttonSettings.conditions);
  }
});

test('button number trigger selections round-trip raw values at the record limit and distinguish zero from blank', () => {
  const raw = fixture();
  const [table] = raw.tables;
  const { buttonSettings } = table.fields[2];
  table.fields.push({ id: 'amount', title: '金额', type: 'number', numberFormat: { decimalPlaces: 2, useGrouping: true } });
  table.records = [
    { id: 'selected', values: { amount: 1.231 } },
    { id: 'same_display', values: { amount: 1.234 } },
    { id: 'zero', values: { amount: 0 } },
    { id: 'blank', values: {} },
    { id: 'negative', values: { amount: -10_000 } },
    { id: 'exponent', values: { amount: 1e-8 } },
    { id: 'unselected', values: { amount: 7 } },
  ];

  const values = ['1.231', '0', '', '-10000', '1e-8'];
  const selected = [...values, ...Array.from({ length: SMART_DOCUMENT_LIMITS.records - values.length }, (_, index) => String(index + 100))];
  const conditions = [{ fieldId: 'amount', operator: 'in', value: selected }];
  const saved = applySmartDocumentOperations(raw, [{ type: 'field:update', tableId: 'table', fieldId: 'button',
    patch: { buttonSettings: { ...buttonSettings, conditions } } }]);
  const session = createSmartEditorSession({ document: JSON.parse(JSON.stringify(saved)) });
  assert.deepEqual(session.getDocument().tables[0].fields[2].buttonSettings.conditions, conditions);
  for (const id of ['selected', 'zero', 'blank', 'negative', 'exponent']) {
    assert.equal(session.runButton('table', id, 'button'), true);
  }
  for (const id of ['same_display', 'unselected']) {
    assert.throws(() => session.runButton('table', id, 'button'), /未符合/);
  }
});

test('button number trigger selection bounds retain legacy operands and leave other conditions unchanged', () => {
  const raw = fixture();
  const [table] = raw.tables;
  const { buttonSettings } = table.fields[2];
  table.fields.push({ id: 'amount', title: '金额', type: 'number' });
  const setCondition = value => {
    buttonSettings.conditions = [{ fieldId: 'amount', operator: 'in', value }];
  };

  for (const value of ['1.25', 1.25, null, [], [' 1.25 ', '0x0', '']]) {
    setCondition(value);
    assert.deepEqual(normalizeSmartDocument(raw).tables[0].fields[2].buttonSettings.conditions, buttonSettings.conditions);
  }
  for (const value of [Array(SMART_DOCUMENT_LIMITS.records + 1).fill('1'), ['0'.repeat(SMART_DOCUMENT_LIMITS.title + 1)], [null], [17]]) {
    setCondition(value);
    assert.throws(() => normalizeSmartDocument(raw), /按钮条件/);
  }
  const condition = { fieldId: 'amount', operator: 'in', value: Array(SMART_DOCUMENT_LIMITS.options + 1).fill('1') };
  buttonSettings.conditions = [{ ...condition, operator: 'notIn' }];
  assert.throws(() => normalizeSmartDocument(raw), /按钮条件/);
  delete buttonSettings.conditions;
  table.views[0].options.filters = [condition];
  assert.throws(() => normalizeSmartDocument(raw), /filters/);
  delete table.views[0].options.filters;
  buttonSettings.action = findAction('table', { type: 'matching', conditions: [condition] }, ['title']);
  assert.throws(() => normalizeSmartDocument(raw), /scope\.conditions/);
});

test('expanded text operand limits are confined to native text and the button trigger membership operator', () => {
  const raw = fixture();
  const [table] = raw.tables;
  const { buttonSettings } = table.fields[2];
  const value = '字'.repeat(SMART_DOCUMENT_LIMITS.title + 1);
  table.fields.push({ id: 'generated', title: '公式', type: 'formula', formula: '"文"' });
  for (const condition of [
    { fieldId: 'title', operator: 'notIn', value: [value] },
    { fieldId: 'generated', operator: 'in', value: [value] },
  ]) {
    buttonSettings.conditions = [condition];
    assert.throws(() => normalizeSmartDocument(raw), /按钮条件/);
  }
  delete buttonSettings.conditions;

  const condition = { fieldId: 'title', operator: 'in', value: [value] };
  table.views[0].options.filters = [condition];
  assert.throws(() => normalizeSmartDocument(raw), /filters/);
  delete table.views[0].options.filters;
  buttonSettings.action = findAction('table', { type: 'matching', conditions: [condition] }, ['title']);
  assert.throws(() => normalizeSmartDocument(raw), /scope\.conditions/);
  buttonSettings.action = { type: 'branch', branches: [{ title: '指定值', conditions: [condition], steps: [] }] };
  assert.throws(() => normalizeSmartDocument(raw), /branches.*conditions/);
});

test('published button trigger schema exposes text bounds and numeric operands with field validation in the table context', () => {
  const schema = getAutomationSchema().$defs.ResourcePatch.properties.smartTable.properties.tables.items.properties.fields.items.properties.buttonSettings;
  const [, membership] = schema.properties.conditions.items.anyOf;
  assert.equal(membership.properties.operator.const, 'in');
  assert.ok(membership.required.includes('value'));
  const { type, maxItems, items, description } = membership.properties.value;
  assert.equal(type, 'array');
  assert.equal(maxItems, SMART_DOCUMENT_LIMITS.records);
  assert.deepEqual(items, { type: 'string', maxLength: SMART_DOCUMENT_LIMITS.text });
  assert.match(description, /字段类型.*校验/);
  assert.match(description, /数字原值.*字符串/);
  assert.match(description, new RegExp(`数字项最长 ${SMART_DOCUMENT_LIMITS.title} 字符`));
  assert.match(description, /空字符串/);
});

test('button numeric range preserves optional, equal and reversed bounds on save and reopen', () => {
  const raw = fixture();
  const [table] = raw.tables;
  const { buttonSettings } = table.fields[2];
  table.fields.push({ id: 'amount', title: '金额', type: 'number' });

  for (const value of [
    { min: -1.234, max: 1e-8 }, { min: 0, max: null }, { min: null, max: 0 },
    { min: null, max: null }, { min: 1.234, max: -1.234 }, { min: 0, max: 0 },
  ]) {
    const conditions = [{ fieldId: 'amount', operator: 'between', value }];
    const saved = applySmartDocumentOperations(raw, [{ type: 'field:update', tableId: 'table', fieldId: 'button',
      patch: { buttonSettings: { ...buttonSettings, conditions } } }]);
    assert.deepEqual(saved.tables[0].fields[2].buttonSettings.conditions, conditions);
    const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(saved)));
    assert.deepEqual(reopened.tables[0].fields[2].buttonSettings.conditions, conditions);
  }

  for (const value of [null, [0, 1], {}, { min: 0 }, { max: null },
    { min: '0', max: 1 }, { min: false, max: null }, { min: 0, max: [] }, { min: 0, max: null, extra: true }]) {
    buttonSettings.conditions = [{ fieldId: 'amount', operator: 'between', value }];
    assert.throws(() => normalizeSmartDocument(raw), /按钮条件.*value/);
  }
});

test('button numeric range is confined to native number trigger conditions', () => {
  const raw = fixture();
  const [table] = raw.tables;
  const { buttonSettings } = table.fields[2];
  table.fields.push({ id: 'amount', title: '金额', type: 'number' }, { id: 'rate', title: '比例', type: 'percent' },
    { id: 'calculated', title: '计算', type: 'formula', formula: '1' }, { id: 'date', title: '日期', type: 'date' },
    { id: 'owner', title: '负责人', type: 'contact' });
  const condition = { fieldId: 'amount', operator: 'between', value: { min: 0, max: 1 } };
  for (const fieldId of ['title', 'rate', 'calculated', 'date']) {
    buttonSettings.conditions = [{ ...condition, fieldId }];
    assert.throws(() => normalizeSmartDocument(raw), /按钮条件.*数字字段/);
  }
  buttonSettings.conditions = [condition];
  const saved = normalizeSmartDocument(raw);
  assert.throws(() => applySmartDocumentOperations(saved, [{ type: 'field:update', tableId: 'table', fieldId: 'amount',
    patch: { type: 'text' } }]), /按钮条件.*数字字段/);
  assert.deepEqual(saved.tables[0].fields[2].buttonSettings.conditions, [condition]);
  delete buttonSettings.conditions;

  const view = table.views[0].options;
  view.filters = [condition];
  assert.deepEqual(normalizeSmartDocument(raw).tables[0].views[0].options.filters, [condition]);
  for (const value of [{ min: null, max: 1 }, { min: 1, max: 0 }]) {
    view.filters = [{ ...condition, fieldId: 'rate', value }];
    assert.throws(() => normalizeSmartDocument(raw), /有效数字|下限不能大于上限/);
  }
  delete view.filters;
  view.conditionalFormats = [{ ...condition, id: 'range', color: '#55ff00' }];
  assert.throws(() => normalizeSmartDocument(raw), /conditionalFormats.*不支持/);
  delete view.conditionalFormats;

  buttonSettings.action = findAction('table', { type: 'matching', conditions: [condition] }, ['title']);
  assert.throws(() => normalizeSmartDocument(raw), /scope\.conditions.*不支持/);
  buttonSettings.action = { type: 'branch', branches: [{ title: '介于', conditions: [condition], steps: [] }] };
  assert.throws(() => normalizeSmartDocument(raw), /branches.*conditions.*不支持/);
  buttonSettings.action = null;
  table.fields.push({ id: 'notice', title: '通知', type: 'automation', automationSettings: {
    trigger: 'updated', triggerFieldId: 'title', contactFieldId: 'owner', conditions: [condition],
  } });
  assert.throws(() => normalizeSmartDocument(raw), /automationSettings\.conditions.*不支持/);
});

test('published button numeric range schema requires two nullable numeric endpoints', () => {
  const { properties } = getAutomationSchema().$defs.ResourcePatch.properties.smartTable.properties.tables.items.properties.fields.items;
  const range = properties.buttonSettings.properties.conditions.items.anyOf.find(item => item.properties.operator.const === 'between');
  assert.ok(range?.required.includes('value'));
  assert.deepEqual(range.properties.value.required, ['min', 'max']);
  assert.equal(range.properties.value.additionalProperties, false);
  assert.deepEqual(range.properties.value.properties, { min: { type: ['number', 'null'] }, max: { type: ['number', 'null'] } });
  assert.ok(!properties.automationSettings.properties.conditions.items.properties.operator.enum.includes('between'));
});

test('button trigger can match any configured condition while existing configurations match all', () => {
  const raw = fixture();
  const settings = raw.tables[0].fields[2].buttonSettings;
  settings.conditions = [
    { fieldId: 'title', operator: 'eq', value: '工单甲' },
    { fieldId: 'status', operator: 'eq', value: '完成' },
  ];
  const implicitAnd = createSmartEditorSession({ document: raw });
  assert.throws(() => implicitAnd.runButton('table', 'first', 'button'), /未符合/);
  assert.equal(Object.hasOwn(implicitAnd.getDocument().tables[0].fields[2].buttonSettings, 'conditionMode'), false);

  settings.conditionMode = 'or';
  const saved = normalizeSmartDocument(raw);
  const reopened = createSmartEditorSession({ document: JSON.parse(JSON.stringify(saved)) });
  assert.equal(reopened.getDocument().tables[0].fields[2].buttonSettings.conditionMode, 'or');
  assert.throws(() => reopened.runButton('table', 'second', 'button'), /未符合/);
  assert.equal(reopened.runButton('table', 'first', 'button'), true);
  assert.equal(reopened.getDocument().tables[0].records[0].values.status, '完成');

  settings.conditionMode = 'invalid';
  assert.throws(() => normalizeSmartDocument(raw), /按钮条件/);
  settings.conditions = [];
  settings.conditionMode = 'or';
  assert.equal(Object.hasOwn(normalizeSmartDocument(raw).tables[0].fields[2].buttonSettings, 'conditionMode'), false);
});

test('a legacy single button condition omits OR when saved and defaults to AND when expanded', () => {
  const raw = fixture();
  const settings = raw.tables[0].fields[2].buttonSettings;
  settings.conditions = [{ fieldId: 'title', operator: 'eq', value: '工单甲' }];
  settings.conditionMode = 'or';

  const saved = normalizeSmartDocument(raw);
  const reopened = createSmartEditorSession({ document: JSON.parse(JSON.stringify(saved)) });
  const savedSettings = reopened.getDocument().tables[0].fields[2].buttonSettings;
  assert.deepEqual(savedSettings.conditions, settings.conditions);
  assert.equal(Object.hasOwn(savedSettings, 'conditionMode'), false);
  assert.throws(() => reopened.runButton('table', 'second', 'button'), /未符合/);
  assert.equal(reopened.runButton('table', 'first', 'button'), true);

  const expanded = applySmartDocumentOperations(saved, [{ type: 'field:update', tableId: 'table', fieldId: 'button',
    patch: { buttonSettings: { ...savedSettings, conditions: [
      ...savedSettings.conditions, { fieldId: 'status', operator: 'eq', value: '完成' },
    ] } } }]);
  const expandedSession = createSmartEditorSession({ document: expanded });
  assert.throws(() => expandedSession.runButton('table', 'first', 'button'), /未符合/);
});

test('button condition rename follows exact choices and rejects deleting a condition choice', () => {
  const raw = fixture();
  const settings = raw.tables[0].fields[2].buttonSettings;
  settings.action = { type: 'updateRecord', fieldId: 'title', value: '已核对' };
  settings.conditions = [
    { fieldId: 'status', operator: 'eq', value: '完成' },
    { fieldId: 'status', operator: 'notIn', value: ['待处理', '完成'] },
    { fieldId: 'status', operator: 'contains', value: '完成' },
  ];
  const rename = to => ({ type: 'field:update', tableId: 'table', fieldId: 'status',
    patch: { options: to ? ['待处理', to] : ['待处理'] }, choiceChanges: [{ from: '完成', to }] });
  const revised = applySmartDocumentOperations(raw, [rename('已归档')]);
  assert.deepEqual(revised.tables[0].fields[2].buttonSettings.conditions.map(rule => rule.value), ['已归档', ['待处理', '已归档'], '完成']);
  assert.throws(() => applySmartDocumentOperations(raw, [rename(null)]), /按钮.*待删除.*条件/);
});

test('button sequence plans ordered native operations using a single clicked-row snapshot and clock', () => {
  const raw = crossTableFixture();
  const [source, archive] = raw.tables;
  source.fields.push({ id: 'stamp', title: '时间戳', type: 'date' });
  archive.fields.push({ id: 'stamp', title: '归档时间戳', type: 'date' });
  source.fields[2].buttonSettings.action = { type: 'sequence', steps: [
    { type: 'updateRecord', updates: [{ fieldId: 'title', value: '已更新' }, { fieldId: 'stamp', currentTime: true }] },
    { type: 'addRecord', tableId: 'archive', updates: [{ fieldId: 'memo', sourceFieldId: 'title' }, { fieldId: 'stamp', currentTime: true }] },
    { type: 'updateRecord', updates: [{ fieldId: 'title', value: '最终标题' }] },
    { type: 'addRecord', tableId: 'table', updates: [{ fieldId: 'title', sourceFieldId: 'title' }] },
  ] };
  const doc = normalizeSmartDocument(raw);
  const action = doc.tables[0].fields[2].buttonSettings.action;
  assert.deepEqual(smartButtonActions(action).map(step => step.type), ['updateRecord', 'addRecord', 'updateRecord', 'addRecord']);
  assert.deepEqual(action.steps[2], { type: 'updateRecord', fieldId: 'title', value: '最终标题' });
  assert.equal(smartButtonActions(action.steps[1]).length, 1);
  assert.deepEqual(smartButtonActions(null), []);
  const reads = [];
  const now = '2025-12-31T16:01:02.000Z';
  const operations = smartButtonOperations(doc.tables[0], 'first', 'button', coerceSmartValue, {
    tables: doc.tables, now, readSourceValue: field => { reads.push(field.id); return reads.length === 1 ? '点击时的标题' : '重复读取导致错误'; },
  });
  assert.deepEqual(operations.map(operation => [operation.type, operation.tableId]), [['record:update', 'table'], ['record:add', 'archive'], ['record:update', 'table'], ['record:add', 'table']]);
  assert.deepEqual(reads, ['title']);
  const updated = applySmartDocumentOperations(doc, operations, { now });
  assert.equal(updated.tables[0].records[0].values.title, '最终标题');
  assert.equal(updated.tables[0].records.at(-1).values.title, '点击时的标题');
  assert.deepEqual(updated.tables[1].records[0].values, { memo: '点击时的标题', status: '待接收', count: 3, stamp: '2026-01-01T00:01:02' });
  assert.equal(updated.tables[0].records[0].values.stamp, updated.tables[1].records[0].values.stamp);
  assert.throws(() => applySmartDocumentOperations(updated, operations), /不能重复/);
  assert.equal(doc.tables[0].records[0].values.title, '工单甲');
  assert.equal(updated.tables[1].records.length, 1);
  let singularReads = 0;
  assert.throws(() => smartButtonOperation(doc.tables[0], 'first', 'button', coerceSmartValue, {
    tables: doc.tables, readSourceValue: () => { singularReads++; return '工单甲'; },
  }), /多个|多步/);
  assert.equal(singularReads, 0);
});

test('button sequences reject nested or out-of-bounds actions and track each target through table duplication and option rename', () => {
  const raw = crossTableFixture();
  const settings = raw.tables[0].fields[2].buttonSettings;
  const cross = settings.action;
  const local = { type: 'addRecord', tableId: 'table', updates: [{ fieldId: 'status', value: '完成' }] };
  for (const steps of [[], [local], [local, { type: 'sequence', steps: [cross, local] }], new Array(51).fill(local),
    [local, { ...cross, tableId: 'missing' }], [local, null]]) {
    settings.action = { type: 'sequence', steps };
    assert.throws(() => normalizeSmartDocument(raw), /按钮/);
  }
  settings.action = { type: 'sequence', steps: new Array(50).fill(local) };
  assert.equal(normalizeSmartDocument(raw).tables[0].fields[2].buttonSettings.action.steps.length, 50);
  settings.action = { type: 'sequence', steps: [local, cross, local] };
  const copied = applySmartDocumentOperations(raw, [{ type: 'table:duplicate', tableId: 'table' }]);
  const target = copied.tables.find(table => table.id === copied.activeTableId);
  assert.deepEqual(target.fields[2].buttonSettings.action.steps.map(step => step.tableId), [target.id, 'archive', target.id]);
  const renamed = applySmartDocumentOperations(copied, [{ type: 'field:update', tableId: 'archive', fieldId: 'status',
    patch: { options: ['待接收', '已归档'] }, choiceChanges: [{ from: '归档', to: '已归档' }] }]);
  for (const owner of renamed.tables.filter(table => table.id !== 'archive')) {
    assert.deepEqual(owner.fields[2].buttonSettings.action.steps.map(step => step.updates.at(-1).value), ['完成', '已归档', '完成']);
  }
  assert.throws(() => applySmartDocumentOperations(renamed, [{ type: 'field:remove', tableId: 'archive', fieldId: 'memo' }]), /按钮.*目标字段/);
});

test('addRecord button builds a normal atomic insert with copied value, literal and unspecified defaults', () => {
  const input = normalizeSmartDocument(crossTableFixture());
  const before = JSON.stringify(input);
  const [source, target] = input.tables;
  const readFields = [];
  const op = smartButtonOperation(source, 'first', 'button', coerceSmartValue, {
    tables: input.tables, readSourceValue: field => { readFields.push(field.id); return '尚未提交的标题'; },
  });
  assert.equal(op.type, 'record:add');
  assert.equal(op.tableId, target.id);
  assert.deepEqual(readFields, ['title']);
  const saved = applySmartDocumentOperations(input, [op], { actor: '操作员', now: '2026-07-09T12:00:00.000Z' });
  assert.deepEqual(saved.tables[1].records[0].values, { memo: '尚未提交的标题', status: '归档', count: 3 });
  assert.equal(saved.tables[1].records[0].createdBy, '操作员');
  assert.equal(saved.tables[0].records[0].values.title, '工单甲');
  assert.throws(() => applySmartDocumentOperations(saved, [op]), /不能重复/);
  assert.equal(saved.tables[1].records.length, 1);
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(saved))).tables[0].fields[2].buttonSettings.action,
    source.fields[2].buttonSettings.action);
});

test('an addRecord button with no assignments uses normal defaults and an inactive button keeps its action', () => {
  const raw = crossTableFixture();
  raw.tables[0].fields[2].buttonSettings.action.updates = [];
  const document = normalizeSmartDocument(raw);
  const [source] = document.tables;
  assert.equal(smartButtonEnabled(source.fields[2].buttonSettings), true);
  const op = smartButtonOperation(source, 'first', 'button', coerceSmartValue, { tables: document.tables });
  assert.deepEqual(applySmartDocumentOperations(document, [op]).tables[1].records[0].values, { memo: null, status: '待接收', count: 3 });
  const settings = raw.tables[0].fields[2].buttonSettings;
  settings.enabled = false;
  const inactive = normalizeSmartDocument(JSON.parse(JSON.stringify(raw)));
  assert.equal(smartButtonEnabled(inactive.tables[0].fields[2].buttonSettings), false);
  assert.deepEqual(inactive.tables[0].fields[2].buttonSettings.action, settings.action);
  assert.throws(() => smartButtonOperation(inactive.tables[0], 'first', 'button', coerceSmartValue, { tables: inactive.tables }), /停用|禁用/);
});

test('updateRecord button keeps legacy literals and accepts a single compatible source-field copy', () => {
  const input = fixture();
  const [table] = input.tables;
  table.fields.push({ id: 'memo', title: '说明', type: 'longText' });
  assert.equal(canCopySmartButtonField(table.fields[0], table.fields[3]), true);
  assert.equal(canCopySmartButtonField(table.fields[1], table.fields[3]), false);
  assert.equal(canCopySmartButtonField({ type: 'formula' }, table.fields[3]), false);
  const settings = table.fields[2].buttonSettings;
  const legacy = normalizeSmartDocument(input).tables[0].fields[2].buttonSettings;
  assert.deepEqual(legacy.action, { type: 'updateRecord', fieldId: 'status', value: '完成' });
  assert.equal(legacy.enabled, undefined);
  settings.action = { type: 'updateRecord', updates: [{ fieldId: 'status', value: '完成' }] };
  assert.deepEqual(normalizeSmartDocument(input).tables[0].fields[2].buttonSettings.action, legacy.action);
  settings.action = { type: 'updateRecord', updates: [{ fieldId: 'memo', sourceFieldId: 'title' }] };
  const copy = normalizeSmartDocument(input);
  const op = smartButtonOperation(copy.tables[0], 'first', 'button', coerceSmartValue);
  assert.deepEqual(op, { type: 'record:update', tableId: 'table', recordId: 'first', values: { memo: '工单甲' } });
  assert.equal(applySmartDocumentOperations(copy, [op]).tables[0].records[0].values.memo, '工单甲');
});

test('addRecord button validates distinct typed assignments, source field compatibility and live table identity', () => {
  const valid = crossTableFixture().tables[0].fields[2].buttonSettings.action;
  const [copy, literal] = valid.updates;
  for (const action of [
    { ...valid, tableId: 'missing' }, { ...valid, tableId: '__proto__' },
    { ...valid, updates: [copy, copy] }, { ...valid, updates: [{ ...copy, value: '两种模式' }] },
    { ...valid, updates: [{ ...copy, sourceFieldId: 'missing' }] }, { ...valid, updates: [{ ...copy, sourceFieldId: 'button' }] },
    { ...valid, updates: [{ ...copy, sourceFieldId: 'status' }] }, { ...valid, updates: [{ ...copy, fieldId: 'missing' }] },
    { ...valid, updates: [{ ...literal, value: '待处理' }] }, { ...valid, updates: [{ ...literal, fieldId: 'count', value: '3' }] },
  ]) {
    const raw = crossTableFixture();
    raw.tables[0].fields[2].buttonSettings.action = action;
    assert.throws(() => normalizeSmartDocument(raw), /按钮/);
  }
  const doc = normalizeSmartDocument(crossTableFixture());
  assert.throws(() => smartButtonOperation(doc.tables[0], 'missing', 'button', coerceSmartValue, { tables: doc.tables }), /记录已不存在/);
  assert.throws(() => smartButtonOperation(doc.tables[0], 'first', 'button', coerceSmartValue), /目标.*表/);
  const stale = structuredClone(doc);
  stale.tables[0].fields = stale.tables[0].fields.filter(field => field.id !== 'title');
  assert.throws(() => smartButtonOperation(stale.tables[0], 'first', 'button', coerceSmartValue, { tables: stale.tables }), /来源字段/);
});

test('a cross-table button tracks its literal choice target through rename and guards referenced fields and table removal', () => {
  const fixture = crossTableFixture();
  fixture.tables[0].fields[1].options.push('归档');
  const doc = normalizeSmartDocument(fixture);
  const choiceChange = to => ({ type: 'field:update', tableId: 'archive', fieldId: 'status',
    patch: { options: to ? ['待接收', to] : ['待接收'] }, choiceChanges: [{ from: '归档', to }] });
  const renamed = applySmartDocumentOperations(doc, [choiceChange('已归档')]);
  assert.equal(renamed.tables[0].fields[2].buttonSettings.action.updates[1].value, '已归档');
  const localRename = applySmartDocumentOperations(doc, [{ ...choiceChange('本表归档'), tableId: 'table',
    patch: { options: ['待处理', '完成', '本表归档'] } }]);
  assert.equal(localRename.tables[0].fields[2].buttonSettings.action.updates[1].value, '归档');
  assert.throws(() => applySmartDocumentOperations(doc, [choiceChange(null)]), /按钮.*先调整/);
  assert.throws(() => applySmartDocumentOperations(doc, [{ type: 'field:remove', tableId: 'archive', fieldId: 'status' }]), /按钮.*目标字段/);
  assert.throws(() => applySmartDocumentOperations(doc, [{ type: 'field:remove', tableId: 'table', fieldId: 'title' }]), /按钮.*来源字段/);
  assert.throws(() => applySmartDocumentOperations(doc, [{ type: 'field:update', tableId: 'archive', fieldId: 'memo', patch: { type: 'number' } }]), /按钮.*不兼容/);
  assert.throws(() => applySmartDocumentOperations(doc, [{ type: 'table:remove', tableId: 'archive' }]), /按钮.*数据表/);
});

test('duplicate tables rebind same-table addRecord targets while preserving external targets', () => {
  const raw = crossTableFixture();
  raw.tables[0].fields.push({ id: 'local', title: '本表添加', type: 'button', buttonSettings: {
    label: '本表添加', color: 'green', successMessage: '', action: { type: 'addRecord', tableId: 'table', updates: [{ fieldId: 'title', sourceFieldId: 'title' }] },
  } });
  const copy = applySmartDocumentOperations(raw, [{ type: 'table:duplicate', tableId: 'table' }]);
  const target = copy.tables.find(table => table.id === copy.activeTableId);
  assert.equal(target.fields.find(field => field.id === 'local').buttonSettings.action.tableId, target.id);
  assert.equal(target.fields.find(field => field.id === 'button').buttonSettings.action.tableId, 'archive');
  const local = smartButtonOperation(target, target.records[0].id, 'local', coerceSmartValue, { tables: copy.tables });
  assert.equal(local.tableId, target.id);
  const created = applySmartDocumentOperations(copy, [local]);
  assert.equal(created.tables.find(table => table.id === target.id).records.at(-1).values.title, '工单甲');
});

test('current-time button values use exactly one Shanghai instant for date and time assignments', () => {
  const raw = crossTableFixture();
  const [source, target] = raw.tables;
  target.fields.push({ id: 'stamp', title: '归档日期', type: 'date' }, { id: 'clock', title: '归档时间', type: 'time' });
  source.fields[2].buttonSettings.action.updates.push({ fieldId: 'stamp', currentTime: true }, { fieldId: 'clock', currentTime: true });
  const document = normalizeSmartDocument(raw);
  const now = '2025-12-31T16:01:02.000Z';
  const operation = smartButtonOperation(document.tables[0], 'first', 'button', coerceSmartValue, { tables: document.tables, now });
  const created = applySmartDocumentOperations(document, [operation], { now }).tables[1].records[0];
  assert.deepEqual(created.values, { memo: '工单甲', status: '归档', count: 3, stamp: '2026-01-01T00:01:02', clock: '00:01:02' });
  assert.equal(created.createdAt, now);
  assert.throws(() => smartButtonOperation(document.tables[0], 'first', 'button', coerceSmartValue, { tables: document.tables, now: '无效时间' }), /按钮.*当前时间/);

  source.fields.push({ id: 'stamp', title: '时间戳', type: 'date' });
  source.fields[2].buttonSettings.action = { type: 'updateRecord', updates: [{ fieldId: 'stamp', currentTime: true }] };
  const update = normalizeSmartDocument(raw);
  assert.deepEqual(smartButtonOperation(update.tables[0], 'first', 'button', coerceSmartValue, { now }).values, { stamp: '2026-01-01T00:01:02' });
  for (const invalid of [{ fieldId: 'stamp', currentTime: false }, { fieldId: 'status', currentTime: true },
    { fieldId: 'stamp', currentTime: true, value: '2026-01-01' }, { fieldId: 'stamp', currentTime: true, sourceFieldId: 'stamp' }]) {
    source.fields[2].buttonSettings.action.updates = [invalid];
    assert.throws(() => normalizeSmartDocument(raw), /按钮/);
  }
});

test('button applies a typed literal only to the clicked record through normal session operations', async () => {
  const saved = [];
  const session = createSmartEditorSession({ document: fixture(), actor: '操作员', onSave: value => { saved.push(value); } });
  session.runButton('table', 'first', 'button');
  const records = session.getDocument().tables[0].records;
  assert.deepEqual(records.map(record => record.values.status), ['完成', '待处理']);
  assert.equal(records[0].values.button, null);
  assert.equal(records[0].updatedBy, '操作员');
  assert.deepEqual(saved, []);
  assert.equal(await session.save(), true);
  assert.deepEqual(saved[0].tables[0].records[0], records[0]);
  const reader = renderSmartDocument(saved[0]);
  assert.match(reader, /<button[^>]+data-smart-button[^>]+disabled[^>]*>标为完成/);
  session.setEditable(false);
  assert.throws(() => session.runButton('table', 'second', 'button'), /只读/);
  assert.equal(session.getDocument().tables[0].records[1].values.status, '待处理');
});

test('button modification replaces single and multiple contacts with the actor at execution time', () => {
  const raw = fixture();
  const table = raw.tables[0];
  table.fields.push({ id:'owner', title:'负责人', type:'contact', multipleContacts:false },
    { id:'approvers', title:'审批人', type:'contact', multipleContacts:true });
  table.records[0].values.owner = [{ id:'old', name:'旧负责人' }];
  table.records[0].values.approvers = [{ id:'old', name:'旧负责人' }, { id:'peer', name:'同事' }];
  table.fields[2].buttonSettings.action = { type:'updateRecord', updates:[{ fieldId:'owner', triggerActor:true },
    { fieldId:'approvers', triggerActor:true }] };
  const document = normalizeSmartDocument(raw);
  const firstActor = { id:`wps:${'a'.repeat(64)}`, name:'首位经办人' };
  const secondActor = { id:`wps:${'b'.repeat(64)}`, name:'第二位经办人' };
  const session = createSmartEditorSession({ document, actorContact:firstActor });
  assert.equal(session.runButton('table', 'first', 'button'), true);
  assert.deepEqual(session.getDocument().tables[0].records.map(record => record.values.owner), [[firstActor], null]);
  assert.deepEqual(session.getDocument().tables[0].records[0].values.approvers, [firstActor]);
  assert.equal(session.runButton('table', 'first', 'button'), false);
  session.setActorContact(secondActor);
  assert.equal(session.runButton('table', 'first', 'button'), true);
  assert.deepEqual(session.getDocument().tables[0].records[0].values.approvers, [secondActor]);
  session.setEditable(false);
  assert.throws(() => session.runButton('table', 'second', 'button'), /只读/);
  assert.equal(session.getDocument().tables[0].records[1].values.owner, null);
});

test('contact assignment requires a verified actor and leaves earlier staged writes untouched on failure', () => {
  const raw = crossTableFixture();
  const [trigger, target] = raw.tables;
  target.fields.push({ id:'owner', title:'负责人', type:'contact', multipleContacts:false });
  target.records.push({ id:'archive_record', values:{ memo:'档案' } });
  trigger.fields[2].buttonSettings.action = { type:'sequence', steps:[
    { type:'updateRecord', fieldId:'status', value:'完成' },
    { type:'updateRecord', tableId:'archive', scope:{ type:'all' }, updates:[{ fieldId:'owner', triggerActor:true }] },
  ] };
  const session = createSmartEditorSession({ document:raw, actor:'任意昵称' });
  session.stage('table', 'first', 'title', '未提交输入');
  const unchanged = session.getDocument();
  assert.throws(() => session.runButton('table', 'first', 'button'), /触发人.*WPS/);
  assert.deepEqual(session.getDocument(), unchanged);
  assert.equal(session.pending()[0].raw, '未提交输入');
  const actor = { id:`wps:${'c'.repeat(64)}`, name:'档案负责人' };
  session.setActorContact(actor);
  assert.equal(session.runButton('table', 'first', 'button'), true);
  assert.deepEqual(session.getDocument().tables[1].records[0].values.owner, [actor]);
  assert.equal(session.getDocument().tables[0].records[0].values.status, '完成');
});

test('a report button inserts the actual operator and then resets the source quantity in the same transaction', () => {
  const raw = crossTableFixture();
  const [trigger, archive] = raw.tables;
  trigger.fields.push({ id:'quantity', title:'报工数量', type:'number' });
  trigger.records[0].values.quantity = 15;
  archive.fields.push({ id:'owner', title:'报工人', type:'contact', multipleContacts:false });
  trigger.fields[2].buttonSettings.action = { type:'sequence', steps:[
    findAction('table', { type:'trigger' }, ['title','quantity']),
    { type:'addRecord', tableId:'archive', updates:[{ fieldId:'memo', sourceFieldId:'title', sourceStep:2 },
      { fieldId:'count', sourceFieldId:'quantity', sourceStep:2 }, { fieldId:'owner', triggerActor:true }] },
    { type:'updateRecord', fieldId:'quantity', value:0 },
  ] };
  const session = createSmartEditorSession({ document:raw, actor:'同名昵称' });
  const initial = session.getDocument();
  assert.throws(() => session.runButton('table','first','button'), /触发人.*WPS/);
  assert.deepEqual(session.getDocument(),initial);
  const actor = { id:`wps:${'e'.repeat(64)}`, name:'实际报工人' };
  session.setActorContact(actor);
  assert.equal(session.runButton('table','first','button'),true);
  const [source, destination] = session.getDocument().tables;
  assert.equal(source.records[0].values.quantity,0);
  assert.deepEqual(destination.records[0].values,{ memo:'工单甲', status:'待接收', count:15, owner:[actor] });
});

test('button contact assignments cannot be combined with another source', () => {
  const raw = fixture();
  const table = raw.tables[0];
  table.fields.push({ id:'owner', title:'负责人', type:'contact' });
  const button = table.fields[2];
  for (const update of [{ fieldId:'owner', triggerActor:false }, { fieldId:'status', triggerActor:true },
    { fieldId:'owner', triggerActor:true, sourceFieldId:'title' }, { fieldId:'owner', triggerActor:true, value:null },
    { fieldId:'owner', triggerActor:true, currentTime:true }, { fieldId:'owner', triggerActor:true, sourceStep:2 },
    { fieldId:'owner', value:null }, { fieldId:'owner', sourceFieldId:'owner' }]) {
    button.buttonSettings.action = { type:'updateRecord', updates:[update] };
    assert.throws(() => normalizeSmartDocument(raw), /按钮/);
    button.buttonSettings.action = { type:'addRecord', tableId:'table', updates:[update] };
    assert.throws(() => normalizeSmartDocument(raw), /按钮/);
  }
});

test('multi-contact assignments can merge the clicking actor with the clicked record snapshot by contact ID', () => {
  const raw = fixture(), table = raw.tables[0];
  table.fields.push({ id:'members', title:'点赞人', type:'contact', multipleContacts:true });
  const actor = { id:`wps:${'f'.repeat(64)}`, name:'本次点赞人' }, prior = { id:'prior', name:'原有点赞人' };
  table.records[0].values.members = [prior,{ ...actor, name:'历史署名' }];
  table.fields[2].buttonSettings.action = { type:'sequence', steps:[
    { type:'updateRecord', updates:[{ fieldId:'members', triggerActor:true }] },
    { type:'updateRecord', updates:[{ fieldId:'members', contactSources:[{ sourceFieldId:'members' }, { triggerActor:true }] }] },
  ] };
  const session = createSmartEditorSession({ document:raw, actorContact:actor });
  assert.equal(session.runButton('table','first','button'),true);
  assert.deepEqual(session.getDocument().tables[0].records[0].values.members,[prior,{...actor,name:'历史署名'}]);

  const denied = createSmartEditorSession({ document:raw, actor:'未验证昵称' });
  const unchanged = denied.getDocument();
  assert.throws(() => denied.runButton('table','first','button'), /触发人.*WPS/);
  assert.deepEqual(denied.getDocument(),unchanged);
});

test('multi-contact assignments accept a contact source from an earlier step and reject invalid composition', () => {
  const raw = fixture(), table = raw.tables[0];
  const member = { id:'old', name:'原联系人' }, actor = { id:`wps:${'a'.repeat(64)}`, name:'本次触发人' };
  table.fields.push({ id:'members', title:'点赞名单', type:'contact', multipleContacts:true },
    { id:'copied', title:'复核名单', type:'contact', multipleContacts:true });
  table.records[0].values.members = [member];
  const copy = { fieldId:'copied', contactSources:[{triggerActor:true},{sourceFieldId:'members',sourceStep:2}] };
  table.fields[2].buttonSettings.action = { type:'sequence', steps:[
    { type:'updateRecord', fieldId:'status', value:'完成' },
    { type:'updateRecord', updates:[copy] },
  ] };
  const session = createSmartEditorSession({ document:raw, actorContact:actor });
  session.runButton('table','first','button');
  assert.deepEqual(session.getDocument().tables[0].records[0].values.copied,[actor,member]);
  for (const contactSources of [[{ triggerActor:true },{triggerActor:true}], [{sourceFieldId:'status'}],
    [{sourceFieldId:'members',sourceStep:3}], [{triggerActor:false},{sourceFieldId:'members'}]]) {
    copy.contactSources = contactSources;
    assert.throws(() => normalizeSmartDocument(raw), /按钮/);
  }
  copy.contactSources = [{sourceFieldId:'members',sourceStep:2}];
  table.fields.find(field => field.id==='copied').multipleContacts = false;
  assert.throws(() => normalizeSmartDocument(raw), /按钮.*多选联系人/);
});

test('button hyperlink assignments independently read the clicked title and one looked-up URL from a Find result', () => {
  const raw = crossTableFixture();
  const [trigger, archive] = raw.tables;
  archive.fields.push({ id:'website', type:'url', title:'网站链接' });
  archive.records.push({ id:'site', values:{ status:'归档', website:{address:'https://example.com/project',label:'来源显示名'} } });
  trigger.fields.push({ id:'old', type:'url', title:'原链接' }, { id:'destination', type:'url', title:'新链接' }, {
    id:'lookup', type:'lookup', title:'查找引用', lookupSettings:{ source:'match', tableId:'archive', targetFieldId:'website', aggregation:'Origin',
      rules:[{ targetFieldId:'status', operator:'eq', value:'归档' }] },
  });
  trigger.records[0].values.old = { address:'https://example.org/old', label:'从点击记录读取标题' };
  trigger.fields[2].buttonSettings.action = { type:'sequence', steps:[
    { type:'updateRecord', fieldId:'status', value:'完成' },
    findAction('table', { type:'trigger' }, ['lookup']),
    { type:'updateRecord', updates:[{ fieldId:'destination', hyperlink:{
      label:{ sourceFieldId:'old', sourcePart:'label' }, address:{ sourceFieldId:'lookup', sourceStep:3 },
    } }] },
  ] };
  const two = structuredClone(raw);
  two.tables[1].records.push({ id:'other', values:{ status:'归档', website:'https://example.net/other' } });
  const ambiguous = createSmartEditorSession({ document:two });
  const before = ambiguous.getDocument();
  assert.throws(() => ambiguous.runButton('table','first','button'), /超链接.*一项/);
  assert.deepEqual(ambiguous.getDocument(),before);

  const session = createSmartEditorSession({ document:raw });
  assert.equal(session.runButton('table','first','button'),true);
  const saved = session.getDocument().tables[0].records;
  assert.deepEqual(saved[0].values.destination,{ address:'https://example.com/project',label:'从点击记录读取标题' });
  assert.equal(saved[0].values.status,'完成');
  assert.equal(saved[1].values.destination,null);
});

test('button hyperlink parts check fixed HTTP(S) addresses and suppress mismatched source parts', () => {
  const raw = fixture(), table = raw.tables[0];
  table.fields.push({ id:'destination', type:'url', title:'新链接' });
  const update = { fieldId:'destination', hyperlink:{label:{value:'公司首页'}, address:{value:'https://example.com/'}} };
  table.fields[2].buttonSettings.action = { type:'updateRecord', updates:[update] };
  const session = createSmartEditorSession({ document:raw });
  session.runButton('table','first','button');
  assert.deepEqual(session.getDocument().tables[0].records[0].values.destination,{address:'https://example.com/',label:'公司首页'});
  update.hyperlink.label.value = '';
  const withoutLabel = createSmartEditorSession({ document:raw });
  withoutLabel.runButton('table','first','button');
  assert.equal(withoutLabel.getDocument().tables[0].records[0].values.destination,'https://example.com/');
  for (const address of [{value:'javascript:alert(1)'},{sourceFieldId:'title',sourcePart:'address'},{sourceFieldId:'title',sourceStep:2}]) {
    update.hyperlink.address = address;
    assert.throws(() => normalizeSmartDocument(raw), /按钮/);
  }
});

test('local update steps clear an optional hyperlink atomically and retain normal undo behavior', () => {
  const raw = fixture(), table = raw.tables[0];
  const firstLink = { address:'https://example.com/old', label:'上一份导出' };
  const secondLink = 'https://example.com/other';
  table.fields.push({ id:'destination', type:'url', title:'下载地址' });
  table.records[0].values.destination = firstLink;
  table.records[1].values.destination = secondLink;
  const action = table.fields[2].buttonSettings.action = { type:'sequence', steps:[
    { type:'updateRecord', fieldId:'destination', value:null },
    { type:'updateRecord', fieldId:'status', value:'完成' },
  ] };
  const session = createSmartEditorSession({ document:JSON.parse(JSON.stringify(raw)) });
  const read = () => session.getDocument().tables[0].records.map(({ values }) => [values.destination, values.status]);
  assert.equal(session.runButton('table','first','button'), true);
  assert.deepEqual(read(), [[null, '完成'], [secondLink, '待处理']]);
  assert.equal(session.undo(), true);
  assert.deepEqual(read(), [[firstLink, '待处理'], [secondLink, '待处理']]);
  const beforeRequired = session.getDocument();
  assert.throws(() => applySmartDocumentOperations(beforeRequired,
    [{ type:'field:update', tableId:'table', fieldId:'destination', patch:{ required:true } }]), /目标字段为必填项/);
  assert.equal(beforeRequired.tables[0].fields.at(-1).required, undefined);
  assert.equal(session.redo(), true);
  assert.deepEqual(read(), [[null, '完成'], [secondLink, '待处理']]);

  table.fields[1].unique = true;
  table.records[1].values.status = '完成';
  const conflict = createSmartEditorSession({ document:raw });
  const before = conflict.getDocument();
  assert.throws(() => conflict.runButton('table','first','button'), /重复/);
  assert.deepEqual(conflict.getDocument(), before);

  table.fields.at(-1).required = true;
  assert.throws(() => normalizeSmartDocument(raw), /目标字段为必填项/);
  delete table.fields.at(-1).required;
  table.fields[2].buttonSettings.action = { type:'addRecord', tableId:'table', updates:[{ fieldId:'destination', value:null }] };
  assert.throws(() => normalizeSmartDocument(raw), /不支持修改/);
  table.fields[2].buttonSettings.action = {
    type:'sendWpsMessage', recipient:{ type:'user', memberId:'wps:' + 'a'.repeat(64) }, title:'确认', content:'已生成',
    interactions:[{ label:'确认', afterLabel:'已确认', action:{ type:'updateRecord', updates:[{ fieldId:'destination', value:null }] } }],
  };
  assert.throws(() => normalizeSmartDocument(raw), /不支持修改/);
  table.fields[2].buttonSettings.action = action;
  action.steps[0] = { type:'updateRecord', fieldId:'destination', value:'https://example.com/raw' };
  assert.throws(() => normalizeSmartDocument(raw), /不支持修改/);
});

test('button schema rejects arbitrary actions, unknown targets, invalid literals and stored cell values', () => {
  const action = fixture().tables[0].fields[2].buttonSettings.action;
  for (const invalid of [
    { ...action, type: 'runScript' }, { ...action, fieldId: 'button' },
    { ...action, fieldId: 'unknown' }, { ...action, value: '无此选项' },
  ]) {
    const doc = fixture();
    doc.tables[0].fields[2].buttonSettings.action = invalid;
    assert.throws(() => normalizeSmartDocument(doc), /按钮|选项/);
  }
  const malformed = fixture();
  malformed.tables[0].records[0].values.button = '点击';
  assert.throws(() => normalizeSmartDocument(malformed), /手填/);
  const doc = normalizeSmartDocument(fixture());
  assert.throws(() => applySmartDocumentOperations(doc, [
    { type: 'field:remove', tableId: 'table', fieldId: 'status' },
  ]), /按钮/);
});

test('button deletes the clicked record, promotes its child and undoes both changes together', () => {
  const source = fixture(), [table] = source.tables;
  const action = { type:'deleteRecord', tableId:'table', scope:{ type:'trigger' } };
  table.fields[2].buttonSettings.action = action;
  table.records[1].parentId = 'first';
  const document = normalizeSmartDocument(source);
  assert.deepEqual(document.tables[0].fields[2].buttonSettings.action, action);
  const session = createSmartEditorSession({ document });
  assert.equal(session.runButton('table','first','button'), true);
  const [retained] = session.getDocument().tables[0].records;
  assert.equal(retained.id, 'second');
  assert.equal(retained.parentId, undefined);
  assert.throws(() => session.runButton('table','first','button'), /记录已不存在/);
  assert.equal(session.undo(), true);
  assert.deepEqual(session.getDocument().tables[0].records, document.tables[0].records);
});

test('deleting prior Find results keeps nonmatches and allows a follow-up insert', () => {
  const source = crossTableFixture(), [table, archive] = source.tables;
  table.fields[2].buttonSettings.action = { type:'sequence', steps:[
    { type:'findRecords', tableId:'archive', scope:{ type:'matching', conditions:[{ fieldId:'status', operator:'eq', value:'归档' }] }, fieldIds:['memo'], onEmpty:'continue' },
    { type:'deleteRecord', tableId:'archive', scope:{ type:'step', sourceStep:2 } },
    { type:'addRecord', tableId:'archive', updates:[{ fieldId:'memo', sourceFieldId:'title' }] },
  ] };
  archive.records = [
    { id:'a', values:{ memo:'作废一', status:'归档' } },
    { id:'b', values:{ memo:'作废二', status:'归档' } },
    { id:'c', values:{ memo:'有效', status:'待接收' } },
  ];
  const session = createSmartEditorSession({ document:source });
  assert.equal(session.runButton('table','first','button'), true);
  assert.deepEqual(session.getDocument().tables[1].records.map(row => row.values.memo), ['有效','工单甲']);
  assert.equal(session.runButton('table','second','button'), true);
  assert.deepEqual(session.getDocument().tables[1].records.map(row => row.values.memo), ['有效','工单甲','工单乙']);
});

test('conditional deletion combines the previous Find value with a fixed condition and can be undone', () => {
  const source = crossTableFixture(), [table, archive] = source.tables;
  archive.fields.push({ id:'order', title:'工单', type:'text' });
  archive.records = [
    { id:'expired_first', values:{ memo:'废弃一', order:'工单甲', status:'归档' } },
    { id:'active_first', values:{ memo:'有效', order:'工单甲', status:'待接收' } },
    { id:'expired_second', values:{ memo:'废弃二', order:'工单甲', status:'归档' } },
    { id:'other', values:{ memo:'另一工单', order:'工单乙', status:'归档' } },
    { id:'no_order', values:{ memo:'无工单', status:'归档' } },
  ];
  const action = { type:'sequence', steps:[
    { type:'findRecords', tableId:'table', scope:{ type:'matching',
      conditions:[{ fieldId:'title', operator:'eq', value:'工单甲' }] }, fieldIds:['title'], onEmpty:'continue' },
    { type:'deleteRecord', tableId:'archive', scope:{ type:'matching', conditions:[
      { fieldId:'order', operator:'eq', sourceFieldId:'title', sourceStep:2 },
      { fieldId:'status', operator:'eq', value:'归档' },
    ] } },
  ] };
  table.fields[2].buttonSettings.action = action;
  const document = normalizeSmartDocument(source);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(document)));
  const session = createSmartEditorSession({ document:reopened });
  assert.equal(session.runButton('table','first','button'), true);
  assert.deepEqual(session.getDocument().tables[1].records.map(record => record.id), ['active_first','other','no_order']);
  assert.equal(session.undo(), true);
  assert.deepEqual(session.getDocument(), reopened);

  const noMatch = structuredClone(reopened);
  noMatch.tables[0].fields[2].buttonSettings.action.steps[0].scope.conditions[0].value = '不存在';
  const noChanges = createSmartEditorSession({ document:noMatch });
  assert.equal(noChanges.runButton('table','first','button'), false);
  assert.deepEqual(noChanges.getDocument().tables[1].records, reopened.tables[1].records);

  const invalid = structuredClone(reopened);
  invalid.tables[0].fields[2].buttonSettings.action.steps[0].fieldIds = ['status'];
  assert.throws(() => normalizeSmartDocument(invalid), /条件的来源字段不存在或与目标字段不兼容/);
});

test('all-record deletion rolls back if a later action fails and requires an editable session', () => {
  const source = fixture(), [table] = source.tables;
  table.fields[2].buttonSettings.action = { type:'sequence', steps:[
    { type:'deleteRecord', tableId:'table', scope:{ type:'all' } },
    { type:'updateRecord', fieldId:'status', value:'完成' },
  ] };
  const document = normalizeSmartDocument(source);
  const session = createSmartEditorSession({ document });
  assert.throws(() => session.runButton('table','first','button'), /记录不存在/);
  assert.deepEqual(session.getDocument(), document);
  session.setEditable(false);
  assert.throws(() => session.runButton('table','first','button'), /只读/);
});

test('all-record deletion can then replace the trigger table from the clicked record snapshot', () => {
  const source = fixture(), [table] = source.tables;
  table.fields[2].buttonSettings.action = { type:'sequence', steps:[
    { type:'deleteRecord', tableId:'table', scope:{ type:'all' } },
    { type:'addRecord', tableId:'table', updates:[{ fieldId:'title', sourceFieldId:'title' }] },
  ] };
  const document = normalizeSmartDocument(source);
  const session = createSmartEditorSession({ document });
  assert.equal(session.runButton('table','first','button'), true);
  const [replaced] = session.getDocument().tables[0].records;
  assert.notEqual(replaced.id, 'first');
  assert.equal(replaced.values.title, '工单甲');
  assert.equal(session.getDocument().tables[0].records.length, 1);
  assert.equal(session.undo(), true);
  assert.deepEqual(session.getDocument().tables[0].records, document.tables[0].records);
});

test('delete scope must be explicit and cannot use a deleted step as a record source', () => {
  const source = crossTableFixture(), [table] = source.tables;
  const button = table.fields[2].buttonSettings;
  for (const scope of [undefined, { type:'matching', conditions:[] }, { type:'step', sourceStep:2 }]) {
    button.action = { type:'deleteRecord', tableId:'table', ...(scope ? { scope } : {}) };
    assert.throws(() => normalizeSmartDocument(source), /删除记录的范围|更早|至少须有一条条件/);
  }
  button.action = { type:'deleteRecord', tableId:'archive', scope:{ type:'trigger' } };
  assert.throws(() => normalizeSmartDocument(source), /本表删除触发记录/);
  button.action = { type:'sequence', steps:[
    { type:'deleteRecord', tableId:'table', scope:{ type:'trigger' } },
    { type:'deleteRecord', tableId:'table', scope:{ type:'step', sourceStep:2 } },
  ] };
  assert.throws(() => normalizeSmartDocument(source), /来源步骤 2 须输出目标表/);
});

test('published Delete schema requires an explicit scope and only later actions can reference a previous step', () => {
  const button = getAutomationSchema().$defs.ResourcePatch.properties.smartTable.properties.tables.items.properties.fields.items.properties.buttonSettings;
  const actions = button.properties.action.anyOf;
  const sequence = actions.find(action => action.properties?.type.const === 'sequence').properties.steps;
  const branch = actions.find(action => action.properties?.type.const === 'branch').properties.branches.items.properties.steps;
  const deletion = group => group.find(action => action.properties?.type.const === 'deleteRecord');
  const scopeKinds = action => action.properties.scope.anyOf.map(scope => scope.properties.type.const).sort();
  assert.equal(deletion(actions).additionalProperties, false);
  assert.deepEqual(deletion(actions).required, ['type','tableId','scope']);
  assert.deepEqual(scopeKinds(deletion(actions)), ['all','matching','trigger']);
  assert.deepEqual(scopeKinds(deletion(sequence.prefixItems[0].anyOf)), ['all','matching','trigger']);
  assert.deepEqual(scopeKinds(deletion(sequence.items.anyOf)), ['all','matching','step','trigger']);
  assert.deepEqual(scopeKinds(deletion(branch.items.anyOf)), ['all','matching','step','trigger']);
});

test('button branches run every matching path on the click snapshot and keep the common continuation', () => {
  const raw = crossTableFixture(), [table] = raw.tables;
  table.fields.push({ id:'amount', title:'金额', type:'number' }, { id:'minimum', title:'审核线', type:'number' },
    { id:'finished', title:'共同记录', type:'checkbox' });
  table.records[0].values.amount = 7;
  table.records[0].values.minimum = 5;
  table.records[1].values.amount = 0;
  table.records[1].values.minimum = 5;
  table.fields[2].buttonSettings.action = { type:'sequence', steps:[
    { type:'updateRecord', fieldId:'amount', value:0 },
    { type:'branch', branches:[
      { title:'通过', conditions:[{ fieldId:'amount', operator:'gt', sourceFieldId:'minimum' }], steps:[
        { type:'updateRecord', fieldId:'status', value:'完成' },
      ] },
      { title:'归档', conditions:[{ fieldId:'amount', operator:'gte', value:7 }], steps:[
        { type:'addRecord', tableId:'archive', updates:[{fieldId:'memo', sourceFieldId:'title'}] },
      ] },
      { title:'低于预算', conditions:[{ fieldId:'amount', operator:'lt', value:0 }], steps:[] },
    ] },
    { type:'updateRecord', fieldId:'finished', value:true },
  ] };
  const session = createSmartEditorSession({ document:raw });
  assert.equal(session.runButton('table','first','button'),true);
  assert.equal(session.runButton('table','second','button'),true);
  const [trigger, archive] = session.getDocument().tables;
  assert.deepEqual(trigger.records.map(({values})=>[values.amount,values.status,values.finished]),[[0,'完成',true],[0,'待处理',true]]);
  assert.deepEqual(archive.records.map(({values})=>values.memo),['工单甲']);
});

test('button branches can use a prior Find result, including when matched records contain blanks', () => {
  const raw = crossTableFixture(), [table, archive] = raw.tables;
  archive.fields.push({ id:'result', title:'处理状态', type:'text' });
  archive.records = [{ id:'existing', values:{ memo:'工单甲', result:'' } }];
  const find = findAction('archive', { type:'matching', conditions:[{ fieldId:'memo', operator:'eq', sourceFieldId:'title' }] },
    ['result'], 'continue');
  const existing = { title:'已登记', conditions:[{ findStep:2, operator:'notEmpty' }], steps:[
    { type:'updateRecord', tableId:'archive', scope:{ type:'step', sourceStep:2 }, updates:[{ fieldId:'result', value:'已更新' }] },
  ] };
  const missing = { title:'缺少登记', conditions:[{ findStep:2, operator:'empty' }, { fieldId:'status', operator:'eq', value:'待处理' }], steps:[
    { type:'addRecord', tableId:'archive', updates:[{ fieldId:'memo', sourceFieldId:'title' }, { fieldId:'result', value:'已新增' }] },
  ] };
  const action = { type:'sequence', steps:[find, { type:'branch', branches:[existing, missing] }] };
  table.fields[2].buttonSettings.action = action;
  const saved = normalizeSmartDocument(JSON.parse(JSON.stringify(normalizeSmartDocument(raw))));
  assert.deepEqual(saved.tables[0].fields[2].buttonSettings.action, action);
  const session = createSmartEditorSession({ document:saved });
  const matched = [];
  for (const id of ['first', 'second', 'second']) {
    assert.equal(session.runButton('table', id, 'button', { onBranch: result => matched.push(result.matched) }), true);
  }
  assert.deepEqual(matched, [1, 1, 1]);
  assert.deepEqual(session.getDocument().tables[1].records.map(({ values }) => [values.memo, values.result]),
    [['工单甲', '已更新'], ['工单乙', '已更新']]);

  for (const invalid of [{ findStep:3, operator:'empty' }, { findStep:2, operator:'eq' }, { findStep:2, operator:'empty', value:'' }]) {
    existing.conditions[0] = invalid;
    assert.throws(() => normalizeSmartDocument(raw), /查找结果/);
  }
  existing.conditions[0] = { findStep:2, operator:'notEmpty' };
  action.steps[0] = { type:'addRecord', tableId:'archive', updates:[] };
  assert.throws(() => normalizeSmartDocument(raw), /第 2 步.*查找内容/);
  action.steps[0] = { type:'branch', branches:[{ title:'仅在分支内查找',
    conditions:[{ fieldId:'title', operator:'notEmpty' }], steps:[find] }] };
  existing.conditions[0].findStep = 3;
  assert.throws(() => normalizeSmartDocument(raw), /第 3 步.*此前主流程中的查找内容/);
});

test('global button prompt preserves standalone multiline text and produces no record operation', () => {
  const raw = fixture();
  const action = { type: 'showGlobalPrompt', text: '第一行\n第二行' };
  raw.tables[0].fields[2].buttonSettings.action = { ...action, conditions: [] };
  const saved = normalizeSmartDocument(raw);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(saved)));
  const [table] = reopened.tables;
  assert.deepEqual(table.fields[2].buttonSettings.action, action);
  const prompts = [];
  assert.deepEqual(smartButtonOperations(table, 'first', 'button', coerceSmartValue, { onPrompt: prompt => prompts.push(prompt) }), []);
  assert.deepEqual(prompts, [{ text: action.text, stepNumber: 2 }]);
  assert.equal(smartButtonOperation(table, 'first', 'button', coerceSmartValue), undefined);
  assert.deepEqual(table.records, normalizeSmartDocument(fixture()).tables[0].records);
});

test('global button prompt resolves fixed AND conditions and runs in order in matched branches', () => {
  const raw = fixture();
  const [table] = raw.tables;
  const pending = { fieldId: 'status', operator: 'eq', value: '待处理' };
  const complete = { ...pending, value: '完成' };
  const primary = { fieldId: 'title', operator: 'eq', value: '工单甲' };
  const prompt = (text, conditions) => ({ type: 'showGlobalPrompt', text, ...(conditions ? { conditions } : {}) });
  const write = { type: 'updateRecord', fieldId: 'status', value: '完成' };
  const sequence = { type: 'sequence', steps: [prompt('开始'), write, {
    type: 'branch', branches: [
      { title: '匹配', conditions: [pending], steps: [prompt('符合', [pending, primary]), prompt('任一条失败', [pending, complete])] },
      { title: '不匹配', conditions: [complete], steps: [prompt('排除')] },
    ],
  }, prompt('结束')] };
  table.fields[2].buttonSettings.action = sequence;
  const normalized = normalizeSmartDocument(raw).tables[0];
  assert.deepEqual(normalized.fields[2].buttonSettings.action, sequence);
  const observed = [];
  const clicked = normalized.records[0];
  const fields = new Map(table.fields.map(field => [field.id, field]));
  const steps = smartButtonOperationSteps(normalized, clicked.id, 'button', coerceSmartValue, {
    matchesBranch: conditions => conditions.every(condition => matchesSmartCondition(clicked.values[condition.fieldId], condition, fields.get(condition.fieldId))),
    onPrompt: ({ text, stepNumber }) => observed.push([text, stepNumber]),
  });
  assert.deepEqual(steps.next().value, { type: 'record:update', tableId: 'table', recordId: clicked.id, values: { status: '完成' } });
  assert.deepEqual(observed, [['开始', 2]]);
  assert.equal(steps.next().done, true);
  assert.deepEqual(observed, [['开始', 2], ['符合', 5], ['结束', 8]]);
});

test('global button prompt after an empty Find only runs when the flow continues', () => {
  const raw = fixture();
  const [table] = raw.tables;
  for (const onEmpty of ['stop', 'continue']) {
    const select = findAction('table', { type: 'matching', conditions: [{ fieldId: 'title', operator: 'eq', value: '缺失' }] }, ['title'], onEmpty);
    table.fields[2].buttonSettings.action = { type: 'sequence', steps: [
      { type: 'showGlobalPrompt', text: '开始' }, select, { type: 'showGlobalPrompt', text: '结束' },
    ] };
    const saved = normalizeSmartDocument(raw), prompts = [];
    const output = smartButtonOperations(saved.tables[0], 'first', 'button', coerceSmartValue, {
      ...findPlanOptions(() => saved), onPrompt: prompt => prompts.push(prompt.stepNumber),
    });
    assert.deepEqual(output, []);
    assert.deepEqual(prompts, onEmpty === 'stop' ? [2] : [2, 4]);
  }
});

test('an empty Find set to stop ends only its own button branch', () => {
  const raw = crossTableFixture(), [table] = raw.tables;
  const conditions = [{ fieldId:'title', operator:'eq', value:'工单甲' }];
  const noMatch = findAction('archive', { type:'matching', conditions:[{ fieldId:'memo', operator:'eq', value:'无对应记录' }] },
    ['memo'], 'stop');
  table.fields[2].buttonSettings.action = { type:'sequence', steps:[
    { type:'branch', branches:[
      { title:'按标题查找', conditions, steps:[
        { type:'addRecord', tableId:'archive', updates:[{ fieldId:'memo', value:'查询前' }] },
        noMatch,
        { type:'addRecord', tableId:'archive', updates:[{ fieldId:'memo', value:'不应执行' }] },
      ] },
      { title:'按分支归档', conditions, steps:[
        { type:'addRecord', tableId:'archive', updates:[{ fieldId:'memo', value:'同级分支' }] },
      ] },
    ] },
    { type:'updateRecord', fieldId:'status', value:'完成' },
  ] };
  const session = createSmartEditorSession({ document:raw });
  const searches = [];
  assert.equal(session.runButton('table', 'first', 'button', { onFind: result => searches.push(result) }), true);
  const [trigger, archive] = session.getDocument().tables;
  assert.deepEqual(archive.records.map(({ values }) => values.memo), ['查询前', '同级分支']);
  assert.equal(trigger.records[0].values.status, '完成');
  assert.deepEqual(searches, [{ tableId:'archive', count:0, stopped:true, stopScope:'branch' }]);
});

test('global button prompt rejects invalid text, dynamic conditions, and references to its output', () => {
  const raw = fixture();
  const settings = raw.tables[0].fields[2].buttonSettings;
  const prompt = { type: 'showGlobalPrompt', text: '字'.repeat(100) };
  settings.action = prompt;
  assert.deepEqual(normalizeSmartDocument(raw).tables[0].fields[2].buttonSettings.action, prompt);
  for (const text of ['', '  \n\t', '字'.repeat(101), '遇到\u0000控制字符']) {
    settings.action = { ...prompt, text };
    assert.throws(() => normalizeSmartDocument(raw), /提示信息/);
  }
  for (const conditions of [[{ fieldId: 'title', operator: 'eq', sourceFieldId: 'status' }], [
    { fieldId: 'button', operator: 'empty' },
  ], [{ fieldId: 'missing', operator: 'empty' }]]) {
    settings.action = { ...prompt, conditions };
    assert.throws(() => normalizeSmartDocument(raw), /提示条件/);
  }
  settings.action = { type: 'sequence', steps: [prompt, {
    type: 'updateRecord', updates: [{ fieldId: 'title', sourceStep: 2, sourceFieldId: 'title' }],
  }] };
  assert.throws(() => normalizeSmartDocument(raw), /来源步骤 2 没有可引用的记录输出/);
  settings.action = { type: 'sequence', steps: [prompt, { type: 'openLink', url: 'https://example.test/' }] };
  assert.throws(() => normalizeSmartDocument(raw), /单独配置/);
});

test('global button prompt conditions follow explicit choice renames and protect referenced options', () => {
  const raw = fixture();
  raw.tables[0].fields[2].buttonSettings.action = {
    type: 'showGlobalPrompt', text: '处理完成', conditions: [{ fieldId: 'status', operator: 'in', value: ['完成'] }],
  };
  const rename = (document, from, to) => applySmartDocumentOperations(document, [{ type: 'field:update', tableId: 'table', fieldId: 'status',
    patch: { options: ['待处理', ...(to ? [to] : [])] }, choiceChanges: [{ from, to }] }]);
  const saved = rename(raw, '完成', '已完成');
  assert.deepEqual(saved.tables[0].fields[2].buttonSettings.action.conditions[0].value, ['已完成']);
  assert.throws(() => rename(saved, '已完成', null), /提示条件.*待删除的选项/);
});

test('published global button prompt schema is available in each local action position', () => {
  const button = getAutomationSchema().$defs.ResourcePatch.properties.smartTable.properties.tables.items.properties.fields.items.properties.buttonSettings;
  const actions = button.properties.action.anyOf;
  const sequence = actions.find(action => action.properties?.type.const === 'sequence').properties.steps;
  const branch = actions.find(action => action.properties?.type.const === 'branch').properties.branches.items.properties.steps;
  const find = list => list.find(action => action.properties?.type.const === 'showGlobalPrompt');
  const prompt = find(actions);
  assert.deepEqual(prompt?.required, ['type', 'text']);
  assert.equal(prompt.properties.text.maxLength, 100);
  assert.ok(!Object.hasOwn(prompt.properties.conditions.items.properties, 'sourceFieldId'));
  for (const list of [sequence.prefixItems[0].anyOf, sequence.items.anyOf, branch.items.anyOf]) {
    assert.deepEqual(find(list), prompt);
  }
});

test('a failing matching path rolls back branches and preceding mutations as one edit', () => {
  const raw = crossTableFixture(), [table, archive] = raw.tables;
  archive.records.push({ id:'unique', values:{memo:'已存在'} });
  const write = value => ({ type:'addRecord', tableId:'archive', updates:[{ fieldId:'memo', value }] });
  const conditions = [{ fieldId:'status', operator:'eq', value:'待处理' }];
  table.fields[2].buttonSettings.action = { type:'sequence', steps:[
    { type:'updateRecord', fieldId:'status', value:'完成' },
    { type:'branch', branches:[{ title:'先加一条', conditions, steps:[write('待新增')] },
      { title:'随后冲突', conditions, steps:[write('已存在')] }] },
  ] };
  const session = createSmartEditorSession({ document:raw });
  const before = session.getDocument();
  assert.throws(() => session.runButton('table','first','button'), /不能重复/);
  assert.deepEqual(session.getDocument(),before);
});

test('button branches keep global step numbers but isolate conditional outputs from sibling and common paths', () => {
  const raw = crossTableFixture(), [table] = raw.tables;
  const conditions = [{ fieldId:'status', operator:'eq', value:'待处理' }];
  const useOutput = { type:'updateRecord', tableId:'archive', scope:{ type:'step', sourceStep:3 },
    updates:[{ fieldId:'count', value:17 }] };
  const branch = { type:'branch', branches:[
    { title:'同一路径', conditions, steps:[{ type:'addRecord', tableId:'archive', updates:[{fieldId:'memo', value:'分支记录'}] },useOutput] },
    { title:'并列路径', conditions, steps:[] },
  ] };
  const link = table.fields[2].buttonSettings;
  link.action = branch;
  const session = createSmartEditorSession({ document:raw });
  session.runButton('table','first','button');
  assert.equal(session.getDocument().tables[1].records[0].values.count,17);
  branch.branches[0].steps.pop();
  branch.branches[1].steps.push(useOutput);
  assert.throws(() => normalizeSmartDocument(raw), /按钮.*来源步骤/);
  branch.branches[1].steps.pop();
  link.action = { type:'sequence', steps:[branch,useOutput] };
  assert.throws(() => normalizeSmartDocument(raw), /按钮.*来源步骤/);
});

test('button icon and purple style round-trip while older buttons can omit the icon', () => {
  const source = normalizeSmartDocument(fixture());
  const original = source.tables[0].fields[2].buttonSettings;
  assert.equal(original.icon, undefined);
  const patch = { ...original, icon: 'calendarCheck', color: 'purple' };
  const doc = applySmartDocumentOperations(source, [{ type: 'field:update', tableId: 'table', fieldId: 'button', patch: { buttonSettings: patch } }]);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(doc))).tables[0].fields[2].buttonSettings, patch);
  assert.match(renderSmartDocument(doc), /data-button-color="purple"[^>]*><svg[^>]*aria-hidden="true"/);
  assert.throws(() => applySmartDocumentOperations(source, [{ type: 'field:update', tableId: 'table', fieldId: 'button',
    patch: { buttonSettings: { ...original, icon: '<img src=x>' } } }]), /按钮图标/);
});

test('a failed button operation leaves pending edits and data intact', () => {
  const doc = fixture();
  doc.tables[0].fields[1].unique = true;
  doc.tables[0].records[1].values.status = '完成';
  const session = createSmartEditorSession({ document: doc });
  session.stage('table', 'first', 'title', '尚未提交');
  assert.throws(() => session.runButton('table', 'first', 'button'), /不能重复/);
  assert.equal(session.getDocument().tables[0].records[0].values.title, '工单甲');
  assert.equal(session.pending()[0].raw, '尚未提交');
});

test('a button follows an explicit choice rename and protects its configured value from deletion', () => {
  const operation = to => ({
    type: 'field:update', tableId: 'table', fieldId: 'status',
    patch: { options: to ? ['待处理', to] : ['待处理'] },
    choiceChanges: [{ from: '完成', to }],
  });
  const renamed = applySmartDocumentOperations(fixture(), [operation('已完成')]);
  assert.equal(renamed.tables[0].fields[2].buttonSettings.action.value, '已完成');
  assert.throws(() => applySmartDocumentOperations(fixture(), [operation(null)]), /按钮.*先调整/);
});

test('a multi-field button updates and undoes the clicked record as one operation', async () => {
  const doc = fixture();
  const table = doc.tables[0];
  table.fields[2].buttonSettings.action = { type: 'updateRecord', updates: [
    { fieldId: 'title', value: '已处理工单' },
    { fieldId: 'status', value: '完成' },
  ] };
  const saves = [];
  const session = createSmartEditorSession({ document: doc, actor: '操作员', onSave: value => { saves.push(value); } });
  session.stage('table', 'first', 'title', '草稿标题');
  assert.equal(session.runButton('table', 'first', 'button'), true);
  const [first, second] = session.getDocument().tables[0].records;
  assert.deepEqual(first.values, { title: '已处理工单', status: '完成', button: null });
  assert.deepEqual(second.values, { title: '工单乙', status: '待处理', button: null });
  assert.deepEqual(first.fieldUpdates.map(update => update.fieldIds), [['title', 'status']]);
  assert.equal(session.runButton('table', 'first', 'button'), false);
  assert.equal(await session.save(), true);
  assert.equal(saves.length, 1);
  assert.deepEqual(saves[0].tables[0].fields[2].buttonSettings.action, table.fields[2].buttonSettings.action);
  assert.equal(session.undo(), true);
  assert.deepEqual(session.getDocument().tables[0].records[0].values, { title: '工单甲', status: '待处理', button: null });
});

test('a multi-field button releases a unique value before the next pending record claims it', () => {
  const doc = fixture();
  const { fields, records } = doc.tables[0];
  fields[1].unique = true;
  fields[1].options.push('处理中');
  fields[2].buttonSettings.action = { type: 'updateRecord', updates: [
    { fieldId: 'title', value: '已分派工单' },
    { fieldId: 'status', value: '处理中' },
  ] };
  records[1].values.status = '完成';
  const session = createSmartEditorSession({ document: doc });
  session.stage('table', 'first', 'title', '草稿标题');
  session.stage('table', 'second', 'status', '待处理');

  assert.equal(session.runButton('table', 'first', 'button'), true);
  assert.deepEqual(session.getDocument().tables[0].records.map(record => record.values), [
    { title: '已分派工单', status: '处理中', button: null },
    { title: '工单乙', status: '待处理', button: null },
  ]);
  assert.deepEqual(session.pending(), []);
});

test('multi-field button validation rejects duplicate or stale fields and keeps an invalid execution atomic', () => {
  const doc = fixture();
  const table = doc.tables[0];
  const updates = [{ fieldId: 'title', value: '已处理工单' }, { fieldId: 'status', value: '完成' }];
  for (const invalid of [
    { type: 'updateRecord', updates: [updates[0], updates[0]] },
    { type: 'updateRecord', updates: [updates[0], { ...updates[1], fieldId: 'missing' }] },
    { type: 'updateRecord', updates, ...updates[0] },
    { type: 'updateRecord', updates: [updates[0], { ...updates[1], value: '未知选项' }] },
  ]) {
    table.fields[2].buttonSettings.action = invalid;
    assert.throws(() => normalizeSmartDocument(doc), /按钮/);
  }
  table.fields[2].buttonSettings.action = { type: 'updateRecord', updates };
  const rename = to => ({ type: 'field:update', tableId: 'table', fieldId: 'status',
    patch: { options: to ? ['待处理', to] : ['待处理'] }, choiceChanges: [{ from: '完成', to }] });
  const renamed = applySmartDocumentOperations(doc, [rename('已完成')]);
  assert.equal(renamed.tables[0].fields[2].buttonSettings.action.updates[1].value, '已完成');
  assert.throws(() => applySmartDocumentOperations(doc, [rename(null)]), /按钮.*先调整/);
  table.fields[1].unique = true;
  table.records[1].values.status = '完成';
  const session = createSmartEditorSession({ document: doc });
  session.stage('table', 'first', 'title', '原草稿');
  assert.throws(() => session.runButton('table', 'first', 'button'), /不能重复/);
  assert.deepEqual(session.getDocument().tables[0].records[0].values, { title: '工单甲', status: '待处理', button: null });
  assert.equal(session.pending()[0].raw, '原草稿');
});
