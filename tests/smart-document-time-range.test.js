import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, createSmartDocument, normalizeSmartDocument } from '../public/core/smart-document.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';

const tableId = 'table_1';
const range = { kind: 'between', min: '09:00', max: '17:30' };
const timeField = properties => ({ type: 'field:add', tableId, field: { id: 'clock', type: 'time', title: '时间', ...properties } });
const settings = patch => ({ type: 'field:update', tableId, fieldId: 'clock', patch });
const add = (id, clock) => ({ type: 'record:add', tableId, record: { id, values: { clock } } });
const update = (recordId, values) => ({ type: 'record:update', tableId, recordId, values });

test('minute bounds accept both full minutes and reject overnight, malformed and out-of-range times', () => {
  const doc = apply(createSmartDocument(), [timeField({ timeRange: range }), add('min', '09:00:00'), add('max', '17:30:59'), add('blank', null)]);
  assert.deepEqual(normalizeSmartDocument(doc).tables[0].fields.at(-1).timeRange, range);
  assert.equal(doc.tables[0].records.at(-1).values.clock, null);
  assert.throws(() => apply(doc, [add('outside', '08:59:59')]), /时间.*介于/);
  assert.throws(() => apply(doc, [update('max', { clock: '17:31:00' })]), /时间.*介于/);
  assert.throws(() => apply(doc, [settings({ defaultValue: '18:00:00' })]), /默认值.*介于/);
  assert.throws(() => apply(doc, [settings({ timeRange: { ...range, min: '19:00' } })]), /下限.*上限/);
  assert.throws(() => apply(doc, [settings({ timeRange: { ...range, max: '24:00' } })]), /有效时间/);
});

test('single time comparisons respect strict and inclusive second precision', () => {
  const point = '09:00:30', early = '09:00:29', late = '09:00:31';
  for (const [kind, allowed, rejected] of [
    ['after', [late], [early, point]], ['before', [early], [point, late]],
    ['onOrBefore', [early, point], [late]], ['onOrAfter', [point, late], [early]],
  ]) {
    const doc = apply(createSmartDocument(), [timeField({ timeRange: { kind, value: point } })]);
    for (const value of allowed) assert.doesNotThrow(() => apply(doc, [add('new', value)]));
    for (const value of rejected) assert.throws(() => apply(doc, [add('new', value)]), /时间.*请输入/);
  }
});

test('time range metadata rejects an array that resembles a comparison operator', () => {
  const doc = apply(createSmartDocument(), [timeField()]);
  assert.throws(() => apply(doc, [settings({ timeRange: { kind: ['before'], value: '09:00' } })]), /无效的时间范围设置/);
});

test('time range preserves old values and fixed defaults, while blocking invalid changes', () => {
  const source = apply(createSmartDocument(), [timeField(), add('old', '08:42:37'), add('normal', '12:00:00')]);
  const doc = apply(source, [settings({ timeRange: range, defaultValue: '09:00:33' })]);
  assert.equal(projectSmartTable(doc).records[0].issues.find(issue => issue.fieldId === 'clock')?.code, 'timeRange');
  const updated = apply(doc, [update('old', { field_1: '编辑其他字段', clock: '08:42:37' })]);
  assert.equal(updated.tables[0].records[0].values.clock, '08:42:37');
  assert.equal(updated.tables[0].fields.at(-1).defaultValue, '09:00:33');
  assert.throws(() => apply(doc, [update('normal', { clock: '12:31:00' }), update('old', { clock: '08:00:00' })]), /时间.*介于/);
  assert.equal(doc.tables[0].records[1].values.clock, '12:00:00');
  assert.throws(() => apply(doc, [{ type: 'record:duplicate', tableId, recordId: 'old' }]), /时间.*介于/);
  const converted = apply(doc, [settings({ type: 'text' })]);
  assert.equal(converted.tables[0].fields.at(-1).timeRange, undefined);
});
