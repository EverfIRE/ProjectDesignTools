import test from 'node:test';
import assert from 'node:assert/strict';
import { convertWpsDbsheetSnapshot as convert } from '../public/core/wps-dbsheet-import.js';
import { applySmartDocumentOperations, normalizeSmartDocument } from '../public/core/smart-document.js';
import { formatSmartValue, projectSmartTable } from '../public/core/smart-document-query.js';
import { exportStandaloneResource, parseStandaloneResourceFile } from '../public/resource-import.js';
import { prepareLocalBackup, readProjectBackup } from '../public/project-transfer.js';
import { createLocalProject } from '../public/wiki-demo.js';

const field = (id, name, type = 'Number', data) => ({ id, name, type, ...(data ? { data } : {}) });
const row = (id, values) => ({ id, fields: JSON.stringify(values) });
const table = (id, name, fields, records_count) => ({
  id, name, fields, records_count, sheet_type: 'xlEtDataBaseSheet',
  views: [{ id: 'grid', name: '表格', type: 'Grid', records_count }],
});

function snapshot() {
  return {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '公式快照',
    schema: { sheets: [table(7, '主表', [
      field('T', '标题', 'MultiLineText'),
      field('profit/source', '单件盈利'),
      field('N', '件数'),
      field('P', '公式', 'Formula', {
        formula: '=[单件盈利]*[件数]', number_format: '0.00%', value_type: 'Fvt_number',
      }),
      field('S', '嵌套公式', 'Formula', {
        formula: '=[@公式]+[@件数]', number_format: '0_ ', value_type: 'Fvt_number',
      }),
      field('Q', '带引号', 'Formula', {
        formula: '=CONCAT("[不存在]",[@标题],"""文本""")', value_type: 'Fvt_Text',
      }),
    ], 2)] },
    recordsBySheet: { 7: [
      row('r1', { T: '甲', 'profit/source': 0.125, N: 2, P: 0.25, S: 2.25, Q: '[不存在]甲"文本"' }),
      row('r2', { T: '乙', 'profit/source': 0.5, N: 1, P: 0.5, S: 1.5, Q: '[不存在]乙"文本"' }),
    ] },
  };
}

test('V7 preserves an explicitly empty formula field and rejects nonempty cached results', () => {
  const input = snapshot();
  input.schema.sheets[0].fields.push(field('B', '尚未编辑', 'Formula', { formula: '' }));
  input.recordsBySheet[7][0] = row('r1', { ...JSON.parse(input.recordsBySheet[7][0].fields), B: '' });
  const document = convert(input);
  const blank = document.tables[0].fields.at(-1);
  assert.equal(blank.formula, '');
  assert.equal(blank.type, 'formula');
  assert.deepEqual(projectSmartTable(document).records.map(record => record.values[blank.id]), [null, null]);
  input.recordsBySheet[7][1] = row('r2', { ...JSON.parse(input.recordsBySheet[7][1].fields), B: 7 });
  assert.throws(() => convert(input), /尚未编辑.*与 WPS 原始值不同/u);
});

test('V7 preserves the current-record and whole-column scopes in SHEET', () => {
  const input = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '表项核对',
    schema: { sheets: [table(7, '主表', [
      field('T', '文本', 'MultiLineText'),
      field('R', '本行表项', 'Formula', { formula: '=SHEET([@文本])', value_type: 'Fvt_number' }),
      field('C', '整列表项', 'Formula', { formula: '=SHEET([文本])', value_type: 'Fvt_number' }),
      field('N', '值查名称', 'Formula', { formula: '=IFERROR(SHEET([@文本]&""),"无表")' }),
    ], 2), table(8, '报价', [field('T', '事项', 'MultiLineText')], 0)] },
    recordsBySheet: { 7: [row('a', { T: '未知', R: 1, C: 1, N: '无表' }), row('b', { T: '报价', R: 1, C: 1, N: 2 })], 8: [] },
  };
  const document = convert(input);
  assert.deepEqual(document.tables[0].fields.slice(1).map(item => item.formula), [
    '=SHEET([@T])', '=SHEET([#T])', '=IFERROR(SHEET([@T]&""),"无表")',
  ]);
  assert.deepEqual(projectSmartTable(document, { tableId: '7' }).records.map(({ values }) =>
    [values.R, values.C, values.N]), [[1, 1, '无表'], [1, 1, 2]]);
  input.recordsBySheet[7][1] = row('b', { T: '报价', R: 1, C: 2, N: 2 });
  assert.throws(() => convert(input), /整列表项.*与 WPS 原始值不同/u);
});

test('V7 imports the WPS duplicate-customer formula with a bare automatic link field', () => {
  const input = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '重复客户核对',
    schema: { sheets: [table(7, '客户信息', [
      field('T', '客户名称', 'MultiLineText'),
      field('L', '关联本表', 'Link', { link_sheet: 7, is_auto: true, multiple_links: true,
        filter: { mode: 'And', conditions: [{ current_sheet_field_id: 'T', link_sheet_field_id: 'T' }] } }),
      field('R', '是否重复客户', 'Formula', { formula: '=IF(COUNTA([关联本表])>1,"重复客户","")', value_type: 'Fvt_Text' }),
    ], 3)] },
    recordsBySheet: { 7: [
      row('a', { T: '甲', L: ['a', 'b'], R: '重复客户' }),
      row('b', { T: '甲', L: ['a', 'b'], R: '重复客户' }),
      row('c', { T: '乙', L: ['c'], R: '' }),
    ] },
  };
  const doc = convert(input);
  assert.equal(doc.tables[0].fields.at(-1).formula, '=IF(COUNTA([@L])>1,"重复客户","")');
  assert.deepEqual(projectSmartTable(doc).records.map(({ values }) => values.R), ['重复客户', '重复客户', '']);
  input.recordsBySheet[7][2] = row('c', { T: '乙', L: ['c'], R: '重复客户' });
  assert.throws(() => convert(input), /是否重复客户.*与 WPS 原始值不同/u);
});

test('V7 imports the CRM follow-up formula using the same row date for ISBLANK and NOW arithmetic', () => {
  const capturedAt = '2026-11-30T04:00:00.000Z';
  const authored = '=IF(AND(ISBLANK([最新跟进时间])=FALSE,(NOW()-[最新跟进时间]<30)),"否","公海客户")';
  const input = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '公海客户核对', capturedAt,
    schema: { sheets: [table(7, '客户信息', [
      field('T', '客户名称', 'MultiLineText'), field('D', '最新跟进时间', 'Date'),
      field('R', '是否公海客户', 'Formula', { formula: authored, value_type: 'Fvt_Text' }),
    ], 3)] },
    recordsBySheet: { 7: [
      row('fresh', { T: '甲', D: '2026/10/31 12:00:01', R: '否' }),
      row('boundary', { T: '乙', D: '2026/10/31 12:00:00', R: '公海客户' }),
      row('blank', { T: '丙', R: '公海客户' }),
    ] },
  };
  const doc = convert(input);
  assert.equal(doc.tables[0].fields.at(-1).formula, '=IF(AND(ISBLANK([@D])=FALSE,(NOW()-[@D]<30)),"否","公海客户")');
  const at = now => projectSmartTable(doc, { now: Date.parse(now) }).records.map(({ values }) => values.R);
  assert.deepEqual(at(capturedAt), ['否', '公海客户', '公海客户']);
  assert.deepEqual(at('2026-11-30T04:00:01.000Z'), ['公海客户', '公海客户', '公海客户']);
  input.recordsBySheet[7][1] = row('boundary', { T: '乙', D: '2026/10/31 12:00:00', R: '否' });
  assert.throws(() => convert(input), /是否公海客户.*与 WPS 原始值不同/u);
});

test('V7 imports RANK with a bare score column and converts a single lookup result', () => {
  const input = {
    format:'wenshu-wps-dbsheet-snapshot', version:1, name:'成绩排名',
    schema:{ sheets:[table(7, '成绩排名', [
      field('T', '姓名', 'MultiLineText'), field('N', '分数'),
      field('L', '分数引用', 'Lookup', { base_type:'3', lookup_sheet_id:8, lookup_field:'S', aggregation:'Origin',
        filter:{ mode:'And', conditions:[{ current_sheet_field_id:'T', link_sheet_field_id:'T' }] } }),
      field('R', '名次', 'Formula', { formula:'=RANK(VALUE([@分数引用]),[分数])', value_type:'Fvt_number' }),
    ], 2), table(8, '成绩来源', [field('T', '姓名', 'MultiLineText'), field('S', '分数文本', 'MultiLineText')], 2)] },
    recordsBySheet:{
      7:[row('a', { T:'甲', N:5, L:['005'], R:2 }), row('b', { T:'乙', N:10, L:['10'], R:1 })],
      8:[row('x', { T:'甲', S:'005' }), row('y', { T:'乙', S:'10' })],
    },
  };
  const document = convert(input);
  const rank = document.tables[0].fields.at(-1);
  assert.equal(rank.formula, '=RANK(VALUE([@L]),[#N])');
  assert.deepEqual(projectSmartTable(document).records.map(record => record.values.R), [2, 1]);
  input.recordsBySheet[7][0] = row('a', { T:'甲', N:5, L:['005'], R:1 });
  assert.throws(() => convert(input), /名次.*与 WPS 原始值不同/u);
});

test('V7 imports the WPS natural-week formula and verifies the year boundary and Monday change', async () => {
  const formula = '=YEAR([生产日期])&TEXT(WEEKNUM([生产日期],2),"年第0周(按自然周)")';
  const expected = ['2025年第53周(按自然周)', '2026年第1周(按自然周)', '2026年第2周(按自然周)'];
  const input = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '按周报工',
    schema: { sheets: [table(7, '报工', [
      field('T', '事项', 'MultiLineText'), field('D', '生产日期', 'Date'),
      field('W', '自然周', 'Formula', { formula, value_type:'Fvt_Text' }),
    ], 3)] },
    recordsBySheet: { 7: ['2025/12/31 23:59:59', '2026/1/4 23:59:59', '2026/1/5 00:00:00'].map((date, i) =>
      row(`r${i}`, { T:'报工', D:date, W:expected[i] })) },
  };
  const document = convert(input);
  assert.equal(document.tables[0].fields[2].formula, '=YEAR([@D])&TEXT(WEEKNUM([@D],2),"年第0周(按自然周)")');
  const resource = parseStandaloneResourceFile('week-report.json', JSON.stringify(input));
  const project = { ...createLocalProject(), resources:[resource] };
  const { blob } = await prepareLocalBackup({ project, assets:[] });
  const restored = (await readProjectBackup(blob)).project.resources[0].smartTable;
  const saved = applySmartDocumentOperations(restored, [
    { type:'field:update', tableId:'7', fieldId:'D', patch:{ title:'实际生产日期' } },
  ]);
  assert.deepEqual(projectSmartTable(saved).records.map(record => record.values.W), expected);
  input.recordsBySheet[7][1] = row('r1', { T:'报工', D:'2026/1/4 23:59:59', W:'2026年第2周(按自然周)' });
  assert.throws(() => convert(input), /自然周.*与 WPS 原始值不同/u);
  input.schema.sheets[0].fields[2].data.formula = '=YEAR([生产日期])+LEN([事项])';
  assert.throws(() => convert(input), /裸字段引用/u);
});

test('V7 imports a dated WPS check-in template with a bare date field and a fixed DATEDIF end date', () => {
  const formula = '=DATEDIF([开始时间],DATE(2024,5,1),"d")';
  const result = field('R', '距离今天', 'Formula', { formula, value_type:'Fvt_number' });
  const captured = [
    row('a',{ T:'甲', D:'2024/4/24 23:59:59', R:7 }),
    row('b',{ T:'乙', D:'2024/5/1 15:30:00', R:0 }),
    row('c',{ T:'丙', D:'2024/5/2 08:00:00', R:-1 }),
  ];
  const input = {
    format:'wenshu-wps-dbsheet-snapshot', version:1, name:'学习打卡',
    schema:{ sheets:[table(7,'打卡记录', [field('T','事项','MultiLineText'), field('D','开始时间','Date'), result],captured.length)] },
    recordsBySheet:{ 7:captured },
  };
  const document = normalizeSmartDocument(JSON.parse(JSON.stringify(convert(input))));
  assert.equal(document.tables[0].fields[2].formula, '=DATEDIF([@D],DATE(2024,5,1),"d")');
  assert.deepEqual(projectSmartTable(document).records.map(({ values }) => values.R), [7,0,-1]);
  captured[2] = row('c',{ T:'丙', D:'2024/5/2 08:00:00', R:1 });
  assert.throws(() => convert(input), /记录 c.*距离今天.*与 WPS 原始值不同/u);
  result.data.formula = '=DATEDIF([开始时间],TODAY(),"d")';
  assert.throws(() => convert(input), /距离今天.*裸字段引用/u);
});

test('V7 imports WPS XLOOKUP string coercion of both qualified and local ranges', () => {
  const authored = `=IF(XLOOKUP([@生产单号]&"",'工序 - 一维'![生产单号]&"",'工序 - 一维'![生产单号]&"","")<>"","已配置","")`;
  const local = '=XLOOKUP([@生产单号]&"",[校验单号]&"",[校验编号]&"","")';
  const input = {
    format:'wenshu-wps-dbsheet-snapshot', version:1, name:'工序核对',
    schema:{ sheets:[table(7, '工序 - 二维', [
      field('T', '工序名称', 'MultiLineText'), field('N', '生产单号'),
      field('C', '校验单号', 'MultiLineText'), field('L', '校验编号'),
      field('S', '配置状态', 'Formula', { formula:authored, value_type:'Fvt_Text' }),
      field('V', '校验结果', 'Formula', { formula:local, value_type:'Fvt_Text' }),
    ], 2), table(8, '工序 - 一维', [field('K', '生产单号', 'MultiLineText')], 2)] },
    recordsBySheet:{
      7:[row('match', { T:'甲', N:123, C:'123', L:0, S:'已配置', V:'0' }),
        row('other', { T:'乙', N:124, C:'00124', L:25, S:'', V:'' })],
      8:[row('known', { K:'123' }), row('padded', { K:'00124' })],
    },
  };
  const document = convert(input);
  assert.equal(document.tables[0].fields.at(-1).formula, '=XLOOKUP([@N]&"",[#C]&"",[#L]&"","")');
  assert.deepEqual(projectSmartTable(document).records.map(record => [record.values.S, record.values.V]), [['已配置','0'],['','']]);
  const changed = applySmartDocumentOperations(document, [
    { type:'record:update', tableId:'8', recordId:'padded', values:{ K:'124' } },
  ]);
  assert.deepEqual(projectSmartTable(changed).records.map(record => record.values.S), ['已配置','已配置']);
  input.recordsBySheet[7][0] = row('match', { T:'甲', N:123, C:'123', L:0, S:'已配置', V:'1' });
  assert.throws(() => convert(input), /校验结果.*与 WPS 原始值不同/u);
});

test('V7 import verifies current Shanghai date arithmetic and leading-zero text against its cached results', t => {
  const now = Date.parse('2025-12-31T16:00:00.000Z');
  let clockReads = 0;
  t.mock.method(Date, 'now', () => clockReads++ === 0 ? now : Date.parse('2026-12-31T16:00:00.000Z'));
  const input = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '文本和日期公式',
    schema: { sheets: [table(7, '文本和日期', [
      field('N', '身份证号', 'MultiLineText'),
      field('A', '年份差', 'Formula', { formula: '=IF(LEN([@身份证号])=18,VALUE(YEAR(TODAY())-MID([@身份证号],7,4)),"非18位身份证")' }),
      field('P', '月日', 'Formula', { formula: '=MID([@身份证号],11,4)', value_type: 'Fvt_Text' }),
      field('Z', '首位与末位', 'Formula', { formula: '=CONCAT(LEFT([@身份证号]),RIGHT([@身份证号]))', value_type: 'Fvt_Text' }),
    ], 1), table(8, '另一张表的今天', [
      field('T', '标题', 'MultiLineText'),
      field('Y', '当前年份', 'Formula', { formula: '=YEAR(TODAY())', value_type: 'Fvt_number' }),
    ], 1)] },
    recordsBySheet: { 7: [row('r1', { N: '000000200103150000', A: 25, P: '0315', Z: '00' })], 8: [row('r1', { T: '记录', Y: 2026 })] },
  };
  const document = convert(input);
  assert.equal(clockReads, 1);
  assert.equal(document.tables[0].records[0].values.A, null);
  const computed = projectSmartTable(document, { now }).records[0].values;
  assert.deepEqual([computed.A, computed.P, computed.Z], [25, '0315', '00']);
  input.recordsBySheet[7][0] = row('r1', { N: '000000200103150000', A: 24, P: '0315', Z: '00' });
  assert.throws(() => convert(input), /年份差.*与 WPS 原始值不同/);
});

test('V7 imports a one-decimal percentage mask without rounding the cached formula result', () => {
  const input = snapshot();
  input.schema.sheets[0].fields[3].data.number_format = '0.0%';
  input.recordsBySheet[7][0] = row('r1', {
    T: '甲', 'profit/source': 0.123456, N: 2, P: 0.246912, S: 2.246912, Q: '[不存在]甲"文本"',
  });
  const result = projectSmartTable(convert(input));
  const field = result.table.fields.find(item => item.id === 'P');
  assert.deepEqual(field.formulaResultFormat, { kind: 'percent', decimalPlaces: 1, showProgress: false });
  assert.equal(result.records[0].values.P, 0.246912);
  assert.equal(formatSmartValue(field, result.records[0].values.P), '24.7%');
});

test('V7 formula definitions bind source names to stable IDs and preserve verified results and formats', () => {
  const document = convert(snapshot());
  const [source] = document.tables;
  const [, profit, , formula, nested, text] = source.fields;
  assert.equal(formula.type, 'formula');
  assert.equal(formula.formula, `=[@${profit.id}]*[@N]`);
  assert.deepEqual(formula.formulaResultFormat, { kind: 'percent', decimalPlaces: 2, showProgress: false });
  assert.equal(nested.formula, '=[@P]+[@N]');
  assert.deepEqual(nested.formulaResultFormat, { kind: 'number', decimalPlaces: 0, useGrouping: false });
  assert.equal(text.formula, '=CONCAT("[不存在]",[@T],"""文本""")');
  assert.deepEqual(source.records.map(record => [record.values.P, record.values.S, record.values.Q]), [
    [null, null, null], [null, null, null],
  ]);
  const projection = projectSmartTable(document);
  assert.deepEqual(projection.records.map(record => [record.values.P, record.values.S, record.values.Q]), [
    [0.25, 2.25, '[不存在]甲"文本"'], [0.5, 1.5, '[不存在]乙"文本"'],
  ]);
  assert.equal(formatSmartValue(formula, projection.records[0].values.P), '25.00%');
  const updated = applySmartDocumentOperations(document, [
    { type: 'field:update', tableId: source.id, fieldId: profit.id, patch: { title: '更名后的盈利' } },
    { type: 'record:update', tableId: source.id, recordId: 'r1', values: { [profit.id]: 0.75 } },
  ]);
  const edited = projectSmartTable(updated).records[0].values;
  assert.deepEqual([edited.P, edited.S], [1.5, 3.5]);
});

test('V7 imports the documented numeric formula with an empty result type and verifies its stored value', () => {
  const input = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '公式快照',
    schema: { sheets: [table(7, '主表', [
      field('A', '标题', 'MultiLineText'),
      field('B', '数字'),
      field('C', '货币', 'Currency', { number_format: '$#,##0.00' }),
      field('e', '公式', 'Formula', { formula: '=[数字]+[货币]', number_format: '0_ ', value_type: '' }),
    ], 1)] },
    recordsBySheet: { 7: [row('r1', { A: '甲', B: 3, C: 9.75, e: 12.75 })] },
  };
  const document = convert(input);
  const formula = document.tables[0].fields.at(-1);
  const result = projectSmartTable(document).records[0].values.e;
  assert.equal(formula.formula, '=[@B]+[@C]');
  assert.deepEqual(formula.formulaResultFormat, { kind: 'number', decimalPlaces: 0, useGrouping: false });
  assert.equal(result, 12.75);
  assert.equal(formatSmartValue(formula, result), '13');
  for (const value of [13, '12.75', [12.75]]) {
    input.recordsBySheet[7][0] = row('r1', { A: '甲', B: 3, C: 9.75, e: value });
    assert.throws(() => convert(input), /记录 r1.*公式.*(数值或文本|WPS 原始值不同)/u);
  }
});

test('V7 formula import verifies the replacement character emitted by WPS CHAR', () => {
  const input = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '字符公式',
    schema: { sheets: [table(7, '主表', [
      field('N', '编码'),
      field('C', '字符', 'Formula', { formula: '=CHAR([@编码])', value_type: 'Fvt_Text' }),
    ], 2)] },
    recordsBySheet: { 7: [row('ascii', { N: 65, C: 'A' }), row('high', { N: 160, C: '\uFFFD' })] },
  };
  const document = convert(input);
  assert.equal(document.tables[0].fields[1].formula, '=CHAR([@N])');
  assert.deepEqual(projectSmartTable(document).records.map(record => record.values.C), ['A', '\uFFFD']);
  input.recordsBySheet[7][1] = row('high', { N: 160, C: '\u00a0' });
  assert.throws(() => convert(input), /字符.*与 WPS 原始值不同/u);
});

test('V7 formula verification follows dependencies through imported Lookup', () => {
  const input = snapshot();
  const main = input.schema.sheets[0];
  main.fields.push(field('L', '关联', 'Link', { link_sheet: 12, is_auto: false, multiple_links: false }));
  main.fields.push(field('K', '引用标签', 'Lookup', {
    link_field: 'L', lookup_field: 'label', aggregation: 'ToString', base_type: 'MultiLineText',
  }));
  main.fields.push(field('R', '标签长度', 'Formula', { formula: '=LEN([@引用标签])', value_type: 'Fvt_number' }));
  input.schema.sheets.push(table(12, '明细', [field('label', '标签', 'MultiLineText')], 1));
  input.recordsBySheet[12] = [row('target', { label: '甲乙' })];
  const [first, second] = input.recordsBySheet[7].map(item => JSON.parse(item.fields));
  input.recordsBySheet[7] = [
    row('r1', { ...first, L: ['target'], K: ['甲乙'], R: 2 }),
    row('r2', { ...second, R: 0 }),
  ];
  const document = convert(input);
  assert.equal(document.tables[0].records[0].values.R, null);
  assert.deepEqual(projectSmartTable(document).records.map(record => record.values.R), [2, 0]);
});

function crossTableSnapshot() {
  return {
    format:'wenshu-wps-dbsheet-snapshot', version:1, name:'跨表公式',
    schema:{ sheets:[table(7, '主表', [
      field('T', '编码', 'MultiLineText'), field('A', '甲'), field('B', '乙'),
      field('P', '查价', 'Formula', {
        formula:"=XLOOKUP([@编码],'备件 ''库存'''![编码],'备件 ''库存'''![报价],0)", value_type:'Fvt_number',
      }),
      field('S', '总价', 'Formula', { formula:'=SUM(源表![金额])', value_type:'Fvt_number' }),
      field('H', '同行合计', 'Formula', { formula:'=SUM(主表![@[甲]:[乙]])', value_type:'Fvt_number' }),
      field('L', '文本', 'Formula', { formula:'="源表![金额]"', value_type:'Fvt_Text' }),
    ], 2), table(8, "备件 '库存'", [field('K', '编码', 'MultiLineText'), field('price/source', '报价')], 2),
    table(9, '源表', [field('M', '金额')], 1)] },
    recordsBySheet:{
      7:[row('r1', { T:'A', A:1, B:2, P:10, S:30, H:3, L:'源表![金额]' }),
        row('r2', { T:'缺少', A:5, B:2, P:0, S:30, H:7, L:'源表![金额]' })],
      8:[row('k1', { K:'A', 'price/source':10 }), row('k2', { K:'B', 'price/source':20 })],
      9:[row('m1', { M:30 })],
    },
  };
}

test('V7 keeps XLOOKUP wildcard mode and verifies its raw cached result', () => {
  const expression = '=XLOOKUP("*"&[@关键词]&"*",商品![名称],商品![名称],"无",2,-1)';
  const input = {
    format:'wenshu-wps-dbsheet-snapshot', version:1, name:'商品筛选',
    schema:{ sheets:[
      table(7, '查询', [field('Term', '关键词', 'MultiLineText'), field('Result', '匹配', 'Formula', {
        formula:expression, value_type:'Fvt_Text',
      })], 2),
      table(8, '商品', [field('Title', '名称', 'MultiLineText')], 3),
    ] },
    recordsBySheet:{
      7:[row('red', { Term:'红色', Result:'红色T恤' }), row('missing', { Term:'黑色', Result:'无' })],
      8:[row('first', { Title:'红色连衣裙' }), row('second', { Title:'蓝色外套' }), row('third', { Title:'红色T恤' })],
    },
  };
  const document = normalizeSmartDocument(JSON.parse(JSON.stringify(convert(input))));
  const [queries, products] = document.tables;
  assert.equal(queries.fields[1].formula, `=XLOOKUP("*"&[@Term]&"*",${products.id}![Title],${products.id}![Title],"无",2,-1)`);
  assert.deepEqual(projectSmartTable(document).records.map(({ values }) => values.Result), ['红色T恤', '无']);
  input.recordsBySheet[7][0] = row('red', { Term:'红色', Result:'红色连衣裙' });
  assert.throws(() => convert(input), /查询.*记录 red.*匹配.*与 WPS 原始值不同/u);
});

test('V7 verifies a binary XLOOKUP with WPS column constants and retains the expression for editing', () => {
  const expression = '=XLOOKUP([@阈值],{9;7;7;2},{900;71;72;20},"无",-1,-2)';
  const input = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '合成阈值',
    schema: { sheets: [table(7, '查找', [field('N', '阈值', 'Number'), field('R', '结果', 'Formula', {
      formula: expression,
    })], 3)] },
    recordsBySheet: { 7: [row('exact', { N: 7, R: 72 }), row('next', { N: 8, R: 71 }), row('missing', { N: 1, R: '无' })] },
  };
  const document = normalizeSmartDocument(JSON.parse(JSON.stringify(convert(input))));
  assert.equal(document.tables[0].fields[1].formula, expression.replace('阈值', 'N'));
  assert.deepEqual(projectSmartTable(document).records.map(({ values }) => values.R), [72, 71, '无']);
  input.recordsBySheet[7][0] = row('exact', { N: 7, R: 71 });
  assert.throws(() => convert(input), /查找.*记录 exact.*结果.*与 WPS 原始值不同/u);
});

test('V7 verifies the WPS multitable XLOOKUP inventory threshold example and recalculates after import', () => {
  const expression = "=XLOOKUP([@现存量],'库存数量 -分类判断'![数字],'库存数量 -分类判断'![分类],,-1)";
  const input = {
    format:'wenshu-wps-dbsheet-snapshot', version:1, name:'库存预警',
    schema:{ sheets:[
      table(7, '现存量明细', [field('Amount', '现存量'), field('Level', '预警', 'Formula', {
        formula:expression, value_type:'Fvt_Text',
      })], 3),
      table(8, '库存数量 -分类判断', [field('Threshold', '数字'), field('Name', '分类', 'MultiLineText')], 3),
    ] },
    recordsBySheet:{
      7:[row('low', { Amount:200, Level:'告急' }), row('middle', { Amount:500, Level:'偏少' }),
        row('boundary', { Amount:800, Level:'适中' })],
      8:[row('first', { Threshold:0, Name:'告急' }), row('second', { Threshold:300, Name:'偏少' }),
        row('third', { Threshold:800, Name:'适中' })],
    },
  };
  const document = normalizeSmartDocument(JSON.parse(JSON.stringify(convert(input))));
  const [inventory, thresholds] = document.tables;
  assert.match(inventory.fields[1].formula, /,,\s*-1\)$/u);
  const levels = current => projectSmartTable(current, { tableId:inventory.id }).records.map(({ values }) => values.Level);
  assert.deepEqual(levels(document), ['告急', '偏少', '适中']);
  const updated = applySmartDocumentOperations(document, [{ type:'record:update', tableId:thresholds.id,
    recordId:'second', values:{ Threshold:550 } }]);
  assert.deepEqual(levels(updated), ['告急', '告急', '适中']);
  input.recordsBySheet[7][1] = row('middle', { Amount:500, Level:'过期结果' });
  assert.throws(() => convert(input), /现存量明细.*记录 middle.*预警.*与 WPS 原始值不同/u);
});

test('V7 converts named table columns and same-table row ranges to stable references and verifies scalar results', () => {
  const document = normalizeSmartDocument(JSON.parse(JSON.stringify(convert(crossTableSnapshot()))));
  const [main, stock, source] = document.tables;
  const price = stock.fields[1].id;
  assert.deepEqual(main.fields.slice(-4).map(item => item.formula), [
    `=XLOOKUP([@T],${stock.id}![K],${stock.id}![${price}],0)`, `=SUM(${source.id}![M])`,
    '=SUM([@[A]:[B]])', '="源表![金额]"',
  ]);
  const edited = applySmartDocumentOperations(document, [
    { type:'table:update', tableId:stock.id, patch:{ title:'新版备件' } },
    { type:'field:update', tableId:stock.id, fieldId:price, patch:{ title:'改名报价' } },
    { type:'record:update', tableId:stock.id, recordId:'k1', values:{ [price]:15 } },
  ]);
  assert.deepEqual(projectSmartTable(edited, { tableId:main.id }).records.map(({values}) => [values.P, values.S, values.H, values.L]), [
    [15,30,3,'源表![金额]'], [0,30,7,'源表![金额]'],
  ]);
  const stale = crossTableSnapshot();
  stale.recordsBySheet[8][0] = row('k1', { K:'A', 'price/source':15 });
  assert.throws(() => convert(stale), /主表.*记录 r1.*查价.*与 WPS 原始值不同/u);
});

test('V7 imports the bracketed WPS work-order lookup and verifies the cached values', () => {
  const input = crossTableSnapshot();
  const [main, source] = input.schema.sheets;
  main.fields[0].name = '工单号';
  main.fields[3].data = { formula:'=XLOOKUP([工单号], [工单明细表!工单号], [工单明细表!工单数量], "")' };
  source.name = '工单明细表';
  source.fields[0].name = '工单号';
  source.fields[1].name = '工单数量';
  const first = JSON.parse(input.recordsBySheet[7][0].fields);
  const second = { ...JSON.parse(input.recordsBySheet[7][1].fields), P:'' };
  input.recordsBySheet[7][1] = row('r2', second);
  const document = convert(input);
  const [plan, work] = document.tables;
  assert.equal(plan.fields[3].formula, `=XLOOKUP([@T], ${work.id}![K], ${work.id}![${work.fields[1].id}], "")`);
  assert.deepEqual(projectSmartTable(document).records.map(({ values }) => values.P), [10, '']);
  input.recordsBySheet[7][0] = row('r1', { ...first, P:99 });
  assert.throws(() => convert(input), /查价.*与 WPS 原始值不同/u);
  source.fields.push(field('duplicate', '工单数量'));
  assert.throws(() => convert(input), /跨表引用「工单明细表!工单数量」存在歧义/u);
});

test('V7 rejects ambiguous qualified references, cross-table row ranges and unknown native scope tags', () => {
  for (const [formula, error] of [
    ['=SUM(未知![金额])', /唯一定位源数据表.*未知/u],
    ['=SUM(源表![缺少])', /唯一定位源字段.*缺少/u],
    ['=SUM(源表![#金额])', /编码/u],
    ['=SUM(源表![@金额])', /编码/u],
    ['=SUM(源表![@[金额]:[金额]])', /跨表行范围/u],
  ]) {
    const input = crossTableSnapshot();
    input.schema.sheets[0].fields[4].data.formula = formula;
    assert.throws(() => convert(input), error);
  }
  const sameTableName = crossTableSnapshot();
  sameTableName.schema.sheets[1].name = '源表';
  assert.throws(() => convert(sameTableName), /无法唯一定位源数据表「源表」/u);
  const sameFieldName = crossTableSnapshot();
  sameFieldName.schema.sheets[2].fields.push(field('N', '金额'));
  assert.throws(() => convert(sameFieldName), /无法唯一定位源字段「金额」/u);
});

test('cross-table V7 formulas survive standalone resource export and project ZIP restore', async () => {
  const resource = parseStandaloneResourceFile('cross.snapshot.json', JSON.stringify(crossTableSnapshot()));
  const document = resource.smartTable;
  const standalone = parseStandaloneResourceFile('roundtrip.json', exportStandaloneResource(resource)).smartTable;
  const { blob } = await prepareLocalBackup({ project:{ ...createLocalProject(), resources:[resource] }, assets:[] });
  const restored = (await readProjectBackup(blob)).project.resources[0].smartTable;
  for (const roundtrip of [standalone, restored]) {
    assert.deepEqual(roundtrip, document);
    assert.deepEqual(projectSmartTable(roundtrip).records.map(({ values }) => [values.P, values.S, values.H]), [[10,30,3], [0,30,7]]);
  }
});

function conditionalRangeSnapshot() {
  return {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '条件合计',
    schema: { sheets: [table(7, '明细', [
      field('T', '项目', 'MultiLineText'), field('amount/source', '金额'),
      field('P', '同组小计', 'Formula', { formula: '=SUMIF([项目],[@项目],[金额])', value_type: 'Fvt_number' }),
      field('Q', '累计小计', 'Formula', { formula: '=IF([@金额]>0,SUMIFS([金额],[项目],[@项目],[金额],"<="&[@金额]),0)', value_type: 'Fvt_number' }),
      field('R', '大额小计', 'Formula', { formula: '=SUMIF([金额],">=4")', value_type: 'Fvt_number' }),
    ], 3)] },
    recordsBySheet: { 7: [
      row('r1', { T: '甲', 'amount/source': 2, P: 7, Q: 2, R: 9 }),
      row('r2', { T: '甲', 'amount/source': 5, P: 7, Q: 7, R: 9 }),
      row('r3', { T: '乙', 'amount/source': 4, P: 4, Q: 4, R: 9 }),
    ] },
  };
}

test('V7 imports bare columns from the required range arguments of SUMIF and nested SUMIFS', () => {
  const saved = normalizeSmartDocument(JSON.parse(JSON.stringify(convert(conditionalRangeSnapshot()))));
  const [source] = saved.tables;
  const amountId = source.fields[1].id;
  assert.deepEqual(source.fields.slice(2).map(field => field.formula), [
    `=SUMIF([#T],[@T],[#${amountId}])`,
    `=IF([@${amountId}]>0,SUMIFS([#${amountId}],[#T],[@T],[#${amountId}],"<="&[@${amountId}]),0)`,
    `=SUMIF([#${amountId}],">=4")`,
  ]);
  const totals = document => projectSmartTable(document).records.map(({ values }) => [values.P, values.Q, values.R]);
  assert.deepEqual(totals(saved), [[7, 2, 9], [7, 7, 9], [4, 4, 9]]);
  const edited = applySmartDocumentOperations(saved, [
    { type: 'table:update', tableId: source.id, patch: { title: '新明细' } },
    { type: 'field:update', tableId: source.id, fieldId: amountId, patch: { title: '入账金额' } },
    { type: 'record:update', tableId: source.id, recordId: 'r2', values: { [amountId]: 6 } },
  ]);
  assert.deepEqual(totals(edited), [[8, 2, 10], [8, 8, 10], [4, 4, 10]]);
});

test('V7 SUMIF and SUMIFS imports still reject ambiguous bare references and unverified cached values', () => {
  for (const formula of [
    '=SUMIF([项目],[项目],[金额])', '=SUMIF([项目],[@项目],[金额])+[金额]',
    '=SUMIFS([金额],[项目],[项目])', '=SUMIFS([金额],[项目],[@项目])+SUM([金额])',
  ]) {
    const input = conditionalRangeSnapshot();
    input.schema.sheets[0].fields[2].data.formula = formula;
    assert.throws(() => convert(input), /同组小计.*(整列|条件|裸字段)/u);
  }
  for (const [cachedTotal, diagnosis] of [[8, /累计小计.*与 WPS 原始值不同/u], [[7], /累计小计.*原始数值或文本/u]]) {
    const input = conditionalRangeSnapshot();
    const original = input.recordsBySheet[7][1];
    input.recordsBySheet[7][1] = row(original.id, { ...JSON.parse(original.fields), Q: cachedTotal });
    assert.throws(() => convert(input), diagnosis);
  }
});

test('V7 imports the WPS new-customer formula with paired bare ranges and row criteria', () => {
  const formula = '=IF(COUNTIFS([月],"<"&[月],[客户代码],[客户代码])=0,"新客户","")';
  const input = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '月度客户统计',
    schema: { sheets: [table(7, '销售订单', [
      field('M', '月'), field('C', '客户代码', 'MultiLineText'),
      field('N', '新客户', 'Formula', { formula, value_type: 'Fvt_Text' }),
    ], 4)] },
    recordsBySheet: { 7: [
      row('r1', { M: 2, C: '001', N: '' }), row('r2', { M: 1, C: '001', N: '新客户' }),
      row('r3', { M: 1, C: '001', N: '新客户' }), row('r4', { M: 2, C: '1', N: '新客户' }),
    ] },
  };
  const document = convert(input);
  const [source] = document.tables;
  assert.equal(source.fields[2].formula, '=IF(COUNTIFS([#M],"<"&[@M],[#C],[@C])=0,"新客户","")');
  const labels = doc => projectSmartTable(doc).records.map(record => record.values.N);
  assert.deepEqual(labels(document), ['', '新客户', '新客户', '新客户']);
  const updated = applySmartDocumentOperations(document, [
    { type: 'record:update', tableId: source.id, recordId: 'r4', values: { C: '001' } },
  ]);
  assert.deepEqual(labels(normalizeSmartDocument(JSON.parse(JSON.stringify(updated)))), ['', '新客户', '新客户', '']);

  input.schema.sheets[0].fields[2].data.formula = formula.replace('[客户代码])', '[月])');
  assert.throws(() => convert(input), /整列|裸字段|条件/u);
});

test('V7 imports same-table condition ranges for average, minimum and maximum', () => {
  const input = conditionalRangeSnapshot();
  const source = input.schema.sheets[0];
  const rangeFormulas = [
    field('A', '同组平均', 'Formula', { formula: '=AVERAGEIF([项目],[@项目],[金额])', value_type: 'Fvt_number' }),
    field('B', '大额平均', 'Formula', { formula: '=AVERAGEIF([金额],">=4")', value_type: 'Fvt_number' }),
    field('C', '同组条件平均', 'Formula', { formula: '=IFERROR(AVERAGEIFS([金额],[项目],[@项目],[金额],"<"&[@金额]),0)', value_type: 'Fvt_number' }),
    field('D', '同组最低', 'Formula', { formula: '=MINIFS([金额],[项目],[@项目])', value_type: 'Fvt_number' }),
    field('E', '同组最高', 'Formula', { formula: '=MAXIFS([金额],[项目],[@项目])', value_type: 'Fvt_number' }),
  ];
  source.fields.splice(2, 3, ...rangeFormulas);
  const expected = [[3.5, 4.5, 0, 2, 5], [3.5, 4.5, 2, 2, 5], [4, 4.5, 0, 4, 4]];
  input.recordsBySheet[7] = expected.map(([A, B, C, D, E], index) => row(`r${index + 1}`, {
    T: index < 2 ? '甲' : '乙', 'amount/source': [2, 5, 4][index], A, B, C, D, E,
  }));
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(convert(input))));
  const target = reopened.tables[0];
  const amountId = target.fields[1].id;
  assert.deepEqual(target.fields.slice(2).map(field => field.formula), [
    `=AVERAGEIF([#T],[@T],[#${amountId}])`, `=AVERAGEIF([#${amountId}],">=4")`,
    `=IFERROR(AVERAGEIFS([#${amountId}],[#T],[@T],[#${amountId}],"<"&[@${amountId}]),0)`,
    `=MINIFS([#${amountId}],[#T],[@T])`, `=MAXIFS([#${amountId}],[#T],[@T])`,
  ]);
  const results = document => projectSmartTable(document).records.map(({ values: { A, B, C, D, E } }) => [A, B, C, D, E]);
  assert.deepEqual(results(reopened), expected);
  const edited = applySmartDocumentOperations(reopened, [
    { type: 'field:update', tableId: target.id, fieldId: amountId, patch: { title: '改名后的金额' } },
    { type: 'record:update', tableId: target.id, recordId: 'r2', values: { [amountId]: 6 } },
  ]);
  assert.deepEqual(results(edited), [[4, 5, 0, 2, 6], [4, 5, 2, 2, 6], [4, 5, 0, 4, 4]]);

  const originalFormula = rangeFormulas[0].data.formula;
  rangeFormulas[0].data.formula = '=AVERAGEIF([项目],[@项目],[金额])+[金额]';
  assert.throws(() => convert(input), /同组平均.*裸字段/u);
  rangeFormulas[0].data.formula = originalFormula;
  const stale = input.recordsBySheet[7][1];
  stale.fields = JSON.stringify({ ...JSON.parse(stale.fields), E: 4 });
  assert.throws(() => convert(input), /同组最高.*与 WPS 原始值不同/u);
});

test('V7 imports WPS counting formulas for gapless and zero-padded group numbering', () => {
  const input = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '分组编号',
    schema: { sheets: [table(7, '主表', [
      field('G', '分组', 'MultiLineText'),
      field('N', '编号', 'AutoNumber', { number_format: '0' }),
      field('C', '连续编号', 'Formula', { formula: '=COUNTIF([编号],"<="&[@编号])', value_type: 'Fvt_number' }),
      field('P', '分组编号', 'Formula', {
        formula: '=[@分组]&TEXT(COUNTIFS([编号],"<="&[@编号],[分组],[@分组]),"0000")', value_type: 'Fvt_Text',
      }),
    ], 3)] },
    recordsBySheet: { 7: [
      row('r1', { G: '甲', N: 2, C: 1, P: '甲0001' }),
      row('r2', { G: '甲', N: 10, C: 2, P: '甲0002' }),
      row('r3', { G: '乙', N: 11, C: 3, P: '乙0001' }),
    ] },
  };
  const document = convert(input);
  const [main] = document.tables;
  assert.equal(main.fields[2].formula, '=COUNTIF([#N],"<="&[@N])');
  assert.equal(main.fields[3].formula, '=[@G]&TEXT(COUNTIFS([#N],"<="&[@N],[#G],[@G]),"0000")');
  assert.deepEqual(main.numbering.N.assignments, { r1: 2, r2: 10, r3: 11 });
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(document)));
  assert.deepEqual(projectSmartTable(reopened).records.map(({ values }) => [values.N, values.C, values.P]), [
    ['2', 1, '甲0001'], ['10', 2, '甲0002'], ['11', 3, '乙0001'],
  ]);
  const edited = applySmartDocumentOperations(reopened, [
    { type: 'field:update', tableId: main.id, fieldId: 'G', patch: { title: '新分组' } },
    { type: 'record:update', tableId: main.id, recordId: 'r3', values: { G: '甲' } },
  ]);
  assert.deepEqual(projectSmartTable(edited).records.map(({ values }) => values.P), ['甲0001', '甲0002', '甲0003']);

  const original = input.recordsBySheet[7][1];
  input.recordsBySheet[7][1] = row(original.id, { ...JSON.parse(original.fields), P: '甲2' });
  assert.throws(() => convert(input), /记录 r2.*分组编号.*与 WPS 原始值不同/u);
  input.recordsBySheet[7][1] = original;
  input.schema.sheets[0].fields[3].data.formula = '=COUNTIFS([编号],"<="&[编号],[分组],[@分组])';
  assert.throws(() => convert(input), /分组编号.*(条件|裸字段)/u);
});

test('V7 formulas interpret numeric postfix percentages and verify the original results', () => {
  const input = snapshot();
  const main = input.schema.sheets[0];
  main.fields.push(
    field('A', '比较', 'Formula', { formula: '=IF([@件数]>150%,"超过 150%","≤ 150%")', value_type: 'Fvt_Text' }),
    field('B', '比例运算', 'Formula', { formula: '=[件数]*.5e2%+1', value_type: 'Fvt_number' }),
  );
  const [first, second] = input.recordsBySheet[7].map(item => JSON.parse(item.fields));
  input.recordsBySheet[7] = [
    row('r1', { ...first, A: '超过 150%', B: 2 }),
    row('r2', { ...second, A: '≤ 150%', B: 1.5 }),
  ];
  const document = convert(input);
  assert.equal(document.tables[0].fields.at(-2).formula, '=IF([@N]>(150%),"超过 150%","≤ 150%")');
  assert.equal(document.tables[0].fields.at(-1).formula, '=[@N]*(.5e2%)+1');
  assert.deepEqual(projectSmartTable(document).records.map(record => [record.values.A, record.values.B]), [
    ['超过 150%', 2], ['≤ 150%', 1.5],
  ]);

  input.recordsBySheet[7][1] = row('r2', { ...second, A: '≤ 150%', B: 3 });
  assert.throws(() => convert(input), /记录 r2.*比例运算.*与 WPS 原始值不同/u);
  main.fields.at(-1).data.formula = '=5%2';
  assert.throws(() => convert(input), /比例运算.*(多余内容|未识别)/u);
  main.fields.at(-1).data.formula = '=[@件数]%';
  assert.throws(() => convert(input), /比例运算.*未识别/u);
});

test('V7 imports elapsed clock-time formulas and verifies the cached display text', () => {
  const input = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '行程快照',
    schema: { sheets: [table(7, '行程表', [
      field('T', '行程', 'MultiLineText'),
      field('S', '开始时间', 'Time', { number_format: 'hh:mm;@' }),
      field('E', '结束时间', 'Time', { number_format: '[$-409]h:mm AM/PM;@' }),
      field('D', '用时', 'Formula', { formula: '=TEXT([@结束时间]-[@开始时间],"HH:MM")', value_type: 'Fvt_Text' }),
    ], 1)] },
    recordsBySheet: { 7: [row('trip', { T: '试车', S: '06:50', E: '11:10 AM', D: '04:20' })] },
  };
  const document = convert(input);
  assert.equal(document.tables[0].fields[3].formula, '=TEXT([@E]-[@S],"HH:MM")');
  assert.equal(projectSmartTable(document).records[0].values.D, '04:20');
  input.recordsBySheet[7][0] = row('trip', { T: '试车', S: '06:50', E: '11:10 AM', D: '04:19' });
  assert.throws(() => convert(input), /记录 trip.*用时.*原始值不同/u);
});

test('V7 imports direct bare date and time operands in the WPS TEXT example', () => {
  const input = {
    format:'wenshu-wps-dbsheet-snapshot', version:1, name:'日期与时间拼接',
    schema:{ sheets:[table(7, '主表', [
      field('S', '日期文本', 'MultiLineText'),
      field('D', '日期2', 'Date', { number_format:'yyyy/mm/dd' }),
      field('T', '时间', 'Time', { number_format:'hh:mm:ss;@' }),
      field('M', '掩码', 'MultiLineText'),
      field('F', '日期时间', 'Formula', {
        formula:'=CONCAT(TEXT([日期2],"YYYY-mm-DD")," ",TEXT([时间],"hh:mm:ss"))', value_type:'Fvt_Text',
      }),
    ], 2)] },
    recordsBySheet:{ 7:[
      row('a', { S:'2026-07-06', D:'2026/7/6', T:'09:30:04', M:'YYYY-mm-DD', F:'2026-07-06 09:30:04' }),
      row('b', { S:'2026-07-07', D:'2026/7/7', T:'10:31:05', M:'YYYY-mm-DD', F:'2026-07-07 10:31:05' }),
    ] },
  };
  const saved = normalizeSmartDocument(JSON.parse(JSON.stringify(convert(input))));
  const formula = saved.tables[0].fields.at(-1);
  assert.equal(formula.formula, '=CONCAT(TEXT([@D],"YYYY-mm-DD")," ",TEXT([@T],"hh:mm:ss"))');
  assert.equal(saved.tables[0].records[0].values.F, null, 'the saved expression supplies the calculated result');
  const shown = document => projectSmartTable(document).records.map(record => formatSmartValue(formula, record.values.F));
  assert.deepEqual(shown(saved), ['2026-07-06 09:30:04', '2026-07-07 10:31:05']);
  const edited = applySmartDocumentOperations(saved, [{ type:'record:update', tableId:'7', recordId:'b', values:{ T:'10:31:06' } }]);
  assert.deepEqual(shown(edited), ['2026-07-06 09:30:04', '2026-07-07 10:31:06']);

  const [first, second] = input.recordsBySheet[7];
  input.recordsBySheet[7][1] = row('b', { ...JSON.parse(second.fields), F:'2026-07-07 10:31:06' });
  assert.throws(() => convert(input), /记录 b.*日期时间.*原始值不同/u);
  input.recordsBySheet[7] = [first, second];
  const source = input.schema.sheets[0].fields.at(-1);
  for (const expression of [
    '=CONCAT(TEXT([日期2],"YYYY-mm-DD"),[时间])',
    '=TEXT([日期2]+1,"YYYY-mm-DD")',
    '=TEXT([日期文本],"YYYY-mm-DD")',
    '=TEXT([日期2],[@掩码])',
    '=TEXT([日期2],"0%")',
    '=TEXT([时间],"YYYY-mm-DD")',
    '=COUNTIF([日期2],[@日期2])&TEXT([日期2],"YYYY-mm-DD")',
  ]) {
    source.data.formula = expression;
    assert.throws(() => convert(input), /日期时间.*裸字段引用/u, expression);
  }
});

test('V7 imports the WPS composite identifier with bare current-row operands and preserves leading zeros', () => {
  const expression = '=CONCATENATE([类别],"-",TEXT([日期],"YYYYMMDD"),"-",[单号])';
  const source = field('F', '组合编号', 'Formula', { formula:expression, value_type:'Fvt_Text' });
  const values = [
    { C:'设备', D:'2023/6/17 12:45:33', N:'0007', F:'设备-20230617-0007' },
    { C:'材料', D:'2024/2/29 08:30:12', N:'0008', F:'材料-20240229-0008' },
  ];
  const input = {
    format:'wenshu-wps-dbsheet-snapshot', version:1, name:'组合编号',
    schema:{ sheets:[table(7, '单据', [
      field('C', '类别', 'SingleLineText'), field('D', '日期', 'Date'), field('N', '单号', 'MultiLineText'), source,
    ], 2)] },
    recordsBySheet:{ 7:[row('a', values[0]), row('b', values[1])] },
  };
  const resource = parseStandaloneResourceFile('wps.snapshot.json', JSON.stringify(input));
  const reopened = parseStandaloneResourceFile('resource.json', exportStandaloneResource(resource)).smartTable;
  assert.equal(reopened.tables[0].fields.at(-1).formula, '=CONCATENATE([@C],"-",TEXT([@D],"YYYYMMDD"),"-",[@N])');
  const results = document => projectSmartTable(document).records.map(record => record.values.F);
  assert.deepEqual(results(reopened), ['设备-20230617-0007', '材料-20240229-0008']);
  const edited = applySmartDocumentOperations(reopened, [{ type:'record:update', tableId:'7', recordId:'b', values:{ N:'0010' } }]);
  assert.deepEqual(results(edited), ['设备-20230617-0007', '材料-20240229-0010']);

  input.recordsBySheet[7][1] = row('b', { ...values[1], F:'材料-20240229-8' });
  assert.throws(() => convert(input), /记录 b.*组合编号.*原始值不同/u);
  input.recordsBySheet[7][1] = row('b', values[1]);
  for (const unsupported of [
    '=CONCATENATE([类别],"-",[单号])',
    '=CONCATENATE([类别],"-",TEXT([日期],"YYYY-MM-DD"),"-",[单号])',
    '=CONCATENATE([类别],"/",TEXT([日期],"YYYYMMDD"),"-",[单号])',
    '=CONCATENATE([日期],"-",TEXT([日期],"YYYYMMDD"),"-",[单号])',
    '=CONCATENATE([类别],"-",TEXT([类别],"YYYYMMDD"),"-",[单号])',
  ]) {
    source.data.formula = unsupported;
    assert.throws(() => convert(input), /组合编号.*裸字段引用/u, unsupported);
  }
});

test('V7 imports the WPS day-age TEXT formula and checks the exact saved labels', t => {
  const now = Date.parse('2026-07-07T12:00:00.000Z');
  t.mock.method(Date, 'now', () => now);
  const input = {
    format:'wenshu-wps-dbsheet-snapshot', version:1, name:'打版订单',
    schema:{ sheets:[table(7, '打版订单', [
      field('T', '标题', 'MultiLineText'),
      field('C', '创建时间', 'CreatedTime', { number_format:'yyyy-mm-dd hh:mm;@' }),
      field('F', '已创建天数', 'Formula', { formula:'=TEXT(NOW()-[@创建时间],"0.0天")', value_type:'Fvt_Text' }),
    ], 2)] },
    recordsBySheet:{ 7:[
      { ...row('a', { T:'甲', F:'1.5天' }), created_time:'2026-07-06T00:00:00.000Z' },
      { ...row('b', { T:'乙', F:'0.5天' }), created_time:'2026-07-07T00:00:00.000Z' },
    ] },
  };
  const document = normalizeSmartDocument(JSON.parse(JSON.stringify(convert(input))));
  assert.equal(document.tables[0].fields.at(-1).formula, '=TEXT(NOW()-[@C],"0.0天")');
  assert.deepEqual(document.tables[0].records.map(record => record.values.F), [null,null]);
  assert.deepEqual(projectSmartTable(document, { now }).records.map(record => record.values.F), ['1.5天','0.5天']);
  input.recordsBySheet[7][1].fields = JSON.stringify({ T:'乙', F:'0.50天' });
  assert.throws(() => convert(input), /记录 b.*已创建天数.*与 WPS 原始值不同/u);
});

test('V7 imports the WPS profit text with bare current-row currency fields and validates the saved labels', () => {
  const mask = '盈利0.00元;亏本0.00元;持平';
  const formula = field('F', '盈亏金额', 'Formula', {
    formula: `=TEXT([售价]-[成本],"${mask}")`, value_type: 'Fvt_Text',
  });
  const values = [
    { T:'甲', P:79.8, C:50, F:'盈利29.80元' },
    { T:'乙', P:40.5, C:70, F:'亏本29.50元' },
    { T:'丙', P:50, C:50, F:'持平' },
  ];
  const input = {
    format:'wenshu-wps-dbsheet-snapshot', version:1, name:'盈亏金额',
    schema:{ sheets:[table(7, '商品', [
      field('T', '商品', 'MultiLineText'), field('P', '售价', 'Currency'), field('C', '成本', 'Currency'), formula,
    ], values.length)] },
    recordsBySheet:{ 7:values.map((value, index) => row(`r${index + 1}`, value)) },
  };
  const imported = normalizeSmartDocument(JSON.parse(JSON.stringify(convert(input))));
  assert.equal(imported.tables[0].fields.at(-1).formula, `=TEXT([@P]-[@C],"${mask}")`);
  assert.deepEqual(imported.tables[0].records.map(record => record.values.F), [null, null, null]);
  assert.deepEqual(projectSmartTable(imported).records.map(record => record.values.F), values.map(value => value.F));

  input.recordsBySheet[7][1] = row('r2', { ...values[1], F:'亏本-29.50元' });
  assert.throws(() => convert(input), /记录 r2.*盈亏金额.*原始值不同/u);
  input.recordsBySheet[7][1] = row('r2', values[1]);
  formula.data.formula = `=TEXT([售价]-[商品],"${mask}")`;
  assert.throws(() => convert(input), /盈亏金额.*裸字段引用/u);
});

test('V7 imports the percentage text formula and verifies the exact cached text', () => {
  const formula = 'IFNA(IFS([@环比]>0,"📈 "&TEXT([@环比],"0.00%"),[@环比]<0,"📉 "&TEXT([@环比],"0.00%"),[@环比]=0,"➖ "&TEXT([@环比],"0.00%")),"-")';
  const input = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '环比快照',
    schema: { sheets: [table(7, '月度分析', [
      field('T', '月份', 'MultiLineText'),
      field('R', '环比'),
      field('L', '环比标签', 'Formula', { formula: `=${formula}`, value_type: 'Fvt_Text' }),
      field('D', '比例运算', 'Formula', { formula: '=[@环比]*2', number_format: '0.00%', value_type: 'Fvt_number' }),
    ], 3)] },
    recordsBySheet: { 7: [
      row('r1', { T: '2月', R: 0.4419, L: '📈 44.19%', D: 0.8838 }),
      row('r2', { T: '5月', R: -0.2347, L: '📉 -23.47%', D: -0.4694 }),
      row('r3', { T: '4月', R: 0, L: '➖ 0.00%', D: 0 }),
    ] },
  };
  const document = normalizeSmartDocument(JSON.parse(JSON.stringify(convert(input))));
  const [main] = document.tables;
  assert.equal(main.fields[2].formula, `=${formula.replaceAll('[@环比]', '[@R]')}`);
  const valuePairs = model => projectSmartTable(model).records.map(({ values }) => [values.L, values.D]);
  assert.deepEqual(valuePairs(document), [['📈 44.19%', 0.8838], ['📉 -23.47%', -0.4694], ['➖ 0.00%', 0]]);

  const edited = applySmartDocumentOperations(document, [
    { type: 'field:update', tableId: main.id, fieldId: 'R', patch: { title: '月环比' } },
    { type: 'record:update', tableId: main.id, recordId: 'r3', values: { R: 0.125 } },
  ]);
  assert.deepEqual(valuePairs(edited).at(-1), ['📈 12.50%', 0.25]);

  const original = input.recordsBySheet[7][2];
  for (const [cachedText, diagnosis] of [['➖ 0%', /原始值不同/u], [0, /原始数值或文本/u]]) {
    input.recordsBySheet[7][2] = row(original.id, { ...JSON.parse(original.fields), L: cachedText });
    assert.throws(() => convert(input), error => /记录 r3.*环比标签/u.test(error.message) && diagnosis.test(error.message));
  }
});

test('V7 verifies grade formulas that compare blank scores and use a numeric IFS fallback', () => {
  const formula = '=IFS([@分数]="","",[@分数]>=90,"A",[@分数]>=80,"B",[@分数]>=70,"C",[@分数]>=60,"D",1,"E")';
  const grades = [[95, 'A'], [86, 'B'], [74, 'C'], [60, 'D'], [0, 'E'], [null, '']];
  const input = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '成绩快照',
    schema: { sheets: [table(7, '成绩', [
      field('T', '标题', 'MultiLineText'), field('S', '分数'),
      field('G', '评级', 'Formula', { formula, value_type: 'Fvt_Text' }),
    ], grades.length)] },
    recordsBySheet: { 7: grades.map(([score, grade], index) =>
      row('r' + index, { T: '样本 ' + index, S: score, G: grade })) },
  };
  const document = normalizeSmartDocument(JSON.parse(JSON.stringify(convert(input))));
  const [main] = document.tables;
  assert.equal(main.fields[2].formula, formula.replaceAll('[@分数]', '[@S]'));
  const ratings = model => projectSmartTable(model).records.map(({ values }) => values.G);
  assert.deepEqual(ratings(document), grades.map(([, grade]) => grade));
  const updated = applySmartDocumentOperations(document, [
    { type: 'record:update', tableId: main.id, recordId: 'r4', values: { S: 82 } },
    { type: 'record:update', tableId: main.id, recordId: 'r5', values: { S: 0 } },
  ]);
  assert.deepEqual(ratings(updated), ['A', 'B', 'C', 'D', 'B', 'E']);
  input.recordsBySheet[7][4] = row('r4', { T: '样本 4', S: 0, G: '' });
  assert.throws(() => convert(input), /记录 r4.*评级.*原始值不同/u);
});

test('V7 imports integer percentage TEXT for a work order and retains its text comparisons', () => {
  const shortage = '1-COUNTIFS([工单],[@工单],[可用库存],"<0")/COUNTIFS([工单],[@工单])';
  const input = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '齐套率快照',
    schema: { sheets: [table(7, '工单分析', [
      field('T', '工单', 'MultiLineText'),
      field('S', '可用库存'),
      field('P', '齐套率', 'Formula', { formula: `=TEXT(${shortage},"0%")`, value_type: 'Fvt_Text' }),
      field('C', '齐套判定', 'Formula', { formula: '=IF([@齐套率]="100%","是","否")', value_type: 'Fvt_Text' }),
    ], 3)] },
    recordsBySheet: { 7: [
      row('r1', { T: '甲', S: 5, P: '50%', C: '否' }),
      row('r2', { T: '甲', S: -3, P: '50%', C: '否' }),
      row('r3', { T: '乙', S: 2, P: '100%', C: '是' }),
    ] },
  };
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(convert(input))));
  const [main] = reopened.tables;
  assert.equal(main.fields[2].formula, '=TEXT(1-COUNTIFS([#T],[@T],[#S],"<0")/COUNTIFS([#T],[@T]),"0%")');
  assert.deepEqual(projectSmartTable(reopened).records.map(({ values }) => [values.S, values.P, values.C]),
    [[5, '50%', '否'], [-3, '50%', '否'], [2, '100%', '是']]);
  const edited = applySmartDocumentOperations(reopened, [
    { type: 'record:update', tableId: main.id, recordId: 'r2', values: { S: 0 } },
  ]);
  assert.deepEqual(projectSmartTable(edited).records.map(({ values }) => [values.P, values.C]),
    [['100%', '是'], ['100%', '是'], ['100%', '是']]);
  input.recordsBySheet[7][0] = row('r1', { T: '甲', S: 5, P: '50.00%', C: '否' });
  assert.throws(() => convert(input), /记录 r1.*齐套率.*原始值不同/u);
});

test('V7 XLOOKUP imports direct bare ranges and uses automatic ordinals for a prior-row lookup', () => {
  const lookup = 'XLOOKUP([@编号]-1,[编号],[销售数量])';
  const formula = `=IFNA(([@销售数量]-${lookup})/${lookup},0)`;
  const source = field('F', '环比', 'Formula', { formula, value_type: 'Fvt_number' });
  const sales = [100, 125, 100];
  const input = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '环比快照',
    schema: { sheets: [table(7, '月度分析', [
      field('T', '月份', 'MultiLineText'), field('N', '编号', 'AutoNumber', { number_format: '000000' }),
      field('S', '销售数量'), source,
    ], sales.length)] },
    recordsBySheet: { 7: sales.map((S, index) => row(`r${index + 1}`, {
      T: `${index + 1}月`, N: index + 1, S, F: [0, 0.25, -0.2][index],
    })) },
  };
  const document = normalizeSmartDocument(JSON.parse(JSON.stringify(convert(input))));
  const [main] = document.tables;
  const importedLookup = 'XLOOKUP([@N]-1,[#N],[#S])';
  assert.equal(main.fields.at(-1).formula, `=IFNA(([@S]-${importedLookup})/${importedLookup},0)`);
  assert.deepEqual(projectSmartTable(document).records.map(({ values }) => [values.N, values.F]),
    [['000001', 0], ['000002', 0.25], ['000003', -0.2]]);

  const original = input.recordsBySheet[7][1];
  input.recordsBySheet[7][1] = row(original.id, { ...JSON.parse(original.fields), F: 0.5 });
  assert.throws(() => convert(input), /记录 r2.*环比.*原始值不同/u);
  input.recordsBySheet[7][1] = original;
  for (const ambiguous of [
    formula.replace('[@销售数量]', '[销售数量]'),
    '=XLOOKUP([编号],[编号],[销售数量],0)',
    '=XLOOKUP(2,[编号]+1,[销售数量],0)',
    '=XLOOKUP(2,[编号],[销售数量],[销售数量])',
  ]) {
    source.data.formula = ambiguous;
    assert.throws(() => convert(input), /环比.*裸字段引用/u);
  }
});

test('V7 imports the WPS prior-record ratio with a bare row numerator and bare lookup columns', () => {
  const authored = '=IFERROR([订单金额]/XLOOKUP([@序号]-1,[序号],[订单金额]),"")';
  const formula = field('F', '环比', 'Formula', { formula: authored, number_format: '0.00%' });
  const values = [100, 125, 100];
  const input = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '环比快照',
    schema: { sheets: [table(7, '每日接单分析表', [
      field('T', '标题', 'MultiLineText'), field('N', '序号', 'AutoNumber', { number_format: '000000' }),
      field('S', '订单金额'), formula,
    ], values.length)] },
    recordsBySheet: { 7: values.map((S, index) => row(`r${index + 1}`, {
      T: `第${index + 1}日`, N: index + 1, S, F: ['', 1.25, 0.8][index],
    })) },
  };
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(convert(input))));
  const [main] = reopened.tables;
  const imported = main.fields.at(-1);
  assert.equal(imported.formula, '=IFERROR([@S]/XLOOKUP([@N]-1,[#N],[#S]),"")');
  const computed = document => projectSmartTable(document).records.map(({ values }) => values.F);
  assert.deepEqual(computed(reopened), ['', 1.25, 0.8]);
  assert.equal(formatSmartValue(imported, 1.25), '125.00%');
  const edited = applySmartDocumentOperations(reopened, [
    { type: 'field:update', tableId: main.id, fieldId: 'S', patch: { title: '新订单金额' } },
    { type: 'record:update', tableId: main.id, recordId: 'r2', values: { S: 200 } },
  ]);
  assert.deepEqual(computed(edited), ['', 2, 0.5]);

  for (const ambiguous of [
    authored.replace('[@序号]', '[序号]'),
    authored.replace('[序号],[订单金额]', '[序号],[序号]'),
    authored + '+[订单金额]',
  ]) {
    formula.data.formula = ambiguous;
    assert.throws(() => convert(input), /环比.*裸字段引用/u);
  }
  formula.data.formula = authored;
  input.recordsBySheet[7][1] = row('r2', { T: '第2日', N: 2, S: 125, F: 0.25 });
  assert.throws(() => convert(input), /记录 r2.*环比.*原始值不同/u);
});

test('V7 formulas reject inconsistent raw results, unknown formats and ambiguous references before import', () => {
  const raw = snapshot();
  const values = JSON.parse(raw.recordsBySheet[7][0].fields);
  for (const value of [0.3, null, [0.25], '25.00%']) {
    raw.recordsBySheet[7][0] = row('r1', { ...values, P: value });
    assert.throws(() => convert(raw), /主表.*记录 r1.*公式.*(结果|值)/u);
  }
  raw.recordsBySheet[7][0] = row('r1', { ...values });
  const fields = raw.schema.sheets[0].fields;
  for (const [data, diagnosis] of [
    [{ formula: '=[@单件盈利]+[@缺少]' }, /缺少/u],
    [{ formula: '=SUM([件数])' }, /整列|歧义/u],
    [{ formula: '=主表![件数]' }, /整列引用|计算失败/u],
    [{ formula: '=[件数]*2', number_format: '[红色]0.00' }, /number_format/u],
    [{ formula: '=[件数]*2', value_type: 'Fvt_Array' }, /value_type/u],
  ]) {
    fields[3].data = data;
    assert.throws(() => convert(raw), diagnosis);
  }
  fields[3].data = { formula: '=[@件数]' };
  fields.push(field('duplicate', '件数'));
  assert.throws(() => convert(raw), /无法唯一定位源字段「件数」/u);
});

test('V7 formula errors cannot be mistaken for empty cached cells', () => {
  const input = snapshot();
  input.schema.sheets[0].fields[3].data = { formula: '=[@件数]/0', value_type: 'Fvt_number' };
  const values = JSON.parse(input.recordsBySheet[7][0].fields);
  input.recordsBySheet[7][0] = row('r1', { ...values, P: null });
  assert.throws(() => convert(input), /记录 r1.*公式.*除以零/u);
});

test('V7 text split formulas with explicit row references verify both extracted text and empty fallbacks', () => {
  const input = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '文件名提取',
    schema: { sheets: [table(1, '归档', [
      field('N', '文件名', 'MultiLineText'),
      field('S', '主文件名', 'Formula', {
        formula: '=IFERROR(TEXTBEFORE([@文件名],"."),"")', value_type: 'Fvt_Text',
      }),
      field('P', '末段', 'Formula', {
        formula: '=IFERROR(TEXTAFTER([@文件名],"_",-1),"")', value_type: 'Fvt_Text',
      }),
    ], 2)] },
    recordsBySheet: { 1: [
      row('one', { N: '归档_图纸_01.pdf', S: '归档_图纸_01', P: '01.pdf' }),
      row('two', { N: '无分隔符', S: '', P: '' }),
    ] },
  };
  const document = convert(input);
  assert.deepEqual(document.tables[0].fields.slice(1).map(item => item.formula), [
    '=IFERROR(TEXTBEFORE([@N],"."),"")', '=IFERROR(TEXTAFTER([@N],"_",-1),"")',
  ]);
  assert.deepEqual(projectSmartTable(document).records.map(record => [record.values.N, record.values.S, record.values.P]), [
    ['归档_图纸_01.pdf', '归档_图纸_01', '01.pdf'], ['无分隔符', '', ''],
  ]);
  input.recordsBySheet[1][0] = row('one', { N: '归档_图纸_01.pdf', S: '错误', P: '01.pdf' });
  assert.throws(() => convert(input), /归档.*记录 one.*主文件名.*与 WPS 原始值不同/u);
});

function filterRankingSnapshot() {
  const rows = [['春季', 100, 1], ['春季', 90, 2], ['春季', 90, 2], ['秋季', 80, 1]];
  return {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '分组排名',
    schema: { sheets: [table(7, '成绩明细', [
      field('E', '考试场次', 'MultiLineText'),
      field('score/source', '分数'),
      field('B', '备用分数'),
      field('R', '排名', 'Formula', {
        // https://bbs.wps.cn/cms/0EYvAOFt.html
        formula: '=COUNTA(UNIQUE(FILTER([分数],([考试场次]=[@考试场次])*([分数]>=[@分数]),"")))',
        value_type: 'Fvt_number',
      }),
    ], rows.length)] },
    recordsBySheet: { 7: rows.map(([exam, score, rank], index) =>
      row('r' + (index + 1), { E: exam, 'score/source': score, B: 1, R: rank })) },
  };
}

test('V7 imports WPS FILTER group ranking with stable column and current-row references', () => {
  const document = normalizeSmartDocument(JSON.parse(JSON.stringify(convert(filterRankingSnapshot()))));
  const [source] = document.tables;
  const [exam, score, , rank] = source.fields;
  assert.notEqual(score.id, 'score/source');
  const scoreColumn = `[#${score.id}]`, currentScore = `[@${score.id}]`;
  const expected = `=COUNTA(UNIQUE(FILTER(${scoreColumn},([#${exam.id}]=[@${exam.id}])*(${scoreColumn}>=${currentScore}),"")))`;
  assert.equal(rank.formula, expected);
  const calculate = (input, options) => projectSmartTable(input, { tableId: source.id, options })
    .records.map(record => [record.id, record.values[rank.id]]);
  assert.deepEqual(calculate(document), [['r1', 1], ['r2', 2], ['r3', 2], ['r4', 1]]);
  assert.ok(source.records.every(record => record.values[rank.id] === null));
  assert.deepEqual(calculate(document, { filters: [{ fieldId: score.id, operator: 'lt', value: 100 }] }),
    [['r2', 2], ['r3', 2], ['r4', 1]]);
  const edited = applySmartDocumentOperations(document, [
    { type: 'field:update', tableId: source.id, fieldId: score.id, patch: { title: '修订成绩' } },
    { type: 'record:update', tableId: source.id, recordId: 'r2', values: { [score.id]: 110 } },
  ]);
  assert.equal(edited.tables[0].fields.at(-1).formula, expected);
  assert.deepEqual(calculate(edited), [['r1', 2], ['r2', 1], ['r3', 3], ['r4', 1]]);
});

test('V7 FILTER import still rejects stale results and unconfirmed bare reference scopes', () => {
  const input = filterRankingSnapshot();
  const stale = input.recordsBySheet[7][1];
  input.recordsBySheet[7][1] = row(stale.id, { ...JSON.parse(stale.fields), R: 3 });
  assert.throws(() => convert(input), /成绩明细.*记录 r2.*排名.*与 WPS 原始值不同/u);
  input.recordsBySheet[7][1] = stale;
  const fieldData = input.schema.sheets[0].fields.at(-1).data;
  const { formula } = fieldData;
  for (const ambiguous of [
    formula.replace(',""', ',[备用分数]'),
    formula + '+[备用分数]',
    formula.replace('[@分数]', '[备用分数]'),
  ]) {
    fieldData.formula = ambiguous;
    assert.throws(() => convert(input), /裸字段引用在此处可能指整列/u, ambiguous);
  }
});

test('V7 imports the WPS production-day cutoff with its numeric results and date format', () => {
  const times = ['2026-11-25T22:59:59.000Z', '2026-11-25T23:00:00.000Z', '2026-11-25T23:00:01.000Z'];
  const dates = [46351, 46352, 46352];
  const formula = { formula: '=INT([@创建时间]-TIME(7,,))', number_format: 'yyyy-mm-dd', value_type: 'Fvt_number' };
  const input = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '合成报工',
    schema: { sheets: [table(7, '报工记录', [
      field('T', '标题', 'MultiLineText'),
      field('C', '创建时间', 'CreatedTime', { number_format: 'yyyy-mm-dd hh:mm;@' }),
      field('F', '结算日期', 'Formula', formula),
    ], times.length)] },
    recordsBySheet: { 7: times.map((created_time, index) => ({
      ...row(`r${index + 1}`, { T: `报工${index + 1}`, F: dates[index] }), created_time,
    })) },
  };
  for (const [mask, pattern, displayed] of [
    ['yyyy-mm-dd', 'YYYY-MM-DD', ['2026-11-25', '2026-11-26', '2026-11-26']],
    ['yyyy/mm/dd;@', 'YYYY/MM/DD', ['2026/11/25', '2026/11/26', '2026/11/26']],
  ]) {
    formula.number_format = mask;
    const document = normalizeSmartDocument(JSON.parse(JSON.stringify(convert(input))));
    const [source] = document.tables;
    const resultField = source.fields.at(-1);
    assert.equal(resultField.formula, '=INT([@C]-TIME(7,,))');
    assert.deepEqual(resultField.formulaResultFormat, { kind: 'date', pattern });
    assert.deepEqual(source.records.map(record => record.createdAt), times);
    const calculated = projectSmartTable(document).records.map(record => record.values.F);
    assert.deepEqual(calculated, dates);
    assert.deepEqual(calculated.map(value => formatSmartValue(resultField, value)), displayed);
  }
  formula.number_format = '[Red]yyyy-mm-dd';
  assert.throws(() => convert(input), /结算日期.*number_format/);
  formula.number_format = 'yyyy-mm-dd';
  input.recordsBySheet[7][0].fields = JSON.stringify({ T: '报工1', F: dates[1] });
  assert.throws(() => convert(input), /记录 r1.*结算日期.*与 WPS 原始值不同/);
});

test('V7 imports INT with a direct date field and verifies the cached date serial', () => {
  const input = {
    format:'wenshu-wps-dbsheet-snapshot', version:1, name:'日期键',
    schema:{ sheets:[table(7, '按天汇总', [
      field('T', '标题', 'MultiLineText'),
      field('D', '实际时间', 'Date', { number_format:'yyyy/mm/dd' }),
      field('F', '仅日期', 'Formula', { formula:'=INT([@实际时间])', number_format:'yyyy-mm-dd', value_type:'Fvt_number' }),
    ], 2)] },
    recordsBySheet:{ 7:[
      row('first', { T:'第一条', D:'2026/11/26 13:27:51', F:46352 }),
      row('second', { T:'第二条', D:'2026/11/27 00:00:01', F:46353 }),
    ] },
  };
  const doc = convert(input);
  const projection = projectSmartTable(doc);
  const resultField = projection.table.fields.at(-1);
  assert.equal(resultField.formula, '=INT([@D])');
  assert.deepEqual(projection.records.map(({ values }) => [formatSmartValue(resultField, values.F), values.D]), [
    ['2026-11-26', '2026-11-26T13:27:51'], ['2026-11-27', '2026-11-27T00:00:01'],
  ]);
  input.recordsBySheet[7][0] = row('first', { T:'第一条', D:'2026/11/26 13:27:51', F:46353 });
  assert.throws(() => convert(input), /记录 first.*仅日期.*与 WPS 原始值不同/u);
});

test('V7 imports weekday and timestamp formula displays without dropping precision or changing blanks', async () => {
  const cases = [
    ['mm-dd', 'MM-DD', '11-26'],
    ['aaaa;@', 'dddd', '星期四'],
    ['yyyy-mm-dd aaaa', 'YYYY-MM-DD dddd', '2026-11-26 星期四'],
    ['mm-dd aaaa;@', 'MM-DD dddd', '11-26 星期四'],
    ['yyyy-mm-dd hh:mm;@', 'YYYY-MM-DD HH:mm', '2026-11-26 13:15'],
    ['YYYY-MM-DD HH:MM:SS', 'YYYY-MM-DD HH:mm:ss', '2026-11-26 13:15:28'],
    ['yyyy/mm/dd hh:mm', 'YYYY/MM/DD HH:mm', '2026/11/26 13:15'],
    ['yyyy/mm/dd hh:mm:ss;@', 'YYYY/MM/DD HH:mm:ss', '2026/11/26 13:15:28'],
  ];
  const value = 46352 + (13 * 3600 + 15 * 60 + 28) / 86400;
  const formula = '=IF([@标题]="空","",DATE(2026,11,26)+TIME(13,15,28))';
  const fields = [field('T', '标题', 'MultiLineText'), ...cases.map(([number_format], index) =>
    field(`F${index}`, `日期格式 ${index + 1}`, 'Formula', { formula, number_format }))];
  const input = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '公式结果日期格式',
    schema: { sheets: [table(7, '日期显示', fields, 2)] },
    recordsBySheet: { 7: [
      row('r1', Object.fromEntries([['T', '有日期'], ...cases.map((_, index) => [`F${index}`, value])])),
      row('r2', Object.fromEntries([['T', '空'], ...cases.map((_, index) => [`F${index}`, ''])])),
    ] },
  };
  const resource = parseStandaloneResourceFile('snapshot.json', JSON.stringify(input));
  const standalone = parseStandaloneResourceFile('roundtrip.json', exportStandaloneResource(resource));
  const { blob } = await prepareLocalBackup({ project: { ...createLocalProject(), resources: [resource] }, assets: [] });
  const restored = (await readProjectBackup(blob)).project.resources[0];
  for (const { smartTable } of [resource, standalone, restored]) {
    const { table: result, records } = projectSmartTable(smartTable);
    for (const [index, [, pattern, display]] of cases.entries()) {
      const resultField = result.fields[index + 1];
      assert.deepEqual(resultField.formulaResultFormat, { kind: 'date', pattern });
      assert.equal(records[0].values[resultField.id], value);
      assert.equal(formatSmartValue(resultField, records[0].values[resultField.id]), display);
      assert.equal(records[1].values[resultField.id], '');
    }
  }
  const stale = JSON.parse(input.recordsBySheet[7][0].fields);
  stale.F4 = 46352;
  input.recordsBySheet[7][0] = row('r1', stale);
  assert.throws(() => convert(input), /记录 r1.*日期格式 5.*与 WPS 原始值不同/u);
});

test('V7 imports clock and currency formula formats without changing their original values', async () => {
  const clocks = [
    ['hh:mm', 'HH:mm', '04:05', '16:05'],
    ['hh:mm:ss;@', 'HH:mm:ss', '04:05:07', '16:05:07'],
    ['h:mm AM/PM;@', 'h:mm AM/PM', '4:05 AM', '4:05 PM'],
    ['[$-409]h:mm:ss AM/PM;@', 'h:mm:ss AM/PM', '4:05:07 AM', '4:05:07 PM'],
  ];
  const currencies = [
    ['$#,##0.000_ ', 'USD', 3, true, '$1,234.567', '-$1,234.567'],
    ['€0', 'EUR', 0, false, '€1235', '-€1235'],
    ['£#,##0.0', 'GBP', 1, true, '£1,234.6', '-£1,234.6'],
    ['¥0.00', 'CNY', 2, false, '¥1234.57', '-¥1234.57'],
  ];
  const amount = 1234.567;
  const cases = [...clocks.map(([mask, pattern, am, pm]) => ({
    mask, format:{ kind:'time', pattern }, samples:[am, pm], values:[(4 * 3600 + 5 * 60 + 7) / 86400, (16 * 3600 + 5 * 60 + 7) / 86400],
    expression:'TIME(IF([@标题]="上午",4,16),5,7)',
  })), ...currencies.map(([mask, code, decimalPlaces, useGrouping, positive, negative]) => ({
    mask, format:{ kind:'currency', code, decimalPlaces, useGrouping }, samples:[positive, negative], values:[amount, -amount],
    expression:`IF([@标题]="上午",${amount},-${amount})`,
  }))];
  const fields = [field('T', '标题', 'MultiLineText'), ...cases.map(({ mask, expression }, index) =>
    field(`F${index}`, `输出 ${index + 1}`, 'Formula', { formula:`=IF([@标题]="空","",${expression})`, number_format:mask }))];
  const input = {
    format:'wenshu-wps-dbsheet-snapshot', version:1, name:'时间和货币公式',
    schema:{ sheets:[table(7, '结果格式', fields, 3)] },
    recordsBySheet:{ 7:['上午','下午','空'].map((title, index) => row(`r${index + 1}`, Object.fromEntries([
      ['T', title], ...cases.map(({ values }, fieldIndex) => [`F${fieldIndex}`, values[index] ?? '']),
    ]))) },
  };
  const resource = parseStandaloneResourceFile('snapshot.json', JSON.stringify(input));
  const standalone = parseStandaloneResourceFile('roundtrip.json', exportStandaloneResource(resource));
  const { blob } = await prepareLocalBackup({ project:{ ...createLocalProject(), resources:[resource] }, assets:[] });
  const restored = (await readProjectBackup(blob)).project.resources[0];
  for (const { smartTable } of [resource, standalone, restored]) {
    const { table: result, records } = projectSmartTable(smartTable);
    for (const [index, { format, samples, values }] of cases.entries()) {
      const resultField = result.fields[index + 1];
      assert.deepEqual(resultField.formulaResultFormat, format);
      assert.deepEqual(records.map(record => record.values[resultField.id]), [...values, '']);
      assert.deepEqual(values.map(value => formatSmartValue(resultField, value)), samples);
    }
  }
});

test('V7 preserves elapsed hour masks and verifies cached duration values after reopening', async () => {
  const cases = [['[h]:mm', '[h]:mm', '27:30'], ['[H]:MM:SS;@', '[h]:mm:ss', '27:30:00']];
  const value = 27.5 / 24;
  const fields = [field('T', '标题', 'MultiLineText'), field('N', '工时'), ...cases.map(([number_format], i) =>
    field(`F${i}`, `累计工时 ${i + 1}`, 'Formula', { formula:'=IF([@标题]="空","",[@工时]/24)', number_format })),
    field('S', '工时标签', 'Formula', { formula:'=TEXT([@工时]/24,"[h]小时")', value_type:'Fvt_Text' }),
  ];
  const input = {
    format:'wenshu-wps-dbsheet-snapshot', version:1, name:'工时快照',
    schema:{ sheets:[table(7, '工时', fields, 3)] },
    recordsBySheet:{ 7:[row('r1', { T:'有值', N:27.5, F0:value, F1:value, S:'27小时' }),
      row('r2', { T:'零', N:0, F0:0, F1:0, S:'0小时' }), row('r3', { T:'空', N:0, F0:'', F1:'', S:'0小时' })] },
  };
  const resource = parseStandaloneResourceFile('snapshot.json', JSON.stringify(input));
  const { blob } = await prepareLocalBackup({ project:{ ...createLocalProject(), resources:[resource] }, assets:[] });
  const restored = (await readProjectBackup(blob)).project.resources[0];
  for (const { smartTable } of [resource, restored]) {
    const { table: result, records } = projectSmartTable(smartTable);
    for (const [index, [, pattern, display]] of cases.entries()) {
      const resultField = result.fields[index + 2];
      assert.deepEqual(resultField.formulaResultFormat, { kind:'time', pattern });
      assert.deepEqual(records.map(record => record.values[resultField.id]), [value, 0, '']);
      assert.equal(formatSmartValue(resultField, records[0].values[resultField.id]), display);
    }
    assert.equal(records[0].values.S, '27小时');
  }
  input.recordsBySheet[7][0] = row('r1', { T:'有值', N:27.5, F0:value, F1:3.5 / 24, S:'27小时' });
  assert.throws(() => convert(input), /记录 r1.*累计工时 2.*与 WPS 原始值不同/u);
});

test('V7 time formula masks diagnose unsupported masks, nonnumeric clocks and stale results', () => {
  const data = { formula:'=TIME(16,5,7)', number_format:'hh:mm:ss', value_type:'Fvt_number' };
  const source = field('F', '结束时间', 'Formula', data);
  const value = (16 * 3600 + 5 * 60 + 7) / 86400;
  const input = {
    format:'wenshu-wps-dbsheet-snapshot', version:1, name:'时间格式',
    schema:{ sheets:[table(7, '结果格式', [field('T', '标题', 'MultiLineText'), source], 1)] },
    recordsBySheet:{ 7:[row('r1', { T:'会议', F:value })] },
  };
  for (const mask of ['[h]:mm AM/PM', '[$-411]h:mm:ss AM/PM', '$0.0000', '£0.00;[红色](£0.00)']) {
    data.number_format = mask;
    assert.throws(() => convert(input), /结束时间.*number_format/u);
  }
  data.number_format = 'hh:mm:ss';
  input.recordsBySheet[7][0] = row('r1', { T:'会议', F:0.5 });
  assert.throws(() => convert(input), /记录 r1.*结束时间.*与 WPS 原始值不同/u);

  data.formula = '="16:05:07"';
  data.value_type = 'Fvt_Text';
  input.recordsBySheet[7][0] = row('r1', { T:'会议', F:'16:05:07' });
  assert.throws(() => convert(input), /结束时间.*时间显示格式需要公式返回数字序列值/u);
  data.value_type = '';
  assert.throws(() => convert(input), /记录 r1.*结束时间.*可显示的数字序列值/u);

  data.formula = '=TIME(0,0,0)';
  data.value_type = 'Fvt_number';
  input.recordsBySheet[7][0] = row('r1', { T:'会议', F:0 });
  const { table: result, records } = projectSmartTable(convert(input));
  assert.equal(formatSmartValue(result.fields.at(-1), records[0].values.F), '00:00:00');
});

test('V7 date masks reject text and invalid serials without changing blank results', () => {
  const source = { formula: '="2026-11-26"', number_format: 'yyyy/mm/dd;@', value_type: 'Fvt_Text' };
  const sheet = table(7, '结果格式', [
    field('T', '标题', 'MultiLineText'),
    field('F', '结算日期', 'Formula', source),
  ], 1);
  const input = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '公式日期',
    schema: { sheets: [sheet] }, recordsBySheet: { 7: [row('r1', { T: '报工1', F: '2026-11-26' })] },
  };
  assert.throws(() => convert(input), /结算日期.*需要公式返回数字序列值/u);

  source.value_type = '';
  assert.throws(() => convert(input), /记录 r1.*结算日期.*可显示的数字序列值/u);
  source.value_type = 'Fvt_number';
  for (const serial of [-1, 2958466]) {
    source.formula = '=' + serial;
    input.recordsBySheet[7][0] = row('r1', { T: '报工1', F: serial });
    assert.throws(() => convert(input), /记录 r1.*结算日期.*可显示的数字序列值/u);
  }
  for (const [serial, display] of [[0, '1900/01/00'], [60, '1900/02/29']]) {
    source.formula = '=' + serial;
    input.recordsBySheet[7][0] = row('r1', { T: '报工1', F: serial });
    const converted = projectSmartTable(convert(input));
    assert.equal(converted.records[0].values.F, serial);
    assert.equal(formatSmartValue(converted.fields.find(field => field.id === 'F'), serial), display);
  }

  source.formula = '=""';
  source.value_type = '';
  input.recordsBySheet[7][0] = row('r1', { T: '报工1', F: '' });
  const document = convert(input);
  assert.deepEqual(document.tables[0].fields.at(-1).formulaResultFormat, { kind: 'date', pattern: 'YYYY/MM/DD' });
  assert.equal(projectSmartTable(document).records[0].values.F, '');
});

function textFilterSnapshot() {
  const values = ['banana', 'BETA', 'carrot', '', 'dog'];
  return {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '文本筛选',
    schema: { sheets: [table(7, '筛选清单', [
      field('T', '文本', 'MultiLineText'), field('N', '搜索词', 'MultiLineText'),
      field('J', '名单', 'Formula', {
        // https://bbs.wps.cn/topic/44170
        formula: '=TEXTJOIN(",",1,FILTER([文本],IFERROR(FIND("a",[文本]),),""))', value_type: 'Fvt_Text',
      }),
    ], values.length)] },
    recordsBySheet: { 7: values.map((text, index) => row(`r${index + 1}`, { T: text, N: 'a', J: 'banana,carrot' })) },
  };
}

test('V7 imports a row array in a formula and verifies the raw conditional text output', () => {
  const input = textFilterSnapshot();
  const [sheet] = input.schema.sheets;
  sheet.fields.at(-1).data.formula = '=TEXTJOIN("|",TRUE,MID([@文本],{1,2},1))';
  const expected = ['b|a', 'B|E', 'c|a', '', 'd|o'];
  input.recordsBySheet[7] = input.recordsBySheet[7].map((record, index) => row(record.id, {
    ...JSON.parse(record.fields), J: expected[index],
  }));
  const document = normalizeSmartDocument(JSON.parse(JSON.stringify(convert(input))));
  const [table] = document.tables;
  assert.equal(table.fields.at(-1).formula, '=TEXTJOIN("|",TRUE,MID([@T],{1,2},1))');
  assert.deepEqual(projectSmartTable(document).records.map(record => record.values.J), expected);
  input.recordsBySheet[7][0] = row('r1', { T: 'banana', N: 'a', J: 'b' });
  assert.throws(() => convert(input), /名单.*与 WPS 原始值不同/u);
  sheet.fields.at(-1).data.formula = '={T}';
  assert.throws(() => convert(input), /未识别的引用或运算符/u);
});

test('V7 imports WPS substring filters and checks raw text across save and reopen', () => {
  const input = textFilterSnapshot();
  const document = normalizeSmartDocument(JSON.parse(JSON.stringify(convert(input))));
  const [sheet] = document.tables;
  assert.equal(sheet.fields.at(-1).formula, '=TEXTJOIN(",",1,FILTER([#T],IFERROR(FIND("a",[#T]),),""))');
  assert.ok(projectSmartTable(document).records.every(record => record.values.J === 'banana,carrot'));
  assert.ok(sheet.records.every(record => record.values.J === null));
  const edited = applySmartDocumentOperations(document, [{ type: 'record:update', tableId: sheet.id, recordId: 'r2', values: { T: 'pear' } }]);
  assert.ok(projectSmartTable(edited).records.every(record => record.values.J === 'banana,pear,carrot'));
  input.schema.sheets[0].fields.at(-1).data.formula = '=TEXTJOIN(",",1,FILTER([文本],IFERROR(FIND([@搜索词],[文本]),0),""))';
  assert.ok(projectSmartTable(convert(input)).records.every(record => record.values.J === 'banana,carrot'));
});

test('V7 text-filter import rejects stale caches and ambiguous bare scalar operands', () => {
  const input = textFilterSnapshot();
  const source = input.recordsBySheet[7][1];
  input.recordsBySheet[7][1] = row(source.id, { ...JSON.parse(source.fields), J: 'banana' });
  assert.throws(() => convert(input), /筛选清单.*记录 r2.*名单.*与 WPS 原始值不同/u);
  input.recordsBySheet[7][1] = source;
  const fieldData = input.schema.sheets[0].fields.at(-1).data;
  for (const formula of [
    '=TEXTJOIN(",",1,FILTER([文本],IFERROR(FIND([搜索词],[文本]),0),""))',
    '=TEXTJOIN(",",1,FILTER([文本],IFERROR(FIND("a",[文本]),[搜索词]),""))',
    '=TEXTJOIN(",",1,FILTER([文本],IFERROR(LEN([文本]),0),""))',
  ]) {
    fieldData.formula = formula;
    assert.throws(() => convert(input), /裸字段引用在此处可能指整列/u, formula);
  }
});
