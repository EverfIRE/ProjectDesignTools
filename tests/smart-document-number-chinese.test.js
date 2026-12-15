import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateSmartTransform, normalizeSmartTransformSettings } from '../public/core/smart-document-transform.js';
import { applySmartDocumentOperations, normalizeSmartDocument } from '../public/core/smart-document.js';
import { projectSmartRecords } from '../public/core/smart-document-query.js';

const convert = (value, mode) => evaluateSmartTransform('numberChinese', { mode }, value);

test('numbers to Chinese follow the observed upper, lower and amount examples', () => {
  assert.equal(convert(100, 'upper'), '壹佰');
  assert.equal(convert(100, 'lower'), '一百');
  assert.equal(convert(100, 'money'), '壹佰圓整');
  assert.equal(convert(10, 'lower'), '一十');
  assert.equal(convert(100010001, 'lower'), '一亿零一万零一');
  assert.equal(convert(20200103, 'upper'), '贰仟零贰拾万零壹佰零叁');
  assert.equal(convert(-10001.125, 'lower'), '负一万零一点一二五');
  assert.equal(convert(1.2e-7, 'lower'), '零点零零零零零零一二');
  assert.equal(convert(0, 'upper'), '零');
  assert.equal(convert(9500000000000000, 'lower'), '九千五百万亿');
  for (const input of [null, '', '10', 10n, Infinity, 1e16]) {
    assert.equal(convert(input, 'lower'), null);
  }
});

test('Chinese monetary output rounds decimal ties to cents without floating arithmetic', () => {
  assert.equal(convert(1.005, 'money'), '壹圓零壹分');
  assert.equal(convert(-1.25, 'money'), '负壹圓贰角伍分');
  assert.equal(convert(99999.995, 'money'), '壹拾万圓整');
  assert.equal(convert(-0.004, 'money'), '零圓整');
  assert.equal(convert(0.05, 'money'), '零圓零伍分');
  assert.equal(convert(1.5, 'money'), '壹圓伍角');
});

test('Chinese number conversion round-trips bound to a numeric source and recalculates read-only text', () => {
  const document = normalizeSmartDocument({ version: 1, activeTableId: 't', tables: [{
    id: 't', title: '数字', fields: [
      { id: 'label', title: '名称', type: 'text' },
      { id: 'source', title: '原数', type: 'number' },
      { id: 'converted', title: '汉字', type: 'numberChinese', transformSettings: { sourceFieldId: 'source' } },
    ],
    records: [{ id: 'r', values: { label: '任务', source: 100 } }],
    views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }] });
  const restored = normalizeSmartDocument(JSON.parse(JSON.stringify(document)));
  const projected = data => projectSmartRecords(data, data.tables[0])[0].values.converted;
  assert.deepEqual(restored.tables[0].fields[2].transformSettings, { sourceFieldId: 'source', mode: 'upper' });
  assert.equal(projected(restored), '壹佰');
  assert.throws(() => normalizeSmartTransformSettings('numberChinese', { sourceFieldId: 'source', mode: 'capitalized' }), /转换格式/u);
  const apply = operations => applySmartDocumentOperations(restored, operations.map(op => ({ ...op, tableId: 't' })));
  assert.throws(() => apply([{ type: 'record:update', recordId: 'r', values: { converted: '假' } }]), /不能直接编辑/u);
  assert.throws(() => apply([{ type: 'field:remove', fieldId: 'source' }]), /来源字段/u);
  assert.throws(() => apply([{ type: 'field:update', fieldId: 'converted', patch: { transformSettings: { sourceFieldId: 'label' } } }]), /来源字段/u);
  const updated = apply([
    { type: 'field:update', fieldId: 'converted', patch: { transformSettings: { sourceFieldId: 'source', mode: 'money' } } },
    { type: 'record:update', recordId: 'r', values: { source: 1.25 } },
  ]);
  assert.equal(projected(updated), '壹圓贰角伍分');
});
