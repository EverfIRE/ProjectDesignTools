import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, createSmartDocument, normalizeSmartDocument, SMART_DOCUMENT_SCHEMA } from '../public/core/smart-document.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';

const tableId = 'table_1';
const now = '2026-11-21T16:01:25.000Z';
const add = (id, title = id, index) => ({ type: 'record:add', tableId, index: index ?? 0, record: { id, values: { field_1: title } } });
const addNumbering = (id = 'serial', numberingFormat = null) => ({ type: 'field:add', tableId, field: { id, title: '编号', type: 'numbering', numberingFormat } });
const set = (fieldId, patch) => ({ type: 'field:update', tableId, fieldId, patch });
const remove = (...recordIds) => ({ type: 'record:remove', tableId, recordIds });
const display = (doc, options) => Object.fromEntries(projectSmartTable(doc, options).records.map(record => [record.id, record.values.serial]));
const custom = { mode: 'custom', parts: [
  { type: 'text', value: 'CK-' }, { type: 'createdDate', pattern: 'YYYYMM' }, { type: 'sequence', digits: 3 },
] };

test('new numbering columns backfill existing order and never reuse numbers after row deletion', () => {
  let doc = apply(createSmartDocument(), [add('b'), add('a'), addNumbering(), add('c')], { now });
  assert.deepEqual(display(doc), { c: '000003', a: '000001', b: '000002' });
  assert.deepEqual(doc.tables[0].numbering.serial, { last: 3, assignments: { a: 1, b: 2, c: 3 } });
  doc = apply(doc, [remove('b', 'c')]);
  doc = normalizeSmartDocument(JSON.parse(JSON.stringify(doc)));
  doc = apply(doc, [add('d'), set('serial', { numberingFormat: { mode: 'simple', digits: 8 } })], { now });
  assert.deepEqual(display(doc), { d: '00000004', a: '00000001' });
  assert.deepEqual(projectSmartTable(doc, { options: { sorts: [{ fieldId: 'serial' }] } }).records.map(record => record.id), ['a', 'd']);
  assert.equal(doc.tables[0].records[0].values.serial, null);
  assert.equal(SMART_DOCUMENT_SCHEMA.properties.tables.items.properties.fields.items.properties.numberingFormat.anyOf.length, 3);
});

test('custom numbering composes real creation dates and fixed text in rule order and feeds formulas and filters', () => {
  const original = createSmartDocument();
  original.tables[0].records.push({ id: 'legacy', values: { field_1: '早期记录' } });
  let doc = apply(original, [addNumbering('serial', custom), add('new')], { now });
  const copies = { type: 'record:duplicate', tableId, recordId: 'new' };
  const formula = { type: 'field:add', tableId, field: { id: 'formula', title: '公式', type: 'formula', formula: 'CONCAT([serial], "-出库")' } };
  doc = apply(doc, [copies, formula], { now: '2026-12-31T16:02:00Z' });
  const newId = doc.tables[0].records[1].id;
  assert.deepEqual(display(doc), { new: 'CK-202611002', [newId]: 'CK-202701003', legacy: 'CK-001' });
  const result = projectSmartTable(doc, { options: { filters: [{ fieldId: 'serial', operator: 'eq', value: 'CK-202611002' }] } });
  assert.deepEqual(result.records.map(record => record.values.formula), ['CK-202611002-出库']);
  assert.equal(doc.tables[0].records.find(record => record.id === 'legacy').createdAt, undefined);
  const moved = apply(doc, [set('serial', { numberingFormat: { mode: 'custom', parts: [...custom.parts].reverse() } })]);
  assert.equal(display(moved).new, '002202611CK-');
  assert.deepEqual(moved.tables[0].numbering, doc.tables[0].numbering);
});

test('independent numbering columns and duplicated tables use their own counters', () => {
  let doc = apply(createSmartDocument(), [add('a'), add('b'), addNumbering(), remove('b'), addNumbering('second'), add('c')], { now });
  assert.deepEqual(doc.tables[0].numbering, {
    serial: { last: 3, assignments: { a: 2, c: 3 } },
    second: { last: 2, assignments: { a: 1, c: 2 } },
  });
  doc = apply(doc, [{ type: 'table:duplicate', tableId }], { now });
  assert.deepEqual(doc.tables[1].numbering.serial, { last: 2, assignments: { record_copy_1: 1, record_copy_2: 2 } });
  const updated = apply(doc, [set('serial', { type: 'text' }), { type: 'field:remove', tableId, fieldId: 'second' }]);
  assert.equal(updated.tables[0].numbering, undefined);
  assert.equal(updated.tables[0].records[0].values.serial, '000003');
  assert.equal(updated.tables[1].numbering.serial.last, 2);
});

test('empty tables preserve their issued range, and rejected batches do not consume numbers', () => {
  let doc = apply(createSmartDocument(), [addNumbering(), add('a'), add('b'), remove('a', 'b')], { now });
  doc = normalizeSmartDocument(JSON.parse(JSON.stringify(doc)));
  assert.deepEqual(doc.tables[0].numbering.serial, { last: 2, assignments: {} });
  assert.throws(() => apply(doc, [add('c'), add('c')]), /不能重复/);
  const next = apply(doc, [add('d')]);
  assert.equal(display(next).d, '000003');
  assert.deepEqual(doc.tables[0].numbering.serial, { last: 2, assignments: {} });
});

test('numbering rules, stored assignments, and direct writes are validated', () => {
  const doc = apply(createSmartDocument(), [addNumbering(), add('a'), add('b')], { now });
  for (const format of [
    { mode: 'simple', digits: 7 }, { mode: 'simple', digits: '6' },
    { mode: 'custom', parts: [] }, { mode: 'custom', parts: [custom.parts[0]] },
    { mode: 'custom', parts: [custom.parts[2], custom.parts[2]] },
    { mode: 'custom', parts: [{ type: 'sequence', digits: 0 }] },
    { mode: 'custom', parts: [custom.parts[2], { type: 'createdDate', pattern: 'y' }] },
  ]) assert.throws(() => apply(doc, [set('serial', { numberingFormat: format })]), /numberingFormat|编号|拼接/);
  assert.throws(() => apply(doc, [set('field_1', { numberingFormat: custom })]), /编号/);
  assert.throws(() => apply(doc, [{ type: 'record:update', tableId, recordId: 'a', values: { serial: '999999' } }]), /不能直接编辑/);
  assert.throws(() => apply(doc, [{ type: 'record:add', tableId, values: { serial: 4 } }]), /不能直接编辑/);
  for (const corrupt of [
    { last: 1, assignments: { a: 1, b: 2 } }, { last: 2, assignments: { a: 1, b: 1 } },
    { last: 2, assignments: { a: 1 } }, { last: 3, assignments: { a: 1, b: 2, fake: 3 } },
  ]) {
    const broken = structuredClone(doc);
    broken.tables[0].numbering.serial = corrupt;
    assert.throws(() => normalizeSmartDocument(broken), /numbering|编号/);
  }
  const large = structuredClone(doc);
  large.tables[0].numbering.serial.last = 999999;
  assert.equal(display(apply(large, [add('c')])).c, '1000000');
  large.tables[0].numbering.serial.last = Number.MAX_SAFE_INTEGER;
  assert.throws(() => apply(large, [add('c')]), /编号/);
});
