import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { applySmartDocumentOperations, normalizeSmartDocument } from '../public/core/smart-document.js';
import { collectSmartAutomationChanges, collectSmartAutomationDue, hasSmartAutomationDraftRules,
  hasSmartAutomationDue, hasSmartAutomationWpsSourceWatch, smartAutomationDraftRecipientIds, smartAutomationUnavailableFields } from '../public/core/smart-document-automation-events.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';
import { setSmartRelationSources } from '../public/core/smart-document-relation-sources.js';
import { smartAutomationContactId, smartProjectActorContact } from '../public/smart-document-contact-actor.js';
import { getAutomationSchema } from '../server/automation-api.js';
import { createSmartEditorSession } from '../public/smart-document-editor-state.js';

const identity = { appId: 'test_app', companyId: 'test_company', userId: 'test_user', name: '负责人' };
const recipientId = 'wps:' + createHash('sha256').update(JSON.stringify(['test_app', 'test_company', 'test_user'])).digest('hex');
const recipientIds = new Set([recipientId]);
const now = Date.parse('2026-12-01T00:00:00+08:00');
const field = (id, title, type, extra) => ({ id, title, type, ...extra });
const settings = (trigger, triggerFieldId, extra) => ({ trigger, triggerFieldId, contactFieldId: 'owner', ...extra });

function smartDocument(rule, values = {}) {
  return normalizeSmartDocument({ version: 1, activeTableId: 'tasks', tables: [{
    id: 'tasks', title: '任务',
    fields: [
      field('title', '标题', 'text'), field('done', '完成', 'checkbox'), field('deadline', '到期', 'date'),
      field('owner', '负责人', 'contact', { multipleContacts: true }), field('reviewer', '审核人', 'contact', { multipleContacts: true }),
      field('score', '分数', 'number'),
      field('weighted', '加权', 'formula', { formula: '[score] * 2' }),
      field('reminder', '通知负责人', 'automation', { automationSettings: rule }),
    ],
    records: [{ id: 'task', values: {
      title: '提交', done: false, deadline: '2026-11-30T23:45:42', score: 1,
      owner: [{ id: recipientId, name: '负责人' }, { id: 'ordinary', name: '普通联系人' }], ...values,
    } }],
    views: [{ id: 'grid', title: '视图', type: 'grid', options: {} }],
  }] });
}

const project = smartTable => ({ resources: [{ id: 'task_data', type: 'smartTable', smartTable }] });
const edit = (document, values) => applySmartDocumentOperations(document, [{ type: 'record:update', tableId: 'tasks', recordId: 'task', values }]);
const change = (before, after, opts = { now, recipientIds }) => collectSmartAutomationChanges(project(before), project(after), opts);
const event = (trigger, atMs, sourceId = 'resource:task_data') => ({
  recipientId, trigger, atMs, sourceId, tableId: 'tasks', recordId: 'task', fieldId: 'reminder',
  tableTitle: '任务', fieldTitle: '通知负责人', recordTitle: '提交',
});

test('one content reminder watches several saved values and sends once per assigned recipient', () => {
  const second = { id: 'contact_second', name: '审核人' };
  const watched = settings('updated', 'done', {
    triggerFieldIds: ['done', 'weighted'], contactFieldIds: ['owner', 'reviewer'], enabled: true,
  });
  const before = smartDocument(watched, { reviewer: [{ id: recipientId, name: '负责人' }, second] });
  const opts = { now, recipientIds: [recipientId, second.id] };
  const expected = [event('updated', now), { ...event('updated', now), recipientId: second.id }];
  assert.deepEqual(change(before, edit(before, { score: 2 }), opts), expected);
  assert.deepEqual(change(before, edit(before, { score: 2, done: true }), opts), expected);
  assert.deepEqual(change(before, edit(before, { deadline: '2026-12-02' }), opts), []);
  assert.deepEqual(change(before, edit(before, { done: true, owner: [] }), opts), expected);
  assert.deepEqual(smartAutomationDraftRecipientIds(before, edit(before, { score: 2, done: true }), 'tasks', now),
    [recipientId, 'ordinary', second.id]);
});

test('content changes can watch scoped modification time and editor without reacting to a scope change', () => {
  const input = smartDocument(settings('updated', 'title', { enabled: true }));
  const table = input.tables[0];
  table.fields.at(-1).automationSettings.triggerFieldId = 'last_time';
  table.fields.push(
    field('last_time', '最后修改时间', 'updatedAt', { trackedFieldIds: ['score'] }),
    field('last_person', '最后修改人', 'updatedBy', { trackedFieldIds: ['score'] }),
    field('person_notice', '编辑人变更', 'automation', { automationSettings: settings('updated', 'last_person', { enabled: true }) }),
  );
  const first = { now: '2026-11-29T16:00:00Z', actorContact: { id: 'editor_a', name: '同名成员' } };
  const later = { now: '2026-11-30T16:00:00Z', actorContact: { id: 'editor_b', name: '同名成员' } };
  const update = (document, values, context) => applySmartDocumentOperations(document, [{
    type: 'record:update', tableId: 'tasks', recordId: 'task', values,
  }], context);
  const before = update(normalizeSmartDocument(input), { score: 2 }, first);
  const untracked = update(before, { done: true }, later);
  assert.deepEqual(change(before, untracked), []);
  assert.deepEqual(change(before, update(before, { score: 2 }, later)), []);

  const after = update(untracked, { score: 3 }, later);
  assert.deepEqual(change(untracked, after).map(item => item.fieldId), ['reminder', 'person_notice']);
  assert.deepEqual(smartAutomationDraftRecipientIds(untracked, after, 'tasks', now), [recipientId, 'ordinary']);
  const sameEditor = update(after, { score: 4 }, { ...later, now: '2026-11-30T16:00:01Z' });
  assert.deepEqual(change(after, sameEditor).map(item => item.fieldId), ['reminder']);

  const rescope = applySmartDocumentOperations(before, [{
    type: 'field:update', tableId: 'tasks', fieldId: 'last_time', patch: { trackedFieldIds: ['done'] },
  }]);
  assert.deepEqual(change(before, rescope), []);
});

test('automation enablement is optional and validates booleans in the document and OpenAPI schema', () => {
  for (const extra of [{}, { enabled: true }, { enabled: false }]) {
    const input = settings('checked', 'done', extra);
    assert.deepEqual(smartDocument(input).tables[0].fields.at(-1).automationSettings, input);
  }
  for (const enabled of ['true', 1, null]) {
    assert.throws(() => smartDocument(settings('checked', 'done', { enabled })), /enabled/u);
  }
  const schema = getAutomationSchema().$defs.ResourcePatch.properties.smartTable.properties.tables.items
    .properties.fields.items.properties.automationSettings;
  assert.equal(schema.properties.enabled.type, 'boolean');
  assert.equal(schema.required.includes('enabled'), false);
});

test('server recipient matching uses the same realm-scoped ID as project-session contact values', () => {
  assert.equal(smartAutomationContactId(identity), recipientId);
  assert.deepEqual(smartProjectActorContact({ isShared: true, project: { id: 'test' }, room: {
    authProvider: 'wps', projectId: 'test', wpsIdentity: identity,
  } }), { id: recipientId, name: identity.name });
  assert.notEqual(smartAutomationContactId({ ...identity, companyId: 'other_company' }), recipientId);
});

test('check reminders require an existing false or blank value changing to true and an eligible contact', () => {
  const active = settings('checked', 'done', { enabled: true });
  for (const done of [false, null]) {
    const before = smartDocument(active, { done });
    const after = edit(before, { done: true });
    assert.deepEqual(change(before, after), [event('checked', now)]);
    assert.deepEqual(change(before, after, { now, recipientIds: [recipientId] }), [event('checked', now)]);
    assert.deepEqual(change(before, after, { now }), []);
    assert.deepEqual(change(before, after, { now, recipientIds: new Set() }), []);
    assert.deepEqual(change(after, before), []);
    assert.deepEqual(change(after, edit(after, { score: 2 })), []);
  }
  const before = smartDocument(active);
  const after = applySmartDocumentOperations(before, [{ type: 'record:add', tableId: 'tasks', record: {
    id: 'new', values: { done: true, owner: [{ id: recipientId }] },
  } }]);
  assert.deepEqual(change(before, after), []);
});

test('adding, enabling or reconfiguring a rule does not send an event for that commit', () => {
  const disabled = smartDocument(settings('checked', 'done'));
  const enabled = smartDocument(settings('checked', 'done', { enabled: true }), { done: true });
  assert.deepEqual(change(disabled, edit(disabled, { done: true })), []);
  assert.deepEqual(change(disabled, enabled), []);
  const noRule = structuredClone(disabled);
  noRule.tables[0].fields.pop();
  delete noRule.tables[0].records[0].values.reminder;
  assert.deepEqual(change(noRule, enabled), []);
  const configured = smartDocument(settings('updated', 'score', { enabled: true }), { score: 2 });
  assert.deepEqual(change(enabled, configured), []);
});

test('content-change reminders read persistent trigger data and apply conditions and contacts from the new projection', () => {
  const rule = settings('updated', 'title', { enabled: true, conditions: [{ fieldId: 'weighted', operator: 'gte', value: 4 }] });
  const before = smartDocument(rule, { owner: [{ id: 'ordinary' }] });
  const after = edit(before, { title: '提交新版', score: 2, owner: [{ id: recipientId }] });
  assert.deepEqual(change(before, after), [{ ...event('updated', now), recordTitle: '提交新版' }]);
  assert.deepEqual(change(before, edit(before, { title: '提交新版', owner: [{ id: recipientId }] })), []);
  assert.deepEqual(change(before, edit(before, { score: 2, owner: [{ id: recipientId }] })), []);
  assert.deepEqual(change(before, edit(before, { title: '提交新版', score: 2 })), []);
  const structuredRule = settings('updated', 'owner', { enabled: true });
  assert.deepEqual(change(smartDocument(structuredRule), smartDocument(structuredRule)), []);
});

test('content-change reminders compare formula results and apply the saved condition and recipient scope', () => {
  const rule = settings('updated', 'weighted', { enabled: true, conditions: [{ fieldId: 'weighted', operator: 'gte', value: 4 }] });
  const before = smartDocument(rule);
  const after = edit(before, { score: 2 });
  assert.deepEqual(change(before, after), [event('updated', now)]);
  assert.deepEqual(change(before, after, { now, recipientIds: ['someone_else'] }), []);
  assert.deepEqual(change(before, edit(before, { title: '只改标题' })), []);
  assert.deepEqual(change(after, before), []);
  assert.deepEqual(change(after, edit(after, { score: 2 })), []);

  const disabled = smartDocument({ ...rule, enabled: false });
  assert.deepEqual(change(disabled, after), []);
  const newRow = applySmartDocumentOperations(before, [{ type: 'record:add', tableId: 'tasks', record: {
    id: 'new_task', values: { title: '新任务', score: 2, owner: [{ id: recipientId }] },
  } }]);
  assert.deepEqual(change(before, newRow), []);
});

test('content-change reminders compare calculated intervals and use the same time for both countdown snapshots', () => {
  const draft = smartDocument(settings('updated', 'deadline', { enabled: true }));
  const table = draft.tables[0];
  table.fields.push(
    field('start', '起始日', 'date'),
    field('duration', '时间间隔', 'dateInterval', { dateIntervalSettings: { startFieldId: 'start', endFieldId: 'deadline' } }),
    field('remaining', '倒计时', 'countdown', { transformSettings: { sourceFieldId: 'deadline' } }),
  );
  table.records[0].values.start = '2026-11-29';
  table.fields.find(({ id }) => id === 'reminder').automationSettings = settings('updated', 'duration', { enabled: true });
  const before = normalizeSmartDocument(draft);
  const shifted = edit(before, { start: '2026-11-28', deadline: '2026-11-29T23:45:42' });
  assert.deepEqual(change(before, shifted), [], 'shifting both dates by the same amount keeps the interval');
  const lengthened = edit(before, { deadline: '2026-12-01T23:45:42' });
  assert.deepEqual(change(before, lengthened), [event('updated', now)]);
  assert.deepEqual(smartAutomationDraftRecipientIds(before, lengthened, 'tasks', now), [recipientId, 'ordinary']);

  table.fields.find(({ id }) => id === 'reminder').automationSettings = settings('updated', 'remaining', { enabled: true });
  const countdown = normalizeSmartDocument(draft);
  const followingDay = now + 86400000;
  assert.deepEqual(change(countdown, edit(countdown, { title: '次日编辑' }), { now: followingDay, recipientIds }), []);
  assert.deepEqual(change(countdown, edit(countdown, { deadline: '2026-12-02' }), { now: followingDay, recipientIds }),
    [event('updated', followingDay)]);
});

test('text replacement reminders skip cross-document links and conditions that depend on them', () => {
  const draft = smartDocument(settings('updated', 'deadline', { enabled: true }));
  const table = draft.tables[0];
  table.fields.push(
    field('outside', '外部资料', 'recordLink', { recordLinkSettings: { tableId: 'stock', sourceResourceId: 'remote', multiple: true } }),
    field('remoteText', '外部资料标题', 'textReplace', { transformSettings: { sourceFieldId: 'outside', searchText: '草稿' } }),
    field('localText', '当前任务标题', 'textReplace', { transformSettings: { sourceFieldId: 'title', searchText: '草稿' } }),
  );
  table.records[0].values.outside = ['external'];
  const reminder = table.fields.find(({ id }) => id === 'reminder');
  reminder.automationSettings = settings('updated', 'remoteText', { enabled: true });
  const external = normalizeSmartDocument(draft);
  assert.equal(hasSmartAutomationDraftRules(external, 'tasks'), false);
  assert.deepEqual(change(external, edit(external, { outside: [] })), []);

  reminder.automationSettings = settings('updated', 'localText', {
    enabled: true, conditions: [{ fieldId: 'remoteText', operator: 'empty' }],
  });
  const condition = normalizeSmartDocument(draft);
  assert.equal(hasSmartAutomationDraftRules(condition, 'tasks'), false);
  assert.deepEqual(change(condition, edit(condition, { title: '完成' })), []);
});

test('a watched formula recalculates after another table changes and compares both snapshots at the same time', () => {
  const draft = smartDocument(settings('updated', 'weighted', { enabled: true }));
  draft.tables[0].fields.find(({ id }) => id === 'weighted').formula = 'SUM(stock![quantity]) + TODAY()';
  draft.tables.push({ id: 'stock', title: '库存', fields: [field('quantity', '数量', 'number')],
    records: [{ id: 'item', values: { quantity: 3 } }], views: [{ id: 'grid', title: '视图', type: 'grid', options: {} }],
  });
  const before = normalizeSmartDocument(draft);
  const changed = applySmartDocumentOperations(before, [{ type: 'record:update', tableId: 'stock', recordId: 'item', values: { quantity: 4 } }]);
  const after = { ...changed, tables: [before.tables[0], changed.tables[1]] };
  assert.deepEqual(change(before, after), [event('updated', now)]);
  const removed = applySmartDocumentOperations(after, [{ type: 'record:remove', tableId: 'stock', recordId: 'item' }]);
  assert.deepEqual(change(after, removed), [event('updated', now)]);
  const unchanged = { ...after, activeTableId: 'stock' };
  assert.deepEqual(change(after, unchanged, { now: now + 86400000, recipientIds }), []);
});

function watchedAutomaticLink({ conditions, viewId, sourceResourceId } = {}) {
  const draft = smartDocument(settings('checked', 'done', { enabled:true }));
  const task = draft.tables[0];
  task.fields.push(field('match', '自动关联库存', 'recordLink', { recordLinkSettings: {
    tableId:'stock', mode:'automatic', multiple:true, rules:[{ currentFieldId:'score', targetFieldId:'quantity' }],
    ...(viewId ? { viewId } : {}), ...(sourceResourceId ? { sourceResourceId } : {}),
  } }));
  task.fields.find(field => field.id === 'reminder').automationSettings = settings('updated', 'match', {
    enabled:true, ...(conditions ? { conditions } : {}),
  });
  draft.tables.push({ id:'stock', title:'库存', fields:[
    field('title', '名称', 'text'), field('quantity', '数量', 'number'), field('available', '可用', 'checkbox'),
    field('assignee', '登记人', 'contact'),
  ], records:[{ id:'item', values:{ title:'物料一', quantity:2, available:true } }],
  views:[{ id:'grid', title:'视图', type:'grid', options:{ filters:[{ fieldId:'available', operator:'eq', value:true }] } }],
  });
  return normalizeSmartDocument(draft);
}

const matchValue = document => projectSmartTable(document).records[0].values.match;
const stockUpdate = (document, values, recordId = 'item') => applySmartDocumentOperations(document, [
  { type:'record:update', tableId:'stock', recordId, values },
]);

test('automatic association result changes notify from owner edits and local target edits, adds and removals', () => {
  const before = watchedAutomaticLink({ viewId:'grid' });
  const after = stockUpdate(before, { quantity:1 });
  assert.deepEqual([matchValue(before), matchValue(after)], [null, ['item']]);
  assert.deepEqual([before, after].map(value => value.tables[0].records[0].values.match), [null, null]);
  const notice = event('updated', now);
  assert.equal(hasSmartAutomationDraftRules(before, 'stock'), true);
  assert.deepEqual(smartAutomationDraftRecipientIds(before, after, 'stock', now), [recipientId, 'ordinary']);
  assert.deepEqual(change(before, after), [notice]);
  assert.deepEqual(change(before, edit(before, { score:2 })), [notice]);
  assert.deepEqual(change(after, stockUpdate(after, { title:'物料新名称' })), []);
  assert.deepEqual(change(after, normalizeSmartDocument(structuredClone(after))), []);

  const added = applySmartDocumentOperations(after, [
    { type:'record:add', tableId:'stock', record:{ id:'next', values:{ title:'物料二', quantity:1, available:true } } },
  ]);
  assert.deepEqual(matchValue(added), ['item','next']);
  assert.deepEqual(change(after, added), [notice]);
  const removed = applySmartDocumentOperations(added, [{ type:'record:remove', tableId:'stock', recordId:'item' }]);
  assert.deepEqual(matchValue(removed), ['next']);
  assert.deepEqual(change(added, removed), [notice]);
  const hidden = stockUpdate(removed, { available:false }, 'next');
  assert.equal(matchValue(hidden), null);
  assert.deepEqual(change(removed, hidden), [notice]);

  const disabled = structuredClone(before);
  disabled.tables[0].fields.find(field => field.id === 'reminder').automationSettings.enabled = false;
  assert.deepEqual(change(normalizeSmartDocument(disabled), after), []);
});

test('automatic association notices honor the current row conditions and recipient scope', () => {
  const before = watchedAutomaticLink({ conditions:[
    { fieldId:'match', operator:'notEmpty' }, { fieldId:'done', operator:'eq', value:true },
  ] });
  const matched = stockUpdate(before, { quantity:1 });
  assert.deepEqual(change(before, matched), []);
  const complete = edit(before, { done:true });
  const after = stockUpdate(complete, { quantity:1 });
  assert.deepEqual(change(complete, after), [event('updated', now)]);
  assert.deepEqual(change(complete, after, { now, recipientIds:['unknown'] }), []);
  assert.deepEqual(change(after, complete), []);
});

test('missing and viewer-dependent automatic source scopes suppress notices in either direction', () => {
  const before = stockUpdate(watchedAutomaticLink({ viewId:'grid' }), { quantity:1 });
  const missing = structuredClone(before);
  missing.tables[1].views[0].id = 'new';
  const viewer = structuredClone(before);
  viewer.tables[1].views[0].options.filters.push({ fieldId:'assignee', operator:'in', value:{ currentViewer:true } });
  for (const draft of [missing, viewer]) {
    const after = normalizeSmartDocument(draft);
    assert.deepEqual([matchValue(before), matchValue(after)], [['item'], null]);
    assert.equal(hasSmartAutomationDraftRules(after, 'stock'), false);
    assert.deepEqual(change(before, after), []);
    assert.deepEqual(change(after, before), []);
    assert.deepEqual(smartAutomationDraftRecipientIds(before, after, 'stock', now), []);
  }
  const deleted = applySmartDocumentOperations(before, [{ type:'table:remove', tableId:'stock' }]);
  assert.deepEqual(change(before, deleted), []);
  assert.deepEqual(change(deleted, before), []);

  const manual = applySmartDocumentOperations(before, [{ type:'field:update', tableId:'tasks', fieldId:'match',
    patch:{ recordLinkSettings:{ tableId:'stock', multiple:true } } },
  { type:'record:update', tableId:'tasks', recordId:'task', values:{ match:['item'] } }]);
  assert.deepEqual(change(before, manual), []);
  assert.deepEqual(change(manual, before), []);
});

test('automatic association notices ignore external runtime links, their dependencies and conditions', () => {
  const example = watchedAutomaticLink();
  const remote = normalizeSmartDocument({ version:1, activeTableId:'stock', tables:[example.tables[1]] });
  const updatedRemote = stockUpdate(remote, { quantity:1 });
  const externalDoc = watchedAutomaticLink({ sourceResourceId:'remote' });
  const externalBefore = setSmartRelationSources(structuredClone(externalDoc), id => id === 'remote' ? remote : undefined);
  const externalAfter = setSmartRelationSources(structuredClone(externalDoc), id => id === 'remote' ? updatedRemote : undefined);
  assert.deepEqual([matchValue(externalBefore), matchValue(externalAfter)], [null, ['item']]);
  assert.deepEqual(change(externalBefore, externalAfter), []);

  const [owner, stock] = example.tables;
  stock.fields.push(
    field('foreign', '外部货品', 'recordLink', { recordLinkSettings:{ tableId:'stock', sourceResourceId:'remote', multiple:true } }),
    field('outside', '外部数量', 'lookup', { lookupSettings:{ source:'relation', linkFieldId:'foreign', targetFieldId:'quantity', aggregation:'Sum' } }),
    field('key', '使用目录的数量', 'formula', { formula:'IF([@outside]>0,0,[@quantity])' }),
  );
  stock.records[0].values.foreign = ['item'];
  owner.fields.find(field => field.id === 'match').recordLinkSettings.rules[0].targetFieldId = 'key';
  const before = normalizeSmartDocument(example);
  const after = stockUpdate(before, { quantity:1 });
  assert.deepEqual([matchValue(before), matchValue(after)], [null, ['item']]);
  assert.equal(hasSmartAutomationDraftRules(before, 'stock'), false);
  assert.deepEqual(change(before, after), []);

  const conditional = normalizeSmartDocument(watchedAutomaticLink());
  conditional.tables[0].fields.push(
    field('foreign', '外部货品', 'recordLink', { recordLinkSettings:{ tableId:'stock', sourceResourceId:'remote', multiple:true } }),
    field('outside', '外部名称', 'lookup', { lookupSettings:{ source:'relation', linkFieldId:'foreign', targetFieldId:'title', aggregation:'Origin' } }),
  );
  conditional.tables[0].records[0].values.foreign = ['item'];
  conditional.tables[0].fields.find(field => field.id === 'reminder').automationSettings.conditions = [{ fieldId:'outside', operator:'empty' }];
  const conditionBefore = normalizeSmartDocument(conditional);
  const conditionAfter = stockUpdate(conditionBefore, { quantity:1 });
  assert.equal(hasSmartAutomationDraftRules(conditionBefore, 'stock'), false);
  assert.deepEqual(change(conditionBefore, conditionAfter), []);
});

function watchedLookups() {
  const doc = smartDocument(settings('updated', 'score', { enabled: true }));
  const tasks = doc.tables[0];
  tasks.fields.at(-1).automationSettings.triggerFieldId = 'quote';
  tasks.fields.push(
    field('goods', '货品', 'recordLink', { recordLinkSettings: { tableId: 'stock', multiple: true } }),
    field('quote', '报价引用', 'lookup', { lookupSettings: {
      source: 'relation', linkFieldId: 'goods', targetFieldId: 'retail', aggregation: 'Origin',
    } }),
    field('total', '有效总价', 'statistic', { lookupSettings: {
      source: 'match', tableId: 'stock', targetFieldId: 'price', aggregation: 'Sum',
      rules: [{ targetFieldId: 'included', operator: 'eq', value: true }],
    } }),
    field('total_reminder', '总价变更提醒', 'automation', { automationSettings: settings('updated', 'total', { enabled: true }) }),
  );
  tasks.records[0].values.goods = ['item'];
  doc.tables.push({
    id: 'stock', title: '库存',
    fields: [
      field('price', '单价', 'number'), field('included', '计入', 'checkbox'),
      field('retail', '报价', 'formula', { formula: '[@price]*2' }),
    ],
    records: [{ id: 'item', values: { price: 12, included: true } }],
    views: [{ id: 'grid', title: '表格', type: 'grid' }],
  });
  return normalizeSmartDocument(doc);
}

test('content-change reminders watch local lookup and statistic results across source operations', () => {
  const before = watchedLookups();
  const after = applySmartDocumentOperations(before, [
    { type: 'record:update', tableId: 'stock', recordId: 'item', values: { price: 18 } },
  ]);
  const values = document => {
    const { quote, total } = projectSmartTable(document).records[0].values;
    return [quote, total];
  };
  const quoteNotice = event('updated', now);
  const totalNotice = { ...quoteNotice, fieldId: 'total_reminder', fieldTitle: '总价变更提醒' };
  assert.deepEqual(values(before), [[24], 12]);
  assert.deepEqual(values(after), [[36], 18]);
  assert.equal(hasSmartAutomationDraftRules(before, 'stock'), true);
  assert.deepEqual(smartAutomationDraftRecipientIds(before, after, 'stock', now), [recipientId, 'ordinary']);
  assert.deepEqual(change(before, after), [quoteNotice, totalNotice]);

  const added = applySmartDocumentOperations(after, [
    { type: 'record:add', tableId: 'stock', record: { id: 'second', values: { price: 2, included: true } } },
  ]);
  assert.deepEqual(values(added), [[36], 20]);
  assert.deepEqual(change(after, added), [totalNotice]);
  const removed = applySmartDocumentOperations(added, [
    { type: 'record:remove', tableId: 'stock', recordId: 'item' },
  ]);
  assert.deepEqual(values(removed), [[], 2]);
  assert.deepEqual(change(added, removed), [quoteNotice, totalNotice]);
  assert.deepEqual(change(removed, normalizeSmartDocument(structuredClone(removed))), []);
  assert.deepEqual(change(after, edit(after, { title: '只改标题' })), []);

  const disabled = structuredClone(before);
  for (const item of disabled.tables[0].fields.filter(field => field.type === 'automation')) {
    item.automationSettings.enabled = false;
  }
  assert.deepEqual(change(normalizeSmartDocument(disabled), after), []);
});

test('external lookup settings are outside saved local content-change projection', () => {
  const document = watchedLookups();
  const owner = document.tables[0];
  owner.fields = owner.fields.filter(field => !['total', 'total_reminder'].includes(field.id));
  delete owner.records[0].values.total;
  delete owner.records[0].values.total_reminder;
  owner.fields.find(field => field.id === 'goods').recordLinkSettings.sourceResourceId = 'remote-catalog';
  const before = normalizeSmartDocument(document);
  const after = applySmartDocumentOperations(before, [
    { type: 'record:update', tableId: 'stock', recordId: 'item', values: { price: 18 } },
  ]);
  assert.equal(hasSmartAutomationDraftRules(before, 'stock'), false);
  assert.deepEqual(smartAutomationDraftRecipientIds(before, after, 'stock', now), []);
  assert.deepEqual(change(before, after), []);
});

test('lookup change reminders skip external dependencies reached through local filters and formulas', () => {
  const document = watchedLookups();
  const [owner, stock] = document.tables;
  stock.fields.push(
    field('foreign', '外部货品', 'recordLink', { recordLinkSettings: { tableId:'catalog', sourceResourceId:'remote', multiple:true } }),
    field('external', '外部品名', 'lookup', { lookupSettings: {
      source:'relation', linkFieldId:'foreign', targetFieldId:'name', aggregation:'Origin',
    } }),
    field('statusPrice', '预备报价', 'formula', { formula:'IF(LEN(CONCAT([@external]))=0,[@price],0)' }),
  );
  stock.records[0].values.foreign = ['r1'];
  owner.fields.find(field => field.id === 'total').lookupSettings.rules = [{ targetFieldId:'external', operator:'empty' }];
  owner.fields.push(
    field('prepared', '预备总价', 'statistic', { lookupSettings: {
      source:'match', tableId:'stock', targetFieldId:'statusPrice', aggregation:'Sum', rules:[],
    } }),
    field('prepared_reminder', '预备总价变更', 'automation', { automationSettings: settings('updated', 'prepared', { enabled:true }) }),
    field('conditional_reminder', '条件报价变更', 'automation', { automationSettings: settings('updated', 'quote', { enabled:true,
      conditions: [{ fieldId:'prepared', operator:'gt', value:0 }],
    }) }),
  );
  const remote = normalizeSmartDocument({ version:1, activeTableId:'catalog', tables:[{
    id:'catalog', title:'外部目录', fields:[field('name', '品名', 'text')],
    records:[{ id:'r1', values:{ name:'已有' } }], views:[{ id:'grid', title:'表格', type:'grid' }],
  }] });
  const resolve = id => id === 'remote' ? remote : undefined;
  const before = setSmartRelationSources(normalizeSmartDocument(document), resolve);
  const after = setSmartRelationSources(applySmartDocumentOperations(before, [
    { type:'record:update', tableId:'stock', recordId:'item', values:{ price:18 } },
  ]), resolve);
  const resultValues = [before, after].map(input => {
    const { quote, total, prepared } = projectSmartTable(input).records[0].values;
    return [quote, total, prepared];
  });
  assert.deepEqual(resultValues, [[[24],0,0], [[36],0,0]]);
  assert.deepEqual(change(before, after), [event('updated', now)]);
});

test('editing the active source table previews dependent formula reminders from other tables', async () => {
  const document = smartDocument(settings('updated', 'weighted', { enabled: true }));
  const tasks = document.tables[0];
  tasks.fields.find(({ id }) => id === 'weighted').formula = 'SUM(stock![quantity])';
  tasks.fields.push(field('other_owner', '其他负责人', 'contact'),
    field('title_reminder', '标题变更提醒', 'automation', { automationSettings: {
      trigger: 'updated', triggerFieldId: 'title', contactFieldId: 'other_owner', enabled: true,
    } }));
  tasks.records[0].values.other_owner = [{ id: 'other_owner' }];
  document.tables.push({ id: 'stock', title: '库存', fields: [field('quantity', '数量', 'number')],
    records: [{ id: 'item', values: { quantity: 3 } }], views: [{ id: 'grid', title: '视图', type: 'grid', options: {} }],
  });
  document.activeTableId = 'stock';
  const editor = createSmartEditorSession({ document });
  editor.stage('tasks', 'task', 'title', '变更标题');
  assert.deepEqual(editor.pendingAutomationRecipients('stock', now), []);
  editor.stage('stock', 'item', 'quantity', '4');
  assert.deepEqual(editor.pendingAutomationRecipients('stock', now), [recipientId, 'ordinary']);
  assert.deepEqual(editor.pendingAutomationRecipients('missing', now), []);
  await editor.flush();
  assert.deepEqual(change(document, editor.getDocument(), { now, recipientIds: [recipientId, 'other_owner'] }), [
    { ...event('updated', now), recordTitle: '变更标题' },
    { ...event('updated', now), recipientId: 'other_owner', recordTitle: '变更标题', fieldId: 'title_reminder', fieldTitle: '标题变更提醒' },
  ]);
});

test('due reminders honor the Shanghai second and signed offset with an exclusive lower boundary', () => {
  const due = Date.parse('2026-12-01T00:00:42+08:00');
  const active = settings('dueDate', 'deadline', { enabled: true, offsetSeconds: 900,
    conditions: [{ fieldId: 'weighted', operator: 'eq', value: 4 }],
  });
  const eligible = project(smartDocument(active, { score: 2 }));
  assert.equal(hasSmartAutomationDue(eligible), true);
  const scan = (data, after, through) => collectSmartAutomationDue(data, { after, through, recipientIds });
  assert.deepEqual(scan(eligible, due - 1, due), [event('dueDate', due)]);
  assert.deepEqual(scan(eligible, due - 1, due - 1), []);
  assert.deepEqual(scan(eligible, due, due + 1), []);
  assert.deepEqual(scan(project(smartDocument(active)), due - 1, due), []);
  const disabled = project(smartDocument({ ...active, enabled: false }, { score: 2 }));
  assert.equal(hasSmartAutomationDue(disabled), false);
  assert.deepEqual(scan(disabled, due - 1, due), []);
  const midnight = settings('dueDate', 'deadline', { enabled: true });
  assert.deepEqual(scan(project(smartDocument(midnight, { deadline: '2026-12-01' })), now - 1, now), [event('dueDate', now)]);
  const fixed = settings('dueDate', 'deadline', { enabled: true, executeTime: 42, offsetSeconds: -42 });
  assert.deepEqual(scan(project(smartDocument(fixed, { deadline: '2026-12-01T11:22:33' })), now - 1, now), [event('dueDate', now)]);
});

function taskWithUnavailableCondition(trigger, triggerFieldId, conditionFieldId) {
  const document = smartDocument(settings('dueDate', 'deadline'), { deadline: '2026-12-01' });
  const table = document.tables[0];
  table.fields.at(-1).automationSettings = settings(trigger, triggerFieldId, {
    enabled: true,
    ...(conditionFieldId ? { conditions: [{ fieldId: conditionFieldId, operator: 'empty' }] } : {}),
  });
  table.fields.push(
    field('foreign', '外部货品', 'recordLink', { recordLinkSettings: { tableId: 'catalog', sourceResourceId: 'remote', multiple: true } }),
    field('outside', '外部品名', 'lookup', { lookupSettings: {
      source: 'relation', linkFieldId: 'foreign', targetFieldId: 'name', aggregation: 'Origin',
    } }),
    field('fallback', '按外部资料计算', 'formula', { formula: 'IF(LEN(CONCAT([@outside]))=0,[@score],0)' }),
    field('note', '本表备注', 'text'),
  );
  table.records[0].values.foreign = ['item'];
  return normalizeSmartDocument(document);
}

test('due reminders distinguish unavailable lookup data from a genuinely empty field', () => {
  const scan = document => collectSmartAutomationDue(project(document), { after: now - 1, through: now, recipientIds });
  assert.deepEqual(scan(taskWithUnavailableCondition('dueDate', 'deadline', 'note')), [event('dueDate', now)]);
  assert.deepEqual(scan(taskWithUnavailableCondition('dueDate', 'deadline', 'outside')), []);
});

test('content-change reminders on ordinary fields do not treat unavailable lookup conditions as empty', () => {
  const available = taskWithUnavailableCondition('updated', 'title', 'note');
  assert.equal(hasSmartAutomationDraftRules(available, 'tasks'), true);
  assert.deepEqual(change(available, edit(available, { title: '新版' })),
    [{ ...event('updated', now), recordTitle: '新版' }]);
  const before = taskWithUnavailableCondition('updated', 'title', 'outside');
  const after = edit(before, { title: '新版' });
  assert.deepEqual(change(before, after), []);
  assert.deepEqual(smartAutomationDraftRecipientIds(before, after, 'tasks', now), []);
  assert.equal(hasSmartAutomationDraftRules(before, 'tasks'), false);
});

test('a committed source document update notifies dependent records in the same project', () => {
  const dependent = taskWithUnavailableCondition('updated', 'outside');
  const catalog = normalizeSmartDocument({ version:1, activeTableId:'catalog', tables:[{
    id:'catalog', title:'目录', fields:[field('name', '品名', 'text')],
    records:[{ id:'item', values:{ name:'旧名称' } }], views:[{ id:'grid', title:'表格', type:'grid' }],
  }] });
  const renamed = applySmartDocumentOperations(catalog, [
    { type:'record:update', tableId:'catalog', recordId:'item', values:{ name:'新名称' } },
  ]);
  const withSource = smartTable => ({ resources:[...project(dependent).resources, {id:'remote', type:'smartTable', smartTable}] });
  const collect = (before, after) => collectSmartAutomationChanges(before, after, { now, recipientIds });
  assert.deepEqual(collect(withSource(catalog), withSource(renamed)), [event('updated', now)]);
  assert.deepEqual(collect(withSource(renamed), withSource(renamed)), []);
  assert.deepEqual(collect(withSource(renamed), project(dependent)), []);
  assert.deepEqual(collect(project(dependent), withSource(renamed)), []);

  const input = structuredClone(dependent);
  input.tables[0].fields.find(item => item.id === 'reminder').automationSettings.triggerFieldId = 'display_name';
  input.tables[0].fields.push(field('display_name', '显示名称', 'textReplace', {
    transformSettings: { sourceFieldId:'foreign', searchText:'名称', replacementText:'商品' },
  }));
  const withLinkedTitles = smartTable => ({ resources:[
    ...project(normalizeSmartDocument(input)).resources, { id:'remote', type:'smartTable', smartTable },
  ] });
  assert.deepEqual(collect(withLinkedTitles(catalog), withLinkedTitles(renamed)), [event('updated', now)]);

  const scheduled = taskWithUnavailableCondition('dueDate', 'deadline', 'outside');
  const scan = source => collectSmartAutomationDue({ resources:[...project(scheduled).resources, {
    id:'remote', type:'smartTable', smartTable:source,
  }] }, { after:now - 1, through:now, recipientIds });
  const cleared = applySmartDocumentOperations(catalog, [
    { type:'record:update', tableId:'catalog', recordId:'item', values:{ name:null } },
  ]);
  assert.deepEqual(scan(catalog), []);
  assert.deepEqual(scan(cleared), [event('dueDate', now)]);
  assert.equal(smartAutomationUnavailableFields(scheduled, scheduled.tables[0]).get('reminder')?.has('outside'), true);
  setSmartRelationSources(scheduled, id => id === 'remote' ? cleared : undefined);
  assert.equal(smartAutomationUnavailableFields(scheduled, scheduled.tables[0]).has('reminder'), false);
});

test('cloud lookup data only clears unavailable status for a rule with a supported cloud trigger', () => {
  const draft = taskWithUnavailableCondition('updated', 'outside', 'outside');
  const wpsSource = { driveId:'test_drive', fileId:'test_file' };
  const inputTable = draft.tables[0];
  inputTable.fields.find(item => item.id === 'foreign').recordLinkSettings = { tableId:'catalog', multiple:true, wpsSource };
  inputTable.fields.push(
    field('cloud_text', '引用文本', 'formula', { formula:'CONCAT([@outside])' }),
    field('cloud_length', '引用文本的长度', 'formula', { formula:'LEN([@cloud_text])' }),
    field('formula_notice', '公式结果变更提醒', 'automation', { automationSettings:settings('updated', 'cloud_length', { enabled:true }) }),
    field('local_notice', '按本表更新提醒', 'automation', { automationSettings:settings('updated', 'title', {
      enabled:true, conditions:[{ fieldId:'outside', operator:'empty' }],
    }) }),
    field('duedate_notice', '到期提醒', 'automation', { automationSettings:settings('dueDate', 'deadline', {
      enabled:true, conditions:[{ fieldId:'outside', operator:'empty' }],
    }) }),
  );
  const document = normalizeSmartDocument(draft);
  const table = document.tables[0];
  const unavailable = () => smartAutomationUnavailableFields(document, table);
  const formulaOnly = { ...document, tables:[{ ...table,
    fields:table.fields.filter(item => item.type !== 'automation' || item.id === 'formula_notice'),
  }] };
  const sourceId = table.fields.find(item => item.id === 'foreign').recordLinkSettings.sourceResourceId;
  const cloud = normalizeSmartDocument({ version:1, activeTableId:'catalog', tables:[{
    id:'catalog', title:'货品', fields:[field('name', '品名', 'text')],
    records:[], views:[{ id:'grid', title:'表格', type:'grid' }],
  }] });

  assert.deepEqual(unavailable().get('reminder'), new Set(['outside']));
  assert.deepEqual(unavailable().get('formula_notice'), new Set(['cloud_length']));
  assert.equal(hasSmartAutomationWpsSourceWatch(project(formulaOnly), sourceId), true);
  setSmartRelationSources(document, undefined, (_, reference) => {
    assert.deepEqual(reference, wpsSource);
    return cloud;
  });
  assert.equal(unavailable().has('reminder'), false);
  assert.equal(unavailable().has('formula_notice'), false);
  assert.deepEqual(unavailable().get('local_notice'), new Set(['outside']));
  assert.deepEqual(unavailable().get('duedate_notice'), new Set(['outside']));
});

test('formula change reminders honor conditions depending on unavailable records', () => {
  for (const [fieldId, condition] of [['fallback', 'outside'], ['weighted', 'outside'], ['weighted', 'fallback']]) {
    const before = taskWithUnavailableCondition('updated', fieldId, condition);
    const after = edit(before, { score: 2 });
    assert.deepEqual(change(before, after), [], fieldId);
    assert.deepEqual(smartAutomationDraftRecipientIds(before, after, 'tasks', now), [], fieldId);
    assert.equal(hasSmartAutomationDraftRules(before, 'tasks'), false, fieldId);
  }
});

test('changes to a WPS-dependent formula fallback do not promise or emit a reminder on save', () => {
  const draft = taskWithUnavailableCondition('updated', 'fallback');
  const table = draft.tables[0];
  table.fields.find(item => item.id === 'reminder').automationSettings.triggerFieldId = 'fallback_chain';
  table.fields.find(item => item.id === 'foreign').recordLinkSettings = {
    tableId:'catalog', multiple:true, wpsSource:{ driveId:'test_drive', fileId:'test_file' },
  };
  table.fields.push(field('fallback_chain', '结果分数', 'formula', { formula:'[@fallback]*2' }));
  const before = normalizeSmartDocument(draft);
  const after = edit(before, { score:2 });
  assert.deepEqual([before, after].map(doc => projectSmartTable(doc).records[0].values.fallback_chain), [2, 4]);
  assert.deepEqual(smartAutomationUnavailableFields(after, after.tables[0]).get('reminder'), new Set(['fallback_chain']));
  assert.deepEqual(change(before, after), []);
  assert.deepEqual(smartAutomationDraftRecipientIds(before, after, 'tasks', now), []);
  assert.equal(hasSmartAutomationDraftRules(before, 'tasks'), false);
});

test('shared references yield only their canonical event and distinct inline blocks keep distinct source IDs', () => {
  const smartTable = smartDocument(settings('dueDate', 'deadline', { enabled: true }), { deadline: '2026-12-01' });
  const hydrated = { id: 'shared', type: 'smartTable', resourceId: 'task_data', smartTable };
  const inline = { id: 'inline_table', type: 'smartTable', smartTable };
  const data = {
    ...project(smartTable),
    home: { modules: [{ id: 'share_module', type: 'content', block: hydrated }, { id: 'panel', type: 'content', block: inline }] },
    pages: [
      { id: 'standalone', kind: 'smartTable', resourceId: 'task_data', blocks: [] },
      { id: 'notes', blocks: [hydrated, inline] },
      { id: 'archived', archived: true, blocks: [inline] },
    ],
  };
  const due = collectSmartAutomationDue(data, { after: now - 1, through: now, recipientIds });
  assert.deepEqual(due.map(({ sourceId }) => sourceId).sort(), ['home:panel:inline_table', 'page:notes:inline_table', 'resource:task_data']);
});

test('editor plans automation recipients from valid existing-record drafts without saving', async () => {
  const rule = settings('updated', 'title', { enabled: true, conditions: [{ fieldId: 'weighted', operator: 'gte', value: 4 }] });
  const saved = smartDocument(rule, { owner: [{ id: recipientId }] });
  let release, calls = 0;
  const editor = createSmartEditorSession({ document: saved, onSave: async () => {
    calls++;
    await new Promise(resolve => { release = resolve; });
  } });
  const pending = (tableId = 'tasks') => editor.pendingAutomationRecipients(tableId, now);
  assert.deepEqual(pending(), []);
  editor.stage('tasks', 'task', 'title', '草稿');
  assert.deepEqual(pending(), []);
  editor.stage('tasks', 'task', 'score', '2');
  assert.deepEqual(pending(), [recipientId]);
  assert.deepEqual(pending('other'), []);
  assert.equal(editor.getDocument().tables[0].records[0].values.title, '提交');
  assert.equal(calls, 0);
  editor.stage('tasks', 'task', 'score', '无效');
  assert.deepEqual(pending(), []);
  editor.stage('tasks', 'task', 'score', '2');
  await editor.flush();
  assert.deepEqual(pending(), [recipientId]);
  assert.equal(editor.undo(), true);
  assert.deepEqual(pending(), []);
  assert.equal(editor.redo(), true);
  assert.deepEqual(pending(), [recipientId]);
  editor.setEditable(false);
  assert.deepEqual(pending(), []);
  editor.setEditable(true);
  assert.deepEqual(pending(), [recipientId]);
  const save = editor.save();
  assert.equal(calls, 1);
  assert.deepEqual(pending(), []);
  release();
  assert.equal(await save, true);
  assert.deepEqual(pending(), []);
});

test('editor formula-change reminder previews follow draft history and clear after saving', async () => {
  const rule = settings('updated', 'weighted', { enabled: true });
  const editor = createSmartEditorSession({ document: smartDocument(rule), onSave: async () => {} });
  const pending = () => editor.pendingAutomationRecipients('tasks', now);
  editor.stage('tasks', 'task', 'score', '2');
  assert.deepEqual(pending(), [recipientId, 'ordinary']);
  await editor.flush();
  assert.equal(editor.undo(), true);
  assert.deepEqual(pending(), []);
  assert.equal(editor.redo(), true);
  assert.deepEqual(pending(), [recipientId, 'ordinary']);
  await editor.save();
  assert.deepEqual(pending(), []);
});

test('a session-only relation lookup does not make a watched formula appear to change', () => {
  const document = smartDocument(settings('updated', 'weighted', { enabled: true }));
  const table = document.tables[0];
  table.fields.push(
    field('stock_link', '关联库存', 'recordLink', { recordLinkSettings: { sourceResourceId: 'inventory', tableId: 'stock', multiple: false } }),
    field('stock_lookup', '库存查询', 'lookup', { lookupSettings: { source: 'relation', linkFieldId: 'stock_link', targetFieldId: 'quantity', aggregation: 'Sum' } }),
  );
  table.fields.find(({ id }) => id === 'weighted').formula = '[stock_lookup] + [score]';
  table.records[0].values.stock_link = ['item'];
  const inventory = normalizeSmartDocument({ version: 1, activeTableId: 'stock', tables: [{
    id: 'stock', title: '库存', fields: [field('quantity', '数量', 'number')], records: [{ id: 'item', values: { quantity: 10 } }],
    views: [{ id: 'grid', title: '视图', type: 'grid', options: {} }],
  }] });
  const editor = createSmartEditorSession({ document, resolveRelationSource: id => id === 'inventory' ? inventory : null });
  editor.stage('tasks', 'task', 'title', '只改标题');
  assert.deepEqual(editor.pendingAutomationRecipients('tasks', now), []);
  editor.stage('tasks', 'task', 'score', '2');
  assert.deepEqual(editor.pendingAutomationRecipients('tasks', now), [recipientId, 'ordinary']);
});

test('an unconfirmed save clears a submitted preview until the draft changes', async () => {
  const document = smartDocument(settings('updated', 'title', { enabled: true }));
  const editor = createSmartEditorSession({ document, onSave: async () => false });
  editor.stage('tasks', 'task', 'title', '提交草稿');
  assert.equal(editor.pendingAutomationRecipients('tasks', now).length, 2);
  assert.equal(await editor.save(), false);
  assert.equal(editor.pendingAutomationRecipients('tasks', now).length, 0);
  editor.stage('tasks', 'task', 'title', '更改草稿');
  assert.equal(editor.pendingAutomationRecipients('tasks', now).length, 2);
});
