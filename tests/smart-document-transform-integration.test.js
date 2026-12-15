import assert from 'node:assert/strict';
import test from 'node:test';
import { applySmartDocumentOperations, normalizeSmartDocument, SMART_DOCUMENT_SCHEMA } from '../public/core/smart-document.js';
import { projectSmartRecords, projectSmartTable } from '../public/core/smart-document-query.js';

test('field center transforms persist as read-only fields and recompute from their typed sources', () => {
  const fields = [
    { id: 'title', title: '原文', type: 'text' },
    { id: 'date', title: '日期', type: 'date' },
    { id: 'phone', title: '电话', type: 'phone' },
    { id: 'amount', title: '金额', type: 'number' },
    ...[
      ['formattedDate', 'dateConvert', 'date', 'month'],
      ['formattedPhone', 'phoneFormat', 'phone', 'hyphen'],
      ['formattedCase', 'wordCase', 'title', 'upper'],
      ['formattedUnit', 'numberUnit', 'amount', 'tenThousand'],
    ].map(([id, type, sourceFieldId, mode]) => ({ id, title: id, type, transformSettings: { sourceFieldId, mode } })),
    { id: 'formula', title: '公式', type: 'formula', formula: 'CONCAT([title],[formattedCase])' },
  ];
  const source = normalizeSmartDocument({ version: 1, activeTableId: 't', tables: [{
    id: 't', title: '资料', fields,
    records: [{ id: 'r', values: { title: 'kingsoft', date: '2024-01-01', phone: '18812345678', amount: 12500 } }],
    views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }] });
  const restored = normalizeSmartDocument(JSON.parse(JSON.stringify(source)));
  const projected = document => projectSmartRecords(document, document.tables[0])[0].values;
  assert.deepEqual(Object.values(projected(restored)).slice(4), ['01 月', '188-1234-5678', 'KINGSOFT', '1.25万', 'kingsoftKINGSOFT']);
  const apply = (...ops) => applySmartDocumentOperations(restored, ops.map(op => ({ tableId: 't', ...op })));
  assert.throws(() => apply({ type: 'record:update', recordId: 'r', values: { formattedCase: 'fake' } }), /不能直接编辑/u);
  assert.throws(() => apply({ type: 'field:remove', fieldId: 'date' }), /转换.*来源字段/u);
  const edited = apply({ type: 'record:update', recordId: 'r', values: { date: '2024-02-02' } });
  assert.equal(projected(edited).formattedDate, '02 月');
  const retyped = apply({ type: 'field:update', fieldId: 'formattedDate', patch: { type: 'text' } });
  assert.equal(retyped.tables[0].fields.find(field => field.id === 'formattedDate').transformSettings, undefined);
});

function utilityFixture() {
  const newReplace = (id, sourceFieldId, searchText, replacementText) =>
    ({ id, title:id, type:'textReplace', transformSettings:{ sourceFieldId, searchText, ...(replacementText === undefined ? {} : { replacementText }) } });
  const grid = { id:'grid', title:'表格', type:'grid' };
  return { version:1, activeTableId:'tasks', tables:[{
    id:'tasks', title:'任务', fields:[
      { id:'title', title:'原文', type:'text' },
      { id:'deadline', title:'目标日期', type:'date', dateFormat:{ pattern:'YYYY年M月D日', showWeekday:false, showTime:false } },
      { id:'owners', title:'联系人', type:'contact' },
      { id:'tag', title:'分类', type:'select', options:['待处理-原'] },
      { id:'link', title:'关联', type:'recordLink', recordLinkSettings:{ tableId:'target', viewId:'grid', multiple:true } },
      newReplace('clean', 'title', ' X '),
      newReplace('dateText', 'deadline', '年', 'y'),
      newReplace('ownerText', 'owners', '原', '新'),
      newReplace('tagText', 'tag', '原', '新'),
      newReplace('linkText', 'link', '旧', '新'),
      { id:'remaining', title:'日期距离', type:'countdown', transformSettings:{ sourceFieldId:'deadline' } },
      { id:'formula', title:'公式', type:'formula', formula:'CONCAT([@clean],[@remaining])' },
    ], records:[
      { id:'past', values:{ title:'  X ok X  ', deadline:'2026-11-22', owners:[{ id:'user-a', name:'原作者' }], tag:'待处理-原', link:['r_private', 'r_blank'] } },
      { id:'present', values:{ deadline:'2026-11-23T23:59:59' } },
      { id:'future', values:{ deadline:'2026-11-24T00:00:00' } },
      { id:'empty', values:{} },
    ], views:[grid],
  }, {
    id:'target', title:'关联表', fields:[
      { id:'base', title:'基础', type:'text' },
      { id:'display', title:'显示标题', type:'formula', formula:'CONCAT([@base])' },
    ], records:[
      { id:'r_private', values:{ base:'旧关联记录' } },
      { id:'r_blank', values:{} },
    ], views:[{ ...grid, options:{ titleFieldId:'display' } }],
  }] };
}

test('utility fields use formatted row values, link display labels and read-only formula results', () => {
  const stored = normalizeSmartDocument(utilityFixture());
  const document = normalizeSmartDocument(JSON.parse(JSON.stringify(stored)));
  const { fields, records } = document.tables[0];
  assert.deepEqual(fields.find(field => field.id === 'clean').transformSettings,
    { sourceFieldId:'title', searchText:' X ', replacementText:'' });
  for (const row of records) for (const id of ['clean', 'remaining', 'linkText']) assert.equal(row.values[id], null);
  const now = Date.parse('2026-11-23T15:59:59Z');
  const rows = projectSmartTable(document, { now }).records;
  const first = rows[0].values;
  assert.equal(first.clean, ' ok ');
  assert.equal(first.dateText, '2026y11月22日');
  assert.equal(first.ownerText, '新作者');
  assert.equal(first.tagText, '待处理-新');
  assert.equal(first.linkText, '新关联记录、未命名记录');
  assert.doesNotMatch(first.linkText, /r_private|r_blank/);
  assert.equal(first.formula, ' ok 1 天前');
  assert.deepEqual(rows.map(row => row.values.remaining), ['1 天前', '今天', '1 天后', null]);

  const filters = [{ fieldId:'remaining', operator:'contains', value:'前' }];
  assert.deepEqual(projectSmartTable(document, { now, options:{ filters } }).records.map(row => row.id), ['past']);
  const afterMidnight = Date.parse('2026-11-23T16:00:00Z');
  assert.deepEqual(projectSmartTable(document, { now:afterMidnight }).records.map(row => row.values.remaining), ['2 天前', '1 天前', '今天', null]);
  assert.deepEqual(projectSmartTable(document, { now:afterMidnight, options:{ filters } }).records.map(row => row.id), ['past', 'present']);
});

test('utility definitions reject manual data, cross-table link cycles and invalidated dependencies', () => {
  const document = normalizeSmartDocument(utilityFixture());
  const apply = (...ops) => applySmartDocumentOperations(document, ops.map(op => ({ tableId:'tasks', ...op })));
  const update = (fieldId, patch) => ({ type:'field:update', fieldId, patch });
  for (const fieldId of ['clean', 'remaining']) {
    assert.throws(() => apply({ type:'record:update', recordId:'past', values:{ [fieldId]:'fake' } }), /不能直接编辑/u);
    const invalid = utilityFixture();
    invalid.tables[0].records[0].values[fieldId] = 'fake';
    assert.throws(() => normalizeSmartDocument(invalid), /不能存放手填值/u);
  }
  assert.throws(() => apply({ type:'field:remove', fieldId:'title' }), /来源字段/u);
  assert.throws(() => apply(update('deadline', { type:'text' })), /来源字段/u);
  assert.throws(() => apply(update('remaining', { transformSettings:{ sourceFieldId:'title' } })), /来源字段/u);
  for (const sourceFieldId of ['clean', 'formula']) {
    assert.throws(() => apply(update('clean', { transformSettings:{ sourceFieldId, searchText:'x' } })), /循环引用/u);
  }
  const refersBackToLink = 'CONCAT(tasks![linkText])';
  const sourceUpdate = { ...update('display', { formula:refersBackToLink }), tableId:'target' };
  assert.doesNotThrow(() => apply(sourceUpdate),
    'A view title alias is not a dependency of the linked record name');
  const primaryFormula = utilityFixture();
  primaryFormula.tables[1].fields.reverse();
  assert.throws(() => applySmartDocumentOperations(normalizeSmartDocument(primaryFormula), [sourceUpdate]), /循环引用/u);
  const fieldSchema = SMART_DOCUMENT_SCHEMA.properties.tables.items.properties.fields.items;
  assert.ok(fieldSchema.properties.type.enum.includes('textReplace'));
  assert.ok(fieldSchema.properties.type.enum.includes('countdown'));
  for (const [type, keys] of [['textReplace', ['sourceFieldId', 'searchText']], ['countdown', ['sourceFieldId']], ['fieldCount', ['sourceFieldId']]]) {
    const constraint = fieldSchema.allOf.find(rule => {
      const condition = rule.if?.properties?.type;
      return rule.then?.properties?.transformSettings && (condition?.const === type || condition?.enum?.includes(type));
    });
    const settings = constraint?.then?.properties?.transformSettings;
    assert.deepEqual(settings?.required, keys);
    assert.equal(settings.additionalProperties, false);
    assert.ok(!Object.hasOwn(settings.properties, 'mode'));
  }
});

test('week transforms persist settings and recalculate read-only cells and dependent formulas', () => {
  const { tables, ...base } = utilityFixture();
  const document = normalizeSmartDocument({ ...base, tables:[{
    ...tables[0],
    fields:[
      { id:'date', type:'date', title:'日期' },
      { id:'annual', type:'yearWeek', title:'年度第几周', transformSettings:{ sourceFieldId:'date', mode:'yearWeek' } },
      { id:'monthly', type:'monthWeek', title:'月度第几周', transformSettings:{ sourceFieldId:'date', mode:'naturalWeek' } },
      { id:'combined', type:'formula', title:'组合', formula:'CONCAT([@annual]," / ",[@monthly])' },
    ],
    records:[{ id:'r', values:{ date:'2026-11-02' } }],
  }] });
  const restored = normalizeSmartDocument(JSON.parse(JSON.stringify(document)));
  assert.deepEqual(restored.tables[0].fields.slice(1, 3).map(field => field.transformSettings),
    [{ sourceFieldId:'date', mode:'yearWeek' }, { sourceFieldId:'date', mode:'naturalWeek' }]);
  assert.deepEqual(restored.tables[0].records[0].values, { date:'2026-11-02', annual:null, monthly:null, combined:null });
  const result = doc => projectSmartRecords(doc, doc.tables[0])[0].values.combined;
  assert.equal(result(restored), '2026年第45周 / 11月第1周');
  const apply = op => applySmartDocumentOperations(restored, [{ tableId:'tasks', ...op }]);
  const edited = apply({ type:'record:update', recordId:'r', values:{ date:'2026-11-09' } });
  assert.equal(result(edited), '2026年第46周 / 11月第2周');
  assert.throws(() => apply({ type:'record:update', recordId:'r', values:{ annual:'2026年第5周' } }), /不能直接编辑/u);
  assert.throws(() => apply({ type:'field:remove', fieldId:'date' }), /来源字段/u);
});
