import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, normalizeSmartDocument, SMART_DOCUMENT_SCHEMA } from '../public/core/smart-document.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';
import { renderSmartBody } from '../public/smart-document-render.js';

const tableId = 'main';
const fixture = (settings = { sourceFieldId: 'name', mode: 'all' }) => ({ version: 1, activeTableId: tableId, tables: [{
  id: tableId, title: '记录', fields: [
    { id: 'name', title: '名称', type: 'text' },
    { id: 'joined', title: '日期', type: 'date' },
    { id: 'serial', title: '编号', type: 'numbering' },
    { id: 'value', title: '数字', type: 'number' },
    { id: 'link', title: '关联', type: 'recordLink', recordLinkSettings: { tableId: 'links', multiple: true } },
    { id: 'summary', title: '摘要', type: 'formula', formula: 'CONCAT([@mark],"")' },
    { id: 'mark', title: '判重', type: 'duplicateMark', duplicateMarkSettings: settings },
    { id: 'mixed', title: '混合值', type: 'formula', formula: 'IF([@value]=1,1,"1")' },
  ],
  records: [
    { id: 'a', values: { name: '重复名称', joined: '2026-11-03', value: 1, link: ['x', 'y'] }, createdAt: '2026-11-03T01:00:00Z' },
    { id: 'b', values: { name: '重复名称', joined: '2026-11-01', value: 2, link: ['y', 'x'] }, createdAt: '2026-11-01T02:00:00Z' },
    { id: 'c', values: { name: '重复名称', joined: '2026-11-02', value: 2, link: ['x'] }, createdAt: '2026-11-01T02:00:00Z' },
    { id: 'd', values: { name: '唯一名称', joined: '2026-11-02', value: 0 } },
    { id: 'e', values: { value: 0 } }, { id: 'f', values: {} },
  ],
  views: [{ id: 'grid', title: '表格', type: 'grid' }, { id: 'form', title: '表单', type: 'form' }],
}, {
  id: 'links', title: '关联源', fields: [{ id: 'title', title: '标题', type: 'text' }],
  records: [{ id: 'x', values: { title: '甲' } }, { id: 'y', values: { title: '乙' } }],
  views: [{ id: 'grid', title: '表格', type: 'grid' }],
}] });
const marked = (document, options) => projectSmartTable(document, options).records.filter(record => record.values.mark === '重复').map(record => record.id);

test('duplicate markers compute typed table-wide groups before filtering and feed formulas and conditions', () => {
  const doc = normalizeSmartDocument(fixture());
  assert.deepEqual(marked(doc), ['a', 'b', 'c']);
  assert.equal(projectSmartTable(doc).records[0].values.summary, '重复');
  assert.deepEqual(marked(doc, { options: { filters: [{ fieldId: 'joined', operator: 'eq', value: '2026-11-03' }] } }), ['a']);
  assert.deepEqual(marked(fixture({ sourceFieldId: 'value', mode: 'all' })), ['b', 'c', 'd', 'e']);
  assert.deepEqual(marked(fixture({ sourceFieldId: 'joined', mode: 'all' })), ['c', 'd']);
  assert.deepEqual(marked(fixture({ sourceFieldId: 'mixed', mode: 'all' })), ['b', 'c', 'd', 'e', 'f']);
  assert.deepEqual(marked(fixture({ sourceFieldId: 'link', mode: 'all' })), ['a', 'b']);
  assert.equal(doc.tables[0].records[0].values.mark, null);
  const edited = apply(doc, [{ type: 'record:update', tableId, recordId: 'c', values: { name: '独立名称' } }]);
  assert.deepEqual(marked(edited, { options: { filters: [{ fieldId: 'mark', operator: 'eq', value: '重复' }] } }), ['a', 'b']);
  const html = renderSmartBody(doc, { editable: true }).html;
  assert.match(html, /data-duplicate-mark[^>]*><span aria-hidden="true"[^>]*>!<\/span>重复/);
  assert.doesNotMatch(html, /data-cell-field="mark"/);
  assert.doesNotMatch(renderSmartBody(doc, { editable: true, viewId: 'form' }).html, /data-form-field="mark"/);
});

test('retaining one duplicate follows date, ordinal, or creation order and stays independent of view sorting', () => {
  const sourceFieldId = 'name';
  assert.deepEqual(marked(fixture({ sourceFieldId, mode: 'exceptFirst', indexFieldId: 'joined' })), ['a', 'c']);
  assert.deepEqual(marked(fixture({ sourceFieldId, mode: 'exceptLast', indexFieldId: 'joined' })), ['b', 'c']);
  assert.deepEqual(marked(fixture({ sourceFieldId, mode: 'exceptFirst', indexFieldId: 'serial' })), ['b', 'c']);
  assert.deepEqual(marked(fixture({ sourceFieldId, mode: 'exceptLast' })), ['b', 'c']);
  const sameCreation = fixture({ sourceFieldId, mode: 'exceptFirst' });
  assert.deepEqual(marked(sameCreation, { options: { sorts: [{ fieldId: 'joined', direction: 'desc' }] } }), ['a', 'c']);
  const metadata = fixture({ sourceFieldId, mode: 'exceptLast', indexFieldId: 'edited' });
  metadata.tables[0].fields.push({ id: 'edited', title: '最后修改时间', type: 'updatedAt' });
  for (const record of metadata.tables[0].records.slice(0, 3)) record.updatedAt = '2026-11-03T08:00:00Z';
  metadata.tables[0].records[1].updatedAt = '2026-11-03T08:00:00.001Z';
  assert.deepEqual(marked(metadata), ['a', 'c']);
  const blankIndex = fixture({ sourceFieldId, mode: 'exceptLast', indexFieldId: 'joined' });
  delete blankIndex.tables[0].records[1].values.joined;
  assert.deepEqual(marked(blankIndex), ['a', 'c']);
  const withoutCreation = fixture({ sourceFieldId, mode: 'exceptLast' });
  for (const record of withoutCreation.tables[0].records) delete record.createdAt;
  assert.deepEqual(marked(withoutCreation), ['a', 'b']);
});

test('duplicate marker preserves settings in JSON and blocks invalid writes, references and cycles', () => {
  const settings = { sourceFieldId: 'link', mode: 'exceptFirst', indexFieldId: 'joined' };
  const original = normalizeSmartDocument(fixture(settings));
  const saved = normalizeSmartDocument(JSON.parse(JSON.stringify(original))).tables[0].fields.find(field => field.id === 'mark');
  assert.deepEqual(saved.duplicateMarkSettings, settings);
  assert.throws(() => normalizeSmartDocument(fixture({ ...settings, indexFieldId: 'value' })), /索引字段.*日期|日期.*索引字段/);
  assert.throws(() => normalizeSmartDocument(fixture({ ...settings, sourceFieldId: 'missing' })), /判重字段|标记重复值/);
  assert.throws(() => normalizeSmartDocument(fixture({ ...settings, sourceFieldId: 'summary' })), /循环/);
  assert.throws(() => normalizeSmartDocument(fixture({ ...settings, mode: 'unknown' })), /标记方式/);
  assert.throws(() => normalizeSmartDocument(fixture({ ...settings, mode: ['all'] })), /标记方式/);
  assert.throws(() => apply(original, [{ type: 'record:update', tableId, recordId: 'a', values: { mark: '重复' } }]), /不能直接编辑/);
  assert.throws(() => apply(original, [{ type: 'field:remove', tableId, fieldId: 'joined' }]), /索引字段/);
  const changed = apply(original, [{ type: 'field:update', tableId, fieldId: 'mark', patch: { type: 'text' } }]);
  assert.equal(changed.tables[0].fields.find(field => field.id === 'mark').duplicateMarkSettings, undefined);
  const schema = SMART_DOCUMENT_SCHEMA.properties.tables.items.properties.fields.items.properties;
  assert.ok(schema.type.enum.includes('duplicateMark'));
  assert.deepEqual(schema.duplicateMarkSettings.required, ['sourceFieldId', 'mode']);
});
