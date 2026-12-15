import test from 'node:test';
import assert from 'node:assert/strict';
import { convertWpsDbsheetSnapshot } from '../public/core/wps-dbsheet-import.js';
import { convertWpsFields } from '../public/core/wps-dbsheet-fields.js';
import { formatSmartValue } from '../public/core/smart-document-query.js';

test('WPS Number snapshots preserve documented V7 display formats and original amounts', () => {
  const snapshot = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '数字格式',
    schema: { sheets: [{ id: 3, name: '数据表', sheet_type: 'xlEtDataBaseSheet', records_count: 1,
      fields: [
        { id: 'A', name: '整数', type: 'Number', data: { number_format: '0_ ' } },
        { id: 'B', name: '千位分隔', type: 'Number', data: { number_format: '#,##0.00_ ' } },
        { id: 'C', name: '原始数值', type: 'Number', data: { number_format: 'General' } },
      ], views: [{ id: 'A', name: '表格视图', type: 'Grid', records_count: 1 }] }] },
    recordsBySheet: { 3: [{ id: 'R1', fields: '{"A":1234.125,"B":1234.128,"C":2.3456789}' }] },
  };
  const [table] = convertWpsDbsheetSnapshot(snapshot).tables;
  assert.deepEqual(table.fields.map(field => field.numberFormat), [
    { decimalPlaces: 0, useGrouping: false }, { decimalPlaces: 2, useGrouping: true }, undefined,
  ]);
  const values = table.fields.map(field => table.records[0].values[field.id]);
  assert.deepEqual(values, [1234.125, 1234.128, 2.3456789]);
  assert.deepEqual(table.fields.map((field, index) => formatSmartValue(field, values[index])), ['1234', '1,234.13', '2.3456789']);
});

test('WPS Number formats with unsupported custom sections retain their diagnostic', () => {
  const issues = [];
  const fields = convertWpsFields([{ id: 'A', name: '自定义', type: 'Number', data: { number_format: '0.00_);[红色](0.00)' } }], {
    fieldId: id => id, issue: item => issues.push(item),
  });
  assert.equal(fields[0].numberFormat, undefined);
  assert.deepEqual(issues.map(item => item.code), ['field-format']);
});

test('regular WPS grouped and ungrouped number masks retain the exact precision', () => {
  const masks = ['#,##0.000_ ', '0.000000000* ', '#,##0* ', '0.0000000000_ ', '#,##0.0%'];
  const issues = [];
  const fields = convertWpsFields(masks.map((number_format, i) => ({
    id: String(i), name: `格式${i}`, type: 'Number', data: { number_format },
  })), { fieldId: id => id, issue: item => issues.push(item) });
  assert.deepEqual(fields.map(field => field.numberFormat), [
    { decimalPlaces: 3, useGrouping: true }, { decimalPlaces: 9, useGrouping: false },
    { decimalPlaces: 0, useGrouping: true }, undefined, undefined,
  ]);
  assert.deepEqual(issues.map(item => item.fieldId), ['3', '4']);
});
