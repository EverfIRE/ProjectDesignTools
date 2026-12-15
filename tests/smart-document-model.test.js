import test from 'node:test';
import assert from 'node:assert/strict';
const api = await import('../public/core/smart-document.js');
const { createSmartDocument, normalizeSmartDocument, applySmartDocumentOperations: apply, validateSmartRecord } = api;
const base = () => ({ version: 1, activeTableId: 't', tables: [{ id: 't', title: '任务', description: '', fields: [
  { id: 'name', title: '名称', type: 'text', required: true, unique: true },
  { id: 'amount', title: '金额', type: 'number' },
  { id: 'status', title: '状态', type: 'select', options: ['待办', '完成'] },
  { id: 'date', title: '日期', type: 'date' },
], records: [{ id: 'r1', values: { name: '甲', amount: 2, status: '待办', date: null } }, { id: 'r2', parentId: 'r1', values: { name: '乙', amount: 5, status: '完成', date: '2026-11-06' } }], views: [{ id: 'v', title: '表格', type: 'grid', options: {} }] }] });

test('creates a serializable independent document with editable empty records', () => {
  assert.equal(typeof createSmartDocument, 'function');
  const doc = createSmartDocument({ title: '项目记录', actor: '张三', now: '2026-11-06T01:00:00.000Z' });
  assert.equal(doc.tables[0].title, '项目记录');
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(doc))), doc);
  assert.equal('workbook' in doc, false);
  const next = apply(base(), [{ type: 'record:add', tableId: 't', record: { values: {} } }]);
  assert.equal(next.tables[0].records.length, 3);
  assert.equal(next.tables[0].records[2].values.name, null);
});

test('appending a project smart table copies its records, views and internal table references', () => {
  const target = normalizeSmartDocument(base());
  const source = base();
  source.tables.push({ id: 'amounts', title: '来源数据', fields: [
    { id: 'value', title: '金额', type: 'number' },
  ], records: [{ id: 'source_row', values: { value: 8 } }], views: [{ id: 'v', title: '表格', type: 'grid', options: {} }] });
  const first = source.tables[0];
  first.fields.push(
    { id: 'reference', title: '来源记录', type: 'recordLink', recordLinkSettings: { tableId: 'amounts', multiple: true } },
    { id: 'external', title: '工程记录', type: 'recordLink', recordLinkSettings: { tableId: 'amounts', sourceResourceId: 'external_source', multiple: true } },
    { id: 'total', title: '合计', type: 'formula', formula: 'SUM(amounts![value])' },
    { id: 'reminder', title: '到期提醒', type: 'automation', automationSettings: {
      trigger: 'dueDate', triggerFieldId: 'date', enabled: true,
    } },
  );
  first.records[0].values.reference = ['source_row'];
  first.views[0].options.recordOrder = ['r2', 'r1'];
  source.formulaDashboards = [{ title: '公式看板', afterTableId: 'amounts' }];
  const savedSource = normalizeSmartDocument(source);
  const original = structuredClone(savedSource);
  const { document } = api.appendSmartDocumentTables(target, savedSource);
  const [untouched, copied, amounts] = document.tables;
  assert.deepEqual(untouched, target.tables[0]);
  assert.deepEqual(savedSource, original);
  assert.notEqual(copied.id, first.id);
  assert.notEqual(copied.title, first.title);
  assert.equal(document.activeTableId, copied.id);
  assert.equal(copied.records[1].parentId, 'r1');
  assert.deepEqual(copied.views[0].options.recordOrder, ['r2', 'r1']);
  assert.deepEqual(copied.records[0].values.reference, ['source_row']);
  assert.equal(copied.fields.find(field => field.id === 'reference').recordLinkSettings.tableId, amounts.id);
  assert.deepEqual(copied.fields.find(field => field.id === 'external').recordLinkSettings,
    { tableId: 'amounts', sourceResourceId: 'external_source', multiple: true });
  assert.equal(copied.fields.find(field => field.id === 'total').formula, `SUM(${amounts.id}![value])`);
  assert.equal(document.formulaDashboards[0].afterTableId, amounts.id);
  assert.equal(copied.fields.find(field => field.id === 'reminder').automationSettings.enabled, false);
});

test('importing a long formula keeps explicit self references within the formula limit', () => {
  const raw = createSmartDocument({ id: 'a' });
  const initial = `CONCAT("${'x'.repeat(1915)}",${Array(10).fill('SUM(a![n])').join(',')})`;
  raw.tables[0].fields.push(
    { id: 'n', title: '数值', type: 'number' },
    { id: 'formula', title: '计算', type: 'formula', formula: initial },
  );
  const copied = api.appendSmartDocumentTables(createSmartDocument(),raw).document.tables[1];
  assert.equal(copied.fields.at(-1).formula, initial.replaceAll('a![n]', '[#n]'));
});

test('stable record ids, true metadata and all-or-nothing batch updates', () => {
  const doc = base(), before = structuredClone(doc);
  const next = apply(doc, [{ type: 'record:update', tableId: 't', recordId: 'r2', values: { amount: '12.5' } }], { actor: '李四', now: '2026-11-06T02:00:00.000Z' });
  assert.equal(next.tables[0].records[1].values.amount, 12.5);
  assert.equal(next.tables[0].records[1].updatedBy, '李四');
  assert.equal(next.tables[0].records[1].updatedAt, '2026-11-06T02:00:00.000Z');
  assert.equal(next.tables[0].records[1].createdBy, undefined);
  assert.deepEqual(doc, before);
  assert.throws(() => apply(doc, [{ type: 'record:update', tableId: 't', recordId: 'r1', values: { amount: 9 } }, { type: 'record:update', tableId: 't', recordId: 'missing', values: { amount: 8 } }]));
  assert.deepEqual(doc, before);
  assert.deepEqual(apply(next, [{ type: 'record:update', tableId: 't', recordId: 'r2', values: { amount: 12.5 } }], { actor: '王五' }), next);
});

test('bounded validation rejects dangerous keys, duplicates, cycles and broken references', () => {
  for (const mutate of [
    d => { d.tables.push(structuredClone(d.tables[0])); },
    d => { d.tables[0].fields[1].id = 'name'; },
    d => { d.tables[0].records[1].id = 'r1'; },
    d => { d.tables[0].records[0].parentId = 'r2'; },
    d => { d.tables[0].records[0].parentId = 'missing'; },
    d => { d.tables[0].records[0].values.unknown = 4; },
    d => { d.tables[0].views[0].options.sorts = [{ fieldId: 'unknown', direction: 'asc' }]; },
    d => { d.tables[0].records[0].values.amount = Infinity; },
    d => { d.tables[0].fields[0].id = 'constructor'; },
    d => { d.activeTableId = 'missing'; },
    d => { d.tables[0].records[0].values.date = '2026-02-30'; },
  ]) { const doc = base(); mutate(doc); assert.throws(() => normalizeSmartDocument(doc)); }
  const poisoned = JSON.parse(JSON.stringify(base()).replace('"description":""', '"description":"","__proto__":{"polluted":true}'));
  assert.throws(() => normalizeSmartDocument(poisoned));
  const cyclic = base(); cyclic.other = cyclic; assert.throws(() => normalizeSmartDocument(cyclic));
  const nonJSON = base(); nonJSON.tables[0].records[0].values.amount = new Date(); assert.throws(() => normalizeSmartDocument(nonJSON));
});

test('record validation reports required, unique, date and option errors before writing', () => {
  const table = base().tables[0];
  assert.deepEqual(validateSmartRecord(table, { name: '', date: '2026-02-30', status: '未知' }, { requireAll: true }).map(x => x.code), ['required', 'option', 'date']);
  assert.equal(validateSmartRecord(table, { name: '甲' })[0].code, 'unique');
  assert.deepEqual(validateSmartRecord(table, { name: '甲' }, { recordId: 'r1' }), []);
  assert.throws(() => apply(base(), [{ type: 'record:update', tableId: 't', recordId: 'r2', values: { name: '甲' } }]));
  assert.throws(() => apply(base(), [{ type: 'record:update', tableId: 't', recordId: 'r2', values: { name: '' } }]));
  assert.throws(() => apply(base(), [{ type: 'field:update', tableId: 't', fieldId: 'name', patch: { type: 'number' } }]));
});

test('CRUD duplicates independent tables and views, remaps children, cleans field references', () => {
  const doc = apply(base(), [{ type: 'table:duplicate', tableId: 't' }]);
  assert.equal(doc.tables.length, 2);
  assert.notEqual(doc.tables[1].id, 't');
  assert.notEqual(doc.tables[1].records[0].id, 'r1');
  assert.equal(doc.tables[1].records[1].parentId, doc.tables[1].records[0].id);
  const configured = base(); configured.tables[0].views[0].options = { hiddenFieldIds: ['amount'], sorts: [{ fieldId: 'amount', direction: 'asc' }], columnWidths: { amount: 160 } };
  const removed = apply(configured, [{ type: 'field:remove', tableId: 't', fieldId: 'amount' }]);
  assert.equal('amount' in removed.tables[0].records[0].values, false);
  assert.deepEqual(removed.tables[0].views[0].options.sorts, []);
  assert.deepEqual(removed.tables[0].views[0].options.hiddenFieldIds, []);
  assert.deepEqual(removed.tables[0].views[0].options.columnWidths, {});
  const moved = apply(base(), [{ type: 'record:move', tableId: 't', recordId: 'r2', index: 0, parentId: null }]);
  assert.equal(moved.tables[0].records[0].id, 'r2'); assert.equal(moved.tables[0].records[0].parentId, undefined);
  const orphan = apply(base(), [{ type: 'record:remove', tableId: 't', recordId: 'r1' }]);
  assert.equal(orphan.tables[0].records[0].parentId, undefined);
  assert.equal(apply(base(), [{ type: 'record:remove', tableId: 't', recordIds: ['r1'], cascade: true }]).tables[0].records.length, 0);
  assert.throws(() => apply(base(), [{ type: 'table:remove', tableId: 't' }]));
  assert.throws(() => apply(base(), [{ type: 'view:remove', tableId: 't', viewId: 'v' }]));
});

test('table, field and view operations keep ids through reorder and preserve stored values', () => {
  let doc = apply(base(), [{ type: 'table:add', table: { title: '第二张表' } }, { type: 'field:add', tableId: 't', field: { id: 'note', title: '备注', type: 'longText', defaultValue: '默认' }, index: 0 }]);
  assert.equal(doc.tables[1].fields.length, 3);
  assert.equal(doc.tables[0].fields[0].id, 'note');
  assert.equal(doc.tables[0].records[1].values.note, '默认');
  doc = apply(doc, [
    { type: 'field:move', tableId: 't', fieldId: 'note', index: 4 },
    { type: 'field:update', tableId: 't', fieldId: 'amount', patch: { type: 'currency', title: '费用' } },
    { type: 'view:add', tableId: 't', view: { id: 'board', title: '看板', type: 'kanban', options: { groupFieldId: 'status' } } },
    { type: 'view:duplicate', tableId: 't', viewId: 'board' },
    { type: 'view:move', tableId: 't', viewId: 'board', index: 0 },
    { type: 'view:update', tableId: 't', viewId: 'board', patch: { title: '工作看板' } },
    { type: 'table:update', tableId: 't', patch: { title: '新任务', description: '说明' } },
  ]);
  assert.equal(doc.tables[0].fields[4].id, 'note');
  assert.equal(doc.tables[0].records[0].values.amount, 2);
  assert.equal(doc.tables[0].views[0].id, 'board');
  assert.equal(doc.tables[0].views[0].title, '工作看板');
  assert.equal(doc.tables[0].views[2].type, 'kanban');
  assert.equal(doc.tables[0].title, '新任务');
  assert.throws(() => apply(doc, [{ type: 'record:move', tableId: 't', recordId: 'r1', parentId: 'r2' }]));
  const noView = apply(doc, [{ type: 'view:remove', tableId: 't', viewId: 'board' }]);
  assert.equal(noView.tables[0].views.length, 2);
});

test('changed records without a known actor cannot inherit an old last editor', () => {
  const doc = base(); doc.tables[0].records[0].createdBy = '最早作者'; doc.tables[0].records[0].updatedBy = '旧编辑者';
  const next = apply(doc, [{ type: 'record:update', tableId: 't', recordId: 'r1', values: { amount: 3 } }], { now: '2026-11-06T04:00:00.000Z' });
  assert.equal(next.tables[0].records[0].updatedBy, undefined);
  assert.equal(next.tables[0].records[0].createdBy, '最早作者');
  const copy = apply(doc, [{ type: 'record:duplicate', tableId: 't', recordId: 'r1' }], { now: '2026-11-06T04:00:00.000Z' });
  assert.equal(copy.tables[0].records[1].createdBy, undefined);
  assert.equal(copy.tables[0].records[1].updatedBy, undefined);
});

test('rich field types validate direct edits and retain inputs on failed batch', () => {
  const doc = createSmartDocument(); const tableId = doc.activeTableId;
  const fields = [
    { id: 'tags', title: '标签', type: 'multiSelect', options: ['甲', '乙'] },
    { id: 'site', title: '链接', type: 'url' }, { id: 'mail', title: '邮箱', type: 'email' },
    { id: 'progress', title: '进度', type: 'progress' }, { id: 'flag', title: '勾选', type: 'checkbox' },
  ];
  const withFields = apply(doc, fields.map(field => ({ type: 'field:add', tableId, field })));
  const added = apply(withFields, [{ type: 'record:add', tableId, record: { id: 'r', values: { tags: ['甲', '乙'], site: 'https://example.com/a', mail: 'a@example.com', progress: '65', flag: 'false' } } }]);
  assert.deepEqual(added.tables[0].records[0].values.tags, ['甲', '乙']);
  assert.equal(added.tables[0].records[0].values.progress, 65);
  assert.equal(added.tables[0].records[0].values.flag, false);
  for (const values of [{ site: 'javascript:alert(1)' }, { mail: 'bad@' }, { progress: 101 }, { tags: ['丙'] }, { tags: ['甲', '甲'] }]) assert.throws(() => apply(added, [{ type: 'record:update', tableId, recordId: 'r', values }]));
  assert.equal(added.tables[0].records[0].values.site, 'https://example.com/a');
});

test('generated ids never alias a deleted record when a new record is added', () => {
  const tableId = 't';
  const first = apply(base(), [{ type: 'record:add', tableId, record: { values: {} } }]);
  const removedId = first.tables[0].records[2].id;
  const next = apply(first, [{ type: 'record:remove', tableId, recordId: removedId }, { type: 'record:add', tableId, record: { values: {} } }]);
  assert.notEqual(next.tables[0].records[2].id, removedId);
  assert.throws(() => apply(next, [{ type: 'record:update', tableId, recordId: removedId, values: { amount: 5 } }]));
});

test('bounded validation rejects oversized sparse tables and non-JSON hidden properties', () => {
  const tooLarge = base();
  tooLarge.tables[0].fields = Array.from({ length: 100 }, (_, index) => ({ id: `f${index}`, title: `字段${index}`, type: 'text' }));
  tooLarge.tables[0].records = Array.from({ length: 1001 }, (_, index) => ({ id: `r${index}`, values: {} }));
  assert.throws(() => normalizeSmartDocument(tooLarge), /100000|大小/);
  const withSymbol = base(); withSymbol[Symbol('hidden')] = '不可序列化';
  assert.throws(() => normalizeSmartDocument(withSymbol), /JSON|安全/);
  const withTimestamp = base(); withTimestamp.tables[0].records[0].createdAt = '2026-02-30T00:00:00.000Z';
  assert.throws(() => normalizeSmartDocument(withTimestamp), /时间/);
  const sparse = base(); sparse.tables.length = 2; sparse.tables.extra = 0;
  assert.throws(() => normalizeSmartDocument(sparse), /数组|JSON/);
});

test('duplicated table records reflect the actual copy operation author and time', () => {
  const doc = base(); doc.tables[0].records[0].createdBy = '旧作者'; doc.tables[0].records[0].createdAt = '2025-01-01T00:00:00.000Z';
  const next = apply(doc, [{ type: 'table:duplicate', tableId: 't' }], { actor: '复制者', now: '2026-11-06T05:00:00.000Z' });
  assert.equal(next.tables[1].records[0].createdBy, '复制者');
  assert.equal(next.tables[1].records[0].createdAt, '2026-11-06T05:00:00.000Z');
  assert.equal(next.tables[0].records[0].createdBy, '旧作者');
});

export { base };
