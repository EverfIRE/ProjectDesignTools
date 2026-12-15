import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations, normalizeSmartDocument } from '../public/core/smart-document.js';
import { createSmartFormulaArrayBudget, createSmartFormulaColumn, evaluateSmartFormula, parseSmartFormula } from '../public/core/smart-document-formula.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';

const columns = {
  keys: createSmartFormulaColumn([null, 1, '2', 3, 3, '', 7]),
  results: createSmartFormulaColumn(['空', '一', '文本二', '第一个三', null, '空字符串', '七']),
  text: createSmartFormulaColumn(['Alpha', 'bETA', 'BeTa', 'Gamma']),
  flags: createSmartFormulaColumn([false, true, true]),
  descending: createSmartFormulaColumn([3, 1]),
};
const select = (_table, field) => columns[field];
const run = source => evaluateSmartFormula(parseSmartFormula(source), () => null, select);

test('LOOKUP selects the last matching position in ascending, same-type keys', () => {
  for (const [source, expected] of [
    ['LOOKUP(2,[#keys],[#results])', '一'],
    ['LOOKUP("2",[#keys],[#results])', '文本二'],
    ['LOOKUP(3,[#keys],[#results])', null],
    ['LOOKUP(6,[#keys])', 3],
    ['LOOKUP(100,[#keys],[#results])', '七'],
    ['LOOKUP("BETA",[#text])', 'BeTa'],
    ['LOOKUP("c",[#text])', 'BeTa'],
    ['LOOKUP(FALSE,[#flags])', false],
    ['LOOKUP(TRUE,[#flags], [#flags])', true],
  ]) assert.equal(run(source), expected, source);
});

test('LOOKUP returns #N/A for a blank query, a missing type, or a key below the minimum', () => {
  for (const arg of ['[@blank]', 'TRUE', '0', '"1"']) {
    assert.equal(run(`IFNA(LOOKUP(${arg},[#keys]),"无结果")`), '无结果');
  }
});

test('LOOKUP rejects descending keys and arguments that do not form equal-length vectors', () => {
  for (const source of ['LOOKUP(2)', 'LOOKUP(2,[#keys],[#results],0)', 'LOOKUP(2,,[#results])']) {
    assert.throws(() => parseSmartFormula(source), /参数|表达式/u);
  }
  assert.throws(() => run('LOOKUP(2,[#descending])'), /LOOKUP.*升序/u);
  assert.throws(() => run('LOOKUP(2,[#keys],[#text])'), /LOOKUP.*长度/u);
  assert.throws(() => run('LOOKUP(2,2)'), /LOOKUP.*范围/u);
  assert.throws(() => run('LOOKUP(2,[#keys],2)'), /LOOKUP.*范围/u);
});

test('LOOKUP accepts horizontal current-row ranges and matches their corresponding positions', () => {
  const keys = createSmartFormulaColumn([1, 2, 5]);
  const values = createSmartFormulaColumn(['最低', '普通', '最高']);
  assert.equal(evaluateSmartFormula(parseSmartFormula('LOOKUP(3,[@[low]:[high]],[@[first]:[last]])'), () => null,
    undefined, undefined, undefined, undefined, range => range.startId === 'low' ? keys : values), '普通');
});

test('LOOKUP shares the ascending key index across evaluations under the projection budget', () => {
  const source = createSmartFormulaColumn(Array.from({ length: 5000 }, (_, index) => index * 2));
  const parsed = parseSmartFormula('LOOKUP([@key],[#source])');
  const budget = createSmartFormulaArrayBudget(8000);
  for (let index = 0; index < 200; index++) {
    const key = (index * 41) % 9999;
    assert.equal(evaluateSmartFormula(parsed, () => key, () => source, undefined, budget), key - key % 2);
  }
});

const conditionAxis = {};
const conditionColumns = {
  group: createSmartFormulaColumn(['甲', '乙', '甲', '甲', '乙'], { rowAxis: conditionAxis }),
  kind: createSmartFormulaColumn(['一', '一', '一', '二', '二'], { rowAxis: conditionAxis }),
  amount: createSmartFormulaColumn([17, 8, 25, 41, 93], { rowAxis: conditionAxis }),
  other: createSmartFormulaColumn(['一', '二', '一', '二', '一']),
};
const runCondition = (source, budget) => evaluateSmartFormula(parseSmartFormula(source), () => null,
  (_table, field) => conditionColumns[field], undefined, budget);

test('LOOKUP conditional vectors skip division errors and take the final matching row', () => {
  assert.equal(runCondition('LOOKUP(1,0/([#group]="甲"),[#amount])'), 41);
  assert.equal(runCondition('LOOKUP(1,0/((([#group]="甲")*([#kind]="一"))),[#amount])'), 25);
  assert.equal(runCondition('IFNA(LOOKUP(1,0/([#group]="丙"),[#amount]),"无结果")'), '无结果');
});

test('LOOKUP conditional vectors require a known shared axis and respect array work limits', () => {
  assert.throws(() => runCondition('LOOKUP(1,0/((([#group]="甲")*([#other]="一"))),[#amount])'), /LOOKUP.*同一数据表/u);
  assert.throws(() => runCondition('LOOKUP(1,0/([#group]="甲"),[#other])'), /LOOKUP.*同一数据表/u);
  const source = 'LOOKUP(1,0/((([#group]="甲")*([#kind]="一"))),[#amount])';
  assert.throws(() => runCondition(`IFERROR(${source},0)`, createSmartFormulaArrayBudget(15)), /数组计算超过限制/u);
  assert.equal(runCondition(source, createSmartFormulaArrayBudget(35)), 25);
});

test('LOOKUP division handling stays within its conditional search vector', () => {
  assert.throws(() => runCondition('LOOKUP(1,0/(1=0),[#amount])'), /除以零/u);
  assert.throws(() => runCondition('LOOKUP(1,[#amount]/2,[#amount])'), /整列引用/u);
  assert.throws(() => runCondition('FILTER([#amount],0/([#group]="甲"))'), /除以零/u);
  assert.throws(() => runCondition('XLOOKUP(0,0/([#group]="甲"),[#amount])'), /整列引用/u);
  assert.throws(() => runCondition('0/0'), /除以零/u);
});

test('LOOKUP uses all source records and rebuilds matching positions after an edit', () => {
  const tableId = 'lookup';
  const model = normalizeSmartDocument({ version: 1, activeTableId: tableId, tables: [{ id: tableId, title: '区间',
    views: [{ id: 'grid', title: '表格', type: 'grid', options: {} }],
    fields: [
      { id: 'label', title: '区间', type: 'text' }, { id: 'min', title: '下限', type: 'number' },
      { id: 'rank', title: '评级', type: 'formula', formula: 'LOOKUP(15,[#min],[#label])' },
      { id: 'selected', title: '选中下限', type: 'formula', formula: 'LOOKUP(1,0/([#label]="高"),[#min])' },
    ], records: [{ id: 'a', values: { label: '低', min: 0 } }, { id: 'b', values: { label: '高', min: 10 } }] }] });
  const options = { filters: [{ fieldId: 'label', operator: 'eq', value: '低' }] };
  const read = document => projectSmartTable(document, { options }).records.map(({ values }) => [values.rank, values.selected]);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(model)));
  assert.deepEqual(read(reopened), [['高', 10]]);
  const changed = applySmartDocumentOperations(reopened, [{ type: 'record:update', tableId, recordId: 'b', values: { min: 20 } }]);
  assert.deepEqual(read(changed), [['低', 20]]);
});
