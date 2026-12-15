import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations, normalizeSmartDocument } from '../public/core/smart-document.js';
import { createSmartFormulaColumn, evaluateSmartFormula, parseSmartFormula } from '../public/core/smart-document-formula.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';
import { resolveSmartFormulaNames } from '../public/smart-document-formula-editor.js';

const run = (formula, values = {}, columns) => evaluateSmartFormula(parseSmartFormula(formula), id => values[id], columns);

test('FIND and CONCATENATE run the WPS category extraction and time-range examples', () => {
  assert.equal(run('LEFT([@category],FIND("/",[@category])-1)', { category: '电脑/笔记本' }), '电脑');
  assert.equal(run('FIND("A","aA*aA",3)'), 5);
  assert.equal(run('FIND("*","aA*aA")'), 3);
  assert.equal(run('IFERROR(FIND("B","aA*aA"),"没有")'), '没有');
  assert.equal(run('IFERROR(FIND("A","aA",4),"位置无效")'), '位置无效');
  assert.equal(run('CONCATENATE(TEXT([@start],"HH:MM"),"-",TEXT([@end],"HH:MM"))',
    { start: '11:11:00', end: '11:12:00' }), '11:11-11:12');
});

test('SWITCH accepts WPS omitted blank matches and evaluates only the selected result', () => {
  const formula = 'SWITCH([@parent],,"一级","一级","二级","二级","三级","其他")';
  assert.deepEqual([null, '一级', '二级', '末级'].map(parent => run(formula, { parent })), ['一级', '二级', '三级', '其他']);
  assert.equal(run('SWITCH(1,"1",1/0,1,"先",1,1/0)'), '先');
  assert.equal(run('IFNA(SWITCH(2,1,"一级"),"缺省")'), '缺省');
  assert.throws(() => parseSmartFormula('SWITCH(1,2)'), /参数数量/);
  assert.throws(() => parseSmartFormula('SWITCH(1,1,,"兜底")'), /表达式/);
});

test('LEFT, MID and RIGHT extract text with one-based positions and preserve leading zeros', () => {
  for (const [formula, expected] of [
    ['LEFT("00123",3)', '001'], ['LEFT("甲乙")', '甲'], ['LEFT("00",5)', '00'],
    ['MID("AB0012-Z",3,4)', '0012'], ['MID("昙花一现",3,10)', '一现'], ['MID("短码",5,2)', ''],
    ['RIGHT("ORD-0315",4)', '0315'], ['RIGHT("甲乙")', '乙'], ['RIGHT("001",0)', ''],
    ['LEFT("甲乙",0)', ''], ['MID("甲乙",1,0)', ''], ['RIGHT("甲乙",9)', '甲乙'],
    ['IFERROR(MID("甲乙",0,1),"位置错误")', '位置错误'],
    ['IFERROR(LEFT("甲乙",-1),"位数错误")', '位数错误'],
    ['IFERROR(RIGHT("甲乙",-1),"位数错误")', '位数错误'],
  ]) assert.equal(run(formula), expected, formula);
  for (const formula of ['MID("甲",1)', 'LEFT()', 'RIGHT("甲",1,1)', 'VALUE(1,2)', 'TODAY(1)']) {
    assert.throws(() => parseSmartFormula(formula), /参数数量/);
  }
});

test('VALUE converts recognized complete scalar formats and errors on unparseable text', () => {
  for (const [formula, expected] of [
    ['VALUE("00123")', 123], ['VALUE(" +1.25e2 ")', 125], ['VALUE(-12.5)', -12.5],
    ['VALUE("$1,000")', 1000], ['VALUE("-1,234.50")', -1234.5],
    ['VALUE("12.5%")', 0.125], ['VALUE("2024-03-15")', 45366],
    ['VALUE("16:48:00")-VALUE("12:00:00")', 0.2],
  ]) {
    const value = run(formula);
    assert.ok(Math.abs(value - expected) < 1e-10, formula);
  }
  for (const invalid of ['12kg', '1,23', '$12%', '0x11', 'Infinity', '1e309', '', '2026-02-30', '24:01']) {
    assert.equal(run(`IFERROR(VALUE(${JSON.stringify(invalid)}),"转换失败")`), '转换失败', invalid);
  }
  assert.equal(run('IFERROR(VALUE(TRUE),"转换失败")'), '转换失败');
  assert.throws(() => run('IFNA(VALUE("错误"),"不匹配")'), /VALUE.*转换/);
});

test('TEXTBEFORE and TEXTAFTER extract a specified occurrence from either direction', () => {
  for (const [formula, expected] of [
    ['TEXTBEFORE("A3_A", "_")', 'A3'],
    ['TEXTAFTER("A3_A", "_")', 'A'],
    ['TEXTBEFORE("产品-方案-新版.pdf", "-", 2)', '产品-方案'],
    ['TEXTAFTER("产品-方案-新版.pdf", "-", -1)', '新版.pdf'],
    ['TEXTBEFORE("a.b.png", ".", -1)', 'a.b'],
    ['TEXTAFTER("a.b.png", ".", -2)', 'b.png'],
    ['TEXTAFTER("aaaaa", "aa", -2)', 'aa'],
    ['TEXTAFTER("AxxBXXC", "XX",,1)', 'BXXC'],
    ['TEXTBEFORE("İ前X后", "x",,1)', 'İ前'],
    ['TEXTBEFORE("全名", "-",,,1)', '全名'],
    ['TEXTAFTER("无分隔", "-", -1,,1)', '无分隔'],
    ['TEXTAFTER("-末", "-", 2,,1)', ''],
    ['TEXTBEFORE("文本", "")', ''],
    ['TEXTAFTER("文本", "", -1)', ''],
  ]) assert.equal(run(formula), expected, formula);
});

test('TEXTBEFORE and TEXTAFTER expose missing matches to fallback expressions', () => {
  for (const [formula, expected] of [
    ['TEXTBEFORE("完整名称", ".",,,,"未命名")', '未命名'],
    ['TEXTBEFORE("a.png", ".",,,,1/0)', 'a'],
    ['TEXTAFTER("AxxB", "XX",,,,0)', 0],
    ['IFNA(TEXTAFTER("无后缀", "."),"缺少后缀")', '缺少后缀'],
    ['IFERROR(TEXTBEFORE("A.B", ".", 0), "参数无效")', '参数无效'],
    ['TEXTBEFORE([@blank], ".")', ''],
  ]) assert.equal(run(formula, { blank: null }), expected, formula);
  assert.throws(() => run('TEXTBEFORE("A.B", ".", 1, 2)'), /忽略大小写/);
  assert.throws(() => run('TEXTBEFORE("A.B", ".", 1, 0, 2)'), /末尾匹配/);
  assert.throws(() => parseSmartFormula('TEXTAFTER("a")'), /参数数量/);
  assert.throws(() => parseSmartFormula('TEXTAFTER("a","b",1,0,0,0,0)'), /参数数量/);
  assert.throws(() => parseSmartFormula('TEXTAFTER("a",,1)'), /表达式无效/);
});

test('attachment formulas use the file name through JSON reopen without changing the source value', () => {
  const file = { name: 'A1001-001.png', url: `local-asset:a_${'2'.repeat(32)}`, mime: 'image/png', size: 120 };
  const backup = { ...file, name: 'A1001-001.旧版.pdf', url: 'https://example.test/backup', mime: 'application/pdf' };
  const table = {
    id: 't', title: '图纸资料', fields: [{ id: 'title', title: '图纸', type: 'text' }, { id: 'files', title: '电子图纸', type: 'attachment' }],
    records: [
      { id: 'a', values: { title: '甲', files: [file] } },
      { id: 'b', values: { title: '乙', files: [{ ...file, name: '无后缀' }] } },
      { id: 'c', values: { title: '丙' } },
      { id: 'd', values: { title: '丁', files: [file, backup] } },
    ], views: [{ id: 'grid', title: '表格', type: 'grid' }],
  };
  const codes = resolveSmartFormulaNames('=IFERROR(TEXTBEFORE([@电子图纸],"."),"")', [table], 't');
  const extension = resolveSmartFormulaNames('=TEXTAFTER([@电子图纸],".",-1,,,"")', [table], 't');
  assert.equal(codes, '=IFERROR(TEXTBEFORE([@files],"."),"")');
  table.fields.push({ id: 'code', title: '物料编码', type: 'formula', formula: codes },
    { id: 'ext', title: '扩展名', type: 'formula', formula: extension });
  const restored = normalizeSmartDocument(JSON.parse(JSON.stringify(normalizeSmartDocument({ version: 1, activeTableId: 't', tables: [table] }))));
  const records = projectSmartTable(restored).records;
  assert.deepEqual(records.map(({ values }) => [values.code, values.ext]), [['A1001-001', 'png'], ['', ''], ['', ''], ['A1001-001', 'pdf']]);
  assert.deepEqual(records[0].values.files, [file]);
  assert.deepEqual(records[3].values.files, [file, backup]);
});

test('WPS date and time combination uses explicit named row references and round-trips as stable IDs', () => {
  const table = {
    id: 't', title: '排班', fields: [
      { id: 'day', title: '日期2', type: 'date' },
      { id: 'clock', title: '时间', type: 'time' },
    ], records: [{ id: 'r', values: { day: '2026-11-06T08:05:04', clock: '14:03:07' } }],
    views: [{ id: 'grid', title: '表格', type: 'grid' }],
  };
  const tutorial = '=CONCAT(TEXT([@日期2],"YYYY-mm-DD")," ",TEXT([@时间],"hh:mm:ss"))';
  const formula = resolveSmartFormulaNames(tutorial, [table], 't');
  assert.equal(formula, '=CONCAT(TEXT([@day],"YYYY-mm-DD")," ",TEXT([@clock],"hh:mm:ss"))');
  assert.equal(resolveSmartFormulaNames('TEXT([日期2],"mm")', [table], 't'), 'TEXT([#day],"mm")');
  table.fields.push({ id: 'joined', title: '日期与时间', type: 'formula', formula });
  const doc = normalizeSmartDocument({ version: 1, activeTableId: 't', tables: [table] });
  assert.equal(doc.tables[0].records[0].values.joined, null);
  const restored = normalizeSmartDocument(JSON.parse(JSON.stringify(doc)));
  const renamed = applySmartDocumentOperations(restored, [
    { type: 'field:update', tableId: 't', fieldId: 'day', patch: { title: '日期' } },
    { type: 'field:update', tableId: 't', fieldId: 'clock', patch: { title: '时刻' } },
  ]);
  assert.equal(renamed.tables[0].fields[2].formula, formula);
  assert.equal(projectSmartTable(renamed).records[0].values.joined, '2026-11-06 14:03:07');
  assert.equal(run('=CONCAT(TEXT([day],"YYYY-mm-DD")," ",TEXT({clock},"hh:mm:ss"))', { day: '2026-11-06', clock: '14:03:07' }),
    '2026-11-06 14:03:07');
});

test('TEXT distinguishes month and minute and shares strict Shanghai and serial conversion', () => {
  const display = (value, mask) => run('text([value],[mask])', { value, mask });
  const local = '2026-04-07T19:05:09';
  assert.equal(display(local, 'yYyY-MM-D hH:MM:SS'), '2026-04-7 19:05:09');
  assert.equal(display(local, 'YYYY年m月d日'), '2026年4月7日');
  assert.equal(display(local, 'YYMMDD'), '260407');
  assert.equal(display(local, 'MM/DD'), '04/07');
  assert.equal(display(local, 'Mm:Ss'), '05:09');
  assert.equal(display(local, 'h:mm:ss am/PM'), '7:05:09 PM');
  assert.equal(display('2026-11-21T16:01:25.000Z', 'yyyy/mm/dd hh:mm:ss'), '2026/11/22 00:01:25');
  assert.equal(display('2026-06-01', 'aAaA'), '星期一');
  assert.equal(display('2026-11-21T16:01:25.000Z', 'yyyy-mm-dd AAAA'), '2026-11-22 星期日');
  assert.equal(display('2026-11-22', 'yyyy-mm-dd hh:mm:ss'), '2026-11-22 00:00:00');
  assert.equal(display('08:05', 'HH:MM:SS'), '08:05:00');
  assert.equal(display(46174.5, 'yyyy/mm/dd hh:mm:ss'), '2026/06/01 12:00:00');
  assert.equal(display(59, 'YYYY-MM-DD'), '1900-02-28');
  assert.equal(display(61, 'YYYY-MM-DD'), '1900-03-01');
  assert.equal(display(0, 'HH:MM:SS'), '00:00:00');
  assert.equal(display(0.75, 'HH:MM'), '18:00');
  assert.equal(display(null, 'yyyy-mm-dd'), '');
});

test('TEXT rejects unsupported formats, unsafe syntax and invalid temporal values', () => {
  for (const mask of ['0.00', '[hh]:mm', 'YYYY-MM-DD;0', 'MMM-DD', 'YYYY-WW', ' ', 'yyyy-mm-dd<script>']) {
    assert.throws(() => run('TEXT([value],[mask])', { value: 1, mask }), /TEXT.*格式/);
    assert.throws(() => parseSmartFormula(`TEXT(1,${JSON.stringify(mask)})`), /TEXT.*格式/);
  }
  for (const value of [false, 2958466, '46174', '2026-02-30', '2026-04-07T00:00:00+08:00']) {
    assert.throws(() => run('TEXT([value],"YYYY-MM-DD")', { value }), /TEXT.*日期/);
  }
  assert.throws(() => parseSmartFormula('TEXT(1)'), /参数数量/);
  assert.throws(() => parseSmartFormula('TEXT(1,true)'), /TEXT.*格式/);
  assert.throws(() => parseSmartFormula('TEXT(1,"YYYY").constructor'), /不支持/);
  assert.throws(() => run('TEXT([#value],"YYYY-MM-DD")', {}, () => createSmartFormulaColumn([1])), /整列/);
});

test('TEXTJOIN joins text and ranges with a configurable separator and empty policy', () => {
  const column = createSmartFormulaColumn(['甲', null, 0, false, '', '乙']);
  const evaluate = formula => run(formula, {}, () => column);
  assert.equal(evaluate('=TEXTJOIN("、",TRUE,[#items],"末")'), '甲、0、FALSE、乙、末');
  assert.equal(evaluate('=TEXTJOIN("、",1,[#items])'), '甲、0、FALSE、乙');
  assert.equal(evaluate('=TEXTJOIN("、",0,[#items])'), '甲、、0、FALSE、、乙');
  assert.equal(evaluate('=TEXTJOIN(7,,"甲","","乙")'), '甲77乙');
  assert.equal(evaluate('=TEXTJOIN(,TRUE,"甲","乙")'), '甲乙');
  assert.equal(evaluate('=TEXTJOIN("、",TRUE,"","")'), '');
  assert.throws(() => evaluate('TEXTJOIN("、",TRUE)'), /参数数量/);
  assert.throws(() => evaluate('TEXTJOIN([#items],TRUE,"甲")'), /整列/);
  assert.throws(() => evaluate('TEXTJOIN("、","是","甲")'), /TEXTJOIN.*忽略空白/);
  assert.throws(() => evaluate('CONCAT("甲",,"乙")'), /公式表达式无效/);
});

test('TEXTJOIN keeps all FILTER matches and the source order with WPS-style field names', () => {
  const table = {
    id: 't', title: '成员表', fields: [
      { id: 'name', title: '姓名', type: 'text' },
      { id: 'group', title: '所属组', type: 'text' },
      { id: 'requested', title: '目标组', type: 'text' },
    ], records: [
      { id: 'a', values: { name: '甲', group: 'A', requested: 'A' } },
      { id: 'b', values: { name: '乙', group: 'B', requested: 'B' } },
      { id: 'c', values: { name: '丙', group: 'A', requested: '未分组' } },
      { id: 'd', values: { name: '', group: 'A', requested: 'A' } },
    ], views: [{ id: 'grid', title: '表格', type: 'grid' }],
  };
  const source = '=TEXTJOIN("、",TRUE,FILTER([姓名],[所属组]=[@目标组],""))';
  const formula = resolveSmartFormulaNames(source, [table], 't');
  assert.equal(formula, '=TEXTJOIN("、",TRUE,FILTER([#name],[#group]=[@requested],""))');
  table.fields.push({ id: 'joined', title: '名单', type: 'formula', formula });
  const document = normalizeSmartDocument({ version: 1, activeTableId: 't', tables: [table] });
  const restored = normalizeSmartDocument(JSON.parse(JSON.stringify(document)));
  assert.deepEqual(projectSmartTable(restored).records.map(record => record.values.joined), ['甲、丙', '乙', '', '甲、丙']);
});

test('REPT pads text for formula splitting and guards output before repeating', () => {
  assert.equal(run('TRIM(MID(SUBSTITUTE([@value]," / ",REPT(" ",20)),21,20))',
    { value: '型号 / 配件 / 图纸' }), '配件');
  assert.equal(run('REPT("修",2.9)'), '修修');
  assert.equal(run('REPT("修",0)'), '');
  assert.equal(run('REPT("",1e99)'), '');
  assert.equal(run('REPT("a",32767)').length, 32767);
  assert.equal(run('IFERROR(REPT("a",32768),"超长")'), '超长');
  assert.equal(run('IFERROR(REPT("a",-0.2),"负数")'), '负数');
  assert.throws(() => parseSmartFormula('REPT("a")'), /参数/);
});

test('TEXTJOIN accepts up to 253 text items and caps the rendered content before joining', () => {
  const items = new Array(253).fill('"a"').join(',');
  assert.equal(run(`TEXTJOIN("",TRUE,${items})`), 'a'.repeat(253));

  const column = createSmartFormulaColumn(['x'.repeat(32766), 'y']);
  assert.equal(run('TEXTJOIN("",TRUE,[#items])', {}, () => column).length, 32767);
  assert.equal(run('IFERROR(TEXTJOIN(",",TRUE,[#items]),"超长")', {}, () => column), '超长');
});

test('WPS text filters evaluate FIND and IFERROR for each aligned record', () => {
  const rowAxis = {};
  const data = ['banana', 'BETA', 'carrot', 'dog', 'Aardvark', 'cat', ''];
  const columns = {
    text: createSmartFormulaColumn(data, { rowAxis }),
    needle: createSmartFormulaColumn(['a', 'a', 'r', 'g', 'A', 'z', 'x'], { rowAxis }),
    labels: createSmartFormulaColumn(['一', '二', '三', '四', '五', '六', '七'], { rowAxis }),
    foreign: createSmartFormulaColumn(data, { rowAxis: {} }),
    short: createSmartFormulaColumn(['a'], { rowAxis }),
    valid: createSmartFormulaColumn(['a', 'aa'], { rowAxis: 'valid' }),
  };
  const calculate = formula => run(formula, {}, (_, id) => columns[id]);
  for (const fallback of ['', '0', '""']) {
    assert.equal(calculate(`TEXTJOIN(",",1,FILTER([#text],IFERROR(FIND("a",[#text]),${fallback}),""))`), 'banana,carrot,Aardvark,cat');
  }
  assert.equal(calculate('TEXTJOIN(",",1,FILTER([#labels],IFERROR(FIND([#needle],[#text]),0),""))'), '一,三,四,五');
  assert.equal(calculate('TEXTJOIN(",",1,FILTER([#labels],IFERROR(FIND("a",[#text],3),0),""))'), '一,五');
  assert.equal(calculate('TEXTJOIN(",",1,FILTER([#labels],IFERROR(FIND("z",[#text]),0),"无"))'), '无');
  assert.equal(calculate('TEXTJOIN(",",1,FILTER([#labels],IFERROR(FIND("z",[#text]),1),""))'), '一,二,三,四,五,六,七');
  assert.equal(calculate('TEXTJOIN(",",1,FILTER([#valid],IFERROR(FIND("a",[#valid]),1/0),""))'), 'a,aa');
  assert.throws(() => calculate('FILTER([#labels],IFERROR(FIND([#foreign],[#text]),0),"")'), /同一数据表/);
  assert.throws(() => calculate('FILTER([#labels],IFERROR(FIND([#short],[#text]),0),"")'), /长度一致/);
  assert.throws(() => calculate('FILTER([#labels],IFERROR(FIND("a",[#foreign]),0),"")'), /同一数据表/);
  assert.throws(() => calculate('FILTER([#labels],IFERROR(FIND("z",[#text]),[#needle]),"")'), /整列/);
  assert.throws(() => calculate('FILTER([#labels],FIND("a",[#text]),"")'), /FIND 找不到/);
  assert.throws(() => calculate('IFERROR(FIND("a",[#text]),0)'), /整列/);
  assert.throws(() => calculate('FILTER([#labels],IFERROR([#text],0),"")'), /整列/);
  assert.throws(() => calculate('FILTER([#labels],IFERROR(LEN([#text]),0),"")'), /整列/);
  assert.equal(run('IFERROR(FIND("a","无"),)'), '');
  assert.equal(run('IFERROR(FIND("a","ba"),1/0)'), 2);
  assert.throws(() => parseSmartFormula('IFERROR(1)'), /参数/);
  assert.throws(() => evaluateSmartFormula(parseSmartFormula('FILTER([#text],IFERROR(FIND("a",[#text]),0),"")'),
    () => null, (_, id) => columns[id], undefined, cost => { if (cost > 1) throw Error('数组预算已耗尽'); }), /数组预算/);
});

test('WPS contains-text filter persists named references and recalculates after source edits', () => {
  const table = {
    id: 't', title: '清单', fields: [{ id: 'text', title: '文本', type: 'text' }],
    records: ['banana', 'BETA', 'carrot', '', 'dog'].map((text, index) => ({ id: `r${index}`, values: { text } })),
    views: [{ id: 'grid', title: '表格', type: 'grid' }],
  };
  const formula = resolveSmartFormulaNames('=TEXTJOIN(",",1,FILTER([文本],IFERROR(FIND("a",[文本]),),""))', [table], 't');
  assert.equal(formula, '=TEXTJOIN(",",1,FILTER([#text],IFERROR(FIND("a",[#text]),),""))');
  table.fields.push({ id: 'joined', title: '名单', type: 'formula', formula });
  const document = normalizeSmartDocument(JSON.parse(JSON.stringify(normalizeSmartDocument({ version: 1, activeTableId: 't', tables: [table] }))));
  assert.ok(projectSmartTable(document).records.every(record => record.values.joined === 'banana,carrot'));
  assert.ok(document.tables[0].records.every(record => record.values.joined === null));
  const edited = applySmartDocumentOperations(document, [
    { type: 'field:update', tableId: 't', fieldId: 'text', patch: { title: '新文本' } },
    { type: 'record:update', tableId: 't', recordId: 'r1', values: { text: 'pear' } },
  ]);
  assert.ok(projectSmartTable(edited).records.every(record => record.values.joined === 'banana,pear,carrot'));
});
