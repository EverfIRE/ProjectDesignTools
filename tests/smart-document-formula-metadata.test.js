import assert from 'node:assert/strict';
import test from 'node:test';
import { applySmartDocumentOperations, createSmartDocument, normalizeSmartDocument } from '../public/core/smart-document.js';
import { parseSmartFormula } from '../public/core/smart-document-formula.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';
import { planFieldBatch } from '../public/smart-document-batch.js';

const tableId = 'table_1';
const field = (id, formula, table = tableId) => ({
  type: 'field:add', tableId: table, field: { id, title: id, type: 'formula', formula },
});
const record = { type: 'record:add', tableId, record: { id: 'r1', values: { field_1: '样本' } } };

test('FORMULATEXT reads the configured field formula even when its value fails to calculate', () => {
  const expression = '=1 / 0';
  const source = applySmartDocumentOperations(createSmartDocument(), [
    field('broken_formula', expression),
    field('formula_text', 'FORMULATEXT([@broken_formula])'),
    record,
  ]);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(source)));
  const [row] = projectSmartTable(reopened).records;
  assert.equal(row.values.formula_text, expression);
  assert.equal(row.values.broken_formula, null);
  assert.ok(row.issues.some(issue => issue.fieldId === 'broken_formula' && issue.code === 'formula'));
  assert.ok(!row.issues.some(issue => issue.fieldId === 'formula_text'));
});

test('FORMULATEXT keeps stable references across source table and formula-field renames', () => {
  const expression = '=3 + 4';
  const linked = applySmartDocumentOperations(createSmartDocument(), [
    { type: 'table:add', table: { id: 'catalog', title: '报价' } },
    field('price_formula', expression, 'catalog'),
    field('formula_text', 'FORMULATEXT(catalog![price_formula])'),
    record,
  ]);
  const source = applySmartDocumentOperations(linked, [
    { type: 'table:update', tableId: 'catalog', patch: { title: '历史报价' } },
    { type: 'field:update', tableId: 'catalog', fieldId: 'price_formula', patch: { title: '报价公式' } },
  ]);
  const { table, records } = projectSmartTable(source, { tableId });
  assert.equal(source.tables.find(item => item.id === 'catalog').records.length, 0);
  assert.equal(table.fields.find(item => item.id === 'formula_text').formula, 'FORMULATEXT(catalog![price_formula])');
  assert.equal(records[0].values.formula_text, expression);
});

test('FORMULATEXT rejects missing or computed metadata targets and reports ordinary fields as missing formulas', () => {
  assert.throws(() => parseSmartFormula('FORMULATEXT()'), /参数数量/u);
  const source = applySmartDocumentOperations(createSmartDocument(), [
    field('plain_field', 'IFNA(FORMULATEXT([@field_1]),"无公式")'),
    field('text_target', 'IFERROR(FORMULATEXT("constructor"),"无引用")'),
    record,
  ]);
  const [row] = projectSmartTable(source).records;
  assert.equal(row.values.plain_field, '无公式');
  assert.equal(row.values.text_target, '无引用');
});

test('current-record batch expressions can copy stored formula text into an ordinary field', () => {
  const expression = '=1 / 0';
  const document = applySmartDocumentOperations(createSmartDocument(), [
    field('broken_formula', expression),
    record,
  ]);
  const [table] = document.tables;
  const result = planFieldBatch({ document, table, view: table.views[0] }, 'field_1', 'FORMULATEXT([@broken_formula])');
  assert.equal(result.changes[0].value, expression);
  assert.equal(result.operations[0].values.field_1, expression);
  assert.equal(table.records[0].values.field_1, '样本');
});

test('table metadata follows the table that owns the formula when projections read another table', () => {
  const source = applySmartDocumentOperations(createSmartDocument(), [
    { type: 'table:add', table: { id: 'catalog', title: '报价' } },
    field('table_number', 'SHEET()', 'catalog'),
    field('table_name', 'SHEETNAME()', 'catalog'),
    { type: 'record:add', tableId: 'catalog', record: { id: 'catalog_row' } },
    field('table_number', 'SHEET()'),
    field('table_name', 'SHEETNAME()'),
    field('catalog_metadata', 'SUM(catalog![table_number]) & ":" & INDEX(catalog![table_name],1)'),
    record,
  ]);
  const [row] = projectSmartTable(source, { tableId }).records;
  assert.equal(row.values.table_number, 1);
  assert.equal(row.values.table_name, '数据表1');
  assert.equal(row.values.catalog_metadata, '2:报价');
});

test('direct sheet metadata references track table order and title even when values are empty or invalid', () => {
  const document = applySmartDocumentOperations(createSmartDocument(), [
    { type: 'table:add', table: { id: 'catalog', title: '报价' } },
    field('broken_formula', '=1 / 0'),
    field('local_number', 'SHEET(table_1![broken_formula])'),
    field('local_name', 'SHEETNAME([#field_1])'),
    field('remote_number', 'SHEET(catalog![field_1])'),
    field('remote_name', 'SHEETNAME(catalog![field_1])'),
    record,
  ]);
  const reordered = applySmartDocumentOperations(document, [
    { type: 'table:add', index: 0, table: { id: 'front', title: '封面' } },
    { type: 'table:update', tableId: 'catalog', patch: { title: '历史报价' } },
  ]);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(reordered)));
  const [row] = projectSmartTable(reopened, { tableId }).records;
  assert.equal(row.values.local_number, 2);
  assert.equal(row.values.local_name, '数据表1');
  assert.equal(row.values.remote_number, 3);
  assert.equal(row.values.remote_name, '历史报价');
  assert.equal(reopened.tables[2].records.length, 0);
});

test('sheet metadata reports unsupported references and extra arguments', () => {
  assert.throws(() => parseSmartFormula('SHEET([@field_1], [@field_1])'), /参数数量/u);
  const source = applySmartDocumentOperations(createSmartDocument(), [
    field('literal', 'IFERROR(SHEET("不存在的表"),"表不存在")'),
    field('computed', 'IFERROR(SHEETNAME([@field_1] & ""),"需直接引用")'),
    field('range', 'IFERROR(SHEET([@[field_1]:[field_1]]),"需直接引用")'),
    record,
  ]);
  const [row] = projectSmartTable(source).records;
  assert.equal(row.values.literal, '表不存在');
  assert.equal(row.values.computed, '需直接引用');
  assert.equal(row.values.range, '需直接引用');
});

test('SHEET looks up text titles by their saved position and rejects numeric or ambiguous names', () => {
  const document = applySmartDocumentOperations(createSmartDocument(), [
    { type:'table:add', table:{ id:'catalog', title:'报价' } },
    { type:'table:add', index:0, table:{ id:'archive', title:'历史' } },
    { type:'table:add', table:{ id:'duplicate', title:'历史' } },
    field('named', 'SHEET("报价")'),
    field('computed_title', 'SHEET("数据表" & "1")'),
    field('numeric', 'IFERROR(SHEET(1),"无表")'),
    field('ambiguous', 'IFERROR(SHEET("历史"),"重名")'),
    record,
  ]);
  const [row] = projectSmartTable(document, { tableId }).records;
  const { named, computed_title, numeric, ambiguous } = row.values;
  assert.deepEqual({ named, computed_title, numeric, ambiguous }, { named:3, computed_title:2, numeric:'无表', ambiguous:'重名' });
});

test('SHEET looks up direct fields by their owning table and computes names from expressions', () => {
  const document = applySmartDocumentOperations(createSmartDocument(), [
    { type: 'table:add', table: { id: 'catalog', title: '报价' } },
    field('named_row', 'IFERROR(SHEET([@field_1]),"无表")'),
    field('local_column', 'IFERROR(SHEET([#field_1]),"无表")'),
    field('value_name', 'IFERROR(SHEET([@field_1]&""),"无表")'),
    field('current_table', 'SHEET()'),
    field('failed_name', '1/0'),
    field('failed_row', 'IFERROR(SHEET([@failed_name]),"无表")'),
    record,
    { type: 'record:add', tableId, record: { id: 'r2', values: { field_1: '报价' } } },
    { type: 'record:add', tableId, record: { id: 'r3', values: {} } },
  ]);
  assert.deepEqual(projectSmartTable(document, { tableId }).records.map(({ values }) =>
    [values.named_row, values.local_column, values.current_table, values.failed_row, values.value_name]),
  [[1, 1, 1, 1, '无表'], [1, 1, 1, 1, 2], [1, 1, 1, 1, '无表']]);
});

test('SHEETSNAME lists tables in saved order, exposing the leading name to scalar formulas', () => {
  const document = applySmartDocumentOperations(createSmartDocument(), [
    { type:'table:add', table:{ id:'catalog', title:'报价' } },
    { type:'table:add', index:0, table:{ id:'front', title:'封面' } },
    field('head', 'SHEETSNAME()'),
    field('combined', 'SHEETSNAME() & "/" & LEN(SHEETSNAME())'),
    field('all_tables', 'TEXTJOIN("~",TRUE,SHEETSNAME(,1,0))'),
    field('omitted', 'TEXTJOIN("~",TRUE,SHEETSNAME(,,))'),
    field('other_tables', 'TEXTJOIN("~",TRUE,SHEETSNAME(,0,1))'),
    field('table_count', 'COUNTA(SHEETSNAME())'),
    field('second', 'INDEX(SHEETSNAME(),2)'),
    record,
  ]);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(document)));
  const [row] = projectSmartTable(reopened, { tableId }).records;
  const { head, combined, all_tables, omitted, other_tables, table_count, second } = row.values;
  assert.deepEqual({ head, combined, all_tables, omitted, other_tables, table_count, second }, {
    head:'封面', combined:'封面/2', all_tables:'封面~数据表1~报价', omitted:'封面~数据表1~报价',
    other_tables:'封面~报价', table_count:3, second:'数据表1',
  });
});

test('SHEETSNAME handles an empty remaining list and rejects unsupported reference and option values', () => {
  assert.throws(() => parseSmartFormula('SHEETSNAME(,0,0,0)'), /参数数量/u);
  const document = applySmartDocumentOperations(createSmartDocument(), [
    field('other_tables', 'SHEETSNAME(,0,1)'),
    field('other_count', 'COUNTA(SHEETSNAME(,0,1))'),
    field('named', 'IFERROR(SHEETSNAME("数据表1"),"无效")'),
    field('local', 'IFERROR(SHEETSNAME([@field_1]),"无效")'),
    field('column', 'IFERROR(SHEETSNAME([#field_1]),"无效")'),
    field('direction', 'IFERROR(SHEETSNAME(,2,0),"无效")'),
    field('scope', 'IFERROR(SHEETSNAME(,0,2),"无效")'),
    record,
  ]);
  const [row] = projectSmartTable(document, { tableId }).records;
  const { other_tables, other_count, named, local, column, direction, scope } = row.values;
  assert.deepEqual({ other_tables, other_count, named, local, column, direction, scope }, {
    other_tables:null, other_count:0, named:'无效', local:'无效', column:'无效', direction:'无效', scope:'无效',
  });
});

test('INDEX uses SHEETSNAME direction when row and column are both provided', () => {
  const document = applySmartDocumentOperations(createSmartDocument(), [
    { type:'table:add', table:{ id:'catalog', title:'报价' } },
    { type:'table:add', table:{ id:'archive', title:'归档' } },
    field('horizontal_list_index', 'INDEX(SHEETSNAME(,0,0),2)'),
    field('vertical_list_index', 'INDEX(SHEETSNAME(,1,0),2)'),
    field('horizontal_column_index', 'INDEX(SHEETSNAME(,0,0),1,2)'),
    field('horizontal_row_index', 'IFERROR(INDEX(SHEETSNAME(,0,0),2,1),"超出范围")'),
    field('vertical_column_index', 'IFERROR(INDEX(SHEETSNAME(,1,0),1,2),"超出范围")'),
    field('vertical_row_index', 'INDEX(SHEETSNAME(,1,0),2,1)'),
    field('other_tables', 'INDEX(SHEETSNAME(,,1),1,2)'),
    record,
  ]);
  const [row] = projectSmartTable(normalizeSmartDocument(JSON.parse(JSON.stringify(document))), { tableId }).records;
  assert.deepEqual(row.values, {
    field_1: '样本', field_2: null, field_3: null, horizontal_list_index: '报价', vertical_list_index: '报价',
    horizontal_column_index: '报价', horizontal_row_index: '超出范围',
    vertical_column_index: '超出范围', vertical_row_index: '报价', other_tables: '归档',
  });
});

test('current-record batch expressions can read the owning table metadata', () => {
  const document = applySmartDocumentOperations(createSmartDocument(), [
    { type: 'table:add', index: 0, table: { id: 'front', title: '封面' } },
    record,
  ]);
  const table = document.tables[1];
  const result = planFieldBatch({ document, table, view: table.views[0] }, 'field_1', 'SHEET() & ":" & SHEETNAME([@field_1])');
  assert.equal(result.changes[0].value, '2:数据表1');
});

test('field batch expressions share the ordered table metadata used by formula fields', () => {
  const document = applySmartDocumentOperations(createSmartDocument(), [
    { type:'table:add', index:0, table:{ id:'front', title:'封面' } },
    record,
  ]);
  const table = document.tables[1];
  const result = planFieldBatch({ document, table, view:table.views[0] }, 'field_1', 'SHEET("封面") & ":" & TEXTJOIN("~",TRUE,SHEETSNAME())');
  assert.equal(result.changes[0].value, '1:封面~数据表1');
});

test('imported dashboard names contribute to sheet numbering in cells and batches', () => {
  const document = applySmartDocumentOperations(createSmartDocument(), [
    { type:'table:add', table:{ id:'stock', title:'库存' } },
    field('running', 'SHEET()'),
    field('named', 'SHEET("经营看板")'),
    field('named_table', 'SHEET("库存")'),
    field('cross_reference', 'SHEET(stock![field_1])'),
    field('ordered', 'TEXTJOIN("~",TRUE,SHEETSNAME())'),
    field('other', 'TEXTJOIN("~",TRUE,SHEETSNAME(,1,1))'),
    record,
  ]);
  document.formulaDashboards = [{ title:'首页看板' }, { title:'经营看板', afterTableId:tableId }];
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(document)));
  assert.deepEqual(reopened.formulaDashboards, document.formulaDashboards);
  const [row] = projectSmartTable(reopened, { tableId }).records;
  const { running, named, named_table, cross_reference, ordered, other } = row.values;
  assert.deepEqual({ running, named, named_table, cross_reference, ordered, other }, {
    running:2, named:3, named_table:4, cross_reference:4,
    ordered:'首页看板~数据表1~经营看板~库存', other:'首页看板~经营看板~库存',
  });
  const [table] = reopened.tables;
  const batch = planFieldBatch({ document:reopened, table, view:table.views[0] }, 'field_1', 'SHEET() & ":" & SHEET("经营看板") & ":" & INDEX(SHEETSNAME(,0),1,3)');
  assert.equal(batch.changes[0].value, '2:3:经营看板');
});

test('deleting tables reanchors dashboard names without changing the remaining sheet order', () => {
  const document = applySmartDocumentOperations(createSmartDocument(), [
    { type:'table:add', table:{ id:'stock', title:'库存' } },
    { type:'table:add', table:{ id:'archive', title:'归档' } },
  ]);
  document.formulaDashboards = [
    { title:'库存看板', afterTableId:'stock' }, { title:'总览' },
    { title:'每日看板', afterTableId:tableId }, { title:'库存明细', afterTableId:'stock' },
  ];
  const next = applySmartDocumentOperations(document, [{ type:'table:remove', tableId:'stock' }]);
  assert.deepEqual(next.formulaDashboards, [
    { title:'总览' }, { title:'每日看板', afterTableId:tableId },
    { title:'库存看板', afterTableId:tableId }, { title:'库存明细', afterTableId:tableId },
  ]);
  const last = applySmartDocumentOperations(next, [{ type:'table:remove', tableId }]);
  assert.deepEqual(last.formulaDashboards.map(item => [item.title, item.afterTableId]), [
    ['总览', undefined], ['每日看板', undefined], ['库存看板', undefined], ['库存明细', undefined],
  ]);
});

test('dashboard formula metadata validates titles and references and is optional in saved tables', () => {
  const document = createSmartDocument();
  assert.deepEqual(normalizeSmartDocument({ ...document, formulaDashboards:[] }), document);
  for (const [formulaDashboards, error] of [
    [[{ title:'  ' }], /title/], [[{ title:'x'.repeat(257) }], /title/],
    [[{ title:'看板', afterTableId:'gone' }], /afterTableId/], [[{ title:'看板', reports:[] }], /reports/],
    [Array.from({ length:51 }, () => ({ title:'看板' })), /50/],
  ]) assert.throws(() => normalizeSmartDocument({ ...document, formulaDashboards }), error);
});
