import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations, normalizeSmartDocument } from '../public/core/smart-document.js';
import { setSmartRelationSources } from '../public/core/smart-document-relation-sources.js';
import { createSmartWorkdayCounter, isSmartCalendarWorkday } from '../public/core/smart-document-workdays.js';
import { createSmartFormulaColumn, evaluateSmartFormula, parseSmartFormula } from '../public/core/smart-document-formula.js';
import { formatSmartValue, projectSmartRecordDraft, projectSmartTable } from '../public/core/smart-document-query.js';
import { resolveSmartFormulaNames } from '../public/smart-document-formula-editor.js';
import { planFieldBatch } from '../public/smart-document-batch.js';
import { exportStandaloneResource, parseStandaloneResourceFile } from '../public/resource-import.js';
import { prepareLocalBackup, readProjectBackup } from '../public/project-transfer.js';
import { createLocalProject } from '../public/wiki-demo.js';

const run = (formula, values = {}) => evaluateSmartFormula(parseSmartFormula(formula), id => values[id]);

test('WEEKNUM calculates WPS annual weeks starting on Sunday or Monday', () => {
  assert.equal(run('WEEKNUM(DATE(2026,1,4))'), 2);
  assert.equal(run('WEEKNUM(DATE(2026,1,4),2)'), 1);
  assert.equal(run('WEEKNUM([@day],2)', { day: '2026-01-05T23:59:18' }), 2);
  assert.equal(run('WEEKNUM(DATE(2025,12,31),2)'), 53);
  assert.equal(run('WEEKNUM(DATE(2026,1,1),2)'), 1);
  assert.equal(run('IFERROR(WEEKNUM("2026-02-30",2),"日期无效")'), '日期无效');
  assert.equal(run('IFERROR(WEEKNUM(DATE(2026,1,1),0),"类型无效")'), '类型无效');
  assert.throws(() => parseSmartFormula('WEEKNUM()'), /参数/);
});

test('time extractors handle stored clocks, date times, time serials and AM/PM', () => {
  assert.equal(run('HOUR(0.78125)'), 18);
  assert.equal(run('MINUTE(0.78125)'), 45);
  assert.equal(run('SECOND("12:00:25 AM")'), 25);
  assert.equal(run('HOUR("6:45 PM")'), 18);
  assert.equal(run('HOUR("12:00 AM")'), 0);
  assert.equal(run('HOUR("12:00 PM")'), 12);
  assert.equal(run('MINUTE([@clock])', { clock: '6:07' }), 7);
  assert.equal(run('SECOND([@clock])', { clock: '2026-01-05T23:59:18' }), 18);
  assert.equal(run('HOUR("2026-01-05T00:28:16Z")'), 8);
  assert.equal(run('HOUR(DATE(2026,1,5))'), 0);
  assert.equal(run('IFERROR(SECOND("12:60"),"时间无效")'), '时间无效');
});

test('WPS month offsets clamp short months and produce usable date results', () => {
  const format = formula => run(`TEXT(${formula},"YYYY-MM-DD")`);
  assert.equal(format('EDATE(DATE(2025,12,31),6)'), '2026-06-30');
  assert.equal(format('EDATE("2024/2/18",0)'), '2024-02-18');
  assert.equal(format('EDATE("2024-03-31T19:24:00",-1.9)'), '2024-02-29');
  assert.equal(format('EDATE(DATE(2026,4,15),-3)'), '2026-01-15');
  assert.equal(format('EOMONTH(DATE(2024,1,12),1)'), '2024-02-29');
  assert.equal(format('EOMONTH(DATE(2025,1,12),1)'), '2025-02-28');
  assert.equal(format('EOMONTH(DATE(9999,12,1),0)'), '9999-12-31');
  assert.equal(run('IFERROR(EDATE("2026/2/30",1),"日期无效")'), '日期无效');
  assert.equal(run('IFERROR(EOMONTH(DATE(1900,1,1),-1),"超过范围")'), '超过范围');
  assert.throws(() => parseSmartFormula('EDATE(1)'), /参数数量/);
});

test('WPS quarter formulas can round up to a multiple without moving an exact multiple', () => {
  const quarter = 'TEXT(DATE(YEAR([@day]),CEILING(MONTH([@day])/3,1)*3-2,1),"YYYY-MM-DD")';
  assert.equal(run(quarter, { day: '2026-06-30' }), '2026-04-01');
  assert.equal(run(quarter, { day: '2026-07-01' }), '2026-07-01');
  assert.equal(run('CEILING(0.14,0.02)'), 0.14);
  assert.equal(run('CEILING(1e-300,1e300)'), 1e300);
  assert.equal(run('CEILING(-4.42,-0.1)'), -4.5);
  assert.equal(run('IFERROR(CEILING(4,-1),"基数无效")'), '基数无效');
});

test('WPS directional rounding handles signs and decimal positions without moving exact values', () => {
  assert.equal(run('ROUNDUP(3.14159,2)'), 3.15);
  assert.equal(run('ROUNDUP(-3.14159,2)'), -3.15);
  assert.equal(run('ROUNDUP(31415.92654,-2)'), 31500);
  assert.equal(run('ROUNDUP(0.14,2)'), 0.14);
  assert.equal(run('ROUNDUP(0.1+0.2,1)'), 0.3);
  assert.equal(run('ROUNDUP(5e-324,-2)'), 100);
  assert.equal(run('ROUNDDOWN(-3.14159,1)'), -3.1);
  assert.equal(run('ROUNDDOWN(31415.92654,-2)'), 31400);
  assert.equal(run('ROUNDDOWN(0.29,2)'), 0.29);
  assert.equal(run('ROUNDDOWN(-0.01,0)'), 0);
  assert.equal(run('ROUNDDOWN(1e308,15)'), 1e308);
  assert.equal(run('IFERROR(ROUNDUP(1,16),"位数无效")'), '位数无效');
  assert.throws(() => parseSmartFormula('ROUNDUP(2)'), /参数/);
});

test('WPS parity, exponential, square root and sine functions handle scalar boundaries', () => {
  assert.deepEqual(['EVEN(153)', 'EVEN(2)', 'EVEN(-0.1)', 'EVEN(0)', 'ODD(2)', 'ODD(-2.5)', 'ODD(0)', 'ODD(3)'].map(run),
    [154, 2, -2, 0, 3, -3, 1, 3]);
  assert.equal(run('EXP(1)'), Math.E);
  assert.equal(run('EXP(0)'), 1);
  assert.equal(run('SQRT(144)'), 12);
  assert.equal(run('SIN(1.5707963267948966)'), 1);
  assert.equal(run('LOG(1000)'), 3);
  assert.equal(run('LOG(64,2)'), 6);
  assert.equal(run('IFERROR(SQRT(-4),"无效")'), '无效');
  assert.equal(run('IFERROR(EXP(800),"超出范围")'), '超出范围');
  assert.equal(run('IFERROR(LOG(2,1),"底数无效")'), '底数无效');
  assert.equal(run('IFERROR(ODD(9007199254740992),"超出精度")'), '超出精度');
});

test('FLOOR and POWER handle signed multiples and fractional exponents', () => {
  assert.equal(run('FLOOR(5.22,0.1)'), 5.2);
  assert.equal(run('FLOOR(0.14,0.02)'), 0.14);
  assert.equal(run('FLOOR(-5.22,-0.1)'), -5.2);
  assert.equal(run('FLOOR(0.01,1)'), 0);
  assert.equal(run('IFERROR(FLOOR(5,-1),"异号")'), '异号');
  assert.equal(run('POWER(2.5,5)'), 97.65625);
  assert.equal(run('POWER(-2,3)'), -8);
  assert.equal(run('POWER(16,0.5)'), 4);
  assert.equal(run('POWER(2,-3)'), 0.125);
  assert.equal(run('IFERROR(POWER(-2,0.5),"无效")'), '无效');
});

test('CHAR reproduces WPS smart-table ASCII and high-byte replacement characters', () => {
  assert.equal(run('CHAR(10) & CHAR(44) & CHAR(65)'), '\n,A');
  assert.equal(run('UNICODE(CHAR(127))'), 127);
  for (let code = 128; code <= 255; code++) {
    assert.equal(run(`CHAR(${code})`), '\uFFFD', `WPS CHAR(${code})`);
  }
  assert.equal(run('CHAR(255.9)'), '\uFFFD');
  assert.equal(run('CHAR(65.9)'), 'A');
  assert.equal(run('IFERROR(CHAR(0),"无效")'), '无效');
  assert.equal(run('IFERROR(CHAR(256),"无效")'), '无效');
  assert.throws(() => parseSmartFormula('CHAR(1,2)'), /参数/);
});

test('NUMBERSTRING renders the three WPS training workbook styles', () => {
  assert.equal(run('NUMBERSTRING(7985,1)'), '七千九百八十五');
  assert.equal(run('NUMBERSTRING(7910,1)'), '七千九百一十');
  assert.equal(run('NUMBERSTRING(7985,2)'), '柒仟玖佰捌拾伍');
  assert.equal(run('NUMBERSTRING(8100,3)'), '八一〇〇');
  assert.equal(run('IFERROR(NUMBERSTRING(-1,1),"仅正整数")'), '仅正整数');
  assert.equal(run('IFERROR(NUMBERSTRING(1.2,1),"仅正整数")'), '仅正整数');
  assert.equal(run('IFERROR(NUMBERSTRING(1,4),"样式错误")'), '样式错误');
});

test('TEXT supports the WPS DBNum1 format with fraction, grouping and text inputs', () => {
  for (const [input, expected] of [
    [0, '〇'], [12, '一十二'], [101, '一百〇一'], [-102.05, '负一百〇二.〇五'],
    [100001001, '一亿一千〇一'], [100010000, '一亿〇一万'], [10 ** 12, '一兆'],
    [10 ** 16, '一〇〇〇〇兆'], ['0012', '一十二'], ['1,234', '一千二百三十四'],
    ['12%', '〇.一二'], ['文本', '文本'], [false, 'FALSE'], [null, '〇'],
  ]) {
    assert.equal(run('TEXT([@number],"[dbnum1]")', { number: input }), expected);
  }
  assert.equal(run('TEXT(2,[@mask])', { mask:'[DBNum1]' }), '二');
  assert.throws(() => parseSmartFormula('TEXT(1,"[DBNum1]0")'), /不支持此格式/u);
});

test('NETWORKDAYS.PLUS counts inclusive Chinese holidays, make-up days and ordinary weeks', () => {
  const between = (start, end) => run('networkdays.plus([@start], [@end])', { start, end });
  assert.equal(between('2025-10-01', '2025-10-08'), 0);
  assert.equal(between('2025-09-26', '2025-10-02'), 4);
  assert.equal(between('2025-10-11', '2025-10-11'), 1);
  assert.equal(between('2025-12-31', '2026-01-04'), 2);
  assert.equal(between('2026-01-04T23:45:00', '2026-01-04'), 1);
  assert.equal(between('2026-05-09', '2026-05-10'), 1);
  assert.equal(between('2027-09-15', '2027-09-15'), 0);
  assert.equal(between('2028-08-06', '2028-08-12'), 5);
  assert.equal(between('2028-08-12', '2028-08-06'), -5);
  assert.equal(run('NETWORKDAYS.PLUS(DATE(2026,1,1),DATE(2026,1,4))'), 1);
  assert.equal(run('IFERROR(NETWORKDAYS.PLUS("2026-02-30",DATE(2026,3,1)),"无效")'), '无效');
  assert.throws(() => parseSmartFormula('NETWORKDAYS.PLUS(1)'), /参数数量/);
  assert.throws(() => parseSmartFormula('SUM.constructor(1)'), /不支持/);
});

test('one custom work calendar controls NETWORKDAYS.PLUS for all tables, drafts, and record batches', async () => {
  const table = (id, extraFields = []) => ({ id, title: id, fields: [
    { id: 'title', title: '记录', type: 'text' },
    { id: 'count', title: '计数', type: 'number' },
    { id: 'plus', title: '工作日', type: 'formula', formula: '=NETWORKDAYS.PLUS("2026-01-01","2026-01-04")' },
    { id: 'reverse', title: '倒序', type: 'formula', formula: '=NETWORKDAYS.PLUS("2026-01-04","2026-01-01")' },
    { id: 'plain', title: '普通工作日', type: 'formula', formula: '=NETWORKDAYS("2026-01-01","2026-01-04")' },
    { id: 'shift', title: '普通日期推算', type: 'formula', formula: '=TEXT(WORKDAY(DATE(2026,1,2),1),"YYYY-MM-DD")' },
    ...extraFields,
  ], records: [{ id: 'row', values: { title: '任务' } }], views: [{ id: 'grid', title: '表格', type: 'grid' }] });
  const input = { version: 1, activeTableId: 'first', tables: [table('first'), table('second')] };
  const calendar = { statutoryHolidays: false, weekendDays: [5, 4], workdays: ['2026-01-02', '2026-01-01'], restDays: ['2026-01-03'] };
  const document = applySmartDocumentOperations(input, [{ type: 'workdayCalendar:update', calendar }]);
  const resource = { id: 'calendar', type: 'smartTable', name: '工作日历', smartTable: document };
  const json = parseStandaloneResourceFile('calendar.json', exportStandaloneResource(resource));
  const backup = await prepareLocalBackup({ project: { ...createLocalProject(), resources: [json] }, assets: [] });
  const restored = (await readProjectBackup(backup.blob)).project.resources[0].smartTable;
  assert.deepEqual(restored, document);
  assert.deepEqual(restored.workdayCalendar, { ...calendar, weekendDays: [4, 5], workdays: ['2026-01-01', '2026-01-02'] });
  for (const table of restored.tables) {
    const values = projectSmartTable(restored, { tableId: table.id }).records[0].values;
    assert.deepEqual([values.plus, values.reverse, values.plain, values.shift], [3, -3, 2, '2026-01-05']);
  }
  const draft = projectSmartRecordDraft(restored, 'second', { title: '草稿' });
  assert.equal(draft.record.values.plus, 3);
  const [first] = restored.tables;
  const result = planFieldBatch({ document: restored, table: first, view: first.views[0] }, 'count', first.fields[2].formula);
  assert.equal(result.changes[0].value, 3);

  const remote = applySmartDocumentOperations({ version: 1, activeTableId: 'external', tables: [table('external')] }, [
    { type: 'workdayCalendar:update', calendar: { statutoryHolidays: false, weekendDays: [], workdays: [], restDays: [] } },
  ]);
  const crossFile = normalizeSmartDocument({ ...restored, tables: [table('first', [
    { id: 'link', title: '来源', type: 'recordLink', recordLinkSettings: {
      tableId: 'external', sourceResourceId: 'remote', mode: 'automatic', multiple: true,
      rules: [{ currentFieldId: 'title', targetFieldId: 'title' }],
    } },
    { id: 'externalPlus', title: '来源的工作日', type: 'lookup', lookupSettings: {
      source: 'relation', linkFieldId: 'link', targetFieldId: 'plus', aggregation: 'Sum',
    } },
  ])] });
  setSmartRelationSources(crossFile, id => id === 'remote' ? remote : null);
  assert.equal(projectSmartTable(crossFile).records[0].values.externalPlus, 4);
  assert.equal(projectSmartTable(crossFile).records[0].values.plus, 3);

  const reset = applySmartDocumentOperations(restored, [{ type: 'workdayCalendar:update', calendar: null }]);
  assert.equal(Object.hasOwn(reset, 'workdayCalendar'), false);
  assert.equal(projectSmartTable(reset).records[0].values.plus, 1);
  assert.equal(Object.hasOwn(normalizeSmartDocument(input), 'workdayCalendar'), false);
  for (const patch of [{ statutoryHolidays: 'false' }, { weekendDays: [7] }, { weekendDays: [0, 0] },
    { restDays: ['2026-02-30'] }, { restDays: ['2026-01-01'] }]) {
    assert.throws(() => applySmartDocumentOperations(document, [
      { type: 'workdayCalendar:update', calendar: { ...calendar, ...patch } },
    ]), /workdayCalendar/);
  }
});

test('specific dates override statutory holidays and make-up workdays, then custom weekends apply', () => {
  const calendar = {
    statutoryHolidays: true, weekendDays: [0, 6],
    workdays: ['2026-10-01'], restDays: ['2026-10-10'],
  };
  assert.equal(isSmartCalendarWorkday('2026-10-01', calendar, { includeOverrides: false }), false);
  assert.equal(isSmartCalendarWorkday('2026-10-10', calendar, { includeOverrides: false }), true);
  const count = createSmartWorkdayCounter(calendar);
  assert.equal(count('2026-10-01', '2026-10-01'), 1);
  assert.equal(count('2026-10-10', '2026-10-10'), 0);
  assert.equal(count('2026-10-11', '2026-10-11'), 0);
  assert.equal(count('2026-10-01', '2026-10-11'), 3);
  const transformed = createSmartWorkdayCounter({ ...calendar, weekendDays: [0, 1, 2, 3, 4, 5, 6], workdays: [], restDays: [] });
  assert.equal(transformed('2026-10-09', '2026-10-12'), 1);
});

test('the WPS workday classifier can use date field arithmetic without coercing date-shaped text', () => {
  const table = { id: 'days', title: '工作日', fields: [
    { id: 'day', title: '日期', type: 'date' }, { id: 'note', title: '日期备注', type: 'text' },
  ], records: [
    { id: 'work', values: { day: '2025-10-10', note: '2025-10-10' } },
    { id: 'extra', values: { day: '2025-10-11' } },
    { id: 'holiday', values: { day: '2025-10-01' } },
    { id: 'holidayWeekend', values: { day: '2025-10-04' } },
    { id: 'weekend', values: { day: '2025-10-18' } },
    { id: 'blank', values: {} },
  ], views: [{ id: 'grid', title: '表格', type: 'grid' }] };
  const classifier = '=IF(ISBLANK([@日期]),"",IF(WEEKDAY([@日期],2)>5,IF(NETWORKDAYS.PLUS([@日期],[@日期])=1,"补班",IF((NETWORKDAYS.PLUS([@日期]-1,[@日期]+1)=0)+(NETWORKDAYS.PLUS([@日期]-2,[@日期]+2)<=2),"节假日周末","双休日")),IF(NETWORKDAYS.PLUS([@日期],[@日期])=1,"工作日","节假日")))';
  table.fields.push(
    { id: 'kind', title: '日历类型', type: 'formula', formula: resolveSmartFormulaNames(classifier, [table], table.id) },
    { id: 'textPlus', title: '普通文本加法', type: 'formula', formula: '=IFERROR([@note]+1,"无效")' },
  );
  const doc = normalizeSmartDocument({ version: 1, activeTableId: 'days', tables: [table] });
  const projected = projectSmartTable(normalizeSmartDocument(JSON.parse(JSON.stringify(doc)))).records;
  assert.deepEqual(projected.map(record => record.values.kind), ['工作日','补班','节假日','节假日周末','双休日','']);
  assert.equal(projected[0].values.textPlus, '无效');
  assert.deepEqual([1, 2, 3, 11, 12, 17].map(type => run(`WEEKDAY("2025-10-12",${type})`)), [1, 7, 6, 7, 6, 1]);
  assert.equal(run('WEEKDAY("2025-10-12")'), 1);
  assert.equal(run('ISBLANK([@x])'), true);
  assert.equal(run('ISBLANK(0)'), false);
});

test('clock fields support arithmetic without coercing clock-shaped text', () => {
  const table = { id: 'trips', title: '行程表', fields: [
    { id: 'start', title: '开始时间', type: 'time' },
    { id: 'end', title: '结束时间', type: 'time' },
    { id: 'note', title: '备注', type: 'text' },
    { id: 'duration', title: '用时', type: 'formula', formula: '=TEXT([@end]-[@start],"HH:MM")' },
    { id: 'minutes', title: '用时（分钟）', type: 'formula', formula: '=ROUND(([@end]-[@start])*1440,0)' },
    { id: 'nextStart', title: '延后开始', type: 'formula', formula: '=TEXT([@start]+TIME(0,15,0),"HH:MM")' },
    { id: 'invalid', title: '文本相减', type: 'formula', formula: '=IFERROR([@end]-[@note],"无效")' },
  ], records: [
    { id: 'trip', values: { start: '06:50:00', end: '11:10:00', note: '06:50:00' } },
    { id: 'zero', values: { start: '00:00:00', end: '00:00:00', note: '00:00:00' } },
  ], views: [{ id: 'grid', title: '表格', type: 'grid' }] };
  const document = normalizeSmartDocument({ version: 1, activeTableId: table.id, tables: [table] });
  const results = projectSmartTable(document).records.map(({ values, issues }) => [
    values.start, values.note, values.duration, values.minutes, values.nextStart, values.invalid, issues,
  ]);
  assert.deepEqual(results, [
    ['06:50:00', '06:50:00', '04:20', 260, '07:05', '无效', []],
    ['00:00:00', '00:00:00', '00:00', 0, '00:15', '无效', []],
  ]);
});

test('system timestamp arithmetic uses Shanghai time without coercing timestamp-shaped text', () => {
  const dateFormat = { kind: 'date', pattern: 'YYYY-MM-DD' };
  const table = { id: 'shifts', title: '报工', fields: [
    { id: 'name', title: '标题', type: 'text' },
    { id: 'created', title: '创建时间', type: 'createdAt' },
    { id: 'updated', title: '最后修改时间', type: 'updatedAt' },
    { id: 'note', title: '备注', type: 'text' },
    { id: 'cutoff', title: '结算日期', type: 'formula', formulaResultFormat: dateFormat,
      formula: '=IF(ISBLANK([@created]),"",INT([@created]-TIME(7,0,0)))' },
    { id: 'shiftEnd', title: '延后日期', type: 'formula', formulaResultFormat: dateFormat,
      formula: '=IF(ISBLANK([@updated]),"",INT(TIME(17,0,0)+[@updated]))' },
    { id: 'invalid', title: '不自动转换文本', type: 'formula',
      formula: '=IFERROR([@note]-TIME(7,0,0),"无效")' },
  ], records: [
    { id: 'before', createdAt: '2026-11-25T22:59:59.999Z', updatedAt: '2026-11-25T22:59:59.999Z',
      values: { name: '临界前', note: '2026-11-25T22:59:59.999Z' } },
    { id: 'cutoff', createdAt: '2026-11-25T23:00:00Z', updatedAt: '2026-11-25T23:00:00Z',
      values: { name: '临界点', note: '2026-11-25T23:00:00Z' } },
    { id: 'blank', values: { name: '旧记录', note: '2026-11-25T23:00:00Z' } },
  ], views: [{ id: 'grid', title: '表格', type: 'grid' }] };
  const document = normalizeSmartDocument({ version: 1, activeTableId: table.id, tables: [table] });
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(document)));
  const [, , , , cutoffField, shiftEndField] = reopened.tables[0].fields;
  const records = projectSmartTable(reopened).records;
  assert.deepEqual(records.map(({ values, issues }) => [
    values.created, values.updated, values.cutoff, values.shiftEnd, values.invalid, issues,
  ]), [
    ['2026-11-25T22:59:59.999Z', '2026-11-25T22:59:59.999Z', 46351, 46352, '无效', []],
    ['2026-11-25T23:00:00Z', '2026-11-25T23:00:00Z', 46352, 46353, '无效', []],
    [null, null, '', '', '无效', []],
  ]);
  assert.deepEqual(records.map(({ values }) => [
    formatSmartValue(cutoffField, values.cutoff), formatSmartValue(shiftEndField, values.shiftEnd),
  ]), [['2026-11-25', '2026-11-26'], ['2026-11-26', '2026-11-27'], ['', '']]);
});

test('INT on a direct date field preserves the Shanghai day for cross-table lookups', () => {
  const dateFormat = { pattern:'YYYY-MM-DD', showTime:false, showWeekday:false };
  const dayField = { id:'day', title:'日期键', type:'formula', formula:'IF(ISBLANK([@date]),"",INT([@date]))',
    formulaResultFormat:{ kind:'date', pattern:'YYYY-MM-DD' } };
  const fields = [
    { id:'name', title:'标题', type:'text' },
    { id:'date', title:'实际时间', type:'date', dateFormat },
    dayField,
  ];
  const grid = { id:'grid', title:'表格', type:'grid' };
  const document = normalizeSmartDocument({ version:1, activeTableId:'daily', tables:[
    { id:'daily', title:'日报', fields:[
      ...fields, { id:'as_text', title:'日期文本', type:'text' },
      { id:'text_check', title:'文本检查', type:'formula', formula:'IFERROR(INT([@as_text]),"非日期")' },
      { id:'lookup', title:'当天记录', type:'lookup', lookupSettings:{
        source:'match', tableId:'orders', targetFieldId:'name', aggregation:'Origin',
        rules:[{ targetFieldId:'day', operator:'eq', currentFieldId:'day' }],
      } },
    ], records:[
      { id:'a', values:{ name:'第一天', date:'2026-11-26T13:27:51', as_text:'2026-11-26T13:27:51' } },
      { id:'b', values:{ name:'第二天', date:'2026-11-27' } },
      { id:'empty', values:{ name:'未填日期' } },
    ], views:[grid] },
    { id:'orders', title:'订单', fields, records:[
      { id:'morning', values:{ name:'早班', date:'2026-11-26T00:00:00' } },
      { id:'night', values:{ name:'晚班', date:'2026-11-26T23:59:59' } },
      { id:'next', values:{ name:'次日', date:'2026-11-27T00:00:01' } },
    ], views:[grid] },
  ] });
  const projection = projectSmartTable(document);
  assert.deepEqual(projection.records.map(({ values, issues }) => [
    values.date, values.day, formatSmartValue(projection.table.fields[2], values.day), values.lookup, issues,
  ]), [
    ['2026-11-26T13:27:51', 46352, '2026-11-26', ['早班','晚班'], []],
    ['2026-11-27', 46353, '2026-11-27', ['次日'], []],
    [null, '', '', [], []],
  ]);
  assert.equal(projection.records[0].values.text_check, '非日期');
  const changed = applySmartDocumentOperations(document, [
    { type:'record:update', tableId:'orders', recordId:'night', values:{ date:'2026-11-27T00:00:00' } },
  ]);
  assert.deepEqual(projectSmartTable(changed).records.map(record => record.values.lookup), [['早班'], ['晚班','次日'], []]);
});

test('WORKDAY and WORKDAY.INTL shift calendar dates with optional listed days off and custom weekends', () => {
  const date = formula => run(`TEXT(${formula},"YYYY-MM-DD")`);
  assert.equal(date('WORKDAY(DATE(2026,1,2),1)'), '2026-01-05');
  assert.equal(date('WORKDAY(DATE(2026,1,2),1,DATE(2026,1,5))'), '2026-01-06');
  assert.equal(date('WORKDAY.INTL(DATE(2026,1,2),1,11)'), '2026-01-03');
  assert.equal(date('WORKDAY.INTL(DATE(2026,1,4),-1,"0000011")'), '2026-01-02');
  assert.equal(date('WORKDAY.INTL(DATE(2026,1,4),0.9)'), '2026-01-04');
  assert.equal(date('WORKDAY.INTL(DATE(2026,1,4),1,,DATE(2026,1,5))'), '2026-01-06');
  assert.equal(run('IFERROR(WORKDAY.INTL(DATE(2026,1,1),1,"1111111"),"无工作日")'), '无工作日');
  assert.equal(run('IFERROR(WORKDAY(DATE(9999,12,31),1),"越界")'), '越界');
  const holidays = createSmartFormulaColumn(['2026-01-05', '2026-01-05', '2026-01-06', '2026-01-03', null]);
  const range = parseSmartFormula('TEXT(WORKDAY(DATE(2026,1,2),1,calendar![holiday]),"YYYY-MM-DD")');
  assert.equal(evaluateSmartFormula(range, () => null, () => holidays), '2026-01-07');
});

test('NETWORKDAYS counts weekdays and a referenced holiday list without applying the national schedule', () => {
  assert.equal(run('NETWORKDAYS(DATE(2026,1,1),DATE(2026,1,4))'), 2);
  assert.equal(run('NETWORKDAYS(DATE(2026,1,1),DATE(2026,1,4),DATE(2026,1,1))'), 1);
  assert.equal(run('NETWORKDAYS(DATE(2026,1,4),DATE(2026,1,1),DATE(2026,1,3))'), -2);
  const dates = createSmartFormulaColumn(['2026-01-01','2026-01-01','2026-01-03','2026-01-05', null]);
  const parsed = parseSmartFormula('NETWORKDAYS(DATE(2026,1,1),DATE(2026,1,5),calendar![holiday])');
  assert.equal(evaluateSmartFormula(parsed, () => null, () => dates), 1);
  assert.equal(run('IFERROR(NETWORKDAYS(DATE(2026,1,1),DATE(2026,1,4),"非法"),"日期错误")'), '日期错误');
});

test('DATEDIF calculates full years from a WPS birthday field using the Shanghai calendar day', () => {
  const table = { id: 'people', title: '人员', fields: [{ id: 'birth', title: '生日', type: 'date' }],
    records: [
      { id: 'a', values: { birth: '2001-03-15T09:00:00' } },
      { id: 'b', values: { birth: '2001-03-16' } },
      { id: 'c', values: {} },
      { id: 'future', values: { birth: '2026-03-17' } },
    ], views: [{ id: 'grid', title: '表格', type: 'grid' }] };
  const expression = '=IFERROR(IF(DATEDIF([@生日],TODAY(),"D")<0,"",DATEDIF([@生日],TODAY(),"Y")),"")';
  const formula = resolveSmartFormulaNames(expression, [table], table.id);
  assert.equal(formula, '=IFERROR(IF(DATEDIF([@birth],TODAY(),"D")<0,"",DATEDIF([@birth],TODAY(),"Y")),"")');
  table.fields.push({ id: 'age', title: '周岁', type: 'formula', formula });
  const project = normalizeSmartDocument({ version: 1, activeTableId: 'people', tables: [table] });
  const restored = normalizeSmartDocument(JSON.parse(JSON.stringify(project)));
  const beforeBirthday = Date.parse('2026-03-14T15:59:59.999Z');
  const values = now => projectSmartTable(restored, { now }).records.map(record => record.values.age);
  assert.deepEqual(values(beforeBirthday), [24, 24, '', '']);
  assert.deepEqual(values(beforeBirthday + 1), [25, 24, '', '']);
});

test('DATEDIF follows calendar-day dates for days and counts only whole months', () => {
  const interval = unit => run(`DATEDIF(DATE(2011,12,1),DATE(2013,6,10),"${unit}")`);
  assert.deepEqual(['Y', 'm', 'D', 'Ym'].map(interval), [1, 18, 557, 6]);
  assert.equal(run('DATEDIF("2024-02-28T23:59:00",DATE(2024,3,1),"D")'), 2);
  assert.equal(run('DATEDIF(DATE(2024,1,31),DATE(2024,2,29),"M")'), 0);
  assert.equal(run('DATEDIF(DATE(2024,2,29),DATE(2025,3,1),"Y")'), 1);
  assert.equal(run('DATEDIF(61,DATE(1900,3,1),"D")'), 0);
  assert.equal(run('IFERROR(DATEDIF(DATE(2026,12,31),DATE(2026,1,1),"Y"),"未来日期")'), 0);
  assert.throws(() => run('DATEDIF("2026-02-30",DATE(2026,4,1),"D")'), /有效日期/);
  assert.throws(() => run('DATEDIF(DATE(2026,1,1),DATE(2026,4,1),"X")'), /单位/);
  assert.equal(run('ERROR.TYPE(DATEDIF(DATE(2026,1,1),DATE(2026,4,1),"X"))'), 6);
  assert.throws(() => parseSmartFormula('DATEDIF(1,2)'), /参数数量/);
});

test('DATEDIF MD borrows the actual previous end month and can return a negative remainder', () => {
  const days = (start, end, unit = 'MD') => run(`DATEDIF("${start}","${end}","${unit}")`);
  assert.equal(days('2024-01-31', '2024-03-01'), -1);
  assert.equal(days('2023-01-31', '2023-03-01', 'md'), -2);
  assert.equal(days('2024-01-31', '2024-02-29'), 29);
  assert.equal(days('2023-12-31', '2024-01-15'), 15);
  assert.equal(days('2024-02-03T23:59:00', '2024-02-20'), 17);
  assert.equal(days('2024-03-10', '2024-04-10'), 0);
  assert.equal(days('2024-03-01', '2024-01-31'), 1);
});

test('DATEDIF YD reproduces the start-year calendar and leap-day rollover in WPS', () => {
  const fixtures = [
    ['2019-01-01', '2020-03-01', 59],
    ['2019-01-01', '2020-02-29', 59],
    ['2019-02-28', '2020-03-01', 2],
    ['2020-01-01', '2020-03-01', 60],
    ['2020-01-01', '2021-03-01', 60],
    ['2019-03-01', '2020-02-29', 365],
    ['2019-03-01', '2021-02-28', 364],
    ['2019-12-30', '2024-03-15', 76],
    ['2020-03-01', '2024-02-29', 365],
    ['2020-02-28', '2021-03-01', 1],
    ['2020-02-29', '2021-02-28', 365],
    ['2020-02-29', '2021-03-01', 0],
    ['2020-02-29', '2022-01-01', 307],
    ['2020-02-29', '2022-03-02', 1],
    ['2020-02-29', '2024-03-01', 1],
  ];
  const days = (start, end) => run(`DATEDIF("${start}","${end}","yd")`);
  for (const [start, end, expected] of fixtures) assert.equal(days(start, end), expected, `${start} → ${end}`);
  assert.equal(days('2020-02-29', '2020-02-29'), 0);
  assert.equal(days('0096-01-01', '0097-03-01'), 60);
  assert.equal(days('9998-11-30', '9999-01-01'), 32);
  assert.equal(days('2024-03-01', '2024-01-31'), -30);
  assert.throws(() => days('2024-02-30', '2024-03-01'), /有效日期/);
});

test('DATEDIF preserves the signed WPS results for all six units on reversed dates', () => {
  const units = ['D','M','Y','YM','MD','YD'];
  const compare = (start, end) => units.map(unit => run(`DATEDIF("${start}","${end}","${unit}")`));
  assert.deepEqual(compare('2024-03-01','2024-01-31'), [-30,-1,0,-1,1,-30]);
  assert.deepEqual(compare('2021-02-28','2020-02-29'), [-365,-11,0,-11,-30,-365]);
  assert.deepEqual(compare('2024-08-29','2021-04-30'), [-1217,-39,-3,-3,-30,-121]);
  assert.deepEqual(compare('2026-05-01','2026-05-01'), [0,0,0,0,0,0]);
});

test('NOW and TODAY use the same Shanghai clock in each projection and display seconds', t => {
  const table = { id: 'clock', title: '时钟', fields: [
    { id: 'title', title: '记录', type: 'text' },
    { id: 'instant', title: '当前时间', type: 'formula', formula: '=NOW()',
      formulaResultFormat: { kind: 'date', pattern: 'YYYY/MM/DD HH:mm:ss' } },
    { id: 'today', title: '今天', type: 'formula', formula: '=TODAY()' },
    { id: 'dayMatch', title: '同一天', type: 'formula', formula: '=INT(NOW())=[@today]' },
  ], records: [{ id: 'a', values: { title: '甲' } }, { id: 'b', values: { title: '乙' } }],
  views: [{ id: 'grid', title: '表格', type: 'grid' }] };
  const document = normalizeSmartDocument({ version: 1, activeTableId: 'clock', tables: [table] });
  const before = Date.parse('2025-12-31T15:59:59.000Z'), after = before + 1000;
  let reads = 0;
  t.mock.method(Date, 'now', () => reads++ ? after : before);
  const projection = projectSmartTable(document);
  assert.equal(reads, 1);
  assert.deepEqual(projection.records.map(record => record.values.dayMatch), [true, true]);
  assert.equal(projection.records[0].values.instant, projection.records[1].values.instant);
  assert.equal(formatSmartValue(table.fields[1], projection.records[0].values.instant), '2025/12/31 23:59:59');
  const next = projectSmartTable(document, { now: after }).records[0].values;
  assert.equal(next.instant, next.today);
  assert.equal(formatSmartValue(table.fields[1], next.instant), '2026/01/01 00:00:00');
  assert.throws(() => parseSmartFormula('NOW(1)'), /参数数量/);
});

test('WPS age formula evaluates text arithmetic and uses one Shanghai date through dependency lookup', t => {
  const table = { id: 'people', title: '合成示例', fields: [
    { id: 'code', title: '身份证号', type: 'text' },
    { id: 'age', title: '年份差', type: 'formula', formula: '=IF(LEN([@code])=18,VALUE(YEAR(TODAY())-MID([@code],7,4)),"非18位身份证")' },
    { id: 'today', title: '今天', type: 'formula', formula: '=TODAY()', formulaResultFormat: { kind: 'date', pattern: 'YYYY-MM-DD' } },
    { id: 'dayMatch', title: '与来源日一致', type: 'formula', formula: '=TODAY()=MAX(calendar![today])' },
  ], records: [
    { id: 'a', values: { code: '000000200103150000' } },
    { id: 'b', values: { code: '短码' } },
  ], views: [{ id: 'grid', title: '表格', type: 'grid' }] };
  const calendar = { id: 'calendar', title: '合成日期表', fields: [
    { id: 'today', title: '日期', type: 'formula', formula: '=TODAY()' },
  ], records: [{ id: 'ref', values: {} }], views: [{ id: 'grid', title: '表格', type: 'grid' }] };
  const source = normalizeSmartDocument({ version: 1, activeTableId: 'people', tables: [table, calendar] });
  const restored = normalizeSmartDocument(JSON.parse(JSON.stringify(source)));
  const before = Date.parse('2025-12-31T15:59:59.999Z'), after = before + 1;
  let reads = 0;
  t.mock.method(Date, 'now', () => reads++ ? after : before);
  const { records } = projectSmartTable(restored);
  assert.deepEqual(records.map(record => [record.values.age, record.values.dayMatch]), [[24, true], ['非18位身份证', true]]);
  assert.equal(reads, 1);
  assert.equal(formatSmartValue(table.fields[2], records[0].values.today), '2025-12-31');
  const next = projectSmartTable(restored, { now: after }).records;
  assert.equal(next[0].values.age, 25);
  assert.equal(next[0].values.today, records[0].values.today + 1);
  assert.equal(formatSmartValue(table.fields[2], next[0].values.today), '2026-01-01');
  assert.equal(restored.tables[0].records[0].values.today, null);
  assert.equal(restored.tables[0].records[0].values.code, '000000200103150000');
  const draft = projectSmartRecordDraft(restored, 'people', { code: '000000200103150000' }, { now: new Date(before).toISOString() });
  assert.equal(draft.record.values.age, 24);
  assert.equal(draft.record.values.dayMatch, true);
});

test('arithmetic accepts strict numeric text while comparisons and non-numeric errors keep their types', () => {
  assert.equal(run('YEAR(DATE(2026,1,1))-MID("A2001Z",2,4)'), 25);
  assert.equal(run('"0002"+1'), 3);
  assert.equal(run('"0002"=2'), false);
  assert.equal(run('"0002" & 1'), '00021');
  assert.equal(run('IFERROR(1-"12kg","错误")'), '错误');
  assert.equal(run('IFERROR(1-"0x10","错误")'), '错误');
});

test('a batch calculation and its projected source formulas use the same Shanghai day', t => {
  const document = normalizeSmartDocument({ version: 1, activeTableId: 't', tables: [{
    id: 't', title: '合成批处理', fields: [
      { id: 'title', title: '任务', type: 'text' }, { id: 'delta', title: '相差天数', type: 'number' },
      { id: 'today', title: '今天', type: 'formula', formula: '=TODAY()' },
    ], records: [{ id: 'a', values: { title: '甲' } }, { id: 'b', values: { title: '乙' } }],
    views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }] });
  const [table] = document.tables;
  const now = Date.parse('2025-12-31T15:59:59.999Z');
  let reads = 0;
  t.mock.method(Date, 'now', () => reads++ === 0 ? now : now + 1);
  const plan = planFieldBatch({ document, table, view: table.views[0] }, 'delta', '=TODAY()-[@today]');
  assert.deepEqual(plan.operations.map(operation => operation.values.delta), [0, 0]);
  assert.equal(reads, 1);
});

test('WPS risk formula resolves stable row references, uses percentage thresholds and returns the first matching label', () => {
  const table = { id: 'sales', fields: [
    { id: 'ratio', title: '环比' }, { id: 'amount', title: '当日订单总额-万' }, { id: 'share', title: '大单贡献率' },
    { id: 'customers', title: '当日客户数' }, { id: 'count', title: '当日订单笔数' }, { id: 'hours', title: '订单负荷-小时' },
  ] };
  const tutorial = '=IFNA(IFS(AND([@环比]>150%,[@当日订单总额-万]>100),"环比大增",AND([@环比]<50%,[@当日订单总额-万]<100),"断崖式下滑",[@大单贡献率]>20%,"大单主导",[@当日客户数]<5,"客户集中",[@当日订单笔数]>25,"多单预警",[@订单负荷-小时]>260,"负荷超标"),"")';
  const stable = resolveSmartFormulaNames(tutorial, [table], 'sales');
  assert.deepEqual(parseSmartFormula(stable).references, ['ratio', 'amount', 'share', 'customers', 'count', 'hours']);
  assert.match(stable, /^=IFNA\(IFS\(AND\(\[@ratio\]>150%,\[@amount\]>100\)/);
  const baseline = { ratio: 1, amount: 100, share: 0.2, customers: 5, count: 25, hours: 260 };
  assert.equal(run(stable, baseline), '');
  assert.equal(run(stable, { ...baseline, ratio: 1.6, amount: 101, count: 30, share: 0.5 }), '环比大增');
  assert.equal(run(stable, { ...baseline, ratio: 0.49, amount: 99 }), '断崖式下滑');
  assert.equal(run(stable, { ...baseline, share: 0.21 }), '大单主导');
  assert.equal(run(stable, { ...baseline, customers: 4 }), '客户集中');
  assert.equal(run(stable, { ...baseline, count: 26 }), '多单预警');
  assert.equal(run(stable, { ...baseline, hours: 261 }), '负荷超标');
});

test('IFS evaluates only necessary conditions and results, and IFNA catches only no match', () => {
  assert.equal(run('ifs(FALSE,1/0,TRUE,"选中",1/0>0,"末尾")'), '选中');
  assert.equal(run('IFS(TRUE,"先",TRUE,"后")'), '先');
  assert.equal(run('IFS(0,1/0,1,"默认")'), '默认');
  assert.equal(run('IFNA(IFS(0,1),"默认")'), '默认');
  assert.throws(() => run('IFS(FALSE,1)'), { code: 'SMART_FORMULA_NA' });
  assert.equal(run('IFNA(IFS(FALSE,1),"默认")'), '默认');
  assert.throws(() => run('IFNA(IFS(TRUE,1/0),"默认")'), /不能除以零/);
  assert.throws(() => run('IFS("文本",1)'), /IFS.*TRUE.*FALSE/);
  for (const invalid of ['IFS()', 'IFS(TRUE)', 'IFS(TRUE,1,FALSE)', 'DATE(2026,1)', 'YEAR(1,2)', 'MONTH()', 'DAY(1,2)']) {
    assert.throws(() => parseSmartFormula(invalid), /参数数量/);
  }
});

test('blank cells compare equal to empty text without treating zero or false as blank', () => {
  for (const value of [null, '']) {
    assert.equal(run('[@score]=""', { score: value }), true);
    assert.equal(run('""<>[@score]', { score: value }), false);
  }
  for (const value of [0, false, ' ']) {
    assert.equal(run('[@score]=""', { score: value }), false);
    assert.equal(run('""<>[@score]', { score: value }), true);
  }
});

test('postfix percentages do not change any signed or unsigned remainder expressions', () => {
  assert.equal(run('150%'), 1.5);
  assert.equal(run('150%>1'), true);
  assert.equal(run('20%3'), 2);
  assert.equal(run('20% +3'), 2);
  assert.equal(run('20% -3'), 2);
  assert.equal(run('(20%)+3'), 3.2);
  assert.equal(run('(20%)-3'), -2.8);
  assert.throws(() => run('20%0'), /不能除以零/);
});

test('WPS schedule formulas group sequential records and restart the position at each boundary', () => {
  const table = { id: 'schedule', fields: [{ id: 'index', title: '序号' }] };
  for (const [size, rows, expected] of [
    [7, [1, 7, 8, 14, 15], [[1, 1], [1, 7], [2, 1], [2, 7], [3, 1]]],
    [30, [1, 30, 31, 60, 61], [[1, 1], [1, 30], [2, 1], [2, 30], [3, 1]]],
  ]) {
    const group = resolveSmartFormulaNames(`=INT(([@序号]-1)/${size})+1`, [table], 'schedule');
    const position = resolveSmartFormulaNames(`=MOD([@序号]-1,${size})+1`, [table], 'schedule');
    assert.deepEqual(rows.map(index => [run(group, { index }), run(position, { index })]), expected);
  }
});

test('INT floors negative fractions and keeps the formula engine scalar coercion rules', () => {
  assert.deepEqual([run('INT(3.8)'), run('INT(-3.2)'), run('INT(-3)'), run('INT("-3.8")')], [3, -4, -3, -4]);
  assert.equal(run('INT([@blank])', { blank: null }), 0);
  assert.equal(run('INT("")'), 0);
  assert.throws(() => run('INT("3 kg")'), /公式需要数值/);
  assert.throws(() => parseSmartFormula('INT()'), /参数数量/);
  assert.throws(() => parseSmartFormula('INT(1,2)'), /参数数量/);
});

test('MOD follows the divisor sign and reports divide-by-zero as a calculation error', () => {
  const expressions = ['MOD(3,2)', 'MOD(-3,2)', 'MOD(3,-2)', 'MOD(-3,-2)', 'MOD(-4,2)', 'MOD(2.5,-1)'];
  assert.deepEqual(expressions.map(expression => run(expression)), [1, 1, -1, -1, 0, -0.5]);
  assert.equal(run('MOD([@blank],7)', { blank: null }), 0);
  assert.equal(run('MOD("11","7")'), 4);
  assert.equal(run('IFERROR(MOD(7,[@blank]),"除数为空")', { blank: null }), '除数为空');
  assert.throws(() => run('IFNA(MOD(7,0),"无匹配")'), /不能除以零/);
  assert.throws(() => run('MOD(7,"0x7")'), /公式需要数值/);
  assert.throws(() => parseSmartFormula('MOD(1)'), /参数数量/);
  assert.throws(() => parseSmartFormula('MOD(1,2,3)'), /参数数量/);
  assert.equal(run('-3%2'), -1);
});

test('INT and MOD require scalar arguments', () => {
  const column = createSmartFormulaColumn([1, 2]);
  for (const formula of ['INT([#n])', 'MOD([#n],7)', 'MOD(7,[#n])']) {
    assert.throws(() => evaluateSmartFormula(parseSmartFormula(formula), () => null, () => column), /整列引用/);
  }
});

test('WPS date extraction round-trips as a serial and sorts across calendar boundaries', () => {
  const table = {
    id: 'schedule', title: '排程', fields: [{ id: 'start', type: 'date', title: '开工时间' }],
    records: [
      { id: 'later', values: { start: '2025-10-01T08:30:00' } },
      { id: 'earlier', values: { start: '2025-09-25T08:30:00' } },
      { id: 'latest', values: { start: '2026-01-01T02:07:08' } },
    ],
    views: [{ id: 'grid', title: '表格', type: 'grid' }],
  };
  const tutorial = '=DATE(YEAR([@开工时间]),MONTH([@开工时间]),DAY([@开工时间]))';
  const formula = resolveSmartFormulaNames(tutorial, [table], 'schedule');
  assert.equal(formula, '=DATE(YEAR([@start]),MONTH([@start]),DAY([@start]))');
  const calculated = { id: 'day', title: '开工日期', type: 'formula', formula, formulaResultFormat: { kind: 'date', pattern: 'YYYY-MM-DD' } };
  table.fields.push(calculated);
  const source = normalizeSmartDocument({ version: 1, activeTableId: 'schedule', tables: [table] });
  const restored = normalizeSmartDocument(JSON.parse(JSON.stringify(source)));
  assert.equal(restored.tables[0].fields[1].formula, formula);
  assert.equal(restored.tables[0].records[0].values.day, null);
  const rows = projectSmartTable(restored, { options: { sorts: [{ fieldId: 'day' }] } }).records;
  assert.deepEqual(rows.map(row => row.id), ['earlier', 'later', 'latest']);
  assert.ok(rows.every(row => Number.isSafeInteger(row.values.day)));
  assert.deepEqual(rows.map(row => formatSmartValue(calculated, row.values.day)), ['2025-09-25', '2025-10-01', '2026-01-01']);
});

test('date functions share the serial epoch, Shanghai clock and strict input validation', () => {
  assert.equal(run('DATE(2008,10,1)'), 39722);
  assert.equal(run('DATE(108,1,2)'), 39449);
  assert.equal(run('TEXT(DATE(2008,14,2),"YYYY-MM-DD")'), '2009-02-02');
  assert.equal(run('TEXT(DATE(2008,1,35),"YYYY-MM-DD")'), '2008-02-04');
  assert.equal(run('TEXT(DATE(2024,3,0),"YYYY-MM-DD")'), '2024-02-29');
  assert.equal(run('TEXT(DATE(2024,0,1),"YYYY-MM-DD")'), '2023-12-01');
  assert.deepEqual([run('DATE(1900,2,28)'), run('DATE(1900,3,1)')], [59, 61]);
  assert.equal(run('DATE(9999,12,31)'), 2958465);
  assert.equal(run('DATE(2025,3,1)-DATE(2025,2,28)'), 1);
  assert.equal(run('YEAR(46174.5)'), 2026);
  assert.equal(run('MONTH(46174.5)'), 6);
  assert.equal(run('DAY(46174.5)'), 1);
  assert.deepEqual(['YEAR', 'MONTH', 'DAY'].map(fn => run(`${fn}([stamp])`, { stamp: '2025-12-31T16:30:00.000Z' })), [2026, 1, 1]);
  for (const value of [false, null, 0, 60, 2958466, '2026-02-30', '2026-11-06T14:03:07+08:00', '19:30:00', '1899-12-31']) {
    assert.throws(() => run('YEAR([date])', { date: value }), /YEAR.*日期/);
  }
  for (const expression of ['DATE(-1,1,1)', 'DATE(10000,1,1)', 'DATE(1900,1,0)', 'DATE(9999,12,32)',
    'DATE(TRUE,1,1)', 'DATE(2026,1.5,1)', 'DATE(2026,9007199254740992,1)', 'DATE("2026",1,1)']) {
    assert.throws(() => run(expression), /DATE.*(范围|整数)/);
  }
});
