import assert from 'node:assert/strict';
import test from 'node:test';
import { formatSmartValue, projectSmartTable } from '../public/core/smart-document-query.js';
import { ocrAttachmentSignature } from '../public/core/smart-document-ocr.js';
import { readSmartConditionValue, smartConditionOperators, smartConditionValueMarkup } from '../public/smart-document-condition-input.js';

const image = { name: '票据.png', url: `local-asset:a_${'a'.repeat(32)}`, mime: 'image/png' };
const replacement = { ...image, url: `local-asset:a_${'b'.repeat(32)}` };
const resultField = (id, title, kind, part) => ({ id, title, type: 'ocrResult',
  ocrOutputSettings: { recognitionFieldId: 'ocr', kind, part },
});
const amount = resultField('amount', '票价', 'trainTicket', 'totalAmount');
const date = resultField('travel', '日期', 'trainTicket', 'travelDate');
const sex = resultField('sex', '性别', 'passport', 'sex');
const plate = resultField('plate', '车牌号码', 'licensePlate', 'plateNumber');
const snapshot = (kind, facts) => ({ kind, sourceSignature: ocrAttachmentSignature([image]), status: 'recognized',
  documents: [{ fileName: image.name, facts }],
});
const row = (id, ocr, files = [image]) => ({ id, values: { name: id, files, ocr } });
function fixture(kind, outputs, records, { autoUpdate = true, formulas = [] } = {}) {
  return { version: 1, activeTableId: 't', tables: [{
    id: 't', title: '证照', fields: [
      { id: 'name', title: '名称', type: 'text' }, { id: 'files', title: '附件', type: 'attachment' },
      { id: 'ocr', title: '自动识别', type: 'ocrRecognition', ocrRecognitionSettings: {
        kind, sourceFieldId: 'files', parts: outputs.map(field => field.ocrOutputSettings.part), autoUpdate,
      } },
      ...outputs, ...formulas,
    ], records, views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }] };
}

test('recognized numeric and date values drive sorting, filtering, grouping and summaries', () => {
  const doc = fixture('trainTicket', [amount, date], [
    row('paid', snapshot('trainTicket', { totalAmount: 12.5, travelDate: '2026-11-23' })),
    row('free', snapshot('trainTicket', { totalAmount: 0, travelDate: '2026-11-22' })),
  ]);
  const projection = projectSmartTable(doc, { options: {
    filters: [{ fieldId: 'amount', operator: 'gte', value: 0 }, { fieldId: 'travel', operator: 'lt', value: '2026-11-24' }],
    sorts: [{ fieldId: 'amount', direction: 'asc' }], groups: [{ fieldId: 'travel', direction: 'asc' }],
  } });
  assert.deepEqual(projection.records.map(({ id, values }) => [id, values.amount]), [['free', 0], ['paid', 12.5]]);
  assert.deepEqual(projection.groups.map(group => group.label), ['2026-11-22', '2026-11-23']);
  assert.deepEqual(projection.summary.amount, { count: 2, filled: 2, sum: 12.5, average: 6.25, min: 0, max: 12.5 });
});

test('automatic OCR hides a stale snapshot and its derived facts from formulas and search', () => {
  const doc = fixture('trainTicket', [amount, date], [
    row('current', snapshot('trainTicket', { totalAmount: 12.5, travelDate: '2026-11-23' })),
    row('stale', snapshot('trainTicket', { totalAmount: 99, travelDate: '2026-11-24' }), [replacement]),
  ], { formulas: [
    { id: 'total', title: '金额汇总', type: 'formula', formula: 'SUMIFS([#amount],[#amount],">=0")' },
    { id: 'latest', title: '最晚日期', type: 'formula', formula: 'MAXIFS([#travel],[#amount],">=0")',
      formulaResultFormat: { kind: 'date', pattern: 'YYYY/MM/DD' } },
  ] });
  const projection = projectSmartTable(doc);
  const [current, stale] = projection.records;
  assert.equal(formatSmartValue(projection.fields.find(field => field.id === 'ocr'), current.values.ocr), '已识别 1 张');
  assert.deepEqual([stale.values.ocr, stale.values.amount, stale.values.travel], [null, null, null]);
  assert.equal(stale.values.total, 12.5);
  assert.equal(formatSmartValue(projection.fields.find(field => field.id === 'latest'), stale.values.latest), '2026/11/23');
  assert.deepEqual(projectSmartTable(doc, { search: '已识别' }).records.map(record => record.id), ['current']);
});

test('manual OCR retains text identifiers after attachment replacement', () => {
  const doc = fixture('licensePlate', [plate], [
    row('retained', snapshot('licensePlate', { plateNumber: '0123' }), [replacement]),
  ], { autoUpdate: false });
  const query = value => projectSmartTable(doc, { options: { filters: [{ fieldId: 'plate', operator: 'eq', value }] } });
  assert.deepEqual(query('0123').records.map(record => record.values.plate), ['0123']);
  assert.equal(query('123').records.length, 0);
});

test('recognized choice labels can be selected and used as a membership filter', () => {
  const doc = fixture('passport', [sex], [row('a', snapshot('passport', { sex: '女' }))]);
  const records = projectSmartTable(doc, { options: { filters: [{ fieldId: 'sex', operator: 'in', value: ['女'] }] } }).records;
  const markup = smartConditionValueMarkup(sex, 'eq', { value: '女', getRecords: () => records });
  assert.equal(records.length, 1);
  assert.equal(records[0].values.sex, '女');
  assert.deepEqual(smartConditionOperators(sex), ['eq', 'ne', 'in', 'notIn', 'empty', 'notEmpty']);
  assert.match(markup, /<select\b[^>]*>.*<option[^>]*value="女"[^>]*selected/u);
});

test('condition inputs keep numeric zero and calendar dates typed', () => {
  const control = (type, value) => ({ type, value, dataset: {}, hasAttribute: () => false });
  assert.match(smartConditionValueMarkup(amount, 'gte', { value: 0 }), /inputmode="decimal"[^>]*value="0"/u);
  assert.equal(readSmartConditionValue(control('text', '0'), amount, 'gte'), 0);
  assert.match(smartConditionValueMarkup(date, 'lt', { value: '2026-11-24' }), /<input type="date"/u);
  assert.equal(readSmartConditionValue(control('date', '2026-11-24'), date, 'lt'), '2026-11-24');
});
