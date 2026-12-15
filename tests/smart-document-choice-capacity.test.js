import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, coerceSmartValue, normalizeSmartDocument } from '../public/core/smart-document.js';
import { convertWpsFields, convertWpsRecordValues } from '../public/core/wps-dbsheet-fields.js';

const options = Array.from({ length: 1000 }, (_, index) => `选项 ${index + 1}`);
const colors = options.map(value => ({ value, color: '#e2e6ed' }));
const fixture = () => ({ version: 1, activeTableId: 'table', tables: [{
  id: 'table', title: '选项容量',
  fields: [
    { id: 'name', title: '记录名称', type: 'text' },
    { id: 'status', title: '状态', type: 'select', options, defaultValue: options.at(-1), allowAddOptions: true },
    { id: 'tags', title: '标签', type: 'multiSelect', options, optionColors: colors, defaultValue: options },
  ],
  records: [{ id: 'record', values: { name: '第一条', status: options.at(-1), tags: options } }],
  views: [{ id: 'grid', title: '总表', type: 'grid', options: { filters: [
    { fieldId: 'status', operator: 'in', value: options },
    { fieldId: 'tags', operator: 'eq', value: options },
  ] } }],
}] });

test('1000 choice options and colors round trip, and the whole list can migrate by identity', () => {
  const normalized = normalizeSmartDocument(fixture());
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(normalized))), normalized);
  const renames = options.map(value => ({ from: value, to: `新${value}` }));
  const next = apply(normalized, [{ type: 'field:update', tableId: 'table', fieldId: 'tags', patch: { options: renames.map(change => change.to) }, choiceChanges: renames }]);
  const table = next.tables[0];
  assert.equal(table.fields[2].defaultValue.length, 1000);
  assert.equal(table.fields[2].optionColors.at(-1).value, '新选项 1000');
  assert.equal(table.records[0].values.tags.at(-1), '新选项 1000');
  assert.equal(table.views[0].options.filters[1].value.at(-1), '新选项 1000');
});

test('only choice types and exact choice rules use the expanded limit', () => {
  const oversized = structuredClone(fixture());
  oversized.tables[0].fields[1].options.push('超出');
  assert.throws(() => normalizeSmartDocument(oversized), /1000/);
  const malformed = structuredClone(fixture());
  malformed.tables[0].views[0].options.filters[0].fieldId = 'name';
  assert.throws(() => normalizeSmartDocument(malformed), /0–100/);
  malformed.tables[0].views[0].options.filters[0].fieldId = 'status';
  malformed.tables[0].views[0].options.filters[0].operator = 'eq';
  assert.throws(() => normalizeSmartDocument(malformed), /0–100/);
  assert.throws(() => coerceSmartValue({ type: 'contact' }, Array.from({ length: 101 }, (_, index) => ({ id: `p_${index}` }))), /0–100/);
  assert.throws(() => coerceSmartValue({ type: 'recordLink' }, Array.from({ length: 101 }, (_, index) => `r_${index}`)), /0–100/);
  const addChoice = { type: 'record:addChoice', tableId: 'table', recordId: 'record', fieldId: 'status', option: '新选项' };
  assert.throws(() => apply(fixture(), [addChoice]), /1000/);
  const openSlot = structuredClone(fixture());
  openSlot.tables[0].fields[1].options = options.slice(0, -1);
  openSlot.tables[0].fields[1].defaultValue = null;
  openSlot.tables[0].records[0].values.status = null;
  const result = apply(openSlot, [addChoice]).tables[0];
  assert.equal(result.fields[1].options.length, 1000);
  assert.equal(result.records[0].values.status, '新选项');
});

test('WPS imports 1000 option definitions and the full selected option array', () => {
  const items = options.map((value, index) => ({ id: `item_${index}`, value, colorHex: '#e2e6ed' }));
  const fields = [{ id: 'tags', name: '标签', type: 'MultipleSelect', data: { items } }];
  const mapping = { fieldId: id => id, issue: assert.fail };
  const [field] = convertWpsFields(fields, mapping);
  assert.deepEqual(field.options, options);
  assert.deepEqual(field.optionColors, colors);
  assert.deepEqual(convertWpsRecordValues({ id: 'record', fieldKeyMode: 'id', fields: { tags: items.map(item => item.id) } }, fields, mapping), { tags: options });
});
